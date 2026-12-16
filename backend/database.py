"""Dual-mode persistence layer: Supabase (PostgreSQL) primary with SQLite fallback."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from supabase import Client, create_client
except ImportError:
    Client = Any  # type: ignore[assignment,misc]
    create_client = None  # type: ignore[assignment]

from config import BACKEND_DIR, PROJECT_ROOT, settings

SCHEMA_PATH = PROJECT_ROOT / "schema.sql"

DEFAULT_SQLITE_DEPARTMENTS: list[tuple[str, str, int, int, int]] = [
    ("ED", "Emergency / Trauma", 12, 7, 85),
    ("CARD", "Cardiology", 10, 6, 85),
    ("ORTHO", "Orthopedics", 10, 5, 85),
    ("NEURO", "Neurology", 8, 4, 85),
    ("GEN", "General Medicine", 16, 8, 85),
]

DEFAULT_SUPABASE_OCCUPANCY: dict[str, tuple[int, int]] = {
    "Emergency": (20, 14),
    "Trauma": (12, 8),
    "Orthopedics": (15, 9),
    "General Medicine": (30, 18),
}

DEPT_CODE_MAP: dict[str, str] = {
    "Emergency": "ED",
    "Trauma": "TRM",
    "Emergency / Trauma": "ED",
    "Cardiology": "CARD",
    "Orthopedics": "ORTHO",
    "Neurology": "NEURO",
    "General Medicine": "GEN",
}

_supabase_cache: tuple[str, str, Client | None] | None = None


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def is_supabase_active() -> bool:
    return settings.is_supabase_configured and create_client is not None


def get_supabase_client() -> Client | None:
    """Return cached reachable Supabase client when configured, falling back cleanly to None/SQLite."""
    global _supabase_cache
    if not is_supabase_active():
        return None
    if (
        _supabase_cache is not None
        and _supabase_cache[0] == settings.supabase_url
        and _supabase_cache[1] == settings.supabase_service_role_key
    ):
        return _supabase_cache[2]
    try:
        client = create_client(settings.supabase_url, settings.supabase_service_role_key)
        client.table("departments").select("id").limit(1).execute()
        _supabase_cache = (settings.supabase_url, settings.supabase_service_role_key, client)
        return client
    except Exception as exc:
        import logging

        logging.getLogger("hospiq.db").warning(
            "[HOSPIQ DB] Supabase unreachable (%s); activating automatic SQLite fallback.",
            type(exc).__name__,
        )
        _supabase_cache = (settings.supabase_url, settings.supabase_service_role_key, None)
        return None


def get_database_path() -> Path:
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
    conn = _connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _drop_all_tables(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA foreign_keys = OFF;")
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
    ).fetchall()
    for row in rows:
        conn.execute(f'DROP TABLE IF EXISTS "{row["name"]}";')
    conn.execute("PRAGMA foreign_keys = ON;")


def seed_baseline_departments(conn: sqlite3.Connection) -> None:
    """Ensure core hospital departments exist in SQLite."""
    count = conn.execute("SELECT COUNT(*) AS cnt FROM departments").fetchone()["cnt"]
    if count == 0:
        conn.executemany(
            """
            INSERT INTO departments (code, name, capacity, occupied, surge_threshold_pct)
            VALUES (?, ?, ?, ?, ?)
            """,
            DEFAULT_SQLITE_DEPARTMENTS,
        )


def _seed_supabase_departments(client: Client) -> None:
    existing = client.table("departments").select("id").limit(1).execute().data
    if not existing:
        payload = [
            {
                "name": name,
                "total_capacity": cap,
                "current_occupancy": occ,
                "updated_at": now_iso(),
            }
            for name, (cap, occ) in DEFAULT_SUPABASE_OCCUPANCY.items()
        ]
        client.table("departments").insert(payload).execute()


def reset_schema() -> Path:
    """Drop and recreate SQLite schema with baseline departments."""
    if not SCHEMA_PATH.exists():
        raise FileNotFoundError(f"Database schema not found at {SCHEMA_PATH}")

    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with db_session() as conn:
        _drop_all_tables(conn)
        conn.executescript(schema_sql)
        seed_baseline_departments(conn)

    from services.seed_data import seed_all_demo_data
    seed_all_demo_data()
    get_uploads_dir()
    return get_database_path()


def init_db() -> Path | str:
    """Initialize SQLite auth/sensor/triage tables and optional Supabase departments."""
    get_uploads_dir()
    client = get_supabase_client()
    if client is not None:
        try:
            _seed_supabase_departments(client)
        except Exception:
            pass

    if not SCHEMA_PATH.exists():
        raise FileNotFoundError(f"Database schema not found at {SCHEMA_PATH}")

    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with db_session() as conn:
        cols = [
            row["name"]
            for row in conn.execute("PRAGMA table_info(patients);").fetchall()
        ]
        has_users = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='users';"
        ).fetchone()
        if not has_users or (cols and "user_id" not in cols):
            _drop_all_tables(conn)
        conn.executescript(schema_sql)
        seed_baseline_departments(conn)

    from services.seed_data import seed_all_demo_data
    seed_all_demo_data()
    return "supabase" if client is not None else get_database_path()


def check_db_health() -> str:
    """Check connectivity for active persistence backend (Supabase or SQLite)."""
    client = get_supabase_client()
    if client is not None:
        try:
            client.table("departments").select("id").limit(1).execute()
            return "connected"
        except Exception:
            return "error"

    try:
        with db_session() as conn:
            conn.execute("SELECT 1").fetchone()
        return "connected"
    except Exception:
        return "error"


# ---------------------------------------------------------------------------
# Unified Dual-Mode Store Helpers (Supabase primary -> SQLite fallback)
# ---------------------------------------------------------------------------
def _normalize_dept(row: dict[str, Any]) -> dict[str, Any]:
    name = str(row["name"])
    cap = int(row.get("total_capacity") if row.get("total_capacity") is not None else row.get("capacity", 1))
    occ = int(
        row["current_occupancy"]
        if row.get("current_occupancy") is not None
        else row.get("occupied", 0)
    )
    code = str(row.get("code") or DEPT_CODE_MAP.get(name, name[:4].upper()))
    thresh = int(row.get("surge_threshold_pct") or settings.surge_threshold_pct)
    return {
        "id": int(row["id"]),
        "code": code,
        "name": name,
        "capacity": cap,
        "occupied": occ,
        "surge_threshold_pct": thresh,
    }


def _resolve_supabase_department_name(client: Client, requested_name: str) -> str | None:
    rows = client.table("departments").select("name").execute().data or []
    names = {str(r["name"]) for r in rows}
    if requested_name in names:
        return requested_name
    aliases: dict[str, tuple[str, ...]] = {
        "Emergency / Trauma": ("Emergency", "Trauma"),
        "Cardiology": ("Emergency", "General Medicine"),
        "Neurology": ("Emergency", "Trauma", "General Medicine"),
        "Orthopedics": ("Orthopedics", "Trauma"),
        "General Medicine": ("General Medicine", "Emergency"),
    }
    for candidate in aliases.get(requested_name, ()):
        if candidate in names:
            return candidate
    return next(iter(names), None)


def _normalize_triage_row(row: dict[str, Any]) -> dict[str, Any]:
    out = dict(row)
    pt = out.pop("patients", None)
    if isinstance(pt, dict):
        out["patient_code"] = pt.get("patient_code", out.get("patient_code", ""))
        out["patient_name"] = pt.get("name") or pt.get("full_name") or out.get("patient_name", "")
        out["age"] = pt.get("age")
        out["sex"] = pt.get("gender") or pt.get("sex")
        out["arrival_mode"] = pt.get("arrival_mode") or out.get("arrival_mode") or "Walk-in"

    # Unify Supabase JSONB column names to internal schema keys
    if "image_findings" in out and "image_finding_json" not in out:
        out["image_finding_json"] = out["image_findings"]
    if "video_events" in out and "video_events_json" not in out:
        out["video_events_json"] = out["video_events"]
    if "cited_protocols" in out and "cited_protocols_json" not in out:
        out["cited_protocols_json"] = out["cited_protocols"]
    out.setdefault("arrival_mode", "Walk-in")
    return out


def _normalize_audit_row(row: dict[str, Any]) -> dict[str, Any]:
    if "staff_name" in row:
        return dict(row)
    triage_ref = row.get("triage_events")
    if isinstance(triage_ref, dict) and triage_ref.get("triage_code"):
        target_id = str(triage_ref["triage_code"])
    elif row.get("triage_id") is not None:
        target_id = f"TRG-ID-{row['triage_id']}"
    else:
        target_id = "SURGE-BATCH"
    return {
        "id": int(row["id"]),
        "staff_name": str(row.get("actor_name", "")),
        "action": str(row.get("action", "")),
        "target_id": target_id,
        "notes": row.get("details"),
        "created_at": str(row.get("created_at", "")),
    }


def _next_code_supabase(client: Client, table: str, prefix: str) -> str:
    rows = client.table(table).select("id").order("id", desc=True).limit(1).execute().data
    next_id = (int(rows[0]["id"]) + 1) if rows else 1
    return f"{prefix}-2026-{next_id:04d}"


def _next_code_sqlite(conn: sqlite3.Connection, table: str, prefix: str) -> str:
    row = conn.execute(f"SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM {table}").fetchone()
    next_id = int(row["next_id"]) if row else 1
    return f"{prefix}-2026-{next_id:04d}"


def fetch_departments_rows() -> list[dict[str, Any]]:
    client = get_supabase_client()
    if client is not None:
        rows = client.table("departments").select("*").order("id").execute().data or []
        return [_normalize_dept(r) for r in rows]

    with db_session() as conn:
        rows = conn.execute("SELECT * FROM departments ORDER BY id ASC").fetchall()
        return [_normalize_dept(dict(r)) for r in rows]


def fetch_department_row(name: str) -> dict[str, Any] | None:
    client = get_supabase_client()
    if client is not None:
        resolved = _resolve_supabase_department_name(client, name)
        if not resolved:
            return None
        rows = client.table("departments").select("*").eq("name", resolved).limit(1).execute().data or []
        return _normalize_dept(rows[0]) if rows else None

    with db_session() as conn:
        row = conn.execute("SELECT * FROM departments WHERE name = ?", (name,)).fetchone()
        return _normalize_dept(dict(row)) if row else None


def set_department_occupancy(name: str, occupancy: int, updated_at: str) -> None:
    client = get_supabase_client()
    if client is not None:
        resolved = _resolve_supabase_department_name(client, name)
        if resolved:
            client.table("departments").update(
                {"current_occupancy": occupancy, "updated_at": updated_at}
            ).eq("name", resolved).execute()
        return

    with db_session() as conn:
        conn.execute(
            "UPDATE departments SET occupied = ?, updated_at = ? WHERE name = ?",
            (occupancy, updated_at, name),
        )


def increment_department_occupancy(name: str, updated_at: str) -> None:
    client = get_supabase_client()
    if client is not None:
        dept = fetch_department_row(name)
        if dept is not None:
            client.table("departments").update(
                {"current_occupancy": dept["occupied"] + 1, "updated_at": updated_at}
            ).eq("name", dept["name"]).execute()
        return

    with db_session() as conn:
        conn.execute(
            "UPDATE departments SET occupied = occupied + 1, updated_at = ? WHERE name = ?",
            (updated_at, name),
        )


def record_audit_entry(
    *,
    staff_name: str,
    action: str,
    target_id: str,
    notes: str | None = None,
    triage_id: int | None = None,
) -> None:
    client = get_supabase_client()
    if client is not None:
        client.table("audit_logs").insert(
            {
                "triage_id": triage_id,
                "actor_name": staff_name,
                "action": action,
                "details": notes,
                "created_at": now_iso(),
            }
        ).execute()
        return

    with db_session() as conn:
        conn.execute(
            "INSERT INTO audit_logs (staff_name, action, target_id, notes) VALUES (?, ?, ?, ?)",
            (staff_name, action, target_id, notes),
        )


def create_patient_triage_entry(
    *,
    patient_name: str,
    age: int | None,
    sex: str | None,
    arrival_mode: str,
    voice_transcript: str | None,
    image_finding: dict[str, Any] | None,
    video_events: dict[str, Any] | None,
    patient_summary: str,
    triage_level: str,
    risk_score: int,
    recommended_department: str,
    surge_warning: bool,
    cited_protocols: list[dict[str, Any]],
    status: str,
    staff_name: str,
    verified_by: str | None = None,
    verified_at: str | None = None,
    audit_action: str | None = "TRIAGE_CREATED",
    audit_notes: str | None = None,
    created_at: str | None = None,
) -> dict[str, Any]:
    ts = created_at or now_iso()
    client = get_supabase_client()
    if client is not None:
        pt_code = _next_code_supabase(client, "patients", "PT")
        pt_res = (
            client.table("patients")
            .insert(
                {
                    "patient_code": pt_code,
                    "name": patient_name,
                    "age": age,
                    "gender": sex,
                    "created_at": ts,
                }
            )
            .execute()
        )
        pt_row = pt_res.data[0]
        trg_code = _next_code_supabase(client, "triage_events", "TRG")
        trg_res = (
            client.table("triage_events")
            .insert(
                {
                    "triage_code": trg_code,
                    "patient_id": int(pt_row["id"]),
                    "voice_transcript": voice_transcript,
                    "image_findings": image_finding,
                    "video_events": video_events,
                    "patient_summary": patient_summary,
                    "triage_level": triage_level,
                    "risk_score": risk_score,
                    "recommended_department": recommended_department,
                    "cited_protocols": cited_protocols,
                    "surge_warning": surge_warning,
                    "status": status,
                    "verified_by": verified_by,
                    "verified_at": verified_at,
                    "created_at": ts,
                }
            )
            .execute()
        )
        row = _normalize_triage_row(dict(trg_res.data[0]))
        row.update(
            {
                "patient_code": pt_code,
                "patient_name": patient_name,
                "age": age,
                "sex": sex,
                "arrival_mode": arrival_mode,
            }
        )
        if audit_action:
            record_audit_entry(
                staff_name=staff_name,
                action=audit_action,
                target_id=trg_code,
                notes=audit_notes,
                triage_id=int(row["id"]),
            )
        return row

    with db_session() as conn:
        pt_code = _next_code_sqlite(conn, "patients", "PT")
        cur_pt = conn.execute(
            """
            INSERT INTO patients (patient_code, full_name, age, sex, arrival_mode, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (pt_code, patient_name, age, sex, arrival_mode, ts),
        )
        pt_id = int(cur_pt.lastrowid)
        trg_code = _next_code_sqlite(conn, "triage_events", "TRG")
        cur_trg = conn.execute(
            """
            INSERT INTO triage_events (
                triage_code, patient_id, voice_transcript, image_finding_json, video_events_json,
                patient_summary, triage_level, risk_score, recommended_department,
                surge_warning, cited_protocols_json, status, verified_by, verified_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                trg_code,
                pt_id,
                voice_transcript,
                json.dumps(image_finding) if image_finding is not None else None,
                json.dumps(video_events) if video_events is not None else None,
                patient_summary,
                triage_level,
                risk_score,
                recommended_department,
                1 if surge_warning else 0,
                json.dumps(cited_protocols),
                status,
                verified_by,
                verified_at,
                ts,
            ),
        )
        trg_id = int(cur_trg.lastrowid)
        if audit_action:
            conn.execute(
                "INSERT INTO audit_logs (staff_name, action, target_id, notes) VALUES (?, ?, ?, ?)",
                (staff_name, audit_action, trg_code, audit_notes),
            )
        row = conn.execute(
            """
            SELECT te.*, p.patient_code, p.full_name AS patient_name, p.age, p.sex, p.arrival_mode
            FROM triage_events te
            JOIN patients p ON p.id = te.patient_id
            WHERE te.id = ?
            """,
            (trg_id,),
        ).fetchone()
        return dict(row)


def fetch_triage_row(triage_id: int) -> dict[str, Any] | None:
    client = get_supabase_client()
    if client is not None:
        rows = (
            client.table("triage_events")
            .select("*, patients(patient_code, name, age, gender)")
            .eq("id", triage_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return _normalize_triage_row(rows[0]) if rows else None

    with db_session() as conn:
        row = conn.execute(
            """
            SELECT te.*, p.patient_code, p.full_name AS patient_name, p.age, p.sex, p.arrival_mode
            FROM triage_events te
            JOIN patients p ON p.id = te.patient_id
            WHERE te.id = ?
            """,
            (triage_id,),
        ).fetchone()
        return dict(row) if row else None


def update_triage_verification(
    *,
    triage_id: int,
    triage_code: str,
    final_level: str,
    final_dept: str,
    surge_warning: bool,
    new_status: str,
    staff_name: str,
    clinician_notes: str | None,
    verified_at: str,
    audit_action: str,
) -> dict[str, Any]:
    notes_log = f"{final_level} -> {final_dept}" + (f" | {clinician_notes}" if clinician_notes else "")
    client = get_supabase_client()
    if client is not None:
        client.table("triage_events").update(
            {
                "triage_level": final_level,
                "recommended_department": final_dept,
                "surge_warning": surge_warning,
                "status": new_status,
                "verified_by": staff_name,
                "clinician_notes": clinician_notes,
                "verified_at": verified_at,
            }
        ).eq("id", triage_id).execute()
        record_audit_entry(
            staff_name=staff_name,
            action=audit_action,
            target_id=triage_code,
            notes=notes_log,
            triage_id=triage_id,
        )
        updated = fetch_triage_row(triage_id)
        assert updated is not None
        return updated

    with db_session() as conn:
        conn.execute(
            """
            UPDATE triage_events
            SET triage_level = ?, recommended_department = ?, surge_warning = ?,
                status = ?, verified_by = ?, clinician_notes = ?, verified_at = ?
            WHERE id = ?
            """,
            (
                final_level,
                final_dept,
                1 if surge_warning else 0,
                new_status,
                staff_name,
                clinician_notes,
                verified_at,
                triage_id,
            ),
        )
        conn.execute(
            "INSERT INTO audit_logs (staff_name, action, target_id, notes) VALUES (?, ?, ?, ?)",
            (staff_name, audit_action, triage_code, notes_log),
        )
        row = conn.execute(
            """
            SELECT te.*, p.patient_code, p.full_name AS patient_name, p.age, p.sex, p.arrival_mode
            FROM triage_events te
            JOIN patients p ON p.id = te.patient_id
            WHERE te.id = ?
            """,
            (triage_id,),
        ).fetchone()
        return dict(row)


def fetch_queue_rows() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    rank_map = {"RED": 1, "YELLOW": 2, "GREEN": 3}
    client = get_supabase_client()
    if client is not None:
        pending_raw = (
            client.table("triage_events")
            .select("*, patients(patient_code, name, age, gender)")
            .eq("status", "PENDING_VERIFICATION")
            .order("id", desc=True)
            .execute()
            .data
            or []
        )
        admitted_raw = (
            client.table("triage_events")
            .select("*, patients(patient_code, name, age, gender)")
            .eq("status", "ADMITTED")
            .execute()
            .data
            or []
        )
        pending = [_normalize_triage_row(r) for r in pending_raw]
        admitted = [_normalize_triage_row(r) for r in admitted_raw]
        admitted.sort(
            key=lambda r: (
                rank_map.get(str(r["triage_level"]), 3),
                -int(r["risk_score"]),
                int(r["id"]),
            )
        )
        departments = fetch_departments_rows()
        audit_raw = (
            client.table("audit_logs")
            .select("id, triage_id, actor_name, action, details, created_at, triage_events(triage_code)")
            .order("id", desc=True)
            .limit(25)
            .execute()
            .data
            or []
        )
        audit_logs = [_normalize_audit_row(a) for a in audit_raw]
        return pending, admitted, departments, audit_logs

    with db_session() as conn:
        pending_rows = conn.execute(
            """
            SELECT te.*, p.patient_code, p.full_name AS patient_name, p.age, p.sex, p.arrival_mode
            FROM triage_events te
            JOIN patients p ON p.id = te.patient_id
            WHERE te.status = 'PENDING_VERIFICATION'
            ORDER BY te.id DESC
            """
        ).fetchall()
        admitted_rows = conn.execute(
            """
            SELECT te.*, p.patient_code, p.full_name AS patient_name, p.age, p.sex, p.arrival_mode
            FROM triage_events te
            JOIN patients p ON p.id = te.patient_id
            WHERE te.status = 'ADMITTED'
            ORDER BY
                CASE te.triage_level
                    WHEN 'RED' THEN 1
                    WHEN 'YELLOW' THEN 2
                    ELSE 3
                END ASC,
                te.risk_score DESC,
                te.id ASC
            """
        ).fetchall()
        dept_rows = conn.execute("SELECT * FROM departments ORDER BY id ASC").fetchall()
        audit_rows = conn.execute(
            "SELECT id, staff_name, action, target_id, notes, created_at FROM audit_logs ORDER BY id DESC LIMIT 25"
        ).fetchall()
        return (
            [dict(r) for r in pending_rows],
            [dict(r) for r in admitted_rows],
            [_normalize_dept(dict(r)) for r in dept_rows],
            [dict(a) for a in audit_rows],
        )


def reset_active_store() -> None:
    """Reset active datastore (Supabase tables or SQLite schema) and seed baseline departments."""
    client = get_supabase_client()
    if client is not None:
        client.table("audit_logs").delete().neq("id", 0).execute()
        client.table("triage_events").delete().neq("id", 0).execute()
        client.table("patients").delete().neq("id", 0).execute()
        existing_depts = client.table("departments").select("id, name").execute().data or []
        if not existing_depts:
            _seed_supabase_departments(client)
        else:
            ts = now_iso()
            for row in existing_depts:
                name = str(row["name"])
                base_occ = DEFAULT_SUPABASE_OCCUPANCY.get(name, (20, 10))[1]
                client.table("departments").update(
                    {"current_occupancy": base_occ, "updated_at": ts}
                ).eq("id", int(row["id"])).execute()
        return

    reset_schema()
