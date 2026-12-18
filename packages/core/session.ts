import type { Project, InputFile, Recovery } from "./types.ts";
import { configuration, check, dict, validKey, nameOf, types } from "./domain/configuration.ts";
import { scalar, list } from "./domain/mml.ts";
import { models, validateRegistry } from "./models.ts";
import { analyze } from "./domain/analysis.ts";
import { importFiles, exportFile } from "./tabular.ts";
import { writes } from "./interfaces.ts";
import { checkFile } from "./files.ts";

export const actions = { ...configuration, ...models, analyze, importFiles, exportFile };
export const empty = (): Project => ({
  format: "mml-manager",
  version: 1,
  schemaVersion: 1,
  active_id: null,
  nextId: 1,
  snapshots: [],
  models: [],
});
export function validate(input: unknown) {
  const db = input as Project;
  check(
    db?.format === "mml-manager" &&
      (db.version === undefined || db.version === 1) &&
      (db.schemaVersion === undefined || db.schemaVersion === 1),
    "不支持的工作区版本",
  );
  check(Array.isArray(db.snapshots) && Array.isArray(db.models) && Number.isSafeInteger(db.nextId) && db.nextId > 0);
  const snapshots = new Set(),
    ids = new Set();
  for (const s of db.snapshots) {
    check(
      validKey(s.id) &&
        !snapshots.has(s.id) &&
        nameOf(s.name) === s.name &&
        typeof s.network_element === "string" &&
        Number.isFinite(Date.parse(s.loaded_at)) &&
        dict(s.tables),
    );
    snapshots.add(s.id);
    for (const [key, t] of Object.entries(s.tables)) {
      check(
        validKey(key) &&
          key === t.table_name &&
          Array.isArray(t.columns) &&
          t.columns.length &&
          t.columns.every(validKey) &&
          new Set(t.columns).size === t.columns.length,
      );
      check(
        dict(t.column_types) &&
          t.columns.every((k) => Object.hasOwn(t.column_types, k)) &&
          Object.entries(t.column_types).every(([k, v]) => t.columns.includes(k) && types.includes(v)) &&
          Array.isArray(t.rows),
      );
      const keys = new Set(t.columns);
      for (const row of t.rows) {
        check(
          Number.isSafeInteger(row.id) &&
            row.id > 0 &&
            row.id < db.nextId &&
            !ids.has(row.id) &&
            ["ADD", "SET"].includes(row.cmd_type) &&
            dict(row.values),
        );
        ids.add(row.id);
        check(Object.entries(row.values).every(([k, v]) => keys.has(k) && (scalar(v) || list(v))));
      }
    }
  }
  check(snapshots.size ? snapshots.has(db.active_id) : db.active_id === null);
  validateRegistry(db.models);
  return { ...db, schemaVersion: 1, version: 1 };
}
export function createSession(appVersion?: string) {
  let current = empty(),
    store: Recovery | undefined;
  return {
    async restore(storage: Recovery) {
      const data = await storage.load();
      if (data) current = validate(data);
      else await storage.save(current);
      store = storage;
    },
    async execute(action: string, input?: unknown) {
      if (action === "fileMode") {
        store = undefined;
        return;
      }
      if (action === "backup") {
        const blob = new Blob([JSON.stringify({ ...current, appVersion })], { type: "application/json" });
        check(blob.size <= 256 * 1024 * 1024, "工作区超过 256 MB");
        return blob;
      }
      if (action === "open" || action === "reset") {
        let next = empty();
        if (action === "open") {
          check(input instanceof Blob && "name" in input && typeof input.name === "string");
          checkFile(input as InputFile, /\.mmlproj$/i, 256);
          let data;
          try {
            data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await input.arrayBuffer()));
          } catch {
            throw Error("工作区文件损坏");
          }
          next = validate(data);
        }
        await store?.save(action === "reset" ? null : next);
        current = next;
        return;
      }
      check(Object.hasOwn(actions, action), "未知操作");
      const run = actions[action as keyof typeof actions] as (db: Project, arg: unknown) => unknown;
      if (!writes.includes(action)) return run(current, input);
      // All mutations run in the worker against an isolated candidate, including multi-file imports.
      const next = candidate(current, action, input);
      const result = await run(next, input);
      check(projectSize(next) <= 256 * 1024 * 1024, "工作区超过 256 MB");
      await store?.save(next);
      current = next;
      return result;
    },
  };
}
export type Operations = typeof actions;
export type Repository = {
  [K in keyof Operations]: (
    ...args: Parameters<Operations[K]> extends [Project, ...infer Args] ? Args : never
  ) => Promise<Awaited<ReturnType<Operations[K]>>>;
};
function candidate(db: Project, action: string, input: unknown): Project {
  const next = { ...db, snapshots: db.snapshots.map((s) => ({ ...s })) };
  if (action.endsWith("Model") || action === "setActive") next.models = structuredClone(db.models);
  if (action.endsWith("Table") || action.endsWith("Config") || action === "batchDelete") {
    const active = next.snapshots.find((s) => s.id === db.active_id);
    if (active) {
      // Table definitions replace whole tables. Row mutations only touch the selected table
      // and updateConfig replaces one row's values. Keep other rows and snapshots shared.
      active.tables = { ...active.tables };
      if (
        dict(input) &&
        validKey(input.table_name) &&
        Object.hasOwn(active.tables, input.table_name) &&
        (action.endsWith("Config") || action === "batchDelete")
      ) {
        const name = input.table_name,
          table = active.tables[name];
        const rows =
          action === "updateConfig"
            ? table.rows.map((row) => (row.id === input.id ? { ...row } : row))
            : table.rows.slice();
        active.tables[name] = { ...table, column_types: { ...table.column_types }, rows };
      }
    }
  }
  return next;
}
// Unchanged table objects are shared across revisions. Count UTF-8 in bounded batches.
const sizes = new WeakMap<object, number>();
function projectSize(db: Project) {
  let bytes = new Blob([JSON.stringify({ ...db, snapshots: [] })]).size;
  for (const s of db.snapshots) {
    bytes += new Blob([JSON.stringify({ ...s, tables: {} })]).size + 1;
    for (const t of Object.values(s.tables)) {
      let size = sizes.get(t);
      if (size === undefined) {
        size = new Blob([JSON.stringify(t.table_name), JSON.stringify({ ...t, rows: [] })]).size + 2;
        for (let i = 0; i < t.rows.length; i += 2000)
          size += new Blob([JSON.stringify(t.rows.slice(i, i + 2000))]).size;
        sizes.set(t, size);
      }
      bytes += size;
    }
  }
  return bytes;
}
