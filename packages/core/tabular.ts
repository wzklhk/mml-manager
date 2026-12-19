import type { Value, Table, Scalar, Project, InputFile, Command, ExportOptions } from "./types.ts";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { checkFile, readText } from "./files.ts";
import { dict, validKey, check, insertSnapshot, snapshot, sortedTables } from "./domain/configuration.ts";
import { list, scalar, commands, formatCommand, infer } from "./domain/mml.ts";

export async function workbook(file: InputFile, max = 20) {
  checkFile(file, /\.xlsx$/i, max);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    let size = 0,
      count = 0,
      hasWorkbook = false,
      hasOpenPyxlNotes = false;
    unzipSync(bytes, {
      filter: (entry) => {
        size += entry.originalSize;
        check(size <= 100 * 1024 * 1024 && ++count <= 5000);
        check(!entry.name.split("/").includes(".."));
        if (entry.name.startsWith("xl/comments/")) hasOpenPyxlNotes = true;
        if (entry.name === "xl/workbook.xml") hasWorkbook = true;
        return false;
      },
    });
    check(hasWorkbook);
    const book = new ExcelJS.Workbook();
    // openpyxl emits absolute comment targets that ExcelJS cannot resolve. We only consume cell values.
    if (hasOpenPyxlNotes) {
      const parts = unzipSync(bytes);
      for (const path of Object.keys(parts)) {
        if (!/^xl\/worksheets\/_rels\/[^/]+\.rels$/.test(path)) continue;
        const xml = strFromU8(parts[path]).replace(
          /<Relationship\b[^>]*\bType=["'][^"']*\/(?:comments|vmlDrawing)["'][^>]*\/>/g,
          "",
        );
        parts[path] = strToU8(xml);
      }
      await book.xlsx.load(zipSync(parts, { level: 0 }).buffer);
    } else await book.xlsx.load(bytes.buffer);
    check(book.worksheets.length);
    return book;
  } catch {
    throw Error("Excel 文件无效、已损坏或解压后超过 100 MB");
  }
}
function cellValue(cell: ExcelJS.Cell): Scalar {
  const v = cell.value;
  if (v instanceof Date) return v.toISOString().replace(/\.000Z$/, "");
  if (v && typeof v === "object") {
    check(!("formula" in v || "sharedFormula" in v || "error" in v), "不支持包含公式或错误的单元格");
    return cell.text;
  }
  return v ?? null;
}
export function sheetRows(sheet: ExcelJS.Worksheet) {
  const rows: Scalar[][] = [];
  sheet.eachRow((row, i) => {
    const cells: Scalar[] = [];
    row.eachCell((cell, j) => {
      cells[j - 1] = cellValue(cell);
    });
    rows[i - 1] = cells;
  });
  return rows;
}
export function* tabular(table: string, rows: Scalar[][], csv = false) {
  const columns: [string, number][] = [];
  rows[0]?.forEach((h, i) => {
    if (String(h ?? "").trim()) columns.push([String(h).trim(), i]);
  });
  check(new Set(columns.map(([k]) => k)).size === columns.length, "表 " + table + " 包含重复列名");
  for (let i = 1; i < rows.length; i++) {
    if (!rows[i]) continue;
    const values = Object.fromEntries(
      columns.map(([key, index]) => [key, infer(rows[i][index] ?? (csv ? "" : null), { csv, excel: !csv })]),
    );
    if (Object.values(values).some((v) => v != null && v !== "")) yield { cmd_type: "SET", table, values };
  }
}
export async function parse(file: InputFile) {
  if (/\.xlsx$/i.test(file.name)) {
    const book = await workbook(file);
    return (function* () {
      for (const sheet of book.worksheets) yield* tabular(sheet.name, sheetRows(sheet));
    })();
  }
  const text = await readText(file, /\.(csv|mml|txt|json)$/i);
  if (!/\.csv$/i.test(file.name))
    return /\.json$/i.test(file.name) ? jsonCommands(JSON.parse(text)) : commands(text, false, true);
  const result = Papa.parse<string[]>(text, { delimiter: ",", worker: false });
  check(!result.errors.length, "CSV 文件格式无效");
  return tabular(file.name.slice(0, -4).trim() || "TABLE", result.data, true);
}
export async function importFiles(
  db: Project,
  { files, network_element }: { files: InputFile[]; network_element?: string },
) {
  check(files?.length, "未上传文件");
  const results = [];
  for (const file of files) checkFile(file, /\.(mml|txt|csv|xlsx|json)$/i);
  for (const file of files) results.push(insertSnapshot(db, file.name, await parse(file), network_element));
  return results;
}
const format = (v: Value) => (Array.isArray(v) ? JSON.stringify(v) : v);
function matrix(t: Table, csv = false) {
  return [
    t.columns,
    ...t.rows.map((r) =>
      t.columns.map((k) => {
        const v = format(r.values[k]);
        if (!csv) return v ?? null;
        if (v === null) return "null";
        if (typeof v === "string" && !Array.isArray(r.values[k]) && infer(v, { csv: true }) !== v)
          return JSON.stringify(v);
        return v ?? "";
      }),
    ),
  ];
}
function unique(used: Set<string>, base: string, max = 255) {
  let name = base.slice(0, max);
  for (let i = 2; used.has(name.toLowerCase()); i++) {
    const suffix = "_" + i;
    name = base.slice(0, max - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}
export const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export async function exportFile(db: Project, { format: kind, table_name, ids, snapshot_id }: ExportOptions) {
  check(["csv", "xlsx", "mml", "json"].includes(kind), "导出格式只支持 mml、csv、json 或 xlsx");
  check(!ids || ids.length, "没有选中要导出的配置");
  check(!ids || table_name, "导出选中配置时必须指定 table_name");
  const selected = ids && new Set(ids);
  const tables = sortedTables(snapshot(db, snapshot_id).tables)
    .filter((t) => !table_name || t.table_name === table_name)
    .map((t) => (selected ? { ...t, rows: t.rows.filter((r) => selected.has(r.id)) } : t))
    .filter((t) => t.rows.length);
  check(tables.length, "没有可导出的配置");
  const count = tables.reduce((n, t) => n + t.rows.length, 0);
  const time = new Date().toISOString().slice(0, 19).replace("T", " ");
  const stamp = time.replace(" ", "_").replaceAll(/[-:]/g, "");
  const suffix = (ids ? "_selected_" : "_") + stamp + "." + kind;
  const used = new Set<string>();
  if (kind === "json") {
    const configs = Object.fromEntries(
      tables.map((t) => [t.table_name, t.rows.map(({ cmd_type, values }) => ({ cmd_type, values }))]),
    );
    return {
      blob: new Blob([JSON.stringify({ meta: { total_configs: count }, configs }, null, 2)], {
        type: "application/json",
      }),
      filename: "configs" + suffix,
      count,
    };
  }
  if (kind === "mml") {
    const lines = ["\ufeff-- 由MML Manager导出" + (ids ? "（选中行）" : ""), "-- 生成时间: " + time, ""];
    for (const t of tables) {
      if (!ids) lines.push("-- ===== " + t.table_name + " =====");
      for (const row of t.rows) lines.push(formatCommand(t, row));
      if (!ids) lines.push("");
    }
    return {
      blob: new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" }),
      count,
      filename: (ids ? table_name : "export") + suffix,
    };
  }
  if (kind === "csv") {
    const entries: Record<string, Uint8Array> = {};
    for (const t of tables) {
      const stem = unique(
        used,
        t.table_name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^[ .]+|[ .]+$/g, "") || "config",
      );
      const bytes = strToU8("\ufeff" + Papa.unparse(matrix(t, true)) + "\r\n");
      if (tables.length === 1)
        return {
          blob: new Blob([new Uint8Array(bytes)], { type: "text/csv;charset=utf-8" }),
          count,
          filename: stem + suffix,
        };
      entries[stem + ".csv"] = bytes;
    }
    return {
      blob: new Blob([new Uint8Array(zipSync(entries))], { type: "application/zip" }),
      count,
      filename: "configs_csv_" + stamp + ".zip",
    };
  }
  const book = new ExcelJS.Workbook();
  for (const t of tables) {
    const name = unique(used, t.table_name.replace(/[[\]:*?/\\]/g, "_").replace(/^'+|'+$/g, "") || "Config", 31);
    const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.addRows(matrix(t));
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((c) => {
      c.width = 24;
    });
    sheet.autoFilter = { from: "A1", to: { row: sheet.rowCount, column: sheet.columnCount } };
  }
  return {
    blob: new Blob([new Uint8Array(await book.xlsx.writeBuffer())], { type: xlsxType }),
    count,
    filename: "configs" + suffix,
  };
}
export function* jsonCommands(raw: unknown): Generator<Command> {
  check(dict(raw));
  const tables = raw.configs ?? raw.tables ?? raw;
  check(dict(tables));
  for (const [table, items] of Object.entries(tables)) {
    check(validKey(table) && Array.isArray(items), "配置 JSON 无效");
    for (const item of items) {
      check(dict(item));
      const cmd_type = item.cmd_type ?? "SET",
        values = item.values ?? item.config_data;
      check(
        (cmd_type === "ADD" || cmd_type === "SET") &&
          dict(values) &&
          Object.values(values).every((v) => scalar(v) || list(v)),
      );
      yield { table, cmd_type, values: values as Record<string, Value> };
    }
  }
}
