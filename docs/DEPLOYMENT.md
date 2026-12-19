# 静态分发

- OneDir 解压后将 `index.html` 和 `assets/` 一起复制到目标目录，例如站点的 `/tools/mml/`。可直接访问该目录或双击入口。使用匹配的 JS、CSS 和 HTML MIME 类型，更新时整体替换，避免旧入口引用失效的哈希资源。
- OneFile 只需复制一个 HTML，可改名、双击或放在任意静态子路径。不要用会注入脚本或重写 HTML 的托管服务。
- 本地检查可执行 `bash run.sh build --all` 和 `bash run.sh preview`，打开终端打印的地址。preview 仅用于开发验证。

相对路径、经典脚本和 Hash 路由避免模块跨源加载及深链接回退配置。图标、样式及 Worker 资源随包分发。内置 CSP 限制连接为 `connect-src 'none'`，允许 Blob Worker、内联样式和脚本及依赖所用的动态求值。宿主更严格的 CSP 可能阻止运行。请使用可信分发来源并核验哈希。浏览器或企业策略禁用本地脚本时改用可信静态站点。普通 HTTP 下文件选择写回可能不可用，建议 HTTPS。

GitHub Pages 的构建源应设为 GitHub Actions。触发限制见[发布文档](RELEASE.md)。生产部署前应确认仓库环境保护和域名策略。
