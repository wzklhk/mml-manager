import { test, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createSession } from "../packages/core/session.ts";
import { commands } from "../packages/core/domain/mml.ts";
import { product } from "../scripts/version.ts";
import { template } from "../packages/core/domain/model.ts";
import { inserts, sql } from "../apps/cli/sql.ts";
import { migrate } from "../apps/cli/sqlite.ts";
import { createRequire } from "node:module";
const run = (...args) => execFileSync(process.execPath, ["apps/cli/index.ts", ...args], { encoding: "utf8" });
const scratch = (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), "mml 中文 "));
  ctx.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return (name) => join(dir, name);
};
const read = (path) => readFileSync(path, "utf8");
const rows = (path) => [...commands(read(path), false, true)];
test("CLI JSON, SQL, SQLite, XLSX, CSV, XLS", async (ctx) => {
  const p = scratch(ctx);
  const input = "tests/fixtures/test_sample.mml";
  expect(run("--version").trim()).toBe([product().version, product().channel].join(" "));
  run("to_json", input, "-o", p("test.json"));
  expect(JSON.parse(read(p("test.json"))).configs).toEqual(JSON.parse(read("tests/golden/sample.json")).configs);
  run("to_mml", p("test.json"), "-o", p("back.mml"));
  expect(rows(p("back.mml"))).toHaveLength(25);
  run("to_sql", input, "-o", p("a.sql"), "-d", p("a.db"));
  const db = new DatabaseSync(p("a.db"), { readOnly: true });
  try {
    expect(db.prepare('SELECT * FROM "DM ACTION"').all()).toHaveLength(1);
  } finally {
    db.close();
  }
  for (const file of ["tests/golden/sample.sql", p("a.sql")]) {
    const path = file + ".mml";
    const out = p(path.endsWith("a.sql.mml") ? "a.mml" : "legacy.mml");
    run("to_mml", file, "-o", out, "--cmd", "ADD");
    expect(rows(out)).toHaveLength(25);
    expect(rows(out).every((x) => x.cmd_type === "ADD")).toBe(true);
  }
  run("to_xls", input, "--both", "-o", p("all"));
  run("to_mml", p("all.xlsx"), "-o", p("xlsx.mml"));
  expect(rows(p("xlsx.mml"))).toHaveLength(25);
  run("to_mml", p("all.xlsx"), "--type", "tabular", "-o", p("out"));
  expect(rows(p("out/all.mml"))).toEqual(rows(p("xlsx.mml")));
  run("to_mml", p("all_csv/BOARD.csv"), "-o", p("csv.mml"), "--table", "T");
  expect(rows(p("csv.mml")).filter((r) => r.table === "T" && r.cmd_type === "SET")).toHaveLength(5);
  const xls = createRequire(new URL("../apps/cli/index.ts", import.meta.url))("xlsx");
  const book = xls.utils.book_new();
  xls.utils.book_append_sheet(
    book,
    xls.utils.aoa_to_sheet([
      ["Command", "ID", "Flag"],
      ["MY TABLE ADD", "001", false],
    ]),
    "Sheet",
  );
  writeFileSync(p("sample.xls"), xls.write(book, { bookType: "xls", type: "buffer" }));
  run("to_mml", p("sample.xls"), "--type", "tabular", "--cmd", "ADD", "-o", p("flat.mml"));
  expect(rows(p("flat.mml"))[0].cmd_type).toBe("ADD");
  run("to_mml", p("sample.xls"), "-o", p("binary.mml"));
  expect(rows(p("binary.mml"))[0]).toMatchObject({
    table: "MY TABLE",
    cmd_type: "ADD",
    values: { ID: "001", Flag: false },
  });
}, 30000);
test("SQL literal codec, no execution", () => {
  const values = { ID: "001", V: [null, true, "a'b"], F: false, OTHER: null };
  const text = sql([{ table_name: 'A "B"', columns: Object.keys(values), rows: [{ values }] }]);
  expect([...inserts(text, "SET")][0].values).toEqual(values);
  expect(() => [...inserts("ATTACH DATABASE 'x' as y;", "SET")]).toThrow();
  expect([...inserts("INSERT INTO t (a,b) VALUES (1,'x'),(2,'y');", "SET")]).toHaveLength(2);
});
test("readonly legacy migration preserves ids, active record, model, types and counts", async (ctx) => {
  const p = scratch(ctx),
    src = p("legacy.db");
  const conn = new DatabaseSync(src);
  conn.exec(`CREATE TABLE _mml_snapshots(id,name,network_element,loaded_at);
 CREATE TABLE _mml_state(key,value);
 CREATE TABLE _mml_snapshot_tables(snapshot_id,table_name,columns_json,column_types_json,row_count);
 CREATE TABLE _mml_snapshot_rows(id,snapshot_id,table_name,values_json,cmd_type);
 CREATE TABLE model_definition(id,model_id,model_name,vendor,ne_type,product,software_min,software_max,model_version,status,description,created_at,updated_at,content_json);
 INSERT INTO _mml_state VALUES ('active_snapshot_id','b');
 INSERT INTO _mml_snapshots VALUES ('a','one','n','2025-01-01'),('b','two','ne','2025-01-02');
 INSERT INTO _mml_snapshot_tables VALUES ('b','T','["X","B"]','{"X":"string","B":"boolean"}',1);
 INSERT INTO _mml_snapshot_rows VALUES (15,'b','T','{"X":"001","B":true}','ADD');`);
  conn
    .prepare("INSERT INTO model_definition VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run("m", ...Object.values(template.model_info), "2025-01-01", "2025-02-01", JSON.stringify(template));
  conn.close();
  const before = readFileSync(src);
  run("migrate-sqlite", src, "-o", p("out.mmlproj"));
  expect(readFileSync(src)).toEqual(before);
  const { execute } = createSession();
  await execute("open", new File([readFileSync(p("out.mmlproj"))], "out.mmlproj"));
  expect((await execute("listSnapshots")).active_id).toBe("b");
  expect((await execute("listSnapshots")).snapshots).toHaveLength(2);
  expect((await execute("getConfig", { table_name: "T", id: 15 })).config_data).toEqual({ X: "001", B: true });
  expect((await execute("getModel", "m")).model).toEqual(template);
  const bad = new DatabaseSync(src);
  bad.exec("UPDATE _mml_snapshot_tables SET row_count=0");
  bad.close();
  expect(() => migrate(src, product().version)).toThrow("Row count");
});
