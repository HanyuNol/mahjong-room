# 功能规格：对局回放（FR-11）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实浏览器回放/导出人工确认　·　关联 PRD：FR-11　·　分支：feature/match-replay
> 归属阶段：P2　·　依赖：FR-01/02（确定性 `createGame`/`applyAction`/`getPlayerView`/结算）、FR-03（房间/庄家轮转）、FR-04/06（本地房间/UI）、FR-09（本地存档/续局与 IndexedDB 模式）　·　下游：无

## 1. 背景与目标

本地单机模式已具备确定性规则内核（同 `seed` + 初始庄家 + 同一动作序列得到同一 `GameState` 与结算）与本地结算摘要记录，但结算后只保留公开摘要，无法逐步复盘“哪一步打了什么、怎么走到结算”。FR-11 为**本地单机（1 真人 + 3 人机）**增加对局回放：每局开始时记录种子/庄家/初始座位与规则，之后记录每个成功动作（真人 + 人机），结算后保存为版本化回放记录；玩家可在大厅打开“对局回放”列表，逐步前进/后退或自动播放整局，查看每一步的牌桌/手牌/阶段与最终结算，并把回放导出为 JSON 文件；刷新/重开（含 FR-09 续局）不丢失进行中的回放采集。在线房间回放（服务端持久化/观战式回放）不在本 FR 范围，留待后续需求。

## 2. 需求（要什么）

### 2.1 回放采集与数据模型

- **采集范围**：本地房间每次 `startGame` 开始一局时创建进行中回放草稿；每次成功应用的动作（真人 `submitHumanAction` 与人机动作）按实际顺序追加 `{ seat, action }`；结算时最终定为一条完整回放记录并写入回放存储，恰好一局一条（恢复 `settled` 不重复写入）。
- **重建所需字段**（全部为可序列化 JSON）：
  ```ts
  interface ReplayAction {
    seat: SeatIndex;
    action: Action;
  }
  interface LocalReplayRecord {
    replayVersion: 1;
    id: string; // 唯一标识（默认 crypto.randomUUID/安全回退；测试可注入）
    playedAt: string; // ISO 8601（结算/记入时间，来自 now()）
    round: number; // 房间局号
    humanSeat: SeatIndex;
    ruleConfig: RuleConfig; // 开盘时房间规则配置副本
    seed: number; // 本局种子（由本地 session 的 seedFactory 生成）
    dealerSeat: SeatIndex; // 本局初始庄家（= 开局时 nextDealerSeat）
    seats: LocalPublicSeats; // 开盘时公开座位快照（昵称/人机难度）
    actions: ReplayAction[]; // 按发生顺序的全部成功动作
  }
  ```
- **重建一致性**：回放重建仅使用 `createGame(record.ruleConfig, record.seed, record.dealerSeat)` + 顺序 `applyAction(state, action.seat, action.action)`；每一步结果与记录一致，结束时 `state.phase === 'ended'` 且可得到 `settlement` 与 `revealedHands`。种子/动作日志仅保存在本地回放存储/导出文件，**不得**进入 `LocalRoomSnapshot`（现有快照/TileFace/在线协议不变）；`LocalMatchRecord` 摘要保持现有字段与 `localStorage` 键不变。（FR-13 起 `record.ruleConfig` 接受合法规则预设组合并在列表/播放器展示规则标签；`LocalMatchRecord` 增加可选 `ruleConfig`，旧记录缺省按标准国标展示；`replayVersion` 仍为 1。）
- **FR-09 续局兼容**：进行中的回放草稿随本地存档保存（`LocalSaveRecord` 增加可选 `replayDraft` 字段，`saveVersion: 1` 向后兼容；旧存档无该字段时恢复后本局不补录回放，下一局正常采集）；刷新/重开后继续采集动作直到结算；恢复 `settled` 不重复写入回放。存档损坏/写入失败不阻塞主流程。
- **存储**：IndexedDB 独立数据库 `mahjong-replays`（版本 1）/ 对象仓库 `replays`（`keyPath: 'id'`），记录版本 `replayVersion: 1`；最多保留最近 **50** 条（按 `playedAt`/写入顺序淘汰最旧）；默认浏览器 `indexedDB`，支持注入 `ReplayStore` 便于单测（`saveStore`/`replayStore` 可在 `LocalRoomOptions` 注入；`replayStore: null` 禁用回放采集/存储）；任何存储异常静默降级、不影响牌局与本地摘要记录；多标签页按最后写入为准。

### 2.2 回放查询、校验与导出（纯函数/存储 API）

```ts
interface ReplayStore {
  list(): Promise<unknown[]>; // 新到旧或任意顺序，由解析层校验/排序
  load(id: string): Promise<unknown>;
  save(record: LocalReplayRecord): Promise<void>;
  clear(): Promise<void>;
}
function parseReplayRecord(raw: unknown): LocalReplayRecord | null; // 严格校验字段/版本/动作形状
function replayStepCount(record: LocalReplayRecord): number; // actions.length（步骤 0 = 开局）
function replayStateAt(record: LocalReplayRecord, step: number): GameState; // 0..actions.length，逐步 applyAction 校验
function verifyReplayRecord(record: LocalReplayRecord): boolean; // 完整重放成功且 ended/结算可读
function serializeReplayExport(record: LocalReplayRecord): string; // JSON 字符串（含 replayVersion）
function listLocalReplays(store?: ReplayStore | null): Promise<LocalReplayRecord[]>;
function clearLocalReplays(store?: ReplayStore | null): Promise<void>;
```

- 校验：字段/类型/枚举（`ruleConfig` 默认 P1 口径、`seat`、`action` 形状）、`replayVersion === 1`、`actions` 长度合理上限（防止异常大记录）；`replayStateAt` 对每一步调用 `getLegalActions`/`applyAction` 校验，非法动作/重建不一致抛 `Error` 由 UI 显示“回放记录损坏，无法播放”；无/未知版本/损坏记录在列表/加载时忽略并安全降级（可清理损坏项，不崩溃）。
- 导出：`serializeReplayExport` 返回格式化 JSON（包含 `replayVersion`、元信息、`seed`、`dealerSeat`、`ruleConfig`、`actions`；可选包含结算摘要）；浏览器端点击“导出”以 `Blob` + `<a download="mahjong-replay-<round>-<id>.json">` 触发下载；不提供导入/在线分享/云端上传（导出内容由用户自行保管）。
- 列表排序：按 `playedAt` 新到旧，最多 50 条；`clearLocalReplays` 清空当前存储（页面内二次确认）；单条记录支持“导出”，不做单条删除（或清理全部）。

### 2.3 回放界面与交互

- **入口**：本地大厅头部新增“对局回放”按钮（`data-testid="replays-button"`，与“对局记录”并列，不改变本地记录面板）；打开 `ReplaysDialog` 列表（空状态“还没有对局回放”，提示完成一局后生成），每条展示：时间、局数、结果（和牌/流局/和牌方式）、四家座位昵称/人机难度、动作步数、查看回放/导出按钮；列表支持清空回放（`replays-clear` + 页面内二次确认 `replays-confirm-clear` / `replays-cancel-clear`），Esc 关闭，重新打开刷新列表；加载异常/损坏记录安全降级。
- **回放播放器**：点击查看打开全屏/模态只读牌桌（复用现有牌桌视图组件与 `viewModel` 派生；不引入新状态库/路由）：
  - 默认从第 0 步（开局，庄家自动摸牌后的状态）开始，显示与原始对局一致的牌桌信息（四方座位/副露/弃牌/花牌区/牌墙/分数/局数），使用该记录的 `humanSeat` 视角（自己的手牌可见、对手手牌隐藏，与真实对局一致）；最终步展示结算面板（可查看番种/分数/公开手牌），**不显示**可操作动作按钮，点击手牌/吃碰杠胡/出牌/回大厅/离开房间等交互全部禁用或隐藏（纯只读）。
  - 控制栏：`上一步`（`replay-prev`）、`播放/暂停`（`replay-play`/`replay-pause`）、`下一步`（`replay-next`）、`回到开头`/`跳到结算`（可选）、进度滑块（`input[type=range]`，+ `replay-step-label` 显示“第 X / Y 步”），键盘可达（Space/Enter 激活按钮、左右方向键可选切步）；自动播放间隔约 600–800ms，步进到末尾/结算自动暂停；`prefers-reduced-motion` 下遵循简单步进（无额外过渡动画）；桌面与 667×375/844×390/915×412 横屏下控制栏与牌桌不溢出、触控目标 ≥44×44 CSS px；加载重建/损坏记录显示中文提示并可返回列表。
  - 播放器提供“导出”按钮（`replay-export`）导出当前记录；“返回列表”/关闭按钮（`replay-close`）回到回放列表或大厅；不自动改本地对局摘要、不写在线房间状态。
- 既有本地大厅/牌桌/结算/记录、在线房间、FR-09 存档恢复行为与 `data-testid` 保持兼容；新增 UI 仅在本地模式显示，联机模式下不出现回放入口。

### 2.4 不在本 FR 范围

- 在线房间回放/服务端持久化动作日志/云端回放分享/跨设备观看；账号/登录（FR-14）。
- 回放导入 JSON、回放编辑/裁剪/合并、视频/GIF 导出、逐帧动画特效、AI 复盘评分/提示（可后续单独需求）。
- 观战/直播、聊天语音、PWA/Service Worker/音效教程（FR-12）、规则变体（FR-13）。
- 修改现有 `LocalMatchRecord`（`localStorage` 摘要）字段或在线 `PlayerView`/协议隐藏信息边界；回放采集/重建只发生在本地单机模式。

## 3. 设计（怎么做）

- 新增 `apps/web/src/local/replay.ts`：`LocalReplayRecord`/`ReplayAction`/`ReplayStore` 类型与 `REPLAY_VERSION = 1`、`parseReplayRecord`、`replayStepCount`、`replayStateAt`、`verifyReplayRecord`、`serializeReplayExport`（纯函数，依赖 `@mahjong/core` 的 `createGame`/`applyAction`/`getPlayerView` 与 `@mahjong/room` 类型）。
- 新增 `apps/web/src/local/replayStore.ts`：IndexedDB 数据库 `mahjong-replays`（版本 1）对象仓库 `replays`（`keyPath: 'id'`）适配器（懒打开、put/get/getAll/clear、错误降级、最多 50 条在保存时按 `playedAt`/写入顺序清理最旧）；`resolveReplayStore(replayStore?: ReplayStore | null)` 与 FR-09 `resolveSaveStore` 同风格（Node/无 `indexedDB` 返回 `null`；`null` 禁用）。
- 扩展 `apps/web/src/local/types.ts`/`session.ts`：
  - `LocalRoomOptions` 增加 `replayStore?: ReplayStore | null`、可选 `replayIdFactory?: () => string`；`LocalSaveRecord` 增加可选 `replayDraft?: ReplayDraft`（`ReplayDraft` 含 `id`、`startedAt`、`seed`/`dealerSeat`/`ruleConfig`/`seats`/`humanSeat`/`actions`，与最终记录同构、无结算摘要）；`parseLocalSave` 兼容旧存档（无 draft 返回无 draft，有则严格校验）。
  - `startGame` 成功时创建 `replayDraft`（`id=replayIdFactory()`、`dealerSeat = room.nextDealerSeat` 开局前值/`game.dealerSeat`、`ruleConfig`/`seats` 副本、`humanSeat`、`seed`、`actions: []`、`playedAt: new Date(now()).toISOString()`）；`submitHumanAction` 与 `tryApplyBotAction` 成功应用后追加 `{ seat, action: cloneJson(action) }`（确保真人/人机所有成功动作顺序完整、失败/回退不追加）；结算时在 `refreshSnapshot` 记录摘要处一并把完整 `LocalReplayRecord` 写入 `replayStore`（含 `settled` 校验；异步错误静默），并从存档草稿清除以防止恢复重复写入；每局最多写一条。
  - `refreshSnapshot` 触发保存时把进行中 `replayDraft` 写入 `LocalSaveRecord.replayDraft`（旧存档无草稿且恢复 `playing` 时 `replayDraft=null`，该局不补录、不阻塞）。
  - 恢复进行中：`loadLocalRoom` 恢复 `replayDraft` 后继续追加动作；恢复 `settled` 不写回放；新开下一局重置草稿。
- 扩展 `apps/web/src/App.tsx`/`LocalGame`/大厅 UI：本地大厅新增 `onOpenReplays` + `ReplaysDialog`（新组件 `apps/web/src/ui/ReplaysDialog.tsx`）与回放播放器（`ReplayPlayer.tsx` 或复用 `TableView` 的只读模式；`TableView` 可加 `readOnly`/`replaySnapshot` 支撑，禁用交互但保留布局；若复用成本高则使用共享 `SeatPanel`/`ActionBar`/`SettlementPanel`/`viewModel` 组件组装只读牌桌）。列表/播放器纯函数格式化复用 `viewModel`（时间/结算/座位展示）。
- 测试策略：
  - **Web 单测**（`apps/web/tests/replay.test.ts` 等）：采集记录（含人机/真人多步、结算后一条、下一局独立）；`replayStateAt` 从第 0 步到结算逐步重建并与真实对局快照/`PlayerView`/`settlement` 一致；非法动作/损坏/未知版本/超大动作数解析拒绝并安全降级；`serializeReplayExport` 形状；内存 `ReplayStore` 列表排序/上限 50/清空/异常降级/`replayStore:null`；FR-09 存档含 `replayDraft` 时刷新/重开续局继续录完整局并可重建、旧存档无草稿不崩且下一局可录、恢复 `settled` 不重复写回放；`LocalRoomSnapshot` 不含 seed/actions 字段。
  - **Playwright E2E**（`e2e/local-replay.spec.ts`，桌面 + 844×390 手机横屏）：完成一局后在本地大厅看到“对局回放”入口与记录；打开回放播放器逐步前后切换/自动播放至结算；中途刷新数据仍在；导出下载文件（校验文件名/JSON 可解析含 replayVersion/actions/seed）；空状态与清空二次确认；无横向溢出/页面错误；既有本地 4 视口/在线 FR-07/08/09/10 用例回归。
  - **回归与质量门**：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿；文档同步。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）；确认后更新 PRD FR-11 状态/验收、范围规则（P2 放开 FR-11，仍禁止 FR-12~14）与架构规则。
- [x] `apps/web/src/local/replay.ts` / `replayStore.ts`：回放记录/草稿类型、严格校验、`replayStateAt`/`verifyReplayRecord`/导出序列化、IndexedDB `mahjong-replays/replays` 存储（50 条上限/错误降级/注入）。
- [x] `session.ts`/`types.ts`/`index.ts`/`save.ts`：回放草稿采集（开局/真人/人机动作/结算写一条/防重）、FR-09 存档可选 `replayDraft` 兼容与恢复、`replayStore:null`/异常降级、导出 `listLocalReplays`/`clearLocalReplays`。
- [x] UI：本地大厅“对局回放”入口 + `ReplaysDialog` 列表/空状态/清空二次确认/导出；只读回放播放器（复用牌桌组件/视图模型、步进/播放暂停/滑块/结算展示/禁用交互/响应式/键盘）。
- [x] 单测（采集/重建/校验/存储/续局兼容/导出/隔离）与 E2E（桌面 + 手机横屏播放/刷新/导出/清空/回归）。
- [x] 文档同步：PRD、API（回放类型/API/存储键/导出格式）、ARCHITECTURE（本地回放模块/数据流/边界）、OPERATIONS（IndexedDB `mahjong-replays`、清除站点数据/排障）、README、CHANGELOG、`local-room.md`/`local-save-resume.md` 边界说明、范围/架构规则、本规格勾选；跑质量门并写 `.tmp/acceptance-fr11-2026-12-17.md`，提交用户验收。

## 5. 验收标准

1. **完整采集**：本地每局从 `startGame` 到结算记录所有成功动作（真人 + 人机，含吃碰杠胡/过/自摸/暗杠/补杠）及 `seed`/`dealerSeat`/`ruleConfig`/初始 `seats`/`humanSeat`；每局结算后恰好生成 1 条 `replayVersion: 1` 回放记录；失败/非法动作不进入日志；`LocalMatchRecord` 摘要与 `LocalRoomSnapshot` 字段/隐藏信息边界不变。
2. **确定性重建**：`replayStateAt(record, step)` 对 0..actions.length 每步重放成功、返回的状态与原始对局逐步一致，最终 `ended` 的 `settlement`/`revealedHands`/分数与原对局一致；同记录多次重建结果相同；非法/损坏/未知版本记录被拒绝并显示中文错误，不崩溃。
3. **存储与导出**：IndexedDB `mahjong-replays/replays` 保存/列出/读取/清空与 50 条上限/排序/异常降级正常；`replayStore:null` 禁用；导出 JSON 含 `replayVersion`、回放字段与动作序列且格式稳定，浏览器可下载文件；不提供任何在线上传/分享。
4. **FR-09 续局兼容**：进行中刷新/重开恢复后继续采集并在结算后生成完整可重建回放；旧存档（无 `replayDraft`）可正常恢复，下一局正常采集；恢复 `settled` 不重复写回放；存档/回放存储异常不阻塞游戏。
5. **回放 UI**：本地大厅有“对局回放”入口与空状态；列表显示摘要/步数/座位/结果；播放器只读显示每步牌桌并逐步/自动播放到结算，步进/播放暂停/滑块/键盘/触控与安全区/移动横屏正常、无横向溢出、不出现可操作动作按钮；刷新后回放仍在；清空需页面内二次确认；联机模式不出现回放入口。
6. **质量门与文档**：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿；既有本地/在线/FR-09/FR-10 回归通过；文档同步；无 FR-12~14 占位。
7. **人工确认（需用户）**：在真实浏览器完成本地一局后打开回放逐步/自动播放并导出 JSON，确认与自己对局过程一致、移动横屏可用；该人工确认不替代自动化。

## 6. 风险 / 待定（请在审核时提出修改）

1. **范围先做本地单机**：FR-11 只做本地单机（1 真人 + 3 人机）回放；在线房间回放（服务端内存无持久动作日志、客户端不掌握种子）不在本 FR 范围，需要时另立需求/ADR。是否接受？
2. **回放记录含种子与完整动作日志**：仅保存在本机 IndexedDB/用户主动导出 JSON，不进入快照/DOM/在线协议/日志；导出文件含 `seed`/`actions` 可被别人重放查看（用户主动导出）。是否接受？
3. **存储与保留策略**：独立 IndexedDB `mahjong-replays/replays`、最多 50 条、只支持清空全部与单条导出、不支持导入/单条删除/云端；`replayStore:null` 可禁用；存储异常静默降级。是否接受？
4. **FR-09 存档兼容**：`LocalSaveRecord` 增加可选 `replayDraft`（`saveVersion` 仍为 1；旧存档无该字段时恢复后本局不补录、下一局正常采集）以避免版本迁移；回放草稿随存档增加少量体积。是否接受？
5. **回放 UI 形态**：大厅新增“对局回放”按钮与独立列表/播放器（不复用 RecordsDialog 的 `record-item` 列表）；播放器使用 `humanSeat` 视角（不展示对手暗牌）、步进/自动播放/滑块/导出；最终步复用结算展示；不提供多视角切换/笔记/分析。是否接受？
6. **后续顺序**：FR-11 审核通过并实现后，继续按 FR-12 PWA 与体验完善 → FR-13 规则变体 → FR-14 账号/云端/匹配逐个起草规格并过审核闸（FR-14 先拆子项）。是否按此推进？

## 7. 实现与自验收记录（2026-12-17）

- **实现落点**：
  - `apps/web/src/local/replay.ts`：`parseReplayRecord`/`parseReplayDraft` 严格校验（JSON 克隆、`replayVersion===1`/`startedAt`/`playedAt`、id、round、humanSeat、P1 默认 `ruleConfig`、seed 整数、dealerSeat、四座公开座位含 easy/normal/hard、动作形状与 `<=5000` 步上限）；`replayStateAt`/`buildReplayStates`（仅 `createGame(ruleConfig, seed, dealerSeat)` + 顺序 `applyAction` 重建并校验每步非法动作）；`verifyReplayRecord`（必须 `ended` 且有结算）；`replayFinalSettlement`、`serializeReplayExport`（格式 JSON + 末尾换行）、`replayFileName`（`mahjong-replay-<round>-<sanitized id>.json`）、`listLocalReplays`（解析/跳过损坏/按 `playedAt` 新到旧/最多 50/异常 `[]`）、`clearLocalReplays`；`createReplayId` 默认 `crypto.randomUUID` 安全回退。
  - `apps/web/src/local/replayStore.ts`：独立 IndexedDB `mahjong-replays`（version 1）/ 对象仓库 `replays`（`keyPath: "id"`），懒打开、`list/load/save/clear`、保存后按 `playedAt` 淘汰超过 50 条的最旧记录；`resolveReplayStore`（Node 无 `window/indexedDB` 返回 `null`、`null` 禁用）；错误转 reject 由上层静默降级。
  - `types.ts`/`constants.ts`/`save.ts`：新增 `ReplayAction`/`ReplayBase`/`LocalReplayRecord`/`ReplayDraft`/`ReplayStore`、`LocalReplayRecord.replayDraft?`；`LocalRoomOptions.replayStore?`/`replayIdFactory?`；`parseLocalSave` 兼容旧存档并在 `replayDraft` 出现时校验（必须为 `playing` 存档、回合/真人座位一致，否则视为损坏）。
  - `session.ts`：`startGame` 创建草稿（id、startedAt、round、humanSeat、ruleConfig、seed、dealerSeat=开局 `game.dealerSeat`、公开座位、actions=[]）；`submitHumanAction` 与 `tryApplyBotAction` 成功应用后（状态刷新前）追加 `{seat, action}`，失败不追加；`refreshSnapshot` 进入 `settled` 时把完整记录（playedAt=结算时 now）写入 `replayStore` 并清空草稿/存档草稿（恢复 settled 不重复写；异步错误静默）；`requestSave` 在草稿存在时写入 `replayDraft`；`loadLocalRoom` 仅恢复 `playing` 且回合/真人座位匹配的草稿，旧存档无草稿时本局不补录、下一局正常采集；`returnToLobby` 清空草稿；`LocalRoomSnapshot`/在线协议保持不含 seed/动作日志。
  - UI：`App.tsx` 本地 `LocalGame` 增加回放弹窗状态；`LobbyView` 本地头部新增“对局回放”按钮（`replays-button`，联机模式不渲染）；`ReplaysDialog`（加载态/空状态/最新在前/结果/座位难度/动作步数/查看/导出/清空二次确认/Esc/焦点）；`ReplayPlayer` 只读牌桌（复用 `SeatPanel`/`SettlementPanel`/`TileFace`/`viewModel`，`humanSeat` 视角，无 ActionBar/动作按钮；上一步/播放暂停/下一步/进度滑块/步数标签/导出 JSON/返回列表，700ms 自动播放到末尾暂停，结算步隐藏返回/解散操作）；`replayDownload.ts` 使用 Blob + `<a download>` 导出；新增相关 CSS（`.replay-player`/`.replay-controls`/滑块等，手机横屏安全区与 ≥44px 按钮）。
  - 测试：新增 `apps/web/tests/replay.test.ts`（6 用例：整局采集/逐 step 重建与原快照/结算一致、恢复 settled 不重复写、导出/文件名/损坏校验、列表排序/上限 50/损坏跳过/清空/异常、存储异常不影响牌局、FR-09 进行中草稿续录完整回放、旧存档无草稿不补录且下一局正常采集）；新增 `e2e/local-replay.spec.ts` + `e2e/replayHelpers.ts`（桌面 + 844×390 真实 IndexedDB：完成整局→列表→播放器→步进/滑块/播放暂停→结算→下载 JSON 校验→刷新持久化→清空二次确认）；在线 E2E 增加联机大厅不显示回放入口断言；修复 FR-08 无效令牌测试的旧页面 sessionStorage 写入竞态（使用 `addInitScript`）。
- **自动化结果**：`pnpm check` 全绿（**30 个测试文件 / 293 个测试**）；`pnpm build` 成功（Worker 75.22 kB、CSS 27.68 kB、主包 603.66 kB / gzip 185.82 kB、42 张牌面保留）；`pnpm test:e2e --reporter=line` **52 项：30 passed / 22 skipped**（新增本地回放用例在桌面 + 844×390 通过，其余两个手机工程跳过；全部既有本地/在线用例回归通过）。
- **人工验收建议**：在真实浏览器完成一局本地对局→点击大厅“对局回放”→逐步/自动播放到结算确认与对局一致→点击“导出 JSON”确认下载文件可解析→刷新后回放仍在→清空回放确认二次确认与空状态→手机横屏确认布局与触控可用；联机模式不出现回放按钮。
- **已知边界**：仅本地单机（不含在线回放/云端分享/导入/单条删除）；回放记录含 seed/完整动作日志，仅存本机 IndexedDB 与用户主动导出的 JSON，不进入快照/DOM/在线协议；旧存档无 `replayDraft` 时当前局不补录；IndexedDB 异步写入在结算后立即刷新且事务未完成的极短窗口可能丢失回放；多标签页按最后写入为准。
