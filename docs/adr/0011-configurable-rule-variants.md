# ADR-0011：可配置规则变体（起和门槛与抢杠和开关）

## 状态
已接受（用户确认 2026-12-17；对应 FR-13 规格 `docs/specs/rule-variants.md`）

## 背景
ADR-0009 将默认规则升级为标准国标麻将：144 张含 8 花牌与补花、MCR 82 番、8 番起和、MCR 底分 8、每局轮庄、截胡、可抢杠和。`packages/core` 的 `RuleConfig` 已有 `minFan`、`allowMultipleWinners`、`allowRobbingKong` 字段，引擎/算番/部分 AI 已按 `state.config.minFan` 与 `allowRobbingKong` 参数化，但 P1/P2 在房间不变量、本地存档/回放解析、在线协议与界面中只允许/展示默认标准规则。

P3 的 FR-13 要求“规则变体：其他番表/起和门槛/可选规则等可切换配置”。经过可行性评估：起和门槛与抢杠和开关可复用现有 core 引擎低风险实现；完整的第二套番表（番种集合/番值/排除规则/门槛/UI/AI/测试向量）需要独立规则定义，当前没有用户指定的具体番表口径，贸然发明会破坏规则真源与可验证性。因此本 ADR 仅为规则变体建立可扩展但范围明确的配置模型与传递边界，默认行为保持标准国标不变。

## 决策
### 1. 规则真源与预设
- `packages/core/src/ruleConfig.ts` 作为规则预设/校验/格式化的唯一真源：
  - `standard`（标准国标）：`minFan: 8`；
  - `casual`（休闲 4 番）：`minFan: 4`；
  - `open`（无门槛）：`minFan: 0`；
  - `allowRobbingKong` 可独立开关（默认 `true`）；
  - `allowMultipleWinners` 固定 `false`（截胡，不做一炮多响）；
  - MCR 82 番番表、144 张含 8 花牌/补花、花牌每张 1 番、MCR 底分 8、每局轮庄、暗杠隐藏固定不变。
- `RuleConfig` 继续保存具体字段（`minFan`、`allowMultipleWinners`、`allowRobbingKong`），不只保存预设 ID：房间/存档/回放/协议/种子重放直接以具体配置为准，旧标准配置天然兼容，未来扩展字段/预设也不需要迁移历史数据。
- `DEFAULT_RULE_CONFIG` 保持标准国标值不变；`createGame(DEFAULT_RULE_CONFIG, seed, dealerSeat)` 的随机流与行为不变。

### 2. 传递与权限边界
- `packages/room` 持有 `RoomState.ruleConfig`；仅 `lobby` 且仅房主可调用 `setRuleConfig(actor, ruleConfig)`，开局后锁定；`startGame` 按当前规则创建牌局；`returnToLobby` 保留规则；每局记录/回放/存档记录当时规则配置（`LocalMatchRecord.ruleConfig?`、回放既有 `ReplayBase.ruleConfig`）。
- 本地运行时 `LocalRoomSnapshot.ruleConfig` 与 `LocalRoomSession.setRuleConfig` 委托同一 room 语义；在线协议公开 `ruleConfig` 字段并新增 `setRuleConfig` 命令，服务端权威校验并广播；`PROTOCOL_VERSION` 升至 `2` 以拒绝旧客户端。
- `RuleConfig` 属公开信息：本地/在线快照均可携带，用于 UI 展示与 AI 输入；不涉及暗牌/令牌等隐藏信息。`RuleConfig` 不写入服务端持久化（在线房间仍内存驻留）。

### 3. AI 与算番
- `packages/ai` 的 `BotRequest` 增加 `minFan`（由运行时从房间规则填入），`BotContext.minFan?` 缺省 8 以兼容直接调用；困难档听牌价值评估使用当前 `minFan`，其余 AI 继续仅依赖 `PlayerView`/`legalActions`、不读时钟/隐藏信息、保持确定性。
- core 继续由 `state.config.minFan`/`allowRobbingKong` 驱动 `evaluateWin`、claims、robbing-kong 阶段；底分与支付公式不随门槛变化。

### 4. 兼容与版本
- `saveVersion: 1` 与 `replayVersion: 1` 不升级；存档/回放/记录解析从“必须默认标准”改为 `isValidRuleConfig`（接受允许的预设组合），旧标准存档/回放/记录继续有效；记录新增 `ruleConfig?` 缺省按标准国标展示。
- 在线协议版本 2 为明确的前后端同步升级；不保留协议版本 1 兼容分支（旧客户端收到协议版本不兼容提示后刷新）。
- 不提供第二套番表、四川/立直/三人麻将、一炮多响、包三家、错和罚分、底分修改、完整 16 局流程；后续如需第二套番表须另立 ADR 定义番表真源与求解/排除规则。

## 理由
- 复用现有 `RuleConfig` 与引擎已参数化的 `minFan`/`allowRobbingKong`，改动集中在校验/传递/展示，不复制规则逻辑，默认标准国标零回归风险最低。
- 限定 0/4/8 三档预设 + 抢杠和布尔开关，使大厅 UI、在线协议校验、AI 评估、存档/回放兼容都可穷举测试，不引入自定义数值/编辑器复杂度。
- 具体配置持久化 + 默认标准值不变，保证既有种子、存档、回放、记录与测试的可比性；规则变更只在房间大厅由房主操作，避免对局中改变规则造成状态不一致。
- 不在没有明确番表口径时发明“第二套番表”，避免规则真源分裂与不可验证的算番逻辑；保留未来按同一 RuleConfig/算番适配层扩展的空间。

## 后果
- 需要更新 core/ai/room/protocol/server/web/local 多层的 `RuleConfig` 校验与传递、AI `BotRequest`/`BotContext`、在线 Schema/协议/客户端会话、本地存档/回放/记录解析与 UI 标签/规则说明。
- 在线协议版本由 1 升至 2，相关集成测试与文档需同步；旧协议客户端会被明确拒绝而不是静默错行为。
- 门槛 4/0 会允许原本被 8 番门槛拒绝的低番和牌，困难 AI 的听牌价值与番型取舍会随 `minFan` 变化；默认标准规则测试/行为保持不变。
- 房间默认仍为标准国标；本地/在线房间可在每次返回大厅后改规则并用于下一局，同一房间跨局可能使用不同规则，记录/回放需以每局配置为准。
- 未来要支持完整第二套番表/自定义番表时，需在 `ruleConfig` 增加独立番表标识并新增算番实现/测试向量/ADR，不能只改门槛或复用现有 82 番。

## 备选方案
- **在每个 UI/服务端位置硬编码门槛（if/else）**：重复规则校验、存档/回放/协议容易不一致；不采用。
- **只存预设 ID 不存具体配置**：未来重命名/调整预设会影响历史回放/存档重放与同种子确定性；不采用。
- **允许任意 `minFan` 整数**：UI/协议/测试组合膨胀且无产品意义；限定 `0/4/8` 预设。
- **本次同时发明一套简化番表**：缺乏用户指定口径与算番对照测试向量，会引入未验证的规则；暂不采用，待明确番表需求后另立 ADR。
- **支持 `allowMultipleWinners=true`/一炮多响/包三家/错和罚分**：涉及结算与响应模型大改，超出 FR-13 目标；不采用。
