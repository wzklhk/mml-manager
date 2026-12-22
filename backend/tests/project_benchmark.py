"""Reproducible synthetic directory import, RSS and SQLite pagination benchmark."""

import json
import platform
import sqlite3
import sys
import tempfile
from pathlib import Path
from time import perf_counter
from app.repositories import sqlite
from app.repositories.archive import Reader, snapshot, restore, encode


def peak():
    if sys.platform == "win32":
        import ctypes as c

        class Counters(c.Structure):
            _fields_ = [("cb", c.c_uint32), ("faults", c.c_uint32), ("peak", c.c_size_t), ("rest", c.c_size_t * 7)]

        info = Counters()
        assert c.windll.psapi.GetProcessMemoryInfo(c.c_void_p(-1), c.byref(info), c.sizeof(info))
        return info.peak
    import resource

    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)


def benchmark(root, n):
    sqlite._DB_PATH = str(root / "source.db")
    from app.services.projects import prepare

    prepare(sqlite.get_db_path())
    sqlite.insert_snapshot_stream(
        "s",
        "sample",
        "NE",
        "2026-01-01T00:00:00Z",
        ({"table": "CELL", "cmd_type": "ADD", "values": {"CODE": f"0{i}", "VALUE": i}} for i in range(n)),
    )
    project = root / "demo"
    with sqlite.DatabaseConnection() as db:
        entry = snapshot(db, project, "3b39a2aa-ca54-41eb-8284-7e004345c084", "demo")
    (project / "demo.mmlproj").write_bytes(encode(entry))
    size = sum(f.stat().st_size for f in project.rglob("*") if f.is_file())
    sqlite._DB_PATH = str(root / "target.db")
    start = perf_counter()
    prepare(sqlite.get_db_path())
    with sqlite.DatabaseConnection() as db:
        restore(db, Reader(project))
    elapsed = perf_counter() - start
    times = []
    for page in [1, n // 40]:
        start = perf_counter()
        rows, total = sqlite.query_snapshot_rows("s", "CELL", page, 20, None, "asc")
        times.append(round(1000 * (perf_counter() - start), 3))
        assert total == n and len(rows) == 20
    with sqlite.DatabaseConnection() as db:
        plan = db.execute(
            "EXPLAIN QUERY PLAN SELECT id,cmd_type,values_json FROM _mml_snapshot_rows WHERE snapshot_id=? AND table_name=? ORDER BY id LIMIT ? OFFSET ?",
            ("s", "CELL", 20, n // 2),
        ).fetchall()
    print(
        json.dumps(
            dict(
                host=platform.platform(),
                arch=platform.machine(),
                python=platform.python_version(),
                sqlite=sqlite3.sqlite_version,
                rows=n,
                bytes=size,
                seconds=round(elapsed, 4),
                peakRSS=peak(),
                firstAndMiddleMs=times,
                plan=[p[3] for p in plan],
            )
        )
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        benchmark(Path(tmp), int(sys.argv[1]))
