# MML Manager

面向核心网网元配置运维的双模式工具，用于整理、检索、转换和对比复杂的 MML 配置。

## 功能摘要

- 转换器与 CLI：MML 与 Excel、CSV、SQL、JSON 双向转换
- Web 界面支持导入 MML/TXT、CSV 和 Excel（`.xlsx`）；Excel 保留原生单元格类型，CSV 自动识别 JSON 标量并将 `001` 等前导零值保留为字符串
- 配置表查询、按列筛选、排序、分页和编辑；常用字段可固定到表格左侧
- 支持将选中配置、当前命令表或全部配置导出为 MML、CSV、Excel
- 基线与现网 MML 的新增、删除、修改及字段级对比
- 完整解析 `ADD`/`SET`，兼容含空格命令名、单双引号值、UTF-8 与 GB18030
- 导入会按网元/文件创建彼此隔离、可切换和删除的配置集；查看、编辑、删除和导出均操作当前配置集
- Server 使用独立 SQLite 工作库，Standalone 使用内存或 IndexedDB。两端共用 v2 工程目录与便携包
- 服务器查询采用有容量上限的进程内 LRU 缓存，未命中时读取 SQLite；写操作同步更新数据库并刷新相关缓存
- Vue 3 + Element Plus 界面，支持中英文、明暗主题和模块化工作台

## 快速启动

临时分析可直接双击离线 HTML。长期管理可解压本机 Server 包，运行 Windows 的 `mml-manager.exe` 或 Linux 的 `./mml-manager`，打开 http://127.0.0.1:5000 。两种交付都无需安装开发工具。

右上角「工作区」管理工程。迁移请导出 **`.mmlpack`** 或复制完整目录，单独复制 v2 的 `.mmlproj` 入口无法恢复。可以用 [旧版样例](shared/projects/v1.mmlproj) 或 [完整目录](shared/projects/Demo) 试读。请先阅读[保存和恢复说明](docs/PROJECTS.md)。

从源码制作交付物可运行 `.\run.ps1 package server`、`bash run.sh package standalone` 或 `.\run.ps1 package all`。执行 `.\run.ps1 release` 或 `bash run.sh release` 将测试和归档当前平台 Server 与通用 HTML 到 `release/v<VERSION>/`（预发布版位于 `release/prerelease/v<VERSION>/`）。完整双平台矩阵与 SemVer 版本管理见[部署](docs/DEPLOYMENT.md)。

从源码运行时使用 Node.js 22.13+ 和 npm，启动服务器另需 Python 3.10+。首次安装依赖需要网络或本地包缓存。根目录 `.env.example` 可复制为 `.env`，未设置模式时默认采用服务器模式。终端环境变量优先。

| 目标 | 根目录 `.env` 配置 | 运行结果 |
| --- | --- | --- |
| 服务器 | `APP_MODE=server` | 构建并持续运行 FastAPI，访问 http://localhost:5000 |
| 离线文件 | `APP_MODE=standalone`，另起一行 `STANDALONE_STORAGE=file` | 输出一个 HTML，手动保存工作区 |
| 离线自动保存 | `APP_MODE=standalone`，另起一行 `STANDALONE_STORAGE=indexeddb` | 输出一个 HTML，使用浏览器本地数据库 |

在项目根目录执行 `.\run.ps1`（Windows）或 `bash run.sh`（Linux/macOS）。无参数时逐行显示帮助，不安装依赖。追加 `default` 构建并启动服务或生成离线 HTML，`build` 仅构建，`start` 复用已有产物，`dev` 热更新，`test` 测试，`version` 查看或管理统一 SemVer 版本（如 `version check`），`clean` 清理构建缓存，`help` 查看帮助。可在命令前后加临时选项，例如 `bash run.sh build APP_MODE=standalone` 或 `.\run.ps1 default APP_MODE=server`。离线版仅在开发调试时运行 Vite，正常构建后打印路径并退出。

- [离线操作与备份](docs/STANDALONE.md) · [安装和部署](docs/DEPLOYMENT.md)
- [运行架构](docs/ARCHITECTURE.md) · [接口与工作区格式](docs/API_CONTRACT.md) · [测试](docs/TESTING.md) · [测试用例](docs/TEST_CASES.md)
- [模型驱动的业务分析](docs/model-driven-analysis.md)

## 命令行转换

后端命令行工具无需启动 Web 服务，可直接将 MML 文件转换为 Excel/CSV 表格、JSON、SQL 脚本或 SQLite 数据库。首次使用时安装后端及其依赖：

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e .
```

Linux/macOS 将激活命令替换为 `source .venv/bin/activate`。以下命令均在 `backend` 目录中执行。

转换为 Excel 表格：

```powershell
python -m app.cli.to_xls ..\data\config.mml
```

只生成 CSV，或同时生成 Excel 和 CSV：

```powershell
python -m app.cli.to_xls ..\data\config.mml --csv
python -m app.cli.to_xls ..\data\config.mml --both -o ..\data\config-table
```

转换为 JSON：

```powershell
python -m app.cli.to_json ..\data\config.mml -o ..\data\config.json
```

同时生成 SQL 脚本和 SQLite 数据库：

```powershell
python -m app.cli.to_sql ..\data\config.mml -o ..\data\config.sql -d config.db
```

输入文件默认按 UTF-8 读取；GB18030/GBK 文件可添加 `--encoding gb18030` 或 `--encoding gbk`。省略 `-o` 时，输出默认与输入文件同目录、同名。更多参数见 Wiki 的[命令行转换](https://github.com/wzklhk/mml-manager/wiki/Command-Line-Conversion)，或运行 `python -m app.cli.to_sql --help`。

## 文档

更多历史资料见 [MML Manager Wiki](https://github.com/wzklhk/mml-manager/wiki)：

- [快速开始](https://github.com/wzklhk/mml-manager/wiki/Getting-Started)
- [命令行转换：MML 转表格、JSON、SQL/SQLite](https://github.com/wzklhk/mml-manager/wiki/Command-Line-Conversion)
- [系统架构](https://github.com/wzklhk/mml-manager/wiki/Architecture)
- [配置与部署](https://github.com/wzklhk/mml-manager/wiki/Configuration-and-Deployment)
- [HTTP API](https://github.com/wzklhk/mml-manager/wiki/HTTP-API)
- [MML 配置对比](https://github.com/wzklhk/mml-manager/wiki/MML-Comparison)
- [项目路线图](https://github.com/wzklhk/mml-manager/wiki/Roadmap)
