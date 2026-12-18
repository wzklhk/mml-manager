import { createSession } from "../packages/core/session.ts";
import { performance } from "node:perf_hooks";
import { cpus } from "node:os";
const count = 100000;
const file = (flag) =>
  new File(
    [
      Array.from(
        { length: count },
        (_, i) => "ADD BIG:ID=" + i + ',NAME="Sample",FLAG=' + (i === 1 ? flag : true) + ";",
      ).join("\n"),
    ],
    "large.mml",
  );
const files = [file(true), file(false)];
const { execute } = createSession();
const before = process.memoryUsage().rss;
const start = performance.now();
const [a, b] = await execute("importFiles", { files });
const middle = performance.now();
const result = await execute("compare", { baseline_id: a.snapshot.id, target_id: b.snapshot.id });
if (result.summary.modified !== 1 || result.summary.unchanged !== count - 1) throw Error("benchmark correctness");
console.log({
  node: process.version,
  cpu: cpus()[0].model,
  platform: process.platform,
  rows: count * 2,
  bytes: files[0].size + files[1].size,
  importMs: middle - start,
  compareMs: performance.now() - middle,
  beforeRSS: before,
  afterRSS: process.memoryUsage().rss,
  peakRSSKiB: process.resourceUsage().maxRSS,
});
