# 功能规格：基础人机 AI（FR-05）

> 状态：开发中（用户已确认 2026-12-16）　·　关联 PRD：FR-05　·　分支：feature/basic-ai
> 归属阶段：P1（MVP）　·　依赖：FR-01/FR-02（纯手牌分析、合法动作、PlayerView）　·　下游：FR-04（本地房间）、FR-06（牌桌 UI）、FR-07/08（在线房间/服务器人机）

## 1. 背景与目标

在 `packages/ai` 实现 P1 的基础人机策略：`easy` / `normal` 两档，只读取该座位的 `PlayerView` 与合法动作列表，在离线本地房间与在线服务器都能运行，满足确定性、合法性与性能要求（普通/简单单次决策 P95 ≤ 300 ms）。

本 FR 不实现困难 AI（番型价值、读牌、浅层模拟/搜索，属于 P2 FR-10）、机器学习/ONNX 模型、网络/Worker 线程管理（FR-04/06/08 的运行时负责真正创建 Worker 并做硬超时终止）、房间/规则/UI 本身。AI 只输出一个**当前合法动作**；规则合法性仍由 core 的 `getLegalActions` 真源决定。

> 后续进展：FR-10 困难档已实现（`packages/ai/src/hard.ts`，`Difficulty` 扩展为 `easy | normal | hard`，番型价值/公开读牌防守/deadlineMs 确定性有界模拟，详见 [`hard-ai.md`](hard-ai.md)）；本规格中“两档/不含困难档”保留为 FR-05 交付时边界，easy/normal 策略保持不变。

## 2. 需求（要什么）

### 2.1 输入、输出与边界

```ts
type Difficulty = "easy" | "normal";

interface BotRng {
  nextInt(maxExclusive: number): number; // [0, maxExclusive)，确定性序列
}

interface BotContext {
  difficulty: Difficulty;
  rng: BotRng;
  deadlineMs: number; // 建议预算（P95 ≤ 300ms）；硬超时由外层 Worker/服务器控制
}

interface MahjongBot {
  chooseAction(
    view: PlayerView,
    legalActions: readonly Action[],
    ctx: BotContext,
  ): Action;
}

function chooseAction(view: PlayerView, legalActions: readonly Action[], ctx: BotContext): Action;
function createBot(difficulty: Difficulty): MahjongBot;
function createSeededRng(seed: number): BotRng;
function fallbackAction(legalActions: readonly Action[]): Action;
```

- **唯一输入**：`PlayerView`（自己的手牌/摸牌/副露/公开弃牌/四家公开花牌区 `flowers`/四家副露与分数/牌墙剩余/当前阶段/`settlement` 等）与 `legalActions`；**不得接收或读取 `GameState`**（不能看到其他家手牌、牌墙顺序、暗杠牌种、种子/RNG 状态、`pendingClaims.responses` 等）。P1 AI 不按花牌价值调整策略（花牌不入打牌区；合法胡动作已由 core 按含花牌分计算），仅需兼容 `PlayerView.flowers` 字段。
- **唯一输出**：`legalActions` 中的某一个动作；若 `legalActions` 不包含返回值则为实现缺陷。输入为空/异常时由外层兜底（见 §2.6）。
- **纯函数/可序列化**：`chooseAction` 不修改 `view`/`legalActions`；策略内不访问全局状态、DOM、Node API、时钟或 `Math.random()`；随机性只来自 `ctx.rng`。同一 `PlayerView` + 同一 `legalActions` + 同一难度 + 同一 RNG 初始状态 → 同一动作（确定性）。
- 允许使用 `@mahjong/core` 导出的**纯手牌分析函数**（`calculateShanten`、`findWinningTiles`、`getWinPatterns` 等）对**自己的手牌与公开信息**做计算；不得调用需要完整 `GameState` 的引擎接口。

### 2.2 通用动作规则

- `legalActions` 含 `selfHu` → **总是选 `selfHu`**（两档难度都立即和牌）。
- `legalActions` 含 `claim { kind: "hu" }` → **总是选胡**（含抢杠和；两档难度都立即和牌）。
- 其他情况按难度策略在合法动作中选择；返回前必须校验结果确实在 `legalActions` 中（按动作语义相等），失败则走兜底。
- 一次决策只考虑当前 `view` 与给出的 `legalActions`，不预测未来抽牌顺序，不依赖隐藏信息。

### 2.3 `easy` 难度（新手友好）

- 总是执行可用的 `selfHu` / `claim.hu`。
- 其余情况：以固定概率权重随机选择合法动作，并保留“偶尔出错”的效果：
  - 出牌阶段：在有多个 `discard` 候选时，以一定概率随机打出一张（不保证最优牌效），否则用基础向听规则选牌；有自摸胡仍必胡。
  - 响应阶段（吃/碰/杠/过）：以较高概率选择 `pass`，少数情况随机选择一个合法吃/碰/杠响应（不追求牌效/番型）。
  - 暗杠/补杠：以低概率随机尝试，否则优先出牌。
- 具体概率权重由实现常量表固定（例如：60% 基础向听选牌、40% 随机合法出牌；响应阶段 70% 过、30% 随机非过合法响应），并通过固定种子测试验证行为分布，不在运行时读时钟。
- 简单档仍需：不产生非法动作、能胡就胡、不卡死、耗时低于预算。

### 2.4 `normal` 难度（牌效 + 简单防守）

`normal` 使用确定性启发式（RNG 只用于完全等价候选的 tie-break），所有判断只基于自己的手牌、副露、公开弃牌/副露与牌墙剩余数：

#### A. 出牌选择

对每个不同的合法 `discard { tile }` 候选做**自身手牌模拟**：把自己的手牌（含 `drawnTile`，若存在）移除该牌，得到 13 - 3*副露数 张手牌，然后按以下优先级排序：

1. **向听数最小**：用 `calculateShanten(remainingHand, meldCount)` 计算（标准型/七对/十三幺）；向后听数越低越优。
2. **有效进张数最大**（仅对向听数最小的候选计算）：对每种仍可能摸到的牌（34 种，扣除自己手牌/副露与公开弃牌/亮明副露中已见张数），判断加入后向听数是否下降（或形成和牌），累加剩余枚数作为 `ukeire`；越大越优。
3. **简单防守**（当向听数 ≥ 2 或 ukeire 接近时作为次级排序）：优先打“已出现在对手弃牌中/已见张数多/字牌与幺九”的牌，降低放炮概率；具体评分实现为确定性函数，输入仅公开信息。
4. 仍完全等价时用 `ctx.rng` 做确定性 tie-break（保证同种子可复现）。

- 手牌含摸牌时按“先打出一张再评估”的方式比较；吃/碰后的 14-3m 手牌同样按此规则选择要打出的牌。

#### B. 吃/碰/明杠/暗杠/补杠决策

- 响应阶段（`claim.chi` / `claim.peng` / `claim.gang` / `claim.pass`）：
  - 先比较 **pass 后的当前向听数** 与 **执行该响应并打出最优一张后的向听数**（沿 A 的规则计算）；执行响应后向听数更低 → 选择收益最高的响应；向听数变差 → `pass`。
  - 向听数相同：仅在响应能显著提高有效进张/形成明显牌型收益时才考虑吃/碰（例如手中已有成对/成刻倾向），否则 `pass`；`chi` 优先级低于 `peng`/`gang` 的同级比较按实现固定顺序，最终仍以模拟后的向听/进张为准。
  - `claim.gang`（明杠）额外要求牌墙剩余 > 0（合法性已由 core 保证），并且模拟后不提高向听数/不损失关键进张；补杠/暗杠按同样“不使向听数变差、保留进张”原则，结合当前是否已听牌决定（听牌后不主动破坏听牌）。
- 自己的出牌阶段（`selfGang.concealed` / `selfGang.added` 与 `discard` 并列）：
  - 暗杠/补杠会消耗牌墙补牌并可能改变听牌；`normal` 只在模拟后向听数不升高且有效进张不减少时选择杠；否则按 A 出牌。
  - 不做番型/打点最优搜索（P2 困难档）。

#### C. 性能与缓存

- 单次 `normal` 决策（最多 14 个出牌候选 × 34 种进张评估）必须控制在 P95 ≤ 300 ms；实现可使用按手牌签名缓存向听/进张结果、只对向听最小候选计算 ukeire、剪枝等价牌等优化。
- 实现必须保持有界计算；单次决策内部计算异常时按 §2.6 回退 `fallbackAction(legalActions)`；外层运行器在 `deadlineMs` 硬超时后同样调用 `fallbackAction`，不得返回非法动作（错误处理见 §2.6）。

### 2.5 Worker / 服务器运行适配（协议纯函数）

`packages/ai` 不直接创建线程/DOM，但提供纯消息适配器，供 FR-04/06 的 Web Worker 与 FR-07/08 的服务器调用：

```ts
interface BotRequest {
  requestId: string;
  view: PlayerView;
  legalActions: Action[];
  difficulty: Difficulty;
  seed: number;      // 每次决策的确定性种子（外层生成/记录，AI 不读系统随机）
  deadlineMs: number;
}

type BotResponse =
  | { requestId: string; action: Action }
  | { requestId: string; error: string; action?: undefined };

function handleBotRequest(request: BotRequest): BotResponse;
```

- `handleBotRequest` 用 `createSeededRng(request.seed)` 与同一套策略计算，返回的 `action` 必须属于 `request.legalActions`；`request.legalActions` 为空或内部异常时返回 `error`（不静默兜底），由外层使用 `fallbackAction` 或结束牌局（正常牌局不会为空）。
- FR-04/06 的 Web Worker 封装：`postMessage(BotRequest)` → `onmessage(BotResponse)`；主线程设置硬超时，超时或错误时调用 `fallbackAction(legalActions)` 并继续牌局，不阻塞 UI。
- 在线服务器（FR-07/08）可直接调用 `chooseAction`/`handleBotRequest`（无需 Worker）。

### 2.6 兜底、错误与确定性

- `fallbackAction(legalActions)` 的确定性优先级：有 `claim.pass` 选 pass；否则有 `discard` 选第一张 discard；否则选 `legalActions[0]`；空数组抛 `RangeError`（由调用方处理）。
- `chooseAction` 内部任何计算异常时返回 `fallbackAction(legalActions)`；空 `legalActions` 抛出 `RangeError` 由调用方处理；外层硬超时同样调用 `fallbackAction`；不得把异常/非法动作抛给牌局主循环（`handleBotRequest` 则返回 `error`）。
- 不访问 `Math.random()`、`Date.now()`、`performance.now()`、DOM、Node、全局可变状态；`seed` 由外层注入/记录，保证同一牌局重放时 AI 动作可复现。
- `easy` 档随机选择也只使用 `ctx.rng`；`normal` 的 tie-break 使用 `ctx.rng`。

### 2.7 不在本 FR 范围

- 困难档 AI（番型价值、对手读牌、浅层模拟/蒙特卡洛/深度搜索、牌效率以外的进攻/防守模型，FR-10/P2）。
- ML/ONNX/外部模型或在线 API。
- 实际 Web Worker 创建/终止/主线程超时 UI 管理（FR-04/06）。
- 房间/规则/结算/联机协议实现。
- 全不靠/七星不靠/组合龙的向听规划（`core.calculateShanten` 只覆盖标准型/七对/十三幺；若 `legalActions` 出现这些牌型的合法胡动作，AI 仍按 §2.2 立即胡）。

## 3. 设计（怎么做）

- 位置：`packages/ai/src/`，依赖 `@mahjong/core` 的纯函数与类型；不依赖 `@mahjong/room`、React、Node、Colyseus。
- 文件建议：
  - `types.ts`：`Difficulty`、`BotRng`、`BotContext`、`MahjongBot`、`BotRequest`/`BotResponse`；
  - `rng.ts`：`createSeededRng(seed)`（基于 core 的纯 RNG 或独立 Mulberry32 实现，状态仅在本对象内；每次决策可用新 seed）；
  - `fallback.ts`：`fallbackAction`；
  - `evaluate.ts`：纯手牌模拟/向听/进张/简单防守评分（输入仅为手牌、副露、公开弃牌与副露、牌墙剩余数）；
  - `easy.ts` / `normal.ts`：两档策略；
  - `worker.ts`：`handleBotRequest`；
  - `index.ts`：导出 `chooseAction`、`createBot`、`createSeededRng`、`fallbackAction`、`handleBotRequest` 与类型。
- `chooseAction` 流程：
  1. 校验/检查 `legalActions`；有 `selfHu`/`claim.hu` 立即返回；
  2. 若 `legalActions` 仅 1 个动作，直接返回；
  3. 按 `ctx.difficulty` 调用 easy/normal；
  4. 校验返回值属于 `legalActions`（语义相等，含吃牌两张牌的集合比较），否则回退 `fallbackAction`。
- 手牌模拟工具（仅使用公开/自己的数据）：
  - 将 `view.hand`、`view.drawnTile`、`view.melds[view.seat]` 组合成自身手牌状态；对候选动作模拟移除/加入牌，调用 core 纯函数 `calculateShanten`；进张估算使用 core 新增纯函数 `calculateShantenForHand`（支持 14 张形态；`calculateShanten` 保持严格 13 张口径）在 34 种牌上测试，并扣除自己与公开可见张数。
  - 公开可见张数：`view.discards` + 四家可见副露 + 自己手牌/摸牌；他人暗杠在个人视图中 `tiles=null` 不计入，明杠/补杠牌种对所有座位公开并计入（实现时同时修正了 `getPlayerView` 误隐藏明杠/补杠牌种的问题）。
- 性能：只对最小向听候选算 ukeire、对相同牌的重复候选去重、避免 JSON 深拷贝整个 `view`；构造基准实测 normal P95≈21ms、easy P95≈0.8ms（预算 300ms），未引入额外缓存。

## 4. 任务拆分

- [x] 定义 AI 类型/接口、`BotRng`、`createSeededRng`、`fallbackAction` 与 `handleBotRequest` 骨架。
- [x] 实现自身手牌模拟工具（出牌/吃/碰/杠后手牌、向听、有效进张、公开牌计数、简单防守评分）。
- [x] 实现 `easy`：必胡、随机出牌/响应权重与合法性校验。
- [x] 实现 `normal` 出牌：最小向听 → 最大有效进张 → 简单防守 → RNG tie-break。
- [x] 实现 `normal` 响应/杠决策：吃/碰/明杠/暗杠/补杠的自身手牌模拟比较与 pass 规则。
- [x] 实现 `chooseAction` 分发、结果合法性校验与异常兜底；实现 Worker 纯消息适配器。
- [x] 编写测试：立即胡、合法动作模糊测试、向听/进张/防守/响应场景、easy 分布与确定性、Worker 请求响应、性能基准。
- [x] 文档同步：PRD FR-05 状态、`docs/API.md`、`docs/ARCHITECTURE.md`、`CHANGELOG.md`、`README.md`、项目技能/范围规则（如需要）。
- [x] 实现完成后跑全量验证门并提交用户验收（已通过 `pnpm check` + `pnpm test:e2e` 自动化验证，等待用户验收）。

## 5. 验收标准

1. **合法性与必胡**：在随机/构造的合法动作集合上，AI 返回的动作恒属于 `legalActions`（含 chi 两张牌顺序无关比较）；`selfHu` / `claim.hu` 存在时两档必选胡；空/单动作/异常路径走 `fallbackAction` 且不抛给调用方。
2. **信息隔离与依赖边界**：`packages/ai` 只 import `@mahjong/core` 的纯函数/类型，不读取 `GameState`、牌墙顺序、其他家手牌或暗杠牌种；无 `Math.random`/`Date.now`/DOM/Node/`@mahjong/room` 导入（静态检查 + 测试）；输入 `view`/`legalActions` 不被修改。
3. **normal 出牌质量**：构造牌例中，明显应打孤张/保搭子时选择最小向听牌；同向听时选择有效进张更多的牌；已听牌时不打出破坏听牌的非必要牌（有胡必胡）；简单防守在同等向听/进张下优先已见安全牌（测试用例固定期望）。
4. **normal 响应/杠质量**：吃/碰后模拟向听降低时选择响应，向听变差或无明显收益时 pass；明杠/暗杠/补杠遵守“不使向听变差/不丢关键进张、听牌后不破坏听牌”规则；抢杠和/胡优先。
5. **easy 行为**：必胡；非胡场景会按固定权重产生次优/随机选择（固定种子下可复现），不产生非法动作；与 normal 在构造场景上可观察到合理差异。
6. **确定性**：同一 `PlayerView` + `legalActions` + 难度 + RNG 初始 seed 重复调用结果一致；`handleBotRequest` 同 request 重放一致；不同 seed 在等价候选/tie-break 下可产生不同但不非法的结果。
7. **Worker 适配**：`handleBotRequest` 返回带 `requestId` 的合法动作；空 `legalActions` 返回 `error`；请求/响应仅包含 `PlayerView`/动作/难度/seed/deadline，不包含 `GameState`。
8. **性能与稳定性**：普通/简单 AI 在构造的决策基准上单次决策 P95 ≤ 300 ms（本机基准记录）；无超时/异常泄漏；模拟对局（与 core 组合）中 AI 动作不导致非法状态。
9. **质量门**：`pnpm check` 全绿、`pnpm test:e2e` smoke 保持通过；无 P2/P3 占位（无 `hard` 策略、无 ONNX/ML/外部 API、无房间/网络/Worker 线程管理代码）；文档同步。

## 6. 风险 / 待定（请在审核时提出修改）

1. **策略强度边界**：P1 `normal` 只做向听 + 有效进张 + 简单防守 + 基本吃碰杠判断，不做番型/打点最优搜索或对手建模；困难档留给 FR-10。是否接受？
2. **特殊牌形**：`calculateShanten` 只覆盖标准型/七对/十三幺；全不靠/七星不靠/组合龙的向听规划不在 P1 AI 中支持（但合法胡动作出现时必胡）。是否接受？
3. **Easy 随机权重**：采用固定权重（基础向听 vs 随机出牌；响应以过为主、少数随机响应）；具体数值在实现常量中固定并用种子测试，不读时钟。是否接受？
4. **明杠/补杠/暗杠**：以模拟后的向听/进张是否受损作为判断，不计算杠分/番型收益（P2）；是否接受？
5. **运行边界**：FR-05 只提供纯策略与消息适配器；真正 Web Worker 创建/硬超时终止在主线程（FR-04/06）完成，在线服务器直接调用纯函数。是否接受？
