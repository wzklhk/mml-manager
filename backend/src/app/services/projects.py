"""One active workspace per server process, with durable per-project working copies."""

import os
import tempfile
import zipfile
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import UUID, uuid4

from ..repositories import sqlite as repo
from ..repositories.archive import Reader, atomic, decode, encode, require, restore, safe, snapshot, token
from ..migrations import run_migrations
from .memory_store import store


def prepare(path):
    repo.init_snapshot_schema(path)
    run_migrations(path)
    with repo.DatabaseConnection(path) as db:
        db.execute("CREATE TABLE IF NOT EXISTS project_state (id INTEGER PRIMARY KEY, baseline TEXT, dirty INTEGER)")
        db.execute("INSERT OR IGNORE INTO project_state VALUES(1,NULL,1)")
        for table in ("_mml_snapshots", "_mml_snapshot_tables", "_mml_snapshot_rows", "_mml_state", "model_definition"):
            for op in ("INSERT", "UPDATE", "DELETE"):
                db.execute(
                    f"""CREATE TRIGGER IF NOT EXISTS dirty_{table}_{op} AFTER {op} ON {table}
                           WHEN (SELECT dirty FROM project_state WHERE id=1)=0
                           BEGIN UPDATE project_state SET dirty=1 WHERE id=1; END"""
                )


def identity(entry):
    if not entry:
        return None
    return entry["revision"] + ":" + entry["catalogSha256"]


def state(path):
    with repo.DatabaseConnection(path) as db:
        return db.execute("SELECT baseline,dirty FROM project_state WHERE id=1").fetchone()


@contextmanager
def exclusive(path):
    with path.open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise ValueError("Project locked by another writer") from exc
        yield


def verify(reader):
    for s in reader.catalog["snapshots"]:
        for t in s["tables"].values():
            for _ in reader.rows(t):
                pass
    for ref in reader.catalog["models"]:
        reader.model(ref)
    for ref in reader.catalog.get("resources", []):
        reader.binary(ref)


class Projects:
    def __init__(self):
        self.default = Path(repo.get_db_path()).resolve()
        self.root = self.default.parent / "projects"
        self.root.mkdir(exist_ok=True)
        self.work = safe(self.root, ".work")
        self.work.mkdir(exist_ok=True)
        self.registry = safe(self.work, "registry.json")
        self.lease = exclusive(safe(self.work, "server.lock"))
        self.lease.__enter__()
        try:
            if self.registry.exists():
                data = decode(self.registry.read_bytes())
                self.items = data["items"]
                self.current = data["active"]
            else:
                self.current = str(uuid4())
                self.items = {self.current: dict(name="Default", slot="default")}
                prepare(self.default)
                self.record(self.current, self.items)
            self.activate(self.current)
        except Exception:
            self.close()
            raise

    def close(self):
        repo._DB_PATH = str(self.default)
        store._cache.invalidate()
        self.lease.__exit__(None, None, None)

    def path(self, item):
        slot = token(item["slot"])
        return self.default if slot == "default" else safe(self.work, slot + ".db")

    def record(self, pid, items):
        atomic(self.registry, encode(dict(active=pid, items=items)))
        self.current, self.items = pid, items
        self.session = uuid4().hex
        repo._DB_PATH = str(self.path(items[pid]))
        store._cache.invalidate()

    def activate(self, pid):
        require(pid in self.items and str(UUID(pid)) == pid, "Unknown project")
        path = self.path(self.items[pid])
        require(path.is_file(), "Working copy missing")
        prepare(path)
        self.record(pid, self.items)
        return self.status()

    def status(self):
        item = self.items[self.current]
        baseline, dirty = state(self.path(item))
        recent = [dict(projectId=k, name=v["name"]) for k, v in self.items.items()]
        return dict(
            projectId=self.current,
            name=item["name"],
            session=self.session,
            local=bool(dirty),
            revision=baseline,
            recent=recent[::-1],
        )

    def create(self, name, reader=None, copy=False, reload=False):
        entry = reader and reader.entry
        pid = entry["projectId"] if entry else str(uuid4())
        if entry:
            name = entry["name"]
        require(isinstance(name, str) and name.strip() and len(name) <= 128, "Invalid project name")
        if pid in self.items:
            previous = self.path(self.items[pid])
            baseline, dirty = state(previous)
            if baseline == identity(entry) and not reload:
                verify(reader)
                return self.activate(pid)
            if dirty and not reload:
                raise ValueError("Conflict: keep local copy or Save As before reloading")
        item = dict(name=name, slot=uuid4().hex)
        path = self.path(item)
        # Reserve an exclusive slot. An incomplete import never becomes an active database.
        path.touch(exist_ok=False)
        try:
            if copy:
                with repo.DatabaseConnection() as src, repo.DatabaseConnection(path) as dst:
                    src.backup(dst)
            prepare(path)
            with repo.DatabaseConnection(path) as db:
                if reader:
                    restore(db, reader)
                db.execute("UPDATE project_state SET baseline=?,dirty=?", (identity(entry), int(not entry)))
            if copy:
                self.write(pid, item)
            self.record(pid, {**self.items, pid: item})
        except Exception:
            if self.items.get(pid) != item:
                path.unlink(missing_ok=True)
            raise
        return self.status()

    def open(self, pid, reload=False):
        require(str(UUID(pid)) == pid, "Invalid project ID")
        with closing(Reader(safe(self.root, pid))) as reader:
            require(reader.entry["projectId"] == pid, "Project ID mismatch")
            return self.create("", reader, reload=reload)

    def write(self, pid, item):
        root = safe(self.root, pid)
        root.mkdir(exist_ok=True)
        path = self.path(item)
        with exclusive(safe(root, ".writer.lock")):
            entries = list(root.glob("*.mmlproj"))
            target = safe(root, "project.mmlproj")
            previous = None
            if entries:
                old = Reader(root)
                target = safe(root, old.filename)
                previous = target.read_bytes()
                require(
                    old.entry["projectId"] == pid and identity(old.entry) == state(path)[0],
                    "Conflict: external change, use Save As",
                )
            with repo.DatabaseConnection(path) as db:
                entry = snapshot(db, root, pid, item["name"])
            # Validate the candidate on disk before publishing the only entry.
            pending = safe(root, uuid4().hex + ".pending")
            atomic(pending, encode(entry))
            try:
                verify(Reader(root, pending=pending.name))
                require((target.read_bytes() if target.exists() else None) == previous, "Conflict: external change")
                if previous:
                    atomic(safe(root, "previous.bak"), previous)
                os.replace(pending, target)
            finally:
                pending.unlink(missing_ok=True)
            with repo.DatabaseConnection(path) as db:
                db.execute("UPDATE project_state SET baseline=?,dirty=0", (identity(entry),))

    def save(self):
        self.write(self.current, self.items[self.current])
        return self.status()

    @contextmanager
    def export(self):
        with tempfile.TemporaryDirectory(dir=self.work) as tmp:
            root = Path(tmp)
            with repo.DatabaseConnection() as db:
                entry = snapshot(db, root, self.current, self.items[self.current]["name"])
            atomic(root / "project.mmlproj", encode(entry))
            reader = Reader(root)
            verify(reader)
            pack = root / "project.mmlpack"
            with zipfile.ZipFile(pack, "w", compression=zipfile.ZIP_STORED) as out:
                for name in sorted(reader.used):
                    out.write(root / name, name)
            yield pack
