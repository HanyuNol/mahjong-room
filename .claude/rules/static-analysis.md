# 代码风格与静态检查（防风格 / 质量漂移）

> 统一各组件的格式化与静态检查工具，并在本地（或后续 CI）设置强制门禁——风格一致、低级问题挡在提交前。

## 1. 各组件工具链（按本项目技术栈选）

按本仓库各组件实际所用语言，从下表选取对应工具并固定到工程配置里：

- **Go**：`gofmt` / `goimports` 格式化 + `golangci-lint`（可启用 govet / staticcheck / errcheck / ineffassign / revive / bodyclose / sqlclosecheck 等）。
- **TypeScript / React（本项目主栈）**：`eslint` + `prettier` 格式化 + `tsc --noEmit` 类型检查。
- **Kotlin**：`ktlint` 或 `detekt`。
- **Java**：`spotless`（google-java-format / palantir）+ `checkstyle` 或 `pmd`。
- **Python**：`ruff`（lint）+ `black`（格式化），或 `flake8` + `isort`。
- **Rust**：`rustfmt` + `clippy`。
- 其他语言：选该生态主流的"格式化 + lint"组合，写进工程配置。

> 多语言仓库逐组件各选其一，配置文件放在对应组件工程内或仓库根，版本固定。

## 2. 强制要求

- **本地门禁（第一期）**：提交前必须通过根目录 `pnpm check`（含 `format:check`、`lint`、`typecheck`、`test`），未通过不得提交；验证门细节见 `testing-and-quality.md`。
- **CI（可选）**：第一期单人开发不强制配置 CI；如后续启用 CI，应把同等格式、lint、类型检查与测试命令接入 CI，未通过不允许合并。
- **依赖漏洞**：新增或升级依赖时运行 `pnpm audit` 检查；如启用 CI，可额外接入 `osv-scanner` 等工具。
- 工具与规则版本固定（写进配置 / 构建），避免不同机器结果不一致。

## 3. 与现有规则的关系

- 本规则是 `testing-and-quality.md` 的补充：测试管"行为对不对"，静态检查管"写法干不干净"。
- 禁用某条 lint 要在**配置里集中声明并注明原因**，不在代码里零散 `//nolint` / `// eslint-disable` 关闭（除非有明确理由并写明）。
