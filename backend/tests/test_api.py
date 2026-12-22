import io
import json
from unittest.mock import patch

from fastapi.testclient import TestClient
from openpyxl import Workbook

from app import __version__
from app.main import app
from app.mml_parser import parse_mml_text
from app.services import mml as mml_service


def test_health_and_openapi_are_available():
    with TestClient(app) as client:
        response = client.get("/api/health")
        assert response.status_code == 200
        assert response.json()["status"] == "ok"
        assert response.json()["version"] == __version__
        openapi = client.get("/openapi.json")
        assert openapi.status_code == 200
        assert openapi.json()["info"]["version"] == __version__


def test_static_assets_are_not_intercepted_by_spa_fallback(tmp_path, monkeypatch):
    javascript = tmp_path / "app.js"
    javascript.write_text("console.log('ok')", encoding="utf-8")
    monkeypatch.setattr("app.main.STATIC_DIR", tmp_path)

    from app.main import create_app

    with TestClient(create_app()) as client:
        response = client.get("/static/app.js")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/javascript")
    assert response.text == "console.log('ok')"


def test_import_rejects_missing_or_wrong_file_type():
    with TestClient(app) as client:
        response = client.post("/api/import-mml")
        assert response.status_code == 400
        assert response.json() == {"error": "未上传文件"}

        response = client.post("/api/import-mml", files={"file": ("data.pdf", b"test")})
        assert response.status_code == 400
        assert response.json() == {"error": "只支持 .mml、.txt、.csv 或 .xlsx 格式文件"}


def test_import_accepts_txt_files():
    expected = {"message": "导入成功"}
    with patch("app.api.routes.mml_service.import_configuration_stream", return_value=expected):
        with TestClient(app) as client:
            response = client.post(
                "/api/import-mml",
                files={"file": ("commands.TXT", b"SET CELL:ID=1;")},
            )
    assert response.status_code == 200
    assert response.json() == expected


def test_sgsnhost_addresses_survive_import_edit_and_export():
    addresses = [
        "202.70.92.176",
        "202.70.92.170",
        "202.70.92.173",
        "202.70.92.180",
        "202.70.92.183",
        "202.70.92.186",
    ]
    name = "rnc0015.mnc001.mcc429.gprs"
    address_list = "&".join(map(json.dumps, addresses))
    command = f'ADD SGSNHOST:NAME="{name}",IPADDR={address_list};\n' 'ADD SGSNHOST:NAME="single",IPADDR="192.0.2.1";'

    with TestClient(app) as client:
        imported = client.post("/api/import-mml", files={"file": ("sgsn.mml", command.encode())})
        assert imported.status_code == 200
        tables = client.get("/api/tables").json()["tables"]
        assert tables[0]["column_types"]["IPADDR"] == "array"

        configs = client.get(
            "/api/configs", params={"table_name": "SGSNHOST", "filters": json.dumps({"IPADDR": addresses[-1]})}
        ).json()["configs"]
        assert len(configs) == 1
        config = configs[0]
        assert config["config_data"] == {"NAME": name, "IPADDR": addresses}
        updated = client.put(
            f"/api/configs/{config['id']}",
            json={"table_name": "SGSNHOST", "config_data": {"NAME": name, "IPADDR": addresses[::-1]}},
        )
        assert updated.status_code == 200

        export = client.post("/api/export", json={"table_name": "SGSNHOST", "format": "mml"})
        assert export.status_code == 200
        values_by_name = {
            row["values"]["NAME"]: row["values"]["IPADDR"] for row in parse_mml_text(export.text)["SGSNHOST"]
        }
        assert values_by_name == {name: addresses[::-1], "single": "192.0.2.1"}


def test_import_csv_infers_scalar_types_and_preserves_leading_zero_strings():
    content = b"NUMBER,DECIMAL,CODE,ENABLED,NAME\n42,-2.5,001,true,Alpha\n"

    with TestClient(app) as client:
        response = client.post("/api/import-mml", files={"file": ("cells.csv", content)})
        configs = client.get("/api/configs", params={"table_name": "cells"})

    assert response.status_code == 200
    assert response.json()["total_count"] == 1
    assert configs.status_code == 200
    assert configs.json()["configs"][0]["config_data"] == {
        "CODE": "001",
        "DECIMAL": -2.5,
        "ENABLED": True,
        "NAME": "Alpha",
        "NUMBER": 42,
    }


def test_import_excel_preserves_native_cell_types_and_multiple_sheets():
    workbook = Workbook()
    cells = workbook.active
    cells.title = "CELL"
    cells.append(["NUMBER", "CODE", "NAME"])
    cells.append([42, "042", "Alpha"])
    users = workbook.create_sheet("USER PROFILE")
    users.append(["ID", "NAME"])
    users.append([7, "Admin"])
    content = io.BytesIO()
    workbook.save(content)
    workbook.close()

    with TestClient(app) as client:
        response = client.post(
            "/api/import-mml",
            files={"file": ("configs.xlsx", content.getvalue())},
        )
        cells_response = client.get("/api/configs", params={"table_name": "CELL"})
        users_response = client.get("/api/configs", params={"table_name": "USER PROFILE"})

    assert response.status_code == 200
    assert response.json()["total_count"] == 2
    assert response.json()["tables"] == ["CELL", "USER PROFILE"]
    assert cells_response.json()["configs"][0]["config_data"] == {
        "CODE": "042",
        "NAME": "Alpha",
        "NUMBER": 42,
    }
    assert users_response.json()["configs"][0]["config_data"] == {"ID": 7, "NAME": "Admin"}


def test_compare_keeps_existing_response_contract():
    expected = {"summary": {"added": 0, "removed": 0, "modified": 0, "unchanged": 1}, "tables": []}
    with patch("app.api.routes.mml_service.compare_mml_texts", return_value=expected):
        with TestClient(app) as client:
            response = client.post(
                "/api/compare-mml",
                files={
                    "baseline": ("base.txt", b"SET CELL:ID=1;"),
                    "target": ("target.mml", b"SET CELL:ID=1;"),
                },
            )
    assert response.status_code == 200
    assert response.json() == expected


def test_compare_persisted_configurations_endpoint():
    baseline = mml_service.import_mml_text("SET CELL:ID=1,POWER=40;", "baseline.mml")
    target = mml_service.import_mml_text("SET CELL:ID=1,POWER=42;", "target.mml")

    with TestClient(app) as client:
        response = client.post(
            "/api/compare-configurations",
            json={"baseline_id": baseline["snapshot"]["id"], "target_id": target["snapshot"]["id"]},
        )

    assert response.status_code == 200
    assert response.json()["summary"] == {"added": 0, "removed": 0, "modified": 1, "unchanged": 0}


def test_snapshot_list_and_activation_endpoints():
    first = mml_service.import_mml_text("SET FIRST:ID=1;", "first.mml")
    second = mml_service.import_mml_text("SET SECOND:ID=2;", "second.mml")
    with TestClient(app) as client:
        listed = client.get("/api/snapshots")
        assert listed.status_code == 200
        assert listed.json()["active_id"] == second["snapshot"]["id"]

        activated = client.post(f"/api/snapshots/{first['snapshot']['id']}/activate")
        assert activated.status_code == 200
        assert activated.json()["snapshot"]["name"] == "first.mml"


def test_create_empty_configuration_endpoint():
    with TestClient(app) as client:
        response = client.post("/api/snapshots", json={"name": "Manual Config"})
        listed = client.get("/api/snapshots")
        tables = client.get("/api/tables")

    assert response.status_code == 201
    assert response.json()["snapshot"]["name"] == "Manual Config"
    assert response.json()["total_count"] == 0
    assert listed.json()["active_id"] == response.json()["snapshot"]["id"]
    assert tables.json()["tables"] == []


def test_configuration_name_can_be_changed():
    created = mml_service.import_mml_text("SET CELL:ID=1;", "original.mml")

    with TestClient(app) as client:
        renamed = client.put(
            f"/api/snapshots/{created['snapshot']['id']}",
            json={"name": "renamed configuration"},
        )
        listed = client.get("/api/snapshots")

    assert renamed.status_code == 200
    assert renamed.json()["snapshot"]["name"] == "renamed configuration"
    assert next(item for item in listed.json()["snapshots"] if item["id"] == created["snapshot"]["id"])["name"] == (
        "renamed configuration"
    )


def test_configuration_name_change_validates_input_and_missing_snapshot():
    created = mml_service.create_configuration("Original")

    with TestClient(app) as client:
        empty = client.put(f"/api/snapshots/{created['snapshot']['id']}", json={"name": "  "})
        missing = client.put("/api/snapshots/not-found", json={"name": "Valid"})

    assert empty.status_code == 400
    assert empty.json() == {"error": "配置名称不能为空"}
    assert missing.status_code == 404
    assert missing.json() == {"error": "配置不存在"}


def test_create_and_delete_table_endpoints():
    mml_service.import_mml_text("SET EXISTING:ID=1;", "tables.mml")

    with TestClient(app) as client:
        created = client.post(
            "/api/tables",
            json={
                "table_name": "NEW TABLE",
                "columns": ["ID", "NAME"],
                "column_types": {"ID": "integer", "NAME": "string"},
            },
        )
        listed = client.get("/api/tables")
        deleted = client.post("/api/tables/delete", json={"table_name": "NEW TABLE"})

    assert created.status_code == 201
    assert created.json()["table"] == {
        "table_name": "NEW TABLE",
        "columns": ["ID", "NAME"],
        "column_types": {"ID": "integer", "NAME": "string"},
        "count": 0,
    }
    assert "NEW TABLE" in {table["table_name"] for table in listed.json()["tables"]}
    assert deleted.status_code == 200
    assert deleted.json()["table_name"] == "NEW TABLE"


def test_update_table_properties_endpoint():
    mml_service.create_configuration("API Editable")
    mml_service.create_table("ORIGINAL", ["ID"], {"ID": "string"})
    mml_service.add_config("ORIGINAL", {"ID": "9"})

    with TestClient(app) as client:
        response = client.put(
            "/api/tables",
            json={
                "original_table_name": "ORIGINAL",
                "table_name": "RENAMED",
                "columns": ["NUMBER"],
                "column_types": {"NUMBER": "integer"},
                "column_mapping": {"NUMBER": "ID"},
            },
        )

    assert response.status_code == 200
    assert response.json()["table"] == {
        "table_name": "RENAMED",
        "columns": ["NUMBER"],
        "column_types": {"NUMBER": "integer"},
        "count": 1,
    }
    assert mml_service.get_configs("RENAMED")["configs"][0]["config_data"] == {"NUMBER": 9}


def test_delete_snapshot_endpoint_removes_complete_configuration():
    imported = mml_service.import_mml_text("SET DELETE_ME:ID=1;", "delete-me.mml")
    with TestClient(app) as client:
        response = client.delete(f"/api/snapshots/{imported['snapshot']['id']}")

    assert response.status_code == 200
    assert response.json()["deleted"]["name"] == "delete-me.mml"
    assert imported["snapshot"]["id"] not in {item["id"] for item in mml_service.get_snapshots()["snapshots"]}


def test_post_delete_snapshot_endpoint_for_restricted_http_environments():
    imported = mml_service.import_mml_text("SET DELETE_POST:ID=1;", "delete-post.mml")
    with TestClient(app) as client:
        response = client.post(f"/api/snapshots/{imported['snapshot']['id']}/delete")

    assert response.status_code == 200
    assert response.json()["deleted"]["name"] == "delete-post.mml"


def test_export_endpoint_downloads_selected_csv():
    mml_service.import_mml_text("SET CELL:ID=1,NAME=Alpha; SET CELL:ID=2,NAME=Beta;", "cells.mml")
    selected = mml_service.get_configs("CELL", page_size=20)["configs"][0]

    with TestClient(app) as client:
        response = client.post(
            "/api/export",
            json={"format": "csv", "table_name": "CELL", "ids": [selected["id"]]},
        )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "filename*=UTF-8''CELL_selected_" in response.headers["content-disposition"]
    assert response.headers["x-export-count"] == "1"
    assert "Alpha" in response.content.decode("utf-8-sig")


def test_export_endpoint_can_download_non_active_snapshot_without_switching():
    selected = mml_service.import_mml_text("SET FIRST:ID=1,NAME=Selected;", "selected.mml")
    active = mml_service.import_mml_text("SET SECOND:ID=2,NAME=Active;", "active.mml")

    with TestClient(app) as client:
        response = client.post(
            "/api/export",
            json={"format": "mml", "snapshot_id": selected["snapshot"]["id"]},
        )
        listed = client.get("/api/snapshots")

    content = response.content.decode("utf-8-sig")
    assert response.status_code == 200
    assert "Selected" in content
    assert "Active" not in content
    assert listed.json()["active_id"] == active["snapshot"]["id"]


def test_export_endpoint_rejects_unknown_format():
    with TestClient(app) as client:
        response = client.post("/api/export", json={"format": "pdf"})

    assert response.status_code == 400
    assert "只支持" in response.json()["error"]


def test_configs_reject_malformed_filters():
    with TestClient(app) as client:
        response = client.get("/api/configs", params={"table_name": "CELL", "filters": "not-json"})

    assert response.status_code == 400
    assert response.json() == {"error": "筛选条件格式无效"}
