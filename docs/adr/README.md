# 架构决策记录（ADR）

记录本项目的重大架构决策：背景、决策、理由、后果与被否的备选。每条决策一页，便于后来者理解“为什么是这样”。

| 编号 | 决策 | 状态 |
|---|---|---|
| [0001](0001-typescript-monorepo-web-stack.md) | 采用 TypeScript 单仓库与 Web 技术栈（不用游戏引擎） | 已接受 |
| [0002](0002-unified-room-seat-model.md) | 以统一的 4 座房间/座位模型作为核心领域 | 已接受 |
| [0003](0003-online-authoritative-colyseus.md) | 在线房间采用 Colyseus 0.18 服务端权威架构 | 已接受 |
| [0004](0004-dazhong-mahjong-rules-config.md) | 默认采用 136 张无花牌的大众麻将规则口径 | 已被 [ADR-0007](0007-mcr-81-fan-no-flowers.md) 取代 |
| [0005](0005-guest-access-in-memory-rooms.md) | 访客式进入与内存房间，不做账号和数据库 | 已被 [ADR-0012](0012-accounts-sqlite-cloud-records.md) 取代（访客模式保留） |
| [0006](0006-heuristic-ai-player-view.md) | 人机 AI 只读 PlayerView，先做启发式分层 | 已接受 |
| [0007](0007-mcr-81-fan-no-flowers.md) | 采用国标 81 番番型表（不带花牌）与 8 番起和结算 | 已被 [ADR-0009](0009-mcr-144-flowers.md) 取代 |
| [0008](0008-gb-mahjong-js-scoring-engine.md) | 国标 81 番算番采用 MIT 的 gb-mahjong-js 纯 JS 求解器适配 | 已接受（花牌分扩展见 ADR-0009） |
| [0009](0009-mcr-144-flowers.md) | 升级为标准国标 144 张含 8 花牌、自动补花与 82 番（含花牌分），牌面采用 42 张 PNG | 已接受 |
| [0010](0010-custom-reconnect-token.md) | 应用层 192 bit 重连令牌 + `joinById` 自定义重连，不使用 Colyseus `allowReconnection` | 已接受 |
| [0011](0011-configurable-rule-variants.md) | 可配置规则变体：起和门槛 0/4/8 预设与抢杠和开关，默认标准国标不变，MCR 82 番固定 | 已接受 |
| [0012](0012-accounts-sqlite-cloud-records.md) | SQLite 可选账号（用户名+密码/隐私最小化）、在线云端战绩、好友房每局历史与大厅 10 分钟超时解散；不做公开匹配 | 已接受 |

> 模板：[`_template.md`](_template.md)。
>
> **别慌通读**：ADR 有意稀少（只为重大决策写），理解现状看 [`../ARCHITECTURE.md`](../ARCHITECTURE.md)，ADR 只按需查“为什么”；被取代的归档不打扰，当前架构 = 未取代的活跃集。增长过快是滥写信号——日常变更归 PRD 状态列 + CHANGELOG。
