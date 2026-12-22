# MML Manager 运行架构

项目采用模块化单体。两种模式共享工作台、Hash 路由、五个业务页面、组件、主题和中英文资源。部署边界由构建决定。

```text
Vue → services/index.js → repositories/interfaces.js + factory.js
                         ├─ api.js   → Axios → FastAPI → 进程内缓存 / SQLite
                         └─ local.js → 内联 Worker → session.js → 内存 / IndexedDB
                                               └→ domain + 文件编解码
```

## 如何选择实现

`run.ps1` 和 `run.sh` 共同调用 `scripts/run.mjs`。启动器和 Vite 通过 `frontend/mode.mjs` 读取根目录配置。构建时 `#mml-adapter` 只解析到一个仓储。`envPrefix: []` 禁止按前缀批量暴露变量，白名单只定义模式、存储策略和服务器公开 API 基址。离线构建忽略 API 基址。能力声明在 `src/config/capabilities.js`，工作区入口及外链由布局控制。

服务器构建保留懒加载、带哈希的资源和 FastAPI 的 `/static/` 挂载。离线构建使用 `frontend/single-file.js` 合并动态导入，内联 IIFE、CSS 和 Worker，检查 Rollup 文件列表、模块依赖、外部资源引用及写出的 HTML。页面的连接策略为 `connect-src 'none'`，Worker 从内嵌代码创建。手动选择的文件和运行数据不会被写回 HTML。

## 数据访问盘点

| 原调用位置 | 现在的入口 |
| --- | --- |
| `MmlQueryView` | configurationService 管理配置集、表结构、行、筛选、分页及选中行、单表、整集导出 |
| `ConfigurationManagementView` | configurationService 执行配置集操作、多文件导入、按 ID 导出 |
| `VueHeader` | 自定义上传方法调用 importFile，保留上传进度和消息 |
| `ConfigCompareView` | configurationService 列出配置，comparisonService 比较 |
| `ModelManagementView` | modelService 提供模板、模型导入、详情、验证、激活与删除 |
| `BusinessAnalysisView` | modelService、configurationService 和 analysisService 提供模型、配置来源和结果 |

所有业务方法返回 Promise。仓储工厂检查操作名，HTTP 层独占 FormData、响应头和错误体解析。下载统一经 `services/download.js` 使用短期 Blob URL。共享契约见 [API_CONTRACT](API_CONTRACT.md)。

## 写入与隔离

工程路径与状态见 [PROJECTS](PROJECTS.md)。Server 单进程共享一个活动工程，HTTP 请求在切换锁内执行，UI 通过 X-MML-Session 阻止旧标签页把请求写入新工程。切换先准备新库，校验完成再原子替换注册表、切换数据库路径、清空 LRU 并重建 KeepAlive。此设计会在大导入和导出时阻塞同进程其他 API 请求，适用于本机单用户。目录锁限制同数据目录的服务写入者。

SQLite 在业务写事务中用触发器标记工作副本已修改。导入复用快照行表，按 500 行批量写入，导出在同一只读快照内迭代游标，按表写 NDJSON，包先生成在临时目录再通过 FileResponse 传输。普通查询继续用联合索引、LIMIT 和 OFFSET。JSON 字段排序和任意子串筛选仍可能扫描当前表。

Standalone 的 Worker 串行校验候选对象，按表读取文件、逐行解析，并在切换后丢弃旧业务对象。IndexedDB 存储页面当前指针、版本及按工程 ID 隔离的对象，兼容旧记录并在同一事务中更新指针和数据。只读目录也可打开，保存时重新请求写权限。下载的 ZIP 不携带浏览器状态。

FastAPI lifespan 初始化配置表并按版本迁移，持久层和有界 LRU 缓存沿用 Python 实现。多选文件在一个 SQLite 连接中写入，全部完成才提交并清缓存。批量删除遇到不存在的 ID 时回滚。CLI 继续直接使用 Python 转换器。

浏览器适配器把操作交给一个专用 Worker。Worker 按消息到达顺序串行执行，查询直接读当前版本，写操作在副本上执行。IndexedDB 在同一读写事务中比较版本并更新记录，收到 `complete` 才发布结果。其他标签页已写入时拒绝覆盖，用户可导出当前版本再刷新。工作区切换会重建 KeepAlive 缓存，避免旧数据留在页面。

## 业务域与一致性

`frontend/src/local/domain` 包含 MML 扫描、类型推断、查询、差异计算、模型校验、标准化与规则求值。`tabular.js` 处理 CSV、ZIP、XLSX，`models.js` 负责工作簿映射及模型生命周期。模型流程沿用 [模型驱动分析](model-driven-analysis.md)。标准化后按属性建立关系，业务规则只读 IR。工作区保存关系定义与原始配置，分析时重新构建实体和关系。

Python 为行为基准，`shared/contracts/model.json` 来自 Python 静态定义，覆盖字段、默认值、模板、批注和受控词表。它不包含用户记录。数据结构见 [模型 Schema](schemas/network-element-model.schema.json) 和 [IR Schema](schemas/configuration-ir.schema.json)。双端一致性通过共用样本和直接结果比较验证，详见 [测试](TESTING.md)。
