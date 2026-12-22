import * as fs from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.([1-9]\d*))?$/;

const CHANNEL_ORDER = { alpha: 1, beta: 2, rc: 3 };

export const VERSION_USAGE = `Usage:
  version                      Show current SemVer from VERSION
  version check                Verify VERSION and all managed module versions match
  version set <ver>            Set explicit valid SemVer and sync managed files
  version next patch|minor|major
  version next alpha|beta|rc
  version stable               Promote pre-release to stable release`;

export function parseSemVer(raw) {
  if (typeof raw !== "string") {
    throw Error(`Invalid SemVer "${String(raw)}": expected string`);
  }
  const match = raw.match(SEMVER_RE);
  if (!match) {
    throw Error(
      `Invalid SemVer "${raw}": expected MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-(alpha|beta|rc).N (no 'v' prefix)`,
    );
  }
  return {
    raw,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    channel: match[4] || null,
    serial: match[5] ? Number(match[5]) : null,
    isPrerelease: Boolean(match[4]),
  };
}

export function isPrerelease(raw) {
  return parseSemVer(raw).isPrerelease;
}

export function releaseRelativeDir(raw) {
  const parsed = parseSemVer(raw);
  return parsed.isPrerelease
    ? `release/prerelease/v${parsed.raw}`
    : `release/v${parsed.raw}`;
}

export function readVersion(baseRoot = defaultRoot) {
  const versionPath = resolve(baseRoot, "VERSION");
  if (!fs.existsSync(versionPath)) {
    throw Error(`Missing VERSION file at ${versionPath}`);
  }
  const content = fs.readFileSync(versionPath, "utf8");
  if (!/^[^\r\n]+\r?\n$/.test(content)) {
    throw Error(
      `Invalid VERSION file format in VERSION: expected single-line SemVer with trailing newline, actual ${JSON.stringify(content)}`,
    );
  }
  const trimmed = content.replace(/\r?\n$/, "");
  parseSemVer(trimmed);
  return trimmed;
}

function extractPyprojectVersion(tomlText) {
  const sectionMatch = tomlText.match(
    /(?:^|\r?\n)\[project\]\r?\n([\s\S]*?)(?=\r?\n\[|$)/,
  );
  if (!sectionMatch) return undefined;
  const verMatch = sectionMatch[1].match(/^version\s*=\s*"([^"]*)"\s*$/m);
  return verMatch ? verMatch[1] : undefined;
}

function replacePyprojectVersion(tomlText, nextVer) {
  const sectionRe = /((?:^|\r?\n)\[project\]\r?\n)([\s\S]*?)(?=\r?\n\[|$)/;
  const match = tomlText.match(sectionRe);
  if (!match) {
    throw Error("Missing [project] section in backend/pyproject.toml");
  }
  if (!/^version\s*=\s*"[^"]*"\s*$/m.test(match[2])) {
    throw Error("Missing [project].version in backend/pyproject.toml");
  }
  const updatedBody = match[2].replace(
    /^version\s*=\s*"[^"]*"\s*$/m,
    `version = "${nextVer}"`,
  );
  return tomlText.replace(sectionRe, `$1${updatedBody}`);
}

function extractPythonModuleVersion(pyText) {
  const match = pyText.match(/^__version__\s*=\s*"([^"]*)"\s*$/m);
  return match ? match[1] : undefined;
}

function updatePackageLockText(rawText, nextVer) {
  // Prefer surgical replacement so dependency entries and formatting stay untouched.
  const topRe = /^(\{\r?\n\s*"name":\s*"[^"]+",\r?\n\s*"version":\s*)"([^"]*)"/;
  const rootPkgRe =
    /("packages":\s*\{\r?\n\s*"":\s*\{\r?\n(?:\s*"name":\s*"[^"]+",\r?\n)?\s*"version":\s*)"([^"]*)"/;
  if (topRe.test(rawText) && rootPkgRe.test(rawText)) {
    const patched = rawText
      .replace(topRe, `$1"${nextVer}"`)
      .replace(rootPkgRe, `$1"${nextVer}"`);
    const parsed = JSON.parse(patched);
    if (
      parsed.version === nextVer &&
      parsed.packages?.[""]?.version === nextVer
    ) {
      return patched;
    }
  }
  const parsed = JSON.parse(rawText);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !parsed.packages ||
    !parsed.packages[""]
  ) {
    throw Error('Invalid frontend/package-lock.json: missing packages[""]');
  }
  parsed.version = nextVer;
  parsed.packages[""].version = nextVer;
  return JSON.stringify(parsed, null, 2) + "\n";
}

export function checkVersion(baseRoot = defaultRoot) {
  const expected = readVersion(baseRoot);
  const parsed = parseSemVer(expected);
  const mismatches = [];

  const recordMismatch = (relPath, actual) => {
    if (actual !== expected) {
      mismatches.push({
        file: relPath,
        expected,
        actual: actual === undefined ? "<missing>" : String(actual),
      });
    }
  };

  // 1. frontend/package.json
  const pkgPath = resolve(baseRoot, "frontend/package.json");
  if (!fs.existsSync(pkgPath)) {
    recordMismatch("frontend/package.json", undefined);
  } else {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    recordMismatch("frontend/package.json", pkg.version);
  }

  // 2. frontend/package-lock.json (top-level version and packages[""].version)
  const lockPath = resolve(baseRoot, "frontend/package-lock.json");
  if (!fs.existsSync(lockPath)) {
    recordMismatch("frontend/package-lock.json", undefined);
  } else {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    recordMismatch("frontend/package-lock.json (version)", lock.version);
    recordMismatch(
      'frontend/package-lock.json (packages[""].version)',
      lock.packages?.[""]?.version,
    );
  }

  // 3. backend/pyproject.toml
  const pyprojectPath = resolve(baseRoot, "backend/pyproject.toml");
  if (!fs.existsSync(pyprojectPath)) {
    recordMismatch("backend/pyproject.toml", undefined);
  } else {
    const actual = extractPyprojectVersion(
      fs.readFileSync(pyprojectPath, "utf8"),
    );
    recordMismatch("backend/pyproject.toml", actual);
  }

  // 4. backend/src/app/_version.py
  const pyVerPath = resolve(baseRoot, "backend/src/app/_version.py");
  if (!fs.existsSync(pyVerPath)) {
    recordMismatch("backend/src/app/_version.py", undefined);
  } else {
    const actual = extractPythonModuleVersion(
      fs.readFileSync(pyVerPath, "utf8"),
    );
    recordMismatch("backend/src/app/_version.py", actual);
  }

  if (mismatches.length > 0) {
    const details = mismatches
      .map(
        (m) =>
          `  - file: ${m.file} | expected: ${m.expected} | actual: ${m.actual}`,
      )
      .join("\n");
    throw Error(`Version consistency check failed:\n${details}`);
  }

  return { version: expected, parsed };
}

export function computeNextVersion(currentRaw, action, target) {
  const cur = parseSemVer(currentRaw);

  if (action === "set") {
    if (!target) throw Error("Missing target version for 'version set <ver>'");
    return parseSemVer(target).raw;
  }

  if (action === "stable") {
    if (!cur.isPrerelease) {
      throw Error(
        `Current version ${cur.raw} is already a stable release; cannot run 'version stable'`,
      );
    }
    return `${cur.major}.${cur.minor}.${cur.patch}`;
  }

  if (action === "next") {
    if (["patch", "minor", "major"].includes(target)) {
      if (cur.isPrerelease) {
        throw Error(
          `Cannot run 'version next ${target}' on pre-release ${cur.raw}; promote via 'version stable' first or use 'version set <ver>'`,
        );
      }
      if (target === "patch")
        return `${cur.major}.${cur.minor}.${cur.patch + 1}`;
      if (target === "minor") return `${cur.major}.${cur.minor + 1}.0`;
      return `${cur.major + 1}.0.0`;
    }

    if (Object.hasOwn(CHANNEL_ORDER, target)) {
      if (!cur.isPrerelease) {
        return `${cur.major}.${cur.minor}.${cur.patch + 1}-${target}.1`;
      }
      if (cur.channel === target) {
        return `${cur.major}.${cur.minor}.${cur.patch}-${target}.${cur.serial + 1}`;
      }
      if (CHANNEL_ORDER[target] > CHANNEL_ORDER[cur.channel]) {
        return `${cur.major}.${cur.minor}.${cur.patch}-${target}.1`;
      }
      throw Error(
        `Illegal pre-release channel rollback from ${cur.raw} (${cur.channel}) to ${target}`,
      );
    }
  }

  throw Error(VERSION_USAGE);
}

export function syncManagedFiles(nextRaw, baseRoot = defaultRoot) {
  const parsed = parseSemVer(nextRaw);
  const ver = parsed.raw;

  // 1. VERSION
  fs.writeFileSync(resolve(baseRoot, "VERSION"), `${ver}\n`, "utf8");

  // 2. frontend/package.json
  const pkgPath = resolve(baseRoot, "frontend/package.json");
  const pkgRaw = fs.readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(pkgRaw);
  pkg.version = ver;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");

  // 3. frontend/package-lock.json
  const lockPath = resolve(baseRoot, "frontend/package-lock.json");
  const lockRaw = fs.readFileSync(lockPath, "utf8");
  fs.writeFileSync(lockPath, updatePackageLockText(lockRaw, ver), "utf8");

  // 4. backend/pyproject.toml
  const pyprojectPath = resolve(baseRoot, "backend/pyproject.toml");
  const pyprojectRaw = fs.readFileSync(pyprojectPath, "utf8");
  fs.writeFileSync(
    pyprojectPath,
    replacePyprojectVersion(pyprojectRaw, ver),
    "utf8",
  );

  // 5. backend/src/app/_version.py
  const pyVerPath = resolve(baseRoot, "backend/src/app/_version.py");
  fs.mkdirSync(dirname(pyVerPath), { recursive: true });
  fs.writeFileSync(
    pyVerPath,
    `# -*- coding: utf-8 -*-\n"""Application SemVer managed by scripts/version.mjs."""\n\n__version__ = "${ver}"\n`,
    "utf8",
  );

  checkVersion(baseRoot);
  return ver;
}

export function checkChangelog(ver, baseRoot = defaultRoot) {
  parseSemVer(ver);
  const changelogPath = resolve(baseRoot, "CHANGELOG.md");
  if (!fs.existsSync(changelogPath)) {
    throw Error(`Missing CHANGELOG.md at ${changelogPath}`);
  }
  const text = fs.readFileSync(changelogPath, "utf8");
  const escaped = ver.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headingRe = new RegExp(
    `^#{1,3}\\s+(?:\\[v?${escaped}\\](?=$|\\s)|v?${escaped}(?=$|\\s))`,
    "m",
  );
  if (!headingRe.test(text)) {
    throw Error(
      `CHANGELOG.md does not contain a release heading for version ${ver}`,
    );
  }
}

export function runVersionCli(argv, baseRoot = defaultRoot) {
  if (argv.length === 0) {
    const ver = readVersion(baseRoot);
    console.log(ver);
    return ver;
  }
  const [sub, arg, ...rest] = argv;
  if (["help", "-h", "--help"].includes(sub)) {
    console.log(VERSION_USAGE);
    return VERSION_USAGE;
  }
  if (sub === "check" && arg === undefined && rest.length === 0) {
    const { version } = checkVersion(baseRoot);
    console.log(`Version check passed: ${version}`);
    return version;
  }
  if (sub === "set" && arg !== undefined && rest.length === 0) {
    const updated = syncManagedFiles(
      computeNextVersion("0.0.0", "set", arg),
      baseRoot,
    );
    console.log(updated);
    return updated;
  }
  if (sub === "next" && arg !== undefined && rest.length === 0) {
    const current = readVersion(baseRoot);
    const next = computeNextVersion(current, "next", arg);
    const updated = syncManagedFiles(next, baseRoot);
    console.log(`${current} -> ${updated}`);
    return updated;
  }
  if (sub === "stable" && arg === undefined && rest.length === 0) {
    const current = readVersion(baseRoot);
    const next = computeNextVersion(current, "stable");
    const updated = syncManagedFiles(next, baseRoot);
    console.log(`${current} -> ${updated}`);
    return updated;
  }
  throw Error(VERSION_USAGE);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    runVersionCli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
