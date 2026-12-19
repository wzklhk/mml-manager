# MML Manager Python 版归档（EOL）

基线 87e299ca461013f4736c82cf89aa91c5d44d65e9。此分支架构已停止维护。附件为经过 Chromium 断网验证的手动保存版，下载后双击 HTML，工程另存为 .mmlproj。旧 IndexedDB 用户须在原浏览器和原路径导出备份。

源码运行需 Node.js 22.13+、npm、Python 3.10+。检出此标签后执行 bash run.sh APP_MODE=server 或 .\run.ps1 APP_MODE=server，仅限可信本机。旧套件通过 95 项后端、10 项前端、跨端契约、服务器和两种离线浏览器测试及 CLI MML → JSON → MML。扩展检查发现旧 CLI 的 SQL 反向导入失败，CSV 默认反向命令名错误，请核对结果或用新版转换。

迁移前停止旧服务并备份 data/mml_config.db（含关联 WAL 文件）。在新版源码目录执行 node apps/cli/index.ts migrate-sqlite backup.db -o old.mmlproj，核对配置集、行数、类型、模型，打开工程后另存。已有 .mmlproj 可直接在新版打开，保留原件。
