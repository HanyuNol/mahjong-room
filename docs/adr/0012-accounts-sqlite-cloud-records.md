# ADR-0012：SQLite 账号、云端战绩与好友房历史（取代 ADR-0005 的无账号/无数据库边界）

## 状态
已接受（用户确认 2026-12-18；对应 FR-14 规格 `docs/specs/account-cloud-records.md`）

## 背景
ADR-0005 固定了访客式进入、无账号、无数据库、单实例内存房间；ADR-0003 固定在线房间驻留单实例内存。用户现确认 FR-14 的范围为：
- 可选“用户名 + 密码”账号（保留访客模式），注册注意保护用户隐私；
- 使用 SQLite 持久化；
- 仅在线对局结算自动写入云端战绩，好友房可查看每一局的牌型与点数；
- **不做公开匹配**（好友房继续通过链接/房间码分享）；
- 房间 10 分钟未开始游戏自动解散。

同时 FR-13 规则变体已完成，在线协议版本为 2。需要在不过度引入外部基础设施/认证依赖的前提下，建立最小化、可审计的账号与持久化边界，并保持本地单机/访客好友房行为不变。

## 决策
### 1. 可选账号与隐私优先
- 保留访客模式：本地单机与好友房仍可匿名使用；账号完全可选，不阻断游戏。
- 账号仅保存登录名 `username`、密码哈希、展示昵称 `nickname` 与时间戳；不收集邮箱、手机、真实姓名、地区或头像；不引入第三方登录/分析/广告。
- **登录名与展示昵称分离**：`username` 仅用于登录与本人账号接口，永不进入房间公开状态、`PlayerView`、事件、他人接口或战绩响应；对局只展示用户可改的 `nickname`（注册未填则生成不暴露用户名的默认昵称）。
- 密码使用 Node 内置 `crypto.scrypt` + 随机盐哈希（参数随哈希编码），不存在用户也做 dummy 校验降低时间侧信道；密码永不明文存储、返回或写日志。
- 会话使用 ≥256 bit 随机令牌，数据库仅存 SHA-256 哈希；浏览器保存于 `HttpOnly; SameSite=Lax` Cookie（生产 HTTPS 加 `Secure`）；登录/改密/删除轮换或撤销会话；无邮箱/手机找回密码（UI/文档明确告知）。
- 账号删除级联删除会话与云端战绩；提供清空本人云端战绩；支持本人改昵称/改密/登出；服务端日志不输出密码/令牌/Cookie/用户名。
- REST 账号 API 采用 JSON、显式 Origin 白名单 + CORS credentials（禁止与 `*` 混用）、非 GET Origin/Content-Type 校验、请求体大小限制与内存速率限制；SQL 全部预编译参数。

### 2. SQLite 持久化（Node 内置 `node:sqlite`）
- 使用 Node 内置 `node:sqlite` 的 `DatabaseSync`，不引入 ORM、`better-sqlite3`、Redis、PostgreSQL 或其他外部数据库/依赖；数据库为单文件 `MAHJONG_DB_PATH`（默认仓库根 `data/mahjong.sqlite`，gitignore；测试可用 `:memory:`/临时文件）。
- 启动时开启外键、WAL（文件库）与 `busy_timeout`，通过 `schema_migrations` 执行版本化迁移（事务内）；启动打开/迁移失败直接启动失败并输出明确中文错误。
- 初始表：`accounts`、`sessions`、`online_hand_records`（含 `(account_id, room_instance_id, round)` 唯一约束防重、`(account_id, played_at DESC, id DESC)` 查询索引、外键 `ON DELETE CASCADE`）。
- 仓库层（AccountStore/SessionStore/CloudRecordStore）与 SQLite 实现分离，测试注入内存/临时 SQLite。运行期云端战绩写入失败仅记录脱敏日志、不阻塞在线牌局；账号 API 数据库异常返回 503 中文错误；会话查询异常按访客处理。

### 3. 在线战绩与好友房历史
- 云端口径仅包含**在线好友房**每局结算的公开摘要 `OnlineHandRecord`：`round、playedAt、ruleConfig、dealerSeat、settlement（公开番种/番数/总番/底分/和牌方式/和牌张/放炮座位/分数变化）、seats（公开昵称/人机难度，无 playerId/botId/账号信息）、scores（累计分数）`；不含手牌、牌墙、种子、动作日志、暗杠牌种或账号/登录名。
- 本地单机对局不上传/不合并云端（仍仅本机记录/回放）。
- 房间内 `OnlineRoomController` 维护内存 `handHistory`（最近 100 局），每次进入 `settled` 追加恰好一条，`returnToLobby` 保留，房间销毁丢弃；通过公开 Schema `handHistoryJson` 同步给房间参与者（含访客）；所有参与者可查看“本房对局”每局牌型与点数。
- 结算时为每个绑定账号的真人座位写入一条 `online_hand_records`（每账号每局一条，唯一约束防重，访客不写，数据库失败不阻塞结算）；登录账号可通过 REST `GET /api/records` 分页读取本人记录与汇总（总局数/和牌次数/最高番/净点数），`DELETE /api/records` 清空，`GET /api/records/:id` 仅本人可读（他人/不存在统一 404）。
- 账号与房间绑定：`MahjongRoom.onAuth` 从握手 Cookie 解析有效会话并仅在服务端内部绑定 `accountId` 到玩家记录；重连沿用原记录 `accountId`（Cookie 过期/退出不改既有座位绑定）；新加入按当前 Cookie 判断；公开状态/`PlayerView` 不出现账号信息。

### 4. 不做公开匹配与大厅超时解散
- FR-14 明确**不做**公开匹配、快速匹配、公开房间列表/大厅发现、排行榜；好友房仅通过房间码/分享链接 invitation。
- 房间处于大厅（首次创建或 `returnToLobby` 进入）后默认 10 分钟（`LOBBY_AUTO_DISSOLVE_MS` 默认 600000，可配）内未开始对局则自动解散并释放房间码；`startGame` 取消计时；加入/选座/改名/补删人机/改难度/改规则/重连不重置；`playing`/`settled` 不运行该计时；到期产生公开 `roomClosed { reason: 'lobby_timeout' }`，客户端按原因显示中文并清理重连记录；既有 60 s 无在线真人清理继续独立生效。

### 5. 文档与治理
- 规格审核通过后更新 PRD FR-14 描述/验收（移除公开匹配）、`scope-discipline.md`/`architecture-invariants.md`（仅允许 `apps/server` 使用 `node:sqlite` 与账号/会话/战绩持久化，仍禁止 ORM/Redis/其他数据库/第三方登录/公开匹配/排行榜/支付等）、API/ARCHITECTURE/OPERATIONS/SECURITY/README/CHANGELOG；更新 `.env.example` 说明 `MAHJONG_DB_PATH`、`LOBBY_AUTO_DISSOLVE_MS`、`WEB_ORIGIN`。

## 理由
- 用户名+密码 + 内置 scrypt/随机会话 Cookie 是无需额外服务的最小可选账号方案；“登录名不展示、只收集最少字段、无第三方、可删除”直接满足用户“注意保护用户隐私”的要求。
- Node 内置 `node:sqlite` 零新增依赖、单文件易备份/恢复，匹配当前单实例小规模好友房/自娱定位；仓库接口隔离便于测试和未来替换。
- 仅在线结算写入公开摘要，避免存储手牌/动作日志等敏感或大数据；本房内存历史让访客也能即时查看每局牌型与点数，登录用户通过云端跨房间/设备回看。
- 明确不做公开匹配，避免匹配队列、公开大厅、反滥用/公平性等额外复杂度；10 分钟大厅超时解决有人在线但长期不开局占用房间码的问题。

## 后果
- `apps/server` 增加账号/数据库/会话/REST/战绩模块与 schema 迁移；新增 `node:sqlite` 使用与 `data/` 本地数据文件（gitignore）；Node 22 下可能打印 ExperimentalWarning。
- 在线房间控制器/适配层/Schema/协议扩展：公开 `handHistoryJson`、`roomClosed.reason='lobby_timeout'`、内部 `accountId` 绑定、每局结算写云记录与超时计时；Web 新增账号/登录/账号设置/本房对局/我的战绩界面与 `handHistory` 快照。
- 访客模式、本地单机、本地存档/回放、规则变体、PWA、既有在线房间/重连/解散行为保持不变并需回归；跨站独立域名部署需同源反向代理或同站域名以携带会话 Cookie。
- 忘记密码无自助找回；需要用户明确接受或在未来另立需求引入邮箱/恢复码。

## 备选方案
- **引入第三方认证/OAuth/邮箱验证**：增加外部依赖、隐私面与运维成本；用户未要求邮箱/手机且强调隐私；不采用。
- **使用 better-sqlite3/PostgreSQL/ORM**：`better-sqlite3` 为原生依赖且非必需；PostgreSQL/ORM 超出单实例小规模定位；采用 Node 内置 `node:sqlite` 并保留仓库接口。
- **会话令牌存 localStorage/Bearer**：易受 XSS 读取且需要跨域头管理；采用 HttpOnly Cookie + 哈希存储。
- **在 Colyseus join options/客户端传递 accountId/username**：客户端可伪造且泄露隐私；服务端从 Cookie 解析并只在内部绑定。
- **存储完整手牌/动作日志/回放**：超出“牌型与点数”要求、体积与隐私风险大；只存公开结算摘要。
- **做公开匹配/公开房间列表**：用户明确否决；不做。
