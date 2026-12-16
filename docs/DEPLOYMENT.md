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

Windows 使用 `.\run.ps1`，Linux 和 macOS 使用 `bash run.sh`，参数相同。

可在子命令前后指定 `APP_MODE` 和 `STANDALONE_STORAGE`，每个参数最多指定一次。命令行参数仅本次生效，优先于环境变量和根目录 `.env`，省略的参数沿用原配置。

例如，`.\run.ps1 APP_MODE=server dev` 启动服务器开发环境，`bash run.sh build APP_MODE=standalone STANDALONE_STORAGE=indexeddb` 构建自动保存的离线版。已配置离线模式时，可直接用 `.\run.ps1 STANDALONE_STORAGE=file build` 构建手动保存版。存储参数只在离线模式生效，切换存储方式需重新构建。

| 参数 | server | standalone |
| --- | --- | --- |
| 无参数或 default | 构建后持续运行 FastAPI | 构建、校验、打印路径并退出 |
| build | 仅构建到 `backend/src/app/static` | 仅生成并校验 `dist/standalone/index.html` |
| start | 使用已有静态资源启动服务 | 校验已有 HTML 的模式并打印路径 |
| dev | FastAPI 与 Vite 热更新，按 Ctrl+C 停止 | 只运行 Vite，用于开发 |
| test | 前端、pytest、跨语言契约 | 前端、构建和浏览器离线验收 |
| help | 显示用法 | 显示用法 |

不要直接打开服务器版的静态入口。开发时默认 Vite 端口 8080，`/api` 代理到 `http://localhost:5000`。若修改后端端口，请同步设置开发代理或公开 API 基址。离线分发请使用 [单文件说明](STANDALONE.md)。

## GitHub Pages

推送到 `main` 时，`.github/workflows/pages.yml` 独立构建并校验 `standalone` 版，使用 `file` 手动保存。校验通过后仅发布 `dist/standalone` 到 [GitHub Pages](https://wzklhk.github.io/mml-manager/)。仓库 Settings → Pages 的发布来源设为 GitHub Actions，无需更新 `gh-pages` 分支。

服务器仍由 `.github/workflows/deploy.yml` 单独构建和部署。

## 服务器

默认 YAML 位于 `backend/src/app/resources/config.yaml`。FastAPI 提供首页、`/static/` 和现有 HTTP API，默认地址为 `http://localhost:5000`。访问 `/api/health` 检查服务，`/docs` 查看交互式接口文档。启动器使用 `backend/.venv`，进程持续运行到手动停止。已有部署包可用 `bash run.sh start`，也可在已安装后端的 Python 环境中直接运行 `python -m app.main`。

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
