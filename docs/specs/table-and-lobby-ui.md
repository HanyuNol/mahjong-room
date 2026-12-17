# 功能规格：牌桌与大厅界面（FR-06）

> 状态：已确认（2026-12-17 用户确认规格通过）· 实现完成并通过自动化自验收，待用户验收与真机人工确认　·　关联 PRD：FR-06　·　分支：feature/table-and-lobby-ui
> 归属阶段：P1（MVP）　·　依赖：FR-01/02（144 张含花牌规则/82 番结算，ADR-0009）、FR-03（房间状态机）、FR-04（本地房间运行时/昵称与记录存储）、FR-05（AI/Worker 消息）　·　下游：FR-07/08（在线房间复用同一套 UI 组件与视图模型）

## 1. 背景与目标

把当前占位首页替换为**可实际游玩的纯网页本地单机界面**：1 名真人 + 3 个人机，标准国标 144 张含 8 花牌与补花、82 番结算；大厅可改昵称（本机记住）、自选座位、补/删人机、调整难度并开局；牌桌可看自己的手牌/副露/弃牌、四家公开花牌区与对手公开信息、牌墙剩余与分数，完成选牌出牌、吃/碰/杠/胡/过；结算可看番型明细（含花牌分）、分数变化与公开手牌，并可回大厅再开下一局；大厅可查看/清空本地对局记录。牌面整套采用 `zddd312/mahjong-tiles` 的 42 张 PNG（34 普通牌 + 8 花牌，M+ 许可，见 ADR-0009）。

桌面浏览器与手机横屏浏览器共用同一份 Web 构建。FR-06 只接线本地会话（`apps/web/src/local` 的 `LocalRoomSession` 与真实 Web Worker），但组件与视图模型按“只依赖快照 + 命令回调”的边界组织，供 FR-07/08 在线房间复用；**不实现在线入口、房间码/链接、联机传输、重连或任何在线占位按钮**。

## 2. 需求（要什么）

### 2.1 信息架构与视图流转

- 单页应用，直接以**本地大厅**作为首页（替换当前“工程骨架已就绪”占位内容），不额外做空标题页。
- 视图分组：
  - **大厅 `LobbyView`**：品牌标题、昵称编辑、4 个座位卡、人机难度选择/补满空位/开始按钮、对局记录入口。
  - **牌桌 `TableView`**：顶栏局况、四方座位/副露/牌河、中央牌墙/风盘信息、自家手牌与操作栏；`settled` 时展示结算面板（可覆盖牌桌层）。
  - **对局记录 `RecordsDialog`**：从大厅打开的模态/抽屉列表，支持查看摘要与清空。
- 状态流转由 `LocalRoomSession` 快照驱动：`lobby → playing → settled → lobby`；不需要路由库；FR-06 交付时刷新页面回到新大厅（P2 FR-09 已实现 IndexedDB 本地存档与刷新/重开恢复，见 [`local-save-resume.md`](local-save-resume.md)；UI 组件与 `data-testid` 保持兼容，不新增存档按钮/提示）。

### 2.2 视觉方向与设计令牌（对齐 `frontend-design` 技能）

- **主题概念：“牌馆夜桌 / 墨绿漆桌与骨白牌面”**——从麻将本身出发的材质感，而不是通用 SaaS 卡片或暖米色+陶土橙模板：
  - 底色/桌面：深松墨绿漆面 `--jade-950: #08251F`、`--jade-900: #0C332B`、`--jade-700: #145043`（桌面中心略亮、四周渐暗）。
  - 牌面：骨白 `--bone-50: #F7F0DF`、`--bone-100: #EDE1C8`，牌面文字/刻线墨色 `--ink-900: #17211D`。
  - 强调：朱砂红 `--cinnabar: #C64B36`（胡/危险强调/印章感标记）、黄铜 `--brass: #C9A25B`（牌墙刻度/分数/细线）、薄荷绿 `--mint: #6FC3A7`（焦点/可操作状态），语义色满足对比度。
  - 牌张**采用 `zddd312/mahjong-tiles` 的 42 张 PNG**（`tiles/` 下 272×360 透明带牌身；文件名 `1m..9m/1p..9p/1s..9s/z1..z7/f1..f8` 映射到本项目 `m1..s9/z1..z7/f1..f8`；花牌 `f1` 春、`f2` 夏、`f3` 秋、`f4` 冬、`f5` 梅、`f6` 兰、`f7` 竹、`f8` 菊）作为静态本地资源随 Web 构建打包，离线可用；不运行远程图片请求。牌背由本项目用 CSS/SVG 自绘。配色沿用牌面墨色/朱红/松绿（`#000000`、`#801820`、`#005028`）与象牙牌面，和深松墨绿牌桌协调；须在 `THIRD_PARTY_NOTICES.md` 保留 M+ 字型授权条款全文、仓库链接与上游来源（`lietxia/mahjong_graphic`、`I.Mahjong` / GL-MahjongTile）。
  - 字体只使用系统中文栈：标题/门风/结算标题用宋体类（`"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif`），界面与数字用黑体类（`"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`）；分数用等宽数字（`font-variant-numeric: tabular-nums`）。不引入远程字体/CDN。
  - 记忆点集中在一处：牌桌中央的**风盘/牌墙刻度**（显示剩余牌数、局数、庄家方位与当前行动提示），周围保持克制；不使用无意义渐变、毛玻璃卡片堆叠、编号装饰或全大写 eyebrow 标签。
- 文案：简体中文、主动语态、按钮文字即结果（“保存昵称”“补入人机”“开始对局”“出牌”“回大厅”“清空记录”）；错误信息直接来自 `RoomRuleError.message` 并明确可操作。

### 2.3 大厅视图

- **昵称编辑**：显示当前快照中真人昵称；输入框 + “保存昵称”按钮（Enter 也可提交）；调用 `session.setNickname(name)`；成功后更新快照并写入本机；非法昵称（空/超长/控制字符）显示中文错误；`playing`/`settled` 不显示编辑控件（大厅锁定）。刷新页面后从本机读取已保存昵称。
- **4 个座位卡**：展示座位 1–4（对应逻辑 `SeatIndex 0..3`）、占用者（空座 / 我·房主 / 人机 + 难度）、下一局门风/庄家提示（首局庄家座位 0；`nextDealerSeat` 轮庄后更新）。逻辑座位号/门风始终可见，不因 UI 旋转而混淆。
- **选座**：真人当前在空座/初始座位；点击另一个**空座**调用 `session.selectSeat(seat)` 换座（旧座变空，房主标记跟随）。“补入人机”等操作不得在已占座位生效，错误以中文提示。
- **人机管理**：
  - 显式显示当前选择的**人机难度**（`简单` / `普通`，不使用 `hard` 或任何 P2 占位）；空座卡提供“补入人机”（使用当前所选难度），空位较多时提供“补满剩余人机”按钮（按钮文案/提示明确当前难度，不偷偷替用户决定难度）。
  - 人机座位显示难度，可切换难度（调用 `setBotDifficulty`）或“清空”变回空座（`clearBot`）；至少保留 1 名真人（本会话固定）。
  - 初始可先选座再补人机；若已补满人机后想换座，可先清空目标座再换座（交互上要有可达路径，不隐藏规则）。
- **开始对局**：`开始对局` 按钮仅在 4 座全满时可点击（否则 `disabled` 并显示提示“还差 N 个座位，请补人机”）；点击调用 `session.startGame()`，成功后进入牌桌；失败（如 `CANNOT_START`）以中文错误横幅提示。
- **对局记录入口**：顶栏/大厅头部“对局记录”按钮打开 `RecordsDialog`。

### 2.4 牌桌视图与操作

- **座位与隐藏信息**：
  - 以真人座位为下方基准旋转显示：逻辑偏移 `(seat - humanSeat + 4) % 4` 依次映射下/右/上/左；每个座位卡显示座位号、昵称、人机难度（若是人机）、门风、庄家标记、实时分数与当前行动高亮。
  - 自己的手牌按点数排序显示，`drawnTile` 与手牌分开展示（右侧留空隙）；自己副露/明杠/暗杠按 `MeldView` 展示（自己的暗杠牌面可见）。
  - 四家公开花牌区 `playerView.flowers` 各自展示（`f1..f8` 对应牌面，按座次排列，带“花牌”/数量与 1 番/张提示）；花牌不属于手牌/副露/弃牌区，未摸出的花牌不显示（只计入 `wallRemaining`）。
  - 对手/对家仅展示昵称、难度、分数、门风/庄家、公开花牌区、公开副露（吃/碰/明杠/补杠牌面；他人暗杠显示 4 张牌背）、公开弃牌；**绝不渲染对手暗牌牌面或任何未公开信息**（UI 只消费 `PlayerView`）。
  - 牌河按座位分区展示弃牌（保留 `Discard` 顺序），最后一张弃牌有视觉强调；顶栏/中央风盘展示局数 `round`、庄家、圈风、牌墙剩余 `wallRemaining` 与当前阶段（“轮到你”“人机行动中”“等待响应”等由快照派生）。
- **出牌交互**：
  - 仅当 `snapshot.awaitingHuman` 且 `playerView.phase === "discard"` 时可选牌；仅 `legalActions` 中 `discard` 对应的牌可点击（非法牌置灰/不可选）。
  - 点击手牌选中（牌张上浮 + 选中态/`aria-pressed`），再次点击取消；选中后“出牌”按钮启用；点击“出牌”调用 `session.submitHumanAction({ type: "discard", tile })`；成功后清空选中态并等待快照更新。禁止双击重复提交（提交后立即锁定/由快照刷新重置）。
  - 摸牌与手牌视觉区分清楚（例如右侧间距 + 轻量底色/边线），不改变逻辑牌序。
- **响应/自摸/杠操作栏**：
  - 由 `legalActions` 派生按钮，覆盖全部动作类型：
    - `selfHu` / `claim{kind:"hu"}` → “胡”（最高优先级视觉强调）。
    - `claim{kind:"gang"}` → “杠”；`claim{kind:"peng"}` → “碰”；`claim{kind:"pass"}` → “过”。
    - 多个合法 `claim{kind:"chi"}` → 提供每个组合的独立按钮/选项（显示吃的两张手牌 + 被吃的弃牌，如“吃 3-4 万”），提交对应精确 `tiles` 二元组；不得只提交其中一个而丢失其他选择。
    - `selfGang{gangKind:"concealed"}` / `{gangKind:"added"}` → 对应“暗杠”“补杠”按钮（多张可杠时按牌张分别显示）。
  - 人类响应窗口始终等待用户点击，不自动过/不自动胡；“过”按钮始终可用（当 `legalActions` 含 pass）。
  - 非真人回合/人机思考中：操作栏禁用或隐藏并显示“人机行动中…”（带 `aria-live` 状态），不阻塞页面交互；不提供倒计时/托管。
- **错误与提示**：任何会话命令抛出的 `RoomRuleError`（如座位冲突、非法动作、状态不符）在页面顶部/操作区显示中文错误横幅（`role="alert"`，可关闭/下次成功后清除）；不得静默失败或使用阻塞 `alert()`。

### 2.5 结算面板

- `snapshot.status === "settled"` 时展示结算（覆盖牌桌或显式区域）：
  - 结果：自摸/点和/抢杠和/流局；和牌者座位/昵称、和牌张、放炮者（若有）。
  - 番型明细：每个 `fanItems` 的 `name` 与 `fan`（含聚合的“花牌”分项，如 `花牌 2 番`）、`totalFan`、底分 8；分数变化（`settlement.scoreChanges`/`winSettlement.scoreChanges`）与每家结算后累计分数（`playerView.scores`）；下一局庄家 `nextDealerSeat`。
  - 公开手牌：`playerView.revealedHands` 可查看四家手牌（仅 `ended` 后由 `PlayerView` 提供）；暗杠牌种在 `ended` 后已公开。
  - 操作：“回大厅”调用 `session.returnToLobby()`，回到保留座位/人机/昵称/`round`/`nextDealerSeat` 的大厅；随后可再开局（新局 `round` 累加、庄家轮庄）。
  - 结算时对局摘要由本地运行时自动保存到本机；面板可提示“本局已记入本地对局记录”，不显示种子/牌墙/隐藏信息。

### 2.6 对局记录面板

- 从大厅“对局记录”打开模态/抽屉；数据来自 `listLocalMatchRecords()`（默认浏览器 localStorage），最新在前，最多 50 条。
- 每条记录展示（只用 `LocalMatchRecord` 公开摘要）：
  - 时间（`playedAt` 本地化格式）、局数 `round`、结果（和牌/流局）、和牌者座位/昵称与和牌方式（自摸/点和/抢杠和）或“流局”。
  - 番种名称与番数（含“花牌”分项）、总番、每家分数增减与累计分数；4 个座位的昵称/人机难度（来自 `seats` 公开信息）。
  - 不展示/不存储种子、牌墙、手牌、`revealedHands`、动作日志。
- 空状态：“还没有对局记录”，提示完成一局后会保存在本机。
- “清空记录”：使用页面内二次确认（“确认清空”/“取消”，不使用浏览器 `confirm()`）；确认后调用 `clearLocalMatchRecords()` 并立即显示空状态；取消保持原列表。
- 关闭按钮/Esc 关闭；重新打开/新一局结算后展示最新列表；刷新页面后记录仍存在（依赖 localStorage；不可用/损坏时按空列表展示，不崩溃）。
- 记录面板提供测试可定位的语义标签（dialog/标题/列表项/按钮）。

### 2.7 响应式、手机横屏与可用性（P1 硬约束）

- **基准视口**：桌面 `1280×720`（及以上）；手机横屏 `667×375`、`844×390`、`915×412` CSS 像素；竖屏 `390×844` 等仅大厅可用并可纵向滚动。
- 根容器使用 `100dvh`、`viewport-fit=cover`、`env(safe-area-inset-*)` 安全区内边距；禁止页面级横向滚动（`scrollWidth <= clientWidth`），牌桌关键内容（手牌、出牌/响应按钮、顶栏牌墙/局数）不被刘海或底部手势条遮挡。
- **牌张/按钮尺寸**：所有交互目标（手牌、出牌、胡/杠/碰/吃/过、开始、补人机、清空、记录项按钮）点击区域 ≥44×44 CSS px；手牌 14 张在 667×375 横屏内一行完整显示且不溢出（尺寸用 CSS 变量/`clamp()` 随视口缩放，不写死整张牌桌像素宽高）；不依赖 hover 才能发现或触发。
- **对局中竖屏提示**：`playing`（及结算前）在竖屏显示“请横屏游玩”全屏提示并暂停呈现牌桌交互（不要求竖屏打牌）；大厅竖屏可滚动操作。
- **触控与键盘**：点击牌张选中 + 点击“出牌”按钮确认（避免误触直接打出）；关键流程可仅用键盘完成（所有操作使用原生 `button`/`input`，Tab 可达，Enter/Space 触发，`:focus-visible` 清晰样式，手牌按钮带 `aria-label` 如“一万”与选中 `aria-pressed`）；Esc 关闭记录面板。
- **无障碍与动效**：语义化 landmark/heading/button/`role="dialog" aria-modal` / `role="alert"` / `aria-live`；颜色对比满足可读性（牌面/按钮/文字）；尊重 `prefers-reduced-motion: reduce`（移除非必要过渡/上浮动画）；不使用会闪烁的动效；基础选中态/禁用态/简单过渡属于 P1，音效、复杂动画编排、教程不做。
- **性能**：交互到界面反馈 ≤100ms；AI 计算在真实 Web Worker 中运行，主线程不阻塞；UI 不轮询牌局状态，仅由快照订阅驱动。

### 2.8 状态与运行时接线

- App 创建并持有一个 `LocalRoomSession`（`createLocalRoom()`，浏览器默认真实 Web Worker），通过 `useSyncExternalStore(session.subscribe, session.getSnapshot)` 读取稳定快照；**不复制房间/牌局状态到第二份 store**（不引入 Zustand/Redux 等第二真相；如后续 UI 局部状态用 React 本地 state：输入框草稿、选中牌、弹窗开关、提交中/错误提示）。
- 所有命令直接调用 session 方法（`selectSeat`/`fillBot`/`clearBot`/`setBotDifficulty`/`setNickname`/`startGame`/`submitHumanAction`/`returnToLobby`）；错误捕获后映射中文提示；不直接调用 `@mahjong/core` 状态推进入口，不读取完整 `RoomState`/`GameState`。
- 只在 `PlayerView` 上做显示层派生（出牌选项、门风显示使用 `@mahjong/core` 纯函数、结算/记录格式化）；房间/规则/算番合法性仍以 room/core 为真源。
- 卸载时 `session.dispose()`；React 开发态重复挂载不产生僵尸 Worker/重复订阅（创建/销毁成对、幂等）。
- 视图模型辅助函数（如 `getLegalActionButtons(view)`、`getSeatPositions(humanSeat)`、记录/结算显示格式化）做成纯函数，放 `apps/web/src/ui/` 并在 Vitest（Node）中单测。

### 2.9 不在本 FR 范围

- 在线房间创建/加入、房间码/链接输入、在线大厅、实时同步、服务端权威、响应超时、断线重连（FR-07/08；不留在线按钮/占位字段）。
- 本地存档/刷新续局（P2 FR-09，已另行实现，不在 FR-06 范围）、完整回放/动作日志/种子导出（P2 FR-11）、PWA/Service Worker/离线壳、音效/高级动效/新手教程（P2 FR-12）、困难 AI（FR-10）。
- 账号/云端战绩/排行榜/公开匹配（FR-14）；`hard` 难度、规则切换/番表切换（144 张含 8 花牌已是 P1 标准，必须展示）。
- 把现有对局记录能力扩展到云端、跨设备或统计图表。

## 3. 设计（怎么做）

- 目录：`apps/web/src/App.tsx` + `apps/web/src/ui/`：
  - `useRoomSnapshot.ts`：`useSyncExternalStore` 封装 + session 生命周期（App 持有 session，卸载 dispose）。
  - `viewModel.ts`：纯函数：从 `PlayerView.legalActions` 派生操作项（含多个吃法展开、自摸/暗杠/补杠标签）、手牌可出牌集合、座位相对位置、门风/庄家标签、`SettlementResult` 与 `LocalMatchRecord` 展示格式化、时间格式化。
  - 组件：`LobbyView.tsx`、`TableView.tsx`、`SettlementPanel.tsx`、`RecordsDialog.tsx`、`TileFace.tsx`（含自绘纸背 `TileBack`，牌面按 `mahjong-tiles` 42 张 PNG 渲染并映射 `m1 → 1m.png`）、`SeatPanel.tsx`、`ActionBar.tsx`、`StatusBanner.tsx`、`useRoomSnapshot.ts`、`viewModel.ts`、`RoomCommand.ts`；`styles.css` 以设计令牌（CSS 变量）与响应式布局组织，不引入 Tailwind/CSS-in-JS/组件库/图标库/新依赖（React 现有依赖足够）。
  - 主入口 `main.tsx` 保持挂载 `App`；`index.html` 已有 viewport-fit=cover；补充 `theme-color` 与页面标题已在位。
- 测试可定位性：关键控件使用稳定 `data-testid` + 语义角色/文本（如 `lobby-view`、`nickname-input`、`nickname-save`、`seat-0`、`fill-bot-all`、`start-game`、`hand-tile-m1`、`discard-button`、`action-hu`、`action-pass`、`settlement-panel`、`return-lobby`、`records-button`、`records-dialog`、`records-clear`、`records-confirm-clear`、`error-banner`）；不依赖 CSS 类名定位。
- 交互状态机（UI 层）：
  - `selectedTile: Tile | null`：在手牌/快照变化、提交成功、非可出牌状态时清空；只在 `awaitingHuman && phase === "discard"` 生效。
  - `pendingCommand` 可用 React 同步处理（room 命令同步抛错/更新快照），点击后立即清空选中/禁用，防止双击重复提交；错误显示在 `error-banner`，用户关闭或下一次成功命令后清除。
  - 结算后从 `snapshot.playerView.settlement` 渲染；`RecordsDialog` 打开时调用 `listLocalMatchRecords()` 读取一次并在清空后刷新本地列表状态。
- Vite Worker 打包：FR-06 让 `App` 实际导入 `apps/web/src/local`，`new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' })` 由 Vite 自动处理；清理为 FR-04 临时添加的 `vite.config.ts` 显式 `botWorker` 输入（若自动产出 Worker 且无重复资源），确保 `pnpm build` 输出可加载 Worker chunk。
- E2E 策略：新增 `e2e/local-game.spec.ts`（及记录/昵称用例），用可见 UI 驱动完整一局：
  - 用可访问按钮/测试 id 循环：若出现胡按钮优先点胡；响应窗口点“过”（或验证吃/碰按钮存在时选择合法项）；轮到自己出牌时选第一张可出手牌并点“出牌”；直到 `settlement-panel` 出现；人机用 `简单` 难度由 UI 选择以控制时长；设置合理 timeout，不依赖固定种子或固定牌型。
  - 监听 `page.on('worker')`/`page.workers()` 断言真实 Web Worker 在整局中被创建。
  - 桌面与 3 个手机横屏视口各跑一整局本地 1+3，逐项断言无横向溢出、关键控件 boundingBox ≥44×44、关键区域在视口内/安全区；竖屏对局暂停显示旋转提示；大厅竖屏可滚动。
  - 昵称/记录持久化：大厅改昵称→刷新页面显示新昵称；完成一局→打开对局记录看到记录摘要（结果、番种/分数、昵称/难度）→清空并二次确认→刷新页面仍为空。
  - 键盘路径：Tab 聚焦 + Enter 触发昵称保存/选座/补人机/开始/手牌选择/出牌等关键操作；记录面板 Esc 关闭。
  - 现有 `e2e/smoke.spec.ts` 保留适配（`app-root` 仍存在、桌面与手机横屏无横向溢出）。
- 单测：`apps/web/tests/uiViewModel.test.ts` 覆盖动作项派生（胡/杠/碰/多选吃/过/自摸/暗杠/补杠/多候选）、可出牌集合、座位相对位置、门风/庄家/局况文案、结算与记录格式化（与牌张文本）；不引入 DOM 测试环境。

## 4. 任务拆分

- [x] 导入 `mahjong-tiles` 42 张 PNG（34 普通 + 8 花牌）到 `apps/web/public/tiles/` 静态资源，映射 `Tile/FlowerTile` 码到文件名；补 `THIRD_PARTY_NOTICES.md` 的 M+ 许可全文/来源署名；实现牌面组件、牌背与设计令牌。
- [x] 建立 `apps/web/src/ui/` 结构、`useRoomSnapshot` 接线 `LocalRoomSession` 与纯视图模型辅助。
- [x] 实现大厅：昵称编辑/校验/记住、4 座位卡选座、人机难度选择/补入/补满/清空/改难度、开始条件与提示、错误横幅、对局记录入口。
- [x] 实现牌桌：四方布局/座位与门风信息、自己手牌/摸牌/副露、四家公开花牌区、对手公开副露与暗杠牌背、牌河、风盘/牌墙/局数/分数、当前阶段提示。
- [x] 实现操作栏：手牌选中与出牌按钮、自摸/胡/杠/碰/吃（多选项）/过/暗杠/补杠、禁用/思考中状态与重复提交保护。
- [x] 实现结算面板（结果/番型/分数/公开手牌/回大厅/下一庄）与对局记录对话框（列表/空状态/二次确认清空/Esc 关闭/本地持久化读取）。
- [x] 响应式与手机横屏：100dvh/安全区/无横向溢出、667×375 等布局紧凑、≥44px 触控、竖屏旋转提示、键盘可达、`prefers-reduced-motion`。
- [x] Vite Worker 接线与构建清理：App 实际导入本地运行时并验证 `pnpm build` 产出可加载 Worker；移除重复显式 worker 入口。
- [x] 测试：`uiViewModel.test.ts` 12 个纯函数单测；`e2e/local-game.spec.ts` 完整整局（桌面 + 667×375/844×390/915×412）、Worker 创建、昵称/记录持久化、清空确认、键盘、竖屏旋转提示、无溢出/≥44px 检查；适配 smoke E2E。
- [x] 文档同步：PRD FR-06 状态、`docs/API.md`、`docs/ARCHITECTURE.md`、`OPERATIONS.md`、`CHANGELOG.md`、`README.md`、规格勾选与计划进度。
- [x] 跑 `pnpm check`、`pnpm build`、`pnpm test:e2e` 并完成桌面/3 手机横屏浏览器自检，提交用户验收（真机横屏人工验收由用户确认）。

## 5. 验收标准

1. **大厅与昵称**：首页直接显示大厅；昵称输入校验/保存/错误提示正确，刷新页面后昵称保持；4 座位卡显示占用/难度/庄家门风提示；点击空座可换座且房主跟随；补入/补满/清空/改难度调用正确且仅大厅可用；未满座时开始按钮禁用并显示缺口提示；满座后开始进入牌桌；非法命令显示中文错误。
2. **牌桌信息**：以真人视角显示四方布局（自己下方、其余按座位顺序上/右/左），显示座位号/昵称/难度/门风/庄家/分数/牌墙剩余/局数/当前阶段；自己的手牌/摸牌/副露牌面正确；四家公开花牌区（`f1..f8` 牌面与张数）正确展示且不把花牌混入手牌/弃牌；对手仅显示公开花牌区/公开副露/弃牌与隐藏信息占位，不出现对手暗牌、未摸出花牌或种子；牌河按顺序展示最后一张有强调。
3. **出牌与响应交互**：只有合法可出牌可选；点击选中/取消、“出牌”提交精确动作并清空选中；自摸/胡/杠/碰/吃（多个组合可选）/过/暗杠/补杠按钮与实际 `legalActions` 一致并提交对应精确动作；非真人回合禁用操作并显示人机行动中；双击不重复提交；错误中文横幅不崩溃；真人不自动过/出牌。
4. **结算与回大厅**：和牌/流局结算展示结果、和牌者与方式、番种明细/总番/底分、每家分数变化与累计分数、下一庄、公开手牌；点击“回大厅”回到保留座位/人机/昵称/局数的大厅，可立即再开下一局且轮庄正确；结算后本地记录自动增加 1 条。
5. **对局记录面板**：大厅可打开记录，显示最新在前的摘要（时间、局数、结果/和牌方式/番种（含花牌分项）/分数变化/座位昵称与难度）；空状态正确；清空需二次确认且清空后列表/存储均为空、取消无变化；刷新后记录保留；不显示种子/牌墙/隐藏手牌/动作日志。
6. **桌面与手机横屏 E2E**：在桌面 1280×720 与手机横屏 667×375、844×390、915×412 下，各通过 UI 完成一局 1 真人 + 3 人机本地整局并到达结算；全程无页面级横向溢出、关键按钮/手牌点击区域 ≥44×44 CSS px、关键内容在视口与安全区内；对局中竖屏显示“请横屏游玩”提示且大厅竖屏可滚动；Playwright 捕获到真实 Web Worker 被创建。
7. **键盘与无障碍**：关键流程（昵称保存、选座、补人机、开始、手牌选择、出牌、响应按钮、回大厅、记录关闭/清空）可通过键盘 Tab/Enter/Space 完成；有可见焦点、语义 role/aria 标签与错误/状态 `aria-live`；`prefers-reduced-motion: reduce` 下无强制位移动画；颜色对比可读。
8. **错误与边界**：非法昵称/非法操作错误提示中文；记录存储损坏/禁用时界面不崩溃（空列表/降级）；刷新页面丢失进行中牌局（符合 P1 无续局边界）；不出现任何在线/存档/回放/困难 AI/音效/教程/占位按钮或字段。
9. **质量门**：`pnpm check` 全绿（含新增视图模型单测与既有测试共计 216 项）、`pnpm build` 产出可加载 Web Worker 资源与 42 张牌面、`pnpm test:e2e` 全绿（20 个测试：4 视口整局 + 竖屏/键盘/记录/无障碍 + smoke）；文档同步；既有 FR-01~05/本地运行时测试不回归。
10. **人工验收（需用户确认，不替代自动化）**：用户在桌面浏览器与至少一台真实手机浏览器横屏实际打开页面完成“大厅改昵称/选座/补人机/难度 → 1 真人 + 3 人机整局 → 结算 → 回大厅 → 查看/清空对局记录”，确认布局不溢出、触控可用、无阻断体验问题。

## 6. 风险 / 待定（请在审核时提出修改）

1. **入口与导航**：直接把占位首页替换为本地大厅（无独立标题页），对局记录从大厅打开；不放在线入口/占位按钮，在线入口留给 FR-07。是否接受？
2. **视觉方向与牌面素材**：采用“深松墨绿牌桌 + 骨白牌面 + 朱砂/黄铜点缀 + 系统中文宋/黑字体”，牌桌中央风盘/牌墙刻度作为唯一强记忆点；牌面已按用户 2026-12-17 选择整套采用 `mahjong-tiles` 42 张 PNG（含 `f1..f8` 花牌、M+ 许可并保留署名），不再自绘 34 张 SVG；不使用外部字体或 UI/动画库。是否接受其余视觉方向？
3. **大厅/记录交互**：空座点击换座、每座显式补/清/难度、当前难度可见并可“补满剩余人机”、开始未满时禁用并提示；记录面板最新在前、二次确认清空、Esc 关闭、空状态/本地持久化。是否接受？
4. **工程方案**：UI 直接通过 `useSyncExternalStore` 消费 `LocalRoomSession` 快照（不复制状态、不引入 Zustand/新依赖）；纯视图模型函数用 Vitest 单测，真实浏览器交互/Worker 用 Playwright E2E；桌面 + 3 个手机横屏各完成整局 E2E（用简单人机/通用可见按钮循环，设置合理超时）。是否接受？
5. **验收边界**：FR-06 只交付本地 UI（含本地记录查看/清空）并保持组件可复用；真实在线房间 UI/联机、真实手机横屏人工验收（PRD §6.1 第 2/9 项）由用户在 FR-06 完成后实机确认；自动化 E2E 不替代真机确认。是否接受？

> 以上 5 项已由用户于 2026-12-17 确认规格通过（含花牌/42 张 PNG 方案）；实现按确认口径落地。

## 7. 实现与自验收记录（2026-12-17）

- **实现**：`apps/web/src/ui/` 新增 `viewModel.ts`（12 个单测）、`useRoomSnapshot.ts`、`LobbyView.tsx`、`TableView.tsx`、`SeatPanel.tsx`、`ActionBar.tsx`、`SettlementPanel.tsx`、`RecordsDialog.tsx`、`TileFace.tsx`（含 `TileBack`）、`StatusBanner.tsx`、`RoomCommand.ts`；`App.tsx` 接线单一 `LocalRoomSession`；`apps/web/public/tiles/` 落地 42 张 PNG；`THIRD_PARTY_NOTICES.md` 补 M+ 授权全文与上游来源；`vite.config.ts` 恢复纯 React 配置，由 `App` 导入本地运行时自动打包 Worker。
- **自动化证据**：`pnpm check` 通过（23 个测试文件 / 216 个测试：core 93、ai 52、room 26、apps/web 44、version 1）；`pnpm build` 通过，产出 `assets/index-*.js` 353.46 kB（gzip 110.74 kB）、`assets/index-*.css` 23.14 kB（gzip 5.26 kB）、`assets/bot.worker-*.js` 62.07 kB（gzip 20.59 kB）与 `dist/tiles/` 42 张 PNG；`pnpm test:e2e` 20 个测试全绿（4 个视口各完成 1 局 1+3 整局 + 竖屏/键盘/记录/无障碍 + smoke）；生产构建 `vite preview` 探针确认 `bot.worker-*.js` 被真实创建、抽检 `/tiles/*.png` 均 200 且无页面错误/失败请求。
- **自检边界**：桌面 1280×720 与手机横屏 667×375/844×390/915×412 均由 Playwright 实际驱动完成整局；另通过截图人工检查了桌面/手机横屏大厅、牌桌、结算与记录面板布局。真实手机浏览器横屏人工验收（PRD §6.2）与用户验收由用户完成；P1 保持刷新不续局、无在线/回放/困难 AI 占位。
