import { readFileSync } from "node:fs";
import { createSession } from "../src/local/session.js";
import { commands } from "../src/local/domain/mml.js";
import { normalize } from "../src/local/domain/normalize.js";
import { recognize } from "../src/local/domain/analysis.js";
import { canonicalModel, validateModel } from "../src/local/domain/model.js";

const { source, target, query, raw, vendor, template, board, csv } = JSON.parse(readFileSync(0, "utf8"));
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
process.stdout.write(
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
