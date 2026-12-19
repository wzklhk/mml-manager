import type { Project, InputFile, ModelRecord, Info, Sources } from "./types.ts";
import ExcelJS from "exceljs";
import { canonicalModel, validateModel, issue, rejectIssues, template, comments, sheets } from "./domain/model.ts";
import { check, validKey, uuid } from "./domain/configuration.ts";
import { checkFile } from "./files.ts";
import { workbook, sheetRows, xlsxType } from "./tabular.ts";

async function readExcel(file: InputFile) {
  const book = await workbook(file, 10);
  const missing = Object.keys(sheets)
    .filter((n) => n !== "Business_Rule" && !book.getWorksheet(n))
    .sort();
  rejectIssues(missing.map((n) => issue(n, "sheet", "缺少必需 Sheet")));
  const raw: Record<string, unknown> = {},
    sources: Sources = {};
  for (const [name, { columns, key }] of Object.entries(sheets)) {
    const sheet = book.getWorksheet(name);
    if (!sheet) continue;
    const rows = sheetRows(sheet);
    const headers = Array.from(rows[0] ?? [], (x) => String(x ?? "").trim());
    const vertical = name === "Model_Info" && headers.filter((h) => columns.includes(h)).length < 2;
    const source: Sources[string] = [];
    rows.forEach((cells, index) => {
      if ((index === 0 && !vertical) || !cells.some((x) => x != null && x !== "")) return;
      const values = vertical
        ? { [String(cells[0]).trim()]: cells[1] ?? null }
        : Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? null]).filter(([h]) => h));
      source.push({ number: index + 1, values });
    });
    sources[name] = source;
    raw[key] = vertical
      ? Object.fromEntries(source.flatMap((x) => Object.entries(x.values)))
      : name === "Model_Info"
        ? source[0]?.values
        : source.map((x) => x.values);
  }
  return canonicalModel(raw, sources);
}
async function readModel(file: InputFile) {
  checkFile(file, /\.(json|xlsx)$/i, 10);
  if (/\.xlsx$/i.test(file.name)) return readExcel(file);
  let raw;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()));
  } catch {
    rejectIssues([issue("JSON", "", "JSON 模型无效")]);
  }
  return canonicalModel(raw);
}
async function downloadTemplate(_: Project, format: string) {
  if (format === "json") return new Blob([JSON.stringify(template, null, 2)], { type: "application/json" });
  check(format === "xlsx", "模板格式只支持 xlsx 或 json");
  const book = new ExcelJS.Workbook();
  for (const [name, { key, columns }] of Object.entries(sheets)) {
    const vertical = name === "Model_Info";
    const sheet = book.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: vertical ? 0 : 1, xSplit: vertical ? 1 : 0 }],
    });
    if (key === "model_info") sheet.addRows(columns.map((k) => [k, template.model_info[k as keyof Info]]));
    else {
      sheet.addRow(columns);
      for (const item of template[key]) sheet.addRow(columns.map((k) => (item as Record<string, unknown>)[k]));
    }
    sheet.columns.forEach((c) => {
      c.width = vertical ? 40 : 24;
    });
    columns.forEach((col, i) => {
      const cell = vertical ? sheet.getCell(i + 1, 1) : sheet.getCell(1, i + 1);
      cell.font = { bold: true };
      cell.note = comments[name][col] || col;
    });
  }
  return new Blob([new Uint8Array(await book.xlsx.writeBuffer())], { type: xlsxType });
}
function record(db: Project, id: string) {
  const item = db.models.find((m) => m.id === id);
  check(item, "模型不存在");
  return item;
}
export function validateRegistry(items: ModelRecord[]) {
  const ids = new Set(),
    versions = new Set(),
    active = new Set();
  for (const item of items) {
    const model = canonicalModel(item.model);
    const key = JSON.stringify([item.model_id, item.model_version]);
    check(
      validKey(item.id) &&
        !ids.has(item.id) &&
        !versions.has(key) &&
        Number.isFinite(Date.parse(item.created_at)) &&
        Number.isFinite(Date.parse(item.updated_at)),
    );
    check(Object.entries(model.model_info).every(([k, v]) => v === (item as Record<string, unknown>)[k]));
    item.model = model;
    ids.add(item.id);
    versions.add(key);
    if (item.status === "ACTIVE") {
      check(!active.has(item.model_id));
      active.add(item.model_id);
    }
  }
}
function status(item: ModelRecord, active: boolean) {
  item.status = item.model.model_info.status = active ? "ACTIVE" : "INACTIVE";
  item.updated_at = new Date().toISOString();
}
export const models = {
  listModels: (db: Project) => ({
    models: db.models.map(({ model, ...meta }) => meta).sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  }),
  getModel: record,
  template: downloadTemplate,
  async importModel(db: Project, file: InputFile) {
    const model = await readModel(file);
    const info = model.model_info;
    check(
      !db.models.some((m) => m.model_id === info.model_id && m.model_version === info.model_version),
      "相同 model_id 和 model_version 的模型已存在",
    );
    info.status = "INACTIVE";
    const time = new Date().toISOString();
    const item = { id: uuid(), ...info, model, created_at: time, updated_at: time };
    db.models.unshift(item);
    return item;
  },
  validateModel(db: Project, id: string) {
    const model = record(db, id);
    const errors = validateModel(model.model);
    return { valid: !errors.length, errors, model };
  },
  setActive(db: Project, { id, active }: { id: string; active: boolean }) {
    check(typeof active === "boolean", "active 必须是 boolean");
    const model = record(db, id);
    if (active) {
      rejectIssues(validateModel(model.model));
      for (const item of db.models)
        if (item.model_id === model.model_id && item.status === "ACTIVE") status(item, false);
    }
    status(model, active);
    return { model };
  },
  deleteModel(db: Project, id: string) {
    const model = record(db, id);
    check(model.status !== "ACTIVE", "激活模型不能直接删除，请先停用模型");
    db.models.splice(db.models.indexOf(model), 1);
    return { message: "模型已删除" };
  },
};
