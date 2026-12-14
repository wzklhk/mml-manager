"""Export only static template and vocabulary. Run with --write after model changes."""

import json
import sys
from dataclasses import fields, MISSING
from pathlib import Path

from app.services import model_validation as vocab
from app.services.model_template import FIELD_COMMENTS, SHEETS, TEMPLATE_MODEL

PATH = Path(__file__).resolve().parents[2] / "shared/contracts/model.json"


def contract():
    return {
        "template": TEMPLATE_MODEL,
        "comments": FIELD_COMMENTS,
        "sheets": {
            sheet: {
                "key": key,
                "columns": [field.name for field in fields(cls)],
                "defaults": {field.name: field.default for field in fields(cls) if field.default is not MISSING},
            }
            for sheet, cls, key in SHEETS
        },
        "vocabulary": {k: sorted(v) for k, v in vars(vocab).items() if k.isupper() and isinstance(v, set)},
    }


if __name__ == "__main__" and sys.argv[1:] == ["--write"]:
    PATH.parent.mkdir(parents=True, exist_ok=True)
    PATH.write_text(json.dumps(contract(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
