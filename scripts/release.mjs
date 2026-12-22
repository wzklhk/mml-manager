import * as fs from "node:fs";
import { resolve, dirname, relative, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { root } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";

const read = (path) => fs.readFileSync(path, "utf8");
const hash = (path) =>
  createHash("sha256").update(fs.readFileSync(path)).digest("hex");
const version = JSON.parse(
  read(resolve(root, "frontend/package.json")),
).version;
const stem = "mml-manager-" + version + "-";
const targets = { win32: "windows-x64.zip", linux: "linux-x64.tar.gz" };
const standalone = stem + "standalone.html";
const native = stem + targets[process.platform];
const allowed =
  /^(?:mml-manager-\d+\.\d+\.\d+-(?:windows-x64\.zip|linux-x64\.tar\.gz|standalone\.html)|CHANGELOG\.md|manifest\.json|SHA256SUMS)$/;
const owner = ".mml-output";

function safe(base, path) {
  const rel = relative(base, path);
  if (!rel || rel.startsWith("..") || resolve(base, rel) !== path)
    throw Error("Unsafe output path");
  let cursor = base;
  for (const part of rel.split(sep)) {
    cursor = resolve(cursor, part);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (
      stat &&
      (stat.isSymbolicLink() ||
        (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)))
    )
      throw Error("Unsafe output link: " + cursor);
  }
}
function inventory(dir) {
  const sums = read(resolve(dir, "SHA256SUMS"));
  const files = new Set();
  for (const line of sums.trim().split("\n")) {
    const [expected, name] = line.split("  ");
    if (!allowed.test(name) || name === "SHA256SUMS" || files.has(name))
      throw Error("Unexpected filename");
    const path = resolve(dir, name);
    safe(dir, path);
    if (hash(path) !== expected) throw Error("Checksum mismatch: " + name);
    files.add(name);
  }
  if (!files.has("manifest.json") || !files.has("CHANGELOG.md"))
    throw Error("Incomplete archive");
  const info = JSON.parse(read(resolve(dir, "manifest.json")));
  if (
    info.tool !== "mml-manager" ||
    !Array.isArray(info.files) ||
    info.files.length !== files.size - 1 ||
    new Set(info.files).size !== info.files.length ||
    info.files.includes("manifest.json") ||
    !info.files.every((name) => files.has(name))
  )
    throw Error("Invalid manifest");
  return info;
}

function managed(dir) {
  safe(root, dir);
  safe(root, resolve(dir, "SHA256SUMS"));
  const info = inventory(dir);
  if (fs.readdirSync(dir).length !== info.files.length + 2)
    throw Error("Unknown files in " + dir);
  return [...info.files, "manifest.json", "SHA256SUMS"];
}
function remove(dir) {
  for (const name of managed(dir)) fs.unlinkSync(resolve(dir, name));
  fs.rmdirSync(dir);
}
const buildPath =
  /^(?:dist\/standalone\/index\.html|backend\/src\/app\/static\/(?:index\.html|favicon\.svg|icons\.svg|assets\/[\w.-]+\.(?:js|css|svg|woff2?)))$/;
export function recordBuild(out) {
  const path = resolve(
    root,
    owner,
    out.endsWith("static") ? "server.json" : "standalone.json",
  );
  safe(root, path);
  fs.mkdirSync(dirname(path), { recursive: true });
  const files = {};
  for (const name of fs.readdirSync(out, { recursive: true })) {
    const file = resolve(out, name);
    const rel = relative(root, file).split(sep).join("/");
    if (buildPath.test(rel)) {
      safe(root, file);
      files[rel] = hash(file);
    }
  }
  fs.writeFileSync(path, JSON.stringify(files));
}
export function clean(all) {
  for (const type of ["standalone", "server"]) {
    const path = resolve(root, owner, type + ".json");
    safe(root, path);
    if (!fs.existsSync(path)) continue;
    for (const [rel, digest] of Object.entries(JSON.parse(read(path)))) {
      if (!buildPath.test(rel)) throw Error("Invalid build record");
      const file = resolve(root, rel);
      safe(root, file);
      if (fs.existsSync(file) && hash(file) === digest) fs.unlinkSync(file);
    }
    fs.unlinkSync(path);
  }
  for (const parent of all ? ["packages", "release"] : ["packages"]) {
    const dir = resolve(root, parent);
    safe(root, dir);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (
        !(
          parent === "packages" ? /^(server|standalone)$/ : /^v\d+\.\d+\.\d+$/
        ).test(name)
      )
        continue;
      const path = resolve(dir, name);
      try {
        remove(path);
      } catch (e) {
        console.warn("Preserved", path, e.message);
      }
    }
  }
}
export function release({ command, target, matrix, run, python }) {
  if (
    !/^\d+\.\d+\.\d+$/.test(version) ||
    read(resolve(root, "backend/pyproject.toml")).match(
      /^version = "(.+)"$/m,
    )?.[1] !== version ||
    JSON.parse(read(resolve(root, "frontend/package-lock.json"))).version !==
      version
  )
    throw Error("Version mismatch");
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const sha = git("rev-parse", "HEAD");
  const full = command === "release";
  const dest = resolve(
    root,
    full ? "release/v" + version : "packages/" + target,
  );
  const tmp = dest + ".stage-" + randomUUID();
  safe(root, dest);
  if (fs.existsSync(dest)) managed(dest);
  const files = ["CHANGELOG.md"];
  const platforms = [];
  if (matrix) {
    for (const [platform, suffix] of Object.entries(targets)) {
      const dir = resolve(matrix, platform);
      if (!fs.existsSync(dir))
        throw Error(
          "Missing " +
            suffix +
            ". Download both artifacts from the manual Offline release workflow into win32/ and linux/.",
        );
      safe(resolve(matrix), resolve(dir, "SHA256SUMS"));
      const info = inventory(dir);
      if (
        info.sha !== sha ||
        info.version !== version ||
        info.dirty ||
        info.platforms.join() !== platform ||
        !info.files.includes(stem + suffix) ||
        !info.files.includes(standalone)
      )
        throw Error("Matrix mismatch: " + platform);
      platforms.push(platform);
    }
  } else if (full) {
    delete process.env.MML_TEST_HTML;
    process.env.VITE_API_BASE_URL = "";
    for (const mode of ["server", "standalone"]) {
      process.env.APP_MODE = mode;
      process.env.STANDALONE_STORAGE = mode === "server" ? "file" : "indexeddb";
      run(root, process.execPath, "scripts/run.mjs", "test");
    }
    process.env.STANDALONE_STORAGE = "file";
  }
  fs.mkdirSync(tmp, { recursive: true });
  const copy = (source, name) => {
    fs.copyFileSync(source, resolve(tmp, name));
    files.push(name);
  };
  try {
    fs.copyFileSync(
      resolve(root, "CHANGELOG.md"),
      resolve(tmp, "CHANGELOG.md"),
    );
    if (matrix) {
      for (const [platform, suffix] of Object.entries(targets))
        copy(resolve(matrix, platform, stem + suffix), stem + suffix);
      copy(resolve(matrix, "linux", standalone), standalone);
      verify(read(resolve(tmp, standalone)), "file");
    } else {
      platforms.push(process.platform);
      const build = (mode) => {
        process.env.APP_MODE = mode;
        process.env.VITE_API_BASE_URL = "";
        run(root, process.execPath, "scripts/run.mjs", "build");
      };
      if (full || target === "standalone") {
        build("standalone");
        copy(resolve(root, "dist/standalone/index.html"), standalone);
        if (full) {
          process.env.MML_TEST_HTML = resolve(tmp, standalone);
          run(root, process.execPath, "frontend/tests/browser.mjs");
        }
      }
      if (full || target === "server") {
        if (!targets[process.platform] || process.arch !== "x64")
          throw Error("Requires Windows/Linux x64");
        build("server");
        const py = python();
        if (full) run(root, py, "backend/tests/server_browser.py");
        if (
          !fs.existsSync(
            resolve(
              root,
              "backend/.venv",
              process.platform === "win32"
                ? "Scripts/pyinstaller.exe"
                : "bin/pyinstaller",
            ),
          )
        )
          run(root, py, "-m", "pip", "install", "pyinstaller>=6.11,<7");
        run(
          root,
          py,
          "scripts/package_server.py",
          resolve(tmp, native),
          resolve(root, "backend/src/app/static"),
        );
        files.push(native);
      }
    }
    const dirty = Boolean(git("status", "--porcelain"));
    fs.writeFileSync(
      resolve(tmp, "manifest.json"),
      JSON.stringify(
        { tool: "mml-manager", version, sha, dirty, platforms, files },
        null,
        2,
      ) + "\n",
    );
    fs.writeFileSync(
      resolve(tmp, "SHA256SUMS"),
      [...files, "manifest.json"]
        .sort()
        .map((name) => hash(resolve(tmp, name)) + "  " + name + "\n")
        .join(""),
    );
    managed(tmp);
    const old = dest + ".old-" + randomUUID();
    if (fs.existsSync(dest)) fs.renameSync(dest, old);
    try {
      fs.renameSync(tmp, dest);
    } catch (e) {
      if (fs.existsSync(old)) fs.renameSync(old, dest);
      throw e;
    }
    if (fs.existsSync(old)) remove(old);
    console.log(dest, platforms, files);
  } finally {
    if (fs.existsSync(tmp)) {
      for (const name of fs.readdirSync(tmp)) {
        if (!allowed.test(name)) continue;
        safe(root, resolve(tmp, name));
        fs.unlinkSync(resolve(tmp, name));
      }
      if (!fs.readdirSync(tmp).length) fs.rmdirSync(tmp);
    }
  }
}
