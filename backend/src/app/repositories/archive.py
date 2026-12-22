"""Portable project data. ZIP entries are read by exact name, never extracted."""

import hashlib
import json
import math
import os
import re
import stat
import struct
import zipfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4

from ..domain.model import NetworkElementModel
from ..services.model_validation import validate_model

MIB = 1024**2
TOTAL, SINGLE, LINE, INDEX = 16 * 1024 * MIB, 4 * 1024 * MIB, 4 * MIB, 16 * MIB
TYPES = {"integer", "string", "boolean", "decimal", "array"}
MODEL_FIELDS = "id model_id model_name vendor ne_type product software_min software_max model_version status description created_at updated_at".split()


def require(ok, reason="Invalid project metadata"):
    if not ok:
        raise ValueError(reason)


def number(raw):
    value = float(raw)
    require(
        math.isfinite(value) and abs(value) <= 9007199254740991 and Decimal(str(value)) == Decimal(raw),
        "Unsafe numeric precision; encode as string",
    )
    return int(raw) if re.fullmatch(r"-?\d+", raw) else value


def unique_fields(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON field")
    return result


def decode(raw):
    return json.loads(
        raw.decode("utf-8"),
        parse_int=number,
        parse_float=number,
        parse_constant=number,
        object_pairs_hook=unique_fields,
    )


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def token(value):
    require(isinstance(value, str) and re.fullmatch("[a-z0-9_-]{1,64}", value), "Unsafe internal ID")
    return value


def key(value):
    return isinstance(value, str) and value.strip() and value not in ("__proto__", "prototype", "constructor")


def safe(root, name):
    path = root
    require(not root.is_symlink() and root.resolve() == root.absolute(), "Unsafe root")
    for part in name.split("/"):
        require(re.fullmatch(r"[\w.-]+", part) and part not in (".", ".."), "Unsafe path")
        path = path / part
        require(not path.is_symlink() and path.resolve() == path.absolute(), "Unsafe link")
        if path.exists() and path.is_file():
            require(path.stat().st_nlink == 1, "Unsafe hardlink")
    return path


def atomic(path, content):
    tmp = path.with_name(uuid4().hex + ".tmp")
    with tmp.open("xb") as out:
        out.write(content)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)


class Reader:
    def __init__(self, source, *, pending=None):
        self.zip = None
        self.names = set()
        self.used = set()
        self.total = 0
        if isinstance(source, Path):
            self.root = source
            entries = [pending] if pending else [item.name for item in source.glob("*.mmlproj")]
        elif zipfile.is_zipfile(source):
            # Bound the central directory before ZipFile allocates one object per member.
            source.seek(-22, 2)
            magic, disk, start_disk, local, count, central, offset, comment = struct.unpack("<4s4H2LH", source.read(22))
            require(
                magic == b"PK\x05\x06"
                and disk == start_disk == comment == 0
                and local == count
                and count <= 50000
                and central <= INDEX,
                "Invalid ZIP directory or budget exceeded",
            )
            self.zip = zipfile.ZipFile(source)
            try:
                entries = []
                size = 0
                require(len(self.zip.infolist()) == count, "Invalid ZIP entry count")
                for item in self.zip.infolist():
                    name = item.filename
                    require(
                        item.orig_filename == name
                        and not stat.S_ISLNK(item.external_attr >> 16)
                        and item.compress_type in (0, 8)
                        and not item.flag_bits & 1
                        and name not in self.names,
                        "Duplicate or unsafe ZIP entry",
                    )
                    self.names.add(name)
                    size += item.file_size
                    require(
                        item.file_size <= SINGLE
                        and item.file_size <= max(1, item.compress_size) * 200
                        and size <= TOTAL
                        and len(self.names) <= 50000,
                        "ZIP budget exceeded",
                    )
                    if re.fullmatch(r"[^/\\:\x00-\x1f]+\.mmlproj", name):
                        entries.append(name)
                self.start(entries)
            except Exception:
                self.close()
                raise
            return
        else:
            source.seek(0)
            raw = source.read(256 * MIB + 1)
            require(len(raw) <= 256 * MIB, "v1 exceeds 256 MiB")
            self.catalog = decode(raw)
            require(self.catalog.get("format") == "mml-manager", "Invalid format")
            require(self.catalog.get("version") != 2, "Select the entire project directory or .mmlpack")
            require(type(self.catalog.get("version")) is int and self.catalog["version"] == 1, "Unsupported version")
            self.entry = None
            return
        self.start(entries)

    def start(self, entries):
        require(len(entries) == 1, "Expected one project entry")
        self.filename = entries[0]
        raw = self.read(entries[0], MIB)
        self.entry = e = decode(raw)
        require(
            e["format"] == "mml-manager" and type(e["version"]) is int and e["version"] == 2,
            "Unsupported project version",
        )
        require(str(UUID(e["projectId"])) == e["projectId"] and key(e["name"]) and len(e["name"]) <= 128)
        self.base = "revisions/" + token(e["revision"]) + "/"
        require(e["catalog"] == self.base + "catalog.json", "Invalid catalog path")
        raw = self.read(e["catalog"], INDEX)
        require(digest(raw) == e["catalogSha256"], "Catalog checksum mismatch")
        self.catalog = decode(raw)
        for s in self.catalog["snapshots"]:
            for ref in s["tables"].values():
                require(type(ref["count"]) is int and ref["count"] >= 0, "Invalid row count")
                self.reference(ref, "tables/" + token(ref["table_id"]) + ".ndjson")
        for ref in self.catalog["models"]:
            self.reference(ref, "models/" + token(ref["fileId"]) + ".json")
        for ref in self.catalog.get("resources", []):
            self.reference(ref, "resources/" + token(ref["id"]) + ".bin")
            require(ref["size"] <= INDEX, "Resource too large")
        require(not self.zip or self.used == self.names, "Unreferenced ZIP member")

    def reference(self, ref, suffix):
        require(ref["path"] == self.base + suffix, "Invalid reference path")
        require(type(ref["size"]) is int and self.reserve(ref["path"], SINGLE) == ref["size"], "Size mismatch")
        require(re.fullmatch("[0-9a-f]{64}", ref["sha256"]), "Invalid digest")

    def reserve(self, path, limit):
        require(path not in self.used, "Duplicate reference")
        self.used.add(path)
        if self.zip:
            require(path in self.names, "Missing " + path)
            size = self.zip.getinfo(path).file_size
        else:
            file = safe(self.root, path)
            require(file.is_file(), "Missing " + path)
            size = file.stat().st_size
        self.total += size
        require(size <= limit and self.total <= TOTAL and len(self.used) <= 50000, "Project exceeds resource limits")
        return size

    def stream(self, path):
        return self.zip.open(path) if self.zip else safe(self.root, path).open("rb")

    def read(self, path, limit):
        self.reserve(path, limit)
        with self.stream(path) as source:
            return source.read(limit + 1)

    def rows(self, t):
        if not self.entry:
            require(isinstance(t["rows"], list))
            yield from t["rows"]
            return
        h = hashlib.sha256()
        count = 0
        with self.stream(t["path"]) as source:
            while line := source.readline(LINE + 1):
                count += 1
                require(len(line) <= LINE, "Row too long")
                h.update(line)
                try:
                    yield decode(line)
                except ValueError as exc:
                    raise ValueError(f'{t["path"]} line {count}: {exc}') from exc
        require(count == t["count"] and h.hexdigest() == t["sha256"], "Row count or checksum mismatch: " + t["path"])

    def binary(self, ref):
        require(ref["size"] <= INDEX, "Resource too large")
        with self.stream(ref["path"]) as source:
            raw = source.read(INDEX + 1)
        require(digest(raw) == ref["sha256"], "Checksum mismatch: " + ref["path"])
        return raw

    def model(self, ref):
        if not self.entry:
            return ref
        record = decode(self.binary(ref))
        require(all(record[k] == ref[k] for k in ("id", "status")), "Model reference mismatch")
        return record

    def close(self):
        if self.zip:
            self.zip.close()


def scalar(v):
    return v is None or isinstance(v, (str, bool, int, float))


def valid_value(v):
    return scalar(v) or isinstance(v, list) and len(v) >= 2 and all(map(scalar, v))


def timestamp(value):
    datetime.fromisoformat(value.replace("Z", "+00:00"))


def restore(db, reader):
    c = reader.catalog
    n = c["nextId"]
    require(type(n) is int and n > 0 and isinstance(c["snapshots"], list) and isinstance(c["models"], list))
    ids = set()
    for s in c["snapshots"]:
        sid = s["id"]
        require(key(sid) and sid not in ids, "Duplicate or invalid snapshot ID")
        ids.add(sid)
        timestamp(s["loaded_at"])
        require(
            key(s["name"])
            and s["name"] == s["name"].strip()
            and len(s["name"]) <= 128
            and not re.search(r"[\r\n]", s["name"])
            and isinstance(s["network_element"], str)
        )
        db.execute(
            "INSERT INTO _mml_snapshots VALUES (?,?,?,?)", (sid, s["name"], s["network_element"], s["loaded_at"])
        )
        for name, t in s["tables"].items():
            cols, types = t["columns"], t["column_types"]
            require(
                key(name)
                and name == t["table_name"]
                and isinstance(cols, list)
                and cols
                and all(map(key, cols))
                and len(set(cols)) == len(cols)
                and set(cols) == set(types)
                and set(types.values()) <= TYPES,
                "Invalid table or columns",
            )
            tid = t["table_id"] if reader.entry else uuid4().hex
            db.execute(
                """INSERT INTO _mml_snapshot_tables(snapshot_id,table_name,table_id,columns_json,column_types_json,type_inference_version)
                        VALUES(?,?,?,?,?,1)""",
                (sid, name, tid, json.dumps(cols), json.dumps(types)),
            )
            count = 0
            batch = []
            sql = "INSERT INTO _mml_snapshot_rows(id,snapshot_id,table_name,cmd_type,values_json) VALUES(?,?,?,?,?)"
            for count, row in enumerate(reader.rows(t), 1):
                v = row["values"]
                require(
                    type(row["id"]) is int
                    and 0 < row["id"] < n
                    and row["cmd_type"] in ("ADD", "SET")
                    and isinstance(v, dict)
                    and v.keys() <= types.keys()
                    and all(map(valid_value, v.values())),
                    f"Invalid row {count}",
                )
                batch.append((row["id"], sid, name, row["cmd_type"], encode(v).decode()))
                if len(batch) >= 500:
                    db.executemany(sql, batch)
                    batch.clear()
            db.executemany(sql, batch)
            db.execute(
                "UPDATE _mml_snapshot_tables SET row_count=? WHERE snapshot_id=? AND table_name=?", (count, sid, name)
            )
    require(c["active_id"] in ids if ids else c["active_id"] is None, "Invalid active snapshot")
    if ids:
        db.execute("INSERT INTO _mml_state VALUES('active_snapshot_id',?)", (c["active_id"],))
    db.execute("DELETE FROM sqlite_sequence WHERE name='_mml_snapshot_rows'")
    db.execute("INSERT INTO sqlite_sequence VALUES('_mml_snapshot_rows',?)", (n - 1,))
    if reader.entry:
        for ref in c.get("resources", []):
            db.execute("INSERT INTO project_resources VALUES(?,?)", (ref["id"], reader.binary(ref)))
    active = set()
    for ref in c["models"]:
        rec = reader.model(ref)
        model = NetworkElementModel.from_dict(rec["model"])
        timestamp(rec["created_at"])
        timestamp(rec["updated_at"])
        require(
            key(rec["id"])
            and not validate_model(model)
            and all(rec.get(k) == v for k, v in model.to_dict()["model_info"].items()),
            "Invalid model",
        )
        if rec["status"] == "ACTIVE":
            require(rec["model_id"] not in active, "Duplicate active model")
            active.add(rec["model_id"])
        db.execute(
            "INSERT INTO model_definition("
            + ",".join(MODEL_FIELDS)
            + ",content_json) VALUES("
            + ",".join(["?"] * 14)
            + ")",
            [rec[k] for k in MODEL_FIELDS] + [encode(rec["model"]).decode()],
        )


def snapshot(db, root, pid, name):
    """Write a new immutable revision from one consistent SQLite read transaction."""
    revision = "r" + uuid4().hex
    base = "revisions/" + revision + "/"
    safe(root, base + "tables").mkdir(parents=True)
    safe(root, base + "models").mkdir()

    def write(path, chunks):
        h = hashlib.sha256()
        with safe(root, base + path).open("xb") as out:
            for chunk in chunks:
                require(len(chunk) <= (LINE if path.endswith(".ndjson") else INDEX), "Record too large")
                h.update(chunk)
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
            return dict(path=base + path, size=out.tell(), sha256=h.hexdigest())

    db.execute("BEGIN")
    active = db.execute("SELECT value FROM _mml_state WHERE key='active_snapshot_id'").fetchone()
    seq = db.execute("SELECT seq FROM sqlite_sequence WHERE name='_mml_snapshot_rows'").fetchone()
    catalog = dict(active_id=active[0] if active else None, nextId=seq[0] + 1 if seq else 1, snapshots=[], models=[])
    for row in db.execute("SELECT * FROM _mml_snapshots"):
        s = dict(row, tables={})
        catalog["snapshots"].append(s)
        for t in db.execute("SELECT * FROM _mml_snapshot_tables WHERE snapshot_id=?", (s["id"],)):
            tid = token(t["table_id"])
            cols = json.loads(t["columns_json"])
            types = json.loads(t["column_types_json"])
            rows = db.execute(
                "SELECT * FROM _mml_snapshot_rows WHERE snapshot_id=? AND table_name=? ORDER BY id",
                (s["id"], t["table_name"]),
            )
            chunks = (
                encode(dict(id=r["id"], cmd_type=r["cmd_type"], values=decode(r["values_json"].encode()))) + b"\n"
                for r in rows
            )
            s["tables"][t["table_name"]] = dict(
                table_id=tid,
                table_name=t["table_name"],
                columns=cols,
                column_types={k: types.get(k, "string") for k in cols},
                count=t["row_count"],
                **write("tables/" + tid + ".ndjson", chunks),
            )
    for row in db.execute("SELECT * FROM model_definition"):
        rec = dict(row)
        rec["model"] = decode(rec.pop("content_json").encode())
        fid = uuid4().hex
        catalog["models"].append(
            dict(id=rec["id"], status=rec["status"], fileId=fid, **write("models/" + fid + ".json", [encode(rec)]))
        )
    for resource in db.execute("SELECT id,content FROM project_resources"):
        rid = token(resource["id"])
        safe(root, base + "resources").mkdir(exist_ok=True)
        catalog.setdefault("resources", []).append(
            dict(id=rid, **write("resources/" + rid + ".bin", [resource["content"]]))
        )
    ref = write("catalog.json", [encode(catalog)])
    entry = dict(
        format="mml-manager",
        version=2,
        projectId=pid,
        name=name,
        revision=revision,
        catalog=ref["path"],
        catalogSha256=ref["sha256"],
    )
    return entry
