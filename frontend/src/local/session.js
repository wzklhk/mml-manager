import { configuration, check, dict, validKey, nameOf, types } from "./domain/configuration.js";
import { scalar, list } from "./domain/mml.js";
import { models, validateRegistry } from "./models.js";
import { analyze } from "./domain/analysis.js";
import { importFiles, exportFile } from "./tabular.js";
import { writes } from "../repositories/interfaces.js";
import { identify, readProject, saveProject } from "./archive.js";
import { openStore } from "./indexeddb.js";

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
  let current = identify(empty()),
    store,
    detached,
    detachedId;
  current.project.local = false;
  function info() {
    return { ...current.project, recent: store?.recent?.() || [] };
  }
  async function publish(next) {
    await store?.save(next);
    current = next;
    return info();
  }
  return {
    async restore(storage) {
      const data = await storage.load();
      if (data) {
        current = identify(validate(data));
        if (storage.legacy?.()) await storage.save(current);
      }
      store = storage;
      return info();
    },
    async execute(action, input) {
      if (action === "fileMode") {
        detached = store;
        detachedId = current.project.projectId;
        store = undefined;
        return;
      }
      if (action === "backup") return new Blob([JSON.stringify(current)], { type: "application/json" });
      if (action === "info") return info();
      if (action === "indexedMode") {
        const storage = detached || (await openStore(input));
        if (!detached) await storage.load();
        const existing = await storage.find(current.project.projectId);
        if (existing && (!detached || current.project.projectId !== detachedId))
          throw Error("Conflict: use Save As before switching to IndexedDB");
        const next = {
          ...current,
          project: { ...current.project, local: current.project.local || !current.project.revision },
        };
        await storage.save(next);
        current = next;
        store = storage;
        detached = undefined;
        return info();
      }
      if (action === "saveProject") {
        const result = await saveProject(validate(current), input);
        if (input.root || input.as) await publish({ ...current, project: result.project });
        return { ...info(), blob: result.blob };
      }
      if (action === "recent") {
        const data = await store?.find(input);
        check(data, "Please authorize the directory or open the package again");
        return publish(validate(data));
      }
      if (action === "reset") return publish(identify(empty(), input || "Untitled"));
      if (action === "open") {
        const next = validate(await readProject(input.file || input));
        const same = current.project.projectId === next.project.projectId;
        const old = same ? current : await store?.find(next.project.projectId);
        if (old?.project.local && !input.reload) {
          if (
            old.project.revision === next.project.revision &&
            old.project.catalogSha256 === next.project.catalogSha256
          )
            return publish(old);
          throw Error("Conflict: keep local changes or Save As before reloading");
        }
        return publish(next);
      }
      check(Object.hasOwn(actions, action), "未知操作");
      if (!writes.includes(action)) return actions[action](current, input);
      // All mutations run in the worker against an isolated candidate, including multi-file imports.
      const next = structuredClone(current);
      const result = await actions[action](next, input);
      check(
        new Blob([
          JSON.stringify(next, (_, v) => {
            if (typeof v === "number")
              check(Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER, "Unsafe numeric precision");
            return v;
          }),
        ]).size +
          (next.resources || []).reduce((size, r) => size + r.content.size, 0) <=
          256 * 1024 * 1024,
        "工作区超过 256 MB",
      );
      identify(next).project.local = true;
      await publish(next);
      return result;
    },
  };
}
