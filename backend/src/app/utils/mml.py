# -*- coding: utf-8 -*-
"""
公共MML格式化函数模块

提供MML命令格式化和值转义的通用功能。
所有与 MML 语法输出相关的函数集中于此。
"""

import json
import math
from typing import Any


def is_mml_list(value: Any) -> bool:
    """Check for a flat list representable by ampersand-separated MML values."""
    return (
        isinstance(value, list)
        and len(value) >= 2
        and all(
            item is None or isinstance(item, (str, int, bool)) or isinstance(item, float) and math.isfinite(item)
            for item in value
        )
    )


def parse_list_cell(text: str) -> list | None:
    """Read a JSON list from a text cell without inferring scalar types."""
    if not text.lstrip().startswith("["):
        return None
    try:
        value = json.loads(text)
    except ValueError:
        return None
    return value if is_mml_list(value) else None


def quote_mml_value(value: Any) -> str:
    """
    将值格式化为 MML，数组元素以 & 分隔，每个元素按 JSON 标量规则输出。
    - 字符串始终使用双引号，并按 JSON 规则转义
    - 数字和布尔值不加引号
    - None 输出为 null

    Args:
        value: 待格式化的值

    Returns:
        格式化后的MML值字符串
    """
    if isinstance(value, list):
        if not is_mml_list(value):
            raise ValueError("MML 数组必须包含至少两个标量值")
        return "&".join(quote_mml_value(item) for item in value)
    if not (isinstance(value, (str, int, float, bool)) or value is None):
        value = str(value)
    try:
        return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    except ValueError:
        return json.dumps(str(value), ensure_ascii=False, separators=(",", ":"))


def format_mml_command(cmd_type: str, table: str, data: dict) -> str:
    """
    格式化MML命令。

    Args:
        cmd_type: 命令类型 (SET/ADD)
        table: 表名
        data: 键值对字典

    Returns:
        格式化的MML命令字符串，如: SET LTE_CELL:ID=1,NAME="Cell_A";
    """
    if not data:
        return ""
    kv_pairs = []
    for key, val in data.items():
        kv_pairs.append(f"{key}={quote_mml_value(val)}")
    return f"{cmd_type} {table}:{','.join(kv_pairs)};"


def format_mml_value_simple(value: Any) -> str:
    """
    简化版MML值格式化（用于CSV转换）。
    - None/NaN → 空字符串
    - 数字 → 直接转为字符串
    - 字符串 → 如果包含 MML 分隔符、空格或引号，加双引号

    Args:
        value: 待格式化的值

    Returns:
        格式化后的MML值字符串
    """
    if value is None:
        return ""
    val_str = str(value).strip()
    if not val_str:
        return ""
    items = parse_list_cell(val_str)
    if items is not None:
        return quote_mml_value(items)
    if any(c in val_str for c in (",", " ", "=", '"', "'", "&", ";")):
        return quote_mml_value(val_str)
    return val_str
