"""Idempotent synthetic seed data for HOSPIQ AI (4 roles, appointments, payments, pharmacy, sensors)."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

from config import settings
from database import db_session, now_iso
from services.auth_service import hash_password

DEFAULT_DEMO_PASSWORD = os.getenv("HOSPIQ_DEMO_PASSWORD", "HospiqDemo#2026!")


def _today_str(offset_days: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def seed_all_demo_data() -> None:
    """Seed 4 roles, doctors, patients, appointments, payments, inventory, and simulated sensors."""
    if not settings.demo_mode:
        return
    with db_session() as conn:
        dept_rows = conn.execute("SELECT id, code, name FROM departments").fetchall()
        dept_by_code = {r["code"]: int(r["id"]) for r in dept_rows}
        if not dept_by_code:
            return

        # 1. Users (5 roles: SUPER_ADMIN, RECEPTIONIST, NURSE, DOCTOR, PATIENT — never overwrite existing)
        pw_hash = hash_password(DEFAULT_DEMO_PASSWORD)
        users = [
            ("superadmin", "superadmin@hospiq.ai", "Dr. Vikram Rao (Super Admin)", pw_hash, "SUPER_ADMIN", dept_by_code.get("ED")),
            ("reception", "reception@hospiq.ai", "Ananya Verma (Receptionist)", pw_hash, "RECEPTIONIST", dept_by_code.get("GEN")),
            ("nurse.patel", "nurse.patel@hospiq.ai", "Charge Nurse R. Patel", pw_hash, "NURSE", dept_by_code.get("ED")),
            ("dr.sharma", "dr.sharma@hospiq.ai", "Dr. A. Sharma", pw_hash, "DOCTOR", dept_by_code.get("CARD")),
            ("patient.demo", "patient.demo@hospiq.ai", "Aarav Mehta (Demo Patient)", pw_hash, "PATIENT", None),
        ]
        conn.executemany(
            """
            INSERT OR IGNORE INTO users (username, email, full_name, password_hash, role, department_id, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """,
            [(u, e, fn, ph, r, did, now_iso()) for u, e, fn, ph, r, did in users],
        )

        # 2. Doctors & Availability
        if conn.execute("SELECT COUNT(*) AS c FROM doctors").fetchone()["c"] == 0:
            dr_row = conn.execute("SELECT id FROM users WHERE username = 'dr.sharma'").fetchone()
            dr_uid = int(dr_row["id"]) if dr_row else None
            doctors = [
                (dr_uid, "DOC-101", "Dr. A. Sharma", dept_by_code.get("CARD", 1), "Cardiology & Acute Chest Care", "OPD-201", 800.0, 20, 1),
                (None, "DOC-102", "Dr. K. Menon", dept_by_code.get("ED", 1), "Emergency & Trauma", "ED-Bay-1", 900.0, 15, 1),
                (None, "DOC-103", "Dr. R. Iyer", dept_by_code.get("ORTHO", 1), "Orthopedics", "OPD-304", 650.0, 20, 1),
                (None, "DOC-104", "Dr. S. Kulkarni", dept_by_code.get("NEURO", 1), "Neurology", "OPD-402", 750.0, 30, 1),
                (None, "DOC-105", "Dr. N. Deshmukh", dept_by_code.get("GEN", 1), "General Medicine", "OPD-105", 500.0, 15, 1),
            ]
            conn.executemany(
                """
                INSERT INTO doctors (user_id, doctor_code, full_name, department_id, specialization, consultation_room, consultation_fee, slot_duration_min, is_available)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                doctors,
            )

        # 3. Synthetic Patients
        if conn.execute("SELECT COUNT(*) AS c FROM patients").fetchone()["c"] == 0:
            pat_user = conn.execute("SELECT id FROM users WHERE username = 'patient.demo'").fetchone()
            pat_uid = int(pat_user["id"]) if pat_user else None
            patients = [
                (pat_uid, "PAT-1001", "Aarav Mehta (Synthetic)", 54, "1972-04-12", "M", "+91-98000-10001", "aarav.synth@example.com", "14 MG Road, Bengaluru", "O+", "+91-98000-20001", "Walk-in"),
                (None, "PAT-1002", "Lakshmi Devi (Synthetic)", 67, "1959-09-03", "F", "+91-98000-10002", "lakshmi.synth@example.com", "22 Indiranagar, Bengaluru", "A+", "+91-98000-20002", "Wheelchair"),
                (None, "PAT-1003", "Rohan Kapoor (Synthetic)", 31, "1995-01-21", "M", "+91-98000-10003", "rohan.synth@example.com", "8 Koramangala, Bengaluru", "B+", "+91-98000-20003", "Walk-in"),
                (None, "PAT-1004", "Fatima Begum (Synthetic)", 45, "1981-07-19", "F", "+91-98000-10004", "fatima.synth@example.com", "5 Jayanagar, Bengaluru", "AB+", "+91-98000-20004", "Walk-in"),
            ]
            conn.executemany(
                """
                INSERT INTO patients (user_id, patient_code, full_name, age, dob, sex, phone, email, address, blood_group, emergency_contact, arrival_mode)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                patients,
            )

        # 4. Appointments & Payments
        if conn.execute("SELECT COUNT(*) AS c FROM appointments").fetchone()["c"] == 0:
            today = _today_str(0)
            tomorrow = _today_str(1)
            pats = {r["patient_code"]: int(r["id"]) for r in conn.execute("SELECT id, patient_code FROM patients").fetchall()}
            docs = {r["doctor_code"]: (int(r["id"]), int(r["department_id"]), float(r["consultation_fee"])) for r in conn.execute("SELECT id, doctor_code, department_id, consultation_fee FROM doctors").fetchall()}
            if pats and docs:
                appts = [
                    ("APT-2026-001", pats["PAT-1001"], docs["DOC-101"][0], docs["DOC-101"][1], today, "09:00", "09:20", "OPD", docs["DOC-101"][2], "CHECKED_IN", 1, "Follow-up ECG & blood pressure review", "Checked in at Reception Desk 1", now_iso(), "reception"),
                    ("APT-2026-002", pats["PAT-1002"], docs["DOC-101"][0], docs["DOC-101"][1], today, "09:20", "09:40", "OPD", docs["DOC-101"][2], "CONFIRMED", None, "Chest tightness evaluation", "", None, "reception"),
                    ("APT-2026-003", pats["PAT-1003"], docs["DOC-103"][0], docs["DOC-103"][1], today, "10:00", "10:20", "FOLLOW_UP", docs["DOC-103"][2], "BOOKED", None, "Right wrist sprain follow-up", "", None, "reception"),
                    ("APT-2026-004", pats["PAT-1001"], docs["DOC-105"][0], docs["DOC-105"][1], tomorrow, "10:30", "10:45", "OPD", docs["DOC-105"][2], "BOOKED", None, "Annual preventive checkup", "", None, "patient.aarav"),
                ]
                conn.executemany(
                    """
                    INSERT INTO appointments (
                        appointment_code, patient_id, doctor_id, department_id,
                        appointment_date, start_time, end_time, consultation_type, fee_amount,
                        status, queue_number, reason, notes, checked_in_at, created_by
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    appts,
                )
                apt1 = conn.execute("SELECT id, patient_id, fee_amount FROM appointments WHERE appointment_code='APT-2026-001'").fetchone()
                if apt1:
                    conn.execute(
                        """
                        INSERT INTO payments (payment_code, patient_id, appointment_id, amount, payment_method, transaction_ref, status, is_simulated, received_by)
                        VALUES ('PAY-2026-001', ?, ?, ?, 'UPI', 'DEMO-UPI-99001', 'SUCCESS', 1, 'reception')
                        """,
                        (apt1["patient_id"], apt1["id"], apt1["fee_amount"]),
                    )
                    pay1 = conn.execute("SELECT id FROM payments WHERE payment_code='PAY-2026-001'").fetchone()
                    if pay1:
                        conn.execute(
                            """
                            INSERT INTO payment_receipts (receipt_number, payment_id, issued_to, summary_text)
                            VALUES ('RCPT-2026-001', ?, 'Aarav Mehta (Synthetic)', 'Synthetic Demo Payment Receipt for APT-2026-001 (UPI)')
                            """,
                            (pay1["id"],),
                        )

        # 5. Pharmacy & Stores Inventory
        if conn.execute("SELECT COUNT(*) AS c FROM inventory_products").fetchone()["c"] == 0:
            soon_date = _today_str(20)
            expired_date = _today_str(-10)
            future_date = _today_str(365)
            products = [
                ("MED-001", "Sterile Gauze Pads (10x10cm)", "Surgical Consumables", "BATCH-SG-104", "MediCare Labs", "MedSupply Co.", 140, 50, 45.0, 75.0, future_date, "Central Store A-12"),
                ("MED-002", "N95 Respirator Masks", "PPE", "BATCH-N95-88", "SafeBreath", "MedSupply Co.", 12, 30, 80.0, 120.0, future_date, "OPD Supply Room B-03"),
                ("MED-003", "Saline IV Bag 500ml", "IV Fluids", "BATCH-IV-412", "BioFluid Corp", "HealthDist", 0, 40, 35.0, 60.0, future_date, "Pharmacy Bay C-01"),
                ("MED-004", "Insulin Glargine Pen", "Cold Chain", "BATCH-INS-22", "NovaBio", "ColdMed", 18, 25, 420.0, 550.0, soon_date, "Vaccine Fridge B"),
                ("MED-005", "Amoxicillin 500mg Strip", "Antibiotics", "BATCH-AMX-09", "Apex Pharma", "HealthDist", 24, 20, 60.0, 95.0, expired_date, "Quarantine Shelf Q-1"),
            ]
            conn.executemany(
                """
                INSERT INTO inventory_products (product_code, name, category, sku_batch, manufacturer, supplier, quantity, min_stock, purchase_price, selling_price, expiry_date, location)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                products,
            )

        # 6. Sensor Devices & Simulated Readings
        if conn.execute("SELECT COUNT(*) AS c FROM sensor_devices").fetchone()["c"] == 0:
            devices = [
                ("SENS-VACC-B", "Vaccine Refrigerator Unit B", "COLD_CHAIN", "Pharmacy Cold Bay", "General Medicine", "temperature_c", "C", 2.0, 8.0, "WARNING", 1),
                ("SENS-CLEAN-1", "Cleanroom Lab HVAC 1", "HVAC", "Diagnostics Wing", "General Medicine", "temperature_c", "C", 18.0, 23.0, "NORMAL", 1),
                ("SENS-ED-OCC", "ED Waiting Bay Occupancy", "OCCUPANCY", "Emergency Waiting", "Emergency / Trauma", "persons", "ppl", 0.0, 15.0, "NORMAL", 1),
                ("SENS-ICU-HUM", "ICU Humidity Monitor", "HUMIDITY", "Critical Care", "Cardiology", "humidity_pct", "%", 35.0, 60.0, "CRITICAL", 1),
            ]
            conn.executemany(
                """
                INSERT INTO sensor_devices (sensor_code, name, sensor_type, location_name, department_name, metric_name, unit, min_threshold, max_threshold, status, is_simulated)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                devices,
            )
            dev_map = {r["sensor_code"]: int(r["id"]) for r in conn.execute("SELECT id, sensor_code FROM sensor_devices").fetchall()}
            now = datetime.now(timezone.utc)
            readings = []
            for i in range(10):
                ts = (now - timedelta(minutes=(9 - i) * 15)).strftime("%Y-%m-%dT%H:%M:%SZ")
                v_temp = round(4.8 + (i * 0.42 if i >= 6 else (i % 2) * 0.2), 2)
                readings.append((dev_map["SENS-VACC-B"], v_temp, "WARNING" if v_temp > 8.0 else "NORMAL", 1, ts))
                readings.append((dev_map["SENS-CLEAN-1"], round(20.4 + (i % 3) * 0.3, 2), "NORMAL", 1, ts))
                readings.append((dev_map["SENS-ED-OCC"], float(8 + (i % 6)), "NORMAL", 1, ts))
                hum = round(50.0 + (i * 1.9 if i >= 7 else i * 0.4), 1)
                readings.append((dev_map["SENS-ICU-HUM"], hum, "CRITICAL" if hum > 65.0 else "NORMAL", 1, ts))
            conn.executemany(
                "INSERT INTO sensor_readings (sensor_id, value, status, is_simulated, recorded_at) VALUES (?, ?, ?, ?, ?)",
                readings,
            )
            conn.execute(
                """
                INSERT INTO sensor_alerts (sensor_id, severity, message)
                VALUES (?, 'WARNING', 'Simulated Vaccine Fridge B temperature drifted above 8.0 C threshold.'),
                       (?, 'CRITICAL', 'Simulated ICU Humidity exceeded 65% upper bound.')
                """,
                (dev_map["SENS-VACC-B"], dev_map["SENS-ICU-HUM"]),
            )
