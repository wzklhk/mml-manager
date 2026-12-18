#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { unzipSync } from "fflate";
import { product } from "../../scripts/version.ts";
import { check, insertSnapshot, snapshot, sortedTables } from "@mml/core/domain/configuration";
import { empty } from "@mml/core/session";
import { parse, exportFile, tabular, workbook, sheetRows } from "@mml/core/tabular";
import { readText } from "@mml/core/files";
import type { Command, Scalar } from "@mml/core/types";
import { inserts, sql } from "./sql.ts";
const help =
  "node apps/cli/index.ts to_json|to_xls|to_sql|to_mml|migrate-sqlite INPUT [-o FILE] [--csv|--both|--excel] [-d DB] [--sql-only|--list-commands] [--encoding utf-8|gb18030|gbk] [--cmd SET|ADD] [--table NAME] [--type auto|xls|tabular|sql|csv|json]";
async function main() {
  const {
    values: o,
    positionals: [action, path, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      output: { type: "string", short: "o" },
      database: { type: "string", short: "d" },
      cmd: { type: "string", default: "SET" },
      type: { type: "string", default: "auto" },
      table: { type: "string" },
      encoding: { type: "string" },
      csv: { type: "boolean" },
      both: { type: "boolean" },
      excel: { type: "boolean" },
      "sql-only": { type: "boolean" },
      "list-commands": { type: "boolean" },
    },
  });
  const { version, channel } = product();
  if (o.version) return console.log(version, channel);
  if (o.help) return console.log(help);
  check(path && !extra.length && ["to_sql", "to_json", "to_mml", "to_xls", "migrate-sqlite"].includes(action), help);
  check(["SET", "ADD"].includes(o.cmd) && ["auto", "xls", "tabular", "sql", "csv", "json"].includes(o.type), help);
  check([o.csv, o.excel, o.both].filter(Boolean).length < 2, help);
  const ext = extname(path).toLowerCase();
  const base = path.slice(0, path.length - ext.length);
  const write = (target: string, data: string | Uint8Array) => {
    writeFileSync(target, data, { flag: "wx" });
    console.log("Created", basename(target));
  };
  if (action === "migrate-sqlite") {
    const { migrate } = await import("./sqlite.ts");
    const db = migrate(path, version);
    write(o.output ?? base + ".mmlproj", JSON.stringify(db));
    for (const s of db.snapshots)
      console.log(
        s.name,
        Object.keys(s.tables).length,
        Object.values(s.tables).reduce((n, t) => n + t.rows.length, 0),
      );
    console.log("models", db.models.length);
    return;
  }
  const db = empty();
  const raw = readFileSync(path);
  let file = new File([raw], basename(path));
  if (o.encoding) {
    check(/^(utf-?8|gbk|gb18030)$/i.test(o.encoding), "Invalid encoding");
    if (!/\.xlsx?$/i.test(path)) file = new File([new TextDecoder(o.encoding, { fatal: true }).decode(raw)], file.name);
  }
  let stream: Iterable<Command>;
  const kind = o.type === "auto" ? ext.slice(1) : o.type;
  if (action !== "to_mml") {
    check([".txt", ".mml"].includes(ext), help);
    stream = await parse(file);
  } else if (kind === "sql") {
    stream = inserts(await readText(file, /./), o.cmd);
  } else if (ext === ".xls" || kind === "xls") {
    const data: [string, Scalar[][]][] = [];
    if (ext === ".xls") {
      check(
        raw.length <= 20 * 1024 * 1024 && raw.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1",
        "Invalid binary XLS",
      );
      const xls = await import("xlsx");
      const book = xls.read(raw, { type: "buffer", dense: true });
      for (const name of book.SheetNames)
        data.push([name, xls.utils.sheet_to_json<Scalar[]>(book.Sheets[name], { header: 1, defval: null })]);
    } else for (const sheet of (await workbook(file)).worksheets) data.push([sheet.name, sheetRows(sheet)]);
    stream = (function* () {
      for (const [name, rows] of data) {
        if (kind === "tabular") {
          for (const c of tabular(o.table ?? name, rows)) yield { ...c, cmd_type: o.cmd };
          continue;
        }
        for (const row of rows.slice(1)) {
          if (!row) continue;
          const match = String(row[0]).match(/^(.+)\s+(SET|ADD)$/i);
          check(match, "Expected first column TABLE SET or TABLE ADD");
          for (const command of tabular(match[1], [rows[0].slice(1), row.slice(1)]))
            yield { ...command, cmd_type: match[2].toUpperCase() };
        }
      }
    })();
  } else {
    const source = await parse(["json", "csv"].includes(kind) ? new File([file], basename(base) + "." + kind) : file);
    stream = (function* () {
      for (const c of source) yield { ...c, cmd_type: kind === "json" ? c.cmd_type : o.cmd, table: o.table ?? c.table };
    })();
  }
  const result = insertSnapshot(db, file.name, stream);
  const tables = sortedTables(snapshot(db).tables);
  console.log(result.total_count, "rows", tables.length, "tables");
  if (o["list-commands"]) {
    for (const t of tables) console.log(t.table_name, t.rows.length);
    return;
  }
  if (action === "to_sql") {
    const text = sql(tables);
    write(o.output ?? base + ".sql", text);
    if (o.database && !o["sql-only"]) (await import("./sqlite.ts")).createDatabase(o.database, text);
    return;
  }
  if (action === "to_xls") {
    const stem = o.output?.replace(/\.xlsx$/i, "") ?? base;
    if (!o.csv)
      write(stem + ".xlsx", new Uint8Array(await (await exportFile(db, { format: "xlsx" })).blob.arrayBuffer()));
    if (o.csv || o.both) {
      const dir = stem + "_csv";
      mkdirSync(dir, { recursive: false });
      const { blob } = await exportFile(db, { format: "csv" });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const entries =
        tables.length === 1
          ? { [tables[0].table_name.replace(/[<>:"/\\|?*]/g, "_") + ".csv"]: bytes }
          : unzipSync(bytes);
      for (const [name, data] of Object.entries(entries)) {
        check(basename(name) === name);
        write(join(dir, name), data);
      }
    }
    return;
  }
  const format = action === "to_json" ? "json" : "mml";
  const { blob } = await exportFile(db, { format });
  let target = o.output ?? base + "." + format;
  if (action === "to_mml" && (kind === "tabular" || kind === "xlsx") && !o.output?.toLowerCase().endsWith(".mml")) {
    const dir = o.output ?? join(dirname(path), "mml_output");
    mkdirSync(dir, { recursive: true });
    target = join(dir, basename(base) + ".mml");
  }
  write(target, new Uint8Array(await blob.arrayBuffer()));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
