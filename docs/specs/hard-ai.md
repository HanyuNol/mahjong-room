# 功能规格：困难人机 AI（FR-10）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实游玩体感确认　·　关联 PRD：FR-10　·　分支：feature/hard-ai
> 归属阶段：P2　·　依赖：FR-05（easy/normal 人机、`PlayerView` 边界与消息适配）、FR-04/06/07/08（本地/在线难度选择与人机执行）　·　下游：无

## 1. 背景与目标

P1 的 `packages/ai` 只提供 `easy` 与 `normal` 两档：`normal` 已做向听/有效进张/简单防守与基础吃碰杠比较，但不看番型价值、不做对手读牌、也不做浅层模拟。FR-10 新增第三档 **`hard`（困难）**：在保持“只读 `PlayerView`、纯函数、确定性、可回退、可回放”的前提下，加入：

- **番型价值取舍**：在向听/有效进张相近时，偏好更高番潜力/更容易达到 8 番起和的手牌路线（如清一色/混一色、碰碰和、平和、七对、门清、自风/圈风/箭牌刻子等）；听牌时用 `@mahjong/core` 的 `evaluateWin`/`findWinningTiles` 对实际听牌张做番数评估；非听牌时用可解释的牌型潜力特征 + 有界抽样摸牌后的向听/番潜力估计。
- **对手弃牌/副露读牌**：仅基于公开信息（各家弃牌、明副露/暗杠占位、花牌、分数、剩余牌数）估计对手威胁（副露数、弃牌/牌河倾向、绝张/字牌/幺九/筋牌安全性等），在自身离听牌较远或对手威胁高时提高防守权重，避免打出高风险牌。
- **带时间预算的浅层模拟**：按 `ctx.deadlineMs` 派生**确定性、有界的模拟步数/候选数量**（不读取系统时钟，保持纯函数与同种子确定性），对候选出牌/副露后的若干步摸打进行浅层评估；外层 Worker/服务器既有超时与 `fallbackAction` 继续兜底。

`hard` 作为可选难度接入本地单机、在线好友房、服务端人机控制器与存档恢复；不引入机器学习/外部服务/隐藏信息读取。

## 2. 需求（要什么）

### 2.1 难度枚举与全链路接入

- `Difficulty` / `BotDifficulty` 扩展为 `'easy' | 'normal' | 'hard'`（`packages/ai`、`packages/room`、`packages/protocol`、`apps/web`、`apps/server` 与类型守卫/校验统一支持）；未知难度仍被拒绝（错误码/中文消息沿用既有约定）。
- 本地/在线大厅难度选择器新增“困难”选项（`data-testid="difficulty-hard"`，文案“困难”）；补入人机、补满、座位难度切换、回大厅保留难度、`DIFFICULTY_LABELS` 与座位/记录展示均支持 `hard`；既有 `easy`/`normal` UI 行为与测试保持不变。
- 服务端 `OnlineRoomController`/`MahjongRoom` 与协议校验接受 `hard` 难度；本地与在线人机执行均使用同一 `handleBotRequest`/`chooseAction` 路由；本地存档恢复支持含 `hard` 人机的房间（FR-09 `saveVersion: 1` 仍兼容，无需升版本，旧存档继续有效）。
- 清理 P1 阶段“禁止 hard 分支”的断言/测试（`packages/ai/tests/boundary.test.ts`、本地 E2E 中 `difficulty-hard` 不存在断言等），改为验证 `hard` 已实现且仍保持信息边界。

### 2.2 困难 AI 决策需求（`packages/ai` 新增 `hard`）

- **输入/输出边界不变**：只接收 `PlayerView`、`legalActions`、`BotContext`；返回必须是 `legalActions` 中的合法动作（语义相等，吃牌两张顺序无关）；不导入 `@mahjong/core` 之外的本地包、不读时钟/`Math.random()`/DOM/Node、不接触 `GameState`/种子/牌墙顺序/他人暗牌或未公开暗杠牌种。
- **必胜优先**：存在 `selfHu`/`claim.hu` 时始终选择和牌（与 easy/normal 一致）。
- **出牌评估（discard 阶段）**：
  - 复用/扩展现有向听与有效进张评估（`evaluateDiscardCandidates` 等），结合剩余可见张数（扣除自己手牌/摸牌、公开副露、弃牌、花牌/公开信息，不偷看暗牌）评估候选；
  - 对每个候选给出**手牌价值/番潜力**：听牌（向听 0）时枚举听牌张并用 `evaluateWin`（传入自己可见信息构造的 `WinEvaluationInput`，含花牌、门风/圈风、`minFan` 默认 8、`visibleTiles` 仅用本人可见牌）估计实际可和番数/是否达 8 番；非听牌时结合牌型结构特征（同色集中度/清混一色潜力、对子/刻子/碰碰和、顺子/平和/门清、七对潜力、自风/圈风/箭牌对子刻子、花牌数量等）与有界抽样模拟（按 `ctx.rng` 从可见剩余牌中确定性抽取若干张，评估向听/进张与胡牌番潜力）；
  - **对手读牌与防守**：为每个候选牌计算安全性/危险度：对手已打出的牌（现物）最安全；字牌/幺九、已见张数多、对手较少需要的牌较安全；对手副露花色/刻子关联牌、中央牌、对手未打过的花色更危险；根据对手副露数量与弃牌进展估计威胁等级；当自身向听数较差（如 ≥2 向听）或对手威胁高时，防守权重上调，可在向听/进张略差时选择明显更安全的牌；接近听牌且价值高时以进攻/和牌率优先。
  - **番型取舍**：在向听/进张接近的候选中，优先保留/追求更高番潜力路线（例如同色牌集中、保留门清、对的保留、避免破坏高番结构）；不得为了低收益副露拆掉明显高番手牌。
- **响应/副露（claim 阶段）**：
  - 胡优先；对吃/碰/明杠候选，先构造副露后手牌（含副露后的最佳出牌/向听/进张/番潜力/防守变化），与“过”比较后决定；仅当副露不显著降低番潜力/听牌质量且能带来向听或进张收益时副露；对高价值门清/番型路线更倾向过；杠需考虑牌墙剩余与破坏结构风险；无合适响应时 `pass`。
- **自摸杠（selfGang）**：暗杠/补杠同样比较杠后向听/进张/番潜力与防守影响，不盲目开杠；不合法或不利时选择最佳出牌。
- **确定性**：同一 `PlayerView`、同一 `legalActions`、同一 `difficulty='hard'`、同一 seed/`BotContext`（含 `deadlineMs`）重复调用必须得到完全相同的动作；`rng` 只来自调用方传入的 seeded `BotRng`；不得消费额外未声明随机源。
- **时间预算与回退**：
  - 不读取系统时钟；按 `ctx.deadlineMs` 计算确定性的模拟预算（例如候选数/抽样次数/模拟深度上限；在常见 300ms 预算下保持轻量，预算更大时可适度增加采样，但硬上限固定以保证亚秒级响应）；
  - 任何内部异常/非法动作候选由 `chooseAction`/`handleBotRequest` 既有 `fallbackAction` 兜底；决策结果必须通过 `findLegalAction` 校验；超时/Worker/服务器异常继续走既有外包兜底，不卡死。
  - 性能目标：困难档单次决策 P95 ≤ 1000ms（离线基准；默认 300ms `deadlineMs` 场景应显著低于预算），且不得让 1000 局模拟/AI 测试明显超时。

### 2.3 不在本 FR 范围

- 机器学习/ONNX/TensorFlow/外部模型/联网 AI、读取任何隐藏信息（他人手牌、牌墙顺序、未公开暗杠牌种、种子）。
- 番表切换/规则变体（FR-13）、对局回放（FR-11）、PWA/音效/教程（FR-12）、账号/云端/匹配（FR-14）。
- 新增服务器异步人机队列/多线程/推理服务；不改变现有 `BotRequest`/`BotResponse` 可序列化协议（仅难度枚举扩展）。
- 完整的番型路线规划搜索/穷举博弈树/保证胜率提升的强度承诺；不新增 UI 难度说明弹窗/教程（保留现有难度按钮与标签）。

## 3. 设计（怎么做）

- `packages/ai/src/types.ts`：`Difficulty = 'easy' | 'normal' | 'hard'`。
- `packages/ai/src/choose.ts`：`validateDifficulty` 接受 `hard`；分发 `chooseHardAction`；`createBot('hard')` 可用。
- `packages/ai/src/evaluate.ts`：保留既有共享评估（向听/进张/安全/剩余张数），按需补充供 hard 复用的公开辅助（如可见牌统计/安全评分扩展），不破坏 easy/normal 输出（回归测试保证同 seed 不变）。
- `packages/ai/src/hard.ts`（新）：纯函数实现困难策略，建议拆为可单测的内部纯函数（可在测试中直接导入）：
  - `calculateHandValuePotential(view, tiles, melds, meldCount)`：基于可见信息的番潜力/牌型特征估计（听牌时用 `findWinningTiles` + `evaluateWin` 精确评分；非听牌用确定特征 + 有界抽样）；
  - `evaluateOpponentThreat(view, opponentSeat)` / `calculateTileDanger(view, tile, threat)`：公开弃牌/副露读牌与安全度；
  - `chooseHardDiscard` / `chooseHardClaim` / `chooseHardGang` / `chooseHardAction`：结合向听/进张/番潜力/防守/浅层模拟与 seeded tie-break；预算由 `deadlineMs` 派生确定性步数。
  - 内部不读取时钟；如需控制模拟次数使用固定上限与 `deadlineMs` 映射。
- `packages/ai/src/worker.ts`：透传 `hard` 无需改协议结构；`handleBotRequest` 继续处理非法/异常返回 `error`。
- 全链路难度类型/校验：
  - `packages/room/src/types.ts` `BotDifficulty` 增加 `hard`；`room.ts` `requireDifficulty` 接受 `hard`；`invariants.ts` 校验收 `hard`。
  - `packages/protocol/src/index.ts` `BotDifficulty` 增加 `hard`；命令/回执校验保持兼容（`fillBot`/`setBotDifficulty` 由 room 校验难度，错误为 `ILLEGAL_ACTION`/中文消息）。
  - `apps/web/src/ui/viewModel.ts` `DIFFICULTY_LABELS` 增加 `hard: '困难'`；`LobbyView` 难度列表加入 `hard`；`RecordsDialog`/座位展示由标签映射自动显示“困难”；`apps/web/src/local/save.ts` 校验通过更新后的 `assertValidRoomState` 接受 `hard`。
  - `apps/server/src/online/OnlineRoomController.ts`/`MahjongRoom.ts`/Schema 无需新字段，随 room/protocol 类型接受 `hard`；服务端人机 `botRunner`/`handleBotRequest` 自动支持。
- 测试策略：
  - **单元**：`packages/ai/tests/hard.test.ts`：同输入同 seed 确定；必胡优先；听牌番数取舍（构造听牌/多面听：高番/达 8 番的听牌张优于低番/未达 8 番的弃牌或低价值路线）；番潜力路线偏好（如保留清/混一色或门清结构）；对手副露/弃牌威胁下的安全牌偏好（构造相同向听/进张的候选，现物/幺九优于危险中张）；副露决策（高价值门清不轻易吃碰、低收益副露被拒；有效副露接受）；杠决策；各类非法/异常/空动作回退与合法动作校验；用模拟整局验证 hard 只产生合法动作、可完成结算、同种子结果一致。
  - 更新 `packages/ai/tests/boundary.test.ts`：允许 `hard`，仍禁止时钟/隐藏信息/外部依赖/GameState；`performance.test.ts` 增加 `hard` P95 ≤ 1000ms（并记录实际值）。
  - **room/local/server 集成**：room 允许 `fillBot`/`setBotDifficulty` 使用 `hard` 并拒绝未知难度；本地存档含 hard 恢复；控制器/网络集成至少覆盖 `hard` 人机可开局并完成动作/结算（或复用控制器 bot 测试补 hard 用例）；Web `viewModel`/UI 单测更新难度标签，E2E 更新 `difficulty-hard` 可见并可选择（替换 P1 禁止断言）。
  - **回归**：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿；easy/normal 既有确定性/性能/模拟测试保持通过（不改变两档决策结果）。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）；确认后更新 PRD FR-10 状态、范围规则（P2 放开 FR-10，仍禁止未批准 FR-11~14）。
- [x] `packages/ai`：`Difficulty` 扩展 `hard`、`choose.ts` 路由与 `validateDifficulty`、新增 `hard.ts`（番潜力/听牌评估、对手读牌防守、浅层有界模拟、出牌/副露/杠决策、确定性预算）。
- [x] `packages/room`/`packages/protocol` 难度校验与类型支持 `hard`；`apps/web` 难度标签/大厅选择器/E2E 更新；`apps/server` 回归验证（无需新字段）。
- [x] 测试：`hard.test.ts`、边界/性能测试更新、room/protocol/本地存档/控制器/网络/UI/E2E 更新；确保 easy/normal 输出不回归。
- [x] 文档同步：PRD FR-10、API（Difficulty/BotDifficulty `hard`）、ARCHITECTURE（AI 分层与困难策略/信息边界）、README、CHANGELOG、`docs/specs/basic-ai.md` 边界说明、范围/架构规则、本规格勾选；跑质量门并写 `.tmp/acceptance-fr10-2026-12-17.md`，提交用户验收。

## 5. 验收标准

1. **难度全链路**：`hard` 在 ai/room/protocol/web/server 类型与校验全部可用；大厅可选“困难”并补入/切换/保留/存档恢复困难人机；未知难度仍被拒绝；既有 easy/normal 测试与行为不回归。
2. **困难策略能力**：
   - 必胡优先；同一 `PlayerView`/seed/`BotContext` 决策完全确定；
   - 番型价值：听牌时优先更高实际番数/达 8 番的听牌张或路线；非听牌时在向听/进张接近时偏好更高番潜力路线（清/混一色、门清、碰碰和、七对、自风/圈风/箭牌等结构之一由构造用例验证）；副露/杠会权衡番潜力，不轻易拆掉高价值门清/番型；
   - 对手读牌：只使用公开弃牌/副露/花牌等信息，能识别现物与危险牌；自身较远或对手威胁高时表现出安全牌偏好，并给出不同于随机/无脑进攻的构造用例结果；
   - 浅层模拟/预算：依据 `deadlineMs` 做确定性有界采样/候选评估，不读取系统时钟；P95 ≤ 1000ms。
3. **边界与安全**：仍只依赖 `@mahjong/core`；不读时钟/`Math.random()`/DOM/Node/网络；不出现 `GameState`/种子/牌墙顺序/他人暗牌/未公开暗杠；结果始终属于 `legalActions`；异常/超时走 `fallbackAction` 继续牌局。
4. **合法性与稳定性**：固定种子模拟中 hard 能完成整局结算、不产生非法动作、同种子结果一致；服务端 hard 人机可正常开局/行动/结算，不影响 15s 响应超时与接入流程。
5. **质量门与文档**：`pnpm check`（新增 hard 单测/模拟/性能与既有测试全绿）、`pnpm build`、`pnpm test:e2e` 全绿；文档同步；无 FR-11~14 占位。
6. **人工确认（需用户）**：可在本地/在线大厅选择“困难”人机实际游玩一局，体感上比普通档更重视番型/防守，确认无卡顿或非法动作（自动化不等同于体感确认）。

## 6. 风险 / 待定（请在审核时提出修改）

1. **难度接入范围**：新增 `hard`/“困难”到 ai/room/protocol/web/server 全链路与本地存档（`saveVersion: 1` 向后兼容，不升版本）；会更新 P1 禁止 hard 的测试断言。是否接受？
2. **纯函数与时间预算**：`packages/ai` 继续禁止读取系统时钟，以保证同种子确定性与信息边界；`deadlineMs` 通过确定性有界模拟步数映射（300ms 预算下轻量、上限固定），硬超时仍由 Worker/服务器兜底；困难档性能目标 P95 ≤ 1000ms（而非更严格的 300ms）是否接受？
3. **策略深度**：困难档定位为“番型价值启发式 + 公开信息读牌防守 + 有界浅层抽样模拟”，不做穷举博弈树/完整番型路线搜索/机器学习；用构造用例验证各项能力与合法性，不做“必胜/胜率必须高于普通”的硬性承诺。是否接受？
4. **副露/防守取舍**：高价值门清/番型更倾向不副露；对手副露多/自己向听差时提高防守权重；具体权重与阈值在实现中用固定种子模拟与构造用例调优，不提供 UI 难度说明或可调参数。是否接受？
5. **在线同步开销**：服务端人机仍在现有串行调度内同步计算（`BotRequest.deadlineMs = 300`，由确定性预算约束计算量），不新增异步 worker/队列；`hard` 决策需保持轻量避免阻塞房间定时器/心跳。是否接受？
6. **后续顺序**：FR-10 审核通过并实现后，继续按 FR-11 对局回放 → FR-12 PWA/体验 → FR-13 规则变体 → FR-14 账号/云端/匹配逐个起草规格并过审核闸。是否按此推进？

## 7. 实现与自验收记录（2026-12-17）

### 7.1 外部参考调研（只借鉴思路，未复制代码/未新增依赖）

- [ZhijieXiong/ai4mahjiong](https://github.com/ZhijieXiong/ai4mahjiong)（MIT）：国标麻将环境与牌效率智能体/监督学习 CNN 智能体；参考其“向听/有效进张基础 + 决策动作分阶段”思路，本 FR 不引入 ML/训练。
- [ailab-pku/Chinese-Standard-Mahjong](https://github.com/ailab-pku/Chinese-Standard-Mahjong)（Botzone 国标麻将规则/算番器/判题/样例 bot）与 `gb-mahjong-js`：确认 MCR 8 番起和与 82 番口径（项目已通过 `@mahjong/core` `evaluateWin` 复用，不在 AI 内重复算番）。
- [francisling07/mahjong-steps-preview](https://github.com/francisling07/mahjong-steps-preview)：MCR “Target-Route/起胡路线”练习引擎思路（围绕 8 番门槛避免无番死听）；启发本 FR 的听牌 `findWinningTiles + evaluateWin` 实际番数/门槛评估。
- 公开的立直麻将防守概念（现物/筋/壁/危险度表，如 Mortal / mjai-manue-go 等公开资料）：仅借鉴“公开弃牌/副露 + 可见张数 + 威胁权重”的特征组织方式；**MCR 无振听规则**，因此现物与筋牌在 hard 中只作为弱安全信号（不视为绝对安全），不复制其代码。
- 实现为原创 TypeScript（`packages/ai/src/hard.ts`），仍只依赖 `@mahjong/core`，未新增运行时/测试依赖或第三方素材。

### 7.2 实现要点

- `packages/ai/src/hard.ts`：`hardSimulationSamples(deadlineMs)` 确定性映射（≤0→1、≤350ms→2、≤700ms→4、否则→6，不读时钟）；`evaluateTenpaiValue` 用 `findWinningTiles` + `evaluateWin`（仅用本人可见信息构造 `WinEvaluationInput`，含花牌/门风、`minFan=8`）按听牌张剩余可见枚数计分，仅计达 8 番听牌；`calculateHandPotential` 对清/混一色、门清、对子/刻子、风牌/箭牌、花牌做潜力评分；`calculateOpponentThreat`（副露数/弃牌进度/牌墙剩余）与 `calculateTileDanger`（字牌/幺九/中张基础危险、对手同花色副露加险、对手已打该牌与筋牌启发式弱减险、可见张数减险）只读公开信息；出牌综合 `向听/进张/听牌番值/牌型潜力 + 有界抽样浅层模拟（前 4 候选按选牌抽样更新向听/听牌） - 危险度*防守权重`；防守权重随自身向听差/对手威胁/牌墙剩余提高；吃碰明杠比较副露后最佳出牌 vs 过（`CLAIM_ACCEPT_MARGIN=15`），自摸杠比较杠后收益（`GANG_ACCEPT_MARGIN=6`），高价值门清/番型因失去门清/番潜力加分而倾向过；结果仍经 `findLegalAction` 校验并由 `fallbackAction` 兜底。
- `packages/ai/src/choose.ts`/`types.ts`：`Difficulty` 扩展 `hard` 并路由 `chooseHardAction`；`createBot`/`handleBotRequest` 支持 `hard`。
- 全链路：`room`/`protocol` 的 `BotDifficulty`、`requireDifficulty`、`assertValidRoomState` 接受 `hard`；Web `DIFFICULTY_LABELS`/大厅难度列表/座位下拉与记录校验支持 `hard`；在线会话解析保留 `hard`；本地存档 `saveVersion:1` 向后兼容恢复含 `hard` 的房间；`OnlineRoomController`/`MahjongRoom` 随类型自动支持。
- 测试：新增 `packages/ai/tests/hard.test.ts`（13 用例：必胡/确定性/预算/非法与兜底、听牌番值/番潜力/纯一色取舍、威胁与危险度/安全牌防守、副露接受与拒绝/门清保护/杠合法性）；更新 `boundary.test.ts`（允许 hard 仍守信息/时钟/依赖边界）、`performance.test.ts`（hard P95 ≤ 1000ms）、`simulation.test.ts`（easy/normal/hard 整局合法结算）、`room.test.ts`（hard 补入/切换、未知难度拒绝）、`onlineRoomController.test.ts`（hard 人机整局到结算）、`onlineRoomNetwork.test.ts`（3+1 hard 补入与公开状态）、`localSave.test.ts`（hard 存档恢复）、`localRoom.test.ts`（hard 默认执行器整局结算）、`uiViewModel.test.ts`（困难标签/记录展示）、E2E（本地 `difficulty-hard` 可见与切换、在线大厅 `difficulty-hard` 可见）。
- 验证结果：`pnpm check` 全绿（**29 个测试文件 / 287 个测试**）；`pnpm build` 成功（Worker 75.22 kB、主包 585.73 kB / gzip 181.82 kB、42 张牌面保留）；`pnpm test:e2e --reporter=line` **48 项：28 passed / 20 skipped**（桌面/844×390 本地续局与既有在线/本地回归全过）。
- **人工验收建议**：本地大厅选择“困难”→ 补满人机开局，观察其更重视番型/门清与安全牌、无非法动作/明显卡顿并完成一局；联机大厅选择“困难”补入人机同样可开局；真实游玩体感确认待用户。
- **边界**：策略为确定性启发式 + 有界模拟，不保证胜率必然高于普通/不做 ML；MCR 无振听使现物/筋牌只是弱安全信号；服务端仍为同步串行调度（默认 300ms 预算轻量、Worker 1500ms 硬超时兜底）。
