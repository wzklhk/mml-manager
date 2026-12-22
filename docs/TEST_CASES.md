# MML Manager 测试用例集

本文档整理 MML Manager（Server 模式、Standalone 离线模式、独立 CLI 与发布工程）的功能与非功能测试用例，并与自动化测试脚本 [scripts/test_report.mjs](../scripts/test_report.mjs) 建立一一映射，便于一键执行回归并生成 Markdown / HTML / JSON 测试报告。

## 1. 测试执行与报告生成

在仓库根目录执行以下命令运行全量自动化测试并生成测试报告：

```bash
# 运行全量自动化测试（版本校验 + 前端单测 + 后端 pytest + 跨语言契约 + 3 组无头浏览器 E2E）
bash run.sh report

# 附加代码格式检查（Vue 区块顺序 + Prettier + Black）
bash run.sh report --with-format

# 无浏览器环境仅跑非浏览器套件
bash run.sh report --skip-browser

# 指定报告输出目录或按阶段筛选
bash run.sh report --out reports/custom --only version,frontend-unit,backend-pytest,cross-contract
```

Windows PowerShell 使用 `.\run.ps1 report`（参数完全一致），或直接执行 `node scripts/test_report.mjs`。

默认在 `reports/latest/` 生成以下三份报告：

- `test-report.md`：Markdown 格式测试报告（适合贴入 PR / Release 验收记录）
- `test-report.html`：自包含离线 HTML 可视化测试报告（无外部 CDN 依赖，可直接双击打开）
- `test-report.json`：结构化 JSON 报告（适合 CI 归档与二次统计）

---

## 2. 测试阶段与用例映射总览

| 阶段 ID (`--only`) | 测试阶段 | 覆盖用例编号 | 默认执行 |
| :--- | :--- | :--- | :--- |
| `version` | 版本一致性与元数据门禁 | `TC-VER-01` | 是 |
| `frontend-unit` | 前端单元测试与发布工程校验 | `TC-VER-02` ~ `TC-VER-04`, `TC-PAR-05`, `TC-PRJ-01`, `TC-REL-01` ~ `TC-REL-03` | 是 |
| `backend-pytest` | 后端 pytest 单元测试、API 与 CLI 套件 | `TC-PAR-01` ~ `TC-PAR-04`, `TC-CFG-01` ~ `TC-CFG-10`, `TC-EXP-01` ~ `TC-EXP-03`, `TC-CMP-01` ~ `TC-CMP-02`, `TC-MOD-01` ~ `TC-MOD-06`, `TC-ANA-01` ~ `TC-ANA-04`, `TC-PRJ-02` ~ `TC-PRJ-04`, `TC-CLI-01` ~ `TC-CLI-03` | 是 |
| `cross-contract` | Python ↔ Frontend 跨语言契约对照（11 组） | `TC-CTR-01` ~ `TC-CTR-11` | 是 |
| `server-e2e` | Server 模式构建与真实浏览器 E2E | `TC-E2E-01` | 是（`--skip-browser` 可跳过） |
| `standalone-file-e2e` | Standalone (`file`) 构建与断网浏览器 E2E | `TC-E2E-02` | 是（`--skip-browser` 可跳过） |
| `standalone-indexeddb-e2e` | Standalone (`indexeddb`) 构建与断网浏览器 E2E | `TC-E2E-03` | 是（`--skip-browser` 可跳过） |
| `format` | 代码规范检查（Vue 顺序 / Prettier / Black） | `TC-FMT-01` | 可选（`--with-format`） |

---

## 3. 详细测试用例

### 3.1 版本一致性与发布工程 (`TC-VER`, `TC-REL`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-VER-01` | 全仓 SemVer 受管文件一致性 | 仓库根目录 `VERSION` 及各受管元数据文件 | 执行 `node scripts/version.mjs check` | `VERSION`、`frontend/package.json`、`package-lock.json`、`backend/pyproject.toml`、`backend/src/app/_version.py` 版本一致且符合 SemVer 规范 | `version` (`scripts/version.mjs check`) |
| `TC-VER-02` | SemVer 状态机推进与回退拦截 | 临时工作区执行 `set` / `next` / `stable` | 验证 `patch/minor/major`、`alpha -> beta -> rc -> stable` 转换与非法回退拦截 | 正常推进同步全部受管文件，非法回退报错并保持不破坏 API/Schema 独立版本号 | `frontend-unit` (`frontend/tests/version.test.js`) |
| `TC-VER-03` | 版本不一致精准报错 | 篡改单个受管文件中的版本号 | 执行 `version check` | 阻断执行并精确指出异常文件路径、期望版本与实际版本 | `frontend-unit` (`frontend/tests/version.test.js`) |
| `TC-VER-04` | 中英文 i18n 键集合一致性 | `frontend/src/i18n/zh.json` 与 `en.json` | 递归对比中英文国际化字典键集 | 两份词典所有键严格一致，无缺失或冗余键 | `frontend-unit` (`frontend/tests/version.test.js`) |
| `TC-REL-01` | 敏感与业务数据防泄漏扫描 | 构造含 `.env`、`.db`、`.mmlproj`、`node_modules`、`.venv`、`data/*` 与白名单 `.env.example`、`data/.gitkeep` 的目录 | 调用 `scanSensitiveTree` 扫描 | 拦截全部敏感/业务文件与目录，放行 `.env.example` 与 `data/.gitkeep` | `frontend-unit` (`frontend/tests/clean.test.js`) |
| `TC-REL-02` | `clean --all` 仅清理当前版本受管产物 | 临时根存在当前版本与历史版本 `release/`、用户数据及符号/联接目录 | 执行 `clean --all` | 仅移除当前 `VERSION` 对应的校验通过目录，保留历史版本、用户数据及异常链接 | `frontend-unit` (`frontend/tests/clean.test.js`) |
| `TC-REL-03` | `release --all` 矩阵组装与 LF 校验和 | 分别传入缺失平台产物和完整双平台 + Standalone 产物的矩阵目录 | 执行 `release --all <matrix>` | 缺失产物明确失败；完整矩阵生成仅含 LF 换行的 `SHA256SUMS` 且摘要全部校验通过 | `frontend-unit` (`frontend/tests/clean.test.js`) |

### 3.2 MML 解析、格式化与多值类型 (`TC-PAR`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-PAR-01` | `ADD`/`SET` 与含空格命令名解析 | 包含 `ADD`/`SET`、含空格命令名、引号内逗号与分号的 MML 文本 | 调用 `parse_mml_text` | 完整提取命令表名与参数键值对，引号内分隔符不被错误切分 | `backend-pytest` (`test_mml_parser.py`) |
| `TC-PAR-02` | JSON 标量推断与前导零保留 | 含整数、浮点、布尔、带引号数字及裸字符串的 MML 文本 | 解析并校验字段类型 | 标量按类型解析，传统裸字符串与带引号前导零值按字符串保留 | `backend-pytest` (`test_mml_parser.py`) |
| `TC-PAR-03` | 非法与未终结语句过滤 | 含注释、非 `ADD`/`SET` 语句、缺失分号结尾的片段 | 调用解析器 | 忽略非目标或未终结语句且不抛出异常 | `backend-pytest` (`test_mml_parser.py`) |
| `TC-PAR-04` | 引号外 `&` 多值数组拆分与格式化 | 包含 `IPADDR="a"&"b"` 及引号内 `&` 的命令 | 解析后再调用 `format_mml_command` 往返 | 仅引号外 `&` 拆分为数组，引号内 `&` 保持字面值；格式化输出符合 JSON 标量规则 | `backend-pytest` (`test_mml_parser.py`, `test_mml_format.py`) |
| `TC-PAR-05` | 前端 MML 多值解析、GBK 编码与非法数组拦截 | 含多值数组、转义引号、GBK 编码文件、方括号非法数组输入 | 运行前端 MML 值工具与离线引擎单测 | 正确解析并格式化数组与标量，拦截缺失元素、非法引号与方括号数组 | `frontend-unit` (`mmlValue.test.js`, `offline.test.js`) |

### 3.3 配置集管理、CRUD、表结构与持久化缓存 (`TC-CFG`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-CFG-01` | 服务健康检查与 OpenAPI 版本暴露 | FastAPI 应用已启动 | 请求 `GET /api/health` 与 `GET /openapi.json` | 返回 200，`status="ok"`，且接口及 OpenAPI 版本号均等于 `__version__` | `backend-pytest` (`test_api.py::test_health_and_openapi_are_available`) |
| `TC-CFG-02` | 静态 JS MIME 类型与 SPA 路由隔离 | `STATIC_DIR` 下存在 `app.js` | 请求 `GET /static/app.js` | 返回 200 且 `Content-Type` 在 Linux 与 Windows 上均以 `text/javascript` 开头，不被 SPA 回退拦截 | `backend-pytest` (`test_api.py::test_static_assets_are_not_intercepted_by_spa_fallback`) |
| `TC-CFG-03` | 多格式导入与非法类型拦截 | 上传空文件、`.pdf`、`.TXT`、`.mml`、`.csv`、多 Sheet `.xlsx` | 调用 `POST /api/import-mml` 并查询 `/api/configs` | 空文件与 `.pdf` 返回 400；`.TXT`/`.mml`/`.csv`/`.xlsx` 成功导入，Excel 保留原生类型，CSV 保留 `"001"` 前导零字符串 | `backend-pytest` (`test_api.py`, `test_tabular_excel.py`) |
| `TC-CFG-04` | 批量导入与批量删除原子回滚 | 批量上传含非法文件；批量删除含不存在 ID | 调用 `/api/import-batch` 与 `/api/configs/batch-delete` | 任一项失败整体回滚，不产生半成品快照或部分删除，重启/清缓存后数据一致 | `backend-pytest` (`test_dual_mode.py`) |
| `TC-CFG-05` | 配置集生命周期管理与隔离 | 导入多个配置集及手动创建空配置集 | 执行列表查询、切换激活、重命名、校验空名称/不存在 ID、级联删除（含 POST 删除兜底） | 配置集数据完全隔离；重命名/空名/404 校验准确；删除后级联清理并回退活动快照 | `backend-pytest` (`test_api.py`, `test_memory_service.py`, `test_persistent_cache.py`) |
| `TC-CFG-06` | 多列筛选、排序、分页与异常筛选拦截 | 含多行多列的活动配置集 | 调用 `GET /api/configs` 传多列 `filters` 及非法 JSON `filters` | 精确返回符合所有筛选条件的结果，非法 `filters` 返回 400 | `backend-pytest` (`test_api.py`, `test_memory_service.py`) |
| `TC-CFG-07` | 表创建、类型推断、属性修改与不兼容保护 | 在活动快照中新建表、修改列定义与列类型 | 调用表管理接口并校验映射后行数据 | 合法修改保留映射数据并规范化类型；不兼容类型修改被拒绝且原定义保持不变 | `backend-pytest` (`test_api.py`, `test_memory_service.py`) |
| `TC-CFG-08` | 多值数组端到端读写与导出 | 导入含多 IP 的 `ADD SGSNHOST` 命令 | 查询类型推断、按单元素筛选、倒序编辑并导出 MML | `IPADDR` 推断为 `array`，支持元素筛选、编辑与 `&` 格式完整回写 | `backend-pytest` (`test_api.py::test_sgsnhost_addresses_survive_import_edit_and_export`) |
| `TC-CFG-09` | SQLite 持久化、流式分块导入与有界 LRU 缓存 | 大块流式导入 + 写操作 + 缓存容量边界压测 | 校验缓存命中、写入自动刷新、超限淘汰与重启重载 | 写入同步刷新缓存，LRU 严守条目/总量/单值上限，重启后数据完整恢复 | `backend-pytest` (`test_persistent_cache.py`) |
| `TC-CFG-10` | 外部 YAML 配置与默认数据库路径隔离 | 默认包内配置与外部自定义 YAML 路径 | 加载配置并检查数据库解析路径 | 默认库位于源码目录之外，外部配置中的相对路径相对该 YAML 解析 | `backend-pytest` (`test_config.py`) |

### 3.4 配置导出与对比 (`TC-EXP`, `TC-CMP`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-EXP-01` | 选中行、单表与全量多格式导出 | 活动快照含多表多行数据 | 导出为 MML、CSV、CSV ZIP、XLSX | 生成有效内容，数组列与数值/字符串类型在表格往返后保真 | `backend-pytest` (`test_api.py`, `test_memory_service.py`, `test_tabular_excel.py`) |
| `TC-EXP-02` | 非活动快照无切换直接导出 | 存在两个配置集，当前激活快照 B | 传参指定导出快照 A | 正确导出快照 A 内容，且当前活动快照仍保持为 B | `backend-pytest` (`test_api.py::test_export_endpoint_can_download_non_active_snapshot_without_switching`) |
| `TC-EXP-03` | 空选择与未知格式导出拦截 | 传入空行 ID 列表或未知 `format` | 调用导出接口 | 拒绝请求并返回明确错误信息 | `backend-pytest` (`test_api.py`, `test_memory_service.py`) |
| `TC-CMP-01` | 基线与目标 MML 文件级对比 | 传入基线与目标 MML 文件（含新增/删除/修改/未变更） | 调用 `POST /api/compare-mml` 与对比服务 | 准确统计摘要计数与逐表逐字段差异 | `backend-pytest` (`test_api.py`, `test_compare.py`) |
| `TC-CMP-02` | 已持久化配置快照对比 | 仓库中已有基线快照与目标快照 | 调用 `POST /api/compare-configurations` | 返回与文件级对比一致的 `summary` 与差异明细 | `backend-pytest` (`test_api.py::test_compare_persisted_configurations_endpoint`) |

### 3.5 网元模型管理与业务分析 (`TC-MOD`, `TC-ANA`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-MOD-01` | Excel / JSON 模型导入规范化 | 准备等价的 Excel（含纵向与旧版横向 `model_info`）与 JSON 模型 | 分别导入并比对规范化模型结构 | 生成一致的规范模型定义，仓库内置样例模型校验通过 | `backend-pytest` (`test_model_management.py`) |
| `TC-MOD-02` | 模型结构化错误与行号定位 | 缺 Sheet、非法布尔值、重复主键、非法跨表引用 | 导入并校验错误响应 | 返回结构化错误列表，跨表引用错误精确标注来源行号 | `backend-pytest` (`test_model_management.py`) |
| `TC-MOD-03` | 单活动版本互斥与激活态删除保护 | 同类型存在多个模型版本 | 激活新版本；尝试删除激活态模型 | 激活新版本自动停用旧版本；激活态模型禁止删除 | `backend-pytest` (`test_model_management.py`) |
| `TC-MOD-04` | 旧模型状态迁移兼容 | 含旧 `published` 状态的数据库记录 | 启动加载并执行迁移 | 自动将 `published` 映射为 `active`，无数据丢失 | `backend-pytest` (`test_model_management.py`) |
| `TC-MOD-05` | 模型模板下载与编辑再导入 | 调用模板下载接口获取 Excel/JSON 模板 | 编辑模板后重新导入 | 模板格式完整、编辑后可直接通过校验并导入 | `backend-pytest` (`test_model_management.py`) |
| `TC-MOD-06` | 前端离线模型管理一致性 | 前端离线引擎导入模板、切换版本、触发保护 | 运行前端离线模型测试 | 与后端保持相同的模板、互斥、校验与保护行为 | `frontend-unit` (`offline.test.js`) |
| `TC-ANA-01` | Configuration IR 构建与厂商动词扩展 | 模型定义自定义动词、枚举、引用、引用列表、多对多关联实体 | 构建 IR 并检查实体与关系图 | 兼容传统语法并识别模型动词，保留关联实体属性 | `backend-pytest` (`test_configuration_ir.py`) |
| `TC-ANA-02` | 循环引用与缺失目标安全降级 | 含循环引用、未知输入、缺失目标引用的配置 | 构建 IR | 遍历有界不死循环，缺失目标返回告警不崩溃 | `backend-pytest` (`test_configuration_ir.py`) |
| `TC-ANA-03` | 业务规则匹配与逻辑组求值 | 含组内 `AND`、组间 `OR`、各类属性与数值操作符及可选字段规则 | 执行业务分析引擎 | 规则匹配与数值比较结果精确，正确输出可选字段完整度 | `backend-pytest` (`test_business_analysis.py`) |
| `TC-ANA-04` | 业务分析 API 门禁与已有快照复用 | 无激活模型 / 有激活模型 + 已有配置快照 | 调用业务分析 API | 无激活模型拒绝并返回提示；有激活模型支持复用已有快照返回 IR 与命中结果 | `backend-pytest` (`test_business_analysis.py`) |

### 3.6 双端工程目录、便携包与独立 CLI (`TC-PRJ`, `TC-CLI`)

| 用例编号 | 测试项 | 前置条件 / 输入 | 校验逻辑 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-PRJ-01` | 前端 v1 迁移、v2 完整性与原子目录写入 | `shared/projects/v1.mmlproj` 与模拟目录句柄 | 执行升级、篡改、并发冲突、写失败注入 | v1 无损升级 v2；写目录先写数据再发布入口，写失败保留原基线与备份 | `frontend-unit` (`projects.test.js`) |
| `TC-PRJ-02` | Python ↔ Frontend 工程跨端往返互读 | `shared/projects/v1.mmlproj` 经两端交替升级与编辑 | 检查稳定主键、列、类型、前导零、中文、空表、活动快照、模型与 `nextId` | 两端往返读写完全一致，无字段或精度丢失 | `backend-pytest` (`test_projects.py::test_cross_runtime`) |
| `TC-PRJ-03` | 工程目录复用、隔离、过期会话冲突与恢复 | 移动目录、重复打开、携带旧 `X-MML-Session` 请求、模拟旧表备份 | 调用工程 API 与持久化层 | 过期会话返回 `409`，工作库隔离、旧表自动备份、重启后恢复正确 | `backend-pytest` (`test_projects.py`) |
| `TC-PRJ-04` | 恶意路径与损坏工程输入防护 | 单拷入口文件、缺失引用、路径穿越、损坏 JSON/压缩包 | 调用导入/打开工程接口 | 拦截全部非法输入并保持原会话状态不被破坏 | `backend-pytest` (`test_projects.py::test_corrupt_inputs_preserve_session`) |
| `TC-CLI-01` | CLI MML → JSON → MML 往返转换 | `backend/tests/fixtures/test_sample.mml` | 依次运行 `python -m app.cli.to_json` 与 `to_mml` | 还原后的 MML 与原始样例表数及各表记录数完全一致 | `backend-pytest` (`test_dual_mode.py::test_cli_json_roundtrip`) |
| `TC-CLI-02` | CLI 在 Windows `cp1252` 控制台下的 UTF-8 兼容 | 设置 `PYTHONIOENCODING=cp1252` 运行 CLI | 执行 `to_json` / `to_mml` 输出中文状态日志 | `configure_stdio` 自动切换 UTF-8 输出，不抛出 `UnicodeEncodeError` | `backend-pytest` (`test_dual_mode.py::test_cli_json_roundtrip`) |
| `TC-CLI-03` | 含空格表名 SQL 标识符引用与入库 | 包含空格命令名的 MML 输入 | 执行 SQL 转换与内存加载 | 动态表名正确加引号转义，SQL 脚本与内存库均可正常执行 | `backend-pytest` (`test_sql_identifiers.py`) |

### 3.7 前后端跨语言契约 (`TC-CTR`)

| 用例编号 | 契约套件 | 校验内容 | 自动化映射 |
| :--- | :--- | :--- | :--- |
| `TC-CTR-01` | `parser` | Python 与 JS 对同一份样例及边界 MML 解析结果完全一致 | `cross-contract` (`backend/tests/contract.py`) |
| `TC-CTR-02` | `types` | 标量、数组与前导零类型推断在两端保持一致 | `cross-contract` |
| `TC-CTR-03` | `filtered` | 多条件筛选与排序结果完全一致 | `cross-contract` |
| `TC-CTR-04` | `comparison` | 基线与目标配置差异摘要和行级变更一致 | `cross-contract` |
| `TC-CTR-05` | `roundtrip` | 两端导出的 MML 再解析往返一致 | `cross-contract` |
| `TC-CTR-06` | `validation` | 模型导入校验错误码与定位一致 | `cross-contract` |
| `TC-CTR-07` | `ir` | Configuration IR 实体、属性与关系图一致 | `cross-contract` |
| `TC-CTR-08` | `businesses` | 业务规则匹配、完整度与告警一致 | `cross-contract` |
| `TC-CTR-09` | `template` | 模型模板生成结构一致 | `cross-contract` |
| `TC-CTR-10` | `xlsx` | 两端生成与交叉读取 XLSX 表格完全一致 | `cross-contract` |
| `TC-CTR-11` | `csv` | `BOARD.csv` 及 CSV 导入导出两端一致 | `cross-contract` |

### 3.8 真实浏览器端到端验收与代码规范 (`TC-E2E`, `TC-FMT`)

| 用例编号 | 测试项 | 运行模式与环境 | 验证流程 | 预期结果 | 自动化映射 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `TC-E2E-01` | Server 模式端到端页面回归 | 构建 Server 静态资源 + 临时 Uvicorn + 隔离 SQLite + 无头 Chromium | 真实页面上传、编辑、配置隔离、对比、导出、模型激活与业务分析 | 页面无 console/page error，全部交互与 FastAPI/SQLite 持久化通过 | `server-e2e` (`backend/tests/server_browser.py`) |
| `TC-E2E-02` | Standalone (`file`) 断网离线 E2E | 构建单文件 HTML + `file://` 打开 + 禁用网络 + 无头 Chromium | 校验单文件结构、零外部请求、双上传入口、批量失败、编辑、对比、导出、目录授权/拒绝回退、运行时切换及保存/重开恢复 | 零外部请求、零页面报错，保存并重载后快照、稳定 ID 与模型完整一致 | `standalone-file-e2e` (`frontend/tests/browser.mjs`) |
| `TC-E2E-03` | Standalone (`indexeddb`) 断网离线 E2E | 构建 IndexedDB 单文件 HTML + `file://` 打开 + 禁用网络 + 无头 Chromium | 覆盖全业务链路并额外验证旧版 IndexedDB 工作副本迁移、自动恢复、多标签页冲突与存储不可用降级 | 零外部请求、零页面报错，迁移/冲突/降级提示及恢复行为均符合预期 | `standalone-indexeddb-e2e` (`frontend/tests/browser.mjs`) |
| `TC-FMT-01` | 代码格式与 Vue SFC 区块顺序 | 前端 Prettier + `check-vue-block-order.mjs` + 后端 Black | 运行 `format:check:vue` 与 `black --check` | 全部前端 Vue/JS/CSS 与后端 Python 代码零格式告警 | `format` (`--with-format`) |

### 3.9 人工实机验收补充清单 (`TC-MAN`)

以下场景涉及宿主操作系统或在线托管环境，建议在正式版同步 `main` 前人工复核：

| 用例编号 | 验收项 | 操作步骤 | 预期结果 |
| :--- | :--- | :--- | :--- |
| `TC-MAN-01` | 浏览器原生目录选择器写入 | 在 Chrome / Edge 中双击离线 HTML，使用原生 File System Access API 保存工程至空目录，修改后二次保存，并在另一窗口打开 | 目录结构完整、二次保存正常、另一窗口可无损读取 |
| `TC-MAN-02` | 独立安装包首启与端口冲突提示 | 解压 `windows-x64.zip` / `linux-x64.tar.gz` 到含中文和空格路径，先占用 5000 端口运行再释放端口重启（亦可由 `scripts/check_install.py` 自动复核） | 自动生成用户目录配置与 SQLite，端口占用有清晰提示，释放后 http://127.0.0.1:5000 正常访问 |
| `TC-MAN-03` | 跨平台产物 SHA256 校验 | 在目标平台执行 `sha256sum -c SHA256SUMS`（Linux）或 `Get-FileHash`（Windows） | 全部交付包摘要与 `SHA256SUMS` 完全一致 |
| `TC-MAN-04` | GitHub Pages 正式版页面核验 | 正式版发布后访问 `https://wzklhk.github.io/mml-manager/` | 页面加载正常、版本号与正式版一致、无 404/控制台报错 |
