import { build } from "vite";
import { join } from "node:path";
import { mkdtempSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { safeDir, removeOutput, register } from "./outputs.mjs";
export async function compile(mode = "--onedir") {
  if (!["--onedir", "--onefile", "--all"].includes(mode)) throw Error("build [--onedir|--onefile|--all]");
  const dest = safeDir("dist");
  mkdirSync(dest, { recursive: true });
  const temp = mkdtempSync(join(dest, ".build-"));
  try {
    for (const kind of mode === "--all" ? ["onedir", "onefile"] : [mode.slice(2)]) {
      const outDir = join(temp, kind);
      await build({ mode: kind, configFile: "apps/web/vite.config.mjs", build: { outDir } });
      removeOutput("dist", kind);
      renameSync(outDir, join(dest, kind));
      register("dist", kind);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
