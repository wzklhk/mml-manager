# 迁移与验收记录

原代码和远端 main 的基准为 87e299ca461013f4736c82cf89aa91c5d44d65e9。原标签 0.1.4 后增加了启动参数、图标、环境初始化及 Pages 等变动，两端版本仍为 0.1.4。旧工作流仅匹配 main 推送、PR 或手动事件。既有正式 Release 仍为 0.1.4。旧版 [EOL 操作说明](LEGACY.md)。归档 HTML SHA256 为 `edc1e4b348186b51162120bf87fbbd96f2b6b6d390329a75948877ac49754363`。旧标签推送返回 403，远端归档待完成。

| 功能                         | 原入口                            | 新版入口                 | 基线验证                                                      |
| ---------------------------- | --------------------------------- | ------------------------ | ------------------------------------------------------------- |
| 解析、类型、导入导出         | mml_parser、local/domain、tabular | packages/core            | contract parser/types/roundtrip/csv/xlsx                      |
| 配置集、列、查询、编辑、删除 | FastAPI、local/session            | 工作区 Worker            | offline CRUD、edit.json                                       |
| 差异比较                     | services/mml、compare             | core/domain/compare      | comparison、浏览器                                            |
| 模型、模板、规则、IR         | 模型 API、local/models            | core/models、domain      | template/validation/ir/businesses                             |
| 工作区                       | 离线 file、indexeddb              | 内存、工程文件与可选恢复 | 两种 file:// 断网回归                                         |
| 命令行                       | app.cli                           | apps/cli                 | 25 行 6 表 MML/JSON 双向、Excel 双向、SQL、SQLite 和 CSV 输出 |
| 服务器数据                   | SQLite snapshots                  | migrate-sqlite           | 旧结构合成库                                                  |
| Web 分发                     | FastAPI 静态资源或离线 HTML       | OneDir、OneFile          | 服务器浏览器及离线浏览器                                      |

在旧标签上按其 docs/TESTING.md 操作，后端 95 项、前端 10 项、11 组跨端比对和三种浏览器场景通过。使用 tests/fixtures 和 examples 合成样本，旧 backend/tests/contract.py 在比较前将 request 和 expected 序列化为 tests/golden/input.json 和 expected.json。二者包含 Python 生成的 Excel 模板、工作簿等输入与两端逐项相等的静态结果。编辑 BOARD 首条 TYPE 为 Edited 后两端读回相同，存为 edit.json。sample.json 和 sample.sql 为旧 CLI 生成，比较时忽略生成时间。扩展探测发现旧 SQL 反转 import 错误及 CSV 反转误写 utf-8 命令名，这两项不作为期望行为。

## 迁移步骤

1. 旧离线文件用户请在原浏览器、原地址打开旧版，导出完整工程。备份后用新版「打开工作区」，核对配置集、当前选择、表、模型状态，再另存为新文件。旧 IndexedDB 不会被自动读取。
2. 旧服务用户先停止写入，保留原库及同名 WAL 文件的完整备份，勿复制活跃事务中的数据库。存在未处理 journal 时先用原工具完成恢复。将一致的副本放在受保护目录。
3. 新版根目录安装依赖后运行 `node apps/cli/index.ts migrate-sqlite backup.db -o restored.mmlproj`。只对临时副本开启只读 SQLite，检查外键、快照关联、列名与类型、每表行数、活动集和模型注册表。缺少历史列类型时由非空值推断。现有输出文件不会被覆盖。
4. 比对终端逐集输出的名称、表数、行数和模型总数，在新版打开工程核对关键值和关系。任何不一致先保留源库和错误信息。仅支持含 \_mml_snapshots、\_mml_snapshot_tables、\_mml_snapshot_rows 和 \_mml_state 的旧快照库，model_definition 可选。普通导出库不包含上述工程信息。

## 新版验证与行为差异

上表各行已完成本地合成数据验证。contract.test.js 对 11 组静态业务结果、旧编辑记录和新 Excel 回读做结构化断言。忽略时间戳、随机标识、压缩字节和外观样式等非业务差异。SQLite 还使用旧程序生成的 6 表 25 行样本做了迁移检查。

- 原低层解析对无关文本宽松，保留该基准供对照。实际文件导入遇到不支持的指令、重复字段和截断命令会拒绝整批，避免无提示丢行。厂商分析未知指令会产生警告。
- 唯一字段和字段比较延续旧语义。没有唯一字段时按完整行比较，重复的相同行逐个计数，修复旧索引覆盖。
- JSON 保留指令类型。普通表格及 SQL 可指定 SET 或 ADD。修复旧 SQL 导入错误和 CSV 默认命令问题。ExcelJS 读取旧模板时跳过无法解析的批注关系，模型数据照常校验。详见[文件格式](FILE_FORMAT.md)及[命令对照](CLI.md)。
- HTTP API、服务端持久化和远程部署入口已退出。工作区默认不自动持久化。授权写回失败或只触发下载时保留未保存提示。

## 历史发布待办

本地注释标签 `legacy-python-v0.1.4` 应解引用到本文开头的完整基线。取得权限后先核对远端同名引用，冲突时不得覆盖。仅推送该标签，以同名创建非 Latest 的历史 Release，使用 LEGACY.md 和核对过哈希的旧单文件 HTML。此步骤与新版自动工作流分离。
