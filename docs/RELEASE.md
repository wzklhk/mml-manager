# 版本和发布

唯一产品版本源是根 package.json 的 version。格式为三个无前导零的非负十进制整数。PATCH 按数值判断，奇数为 test，偶数（包括 0）为 stable。scripts/version.ts 同时提供页面构建常量、CLI、标签和文件名的版本信息。工程协议与软件版本独立。

`bash run.sh version` 查看，`version check` 校验根锁文件及内部包。仅显式 `version next` 或 `version set X.Y.Z` 更新根版本和锁文件，校验失败回滚，不提交也不打标签。PowerShell 将前缀替换为 `.\run.ps1`。

## 本地发布

在含 Git 历史的检出目录执行 `npm ci`，设置好可用的 Chrome，再执行 `bash run.sh release`。依次检查版本、格式、lint、类型、Vitest，构建两种产物，将暂存 ZIP 和 HTML 交给浏览器验证，校验内容后替换当前版本输出。不会推送或部署。发布过程中不要修改源码。

- `release/vX.Y.Z/mml-manager-vX.Y.Z-onedir.zip` 解压后包含入口和资源。
- `mml-manager-vX.Y.Z-onefile.html` 单独复制可运行。
- `build-info.json` 记录 name、version、channel、commit、dirty 和 UTC buildTime。dirty 为 true 时提交号不足以复现本地修改。
- 在版本目录执行 `sha256sum -c SHA256SUMS.txt` 校验前三项，也可在 PowerShell 用 `Get-FileHash -Algorithm SHA256` 比对。

`.mml-build` 持有本地生成清单。clean 仅处理受管 dist 子目录和当前版本，--all 扩展到已登记的其他版本。修改过的文件、额外文件或符号链接会阻止清理。不要将用户文件放入这些目录，也不要把发布包提交进源码。

## GitHub 事件矩阵

| 事件                                      | 检查                               | 发布或部署                              |
| ----------------------------------------- | ---------------------------------- | --------------------------------------- |
| 开发分支 push、PR                         | ci.yml 只读                        | 无                                      |
| main push，奇数                           | pages.yml 调用 ci.yml              | 无                                      |
| main push，偶数                           | 同上                               | 只部署仍为 main 最新提交的已验证 OneDir |
| 严格匹配根版本的 vX.Y.Z push，奇数        | release.yml 调用 ci.yml            | Pre-release，禁用 Latest                |
| 匹配的偶数标签                            | 完整历史验证该提交属于 origin/main | 通过后正式发布                          |
| 标签不一致、偶数提交不在 main、构建失败   | 拒绝                               | 无                                      |
| gh-pages push、legacy-python-\*、手动事件 | 不触发发布流程                     | 无                                      |

复用 workflow 的输出带提交 SHA 和渠道判定。main 和标签分别由各自入口调用同一 CI，普通分支路径排除它们。只读构建产物按 SHA 下载并核对清单。Pages 并发组取消过期运行，部署前再次检查远端 main。Release 在创建前再次解引用标签。只有 deploy 和 publish 获得各自的写权限。可用 `node node_modules/vitest/vitest.mjs run tests/tooling.test.js` 离线重放判定和工作流结构检查。实际权限、受保护环境和托管行为需在远端另行验证。
