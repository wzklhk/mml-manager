import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { versionCommand } from "./version.ts";
import { safeDir, removeOutput, register, sha } from "./outputs.mjs";
import { webZip, verifyBrowser } from "../tests/browser.mjs";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
export async function release() {
  const { name, version, channel, tag } = versionCommand(["check"]);
  const info = {
    name,
    version,
    channel,
    commit: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
    buildTime: new Date().toISOString(),
  };
  const root = safeDir("release");
  mkdirSync(root, { recursive: true });
  const stage = mkdtempSync(join(root, ".stage-"));
  const base = name + "-" + version;
  const files = [base + "-web-offline.zip", base + "-onefile.html", "build-info.json", base + "-web-static.zip"];
  const [zip, html, meta] = files.map((f) => join(stage, f));
  try {
    const archive = webZip();
    writeFileSync(zip, archive);
    writeFileSync(join(stage, files[3]), archive);
    writeFileSync(html, readFileSync("dist/onefile/mml-manager.html"));
    writeFileSync(meta, JSON.stringify(info, null, 2) + "\n");
    const hashes = files.map((f) => sha(join(stage, f)));
    writeFileSync(join(stage, "SHA256SUMS.txt"), files.map((f, i) => hashes[i] + "  " + f + "\n").join(""));
    await verifyBrowser(readFileSync(zip), readFileSync(html));
    for (const [i, file] of files.entries()) if (sha(join(stage, file)) !== hashes[i]) throw Error("Checksum mismatch");
    if (git("rev-parse", "HEAD") !== info.commit || versionCommand(["check"]).version !== version)
      throw Error("Source changed during build");
    removeOutput("release", tag);
    renameSync(stage, join(root, tag));
    register("release", tag);
    console.log("Verified", join(root, tag), info);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
