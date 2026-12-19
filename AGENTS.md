# 仓库维护

- 使用 Node.js 24 LTS（>=24.12，<25）和根目录 npm workspaces。用 `npm ci` 安装。只维护根锁文件，产品版本通过 `bash run.sh version` 系列命令管理。
- Web 只处理本地文件。共享逻辑放在 packages/core，隔离 Vue、DOM、文件系统和数据库。所有外部输入在边界校验。保持严格 TypeScript、双语文案和两种离线分发方式。
- 使用合成数据。不要提交配置原件、工程、数据库、密钥、依赖、缓存或构建产物。修改解析和迁移时保留 tests/golden 基准，并增加差异用例。
- 提交前运行 `bash run.sh version check`、`format:check`、`lint`、`typecheck` 和 `test`。涉及运行或分发路径时执行 `bash run.sh release`，具体见 docs/TESTING.md。Windows 使用 `.\run.ps1`。
- 用临时目录验证版本写入和全量清理。构建、清理和发布脚本不应改版本。远端发布和部署需单独授权。
