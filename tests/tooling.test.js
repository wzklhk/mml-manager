import { test, expect } from "vitest";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, symlinkSync, mkdirSync } from "node:fs";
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
  ["push", main, odd, true, true, "none"],
  ["push", "refs/heads/feature", even, true, false, "none"],
  ["push", "refs/heads/gh-pages", even, true, false, "none"],
  ["push", "refs/tags/v" + odd, odd, true, false, "prerelease"],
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
  const [ci, pages, release] = ["ci", "pages", "release"].map((name) =>
    parse(readFileSync(".github/workflows/" + name + ".yml", "utf8")),
  );
  expect(ci.on.push["branches-ignore"]).toEqual(["main", "gh-pages"]);
  expect(ci.on).toHaveProperty("pull_request");
  expect(ci.jobs.verify.steps.some((s) => s.run === "bash run.sh release")).toBe(true);
  for (const workflow of [ci, pages, release]) {
    expect(workflow.on).not.toHaveProperty("workflow_dispatch");
    expect(workflow.permissions).toEqual({ contents: "read" });
  }
  expect(pages.on.push.branches).toEqual(["main"]);
  expect(release.on.push.tags).toEqual(["v[0-9]+.[0-9]+.[0-9]+"]);
  for (const wf of [pages, release]) expect(wf.jobs.ci.uses).toBe("./.github/workflows/ci.yml");
  expect(pages.jobs.deploy.needs).toContain("ci");
  expect(release.jobs.publish.needs).toBe("ci");
});
