"""Persistence for versioned network-element models."""

import json
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from ..migrations import run_migrations
from .sqlite import DatabaseConnection


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _row_to_dict(row, include_content: bool = False) -> dict[str, Any]:
    result = dict(row)
    content = result.pop("content_json", None)
    if include_content and content is not None:
        result["model"] = json.loads(content)
    return result


def save_model(model: dict[str, Any]) -> dict[str, Any]:
    run_migrations()
    info = model["model_info"]
    record_id = str(uuid4())
    timestamp = _now()
    try:
        with DatabaseConnection() as db:
            db.execute(
                """INSERT INTO model_definition(
                    id, model_id, model_name, vendor, ne_type, product, software_min, software_max,
                    model_version, status, description, content_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    record_id,
                    info["model_id"],
                    info["model_name"],
                    info["vendor"],
                    info["ne_type"],
                    info["product"],
                    info.get("software_min", ""),
                    info.get("software_max", ""),
                    info["model_version"],
                    info.get("status", "INACTIVE"),
                    info.get("description", ""),
                    json.dumps(model, ensure_ascii=False),
                    timestamp,
                    timestamp,
                ),
            )
    except Exception as exc:
        if "UNIQUE constraint failed" in str(exc):
            raise ValueError("相同 model_id 和 model_version 的模型已存在") from exc
        raise
    return get_model(record_id)


def list_models() -> list[dict[str, Any]]:
    run_migrations()
    with DatabaseConnection() as db:
        rows = db.execute(
            "SELECT id, model_id, model_name, vendor, ne_type, product, software_min, software_max, "
            "model_version, status, description, created_at, updated_at FROM model_definition "
            "ORDER BY updated_at DESC"
        ).fetchall()
    return [_row_to_dict(row) for row in rows]


def get_model(record_id: str) -> dict[str, Any] | None:
    run_migrations()
    with DatabaseConnection() as db:
        row = db.execute("SELECT * FROM model_definition WHERE id = ?", (record_id,)).fetchone()
    return _row_to_dict(row, include_content=True) if row else None


def find_runtime_model(identifier: str) -> dict[str, Any] | None:
    """Resolve a record id, or the active version of a logical model id."""
    run_migrations()
    with DatabaseConnection() as db:
        row = db.execute("SELECT * FROM model_definition WHERE id = ?", (identifier,)).fetchone()
        if not row:
            row = db.execute(
                "SELECT * FROM model_definition WHERE model_id = ? AND status = 'ACTIVE' "
                "ORDER BY updated_at DESC LIMIT 1",
                (identifier,),
            ).fetchone()
    return _row_to_dict(row, include_content=True) if row else None


def update_model_status(record_id: str, status: str) -> dict[str, Any] | None:
    run_migrations()
    timestamp = _now()
    with DatabaseConnection() as db:
        row = db.execute("SELECT content_json FROM model_definition WHERE id = ?", (record_id,)).fetchone()
        if not row:
            return None
        model = json.loads(row["content_json"])
        if status == "ACTIVE":
            logical_id = model["model_info"]["model_id"]
            siblings = db.execute(
                "SELECT id, content_json FROM model_definition WHERE model_id = ? AND id <> ? AND status = 'ACTIVE'",
                (logical_id, record_id),
            ).fetchall()
            for sibling in siblings:
                sibling_model = json.loads(sibling["content_json"])
                sibling_model["model_info"]["status"] = "INACTIVE"
                db.execute(
                    "UPDATE model_definition SET status = 'INACTIVE', content_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(sibling_model, ensure_ascii=False), timestamp, sibling["id"]),
                )
        model["model_info"]["status"] = status
        db.execute(
            "UPDATE model_definition SET status = ?, content_json = ?, updated_at = ? WHERE id = ?",
            (status, json.dumps(model, ensure_ascii=False), timestamp, record_id),
        )
    return get_model(record_id)


def delete_model(record_id: str) -> bool:
    run_migrations()
    with DatabaseConnection() as db:
        cursor = db.execute("DELETE FROM model_definition WHERE id = ?", (record_id,))
        return cursor.rowcount > 0
