"""Receptionist Bed Management, Ward Allocation & Admission router (/api/v1/beds/*)."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query

from auth import require_permission
from database import get_db
from schemas import (
    BedAllocateRequest,
    BedItem,
    BedsListResponse,
    BedStatusUpdateRequest,
    UserInfo,
)
from services.media_utils import raise_api_error, record_audit_log

router = APIRouter(prefix="/api/v1/beds", tags=["Bed & Ward Allocation"])


def _row_to_bed(row: sqlite3.Row) -> BedItem:
    return BedItem(
        id=row["id"],
        ward_name=row["ward_name"],
        bed_number=row["bed_number"],
        status=row["status"],
        patient_ref=row["patient_ref"],
        acuity_level=row["acuity_level"],
        updated_at=row["updated_at"],
    )


@router.get("", response_model=BedsListResponse)
def list_beds(
    ward_name: str | None = Query(default=None),
    status: str | None = Query(default=None),
    conn: sqlite3.Connection = Depends(get_db),
) -> BedsListResponse:
    """List ward beds with occupancy summary counts."""
    clauses: list[str] = []
    params: list[object] = []
    if ward_name:
        clauses.append("ward_name LIKE ?")
        params.append(f"%{ward_name}%")
    if status:
        clauses.append("status = ?")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM beds_wards {where_sql} ORDER BY ward_name ASC, id ASC",
        params,
    ).fetchall()

    summary = {"Available": 0, "Occupied": 0, "Cleaning": 0, "Reserved": 0}
    for r in conn.execute("SELECT status, COUNT(*) AS cnt FROM beds_wards GROUP BY status").fetchall():
        summary[r["status"]] = r["cnt"]

    return BedsListResponse(beds=[_row_to_bed(r) for r in rows], summary=summary)


@router.post("/allocate", response_model=BedItem)
def allocate_bed(
    payload: BedAllocateRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("beds")),
) -> BedItem:
    """Assign a synthetic patient_ref to an Available or Reserved bed and log to audit_logs."""
    row = conn.execute("SELECT * FROM beds_wards WHERE id = ?", (payload.bed_id,)).fetchone()
    if row is None:
        raise_api_error(404, "BED_NOT_FOUND", f"Bed id={payload.bed_id} not found.", field="bed_id")
    if row["status"] == "Occupied":
        raise_api_error(400, "BED_OCCUPIED", f"Bed '{row['bed_number']}' is already Occupied.", field="bed_id")

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute(
        """
        UPDATE beds_wards
        SET status = 'Occupied', patient_ref = ?, acuity_level = ?, updated_at = ?
        WHERE id = ?
        """,
        (payload.patient_ref.strip(), payload.acuity_level, now_iso, payload.bed_id),
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="ALLOCATE_BED",
        target_type="bed",
        target_id=row["bed_number"],
        notes=f"Allocated {payload.patient_ref} ({payload.acuity_level}). {payload.notes or ''}".strip(),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM beds_wards WHERE id = ?", (payload.bed_id,)).fetchone()
    return _row_to_bed(updated)


@router.patch("/{bed_id}/status", response_model=BedItem)
def update_bed_status(
    bed_id: int,
    payload: BedStatusUpdateRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("beds")),
) -> BedItem:
    """Update bed lifecycle status (Available, Occupied, Cleaning, Reserved) and log audit."""
    row = conn.execute("SELECT * FROM beds_wards WHERE id = ?", (bed_id,)).fetchone()
    if row is None:
        raise_api_error(404, "BED_NOT_FOUND", f"Bed id={bed_id} not found.", field="bed_id")

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    next_patient_ref = payload.patient_ref if payload.status in {"Occupied", "Reserved"} else None
    if payload.status in {"Occupied", "Reserved"} and not next_patient_ref:
        next_patient_ref = row["patient_ref"]

    conn.execute(
        "UPDATE beds_wards SET status = ?, patient_ref = ?, updated_at = ? WHERE id = ?",
        (payload.status, next_patient_ref, now_iso, bed_id),
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="UPDATE_BED_STATUS",
        target_type="bed",
        target_id=row["bed_number"],
        notes=f"Status -> {payload.status}. {payload.notes or ''}".strip(),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM beds_wards WHERE id = ?", (bed_id,)).fetchone()
    return _row_to_bed(updated)
