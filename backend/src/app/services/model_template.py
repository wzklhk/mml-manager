"""Generate editable model templates in canonical JSON and Excel formats."""

import io
import json
from dataclasses import fields
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from ..domain.model import (
    AttributeDefinition,
    BusinessRule,
    CommandMapping,
    EntityDefinition,
    EnumDefinition,
    ModelInfo,
    RelationDefinition,
)

TEMPLATE_MODEL: dict[str, Any] = {
    "model_info": {
        "model_id": "TEST_NE_MODEL",
        "model_name": "Test Network Element Model",
        "vendor": "TEST_VENDOR",
        "ne_type": "TEST_NE_TYPE",
        "product": "TEST_PRODUCT",
        "software_min": "V1.0",
        "software_max": "V1.9",
        "model_version": "1.0.0",
        "status": "INACTIVE",
        "description": "Replace the example values with the target network element model",
    },
    "entities": [
        {
            "entity_id": "APN",
            "entity_name": "APN",
            "key_field": "name",
            "entity_type": "NORMAL",
            "description": "Example entity",
        }
    ],
    "attributes": [
        {
            "entity_id": "APN",
            "attribute_id": "name",
            "source_field": "APN",
            "data_type": "string",
            "required": True,
            "default": None,
            "transform": "",
            "enum_group": "",
            "description": "Example key attribute",
        }
    ],
    "relations": [],
    "command_mappings": [
        {
            "command_pattern": "ADD APN",
            "operation": "CREATE",
            "entity_id": "APN",
            "parser_type": "MML",
            "key_mapping": "APN",
            "description": "Example command mapping",
        }
    ],
    "enums": [],
    "business_rules": [],
}

SHEETS = (
    ("Model_Info", ModelInfo, "model_info"),
    ("Entity", EntityDefinition, "entities"),
    ("Attribute", AttributeDefinition, "attributes"),
    ("Relation", RelationDefinition, "relations"),
    ("Command_Mapping", CommandMapping, "command_mappings"),
    ("Enum", EnumDefinition, "enums"),
    ("Business_Rule", BusinessRule, "business_rules"),
)


def _rows(key: str) -> list[dict[str, Any]]:
    value = TEMPLATE_MODEL[key]
    return [value] if key == "model_info" else value


def _style_sheet(sheet, headers: list[str]) -> None:
    sheet.freeze_panes = "A2"
    sheet.sheet_view.showGridLines = False
    header_fill = PatternFill("solid", fgColor="1F4E78")
    input_fill = PatternFill("solid", fgColor="FFF2CC")
    for cell in sheet[1]:
        cell.fill = header_fill
        cell.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
        cell.alignment = Alignment(horizontal="center", vertical="center")
    sheet.row_dimensions[1].height = 24
    if sheet.max_row >= 2:
        for cell in sheet[2]:
            cell.fill = input_fill
            cell.font = Font(name="Arial", size=10)
            cell.alignment = Alignment(vertical="center")
    for index, header in enumerate(headers, start=1):
        width = max(14, min(32, len(header) + 4))
        if header in {"description", "command_pattern", "transform"}:
            width = 28
        sheet.column_dimensions[sheet.cell(1, index).column_letter].width = width
    sheet.auto_filter.ref = f"A1:{sheet.cell(1, len(headers)).column_letter}{max(sheet.max_row, 1)}"


def build_excel_template() -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for sheet_name, row_type, key in SHEETS:
        sheet = workbook.create_sheet(sheet_name)
        headers = [item.name for item in fields(row_type)]
        sheet.append(headers)
        for row in _rows(key):
            sheet.append([row.get(header) for header in headers])
        _style_sheet(sheet, headers)
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def export_template(template_format: str) -> dict[str, Any]:
    normalized = template_format.lower()
    if normalized == "json":
        return {
            "content": json.dumps(TEMPLATE_MODEL, ensure_ascii=False, indent=2).encode("utf-8"),
            "filename": "mml_model_template.json",
            "media_type": "application/json",
        }
    if normalized in {"xlsx", "excel"}:
        return {
            "content": build_excel_template(),
            "filename": "mml_model_template.xlsx",
            "media_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }
    raise ValueError("模板格式只支持 xlsx 或 json")
