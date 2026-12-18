import type { Value, Values, Rule, Project, AnalysisInput } from "../types.ts";
import { check, snapshot, sortedTables } from "./configuration.ts";
import { formatCommand } from "./mml.ts";
import { pyString as str } from "./compare.ts";
import { normalize, numeric } from "./normalize.ts";

type IR = ReturnType<typeof normalize>;
type Evidence = { entity?: string; attributes?: Values; relation?: string; source?: string; target?: string };
function test(actual: Value, operator: string, value: Value) {
  const eq = (v: Value) =>
    str(actual) === str(v) ||
    (["number", "boolean"].includes(typeof actual) &&
      ["number", "boolean"].includes(typeof v) &&
      Number(actual) === Number(v));
  switch (operator) {
    case "EXISTS":
      return true;
    case "NOT_NULL":
      return actual != null && actual !== "";
    case "EQ":
      return eq(value);
    case "NE":
      return !eq(value);
    case "GT":
      return numeric(actual) > numeric(value);
    case "GTE":
      return numeric(actual) >= numeric(value);
    case "LT":
      return numeric(actual) < numeric(value);
    case "LTE":
      return numeric(actual) <= numeric(value);
    case "IN":
    case "NOT_IN": {
      const choices = Array.isArray(value)
        ? value
        : typeof value === "string" && value.includes(",")
          ? value.split(",").map((x) => x.trim())
          : [value];
      return choices.some(eq) === (operator === "IN");
    }
    case "MATCH":
      return new RegExp(str(value)).test(str(actual));
    case "CONTAINS":
      return typeof actual === "string"
        ? actual.includes(String(value))
        : Array.isArray(actual) && actual.some((x) => x === value);
    default:
      return false;
  }
}
function evaluate(rule: Rule, ir: IR): { rule: Rule; matched: boolean; evidence: Evidence[]; warning?: string } {
  const { object_type, operator, entity, attribute, value } = rule;
  const edge = object_type === "RELATION";
  const candidates = edge
    ? ir.relations.filter(
        (r) =>
          r.relation_type === rule.relation &&
          (!entity || entity === r.source_entity) &&
          (value == null || value === "" || [r.target_entity, r.target_key].includes(str(value))),
      )
    : ir.entities.filter(
        (e) =>
          e.operation !== "DELETE" &&
          entity === e.entity_type &&
          (object_type === "ENTITY" || Object.hasOwn(e.attributes, attribute)),
      );
  if (operator === "NOT_EXISTS") return { rule, matched: !candidates.length, evidence: [] };
  try {
    const matches = candidates.filter(
      (item) =>
        object_type === "ENTITY" ||
        (edge && ["EXISTS", "NOT_NULL", "EQ"].includes(operator)) ||
        test("target_key" in item ? item.target_key : item.attributes[attribute], operator, value),
    );
    const matched =
      matches.length > 0 && (!["NE", "NOT_IN"].includes(operator) || matches.length === candidates.length);
    const evidence = matched
      ? matches.map((x) =>
          "target_key" in x
            ? {
                relation: x.relation_type,
                source: x.source_entity + ":" + x.source_key,
                target: x.target_entity + ":" + x.target_key,
              }
            : { entity: x.entity_type + ":" + x.entity_key, attributes: x.attributes },
        )
      : [];
    return { rule, matched, evidence };
  } catch (e) {
    return {
      rule,
      matched: false,
      evidence: [],
      warning: "规则 " + rule.rule_id + " 求值失败: " + (e instanceof Error ? e.message : String(e)),
    };
  }
}
function grouped(items: Rule[], key: keyof Rule) {
  const groups = new Map<Value, Rule[]>();
  for (const item of items) {
    const k = item[key];
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(item);
  }
  return [...groups.values()];
}
function score(items: Rule[], ir: IR) {
  const results = items.map((item) => evaluate(item, ir));
  const weight = (rows: typeof results) => rows.reduce((n, r) => n + Math.max(0, r.rule.weight), 0);
  const total = weight(results);
  const hit = results.filter((r) => r.matched);
  const required = results.filter((r) => r.rule.required);
  const matched = required.every((r) => r.matched);
  const completeness = total ? Number(((100 * weight(hit)) / total).toFixed(2)) : 100;
  const evidence = hit.flatMap((r) => r.evidence);
  const unique = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean))].sort();
  return {
    matched,
    completeness,
    status: matched ? "MATCHED" : hit.length ? "PARTIAL" : "NOT_MATCHED",
    matched_rules: hit.map((r) => r.rule.rule_id),
    missing_rules: results.filter((r) => !r.matched).map((r) => r.rule.rule_id),
    required_rule_count: required.length,
    matched_required_count: required.filter((r) => r.matched).length,
    optional_rule_count: results.length - required.length,
    matched_optional_count: hit.filter((r) => !r.rule.required).length,
    related_entities: unique(evidence.flatMap((e) => [e.entity, e.source, e.target])),
    related_relations: unique(evidence.map((e) => e.relation)),
    evidence,
    warnings: results.map((r) => r.warning).filter(Boolean),
  };
}
export function recognize(rules: Rule[], ir: IR) {
  return grouped(rules, "business_id").map((items) => {
    const { business_id, business_name } = items[0];
    const groups = grouped(items, "rule_group").map((group) => score(group, ir));
    groups.sort((a, b) => Number(b.matched) - Number(a.matched) || b.completeness - a.completeness);
    return { business_id, business_name, ...groups[0] };
  });
}
export function analyze(
  db: Project,
  { model_id, config_source = "", snapshot_id, config_type = "mml" }: AnalysisInput,
) {
  check(config_type.toLowerCase() === "mml", "第一版业务解析只支持 config_type=mml");
  check(model_id, "model_id 不能为空");
  const record =
    db.models.find((m) => m.id === model_id) ?? db.models.find((m) => m.model_id === model_id && m.status === "ACTIVE");
  check(record, "找不到激活模型");
  check(record.status === "ACTIVE", "业务解析只允许使用激活模型");
  const source = snapshot_id
    ? sortedTables(snapshot(db, snapshot_id).tables)
        .flatMap((t) => t.rows.map((row) => formatCommand(t, row)))
        .join("\n")
    : config_source;
  check(source.trim(), "配置内容不能为空");
  const ir = normalize(source, record.model);
  const businesses = recognize(record.model.business_rules, ir);
  return {
    model: { id: record.id, model_id: record.model_id, model_version: record.model_version },
    ...ir,
    businesses,
    warnings: [...ir.warnings, ...businesses.flatMap((b) => b.warnings)],
  };
}
