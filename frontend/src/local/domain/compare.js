export const keys = ["ID", "INDEX", "SEQ", "SEQUENCE", "NAME", "MOID", "DN", "OBJECTID"];
export const pyString = (v) =>
  v === null
    ? "None"
    : v === true
      ? "True"
      : v === false
        ? "False"
        : Array.isArray(v)
          ? "[" + v.map((x) => (typeof x === "string" ? "'" + x + "'" : pyString(x))).join(", ") + "]"
          : String(v);
function keyField(before, after) {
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
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(", ") + "]";
  if (!v || typeof v !== "object") return JSON.stringify(v);
  return (
    "{" +
    Object.keys(v)
      .sort()
      .map((k) => JSON.stringify(k) + ": " + canonical(v[k]))
      .join(", ") +
    "}"
  );
}
function equal(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (["boolean", "number"].includes(typeof a) && ["boolean", "number"].includes(typeof b)) return +a === +b;
  return a === b;
}
const union = (a, b) => [...new Set([...a, ...b])].sort();
export function compare(baseline, target) {
  const totals = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  const tables = union(Object.keys(baseline), Object.keys(target)).map((table_name) => {
    const left = baseline[table_name]?.rows ?? [],
      right = target[table_name]?.rows ?? [];
    const field = keyField(left, right);
    const index = (rows) =>
      new Map(rows.map(({ values }) => [field ? field + "=" + pyString(values[field]) : canonical(values), values]));
    const a = index(left),
      b = index(right);
    const diffs = [],
      summary = { added: 0, removed: 0, modified: 0 };
    for (const key of union(a.keys(), b.keys())) {
      const before = a.get(key) ?? null,
        after = b.get(key) ?? null;
      let status = !before ? "added" : !after ? "removed" : "unchanged";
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
