import type { Model, Attribute, Entity, Values, Value } from "../types.ts";
import ipaddr from "ipaddr.js";
import { pyString as str } from "./compare.ts";
import { commands } from "./mml.ts";
import { splitPattern } from "./model.ts";

const absent = (x: unknown) => x == null || x === "";
function address(value: Value, type: string) {
  const [ip, prefix, ...tail] = String(value).split("/");
  const network = type === "network";
  const invalid = "'" + value + "' does not appear to be an IPv4 or IPv6 " + (network ? "network" : "address");
  try {
    if (tail.length || (!network && prefix !== undefined)) throw Error();
    if (!ip.includes(":") && !ipaddr.IPv4.isValidFourPartDecimal(ip)) throw Error();
    let parsed = ipaddr.parse(ip);
    const v6 = parsed.kind() === "ipv6";
    if (type === "ipv6" && !v6) throw Error("不是 IPv6 地址");
    if (!network) return parsed.toString();
    const cidr = ip + "/" + (prefix ?? (v6 ? 128 : 32));
    const bits = ipaddr.parseCIDR(cidr)[1];
    parsed = (v6 ? ipaddr.IPv6 : ipaddr.IPv4).networkAddressFromCIDR(cidr);
    return parsed.toString() + "/" + bits;
  } catch (e) {
    throw Error(e instanceof Error && e.message === "不是 IPv6 地址" ? e.message : invalid);
  }
}
export function numeric(raw: unknown) {
  if (raw == null || !String(raw).trim() || Array.isArray(raw) || !Number.isFinite(+raw))
    throw Error("could not convert string to float: '" + raw + "'");
  return +raw;
}
function convert(raw: Value, attr: Attribute, enums: Map<string, string>) {
  const value = str(raw);
  switch (attr.data_type) {
    case "enum": {
      const key = JSON.stringify([attr.enum_group, value]);
      if (!enums.has(key)) throw Error("未知枚举 " + attr.enum_group + "=" + value);
      return enums.get(key)!;
    }
    case "boolean":
      if (["1", "true", "yes", "on", "enabled"].includes(value.trim().toLowerCase())) return true;
      if (["0", "false", "no", "off", "disabled"].includes(value.trim().toLowerCase())) return false;
      throw Error("不是有效 boolean");
    case "integer":
      if (typeof raw === "string" && !/^[+-]?\d+$/.test(value.trim()))
        throw Error("invalid literal for int() with base 10: '" + value + "'");
      return Math.trunc(numeric(raw));
    case "float":
      return numeric(raw);
    case "reference_list":
    case "list": {
      const sep = attr.transform.match(splitPattern)?.[2] ?? ",";
      if (Array.isArray(raw)) return raw;
      if (!sep) throw Error("empty separator");
      return value
        .split(sep)
        .map((x) => x.trim())
        .filter(Boolean);
    }
    case "ip":
    case "ipv6":
    case "network":
      return address(raw, attr.data_type);
    default:
      return value;
  }
}
function relationsFor(model: Model, entities: Entity[], warnings: string[]) {
  const active = entities.filter((e) => e.operation !== "DELETE");
  const result = [];
  for (const {
    relation_id,
    relation_type,
    source_entity,
    source_attribute,
    target_entity,
    target_attribute,
    cardinality,
    relation_entity,
  } of model.relations) {
    const targets = new Map<string, string>();
    for (const e of active) {
      const value = e.attributes[target_attribute];
      if (e.entity_type === target_entity && !absent(value)) targets.set(str(value), e.entity_key);
    }
    for (const e of active) {
      const value = e.attributes[source_attribute];
      if (e.entity_type !== source_entity || absent(value)) continue;
      for (const ref of Array.isArray(value) ? value : [value]) {
        const target_key = targets.get(str(ref));
        if (target_key === undefined)
          warnings.push(
            "引用目标不存在: " +
              source_entity +
              ":" +
              e.entity_key +
              "." +
              source_attribute +
              " -> " +
              target_entity +
              ":" +
              str(ref),
          );
        else
          result.push({
            relation_id,
            relation_type,
            source_entity,
            source_key: e.entity_key,
            target_entity,
            target_key,
            cardinality,
            relation_entity,
          });
      }
    }
  }
  return result;
}
export function normalize(text: string, model: Model) {
  const warnings: string[] = [],
    entities: Entity[] = [];
  const mappings = model.command_mappings.map((m) => ({
    ...m,
    regex: new RegExp("^(?:" + m.command_pattern + ")$", "i"),
  }));
  const enums = new Map(model.enums.map((e) => [JSON.stringify([e.enum_group, str(e.raw_value)]), e.normalized_value]));
  const definitions = new Map(
    model.entities.map((e) => [
      e.entity_id,
      { ...e, attrs: model.attributes.filter((a) => a.entity_id === e.entity_id) },
    ]),
  );
  for (const { cmd_type, table, values } of commands(text, true, false, warnings)) {
    const source_command = (cmd_type + " " + table).trim();
    const mapping = mappings.find((m) => m.regex.test(source_command));
    if (!mapping) {
      warnings.push("未知命令: " + source_command);
      continue;
    }
    const { entity_id: entity_type, operation, key_mapping } = mapping;
    const { attrs, key_field } = definitions.get(entity_type)!;
    const attributes: Values = Object.create(null);
    for (const a of attrs) {
      const raw = Object.hasOwn(values, a.source_field) ? values[a.source_field] : a.default;
      const name = entity_type + "." + a.attribute_id;
      if (absent(raw) && a.required && operation !== "DELETE") warnings.push("缺少必填属性: " + name);
      if (raw == null) continue;
      try {
        attributes[a.attribute_id] = convert(raw, a, enums);
      } catch (error) {
        warnings.push("属性转换失败: " + name + ": " + (error instanceof Error ? error.message : String(error)));
        attributes[a.attribute_id] = raw;
      }
    }
    let key = attributes[key_field];
    if (absent(key) && key_mapping && Object.hasOwn(values, key_mapping)) {
      key = values[key_mapping];
      if (!absent(key)) attributes[key_field] = str(key);
    }
    if (absent(key)) {
      warnings.push("无法确定实体键: " + entity_type + "." + key_field);
      continue;
    }
    entities.push({ entity_type, entity_key: str(key), operation, attributes, source_command });
  }
  return { entities, relations: relationsFor(model, entities, warnings), warnings };
}
