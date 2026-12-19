import type { Value, Scalar, Command, Values, Table, Row } from "../types.ts";
import { formatMmlValue } from "../mmlValue.ts";

export const scalar = (v: unknown): v is Scalar =>
  v === null || ["boolean", "string"].includes(typeof v) || Number.isFinite(v);
export const list = (v: unknown): v is Scalar[] => Array.isArray(v) && v.length >= 2 && v.every(scalar);
export function infer(value: Scalar, { csv = false, excel = false } = {}): Value {
  if (typeof value !== "string") return value;
  if (!value.trim()) return csv ? "" : excel ? value : null;
  try {
    const n = JSON.parse(value);
    if (!excel && Number.isInteger(n) && !Number.isSafeInteger(n)) return value;
    if (!excel && scalar(n)) return n;
    if ((csv || excel) && list(n)) return n;
  } catch {
    /* legacy bare string */
  }
  return value;
}

// Find the next delimiter outside a quoted literal, accepting JSON and doubled quotes.
function end(text: string, i: number, delimiters: string) {
  let q = "";
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === q) {
        if (text[i + 1] === q) i++;
        else q = "";
      } else if (c === "\\") i++;
    } else if (c === "'" || c === '"') q = c;
    else if (delimiters.includes(c)) break;
  }
  return i;
}
function readValue(text: string, i: number): [Value, number, boolean] {
  while (i < text.length && /\s/.test(text[i])) i++;
  const start = i,
    q = text[i];
  if (q !== "'" && q !== '"') {
    while (i < text.length && !",&".includes(text[i])) i++;
    const raw = text.slice(start, i).trim();
    const value = infer(raw);
    return [value, i, typeof value === "number" && /[.e]/i.test(raw)];
  }
  // Python _read_value keeps only the first quoted literal in a legacy "A"-"B" token.
  let value = "";
  for (i++; i < text.length; i++) {
    const c = text[i];
    if (c === q) {
      if (text[i + 1] === q) {
        value += q;
        i++;
        continue;
      }
      i++;
      break;
    }
    if (c === "\\" && i + 1 < text.length) {
      if (q === '"') {
        value += c + text[++i];
        continue;
      }
      if (text[i + 1] === q) {
        value += q;
        i++;
        continue;
      }
    }
    value += c;
  }
  if (q === '"') {
    try {
      value = JSON.parse(text.slice(start, i));
    } catch {
      /* doubled quotes */
    }
  }
  while (i < text.length && !",&".includes(text[i])) i++;
  return [value, i, false];
}
export function pairs(text: string, decimals = new Set<string>(), strict = false): Values {
  const entries = [];
  const seen = new Set<string>();
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i])) i++;
    const start = i;
    while (i < text.length && text[i] !== "=" && text[i] !== ",") i++;
    if (text[i] !== "=") {
      if (strict && start < text.length) throw Error("字段缺少等号");
      break;
    }
    const key = text.slice(start, i).trim();
    const values = [];
    do {
      const [value, next, decimal] = readValue(text, i + 1);
      i = next;
      if (decimal) decimals.add(key);
      values.push(value);
    } while (text[i] === "&");
    if (strict && (!key || seen.has(key))) throw Error("重复或空字段 " + key);
    seen.add(key);
    if (key) entries.push([key, values.length === 1 ? values[0] : values]);
  }
  return Object.fromEntries(entries);
}

export function* commands(text: string, vendor = false, strict = false, warnings?: string[]): Generator<Command> {
  const start = /^(?:[^\S\r\n]*)(?:ADD|SET)\s+|(?<=;)\s*(?:ADD|SET)\s+/gim;
  let offset = 0;
  while (offset < text.length) {
    if (!vendor) {
      start.lastIndex = offset;
      const match = start.exec(text);
      if (strict) {
        const gap = text
          .slice(offset, match?.index)
          .replace(/^\s*(?:--|#|\/\/).*$/gm, "")
          .trim();
        if (gap) throw Error("未识别指令或文本，位置 " + offset);
      }
      if (!match) return;
      offset = match.index;
    }
    const stop = end(text, offset, ";");
    if (stop === text.length) {
      if (strict) throw Error("命令缺少结束符或引号未闭合");
      if (
        vendor &&
        text
          .slice(offset)
          .replace(/^\s*(?:--|#|\/\/).*$/gm, "")
          .trim()
      )
        warnings?.push("命令缺少结束符或引号未闭合，位置 " + offset);
      return;
    }
    const statement = vendor
      ? text
          .slice(offset, stop)
          .replace(/^\s*(?:--|#|\/\/).*$/gm, "")
          .trim()
      : text.slice(offset, stop).trim();
    offset = stop + 1;
    const parts = statement.match(vendor ? /^(ADD|SET)\s+([^:]+):([\s\S]*)/i : /^(ADD|SET)\s+([^:]+):([\s\S]*)/i);
    const decimals = new Set<string>();
    if (strict && !parts) throw Error("无效的命令");
    if (parts) {
      const [, verb, name, body] = parts;
      const table = name.trim().replace(/\s+/g, " ");
      if (!table && strict) throw Error("命令缺少表名");
      if (table) yield { cmd_type: verb.toUpperCase(), table, values: pairs(body, decimals, strict), decimals };
    } else if (vendor && statement.indexOf(":") > 0) {
      const i = statement.indexOf(":");
      yield {
        cmd_type: "",
        table: statement.slice(0, i).trim().replace(/\s+/g, " "),
        values: pairs(statement.slice(i + 1)),
      };
    } else if (vendor && statement) warnings?.push("未知命令，位置 " + stop);
  }
}

export function formatCommand(table: Table, row: Row) {
  const fields = Object.entries(row.values).map(([k, v]) => {
    let text = formatMmlValue(v);
    if (typeof v === "number" && Number.isInteger(v) && table.column_types[k] === "decimal" && !text.includes("e"))
      text += ".0";
    return k + "=" + text;
  });
  return fields.length ? row.cmd_type + " " + table.table_name + ":" + fields.join(",") + ";" : "";
}
