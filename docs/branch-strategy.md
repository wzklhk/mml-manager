# 分支和提交

main 是默认生产分支，仅通过 PR 接受本仓库 dev 或 hotfix/\*。dev 集成测试，允许多个 Beta，仅在选定版本验证完成后提 PR 到 main。gh-pages 仅存部署产物，禁止作为开发基线。

| 任务     | 临时分支                  | 来源 → PR 目标            |
| -------- | ------------------------- | ------------------------- |
| 功能     | feature/mml-parser        | dev → dev                 |
| 修复     | bugfix/json-primary-key   | dev → dev                 |
| 架构重构 | refactor/node-typescript  | dev → dev                 |
| 维护     | chore/update-dependencies | dev → dev                 |
| 文档     | docs/deployment-guide     | dev → dev                 |
| 紧急修复 | hotfix/import-crash       | main → main，随后同步 dev |

```sh
git fetch origin --tags
git switch dev
git pull --ff-only origin dev
git switch -c feature/mml-parser
# 修改后执行贡献指南中的检查，按实际文件选择暂存内容
git add -p
git commit -m "feat(parser): support composite primary keys"
git push -u origin HEAD
gh pr create --base dev --fill
```

修复和重构分别替换分支及提交为 `bugfix/json-primary-key`、`fix(import): handle invalid Excel values` 或 `refactor/node-typescript`、`refactor(core): migrate parser to TypeScript`。遵循 Conventional Commits 的 `type(scope): summary`，scope 可省略。类型为 feat、fix、refactor、perf、docs、test、build、ci、chore、revert。不要改写历史消息。长期分支间建议 merge commit，保留祖先关系。

```mermaid
flowchart LR
  dev --> task[功能 / 修复 / 重构] -->|PR + CI| dev
  dev -->|CI| preview[测试站]
  dev -->|验证后 PR| main
  main -->|CI| prod[正式站]
  main --> hotfix -->|PR| main
  hotfix -->|同步| dev
  dev -->|奇数 Tag| beta[Pre-release]
  main -->|偶数 Tag| stable[Release]
```
