import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/reader/snapshot/route';
import { encodeCursor } from '@/server/domains/reader/services/readerSnapshotService';

const query = vi.fn();
vi.mock('@/server/infra/db/pool', () => ({ getPool: () => ({ query }) }));
vi.mock('@/server/domains/auth/services/session', () => ({
  requireApiSession: async () => ({ userId: '42' }),
}));

describe('lightweight reader snapshots', () => {
  const url = 'http://localhost/api/reader/snapshot?view=7&unreadOnly=true&includeFiltered=true&limit=1';
  const publishedAt = '2026-03-08T00:00:00.000Z';

  beforeEach(() => {
    query.mockReset();
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('"totalCount"')) return { rows: [{ totalCount: 5 }] };
      if (sql.includes('left join lateral')) return { rows: [] };
      return { rows: [{ id: '9', publishedAt }] };
    });
  });

  it('checks the first page without fetching bodies, AI sessions or sidebar data', async () => {
    const res = await GET(new Request(url + '&mode=updates&userId=3'));
    expect(await res.json()).toEqual({
      ok: true, data: { articles: { items: [{ id: '9', publishedAt }], totalCount: 5 } },
    });
    expect(query.mock.calls).toHaveLength(2);
    for (const [sql, params] of query.mock.calls) {
      expect(params.slice(0, 3)).toEqual(['42', '7', ['passed', 'error', 'filtered']]);
      expect(sql).toContain('is_read = false');
      expect(sql).toContain('fever_item_mappings');
      expect(sql).not.toMatch(/content_html|content_full_html|article_ai_summary_sessions|unreadCount/);
    }
  });

  it('applies the cursor to rows only and omits the sidebar', async () => {
    const cursor = encodeCursor({ id: '9', publishedAt });
    const res = await GET(new Request(url + '&mode=page&cursor=' + cursor));
    expect(await res.json()).toEqual({
      ok: true, data: { articles: { items: [], nextCursor: null, totalCount: 5 } },
    });
    const filters = ['42', '7', ['passed', 'error', 'filtered']];
    expect(query.mock.calls.map(([, params]) => params)).toEqual(expect.arrayContaining([
      [...filters, publishedAt, '9', 2], filters,
    ]));
    expect(query.mock.calls).toHaveLength(2);
  });

  it('omits body columns and defers translation checks only for compact pages', async () => {
    query.mockResolvedValue({ rows: [{ id: '9', title: '标题', titleOriginal: '标题', publishedAt }] });
    const compact = await GET(new Request(url + '&mode=page&compact=true'));
    const [article] = (await compact.json()).data.articles.items;
    expect(article).toMatchObject({ id: '9', title: '标题', aiSummarySession: null });
    expect(article).not.toHaveProperty('bodyTranslationEligible');
    expect(article).not.toHaveProperty('titleOriginal');
    const sql = query.mock.calls.find(([statement]) => statement.includes('preview_image_url'))![0];
    expect(sql).not.toMatch(/as "(contentHtml|contentFullHtml)"/);

    const legacy = await GET(new Request(url + '&mode=page'));
    expect((await legacy.json()).data.articles.items[0]).toMatchObject({
      bodyTranslationEligible: true, titleOriginal: '标题',
    });
  });

  it('rejects unknown modes before querying', async () => {
    const res = await GET(new Request(url + '&mode=unknown'));
    expect(res.status).toBe(400);
    expect((await res.json()).error.fields.mode).toBeTruthy();
    expect(query).not.toHaveBeenCalled();
  });
});
