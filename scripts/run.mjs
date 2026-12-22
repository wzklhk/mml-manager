import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { root, runtime } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";
import { checkVersion, readVersion, runVersionCli } from "./version.mjs";
import { buildApp, ensureFrontendDeps } from "./build.mjs";
import { clean, release } from "./release.mjs";

const usage = `Usage: .\\run.ps1 [command] [options]
       bash run.sh [command] [options]

Commands:
  help                           Show this help (default with no arguments, also -h or --help)
  dev                            Run Vite with FastAPI (server) or Vite alone (standalone)
  build                          Verify version consistency and build server assets or standalone HTML
  start                          Reuse existing build to start FastAPI or verify and print HTML path
  default                        Build and start FastAPI, or build and verify standalone HTML
  test                           Run frontend unit tests and backend pytest/contracts or browser checks
  report [options]               Run automated test suites and generate Markdown/HTML/JSON reports
  package [standalone|server|all] Build archive(s) in packages/<mode>/ (default APP_MODE)
  release                        Test, build, smoke-check and archive current platform release
  release --all [matrix-dir]     Verify and assemble full cross-platform release with SHA256SUMS
  version [subcommand]           Manage SemVer (check, set <ver>, next <type>, stable)
  clean                          Remove recorded build caches and managed packages/ only
  clean --all                    Remove build caches, packages/ and ONLY current VERSION release archive

Options (before or after the command, override environment and .env):
  APP_MODE=server                Use FastAPI and SQLite (default mode)
  APP_MODE=standalone            Use offline HTML without Python
  STANDALONE_STORAGE=file        Directory / .mmlpack (standalone default)
  STANDALONE_STORAGE=indexeddb   Use browser storage in standalone mode
  MML_CONFIG_PATH=path           Server YAML (default bundled config, 127.0.0.1:5000)
  VITE_API_BASE_URL=url          Public API origin (default same origin)

Examples:
  .\\run.ps1 version check
  .\\run.ps1 default APP_MODE=server
  .\\run.ps1 package all
  bash run.sh release --all ./matrix
  bash run.sh build APP_MODE=standalone STANDALONE_STORAGE=file`;

const win = process.platform === "win32";
const front = resolve(root, "frontend");
const back = resolve(root, "backend");

function run(cwd, cmd, ...args) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${cmd} failed (${result.status})`);
}

function python() {
  const py = resolve(
    back,
    win ? ".venv/Scripts/python.exe" : ".venv/bin/python",
  );
  if (!existsSync(py)) {
    run(back, win ? "python" : "python3", "-m", "venv", ".venv");
  }
  const stamp = resolve(back, ".venv/.mml-deps");
  const rawToml = readFileSync(resolve(back, "pyproject.toml"), "utf8");
  const fullHash = createHash("sha256").update(rawToml).digest("hex");
  const depsHash = createHash("sha256")
    .update(rawToml.replace(/^version\s*=\s*"[^"]*"\s*$/m, 'version = "0.0.0"'))
    .digest("hex");
  let saved = null;
  if (existsSync(stamp)) {
    const rawStamp = readFileSync(stamp, "utf8").trim();
    saved = rawStamp.startsWith("{")
      ? JSON.parse(rawStamp)
      : { full: rawStamp, deps: null };
  }
  if (!saved || saved.full !== fullHash) {
    const probe = spawnSync(
      py,
      [
        "-c",
        "import fastapi, httpx, lxml, openpyxl, pandas, multipart, yaml, uvicorn, xlrd, pytest, setuptools",
      ],
      { cwd: back, stdio: "ignore" },
    );
    const onlyVersionChanged =
      probe.status === 0 && (saved?.deps === depsHash || saved?.deps === null);
    if (onlyVersionChanged) {
      run(
        back,
        py,
        "-m",
        "pip",
        "install",
        "--no-build-isolation",
        "--no-deps",
        "-e",
        ".",
      );
    } else {
      run(back, py, "-m", "pip", "install", "-e", ".[test]");
    }
    writeFileSync(
      stamp,
      JSON.stringify({ full: fullHash, deps: depsHash }) + "\n",
    );
  }
  return py;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "version") {
    runVersionCli(argv.slice(1), root);
    return;
  }
  if (argv[0] === "report") {
    const { runTestReport } = await import("./test_report.mjs");
    const { exitCode } = runTestReport({
      argv: argv.slice(1),
      baseRoot: root,
      pythonResolver: python,
    });
    if (exitCode !== 0) process.exitCode = exitCode;
    return;
  }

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

  if (["help", "--help", "-h"].includes(command)) {
    if (extra.length) throw Error(usage);
    console.log(usage);
    return;
  }

  if (command === "version") {
    runVersionCli(extra, root);
    return;
  }

  if (command === "report") {
    Object.assign(process.env, overrides);
    const { runTestReport } = await import("./test_report.mjs");
    const { exitCode } = runTestReport({
      argv: extra,
      baseRoot: root,
      pythonResolver: python,
    });
    if (exitCode !== 0) process.exitCode = exitCode;
    return;
  }

  if (command === "clean") {
    if (extra.length > 1 || (extra.length === 1 && extra[0] !== "--all")) {
      throw Error(usage);
    }
    clean(extra.length === 1, root);
    return;
  }

  if (command === "package" || command === "release") {
    Object.assign(process.env, overrides);
    if (command === "package") {
      if (extra.length > 1) throw Error(usage);
      let target;
      if (extra.length === 1) {
        if (!["standalone", "server", "all"].includes(extra[0])) {
          throw Error(usage);
        }
        target = extra[0];
        if (target !== "all") process.env.APP_MODE = target;
      } else {
        target = runtime().standalone ? "standalone" : "server";
      }
      if (target === "server" && overrides.STANDALONE_STORAGE !== undefined) {
        throw Error("STANDALONE_STORAGE requires APP_MODE=standalone");
      }
      release({ command, target, run, python, baseRoot: root });
      return;
    }

    // release or release --all [matrix-dir]
    let allPlatforms = false;
    let matrix;
    if (extra.length > 0) {
      if (extra[0] !== "--all" || extra.length > 2) throw Error(usage);
      allPlatforms = true;
      matrix = extra[1] || process.env.MML_MATRIX_DIR;
    }
    release({
      command,
      allPlatforms,
      matrix,
      run,
      python,
      baseRoot: root,
    });
    return;
  }

  if (extra.length) throw Error(usage);
  if (!["default", "build", "start", "dev", "test"].includes(command)) {
    throw Error(usage);
  }

  Object.assign(process.env, overrides);
  const cfg = runtime();
  if (!cfg.standalone && Object.hasOwn(overrides, "STANDALONE_STORAGE")) {
    throw Error("STANDALONE_STORAGE requires APP_MODE=standalone");
  }
  if (cfg.yaml) process.env.MML_CONFIG_PATH = cfg.yaml;

  if (command === "start") {
    const page = resolve(cfg.outDir, "index.html");
    if (!existsSync(page)) throw Error("Run build first");
    if (cfg.standalone) {
      const expectedVer = existsSync(resolve(root, "VERSION"))
        ? readVersion(root)
        : undefined;
      verify(readFileSync(page, "utf8"), cfg.storage, expectedVer);
      console.log(page);
    } else {
      run(back, python(), "-m", "app.main");
    }
    return;
  }

  // Commands from source require version consistency check and frontend deps
  checkVersion(root);
  const vite = ensureFrontendDeps(root, (cwd, cmd, cmdArgs) =>
    run(cwd, cmd, ...cmdArgs),
  );

  if (command === "test") {
    run(front, process.execPath, "--test", "tests/*.test.js");
    if (!cfg.standalone) {
      const py = python();
      run(back, py, "-m", "pytest", "-q");
      run(back, py, "tests/contract.py");
      return;
    }
    const { page } = buildApp({ env: process.env, baseRoot: root });
    console.log(page);
    run(front, process.execPath, "tests/browser.mjs");
    return;
  }

  if (command === "dev") {
    if (cfg.standalone) {
      run(front, process.execPath, vite);
      return;
    }
    const py = python();
    const children = [
      spawn(py, ["-m", "app.main"], { cwd: back, stdio: "inherit" }),
      spawn(process.execPath, [vite], { cwd: front, stdio: "inherit" }),
    ];
    const stop = () =>
      children.forEach((child) => {
        if (child.exitCode === null) child.kill();
      });
    for (const child of children) {
      child.once("exit", (code) => {
        if (code) process.exitCode = code;
        stop();
      });
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return;
  }

  // build or default
  const { page } = buildApp({ env: process.env, baseRoot: root });
  if (cfg.standalone) {
    console.log(page);
  } else if (command === "default") {
    run(back, python(), "-m", "app.main");
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
