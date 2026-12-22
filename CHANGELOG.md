## 0.1.6 (待定)

- [待定] 完成双平台预发布实机验收后定稿正式版发布说明。

## 0.1.6-rc.1

- 新增根目录 `VERSION` 与 `scripts/version.mjs` 统一 SemVer 版本控制中心，同步前后端、Python CLI、Standalone HTML、Windows PE 版本元数据与 GitHub Actions，并提供 `version check` 一致性门禁。
- 规范化启动与打包脚本（`scripts/run.mjs`、`scripts/build.mjs`、`scripts/release.mjs`），支持 `package standalone|server|all`、正式版与预发布版归档目录隔离、打包前敏感与业务数据扫描、LF `SHA256SUMS` 校验及仅限当前版本的 `clean --all`。
- 重构 GitHub Actions CI/CD 工作流矩阵（`ci.yml`、`release.yml`、`deploy.yml`、`format.yml`），支持 Windows/Linux 原生打包、单端构建 Standalone HTML 汇总及已存在 GitHub Release 防覆盖保护。
- 修复 Windows 下 `.js` 静态资源 MIME 类型与非 UTF-8 控制台 CLI 中文输出异常，新增测试用例清单 `docs/TEST_CASES.md` 与一键自动化测试报告命令（`run.sh report` / `run.ps1 report`）。

# 0.1.4

- 增加双端工程目录、便携包和旧工作区导入。
- 增加本机 Server 独立打包、离线单页与手动矩阵归档。
