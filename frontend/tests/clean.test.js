import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import * as fs from "node:fs";
import { resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { root } from "../mode.mjs";

test("clean only removes verified builds, --all preserves unknown data and linked paths", () => {
  const dir = fs.mkdtempSync(resolve(tmpdir(), "mml-clean-"));
  const dest = (name) => resolve(dir, name);
  const write = (name, value) => {
    fs.mkdirSync(dirname(dest(name)), { recursive: true });
    fs.writeFileSync(dest(name), value);
  };
  const hash = (raw) => createHash("sha256").update(raw).digest("hex");
  try {
    for (const path of [
      "scripts/run.mjs",
      "scripts/release.mjs",
      "frontend/mode.mjs",
      "frontend/single-file.js",
      "frontend/package.json",
    ])
      write(path, fs.readFileSync(resolve(root, path)));
    const run = (...args) => execFileSync(process.execPath, ["scripts/run.mjs", ...args], { cwd: dir, stdio: "pipe" });
    const keep = [
      "data/work.db",
      "data/.env",
      "logs/test.log",
      "dist/standalone/user.mmlproj",
      "release/v1.0.0/private.mmlpack",
      "packages/unknown/secret",
    ];
    for (const path of keep) write(path, "keep");
    const page = "dist/standalone/index.html";
    write(page, "generated");
    write(".mml-output/standalone.json", JSON.stringify({ [page]: hash("generated") }));
    const files = ["CHANGELOG.md", "mml-manager-1.0.0-standalone.html"];
    const manifest = JSON.stringify({ tool: "mml-manager", version: "1.0.0", files });
    for (const base of ["packages/standalone", "release/v1.0.0", "release/v2.0.0"]) {
      const content = { "manifest.json": manifest, [files[0]]: "changelog", [files[1]]: "generated" };
      for (const [name, value] of Object.entries(content)) write(base + "/" + name, value);
      write(
        base + "/SHA256SUMS",
        Object.entries(content)
          .map(([name, value]) => hash(value) + "  " + name + "\n")
          .join(""),
      );
    }
    let linked = false;
    try {
      fs.symlinkSync(dest("data"), dest("packages/server"), "junction");
      linked = true;
    } catch (e) {
      if (e.code !== "EPERM" || process.env.CI) throw e;
      console.warn("Junction creation denied. Run the link check outside the sandbox.");
    }
    assert.match(run("help").toString(), /release --all/);
    assert.ok(fs.existsSync(dest(page)));
    run("clean");
    assert.ok(!fs.existsSync(dest(page)));
    assert.ok(!fs.existsSync(dest("packages/standalone")));
    assert.ok(fs.existsSync(dest("release/v2.0.0")));
    run("clean", "--all");
    assert.ok(!fs.existsSync(dest("release/v2.0.0")));
    if (linked) assert.ok(fs.lstatSync(dest("packages/server")).isSymbolicLink());
    for (const path of keep) assert.equal(fs.readFileSync(dest(path), "utf8"), "keep");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
