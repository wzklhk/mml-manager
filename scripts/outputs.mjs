import { lstatSync, readdirSync, readFileSync, writeFileSync, unlinkSync, rmdirSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { product, parseVersion } from "./version.ts";
export function safeDir(name) {
  if (!["dist", "release", ".mml-build"].includes(name)) throw Error("Invalid output root");
  const dir = resolve(name);
  assertType(dir, true);
  return dir;
}
export function assertType(path, directory = false) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st && (st.isSymbolicLink() || !(directory ? st.isDirectory() : st.isFile())))
    throw Error("Unsafe output path " + path);
  return !!st;
}
export const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
function inventory(dir) {
  const files = Object.create(null);
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "assets") {
      assertType(path, true);
      for (const asset of readdirSync(path)) {
        const file = join(path, asset);
        assertType(file);
        files["assets/" + asset] = sha(file);
      }
    } else {
      assertType(path);
      files[name] = sha(path);
    }
  }
  return files;
}
function record(root, kind) {
  if (root === "release") {
    const tag = kind.replace(/^cli-/, "");
    if (tag[0] !== "v") throw Error("Bad tag");
    parseVersion(tag.slice(1));
  } else if (root !== "dist" || !["onedir", "onefile"].includes(kind)) throw Error("Invalid output");
  const base = safeDir(".mml-build");
  const path = join(base, kind + ".json");
  assertType(path);
  return path;
}
export function register(root, kind) {
  const manifest = record(root, kind);
  mkdirSync(safeDir(".mml-build"), { recursive: true });
  writeFileSync(manifest, JSON.stringify(inventory(join(safeDir(root), kind))), { flag: "wx" });
}
export function removeOutput(root, kind) {
  const manifest = record(root, kind);
  const dir = join(safeDir(root), kind);
  if (assertType(dir, true)) {
    const files = inventory(dir);
    if (Object.keys(files).length) {
      if (!assertType(manifest)) throw Error("Unmanaged output " + dir);
      const known = JSON.parse(readFileSync(manifest, "utf8"));
      for (const [file, hash] of Object.entries(files))
        if (known[file] !== hash) throw Error("Unmanaged or modified file " + file);
      for (const file of Object.keys(files)) unlinkSync(join(dir, file));
    }
    if (assertType(join(dir, "assets"), true)) rmdirSync(join(dir, "assets"));
    rmdirSync(dir);
  }
  if (assertType(manifest)) unlinkSync(manifest);
}
export function clean(all = false, scope) {
  if (scope !== "--release") for (const kind of ["onedir", "onefile"]) removeOutput("dist", kind);
  if (scope === "--dist") return;
  const records = safeDir(".mml-build");
  if (all) {
    if (assertType(records, true))
      for (const name of readdirSync(records))
        if (/^(?:cli-)?v\d+\.\d+\.\d+\.json$/.test(name)) removeOutput("release", name.slice(0, -5));
  } else {
    removeOutput("release", product().tag);
    removeOutput("release", "cli-" + product().tag);
  }
}
