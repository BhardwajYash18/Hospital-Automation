"""SQLite database connection helpers and schema initialization for HOSPIQ AI."""

from __future__ import annotations

import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from config import BACKEND_DIR, PROJECT_ROOT, settings

SCHEMA_PATH = PROJECT_ROOT / "schema.sql"


def get_database_path() -> Path:
    """Resolve the SQLite database file path from settings.database_url."""
    raw_url = settings.database_url
    if raw_url.startswith("sqlite:///"):
        db_part = raw_url[len("sqlite:///") :]
    elif raw_url.startswith("sqlite://"):
        db_part = raw_url[len("sqlite://") :]
    else:
        db_part = raw_url

    db_path = Path(db_part)
    if not db_path.is_absolute():
        db_path = (BACKEND_DIR / db_path).resolve()
    return db_path


def get_uploads_dir() -> Path:
    """Resolve and ensure the upload directory exists."""
    upload_path = Path(settings.upload_dir)
    if not upload_path.is_absolute():
        upload_path = (BACKEND_DIR / upload_path).resolve()
    upload_path.mkdir(parents=True, exist_ok=True)
    return upload_path


def _connect() -> sqlite3.Connection:
    db_path = get_database_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextmanager
def db_session() -> Generator[sqlite3.Connection, None, None]:
    """Context manager yielding an auto-committing SQLite connection."""
    conn = _connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def get_db() -> Generator[sqlite3.Connection, None, None]:
    """FastAPI dependency yielding a SQLite connection per request."""
    with db_session() as conn:
        yield conn


def _drop_all_tables(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA foreign_keys = OFF;")
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
    ).fetchall()
    for row in rows:
        conn.execute(f'DROP TABLE IF EXISTS "{row["name"]}";')
    conn.execute("PRAGMA foreign_keys = ON;")


def reset_schema() -> Path:
    """Drop all tables and recreate the aligned Hospiq Req schema cleanly."""
    if not SCHEMA_PATH.exists():
        raise FileNotFoundError(f"Database schema not found at {SCHEMA_PATH}")

    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with db_session() as conn:
        _drop_all_tables(conn)
        conn.executescript(schema_sql)

    get_uploads_dir()
    return get_database_path()


def init_db() -> Path:
    """Initialize SQLite tables from schema.sql, migrating incompatible schemas cleanly."""
    if not SCHEMA_PATH.exists():
        raise FileNotFoundError(f"Database schema not found at {SCHEMA_PATH}")

    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with db_session() as conn:
        existing_tables = {
            r["name"]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table';"
            ).fetchall()
        }
        required_tables = {"beds_wards", "voice_logs", "supply_requisitions", "hospital_events"}
        if existing_tables and not required_tables.issubset(existing_tables):
            _drop_all_tables(conn)
        conn.executescript(schema_sql)

    get_uploads_dir()
    return get_database_path()
