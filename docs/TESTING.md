# 回归测试

完整的功能与非功能测试用例清单见 [测试用例集](TEST_CASES.md)。如需一键运行全量自动化测试并生成 Markdown / HTML / JSON 测试报告，可在仓库根目录执行：

```bash
bash run.sh report                 # 全量自动化测试 + 生成 reports/latest/test-report.{md,html,json}
bash run.sh report --with-format   # 附带 Prettier / Vue 区块顺序 / Black 格式检查
bash run.sh report --skip-browser  # 无浏览器环境跳过 Chromium E2E
```

Windows PowerShell 使用 `.\run.ps1 report`（参数一致）。

从根目录执行单模式测试。Windows 示例使用 PowerShell，Bash 可用 `APP_MODE=standalone STANDALONE_STORAGE=file bash run.sh test` 等效运行。安装依赖需要 npm 包源或缓存。浏览器测试使用 playwright-core 调用本机 Chromium、Chrome 或 Edge，可用 `CHROME_PATH` 指定可执行文件。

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

独立 build 的参数决定初始策略。release 先验证 IndexedDB 构建，再用 file 为默认策略制作通用 HTML，两个策略可以在同一个页面切换。

## 覆盖范围

- `npm test`（在 frontend 执行）运行值编辑、模式校验、编码、类型、CRUD、分页与隔离、表结构、导出再导入、Excel 模板、模型版本、IR 和规则测试。注入持久化失败以检查提交失败时的可见状态。
- 服务器 `test` 还运行原 pytest 套件、批量回滚、缓存失效后重读、模型旧状态迁移和独立 CLI 的 MML → JSON → MML 检查。测试使用临时 SQLite 路径。迁移测试使用合成旧库，不读取生产数据。
- `backend/tests/contract.py` 组织同一份 `backend/tests/fixtures/test_sample.mml`、补充边界输入和 `backend/examples` 中的模型及命令，通过标准输入把数据交给 `frontend/tests/contract.mjs`。逐项比较解析、类型、筛选与排序、差异、MML 往返、校验错误、Configuration IR 和业务结果。另用 BOARD.csv 和两端各自生成的 XLSX 表格及模型模板进行交叉读取。忽略运行生成的 ID 和时间。修改 Python 模型定义后，使用后端虚拟环境运行 `python backend/tests/model_contract.py --write`，审核静态契约差异后重测。
- `backend/tests/server_browser.py` 需要先构建服务器版。它在随机回环端口启动临时 Uvicorn，使用隔离数据库，通过真实页面完成上传、编辑、对比、导出和模型分析，随后关闭测试进程。
- 离线 `test` 从构建产物以 `file://` 启动 Chrome，禁用网络、监听请求和页面错误。它执行批量失败、两个上传入口、记录编辑、配置隔离和对比、MML 下载、Excel 模板下载与再导入、模型激活和分析。保存工作区后刷新、重新打开并比较快照、稳定 ID 和模型。IndexedDB 版另测旧记录迁移、自动恢复、关闭、冲突确认和模拟存储不可用时的降级。
- 浏览器测试用 Chromium 拖放取得真实目录读取句柄并注入选择结果，同时模拟拒绝授权、下载回退、运行时切换及多标签页冲突。人工验收原生选择器时，请在支持 File System Access API 的浏览器中保存至空目录，修改后保存，再从另一个窗口打开确认。不同浏览器的授权、配额和关闭确认策略需要按部署环境验证。

## 构建检查

离线目录只应出现 `index.html`。插件检查 IIFE 单入口、内联样式、无额外资源及 HTTP 适配器排除。离线运行时所有业务操作均应在断网条件下成功。服务器目录应包含带内容哈希的 JS 和 CSS 文件，切换构建模式不应删除另一种模式的产物。

在 frontend 运行 `npm run format:check:vue`，在安装了后端 dev 依赖的 Python 环境中运行 `python -m black --check backend/src/app backend/tests`。

## 版本与发布工程验收

```powershell
.\run.ps1 version check
node --test frontend/tests/version.test.js frontend/tests/clean.test.js
.\run.ps1 release
$ver = (Get-Content VERSION -Raw).Trim()
$relDir = if ($ver -match '-') { "release/prerelease/v$ver" } else { "release/v$ver" }
python scripts/check_install.py "$relDir/mml-manager-$ver-windows-x64.zip"
.\backend\.venv\Scripts\python.exe backend/tests/project_benchmark.py 1000
.\backend\.venv\Scripts\python.exe backend/tests/project_benchmark.py 100000
```

```bash
bash run.sh version check
node --test frontend/tests/version.test.js frontend/tests/clean.test.js
bash run.sh release
VER="$(tr -d '\r\n' < VERSION)"
case "$VER" in *-*) REL_DIR="release/prerelease/v$VER" ;; *) REL_DIR="release/v$VER" ;; esac
python3 scripts/check_install.py "$REL_DIR/mml-manager-$VER-linux-x64.tar.gz"
backend/.venv/bin/python backend/tests/project_benchmark.py 1000
backend/.venv/bin/python backend/tests/project_benchmark.py 100000
```

- backend/tests/test_projects.py 和 frontend/tests/project-bridge.mjs 共用 shared/projects/v1.mmlproj。两端分别升级、编辑和交换工程，检查稳定主键、列、类型、前导零、中文、空表、活动快照、模型和 nextId。另测移动目录、缺失引用、入口单拷、恶意路径、损坏、精度拒绝、旧表备份、写失败、重复打开、工作库隔离、过期请求与重启。
- release 在临时目录解压真实程序两次，空 PATH、中文及空格路径、随机回环端口、独立用户目录。验证静态资源、健康、写入、终止后替换程序再读取。portable.mjs 使用暂存发布 HTML 和解压程序做往返。测试不依赖运行时下载，未改变主机网络配置。CI 请在 Actions 手动运行 Offline release，查看 Windows 与 Linux 两个原生任务和汇总任务的日志及 artifact。
- clean 测试只在隔离临时根内创建文件和目录联接。若本地权限禁止建立联接，测试输出警告，需在允许联接的环境复测该分支。CI 会将此权限问题作为失败处理。
- check_install.py 需要本机 5000 端口空闲。脚本先占住该端口，验证程序首次生成配置与数据库并报告端口冲突，再释放端口、重新启动并请求健康接口。目录写入测试在 Node 中用模拟句柄注入入口写入失败和外部更新，浏览器目录读取用真实句柄。

### 本次执行记录

本机 Windows 11 x64，基线 f285ab1，Node 24.11.1、Python 3.12.4、PyInstaller 6.22.3。基线前端 10 项、pytest 95 项及跨语言对照通过。修改后前端 13 项、pytest 99 项、11 组契约对照通过。pytest 保留 FastAPI TestClient 对 httpx 的弃用警告。

离线 Chromium 测试在发布 HTML 上未发现外部请求。真实目录读取、拒绝授权、双策略、旧记录恢复、多标签冲突和便携包回读通过。release 从真实 HTML 导入 v1、导出包，交给解压后的程序编辑，再回到 HTML 成功打开。清空 PATH 后的重启、程序替换、首次生成配置、默认回环地址、端口冲突和本机 SHA256SUMS 复核通过。目录联接保护已在允许创建联接的临时环境单独通过。

未执行 Linux 原生构建、矩阵汇总和浏览器原生选择器写入实机测试。Windows 测试使用隔离环境与空 PATH，未卸载主机已有的开发工具。浏览器测试明确断网，Server 验证只用回环连接，未禁用主机网卡。

### 本机合成测量

Windows 11 x64 build 26300，Python 3.12.4，SQLite 3.45.3。每组为一个独立进程，单快照单表两列，按内部 ID 排序，每页 20 行。目录字节数含入口、索引和行。导入包含初始化、摘要验证和事务提交。峰值为整个进程的 Windows PeakWorkingSetSize，含样本生成。分页计时包含连接及 COUNT，不含浏览器或网络。以下为单次结果，受本机负载和缓存影响。

| 行数 | 目录字节 | 导入秒 | 峰值字节 | 首页 ms | 中间页 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 65,481 | 0.2670 | 43,311,104 | 15.027 | 17.803 |
| 100,000 | 7,067,489 | 3.9836 | 44,105,728 | 27.862 | 50.891 |

两组 EXPLAIN QUERY PLAN 均返回 `SEARCH _mml_snapshot_rows USING INDEX _idx_mml_rows_snapshot_table (snapshot_id=? AND table_name=?)`。未测试 Linux 性能或其他 JSON 字段排序的同等速度。
