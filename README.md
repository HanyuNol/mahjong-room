# 大众麻将

> 凑不齐四个人，就补人机，还能自己挑座位。

纯网页版、4 座房间制的大众麻将（桌面浏览器与手机横屏浏览器均可玩）：一个房间里每个座位都可以是真人或人机；好友用房间码/链接进入、自选空座，房主把剩余空位补成人机；单人也可以在本地房间和 3 个人机打。

## 状态

**M0、FR-01~FR-16（P1/P2 与已批 P3 范围）已实现并通过自动化验证（FR-06/07/08 待用户验收与真实双设备人工确认；FR-09~FR-16 待用户验收与真实浏览器/设备/Railway 实机人工确认）**：规则口径按 ADR-0009 采用 144 张含 8 花牌的标准国标麻将（82 番、8 番起和含花牌分）；`packages/core`/`packages/room`/`packages/ai` 完成规则、4 座房间状态机与三档人机 AI（简单/普通/困难）；`apps/web/src/local` 与 `apps/web/src/ui` 完成本地单机运行时及 FR-06 大厅/牌桌/结算/对局记录界面（42 张 `mahjong-tiles` PNG 含 8 花牌、M+ 许可署名、自绘牌背、桌面与手机横屏）；FR-07 完成在线好友房间（6 位房间码/链接、公开 Schema + 私有 PlayerView、服务端权威、响应超时与最小服务端人机）；FR-08 完成在线断线重连与房间清理（ADR-0010：192 bit 令牌/轮换、保座/暂停、窗口与清理、解散、自动重连与恢复 UI；FR-15 延长默认窗口并增强）；FR-09 完成本地存档与续局（原生 IndexedDB `mahjong-local/saves/current`、`saveVersion: 1`、`loadLocalRoom` 恢复 lobby/playing/settled、自动保存/续局人机/防重/降级）；FR-10 完成困难 AI（`hard` 全链路、番型价值/公开读牌防守/有界模拟、不读时钟）；FR-11 完成本地单机对局回放（`replayVersion: 1` 记录 seed/dealerSeat/ruleConfig/seats/全部成功动作到独立 IndexedDB `mahjong-replays/replays`、最多 50 条、顺序 `applyAction` 重建/校验、存档可选 `replayDraft` 续局兼容、大厅“对局回放”列表与只读逐步/自动播放器、结算展示、JSON 下载导出、清空二次确认；不含在线回放/导入/云端）；FR-12 完成 PWA 离线与体验完善（manifest + 原创 192/512 PNG 图标、仅生产注册的 Service Worker 版本化预缓存应用壳/构建资源/42 张牌面与离线本地单机、Web Audio 合成音效 + `sound-toggle` 静音记忆、轻量动效与 reduced-motion、`RulesDialog` 规则说明与首次本地欢迎提示、弹窗焦点陷阱/恢复与无障碍完善、离线横幅与中文网络错误；不引入外部素材/新依赖，不提供在线离线队列）；FR-13 完成规则变体（ADR-0011：起和门槛标准 8 番/休闲 4 番/无门槛 0 番预设与抢杠和开关、core 唯一真源校验/格式化、房间仅大厅房主可改、本地/在线协议版本 2 公开规则字段与 `setRuleConfig`、AI `minFan` 门槛、存档/回放/记录兼容并展示规则标签、大厅规则面板与动态摘要；默认标准国标不变、MCR 82 番/花牌/底分 8 固定，不做第二套番表/一炮多响）；FR-14 完成可选账号、SQLite 云端战绩、好友房对局详情与大厅超时解散（ADR-0012：用户名+密码账号保留访客模式、登录名仅本人可见且与可编辑展示昵称分离、scrypt 加盐哈希 + 随机会话令牌哈希 + HttpOnly/SameSite=Lax Cookie + 限流/来源校验/隐私最小化；`node:sqlite` 无新依赖持久化 `accounts`/`sessions`/`online_hand_records` 与版本迁移，`data/` gitignore；仅在线好友房结算后为已登录真人写入公开牌局摘要，本地单机不上传、访客不写；房间内所有参与者可查看最近 100 局公开“本房对局”牌型与点数，登录用户“我的战绩”含汇总/分页/清空/删除账号级联；大厅 10 分钟未开局自动解散并广播 `lobby_timeout`；**不做公开匹配/房间列表**）；FR-15 完成对局体验重做（在线重连增强：令牌改存 `localStorage` 并兼容迁移旧 `sessionStorage`、默认重连窗口/无人在线清理 5 分钟、`playing` 阶段令牌在房间存活期间不过期、对局结束重新给离线超时玩家完整窗口、客户端自动重连 5 分钟；在线真人出牌回合默认 20 秒倒计时 `TURN_TIMEOUT_MS`，到期经 `room.autoDiscard` 自动打出摸到的牌/无摸牌打最后一张合法手牌、不自动胡杠、离线真人同样适用，公开 `turnDeadlineAt`/`turnTimeoutMs`；牌桌移除顶部整栏，右上悬浮退出/菜单含本房对局/规则/音效/解散/离开/房间码，轻量座位卡+风盘+四家牌河 `RiverBoard`+底部大手牌与操作按钮，`table-redesign.css` 桌面与手机横屏自适应、触控 ≥44px）；FR-16 完成人机节奏、桌面公开牌放大与对局内手牌助手（本地/在线人机每次行动随机延迟 1–10 秒 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS` 与 `VITE_BOT_DELAY_*` 可配、测试环境 0/E2E 20–60ms、不改变决策/确定性；桌面牌河 32px/副露 36px/花牌 32px 且无溢出、手机保持紧凑；`@mahjong/ai` `analyzeHandAdvice` 只读本人 PlayerView 计算可胡提示（自摸/点和及番数）、听牌张/剩余可见张数/预计番数与门槛、向听/进张、推荐出牌及手牌 `data-recommended` 金色角标、花牌计数；`HandAssistant` 常驻手牌上方，`FanTableDialog` 展示 82 种番型按番数分组计数（88 番 7 种等）与当前规则摘要，可从助手条/退出菜单打开，Esc/焦点/移动横屏；协议与规则不变）；`apps/server` 支持 CORS（显式来源带凭证）与同源托管 `apps/web/dist`。测试共 38 个文件 / 376 个测试（含 130 个算番对照、1000 局模拟、hard 14、core 规则变体 7、protocol 2、room 34、web 回放 6、web 本地存档 10、web 规则变体 6、web 联机辅助 12、web PWA/体验 14、web 账号 9、web 本地房间 19、AI 手牌助手 5、在线控制器 24、在线重连 10、真实 Colyseus 网络集成 11、账号/REST 14、精简部署 1 等），以及 Playwright 112 项（本地 4 视口 16 个 + smoke 4 个 + 在线 6 个桌面运行 + 本地续局 2 个桌面/844×390 运行 + 本地回放 2 个桌面/844×390 运行 + 生产预览 PWA 离线 2 个桌面/844×390 运行 + 体验与无障碍 5 个（4 个桌面/844×390 + 联机解散焦点仅桌面）+ 规则变体 2 个（本地桌面/844×390 + 联机双上下文仅桌面）+ 账号/云端战绩 2 个（账号生命周期/隐私/移动对话框与触控在桌面 + 844×390 运行 = 2；联机登录房主+访客整局/本房对局/我的战绩仅桌面运行 = 1；其余工程跳过 5）+ 对局体验 2 个（关闭页面重开恢复/20 秒倒计时自动打出/悬浮菜单仅桌面 1；牌桌布局桌面+844×390+667×375 3；跳过 4）+ 手牌助手/桌面公开牌 2 个（助手/番型表/尺寸在桌面+844×390+667×375 3；菜单入口仅桌面 1；跳过 4），共 57 passed / 55 skipped）。`pnpm build` 产出 `assets/bot.worker-*.js`（75.51 kB）、42 张牌面、`manifest.webmanifest`、`sw.js`（注入带 hash 资源列表）、原创图标、CSS（55.20 kB）与主包（含 `@colyseus/sdk`，667.21 kB / gzip 202.83 kB，触发 Vite 500 kB 提示）。下一步等待用户验收（含真实双设备联机/刷新重连、本地刷新续局、困难档试玩、本地回放与导出确认、PWA 安装与断网本地游玩/音效/规则/引导确认、规则变体本地/联机体验、账号注册登录/隐私/好友房历史与云端战绩/大厅超时确认、Railway 重新部署后的重连/倒计时/手机横屏/人机节奏/桌面尺寸/助手确认）；`v0.1.0` 未发布，FR-16 为当前计划末项，无后续未批功能。目标范围见 [`docs/PRD.md`](docs/PRD.md)。

## 架构一览

pnpm workspace 单仓库，本地房间与在线房间共用规则与房间状态机：

```text
apps/web          React + Vite 前端：大厅、牌桌、本地房间、Web Worker
apps/server       Colyseus 0.18 权威服务器：在线房间、服务器侧人机、重连、可选账号/REST/云端战绩（SQLite）
packages/core     纯规则状态机：牌、摸打、吃碰杠、胡牌、听牌、番型、结算
packages/room     纯房间/座位状态机：4 座、真人/人机/空座、房主、选座、开局
packages/ai       只读 PlayerView 的启发式人机 AI
packages/protocol 共享类型、命令、事件、错误码
```

## 目标能力

- 纯网页版：桌面与手机浏览器共用同一 Web 构建，手机横屏可完成整局；不做 Electron/Tauri/原生 App
- 大众麻将房间玩法 + 标准国标 82 番番型表（144 张含春夏秋冬梅兰竹菊 8 张花牌并自动补花、4 人、可吃碰杠、8 番起和（含花牌分）、MCR 底分 8 计分、每局轮庄）
- 本地单机房间：1 真人 + 3 人机，昵称可改并本机记住、开局前自选座位、本地对局记录摘要与查看/清空界面，桌面与手机横屏可完成整局
- 在线好友房间：房间码/链接（`?room=CODE`）、2 真人 + 2 人机、3 真人 + 1 人机、4 真人 + 0 人机，服务端权威校验与最小服务端人机执行
- 房主补/删人机与难度设置、玩家选座/换座、开局后座位锁定、页面内二次确认解散房间
- 服务端权威校验、按座位裁剪的 `PlayerView`、响应超时自动过（含离线玩家）
- 断线重连：刷新/短暂断网 60 秒内自动回到原座位与手牌，房主掉线自动转交且不自动拿回，无真人房间自动清理
- 本地存档与续局（FR-09）：原生 IndexedDB 单自动存档槽，刷新/重开恢复大厅、进行中牌局或结算；可继续打到结算且不重复记本地记录；损坏/不可用安全降级
- 困难人机 AI（FR-10）：简单/普通/困难三档，困难档含番型价值、公开弃牌/副露读牌防守与确定性有界浅层模拟；本地/在线大厅均可选择困难人机
- 本地对局回放（FR-11）：每局记录种子/庄家/规则/全部成功动作（≤50 条），大厅逐步/自动只读回放与结算、刷新持久化、导出 JSON 与二次确认清空；仅本地单机
- PWA 离线与体验（FR-12）：可安装清单+原创图标+生产 Service Worker 缓存应用壳/牌面/脚本/Worker，断网刷新可游玩本地单机；Web Audio 合成音效与静音本机记忆、规则说明对话框、首次本地欢迎提示、离线提示、弹窗焦点陷阱/恢复与 reduced-motion
- 规则变体（FR-13，P3）：房主可在大厅切换起和门槛预设（标准 8 番 / 休闲 4 番 / 无门槛 0 番）与抢杠和开关，应用于下一局；规则配置贯穿房间/本地/在线（协议 v2）/AI/存档/回放/记录/UI，默认标准国标不变、MCR 82 番固定
- 账号、云端战绩与好友房对局详情（FR-14，P3）：保留访客模式；可选用户名+密码账号（登录名仅本人可见，对局用可编辑昵称，scrypt 哈希、HttpOnly SameSite=Lax 会话 Cookie、限流/来源校验/隐私最小化、不收集邮箱手机）；Node 内置 `node:sqlite` 持久化账号/会话/在线战绩（默认 `data/mahjong.sqlite`，`.gitignore`）；仅在线好友房结算为已登录真人写入公开牌局摘要，本地单机记录仍只在本机；房间内所有参与者可看“本房对局”（最近 100 局牌型/番数/点数），登录用户在“我的战绩”查看汇总/分页/清空并可删除账号级联清理；大厅 10 分钟未开局自动解散（`LOBBY_AUTO_DISSOLVE_MS` 可配）；**不做公开匹配/房间列表**，好友房继续通过房间码/链接加入
- 对局体验重做（FR-15，P3）：关闭标签页/切后台/断网后凭 `localStorage` 重连令牌在房间存活期间回到原座位与手牌（默认重连/清理窗口 5 分钟，对局中令牌不过期）；在线真人出牌回合默认 20 秒倒计时并显示环形倒计时，超时自动打出摸到的牌（无摸牌时打最后一张合法手牌，不自动胡/杠，离线真人同样适用）；牌桌去掉顶部导航栏，右上角仅悬浮退出/菜单按钮（内含本房对局、规则说明、音效开关、解散/离开与房间码），桌面与手机横屏采用全屏呢面牌桌、轻量座位卡、桌心风盘与四家牌河、底部放大手牌与彩色操作按钮
- 人机节奏与对局助手（FR-16，P3）：本地/在线人机每次行动随机延迟 1–10 秒（`BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`、`VITE_BOT_DELAY_*` 可配，不改变决策）；桌面端牌河/副露/花牌放大（约 32–36px），手机保持紧凑；对局中手牌上方常驻助手条显示可胡提示（自摸/点和）、听牌张与剩余张数/预计番数与门槛、向听/进张、推荐出牌（手牌金色“荐”角标）、花牌计数，并可打开 82 番番型表（按番数分组计数与当前规则摘要）；仅使用本人 PlayerView 与公开信息，不自动代打

## 结构（规划）

```text
apps/           浏览器前端与在线服务器（M0 创建）
packages/       规则、房间、AI、协议共享包（M0 创建）
docs/           PRD、架构、接口契约、ADR、功能规格
.claude/rules/  项目防漂移规则（架构/范围/质量/文档/提交）
.zcode/skills/  项目专属开发技能 mahjong-dev 与已安装技能
.github/        Issue / PR 模板
```

## 文档导航

- 需求：[`docs/PRD.md`](docs/PRD.md)
- 架构：[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- 接口：[`docs/API.md`](docs/API.md)
- 运维：[`docs/OPERATIONS.md`](docs/OPERATIONS.md)
- 安全：[`SECURITY.md`](SECURITY.md)
- 决策：[`docs/adr/`](docs/adr/)
- 演进与维护：[`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md)
- 变更史：[`CHANGELOG.md`](CHANGELOG.md)

## 快速开始

需要 Node.js 22.12+ 与 pnpm 10+。

```bash
pnpm install          # 安装依赖
pnpm dev              # Web: http://127.0.0.1:5173 ；Server: http://127.0.0.1:2567/health
pnpm check            # 格式 + ESLint + 类型检查 + Vitest
pnpm test:e2e         # Playwright（桌面 + 手机横屏；含生产 preview 的 PWA 离线与体验用例）
```

当前已可本地单机（1 真人 + 3 人机）或联机好友房（2+2 / 3+1 / 4+0）完整游玩；在线房间驻留服务器内存，刷新后可在 60 秒内自动重连回原座位。FR-14 起可选注册/登录账号（访问 `http://127.0.0.1:5173` 使用同源反向代理或按 `.env.example` 配置 `WEB_ORIGIN`/数据库/Cookie；开发环境 `127.0.0.1` 同站 Cookie 可用），访客仍可匿名完整游玩；在线房间大厅 10 分钟未开局自动解散。

## 部署（无账号精简联机版）

只想“本地单机 + 好友联机开房”、不要账号/云端战绩/数据库时，用精简模式：

```bash
VITE_ACCOUNTS_ENABLED=false pnpm build
ACCOUNTS_ENABLED=false pnpm --filter @mahjong/server run start
```

- `ACCOUNTS_ENABLED=false`：服务端不打开 SQLite、不注册 `/api` 账号/战绩路由；`VITE_ACCOUNTS_ENABLED=false`：构建期隐藏大厅/联机入口的登录、账号、我的战绩面板；本地单机、好友房、断线重连、本房对局（内存）与规则变体照常工作。
- 单服务同源部署：`apps/server` 同时托管 `apps/web/dist` 与 Colyseus WebSocket，好友访问 `https://<你的域名>` 创建/加入房间即可（2 真人 + 2 人机等）。
- 仓库已带 `Dockerfile`（默认精简模式，`docker build -t mahjong-room . && docker run -p 2567:2567 mahjong-room`）、`render.yaml`（Render Blueprint，免费 Web Service）与 `railway.json`（Railway Dockerfile 部署）。
- **GitHub Pages 不能实现好友联机**：GitHub 只能托管静态文件，无法运行 Colyseus WebSocket 服务；好友联机需要把本服务部署到 Render / Railway / VPS 等支持 WebSocket 的 Node 环境，GitHub 用于托管源码并触发平台自动部署。
- 免费层会休眠（Render 约 15 分钟无访问、Railway 约 5–10 分钟无出站流量），首次访问/休眠后打开有冷启动；房间与内存历史在重启/休眠后丢失，账号与云端战绩在精简模式下不启用。完整版（账号+云端战绩）需构建时 `VITE_ACCOUNTS_ENABLED=true`、运行时 `ACCOUNTS_ENABLED=true` 并挂载持久磁盘配置 `MAHJONG_DB_PATH`。

## 约定

- 采用 SDD（规格驱动开发）：需求 → 规格/ADR → 测试先行实现 → 同步文档；详见 [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md)。
- 所有协作者（含 AI 代理）遵守 [`.claude/rules/`](.claude/rules/README.md)；ZCode 代理先读 [`AGENTS.md`](AGENTS.md)。
- 工作名：大众麻将（`mahjong-room`）。

## 许可

[MIT](LICENSE) © 2026 HanyuNol

第三方依赖与素材许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)（当前包含 gb-mahjong-js 的 MIT 声明）。
