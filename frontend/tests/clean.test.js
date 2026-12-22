import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import * as fs from "node:fs";
import { resolve, dirname } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { root } from "../mode.mjs";
import { scanSensitiveTree } from "../../scripts/release.mjs";

function seedTempWorkspace(version = "0.1.6-rc.1") {
  const dir = fs.mkdtempSync(resolve(tmpdir(), "mml-clean-"));
  const dest = (name) => resolve(dir, name);
  const write = (name, value) => {
    fs.mkdirSync(dirname(dest(name)), { recursive: true });
    fs.writeFileSync(dest(name), value);
  };
  for (const path of [
    "scripts/run.mjs",
    "scripts/build.mjs",
    "scripts/release.mjs",
    "scripts/version.mjs",
    "frontend/mode.mjs",
    "frontend/single-file.js",
  ]) {
    write(path, fs.readFileSync(resolve(root, path)));
  }
  write("VERSION", `${version}\n`);
  write("frontend/package.json", JSON.stringify({ name: "mml-manager-frontend", version }, null, 2) + "\n");
  write(
    "frontend/package-lock.json",
    JSON.stringify(
      {
        name: "mml-manager-frontend",
        version,
        lockfileVersion: 3,
        packages: { "": { name: "mml-manager-frontend", version } },
      },
      null,
      2,
    ) + "\n",
  );
  write("backend/pyproject.toml", `[project]\nname = "mml-manager"\nversion = "${version}"\n`);
  write("backend/src/app/_version.py", `__version__ = "${version}"\n`);
  write("CHANGELOG.md", `## ${version}\n\n- RC\n\n# 0.1.4\n\n- History\n`);
  return { dir, dest, write };
}

test("clean removes only current VERSION managed archive on --all, preserving historical releases, user data and linked paths", () => {
  const currentVersion = "0.1.6-rc.1";
  const { dir, dest, write } = seedTempWorkspace(currentVersion);
  const hash = (raw) => createHash("sha256").update(raw).digest("hex");

  const writeVerifiedArchive = (base, ver) => {
    const entries = {
      "CHANGELOG.md": `## ${ver}\n`,
      [`mml-manager-${ver}-standalone.html`]: `<html>${ver}</html>`,
    };
    for (const [name, value] of Object.entries(entries)) {
      write(`${base}/${name}`, value);
    }
    const sums = Object.entries(entries)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => `${hash(value)}  ${name}\n`)
      .join("");
    write(`${base}/SHA256SUMS`, sums);
  };

  try {
    const run = (...args) =>
      execFileSync(process.execPath, ["scripts/run.mjs", ...args], {
        cwd: dir,
        stdio: "pipe",
      });

    const keep = [
      "data/work.db",
      "data/.env",
      ".env",
      "logs/test.log",
      "dist/standalone/user.mmlproj",
      "release/v1.0.0/private.mmlpack",
      "packages/unknown/secret",
    ];
    for (const path of keep) write(path, "keep");

    const page = "dist/standalone/index.html";
    write(page, "generated");
    write(".mml-output/standalone.json", JSON.stringify({ [page]: hash("generated") }));

    // Managed packages + current prerelease archive + historical v0.1.4 & v2.0.0 archives
    writeVerifiedArchive("packages/standalone", currentVersion);
    writeVerifiedArchive(`release/prerelease/v${currentVersion}`, currentVersion);
    writeVerifiedArchive("release/v0.1.4", "0.1.4");
    writeVerifiedArchive("release/v2.0.0", "2.0.0");

    let linked = false;
    try {
      fs.symlinkSync(dest("data"), dest("packages/server"), "junction");
      linked = true;
    } catch (e) {
      if (e.code !== "EPERM" || process.env.CI) throw e;
      console.warn("Junction creation denied. Run the link check outside the sandbox.");
    }

    const helpText = run("help").toString();
    assert.match(helpText, /release --all/);
    assert.match(helpText, /version \[subcommand\]/);

    assert.ok(fs.existsSync(dest(page)));
    run("clean");
    assert.ok(!fs.existsSync(dest(page)));
    assert.ok(!fs.existsSync(dest("packages/standalone")));
    // clean without --all must preserve current release archive too
    assert.ok(fs.existsSync(dest(`release/prerelease/v${currentVersion}`)));
    assert.ok(fs.existsSync(dest("release/v0.1.4")));
    assert.ok(fs.existsSync(dest("release/v2.0.0")));

    run("clean", "--all");
    // Current VERSION archive is removed, historical releases MUST remain untouched!
    assert.ok(!fs.existsSync(dest(`release/prerelease/v${currentVersion}`)));
    assert.ok(fs.existsSync(dest("release/v0.1.4")));
    assert.ok(fs.existsSync(dest("release/v2.0.0")));

    if (linked) assert.ok(fs.lstatSync(dest("packages/server")).isSymbolicLink());
    for (const path of keep) {
      assert.equal(fs.readFileSync(dest(path), "utf8"), "keep");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("release --all fails explicitly when cross-platform artifacts are missing and assembles LF SHA256SUMS when complete", () => {
  const ver = "0.1.6-rc.1";
  const { dir, dest, write } = seedTempWorkspace(ver);
  const hash = (raw) => createHash("sha256").update(raw).digest("hex");
  try {
    const run = (...args) =>
      spawnSync(process.execPath, ["scripts/run.mjs", ...args], {
        cwd: dir,
        encoding: "utf8",
      });

    // Missing all platform files -> explicit non-zero failure naming missing artifacts
    const missingAll = run("release", "--all");
    assert.notEqual(missingAll.status, 0);
    assert.match(missingAll.stderr, /missing artifact\(s\)/);
    assert.match(missingAll.stderr, /linux-x64\.tar\.gz/);

    // Stage complete valid matrix with valid standalone HTML
    const validHtml = `<html data-mml-storage="file" data-mml-version="${ver}"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><style>body{}</style></head><body><script>console.log(1)</script></body></html>`;
    const winZip = "PK-win-archive";
    const linuxTar = "GZ-linux-archive";
    write(`matrix/win32/mml-manager-${ver}-windows-x64.zip`, winZip);
    write("matrix/win32/SHA256SUMS", `${hash(winZip)}  mml-manager-${ver}-windows-x64.zip\n`);
    write(`matrix/linux/mml-manager-${ver}-linux-x64.tar.gz`, linuxTar);
    write(`matrix/linux/mml-manager-${ver}-standalone.html`, validHtml);
    write(
      "matrix/linux/SHA256SUMS",
      [
        `${hash(linuxTar)}  mml-manager-${ver}-linux-x64.tar.gz\n`,
        `${hash(validHtml)}  mml-manager-${ver}-standalone.html\n`,
      ].join(""),
    );

    const assembled = run("release", "--all", "./matrix");
    assert.equal(assembled.status, 0, assembled.stderr);

    const outDir = dest(`release/prerelease/v${ver}`);
    const sumsRaw = fs.readFileSync(resolve(outDir, "SHA256SUMS"), "utf8");
    assert.ok(!sumsRaw.includes("\r"), "SHA256SUMS must use LF newlines");
    assert.deepEqual(fs.readdirSync(outDir).sort(), [
      "CHANGELOG.md",
      "SHA256SUMS",
      `mml-manager-${ver}-linux-x64.tar.gz`,
      `mml-manager-${ver}-standalone.html`,
      `mml-manager-${ver}-windows-x64.zip`,
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sensitive and business data scanner blocks .env, databases, user projects, node_modules, .venv and data/* while allowing .env.example and data/.gitkeep", () => {
  const dir = fs.mkdtempSync(resolve(tmpdir(), "mml-scan-"));
  const write = (rel, content = "x") => {
    const full = resolve(dir, rel);
    fs.mkdirSync(dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  try {
    write(".env.example", "APP_MODE=server\n");
    write("data/.gitkeep", "");
    assert.doesNotThrow(() => scanSensitiveTree(dir, "safe-stage"));

    for (const forbidden of [
      ".env",
      ".env.production",
      "app.db",
      "work.sqlite3",
      "demo.mmlproj",
      "demo.mmlpack",
      "node_modules/pkg/index.js",
      ".venv/pyvenv.cfg",
      "data/mml_config.db",
      "data/customer.mml",
    ]) {
      const sub = fs.mkdtempSync(resolve(tmpdir(), "mml-scan-bad-"));
      try {
        const full = resolve(sub, forbidden);
        fs.mkdirSync(dirname(full), { recursive: true });
        fs.writeFileSync(full, "secret");
        assert.throws(() => scanSensitiveTree(sub, "bad-stage"));
      } finally {
        fs.rmSync(sub, { recursive: true, force: true });
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
