# MML Manager

本地 MML 配置管理、转换、比较与模型分析工具。页眉显示版本，测试环境另有 [DEV] 标记。处理配置只需支持 Web Worker 的现代浏览器，无需安装运行时或启动服务。

## 打开与保存

1. 双击 OneFile 的 HTML，或解压 OneDir 并打开 `index.html`。保留同级 `assets`。
2. 从配置管理导入 MML、TXT、XLSX、CSV 或配置 JSON。每个文件建立独立配置集。可用 [示例配置](examples/test_ne_config.mml) 试用。
3. 点击配置集和表名进行查询、排序和编辑。导出可限定为选中行、单表或整集。比较时分别选择基线与目标。
4. 在模型管理导入 [示例模型](examples/test_ne_model.json)，校验并启用后，在业务分析选择配置集或输入 MML。
5. 从工作区菜单保存完整 `.mmlproj`。可授权写回时，只有写入关闭成功才清除未保存标记。浏览器只支持下载时，请确认文件已落盘，下载请求本身不会清除标记。下次从「打开工作区」恢复。**导出配置不能替代工程备份。**

默认仅使用内存。刷新前请保存。可显式选择「恢复或启用本地备份」使用当前浏览器和路径的 IndexedDB，可能替换当前内存内容。关闭工程保留已有本地备份，清空本地数据会删除它。备份没有加密，处理敏感数据时注意下载目录和共享浏览器。

## 开发

使用 Git、Node.js 24 LTS（24.12 或更高的 24.x）及 npm。Linux/macOS 用 `bash run.sh`，Windows PowerShell 用 `.\run.ps1`，两者后接相同参数。

在仓库根目录直接执行 `.\run.ps1` 或 `bash run.sh` 默认显示帮助（等同于 `help`、`-h` 或 `--help`），不安装依赖、不构建、不启动服务。追加 `build` 生成静态网页，追加 `dev` 启动开发服务器。执行需要依赖的命令时，若缺少直接依赖，脚本会自动执行 `npm ci --include=dev`，按锁文件重建 `node_modules`。本地没有缓存时需联网。依赖齐全时跳过安装，`help`、`version` 和 `clean` 始终无需安装依赖。

| 子命令                              | 用途                                             |
| ----------------------------------- | ------------------------------------------------ |
| `help`、`dev`、`preview`            | 查看帮助、启动 Vite、预览已构建的 OneDir         |
| `build` 或 `build --onedir`         | 生成 `dist/onedir/index.html` 及资源             |
| `build --onefile`、`build --all`    | 生成 `dist/onefile/mml-manager.html` 或两种产物  |
| `test`、`typecheck`、`lint`         | Vitest、严格类型检查、ESLint                     |
| `format:check`、`format`            | 只读检查、写入格式                               |
| `version`、`version check`          | 查看版本与渠道、核对锁文件                       |
| `version next`、`version set X.Y.Z` | 显式增加 PATCH 或指定版本                        |
| `release`                           | 完整检查、构建、Chromium 验证和本地打包          |
| `clean`、`clean --all`              | 清除受管构建和当前版本包，后者扩展至所有受管版本 |

浏览器测试和发布需要已安装的 Chrome/Chromium，可用 `CHROME_PATH` 指定可执行文件。CLI 示例为 `node apps/cli/index.ts to_json examples/test_ne_config.mml -o demo.json`。旧数据请先阅读[迁移指南](docs/MIGRATION.md)。

[架构](docs/ARCHITECTURE.md) · [文件格式](docs/FILE_FORMAT.md) · [模型分析](docs/model-driven-analysis.md) · [CLI](docs/CLI.md) · [测试](docs/TESTING.md) · [静态部署](docs/deployment.md) · [版本发布](docs/release.md) · [变更记录](CHANGELOG.md)

## 工程入口

先读[贡献指南](CONTRIBUTING.md)。日常从 dev 分支开发，main 用于生产。参见[分支](docs/branch-strategy.md)、[版本](docs/version-management.md)、[自动化及仓库设置](docs/ci-cd.md)和[紧急修复](docs/hotfix.md)。

- `npm run dev` 启动开发环境，`npm run preview` 预览 OneDir。生产静态版无需服务端。
- `npm run build` 与 `build:static` 构建 OneDir，`build:offline` 同时生成 OneFile。
- `npm run package` 与 `release` 在本地验证并打包 Web，`package:cli` 打包当前主机 CLI，`package:all` 依次执行两者。五平台构建见发布文档。
- `npm run clean:dist` 清理受管 Web 构建，`clean:release` 清理当前版本 Web 和 CLI 包，`clean` 合并两项。保留 .mml-build 清单，勿在产物目录保存个人文件。
