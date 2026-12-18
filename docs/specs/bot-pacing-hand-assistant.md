# 功能规格：人机出牌节奏、桌面公开牌尺寸与对局内助手（FR-16）

> 状态：已确认（2026-12-18 用户“规格通过”）· 已实现并通过自动化验证（待用户验收）　·　关联 PRD：FR-16　·　分支：feature/bot-pacing-hand-assistant
> 阶段：P3 体验修订（用户 Railway 实测反馈）

## 1. 背景与目标

FR-15 上线后用户继续反馈：

1. **AI 出牌太快**：人机几乎瞬间行动，希望每次出牌/响应在 **1–10 秒之间随机**等待，更接近真人节奏；
2. **电脑上公开牌太小**：其他玩家的花牌、副露（公开牌）与打出去的牌（牌河）图标在桌面端太小，看不清；
3. **缺少对局内提示与信息**：没有胡牌提示；对局中看不到番型规则与番数计数；也没有出牌/听牌推荐（“胡牌推荐”）。

目标：不改变任何国标规则、算番与结算，只改善人机节奏、桌面可读性与对局内信息辅助；桌面与手机横屏均保持清晰可用。

## 2. 需求（要什么）

### 2.1 人机行动随机延迟 1–10 秒

- 在线服务器人机（`OnlineRoomController`）与本地单机人机（`apps/web/src/local`）每次决定执行动作（出牌、吃/碰/杠/胡/过）前等待一个独立的随机整数毫秒数，范围 **1000–10000 ms（含端点）**。
- 延迟只影响人机行动时机，不改变 AI 决策逻辑、牌局状态与确定性（同 seed 同信息下决策仍确定；随机数仅用于延迟时长，不参与核心/回放）；等待期间若状态已变化（例如真人抢先响应/房间状态切换），人机不应用过期决策，重新评估或取消延迟。
- 离线/销毁清理：房间销毁、本地 session dispose 或状态离开可行动阶段时取消等待中的延迟计时，不泄漏定时器。
- 可配置：
  - 服务端环境变量 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（非负整数，默认 1000/10000；非法值回退默认，min>max 回退默认）；`MahjongServerConfig`/`OnlineRoomControllerOptions.botDelayMinMs/botDelayMaxMs` 可注入，`botDelayRandom?` 供测试确定性注入；
  - 本地 `LocalRoomOptions.botDelayMinMs/botDelayMaxMs/botDelayRandom?` 与构建期 `VITE_BOT_DELAY_MIN_MS`/`VITE_BOT_DELAY_MAX_MS`（可选覆盖默认 1000/10000）；
  - Vitest 测试模式（`NODE_ENV=test` / `import.meta.env.MODE === 'test'`）默认延迟 0；Playwright E2E 的 server/web `webServer` 显式设短范围（如 20–60 ms）保持全量 E2E 时间可控；生产构建/线上默认 1–10 秒。
- 延迟与真人计时互不干扰：真人 20 秒出牌倒计时/15 秒响应窗口照常；人机作为响应者延迟最长 10 秒，仍早于默认 15 秒响应窗口（若被超时先自动过则不再执行过期动作）。

### 2.2 桌面端公开牌与牌河尺寸增大

- 仅桌面/大屏（最小宽度 ≥900px 且横屏）放大公开牌尺寸：牌河每张牌约 **30–34px 宽**，副露牌约 **32–38px**，花牌约 **30–32px**（现约 18–26px）；同时放宽牌河槽位最大宽度，确保 4 家牌河与桌心风盘协调且不溢出。
- 手机横屏（667×375 / 844×390 / 915×412）保持当前紧凑尺寸（可略增但不得导致手牌/牌河/操作栏溢出或触控目标缩小）；所有现有 E2E 布局回归通过。
- 公开牌放大后桌面端 1280×720（及更大）无横向/纵向溢出，牌河与副露仍可完整展示（必要时内部滚动/裁切规则保持现有）。

### 2.3 对局内手牌助手（胡牌提示 / 听牌与出牌推荐 / 番型表与计数）

- **纯函数分析模块**：在 `packages/ai` 新增并导出 `analyzeHandAdvice(view, ruleConfig)`（或同职责纯函数，名称实现时定），只读取本人 `PlayerView` 与公开 `RuleConfig`，不读取其他手牌/牌墙/种子；复用 `@mahjong/core` 的 `calculateShantenForHand`、`findWinningTiles`、`evaluateWin` 与 `getWinPatterns` 等真源函数（不复制算番/向听逻辑）。返回：
  - 是否当前可胡（`legalActions` 含 `selfHu` 或 `claim.hu`；区分自摸/点和提示）；
  - 当前向听数 / 是否听牌；听牌张列表（每张：牌名、剩余可见张数（基于自己手牌与公开弃牌/副露/花牌，隐藏信息不计）、预计番数（按点和保守估算，含花牌分与当前 `minFan` 门槛判断，标注未达门槛的听牌张））；
  - 出牌推荐：当本人可出牌时枚举合法出牌，按“打后向听最小 → 有效进张最大 → 听牌番值/稳定 tie-break”给出首选推荐牌与简要理由（如“听牌 · 胡 3 张”“向听 + 进张 N”），并可给出 2–3 个备选；无摸牌（吃/碰后）同样适用；
  - 花牌计数与番数（每张 1 番）、当前起和门槛；番型表按番数分组的数量统计（来自 `MCR_FAN_TABLE`，共 82 种）。
- **对局内展示（`HandAssistant`）**：
  - 牌桌常驻紧凑助手条（自己手牌上方，桌面可显示两行信息；手机横屏压缩为单行/两行小字，不遮挡手牌且不横向溢出），显示：
    - 可胡时：醒目 `可胡牌！`（自摸/点和）提示（`role=status`/`aria-live`），并让操作栏“胡”按钮更醒目（高亮/呼吸效果，尊重 reduced-motion）；
    - 听牌时：`听牌` 徽标 + 可胡张及剩余张数（如 `胡 二万·剩2张 五万·剩1张`），每张附预计番数/是否达门槛（至少标明最高预计番数）；
    - 未听牌时：`X 向听` 与最佳进张数；
    - 可出牌时：`推荐打 [牌]` 及理由；手牌中推荐的那张显示小标记/描边（如金色角标，`data-recommended="true"`），不改变点击/出牌逻辑；
    - 计数：`花牌 X 张 = X 番`、`当前规则 8 番起和`（随大厅规则配置变化）；`番型表` 按钮。
  - **番型表对话框（`FanTableDialog`）**：显示当前规则摘要（起和门槛/抢杠和/底分 8/花牌每张 1 番）、番种总数 82 与按番数分组计数（如 88 番 7 种、64 番 6 种…），列出全部 `MCR_FAN_TABLE` 番种（番数+名称）；支持 Esc/遮罩/关闭/焦点陷阱；从助手条按钮与牌桌悬浮菜单 `番型规则` 项均可打开；复用现有弹窗样式与移动横屏滚动。
  - **不泄露隐藏信息**：助手只基于本人 `PlayerView` 与公开信息计算；不显示对手手牌、牌墙、暗杠牌种、种子。计算在客户端进行（仅本人数据；线上不新增服务端接口/协议字段）。
  - **性能**：对本人手牌分析做 memo（仅当本人手牌/摸牌/副露/弃牌/花牌/规则变化时重算），单次计算目标 <100ms（14 张手牌候选 × 向听/进张）；不阻塞牌局交互（必要时先展示状态再计算，避免 long task）。

### 2.4 范围外

- 不改动规则、番表、底分、轮庄、结算与本地/在线协议（仍 v2）；不新增服务端接口、数据库字段或依赖。
- 不改变 AI 难度/策略/决策确定性（延迟只是展示节奏）；不增加“AI 思考中”头像动画/音效（如需要另议）。
- 助手为参考建议：不自动替人出牌/胡牌，不改变 `legalActions` 的权威性；不提供对手手牌/牌墙预测或作弊信息。
- 不引入外部 UI/图标/字体素材；番型表使用现有文本/样式。
- 手机横屏继续优先保证不拥挤，助手条信息可精简但关键状态（可胡/听牌/推荐/花牌）可见。

## 3. 设计（怎么做）

- **服务端人机延迟**：`OnlineRoomController` 将 `botDelayMs` 改为 `botDelayMinMs`/`botDelayMaxMs`/`botDelayRandom`（默认 1000–10000），`scheduleBotPump` 用 `nextBotDelayMs()` 随机延迟；`runBotStep` 仍用当前状态重新评估；`dispose`/`clearScheduledTimers` 清理 `botTimer`；`server.ts` 解析 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（测试环境 fallback 0）；`MahjongRoom` 透传配置；`BotRequest`/AI 包不变。
- **本地人机延迟**：`apps/web/src/local/session.ts` 在 `kickBots` 每次决策前 `await waitBotDelay(nextDelay)`，期间若 `room` 被换/修改或 disposed 则跳过过期决策；`dispose` 清理 `botDelayTimer`/resolve；`constants.ts`/`types.ts` 增加默认区间与选项；`resolveRuntime` 读取 Vite env 与测试模式 0。
- **E2E 配置**：`playwright.config.ts` 的 server `webServer.env` 设 `BOT_DELAY_MIN_MS=20`、`BOT_DELAY_MAX_MS=60`；web dev 与 preview build 的 `env` 设 `VITE_BOT_DELAY_MIN_MS=20`、`VITE_BOT_DELAY_MAX_MS=60`，避免全量 E2E 被 1–10 秒延迟拖慢；生产构建默认 1000–10000。
- **桌面尺寸**：`table-redesign.css` 新增 `@media (min-width: 900px)` 覆盖 `--tile-river`/`--tile-meld`/`--tile-flower` 与牌河槽位宽度、风盘/座位间距；保持移动端现有变量。必要时在 `TableView`/`SeatPanel` 调整牌河槽位宽度上限。
- **助手纯函数**：新增 `packages/ai/src/advice.ts` 并从 `packages/ai/src/index.ts` 导出：`AnalyzeHandAdvice` 类型与 `analyzeHandAdvice(view, ruleConfig)`；内部复用 `core` 的向听/听牌/番数函数与 `evaluate.ts` 的 `buildRemainingCounts`/`calculateUkeire`/`removeOneTile`/`collectVisibleTiles`（收敛导出，不复制逻辑）；对候选弃牌计算 `calculateShanten` + `calculateUkeire`，对听牌张调用 `evaluateWin` 估算番数（点和口径，含花牌、门槛）；番型分组统计使用 `MCR_FAN_TABLE`。
- **UI**：`apps/web/src/ui/HandAssistant.tsx`（展示助手条与可胡高亮）、`FanTableDialog.tsx`（番型表与规则/计数）、`TableView.tsx` 在 `hand-zone` 上方接入（`useMemo` 计算 advice，仅 playing 状态；回放/结算不显示或只读按需）；`ActionBar` 给 `hu` 按钮在 `canWinNow` 时加 `action-btn--hu-pulse`/高亮类；手牌按钮加 `data-recommended`；牌桌菜单 add `fan-table-button`/`番型规则` 项；`styles.css`/`table-redesign.css` 增加助手条/番型表/推荐角标/可胡脉冲样式（`prefers-reduced-motion` 关闭脉冲）；所有新增交互具备 `data-testid` 与中文 `aria-label`。
- **测试**：
  - `apps/server/tests/onlineRoomController.test.ts`：默认延迟区间（非 test 模式由常量断言/配置）、`botDelayRandom` 确定性下 bot 在 [min,max] 后行动、状态过期不应用、dispose 清理计时；更新原 `botDelayMs` 用法（如有）；
  - `apps/web/tests/localRoom.test.ts`/新 `botDelay` 测试：本地随机延迟范围、状态变化/销毁取消、测试模式 0；
  - `packages/ai/tests/advice.test.ts`：可胡（自摸/点和）、听牌张与剩余张数/番数估算/门槛、推荐出牌（向听→进张→tie-break）、无摸牌/副露/花牌计数、番型表分组计数 82、只读 PlayerView 无隐藏信息；
  - Web 单测：助手格式化/可胡状态/番型分组/推荐牌高亮数据；E2E：桌面公开牌尺寸断言（≥28px）+ 无溢出；对局助手可见（向听/听牌/推荐打/花牌计数/番型表打开关闭、82 种计数、Esc/焦点）；移动横屏助手不溢出；既有全部 E2E 回归（短 bot delay 配置）。
- **文档**：PRD 新增 FR-16 与验收；`scope-discipline.md` 放开 FR-16；`ARCHITECTURE.md`/`API.md`（若接口/选项变化、助手纯函数与 UI 契约）/`OPERATIONS.md`（`BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`/`VITE_BOT_DELAY_*` 环境变量、默认 1–10s、测试覆盖）/`SECURITY.md`（助手仅用本人 PlayerView 公开信息）/`README.md`/`CHANGELOG.md`/`.env.example`/本规格 §7。

## 4. 任务拆分

- [x] 规格审核通过后更新 PRD（FR-16）、范围/架构规则（允许人机行动随机延迟 1–10s 与对局内只读手牌助手/番型表）。
- [x] 人机延迟：服务端/本地随机 1–10s 延迟与配置、测试/E2E 环境短路、清理与过期决策处理；单测与 E2E 回归。
- [x] 桌面公开牌放大：`table-redesign.css` 大屏变量/牌河槽位调优，E2E 尺寸与溢出断言。
- [x] 对局内助手：`packages/ai` `analyzeHandAdvice` + 单测；`HandAssistant`/`FanTableDialog`/`ActionBar` 高亮/推荐角标/菜单入口；Web 单测/E2E；性能与无障碍检查。
- [x] 质量门与文档：`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿；同步 API/ARCHITECTURE/OPERATIONS/SECURITY/README/CHANGELOG/PRD/规则/规格；提交并推送 GitHub 供 Railway 重新部署。

## 5. 验收标准

1. **AI 节奏**：在线/本地人机每次行动在 1–10 秒随机延迟（测试注入/环境变量可调）；不改变 AI 决策与牌局结果；真人操作/响应超时/出牌倒计时不受影响；状态过期不应用旧决策；销毁清理计时；E2E 使用短延迟配置后既有整局回归通过。
2. **桌面牌面尺寸**：桌面（≥900px 宽）牌河牌 ≥30px、副露牌 ≥32px、花牌 ≥30px（1280×720 实测），无溢出/遮挡；手机横屏保持不溢出、≥44px 触控目标。
3. **助手与胡牌提示**：对局中本人可见助手条：可胡时醒目提示（自摸/点和），听牌显示听牌张/剩余张数/预计番数与门槛，未听牌显示向听/进张；可出牌时给出推荐打牌并高亮对应手牌；显示花牌计数与番数、当前起和门槛；`番型表` 对话框列出 82 种番型、按番数分组计数与当前规则摘要；只使用本人 PlayerView 与公开信息；Esc/遮罩/焦点/移动横屏可用；性能无明显卡顿。
4. **不回归与质量门**：规则/算番/结算/协议/本地存档/回放/重连/倒计时/精简部署不回归；`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿；无新增依赖/外部素材；文档同步；人工确认 Railway 部署后的节奏、尺寸与助手体验（待用户）。

## 6. 风险 / 待定（请审核确认）

1. **延迟口径**：所有在线/本地人机动作（出牌、吃碰杠胡过）每次独立随机 1000–10000 ms；人机响应最长 10 秒仍小于 15 秒响应超时；测试/E2E 用短延迟（Vitest 0、Playwright 20–60ms），生产默认 1–10 秒。是否接受？
2. **桌面放大范围**：仅桌面/大屏放大公开牌（牌河 ~32px、副露 ~36px、花牌 ~32px），手机横屏保持紧凑；如希望手机也放大可调整（但会更拥挤）。
3. **助手内容**：“胡牌推荐”定义为当前可胡醒目提示 + 听牌张/剩余张数/预计番数 + 最佳出牌推荐与手牌高亮；番数预估按点和保守口径（自摸如可胡时单独显示自摸评估）；不做对手手牌/牌墙预测。是否接受？
4. **番型表**：对局内可打开完整 82 番表与分组计数（如 88 番 7 种、合计 82 种），并显示当前规则门槛/底分；放在助手条按钮与退出菜单内。是否接受？
5. **性能/布局**：助手条常驻在手牌上方，桌面可两行、手机横屏压缩为紧凑单行/两行；可能占用约 28–44px 高度；如你更希望折叠式（默认只显示小徽标，点击展开）可在审核时说明。

## 7. 实现与自验收记录（2026-12-18）

### 7.1 实现落点

- **人机随机延迟**：`OnlineRoomController` 默认 `DEFAULT_BOT_DELAY_MIN_MS=1000`/`DEFAULT_BOT_DELAY_MAX_MS=10000`、选项 `botDelayMinMs`/`botDelayMaxMs`/`botDelayRandom?`、`nextBotDelayMs()` 随机等待后 `runBotStep`（当前状态重新评估/过期不应用/销毁清理）；`server.ts` 解析 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS`（`NODE_ENV=test` fallback 0，非法或 min>max 回退默认）；`MahjongRoomConfig` 透传；本地 `local/constants.ts`/`types.ts`/`session.ts` 新增默认 1000/10000、`LocalRoomOptions.botDelayMinMs/MaxMs/botDelayRandom?`、Vite env `VITE_BOT_DELAY_*`、`MODE=test` 0 延迟、`waitBotDelay` 与 `dispose` 清理；`playwright.config.ts` `webServer.env` 统一 20–60 ms；`.env.example` 增加配置。
- **桌面公开牌放大**：`table-redesign.css` 新增 `@media (min-width: 900px) and (orientation: landscape)`：`--tile-river: 32px`、`--tile-meld: 36px`、`--tile-flower: 32px` 与牌河槽位/间距放大；手机保持原尺寸。
- **手牌助手纯函数**：`packages/ai/src/advice.ts`（`analyzeHandAdvice` 与类型；只读本人 PlayerView/公开 RuleConfig；复用 core 向听/听牌/`evaluateWin`/`MCR_FAN_TABLE` 与 `evaluate.ts` 剩余张数/进张工具；返回可胡自摸/点和/番数、向听/听牌/进张、听牌张剩余与预计番数/门槛、推荐出牌与备选、花牌计数与番表 82 分组统计）；`packages/ai/src/index.ts` 导出。测试 `packages/ai/tests/advice.test.ts` 5 例（含低番门槛 8/4/0 变化、花牌计入、88 番 7 种/合计 82、推荐排序、吃碰无摸牌形态）。
- **UI**：`HandAssistant.tsx`（助手条：`hand-assistant`、`assistant-status`、`assistant-waits`/`assistant-wait-*`、`assistant-ukeire`、`assistant-recommend`/`-detail`、`assistant-flowers`、`assistant-min-fan`、`assistant-fan-table-button`）；`FanTableDialog.tsx`（`fan-table-dialog`、`fan-table-close`、`fan-table-summary`、`fan-table-total`、`fan-group-*`，Esc/遮罩/焦点陷阱）；`TableView` `useMemo` 计算助手（仅 `playing`）、手牌 `data-recommended`/`hand-tile--recommended` 角标、`ActionBar` `highlightHu` → `action-btn--hu-pulse`（reduced-motion 禁用）、菜单 `fan-table-button`；`table-redesign.css` 助手/番型表/角标/可胡脉冲/移动横屏紧凑样式。
- **测试**：AI 5 例；`onlineRoomController.test.ts` +3（随机延迟区间、非法配置、默认 1000–10000 区间）；`apps/web/tests/localRoom.test.ts` +2（1s 延迟与销毁取消、非法选项）；`e2e/hand-assistant.spec.ts`（桌面+844×390+667×375 助手/番型表/桌面牌河≥30px/移动不溢出 3 通过；菜单入口桌面 1 通过；跳过 4）；全量 E2E 其余回归通过。

### 7.2 质量门结果

- `pnpm check`：format/ESLint/typecheck 通过；Vitest **38 个文件 / 376 个测试全绿**。
- `pnpm build`：通过；worker 75.51 kB、CSS 55.20 kB、主包 667.21 kB / gzip 202.83 kB。
- `pnpm test:e2e`：**112 项，57 passed / 55 skipped / 0 failed**。
- 桌面/移动截图人工自查：桌面牌河/副露/花牌明显放大；手机横屏助手两行紧凑、手牌与操作栏不溢出；推荐角标与助手文案清晰。

### 7.3 已知边界

- 人机延迟仅影响节奏，不改变决策；真人 20s 出牌/15s 响应计时独立；人机响应最迟 10s 在 15s 响应窗口内。
- 助手番数预估按点和保守口径（不含自摸 1 番），听牌剩余张数为可见信息上限，实际以结算为准；助手不自动出牌/胡牌，不读取隐藏信息。
- 本地/在线默认延迟 1–10 秒；Vitest 0、Playwright 20–60ms；如需线上调快可设 `BOT_DELAY_MIN_MS`/`BOT_DELAY_MAX_MS` 与 `VITE_BOT_DELAY_*` 后重启/重建。
- 手机横屏助手条占用约 30–44px，已压缩但信息较多时仍为两行；极端小屏可能略显紧凑。
- 待用户 Railway 重新部署后人工验收：人机节奏 1–10s、桌面公开牌尺寸、助手/胡牌提示/推荐/番型表。
