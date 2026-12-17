---
name: mahjong-dev
description: 本仓库的纯网页版大众麻将房间制游戏开发指南（标准国标麻将：144 张含 8 花牌与补花、82 番（81 牌型 + 花牌每张 1 番）、4 人、可吃碰杠、8 番起和、MCR 底分 8 计分与每局轮庄；房间内真人与人机可自由补位、玩家可自选座位，支持单机与好友联机，桌面与手机横屏可玩）。只要任务涉及本仓库的房间/座位/人机补位、规则引擎、听牌/向听/牌效率/AI 出牌、牌桌 UI 与交互动画、手机横屏适配、存档/回放、PWA 离线、或好友联机（Colyseus/WebSocket），就先读本技能。Use whenever working on this Mahjong repository: room seats, bot filling, rules, shanten, AI bots, table UI, mobile landscape, offline saves, replays, or online multiplayer.
---

# 麻将项目开发指南

## 项目目标

**房间制的多人大众麻将**：一个 4 座房间里，每个座位可以是真人或人机，空位可补人机；玩家开局前自选座位。

- 典型场景 A：1 名玩家 + 3 个人机，离线单机可玩。
- 典型场景 B：2 名好友 + 2 个人机，通过房间码/链接进入同一房间。
- 典型场景 C：3 名好友 + 1 个人机；4 名好友 + 0 个人机；以此类推。
- 单机模式不是另一套游戏，而是“本地房间”：同样的房间/座位模型，只是连接和 AI 都在本地。

**默认规则口径：大众麻将房间玩法 + 标准国标 82 番（81 牌型 + 花牌每张 1 番、144 张含 8 花牌与补花、4 人）**。规则裁决以 ADR-0009（取代 ADR-0007）与 `docs/specs/scoring-and-settlement.md` 为准。

默认基线（用户未另行指定时按此实现）：

- 144 张牌：万/筒/条 1–9 各 4 张（108 张）+ 东南西北中发白各 4 张（28 张）+ 8 张唯一花牌 `f1`–`f8`（春、夏、秋、冬、梅、兰、竹、菊）。
- 4 人；庄家 14 张、闲家 13 张；逆时针摸打；一名玩家和牌/流局后本局结束。
- 可吃、碰、杠（明杠/补杠/暗杠）、点炮胡、自摸、抢杠胡；吃只能吃上家且只能是序数牌。
- 起手/摸到/杠后补到花牌立即公开亮出并从牌墙尾自动补牌直到普通牌；花牌不进入手牌/副露/弃牌，公开属于该座位，每张计 1 番（计入 8 番起和与结算）。
- 番型采用国标 82 个番种（81 牌型 + 花牌 1 番/张），按 MCR 排除/不重复原则计分；**8 番起和**；MCR 底分 8：自摸其余三家各付 `8+番数`，点和/抢杠和由放炮/补杠者付 `8+番数`、其余两家各付 8；每局结束后庄家轮换到下家（不连庄）。
- P1 固定实现上述标准国标 82 番、144 张补花、8 番起和、MCR 支付、每局轮庄与截胡；番表切换/其他规则变体、包三家/错和罚分、一炮多响、完整 16 局流程不在 P1，**不预留占位字段/UI**。

## 推荐技术栈

- **语言/包管理**：TypeScript strict + pnpm workspace。
- **规则与 AI**：`packages/core`（纯规则状态机）、`packages/room`（房间/座位/房主/开局状态机）、`packages/ai`（策略接口与启发式 AI）。
- **前端**：**纯网页版**——桌面与手机浏览器共用同一份 Web 构建，**手机横屏必须可完成整局**；不做 Electron/Tauri 桌面壳或原生 App。`apps/web`，React + Vite + TypeScript；牌面用 SVG + HTML/CSS 布局，动画用 CSS transition 或 Motion；状态用 Zustand 之类的轻量 store。牌桌按横屏紧凑高度设计（典型 375–430 CSS px）：使用 `100dvh`、`env(safe-area-inset-*)`、`viewport-fit=cover`，关键按钮点击区域 ≥44×44 CSS px，不依赖 hover，禁止页面级横向滚动；对局中竖屏显示旋转提示，大厅可纵向滚动。**不引入 Phaser/Pixi**，除非明确要做纯 Canvas 牌桌特效层。
- **AI 执行**：离线时在 Web Worker 跑；联机时由权威服务器运行或由服务器调度。主线程只负责展示与收集玩家操作；AI 决策有超时预算与降级策略。
- **测试**：Vitest（规则单测、房间/座位状态机测试、模拟对局、黄金回放）；Playwright 用于关键 UI 流程。
- **联机**：`apps/server`，Colyseus 0.18 权威服务器；本地房间与在线房间共用 `packages/core`、`packages/room`、`packages/protocol`。

## 目录与依赖方向

```text
apps/web        -> packages/core, packages/room, packages/ai, packages/protocol
apps/server     -> packages/core, packages/room, packages/ai, packages/protocol
packages/room   -> packages/core, packages/protocol
packages/ai     -> packages/core（仅纯函数与类型；不依赖 room/protocol/DOM/Node）
packages/protocol -> 仅类型/事件/接口，可被所有包引用
packages/core   -> 无 DOM、无 React、无 Node、无随机源依赖
```

依赖只能从左向右。`packages/core` 不能 import 其他本地包，也不能读取系统时间或 `Math.random()`；随机性由注入的 seeded RNG 提供。

## 房间与座位模型（核心，不是附属功能）

### 座位

- 固定 4 个逻辑座位 `SeatIndex = 0 | 1 | 2 | 3`，对应行牌顺序、门风/圈风与庄家轮转；**逻辑座位与 UI 位置分离**：游戏界面默认把自己转到下方，但座位号/门风徽标必须清楚显示。
- 每个座位在房间里有三种占用状态，人机数量就是“人机座位数量”，不要再维护一个独立的 `botCount` 造成双份真相：

```ts
type SeatOccupant =
  | { kind: "empty" }
  | { kind: "human"; playerId: string; name: string; ready: boolean; connected: boolean }
  | { kind: "bot"; botId: string; name: string; difficulty: "easy" | "normal" | "hard" };

interface RoomState {
  code: string;
  hostSeat: SeatIndex;
  seats: [SeatOccupant, SeatOccupant, SeatOccupant, SeatOccupant];
  status: "lobby" | "playing" | "settled";
  ruleConfig: RuleConfig;
  game: GameState | null; // status=playing 时存在
}
```

- 开局前（`lobby`）：真人可选任意空座加入；已在座真人可换到另一个空座；房主可把空座填成人机/调整人机难度/把机器人座位清空；所有座位都必须是真人或人机，且至少 1 名真人，房主才能开始。若还有空座，提供“一键补满人机”，但不要偷偷替房主决定难度。
- 游戏中（`playing`）：座位锁定，任何人不能换座/踢座位；掉线真人保留座位并允许重连（见联机部分）。
- 结算后（`settled`）：可以留在房间再来一局；换座/改人机/改规则只能回到 `lobby` 后进行。
- 房主离开：优先把房主转给座位号最小的在线真人；没有其他真人时关闭房间。房主权限（补人机、清空人机、开始游戏）必须在服务端校验，不能只靠 UI 隐藏按钮。

### 核心与房间的分工

- `packages/core` **只知道 4 个逻辑座位和规则**，不知道座位上坐的是人还是机器；`applyAction` 只接受合法动作。
- `packages/room` 负责：加入/离开、选座/换座、房主、补/删人机、准备、开局条件、局间状态、重连占位。它不关心网络实现细节。
- 谁来为某个座位出牌由外层“会话/控制器”决定：真人座位等待客户端动作；人机座位调用 `packages/ai`。AI 只拿到该座位的 `PlayerView`，选出的动作也必须走同一个合法性校验入口。
- 本地房间与在线房间必须共用 `RoomState` 与开局规则，避免“单机一个样、联机一个样”的规则漂移。

### 座位选择与规则的关系

- 选座位改变的是逻辑座位号，从而影响初始门风、逆时针行牌顺序和庄家轮转；不要把 UI 下方位置当成座位号。
- 初始庄家如何确定（固定座位 0 / 随机种子 / 房主设置）由 `RoomConfig` 或规则配置定义并测试；之后庄家按规则轮转。
- 大厅和牌桌都显示 4 个座位（东南西北或 1–4 号位）、占用者、人机难度、房主标记；空座必须可点击选择，已占座位不可被顶替。

## 不可破坏的约束

1. **纯函数优先、可序列化**：核心状态、房间状态、动作、事件都是普通 JSON 数据；不得把类实例、Map/Set、函数或闭包藏进对外状态。每个动作都能日志化、回放、哈希校验。
2. **确定性**：同一初始种子 + 同一动作序列 = 同一结果。洗牌、发牌、AI 随机选择、开局选庄都必须使用注入的 RNG。
3. **信息隔离**：AI 和网络客户端只能拿到对应座位的 `PlayerView`（自己的手牌 + 公开信息：牌墙剩余数、弃牌、副露、分数、庄家/圈风/门风等），不能拿到其他玩家的手牌或牌墙顺序。`core` 内部可以看全量状态，对外出口必须按座位裁剪。
4. **动作合法性集中校验**：`getLegalActions(state, seat)` 是唯一来源；`applyAction` 再校验一次。联机时服务器不能信任客户端发来的动作，也不能信任客户端自称的座位/房主身份；必须由会话身份映射到座位。
5. **规则变更先写测试**：听牌/向听、胡牌判定、番型、结算、吃碰杠、抢杠胡、一炮多响等边界用 Vitest 覆盖；规则引擎采用测试先行（先加载 `test-driven-development`，用 `vitest` 写测试）。房间选座/补人机/开局条件也要有状态机单测。UI 关键流程用 E2E。
6. **规则口径显式但不过度配置**：`RuleConfig` 只描述 P1 默认口径（`minFan=8`、`allowMultipleWinners=false`、`allowRobbingKong=true`；每局轮庄固定），不提供规则切换 UI、不实现非默认分支；不预留 `tileset`/`flowers`/`fanCap`/包三家/错和罚分等字段。默认口径以 ADR-0007 与 FR-02 规格为准。
7. **素材合规**：只引入 CC0/CC-BY 或明确允许商用的素材，来源与许可证写入 `CREDITS.md`。不提交来源不明的图片、字体、音效。
8. **联机安全**：加入房间用房间码/链接；发送动作必须绑定 `sessionId -> seat`；开局、补人机、清空人机、换座等操作只允许房主或规则允许的本人执行。重连令牌不能可猜测，不能把其他玩家座位数据下发给客户端。

## 大众麻将的最小规则骨架

实现时以此为准，并在 `docs/rules.md`（或代码内规则配置旁的说明）固化为可测试条目：

- **牌与座位**：144 张（万/筒/条各 1–9 各 4 张 + 东南西北中发白各 4 张 + 8 张唯一花牌 `f1`–`f8`）。庄家 14 张，闲家 13 张；逆时针行牌。
- **补花**：起手或摸到/杠后补到花牌时公开亮出并从牌墙尾补牌直到普通牌；花牌不进手牌/副露/弃牌，每张计 1 番；牌墙无普通牌可补时流局（详见 ADR-0009）。
- **摸打**：玩家摸一张、打一张；牌墙摸完无人和牌为荒庄/流局。每局结束后庄家轮换到下家（国标不连庄）。
- **吃**：只能吃上家打出的序数牌，组成同花色顺子；字牌不能吃；吃后由该玩家打出一张。
- **碰**：任意玩家打出的牌，手里有同牌两张即可碰；碰后由该玩家打出一张。
- **杠**：直杠（手里有三张，别人打出第四张）、补杠（已碰后再摸到第四张）、暗杠（手里四张）；杠后从牌墙尾部补一张再打出一张。补杠可被抢杠胡，暗杠不可抢（按配置）。
- **响应优先级**：胡 > 杠 > 碰 > 吃；同级按逆时针离出牌者由近及远决定。多家可和同一弃牌时取最近者截胡，不做一炮多响。
- **和牌结构**：4 面子（顺子/刻子/杠）+ 1 对将，或特殊牌型（七对/连七对、十三幺、全不靠、七星不靠）；牌型合法性、82 番识别（含花牌）、排除/不重复计番与 8 番起和全部走 `scoring.ts` 的国标番表与规则。
- **番型基线**：采用 `https://mahjongo.com/zh/chinese/fan` 的国标 82 番表（81 牌型 + 花牌每张 1 番），8 番起和；排除/不重复关系以国标规则与 PyMahjongGB/Botzone 参照核对，不要凭记忆写死。
- **结算（MCR 底分 8）**：设番种总分 `F>=8`；自摸其余三家各付 `8+F`；点和/抢杠和由放炮/补杠者付 `8+F`、其余两家各付 8；流局全 0；任何结算 `scoreChanges` 之和为 0。P1 不做包三家、错和罚分、庄家加倍。
- **边界情况清单**：吃碰杠后的出牌顺序、杠后补牌与牌墙耗尽、抢杠胡、截胡优先级、最后一张牌、暗杠/补杠限制、番种互斥与不重复计番。逐条写成测试用例。

## 子技能路由

- 牌桌视觉、配色、字体、动效方向：加载 `frontend-design`；需要更强的页面/组件实现时可参考全局 `frontend-dev`。
- 规则引擎测试、AI 模拟：加载 `vitest` 与 `test-driven-development`。
- 后端/联机协议、房间认证与部署：全局 `fullstack-dev`；**只要涉及 Colyseus 或 `@colyseus/schema`，必须先加载 `colyseus`**，按它要求先确认版本（当前目标 0.18 / schema 5），不要凭旧记忆写 `Room<State>`、`getStateCallbacks` 或 `colyseus.js`。
- 需要查新技能或评估外部技能：`find-skills`。

## 外部资源

见 `references/resources.md`。原则：

- 开源项目优先作为**规则参考、算法思路、测试向量**；直接复制代码前核对 LICENSE，GPL/AGPL 代码不进入闭源或未定许可证的分发物。
- 牌面素材：FR-06 采用 `zddd312/mahjong-tiles` 的 42 张 PNG（34 普通 + 8 花牌，272×360 透明自带牌身，M+ 字型授权允许商用/修改/分发）；必须保留许可证与来源署名到 `THIRD_PARTY_NOTICES.md`，牌背自绘；不要再按“无花牌 136 张”选素材。
- 规则口径有疑问时，先查资源文档中的参考实现并写清差异，不要默默猜测。

## AI 设计约定

接口固定为：

```ts
interface MahjongBot {
  chooseAction(view: PlayerView, legal: LegalAction[], ctx: { difficulty: Difficulty; rng: Rng; deadlineMs: number }): Promise<Action> | Action;
}
```

难度分层：
- **简单**：偏随机 + 基础向听，偶尔失误，适合新手。
- **普通**：向听数 + 有效进张（ukeire）+ 基本牌效 + 简单防守；会对吃、碰、杠、胡做基本收益判断。
- **困难**：在普通基础上加入手牌价值/番型倾向（如门前清 vs 副露的取舍）、对手弃牌与副露的有限读牌、带时间预算的浅层模拟；不要为了“强”而让 AI 看隐藏信息。

AI 结果必须可回放，耗时不能阻塞 UI；Worker/服务器决策超时返回合法兜底动作。

## 本地房间与在线房间

- 统一定义 `GameSession`/`GameTransport` 等会话接口，但本地与联机共享的是 `packages/room` 的**规则与状态机**，传输层各自适配：
  - **本地房间**：`apps/web/src/local` 运行 `RoomState` + `core` + Worker AI（FR-04 已实现：固定 1 真人 + 3 人机、大厅选座/补删人机/难度、昵称可改并本机记住、本地对局记录摘要最多 50 条；`getSnapshot`/`subscribe` 只暴露公开座位与真人 `PlayerView`）；本地不做同机多真人，若产品需要再单独设计。FR-06 已在 `apps/web/src/ui/` 接入大厅/牌桌/结算/对局记录界面与 42 张 `public/tiles/*.png` 牌面，Playwright 4 视口 E2E 已覆盖真实 Worker 线程整局。
  - **在线房间**：`apps/server` 运行权威 `RoomState` + `core`（FR-07/FR-08 已实现：`OnlineRoomController` 委托 room/core/ai，`MahjongRoom` 用 6 位房间码作为自定义 `roomId` + presence 唯一注册、Schema 公开状态 + `StateView` 按会话下发自己的 `PlayerView` 与私有 `reconnectToken`、`command` request/response + `requestId` 去重、revision 同步、最小服务端人机、默认 15 s 响应超时自动过并含离线者；FR-08 应用层 192 bit 重连令牌与轮换、`onDrop` 保座/暂停、60 s 重连窗口与过期语义、无真人清理、房主解散 `dissolveRoom`/`roomClosed`、`autoDispose=false` 与显式销毁，不使用 Colyseus `allowReconnection`；`apps/web/src/online` 通过 `@colyseus/sdk` 接入，`?room=CODE` 链接与 `sessionStorage` 自动恢复、断网退避重连、重连/过期/关闭 UI、页面内解散二次确认）。
- 联机流程：房主建房并选规则 → 得到房间码/分享链接 → 好友加入并在 4 个座位中选空座 → 房主把剩余空位补成人机（设置难度）→ 所有座位满且至少 1 名真人后房主开始 → 游戏中服务端校验每个动作并只下发各自 `PlayerView`。
- 掉线处理（已按 FR-08 口径实现）：`playing` 期间掉线的真人不立即释放座位，保留座位与重连令牌并启动 `RECONNECT_WINDOW_MS`（默认 60 s）窗口；轮到该玩家非响应操作时房间自然等待（无倒计时/不 AI 代打），响应窗口仍按 15 s 自动过（含离线者，重连成功获得新窗口）；窗口过期后大厅/结算释放座位，对局中保留离线座位但令牌失效；房主掉线自动转交且重连不拿回；房主可 `dissolveRoom` 解散；全部离线超过 `ROOM_CLEANUP_MS` 清理房间。禁止悄悄让 AI 接管真人手牌。
- 在线房间阶段才引入 Colyseus 依赖；先把 `RoomState` 和本地房间跑通，并保留可序列化状态与动作日志，后续直接挂到权威服务器上。

## 工作流程

1. 读本技能、`references/resources.md`，以及 `docs/PRD.md`、`docs/ARCHITECTURE.md`、相关 `docs/adr/*` 与 `.claude/rules/`（项目采用 SDD，规格/ADR 先行）。
2. 确认任务属于哪个阶段、是否触碰规则/房间口径；新功能先写/更新 `docs/specs/<feature>.md`，规则或座位规则有歧义先列出来并选一个明确口径。
3. 核心逻辑与房间状态机先写失败测试（红），再实现到绿；每完成一个规则点补边界测试。
4. 每局模拟/回放跑守恒校验：牌数守恒、动作合法、分数守恒、无非法状态、同种子可复现；房间测试覆盖选座冲突、补/删人机、不满 4 座不能开局、房主权限、重连占位。
5. 改完运行类型检查、单测、关键 E2E；不要用“看起来对”代替测试结果。

## 完成定义

- 新规则/番型：有对应单测 + 至少一个整局模拟/黄金用例；`RuleConfig` 可切换且默认口径写清。
- 新房间/座位功能：有状态机单测（合法与非法转移）；验证“2 真人 + 2 人机”和“1 真人 + 3 人机”至少两条路径；权限在服务端/领域层校验。
- 新 AI 策略：只依赖 `PlayerView`，不读隐藏信息；有对局统计或回放验证；不阻塞主线程。
- 新 UI 流程：桌面与手机横屏基准视口（667×375、844×390、915×412）可用；不横向溢出、安全区不遮挡、触控目标 ≥44px、竖屏有旋转提示；键盘可达、减少动效偏好可用；关键路径有 E2E，手机横屏需真机人工确认。
- 改动联机相关：先加载 `colyseus`，保持 `core`/`room` 与传输层解耦。
