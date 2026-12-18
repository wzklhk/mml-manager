# 迁移与验收记录

原代码和远端 main 的基准为 87e299ca461013f4736c82cf89aa91c5d44d65e9。原标签 0.1.4 后增加了启动参数、图标、环境初始化及 Pages 等变动，两端版本仍为 0.1.4。旧工作流仅匹配 main 推送、PR 或手动事件。既有正式 Release 仍为 0.1.4。旧版 [EOL 操作说明](LEGACY.md)。归档 HTML SHA256 为 `edc1e4b348186b51162120bf87fbbd96f2b6b6d390329a75948877ac49754363`。旧标签推送返回 403，远端归档待完成。

|功能|原入口|新版入口|基线验证|
|---|---|---|---|
|解析、类型、导入导出|mml_parser、local/domain、tabular|packages/core|contract parser/types/roundtrip/csv/xlsx|
|配置集、列、查询、编辑、删除|FastAPI、local/session|工作区 Worker|offline CRUD、edit.json|
|差异比较|services/mml、compare|core/domain/compare|comparison、浏览器|
|模型、模板、规则、IR|模型 API、local/models|core/models、domain|template/validation/ir/businesses|
|工作区|离线 file、indexeddb|内存、工程文件与可选恢复|两种 file:// 断网回归|
|命令行|app.cli|apps/cli|25 行 6 表 MML/JSON 双向、Excel 双向、SQL、SQLite 和 CSV 输出|
|服务器数据|SQLite snapshots|migrate-sqlite|旧结构合成库|
|Web 分发|FastAPI 静态资源或离线 HTML|OneDir、OneFile|服务器浏览器及离线浏览器|

在旧标签上按其 docs/TESTING.md 操作，后端 95 项、前端 10 项、11 组跨端比对和三种浏览器场景通过。使用 tests/fixtures 和 examples 合成样本，旧 backend/tests/contract.py 在比较前将 request 和 expected 序列化为 tests/golden/input.json 和 expected.json。二者包含 Python 生成的 Excel 模板、工作簿等输入与两端逐项相等的静态结果。编辑 BOARD 首条 TYPE 为 Edited 后两端读回相同，存为 edit.json。sample.json 和 sample.sql 为旧 CLI 生成，比较时忽略生成时间。扩展探测发现旧 SQL 反转 import 错误及 CSV 反转误写 utf-8 命令名，这两项不作为期望行为。
