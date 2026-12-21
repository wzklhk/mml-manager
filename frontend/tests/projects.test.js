import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { createSession } from "../src/local/session.js";
import { readProject } from "../src/local/archive.js";

const raw = readFileSync(new URL("../../shared/projects/v1.mmlproj", import.meta.url));
const file = (bytes) => new File([bytes], "demo.mmlproj");
test("v1 migration, v2 integrity, conflict, precision and atomic session changes", async () => {
  const { execute } = createSession();
  await execute("open", file(raw));
  const { blob, projectId } = await execute("saveProject", {});
  const pack = new Uint8Array(await blob.arrayBuffer());
  const parsed = await readProject(file(pack));
  assert.equal(parsed.project.projectId, projectId);
  assert.equal(parsed.snapshots[0].tables.CELL.rows[0].values.NAME, "001中文");
  await assert.rejects(execute("open", file(pack)), /Conflict/);
  await execute("open", { file: file(pack), reload: true });
  const baseline = await execute("info");
  for (const kind of ["path", "missing", "extra", "checksum"]) {
    const files = unzipSync(pack);
    const row = Object.keys(files).find((k) => k.endsWith("ndjson") && files[k].length);
    if (kind === "path")
      files["project.mmlproj"] = new TextEncoder().encode(
        new TextDecoder().decode(files["project.mmlproj"]).replace("revisions/", "../"),
      );
    if (kind === "missing") delete files[row];
    if (kind === "extra") files["../extra"] = new Uint8Array();
    if (kind === "checksum") files[row][3] ^= 1;
    await assert.rejects(execute("open", file(zipSync(files))));
    assert.deepEqual(await execute("info"), baseline);
  }
  await assert.rejects(execute("open", file(raw.toString().replace("0.125", "0.1234567890123456789"))), /precision/);
  const independent = await execute("saveProject", { as: true, name: "copy" });
  assert.notEqual(independent.projectId, projectId);
});

test("directory writes publish last, back up prior entries, and retain the base on failure", async (t) => {
  const files = new Map();
  let fail = false;
  function directory(prefix = "") {
    return {
      getDirectoryHandle: async (key) => directory(prefix + key + "/"),
      async getFileHandle(name, { create }) {
        const path = prefix + name;
        if (!files.has(path) && !create) throw new DOMException("Missing", "NotFoundError");
        return {
          getFile: async () => new File([files.get(path)], name),
          async createWritable() {
            let data;
            return {
              write(bytes) {
                data = bytes;
              },
              close() {
                if (fail && path === "project.mmlproj") throw Error("Disk full");
                files.set(path, data);
              },
              abort: async () => {},
            };
          },
        };
      },
    };
  }
  if (!navigator.locks) {
    Object.defineProperty(navigator, "locks", { value: { request: (_, fn) => fn() }, configurable: true });
    t.after(() => delete navigator.locks);
  }
  const root = directory();
  const { execute } = createSession();
  await execute("open", file(raw));
  const initial = await execute("saveProject", { root });
  const previous = files.get("project.mmlproj");
  await execute("renameSnapshot", { id: "a", name: "changed" });
  fail = true;
  await assert.rejects(execute("saveProject", { root }), /Disk full/);
  assert.equal(files.get("project.mmlproj"), previous);
  assert.equal((await execute("info")).revision, initial.revision);
  fail = false;
  const saved = await execute("saveProject", { root });
  assert.notEqual(saved.revision, initial.revision);
  assert.ok([...files].some(([path, data]) => path.endsWith(".bak") && Buffer.from(data).equals(previous)));
  assert.equal((await readProject({ root, filename: "project.mmlproj" })).snapshots[0].name, "changed");
  files.set("project.mmlproj", previous);
  await assert.rejects(execute("saveProject", { root }), /Conflict/);
});
