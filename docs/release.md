# 发布步骤

所有推送、合并和发布示例均供维护者授权后执行。先按[仓库设置](ci-cd.md)检查保护规则与权限。以下示例使用 Bash 和 GitHub CLI，PR 也可在网页创建。仅在工作区干净且确认提交后打标签。

## 首次接入和 Beta

本次分支以 main 为基准创建了 dev，现有 0.1.5 尚未打标签。先审阅和提交本次变更，再建立远端分支。若远端已有 dev，先取回并核对历史，不要强推。

```sh
git status -sb
git add .github/workflows AGENTS.md README.md CONTRIBUTING.md docs package.json package-lock.json scripts tests apps/web/src
git diff --cached --check
git commit -m "ci: separate verification, dual Pages deployment and tagged releases"
git push -u origin dev
git push -u origin refactor/git-workflow
gh pr create --base dev --head refactor/git-workflow --fill
```

PR 通过后合入 dev，等待分支 CI 和测试部署，检查测试入口、备份隔离及生产页面未变。确认该提交就是验证过的提交后执行下列步骤。首次不要再执行 version:beta。

```sh
git fetch origin --tags
git switch dev
git pull --ff-only origin dev
git log -1 --oneline
npm run version:check
git tag -a v0.1.5 origin/dev -m "Beta 0.1.5"
git push origin refs/tags/v0.1.5
```

核对 Pre-release 资产及 Latest 标记。后续 Beta 从更新的 dev 创建 chore/next-beta，运行 `npm run version:beta`，提交 package.json 和 package-lock.json，PR 回 dev，重复验证和标记。允许跳过任意测试版。

## Stable

从选中的 dev 准备下一偶数版。示例假定无新版本占用，实际以命令结果为准。

```sh
git fetch origin --tags
git switch -c chore/next-stable origin/dev
npm run version:stable
npm run version:check
git add package.json package-lock.json
git commit -m "chore: prepare stable version"
git push -u origin HEAD
gh pr create --base dev --fill
# 合入 dev 并验证测试站，确认没有夹带其他未验证改动
gh pr create --base main --head dev --title "chore: promote verified dev" --body "已完成测试环境验收"
# PR 通过并合入 main 后，等待生产部署和验收
git fetch origin --tags
git switch main
git pull --ff-only origin main
git log -1 --oneline
npm run version:check
git tag -a v0.1.6 origin/main -m "Stable 0.1.6"
git push origin refs/tags/v0.1.6
```

## 产物与检查

标签必须严格等于 v 加项目版本。奇数提交须为 origin/dev 的祖先或自身，偶数同理检查 origin/main。Tag 推送重跑 CI。Web 只执行一套构建，OneDir 的 web-offline.zip 与 web-static.zip 内容相同，另外保留 onefile.html。五个原生 Runner 分别构建 Windows x64 ZIP 及 Linux x64、Linux ARM64、macOS Intel 和 ARM64 的 tar.gz。系统包是 CLI，含 Node 24、打包脚本入口和构建信息。每个平台校验架构并运行版本与 MML 转换。解压到独立目录，运行 `./node bin/cli.mjs --version` 或 Windows 的 `.\node.exe bin/cli.mjs --version`，无需 npm install。

正式矩阵会附带对应 Node LICENSE 和可收集的依赖许可。本机构建若使用裁剪过的 Node 发行版，请通过 NODE_LICENSE_FILE 指定对应版本的 LICENSE，缺少许可的本地测试包不要分发。

本地 `npm run package:all` 生成 release/vX.Y.Z/ 和 release/cli-vX.Y.Z/。保留 .mml-build 清单，dirty 为 true 表示本地未提交改动影响复现。各目录执行 `sha256sum -c SHA256SUMS.txt`，Windows 可用 Get-FileHash。远端全部成功后汇总校验清单，附 build-info.json 和 GitHub 自动生成的 Release Notes。奇数禁用 Latest，偶数正常发布。发布仅用 create，已有版本不会覆盖。失败先检查是否已生成草稿或资产，再决定重跑失败任务。仅重建时使用[手动执行](ci-cd.md)，禁止移动标签或覆盖历史资产。
