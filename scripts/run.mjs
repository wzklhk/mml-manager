import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { versionCommand } from "./version.ts";
import { clean } from "./outputs.mjs";
process.chdir(join(import.meta.dirname, ".."));
const help = `Usage: .\\run.ps1 [command]  |  bash run.sh [command]

  help, -h, --help                 Show this help (default)
  build [--onedir|--onefile|--all] Build static HTML (default: --onedir)
  dev                              Start the Vite development server
  preview                          Serve an existing OneDir build

  test                             Run tests
  lint                             Check code with ESLint
  typecheck                        Check TypeScript and Vue types
  format:check                     Check formatting
  format                           Rewrite files with Prettier

  version                          Show version and channel
  version check                    Check version consistency
  version next|beta|stable         Advance the version
  version set X.Y.Z                Set a specific version
  version sync                     Sync version metadata
  release                          Run checks, build both formats and package
  clean                            Remove builds and current release outputs
  clean --dist                     Remove builds only
  clean --release                  Remove current release outputs only
  clean --all                      Remove builds and all tracked release outputs`;
function ensureDependencies() {
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  // Check direct dependencies of the root and workspaces, including hoisted packages.
  const ready = Object.entries(packages).every(([dir, pkg]) => {
    if (dir.split("/").includes("node_modules")) return true;
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).every(
      (name) =>
        existsSync(join(dir, "node_modules", name, "package.json")) ||
        existsSync(join("node_modules", name, "package.json")),
    );
  });
  if (ready) return;

  console.log("Missing dependencies. Installing with npm ci --include=dev...");
  const child =
    process.platform === "win32"
      ? spawnSync("cmd.exe", ["/d", "/c", "npm.cmd ci --include=dev"], { stdio: "inherit" })
      : spawnSync("npm", ["ci", "--include=dev"], { stdio: "inherit" });
  if (child.error) throw child.error;
  if (child.status !== 0) {
    process.exitCode = child.status ?? 1;
    throw Error("Dependency installation failed. Check npm output above.");
  }
}
function run(tool, ...args) {
  ensureDependencies();
  const file = join("node_modules", tool);
  if (!existsSync(file)) throw Error("Missing " + tool + ". Run npm ci first.");
  const child = spawnSync(process.execPath, [file, ...args], { stdio: "inherit" });
  if (child.error) throw child.error;
  if (child.status !== 0) {
    process.exitCode = child.status ?? 1;
    throw Error(tool + " failed " + (child.signal || child.status));
  }
}
async function execute(cmd, ...args) {
  if (cmd === "version") {
    const { version, channel } = versionCommand(args);
    console.log(version, channel);
    return;
  }
  if (args.length && (!["build", "clean"].includes(cmd) || args.length !== 1)) throw Error(help);
  switch (cmd) {
    case "help":
    case "-h":
    case "--help":
      console.log(help);
      return;
    case "dev":
    case "preview": {
      ensureDependencies();
      const vite = await import("vite");
      const config = { configFile: "apps/web/vite.config.mjs", build: { outDir: join(process.cwd(), "dist/onedir") } };
      if (cmd === "preview" && !existsSync("dist/onedir/index.html")) throw Error("Build OneDir first");
      const server = cmd === "dev" ? await (await vite.createServer(config)).listen() : await vite.preview(config);
      server.printUrls();
      return;
    }
    case "build":
      if (args.length && !["--onedir", "--onefile", "--all"].includes(args[0])) throw Error(help);
      versionCommand(["check"]);
      ensureDependencies();
      return (await import("./build.mjs")).compile(args[0]);
    case "test":
      return run("vitest/vitest.mjs", "run");
    case "lint":
      return run("eslint/bin/eslint.js", ".", "--max-warnings", "0");
    case "format":
    case "format:check":
      return run("prettier/bin/prettier.cjs", cmd === "format" ? "--write" : "--check", ".");
    case "typecheck":
      run("typescript/bin/tsc", "-p", "tsconfig.node.json");
      return run("vue-tsc/bin/vue-tsc.js", "--noEmit");
    case "clean":
      if (args.length && !["--all", "--dist", "--release"].includes(args[0])) throw Error(help);
      return clean(args[0] === "--all", args[0]);
    case "release":
      versionCommand(["check"]);
      for (const check of ["format:check", "lint", "typecheck", "test"]) await execute(check);
      await execute("build", "--all");
      return (await import("./release.mjs")).release();
    default:
      throw Error(help);
  }
}
const [cmd = "help", ...args] = process.argv.slice(2);
try {
  await execute(cmd, ...args);
} catch (error) {
  console.error(error.message);
  process.exitCode ||= 1;
}
