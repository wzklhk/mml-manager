# 文件工作区架构

## 数据流

- `apps/web/src` 复用原 Standalone 页面、Element Plus 主题、国际化和 Hash 路由。组件通过 services、repositories/local 和内联 Worker 通信。浏览器选择文件，Worker 保存工作区并串行执行消息。页面获取列表、分页结果、比较结果或 Blob，不随每次操作传回完整工程。
- `packages/core` 是一个内部 TS 包。types、interfaces 与 model.json 定义数据结构、操作和模型契约。domain 下 mml、configuration、compare、model、normalize、analysis 分别实现解析、配置、比较、模型、IR 和规则。tabular、files、models 负责跨平台编解码，使用标准 Blob、二进制和文本接口，不访问窗口、文件路径或具体存储。
- session 管理内存状态和可注入的恢复接口。写操作建立候选状态，仅复制需要变化的表、行或模型。文件逐个解析，MML 以生成器产生指令。按 2000 行分块计量工程大小，复用未变化表的计量结果。验证及可选存储事务均成功才替换当前状态。读取配置时不改变活动集。
- `apps/cli` 使用相同的 TS 解析、模型和表格代码。只有显式迁移或生成数据库时才动态引入 Node SQLite 模块。Web 不打包 CLI。
- scripts 负责版本、Vite 构建、打包、清理和事件判定。两种构建只在资源组织方式上有区别。

## 保存和恢复

文件写回需用户选择并授权。保存操作记录修订号，写入期间若发生编辑，新修订仍显示未保存。取消、拒绝、写入失败和单独导出均不清除脏状态。打开或新建先确认覆盖，工程在校验成功后才替换。启用本地恢复时 IndexedDB 按页面路径保存快照并检查修订号，其他标签页抢先写入会中止本次更新。可切回文件模式。

## 规模边界

解析、比较和表格编码在 Worker 内运行。CSV、Excel、工程 JSON 和完整差异仍需在内存展开；大量不同的行会增加跨线程结果和渲染开销。大工程先回存并分批处理，详见[测试](TESTING.md)。
