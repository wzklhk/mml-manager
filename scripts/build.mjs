import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { resolve, dirname, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { root as defaultRoot, runtime } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";
import { checkVersion } from "./version.mjs";

export const OWNER_DIR = ".mml-output";

export const BUILD_PATH_RE =
  /^(?:dist\/standalone\/index\.html|backend\/src\/app\/static\/(?:index\.html|favicon\.svg|icons\.svg|assets\/[\w.-]+\.(?:js|css|svg|woff2?)))$/;

export function fileSha256(path) {
  return createHash("sha256").update(fs.readFileSync(path)).digest("hex");
}

export function safePath(base, target) {
  const rel = relative(base, target);
  if (!rel || rel.startsWith("..") || resolve(base, rel) !== target) {
    throw Error(`Unsafe output path: ${target}`);
  }
  let cursor = base;
  for (const part of rel.split(sep)) {
    cursor = resolve(cursor, part);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (
      stat &&
      (stat.isSymbolicLink() ||
        (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)))
    ) {
      throw Error(`Unsafe output link: ${cursor}`);
    }
  }
}

export function defaultExec(cwd, cmd, args, env = process.env) {
  const result = spawnSync(cmd, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw Error(`${cmd} failed (${result.status})`);
  }
}

// npm records the actually installed, platform-specific subset. Ignore lockfile whitespace.
export function frontendReady(baseRoot = defaultRoot) {
  const front = resolve(baseRoot, "frontend");
  const installed = resolve(front, "node_modules/.package-lock.json");
  if (!fs.existsSync(installed)) return false;
  const wanted = JSON.parse(
    fs.readFileSync(resolve(front, "package-lock.json"), "utf8"),
  ).packages;
  const actual = JSON.parse(fs.readFileSync(installed, "utf8")).packages;
  return Object.entries(wanted).every(([pkgPath, pkg]) => {
    if (!pkgPath || (pkg.optional && !actual[pkgPath])) return true;
    return (
      actual[pkgPath]?.version === pkg.version &&
      actual[pkgPath]?.integrity === pkg.integrity &&
      fs.existsSync(resolve(front, pkgPath, "package.json"))
    );
  });
}

export function ensureFrontendDeps(
  baseRoot = defaultRoot,
  execFn = defaultExec,
  env = process.env,
) {
  const front = resolve(baseRoot, "frontend");
  if (!fs.existsSync(resolve(front, "package-lock.json"))) {
    throw Error("Prebuilt deployment: use run.sh start");
  }
  const vite = resolve(front, "node_modules/vite/bin/vite.js");
  if (!fs.existsSync(vite) || !frontendReady(baseRoot)) {
    if (process.platform === "win32") {
      execFn(
        front,
        "cmd.exe",
        ["/d", "/c", "npm ci --include=dev --no-fund --no-audit"],
        env,
      );
    } else {
      execFn(
        front,
        "npm",
        ["ci", "--include=dev", "--no-fund", "--no-audit"],
        env,
      );
    }
  }
  return vite;
}

export function recordBuild(outDir, baseRoot = defaultRoot) {
  const recordFile = resolve(
    baseRoot,
    OWNER_DIR,
    outDir.endsWith("static") ? "server.json" : "standalone.json",
  );
  safePath(baseRoot, recordFile);
  fs.mkdirSync(dirname(recordFile), { recursive: true });
  const files = {};
  for (const name of fs.readdirSync(outDir, { recursive: true })) {
    const file = resolve(outDir, name);
    const rel = relative(baseRoot, file).split(sep).join("/");
    if (BUILD_PATH_RE.test(rel)) {
      safePath(baseRoot, file);
      files[rel] = fileSha256(file);
    }
  }
  fs.writeFileSync(recordFile, JSON.stringify(files, null, 2) + "\n", "utf8");
}

export function buildApp({
  env = process.env,
  baseRoot = defaultRoot,
  execFn = defaultExec,
} = {}) {
  const { version } = checkVersion(baseRoot);
  const cfg = runtime(env);
  const front = resolve(baseRoot, "frontend");
  const vite = ensureFrontendDeps(baseRoot, execFn, env);
  execFn(front, process.execPath, [vite, "build"], env);
  recordBuild(cfg.outDir, baseRoot);
  const page = resolve(cfg.outDir, "index.html");
  if (!fs.existsSync(page)) {
    throw Error(`Build output missing: ${page}`);
  }
  if (cfg.standalone) {
    verify(fs.readFileSync(page, "utf8"), cfg.storage, version);
  }
  return { version, cfg, page };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const env = { ...process.env };
    for (const arg of process.argv.slice(2)) {
      const m = arg.match(
        /^(APP_MODE|STANDALONE_STORAGE|MML_CONFIG_PATH|VITE_API_BASE_URL)=(.*)$/,
      );
      if (!m) {
        throw Error(
          "Usage: node scripts/build.mjs [APP_MODE=server|standalone] [STANDALONE_STORAGE=file|indexeddb]",
        );
      }
      env[m[1]] = m[2];
    }
    const { cfg, page } = buildApp({ env });
    if (cfg.standalone) console.log(page);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
