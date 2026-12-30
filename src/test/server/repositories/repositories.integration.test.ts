import { describe, expect, it } from 'vitest';
import { getPool } from '@/server/infra/db/pool';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '@/server/domains/feeds/repositories/categoriesRepo';
import { createFeed, deleteFeed, listFeeds, updateFeed } from '@/server/domains/feeds/repositories/feedsRepo';
import {
  articleExists,
  getArticleById,
  insertArticleIgnoreDuplicate,
  markAllRead,
  searchArticles,
  setArticleFulltext,
  setArticleRead,
  setArticleStarred,
} from '@/server/domains/articles/repositories/articlesRepo';
import { getAppSettings, updateAppSettings } from '@/server/domains/settings/repositories/settingsRepo';

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)('repositories (integration)', () => {
  it('creates, updates and deletes categories', async () => {
    const pool = getPool();

    const created = await createCategory(pool, { name: 'Tech' });
    try {
      const categories = await listCategories(pool);
      expect(categories.some((c) => c.id === created.id)).toBe(true);

      const updated = await updateCategory(pool, created.id, { name: 'Tech 2' });
      expect(updated?.name).toBe('Tech 2');
    } finally {
      await deleteCategory(pool, created.id);
    }
  });

  it('creates, lists, updates and deletes feeds', async () => {
    const pool = getPool();

    const category = await createCategory(pool, { name: 'News' });
    try {
      const url = 'https://example.com/rss.xml';
      const created = await createFeed(pool, {
        title: 'Example',
        url,
        categoryId: category.id,
      });
      try {
        const feeds = await listFeeds(pool);
        expect(feeds.some((f) => f.id === created.id)).toBe(true);

        const updated = await updateFeed(pool, created.id, { enabled: false });
        expect(updated?.enabled).toBe(false);

        await expect(
          createFeed(pool, { title: 'Duplicate', url }),
        ).rejects.toBeTruthy();
      } finally {
        await deleteFeed(pool, created.id);
      }
    } finally {
      await deleteCategory(pool, category.id);
    }
  });

  it('inserts articles idempotently and updates read/star flags', async () => {
    const pool = getPool();

    const feed = await createFeed(pool, {
      title: 'Articles',
      url: 'https://example.com/articles.xml',
    });
    try {
      const first = await insertArticleIgnoreDuplicate(pool, {
        feedId: feed.id,
        dedupeKey: 'guid:1',
        title: 'Hello',
      });
      expect(first).not.toBeNull();
      expect(await articleExists(pool, first!.id, '1')).toBe(true);
      expect(await articleExists(pool, first!.id, '2')).toBe(false);

      const dup = await insertArticleIgnoreDuplicate(pool, {
        feedId: feed.id,
        dedupeKey: 'guid:1',
        title: 'Hello again',
      });
      expect(dup).toBeNull();

      await setArticleRead(pool, first!.id, true);
      await setArticleStarred(pool, first!.id, true);
      const after = await getArticleById(pool, first!.id);
      expect(after?.isRead).toBe(true);
      expect(after?.isStarred).toBe(true);

      const second = await insertArticleIgnoreDuplicate(pool, {
        feedId: feed.id,
        dedupeKey: 'guid:2',
        title: 'World',
      });
      expect(second).not.toBeNull();
      const changed = await markAllRead(pool, { feedId: feed.id });
      expect(changed).toBeGreaterThanOrEqual(1);
    } finally {
      await deleteFeed(pool, feed.id);
    }
  });

  it('searches visible text with literal wildcards and follows fulltext changes', async () => {
    const pool = getPool();
    const feed = await createFeed(pool, { title: 'Search', url: 'https://example.com/search.xml' });
    try {
      const article = await insertArticleIgnoreDuplicate(pool, {
        feedId: feed.id, dedupeKey: 'guid:search', title: 'SearchFixture',
        contentHtml: '<p>正文 99%_a</p><script>hidden</script><style>hidden</style>',
      });
      const search = (term: string, userId = '1') =>
        searchArticles(pool, { userId, keyword: 'searchfixture ' + term });
      expect(await search('99%_a')).toMatchObject([{ id: article!.id, excerpt: '正文 99%_a' }]);
      expect(await search('99_a')).toEqual([]);
      expect(await search('99%a')).toEqual([]);
      expect(await search('hidden')).toEqual([]);
      expect(await search('正文', '2')).toEqual([]);
      await setArticleFulltext(pool, article!.id, { contentFullHtml: '<p>更新全文</p>', sourceUrl: null });
      expect(await search('正文')).toEqual([]);
      expect(await search('全文')).toMatchObject([{ id: article!.id, excerpt: '更新全文' }]);
    } finally {
      await deleteFeed(pool, feed.id);
    }
  });

  it('reads and updates app_settings', async () => {
    const pool = getPool();

    const before = await getAppSettings(pool);
    try {
      const updated = await updateAppSettings(pool, {
        aiModel: 'gpt-test',
        rssTimeoutMs: before.rssTimeoutMs + 1,
      });
      expect(updated.aiModel).toBe('gpt-test');
      expect(updated.rssTimeoutMs).toBe(before.rssTimeoutMs + 1);
    } finally {
      await updateAppSettings(pool, before);
    }
  });
});
