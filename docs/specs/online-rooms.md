# 功能规格：在线好友房间（FR-07）

> 状态：已确认（2026-12-17 用户确认规格通过）· 实现完成并通过自动化自验收，待用户验收与真实双设备人工联机确认　·　关联 PRD：FR-07　·　分支：feature/online-rooms
> 归属阶段：P1（MVP）　·　依赖：FR-01/02（144 张含花牌规则/82 番结算）、FR-03（房间/座位状态机）、FR-05（AI）、FR-06（可复用的大厅/牌桌/结算组件）　·　下游：FR-08（在线人机强化与断线重连）

## 1. 背景与目标

把本地单机界面扩展为**可跨浏览器/设备联机的好友房间**：A 创建房间得到 6 位房间码与分享链接；B 用房间码或链接加入并各自选座；房主把剩余空座补成人机、选难度并开始；2 真人 + 2 人机、3 真人 + 1 人机、4 真人 + 0 人机都能开局并完成一局结算；房主返回大厅后可继续下一局（轮庄）。所有大厅/牌局规则继续由 `@mahjong/room` + `@mahjong/core` 在服务端权威执行；客户端只发送意图并只收到自己的 `PlayerView` 与公开房间信息。

在线房间使用已锁定的 Colyseus 0.18（`@colyseus/core` 0.18.30、`@colyseus/schema` 5.0.53、`@colyseus/sdk` 0.18.10）；实现前按 `.zcode/skills/colyseus/SKILL.md` 核对 0.18 API（`defineServer`/`defineRoom`、`Room` 无状态泛型、`schema()`/`t.*`、`messages` map、`client.sessionId`、`Callbacks.get`、`StateView`、`clock`、`CloseCode`），不使用旧版 0.16/0.17 写法。

### 1.1 与 FR-08 的边界

- **FR-07 包含**：在线房间创建/加入/房间码/链接、实时大厅、选座/补删人机/难度/房主权限、服务端权威动作与结算、按座位 `PlayerView` 隔离、响应窗口 15 s 超时自动过、单局/多局流程、**服务端人机执行的最小完整链路**（复用 `@mahjong/ai` 的 `handleBotRequest`/`fallbackAction`，否则 2 真人 + 2 人机 / 3 真人 + 1 人机无法完成整局与 PRD 验收）。
- **FR-08 包含**：重连令牌（≥128 bit）、断线保留座位与手牌、等待重连时暂停、重连窗口（默认 60 s）、重连后恢复完整 `PlayerView`、掉线自动房主转移与重连 UI、无真人后的定时清理与不自动 AI 托管等。FR-07 的断线按普通离开处理（见 §2.7），不实现令牌与重连恢复。
- **FR-07 不做**：在线对局记录/云端战绩、公开匹配/房间列表、好友关系、聊天、观战、账号登录、断线重连与代管、P2/P3 能力或占位按钮。
- **后续状态说明**：FR-08 已实现（重连令牌/保座/暂停/窗口/清理/解散，见 [`online-bots-reconnect.md`](online-bots-reconnect.md) 与 ADR-0010）；下文 §2.7/§3 中“不提供重连/FR-08 再补”的描述保留为 FR-07 交付时的历史边界，当前实现语义以 FR-08 规格、`docs/ARCHITECTURE.md` 与 `docs/API.md` 为准。

## 2. 需求（要什么）

### 2.1 房间创建、加入与分享链接

- **入口**：本地大厅保留为默认首页，头部新增“好友联机”按钮进入**联机入口**（`OnlineEntryView`）；联机入口提供“返回单机”。不引入路由库，使用组件状态切换；页面刷新或直接打开 `/?room=CODE` 时进入联机入口并预填房间码（不自动加入，仍需用户填写/确认昵称后点击“加入房间”）。
- **昵称**：联机入口复用本机记住的昵称（`mahjong.local.nickname`，输入框可改）；创建/加入时先按 `@mahjong/room` 的昵称规则（trim、1–16 码点、无控制字符）校验，服务端再用 `packages/room` 再次校验；重名由服务端返回 `NAME_TAKEN` 中文错误。
- **创建房间**：点击“创建房间” → 客户端调用 `client.create("mahjong", { name })` → 服务端生成唯一 6 位房间码（`ROOM_CODE_ALPHABET`，去除 I/O/0/1）、设为 Colyseus 自定义 `roomId` 并注册到 presence 频道 `$mahjong_rooms`，房间 `setPrivate(true)`（不进入公开匹配/列表）；创建者自动入座默认座位 0 并成为房主；成功后进入在线大厅，显示房间码、分享链接（`${origin}/?room=${code}`）与“复制房间码”“复制链接”按钮。
- **用房间码/链接加入**：客户端规范化（trim + 大写）并用 `isValidRoomCode` 本地校验；合法则调用 `client.joinById(code, { name })`。服务端只允许 `lobby` 阶段加入：`onJoin` 用 `packages/room` 的 `joinRoom` 原子分配到最小空座并成为普通真人；若无空座返回 `ROOM_FULL`，非大厅返回 `ROOM_IN_PROGRESS`，房间不存在/已关闭返回 `ROOM_NOT_FOUND`（或 `ROOM_CLOSED`），错误以中文横幅展示。
- **换座**：加入后仍在大厅，可点击任意空座（`selectSeat`）换座；房主换座时房主标记跟随（由 `packages/room` 保证）。
- **邀请链接**：分享链接形如 `http://host:port/?room=ABCDEF`；打开后联机入口自动示意“加入房间 ABCDEF”，用户点击加入后进入同一房间。链接与房间码不得包含其他玩家 `playerId`/令牌。
- **离开/关闭**：在线大厅提供“离开房间”（调用离开命令后断开并回到联机入口）；房间最后一名真人离开导致 `closed` 时服务器结束房间（Colyseus 自动 dispose/释放房间码）；牌局进行中的离开按 §2.7 处理。

### 2.2 在线大厅与房主权限

- 在线大厅复用 FR-06 大厅布局与视觉，只替换/补充数据来源与联机信息：
  - 头部显示房间码、分享链接/复制按钮、当前身份（“我是房主”/“等待房主操作”）与“离开房间”；保留昵称编辑（大厅内任何真人可改名，调用 `renameHuman`）与 4 座位卡（座位号/门风/下一局庄家/占用/在线状态）。
  - 真人座位显示昵称与“真人/我/房主/离线”标记；人机座位显示难度；空座可“坐到此处”（所有真人可换到空座）。
  - **仅房主**可：补入人机、补满剩余人机、清空人机、改人机难度、选择难度并开始对局、把房主转让给另一名在线真人（`transferHost`）。非房主界面禁用/隐藏这些控件并显示“仅房主可操作”；任何伪造请求仍由服务端 `packages/room` 返回 `NOT_HOST` 拒绝。
  - 开始按钮：4 座全满（真人或人机）时可开始；未满时禁用并提示“还差 N 个座位，请补人机”；非房主显示“等待房主开始”。允许 2 真人 + 2 人机、3 真人 + 1 人机、4 真人 + 0 人机开局（也允许 1 真人 + 3 人机，但联机主要验收 2+2/3+1/4+0）。
  - 房主转让：房主可在非关闭阶段（至少在大厅）把房主转给另一名在线（connected）真人；目标离线返回 `PLAYER_DISCONNECTED`，非房主返回 `NOT_HOST`。
- 大厅变化（加入/离开/选座/补删人机/改难度/改名/房主变化）通过服务端广播实时同步到所有客户端。

### 2.3 牌局同步与权威校验

- 服务端在 `startGame` 用服务端生成的不可预测种子（`crypto.randomBytes`/`crypto.randomInt` 注入控制器，测试可替换 `seedFactory`）开局；种子、完整 `GameState`、牌墙顺序、其他座位手牌、`pendingClaims`、`rngState` **永不**下发客户端。
- 每个客户端只收到：
  - **公开房间状态**：`code`、`status`、`hostSeat`、4 座公开占用（空/真人昵称与在线状态/人机昵称与难度）、`round`、`nextDealerSeat`、`ruleConfig`（FR-13 公开规则配置：`minFan∈{0,4,8}`、`allowRobbingKong`；`allowMultipleWinners` 固定 false）、`revision`（每次成功状态变更递增）；不含 `playerId`、`botId`、`game`、`seed` 等隐藏字段。
  - **自己的 `PlayerView`**：严格由服务端 `getPlayerView(room.game, seat)` 生成并序列化，仅发给该座位对应客户端；大厅阶段为 `null`；牌局结束含 `settlement`/`revealedHands`（与本地规则一致）。
- 所有客户端命令走统一的 request/response 消息 `"command"`：
  - 客户端发送 `{ requestId, command }`；`requestId` 为客户端生成的唯一非空字符串（≤128 字符，如 `crypto.randomUUID()`）。
  - 服务端把连接映射为服务端生成的 `playerId`（不暴露给其他客户端、不由客户端提交）并据此映射到座位；**忽略/拒绝**客户端自报的 `seat`/`playerId`/`host` 字段。
  - 服务端只调用 `packages/room` 的对应命令与 `submitGameAction`（内部走 `@mahjong/core` 的合法动作校验与 `applyAction`），不重复实现选座/房主/开局/动作规则；每次变更后调用 `assertValidRoomState`。
  - 业务错误以 `{ ok: false, error: { code, message } }` 返回中文消息；成功返回 `{ ok: true, revision }`，`revision` 为本次命令完成后的房间状态版本。
  - **重复请求**：同一连接复用相同 `requestId` 返回 `DUPLICATE_REQUEST` 且不重复执行；畸形负载/未知命令返回 `INVALID_REQUEST`；不合法座位/座位冲突/非房主/非本人回合/非法动作/过期动作分别由 room/core 返回 `SEAT_TAKEN`/`NOT_HOST`/`NOT_YOUR_TURN`/`ILLEGAL_ACTION`/`INVALID_STATE` 等既有错误码。
- 命令集合（全部通过 `room` 层执行）：
  - `selectSeat { seat }`、`renameHuman { name }`、`fillBot { seat, difficulty }`、`clearBot { seat }`、`setBotDifficulty { seat, difficulty }`、`startGame {}`、`transferHost { seat }`、`returnToLobby {}`、`leaveRoom {}`、`submitGameAction { action }`。
  - `startGame`/`returnToLobby`/`fillBot`/`clearBot`/`setBotDifficulty`/`transferHost` 仅房主；`renameHuman`/`selectSeat` 仅大厅内对应真人；`submitGameAction` 仅对应座位真人（`connected=true`）且在 `playing` 阶段；`returnToLobby` 仅 `settled`；其余阶段限制沿用 `packages/room`。
- `submitGameAction` 的动作只能是该座位 `PlayerView.legalActions` 中的合法动作；客户端不能通过 `seat` 字段替他人出牌；同一动作重复提交/过期提交由 `getLegalActions` + 请求校验拒绝。

### 2.4 服务端人机执行（最小完整链路）

- 为让 2 真人 + 2 人机、3 真人 + 1 人机完成整局，服务器在 `playing` 阶段为 `kind === "bot"` 的座位自动决策：
  - 直接调用 `@mahjong/ai` 的 `handleBotRequest`（只传该座位 `PlayerView`、`legalActions`、难度、派生 `seed`、`deadlineMs=300`），结果校验失败/异常/超时用 `fallbackAction`；再经 `room.submitGameAction({ kind: 'bot', seat }, action)` 服务端校验应用。
  - 按座位号升序串行，同一时刻至多一个决策在途；只能看到人机座位的 `PlayerView`（不读 `GameState`）；随机种子由服务端局种子、局数、决策序号、座位确定性派生，不下发客户端。
  - 人机响应（吃/碰/杠/胡/过）按合法动作列表立即决策；人类响应窗口未结束时，人机可先响应，但必须等人类响应或超时才结算该弃牌。
  - 决策调度异步执行（不阻塞连接心跳；可用 `setImmediate`/`setTimeout(0)` 或注入调度器），状态变更后经 revision 同步；测试可注入确定性 `seedFactory`/`botRunner`。FR-08 可在此基础上扩展（如超时策略、服务器人机弹性），但不得让客户端替代服务端人机。

### 2.5 响应窗口超时与事件

- 默认响应超时 **15 秒**（`RESPONSE_TIMEOUT_MS`，服务端可配置，测试可注入短值/假时钟）。
- 当牌局进入 `claim` 阶段且有未响应的真人合法座位时，控制器开启/重置一个响应计时器；任何座位响应、响应结算或阶段离开 `claim` 时清除计时器；新一轮响应重新计时。
- 超时后服务端对所有尚未响应的合格真人座位自动提交 `{ type: "claim", claim: { kind: "pass" } }`（经 `room.submitGameAction`，不替真人做非“过”动作），广播公开事件 `{ type: "claimTimeout", seat }`（仅座位号，不含隐藏信息），继续结算/推进；若超时发生在人类最后一个响应且导致状态变化，revision 递增并同步所有客户端。
- 不会因为单个玩家不响应而卡死；已提交响应的座位不被覆盖；超时自动过不产生额外客户端动作记录以外的隐藏数据。

### 2.6 在线客户端运行时与 UI 复用

- **新增依赖/边界**：`apps/web` 新增 `@colyseus/sdk@0.18.10` 与 `@mahjong/protocol`；`apps/server` 新增 `@mahjong/core`/`@mahjong/room`/`@mahjong/ai`/`@mahjong/protocol` 工作区依赖；`@colyseus/testing@0.18.6` 仅用于服务端测试（如 API 验证不适用则改用真实临时服务器 + SDK 客户端）。
- **协议层**：`packages/protocol` 保持无本地包依赖，导出 `PROTOCOL_VERSION`、`SeatIndex`/`BotDifficulty` 字符串类型、`RoomCommand` 联合（含 `submitGameAction.action` 线格式）、`RoomCommandRequest`/`RoomCommandAck`、`ProtocolErrorCode`/`ProtocolErrorPayload`、`PublicSeatView`、`PublicRoomView`、`ServerEvent`（`claimTimeout`）与消息名常量；具体负载在服务端再次完整校验。（FR-13 起 `PROTOCOL_VERSION=2`，新增公开 `ruleConfig`/`setRuleConfig` 命令与 `INVALID_RULE_CONFIG`，详见 `rule-variants.md` 与 API 3.7。）
- **`OnlineRoomSession`**（`apps/web/src/online/`）：与 `LocalRoomSession` 对齐的 UI 适配层：
  - 公开方法：`createRoom(name)`、`joinByCode(code, name)`、`leaveRoom()`（均 async，失败抛 `OnlineCommandError { code, message }`）、与本地同名的房间命令（`selectSeat`/`fillBot`/`clearBot`/`setBotDifficulty`/`setNickname`/`startGame`/`submitHumanAction`/`returnToLobby`/`transferHost`，均 async）及 `getSnapshot()`/`subscribe()`/`dispose()`。
  - 快照与本地同构：`{ status, hostSeat, humanSeat, seats, round, nextDealerSeat, playerView, awaitingHuman, roomCode, connectionState, revision }`（`seats` 为公开座位，不含 `playerId`/`botId`；`connectionState: 'connecting'|'connected'|'disconnected'|'closed'`）；快照仅来自服务端同步的公开 state + 自己的 `PlayerView`，不轮询、不复制第二份牌局状态。
  - 命令发送 `room.request("command", { requestId, command })`；成功收到 ack 后等待快照 `revision >= ack.revision`（超时兜底）再 resolve，确保界面看到本条命令结果；失败把 `{ code, message }` 转成中文错误；请求超时/连接断开设置 `connectionState='disconnected'` 并使在途命令失败为 `CONNECTION_ERROR`/`REQUEST_TIMEOUT`。
  - `dispose()` 幂等离开房间并释放 SDK 监听；页面刷新/断开在 FR-07 不做重连（FR-08 增加令牌恢复），UI 显示“连接已断开，请返回联机入口重新加入”。
  - 新增 `OnlineEntryView`；复用 `LobbyView`/`TableView`/`SettlementPanel`/`SeatPanel`/`ActionBar`/`RecordsDialog` 等组件，仅把快照类型抽成 UI 共享的 `RoomViewSnapshot`/`PublicSeatView`（本地与在线均可满足），把 `RunCommand` 泛化为支持同步/异步命令 `(command: () => void | Promise<void>) => Promise<boolean>`，并为组件增加在线可选属性（房间码/分享链接/复制、是否房主、`transferHost`、离开房间、结算“回大厅”仅房主可用否则提示等待房主）。
- **联机 UI 行为**：
  - 本地模式保持 FR-06 现有全部行为与 `data-testid`；header 只新增“好友联机”入口。
  - 在线入口：昵称输入、创建房间、房间码/链接加入、连接中状态、错误横幅、`?room=CODE` 预填；不显示在线房间列表/公开匹配。
  - 在线大厅：房间码/分享链接复制、座位/人机/难度/开始/改名/换座/转让房主/离开；非房主隐藏或禁用房主控件；`?room=CODE` 刷新后不自动重连（FR-07 边界）。
  - 在线牌桌：复用牌桌与操作栏（含花牌、结算）；顶栏显示房间码与“离开房间”；非房主结算面板“回大厅”禁用/隐藏并提示“等待房主返回大厅”；连接断开显示状态与返回联机入口按钮；响应超时后界面通过快照自然刷新（可显示“等待响应”状态文案，不新增倒计时器）。
  - 在线入口/大厅/牌桌沿用 FR-06 的 100dvh、安全区、≥44px 触控、竖屏大厅滚动/对局旋转提示、键盘可达与 `prefers-reduced-motion`。

### 2.7 断线、离开与房间生命周期（FR-07 范围）

- 主动“离开房间”或连接关闭时，服务端调用 `packages/room.leaveRoom`：
  - `lobby`/`settled`：释放座位并转交房主（按 `room` 规则）；无真人时房间 `closed`，释放房间码并销毁；其他在线客户端收到更新后的公开状态。
  - `playing`：保留座位并标记 `connected=false`（不自动改人机、不代打）；房主离线时按 `room` 规则转给最小座位号在线真人。FR-07 不提供重连恢复；若该玩家当前需要出牌，房间会等待（响应窗口超时仍会自动过）；这是 FR-07 已知边界，FR-08 补齐重连、暂停、窗口与清理。
- 服务器重启/进程退出丢失所有活跃房间（内存房间，无数据库），文档与联机入口显著说明。
- 非房主/重复/并发命令全部在服务器单线程状态迁移内原子校验；两个玩家同时抢同一空座只有第一个 `joinRoom`/`selectSeat` 成功，另一个得到 `SEAT_TAKEN`。

## 3. 设计（怎么做）

### 3.1 服务端结构

- `apps/server/src/online/OnlineRoomController.ts`：不依赖 Colyseus/Express 的纯控制器，持有 `RoomState`、`sessionId → { playerId, seat }` 映射、`requestId` 去重记录、`revision`、调度器（`setTimeout`/`clearTimeout` 接口，可注入假实现）、`seedFactory`、`responseTimeoutMs`、`botRunner`；方法覆盖 join/leave/command 处理、机器人推进、响应超时、为每个座位生成 `{ publicState, playerView }` 与公开事件。所有规则迁移委托 `packages/room`，动作校验委托 `packages/core`，人机决策委托 `packages/ai`；每次迁移后 `assertValidRoomState`。
- `apps/server/src/rooms/MahjongRoom.ts`：Colyseus 0.18 适配层（`Room` 无泛型、`state = new MahjongRoomState()`、`messages` map、`onCreate`/`onAuth`/`onJoin`/`onLeave`/`onDispose`）：
  - `onCreate(options)`：校验/规范化创建者昵称；用 `presence`（`$mahjong_rooms`）生成唯一 6 位房间码并设置 `this.roomId = code`、`setPrivate(true)`；初始化控制器与 Schema。
  - `onAuth`：校验加入参数/房间可加入状态（`lobby`、有空位、昵称合法且未重名），预分配座位信息；`onJoin` 中通过控制器 `join`（`joinRoom`）原子入座；若并发生成冲突按 `SEAT_TAKEN`/剩余空座重试，无空座返回 `ROOM_FULL`；不把 `playerId` 暴露给其他客户端。
  - `onLeave(client, code)`：按 `client.sessionId` 找到 `playerId` 调用控制器 `disconnect`（委托 `leaveRoom`），同步状态；房间关闭/无连接时交由 Colyseus 生命周期清理并释放 presence 房间码；FR-08 在此改为 `onDrop`/`allowReconnection`。
  - 消息 `"command"` 作为 request 处理：解析/校验 `{ requestId, command }`，调用控制器，成功后把最新公开状态与各客户端私有视图写入 Schema（StateView），返回 `{ ok, requestId, revision }` 或错误；事件通过 `client.send`/`broadcast("event", ...)` 仅发送公开事件。
  - 定时器只用 `this.clock`（由控制器调度接口注入包装），不在模块级用全局定时器；`onDispose` 清理控制器定时器与 presence 注册。
- `apps/server/src/rooms/schema/MahjongRoomState.ts`：Schema 5.x builder（`schema()`/`t.*`）：
  - 公开根状态：`code`、`status`、`hostSeat`（`number`，无房主用 `-1`）、`seats`（`t.array(SeatSchema)` 固定 4 项，字段 `kind`/`name`/`connected`/`difficulty`，无 `playerId`/`botId`）、`round`、`nextDealerSeat`、`revision`。
  - 私有视图：独立 `SeatPrivateView`（`seat` + `viewJson: t.string().view()`）集合；`onJoin`/座位变化时 `client.view = new StateView()` 并只 `add` 该客户端自己座位对应的实例；控制器更新 `viewJson = JSON.stringify(getPlayerView(room.game, seat))`（大厅为 `null`/空串）。其他客户端的 `viewJson` 不进入该客户端序列化数据；根状态、消息、日志均不得出现 `GameState`/种子/牌墙。
  - 单 Schema 字段数远低于 63 上限；实现前用最小样例验证 `StateView` + `.view()` 对数组/map 私有字段的实际序列化与客户端读取（0.18 API 以技能/文档为准）。
- `apps/server/src/index.ts`：`defineServer({ rooms: { mahjong: defineRoom(MahjongRoom, options) }, express })`；保留 `GET /health`；配置 `WEB_ORIGIN` CORS（开发默认 `http://127.0.0.1:5173,http://localhost:5173`，生产同源默认不限制或读环境变量）；若 `apps/web/dist` 存在则同源静态托管 Web（`/tiles` 静态、`/` SPA fallback 到 `index.html`，不得拦截 `/health`、Colyseus matchmaking 与 WebSocket 路径）；`PORT` 默认 2567、`RESPONSE_TIMEOUT_MS` 默认 15000；导出创建服务器/房间类的工厂供测试注入 `seedFactory`、`responseTimeoutMs`、调度器、botRunner。
- 新增 `packages/protocol/src/index.ts`：导出协议版本、命令/回执/错误/公开状态/事件类型与消息名常量；不依赖本地包。客户端只认 `PROTOCOL_VERSION`，不匹配时在联机入口提示刷新。

### 3.2 客户端结构与接线

- `apps/web/src/online/`：`session.ts`（`createOnlineRoomSession(options?: { serverUrl?: string; clientFactory?: ... })` 实现 `OnlineRoomSession`）、`errors.ts`（`OnlineCommandError`、SDK/协议错误到中文文案映射：房间不存在/已满/已开始/连接失败/超时等）、`protocol.ts`（请求构造/响应校验/requestId 生成）、`url.ts`（解析/清除 `?room=CODE`、生成分享链接）、`index.ts`。
- `apps/web/src/App.tsx`：模式状态 `local | online-entry | online-room`；本地 session 生命周期保持 FR-06 行为（effect 创建/dispose）；进入联机入口时创建/持有 `OnlineRoomSession`（或首次创建/加入时创建），在线房间断开/离开回联机入口并清理；`?room=CODE` 解析后进入 `online-entry` 预填；不引入路由库。
- `OnlineEntryView.tsx`：联机入口 UI（昵称、创建/加入、错误/加载、返回单机）；新增 `OnlineRoomHeader`/`RoomShareBar`（房间码/链接/复制）与 `OnlineLobbyView` 包装（复用 `LobbyView` 并传在线属性）或扩展 `LobbyView` 可选项；确保本地模式渲染与 `data-testid` 不变。
- `ui/` 共享调整：`types.ts` 定义 UI 快照 `RoomViewSnapshot`/`PublicSeatView`；`viewModel`/`LobbyView`/`TableView`/`SettlementPanel`/`RecordsDialog` 参数改为共享类型并接收在线可选属性和通用异步命令回调；`RunCommand` 返回 `Promise<boolean>`；组件内点击处理 `void runCommand(...)`，按钮在命令在途/连接断开时禁用，避免重复提交；错误横幅继续统一显示中文消息。
- 复制链接：优先 `navigator.clipboard.writeText`，不可用时不崩溃（提示复制失败并允许长按/选中文本），复制成功短暂显示“已复制”；不引入额外依赖。
- 构建/开发：`apps/web` `VITE_SERVER_URL` 可选；默认开发 `http://127.0.0.1:2567`，生产默认 `window.location.origin`（同源）；`apps/server` 同源托管构建产物。`pnpm dev` 仍并行启动 Web + Server；`playwright.config.ts` 的 `webServer` 同时启动 server（`2567/health`）与 web（`5173`）。

### 3.3 测试策略

- **服务端控制器单测（Vitest，Node）** `apps/server/tests/onlineRoomController.test.ts`：注入假调度器/固定 seed/确定性 botRunner，覆盖：
  - 创建房间（房间码合法唯一/昵称校验）、join 自动入座、重名/满座/非大厅/非法房间码、选座与抢座原子冲突、补/删人机与难度、改名、房主权限（非房主所有管理命令 `NOT_HOST`）、手动 `transferHost`（目标非在线/非房主/成功）、2+2/3+1/4+0 开局、轮庄与多局；
  - 服务端人机推进（简单/普通、动作合法、异常/非法响应 `fallbackAction`、串行/单在途）、服务端种子不泄露、整局到 `settled`；
  - 请求幂等：同连接重复 `requestId` → `DUPLICATE_REQUEST` 不重复执行；畸形/未知命令 `INVALID_REQUEST`；伪造 `seat`/`playerId` 被忽略或拒绝；非本人回合/过期/非法动作由 core/room 拒绝；
  - 响应超时：真人响应窗口超时自动 `pass`、已响应不被覆盖、超时事件仅公开座位号、计时器在离开 claim/结算时清除、下一响应窗口重新计时；
  - 视图隔离：每个座位 `PlayerView` 只含自己手牌，不含牌墙/种子/他人手牌/`pendingClaims`；公开状态不含 `playerId`/`botId`/`game`；`revision` 单调递增；断线/离开与房主转交/房间关闭；`assertValidRoomState` 每一步成立。
- **协议/网络集成测试（Vitest，Node）** `apps/server/tests/onlineRoomNetwork.test.ts`：使用 `@colyseus/testing` 或临时监听端口的真实 Colyseus 服务器 + `@colyseus/sdk` 客户端（以实际 0.18 可用 API 为准）：
  - 真实 `create`/`joinById(code)`、自定义 roomId、`?room` 等价加入、房间不存在/满员/进行中拒绝中文错误；
  - 验证实际下发给客户端的状态：仅有公开状态 + 自己座位的 `viewJson`，其他座位 `viewJson`/隐藏字段不存在；两客户端可完成 2+2 开局和若干动作；
  - 非房主/伪造座位/重复 requestId/响应超时（短 `responseTimeoutMs`）端到端拒绝与自动过；
  - 3+1 与 4+0 可开局；可选同源静态资源冒烟。
- **Playwright E2E** `e2e/online-game.spec.ts`（`playwright.config.ts` 同时启动 server/web）：
  - 两个独立浏览器上下文（桌面 A + 手机横屏 844×390 B，或桌面+横屏）：A 在首页点“好友联机”→创建房间 → 显示房间码/链接；B 打开 `/?room=CODE` → 输入昵称加入（验证预填/错误可改）→ 双方大厅实时显示彼此；各自选座、A 补 2 简单人机 → A 开始 → 两页进入牌桌，各自看到自己的手牌与对手隐藏信息 → 用可见 UI 通用循环（胡优先、响应过、选牌出牌）双方推进至结算 → 两页都显示同一结算（标题/番种/分数一致）→ A 回大厅、B 看到回到大厅（等待房主提示消失/可再开局）；全程无页面错误/横向溢出，手机横屏关键控件 ≥44px；可断言两页 DOM 不出现对方手牌按钮/暗牌。
  - 联机错误/入口：非法房间码/不存在房间/房间满员或进行中加入显示中文错误；`?room=CODE` 预填不自动加入；本地原 E2E（20 个）继续通过。
- **回归/质量门**：既有 216 个 Vitest、20 个 Playwright 全部通过；`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿；构建产出服务端可运行与 Web 静态资源（含 Worker/42 张牌面）。

## 4. 任务拆分

- [x] 新增 `packages/protocol` 协议类型/错误码/消息常量（无本地依赖）；更新 `apps/server`/`apps/web` 依赖（`@colyseus/sdk@0.18.10`、工作区包、测试用 `@colyseus/testing@0.18.6`）。
- [x] 实现 `OnlineRoomController`（房间/玩家映射/命令/revision/请求去重/服务端人机/响应超时/离开关闭/视图快照），并完成控制器单测。
- [x] 实现 Colyseus `MahjongRoom` + `MahjongRoomState`（房间码自定义 roomId + presence、private 房间、Schema 公开状态 + StateView 私有 PlayerView、messages command/event、onCreate/onAuth/onJoin/onLeave/onDispose、clock 定时器、错误映射）。
- [x] 服务端入口：`defineServer` 注册房间、`/health`、CORS/环境变量、测试注入工厂、可选同源静态托管 `apps/web/dist`；`apps/server/tests/onlineRoomNetwork.test.ts` 网络/隔离/超时/人数组合测试。
- [x] 实现 `apps/web/src/online/`（OnlineRoomSession、协议请求/ack/revision 等待、错误映射、`?room` 链接/复制、URL 清理、dispose、连接断开状态）。
- [x] UI：抽共享 `RoomViewSnapshot`/异步 `RunCommand`；新增联机入口与在线大厅/分享/复制/离开/转让房主/非房主限制；牌桌在线顶栏/离开/非房主结算等待提示/连接断开提示；保持本地模式与既有 `data-testid`/E2E 兼容。
- [x] E2E：新增 `e2e/online-game.spec.ts` 双上下文 2+2 整局、链接加入、错误、手机横屏；更新 `playwright.config.ts` 同时启动 server/web；适配/回归既有 E2E。
- [x] 文档同步：PRD FR-07 状态、`docs/API.md`（在线协议/错误码/事件/状态字段）、`docs/ARCHITECTURE.md`（在线房间结构/StateView/控制器/静态托管）、`docs/OPERATIONS.md`（开发/构建/环境变量/同源部署/排障）、`README.md`、`CHANGELOG.md`、规格勾选计划进度；跑质量门并写 `.tmp/acceptance-fr07-2026-12-17.md`，提交用户验收（真实双设备人工联机验收留待用户）。

## 5. 验收标准

1. **建房/加入/链接**：首页可进入联机入口；创建房间生成合法唯一 6 位房间码，显示分享链接/复制按钮；第二浏览器用房间码或 `/?room=CODE` 链接加入；昵称/房间码错误、房间不存在、满员、非大厅加入均有中文错误；`?room=CODE` 预填且不自动加入。
2. **实时大厅与权限**：两/三/四客户端大厅实时看到加入/离开/选座/补删人机/难度/改名/房主变化；房主可补/删人机、改难度、开始、转让房主；非房主控件禁用/隐藏，服务端拒绝非房主命令（`NOT_HOST`）；2 真人 + 2 人机、3 真人 + 1 人机、4 真人 + 0 人机均可开局；开局后禁止选座/补删人机。
3. **权威校验与抢座**：客户端动作与房主操作经服务端 `packages/room`/`packages/core` 校验；伪造 `seat`/`playerId`、非本人回合、非法/过期动作、重复 `requestId`、畸形请求均被拒绝并返回可识别错误码/中文消息；同时抢同一空座只有一人成功（另一人 `SEAT_TAKEN`）；服务端种子不外泄。
4. **信息隔离**：实际下发/可观察的每个客户端数据只包含公开房间状态与自己座位的 `PlayerView`；不含对手手牌、牌墙顺序、种子、`rngState`、`pendingClaims`、其他座位 `viewJson`、他人 `playerId`/`botId`；牌局结束才公开 `revealedHands`/结算。
5. **整局与结算**：2 真人 + 2 人机可在线上完成一整局到结算（双方看到一致结果/番种/分数）；房主“回大厅”后双方回到保留座位/人机/局数/下一庄的大厅，可再开下一局且轮庄正确；服务端人机经合法动作推进并能响应/过/胡/杠等。
6. **响应超时**：在线响应窗口默认 15 s（可配置/测试注入），有人不响应时服务端自动代其 `pass` 并广播公开超时事件，不阻塞牌局；已响应座位不被覆盖；非响应阶段无计时器泄漏。
7. **联机入口/在线 UI**：联机入口、在线大厅、在线牌桌、结算复用 FR-06 视觉与交互；房间码/链接/复制、离开房间、非房主等待提示、连接断开提示工作正常；桌面与手机横屏无横向溢出、关键控件 ≥44px、竖屏大厅可滚动/对局显示横屏提示；本地模式既有流程不回归。
8. **断线/关闭边界（FR-07）**：主动离开或断开连接按房间规则释放座位（lobby/settled）或标记离线并转交房主（playing）；最后真人离开大厅/结算房间关闭并释放房间码；服务器重启丢房间在文档/入口说明；不提供重连（FR-08）。
9. **质量门**：`pnpm check`（既有 216+ 新增服务端/协议单测与网络测试全绿）、`pnpm build`（Web 静态资源 + server 可运行）、`pnpm test:e2e`（既有 20 + 新增 online E2E 全绿）；`docs/specs/online-rooms.md`/PRD/API/ARCHITECTURE/OPERATIONS/README/CHANGELOG/计划同步；无 FR-08 重连令牌/重连 UI 或 P2/P3 占位。
10. **人工验收（需用户确认）**：用户与至少一名真实同学用两台设备/两个浏览器完成一局“2 真人 + 2 人机”在线对局（建房间/链接加入/选座/补人机/整局/结算/回大厅），确认联机可玩、信息不可偷看、手机横屏可用；自动化测试不替代该项。

## 6. 风险 / 待定（请在审核时提出修改）

1. **FR-07 包含最小服务端人机执行**：PRD 验收要求 2+2 在线完成整局，因此本 FR 直接接入 `@mahjong/ai` 跑服务端人机；FR-08 聚焦重连令牌/座位保留/暂停/清理/重连 UI，不在两处重复实现 AI。是否接受这个拆分？
2. **入座交互**：创建者自动坐默认座位 0；加入者自动坐最小空座，进入大厅后可点击空座换座；链接先预填房间码再点加入（不自动用默认昵称入座）。是否接受，或希望加入前先选座？
3. **同步方案**：公开房间状态用 Colyseus Schema 实时同步；自己的 `PlayerView` 以 JSON 字符串存于每座位私有 Schema 字段并用 `StateView` 只对本人可见（保证公开状态与私有视图同一 patch 原子到达），不使用全量 `GameState` 同步。实现前会先验证 0.18 `StateView` + builder 行为。是否接受？
4. **超时口径**：响应窗口默认 15 s 超时自动过，不做倒计时 UI/不自动替真人处理非响应阶段；超时广播公开事件 `claimTimeout`；`RESPONSE_TIMEOUT_MS` 可配置。是否接受？
5. **部署与开发连接**：开发期 Web 5173 连接 Server 2567（`VITE_SERVER_URL`，默认开发地址；服务端按 `WEB_ORIGIN` 开 CORS）；生产默认同源并支持 server 托管 `apps/web/dist`；`pnpm test:e2e` 同时启动 server + web。是否接受？
6. **断线边界**：FR-07 不做重连（刷新/断开回到联机入口或按离开处理，playing 中座位保留/超时自动过，房间可能等待）；FR-08 再做重连令牌、60 s 窗口、暂停与清理 UI。是否接受先交付 FR-07 再迭代 FR-08？

## 7. 实现与自验收记录（2026-12-17）

- **实现**：新增 `packages/protocol/src/index.ts`（协议版本、命令/回执/错误码/公开状态/事件与负载校验）；`apps/server/src/online/OnlineRoomController.ts`（房间/会话映射、命令委托、requestId 去重、revision、服务端人机、响应超时、离开/视图快照）、`apps/server/src/rooms/MahjongRoom.ts` + `schema/MahjongRoomState.ts`（Colyseus 0.18 适配、房间码自定义 roomId + presence 唯一注册、private 房间、Schema 公开状态 + 每会话 `StateView` 私有 `seat`/`json` 视图槽位、command/event 消息、clock 定时器）、`apps/server/src/server.ts`（defineServer、`/health`、`WEB_ORIGIN` CORS、`WEB_DIST` 默认同源静态托管与 SPA fallback、配置注入工厂）；`apps/web/src/online/`（`OnlineRoomSession`、`OnlineFlow`、URL/错误映射）与 `ui/OnlineEntryView.tsx`/`OnlineRoomView.tsx`，`ui/types.ts` 共享 `RoomViewSnapshot`/`UiPublicSeats`，`RunCommand` 泛化为异步；`LobbyView`/`TableView`/`SettlementPanel`/`SeatPanel` 在线属性与房主/非房主分支；`playwright.config.ts` 同时启动 server 与 web。
- **与规格的落地差异（不改变契约）**：
  - 私有 `PlayerView` 使用固定 4 个会话槽位（`PrivateSeatView { seat, json }` 两字段均 `.view()`），客户端扫描唯一可见槽位获得自己的 `seat` 与 `json`；座位变更通过更新同一槽位的 `seat/json` 完成，无需重建 `StateView`；其他槽位在客户端解码为 `{}`。
  - 房间码由 server 在 `onCreate` 生成并注册 `$mahjong_rooms`；加入流程在 `onAuth` 预检（协议版本/昵称/大厅/空座/重名）并在 `onJoin` 通过控制器原子入座；错误以中文消息经 Colyseus 连接错误返回，客户端 `mapJoinError` 映射为协议错误码。
  - 额外实现（规格允许的部署/开发支撑）：`apps/server` 默认同源托管 `apps/web/dist`；`@colyseus/testing@0.18.6` 用于网络集成测试；`apps/web` 联机辅助单测 5 个；在线对局结算不写本地记录（`showRecordNote=false`）。
- **自动化证据**：`pnpm check` 通过（26 个测试文件 / 236 个测试：core 93、ai 52、room 26、apps/web 49、apps/server 15、version 1；新增控制器 10、网络 5、联机辅助 5）；`pnpm build` 通过（主包 553.21 kB / gzip 173.62 kB，含 `@colyseus/sdk`，触发 Vite >500 kB 提示；worker 62.07 kB；42 张牌面）；`pnpm test:e2e` 32 项中 23 passed / 9 skipped（桌面工程运行在线 3 项：双浏览器 2+2 整局/结算/回大厅/转让房主、联机入口错误、重名加入；其余项目跳过在线用例；既有 20 项本地/视觉全绿）；生产同源探针确认 `pnpm build` 后 server 单端口托管 `/`、`/?room=ABCDEF`、`/health`、`/tiles/1m.png` 并可用同源在线会话创建房间、无页面错误。
- **自检边界**：FR-07 不实现重连令牌/断线重连/60 s 重连窗口/无真人定时清理（FR-08）；`OnlineRoomController` 在游玩中真人断线后保留座位并标记离线、不自动代打，若该玩家需要出牌可能等待（响应窗口超时仍会自动过）；服务器重启丢失全部活跃房间。真实双设备/两个浏览器人工联机验收（PRD §6.1 第 8 项）待用户执行确认；开发/生产均无数据库/Redis，房间码单进程内存有效。

