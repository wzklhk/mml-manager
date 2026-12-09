"""Application service for model lifecycle management."""

from typing import Any

from ..domain.model import NetworkElementModel
from ..repositories import model_repository
from .model_import import import_model
from .model_validation import validate_model


def create_from_upload(content: bytes, filename: str) -> dict[str, Any]:
    model = import_model(content, filename)
    # Imported models always enter the registry inactive. Activation is an
    # explicit, validated lifecycle action.
    model.model_info.status = "INACTIVE"
    return model_repository.save_model(model.to_dict())


def list_models() -> list[dict[str, Any]]:
    return model_repository.list_models()


def get_model(record_id: str) -> dict[str, Any]:
    model = model_repository.get_model(record_id)
    if not model:
        raise ValueError("模型不存在")
    return model


def validate_stored_model(record_id: str) -> dict[str, Any]:
    record = get_model(record_id)
    errors = [item.to_dict() for item in validate_model(NetworkElementModel.from_dict(record["model"]))]
    return {"valid": not errors, "errors": errors, "model": record}


def publish_model(record_id: str) -> dict[str, Any]:
    """Backward-compatible alias for activating a model."""
    return set_model_active(record_id, True)


def set_model_active(record_id: str, active: bool) -> dict[str, Any]:
    record = get_model(record_id)
    if active:
        validation = validate_stored_model(record_id)
        if not validation["valid"]:
            raise ValueError("模型校验失败，不能激活")
    return model_repository.update_model_status(record_id, "ACTIVE" if active else "INACTIVE") or record


def delete_model(record_id: str) -> None:
    record = get_model(record_id)
    if record["status"] == "ACTIVE":
        raise ValueError("激活模型不能直接删除，请先停用模型")
    model_repository.delete_model(record_id)
