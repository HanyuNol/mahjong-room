# 功能规格：房间与座位状态机（FR-03）

> 状态：开发中（用户已确认 2026-12-16）　·　关联 PRD：FR-03　·　分支：feature/room-seat-model
> 归属阶段：P1（MVP）　·　依赖：FR-01/FR-02　·　下游：FR-04（本地房间）、FR-06（大厅/牌桌 UI）、FR-07（在线房间）、FR-08（断线重连）

## 1. 背景与目标

在 `packages/room` 实现纯 TypeScript 的**房间/座位领域状态机**：4 个逻辑座位，每个座位可以是空座、真人或人机；房主可以补/删人机、设置难度并开始游戏；真人可加入、选座/换座；开局后座位锁定；牌局结束进入结算，再由房主回到大厅，带着轮庄后的下一庄继续下一局。

本 FR 不实现网络传输、Colyseus Schema、房间码生成/碰撞、令牌、计时器、UI、AI 策略与本地存档（分别属于 FR-04/05/06/07/08）。`packages/room` 不依赖 DOM、React、Node 或 Colyseus；所有状态迁移是同步、纯函数、可序列化、可测试的，供本地房间与在线服务器共用。

## 2. 需求（要什么）

### 2.1 座位与占用状态

- 固定 4 个逻辑座位 `SeatIndex = 0 | 1 | 2 | 3`（逆时针顺序）；**不设 `botCount` 等冗余字段**，人机数量由 `seats` 中 `kind === "bot"` 的座位数推导。
- 每个座位三态：
  - `{ kind: "empty" }`
  - `{ kind: "human"; playerId: string; name: string; connected: boolean }`
  - `{ kind: "bot"; botId: string; name: string; difficulty: "easy" | "normal" }`（`hard` 属于 P2，不在 P1 类型中出现）
- `playerId` 为调用方（会话层/测试）分配的稳定非空字符串，同一房间内所有真人唯一；`botId` 建议按座位生成 `bot-${seat}`，同一房间内唯一。
- 昵称规则：`trim()` 后长度 1–16 个 Unicode 码点，不能含控制字符；同一房间内真人昵称不允许重复（大小写敏感、按 trim 后比较）。非法 → `INVALID_NAME`，重复 → `NAME_TAKEN`。
- 房间码：6 位大写字母数字，字符集 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（去除易混的 I/O/0/1）；`createRoom` 接收房间码并校验，非法 → `INVALID_ROOM_CODE`。房间码的生成、唯一性重试与在线匹配由 FR-07 负责。

### 2.2 房间状态与数据模型

```ts
type RoomStatus = "lobby" | "playing" | "settled" | "closed";

interface RoomState {
  code: string;                       // 规范化后的 6 位房间码
  status: RoomStatus;
  hostSeat: SeatIndex | null;         // closed 时为 null；其余状态必须指向真人座位
  seats: [SeatOccupant, SeatOccupant, SeatOccupant, SeatOccupant];
  ruleConfig: RuleConfig;             // P1 固定默认规则（标准国标 144 张含 8 花牌、82 番含花牌、8 番起和、截胡、可抢杠）
  game: GameState | null;             // playing/settled 时非空；lobby/closed 时为 null
  round: number;                      // 已开始过的局数（createRoom=0，每次 startGame +1）
  nextDealerSeat: SeatIndex;          // 下一局庄家；createRoom=0，结算后取 settlement.nextDealerSeat
}
```

状态流转（唯一合法路径）：

```text
createRoom -> lobby
lobby  --startGame--> playing --牌局结束--> settled
settled --returnToLobby--> lobby
lobby / settled --最后一名真人离开--> closed
lobby / settled --尚有真人时房主离开--> lobby / settled（房主转交）
playing 中真人断线：保留座位并 connected=false（需要重连，不自动释放/不自动改人机）
```

- `lobby`：`game === null`，`hostSeat` 指向在线真人（建房/房主转交后 `connected=true`）；可加入、选座/换座、补/删人机、改人机难度、开始游戏、离开。
- `playing`：`game` 为进行中的 `GameState`（`phase !== "ended"`）；座位、人机、房主管理操作全部锁定；只能提交当前牌局动作、处理连接状态（`setHumanConnected`）或离开（离开按断线处理）。
- `settled`：`game.phase === "ended"` 且 `game.settlement !== null`；座位/人机仍锁定（不可换座/补删人机）；房主可 `returnToLobby`；真人可离开（移除座位，房主转交/必要时关闭）。
- `closed`：终态；`hostSeat=null`、`game=null`；任何命令都返回 `ROOM_CLOSED`（查询状态除外）。

### 2.3 房主规则

- 房主是房间内真人之一，`hostSeat` 必须指向 `kind === "human"` 的座位；房主权限包括：`fillBot`、`clearBot`、`setBotDifficulty`、`startGame`、`returnToLobby`、`transferHost`。
- 房主换座：若房主在 `lobby` 换到另一个空座，`hostSeat` 跟随新房主座位更新。
- 房主离开/离线时的转交：
  - `lobby` / `settled`：房主离开 → 从剩余在线真人所占座位中取**座位号最小者**为新房主；若已无真人，房间进入 `closed`。
  - `playing`：房主离开视为断线（保留座位），若存在其他 `connected === true` 的真人，房主转交给其中座位号最小者；若没有其他在线真人，`hostSeat` 保持不变，等待房主重连。
  - 房主转交后，原房主即使随后重连/上线也不会自动拿回房主（避免权限来回跳变）；除 `returnToLobby` 等房主命令外，房主权限不接受“客户端自称房主”，所有命令都由传入的 `playerId` 与当前 `hostSeat` 比对。
- **手动转移房主**：房主可在任意非 `closed` 阶段主动调用 `transferHost` 把房主转给另一名在线真人（详见 §2.4）；手动转移与自动转交都走同一 `hostSeat` 字段并产生 `hostChanged` 事件，新房主可立即使用房主命令，原房主降为普通玩家。

### 2.4 大厅操作

所有命令都从 `state` 返回新状态（不原地修改），失败抛 `RoomRuleError`（带 `code`）。`actor` 均由调用方（本地会话/在线服务端认证后的 session）提供，不信任客户端自报身份。

#### joinRoom(state, { playerId, name, seat })

- 仅 `lobby`；`seat` 必须是空座；`playerId` 不能已占用真人座位（→ `ALREADY_SEATED`）；`name` 通过校验且不与其他真人重名。
- 新真人 `connected: true` 入座；若 `seat` 已被占 → `SEAT_TAKEN`；房间已关闭 → `ROOM_CLOSED`；非 lobby → `INVALID_STATE`。
- 加入者初始不是房主（房主已由 `createRoom` 产生）。

#### selectSeat(state, playerId, seat)

- 仅 `lobby`；`playerId` 必须是房间内现有真人（→ 否则 `PLAYER_NOT_FOUND`）。
- 目标座位必须为空（→ `SEAT_TAKEN`）；目标等于当前座位时作为无操作成功（不产生事件）。
- 换座后原座位变为 `empty`、目标座位为原真人（`connected` 保持 true）；若该玩家是房主，`hostSeat = seat`；`nextDealerSeat` 不变（国标轮庄按座位号推导，换座会影响谁坐该座位，但不会改写已确定的下一庄座位号）。

#### renameHuman(state, playerId, name)

- 仅 `lobby`（`playing`/`settled` → `INVALID_STATE`；`closed` → `ROOM_CLOSED`）；`playerId` 必须是房间内现有真人（→ `PLAYER_NOT_FOUND`）。
- 昵称按 §2.1 规则 `trim()` 后 1–16 个 Unicode 码点且无控制字符（→ `INVALID_NAME`），不能与其他真人重名（忽略自身旧名；→ `NAME_TAKEN`）；规范化后与当前昵称相同作为无操作成功（不产生事件）。
- 成功只更新该真人的 `name`，产生 `playerRenamed { seat, playerId, name }` 事件；不改变座位、房主、人机、`game`、`round`、`nextDealerSeat`；不修改入参。FR-04 本地大厅昵称记忆与 FR-06 改名界面消费该命令（在线大厅后续可复用）。

#### fillBot(state, actorPlayerId, seat, difficulty)

- 仅 `lobby`；`actorPlayerId` 必须是当前房主（→ 否则 `NOT_HOST`）。
- `seat` 必须为空（真人或人机 → `SEAT_TAKEN`）；`difficulty` 必须是 `easy` | `normal`（→ 否则 `ILLEGAL_ACTION`）。
- 生成 `{ kind: "bot", botId: \`bot-${seat}\`, name: \`人机${seat + 1}\`, difficulty }`；重复补/删同一座位可复用同 `botId`。

#### clearBot(state, actorPlayerId, seat)

- 仅 `lobby`；仅房主；目标必须是 `bot`（空座 → `SEAT_EMPTY`，真人 → `ILLEGAL_ACTION`）；变为 `{ kind: "empty" }`。

#### setBotDifficulty(state, actorPlayerId, seat, difficulty)

- 仅 `lobby`；仅房主；目标必须是 `bot`（空座 → `SEAT_EMPTY`，真人 → `ILLEGAL_ACTION`）；`difficulty` 合法（→ 否则 `ILLEGAL_ACTION`）；更新难度；相同难度作为无操作成功。

#### leaveRoom(state, playerId)

- `playerId` 必须是房间内现有真人（→ 否则 `PLAYER_NOT_FOUND`）。
- `lobby` / `settled`：移除该真人的座位（变为 `empty`）；若该玩家是房主，按 §2.3 转交或关闭房间；若移除后无任何真人 → `status = "closed"`（`hostSeat=null`、`game=null`），bots 不单独构成房间。
- `playing`：**不释放座位**，将该真人标记为 `connected=false`，产生 `playerConnectionChanged(connected:false)` 事件（不产生 `playerLeft`）；按 §2.3 处理房主转交；不自动把座位改成人机（重连/超时策略属于 FR-08）。若该玩家已 disconnected，重复离开作为无操作成功。
- `closed`：`ROOM_CLOSED`。

#### setHumanConnected(state, playerId, connected)

- 仅 `playing` / `settled`（`lobby` 中调用返回 `INVALID_STATE`，由 join/leave 管理；FR-08 的断线/重连使用它）；`playerId` 必须是现有真人。
- 更新 `connected`；当 `connected=false` 且该玩家是房主时按 §2.3 转交（有在线真人时）；当 `connected=true` 恢复连接时不会自动抢回房主。
- 该函数只维护领域状态，不管理令牌、超时或房间清理计时器（FR-08）。

#### transferHost(state, actorPlayerId, targetSeat)

- 在 `lobby` / `playing` / `settled` 均可用（`closed` → `ROOM_CLOSED`）；`actorPlayerId` 必须是当前房主（→ 否则 `NOT_HOST`）。
- `targetSeat` 必须是另一个真人在座且 `connected === true`：目标为空座或人机 → `ILLEGAL_ACTION`；目标是离线真人 → `PLAYER_DISCONNECTED`；目标是自己 → 无操作成功（不产生事件）。
- 成功后 `hostSeat = targetSeat`，产生 `hostChanged { fromSeat, toSeat }` 事件；不改变座位占用、`game`、`round`、`nextDealerSeat`。
- 转移可逆：新房主可再调用 `transferHost` 转给原房主或其他在线真人；原房主此后调用房主命令返回 `NOT_HOST`，新房主立即拥有全部房主权限（包括 `returnToLobby`/`startGame`/补删人机）。

#### returnToLobby(state, actorPlayerId)

- 仅 `settled`；仅房主；把 `game` 清空、`status="lobby"`；保留 `seats`、`hostSeat`、`round` 与 `nextDealerSeat`（已由上一局结算确定）。换座/补删人机/改规则只能在回到 lobby 后进行。

#### startGame(state, actorPlayerId, seed)

- 仅 `lobby`；仅房主（→ `NOT_HOST`）。
- 开局条件：4 个座位全部非空（无 `empty`）且至少 1 个真人；不要求真人 ready；任一条件不满足 → `CANNOT_START`。
- `seed` 为调用方注入的有限整数（`Number.isFinite(seed) && Number.isInteger(seed)`；非有限整数 → `ILLEGAL_ACTION`；本地/在线如何生成由 FR-04/07 决定）；`createGame(state.ruleConfig, seed, state.nextDealerSeat)` 创建牌局；**首局 `nextDealerSeat = 0`**，之后由上一局结算 `nextDealerSeat` 决定。
- `round += 1`；`status="playing"`；`game` 为新牌局；产生 `gameStarted` 事件。
- 不修改 `ruleConfig`（P1 无规则切换命令）；不修改占用；不检查“房主必须在座位 0”。

### 2.5 牌局动作与结算流转

#### submitGameAction(state, actor, action)

- `actor` 为 `{ kind: "human"; playerId: string }` 或 `{ kind: "bot"; seat: SeatIndex }`（由本地房间/服务器控制器构造，不接受客户端自报）。
- 仅 `playing`；`actor` 必须对应一个座位：
  - human：座位必须坐着该 `playerId` 的真人且 `connected === true`（否则 `NOT_YOUR_TURN` / `PLAYER_DISCONNECTED`）；
  - bot：该座位必须是人机（否则 `NOT_YOUR_TURN`）。
- 由房间把 actor 解析为 `seat`，调用 `applyAction(state.game, seat, action)`（FR-01/02 的合法性/8 番门槛/结算全部复用）；不复制任何规则逻辑。
- 返回 `{ state, events, gameEvents }`：
  - `gameEvents` 为 core `applyAction` 返回的原始事件（含 `visibleTo` 可见性），由上层（FR-04/07）按座位过滤后下发；
  - 若 core 返回状态 `phase === "ended"`：房间同时进入 `status="settled"`，从 `game.settlement.nextDealerSeat` 更新 `nextDealerSeat`，产生 `handSettled` 事件（携带公开 `settlement` 与 `nextDealerSeat`）；`game` 保留已结束的 `GameState` 供结算展示与回放；此后房间命令只能离开/断线/`returnToLobby`。
- 错误透传：core 的 `GameRuleError.code`（`NOT_YOUR_TURN`/`ILLEGAL_ACTION`/`INVALID_STATE`）以 `RoomRuleError` 同 code 抛出；房间层额外错误见 §2.6。

### 2.6 错误码（`RoomRuleError.code`）

继承/复用 API.md 错误语义，新增或明确：

| 错误码 | 触发场景 |
|---|---|
| `INVALID_ROOM_CODE` | `createRoom` 房间码不符合 6 位规范 |
| `INVALID_NAME` | 昵称为空、超长或含控制字符 |
| `NAME_TAKEN` | 同名真人已在房间内 |
| `ALREADY_SEATED` | `joinRoom` 的 `playerId` 已是房间真人 |
| `PLAYER_NOT_FOUND` | 命令中的 `playerId` 不在房间 |
| `NOT_HOST` | 非房主执行房主命令 |
| `SEAT_TAKEN` | 加入/换座/补人机目标座位非空 |
| `SEAT_EMPTY` | `clearBot`/`setBotDifficulty` 的目标座位为空座 |
| `INVALID_STATE` | 当前房间阶段不允许该命令（如 playing 中换座、非 settled 调 returnToLobby） |
| `CANNOT_START` | 座位未满或没有真人 |
| `ROOM_CLOSED` | 房间已处于 closed |
| `NOT_YOUR_TURN` | actor 与座位不匹配/人机座位 actor 不匹配 |
| `PLAYER_DISCONNECTED` | 该真人 `connected=false` 时提交动作，或 `transferHost` 的目标为离线真人 |
| `ILLEGAL_ACTION` | 非法难度/非法 seed、对真人座位执行 `clearBot`/`setBotDifficulty` 等类型错误，或 core 透传的规则非法动作 |

### 2.7 房间事件

```ts
type RoomEvent =
  | { type: "playerJoined"; seat: SeatIndex; playerId: string; name: string }
  | { type: "playerMoved"; playerId: string; fromSeat: SeatIndex; toSeat: SeatIndex }
  | { type: "playerRenamed"; seat: SeatIndex; playerId: string; name: string }
  | { type: "playerLeft"; seat: SeatIndex; playerId: string }
  | { type: "playerConnectionChanged"; seat: SeatIndex; playerId: string; connected: boolean }
  | { type: "botFilled"; seat: SeatIndex; difficulty: "easy" | "normal" }
  | { type: "botCleared"; seat: SeatIndex }
  | { type: "botDifficultyChanged"; seat: SeatIndex; difficulty: "easy" | "normal" }
  | { type: "hostChanged"; fromSeat: SeatIndex; toSeat: SeatIndex }
  | { type: "gameStarted"; round: number; dealerSeat: SeatIndex }
  | { type: "handSettled"; settlement: SettlementResult; nextDealerSeat: SeatIndex }
  | { type: "returnedToLobby"; nextDealerSeat: SeatIndex }
  | { type: "roomClosed"; reason: "no-humans" };
```

- 房间事件是公开的大厅/房间状态变化；不包含牌局手牌、种子等隐藏信息（`gameStarted` 只带 `round` 与 `dealerSeat`，不带 `seed`）。
- 牌局动作产生的细粒度事件由 `gameEvents` 单独返回，沿用 FR-01/02 的 `visibleTo` 可见性；上层按座位过滤。

### 2.8 接口与导出（`packages/room`）

```ts
function createRoom(input: {
  code: string;
  hostPlayerId: string;
  hostName: string;
  hostSeat?: SeatIndex; // 默认 0
  ruleConfig?: RuleConfig; // P1 默认使用 DEFAULT_RULE_CONFIG，测试可注入配置
}): RoomState;

function joinRoom(state, input: { playerId; name; seat }): RoomActionResult;
function selectSeat(state, playerId, seat): RoomActionResult;
function renameHuman(state, playerId, name): RoomActionResult;
function leaveRoom(state, playerId): RoomActionResult;
function fillBot(state, actorPlayerId, seat, difficulty): RoomActionResult;
function clearBot(state, actorPlayerId, seat): RoomActionResult;
function setBotDifficulty(state, actorPlayerId, seat, difficulty): RoomActionResult;
function setHumanConnected(state, playerId, connected): RoomActionResult;
function transferHost(state, actorPlayerId, targetSeat: SeatIndex): RoomActionResult;
function startGame(state, actorPlayerId, seed): RoomActionResult;
function submitGameAction(state, actor: { kind: "human"; playerId } | { kind: "bot"; seat }, action: Action): RoomActionResult;
function returnToLobby(state, actorPlayerId): RoomActionResult;

function assertValidRoomState(state: RoomState): void;
function isValidRoomCode(code: string): boolean;
function normalizeRoomCode(code: string): string;
```

- `RoomActionResult = { state: RoomState; events: RoomEvent[]; gameEvents?: GameEvent[] }`。
- 所有修改型函数都不修改入参；失败抛 `RoomRuleError(code, message)`。
- `createRoom` 校验房间码、房主昵称、`hostSeat` 范围；将房主放到指定座位（默认 0），其他座位为 `empty`；`round=0`、`nextDealerSeat=0`、`status="lobby"`、`game=null`；非法输入抛出对应错误（返回前可调用 `assertValidRoomState`）。

### 2.9 不在本 FR 范围

- 网络传输、Colyseus Room/Schema、房间码生成/碰撞重试、匹配（FR-07）。
- 重连令牌、断线超时、房间清理计时、托管/人机代打（FR-08；本 FR 只维护 `connected` 与房主转交的纯状态）。
- 大厅/牌桌 UI、动画与输入交互（FR-06）。
- 人机策略/难度实现（FR-05；本 FR 只存难度标签 `easy|normal`）。
- 规则变体/规则切换命令、包三家等（ADR-0009 已纳入标准 144 张含花牌与补花；仅其他规则变体不在 P1）。
- 本地存档、回放（P2）。

## 3. 设计（怎么做）

- 位置：`packages/room/src/`，依赖 `@mahjong/core`（`createGame`、`applyAction`、`SettlementResult`、`RuleConfig` 等）与 TypeScript 标准库；不依赖 DOM/Node/Colyseus/UI。
- 文件建议：
  - `types.ts`：`RoomState`/`SeatOccupant`/`RoomEvent`/`RoomActor`/错误码；
  - `errors.ts`：`RoomRuleError`、`isRoomRuleError`；
  - `codes.ts`：房间码字符集、校验/规范化（不生成随机码）；
  - `names.ts`：昵称校验/重名检查；
  - `room.ts`：`createRoom` 与全部命令 reducer、权限/阶段守卫、房主转交/关闭、结算流转；
  - `invariants.ts`：`assertValidRoomState`；
  - `index.ts`：public API 导出。
- 每个命令统一模式：`cloneRoomState` → 校验阶段/权限/actor/目标座位 → 变更 → 不变量检查（测试中）→ 返回新状态与事件。不要修改入参。
- 与核心的衔接：`submitGameAction` 只做 actor→seat 映射与 `applyAction` 委托；结束判定只看 `next.game.phase === "ended"`，`nextDealerSeat` 直接取 `game.settlement.nextDealerSeat`（不重新实现轮庄）。
- 房主转交 helper：`lowestSeatConnectedHuman(seats, exclude?)`；在离开/断线/换座/关闭路径复用，保证规则一致。
- 测试策略：状态机单测为主；每个合法命令至少一条路径 + 每条非法路径（错误码）；对 `lobby/playing/settled/closed` 的每个命令矩阵化测试；用 `createGame`/伪动作驱动到 `settled` 测试多局轮庄；`assertValidRoomState` 在每一状态断言；不 mock 核心规则逻辑。

## 4. 任务拆分

- [x] 定义 `RoomState`/`SeatOccupant`/`RoomEvent`/`RoomActionResult`、错误码与 `RoomRuleError`。
- [x] 房间码校验/规范化与昵称校验（含重名/控制字符/长度）。
- [x] 实现 `createRoom`、`joinRoom`、`selectSeat`、`leaveRoom` 与房主转交/关闭。
- [x] 实现 `fillBot`、`clearBot`、`setBotDifficulty`（仅房主、仅 lobby、目标座位检查）。
- [x] 实现 `startGame` 开局条件、`createGame` 注入 seed、首局/下一局庄家、`round`。
- [x] 实现 `submitGameAction`（actor→seat、人机/真人校验、core 错误透传、结束转 `settled` 并更新 `nextDealerSeat`）。
- [x] 实现 `returnToLobby`、`setHumanConnected`、`transferHost`（手动转移房主）与连接/房主规则。
- [x] 实现 `assertValidRoomState` 与 `isValidRoomCode`/`normalizeRoomCode`。
- [x] 测试矩阵：所有命令合法/非法路径、状态阶段矩阵、房主自动转交与手动 `transferHost`、四种人数组合开局（1+3/2+2/3+1/4+0）、完整一局到 settled、回大厅并开始第二局轮庄。
- [x] 文档同步：`docs/PRD.md` FR-03 状态、`docs/API.md` 命令/错误码/名字（如 `rematch` → `returnToLobby`）、`docs/ARCHITECTURE.md`、`CHANGELOG.md`、`README.md`、`.claude/rules/*`（如需要）。
- [x] 实现完成并通过自验收（`pnpm check` 102 测试含 room 23 测试；两局轮庄、手动转移、阶段锁定全矩阵覆盖；报告 `.tmp/acceptance-fr03-2026-12-16.md`）；等待用户验收确认。

## 5. 验收标准

1. **座位与占用**：4 个逻辑座位，空/真人/人机三态；人机数量由座位推导（无 `botCount` 字段）；昵称/房间码校验与重复昵称拒绝正确。
2. **大厅选座/换座**：加入空座成功、占用座位 `SEAT_TAKEN`、换到空座成功且原座变空、目标占用 `SEAT_TAKEN`、非 lobby `INVALID_STATE`；房主换座后 `hostSeat` 跟随；重复换到同座为无操作。
3. **人机补删/难度**：仅房主、仅 lobby、仅空座可补人机、仅人机可清空/改难度；非房主 `NOT_HOST`；机器人数量/座位占用与事件正确；`hard` 等非法难度 `ILLEGAL_ACTION`。
4. **开局条件**：4 座全满且至少 1 真人、仅房主、仅 lobby 可 `startGame`；任一条件不满足返回 `CANNOT_START`/`NOT_HOST`/`INVALID_STATE`；`1 真人+3 人机`、`2+2`、`3+1`、`4+0` 四种组合均可开局；首局 `dealerSeat=0`；`round` 递增；非法 `seed` 拒绝。
5. **阶段锁定**：`playing`/`settled` 中 `joinRoom`/`selectSeat`/`fillBot`/`clearBot`/`setBotDifficulty`/`startGame` 全部被拒绝；`settled` 中 `submitGameAction` 被拒绝；`lobby` 中 `submitGameAction`/`returnToLobby` 被拒绝；`closed` 所有修改命令返回 `ROOM_CLOSED`。
6. **牌局动作与结算流转**：`submitGameAction` 正确把 human/bot actor 映射到座位并委托 `applyAction`；真人不能操作人机/他人座位，断线真人动作被 `PLAYER_DISCONNECTED` 拒绝；core 错误码透传；牌局结束自动进入 `settled`、`nextDealerSeat` 与 `game.settlement.nextDealerSeat` 一致、产生 `handSettled` 事件；`gameEvents` 保持 core 的 `visibleTo` 不变。
7. **回大厅与多局轮庄**：仅房主在 `settled` 可 `returnToLobby`，保留座位/房主/`round`/`nextDealerSeat`；回大厅后可换座/补删人机；下一次 `startGame` 的 `dealerSeat` 等于上一局 `nextDealerSeat`（每局轮庄），两局连续测试通过；`game` 在 `playing/settled` 非空、`lobby/closed` 为 null。
8. **离开、断线与房主转交**：`lobby/settled` 离开移除座位；房主离开转给座位号最小的在线真人，无真人则 `closed`（`hostSeat=null`、`game=null`、`roomClosed` 事件）；`playing` 离开/断线保留座位并置 `connected=false`，有其他在线真人时转交房主，无其他真人时保留房主等待重连；原房主重连不自动抢回；重复离开/重复同状态连接变更幂等。**手动转移**：`lobby/playing/settled` 中房主均可 `transferHost` 给任一其他在线真人；目标为空座/人机 `ILLEGAL_ACTION`、离线真人 `PLAYER_DISCONNECTED`、转给自己无操作；成功后 `hostSeat`/权限/事件正确，原房主调用房主命令被 `NOT_HOST` 拒绝，新房主可再次转回；不改变牌局与座位占用。
9. **不变量与质量门**：`assertValidRoomState` 在全部状态转移后通过（host 合法、无重复 id/昵称、座位四人、阶段与 game/settlement 一致、bot 数量推导正确等）；命令输入不被原地修改；`pnpm check` 全绿；`pnpm test:e2e` smoke 仍通过；无网络/UI/AI/令牌/计时器与 P2/P3 占位代码。

## 6. 风险 / 待定（请在审核时确认）

1. **房主转移规则**：自动转交按“剩余在线真人中座位号最小者”；`playing` 中若没有其他在线真人则保留原房主等待重连；原房主重连不自动拿回；另支持房主在 `lobby/playing/settled` 随时 `transferHost` 手动转给任一其他在线真人（可转回）。是否接受？
2. **结算后流程**：`settled` 必须由房主 `returnToLobby` 回到大厅（可换座/改人机），再 `startGame` 开始下一局；不做“立即原座重开”的快捷命令。API.md 中旧的 `rematch` 将改为 `returnToLobby` 语义；是否接受？
3. **首局庄家**：房间首局庄家固定座位 0（不随房主座位变化）；之后按国标轮庄取上一局 `nextDealerSeat`。是否接受？
4. **断线职责边界**：FR-03 只维护 `connected` 与房主转交，不处理重连令牌/超时/房间清理；FR-08 再接入。是否接受？
5. **人机难度范围**：P1 只支持 `easy`/`normal`（`hard` 属 FR-10/P2），类型中不预先加入 `hard`。是否接受？
6. **房间码**：`createRoom` 由调用方提供房间码，FR-03 只校验/规范化，不生成随机码（FR-07 生成并处理碰撞）。是否接受？
