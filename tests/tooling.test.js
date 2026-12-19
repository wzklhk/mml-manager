import { assemble } from "../scripts/pages.mjs";
import { test, expect } from "vitest";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, symlinkSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { product, versionCommand, parseVersion } from "../scripts/version.ts";
import { decide } from "../scripts/policy.ts";
const temp = () => mkdtempSync(join(tmpdir(), "mml-tools-"));
test("numeric channel, strict versions, synchronized lock and rollback", () => {
  for (const bad of ["", "1.2", "01.2.3", "1.00.2", "1.2.03", "-1.2.3", "1.2.3-rc", "1.2.3+test", "1.2.3\n", " 1.2.3"])
    expect(() => parseVersion(bad)).toThrow();
  expect(parseVersion("8.2.100").channel).toBe("stable");
  expect(parseVersion("8.2.0").channel).toBe("stable");
  const root = temp();
  const source = join(root, "package.json"),
    lock = join(root, "package-lock.json");
  writeFileSync(source, JSON.stringify({ name: "test", version: "1.2.9" }));
  writeFileSync(lock, JSON.stringify({ name: "test", version: "1.2.9", packages: { "": { version: "1.2.9" } } }));
  expect(versionCommand(["next"], root).version).toBe("1.2.10");
  expect(versionCommand(["set", "3.5.101"], root).channel).toBe("test");
  expect(JSON.parse(readFileSync(lock)).packages[""].version).toBe("3.5.101");
  const before = readFileSync(source);
  const invalid = JSON.parse(readFileSync(lock));
  invalid.name = "inconsistent";
  writeFileSync(lock, JSON.stringify(invalid));
  expect(() => versionCommand(["next"], root)).toThrow();
  expect(readFileSync(source)).toEqual(before);
  expect(JSON.parse(readFileSync(lock))).toEqual(invalid);
});
test("isolated clean respects versions, user files and symlinks", () => {
  const root = temp(),
    outside = temp(),
    tag = product().tag;
  const module = pathToFileURL(resolve("scripts/outputs.mjs")).href;
  const run = (code) =>
    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", "import {register,clean} from " + JSON.stringify(module) + ";" + code],
      { cwd: root, stdio: "pipe" },
    );
  const add = (kind, name, file) => {
    const dir = join(root, kind, name);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, file);
    writeFileSync(path, "generated");
    run("register('" + kind + "','" + name + "')");
    return path;
  };
  const old = add("release", "v99.3.12", "build-info.json");
  const current = add("release", tag, "build-info.json");
  const page = add("dist", "onedir", "index.html");
  const user = join(root, "dist", "notes.txt");
  writeFileSync(user, "keep");
  run("clean()");
  expect([page, current, old, user].map((f) => existsSync(f))).toEqual([false, false, true, true]);
  run("clean(true)");
  expect(existsSync(old)).toBe(false);
  const other = add("dist", "onefile", "mml-manager.html");
  writeFileSync(other, "user edit");
  expect(() => run("clean(true)")).toThrow();
  expect(readFileSync(other, "utf8")).toBe("user edit");
  writeFileSync(join(outside, "index.html"), "external");
  symlinkSync(outside, join(root, "dist", "onedir"), "junction");
  expect(() => run("clean()")).toThrow();
  expect(readFileSync(join(outside, "index.html"), "utf8")).toBe("external");
  expect(readFileSync(user, "utf8")).toBe("keep");
});
const main = "refs/heads/main",
  odd = "2.0.11",
  even = "2.0.12";
test.each([
  ["push", main, even, true, true, "pages"],
  ["push", main, odd, true, true, "pages"],
  ["push", "refs/heads/feature", even, true, false, "none"],
  ["push", "refs/heads/gh-pages", even, true, false, "none"],
  ["push", "refs/tags/v" + odd, odd, true, true, "prerelease"],
  ["push", "refs/tags/v" + even, even, true, true, "stable"],
  ["push", "refs/tags/v" + even, even, true, false, "none"],
  ["push", "refs/tags/v" + even, odd, true, true, "none"],
  ["push", "refs/tags/v02.0.12", even, true, true, "none"],
  ["push", "refs/tags/legacy-python-v" + even, even, true, true, "none"],
  ["pull_request", main, even, true, true, "none"],
  ["workflow_dispatch", main, even, true, true, "none"],
  ["workflow_dispatch", "refs/tags/v" + even, even, true, true, "none"],
  ["push", main, even, false, true, "none"],
  ["push", "refs/tags/v" + odd, odd, false, true, "none"],
])("event %s %s version %s passed %s on main %s -> %s", (event, ref, version, passed, onMain, action) => {
  expect(decide(event, ref, version, passed, onMain)).toBe(action);
});
test("workflows share CI and only publishing jobs have write permissions", () => {
  const [ci, pages, release] = ["ci", "deploy", "release"].map((name) =>
    parse(readFileSync(".github/workflows/" + name + ".yml", "utf8")),
  );
  expect(ci.on.pull_request.branches).toEqual(["main", "dev"]);
  expect(ci.on).toHaveProperty("workflow_dispatch");
  expect(ci.jobs.verify.steps.some((s) => s.run === "bash run.sh release")).toBe(true);
  for (const workflow of [ci, pages, release]) expect(workflow.permissions).toEqual({ contents: "read" });
  expect(pages.on.push.branches).toEqual(["main", "dev"]);
  expect(pages.jobs.deploy.concurrency).toEqual({ group: "pages-snapshot", queue: "max" });
  expect(release.on.push.tags).toEqual(["v[0-9]+.[0-9]+.[0-9]+"]);
  for (const wf of [pages, release]) expect(wf.jobs.ci.uses).toBe("./.github/workflows/ci.yml");
  expect(pages.jobs.deploy.needs).toBe("ci");
  expect(release.jobs.publish.needs).toEqual(["ci", "cli"]);
  expect(release.jobs.cli.strategy.matrix.include).toHaveLength(5);
  expect(decide("push", "refs/tags/v" + odd, odd, true, false)).toBe("none");
  expect(decide("push", "refs/heads/dev", even, true, false)).toBe("pages");
});
test("beta/stable use numeric maximum including historical tags, sync only repairs lock", () => {
  const root = temp();
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "-b", "main");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app", version: "1.2.5" }));
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({ name: "app", version: "1.2.1", packages: { "": { version: "1.2.1" } } }),
  );
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "test: fixture");
  for (const t of ["1.2.8", "v1.2.10", "legacy-python-v99.1.1"]) git("tag", t);
  const run = (...args) => versionCommand(args, root).version;
  expect(() => run("check")).toThrow();
  expect(run("sync")).toBe("1.2.5");
  expect(() => run("set", "1.2.10")).toThrow();
  expect(run("beta")).toBe("1.2.11");
  expect(run("beta")).toBe("1.2.13");
  expect(run("stable")).toBe("1.2.14");
  expect(run("stable")).toBe("1.2.16");
  git("tag", "v1.3.0");
  expect(() => run("beta")).toThrow();
});
test("Pages preserves only the confirmed opposite environment", () => {
  const root = temp();
  const make = (id) => {
    const dir = join(root, id);
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "index.html"), "<html lang='zh'>" + id);
    writeFileSync(join(dir, "assets", id + ".js"), id);
    return dir;
  };
  const first = join(root, "first"),
    second = join(root, "second"),
    third = join(root, "third");
  assemble(make("live"), make("beta"), first, "dev");
  assemble(first, make("stable"), second, "main");
  assemble(second, make("new"), third, "dev");
  const html = (dir) => readFileSync(join(dir, "index.html"), "utf8");
  expect(html(first)).toBe("<html lang='zh'>live");
  expect(html(join(second, "dev"))).toContain('data-environment="development"');
  expect(html(third)).toBe(html(second));
  expect(existsSync(join(third, "dev/assets/beta.js"))).toBe(false);
  expect(existsSync(join(third, "assets/stable.js"))).toBe(true);
  expect(() => assemble(second, first, third, "feature/x")).toThrow();
});

test("runner defaults to help and installs missing dependencies once before build", ({ onTestFinished }) => {
  const root = temp();
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  for (const file of ["run.mjs", "version.ts", "outputs.mjs"])
    writeFileSync(join(root, "scripts", file), readFileSync(join("scripts", file)));
  const pkg = { type: "module", name: "fixture", version: "1.0.0", devDependencies: { vite: "file:stub" } };
  writeFileSync(join(root, "package.json"), JSON.stringify(pkg));
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      name: pkg.name,
      version: pkg.version,
      lockfileVersion: 3,
      packages: {
        "": pkg,
        stub: { name: "vite", version: "1.0.0", dev: true },
        "node_modules/vite": { resolved: "stub", link: true },
      },
    }),
  );
  mkdirSync(join(root, "stub"));
  writeFileSync(
    join(root, "stub/package.json"),
    JSON.stringify({ name: "vite", version: "1.0.0", type: "module", exports: "./index.js" }),
  );
  writeFileSync(
    join(root, "stub/index.js"),
    'export const createServer = () => ({ listen: () => ({ printUrls: () => console.log("started") }) });',
  );
  writeFileSync(join(root, "scripts/build.mjs"), 'import "vite"; export const compile = () => console.log("built");');
  const run = (...args) =>
    execFileSync(process.execPath, ["scripts/run.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, npm_config_offline: "true", npm_config_omit: "dev" },
    });
  const help = run("help");
  const runner = process.platform === "win32" ? ".\\run.ps1" : "bash run.sh";
  const lines = help.split(/\r?\n/).map((line) => line.trim());
  for (const cmd of ["help", "-h", "--help", "build", "build --onedir", "build --onefile", "build --all"]) {
    expect(lines.filter((line) => line.startsWith(runner + " " + cmd + "  ")).length).toBe(1);
  }
  for (const cmd of ["next", "beta", "stable"]) {
    expect(lines.filter((line) => line.startsWith(runner + " version " + cmd + "  ")).length).toBe(1);
  }
  expect(run()).toBe(help);
  expect(run("-h")).toBe(help);
  expect(run("--help")).toBe(help);
  run("version", "check");
  expect(existsSync(join(root, "node_modules"))).toBe(false);
  expect(run("build")).toContain("built");
  expect(run("build").trim()).toBe("built");
  expect(run("dev").trim()).toBe("started");
}, 15000);
