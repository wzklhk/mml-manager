import { formatMmlValue } from "../../utils/mmlValue.js";

export const scalar = (v) => v === null || ["boolean", "string"].includes(typeof v) || Number.isFinite(v);
export const list = (v) => Array.isArray(v) && v.length >= 2 && v.every(scalar);
export function infer(value, { csv = false, excel = false } = {}) {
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
function end(text, i, delimiters) {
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
function readValue(text, i) {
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
export function pairs(text, decimals = new Set()) {
  const entries = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i])) i++;
    const start = i;
    while (i < text.length && text[i] !== "=" && text[i] !== ",") i++;
    if (text[i] !== "=") break;
    const key = text.slice(start, i).trim();
    const values = [];
    do {
      const [value, next, decimal] = readValue(text, i + 1);
      i = next;
      if (decimal) decimals.add(key);
      values.push(value);
    } while (text[i] === "&");
    if (key) entries.push([key, values.length === 1 ? values[0] : values]);
  }
  return Object.fromEntries(entries);
}

export function* commands(text, vendor = false) {
  const start = /^(?:[^\S\r\n]*)(?:ADD|SET)\s+|(?<=;)\s*(?:ADD|SET)\s+/gim;
  let offset = 0;
  while (offset < text.length) {
    if (!vendor) {
      start.lastIndex = offset;
      const match = start.exec(text);
      if (!match) return;
      offset = match.index;
    }
    const stop = end(text, offset, ";");
    if (stop === text.length) return;
    const statement = text.slice(offset, stop).trim();
    offset = stop + 1;
    const parts = statement.match(vendor ? /\b(ADD|SET)\s+([^:]+):([\s\S]*)/i : /^(ADD|SET)\s+([^:]+):([\s\S]*)/i);
    const decimals = new Set();
    if (parts) {
      const [, verb, name, body] = parts;
      const table = name.trim().replace(/\s+/g, " ");
      if (table) yield { cmd_type: verb.toUpperCase(), table, values: pairs(body, decimals), decimals };
    } else if (vendor && statement.indexOf(":") > 0) {
      const i = statement.indexOf(":");
      yield {
        cmd_type: "",
        table: statement.slice(0, i).trim().replace(/\s+/g, " "),
        values: pairs(statement.slice(i + 1)),
      };
    }
  }
}

export function formatCommand(table, row) {
  const fields = Object.entries(row.values).map(([k, v]) => {
    let text = formatMmlValue(v);
    if (typeof v === "number" && Number.isInteger(v) && table.column_types[k] === "decimal" && !text.includes("e"))
      text += ".0";
    return k + "=" + text;
  });
  return fields.length ? row.cmd_type + " " + table.table_name + ":" + fields.join(",") + ";" : "";
}
