# 贡献指南

先用 `git status -sb` 检查工作区，保护未提交修改。按[分支策略](docs/branch-strategy.md)开任务，在根目录用 Node 24.12+ 的 24.x 执行以下检查。

```sh
npm ci
npm run version:check
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

功能变更配合成数据用例，Bug 先写复现，重构前后对照 golden 基准，保留中英文文案。修改分发时安装 Chromium 并运行 `npm run package:all`。详见[测试指南](docs/TESTING.md)。PR 写明范围、验证及风险，保持检查通过，合并后可删除临时分支。

发布前阅读[版本](docs/version-management.md)、[发布步骤](docs/release.md)、[部署](docs/deployment.md)及[仓库设置](docs/ci-cd.md)。线上紧急问题走 [Hotfix](docs/hotfix.md)。
