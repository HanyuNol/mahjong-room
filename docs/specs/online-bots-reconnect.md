# 功能规格：在线人机与断线重连（FR-08）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实双设备人工确认　·　关联 PRD：FR-08　·　分支：feature/online-bots-reconnect
> 归属阶段：P1（MVP）　·　依赖：FR-05（AI）、FR-07（在线房间、Colyseus `MahjongRoom`/`OnlineRoomController`、服务端人机最小链路）　·　下游：M6 MVP 收口/发布
> 后续兼容说明：FR-13 起在线协议版本升至 2，新增公开 `ruleConfig`/`setRuleConfig` 与 `BotRequest.minFan`，重连/刷新保留当前房间规则；详见 `docs/specs/rule-variants.md` 与 API 3.7。

## 1. 背景与目标

FR-07 已交付在线好友房间、服务端权威、按座位 `PlayerView`、最小服务端人机执行与 15 s 响应超时；但断线/刷新目前按普通离开处理：页面一刷新就失去座位与手牌，离线座位无法安全恢复，既没有 ≥128 bit 重连令牌，也没有重连窗口、暂停/清理与房主主动结束房间。本 FR 在 FR-07 基础上补齐标准国标麻将在线对局的**可靠断线重连与房间清理**：

- 真人玩家加入时获得服务端生成的不可猜测重连令牌（≥128 bit）；浏览器仅在本标签页保存（`sessionStorage`），刷新页面或网络中断后在重连窗口内恢复**同一座位、同一手牌与当前合法操作**；其他玩家实时看到离线→在线。
- 断线保留座位与牌局状态（不自动转人机、不 AI 代打）：轮到自己非响应操作时房间等待其重连；响应窗口仍按 15 s 超时自动过（离线玩家同样被自动过）；房主掉线时按房间规则自动转交，原房主重连不自动拿回。
- 重连窗口默认 60 s（可配置）；窗口过期后旧令牌失效并返回 `RECONNECT_EXPIRED`：大厅/结算释放离线座位（必要时转交房主或关闭房间）；对局中保留离线座位但不允许旧令牌重连，其他玩家可等待或由房主结束房间；“无真人连接”超过清理时间后自动关闭房间并释放房间码。
- 房主可在任意非关闭阶段主动“解散房间”（页面内二次确认），所有客户端收到公开 `roomClosed` 事件并看到房间已关闭，返回联机入口。
- FR-07 已实现的服务端人机执行继续保留并纳入回归：本 FR 不新增 AI 难度/策略、**不允许**用 AI 接管掉线真人，也不引入自动出牌倒计时/托管；“在线人机”在本 FR 为保留/验证现有服务器人机链路（合法动作、异常/非法响应 `fallbackAction`、不因断线玩家替其行动）。

不在范围：账号登录、跨设备/跨浏览器恢复（令牌只在当前标签页会话存储，不跨设备同步）、多实例/Redis 会话、P2 托管/AI 代打、P2/P3 任何占位能力。

## 2. 需求（要什么）

### 2.1 重连令牌与身份

- **令牌强度与生成**：每次真人成功加入或成功重连时，服务端用加密安全随机数生成新的不透明令牌（24 字节随机数 → 32 字符 base64url，192 bit；测试可注入 `tokenFactory` 以验证轮换/过期，但禁止弱随机）；令牌不得由 `Math.random`/可预测 id 生成，也不得写入日志、错误消息、公开状态或广播事件。
- **服务端保存**：`OnlineRoomController` 维护 `playerId ↔ { token, connected, reconnectTimer, expired }`（仅内存）；`playerId` 仍是服务端内部身份，不暴露给其他客户端。令牌只在成功加入/重连后通过该客户端**自己的私有 Schema 字段**下发（`PrivateSeatView` 新增 `reconnectToken: t.string().view()`，仅本人 StateView 可见；公开 Schema 不含令牌）。连接断开后服务端保留该玩家记录与令牌直到窗口结束/主动离开/房间关闭。
- **令牌轮换与单次使用**：每次重连成功立即生成新令牌、令旧令牌失效（旧令牌再次使用返回 `RECONNECT_EXPIRED`）；主动离开、房间解散、窗口过期、重连失败（不匹配）都使令牌失效并清理。
- **浏览器保存**：`OnlineRoomSession` 从自己的私有视图读取 `reconnectToken`，写入 `sessionStorage` 键 `mahjong.online.resume`（JSON `{ roomCode, reconnectToken }`；访问异常/不可用时安全降级为仅当前会话可重连，不阻塞游戏）；令牌不进入 `OnlineRoomSnapshot`/DOM/日志。成功重连后立即保存轮换后的新令牌；主动离开房间、房间被解散、重连过期/失败或返回单机时清除记录。
- **重连握手**：客户端使用新的 SDK 连接调用 `client.joinById(roomCode, { reconnectToken, protocolVersion })`；服务端 `onAuth` 若检测到 `reconnectToken` 则走 `controller.previewReconnect(token)`（**不**要求房间处于 lobby/有空座/昵称），返回内部 auth `{ reconnect: true, name, token }`；`onJoin` 检测到 `auth.reconnect` 后调用 `controller.reconnect(client.sessionId, auth.token)` 绑定新会话到原 `playerId`/座位/令牌记录，不调用 `joinRoom`。无效/不匹配/过期令牌返回 `RECONNECT_EXPIRED`（中文消息“重连已过期或令牌无效，请重新加入房间”），不得泄露令牌内容。
- **旧会话清理**：重连时若旧会话仍存在映射，先解除旧会话映射（旧连接后续命令按 `PLAYER_NOT_FOUND` 拒绝），新会话独占该 `playerId`；服务端广播 `connected=true`、更新 revision 并下发该座位最新 `PlayerView`（同一 `playerId`/座位/手牌/分数）。

### 2.2 断线（非自愿）与主动离开的区分

- **主动离开/ consented close**：
  - 显式 `leaveRoom` 命令或客户端调用 `room.leave()`（CloseCode 4000）以及房间解散/过期清理走**永久离开**：清除重连令牌与计时器；调用 `packages/room.leaveRoom`（大厅/结算释放座位并转交房主、无真人时 `closed`；进行中保留座位但标记离线、不自动 AI 托管）；客户端清除 `sessionStorage` 重连记录。
  - 主动离开后旧令牌不可再用于重连（服务端返回 `RECONNECT_EXPIRED` 或 `PLAYER_NOT_FOUND`）。
- **非自愿断线（drop）**：连接异常关闭（浏览器刷新/关闭、网络中断等，非 consented）时，服务端在 `onDrop`（或按 Colyseus 0.18 生命周期识别非 consented close）调用 `controller.disconnect(sessionId)`：
  - 释放该会话占用的私有视图槽位，但不释放其房间座位、不删除 `playerId`/令牌记录；
  - 调用 `packages/room.setHumanConnected(state, playerId, false)`（本 FR 将 `setHumanConnected` 扩展为 `lobby` 也可用：保留座位、`connected=false`、若为房主则转给座位号最小的其他在线真人；原房主重连不自动拿回房主）；
  - 启动该玩家的重连窗口计时（`reconnectWindowMs`，默认 60000 ms）；`revision` 递增并同步公开状态（`seats[seat].connected=false`）；其他客户端 UI 立即显示“离线”。
  - 对局中：若当前行动座位/待响应座位是该离线真人，房间自然暂停在该玩家（不产生自动动作）；响应窗口（`claim`）计时继续保持并在超时后自动过（见 §2.4）；不自动转人机/不 AI 代打。
- **房间保持**：Colyseus 房间设置 `autoDispose = false`，在仍有离线待重连玩家时即使暂无在线连接也不自动销毁；由重连窗口/清理计时器和显式关闭逻辑负责销毁并释放 presence 房间码。
- 客户端若在同一页面内连接中断，`OnlineRoomSession` 自动进入重连流程（§2.5），不把旧 SDK 自动重试当作授权通道（`room.reconnection.enabled = false`，由应用令牌重连）。

### 2.3 重连窗口、过期与清理

- **窗口配置**：服务端 `RECONNECT_WINDOW_MS`（默认 60000 ms，`MahjongRoomConfig.reconnectWindowMs`/控制器选项注入，测试可用假调度器）；客户端重试总时长默认不短于 60 s（可注入/配置），以服务端过期错误为最终依据。
- **窗口内重连成功**：恢复 `connected=true`（座位/房主/手牌/分数/当前阶段/合法动作全部保持一致）、取消窗口计时、轮换令牌、清除“等待重连”状态；若该玩家是当前行动者，牌局继续；其他客户端看到在线；不重发已经结算/已完成的历史动作。
- **窗口过期**：
  - 服务端将令牌标记失效（不可再用于重连，返回 `RECONNECT_EXPIRED`），触发公开清理：
    - `lobby` / `settled`：调用 `room.leaveRoom(state, playerId)` 永久移除该座位（转交房主；若无真人则房间 `closed` 并销毁）；若还有其他在线真人，大厅/结算继续可用。
    - `playing`：保留离线座位（`playing` 不变量要求 4 座非空；不自动转人机/不代打），清除令牌/玩家会话记录并停止等待该玩家重连；牌局若轮到其他玩家/尚未到该座位可继续，若卡在该离线座位则等待其他玩家操作或由房主解散房间；若之后该玩家再尝试用旧令牌连接返回 `RECONNECT_EXPIRED`。
  - **无真人连接清理**：房间没有任何 `connected=true` 真人时启动清理计时（`emptyRoomCleanupMs`，默认 60000 ms，独立可配）；期间任一真人重连成功/新真人加入（仅 lobby 有空位时）则取消清理计时；到期仍无在线真人时销毁房间（断开所有留存连接/释放 presence 房间码），不改变“服务器重启丢失房间”的边界。
- **房主解散房间**：新增 `dissolveRoom {}` 命令（协议命令，房主专用，任意非 `closed` 状态可用；非房主 `NOT_HOST`、closed `ROOM_CLOSED`）；`@mahjong/room` 新增纯命令 `dissolveRoom(state, actorPlayerId)` 将状态置为 `closed`（清空座位/`hostSeat=null`/`game=null`，满足 `assertValidRoomState`）；控制器提交状态后广播公开事件 `{ type: "roomClosed", reason: "host_dissolved" }`，适配层在消息送出后安全断开所有连接并销毁房间、释放房间码；客户端显示“房间已关闭”并清除本地重连记录、返回联机入口。无真人清理销毁时同样广播 `{ type: "roomClosed", reason: "abandoned" }`（如仍有连接，例如只剩离线占位但实际无连接时为无害空广播）。

### 2.4 响应超时与离线玩家

- 保持默认 15 s 响应超时；`claim` 阶段存在未响应的合格座位（**包含离线真人**）时仍开启/保持同一个响应窗口计时器；到点后对所有未响应合格座位自动执行 `pass`：
  - `@mahjong/room` 新增纯命令 `autoPassClaim(state, seat)`（仅允许 `playing`/`claim`/合格且未响应座位提交 `claim.pass`，不要求 `connected=true`，仍由 `packages/core` 校验动作；人机与在线真人已响应座位不重复处理并符合既有规则）；控制器超时使用它（替代/补充原对有连接真人的 `submitGameAction` 路径），通过后更新状态、revision 并广播公开 `{ type: "claimTimeout", seat }`。
  - 离线玩家在窗口内重连后不应再被当作超时对象；已响应/已自动过的座位不被覆盖；离开 `claim` 阶段清除计时器。
- 非响应阶段（`discard`）离线玩家当前回合不设倒计时/不代打，房间停在该玩家；其他玩家看到“等待 座位 X 重连…”状态提示（可派生：`currentSeat` 对应公开座位 `connected=false`），不做自动动作。离线玩家禁止通过任何命令提交动作（`PLAYER_DISCONNECTED`/`PLAYER_NOT_FOUND`）。

### 2.5 客户端重连与恢复 UI

- **OnlineRoomSession 新增能力**：
  - 接口新增 `reconnect(roomCode: string, reconnectToken: string): Promise<void>`（页面刷新/自动恢复用）与 `dissolveRoom(): Promise<void>`；内部新增 `reconnectToken` 私有字段与 `reconnectLoop`；`OnlineRoomSnapshot` 扩展 `connectionState: 'idle'|'connecting'|'connected'|'reconnecting'|'expired'|'disconnected'|'closed'`（可选 `closedReason`/`roomCode` 保留用于过期后返回入口预填）；快照不暴露令牌。
  - 初次 `createRoom`/`joinByCode` 成功后从自己私有视图读取 `reconnectToken` 并写入 `sessionStorage`；若加入失败/主动离开/解散/过期则清除。
  - **页面刷新/重新打开 `?room=CODE`**：`OnlineFlow` 在挂载时读取 `sessionStorage` 的 resume 记录；仅当 URL 的 `?room=CODE` 与记录 `roomCode` 一致时，创建会话并自动调用 `reconnect(roomCode, token)`（延迟到 effect 稳定时机执行，避免 React StrictMode 重复消耗单次令牌），显示“正在恢复房间连接…”加载态；成功后进入在线房间（大厅/牌桌/结算保持原状态）；失败（`RECONNECT_EXPIRED`/连接失败）清除记录并在联机入口预填房间码 + 错误横幅（“重连已过期或令牌无效，请重新加入房间”）。
  - **页面内连接中断自动重连**：SDK 连接意外断开时（`onDrop`/非 consented 异常 `onLeave`，旧 SDK 自动重连已禁用）立即将 `connectionState='reconnecting'`、拒绝在途请求/等待者，保留当前快照；按退避间隔（约 0.5s→1s→2s→4s 封顶，直到服务端返回过期或客户端重连总时长约 60s）反复尝试 `joinById(roomCode, { reconnectToken })`；成功则换用新 SDK 连接、恢复监听/等待初始状态、保存轮换令牌、`connectionState='connected'`，界面无缝恢复；服务端返回过期或客户端超时后清除记录、`connectionState='expired'`，界面显示“重连已过期，请重新加入房间”并允许返回联机入口（保留可用的原房间码预填）。重连期间收到 `roomClosed` 事件或 `status==='closed'` 则转为 `'closed'`（房间已关闭提示），不继续重试。
  - **主动离开/解散**：`leaveRoom()` 发送 `leaveRoom` 后关闭连接并清理 token/计时器；`dissolveRoom()` 发送命令并等待/处理 `roomClosed`/连接关闭；`dispose()` 幂等清理所有计时器、监听与在途重试；`room.reconnection.enabled = false` 防止 SDK 旧机制干扰。
  - **命令一致性**：重连后旧 `requestId` 去重集合按新会话/服务端连接重新计算（服务端按会话记录）；重连成功前发出的请求全部以 `CONNECTION_ERROR`/`RECONNECT_EXPIRED` 失败，不自动重放业务命令（避免重复动作）；重连成功后用户可继续操作当前 `PlayerView.legalActions`。
- **UI**：
  - `OnlineRoomView`：`connectionState='reconnecting'` 时显示不遮断牌桌/大厅的覆盖提示“连接中断，正在重连…”（可保留最后快照但是只读/禁用操作，或显示全屏重连卡片；不显示令牌）；`'expired'` 显示“重连已过期，请重新加入房间”与“返回联机入口”（`data-testid="online-reconnect-expired"`）；`'closed'`/`status='closed'` 显示“房间已关闭/房主已解散房间”与返回入口；已保存的离线/在线座位仍展示“离线/在线”标记。
  - 在线大厅与牌桌对房主新增“解散房间”按钮（`data-testid="dissolve-room"`，非房主隐藏）；点击后页面内二次确认（`data-testid="dissolve-confirm"` / `dissolve-cancel`，不使用浏览器 `confirm()`）；确认后调用 `session.dissolveRoom()`；房间关闭后所有客户端清除本地记录并回到联机入口（预填原房间码可保留）。
  - 牌桌阶段状态提示：当 `playing` 且当前行动/等待座位是离线真人时，显示“等待 座位 X 重连…”（`getTableStatus` 纯函数扩展，`aria-live` 保留）；离线玩家自己的会话处于重连层，不渲染可操作牌桌。
  - 原有本地模式、本地记录、联机入口/大厅/牌桌/结算全部行为与 `data-testid` 保持兼容；在线房间仍不写本地对局记录。
- **存储边界**：使用 `sessionStorage`（不写 `localStorage`/不跨标签页共享）；若存储不可用/抛异常则重连仅限当前内存会话（页面刷新无法恢复），但不阻塞游戏并安全降级；多标签页各自持有不同令牌互不覆盖。

### 2.6 协议、房间状态机与 Schema 变更

- `packages/protocol`：
  - `RoomJoinOptions` 增加 `reconnectToken?: string`；
  - `RoomCommand` 增加 `{ type: 'dissolveRoom' }`；
  - `ServerEvent` 增加 `{ type: 'roomClosed'; reason: 'host_dissolved' | 'abandoned' }`；
  - `ProtocolErrorCode` 增加 `RECONNECT_EXPIRED`（消息中文，不包含令牌）；
  - `parseRoomCommand` 接受 `dissolveRoom`；其余线上负载格式不变。
- `packages/room`：
  - `setHumanConnected` 允许 `lobby`（保持 playing/settled 原有行为；closed 仍 `ROOM_CLOSED`），大厅离线保留座位并更新 `connected`、必要时转移房主；
  - 新增 `dissolveRoom(state, actorPlayerId)`（仅房主、非 closed、任意阶段；返回 closed 状态与事件；不修改入参）；
  - 新增 `autoPassClaim(state, seat)`（仅 `playing`/`claim`/pending 合格且该座位未响应；应用 `claim.pass` 并保持 `settled`/`nextDealerSeat` 等既有收尾逻辑；不要求 connected）；
  - 更新 `assertValidRoomState`（如 closed 不变量已允许空座位；新增行为测试；不增加可变占位字段）。
- `apps/server` Schema：`PrivateSeatView` 增加 `reconnectToken: t.string().default('').view()`（仅本人可见；公开 Schema 字段不变）；`MahjongRoomConfig`/`server.ts` 增加 `reconnectWindowMs`、`emptyRoomCleanupMs`、`tokenFactory`（测试注入）、`onDisposeRequested` 适配；环境变量 `RECONNECT_WINDOW_MS`（默认 60000）、`ROOM_CLEANUP_MS`（默认 60000）。
- 保持 `@colyseus/core` 的 `allowReconnection` **不使用**：Colyseus 默认 `reconnectionToken` 是 nanoid(9)（不足 128 bit），且自动重连绕过应用层校验；本 FR 统一走应用令牌 + `joinById(..., { reconnectToken })`，服务端不再调用 `allowReconnection`，`onDrop`/`onLeave` 按 §2.2 区分处理，`autoDispose=false` 由清理/解散逻辑显式销毁房间。

## 3. 设计（怎么做）

### 3.1 服务端控制器（`apps/server/src/online/OnlineRoomController.ts`）

- 扩展选项：`reconnectWindowMs`（默认 60000）、`emptyRoomCleanupMs`（默认 60000）、`tokenFactory`（默认 `randomBytes(24).toString('base64url')`）、`onDisposeRequested?: (reason: 'host_dissolved' | 'abandoned' | 'closed') => void`；仍注入 `scheduler`/`seedFactory`/`playerIdFactory`/`botRunner`/`responseTimeoutMs`。
- 新内部结构：
  - `players: Map<playerId, { token: string | null; disconnected: boolean; expired: boolean; reconnectTimer: unknown | null }>`（玩家离开/清理时删除）；
  - `sessionToPlayer`/`playerToSession`（同一时刻一个活动会话映射；重连替换旧映射）；
  - `emptyRoomCleanupTimer`；`roomClosedRequested` 防重复。
- 方法：
  - `join`：保留现有创建/加入逻辑；为玩家生成初始令牌写入记录；令牌经 `getReconnectTokenForSession(sessionId)` 暴露给适配层写入私有 Schema（不进 `getPublicState`）。
  - `disconnect(sessionId)`（非自愿断线）：移除该 session 映射（不调用 roomLeaveRoom）；若玩家存在且房间未关闭：标记 `disconnected=true`，调用 `room.setHumanConnected(state, playerId, false)`（提交状态/revision/onChange）；启动 `reconnectTimer = scheduler.setTimeout(expire, reconnectWindowMs)`；若当前无任何 `connected=true` 真人则启动/保持 `emptyRoomCleanupTimer`；同步 claim 计时器/机器人（机器人不得替离线玩家行动；响应窗口计时器保持/按 §2.4 计划）。
  - `expirePlayer(playerId)`：重新校验仍离线且未重连；清除令牌（标记 `expired=true`，保留/清除记录便于返回 `RECONNECT_EXPIRED`）；lobby/settled 调用 `room.leaveRoom` 移除座位并提交（若 `closed` 请求适配层销毁并释放房间码；若还有其他在线者继续）；playing 保留离线座位、仅清除令牌/记录；取消该玩家计时器；按需重新评估空房清理。
  - `previewReconnect(token: unknown)` / `reconnect(sessionId, token)`：校验字符串令牌、查找匹配的 `disconnected && !expired` 玩家与未关闭房间；不匹配/过期/重复在线使用统一抛 `OnlineRoomError('RECONNECT_EXPIRED', '重连已过期或令牌无效，请重新加入房间')`（绝不回显令牌）；`reconnect` 解除旧 session 映射（若有）、清除重连计时器/空房清理计时器、轮换新令牌、`disconnected=false`、`setHumanConnected(true)` 提交（lobby/playing/settled）、绑定新 session、返回座位；确保 `onChange` 同步该玩家新私有视图（含新令牌）。
  - `dissolveRoom(sessionId/playerId)`：调用 `room.dissolveRoom`，提交 closed 状态并广播 `roomClosed { reason:'host_dissolved' }`；通过 `onDisposeRequested('host_dissolved')` 由适配层延迟安全断开并销毁（保证命令 ack/事件尽量送达）。
  - `leave(sessionId)`（永久离开/consented）：清除该玩家令牌/重连计时器/空房计时器评估、映射与 `room.leaveRoom`；保持 FR-07 语义。
  - `checkEmptyRoomCleanup()`：统计 `connected=true` 真人数；为 0 时启动计时（已启动不重复），计时到且仍为 0 时触发 `onDisposeRequested('abandoned')` 并广播 `roomClosed { reason:'abandoned' }`；有在线真人/新玩家加入时取消。
  - `getPublicState()`/`getViewJsonForSeat()` 不变（不包含令牌）；新增 `getReconnectTokenForSession(sessionId): string` 与 `getSessionState` 供适配层；`dispose()` 清理所有重连/空房/机器人/claim 计时器与玩家记录（不记录令牌日志）。
- 机器人与响应超时：`currentClaimPlan` 统计条件从“在线未响应真人”改为“所有未响应合格真人（含离线）”，保证离线响应也走 15 s 自动过；超时循环改用 `room.autoPassClaim(nextState, seat)`（无需 connected 检查）；非 claim 阶段离线玩家回合无任何自动动作，机器人调度只在人机座位有合法动作时进行。其余机器人行为与 FR-07 相同（`handleBotRequest`/`fallbackAction`/派生种子/串行）。

### 3.2 Colyseus 适配层（`apps/server/src/rooms/MahjongRoom.ts`）

- `autoDispose = false`，`maxClients = 4` 保持；`onCreate` 配置注入（含 `tokenFactory`/窗口/清理时长）、注册 `onDisposeRequested`：收到后 `this.clock.setTimeout(() => { void this.disconnect(); }, 80)`（避免早于最后 ack/事件；重复请求只调度一次）。
- `onAuth(client, options)`：校验 `protocolVersion`；若 `options.reconnectToken` 为字符串（非空）：调用 `controller.previewReconnect(token)` 成功返回 `{ reconnect: true, token, name }`，失败抛中文 Error（`OnlineRoomError.message` 不含令牌）；否则按 FR-07 走 `previewJoin` 返回 `{ reconnect: false, name }`。若 `reconnectToken` 字段存在但类型非字符串 → 抛错误（视为非法重连请求）。
- `onJoin(client, options, auth)`：分配/绑定私有 `StateView` 槽位（沿用 FR-07 槽位池；离线旧槽位已释放）；若 `auth.reconnect` 调 `controller.reconnect(client.sessionId, auth.token)`，否则 `controller.join(client.sessionId, name)`；失败释放槽位/清理 view 并抛中文错误；`syncState()` 写入公开状态与所有在线槽位私有视图（含各自 `reconnectToken`）。
- `onDrop(client, code)`：`droppedSessions.add(client.sessionId)`；释放该会话私有视图槽位（`client.view?.clear/dispose` 或 release 后 sync），调用 `controller.disconnect(client.sessionId)`（保留座位/令牌/计时）；`syncState()`。
- `onLeave(client, code)`：若 `droppedSessions.delete(sessionId)` 为真，说明 Colyseus 在 `onDrop` 之后按生命周期回调 `onLeave`，这里不重复永久离开，仅 return；否则为 consented/显式关闭（或加入失败清理）→ 释放槽位、`controller.leave(sessionId)`（永久离开，清除令牌）、`syncState()`；若房间已关闭/需销毁，由控制器 `onDisposeRequested` 调度 → `onDispose` 清理控制器定时器/玩家与令牌映射、`presence.srem` 释放房间码；不调用 `allowReconnection`。
- 其它（房间码 presence 唯一注册、Schema 公开状态、`command` request/response、`event` 广播、FR-07 私有视图槽位、时钟包装）保持不变；`PrivateSeatView` 新增 `reconnectToken` 私有字段并在 `syncState` 中写入当前会话令牌（未连接槽位写 `''`）。
- 明确不使用 Colyseus `allowReconnection`/`onReconnect`；断线后的重连统一经 `onAuth`/`onJoin` 的 `reconnectToken` 分支处理。

### 3.3 Web 客户端（`apps/web/src/online/`、`ui/`）

- `online/resumeStorage.ts`：`ResumeSession { roomCode, reconnectToken }`；`readResumeSession(storage?)`（键 `mahjong.online.resume`，JSON 校验、损坏/异常返回 null）、`saveResumeSession(session, storage?)`、`clearResumeSession(storage?)`；默认浏览器 `sessionStorage`，可注入 `LocalStorageLike` 便于单测；`createOnlineRoomSession(options?: { serverUrl?; resumeStorage?; reconnectTimeoutMs? })`。
- `OnlineRoomSessionImpl` 重写连接生命周期：
  - `attachRoom(room, options)` 统一处理首次加入与重连后的新 SDK 连接：设置 `room.reconnection.enabled = false`，注册 `onStateChange`、`onLeave`、`onDrop`（如存在）、`onError`、`onMessage("event")`（识别 `roomClosed`）；解析公开状态 + 自己的私有视图（`seat/json/reconnectToken`），令牌存入私有字段与 resumeStorage（不进入 snapshot）；首次/重连后等待初始状态（沿用 FR-07 等待/超时）；成功后 `connectionState='connected'`；`onLeave`/`onDrop` 在非主动/非解散时调用 `startReconnectLoop()`。
  - `createRoom`/`joinByCode` 沿用 FR-07（新增 token 保存），失败清理；`reconnect(roomCode, reconnectToken)` 调用新 Client `joinById(roomCode, { reconnectToken, protocolVersion })` 并 attach，失败清理并抛出映射后的 `OnlineCommandError`（`RECONNECT_EXPIRED`/中文）。
  - `startReconnectLoop()`：幂等（已在重连则忽略）；记录原 roomCode/last snapshot；`connectionState='reconnecting'` 并拒绝在途请求/等待者；清理旧 SDK 监听/连接；按退避（初始 500ms、×2、封顶 4000ms）用新 Client 调用 `joinById(code,{reconnectToken,protocolVersion})` 尝试，直到成功、服务端返回 `RECONNECT_EXPIRED`（立即失败）、收到 `roomClosed` 或达到客户端总时限（默认 `reconnectTimeoutMs=60000`）；成功时替换 room、恢复监听/状态、保存轮换 token、`connectionState='connected'`、通知 UI；失败则清除 resumeStorage、`connectionState='expired'`（保留 roomCode 供返回入口预填）并通知；`dispose()` 取消重试计时/断开连接/清理存储与等待者。
  - 处理 `roomClosed` 事件：设置 `connectionState='closed'`、停止重连、清除 resumeStorage、保留 roomCode；`leaveRoom()`/`dissolveRoom()` 按 §2.5；`dissolveRoom` 发送命令（等待 ack 或连接关闭/事件）后停止重连、清记录。
  - 命令 `requestCommand` 在 `connectionState !== 'connected'` 时拒绝 `CONNECTION_ERROR`/`RECONNECT_EXPIRED`；重连前后的旧在途请求不重放。
- `OnlineFlow` / `OnlineEntryView` / `OnlineRoomView`：
  - `OnlineFlow` 挂载时若 `initialRoomCode` 与 `readResumeSession()` 的 `roomCode` 一致：显示恢复加载屏（`data-testid="online-reconnecting"`），创建会话并 `reconnect(...)`；用 effect 内微任务/定时器 + cleanup 取消避免 StrictMode 双调用消耗令牌；成功切到房间，失败清除记录并设置中文错误、进入入口预填房间码。`handleExit`/主动离开/过期返回时清理会话与本地令牌，必要时把原房间码传给联机入口预填（App/OnlineFlow 维护 `entryCode` 状态）。
  - `OnlineRoomView`：按 `connectionState` 渲染重连覆盖层（“连接中断，正在重连…”，禁用操作/不遮断提示，`data-testid="online-reconnect-overlay"`）、过期屏（“重连已过期，请重新加入房间”+返回入口）、已关闭屏（“房间已关闭/房主已解散房间”+返回入口）、普通断开屏；令牌不出现在 DOM。`LobbyView`/`TableView` 房主在线控制区新增“解散房间”+页面内二次确认（复用按钮样式与 ≥44px 触控；非房主不渲染）；`viewModel.getTableStatus` 在 `playing` 且当前座位为离线真人时返回“等待 座位 X 重连…”（`aria-live`）。
- 保持 `OnlineRoomSnapshot`（`ui/types.ts`）的 `OnlineConnectionState` 扩展 `'reconnecting'|'expired'`；`OnlineRoomSession`/UI 仍只从快照派生，不把令牌/隐藏信息放入快照。

### 3.4 测试策略

- **room 包单测（`packages/room/tests/room.test.ts` 增补）**：
  - `setHumanConnected` 在 lobby 断开/重连保留座位、房主转交、无真人保持房间（非 closed）；closed/无效玩家错误；既有 playing/settled 行为回归；
  - `dissolveRoom`：房主各阶段成功（closed、座位清空、hostSeat null、game null、事件）、非房主 `NOT_HOST`、closed `ROOM_CLOSED`、不修改入参、`assertValidRoomState` 通过；
  - `autoPassClaim`：合格未响应座位（含 connected=false）成功并推进/保持规则、非 claim/非合格/已响应/非座位错误、与其他响应优先级/结算逻辑回归。
- **控制器单测（`apps/server/tests/onlineRoomController.test.ts` 增补，假调度器/确定性 tokenFactory）**：
  - 初始 join 生成 192bit 长度令牌且不出现在公开状态/事件/日志；令牌轮换（重连后旧令牌失效、新令牌有效）；不匹配/过期/在线重复使用返回 `RECONNECT_EXPIRED`；
  - `disconnect`（lobby/playing/settled）：保留座位、`connected=false`、房主自动转交、原房主重连不拿回房主、计时器启动；重连恢复原 playerId/座位/手牌/合法动作、取消计时、空房计时；
  - 窗口过期（假时钟推进 `reconnectWindowMs`）：lobby/settled 释放座位/转交/无真人 closed；playing 保留离线座位、令牌失效、旧令牌重连 `RECONNECT_EXPIRED`；离线玩家回合暂停且机器人/无自动动作；离线响应窗口到 15s 自动 `autoPassClaim` 并广播 `claimTimeout`，重连后不重复过；
  - 无真人清理：全部断线后启动 `emptyRoomCleanupMs`，期间重连取消；到期 `onDisposeRequested('abandoned')` 且只触发一次；显式离开不保留令牌/不可重连；
  - `dissolveRoom`：房主各阶段成功并触发 `roomClosed` 事件/`onDisposeRequested`，非房主/无效 session 失败；已有机器人/响应超时行为回归。
- **真实 Colyseus 网络集成测试（`apps/server/tests/onlineRoomNetwork.test.ts` 增补）**：
  - 客户端从私有 Schema 读到 `reconnectToken`（公开状态/DOM/另一客户端不可见）；`room.leave(false)` 模拟非自愿断开后，用新 Client `joinById(code,{reconnectToken,protocolVersion})` 在窗口内恢复：同座位/同手牌（与断开前 `PlayerView` 对比）、其他客户端 `connected` 离线→在线、旧令牌复用失败；
  - 错误令牌/过期令牌（短 `RECONNECT_WINDOW_MS=300` 等配置）返回中文 `RECONNECT_EXPIRED`；lobby 过期释放座位并可被新玩家加入；playing 过期保留离线座位、旧令牌拒绝；无真人清理到期销毁房间并释放房间码（新房间可复用/查询不存在）；
  - 房主 `dissolveRoom` 命令后各客户端收到 `roomClosed` 事件/关闭、presence 释放；离线响应超时仍自动过。
  - 真实页面只能由 E2E 验证的刷新恢复由 E2E 覆盖。
- **Web 单测（`apps/web/tests/onlineHelpers.test.ts` 扩展）**：`resumeStorage` 读写/损坏/异常存储安全降级；错误映射 `RECONNECT_EXPIRED`；`getTableStatus` 离线等待文案；可选 `OnlineRoomSession` 重试循环纯逻辑（若可注入 fake Client 测试）。
- **Playwright E2E（`e2e/online-game.spec.ts` 扩展）**：
  - 双上下文 2+2 开局后，访客在游戏中 `page.reload()`：URL `?room=CODE` + sessionStorage 令牌触发自动恢复加载 → 回到同一座位/牌桌（手牌数量与牌墙/局数一致、对手区仍隐藏），房主先看到离线后恢复在线；访客可继续操作直到结算；旧令牌/过期路径（可用服务端短窗口环境另测）显示“重连已过期”；
  - 可选网络断开：Playwright `context.setOffline(true)` 后恢复 `setOffline(false)`，验证自动重连覆盖层消失并继续操作；
  - 房主在牌桌/大厅点“解散房间”→二次确认→双方看到房间关闭并回到联机入口；非房主无按钮；
  - 既有 FR-06/FR-07 E2E（本地 4 视口、在线 2+2 整局、链接/重名错误）全部回归通过。
- **质量门**：`pnpm check`（新增 room/控制器/网络/web 单测全部通过）、`pnpm build`、`pnpm test:e2e` 全绿；文档同步（PRD FR-08 状态、API/ARCHITECTURE/OPERATIONS/README/CHANGELOG/online-rooms 与 online-bots-reconnect 规格/技能/计划）。

## 4. 任务拆分

- [x] `packages/room`：`setHumanConnected` 支持 lobby、新增 `dissolveRoom`、新增 `autoPassClaim`、更新事件/不变量与测试。
- [x] `packages/protocol`：`reconnectToken?` 加入/加入选项、`dissolveRoom` 命令、`roomClosed` 事件、`RECONNECT_EXPIRED` 错误码与解析/校验。
- [x] `OnlineRoomController`：玩家令牌记录/轮换、`disconnect`/`previewReconnect`/`reconnect`/过期清理、无真人清理、`dissolveRoom`、响应超时含离线、`onDisposeRequested`、令牌不下发公开状态；扩展单测。
- [x] `MahjongRoom` + Schema + server 配置：`PrivateSeatView.reconnectToken`、`autoDispose=false`、`onDrop`/`onLeave` 区分、`onAuth`/`onJoin` 重连分支、`onDisposeRequested` 安全销毁、`RECONNECT_WINDOW_MS`/`ROOM_CLEANUP_MS`/`tokenFactory`；网络集成测试扩展。
- [x] `apps/web/src/online`：`resumeStorage`、`OnlineRoomSession` 重连握手/自动重试/令牌轮换/过期与解散状态/`dissolveRoom`、`OnlineFlow` 刷新恢复（避免 StrictMode 双消耗）、`OnlineRoomView` 重连/过期/关闭视图与房主解散二次确认、离线等待文案；扩展单测。
- [x] E2E：`e2e/online-game.spec.ts` 刷新恢复、断网自动恢复、房主解散与回归；未改动 Playwright 配置（使用默认 60 s 窗口，过期路径由控制器/网络短窗口测试与无效令牌 E2E 覆盖）。
- [x] 文档同步：PRD FR-08 状态、API（重连握手/令牌/新命令/事件/过期语义）、ARCHITECTURE（控制器/适配层/客户端重连/清理）、OPERATIONS（RECONNECT_WINDOW_MS/ROOM_CLEANUP_MS/排障）、README、CHANGELOG、ADR-0010、online-rooms 边界更新、本规格勾选与计划；跑质量门并写 `.tmp/acceptance-fr08-2026-12-17.md`，提交用户验收（真实双设备人工验收留待用户）。

## 5. 验收标准

1. **重连令牌安全**：令牌由服务端加密安全随机数生成（≥128 bit，实现 192 bit）、每次加入/重连轮换、单次有效；仅本人私有视图可见；公开状态、其他客户端、DOM、错误消息、日志均不含令牌；无效/不匹配/过期令牌返回 `RECONNECT_EXPIRED` 中文错误。
2. **断线保留与自动转交**：非自愿断线（刷新/断网/关闭连接）在 lobby/playing/settled 均保留座位、标记 `connected=false`，不自动转人机/不代打；房主断线时自动转给最小座位号在线真人，原房主重连不自动拿回；在线/离线变化对其他客户端实时可见。
3. **窗口内恢复**：默认 60 s 重连窗口内，刷新页面或页面内断线自动重连可回到原座位，手牌、分数、局数、当前阶段与合法操作与断开前一致；其他玩家看到离线→在线；可继续完成整局/结算；重连前的在途请求不重放；令牌轮换生效。
4. **页面刷新与自动重试 UI**：刷新带 `?room=CODE` 的页面自动显示“正在恢复房间连接…”并恢复原房间；失败/过期显示“重连已过期，请重新加入房间”并可返回联机入口（保留可用房间码预填）；页面内断网显示“连接中断，正在重连…”覆盖层，恢复后继续；不出现白屏/重复连接/StrictMode 重复消耗令牌。
5. **窗口过期语义**：大厅/结算过期释放离线座位（转交房主/无真人关闭）；对局中过期保留离线座位但旧令牌失效（不能重连），不自动 AI 托管；无真人连接超过清理时间自动销毁房间并释放房间码；窗口内重连取消清理/过期计时。
6. **响应超时与暂停**：离线玩家非响应回合使房间暂停等待（显示“等待 座位 X 重连…”，无自动动作/无 AI 代打）；`claim` 阶段离线玩家仍按默认 15 s 超时自动 `pass`（经 `autoPassClaim` 校验）并广播公开 `claimTimeout`，不重复过、不影响其他响应；已提交/已结算状态不重复处理。
7. **房主解散**：房主可在大厅/牌桌/结算通过页面内二次确认解散房间（非房主不可见且服务端 `NOT_HOST`）；所有客户端收到公开 `roomClosed` 事件并显示房间已关闭、清除本地重连记录回到联机入口；房间码/presence 释放；重复/closed 解散安全拒绝。
8. **主动离开与兼容**：显式“离开房间”行为与 FR-07 一致且不保留可重连令牌（旧令牌失效）；FR-07 的联机入口/链接/2+2 整局/3+1/4+0/响应超时/信息隔离/非房主权限全部回归；本地模式 4 视口 UI/记录/键盘/无障碍不回归；公开状态/PlayerView 仍无隐藏信息泄露。
9. **质量门**：`pnpm check`（新 room/控制器/网络/Web 单测全绿）、`pnpm build`、`pnpm test:e2e` 全绿；文档同步；无 P2/P3 托管占位或 AI 接管。
10. **人工验收（需用户确认）**：用户与同学在两台设备/两个浏览器完成 2 真人 + 2 人机在线对局，并在对局中实际刷新/短暂断网，确认重连恢复原座位/手牌与继续对局、房主转交与解散体验正常；自动化不替代该人工确认。

## 6. 风险 / 待定（请在审核时提出修改）

1. **自定义重连握手而非 Colyseus `allowReconnection`**：为满足 ≥128 bit 应用令牌与统一服务端校验，本 FR 不使用 Colyseus 的 nanoid(9) reconnectionToken/自动重连，改为应用令牌 + 新连接 `joinById(..., { reconnectToken })` + `autoDispose=false` + 自管清理计时器；客户端禁用 SDK 自动重连并自行退避重试。是否接受？
2. **令牌存储**：仅存 `sessionStorage`（当前标签页刷新/断网可恢复、不跨标签页/浏览器/设备）；存储不可用时降级为仅当前页面内存可重连。是否接受不使用 `localStorage`（避免多标签页互相覆盖令牌）？
3. **过期语义与房主解散**：对局中玩家过期后保留离线座位但令牌失效（不自动转人机），其他玩家可等待或由房主“解散房间”（新增命令/按钮+页面内二次确认）；大厅/结算过期释放座位；全部离线超时清理房间。是否接受？若希望过期后直接结束整局/不保留离线座位，请指出。
4. **响应超时与暂停**：离线玩家非响应回合成自然暂停且无倒计时；响应窗口仍 15 s 超时自动过（含离线者）；不引入自动托管/出牌倒计时。是否接受？
5. **FR-08 的“在线人机”范围**：FR-07 已实现服务端人机最小链路，本 FR 只保留并回归验证（禁止 AI 代打掉线真人），不新增 AI 策略/难度或服务器人机强化特性。是否接受？
6. **配置默认**：`RECONNECT_WINDOW_MS` 与 `ROOM_CLEANUP_MS` 默认均 60 s；客户端自动重连退避 0.5s→4s 封顶、总时长约 60 s 并以服务端过期为准；测试可注入短窗口/假时钟。是否接受？

## 7. 实现与自验收记录（2026-12-17）

- **实现要点**：按 §2/§3 完成 `packages/room`/`packages/protocol`/`apps/server`/`apps/web` 全部任务；决策记录见 ADR-0010。与草稿的细化差异：
  - 令牌失效时直接删除玩家会话记录（不保留 `expired` 字段），旧令牌统一返回 `RECONNECT_EXPIRED`，避免额外持有秘密材料；当前有效令牌允许接管服务端尚未标记断线的旧连接（覆盖刷新/网络半开竞态），成功后旧令牌与旧会话立即失效。
  - 离线玩家在响应窗口内重连成功后重置同一个 `claim` 计时器为完整响应窗口，不再按断线前的旧截止时间被自动过。
  - `onDisposeRequested` 延迟 120 ms 调度 `disconnect()`，确保解散命令回执与 `roomClosed` 广播先送出；房间销毁由 `onDispose` 释放 presence 房间码。
  - 客户端保存令牌仅在私有视图出现时写入 `sessionStorage`；自动重试总时长默认 60000 ms、退避 500/1000/2000/4000 ms 封顶，服务端 `RECONNECT_EXPIRED`/房间不存在/本地超时都会清除记录并进入过期态或返回入口。
- **测试结果**：`pnpm check` 全绿（27 个测试文件 / 259 个测试；含 room 29、控制器 20（原有 10 + FR-08 10）、真实 Colyseus 网络集成 10（原有 5 + FR-08 5）、Web 联机辅助 10）；`pnpm build` 成功（主包 568.53 kB / gzip 176.66 kB，Worker 62.07 kB，42 张牌面）；`pnpm test:e2e --reporter=line` 44 项：26 passed / 18 skipped（桌面 6 个在线用例含 FR-08 刷新恢复/断网自动重连/房主转交/解散/无效令牌过期提示全过；手机工程按设计跳过在线用例）。
- **自验收边界**：自动化已验证令牌 ≥128 bit（192 bit）且不进入公开状态/其他客户端/DOM/错误消息、同座位/手牌恢复、令牌轮换、旧令牌失效、大厅/结算/对局过期语义、无真人清理、离线响应超时自动过、重连后新窗口、房主转交与原房主不拿回、房主解散二次确认与 `NOT_HOST` 拒绝、StrictMode 刷新自动恢复不重复消耗令牌。真实双设备（用户与同学两台设备/两个浏览器）2 真人 + 2 人机在线对局及实际刷新/短暂断网体验仍需用户人工确认；服务器重启丢失内存房间的边界不变。
