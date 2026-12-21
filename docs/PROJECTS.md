# 工程与工作副本

工作副本是当前编辑对象。Server 每个工程一个 SQLite，Standalone 在 Worker 内编辑，选择 IndexedDB 时按页面和工程保存恢复副本。刷新后本机副本可能比磁盘存档新。配置快照属于工程内容，保存工程不会新增配置快照。

打开先解析入口、校验目录和引用，在候选库或候选对象中导入，成功才切换。相同工程的基线由 projectId、revision 和 catalogSha256 标识。遇到分歧，先从最近工程保留或另存本机副本，再打开外部版本。另存生成新工程 ID。保存写新的不可变 revision，最后切换入口。导出包是可移植副本，下载提示仅表示请求已发起。

v2 入口为 UTF-8 JSON。catalog 指向 revisions/<revision>/catalog.json。目录索引沿用 v1 的 active_id、nextId、snapshots 和 models。快照的 tables 按表名索引，表保留 table_name、columns、column_types，用 table_id、count 和引用代替 rows。模型索引包含 id、status、fileId 和引用。引用由 path、size（字节）、sha256（小写十六进制）组成。表文件为 tables/<table_id>.ndjson，每行一个 v1 行对象。models/<fileId>.json 保存完整 v1 模型记录。所有路径从工程根开始。空表文件为零字节。包为 ZIP，只有一个根入口及该版本引用的文件。不能只复制入口。

## 操作与恢复

1. 通过工作区打开 [v1](../shared/projects/v1.mmlproj) 或导入便携包。客户端迁移到 Server 优先使用包。Server 也支持把完整目录放到数据库旁的 `projects/<projectId>/`，在菜单中输入入口里的 UUID。可用 [Demo](../shared/projects/Demo) 试验，目录名改为 `3b39a2aa-ca54-41eb-8284-7e004345c084`。Standalone 用「打开工程目录」选择原目录。
2. 「保存」在 Server 更新受管入口，Standalone 有目录授权时写回，否则发起下载。「另存为」创建新 ID，便携包导出保留 ID。导入 v1 会分配新 ID。关闭后 Server 和 IndexedDB 可从最近工程恢复，纯文件模式须重新授权或选包。发生冲突时取消操作，先切回较新的本机副本另存，再决定是否重新载入。目录不要由多个浏览器或服务同时编辑。
3. Server 保留原数据库作为 Default。备份时停服，复制 YAML、原数据库和整个 projects（含隐藏的 .work 注册表和工作库）。升级前存在待迁移表时，旧库旁会出现随机后缀 .bak。回退前先单独保留当前数据库、WAL 与 SHM，停服后再将匹配版本的备份复制回数据库路径。
4. 若写入中断，保留现场并在副本上恢复。旧 revisions 保持原样，Server 的 previous.bak 或浏览器 previous-*.bak 是上一次的入口。把损坏入口移出副本，复制备份为唯一 .mmlproj 后再打开。不要删除其他版本依赖的文件。尚未发布到注册表的候选库或未引用版本可能残留，clean 不会处理用户工程。

可选附件在 catalog.resources 数组中列出，每项含 id、path、size、sha256。路径为 `revisions/<revision>/resources/<id>.bin`。两端仅保留并校验字节，不执行或渲染附件。每个附件最多 16 MiB。

## 容量

Standalone 的包大小、解压总量和单文件上限分别为 256 MiB，最多 5000 项。Server 上传与解压总量各 16 GiB，单文件 4 GiB，最多 50000 项，ZIP 中央目录上限 16 MiB。两端单项膨胀比最多 200，v1 上限 256 MiB，入口 1 MiB，索引与单个模型各 16 MiB，单行 4 MiB。交换建议使用普通 ZIP（Store 或 Deflate，无加密、无注释），应用导出采用 Store。只打包当前版本引用的分表、模型和附件。摘要用于检测损坏，不能证明来源。
