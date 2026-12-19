import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { versionCommand } from "./version.ts";
import { clean } from "./outputs.mjs";
process.chdir(join(import.meta.dirname, ".."));
const runner = process.platform === "win32" ? ".\\run.ps1" : "bash run.sh";
const help = `Help
  ${runner}                    Show help by default
  ${runner} help               Show all commands
  ${runner} -h                 Show help (short option)
  ${runner} --help             Show help (long option)

Build and development
  ${runner} build              Build OneDir by default
  ${runner} build --onedir     Build HTML with a separate assets folder
  ${runner} build --onefile    Build a single HTML file
  ${runner} build --all        Build both HTML formats
  ${runner} dev                Start the Vite development server
  ${runner} preview            Serve an existing OneDir build

Code quality
  ${runner} test               Run tests
  ${runner} lint               Check code with ESLint
  ${runner} typecheck          Check TypeScript and Vue types
  ${runner} format:check       Check formatting without writing files
  ${runner} format             Rewrite files with Prettier

Version and release
  ${runner} version            Show version and channel
  ${runner} version check      Check version consistency
  ${runner} version next       Increment the patch version
  ${runner} version beta       Advance to the next test version
  ${runner} version stable     Advance to the next stable version
  ${runner} version set X.Y.Z  Set a specific version
  ${runner} version sync       Sync version metadata
  ${runner} release            Run checks, build and package both formats

Cleanup
  ${runner} clean              Remove builds and current release outputs
  ${runner} clean --dist       Remove builds only
  ${runner} clean --release    Remove current release outputs only
  ${runner} clean --all        Remove builds and all tracked release outputs`;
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
