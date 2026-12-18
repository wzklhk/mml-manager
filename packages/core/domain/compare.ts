import type { Row, Values, Tables } from "../types.ts";
export const keys = ["ID", "INDEX", "SEQ", "SEQUENCE", "NAME", "MOID", "DN", "OBJECTID"];
export const pyString = (v: unknown): string =>
  v === null
    ? "None"
    : v === true
      ? "True"
      : v === false
        ? "False"
        : Array.isArray(v)
          ? "[" + v.map((x) => (typeof x === "string" ? "'" + x + "'" : pyString(x))).join(", ") + "]"
          : String(v);
function keyField(before: Row[], after: Row[]) {
  const first = before[0] ?? after[0];
  if (!first) return;
  const fields = Object.keys(first.values);
  return [...keys, ...fields.filter((k) => k.endsWith("_ID")).sort()].find(
    (k) =>
      fields.includes(k) &&
      [before, after].every((rows) => {
        const values = rows.map((r) => (Object.hasOwn(r.values, k) ? pyString(r.values[k]) : ""));
        return !values.includes("") && new Set(values).size === rows.length;
      }),
  );
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(", ") + "]";
  if (!v || typeof v !== "object") return JSON.stringify(v);
  return (
    "{" +
    Object.keys(v)
      .sort()
      .map((k) => JSON.stringify(k) + ": " + canonical((v as Values)[k]))
      .join(", ") +
    "}"
  );
}
function equal(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (["boolean", "number"].includes(typeof a) && ["boolean", "number"].includes(typeof b))
    return Number(a) === Number(b);
  return a === b;
}
const union = (a: Iterable<string>, b: Iterable<string>) => [...new Set([...a, ...b])].sort();
export function compare(baseline: Tables, target: Tables) {
  const totals = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  const tables = union(Object.keys(baseline), Object.keys(target)).map((table_name) => {
    const left = baseline[table_name]?.rows ?? [],
      right = target[table_name]?.rows ?? [];
    const field = keyField(left, right);
    const index = (rows: Row[]) => {
      const entries = new Map<string, Values>();
      const counts = new Map<string, number>();
      for (const { values } of rows) {
        const key = field ? field + "=" + pyString(values[field]) : canonical(values);
        // Without a unique field, identical rows still have multiplicity.
        if (!entries.has(key)) entries.set(key, values);
        else {
          const n = (counts.get(key) ?? 1) + 1;
          counts.set(key, n);
          entries.set(key + " #" + n, values);
        }
      }
      return entries;
    };
    const a = index(left),
      b = index(right);
    const diffs = [],
      summary = { added: 0, removed: 0, modified: 0 };
    for (const key of union(a.keys(), b.keys())) {
      const before = a.get(key) ?? null,
        after = b.get(key) ?? null;
      let status: keyof typeof totals = !before ? "added" : !after ? "removed" : "unchanged";
      const changes = [];
      if (before && after)
        for (const k of union(Object.keys(before), Object.keys(after))) {
          const x = Object.hasOwn(before, k) ? before[k] : null,
            y = Object.hasOwn(after, k) ? after[k] : null;
          if (!equal(x, y)) changes.push({ field: k, before: x, after: y });
          if (changes.length || Object.hasOwn(before, k) !== Object.hasOwn(after, k)) status = "modified";
        }
      totals[status]++;
      if (status !== "unchanged") {
        summary[status]++;
        diffs.push({ key, status, before, after, changes });
      }
    }
    return {
      table_name,
      key_fields: field ? [field] : [],
      baseline_count: left.length,
      target_count: right.length,
      warning: field ? null : "未发现唯一标识字段，无法判定字段级修改；差异按完整配置行识别",
      diffs,
      summary,
    };
  });
  return { summary: totals, tables };
}
