# 功能规格：本地存档与续局（FR-09）

> 状态：已确认（2026-12-17 用户“规格通过”）· 实现完成并通过自动化自验收，待用户验收与真实浏览器人工确认　·　关联 PRD：FR-09　·　分支：feature/local-save-resume
> 归属阶段：P2　·　依赖：FR-03（房间状态机）、FR-04（本地房间运行时/记录摘要）、FR-06（本地 UI）　·　下游：无（FR-10~14 独立推进）

## 1. 背景与目标

P1 的本地单机房间只把昵称与已结束对局摘要保存在 `localStorage`，页面刷新/重新打开后总是回到全新大厅。FR-09 为本地单机模式增加**版本化的自动存档与续局**：每次本地房间状态变化后自动把完整房间/牌局快照写入浏览器 IndexedDB（单自动存档槽），刷新页面或重新打开后自动恢复原状态（大厅选座/人机/昵称、进行中的牌局、或已结算界面），并能在恢复后继续操作直到结算。存档损坏、版本不识别或 IndexedDB 不可用时安全降级为全新大厅，不阻塞游戏；在线房间仍走 FR-07/08 的内存房间与 `sessionStorage` 重连，不使用本地存档。

> FR-11 扩展：`LocalSaveRecord` 增加可选 `replayDraft` 字段（`saveVersion` 仍为 `1`，仅 `playing` 存档携带，旧存档可无此字段并正常恢复）；用于续局后补齐本地回放采集，详见 [`match-replay.md`](match-replay.md)。

## 2. 需求（要什么）

### 2.1 存储与版本化记录

- 存储介质：浏览器 **IndexedDB**（原生 API，不引入第三方依赖）；数据库名 `mahjong-local`、对象仓库 `saves`、固定单自动存档槽键 `current`；不写 `localStorage`（昵称与对局记录摘要键保持原样，不混用）。
- 存档记录为可 JSON 序列化信封（版本化）：
  ```ts
  interface LocalSaveRecord {
    saveVersion: 1; // 当前仅版本 1
    savedAt: string; // ISO 8601（由注入的 now() 生成）
    room: RoomState; // 完整房间状态（含进行中 GameState）
    decisionCounter: number; // 人机决策序号（用于恢复后确定性派生种子）
    recordedRounds: number[]; // 已写入本地对局记录的局号集合（防止续局/结算恢复重复记账）
  }
  ```
- `room` 是 `@mahjong/room` 的纯 JSON `RoomState`（含 `game: GameState` 中牌墙、四家手牌、花牌、暗杠、`pendingClaims`、`rngState`、`seed`、分数等全部续局所需状态）。存档仅供本地浏览器恢复使用，**绝不**进入 `LocalRoomSnapshot`、DOM、AI 请求、日志或网络；现有本地快照仍只暴露公开座位与真人 `PlayerView`。
- 存档写入/读取失败（IndexedDB 打开失败、隐私模式禁用、配额/事务异常、数据结构损坏）一律安全降级，不向 UI 抛错、不阻塞本地游戏。

### 2.2 自动保存时机与一致性

- **保存触发**：本地会话每次成功状态变更后自动保存当前完整房间状态：大厅操作（`selectSeat`/`fillBot`/`clearBot`/`setBotDifficulty`/`setNickname`/`returnToLobby`）、`startGame`、真人 `submitHumanAction`、每个人机动作应用、结算记录写入后。新建但未操作的初始大厅不强制写盘；首次操作即写入。
- **写队列与合并**：同一会话内的保存串行执行且只保留最新待写记录（连续快速动作/人机推进不会并发乱序写入）；`dispose()` 时若还有尚未开始的待写记录仍应尽力落地（不因切换页面/返回在线而丢失最后一次操作），写入失败静默降级。
- **记录防重**：每局 `settled` 仍只在进入结算时向 `mahjong.local.matchRecords` 追加恰好 1 条摘要；`recordedRounds` 随存档恢复，恢复 `settled` 状态时不得重复追加记录（若存档当前局已结算但集合缺失该局号，恢复时视为已记录）。
- **快照与确定性**：恢复后沿用存档中的 `decisionCounter` 继续人机决策种子派生；存档时未完成的人机在途请求不恢复，恢复后按正常调度重新评估并继续（不保存 Worker/定时器）。恢复后同一状态与动作序列在相同 runner 下行为可复现。
- **单人房间校验**：只接受本应用本地房间存档：`room.code === "MJHALL"`、`room.status !== "closed"`、恰好 1 名真人且 `playerId === "local-human"`、`hostSeat` 等于真人座位；`room` 通过 `assertValidRoomState`，存在 `game` 时通过 `assertValidGameState`。不满足任一条件视为损坏存档丢弃。（FR-13 起 `room.ruleConfig` 允许合法规则预设组合，`saveVersion` 仍为 1；旧标准存档兼容。）

### 2.3 读取、恢复与损坏/版本处理

- **读取时机**：本地模式启动/返回单机时异步读取存档；存在有效存档则恢复为与保存时一致的 `status`（`lobby` / `playing` / `settled`）：
  - `lobby`：恢复真人座位/昵称、已补人机与难度、`round`、`nextDealerSeat`。
  - `playing`：恢复完整牌局与当前 `PlayerView`（手牌、摸牌、花牌区、副露含暗杠、牌河、牌墙剩余、分数、当前阶段与合法动作）；若轮到人机则自动继续人机调度，若轮到真人/等待真人响应则等待真人操作；可继续完成整局并结算。
  - `settled`：恢复结算面板与公开结算信息、`round`/`nextDealerSeat`，可直接回大厅再开下一局；不重复写本地对局记录。
- **版本**：`saveVersion` 不是当前支持版本 `1`、JSON 损坏、字段缺失/类型错误、房间/牌局不变量校验失败：忽略该存档并尽力清理该槽（清理失败无妨），以全新大厅启动（昵称仍从已保存昵称读取）；不崩溃、不向 UI 抛异常。
- **读取失败/不可用**：`IndexedDB` 不存在、打开超时/抛异常或 `load()` 抛异常时按“无存档”处理并降级为不持久化（内存中可正常游戏，刷新不恢复）。
- **在线模式隔离**：地址带 `?room=CODE` 或切换到在线模式时不加载、不覆盖本地存档；返回单机时再读取/恢复。在线房间的 `sessionStorage` 重连记录与本地存档互不影响。

### 2.4 对外接口与 App 接线

```ts
interface LocalSaveStore {
  load(): Promise<unknown>;
  save(record: LocalSaveRecord): Promise<void>;
  clear(): Promise<void>;
}

interface LocalRoomOptions {
  // 既有字段保持不变：hostSeat/storage/now/botTimeoutMs/seedFactory/botRunner
  saveStore?: LocalSaveStore | null; // 缺省使用 IndexedDB 适配器；null 禁用存档
}

function createLocalRoom(options?: LocalRoomOptions): LocalRoomSession; // 保持同步：始终新建大厅，可保存后续变更
function loadLocalRoom(options?: LocalRoomOptions): Promise<LocalRoomSession>; // 异步：优先恢复有效存档，否则新建大厅
```

- `createLocalRoom` 保持同步新建语义以兼容既有测试/调用；`loadLocalRoom` 为首选启动入口（读取默认 IndexedDB 或注入 `saveStore`）。注入的 `LocalSaveStore` 供单测模拟异步/失败/损坏存储；`saveStore: null` 时完全不读写存档。
- `App` 仅在本地模式下调用 `loadLocalRoom()`：加载期间显示现有“正在准备牌桌…”启动态，完成后再挂载 `LocalGame`；切到在线模式时释放本地会话（待写存档继续落地），返回单机时重新加载/恢复；React StrictMode 双挂载通过取消标记 + 立即 `dispose` 避免僵尸会话/重复写入。
- `LocalRoomSnapshot` 与既有 UI 组件/`data-testid` 保持兼容：不新增可见存档/读档按钮，不改大厅/牌桌/结算交互与布局（无 P2 存档槽位 UI 扩展）。既有本地 E2E 中“刷新回到新大厅”的 P1 断言更新为“刷新恢复当前状态”，并新增续局 E2E。

### 2.5 不在本 FR 范围

- 联机房间存档/跨设备恢复、云端存档、账号（FR-14）；在线房间仍只在内存 + 标签页重连。
- 多个手动存档槽、导出/导入存档文件、存档管理 UI、云同步。
- 对局回放/动作日志/种子导出/逐步复盘（FR-11；FR-09 的存档仅供恢复当前状态，不提供回放 UI 或对外导出）。
- 困难 AI（FR-10）、PWA/离线壳/音效/教程（FR-12）、规则变体（FR-13）。
- 在线自动托管/AI 代打、多标签页实时同步（共享 IndexedDB 时按最后写入为准）、服务端持久化。

## 3. 设计（怎么做）

### 3.1 模块与文件

- `apps/web/src/local/save.ts`：常量（`LOCAL_SAVE_DB_NAME = 'mahjong-local'`、`LOCAL_SAVE_STORE_NAME = 'saves'`、`LOCAL_SAVE_KEY = 'current'`、`LOCAL_SAVE_VERSION = 1`）、`LocalSaveRecord`/`LocalSaveStore` 类型、`parseLocalSave(raw: unknown): LocalSaveRecord | null`（纯校验：版本/字段/JSON 安全浅深拷贝、`assertValidRoomState`、`assertValidGameState`、本地房间身份与状态检查）。
- `apps/web/src/local/saveStore.ts`（或合并入 `save.ts`）：`createIndexedDbSaveStore(): LocalSaveStore`：懒打开数据库（`onupgradeneeded` 创建 `saves` store）、`load` 读取 `current` 槽（不存在返回 `null`）、`save` 单事务 `put`、`clear` 删除键；所有错误转为 reject 由调用方静默降级；`indexedDB` 不存在时解析为 `null`（等效禁用）。`resolveSaveStore(storage?: LocalSaveStore | null): LocalSaveStore | null` 与现有 `resolveStorage` 同风格。
- `apps/web/src/local/session.ts`：抽出内部 `createSession(room, initialState, options)` 支持新建/恢复；保存队列（`pendingSave` + 串行 `flushSaves`）在 `refreshSnapshot`（结算记录写入之后）触发；恢复时初始化 `Set(recordedRounds)` 并对 `settled` 当前局号补登记防重；恢复 `playing` 后调用 `kickBots()` 继续人机；`dispose()` 不取消已排队的最后一次保存。
- `apps/web/src/local/types.ts` / `index.ts`：扩展 `LocalRoomOptions.saveStore?`，导出 `loadLocalRoom`、`LocalSaveRecord`、`LocalSaveStore`；`LocalRoomSession`/`LocalRoomSnapshot` 接口保持不变。
- `apps/web/src/App.tsx`：本地模式异步 `loadLocalRoom`（取消标记 + cleanup dispose，StrictMode 安全）；在线模式不加载本地存档；返回单机重新加载；加载态沿用启动屏。
- `packages/core`/`packages/room`：原则上不新增业务逻辑；如现有 `assertValidGameState`/`assertValidRoomState` 校验不足（例如对恢复态 `pendingClaims`/`rngState` 覆盖不足），仅补充校验测试或必要的不变量校验（不改变规则口径）。

### 3.2 保存/恢复流程

```text
loadLocalRoom(options):
  store = resolveSaveStore(options.saveStore)
  raw = await store?.load() (异常 -> null)
  record = raw == null ? null : parseLocalSave(raw)
  if raw != null && record == null: try store.clear()
  if record != null:
    session = createSession(record.room, { decisionCounter, recordedRounds, restored: true }, options, store)
    if room.status == 'playing': kickBots()
    return session
  return createSession(createRoom(本地默认昵称), fresh, options, store)

refreshSnapshot():
  snapshot = buildSnapshot(room)
  if settled && !recordedRounds.has(room.round):
    recordedRounds.add(room.round); appendLocalMatchRecord(buildRecord(...), storage)
  notify()
  requestSave() // 记录最新 RoomState + decisionCounter + recordedRounds

requestSave():
  if store == null: return
  pendingSave = buildSaveRecord()
  if saving == null: saving = flushSaves()
flushSaves():
  while pendingSave != null:
    record = pendingSave; pendingSave = null
    try await store.save(record) catch {} // 降级
  saving = null
```

### 3.3 测试策略

- **Web 单测（`apps/web/tests/localSave.test.ts` + 扩展 `localRoom.test.ts`）**：注入内存 `LocalSaveStore`：
  - 新建/大厅操作后按序自动保存且合并最新记录；`saveStore:null` 不读写；`save`/`load`/`clear` 抛错时游戏命令/快照不受影响；
  - `loadLocalRoom` 恢复大厅（座位/昵称/人机/难度/`round`/`nextDealerSeat`）、恢复进行中牌局（`status/round/seats/playerView` 与保存前一致、手牌/牌墙/阶段/合法动作一致）、恢复 `settled` 不重复追加本地记录且 `recordedRounds` 生效；
  - 恢复后继续人机调度完成整局/继续结算后可回大厅再开下一局；`decisionCounter` 恢复使后续人机决策种子与连续会话一致；
  - 损坏 JSON/错误 `saveVersion`/缺失字段/非法 `room` 或 `game` 不变量/非本地房间（room code/playerId 不符）→ 降级新大厅并尝试清理槽；加载异常→新大厅；异步写入期间再次变更只落盘最新状态；`dispose` 后最后一次待写仍落地且无通知/僵尸调度。
- **Playwright E2E（`e2e/local-resume.spec.ts`，桌面 + 844×390 手机横屏）**：真实 IndexedDB：
  - 大厅选座/补人机/难度/改名后刷新 → 恢复同一大厅状态；
  - 开局后出牌推进若干步（记录手牌/牌墙/局数）→ 刷新 → 恢复同一牌桌/手牌/牌墙/当前操作，继续完成整局；结算刷新仍停在结算且本地记录仍只有 1 条；
  - 回大厅开第 2 局后刷新 → 恢复第 2 局轮庄状态（更新既有 `local-game.spec.ts` 的 P1 “刷新回新大厅”断言）；
  - 从本地切换到联机入口再返回单机 → 恢复本地存档；页面无报错/无横向溢出。
- **回归**：`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿（本地 4 视口、在线 FR-07/08 用例不受影响）。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）；确认后更新 PRD FR-09 状态/验收、范围规则（P2 允许 FR-09 存档/续局，仍禁止 FR-10~14 占位）与 `architecture-invariants` 对应条目。
- [x] `apps/web/src/local/save.ts` / `saveStore.ts`：常量、`LocalSaveRecord`/`LocalSaveStore`、IndexedDB 适配器（懒打开/单槽/错误降级）、`parseLocalSave` 校验（版本/字段/room+game 不变量/本地身份）。
- [x] `session.ts` / `types.ts` / `index.ts`：`loadLocalRoom`、恢复初始化（`decisionCounter`/`recordedRounds`/人机恢复调度）、保存队列与 `dispose` 落地、`saveStore:null`/异常降级；保持 `createLocalRoom` 同步兼容。
- [x] `App.tsx`：本地模式异步加载/恢复、加载态、在线模式隔离、StrictMode 安全；更新本地 E2E 的刷新断言并新增 `e2e/local-resume.spec.ts`。
- [x] 单测（保存/恢复/失败/损坏/版本/防重复/确定性/队列）与全部回归测试。
- [x] 文档同步：PRD FR-09、API（本地 API/存档信封/IndexedDB 键）、ARCHITECTURE（本地存档机制/数据边界）、OPERATIONS（浏览器本地数据/清除站点数据/排障）、README、CHANGELOG、`docs/specs/local-room.md` 与 `table-and-lobby-ui.md` 的 FR-09 边界说明、范围/架构规则更新、本规格勾选；跑质量门并写 `.tmp/acceptance-fr09-2026-12-17.md`，提交用户验收（真实浏览器刷新/重开人工确认留待用户）。

## 5. 验收标准

1. **自动保存与版本化**：本地会话每次成功状态变更后自动写入 IndexedDB `mahjong-local/saves` 的 `current` 槽，记录含 `saveVersion:1`、`savedAt`、完整 `room`、`decisionCounter`、`recordedRounds`；写入串行合并且新状态覆盖旧状态；`saveStore:null` 时完全禁用；存档不含/不暴露任何新 UI 或快照字段。
2. **刷新/重开恢复**：大厅选座/补人机/难度/昵称后刷新恢复同大厅；进行中刷新恢复到同一座位、手牌、摸牌、花牌区、副露（含暗杠）、牌河、牌墙剩余、分数、局数、当前阶段与合法动作，并可继续完成整局结算；结算刷新仍为结算界面且本地记录不重复。
3. **恢复后继续运行**：恢复 `playing` 后若轮到人机自动继续调度并完成牌局，若等待真人则等待操作；`decisionCounter` 恢复后同一操作序列下后续人机动作确定；`recordedRounds` 防重使恢复 `settled` 不追加第二条记录；返回大厅后可继续开下一局（轮庄/局数保留）。
4. **损坏/失败降级**：损坏 JSON、非当前 `saveVersion`、字段/不变量不合法、非本地房间存档、`load`/`save`/`clear` 抛异常或 IndexedDB 不可用时均不崩溃、不阻塞游戏，按全新大厅或仅内存模式继续；损坏记录会被清理。
5. **模式隔离与生命周期**：在线模式（`?room=CODE`/好友联机）不加载/不覆盖本地存档，在线重连逻辑不受影响；返回单机可恢复本地存档；切到在线/卸载时待写存档仍落地；StrictMode 下不重复加载/不产生僵尸 Worker 或重复写入。
6. **兼容与质量门**：既有本地 4 视口（大厅/牌桌/结算/记录/键盘/竖屏/无障碍）与在线 FR-07/08 用例全部回归通过；新增本地存档单测与桌面 + 手机横屏续局 E2E 通过；`pnpm check`、`pnpm build`、`pnpm test:e2e` 全绿；文档同步；无 P2/P3 其他占位。
7. **人工确认（需用户）**：在真实浏览器完成一次本地对局，中途刷新/重开验证恢复原手牌与牌桌并可继续结算；清空站点数据后回到新大厅；该人工体验确认不替代自动化。

## 6. 风险 / 待定（请在审核时提出修改）

1. **单自动存档槽 + IndexedDB**：采用单一自动存档槽 `current`，不做多槽/导入导出/存档管理 UI；使用原生 IndexedDB，不回退 `localStorage`；不可用时降级为仅当前页面内存（刷新不恢复）。是否接受？
2. **恢复范围**：`lobby`、`playing`、`settled` 都恢复；结算恢复不重复写记录；存档包含本地完整 `RoomState`/`GameState`（含种子/牌墙/手牌），只存在本机 IndexedDB、不进快照/DOM/AI/网络；在线房间不存档。是否接受？
3. **API 形态**：新增异步 `loadLocalRoom(options?)` 作为启动/恢复入口，保留同步 `createLocalRoom` 新建语义；`LocalRoomOptions.saveStore` 可注入/`null` 禁用（默认 IndexedDB）；`LocalRoomSession`/`LocalRoomSnapshot` 接口与现有 UI 不变，不加存档提示/按钮。是否接受？
4. **异步写入竞态**：自动保存在后台串行合并、页面立即刷新时若 IndexedDB 事务尚未完成可能丢失最后一次操作（立即写入 + `dispose` 尽力 flush 缓解，不阻塞交互）。是否接受该浏览器异步存储边界？
5. **App 加载方式**：本地模式异步加载期间显示现有启动屏“正在准备牌桌…”，切到在线释放本地会话、返回单机重新加载恢复；多标签页共享同一 IndexedDB 时按最后写入为准、不做实时同步。是否接受？
6. **后续顺序**：FR-09 审核通过并实现后，按 FR-10（困难 AI）→ FR-11（对局回放）→ FR-12（PWA/体验）→ FR-13（规则变体）→ FR-14（账号/云端/匹配）顺序逐个起草规格并过审核闸；FR-14 范围较大，到该 FR 前会先拆分子项再确认。是否按此推进？

## 7. 实现与自验收记录（2026-12-17）

- **实现落点**：
  - `apps/web/src/local/types.ts`：`LocalSaveRecord`（`saveVersion: 1`）、`LocalSaveStore`、`LocalRoomOptions.saveStore?`；`LocalRoomSession`/`LocalRoomSnapshot` 接口保持不变。
  - `apps/web/src/local/save.ts`：`LOCAL_SAVE_DB_NAME = "mahjong-local"`、`LOCAL_SAVE_STORE_NAME = "saves"`、`LOCAL_SAVE_KEY = "current"`、`LOCAL_SAVE_VERSION = 1`；`parseLocalSave` 以 JSON 克隆 + `assertValidRoomState` + `assertValidGameState` + 本地房间身份（`MJHALL`、唯一在线 `local-human` 真人、房主=真人座位、默认规则）严格校验，规范化/排序去重 `recordedRounds` 并拒绝超出 `room.round` 的局号。
  - `apps/web/src/local/saveStore.ts`：原生 IndexedDB 适配器（懒打开并在 `onupgradeneeded` 创建 `saves`、单槽 `get/put/delete`、事务完成/错误/中止 Promise 化、`onversionchange` 关闭重置、异常降级）；`resolveSaveStore(undefined)` 在无 `window/indexedDB` 环境返回 `null`，`null` 明确禁用。
  - `apps/web/src/local/session.ts`：`createLocalRoom` 保持同步新建并启用保存；新增 `loadLocalRoom` 读取校验存档（损坏/未知版本/读取异常清理或忽略后回全新大厅）。`refreshSnapshot` 在结算记录写入后调用 `requestSave()`：保存完整 `RoomState` 克隆 + `decisionCounter` + `recordedRounds` + `savedAt(now)`，`pendingSave` 合并最新、`flushSaves` 串行单飞，异常静默；`dispose` 仍尽力落地最后待写记录。恢复时初始化 `recordedRounds`（`settled` 当前局补登记防重）与 `decisionCounter`，`playing` 经 `setTimeout(0)` 调度 `kickBots()` 继续人机（并对定时器在 dispose 时清理）。
  - `apps/web/src/local/index.ts` 导出 `loadLocalRoom`/`parseLocalSave`/存档常量与类型；`apps/web/src/App.tsx` 仅本地模式异步 `loadLocalRoom`（加载态沿用启动屏、取消标记 + cleanup dispose、StrictMode 安全），在线模式释放本地会话且不加载/不覆盖本地存档。
  - 测试：新增 `apps/web/tests/localSave.test.ts`（9 个用例）与 `e2e/local-resume.spec.ts` + `e2e/localSaveHelpers.ts`，更新 `e2e/local-game.spec.ts` 的刷新断言为“恢复当前状态”；范围规则 `scope-discipline.md`/`architecture-invariants.md` 同步仅放开 FR-09。
- **自动化结果**：`pnpm check` 全绿（**28 个测试文件 / 268 个测试**，新增 9 个本地存档单测）；`pnpm build` 成功（主包 575.93 kB / gzip 178.73 kB，Worker 62.07 kB，42 张牌面保留）；`pnpm test:e2e --reporter=line` **48 项：28 passed / 20 skipped**（本地续局用例在桌面 + 844×390 两个工程通过，其余手机工程按设计跳过；既有本地 4 视口与在线 FR-07/08 用例全部回归通过）。
- **自验收覆盖**：大厅选座/昵称/补人机/难度刷新恢复；进行中刷新恢复同手牌/牌墙/牌河/座位/局数并可继续到结算；恢复 `playing` 自动继续人机调度并有稳定流转；恢复 `settled` 刷新仍停在结算且本地对局记录保持 1 条（含 `recordedRounds` 缺当前局号时也不重复追加）；`decisionCounter` 恢复后同一存档的两次恢复会话产生相同的人机请求种子/视图/合法动作；损坏 JSON/未知版本/字段或 room/game 不变量失败/非本地房间/closed 存档均清理并降级新大厅；`load`/`save`/`clear` 抛异常时对局照常且后续可恢复写入；`saveStore:null` 禁用；保存串行合并只落盘最新、`dispose` 仍落地待写且不再通知；在线入口往返不破坏本地大厅存档；StrictMode 下正常加载与销毁。
- **边界与人工验收**：真实浏览器手动刷新/重开/清空站点数据体验与真实手机横屏确认仍需用户执行（步骤：本地大厅选座/补人机/改名 → 刷新确认恢复；开局出牌后刷新确认手牌/牌墙/操作一致并继续结算；结算刷新确认不重复记录；清空站点数据后回到新大厅）。已知边界：IndexedDB 异步写入在“操作后立刻刷新且事务未完成”的极短窗口可能丢失最后一次操作；多标签页共享 IndexedDB 以最后写入为准；存档含本地完整牌局状态只存本机 IndexedDB，不进入快照/DOM/AI/网络；不做多存档槽/导入导出/联机存档/回放导出。
