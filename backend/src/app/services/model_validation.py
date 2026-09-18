"""Cross-reference and vocabulary validation for imported models."""

import re
from dataclasses import asdict, dataclass
from typing import Any

from ..domain.model import NetworkElementModel

DATA_TYPES = {
    "string",
    "integer",
    "float",
    "boolean",
    "enum",
    "ip",
    "ipv6",
    "network",
    "reference",
    "reference_list",
    "list",
}
ENTITY_TYPES = {"NORMAL", "RELATION"}
CARDINALITIES = {"1:1", "1:N", "N:1", "N:M"}
OPERATIONS = {"CREATE", "UPDATE", "DELETE"}
MODEL_STATUSES = {"ACTIVE", "INACTIVE"}
RELATION_TYPES = {
    "USES",
    "BELONGS_TO",
    "CONTROLLED_BY",
    "CHARGED_BY",
    "REFERENCES",
    "CONNECTS_TO",
    "MEMBER_OF",
    "ENABLES",
    "DEPENDS_ON",
}
OBJECT_TYPES = {"ENTITY", "ATTRIBUTE", "RELATION"}
OPERATORS = {
    "EQ",
    "NE",
    "GT",
    "LT",
    "GTE",
    "LTE",
    "IN",
    "NOT_IN",
    "EXISTS",
    "NOT_EXISTS",
    "NOT_NULL",
    "CONTAINS",
    "MATCH",
}


@dataclass(slots=True)
class ValidationIssue:
    sheet: str
    row: int | None
    column: str
    message: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _issue(sheet: str, column: str, message: str, row: int | None = None) -> ValidationIssue:
    return ValidationIssue(sheet, row, column, message)


def _duplicates(values: list[str]) -> set[str]:
    seen: set[str] = set()
    return {value for value in values if value in seen or seen.add(value)}


def validate_model(model: NetworkElementModel) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    info = model.model_info
    for field_name in ("model_id", "model_name", "vendor", "ne_type", "product", "model_version"):
        if not str(getattr(info, field_name, "")).strip():
            issues.append(_issue("Model_Info", field_name, "必填字段不能为空"))
    if info.status not in MODEL_STATUSES:
        issues.append(_issue("Model_Info", "status", f"状态必须是 {sorted(MODEL_STATUSES)}"))

    entity_ids = [item.entity_id for item in model.entities]
    if not entity_ids:
        issues.append(_issue("Entity", "entity_id", "至少需要定义一个实体"))
    for duplicate in sorted(_duplicates(entity_ids)):
        issues.append(_issue("Entity", "entity_id", f"重复 entity_id: {duplicate}"))
    entities = {item.entity_id: item for item in model.entities}
    attributes = {(item.entity_id, item.attribute_id): item for item in model.attributes}
    for entity in model.entities:
        if entity.entity_type not in ENTITY_TYPES:
            issues.append(_issue("Entity", "entity_type", f"{entity.entity_id} 的类型无效"))
        if (entity.entity_id, entity.key_field) not in attributes:
            issues.append(_issue("Entity", "key_field", f"{entity.entity_id}.{entity.key_field} 未在 Attribute 定义"))

    attribute_keys = [f"{item.entity_id}.{item.attribute_id}" for item in model.attributes]
    for duplicate in sorted(_duplicates(attribute_keys)):
        issues.append(_issue("Attribute", "attribute_id", f"重复属性: {duplicate}"))
    enum_groups = {item.enum_group for item in model.enums}
    for attribute in model.attributes:
        if attribute.entity_id not in entities:
            issues.append(_issue("Attribute", "entity_id", f"未定义实体: {attribute.entity_id}"))
        if attribute.data_type not in DATA_TYPES:
            issues.append(
                _issue("Attribute", "data_type", f"{attribute.entity_id}.{attribute.attribute_id} 的类型无效")
            )
        if attribute.data_type == "enum" and attribute.enum_group not in enum_groups:
            issues.append(_issue("Attribute", "enum_group", f"未定义枚举组: {attribute.enum_group}"))
        if (
            attribute.data_type == "reference_list"
            and attribute.transform
            and not re.fullmatch(r"split\((['\"]?)(.*?)\1\)", attribute.transform)
        ):
            issues.append(_issue("Attribute", "transform", f"不支持的转换: {attribute.transform}"))

    relation_ids = [item.relation_id for item in model.relations]
    for duplicate in sorted(_duplicates(relation_ids)):
        issues.append(_issue("Relation", "relation_id", f"重复 relation_id: {duplicate}"))
    for relation in model.relations:
        if relation.source_entity not in entities:
            issues.append(_issue("Relation", "source_entity", f"未定义实体: {relation.source_entity}"))
        if relation.target_entity not in entities:
            issues.append(_issue("Relation", "target_entity", f"未定义实体: {relation.target_entity}"))
        if (relation.source_entity, relation.source_attribute) not in attributes:
            issues.append(
                _issue(
                    "Relation", "source_attribute", f"未定义属性: {relation.source_entity}.{relation.source_attribute}"
                )
            )
        if (relation.target_entity, relation.target_attribute) not in attributes:
            issues.append(
                _issue(
                    "Relation", "target_attribute", f"未定义属性: {relation.target_entity}.{relation.target_attribute}"
                )
            )
        if relation.relation_type not in RELATION_TYPES:
            issues.append(_issue("Relation", "relation_type", f"非标准关系类型: {relation.relation_type}"))
        if relation.cardinality not in CARDINALITIES:
            issues.append(_issue("Relation", "cardinality", f"无效 cardinality: {relation.cardinality}"))
        if relation.relation_entity and (
            relation.relation_entity not in entities or entities[relation.relation_entity].entity_type != "RELATION"
        ):
            issues.append(_issue("Relation", "relation_entity", f"关联实体无效: {relation.relation_entity}"))

    for mapping in model.command_mappings:
        if mapping.entity_id not in entities:
            issues.append(_issue("Command_Mapping", "entity_id", f"未定义实体: {mapping.entity_id}"))
        if mapping.operation not in OPERATIONS:
            issues.append(_issue("Command_Mapping", "operation", f"无效操作: {mapping.operation}"))
        try:
            re.compile(mapping.command_pattern)
        except re.error as exc:
            issues.append(_issue("Command_Mapping", "command_pattern", f"无效正则表达式: {exc}"))
    if not model.command_mappings:
        issues.append(_issue("Command_Mapping", "command_pattern", "至少需要定义一个命令映射"))

    enum_keys = [f"{item.enum_group}.{item.raw_value}" for item in model.enums]
    for duplicate in sorted(_duplicates(enum_keys)):
        issues.append(_issue("Enum", "raw_value", f"重复枚举值: {duplicate}"))

    rule_ids = [f"{item.business_id}.{item.rule_id}" for item in model.business_rules]
    for duplicate in sorted(_duplicates(rule_ids)):
        issues.append(_issue("Business_Rule", "rule_id", f"重复规则: {duplicate}"))
    relation_types = {item.relation_type for item in model.relations}
    for rule in model.business_rules:
        if rule.object_type not in OBJECT_TYPES:
            issues.append(_issue("Business_Rule", "object_type", f"无效对象类型: {rule.object_type}"))
        if rule.operator not in OPERATORS:
            issues.append(_issue("Business_Rule", "operator", f"无效操作符: {rule.operator}"))
        if rule.entity and rule.entity not in entities:
            issues.append(_issue("Business_Rule", "entity", f"未定义实体: {rule.entity}"))
        if rule.object_type == "ATTRIBUTE" and (rule.entity, rule.attribute) not in attributes:
            issues.append(_issue("Business_Rule", "attribute", f"未定义属性: {rule.entity}.{rule.attribute}"))
        if rule.object_type == "RELATION" and rule.relation not in relation_types:
            issues.append(_issue("Business_Rule", "relation", f"未定义关系类型: {rule.relation}"))
    return issues
