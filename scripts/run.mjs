import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { root, runtime } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";

const usage = `Usage: .\\run.ps1 [command] [options]
       bash run.sh [command] [options]

Commands:
  help       Show this help (default with no arguments, also -h or --help)
  default    Build and start FastAPI, or build and verify offline HTML
  build      Build server assets or dist/standalone/index.html
  start      Reuse a build to start FastAPI or verify and print the HTML path
  dev        Run Vite with FastAPI (server) or Vite alone (standalone)
  test       Run frontend tests and backend or offline browser checks
  package [server|standalone] Build native archive or HTML in packages/<mode>/ (default APP_MODE)
  release    Test both modes, build, smoke and verify release/v<version>/ for this host
  release --all <matrix-dir> Verify and combine win32/ and linux/ CI artifacts
  clean      Remove recorded builds and packages only
  clean --all Also remove verified release/v<version>/ archives

Options (before or after the command, override environment and .env):
  APP_MODE=server              Use FastAPI and SQLite (default mode)
  APP_MODE=standalone          Use offline HTML without Python
  STANDALONE_STORAGE=file      Directory / .mmlpack (standalone default)
  STANDALONE_STORAGE=indexeddb Use browser storage in standalone mode
  MML_CONFIG_PATH=path         Server YAML (default bundled config, 127.0.0.1:5000)
  VITE_API_BASE_URL=url        Public API origin (default same origin)
  Server build: backend/src/app/static/index.html
  Standalone build: dist/standalone/index.html

Examples:
  .\\run.ps1 default APP_MODE=server
  .\\run.ps1 package server
  bash run.sh release --all ./matrix
  bash run.sh build APP_MODE=standalone STANDALONE_STORAGE=file`;
const win = process.platform === "win32";
const front = resolve(root, "frontend"),
  back = resolve(root, "backend");
function run(cwd, cmd, ...args) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(cmd + " failed (" + result.status + ")");
}
// npm records the actually installed, platform-specific subset. Ignore lockfile whitespace.
function frontendReady() {
  const installed = resolve(front, "node_modules/.package-lock.json");
  if (!existsSync(installed)) return false;
  const wanted = JSON.parse(
    readFileSync(resolve(front, "package-lock.json"), "utf8"),
  ).packages;
  const actual = JSON.parse(readFileSync(installed, "utf8")).packages;
  return Object.entries(wanted).every(([path, pkg]) => {
    if (!path || (pkg.optional && !actual[path])) return true;
    return (
      actual[path]?.version === pkg.version &&
      actual[path]?.integrity === pkg.integrity &&
      existsSync(resolve(front, path, "package.json"))
    );
  });
}
function python() {
  const py = resolve(
    back,
    win ? ".venv/Scripts/python.exe" : ".venv/bin/python",
  );
  if (!existsSync(py))
    run(back, win ? "python" : "python3", "-m", "venv", ".venv");
  const stamp = resolve(back, ".venv/.mml-deps");
  const hash = createHash("sha256")
    .update(readFileSync(resolve(back, "pyproject.toml")))
    .digest("hex");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== hash) {
    run(back, py, "-m", "pip", "install", "-e", ".[test]");
    writeFileSync(stamp, hash);
  }
  return py;
}
async function main() {
  const argv = process.argv.slice(2);
  const args = [];
  const overrides = {};
  for (const arg of argv) {
    const option = arg.match(
      /^(APP_MODE|STANDALONE_STORAGE|MML_CONFIG_PATH|VITE_API_BASE_URL)=(.*)$/,
    );
    if (!option) {
      args.push(arg);
      continue;
    }
    const [, key, value] = option;
    if (Object.hasOwn(overrides, key)) throw Error(`Specify ${key} only once`);
    overrides[key] = value;
  }
  const [command = "help", ...extra] = args;
  if (
    command === "clean" &&
    (!extra.length || (extra.length === 1 && extra[0] === "--all"))
  )
    return (await import("./release.mjs")).clean(!!extra.length);
  if (command === "package" || command === "release") {
    Object.assign(process.env, overrides);
    let target, matrix;
    if (command === "package") {
      if (extra.length > 1) throw Error(usage);
      if (extra.length) process.env.APP_MODE = extra[0];
      target = runtime().standalone ? "standalone" : "server";
      if (target === "server" && overrides.STANDALONE_STORAGE !== undefined)
        throw Error("STANDALONE_STORAGE requires APP_MODE=standalone");
    } else if (extra.length) {
      if (extra[0] !== "--all" || extra.length > 2) throw Error(usage);
      matrix = extra[1] || process.env.MML_MATRIX_DIR;
      if (!matrix)
        throw Error(
          "Missing windows-x64 and linux-x64. Run the manual Offline release CI workflow or supply --all <matrix-dir>.",
        );
    }
    return (await import("./release.mjs")).release({
      command,
      target,
      matrix,
      run,
      python,
    });
  }
  if (extra.length) throw Error(usage);
  if (["help", "--help", "-h"].includes(command)) return console.log(usage);
  if (!["default", "build", "start", "dev", "test"].includes(command))
    throw Error(usage);
  Object.assign(process.env, overrides);
  const cfg = runtime();
  if (!cfg.standalone && Object.hasOwn(overrides, "STANDALONE_STORAGE"))
    throw Error("STANDALONE_STORAGE requires APP_MODE=standalone");
  const page = resolve(cfg.outDir, "index.html");
  const vite = resolve(front, "node_modules/vite/bin/vite.js");
  if (command !== "start" && !existsSync(resolve(front, "package-lock.json")))
    throw Error("Prebuilt deployment: use run.sh start");
  if (command !== "start" && (!existsSync(vite) || !frontendReady())) {
    if (win)
      run(
        front,
        "cmd.exe",
        "/d",
        "/c",
        "npm ci --include=dev --no-fund --no-audit",
      );
    else run(front, "npm", "ci", "--include=dev", "--no-fund", "--no-audit");
  }
  if (cfg.yaml) process.env.MML_CONFIG_PATH = cfg.yaml;
  if (command === "test") {
    run(front, process.execPath, "--test", "tests/*.test.js");
    if (!cfg.standalone) {
      const py = python();
      run(back, py, "-m", "pytest", "-q");
      run(back, py, "tests/contract.py");
      return;
    }
  }
  if (command === "dev") {
    if (cfg.standalone) return run(front, process.execPath, vite);
    const py = python();
    const children = [
      spawn(py, ["-m", "app.main"], { cwd: back, stdio: "inherit" }),
      spawn(process.execPath, [vite], { cwd: front, stdio: "inherit" }),
    ];
    const stop = () =>
      children.forEach((child) => {
        if (child.exitCode === null) child.kill();
      });
    for (const child of children)
      child.once("exit", (code) => {
        if (code) process.exitCode = code;
        stop();
      });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return;
  }
  if (command !== "start") {
    run(front, process.execPath, vite, "build");
    (await import("./release.mjs")).recordBuild(cfg.outDir);
  }
  if (!existsSync(page)) throw Error("Run build first");
  if (cfg.standalone) {
    verify(readFileSync(page, "utf8"), cfg.storage);
    console.log(page);
    if (command === "test") run(front, process.execPath, "tests/browser.mjs");
  } else if (command !== "build") run(back, python(), "-m", "app.main");
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
