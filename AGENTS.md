# 仓库维护

- 使用 Node.js 24 LTS（>=24.12，<25）和根目录 npm workspaces。用 `npm ci` 安装。只维护根锁文件，产品版本通过 `bash run.sh version` 系列命令管理。
- Web 只处理本地文件。共享逻辑放在 packages/core，隔离 Vue、DOM、文件系统和数据库。所有外部输入在边界校验。保持严格 TypeScript、双语文案和两种离线分发方式。
- 使用合成数据。不要提交配置原件、工程、数据库、密钥、依赖、缓存或构建产物。修改解析和迁移时保留 tests/golden 基准，并增加差异用例。
- 提交前运行 `bash run.sh version check`、`format:check`、`lint`、`typecheck` 和 `test`。涉及运行或分发路径时执行 `bash run.sh release`，具体见 docs/TESTING.md。Windows 使用 `.\run.ps1`。
- 用临时目录验证版本写入和全量清理。构建、清理和发布脚本不应改版本。远端发布和部署需单独授权。

## AI 开发约束

1. 每次开始先运行 `git status -sb` 和 `git branch -avv`。保留用户未提交修改。分支合适时继续使用，普通任务从最新 dev 创建临时分支，禁止直接在 main 开发。紧急修复从 main 创建 hotfix/\*。按[分支规范](docs/branch-strategy.md)选择前缀和 Conventional Commits 类型。
2. 未经明确授权不得修改产品版本、创建正式 Release、推送或部署生产。业务代码不得硬编码版本。不得覆盖用户修改、擅自强推或重写公共历史。
3. 保持 OneDir、OneFile 的离线功能及环境数据隔离。源码分支禁止提交产物。按上方要求执行相关测试与构建，修改 CLI 分发时另执行 `npm run package:cli`。
4. 交付时列明改动、测试结果、未通过或未验证项目及剩余风险。参见[贡献指南](CONTRIBUTING.md)。
