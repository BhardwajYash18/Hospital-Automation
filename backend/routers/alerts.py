"""Alerts & Operational SQLite Lookup router (/api/v1/alerts & lookups)."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Body, Depends, Query

from auth import require_permission
from database import get_db
from schemas import (
    AlertItem,
    AlertsListResponse,
    AlertVerifyRequest,
    OpdCounterLogItem,
    PatientOrderItem,
    SeedRequest,
    SeedResponse,
    SupplyExpectedItem,
    SupplyRequisitionItem,
    UserInfo,
)
from seed import seed_database
from services.media_utils import raise_api_error, record_audit_log

router = APIRouter(prefix="/api/v1", tags=["Alerts & Lookups"])


def _row_to_alert(r: sqlite3.Row) -> AlertItem:
    return AlertItem(
        id=r["id"],
        module=r["module"],
        severity=r["severity"],
        title=r["title"],
        details=r["details"],
        evidence_ref=r["evidence_ref"],
        verification_status=r["verification_status"],
        created_at=r["created_at"],
    )


@router.get("/alerts", response_model=AlertsListResponse)
def list_alerts(
    severity: str | None = Query(default=None),
    module: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> AlertsListResponse:
    """List alerts ordered by pending_review first, then Red -> Amber -> Green, then newest."""
    clauses: list[str] = []
    params: list[object] = []
    if severity:
        clauses.append("severity = ?")
        params.append(severity)
    if module:
        clauses.append("module = ?")
        params.append(module)
    if verification_status:
        clauses.append("verification_status = ?")
        params.append(verification_status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT * FROM alerts
        {where_sql}
        ORDER BY CASE verification_status WHEN 'pending_review' THEN 1 ELSE 2 END ASC,
                 CASE severity WHEN 'Red' THEN 1 WHEN 'Amber' THEN 2 ELSE 3 END ASC,
                 id DESC
        LIMIT ?
        """,
        (*params, limit),
    ).fetchall()
    alerts = [_row_to_alert(r) for r in rows]
    return AlertsListResponse(alerts=alerts, total=len(alerts))


@router.patch("/alerts/{alert_id}/verify", response_model=AlertItem)
def verify_alert(
    alert_id: int,
    payload: AlertVerifyRequest = Body(default=AlertVerifyRequest()),
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("verify")),
) -> AlertItem:
    """Human verification of an alert (pending_review -> verified) + audit log."""
    row = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    if row is None:
        raise_api_error(404, "ALERT_NOT_FOUND", f"Alert id={alert_id} not found.", field="alert_id")

    conn.execute("UPDATE alerts SET verification_status = 'verified' WHERE id = ?", (alert_id,))
    record_audit_log(
        conn,
        user_role=user.role,
        action="VERIFY_ALERT",
        target_type="alert",
        target_id=str(alert_id),
        notes=f"Verified alert '{row['title']}'. {payload.notes or ''}".strip(),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    return _row_to_alert(updated)


@router.post("/alerts/seed-sample", response_model=SeedResponse)
def seed_sample_endpoint(
    payload: SeedRequest = Body(default=SeedRequest()),
) -> SeedResponse:
    """One-click 'Load Sample Data' endpoint resetting/seeding synthetic SQLite data."""
    counts = seed_database(reset_existing=payload.reset_existing)
    return SeedResponse(counts=counts)


@router.get("/patient-orders")
def get_patient_orders(
    ward: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, list[dict[str, object]]]:
    """Lookup route for digital patient_orders records."""
    if ward:
        rows = conn.execute(
            "SELECT * FROM patient_orders WHERE ward LIKE ? ORDER BY id ASC LIMIT ?",
            (f"%{ward}%", limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM patient_orders ORDER BY id ASC LIMIT ?",
            (limit,),
        ).fetchall()

    items = [
        PatientOrderItem(
            id=r["id"],
            order_code=r["order_code"],
            patient_ref=r["patient_ref"],
            ward=r["ward"],
            order_items=json.loads(r["order_items"]),
            status=r["status"],
            priority=r["priority"],
            updated_at=r["updated_at"],
        ).model_dump()
        for r in rows
    ]
    return {"patient_orders": items}


@router.get("/supply-requisitions")
def get_supply_requisitions(
    department: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, list[dict[str, object]]]:
    """Lookup route for digital supply_requisitions records."""
    if department:
        rows = conn.execute(
            "SELECT * FROM supply_requisitions WHERE department LIKE ? ORDER BY id ASC LIMIT ?",
            (f"%{department}%", limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM supply_requisitions ORDER BY id ASC LIMIT ?",
            (limit,),
        ).fetchall()

    items = [
        SupplyRequisitionItem(
            id=r["id"],
            req_code=r["req_code"],
            department=r["department"],
            location_code=r["location_code"],
            expected_items=[
                SupplyExpectedItem(**it) for it in json.loads(r["expected_items"])
            ],
            condition_standard=r["condition_standard"],
            status=r["status"],
        ).model_dump()
        for r in rows
    ]
    return {"supply_requisitions": items}


@router.get("/opd-counter-logs")
def get_opd_counter_logs(
    time_slot: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, list[dict[str, object]]]:
    """Lookup route for digital opd_counter_logs records."""
    if time_slot:
        rows = conn.execute(
            "SELECT * FROM opd_counter_logs WHERE time_slot = ? ORDER BY id ASC LIMIT ?",
            (time_slot, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM opd_counter_logs ORDER BY id ASC LIMIT ?",
            (limit,),
        ).fetchall()

    return {"opd_counter_logs": [OpdCounterLogItem(**dict(r)).model_dump() for r in rows]}
