# 回归测试

从根目录执行。Windows 示例使用 PowerShell，Bash 可用 `APP_MODE=standalone STANDALONE_STORAGE=file bash run.sh test` 等效运行。安装依赖需要 npm 包源或缓存。浏览器测试使用 playwright-core 调用本机 Chromium、Chrome 或 Edge，可用 `CHROME_PATH` 指定可执行文件。

```powershell
$env:APP_MODE = 'server'
.\run.ps1 test
.\run.ps1 build
.\backend\.venv\Scripts\python.exe backend/tests/server_browser.py

$env:APP_MODE = 'standalone'
$env:STANDALONE_STORAGE = 'indexeddb'
.\run.ps1 test
$env:STANDALONE_STORAGE = 'file'
.\run.ps1 test
.\run.ps1 start
```

最后一次离线测试决定交付 HTML 的存储策略。重新开启终端或清除环境变量后会重新采用根目录 `.env` 配置。

## 覆盖范围

- `npm test`（在 frontend 执行）运行值编辑、模式校验、编码、类型、CRUD、分页与隔离、表结构、导出再导入、Excel 模板、模型版本、IR 和规则测试。注入持久化失败以检查提交失败时的可见状态。
- 服务器 `test` 还运行原 pytest 套件、批量回滚、缓存失效后重读、模型旧状态迁移和独立 CLI 的 MML → JSON → MML 检查。测试使用临时 SQLite 路径。迁移测试使用合成旧库，不读取生产数据。
- `backend/tests/contract.py` 组织同一份 `backend/tests/fixtures/test_sample.mml`、补充边界输入和 `backend/examples` 中的模型及命令，通过标准输入把数据交给 `frontend/tests/contract.mjs`。逐项比较解析、类型、筛选与排序、差异、MML 往返、校验错误、Configuration IR 和业务结果。另用 BOARD.csv 和两端各自生成的 XLSX 表格及模型模板进行交叉读取。忽略运行生成的 ID 和时间。修改 Python 模型定义后，使用后端虚拟环境运行 `python backend/tests/model_contract.py --write`，审核静态契约差异后重测。
- `backend/tests/server_browser.py` 需要先构建服务器版。它在随机回环端口启动临时 Uvicorn，使用隔离数据库，通过真实页面完成上传、编辑、对比、导出和模型分析，随后关闭测试进程。
- 离线 `test` 从构建产物以 `file://` 启动 Chrome，禁用网络、监听请求和页面错误。它执行批量失败、两个上传入口、记录编辑、配置隔离和对比、MML 下载、Excel 模板下载与再导入、模型激活和分析。保存工作区后刷新、重新打开并比较完整 JSON。IndexedDB 版另测自动恢复、清空、备份恢复和模拟存储不可用时的降级。
- 浏览器测试禁用原生文件选择 API 以重复验证下载回退。人工验收系统授权时，请在支持 File System Access API 的浏览器中另存为新文件，修改后保存，再从另一个窗口打开确认。不同浏览器的授权、配额和关闭确认策略需要按部署环境验证。

## 构建检查

离线目录只应出现 `index.html`。插件检查 IIFE 单入口、内联样式、无额外资源及 HTTP 适配器排除。离线运行时所有业务操作均应在断网条件下成功。服务器目录应包含带内容哈希的 JS 和 CSS 文件，切换构建模式不应删除另一种模式的产物。

在 frontend 运行 `npm run format:check:vue`，在安装了后端 dev 依赖的 Python 环境中运行 `python -m black --check backend/src/app backend/tests`。
