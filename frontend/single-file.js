import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { root } from "./mode.mjs";
import { readVersion } from "../scripts/version.mjs";

export function verify(html, storage, expectedVersion) {
  const markup = html.replace(/<script>[\s\S]+?<\/script>/g, "");
  const references = markup.matchAll(/url\(\s*["']?([^"')]+)/gi);
  if (
    !html.includes('data-mml-storage="' + storage + '"') ||
    (expectedVersion && !html.includes('data-mml-version="' + expectedVersion + '"')) ||
    !html.includes("<style>") ||
    !html.includes("<script>") ||
    /<(?:script|link)\b|\bsrc=|@import\b/i.test(markup) ||
    [...references].some((m) => !m[1].startsWith("#") && !m[1].startsWith("data:")) ||
    /["'\x60]\/api\/|\/static\//.test(html)
  )
    throw Error("Invalid offline bundle: check inline assets, storage mode, version and API references");
}

export function singleFile(storage, appVersion = readVersion(root)) {
  return {
    name: "mml-single-file",
    apply: "build",
    enforce: "post",
    config: () => ({
      build: {
        assetsInlineLimit: () => true,
        copyPublicDir: false,
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: { output: { inlineDynamicImports: true, format: "iife" } },
      },
    }),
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
          "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
        page.source = String(page.source)
          .replace("<html ", '<html data-mml-storage="' + storage + '" data-mml-version="' + appVersion + '" ')
          .replace(
            /<link\b[^>]*rel="icon"[^>]*>/,
            '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
          )
          .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/, () => "<style>" + style + "</style>")
          .replace(/<script\b[^>]*src="[^"]+"[^>]*><\/script>/, "")
          .replace("</body>", () => "<script>" + code + "</script></body>");
        if (!page.source.includes("Content-Security-Policy")) this.error("Missing offline CSP");
        verify(page.source, storage, appVersion);
        delete bundle[js.fileName];
        delete bundle[css.fileName];
      },
    },
    writeBundle() {
      verify(readFileSync(resolve(root, "dist/standalone/index.html"), "utf8"), storage, appVersion);
    },
  };
}
