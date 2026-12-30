import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_DIGEST_VIEW_ID } from '@/lib/reader/view';

const { runImmediateFailureMock, runImmediateSuccessMock } = vi.hoisted(() => ({
  runImmediateFailureMock: vi.fn(),
  runImmediateSuccessMock: vi.fn(),
}));

type AppStoreModule = typeof import('../../store/appStore');
let useAppStore: AppStoreModule['useAppStore'];
let fetchMock: ReturnType<typeof vi.fn>;

vi.mock('../../features/notifications/userOperationNotifier', () => ({
  runImmediateSuccess: (...args: unknown[]) => runImmediateSuccessMock(...args),
  runImmediateFailure: (...args: unknown[]) => runImmediateFailureMock(...args),
}));

function jsonResponse(payload: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

function getFetchCallUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return String(input);
}

function getFetchCallMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (typeof Request !== 'undefined' && input instanceof Request) return input.method;
  return init?.method ?? 'GET';
}

async function getFetchCallJsonBody(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  let bodyText: string | undefined;

  if (typeof Request !== 'undefined' && input instanceof Request) {
    try {
      bodyText = await input.text();
    } catch {
      bodyText = undefined;
    }
  } else if (typeof init?.body === 'string') {
    bodyText = init.body;
  }

  if (!bodyText) return {};
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>;
  } catch {
    // ignore
  }
  return {};
}

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createSnapshotFeed(id: string, title: string, unreadCount = 1) {
  return {
    id,
    title,
    url: `https://example.com/${id}.xml`,
    siteUrl: `https://example.com/${id}`,
    iconUrl: null,
    enabled: true,
    fullTextOnOpenEnabled: false,
    fullTextOnFetchEnabled: false,
    aiSummaryOnOpenEnabled: false,
    aiSummaryOnFetchEnabled: false,
    bodyTranslateOnFetchEnabled: false,
    bodyTranslateOnOpenEnabled: false,
    titleTranslateEnabled: false,
    bodyTranslateEnabled: false,
    articleListDisplayMode: 'card' as const,
    categoryId: null,
    fetchIntervalMinutes: 30,
    lastFetchStatus: null,
    lastFetchError: null,
    unreadCount,
  };
}

function createSnapshotArticle(id: string, feedId: string, title: string) {
  return {
    id,
    feedId,
    title,
    titleOriginal: title,
    titleZh: null,
    summary: `${title} summary`,
    previewImage: null,
    author: null,
    publishedAt: '2026-03-09T10:00:00.000Z',
    link: `https://example.com/articles/${id}`,
    filterStatus: 'passed' as const,
    isFiltered: false,
    filteredBy: [],
    isRead: false,
    isStarred: false,
    bodyTranslationEligible: false,
    bodyTranslationBlockedReason: null,
  };
}

function createSnapshotPage(input: {
  feeds?: ReturnType<typeof createSnapshotFeed>[];
  items: ReturnType<typeof createSnapshotArticle>[];
  nextCursor?: string | null;
  totalCount?: number;
}) {
  return {
    categories: [],
    feeds: input.feeds ?? [createSnapshotFeed('feed-1', 'Example', input.totalCount ?? input.items.length)],
    articles: {
      items: input.items,
      nextCursor: input.nextCursor ?? null,
      totalCount: input.totalCount ?? input.items.length,
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  vi.resetModules();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  runImmediateSuccessMock.mockReset();
  runImmediateFailureMock.mockReset();
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');

  ({ useAppStore } = await import('../../store/appStore'));
});

describe('appStore api integration', () => {
  it('分页切点和重叠量不改变时间与大整数 ID 的顺序，空时间按纪元排序', async () => {
    const dates = ['2026-03-09T10:00:00.000001Z', '2026-03-09T10:00:00.000Z', '2026-03-09T10:00:00.000Z', null, '1969-01-01T00:00:00.000Z'];
    const ids = ['1', '9007199254740993', '9007199254740992', '10', '9'];
    const items = ids.map((id, i) => ({ ...createSnapshotArticle(id, 'feed-1', id), publishedAt: dates[i] }));
    for (let cut = 1; cut < items.length; cut++) {
      for (let start = 0; start <= cut; start++) {
        for (const [page, nextCursor] of [[items.slice(0, cut), 'next'], [items.slice(start), null]] as const) {
          fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: {
            categories: [], feeds: [], articles: { items: page, nextCursor, totalCount: items.length },
          } }));
        }
        await useAppStore.getState().loadSnapshot();
        await useAppStore.getState().loadMoreSnapshot();
        expect(useAppStore.getState().articles.map(item => item.id)).toEqual(ids);
      }
    }
  });

  it('轮询总数不变时，先比较微秒再比较 ID 来判断新文章', async () => {
    const boundary = { ...createSnapshotArticle('100', 'feed-1', '边界'), publishedAt: '2026-03-09T10:00:00.000010Z' };
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [boundary] }) }));
    await useAppStore.getState().loadSnapshot();
    for (const [id, us, newer] of [['99', '000011', true], ['101', '000009', false]] as const) {
      const items = [{ id, publishedAt: '2026-03-09T10:00:00.' + us + 'Z' }];
      fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: { articles: { items, totalCount: 1 } } }));
      await useAppStore.getState().checkForNewArticles();
      expect(useAppStore.getState().newArticlesAvailable).toBe(newer);
    }
  });

  it('detects new articles without replacing the reading session', async () => {
    const oldArticle = createSnapshotArticle('100', 'feed-1', '旧文章');
    const newArticle = { ...createSnapshotArticle('101', 'feed-1', '新文章'), publishedAt: '2026-03-10T10:00:00.000Z' };
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [oldArticle] }) }));
    await useAppStore.getState().loadSnapshot();
    useAppStore.setState({ selectedArticleId: '100' });
    const previous = useAppStore.getState();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: {
      articles: {
        items: [newArticle, oldArticle].map(({ id, publishedAt }) => ({ id, publishedAt })),
        totalCount: 2,
      },
    } }));

    await useAppStore.getState().checkForNewArticles();

    expect(getFetchCallUrl(fetchMock.mock.calls[1][0])).toContain('mode=updates');
    const state = useAppStore.getState();
    expect(state.newArticlesAvailable).toBe(true);
    expect(state.articles).toBe(previous.articles);
    expect(state.feeds).toBe(previous.feeds);
    expect(state.articleDetailCache).toBe(previous.articleDetailCache);
    expect(state.selectedArticleId).toBe('100');
    expect(state.articleListNextCursor).toBe(previous.articleListNextCursor);
    expect(state.snapshotLoading).toBe(false);
  });

  it('does not mistake older unread pagination rows for new articles', async () => {
    const oldArticle = createSnapshotArticle('100', 'feed-1', '旧文章');
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [oldArticle], totalCount: 10, nextCursor: 'page-2' }) }));
    await useAppStore.getState().loadSnapshot();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({
      items: [{ ...createSnapshotArticle('99', 'feed-1', '更早的文章'), publishedAt: '2026-03-08T10:00:00.000Z' }],
      totalCount: 9,
    }) }));

    await useAppStore.getState().checkForNewArticles();

    expect(useAppStore.getState().newArticlesAvailable).toBe(false);
  });

  it('detects backdated arrivals outside the first page from the matching total', async () => {
    const article = createSnapshotArticle('100', 'feed-1', '首页文章');
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [article], totalCount: 100, nextCursor: 'page-2' }) }));
    await useAppStore.getState().loadSnapshot();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [article], totalCount: 101, nextCursor: 'page-2' }) }));
    await useAppStore.getState().checkForNewArticles();
    expect(useAppStore.getState().newArticlesAvailable).toBe(true);
  });

  it('does not overlap background checks and retains the prompt after a failed check', async () => {
    useAppStore.setState({ newArticlesAvailable: true });
    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);
    const checking = useAppStore.getState().checkForNewArticles();
    await flushPromises();
    await useAppStore.getState().checkForNewArticles();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    deferred.reject(new Error('offline'));
    await checking;
    expect(useAppStore.getState().newArticlesAvailable).toBe(true);
  });

  it('ignores a background check after leaving and returning to the same view', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [] }) }));
    await useAppStore.getState().loadSnapshot();
    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);
    const checking = useAppStore.getState().checkForNewArticles();
    await flushPromises();
    useAppStore.getState().setSelectedView('feed-1');
    useAppStore.getState().setSelectedView('all');
    deferred.resolve(jsonResponse({ ok: true, data: createSnapshotPage({ items: [createSnapshotArticle('101', 'feed-1', '新文章')] }) }));
    await checking;

    expect(useAppStore.getState().newArticlesAvailable).toBe(false);
  });

  it('merges new articles while keeping loaded pages, current details and unread retention', async () => {
    const first = { ...createSnapshotArticle('100', 'feed-1', '第一页'), aiSummarySession: null };
    const second = { ...createSnapshotArticle('99', 'feed-1', '第二页'), publishedAt: '2026-03-08T10:00:00.000Z' };
    const incoming = { ...createSnapshotArticle('101', 'feed-1', '新文章'), publishedAt: '2026-03-10T10:00:00.000Z' };
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [first], nextCursor: 'page-2', totalCount: 2 }) }));
    await useAppStore.getState().loadSnapshot();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [second], totalCount: 2 }) }));
    await useAppStore.getState().loadMoreSnapshot();
    const detail = { ...useAppStore.getState().articles[0], content: '<p>正在阅读的正文</p>', isRead: true };
    useAppStore.setState({ selectedArticleId: '100', articleDetailCache: { '100': detail }, newArticlesAvailable: true });
    const loadingStates: boolean[] = [];
    const unsubscribe = useAppStore.subscribe(state => loadingStates.push(state.snapshotLoading));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({ items: [incoming, first], totalCount: 3 }) }));

    await useAppStore.getState().loadSnapshot({ preserveArticles: true });
    unsubscribe();

    const state = useAppStore.getState();
    expect(state.articles.map(article => article.id)).toEqual(['101', '100', '99']);
    expect(state.selectedArticleId).toBe('100');
    expect(state.articleDetailCache['100'].content).toBe(detail.content);
    expect(state.articles.find(article => article.id === '100')?.content).toBe(detail.content);
    expect(fetchMock.mock.calls.some(([request]) => getFetchCallUrl(request).includes('/api/articles/100'))).toBe(false);
    expect(state.newArticlesAvailable).toBe(false);
    expect(state.newArticlesLoading).toBe(false);
    expect(loadingStates.every(value => !value)).toBe(true);
  });

  it.each(['switch', 'preload'])('ignores stale flags and counts from another view (%s)', async (mode) => {
    if (mode === 'preload') useAppStore.getState().setSelectedView('feed-1');
    const old = createDeferred<Response>();
    const article = createSnapshotArticle('1', 'feed-1', '文章');
    fetchMock.mockReturnValueOnce(old.promise);
    const loading = useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    if (mode === 'switch') useAppStore.getState().setSelectedView('feed-1');
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: createSnapshotPage({
      feeds: [createSnapshotFeed('feed-1', 'Example', 0)],
      items: [{ ...article, isRead: true, isStarred: true }],
    }) }));
    await useAppStore.getState().loadSnapshot();
    old.resolve(jsonResponse({ ok: true, data: createSnapshotPage({ items: [article] }) }));
    await loading;

    const state = useAppStore.getState();
    expect(state.feeds[0].unreadCount).toBe(0);
    expect(state.articles[0]).toMatchObject({ isRead: true, isStarred: true });
  });

  function queuePage(ids: string[], nextCursor: string | null, totalCount: number) {
    const items = ids.map(id => createSnapshotArticle(id, 'feed-1', id));
    fetchMock.mockResolvedValueOnce(jsonResponse({
      ok: true, data: createSnapshotPage({ items, nextCursor, totalCount }),
    }));
  }

  it('continues from the loaded tail after merging an overlapping first page', async () => {
    queuePage(['5', '4'], 'after-4', 5);
    queuePage(['3', '2'], 'after-2', 5);
    queuePage(['6', '5'], 'after-5', 6);
    queuePage(['1'], null, 6);
    const store = useAppStore.getState();
    await store.loadSnapshot();
    await store.loadMoreSnapshot();
    await store.loadSnapshot({ preserveArticles: true });
    await store.loadMoreSnapshot();

    expect(getFetchCallUrl(fetchMock.mock.calls[3][0])).toContain('cursor=after-2');
    expect(useAppStore.getState().articles).toHaveLength(6);
  });

  it('keeps an exhausted tail and orders simultaneous arrivals by numeric ID', async () => {
    queuePage(['9', '8'], null, 2);
    queuePage(['10', '9'], 'after-9', 3);
    await useAppStore.getState().loadSnapshot();
    await useAppStore.getState().loadSnapshot({ preserveArticles: true });
    const state = useAppStore.getState();
    expect(state.articles.map(article => article.id)).toEqual(['10', '9', '8']);
    expect(state.articleListHasMore).toBe(false);
    expect(state.articleListNextCursor).toBeNull();
  });

  it.each([
    { head: ['6', '5'], cursor: 'after-5', total: 6 },
    { head: ['3', '2'], cursor: 'after-2', total: 3 },
  ])('keeps a path to unseen rows after a full new page or a backdated arrival ($cursor)', async ({ head, cursor, total }) => {
    queuePage(['3', '2'], null, 2);
    queuePage(head, cursor, total);
    await useAppStore.getState().loadSnapshot();
    await useAppStore.getState().loadSnapshot({ preserveArticles: true });
    expect(useAppStore.getState().articleListNextCursor).toBe(cursor);
    expect(useAppStore.getState().articleListHasMore).toBe(true);
  });

  it('keeps the new articles prompt available when loading fails', async () => {
    useAppStore.setState({ newArticlesAvailable: true });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await useAppStore.getState().loadSnapshot({ preserveArticles: true });
    expect(useAppStore.getState().newArticlesAvailable).toBe(true);
    expect(useAppStore.getState().newArticlesLoading).toBe(false);
  });

  it('bounds cached bodies across views, protects the selection and reloads evicted details', async () => {
    const ids = Array.from({ length: 52 }, (_, i) => String(100 - i));
    const store = useAppStore.getState();
    queuePage(ids, null, ids.length);
    await store.loadSnapshot();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const id = new URL(getFetchCallUrl(input)).pathname.split('/').at(-1)!;
      return jsonResponse({ ok: true, data: {
        ...createSnapshotArticle(id, 'feed-1', id),
        contentHtml: 'body-' + id, aiTranslationZhHtml: 'translation-' + id, isStarred: true,
      } });
    });
    await store.refreshArticle('100');
    await store.refreshArticle('99');
    store.setSelectedView('feed-1');
    queuePage(ids, null, ids.length);
    await store.loadSnapshot();
    store.setSelectedArticle('100');
    for (const id of ids.slice(2)) await store.refreshArticle(id);

    const state = useAppStore.getState();
    expect(Object.keys(state.articleDetailCache)).toHaveLength(50);
    expect(state.articleDetailCache['100'].content).toBe('body-100');
    expect(state.articleDetailCache['99']).toBeUndefined();
    for (const articles of [state.articles, state.articleSnapshotCache.all]) {
      const evicted = articles.find(item => item.id === '99')!;
      expect(evicted.content).toBe('');
      expect(evicted.aiTranslationZhHtml).toBeUndefined();
    }
    store.setSelectedArticle('99');
    await flushPromises();
    expect(useAppStore.getState().articleDetailCache['99'].content).toBe('body-99');
  });

  it('keeps recent view snapshots and releases older views', async () => {
    const store = useAppStore.getState();
    for (let i = 1; i <= 12; i++) {
      store.setSelectedView(String(i));
      queuePage([String(i)], null, 1);
      await store.loadSnapshot();
    }
    expect(Object.keys(useAppStore.getState().articleSnapshotCache)).toHaveLength(10);
    store.setSelectedView('11');
    expect(useAppStore.getState().articles[0].id).toBe('11');
    store.setSelectedView('1');
    expect(useAppStore.getState().articles).toEqual([]);
  });

  it('does not rebuild unrelated lists on a flag change', async () => {
    const store = useAppStore.getState();
    queuePage(['1'], null, 1);
    await store.loadSnapshot({ view: 'feed-1' });
    queuePage(['2'], null, 1);
    await store.loadSnapshot();
    const previous = useAppStore.getState().articleSnapshotCache['feed-1'];
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: {} }));
    store.markAsRead('2');
    await flushPromises();
    expect(useAppStore.getState().articles[0].isRead).toBe(true);
    expect(useAppStore.getState().articleSnapshotCache['feed-1']).toBe(previous);
  });

  // 使用可控制完成顺序的请求，验证失败恢复和连续操作，而非依赖真实网络时序。
  async function seedArticleMutationState() {
    const { mapFeedDto, mapSnapshotArticleItem } = await import('@/lib/api/apiClient');
    const article = {
      ...mapSnapshotArticleItem(createSnapshotArticle('art-1', 'feed-1', 'Hello')),
      content: '<p>缓存正文</p>',
    };
    useAppStore.setState({
      feeds: [mapFeedDto(createSnapshotFeed('feed-1', 'Example', 3), new Map())],
      articles: [article],
      articleDetailCache: { 'art-1': article },
      articleSnapshotCache: { all: [article], 'feed-1': [article], starred: [article] },
      selectedView: 'all',
    });
  }

  function expectArticleFlagEverywhere(flag: 'isRead' | 'isStarred', value: boolean) {
    const state = useAppStore.getState();
    expect(state.articles.find((article) => article.id === 'art-1')?.[flag]).toBe(value);
    expect(state.articleDetailCache['art-1'][flag]).toBe(value);
    for (const articles of Object.values(state.articleSnapshotCache)) {
      expect(articles.find((article) => article.id === 'art-1')?.[flag]).toBe(value);
    }
  }

  it('restores failed read flags and unread counts across views without reverting a successful star', async () => {
    await seedArticleMutationState();
    const readRequest = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => readRequest.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: { updated: true } }));

    useAppStore.getState().markAsRead('art-1');
    expectArticleFlagEverywhere('isRead', true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(2);
    useAppStore.getState().toggleStar('art-1');
    useAppStore.getState().setSelectedView('feed-1');
    readRequest.reject(new Error('读取状态写入失败'));
    await flushPromises();
    await flushPromises();

    expectArticleFlagEverywhere('isRead', false);
    expectArticleFlagEverywhere('isStarred', true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(3);
    expect(runImmediateFailureMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: 'article.markRead' }),
    );
  });

  it('restores a failed favorite in every cached view and permits retry', async () => {
    await seedArticleMutationState();
    fetchMock.mockRejectedValueOnce(new Error('收藏失败'))
      .mockResolvedValue(jsonResponse({ ok: true, data: { updated: true } }));
    useAppStore.getState().toggleStar('art-1');
    expectArticleFlagEverywhere('isStarred', true);
    await flushPromises();
    expectArticleFlagEverywhere('isStarred', false);
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    expectArticleFlagEverywhere('isStarred', true);
  });

  it('serializes rapid favorite writes and rolls back to the last confirmed server value', async () => {
    await seedArticleMutationState();
    const first = createDeferred<Response>();
    const second = createDeferred<Response>();
    const bodies: Record<string, unknown>[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(await getFetchCallJsonBody(input, init));
      return bodies.length === 1 ? first.promise : second.promise;
    });
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    expect(bodies).toEqual([{ isStarred: true }]);
    expectArticleFlagEverywhere('isStarred', false);

    first.resolve(jsonResponse({ ok: true, data: { updated: true } }));
    await flushPromises();
    expect(bodies).toEqual([{ isStarred: true }, { isStarred: false }]);
    expectArticleFlagEverywhere('isStarred', false);
    second.reject(new Error('取消收藏失败'));
    await flushPromises();
    expectArticleFlagEverywhere('isStarred', true);
    expect(runImmediateSuccessMock).not.toHaveBeenCalled();
  });

  it('keeps a newer favorite intent when an earlier write fails', async () => {
    await seedArticleMutationState();
    const first = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => first.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: { updated: true } }));
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    useAppStore.getState().toggleStar('art-1');
    first.reject(new Error('旧请求失败'));
    await flushPromises();
    await flushPromises();
    expectArticleFlagEverywhere('isStarred', false);
    expect(runImmediateFailureMock).not.toHaveBeenCalled();
    expect(runImmediateSuccessMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: 'article.toggleStar', context: { starred: false } }),
    );
  });

  it('does not block writes for different articles', async () => {
    await seedArticleMutationState();
    const article = { ...useAppStore.getState().articles[0], id: 'art-2' };
    useAppStore.setState((state) => ({ articles: [...state.articles, article] }));
    const first = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => first.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: { updated: true } }));
    useAppStore.getState().toggleStar('art-1');
    useAppStore.getState().toggleStar('art-2');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().articles[1].isStarred).toBe(true);
    first.resolve(jsonResponse({ ok: true, data: { updated: true } }));
    await flushPromises();
  });

  it('discards snapshots that predate a successful mutation and reloads confirmed flags and counts', async () => {
    await seedArticleMutationState();
    const staleSnapshot = createDeferred<Response>();
    let snapshotCalls = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (getFetchCallMethod(input, init) === 'PATCH') {
        return jsonResponse({ ok: true, data: { updated: true } });
      }
      snapshotCalls += 1;
      if (snapshotCalls === 1) return staleSnapshot.promise;
      return jsonResponse({ ok: true, data: createSnapshotPage({
        feeds: [createSnapshotFeed('feed-1', 'Example', 2)],
        items: [{ ...createSnapshotArticle('art-1', 'feed-1', 'Hello'), isRead: true, isStarred: true }],
      }) });
    });
    const loading = useAppStore.getState().loadSnapshot();
    await flushPromises();
    useAppStore.getState().markAsRead('art-1');
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    await flushPromises();
    staleSnapshot.resolve(jsonResponse({ ok: true, data: createSnapshotPage({
      feeds: [createSnapshotFeed('feed-1', 'Example', 3)],
      items: [createSnapshotArticle('art-1', 'feed-1', 'Hello')],
    }) }));
    await loading;
    expect(snapshotCalls).toBe(2);
    expectArticleFlagEverywhere('isRead', true);
    expectArticleFlagEverywhere('isStarred', true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(2);
  });

  it('preserves pending flags when article detail refresh returns stale flags', async () => {
    await seedArticleMutationState();
    const writing = createDeferred<Response>();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (getFetchCallMethod(input, init) === 'PATCH') return writing.promise;
      return jsonResponse({ ok: true, data: {
        ...createSnapshotArticle('art-1', 'feed-1', 'Hello'),
        contentHtml: '<p>刷新正文</p>', contentFullHtml: null,
      } });
    });
    useAppStore.getState().toggleStar('art-1');
    await useAppStore.getState().refreshArticle('art-1');
    expectArticleFlagEverywhere('isStarred', true);
    expect(useAppStore.getState().articleDetailCache['art-1'].content).toContain('刷新正文');
    writing.reject(new Error('写入失败'));
    await flushPromises();
    expectArticleFlagEverywhere('isStarred', false);
    expect(useAppStore.getState().articleDetailCache['art-1'].content).toContain('刷新正文');
  });

  it('preserves a confirmed favorite when a detail request started during the write returns later', async () => {
    await seedArticleMutationState();
    const writing = createDeferred<Response>();
    const detail = createDeferred<Response>();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
      getFetchCallMethod(input, init) === 'PATCH' ? writing.promise : detail.promise,
    );
    useAppStore.getState().toggleStar('art-1');
    const refreshing = useAppStore.getState().refreshArticle('art-1');
    writing.resolve(jsonResponse({ ok: true, data: { updated: true } }));
    await flushPromises();
    detail.resolve(jsonResponse({ ok: true, data: {
      ...createSnapshotArticle('art-1', 'feed-1', 'Hello'),
      contentHtml: '<p>新正文</p>', contentFullHtml: null,
    } }));
    await refreshing;
    expectArticleFlagEverywhere('isStarred', true);
  });

  it('waits for pending writes before loading a snapshot', async () => {
    await seedArticleMutationState();
    const writing = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => writing.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: createSnapshotPage({
        feeds: [createSnapshotFeed('feed-1', 'Example', 3)],
        items: [{ ...createSnapshotArticle('art-1', 'feed-1', 'Hello'), isStarred: true }],
      }) }));
    useAppStore.getState().toggleStar('art-1');
    const loading = useAppStore.getState().loadSnapshot();
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    writing.resolve(jsonResponse({ ok: true, data: { updated: true } }));
    await loading;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expectArticleFlagEverywhere('isStarred', true);
  });

  it('keeps the final intent for three rapid favorite clicks with delayed responses', async () => {
    await seedArticleMutationState();
    const first = createDeferred<Response>();
    const bodies: Record<string, unknown>[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(await getFetchCallJsonBody(input, init));
      return bodies.length === 1 ? first.promise : jsonResponse({ ok: true, data: { updated: true } });
    });
    useAppStore.getState().toggleStar('art-1');
    useAppStore.getState().toggleStar('art-1');
    useAppStore.getState().toggleStar('art-1');
    await flushPromises();
    expect(bodies).toEqual([{ isStarred: true }]);
    expectArticleFlagEverywhere('isStarred', true);
    first.resolve(jsonResponse({ ok: true, data: { updated: true } }));
    await flushPromises();
    await flushPromises();
    expect(bodies).toEqual([{ isStarred: true }, { isStarred: false }, { isStarred: true }]);
    expectArticleFlagEverywhere('isStarred', true);
    expect(runImmediateSuccessMock).toHaveBeenCalledTimes(1);
  });

  it('restores only the failed article unread count when another read succeeds', async () => {
    await seedArticleMutationState();
    const article = { ...useAppStore.getState().articles[0], id: 'art-2' };
    useAppStore.setState((state) => ({ articles: [...state.articles, article] }));
    const first = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => first.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: { updated: true } }));
    useAppStore.getState().markAsRead('art-1');
    useAppStore.getState().markAsRead('art-2');
    await flushPromises();
    first.reject(new Error('第一篇已读失败'));
    await flushPromises();
    expectArticleFlagEverywhere('isRead', false);
    expect(useAppStore.getState().articles[1].isRead).toBe(true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(2);
  });

  it('does not invent an unread count when the original counter was zero', async () => {
    await seedArticleMutationState();
    useAppStore.setState((state) => ({ feeds: state.feeds.map((feed) => ({ ...feed, unreadCount: 0 })) }));
    fetchMock.mockRejectedValue(new Error('已读写入失败'));
    useAppStore.getState().markAsRead('art-1');
    await flushPromises();
    expectArticleFlagEverywhere('isRead', false);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(0);
  });

  it('does not undo a successful bulk read when an overlapping single read fails', async () => {
    await seedArticleMutationState();
    const first = createDeferred<Response>();
    fetchMock.mockImplementationOnce(() => first.promise)
      .mockResolvedValue(jsonResponse({ ok: true, data: { updatedCount: 3 } }));
    useAppStore.getState().markAsRead('art-1');
    useAppStore.getState().markAllAsRead('feed-1');
    await flushPromises();
    first.reject(new Error('单篇已读失败'));
    await flushPromises();
    expectArticleFlagEverywhere('isRead', true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(0);
  });

  it('marks only local subscriptions as read across mixed views and caches', async () => {
    await seedArticleMutationState();
    const { articles, feeds } = useAppStore.getState();
    const remote = { ...articles[0], id: 'remote', feedId: 'fever' };
    useAppStore.setState({
      feeds: [...feeds, { ...feeds[0], id: 'fever', provider: 'fever' }],
      articles: [...articles, remote],
      articleSnapshotCache: { all: [remote, ...articles] },
    });
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: { updatedCount: 3, task: null } }));
    useAppStore.getState().markAllAsRead();
    await flushPromises();

    expectArticleFlagEverywhere('isRead', true);
    const state = useAppStore.getState();
    expect(state.articles[1].isRead).toBe(false);
    expect(state.articleSnapshotCache.all[0].isRead).toBe(false);
    expect(state.feeds.map((feed) => feed.unreadCount)).toEqual([0, 3]);
  });

  it('keeps inactive Fever article state when only the local fallback succeeds', async () => {
    await seedArticleMutationState();
    useAppStore.setState((state) => ({ feeds: state.feeds.map((feed) => ({ ...feed, provider: 'fever' })) }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: { updatedCount: 0, task: null } }));
    useAppStore.getState().markAllAsRead('feed-1');
    await flushPromises();
    expectArticleFlagEverywhere('isRead', false);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(3);
  });

  it('does not treat a queued Fever batch as completed or zero its unread count', async () => {
    await seedArticleMutationState();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, data: { updatedCount: 0, task: {
      id: '7', feedId: 'feed-1', status: 'queued', totalCount: 3, succeededCount: 0, failedCount: 0, localUpdatedCount: 0, failures: [],
    } } }));
    useAppStore.getState().markAllAsRead('feed-1');
    await flushPromises();
    expectArticleFlagEverywhere('isRead', false);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(3);
    expect(runImmediateSuccessMock).not.toHaveBeenCalled();
  });

  it('leaves bulk read state intact on failure and updates all view caches on success', async () => {
    await seedArticleMutationState();
    fetchMock.mockRejectedValueOnce(new Error('批量已读失败'))
      .mockResolvedValue(jsonResponse({ ok: true, data: { updatedCount: 3 } }));
    useAppStore.getState().markAllAsRead('feed-1');
    await flushPromises();
    expectArticleFlagEverywhere('isRead', false);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(3);
    useAppStore.getState().markAllAsRead('feed-1');
    await flushPromises();
    expectArticleFlagEverywhere('isRead', true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(0);
  });

  it('keeps snapshot loading failures silent', async () => {
    const { setApiErrorNotifier, clearApiErrorNotifier } = await import('@/lib/api/apiErrorNotifier');
    const notifyError = vi.fn();
    setApiErrorNotifier(notifyError);

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: 'internal_error',
              message: '服务暂时不可用，请稍后重试',
            },
          },
          { status: 500 },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    expect(notifyError).not.toHaveBeenCalled();
    clearApiErrorNotifier();
  });

  it('routes optimistic write failures through userOperationNotifier instead of apiClient globals', async () => {
    const { setApiErrorNotifier, clearApiErrorNotifier } = await import('@/lib/api/apiErrorNotifier');
    const notifyError = vi.fn();
    setApiErrorNotifier(notifyError);

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = getFetchCallUrl(input);
      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 1,
              },
            ],
            articles: {
              items: [
                {
                  id: 'article-1',
                  feedId: 'feed-1',
                  title: 'Hello',
                  summary: null,
                  author: null,
                  publishedAt: null,
                  link: null,
                  isRead: false,
                  isStarred: false,
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      if (url.includes('/api/articles/article-1') && method === 'PATCH') {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: 'internal_error',
              message: '更新失败，请稍后重试',
            },
          },
          { status: 500 },
        );
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    useAppStore.getState().markAsRead('article-1');
    await flushPromises();

    expect(runImmediateFailureMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: 'article.markRead' }),
    );
    expect(notifyError).not.toHaveBeenCalled();
    clearApiErrorNotifier();
  });

  it('normalizes mutually exclusive feed trigger flags from snapshot dto', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: true,
                bodyTranslateOnFetchEnabled: true,
                bodyTranslateOnOpenEnabled: true,
                titleTranslateEnabled: false,
                bodyTranslateEnabled: false,
                articleListDisplayMode: 'card',
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 0,
              },
            ],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    const feed = useAppStore.getState().feeds.find((item) => item.id === 'feed-1');
    expect(feed?.aiSummaryOnFetchEnabled).toBe(true);
    expect(feed?.bodyTranslateOnFetchEnabled).toBe(true);
    expect(feed?.bodyTranslateOnOpenEnabled).toBe(false);
  });

  it('loads snapshot into store', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [{ id: 'cat-tech', name: '科技', position: 0 }],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                categoryId: 'cat-tech',
                fetchIntervalMinutes: 30,
                unreadCount: 1,
              },
            ],
            articles: {
              items: [
                {
                  id: 'art-1',
                  feedId: 'feed-1',
                  title: 'Hello',
                  summary: 'Summary',
                  author: null,
                  publishedAt: '2026-02-25T00:00:00.000Z',
                  link: 'https://example.com/hello',
                  isRead: false,
                  isStarred: false,
                  bodyTranslationEligible: false,
                  bodyTranslationBlockedReason: 'source_is_simplified_chinese',
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    expect(useAppStore.getState().categories.some((c) => c.id === 'cat-uncategorized')).toBe(true);
    expect(useAppStore.getState().categories.some((c) => c.id === 'cat-tech')).toBe(true);
    expect(useAppStore.getState().feeds[0].category).toBe('科技');
    expect(useAppStore.getState().articles[0].content).toBe('');
    expect(useAppStore.getState().articles[0].bodyTranslationEligible).toBe(false);
    expect(useAppStore.getState().articles[0].bodyTranslationBlockedReason).toBe('source_is_simplified_chinese');
  });

  it('appends next snapshot page into the visible view session', async () => {
    const firstPage = createSnapshotPage({
      items: [createSnapshotArticle('art-1', 'feed-1', 'First')],
      nextCursor: 'cursor-1',
      totalCount: 3,
    });
    const secondPage = createSnapshotPage({
      items: [createSnapshotArticle('art-2', 'feed-1', 'Second')],
      nextCursor: 'cursor-2',
      totalCount: 3,
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const cursor = url.searchParams.get('cursor');
        return jsonResponse({
          ok: true,
          data: cursor === 'cursor-1' ? { articles: secondPage.articles } : firstPage,
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await useAppStore.getState().loadMoreSnapshot();

    for (const [request] of fetchMock.mock.calls) {
      expect(new URL(getFetchCallUrl(request)).searchParams.get('compact')).toBe('true');
    }
    expect(getFetchCallUrl(fetchMock.mock.calls[1][0])).toContain('mode=page');
    expect(useAppStore.getState().articles.map((item) => item.id)).toEqual(['art-1', 'art-2']);
    expect(useAppStore.getState().articleListNextCursor).toBe('cursor-2');
    expect(useAppStore.getState().articleListHasMore).toBe(true);
    expect(useAppStore.getState().articleListTotalCount).toBe(3);
  });

  it('resets pagination session when selectedView changes', async () => {
    const feedOne = createSnapshotFeed('feed-1', 'Feed One', 2);
    const feedTwo = createSnapshotFeed('feed-2', 'Feed Two', 0);

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const view = url.searchParams.get('view') ?? 'all';
        if (view === 'feed-1') {
          return jsonResponse({
            ok: true,
            data: createSnapshotPage({
              feeds: [feedOne, feedTwo],
              items: [createSnapshotArticle('art-1', 'feed-1', 'Feed One Article')],
              nextCursor: 'cursor-1',
              totalCount: 2,
            }),
          });
        }

        return jsonResponse({
          ok: true,
          data: createSnapshotPage({
            feeds: [feedOne, feedTwo],
            items: [],
            nextCursor: null,
            totalCount: 0,
          }),
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.getState().setSelectedView('feed-1');
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });
    useAppStore.setState({ articleListLoadingMore: true, articleListLoadMoreError: true });

    useAppStore.getState().setSelectedView('feed-2');

    expect(useAppStore.getState().articleListNextCursor).toBeNull();
    expect(useAppStore.getState().articleListHasMore).toBe(false);
    expect(useAppStore.getState().articleListTotalCount).toBe(0);
    expect(useAppStore.getState().articleListLoadingMore).toBe(false);
    expect(useAppStore.getState().articleListLoadMoreError).toBe(false);
  });

  it('reloads the current view without unreadOnly when unread-only toggle is turned off', async () => {
    const snapshotUrls: string[] = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        snapshotUrls.push(url.toString());
        const unreadOnly = url.searchParams.get('unreadOnly') === 'true';

        return jsonResponse({
          ok: true,
          data: createSnapshotPage({
            feeds: [createSnapshotFeed('feed-1', 'Feed One', unreadOnly ? 1 : 2)],
            items: unreadOnly
              ? [createSnapshotArticle('art-unread', 'feed-1', 'Unread Article')]
              : [
                  createSnapshotArticle('art-unread', 'feed-1', 'Unread Article'),
                  {
                    ...createSnapshotArticle('art-read', 'feed-1', 'Read Article'),
                    isRead: true,
                  },
                ],
            nextCursor: null,
            totalCount: unreadOnly ? 1 : 2,
          }),
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({
      selectedView: 'feed-1',
      showUnreadOnly: true,
    });

    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    expect(snapshotUrls).toHaveLength(1);
    expect(new URL(snapshotUrls[0]).searchParams.get('unreadOnly')).toBe('true');
    expect(useAppStore.getState().articles.map((item) => item.id)).toEqual(['art-unread']);

    useAppStore.getState().toggleShowUnreadOnly();
    await flushPromises();

    expect(snapshotUrls).toHaveLength(2);
    expect(new URL(snapshotUrls[1]).searchParams.get('unreadOnly')).toBeNull();
    expect(useAppStore.getState().articles.map((item) => item.id)).toEqual([
      'art-unread',
      'art-read',
    ]);
    expect(useAppStore.getState().showUnreadOnly).toBe(false);
  });

  it('keeps feed unread-only preference above the global default after switching views', async () => {
    const { useSettingsStore } = await import('../../store/settingsStore');
    const snapshotUrls: string[] = [];

    useSettingsStore.setState((state) => ({
      persistedSettings: {
        ...state.persistedSettings,
        general: {
          ...state.persistedSettings.general,
          defaultUnreadOnlyInAll: true,
        },
      },
    }));

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        snapshotUrls.push(url.toString());
        return jsonResponse({
          ok: true,
          data: createSnapshotPage({
            feeds: [createSnapshotFeed('feed-1', 'Feed One', 1)],
            items: [createSnapshotArticle('art-1', 'feed-1', 'Unread Article')],
            nextCursor: null,
            totalCount: 1,
          }),
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.getState().setSelectedView('feed-1');
    useAppStore.getState().toggleShowUnreadOnly();
    await flushPromises();

    expect(useAppStore.getState().showUnreadOnly).toBe(false);

    useAppStore.getState().setSelectedView('all');
    expect(useAppStore.getState().showUnreadOnly).toBe(true);

    useAppStore.getState().setSelectedView('feed-1');
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    expect(useAppStore.getState().showUnreadOnly).toBe(false);
    expect(new URL(snapshotUrls.at(-1) ?? '').searchParams.get('unreadOnly')).toBeNull();
  });

  it('drops stale load-more responses when a newer snapshot request wins', async () => {
    const delayedLoadMore = createDeferred<Response>();
    let rootSnapshotCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const cursor = url.searchParams.get('cursor');
        if (cursor === 'cursor-1') {
          return delayedLoadMore.promise;
        }

        rootSnapshotCalls += 1;
        const page =
          rootSnapshotCalls === 1
            ? createSnapshotPage({
                items: [createSnapshotArticle('art-1', 'feed-1', 'First')],
                nextCursor: 'cursor-1',
                totalCount: 2,
              })
            : createSnapshotPage({
                items: [createSnapshotArticle('art-refresh', 'feed-1', 'Refreshed')],
                nextCursor: null,
                totalCount: 1,
              });

        return jsonResponse({ ok: true, data: page });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    const loadMorePromise = useAppStore.getState().loadMoreSnapshot();
    const refreshPromise = useAppStore.getState().loadSnapshot({ view: 'all' });

    delayedLoadMore.resolve(
      jsonResponse({
        ok: true,
        data: createSnapshotPage({
          items: [createSnapshotArticle('art-2', 'feed-1', 'Second')],
          nextCursor: null,
          totalCount: 2,
        }),
      }),
    );

    await Promise.all([loadMorePromise, refreshPromise]);

    expect(useAppStore.getState().articles.map((item) => item.id)).toEqual(['art-refresh']);
    expect(useAppStore.getState().articleListNextCursor).toBeNull();
    expect(useAppStore.getState().articleListTotalCount).toBe(1);
  });

  it('keeps existing articles when loading more fails', async () => {
    const firstPage = createSnapshotPage({
      items: [createSnapshotArticle('art-1', 'feed-1', 'First')],
      nextCursor: 'cursor-1',
      totalCount: 2,
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const cursor = url.searchParams.get('cursor');
        if (cursor === 'cursor-1') {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: 'internal_error',
                message: '加载更多失败',
              },
            },
            { status: 500 },
          );
        }

        return jsonResponse({ ok: true, data: firstPage });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await useAppStore.getState().loadMoreSnapshot();

    expect(useAppStore.getState().articles.map((item) => item.id)).toEqual(['art-1']);
    expect(useAppStore.getState().articleListLoadingMore).toBe(false);
    expect(useAppStore.getState().articleListLoadMoreError).toBe(true);
    expect(useAppStore.getState().articleListHasMore).toBe(true);
  });

	  it('loads feed fetch error from reader snapshot into store', async () => {
	    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
	      const url = getFetchCallUrl(input);
	      if (url.includes('/api/reader/snapshot')) {
	        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                titleTranslateEnabled: false,
                bodyTranslateEnabled: false,
                articleListDisplayMode: 'card',
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 0,
                lastFetchStatus: 403,
                lastFetchError: '更新失败：源站拒绝访问（HTTP 403）',
              },
            ],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    expect(useAppStore.getState().feeds[0].fetchStatus).toBe(403);
    expect(useAppStore.getState().feeds[0].fetchError).toBe('更新失败：源站拒绝访问（HTTP 403）');
  });

	  it('optimistically marks article as read and updates unreadCount', async () => {
	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [{ id: 'cat-tech', name: '科技', position: 0 }],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                categoryId: 'cat-tech',
                fetchIntervalMinutes: 30,
                unreadCount: 1,
              },
            ],
            articles: {
              items: [
                {
                  id: 'art-1',
                  feedId: 'feed-1',
                  title: 'Hello',
                  summary: 'Summary',
                  author: null,
                  publishedAt: '2026-02-25T00:00:00.000Z',
                  link: 'https://example.com/hello',
                  isRead: false,
                  isStarred: false,
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      if (url.includes('/api/articles/art-1') && method === 'PATCH') {
        return jsonResponse({ ok: true, data: { updated: true } });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    useAppStore.getState().markAsRead('art-1');
    await flushPromises();

    expect(useAppStore.getState().articles[0].isRead).toBe(true);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(0);

    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          getFetchCallUrl(input).includes('/api/articles/art-1') &&
          getFetchCallMethod(input, init).toUpperCase() === 'PATCH',
      ),
    ).toBe(true);
    expect(runImmediateSuccessMock).toHaveBeenCalledWith(
      expect.objectContaining({ actionKey: 'article.markRead' }),
    );
  });

	  it('creates feed via API, stores it, and selects it', async () => {
	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

	      if (url.includes('/api/feeds') && method === 'POST') {
	        const body = await getFetchCallJsonBody(input, init);
	        return jsonResponse({
	          ok: true,
	          data: {
	            id: 'feed-new',
            title: String(body.title ?? ''),
            url: String(body.url ?? ''),
            siteUrl: null,
            iconUrl: null,
            enabled: true,
            fullTextOnOpenEnabled: Boolean(body.fullTextOnOpenEnabled ?? false),
            aiSummaryOnOpenEnabled: Boolean(body.aiSummaryOnOpenEnabled ?? false),
            aiSummaryOnFetchEnabled: Boolean(body.aiSummaryOnFetchEnabled ?? false),
            bodyTranslateOnFetchEnabled: Boolean(body.bodyTranslateOnFetchEnabled ?? false),
            bodyTranslateOnOpenEnabled: Boolean(body.bodyTranslateOnOpenEnabled ?? false),
            categoryId: body.categoryId ?? null,
            fetchIntervalMinutes: 30,
            unreadCount: 0,
          },
        });
      }

      if (url.includes('/api/feeds/feed-new/refresh') && method === 'POST') {
        return jsonResponse({ ok: true, data: { enqueued: true, jobId: 'job-1' } });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        const view = new URL(url).searchParams.get('view');
        if (view === 'feed-new') {
          return jsonResponse({
            ok: true,
            data: {
              categories: [],
              feeds: [
                {
                  id: 'feed-new',
                  title: 'New Feed',
                  url: 'https://example.com/new.xml',
                  siteUrl: null,
                  iconUrl: null,
                  enabled: true,
                  fullTextOnOpenEnabled: false,
                  aiSummaryOnOpenEnabled: false,
                  aiSummaryOnFetchEnabled: false,
                  bodyTranslateOnFetchEnabled: false,
                  bodyTranslateOnOpenEnabled: false,
                  categoryId: null,
                  fetchIntervalMinutes: 30,
                  unreadCount: 1,
                },
              ],
              articles: {
                items: [
                  {
                    id: 'art-new',
                    feedId: 'feed-new',
                    title: 'Fresh Article',
                    summary: 'Summary',
                    author: null,
                    publishedAt: '2026-02-25T00:00:00.000Z',
                    link: 'https://example.com/fresh',
                    isRead: false,
                    isStarred: false,
                  },
                ],
                nextCursor: null,
              },
            },
          });
        }
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    useAppStore.getState().addFeed({
      title: 'New Feed',
      url: 'https://example.com/new.xml',
      categoryId: null,
    });

    await flushPromises();

    const added = useAppStore.getState().feeds.find((feed) => feed.id === 'feed-new');
    expect(added).toBeTruthy();
    expect(useAppStore.getState().selectedView).toBe('feed-new');
  });

  it('polls selected feed snapshot after addFeed so new articles appear without reselecting', async () => {
    let feedSnapshotCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = getFetchCallUrl(input);
      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/feeds') && method === 'POST') {
        const body = await getFetchCallJsonBody(input, init);
        return jsonResponse({
          ok: true,
          data: {
            id: 'feed-new',
            title: String(body.title ?? ''),
            url: String(body.url ?? ''),
            siteUrl: null,
            iconUrl: null,
            enabled: true,
            fullTextOnOpenEnabled: false,
            aiSummaryOnOpenEnabled: false,
            aiSummaryOnFetchEnabled: false,
            bodyTranslateOnFetchEnabled: false,
            bodyTranslateOnOpenEnabled: false,
            categoryId: null,
            fetchIntervalMinutes: 30,
            unreadCount: 0,
          },
        });
      }

      if (url.includes('/api/feeds/feed-new/refresh') && method === 'POST') {
        return jsonResponse({ ok: true, data: { enqueued: true, jobId: 'job-1' } });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        const view = new URL(url).searchParams.get('view');
        if (view === 'feed-new') {
          feedSnapshotCalls += 1;
          const hasArticles = feedSnapshotCalls >= 2;

          return jsonResponse({
            ok: true,
            data: {
              categories: [],
              feeds: [
                {
                  id: 'feed-new',
                  title: 'New Feed',
                  url: 'https://example.com/new.xml',
                  siteUrl: null,
                  iconUrl: null,
                  enabled: true,
                  fullTextOnOpenEnabled: false,
                  aiSummaryOnOpenEnabled: false,
                  aiSummaryOnFetchEnabled: false,
                  bodyTranslateOnFetchEnabled: false,
                  bodyTranslateOnOpenEnabled: false,
                  categoryId: null,
                  fetchIntervalMinutes: 30,
                  unreadCount: hasArticles ? 1 : 0,
                },
              ],
              articles: {
                items: hasArticles
                  ? [
                      {
                        id: 'art-new-1',
                        feedId: 'feed-new',
                        title: 'Fresh Article',
                        summary: 'Summary',
                        author: null,
                        publishedAt: '2026-02-25T00:00:00.000Z',
                        link: 'https://example.com/fresh-article',
                        isRead: false,
                        isStarred: false,
                      },
                    ]
                  : [],
                nextCursor: null,
              },
            },
          });
        }
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    useAppStore.getState().addFeed({
      title: 'New Feed',
      url: 'https://example.com/new.xml',
      categoryId: null,
    });

    await vi.waitFor(() => {
      expect(useAppStore.getState().selectedView).toBe('feed-new');
      expect(useAppStore.getState().articles.some((item) => item.feedId === 'feed-new')).toBe(true);
    }, { timeout: 5000 });

    const snapshots = fetchMock.mock.calls
      .map(([request]) => new URL(getFetchCallUrl(request)))
      .filter(url => url.pathname === '/api/reader/snapshot');
    expect(snapshots.some(url => url.searchParams.get('mode') === 'updates' &&
      url.searchParams.get('limit') === '1')).toBe(true);
    expect(snapshots.at(-1)?.searchParams.has('mode')).toBe(false);
    expect(useAppStore.getState().feeds[0].unreadCount).toBe(1);
  });

	  it('rejects when addFeed create request fails', async () => {
	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/feeds') && method === 'POST') {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: 'conflict',
              message: 'feed existed',
            },
          },
          { status: 409 },
        );
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const result = useAppStore.getState().addFeed({
      title: 'Duplicated Feed',
      url: 'https://example.com/dup.xml',
      categoryId: null,
    });

    await expect(Promise.resolve(result)).rejects.toThrow();
  });

  it('updateFeed updates url and icon in store while keeping unreadCount', async () => {
    useAppStore.setState({
      categories: [],
      feeds: [
        {
          id: 'feed-1',
          title: 'Old Title',
          url: 'https://old.example.com/rss.xml',
          icon: undefined,
          unreadCount: 7,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          categoryId: null,
          category: null,
        },
      ],
    });

    let snapshotCalls = 0;

	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/feeds/feed-1') && method === 'PATCH') {
        return jsonResponse({
          ok: true,
          data: {
            id: 'feed-1',
            title: 'New Title',
            url: 'https://new.example.com/rss.xml',
            siteUrl: 'https://new.example.com/',
            iconUrl: '/api/feeds/feed-1/favicon',
            enabled: true,
            fullTextOnOpenEnabled: false,
            aiSummaryOnOpenEnabled: false,
            aiSummaryOnFetchEnabled: false,
            bodyTranslateOnFetchEnabled: false,
            bodyTranslateOnOpenEnabled: false,
            titleTranslateEnabled: false,
            bodyTranslateEnabled: false,
            articleListDisplayMode: 'card',
            categoryId: null,
            fetchIntervalMinutes: 30,
          },
        });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        snapshotCalls += 1;
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: 'New Title',
                url: 'https://new.example.com/rss.xml',
                siteUrl: 'https://new.example.com/',
                iconUrl: '/api/feeds/feed-1/favicon',
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                titleTranslateEnabled: false,
                bodyTranslateEnabled: false,
                articleListDisplayMode: 'card',
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 7,
              },
            ],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore.getState().updateFeed('feed-1', {
      title: 'New Title',
      url: 'https://new.example.com/rss.xml',
      siteUrl: 'https://new.example.com/',
    });

    const updated = useAppStore.getState().feeds.find((feed) => feed.id === 'feed-1');
    expect(updated?.url).toBe('https://new.example.com/rss.xml');
    expect(updated?.icon).toBe('/api/feeds/feed-1/favicon');
    expect(updated?.unreadCount).toBe(7);
    expect(snapshotCalls).toBe(1);
  });

  it('updateFeed reloads snapshot after changing category so category list stays current', async () => {
    let lastPatchBody: Record<string, unknown> | null = null;

    useAppStore.setState({
      selectedView: 'all',
      categories: [
        { id: 'cat-tech', name: '科技', expanded: true },
        { id: 'cat-uncategorized', name: '未分类', expanded: true },
      ],
      feeds: [
        {
          id: 'feed-1',
          title: 'Example',
          url: 'https://example.com/feed.xml',
          siteUrl: null,
          icon: undefined,
          unreadCount: 2,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: 'cat-tech',
          category: '科技',
        },
      ],
      articles: [],
    });

	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

	      if (url.includes('/api/feeds/feed-1') && method === 'PATCH') {
	        lastPatchBody = await getFetchCallJsonBody(input, init);
	        return jsonResponse({
	          ok: true,
	          data: {
	            id: 'feed-1',
            title: 'Example',
            url: 'https://example.com/feed.xml',
            siteUrl: null,
            iconUrl: null,
            enabled: true,
            fullTextOnOpenEnabled: false,
            aiSummaryOnOpenEnabled: false,
            aiSummaryOnFetchEnabled: false,
            bodyTranslateOnFetchEnabled: false,
            bodyTranslateOnOpenEnabled: false,
            titleTranslateEnabled: false,
            bodyTranslateEnabled: false,
            articleListDisplayMode: 'card',
            categoryId: 'cat-new',
            fetchIntervalMinutes: 30,
          },
        });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        return jsonResponse({
          ok: true,
          data: {
            categories: [{ id: 'cat-new', name: '新分类', position: 0 }],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/feed.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                titleTranslateEnabled: false,
                bodyTranslateEnabled: false,
                articleListDisplayMode: 'card',
                categoryId: 'cat-new',
                fetchIntervalMinutes: 30,
                unreadCount: 2,
              },
            ],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore.getState().updateFeed('feed-1', { categoryName: '新分类' });

    expect(lastPatchBody).toEqual({ categoryName: '新分类' });
    expect(useAppStore.getState().categories.some((item) => item.name === '新分类')).toBe(true);
  });

  it('base feed update sends partial payload and drops legacy bodyTranslateEnabled', async () => {
    let lastPatchBody: Record<string, unknown> | null = null;

    useAppStore.setState({
      categories: [],
      feeds: [
        {
          id: 'feed-1',
          title: 'Old Title',
          url: 'https://old.example.com/rss.xml',
          siteUrl: 'https://old.example.com/',
          icon: undefined,
          unreadCount: 1,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: true,
          articleListDisplayMode: 'card',
          categoryId: null,
          category: null,
        },
      ],
    });

	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

	      if (url.includes('/api/feeds/feed-1') && method === 'PATCH') {
	        const body = await getFetchCallJsonBody(input, init);
	        lastPatchBody = body;
	        return jsonResponse({
	          ok: true,
	          data: {
	            id: 'feed-1',
            title: String(body.title ?? 'Old Title'),
            url: 'https://old.example.com/rss.xml',
            siteUrl: 'https://old.example.com/',
            iconUrl: null,
            enabled: true,
            fullTextOnOpenEnabled: false,
            aiSummaryOnOpenEnabled: false,
            aiSummaryOnFetchEnabled: false,
            bodyTranslateOnFetchEnabled: false,
            bodyTranslateOnOpenEnabled: false,
            titleTranslateEnabled: false,
            bodyTranslateEnabled: true,
            articleListDisplayMode: 'card',
            categoryId: null,
            fetchIntervalMinutes: 30,
          },
        });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: String((lastPatchBody ?? {}).title ?? 'Old Title'),
                url: 'https://old.example.com/rss.xml',
                siteUrl: 'https://old.example.com/',
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                titleTranslateEnabled: false,
                bodyTranslateEnabled: true,
                articleListDisplayMode: 'card',
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 1,
              },
            ],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore
      .getState()
      .updateFeed('feed-1', { title: 'Partial Update', bodyTranslateEnabled: false } as never);

    expect(lastPatchBody).toEqual({ title: 'Partial Update' });
  });

  it('removeFeed reloads snapshot after deleting the last feed in a category', async () => {
    useAppStore.setState({
      selectedView: 'feed-1',
      selectedArticleId: 'art-1',
      categories: [
        { id: 'cat-tech', name: '科技', expanded: true },
        { id: 'cat-uncategorized', name: '未分类', expanded: true },
      ],
      feeds: [
        {
          id: 'feed-1',
          title: 'Example',
          url: 'https://example.com/feed.xml',
          siteUrl: null,
          icon: undefined,
          unreadCount: 1,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: 'cat-tech',
          category: '科技',
        },
      ],
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'Hello',
          content: '',
          summary: 'Summary',
          author: null,
          publishedAt: '2026-02-25T00:00:00.000Z',
          link: 'https://example.com/hello',
          isRead: false,
          isStarred: false,
        },
      ],
    });

	    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
	      const url = getFetchCallUrl(input);
	      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/feeds/feed-1') && method === 'DELETE') {
        return jsonResponse({ ok: true, data: { deleted: true } });
      }

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [],
            articles: {
              items: [],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    await useAppStore.getState().removeFeed('feed-1');

    expect(useAppStore.getState().selectedView).toBe('all');
    expect(useAppStore.getState().selectedArticleId).toBe(null);
    expect(useAppStore.getState().feeds).toHaveLength(0);
    expect(useAppStore.getState().categories.some((item) => item.id === 'cat-tech')).toBe(false);
  });

  it('restores shared filters without applying them to a different view', async () => {
    window.history.replaceState({}, '', '/?view=feed-1&unreadOnly=true&includeFiltered=true');
    vi.resetModules();
    ({ useAppStore } = await import('../../store/appStore'));
    useAppStore.getState().rehydrateUserScopedLocalState();
    expect(useAppStore.getState().showUnreadOnly).toBe(true);
    expect(useAppStore.getState().showFilteredByFeedId['feed-1']).toBe(true);
    useAppStore.getState().toggleShowFilteredForFeed('feed-1');
    expect(window.location.search).toBe('?view=feed-1&unreadOnly=true');
    useAppStore.getState().setSelectedView('starred');
    expect(window.location.search).toBe('?view=starred');
  });

  it('hydrates and persists reader selection via URL query params', async () => {
    window.history.replaceState({}, '', '/?view=feed-1&article=art-1');

    vi.resetModules();
    ({ useAppStore } = await import('../../store/appStore'));

    expect(useAppStore.getState().selectedView).toBe('feed-1');
    expect(useAppStore.getState().selectedArticleId).toBe('art-1');

    useAppStore.getState().setSelectedView('starred');
    expect(window.location.search).toBe('?view=starred');

    useAppStore.setState({
      articles: [
        {
          id: 'art-2',
          feedId: 'feed-1',
          title: 'Test',
          content: 'Has content',
          summary: 'Summary',
          author: null,
          publishedAt: '2026-02-25T00:00:00.000Z',
          link: 'https://example.com/article',
          isRead: false,
          isStarred: false,
        },
      ],
    });
    useAppStore.getState().setSelectedArticle('art-2');
    expect(window.location.search).toBe('?view=starred&article=art-2');

    useAppStore.getState().setSelectedView('all');
    expect(window.location.search).toBe('');
  });

  it('history: uses replaceState for selected view changes and pushState for article selection', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    useAppStore.getState().setSelectedView('feed-1');
    expect(replaceSpy).toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();

    replaceSpy.mockClear();
    pushSpy.mockClear();

    useAppStore.setState({
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'A1',
          content: '<p>x</p>',
          summary: '',
          author: null,
          publishedAt: '2026-03-18T00:00:00.000Z',
          link: null,
          isRead: false,
          isStarred: false,
          bodyTranslationEligible: false,
          bodyTranslationBlockedReason: null,
        },
      ],
    });

    useAppStore.getState().setSelectedArticle('art-1');
    expect(pushSpy).toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('history: skips history write when next URL is exactly the same', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    useAppStore.getState().setSelectedView('all');
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('history: does not trigger article push when setSelectedView clears selectedArticleId', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    useAppStore.setState({ selectedView: 'all', selectedArticleId: 'art-9' });
    replaceSpy.mockClear();
    pushSpy.mockClear();
    useAppStore.getState().setSelectedView('feed-2');

    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('openArticleInReader switches to the target feed and reveals the fetched article in the visible list', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = getFetchCallUrl(input);
      const method = getFetchCallMethod(input, init);

      if (url.includes('/api/reader/snapshot') && method === 'GET') {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-2', 'Feed 2', 1)],
            articles: {
              items: [createSnapshotArticle('art-1', 'feed-2', 'Visible article')],
              nextCursor: null,
            },
          },
        });
      }

      if (url.includes('/api/articles/art-search') && method === 'GET') {
        return jsonResponse({
          ok: true,
          data: {
            id: 'art-search',
            feedId: 'feed-2',
            dedupeKey: 'dedupe-art-search',
            title: 'Search target',
            titleOriginal: 'Search target',
            titleZh: null,
            link: 'https://example.com/search-target',
            author: null,
            publishedAt: '2026-03-26T09:00:00.000Z',
            contentHtml: '<p>matched body</p>',
            contentFullHtml: null,
            contentFullFetchedAt: null,
            contentFullError: null,
            contentFullSourceUrl: null,
            aiSummary: null,
            aiSummaryModel: null,
            aiSummarizedAt: null,
            aiTranslationBilingualHtml: null,
            aiTranslationZhHtml: null,
            aiTranslationModel: null,
            aiTranslatedAt: null,
            summary: 'summary',
            filterStatus: 'passed',
            isFiltered: false,
            filteredBy: [],
            isRead: false,
            readAt: null,
            isStarred: false,
            starredAt: null,
            bodyTranslationEligible: false,
            bodyTranslationBlockedReason: null,
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    useAppStore.setState({
      selectedView: 'all',
      selectedArticleId: null,
      articles: [],
      articleSnapshotCache: {},
      articleDetailCache: {},
    });

    await useAppStore.getState().openArticleInReader({
      view: 'feed-2',
      articleId: 'art-search',
      articleHistory: 'push',
    });

    await vi.waitFor(() => {
      expect(useAppStore.getState().selectedView).toBe('feed-2');
      expect(useAppStore.getState().selectedArticleId).toBe('art-search');
      expect(useAppStore.getState().articles.map((article) => article.id)).toContain('art-search');
      expect(useAppStore.getState().articleSnapshotCache['feed-2']?.map((article) => article.id)).toContain(
        'art-search',
      );
    });
  });

  it('applies defaultUnreadOnlyInAll when switching to AI digest smart view', async () => {
    const { useSettingsStore } = await import('../../store/settingsStore');

    useSettingsStore.setState((state) => ({
      persistedSettings: {
        ...state.persistedSettings,
        general: {
          ...state.persistedSettings.general,
          defaultUnreadOnlyInAll: true,
        },
      },
    }));

    useAppStore.setState({
      selectedView: 'all',
      showUnreadOnly: false,
    });

    useAppStore.getState().setSelectedView(AI_DIGEST_VIEW_ID);

    expect(useAppStore.getState().showUnreadOnly).toBe(true);
  });

  it('popstate: restores selection in view -> snapshot -> article order without writing history', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const transitions: Array<string> = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-rss-1', 'RSS 1', 1)],
            articles: {
              items: [createSnapshotArticle('src-1', 'feed-rss-1', 'Source 1')],
              nextCursor: null,
            },
          },
        });
      }
      if (url.includes('/api/articles/src-1')) {
        return jsonResponse({
          ok: true,
          data: {
            id: 'src-1',
            feedId: 'feed-rss-1',
            dedupeKey: 'dedupe-src-1',
            title: 'Source 1',
            titleOriginal: 'Source 1',
            titleZh: null,
            link: 'https://example.com/source-1',
            author: null,
            publishedAt: '2026-03-18T00:00:00.000Z',
            contentHtml: '<p>body</p>',
            contentFullHtml: null,
            contentFullFetchedAt: null,
            contentFullError: null,
            contentFullSourceUrl: null,
            aiSummary: null,
            aiSummaryModel: null,
            aiSummarizedAt: null,
            summary: null,
            isRead: false,
            readAt: null,
            isStarred: false,
            starredAt: null,
            bodyTranslationEligible: false,
            bodyTranslationBlockedReason: null,
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (
        state.selectedView !== previous.selectedView ||
        state.selectedArticleId !== previous.selectedArticleId
      ) {
        transitions.push(`${state.selectedView}:${state.selectedArticleId ?? 'null'}`);
      }
    });

    try {
      window.history.pushState({}, '', '/?view=feed-rss-1&article=src-1');
      replaceSpy.mockClear();
      pushSpy.mockClear();

      window.dispatchEvent(new PopStateEvent('popstate'));

      await vi.waitFor(() => {
        expect(useAppStore.getState().selectedView).toBe('feed-rss-1');
        expect(useAppStore.getState().selectedArticleId).toBe('src-1');
      });
    } finally {
      unsubscribe();
    }

    expect(transitions.indexOf('feed-rss-1:null')).toBeGreaterThanOrEqual(0);
    expect(transitions.indexOf('feed-rss-1:src-1')).toBeGreaterThan(
      transitions.indexOf('feed-rss-1:null'),
    );
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('hydration: does not write history when loading selected article from URL hydration', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    window.history.replaceState({}, '', '/?view=all&article=art-1');
    vi.resetModules();
    ({ useAppStore } = await import('../../store/appStore'));

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-1', 'Feed 1', 1)],
            articles: {
              items: [createSnapshotArticle('art-1', 'feed-1', 'Article 1')],
              nextCursor: null,
            },
          },
        });
      }
      if (url.includes('/api/articles/art-1')) {
        return jsonResponse({
          ok: true,
          data: {
            id: 'art-1',
            feedId: 'feed-1',
            dedupeKey: 'dedupe-art-1',
            title: 'Article 1',
            titleOriginal: 'Article 1',
            titleZh: null,
            link: 'https://example.com/article-1',
            author: null,
            publishedAt: '2026-03-18T00:00:00.000Z',
            contentHtml: '<p>body</p>',
            contentFullHtml: null,
            contentFullFetchedAt: null,
            contentFullError: null,
            contentFullSourceUrl: null,
            aiSummary: null,
            aiSummaryModel: null,
            aiSummarizedAt: null,
            summary: null,
            isRead: false,
            readAt: null,
            isStarred: false,
            starredAt: null,
            bodyTranslationEligible: false,
            bodyTranslationBlockedReason: null,
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    replaceSpy.mockClear();
    pushSpy.mockClear();

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    expect(useAppStore.getState().selectedArticleId).toBe('art-1');
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('restores cached articles immediately when switching back to a previously loaded feed', async () => {
    const feeds = [
      createSnapshotFeed('feed-1', 'Feed One', 2),
      createSnapshotFeed('feed-2', 'Feed Two', 3),
    ];
    const snapshotByView = {
      'feed-1': {
        categories: [],
        feeds,
        articles: {
          items: [createSnapshotArticle('art-feed-1', 'feed-1', 'Feed One Article')],
          nextCursor: null,
        },
      },
      'feed-2': {
        categories: [],
        feeds,
        articles: {
          items: [createSnapshotArticle('art-feed-2', 'feed-2', 'Feed Two Article')],
          nextCursor: null,
        },
      },
    } satisfies Record<string, unknown>;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const view = url.searchParams.get('view') ?? 'all';
        const snapshot = snapshotByView[view as keyof typeof snapshotByView];
        if (!snapshot) {
          throw new Error(`Unexpected snapshot view: ${view}`);
        }
        return jsonResponse({ ok: true, data: snapshot });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({ selectedView: 'feed-1', selectedArticleId: null });
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    useAppStore.getState().setSelectedView('feed-2');
    await useAppStore.getState().loadSnapshot({ view: 'feed-2' });

    useAppStore.getState().setSelectedView('feed-1');
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    useAppStore.getState().setSelectedView('feed-2');

    expect(useAppStore.getState().selectedView).toBe('feed-2');
    expect(useAppStore.getState().articles.map((article) => article.id)).toEqual(['art-feed-2']);
  });

  it('passes includeFiltered only for the toggled feed view', async () => {
    const snapshot = {
      categories: [],
      feeds: [
        createSnapshotFeed('feed-1', 'Feed One', 2),
        createSnapshotFeed('feed-2', 'Feed Two', 3),
      ],
      articles: {
        items: [createSnapshotArticle('art-1', 'feed-1', 'Feed One Article')],
        nextCursor: null,
      },
    };

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        return jsonResponse({ ok: true, data: snapshot });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({ selectedView: 'feed-1', selectedArticleId: null });
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    const firstSnapshotUrl = new URL(getFetchCallUrl(fetchMock.mock.calls[0][0]));
    expect(firstSnapshotUrl.searchParams.get('includeFiltered')).toBeNull();

    useAppStore.getState().toggleShowFilteredForFeed('feed-1');
    await useAppStore.getState().loadSnapshot({ view: 'feed-1' });

    const secondSnapshotUrl = new URL(getFetchCallUrl(fetchMock.mock.calls[1][0]));
    expect(secondSnapshotUrl.searchParams.get('includeFiltered')).toBe('true');
    expect(useAppStore.getState().showFilteredByFeedId['feed-1']).toBe(true);

    useAppStore.getState().setSelectedView('feed-2');
    await useAppStore.getState().loadSnapshot({ view: 'feed-2' });

    const thirdSnapshotUrl = new URL(getFetchCallUrl(fetchMock.mock.calls[2][0]));
    expect(thirdSnapshotUrl.searchParams.get('includeFiltered')).toBeNull();
    expect(useAppStore.getState().showFilteredByFeedId['feed-1']).toBe(true);
    expect(useAppStore.getState().showFilteredByFeedId['feed-2']).toBeUndefined();
  });

  it('does not pass includeFiltered for ai digest aggregate view', async () => {
    const snapshot = {
      categories: [],
      feeds: [createSnapshotFeed('feed-1', 'Feed One', 2)],
      articles: {
        items: [],
        nextCursor: null,
      },
    };

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        return jsonResponse({ ok: true, data: snapshot });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({
      selectedView: AI_DIGEST_VIEW_ID,
      selectedArticleId: null,
      showFilteredByFeedId: {
        [AI_DIGEST_VIEW_ID]: true,
      },
    });

    await useAppStore.getState().loadSnapshot({ view: AI_DIGEST_VIEW_ID });

    const snapshotUrl = new URL(getFetchCallUrl(fetchMock.mock.calls[0][0]));
    expect(snapshotUrl.searchParams.get('includeFiltered')).toBeNull();
  });

  it('keeps foreground articles stable when loading a background view snapshot', async () => {
    const feeds = [
      createSnapshotFeed('feed-1', 'Feed One', 5),
      createSnapshotFeed('feed-2', 'Feed Two', 1),
    ];
    const snapshotByView = {
      'feed-1': {
        categories: [],
        feeds,
        articles: {
          items: [createSnapshotArticle('art-feed-1', 'feed-1', 'Feed One Article')],
          nextCursor: null,
        },
      },
      'feed-2': {
        categories: [],
        feeds,
        articles: {
          items: [createSnapshotArticle('art-feed-2', 'feed-2', 'Feed Two Article')],
          nextCursor: null,
        },
      },
    } satisfies Record<string, unknown>;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        const view = url.searchParams.get('view') ?? 'all';
        const snapshot = snapshotByView[view as keyof typeof snapshotByView];
        if (!snapshot) {
          throw new Error(`Unexpected snapshot view: ${view}`);
        }
        return jsonResponse({ ok: true, data: snapshot });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({
      selectedView: 'feed-2',
      selectedArticleId: null,
      feeds: feeds.map((feed) => ({
        id: feed.id,
        title: feed.title,
        url: feed.url,
        siteUrl: feed.siteUrl,
        icon: undefined,
        unreadCount: feed.unreadCount,
        enabled: feed.enabled,
        fullTextOnOpenEnabled: feed.fullTextOnOpenEnabled,
        aiSummaryOnOpenEnabled: feed.aiSummaryOnOpenEnabled,
        aiSummaryOnFetchEnabled: feed.aiSummaryOnFetchEnabled,
        bodyTranslateOnFetchEnabled: feed.bodyTranslateOnFetchEnabled,
        bodyTranslateOnOpenEnabled: feed.bodyTranslateOnOpenEnabled,
        titleTranslateEnabled: feed.titleTranslateEnabled,
        bodyTranslateEnabled: feed.bodyTranslateEnabled,
        articleListDisplayMode: feed.articleListDisplayMode,
        categoryId: feed.categoryId,
        category: null,
        fetchStatus: feed.lastFetchStatus,
        fetchError: feed.lastFetchError,
      })),
      articles: [
        {
          id: 'art-feed-2',
          feedId: 'feed-2',
          title: 'Feed Two Article',
          content: '',
          summary: 'Feed Two Article summary',
          author: null,
          publishedAt: '2026-03-09T10:00:00.000Z',
          link: 'https://example.com/articles/art-feed-2',
          isRead: false,
          isStarred: false,
          bodyTranslationEligible: false,
          bodyTranslationBlockedReason: null,
        },
      ],
      snapshotLoading: false,
    });

    const loadingTransitions: boolean[] = [];
    const unsubscribe = useAppStore.subscribe((state, previousState) => {
      if (state.snapshotLoading !== previousState.snapshotLoading) {
        loadingTransitions.push(state.snapshotLoading);
      }
    });

    try {
      await useAppStore.getState().loadSnapshot({ view: 'feed-1' });
    } finally {
      unsubscribe();
    }

    expect(useAppStore.getState().selectedView).toBe('feed-2');
    expect(useAppStore.getState().articles.map((article) => article.id)).toEqual(['art-feed-2']);
    expect(useAppStore.getState().snapshotLoading).toBe(false);
    expect(loadingTransitions).toEqual([]);

    useAppStore.getState().setSelectedView('feed-1');
    expect(useAppStore.getState().articles.map((article) => article.id)).toEqual(['art-feed-1']);
  });

  it('fetches selected article content after snapshot load when selection is hydrated from URL', async () => {
    window.history.replaceState({}, '', '/?article=art-1');

    vi.resetModules();
    ({ useAppStore } = await import('../../store/appStore'));

	    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
	      const url = getFetchCallUrl(input);

      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [
              {
                id: 'feed-1',
                title: 'Example',
                url: 'https://example.com/rss.xml',
                siteUrl: null,
                iconUrl: null,
                enabled: true,
                fullTextOnOpenEnabled: false,
                aiSummaryOnOpenEnabled: false,
                aiSummaryOnFetchEnabled: false,
                bodyTranslateOnFetchEnabled: false,
                bodyTranslateOnOpenEnabled: false,
                categoryId: null,
                fetchIntervalMinutes: 30,
                unreadCount: 1,
              },
            ],
            articles: {
              items: [
                {
                  id: 'art-1',
                  feedId: 'feed-1',
                  title: 'Hello',
                  summary: null,
                  author: null,
                  publishedAt: '2026-02-25T00:00:00.000Z',
                  link: 'https://example.com/hello',
                  isRead: false,
                  isStarred: false,
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      if (url.includes('/api/articles/art-1')) {
        return jsonResponse({
          ok: true,
          data: {
            id: 'art-1',
            feedId: 'feed-1',
            dedupeKey: 'dedupe-1',
            title: 'Hello',
            link: 'https://example.com/hello',
            author: null,
            publishedAt: '2026-02-25T00:00:00.000Z',
            contentHtml: '<p>正文</p>',
            contentFullHtml: null,
            contentFullFetchedAt: null,
            contentFullError: null,
            contentFullSourceUrl: null,
            aiSummary: null,
            aiSummaryModel: null,
            aiSummarizedAt: null,
            summary: null,
            isRead: false,
            readAt: null,
            isStarred: false,
            starredAt: null,
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    const selected = useAppStore.getState().articles.find((article) => article.id === 'art-1');
    expect(selected?.content).toContain('正文');
	    expect(
	      fetchMock.mock.calls.some(([input]) => getFetchCallUrl(input).includes('/api/articles/art-1')),
	    ).toBe(true);
	  });

  it('keeps selected article detail when refreshing the visible snapshot', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);

      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-1', 'Example', 2)],
            articles: {
              items: [
                {
                  ...createSnapshotArticle('art-1', 'feed-1', 'Hello'),
                  summary: 'Fresh summary',
                  bodyTranslationEligible: undefined,
                  bodyTranslationBlockedReason: undefined,
                  isRead: true,
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      if (url.includes('/api/articles/art-1')) {
        throw new Error('Selected article should not be re-fetched during snapshot refresh');
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    useAppStore.setState({
      selectedView: 'all',
      selectedArticleId: 'art-1',
      feeds: [
        {
          id: 'feed-1',
          title: 'Example',
          url: 'https://example.com/feed-1.xml',
          siteUrl: 'https://example.com/feed-1',
          icon: undefined,
          unreadCount: 1,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: null,
          category: null,
          fetchStatus: null,
          fetchError: null,
        },
      ],
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'Hello',
          titleOriginal: 'Hello',
          titleZh: '你好',
          content: '<p>Loaded article body</p>',
          aiSummary: '已生成摘要',
          aiSummarySession: {
            id: 'summary-session-1',
            status: 'running',
            draftText: 'TL;DR',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            startedAt: '2026-03-09T10:00:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T10:00:05.000Z',
          },
          aiTranslationZhHtml: '<p>翻译正文</p>',
          summary: 'Old summary',
          author: 'Author',
          publishedAt: '2026-03-09T10:00:00.000Z',
          link: 'https://example.com/articles/art-1',
          isRead: false,
          isStarred: false,
          bodyTranslationEligible: true,
          bodyTranslationBlockedReason: null,
        },
      ],
      articleSnapshotCache: {},
      snapshotLoading: false,
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    const selected = useAppStore.getState().articles.find((article) => article.id === 'art-1');
    expect(selected).toMatchObject({
      id: 'art-1',
      content: '<p>Loaded article body</p>',
      aiSummary: '已生成摘要',
      aiTranslationZhHtml: '<p>翻译正文</p>',
      bodyTranslationEligible: true,
      summary: 'Fresh summary',
      isRead: true,
    });
    expect(selected?.aiSummarySession?.status).toBe('running');
    expect(
      fetchMock.mock.calls.some(([input]) => getFetchCallUrl(input).includes('/api/articles/art-1')),
    ).toBe(false);
  });

  it('keeps selected article in the visible snapshot when unread-only refresh omits it', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        expect(url.searchParams.get('unreadOnly')).toBe('true');

        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-1', 'Example', 1)],
            articles: {
              items: [createSnapshotArticle('art-2', 'feed-1', 'Unread Article')],
              nextCursor: null,
            },
          },
        });
      }

      if (url.pathname === '/api/articles/art-1' && method === 'GET') {
        throw new Error('Selected article should stay in the visible snapshot without re-fetching');
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({
      selectedView: 'all',
      selectedArticleId: 'art-1',
      showUnreadOnly: true,
      feeds: [
        {
          id: 'feed-1',
          title: 'Example',
          url: 'https://example.com/feed-1.xml',
          siteUrl: 'https://example.com/feed-1',
          icon: undefined,
          unreadCount: 1,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: null,
          category: null,
          fetchStatus: null,
          fetchError: null,
        },
      ],
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'Selected Read Article',
          titleOriginal: 'Selected Read Article',
          content: '<p>Loaded article body</p>',
          summary: 'Old summary',
          author: 'Author',
          publishedAt: '2026-03-09T10:00:00.000Z',
          link: 'https://example.com/articles/art-1',
          isRead: true,
          isStarred: false,
          bodyTranslationEligible: true,
          bodyTranslationBlockedReason: null,
        },
      ],
      articleDetailCache: {},
      articleSnapshotCache: {},
      snapshotLoading: false,
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    const articleIds = useAppStore.getState().articles.map((article) => article.id);
    expect(articleIds).toEqual(expect.arrayContaining(['art-1', 'art-2']));
    expect(useAppStore.getState().articles.find((article) => article.id === 'art-1')).toMatchObject({
      id: 'art-1',
      content: '<p>Loaded article body</p>',
      isRead: true,
    });
  });

  it('keeps visible snapshot articles sorted when preserving an omitted selected article', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(getFetchCallUrl(input), 'https://example.com');
      const method = getFetchCallMethod(input, init);

      if (url.pathname === '/api/reader/snapshot' && method === 'GET') {
        expect(url.searchParams.get('unreadOnly')).toBe('true');

        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-1', 'Example', 2)],
            articles: {
              items: [
                {
                  ...createSnapshotArticle('art-2', 'feed-1', 'Newest Unread Article'),
                  publishedAt: '2026-03-21T09:00:00.000Z',
                },
                {
                  ...createSnapshotArticle('art-3', 'feed-1', 'Older Unread Article'),
                  publishedAt: '2026-03-19T09:00:00.000Z',
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    });

    useAppStore.setState({
      selectedView: 'all',
      selectedArticleId: 'art-1',
      showUnreadOnly: true,
      feeds: [
        {
          id: 'feed-1',
          title: 'Example',
          url: 'https://example.com/feed-1.xml',
          siteUrl: 'https://example.com/feed-1',
          icon: undefined,
          unreadCount: 2,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: null,
          category: null,
          fetchStatus: null,
          fetchError: null,
        },
      ],
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'Selected Read Article',
          titleOriginal: 'Selected Read Article',
          content: '<p>Loaded article body</p>',
          summary: 'Old summary',
          author: 'Author',
          publishedAt: '2026-03-20T09:00:00.000Z',
          link: 'https://example.com/articles/art-1',
          isRead: true,
          isStarred: false,
          bodyTranslationEligible: true,
          bodyTranslationBlockedReason: null,
        },
      ],
      articleDetailCache: {},
      articleSnapshotCache: {},
      snapshotLoading: false,
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    await flushPromises();

    expect(useAppStore.getState().articles.map((article) => article.id)).toEqual([
      'art-2',
      'art-1',
      'art-3',
    ]);
  });

  it('keeps aiDigestSources when snapshot refresh merges selected article details', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);

      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: {
            categories: [],
            feeds: [createSnapshotFeed('feed-1', '智能报告', 1)],
            articles: {
              items: [
                {
                  ...createSnapshotArticle('art-1', 'feed-1', 'Digest'),
                  summary: 'new summary',
                },
              ],
              nextCursor: null,
            },
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    useAppStore.setState({
      selectedView: 'all',
      selectedArticleId: 'art-1',
      feeds: [
        {
          id: 'feed-1',
          kind: 'ai_digest',
          title: '智能报告',
          url: 'https://example.com/feed-1.xml',
          unreadCount: 1,
          enabled: true,
          fullTextOnOpenEnabled: false,
          aiSummaryOnOpenEnabled: false,
          aiSummaryOnFetchEnabled: false,
          bodyTranslateOnFetchEnabled: false,
          bodyTranslateOnOpenEnabled: false,
          titleTranslateEnabled: false,
          bodyTranslateEnabled: false,
          articleListDisplayMode: 'card',
          categoryId: null,
          category: null,
          fetchStatus: null,
          fetchError: null,
        },
      ],
      articles: [
        {
          id: 'art-1',
          feedId: 'feed-1',
          title: 'Digest',
          content: '<p>loaded</p>',
          summary: 'old',
          publishedAt: '2026-03-17T00:00:00.000Z',
          link: 'https://example.com/digest',
          isRead: false,
          isStarred: false,
          aiDigestSources: [
            {
              articleId: 'src-1',
              feedId: 'feed-rss-1',
              feedTitle: 'RSS 1',
              title: '来源1',
              link: null,
              publishedAt: null,
              position: 0,
            },
          ],
        },
      ],
      articleSnapshotCache: {},
      snapshotLoading: false,
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });
    const selected = useAppStore.getState().articles.find((article) => article.id === 'art-1');
    expect(selected?.aiDigestSources?.[0]?.articleId).toBe('src-1');
  });

  it('refreshArticle keeps hasAiSummary semantics and stores aiSummarySession', async () => {
    useAppStore.setState({
      articles: [
        {
          id: 'article-1',
          feedId: 'feed-1',
          title: 'Hello',
          content: '',
          summary: '',
          publishedAt: '2026-03-09T00:00:00.000Z',
          link: 'https://example.com/a1',
          isRead: false,
          isStarred: false,
        },
      ],
    });

	    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
	      const url = getFetchCallUrl(input);
	      if (url.includes('/api/articles/article-1')) {
	        return jsonResponse({
          ok: true,
          data: {
            id: 'article-1',
            feedId: 'feed-1',
            dedupeKey: 'guid:1',
            title: 'Hello',
            titleOriginal: 'Hello',
            titleZh: null,
            link: 'https://example.com/a1',
            author: null,
            publishedAt: '2026-03-09T00:00:00.000Z',
            contentHtml: '<p>rss</p>',
            contentFullHtml: null,
            contentFullFetchedAt: null,
            contentFullError: null,
            contentFullSourceUrl: null,
            aiSummary: null,
            aiSummaryModel: null,
            aiSummarizedAt: null,
            aiSummarySession: {
              id: 'session-1',
              status: 'running',
              draftText: 'TL;DR',
              finalText: null,
              errorCode: null,
              errorMessage: null,
              startedAt: '2026-03-09T00:00:00.000Z',
              finishedAt: null,
              updatedAt: '2026-03-09T00:00:10.000Z',
            },
            aiTranslationBilingualHtml: null,
            aiTranslationZhHtml: null,
            aiTranslationModel: null,
            aiTranslatedAt: null,
            summary: null,
            isRead: false,
            readAt: null,
            isStarred: false,
            starredAt: null,
          },
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await useAppStore.getState().refreshArticle('article-1');

    expect(result.hasAiSummary).toBe(false);
    expect(useAppStore.getState().articles[0]?.aiSummarySession?.status).toBe('running');
  });

  it('loadSnapshot replaces stale aiSummarySession with latest snapshot state', async () => {
    useAppStore.setState({
      articles: [
        {
          id: 'article-1',
          feedId: 'feed-1',
          title: 'Hello',
          content: '<p>cached</p>',
          summary: '',
          publishedAt: '2026-03-09T00:00:00.000Z',
          link: 'https://example.com/a1',
          isRead: false,
          isStarred: false,
          aiSummarySession: {
            id: 'session-1',
            status: 'running',
            draftText: 'TL;DR',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            rawErrorMessage: null,
            startedAt: '2026-03-09T00:00:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:00:10.000Z',
          },
        },
      ],
      selectedView: 'all',
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: createSnapshotPage({
            items: [
              {
                ...createSnapshotArticle('article-1', 'feed-1', 'Hello'),
                aiSummarySession: {
                  id: 'session-1',
                  status: 'failed',
                  draftText: 'TL;DR',
                  finalText: null,
                  errorCode: 'ai_timeout',
                  errorMessage: '请求超时',
                  rawErrorMessage: '429 rate limit',
                  startedAt: '2026-03-09T00:00:00.000Z',
                  finishedAt: '2026-03-09T00:01:00.000Z',
                  updatedAt: '2026-03-09T00:01:00.000Z',
                },
              },
            ],
          }),
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    expect(useAppStore.getState().articles[0]?.aiSummarySession?.status).toBe('failed');
    expect(useAppStore.getState().articles[0]?.aiSummarySession?.rawErrorMessage).toBe(
      '429 rate limit',
    );
  });

  it('loadSnapshot clears stale aiSummarySession when snapshot returns null', async () => {
    useAppStore.setState({
      articles: [
        {
          id: 'article-1',
          feedId: 'feed-1',
          title: 'Hello',
          content: '<p>cached</p>',
          summary: '',
          publishedAt: '2026-03-09T00:00:00.000Z',
          link: 'https://example.com/a1',
          isRead: false,
          isStarred: false,
          aiSummarySession: {
            id: 'session-1',
            status: 'running',
            draftText: 'TL;DR',
            finalText: null,
            errorCode: null,
            errorMessage: null,
            rawErrorMessage: null,
            startedAt: '2026-03-09T00:00:00.000Z',
            finishedAt: null,
            updatedAt: '2026-03-09T00:00:10.000Z',
          },
        },
      ],
      selectedView: 'all',
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = getFetchCallUrl(input);
      if (url.includes('/api/reader/snapshot')) {
        return jsonResponse({
          ok: true,
          data: createSnapshotPage({
            items: [
              {
                ...createSnapshotArticle('article-1', 'feed-1', 'Hello'),
                aiSummarySession: null,
              },
            ],
          }),
        });
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });

    await useAppStore.getState().loadSnapshot({ view: 'all' });

    expect(useAppStore.getState().articles[0]?.aiSummarySession).toBeNull();
  });
});
