import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Always assemble in a fresh directory. Never build or check out the opposite branch.
export function assemble(previous, incoming, out, branch) {
  if (!["dev", "main"].includes(branch) || existsSync(out)) throw Error("Invalid Pages target");
  mkdirSync(out);
  const copy = (from, to, development) => {
    mkdirSync(to, { recursive: true });
    let html = readFileSync(join(from, "index.html"), "utf8");
    if (development) {
      if (!html.includes("<html ")) throw Error("Missing HTML root");
      html = html.replace("<html ", '<html data-environment="development" ');
    }
    if (to === out && html.includes('data-environment="development"')) throw Error("Development entry in production");
    writeFileSync(join(to, "index.html"), html);
    if (existsSync(join(from, "assets"))) cpSync(join(from, "assets"), join(to, "assets"), { recursive: true });
  };
  if (branch === "main") {
    copy(incoming, out, false);
    if (existsSync(join(previous, "dev"))) copy(join(previous, "dev"), join(out, "dev"), false);
  } else {
    if (existsSync(join(previous, "index.html"))) copy(previous, out, false);
    copy(incoming, join(out, "dev"), true);
  }
}
if (process.argv[1] === import.meta.filename)
  assemble(existsSync("bootstrap") ? "bootstrap" : "cache/site", "incoming", "site", process.env.GITHUB_REF_NAME);
