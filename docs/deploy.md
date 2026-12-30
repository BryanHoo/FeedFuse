# 部署指南

这份文档面向想直接运行 FeedFuse 的用户，默认使用预构建镜像和 `docker compose` 完成部署。

如果你是要本地改代码或调试实现，请改看 [开发指南](./development.md)。

当前版本支持 `linux/amd64` 与 `linux/arm64`。发布页提供 `compose.yaml`、`default.env.example` 和 `feedfuse-deploy-0.8.0.tar.gz`，压缩包内的环境变量示例文件名为 `.env.example`。见 [`v0.8.0` 发布页](https://github.com/BryanHoo/FeedFuse/releases/tag/v0.8.0)。

## 推荐方式

推荐使用仓库 `deploy/` 目录对应的发布文件：

- `deploy/compose.yaml`
- `deploy/.env.example`

这样可以直接使用已经构建好的镜像，不需要先拉取完整源码仓库。

## 环境要求

- 已安装 Docker
- 已安装 Docker Compose，命令为 `docker compose`

以下命令均在保存 `compose.yaml` 和 `.env` 的安装目录执行。

## 1. 准备安装目录并下载发布文件

```bash
mkdir -p feedfuse
cd feedfuse
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/BryanHoo/FeedFuse/main/deploy/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/BryanHoo/FeedFuse/main/deploy/.env.example
```

## 2. 编辑 `.env`

至少需要修改这三个值：

- `IMAGE_PROXY_SECRET`：改成你自己的随机密钥
- `AUTH_INITIAL_PASSWORD`：改成初始用户首次登录密码
- `POSTGRES_PASSWORD`：改成你自己的数据库密码

可分别执行 `openssl rand -hex 32` 生成随机值。Compose 会把数据库密码拼入连接 URL，使用十六进制随机值可避免 `@`、`/`、`#` 等字符影响 URL 解析。

默认情况下，`.env` 已包含本地自托管所需的基础配置：

- `POSTGRES_DB`
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `WEB_PORT`
- `IMAGE_PROXY_SECRET`
- `AUTH_INITIAL_PASSWORD`
- `AUTH_COOKIE_SECURE`
- `RSS_NETWORK_MODE`
- `RSS_ALLOWED_CIDRS`

`AUTH_COOKIE_SECURE=false` 适合默认的 HTTP 端口访问，包含局域网 IP 访问。如果你在前面接了 HTTPS 反向代理，并且用户通过 `https://` 访问 FeedFuse，建议改成 `AUTH_COOKIE_SECURE=true`。

登录保护按账号和来源分别计数：账号连续失败 5 次、来源失败 10 次后，从 1 秒开始递增冷却，每次失败翻倍，最长 15 分钟；15 分钟没有新尝试后回收计数。每个来源每分钟最多提交 30 次登录请求，成功登录也计入配额。成功登录仅清除该账号的失败计数。冷却和配额超限返回 HTTP 429 与 `Retry-After` 秒数，同时最多执行 2 个登录校验。登录请求体最多 8 KiB，用户名最多 128 个字符，密码原文与 NFKC 规范化后均最多 1024 个 UTF-8 字节，超限直接拒绝，不截断。

默认 `AUTH_TRUST_PROXY=false`，忽略客户端提供的 IP 请求头。由于应用的 Request 接口不提供 socket 地址，所有来源共用一个来源配额。要按真实 IP 区分来源，只能在 **Web 仅接受可信反向代理访问**、且代理 **覆盖** `X-Real-IP` 的部署中启用 `AUTH_TRUST_PROXY=true`。例如 Nginx 的登录代理配置应包含 `proxy_set_header X-Real-IP $remote_addr;`，并通过监听地址或防火墙阻止用户直连 Web；不要透传用户提供的 `X-Real-IP`。无效或缺失 IP 仍共用来源配额，`X-Forwarded-For` 不参与来源识别。修改 `.env` 后重建 Web 容器；源码 Compose 需在 `web.environment` 中传入该变量。

限流状态保存在单个 Web 进程内，最多跟踪 10000 条账号与来源记录，容量耗尽时拒绝新记录，保留现有冷却状态；进程重启会清空计数。部署多个 Web 进程或副本时，应在入口增加共享限流，才能跨进程合并配额。密码计算使用异步 scrypt，兼容已有密码哈希。策略参考 [OWASP 登录节流](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#login-throttling) 与 [Node.js 事件循环指南](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop)。

RSS 网络访问默认使用 `RSS_NETWORK_MODE=public`，仅允许公网地址。常见模式：

- `public`：默认，仅允许公网地址
- `fake-ip`：额外允许 `198.18.0.0/15`
- `lan`：额外允许常见 RFC1918 局域网地址
- `custom`：只额外允许 `RSS_ALLOWED_CIDRS` 里的网段

只有在你明确需要兼容 fake-ip 或内网 RSS 时才调整这些值。例如：

- `RSS_NETWORK_MODE=fake-ip`
- `RSS_NETWORK_MODE=custom`
- `RSS_ALLOWED_CIDRS=192.168.0.0/16,10.0.0.0/8`

`localhost`、`127.0.0.1`、`::1` 和 `host.docker.internal` 没有默认豁免，域名与直接填写的 IP 都按实际目标地址校验。确需访问本机 RSS 时，由部署管理员设置 `RSS_NETWORK_MODE=custom` 和 `RSS_ALLOWED_CIDRS=127.0.0.1/32,::1/128`；访问 Docker 宿主机时，将其在容器内实际解析到的 IP 以 `/32`（IPv4）或 `/128`（IPv6）加入白名单。`lan` 仅额外允许 RFC1918 网段，不额外允许回环地址。

这些环境变量是部署级策略，适用于所有账号的 RSS、正文与媒体请求；多账号部署应仅配置必要的目标地址。每次新建 HTTP 连接都会校验此次 DNS 解析返回的全部候选 IP，并直接使用已校验结果连接；重定向的每一跳也会执行校验。

## 3. 拉取镜像并启动服务

```bash
docker compose pull
docker compose up -d
```

启动后访问：

```text
http://<服务器地址>:9559
```

在服务器本机访问时，使用 `http://127.0.0.1:9559`。若修改了 `WEB_PORT`，同步替换访问端口。

`docker compose` 会同时启动：

- `db`：PostgreSQL
- `web`：FeedFuse Web 应用
- `worker`：后台任务进程，负责 RSS 刷新、Fever 同步、全文抓取、摘要、翻译和 `AI解读`

`web` 和 `worker` 都会在启动前执行数据库迁移；迁移脚本通过数据库锁串行执行，并跳过已经应用的迁移。

数据库端口默认不发布到宿主机，`web` 和 `worker` 通过 Compose 内部网络连接 `db:5432`。需要维护数据库时可使用 `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`。

检查启动结果：

```bash
docker compose ps
docker compose logs --tail=100 web worker
curl -fsS http://127.0.0.1:9559/api/health
```

最后一条命令在服务器上执行，端口应与 `WEB_PORT` 一致。`/api/health` 会检查数据库连接与 Worker 心跳，只有数据库可用且至少一个 Worker 心跳有效时才返回 HTTP 200，否则返回 503。Worker 完成初始化前可能短暂返回 503；健康检查通过后，还需要确认能够登录、添加订阅并完成刷新。

## 4. 首次使用

1. 使用用户名 `admin` 和 `.env` 里的 `AUTH_INITIAL_PASSWORD` 登录
2. 打开 `设置中心` -> `账号与安全`，修改当前账号用户名或密码
3. 添加自己的 RSS 源，或通过 OPML 导入订阅
4. 按需整理分类
5. 如果需要 AI 能力，再到 `设置中心` -> `AI` 补充配置
6. 开始阅读，并按需要生成摘要、翻译或 `AI解读`

初始用户首次登录成功后，密码哈希会写入数据库。此后修改 `AUTH_INITIAL_PASSWORD` 不会重置已有账号密码，请在应用内修改密码。

## 5. 账号与权限

FeedFuse 支持单实例多用户使用。所有用户的 RSS 源、分类、文章状态、Fever 服务、AI 配置和阅读设置默认隔离。

初始用户是系统创建的第一个用户，首次用户名为 `admin`。这个账号可以改名，但仍保留初始用户权限。

角色说明：

- `管理员`：可以新增用户，编辑、启用或禁用非初始用户
- `成员`：只能管理自己的订阅、设置和账号资料
- `初始用户`：拥有管理员能力，并且可以删除其他用户

删除用户会同步删除该用户拥有的订阅、分类、Fever 服务和任务数据，且无法恢复。

更完整的日常使用说明见 [使用指南](./user-guide.md)。

## 6. 配置 AI

AI 为可选功能，由每个用户在 `设置中心 -> AI` 中配置，操作步骤见 [使用指南：配置 AI](./user-guide.md#8-配置-ai)。无需把模型密钥写入部署 `.env`。

## 7. 升级

升级前先备份数据库，并保留当前的 `.env`、`compose.yaml` 和两个镜像的版本记录：

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "feedfuse-$(date +%Y%m%d-%H%M%S).sql"
```

确认命令成功退出、备份文件非空后，先更新部署配置。

从 `0.4.2` 或更早版本升级时，先检查本地 `compose.yaml`：自 `0.4.3` 起默认不发布 PostgreSQL 端口，应移除 `db` 服务的 `ports` 配置。`docker compose pull` 只更新镜像，不会修改这个文件；如有自定义配置，按新版 [compose.yaml](../deploy/compose.yaml) 合并修改，并保留现有 `.env` 和数据库卷。

如需从宿主机连接数据库，应另行配置仅绑定 `127.0.0.1` 的端口；本地源码开发可使用 [开发指南](./development.md#2-准备-postgresql) 中的覆盖文件。

从 `0.4.4` 或更早版本升级时，还需合并自 `0.5.0` 起的以下配置：

- Worker 的 `healthcheck`：运行 `src/worker/healthcheck.ts`，检查本容器实例的数据库心跳。
- Worker 的 `stop_grace_period: 75s`：为在途任务和连接清理预留退出时间。
- Web 的 `AUTH_TRUST_PROXY: ${AUTH_TRUST_PROXY:-false}` 环境变量映射：默认保持 `false`；只有满足前述可信代理条件时才在 `.env` 中启用。

`0.5.0` 新增的 `0038_worker_heartbeats.sql` 与 `0039_fever_batch_read.sql` 迁移分别保存 Worker 心跳和 Fever 批量已读任务；Compose 启动时自动执行。请同时升级 Web 与 Worker，避免新健康接口因旧 Worker 不上报心跳而持续返回 503。

从 `0.5.0` 升级到 `0.6.0` 没有新增数据库迁移或环境变量，保留现有配置即可。新增的 `无图片模式` 默认关闭，由各用户在 `设置中心 -> 通用` 中按需开启，详见 [正文图片与按需加载](./user-guide.md#11-正文图片与按需加载)。

从 `0.6.0` 升级到 `0.6.1` 没有新增数据库迁移、依赖或环境变量。Web 与 Worker 同时升级到 `0.6.1`，保留现有配置；升级后点击 `有新文章` 加载成功会将文章列表回到顶部，当前选中文章仍保留。

从 `0.6.1` 或更早版本升级到 `0.6.2` 时，迁移 `0040_article_search_body.sql` 会锁定并重写 `articles` 表，为历史文章生成搜索正文。大库请提前备份、预留重写表和索引所需的磁盘空间，并安排维护窗口。Compose 启动新版 Web 和 Worker 时会自动执行迁移，迁移完成后再启动应用进程。

从 `0.6.2` 升级到 `0.7.0` 无需新增数据库迁移或环境变量。原有「无图片模式」设置会沿用到「隐藏正文媒体」，「隐藏中栏图片预览」默认关闭。升级后请刷新已打开的阅读器页面再修改设置。

从 `0.7.0` 或更早版本升级到 `0.8.0` 前，请备份数据库，预留磁盘并安排维护窗口。Compose 启动时会自动执行 [0041 搜索索引迁移](../src/server/infra/db/migrations/0041_article_search_trgm.sql)。迁移会安装 `pg_trgm` 并在事务中创建 GIN 索引，建索引期间会阻塞 `articles` 写入。后续写入也需要维护索引，开销取决于正文长度和更新频率，见[读写基准](./invariants.md#性能与代价)。

如果缺少扩展包或安装扩展的权限，迁移会跳过索引，搜索仍可用。执行 `SELECT to_regclass('articles_search_trgm_idx')` 可检查结果。返回空值时，即使后来启用扩展，迁移记录也会阻止启动脚本自动重跑。请在维护窗口使用有权限的账号对目标库单独执行上述 SQL 文件并再次检查。

自建客户端调用 `POST /api/articles/mark-all-read` 时，全局已读需发送 `{}`，单源已读需发送如 `{"feedId":"123"}` 的 JSON。空请求体、损坏的 JSON 或未知字段会返回 400。内置客户端已使用上述格式。

如果需要固定版本，把 `compose.yaml` 中两个镜像同时改为同一个已发布版本：

- `ghcr.io/bryanhoo/feedfuse-web:0.8.0`
- `ghcr.io/bryanhoo/feedfuse-worker:0.8.0`

默认的 `latest` 通道会跟随正式版本更新。固定版本时两个镜像都使用 `0.8.0` 标签。回退镜像时，已应用的迁移仍保留在数据库中，请同时评估是否需要恢复数据库备份。

完成配置修改后，拉取镜像并重建服务：

```bash
docker compose pull
docker compose up -d
```

升级后执行 `docker compose ps`，检查 `db`、`web`、`worker` 状态和日志，并请求 `/api/health` 确认返回 HTTP 200。再确认能够登录、刷新订阅、加载新文章、翻页、搜索历史文章正文及保存设置。使用 Fever 时检查批量已读进度和失败项重试。

升级到 `0.6.0` 后，再检查正文图片自动加载、无图片模式逐张加载，以及失败重试的状态反馈。

从旧版本升级到多用户版本后，原有单用户数据会归属到初始用户。升级完成后先使用原 `admin` 登录，再到 `设置中心` -> `账号与安全` 检查账号资料。

## Nginx 反向代理与流式输出

摘要和翻译通过 SSE 持续发送事件。使用 Nginx 时，在现有 `server` 中为这两个接口添加以下配置；`proxy_pass` 地址按实际 Web 服务位置调整，容器内代理应使用对应服务名和端口。

```nginx
location ~ ^/api/articles/[0-9]+/ai-(summary|translate)/stream$ {
    proxy_pass http://127.0.0.1:9559;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Connection "";
    # 每个增量立即转发，避免摘要或翻译积累到响应结束后才显示。
    proxy_buffering off;
    proxy_cache off;
    gzip off;
    # 等待上游数据的超时需大于流的 15 秒心跳间隔。
    proxy_read_timeout 60s;
}
```

接口同时返回 `X-Accel-Buffering: no`。不要通过 `proxy_ignore_headers` 忽略该响应头；缓冲行为与响应头的关系见 [Nginx 官方说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)。修改配置后先执行 `nginx -t`，再重载 Nginx。

Worker 启动时及每小时会按用户清理流事件：成功或失败超过 7 天的会话，每次最多删除 5000 条摘要中间事件和 5000 条翻译中间事件。终态事件、会话结果和翻译段落保留，因此历史结果仍可读取，旧连接重连时仍能收到完成或失败状态。

## 常见问题与维护

| 现象 | 检查项 |
| --- | --- |
| 无法打开页面 | 用 `docker compose ps` 检查状态，再检查 `WEB_PORT`、防火墙和反向代理 |
| HTTP 登录后仍返回登录页 | 检查 `AUTH_COOKIE_SECURE=false`，修改 `.env` 后执行 `docker compose up -d` |
| 提示数据库尚未就绪 | 查看 `docker compose logs --tail=100 db web worker`，核对数据库账号和密码 |
| 修改数据库密码后连接失败 | 已初始化的数据卷不会随 `POSTGRES_PASSWORD` 自动改密，需要同步修改数据库中的实际密码 |
| RSS 或 AI 任务一直等待 | 检查 Worker 日志、网络连通性以及当前用户的 AI 配置 |
| `/api/health` 返回 503 或容器显示 `unhealthy` | 查看响应中的 `data.checks`，核对数据库连接、迁移和 Worker 心跳；只运行 Web 不满足健康条件 |
| Fever 批量已读出现失败项 | 在右下角查看失败原因，检查远端账号、网络与 Worker 状态，任务结束后点击 `重试失败项` |
| fake-ip 或内网 RSS 抓取失败 | 检查前述 `RSS_NETWORK_MODE` 与 `RSS_ALLOWED_CIDRS`，并确认容器能访问目标地址 |
| 提示源站返回安全验证页面 | 系统已尝试符合条件的 `www` / 裸域变体；仍受阻时稍后重试或使用源站提供的其他订阅地址，调整 `RSS_NETWORK_MODE` 无法解除源站验证 |
| 正文图片持续显示加载失败 | 查看 `docker compose logs --tail=100 web` 中的 `[media.image.fetch_failed]`，结合 `phase`、`code`、`timedOut`、`durationMs` 和 `connectionAttempts` 判断连接、下载或超时问题；核对容器网络、源站状态与 RSS 网络访问配置 |

图片失败日志中的 `source` 不包含源地址的查询参数，便于避免将签名或访问令牌写入日志。图片代理沿用部署级 RSS 网络访问策略；正文的自动重试不会绕过该策略。

`docker compose stop` 可停止服务；`docker compose down` 会移除容器和网络，但保留数据库卷。`docker compose down -v` 会删除数据库卷及其中的数据，不要用于普通升级。

`GET /api/health` 会实际查询数据库并检查 Worker 心跳；仅数据库可用且至少一个 Worker 的心跳未过期时返回 HTTP 200，否则返回 503。响应中的 `data.checks.database` 和 `data.checks.worker` 可区分数据库故障、心跳缺失（`missing`）、过期（`stale`）及探测失败（`unavailable`）；数据库无法探测时 Worker 状态为 `unknown`。该接口无需登录，不返回数据库连接信息。

Worker 在队列与定时任务注册完成后发布心跳，空闲时也每 15 秒更新一次；超过 60 秒未更新即判为失活，正常退出会删除本实例心跳。Web 的健康状态反映整体服务就绪情况，Worker 容器的健康检查只检查自己的实例，不会被其他 Worker 的心跳掩盖。`docker compose ps` 中的 `unhealthy` 表示探测失败；Docker 的 `restart: unless-stopped` 只在进程退出时重启，不会仅因 `unhealthy` 自动重启容器。

升级时需应用新增的 `0038_worker_heartbeats.sql` 迁移（Compose 启动命令自动执行），并同步两份 Compose 中的 Worker `healthcheck` 配置。源码开发时需要同时运行 Web 与 Worker，单独启动 Web 会因缺少心跳返回 503。

Worker 收到停止信号后，会停止队列采样，等待在途采样，再由 pg-boss 停止拉取并等待任务结束，最后关闭业务数据库连接池。pg-boss 的任务等待预算为 60 秒，进程总退出上限为 70 秒，两份 Compose 配置均设置 `stop_grace_period: 75s`。超过总预算仍未结束的任务会被强制中断，退出状态为非零；排查时查看 Worker 的 `[worker.shutdown.timeout]` 日志。

更新已有部署时，需将本地 `compose.yaml` 的 Worker 停止宽限期同步为 `75s`；仅拉取新镜像不会更新 Compose 文件。使用 `docker compose stop/down --timeout` 时，也应预留至少 75 秒。[Docker 官方文档](https://docs.docker.com/reference/compose-file/services/#stop_grace_period)说明，未配置停止宽限期时，默认只等待 10 秒便发送 SIGKILL。

从源码构建镜像见 [开发指南](./development.md#从源码构建-docker-版本)。
