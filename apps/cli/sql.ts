import { check, validKey } from "@mml/core/domain/configuration";
import type { Table, Value, Command } from "@mml/core/types";

const identifier = (s: string) => '"' + s.replaceAll('"', '""') + '"';
function literal(v: Value): string {
  if (v == null) return "NULL";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return "json(" + literal(JSON.stringify(v)) + ")";
  check(!v.includes("\0"), "NUL in SQL string");
  return "'" + v.replaceAll("'", "''") + "'";
}
export function sql(tables: Table[]) {
  const lines = ["BEGIN;"];
  for (const { table_name, columns, rows } of tables) {
    const table = identifier(table_name);
    // No column affinity: SQLite must not turn '001' into 1.
    lines.push("CREATE TABLE " + table + " (" + columns.map(identifier).join(", ") + ");");
    for (const { values } of rows) {
      const cols = Object.keys(values);
      lines.push(
        "INSERT INTO " +
          table +
          " (" +
          cols.map(identifier).join(", ") +
          ") VALUES (" +
          cols.map((k) => literal(values[k])).join(", ") +
          ");",
      );
    }
  }
  return [...lines, "COMMIT;", ""].join("\n");
}

// Only decode literal INSERTs. Never execute input SQL.
export function* inserts(text: string, cmd_type: string): Generator<Command> {
  const token = /\s+|--[^\r\n]*|"(?:[^"]|"")*"|'(?:[^']|'')*'|\x60[^\x60]*\x60|\[[^\]]*\]|[(),;]|[^\s"',();]+/gy;
  let i = 0;
  function next(): string {
    while (i < text.length) {
      token.lastIndex = i;
      const part = token.exec(text)?.[0];
      check(part, "Invalid SQL at " + i);
      i = token.lastIndex;
      if (!/^\s|^--/.test(part)) return part;
    }
    return "";
  }
  function expect(s: string) {
    check(next().toUpperCase() === s, "Expected " + s + " at " + i);
  }
  function name(raw: string) {
    const key = /^["\x60[]/.test(raw) ? raw.slice(1, -1).replaceAll('""', '"') : raw;
    check(validKey(key) && !/[=,;\r\n:]/.test(key), "Invalid identifier");
    return key;
  }
  function value(): Value {
    const v = next();
    if (v.toLowerCase() === "json") {
      expect("(");
      const source = value();
      expect(")");
      check(typeof source === "string");
      const items: unknown = JSON.parse(source);
      check(
        Array.isArray(items) &&
          items.length >= 2 &&
          items.every((x) => x === null || ["boolean", "string"].includes(typeof x) || Number.isFinite(x)),
      );
      return items;
    }
    if (v.startsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
    if (/^(true|false|null)$/i.test(v)) return JSON.parse(v.toLowerCase());
    check(v !== "" && Number.isFinite(Number(v)), "Unsupported SQL value " + v);
    return Number(v);
  }
  for (let verb = next(); verb; verb = next()) {
    if (/^(pragma|drop|create|begin|commit)$/i.test(verb)) {
      while (true) {
        const item = next();
        if (item === ";" || !item) break;
      }
      continue;
    }
    check(/^insert$/i.test(verb), "Only literal INSERT statements supported");
    let table = next();
    if (/^into$/i.test(table)) table = next();
    table = name(table);
    expect("(");
    const columns = [name(next())];
    let sep = next();
    while (sep === ",") {
      columns.push(name(next()));
      sep = next();
    }
    check(sep === ")" && new Set(columns).size === columns.length);
    expect("VALUES");
    do {
      expect("(");
      const values = Object.fromEntries(
        columns.map((k, index) => {
          if (index) expect(",");
          return [k, value()];
        }),
      );
      expect(")");
      yield { table, cmd_type, values };
      sep = next();
    } while (sep === ",");
    check(!sep || sep === ";", "Invalid SQL statement");
  }
}
