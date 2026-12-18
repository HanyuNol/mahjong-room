# 架构不变量（防架构漂移）

> 以下是本项目锁定的架构约束（依据 `docs/ARCHITECTURE.md` 与 `docs/adr/`）。**违反任一条即为架构漂移。**
> 确需改变某条 → 先写新 ADR 取代旧决策、经确认后再改；**禁止在代码里静默违背**。

## 1. 依赖方向与核心边界

- 依赖只能单向：`apps/web`、`apps/server` → `packages/room` / `packages/ai` → `packages/core` / `packages/protocol`。禁止反向依赖，禁止 `packages/core` 引用任何本地包。
- `packages/core` 是纯规则状态机：不得 import React/DOM/Node API，不得读取系统时间，不得直接调用 `Math.random()`；随机性只来自注入的 seeded RNG。
- `packages/core` 不知道“真人/人机/房主/网络”的存在；只接收 4 个逻辑座位（`0..3`）上的合法动作。
- `packages/room` 是房间/座位规则的唯一实现：选座、换座、补/删人机、房主、开局条件、局间状态只能在这里迁移；不得在 React 组件、Colyseus Room 或 UI store 里另写一套规则。
- 谁为某个座位出牌由外层会话/控制器决定：真人等待客户端动作，人机调用 `packages/ai`；AI 结果仍必须经 `getLegalActions` / `applyAction` 校验。
- 前端布局位置与逻辑座位号分离：UI 可把本人旋转到下方，但规则、门风、行牌顺序与事件永远使用 `SeatIndex 0..3`。

## 2. 简单优先（本项目 P1 禁用的重型件）

- **禁止**引入 Phaser、Pixi、Unity、Godot 等游戏引擎/重型渲染框架（ADR-0001）；牌面使用 HTML/CSS 布局 + 自绘 SVG 或已获许可的 PNG 牌面素材（FR-06 采用 `zddd312/mahjong-tiles` 42 张 PNG，需保留许可与署名）。
- **禁止**引入第三方 ORM、Redis、消息队列、对象存储或其他外部数据库；FR-14 仅允许 `apps/server` 使用 Node 内置 `node:sqlite` 持久化账号/会话/在线云端战绩（ADR-0012），在线房间仍只驻留单实例内存（ADR-0003）。
- **禁止**引入第三方登录/OAuth、邮箱/手机验证、支付、好友关系链、排行榜、公开匹配/公开房间列表系统；FR-14 仅允许可选用户名+密码账号与本人云端战绩（ADR-0012）。
- **禁止**在 P1 引入机器学习推理（ONNX Runtime Web、TensorFlow.js）、外部 AI 服务或读取暗牌的 AI（ADR-0006）。
- **禁止**为未批准的其他规则变体/第二套番表切换、一炮多响/包三家/错和罚分、完整 16 局流程、公开匹配/公开房间列表、本地战绩上传/云端回放等未批准 P3 能力添加占位字段、配置项或空接口（144 张含 8 花牌、补花与花牌分是 P1 标准规则，见 ADR-0009）。
- **当前已批准 P3 范围（FR-16）**：按 `docs/specs/bot-pacing-hand-assistant.md`，允许 `apps/server`/`apps/web/src/local` 为人机行动加入 1000–10000 ms 随机延迟（仅运行时节奏，不参与 core/ai 确定性决策，测试/构建环境可覆盖），允许桌面端放大公开牌样式，允许 `packages/ai` 导出只读本人 `PlayerView` 的手牌助手纯函数并在 Web 展示可胡/听牌/出牌推荐/花牌计数与 `MCR_FAN_TABLE` 番型表；不得修改规则/算番/协议、自动替人出牌胡牌、读取或展示隐藏信息，不得引入外部 UI 库/素材。
- **当前已批准 P3 范围（FR-15）**：按 `docs/specs/table-experience-redesign.md` 与更新后的 ADR-0010，允许在线重连记录改存 `localStorage`、默认重连窗口/无人在线清理延长为 5 分钟、`playing` 阶段保留重连令牌（`lobby`/`settled` 超时释放）、在线真人出牌回合倒计时（默认 20000ms，超时经 `packages/room` 的 `autoDiscard` 自动打出一张牌，公开 `turnDeadlineAt`/`turnTimeoutMs`）以及牌桌 UI 重做（去顶部整栏、悬浮退出菜单、桌面与手机横屏布局）；不得加入 AI 代打/自动胡牌、本地单机倒计时或外部 UI/动效库。
- **当前已批准 P3 范围（FR-14）**：按 ADR-0012 与 `docs/specs/account-cloud-records.md`，仅允许 `apps/server` 引入 `node:sqlite` 持久化 `accounts/sessions/online_hand_records`、`/api/auth/*` 与 `/api/records*` REST、可选用户名+密码账号（隐私最小化、登录名不公开、scrypt、会话哈希+HttpOnly Cookie、限流/Origin 校验/日志脱敏、删除账号级联）、在线房间内部 Cookie 账号绑定、每局公开摘要历史（房间内存最近 100 局 + `handHistoryJson`）、在线结算自动写入云端战绩（访客不写/本地不上传）、大厅 10 分钟未开始自动解散（`lobby_timeout`）；不得将账号信息/登录名暴露到公开状态/PlayerView/他人接口/日志，不得引入公开匹配/公开房间列表/第三方登录/排行榜或任何占位。
- **当前已批准 P2 范围（FR-09/FR-10/FR-11/FR-12）**：允许 `apps/web/src/local` 使用原生 IndexedDB 保存版本化本地房间快照（`mahjong-local`/`saves`/`current`，`saveVersion: 1`）与本地单机回放（`mahjong-replays`/`replays`，`replayVersion: 1`，仅本地单机、不含在线回放/导入/云端）；允许 `packages/ai` 实现 `hard` 难度（只读 `PlayerView`、不读时钟/外部模型、确定性有界模拟）并在 room/protocol/local/UI/server 中接入 `hard`/“困难”难度；允许 `apps/web` 增加 PWA manifest/原创图标/生产 Service Worker（仅缓存应用壳与静态资源、支持本地离线，不缓存 API/matchmake/非 GET/敏感响应）、Web Audio 合成音效与静音本地偏好、轻量动效/reduced-motion、规则说明/首次引导本地标记（`mahjong.onboarding.dismissed`）与弹窗焦点/无障碍完善。不得将上述能力用于联机存档、后端离线/推送或扩展未批准能力。
- **当前已批准 P3 范围（FR-13）**：允许按 ADR-0011 与 `docs/specs/rule-variants.md` 实现可配置规则变体——仅起和门槛预设（0/4/8）与抢杠和开关、`allowMultipleWinners` 固定 false、MCR 82 番与底分 8 固定；规则配置可贯穿 core/room/protocol/server/ai/local/存档/回放/记录/UI，在线协议版本升至 2 并新增公开规则字段与 `setRuleConfig`；不得借此新增第二套番表/自定义番表、一炮多响、包三家、错和罚分、底分修改或 FR-14 任何能力。
- 需要引入上述任何能力/依赖时 → **先写 ADR（及规格）并取代/补充相关决策**，不得顺手加入。

## 3. 真源与一致性约束

- **规则与算番**：真源是 `packages/core` 的规则状态机与 `scoring.ts` / `MCR_FAN_TABLE` / `RuleConfig`；客户端、AI、UI 不得自行判断胡牌、番型或改分。
- **外部算番依赖**：`packages/core` 仅允许通过 `scoring.ts` 适配层访问 `gb-mahjong-js` 纯 JS 子路径（ADR-0008）；禁止在其他模块直接 import 该库、禁止加载其 Node 原生 bridge，替换/升级该依赖需走 ADR 并重跑 122 个无花牌 + 8 个花牌对照测试（共 130 例，覆盖全部 82 番）。
- **动作合法性**：真源是 `getLegalActions(state, seat)`；`applyAction` 是唯一状态推进入口；其余模块不得直接改 `GameState`。
- **外部可见牌局信息**：唯一出口是 `getPlayerView(state, seat)`；任何客户端数据、AI 输入、日志或事件流不得包含其他座位手牌、牌墙顺序、未公开暗杠或牌局种子。
- **房间/座位**：真源是 `packages/room` 的 `RoomState`；人机数量由 `seats` 中 `bot` 座位数推导，禁止另设 `botCount` 等第二份真相。
- **联机权威**：在线对局真源是服务端 `RoomState` + `GameState`；客户端只发意图；房主权限与动作校验在服务端完成；`requestId` 幂等与响应超时由服务端统一处理。
- **版本号**：唯一真源是根 `VERSION`；Web 构建产物与服务器 `/health` 读取同一版本。
- **规则口径**：默认规则以 ADR-0009（取代 ADR-0007；ADR-0004 已取代）与规则/算番规格为准——144 张含 8 花牌与补花、国标 82 番（81 牌型 + 花牌每张 1 番）、8 番起和、MCR 底分 8 支付、每局轮庄；FR-13（ADR-0011）仅允许在大厅由房主切换起和门槛 0/4/8 与抢杠和开关，默认仍为标准国标；不得在代码中悄悄混入四川/立直、无花牌变体、第二套番表或某一平台的地方习惯。

## 4. 技术栈锁定

- TypeScript strict + pnpm workspace 单仓库。
- 前端：React + Vite + TypeScript、HTML/CSS 布局 + SVG/已许可 PNG 牌面素材、轻量状态 store（FR-06 直接订阅本地会话稳定快照，不引入第二份状态真相）；不引入第二套 UI 框架。
- 测试：Vitest（规则/房间/AI/模拟）+ Playwright（关键 UI/联机流程）；静态检查：ESLint + Prettier + `tsc --noEmit`。
- 在线：Node.js 22+、Colyseus 0.18、`@colyseus/schema` 5.x、`@colyseus/sdk`；写 Colyseus 代码前必须加载 `colyseus` 技能核对版本 API。
- 换栈、换框架、引入新的运行时/基础设施，属架构决策 → 先写新 ADR，不擅自更换。

## 红线（出现即停止并先确认）

引入被禁的重型件或游戏引擎 · 越过依赖方向或让 `core`/`room` 不纯 · 绕过 `getPlayerView` 暴露隐藏信息或让 AI 读取全量状态 · 在别处复制规则/算番/座位逻辑 · 增加 P2/P3 占位能力 · 在客户端做权威校验或信任客户端座位/房主身份 · 擅自换栈/换框架 · 静默违背任一已接受 ADR。
