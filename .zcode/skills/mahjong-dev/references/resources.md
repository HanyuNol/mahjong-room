# 外部资源与接入方式

> 许可证与仓库状态会变化；真正复制代码或素材前，以仓库内 `LICENSE` / `LICENSE.md` 为准，并在 `CREDITS.md` 记录来源、版本/日期、许可证和用途。

## 规则、算番与算法参考

| 资源 | 语言/形态 | 用途 | 注意 |
|---|---|---|---|
| [ailab-pku/PyMahjongGB](https://github.com/ailab-pku/PyMahjongGB) | Python/C++ | 国标麻将算番与向听库（Botzone 生态）。本项目默认采用国标 81 番（无花牌），用它作为番型/排除/算番的交叉核对与测试向量来源 | 许可证与分发方式需核对；只作规则对照/测试向量，不进入浏览器运行时；注意确认其规则版本与“不计”口径 |
| [Botzone Mahjong-GB](https://www.en.botzone.org.cn/game/Mahjong-GB) | 平台/协议 | 国标麻将动作协议、算番库与 AI 对战环境；参考合法动作、响应优先级、算番测试用例 | 国标规则版本/赛事口径可能有差异，固定参考版本并记录差异 |
| [kangsive/mahjong](https://github.com/kangsive/mahjong) | Python | 含国标玩法的规则实现、向听与牌效率理论文档、AI 思路 | 落地前核对 LICENSE；不照搬规则口径 |
| [MahjongRepository/mahjong](https://github.com/MahjongRepository/mahjong) | Python | 立直麻将向听、和牌、算点库；MIT；有大规模牌谱校验 | 只借鉴向听/有效进张/面子拆解的算法结构；役种与算点不适用于大众麻将 |
| [zheng-fan/GB-Mahjong](https://github.com/zheng-fan/GB-Mahjong) | C++ | 国标麻将算番、听牌计算库，可作第二套规则交叉校验 | 核对 LICENSE 与规则版本；不直接编译进前端 |
| [Colyseus 文档](https://docs.colyseus.io) | 框架文档 | 在线房间：权威状态同步、房间码/匹配、成员加入退出、断线重连、状态回调 | 在线房间阶段的核心依赖；先加载项目技能 `colyseus`，确认实际版本（目标 0.18 / schema 5）再写代码 |

### 选型提示

- **默认规则（国标 81 番、无花牌、136 张、8 番起和）**：以 `https://mahjongo.com/zh/chinese/fan` 与 ADR-0007 为准；用 PyMahjongGB/Botzone 的国标算番逻辑做交叉验证，固定参考版本并记录差异。
- **花牌 / 144 张 / 其他番表变体**：P3 才评估；不在 P1 预留字段或逻辑。
- 开源国标算番器因规则版本不同可能在排除关系/特殊牌型上存在差异；不能盲信单一实现，必须把差异写进测试向量与规格说明。
- 房间/座位/补人机/选座属于本项目自己的领域模型，没有现成技能可装；按 `SKILL.md` 的 `packages/room` 设计实现，在线同步交给 Colyseus。

## 牌面与视觉素材

| 资源 | 用途 | 许可证/注意 |
|---|---|---|
| [FluffyStuff/riichi-mahjong-tiles](https://github.com/FluffyStuff/riichi-mahjong-tiles) | 完整 34 种牌面 SVG（含万/筒/条与东南西北中发白）的起点，正好覆盖 136 张大众麻将 | 上游 README 声明 CC0/公有领域；部分下游标注为 CC BY 4.0，使用前核对仓库 `LICENSE.md`，并在 `CREDITS.md` 保留署名；不含花牌，启用 144 张时需另配花牌素材 |
| 自绘 SVG / CSS 牌面 | 统一视觉语言、避免和竞品撞脸 | 与牌桌主题一起设计；牌面可读性优先于装饰；字牌与数牌要有清晰区分 |
| 音效（如 [OpenGameArt](https://opengameart.org)、[Freesound](https://freesound.org)） | 摸牌、出牌、吃碰杠、和牌、结算 | 只选 CC0/CC-BY；逐条记录作者与链接，不用来源不明素材 |

## 网络资源使用策略

1. **规则以“规格 + 测试向量”落地**：外部项目只用来交叉验证，不在运行时依赖它们；把差异写进 `RuleConfig` / `FanTable` 或规则说明。
2. **算法参考不复制代码**：向听、有效进张、牌效率、听牌判定先读思路，再用 TypeScript 实现并写单测；Python/C++ 代码不进入前端 bundle。
3. **AI 不依赖在线模型**：单机/本地房间必须离线可玩。先用启发式分层 AI；若以后要强模型，再评估 ONNX Runtime Web + 开源模型，且必须异步、可超时、可回放。国标/大众麻将的开源 AI 多在 Botzone 生态（Python/C++），不能直接作为浏览器离线运行时。
4. **素材先合规再美化**：导入素材时同时更新 `CREDITS.md`；禁止把网络抓来的图片直接放进仓库。
5. **联机房间早设计、按阶段实现**：先定义 `RoomState` 与座位规则并在本地房间验证；在线房间阶段再引入 Colyseus，复用同一套领域状态机，避免两套逻辑分叉。
