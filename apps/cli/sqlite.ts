import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { empty, validate } from "@mml/core/session";
import { check, validKey } from "@mml/core/domain/configuration";
import type { ModelRecord, Snapshot, Table } from "@mml/core/types";
export function createDatabase(path: string, generatedSql: string) {
  writeFileSync(path, "", { flag: "wx" });
  const db = new DatabaseSync(path);
  try {
    db.exec(generatedSql);
  } finally {
    db.close();
  }
}
export function migrate(source: string, appVersion: string) {
  // SQLite may create -shm even on read-only WAL databases. Open only a private copy.
  const dir = mkdtempSync(join(tmpdir(), "mml-"));
  try {
    const file = join(dir, "source.db");
    check(!existsSync(source + "-journal"), "Stop the legacy server and checkpoint the database first");
    copyFileSync(source, file);
    if (existsSync(source + "-wal")) copyFileSync(source + "-wal", file + "-wal");
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
      const rows = (query: string) => db.prepare(query).all();
      check(!rows("PRAGMA foreign_key_check").length, "Broken references");
      const project = { ...empty(), appVersion };
      const byId = new Map<string, Snapshot>();
      for (const row of rows("SELECT * FROM _mml_snapshots ORDER BY loaded_at DESC")) {
        const item = { ...row, tables: Object.create(null) } as Snapshot;
        byId.set(item.id, item);
        project.snapshots.push(item);
      }
      const expected = new Map<Table, number>();
      for (const row of rows("SELECT * FROM _mml_snapshot_tables")) {
        const s = byId.get(String(row.snapshot_id));
        const key = String(row.table_name);
        check(s && validKey(key) && !s.tables[key], "Invalid snapshot table");
        const table: Table = {
          table_name: key,
          columns: JSON.parse(String(row.columns_json)),
          column_types: JSON.parse(String(row.column_types_json ?? "{}")),
          rows: [],
        };
        expected.set(table, Number(row.row_count));
        s.tables[key] = table;
      }
      for (const row of rows("SELECT * FROM _mml_snapshot_rows ORDER BY id")) {
        const table = byId.get(String(row.snapshot_id))?.tables[String(row.table_name)];
        check(table, "Orphan row");
        const id = Number(row.id);
        table.rows.push({ id, cmd_type: String(row.cmd_type), values: JSON.parse(String(row.values_json)) });
        project.nextId = Math.max(project.nextId, id + 1);
      }
      for (const [table, count] of expected) {
        check(count === table.rows.length, "Row count mismatch");
        for (const key of table.columns) {
          check(validKey(key));
          if (Object.hasOwn(table.column_types, key)) continue;
          const kinds = new Set(
            table.rows
              .map((r) => r.values[key])
              .filter((v) => v != null && v !== "")
              .map((v) =>
                Array.isArray(v)
                  ? "array"
                  : typeof v === "number"
                    ? Number.isInteger(v)
                      ? "integer"
                      : "decimal"
                    : typeof v,
              ),
          );
          if (kinds.has("decimal")) kinds.delete("integer");
          table.column_types[key] = kinds.has("array") ? "array" : kinds.size === 1 ? [...kinds][0] : "string";
        }
      }
      const active = rows("SELECT value FROM _mml_state WHERE key='active_snapshot_id'")[0]?.value;
      project.active_id = active == null ? (project.snapshots[0]?.id ?? null) : String(active);
      if (rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_definition'").length) {
        for (const { content_json, ...record } of rows("SELECT * FROM model_definition ORDER BY updated_at DESC")) {
          project.models.push({ ...record, model: JSON.parse(String(content_json)) } as ModelRecord);
        }
      }
      return validate(project);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
