# 验证方法

在全新 Git 检出中使用 Node.js 24.12+ 的 24.x 和已安装的 Chromium。根目录执行以下命令。Windows 将 bash run.sh 替换为 .\run.ps1。

```sh
npm ci
bash run.sh version check
bash run.sh format:check
bash run.sh lint
bash run.sh typecheck
bash run.sh test
bash run.sh build --all
node tests/browser.mjs --perf
node tests/benchmark.mjs
node apps/cli/index.ts --version
bash run.sh release
```

找不到浏览器时指定 CHROME_PATH 为 Chrome/Chromium 可执行文件路径。release 自带完整检查及非性能浏览器回归。检查最终 checksum 和 dirty，见[发布说明](RELEASE.md)。

## 自动回归

- contract.test.js 对照固定的旧版双端结构化基准、编辑结果及 Excel 重读。样本生成背景和差异见[迁移记录](MIGRATION.md)。
- offline.test.js、mmlValue.test.js 检查值类型、转义、多行、编码、查询、批量失败回滚、工程协议、列更新、模型、IP 转换与规则。
- cli.test.js 在中文空格路径中运行实际命令，覆盖转换、旧 SQL、二进制 XLS、SQLite 字节不变、关联和错误计数。
- tooling.test.js 在临时目录更改版本和清理，覆盖锁文件回滚、用户文件、符号链接和 15 个事件组合。生产仓库不执行全量清理。
- browser.mjs 解压归档、单独写出 HTML，以中文空格路径交叉测试 OneDir 和 OneFile 各自的 file 与 HTTP 子路径。file 使用离线上下文。检查 Hash 刷新、Worker、MML、Excel、编辑隔离、比较、导出再导入、模型与分析、工程保存重开、禁用存储、控制台错误和请求白名单。HTTP OneDir 另测 IndexedDB 恢复，HTTP OneFile 用文件句柄替身模拟授权、取消、拒绝及写入错误。

## 性能样本

Linux，AMD EPYC 9V74，Node.js v24.22.3。benchmark.mjs 合成 2 × 100000 行、共 8377779 字节，仅一行不同。一次测量导入 1516 ms、比较 499 ms，进程峰值 RSS 350960 KiB，包含 Node 和测试数据。browser.mjs --perf 在 OneFile 本地页导入 100000 行、4188889 字节，记录从选择文件到列表显示的耗时与动画帧回调。该计数表示导入期间主线程仍可响应，不等同于持续帧率或浏览器内存。数据受运行环境影响，不作为硬性性能承诺。

本次 OneFile 独立复测耗时 2457 ms，记录到 83 个动画帧回调。
