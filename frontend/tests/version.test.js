import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "../mode.mjs";
import { parseSemVer, releaseRelativeDir, checkChangelog } from "../../scripts/version.mjs";

function makeTempRepo(initialVersion = "0.1.6") {
  const dir = fs.mkdtempSync(resolve(tmpdir(), "mml-version-"));
  const write = (rel, content) => {
    const full = resolve(dir, rel);
    fs.mkdirSync(dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };

  write("VERSION", `${initialVersion}\n`);
  write(
    "frontend/package.json",
    JSON.stringify(
      {
        name: "mml-manager-frontend",
        version: initialVersion,
        private: true,
        dependencies: { vue: "^3.5.13", axios: "^0.27.2" },
      },
      null,
      2,
    ) + "\n",
  );
  write(
    "frontend/package-lock.json",
    JSON.stringify(
      {
        name: "mml-manager-frontend",
        version: initialVersion,
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": {
            name: "mml-manager-frontend",
            version: initialVersion,
            dependencies: { vue: "^3.5.13" },
          },
          "node_modules/duplexer2": {
            version: "0.1.4",
            resolved: "https://registry.npmjs.org/duplexer2/-/duplexer2-0.1.4.tgz",
          },
          "node_modules/vue": {
            version: "3.5.13",
            integrity: "sha512-example",
          },
        },
      },
      null,
      2,
    ) + "\n",
  );
  write(
    "backend/pyproject.toml",
    [
      "[tool.black]",
      "line-length = 120",
      'target-version = ["py310"]',
      "",
      "[project]",
      'name = "mml-manager"',
      `version = "${initialVersion}"`,
      'requires-python = ">=3.10"',
      "",
    ].join("\n"),
  );
  write(
    "backend/src/app/_version.py",
    `# -*- coding: utf-8 -*-\n"""Application SemVer managed by scripts/version.mjs."""\n\n__version__ = "${initialVersion}"\n`,
  );
  // Seed independent domain version files to ensure version CLI never mutates them.
  write("docs/schemas/project.schema.json", '{"version":{"const":2}}\n');
  write("shared/projects/v1.mmlproj", '{"format":"mml-manager","version":1}\n');
  write("shared/contracts/model.json", '{"template":{"model_info":{"model_version":"1.0.0"}}}\n');
  write("backend/src/app/migrations/runner.py", 'MIGRATIONS = ((1, "v1"), (2, "v2"))\n');
  write("docs/API_CONTRACT.md", "Prefix: /api\n");

  const cliPath = resolve(root, "scripts/version.mjs");
  const runCli = (...args) =>
    spawnSync(process.execPath, [cliPath, ...args], {
      cwd: dir,
      encoding: "utf8",
    });

  // Also copy scripts/version.mjs into dir/scripts/version.mjs so defaultRoot points to dir!
  write("scripts/version.mjs", fs.readFileSync(cliPath, "utf8"));
  const runLocal = (...args) =>
    spawnSync(process.execPath, [resolve(dir, "scripts/version.mjs"), ...args], {
      cwd: dir,
      encoding: "utf8",
    });

  return { dir, write, runCli, runLocal };
}

test("SemVer validation, release directories and CHANGELOG heading matching", () => {
  assert.equal(parseSemVer("0.1.6").isPrerelease, false);
  assert.equal(parseSemVer("0.1.6-rc.1").channel, "rc");
  assert.equal(parseSemVer("0.1.6-rc.12").serial, 12);
  assert.equal(releaseRelativeDir("0.1.6"), "release/v0.1.6");
  assert.equal(releaseRelativeDir("0.1.6-rc.1"), "release/prerelease/v0.1.6-rc.1");

  for (const invalid of ["v0.1.6", "01.1.6", "0.1.6-rc.0", "0.1.6-rc.01", "0.1.6-dev.1", "0.1.6+build1", "0.1", ""]) {
    assert.throws(() => parseSemVer(invalid));
  }

  const { dir, write } = makeTempRepo("0.1.6-rc.1");
  try {
    write("CHANGELOG.md", "## 0.1.6-rc.1\n\n- RC draft\n\n# 0.1.4\n\n- Legacy\n");
    assert.doesNotThrow(() => checkChangelog("0.1.6-rc.1", dir));
    assert.doesNotThrow(() => checkChangelog("0.1.4", dir));
    // Must not falsely match 0.1.6 against 0.1.6-rc.1!
    assert.throws(() => checkChangelog("0.1.6", dir), /0\.1\.6/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("version state machine: patch/minor/major, alpha->beta->rc, stable, rollback rejection, lockfile & independent version isolation", () => {
  const { dir, runLocal } = makeTempRepo("0.1.6");
  try {
    const beforeLock = JSON.parse(fs.readFileSync(resolve(dir, "frontend/package-lock.json"), "utf8"));
    const independentSnapshots = [
      "docs/schemas/project.schema.json",
      "shared/projects/v1.mmlproj",
      "shared/contracts/model.json",
      "backend/src/app/migrations/runner.py",
      "docs/API_CONTRACT.md",
    ].map((rel) => [rel, fs.readFileSync(resolve(dir, rel), "utf8")]);

    assert.equal(runLocal().stdout.trim(), "0.1.6");
    assert.equal(runLocal("check").status, 0);

    // Stable cannot run 'version stable'
    const badStable = runLocal("stable");
    assert.notEqual(badStable.status, 0);
    assert.match(badStable.stderr, /already a stable release/);

    // patch / minor / major transitions
    assert.equal(runLocal("next", "patch").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7");

    assert.equal(runLocal("set", "0.1.6").status, 0);
    assert.equal(runLocal("next", "minor").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.2.0");

    assert.equal(runLocal("set", "0.1.6").status, 0);
    assert.equal(runLocal("next", "major").status, 0);
    assert.equal(runLocal().stdout.trim(), "1.0.0");

    // Pre-release progression from 0.1.6 -> 0.1.7-alpha.1 -> alpha.2 -> beta.1 -> rc.1 -> stable 0.1.7
    assert.equal(runLocal("set", "0.1.6").status, 0);
    assert.equal(runLocal("next", "alpha").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7-alpha.1");

    assert.equal(runLocal("next", "alpha").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7-alpha.2");

    assert.equal(runLocal("next", "beta").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7-beta.1");

    // Reject beta -> alpha rollback
    const betaToAlpha = runLocal("next", "alpha");
    assert.notEqual(betaToAlpha.status, 0);
    assert.match(betaToAlpha.stderr, /rollback/);
    assert.equal(runLocal().stdout.trim(), "0.1.7-beta.1");

    assert.equal(runLocal("next", "rc").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7-rc.1");

    // Reject rc -> alpha and rc -> beta rollbacks
    for (const back of ["alpha", "beta"]) {
      const res = runLocal("next", back);
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /rollback/);
    }

    // Finalize pre-release to stable
    assert.equal(runLocal("stable").status, 0);
    assert.equal(runLocal().stdout.trim(), "0.1.7");
    assert.equal(runLocal("check").status, 0);

    // Verify package-lock.json updated both locations and touched zero dependencies
    const afterLock = JSON.parse(fs.readFileSync(resolve(dir, "frontend/package-lock.json"), "utf8"));
    assert.equal(afterLock.version, "0.1.7");
    assert.equal(afterLock.packages[""].version, "0.1.7");
    assert.deepEqual(afterLock.packages["node_modules/duplexer2"], beforeLock.packages["node_modules/duplexer2"]);
    assert.deepEqual(afterLock.packages["node_modules/vue"], beforeLock.packages["node_modules/vue"]);

    // Verify all 5 independent versions remained untouched
    for (const [rel, expectedContent] of independentSnapshots) {
      assert.equal(fs.readFileSync(resolve(dir, rel), "utf8"), expectedContent);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("version check blocks and pinpoints exact file, expected and actual version on any mismatch", () => {
  const { dir, write, runLocal } = makeTempRepo("0.1.6-rc.1");
  try {
    assert.equal(runLocal("check").status, 0);

    // Tamper only packages[""].version in package-lock.json
    const lockPath = resolve(dir, "frontend/package-lock.json");
    const originalLock = fs.readFileSync(lockPath, "utf8");
    const tamperedLock = JSON.parse(originalLock);
    tamperedLock.packages[""].version = "0.1.4";
    fs.writeFileSync(lockPath, JSON.stringify(tamperedLock, null, 2) + "\n", "utf8");

    const lockRes = runLocal("check");
    assert.notEqual(lockRes.status, 0);
    assert.match(lockRes.stderr, /frontend\/package-lock\.json \(packages\[""\]\.version\)/);
    assert.match(lockRes.stderr, /expected: 0\.1\.6-rc\.1/);
    assert.match(lockRes.stderr, /actual: 0\.1\.4/);
    fs.writeFileSync(lockPath, originalLock, "utf8");

    // Tamper backend/src/app/_version.py
    write("backend/src/app/_version.py", '__version__ = "0.1.5"\n');
    const pyRes = runLocal("check");
    assert.notEqual(pyRes.status, 0);
    assert.match(pyRes.stderr, /backend\/src\/app\/_version\.py/);
    assert.match(pyRes.stderr, /expected: 0\.1\.6-rc\.1/);
    assert.match(pyRes.stderr, /actual: 0\.1\.5/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("i18n zh.json and en.json keys stay strictly identical", () => {
  const collectKeys = (obj, prefix = "") =>
    Object.entries(obj).flatMap(([k, v]) => {
      const key = prefix ? `${prefix}.${k}` : k;
      return v && typeof v === "object" && !Array.isArray(v) ? collectKeys(v, key) : [key];
    });
  const zh = JSON.parse(fs.readFileSync(resolve(root, "frontend/src/i18n/zh.json"), "utf8"));
  const en = JSON.parse(fs.readFileSync(resolve(root, "frontend/src/i18n/en.json"), "utf8"));
  assert.deepEqual(collectKeys(zh).sort(), collectKeys(en).sort());
});
