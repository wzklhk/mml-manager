import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { product } from "../../scripts/version.ts";
import { bundle } from "../../scripts/bundle.mjs";
const { version, channel } = product();
export default defineConfig(({ mode }) => ({
  root: import.meta.dirname,
  base: "./",
  envPrefix: [],
  publicDir: false,
  define: { __VERSION__: JSON.stringify(version), __CHANNEL__: JSON.stringify(channel) },
  optimizeDeps: { include: ["exceljs", "papaparse", "fflate", "ipaddr.js"] },
  plugins: [vue(), bundle(mode)],
  build: {
    emptyOutDir: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true, format: "iife" } },
  },
}));
