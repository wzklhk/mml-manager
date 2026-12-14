import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

export const root = resolve(import.meta.dirname, "..");
function readEnv(path) {
  return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
}
export function runtime(env = process.env, mode = "production") {
  const config = { ...readEnv(resolve(root, ".env")), ...env };
  const app = config.APP_MODE ?? "server";
  const standalone = app === "standalone";
  if (!["server", "standalone"].includes(app)) throw Error("Invalid APP_MODE");
  const storage = standalone ? (config.STANDALONE_STORAGE ?? "file") : "file";
  if (!["file", "indexeddb"].includes(storage)) throw Error("Invalid STANDALONE_STORAGE");
  const legacy = standalone
    ? {}
    : Object.assign(
        {},
        ...[".env", ".env.local", ".env." + mode, ".env." + mode + ".local"].map((file) =>
          readEnv(resolve(root, "frontend", file)),
        ),
      );
  return {
    standalone,
    storage,
    apiBase: standalone ? "" : (config.VITE_API_BASE_URL ?? legacy.VITE_API_BASE_URL ?? ""),
    yaml: !standalone && config.MML_CONFIG_PATH ? resolve(root, config.MML_CONFIG_PATH) : undefined,
    outDir: resolve(root, standalone ? "dist/standalone" : "backend/src/app/static"),
  };
}
