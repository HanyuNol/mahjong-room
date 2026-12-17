# 功能规格：本地单机房间（FR-04）

> 状态：开发中（用户已确认 2026-12-17）　·　关联 PRD：FR-04　·　分支：feature/local-room
> 归属阶段：P1（MVP）　·　依赖：FR-01/FR-02（规则/结算）、FR-03（房间/座位状态机）、FR-05（AI 与消息适配器）　·　下游：FR-06（大厅/牌桌/对局记录界面接入本地房间）

## 1. 背景与目标

在浏览器本地实现**离线单机房间运行时**：1 名真人 + 3 个人机，复用 `@mahjong/room` 的房间/座位状态机、`@mahjong/core` 的牌局规则与结算、`@mahjong/ai` 的 AI 策略与消息适配器。大厅可自选座位、补/删人机、调整难度；真人昵称可在大厅修改并保存在本机；开局后真人通过本地会话提交动作，人机由 Web Worker（或测试环境的等价本地执行器）自动完成出牌/响应，直到和牌/流局结算；结算后房主可回大厅再开下一局。每局结算自动保存一条**本地对局记录摘要**（只含公开摘要，不做续局/回放）。

本 FR 交付**无界面层的本地房间会话、人机调度、Worker 适配，以及本地昵称记忆/对局记录摘要的存储与读写 API**（放在 `apps/web/src/local/`）；大厅/牌桌/对局记录列表与清空界面、完整浏览器交互与 Playwright 桌面/手机横屏整局流程属于 **FR-06**。不做在线/服务器/Colyseus、多真人同机、刷新续局/版本化存档（P2 FR-09）、完整回放/动作日志/种子导出（P2 FR-11）、PWA/动效、困难 AI（P2 FR-10）、账号/云端战绩/排行榜（P3 FR-14）。

> 后续进展：FR-09 本地存档与续局已实现（IndexedDB 单自动存档槽 `mahjong-local/saves/current`、`saveVersion: 1`、`loadLocalRoom` 恢复 `lobby/playing/settled`，详见 [`local-save-resume.md`](local-save-resume.md)）；本规格中“不做刷新续局”保留为 FR-04 交付时边界，本地昵称/对局记录（`localStorage`）与存档（IndexedDB）互不混用。

## 2. 需求（要什么）

### 2.1 本地房间身份与生命周期

- 本地房间固定只有 **1 名真人**（房主）：内部 `playerId = "local-human"`，昵称可在大厅修改并记住（存本机 localStorage，默认 `"本地玩家"`），仍受房间昵称校验约束；固定使用一个合法的 6 位内部房间码（`"MJHALL"`，本地不展示、不用于联机）。
- 创建时昵称来源：从本机存储读取已保存昵称并校验；缺失/非法/读取失败时回退 `"本地玩家"`；初始 `hostSeat` 默认座位 0。
- 创建后的初始状态：`lobby`，真人在 `hostSeat`，其余 3 座为空；`round = 0`、`nextDealerSeat = 0`；使用 P1 默认 `RuleConfig`（标准国标 144 张含 8 花牌与补花、82 番（含花牌每张 1 番）、8 番起和、截胡、可抢杠）。
- 大厅命令全部委托 `@mahjong/room` 的纯函数，并保留其错误码/中文消息（抛 `RoomRuleError`）：
  - `selectSeat(seat)`：真人换到空座；`hostSeat` 跟随；不可换到已占座位（`SEAT_TAKEN`）。
  - `fillBot(seat, difficulty)` / `clearBot(seat)` / `setBotDifficulty(seat, difficulty)`：房主补/删人机、调整难度（`easy`/`normal`）；仅 `lobby` 合法。
  - `setNickname(name)`：仅 `lobby`（开局后锁定；`returnToLobby` 回大厅后可再改）。调用 `packages/room` 新增的大厅改名命令 `renameHuman(state, playerId, name)`：`trim()` 后 1–16 个 Unicode 码点、无控制字符（`INVALID_NAME`）、房间内其他真人不可重名（`NAME_TAKEN`）、未知玩家 `PLAYER_NOT_FOUND`、非 `lobby` `INVALID_STATE`、同名（规范化后）无操作成功；成功后产生 `playerRenamed` 事件，不改变座位/房主/人机/局数/牌局。本地会话再把规范化昵称写入本机存储。
  - `startGame()`：仅 `lobby` 且 4 座全满（即 1 真人 + 3 人机）时合法，否则 `CANNOT_START`；由本地会话生成局种子并调用房间 `startGame`，`round` 递增，首局庄家固定座位 0（即使真人不在 0 号位），之后取 `nextDealerSeat`。
  - `returnToLobby()`：仅 `settled` 且房主可调用；保留座位/人机/难度/`round`/`nextDealerSeat`，清空牌局，回到 `lobby` 后可调整（含改昵称）再开下一局。
  - 不提供加入其他真人、离开房间、房主转移等本地不需要的命令（这些仍由 `packages/room` 供在线 FR-07/08 使用）。
- 本地会话只在进行中/已结算时暴露**真人座位的 `PlayerView`**（其中四家已亮出花牌区 `flowers` 公开）；`GameState`、牌墙顺序（含未摸出花牌）、局种子/RNG、`pendingClaims` 响应、其他座位手牌/暗杠牌种等永远不出现在快照、订阅回调、本地记录或 Worker 消息中。

### 2.2 对外接口（供 FR-06 消费）

```ts
type BotDifficulty = "easy" | "normal";

type LocalPublicSeat =
  | { kind: "empty" }
  | { kind: "human"; name: string }
  | { kind: "bot"; botId: string; name: string; difficulty: BotDifficulty };

interface LocalRoomSnapshot {
  status: "lobby" | "playing" | "settled";
  hostSeat: SeatIndex; // 始终是真人座位
  humanSeat: SeatIndex;
  seats: [LocalPublicSeat, LocalPublicSeat, LocalPublicSeat, LocalPublicSeat]; // 公开大厅信息
  round: number;
  nextDealerSeat: SeatIndex; // 下一局庄家
  playerView: PlayerView | null; // 仅 playing/settled 非空；仅真人座位视图
  awaitingHuman: boolean; // playing 且真人当前有合法动作（含吃/碰/杠/胡/过）
}

interface LocalBotRunner {
  request(request: BotRequest, timeoutMs: number): Promise<BotResponse>;
  dispose(): void;
}

interface LocalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface LocalRoomOptions {
  hostSeat?: SeatIndex; // 默认 0
  storage?: LocalStorageLike | null; // 默认浏览器 localStorage；null 禁用昵称记忆与对局记录
  now?: () => number; // 仅用于对局记录 playedAt（默认 Date.now；测试注入固定值）
  botTimeoutMs?: number; // 单次人机决策硬超时，默认 1500ms；必须为正整数毫秒
  seedFactory?: () => number; // 每次 startGame 调用一次生成局种子；默认 crypto 随机 uint32
  botRunner?: LocalBotRunner; // 可注入；默认浏览器 Worker / 无 Worker 环境直调 AI
}

interface LocalRoomSession {
  getSnapshot(): LocalRoomSnapshot;
  subscribe(listener: (snapshot: LocalRoomSnapshot) => void): () => void;
  selectSeat(seat: SeatIndex): void;
  fillBot(seat: SeatIndex, difficulty: BotDifficulty): void;
  clearBot(seat: SeatIndex): void;
  setBotDifficulty(seat: SeatIndex, difficulty: BotDifficulty): void;
  setNickname(name: string): void;
  startGame(): void;
  submitHumanAction(action: Action): void;
  returnToLobby(): void;
  dispose(): void;
}

interface LocalMatchRecord {
  playedAt: string; // ISO 8601（由 now() 生成）
  round: number; // 该局对应的房间局数
  humanSeat: SeatIndex;
  seats: [LocalPublicSeat, LocalPublicSeat, LocalPublicSeat, LocalPublicSeat]; // 公开信息快照
  settlement: SettlementResult; // 和牌/流局/番种明细/分数变化/下一庄（公开结算副本）
  scores: [number, number, number, number]; // 该局结算后的累计分数
}

function createLocalRoom(options?: LocalRoomOptions): LocalRoomSession;
function listLocalMatchRecords(storage?: LocalStorageLike | null): LocalMatchRecord[];
function clearLocalMatchRecords(storage?: LocalStorageLike | null): void;
```

- **快照稳定性**：`getSnapshot()` 返回当前缓存快照对象；状态未变化时重复调用返回**同一引用**（方便 React `useSyncExternalStore`），每次成功命令或人机动作推进后生成新对象并同步通知订阅者（先更新快照再通知；订阅后不立即回调；返回取消订阅函数）。
- **不可变性/隔离**：快照不包含 `code`、`playerId`、`game`、`seed`、`wall`、`rngState`、`pendingClaims` 等内部字段；`seats` 只含公开占用信息（昵称显示当前昵称）；`playerView` 必须来自 `getPlayerView(game, humanSeat)`（`ended` 后含 `settlement`/`revealedHands`）。`awaitingHuman` 在 `playing` 且 `playerView.legalActions.length > 0` 时为 true，其余为 false。
- **命令语义**：大厅/开局/回大厅/真人动作均为同步状态更新；成功后再异步推进人机。错误以 `RoomRuleError`（`packages/room`）同步抛出；`startGame` 生成非法种子时同样由房间校验拒绝。`dispose()` 幂等：终止 Worker、清除定时器/订阅与调度，忽略在途人机响应；此后变更命令抛 `RoomRuleError("INVALID_STATE", "本地房间已关闭")`，`getSnapshot()` 继续返回最后快照但不再通知。

### 2.3 人机自动调度与 Worker

- **触发时机**：`startGame` 成功后、以及每次 `submitHumanAction` 成功/每次人机动作应用后，若 `status === "playing"`，查找当前需要响应的**人机座位**：`seats[seat].kind === "bot"` 且 `getLegalActions(game, seat).length > 0`（`discard` 阶段为当前座位、`claim` 阶段为有资格且尚未响应的人机座位）。
- **只替人机行动**：真人座位（`awaitingHuman`）永远等待 `submitHumanAction`，绝不自动过/自动出牌。若 `claim` 阶段真人与多个人机都可响应，人机响应可自动完成，真人响应窗口保持等待；真人提交合法响应后继续调度。
- **顺序与并发**：同一时刻最多 1 个人机请求在途；按座位号从小到大选择下一个可行动人机，处理完（或丢弃过期结果）后重新评估，直到没有可行动人机或进入 `settled`。这样保证确定性且避免多 Worker 响应竞态。
- **请求构造**：
  - 仅向 AI/Worker 发送 `BotRequest`：`requestId`（会话内唯一）、`view = getPlayerView(game, seat)`、`legalActions = view.legalActions`、`difficulty = seats[seat].difficulty`、`seed`（由局种子 + 局数 + 会话内单调决策序号 + 座位号确定性派生，**不读系统随机**）、`deadlineMs = 300`（FR-05 建议预算）。
  - 请求/响应必须可结构化克隆；不得包含 `GameState` 或任何隐藏信息。
- **响应校验与应用**：
  - 响应必须 `requestId` 匹配当前在途请求，且 `action` 属于该请求的 `legalActions`（语义相等，吃牌两张牌顺序无关）；应用时再次通过 `room.submitGameAction({ kind: "bot", seat }, action)`（内部 `getLegalActions`/`applyAction` 校验）。
  - 若在等待响应期间房间状态因真人合法动作、`dispose` 等发生变化（捕获的房间状态引用/版本不再一致），**丢弃过期响应**并重新评估调度，不应用旧动作。
  - 响应为 `error`、超时、Worker 异常、动作缺失/不属于合法动作时，主线程使用 `fallbackAction(legalActions)`（pass > 第一张 discard > legalActions[0]）作为该次人机动作并经房间校验应用；不得卡死/无限循环/把异常抛给 UI。
- **超时与 Worker 生命周期**：
  - 默认 `botTimeoutMs = 1500`（可配置正整数）；每次请求由 `LocalBotRunner` 在超时内给出结果或失败。超时/Worker `error` 时终止该 Worker 实例，下一次人机请求再懒创建新 Worker，避免挂死 Worker 阻塞后续请求。
  - `WorkerBotRunner` 只负责消息关联（`requestId`）、串行 in-flight 请求、超时计时、终止/重建与 `dispose`；浏览器默认通过 `new Worker(new URL("./bot.worker.ts", import.meta.url), { type: "module" })` 创建 Worker；Worker 入口只调用 `@mahjong/ai` 的 `handleBotRequest` 并回发 `BotResponse`，不读取 DOM/`GameState`。
  - 非浏览器环境（Vitest/Node）或无 `Worker` 时，默认 runner 直调 `handleBotRequest`（用于测试/环境适配）；测试可注入 fake `LocalBotRunner` 验证超时、错误、过期响应与 fallback。浏览器默认必须走真实 Web Worker。
  - 真实浏览器线程的端到端验证（页面内整局、Worker 实际运行、手机横屏）在 FR-06 完成；FR-04 用会话集成测试 + WorkerBotRunner 单测（fake Worker）+ `pnpm build` 验证 Worker 可打包。

### 2.4 种子、确定性与状态边界

- 默认 `seedFactory` 使用运行环境安全随机生成 uint32 作为每局种子；测试注入固定序列/常量。种子只保存在本地会话内部，不进入快照/AI/日志/对局记录。
- 同一初始选项（含 `seedFactory` 输出序列）+ 同一真人动作序列 + 同一人机执行器（相同 AI 行为、未触发超时）→ 人机动作、最终 `PlayerView`/`settlement`/分数完全一致；固定种子下可重放整局。对局记录的 `playedAt` 来自可注入的 `now()`，不参与牌局确定性。
- 每局结束生成/结算后自动停止人机调度；`returnToLobby` 后可再开下一局，`round` 累加且庄家按国标轮庄（`nextDealerSeat`）。

### 2.5 本地昵称记忆与对局记录摘要

- **昵称记忆**：
  - 存储键：`mahjong.local.nickname`（纯文本规范化昵称）；`storage = null` 时不读不写；`storage` 缺省为浏览器 `localStorage`（不存在时按不可用降级）。
  - 创建会话时读取并校验（与房间昵称规则一致）：合法则作为初始昵称，否则回退 `"本地玩家"`。
  - `setNickname(name)` 成功（房间改名成功）后写入规范化昵称；写入抛异常/存储不可用时不改变房间结果与快照，昵称仅本次会话有效（降级，不阻塞游戏）。
  - 仅 `lobby` 可改（由 `room.renameHuman` 保证）；`playing`/`settled` 调用抛 `RoomRuleError("INVALID_STATE")`；`returnToLobby` 后可再改。
- **对局记录摘要**：
  - 每局从 `playing` 进入 `settled` 时自动追加**恰好 1 条** `LocalMatchRecord`（按 `room.round` 防重；`returnToLobby` 不追加，下一局结算再追加）；`playedAt = new Date(now()).toISOString()`；记录内容只含公开摘要：时间、局数、真人座位、公开座位/人机难度/昵称、`SettlementResult` 副本、结算后累计分数。
  - 不保存：牌墙/手牌/暗杠牌种/`PlayerView`/`revealedHands`/种子/RNG/`pendingClaims`/动作日志；不实现回放或续局。
  - 存储键：`mahjong.local.matchRecords`，值为 JSON 数组（按发生顺序追加，最多保留最近 **50** 条，超出丢弃最旧）；`listLocalMatchRecords(storage?)` 返回按时间**从新到旧**的深拷贝副本；`clearLocalMatchRecords(storage?)` 清空；`storage` 缺省为浏览器 `localStorage`，`storage = null` 时 `list` 返回 `[]`、`clear` 无操作且会话不写记录。
  - 读取：JSON 解析失败、非数组或条目结构不合法时按空列表/忽略非法条目处理，不得抛出到 UI；写入抛异常（配额/禁用）时对局与快照继续，记录可能不保存（降级，不阻塞游戏）。
  - 查看/清空界面（历史列表、清空按钮）由 FR-06 的 `RecordsDialog` 接入：打开时调用 `listLocalMatchRecords`、清空时调用 `clearLocalMatchRecords` 并刷新本地列表；本 FR 只提供存储与读写/清空 API。

### 2.6 不在本 FR 范围

- 大厅/牌桌/对局记录视觉与交互、React 组件、移动端布局/触控/键盘、路由与页面状态（FR-06）。
- 在线房间、服务器权威运行、Colyseus、房间码/链接、断线重连（FR-07/08）。
- 本地存档/续局：刷新/重开恢复大厅或进行中牌局、IndexedDB、`saveVersion`、存档槽位（P2 FR-09）。
- 完整回放/动作日志/局种子导出（P2 FR-11）、PWA/Service Worker/音效/新手引导（P2 FR-12）。
- 账号、云端/跨设备战绩、排行榜、公开匹配（P3 FR-14）；困难 AI（P2 FR-10）、ML/ONNX、多真人本地热座模式。
- 自动托管/超时替真人出牌、整局计时器。

## 3. 设计（怎么做）

- 位置：`apps/web/src/local/`（架构已约定本地运行时在 `apps/web`；不新增共享包，不新增依赖方向）；依赖 `@mahjong/core`、`@mahjong/room`、`@mahjong/ai`（在 `apps/web/package.json` 添加 workspace 依赖）。
- 文件建议：
  - `types.ts`：`LocalRoomSnapshot`、`LocalPublicSeat`、`LocalRoomOptions`、`LocalRoomSession`、`LocalBotRunner`、`LocalStorageLike`、`LocalMatchRecord` 等；
  - `session.ts`：`createLocalRoom`；内部持有 `RoomState`、缓存快照、订阅集合、人机调度队列/在途请求标记、决策序号、是否已记录当前局、disposed 标记；命令委托 room 后刷新快照/记录并驱动调度；`setNickname` 调用 `renameHuman` 后写昵称存储；
  - `directBotRunner.ts`：`createDirectBotRunner()`（调用 `@mahjong/ai` 的 `handleBotRequest`，供无 Worker 环境/测试）；
  - `workerBotRunner.ts`：`createWorkerBotRunner()`（懒创建 `Worker`、`requestId` 关联、超时终止/重建、错误/关闭清理、`dispose`）；
  - `bot.worker.ts`：Vite Worker 入口，`message` → `handleBotRequest` → `postMessage`；
  - `seed.ts`：`createRuntimeSeed()`（`crypto.getRandomValues` 生成 uint32）；
  - `storage.ts`：昵称读取/保存、存储键常量与容错（localStorage 适配/不可用降级）；
  - `records.ts`：`LocalMatchRecord` 追加/读取/清空/校验/上限、JSON 编解码；
  - `index.ts`：导出 `createLocalRoom`、`listLocalMatchRecords`、`clearLocalMatchRecords` 与公开类型。
- `packages/room` 配套小扩展：新增 `renameHuman(state, playerId, name)`（仅 `lobby`，复用 `requireValidName`/`assertNameNotTaken`，忽略自身旧名；同名无操作；事件 `{ type: "playerRenamed", seat, playerId, name }`）并补 room 测试；`RoomEvent` 联合类型增加该事件。验证/重名规则仍只在 `packages/room`，本地层不复制。
- 调度循环（会话内部，避免漫长递归）：
  ```
  refresh snapshot (+ records) -> notify
  while (not disposed && status === "playing") {
    decision = 按座位号找 bot 且 getLegalActions 非空的座位
    if (!decision) break
    response = await runner.request(buildBotRequest(decision), botTimeoutMs) // 捕获异常
    if (disposed) break
    if (room state changed while awaiting) continue // 丢弃过期响应
    action = validate(response.action in request.legalActions) ? response.action : fallbackAction(legal)
    if (room state changed) continue
    apply room.submitGameAction({kind:"bot", seat}, action) -> refresh/notify
  }
  ```
  真人动作可在等待期间改变 `RoomState`（例如响应窗口），循环通过状态引用/版本丢弃过期响应并重新计算；一次只有一个 drain 循环在跑（`draining` 标记），新触发只唤醒重新检查。
- 快照构造：`seats` 从 `RoomState.seats` 裁剪为公开占用（human 去 playerId/connected，bot 保留 botId/name/difficulty，empty 同）；`playerView = game ? getPlayerView(game, humanSeat) : null`；`awaitingHuman = status === "playing" && playerView !== null && playerView.legalActions.length > 0`；`hostSeat` 从 room 取且断言为 humanSeat（单真人房间下）。所有对象新拷贝缓存，避免外部修改内部状态；回调异常由监听方负责，不修改内部房间状态。
- 记录触发：统一在 `afterRoomChange` 中判断 `status === "settled"` 且 `recordedRounds` 未包含当前 `round` 时写入一条记录并登记；确保真人动作结算与人机动作结算都只记一次；记录构造复用快照的公开座位信息与 `settlement`/`scores` 深拷贝，写存储异常捕获降级。
- 校验与错误：所有修改房间的入口直接调用 room 函数并让其抛 `RoomRuleError`；不在本地层复制座位/规则校验逻辑。`submitHumanAction` 固定用 `{ kind: "human", playerId: "local-human" }` 作为 actor。
- `apps/web/tsconfig.json` 将 `tests` 纳入类型检查；测试命令沿用根 `pnpm check`（Vitest 自动收集 `apps/*/tests`），并额外验证 `pnpm build` 能打包 Worker。

## 4. 任务拆分

- [x] 定义本地房间公开类型/选项/会话接口与 `createLocalRoom` 骨架、快照缓存/订阅/种子工厂、存储适配（昵称键/记录键/null 降级）。
- [x] 在 `packages/room` 新增 `renameHuman`（仅大厅、校验/重名、同名无操作、`playerRenamed` 事件）并补 room 测试；同步 API/房间规格。
- [x] 实现大厅命令（含 `setNickname` 持久化）与开局/回大厅/真人动作委托、`LocalPublicSeat` 裁剪与 `awaitingHuman`。
- [x] 实现人机调度循环（座位顺序、单请求串行、过期响应丢弃、fallback、状态机边界/多局）。
- [x] 实现对局记录摘要：结算自动追加一次、上限 50、读取校验/容错、`listLocalMatchRecords`/`clearLocalMatchRecords`。
- [x] 实现 `DirectBotRunner`、`WorkerBotRunner`（超时/终止/重建/错误）与 `bot.worker.ts`，接入浏览器默认 runner。
- [x] 编写测试：大厅/选座/补删人机/难度/昵称改名校验与持久化/记录读写与容错/开局条件/两局轮庄、离线整局结算、信息隔离、确定性重放、fake runner 的 fallback/超时/丢弃过期响应、WorkerBotRunner fake Worker、订阅/快照引用/销毁幂等。
- [x] 文档同步：PRD FR-04 描述与状态、范围规则（PRD §6/scope-discipline 允许本地昵称记忆与对局记录摘要，FR-14 保持账号/云端战绩）、`docs/API.md`（room `renameHuman`、本地会话 API）、`docs/ARCHITECTURE.md`（本地运行时/本地存储）、`CHANGELOG.md`、`README.md`、`docs/specs/room-seat-model.md`、规格勾选与计划进度。
- [x] 跑 `pnpm check`、`pnpm build`、`pnpm test:e2e`，提交用户验收（自动化验证通过，等待用户验收）。

## 5. 验收标准

1. **大厅与座位**：`createLocalRoom` 生成 `lobby` 快照（1 真人 + 3 空座、`hostSeat` 默认 0 且可 `selectSeat` 换空座并跟随房主、非法座位按 room 规则报错）；`fillBot`/`clearBot`/`setBotDifficulty` 在 `lobby` 生效、在 `playing`/`settled` 按 room 规则拒绝；仅 1 名真人；空座时 `startGame` 抛 `CANNOT_START`。
2. **昵称可改并记住**：创建会话读取本地有效昵称，缺失/非法/损坏回退 `"本地玩家"`；`lobby` 内 `setNickname` 经 `room.renameHuman` 校验/更新快照并写入本机，超长/控制字符/非法/重名按 room 错误码拒绝，同名无操作；`playing`/`settled` 调用抛 `INVALID_STATE`，`returnToLobby` 后可再改；`storage:null` 或读写抛异常时房间与对局不受影响（昵称仅本次会话有效）；`room.renameHuman` 有独立 room 单测（含事件、同名、重名、非大厅、未知玩家、closed）。
3. **对局记录摘要**：每局进入 `settled` 自动保存恰好 1 条记录（`returnToLobby` 不重复、下一局再记 1 条），包含 `playedAt`（注入 `now` 生成 ISO）、`round`、`humanSeat`、公开 `seats`、`settlement`、`scores`；记录 JSON 不含 `seed`/`wall`/`rngState`/`pendingClaims`/`revealedHands`/其他手牌/动作日志；`listLocalMatchRecords` 返回新到旧深拷贝、最多 50 条、清除后为空；损坏 JSON/非法结构/写入抛异常不抛给 UI、不阻塞对局；`storage:null` 时列表空且不写。
4. **开局与多局**：1 真人 + 3 人机可开局（`round=1`，首局庄家座位 0 即使真人在其他座位）；结算后 `returnToLobby` 保留座位/人机/难度/昵称/`round`/`nextDealerSeat`，再开下一局 `round=2` 且庄家为上一局 `nextDealerSeat`；两局都能完成。
5. **离线整局**：在注入确定性种子与默认/AI runner 下，通过 `submitHumanAction` 与自动人机从开局打完整局到 `settled`（自摸/点和/流局任一合法结束），`playerView.settlement` 与 `revealedHands` 正确，全程无网络/服务器依赖；人机每个动作都经房间校验路径应用到 core，不产生非法状态；`awaitingHuman` 仅在真人有合法动作时为 true。
6. **人机调度与容错**：人机动作按座位号串行、只替 bot 座位行动，真人不自动过/出牌；等待期间真人合法动作或 `dispose` 使旧响应被丢弃、不应用旧动作；runner 返回 `error`/抛异常/超时/返回非法动作时自动使用 `fallbackAction` 并继续牌局，不卡死/不无限循环。
7. **Worker 适配**：`WorkerBotRunner` 用 fake Worker 验证请求只含 `BotRequest`/响应按 `requestId` 关联、串行 in-flight、超时终止 Worker 并在下次请求重建、Worker error 拒绝待请求且后续可恢复、`dispose` 终止并拒绝在途请求；浏览器默认使用真实 Web Worker 模块入口（`bot.worker.ts`），`pnpm build` 成功产出可加载 Worker。
8. **信息隔离与快照**：快照 JSON 不含 `game`/`seed`/`wall`/`rngState`/`pendingClaims`/其他座位手牌/暗杠牌种；`playerView` 等于 `getPlayerView(game, humanSeat)` 裁剪结果；`seats` 只含公开占用字段；订阅在变化后收到新快照、`getSnapshot()` 在无变化时保持同一引用、取消订阅/销毁后不再收到通知。
9. **确定性与种子**：相同 `seedFactory` 序列 + 相同真人动作序列 + 相同 runner/AI 配置重复运行，产生相同的 AI 动作序列与最终 `playerView`/`settlement`；默认 `seedFactory` 每次开局生成新的 uint32（测试用注入，不依赖 `Math.random`）；真人/测试无法从快照读取局种子。
10. **生命周期与边界**：`dispose()` 幂等、终止 Worker、清理调度与订阅，在途响应不改变快照；销毁后变更命令抛 `RoomRuleError("INVALID_STATE")`；无 P2/P3 占位（无刷新续局/IndexedDB/回放/PWA/在线/困难 AI/多真人本地/账号排行榜）。
11. **质量门**：`pnpm check` 全绿、`pnpm build` 通过、`pnpm test:e2e` smoke 保持通过；文档同步（PRD/范围规则/API/ARCHITECTURE/CHANGELOG/README/room 规格/local-room 规格）；对局记录列表/清空界面、真实浏览器页面内整局与手机横屏验收留给 FR-06，并在 FR-06 E2E 一起完成。

## 6. 风险 / 待定（请在审核时提出修改）

1. **范围归属（已按你的选择修订）**：昵称可改并本机记住、仅本地对局记录摘要都并入 **FR-04 本地单机房间**（不新增 FR 编号）。审核通过后同步更新 `docs/PRD.md` FR-04/§6.1 与 `scope-discipline.md`：允许本地昵称记忆与已结束对局摘要（P1），仍严禁刷新续局/IndexedDB 存档/回放/PWA（P2）以及账号/云端战绩/排行榜/公开匹配（P3）；`FR-14` 措辞限定为账号与云端战绩。是否接受？
2. **room 小扩展**：为支持大厅改名，在 `packages/room` 新增 `renameHuman(state, playerId, name)`（仅 `lobby`，复用昵称校验/重名规则，同名无操作，产生 `playerRenamed`）及其 room 测试；在线大厅后续也可复用。是否接受？
3. **昵称与记录默认值/存储细节**：昵称键 `mahjong.local.nickname`、默认 `"本地玩家"`；记录键 `mahjong.local.matchRecords`、最多 50 条、最新在前、无单独 id、时间为可注入 `now()` 的 ISO 字符串；存储读写失败/损坏降级不影响对局；`storage:null` 可禁用持久化。是否接受？
4. **单真人边界与调度**：本地固定 1 名真人且始终为房主；人机按座位号串行、一次只有 1 个在途请求；真人在响应窗口可随时合法响应并使在途人机结果过期丢弃；超时/错误/非法响应一律 `fallbackAction` 并在超时时重建 Worker；浏览器默认真实 Web Worker，无 Worker 环境直调 AI 供测试；`botTimeoutMs` 默认 1500ms、`BotRequest.deadlineMs` 固定 300ms。是否接受？
5. **验证边界**：FR-04 以本地会话集成测试（真实 AI runner 完成整局）、room 改名测试、昵称/记录存储容错测试、fake Worker 单测与 `pnpm build` 验证；对局记录列表/清空界面、真实浏览器线程整局、页面 UI 与手机横屏人工验收在 FR-06 完成（PRD §6.2 的浏览器人工验收也在 FR-06/P1 收口）。是否接受？
