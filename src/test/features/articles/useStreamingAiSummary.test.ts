import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamingAiSummaryApi } from '../../../features/articles/hooks/useStreamingAiSummary';
import { useStreamingAiSummary } from '../../../features/articles/hooks/useStreamingAiSummary';

const {
  beginDeferredOperationMock,
  resolveDeferredOperationMock,
  failDeferredOperationMock,
} = vi.hoisted(() => ({
  beginDeferredOperationMock: vi.fn(),
  resolveDeferredOperationMock: vi.fn(),
  failDeferredOperationMock: vi.fn(),
}));

vi.mock('../../../features/notifications/userOperationNotifier', () => ({
  beginDeferredOperation: (...args: unknown[]) => beginDeferredOperationMock(...args),
  resolveDeferredOperation: (...args: unknown[]) => resolveDeferredOperationMock(...args),
  failDeferredOperation: (...args: unknown[]) => failDeferredOperationMock(...args),
}));

class FakeEventSource {
  private listeners = new Map<string, Set<(event: Event) => void>>();

  private nextEventId = 0;

  close = vi.fn();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const fn =
      typeof listener === 'function'
        ? (listener as (event: Event) => void)
        : (event: Event) => listener.handleEvent(event);
    const set = this.listeners.get(type) ?? new Set<(event: Event) => void>();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const fn =
      typeof listener === 'function'
        ? (listener as (event: Event) => void)
        : (event: Event) => listener.handleEvent(event);
    const set = this.listeners.get(type);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) {
      this.listeners.delete(type);
    }
  }

  emit(eventType: string, payload: Record<string, unknown>, eventId = String(++this.nextEventId)) {
    const event = new MessageEvent(eventType, {
      data: JSON.stringify(payload),
      lastEventId: eventId,
    });
    for (const listener of this.listeners.get(eventType) ?? []) {
      listener(event);
    }
  }
}

describe('useStreamingAiSummary', () => {
  beforeEach(() => {
    beginDeferredOperationMock.mockReset();
    resolveDeferredOperationMock.mockReset();
    failDeferredOperationMock.mockReset();
  });

  it('does not open a stream when the snapshot arrives after unmount', async () => {
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({ enqueued: true }),
      getArticleAiSummarySnapshot: vi.fn().mockResolvedValue({
        session: { status: 'running' }, segments: [],
      }),
      createArticleAiSummaryEventSource: vi.fn(() => new FakeEventSource() as unknown as EventSource),
    };
    const { result, unmount } = renderHook(() => useStreamingAiSummary({ articleId: '1', api }));
    await act(async () => {
      const pending = result.current.requestSummary();
      await Promise.resolve();
      unmount();
      await pending;
    });
    expect(api.createArticleAiSummaryEventSource).not.toHaveBeenCalled();
  });

  it('drops a pending request when returning to the article before enqueue finishes', async () => {
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({ enqueued: true }),
      getArticleAiSummarySnapshot: vi.fn(),
      createArticleAiSummaryEventSource: vi.fn(),
    };
    const { result, rerender } = renderHook(
      (articleId: string) => useStreamingAiSummary({ articleId, api }),
      { initialProps: '1' },
    );
    let pending!: Promise<void>;
    act(() => { pending = result.current.requestSummary(); });
    expect(result.current.loading).toBe(true);
    rerender('2');
    rerender('1');
    await act(async () => { await pending; });
    expect(result.current.loading).toBe(false);
    expect(api.getArticleAiSummarySnapshot).not.toHaveBeenCalled();
  });

  it('appends deltas to the newer snapshot already visible in the reader', () => {
    const stream = new FakeEventSource();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn(),
      getArticleAiSummarySnapshot: vi.fn(),
      createArticleAiSummaryEventSource: () => stream as unknown as EventSource,
    };
    const { result, rerender } = renderHook(
      ({ draftText, updatedAt }) => useStreamingAiSummary({
        articleId: '1', api,
        initialSession: {
          id: 's1', status: 'running', draftText, updatedAt, startedAt: '2026-01-01T00:00:00Z',
          finalText: null, errorCode: null, errorMessage: null, finishedAt: null,
        },
      }),
      { initialProps: { draftText: '甲', updatedAt: '2026-01-01T00:00:01Z' } },
    );
    rerender({ draftText: '甲乙', updatedAt: '2026-01-01T00:00:02Z' });
    act(() => stream.emit('summary.delta', { deltaText: '丙' }));
    expect(result.current.session?.draftText).toBe('甲乙丙');
  });

  it('loads summary snapshot and applies SSE delta events', async () => {
    const fakeEventSource = new FakeEventSource();
    const onCompleted = vi.fn();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'job-1',
        sessionId: 'session-1',
      }),
      getArticleAiSummarySnapshot: vi.fn().mockResolvedValue({
        session: {
          id: 'session-1',
          status: 'running',
          draftText: 'TL;DR',
          finalText: null,
          errorCode: null,
          errorMessage: null,
          startedAt: '2026-03-09T00:00:00.000Z',
          finishedAt: null,
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      }),
      createArticleAiSummaryEventSource: vi
        .fn()
        .mockReturnValue(fakeEventSource as unknown as EventSource),
    };

    const { result } = renderHook(() =>
      useStreamingAiSummary({ articleId: 'article-1', api, onCompleted }),
    );

    await act(async () => {
      await result.current.requestSummary();
    });

    expect(api.getArticleAiSummarySnapshot).toHaveBeenCalledWith('article-1');
    expect(api.createArticleAiSummaryEventSource).toHaveBeenCalledWith('article-1');
    await waitFor(() => {
      expect(result.current.session?.draftText).toBe('TL;DR');
    });

    await act(async () => {
      fakeEventSource.emit('summary.delta', { deltaText: '\n- 第一条' });
    });
    expect(result.current.session?.draftText).toBe('TL;DR\n- 第一条');
    await act(async () => {
      // 同一事件重放以及迟到的更旧事件都不能重复追加或覆盖最新草稿。
      fakeEventSource.emit('summary.delta', { deltaText: '\n- 第一条' }, '1');
      fakeEventSource.emit('summary.snapshot', { draftText: '过期草稿' }, '0');
    });
    expect(result.current.session?.draftText).toBe('TL;DR\n- 第一条');


    await act(async () => {
      fakeEventSource.emit('summary.snapshot', { draftText: 'TL;DR\n- 第一条\n- 第二条' });
    });
    expect(result.current.session?.draftText).toBe('TL;DR\n- 第一条\n- 第二条');

    await act(async () => {
      fakeEventSource.emit('session.completed', { finalText: 'TL;DR\n- 第一条\n- 第二条' });
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.session?.status).toBe('succeeded');
    expect(result.current.session?.finalText).toBe('TL;DR\n- 第一条\n- 第二条');
    expect(fakeEventSource.close).toHaveBeenCalled();
    expect(onCompleted).toHaveBeenCalledWith('article-1');
  });

  it('treats already_enqueued summary as deferred started and resolves on session.completed', async () => {
    const fakeEventSource = new FakeEventSource();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: false,
        reason: 'already_enqueued',
        sessionId: 'session-1',
      }),
      getArticleAiSummarySnapshot: vi.fn().mockResolvedValue({
        session: {
          id: 'session-1',
          status: 'running',
          draftText: '',
          finalText: null,
          errorCode: null,
          errorMessage: null,
          rawErrorMessage: null,
          startedAt: '2026-03-09T00:00:00.000Z',
          finishedAt: null,
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      }),
      createArticleAiSummaryEventSource: vi
        .fn()
        .mockReturnValue(fakeEventSource as unknown as EventSource),
    };

    const { result } = renderHook(() =>
      useStreamingAiSummary({ articleId: 'article-1', api }),
    );

    await act(async () => {
      await result.current.requestSummary();
    });

    expect(beginDeferredOperationMock).toHaveBeenCalledWith({
      actionKey: 'article.aiSummary.generate',
      trackingKey: 'session-1',
    });

    await act(async () => {
      fakeEventSource.emit('session.completed', { finalText: '摘要完成' });
    });

    expect(resolveDeferredOperationMock).toHaveBeenCalledWith({
      actionKey: 'article.aiSummary.generate',
      trackingKey: 'session-1',
    });
  });

  it('closes old EventSource when articleId changes or unmounts', async () => {
    const firstEventSource = new FakeEventSource();
    const secondEventSource = new FakeEventSource();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'job-1',
        sessionId: 'session-1',
      }),
      getArticleAiSummarySnapshot: vi
        .fn()
        .mockResolvedValueOnce({
          session: {
            id: 'session-1',
            status: 'running',
            draftText: 'TL;DR',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            startedAt: '2026-03-09T00:00:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:00:00.000Z',
          },
        })
        .mockResolvedValueOnce({
          session: {
            id: 'session-2',
            status: 'running',
            draftText: '摘要 2',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            startedAt: '2026-03-09T00:01:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:01:00.000Z',
          },
        }),
      createArticleAiSummaryEventSource: vi
        .fn()
        .mockReturnValueOnce(firstEventSource as unknown as EventSource)
        .mockReturnValueOnce(secondEventSource as unknown as EventSource),
    };

    const { result, rerender, unmount } = renderHook(
      ({ articleId }) => useStreamingAiSummary({ articleId, api }),
      { initialProps: { articleId: 'article-1' } },
    );

    await act(async () => {
      await result.current.requestSummary();
    });
    const closeCallsBeforeRerender = firstEventSource.close.mock.calls.length;

    rerender({ articleId: 'article-2' });

    await act(async () => {
      await result.current.requestSummary();
    });
    expect(firstEventSource.close.mock.calls.length).toBeGreaterThan(closeCallsBeforeRerender);

    unmount();
    expect(secondEventSource.close).toHaveBeenCalled();
  });

  it('preserves draft text for each article when switching away and back', async () => {
    const articleOneStream = new FakeEventSource();
    const articleTwoStream = new FakeEventSource();
    const reconnectArticleOneStream = new FakeEventSource();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'job-1',
        sessionId: 'session-1',
      }),
      getArticleAiSummarySnapshot: vi.fn().mockImplementation(async (articleId: string) => {
        if (articleId === 'article-1') {
          return {
            session: {
              id: 'session-1',
              status: 'running',
              draftText: 'TL;DR',
              finalText: null,
              errorCode: null,
              errorMessage: null,
              startedAt: '2026-03-09T00:00:00.000Z',
              finishedAt: null,
              updatedAt: '2026-03-09T00:00:00.000Z',
            },
          };
        }

        return {
          session: {
            id: 'session-2',
            status: 'running',
            draftText: '摘要 2',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            startedAt: '2026-03-09T00:01:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:01:00.000Z',
          },
        };
      }),
      createArticleAiSummaryEventSource: vi
        .fn()
        .mockReturnValueOnce(articleOneStream as unknown as EventSource)
        .mockReturnValueOnce(articleTwoStream as unknown as EventSource)
        .mockReturnValueOnce(reconnectArticleOneStream as unknown as EventSource),
    };

    const { result, rerender } = renderHook(
      ({ articleId }) => useStreamingAiSummary({ articleId, api }),
      { initialProps: { articleId: 'article-1' } },
    );

    await act(async () => {
      await result.current.requestSummary();
    });

    await act(async () => {
      articleOneStream.emit('summary.delta', { deltaText: '\n- 第一条' });
    });

    expect(result.current.session?.draftText).toBe('TL;DR\n- 第一条');

    rerender({ articleId: 'article-2' });

    await act(async () => {
      await result.current.requestSummary();
    });

    await waitFor(() => {
      expect(result.current.session?.draftText).toBe('摘要 2');
    });

    rerender({ articleId: 'article-1' });

    await waitFor(() => {
      expect(result.current.session?.draftText).toBe('TL;DR\n- 第一条');
    });

    await waitFor(() => {
      expect(api.createArticleAiSummaryEventSource).toHaveBeenNthCalledWith(3, 'article-1');
    });
  });

  it('keeps raw error message from session.failed events', async () => {
    const fakeEventSource = new FakeEventSource();
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'job-1',
        sessionId: 'session-1',
      }),
      getArticleAiSummarySnapshot: vi.fn().mockResolvedValue({
        session: {
          id: 'session-1',
          status: 'running',
          draftText: 'TL;DR',
          finalText: null,
          errorCode: null,
          errorMessage: null,
          rawErrorMessage: null,
          startedAt: '2026-03-09T00:00:00.000Z',
          finishedAt: null,
          updatedAt: '2026-03-09T00:00:00.000Z',
        },
      }),
      createArticleAiSummaryEventSource: vi
        .fn()
        .mockReturnValue(fakeEventSource as unknown as EventSource),
    };

    const { result } = renderHook(() =>
      useStreamingAiSummary({ articleId: 'article-1', api }),
    );

    await act(async () => {
      await result.current.requestSummary();
    });

    await act(async () => {
      fakeEventSource.emit('session.failed', {
        errorCode: 'ai_rate_limited',
        errorMessage: '请求太频繁了，请稍后重试',
        rawErrorMessage: '429 rate limit',
      });
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.session?.status).toBe('failed');
    expect(result.current.session?.rawErrorMessage).toBe('429 rate limit');
    expect(result.current.session?.errorMessage).toBe('请求太频繁了，请稍后重试');
  });

  it('marks missingApiKey when enqueue returns missing_ai_config', async () => {
    const api: StreamingAiSummaryApi = {
      enqueueArticleAiSummary: vi.fn().mockResolvedValue({
        enqueued: false,
        reason: 'missing_ai_config',
      }),
      getArticleAiSummarySnapshot: vi.fn(),
      createArticleAiSummaryEventSource: vi.fn(),
    };

    const { result } = renderHook(() =>
      useStreamingAiSummary({ articleId: 'article-1', api }),
    );

    await act(async () => {
      await result.current.requestSummary();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.missingApiKey).toBe(true);
    expect(api.getArticleAiSummarySnapshot).not.toHaveBeenCalled();
  });

  it('marks session failed when stream has no terminal events for a long time', async () => {
    vi.useFakeTimers();
    try {
      const fakeEventSource = new FakeEventSource();
      const api: StreamingAiSummaryApi = {
        enqueueArticleAiSummary: vi.fn().mockResolvedValue({
          enqueued: true,
          jobId: 'job-1',
          sessionId: 'session-1',
        }),
        getArticleAiSummarySnapshot: vi.fn().mockResolvedValue({
          session: {
            id: 'session-1',
            status: 'running',
            draftText: 'TL;DR',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            rawErrorMessage: 'upstream 429 rate limit',
            startedAt: '2026-03-09T00:00:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:00:00.000Z',
          },
        }),
        createArticleAiSummaryEventSource: vi
          .fn()
          .mockReturnValue(fakeEventSource as unknown as EventSource),
      };

      const { result } = renderHook(() =>
        useStreamingAiSummary({ articleId: 'article-1', api }),
      );

      await act(async () => {
        await result.current.requestSummary();
      });

      expect(result.current.loading).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(result.current.loading).toBe(false);
      expect(result.current.session?.status).toBe('failed');
      expect(result.current.session?.errorCode).toBe('ai_timeout');
      expect(result.current.session?.rawErrorMessage).toBe('upstream 429 rate limit');
      expect(fakeEventSource.close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
