# ADR-0010：应用层重连令牌 + `joinById` 自定义重连，不使用 Colyseus `allowReconnection`

## 状态
已接受

## 背景
FR-08 需要满足：重连令牌至少 128 bit、由加密安全随机数生成、仅本人可见、每次成功重连轮换、页面刷新/断网后自动恢复原座位与手牌、房主掉线转交、过期后严格失效、无真人连接清理。Colyseus 0.18 自带 `allowReconnection`/自动重连使用较短的 `reconnectionToken`（nanoid(9)，不足 128 bit），并在传输层直接恢复会话、绕过应用层 `onAuth`/`previewReconnect` 校验；同时它默认的重连超时/自动销毁策略与“断线保留座位直到窗口结束”“每局可配置窗口/清理时长”“房主转交后不自动拿回”等房间语义不完全一致。

## 决策
- **不使用** Colyseus 的 `allowReconnection`/`onReconnect` 与 SDK 自动重连（客户端设置 `room.reconnection.enabled = false`）。
- 由 `OnlineRoomController` 生成并保存应用层重连令牌：`randomBytes(24).toString('base64url')`（192 bit），只写入该玩家自己的私有 Schema 字段 `PrivateSeatView.reconnectToken`（`.view()`），不进入公开状态、事件、错误消息或日志。
- 非自愿断线由适配层 `onDrop` 调 `controller.disconnect(sessionId)`：保留座位与令牌、标记 `connected=false`、启动可配置的重连窗口计时；主动离开/consented close 走 `onLeave` → `controller.leave` 永久释放。
- 重连使用新 SDK 连接调用 `client.joinById(code, { reconnectToken, protocolVersion })`，服务端 `onAuth` 校验令牌（`previewReconnect`），`onJoin` 绑定回原 `playerId`/座位并立即轮换令牌；旧令牌与旧会话映射失效，旧会话后续命令被 `PLAYER_NOT_FOUND` 拒绝。
- Colyseus 房间设置 `autoDispose = false`；窗口过期、无真人清理（`ROOM_CLEANUP_MS`）与房主解散通过控制器计时器/`onDisposeRequested` 显式断开并销毁房间，`onDispose` 释放 presence 房间码。
- 客户端自行实现退避重试循环（0.5 s → 1 s → 2 s → 4 s 封顶，总时长约 300 s，以服务端过期错误为准）；FR-15 起令牌存 `localStorage` 键 `mahjong.online.resume`（读取时兼容迁移旧 `sessionStorage`），主动离开/解散/关闭/过期/返回单机时清除两处；默认重连窗口与无人在线清理为 300 s（`RECONNECT_WINDOW_MS`/`ROOM_CLEANUP_MS` 可配）；`playing` 阶段断线不清除令牌与离线座位记录（房间存活期间可随时重连），`lobby`/`settled` 超窗口仍释放座位；`playing` 结束进入 `settled`/`lobby` 时对已离线且无计时器的玩家重新给予完整窗口。

## 理由
- 单一应用令牌通道满足 ≥128 bit 与单次轮换要求，所有重连都经过同一个服务端校验入口，不依赖 SDK 内部 reconnectionToken 格式。
- 控制器完全掌控窗口、清理、房主转交、响应超时与销毁时机，便于用假调度器单测和用短窗口做真实网络集成测试。
- 断开保留 / 永久离开语义与 `packages/room` 的 `setHumanConnected`/`leaveRoom` 明确对应，避免 SDK 自动重连接管座位却绕过房间规则。

## 后果
- 需要自行维护重连/清理计时器、`onDrop`/`onLeave` 生命周期区分与客户端自动重试循环；`onDrop` 后 Colyseus 仍会回调 `onLeave`，适配层需用 `droppedSessions` 标记避免重复永久离开。
- 房间不会因连接清空自动释放，必须依赖控制器窗口/清理/解散计时器；测试与离线部署需覆盖这些路径。
- 服务器重启仍丢失全部内存房间；FR-15 起令牌保存在浏览器 `localStorage`，可跨标签页/关闭标签页重开恢复，但换设备/清站点数据/隐私模式不能恢复原座位（见 ADR-0005/ADR-0012）；同浏览器多标签页共用记录时以最后写入为准，单次令牌被新连接接管后旧连接失效。
- 凭当前有效令牌允许接管尚未被服务端判定断线的旧连接（页面刷新/网络半开），成功后旧连接与旧令牌同时失效。
- `localStorage` 令牌在 XSS 下可被同源脚本读取；令牌为 192 bit 随机值，仅在本人私有 Schema 字段下发，主动离开/解散/关闭/过期即清除，不写入日志或 URL。

## 备选方案
- **直接使用 Colyseus `allowReconnection`**：实现代码少，但默认令牌长度不足 128 bit、恢复流程绕过应用层 `onAuth`，且超时/销毁策略难以匹配 FR-08 的窗口与清理语义；不采用。
- **自建 WebSocket 协议替换 Colyseus**：可完全自控，但会丢弃现有 Schema/状态同步/测试基础设施，成本过高；不采用。
- **把令牌存 `localStorage` 以跨标签页共享**：FR-08 曾因多标签页会互相覆盖/抢用单次令牌而未采用；FR-15 因移动端关闭标签页/后台回收导致 `sessionStorage` 丢失、实测无法重连而改为采用，并以单槽最后写入 + 令牌即时轮换 + 主动离开即清除控制影响。
