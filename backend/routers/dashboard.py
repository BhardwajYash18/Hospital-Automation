"""Dashboard Overview, Unified Events & Admin Audit Logs router (/api/v1/*)."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, Query

from auth import get_current_user, require_permission
from database import get_db
from schemas import (
    AuditLogItem,
    AuditLogsResponse,
    DashboardOverviewResponse,
    HospitalEventItem,
    HospitalEventsResponse,
    UserInfo,
)

router = APIRouter(prefix="/api/v1", tags=["Dashboard & Events"])


def _row_to_event(r: sqlite3.Row) -> HospitalEventItem:
    return HospitalEventItem(
        id=r["id"],
        event_code=r["event_code"],
        source_type=r["source_type"],
        department=r["department"],
        reference_id=r["reference_id"],
        event_type=r["event_type"],
        event_timestamp=r["event_timestamp"],
        source_file_path=r["source_file_path"],
        source_timestamp_or_ref=r["source_timestamp_or_ref"],
        extracted_json=json.loads(r["extracted_json"]),
        verification_status=r["verification_status"],
        created_at=r["created_at"],
    )


@router.get("/dashboard/overview", response_model=DashboardOverviewResponse)
def dashboard_overview(
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(get_current_user),
) -> DashboardOverviewResponse:
    """Role-aware KPIs, recent unified events, and active alerts."""
    total_events = conn.execute("SELECT COUNT(*) FROM hospital_events").fetchone()[0]
    pending_events = conn.execute(
        "SELECT COUNT(*) FROM hospital_events WHERE verification_status = 'pending_review'"
    ).fetchone()[0]
    pending_tasks = conn.execute(
        "SELECT COUNT(*) FROM tasks WHERE completion_status = 'open'"
    ).fetchone()[0]
    pending_alerts = conn.execute(
        "SELECT COUNT(*) FROM alerts WHERE verification_status = 'pending_review'"
    ).fetchone()[0]
    available_beds = conn.execute(
        "SELECT COUNT(*) FROM beds_wards WHERE status = 'Available'"
    ).fetchone()[0]

    role_source_filter = {
        "Doctor": ("voice", "image"),
        "Nurse": ("voice", "image"),
        "Pharmacist": ("image", "voice"),
        "Receptionist": ("video", "voice", "image"),
        "Admin": ("voice", "image", "video"),
    }.get(user.role, ("voice", "image", "video"))

    placeholders = ",".join("?" for _ in role_source_filter)
    ev_rows = conn.execute(
        f"SELECT * FROM hospital_events WHERE source_type IN ({placeholders}) ORDER BY id DESC LIMIT 8",
        role_source_filter,
    ).fetchall()
    al_rows = conn.execute(
        f"""
        SELECT * FROM alerts
        WHERE module IN ({placeholders})
        ORDER BY CASE verification_status WHEN 'pending_review' THEN 1 ELSE 2 END ASC,
                 CASE severity WHEN 'Red' THEN 1 WHEN 'Amber' THEN 2 ELSE 3 END ASC,
                 id DESC
        LIMIT 8
        """,
        role_source_filter,
    ).fetchall()

    mod_counts = {"voice": 0, "image": 0, "video": 0}
    for r in conn.execute("SELECT source_type, COUNT(*) AS cnt FROM hospital_events GROUP BY source_type").fetchall():
        mod_counts[r["source_type"]] = r["cnt"]

    return DashboardOverviewResponse(
        role=user.role,
        kpis={
            "total_events": total_events,
            "pending_events": pending_events,
            "pending_tasks": pending_tasks,
            "pending_alerts": pending_alerts,
            "available_beds": available_beds,
        },
        recent_events=[_row_to_event(r) for r in ev_rows],
        active_alerts=[dict(r) for r in al_rows],
        modality_counts=mod_counts,
    )


@router.get("/events", response_model=HospitalEventsResponse)
def list_events(
    source_type: str | None = Query(default=None),
    department: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> HospitalEventsResponse:
    """List unified hospital_events filterable by source_type, department, verification_status."""
    clauses: list[str] = []
    params: list[object] = []
    if source_type:
        clauses.append("source_type = ?")
        params.append(source_type)
    if department:
        clauses.append("department LIKE ?")
        params.append(f"%{department}%")
    if verification_status:
        clauses.append("verification_status = ?")
        params.append(verification_status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM hospital_events {where_sql} ORDER BY id DESC LIMIT ?",
        (*params, limit),
    ).fetchall()

    events = [_row_to_event(r) for r in rows]
    return HospitalEventsResponse(events=events, total=len(events))


@router.get("/audit-logs", response_model=AuditLogsResponse)
def list_audit_logs(
    limit: int = Query(default=100, ge=1, le=300),
    conn: sqlite3.Connection = Depends(get_db),
    _: UserInfo = Depends(require_permission("audit")),
) -> AuditLogsResponse:
    """Admin audit log viewer showing human verification, bed, and task actions."""
    rows = conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    logs = [
        AuditLogItem(
            id=r["id"],
            user_role=r["user_role"],
            action=r["action"],
            target_type=r["target_type"],
            target_id=r["target_id"],
            notes=r["notes"],
            created_at=r["created_at"],
        )
        for r in rows
    ]
    return AuditLogsResponse(audit_logs=logs, total=len(logs))
