# 功能规格：账号、云端战绩、好友房对局详情与大厅超时解散（FR-14）

> 状态：已确认（2026-12-18 用户“规格通过”）· 已实现并通过自动化验证（待用户验收）　·　关联 PRD：FR-14　·　分支：feature/account-cloud-records
> 归属阶段：P3　·　依赖：FR-01~FR-03（规则/房间）、FR-07/08（在线房间/重连/解散）、FR-09~FR-13（本地存档/回放/规则变体/体验）　·　下游：无

## 1. 背景与目标

P1/P2 与 FR-13 已完成规则、4 座房间、本地单机、在线好友房间与断线重连、本地存档/回放、PWA 与规则变体；但所有在线房间仍只存在服务器内存，玩家离开或房间销毁后无法回看历史，且没有账号与云端战绩；另外好友房若创建后一直不开始对局，只能依赖“无在线真人 60 s 清理”，有人在线但迟迟不开局时会长期占用房间码。

FR-14 按用户确认范围**一次性做一个大规格**，不拆子阶段：

1. **可选账号与隐私保护**：保留访客模式（本地单机/好友房仍可完全匿名使用）；新增可选“用户名 + 密码”账号（无邮箱/手机/第三方登录）；登录用户名只用于登录且**不展示给其他玩家**，对局内只展示可编辑的昵称；密码使用 scrypt 加盐哈希，会话使用随机令牌哈希 + HttpOnly Cookie，数据最小化且不写敏感日志。
2. **SQLite 持久化**：使用 Node 内置 `node:sqlite`（无 ORM/Redis/外部数据库依赖）建立 `accounts`/`sessions`/`online_hand_records` 与迁移机制；单实例服务器（沿用现有部署边界）。
3. **云端战绩（仅在线对局）**：登录用户参与的**在线好友房**每局结算后自动写入云端战绩（每局一条公开牌型与点数摘要）；“我的战绩”可查看汇总（总场次/和牌次数/净点数/最高番）与分页列表、每局牌型（番种与番数）与点数（各家分数变化/累计分数）。本地单机对局不自动上传（仍只保存在本机）。
4. **好友房每局详情**：在线好友房内所有参与者（含未登录访客）可在房间存续期间查看“本房对局”列表，逐局查看牌型、番数、底分与各家分数变化；登录用户的同一份数据另写入其云端战绩，房间销毁后仍可查看。
5. **大厅 10 分钟未开始自动解散**：房间处于大厅且 10 分钟内未开始对局时自动解散并通知房间内玩家（释放房间码）；可配置毫秒数便于测试/运维。
6. **不做公开匹配/公开房间列表**：FR-14 不实现随机匹配、公开大厅或房间发现；好友房继续通过房间码/分享链接进入。

## 2. 需求（要什么）

### 2.1 访客与账号边界（隐私优先）

- **访客保留**：未登录用户可正常本地单机、创建/加入好友房、断线重连、查看本房对局详情；所有现有访客流程不要求登录；访客不写入云端战绩。
- **账号可选**：登录入口仅在用户主动点击时出现，不阻断游戏；登录用户可本地单机（本地记录仍只在本机，不上传）或在线好友房（参与在线对局结算自动写云端战绩）。
- **数据最小化**：账号仅保存 `username`（登录名）、`password_hash`、`nickname`（展示昵称）、`created_at`/`updated_at`；不收集邮箱、手机号、真实姓名、生日、地区、头像上传；不引入第三方分析/广告/字体/登录 SDK。
- **登录名与展示昵称分离**：
  - `username`：仅用于登录与本人账号信息；规则 `^[A-Za-z0-9_]{3,24}$`，统一转小写后唯一；**永不**出现在房间公开状态、牌局视图、聊天/事件、其他玩家的接口或云端战绩响应中；仅在本人 `GET /api/auth/me`、登录/注册响应（本人）中返回。
  - `nickname`：展示昵称，沿用房间昵称规则（trim 后 1–16 码点、无控制字符）；注册时可选填，未填则生成不暴露登录名的默认昵称（如 `牌友` + 6 位随机数字）；可在账号设置修改；可与其他账号重复（房间内仍按现有规则不得重名）；在好友房大厅仍可按现有 `renameHuman` 修改本房间内显示名（不自动改账号昵称）。
- **密码规则**：长度 8–64 个字符（不强制大小写/符号组合，禁止纯空白？允许任意可见字符但不允许控制字符？按 UTF-8 长度限制 ≤72 字节或 64 字符；实现取 trim 后长度 8–64 且不含控制字符）；注册需二次确认（前端）；改密需当前密码；无邮箱/手机/安全问题找回密码——忘记密码无法找回（需明确在 UI/文档提示），登录后可改密；接受此边界须在规格审核确认。
- **账号状态与登录**：
  - 注册成功即登录（创建会话并写 Cookie）；登录成功轮换新会话；登出撤销当前会话并清 Cookie；改密后撤销该账号其他会话（保留当前或全部重新登录，优先保留当前）；删除账号需输入密码确认，事务内删除该账号的所有会话与云端战绩并清 Cookie，不可恢复。
  - 会话有效期 30 天（可配置用于测试）；Cookie 名 `mahjong_session`；`HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`，生产/HTTPS 时加 `Secure`（开发 `127.0.0.1`/HTTP 不带 Secure）；Cookie 值仅为高熵随机会话令牌（≥256 bit）；数据库只存其 SHA-256 哈希。
  - 在线房间账号绑定：`MahjongRoom.onAuth` 从握手 Cookie 解析有效会话（缺失/过期/无效按访客），仅内部把 `accountId` 绑定到玩家记录（不写入公开状态/PlayerView/日志）；重连沿用原玩家记录的 `accountId`（即使 Cookie 已过期/退出也不改变该座位既有绑定）；新加入按当前 Cookie 判断；登出后新开房间为访客。
- **隐私声明与删除**：
  - 登录/注册/账号设置界面提供简短中文隐私说明：“仅收集用户名、密码哈希与展示昵称；用户名不会展示给其他玩家；仅在线对局结算摘要用于云端战绩；不收集邮箱/手机；可随时修改昵称、清空战绩或删除账号。”
  - 提供 `DELETE /api/records`（清空本人云端战绩）与 `POST /api/auth/delete`（密码确认后删除账号及关联会话/战绩）；服务端日志不得包含密码、会话令牌、Cookie 原文或登录用户名（仅记录错误码、请求方法/路径、账号内部数字 ID 可选）。

### 2.2 服务端认证与账号 API（REST）

- 所有 `/api/auth/*`、`/api/records*` 为 JSON REST（`Content-Type: application/json`，响应不缓存 `Cache-Control: no-store`）；错误统一 `{ error: { code, message } }`，`message` 为简体中文。
- **错误码（账号 API）**：`INVALID_REQUEST`（结构/长度/控制字符）、`INVALID_USERNAME`（格式不合法）、`WEAK_PASSWORD`（密码长度/字符不合法）、`USERNAME_TAKEN`（注册重名）、`INVALID_CREDENTIALS`（登录/改密/删除时用户名或密码错误，统一不暴露账号是否存在）、`UNAUTHENTICATED`（未登录/会话过期）、`RATE_LIMITED`（触发限流）、`SERVICE_UNAVAILABLE`（数据库异常）、`NOT_FOUND`（战绩不存在/不属于本人）。
- **接口**：
  - `POST /api/auth/register` 请求 `{ username, password, nickname? }` → `201 { account: { username, nickname, createdAt } }` + `Set-Cookie`；用户名非法 `INVALID_USERNAME`、密码弱 `WEAK_PASSWORD`、重名 `USERNAME_TAKEN`、昵称非法 `INVALID_REQUEST`。
  - `POST /api/auth/login` 请求 `{ username, password }` → `200 { account }` + `Set-Cookie`；错误统一 `401 INVALID_CREDENTIALS`（不区分用户不存在/密码错）；不存在用户也执行一次 dummy scrypt 校验以降低时间侧信道。
  - `POST /api/auth/logout` → `204` 并清 Cookie（无会话幂等 204/401 均可，规范取 204）。
  - `GET /api/auth/me` → `200 { account: { username, nickname, createdAt } }` 或 `401 UNAUTHENTICATED`（仅本人可见 username）。
  - `PATCH /api/auth/me` 请求 `{ nickname }` → `200 { account }`；登录后可改展示昵称。
  - `POST /api/auth/password` 请求 `{ currentPassword, newPassword }` → `204`；校验当前密码与新密码强度，轮换/撤销其他会话（保留当前）。
  - `POST /api/auth/delete` 请求 `{ password }` → `204`、清 Cookie、事务删除账号/会话/云端战绩；密码错误 `INVALID_CREDENTIALS`。
- **安全中间件**：
  - CORS：仅允许 `WEB_ORIGIN` 显式白名单来源（默认 `http://127.0.0.1:5173,http://localhost:5173`）；对这些来源返回 `Access-Control-Allow-Origin: <origin>` 与 `Access-Control-Allow-Credentials: true`（**不得**与 `*` 混用）；若配置为 `*`，/api 账号接口需拒绝跨源凭证请求或要求显式白名单（实现选择：`WEB_ORIGIN=*` 时账号 API 仅允许无 Origin/同源，文档明确）。
  - CSRF/来源校验：所有非 GET 账号 API 校验 `Origin` 属于允许来源（或同源无 Origin 的测试请求可配置）；要求 JSON `Content-Type`；`SameSite=Lax` Cookie；请求体大小上限 16 KB。
  - 速率限制：内存滑动窗口默认每 IP 每 5 分钟最多 20 次注册/登录尝试，并可按 IP+规范化用户名限制连续失败（如 5 次/15 分钟）；触发返回 `429 RATE_LIMITED`；限速器可注入时钟/参数用于测试，不持久化 IP。
  - 密码学：Node `crypto.scrypt` 异步 + 随机 16 字节盐（N=16384,r=8,p=1,keylen=64；参数随哈希记录编码如 `scrypt$16384$8$1$<salt>$<hash>`）；`timingSafeEqual` 比较；会话令牌 `randomBytes(32)` base64url，数据库存 SHA-256 hex。
  - 输入校验：用户名/密码/昵称长度与字符检查、用户名统一小写；所有 SQL 使用预编译参数，不拼接字符串。

### 2.3 SQLite 持久化与数据模型

- **驱动**：Node 内置 `node:sqlite` 的 `DatabaseSync`（无新增第三方依赖、无 ORM）；数据库文件路径由 `MAHJONG_DB_PATH` 配置，默认仓库根 `data/mahjong.sqlite`（目录不存在则创建；`data/` 与 `*.sqlite*` 加入 `.gitignore`）；测试支持 `:memory:` 或临时文件；启动时开启 `PRAGMA foreign_keys = ON`、文件库 `PRAGMA journal_mode = WAL`、`busy_timeout`。
- **迁移**：`schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`；启动时按顺序应用未执行迁移（每个迁移在事务内）；迁移失败启动失败并输出明确中文错误（不静默破坏数据库）。
- **表结构（v1 逻辑）**：
  ```sql
  accounts(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,      -- 已规范化小写
    password_hash TEXT NOT NULL,        -- scrypt$N$r$p$salt$hash
    nickname TEXT NOT NULL,
    created_at TEXT NOT NULL,           -- ISO 8601 UTC
    updated_at TEXT NOT NULL
  );
  sessions(
    token_hash TEXT PRIMARY KEY,        -- SHA-256(session token) hex
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  online_hand_records(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    room_instance_id TEXT NOT NULL,     -- 房间实例 UUID（防房间码复用冲突）
    room_code TEXT NOT NULL,
    round INTEGER NOT NULL,
    seat INTEGER NOT NULL,
    played_at TEXT NOT NULL,
    win INTEGER NOT NULL,               -- 0/1 该座位是否和牌
    total_fan INTEGER NOT NULL,         -- 和牌总番，流局 0
    score_change INTEGER NOT NULL,      -- 该座位本局点数变化
    rule_json TEXT NOT NULL,            -- RuleConfig JSON
    hand_json TEXT NOT NULL,            -- 公开牌局摘要 JSON（见 2.4）
    created_at TEXT NOT NULL,
    UNIQUE(account_id, room_instance_id, round)
  );
  INDEX idx_online_hand_records_account_played (account_id, played_at DESC, id DESC);
  ```
- **仓库接口**（与 SQLite 实现解耦便于测试注入）：`AccountStore`（find/create account、update nickname/password、delete account）、`SessionStore`（create/find/revoke/revokeOthers/deleteExpired）、`CloudRecordStore`（appendHandRecords、listByAccount cursor/limit、summaryByAccount、clearByAccount、exists/dedup），提供 `SqliteAccountStore` 与内存 fake（服务端控制器单测可用）。
- **失败策略**：数据库启动打开/迁移失败 → 服务器启动失败并给出中文错误（不带着损坏持久化运行）；运行期在线对局写入云端战绩失败 → 记录服务端错误日志（不含敏感信息）并继续牌局/返回响应，不阻塞结算；账号 REST 读写失败 → `503 SERVICE_UNAVAILABLE` 中文错误，不影响访客/好友房对局；账号会话查询失败按未登录（访客）处理。

### 2.4 在线对局战绩与每局详情数据

- **公开对局摘要（`OnlineHandRecord`，协议/云端口径一致）**：
  ```ts
  interface HandSeatSummary {
    kind: 'human' | 'bot' | 'empty';
    name: string;
    difficulty?: 'easy' | 'normal' | 'hard'; // bot
  }
  interface OnlineHandRecord {
    round: number;
    playedAt: string; // ISO 8601（服务端结算时刻）
    ruleConfig: RuleConfig;
    dealerSeat: SeatIndex;
    settlement: SettlementResult; // 仅公开结算：winner{seat,winType,winningTile,fromSeat,fanItems,totalFan,basePoints,scoreChanges} / draw
    seats: [HandSeatSummary, HandSeatSummary, HandSeatSummary, HandSeatSummary]; // 结算时公开座位快照（昵称/人机难度，无 playerId/botId/账号信息）
    scores: [number, number, number, number]; // 结算后累计分数
  }
  ```
  - **不含**任何隐藏信息：不存手牌、牌墙、种子、动作日志、暗杠牌种、玩家账号/用户名/令牌；牌型信息仅来自公开 `settlement.fanItems`（番种名称/番数）、`totalFan`、`basePoints`、`scoreChanges`、和牌张/方式/放炮座位与公开座位名。
- **房间内存历史**：`OnlineRoomController` 维护当前房间 `handHistory: OnlineHandRecord[]`（上限 100 条，超过保留最近 100 条）；每次从非 `settled` 进入 `settled`（含真人/人机/超时自动过后的结算）追加恰好一条；`returnToLobby` 保留历史，房间销毁丢弃；通过公开 Schema `handHistoryJson`（字符串，随 `syncState` 同步）下发给房间内所有参与者；客户端 `OnlineRoomSnapshot.handHistory` 解析为数组（无效/损坏回退 `[]`，不影响对局）。
- **云端写入**：结算状态生成 `OnlineHandRecord` 时，对每个绑定 `accountId` 的真人座位（含已断线但仍在座位的登录玩家）写入一条 `online_hand_records` 行：`seat=该座位`、`win=该座位是否为和牌者`、`total_fan=和牌总番/流局0`、`score_change=该座位本局分数变化`、`rule_json`、`hand_json`=完整 `OnlineHandRecord` 序列化；`room_instance_id` 由房间创建时随机 UUID；`(account_id, room_instance_id, round)` 唯一约束防重（恢复/重复 commit 不重复写）；同一局多个登录用户各写一条自己的视角记录；访客不写。写入异步/在 commit 后尽力执行，失败仅日志不阻塞牌局。
- **云端查询 API**：
  - `GET /api/records?limit=20&cursor=<id|playedAt>`（需登录 Cookie）→ `200 { records: CloudHandRecord[], nextCursor: string | null, summary: { totalHands, wins, highestFan, netScore } }`；`CloudHandRecord = { id, roomCode, round, playedAt, seat, ruleConfig, dealerSeat, settlement, seats, scores }`；按 `played_at DESC, id DESC` 排序；`limit` 默认 20、最大 50；`cursor` 解析非法返回 `INVALID_REQUEST`；只返回本人记录，数据不含 `account_id`/用户名/令牌；`summary` 基于本人全部记录（不受分页影响）：总手数、和牌次数、最高总番、净点数（`score_change` 求和）。
  - `GET /api/records/:id` → 本人单条记录（`404 NOT_FOUND` 对不存在或他人记录统一，避免枚举）；当前列表已含完整摘要，仍提供用于深链/刷新。
  - `DELETE /api/records` → `204` 清空本人全部云端战绩（保留账号/会话）。
  - 未登录访问均 `401 UNAUTHENTICATED`；响应 `Cache-Control: no-store`。
- **与本地模式边界**：本地单机对局继续只写本机 `mahjong.local.matchRecords` 与本地回放（FR-09/11），不上传、不写入 SQLite；登录账号不影响本地存档/回放；本地记录与云端战绩互不合并。

### 2.5 好友房每局详情 UI（所有参与者）与云端战绩 UI（登录用户）

- **REST/账号客户端（`apps/web/src/account/` 或 `ui/account/`）**：
  - `accountApi.ts`：基于 `resolveServerUrl`（与在线连接同一服务器）封装 `register/login/logout/me/updateNickname/changePassword/deleteAccount/listRecords/clearRecords`，全部 `fetch(..., { credentials:'include', headers:{'Content-Type':'application/json'} })`；错误映射为 `AccountApiError { code, message }`；网络失败映射中文“无法连接服务器/当前离线”，不抛未捕获异常；支持注入 base URL/fetch 便于单测。
  - `AccountProvider`/`useAccount`（React Context 或 App 级 hook，不引入状态库）：挂载时 `GET /api/auth/me` 恢复登录态（失败/离线视为访客，不阻塞本地游戏）；暴露 `account: { username, nickname, createdAt } | null`、`loading`、`refresh` 及登录/注册/登出/改昵称/改密/删除/战绩操作；登出/删除后清空本地账号 UI 状态（不触碰本地存档/回放/昵称）。
- **账号界面**：
  - `LobbyView`（本地与在线大厅）新增账号面板（`account-panel`，全宽面板/移动横屏紧凑）：访客显示“账号（可选）”+ `account-button`“登录 / 注册”+ 简短隐私说明；登录后显示“已登录：{nickname}”+ `cloud-records-button`“我的战绩”+ `account-settings-button`“账号设置”+ `logout-button`“退出登录”（不展示用户名在公开面板；用户名仅在账号设置对话框显示）。
  - `OnlineEntryView` 头部/操作区提供 `account-button`（访客“登录 / 注册”/登录“账号：{nickname}”）与登录时 `cloud-records-button`；登录后创建/加入房间默认用账号 `nickname` 预填联机昵称（可改房间昵称，不改账号昵称）；访客沿用本机昵称记忆。
  - `AuthDialog`（`auth-dialog`，焦点陷阱/Esc/遮罩）：登录/注册切换；字段（用户名、密码、注册时确认密码、可选昵称）；前端校验+服务端错误中文提示；提交中禁用；隐私说明；注册成功/登录成功关闭并刷新账号状态；`auth-close`/`auth-submit`。
  - `AccountDialog`（`account-dialog`）：显示本人用户名（私密）、可编辑昵称（保存 `account-nickname-save`）、修改密码（当前/新/确认 `account-password-submit`）、隐私说明、进入“我的战绩”、退出登录、删除账号（密码确认+二次确认 `account-delete`→`account-delete-confirm`，说明不可恢复）；错误中文展示；焦点/触控/键盘与现有对话框一致。
- **本房对局详情（在线好友房）**：
  - 在线大厅与牌桌顶栏提供 `room-history-button`“本房对局”（本地模式不显示；无已结算局时列表显示空状态）；结算面板保持现有当手结算展示。
  - `RoomHistoryDialog`（`room-history-dialog`，本地 React 组件读取 `snapshot.handHistory`）：逐局卡片/列表（最新在前或按局号倒序；每局显示：第 N 局、结算时间、规则标签、和牌者/方式/和牌张/放炮者（流局提示）、番种列表与番数、总番、底分 8、四家座位展示名与本局点数变化/累计分数；不含隐藏手牌/动作日志）；关闭/Esc/遮罩/焦点恢复；空状态中文提示；移动横屏可滚动不溢出。
  - 所有房间参与者（含访客）均可见；房间销毁后访客不再可看；登录玩家可在“我的战绩”继续查看。
- **云端“我的战绩”界面**：
  - `CloudRecordsDialog`（`cloud-records-dialog`）：需登录；顶部汇总卡片（总局数 `cloud-summary-hands`、和牌次数、净点数、最高番；和牌率可由前端/服务端展示）；列表分页（加载更多 `cloud-load-more`；空状态 `cloud-records-empty`；加载/错误中文+重试）；每条/展开显示与 `RoomHistoryDialog` 相同的每局牌型与点数详情（`cloud-record-item`，可复用共享 `HandDetailCard` 组件）；`cloud-clear-records` 二次确认清空；关闭/Esc/焦点；不显示用户名/他人账号信息。
  - `HandDetailCard` 复用 `formatSettlement`/`formatRuleConfigLabel` 等纯格式化，展示公开牌型与点数，不引入新规则/算番逻辑。

### 2.6 大厅 10 分钟未开始自动解散

- **配置**：`LOBBY_AUTO_DISSOLVE_MS`（`MahjongServerConfig.lobbyAutoDissolveMs`，默认 `600000` = 10 分钟，正整数毫秒；非法/缺省回退默认值）。
- **计时语义**：
  - 房间首次进入 `lobby`（创建后房主加入大厅）开始计时；每局 `settled → lobby`（`returnToLobby`）重新开始完整 10 分钟计时；开始对局（`startGame` 进入 `playing`）立即取消计时；`playing`/`settled` 期间不运行该计时（`settled` 仍只受无在线真人清理约束）；加入/离开/选座/改名/补删人机/改难度/改规则/断线重连 **不重置** 计时（防止不断操作导致永不解散）。
  - 到期：服务端自动关闭房间（等价房主解散，产生 `roomClosed { reason: 'lobby_timeout' }` 公开事件、状态 `closed`、清空座位/游戏、释放房间码并销毁房间）；所有在线客户端收到事件进入关闭屏，清理本地重连记录（`sessionStorage`）；无真人清理（60 s）仍独立生效，先到者先触发。
  - 房间处于 `lobby` 且只剩离线真人时由 60 s 无在线清理先关闭；若仍有在线真人但未开局则 10 分钟触发。
- **协议/客户端**：
  - `ServerEvent` `roomClosed.reason` 扩展为 `'host_dissolved' | 'abandoned' | 'lobby_timeout'`；`OnlineClosedReason` 同步扩展；`OnlineRoomView` 关闭屏按原因显示中文（`lobby_timeout`：标题“房间已自动解散”，说明“房间 10 分钟内未开始对局，已自动解散。”）；`OnlineEntryView` 底部说明与在线大厅提示补充“房间 10 分钟内未开始对局会自动解散”。
  - 现有响应超时/重连/房主解散/无真人清理逻辑保持；`onDisposeRequested` 原因类型扩展 `'lobby_timeout'`。
- **测试**：控制器单元使用 `FakeScheduler` 验证 10 分钟（600000 ms）到期关闭/事件/释放、`startGame` 取消、`returnToLobby` 重置、lobby 操作不重置、playing/settled 不触发；网络集成测试用短配置（如 250 ms）验证真实房间接收 `roomClosed(lobby_timeout)` 并销毁；客户端 UI 单测/E2E 可覆盖关闭文案（可通过小配置或单测组件状态）。

### 2.7 不在本 FR 范围

- 公开匹配/快速匹配/公开房间列表/大厅浏览（用户明确不做；继续房间码/分享链接好友房）。
- 邮箱/手机号/第三方 OAuth 登录、邮箱验证/找回密码、头像上传、付费、好友关系链、排行榜、聊天/语音、观战。
- 本地单机战绩上传/同步；云端回放/动作日志/手牌详情/导出。
- 多实例/PostgreSQL/Redis/ORM/对象存储；数据库水平扩展。
- 修改既有算番/规则/房间座位语义（除本规格新增的大厅超时关闭原因、在线历史/账号绑定/战绩写入外）。

## 3. 设计（怎么做）

- **新增依赖**：无运行时第三方包（SQLite 用 Node 内置 `node:sqlite`；密码用 `node:crypto`）；服务端仅新增内部模块，不新增 `better-sqlite3`/ORM/认证库。Node 22 下 `node:sqlite` 可能输出 ExperimentalWarning，文档注明当前 engines `>=22.12` 可用；若运行环境不支持则启动报明确中文错误。
- **服务端结构（`apps/server/src/account/` 等）**：
  - `database.ts`：`openDatabase({ path, now })`（创建目录、打开 `DatabaseSync`、PRAGMA、执行迁移 1，失败抛出明确错误）；迁移 SQL 集中在 `migrations.ts`。
  - `accountStore.ts`/`sessionStore.ts`/`cloudRecordStore.ts`（接口 + SQLite 实现 + 可选内存 fake 供测试）；`password.ts`（scrypt 哈希/校验/dummy）、`sessionToken.ts`（随机令牌/哈希/Cookie 解析/序列化）、`accountService.ts`（注册/登录/登出/me/改昵称/改密/删除/会话校验/限流；注入 `now`、`randomBytes`/token 工厂、rate limiter 便于确定性测试）。
  - `accountRoutes.ts`：给定 Express app 注册 `/api/auth/*`、`/api/records*`；JSON 解析限制、no-store、Origin/Content-Type 校验、错误映射；由 `createMahjongServer` 在 `express` 回调中接入，与静态 SPA fallback 的顺序保证 `/api` 优先（现有 fallback 已排除 `/api`）。
  - `server.ts`：`MahjongServerConfig` 增加 `dbPath?: string | null`（`':memory:'` 测试/`null`？账号功能需要 DB，默认打开；可注入 `accountService`/`cloudRecordStore` 供测试）、`lobbyAutoDissolveMs?`；解析 `MAHJONG_DB_PATH`/`LOBBY_AUTO_DISSOLVE_MS`；CORS 改为显式来源+credentials（安全策略见 2.2）；把同一 `AccountStore`/`CloudRecordStore` 传给 `MahjongRoomConfig`/控制器。
  - **房间账号绑定**：`MahjongRoom.onAuth(client, options, context)` 读取 `context.headers.get('cookie')` 中 `mahjong_session` → 验证会话（DB 异常/无效按访客），在内部 `ClientAuthData` 附加 `accountId: number | null`；保留原 name/protocol/重连校验；`onJoin`/控制器 `join(sessionId, name, accountId?)`/`reconnect` 保持 `playerId → accountId`（reconnect 沿用原记录）；公开 Schema/`getPublicState`/`getPlayerView` 不含 accountId/username；账号信息只在 REST/内部。
  - **每局历史与云端写入**：控制器增加 `roomInstanceId`（默认 `randomUUID`，可注入）、`now`、`cloudRecordStore`（可注入）；`commitState` 检测 `prev.status !== 'settled' && next.status === 'settled'` 且有 settlement → 生成 `OnlineHandRecord` 追加内存历史（截断至 100）→ 对每个带 `accountId` 的真人座位构造云记录调用 `cloudRecordStore.appendHandRecords`（去重/失败 try-catch 日志降级）；`MahjongRoom.syncState` 将 `controller.getHandHistory()` 序列化写入公开 `handHistoryJson`；`getPublicState()` 维持既有字段（可不含历史；由 schema 单独带出）；测试直接调用控制器验证。
  - **大厅超时**：控制器增加 `lobbyTimer`（复用注入 `scheduler`）；在创建房间/进入 lobby 时调度 `lobbyAutoDissolveMs`；`startGame` 成功进入 playing 时清除；`returnToLobby` 进入 lobby 时重新调度；`dispose`/关闭时清除；到期执行关闭（使用 room `dissolveRoom` 的内部等价路径或新增纯函数关闭，确保产生 `roomClosed(lobby_timeout)`、状态 closed、释放房间码、请求销毁与清理历史/定时器）；所有 `commitState` 状态迁移统一维护 timer 状态避免遗漏。
- **协议**：`packages/protocol` 增加 `HandSeatSummary`/`OnlineHandRecord`/`ServerEvent roomClosed reason 'lobby_timeout'`（保持无本地包依赖，需在 protocol 定义与 core `RuleConfig`/`SettlementResult` 等价结构或类型断言；`RuleConfig` 仅字段形状）；`PublicRoomView` 既有字段不变；`MahjongRoomState` 增加 `handHistoryJson: t.string().default('[]')`（公开）。
- **Web 端**：
  - `src/account/accountApi.ts`、`src/account/types.ts`（`AccountInfo`/`CloudHandRecord`/`CloudSummary`/`AccountApiError`）、`src/ui/AccountContext.tsx`（Provider + `useAccount` hook，支持注入 API 用于单测？主要用 E2E/单测 api 模块），`App` 包裹 `AccountProvider`。
  - `ui/AuthDialog.tsx`、`AccountDialog.tsx`、`CloudRecordsDialog.tsx`、`RoomHistoryDialog.tsx`、`HandDetailCard.tsx`；复用 `useFocusTrap`、`StatusBanner`/本地错误提示、`formatSettlement`/`formatRuleConfigLabel`、现有按钮/弹窗/触控样式。
  - `LobbyView` 加 `account-panel`（由 `useAccount` 驱动；本地/在线大厅共用），`OnlineEntryView` 加账号入口与登录昵称预填；`OnlineRoomView`/`TableView`/`LobbyView` 在在线模式提供 `room-history-button` 与 `RoomHistoryDialog`（由 `OnlineRoomView` 管理打开状态，按钮通过 props 传入，本地不传不渲染）；`OnlineRoomView` 关闭原因 `lobby_timeout` 文案与 `OnlineEntryView`/`LobbyView` 的 10 分钟提示文案。
  - `OnlineRoomSnapshot.handHistory`：`session.ts` `RawRoomState.handHistoryJson` 解析校验（数组元素形状/settlement/ruleConfig 用 core 校验，损坏回退 `[]`）；`RoomViewSnapshot` 增加可选 `handHistory?: OnlineHandRecord[]`（本地无该字段，减少本地夹具改动）；`OnlineClosedReason` 增加 `'lobby_timeout'`；客户端创建/加入的 options 不变（Cookie 由浏览器自动携带；SDK HTTP 已默认 `credentials: 'include'`，WebSocket 同站发送 Cookie；若跨站部署需同源/反向代理，见风险）。
  - `resolveServerUrl` 复用在线服务器地址；REST fetch 使用 `credentials:'include'`；离线/服务器不可用时账号状态=访客、登录/战绩显示中文网络错误，不影响本地单机。
- **样式/无障碍**：账号面板/对话框/对局详情卡片/汇总卡片响应式：桌面与 667×375/844×390/915×412 横屏不横向溢出；按钮/关闭/输入触控 ≥44px；默认导出/表格可滚动；弹窗使用 `useFocusTrap`、Esc/遮罩/关闭、`aria-modal`、`aria-live` 错误提示；列表使用 `<ul>/<li>`、番种/分数可读文本；不引入外部组件库。
- **测试**：
  - 服务端单测：`password`（哈希/校验/非法/盐随机/dummy）、`sessionToken`（随机性/哈希/Cookie 解析）、`accountStore`/`sessionStore`/`cloudRecordStore`（SQLite `:memory:` CRUD/唯一约束/级联删除/分页 cursor/汇总/去重/迁移/只读损坏/事务）、`accountService`（注册/登录/改昵称/改密/删除/会话过期/限流/错误码/隐私不返回 username 给非本人）、`accountRoutes` HTTP 集成（真实临时端口或 Express app 注入 cookie、CSRF/Origin/Content-Type/429/401/404 他人记录隔离/no-store）。
  - 房间/控制器/网络：`OnlineRoomController` 增补每局历史追加/100 上限/returnToLobby 保留/settled 防重/登录座位写云记录（多登录用户各一条/访客不写/DB 失败不阻塞）/reconnect 保留 accountId；大厅超时 timer 单元（400/600000ms、startGame 取消、returnToLobby 重置、操作不重置、playing/settled 不触发、到期事件/状态/销毁）；真实 Colyseus 网络集成：短大厅超时触发 `roomClosed(lobby_timeout)` 并销毁；历史 Schema `handHistoryJson` 下发；注册登录后 Cookie 绑定房间并结算写入云端战绩（若测试 SDk Cookie 可行，至少控制器+REST 联合验证）。
  - 协议单测：`OnlineHandRecord`/`lobby_timeout`/handHistory 解析校验。
  - Web 单测：`accountApi`（成功/错误码/网络失败/cookie credentials）、`parseHandHistory`/`OnlineRoomSnapshot.handHistory` 解析与损坏降级、`CloudRecordsDialog`/`HandDetailCard` 格式化数据、`RoomHistoryDialog` 空/有数据、`OnlineRoomView` lobby_timeout 文案、`formatSettlement` 复用；既有本地/在线/规则变体/回放/存档单测回归。
  - E2E：账号（注册/隐私说明/登录/me 刷新保持/改昵称/退出/错误密码/重名/删除账号）、在线好友房（登录/访客混合：完成一局→本房对局详情展示牌型与点数→登录用户“我的战绩”出现该局、访客不产生云端记录、清空战绩/删除账号级联）、大厅超时（测试配置短超时通过 server env/Playwright? 可用单独的测试服务器配置或仅在集成测试覆盖；E2E 至少验证提示文案与 `lobby_timeout` 关闭屏组件/流程通过可控配置）、手机横屏布局/焦点/触控、既有本地/在线/续局/回放/规则变体/PWA 回归。
- **文档/规则**：规格审核通过后更新 PRD FR-14 描述/验收与范围规则（P3 仅放开 FR-14A 账号+SQLite+在线战绩+本房历史+大厅超时；明确禁止公开匹配/第三方登录/排行榜等）、`.claude/rules/scope-discipline.md` 与 `architecture-invariants.md`（允许 `apps/server` 引入 `node:sqlite` 与账号/会话/战绩持久化，仍禁止 ORM/Redis/其他 DB/第三方登录/公开匹配）、新增 ADR-0012（取代/补充 ADR-0005 的无账号/无数据库边界；ADR-0003 单实例仍保留）、API、ARCHITECTURE、OPERATIONS（数据库文件/迁移/备份恢复/账号隐私与删除/超时配置/排障）、SECURITY/README/CHANGELOG。

## 4. 任务拆分

- [x] 起草并审核规格（本文件）与 ADR-0012；确认后更新 PRD FR-14 描述/验收、范围规则（仅放开 FR-14 已确认范围，仍禁止公开匹配等）与架构规则。
- [x] 服务端持久化：`node:sqlite` 打开/迁移/PRAGMA/仓库（accounts/sessions/online_hand_records）+ 仓库/迁移单测；`.gitignore` 数据目录。
- [x] 账号服务与 REST：scrypt 密码、会话令牌/Cookie、限流、Origin/CSRF、`/api/auth/*`、`/api/records*`、错误码、隐私日志脱敏；单测与 HTTP 集成测试。
- [x] 在线房间集成：onAuth Cookie 解析/accountId 内部绑定/重连沿用；每局 `OnlineHandRecord` 内存历史（100 上限）+ 公开 Schema `handHistoryJson`；结算写入云端战绩（去重/失败降级）；在线人机/超时路径覆盖。
- [x] 大厅 10 分钟超时：`LOBBY_AUTO_DISSOLVE_MS` 配置、控制器计时/取消/重置/到期关闭、`roomClosed.reason='lobby_timeout'`、Schema/事件/客户端状态与文案；单元/网络测试。
- [x] Web 账号与战绩：`accountApi`/`AccountProvider`、`AuthDialog`/`AccountDialog`、`LobbyView` 账号面板、`OnlineEntryView` 账号入口/昵称预填、隐私说明；单测/E2E。
- [x] Web 对局详情：`RoomHistoryDialog`/`HandDetailCard`/`CloudRecordsDialog`、在线大厅/牌桌入口、分页/汇总/清空/空状态/错误状态、移动横屏/无障碍；单测/E2E。
- [x] 回归与质量门：`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿（含既有本地/在线/续局/回放/规则变体/PWA 回归）；同步全部文档/规则/ADR；写 `.tmp/acceptance-fr14-YYYY-MM-DD.md` 提交用户验收。

## 5. 验收标准

1. **访客不回归**：未登录可完成本地单机、好友房建房/链接加入/选座/补人机/开局/结算/重连/解散/规则变体；在线频道与公开状态不出现登录名/账号 ID；访客不产生云端战绩但可查看本房对局详情。
2. **账号与隐私**：注册/登录/登出/me/改昵称/改密/删除账号可用；用户名格式/重名/弱密码/错误凭据/未登录/限流返回正确中文错误；登录名不出现在他人/公开/战绩响应与日志；密码仅存 scrypt 哈希；会话只存哈希且 Cookie 为 HttpOnly/SameSite=Lax（生产 Secure）；删除账号级联删除会话与云端战绩；界面有清晰隐私说明；无邮箱/手机/第三方收集。
3. **SQLite 与持久化**：`node:sqlite` 文件/`:memory:` 打开、迁移版本记录、外键/WAL、唯一约束防重、重启后账号/会话/云端战绩保留；DB 启动失败有明确报错、运行期战绩写入失败不阻塞牌局、账号 API DB 异常返回 503 中文错误；`data/` 不入库。
4. **云端战绩**：仅登录用户在线对局结算自动写入（每登录真人每局一条、访客不写、防重）；“我的战绩”汇总（局数/和牌次数/净点数/最高番）与分页列表可查看每局牌局牌型（番种/番数/总番/底分/和牌方式）与点数（各家分数变化/累计），仅本人可读；清空战绩/删除账号生效；本地单机记录不上传。
5. **好友房每局详情**：在线好友房所有参与者在房间内存续期间可打开“本房对局”，逐局看到牌型与点数；无已结算局显示空状态；`returnToLobby` 保留、房间销毁/清理后不再可用（登录用户云端仍可查）；不包含隐藏手牌/暗杠牌种/种子/动作日志。
6. **大厅 10 分钟自动解散**：大厅超过配置时长（默认 600000ms）未开始自动关闭并广播 `roomClosed(lobby_timeout)`，客户端显示中文原因并清理重连记录；`startGame` 取消计时、`returnToLobby` 重置、大厅其他操作不重置、playing/settled 不触发；60s 无在线清理仍正常；提示文案可见。
7. **UI/无障碍/布局**：账号/登录/设置/我的战绩/本房对局界面中文清晰、键盘可操作、焦点陷阱/恢复/Esc/遮罩、触控 ≥44px；桌面与 667×375/844×390/915×412 无横向溢出；既有 PWA/音效/引导/回放/存档/规则变体/在线行为不回归。
8. **质量门与文档**：`pnpm check`/`pnpm build`/`pnpm test:e2e` 全绿；文档/ADR/规则同步；无公网匹配或未批准占位；`.tmp` 自验收报告完成。
9. **人工确认（需用户）**：真实浏览器注册/登录（确认隐私说明/用户名不展示/刷新保持/删除账号）、双浏览器好友房完成多局后查看本房每局牌型与点数、登录账号查看“我的战绩”与分页/清空、验证大厅超时提示/关闭文案（如需可按测试配置缩短验证）、手机横屏体验（自动化不替代人工）。

## 6. 风险 / 待定（请在审核时提出修改）

1. **范围调整确认**：FR-14 按本轮确认改为“账号 + SQLite 云端在线战绩 + 好友房每局详情 + 大厅 10 分钟未开始自动解散”，**不做公开匹配/公开房间列表**；PRD 原 FR-14 的“公开匹配”描述将相应移除。是否确认？
2. **登录与隐私口径**：用户名 + 密码（无邮箱/手机/第三方登录），用户名永不展示给其他玩家（对局只显示可编辑昵称，默认自动生成不暴露用户名）；**不提供邮箱/安全问题找回密码**（忘记密码无法找回，仅登录后可改密/删除账号；如需找回需另行引入邮箱/恢复码方案）。是否接受？
3. **账号数据与云端范围**：仅在线好友房每局结算自动写入云端战绩（每登录真人每局一条公开牌局摘要），本地单机记录不上传；访客不写云端但可在房间内看本房对局；登录用户可清空战绩/删除账号（级联）。是否接受？
4. **SQLite 选型与故障策略**：使用 Node 内置 `node:sqlite`（无新增依赖，Node 22 下可能打印实验性警告；仅单实例文件库，不支持多实例/PostgreSQL）；启动迁移失败直接启动失败；运行期战绩写入失败不阻塞对局（仅日志），账号 API 返回 503。是否接受？
5. **会话与安全**：HttpOnly SameSite=Lax Cookie（生产 HTTPS 加 Secure）+ 数据库存会话哈希；开发跨端口 `127.0.0.1:5173 ↔ 2567` 同站携带 Cookie；跨站/独立域名部署需同源反向代理或同站域名（否则 Cookie 不发送，账号只能访客使用）；非 GET 账号 API 校验 Origin/Content-Type、登录注册限流、日志脱敏。是否接受？
6. **本房历史与 10 分钟计时口径**：每房内存保留最近 100 局公开摘要并通过公开 Schema 下发给房间参与者（含访客）；房间销毁即丢（登录用户云端保留）；大厅计时从房间创建/返回大厅起算 10 分钟，加入/选座/改规则等不重置，`startGame` 取消，`returnToLobby` 重置；`LOBBY_AUTO_DISSOLVE_MS` 可配默认 600000。是否接受？
7. **依赖/运维**：不引入 ORM/Redis/第三方认证库；SQLite 文件默认根 `data/mahjong.sqlite`（gitignore），需要备份/恢复与误删风险说明；是否需要 `.env.example` 补充 `MAHJONG_DB_PATH`/`LOBBY_AUTO_DISSOLVE_MS`/`WEB_ORIGIN` 等（计划补充）。是否接受？
8. **后续**：FR-14 实现并自验收后无后续 P3 计划项；等待用户验收与真实设备人工确认，不发版/不提交 git 除非用户明确要求。是否按此推进？

## 7. 实现与自验收记录（2026-12-18）

### 7.1 实现落点

- **服务端持久化**：`apps/server/src/account/database.ts`（`ACCOUNT_MIGRATIONS` v1、`openAccountDatabase`、建目录、`:memory:`、WAL/外键/busy_timeout、`schema_migrations` 事务迁移与中文错误）；`stores.ts`（`SqliteAccountStore`/`SqliteSessionStore`/`SqliteCloudRecordStore`，`deleteAccountCascade` 级联、`appendHandRecords` 幂等、键集分页、汇总、账号级查询/清空）；`server.ts` 解析 `MAHJONG_DB_PATH`/`SESSION_TTL_MS`/`COOKIE_SECURE`/`LOBBY_AUTO_DISSOLVE_MS`，默认路径 `config.dbPath > MAHJONG_DB_PATH > (NODE_ENV=test ? ':memory:' : data/mahjong.sqlite)`，`onShutdown` 关库。
- **账号与 REST**：`password.ts`（scrypt 异步 + `timingSafeEqual` + dummy verify）、`sessionToken.ts`（32 字节令牌、SHA-256 存储、Cookie 序列化/解析/清除）、`rateLimiter.ts`（内存滑动窗口）、`accountService.ts`（`AccountService`/`AccountError`/校验/隐私规则/头像无关/默认昵称 `牌友`+6 位随机数字/改密撤销其他会话保留当前）、`accountRoutes.ts`（全部端点、JSON 16KB、no-store/nosniff、Origin/同源 + Content-Type、错误映射）；`server.ts` CORS 显式来源 + credentials；`.gitignore` 增加 `/data/` 与 `*.sqlite*`；`.env.example` 补充全部环境变量；`SECURITY.md` 更新。
- **在线房间/协议**：`packages/protocol/src/index.ts` 新增 `HandSeatSummary(s)`/`HandFanItem`/`HandWinSettlement`/`HandSettlementResult`/`OnlineHandRecord`/`RoomClosedReason`（`roomClosed.reason` 含 `lobby_timeout`）；`MahjongRoomState.handHistoryJson`；`MahjongRoom.onAuth` 用 `context.headers` Cookie 解析 `accountId`（仅内部）、`onJoin` 传入控制器并重连沿用；`OnlineRoomController` 历史 100 上限、`getHandHistory` 深拷贝、`recordSettledHand` 公开摘要 + 仅已登录真人写云记录（失败通用日志降级）、`syncLobbyTimer`/`handleLobbyAutoDissolve`/`disposeRequested` 原因 `lobby_timeout`。
- **Web**：`apps/web/src/account/{types,accountApi,AccountContext}.tsx`、`apps/web/src/online/handHistory.ts`（`parseOnlineHandRecord`/`parseHandHistoryJson`，严格校验规则与结算形状）、`online/session.ts` 映射 `handHistory` 与 `lobby_timeout`、`ui/{AuthDialog,AccountDialog,CloudRecordsDialog,RoomHistoryDialog,HandDetailCard}.tsx`、`LobbyView`/`OnlineEntryView`/`OnlineRoomView`/`TableView`/`App` 接线、`styles.css` 响应式/触控样式（对话框入场动效去除 scale，确保 44px 触控目标首帧即达标）。
- **测试**：`apps/server/tests/account.test.ts`（14）、`onlineRoomController.test.ts`（18，新增历史/云写/重连/失败/大厅超时）、`onlineRoomNetwork.test.ts`（`handHistoryJson` 初始值）、`apps/web/tests/account.test.ts`（8）、`e2e/account-records.spec.ts`（2 个用例：账号生命周期/隐私/移动端；桌面联机登录房主+访客整局与战绩）。
- **规格细节对齐**：账号响应实际为 `{ account: { id, username, nickname, createdAt, updatedAt } }`（含内部数字 `id` 便于前端；不泄露给他人）；`POST /api/auth/password` 成功后保留当前会话并撤销其他会话；Cookie TTL 默认 30 天（`SESSION_TTL_MS`），错误码与消息以 `API.md` §3.8 为当前契约真源。

### 7.2 质量门结果（实现完成时）

- `pnpm check`：格式、ESLint、类型检查通过；Vitest **36 个文件 / 358 个测试全部通过**。
- `pnpm build`：通过；worker 75.47 kB、CSS 34.55 kB、main 652.51 kB（gzip 198.47 kB）。
- `pnpm test:e2e`：**96 项，49 passed / 47 skipped / 0 failed**（既有本地/在线/续局/回放/PWA/体验/规则变体与新增账号/战绩用例）。
- 文档同步后再次运行 `pnpm check` 作为最终门（见 `.tmp/acceptance-fr14-2026-12-18.md`）。

### 7.3 已知边界与未自动化人工确认项

- `node:sqlite` 在 Node 22 可能输出实验性警告；仅单实例文件库，不支持多实例/水平扩展。
- 无邮箱/手机/第三方登录与密码找回；忘记密码只能删除账号后重新注册。
- 账号 Cookie 仅同站有效；独立跨站静态托管需同源代理或同站域名。`WEB_ORIGIN=*` 不带凭证 CORS 头。
- 房间内历史仅内存最近 100 局，房间销毁/服务器重启后丢失（登录用户云端记录持久）。
- 自动化不替代人工：真实浏览器注册/登录/隐私说明/刷新保持/删除账号；双浏览器好友房多局后查看本房每局牌型/点数；登录账号“我的战绩”分页/清空；大厅 10 分钟提示与短超时关闭文案；手机横屏体验（详细步骤见 `.tmp/acceptance-fr14-2026-12-18.md`）。
- 范围外仍未实现：公开匹配/房间列表/排行榜、第三方认证、云端回放/手牌上传；等待用户验收，不创建 git 提交/不发布。
