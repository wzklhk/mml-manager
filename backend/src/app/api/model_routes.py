"""HTTP endpoints for model lifecycle and model-driven analysis."""

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from ..services import business_analysis
from ..services import model_service
from ..services import model_template
from ..services.model_import import ModelImportError

model_api = APIRouter(prefix="/api")
MAX_MODEL_FILE_SIZE = 10 * 1024 * 1024


def _error(message: str, status_code: int, errors=None) -> JSONResponse:
    body = {"error": message}
    if errors is not None:
        body["errors"] = errors
    return JSONResponse(body, status_code=status_code)


@model_api.get("/models")
def list_models():
    return {"models": model_service.list_models()}


@model_api.get("/models/template")
def download_model_template(format: str = "xlsx"):
    try:
        result = model_template.export_template(format)
        return Response(
            content=result["content"],
            media_type=result["media_type"],
            headers={"Content-Disposition": f'attachment; filename="{result["filename"]}"'},
        )
    except ValueError as exc:
        return _error(str(exc), 400)


@model_api.get("/models/{model_id}")
def get_model(model_id: str):
    try:
        return model_service.get_model(model_id)
    except ValueError as exc:
        return _error(str(exc), 404)


@model_api.post("/models/import", status_code=201)
async def import_model(file: UploadFile | None = File(default=None)):
    if not file or not file.filename:
        return _error("未上传模型文件", 400)
    if not file.filename.lower().endswith((".xlsx", ".json")):
        return _error("只支持 .xlsx 或 .json 模型", 400)
    try:
        content = await file.read(MAX_MODEL_FILE_SIZE + 1)
        if len(content) > MAX_MODEL_FILE_SIZE:
            return _error("模型文件不能超过 10 MB", 413)
        result = await run_in_threadpool(model_service.create_from_upload, content, file.filename)
        return JSONResponse(result, status_code=201)
    except ModelImportError as exc:
        return _error("模型校验失败", 400, exc.errors)
    except ValueError as exc:
        return _error(str(exc), 409 if "已存在" in str(exc) else 400)
    except Exception as exc:
        return _error(f"模型导入失败: {exc}", 500)
    finally:
        await file.close()


@model_api.post("/models/{model_id}/validate")
def validate_model(model_id: str):
    try:
        return model_service.validate_stored_model(model_id)
    except ValueError as exc:
        return _error(str(exc), 404)


@model_api.post("/models/{model_id}/publish")
def publish_model(model_id: str):
    try:
        return {"model": model_service.publish_model(model_id)}
    except ValueError as exc:
        return _error(str(exc), 404 if str(exc) == "模型不存在" else 400)


@model_api.post("/models/{model_id}/status")
def change_model_status(model_id: str, data: dict | None = None):
    active = (data or {}).get("active")
    if not isinstance(active, bool):
        return _error("active 必须是 boolean", 400)
    try:
        return {"model": model_service.set_model_active(model_id, active)}
    except ValueError as exc:
        return _error(str(exc), 404 if str(exc) == "模型不存在" else 400)


@model_api.delete("/models/{model_id}")
def delete_model(model_id: str):
    try:
        model_service.delete_model(model_id)
        return {"message": "模型已删除"}
    except ValueError as exc:
        return _error(str(exc), 404 if str(exc) == "模型不存在" else 409)


@model_api.get("/business-models")
def list_business_models():
    return {"business_models": business_analysis.list_business_models()}


@model_api.get("/business-models/{model_id}")
def get_business_model(model_id: str):
    try:
        return business_analysis.get_business_model(model_id)
    except ValueError as exc:
        return _error(str(exc), 404)


@model_api.post("/business-analysis")
def analyze_business(data: dict | None = None):
    data = data or {}
    try:
        return business_analysis.analyze(
            data.get("model_id", ""),
            data.get("config_source", ""),
            data.get("config_type", "mml"),
            data.get("snapshot_id", ""),
        )
    except ValueError as exc:
        return _error(str(exc), 400)
    except Exception as exc:
        return _error(f"业务解析失败: {exc}", 500)
