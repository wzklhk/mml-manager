import io
import json
import shutil
import subprocess
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient
from app.main import app
from app.repositories import sqlite
from app.repositories.archive import Reader
from tests.project_sample import SAMPLE, ROOT, fixture


def upload(client, raw, reload=False):
    return client.post("/api/projects/import", files={"file": ("test.mmlpack", raw)}, params={"reload": reload})


def post(client, action, **kw):
    response = client.post("/api/projects/" + action, json=kw)
    assert response.status_code == 200, response.text[:200]
    return response.json()


def bridge(source, dest, action):
    subprocess.run(
        ["node", str(ROOT / "frontend/tests/project-bridge.mjs"), str(source), str(dest), action], check=True
    )


def test_cross_runtime(tmp_path):
    legacy = SAMPLE / "v1.mmlproj"
    original = legacy.read_bytes()
    server, worker = tmp_path / "server.mmlpack", tmp_path / "worker.mmlpack"
    with TestClient(app) as client:
        assert upload(client, original).status_code == 200
        with sqlite.DatabaseConnection() as db:
            db.execute("INSERT INTO project_resources VALUES('demo',?)", (b"synthetic",))
        server.write_bytes(client.post("/api/projects/export").content)
        bridge(server, worker, "edit")
        assert upload(client, worker.read_bytes()).status_code == 409
        assert upload(client, worker.read_bytes(), True).status_code == 200
        data = client.get("/api/snapshots").json()
        assert data["active_id"] == "a" and next(s for s in data["snapshots"] if s["id"] == "a")["name"] == "Worker"
        with Reader(io.BytesIO(server.read_bytes())).zip as archive:
            entry = json.loads(archive.read("project.mmlproj"))
            first = json.loads(archive.read(entry["catalog"]))["snapshots"][0]["tables"]["CELL"]["table_id"]
        with sqlite.DatabaseConnection() as db:
            assert db.execute("SELECT content FROM project_resources WHERE id='demo'").fetchone()[0] == b"synthetic"
            assert (
                db.execute("SELECT table_id FROM _mml_snapshot_tables WHERE table_name='CELL'").fetchone()[0] == first
            )
        bridge(legacy, worker, "convert")
        assert upload(client, worker.read_bytes()).status_code == 200
        assert client.put("/api/snapshots/a", json={"name": "Server"}).status_code == 200
        server.write_bytes(client.post("/api/projects/export").content)
        bridge(server, worker, "check")
    assert legacy.read_bytes() == original


def test_directory_reuse_recovery_conflict_and_isolation(tmp_path):
    with TestClient(app) as client:
        manager = app.state.projects
        demo = SAMPLE / "Demo"
        pid = json.loads((demo / "Demo.mmlproj").read_bytes())["projectId"]
        moved = manager.root / pid
        shutil.copytree(demo, moved)
        status = post(client, "open", projectId=pid)
        db = sqlite.get_db_path()
        with patch("app.services.projects.restore", side_effect=AssertionError("reimport")):
            post(client, "open", projectId=pid)
        assert sqlite.get_db_path() == db
        assert client.get("/api/configs/7?table_name=CELL").json()["config_data"]["NAME"] == "001中文"
        assert upload(client, (SAMPLE / "v1.mmlproj").read_bytes()).status_code == 200
        assert sqlite.get_db_path() != db
        assert client.delete("/api/configs/7?table_name=CELL").status_code == 200
        assert client.get("/api/configs/7?table_name=CELL").status_code == 404
        post(client, "activate", projectId=pid)
        assert client.get("/api/configs/7?table_name=CELL").status_code == 200
        assert (
            client.post(
                "/api/snapshots", headers={"X-MML-Session": status["session"]}, json={"name": "stale"}
            ).status_code
            == 409
        )
        post(client, "save")
        saved = (moved / "Demo.mmlproj").read_bytes()
        assert (moved / "previous.bak").exists()
        with patch("app.services.projects.snapshot", side_effect=OSError("disk full")):
            assert client.post("/api/projects/save", json={}).status_code == 400
        assert (moved / "Demo.mmlproj").read_bytes() == saved
        client.put("/api/snapshots/a", json={"name": "newer"})
        (moved / "Demo.mmlproj").write_bytes((demo / "Demo.mmlproj").read_bytes())
        assert client.post("/api/projects/save", json={}).status_code == 409
        assert client.post("/api/projects/open", json={"projectId": pid}).status_code == 409
    with TestClient(app) as client:
        assert client.get("/api/projects").json()["local"]
        assert "newer" in client.get("/api/snapshots").text
        assert post(client, "save-as", name="copy")["projectId"] != pid


def test_corrupt_inputs_preserve_session():
    with TestClient(app) as client:
        current = client.get("/api/projects").json()
        corrupt = fixture()
        corrupt["snapshots"][0]["tables"]["CELL"]["rows"] *= 2
        for raw in [
            b"PKbad",
            b'{"version":7,"format":"mml-manager"}',
            json.dumps(corrupt).encode(),
            (SAMPLE / "Demo/Demo.mmlproj").read_bytes(),
            (SAMPLE / "v1.mmlproj").read_bytes().replace(b"0.125", b"0.1234567890123456789"),
        ]:
            assert upload(client, raw).status_code == 400
        for mode in ("missing", "damage", "traversal", "extra", "bomb"):
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as pack:
                root = SAMPLE / "Demo"
                for file in root.rglob("*"):
                    if not file.is_file():
                        continue
                    raw = file.read_bytes()
                    if file.suffix == ".ndjson":
                        if mode == "missing":
                            continue
                        if mode == "damage":
                            raw = raw.replace(b"001", b"011")
                    if mode == "traversal" and file.suffix == ".mmlproj":
                        raw = raw.replace(b"revisions/", b"../")
                    pack.writestr(file.relative_to(root).as_posix(), raw)
                if mode == "extra":
                    pack.writestr("../escape", b"x")
                if mode == "bomb":
                    pack.writestr("bomb", b"x" * 100000)
            assert upload(client, buffer.getvalue()).status_code == 400
        assert client.get("/api/projects").json() == current


def test_old_table_backup(tmp_path):
    path = tmp_path / "old.db"
    with sqlite.DatabaseConnection(path) as db:
        db.execute(
            "CREATE TABLE _mml_snapshot_tables(snapshot_id TEXT,table_name TEXT,PRIMARY KEY(snapshot_id,table_name))"
        )
        db.execute("INSERT INTO _mml_snapshot_tables VALUES('s','t')")
    sqlite.init_snapshot_schema(path)
    with sqlite.DatabaseConnection(next(tmp_path.glob("old.db.*.bak"))) as db:
        assert tuple(db.execute("SELECT * FROM _mml_snapshot_tables").fetchone()) == ("s", "t")
