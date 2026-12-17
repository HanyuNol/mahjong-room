# ADR-0008：国标 81 番算番采用 MIT 的 gb-mahjong-js 纯 JS 求解器适配

## 状态
已接受

## 背景
ADR-0007 要求实现完整国标 81 番（无花牌）、排除/不重复原则与 8 番起和。手写 81 个番种及其排除关系、特殊牌形拆解和多解择优工作量巨大、出错风险高；需要可靠的参考实现与测试向量。

调研到 `gb-mahjong-js@2.2.1`（MIT，作者 Choimoe）：它包含纯 JavaScript 的 `lib/solver/fan-rules` 算番求解器（不依赖其 Node 原生 C++ bridge），自带 130 个算番用例，覆盖全部 81 个无花牌番种。另有一个 `miaoda-game-mcr-mahjong-analysis-core` 包，但其番表与官方存在差异（缺明暗杠 5 番、双暗杠分值不符等），不采用。

## 决策
- `packages/core` 增加依赖 `gb-mahjong-js@2.2.1`（精确锁版本）；**只导入纯 JS 子路径** `gb-mahjong-js/lib/api/index.js` 与 `gb-mahjong-js/lib/core/constants.js`，不访问会加载 Node 原生 bridge 的 `Fan` 导出。
- 新增 `packages/core/src/scoring.ts` 作为**唯一适配层**：
  - 将本项目的牌码、副露、圈/门风、和牌方式、杠/最后一张/和绝张上下文转换为 gb 手牌串；
  - 导出 `MCR_FAN_TABLE`（81 个无花牌番种）与 `evaluateWin(input)`；
  - 过滤花牌番种，按番值降序/`FanId` 固定排序 `fanItems`，计算 `totalFan` 与 `meetsMinFan`；
  - 结算（MCR 底分 8 支付、每局轮庄）由本项目在 `engine.ts` 实现，不调用第三方结算。
- 测试以 gb 自带的 122 个无花牌用例做转换对照（排除 8 个花牌用例）：逐项精确匹配番种多重集合，覆盖全部 81 番；另加本项目阈值、支付、轮庄与上下文集成测试。
- 在 `THIRD_PARTY_NOTICES.md` 保留 gb-mahjong-js 的 MIT 版权与许可声明。
- 适配层隔离第三方 API：如果未来升级/替换算番实现，业务层只依赖 `evaluateWin`/`MCR_FAN_TABLE`，不得在引擎其他地方直接 import `gb-mahjong-js`。

## 理由
- 81 番与排除表是高风险、强规则依赖的部分；复用 MIT 许可且自带 130 用例的成熟纯 JS 求解器能显著降低算番错误与交付时间。
- 只用纯 JS API 子路径可保持浏览器可打包（esbuild browser bundle 约 185 KB 未压缩），不引入 `fs`/`child_process` 等 Node 能力。
- 精确锁定版本 + 适配层 + 对照测试，既获得覆盖度又保留替换/升级路径。

## 后果
- `packages/core` 不再是零外部依赖，但仍是纯 JS/TS、无 DOM/Node 运行依赖；浏览器 bundle 体积增加约 185 KB（未压缩）。
- 依赖包内部子路径（`lib/api/index.js`、`lib/core/constants.js`）而非稳定 public API；升级版本前必须重跑 122 例对照与全部 `pnpm check`，必要时调整适配层。
- 第三方实现与官方规则版本的细微差异以对照测试与规格记录为准；出现争议时以 `docs/specs/scoring-and-settlement.md` 与权威规则文本裁决。
- `miaoda-game-mcr-mahjong-analysis-core` 等其他库不作为运行时依赖（其番表经查与官方不一致）。

## 备选方案
- **从零手写 81 番与排除表**：完全可控，但工作量和验证成本极高、易漏排除关系；不采用。
- **依赖 `miaoda-game-mcr-mahjong-analysis-core`**：纯 TS/API 友好，但番表与官方有出入（缺明暗杠 5 番、双暗杠 8 番等）；不采用。
- **使用 gb-mahjong-js 的 `Fan`（C++ bridge）**：与官方 C++ 参考一致，但依赖 Node 原生二进制，无法在浏览器离线运行；不采用。
- **通过后端服务算番**：违背单机本地可玩与离线要求；不采用。
