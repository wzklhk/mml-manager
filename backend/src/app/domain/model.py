"""Typed domain objects shared by model import, normalization and analysis."""

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(slots=True)
class ModelInfo:
    model_id: str
    model_name: str
    vendor: str
    ne_type: str
    product: str
    software_min: str = ""
    software_max: str = ""
    model_version: str = "1.0.0"
    status: str = "INACTIVE"
    description: str = ""


@dataclass(slots=True)
class EntityDefinition:
    entity_id: str
    entity_name: str
    key_field: str
    entity_type: str = "NORMAL"
    description: str = ""


@dataclass(slots=True)
class AttributeDefinition:
    entity_id: str
    attribute_id: str
    source_field: str
    data_type: str = "string"
    required: bool = False
    default: Any = None
    transform: str = ""
    enum_group: str = ""
    description: str = ""


@dataclass(slots=True)
class RelationDefinition:
    relation_id: str
    source_entity: str
    source_attribute: str
    relation_type: str
    target_entity: str
    target_attribute: str
    cardinality: str
    relation_entity: str = ""
    description: str = ""


@dataclass(slots=True)
class CommandMapping:
    command_pattern: str
    operation: str
    entity_id: str
    parser_type: str = "MML"
    key_mapping: str = ""
    description: str = ""


@dataclass(slots=True)
class EnumDefinition:
    enum_group: str
    raw_value: str
    normalized_value: str
    description: str = ""


@dataclass(slots=True)
class BusinessRule:
    business_id: str
    business_name: str
    rule_group: str
    rule_id: str
    object_type: str
    entity: str = ""
    attribute: str = ""
    relation: str = ""
    operator: str = "EXISTS"
    value: Any = None
    required: bool = True
    weight: float = 1.0
    description: str = ""


@dataclass(slots=True)
class NetworkElementModel:
    model_info: ModelInfo
    entities: list[EntityDefinition] = field(default_factory=list)
    attributes: list[AttributeDefinition] = field(default_factory=list)
    relations: list[RelationDefinition] = field(default_factory=list)
    command_mappings: list[CommandMapping] = field(default_factory=list)
    enums: list[EnumDefinition] = field(default_factory=list)
    business_rules: list[BusinessRule] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "NetworkElementModel":
        """Build a model from the canonical JSON representation."""
        return cls(
            model_info=ModelInfo(**data.get("model_info", {})),
            entities=[EntityDefinition(**item) for item in data.get("entities", [])],
            attributes=[AttributeDefinition(**item) for item in data.get("attributes", [])],
            relations=[RelationDefinition(**item) for item in data.get("relations", [])],
            command_mappings=[CommandMapping(**item) for item in data.get("command_mappings", [])],
            enums=[EnumDefinition(**item) for item in data.get("enums", [])],
            business_rules=[BusinessRule(**item) for item in data.get("business_rules", [])],
        )
