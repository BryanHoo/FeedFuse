import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { getReaderSnapshot } from '@/server/domains/reader/services/readerSnapshotService';

const listFeeds = vi.hoisted(() => vi.fn());
vi.mock('@/server/domains/feeds/repositories/categoriesRepo', () => ({ listCategories: async () => [] }));
vi.mock('@/server/domains/feeds/repositories/feedsRepo', () => ({ listFeeds }));

async function snapshot(item: Record<string, unknown>, iconUrl: string | null = null) {
  listFeeds.mockResolvedValue([{ id: 'f1', iconUrl }]);
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('left join lateral')) {
      return { rows: [{ id: 'a1', feedId: 'f1', title: 'Hello', summary: null, previewImage: null, ...item }] };
    }
    return { rows: sql.includes('"totalCount"') ? [{ totalCount: 1 }] : [] };
  });
  const result = await getReaderSnapshot({ query } as unknown as Pool, { view: 'all', limit: 1 });
  return { article: result.articles.items[0], icon: result.feeds[0].iconUrl, query };
}

describe('阅读器预览', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', 'postgres://example');
    vi.stubEnv('IMAGE_PROXY_SECRET', 'test-image-proxy-secret');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('查询预览图字段', async () => {
    const { query } = await snapshot({});
    expect(query.mock.calls.some(([sql]) => sql.includes('preview_image_url'))).toBe(true);
  });

  it('摘要按 Unicode 码点截断，清洗后再次处理不改变内容', async () => {
    for (const length of [1, 274, 275, 276, 277, 278, 279, 280, 320]) {
      const raw = '  开始 \n ' + '🌍'.repeat(length) + '  结束  ';
      const { article } = await snapshot({ summary: raw });
      const text = '开始 ' + '🌍'.repeat(length) + ' 结束';
      const expected = length + 6 <= 280 ? text : '开始 ' + '🌍'.repeat(Math.min(276, length)) + '…';
      expect(article.summary).toBe(expected);
      expect((await snapshot({ summary: article.summary })).article.summary).toBe(expected);
    }
  });

  const source = 'https://img.example.com/card.jpg';
  it('未设置代理时保留相对图片地址', async () => {
    vi.stubEnv('IMAGE_PROXY_SECRET', '');
    for (const path of ['img/card.jpg', '../images/card.png', './icon.svg']) {
      const { article, icon } = await snapshot({ previewImage: path }, path);
      expect([article.previewImage, icon]).toEqual([path, path]);
    }
  });

  it.each(['', '&amp;', '&#38;', '&#x26;'])('无代理时保留原图并解码 %s', async entity => {
    vi.stubEnv('IMAGE_PROXY_SECRET', '');
    const { article } = await snapshot({ previewImage: source + (entity && '?foo=1' + entity + 'bar=2') });
    expect(article.previewImage).toBe(source + (entity && '?foo=1&bar=2'));
  });

  it.each(['', '&amp;', '&#38;', '&#x26;'])('代理地址只对文章缩略图设置尺寸，且正确处理 %s', async entity => {
    const url = source + (entity && '?foo=1' + entity + 'bar=2');
    const { article, icon } = await snapshot({ previewImage: url }, url);
    for (const [value, thumbnail] of [[icon, false], [article.previewImage, true]] as const) {
      const proxy = new URL(value!, 'https://reader.example');
      expect(proxy.pathname).toBe('/api/media/image');
      expect(proxy.searchParams.get('sig')).toBeTruthy();
      expect(proxy.searchParams.get('url')).toBe(source + (entity && '?foo=1&bar=2'));
      expect(['w', 'h', 'q'].map(key => proxy.searchParams.get(key))).toEqual(
        thumbnail ? ['192', '164', '72'] : [null, null, null],
      );
    }
  });

  it('内部图标不代理，过期地址不下发', async () => {
    const path = '/api/feeds/feed-1/favicon';
    const { icon, article } = await snapshot({ previewImage: source + '?x-expires=1&x-signature=expired' }, path);
    expect(icon).toBe(path);
    expect(article.previewImage).toBeNull();
  });

  it('异常地址或越界字符引用不能导致整页加载失败', async () => {
    for (const value of ['https://[', 'not a url', 'http://']) {
      const { article, icon } = await snapshot({ previewImage: value }, value);
      expect([article.previewImage, icon]).toEqual([null, null]);
    }
    for (const entity of ['&#1114112;', '&#x110000;', '&#' + '9'.repeat(400) + ';', '&constructor;']) {
      const path = '/img/' + entity;
      const { article, icon } = await snapshot({ previewImage: path }, path);
      expect([article.previewImage, icon]).toEqual([path, path]);
    }
  });

  it('保留失败摘要会话的草稿和原始错误信息', async () => {
    const { article } = await snapshot({
      aiSummarySessionId: 'session-1',
      aiSummarySessionStatus: 'failed',
      aiSummarySessionDraftText: 'TL;DR',
      aiSummarySessionFinalText: null,
      aiSummarySessionErrorCode: 'ai_timeout',
      aiSummarySessionErrorMessage: '请求超时',
      aiSummarySessionRawErrorMessage: '429 rate limit',
      aiSummarySessionStartedAt: '2026-03-08T00:00:00.000Z',
      aiSummarySessionFinishedAt: '2026-03-08T00:00:05.000Z',
      aiSummarySessionUpdatedAt: '2026-03-08T00:00:05.000Z',
    });
    expect(article.aiSummarySession).toEqual({
      id: 'session-1', status: 'failed', draftText: 'TL;DR', finalText: null,
      errorCode: 'ai_timeout', errorMessage: '请求超时', rawErrorMessage: '429 rate limit',
      startedAt: '2026-03-08T00:00:00.000Z',
      finishedAt: '2026-03-08T00:00:05.000Z',
      updatedAt: '2026-03-08T00:00:05.000Z',
    });
  });
});
