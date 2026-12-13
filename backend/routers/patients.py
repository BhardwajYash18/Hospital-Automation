"""Patient Registration, Directory, and Role-Isolated Profile Access."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from database import db_session
from services.auth_service import get_current_user, record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/patients", tags=["Patients"])


class PatientCreateRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    age: int | None = Field(default=None, ge=0, le=120)
    dob: str | None = Field(default=None, max_length=20)
    sex: str | None = Field(default=None, max_length=24)
    phone: str = Field(..., min_length=6, max_length=32)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=240)
    blood_group: str | None = Field(default=None, max_length=12)
    emergency_contact: str | None = Field(default=None, max_length=64)
    arrival_mode: str = "Walk-in"


class PatientUpdateRequest(BaseModel):
    phone: str | None = Field(default=None, max_length=32)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=240)
    emergency_contact: str | None = Field(default=None, max_length=64)
    blood_group: str | None = Field(default=None, max_length=12)


def _resolve_patient_id_for_user(conn: Any, user_id: int) -> int | None:
    row = conn.execute("SELECT id FROM patients WHERE user_id = ?", (user_id,)).fetchone()
    return int(row["id"]) if row else None


@router.get("")
def list_patients(
    q: str = Query(default="", max_length=100),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """List patients; PATIENT role only sees their own profile."""
    term = f"%{q.strip()}%"
    with db_session() as conn:
        if current_user["role"] == "PATIENT":
            rows = conn.execute(
                "SELECT * FROM patients WHERE user_id = ?",
                (current_user["id"],),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM patients
                WHERE full_name LIKE ? OR patient_code LIKE ? OR COALESCE(phone,'') LIKE ?
                ORDER BY id DESC LIMIT 100
                """,
                (term, term, term),
            ).fetchall()
    return [dict(r) for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def register_patient(
    payload: PatientCreateRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Register a new synthetic patient with duplicate phone/email check."""
    phone_clean = payload.phone.strip()
    email_clean = payload.email.strip().lower() if payload.email else None

    with db_session() as conn:
        dup = conn.execute(
            """
            SELECT patient_code FROM patients
            WHERE phone = ? OR (? IS NOT NULL AND lower(email) = ?)
            """,
            (phone_clean, email_clean, email_clean),
        ).fetchone()
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error": {
                        "code": "DUPLICATE_PATIENT",
                        "message": f"Patient already registered with matching phone/email ({dup['patient_code']}).",
                        "details": {"existing_code": dup["patient_code"]},
                    }
                },
            )

        last = conn.execute("SELECT COALESCE(MAX(id), 1000) AS m FROM patients").fetchone()["m"]
        patient_code = f"PAT-{1000 + int(last) + 1}"
        cur = conn.execute(
            """
            INSERT INTO patients (
                patient_code, full_name, age, dob, sex, phone, email, address,
                blood_group, emergency_contact, arrival_mode
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                patient_code,
                payload.full_name.strip(),
                payload.age,
                payload.dob,
                payload.sex,
                phone_clean,
                email_clean,
                payload.address,
                payload.blood_group,
                payload.emergency_contact,
                payload.arrival_mode,
            ),
        )
        row = conn.execute("SELECT * FROM patients WHERE id = ?", (cur.lastrowid,)).fetchone()
    record_security_audit(current_user["full_name"], "PATIENT_REGISTERED", patient_code, payload.full_name)
    return dict(row)


@router.get("/{patient_id}")
def get_patient(
    patient_id: int,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Fetch single patient profile with strict IDOR protection for PATIENT role."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Patient not found")
        if current_user["role"] == "PATIENT" and row["user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Patients can only view their own profile.")
    return dict(row)


@router.patch("/{patient_id}")
def update_patient(
    patient_id: int,
    payload: PatientUpdateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Update contact/profile details; PATIENT can only update their own record."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Patient not found")
        if current_user["role"] == "PATIENT" and row["user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Patients can only update their own profile.")
        conn.execute(
            """
            UPDATE patients
            SET phone = COALESCE(?, phone),
                email = COALESCE(?, email),
                address = COALESCE(?, address),
                emergency_contact = COALESCE(?, emergency_contact),
                blood_group = COALESCE(?, blood_group)
            WHERE id = ?
            """,
            (payload.phone, payload.email, payload.address, payload.emergency_contact, payload.blood_group, patient_id),
        )
        updated = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
    record_security_audit(current_user["full_name"], "PATIENT_UPDATED", row["patient_code"], "Profile updated")
    return dict(updated)
