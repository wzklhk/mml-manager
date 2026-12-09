import io
import json
from dataclasses import fields
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.domain.model import NetworkElementModel
from app.main import app
from app.migrations import runner as migration_runner
from app.repositories import model_repository
from app.repositories.sqlite import DatabaseConnection
from app.services.model_import import ModelImportError, import_excel, import_json
from app.services.model_template import FIELD_COMMENTS, SHEETS as TEMPLATE_SHEETS
from app.services.model_validation import validate_model
from tests.model_fixtures import model_dict


SHEETS = {
    "Model_Info": "model_info",
    "Entity": "entities",
    "Attribute": "attributes",
    "Relation": "relations",
    "Command_Mapping": "command_mappings",
    "Enum": "enums",
    "Business_Rule": "business_rules",
}


def workbook_bytes(model, *, vertical_model_info=True):
    workbook = Workbook()
    workbook.remove(workbook.active)
    for sheet_name, key in SHEETS.items():
        sheet = workbook.create_sheet(sheet_name)
        rows = [model[key]] if key == "model_info" else model[key]
        if not rows:
            continue
        headers = list(rows[0])
        if key == "model_info" and vertical_model_info:
            for header in headers:
                sheet.append([header, rows[0].get(header)])
            continue
        sheet.append(headers)
        for row in rows:
            sheet.append([row.get(header) for header in headers])
        sheet.append([None] * len(headers))
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_excel_and_json_import_produce_canonical_model():
    expected = model_dict()
    from_excel = import_excel(workbook_bytes(expected)).to_dict()
    from_json = import_json(json.dumps(expected).encode()).to_dict()

    assert from_excel == expected
    assert from_json == expected


def test_excel_import_accepts_legacy_horizontal_model_info():
    expected = model_dict()

    imported = import_excel(workbook_bytes(expected, vertical_model_info=False)).to_dict()

    assert imported == expected


def test_validation_reports_duplicate_and_invalid_references():
    raw = model_dict()
    raw["entities"].append(raw["entities"][0].copy())
    raw["relations"][0]["target_entity"] = "PCRF2"
    issues = validate_model(NetworkElementModel.from_dict(raw))
    messages = [item.message for item in issues]

    assert "重复 entity_id: APN" in messages
    assert "未定义实体: PCRF2" in messages


def test_excel_cross_reference_error_includes_source_row():
    raw = model_dict()
    raw["relations"][0]["target_entity"] = "PCRF2"
    try:
        import_excel(workbook_bytes(raw))
    except ModelImportError as exc:
        issue = next(item for item in exc.errors if item["column"] == "target_entity")
        assert issue["sheet"] == "Relation"
        assert issue["row"] == 2
    else:
        raise AssertionError("invalid relation should fail")


def test_excel_import_rejects_missing_sheet_and_invalid_boolean():
    workbook = Workbook()
    workbook.active.title = "Model_Info"
    output = io.BytesIO()
    workbook.save(output)
    try:
        import_excel(output.getvalue())
    except ModelImportError as exc:
        assert {item["sheet"] for item in exc.errors} >= {"Entity", "Attribute", "Relation"}
    else:
        raise AssertionError("missing sheets should fail")

    raw = model_dict()
    raw["attributes"][0]["required"] = "sometimes"
    try:
        import_excel(workbook_bytes(raw))
    except ModelImportError as exc:
        assert exc.errors[0]["sheet"] == "Attribute"
        assert exc.errors[0]["column"] == "required"
    else:
        raise AssertionError("invalid boolean should fail")


def test_model_api_import_validate_toggle_status_and_protect_active_delete():
    content = json.dumps(model_dict()).encode()
    with TestClient(app) as client:
        imported = client.post("/api/models/import", files={"file": ("model.json", content, "application/json")})
        assert imported.status_code == 201
        record_id = imported.json()["id"]
        assert imported.json()["status"] == "INACTIVE"

        assert client.get("/api/models").json()["models"][0]["model_id"] == "TEST_NE_MODEL"
        validation = client.post(f"/api/models/{record_id}/validate")
        assert validation.json()["valid"] is True
        assert validation.json()["model"]["status"] == "INACTIVE"

        activated = client.post(f"/api/models/{record_id}/status", json={"active": True})
        assert activated.status_code == 200
        assert activated.json()["model"]["status"] == "ACTIVE"
        assert client.delete(f"/api/models/{record_id}").status_code == 409

        deactivated = client.post(f"/api/models/{record_id}/status", json={"active": False})
        assert deactivated.json()["model"]["status"] == "INACTIVE"
        assert client.delete(f"/api/models/{record_id}").status_code == 200


def test_model_api_returns_structured_import_errors():
    raw = model_dict()
    raw["relations"][0]["target_entity"] = "MISSING"
    with TestClient(app) as client:
        response = client.post(
            "/api/models/import",
            files={"file": ("bad.json", json.dumps(raw).encode(), "application/json")},
        )
    assert response.status_code == 400
    assert response.json()["errors"][0].keys() == {"sheet", "row", "column", "message"}


def test_activating_new_version_deactivates_previous_version():
    first = model_dict()
    second = model_dict()
    second["model_info"]["model_version"] = "2.0.0"
    with TestClient(app) as client:
        first_id = client.post(
            "/api/models/import",
            files={"file": ("v1.json", json.dumps(first).encode(), "application/json")},
        ).json()["id"]
        second_id = client.post(
            "/api/models/import",
            files={"file": ("v2.json", json.dumps(second).encode(), "application/json")},
        ).json()["id"]
        client.post(f"/api/models/{first_id}/status", json={"active": True})
        client.post(f"/api/models/{second_id}/status", json={"active": True})
        models = {item["id"]: item for item in client.get("/api/models").json()["models"]}

    assert models[first_id]["status"] == "INACTIVE"
    assert models[second_id]["status"] == "ACTIVE"


def test_status_migration_maps_published_to_active():
    raw = model_dict()
    raw["model_info"]["status"] = "PUBLISHED"
    with DatabaseConnection() as db:
        db.execute(
            "CREATE TABLE _schema_migrations "
            "(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        )
        migration_runner._model_definition_v1(db)
        db.execute("INSERT INTO _schema_migrations(version, name) VALUES (1, 'model_definition_v1')")
        db.execute(
            """INSERT INTO model_definition(
                id, model_id, model_name, vendor, ne_type, product, software_min, software_max,
                model_version, status, description, content_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "legacy-model",
                "LEGACY",
                "Legacy Model",
                "TEST_VENDOR",
                "TEST_NE_TYPE",
                "TEST_PRODUCT",
                "",
                "",
                "1.0.0",
                "PUBLISHED",
                "",
                json.dumps(raw),
                "2026-01-01T00:00:00+00:00",
                "2026-01-01T00:00:00+00:00",
            ),
        )

    migration_runner.run_migrations()
    migrated = model_repository.get_model("legacy-model")
    assert migrated["status"] == "ACTIVE"
    assert migrated["model"]["model_info"]["status"] == "ACTIVE"


def test_checked_in_example_model_is_valid():
    example = Path(__file__).parents[1] / "examples" / "test_ne_model.json"
    model = import_json(example.read_bytes())
    assert model.model_info.model_id == "TEST_NE_MODEL"
    assert {item.business_id for item in model.business_rules} == {
        "TEST_DATA_SERVICE",
        "TEST_POLICY_SERVICE",
    }


def test_model_template_downloads_are_editable_and_importable():
    with TestClient(app) as client:
        json_response = client.get("/api/models/template", params={"format": "json"})
        excel_response = client.get("/api/models/template", params={"format": "xlsx"})

    assert json_response.status_code == 200
    assert json_response.headers["content-disposition"].endswith('mml_model_template.json"')
    assert import_json(json_response.content).model_info.status == "INACTIVE"

    assert excel_response.status_code == 200
    assert excel_response.headers["content-disposition"].endswith('mml_model_template.xlsx"')
    workbook = load_workbook(io.BytesIO(excel_response.content))
    assert workbook.sheetnames == list(SHEETS)
    assert workbook["Model_Info"].freeze_panes == "B1"
    assert workbook["Model_Info"]["A1"].value == "model_id"
    assert workbook["Model_Info"]["B1"].value == "TEST_NE_MODEL"
    assert workbook["Model_Info"]["A2"].value == "model_name"
    assert workbook["Model_Info"]["B2"].value == "Test Network Element Model"
    for sheet_name, row_type, _ in TEMPLATE_SHEETS:
        headers = [item.name for item in fields(row_type)]
        assert set(FIELD_COMMENTS[sheet_name]) == set(headers)
        for index, header in enumerate(headers, start=1):
            cell = (
                workbook[sheet_name].cell(index, 1)
                if sheet_name == "Model_Info"
                else workbook[sheet_name].cell(1, index)
            )
            assert cell.value == header
            assert cell.comment is not None
            assert cell.comment.text == FIELD_COMMENTS[sheet_name][header]
    assert import_excel(excel_response.content).model_info.status == "INACTIVE"
