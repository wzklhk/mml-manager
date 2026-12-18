import type { Sources, Issue, Model, Info } from "../types.ts";
import contract from "../model.json" with { type: "json" };
import { scalar } from "./mml.ts";
import { dict } from "./configuration.ts";
import { pyString } from "./compare.ts";
export const sheets: Record<string, { key: keyof Model; columns: string[]; defaults: Record<string, unknown> }> =
  contract.sheets as typeof sheets;
export const template: Model = contract.template,
  comments: Record<string, Record<string, string>> = contract.comments,
  v = contract.vocabulary;
export const splitPattern = /^split\((['"]?)(.*?)\1\)$/;
export const issue = (sheet: string, column: string, message: string, row: number | null = null): Issue => ({
  sheet,
  row,
  column,
  message,
});
export function rejectIssues(errors: Issue[]) {
  if (errors.length) throw Object.assign(Error("模型校验失败"), { errors });
}
function convert(sheet: string, row: unknown, number?: number) {
  const spec = sheets[sheet];
  const output = { ...spec.defaults };
  const fail = (key: string, msg: string) => rejectIssues([issue(sheet, key, msg, number)]);
  if (!dict(row)) throw Object.assign(Error("模型校验失败"), { errors: [issue(sheet, "", "必须是对象", number)] });
  if (!number && Object.keys(row).some((k) => !spec.columns.includes(k))) fail("", "未知模型字段");
  for (const key of spec.columns) {
    if (!Object.hasOwn(row, key)) {
      if (!Object.hasOwn(output, key)) fail(key, "缺少必填字段: " + key);
      continue;
    }
    let value = row[key];
    if (key === "required") {
      const text = String(value ?? "")
        .trim()
        .toLowerCase();
      if (!["", "true", "1", "y", "yes", "false", "0", "n", "no"].includes(text)) fail(key, "必须是 boolean 值");
      value = ["true", "1", "y", "yes"].includes(text);
    } else if (key === "weight") {
      value = value == null || value === "" ? 1 : Number(value);
      if (!Number.isFinite(value)) fail(key, "必须是数字");
    } else if (!["value", "default"].includes(key)) {
      if (typeof value === "object" && value !== null) fail(key, "必须是字符串");
      value = number ? pyString(value ?? "").trim() : String(value ?? "");
    }
    if (["default", "value"].includes(key) && !scalar(value) && !(Array.isArray(value) && value.every(scalar)))
      fail(key, "无效属性值");
    output[key] = value;
  }
  return output;
}
export function canonicalModel(raw: unknown, sources: Sources = {}) {
  if (!dict(raw)) throw Error("非法模型");
  const data: Record<string, unknown> = {};
  for (const [sheet, { key }] of Object.entries(sheets)) {
    if (key === "model_info") data[key] = convert(sheet, raw?.[key], sources[sheet]?.[0]?.number);
    else {
      const rows = raw[key] ?? [];
      if (!Array.isArray(rows))
        throw Object.assign(Error("模型校验失败"), { errors: [issue(sheet, "", "必须是数组")] });
      data[key] = rows.map((row, i) => convert(sheet, row, sources[sheet]?.[i]?.number));
    }
  }
  const model = data as Model;
  const errors = validateModel(model);
  for (const e of errors) {
    const candidates = sources[e.sheet] ?? [];
    const match =
      candidates.findLast(({ values }) => Object.keys(values).length === 1 && Object.hasOwn(values, e.column)) ??
      candidates.findLast(({ values }) =>
        Object.values(values).some((x) => x != null && x !== "" && e.message.includes(String(x))),
      );
    e.row = match?.number ?? (candidates.length === 1 ? candidates[0].number : null);
  }
  rejectIssues(errors);
  return model;
}
export function validateModel(m: Model) {
  const errors: Issue[] = [];
  const add = (...args: Parameters<typeof issue>) => errors.push(issue(...args));
  function duplicates(values: string[], sheet: string, key: string, msg: string) {
    const seen = new Set(),
      dupes = new Set();
    for (const val of values) {
      if (seen.has(val)) dupes.add(val);
      seen.add(val);
    }
    for (const val of [...dupes].sort()) add(sheet, key, msg + val);
  }
  const info = m.model_info;
  for (const key of ["model_id", "model_name", "vendor", "ne_type", "product", "model_version"])
    if (!info[key as keyof Info]?.trim()) add("Model_Info", key, "必填字段不能为空");
  if (!v.MODEL_STATUSES.includes(info.status)) add("Model_Info", "status", "状态必须是 ['ACTIVE', 'INACTIVE']");
  const entities = new Map(m.entities.map((e) => [e.entity_id, e]));
  const attributes = new Set(m.attributes.map((a) => JSON.stringify([a.entity_id, a.attribute_id])));
  const has = (e: string, k: string) => attributes.has(JSON.stringify([e, k]));
  if (!entities.size) add("Entity", "entity_id", "至少需要定义一个实体");
  duplicates(
    m.entities.map((e) => e.entity_id),
    "Entity",
    "entity_id",
    "重复 entity_id: ",
  );
  for (const e of m.entities) {
    if (!v.ENTITY_TYPES.includes(e.entity_type)) add("Entity", "entity_type", e.entity_id + " 的类型无效");
    if (!has(e.entity_id, e.key_field))
      add("Entity", "key_field", e.entity_id + "." + e.key_field + " 未在 Attribute 定义");
  }
  duplicates(
    m.attributes.map((a) => a.entity_id + "." + a.attribute_id),
    "Attribute",
    "attribute_id",
    "重复属性: ",
  );
  const groups = new Set(m.enums.map((e) => e.enum_group));
  for (const a of m.attributes) {
    if (!entities.has(a.entity_id)) add("Attribute", "entity_id", "未定义实体: " + a.entity_id);
    if (!v.DATA_TYPES.includes(a.data_type))
      add("Attribute", "data_type", a.entity_id + "." + a.attribute_id + " 的类型无效");
    if (a.data_type === "enum" && !groups.has(a.enum_group))
      add("Attribute", "enum_group", "未定义枚举组: " + a.enum_group);
    if (a.data_type === "reference_list" && a.transform && !splitPattern.test(a.transform))
      add("Attribute", "transform", "不支持的转换: " + a.transform);
  }
  duplicates(
    m.relations.map((r) => r.relation_id),
    "Relation",
    "relation_id",
    "重复 relation_id: ",
  );
  for (const r of m.relations) {
    for (const key of ["source_entity", "target_entity"])
      if (!entities.has(r[key as keyof typeof r])) add("Relation", key, "未定义实体: " + r[key as keyof typeof r]);
    for (const side of ["source", "target"]) {
      const entity = r[(side + "_entity") as keyof typeof r],
        key = side + "_attribute";
      if (!has(entity, r[key as keyof typeof r]))
        add("Relation", key, "未定义属性: " + entity + "." + r[key as keyof typeof r]);
    }
    if (!v.RELATION_TYPES.includes(r.relation_type))
      add("Relation", "relation_type", "非标准关系类型: " + r.relation_type);
    if (!v.CARDINALITIES.includes(r.cardinality)) add("Relation", "cardinality", "无效 cardinality: " + r.cardinality);
    if (r.relation_entity && entities.get(r.relation_entity)?.entity_type !== "RELATION")
      add("Relation", "relation_entity", "关联实体无效: " + r.relation_entity);
  }
  for (const c of m.command_mappings) {
    if (!entities.has(c.entity_id)) add("Command_Mapping", "entity_id", "未定义实体: " + c.entity_id);
    if (!v.OPERATIONS.includes(c.operation)) add("Command_Mapping", "operation", "无效操作: " + c.operation);
    try {
      new RegExp(c.command_pattern);
    } catch {
      add("Command_Mapping", "command_pattern", "无效正则表达式");
    }
  }
  if (!m.command_mappings.length) add("Command_Mapping", "command_pattern", "至少需要定义一个命令映射");
  duplicates(
    m.enums.map((e) => e.enum_group + "." + e.raw_value),
    "Enum",
    "raw_value",
    "重复枚举值: ",
  );
  duplicates(
    m.business_rules.map((r) => r.business_id + "." + r.rule_id),
    "Business_Rule",
    "rule_id",
    "重复规则: ",
  );
  const relations = new Set(m.relations.map((r) => r.relation_type));
  for (const r of m.business_rules) {
    if (!v.OBJECT_TYPES.includes(r.object_type)) add("Business_Rule", "object_type", "无效对象类型: " + r.object_type);
    if (!v.OPERATORS.includes(r.operator)) add("Business_Rule", "operator", "无效操作符: " + r.operator);
    if (r.entity && !entities.has(r.entity)) add("Business_Rule", "entity", "未定义实体: " + r.entity);
    if (r.object_type === "ATTRIBUTE" && !has(r.entity, r.attribute))
      add("Business_Rule", "attribute", "未定义属性: " + r.entity + "." + r.attribute);
    if (r.object_type === "RELATION" && !relations.has(r.relation))
      add("Business_Rule", "relation", "未定义关系类型: " + r.relation);
  }
  return errors;
}
