# 自动化与仓库设置

| 入口                             | 检查和后续动作                                                        |
| -------------------------------- | --------------------------------------------------------------------- |
| ci.yml · Verify                  | PR 到 dev/main 校验方向，手动运行只验证。也供以下入口复用             |
| deploy.yml · Branch CI and Pages | dev/main push 调用 CI，成功且仍为分支头才更新对应路径。手动可复用快照 |
| release.yml · Tagged release     | 推送 vX.Y.Z 调用 CI，五平台全部打包成功才发布                         |

CI 只读检出完整历史，缓存 npm 下载，执行 npm ci、版本和事件校验、格式、ESLint、TS/Vue 类型、Vitest（含 CLI 集成）、Web 双构建、浏览器和归档检查。非发布任务还在 Linux 验证 CLI 包。普通临时分支推送及 PR 不部署。无独立后端。部署只下载对应 SHA 的 Web 包并校验 SHA256。标签工作流不操作 Pages。

## Settings 清单

1. General 保留 main 默认分支，启用 merge commit，避免合并 dev 后自动删除长期分支。先建立远端 dev。Rulesets 对 main、dev 要求 PR 和实际出现的 Verify 中的 verify 检查，禁止强推和删除。单人项目无需强制他人审批。保护 v\*，仅维护者可创建，禁止移动和删除。
2. Actions → General 允许 GitHub 官方 actions，默认只读，允许工作流按 job 声明权限。发布需 contents: write，Pages 需 pages: write、id-token: write 和写入 gh-pages 的 contents: write。允许机器人正常快进推送产物分支，禁止人工并发写入。检查 ARM64 和 Intel macOS Runner 配额。
3. Pages → Source 选 GitHub Actions。保留现有 gh-pages 分支及历史，切勿选分支直接托管。Environments → github-pages 仅允许 main、dev 部署。自动部署时不要设置会阻塞的必需审批。两个环境共用一个 Pages 站点，仅允许可信代码合入 dev。
4. 手动按钮在工作流进入默认分支后可用。检查 Actions 日志、环境 URL 及两个路径。完整预演包括交错推送、失败重试、奇偶 Tag 渠道和解压后运行。配置和远程验证需维护者授权。

## 手动执行

- 只重建时在 Verify 选分支或 Tag。也可用 `git worktree add --detach ../mml-rebuild v0.1.6` 后在新目录执行 `npm ci && npm run package:all`。不升版、不替换 Release。
- 更新单一环境时选 Branch CI and Pages，对应分支取消 reuse，重新执行完整 CI。仅重新部署时选 main 并勾选 reuse，原样提交最近成功的完整站点，不引入新提交。恢复和回滚见[部署](deployment.md)。
