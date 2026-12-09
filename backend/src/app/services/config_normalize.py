"""Model-driven conversion from parsed vendor commands to Configuration IR."""

import ipaddress
import re
from typing import Any

from ..domain.configuration import ConfigurationIR, NormalizedEntity, ParsedCommand
from ..domain.model import AttributeDefinition, CommandMapping, NetworkElementModel
from .config_parser_adapter import parse_vendor_commands
from .relation_builder import build_relations


def _mapping_for(command: str, model: NetworkElementModel) -> CommandMapping | None:
    return next(
        (
            mapping
            for mapping in model.command_mappings
            if re.fullmatch(mapping.command_pattern, command, flags=re.IGNORECASE)
        ),
        None,
    )


def _split_transform(value: Any, transform: str) -> list[Any]:
    match = re.fullmatch(r"split\((['\"]?)(.*?)\1\)", transform or "")
    separator = match.group(2) if match else ","
    if isinstance(value, list):
        return value
    return [item.strip() for item in str(value).split(separator) if item.strip()]


def _boolean(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    normalized = str(value).strip().lower()
    if normalized in {"1", "true", "yes", "on", "enabled"}:
        return True
    if normalized in {"0", "false", "no", "off", "disabled"}:
        return False
    raise ValueError("不是有效 boolean")


def _convert_value(
    value: Any,
    attribute: AttributeDefinition,
    enum_values: dict[tuple[str, str], str],
) -> Any:
    if value is None:
        return None
    data_type = attribute.data_type
    if data_type == "enum":
        enum_key = (attribute.enum_group, str(value))
        if enum_key not in enum_values:
            raise ValueError(f"未知枚举 {attribute.enum_group}={value}")
        return enum_values[enum_key]
    if data_type == "integer":
        return int(value)
    if data_type == "float":
        return float(value)
    if data_type == "boolean":
        return _boolean(value)
    if data_type in {"reference_list", "list"}:
        return _split_transform(value, attribute.transform)
    if data_type == "ip":
        return str(ipaddress.ip_address(value))
    if data_type == "ipv6":
        address = ipaddress.ip_address(value)
        if address.version != 6:
            raise ValueError("不是 IPv6 地址")
        return str(address)
    if data_type == "network":
        return str(ipaddress.ip_network(value, strict=False))
    return str(value) if data_type in {"string", "reference"} else value


def _normalize_command(
    command: ParsedCommand,
    mapping: CommandMapping,
    model: NetworkElementModel,
    enum_values: dict[tuple[str, str], str],
) -> tuple[NormalizedEntity | None, list[str]]:
    warnings: list[str] = []
    entity_definition = next(item for item in model.entities if item.entity_id == mapping.entity_id)
    attributes: dict[str, Any] = {}
    definitions = [item for item in model.attributes if item.entity_id == mapping.entity_id]
    for definition in definitions:
        raw_value = command.params.get(definition.source_field, definition.default)
        if raw_value in (None, "") and definition.required and mapping.operation != "DELETE":
            warnings.append(f"缺少必填属性: {mapping.entity_id}.{definition.attribute_id}")
        if raw_value is None:
            continue
        try:
            attributes[definition.attribute_id] = _convert_value(raw_value, definition, enum_values)
        except (TypeError, ValueError) as exc:
            warnings.append(f"属性转换失败: {mapping.entity_id}.{definition.attribute_id}: {exc}")
            attributes[definition.attribute_id] = raw_value

    key_value = attributes.get(entity_definition.key_field)
    if key_value in (None, "") and mapping.key_mapping:
        key_value = command.params.get(mapping.key_mapping)
        if key_value not in (None, ""):
            attributes[entity_definition.key_field] = str(key_value)
    if key_value in (None, ""):
        warnings.append(f"无法确定实体键: {mapping.entity_id}.{entity_definition.key_field}")
        return None, warnings
    return (
        NormalizedEntity(
            entity_type=mapping.entity_id,
            entity_key=str(key_value),
            operation=mapping.operation,
            attributes=attributes,
            source_command=command.command,
        ),
        warnings,
    )


def normalize_commands(commands: list[ParsedCommand], model: NetworkElementModel) -> ConfigurationIR:
    result = ConfigurationIR()
    enum_values = {
        (definition.enum_group, str(definition.raw_value)): definition.normalized_value for definition in model.enums
    }
    for command in commands:
        mapping = _mapping_for(command.command, model)
        if not mapping:
            result.warnings.append(f"未知命令: {command.command}")
            continue
        entity, warnings = _normalize_command(command, mapping, model, enum_values)
        result.warnings.extend(warnings)
        if entity:
            result.entities.append(entity)
    result.relations, relation_warnings = build_relations(model, result.entities)
    result.warnings.extend(relation_warnings)
    return result


def normalize_mml(text: str, model: NetworkElementModel) -> ConfigurationIR:
    return normalize_commands(parse_vendor_commands(text), model)
