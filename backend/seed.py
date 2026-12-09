"""Synthetic database seeder matching HOSPIQ AI (Hospiq Req Spec)."""

from __future__ import annotations

import json
import sqlite3

from database import db_session, init_db, reset_schema


def _seed_users_and_beds(conn: sqlite3.Connection) -> None:
    users = [
        ("dr_mehta", "Dr. Arjun Mehta (Synthetic)", "Doctor", "Cardiology"),
        ("nurse_priya", "Nurse Priya Sharma (Synthetic)", "Nurse", "ICU"),
        ("pharm_rohan", "Rohan Kulkarni, RPh (Synthetic)", "Pharmacist", "Pharmacy & Stores"),
        ("recep_ananya", "Ananya Iyer (Synthetic)", "Receptionist", "OPD & Admissions"),
        ("admin_kavita", "Dr. Kavita Nair (Synthetic)", "Admin", "Hospital Operations"),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO users (username, full_name, role, department, is_active)
        VALUES (?, ?, ?, ?, 1)
        """,
        users,
    )

    beds = [
        ("ICU", "ICU-Bed-4", "Occupied", "Bed-4 (PT-SYN-064)", "Critical"),
        ("ICU", "ICU-Bed-5", "Available", None, "Critical"),
        ("ICU", "ICU-Bed-6", "Cleaning", None, "Critical"),
        ("Ward 3B (Cardiology)", "Ward3B-14B", "Occupied", "Bed-14B (PT-SYN-041)", "High"),
        ("Ward 3B (Cardiology)", "Ward3B-11C", "Occupied", "Bed-11C (PT-SYN-083)", "High"),
        ("Ward 3B (Cardiology)", "Ward3B-12A", "Available", None, "Standard"),
        ("Ward 2A (General Medicine)", "Ward2A-08A", "Occupied", "Bed-08A (PT-SYN-052)", "Standard"),
        ("Ward 2A (General Medicine)", "Ward2A-09B", "Available", None, "Standard"),
        ("Ward 1A (Surgical)", "Ward1A-04", "Reserved", "Bed-4 (PT-SYN-079)", "Standard"),
        ("Ward 1A (Surgical)", "Ward1A-05", "Available", None, "Standard"),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO beds_wards (ward_name, bed_number, status, patient_ref, acuity_level)
        VALUES (?, ?, ?, ?, ?)
        """,
        beds,
    )


def _seed_clinical_pharmacy_opd(conn: sqlite3.Connection) -> None:
    orders = [
        (
            "ORD-2026-1042",
            "Bed-14B",
            "Ward 3B (Cardiology)",
            json.dumps(
                [
                    "Continue IV Heparin infusion for 24h",
                    "Draw repeat troponin at 10:00",
                    "Complete bedside Echo prior to discharge",
                ]
            ),
            "In Progress",
            "STAT",
        ),
        (
            "ORD-2026-1045",
            "Bed-08A",
            "Ward 2A (General Medicine)",
            json.dumps(
                [
                    "Administer morning Amlodipine 5mg PO",
                    "Record 08:00 vitals",
                    "Ambulation physiotherapy at 15:00",
                ]
            ),
            "In Progress",
            "Routine",
        ),
        (
            "ORD-2026-1048",
            "Bed-4",
            "ICU",
            json.dumps(
                [
                    "Inspect central line dressing integrity",
                    "Draw repeat ABG at 19:00",
                    "Hold enteral feed 4h prior to extubation readiness check",
                ]
            ),
            "Pending",
            "Urgent",
        ),
        (
            "ORD-2026-1051",
            "Bed-4 (Surgical)",
            "Ward 1A (Surgical)",
            json.dumps(
                [
                    "Complete evening surgical wound inspection",
                    "Review evening CBC hemoglobin result",
                    "Issue printed discharge medication checklist",
                ]
            ),
            "Hold",
            "Routine",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO patient_orders (order_code, patient_ref, ward, order_items, status, priority)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        orders,
    )

    voice_logs = [
        (
            "Morning 07:00-15:00",
            "2026-12-08T08:45:00Z",
            "Ward 3B (Cardiology)",
            "order_check",
            "[0:12] For Bed-14B in Ward 3B, stop IV heparin immediately and [0:34] prep patient for 14:00 discharge on oral meds only.",
            json.dumps(
                {
                    "summary": "Verbal round instructed stopping IV heparin and discharging Bed-14B at 14:00.",
                    "timestamps": ["0:12", "0:34"],
                    "tasks": ["Verify IV Heparin stop with Attending MD"],
                }
            ),
            "sample_data/ward3b_round.wav",
        ),
        (
            "Evening 15:00-23:00",
            "2026-12-08T18:35:00Z",
            "ICU",
            "triage_call",
            "[0:08] Medication clarification call after 6 PM for ICU Bed-4: hold enteral feed 4h and [0:29] draw repeat ABG at 19:00.",
            json.dumps(
                {
                    "summary": "Evening ICU Bed-4 call confirmed 19:00 ABG and 4h enteral feed hold.",
                    "timestamps": ["0:08", "0:29"],
                    "tasks": ["Draw 19:00 ABG for Bed-4"],
                }
            ),
            "sample_data/icu_bed4_evening.wav",
        ),
        (
            "Evening 15:00-23:00",
            "2026-12-08T19:10:00Z",
            "Pharmacy & Stores",
            "medication_clarification",
            "[0:15] Pharmacy clarification call after 6 PM: Cefuroxime 750 mg IV batch SYNTH-8841 expired 2026-08-15; hold dispensing from Ward 2A tray.",
            json.dumps(
                {
                    "summary": "Evening pharmacy call flagged expired Cefuroxime batch SYNTH-8841.",
                    "timestamps": ["0:15"],
                    "tasks": ["Quarantine Cefuroxime batch SYNTH-8841"],
                }
            ),
            "sample_data/pharm_clarification.wav",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO voice_logs (shift, recorded_at, ward, call_type, transcript, summary_json, file_path)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        voice_logs,
    )

    requisitions = [
        (
            "REQ-2026-309",
            "Pharmacy & Stores",
            "STORE-ICU-A2",
            json.dumps(
                [
                    {"sku": "SAL-500", "item_name": "Sterile Saline 500ml", "expected_qty": 20, "unit": "bottles"},
                    {"sku": "PPE-N95", "item_name": "N95 Respirator Box (20-pack)", "expected_qty": 5, "unit": "boxes"},
                ]
            ),
            "Boxes sealed, dry, upright, barcode labels visible",
            "Dispatched",
        ),
        (
            "REQ-2026-312",
            "Ward 2A (General Medicine)",
            "WARD-2A-MEDCAB",
            json.dumps(
                [
                    {"sku": "RL-500", "item_name": "Ringer Lactate 500ml", "expected_qty": 10, "unit": "bags"},
                    {"sku": "IV-SET", "item_name": "Sterile IV Infusion Set", "expected_qty": 4, "unit": "packs"},
                ]
            ),
            "Clean dry tray, intact seals, labels forward",
            "Dispatched",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO supply_requisitions (
            req_code, department, location_code, expected_items, condition_standard, status
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        requisitions,
    )

    opd_logs = [
        ("09:30-10:00", "OPD Main Registration Hall", "OPD-WAIT-MAIN", "Reported Active (3/3)", 3, 3, 42, 38, 8.5),
        ("10:00-11:30", "OPD Main Registration Hall", "OPD-WAIT-MAIN", "Peak Surge (1/3 Staffed)", 1, 3, 64, 35, 24.5),
        ("10:00-11:30", "Lab Sample Collection Zone", "LAB-SAMPLE-1", "Normal Flow (2/2)", 2, 2, 18, 17, 6.0),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO opd_counter_logs (
            time_slot, counter_name, zone_id, status, active_counters,
            total_counters, tokens_issued, tokens_served, avg_wait_mins
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        opd_logs,
    )


def _seed_events_correlations_tasks_alerts(conn: sqlite3.Connection) -> None:
    events = [
        (
            "EVT-2026-0001",
            "voice",
            "Cardiology",
            "ORD-2026-1042",
            "order_cross_check",
            "2026-12-08T08:45:00Z",
            "sample_data/ward3b_round.wav",
            "Audio VLOG-1 @ 0:12-0:34",
            json.dumps({"patient_ref": "Bed-14B", "verbal": "Stop IV heparin; discharge 14:00", "conflict": "ORD-2026-1042 active"}),
            "pending_review",
        ),
        (
            "EVT-2026-0002",
            "voice",
            "ICU",
            "ORD-2026-1048",
            "triage_call",
            "2026-12-08T18:35:00Z",
            "sample_data/icu_bed4_evening.wav",
            "Audio VLOG-2 @ 0:08-0:29",
            json.dumps({"patient_ref": "Bed-4", "instruction": "Hold enteral feed 4h; draw 19:00 ABG"}),
            "verified",
        ),
        (
            "EVT-2026-0003",
            "image",
            "Pharmacy & Stores",
            "REQ-2026-309",
            "shelf_discrepancy",
            "2026-12-08T09:20:00Z",
            "sample_data/icu_shelf_store_a2.png",
            "Photo IMG-STORE-A2 @ 09:20 AM",
            json.dumps({"saline_expected": 20, "saline_observed": 14, "n95_condition": "Top carton water-stained"}),
            "pending_review",
        ),
        (
            "EVT-2026-0004",
            "video",
            "OPD & Admissions",
            "OPD-WAIT-MAIN",
            "crowd_congestion",
            "2026-12-08T10:15:00Z",
            "sample_data/opd_rush_1015.mp4",
            "Video Clip VID-OPD-01 @ 10:15 AM (00:18-00:35)",
            json.dumps({"waiting_count": 26, "observed_active_counters": 1, "congestion_level": "High"}),
            "pending_review",
        ),
        (
            "EVT-2026-0005",
            "video",
            "OPD & Admissions",
            "LAB-SAMPLE-1",
            "crowd_normal",
            "2026-12-08T10:45:00Z",
            "sample_data/lab_normal_1045.mp4",
            "Video Clip VID-LAB-02 @ 10:45 AM (00:05-00:25)",
            json.dumps({"waiting_count": 4, "observed_active_counters": 2, "congestion_level": "Low"}),
            "verified",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO hospital_events (
            event_code, source_type, department, reference_id, event_type,
            event_timestamp, source_file_path, source_timestamp_or_ref, extracted_json, verification_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        events,
    )

    correlations = [
        (
            "voice_vs_orders",
            json.dumps(["EVT-2026-0001"]),
            "Bed-14B verbal round audio directed stopping IV heparin and 14:00 discharge, conflicting with active STAT order ORD-2026-1042.",
            "Audio VLOG-1 @ 0:12-0:34 vs. ORD-2026-1042",
            "Red",
            "pending_review",
        ),
        (
            "image_vs_requisition",
            json.dumps(["EVT-2026-0003"]),
            "STORE-ICU-A2 shelf photo counted 14/20 Sterile Saline 500ml (-6 shortage) and flagged a water-stained N95 box against REQ-2026-309.",
            "Photo IMG-STORE-A2 @ 09:20 AM vs. REQ-2026-309",
            "Amber",
            "pending_review",
        ),
        (
            "video_vs_opd",
            json.dumps(["EVT-2026-0004"]),
            "OPD Main Hall video @ 10:15 AM shows 26 waiting and 1/3 counter staffed (24.5 min wait) during 10:00-11:30 window.",
            "Video Clip VID-OPD-01 @ 10:15 AM vs. OPD 10:00-11:30",
            "Red",
            "pending_review",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO correlations (
            correlation_type, related_event_ids, finding, evidence_ref, severity, verification_status
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        correlations,
    )

    tasks = [
        (
            "Verify IV Heparin Discontinuation (Bed-14B)",
            "Confirm with Attending Cardiologist whether IV Heparin should continue per ORD-2026-1042 before 14:00 discharge prep.",
            "Cardiology",
            "Doctor",
            "STAT",
            "pending_review",
            "open",
            1,
            "EVT-2026-0001 · Audio @ 0:12-0:34",
        ),
        (
            "Recount Saline (-6) & Quarantine N95 Box",
            "Audit Sterile Saline 500ml shortage on REQ-2026-309 and replace water-stained N95 box at STORE-ICU-A2.",
            "Pharmacy & Stores",
            "Pharmacist",
            "High",
            "verified",
            "open",
            3,
            "EVT-2026-0003 · Photo IMG-STORE-A2 @ 09:20 AM",
        ),
        (
            "Deploy 2 Float Clerks to OPD Registration",
            "Open Counters 2 and 3 in OPD Main Registration Hall to clear 10:00-11:30 queue bottleneck.",
            "OPD & Admissions",
            "Receptionist",
            "High",
            "pending_review",
            "open",
            4,
            "EVT-2026-0004 · Video @ 10:15 AM",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO tasks (
            title, description, department, assigned_role, priority,
            approval_status, completion_status, source_event_id, evidence_ref
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        tasks,
    )

    alerts = [
        (
            "voice",
            "Red",
            "IV Heparin Verbal Stop Conflicts With ORD-2026-1042",
            "Verbal round audio for Bed-14B directed stopping IV heparin and 14:00 discharge despite active STAT order.",
            "Audio VLOG-1 @ 0:12-0:34 · ORD-2026-1042",
            "pending_review",
        ),
        (
            "image",
            "Amber",
            "ICU Store Saline Shortage (-6) & Damaged N95 Carton",
            "STORE-ICU-A2 shelf photo shows 14/20 Sterile Saline 500ml and 1 water-stained N95 respirator box.",
            "Photo IMG-STORE-A2 @ 09:20 AM · REQ-2026-309",
            "pending_review",
        ),
        (
            "video",
            "Red",
            "OPD Waiting Hall Bottleneck (26 Waiting, 1/3 Counters)",
            "Crowd spike detected at OPD Main Registration Hall during 10:00-11:30 window; no individuals identified.",
            "Video Clip VID-OPD-01 @ 10:15 AM · 00:18-00:35",
            "pending_review",
        ),
        (
            "video",
            "Green",
            "Lab Sample Zone Normal Flow (10:00-11:30)",
            "2/2 phlebotomy bays active with 4 seated patients and 6.0 min average wait.",
            "Video Clip VID-LAB-02 @ 10:45 AM · 00:05-00:25",
            "verified",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO alerts (module, severity, title, details, evidence_ref, verification_status)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        alerts,
    )

    audit_logs = [
        ("Admin", "SEED_SYSTEM", "system", "HOSPIQ_AI", "Seeded synthetic HOSPIQ AI baseline (3 modalities, zero sensors)."),
        ("Pharmacist", "VERIFY_TASK", "task", "2", "Approved saline recount and N95 quarantine task from REQ-2026-309 photo audit."),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO audit_logs (user_role, action, target_type, target_id, notes)
        VALUES (?, ?, ?, ?, ?)
        """,
        audit_logs,
    )


def seed_database(reset_existing: bool = False) -> dict[str, int]:
    """Initialize HOSPIQ AI schema and populate realistic synthetic records."""
    if reset_existing:
        reset_schema()
    else:
        init_db()

    with db_session() as conn:
        _seed_users_and_beds(conn)
        _seed_clinical_pharmacy_opd(conn)
        _seed_events_correlations_tasks_alerts(conn)

        tables = [
            "users",
            "beds_wards",
            "patient_orders",
            "voice_logs",
            "supply_requisitions",
            "opd_counter_logs",
            "hospital_events",
            "correlations",
            "tasks",
            "alerts",
            "audit_logs",
        ]
        counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
    return counts


if __name__ == "__main__":
    summary = seed_database(reset_existing=True)
    print("HOSPIQ AI synthetic database seeded:", json.dumps(summary, indent=2))
