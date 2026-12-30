import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';

const listCategoriesMock = vi.fn();
const listFeedsMock = vi.fn();

vi.mock('@/server/domains/feeds/repositories/categoriesRepo', () => ({
  listCategories: (...args: unknown[]) => listCategoriesMock(...args),
}));

vi.mock('@/server/domains/feeds/repositories/feedsRepo', () => ({
  listFeeds: (...args: unknown[]) => listFeedsMock(...args),
}));

describe('readerSnapshotService (cursor)', () => {
  beforeEach(() => {
    listCategoriesMock.mockReset();
    listFeedsMock.mockReset();
  });

  it('qualifies article id in snapshot ordering when joining ai summary sessions', async () => {
    listCategoriesMock.mockResolvedValue([]);
    listFeedsMock.mockResolvedValue([]);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 0 }] });

    const pool = { query } as unknown as Pool;
    const mod = (await import('@/server/domains/reader/services/readerSnapshotService')) as typeof import('@/server/domains/reader/services/readerSnapshotService');
    await mod.getReaderSnapshot(pool, { view: 'all', limit: 1 });

    const articleQuerySql = query.mock.calls
      .map(([statement]) => String(statement ?? ''))
      .find((statement) => statement.includes('left join lateral'));

    expect(articleQuerySql).toContain("order by coalesce(articles.published_at, 'epoch'::timestamptz) desc, articles.id desc");
  });

  it('qualifies article id in cursor pagination filters for load-more requests', async () => {
    listCategoriesMock.mockResolvedValue([]);
    listFeedsMock.mockResolvedValue([]);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 0 }] });

    const pool = { query } as unknown as Pool;
    const mod = (await import('@/server/domains/reader/services/readerSnapshotService')) as typeof import('@/server/domains/reader/services/readerSnapshotService');
    await mod.getReaderSnapshot(pool, {
      view: 'all',
      limit: 1,
      cursor: mod.encodeCursor({
        publishedAt: '2026-03-08T00:00:00.000Z',
        id: 'art-1',
      }),
    });

    const articleQuerySql = query.mock.calls
      .map(([statement]) => String(statement ?? ''))
      .find((statement) => statement.includes('left join lateral'));

    expect(articleQuerySql).toContain(
      `(coalesce(published_at, 'epoch'::timestamptz), articles.id) < ($3, $4)`,
    );
  });

  it('分页游标与最后一个已返回项的微秒时间和 ID 完全一致', async () => {
    const item = { id: '1', publishedAt: '2026-03-09T00:00:00.000001Z' };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [item, { id: '2', publishedAt: null }] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 2 }] });
    const { getReaderArticlePage, decodeCursor } = await import('@/server/domains/reader/services/readerSnapshotService');
    const page = await getReaderArticlePage({ query } as unknown as Pool, { view: 'all', limit: 1, compact: true });
    expect(decodeCursor(page.articles.nextCursor)).toEqual(item);
  });

  describe.each(['distinct', 'equal', 'null'] as const)('consecutive pages with %s dates', (dates) => {
    it.each([1, 2, 3])('returns every article exactly once with limit %i', async (limit) => {
      listCategoriesMock.mockResolvedValue([]);
      listFeedsMock.mockResolvedValue([]);

      const articles = [3, 2, 1].map((id) => {
        const publishedAt = dates === 'null'
          ? null
          : `2026-03-0${dates === 'equal' ? 3 : id}T00:00:00.000Z`;
        return {
          id: `art-${id}`,
          publishedAt,
          sortPublishedAt: new Date(publishedAt ?? 0),
          summary: null,
          previewImage: null,
          sourceLanguage: 'en',
          contentHtml: '<p>Article</p>',
          contentFullHtml: null,
        };
      });
      const query = vi.fn(async (statement: string, params: unknown[]) => {
        if (statement.includes('left join lateral')) {
          // 按实际查询参数模拟 PostgreSQL 的严格元组比较，让错误游标确实跳过文章。
          const cursorTime = params.length > 3 ? new Date(String(params[2])).getTime() : null;
          const rows = articles.filter((article) => cursorTime === null
            || article.sortPublishedAt.getTime() < cursorTime
            || (article.sortPublishedAt.getTime() === cursorTime && article.id < String(params[3])));
          return { rows: rows.slice(0, Number(params.at(-1))) };
        }
        return { rows: statement.includes('"totalCount"') ? [{ totalCount: articles.length }] : [] };
      });
      const pool = { query } as unknown as Pool;
      const { getReaderSnapshot } = await import('@/server/domains/reader/services/readerSnapshotService');
      const seenIds: string[] = [];
      let cursor: string | null = null;

      for (let offset = 0; offset < articles.length; offset += limit) {
        const snapshot = await getReaderSnapshot(pool, { view: 'all', limit, cursor });
        const ids = snapshot.articles.items.map((article) => article.id);
        expect(ids).toEqual(articles.slice(offset, offset + limit).map((article) => article.id));
        expect(snapshot.articles.totalCount).toBe(articles.length);
        seenIds.push(...ids);
        cursor = snapshot.articles.nextCursor;
        if (offset + limit < articles.length) {
          expect(cursor).not.toBeNull();
        } else {
          expect(cursor).toBeNull();
        }
      }

      expect(seenIds).toEqual(['art-3', 'art-2', 'art-1']);
    });
  });

  it('filters inactive fever items from unread counts and total counts', async () => {
    listCategoriesMock.mockResolvedValue([]);
    listFeedsMock.mockResolvedValue([]);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 0 }] });

    const pool = { query } as unknown as Pool;
    const mod = (await import('@/server/domains/reader/services/readerSnapshotService')) as typeof import('@/server/domains/reader/services/readerSnapshotService');
    await mod.getReaderSnapshot(pool, { view: 'all', limit: 1 });

    const sqlStatements = query.mock.calls.map(([statement]) => String(statement ?? ''));
    const unreadSql = sqlStatements.find((statement) => statement.includes('count(*)::int as "unreadCount"'));
    const totalCountSql = sqlStatements.find((statement) => statement.includes('count(*)::int as "totalCount"'));

    expect(unreadSql).toContain('not exists');
    expect(unreadSql).toContain('from fever_item_mappings fim');
    expect(totalCountSql).toContain('not exists');
    expect(totalCountSql).toContain('from fever_item_mappings fim');
  });

  it('filters articles by account-scoped fever mapping state and disabled accounts', async () => {
    listCategoriesMock.mockResolvedValue([]);
    listFeedsMock.mockResolvedValue([]);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 0 }] });

    const pool = { query } as unknown as Pool;
    const mod = (await import('@/server/domains/reader/services/readerSnapshotService')) as typeof import('@/server/domains/reader/services/readerSnapshotService');
    await mod.getReaderSnapshot(pool, { view: 'all', limit: 1 });

    const sqlStatements = query.mock.calls.map(([statement]) => String(statement ?? ''));
    const articleSql = sqlStatements.find((statement) => statement.includes('left join lateral'));
    const unreadSql = sqlStatements.find((statement) => statement.includes('count(*)::int as "unreadCount"'));
    const totalCountSql = sqlStatements.find((statement) => statement.includes('count(*)::int as "totalCount"'));

    expect(articleSql).toContain('from fever_item_mappings fim');
    expect(articleSql).toContain('join fever_feed_mappings ffm');
    expect(articleSql).toContain('ffm.fever_account_id = fim.fever_account_id');
    expect(articleSql).toContain('ffm.fever_feed_id = fim.fever_feed_id');
    expect(articleSql).toContain('join fever_accounts fa');
    expect(articleSql).toContain('coalesce(fa.enabled, true) = false');
    expect(unreadSql).toContain('join fever_accounts fa');
    expect(totalCountSql).toContain('join fever_accounts fa');
  });

  it('uses the current user id in totalCount queries', async () => {
    listCategoriesMock.mockResolvedValue([]);
    listFeedsMock.mockResolvedValue([]);

    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ totalCount: 0 }] });

    const pool = { query } as unknown as Pool;
    const mod = (await import('@/server/domains/reader/services/readerSnapshotService')) as typeof import('@/server/domains/reader/services/readerSnapshotService');
    await mod.getReaderSnapshot(pool, { view: 'all', limit: 1, userId: '42' });

    const totalCountParams = query.mock.calls[2]?.[1];
    expect(totalCountParams?.[0]).toBe('42');
  });
});
