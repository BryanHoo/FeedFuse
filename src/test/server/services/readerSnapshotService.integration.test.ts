import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPool } from '@/server/infra/db/pool';
import { getArticleById, markAllRead, searchArticles } from '@/server/domains/articles/repositories/articlesRepo';
import { getReaderArticlePage, getReaderUpdates } from '@/server/domains/reader/services/readerSnapshotService';

describe.skipIf(!process.env.DATABASE_URL)('阅读器查询属性（PostgreSQL）', () => {
  let users: string[];
  let rssByUser: Map<string, string>;
  beforeAll(async () => {
    const pool = getPool();
    users = (await pool.query(`insert into users(username)
      select gen_random_uuid()::text from generate_series(1, 2) returning id`)).rows.map(row => row.id);
    const feeds = await pool.query(`insert into feeds(user_id, kind, title, url)
      select u, k, k, 'https://example.org/' || k from unnest($1::bigint[]) u
      cross join unnest('{rss,ai_digest}'::text[]) k returning id, user_id, kind`, [users]);
    rssByUser = new Map(feeds.rows.filter(row => row.kind === 'rss').map(row => [row.user_id, row.id]));

    // 同毫秒内倒序的微秒、完全相同的时间、空日期与纪元前日期都可能落在分页边界。
    await pool.query(`insert into articles(user_id, feed_id, dedupe_key, title, published_at,
        is_read, is_starred, filter_status, content_html)
      select user_id, id, i::text, kind || i, t, i % 2 = 0, i % 3 = 0,
        (array['passed','error','passed','error','passed','passed','filtered','pending'])[i],
        '<p>搜索词 foo%_\\bar ' || i || '</p>'
      from feeds cross join unnest(array['2026-01-01 00:00:00.000999Z','2026-01-01 00:00:00.000001Z',
        '2026-01-01 00:00:00.000001Z', null, 'epoch', '1969-01-01Z', null, null]::timestamptz[])
        with ordinality d(t,i) where user_id = any($1::bigint[]) order by id, i`, [users]);
  });
  afterAll(async () => {
    if (users) await getPool().query('delete from users where id = any($1::bigint[])', [users]);
  });

  it('各视图的轮询、总数和所有分页与同一用户的有序全集一致', async () => {
    const pool = getPool();
    const userId = users[0];
    const rss = rssByUser.get(userId)!;
    const ordered = [1, 3, 2, 5, 4, 6];
    for (const [view, numbers] of [
      ['all', ordered], ['ai-digest', ordered], ['unread', [1, 3, 5]],
      ['starred', [3, 6]], [rss, [1, 3, 2, 7, 5, 4, 6]],
    ] as const) {
      for (const unreadOnly of [false, true]) {
        const titles = numbers.filter(i => !unreadOnly || i % 2).map(i => (view === 'ai-digest' ? 'ai_digest' : 'rss') + i);
        for (let limit = 1; limit <= titles.length + 1; limit++) {
          const input = { userId, view, unreadOnly, includeFiltered: true, limit, compact: true };
          const updates = await getReaderUpdates(pool, input);
          expect(updates.articles.totalCount).toBe(titles.length);
          let cursor: string | null = null;
          for (let offset = 0; offset < titles.length; offset += limit) {
            const { articles } = await getReaderArticlePage(pool, { ...input, cursor });
            expect(articles.items.map(item => item.title)).toEqual(titles.slice(offset, offset + limit));
            expect(articles.totalCount).toBe(titles.length);
            if (!offset) expect(articles.items.map(item => item.id)).toEqual(updates.articles.items.map(item => item.id));
            cursor = articles.nextCursor;
            expect(cursor !== null).toBe(offset + limit < titles.length);
          }
        }
      }
    }
  });

  it('详情、分页和轮询都保留微秒，空日期仍为空，毫秒时间维持原格式', async () => {
    const pool = getPool();
    const input = { view: 'all', userId: users[0], compact: true };
    const expected = ['000999', '000001', '000001'].map(us => '2026-01-01T00:00:00.' + us + 'Z');
    const dates = [...expected, '1970-01-01T00:00:00.000Z', null, '1969-01-01T00:00:00.000Z'];
    const { articles } = await getReaderArticlePage(pool, input);
    const updates = await getReaderUpdates(pool, input);
    expect(articles.items.map(item => item.publishedAt)).toEqual(dates);
    expect(updates.articles.items.map(item => item.publishedAt)).toEqual(dates);
    for (const [i, item] of articles.items.entries()) {
      expect((await getArticleById(pool, item.id, users[0]))?.publishedAt).toBe(dates[i]);
    }
  });

  it('多词搜索按字面量匹配，重复词、空白和词序不改变命中集合', async () => {
    const pool = getPool();
    for (const userId of users) {
      for (const keyword of ['RSS 搜索词', '搜索词\t rss RSS', 'foo%_\\bar rss', 'rss  %_\\']) {
        const rows = await searchArticles(pool, { keyword, userId });
        expect(rows.map(row => row.title)).toEqual([1, 3, 2, 5, 4, 6].map(i => 'rss' + i));
        expect(new Set(rows.map(row => row.feedId))).toEqual(new Set([rssByUser.get(userId)]));
      }
      expect(await searchArticles(pool, { keyword: 'foo%bar', userId })).toEqual([]);
    }
  });

  it('批量已读只影响当前用户、指定来源及未排除的行，重复提交不再写入', async () => {
    const client = await getPool().connect();
    try {
      await client.query('begin');
      const read = async () => (await client.query<{
        id: string; user_id: string; feed_id: string; is_read: boolean;
      }>('select id, user_id, feed_id, is_read from articles where user_id = any($1::bigint[]) order by id', [users])).rows;
      const before = await read();
      for (const userId of users) {
        for (const feedId of [undefined, ...rssByUser.values()]) {
          await client.query('savepoint batch');
          const excludeArticleIds = before.filter((_, i) => i % 3 === 0).map(row => row.id);
          const expected = before.map(row => row.user_id === userId && (!feedId || row.feed_id === feedId)
            && !excludeArticleIds.includes(row.id) ? { ...row, is_read: true } : row);
          const input = { userId, feedId, excludeArticleIds };
          expect(await markAllRead(client, input)).toBe(expected.filter((row, i) => row.is_read !== before[i].is_read).length);
          expect(await markAllRead(client, input)).toBe(0);
          expect(await read()).toEqual(expected);
          await client.query('rollback to batch');
        }
      }
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
