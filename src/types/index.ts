export type FeedKind = 'rss' | 'ai_digest';
export type ArticleListDisplayMode = 'card' | 'list';
export type FeedProvider = 'local_rss' | 'fever';
export type UserType = 'initial_admin' | 'admin' | 'member';

export interface Feed {
  id: string;
  kind: FeedKind;
  provider: FeedProvider;
  remoteManaged?: boolean;
  remoteSource?: 'fever' | null;
  title: string;
  url: string;
  siteUrl?: string | null;
  icon?: string;
  unreadCount: number;
  enabled: boolean;
  fullTextOnOpenEnabled: boolean;
  fullTextOnFetchEnabled: boolean;
  aiSummaryOnOpenEnabled: boolean;
  aiSummaryOnFetchEnabled: boolean;
  bodyTranslateOnFetchEnabled: boolean;
  bodyTranslateOnOpenEnabled: boolean;
  titleTranslateEnabled: boolean;
  bodyTranslateEnabled: boolean;
  articleListDisplayMode: ArticleListDisplayMode;
  categoryId?: string | null;
  category?: string | null;
  fetchStatus: number | null;
  fetchError: string | null;
  fetchRawError?: string | null;
  isPodcast?: boolean;
}

export interface Category {
  id: string;
  name: string;
  expanded?: boolean;
}

export type Folder = Category;

export interface ArticleMediaAttachment {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number | null;
  durationSeconds: number | null;
}

export interface Article {
  id: string;
  feedId: string;
  title: string;
  titleOriginal?: string;
  titleZh?: string;
  content: string;
  aiSummary?: string;
  aiSummarySession?: ArticleAiSummarySession | null;
  aiTranslationZhHtml?: string;
  aiTranslationBilingualHtml?: string;
  previewImage?: string;
  summary: string;
  author?: string;
  publishedAt: string;
  link: string;
  filterStatus?: 'pending' | 'passed' | 'filtered' | 'error';
  isFiltered?: boolean;
  filteredBy?: string[];
  isRead: boolean;
  isStarred: boolean;
  remoteSource?: 'fever' | null;
  bodyTranslationEligible?: boolean;
  bodyTranslationBlockedReason?: string | null;
  aiDigestSources?: ArticleAiDigestSource[];
  mediaAttachments?: ArticleMediaAttachment[];
}

export interface ArticleAiDigestSource {
  articleId: string;
  feedId: string;
  feedTitle: string;
  title: string;
  link?: string | null;
  publishedAt?: string | null;
  position: number;
}

export interface ArticleAiSummarySession {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  draftText: string;
  finalText: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawErrorMessage?: string | null;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
}

export interface UserSettings {
  theme: 'light' | 'dark' | 'auto';
  fontSize: 'small' | 'medium' | 'large';
  fontFamily: 'sans' | 'serif';
  lineHeight: 'compact' | 'normal' | 'relaxed';
}

export interface GeneralSettings {
  theme: 'light' | 'dark' | 'auto';
  fontSize: 'small' | 'medium' | 'large';
  fontFamily: 'sans' | 'serif';
  lineHeight: 'compact' | 'normal' | 'relaxed';
  /** 开启后正文图片仅显示占位，由用户逐张点击加载。 */
  noImageMode: boolean;
  autoMarkReadEnabled: boolean;
  autoMarkReadDelayMs: 0 | 2000 | 5000;
  defaultUnreadOnlyInAll: boolean;
  /** 文章列表默认展示方式，订阅源与聚合视图未单独选择时使用。 */
  defaultArticleListDisplayMode: ArticleListDisplayMode;
  sidebarCollapsed: boolean;
  leftPaneWidth: number;
  middlePaneWidth: number;
}

export interface AppearanceSettings {
  theme: 'light' | 'dark' | 'auto';
  fontSize: 'small' | 'medium' | 'large';
  fontFamily: 'sans' | 'serif';
  lineHeight: 'compact' | 'normal' | 'relaxed';
}

export interface AIPersistedSettings {
  summaryEnabled: boolean;
  translateEnabled: boolean;
  autoSummarize: boolean;
  deepThinkingEnabled: boolean;
  model: string;
  apiBaseUrl: string;
  summaryPrompt: string;
  translationPrompt: string;
  translation: {
    useSharedAi: boolean;
    model: string;
    apiBaseUrl: string;
  };
}

export interface RssSourceSetting {
  id: string;
  name: string;
  url: string;
  category: string | null;
  enabled: boolean;
}

export interface ArticleFilterKeywordSettings {
  enabled: boolean;
  keywords: string[];
}

export interface ArticleFilterAiSettings {
  enabled: boolean;
  prompt: string;
}

export interface ArticleFilterSettings {
  keyword: ArticleFilterKeywordSettings;
  ai: ArticleFilterAiSettings;
}

export type RssMaxStoredArticlesPerFeed = 100 | 200 | 500 | 1000 | 2000;

export interface RssSettings {
  sources: RssSourceSetting[];
  fetchIntervalMinutes: 5 | 15 | 30 | 60 | 120;
  maxStoredArticlesPerFeed: RssMaxStoredArticlesPerFeed;
  articleFilter: ArticleFilterSettings;
}

export type LoggingRetentionDays = 1 | 3 | 7 | 14 | 30 | 90;
export type SystemLogLevel = 'error' | 'warning' | 'info';
export type SystemLogCategory =
  | 'feed'
  | 'category'
  | 'article'
  | 'opml'
  | 'settings'
  | 'external_api'
  | 'ai_summary'
  | 'ai_translate'
  | 'ai_digest';

export interface LoggingSettings {
  enabled: boolean;
  retentionDays: LoggingRetentionDays;
  minLevel: SystemLogLevel;
}

export interface SystemLogItem {
  id: string;
  userId: string | null;
  level: SystemLogLevel;
  category: SystemLogCategory;
  message: string;
  details: string | null;
  source: string;
  context: Record<string, unknown>;
  createdAt: string;
}

export interface SystemLogsPage {
  items: SystemLogItem[];
  page: number;
  pageSize: number;
  total: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface PersistedSettings {
  general: GeneralSettings;
  ai: AIPersistedSettings;
  categories: Category[];
  rss: RssSettings;
  logging: LoggingSettings;
}

export type ViewType = 'all' | 'unread' | 'starred' | string;
