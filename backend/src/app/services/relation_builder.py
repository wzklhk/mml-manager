"""Build graph edges from normalized reference attributes."""

from typing import Any

from ..domain.configuration import NormalizedEntity, NormalizedRelation
from ..domain.model import NetworkElementModel


def _values(value: Any) -> list[Any]:
    if value is None or value == "":
        return []
    return value if isinstance(value, list) else [value]


def build_relations(
    model: NetworkElementModel, entities: list[NormalizedEntity]
) -> tuple[list[NormalizedRelation], list[str]]:
    relations: list[NormalizedRelation] = []
    warnings: list[str] = []
    active_entities = [entity for entity in entities if entity.operation != "DELETE"]
    target_indexes: dict[tuple[str, str], dict[str, NormalizedEntity]] = {}
    for definition in model.relations:
        index_key = (definition.target_entity, definition.target_attribute)
        if index_key not in target_indexes:
            target_indexes[index_key] = {
                str(entity.attributes.get(definition.target_attribute)): entity
                for entity in active_entities
                if entity.entity_type == definition.target_entity
                and entity.attributes.get(definition.target_attribute) not in (None, "")
            }
        targets = target_indexes[index_key]
        for source in active_entities:
            if source.entity_type != definition.source_entity:
                continue
            for target_value in _values(source.attributes.get(definition.source_attribute)):
                target = targets.get(str(target_value))
                if not target:
                    warnings.append(
                        f"引用目标不存在: {source.entity_type}:{source.entity_key}."
                        f"{definition.source_attribute} -> {definition.target_entity}:{target_value}"
                    )
                    continue
                relations.append(
                    NormalizedRelation(
                        relation_id=definition.relation_id,
                        relation_type=definition.relation_type,
                        source_entity=source.entity_type,
                        source_key=source.entity_key,
                        target_entity=target.entity_type,
                        target_key=target.entity_key,
                        cardinality=definition.cardinality,
                        relation_entity=definition.relation_entity,
                    )
                )
    return relations, warnings
