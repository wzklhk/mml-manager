# 产品版本

根 package.json 的 version 是唯一来源。scripts/version.ts 供 Vite、Worker、CLI 和打包流程读取，页眉显示版本。锁文件同步根版本，内部 workspace 不单列版本。工程文件协议独立演进。

版本由三个无前导零的非负整数构成。PATCH 奇数为 Beta（内部 test），偶数含 0 为 Stable。部署环境由分支指定。

| npm run 子命令 | 行为                                |
| -------------- | ----------------------------------- |
| version:show   | 显示版本和渠道                      |
| version:check  | 校验格式、根锁文件和 workspace 版本 |
| version:sync   | 以根版本修复锁文件，不分配新版本    |
| version:beta   | 取下一个可用奇数                    |
| version:stable | 取下一个可用偶数                    |

先 `git fetch origin --tags`。分配时按数值比较当前版本、已获取的 main/dev 版本及本地 X.Y.Z、vX.Y.Z 标签。取最大值后递增，例如 0.1.5 → 0.1.7 → 0.1.9 → 0.1.10。若已存在更新系列则停止，先核对分支。旧命令 `bash run.sh version next` 递增一次，`bash run.sh version set X.Y.Z` 显式指定更高版本。以上命令不联网、不提交、不打标签。并发分配前后都要重新核对远端。普通开发及重新构建不需要升版。
