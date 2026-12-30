# FeedFuse 状态机索引

按用户动作查找写入入口。表中箭头表示常见路径，斜线表示分支。相同流程的多个实例合并列出，例如全文、摘要和翻译的策略弹窗。范围包括 `src` 中会影响下一步操作的请求、计时器、缓存、数据库记录和队列任务。单纯的字段值、样式、第三方控件内部状态和部署脚本不单列。

排查卡住的任务时，先区分三件事。页面可能已经停止等待，后台任务仍在执行，数据库中也可能还保留上一轮结果。先核对用户和资源，再核对当前请求、会话、任务或尝试次数。下面列出各层实际使用的标识。

## 阅读器与导航

| 用户动作 | 主要转换与约束 | 写入入口 |
| --- | --- | --- |
| 启动、换用户 | 确定用户 → 加载用户缓存 → 就绪 → 获取快照。页面可见且已就绪才检查更新 | [ReaderApp](../src/app/(reader)/ReaderApp.tsx)、[authStore](../src/store/authStore.ts) |
| 选视图、打开文章、前进后退 | URL 与缓存恢复 → 选视图 → 选文章或清空。区分新增历史、替换历史和恢复历史 | [appStore](../src/store/appStore.ts) 的 `restoreReaderSelectionFromUrl`、[useHydratedSelectedView](../src/hooks/useHydratedSelectedView.ts) |
| 切换未读、过滤和订阅源 | 选择条件 → 命中缓存或首载 → 快照替换或失败。会话版本和视图请求序号约束回写 | [appStore](../src/store/appStore.ts) 的 `loadSnapshot` |
| 滚动翻页 | 有游标 → 加载更多 → 合并去重 / 可重试 / 到底。首屏和追加失败分别显示 | [appStore](../src/store/appStore.ts) 的 `loadMoreSnapshot`、[ArticleList](../src/features/articles/components/ArticleList.tsx) |
| 检查新文章 | 允许检查 → 请求 → 无变化 / 有更新 → 用户加载。并发快照可能使检查过期 | [appStore](../src/store/appStore.ts) 的 `checkForNewArticles` |
| 全局搜索 | 输入 → 防抖 → 搜索 → 空 / 命中 / 错误 → 定位文章。清空或改词使旧序号失效 | [GlobalSearchDialog](../src/features/reader/components/GlobalSearchDialog.tsx) |
| 标已读、切换星标 | 已确认 → 乐观修改 → 按文章串行提交 → 确认或按字段回滚。后续点击优先，未读数按实际变化恢复 | [appStore](../src/store/appStore.ts) 的 `writeArticleFlag`、[Fever 回写](../src/server/domains/fever/services/feverWritebackService.ts) |
| 调宽度、切屏、打开工具 | 窄屏抽屉 / 桌面分栏，悬停 → 拖动 → 结束保存。设置、搜索和快捷键帮助各有开关 | [ReaderLayout](../src/features/reader/components/ReaderLayout.tsx)、[ResizeHandle](../src/features/reader/components/ResizeHandle.tsx) |
| 切换列表样式、滚动列表 | 选样式 → 保存 → 响应。滚动和插入触发窗口重算及锚点恢复，预览图按可见范围预载 → 就绪 / 失败 | [ArticleList](../src/features/articles/components/ArticleList.tsx)、[articleVirtualWindow](../src/features/articles/utils/articleVirtualWindow.ts) |
| 阅读正文、预览媒体 | 标题离开视口 → 显示进度。占位 → 点击加载 → 预览 / 出错 → 关闭。正文图片失败后按 1、2、4 秒重试，换正文清理 | [ArticleView](../src/features/articles/components/ArticleView.tsx)、[articleImageRetry](../src/features/articles/utils/articleImageRetry.ts)、[ArticleImagePreview](../src/features/articles/components/ArticleImagePreview.tsx) |

## 异步文章处理

| 流程 | 主要转换与约束 | 写入入口 |
| --- | --- | --- |
| 通用文章任务 | API 可呈现 idle。入队 → 执行 → 成功 / 失败。仓储的 jobId 与前态条件更新专用于摘要，不能推定其他任务有相同保护 | [articleTasksRepo](../src/server/domains/articles/repositories/articleTasksRepo.ts)、[articleTaskStatus](../src/worker/articleTaskStatus.ts) |
| 全文 | 手动或策略触发 → 抽取、验证、存储 → 详情刷新 / 错误。退避轮询可取消，页面超时不撤销任务 | [ArticleView](../src/features/articles/components/ArticleView.tsx)、[fetchFulltextAndStore](../src/server/integrations/fulltext/fetchFulltextAndStore.ts)、[polling](../src/lib/api/polling.ts) |
| 摘要请求 | idle → requesting → 缺配置 / 等待全文 / idle。另按文章保留会话，排队或运行中的会话可重连。切换文章使旧请求失效 | [useStreamingAiSummary](../src/features/articles/hooks/useStreamingAiSummary.ts)、[回归测试](../src/test/features/articles/useStreamingAiSummary.test.ts) |
| 摘要生成与展示 | queued → running → succeeded / failed。增量追加，快照替换，终态收尾。展示文本单独追赶草稿，超时保留已收到的内容 | [aiSummarySessionService](../src/server/domains/articles/services/aiSummarySessionService.ts)、[aiSummaryStreamWorker](../src/worker/aiSummaryStreamWorker.ts)、[useAnimatedAiSummaryText](../src/features/articles/hooks/useAnimatedAiSummaryText.ts) |
| 正文翻译 | idle → loading → 缺配置 / 等待全文 / 超时 / idle。是否显示译文独立。会话 running → succeeded / partial_failed / failed，片段 pending → running → succeeded / failed | [useImmersiveTranslation](../src/features/articles/hooks/useImmersiveTranslation.ts)、[immersiveTranslateWorker](../src/worker/immersiveTranslateWorker.ts) |
| 重试片段 | 失败片段先回到 pending，Worker 稍后更新会话。同一会话可包含旧完成事件。跟踪目标片段快照，换文章、卸载或新请求终止本地跟踪 | [重试路由](../src/app/api/articles/[id]/ai-translate/segments/[index]/retry/route.ts)、[回归测试](../src/test/features/articles/useImmersiveTranslation.test.ts) |
| 两种事件流 | 游标重放 → 串行读取 → 心跳 / 重试 → 终态事件、已结束且无更多事件、取消时关闭。重放游标只前进 | [eventStream](../src/server/infra/http/eventStream.ts)、[摘要路由](../src/app/api/articles/[id]/ai-summary/stream/route.ts)、[翻译路由](../src/app/api/articles/[id]/ai-translate/stream/route.ts) |
| 文章过滤与补偿 | pending → passed / filtered / error。恢复任务锁行复查 pending，跳过已有排队、重试或执行中的任务 | [articleFilterWorker](../src/worker/articleFilterWorker.ts)、[articleFilterRecovery](../src/worker/articleFilterRecovery.ts) |
| 自动处理 | 抓取时 / 打开时 / 关闭。全文、摘要、正文翻译分别互斥，标题翻译独立。过滤结果和内容类型影响后续触发 | [feedAutoTriggerPolicy](../src/lib/feeds/feedAutoTriggerPolicy.ts)、[autoAiTriggers](../src/worker/autoAiTriggers.ts)、[aiTitleTranslateWorker](../src/worker/aiTitleTranslateWorker.ts) |

## 订阅、同步与批量操作

| 流程 | 主要转换与约束 | 写入入口 |
| --- | --- | --- |
| 订阅与分类菜单 | 打开菜单 → 选择新增、编辑、策略、重命名或删除目标 → 提交 / 取消。多个目标 ID 分别控制弹窗 | [FeedList](../src/features/feeds/components/FeedList.tsx)、[feedCategoryLifecycleService](../src/server/domains/feeds/services/feedCategoryLifecycleService.ts) |
| 订阅表单 | URL 修改 → validating → verified / failed → 提交。需验证时，验证通过的 URL 必须与当前值一致。新增后另行刷新并等待文章 | [useFeedDialogForm](../src/features/feeds/hooks/useFeedDialogForm.ts)、[appStore](../src/store/appStore.ts) 的 `syncFeedInBackground` |
| AI 解读表单 | 新建或加载配置 → 编辑来源和周期 → 校验 → 提交 / 字段错误。分类选中状态由子项推导 | [useAiDigestDialogForm](../src/features/feeds/hooks/useAiDigestDialogForm.ts)、[来源树](../src/features/feeds/utils/aiDigestSourceTree.utils.ts) |
| RSS 刷新 | 定时或手动 → 运行与明细排队 → 抓取 / 重试 → 汇总。仍有未完成项时不提前报失败，空目标规则见[不变量](./invariants.md) | [rssScheduler](../src/worker/rssScheduler.ts)、[Worker](../src/worker/index.ts)、[feedRefreshRunService](../src/server/domains/feeds/services/feedRefreshRunService.ts) |
| 订阅图标 | 缓存命中 / 未命中 → 发现 → ready / failed。失败后按 nextRetryAt 再试 | [feedFaviconService](../src/server/domains/feeds/services/feedFaviconService.ts) |
| AI 解读生成 | 手动或到期 → queued → running → succeeded / failed / skipped_no_updates。列表轮询把无更新当作正常结束 | [aiDigestTick](../src/worker/aiDigestTick.ts)、[aiDigestGenerate](../src/worker/aiDigestGenerate.ts)、[ArticleList](../src/features/articles/components/ArticleList.tsx) |
| Fever 账号与同步 | 创建、编辑、启停、删除。手动或按上次尝试时间调度 → 同步来源、文章和标志 → 更新同步状态 / 出错 | [账号面板](../src/features/settings/panels/FeverAccountSettingsPanel.tsx)、[feverAutoSync](../src/worker/feverAutoSync.ts)、[feverSync](../src/worker/feverSync.ts) |
| 全部已读 | 本地写入与远端逐项任务分开。远端 queued → running → succeeded / failed。仅失败项可重试，attempt 递增隔离旧消息 | [feverBatchReadService](../src/server/domains/fever/services/feverBatchReadService.ts)、[feverBatchReadRepo](../src/server/domains/fever/repositories/feverBatchReadRepo.ts) |
| 批量进度 | 受理 / 发现 → 轮询 → 展示结果 → 关闭或重试。查询失败延后再查，切用户重置，进度变动刷新快照 | [batchReadStore](../src/features/articles/batchReadStore.ts)、[BatchReadProgress](../src/features/articles/components/BatchReadProgress.tsx) |

## 设置、身份与运行环境

| 流程 | 主要转换与约束 | 写入入口 |
| --- | --- | --- |
| 登录与会话 | 匿名 → 提交 → 登录成功 / 拒绝 → 退出或过期。API 未授权默认跳登录，部分调用自行处理 | [LoginPage](../src/features/auth/components/LoginPage.tsx)、[session](../src/server/domains/auth/services/session.ts)、[apiClient](../src/lib/api/apiClient.ts) |
| 登录限流 | 预留来源、账号和并发名额 → 成功 / 失败 / 中性释放。冷却和过期按时间判断 | [loginThrottle](../src/server/domains/auth/services/loginThrottle.ts) |
| 用户管理 | 新建、修改资料或密码、启停、确认删除。面板操作与服务端授权分开，用户状态为 active / disabled | [SecuritySettingsPanel](../src/features/settings/panels/SecuritySettingsPanel.tsx)、[userLifecycleService](../src/server/domains/auth/services/userLifecycleService.ts) |
| 设置与密钥 | 用户缓存 → 远端恢复 → 草稿 → 串行保存。代次隔离不同编辑会话，版本隔离同一会话内的新编辑。密钥区分保留、替换、清除 | [settingsStore](../src/store/settingsStore.ts)、[设置接口](../src/app/api/settings/route.ts) |
| 自动保存与关闭 | idle → 防抖、saving → saved / invalid / error。字段错误先修改，网络失败可重试，响应丢失时结果未知。保存中或有错误时关闭需确认 | [useSettingsAutosave](../src/features/settings/hooks/useSettingsAutosave.ts)、[SettingsCenterDrawer](../src/features/settings/components/SettingsCenterDrawer.tsx) |
| 外观 | 亮色 / 暗色 / 跟随系统。仅跟随系统时订阅偏好变化 | [useTheme](../src/hooks/useTheme.ts) |
| OPML | 选择文件 → 导入 → 结果汇总 / 失败。导出有独立的进行中标志 | [OpmlTransferSection](../src/features/settings/panels/OpmlTransferSection.tsx)、[opmlService](../src/server/domains/settings/services/opmlService.ts) |
| 日志 | 关键词输入 → 防抖、分页加载 → 展开 / 错误。清空需确认，后台另有定期清理 | [LogsSettingsPanel](../src/features/settings/panels/LogsSettingsPanel.tsx)、[systemLogCleanup](../src/worker/systemLogCleanup.ts) |
| 操作反馈 | 即时操作直接报告结果，延迟操作按动作和跟踪键去重，只接受一次终态。提示入栈 → 合并 / 淘汰 / 到期 / 手动关闭 | [userOperationNotifier](../src/features/notifications/userOperationNotifier.ts)、[toastStore](../src/features/toast/toastStore.ts) |
| 队列 | 未启动 → 共享启动请求 → 可用 / 失败后允许重试。投递可能被去重，重试与单例键由任务契约决定 | [boss](../src/server/infra/queue/boss.ts)、[contracts](../src/server/infra/queue/contracts.ts) |
| Worker 健康与退出 | 心跳 missing / ok / stale。退出时停止心跳与采样 → 排空任务 → 关闭连接池。重复信号共用退出请求，超时强制退出 | [health](../src/server/infra/health/health.ts)、[lifecycle](../src/worker/lifecycle.ts) |

## 修改后如何验证

从表中入口找调用方和同名测试。改动异步流程时，至少检查成功、失败、重试和晚到响应。切换文章要覆盖 A → B → A，切换账号要检查缓存和未完成请求。涉及持久化状态时，核对数据库约束、Worker 写入、API 返回值与界面终态是否一致。

例如只验证摘要、翻译和流关闭行为，可在仓库根目录运行以下命令。

```sh
pnpm test:unit useStreamingAiSummary useImmersiveTranslation ai-translate/stream ai-summary/stream eventStream
```

数据库集成测试使用独立 PostgreSQL，迁移和完整检查步骤见[开发指南](./development.md)。
