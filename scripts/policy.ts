import { execFileSync, spawnSync } from "node:child_process";
import { parseVersion, versionCommand } from "./version.ts";
export function decide(event: string, ref: string, version: string, passed: boolean, onBranch: boolean) {
  if (event !== "push" || !passed) return "none";
  const v = parseVersion(version);
  if (["refs/heads/main", "refs/heads/dev"].includes(ref)) return "pages";
  if (!onBranch || ref !== "refs/tags/" + v.tag) return "none";
  if (v.channel === "test") return "prerelease";
  return "stable";
}
if (process.argv[1] === import.meta.filename) {
  const { version, channel } = versionCommand(["check"]);
  const ref = process.env.GITHUB_REF ?? "";
  const event = process.env.GITHUB_EVENT_NAME ?? "";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  if (head !== git("rev-parse", process.env.GITHUB_SHA + "^{commit}")) throw Error("Checkout mismatch");
  const tag = ref.startsWith("refs/tags/");
  let onBranch = false;
  if (tag) {
    if (git("rev-parse", ref + "^{commit}") !== head) throw Error("Wrong tag target");

    if (git("rev-parse", "--is-shallow-repository") !== "false") throw Error("Full history required");
    onBranch =
      spawnSync("git", ["merge-base", "--is-ancestor", head, channel === "stable" ? "origin/main" : "origin/dev"])
        .status === 0;
  }
  const action = decide(event, ref, version, true, onBranch);
  if (event === "push" && tag && action === "none") throw Error("Refused tag");
  console.log("action=" + action);
  console.log("commit=" + head);
  console.log("tag=v" + version);
}
