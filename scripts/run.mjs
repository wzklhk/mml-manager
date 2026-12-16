import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { root, runtime } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";

const usage =
  "run.ps1 / bash run.sh [APP_MODE=server|standalone] [STANDALONE_STORAGE=file|indexeddb] [default|build|start|dev|test|help]\nOptions may appear before or after the command and override the environment for this run.\nSTANDALONE_STORAGE applies only in standalone mode.";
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
    const option = arg.match(/^(APP_MODE|STANDALONE_STORAGE)=(.*)$/);
    if (!option) {
      args.push(arg);
      continue;
    }
    const [, key, value] = option;
    if (Object.hasOwn(overrides, key)) throw Error(`Specify ${key} only once`);
    overrides[key] = value;
  }
  const [command = "default", ...extra] = args;
  if (["help", "--help", "-h"].includes(command)) return console.log(usage);
  if (
    extra.length ||
    !["default", "build", "start", "dev", "test"].includes(command)
  )
    throw Error(usage);
  Object.assign(process.env, overrides);
  const cfg = runtime();
  console.log(
    `[run] args=${JSON.stringify(argv)} command=${command} APP_MODE=${cfg.standalone ? "standalone" : "server"}` +
      (cfg.standalone ? ` STANDALONE_STORAGE=${cfg.storage}` : ""),
  );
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
  if (command !== "start") run(front, process.execPath, vite, "build");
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
