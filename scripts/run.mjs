import { join } from "node:path";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { versionCommand } from "./version.ts";
import { clean } from "./outputs.mjs";
process.chdir(join(import.meta.dirname, ".."));
const help =
  "run.ps1 / bash run.sh dev | preview | build [--onedir|--onefile|--all] | test | lint | typecheck | format | format:check | version [check|beta|stable|sync|next|set X.Y.Z] | clean [--all|--dist|--release] | release | help";
function run(tool, ...args) {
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
      const vite = await import("vite");
      const config = { configFile: "apps/web/vite.config.mjs", build: { outDir: join(process.cwd(), "dist/onedir") } };
      if (cmd === "preview" && !existsSync("dist/onedir/index.html")) throw Error("Build OneDir first");
      const server = cmd === "dev" ? await (await vite.createServer(config)).listen() : await vite.preview(config);
      server.printUrls();
      return;
    }
    case "build":
      versionCommand(["check"]);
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
