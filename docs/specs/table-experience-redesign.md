# 功能规格：对局体验重做（重连增强、出牌倒计时与牌桌 UI）

> 状态：已确认（2026-12-18 用户“规格通过”）· 已实现并通过自动化验证（待用户验收）　·　关联 PRD：FR-15　·　分支：feature/table-experience-redesign
> 阶段：P3 体验修订（部署到 Railway 后由用户实测反馈提出）

## 1. 背景与目标

用户已把精简联机版部署到 Railway 并实际游玩，反馈四类体验问题：

1. 玩家断联（刷新/关闭标签页/手机切后台或锁屏/网络中断超过 60 s）后无法重连回原座位；
2. 没有单回合出牌时间限制，真人思考/离开时牌局会无限等待；
3. 牌桌界面观感简陋，手机横屏下信息挤成一团；
4. 顶部导航栏（标题/局数/牌墙/规则/房间/离开/解散/本房对局/规则/音效/状态）占用空间且碍事。

目标：在不改变既定国标规则、番型、底分、房间座位语义与精简部署模式的前提下，让好友联机对局“断线能回来、回合不卡死、牌桌像主流麻将手游一样清爽易看”，桌面与手机横屏都可用。

设计参考（主流麻将手游常见范式，仅借鉴布局与信息层级，不引入外部素材/依赖）：

- 牌桌为全屏绿色呢面，四方座位以“头像/首字 + 风位/庄家徽章 + 昵称 + 分数 + 离线/行动状态”的轻量卡片呈现，去掉包围每个座位的大块深色面板；
- 牌河围绕桌心按四家方位分区排列，最后一张弃牌高亮；副露与花牌紧贴各自座位紧凑展示；
- 桌心为“风盘”式信息区：剩余牌数、局数、圈风/庄家、当前规则、行动状态，尺寸克制不遮挡牌河；
- 自己的手牌固定在底部、尽量大且清晰，摸到的牌与手牌之间留明显间隔，选中上浮并高亮，出牌采用“点选→再点出牌/再点一次”触控友好方式；
- 操作按钮（吃/碰/杠/胡/过/出牌）在靠近手牌处浮出，颜色区分（胡为朱红、出牌为黄铜、过为中性）；
- 当前行动者显示倒计时（环/条 + 秒数）；进入对局后隐藏整条顶部导航栏，只保留右上角一个小型悬浮“退出/菜单”标，点开后才显示离开房间、解散房间（房主）、本房对局、规则说明与音效开关；
- 手机横屏隐藏冗余文字（如“手牌隐藏”“无弃牌”“花牌 0 张 · 1 番/张”），改用紧凑徽章/图标；牌张尺寸随视口用 `clamp()` 自适应，保证 14 张手牌单行不溢出且关键点击目标 ≥44px。

## 2. 需求（要什么）

### 2.1 断线重连增强（在线房间）

- **跨标签页/关闭重开可恢复**：在线重连记录（`roomCode` + `reconnectToken`）由 `sessionStorage` 改为保存到 `localStorage` 同一键 `mahjong.online.resume`；读取时兼容旧 `sessionStorage` 记录并迁移到 `localStorage`。主动离开房间、解散、房间关闭、重连过期/失效、切回本地模式时同时清除两处记录。
- **重连窗口延长**：默认 `RECONNECT_WINDOW_MS` 由 60 s 调整为 **300 s（5 分钟）**；客户端页面内自动重连总时长默认同步调整为 300 s（指数退避 0.5s→1s→2s→4s 不变）。`RECONNECT_WINDOW_MS` 仍可配置。
- **对局中令牌不过期**：`playing` 阶段玩家断线后保留座位与重连令牌；即使超过重连窗口，只要房间仍存活（例如其他玩家在线）仍可凭令牌重连回原座位与手牌；不在对局中（`lobby`/`settled`）超过窗口则按原语义释放座位/清理记录。若对局结束进入 `settled`/`lobby` 时仍有已超时的离线玩家，重新给予一个完整重连窗口后再按大厅/结算规则释放。
- **无人在线清理放宽**：默认 `ROOM_CLEANUP_MS` 由 60 s 调整为 **300 s（5 分钟）**，避免所有玩家短暂同时掉线（切后台/网络波动）就丢房间；大厅 10 分钟未开局自动解散保持有效（先到者先触发）。
- **重连后计时重置**：若当前正轮到重连玩家进入出牌阶段，重连成功后获得一个完整出牌倒计时（与响应窗口重连重置语义一致）。
- **自动化覆盖**：
  - Web 单测：`localStorage` 读写、旧 `sessionStorage` 迁移、清除行为、损坏值降级、客户端重连默认时长；
  - 控制器单测：大厅/结算窗口过期释放座位；`playing` 超过窗口后仍可重连；对局结束进入 `settled`/`lobby` 后对已离线玩家重新计时；默认常量更新；
  - E2E：关闭标签页后重新打开带 `?room=CODE` 链接（localStorage 恢复）回到原座位与手牌；在线断网自动重连与刷新恢复回归。

### 2.2 出牌回合倒计时与超时自动打出

- **适用范围**：仅在线好友房中的真人出牌回合（`phase === 'discard'` 且 `currentSeat` 为真人座位）；本地单机模式不加倒计时（单机可慢慢思考）。响应窗口超时自动过（`RESPONSE_TIMEOUT_MS`，默认 15 s）保持不变；人机由服务端自动行动，不触发人类回合倒计时。
- **默认时长**：`TURN_TIMEOUT_MS` 默认 **20000 ms（20 秒）**，正整数毫秒，非法/缺省回退默认值；可通过服务端配置 `turnTimeoutMs` 或环境变量覆盖。
- **计时语义**：
  - 牌局进入 `discard` 阶段且当前座位为真人时启动/重置倒计时（开局庄家自动摸牌后、每次出牌/吃碰杠/抢杠和/流局重开后的下一出牌阶段）；
  - 计时按“当前回合键”去重：同一回合内反复状态同步、其他玩家操作或公开变更不重置；重连该当前座位玩家后重置为完整时长；
  - 回合切换、进入 `claim`、结算、返回大厅、房间关闭/销毁时清除；响应超时不与出牌倒计时叠加；
  - 到期时服务端自动对该真人座位执行“打出一张牌”：优先打出当前摸到的牌（`drawnTiles[seat]`，即摸到的牌）；若该座位当前没有摸牌（例如吃/碰后轮到出牌），则从该座位当前合法出牌动作中选取最后一张手牌（按手牌顺序）打出；不自动自摸/胡/杠；
  - 离线真人轮到出牌同样适用倒计时并自动打出，防止断线玩家长时间卡住整局；
  - 自动打出与手动出牌走同一套房间/核心校验与结算流程（新增纯函数 `packages/room` 的 `autoDiscard`，不绕过 `applyAction`）。
- **公开状态与客户端展示**：
  - 公开 Schema / `OnlineRoomSnapshot` 新增当前出牌截止时间 `turnDeadlineAt`（服务端毫秒时间戳，`0` 表示无倒计时）与 `turnTimeoutMs`；`RoomViewSnapshot` 新增可选 `turnTimer`（本地省略）；
  - 牌桌为当前出牌的真人显示倒计时（进度环/条 + 剩余秒数，低于 5 秒高亮提示），自己回合时在出牌区/手牌附近醒目显示，对手回合时在其座位卡片显示小型倒计时；
  - 客户端仅根据服务端截止时间渲染剩余秒数；服务端权威超时执行；刷新/重连后从当前截止时间继续。
- **自动化覆盖**：`packages/room` 单测（摸牌优先、无摸牌 fallback、非本人/非出牌阶段拒绝）；控制器 FakeScheduler 单测（20s 到期自动打出摸牌、每回合重置/不重复、进入 claim/结算/回大厅/销毁清理、离线真人自动打出、重连重置、非法/缺失配置回退默认值）；Schema/网络测试断言倒计时字段公开且不含隐藏信息；E2E 验证真实倒计时显示与超时自动打出（测试可缩短配置或等待 20 s）。

### 2.3 牌桌 UI 重做（桌面 + 手机横屏）

- **进入对局后不再显示整条顶部导航栏**：
  - 在线模式右上角仅保留一个小型悬浮“退出”按钮（≥44px 触控目标），点击打开半透明操作面板：继续游戏、本房对局、规则说明、音效开关、解散房间（仅房主，非结算阶段）、离开房间；
  - 本地单机右上角仅保留小型悬浮“菜单”按钮，面板含：继续游戏、规则说明、音效开关（不含离开/解散）；
  - 房间码、局数、牌墙、规则等必要信息移到桌心/座位/菜单内，不再占用顶部整行；`phase-status` 保留为不显眼的轻量状态提示（如桌心下方或手牌上方）。
- **牌桌视觉与布局**：
  - 全屏呢面牌桌背景（深松绿径向渐变 + 细金线/暗角质感），不使用大块矩形座位面板铺满左右；
  - 四个座位改为轻量座位卡：圆形头像（昵称首字符/人机标识）、昵称、风位徽章、庄家徽章、分数、离线标签、行动中高亮 + 倒计时环；自己座位信息并入底部手牌区上方；
  - 桌心风盘：剩余牌数为主视觉，附局数、圈风/庄家、当前规则标签（保留 `table-rule-label`）、状态文案；四家牌河围绕桌心按上/右/下/左方位分布，牌张紧凑成行并高亮最后一张弃牌；
  - 副露与花牌紧凑贴近对应座位；手机横屏隐藏“手牌隐藏”“无弃牌”“花牌 0 张 · 1 番/张”等冗余文字，改为小徽章/计数（保留 `flowers-*`/`melds-*` 语义与可访问标签）；
  - 手牌区：底部单行，牌张尽量大且清晰（随视口 `clamp()` 自适应，14 张牌在 667×375 下不横向溢出），摸到的牌与手牌之间留明显间隔；选中牌上浮并高亮；保留点击选中→点“出牌”或再次点击该牌直接打出的现有触控逻辑（如实现需要调整，保持既有 E2E 行为）；
  - 操作按钮：吃/碰/杠/胡/过/出牌采用更清晰的圆角胶囊/悬浮按钮，胡=朱红、出牌=黄铜、过=中性；手机横屏下按钮不遮挡手牌关键区域且全部 ≥44px；
  - 结算弹窗、回放播放器、竖屏旋转提示保持现有功能与测试标识（回放复用牌桌样式需同步适配）。
- **兼容与测试**：
  - 保留现有主要 `data-testid`（`table-view`、`seat-panel-*`、`river-*`、`melds-*`、`flowers-*`、`hand-row`、`hand-tile-*`、`action-*`、`discard-button`、`table-rule-label`、`round-label`、`wall-remaining`、`phase-status` 等）；被移入悬浮菜单的 `table-leave-room`、`dissolve-room`、`room-history-button`、`rules-button`、`sound-toggle` 保留在菜单内，需要时先打开菜单（更新对应 E2E）。
  - 更新/新增 E2E 覆盖桌面 1280×720 与手机横屏 667×375、844×390、915×412：无页面级横向溢出、关键触控目标 ≥44px、手牌/操作按钮在视口内、菜单可开合且 Esc/遮罩可关闭并恢复焦点、倒计时可见、超时自动打出。
  - 不引入外部 UI 库/字体/图片素材/新依赖；保持 `prefers-reduced-motion`、焦点陷阱、中文 `aria-label` 与语义。

### 2.4 范围外

- 不改动国标 82 番、144 张含花牌、底分 8、轮庄、截胡、暗杠隐藏与规则变体语义；
- 不改动账号/云端战绩功能（精简部署模式继续关闭）；
- 不引入托管 AI 代打、不自动胡/杠、不新增聊天/表情/观战/公开匹配；
- 不增加本地单机出牌倒计时；
- 不新增外部 UI/动画/状态库，不接入远程资源；
- 不改动已有 SQLite 数据结构与协议版本号（仍为 2，新增字段向后兼容旧客户端解析为无倒计时）。

## 3. 设计（怎么做）

### 3.1 重连

- `apps/web/src/online/resumeStorage.ts`：`resolveResumeStorage` 默认改用 `localStorage`；`readResumeSession` 先读 `localStorage`，没有则读旧 `sessionStorage` 并写回 `localStorage`；`clearResumeSession` 同时清两处；保留损坏 JSON/字段校验与异常降级。
- `apps/web/src/online/session.ts`：`DEFAULT_RECONNECT_TIMEOUT_MS = 300_000`；页面内断线重连循环沿用现有退避；`rebuildSnapshot` 保存轮换后的令牌到新存储。
- `apps/server/src/online/OnlineRoomController.ts`：
  - `DEFAULT_RECONNECT_WINDOW_MS = 300_000`、`DEFAULT_EMPTY_ROOM_CLEANUP_MS = 300_000`；
  - `expirePlayer`：若当前 `state.status === 'playing'`，不删除玩家记录/令牌（仅清空重连计时器并保留离线座位与令牌），使对局中可随时凭令牌回来；`lobby`/`settled` 维持释放座位与清理记录；
  - 当状态从 `playing` 进入 `settled` 或 `returnToLobby` 回到 `lobby` 时，对 `disconnected` 且无重连计时器的玩家重新启动一个 `reconnectWindowMs` 计时；
  - `reconnect` 成功等待重置出牌倒计时（与现有响应窗口重置一致）。
- `apps/server/src/server.ts`：`ROOM_CLEANUP_MS`/`RECONNECT_WINDOW_MS` 默认值来自新常量；文档/`.env.example` 更新。

### 3.2 出牌倒计时

- `packages/room/src/room.ts` 新增 `autoDiscard(state, seat): RoomActionResult`：
  - 校验房间未关闭、`playing`、`game.phase === 'discard'`、`game.currentSeat === seat`、座位合法；
  - 用 `getLegalActions(state.game, seat)` 找到 `type === 'discard'` 的合法动作：若 `game.drawnTiles[seat]` 非空优先选择该牌，否则选择最后一个合法 `discard` 动作；
  - 通过现有 `applyGameActionForSeat(state, seat, action)` 推进并保持结算/状态不变量；无合法出牌时抛 `ILLEGAL_ACTION`/`INVALID_STATE`。
- `apps/server/src/online/OnlineRoomController.ts`：
  - 选项新增 `turnTimeoutMs`（默认 `20000`，正整数校验失败回退/抛错规则与现有 ms 参数一致）；
  - 新增 `turnTimer`、`turnDeadlineAt`、`turnKey`；在 `commitState` 后同步（与 `syncClaimTimer`/`syncLobbyTimer` 同层）：当 `playing && game.phase === 'discard'` 且当前座位为真人时，以 `currentSeat + actionSeq/discards 长度` 作为回合键；同一键且计时器存在不重置；新键则清旧计时器并调度新计时器，`turnDeadlineAt = now() + turnTimeoutMs`；否则清除计时器并置 0；
  - 到期回调检查 `turnKey` 与当前状态后调用 `roomAutoDiscard(state, seat)`，经 `commitResult` 推进（自动触发出牌后的下一回合倒计时/响应/结算）；异常仅日志降级，避免卡死；
  - `reconnect` 成功时若当前回合键相同且是出牌阶段，强制重排计时器给重连者完整时长；
  - `clearScheduledTimers`/`dispose`/`applyDispose` 清理 `turnTimer`；`getPublicState` 或 `OnlineRoomController` 新增 `getTurnDeadlineAt()` 供 Schema 同步。
- 协议/Schema：
  - `packages/protocol/src/index.ts`：`PublicRoomView` 增加 `turnDeadlineAt: number`（0 表示无）与 `turnTimeoutMs: number`；`PROTOCOL_VERSION` 保持 2（新增字段非破坏性，旧客户端忽略）；
  - `apps/server/src/rooms/schema/MahjongRoomState.ts`：公开字段 `turnDeadlineAt: t.number().default(0)`、`turnTimeoutMs: t.number().default(20000)`；`MahjongRoom.syncState` 同步；
  - `apps/web/src/online/types.ts`/`session.ts`/`ui/types.ts`：`OnlineRoomSnapshot` 解析 `turnDeadlineAt`/`turnTimeoutMs`；`RoomViewSnapshot` 增加可选 `turnTimer?: { seat: SeatIndex; deadlineAt: number; timeoutMs: number } | null`（仅在线设置，本地保持 undefined）；
  - 客户端不执行超时逻辑，只渲染剩余时间；服务端为唯一执行者。

### 3.3 牌桌 UI

- `apps/web/src/ui/TableView.tsx`：
  - 移除整条 `.table-topbar` 的展开内容，替换为右上角悬浮按钮（在线 `table-menu-button`/“退出”；本地“菜单”），点击打开 `TableMenu` 面板（新组件或内联），承载 `room-history-button`、`rules-button`、`sound-toggle`、`dissolve-room`（房主且非结算）、`table-leave-room`（在线）；面板支持 Esc/遮罩关闭与焦点恢复（复用 `useFocusTrap`）；
  - 桌心保留风盘并加入 `round-label`、`wall-remaining`、`table-rule-label`、`phase-status`；增加倒计时显示组件（当前人类回合）与座位卡倒计时/离线标记；
  - `SeatPanel` 重构为紧凑座位卡 + 牌河/副露/花牌；保留所有 `data-testid`；去掉冗余“手牌隐藏/无弃牌”文案或改 CSS 隐藏但保留可访问文本；
  - 手牌区/操作区调整：倒计时提示、选中/打出逻辑与第二次点击选中牌直接打出（如已有测试不依赖第二次点击则保持原逻辑并新增）；操作按钮保留 `data-testid`；
  - 结算/回放：`ReplayPlayer` 复用 `TableView` 样式时隐藏菜单/倒计时（回放无 online/turnTimer）；保持 `replay-hand-row`、`action-*` 不存在等既有断言。
- `apps/web/src/styles.css`：为牌桌添加一套独立的 `.table-*`/`.seat-*`/`.hand-*`/`.action-*` 新样式与桌面/横屏响应式变量（`--tile-hand`、`--tile-meld`、`--tile-river` 等使用 `clamp()` 基于 `100vw/100dvh`）；移除/覆盖旧的大面板样式；保证 667×375 最小横屏与 1280×720 桌面；保留 PWA/大厅/弹窗样式不变；`prefers-reduced-motion` 与焦点可见样式保持。
- 文档同步：PRD 新增 FR-15 与验收、`scope-discipline.md` 放开“在线真人出牌回合倒计时（20s 自动打出摸到牌）”并保留禁止“AI 托管代打/自动胡牌”等、`architecture-invariants.md` 若涉及常量/职责边界、ADR-0010 更新重连令牌存储与窗口语义（或新增 ADR-0013）、API/ARCHITECTURE/OPERATIONS/README/CHANGELOG（含 `.env.example` 新默认值）。

## 4. 任务拆分

- [x] 规格审核通过后更新 PRD（FR-15 开发中）、范围规则（允许在线真人出牌倒计时）、ADR（重连存储/窗口语义变更）与相关规则。
- [x] 重连增强：`resumeStorage` 改 localStorage+旧数据迁移、客户端 300s、服务端 300s/对局令牌不过期/结算回大厅重新计时、`.env.example` 与文档；单测/E2E。
- [x] 出牌倒计时：`packages/room` `autoDiscard` + 单测；协议/Schema 字段；`OnlineRoomController` 计时/重置/到期/离线/清理/重连 + 单测；网络测试倒计时字段；Web 解析 + UI 倒计时显示；E2E 验证 20 秒自动打出。
- [x] 牌桌 UI 重做：`TableView`/`SeatPanel`/`ActionBar` 新结构、悬浮菜单、风盘/座位卡/牌河布局、倒计时视觉、`table-redesign.css` 与响应式；更新/新增 E2E（桌面 + 三档横屏手机）与无障碍断言；截图自查。
- [x] 回归与质量门：`pnpm check`（format/ESLint/typecheck/Vitest）、`pnpm build`、`pnpm test:e2e` 全绿；同步 API/ARCHITECTURE/OPERATIONS/SECURITY/README/CHANGELOG/PRD/规则/ADR；提交并推送 GitHub 供 Railway 重新部署。

## 5. 验收标准

1. **重连**：关闭标签页后重新打开 `/?room=CODE`（5 分钟内、对局中甚至更久）能自动回到原座位与手牌；页面内断网 60 s 内自动重连；`playing` 阶段超过窗口后凭原令牌仍可重连；`lobby`/`settled` 超窗口释放座位；离开/解散/过期清除 localStorage 与 sessionStorage 记录；既有重连 E2E 回归通过。
2. **出牌倒计时**：在线真人出牌回合显示倒计时；20 s（可配置）到期自动打出摸到的牌；无摸牌时自动打出一张合法手牌；每回合重置、响应阶段/结算/大厅不触发、离线真人也会自动打出；重连当前玩家重置计时；不自动胡/杠；协议公开 `turnDeadlineAt`/`turnTimeoutMs` 且不泄露隐藏信息；单测/网络/E2E 覆盖。
3. **牌桌 UI**：进入对局后没有顶部整行导航；右上角仅一个悬浮退出/菜单按钮，打开面板含对应操作；桌面与 667×375 / 844×390 / 915×412 横屏下无横向溢出、手牌与操作按钮可见且触控 ≥44px；无“糊成一团”的冗余面板/文字；结算/回放/竖屏提示正常；现有本地/在线/续局/回放/PWA/规则变体/账号 E2E 回归通过（按新菜单更新选择器）。
4. **不回归**：国标规则/番型/结算/规则变体/精简部署模式（无账号/云端战绩/数据库）行为不变；无新增依赖/外部资源；`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿。
5. **人工确认**：Railway 重新部署后，两台设备/两个浏览器完成一局：断线（刷新/关闭标签页/切后台）可重连、倒计时与超时自动出牌可见、手机横屏牌桌观感与操作确认。

## 6. 风险 / 待定（请审核确认）

1. **默认值**：重连窗口 5 分钟、无在线清理 5 分钟、出牌倒计时 20 秒；对局中令牌不过期（只要房间仍存活即可随时回来）；本地单机不设出牌倒计时。是否接受？
2. **重连记录存 `localStorage`**：方便关闭标签页/手机后台恢复，代价是令牌保留在浏览器本地（同源脚本可读，仍有 192 bit 随机性与离开即清除）；是否接受？如需更保守可只延长窗口+保持 sessionStorage，但无法解决“关闭标签页重开”。
3. **超时自动出牌规则**：优先打摸到的牌；吃/碰后没有摸牌时自动打最后一张手牌；不自动胡/杠。是否符合预期？
4. **顶部导航改造**：整条顶栏移除，只留右上悬浮“退出/菜单”，规则说明/音效/本房对局/解散/离开收进面板；桌面端也如此。是否接受？
5. **Railway 复现信息**：目前本地自动化重连通过，未能直接复现 Railway 上的具体失败；本次按“关闭标签页丢 sessionStorage、断联超过 60 s 令牌失效、全员掉线 60 s 清房”等根因加固。若重新部署后仍失败，请提供 Railway 访问地址与复现步骤/时间点，我再查服务端日志与网络请求。

## 7. 实现与自验收记录（2026-12-18）

### 7.1 实现落点

- **重连**：`apps/web/src/online/resumeStorage.ts`（`localStorage` 默认存储、旧 `sessionStorage` 兼容迁移、两处清理、损坏/异常降级、注入存储兼容）；`session.ts` 默认重连总时长 300000ms、解析 `turnDeadlineAt`/`turnTimeoutMs`。服务端 `OnlineRoomController`：`DEFAULT_RECONNECT_WINDOW_MS = 300_000`、`DEFAULT_EMPTY_ROOM_CLEANUP_MS = 300_000`；`expirePlayer` 在 `playing` 保留离线记录/令牌，仅在 `lobby`/`settled` 释放；`resyncOfflinePlayerTimers` 在对局进入 `settled`/`lobby` 时重新计时；`reconnect` 重置出牌倒计时。
- **出牌倒计时**：`packages/room/src/room.ts` 导出 `autoDiscard(state, seat)`（`getLegalActions` 选择合法 `discard`，优先 `drawnTiles[seat]`，否则最后一个合法出牌，经 `applyGameActionForSeat` 校验推进）；`OnlineRoomController` 新增默认 `20_000ms`、`turnTimeoutMs` 选项、`turnTimer`/`turnKey`/`turnDeadlineAt`、`syncTurnTimer`/`handleTurnTimeout`/`clearTurnTimer`、`getTurnDeadlineAt`/`getTurnTimeoutMs`，`commitState` 同步、结算/销毁/大厅清除；`server.ts` 读取 `TURN_TIMEOUT_MS`；`packages/protocol` `PublicRoomView`、`MahjongRoomState` 与 `MahjongRoom.syncState` 公开 `turnDeadlineAt`/`turnTimeoutMs`（协议版本保持 2）；Web `OnlineRoomSnapshot`/`RoomViewSnapshot` 增加字段与 `turnTimer`。
- **牌桌 UI**：`TableView.tsx` 去顶栏、悬浮 `table-menu-button` + 菜单（Esc/遮罩/焦点陷阱/焦点恢复，规则/历史/音效/解散/离开/房间码）；`SeatPanel.tsx` 重构 `.seat-profile` 轻量座位卡、首字头像、风位/庄家/离线/分数/倒计时环、`RiverBoard` 四家牌河围绕风盘；`ReplayPlayer.tsx` 同步 `RiverBoard`；`ActionBar` 沿用 testid 由新样式美化；新增 `apps/web/src/table-redesign.css`（独立导入避免大厅 `.seat-card` 冲突；手牌 `clamp()` 自适应、横屏 ≥44px 触控目标、桌面/667×375/844×390/915×412 无溢出）；`Theme` 未引入外部素材/依赖。
- **测试**：`packages/room/tests/room.test.ts` +2（`autoDiscard` 摸牌优先/无摸牌 fallback/离线/错误）；`onlineRoomController.test.ts` +3（20s 自动打出摸牌、离线同样、重连重置、非法配置拒绝）；`onlineReconnectController.test.ts` 更新 playing 超窗口保留令牌 + `settled` 重新计时全流程自动推进 1 例；`onlineRoomNetwork.test.ts` 更新对局中重连/公开倒计时字段/初始字段；`apps/web/tests/onlineHelpers.test.ts` +1（localStorage 默认读写 + 旧 sessionStorage 迁移）；更新既有 E2E 适配 localStorage 与悬浮菜单，新增 `e2e/table-redesign.spec.ts`（关闭页面重开恢复 + 20 秒自动打出摸到的牌 + 菜单；桌面与 844×390/667×375 布局/触控/焦点）。
- **文档/规则**：PRD 新增 FR-15 与 §6.3 验收；`scope-discipline.md` 开放 FR-15 并保留自动 AI 代打/本地单机倒计时/自动胡杠禁令；`architecture-invariants.md` 同步；ADR-0010 更新 localStorage/窗口/playing 令牌语义；`API.md` 新增 §3.9 与协议/命令补充；`ARCHITECTURE.md` 新增 §5.12；`OPERATIONS.md`/`SECURITY.md`/`README.md`/`CHANGELOG.md`/`.env.example` 同步；`Dockerfile` 默认精简模式无需额外变更（新默认值内置代码）。

### 7.2 质量门结果

- `pnpm check`：格式/ESLint/类型检查通过；Vitest **37 个文件 / 366 个测试全部通过**（以最终提交前复跑为准）。
- `pnpm build`：通过（CSS 含 `styles.css` + `table-redesign.css` 合并产物；worker 75.47 kB；主包约 653 kB / gzip 约 199 kB）。
- `pnpm test:e2e`：**104 项**（新增 `table-redesign.spec.ts` 2 用例 × 4 工程 = 8 项，新增通过 4、跳过 4；既有全部通过；最终数量以提交前全量结果为准）。
- 人工确认待用户：Railway 重新部署后真机验证关闭标签页重连、切后台重连、20 秒倒计时自动出牌、手机横屏牌桌观感与退出菜单。

### 7.3 已知边界

- `playing` 令牌不过期依赖房间存活（单实例内存）；Railway 免费层休眠/重启或全员离线超过 5 分钟后房间销毁，此时仍会重连过期。
- 自动出牌不自动胡/杠；吃/碰后无摸牌时打出最后一张合法手牌；本地单机不设计时。
- 重连记录存 `localStorage`，同浏览器多标签页共享单槽、换设备/清站点数据丢失；同源 XSS 可读令牌（已在 SECURITY 说明）。
- 旧客户端（协议 2 之前页面）会因版本不匹配被拒；本次新增公开字段对旧协议 2 客户端向后兼容（忽略新字段）。
- 未直接复现 Railway 原故障；如仍出现重连失败，需要 Railway 访问地址、复现步骤与 server 日志进一步排查。
