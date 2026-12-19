# 静态分发

- OneDir 解压后将 `index.html` 和 `assets/` 一起复制到目标目录，例如站点的 `/tools/mml/`。可直接访问该目录或双击入口。使用匹配的 JS、CSS 和 HTML MIME 类型，更新时整体替换，避免旧入口引用失效的哈希资源。
- OneFile 只需复制一个 HTML，可改名、双击或放在任意静态子路径。不要用会注入脚本或重写 HTML 的托管服务。
- 本地检查可执行 `bash run.sh build --all` 和 `bash run.sh preview`，打开终端打印的地址。preview 仅用于开发验证。

相对路径、经典脚本和 Hash 路由避免模块跨源加载及深链接回退配置。图标、样式及 Worker 资源随包分发。内置 CSP 限制连接为 `connect-src 'none'`，允许 Blob Worker、内联样式和脚本及依赖所用的动态求值。宿主更严格的 CSP 可能阻止运行。请使用可信分发来源并核验哈希。浏览器或企业策略禁用本地脚本时改用可信静态站点。普通 HTTP 下文件选择写回可能不可用，建议 HTTPS。

GitHub Pages 的构建源应设为 GitHub Actions。触发限制见[发布文档](release.md)。生产部署前应确认仓库环境保护和域名策略。

## 双环境

Pages 使用站点自身根 URL。当前生产为 [main](https://wzklhk.github.io/mml-manager/)，测试为 [dev](https://wzklhk.github.io/mml-manager/dev/)。Vite base 为 ./，无需为仓库名改包。Nginx 可直接复制 OneDir 到指定目录并设置 index.html。测试部署在入口 html 元素上加 `data-environment="development"`，Vite dev 也启用此模式。页眉显示 [DEV]。localStorage 和 IndexedDB 工程键增加 mml-manager:development: 前缀。生产继续使用 theme、locale 和原始 URL 工程键，保持原访问路径以读取原备份。无 Service Worker。相同源下键隔离不构成安全边界，敏感数据请用独立域名或浏览器配置。

没有 Server、数据库服务或生产 start 命令。Vite preview 仅用于预览。CLI 和浏览器各自离线运行。

## 快照与恢复

1. 部署 job 通过共享并发组排队（GitHub.com 的 [queue: max](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)）。每次读取 gh-pages 的 site/，仅替换根入口及 assets 或 dev/，重新上传完整 Pages artifact。不会顺带构建另一分支。
2. 首次由 dev 触发时，通过 Pages API 获取现网 URL，仅接纳已核对 SHA256 的旧单文件入口。旧 gh-pages 根入口与现网不同，不参与拼接。若现网变化，停止并人工复核完整静态内容，禁止简单跳过哈希校验。新空站先从已验证的 main 初始化。首次 main 部署后 dev 首次推送才添加测试路径。
3. 上传前组装失败不改现网。部署前把 candidate/ 和 PENDING 写入产物分支，成功后才将其转为 site/。中断后后续任务停止，避免覆盖未知状态。读取 PENDING 中的运行 ID 和尝试编号，核对 deploy-pages 步骤、线上内容和 Pages 部署状态。仍在进行或结果不明时不要清除标记。
4. 维护者确认后在独立产物工作树中恢复。以下操作仅适用于存在 PENDING 且没有其他部署的情形。确认部署失败且旧站仍在线时执行第一组。确认部署已成功但登记失败时改用第二组。

```sh
git fetch origin gh-pages
git worktree add --detach ../mml-pages origin/gh-pages
cd ../mml-pages
cat PENDING
# 第一组，仅失败时
git rm -r candidate PENDING
# 第二组，仅成功时，替代上一行
# git rm -r --ignore-unmatch site
# git mv candidate site
# git rm PENDING
git commit -m "ci(pages): reconcile interrupted deployment"
git push origin HEAD:gh-pages
```

随后按[手动执行](ci-cd.md)重试对应分支。紧急静态回滚时在无 PENDING 的独立产物工作树中用 `git log -- site/index.html` 定位已确认稳定版本，核对来源和哈希后执行 `git restore --source=<确认提交> --staged --worktree -- site/index.html site/assets`，保留 site/dev，提交并快进推送 gh-pages，然后从 main 手动 reuse。旧单文件版本需要同时移除受管的旧 assets。暂停其他部署直到核对完毕。源码修复后再正常发布，不移动历史 Tag。
