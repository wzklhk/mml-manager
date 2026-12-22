import * as fs from "node:fs";
import { resolve, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { root as defaultRoot } from "../frontend/mode.mjs";
import { verify } from "../frontend/single-file.js";
import {
  checkVersion,
  checkChangelog,
  readVersion,
  releaseRelativeDir,
} from "./version.mjs";
import {
  OWNER_DIR,
  BUILD_PATH_RE,
  buildApp,
  defaultExec,
  fileSha256,
  recordBuild,
  safePath,
} from "./build.mjs";

export { recordBuild };

export const TARGET_ARCHIVES = {
  win32: "windows-x64.zip",
  linux: "linux-x64.tar.gz",
};

const DELIVERABLE_RE =
  /^(?:mml-manager-(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.[1-9]\d*)?-(?:windows-x64\.zip|linux-x64\.tar\.gz|standalone\.html)|CHANGELOG\.md|manifest\.json)$/;

const FORBIDDEN_DIRS = new Set(["node_modules", ".venv", "venv"]);
const FORBIDDEN_FILE_RE =
  /\.(?:db|sqlite\d*|sqlite(?:-wal|-shm|-journal)?|mmlproj|mmlpack|key|pem)$/i;

export function scanSensitiveTree(dirPath, label = dirPath) {
  if (!fs.existsSync(dirPath)) return;
  const walk = (current, insideData) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = resolve(current, entry.name);
      const rel = relative(dirPath, full).split(sep).join("/");
      const lstat = fs.lstatSync(full);
      if (lstat.isSymbolicLink()) {
        throw Error(`Unsafe symbolic link in ${label}: ${rel}`);
      }
      if (lstat.isDirectory()) {
        if (FORBIDDEN_DIRS.has(entry.name)) {
          throw Error(
            `Forbidden directory "${entry.name}" found in ${label}: ${rel}`,
          );
        }
        walk(full, insideData || entry.name === "data");
      } else {
        if (insideData && entry.name !== ".gitkeep") {
          throw Error(
            `Real business data file found under data/ in ${label}: ${rel}`,
          );
        }
        if (
          entry.name === ".env" ||
          (entry.name.startsWith(".env.") && entry.name !== ".env.example")
        ) {
          throw Error(`Sensitive environment file found in ${label}: ${rel}`);
        }
        if (FORBIDDEN_FILE_RE.test(entry.name)) {
          throw Error(
            `Sensitive or user project data found in ${label}: ${rel}`,
          );
        }
      }
    }
  };
  walk(dirPath, false);
}

export function writeSha256Sums(dir, fileNames) {
  const uniqueSorted = [...new Set(fileNames)].sort();
  const lines = uniqueSorted
    .map((name) => {
      if (name.includes("/") || name.includes("\\") || name === "SHA256SUMS") {
        throw Error(`Invalid SHA256SUMS entry name: ${name}`);
      }
      return `${fileSha256(resolve(dir, name))}  ${name}\n`;
    })
    .join("");
  fs.writeFileSync(resolve(dir, "SHA256SUMS"), lines, "utf8");
}

export function verifyManagedArchiveDir(dir, expectedVersion = null) {
  const sumsPath = resolve(dir, "SHA256SUMS");
  if (!fs.existsSync(sumsPath)) {
    throw Error(`Missing SHA256SUMS in ${dir}`);
  }
  const rawSums = fs.readFileSync(sumsPath, "utf8");
  if (rawSums.includes("\r")) {
    throw Error(`SHA256SUMS must use LF line endings in ${dir}`);
  }
  const trimmed = rawSums.trim();
  if (!trimmed) {
    throw Error(`Empty SHA256SUMS in ${dir}`);
  }
  const verifiedFiles = new Set();
  for (const line of trimmed.split("\n")) {
    const match = line.match(/^([a-f0-9]{64})  ([^\s/\\]+)$/);
    if (!match) {
      throw Error(`Malformed SHA256SUMS line in ${dir}: ${line}`);
    }
    const [, expectedHash, name] = match;
    if (!DELIVERABLE_RE.test(name) || verifiedFiles.has(name)) {
      throw Error(`Unexpected deliverable entry in ${dir}: ${name}`);
    }
    if (expectedVersion && name.startsWith("mml-manager-")) {
      const prefix = `mml-manager-${expectedVersion}-`;
      if (!name.startsWith(prefix)) {
        throw Error(
          `Version mismatch in archive file ${name}: expected prefix ${prefix}`,
        );
      }
    }
    const filePath = resolve(dir, name);
    safePath(dir, filePath);
    if (!fs.existsSync(filePath) || fileSha256(filePath) !== expectedHash) {
      throw Error(`Checksum mismatch for ${name} in ${dir}`);
    }
    verifiedFiles.add(name);
  }
  const actualEntries = fs.readdirSync(dir);
  if (actualEntries.length !== verifiedFiles.size + 1) {
    throw Error(`Unknown or unmanaged files present in ${dir}`);
  }
  return [...verifiedFiles, "SHA256SUMS"];
}

function removeManagedDir(baseRoot, dir, expectedVersion = null) {
  safePath(baseRoot, dir);
  safePath(baseRoot, resolve(dir, "SHA256SUMS"));
  const files = verifyManagedArchiveDir(dir, expectedVersion);
  for (const name of files) {
    fs.unlinkSync(resolve(dir, name));
  }
  fs.rmdirSync(dir);
}

export function clean(all = false, baseRoot = defaultRoot) {
  // 1. Remove recorded build outputs in dist/standalone and backend/src/app/static
  for (const type of ["standalone", "server"]) {
    const recordPath = resolve(baseRoot, OWNER_DIR, `${type}.json`);
    safePath(baseRoot, recordPath);
    if (!fs.existsSync(recordPath)) continue;
    const entries = JSON.parse(fs.readFileSync(recordPath, "utf8"));
    for (const [rel, digest] of Object.entries(entries)) {
      if (!BUILD_PATH_RE.test(rel)) {
        throw Error(`Invalid build record entry: ${rel}`);
      }
      const targetFile = resolve(baseRoot, rel);
      safePath(baseRoot, targetFile);
      if (fs.existsSync(targetFile) && fileSha256(targetFile) === digest) {
        fs.unlinkSync(targetFile);
      }
    }
    fs.unlinkSync(recordPath);
  }

  // 2. Remove managed packages/{standalone,server}
  const packagesDir = resolve(baseRoot, "packages");
  safePath(baseRoot, packagesDir);
  if (fs.existsSync(packagesDir)) {
    for (const name of fs.readdirSync(packagesDir)) {
      if (!/^(server|standalone)$/.test(name)) continue;
      const sub = resolve(packagesDir, name);
      try {
        removeManagedDir(baseRoot, sub);
      } catch (e) {
        console.warn("Preserved", sub, e.message);
      }
    }
  }

  // 3. clean --all: ONLY remove the current VERSION's managed release archive directory!
  if (all) {
    const currentVersion = readVersion(baseRoot);
    const relTarget = releaseRelativeDir(currentVersion);
    const releaseTarget = resolve(baseRoot, relTarget);
    if (fs.existsSync(releaseTarget)) {
      try {
        removeManagedDir(baseRoot, releaseTarget, currentVersion);
        const prereleaseParent = resolve(baseRoot, "release/prerelease");
        if (
          relTarget.startsWith("release/prerelease/") &&
          fs.existsSync(prereleaseParent) &&
          !fs.lstatSync(prereleaseParent).isSymbolicLink() &&
          fs.readdirSync(prereleaseParent).length === 0
        ) {
          fs.rmdirSync(prereleaseParent);
        }
      } catch (e) {
        console.warn("Preserved", releaseTarget, e.message);
      }
    }
  }
}

function swapManagedDir(baseRoot, tmpDir, destDir, expectedVersion) {
  safePath(baseRoot, destDir);
  if (fs.existsSync(destDir)) {
    verifyManagedArchiveDir(destDir, expectedVersion);
  }
  fs.mkdirSync(resolve(destDir, ".."), { recursive: true });
  verifyManagedArchiveDir(tmpDir, expectedVersion);
  const backupDir = `${destDir}.old-${randomUUID()}`;
  if (fs.existsSync(destDir)) {
    fs.renameSync(destDir, backupDir);
  }
  try {
    fs.renameSync(tmpDir, destDir);
  } catch (error) {
    if (fs.existsSync(backupDir)) fs.renameSync(backupDir, destDir);
    throw error;
  }
  if (fs.existsSync(backupDir)) {
    removeManagedDir(baseRoot, backupDir);
  }
}

function cleanupTempStage(baseRoot, tmpDir) {
  if (!fs.existsSync(tmpDir)) return;
  for (const name of fs.readdirSync(tmpDir)) {
    if (!DELIVERABLE_RE.test(name) && name !== "SHA256SUMS") continue;
    const p = resolve(tmpDir, name);
    safePath(baseRoot, p);
    fs.unlinkSync(p);
  }
  if (fs.readdirSync(tmpDir).length === 0) {
    fs.rmdirSync(tmpDir);
  }
}

function checkNoHistoricalTagOverwrite(version, baseRoot) {
  if (!fs.existsSync(resolve(baseRoot, ".git"))) return;
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: baseRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  let head = "";
  try {
    head = git("rev-parse", "HEAD");
  } catch {
    return;
  }
  for (const candidateTag of [`v${version}`, version]) {
    try {
      const taggedCommit = git(
        "rev-list",
        "-n",
        "1",
        `refs/tags/${candidateTag}`,
      );
      if (taggedCommit && taggedCommit !== head) {
        throw Error(
          `Refusing to overwrite existing Git tag "${candidateTag}" (points to ${taggedCommit.slice(0, 7)}, current HEAD is ${head.slice(0, 7)})`,
        );
      }
    } catch (error) {
      if (String(error.message).startsWith("Refusing to overwrite")) {
        throw error;
      }
    }
  }
}

function findArtifactCandidate(name, searchDirs) {
  for (const dir of searchDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const direct = resolve(dir, name);
    if (fs.existsSync(direct) && fs.lstatSync(direct).isFile()) {
      return direct;
    }
  }
  return null;
}

function packageSingleMode({
  mode,
  version,
  baseRoot,
  run,
  python,
  standaloneStorage = process.env.STANDALONE_STORAGE || "file",
}) {
  const stem = `mml-manager-${version}-`;
  const dest = resolve(baseRoot, "packages", mode);
  const tmp = `${dest}.stage-${randomUUID()}`;
  safePath(baseRoot, dest);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const files = [];
    if (mode === "standalone") {
      const artifactName = `${stem}standalone.html`;
      const env = {
        ...process.env,
        APP_MODE: "standalone",
        STANDALONE_STORAGE: standaloneStorage,
        VITE_API_BASE_URL: "",
      };
      const { page } = buildApp({
        env,
        baseRoot,
        execFn: (cwd, cmd, args, childEnv) =>
          childEnv === process.env
            ? run(cwd, cmd, ...args)
            : defaultExec(cwd, cmd, args, childEnv),
      });
      scanSensitiveTree(
        resolve(baseRoot, "dist/standalone"),
        "dist/standalone",
      );
      const targetFile = resolve(tmp, artifactName);
      fs.copyFileSync(page, targetFile);
      verify(fs.readFileSync(targetFile, "utf8"), standaloneStorage, version);
      files.push(artifactName);
    } else if (mode === "server") {
      if (!TARGET_ARCHIVES[process.platform] || process.arch !== "x64") {
        throw Error("Server packaging requires native Windows or Linux x64");
      }
      const artifactName = `${stem}${TARGET_ARCHIVES[process.platform]}`;
      const env = {
        ...process.env,
        APP_MODE: "server",
        VITE_API_BASE_URL: "",
      };
      buildApp({
        env,
        baseRoot,
        execFn: (cwd, cmd, args, childEnv) =>
          childEnv === process.env
            ? run(cwd, cmd, ...args)
            : defaultExec(cwd, cmd, args, childEnv),
      });
      scanSensitiveTree(
        resolve(baseRoot, "backend/src/app/static"),
        "backend/src/app/static",
      );
      const py = python();
      const pyinstallerBin = resolve(
        baseRoot,
        "backend/.venv",
        process.platform === "win32"
          ? "Scripts/pyinstaller.exe"
          : "bin/pyinstaller",
      );
      if (!fs.existsSync(pyinstallerBin)) {
        run(baseRoot, py, "-m", "pip", "install", "pyinstaller>=6.11,<7");
      }
      run(
        baseRoot,
        py,
        "scripts/package_server.py",
        resolve(tmp, artifactName),
        resolve(baseRoot, "backend/src/app/static"),
      );
      files.push(artifactName);
    } else {
      throw Error(`Unsupported package target: ${mode}`);
    }

    scanSensitiveTree(tmp, `packages/${mode}`);
    writeSha256Sums(tmp, files);
    swapManagedDir(baseRoot, tmp, dest, version);
    console.log(dest, files);
    return { dest, files };
  } finally {
    cleanupTempStage(baseRoot, tmp);
  }
}

export function release({
  command,
  target,
  allPlatforms = false,
  matrix,
  run,
  python,
  baseRoot = defaultRoot,
}) {
  const { version } = checkVersion(baseRoot);
  scanSensitiveTree(resolve(baseRoot, "backend/src/app"), "backend/src/app");

  if (command === "package") {
    if (target === "all") {
      packageSingleMode({
        mode: "standalone",
        version,
        baseRoot,
        run,
        python,
        standaloneStorage: "file",
      });
      packageSingleMode({
        mode: "server",
        version,
        baseRoot,
        run,
        python,
      });
      return;
    }
    packageSingleMode({
      mode: target,
      version,
      baseRoot,
      run,
      python,
    });
    return;
  }

  // Full release or release --all
  checkNoHistoricalTagOverwrite(version, baseRoot);
  checkChangelog(version, baseRoot);

  const stem = `mml-manager-${version}-`;
  const standaloneName = `${stem}standalone.html`;
  const winName = `${stem}${TARGET_ARCHIVES.win32}`;
  const linuxName = `${stem}${TARGET_ARCHIVES.linux}`;
  const dest = resolve(baseRoot, releaseRelativeDir(version));
  const tmp = `${dest}.stage-${randomUUID()}`;
  safePath(baseRoot, dest);
  fs.mkdirSync(resolve(dest, ".."), { recursive: true });

  if (allPlatforms) {
    const searchDirs = [];
    if (matrix) {
      const matrixAbs = resolve(baseRoot, matrix);
      if (!fs.existsSync(matrixAbs)) {
        throw Error(`Matrix artifact directory does not exist: ${matrixAbs}`);
      }
      scanSensitiveTree(matrixAbs, "matrix");
      for (const sub of ["linux", "win32", "standalone", ""]) {
        const candidateDir = sub ? resolve(matrixAbs, sub) : matrixAbs;
        if (
          fs.existsSync(candidateDir) &&
          fs.lstatSync(candidateDir).isDirectory()
        ) {
          if (fs.existsSync(resolve(candidateDir, "SHA256SUMS"))) {
            verifyManagedArchiveDir(candidateDir, version);
          }
          searchDirs.push(candidateDir);
        }
      }
      // Also support arbitrary first-level artifact directories downloaded by actions/download-artifact
      for (const entry of fs.readdirSync(matrixAbs, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const subDir = resolve(matrixAbs, entry.name);
          if (!searchDirs.includes(subDir)) {
            if (fs.existsSync(resolve(subDir, "SHA256SUMS"))) {
              verifyManagedArchiveDir(subDir, version);
            }
            searchDirs.push(subDir);
          }
        }
      }
    } else {
      searchDirs.push(
        dest,
        resolve(baseRoot, "packages/standalone"),
        resolve(baseRoot, "packages/server"),
      );
    }

    const required = [standaloneName, winName, linuxName];
    const resolvedMap = new Map();
    const missing = [];
    for (const reqName of required) {
      const found = findArtifactCandidate(reqName, searchDirs);
      if (!found) missing.push(reqName);
      else resolvedMap.set(reqName, found);
    }
    if (missing.length > 0) {
      throw Error(
        `Cannot assemble full cross-platform release for ${version}; missing artifact(s): ${missing.join(", ")}`,
      );
    }

    fs.mkdirSync(tmp, { recursive: true });
    try {
      const files = ["CHANGELOG.md"];
      fs.copyFileSync(
        resolve(baseRoot, "CHANGELOG.md"),
        resolve(tmp, "CHANGELOG.md"),
      );
      for (const [reqName, srcPath] of resolvedMap.entries()) {
        fs.copyFileSync(srcPath, resolve(tmp, reqName));
        files.push(reqName);
      }
      verify(
        fs.readFileSync(resolve(tmp, standaloneName), "utf8"),
        "file",
        version,
      );
      scanSensitiveTree(tmp, releaseRelativeDir(version));
      writeSha256Sums(tmp, files);
      swapManagedDir(baseRoot, tmp, dest, version);
      console.log(dest, ["win32", "linux"], files);
      return { dest, files };
    } finally {
      cleanupTempStage(baseRoot, tmp);
    }
  }

  // Host-native full release
  if (!TARGET_ARCHIVES[process.platform] || process.arch !== "x64") {
    throw Error("Host release requires native Windows or Linux x64");
  }
  const nativeName = `${stem}${TARGET_ARCHIVES[process.platform]}`;
  delete process.env.MML_TEST_HTML;
  process.env.VITE_API_BASE_URL = "";
  for (const mode of ["server", "standalone"]) {
    process.env.APP_MODE = mode;
    process.env.STANDALONE_STORAGE = mode === "server" ? "file" : "indexeddb";
    run(baseRoot, process.execPath, "scripts/run.mjs", "test");
  }
  process.env.STANDALONE_STORAGE = "file";

  fs.mkdirSync(tmp, { recursive: true });
  try {
    const files = ["CHANGELOG.md"];
    fs.copyFileSync(
      resolve(baseRoot, "CHANGELOG.md"),
      resolve(tmp, "CHANGELOG.md"),
    );

    // 1. Standalone HTML
    const standaloneEnv = {
      ...process.env,
      APP_MODE: "standalone",
      STANDALONE_STORAGE: "file",
      VITE_API_BASE_URL: "",
    };
    const { page: standalonePage } = buildApp({ env: standaloneEnv, baseRoot });
    const stagedHtml = resolve(tmp, standaloneName);
    fs.copyFileSync(standalonePage, stagedHtml);
    verify(fs.readFileSync(stagedHtml, "utf8"), "file", version);
    files.push(standaloneName);

    const prevTestHtml = process.env.MML_TEST_HTML;
    process.env.MML_TEST_HTML = stagedHtml;
    try {
      run(baseRoot, process.execPath, "frontend/tests/browser.mjs");

      // 2. Native Server onedir archive + browser + black-box smoke
      const serverEnv = {
        ...process.env,
        APP_MODE: "server",
        VITE_API_BASE_URL: "",
      };
      buildApp({ env: serverEnv, baseRoot });
      const py = python();
      run(baseRoot, py, "backend/tests/server_browser.py");
      const pyinstallerBin = resolve(
        baseRoot,
        "backend/.venv",
        process.platform === "win32"
          ? "Scripts/pyinstaller.exe"
          : "bin/pyinstaller",
      );
      if (!fs.existsSync(pyinstallerBin)) {
        run(baseRoot, py, "-m", "pip", "install", "pyinstaller>=6.11,<7");
      }
      run(
        baseRoot,
        py,
        "scripts/package_server.py",
        resolve(tmp, nativeName),
        resolve(baseRoot, "backend/src/app/static"),
      );
      files.push(nativeName);
    } finally {
      if (prevTestHtml === undefined) delete process.env.MML_TEST_HTML;
      else process.env.MML_TEST_HTML = prevTestHtml;
    }

    scanSensitiveTree(tmp, releaseRelativeDir(version));
    writeSha256Sums(tmp, files);
    swapManagedDir(baseRoot, tmp, dest, version);
    console.log(dest, [process.platform], files);
    return { dest, files };
  } finally {
    cleanupTempStage(baseRoot, tmp);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  console.error(
    "Invoke release operations through run.ps1 / run.sh / scripts/run.mjs",
  );
  process.exitCode = 1;
}
