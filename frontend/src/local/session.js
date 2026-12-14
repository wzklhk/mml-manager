import { configuration, check, dict, validKey, nameOf, types } from "./domain/configuration.js";
import { scalar, list } from "./domain/mml.js";
import { models, validateRegistry } from "./models.js";
import { analyze } from "./domain/analysis.js";
import { importFiles, exportFile } from "./tabular.js";
import { writes } from "../repositories/interfaces.js";
import { checkFile } from "../utils/files.js";

const actions = { ...configuration, ...models, analyze, importFiles, exportFile };
const empty = () => ({ format: "mml-manager", version: 1, active_id: null, nextId: 1, snapshots: [], models: [] });
function validate(db) {
  check(db?.format === "mml-manager" && db.version === 1, "不支持的工作区版本");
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
  return db;
}
export function createSession() {
  let current = empty(),
    store;
  return {
    async restore(storage) {
      const data = await storage.load();
      if (data) current = validate(data);
      store = storage;
    },
    async execute(action, input) {
      if (action === "fileMode") {
        store = undefined;
        return;
      }
      if (action === "backup") return new Blob([JSON.stringify(current)], { type: "application/json" });
      if (action === "open" || action === "reset") {
        let next = empty();
        if (action === "open") {
          checkFile(input, /\.mmlproj$/i, 256);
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
      if (!writes.includes(action)) return actions[action](current, input);
      // All mutations run in the worker against an isolated candidate, including multi-file imports.
      const next = structuredClone(current);
      const result = await actions[action](next, input);
      check(new Blob([JSON.stringify(next)]).size <= 256 * 1024 * 1024, "工作区超过 256 MB");
      await store?.save(next);
      current = next;
      return result;
    },
  };
}
