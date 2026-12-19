# Node CLI

在仓库根目录安装依赖后运行 `node apps/cli/index.ts --help` 或 `npm run cli -- --version`。使用 Node.js 24.12+ 的 24.x。含空格的路径加引号。命令失败返回非零值。已有输出文件不覆盖，批量导出请使用空目录和新文件名。

以下命令均接在 `node apps/cli/index.ts` 后。

| 历史入口        | 现用参数示例                                                     | 结果                                                                  |
| --------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| app.cli.to_xls  | `to_xls input.mml --both -o demo`                                | demo.xlsx 与 demo_csv 目录。可选 --excel 或 --csv                     |
| app.cli.to_json | `to_json input.txt -o demo.json`                                 | 按表分组的配置和命令                                                  |
| app.cli.to_sql  | `to_sql input.mml -o demo.sql -d demo.db`                        | SQL 和可选 SQLite 数据表。--sql-only 关闭建库，--list-commands 仅统计 |
| app.cli.to_mml  | `to_mml demo.json -o json.mml`                                   | 保留 JSON 中的 ADD 和 SET                                             |
| app.cli.to_mml  | `to_mml demo.xlsx --type tabular --cmd SET -o output/`           | 每个工作表作为一个表，合并为 output/demo.mml，亦可显式指定 .mml 文件  |
| app.cli.to_mml  | `to_mml old.xls --type xls -o legacy.mml`                        | 旧二进制 XLS 或特定布局的 XLSX，第一列是 TABLE ADD 或 TABLE SET       |
| app.cli.to_mml  | `to_mml demo_csv/BOARD.csv --table BOARD --cmd ADD -o board.mml` | 可指定表名，默认 SET                                                  |
| app.cli.to_mml  | `to_mml demo.sql --cmd SET -o sql.mml`                           | 解析带列名的 INSERT 字面量，不执行输入 SQL                            |
| 旧服务快照库    | `migrate-sqlite backup.db -o restored.mmlproj`                   | [迁移工程](MIGRATION.md)                                              |

文本输入可指定 `--encoding utf-8`、`gb18030` 或 `gbk`。XLSX 默认表格模式，输出目录缺省为输入旁的 mml_output。CSV、SQL 和普通表格没有逐行命令类型。SQL 只支持导出器使用的语句子集，不支持任意表达式、查询或数据库方言。to_sql 生成的普通业务表库与旧服务快照库结构不同，前者回转请读同次生成的 SQL。

SQLite 仅在显式指定数据库目标或迁移时加载。Web 包不含 Node 运行时或 CLI。
