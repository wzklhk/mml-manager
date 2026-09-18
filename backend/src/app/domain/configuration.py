"""Canonical configuration intermediate representation (Configuration IR)."""

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(slots=True)
class ParsedCommand:
    command: str
    params: dict[str, Any]


@dataclass(slots=True)
class NormalizedEntity:
    entity_type: str
    entity_key: str
    operation: str
    attributes: dict[str, Any]
    source_command: str


@dataclass(slots=True)
class NormalizedRelation:
    relation_id: str
    relation_type: str
    source_entity: str
    source_key: str
    target_entity: str
    target_key: str
    cardinality: str
    relation_entity: str = ""


@dataclass(slots=True)
class ConfigurationIR:
    entities: list[NormalizedEntity] = field(default_factory=list)
    relations: list[NormalizedRelation] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
