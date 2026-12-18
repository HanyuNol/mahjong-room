# 接口契约：大众麻将

> 本项目 P1 的接口单一真源。当前为规划契约；实现时如接口有变化，在同一变更中先更新本文再改代码。

## 1. 通用约定

- **形态**：内部 TypeScript 包 API + 在线房间协议（Colyseus 0.18 承载状态同步与消息）+ FR-14 账号与云端战绩 REST API（`/api/auth/*`、`/api/records*`，JSON；其余仅健康检查与静态资源）。
- **数据编码**：所有领域对象为可序列化 JSON；时间单位为秒（战绩/账号时间为 ISO 8601 字符串）；座位为 `0 | 1 | 2 | 3`。
- **牌码**：`Tile = "m1".."m9" | "p1".."p9" | "s1".."s9" | "z1".."z7"`（34 种普通牌）；`FlowerTile = "f1".."f8"`（春、夏、秋、冬、梅、兰、竹、菊，各 1 张）；牌墙元素 `WallTile = Tile | FlowerTile`。
  - `m` 万、`p` 筒、`s` 条；`z1` 东、`z2` 南、`z3` 西、`z4` 北、`z5` 中、`z6` 发、`z7` 白；`f1` 春、`f2` 夏、`f3` 秋、`f4` 冬、`f5` 梅、`f6` 兰、`f7` 竹、`f8` 菊。花牌只出现在牌墙或公开花牌区，不进入手牌/副露/弃牌。
- **身份**：默认玩家是访客，用昵称进入房间；FR-14 起可选注册用户名+密码账号，通过 HttpOnly 会话 Cookie 识别并在服务端内部绑定座位账号（`accountId` 不公开）。服务端始终通过会话/重连令牌把连接映射到座位，不信任客户端自报的座位、房主身份、分数或账号。
- **版本**：P1 内部协议版本随 `VERSION` 演进；破坏性契约变更需更新本文和 ADR（如涉及架构）。
- **幂等**：客户端命令带 `requestId`（字符串，≤128 字符、同一连接内唯一）；同一连接重复使用 `requestId` 返回 `DUPLICATE_REQUEST` 且不重复执行；过期/非本人回合/非法动作由 `@mahjong/room`/`@mahjong/core` 返回 `NOT_YOUR_TURN`/`ILLEGAL_ACTION`/`INVALID_STATE`。

## 2. 错误约定

统一错误对象：

```ts
interface ApiError {
  code: ErrorCode;
  message: string; // 简体中文，可直接展示给用户
  requestId?: string;
}
```

| 错误码 | 含义 |
|---|---|
| `ROOM_NOT_FOUND` | 房间码不存在或房间已关闭 |
| `ROOM_FULL` | 房间没有可用空座（加入/被邀请时） |
| `SEAT_TAKEN` | 目标座位已被其他玩家或人机占用 |
| `SEAT_EMPTY` | 目标座位是空座，无法执行清空/取消人机 |
| `NOT_HOST` | 当前玩家不是房主，无权执行该操作 |
| `INVALID_STATE` | 当前房间阶段不允许该操作（如 `playing` 时换座/补人机） |
| `CANNOT_START` | 开局条件不满足（有空座或没有真人） |
| `INVALID_RULE_CONFIG` | 规则配置不合法（门槛不在 0/4/8、多响开启或非布尔抢杠和等） |
| `ILLEGAL_ACTION` | 动作在规则上不合法 |
| `NOT_YOUR_TURN` | 当前不是该座位可以行动/响应的时点 |
| `DUPLICATE_REQUEST` | 同一连接重复使用相同 `requestId`（不重复执行） |
| `INVALID_REQUEST` | 命令/请求负载结构不合法或未知命令 |
| `ROOM_IN_PROGRESS` | 房间已开始或已结算，无法加入（仅大厅可加入） |
| `REQUEST_TIMEOUT` | 命令请求/等待状态同步超时 |
| `CONNECTION_ERROR` | 与服务器的连接失败或已断开 |
| `PROTOCOL_VERSION_MISMATCH` | 客户端 `protocolVersion` 与服务端不兼容 |
| `RECONNECT_EXPIRED` | 重连窗口已过或令牌无效 |
| `ROOM_CLOSED` | 房间已解散/无真人 |
| `INVALID_ROOM_CODE` | 房间码不符合 6 位规范（不含 I/O/0/1） |
| `INVALID_NAME` | 昵称为空、超过 16 个字符或包含控制字符 |
| `NAME_TAKEN` | 房间内已有同名真人 |
| `ALREADY_SEATED` | 该 `playerId` 已在房间内有座位 |
| `PLAYER_NOT_FOUND` | 命令中的真人不在房间内 |
| `PLAYER_DISCONNECTED` | 离线真人提交动作，或 `transferHost` 目标为离线真人 |
| `INVALID_USERNAME` | FR-14 账号登录名不符合 `^[A-Za-z0-9_]{3,24}$`（规范化小写后） |
| `WEAK_PASSWORD` | FR-14 密码少于 8 或多于 64 个码点，或包含控制字符 |
| `USERNAME_TAKEN` | FR-14 注册登录名已被占用 |
| `INVALID_CREDENTIALS` | FR-14 登录用户名/密码错误（统一错误，不区分账号不存在）或删除账号/改密时密码确认错误 |
| `UNAUTHENTICATED` | FR-14 未登录、会话无效或已过期（REST 返回 401） |
| `RATE_LIMITED` | FR-14 注册/登录尝试或连续登录失败超过限流阈值（REST 返回 429） |
| `SERVICE_UNAVAILABLE` | FR-14 账号服务/数据库暂时不可用（REST 返回 503，不泄露内部细节） |
| `NOT_FOUND` | FR-14 请求的云端战绩不存在或不属于当前账号（REST 返回 404） |

## 3. 核心包 API（`packages/core`，当前实现）

```ts
function createGame(config: RuleConfig, seed: number, dealerSeat?: SeatIndex): GameState;
function getLegalActions(state: GameState, seat: SeatIndex): Action[];
function applyAction(state: GameState, seat: SeatIndex, action: Action): { state: GameState; events: GameEvent[] };
function getPlayerView(state: GameState, seat: SeatIndex): PlayerView;

function getWinPatterns(concealed: Tile[], melds: Meld[]): WinPatterns;
function calculateShanten(concealed: Tile[], meldCount: number): number;
function calculateShantenForHand(concealed: Tile[], meldCount: number): number;
function findWinningTiles(concealed: Tile[], melds: Meld[]): Tile[];
function getShanten(state: GameState, seat: SeatIndex): number;
function getWinningTiles(state: GameState, seat: SeatIndex): Tile[]; // 别名 getWaitingTiles
function getNextDealerSeat(state: GameState): SeatIndex;
function evaluateWin(input: WinEvaluationInput): WinEvaluation;
function getVisibleTiles(state: GameState, excludeDiscardIndex?: number | null): Tile[];
const MCR_FAN_TABLE: readonly FanItem[]; // 82 个国标番种（81 牌型 + 花牌 1 番）
function assertValidGameState(state: GameState): void;

// FR-13 规则变体（core 唯一真源）
const RULE_PRESET_IDS: readonly ['standard', 'casual', 'open'];
const RULE_PRESETS: readonly RulePresetDefinition[]; // 标准 8 番 / 休闲 4 番 / 无门槛 0 番
function isValidRuleConfig(value: unknown): value is RuleConfig;
function createRuleConfig(presetId: RulePresetId, options?: { allowRobbingKong?: boolean }): RuleConfig;
function getRulePresetId(config: RuleConfig): RulePresetId | null;
function isStandardRuleConfig(config: RuleConfig): boolean;
function formatRuleConfig(config: RuleConfig): string;
```

- `createGame`：创建 **144 张牌局**（34 种普通牌各 4 张 + 8 张唯一花牌），洗牌发牌；起手花牌按庄家→下家→对家→上家顺序从牌墙尾自动补花；庄家自动从牌墙头摸一张普通牌（遇花牌则补）后进入 `discard` 阶段；同一 `seed` 结果确定。首局庄家默认座位 0。
- 花牌与补花：起手/摸牌/杠后补牌遇到花牌时公开亮出到对应座位 `flowers`，自动从牌墙尾继续补到普通牌；花牌不进入手牌/副露/弃牌；花牌分（每张 1 番）计入 `totalFan`、8 番起和门槛与 MCR 支付；牌墙无普通牌可补（含末张为花牌）时流局（详见 ADR-0009 与规则规格）。
- `getLegalActions`：返回该座位当前可执行动作（出牌、吃/碰/杠/胡/过、自摸、暗杠、补杠等）；`hu`/`selfHu` 需通过和牌结构与国标 82 番算番（含花牌每张 1 番分）并满足 `RuleConfig.minFan`（默认 8 番起和）；AI 与 UI 只依赖此函数和 `PlayerView`。
- `applyAction`：显式传入行动座位 `seat`；纯函数式校验并推进状态，返回新状态与事件；非法时抛出带 `code` 的 `GameRuleError`（`NOT_YOUR_TURN` / `ILLEGAL_ACTION` / `INVALID_STATE`）。摸牌/杠后补牌遇到花牌时自动公开亮出并从牌墙尾继续补到普通牌；花牌在 `flowers` 中按座位公开，发 `flowerExposed` 公开事件；补牌链用尽牌墙则以流局结束。
- `getPlayerView`：按座位裁剪的可下发视图；包含四家公开花牌区 `flowers`；进行中不包含其他座位手牌、牌墙顺序（含未摸出花牌）、他人暗杠牌种、种子/RNG（明杠/补杠牌种与其他副露对所有座位公开）；`ended` 后通过 `revealedHands` 公开四家普通手牌并公开暗杠牌种，并携带 `settlement`。
- `calculateShantenForHand`：计算 `13 - 3 * meldCount` 或 `14 - 3 * meldCount` 张手牌的向听数（`-1` 表示已完成和牌结构）；14 张形态用于摸牌后/有效进张评估，由 FR-05 AI 使用；`calculateShanten` 保持严格 `13 - 3 * meldCount` 张；花牌不参与向听/和牌结构。
- `evaluateWin` / `MCR_FAN_TABLE`：`packages/core/src/scoring.ts` 的国标 **82 番**算番适配器（81 牌型 + 花牌每张 1 番；经 `gb-mahjong-js@2.2.1` 纯 JS 求解器，见 ADR-0008/0009）；返回番种明细（含聚合的 `花牌` 项）、总番数（含花牌分）与是否达到 `minFan`。
- 结算：和牌/流局结束时引擎按 MCR 底分 8 更新 `scores`、写入 `settlement` 并在 `handEnded` 事件携带结算；每局轮庄到下家（`nextDealerSeat = nextSeat(dealerSeat)`），`getNextDealerSeat(state)` 读取该结果。
- `RuleConfig`（默认标准国标）：`{ minFan: 8, allowMultipleWinners: false, allowRobbingKong: true }`。FR-13 仅接受 `minFan ∈ {0, 4, 8}`（标准 8 番/休闲 4 番/无门槛 0 番预设）、`allowMultipleWinners === false`、`allowRobbingKong` 布尔值；`createGame` 与 `assertValidGameState` 校验该约束，默认配置同 seed 行为与 FR-13 前一致；MCR 82 番番表、底分 8、144 张/花牌规则固定。
- `Action`：`{type:"discard",tile}`、`{type:"selfHu"}`、`{type:"selfGang",gangKind:"concealed"|"added",tile}`、`{type:"claim",claim:{kind:"hu"|"gang"|"peng"|"pass"}}` 或 `{type:"claim",claim:{kind:"chi",tiles:[Tile,Tile]}}`。

### 3.1 `PlayerView` 关键字段

```ts
interface PlayerView {
  seat: SeatIndex;
  dealerSeat: SeatIndex;
  roundWind: "east"; // P1 固定东圈
  seatWind: "east" | "south" | "west" | "north";
  hand: Tile[]; // 不含 drawnTile/花牌
  drawnTile: Tile | null; // 始终为普通牌或 null（花牌已自动补花）
  flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]]; // 四家公开花牌区（f1..f8 排序）
  melds: [MeldView[], MeldView[], MeldView[], MeldView[]]; // 四家副露；他人暗杠 tiles=null
  discards: Discard[];
  wallRemaining: number;
  scores: [number, number, number, number];
  currentSeat: SeatIndex;
  phase: "discard" | "claim" | "ended";
  legalActions: Action[];
  end: HandEnd | null;
  settlement: SettlementResult | null; // 仅 ended 后非空；含番种明细/分数变化/下一庄
  revealedHands: [Tile[], Tile[], Tile[], Tile[]] | null; // 仅 ended 后非空
}

interface SettlementResult {
  type: "win" | "draw";
  winner: WinSettlement | null;
  scoreChanges: [number, number, number, number]; // 零和
  nextDealerSeat: SeatIndex; // 国标每局轮庄：nextSeat(dealerSeat)
}

interface WinSettlement {
  seat: SeatIndex;
  winType: "self_draw" | "discard" | "robbing_kong";
  winningTile: Tile;
  fromSeat: SeatIndex | null;
  fanItems: FanItem[]; // { id, name, fan }
  totalFan: number; // F >= 8
  basePoints: 8;
  scoreChanges: [number, number, number, number];
}
```

> MCR 支付：自摸其余三家各付 `8 + F`；点和/抢杠和由放炮/补杠者付 `8 + F`、其余两家各付 `8`。`F` 包含牌型番与花牌每张 1 番。流局 `scoreChanges` 全 0。
>
> 副露可见性：吃、碰、明杠、补杠的牌张对所有座位可见；只有暗杠在牌局进行中对他人的 `tiles` 为 `null`（本人仍可见），`ended` 后全部公开。花牌区 `flowers` 四家公开；未摸出的花牌在牌墙中不公开。
>
> `wallRemaining` 为牌墙剩余实体牌数（包含仍在牌墙中未摸出的花牌）。

### 3.2 人机 AI API（`packages/ai`，FR-05 / FR-10 实现）

```ts
type Difficulty = "easy" | "normal" | "hard";

interface BotRng {
  nextInt(maxExclusive: number): number; // [0, maxExclusive)
}
interface BotContext {
  difficulty: Difficulty;
  rng: BotRng;
  deadlineMs: number; // 建议预算；硬超时由外层 Worker/服务器控制
  minFan?: number; // FR-13：当前起和门槛；省略默认 8
}
interface MahjongBot {
  chooseAction(view: PlayerView, legalActions: readonly Action[], ctx: BotContext): Action;
}

function chooseAction(view: PlayerView, legalActions: readonly Action[], ctx: BotContext): Action;
function createBot(difficulty: Difficulty): MahjongBot;
function createSeededRng(seed: number): BotRng;
function fallbackAction(legalActions: readonly Action[]): Action;
function handleBotRequest(request: BotRequest): BotResponse;

interface BotRequest {
  requestId: string;
  view: PlayerView;
  legalActions: Action[];
  difficulty: Difficulty;
  seed: number;
  deadlineMs: number;
  minFan: number; // FR-13：由运行时从房间 ruleConfig.minFan 填入
}
type BotResponse =
  | { requestId: string; action: Action }
  | { requestId: string; error: string; action?: undefined };
```

- 输入仅 `PlayerView` 与 `legalActions`；不接收完整 `GameState`，不访问时钟/DOM/Node/网络；随机性只来自 `ctx.rng`（seed 由外层注入/记录），同输入同 seed 结果确定。
- 三档都优先 `selfHu` / `claim.hu`（含抢杠和）。`normal` 出牌按“向听最小 → 有效进张最大 → 简单防守 → seeded tie-break”，吃/碰/明杠/暗杠/补杠先模拟自身手牌再比较向听与进张；不做番型/打点搜索与特殊牌形向听规划。`easy` 固定权重随机（60% 向听选牌/40% 随机出牌、响应 70% 过/30% 随机响应、10% 尝试杠）并保留必胡。
- `hard`（FR-10）：在向听/有效进张基础上加入番型价值取舍（听牌时用 `findWinningTiles` + `evaluateWin` 评估实际番数与当前 `minFan` 门槛；非听牌时用清/混一色、门清、对子/刻子、风牌/箭牌、花牌等可见特征 + 有界抽样摸牌模拟）、公开弃牌/副露读牌与安全度/威胁权重（MCR 无振听，现物只作弱安全信号；对手花色副露/弃牌/剩余牌数参与危险度与防守权重）、吃碰明杠/暗杠/补杠的番潜力与防守权衡。预算由 `deadlineMs` 确定性映射为有界模拟步数（不读系统时钟）；困难档单次决策 P95 目标 ≤ 1000ms（默认 300ms `deadlineMs` 轻量预算），外层 Worker/服务器超时与 `fallbackAction` 继续兜底。FR-13 起 `BotContext.minFan` / `BotRequest.minFan` 传入当前起和门槛（默认 8）。
- 返回动作必须属于 `legalActions`；`fallbackAction` 顺序为 `claim.pass` → 第一张 `discard` → `legalActions[0]`，空数组抛 `RangeError`；`chooseAction` 对空合法动作抛 `RangeError`，内部计算异常回退 `fallbackAction`；`handleBotRequest` 对空动作或内部异常返回 `{ requestId, error }`。
- `handleBotRequest` 仅做纯消息适配，不创建线程/计时器；实际 Web Worker 创建、主线程硬超时与降级由 FR-04 的 `apps/web/src/local/workerBotRunner.ts` + `bot.worker.ts` 实现；FR-06 的 `App`/`TableView` 已通过本地房间运行时接入真实 Worker（`pnpm build` 自动产出 `assets/bot.worker-*.js`）；在线服务器（FR-07/08/10）直接调用 `chooseAction`/`handleBotRequest`。
- 难度选项为 `easy`/`normal`/`hard`（UI 文案“简单/普通/困难”），接入本地/在线房间、`fillBot`/`setBotDifficulty`、存档恢复与服务端人机；不引入 ML/ONNX/外部模型，也不读取隐藏信息（`GameState`/种子/牌墙顺序/他人暗牌）。

### 3.3 本地单机房间运行时（`apps/web/src/local`，FR-04 / FR-09 / FR-11 实现）

```ts
function createLocalRoom(options?: LocalRoomOptions): LocalRoomSession; // 同步新建大厅，后续变更自动保存
function loadLocalRoom(options?: LocalRoomOptions): Promise<LocalRoomSession>; // 异步：恢复有效存档，否则新建大厅
function listLocalMatchRecords(storage?: LocalStorageLike | null): LocalMatchRecord[];
function clearLocalMatchRecords(storage?: LocalStorageLike | null): void;

interface LocalSaveRecord {
  saveVersion: 1;
  savedAt: string; // ISO 8601
  room: RoomState; // 完整本地房间状态（含进行中 GameState）
  decisionCounter: number;
  recordedRounds: number[];
  replayDraft?: ReplayDraft; // FR-11：进行中回放草稿（仅 playing 存档；旧存档可无）
}

interface LocalSaveStore {
  load(): Promise<unknown>;
  save(record: LocalSaveRecord): Promise<void>;
  clear(): Promise<void>;
}

interface LocalRoomSession {
  getSnapshot(): LocalRoomSnapshot;
  subscribe(listener: (snapshot: LocalRoomSnapshot) => void): () => void;
  selectSeat(seat: SeatIndex): void;
  fillBot(seat: SeatIndex, difficulty: BotDifficulty): void;
  clearBot(seat: SeatIndex): void;
  setBotDifficulty(seat: SeatIndex, difficulty: BotDifficulty): void;
  setRuleConfig(ruleConfig: RuleConfig): void; // FR-13：仅 lobby 可改
  setNickname(name: string): void;
  startGame(): void;
  submitHumanAction(action: Action): void;
  returnToLobby(): void;
  dispose(): void;
}
```

- 固定 1 名真人（房主，内部 `playerId="local-human"`，内部房间码 `"MJHALL"`），复用 `@mahjong/room` 命令与 `@mahjong/core` 规则。`LocalRoomOptions`：`hostSeat`（默认 0）、`storage`（默认浏览器 `localStorage`，`null` 禁用昵称/对局记录存储）、`saveStore`（FR-09：默认浏览器 IndexedDB 存档适配器，`null` 禁用本地存档；可注入内存实现便于测试）、`replayStore`（FR-11：默认浏览器 IndexedDB 回放适配器，`null` 禁用本地回放采集/存储；可注入）、`replayIdFactory`（回放 id 生成，默认 `crypto.randomUUID`/安全回退；测试可注入）、`now`（记录/存档/回放时间，测试注入）、`botTimeoutMs`（默认 1500ms）、`seedFactory`（默认 crypto 随机 uint32）、`botRunner`（可注入；浏览器默认真实 Web Worker，无 Worker 环境直调 AI）。
- **本地存档与续局（FR-09）**：`loadLocalRoom` 读取 IndexedDB 数据库 `mahjong-local` / 对象仓库 `saves` / 键 `current` 中的 `LocalSaveRecord`，按 `saveVersion: 1` + `assertValidRoomState` + `assertValidGameState` + 本地房间身份（`MJHALL`、唯一 `local-human` 真人、房主=真人座位、合法规则配置 `isValidRuleConfig`）严格校验；有效则恢复 `lobby`/`playing`/`settled` 原状态（含手牌/牌墙/花牌/副露/牌河/阶段/合法动作/`decisionCounter`/`recordedRounds`），无效或读取失败则尽力清理损坏槽并回退全新大厅。`createLocalRoom`/`loadLocalRoom` 的每次成功状态变更（大厅操作、开局、真人/人机动作、结算/回大厅）都触发串行合并自动保存（`savedAt` 用 `now()` 生成 ISO），`dispose` 时仍尽力落地最后一次待写记录；保存/读取/清理异常静默降级为仅当前页面内存，不阻塞游戏。恢复 `playing` 后自动继续人机调度或等待真人；恢复 `settled` 不重复写本地对局记录（`recordedRounds` 防重，缺当前局号时按已记录处理）。存档仅供本机恢复，不进入 `LocalRoomSnapshot`/DOM/AI/网络；在线房间不使用该存档。
- `LocalRoomSession` 命令同步委托 room（保留 `RoomRuleError`）：`setNickname` 经 room `renameHuman` 仅 `lobby` 可改并写入本机；`setRuleConfig` 经 room `setRuleConfig` 仅 `lobby` 可改（默认房主=本地真人）；`startGame` 需 1 真人 + 3 人机；`submitHumanAction` 固定使用真人 actor；`returnToLobby` 保留座位/人机/难度/规则/`round`/`nextDealerSeat`；`dispose` 幂等且销毁后变更命令抛 `INVALID_STATE`。
- `LocalRoomSnapshot` 为缓存稳定引用（状态未变时 `getSnapshot()` 返回同一对象）：`{ status: "lobby"|"playing"|"settled", hostSeat, humanSeat, seats, round, nextDealerSeat, ruleConfig, playerView, awaitingHuman }`；`seats` 只含公开占用信息，`ruleConfig` 为当前规则配置副本，`playerView` 仅来自 `getPlayerView(game, humanSeat)`（含公开 `flowers`），不含 `game`/`seed`/`wall`/`rngState`/`pendingClaims`/`playerId`/其他手牌。
- 人机调度：按座位号升序串行、同一时刻至多一个在途 `BotRequest`（含 `view`/`legalActions`/难度/确定性派生 `seed`/`deadlineMs=300`/当前 `ruleConfig.minFan`）；响应经 room 重新校验，异常/超时/非法响应走 `fallbackAction`；等待期间真人合法响应或销毁使旧响应过期丢弃；`WorkerBotRunner` 按 `requestId` 关联响应并在超时/错误时终止并重建 Worker。
- 本地持久化：昵称键 `mahjong.local.nickname`（默认 `"本地玩家"`）；每局进入 `settled` 自动追加一条 `LocalMatchRecord` 到 `mahjong.local.matchRecords`（JSON 数组按发生顺序保存，最多 50 条；字段 `playedAt`、`round`、`humanSeat`、公开 `seats`、`settlement`、`scores` 与可选 `ruleConfig`（FR-13，旧记录缺省按标准国标展示；非法规则记录跳过）；不含种子/牌墙/手牌/`revealedHands`/动作日志）；`listLocalMatchRecords` 返回最新在前深拷贝，`clearLocalMatchRecords` 清空；存储损坏/读写异常时安全降级，不阻塞牌局。FR-06 的 `RecordsDialog` 直接调用这两个函数展示/清空摘要。

### 3.5 本地单机对局回放（`apps/web/src/local` + `ui`，FR-11 实现）

```ts
interface ReplayAction {
  seat: SeatIndex;
  action: Action;
}
interface ReplayBase {
  id: string;
  round: number;
  humanSeat: SeatIndex;
  ruleConfig: RuleConfig;
  seed: number;
  dealerSeat: SeatIndex;
  seats: LocalPublicSeats;
  actions: ReplayAction[];
}
interface LocalReplayRecord extends ReplayBase {
  replayVersion: 1;
  playedAt: string; // ISO 8601（结算记入时间）
}
interface ReplayDraft extends ReplayBase {
  startedAt: string; // ISO 8601（开局时间）
}
interface ReplayStore {
  list(): Promise<unknown[]>;
  load(id: string): Promise<unknown>;
  save(record: LocalReplayRecord): Promise<void>;
  clear(): Promise<void>;
}

function parseReplayRecord(raw: unknown): LocalReplayRecord | null;
function parseReplayDraft(raw: unknown): ReplayDraft | null;
function replayStateAt(record: LocalReplayRecord, step: number): GameState;
function buildReplayStates(record: LocalReplayRecord): GameState[];
function verifyReplayRecord(record: LocalReplayRecord): boolean;
function serializeReplayExport(record: LocalReplayRecord): string;
function replayFileName(record: LocalReplayRecord): string;
function listLocalReplays(store?: ReplayStore | null): Promise<LocalReplayRecord[]>;
function clearLocalReplays(store?: ReplayStore | null): Promise<void>;
```

- **记录与存储**：本地单机每局 `startGame` 创建 `ReplayDraft`（id、startedAt、round、humanSeat、ruleConfig、seed、dealerSeat、开局 seats、actions），真人/人机每个成功动作按顺序追加 `{ seat, action }`；结算时生成 `replayVersion: 1` 的 `LocalReplayRecord`（`playedAt` 为结算时间）写入独立 IndexedDB 数据库 `mahjong-replays` / 对象仓库 `replays`（`keyPath: "id"`，最多保留最近 50 条，按 `playedAt` 淘汰最旧）；`replayStore: null` 禁用采集/存储；存储异常静默降级，不影响牌局/摘要；恢复 `settled` 不重复写入；进行中草稿随 FR-09 存档可选 `replayDraft` 保存（`saveVersion: 1` 兼容旧存档；旧存档恢复后本局不补录，下一局正常采集）；新存档/草稿仅在本地，不进入 `LocalRoomSnapshot`/在线协议/AI。
- **重建与校验**：`replayStateAt`/`buildReplayStates` 仅用 `createGame(ruleConfig, seed, dealerSeat)` + 顺序 `applyAction(state, seat, action)` 重建（0 步为开局庄家摸牌后状态，末步为 `ended` 结算）；`ruleConfig` 由 `isValidRuleConfig` 校验（FR-13 起接受合法预设组合，旧标准回放有效，非法门槛/多响拒绝）；非法动作/字段/版本/超大动作数（>5000）校验失败返回 `null` 或抛错；`verifyReplayRecord` 要求完整重放达到 `ended` 且存在结算；`listLocalReplays` 跳过损坏项、按 `playedAt` 新到旧、最多 50 条，异常返回 `[]`。
- **导出**：`serializeReplayExport` 输出格式化 JSON（含 `replayVersion`/元信息/`seed`/`dealerSeat`/`ruleConfig`/`actions`），`replayFileName` 生成 `mahjong-replay-<round>-<id>.json`；浏览器端通过 Blob + `<a download>` 下载；不提供导入/在线上传/分享。
- **UI（`apps/web/src/ui/ReplaysDialog.tsx` / `ReplayPlayer.tsx` / `replayDownload.ts`）**：本地大厅头部“对局回放”按钮（`replays-button`，联机模式不显示）打开列表（时间/局数/结果/座位与难度/规则标签/动作步数；空状态、清空全部需页面内二次确认、单条“查看回放”/“导出 JSON”）；播放器为只读牌桌（复用 `SeatPanel`/`SettlementPanel`/`TileFace`/`viewModel`，按 `humanSeat` 视角展示，禁用/隐藏所有操作按钮），提供上一步/播放暂停/下一步/进度滑块/步数标签/导出/返回列表；自动播放约 700ms/步，到末尾或结算自动暂停；结算步骤复用结算面板但不显示回大厅/解散操作；顶栏与列表展示该局规则标签；桌面与手机横屏不横向溢出、触控目标 ≥44px、支持 Esc 返回/关闭。

### 3.4 前端界面接线（`apps/web/src/ui`，FR-06 实现）

- `App` 仅本地模式通过 `loadLocalRoom()` 异步加载/恢复并持有一个 `LocalRoomSession`（加载期间显示启动屏；在线模式不加载本地存档；切到在线/卸载时 `dispose`，返回单机重新加载恢复），通过 `useSyncExternalStore` 订阅快照（无第二份房间/牌局 store、无轮询）；卸载时调用 `dispose`，StrictMode 下取消标记 + 销毁成对。
- 所有界面命令经同一 `runCommand` 封装调用 session 方法，同步抛出的 `RoomRuleError`/异常以中文 `role="alert"` 横幅展示，成功或关闭后清除；不直接调用 `@mahjong/core` 状态推进入口。
- `viewModel.ts` 为纯函数：座位相对位置（下/右/上/左）、门风/圈风、`legalActions` → 操作按钮（多选吃展开、胡/杠/碰/过/暗杠/补杠）、阶段文案、结算/记录格式化与牌面文件名映射（`m1 → 1m.png` 等 42 张）；由 Vitest 单测覆盖。
- 牌面静态资源位于 `apps/web/public/tiles/*.png`（42 张，随构建复制到 `dist/tiles/`）；界面只消费 `LocalRoomSnapshot`/`PlayerView`，不展示或存储对手暗牌、牌墙顺序、种子、动作日志或 `revealedHands`（仅 `ended` 后由 `PlayerView` 提供）。

### 3.6 PWA 离线壳、音效与体验完善（`apps/web/public` + `src/ui` + `main.tsx`，FR-12 实现）

- **PWA 资源与清单**：
  - `apps/web/public/manifest.webmanifest`：`name`/`short_name="大众麻将"`、`lang="zh-CN"`、`start_url="/"`、`scope="/"`、`display="standalone"`、`orientation="landscape"`、`background_color`/`theme_color="#08251f"`、`description`；`icons` 含 `/icons/icon-192.png`（192×192 any）、`/icons/icon-512.png`（512×512 any + maskable）。图标为项目原创本地生成 PNG（无外部素材/无新增第三方声明）。
  - `apps/web/index.html`：引入 `<link rel="manifest" href="/manifest.webmanifest">`、`theme-color`、`description`、`icon` 与 `apple-touch-icon`（指向 `/icons/icon-192.png`）。
  - `apps/web/public/sw.js`：缓存版本常量 `CACHE_VERSION = "mahjong-shell-v1"`；`STATIC_PRECACHE` 包含 `/`、`/index.html`、`/manifest.webmanifest`、两个图标与 42 张 `/tiles/*.png`；构建占位 `const PRECACHE_BUILD_ASSETS = [];` 由 `vite.config.ts` 的 `pwaPrecachePlugin` 在生产 `closeBundle` 时替换为生成的 `/assets/index-*.js`、`/assets/index-*.css`、`/assets/bot.worker-*.js` 列表；`install` 预缓存全部 URL 并 `skipWaiting`；`activate` 清理旧 `mahjong-shell-*` 缓存并 `clients.claim`。
  - **请求边界**：SW 只处理同源 `GET`；不拦截 `/matchmake`、`/health`、`/api` 前缀、跨域请求、非 GET 与带 `Authorization` 头的请求；不改写/缓存 WebSocket。页面导航走 network-first（成功且响应 `ok`/`basic` 时更新 `/index.html`；失败回退缓存 `/index.html` 或 `/`）；静态资源走 cache-first（命中直接返回，缺失时网络获取并在 `ok`/`basic` 时写缓存；离线再回退 `ignoreSearch`）。匹配缓存使用 `ignoreVary: true`，避免压缩静态资源响应带 `Vary: Accept-Encoding` 导致断网缓存未命中。SW 不缓存房间状态、重连令牌或任何在线敏感数据。
  - `apps/web/src/main.tsx`：仅在 `import.meta.env.PROD && 'serviceWorker' in navigator` 时于 `window` load 后注册 `/sw.js`；注册/缓存失败静默降级为普通网页，不阻塞游戏。开发模式不注册，避免干扰 HMR。
- **音效（Web Audio 合成，无音频文件/无新依赖）**：
  - `apps/web/src/ui/sound.ts`：`SoundKind = 'click' | 'select' | 'discard' | 'claim' | 'win' | 'settle'`；`isSoundEnabled(storage?)`/`setSoundEnabled(enabled, storage?)` 读写 `localStorage` 键 `mahjong.settings.sound`（值 `"on"`/`"off"`；默认开启；损坏值或存储异常按默认开启降级）；`playSound(kind, enabled=true)` 懒创建/resume `AudioContext`（不可用或异常静默返回），用 oscillator/gain 合成短音；`useSoundPreference()` 管理状态与 `toggleSound`。
  - 触发点位于 UI 层：`LobbyView` 规则/引导按钮与开关点击提示音；`TableView` 从相邻快照派生弃牌增加（`discard`）、副露增加或轮到真人响应（`claim`）、进入结算（和牌 `win`/流局 `settle`），不修改 core/room/AI，不影响确定性/回放。
  - 静音开关：大厅头部与牌桌顶栏 `data-testid="sound-toggle"`，`aria-pressed` 表示开启/关闭，文案“音效开/音效关”，在线/本地共用偏好。
- **离线状态提示**：
  - `apps/web/src/ui/useOnlineStatus.ts` 监听 `online`/`offline` 事件与 `navigator.onLine`；本地大厅/在线大厅/联机入口显示 `data-testid="offline-banner"`（`role="status"`）中文离线提示，不阻塞本地操作；恢复网络后自动消失。
  - 在线入口/房间在离线或网络不可用时错误映射为中文（`mapJoinError`/`mapRequestError` 识别 `Failed to fetch`/`NetworkError`/`offline` 等）；在线仍需联网，不做离线队列。
- **规则说明与首次引导**：
  - `apps/web/src/ui/RulesDialog.tsx`：静态简体中文分节规则（牌张与花牌、行牌流程、和牌与计分、操作方式、模式与本地数据、离线与安装），覆盖 144 张含 8 花牌、自动补花/牌墙尾补牌、82 番/8 番起和、MCR 底分 8、轮庄、截胡、暗杠隐藏、响应优先级与 15 秒超时、选座/人机/在线/存档/回放/键盘/横屏要点；`data-testid="rules-dialog"`/`rules-body`/`rules-close`，支持 Esc、遮罩、关闭按钮与焦点陷阱/恢复。
  - `apps/web/src/ui/preferences.ts`：`ONBOARDING_STORAGE_KEY = "mahjong.onboarding.dismissed"`、`isOnboardingDismissed(storage?)`/`dismissOnboarding(storage?)`（仅 `"1"` 视为已关闭；损坏/不可用存储返回未关闭且写入不抛错）。首次本地大厅显示非阻断 `onboarding-card`（`onboarding-rules` 查看规则、`onboarding-dismiss` 写入并关闭），在线入口不显示；大厅/牌桌/联机入口均提供 `rules-button` 打开 `RulesDialog`。
- **无障碍与焦点管理**：
  - `apps/web/src/ui/useFocusTrap.ts`：`useFocusTrap<T>(active=true)` 保存打开前焦点、打开时聚焦首个可聚焦元素（无则聚焦容器 `tabindex=-1`）、Tab/Shift+Tab 在容器内循环、关闭/卸载恢复原焦点（若仍存在）；应用于 `RulesDialog`、`RecordsDialog`、`ReplaysDialog`、`ReplayPlayer`（含错误态）、`DissolveConfirm`、`SettlementPanel`（回放 `hideReturnControl` 时不启用，避免抢占回放控制）。
  - 既有 `phase-status` `role="status" aria-live="polite"`、按钮 `aria-label`/`aria-pressed`、键盘 Tab/Enter/Space/Esc 与 ≥44px 触控目标保持；`prefers-reduced-motion: reduce` 下所有过渡/动画缩短至 <1ms；新样式不覆盖焦点可见样式。

### 3.7 规则变体（`packages/core` + 全链路，FR-13 实现）

- **Core 预设与校验**：`packages/core/src/ruleConfig.ts` 导出 `RULE_PRESET_IDS`/`RulePresetId`/`RuleMinFan = 0|4|8`/`RULE_PRESETS`（`standard` 标准国标 minFan 8、`casual` 休闲 4 番 minFan 4、`open` 无门槛 minFan 0）、`isRuleMinFan`、`isValidRuleConfig`（仅接受 `minFan∈{0,4,8}`、`allowMultipleWinners===false`、布尔 `allowRobbingKong`，且字段集合严格为三项）、`createRuleConfig(presetId,{allowRobbingKong?})`、`getRulePresetId`、`isStandardRuleConfig`、`formatRuleConfig`（如“标准国标 · 8 番起和 · 可抢杠和”/“休闲 4 番 · 4 番起和 · 不可抢杠和”/“无门槛 · 0 番起和 · 可抢杠和”）。`DEFAULT_RULE_CONFIG` 不变；`createGame`/`assertValidGameState` 用 `isValidRuleConfig` 校验。
- **规则行为**：门槛 `0/4/8` 用于自摸/点和/抢杠和合法性（`evaluateWin({minFan})` 与 `getLegalActions`/claims 已参数化）；花牌每张 1 番仍计入总番与门槛；底分 8 支付公式、轮庄、截胡、暗杠、补花与 MCR 82 番番表固定不变；`allowRobbingKong=false` 时补杠跳过 `robbing_kong` 响应阶段直接完成补杠并补牌。
- **Room**：`createRoom({ruleConfig?})` 与 `setRuleConfig(state, actorPlayerId, ruleConfig)`（`assertOpen`→`requireLobby`→`requireHost`→`isValidRuleConfig`）校验并更新规则，成功改名事件无操作返回原状态/空事件，变化发 `{ type:'ruleConfigChanged', ruleConfig }`；非法返回 `INVALID_RULE_CONFIG`。`startGame` 使用当前 `room.ruleConfig` 创建牌局并校验；`assertValidRoomState` 用 `isValidRuleConfig`；`returnToLobby` 保留规则。
- **AI**：`BotRequest.minFan`（必填）与 `BotContext.minFan?`（缺省 8）；`chooseActionOrThrow` 校验门槛为非负有限数（非法抛 `RangeError` 由 `chooseAction` 兜底）；`chooseHardAction`/`evaluateTenpaiValue` 按传入门槛评估听牌番值，缓存 key 含门槛。
- **本地**：`LocalRoomSnapshot.ruleConfig` 与 `LocalRoomSession.setRuleConfig(ruleConfig)`（仅 lobby；非 lobby/非法抛 `RoomRuleError`）；存档 `LocalSaveRecord.room.ruleConfig` 原样保存/恢复（`saveVersion:1` 兼容旧标准存档；`isValidRuleConfig` 校验）；回放 `ReplayBase.ruleConfig` 接受合法预设组合（`replayVersion:1`，确定性重建）；`LocalMatchRecord.ruleConfig?` 记录当手规则（旧记录缺省标准国标；非法规则记录跳过）；本地人机 `BotRequest.minFan = room.ruleConfig.minFan`。
- **在线（协议版本 2）**：`PROTOCOL_VERSION = 2`；`PublicRuleConfigView = { minFan: 0|4|8; allowRobbingKong: boolean }` 与 `isPublicRuleConfigView`；`RoomCommand` 新增 `{ type:'setRuleConfig', ruleConfig: PublicRuleConfigView }`（`parseRoomCommand` 严格校验字段集合）；`PublicRoomView.ruleConfig` 公开；Schema `MahjongRoomState` 公开字段 `ruleMinFan`/`ruleAllowRobbingKong`；`OnlineRoomController` `setRuleConfig` 委托 room（非房主 `NOT_HOST`/非大厅 `INVALID_STATE`/非法负载 `INVALID_REQUEST` 或 `INVALID_RULE_CONFIG`），公开状态/revision 更新；`OnlineRoomSnapshot.ruleConfig`/`RoomViewSnapshot.ruleConfig` 同构；`OnlineRoomSession.setRuleConfig(ruleConfig)` 校验并发命令（非法抛 `OnlineCommandError('INVALID_RULE_CONFIG')`）；服务端人机 `BotRequest.minFan` 取当前房间规则；旧协议版本客户端返回中文协议版本不兼容错误。
- **UI**：`LobbyView` 规则变体面板（`lobby-rules-panel`）在本地/在线大厅显示：房主可切换预设（`rule-preset-standard|casual|open`，`aria-pressed`）与抢杠和开关（`rule-robbing-kong`，`aria-pressed`，文案“抢杠和：允许/不允许”），非房主只读 `rule-readonly-label`；当前规则 `rule-current-label`、动态摘要 `lobby-rules-note`（`formatRuleSummary`）；`TableView` 顶栏短标签 `table-rule-label`（`title` 为完整标签）、`SettlementPanel` `settlement-rule-label`、`RecordsDialog` `record-rule-label`、`ReplaysDialog` `replay-rule-label`、`ReplayPlayer` 顶栏 `replay-rule-label`；`RulesDialog` 说明起和门槛预设/抢杠和开关与固定项；`viewModel` 导出 `formatRuleConfigLabel`/`formatRuleConfigShort`/`formatRuleSummary` 与 `MatchRecordView.ruleLabel`。

### 3.8 账号与云端战绩（`apps/server/src/account` + `apps/web/src/account` + UI，FR-14 实现）

#### 3.8.1 持久化（SQLite）

- 精简部署开关：服务端 `ACCOUNTS_ENABLED=false`（或 `MahjongServerConfig.accountsEnabled=false`）时跳过数据库打开与账号/战绩路由注册（`/api/*` 不提供），前端构建 `VITE_ACCOUNTS_ENABLED=false` 时隐藏登录/注册、账号设置与我的战绩入口；此时仅本地单机、好友房、重连、本房内存历史（最多 100 局）与规则变体可用，不提供账号/云端战绩。默认 true 保持完整功能。
- 使用 Node 内置 `node:sqlite`（`DatabaseSync`，未新增依赖），默认文件 `<repo>/data/mahjong.sqlite`（已在 `.gitignore`；`NODE_ENV=test` 默认 `:memory:`；可用 `MAHJONG_DB_PATH` 或 server 配置 `dbPath` 覆盖）。打开时创建父目录（`:memory:` 除外），启用 `journal_mode=WAL`、`foreign_keys=ON`；启动事务化执行 `schema_migrations` 版本迁移（v1 建 `accounts`、`sessions`、`online_hand_records` 及索引），失败即停止启动；`onShutdown` 关闭数据库。
- 表结构（`schema_migrations` 版本 1）：`accounts(id INTEGER PK AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, nickname TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`；`sessions(token_hash TEXT PK, account_id INTEGER FK → accounts(id) ON DELETE CASCADE, created_at, expires_at)` + `idx_sessions_account`；`online_hand_records(id INTEGER PK AUTOINCREMENT, account_id INTEGER FK CASCADE, room_instance_id TEXT, room_code TEXT, round INTEGER, seat INTEGER, played_at TEXT, win INTEGER, total_fan INTEGER, score_change INTEGER, rule_json TEXT, hand_json TEXT, created_at TEXT, UNIQUE(account_id, room_instance_id, round))` + `idx_online_hand_records_account_played(account_id, played_at DESC, id DESC)`。
- 仓储：`SqliteAccountStore`（按用户名/ID 查询、插入、更新昵称/密码、`deleteAccountCascade` 事务删除账号+会话+战绩）、`SqliteSessionStore`（保存/查询/删除/清理过期/撤销其他会话）、`SqliteCloudRecordStore`（`appendHandRecords` 幂等去重、按 `played_at DESC, id DESC` 键集游标分页 `limit 1..50`、`getSummary` 累计局数/和牌数/净分/最高总番、`getByIdForAccount`、`clearForAccount`）。游标为 `[playedAt,id]` 的 base64url。
- 账号服务 `AccountService`：`register`（规范化小写登录名、校验密码/昵称、重名冲突）、`login`（统一凭据错误 + dummy scrypt 防时间侧信道）、`logout`、`getMe`、`updateNickname`、`changePassword`（校验当前密码、撤销其他会话）、`deleteAccount`（密码确认、级联删除、清 Cookie）、`listRecords/getRecord/clearRecords`（强制当前账号隔离，跨账号/不存在返回 `NOT_FOUND`）、`resolveAccountIdFromCookie`（在线握手用，只接受未过期会话）。错误统一抛 `AccountError(code,status,message)`。
- 密码/会话：`scrypt$N$r$p$salt$hash`（`crypto.scrypt` async，N=16384,r=8,p=1,keylen=64，16 字节随机盐；`timingSafeEqual`）；会话令牌 32 字节 `randomBytes` base64url，DB 仅存 SHA-256 hex；Cookie 名 `mahjong_session`，`HttpOnly; SameSite=Lax; Path=/; Max-Age`（默认 30 天，`SESSION_TTL_MS` 可配；HTTPS/`COOKIE_SECURE=true` 时 `Secure`）；登出/删除清 Cookie；过期/撤销会话无效。
- 登录名 `username` 只出现在本人账号响应（`{ account: { id, username, nickname, createdAt, updatedAt } }`）与请求体中，**绝不**进入房间公开状态、`PlayerView`、战绩记录或他人响应；展示用 `nickname`（可编辑；未填时默认 `牌友` + 6 位随机数字，不取自登录名）。

#### 3.8.2 REST API（JSON；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；请求体上限 16 KB）

- 所有非 GET 请求校验 `Origin` 属于允许来源或同源、`Content-Type: application/json`；CORS 仅对显式白名单来源返回 `Access-Control-Allow-Origin: <origin>` 与 `Allow-Credentials: true`（`*` 不带凭证）。
- 限流（内存滑动窗口）：每 IP 每 5 分钟最多 20 次 `register`/`login`（共用键 `auth:<ip>`）；按 `IP+username` 连续登录失败 5 次/15 分钟；超限 `429 RATE_LIMITED`。
- 错误体统一 `{ error: { code, message } }`（中文 `message`）；畸形 JSON/超限 → `400 INVALID_REQUEST`；未知异常 → `503 SERVICE_UNAVAILABLE`（仅日志错误类名，不输出敏感字段）。

| 方法与路径 | 鉴权 | 请求体/查询 | 成功响应 | 主要错误 |
|---|---|---|---|---|
| `POST /api/auth/register` | 无 | `{ username, password, nickname? }` | `201 { account }` + `Set-Cookie` | `400 INVALID_REQUEST/INVALID_USERNAME/WEAK_PASSWORD`、`409 USERNAME_TAKEN`、`429 RATE_LIMITED` |
| `POST /api/auth/login` | 无 | `{ username, password }` | `200 { account }` + `Set-Cookie` | `400 INVALID_REQUEST`、`401 INVALID_CREDENTIALS`、`429 RATE_LIMITED` |
| `POST /api/auth/logout` | Cookie（可无） | 无 | `204` + 清除 Cookie | — |
| `GET /api/auth/me` | Cookie | 无 | `200 { account }` | `401 UNAUTHENTICATED` |
| `PATCH /api/auth/me` | Cookie | `{ nickname }` | `200 { account }` | `400 INVALID_REQUEST/INVALID_NAME`、`401 UNAUTHENTICATED` |
| `POST /api/auth/password` | Cookie | `{ currentPassword, newPassword }` | `204`（撤销其他会话） | `400 INVALID_REQUEST/INVALID_CREDENTIALS/WEAK_PASSWORD`、`401 UNAUTHENTICATED` |
| `POST /api/auth/delete` | Cookie | `{ password }` | `204` + 清除 Cookie（级联删除） | `400 INVALID_CREDENTIALS`、`401 UNAUTHENTICATED` |
| `GET /api/records?limit=&cursor=` | Cookie | 查询 `limit`(1–50，默认 20)、`cursor?` | `200 { records, nextCursor, summary }` | `400 INVALID_REQUEST`、`401 UNAUTHENTICATED` |
| `GET /api/records/:id` | Cookie | 无 | `200 { record }` | `401 UNAUTHENTICATED`、`404 NOT_FOUND` |
| `DELETE /api/records` | Cookie | 无 | `204`（清空本人全部云记录） | `401 UNAUTHENTICATED` |

> `account` 字段 `{ id, username, nickname, createdAt, updatedAt }`（仅本人响应）；`records` 为 `CloudHandRecord`（`OnlineHandRecord` + `id`、`roomCode`、`seat`）；`summary` 为 `{ totalHands, wins, netScore, highestFan }`；`nextCursor` 为 `string | null`。

#### 3.8.3 公开牌局摘要（房间历史 + 云端）

```ts
type RoomClosedReason = 'host_dissolved' | 'abandoned' | 'lobby_timeout';
interface HandFanItem { id: string; name: string; fan: number }
interface HandSeatSummary { kind: 'human'|'bot'|'empty'; name?: string; difficulty?: 'easy'|'normal'|'hard' }
type HandSeatSummaries = [HandSeatSummary, HandSeatSummary, HandSeatSummary, HandSeatSummary];
interface HandWinSettlement {
  seat: SeatIndex; winType: 'self_draw'|'discard'|'robbing_kong';
  winningTile: Tile; fromSeat: SeatIndex | null;
  fanItems: HandFanItem[]; totalFan: number; basePoints: 8;
  scoreChanges: [number, number, number, number];
}
interface HandSettlementResult {
  type: 'win'|'draw'; winner: HandWinSettlement | null;
  scoreChanges: [number, number, number, number]; nextDealerSeat: SeatIndex;
}
interface OnlineHandRecord {
  round: number; playedAt: string; ruleConfig: PublicRuleConfigView;
  dealerSeat: SeatIndex; seats: HandSeatSummaries;
  settlement: HandSettlementResult; scores: [number, number, number, number];
}
```

- `OnlineHandRecord` 只含公开信息（座位仅展示昵称/人机难度，不含 `playerId`/`botId`/账号 ID/登录名；无手牌、牌墙、种子、动作日志、暗杠细节）；客户端 `parseHandHistoryJson` 严格校验（畸形 JSON/非数组 → `[]`，非法条目跳过；规则配置用 `isValidRuleConfig` 校验）。
- 房间内公开 Schema 新增 `handHistoryJson: string`（默认 `'[]'`，`OnlineRoomController` 最多保留最近 100 局公开摘要，按 JSON 序列化；房主/访客均可见）；`OnlineRoomSnapshot.handHistory` 解析后随状态更新。
- 云端写入：仅在线房间中**已登录账号的真人座位**在每局进入 `settled` 时各写一条（键 `(account_id, room_instance_id, round)` 幂等去重；访客座位不写；本地单机对局不上传；同房间多局/回大厅保留）。写库失败仅服务端通用日志并在下一状态继续，不阻塞牌局；房间销毁/无真人清理后房间内历史随内存消失，云端记录保留。
- 房主关闭/无真人/大厅超时：`ServerEvent.roomClosed` 的 `reason` 增加 `'lobby_timeout'`。大厅自动解散：`LOBBY_AUTO_DISSOLVE_MS`（默认 600000 ms / 10 分钟）在进入大厅（建房或 `returnToLobby`）时开始计时，大厅内操作不重置，`startGame`/关闭/销毁清除；到期广播 `roomClosed { reason:'lobby_timeout' }`、置 `closed`、释放房间码并请求销毁（`onDisposeRequested` 原因 `lobby_timeout`）；既有默认 300 s 无真人清理仍独立生效（FR-15 起）。

#### 3.8.4 前端

- `apps/web/src/account/accountApi.ts`：`createAccountApi({ baseUrl?, fetchImpl? })`，所有请求 `credentials:'include'`，JSON 头，错误映射 `AccountApiError`（`code`/`status`/`message`，网络失败 `NETWORK_ERROR`）；`me()` 对 401 返回 `null`；`listRecords` 校验分页响应；默认单例导出。
- `apps/web/src/account/AccountContext.tsx`：`AccountProvider`/`useAccount`（`account`、`loading`、`register/login/logout/updateNickname/changePassword/deleteAccount/clearRecords/listRecords`）；初始化 `me()` 失败按访客降级；登出失败仍清本地账号态。`App` 最外层包裹 `AccountProvider`。
- 界面组件：`AuthDialog`（登录/注册标签、用户名/密码/确认密码/可选昵称、隐私说明、错误、焦点陷阱/Esc/遮罩）、`AccountDialog`（展示本人登录名、改昵称、改密码、打开云端战绩、登出、密码确认删除账号）、`CloudRecordsDialog`（汇总卡：总手数/胜场/净分/最高番；分页“加载更多”；清空需页面内二次确认；错误重试；`HandDetailCard` 展示每局规则/番种/得分）、`RoomHistoryDialog`（房间内公开牌局历史倒序列表，含总分与 `HandDetailCard`）、`HandDetailCard`（局号/可选房间码/时间/规则/结果/番种/总分/底分/四家分数变化，自己座位高亮）。
- 入口：`LobbyView` 账号面板（访客时“登录/注册”、已登录显示昵称 + “云端战绩”/“账号设置”/“登出”）；在线房间栏与 `TableView` 右上悬浮退出菜单内的“本房对局”按钮（FR-15 起不再有顶部整栏）及大厅 10 分钟自动解散提示；`OnlineEntryView` 账号按钮/已登录状态与昵称预填提示；`OnlineRoomView` 支持历史对话框与 `lobby_timeout` 关闭屏（“房间已自动解散 / 房间 10 分钟内未开始对局，已自动解散。”）。
- 相关 `data-testid`：`account-panel`、`account-button`、`account-status`、`account-settings-button`、`logout-button`、`account-dialog`、`account-username`、`account-nickname`、`account-nickname-save`、`account-current-password`、`account-new-password`、`account-confirm-password`、`account-password-submit`、`account-records-button`、`account-logout`、`account-delete`、`account-delete-password`、`account-delete-confirm`、`account-delete-cancel`、`account-error`、`auth-dialog`、`auth-mode-login`、`auth-mode-register`、`auth-username`、`auth-password`、`auth-confirm-password`、`auth-nickname`、`auth-submit`、`auth-error`、`auth-close`、`auth-privacy`、`cloud-records-dialog`、`cloud-record-item`、`cloud-summary-hands/wins/net/highest`、`cloud-load-more`、`cloud-clear-records`、`cloud-confirm-clear`、`cloud-cancel-clear`、`cloud-records-empty/loading/error/close`、`room-history-button`、`room-history-dialog`、`room-history-item`、`room-history-empty`、`room-history-close`、`hand-detail-card`、`hand-detail-rule`、`hand-detail-fans`、`hand-detail-scores`、`lobby-auto-dissolve-hint`、`online-account-nickname-hint`。
- 本地单机对局记录/回放继续仅保存在浏览器本机，不上传；访客无云端记录入口（说明仍可访客游玩）。

### 3.9 对局体验重做（FR-15 实现）

- **重连记录**：`apps/web/src/online/resumeStorage.ts` 默认使用 `localStorage` 键 `mahjong.online.resume`（`{ roomCode, reconnectToken }`），无本地记录时兼容读取旧 `sessionStorage` 并迁移；`clearResumeSession` 清两处。默认 `RECONNECT_WINDOW_MS`/`ROOM_CLEANUP_MS` 均为 300000 ms，客户端页面内自动重连总时长 300000 ms；`playing` 阶段令牌在房间存活期间不过期，`lobby`/`settled` 超窗口释放，对局结束进入 `settled`/`lobby` 时重新计时。
- **出牌倒计时**：`TURN_TIMEOUT_MS` 默认 20000 ms（`MahjongRoomConfig.turnTimeoutMs`/`OnlineRoomControllerOptions.turnTimeoutMs`）；`packages/room.autoDiscard(state, seat)` 优先打出摸到的牌，否则打出一张合法手牌；`PublicRoomView` 与公开 Schema 增加 `turnDeadlineAt: number`（0 无计时）与 `turnTimeoutMs: number`；`OnlineRoomSnapshot` 增加同名字段与 `RoomViewSnapshot.turnTimer?: { seat, deadlineAt, timeoutMs } | null`（本地单机无）；`TableView` 以 250ms 刷新剩余秒数并在最后 5 秒高亮，不执行超时；`OnlineRoomController` 在 `commitState` 后同步计时器，重连当前出牌者重置，离开出牌阶段/结算/大厅/销毁清除。
- **牌桌 UI**：`TableView` 不再渲染 `.table-topbar`；右上悬浮 `table-menu-button`（在线“退出”/本地“菜单”）打开 `table-menu` 面板，内含 `room-history-button`、`rules-button`、`sound-toggle`、`dissolve-room`（房主、非结算）、`table-leave-room`（在线）、`table-menu-close`；`table-room-code` 移入菜单。`SeatPanel` 使用 `.seat-profile`（不与大厅 `.seat-card` 冲突）展示首字头像/风位/庄家/离线/分数/倒计时；`RiverBoard` 将四家 `DiscardRiver` 置于桌心风盘四周（保留 `river-*`/`flowers-*`/`melds-*`/`hidden-hand-*`/`seat-panel-*`）；桌心保留 `wall-remaining`/`round-label`/`table-rule-label`/`phase-status`；新增 `turn-timer`（自己）与 `seat-timer-*`（对手）倒计时；样式位于 `apps/web/src/table-redesign.css`（与旧样式共存，`main.tsx` 后置导入）。
- **兼容性**：协议版本保持 2；新增公开字段旧客户端可忽略；本地单机不设置倒计时且不写 `turnTimer`；回放播放器复用 `RiverBoard`/新座位卡但不显示菜单与倒计时。

### 3.10 人机节奏、桌面公开牌尺寸与手牌助手（FR-16 实现）

- **人机随机延迟**：在线/本地人机每次决定执行动作前等待随机整数 `[min, max]` 毫秒，默认 `1000–10000`（含端点）；仅运行时节奏，不改变 AI 决策/牌局确定性，不进入核心/回放；状态变化时基于当前状态重新评估，过期决策不应用；销毁/清理取消等待计时。配置：服务端 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（非负整数；非法或 min>max 回退默认；`NODE_ENV=test` 默认 0；`MahjongServerConfig`/`OnlineRoomControllerOptions.botDelayMinMs/botDelayMaxMs/botDelayRandom?`）；本地 `LocalRoomOptions.botDelayMinMs/botDelayMaxMs/botDelayRandom?` 与构建期 `VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS`（Vitest `MODE=test` 默认 0；Playwright E2E `webServer.env` 使用 20–60 ms）；协议无变化。`OnlineRoomController` 导出 `DEFAULT_BOT_DELAY_MIN_MS = 1000`、`DEFAULT_BOT_DELAY_MAX_MS = 10000`。
- **桌面公开牌尺寸**：`apps/web/src/table-redesign.css` 在 `@media (min-width: 900px) and (orientation: landscape)` 将 `--tile-river` 设为 32px、`--tile-meld` 36px、`--tile-flower` 32px，并放大牌河槽位与间距；手机横屏保持原紧凑 `clamp()` 尺寸。
- **手牌助手纯函数（`@mahjong/ai`）**：新增导出 `analyzeHandAdvice(view, ruleConfig)` 与类型 `AdviceWaitTile`/`DiscardAdvice`/`FanTableCount`/`HandAdvice`。仅基于本人 `PlayerView` 与公开规则：`canWinNow`/`winNowType`（`self_draw`|`discard`）/`winNowFan`/`winNowFanItems`；`currentShanten`/`tenpai`/`ukeire`；`waits`（牌、剩余可见张数、按点和保守估算的 `fan`/`meetsMinFan`/`fanItems`）；`recommendedDiscard` 与 `discardOptions`（按向听最小 → 有效进张最大 → 听牌番值 → 牌码排序）；`flowerCount`/`flowerFan`/`minFan`；`fanTableCounts`（按番数分组计数）与 `fanTableTotal=82`。复用 core 的 `calculateShanten`/`calculateShantenForHand`/`findWinningTiles`/`evaluateWin`/`MCR_FAN_TABLE`；不读取隐藏信息、不改规则/算番/协议。
- **对局内 UI**：`HandAssistant`（`hand-assistant`）常驻手牌上方：`assistant-status`（`可胡牌！自摸/点和 · X 番` / `听牌` / `X 向听`）、`assistant-waits` 与 `assistant-wait-<tile>`（剩余张数/预计番数/未达门槛标记）、`assistant-ukeire`、`assistant-recommend`/`assistant-recommend-detail`（推荐出牌与理由）、`assistant-flowers`（花牌计数与番数）、`assistant-min-fan`（当前规则短标签与起和番数）、`assistant-fan-table-button`（`番型表（82）`）；可胡时 `ActionBar` 胡按钮加 `action-btn--hu-pulse` 高亮（reduced-motion 关闭动画）；推荐手牌按钮加 `data-recommended="true"` 与 `hand-tile--recommended`（金色角标），点击/出牌逻辑不变。`FanTableDialog`（`fan-table-dialog`，`fan-table-close`，`fan-table-summary` 当前规则摘要 + 底分 8 + 花牌 1 番，`fan-table-total` 82 种/分档数/当前门槛，`fan-group-<fan>` 按番数分组及 `N 种` 计数）从助手按钮与退出菜单 `fan-table-button`（“番型规则”）打开，Esc/遮罩/焦点陷阱/移动横屏滚动。

## 4. 房间逻辑命令（本地/在线共用语义）

> `packages/room` 的领域函数（纯状态机，无网络依赖）与在线协议共享同一语义；调用方注入认证后的 `playerId`/actor，不信任客户端自报身份。

| 命令 / 函数 | 发送方 | 语义 | 成功条件 | 典型错误 |
|---|---|---|---|---|
| `createRoom({ code, hostPlayerId, hostName, hostSeat?, ruleConfig? })` | 建房调用方 | 创建房间并把房主放到座位（默认 0），规则默认标准国标 | 房间码/昵称/座位/规则配置合法 | `INVALID_ROOM_CODE`、`INVALID_NAME`、`ILLEGAL_ACTION`、`INVALID_RULE_CONFIG` |
| `setRuleConfig(actor, ruleConfig)` | 房主（FR-13） | 仅 `lobby` 修改房间规则（起和门槛 0/4/8 与抢杠和开关），应用于下一局；非法/无变化不修改 | 房主、`lobby`、合法规则配置 | `NOT_HOST`、`INVALID_STATE`、`INVALID_RULE_CONFIG`、`ROOM_CLOSED` |
| `joinRoom({ playerId, name, seat })` | 新真人 | 在 `lobby` 加入指定空座 | `lobby`、空座、昵称/`playerId` 未占用 | `SEAT_TAKEN`、`NAME_TAKEN`、`ALREADY_SEATED`、`INVALID_STATE` |
| `selectSeat(playerId, seat)` | 已有真人 | 在 `lobby` 换到另一空座（房主换座时 `hostSeat` 跟随） | `lobby`、目标为空座 | `SEAT_TAKEN`、`PLAYER_NOT_FOUND`、`INVALID_STATE` |
| `renameHuman(playerId, name)` | 真人本人（本地/在线大厅） | 在 `lobby` 修改昵称（trim 1–16 码点、无控制字符、不与其他真人重名；同名无操作） | `lobby`、昵称合法 | `INVALID_NAME`、`NAME_TAKEN`、`PLAYER_NOT_FOUND`、`INVALID_STATE`、`ROOM_CLOSED` |
| `fillBot(actor, seat, difficulty)` | 房主 | 把空座补为人机（`easy`/`normal`/`hard`） | `lobby`、房主、目标为空 | `NOT_HOST`、`SEAT_TAKEN`、`ILLEGAL_ACTION` |
| `clearBot(actor, seat)` | 房主 | 清空一个人机座位 | `lobby`、房主、目标为人机 | `NOT_HOST`、`SEAT_EMPTY`、`ILLEGAL_ACTION` |
| `setBotDifficulty(actor, seat, difficulty)` | 房主 | 调整人机难度 | `lobby`、房主、目标为人机、难度合法 | `NOT_HOST`、`SEAT_EMPTY`、`ILLEGAL_ACTION` |
| `transferHost(actor, targetSeat)` | 房主 | 手动把房主转给另一名在线真人（可在 lobby/playing/settled） | 当前房主、目标为在线真人 | `NOT_HOST`、`PLAYER_DISCONNECTED`、`ILLEGAL_ACTION`、`ROOM_CLOSED` |
| `startGame(actor, seed)` | 房主 | 在 `lobby` 开始一局；首局庄家座位 0，之后取 `nextDealerSeat` | 房主、4 座全满、至少 1 真人、合法 seed | `NOT_HOST`、`CANNOT_START`、`INVALID_STATE`、`ILLEGAL_ACTION` |
| `submitGameAction(actor, action)` | 真人座位（`playerId`）或人机座位（`bot seat`） | 委托 core `applyAction`；牌局结束自动转 `settled` 并更新 `nextDealerSeat` | `playing`、actor 对应合法座位/在线；动作合法 | `NOT_YOUR_TURN`、`PLAYER_DISCONNECTED`、`ILLEGAL_ACTION`、`INVALID_STATE` |
| `returnToLobby(actor)` | 房主 | `settled → lobby`，保留座位/房主/`round`/`nextDealerSeat` | `settled`、房主 | `NOT_HOST`、`INVALID_STATE` |
| `leaveRoom(playerId)` | 任意真人 | `lobby/settled` 释放座位并转交/关闭；`playing` 保留座位置 `connected=false` | 真人在房间内 | `PLAYER_NOT_FOUND`、`ROOM_CLOSED` |
| `setHumanConnected(playerId, connected)` | 连接管理层（FR-08） | `lobby/playing/settled` 更新在线状态并保留座位；离线时按规则转交房主（closed 拒绝）；原房主重连不自动拿回 | 真人在房间内、房间未关闭 | `ROOM_CLOSED`、`INVALID_STATE`、`PLAYER_NOT_FOUND` |
| `dissolveRoom(actor, playerId)` | 房主（FR-08） | 任意非 `closed` 阶段解散房间：状态置 `closed`、清空座位/`hostSeat`/`game` | 当前房主、房间未关闭 | `NOT_HOST`、`ROOM_CLOSED` |
| `autoPassClaim(state, seat)` | 服务器响应超时（FR-08） | `playing`/`claim` 中对该合格且未响应座位提交 `claim.pass`（不要求在线；不覆盖已响应/已自动过座位） | 合格未响应座位 | `INVALID_STATE`、`NOT_YOUR_TURN`、`PLAYER_NOT_FOUND` |
| `autoDiscard(state, seat)` | 服务器出牌超时（FR-15） | `playing`/`discard` 且当前座位为 `seat` 时自动打出一张牌：优先 `drawnTiles[seat]`，否则最后一张合法 `discard`（不要求在线；不自动胡/杠；经 `applyAction` 校验） | 当前出牌座位且有合法出牌 | `INVALID_STATE`、`NOT_YOUR_TURN`、`ILLEGAL_ACTION` |

> 说明：客户端提交动作不携带权威 `seat`；服务端由会话身份解析。若上传了 `seat` 字段只可作诊断并被忽略/校验。

## 5. 房间与牌局同步（在线）

在线房间已按 FR-07/FR-08 实现（`docs/specs/online-rooms.md`、`docs/specs/online-bots-reconnect.md`、`apps/server/src/rooms/MahjongRoom.ts`、`apps/web/src/online/`），使用 Colyseus 0.18 + `@colyseus/schema` 5.x + `@colyseus/sdk` 0.18.10：

- **房间名与创建/加入**：Colyseus 房间名 `mahjong`。创建/普通加入 options 为 `{ name: string, protocolVersion?: number }`（FR-13 起 `PROTOCOL_VERSION = 2`，FR-14 沿用；不匹配返回中文协议版本错误）；重连 options 为 `{ reconnectToken: string, protocolVersion?: number }`。创建返回的 `roomId` 即 6 位房间码（`ROOM_CODE_ALPHABET`，去除 I/O/0/1），在 presence 频道 `$mahjong_rooms` 唯一注册；房间 `private`，不进入公开匹配/列表（FR-14 明确不做公开匹配）。分享链接格式 `/?room=CODE`；客户端用 `client.joinById(code, { name, protocolVersion })` 加入；加入仅允许 `lobby`，自动坐最小空座，满员/进行中/重名/非法昵称分别返回 `ROOM_FULL`/`ROOM_IN_PROGRESS`/`NAME_TAKEN`/`INVALID_NAME` 中文错误。FR-14 起 `onAuth(_client, options, context)` 额外读取握手请求 Cookie 中有效 `mahjong_session` 会话解析 `accountId`（仅服务端内部保存；无效/过期视为访客；重连保留原玩家记录的 `accountId`），不向客户端公开、不影响访客加入。
- **大厅自动解散（FR-14）**：进入大厅（建房或 `returnToLobby`）时启动 `LOBBY_AUTO_DISSOLVE_MS`（默认 600000 ms）计时器；大厅内换座/补人机/改昵称/改规则不重置；`startGame`、房主解散、无真人清理或销毁会清除/失效计时器。到期时若仍在大厅：由控制器触发房主解散语义（`dissolveRoom`）并广播 `roomClosed { reason: "lobby_timeout" }`、状态置 `closed`、释放房间码、请求销毁（`onDisposeRequested` 原因 `'lobby_timeout'`）。无真人清理（`abandoned`）独立生效（FR-15 默认 300 s）。
- **重连握手与令牌**：每次成功加入/重连由服务端 `randomBytes(24).toString('base64url')` 生成 192 bit 不透明令牌并轮换；`onAuth` 检测到 `reconnectToken` 时调用 `controller.previewReconnect(token)`（不要求 lobby/空座/昵称），`onJoin` 绑定回原 `playerId`/座位/手牌（含原 `accountId`）并令旧令牌与旧会话映射失效；无效/不匹配/过期/房间已关闭返回 `RECONNECT_EXPIRED`（中文“重连已过期或令牌无效，请重新加入房间”，绝不回显令牌）。当前有效令牌可接管服务端尚未判定断线的旧连接（刷新/网络半开），旧连接后续命令返回 `PLAYER_NOT_FOUND`。非自愿断线保留座位与令牌并启动重连窗口（`RECONNECT_WINDOW_MS`，FR-15 默认 300000 ms）：大厅/结算过期释放座位并转交房主；`playing` 阶段超窗口后仍保留离线座位与令牌（房间存活期间可凭令牌随时重连，不转人机/不代打）；对局结束进入 `settled`/`lobby` 时对已离线且无计时器的玩家重新给予完整重连窗口；无任何在线真人的清理计时（`ROOM_CLEANUP_MS`，FR-15 默认 300000 ms）到期销毁房间并广播 `roomClosed { reason:"abandoned" }`（如仍有连接）。房主主动解散走 `dissolveRoom` 并广播 `roomClosed { reason:"host_dissolved" }`；大厅超时自动解散广播 `roomClosed { reason:"lobby_timeout" }`；适配层延迟安全断开并销毁房间、释放房间码。详细语义见 ADR-0010、ADR-0012 与 FR-08/FR-14 规格。
- **公开 Schema 状态**：`{ code, status, hostSeat, seats: [4], round, nextDealerSeat, ruleMinFan, ruleAllowRobbingKong, turnDeadlineAt, turnTimeoutMs, handHistoryJson, revision }`；`seats` 项字段仅 `kind`（`empty`/`human`/`bot`）、`name`、`connected`、`difficulty`，不含 `playerId`/`botId`/`accountId`/`game`，也不含任何令牌；`ruleMinFan`/`ruleAllowRobbingKong` 为公开规则配置（FR-13），`allowMultipleWinners` 恒 false；`turnDeadlineAt`（FR-15，服务端毫秒时间戳，`0` 表示当前无真人出牌回合倒计时）与 `turnTimeoutMs`（FR-15，默认 `20000`）为公开倒计时信息，仅含时间不含隐藏牌局信息；`handHistoryJson`（FR-14，默认 `'[]'`）为最近最多 100 局公开牌局摘要 `OnlineHandRecord[]` 的 JSON，只含公开结算/番种/分数/展示昵称/人机难度，无隐藏手牌/牌墙/种子/动作日志/账号信息。`revision` 在每次成功状态变更（加入/离开/命令/规则变更/人机动作/超时自动过/断线重连/结算写历史）后递增。
- **私有 PlayerView**：Schema 含固定 4 个私有视图槽位（`privateViews`），每个槽位的 `seat`、`json` 与 `reconnectToken` 字段标记 `.view()`；服务端用每客户端 `StateView` 仅把该连接自己的槽位加入视图，`json = JSON.stringify(getPlayerView(room.game, seat))`（大厅为 `"null"`），`reconnectToken` 只在该连接槽位写入当前令牌（离线/未绑定槽位为空串）。客户端只看到自己槽位的字段，其余槽位为 `{}`；公开状态与私有视图在同一状态 patch 到达。任何客户端/消息/日志都不得下发完整 `GameState`、其他手牌、牌墙顺序、种子、`rngState` 或他人令牌。
- **命令消息（request/response）**：客户端 `room.request("command", { requestId, command })`，服务端返回 `{ requestId, ok: true, revision }` 或 `{ requestId, ok: false, error: { code, message } }`（总是 echoed `requestId`）。命令集合：`selectSeat { seat }`、`renameHuman { name }`、`fillBot { seat, difficulty }`、`clearBot { seat }`、`setBotDifficulty { seat, difficulty }`、`setRuleConfig { ruleConfig: { minFan: 0|4|8, allowRobbingKong: boolean } }`（FR-13，房主仅大厅）、`startGame {}`、`transferHost { seat }`、`returnToLobby {}`、`leaveRoom {}`、`dissolveRoom {}`（房主解散，非房主 `NOT_HOST`）、`submitGameAction { action }`（action 为线格式的 `discard`/`selfHu`/`selfGang`/`claim`）。服务端按 `client.sessionId → playerId → seat` 解析身份，忽略请求体伪造的 `seat`/`playerId`；`requestId` 非空字符串（≤128）且同一连接最近 128 个内不可重复（重复返回 `DUPLICATE_REQUEST`）；结构非法返回 `INVALID_REQUEST`；其余由 `packages/room` + `packages/core` 校验并返回既有错误码/中文消息。客户端收到成功 ack 后等待快照 `revision >= ack.revision` 再视为完成。
- **事件消息**：服务端 `broadcast("event", event)` 仅发送公开事件：`{ type: "claimTimeout", seat }`（响应窗口超时自动过，仅座位号）与 `{ type: "roomClosed", reason: "host_dissolved" | "abandoned" | "lobby_timeout" }`（房主解散/无真人清理/大厅 10 分钟未开局自动解散，不含隐藏信息）。UI 不依赖事件流做业务判定，全部状态从公开 Schema + 私有 `PlayerView` 派生；`roomClosed` 用于立即切换关闭屏与清理本地重连记录（`lobby_timeout` 关闭屏文案“房间已自动解散 / 房间 10 分钟内未开始对局，已自动解散。”）。
- **响应超时**：在线响应窗口默认 **15 s**（`RESPONSE_TIMEOUT_MS` 可配置），牌局进入 `claim` 且存在未响应合格真人（**包含离线真人**）时计时；超时后服务端通过 `packages/room.autoPassClaim` 对所有未响应合格座位自动 `pass`（经 `@mahjong/core` 校验）并广播 `claimTimeout`，已响应/已自动过座位不覆盖；离开 `claim` 阶段清除计时器。离线玩家在窗口内重连成功后获得完整的新响应窗口，不再按旧截止时间被自动过。
- **出牌回合倒计时（FR-15）**：在线真人 `discard` 阶段默认 **20 s**（`TURN_TIMEOUT_MS` 可配置，服务端配置 `turnTimeoutMs` 可覆盖），到期服务端调用 `packages/room.autoDiscard` 自动打出一张牌：优先打出当前摸到的牌（`drawnTiles[seat]`），无摸牌（吃/碰后）时打出最后一张合法手牌；不自动胡/杠，离线真人同样适用；同一回合不重置、每回合/重连后重新计时，离开出牌阶段/结算/大厅/销毁清除；公开 `turnDeadlineAt`/`turnTimeoutMs`，客户端仅渲染倒计时（`turn-timer`/`seat-timer-*`），本地单机不启用。
- **服务端人机**：FR-07/FR-08 在 `OnlineRoomController` 内直接复用 `@mahjong/ai`（`handleBotRequest`，异常/非法响应回退 `fallbackAction`）串行执行人机座位动作（`submitGameAction({ kind: 'bot', seat }, action)`），使 2 真人 + 2 人机 / 3 真人 + 1 人机可完成整局；种子由服务端生成/确定性派生且不下发客户端；FR-08 不允许 AI 接管掉线真人或替其行动；FR-13 起 `BotRequest.minFan` 取当前房间 `ruleConfig.minFan`。
- **房主与离开**：房主权限、手动 `transferHost`、`returnToLobby`、座位/人机规则全部委托 `@mahjong/room`；非房主/非法操作返回 `NOT_HOST`/`INVALID_STATE` 等。显式 `leaveRoom` 走 `room.leaveRoom` 永久释放/标记离线并清除重连令牌（大厅/结算释放座位并转交房主，最后真人离开则 `closed` 并销毁；进行中保留座位并标记 `connected=false`、按规则转交房主）；非自愿断线见上条重连语义，房间 `autoDispose=false`，由窗口/清理/解散逻辑显式销毁并释放房间码。原房主重连不自动拿回房主。
- **客户端（`apps/web/src/online`）**：`OnlineRoomSession` 从公开状态解析 `ruleConfig`（`ruleMinFan`/`ruleAllowRobbingKong`）并通过 `setRuleConfig(ruleConfig)` 发送规则命令；FR-14 起同时解析公开 `handHistoryJson` 为 `handHistory`（`parseHandHistoryJson` 严格校验，损坏时安全降级 `[]`），并映射 `roomClosed.reason` 含 `lobby_timeout`；从私有视图读取并轮换保存令牌到 `localStorage` 键 `mahjong.online.resume`（FR-15；读取兼容并迁移旧 `sessionStorage`；`{ roomCode, reconnectToken }`，不进入快照/DOM/日志；存储异常安全降级）；禁用 SDK 自动重连；页面内非自愿断线进入 `connectionState='reconnecting'` 覆盖层并按 0.5s→1s→2s→4s 退避（总时长约 300 s）以新连接调用 `joinById(code, { reconnectToken, protocolVersion })`，恢复后保存轮换令牌；解析公开 `turnDeadlineAt`/`turnTimeoutMs` 为 `OnlineRoomSnapshot.turnTimer`/`RoomViewSnapshot.turnTimer`；服务端过期/本地超时转 `expired`，收到 `roomClosed`/状态 `closed` 转 `closed` 并清除本地记录；页面刷新 `?room=CODE` 且本地记录匹配时由 `OnlineFlow` 自动恢复（StrictMode 安全），失败/过期回到联机入口预填房间码并提示；`dissolveRoom` 发送命令并处理关闭；`OnlineRoomView` 提供重连覆盖层/过期屏/关闭屏/返回入口，`LobbyView`/`TableView`/结算对房主提供“解散房间”+页面内二次确认；FR-14 在房间大厅/牌桌提供“牌局历史”入口与 `RoomHistoryDialog`；FR-15 牌桌移除顶部整栏，右上悬浮 `table-menu-button` 打开 `table-menu`（含 `room-history-button`/`rules-button`/`sound-toggle`/`dissolve-room`/`table-leave-room`/`table-menu-close`），`RoomHistoryDialog` 仍由父级 `OnlineRoomView` 管理，`TableView` 通过菜单按钮触发。
- **Colyseus 生命周期**：`onAuth` 校验客户端协议版本与加入/重连条件，`onJoin` 分配私有槽位并 `joinRoom`/`reconnect` 原子入座/绑定，`onDrop` 释放槽位并调用 `controller.disconnect`（保留座位/令牌），随后的 `onLeave` 用 `droppedSessions` 跳过重复处理；consented `onLeave` 调用控制器 `leave` 永久离开；`onDisposeRequested` 延迟安全 `disconnect()` 房间；`onDispose` 清理控制器定时器/玩家记录并释放 presence 房间码。定时器使用房间 `clock`，不创建模块级全局定时器；不使用 Colyseus `allowReconnection`/`onReconnect`。

## 6. HTTP 与健康检查

| 方法与路径 | 用途 | 响应 |
|---|---|---|
| `GET /health` | 进程存活与版本检查 | `{ "status": "ok", "version": "0.1.0" }` |
| `/api/auth/register`、`/api/auth/login`、`/api/auth/logout`、`/api/auth/me`、`/api/auth/password`、`/api/auth/delete` | FR-14 账号注册/登录/登出/本人信息/改密/删除（JSON、Cookie 会话、来源与 Content-Type 校验、限流；详见 3.8.2） | JSON（错误统一 `{ error: { code, message } }`）或 204 |
| `/api/records`、`/api/records/:id` | FR-14 本人云端牌局战绩列表（游标分页+汇总）/详情/清空 | JSON 或 204；未登录 401、跨账号 404 |
| `GET /tiles/*.png` | 42 张本地牌面静态资源（`apps/web/public/tiles` 构建复制） | `image/png` |
| `GET /manifest.webmanifest`、`/sw.js`、`/icons/icon-*.png` | FR-12 PWA 清单、生产 Service Worker 与原创图标（同源静态资源；SW 仅生产构建注册） | 对应静态类型 |
| `GET /`、`/?room=CODE` 等无扩展名页面路由 | 当 `apps/web/dist` 存在时由 server 同源托管 Web（SPA fallback 到 `index.html`） | `text/html` |

房间创建/加入/同步由 Colyseus 房间协议承载（HTTP matchmaking `/matchmake/...` + WebSocket）；服务端按 `WEB_ORIGIN` 设置 CORS（默认开发 `http://127.0.0.1:5173,http://localhost:5173`；显式来源支持凭证 Cookie，`*` 不支持凭证）。`/health`、`/matchmake`、`/api` 与带扩展名静态路径不被 SPA fallback 拦截。开发期 Web 默认连接 `http://127.0.0.1:2567`（可用 `VITE_SERVER_URL` 覆盖），生产默认同源 `window.location.origin`。PWA 资源（`manifest.webmanifest`、`sw.js`、`icons/*`）必须与 Web 同源、部署在根路径；Service Worker 要求 HTTPS 或 localhost/127.0.0.1 安全上下文，断网离线能力仅覆盖缓存过的应用壳与本地单机。FR-14/FR-15/FR-16 环境变量/部署说明见 `.env.example` 与 `docs/OPERATIONS.md`（FR-15 默认 `TURN_TIMEOUT_MS=20000`、`RECONNECT_WINDOW_MS=300000`、`ROOM_CLEANUP_MS=300000`；FR-16 默认 `BOT_DELAY_MIN_MS=1000`、`BOT_DELAY_MAX_MS=10000`，Web 构建期 `VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS` 可选）。
