"""Generate editable model templates in canonical JSON and Excel formats."""

import io
import json
from dataclasses import fields
from typing import Any

from openpyxl import Workbook
from openpyxl.comments import Comment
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

FIELD_COMMENTS = {
    "Model_Info": {
        "model_id": "模型的唯一标识；同一模型的不同版本使用相同 ID。必填。",
        "model_name": "模型的显示名称。必填。",
        "vendor": "网元所属厂商。必填。",
        "ne_type": "网元类型，例如网关或策略控制网元。必填。",
        "product": "适用的产品名称或系列。必填。",
        "software_min": "适用软件版本范围的下限；不限制时可留空。",
        "software_max": "适用软件版本范围的上限；不限制时可留空。",
        "model_version": "模型自身的版本号；与软件版本不同。必填。",
        "status": "模型状态：ACTIVE 或 INACTIVE；导入后统一置为 INACTIVE。",
        "description": "模型用途、适用范围等补充说明。",
    },
    "Entity": {
        "entity_id": "实体的唯一标识，供属性、关系和命令映射引用。",
        "entity_name": "实体的显示名称。",
        "key_field": "实体主键对应的 attribute_id，必须在 Attribute 中定义。",
        "entity_type": "实体类型：NORMAL 或 RELATION。",
        "description": "实体含义或用途的补充说明。",
    },
    "Attribute": {
        "entity_id": "所属实体的 entity_id，必须在 Entity 中定义。",
        "attribute_id": "属性在所属实体内的标识。",
        "source_field": "厂商命令中提供该属性值的参数名。",
        "data_type": "属性的数据类型，如 string、integer、boolean、enum、reference 或 reference_list。",
        "required": "是否必需；填写 TRUE 或 FALSE。缺失时会产生告警。",
        "default": "命令未提供 source_field 时使用的默认值；可留空。",
        "transform": "列表属性的拆分规则，例如 split(',')；可留空。",
        "enum_group": "data_type 为 enum 时引用 Enum 中的枚举组。",
        "description": "属性含义或取值的补充说明。",
    },
    "Relation": {
        "relation_id": "关系定义的唯一标识。",
        "source_entity": "关系起点实体的 entity_id。",
        "source_attribute": "起点实体中存放目标引用值的 attribute_id。",
        "relation_type": "标准关系类型，如 USES、BELONGS_TO 或 REFERENCES。",
        "target_entity": "关系终点实体的 entity_id。",
        "target_attribute": "终点实体中与引用值匹配的 attribute_id。",
        "cardinality": "关系基数：1:1、1:N、N:1 或 N:M。",
        "relation_entity": "可选的关联实体 entity_id；其 entity_type 必须为 RELATION。",
        "description": "关系含义或匹配方式的补充说明。",
    },
    "Command_Mapping": {
        "command_pattern": "匹配命令名称的正则表达式，不含命令参数。",
        "operation": "命令对应的操作：CREATE、UPDATE 或 DELETE。",
        "entity_id": "命令生成的实体 entity_id，必须在 Entity 中定义。",
        "parser_type": "命令解析类型；当前运行时使用 MML。",
        "key_mapping": "主键属性缺失时，用于补取实体键的命令参数名。",
        "description": "命令映射用途的补充说明。",
    },
    "Enum": {
        "enum_group": "枚举组标识，供 Attribute.enum_group 引用。",
        "raw_value": "厂商命令中的原始枚举值。",
        "normalized_value": "模型标准化后的枚举值。",
        "description": "枚举值含义的补充说明。",
    },
    "Business_Rule": {
        "business_id": "业务的唯一标识；同一业务的规则使用相同 ID。",
        "business_name": "业务的显示名称。",
        "rule_group": "规则组标识；同一业务可有多个备选规则组。",
        "rule_id": "规则在所属业务内的标识。",
        "object_type": "检查对象类型：ENTITY、ATTRIBUTE 或 RELATION。",
        "entity": "要检查的实体 entity_id；关系规则可用它限定起点实体。",
        "attribute": "ATTRIBUTE 规则要检查的 attribute_id。",
        "relation": "RELATION 规则要检查的关系类型。",
        "operator": "匹配操作符，如 EXISTS、NOT_EXISTS、EQ、IN 或 MATCH。",
        "value": "操作符使用的期望值；不需要比较值时可留空。",
        "required": "是否为规则组成立的必需条件；填写 TRUE 或 FALSE。",
        "weight": "计算规则组完整度时使用的权重；默认 1。",
        "description": "规则含义或判断依据的补充说明。",
    },
}


def _add_field_comments(sheet, sheet_name: str, headers: list[str]) -> None:
    for index, header in enumerate(headers, start=1):
        cell = sheet.cell(index, 1) if sheet_name == "Model_Info" else sheet.cell(1, index)
        cell.comment = Comment(FIELD_COMMENTS[sheet_name][header], "MML Manager")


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


def _style_model_info_sheet(sheet) -> None:
    sheet.freeze_panes = "B1"
    sheet.sheet_view.showGridLines = False
    header_fill = PatternFill("solid", fgColor="1F4E78")
    input_fill = PatternFill("solid", fgColor="FFF2CC")
    for row in sheet.iter_rows(min_row=1, max_row=sheet.max_row, min_col=1, max_col=2):
        label, value = row
        label.fill = header_fill
        label.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
        label.alignment = Alignment(horizontal="left", vertical="center")
        value.fill = input_fill
        value.font = Font(name="Arial", size=10)
        value.alignment = Alignment(vertical="center", wrap_text=True)
        sheet.row_dimensions[label.row].height = 22
    sheet.column_dimensions["A"].width = 22
    sheet.column_dimensions["B"].width = 64


def build_excel_template() -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for sheet_name, row_type, key in SHEETS:
        sheet = workbook.create_sheet(sheet_name)
        headers = [item.name for item in fields(row_type)]
        if key == "model_info":
            row = _rows(key)[0]
            for header in headers:
                sheet.append([header, row.get(header)])
            _style_model_info_sheet(sheet)
        else:
            sheet.append(headers)
            for row in _rows(key):
                sheet.append([row.get(header) for header in headers])
            _style_sheet(sheet, headers)
        _add_field_comments(sheet, sheet_name, headers)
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
