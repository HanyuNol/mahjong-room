# 项目协作指引（ZCode / AI 代理）

本项目采用 SDD（规格驱动开发）。开始任何实质改动前：

1. 先读 [`docs/PRD.md`](docs/PRD.md)、[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)、[`docs/API.md`](docs/API.md) 与相关 `docs/adr/*`，对齐需求、范围与既定决策。
2. 遵守 `.claude/rules/` 下的全部项目规则；它们是防漂移红线，尤其注意 `architecture-invariants.md`、`scope-discipline.md`、`testing-and-quality.md`、`doc-sync.md`。
3. 涉及麻将领域设计（房间/座位/人机/选座/规则/AI）时，先读 `.zcode/skills/mahjong-dev/SKILL.md` 与 `references/resources.md`。
4. 迭代流程使用全局 SDD 技能：新功能用 `sdd-develop-feature`，需求拆解用 `sdd-brainstorming`，修 bug 用 `sdd-fix-bug`，重构用 `sdd-refactor-code`，纯文档用 `sdd-update-docs`，发版/快照按 `sdd-release-version` / `sdd-publish-snapshot`。
5. 实施计划与过程笔记放在 `.tmp/`（不入库）；长期真源只放 `docs/`、`.claude/rules/` 与代码。
6. 未得到用户确认前，不创建初始 git 提交、不 push、不擅自扩大 P1 范围。
