"""Comprehensive Backend Test Suite for HOSPIQ AI (4-Role RBAC, Demo Mode, Appointments, Payments, Inventory, Sensors, Triage HITL)."""

from __future__ import annotations

import os
import sys
import time
import unittest
from pathlib import Path

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from config import settings  # noqa: E402
from database import init_db  # noqa: E402
from routers import admin_ops, appointments, auth, inventory, patients, payments, sensors, triage  # noqa: E402
from schemas import TriageSynthesizeRequest, VerifyTriageRequest  # noqa: E402
from services.auth_service import get_current_user, require_roles  # noqa: E402


class TestHospiqComplete(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        init_db()

    def _login(self, username: str, role: str, password: str = "HospiqDemo#2026!") -> tuple[str, dict]:
        res = auth.login(auth.LoginRequest(identifier=username, password=password, role=role))
        return res["access_token"], res["user"]

    def _user_from_token(self, token: str) -> dict:
        creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        return get_current_user(creds)

    def test_01_demo_config_and_login_validation(self) -> None:
        cfg = auth.get_demo_config()
        self.assertTrue(cfg["demo_mode"])
        self.assertEqual(len(cfg["accounts"]), 5)

        # Wrong password -> 401
        with self.assertRaises(HTTPException) as ctx:
            auth.login(auth.LoginRequest(identifier="reception", password="wrong", role="RECEPTIONIST"))
        self.assertEqual(ctx.exception.status_code, 401)

        # Role mismatch -> 403
        with self.assertRaises(HTTPException) as ctx2:
            auth.login(auth.LoginRequest(identifier="reception", password="HospiqDemo#2026!", role="DOCTOR"))
        self.assertEqual(ctx2.exception.status_code, 403)

        # Valid login for all 5 roles + /auth/me + logout revocation
        for uname, role in [
            ("superadmin", "SUPER_ADMIN"),
            ("reception", "RECEPTIONIST"),
            ("nurse.patel", "NURSE"),
            ("dr.sharma", "DOCTOR"),
            ("patient.demo", "PATIENT"),
        ]:
            tok, usr = self._login(uname, role)
            self.assertEqual(usr["role"], role)
            me = self._user_from_token(tok)
            self.assertEqual(me["username"], uname)

        # Logout revokes session
        tok_r, _ = self._login("reception", "RECEPTIONIST")
        me_r = self._user_from_token(tok_r)
        auth.logout(me_r)
        with self.assertRaises(HTTPException) as ctx3:
            self._user_from_token(tok_r)
        self.assertEqual(ctx3.exception.status_code, 401)

    def test_02_rbac_and_patient_isolation(self) -> None:
        # Unauthenticated blocked
        with self.assertRaises(HTTPException) as ctx:
            get_current_user(None)
        self.assertEqual(ctx.exception.status_code, 401)

        _, pat_u = self._login("patient.demo", "PATIENT")
        _, rec_u = self._login("reception", "RECEPTIONIST")
        _, nurse_u = self._login("nurse.patel", "NURSE")
        _, doc_u = self._login("dr.sharma", "DOCTOR")
        _, sa_u = self._login("superadmin", "SUPER_ADMIN")

        # Patient sees only own record
        pat_list = patients.list_patients(q="", current_user=pat_u)
        self.assertEqual(len(pat_list), 1)
        with self.assertRaises(HTTPException) as ctx2:
            patients.get_patient(2, current_user=pat_u)
        self.assertEqual(ctx2.exception.status_code, 403)

        # Doctor & Nurse blocked from Video & Sensor Intelligence (403)
        for clinician in (doc_u, nurse_u):
            with self.assertRaises(HTTPException) as ctx_vs:
                require_roles("RECEPTIONIST", "SUPER_ADMIN")(clinician)
            self.assertEqual(ctx_vs.exception.status_code, 403)

        # Receptionist blocked from Clinical Triage & Admin
        with self.assertRaises(HTTPException) as ctx3:
            require_roles("DOCTOR", "SUPER_ADMIN")(rec_u)
        self.assertEqual(ctx3.exception.status_code, 403)

        # Nurse cannot perform final Doctor HITL verification
        with self.assertRaises(HTTPException) as ctx5:
            require_roles("DOCTOR", "SUPER_ADMIN")(nurse_u)
        self.assertEqual(ctx5.exception.status_code, 403)

        # Super Admin can access Overview, Users, Audit Logs, ML Models
        ov = admin_ops.get_admin_overview(_=sa_u)
        self.assertIn("kpis", ov)
        self.assertGreaterEqual(len(admin_ops.list_users(_=sa_u)), 5)
        self.assertGreaterEqual(len(admin_ops.get_audit_logs(limit=10, _=sa_u)), 1)

    def test_03_patient_appointments_payments_and_receipts(self) -> None:
        _, rec_u = self._login("reception", "RECEPTIONIST")
        uniq_phone = f"+91-99{int(time.time()) % 10000000:07d}"
        pat = patients.register_patient(
            patients.PatientCreateRequest(full_name="Test Patient Synth", age=35, sex="M", phone=uniq_phone),
            current_user=rec_u,
        )
        # Duplicate phone blocked -> 409
        with self.assertRaises(HTTPException) as ctx_dup:
            patients.register_patient(
                patients.PatientCreateRequest(full_name="Dup", age=35, sex="M", phone=uniq_phone),
                current_user=rec_u,
            )
        self.assertEqual(ctx_dup.exception.status_code, 409)

        docs = appointments.list_doctors(None, _=rec_u)
        doc = docs[0]
        test_date = "2026-12-29"
        avail = appointments.get_doctor_availability(doc["id"], date=test_date, _=rec_u)
        slot = next(s["start_time"] for s in avail["slots"] if s["available"])

        apt = appointments.book_appointment(
            appointments.AppointmentBookRequest(
                patient_id=pat["id"],
                doctor_id=doc["id"],
                department_id=doc["department_id"],
                appointment_date=test_date,
                start_time=slot,
                reason="Consultation",
            ),
            current_user=rec_u,
        )
        # Double booking prevented -> 409
        with self.assertRaises(HTTPException) as ctx_dbl:
            appointments.book_appointment(
                appointments.AppointmentBookRequest(
                    patient_id=pat["id"],
                    doctor_id=doc["id"],
                    department_id=doc["department_id"],
                    appointment_date=test_date,
                    start_time=slot,
                    reason="Double",
                ),
                current_user=rec_u,
            )
        self.assertEqual(ctx_dbl.exception.status_code, 409)

        # Payment + duplicate tx_ref prevention + receipt
        tx_ref = f"TX-TEST-{apt['id']}"
        pay = payments.create_payment(
            payments.PaymentCreateRequest(appointment_id=apt["id"], payment_method="UPI", transaction_ref=tx_ref),
            current_user=rec_u,
        )
        self.assertTrue(pay["is_simulated"])
        self.assertIsNotNone(pay["receipt_number"])

        with self.assertRaises(HTTPException) as ctx_pay_dup:
            payments.create_payment(
                payments.PaymentCreateRequest(appointment_id=apt["id"], payment_method="UPI", transaction_ref=tx_ref),
                current_user=rec_u,
            )
        self.assertEqual(ctx_pay_dup.exception.status_code, 409)

        rcpt = payments.get_payment_receipt(pay["id"], current_user=rec_u)
        self.assertEqual(rcpt["receipt_number"], pay["receipt_number"])

        # Cancel appointment
        canc = appointments.cancel_appointment(apt["id"], current_user=rec_u)
        self.assertEqual(canc["status"], "CANCELLED")

    def test_04_pharmacy_inventory_guards(self) -> None:
        _, rec_u = self._login("reception", "RECEPTIONIST")
        items = inventory.list_inventory(q="", category=None, include_archived=False, _=rec_u)
        self.assertGreaterEqual(len(items), 5)

        first_id = items[0]["id"]
        inventory.stock_in(first_id, inventory.StockMoveRequest(quantity=5, reason="Restock"), current_user=rec_u)

        # Negative stock prevented -> 400
        with self.assertRaises(HTTPException) as ctx_neg:
            inventory.stock_out(first_id, inventory.StockMoveRequest(quantity=999999, reason="Excess"), current_user=rec_u)
        self.assertEqual(ctx_neg.exception.status_code, 400)

        # Expired product blocked -> 400
        expired_item = next((i for i in items if "EXPIRED" in i["alerts"]), None)
        self.assertIsNotNone(expired_item)
        with self.assertRaises(HTTPException) as ctx_exp:
            inventory.stock_out(expired_item["id"], inventory.StockMoveRequest(quantity=1, reason="Expired"), current_user=rec_u)
        self.assertEqual(ctx_exp.exception.status_code, 400)

        alerts = inventory.inventory_alerts(_=rec_u)
        self.assertGreaterEqual(len(alerts), 1)

    def test_05_sensors_and_clinical_triage_hitl(self) -> None:
        _, rec_u = self._login("reception", "RECEPTIONIST")
        _, nurse_u = self._login("nurse.patel", "NURSE")
        _, doc_u = self._login("dr.sharma", "DOCTOR")

        sim = sensors.simulate_sensor_tick(current_user=rec_u)
        self.assertTrue(sim["is_simulated"])
        alerts = sensors.get_sensor_alerts(_=rec_u)
        self.assertGreaterEqual(len(alerts), 1)

        tri = triage.synthesize_triage(
            TriageSynthesizeRequest(
                patient_name="HITL Test Patient",
                age=60,
                sex="M",
                arrival_mode="Ambulance",
                staff_name="Charge Nurse R. Patel",
                voice_transcript="Acute chest pain radiating to left arm with diaphoresis.",
            ),
            _=nurse_u,
        )
        self.assertEqual(tri.status, "PENDING_VERIFICATION")
        self.assertEqual(tri.triage_level, "RED")

        verified = triage.verify_triage_event(
            tri.id,
            VerifyTriageRequest(action="admit", staff_name="Dr. A. Sharma", clinician_notes="Admitted to ED Bay 2"),
            _=doc_u,
        )
        self.assertEqual(verified.status, "ADMITTED")

    def test_06_demo_mode_false_hides_demo_config(self) -> None:
        orig = settings.demo_mode
        try:
            settings.demo_mode = False
            cfg = auth.get_demo_config()
            self.assertFalse(cfg["demo_mode"])
            self.assertEqual(cfg["accounts"], [])
        finally:
            settings.demo_mode = orig


if __name__ == "__main__":
    unittest.main(verbosity=2)
