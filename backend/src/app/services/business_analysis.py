"""Orchestration for model loading, normalization and business recognition."""

from typing import Any

from ..domain.model import NetworkElementModel
from ..repositories import model_repository
from ..repositories import sqlite as configuration_repository
from ..utils.mml import format_mml_command
from .business_rule_engine import analyze_businesses
from .config_normalize import normalize_mml


def _snapshot_mml(snapshot_id: str) -> str:
    snapshots, _ = configuration_repository.list_snapshots_persistent()
    if snapshot_id not in {item["id"] for item in snapshots}:
        raise ValueError("配置快照不存在")
    commands = []
    for table in configuration_repository.get_snapshot_tables(snapshot_id):
        for row in configuration_repository.query_all_snapshot_rows(snapshot_id, table["table_name"]):
            commands.append(format_mml_command(row["cmd_type"], table["table_name"], row["values"]))
    return "\n".join(commands)


def analyze(
    model_id: str,
    config_source: str,
    config_type: str = "mml",
    snapshot_id: str = "",
) -> dict[str, Any]:
    if config_type.lower() != "mml":
        raise ValueError("第一版业务解析只支持 config_type=mml")
    if not model_id:
        raise ValueError("model_id 不能为空")
    record = model_repository.find_runtime_model(model_id)
    if not record:
        raise ValueError("找不到激活模型")
    if record["status"] != "ACTIVE":
        raise ValueError("业务解析只允许使用激活模型")
    model = NetworkElementModel.from_dict(record["model"])
    source = _snapshot_mml(snapshot_id) if snapshot_id else config_source or ""
    if not source.strip():
        raise ValueError("配置内容不能为空")
    ir = normalize_mml(source, model)
    business_results = analyze_businesses(model.business_rules, ir)
    warnings = list(ir.warnings)
    for result in business_results:
        warnings.extend(result.warnings)
    return {
        "model": {"id": record["id"], "model_id": record["model_id"], "model_version": record["model_version"]},
        "entities": [item for item in ir.to_dict()["entities"]],
        "relations": [item for item in ir.to_dict()["relations"]],
        "businesses": [item.to_dict() for item in business_results],
        "warnings": warnings,
    }


def list_business_models() -> list[dict[str, Any]]:
    result = []
    for record in model_repository.list_models():
        detail = model_repository.get_model(record["id"])
        rules = detail["model"].get("business_rules", []) if detail else []
        businesses = sorted({(item["business_id"], item["business_name"]) for item in rules})
        if businesses:
            result.append(
                {
                    "model_id": record["id"],
                    "network_element_model": record["model_id"],
                    "model_version": record["model_version"],
                    "status": record["status"],
                    "businesses": [
                        {"business_id": business_id, "business_name": business_name}
                        for business_id, business_name in businesses
                    ],
                }
            )
    return result


def get_business_model(record_id: str) -> dict[str, Any]:
    record = model_repository.get_model(record_id)
    if not record:
        raise ValueError("业务模型不存在")
    return {
        "model_id": record["id"],
        "network_element_model": record["model_id"],
        "model_version": record["model_version"],
        "status": record["status"],
        "business_rules": record["model"].get("business_rules", []),
    }
