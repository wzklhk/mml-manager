"""Idempotent database migrations for additive application schemas."""

from collections.abc import Callable
from sqlite3 import Connection

from ..repositories.sqlite import DatabaseConnection, backup_database, get_db_path


def _model_definition_v1(db: Connection) -> None:
    db.executescript(
        """
        CREATE TABLE IF NOT EXISTS model_definition (
            id TEXT PRIMARY KEY,
            model_id TEXT NOT NULL,
            model_name TEXT NOT NULL,
            vendor TEXT NOT NULL,
            ne_type TEXT NOT NULL,
            product TEXT NOT NULL,
            software_min TEXT NOT NULL DEFAULT '',
            software_max TEXT NOT NULL DEFAULT '',
            model_version TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'INACTIVE',
            description TEXT NOT NULL DEFAULT '',
            content_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(model_id, model_version)
        );
        CREATE INDEX IF NOT EXISTS idx_model_definition_status
            ON model_definition(status, model_id, model_version);
        """
    )


def _active_inactive_status_v2(db: Connection) -> None:
    """Collapse the draft/publish lifecycle into an activation switch."""
    import json

    rows = db.execute("SELECT id, status, content_json FROM model_definition").fetchall()
    for row in rows:
        status = "ACTIVE" if row["status"] == "PUBLISHED" else "INACTIVE"
        model = json.loads(row["content_json"])
        model.setdefault("model_info", {})["status"] = status
        db.execute(
            "UPDATE model_definition SET status = ?, content_json = ? WHERE id = ?",
            (status, json.dumps(model, ensure_ascii=False), row["id"]),
        )


MIGRATIONS: tuple[tuple[int, str, Callable[[Connection], None]], ...] = (
    (1, "model_definition_v1", _model_definition_v1),
    (2, "active_inactive_status_v2", _active_inactive_status_v2),
)


def run_migrations(db_path: str | None = None) -> None:
    """Apply every pending migration once, in version order."""
    with DatabaseConnection(db_path=db_path) as db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS _schema_migrations "
            "(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        )
        applied = {row["version"] for row in db.execute("SELECT version FROM _schema_migrations")}
        if (
            any(version not in applied for version, _, _ in MIGRATIONS)
            and db.execute("SELECT 1 FROM sqlite_master WHERE name='model_definition'").fetchone()
        ):
            backup_database(db, db_path or get_db_path())
        for version, name, migration in MIGRATIONS:
            if version in applied:
                continue
            migration(db)
            db.execute("INSERT INTO _schema_migrations(version, name) VALUES (?, ?)", (version, name))
