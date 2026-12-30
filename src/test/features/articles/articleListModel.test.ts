import { describe, expect, it } from 'vitest';
import type { Article, Feed } from '../../../types';
import { AI_DIGEST_VIEW_ID } from '@/lib/reader/view';
import {
  ARTICLE_CARD_ROW_HEIGHT,
  ARTICLE_LIST_ROW_HEIGHT,
  ARTICLE_SECTION_ROW_HEIGHT,
  buildArticleListDerivedState,
} from '../../../features/articles/utils/articleListModel';

function createFeed(overrides: Partial<Feed> = {}): Feed {
  return {
    id: 'feed-1',
    kind: 'rss',
    title: 'Example Feed',
    url: 'https://example.com/rss.xml',
    unreadCount: 0,
    enabled: true,
    fullTextOnOpenEnabled: false,
    fullTextOnFetchEnabled: false,
    aiSummaryOnOpenEnabled: false,
    aiSummaryOnFetchEnabled: false,
    bodyTranslateOnFetchEnabled: false,
    bodyTranslateOnOpenEnabled: false,
    titleTranslateEnabled: false,
    bodyTranslateEnabled: false,
    articleListDisplayMode: 'card',
    fetchStatus: null,
    fetchError: null,
    ...overrides,
  };
}

function createArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'article-1',
    feedId: 'feed-1',
    title: 'Article Title',
    content: '',
    summary: 'Summary',
    publishedAt: '2026-02-25T08:00:00.000Z',
    link: 'https://example.com/article-1',
    isRead: false,
    isStarred: false,
    ...overrides,
  };
}

describe('buildArticleListDerivedState', () => {
  it('混合缓存中仅保留当前视图来源，选中或曾经可见不能绕过来源过滤', () => {
    const articles = Array.from({ length: 8 }, (_, i) => createArticle({
      id: String(i), feedId: i % 2 ? 'digest' : 'rss', isRead: i % 4 >= 2, isStarred: i >= 4,
    }));
    for (const selectedView of ['all', 'unread', 'starred', AI_DIGEST_VIEW_ID, 'digest', 'rss']) {
      for (let mask = 0; mask < 256; mask++) {
        const retained = new Set(articles.filter((_, i) => (mask & (1 << i))).map(a => a.id));
        const { filteredArticles, unreadCount } = buildArticleListDerivedState({
          articles, selectedView, selectedArticleId: '3', displayMode: 'list',
          showUnreadFilterActive: true, retainedVisibleArticleIds: retained,
          aiDigestFeedIds: new Set(['digest']), referenceTime: new Date(0),
        });
        const feed = selectedView === AI_DIGEST_VIEW_ID || selectedView === 'digest' ? 'digest' : 'rss';
        const scoped = articles.filter(a => a.feedId === feed && (selectedView !== 'starred' || a.isStarred));
        expect(unreadCount).toBe(scoped.filter(a => !a.isRead).length);
        expect(filteredArticles).toEqual(scoped.filter(a => !a.isRead || a.id === '3' || retained.has(a.id)));
      }
    }
  });

  it('在未读过滤开启时保留当前会话里已经可见的已读文章，并基于视图文章计算未读数', () => {
    const retainedVisibleArticleIds = new Set(['article-1']);

    const result = buildArticleListDerivedState({
      articles: [
        createArticle({ id: 'article-1', isRead: true }),
        createArticle({ id: 'article-2', publishedAt: '2026-02-25T07:00:00.000Z' }),
        createArticle({ id: 'article-3', isRead: true, publishedAt: '2026-02-24T08:00:00.000Z' }),
      ],
      selectedView: 'all',
      selectedArticleId: 'article-1',
      displayMode: 'card',
      showUnreadFilterActive: true,
      retainedVisibleArticleIds,
      aiDigestFeedIds: new Set(),
      referenceTime: new Date('2026-02-25T12:00:00.000Z'),
    });

    expect(result.unreadCount).toBe(1);
    expect(result.filteredArticles.map((article) => article.id)).toEqual(['article-1', 'article-2']);
    expect(Array.from(result.nextVisibleArticleIds)).toEqual(['article-1', 'article-2']);
    expect(result.articleSections.map((section) => section.articles.map((article) => article.id))).toEqual([
      ['article-1', 'article-2'],
    ]);
    expect(result.virtualRows.map((row) => row.type)).toEqual(['section', 'article', 'article']);
    expect(result.virtualRows.map((row) => row.height)).toEqual([
      ARTICLE_SECTION_ROW_HEIGHT,
      ARTICLE_CARD_ROW_HEIGHT,
      ARTICLE_CARD_ROW_HEIGHT,
    ]);
    expect(result.totalVirtualHeight).toBe(
      ARTICLE_SECTION_ROW_HEIGHT + ARTICLE_CARD_ROW_HEIGHT * 2,
    );
    expect(result.virtualRows.map(row => row.offset)).toEqual([
      0, ARTICLE_SECTION_ROW_HEIGHT, ARTICLE_SECTION_ROW_HEIGHT + ARTICLE_CARD_ROW_HEIGHT,
    ]);
  });

  it('为智能报告视图筛选文章，并优先使用 previewImage 生成预览图索引', () => {
    const result = buildArticleListDerivedState({
      articles: [
        createArticle({
          id: 'digest-1',
          feedId: 'digest-feed',
          previewImage: 'https://img.example/preview.jpg',
          content: '<img src="https://img.example/fallback.jpg" />',
        }),
        createArticle({
          id: 'rss-1',
          feedId: 'rss-feed',
          content: '<img src="https://img.example/rss.jpg" />',
        }),
      ],
      selectedView: AI_DIGEST_VIEW_ID,
      selectedArticleId: null,
      displayMode: 'card',
      showUnreadFilterActive: false,
      retainedVisibleArticleIds: new Set(),
      aiDigestFeedIds: new Set(['digest-feed']),
      referenceTime: new Date('2026-02-25T12:00:00.000Z'),
    });

    expect(result.viewScopedArticles.map((article) => article.id)).toEqual(['digest-1']);
    expect(result.previewImageByArticleId.get('digest-1')).toEqual({
      key: 'digest-1:https://img.example/preview.jpg',
      src: 'https://img.example/preview.jpg',
    });
    expect(Array.from(result.previewImageCandidates.entries())).toEqual([
      ['digest-1:https://img.example/preview.jpg', 'https://img.example/preview.jpg'],
    ]);
  });

  it('构建 feed 标题映射，避免列表渲染时重复扫描订阅源数组', () => {
    const result = buildArticleListDerivedState({
      articles: [createArticle()],
      feeds: [
        createFeed({ id: 'feed-1', title: 'Feed One' }),
        createFeed({ id: 'feed-2', title: 'Feed Two' }),
      ],
      selectedView: 'all',
      selectedArticleId: null,
      displayMode: 'card',
      showUnreadFilterActive: false,
      retainedVisibleArticleIds: new Set(),
      aiDigestFeedIds: new Set(),
      referenceTime: new Date('2026-02-25T12:00:00.000Z'),
    });

    expect(result.feedTitleById.get('feed-1')).toBe('Feed One');
    expect(result.feedTitleById.get('feed-2')).toBe('Feed Two');
  });

  it('uses list row height when displayMode=list', () => {
    const result = buildArticleListDerivedState({
      articles: [createArticle({ previewImage: 'https://example.com/preview.jpg' })],
      selectedView: 'all',
      selectedArticleId: null,
      displayMode: 'list',
      showUnreadFilterActive: false,
      retainedVisibleArticleIds: new Set(),
      aiDigestFeedIds: new Set(),
      referenceTime: new Date('2026-02-25T12:00:00.000Z'),
    });

    expect(result.virtualRows.map((row) => row.height)).toEqual([
      ARTICLE_SECTION_ROW_HEIGHT,
      ARTICLE_LIST_ROW_HEIGHT,
    ]);
    expect(result.previewImageCandidates.size).toBe(0);
  });
});
