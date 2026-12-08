"""Import network-element models from editable Excel or canonical JSON."""

import io
import json
from dataclasses import fields
from typing import Any, TypeVar

from openpyxl import load_workbook

from ..domain.model import (
    AttributeDefinition,
    BusinessRule,
    CommandMapping,
    EntityDefinition,
    EnumDefinition,
    ModelInfo,
    NetworkElementModel,
    RelationDefinition,
)
from .model_validation import ValidationIssue, validate_model

T = TypeVar("T")
SHEET_TYPES = {
    "Entity": EntityDefinition,
    "Attribute": AttributeDefinition,
    "Relation": RelationDefinition,
    "Command_Mapping": CommandMapping,
    "Enum": EnumDefinition,
    "Business_Rule": BusinessRule,
}
REQUIRED_SHEETS = {"Model_Info", "Entity", "Attribute", "Relation", "Command_Mapping", "Enum"}
BOOL_FIELDS = {"required"}
FLOAT_FIELDS = {"weight"}
MODEL_INFO_FIELDS = {item.name for item in fields(ModelInfo)}


class ModelImportError(ValueError):
    def __init__(self, errors: list[ValidationIssue]):
        super().__init__(errors[0].message if errors else "模型导入失败")
        self.errors = [item.to_dict() for item in errors]


def _bool_value(value: Any, sheet: str, row: int, column: str) -> bool:
    if isinstance(value, bool):
        return value
    if value in (None, ""):
        return False
    normalized = str(value).strip().lower()
    if normalized in {"true", "1", "yes", "y"}:
        return True
    if normalized in {"false", "0", "no", "n"}:
        return False
    raise ModelImportError([ValidationIssue(sheet, row, column, "必须是 boolean 值")])


def _convert_row(cls: type[T], values: dict[str, Any], sheet: str, row: int) -> T:
    allowed = {item.name for item in fields(cls)}
    converted: dict[str, Any] = {}
    for key, value in values.items():
        if key not in allowed:
            continue
        if key in BOOL_FIELDS:
            converted[key] = _bool_value(value, sheet, row, key)
        elif key in FLOAT_FIELDS:
            try:
                converted[key] = float(value if value not in (None, "") else 1)
            except (TypeError, ValueError) as exc:
                raise ModelImportError([ValidationIssue(sheet, row, key, "必须是数字")]) from exc
        elif value is None and key not in {"default", "value"}:
            converted[key] = ""
        else:
            converted[key] = value if key in {"default", "value"} else str(value).strip()
    try:
        return cls(**converted)
    except TypeError as exc:
        missing = [
            item.name for item in fields(cls) if item.default is item.default_factory and item.name not in converted
        ]
        raise ModelImportError(
            [ValidationIssue(sheet, row, missing[0] if missing else "", f"缺少必填字段: {exc}")]
        ) from exc


def _sheet_rows(sheet) -> list[tuple[int, dict[str, Any]]]:
    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        return []
    headers = [str(value).strip() if value is not None else "" for value in rows[0]]
    result = []
    for row_number, row in enumerate(rows[1:], start=2):
        if all(value in (None, "") for value in row):
            continue
        result.append((row_number, {header: value for header, value in zip(headers, row) if header}))
    return result


def _model_info_rows(sheet) -> tuple[list[tuple[int, dict[str, Any]]], dict[str, Any], int]:
    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        return [], {}, 1

    first_row_fields = {
        str(value).strip() for value in rows[0] if value is not None and str(value).strip() in MODEL_INFO_FIELDS
    }
    if len(first_row_fields) >= 2:
        source_rows = _sheet_rows(sheet)
        if not source_rows:
            return [], {}, 2
        row_number, values = source_rows[0]
        return source_rows, values, row_number

    source_rows: list[tuple[int, dict[str, Any]]] = []
    values: dict[str, Any] = {}
    for row_number, row in enumerate(rows, start=1):
        if all(value in (None, "") for value in row):
            continue
        field_name = str(row[0]).strip() if row and row[0] is not None else ""
        if not field_name:
            continue
        value = row[1] if len(row) > 1 else None
        source_rows.append((row_number, {field_name: value}))
        values[field_name] = value
    first_data_row = source_rows[0][0] if source_rows else 1
    return source_rows, values, first_data_row


def _attach_excel_rows(
    issues: list[ValidationIssue], source_rows: dict[str, list[tuple[int, dict[str, Any]]]]
) -> list[ValidationIssue]:
    """Add workbook row numbers to cross-reference errors when identifiable."""
    for issue in issues:
        if issue.row is not None:
            continue
        candidates = source_rows.get(issue.sheet, [])
        field_rows = [
            row_number
            for row_number, values in candidates
            if issue.column and len(values) == 1 and issue.column in values
        ]
        if field_rows:
            issue.row = field_rows[-1]
            continue
        matching = [
            row_number
            for row_number, values in candidates
            if any(str(value) in issue.message for value in values.values() if value not in (None, ""))
        ]
        if matching:
            issue.row = matching[-1]
        elif len(candidates) == 1:
            issue.row = candidates[0][0]
    return issues


def import_excel(content: bytes) -> NetworkElementModel:
    try:
        workbook = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    except Exception as exc:
        raise ModelImportError([ValidationIssue("", None, "file", f"无法读取 Excel: {exc}")]) from exc
    missing = sorted(REQUIRED_SHEETS - set(workbook.sheetnames))
    if missing:
        raise ModelImportError([ValidationIssue(name, None, "sheet", "缺少必需 Sheet") for name in missing])
    source_rows = {
        sheet_name: _sheet_rows(workbook[sheet_name])
        for sheet_name in workbook.sheetnames
        if sheet_name in (REQUIRED_SHEETS | {"Business_Rule"}) - {"Model_Info"}
    }
    info_rows, info_values, info_row_number = _model_info_rows(workbook["Model_Info"])
    source_rows["Model_Info"] = info_rows
    if not info_values:
        raise ModelImportError([ValidationIssue("Model_Info", 1, "", "必须包含模型信息")])
    model_info = _convert_row(ModelInfo, info_values, "Model_Info", info_row_number)
    collections: dict[str, list[Any]] = {}
    for sheet_name, cls in SHEET_TYPES.items():
        if sheet_name not in workbook.sheetnames:
            collections[sheet_name] = []
            continue
        collections[sheet_name] = [
            _convert_row(cls, row, sheet_name, row_number) for row_number, row in source_rows[sheet_name]
        ]
    model = NetworkElementModel(
        model_info=model_info,
        entities=collections["Entity"],
        attributes=collections["Attribute"],
        relations=collections["Relation"],
        command_mappings=collections["Command_Mapping"],
        enums=collections["Enum"],
        business_rules=collections["Business_Rule"],
    )
    issues = validate_model(model)
    if issues:
        raise ModelImportError(_attach_excel_rows(issues, source_rows))
    return model


def import_json(content: bytes) -> NetworkElementModel:
    try:
        raw = json.loads(content.decode("utf-8-sig"))
        if not isinstance(raw, dict):
            raise ValueError("根节点必须是对象")
        model = NetworkElementModel.from_dict(raw)
    except (UnicodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
        raise ModelImportError([ValidationIssue("JSON", None, "", f"JSON 模型无效: {exc}")]) from exc
    issues = validate_model(model)
    if issues:
        raise ModelImportError(issues)
    return model


def import_model(content: bytes, filename: str) -> NetworkElementModel:
    suffix = filename.lower().rsplit(".", 1)[-1]
    if suffix == "xlsx":
        return import_excel(content)
    if suffix == "json":
        return import_json(content)
    raise ModelImportError([ValidationIssue("", None, "file", "只支持 .xlsx 或 .json 模型")])
