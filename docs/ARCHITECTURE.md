# 架构设计：大众麻将

> 系统当前真貌（HOW）。已实现 FR-01～FR-14（P1/P2 与 P3 已批范围）；架构以代码为准，变更时同步更新本文。

## 1. 定位与边界

本项目是**纯网页版的房间制大众麻将**（桌面浏览器 + 手机横屏浏览器；不做 Electron/Tauri 桌面壳与原生 App）：

- **本地模式**：浏览器内的本地房间，1 名真人 + 3 个人机；规则、房间状态机、AI 都在浏览器中运行。
- **在线模式**：好友通过房间码/链接加入同一个 4 座房间；Node 服务器持有权威房间与牌局状态，人机也由服务器运行；空位可由房主补人机。FR-14 起支持可选用户名+密码账号（访客仍可游玩），在线好友房结算后为已登录真人写入 SQLite 云端战绩，房间内提供公开牌局历史；大厅 10 分钟未开局自动解散。
- **不是**：通用游戏引擎、麻将规则平台、社交网络、博彩或赛事系统。不做公开匹配/房间大厅、不做第三方登录/OAuth、不做排行榜/好友关系，不做其他麻将规则变体；活跃房间仍在单进程内存，仅账号/会话/云端战绩落 SQLite。

外部边界只有浏览器客户端与可选的 Web 服务器；规则、房间、AI 与视图裁剪都在本仓库内实现。

## 2. 模块与依赖

pnpm workspace 单仓库：

```text
apps/web          React + Vite 前端：大厅、牌桌、本地房间运行时、Web Worker 适配
apps/server       Colyseus 0.18 权威服务器：在线房间、服务器侧人机、重连、账号/REST/云端战绩（SQLite）
packages/core     纯规则状态机：牌、牌墙、摸打、吃碰杠、胡牌、向听、番型、结算
packages/room     纯房间/座位状态机：4 座占用、房主、选座/换座、补删人机、开局条件
packages/ai       AI 策略与消息适配：easy/normal 只读 PlayerView
packages/protocol 共享类型与协议：动作、事件、PlayerView、房间命令/错误码、传输接口
```

依赖方向（只允许箭头方向，禁止反向）：

```text
apps/web    -> core, room, ai, protocol
apps/server -> core, room, ai, protocol
packages/room -> core, protocol
packages/ai   -> core
packages/core -> 无本地包依赖
packages/protocol -> 无本地包依赖
```

- `packages/core` 不得 import React/DOM/Node API，不读系统时间，不直接调用 `Math.random()`；所有随机性由注入的 seeded RNG 提供。
- `packages/core` 不知道“真人/人机/房主”的存在，只接收 4 个逻辑座位上的合法动作。
- `packages/room` 负责大厅与座位状态，不依赖 Colyseus/DOM；本地与在线复用同一套领域逻辑。
- `packages/ai` 只依赖 `@mahjong/core` 的纯函数与类型；不依赖 `room`/`protocol`/React/DOM/Node/Colyseus，不读时钟或 `Math.random()`。
- `apps/web` 的本地运行时与 `apps/server` 的在线房间都调用 `packages/room` + `packages/core`；两者的差异只在传输与执行位置。

## 3. 数据模型

全部领域对象都是可序列化 JSON；不把类实例、函数、闭包、Map/Set 放进跨边界状态。

### 3.1 规则与牌局（`packages/core`）

- `Tile`：字符串牌码 `m1..m9`（万）、`p1..p9`（筒）、`s1..s9`（条）、`z1..z7`（东/南/西/北/中/发/白）；`FlowerTile`：`f1..f8`（春、夏、秋、冬、梅、兰、竹、菊，各 1 张）；`WallTile = Tile | FlowerTile`。
- `SeatIndex`：`0 | 1 | 2 | 3`，逆时针顺序即座位号顺序。
- `Meld`：副露（吃/碰/明杠/补杠/暗杠）及其来源座位、牌张。
- `RuleConfig`：默认仍为标准国标——`minFan`（8）、`allowMultipleWinners`（false，即截胡）、`allowRobbingKong`（true）；FR-13（ADR-0011）仅允许按预设切换 `minFan ∈ {0,4,8}`（标准 8 番/休闲 4 番/无门槛 0 番）与 `allowRobbingKong` 布尔开关，`allowMultipleWinners` 固定 false；MCR 82 番番表（81 牌型 + 花牌每张 1 番）、144 张含 8 花牌与补花、底分 8、每局轮庄固定不变。预设/校验/格式化唯一真源为 `ruleConfig.ts`。
- `scoring.ts` / `evaluateWin`：国标 82 番算番适配层，内部使用 `gb-mahjong-js@2.2.1` 纯 JS 求解器（ADR-0008/0009），手牌串第三字段传入花牌并聚合花牌分；`GameState` 已包含 `settlement`、`drawSources`、`flowers`，`Discard` 含 `fromLastTileDraw`；和牌/流局结束时按 MCR 底分 8 结算并每局轮庄。
- `GameState`：144 张牌（34 种普通牌各 4 张 + 8 张唯一花牌）；座位手牌、公开花牌区 `flowers`、副露、弃牌、牌墙（`WallTile[]` 含顺序，仅服务端/本地核心可见）、当前行动座位、阶段（摸牌/出牌/响应/结束）、庄家、圈风/门风、分数、剩余摸牌数、RNG 状态、动作序号；起手/摸牌/杠后补牌遇花自动补花（牌墙无普通牌可补时流局，见 ADR-0009）。
- `PlayerView`：按座位裁剪的视图——自己的手牌与摸牌（始终为普通牌）、四家公开花牌区 `flowers`、四家副露/弃牌/分数、牌墙剩余实体牌数（含未摸出花牌）、当前阶段与合法动作；进行中不含其他手牌、牌墙顺序、他人暗杠牌面（只显示 4 张背面；明杠/补杠牌种与其他副露公开）、种子/RNG；牌局 `ended` 后通过 `revealedHands` 公开四家普通手牌与暗杠牌种，并通过 `settlement` 公开番种明细（含花牌分）、分数变化与下一庄。
- `Action`：`discard`、`claim`（吃/碰/杠/胡/过）、`selfAction`（自摸/暗杠/补杠）等；补花自动完成、不产生单独动作；每个动作带客户端/房间层生成的 `requestId` 用于幂等与错误回执。
- `GameEvent`：`dealt`、`drawn`（来源可为 `wall`/`kong`/`flower`）、`flowerExposed`、`discarded`、`claimed`、`gang`、`hu`、`handEnded`、`scoreChanged` 等；事件分为公开事件与仅发给特定座位的私有视图数据。

### 3.2 房间与座位（`packages/room`）

```ts
type SeatOccupant =
  | { kind: "empty" }
  | { kind: "human"; playerId: string; name: string; connected: boolean }
  | { kind: "bot"; botId: string; name: string; difficulty: "easy" | "normal" };

interface RoomState {
  code: string;                 // 6 位大写字母数字房间码（去除易混字符）
  status: "lobby" | "playing" | "settled" | "closed";
  hostSeat: SeatIndex | null;   // closed 时为 null，其余必须指向真人座位
  seats: [SeatOccupant, SeatOccupant, SeatOccupant, SeatOccupant];
  ruleConfig: RuleConfig;
  game: GameState | null;       // playing/settled 时存在；lobby/closed 为 null
  round: number;                // 已开始过的局数
  nextDealerSeat: SeatIndex;    // 首局 0；结算后取 settlement.nextDealerSeat
}
```

`packages/room` 已实现纯函数状态机与命令（`createRoom`/`joinRoom`/`selectSeat`/`renameHuman`/`fillBot`/`clearBot`/`setBotDifficulty`/`setRuleConfig`/`leaveRoom`/`setHumanConnected`/`transferHost`/`startGame`/`submitGameAction`/`returnToLobby`/`dissolveRoom`/`autoPassClaim`），无网络/UI/计时器依赖；`setHumanConnected` 覆盖 `lobby/playing/settled`（大厅离线保留座位并转交房主），`setRuleConfig` 仅房主在大厅修改起和门槛/抢杠和开关，`dissolveRoom` 仅房主可用的解散纯命令，`autoPassClaim` 供响应超时自动过（不要求在线）；重连窗口、清理与令牌计时由 FR-08 服务器控制器管理。

- 没有独立的 `botCount`；人机数量由 `seats` 中 `kind === "bot"` 的座位数推导。
- 逻辑座位与 UI 位置分离：前端默认把自己渲染在下方，但座位号/门风/庄家标记必须正确显示。
- 对局中掉线的真人仍保留座位；`connected=false` 时按重连策略处理，不自动改成人机（P1）。

### 3.3 人机 AI（`packages/ai`）

- 纯策略包只接收该座位的 `PlayerView` 与 `legalActions`，不接触 `GameState`、牌墙顺序、其他家手牌或暗杠牌种；随机性只来自 `ctx.rng`（seeded），不读时钟/DOM/Node/网络。
- 对外 API：`chooseAction`、`createBot`、`createSeededRng`、`fallbackAction`、`handleBotRequest`；`BotRequest`/`BotResponse` 为可序列化消息，供 FR-04/06 Worker 与 FR-07/08 服务器复用；FR-13 起 `BotRequest.minFan` 必填、`BotContext.minFan?` 缺省 8，用于困难档听牌番值门槛。
- `easy`：必胡；固定权重随机出牌/响应，保留新手向失误。`normal`：出牌按最小向听 → 有效进张（34 种牌扣除自己与公开可见张数）→ 简单防守 → seeded tie-break；吃/碰/明杠/暗杠/补杠先模拟自身手牌再决定；不做番型/打点搜索或特殊牌形向听规划。
- `hard`（FR-10，`packages/ai/src/hard.ts`）：在向听/有效进张基础上叠加番型价值（听牌用 `findWinningTiles` + `evaluateWin` 评估实际番数/当前 `minFan` 门槛；非听牌用清/混一色、门清、对子/刻子、风牌/箭牌、花牌等可见特征 + 按 `ctx.rng` 从可见剩余牌抽样的有界浅层模拟）、公开弃牌/副露读牌与威胁加权防守（MCR 无振听，现物仅作弱安全信号；对手花色副露/弃牌/牌墙剩余参与危险度）、副露/杠的收益与番潜力权衡；模拟预算由 `deadlineMs` 确定性映射（不读系统时钟），返回合法动作并保持同 seed 确定性。
- 源码只依赖 `@mahjong/core`；`packages/core` 提供 `calculateShantenForHand`（支持 `14 - 3m` 张）供 AI 评估摸牌后的牌姿；AI 结果仍必须属于 `legalActions` 并交由 `applyAction` 校验。`Difficulty`/`BotDifficulty` 为 `easy | normal | hard` 并全链路接入房间/协议/本地存档/UI/服务端。

### 3.4 持久化

- 服务端 **SQLite（FR-14，ADR-0012）**：使用 Node 内置 `node:sqlite`（`DatabaseSync`），默认文件 `<repo>/data/mahjong.sqlite`（`.gitignore`；测试默认 `:memory:`；可用 `MAHJONG_DB_PATH` 覆盖；WAL + `foreign_keys=ON` + 版本化 `schema_migrations`）。表 `accounts`（登录名小写唯一、scrypt 密码哈希、展示昵称、时间戳）、`sessions`（令牌 SHA-256 主键、账号外键级联、过期时间）、`online_hand_records`（账号外键级联、`room_instance_id`/`room_code`/`round`/`seat`/`played_at`/规则与公开摘要 JSON、`UNIQUE(account_id, room_instance_id, round)` 幂等去重）。活跃在线房间、房间历史（每房最多 100 局）、重连令牌与响应计时仍全部驻留单进程内存，服务器重启即丢失；本地对局记录/回放/存档继续只保存在浏览器本机，不上传云端。
- 浏览器 `localStorage` 保存轻量本地数据：本地房间昵称（`mahjong.local.nickname`）与已结束对局摘要记录（`mahjong.local.matchRecords`，最多 50 条，只含公开结算摘要与 FR-13 可选 `ruleConfig`；不含种子/牌墙/手牌/动作日志）；FR-12 另存界面偏好：音效开关（`mahjong.settings.sound`，`"on"`/`"off"`，默认开启）与首次欢迎提示关闭标记（`mahjong.onboarding.dismissed`，仅 `"1"` 视为已关闭）；在线重连记录（FR-15 起）使用 `localStorage` 键 `mahjong.online.resume`（`{ roomCode, reconnectToken }`，读取时兼容迁移旧 `sessionStorage`，关闭标签页重开链接可恢复，不跨设备共享；令牌不进入快照/DOM/日志）；损坏或不可用时安全降级，不影响对局。
- 浏览器 IndexedDB 保存本地单机存档（FR-09）：数据库 `mahjong-local` / 仓库 `saves` / 键 `current`，版本化记录 `{ saveVersion: 1, savedAt, room, decisionCounter, recordedRounds, replayDraft? }`，其中 `room.ruleConfig` 经 `isValidRuleConfig` 校验并原样恢复（FR-13 允许合法预设组合）；仅存本机、仅用于本地恢复（刷新/重开恢复大厅/进行中牌局/结算），不供联机；损坏/未知版本/IndexedDB 不可用时安全降级到全新大厅或仅内存。
- 浏览器 IndexedDB 保存本地单机回放（FR-11）：数据库 `mahjong-replays` / 仓库 `replays`（`keyPath: "id"`），记录 `{ replayVersion: 1, id, playedAt, round, humanSeat, ruleConfig, seed, dealerSeat, seats, actions }`，最多保留 50 条；`ruleConfig` 由 `isValidRuleConfig` 校验（FR-13 允许合法预设组合并用于确定性重建/标签展示）；仅本地单机采集/回放/用户主动导出 JSON，不参与在线房间或云端。
- 浏览器 Cache Storage 仅由生产 Service Worker（FR-12）写入 `mahjong-shell-v1`：应用壳（`/`、`/index.html`、manifest、原创图标）、42 张牌面与构建产出的带 hash 脚本/样式/Worker；不缓存 `/matchmake`、`/health`、`/api`、非 GET、跨域或带 `Authorization` 的响应，不存储在线房间状态/令牌；清除站点数据会移除缓存，下次联网加载重新预缓存。
- 对局/房间状态通过种子 + 动作日志即可重建；回放/动作日志与种子导出仍属 FR-11（FR-09 存档仅供状态恢复）。

## 4. 接口

详细契约见 [`API.md`](API.md)。

- **包内 API**：`@mahjong/core` 的 `createGame`、`getLegalActions`、`applyAction`、`getPlayerView`、`evaluateWin`、`calculateShantenForHand`、结算与 `getNextDealerSeat`、`RULE_PRESETS`/`isValidRuleConfig`/`createRuleConfig`/`formatRuleConfig` 等规则预设辅助；`@mahjong/room` 的房间/座位命令（含大厅改名 `renameHuman`、规则变体 `setRuleConfig`、超时自动过 `autoPassClaim` 与超时自动出牌 `autoDiscard`）、错误码、事件与 `assertValidRoomState`；`@mahjong/ai` 的 `chooseAction`、`createBot`、`createSeededRng`、`fallbackAction`、`handleBotRequest` 与 `BotRequest`/`BotResponse`；`apps/web/src/local` 的 `createLocalRoom`、`LocalRoomSession`、`listLocalMatchRecords`、`clearLocalMatchRecords`；`@mahjong/protocol` 的 `PROTOCOL_VERSION`、`RoomCommand`/`RoomCommandAck`/`ProtocolErrorPayload`/`PublicRoomView`/`PublicRuleConfigView`/`ServerEvent`、FR-14 `OnlineHandRecord`/`HandSettlementResult`/`RoomClosedReason` 与消息名常量；`apps/web/src/online` 的 `createOnlineRoomSession`/`OnlineRoomSession`；`apps/server/src/account` 的 `AccountService`、`registerAccountRoutes`、`openAccountDatabase`、仓储与密码/会话/限流模块；`apps/web/src/account` 的 `createAccountApi`/`AccountProvider`/`useAccount`。
- **会话/传输抽象**：本地 `LocalRoomSession` 与在线 `OnlineRoomSession` 向 UI 暴露同构的 `RoomViewSnapshot`（状态/座位/局数/规则配置/自己的 `PlayerView`/`awaitingHuman`；FR-14 在线增加 `handHistory?`；FR-15 在线增加 `turnTimer?`）与同一组逻辑命令（选座、补删人机、难度、改名、规则配置、开局、动作、回大厅、转让房主、离开；在线另提供 `reconnect`/`dissolveRoom` 与 `connectionState`，命令异步并带自动重连）；账号状态由独立 `AccountProvider`/`useAccount` 管理，不进入房间快照。
- **HTTP**：`GET /health`、FR-14 REST `/api/auth/*` 与 `/api/records*`（JSON、Cookie 会话、显式来源+凭证 CORS、Origin/Content-Type 校验、内存限流，详见 `API.md` §3.8）、静态 Web 资源（存在 `apps/web/dist` 时由 server 同源托管并提供 SPA fallback）与 Colyseus 0.18 matchmaking/WebSocket；房间操作走 Colyseus 房间协议，账号仅作为可选能力叠加。
- **错误**：统一 `{ code, message, requestId? }`，错误码见 `API.md`。

## 5. 关键机制

### 5.1 确定性、隐藏信息与动作校验

- 服务端/本地核心是唯一能看 `GameState` 全量的地方；任何出口必须经过 `getPlayerView(state, seat)`。
- 洗牌、发牌、初始座位/庄家（首局固定座位 0）与 AI 随机选择都由注入 RNG 完成。
- 在线动作处理链：`sessionId → seat` 映射 → 房间/对局状态检查 → `getLegalActions(state, seat)` / `applyAction(state, seat, action)` 校验 → 生成事件 → 更新房间/对局 → 为每个座位下发新 `PlayerView`/必要事件。绝不信任客户端传来的 `seat`、房主身份或动作合法性。
- 所有客户端命令带 `requestId`；服务端记录最近请求或按动作序号拒绝重复/过期请求，返回可识别错误。

### 5.2 房间生命周期与权限

- 状态：`lobby → playing → settled → lobby`；`lobby/settled` 最后一名真人离开 → `closed`。
- `lobby`：真人可加入空座或换到空座；房主可补人机（`easy`/`normal`）、清空人机、修改人机难度、手动转移房主；所有座位均为真人/人机且至少 1 名真人时，房主用注入的 seed 开始游戏（首局庄家座位 0，之后取上一局 `nextDealerSeat`）。
- 选座必须原子：服务端在单次状态转移中检查并占用座位，失败返回 `SEAT_TAKEN`。
- `playing`：座位锁定；房间只接受 `submitGameAction`（human actor 由 `playerId` 映射座位，bot actor 必须对应人机座位）并委托 core；牌局结束自动进入 `settled` 并同步 `nextDealerSeat`。`settled`：展示结算，仅房主可 `returnToLobby` 回到大厅（保留座位/房主/局数/下一庄），之后可调整座位与人机再开下一局；`playing/settled` 禁止换座/补删人机。
- 房主转交：房主离开/离线时自动转给座位号最小的在线真人（`playing` 无其他在线真人则保留原房主等待重连）；任何非 `closed` 阶段房主还可 `transferHost` 手动转给任一其他在线真人（可转回）；原房主重连不自动拿回。服务端对房主操作做权限校验。

### 5.3 回合与响应

- 摸打循环由 `packages/core` 驱动；出牌后进入响应窗口，有资格吃/碰/杠/胡的玩家可响应或过。
- 优先级：胡 > 杠 > 碰 > 吃；同级按逆时针离出牌者由近及远；P1 默认截胡（`allowMultipleWinners=false`），只允许最近的一名和牌。
- 响应窗口设超时（在线默认 15 s，自动过）；本地模式与简单 AI 即时响应，不强制倒计时。
- 杠后从牌墙尾部补一张；补杠可被抢杠胡（受 `allowRobbingKong` 控制），暗杠不可抢。
- 花牌：起手/摸牌/杠后补牌遇到花牌立即公开亮出到该座位花牌区并从牌墙尾自动补牌直到普通牌；花牌不进入手牌/副露/弃牌，每张 1 番并公开可见；补花后成和不计杠上开花（来源 `flower`）；牌墙无普通牌可补（含末张花牌）时流局。详见 ADR-0009 与规则/算番规格。
- P1 不设整回合出牌倒计时/自动托管：掉线时房间等待重连；超过重连窗口后由在线真人中的房主结束房间或继续等待（不自动替真人打牌）。

### 5.4 人机调度

- 当轮到某个 `bot` 座位行动/响应时，由所在运行时调用 `packages/ai` 的 `chooseAction(playerView, legalActions, ctx)`（或 `handleBotRequest` 消息适配器）；AI 只能拿 `PlayerView` 与合法动作，结果仍走 `getLegalActions`/`applyAction` 校验。
- 三档策略：`easy` 以固定权重随机并保留新手向失误；`normal` 做向听/有效进张/简单防守与基本吃碰杠判断；`hard` 加入番型价值（听牌 `evaluateWin` 精确评分 + 非听牌牌型潜力/有界抽样模拟）、公开弃牌/副露读牌防守与副露/杠权衡；三档都必胡，均不读取隐藏信息。`hard` 模拟预算按 `deadlineMs` 确定性映射，外层 Worker 默认 1500ms 硬超时/服务端调度与 `fallbackAction` 继续兜底。
- 离线：FR-04 的 `apps/web/src/local/workerBotRunner.ts` + `bot.worker.ts` 在真实 Web Worker 中执行 `handleBotRequest`，主线程不阻塞并设置硬超时（默认 1500ms）；超时或 `error` 时终止并重建 Worker，用 `fallbackAction(legalActions)` 继续牌局；浏览器默认 Worker，Node 单测/无 Worker 环境直调 AI。
- 在线：FR-07 的 `OnlineRoomController` 在服务端以异步调度（`setImmediate`/零延迟定时器，经 `clock` 包装）串行推进 `kind === 'bot'` 座位，直接把该座位 `PlayerView` 与合法动作交给 `handleBotRequest`，异常/非法响应走 `fallbackAction`，再经 `room.submitGameAction({ kind: 'bot', seat }, action)` 校验应用；随机种子由服务端局种子/局数/决策序号/座位派生且不下发客户端。`packages/ai` 本身不创建线程或计时器。

### 5.5 断线与重连（FR-08 / FR-15 实现）

- 真人加入/重连由服务端 `randomBytes(24).toString('base64url')` 生成 192 bit 不透明令牌，仅通过本人私有 Schema 字段 `PrivateSeatView.reconnectToken` 下发；FR-15 起浏览器保存到 `localStorage`（`mahjong.online.resume`，读取时兼容迁移旧 `sessionStorage`），关闭标签页后重开 `/?room=CODE` 可恢复，不进入公开快照/DOM/日志；每次成功重连立即轮换令牌，旧令牌失效；主动离开/解散/关闭/过期/返回单机清除两处记录。决策见 [ADR-0010](adr/0010-custom-reconnect-token.md)。
- 非自愿断线（`onDrop`/异常关闭）由适配层调用 `controller.disconnect`：保留座位与令牌、标记 `connected=false`、转交房主（若为房主且存在其他在线真人）、启动可配置重连窗口（`RECONNECT_WINDOW_MS`，FR-15 默认 300 s）。响应窗口仍按 15 s（`RESPONSE_TIMEOUT_MS`）超时自动过（`room.autoPassClaim`，含离线真人）并广播 `claimTimeout`；FR-15 起出牌阶段由 `OnlineRoomController` 维护 `TURN_TIMEOUT_MS`（默认 20 s）倒计时，到期经 `room.autoDiscard` 自动打出摸到的牌（无摸牌时打出最后一张合法手牌，不自动胡/杠），离线真人同样适用；重连玩家获得完整响应/出牌倒计时。
- 窗口过期：`lobby`/`settled` 调用 `room.leaveRoom` 释放座位（转交房主/必要时 `closed`）；`playing` 阶段**超窗口后仍保留离线座位与重连令牌**（只要房间存活即可凭令牌回到原座位，不转人机/不代打）；对局结束进入 `settled`/返回 `lobby` 时对已离线且无计时器的玩家重新给予完整重连窗口。房主可在任意非关闭阶段 `dissolveRoom`（页面内二次确认、服务端 `NOT_HOST` 校验）解散房间并广播 `roomClosed { reason:'host_dissolved' }`。房间无任何在线真人时启动 `ROOM_CLEANUP_MS`（FR-15 默认 300 s）清理计时，期间任一真人重连/加入取消，到期销毁房间并广播 `roomClosed { reason:'abandoned' }`（如仍有连接）、释放房间码。
- 手动/自动房主转交：房主掉线/离开时房主权限转给座位号最小的在线真人；原房主重连不自动拿回；房主操作始终在服务端校验身份。主动离开/consented close 始终为永久离开，清除令牌与本地记录。
- Colyseus 房间 `autoDispose=false`；控制器 `onDisposeRequested` 在事件/回执后延迟安全 `disconnect()` 并销毁房间，`onDispose` 释放 presence 房间码；不使用 `allowReconnection`/`onReconnect`。

### 5.6 前端布局与手机横屏

- **纯网页交付**：桌面与手机浏览器使用同一份 Web 构建；不打包 Electron/Tauri/原生壳。
- **横屏为移动端基准**：牌桌按紧凑高度（典型 375–430 CSS px）设计——顶栏放房间码/分数/局况，中部牌河与副露，底部自家手牌，吃/碰/杠/胡/过与出牌操作固定可达；竖屏时对局区显示“请横屏游玩”提示，大厅可纵向滚动。
- **视口与安全区**：根布局使用 `100dvh` 而非 `100vh`，`viewport-fit=cover` + `env(safe-area-inset-*)` 处理刘海与底部手势条；禁止页面整体横向滚动。
- **触控优先**：可点击按钮/牌张操作区 ≥44×44 CSS px，不依赖 hover；用 `touch-action` / `overscroll-behavior` 降低误触与下拉刷新干扰；点击牌张选中、再点“出牌”或二次确认打出，避免小目标误操作。
- **自适应策略**：牌面尺寸、间距、字号用 CSS 变量/`clamp()` 随可用宽高缩放；桌面与 667×375、844×390、915×412 横屏视口都纳入 Playwright E2E，并用至少一台真实手机浏览器人工验收。
- **不引入自适应组件库/游戏引擎**：继续使用 React + CSS/SVG 实现，避免为响应式引入重型 UI 框架（见 ADR-0001）。
- **FR-06 落地结构（FR-09 起本地异步恢复）**：`apps/web/src/App.tsx` 仅在本地模式通过 `loadLocalRoom()` 异步加载/恢复并持有一个 `LocalRoomSession`（加载期间显示启动屏；在线模式不加载本地存档；切到在线释放、返回单机重新加载），通过 `apps/web/src/ui/useRoomSnapshot.ts` 的 `useSyncExternalStore` 订阅稳定快照，卸载时 `dispose`；不在 UI 复制房间/牌局状态。视图组件位于 `apps/web/src/ui/`：`LobbyView`（昵称/选座/难度/补删人机/开始/记录/回放入口）、`TableView`（四方座位/公开花牌区/副露/牌河/风盘/手牌/操作栏/竖屏提示；FR-15 重做为去顶栏的悬浮退出菜单、轻量座位卡、`RiverBoard` 四家牌河围绕风盘、在线出牌倒计时）、`SeatPanel`（`RiverBoard`/`DiscardRiver`/`FlowerArea`/`MeldList`）、`ActionBar`、`SettlementPanel`（结果/番种含花牌/分数/公开手牌/回大厅；回放可隐藏返回控制）、`RecordsDialog`（最新在前/二次确认清空/Esc 关闭）、`ReplaysDialog`/`ReplayPlayer`（FR-11 本地回放列表/只读播放器/导出）、`RulesDialog`（FR-12 规则说明）、`TileFace`（含自绘 `TileBack`）、`StatusBanner`；FR-12 新增 `sound.ts`/`useSoundPreference`（Web Audio 合成与静音偏好）、`useOnlineStatus`（离线提示）、`useFocusTrap`（弹窗焦点陷阱/恢复）与 `preferences.ts`（界面偏好存储）。纯函数 `viewModel.ts` 派生座位相对位置/门风、操作按钮（含多选吃）、阶段文案、结算与记录展示格式化；组件只依赖快照与命令回调，供 FR-07/08 复用。
- **牌面与 Worker 资源**：牌面采用 `apps/web/public/tiles/` 下 42 张 PNG（34 普通 + 8 花牌，M+ 许可，署名在 `THIRD_PARTY_NOTICES.md`），运行时从 `/tiles/*.png` 静态加载，无远程资源；`App` 实际导入本地运行时后，Vite 将 Worker 自动打包为 `assets/bot.worker-*.js`（已移除 FR-04 临时显式 rollup 输入），`pnpm build` 同时复制 42 张牌面到 `dist/tiles/`。

### 5.7 本地房间运行时、存档与本地记录（FR-04 / FR-06 / FR-09）

- FR-04 在 `apps/web/src/local/` 提供无界面 `LocalRoomSession`（同步新建 `createLocalRoom`；FR-09 另提供异步恢复入口 `loadLocalRoom`）：固定 1 名真人 + 3 个人机，命令全部委托 `@mahjong/room`（含大厅改名 `renameHuman`），只通过缓存快照 `LocalRoomSnapshot` 暴露公开座位与真人 `PlayerView`；`LocalRoomSession`/`LocalRoomSnapshot` 接口与现有 UI 不变。
- 人机调度按座位号串行、同一时刻仅一个 `BotRequest` 在途；等待期间真人合法响应或销毁会使在途响应过期丢弃；异常/超时/非法响应走 `fallbackAction` 并经 room 重新校验应用；`WorkerBotRunner` 负责 Worker 懒创建、超时终止/重建与 `dispose`，`DirectBotRunner` 仅用于无 Worker 环境/测试。
- 每局 `settled` 时自动向 `mahjong.local.matchRecords` 追加一条摘要（时间、局数、真人座位、公开座位/人机难度、`SettlementResult`（含花牌分项）、累计分数；最多 50 条，最新在前返回）；存储读写异常或损坏按降级处理，不阻塞牌局；大厅改昵称写入 `mahjong.local.nickname`。FR-06 的 `RecordsDialog` 打开时调用 `listLocalMatchRecords` 读取、清空时调用 `clearLocalMatchRecords`；`StatusBanner` 将 `RoomRuleError.message` 等命令异常显示为可关闭的中文错误横幅。在线对局不写本地对局记录（本地记录仅单机 FR-04/06）。
- **FR-09 本地存档与续局**：`save.ts` 定义 `LOCAL_SAVE_VERSION = 1`、`parseLocalSave`（版本/字段/JSON 克隆、`assertValidRoomState` + `assertValidGameState`、本地房间身份与默认规则、已记录局号范围校验、可选 `replayDraft` 校验）；`saveStore.ts` 实现原生 IndexedDB 单槽适配器（懒打开、`saves/current`、错误转 reject）和 `resolveSaveStore`（`saveStore:null` 禁用；Node 无 `window/indexedDB` 时为 `null`）；`session.ts` 每次 `refreshSnapshot`（结算记录写入后）把完整 `RoomState` 克隆 + `decisionCounter` + `recordedRounds`（及进行中 `replayDraft`）入保存队列（`pendingSave` 合并最新、单飞 `flushSaves` 串行，异常静默降级，`dispose` 仍落地最后待写）；恢复时加载/校验记录，初始化 `recordedRounds`（`settled` 当前局补登记防重）与 `decisionCounter`，恢复 `playing` 后经 `setTimeout(0)` 继续 `kickBots()` 人机调度；无效/不支持版本存档清理后回全新大厅。测试以内存 `LocalSaveStore` 覆盖保存/恢复/损坏/失败/确定性/队列，E2E 以真实 IndexedDB 覆盖桌面与 844×390 刷新续局。
- **FR-11 本地单机对局回放**：`replay.ts` 定义 `replayVersion: 1` 记录/草稿类型与严格解析（FR-13 起 `ruleConfig` 接受合法预设组合）、`replayStateAt`/`buildReplayStates`（仅 `createGame(ruleConfig, seed, dealerSeat)` + 顺序 `applyAction` 重建）、`verifyReplayRecord`、导出序列化/文件名、`listLocalReplays`/`clearLocalReplays`；`replayStore.ts` 实现独立 IndexedDB `mahjong-replays/replays`（`keyPath: "id"`、最多 50 条按 `playedAt` 淘汰最旧、错误降级）与 `resolveReplayStore`；`session.ts` 在 `startGame` 创建 `replayDraft`（`dealerSeat=game.dealerSeat`、seed=注入 seedFactory 输出），每个真人/人机成功动作（`submitHumanAction`/`tryApplyBotAction`）在状态刷新前追加 `{seat, action}`；`refreshSnapshot` 在进入 `settled` 时把完整记录写入 `replayStore`（异步静默降级）并清空草稿（恢复 `settled` 不重复写）；进行中草稿随 FR-09 存档可选 `replayDraft` 保存/恢复（旧存档无草稿则本局不补录，下一局正常采集）；`LocalRoomSnapshot`/在线协议不包含种子/动作日志。UI `ReplaysDialog`/`ReplayPlayer`/`replayDownload` 提供本地大厅回放列表、只读逐步/自动播放器（复用 `SeatPanel`/`SettlementPanel`/`TileFace`/`viewModel`，禁用操作）与 JSON 下载导出；不包含在线回放/导入/云端。E2E 以真实 IndexedDB 覆盖桌面与 844×390 播放/刷新/导出/清空。

### 5.8 在线好友房间与断线重连（FR-07 / FR-08 实现）

- **协议（`packages/protocol`）**：保持无本地包依赖；导出 `PROTOCOL_VERSION = 2`（FR-13 升级）、`RoomCommand`（`selectSeat`/`renameHuman`/`fillBot`/`clearBot`/`setBotDifficulty`/`setRuleConfig`/`startGame`/`transferHost`/`returnToLobby`/`leaveRoom`/`dissolveRoom`/`submitGameAction`）、`RoomCommandRequest { requestId, command }`、`RoomCommandAck`、`RoomJoinOptions { name?, protocolVersion?, reconnectToken? }`、`PublicRoomView`（含 FR-15 `turnDeadlineAt`/`turnTimeoutMs`）/`PublicSeatView`/`PublicRuleConfigView`、`ServerEvent { type:'claimTimeout', seat } | { type:'roomClosed', reason:'host_dissolved'|'abandoned'|'lobby_timeout' }`、错误码 `RECONNECT_EXPIRED`/`INVALID_RULE_CONFIG`、消息名 `command`/`event` 及 `parseRoomCommand`/`isWireAction`/`isPublicRuleConfigView` 校验。Colyseus 房间名 `mahjong`，创建/普通加入参数 `{ name, protocolVersion }`，重连参数 `{ reconnectToken, protocolVersion }`；旧协议版本客户端被拒绝并提示刷新。
- **服务端控制器（`apps/server/src/online/OnlineRoomController.ts`）**：不依赖 Colyseus/Express；持 `RoomState`、`sessionId ↔ playerId` 映射、玩家会话记录 `{ token, disconnected, reconnectTimer }`（令牌仅内存）、每会话最近 128 个 `requestId` 去重、`revision`、可注入 `scheduler`/`seedFactory`/`playerIdFactory`/`tokenFactory`/`botRunner`/`responseTimeoutMs`/`turnTimeoutMs`/`reconnectWindowMs`/`emptyRoomCleanupMs`/`onDisposeRequested`；提供 `previewJoin`/`join`、`disconnect`（保留座位/启动窗口计时）、`previewReconnect`/`reconnect`（校验并轮换令牌、解除旧会话映射、恢复同一座位/手牌，重连时重置响应窗口与出牌倒计时）、`getReconnectTokenForSession`、`getTurnDeadlineAt`/`getTurnTimeoutMs`、`leave`（永久离开清除令牌）、`dissolveRoom`（房主解散/广播 `roomClosed`/请求销毁）、窗口过期（`playing` 保留令牌，`lobby`/`settled` 释放；进入 `settled`/`lobby` 给已离线超时玩家重新计时）、大厅 10 分钟超时、无真人清理、`dispose`。响应超时在 `claim` 阶段按窗口键维护单一计时器，未响应合格真人（含离线）超时通过 `room.autoPassClaim` 自动过并广播 `claimTimeout`；FR-15 出牌阶段按回合键维护 `turnTimer`/`turnDeadlineAt`（真人座位，含离线），到期 `room.autoDiscard` 自动出牌；离开对应阶段/结算/销毁清除。服务端人机由控制器按座位升序串行异步推进（`handleBotRequest` + `fallbackAction` + `submitGameAction`，同一时刻一个决策在途，过期响应丢弃，绝不替离线真人行动）。
- **Colyseus 适配层（`apps/server/src/rooms/MahjongRoom.ts` + `schema/MahjongRoomState.ts`）**：Colyseus 0.18（`Room<{ state: MahjongRoomState }>`、`messages` map、`onCreate/onAuth/onJoin/onDrop/onLeave/onDispose`、`this.clock` 定时器包装、`autoDispose=false`）；公开 Schema 含 `ruleMinFan`/`ruleAllowRobbingKong`（FR-13）、`turnDeadlineAt`/`turnTimeoutMs`（FR-15）与 `handHistoryJson`（FR-14）。`onCreate` 生成 6 位唯一房间码（presence `$mahjong_rooms`）、`roomId=code`、`setPrivate(true)`、`maxClients=4`，配置注入控制器与 `onDisposeRequested → 延迟安全 disconnect`；`onAuth` 校验协议版本并走 `previewReconnect` 或 `previewJoin`；`onJoin` 槽位池/`StateView` 绑定仅本人 `PrivateSeatView`（`seat`/`json`/`reconnectToken` 均 `.view()`），按 auth 走 `reconnect` 或 `join`；`onDrop` 释放槽位并 `controller.disconnect`，后续 `onLeave` 通过 `droppedSessions` 跳过重复处理；consented `onLeave` 释放槽位并 `controller.leave`；`onDispose` 清理控制器并释放 presence。状态 Schema 公开字段保持不变且不含令牌；`privateViews` 固定 4 槽仅本人可见。`messages.command` 返回 `RoomCommandAck`，公开事件 `broadcast('event', event)`。
- **服务端入口与部署（`apps/server/src/server.ts`/`index.ts`）**：`createMahjongServer(config)` 返回 `defineServer({ rooms: { mahjong: defineRoom(createMahjongRoomClass(config)) }, express })`；保留 `GET /health`；按 `WEB_ORIGIN` 设置 CORS；`PORT` 默认 2567、`RESPONSE_TIMEOUT_MS` 默认 15000、`TURN_TIMEOUT_MS` 默认 20000、`RECONNECT_WINDOW_MS` 默认 300000、`ROOM_CLEANUP_MS` 默认 300000；`WEB_DIST`/默认 `apps/web/dist` 存在时 `express.static` 托管静态资源与 SPA fallback（支持 `/?room=CODE`）；同源生产模式 `pnpm build && pnpm --filter @mahjong/server run start` 单端口提供 Web 与在线房间。
- **Web 客户端（`apps/web/src/online/` + `ui/`）**：`@colyseus/sdk@0.18.10` 的 `Client` 以 `VITE_SERVER_URL`/开发默认 `http://127.0.0.1:2567`/生产同源连接；`OnlineRoomSession` 用 `client.create`/`joinById(code,{name})` 加入与 `joinById(code,{reconnectToken})` 重连，禁用 SDK 自动重连（`room.reconnection.enabled=false`）；订阅 `onStateChange` 从解码后的 Schema（含 ArraySchema 类数组集合）读取公开字段与此会话唯一可见的 `privateViews` 项构建同构 `OnlineRoomSnapshot`（含 `connectionState`/`roomCode`/`closedReason?`），不轮询；从私有槽位读取 `reconnectToken` 并保存到 `localStorage`（兼容读取并迁移旧 `sessionStorage`，不进入快照）。`resumeStorage.ts` 负责 `mahjong.online.resume` 读写/损坏与异常降级；页面内断线进入 `reconnecting` 并按 0.5s→1s→2s→4s 退避（总时长约 300 s）重试，过期/超时转 `expired`，收到 `roomClosed`/状态 `closed` 转 `closed` 并清理记录；`reconnect()` 支持页面刷新自动恢复，`dissolveRoom()` 发送命令并处理关闭；命令经 `room.request` ack 后等待 `revision >= ack.revision`，失败映射中文错误并拒绝在途等待（不重放）。`OnlineFlow` 在 `?room=CODE` 与本地记录匹配时自动恢复（StrictMode 安全延迟+取消），失败清除记录并在入口预填房间码/显示错误；`OnlineEntryView`/`OnlineRoomView` 提供联机入口、重连覆盖层（`online-reconnect-overlay`）、过期屏（`online-reconnect-expired`）、房间关闭屏（`online-room-closed`）与返回入口；`LobbyView`/`TableView`/`SettlementPanel` 对房主提供“解散房间”+页面内二次确认；`viewModel.getTableStatus` 在当前行动/等待座位为离线真人时显示“等待 座位 X 重连…”。URL 查询 `?room=CODE` 随加入/离开/返回预填更新；在线对局不写本地记录。

### 5.9 PWA 离线壳、音效与体验完善（FR-12 实现）

- **PWA 离线壳**：`apps/web/public/manifest.webmanifest`（名称/简体中文/standalone/landscape/主题色/192+512 PNG 图标含 maskable）、原创本地生成 `icons/icon-192.png` 与 `icon-512.png`、`index.html` 清单/图标/主题链接；`apps/web/public/sw.js` 使用版本化缓存 `mahjong-shell-v1`，`install` 预缓存应用壳 + 42 张牌面 + 构建注入的 `assets/index-*.js|css`、`assets/bot.worker-*.js` 后 `skipWaiting`，`activate` 清理旧 `mahjong-shell-*` 并 `clients.claim`。`apps/web/vite.config.ts` 的 `pwaPrecachePlugin` 仅在生产构建 `closeBundle` 时读取 `dist/assets` 并替换 `sw.js` 中 `PRECACHE_BUILD_ASSETS` 占位；`main.tsx` 仅生产环境注册 SW（失败静默降级，开发模式不注册以免干扰 HMR）。
- **请求与缓存边界**：SW 仅处理同源 `GET` 静态资源与页面导航；跳过 `/matchmake`、`/health`、`/api` 前缀、跨域、非 GET 与带 `Authorization` 请求；导航 network-first 失败回退缓存 `/`/`index.html`，其余静态资源 cache-first（缺失网络获取并写缓存）；缓存匹配使用 `ignoreVary: true` 规避压缩响应的 `Vary: Accept-Encoding` 造成离线未命中。SW 不缓存在线房间状态、重连令牌、matchmaking/API 响应，不支持离线在线对局或离线操作队列；离线能力仅覆盖本地单机。
- **离线提示与错误映射**：`useOnlineStatus` 监听 `online`/`offline`，`LobbyView`/`OnlineEntryView` 显示不阻塞的 `offline-banner`，恢复网络自动消失；`online/errors.ts` 把 `Failed to fetch`/`NetworkError`/`offline` 等映射为中文网络不可用提示，联机入口离线创建/加入不崩溃。
- **音效与动效**：`ui/sound.ts` 懒创建/恢复 `AudioContext` 并以 oscillator/gain 合成短音（`click/select/discard/claim/win/settle`，无外部音频文件、无新依赖），异常/无 AudioContext 静默返回；`useSoundPreference` 读写 `mahjong.settings.sound`（默认开启，损坏/不可用降级），大厅与牌桌 `sound-toggle`（`aria-pressed`）共享；`TableView` 从相邻快照派生弃牌/副露/轮次/结算提示音，不修改 core/room/AI；CSS 新增 ≤200ms 的欢迎卡/结算/对话框/按钮反馈动效，沿用 `prefers-reduced-motion: reduce` 缩短过渡与动画。
- **规则说明与新手引导**：`RulesDialog` 为静态简体中文分节说明（牌张/花牌/番数/底分/轮庄/截胡/暗杠/响应超时/操作/模式/本地数据/离线安装），大厅/牌桌/联机入口的 `rules-button` 可打开；`preferences.ts` 的 `mahjong.onboarding.dismissed` 记录本地大厅首次欢迎卡关闭（在线模式不显示），关闭后刷新不再提示且仍可手动打开规则。
- **无障碍**：`useFocusTrap` 统一保存打开前焦点、打开时聚焦首个可聚焦元素/容器、Tab 循环并在关闭/卸载恢复焦点，应用于 `RulesDialog`、`RecordsDialog`、`ReplaysDialog`、`ReplayPlayer`、`DissolveConfirm`、`SettlementPanel`（回放隐藏返回控制时不启用，避免抢占回放控制）；遮罩关闭时阻止 mousedown 默认焦点转移；`phase-status` 保持 `role="status" aria-live="polite"`，新增按钮具 `aria-label`/`aria-pressed`，触控目标 ≥44px，键盘 Tab/Enter/Space/Esc 流程保持。
- **测试与构建**：新增 `apps/web/tests/pwa.test.ts`（manifest/图标/42 牌面/index 链接、SW 预缓存/旧缓存清理/跳过边界/导航与静态缓存策略、音效与引导偏好存储/异常降级、无 AudioContext 不抛错）与在线错误映射用例；`playwright.config.ts` 增加生产预览 webServer（`build && preview`，4173）；`e2e/pwa.spec.ts` 在桌面 + 844×390 验证 manifest/图标、SW 接管与缓存、断网刷新离线本地大厅/补人机/开局/出牌/人机行动、在线入口离线中文错误与恢复网络提示消失；`e2e/experience.spec.ts` 验证规则分节/滚动/焦点陷阱/恢复/遮罩、首次引导持久化、音效开关持久化、记录/回放/解散对话框焦点与 reduced-motion。

### 5.10 规则变体（FR-13 实现）

- **Core 唯一真源**：`packages/core/src/ruleConfig.ts` 定义 `RULE_PRESETS`（`standard` minFan 8 / `casual` minFan 4 / `open` minFan 0）、`isRuleMinFan`、`isValidRuleConfig`（严格字段集合与 `allowMultipleWinners===false` 约束）、`createRuleConfig`、`getRulePresetId`、`isStandardRuleConfig`、`formatRuleConfig`；`DEFAULT_RULE_CONFIG` 保持标准国标；`createGame`/`assertValidGameState` 调用校验；`engine.ts`/`claims.ts`/`scoring.ts` 已按 `config.minFan` 与 `allowRobbingKong` 执行（0/4 门槛允许低番和牌，关闭抢杠和时补杠跳过 `robbing_kong` 阶段），默认配置同 seed 结果不变；MCR 82 番/花牌/底分 8/轮庄/截胡固定。
- **Room 与本地**：`packages/room` 新增 `INVALID_RULE_CONFIG`、`ruleConfigChanged` 事件、`createRoom({ruleConfig?})` 校验与 `setRuleConfig(actor, ruleConfig)`（仅房主/大厅，非法/非大厅/非房主拒绝）；`assertValidRoomState` 使用 `isValidRuleConfig`。本地 `LocalRoomSnapshot.ruleConfig`、`LocalRoomSession.setRuleConfig`（委托 room）；`save.ts`/`replay.ts`/`records.ts` 改用 `isValidRuleConfig` 接受合法预设组合，旧标准存档/回放/记录兼容，`LocalMatchRecord.ruleConfig?` 记录当手规则；进行中草稿/存档/回放随每局 `ruleConfig` 保存与确定性重建；本地 `BotRequest.minFan` 取当前房间规则。
- **在线（协议版本 2）**：`PROTOCOL_VERSION = 2`；`PublicRuleConfigView` 与 `isPublicRuleConfigView`；`RoomCommand` 新增 `setRuleConfig`；`PublicRoomView.ruleConfig`；`OnlineRoomController.setRuleConfig` 委托 room 并递增 revision/公开广播；`MahjongRoomState` 新增公开 `ruleMinFan`/`ruleAllowRobbingKong`，`MahjongRoom.syncState` 同步；控制器服务端人机 `BotRequest.minFan` 取房间规则；Web `OnlineRoomSession.setRuleConfig` 发送命令并校验返回码，`buildSnapshot` 从 Schema 解析 `ruleConfig` 到 `OnlineRoomSnapshot`/`RoomViewSnapshot`（保持本地/在线同构）；旧协议客户端被明确拒绝。
- **AI**：`BotRequest.minFan` 必填、`BotContext.minFan?` 默认 8；`chooseActionOrThrow` 校验门槛（非法抛 `RangeError` 由 `chooseAction` fallback）；`hard.ts` 的 `evaluateTenpaiValue`/`evaluateWinningCache`/候选/副露/杠评估全链路传入 `minFan`（缓存 key 含门槛），只在达到当前门槛时计入听牌价值；仍只读 `PlayerView`/`legalActions`、确定性、无新依赖；本地 Worker/Direct 与服务端控制器均传当前门槛。
- **UI**：`LobbyView` 新增 `rules-panel`——本地大厅与在线房主可切换 `rule-preset-standard|casual|open` 与 `rule-robbing-kong`（`aria-pressed`，仅大厅/非 busy/在线连接中禁用），在线非房主显示只读 `rule-readonly-label`；`rule-current-label` 与动态 `lobby-rules-note`；`TableView` 顶栏 `table-rule-label`（短标签 + 完整 title）、`SettlementPanel` `settlement-rule-label`、`RecordsDialog` `record-rule-label`、`ReplaysDialog`/`ReplayPlayer` `replay-rule-label`；`RulesDialog` 增补规则变体/固定项说明；`viewModel.ts` 导出 `formatRuleConfigLabel`/`formatRuleConfigShort`/`formatRuleSummary`，`MatchRecordView.ruleLabel` 对旧记录缺省标准国标；CSS 新增规则面板/开关/标签/移动横屏紧凑样式。
- **测试**：新增 `packages/core/tests/ruleConfig.test.ts`（7 例：预设/校验/格式化、默认同 seed 一致、4 番自摸/0 番点和及支付、抢杠和开关）、`packages/protocol/tests/protocol.test.ts`（版本 2/setRuleConfig 解析）、room 3 例（createRoom/权限/跨局切换）、controller 2 例（权限/阶段/公开同步与服务端人机 minFan）、network 1 例（双客户端规则公开同步/非房主/非法/开局锁定）、AI hard 新用例（minFan 门槛与非法兜底）、`apps/web/tests/ruleVariants.test.ts`（6 例：本地大厅切换/锁定、存档恢复与旧兼容、回放/草稿校验、记录兼容/非法跳过、BotRequest minFan、会话记录规则）、`uiViewModel.test.ts` 规则标签用例、`e2e/rule-variants.spec.ts`（桌面 + 844×390 本地全流程规则切换/存档/结算/记录/回放/跨局切换；桌面双浏览器联机房主修改/访客只读同步/牌桌标签/解散）；更新既有 `local-game`/`localPersistence`/`localRoom`/`localSave`/`flower` 断言适配新增 `ruleConfig` 字段。

### 5.11 账号、云端战绩与大厅自动解散（FR-14 实现，ADR-0012）

- **持久化与迁移**：`apps/server/src/account/database.ts` 的 `ACCOUNT_MIGRATIONS` v1 创建 `accounts`/`sessions`/`online_hand_records` 与索引；`openAccountDatabase({ path, now? })` 负责建目录、`:memory:`、WAL、外键与事务化迁移（`schema_migrations`）；`stores.ts` 实现 `SqliteAccountStore`/`SqliteSessionStore`/`SqliteCloudRecordStore`（幂等 append、键集分页、汇总、账号级查询/清空/级联）。`server.ts` 按 `config.dbPath > MAHJONG_DB_PATH > (NODE_ENV=test ? ':memory:' : data/mahjong.sqlite)` 打开数据库，创建 `AccountService`、注册路由并在 `onShutdown` 关闭数据库。
- **账号服务**：`accountService.ts` 定义 `AccountError`（错误码/HTTP 状态/中文消息）与 `AccountService`：登录名 `^[A-Za-z0-9_]{3,24}$` 小写规范化，密码 8–64 码点且无控制字符（循环检查避免控制字符正则），scrypt 异步哈希（N=16384,r=8,p=1,keylen=64、16 字节盐、`timingSafeEqual`、不存在账号 dummy verify），会话 32 字节随机令牌仅存 SHA-256（默认 30 天，可配 `SESSION_TTL_MS`），登录/注册轮换、改密撤销其他会话、登出/删除撤销、删除需密码确认并级联清理；`username` 与 `nickname` 分离（展示昵称默认 `牌友`+6 位随机数字，可改，不取自登录名），登录名不进入房间/记录/他人响应；云端战绩按账号严格隔离（跨账号/不存在统一 `NOT_FOUND`）。`rateLimiter.ts` 内存滑动窗口：每 IP `auth:<ip>` 5 分钟 20 次注册/登录，IP+用户名 15 分钟 5 次登录失败。
- **REST 与安全边界**：`accountRoutes.ts` 注册 `/api/auth/register|login|logout|me|password|delete` 与 `/api/records`、`/api/records/:id`；JSON 16KB 上限、`Cache-Control: no-store`、`nosniff`；非 GET 校验 Origin（白名单或同源）与 `Content-Type: application/json`；错误统一 `{ error: { code, message } }`，未知异常 503 仅记录错误类名；`server.ts` CORS 仅对显式来源返回 `Allow-Credentials: true`，`*` 不带凭证；Cookie `mahjong_session` 为 `HttpOnly; SameSite=Lax; Path=/`，HTTPS/`COOKIE_SECURE=true` 时 `Secure`。令牌/密码/用户名不写日志。
- **在线房间账号绑定**：`MahjongRoom` 配置注入 `resolveAccountIdFromCookie`，`onAuth(_client, options, context)` 读取握手 `context.headers` Cookie 解析有效会话并仅存于 auth 数据；`onJoin` 把 `accountId` 传入 `controller.join(..., accountId)`（重连保留原记录 `accountId`），公开 Schema/`PlayerView`/事件/日志均不包含 `accountId` 或登录名。
- **公开牌局历史与云端写入**：协议新增 `OnlineHandRecord`、`HandSeatSummary`/`HandSettlementResult` 等公开类型；`OnlineRoomController` 在状态进入 `settled` 时由 `recordSettledHand` 组装公开摘要（局号、时间、公开规则、庄家、公开座位展示昵称/人机难度、公开结算番种/总番/底分/分数变化、结算后累计分数；无手牌/牌墙/种子/动作日志/暗杠细节/账号信息），追加到内存历史并最多保留 100 局，通过公开 Schema `handHistoryJson` 同步；同时为房间内**已登录账号的真人座位**各写一条云记录（键 `(account_id, room_instance_id, round)` 幂等；访客不写；本地单机不上传）；写库异常捕获并以通用日志降级，不阻塞牌局。`OnlineRoomSnapshot.handHistory` 经 `parseHandHistoryJson` 严格校验解析。
- **大厅自动解散**：`DEFAULT_LOBBY_AUTO_DISSOLVE_MS = 600000`（`LOBBY_AUTO_DISSOLVE_MS` 可配）；`syncLobbyTimer(previousStatus)` 在进入大厅（建房/`returnToLobby`）时启动，在大厅内操作时保持，`startGame`/关闭/销毁/无真人清理时清除；到期 `handleLobbyAutoDissolve` 调用房主的 `dissolveRoom` 语义并广播 `roomClosed { reason: 'lobby_timeout' }`、置 `closed`、释放房间码、经 `requestDispose('lobby_timeout')` 请求销毁；无真人清理独立生效（FR-15 起默认 300 s）。`ServerEvent.roomClosed.reason` 与客户端 `OnlineClosedReason` 加入 `lobby_timeout`。
- **Web 账号与记录 UI**：`account/accountApi.ts`（`credentials:'include'`、错误映射、分页校验）、`account/AccountContext.tsx`（`AccountProvider`/`useAccount`，初始化失败按访客降级）；`AuthDialog`（登录/注册、隐私说明、焦点陷阱）、`AccountDialog`（本人登录名、改昵称/改密码、战绩入口、登出、密码确认删除）、`CloudRecordsDialog`（汇总/分页/清空二次确认/错误重试/`HandDetailCard`）、`RoomHistoryDialog`（房间公开历史倒序 + 详情）、`HandDetailCard`；`LobbyView` 账号面板与在线房间栏历史入口/10 分钟提示，`OnlineEntryView` 账号按钮/昵称预填，`OnlineRoomView` 历史对话框与 `lobby_timeout` 关闭屏，`TableView` 顶栏历史按钮；样式与移动横屏适配（触控目标 ≥44px；对话框入场动效改为无缩放位移以避免首帧触控目标小于 44px）。本地记录/回放仍仅本机；访客无需账号即可完整游玩与查看房间历史。
- **测试**：`apps/server/tests/account.test.ts`（14 例：内存/文件数据库迁移、存储/级联/分页/去重/汇总、密码/令牌/Cookie、注册/登录/登出/过期/限流/改昵称/改密/删除/账号隔离/ Cookie 解析、REST 集成含 Origin/Content-Type/畸形 JSON/安全 Cookie/越权与清空）、`onlineRoomController.test.ts`（新增历史/云端仅登录真人写入、访客不写、回大厅保留、重复不重复写、重连保留账号、写库失败不阻塞、大厅超时 600000/操作不重置/开局取消/回大厅重置）、`onlineRoomNetwork.test.ts`（`handHistoryJson` 初始值）、`apps/web/tests/account.test.ts`（8 例：API 请求/凭证/错误/网络/分页校验、历史记录解析/非法跳过/流局）、`e2e/account-records.spec.ts`（桌面+移动账号生命周期/隐私/触控目标；桌面登录房主+访客完整在线对局：双方查看房间历史、仅房主有云端记录；大厅 10 分钟提示）。
- **已知边界**：房间历史仅存内存且最多 100 局，房间销毁后访客历史不可恢复（云端记录仅登录真人且持久）；账号无密码找回（无邮箱/手机）；单实例内存限流与 SQLite 部署不做多实例共享；不做公开匹配。

### 5.12 对局体验重做（FR-15 实现，ADR-0010 更新）

- **重连增强**：`resumeStorage.ts` 默认使用 `localStorage` 键 `mahjong.online.resume`，缺省时兼容读取并迁移旧 `sessionStorage`，`clearResumeSession` 清理两处；`session.ts` 页面内重连循环总时长默认 300 s。服务端默认 `DEFAULT_RECONNECT_WINDOW_MS = 300_000`、`DEFAULT_EMPTY_ROOM_CLEANUP_MS = 300_000`；`expirePlayer` 在 `playing` 阶段保留离线座位与重连令牌（不自动代打），仅在 `lobby`/`settled` 释放座位；`resyncOfflinePlayerTimers` 在对局进入 `settled`/`lobby` 时给已离线且无计时器的玩家重新完整窗口；`reconnect` 清除并重排当前出牌计时器。
- **出牌倒计时**：`packages/room` 新增 `autoDiscard(state, seat)`（校验 `playing`/`discard`/当前座位，经 `getLegalActions` 优先打出 `drawnTiles[seat]`，无摸牌时选最后一个合法 `discard`，经 `applyGameActionForSeat` 推进，不自动胡/杠）。协议 `PublicRoomView` 与 Schema 新增公开 `turnDeadlineAt`（0 表示无）与 `turnTimeoutMs`；`OnlineRoomController` 新增 `DEFAULT_TURN_TIMEOUT_MS = 20_000`、选项 `turnTimeoutMs`、`turnTimer`/`turnKey`/`turnDeadlineAt`，在 `commitState` 后按回合键同步（仅真人 `discard` 阶段，含离线；同一回合不重置；超时自动出牌；claim/结算/大厅/销毁清除），`server.ts` 解析 `TURN_TIMEOUT_MS`。
- **Web 客户端**：`OnlineRoomSnapshot`/`RoomViewSnapshot` 解析并暴露 `turnTimer`（`seat`/`deadlineAt`/`timeoutMs`）及 `turnDeadlineAt`/`turnTimeoutMs`；`TableView` 250ms 刷新剩余秒数与环形进度，显示在对应座位卡（自己 `turn-timer`，对手 `seat-timer-*`），最后 5 秒高亮；客户端不执行超时。
- **牌桌 UI 重做**：新增独立样式 `apps/web/src/table-redesign.css`（在 `main.tsx` 中于 `styles.css` 后导入，避免与大厅 `.seat-card` 冲突使用 `.seat-profile`）；`TableView` 移除整条顶栏，右上角悬浮 `table-menu-button`（在线“退出”/本地“菜单”）打开 `TableMenu`（`table-menu` 面板，`room-history-button`、`rules-button`、`sound-toggle`、`dissolve-room`、`table-leave-room`、`table-menu-close`）；`SeatPanel` 重构为轻量座位卡（首字头像、风位/庄家/离线/分数/倒计时）+ 花牌/副露，`RiverBoard` 将四家 `DiscardRiver` 围绕风盘布局；桌心风盘保留 `wall-remaining`/`round-label`/`table-rule-label`/`phase-status`；`ReplayPlayer` 同步使用 `RiverBoard`；手牌/操作按钮/移动横屏使用 `clamp()` 自适应与 ≥44px 触控目标。
- **测试**：`packages/room/tests/room.test.ts` 新增 `autoDiscard` 2 例；`onlineRoomController.test.ts` 新增出牌倒计时 3 例并调整 claim 断言；`onlineReconnectController.test.ts` 更新 playing 超窗口保留令牌并新增结算重新计时 1 例；`onlineRoomNetwork.test.ts` 更新对局中重连与公开 `turnDeadlineAt`/`turnTimeoutMs` 断言（11 例）；`onlineHelpers.test.ts` 新增默认 localStorage/旧 sessionStorage 迁移用例；E2E 更新 `local-game`/`online-game`/`experience`/`account-records`/`rule-variants` 适配 localStorage 与悬浮菜单；新增 `e2e/table-redesign.spec.ts`（关闭页面重开恢复 + 20 秒倒计时自动打出摸到的牌 + 悬浮菜单；桌面与 844×390/667×375 横屏布局/触控/焦点）。
- **边界**：本地单机不设计时；`playing` 令牌在房间存活期间有效，免费托管重启/休眠或全员离线超过 `ROOM_CLEANUP_MS` 后房间消失导致重连过期；倒计时自动出牌不自动胡/杠。

### 5.13 人机节奏、公开牌尺寸与对局内助手（FR-16 实现）

- **人机随机延迟**：`OnlineRoomController` 以 `DEFAULT_BOT_DELAY_MIN_MS = 1000`/`DEFAULT_BOT_DELAY_MAX_MS = 10000`、`botDelayMinMs`/`botDelayMaxMs`/`botDelayRandom?` 替代固定 `botDelayMs`，`scheduleBotPump` 用 `nextBotDelayMs()` 随机等待后再 `runBotStep`（仍按当前状态重新评估，过期决策不应用）；`server.ts` 解析 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（`NODE_ENV=test` fallback 0，非法/min>max 回退默认），`MahjongRoom` 透传。本地 `local/constants.ts`/`types.ts`/`session.ts` 增加 `DEFAULT_BOT_DELAY_MIN_MS/MAX_MS`、`LocalRoomOptions.botDelayMinMs/botDelayMaxMs/botDelayRandom?`、Vite env `VITE_BOT_DELAY_*`（`MODE=test` 默认 0）；`drainBots` 在每次请求前 `waitBotDelay`，room 变化/销毁时放弃或重新评估，`dispose` 清计时并 resolve。`playwright.config.ts` `webServer.env` 统一设 `BOT_DELAY_MIN_MS=20`/`BOT_DELAY_MAX_MS=60`/`VITE_BOT_DELAY_*` 保持 E2E 快速。
- **桌面公开牌尺寸**：`table-redesign.css` 新增 `@media (min-width: 900px) and (orientation: landscape)` 覆盖 `--tile-river: 32px`、`--tile-meld: 36px`、`--tile-flower: 32px` 与牌河槽位/间距；移动端保持原 `clamp()` 紧凑尺寸。
- **手牌助手纯函数**：新增 `packages/ai/src/advice.ts`（`analyzeHandAdvice(view, ruleConfig)` 与 `AdviceWaitTile`/`DiscardAdvice`/`FanTableCount`/`HandAdvice`），从 `packages/ai/src/index.ts` 导出；只读本人 `PlayerView` 与 `RuleConfig`，复用 `buildRemainingCounts`/`calculateUkeire`/`getOwnTiles`/`removeOneTile` 与 core `calculateShanten`/`calculateShantenForHand`/`findWinningTiles`/`evaluateWin`/`MCR_FAN_TABLE`；提供可胡（自摸/点和及番数）、向听/听牌、听牌张剩余与预计番数/门槛、按向听→进张→听牌番值排序的推荐出牌、花牌计数与 82 番分组计数。
- **对局 UI**：新增 `HandAssistant.tsx`（`hand-assistant` 助手条，桌面两行/手机横屏紧凑；`assistant-*` testid）与 `FanTableDialog.tsx`（`fan-table-dialog` 分组番型表、`fan-table-total`/`fan-table-summary`/`fan-group-*`）；`TableView` 在 `hand-zone` 顶部按 `useMemo(() => analyzeHandAdvice(view, ruleConfig))` 渲染助手（仅 `playing`），手牌加 `data-recommended`/`hand-tile--recommended` 金色角标，`ActionBar` 加 `highlightHu` → `action-btn--hu-pulse`（reduced-motion 禁用动画），退出菜单新增 `fan-table-button`（“番型规则”）；`table-redesign.css` 新增助手条、番型表、推荐角标、可胡脉冲样式。回放不显示助手；协议/服务端接口无变化。
- **测试**：`packages/ai/tests/advice.test.ts`（5 例：可胡自摸/点和与番表 82/88 番 7 种、听牌剩余与花牌番数、推荐排序、低番门槛随规则变化、吃碰无摸牌形态）；`onlineRoomController.test.ts` +3（随机区间延迟、非法配置、默认 1000–10000 区间）；`apps/web/tests/localRoom.test.ts` +2（本地 1s 延迟与销毁取消、非法选项）；`e2e/hand-assistant.spec.ts`（桌面+844×390+667×375 助手/番型表/桌面牌河≥30px/无溢出；桌面菜单入口）；既有 E2E 在短 bot 延迟 env 下全部回归。
- **边界**：助手为只读参考，不自动出牌/胡牌、不展示对手手牌/牌墙/种子；人机延迟只影响节奏，同 seed 决策与回放结果不变；测试环境延迟 0、E2E 20–60ms，线上默认 1–10 秒。

## 6. 部署

- **运行环境**：Node.js 22+、pnpm 10+；桌面与手机浏览器客户端。
- **开发**：`pnpm dev` 并行启动 `apps/web`（Vite 5173）与 `apps/server`（Colyseus 2567）；本地模式不依赖服务器；在线模式开发期 Web 默认连接 `http://127.0.0.1:2567`（`VITE_SERVER_URL` 可覆盖），服务端按 `WEB_ORIGIN` 允许 CORS。`pnpm test:e2e` 的 Playwright `webServer` 同时启动 server（2567）、web 开发（5173）与 web 生产预览（`build && preview`，4173；用于 PWA 离线用例）。
- **生产（P1 + FR-14）**：`apps/web` 构建为静态资源；`apps/server`（单实例 Node、活跃房间驻留内存、FR-14 账号/会话/云端战绩落本地 SQLite、无 Redis/外部数据库）在 `apps/web/dist` 存在时默认同源托管 Web 静态资源与 SPA fallback，也可独立静态托管并通过 `VITE_SERVER_URL`/反向代理连接服务器。环境变量见 `.env.example`：`PORT`（默认 2567）、`WEB_ORIGIN`（CORS 白名单，逗号分隔；FR-14 账号 Cookie 要求显式来源，账号部署勿用 `*`）、`WEB_DIST`、`RESPONSE_TIMEOUT_MS`（默认 15000）、`TURN_TIMEOUT_MS`（默认 20000）、`RECONNECT_WINDOW_MS`（默认 300000）、`ROOM_CLEANUP_MS`（默认 300000）、`LOBBY_AUTO_DISSOLVE_MS`（默认 600000）、`BOT_DELAY_MIN_MS`（默认 1000）、`BOT_DELAY_MAX_MS`（默认 10000）、`MAHJONG_DB_PATH`（默认 `<repo>/data/mahjong.sqlite`）、`SESSION_TTL_MS`（默认 30 天）、`COOKIE_SECURE`（HTTPS 生产设 `true`）；Web 侧 `VITE_SERVER_URL` 可选，本地人机延迟可用构建期 `VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS` 覆盖（默认 1000/10000）。`data/` 与 `*.sqlite*` 不提交版本库，部署需限制数据目录/数据库文件权限并备份；HTTPS 终止代理需保留 `X-Forwarded-Proto`（或显式 `COOKIE_SECURE=true`）。FR-12 生产产物额外包含 `/manifest.webmanifest`、`/sw.js`、`/icons/icon-192.png`、`/icons/icon-512.png`；PWA 安装与 Service Worker 需 HTTPS（或 localhost/127.0.0.1）及根路径同源部署，独立静态托管也应完整提供这些文件并避免对 `sw.js` 做长缓存。
- **扩展性边界**：不支持多实例水平扩展（内存房间无法共享，SQLite 为单机文件、内存限流不跨进程）；如未来需要，另写 ADR（共享状态/粘性路由等）。
- 健康检查 `GET /health` 返回 `{ status: 'ok', version }`；服务器重启丢失所有活跃房间与内存房间历史（FR-14 账号、会话与云端战绩保留在 SQLite），部署/备份/恢复见 `docs/OPERATIONS.md`。

## 7. 关键裁决与不做项

- [ADR-0001](adr/0001-typescript-monorepo-web-stack.md)：TypeScript strict + pnpm workspace + React/Vite + DOM/SVG，不用 Phaser/Pixi。
- [ADR-0002](adr/0002-unified-room-seat-model.md)：4 座房间/座位模型为一等公民，本地模式即本地房间，核心不区分真人与人机。
- [ADR-0003](adr/0003-online-authoritative-colyseus.md)：在线房间采用 Colyseus 0.18 服务端权威架构，服务器运行人机并按座位裁剪视图。
- [ADR-0004](adr/0004-dazhong-mahjong-rules-config.md)：默认 136 张无花牌大众麻将规则口径与显式规则配置（**已被 ADR-0007 取代**）。
- [ADR-0007](adr/0007-mcr-81-fan-no-flowers.md)：国标 81 番（不带花牌）与 8 番起和结算、MCR 底分 8 支付、每局轮庄（**已被 ADR-0009 取代**）。
- [ADR-0008](adr/0008-gb-mahjong-js-scoring-engine.md)：国标番表算番采用 MIT 的 gb-mahjong-js 纯 JS 求解器，经 `scoring.ts` 适配层隔离。
- [ADR-0009](adr/0009-mcr-144-flowers.md)：采用 144 张标准国标麻将（8 花牌与补花、82 番含花牌每张 1 番）；牌面采用 `zddd312/mahjong-tiles` 42 张 PNG（M+ 许可，保留署名）。
- [ADR-0010](adr/0010-custom-reconnect-token.md)：应用层 192 bit 重连令牌 + `joinById` 自定义重连与显式房间清理，不使用 Colyseus `allowReconnection`（FR-15 更新：令牌存 `localStorage`、默认 5 分钟窗口/清理、`playing` 令牌不过期）。
- [ADR-0011](adr/0011-configurable-rule-variants.md)：可配置规则变体（起和门槛 0/4/8 预设与抢杠和开关、默认标准国标不变、MCR 82 番固定、在线协议版本 2）。
- [ADR-0012](adr/0012-accounts-sqlite-cloud-records.md)：可选用户名+密码账号、`node:sqlite` 持久化账号/会话/在线战绩、隐私最小化与访客模式保留、好友房牌局历史、大厅 10 分钟自动解散、禁止公开匹配。
- [ADR-0005](adr/0005-guest-access-in-memory-rooms.md)：访客昵称 + 房间码/链接 + 重连令牌；P1 无账号、无数据库、内存房间（**部分被 ADR-0012 补充/取代**：访客模式保留，FR-14 增加可选账号、SQLite 与大厅超时自动解散，活跃房间仍内存）。
- [ADR-0006](adr/0006-heuristic-ai-player-view.md)：AI 只读 PlayerView，启发式分层，P1 不引入 ML/ONNX。

**当前明确不做**：四川/立直规则；第二套番表/自定义番表（MCR 82 番固定；起和门槛 0/4/8 与抢杠和开关已按 FR-13/ADR-0011 开放）；包三家/错和罚分/一炮多响/完整四圈 16 局流程；公开匹配/房间大厅/自动撮合、好友关系/社交动态、排行榜、第三方登录/OAuth/邮箱手机验证、密码找回；观战、聊天/语音；原生 App；本地对局/回放上传云端；多实例扩展/Redis/ORM；自动 AI 接管掉线真人、本地单机出牌倒计时、自动胡/杠（在线真人出牌 20 秒倒计时自动打出一张牌已按 FR-15 开放）；机器学习 AI。
