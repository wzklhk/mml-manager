import { readFileSync } from "node:fs";
import { createSession } from "../packages/core/session.ts";
import { commands } from "../packages/core/domain/mml.ts";
import { normalize } from "../packages/core/domain/normalize.ts";
import { recognize } from "../packages/core/domain/analysis.ts";
import { canonicalModel, validateModel } from "../packages/core/domain/model.ts";

const { source, target, query, raw, vendor, template, board, csv } = JSON.parse(
  readFileSync("tests/golden/input.json", "utf8"),
);
function parse(text) {
  const result = {};
  for (const { table, cmd_type, values } of commands(text)) (result[table] ??= []).push({ table, cmd_type, values });
  return result;
}
const { execute } = createSession();
const [{ snapshot: a }, { snapshot: b }] = await execute("importFiles", {
  files: [source, target].map((v, i) => new File([v], i + ".mml")),
});
await execute("activateSnapshot", a.id);
const { tables } = await execute("listTables");
const model = canonicalModel(raw);
const ir = normalize(vendor, model);
const invalid = structuredClone(model);
invalid.entities[0].key_field = "missing";
const files = createSession();
const fromBase64 = (bytes, name) => new File([Buffer.from(bytes, "base64")], name);
const encode = async (blob) => Buffer.from(await blob.arrayBuffer()).toString("base64");
async function readBoard(bytes, name) {
  await files.execute("importFiles", { files: [fromBase64(bytes, name)] });
  return (await files.execute("queryConfigs", { table_name: "BOARD" })).configs.map((r) => r.config_data);
}
const result = JSON.parse(
  JSON.stringify({
    template: (await files.execute("importModel", fromBase64(template, "template.xlsx"))).model,
    xlsx: await readBoard(board, "board.xlsx"),
    csv: await readBoard(csv, "BOARD.csv"),
    generatedBoard: await encode((await execute("exportFile", { format: "xlsx", table_name: "BOARD" })).blob),
    generatedTemplate: await encode(await execute("template", "xlsx")),
    parser: parse(source),
    types: Object.fromEntries(tables.map((t) => [t.table_name, t.column_types])),
    filtered: (await execute("queryConfigs", query)).configs.map((r) => r.config_data),
    comparison: await execute("compare", { baseline_id: a.id, target_id: b.id }),
    roundtrip: parse(await (await execute("exportFile", { format: "mml" })).blob.text()),
    validation: validateModel(invalid),
    ir,
    businesses: recognize(model.business_rules, ir),
  }),
);
import { test, expect } from "vitest";
const expected = JSON.parse(readFileSync("tests/golden/expected.json", "utf8"));
for (const [field, value] of Object.entries(expected))
  test("legacy " + field, () => expect(result[field]).toEqual(value));
test("generated Excel can be reimported", async () => {
  expect(await readBoard(result.generatedBoard, "board.xlsx")).toEqual(expected.xlsx);
  const session = createSession();
  expect((await session.execute("importModel", fromBase64(result.generatedTemplate, "template.xlsx"))).model).toEqual(
    expected.template,
  );
});
test("legacy edit", async () => {
  const [row] = (await execute("queryConfigs", { table_name: "BOARD" })).configs;
  await execute("updateConfig", {
    id: row.id,
    table_name: "BOARD",
    config_data: { ...row.config_data, TYPE: "Edited" },
  });
  expect((await execute("getConfig", { id: row.id, table_name: "BOARD" })).config_data).toEqual(
    JSON.parse(readFileSync("tests/golden/edit.json", "utf8")),
  );
});
