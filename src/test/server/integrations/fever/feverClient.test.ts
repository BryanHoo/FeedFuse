import { describe, expect, it, vi } from 'vitest';

describe('feverClient', () => {
  it('posts api payload with fever auth and parses feeds response', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          api_version: 3,
          auth: 1,
          feeds_groups: [{ group_id: '10', feed_ids: '1,2' }],
          feeds: [{ id: '1', title: 'Feed', url: 'https://example.com/feed' }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          api_version: 3,
          auth: 1,
          groups: [{ id: '10', title: 'Tech' }],
          feeds_groups: [{ group_id: '10', feed_ids: '1,2' }],
        }),
      });

    const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
    const client = createFeverClient({
      baseUrl: 'https://reader.example.com',
      username: 'demo',
      apiKey: 'secret',
      fetchImpl,
    });

    const result = await client.listFeeds();

    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      'https://reader.example.com?api&feeds=1',
      expect.objectContaining({
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: expect.any(URLSearchParams),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      'https://reader.example.com?api&groups=1',
      expect.objectContaining({
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: expect.any(URLSearchParams),
      }),
    );
    const body = fetchImpl.mock.calls[0]?.[1]?.body as URLSearchParams;
    expect(body.get('api_key')).toBe('3610fcbefb84d63611e69521ee5d95fb');
    expect(body.get('feeds')).toBeNull();
    expect(result[0]?.id).toBe('1');
    expect(result[0]?.groupName).toBe('Tech');
  });

  it('数字和字符串形式的 Unix 秒、已读和收藏标志等价，保留长 ID', async () => {
    const { parseFeverEnvelope } = await import('@/server/integrations/fever/feverSchemas');
    const id = '9007199254740993';
    for (const seconds of [0, 1, 1779444300, 2147483648, 4102444800]) {
      const flags = [false, true, 0, 1, '0', '1', 'false', 'TRUE'];
      const items = flags.flatMap((value, i) => [seconds, String(seconds)].map(time => ({
        id, feed_id: 1, created_on_time: time, is_read: value, is_saved: flags[i ^ 1],
      })));
      const parsed = parseFeverEnvelope({ auth: 1, items });
      expect(parsed.items).toHaveLength(items.length);
      parsed.items!.forEach((item, i) => {
        const read = Math.floor(i / 2) % 2 === 1;
        expect(item).toMatchObject({
          id, feedId: '1', createdAt: new Date(seconds * 1000).toISOString(), isRead: read, isSaved: !read,
        });
      });
    }
  });

  it.each(['https://reader.example.com', 'http://host.docker.internal:18083/tt-rss/plugins.local/fever/index.php'])(
    '保留端点 %s，读写选择器仅在查询串，认证信息仅在请求体', async endpoint => {
      const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
      const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ auth: 1, items: [{ id: '11', feed_id: '1', created_on_time: 1779444300 }] }) });
      const check = (query: string) => {
        const [url, init] = fetchImpl.mock.calls.at(-1)!;
        expect(url).toBe(endpoint + '?api&' + query);
        expect(init.method).toBe('POST');
        expect([...init.body.keys()]).toEqual(['api_key']);
      };
      for (const suffix of ['', '/', '///']) {
        const client = createFeverClient({ baseUrl: endpoint + suffix, username: 'demo', apiKey: 'secret', fetchImpl });
        for (const since of [undefined, '88']) {
          for (const max of [undefined, '9007199254740993']) {
            const [item] = await client.listItems(since, max);
            expect(item).toMatchObject({ feedId: '1', createdAt: '2026-05-22T10:05:00.000Z' });
            check('items=1' + (since ? '&since_id=' + since : '') + (max ? '&max_id=' + max : ''));
          }
        }
        for (const as of ['read', 'unread', 'saved', 'unsaved'] as const) {
          await client.markItem({ itemId: '42', as });
          check('mark=item&id=42&as=' + as);
        }
      }
    },
  );

  it('maps fetch transport failures to service unavailable errors', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'));

    const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
    const client = createFeverClient({
      baseUrl: 'https://reader.example.com',
      username: 'demo',
      apiKey: 'secret',
      fetchImpl,
    });

    await expect(client.listFeeds()).rejects.toMatchObject({
      status: 503,
      message: 'Fever 服务暂时不可用，请稍后重试',
    });
  });

  it('maps invalid json responses to fever protocol errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });

    const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
    const client = createFeverClient({
      baseUrl: 'https://reader.example.com',
      username: 'demo',
      apiKey: 'secret',
      fetchImpl,
    });

    await expect(client.listFeeds()).rejects.toMatchObject({
      code: 'fever_protocol_error',
      status: 502,
    });
  });
  it('aborts stalled requests after the configured timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }));
      const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
      const client = createFeverClient({ baseUrl: 'https://example.com', username: 'u', apiKey: 'k', fetchImpl, timeoutMs: 100 });
      const result = expect(client.markItem({ itemId: '1', as: 'read' })).rejects.toMatchObject({ status: 503, message: 'Fever 请求超时，请重试' });
      await vi.advanceTimersByTimeAsync(100);
      await result;
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the timeout active while reading the response body', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => Promise.resolve({
        ok: true,
        json: () => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })),
      } as Response));
      const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
      const client = createFeverClient({ baseUrl: 'https://example.com', username: 'u', apiKey: 'k', fetchImpl, timeoutMs: 100 });
      const result = expect(client.markItem({ itemId: '1', as: 'read' })).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(100);
      await result;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('propagates caller cancellation to the remote request and clears the timeout', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }));
      const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
      const client = createFeverClient({ baseUrl: 'https://example.com', username: 'u', apiKey: 'k', fetchImpl, signal: controller.signal });
      const result = expect(client.markItem({ itemId: '1', as: 'read' })).rejects.toThrow();
      controller.abort();
      await result;
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('does not accept an HTTP error carrying a successful auth envelope', async () => {
    const { createFeverClient } = await import('@/server/integrations/fever/feverClient');
    const client = createFeverClient({ baseUrl: 'https://example.com', username: 'u', apiKey: 'k', fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ auth: 1, api_version: 3 }) }) });
    await expect(client.markItem({ itemId: '1', as: 'read' })).rejects.toThrow('HTTP 500');
  });

});
