"""Regenerate only synthetic examples in shared/projects."""

from pathlib import Path
import io
import json
from tempfile import TemporaryDirectory
from app.domain.model import NetworkElementModel
from app.repositories import sqlite
from app.repositories.archive import Reader, restore, snapshot, encode
from app.migrations import run_migrations

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "shared/projects"


def fixture():
    time = "2026-01-01T00:00:00Z"
    model = NetworkElementModel.from_dict(
        json.loads((ROOT / "backend/examples/test_ne_model.json").read_bytes())
    ).to_dict()
    model["model_info"]["status"] = "ACTIVE"
    rec = dict(id="demo-model", model=model, **model["model_info"], created_at=time, updated_at=time)
    types = dict(NAME="string", ID="integer", FLAG="boolean", LIST="array", RATE="decimal", EMPTY="string")
    table = dict(
        table_name="CELL",
        columns=list(types),
        column_types=types,
        rows=[
            dict(
                id=7,
                cmd_type="ADD",
                values=dict(NAME="001中文", ID=4, FLAG=False, LIST=["01", True, None, 2], RATE=0.125, EMPTY=None),
            )
        ],
    )
    empty = dict(table, table_name="EMPTY", rows=[])
    snapshots = [
        dict(id="a", name="甲", network_element="NE", loaded_at=time, tables=dict(CELL=table, EMPTY=empty)),
        dict(id="b", name="乙", network_element="NE", loaded_at=time, tables={}),
    ]
    return dict(format="mml-manager", version=1, nextId=42, active_id="a", snapshots=snapshots, models=[rec])


if __name__ == "__main__":
    sample = SAMPLE / "Demo"
    sample.mkdir(parents=True, exist_ok=True)
    raw = encode(fixture())
    (SAMPLE / "v1.mmlproj").write_bytes(raw)
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "sample.db"
        sqlite.init_snapshot_schema(path)
        run_migrations(path)
        with sqlite.DatabaseConnection(path) as db:
            restore(db, Reader(io.BytesIO(raw)))
        with sqlite.DatabaseConnection(path) as db:
            entry = snapshot(db, sample, "3b39a2aa-ca54-41eb-8284-7e004345c084", "示例")
        (sample / "Demo.mmlproj").write_bytes(encode(entry))
