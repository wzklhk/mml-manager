export function verify(html, storage) {
  const markup = html.replace(/<script>[\s\S]+?<\/script>/g, "");
  const references = markup.matchAll(/url\(\s*["']?([^"')]+)/gi);
  if (
    !html.includes('data-mml-storage="' + storage + '"') ||
    !html.includes("<style>") ||
    !html.includes("<script>") ||
    /<(?:script|link)\b|\bsrc=|@import\b/i.test(markup) ||
    [...references].some((m) => !m[1].startsWith("#") && !m[1].startsWith("data:")) ||
    /["'\x60]\/api\/|\/static\//.test(html)
  )
    throw Error("Invalid offline bundle: check inline assets, storage mode and API references");
}

export function bundle(mode) {
  const storage = "file";
  return {
    name: "mml-static",
    apply: "build",
    enforce: "post",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const files = Object.values(bundle);
        const js = files.find((x) => x.type === "chunk" && x.isEntry);
        const css = files.find((x) => x.fileName.endsWith(".css"));
        const page = bundle["index.html"];
        if (
          !js ||
          !css ||
          !page ||
          js.imports.length ||
          js.dynamicImports.length ||
          files.length !== 3 ||
          Object.keys(js.modules).some((id) => /\/(?:axios|repositories\/api\.js|api\/client\.js)(?:\/|$)/.test(id))
        )
          this.error("Unexpected standalone dependencies");
        const code = js.code.replace(/<\/?script(?=[\s/>])/gi, (tag) => "\\x3c" + tag.slice(1));
        const style = String(css.source).replace(/<\/style/gi, "<\\/style");
        const policy =
          "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
        if (mode === "onedir") {
          page.source = String(page.source)
            .replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">')
            .replace(/<script[^>]+src="([^"]+)"[^>]*>/, '<script defer src="$1">')
            .replaceAll(" crossorigin", "");
          if (!page.source.includes('<script defer src="./') || page.source.includes('type="module"'))
            this.error("Invalid classic entry");
          return;
        }
        page.fileName = "mml-manager.html";
        page.source = String(page.source)
          .replace("<html ", '<html data-mml-storage="' + storage + '" ')
          .replace(
            /<link\b[^>]*rel="icon"[^>]*>/,
            '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
          )
          .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/, () => "<style>" + style + "</style>")
          .replace(/<script\b[^>]*src="[^"]+"[^>]*><\/script>/, "")
          .replace("</body>", () => "<script>" + code + "</script></body>");
        if (!page.source.includes("Content-Security-Policy")) this.error("Missing offline CSP");
        verify(page.source, storage);
        delete bundle[js.fileName];
        delete bundle[css.fileName];
      },
    },
  };
}
