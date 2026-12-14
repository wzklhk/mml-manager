import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runtime, root } from "../mode.mjs";
import { verify } from "../single-file.js";
import { createSession } from "../src/local/session.js";
import { commands } from "../src/local/domain/mml.js";
import { normalize } from "../src/local/domain/normalize.js";
import { recognize } from "../src/local/domain/analysis.js";
import { canonicalModel, template } from "../src/local/domain/model.js";
import { readText } from "../src/utils/files.js";
import { unzipSync } from "fflate";

const file = (body, name = "sample.mml") => new File([body], name);
const load = (execute, ...files) => execute("importFiles", { files });
const backup = async (execute) => JSON.parse(await (await execute("backup")).text());
const sample = readFileSync(resolve(root, "backend/tests/fixtures/test_sample.mml"));
const source = 'ADD T:ID=2,FLAG=false,ITEMS=1&"ab",NAME=001; SET T:ID=1,FLAG=true,ITEMS=2&"ab",NAME="true";';

test("mode and offline resource validation", () => {
  assert.equal(runtime({ APP_MODE: "server" }).standalone, false);
  assert.equal(runtime({ APP_MODE: "standalone", VITE_API_BASE_URL: "forbidden" }).apiBase, "");
  assert.throws(() => runtime({ APP_MODE: "other" }));
  assert.throws(() => runtime({ APP_MODE: "standalone", STANDALONE_STORAGE: "invalid" }));
  for (const unsafe of [
    '<link href="/asset">',
    '<img src="https://example.invalid">',
    '<script src="/bundle.js"></script>',
    "url(../font)",
    '<script>"/api/configs"</script>',
  ]) {
    assert.throws(() => verify('<html data-mml-storage="file"><style></style><script>ok</script>' + unsafe, "file"));
  }
});
test("legacy strings, escapes, multi-line, ignored and incomplete statements, GBK", async () => {
  const text = 'banner\nADD MULTI WORD:\n A=\'x;,&\',B="x""y",C=,D=01,E=1e2,F=false,G=null; SET NO_END:ID=7';
  const rows = [...commands(text)];
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].values, { A: "x;,&", B: 'x"y', C: null, D: "01", E: 100, F: false, G: null });
  assert.equal(await readText(file(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])), /mml$/), "中文");
});
test("atomic multi-import, batch delete, bad restore and rejected persistence keep previous revision", async () => {
  const s = createSession();
  const { execute } = s;
  await load(execute, file(source));
  const before = await backup(execute);
  await assert.rejects(load(execute, file(sample), file("no commands")));
  await assert.rejects(execute("batchDelete", { table_name: "T", ids: [1, 99] }));
  await assert.rejects(execute("open", file(JSON.stringify({ ...before, active_id: "missing" }), "bad.mmlproj")));
  await assert.rejects(execute("open", file('{"format":"mml-manager","version":2}', "bad.mmlproj")));
  await s.restore({
    load: async () => before,
    save: async () => {
      throw Error("quota");
    },
  });
  await assert.rejects(execute("createSnapshot", "failed"), /quota/);
  assert.deepEqual(await backup(execute), before);
});
test("typed CRUD, schema remap, default order, filtering, paging and snapshot isolation", async () => {
  const { execute } = createSession();
  const [{ snapshot: a }] = await load(execute, file(source));
  const query = (options) => execute("queryConfigs", { table_name: "T", ...options });
  assert.equal((await query({ page_size: 1 })).configs[0].id, 2);
  assert.equal((await query({ filters: { NAME: "TrU" } })).total, 1);
  await execute("updateConfig", {
    table_name: "T",
    id: 2,
    config_data: { ID: 8, FLAG: "no", ITEMS: [1, 2], NAME: "x" },
  });
  assert.equal((await query({ sort_order: "desc" })).configs[0].config_data.FLAG, false);
  await execute("updateTable", {
    original_table_name: "T",
    table_name: "C",
    columns: ["K"],
    column_types: { K: "integer" },
    column_mapping: { K: "ID" },
  });
  assert.equal((await execute("getConfig", { id: 2, table_name: "C" })).config_data.K, 8);
  const { snapshot: b } = await execute("createSnapshot", "b");
  await execute("createTable", { table_name: "C", columns: ["NAME"] });
  const { id } = await execute("addConfig", { table_name: "C", config_data: { NAME: "b" } });
  await execute("deleteConfig", { table_name: "C", id });
  await execute("deleteTable", "C");
  await execute("renameSnapshot", { id: b.id, name: "second" });
  await execute("deleteSnapshot", b.id);
  assert.equal((await execute("listSnapshots")).active_id, a.id);
  assert.equal((await execute("batchDelete", { table_name: "C", ids: [1, 2] })).deleted, 2);
});
test("MML, CSV and XLSX round trips, CSV zip and CSV fixture", async () => {
  const { execute } = createSession();
  const [{ snapshot }] = await load(execute, file(source));
  async function values() {
    return (await execute("queryConfigs", { table_name: "T" })).configs.map((r) => r.config_data);
  }
  const expected = await values();
  for (const format of ["mml", "csv", "xlsx"]) {
    const { blob, count } = await execute("exportFile", { format, snapshot_id: snapshot.id });
    assert.equal(count, 2);
    await load(execute, file(blob, "T." + format));
    assert.deepEqual(await values(), expected);
  }
  await load(
    execute,
    file(readFileSync(resolve(root, "backend/tests/fixtures/test_sample_csv/BOARD.csv")), "BOARD.csv"),
  );
  assert.equal((await execute("queryConfigs", { table_name: "BOARD" })).total, 5);
  await load(execute, file(sample));
  const { blob } = await execute("exportFile", { format: "csv" });
  assert.ok(unzipSync(new Uint8Array(await blob.arrayBuffer()))["BOARD.csv"]);
});
test("model templates, single active version, validation and protected deletes", async () => {
  const { execute } = createSession();
  const [a, b] = await Promise.all(["xlsx", "json"].map((format) => execute("template", format)));
  const first = await execute("importModel", file(a, "model.xlsx"));
  assert.equal((await execute("validateModel", first.id)).valid, true);
  const raw = JSON.parse(await b.text());
  await assert.rejects(execute("importModel", file(b, "model.json")), /已存在/);
  raw.model_info.model_version = "2";
  const second = await execute("importModel", file(JSON.stringify(raw), "model.json"));
  for (const m of [first, second]) await execute("setActive", { id: m.id, active: true });
  assert.equal((await execute("getModel", first.id)).status, "INACTIVE");
  await assert.rejects(execute("deleteModel", second.id));
  await execute("deleteModel", first.id);
  raw.entities[0].key_field = "missing";
  await assert.rejects(
    execute("importModel", file(JSON.stringify(raw), "bad.json")),
    (e) => e.errors[0].column === "key_field",
  );
});
test("vendor verbs, IP normalization, transform, rule groups and missing attributes", () => {
  const raw = structuredClone(template);
  raw.command_mappings.push({ ...raw.command_mappings[0], command_pattern: "RMV APN", operation: "DELETE" });
  for (const data_type of ["ip", "ipv6", "network", "reference_list"])
    raw.attributes.push({ entity_id: "APN", attribute_id: data_type, source_field: data_type, data_type });
  const model = canonicalModel(raw);
  const ir = normalize(
    'ADD APN:APN="test",ip="10.0.0.1",ipv6="2001:0db8::1",network="10.0.0.4/24",reference_list="a,b"; RMV APN:APN=test;',
    model,
  );
  assert.equal(ir.entities[1].operation, "DELETE");
  assert.deepEqual(
    { ...ir.entities[0].attributes },
    { name: "test", ip: "10.0.0.1", ipv6: "2001:db8::1", network: "10.0.0.0/24", reference_list: ["a", "b"] },
  );
  const rule = { business_id: "B", entity: "APN", object_type: "ATTRIBUTE", required: true, weight: 1 };
  const [result] = recognize(
    [
      { ...rule, rule_group: "x", rule_id: "a", attribute: "name", operator: "EQ", value: "bad" },
      { ...rule, rule_group: "y", rule_id: "b", attribute: "missing", operator: "NOT_EXISTS" },
    ],
    ir,
  );
  assert.deepEqual(result.matched_rules, ["b"]);
});
