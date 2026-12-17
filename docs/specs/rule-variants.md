# 功能规格：规则变体（起和门槛与可选规则，FR-13）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实浏览器/双设备人工确认　·　关联 PRD：FR-13　·　分支：feature/rule-variants
> 归属阶段：P3　·　依赖：FR-01/02（规则与算番）、FR-03/04/06（房间与本地/界面）、FR-07/08（在线与重连）、FR-09/10/11/12（存档/困难 AI/回放/PWA 与体验）　·　下游：FR-14（先拆子项）

## 1. 背景与目标

P1/P2 已固定采用标准国标麻将口径（ADR-0009：144 张含 8 花牌与补花、MCR 82 番、8 番起和、底分 8、每局轮庄、截胡、可抢杠和、暗杠隐藏）。`RuleConfig` 已存在于 core/room 并在引擎中参数化 `minFan` 与 `allowRobbingKong`，但 P1 阶段只允许默认值（`minFan=8`、`allowMultipleWinners=false`、`allowRobbingKong=true`），本地存档/回放校验与界面均硬编码标准国标，没有可切换规则。

FR-13 在**不改变默认标准国标行为、不复制规则/算番实现、不引入川麻/立直或第二套番表**的前提下，把「起和门槛」与「可选规则（抢杠和）」做成显式、可验证、可持久化的规则变体：

1. **规则预设与校验**：`packages/core` 提供唯一真源的规则预设/校验/格式化辅助（`standard` 8 番、`casual` 4 番、`open` 0 番；`allowRobbingKong` 可开关；`allowMultipleWinners` 固定 false；底分 8 与 MCR 82 番番表固定）。
2. **全链路传递**：房间、本地单机、在线好友房、AI（含困难档）、存档、回放、对局记录、大厅/牌桌/结算/规则说明界面统一携带并展示规则配置；默认值保持标准国标，同 seed 的默认行为与既有存档/回放兼容。
3. **大厅可切换**：本地大厅（始终房主）与在线大厅（仅房主）可在开局前选择规则预设与抢杠和开关；非房主只读；开局后锁定，返回大厅后可再次修改并应用于下一局；每次开局对应的规则随存档/回放/记录保存。
4. **新增 ADR-0011**：记录规则变体的架构决策、范围边界与兼容策略。

## 2. 需求（要什么）

### 2.1 规则配置与预设（core 唯一真源）

- 新增 `packages/core/src/ruleConfig.ts`（并从 `packages/core` 导出）：
  - `RULE_PRESET_IDS = ['standard', 'casual', 'open'] as const`，`RulePresetId`；
  - `RulePresetDefinition`：`{ id, name, description, minFan }`，其中：
    - `standard`：名称“标准国标”，`minFan: 8`，说明“8 番起和 · MCR 82 番 · 底分 8”；
    - `casual`：名称“休闲 4 番”，`minFan: 4`，说明“4 番起和 · MCR 82 番 · 底分 8”；
    - `open`：名称“无门槛”，`minFan: 0`，说明“0 番起和 · 牌型合法即可和 · 底分 8”。
  - `DEFAULT_RULE_CONFIG` 仍为 `{ minFan: 8, allowMultipleWinners: false, allowRobbingKong: true }`（标准国标，不变）。
  - `isValidRuleConfig(value: unknown): value is RuleConfig`：对象且仅含合法字段类型；`minFan` 必须为 `0 | 4 | 8`；`allowMultipleWinners === false`；`allowRobbingKong` 为布尔值；拒绝其它值/多余非法结构；`isValidRuleConfig` 与 `normalizeRuleConfig`（可选，非法返回 null）保持纯函数。
  - `getRulePresetId(config): RulePresetId | null`（按 `minFan` 映射）、`createRuleConfig(presetId, { allowRobbingKong?: boolean })`、`formatRuleConfig(config): string`（如“标准国标 · 8 番起和 · 可抢杠和”/“休闲 4 番 · 4 番起和 · 不可抢杠和”）、`isStandardRuleConfig(config)`。
  - 不新增 `fanTable`/`basePoints`/`allowMultipleWinners=true` 的可选分支或占位字段；MCR 82 番番表与花牌/补花规则固定（ADR-0009 不回退）。
- 房间不变量/反序列化/本地存档/回放/在线协议统一调用 core 校验辅助（或保持语义一致的镜像校验），不允许各层各自硬编码不同规则。

### 2.2 核心规则行为

- `minFan` 语义：
  - 起和门槛取 `state.config.minFan`；`0` 表示只要牌型合法（`getWinPatterns.any`）即可和（按现有算番：合法牌型若无番则 MCR 无番和按 8 番计；若有 1–7 番则按实际番数计）；`4` 表示总番 ≥4；`8` 为标准国标。
  - 花牌每张 1 番仍计入 `totalFan` 与门槛判断（`evaluateWin` 已使用 `input.minFan`）；`evaluateWin` 对外接口不新增字段，调用方传 `state.config.minFan`。
  - 自摸/点和/抢杠和的支付公式仍为 MCR 底分 8（`8 + totalFan` / `24 + totalFan` 等现有实现），不随门槛变化；流局/轮庄/截胡/暗杠规则不变。
  - 门槛降低后原本因不足 8 番被拒绝的和牌动作变为合法（`selfHu`/弃牌 `claim.hu`/抢杠和）；不足门槛仍返回 `ILLEGAL_ACTION`（中文错误提示含当前门槛，不暴露隐藏信息）。
- `allowRobbingKong` 语义：
  - `true`：保持现有补杠可被抢杠和流程；
  - `false`：补杠不进入 `robbing_kong` 响应阶段，直接完成补杠并补牌；其它胡/碰/杠/吃与优先级不变。
- `allowMultipleWinners` 固定 `false`（截胡单响）；不实现一炮多响、包三家、错和罚分、底分修改、三人麻将或完整 16 局流程。
- 同 seed + 同 `ruleConfig` 的洗牌/发牌/动作判定保持确定性；默认标准规则下同 seed 结果与 FR-13 之前完全一致（`createGame(DEFAULT_RULE_CONFIG, seed, dealerSeat)` 不改变随机流）。

### 2.3 房间、本地单机与在线房间

- **房间（`packages/room`）**：
  - `RoomState.ruleConfig` 继续保存具体配置（非仅 preset id），`createRoom` 支持可选 `ruleConfig`（默认 `DEFAULT_RULE_CONFIG`）并用 `isValidRuleConfig` 校验，非法返回 `INVALID_RULE_CONFIG`（新增房间/协议错误码，或在不可新增时按规格评审确定的错误码；优先显式新增）。
  - 新增 `setRuleConfig(actor, ruleConfig)`：仅 `lobby` 且仅当前房主可调用（非房主 `NOT_HOST`、非 lobby `INVALID_STATE`、非法配置 `INVALID_RULE_CONFIG`）；成功更新 `state.ruleConfig` 并发出公开事件（如 `ruleConfigChanged`，如现有事件模型不需要事件则仅依赖状态变更，由规格实现阶段按现有事件惯例确定）；不影响当前 `round`/`nextDealerSeat`/座位/人机。
  - `startGame` 使用当前 `state.ruleConfig` 创建牌局；`returnToLobby` 保留 `ruleConfig`；`assertValidRoomState` 用 `isValidRuleConfig` 校验（允许合法变体，拒绝非法）。
  - 房主转交/离开/断线重连后规则保持不变；新加入玩家从公开状态看到当前规则。
- **本地单机（`apps/web/src/local`）**：
  - `LocalRoomSnapshot` 增加 `ruleConfig: RuleConfig`（公开信息，来自本地 `RoomState.ruleConfig`）；`LocalRoomSession` 增加 `setRuleConfig(ruleConfig: RuleConfig): void`（仅 `lobby` 可改，委托 room `setRuleConfig`，默认房主为本地真人；非法/非 lobby 抛 `RoomRuleError`）。
  - `createLocalRoom`/`loadLocalRoom` 默认规则为标准国标；本地存档 `LocalSaveRecord.room.ruleConfig` 原样持久化并在恢复后继续生效；`saveVersion` 保持 `1`。
  - 本地对局记录 `LocalMatchRecord` 增加可选 `ruleConfig?: RuleConfig`（结算时写入当手规则；旧记录无该字段按标准国标展示）；`records.ts` 解析时若存在则校验 `isValidRuleConfig`，非法记录跳过；`formatMatchRecord`/记录对话框/结算面板展示规则标签（标准国标/休闲 4 番/无门槛 + 可/不可抢杠和）。
  - 回放 `ReplayBase.ruleConfig` 已存在：校验从“仅默认标准”放宽为 `isValidRuleConfig`；旧标准回放仍有效；回放列表/播放器展示该局规则标签；重建仍只用 `record.ruleConfig` 与 `seed`/`dealerSeat`；`replayVersion` 保持 `1`。
  - `save.ts` 对 `room.ruleConfig` 从“必须默认值”放宽为 `isValidRuleConfig`；旧标准存档兼容；损坏/不支持版本继续清理回退。
  - 本地进行中草稿 `replayDraft.ruleConfig` 与进行中存档一致；续局后规则不变；返回大厅可修改再开下一局，下一局草稿/存档/回放使用新规则。
- **在线好友房间（protocol/server/web）**：
  - `PublicRoomView` 增加公开 `ruleConfig: { minFan: 0 | 4 | 8; allowRobbingKong: boolean }`（或等价 `PublicRuleConfigView`，protocol 不依赖 core，保持无本地依赖）；公开 Schema 房间根增加公开字段（如 `ruleMinFan: number`、`ruleAllowRobbingKong: boolean`），客户端从状态构建 `OnlineRoomSnapshot.ruleConfig: RuleConfig`（`allowMultipleWinners: false`）。
  - 新增命令 `{ type: 'setRuleConfig', ruleConfig: { minFan: 0|4|8, allowRobbingKong: boolean } }`（协议解析校验白名单，不信任任意数值）；服务端 `OnlineRoomController` 处理并调用 room `setRuleConfig`（校验房主/大厅/合法性，失败返回 `NOT_HOST`/`INVALID_STATE`/`INVALID_RULE_CONFIG`），成功后 revision 递增、公开状态广播；`MahjongRoomState` 同步字段，重连/刷新恢复后规则一致；房间创建默认标准国标，房主在大厅修改。
  - `PROTOCOL_VERSION` 从 `1` 升至 `2`（新增命令/公开字段为协议变更）：旧客户端连接被服务端以中文协议版本不兼容错误拒绝并提示刷新；相关测试/文档同步。
  - `@mahjong/ai` 在服务端人机与客户端 Worker/本地调度中接收当前 `minFan`/规则；在线公开状态不暴露任何隐藏信息。
- **AI（`packages/ai` + 调用方）**：
  - `BotRequest` 增加 `minFan: number`（由本地 session/服务端控制器从 `room.ruleConfig.minFan` 填入）；`BotContext` 增加 `minFan?: number`（省略时默认 `DEFAULT_RULE_CONFIG.minFan = 8`，兼容既有直接调用；传入则按该门槛评估）。
  - 困难档 `evaluateTenpaiValue`/`chooseHardAction` 使用传入 `minFan` 而非固定 8：听牌等待价值只在达到当前门槛时计入（0 番门槛则所有合法和牌听牌均计价值）；legalActions 仍由 core 生成，必胡优先（`isImmediateWin`）不变；`allowRobbingKong=false` 时 legalActions 自然不含抢杠和响应，AI 无需特殊分支。
  - 简单/普通档继续只读 `PlayerView`/`legalActions`；所有档位不读取隐藏信息/系统时钟/外部模型，确定性不变；`packages/ai` 仍只依赖 `@mahjong/core`。

### 2.4 界面与交互

- **大厅规则选择（`LobbyView` 或抽取的规则面板组件）**：
  - 本地大厅始终显示规则预设选择（单选/分段按钮：标准国标 8 番 / 休闲 4 番 / 无门槛 0 番；`data-testid="rule-preset-standard|casual|open"`，`aria-pressed`）与抢杠和开关（`data-testid="rule-robbing-kong"`，角色/checkbox 或切换按钮带 `aria-pressed`）；默认标准国标 + 允许抢杠和。
  - 在线大厅：仅房主可操作（与现有难度/补人机权限一致）；非房主显示当前规则只读文本，不显示可操作按钮或按钮禁用；离线/连接中禁用修改。
  - 任何规则修改经统一 `runCommand` 异步调用 `setRuleConfig` 并防重复提交；成功后大厅“144 张 · 8 番起和 · MCR 底分 8 · 每局轮庄 · 暗杠隐藏”规则摘要与“开始对局”提示按当前规则动态更新（如“休闲 4 番 · 底分 8 · 可抢杠和”）；失败显示中文错误横幅并保持原规则。
  - 开局后（`playing`）不显示规则切换控件；返回大厅后可再次修改并注明“修改将应用于下一局”。
- **规则说明与其它展示**：
  - `RulesDialog` 更新“和牌与计分/模式与本地数据”节：说明默认标准国标 8 番起和，可选休闲 4 番/无门槛 0 番预设与抢杠和开关；底分 8、MCR 82 番、花牌每张 1 番、截胡/暗杠/轮庄仍固定；不出现未实现番表/一炮多响等承诺。
  - `TableView` 顶栏或风盘/状态区域展示当前规则短标签（或在规则摘要/等待提示中可见；不挤占手机横屏布局）；结算面板、对局记录、回放列表/播放器显示该局规则标签（`formatRuleConfigLabel` 工具函数，纯展示）。
  - 无障碍：规则下拉/分段按钮/开关可键盘操作（Tab/Enter/Space），焦点可见，触控目标 ≥44px，有 `aria-label`/`aria-pressed`；移动横屏 667×375/844×390/915×412 不横向溢出。
- **默认与文案一致**：默认大厅/牌桌/规则说明/结算/记录仍呈现标准国标口径（8 番起和、可抢杠和）；仅在用户切换变体后显示对应标签。

### 2.5 兼容与边界

- **兼容**：
  - 默认规则（`minFan=8, allowRobbingKong=true`）下既有效果、种子、发牌、AI 决策（同 seed/难度）、测试与 UI 不得回归。
  - `saveVersion: 1`、`replayVersion: 1` 不升版本；`parseLocalSave`/`parseReplayRecord`/`parseReplayDraft` 接受任意合法 `RuleConfig` 预设组合；旧标准存档/回放/记录全部兼容；`LocalMatchRecord` 新字段可选，旧记录缺省按标准显示。
  - 在线房间仍内存保存、重启丢失；协议版本升至 2 是唯一协议不兼容变更，前后端同版本发布。
- **不在本 FR 范围**：
  - 第二套番表/自定义番表/番表编辑器（MCR 82 番固定；如未来需要具体番表须另立需求/ADR）；
  - 四川麻将、立直麻将、三人麻将或其他地区规则；
  - `allowMultipleWinners=true`（一炮多响）、包三家、错和罚分、底分变更、完整四圈 16 局流程；
  - 大厅外的规则修改（对局中不可改）、房间持久化、账号/云端（FR-14）；
  - 规则变体的服务器端兼容旧协议/旧客户端（版本不匹配直接拒绝）。

## 3. 设计（怎么做）

- **core**：新增 `packages/core/src/ruleConfig.ts`（预设表、`isValidRuleConfig`、`getRulePresetId`、`createRuleConfig`、`formatRuleConfig`、`isStandardRuleConfig`）并从 `src/index.ts` 导出；`types.ts` 的 `RuleConfig`/`DEFAULT_RULE_CONFIG` 保留原字段与默认值（可迁移到 ruleConfig.ts 再导出避免循环依赖）；`engine.ts`/`claims.ts`/`scoring.ts` 继续使用 `state.config.minFan`/`allowRobbingKong`（已参数化，补充验证与边界测试）；`createGame` 用 `isValidRuleConfig` 校验（非法抛 `INVALID_STATE`/`ILLEGAL_ACTION` 中既有约定错误或由 room 先校验，避免 core 新增不必要错误码）。
- **room**：`errors.ts`/`types.ts` 增加 `INVALID_RULE_CONFIG` 错误码（符合现有 `RoomRuleError` 结构）；`invariants.ts` 用 `isValidRuleConfig`；`room.ts` `createRoom` 校验规则、新增 `setRuleConfig(actor, ruleConfig)`（房主 + lobby），按现有事件风格广播/不广播；`startGame` 保持使用 `state.ruleConfig`；`assertValidRoomState` 允许合法变体。
- **protocol/server**：`packages/protocol` 增加 `PublicRuleConfigView`（`minFan: 0|4|8; allowRobbingKong: boolean`）、`RoomCommand` 的 `setRuleConfig`、错误码 `INVALID_RULE_CONFIG`、`PROTOCOL_VERSION = 2`、`isPublicRuleConfigView` 解析；`PublicRoomView.ruleConfig`。`OnlineRoomController` 新增 `setRuleConfig(sessionId, ruleConfig)`（校验 host/lobby/合法性，更新房间并同步 revision）；`MahjongRoomState` 根字段 `ruleMinFan`/`ruleAllowRobbingKong`（公开）与视图映射；`MahjongRoom` 的 `buildPublicView`/状态 patch 同步；客户端 `OnlineRoomSession.setRuleConfig` 发送命令并等待 revision；`OnlineRoomSnapshot`/`RoomViewSnapshot` 增加 `ruleConfig`（本地/在线同构，`viewModel` 可直接格式化）。
- **local**：`LocalRoomSnapshot.ruleConfig`、`LocalRoomSession.setRuleConfig`；`session.ts` 每次刷新快照附带 `cloneJson(room.ruleConfig)`；保存/恢复直接走 `RoomState.ruleConfig`；`save.ts`/`replay.ts` 校验改用 `isValidRuleConfig`；`records.ts` 解析/写入可选 `ruleConfig` 并在 `viewModel.formatMatchRecord` 中展示；`LocalRoomOptions` 可选 `ruleConfig?` 仅测试/构造用（默认标准，可不要该选项以简化，规格倾向不新增 options，仅用 `setRuleConfig`；测试先 setRuleConfig 或直接构造 room state）。
- **AI**：`BotRequest.minFan`、`BotContext.minFan?`（默认 8）；`chooseActionOrThrow` 将 `minFan ?? DEFAULT_RULE_CONFIG.minFan` 传入 `chooseHardAction`；`hard.ts` 的 `evaluateTenpaiValue` 接受 `minFan` 参数并使用；Worker 消息类型自动携带 `BotRequest.minFan`；`session.ts` 构造 `BotRequest` 与 `OnlineRoomController` 服务端人机构造 `BotRequest` 时传 `room.ruleConfig.minFan`；AI 边界测试确认不新增依赖/不读时钟/隐藏信息。
- **UI**：`LobbyView` 增加规则面板（本地/在线共用组件，按 `online?.isHost`/`hostLocked`/`down`/`busy` 控制可编辑性；或抽出 `RuleConfigPanel.tsx`）；`App`/`OnlineRoomView` 将 `session.setRuleConfig` 与 `runCommand` 传入；`RulesDialog` 文案更新；`TableView`/`SettlementPanel`/`RecordsDialog`/`ReplaysDialog`/`ReplayPlayer` 使用 `viewModel.formatRuleConfigLabel` 展示规则标签；CSS 保持现有布局/响应式/触控/焦点样式；更新规则摘要与辅助文案。
- **测试**：
  - core 单测：预设合法性/预设映射/格式化；8/4/0 门槛下低番和牌允许/拒绝（含花牌分门槛）、门槛不足错误中文、`allowRobbingKong=false` 补杠直接完成、默认配置同 seed 不回归、非法配置拒绝。
  - room 单测：`setRuleConfig` 权限/状态/非法值/事件与不变量；`startGame` 使用新规则；默认行为不回归。
  - local 单测：`LocalRoomSnapshot.ruleConfig`/`setRuleConfig` 仅 lobby；存档含变体规则保存/恢复（旧标准存档兼容）；回放含变体规则重建与原局一致/旧标准回放兼容；对局记录可选 `ruleConfig` 解析/展示；损坏非法规则跳过/清理。
  - AI 单测：`BotRequest.minFan` 传入 hard 听牌价值/低番听牌取舍；默认 minFan=8 行为不回归；边界/确定性/性能保持。
  - protocol/controller/network 单测：`setRuleConfig` 解析/权限/广播/非法值/旧版本拒绝（协议版本 2）；在线房间变体规则开局并结算；重连保留规则。
  - Web 视图模型单测：规则标签/摘要/记录展示；E2E：本地大厅切换规则→开局→牌桌/结算/记录/回放标签与不可玩法中修改→刷新恢复；在线双客户端房主切换规则、非房主只读看到同步、开始游戏后使用该规则；离线/PWA/既有本地/在线/续局/回放回归。
  - 回归：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）与 ADR-0011；确认后更新 PRD FR-13 状态/验收与描述、范围规则（P3 放开 FR-13，仍禁止 FR-14 及后续 P3）与架构规则（解除番表切换/规则变体禁令中已批准的子集，保留第二套番表/一炮多响等禁令）。
- [x] core：`ruleConfig.ts` 预设/校验/格式化；`createGame`/invariants 校验；补门槛/抢杠和/默认不回归单测。
- [x] room：`INVALID_RULE_CONFIG`、`setRuleConfig`、`assertValidRoomState`、`createRoom`/`startGame`；room 单测。
- [x] AI：`BotRequest.minFan`/`BotContext.minFan`、hard 门槛化；runner/服务端传入；AI 单测/边界/模拟。
- [x] 本地：snapshot/session `setRuleConfig`、存档/回放/记录校验与展示；本地单测。
- [x] 在线：协议版本 2、公开规则字段、`setRuleConfig` 命令、控制器/Schema/会话/快照；控制器/网络集成单测。
- [x] UI：大厅规则面板（本地/在线权限）、动态规则摘要、规则说明、牌桌/结算/记录/回放标签、无障碍与响应式；视图模型单测与 E2E。
- [x] 测试与文档：全量 `pnpm check`/`pnpm build`/`pnpm test:e2e`；同步 PRD、API、ARCHITECTURE、OPERATIONS、README、CHANGELOG、相关规格边界、范围/架构规则与本规格勾选；写 `.tmp/acceptance-fr13-2026-12-18.md` 提交用户验收。

## 5. 验收标准

1. **预设与校验**：core 提供唯一真源规则预设/校验/格式化；默认标准国标（8 番/可抢杠/截胡/底分 8/MCR 82 番）不变；仅接受 `0|4|8` 门槛 + 布尔抢杠和 + `allowMultipleWinners=false`；非法配置在 core/room/save/replay/protocol 被拒绝。
2. **规则行为**：8/4/0 番门槛正确影响 selfHu/点和/抢杠和合法性（含花牌分）；`allowRobbingKong=false` 时补杠不被抢杠且流程正常；底分 8 支付/轮庄/截胡/暗杠/花牌规则不变；同 seed 默认配置结果与 FR-13 前一致。
3. **本地与持久化**：本地大厅房主可切换规则并开局；对局中不可改；返回大厅可改并应用于下一局；存档/续局/回放/记录正确保存、恢复、校验并显示规则标签；旧标准存档/回放/记录兼容；非法/损坏降级。
4. **在线**：房主可在大厅修改规则，非房主只读并在公开状态同步看到；开局后锁定；重连/刷新保留；协议版本 2 拒绝旧版本并提示刷新；无隐藏信息泄露。
5. **AI**：简单/普通/困难在变体规则下只返回合法动作；hard 使用当前 `minFan` 评估听牌价值；默认门槛行为不回归；确定性/信息边界/性能（hard P95 ≤1000ms）保持。
6. **界面/无障碍**：大厅规则控件、动态摘要、规则说明、牌桌/结算/记录/回放标签中文清晰；键盘/触控（≥44px）/焦点/横屏 4 视口无横向溢出；既有 PWA/音效/引导/回放/存档/在线行为不回归。
7. **质量门与文档**：`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿；文档同步；无 FR-14 占位；`.tmp` 自验收报告完成。
8. **人工确认（需用户）**：真实浏览器本地切换 4 番/0 番/关闭抢杠和开局体验、查看记录/回放标签与刷新恢复；双浏览器联机确认房主切换、访客只读同步；手机横屏确认控件可用（自动化不替代人工）。

## 6. 风险 / 待定（请在审核时提出修改）

1. **本次不新增第二套番表**：FR-13 只做「起和门槛 0/4/8 + 抢杠和开关」的规则变体；MCR 82 番番表固定（144 张含 8 花牌仍是 P1 标准，不提供无花/番表切换）；如需要第二套具体番表，请提供番种/番值/门槛口径后另立规格/扩展 ADR。是否接受？
2. **可选规则边界**：`allowMultipleWinners` 保持 `false`（不做一炮多响），不做包三家/错和罚分/底分修改/完整 16 局流程；抢杠和开关独立于门槛预设。是否接受？
3. **修改权限与时机**：规则仅能在大厅由房主修改（本地始终房主；在线非房主只读）；开局后锁定，返回大厅可改并应用于下一局；允许跨局切换，每局记录/回放携带当时规则。是否接受？
4. **在线协议版本**：新增 `setRuleConfig` 命令与公开 `ruleConfig` 字段，`PROTOCOL_VERSION` 从 1 升至 2，旧客户端提示协议不兼容并刷新；房间仍内存驻留、不持久化规则历史。是否接受？
5. **兼容策略**：`saveVersion`/`replayVersion` 保持 1，校验放宽为允许的规则预设组合；`LocalMatchRecord` 增加可选 `ruleConfig`（旧记录缺省按标准国标展示）；默认标准规则同 seed 行为不变。是否接受？
6. **后续顺序**：FR-13 审核通过并实现自验收后，进入 FR-14；FR-14 先拆子项（账号与登录/云端战绩、公开匹配与房间发现、数据库与部署迁移/运维）再逐项确认规格与 ADR。是否按此推进？

## 7. 实现与自验收记录（2026-12-18）

- **Core（`packages/core/src/ruleConfig.ts`）**：新增 `RULE_PRESET_IDS`/`RulePresetId`/`RuleMinFan`/`RulePresetDefinition`/`RULE_PRESETS`（standard 标准国标 8 番、casual 休闲 4 番、open 无门槛 0 番）/`isRuleMinFan`/`isValidRuleConfig`（严格三字段集合、`minFan∈{0,4,8}`、`allowMultipleWinners===false`、布尔 `allowRobbingKong`）/`getRulePresetDefinition`/`createRuleConfig`/`getRulePresetId`/`isStandardRuleConfig`/`formatRuleConfig`；`DEFAULT_RULE_CONFIG` 不变；`createGame`/`assertValidGameState` 校验 `isValidRuleConfig`；引擎/claims 继续按 `state.config.minFan` 与 `allowRobbingKong` 执行（0/4 番允许低番和牌；关闭抢杠和时补杠直接 `completeAddedGang` 并补牌，不进入 `robbing_kong`）；默认标准配置同 seed 结果与 FR-13 前一致。
- **Room（`packages/room`）**：`RoomErrorCode` 增加 `INVALID_RULE_CONFIG`、`RoomEvent` 增加 `ruleConfigChanged`；`invariants.ts` 改用 `isValidRuleConfig`；`createRoom` 校验可选 `ruleConfig`；新增 `setRuleConfig(state, actorPlayerId, ruleConfig)`（`assertOpen`→`requireLobby`→`requireHost`→校验，无变化返回原状态/空事件，变化克隆更新并发事件）；`startGame` 校验并使用 `state.ruleConfig`；`returnToLobby` 保留规则；新增 3 个 room 单测。
- **AI（`packages/ai`）**：`BotRequest` 增加必填 `minFan: number`、`BotContext` 增加可选 `minFan?: number`；`chooseActionOrThrow` 校验门槛为非负有限数（否则 `RangeError` 由 `chooseAction` fallback）；`handleBotRequest` 传递 `request.minFan`；`hard.ts` 将 `minFan` 传入 `evaluateTenpaiValue`/`evaluateWinningCache`（缓存 key 含门槛）及出牌/副露/杠全部评估路径，未达当前门槛的听牌不计价值；新增 hard 用例验证 `minFan=0` 低番听牌计值及非法门槛兜底。
- **本地（`apps/web/src/local`）**：`LocalRoomSnapshot.ruleConfig`、`LocalRoomSession.setRuleConfig`（委托 room `setRuleConfig`，仅大厅）；`session.ts` 快照/本地记录/草稿携带规则配置，`BotRequest.minFan` 取当前房间规则；`save.ts`/`replay.ts`/`records.ts` 改用 `isValidRuleConfig`（`saveVersion:1`/`replayVersion:1` 保持；旧标准存档/回放/记录兼容，非法规则存档/回放/记录拒绝或跳过）；`LocalMatchRecord.ruleConfig?` 可选并随结算写入。
- **在线（协议版本 2）**：`packages/protocol` `PROTOCOL_VERSION = 2`、`RoomErrorCode` 增加 `INVALID_RULE_CONFIG`、新增 `PublicRuleConfigView`/`isPublicRuleConfigView`、`RoomCommand` 增加 `setRuleConfig`、`parseRoomCommand` 严格校验、`PublicRoomView.ruleConfig`；`apps/server` `OnlineRoomController.setRuleConfig` 委托 room（非房主 `NOT_HOST`/非大厅 `INVALID_STATE`/非法负载 `INVALID_REQUEST`）、`getPublicState` 输出 `ruleConfig`、服务端人机请求携带 `minFan`；`MahjongRoomState` 新增公开 `ruleMinFan`/`ruleAllowRobbingKong`，`MahjongRoom.syncState` 同步；`apps/web/src/online` `RawRoomState` 解析规则字段、`OnlineRoomSnapshot`/`RoomViewSnapshot.ruleConfig`、`OnlineRoomSession.setRuleConfig`（校验并发送命令，非法抛 `OnlineCommandError('INVALID_RULE_CONFIG')`）。
- **UI**：`viewModel.ts` 新增 `formatRuleConfigLabel`/`formatRuleConfigShort`/`formatRuleSummary` 与 `MatchRecordView.ruleLabel`（旧记录缺省标准国标）；`LobbyView` 新增 `lobby-rules-panel`（本地/在线房主可切换 `rule-preset-standard|casual|open` 与 `rule-robbing-kong`，非房主只读 `rule-readonly-label`；`rule-current-label`、动态 `lobby-rules-note`）；`App`/`OnlineRoomView` 传入 `onSetRuleConfig`；`RulesDialog` 更新规则变体/固定项说明；`TableView` 顶栏 `table-rule-label`（短标签 + 完整 `title`）、`SettlementPanel` `settlement-rule-label`、`RecordsDialog` `record-rule-label`、`ReplaysDialog`/`ReplayPlayer` `replay-rule-label`；CSS 新增规则面板/开关/标签与移动横屏紧凑样式。
- **测试**：
  - 新增 `packages/core/tests/ruleConfig.test.ts`（7 例）；`packages/protocol/tests/protocol.test.ts`（2 例）；`packages/room/tests/room.test.ts` 新增 3 例（共 32）；`packages/ai/tests/hard.test.ts` 新增 minFan 用例（共 14）；`apps/web/tests/ruleVariants.test.ts`（6 例）；`uiViewModel.test.ts` 规则标签用例；`server` 控制器 2 例（共 13）与网络集成 1 例（共 11）；更新 core `flower.test.ts`、web `localRoom`/`localSave`/`localPersistence` 适配 `ruleConfig` 字段；新增 `e2e/rule-variants.spec.ts`（桌面 + 844×390 本地切换/存档/结算/记录/回放/跨局切换；桌面双浏览器联机房主修改/访客只读同步/牌桌标签/解散）并更新 `e2e/local-game.spec.ts` 记录字段断言。
  - 结果：`pnpm check` 全绿（**34 个测试文件 / 331 个测试**）；`pnpm build` 成功（Worker 75.47 kB、CSS 31.12 kB、主包 621.85 kB / gzip 191.73 kB、42 张牌面与 PWA 资源保留）；`pnpm test:e2e --reporter=line` **88 项：46 passed / 42 skipped，0 failed**（新增规则变体 3 项通过/5 项按工程跳过，既有本地/在线/续局/回放/PWA/体验回归通过）。
- **人工验收建议**：本地大厅切换“休闲 4 番/无门槛 0 番”与关闭抢杠和→开局确认牌桌/结算/记录/回放显示对应规则标签并刷新恢复；完成一局后在记录/回放确认标签；返回大厅切换规则再开下一局；双浏览器联机由房主切换规则确认访客只读同步、开始后牌桌标签一致、重连后保持；手机横屏确认规则面板/开关/标签无溢出且可点。
- **已知边界**：仅起和门槛 0/4/8 与抢杠和开关；无第二套番表/自定义番表；`allowMultipleWinners` 固定 false，不做一炮多响/包三家/错和罚分/底分修改/完整 16 局；在线协议从 1 升至 2（前后端需同版本、旧客户端提示刷新）；规则只能大厅由房主修改、返回大厅可改用于下一局；房间仍内存驻留。
