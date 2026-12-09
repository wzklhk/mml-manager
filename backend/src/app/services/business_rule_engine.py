"""Generic business-rule evaluation over Configuration IR."""

import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from ..domain.business import BusinessAnalysisResult
from ..domain.configuration import ConfigurationIR, NormalizedEntity, NormalizedRelation
from ..domain.model import BusinessRule


@dataclass(slots=True)
class RuleOutcome:
    rule: BusinessRule
    matched: bool
    evidence: list[dict[str, Any]]
    warning: str = ""


def _expected_values(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and "," in value:
        return [item.strip() for item in value.split(",")]
    return [value]


def _compare(actual: Any, operator: str, expected: Any) -> bool:
    if operator == "EXISTS":
        return True
    if operator == "NOT_NULL":
        return actual not in (None, "")
    if operator == "EQ":
        return actual == expected or str(actual) == str(expected)
    if operator == "NE":
        return not _compare(actual, "EQ", expected)
    if operator in {"GT", "LT", "GTE", "LTE"}:
        left, right = float(actual), float(expected)
        return {"GT": left > right, "LT": left < right, "GTE": left >= right, "LTE": left <= right}[operator]
    if operator == "IN":
        return any(_compare(actual, "EQ", item) for item in _expected_values(expected))
    if operator == "NOT_IN":
        return not _compare(actual, "IN", expected)
    if operator == "CONTAINS":
        return expected in actual if isinstance(actual, (list, tuple, set, str)) else False
    if operator == "MATCH":
        return re.search(str(expected), str(actual)) is not None
    return False


def _entity_evidence(entity: NormalizedEntity) -> dict[str, Any]:
    return {"entity": f"{entity.entity_type}:{entity.entity_key}", "attributes": entity.attributes}


def _relation_evidence(relation: NormalizedRelation) -> dict[str, Any]:
    return {
        "relation": relation.relation_type,
        "source": f"{relation.source_entity}:{relation.source_key}",
        "target": f"{relation.target_entity}:{relation.target_key}",
    }


def _evaluate_entity(rule: BusinessRule, ir: ConfigurationIR) -> RuleOutcome:
    candidates = [item for item in ir.entities if item.entity_type == rule.entity and item.operation != "DELETE"]
    matched = not candidates if rule.operator == "NOT_EXISTS" else bool(candidates)
    return RuleOutcome(rule, matched, [_entity_evidence(item) for item in candidates] if matched else [])


def _evaluate_attribute(rule: BusinessRule, ir: ConfigurationIR) -> RuleOutcome:
    candidates = [item for item in ir.entities if item.entity_type == rule.entity and item.operation != "DELETE"]
    present = [item for item in candidates if rule.attribute in item.attributes]
    if rule.operator == "NOT_EXISTS":
        return RuleOutcome(rule, not present, [])
    try:
        matching = [item for item in present if _compare(item.attributes[rule.attribute], rule.operator, rule.value)]
    except (TypeError, ValueError, re.error) as exc:
        return RuleOutcome(rule, False, [], f"规则 {rule.rule_id} 求值失败: {exc}")
    if rule.operator in {"NE", "NOT_IN"}:
        matched = bool(present) and len(matching) == len(present)
        matching = present if matched else []
    else:
        matched = bool(matching)
    return RuleOutcome(rule, matched, [_entity_evidence(item) for item in matching])


def _relation_candidates(rule: BusinessRule, ir: ConfigurationIR) -> list[NormalizedRelation]:
    candidates = [item for item in ir.relations if item.relation_type == rule.relation]
    if rule.entity:
        candidates = [item for item in candidates if item.source_entity == rule.entity]
    if rule.value not in (None, ""):
        candidates = [
            item
            for item in candidates
            if str(item.target_entity) == str(rule.value) or str(item.target_key) == str(rule.value)
        ]
    return candidates


def _evaluate_relation(rule: BusinessRule, ir: ConfigurationIR) -> RuleOutcome:
    candidates = _relation_candidates(rule, ir)
    if rule.operator == "NOT_EXISTS":
        return RuleOutcome(rule, not candidates, [])
    if rule.operator in {"EXISTS", "NOT_NULL", "EQ"}:
        return RuleOutcome(rule, bool(candidates), [_relation_evidence(item) for item in candidates])
    actual_values = [item.target_key for item in candidates]
    try:
        matched_relations = [item for item in candidates if _compare(item.target_key, rule.operator, rule.value)]
    except (TypeError, ValueError, re.error) as exc:
        return RuleOutcome(rule, False, [], f"规则 {rule.rule_id} 求值失败: {exc}")
    matched = bool(matched_relations)
    if rule.operator in {"NE", "NOT_IN"}:
        matched = bool(actual_values) and len(matched_relations) == len(actual_values)
    return RuleOutcome(rule, matched, [_relation_evidence(item) for item in matched_relations] if matched else [])


def evaluate_rule(rule: BusinessRule, ir: ConfigurationIR) -> RuleOutcome:
    if rule.object_type == "ENTITY":
        return _evaluate_entity(rule, ir)
    if rule.object_type == "ATTRIBUTE":
        return _evaluate_attribute(rule, ir)
    return _evaluate_relation(rule, ir)


def _group_result(outcomes: list[RuleOutcome]) -> dict[str, Any]:
    required = [item for item in outcomes if item.rule.required]
    optional = [item for item in outcomes if not item.rule.required]
    matched_required = [item for item in required if item.matched]
    matched_optional = [item for item in optional if item.matched]
    total_weight = sum(max(item.rule.weight, 0) for item in outcomes)
    matched_weight = sum(max(item.rule.weight, 0) for item in outcomes if item.matched)
    completeness = round(100 * matched_weight / total_weight, 2) if total_weight else 100.0
    return {
        "outcomes": outcomes,
        "matched": len(matched_required) == len(required) and bool(outcomes),
        "required": required,
        "optional": optional,
        "matched_required": matched_required,
        "matched_optional": matched_optional,
        "completeness": completeness,
    }


def _business_result(business_id: str, rules: list[BusinessRule], ir: ConfigurationIR) -> BusinessAnalysisResult:
    groups: dict[str, list[BusinessRule]] = defaultdict(list)
    for rule in rules:
        groups[rule.rule_group].append(rule)
    evaluated = [_group_result([evaluate_rule(rule, ir) for rule in group]) for group in groups.values()]
    best = max(evaluated, key=lambda item: (item["matched"], item["completeness"]))
    outcomes: list[RuleOutcome] = best["outcomes"]
    matched_rules = [item.rule.rule_id for item in outcomes if item.matched]
    missing_rules = [item.rule.rule_id for item in outcomes if not item.matched]
    evidence = [entry for item in outcomes if item.matched for entry in item.evidence]
    related_entities = sorted(
        {entry[side] for entry in evidence for side in ("entity", "source", "target") if side in entry}
    )
    related_relations = sorted({entry["relation"] for entry in evidence if "relation" in entry})
    any_matched = bool(matched_rules)
    matched = any(item["matched"] for item in evaluated)
    return BusinessAnalysisResult(
        business_id=business_id,
        business_name=rules[0].business_name,
        matched=matched,
        status="MATCHED" if matched else "PARTIAL" if any_matched else "NOT_MATCHED",
        matched_rules=matched_rules,
        missing_rules=missing_rules,
        required_rule_count=len(best["required"]),
        matched_required_count=len(best["matched_required"]),
        optional_rule_count=len(best["optional"]),
        matched_optional_count=len(best["matched_optional"]),
        completeness=best["completeness"],
        related_entities=related_entities,
        related_relations=related_relations,
        evidence=evidence,
        warnings=[item.warning for item in outcomes if item.warning],
    )


def analyze_businesses(rules: list[BusinessRule], ir: ConfigurationIR) -> list[BusinessAnalysisResult]:
    businesses: dict[str, list[BusinessRule]] = defaultdict(list)
    for rule in rules:
        businesses[rule.business_id].append(rule)
    return [_business_result(business_id, items, ir) for business_id, items in businesses.items()]
