# 构建和部署

## 配置

从仓库根目录运行。推荐 Node.js 22.13+、npm 和 Python 3.10+。离线流程不检查 Python。首次安装会使用 npm 包源，服务器初始化还会使用 pip。安装完成后启动器根据 npm 已安装包清单、锁文件和 `backend/pyproject.toml` 的摘要判断是否更新依赖。

根目录 `.env` 可从 `.env.example` 复制。进程环境变量优先，模式无效会报错。不要在前端变量中设置密钥。

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| APP_MODE | server | server 或 standalone |
| STANDALONE_STORAGE | file | standalone 可选 file 或 indexeddb |
| MML_CONFIG_PATH | 包内 YAML | 服务器 YAML 文件，启动脚本相对根目录解析 |
| VITE_API_BASE_URL | 同源 | 服务器公开基址，不含 /api。兼容 frontend 下的旧 Vite 环境文件 |

## 命令

Windows 使用 `.\run.ps1`，Linux 和 macOS 使用 `bash run.sh`，参数相同。无参数只显示帮助，不安装依赖。`APP_MODE` 和 `STANDALONE_STORAGE` 可用 `KEY=value` 写在命令前后，仅本次生效，优先于环境变量和 `.env`。例如 `bash run.sh build APP_MODE=standalone STANDALONE_STORAGE=file`。命令行指定存储方式时需使用离线模式。

| 参数 | server | standalone |
| --- | --- | --- |
| default | 构建后持续运行 FastAPI | 构建、校验、打印路径并退出 |
| build | 仅构建到 `backend/src/app/static` | 仅生成并校验 `dist/standalone/index.html` |
| start | 使用已有静态资源启动服务 | 校验已有 HTML 的模式并打印路径 |
| dev | FastAPI 与 Vite 开发服务，按 Ctrl+C 停止 | 只运行 Vite，用于开发 |
| test | 前端、pytest、跨语言契约 | 前端、构建和浏览器离线验收 |
| 无参数、help、-h 或 --help | 显示用法 | 显示用法 |

不要直接打开服务器版的静态入口。开发时默认 Vite 端口 8080，`/api` 代理到 `http://127.0.0.1:5000`。若修改后端端口，请同步设置开发代理或公开 API 基址。离线分发请使用 [单文件说明](STANDALONE.md)。

## 服务器

默认 YAML 位于 `backend/src/app/resources/config.yaml`。FastAPI 提供首页、`/static/` 和现有 HTTP API，默认地址为 `http://127.0.0.1:5000`。访问 `/api/health` 检查服务，`/docs` 查看交互式接口文档。启动器使用 `backend/.venv`，进程持续运行到手动停止。已有部署包可用 `bash run.sh start`，也可在已安装后端的 Python 环境中直接运行 `python -m app.main`。

外部部署可自行复制 YAML，在受控网络中设置监听和独立数据目录。例如在反向代理后使用以下设置。

```yaml
server:
  host: 127.0.0.1
  port: 5000
  debug: false
database:
  path: ./data/mml_config.db
```

数据库路径相对于 YAML 所在目录。包内配置默认指向仓库 `data/mml_config.db`。升级前停服并备份 SQLite，再确认新配置仍指向原路径。FastAPI 启动时初始化快照表，逐个应用待执行的迁移。保留原有有界缓存，推荐单服务进程以避免跨进程缓存不一致。现有 API 不提供登录隔离，活动配置由服务共享，部署时应在外层控制访问。请勿将生产配置、数据库或环境文件纳入版本控制。

## 版本与独立交付

应用版本号以根目录 `VERSION` 为唯一权威源（标准 SemVer，支持 `MAJOR.MINOR.PATCH` 与 `-(alpha|beta|rc).N` 预发布号），与工程格式（`.mmlproj` v2 / 兼容 v1）、SQLite Schema 迁移、HTTP `/api` 契约和网元模型版本相互独立。通过 `version` 命令统一查看、校验与推进受管元数据（不会自动提交或打 Tag）：

```powershell
.\run.ps1 version
.\run.ps1 version check
.\run.ps1 version set 0.1.6-rc.1
.\run.ps1 version next rc
.\run.ps1 version stable
```

```powershell
.\run.ps1 package server
.\run.ps1 package standalone STANDALONE_STORAGE=indexeddb
.\run.ps1 package all
.\run.ps1 release
.\run.ps1 release --all .\matrix
```

```bash
bash run.sh version check
bash run.sh package server
bash run.sh package standalone
bash run.sh package all
bash run.sh release
bash run.sh release --all ./matrix
```

`build`、`package`、`release` 及 CI/CD 执行前均自动运行 `version check`，不一致时打印异常文件、期望版本和实际版本并终止。`package` 支持 `standalone`、`server`、`all`（缺省使用 `APP_MODE`），输出到 `packages/standalone` 或 `packages/server`。Server 构建需要本机 x64 Python，首次打包在虚拟环境安装 PyInstaller 6，Windows 可执行文件自动写入四段数字及完整 SemVer PE 版本信息，双端可执行文件支持 `--version`。Windows ZIP 解压运行 `mml-manager.exe`，Linux 用 `tar -xzf` 解压并运行 `./mml-manager`。请保留整个程序目录含 `_internal`。应用默认访问 http://127.0.0.1:5000 。端口被占用时先退出旧实例或修改 YAML 的 `server.port`。

独立程序默认写入用户主目录下的 `.mml-manager`，首次启动创建 `config.yaml` 和 `data/mml_config.db`。可在启动前设置进程环境变量 `MML_DATA_DIR` 为绝对路径，或用 `MML_CONFIG_PATH` 指定已有外部 YAML。升级只需替换程序目录。源码版仍用仓库 `data`，已有用户可配置 YAML 指向原库，迁移前先停服并完整备份。工程目录、`.work` 和恢复步骤见 [PROJECTS](PROJECTS.md)。

`release` 额外校验 `CHANGELOG.md` 存在当前版本标题且不覆盖历史 Tag，扫描并拦截 `.env`（允许 `.env.example`）、数据库、用户工程、`node_modules/`、`.venv/` 及 `data/` 业务文件，执行测试、打包与解压验证后输出到 `release/v<VERSION>/`（预发布版本输出到 `release/prerelease/v<VERSION>/`）。`SHA256SUMS` 采用 LF 换行与相对文件名，可用 `sha256sum -c SHA256SUMS` 或 PowerShell `Get-FileHash` 复核。

GitHub Actions 按触发条件分工：`ci.yml` 与 `format.yml` 在 PR 和 `dev` 推送时执行版本一致性、格式与双模式测试；`deploy.yml` 在 `main` 推送通过 CI 后执行部署；`release.yml` 在推送 `v<VERSION>` 标签（正式版或 `alpha`/`beta`/`rc` 预发布版）或手动 `workflow_dispatch`（默认不发布 Release）时，由 `windows-latest` 与 `ubuntu-latest` 原生构建、单端归档一份 Standalone HTML 并汇总生成 `SHA256SUMS`，创建正式 Release 前自动检查并拒绝覆盖已存在的同名 Release。

`clean` 按构建记录清理散装资源和校验通过的 `packages/`。`clean --all` 仅额外移除**当前 `VERSION`** 对应的受管发布归档目录，保留其他历史版本目录、用户数据与数据库。未知文件、改过的文件、链接或损坏的归档会阻止对应删除。不要把工程放在 Vite 的静态输出目录，重新构建会刷新该目录。
