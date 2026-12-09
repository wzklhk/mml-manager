"""Business-analysis result objects."""

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(slots=True)
class BusinessAnalysisResult:
    business_id: str
    business_name: str
    matched: bool
    status: str
    matched_rules: list[str]
    missing_rules: list[str]
    required_rule_count: int
    matched_required_count: int
    optional_rule_count: int
    matched_optional_count: int
    completeness: float
    related_entities: list[str] = field(default_factory=list)
    related_relations: list[str] = field(default_factory=list)
    evidence: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
