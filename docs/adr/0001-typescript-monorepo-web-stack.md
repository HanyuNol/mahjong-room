# ADR-0001：采用 TypeScript 单仓库与 Web 技术栈（不用游戏引擎）

## 状态
已接受

## 背景
项目要做一款房间制大众麻将：单机/本地可离线玩，在线时两名好友加两个人机即可开局，未来还要支持更多真人与人机组合。麻将规则复杂、状态机强、中文文本与菜单多、牌面是静态信息，需要严格测试与快速迭代。项目由单人主导开发，并可能与 AI 代理长期协作。

## 决策
采用 TypeScript strict + pnpm workspace 单仓库：

- 规则、房间、AI、协议拆为纯 TypeScript 包（`packages/core`、`packages/room`、`packages/ai`、`packages/protocol`）。
- 前端使用 React + Vite + TypeScript，牌面以 SVG + HTML/CSS 渲染，动画使用 CSS transition/Motion，状态使用轻量 store（Zustand）。
- 测试使用 Vitest（规则/房间/AI/模拟对局）+ Playwright（关键 UI 流程）；静态检查使用 ESLint + Prettier + `tsc --noEmit`。
- 不引入 Phaser/Pixi 等游戏引擎，除非未来明确需要独立的 Canvas 特效层并另写 ADR。

## 理由
- 麻将是回合制、UI 与文字密集的桌面类游戏，DOM/SVG 在响应式布局、中文排版、键盘可达性与测试上比 Canvas 引擎更合适。
- 纯 TypeScript 规则内核可在浏览器、Node 服务器、测试和 Web Worker 中复用；本地单机与在线房间共用一套规则。
- 单仓库与统一工具链降低单人维护成本，便于 AI 代理在一次会话内跨包修改并运行统一验证门。

## 后果
- 需要自觉保持“规则内核纯函数、UI 只做展示”的边界；不能把规则散落到 React 组件里。
- 缺少游戏引擎自带的场景/物理/粒子系统；本项目用不到物理，特效通过 CSS/SVG/Canvas 局部实现。
- 全部逻辑为 TypeScript，性能敏感部分（向听/牌效/模拟）需要靠算法与 Web Worker 控制，而不是依赖原生引擎。

## 备选方案
- **Phaser / Pixi**：渲染动画方便，但回合制麻将的文字、菜单、无障碍与状态测试成本更高，且会把规则/UI 绑到渲染循环；不采用。
- **Godot / Unity**：能直接出桌面/移动端，但引入第二语言与构建链，在线服务器/规则测试/共享类型都更重；不采用。
- **纯 Canvas 自写渲染**：对文字与交互控件不友好，响应式和可达性成本高；不采用。
