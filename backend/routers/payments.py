"""Synthetic Demo Payment Simulator, Receipts & Reconciliation Router."""

from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from database import db_session, now_iso
from services.auth_service import get_current_user, record_security_audit, require_roles

router = APIRouter(prefix="/api/v1/payments", tags=["Payments & Billing (Demo)"])


class PaymentCreateRequest(BaseModel):
    appointment_id: int
    payment_method: str = Field(..., pattern="^(UPI|CASH|CARD|DEMO_GATEWAY)$")
    transaction_ref: str | None = Field(default=None, max_length=80)
    simulate_failure: bool = False


@router.get("")
def list_payments(current_user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    """List payments; PATIENT role only sees their own payment history."""
    with db_session() as conn:
        if current_user["role"] == "PATIENT":
            rows = conn.execute(
                """
                SELECT pay.*, a.appointment_code, p.full_name AS patient_name, p.patient_code,
                       r.receipt_number
                FROM payments pay
                JOIN appointments a ON a.id = pay.appointment_id
                JOIN patients p ON p.id = pay.patient_id
                LEFT JOIN payment_receipts r ON r.payment_id = pay.id
                WHERE p.user_id = ?
                ORDER BY pay.id DESC
                """,
                (current_user["id"],),
            ).fetchall()
        elif current_user["role"] in ("RECEPTIONIST", "SUPER_ADMIN"):
            rows = conn.execute(
                """
                SELECT pay.*, a.appointment_code, p.full_name AS patient_name, p.patient_code,
                       r.receipt_number
                FROM payments pay
                JOIN appointments a ON a.id = pay.appointment_id
                JOIN patients p ON p.id = pay.patient_id
                LEFT JOIN payment_receipts r ON r.payment_id = pay.id
                ORDER BY pay.id DESC LIMIT 200
                """
            ).fetchall()
        else:
            raise HTTPException(status_code=403, detail="Role not authorized for billing records.")
    return [{**dict(r), "is_simulated": bool(r["is_simulated"])} for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_payment(
    payload: PaymentCreateRequest,
    current_user: dict[str, Any] = Depends(require_roles("RECEPTIONIST", "PATIENT", "SUPER_ADMIN")),
) -> dict[str, Any]:
    """Process a clearly labeled synthetic demo payment and issue receipt."""
    tx_ref = (payload.transaction_ref or f"DEMO-{payload.payment_method}-{secrets.token_hex(4).upper()}").strip()

    with db_session() as conn:
        dup = conn.execute("SELECT payment_code FROM payments WHERE transaction_ref = ?", (tx_ref,)).fetchone()
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error": {
                        "code": "DUPLICATE_TRANSACTION_REF",
                        "message": f"Transaction reference '{tx_ref}' already used by {dup['payment_code']}.",
                        "details": {},
                    }
                },
            )

        apt = conn.execute(
            """
            SELECT a.*, p.user_id AS patient_user_id, p.full_name AS patient_name
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            WHERE a.id = ?
            """,
            (payload.appointment_id,),
        ).fetchone()
        if apt is None:
            raise HTTPException(status_code=404, detail="Appointment not found")
        if current_user["role"] == "PATIENT" and apt["patient_user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Cannot pay for another patient's appointment.")

        existing_paid = conn.execute(
            "SELECT payment_code FROM payments WHERE appointment_id = ? AND status = 'SUCCESS'",
            (payload.appointment_id,),
        ).fetchone()
        if existing_paid is not None:
            raise HTTPException(status_code=409, detail=f"Appointment already paid ({existing_paid['payment_code']}).")

        pay_status = "FAILED" if payload.simulate_failure else "SUCCESS"
        last = conn.execute("SELECT COALESCE(MAX(id), 0) AS m FROM payments").fetchone()["m"]
        pay_code = f"PAY-2026-{int(last) + 1:03d}"

        cur = conn.execute(
            """
            INSERT INTO payments (
                payment_code, patient_id, appointment_id, amount, payment_method,
                transaction_ref, status, is_simulated, received_by, paid_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                pay_code,
                apt["patient_id"],
                payload.appointment_id,
                float(apt["fee_amount"]),
                payload.payment_method,
                tx_ref,
                pay_status,
                current_user["username"],
                now_iso(),
            ),
        )
        pay_id = cur.lastrowid

        receipt_num = None
        if pay_status == "SUCCESS":
            receipt_num = f"RCPT-2026-{int(last) + 1:03d}"
            conn.execute(
                """
                INSERT INTO payment_receipts (receipt_number, payment_id, issued_to, summary_text)
                VALUES (?, ?, ?, ?)
                """,
                (
                    receipt_num,
                    pay_id,
                    apt["patient_name"],
                    f"Synthetic Demo Payment Receipt | {apt['appointment_code']} | {payload.payment_method} | INR {apt['fee_amount']}",
                ),
            )
            if apt["status"] == "BOOKED":
                conn.execute("UPDATE appointments SET status = 'CONFIRMED', updated_at = ? WHERE id = ?", (now_iso(), apt["id"]))

        row = conn.execute("SELECT * FROM payments WHERE id = ?", (pay_id,)).fetchone()

    record_security_audit(current_user["full_name"], f"PAYMENT_{pay_status}", pay_code, f"tx={tx_ref}")
    return {**dict(row), "is_simulated": True, "receipt_number": receipt_num}


@router.get("/{payment_id}/receipt")
def get_payment_receipt(
    payment_id: int,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT r.*, pay.payment_code, pay.amount, pay.payment_method, pay.transaction_ref,
                   pay.status, pay.is_simulated, pay.paid_at, a.appointment_code,
                   p.patient_code, p.full_name AS patient_name, p.user_id AS patient_user_id
            FROM payment_receipts r
            JOIN payments pay ON pay.id = r.payment_id
            JOIN appointments a ON a.id = pay.appointment_id
            JOIN patients p ON p.id = pay.patient_id
            WHERE pay.id = ?
            """,
            (payment_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Receipt not found")
        if current_user["role"] == "PATIENT" and row["patient_user_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Access denied to another patient's receipt.")
    return {**dict(row), "is_simulated": bool(row["is_simulated"])}
