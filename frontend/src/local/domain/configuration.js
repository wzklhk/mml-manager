import { list, scalar } from "./mml.js";
import { compare, keys, pyString } from "./compare.js";

export const types = ["integer", "decimal", "array", "string", "boolean"];
export function check(ok, message = "工作区数据无效") {
  if (!ok) throw Error(message);
}
export const dict = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const validKey = (k) =>
  typeof k === "string" && k.trim() && !["__proto__", "constructor", "prototype"].includes(k);
export const uuid = () => crypto.randomUUID().replaceAll("-", "");
export const ascii = (v) => String(v).replace(/[A-Z]/g, (x) => x.toLowerCase());
const cmp = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
export const sortedTables = (tables) =>
  Object.values(tables).sort((a, b) => cmp(ascii(a.table_name), ascii(b.table_name)));
function mergeType(type, v, decimal) {
  if (v == null || v === "") return type;
  if (type === "array" || Array.isArray(v)) return "array";
  const next = typeof v === "number" ? (Number.isInteger(v) && !decimal ? "integer" : "decimal") : typeof v;
  if (!type || type === next) return next;
  return [type, next].every((x) => ["integer", "decimal"].includes(x)) ? "decimal" : "string";
}
function metadata({ tables, ...rest }) {
  return {
    ...rest,
    table_count: Object.keys(tables).length,
    command_count: Object.values(tables).reduce((n, t) => n + t.rows.length, 0),
  };
}
export function nameOf(name) {
  check(typeof name === "string" && name.trim(), "配置名称不能为空");
  name = name.trim();
  check(name.length <= 128 && !/[\r\n]/.test(name), "配置名称不能超过 128 个字符或包含换行");
  return name;
}
export function insertSnapshot(db, name, commands, network_element) {
  name = nameOf(name);
  const tables = Object.create(null);
  for (const { table, values, cmd_type, decimals } of commands ?? []) {
    check(validKey(table) && Object.keys(values).length && Object.keys(values).every(validKey), "无效的表名或配置字段");
    const t = (tables[table] ??= { table_name: table, rows: [], column_types: Object.create(null) });
    t.rows.push({ id: db.nextId++, values, cmd_type });
    for (const [k, v] of Object.entries(values)) t.column_types[k] = mergeType(t.column_types[k], v, decimals?.has(k));
  }
  for (const t of Object.values(tables)) {
    t.columns = Object.keys(t.column_types).sort();
    for (const k of t.columns) t.column_types[k] ??= "string";
  }
  check(!commands || Object.keys(tables).length, "未找到有效的MML命令");
  const item = {
    id: uuid(),
    name,
    network_element: network_element?.trim() || name.replace(/\.[^.]+$/, "") || name,
    loaded_at: new Date().toISOString(),
    tables,
  };
  db.active_id = item.id;
  db.snapshots.unshift(item);
  const snapshot = metadata(item);
  return {
    snapshot,
    tables: Object.keys(tables),
    total_count: snapshot.command_count,
    message: commands ? "成功导入 " + snapshot.command_count + " 条配置" : "配置创建成功",
  };
}
export function snapshot(db, id = db.active_id) {
  const item = db.snapshots.find((s) => s.id === id);
  check(item, id ? "配置不存在" : "尚未导入配置");
  return item;
}
function table(db, name) {
  const tables = snapshot(db).tables;
  check(Object.hasOwn(tables, name), "表 " + name + " 不存在");
  return tables[name];
}
function normalize(data, columnTypes) {
  check(
    dict(data) && Object.keys(data).every(validKey) && Object.values(data).every((v) => scalar(v) || list(v)),
    "配置数据格式无效",
  );
  const result = { ...data };
  for (const [k, type] of Object.entries(columnTypes)) {
    const v = Object.hasOwn(data, k) ? data[k] : null;
    if (type === "array") result[k] = v;
    else if (v == null || v === "") result[k] = type === "string" ? "" : null;
    else if (type === "string") result[k] = pyString(v);
    else {
      const error = "字段 " + k + " 的值不是有效的 " + type;
      if (type === "boolean") {
        const raw = String(v).trim().toLowerCase();
        check(["true", "false", "1", "0", "yes", "no"].includes(raw), error);
        result[k] = ["true", "1", "yes"].includes(raw);
      } else {
        check(
          !Array.isArray(v) &&
            String(v).trim() &&
            Number.isFinite(+v) &&
            (type !== "integer" || (typeof v !== "boolean" && Number.isInteger(+v))),
          error,
        );
        result[k] = +v;
      }
    }
  }
  return result;
}
function defineTable(
  db,
  { original_table_name: old, table_name: name, columns, column_types = {}, column_mapping },
  update,
) {
  const tables = snapshot(db).tables;
  name = name?.trim();
  check(validKey(name) && name.length <= 128 && !/[:;\r\n]/.test(name), "表名无效");
  check(Array.isArray(columns) && columns.length, "至少需要一个字段");
  columns = [...new Set(columns.map((k) => k.trim()))].sort();
  check(
    columns.every((k) => validKey(k) && k.length <= 128 && !/[=,;\r\n]/.test(k)),
    "字段名无效",
  );
  check(
    dict(column_types) && Object.entries(column_types).every(([k, v]) => columns.includes(k) && types.includes(v)),
    "字段类型无效",
  );
  check(!Object.hasOwn(tables, name) || (update && name === old), "表 " + name + " 已存在");
  const normalized = Object.fromEntries(
    columns.map((k) => [k, Object.hasOwn(column_types, k) ? column_types[k] : "string"]),
  );
  let rows = [],
    tableId;
  if (update) {
    const source = table(db, old);
    const mapping = column_mapping ?? Object.fromEntries(columns.map((k) => [k, k]));
    check(
      dict(mapping) && Object.entries(mapping).every(([k, v]) => columns.includes(k) && source.columns.includes(v)),
      "字段映射包含无效字段",
    );
    rows = source.rows.map((r) => {
      const values = Object.fromEntries(
        columns.map((k) => [k, Object.hasOwn(mapping, k) ? (r.values[mapping[k]] ?? null) : null]),
      );
      try {
        return { ...r, values: normalize(values, normalized) };
      } catch (e) {
        throw Error("无法修改表属性：第 " + r.id + " 行" + e.message);
      }
    });
    tableId = source.table_id;
    delete tables[old];
  }
  const info = { table_name: name, columns, column_types: normalized };
  tables[name] = { ...info, rows, table_id: tableId || uuid() };
  return { message: update ? "表属性修改成功" : "表创建成功", table: { ...info, count: rows.length } };
}
function config(db, t, row, fill = false) {
  check(row, "配置不存在");
  const loaded = snapshot(db).loaded_at;
  return {
    id: row.id,
    cmd_type: row.cmd_type,
    table_name: t.table_name,
    created_at: loaded,
    updated_at: loaded,
    config_data: fill
      ? Object.fromEntries(t.columns.map((k) => [k, Object.hasOwn(row.values, k) ? row.values[k] : null]))
      : row.values,
  };
}
function sqlValue(v) {
  if (v == null) return null;
  if (typeof v === "boolean") return +v;
  return Array.isArray(v) ? JSON.stringify(v) : v;
}
function sqlCompare(a, b) {
  const rank = (x) => (x === null ? 0 : typeof x === "number" ? 1 : 2);
  return rank(a) - rank(b) || cmp(a, b);
}
function query(db, { table_name, page = 1, page_size = 20, sort_by, sort_order = "asc", filters = {} }) {
  if (!table_name)
    return {
      configs: [],
      total: 0,
      page: 1,
      page_size,
      total_pages: 1,
      tables_summary: Object.fromEntries(
        configuration.listTables(db).tables.map((t) => [t.table_name, { columns: t.columns, count: t.count }]),
      ),
    };
  const t = table(db, table_name);
  check(dict(filters), "筛选条件格式无效");
  const terms = Object.entries(filters)
    .filter(([k, v]) => t.columns.includes(k) && v != null && v !== "")
    .map(([k, v]) => [k, ascii(pyString(v))]);
  const rows = t.rows.filter((r) => terms.every(([k, v]) => ascii(sqlValue(r.values[k]) ?? "").includes(v)));
  const field = sort_by || keys.find((k) => t.columns.includes(k));
  if (field) {
    const order = sort_order === "desc" ? -1 : 1;
    rows.sort((a, b) => order * (sqlCompare(sqlValue(a.values[field]), sqlValue(b.values[field])) || a.id - b.id));
  }
  page = Math.max(1, +page);
  page_size = Math.min(500, Math.max(1, +page_size));
  return {
    configs: rows.slice((page - 1) * page_size, page * page_size).map((r) => config(db, t, r, true)),
    total: rows.length,
    page,
    page_size,
    total_pages: Math.max(1, Math.ceil(rows.length / page_size)),
  };
}
function writeRow(db, { id, table_name, config_data }, update) {
  const t = table(db, table_name);
  const values = normalize(config_data, t.column_types);
  if (update) {
    const row = t.rows.find((r) => r.id === id);
    check(row, "配置不存在");
    row.values = values;
  } else {
    check(Object.keys(config_data).length, "需要 table_name 和 config_data");
    id = db.nextId++;
    t.rows.push({ id, cmd_type: "SET", values });
  }
  for (const [key, v] of Object.entries(values)) {
    if (!Object.hasOwn(t.column_types, key)) t.column_types[key] = mergeType(undefined, v, false) ?? "string";
  }
  t.columns = [...new Set([...t.columns, ...Object.keys(values)])];
  return update ? { message: "配置更新成功" } : { message: "新增成功", id };
}
function remove(db, { table_name, ids }) {
  const t = table(db, table_name);
  check(Array.isArray(ids) && ids.length, "需要 table_name 和 ids");
  const wanted = new Set(ids);
  const rows = t.rows.filter((r) => !wanted.has(r.id));
  check(t.rows.length - rows.length === wanted.size, "配置不存在");
  t.rows = rows;
  return { message: "成功删除 " + wanted.size + " 条配置", deleted: wanted.size };
}
export const configuration = {
  listSnapshots: (db) => ({ snapshots: db.snapshots.map(metadata), active_id: db.active_id }),
  createSnapshot: insertSnapshot,
  activateSnapshot(db, id) {
    const item = snapshot(db, id);
    db.active_id = id;
    return { snapshot: metadata(item) };
  },
  renameSnapshot(db, { id, name }) {
    const item = snapshot(db, id);
    item.name = nameOf(name);
    return { snapshot: metadata(item), message: "配置名称修改成功" };
  },
  deleteSnapshot(db, id) {
    const item = snapshot(db, id);
    db.snapshots.splice(db.snapshots.indexOf(item), 1);
    if (id === db.active_id) db.active_id = db.snapshots[0]?.id ?? null;
    return {
      deleted: { ...metadata(item), active_id: db.active_id },
      active_id: db.active_id,
      message: "配置删除成功",
    };
  },
  listTables: (db) => ({
    tables: db.active_id
      ? sortedTables(snapshot(db).tables).map(({ rows, ...t }) => ({
          ...t,
          count: rows.length,
          created_at: snapshot(db).loaded_at,
        }))
      : [],
  }),
  createTable: (db, data) => defineTable(db, data, false),
  updateTable: (db, data) => defineTable(db, data, true),
  deleteTable(db, name) {
    table(db, name);
    delete snapshot(db).tables[name];
    return { table_name: name, message: "表删除成功" };
  },
  queryConfigs: query,
  getConfig(db, { id, table_name }) {
    const t = table(db, table_name);
    return config(
      db,
      t,
      t.rows.find((r) => r.id === id),
    );
  },
  addConfig: (db, data) => writeRow(db, data, false),
  updateConfig: (db, data) => writeRow(db, data, true),
  batchDelete: remove,
  deleteConfig(db, { id, table_name }) {
    remove(db, { table_name, ids: [id] });
    return { message: "配置删除成功" };
  },
  compare(db, { baseline_id, target_id }) {
    check(baseline_id && target_id, "请选择两个配置");
    check(baseline_id !== target_id, "请选择两个不同的配置");
    return compare(snapshot(db, baseline_id).tables, snapshot(db, target_id).tables);
  },
};
