# 紧急修复

生产故障先评估是否需要[静态回滚](deployment.md)。已有产物重新部署和旧提交重建均无需升版。修复代码需要新版本。

```sh
git fetch origin --tags
git switch -c hotfix/import-crash origin/main
# 修复并增加回归用例
npm ci
npm test
git add -p
git commit -m "fix(import): prevent crash on invalid input"
git push -u origin HEAD
gh pr create --base main --fill
# 初次 CI 通过后分配偶数，更新同一 PR 并再次通过 CI
git fetch origin --tags
npm run version:stable
git add package.json package-lock.json
git commit -m "chore: prepare emergency release"
git push
```

例如 main 为 0.1.6、dev 为 0.1.7 时得到 0.1.8。合入 main 后等待自动生产部署，核对修复和提交，再按[正式发布](release.md)为 origin/main 打对应偶数标签，等待五平台发布。

从最新 dev 创建同步分支，仅挑选修复及测试提交。使用上面的 fix 提交实际 SHA，保留临时分支直到同步结束。

```sh
git fetch origin --tags
git switch -c bugfix/sync-import-crash origin/dev
git cherry-pick <修复提交SHA>
# 冲突时保留 dev 的未发布功能，解决后 git add 并 git cherry-pick --continue
npm run version:show
# 若 dev 仍落后于已发布版本，分配下一奇数，例如 0.1.9
npm run version:beta
git add package.json package-lock.json
git commit -m "chore: resume beta after hotfix"
npm run package:all
git push -u origin HEAD
gh pr create --base dev --fill
```

若 dev 已是更高的未占用奇数，跳过升版和对应提交。不要整树替换 dev，也不要挑选 main 的升版提交。检查 PR 和测试站后合并完成同步。
