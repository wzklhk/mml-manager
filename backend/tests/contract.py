"""Compare the actual Python service and the browser engine using a temporary DB."""

import base64
import io
import json
import subprocess
import tempfile
from pathlib import Path

from model_contract import PATH, contract
from app.repositories import sqlite

HERE = Path(__file__).resolve().parent
EXAMPLES = HERE.parent / "examples"


def run():
    from app.domain.model import NetworkElementModel
    from app.mml_parser import parse_mml_text
    from app.services import mml, model_template, model_import, model_validation, config_normalize, business_rule_engine

    assert json.loads(PATH.read_text("utf-8")) == contract()
    source = (HERE / "fixtures/test_sample.mml").read_text("utf-8-sig")
    source += """
ADD MULTI WORD:ID=01,NAME='semi;comma,equals=',FLAG=true,VALUE=1.0,EMPTY=null,
ITEMS="a&b"&7&false&null;SET FALLBACK:A="old",B=1;
"""
    target = source.replace("Subrack_01", "Updated").replace('A="old"', 'A="new"') + "ADD OTHER:ID=4;"
    mml.import_mml_text(source)
    query = {"table_name": "BOARD", "sort_by": "SLOT", "sort_order": "desc", "filters": {"TYPE": "lsc"}, "page_size": 2}
    raw = json.loads((EXAMPLES / "test_ne_model.json").read_text("utf-8"))
    model = NetworkElementModel.from_dict(raw)
    vendor = (EXAMPLES / "test_ne_config.mml").read_text("utf-8") + "\nADD UNKNOWN:ID=1;"
    ir = config_normalize.normalize_mml(vendor, model)
    invalid = NetworkElementModel.from_dict(raw)
    invalid.entities[0].key_field = "missing"
    expected = {
        "parser": parse_mml_text(source),
        "types": {t["table_name"]: t["column_types"] for t in mml.get_tables_summary()},
        "filtered": [r["config_data"] for r in mml.get_configs(**query)["configs"]],
        "comparison": mml.compare_mml_texts(source, target),
        "roundtrip": parse_mml_text(mml.export_mml()["content"]),
        "validation": [issue.to_dict() for issue in model_validation.validate_model(invalid)],
        "ir": ir.to_dict(),
        "businesses": [b.to_dict() for b in business_rule_engine.analyze_businesses(model.business_rules, ir)],
    }
    request = {"source": source, "target": target, "query": query, "raw": raw, "vendor": vendor}

    # Exchange workbooks in both directions so each parser also sees the other writer's output.
    def encode(data):
        return base64.b64encode(data).decode("ascii")

    def read_board(data, name):
        mml.import_configuration_stream(io.BytesIO(data), name)
        return [row["config_data"] for row in mml.get_configs("BOARD")["configs"]]

    request["template"] = encode(model_template.build_excel_template())
    expected["template"] = model_template.TEMPLATE_MODEL
    board = mml.export_configurations("xlsx", "BOARD")["content"]
    request["board"] = encode(board)
    expected["xlsx"] = read_board(board, "board.xlsx")
    csv = (HERE / "fixtures/test_sample_csv/BOARD.csv").read_bytes()
    request["csv"] = encode(csv)
    expected["csv"] = read_board(csv, "BOARD.csv")
    reply = subprocess.run(
        ["node", "tests/contract.mjs"],
        cwd=HERE.parents[1] / "frontend",
        input=json.dumps(request).encode(),
        stdout=subprocess.PIPE,
        check=True,
    )
    actual = json.loads(reply.stdout)
    assert model_import.import_excel(base64.b64decode(actual["generatedTemplate"])).to_dict() == expected["template"]
    assert read_board(base64.b64decode(actual["generatedBoard"]), "board.xlsx") == expected["xlsx"]
    for field, value in expected.items():
        assert value == actual[field], f"Contract mismatch: {field}"
        print("PASS", field)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        sqlite._DB_PATH = str(Path(directory) / "contract.db")
        run()
