# 前端业务接口与文件契约

页面从 `frontend/src/services/index.js` 导入业务对象。仓储方法使用单一参数，均返回 Promise。HTTP 适配器拆除 Axios 响应外层并处理下载头和 JSON 错误体，离线适配器使用相同的业务字段。失败抛出 Error，`message` 可用于提示，模型校验还提供 `errors`，每项为 `{sheet,row,column,message}`。页面不解析 HTTP 状态或 Worker 消息。

## 配置

下表中的路径均相对 `/api`。既有 `/health`、`/cache/stats`、`/export-mml`、`/compare-mml`、`/business-models` 和发布别名等接口继续由服务器提供。完整请求格式可在服务器 `/openapi.json` 查看。

| 服务方法 | HTTP 映射 | 输入与结果 |
| --- | --- | --- |
| listSnapshots | GET /snapshots | 返回 snapshots 和 active_id，无活动配置时为 null |
| createSnapshot、activateSnapshot | POST /snapshots、POST /snapshots/{id}/activate | 名称或 ID，返回 snapshot |
| renameSnapshot、deleteSnapshot | PUT /snapshots/{id}、POST /snapshots/{id}/delete | 修改名称或删除。删除结果含 deleted 和 active_id |
| importFile、importFiles | POST /import-mml、POST /import-batch | 单文件字段 file，多文件重复字段 files。单项含 snapshot、tables、total_count 和 message。批量结果按文件顺序排列 |
| listTables | GET /tables | tables 各含 table_name、columns、column_types、count、created_at |
| createTable、updateTable、deleteTable | POST /tables、PUT /tables、POST /tables/delete | 字段名列表与类型映射。修改时 original_table_name 指向原表，column_mapping 从新字段映射到旧字段 |
| queryConfigs、getConfig | GET /configs、GET /configs/{id} | table_name 指定命令表，单行含 id、cmd_type、config_data 及时间 |
| addConfig、updateConfig、deleteConfig | POST /configs、PUT 或 DELETE /configs/{id} | 使用 table_name、config_data，更新为整行替换 |
| batchDelete | POST /configs/batch-delete | table_name 和 ids。返回 deleted。任一 ID 不存在则整批回滚 |
| exportFile | POST /export | format 为 mml、csv 或 xlsx，可指定 snapshot_id、table_name 和 ids。选中行必须指定表名。仓储返回 blob、filename 和 count，服务触发下载并返回数量 |
| comparisonService.compare | POST /compare-configurations | baseline_id 和 target_id 必须不同。返回 summary 和 tables |

查询 filters 为字段到子串的对象，多个条件取交集，HTTP 适配器负责 JSON 序列化。page 从 1 开始，page_size 默认 20，离线上限 500。sort_by 默认按 ID、INDEX、SEQ、SEQUENCE、NAME、MOID、DN、OBJECTID 顺序选择第一个存在的字段。sort_order 为 asc 或 desc。返回 configs、total、page、page_size 和 total_pages。

对比优先选择两侧共有、各自唯一且非空的候选字段，其次尝试以 `_ID` 结尾的字段。都不满足时按完整记录的规范 JSON 比较，重复相同行合并并给出警告。总计含 added、removed、modified、unchanged。表级结果含 key_fields 和 diffs，修改项的 changes 列出 field、before、after。

## 模型和分析

`modelService` 通过 `/models` 列表、`/models/{id}` 详情与删除、`/models/import` 导入、`/models/template` 下载模板、`/models/{id}/validate` 校验和 `/models/{id}/status` 激活或停用。相同 model_id 和 model_version 唯一，新导入记录为 INACTIVE。激活会停用同一 model_id 的其他版本。删除前需先停用。

`analysisService.analyze` 对应 `POST /api/business-analysis`。提供 model_id 和 config_type=mml，并给出 config_source 或 snapshot_id。使用快照不会切换活动配置。返回 model、entities、relations、businesses、warnings。每组规则要求所有必选条件成立，优先取满足条件且加权完整度最高的组。详见 [模型说明](model-driven-analysis.md)。

## 工作区 v1

旧版文件仍可打开。另存会使用 v2，不修改源文件。

最小空文件如下。文件名以 `.mmlproj` 结尾，内容为 UTF-8 JSON。

```json
{"format":"mml-manager","version":1,"active_id":null,"nextId":1,"snapshots":[],"models":[]}
```

- 每项快照含 id、name、network_element、loaded_at 和以命令表名为键的 tables。每个表保存 table_name、columns、column_types、rows。每行保存正整数 id、cmd_type 和 values。nextId 大于工作区内所有行 ID。
- 标量可为字符串、数字、布尔值或 null。数组至少包含两个标量。字段类型为 string、integer、decimal、boolean、array。模型记录保存版本、状态、时间及完整 model，包括关系定义、命令映射、枚举和业务规则。
- 打开时检查版本、主键、活动引用、列、值和模型一致性。失败保留旧工作区。工作区不携带系统文件句柄、语言、主题、查询筛选条件、分析结果或服务器设置。

## 工程 v2

[入口、目录索引及行 Schema](schemas/project.schema.json) 中 `$defs.catalog` 和 `$defs.row` 分别描述索引及单行。模型文件是带完整 [model](schemas/network-element-model.schema.json) 的 v1 注册记录。参考[可打开的目录](../shared/projects/Demo)与[保存协议](PROJECTS.md)。大小和 SHA-256 按原始字节计算，勿自动转换换行。JSON 数字必须有限、绝对值不超过 9007199254740991，双精度最短十进制往返须等值。精密数值和长号码应使用字符串。

| 工程 API | 输入与结果 |
| --- | --- |
| GET /api/projects | 返回 projectId、name、session、revision（版本与目录摘要）、local（工作副本有改动）、recent |
| POST /api/projects/new、save-as | JSON `{"name":"Demo"}`，生成独立 UUID |
| POST /api/projects/import | multipart 字段 file，按内容识别 v1 或 ZIP。冲突时先确认，再加 `?reload=true` |
| POST /api/projects/open、activate | JSON `{"projectId":"UUID"}`，分别读取受限目录、切回本机副本。open 可显式传 reload 布尔值 |
| POST /api/projects/save、close | JSON `{}`，写入目录或关闭后进入空白工作副本。保留原库 |
| POST /api/projects/export | 下载当前副本的 .mmlpack，不清除待保存状态 |

更改成功返回新状态。UI 在后续 API 请求发送 `X-MML-Session`，错代请求返回 409。文件与结构错误返回 400，冲突返回 409。会话标识用于防止过期请求，服务本身没有鉴权。客户端目录通过包传输，服务器接口不接受任意文件路径。
