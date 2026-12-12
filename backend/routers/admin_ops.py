"""Super Administrator Router: System Overview, User Management, Audit Logs & ML Health."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from config import settings
from database import check_db_health, db_session, now_iso
from services.auth_service import ALL_ROLES, ROLE_LABELS, hash_password, record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/admin", tags=["Super Administrator"])


class AdminCreateUserRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    email: str = Field(..., min_length=5, max_length=120)
    full_name: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    role: str
    department_id: int | None = None


class AdminUpdateUserRequest(BaseModel):
    role: str | None = None
    is_active: bool | None = None


@router.get("/overview")
def get_admin_overview(
    _: dict[str, Any] = Depends(require_roles("SUPER_ADMIN")),
) -> dict[str, Any]:
    """Return real database metrics & service health for Super Administrator Overview."""
    with db_session() as conn:
        total_patients = conn.execute("SELECT COUNT(*) AS c FROM patients").fetchone()["c"]
        todays_appointments = conn.execute(
            "SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = date('now')"
        ).fetchone()["c"]
        total_appointments = conn.execute("SELECT COUNT(*) AS c FROM appointments").fetchone()["c"]
        active_staff = conn.execute(
            "SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND role != 'PATIENT'"
        ).fetchone()["c"]
        pending_triage = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE status = 'PENDING_VERIFICATION'"
        ).fetchone()["c"]
        unack_sensor_alerts = conn.execute(
            "SELECT COUNT(*) AS c FROM sensor_alerts WHERE acknowledged = 0"
        ).fetchone()["c"]
        low_or_exp_inv = conn.execute(
            "SELECT COUNT(*) AS c FROM inventory_products WHERE is_archived = 0 AND (quantity <= min_stock OR expiry_date < date('now', '+30 day'))"
        ).fetchone()["c"]
        departments = [
            dict(r)
            for r in conn.execute("SELECT id, code, name, capacity, occupied, surge_threshold_pct FROM departments").fetchall()
        ]
        recent_audit = [
            dict(r)
            for r in conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12").fetchall()
        ]
        sensors_online = conn.execute("SELECT COUNT(*) AS c FROM sensor_devices").fetchone()["c"]

    return {
        "kpis": {
            "total_patients": total_patients,
            "todays_appointments": todays_appointments,
            "total_appointments": total_appointments,
            "active_staff": active_staff,
            "pending_verifications": pending_triage,
            "active_sensor_alerts": unack_sensor_alerts,
            "pharmacy_alerts": low_or_exp_inv,
            "sensors_monitored": sensors_online,
        },
        "departments": departments,
        "recent_audit": recent_audit,
        "system_health": {
            "database": check_db_health(),
            "gemini_configured": settings.is_gemini_configured,
            "gemini_model": settings.gemini_model,
            "voice_server_url": settings.dgx_voice_url,
            "demo_mode": settings.demo_mode,
        },
    }


@router.get("/users")
def list_users(
    _: dict[str, Any] = Depends(require_roles("SUPER_ADMIN")),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT u.id, u.username, u.email, u.full_name, u.role, u.department_id,
                   d.name AS department_name, u.is_active, u.last_login_at, u.created_at
            FROM users u
            LEFT JOIN departments d ON d.id = u.department_id
            ORDER BY u.id ASC
            """
        ).fetchall()
    return [
        {**dict(r), "is_active": bool(r["is_active"]), "role_label": ROLE_LABELS.get(r["role"], r["role"])}
        for r in rows
    ]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    payload: AdminCreateUserRequest,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN")),
) -> dict[str, Any]:
    if payload.role not in ALL_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role: {payload.role}")
    pw_hash = hash_password(payload.password)
    with db_session() as conn:
        dup = conn.execute(
            "SELECT id FROM users WHERE lower(username)=? OR lower(email)=?",
            (payload.username.strip().lower(), payload.email.strip().lower()),
        ).fetchone()
        if dup:
            raise HTTPException(status_code=409, detail="Username or email already exists.")
        cur = conn.execute(
            """
            INSERT INTO users (username, email, full_name, password_hash, role, department_id, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                payload.username.strip(),
                payload.email.strip(),
                payload.full_name.strip(),
                pw_hash,
                payload.role,
                payload.department_id,
                now_iso(),
            ),
        )
        new_id = cur.lastrowid
    record_security_audit(current_user["full_name"], "USER_CREATED", f"user:{new_id}", f"role={payload.role}")
    return {"id": new_id, "username": payload.username, "role": payload.role, "is_active": True}


@router.patch("/users/{user_id}")
def update_user(
    user_id: int,
    payload: AdminUpdateUserRequest,
    current_user: dict[str, Any] = Depends(require_roles("SUPER_ADMIN")),
) -> dict[str, Any]:
    if payload.role is not None and payload.role not in ALL_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role: {payload.role}")
    with db_session() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="User not found")
        new_role = payload.role if payload.role is not None else row["role"]
        new_active = (1 if payload.is_active else 0) if payload.is_active is not None else row["is_active"]
        conn.execute("UPDATE users SET role = ?, is_active = ? WHERE id = ?", (new_role, new_active, user_id))
    record_security_audit(current_user["full_name"], "USER_UPDATED", f"user:{user_id}", f"role={new_role}, active={bool(new_active)}")
    return {"id": user_id, "role": new_role, "is_active": bool(new_active)}


@router.get("/audit-logs")
def get_audit_logs(
    limit: int = 50,
    _: dict[str, Any] = Depends(require_roles("SUPER_ADMIN")),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (min(max(limit, 1), 200),)).fetchall()
    return [dict(r) for r in rows]


@router.get("/ml-models")
def get_ml_models(_: dict[str, Any] = Depends(require_roles("SUPER_ADMIN"))) -> dict[str, Any]:
    report_path = Path(__file__).resolve().parent.parent / "ml" / "reports" / "training_summary.json"
    if report_path.exists():
        return json.loads(report_path.read_text(encoding="utf-8"))
    return {"hardware": {"device": "cpu"}, "models": []}
