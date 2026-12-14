import ExcelJS from "exceljs";
import Papa from "papaparse";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { checkFile, readText } from "../utils/files.js";
import { check, insertSnapshot, snapshot, sortedTables } from "./domain/configuration.js";
import { commands, formatCommand, infer } from "./domain/mml.js";

export async function workbook(file, max = 20) {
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
      await book.xlsx.load(zipSync(parts, { level: 0 }));
    } else await book.xlsx.load(bytes);
    check(book.worksheets.length);
    return book;
  } catch {
    throw Error("Excel 文件无效、已损坏或解压后超过 100 MB");
  }
}
function cellValue(cell) {
  const v = cell.value;
  if (v instanceof Date) return v.toISOString().replace(/\.000Z$/, "");
  if (v && typeof v === "object") {
    check(!("formula" in v || "sharedFormula" in v || "error" in v), "不支持包含公式或错误的单元格");
    return cell.text;
  }
  return v;
}
export function sheetRows(sheet) {
  const rows = [];
  sheet.eachRow((row, i) => {
    const cells = [];
    row.eachCell((cell, j) => {
      cells[j - 1] = cellValue(cell);
    });
    rows[i - 1] = cells;
  });
  return rows;
}
function* tabular(table, rows, csv = false) {
  const columns = [];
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
async function parse(file) {
  if (/\.xlsx$/i.test(file.name)) {
    const book = await workbook(file);
    return (function* () {
      for (const sheet of book.worksheets) yield* tabular(sheet.name, sheetRows(sheet));
    })();
  }
  const text = await readText(file, /\.(csv|mml|txt)$/i);
  if (!/\.csv$/i.test(file.name)) return commands(text);
  const result = Papa.parse(text, { delimiter: ",", worker: false });
  check(!result.errors.length, "CSV 文件格式无效");
  return tabular(file.name.slice(0, -4).trim() || "TABLE", result.data, true);
}
export async function importFiles(db, { files, network_element }) {
  check(files?.length, "未上传文件");
  const results = [];
  for (const file of files) checkFile(file, /\.(mml|txt|csv|xlsx)$/i);
  for (const file of files) results.push(insertSnapshot(db, file.name, await parse(file), network_element));
  return results;
}
const format = (v) => (Array.isArray(v) ? JSON.stringify(v) : v);
function matrix(t, csv = false) {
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
function unique(used, base, max = 255) {
  let name = base.slice(0, max);
  for (let i = 2; used.has(name.toLowerCase()); i++) {
    const suffix = "_" + i;
    name = base.slice(0, max - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}
export const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export async function exportFile(db, { format: kind, table_name, ids, snapshot_id }) {
  check(["csv", "xlsx", "mml"].includes(kind), "导出格式只支持 mml、csv 或 xlsx");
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
  const used = new Set();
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
    const entries = {};
    for (const t of tables) {
      const stem = unique(
        used,
        t.table_name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^[ .]+|[ .]+$/g, "") || "config",
      );
      const bytes = strToU8("\ufeff" + Papa.unparse(matrix(t, true)) + "\r\n");
      if (tables.length === 1)
        return { blob: new Blob([bytes], { type: "text/csv;charset=utf-8" }), count, filename: stem + suffix };
      entries[stem + ".csv"] = bytes;
    }
    return {
      blob: new Blob([zipSync(entries)], { type: "application/zip" }),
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
  return { blob: new Blob([await book.xlsx.writeBuffer()], { type: xlsxType }), count, filename: "configs" + suffix };
}
