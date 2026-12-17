# 功能规格：PWA 离线与体验完善（FR-12）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实浏览器/设备人工确认　·　关联 PRD：FR-12　·　分支：feature/pwa-experience
> 归属阶段：P2　·　依赖：FR-04/06（本地单机与 UI）、FR-07/08（在线模式边界）、FR-09/10/11（本地存档/困难 AI/回放）　·　下游：无

## 1. 背景与目标

P1/P2 已完成规则、房间、在线、本地存档、困难 AI 与回放，但本地单机页面每次打开仍依赖网络加载静态资源，缺少“可安装、离线可打开”的 PWA 壳；对局反馈只有视觉按钮状态，缺少音效与轻量动效；新玩家没有集中的规则说明/首次引导；弹窗焦点与回合播报等无障碍细节还可完善。FR-12 在**不引入服务端改动、不引入重型依赖/外部资源**的前提下补齐：

1. **PWA 离线壳**：Web App Manifest + 本地图标 + Service Worker 缓存应用壳与本地静态资源（含 42 张牌面、Worker、脚本、样式），安装后可离线打开并游玩**本地单机**；在线房间仍需要网络。
2. **动效与音效**：使用 Web Audio API 合成简短提示音（无外部音频素材）+ 可静音并本机记住；克制的牌桌/弹窗轻量动效，尊重 `prefers-reduced-motion`，不影响规则与计时。
3. **规则说明/新手引导**：大厅/牌桌可打开完整规则说明（144 张含 8 花牌、82 番、8 番起和、MCR 底分 8、轮庄、截胡、暗杠隐藏、选座/补花/操作/键盘/横屏要点），首次访问展示可关闭的新手提示并本机记住不再提示。
4. **无障碍完善**：弹窗焦点陷阱与关闭后焦点恢复、牌桌回合/阶段 `aria-live` 播报、清晰可读的键盘焦点与标签、移动端触控/横屏输入不回归；不引入外部无障碍库。

## 2. 需求（要什么）

### 2.1 PWA 清单、图标与 Service Worker

- **Web App Manifest**（`apps/web/public/manifest.webmanifest`，`index.html` 引入 `<link rel="manifest">`、`theme-color`、`apple-touch-icon` 等）：`name`/`short_name`“大众麻将”、`start_url: "/"`、`scope: "/"`、`display: "standalone"`、`orientation: "landscape"`、`background_color`/`theme_color` 与现有深松墨绿主题一致、中文 `lang: "zh-CN"`、`description`、`icons`：至少 192×192 与 512×512 PNG（可另含 maskable/SVG）。图标为项目原创本地生成（不引入外部图片/付费素材），与牌面主题协调；许可/来源自明，无需新增第三方声明（若使用现有 MCR 牌面素材则保留 M+ 署名，优先自绘图标）。
- **Service Worker**（`apps/web/public/sw.js`，生产构建注册；开发模式不注册避免干扰 HMR）：
  - `install`：预缓存应用壳（`/`、`/index.html`、`/manifest.webmanifest`、图标、42 张 `/tiles/*.png` 等稳定静态资源）并 `skipWaiting`；带版本号的缓存名（如 `mahjong-shell-v1`），版本常量随发布更新。
  - `activate`：清理旧版本缓存并 `clients.claim`。
  - `fetch`：仅处理同源 `GET` 静态资源/页面导航；不拦截/缓存 `/matchmake`、`/health`、`/api`、WebSocket（`ws://`/`wss://` 不走 fetch 缓存）或非 GET 请求；导航请求采用 network-first 回退到缓存 `index.html`；带 hash 的构建资源与 `/tiles/` 等静态资源 cache-first（缺失时网络获取并写入缓存）；不缓存带 `Authorization` 或敏感数据的响应；不把在线房间状态/令牌写入 Cache Storage。
  - 离线打开：首次在线加载并完成缓存后，断网刷新 `/` 或本地路由可从缓存启动；本地单机（含选座/补人机/打完整局/结算/FR-09 存档/FR-11 回放）可离线工作；在线入口在离线时给出中文错误/不可用提示而非崩溃。
- **注册与更新**：`main.tsx` 在 `import.meta.env.PROD && 'serviceWorker' in navigator` 时注册 `/sw.js`（失败静默降级，不影响游戏）；监听 `updatefound`/`controllerchange` 可在下次加载使用新版本（不强制刷新页面丢失牌局）；不显示阻断式更新弹窗（可选轻量提示）。
- **离线可用性 UI**：轻度 `navigator.onLine`/`offline` 监听可在大厅/入口显示简洁离线提示（如“当前离线，仅可进行本地单机”），不阻塞本地模式；恢复网络后提示消失。

### 2.2 音效与动效

- **音效（Web Audio 合成，无外部音频文件）**：
  - 新增 `apps/web/src/ui/sound.ts`（或 `local/sound.ts`）：懒创建 `AudioContext`（首次用户手势后恢复/创建，浏览器自动播放策略下不可在加载时强制播放）；合成短音（<150ms）用于：出牌/摸牌、吃碰杠、胡牌/自摸、结算/流局、按钮点击/开始对局（可区分成功/失败提示音）；音量适中、不刺耳、不重叠爆音；任何异常静默降级不影响操作。
  - 静音开关：大厅/牌桌提供音效开关按钮（`data-testid="sound-toggle"`，文案/`aria-pressed` 表示开启/关闭），默认开启或关闭由规格定为默认开启（在首次用户手势后发声）；状态写入 `localStorage` 键 `mahjong.settings.sound`（`"on"`/`"off"`，损坏/不可用时默认值，安全降级）；在线/本地共用；E2E 可验证切换持久化。
  - 规则/结算事件在本地与在线共用 UI 层触发（如 `submitHumanAction` 成功、快照进入结算、人机动作等通过状态变化/事件派生，不修改核心/房间/AI）；音效不是游戏状态，不影响确定性/回放。
- **动效**：
  - 克制的 CSS 动效：最新弃牌/当前行动座位/结算出现/弹窗进入/按钮反馈等轻量过渡（≤200ms）；不改变布局尺寸导致溢出，不阻塞点击。
  - 严格尊重 `prefers-reduced-motion: reduce`：禁用/缩短非必要动画与过渡（沿用既有规范），回放自动步进不依赖动画完成。
  - 不引入动画库/音效文件/视频/Lottie 等新依赖。

### 2.3 规则说明与新手引导

- **规则说明对话框**（`apps/web/src/ui/RulesDialog.tsx`）：本地大厅与联机模式/牌桌可打开（大厅按钮 `data-testid="rules-button"`；牌桌顶栏紧凑入口可复用同一 dialog，在线模式也可查看规则但不影响房间）；内容为简体中文、分节清晰、可滚动、移动端横屏不溢出：
  - 牌张与花牌：144 张 = 136 普通 + 8 花牌（春/夏/秋/冬/梅/兰/竹/菊），补花自动亮出并从牌墙尾补牌，花牌不入打手牌/副露/弃牌、每张 1 番；
  - 番数与起和：国标 MCR 81 牌型番种 + 花牌每张 1 番 = 82 番；8 番起和（含花牌分）；MCR 底分 8：自摸其余三家各付 `8+番`，点和/抢杠和由放炮/补杠者付 `8+番`、其余两家各付 8；每局轮庄；截胡（不设一炮多响）；
  - 行牌与操作：逆时针轮转、首局庄家座位 0、吃/碰/明杠/暗杠/补杠/抢杠和/自摸/流局、响应优先级（胡 > 杠 > 碰 > 吃）、响应超时 15 s 自动过、暗杠牌面对他人隐藏至结算；
  - 房间与模式：4 座房间/空座/真人/人机、房主权限、本地单机 1 真人 + 3 人机、在线房间码/链接、断线重连（当前标签页 60 s）、本地存档/回放说明（仅本机）；
  - 操作提示：横屏游玩、点击手牌选中后点“出牌”、键盘 Tab/Enter/Space/Esc、音效开关。
- **首次新手引导**：首次打开本地大厅显示一块非阻断的欢迎/上手提示（如“选择座位/补人机/开始对局；横屏或键盘也可操作” + “查看规则说明”按钮 + “知道了”关闭），关闭后写入 `localStorage` 键 `mahjong.onboarding.dismissed = "1"`，之后不再自动弹出（仍可手动打开规则说明）；损坏/不可用存储时当次显示且不影响游戏；在线模式不重复首次引导。
- **规则入口可发现**：`LobbyView` 头部增加“规则说明”按钮（`data-testid="rules-button"`）；对话框支持 Esc/遮罩/关闭按钮（`rules-close`）、`role="dialog" aria-modal="true"`、焦点陷阱与焦点恢复（与下述无障碍统一）。

### 2.4 无障碍完善

- **弹窗/对话框焦点管理**（统一小工具或 hook，供 `RulesDialog`/`RecordsDialog`/`ReplaysDialog`/`ReplayPlayer` 错误/`DissolveConfirm`/`SettlementPanel` 等）：打开时聚焦初始可聚焦元素/对话框标题或关闭按钮、Tab/Shift+Tab 在对话框内循环（焦点陷阱）、Esc 关闭（既有行为保持）、关闭/卸载时把焦点恢复到打开前元素（若仍存在）；背景内容不可聚焦或 `aria-hidden`（可接受简单焦点陷阱 + 遮罩拦截）。
- **牌桌播报**：`phase-status`（`data-testid="phase-status"`）保持 `role="status" aria-live="polite"`，在轮到玩家/等待响应/等待重连/人机行动/结算等状态变化时给出清晰可读文本；新弃牌/动作/结算等通过现有标签与 `aria-label` 保持可读；新增规则/引导/音效开关有明确 `aria-label`/`aria-pressed`。
- **键盘与触控**：既有 Tab/Enter/Space/Esc 流程保持；新增按钮/滑块/关闭/规则/音效开关均可用键盘操作，关键触控目标保持 ≥44×44 CSS px，焦点可见样式不被新样式覆盖；移动横屏/竖屏行为不回归。
- 不引入外部无障碍依赖；以单测 + Playwright 自动化验证角色/焦点陷阱/焦点恢复/键盘与触控目标，不做外部 WCAG 审计认证承诺。

### 2.5 不在本 FR 范围

- 后端推送/Web Push/后台同步/离线在线对局；在线房间离线操作队列。
- 交互式新手教程/关卡式引导/视频教程/多语言（仅简体中文）；完整规则百科或工具站。
- 专业音频素材/音乐/复杂动画编排（Lottie、Spine、Pixi 等）、音效混音设置面板。
- 账号/云端战绩/公开匹配（FR-14）、规则变体（FR-13）或任何已实现功能的行为变更。

## 3. 设计（怎么做）

- **PWA 资源**：`apps/web/public/manifest.webmanifest`、`apps/web/public/icons/icon-192.png`、`icon-512.png`（原创生成 PNG，必要时含 `icon.svg` 与 maskable 变体）、`apps/web/public/sw.js`（缓存版本常量 + 预缓存列表 + 同源 GET 缓存策略，避免缓存 `/matchmake`/`/health`/`/api`/非 GET）；`apps/web/index.html` 增加 manifest/theme/apple touch 链接；`apps/web/src/main.tsx` 生产环境注册 SW（`navigator.serviceWorker.register('/sw.js')`，异常静默）。
- **离线提示**：`apps/web/src/ui/useOnlineStatus.ts`（监听 `online`/`offline` 事件返回状态）；本地大厅/联机入口显示轻量状态条（不阻塞本地操作）；不改变房间/会话状态机。
- **音效**：`apps/web/src/ui/sound.ts` 暴露 `playSound(kind, enabled)`、`isSoundEnabled(storage?)`/`setSoundEnabled(enabled, storage?)`（`mahjong.settings.sound`，可注入存储，默认开启）；`AudioContext` 懒创建/首次手势 resume，合成 oscillator/gain 短音；无 `AudioContext`/异常静默；`App`/`OnlineRoomView` 用 UI 状态/回调触发（本地/在线共用 but 不修改 core/room/协议）；音效开关放在本地大厅头部与在线/牌桌顶栏（`sound-toggle`）。
- **规则与引导**：`apps/web/src/ui/RulesDialog.tsx`（静态中文规则内容，纯展示组件）；`apps/web/src/local/onboarding.ts` 或 `ui/preferences.ts` 读写 `mahjong.onboarding.dismissed`（安全降级）；`LobbyView` 增加“规则说明”按钮与首次本地欢迎提示（`onboarding-card` + 关闭 `onboarding-dismiss` + 查看规则 `onboarding-rules`）；`App`/`OnlineRoomView`/`TableView` 提供打开规则说明入口并管理 dialog 状态。
- **无障碍**：`apps/web/src/ui/useFocusTrap.ts` 或 `DialogShell`（保存 `document.activeElement`、打开聚焦、Tab 循环、关闭恢复焦点）；应用到新增与既有对话框（`RecordsDialog`/`ReplaysDialog`/`ReplayPlayer`/`DissolveConfirm`/`RulesDialog`，`SettlementPanel` 保持 role/aria-modal 与将焦点移入面板、Esc 不改规则行为）；新按钮/提示补全 `aria-label`/`aria-live`/`aria-pressed`。
- **样式**：`styles.css` 增加欢迎卡/规则对话框/离线提示/音效开关/轻量动效（`@keyframes` ≤200ms；`@media (prefers-reduced-motion: reduce)` 禁用）；保持现有响应式与 4 视口不溢出、触控 ≥44px。
- **Playwright/E2E 与构建**：
  - `playwright.config.ts` 增加生产预览 webServer（`pnpm --filter @mahjong/web run build && pnpm --filter @mahjong/web run preview`，端口 4173；或等价脚本）用于 PWA 用例；其他 E2E 仍走 dev+server。
  - `e2e/pwa.spec.ts`（桌面 + 844×390）：访问生产预览 → 等待 `navigator.serviceWorker.ready` 且 controller 生效/缓存完成 → 确认 manifest 链接/图标 200 → 断网（`context.setOffline(true)`）刷新 `/` → 本地大厅可见、可完成选座/补人机/开局至少一步（验证本地资源/Worker/牌面缓存可用）→ 恢复网络；在线入口离线错误提示不崩溃；确认 SW 未缓存 `/matchmake` 等。
  - `e2e/experience.spec.ts`（桌面 + 至少一个手机横屏）：规则说明打开/分节/滚动/Esc/关闭/焦点陷阱与恢复；首次欢迎提示显示/“知道了”后刷新不再显示/可再打开规则；音效开关切换/刷新持久化/`aria-pressed`（不发真实声音到测试设备）；reduced-motion 下动效时长为 0；既有键盘/弹窗/布局回归。
  - 单元：`sound` 偏好读写/损坏/异常降级与合成函数不抛（mock/无 AudioContext 安全返回）；`onboarding` 存储读写/异常降级；SW 预缓存清单/禁止路径规则可抽成纯常量/辅助并在 Vitest 验证（若 SW 不便于 import，可抽 `pwaConfig.ts` 共享常量供 `sw.js` 与测试；或静态检查清单覆盖）。
  - 回归：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿；既有本地/在线/FR-07/08/09/10/11 用例通过。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）；确认后更新 PRD FR-12 状态/验收、范围规则（P2 放开 FR-12，仍禁止 FR-13/14）与架构规则。
- [x] PWA：manifest、原创本地图标（192/512 PNG 等）、`sw.js`（版本缓存/预缓存/同源 GET 策略/跳过 API 与 matchmake）、`index.html` 链接、`main.tsx` 生产注册、离线状态提示；验证 Web 构建产物可离线打开本地单机。
- [x] 音效与动效：Web Audio 合成音效模块与偏好存储、`sound-toggle` 本地/在线接入、轻量 CSS 动效与 reduced-motion 适配。
- [x] 规则说明/新手引导：`RulesDialog` 内容与入口、首次欢迎提示与 `onboarding.dismissed` 持久化、在线/牌桌可查看规则。
- [x] 无障碍：焦点陷阱/恢复工具、应用到规则/记录/回放/解散/结算弹窗、牌桌/操作 `aria-live`/标签完善、键盘与触控验证。
- [x] 测试：Web 单测（音效偏好/引导存储/常量）、Playwright 生产预览 PWA 离线用例与体验/无障碍/reduced-motion 用例、全量回归。
- [x] 文档同步：PRD、API（设置/引导存储键、PWA 资源/缓存边界、UI 组件）、ARCHITECTURE（PWA/音效/规则/无障碍结构）、OPERATIONS（离线部署/SW 缓存更新/清理站点数据/排障）、README、CHANGELOG、相关规格边界、范围/架构规则、本规格勾选；跑质量门并写 `.tmp/acceptance-fr12-2026-12-17.md`，提交用户验收。

## 5. 验收标准

1. **PWA 可安装与离线壳**：生产构建提供有效 manifest（名称/图标 192+512/display/start_url/theme）、生产页面注册 Service Worker 并接管；首次在线加载后断网刷新可打开本地大厅并运行本地单机（牌面/Worker/脚本/样式缓存完整，选座/补人机/开局至少一步可用）；SW 不缓存 `/matchmake`/`/health`/`/api`/非 GET/带敏感信息响应；旧缓存版本激活时清理；注册/缓存失败不阻塞游戏。
2. **离线边界提示**：断网时本地模式仍可操作并显示简洁离线状态提示；在线入口/在线房间断网给出中文错误/不可用提示不崩溃；恢复网络后提示消失/可重试。
3. **音效与动效**：合成提示音仅在用户手势后播放、无外部音频文件/新依赖；静音开关本地/在线可用、`aria-pressed` 正确、刷新后保持偏好（存储异常默认降级）；轻量动效克制且 `prefers-reduced-motion` 下移除/缩短非必要动画；不改变规则/房间/回放确定性。
4. **规则说明与引导**：本地/在线可打开规则对话框，内容覆盖 144 张含 8 花牌/自动补花/82 番/8 番起和/MCR 底分 8/轮庄/截胡/暗杠隐藏/操作与响应优先级/在线与本地模式/键盘与横屏要点；首次本地大厅欢迎提示可关闭、写入 `mahjong.onboarding.dismissed`、刷新不再自动弹出（仍可手动查看规则）、存储异常不阻塞。
5. **无障碍完善**：新增与既有主要弹窗具备焦点进入/陷阱/关闭恢复焦点、Esc/遮罩/关闭按钮工作；关键操作/回合状态有可读文本与 `aria-live`/标签；键盘可操作规则/音效/引导/回放/记录等新增控件；触控目标 ≥44×44px；桌面与 667×375/844×390/915×412 横屏无横向溢出且既有本地/在线/回放/存档行为不回归。
6. **质量门与文档**：`pnpm check`（新增单测与回归）、`pnpm build`、`pnpm test:e2e`（含生产预览 PWA 离线用例与体验/无障碍用例）全绿；文档同步；无 FR-13/14 占位。
7. **人工确认（需用户）**：真实浏览器打开生产构建确认可安装/离线打开并完成本地操作、界面显示“离线”提示；试听音效并验证静音持久化；查看规则说明与首次欢迎提示；手机横屏确认体验与焦点可用（自动化不替代真实设备确认）。

## 6. 风险 / 待定（请在审核时提出修改）

1. **PWA 离线范围**：只缓存应用壳/静态资源并支持**本地单机**离线；在线房间仍必须联网（离线时仅提示不可用，不排队/不同步）；Service Worker 仅生产构建注册，开发模式不注册以免干扰 HMR；E2E 增加生产 preview 服务器（构建+preview，端口 4173）验证真实 SW 离线刷新。是否接受？
2. **图标与音频素材**：图标项目原创生成（192/512 PNG 等，不依赖外部素材）；音效用 Web Audio API 现场合成（无音频文件、无新依赖、无版权素材）；默认开启但仅在首次用户手势后发声；静音偏好存 `localStorage` 键 `mahjong.settings.sound`。是否接受？
3. **规则/引导范围**：规则说明为静态中文分节对话框（不实现交互式教程/多语言/完整百科）；首次欢迎提示仅本地大厅首次显示，关闭标记存 `localStorage` 键 `mahjong.onboarding.dismissed`，之后仍可手动查看规则。是否接受？
4. **动效克制**：仅轻量 CSS 过渡/提示（≤200ms，不引入动画库/Lottie）；`prefers-reduced-motion` 下禁用/缩短；回放自动步进不依赖动画完成。是否接受？
5. **无障碍范围**：统一弹窗焦点陷阱/恢复、Esc/遮罩/标签/`aria-live`/键盘与触控检查；不引入 axe 等新依赖、不做外部 WCAG 认证承诺；SettlementPanel 焦点移入面板但不改变既有结算流程。是否接受？
6. **后续顺序**：FR-12 审核通过并实现后，继续 FR-13 规则变体（需新 ADR 调整规则配置/番表切换并保持默认国标口径）→ FR-14 账号/云端战绩/公开匹配（先拆子项再逐项确认）。是否按此推进？

## 7. 实现与自验收记录（2026-12-17）

- **PWA 落点**：
  - `apps/web/public/manifest.webmanifest`（名称/简体中文/standalone/landscape/`#08251f` 主题色、192/512 PNG any + 512 maskable）；`apps/web/public/icons/icon-192.png`（9,839 B）与 `icon-512.png`（34,379 B）由 `.tmp/gen-icons.mjs` 本地原创生成（纯手写 PNG 编码，无外部素材/无新增依赖/无新增第三方声明）；`apps/web/index.html` 增加 manifest、图标、apple-touch-icon、description。
  - `apps/web/public/sw.js`：`CACHE_VERSION='mahjong-shell-v1'`；预缓存静态壳 + 42 张牌面 + 构建注入 `PRECACHE_BUILD_ASSETS`；install `addAll` + `skipWaiting`；activate 清理旧 `mahjong-shell-*` + `clients.claim`；仅同源 GET，跳过 `/matchmake`、`/health`、`/api`、跨域、非 GET 与带 `Authorization` 请求；导航 network-first 回退缓存 `/index.html`/`/`，静态 cache-first；缓存匹配使用 `ignoreVary: true`（修复压缩静态资源带 `Vary: Accept-Encoding` 时断网缓存未命中的问题）。
  - `apps/web/vite.config.ts` 新增 `pwaPrecachePlugin`（`apply:'build'`，`closeBundle` 读取 `dist/assets` 并替换 `dist/sw.js` 占位，注入 `assets/index-*.js|css` 与 `assets/bot.worker-*.js`）；`apps/web/src/main.tsx` 仅 `import.meta.env.PROD && 'serviceWorker' in navigator` 在 window load 后注册 `/sw.js`，失败静默。
  - 离线 UI：`ui/useOnlineStatus.ts` 监听 `online`/`offline` 与 `navigator.onLine`；`LobbyView`（本地/在线）与 `OnlineEntryView` 显示 `offline-banner`（`role="status"`），恢复网络消失；`online/errors.ts` 将 `Failed to fetch`/`NetworkError`/`offline` 映射为中文网络不可用提示。
- **音效与动效落点**：
  - `ui/preferences.ts` 提供统一安全存储解析与 `SOUND_STORAGE_KEY='mahjong.settings.sound'`、`ONBOARDING_STORAGE_KEY='mahjong.onboarding.dismissed'`、`readStorageFlagOff`/`writeStorageValue`/`isOnboardingDismissed`/`dismissOnboarding`（损坏值/异常/`null` 安全降级）。
  - `ui/sound.ts`：`SoundKind` 6 种合成音（oscillator/gain，短音、无音频文件）；`isSoundEnabled`/`setSoundEnabled`/`playSound`；懒创建 `AudioContext` 并尝试 `resume`，无 `AudioContext`/异常静默；`useSoundPreference` 管理 `soundEnabled/toggleSound/playSound`；`LobbyView` 头部与 `TableView` 顶栏 `sound-toggle`（`aria-pressed`、`aria-label`、文案“音效开/音效关”）；`TableView` 从相邻快照派生弃牌/副露/轮到真人响应/结算（和牌或流局）提示音，不改 core/room/AI；`styles.css` 增加 `onboarding-in`/`settlement-in`/`dialog-in`（160–180ms）与按钮按压反馈，沿用 `prefers-reduced-motion: reduce` 将动画/过渡缩短至 `0.01ms`（计算值 <1ms）。
- **规则与引导落点**：
  - `ui/RulesDialog.tsx` 6 个分节覆盖 144 张含 8 花牌、自动补花/牌墙尾补牌、82 番/8 番起和、MCR 底分 8（自摸/点和/抢杠和支付）、轮庄、截胡、响应优先级与 15 秒超时、暗杠隐藏至结算、操作/键盘/横屏、单机/联机/房主权限/断线重连、本地存档/记录/回放、离线安装；`rules-dialog`/`rules-body`/`rules-close`，Esc/遮罩/关闭按钮。
  - `LobbyView`/`TableView`/`OnlineEntryView` 提供 `rules-button`（本地/在线大厅、牌桌、联机入口）；`App` 本地 `LocalGame`、`OnlineRoomView`、`OnlineFlow` 管理弹窗状态；`LobbyView` 本地首次显示 `onboarding-card`（`onboarding-rules`/`onboarding-dismiss`，写入 `mahjong.onboarding.dismissed='1'`），在线入口不显示。
- **无障碍落点**：
  - `ui/useFocusTrap.ts` 保存打开前焦点→聚焦首个可聚焦元素（无则容器 `tabindex=-1`）→Tab/Shift+Tab 循环→卸载/关闭恢复；应用于 `RulesDialog`、`RecordsDialog`、`ReplaysDialog`（列表态）、`ReplayPlayer`（含错误态）、`DissolveConfirm`（并支持 Esc 取消）、`SettlementPanel`（`hideReturnControl` 回放场景不启用以免抢占回放控制）；遮罩 `onMouseDown` 关闭时 `preventDefault()` 防止焦点丢失；既有 `phase-status` `aria-live`/按钮标签/≥44px 触控保持。
- **测试与质量门**：
  - 新增 `apps/web/tests/pwa.test.ts`（14 用例：音效偏好读写/损坏/异常/无 AudioContext；引导偏好；manifest 字段/图标 PNG 头与尺寸/42 张牌面/index 链接；vm 沙箱执行 `sw.js` 验证 install 预缓存 47 项含 42 牌面 + skipWaiting、activate 清理旧缓存 + claim、7 类绕过边界、导航离线回退与静态 cache-first 写缓存）与 `onlineHelpers.test.ts` 离线错误映射用例。
  - 新增 `e2e/pwa.spec.ts`（桌面 + 844×390，生产 preview 4173）：manifest/图标 200、SW 接管与缓存内容/无 bypass 路径、断网刷新离线本地大厅与离线横幅、离线补人机/开局/出牌并等待人机 Worker 行动、恢复网络；在线入口离线横幅与中文错误、恢复网络横幅消失。
  - 新增 `e2e/experience.spec.ts`（桌面 + 844×390；联机解散焦点仅桌面）：规则内容关键词/滚动/对话框视口内/无横向溢出/触控 ≥44px/Tab 焦点陷阱/Esc 与遮罩关闭恢复焦点；首次引导本地显示/在线不显示/关闭持久化/刷新不再显示/规则仍可打开；音效开关 `aria-pressed`/localStorage/刷新持久化/牌桌共用/牌桌规则入口；记录/回放对话框焦点陷阱/恢复与 reduced-motion 动效时长 <1ms；联机解散确认焦点陷阱/Esc 取消恢复焦点。
  - `playwright.config.ts` 增加生产预览 webServer（`build && preview`，4173）；`eslint.config.js` 为 `sw.js` 配置 service worker 全局。
  - 结果：`pnpm check` 全绿（31 个测试文件 / 308 个测试）；`pnpm build` 成功（Worker 75.22 kB、CSS 30.25 kB、主包 616.16 kB / gzip 190.15 kB、42 张牌面、manifest/sw/图标）；`pnpm test:e2e --reporter=line` 80 项：43 passed / 37 skipped（新增 PWA 2 用例桌面/844 通过，体验 5 用例中 4 个在桌面/844 通过、联机解散焦点仅桌面运行，其余手机工程跳过；全部既有本地/在线/续局/回放回归通过）。
- **人工验收建议**：用生产构建（或同源 server）在真实浏览器首次在线加载→确认可安装/添加到主屏幕及 manifest/图标→断网刷新进入本地大厅看到离线提示并完成选座/补人机/开局/出牌/结算→确认牌面与 Worker 离线可用→试听出牌/碰杠/结算提示音并切换静音、刷新保持→查看规则说明与首次欢迎卡关闭后刷新不再出现→手机横屏确认布局/焦点/触控；联机入口断网显示中文提示，恢复网络后可重试。
- **已知边界**：离线仅支持本地单机，不含离线在线对局/操作队列/Web Push/后台同步；SW 仅生产注册并依赖 HTTPS 或 localhost/127.0.0.1 安全上下文与根路径部署；音效仅在用户手势后发声，不提供音量混音面板/音乐/外部音频；规则为静态中文说明（无交互教程/多语言）；缓存/偏好清除站点数据即丢失；E2E 覆盖桌面/844×390/667×375/915×412 回归，但真实设备安装与听感仍需用户人工确认。
