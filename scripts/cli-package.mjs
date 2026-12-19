import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  existsSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { zipSync } from "fflate";
import { versionCommand } from "./version.ts";
import { safeDir, register, removeOutput, sha } from "./outputs.mjs";

const { name, version, channel, tag } = versionCommand(["check"]);
const os = { win32: "windows", linux: "linux", darwin: "macos" }[process.platform];
const target = os + "-" + process.arch;
if (!os || !["arm64", "x64"].includes(process.arch) || (process.argv[2] && process.argv[2] !== target))
  throw Error("Unexpected host " + target);
const windows = os === "windows";
const runtime = windows ? "node.exe" : "node";
const root = safeDir("release");
mkdirSync(root, { recursive: true });
const stage = mkdtempSync(join(root, ".cli-"));
const dir = mkdtempSync(join(tmpdir(), "mml-cli-"));
const kind = "cli-" + tag;
const filename = name + "-" + version + "-" + target + (windows ? ".zip" : ".tar.gz");
try {
  const put = (path, data) => writeFileSync(join(dir, path), data);
  copyFileSync(process.execPath, join(dir, runtime));
  copyFileSync("LICENSE", join(dir, "LICENSE"));
  mkdirSync(join(dir, "bin"));
  put("package.json", JSON.stringify({ name, version }));
  put(
    "build-info.json",
    JSON.stringify({
      version,
      channel,
      target,
      node: process.version,
      commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    }),
  );
  const { metafile } = await build({
    metafile: true,
    entryPoints: ["apps/cli/index.ts"],
    outfile: join(dir, "bin/cli.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    legalComments: "inline",
    banner: {
      js: 'import {createRequire as mmlRequire} from "node:module"; const require=mmlRequire(import.meta.url);',
    },
  });
  const run = (...args) => execFileSync(join(dir, runtime), ["bin/cli.mjs", ...args], { cwd: dir, encoding: "utf8" });
  if (run("--version").trim() !== version + " " + channel) throw Error("CLI version mismatch");
  run("to_json", resolve("examples/test_ne_config.mml"), "-o", "test.json");
  JSON.parse(readFileSync(join(dir, "test.json")));
  const files = [runtime, "LICENSE", "package.json", "bin/cli.mjs", "build-info.json"];
  const licenses = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const match = input.match(/^(.+?node_modules\/|node_modules\/)((?:@[^/]+\/)?[^/]+)/);
    if (!match) continue;
    const pkg = match[0];
    for (const file of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENSE-MIT"]) {
      const path = join(pkg, file);
      if (existsSync(path)) {
        licenses.add(path);
        break;
      }
    }
  }
  const nodeDir = dirname(process.execPath);
  const nodeLicense = [process.env.NODE_LICENSE_FILE, join(nodeDir, "LICENSE"), join(nodeDir, "..", "LICENSE")].find(
    (file) => file && existsSync(file),
  );
  if (nodeLicense) licenses.add(nodeLicense);
  else if (process.argv[2]) throw Error("Missing Node license. Set NODE_LICENSE_FILE.");
  else console.warn("Local test package only. Supply NODE_LICENSE_FILE before distribution.");
  put(
    "THIRD-PARTY.txt",
    [...licenses]
      .map((file) => (file === nodeLicense ? "Node.js " + process.version : file) + "\n" + readFileSync(file, "utf8"))
      .join("\n\n"),
  );
  files.push("THIRD-PARTY.txt");
  const output = join(stage, filename);
  if (windows) writeFileSync(output, zipSync(Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f))]))));
  else execFileSync("tar", ["-czf", output, ...files], { cwd: dir });
  writeFileSync(join(stage, "SHA256SUMS.txt"), sha(output) + "  " + filename + "\n");
  removeOutput("release", kind);
  renameSync(stage, join(root, kind));
  register("release", kind);
  console.log(filename);
} finally {
  for (const path of [dir, stage]) rmSync(path, { recursive: true, force: true });
}
