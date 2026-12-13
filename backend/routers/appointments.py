"""Appointment Booking, Doctor Availability, Rescheduling, Cancellation & Check-In."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from database import db_session, now_iso
from services.auth_service import get_current_user, record_security_audit, require_roles

router = APIRouter(prefix="/api/v1", tags=["Appointments & Doctors"])

APPOINTMENT_STATUSES = ("BOOKED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW")


class AppointmentBookRequest(BaseModel):
    patient_id: int | None = None
    doctor_id: int
    department_id: int
    appointment_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    consultation_type: str = Field(default="OPD", pattern="^(OPD|FOLLOW_UP|EMERGENCY|TELECONSULT)$")
    reason: str = Field(default="", max_length=500)


class AppointmentPatchRequest(BaseModel):
    appointment_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    doctor_id: int | None = None
    status: str | None = None
    notes: str | None = Field(default=None, max_length=1000)


def _compute_end_time(start_time: str, duration_min: int) -> str:
    dt = datetime.strptime(start_time, "%H:%M") + timedelta(minutes=duration_min)
    return dt.strftime("%H:%M")


def _generate_slots(duration_min: int = 20) -> list[str]:
    slots: list[str] = []
    cur = datetime.strptime("09:00", "%H:%M")
    end = datetime.strptime("17:00", "%H:%M")
    while cur < end:
        slots.append(cur.strftime("%H:%M"))
        cur += timedelta(minutes=duration_min)
    return slots


@router.get("/doctors")
def list_doctors(
    department_id: int | None = None,
    _: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    with db_session() as conn:
        if department_id is not None:
            rows = conn.execute(
                """
                SELECT d.*, dept.name AS department_name
                FROM doctors d
                JOIN departments dept ON dept.id = d.department_id
                WHERE d.department_id = ?
                ORDER BY d.full_name
                """,
                (department_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT d.*, dept.name AS department_name
                FROM doctors d
                JOIN departments dept ON dept.id = d.department_id
                ORDER BY d.full_name
                """
            ).fetchall()
    return [{**dict(r), "is_available": bool(r["is_available"])} for r in rows]


@router.get("/doctors/{doctor_id}/availability")
def get_doctor_availability(
    doctor_id: int,
    date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    _: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_session() as conn:
        doc = conn.execute("SELECT * FROM doctors WHERE id = ?", (doctor_id,)).fetchone()
        if doc is None:
            raise HTTPException(status_code=404, detail="Doctor not found")
        booked_rows = conn.execute(
            """
            SELECT start_time FROM appointments
            WHERE doctor_id = ? AND appointment_date = ? AND status NOT IN ('CANCELLED', 'NO_SHOW')
            """,
            (doctor_id, date),
        ).fetchall()
    booked_times = {r["start_time"] for r in booked_rows}
    all_slots = _generate_slots(int(doc["slot_duration_min"]))
    return {
        "doctor_id": doctor_id,
        "doctor_name": doc["full_name"],
        "consultation_fee": float(doc["consultation_fee"]),
        "date": date,
        "slots": [
            {
                "start_time": s,
                "end_time": _compute_end_time(s, int(doc["slot_duration_min"])),
                "available": s not in booked_times,
            }
            for s in all_slots
        ],
    }


@router.get("/appointments")
def list_appointments(
    date: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """List appointments with strict role isolation (PATIENT sees only own)."""
    clauses: list[str] = []
    params: list[Any] = []
    if date:
        clauses.append("a.appointment_date = ?")
        params.append(date)
    if status_filter:
        clauses.append("a.status = ?")
        params.append(status_filter)
    if current_user["role"] == "PATIENT":
        clauses.append("p.user_id = ?")
        params.append(current_user["id"])
    elif current_user["role"] == "DOCTOR":
        clauses.append("(doc.user_id = ? OR doc.full_name = ?)")
        params.extend([current_user["id"], current_user["full_name"]])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT a.*,
                   p.patient_code, p.full_name AS patient_name, p.phone AS patient_phone,
                   doc.full_name AS doctor_name, doc.consultation_room,
                   dept.name AS department_name,
                   COALESCE((SELECT status FROM payments pay WHERE pay.appointment_id = a.id ORDER BY pay.id DESC LIMIT 1), 'UNPAID') AS payment_status
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            JOIN doctors doc ON doc.id = a.doctor_id
            JOIN departments dept ON dept.id = a.department_id
            {where_sql}
            ORDER BY a.appointment_date ASC, a.start_time ASC
            LIMIT 200
            """,
            tuple(params),
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/appointments", status_code=status.HTTP_201_CREATED)
def book_appointment(
    payload: AppointmentBookRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "PATIENT", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Book appointment with atomic double-booking prevention & patient isolation."""
    with db_session() as conn:
        if current_user["role"] == "PATIENT":
            pat = conn.execute("SELECT id, full_name FROM patients WHERE user_id = ?", (current_user["id"],)).fetchone()
            if pat is None:
                raise HTTPException(status_code=404, detail="Patient profile not linked to this account.")
            target_patient_id = int(pat["id"])
        else:
            if payload.patient_id is None:
                raise HTTPException(status_code=400, detail="patient_id is required.")
            pat = conn.execute("SELECT id, full_name FROM patients WHERE id = ?", (payload.patient_id,)).fetchone()
            if pat is None:
                raise HTTPException(status_code=404, detail="Patient not found")
            target_patient_id = int(pat["id"])

        doctor = conn.execute("SELECT * FROM doctors WHERE id = ?", (payload.doctor_id,)).fetchone()
        if doctor is None:
            raise HTTPException(status_code=404, detail="Doctor not found")

        end_time = _compute_end_time(payload.start_time, int(doctor["slot_duration_min"]))
        conflict = conn.execute(
            """
            SELECT appointment_code FROM appointments
            WHERE doctor_id = ? AND appointment_date = ?
              AND status NOT IN ('CANCELLED', 'NO_SHOW')
              AND NOT (end_time <= ? OR start_time >= ?)
            """,
            (payload.doctor_id, payload.appointment_date, payload.start_time, end_time),
        ).fetchone()
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error": {
                        "code": "SLOT_CONFLICT",
                        "message": f"Doctor already booked ({conflict['appointment_code']}) at {payload.start_time}.",
                        "details": {"conflict_code": conflict["appointment_code"]},
                    }
                },
            )

        last_id = conn.execute("SELECT COALESCE(MAX(id), 0) AS m FROM appointments").fetchone()["m"]
        apt_code = f"APT-2026-{int(last_id) + 1:03d}"
        cur = conn.execute(
            """
            INSERT INTO appointments (
                appointment_code, patient_id, doctor_id, department_id,
                appointment_date, start_time, end_time, consultation_type, fee_amount,
                status, reason, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'BOOKED', ?, ?)
            """,
            (
                apt_code,
                target_patient_id,
                payload.doctor_id,
                payload.department_id,
                payload.appointment_date,
                payload.start_time,
                end_time,
                payload.consultation_type,
                float(doctor["consultation_fee"]),
                payload.reason.strip(),
                current_user["username"],
            ),
        )
        row = conn.execute(
            """
            SELECT a.*, p.patient_code, p.full_name AS patient_name,
                   doc.full_name AS doctor_name, doc.consultation_room,
                   dept.name AS department_name
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            JOIN doctors doc ON doc.id = a.doctor_id
            JOIN departments dept ON dept.id = a.department_id
            WHERE a.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()

    record_security_audit(
        current_user["full_name"],
        "APPOINTMENT_BOOKED",
        apt_code,
        f"{pat['full_name']} with {doctor['full_name']} on {payload.appointment_date} {payload.start_time}",
    )
    return dict(row)


@router.get("/appointments/{appointment_id}")
def get_appointment(
    appointment_id: int,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT a.*, p.user_id AS patient_user_id, p.patient_code, p.full_name AS patient_name,
                   doc.full_name AS doctor_name, dept.name AS department_name
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            JOIN doctors doc ON doc.id = a.doctor_id
            JOIN departments dept ON dept.id = a.department_id
            WHERE a.id = ?
            """,
            (appointment_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Appointment not found")
        if current_user["role"] == "PATIENT" and row["patient_user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Access denied to another patient's appointment.")
    return dict(row)


@router.patch("/appointments/{appointment_id}")
def update_appointment(
    appointment_id: int,
    payload: AppointmentPatchRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "DOCTOR", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Update status (including CHECKED_IN queue assignment) or reschedule."""
    with db_session() as conn:
        apt = conn.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
        if apt is None:
            raise HTTPException(status_code=404, detail="Appointment not found")

        new_status = payload.status or apt["status"]
        if new_status not in APPOINTMENT_STATUSES:
            raise HTTPException(status_code=400, detail=f"Invalid status: {new_status}")

        new_date = payload.appointment_date or apt["appointment_date"]
        new_start = payload.start_time or apt["start_time"]
        new_doc_id = payload.doctor_id or int(apt["doctor_id"])
        doc = conn.execute("SELECT * FROM doctors WHERE id = ?", (new_doc_id,)).fetchone()
        new_end = _compute_end_time(new_start, int(doc["slot_duration_min"])) if doc else apt["end_time"]

        if payload.appointment_date or payload.start_time or payload.doctor_id:
            conflict = conn.execute(
                """
                SELECT appointment_code FROM appointments
                WHERE id != ? AND doctor_id = ? AND appointment_date = ?
                  AND status NOT IN ('CANCELLED', 'NO_SHOW')
                  AND NOT (end_time <= ? OR start_time >= ?)
                """,
                (appointment_id, new_doc_id, new_date, new_start, new_end),
            ).fetchone()
            if conflict is not None:
                raise HTTPException(status_code=409, detail=f"Slot conflicts with {conflict['appointment_code']}")

        queue_num = apt["queue_number"]
        checked_in_at = apt["checked_in_at"]
        if new_status == "CHECKED_IN" and queue_num is None:
            max_q = conn.execute(
                "SELECT COALESCE(MAX(queue_number), 0) AS mq FROM appointments WHERE department_id = ? AND appointment_date = ?",
                (apt["department_id"], new_date),
            ).fetchone()["mq"]
            queue_num = int(max_q) + 1
            checked_in_at = now_iso()

        conn.execute(
            """
            UPDATE appointments
            SET doctor_id = ?, appointment_date = ?, start_time = ?, end_time = ?,
                status = ?, queue_number = ?, checked_in_at = ?,
                notes = COALESCE(?, notes), updated_at = ?
            WHERE id = ?
            """,
            (new_doc_id, new_date, new_start, new_end, new_status, queue_num, checked_in_at, payload.notes, now_iso(), appointment_id),
        )
        updated = conn.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
    record_security_audit(current_user["full_name"], f"APPOINTMENT_{new_status}", apt["appointment_code"], "")
    return dict(updated)


@router.post("/appointments/{appointment_id}/cancel")
def cancel_appointment(
    appointment_id: int,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Cancel an appointment; PATIENT can only cancel their own."""
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT a.*, p.user_id AS patient_user_id
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            WHERE a.id = ?
            """,
            (appointment_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Appointment not found")
        if current_user["role"] == "PATIENT" and row["patient_user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Patients can only cancel their own appointments.")
        if row["status"] in ("COMPLETED", "CANCELLED"):
            raise HTTPException(status_code=400, detail=f"Cannot cancel appointment in {row['status']} state.")
        conn.execute(
            "UPDATE appointments SET status = 'CANCELLED', updated_at = ? WHERE id = ?",
            (now_iso(), appointment_id),
        )
        updated = conn.execute("SELECT * FROM appointments WHERE id = ?", (appointment_id,)).fetchone()
    record_security_audit(current_user["full_name"], "APPOINTMENT_CANCELLED", row["appointment_code"], "")
    return dict(updated)
