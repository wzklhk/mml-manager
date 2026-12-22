import json
import os
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app
from app.mml_parser import parse_mml_text
from app.services.memory_store import store


def test_batch_import_and_delete_roll_back_and_survive_restart():
    first = ("files", ("cells.mml", b"SET CELL:ID=1;SET CELL:ID=2;"))
    with TestClient(app) as client:
        bad = client.post("/api/import-batch", files=[first, ("files", ("bad.txt", b"incomplete"))])
        assert bad.status_code == 400
        assert client.get("/api/snapshots").json()["snapshots"] == []
        result = client.post("/api/import-batch", files=[("files", ("test.csv", b"ID\n3")), first])
        assert result.status_code == 200
        assert len(result.json()) == 2
        rows = client.get("/api/configs", params={"table_name": "CELL"}).json()["configs"]
        failed = client.post("/api/configs/batch-delete", json={"table_name": "CELL", "ids": [rows[0]["id"], -1]})
        assert failed.status_code == 404
    store._cache.invalidate()
    with TestClient(app) as client:
        assert client.get("/api/configs", params={"table_name": "CELL"}).json()["configs"] == rows


def test_cli_json_roundtrip(tmp_path):
    source = Path(__file__).parent / "fixtures" / "test_sample.mml"
    exported = tmp_path / "converted.json"
    restored = tmp_path / "restored.mml"
    env = {**os.environ, "PYTHONIOENCODING": "cp1252"}
    for module, input_file, output in (("to_json", source, exported), ("to_mml", exported, restored)):
        subprocess.run(
            [sys.executable, "-m", "app.cli." + module, str(input_file), "-o", str(output)],
            check=True,
            env=env,
        )
    assert json.loads(exported.read_text("utf-8-sig"))
    original = parse_mml_text(source.read_text("utf-8-sig"))
    result = parse_mml_text(restored.read_text("utf-8-sig"))
    assert {k: len(v) for k, v in result.items()} == {k: len(v) for k, v in original.items()}
