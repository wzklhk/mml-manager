import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";
import { runtime, root } from "./mode.mjs";
import { singleFile } from "./single-file.js";
import { readVersion } from "../scripts/version.mjs";

export default defineConfig(({ command, mode }) => {
  const { standalone, storage, outDir, apiBase } = runtime(process.env, mode);
  const appVersion = readVersion(root);
  return {
    envPrefix: [],
    // Prebundle worker dependencies before the first import so Vite will not reload a dirty workspace.
    optimizeDeps: standalone ? { include: ["exceljs", "papaparse", "fflate", "ipaddr.js"] } : undefined,
    plugins: [vue(), standalone && singleFile(storage, appVersion)],
    base: standalone ? "./" : command === "serve" ? "/" : "/static/",
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __STANDALONE__: standalone,
      __STORAGE__: JSON.stringify(storage),
      "import.meta.env.VITE_API_BASE_URL": JSON.stringify(apiBase),
    },
    resolve: {
      alias: { "#mml-adapter": resolve(root, "frontend/src/repositories", standalone ? "local.js" : "api.js") },
    },
    build: { outDir, emptyOutDir: !standalone },
    server: {
      port: 8080,
      proxy: standalone ? undefined : { "/api": { target: "http://127.0.0.1:5000", changeOrigin: true } },
    },
  };
});
