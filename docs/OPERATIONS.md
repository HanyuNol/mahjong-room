# 运维手册：大众麻将

> 部署、升级、备份恢复、回滚、排障的操作指南。运维方式变化时更新。

## 1. 部署

**当前状态**：P1 本地单机（FR-01~FR-06）、在线好友房间（FR-07）与断线重连/令牌/窗口/清理/解散（FR-08）已可运行并通过自动化验证（待用户验收与真实双设备人工确认）；P2 的 FR-09 本地存档与续局、FR-10 困难人机 AI、FR-11 本地单机对局回放、FR-12 PWA 离线与体验完善、P3 的 FR-13 规则变体（起和门槛 0/4/8 与抢杠和开关）、FR-14 账号/云端战绩/好友房历史/大厅 10 分钟自动解散（可选用户名+密码、SQLite、`node:sqlite`、隐私最小化、不做公开匹配）、FR-15 对局体验重做（`localStorage` 重连记录、5 分钟重连/清理窗口、对局中令牌不过期、在线真人出牌 20 秒倒计时自动打出摸到的牌、去顶栏悬浮退出菜单与桌面/手机横屏牌桌重做）与 FR-16 人机节奏/桌面公开牌放大/对局内手牌助手（人机每次行动随机延迟 1–10 秒、桌面牌河/副露/花牌放大、可胡/听牌/推荐出牌/花牌计数与 82 番番型表）已实现并通过自动化验证（待用户验收与真实浏览器/设备/Railway 实机人工确认）；正式线上部署（多实例/HTTPS 终止等）仍待后续落地。部署边界先固定如下：

- **运行环境**：Node.js 22.12+、pnpm 10+；浏览器客户端。FR-14 使用 Node 内置 `node:sqlite`（Node 22 下可能输出实验性/弃用提示，不影响运行；若运行环境不支持将启动失败并报明确中文错误）。
- **Web**：`apps/web` 构建为静态资源，可由任意静态托管服务提供，或由 `apps/server` 同源托管。
- **Server**：`apps/server` 单实例 Node 进程，使用 Colyseus 0.18；活跃在线房间、房间内存历史（每房最多 100 局）、重连令牌与响应计时驻留内存；FR-14 账号、会话与在线云端战绩落本地 SQLite 文件（`data/mahjong.sqlite`，默认不提交）；不需要 Redis、ORM 或外部数据库服务。`ACCOUNTS_ENABLED=false`（配合构建期 `VITE_ACCOUNTS_ENABLED=false`）即精简联机版：不打开 SQLite、不注册 `/api` 账号/战绩路由、隐藏账号/云端战绩 UI，只保留本地单机 + 好友房联机/重连/本房内存历史/规则变体。
- **环境变量（当前实现，见仓库根 `.env.example`）**：`PORT`（默认 2567）、`WEB_ORIGIN`（CORS 允许源，逗号分隔，默认开发 `http://127.0.0.1:5173,http://localhost:5173`；显式来源支持账号 Cookie 凭证；`*` 可用但不带凭证，账号跨源携带 Cookie 必须显式白名单或同源）、`RESPONSE_TIMEOUT_MS`（在线响应超时，默认 15000）、`TURN_TIMEOUT_MS`（在线真人出牌回合倒计时，默认 20000，正整数毫秒；到期自动打出一张牌）、`RECONNECT_WINDOW_MS`（断线重连窗口，默认 300000，正整数毫秒；大厅/结算超时释放座位，对局中令牌不过期）、`ROOM_CLEANUP_MS`（无任何在线真人时的房间清理计时，默认 300000，正整数毫秒）、`LOBBY_AUTO_DISSOLVE_MS`（大厅未开局自动解散，默认 600000，正整数毫秒）、`BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（在线人机行动随机延迟区间，默认 1000/10000，非负整数毫秒，含端点；非法或 min>max 回退默认；`NODE_ENV=test` 默认 0）、`MAHJONG_DB_PATH`（SQLite 路径，默认仓库根 `data/mahjong.sqlite`，测试默认 `:memory:`；也可用 server 配置 `dbPath`）、`SESSION_TTL_MS`（账号会话有效期，默认 30 天）、`COOKIE_SECURE`（`true` 时强制会话 Cookie `Secure`，HTTPS 生产应开启）、`ACCOUNTS_ENABLED`（默认 `true`；`false` 关闭账号/云端战绩与数据库）、`WEB_DIST`（覆盖 Web 构建目录，默认 `apps/web/dist`）；Web 构建期可用 `VITE_SERVER_URL` 指定在线服务器地址（开发默认 `http://127.0.0.1:2567`，生产默认同源 `window.location.origin`），`VITE_ACCOUNTS_ENABLED=false` 隐藏账号/云端战绩入口，`VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS` 覆盖本地单机人机延迟（默认 1000/10000，`MODE=test` 为 0）。非法/缺省毫秒值回退默认值；仓库只放 `.env.example` 或环境变量说明。
- **健康检查**：`GET /health` 返回 `{ "status": "ok", "version": "0.1.0" }`，其中 `version` 读取根目录 `VERSION` 文件。

本地开发：`pnpm install` 后运行 `pnpm dev` 启动 Web（`http://127.0.0.1:5173`）与 Server（`http://127.0.0.1:2567/health`）；本地单机模式不需要 Server；联机入口开发期默认连接 `http://127.0.0.1:2567`（可用 `VITE_SERVER_URL` 覆盖）。`pnpm check` 执行格式、ESLint、类型检查与 Vitest（含在线控制器单测与真实 Colyseus 网络集成测试）；`pnpm test:e2e` 通过 Playwright `webServer` 同时启动 server（2567）、web 开发服务（5173）与 web 生产预览（`pnpm --filter @mahjong/web run build && pnpm --filter @mahjong/web run preview`，4173；供 PWA 离线用例），运行本地 4 视口整局、在线双上下文、规则变体（本地/双浏览器联机）与生产预览 PWA 离线/体验用例；`pnpm build` 构建 Web，产物包含 `dist/index.html`、`dist/assets/index-*.js`/`index-*.css`、自动打包的 `dist/assets/bot.worker-*.js`、`dist/tiles/*.png`（42 张牌面）、`dist/manifest.webmanifest`、`dist/sw.js`（构建时注入带 hash 的脚本/样式/Worker 预缓存列表）与 `dist/icons/icon-192.png`/`icon-512.png`。

同源生产模式：`pnpm build` 后运行 `pnpm --filter @mahjong/server run start`，server 会在默认 `apps/web/dist` 存在时同源托管 Web（SPA fallback 支持 `/?room=CODE`，`/tiles` 静态，`/health`、`/api` 与 Colyseus matchmaking/WebSocket 优先），单端口 `http://127.0.0.1:2567` 即可访问；用 `PORT` 改端口、`WEB_ORIGIN` 配跨源白名单。FR-14 账号 Cookie（`mahjong_session`，`HttpOnly; SameSite=Lax; Path=/`）要求浏览器与服务器同站：推荐同源部署，或在同一站点的反向代理下连接；独立静态托管跨站部署时 Cookie 不会被发送（账号无法登录/保持，但访客模式与在线房间仍可用）；HTTPS 生产设置 `COOKIE_SECURE=true`（或位于 TLS 反向代理后保留 `X-Forwarded-Proto: https`）。独立静态托管时需同时提供 `dist/tiles`、`dist/icons`、`dist/manifest.webmanifest`、`dist/sw.js` 与 Worker chunk，并用 `VITE_SERVER_URL` 在构建时指向 server 地址，且把该 Web 源加入 `WEB_ORIGIN`；PWA 安装/Service Worker 需要 HTTPS（localhost/127.0.0.1 为例外安全上下文）并从站点根路径提供 `/sw.js`/`/manifest.webmanifest`/`/icons/*`，建议对 `sw.js` 不做长缓存；Service Worker 仅生产构建注册，开发模式不注册。SQLite 数据文件默认为相对仓库根 `data/mahjong.sqlite`（启动时自动创建 `data/` 及父目录）；也可设 `MAHJONG_DB_PATH` 到持久化磁盘路径；部署需确保进程对数据目录可读写，限制文件权限为仅服务账号可读写（如 POSIX `700` 目录/`600` 文件），并纳入常规备份。

免费平台精简部署：仓库提供 `Dockerfile`、`render.yaml` 与 `railway.json`。Render 可在控制台 New → Blueprint 选择本仓库（自动读取 `render.yaml`，`plan: free`，无需信用卡）；Railway 可直接 New Project → Deploy from GitHub repo（自动识别 Dockerfile，无需挂载磁盘，免费计划有每月 $5 额度、无流量约 5–10 分钟休眠、WebSocket 连接会保持唤醒）。精简模式建议设 `ACCOUNTS_ENABLED=false` 并在构建期 `VITE_ACCOUNTS_ENABLED=false`（Dockerfile 默认已关闭）；无需设置 `MAHJONG_DB_PATH`，服务不打开数据库。注意：GitHub Pages 只能托管静态文件，不能运行 Colyseus WebSocket 服务；好友联机必须部署到支持 WebSocket 的 Node 服务（Render/Railway/VPS 等）。免费层休眠/重启后活跃房间与内存历史会丢失，首次打开可能需等待冷启动。

## 2. 升级

- 代码与文档同仓库演进，升级前确认 `docs/PRD.md`、相关规格与 ADR 已反映变更。
- 使用根 `VERSION` 作为版本唯一来源；正式发布按 `sdd-release-version` 切分 `CHANGELOG.md` 并打 `vX.Y.Z` tag。
- FR-14 起升级/重启单实例进程：活跃在线房间与房间内存历史会丢失（原有边界），但 SQLite 中账号、会话与在线云端战绩保留；启动时自动在事务内执行未应用的 `schema_migrations` 迁移（当前 v1）；迁移失败进程启动失败并输出明确中文错误，修复前不要带损坏数据库运行。升级前建议停写并备份数据库文件（含 WAL/SHM，或使用 SQLite 在线备份/`.backup`）；升级/迁移后如需回滚到不支持迁移的新旧表结构版本，应同时恢复升级前备份（SQLite 不自动降级）。
- 若未来改动动作日志/房间快照格式，需在规格与文档中提供版本字段和兼容/迁移说明。

## 3. 数据备份与恢复

- **服务端 SQLite（FR-14）**：账号、会话与在线云端战绩持久化在 `MAHJONG_DB_PATH`（默认 `data/mahjong.sqlite`；WAL 模式会伴随 `-wal`/`-shm` 文件）。`data/` 与 `*.sqlite*` 已 gitignore，不应提交。建议每日或按需停机备份数据库文件及其 `-wal`/`-shm`（或用 `sqlite3 data/mahjong.sqlite ".backup 'backup.sqlite'"`）；备份文件包含登录名、密码哈希、会话哈希与公开战绩摘要，需按敏感数据限制访问权限并加密存储。恢复时停止 server、用备份替换数据库文件（清理旧 `-wal`/`-shm`），再启动并检查 `/health` 与账号登录。删除账号/清空战绩会级联删除数据库记录，备份中仍可能保留历史快照，需按隐私政策管理备份保留周期。
- **账号与隐私操作**：用户可在“账号设置”删除账号（密码确认，事务删除账号/会话/云端战绩）或清空云端战绩；忘记密码无法找回（无邮箱/手机），只能由用户保留登录状态修改密码或删除后重新注册；服务端日志不输出密码、令牌、Cookie 原文或登录用户名。
- **浏览器本地**：`localStorage` 保存本地房间昵称（`mahjong.local.nickname`）、已结束对局摘要（`mahjong.local.matchRecords`，最多 50 条，只含公开结算信息与 FR-13 可选规则快照 `ruleConfig`；旧记录缺省按标准国标展示）、FR-12 音效开关（`mahjong.settings.sound`，`"on"`/`"off"`，默认开启）与首次欢迎提示关闭标记（`mahjong.onboarding.dismissed`，`"1"` 表示已关闭）；在线重连令牌（FR-15 起）保存在 `localStorage` 键 `mahjong.online.resume`（读取时兼容迁移旧 `sessionStorage` 记录），关闭标签页/重开链接可恢复原座位，主动离开/解散/过期/返回单机时清除两处；不跨设备同步，隐私模式或清理站点数据会丢失。FR-09 起本地单机存档写入 IndexedDB 数据库 `mahjong-local` / 仓库 `saves` / 键 `current`（`saveVersion: 1`，含完整本地房间与进行中牌局状态、`decisionCounter`、`recordedRounds` 及可选 `replayDraft`；只存本机、仅用于本地恢复，不进快照/DOM/AI/网络；损坏或版本不识别会自动清理并回全新大厅）。FR-11 起本地单机回放写入独立 IndexedDB 数据库 `mahjong-replays` / 仓库 `replays`（`replayVersion: 1`，最多 50 条，含 `seed`/`dealerSeat`/`ruleConfig`/`actions`；仅本地单机采集/只读回放/用户主动导出 JSON，不含在线回放/云端/导入）。FR-12 Service Worker 在 Cache Storage 维护版本化缓存 `mahjong-shell-v1`（只含应用壳、42 张牌面与带 hash 构建资源，不含任何在线状态/令牌/API/matchmake）；新版本激活会清理旧 `mahjong-shell-*` 缓存。清除站点数据会丢失这些本地记录、存档、回放与离线缓存；本地记录/存档/回放不上传服务端，云端战绩也不下载到本地；多标签页共享 IndexedDB 时以最后写入为准，不做实时同步。账号 Cookie 仅保存在浏览器 Cookie 存储（`HttpOnly`，JS 不可读），退出/删除/过期后失效。

### 恢复演练

FR-14 持久化范围：上线后建议至少执行一次备份→停服→替换→启动→验证（`/health`、登录、`GET /api/records` 记录仍在）恢复演练，并记录时间与结果；当前自动化测试覆盖 `:memory:` 与临时文件数据库的迁移/重开持久化，不含生产备份工具演练。

## 4. 回滚

- 以 `git revert` 回退问题提交，不做已推送历史的强制重写；紧急情况从最近发布 tag 切 `hotfix/*` 分支修复并发布补丁版本（见 `docs/CONTRIBUTING.md` 与 `sdd-hotfix` 技能）。
- 服务端回滚 = 切回上一个已知良好构建并重启单实例进程；活跃房间会丢失，属已知边界；FR-14 数据库结构/迁移与代码需兼容，若新版本已应用不兼容迁移，回滚前先恢复对应升级前备份。
- 若发生动作日志/协议不兼容变更，先回滚代码并保留现场日志用于排查，不在线热修数据结构。

## 5. 排障

- **页面能开但进不了在线房间**：先查 `/health` 与 Server 日志；确认房间码未过期、房间仍有空座、客户端连接的是正确服务器地址。
- **提示 `RECONNECT_EXPIRED`**：房间已销毁/重启、令牌已轮换/失效或本地重连记录丢失；大厅/结算在重连窗口（`RECONNECT_WINDOW_MS`，默认 300 s）过期后释放座位；`playing` 阶段只要房间存活，超过窗口仍可凭令牌重连（房间无任何在线真人超过 `ROOM_CLEANUP_MS` 默认 300 s 销毁后令牌失效）。可返回联机入口重新加入，或由房主解散/重建房间。
- **服务器重启后所有房间消失**：P1 内存房间的预期行为，不是故障；查看日志确认进程重启原因。
- **联机入口创建/加入失败**：检查浏览器网络面板的 `/matchmake/...` 与 WebSocket 请求是否到达 2567；跨源开发时确认 `WEB_ORIGIN` 包含 Web 地址（默认已含 `http://127.0.0.1:5173`）；房间码区分 `I/O/0/1`（不会生成），无效/不存在/已关闭返回中文“房间不存在或已关闭”，满员或非大厅加入返回相应中文错误。
- **在线房间码无效/找不到房间**：房间码是 6 位大写字母数字并作为 Colyseus 自定义 `roomId` 在 presence `$mahjong_rooms` 注册；房间销毁后房间码释放；单实例进程内有效，服务器重启后所有房间码失效。
- **在线刷新/断线后无法回到原座位**：确认 URL 保留 `?room=CODE` 且浏览器 `localStorage` 的 `mahjong.online.resume` 未被清除（隐私模式/清理站点数据/换设备会丢失令牌）；FR-15 起关闭标签页或刷新后重开带房间码链接可自动恢复（旧 `sessionStorage` 记录会自动迁移）；页面内断线会显示“连接中断，正在重连…”并自动退避重试（总时长 300 s），刷新会显示“正在恢复房间连接…”。若提示“重连已过期”，通常是房间已被销毁（免费托管休眠/重启、全员离线超过 `ROOM_CLEANUP_MS`、房主解散）或大厅/结算窗口已过，返回联机入口重新加入；对局中离线座位可由出牌倒计时自动打出避免卡死，也可由房主“解散房间”结束。
- **房间一直没有自动关闭 / 想提前结束**：房主可在大厅、牌桌悬浮退出菜单或结算界面点“解散房间”→页面内二次确认；服务端校验 `NOT_HOST`/`ROOM_CLOSED` 并广播 `roomClosed`，随后销毁房间、释放房间码。全部真人离线时按 `ROOM_CLEANUP_MS`（默认 300 s）清理；大厅未开局仍按 `LOBBY_AUTO_DISSOLVE_MS`（默认 600 s）自动解散。牌桌菜单由右上角悬浮“退出/菜单”按钮打开，含本房对局、规则说明、音效、解散/离开。
- **在线单人不响应卡住**：出牌后响应窗口默认 15 s 自动过（`RESPONSE_TIMEOUT_MS` 可调，离线真人也计入并自动过），服务端会广播公开 `claimTimeout`；出牌阶段默认 20 s 倒计时（`TURN_TIMEOUT_MS` 可调，含离线真人），到期自动打出摸到的牌（无摸牌时打出一张合法手牌，不自动胡/杠）并重置下一回合；重连当前出牌者/响应者会获得完整倒计时。牌桌显示环形倒计时与秒数；若仍卡住，确认 server 进程/clock 与房主是否可解散房间，并收集房间码与动作序号日志排查。
- **对局卡在某人操作 / 真人离线**：FR-15 起不再无限等待：轮到离线真人出牌会在 `TURN_TIMEOUT_MS` 到期自动打出；响应窗口 15 s 自动过；离线玩家可在房间存活期间凭 `localStorage` 令牌随时重连（`playing` 阶段令牌不过期）；若房间因无人在线超过 5 分钟销毁，需房主重建房间。
- **本地昵称/对局记录未保留**：检查浏览器是否禁用 `localStorage`、处于隐私模式或清理过站点数据；存储不可用时运行时按降级处理，不会阻塞对局。记录只保存已结束对局摘要，不含未完成续局/回放。
- **本地刷新后回到全新大厅（未续局）**：确认浏览器 IndexedDB 可用（隐私模式、禁用站点存储或清理站点数据会丢失 `mahjong-local/saves/current`）、存档版本为 `1` 且结构/不变量校验通过；损坏/未知版本会被自动清理并降级为全新大厅。存档不可用/写入失败时游戏仍可正常进行，但刷新不恢复；存档写入是异步串行合并，页面在 IndexedDB 事务完成前立即刷新可能丢失最后一次尚未落盘的操作。
- **本地大厅“对局回放”为空或无法播放**：回放仅在本地单机完成一局结算后写入 `mahjong-replays/replays`，联机模式不产生本地回放；确认未清理站点数据/IndexedDB 可用，列表最多保留最近 50 条，清空会删除全部本地回放。若某条显示“回放损坏”，记录字段/动作序列校验未通过无法重建（可清空后重新完成一局）；`replayDraft` 随进行中存档保存，旧存档无草稿时当前局不补录、下一局恢复正常；导出为浏览器下载 JSON 文件，不自动上传。
- **页面牌面图片不显示**：确认静态托管完整提供 `dist/tiles/*.png`（42 张，请求路径 `/tiles/1m.png` 等；牌码映射 `m1 → 1m.png`、`z1 → z1.png`、`f1 → f1.png`），且站点根路径部署（未配置非根 `base`）。
- **规则变体设置不生效或找不到入口**：FR-13 的规则变体仅能在大厅由房主修改（本地模式本地玩家始终为房主；在线模式仅房主可操作，非房主显示只读 `rule-current-label`/`rule-readonly-label`），仅支持起和门槛 0/4/8 预设与抢杠和开关；开局后锁定，需回大厅后再改并应用于下一局。在线协议已升级为版本 2，旧客户端/缓存页面会被拒绝并提示刷新；运行中的旧服务器与旧 Web 构建不兼容，需同时更新构建并重启 server。存档/回放/记录中非法或未知规则配置会被拒绝或跳过，旧标准存档/回放/记录仍兼容。
- **规则变体导致和牌/抢杠行为与预期不同**：确认当前大厅/牌桌/结算/记录/回放显示的规则标签（如“休闲 4 番 · 4 番起和 · 不可抢杠和”）；8/4/0 番门槛只改变和牌所需总番，MCR 82 番番表、花牌每分、底分 8、每局轮庄、截胡与暗杠隐藏不变；关闭抢杠和后补杠不再进入抢杠和响应而直接补牌。
- **PWA 无法安装 / 断网打不开**：确认访问的是生产构建（开发模式不注册 SW）、HTTPS 或 localhost/127.0.0.1 安全上下文、`/sw.js`、`/manifest.webmanifest`、`/icons/icon-192.png`、`/icons/icon-512.png` 同源可访问且站点根路径部署；首次需联网加载并等待 Service Worker 完成预缓存（`navigator.serviceWorker.ready` 且 Cache Storage 出现 `mahjong-shell-v1` 及 `/index.html`、`/assets/index-*.js|css`、`/assets/bot.worker-*.js`、42 张 `/tiles/*.png`）；隐私模式/禁用站点存储或清理站点数据会移除缓存，需重新联网加载。离线只支持本地单机，在线房间/联机入口仍需网络；若旧构建未包含带 hash 资源列表，重新执行 `pnpm build` 并部署整个 `dist/`。
- **PWA 更新后仍加载旧资源**：浏览器在下次加载时检查 `/sw.js`，新版本安装后 `skipWaiting`、激活时清理旧 `mahjong-shell-*` 并 `clients.claim`；缓存策略/预缓存清单变化时应更新 `sw.js` 的 `CACHE_VERSION`（当前 `mahjong-shell-v1`）并重新构建，避免对 `sw.js` 设置长缓存；不强制刷新正在进行的牌局。
- **没有音效或静音偏好未保存**：音效默认开启且仅在首次用户手势后创建/恢复 `AudioContext`，浏览器自动播放策略/静音/隐私模式可能阻止发声但不影响操作；检查大厅或牌桌 `sound-toggle` 的 `aria-pressed` 与 `localStorage` 键 `mahjong.settings.sound`；存储不可用时按默认开启降级，仅本次会话生效。
- **首次欢迎提示未显示或反复出现**：欢迎提示仅在本地大厅首次加载且 `localStorage` 无 `mahjong.onboarding.dismissed="1"` 时显示，在线入口不显示；点击“知道了”后写入标记并刷新保持；清理站点数据会重置提示，仍可随时通过“规则说明”查看规则。
- **离线横幅不出现或在线入口报错**：离线横幅由浏览器 `online`/`offline` 事件与 `navigator.onLine` 驱动，恢复网络后应自动消失；离线时在线创建/加入会显示中文网络不可用提示且不崩溃，恢复网络后可重试；若页面处于在线房间断线，仍按 FR-08 自动重连/过期流程处理，不提供离线在线队列。
- **人机行动过快/过慢或页面卡住**：FR-16 起默认每次人机行动随机等待 1000–10000 ms（在线 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`，本地 `VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS`）；测试环境默认 0，Playwright E2E 用 20–60 ms；调慢/调快可设置环境变量并重启 server/重新构建 Web。检查浏览器是否成功加载 `assets/bot.worker-*.js`；Worker 创建/加载失败会按超时兜底逐步 `fallbackAction`，并可能在控制台留下错误，需检查静态资源路径与 MIME 类型。困难档（`hard`）按 `deadlineMs` 使用确定性有界模拟预算、不读取系统时钟（P95 目标 ≤1s）；若卡顿先确认是否被旧构建/超时限制影响，并检查控制台 Worker 错误。
- **对局助手/番型表不显示或数据不对**：助手条（`hand-assistant`）仅在 `playing` 状态、使用本人 `PlayerView` 与公开规则计算；显示可胡提示（自摸/点和）、听牌张/剩余可见张数/预计番数（按点和保守估算）、向听/进张、推荐出牌与手牌金色“荐”角标、花牌计数与当前起和门槛；`番型表` 按钮或退出菜单“番型规则”打开 `fan-table-dialog`（82 种、按番数分组计数、当前规则摘要）。“预计番数”未含自摸 1 番、且不计未公开信息，实际以结算为准；若辅助信息与结算不一致，以 `docs/specs/scoring-and-settlement.md`/`RuleConfig` 为准并排查是否为旧缓存构建。
- **账号登录/注册失败或提示网络错误**：先查 `/health` 与 server 日志；确认 Web 与 server 同源或同站（跨源显式 `WEB_ORIGIN` 白名单且 Cookie 需要 `SameSite=Lax` 同站；跨站独立域名 Cookie 不会发送，账号不可用但访客仍可玩）；生产 HTTPS 确认 `COOKIE_SECURE=true` 或反向代理保留 `X-Forwarded-Proto: https`；浏览器开发者工具确认 `/api/auth/login` 响应含 `Set-Cookie: mahjong_session=...; HttpOnly; SameSite=Lax; Path=/` 且后续 `/api/auth/me` 请求携带 Cookie；`429 RATE_LIMITED` 等待限流窗口（默认 5 分钟 20 次注册/登录，登录失败 15 分钟 5 次）；`401 INVALID_CREDENTIALS` 为用户名或密码错误；忘记密码无法找回（无邮箱/手机）。
- **SQLite / 数据库相关错误**：server 启动失败提示“无法创建数据库目录/无法打开 SQLite 数据库/初始化/数据库迁移失败”时，检查 `MAHJONG_DB_PATH` 父目录权限、磁盘空间与文件是否为有效 SQLite 数据库；`node:sqlite` 在 Node 22 可能打印 ExperimentalWarning 属预期；确保只有一个 server 实例写同一数据库文件（多实例不支持）；`data/` 默认位于仓库根，部署时改为持久化磁盘绝对路径并备份；账号 API 返回 `503 SERVICE_UNAVAILABLE` 时查 server 日志中的错误类名并检查数据库文件可写/磁盘空间，访客对局不受影响。
- **登录后云端战绩为空或缺少某局**：仅在线好友房结算后为当时已登录账号的真人座位写入云端战绩（每登录真人每局一条，`(account_id, room_instance_id, round)` 去重）；本地单机对局不上传；访客座位不写；若对局中 Cookie 过期/退出登录则该局按访客不写入；房间历史（本房对局）只保留内存最近 100 局，房间销毁/服务器重启后访客不可再查，登录用户云端记录仍保留；DB 写入失败只记录日志不阻塞牌局，可在日志中排查。
- **本房对局历史为空或丢失**：仅显示本房间实例内已结算的局（最多 100 局，最新在前）；大厅/牌桌“本房对局”对在线所有参与者可见（含访客），本地单机不显示；`returnToLobby` 保留历史；房间解散、无真人清理（默认 300 s）、大厅超时（10 分钟）或服务器重启后房间历史丢失属预期，登录用户可到“我的战绩”查看云端记录。
- **大厅 10 分钟自动解散**：`LOBBY_AUTO_DISSOLVE_MS` 默认 600000 ms；从建房进入大厅或 `returnToLobby` 返回大厅起算，换座/补人机/改昵称/改规则/加入离开不重置，`startGame` 取消计时；到期广播 `roomClosed(lobby_timeout)`、房间关闭并释放房间码，客户端关闭屏显示“房间已自动解散 / 房间 10 分钟内未开始对局，已自动解散。”；联机入口与在线大厅有提示文案。测试或演示可临时设置较短毫秒值；若想提前关闭仍由房主“解散房间”或等待默认 300 s 无真人清理。
- **账号隐私/越权排查**：公开 Schema/`PlayerView`/房间历史/云端战绩均不应出现登录名 `username`、`accountId` 或会话令牌；`username` 仅出现在本人 `/api/auth/*` 响应与本人操作中；`GET /api/records/:id` 对他人/不存在记录统一返回 `404 NOT_FOUND`；所有非 GET `/api/*` 需通过 Origin 白名单/同源与 `Content-Type: application/json` 校验；如发现异常输出或越权，保留现场日志（勿含密码/令牌）并按 `SECURITY.md` 报告流程处理。
- **规则/算番争议**：以 `docs/specs/rules-engine.md`、`docs/specs/scoring-and-settlement.md` 与 `RuleConfig` 为准，不作为临时补丁在客户端改分。
- **日志**：使用中文分级日志（ERROR/WARN/INFO/DEBUG），不得打印重连令牌、密码、会话 Cookie 原文、登录用户名或完整手牌等敏感信息；FR-14 云端写入失败仅记录通用错误类名/消息。
