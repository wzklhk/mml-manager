import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function parseVersion(version: string) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw Error("Expected MAJOR.MINOR.PATCH");
  const [major, minor, patch] = version.split(".").map(BigInt);
  return {
    version,
    channel: patch % 2n ? "test" : "stable",
    tag: "v" + version,
    next: [major, minor, patch + 1n].join("."),
  };
}
export function product(root = join(import.meta.dirname, "..")) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return { name: String(pkg.name), ...parseVersion(pkg.version) };
}
export function versionCommand(args: string[], root = join(import.meta.dirname, "..")) {
  const paths = ["package.json", "package-lock.json"].map((name) => join(root, name));
  const raw = paths.map((p) => readFileSync(p, "utf8"));
  const [pkg, lock] = raw.map((s) => JSON.parse(s));
  const current = product(root);
  const [cmd, value] = args;
  if (!args.length) return current;
  if (args.length !== (cmd === "set" ? 2 : 1) || !["check", "next", "set"].includes(cmd))
    throw Error("version [check|next|set X.Y.Z]");
  if (cmd === "check") {
    if (lock.version !== pkg.version || lock.packages[""].version !== pkg.version || lock.name !== pkg.name)
      throw Error("Lockfile version mismatch");
    for (const path of Object.keys(lock.packages).filter((p) => /^(apps|packages)\/[^/]+$/.test(p))) {
      if (
        "version" in JSON.parse(readFileSync(join(root, path, "package.json"), "utf8")) ||
        lock.packages[path].version
      )
        throw Error("Duplicate package version: " + path);
    }
    return current;
  }
  const target = parseVersion(cmd === "next" ? current.next : value);
  pkg.version = lock.version = lock.packages[""].version = target.version;
  const touched: number[] = [];
  try {
    for (const [i, data] of [pkg, lock].entries()) {
      writeFileSync(paths[i], JSON.stringify(data, null, 2) + "\n");
      touched.push(i);
    }
    return versionCommand(["check"], root);
  } catch (e) {
    for (const i of touched) writeFileSync(paths[i], raw[i]);
    throw e;
  }
}
