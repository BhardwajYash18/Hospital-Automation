"""Real-data KPI aggregation across triage, appointments, payments, inventory, sensors, odour, and CSRNet."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from config import BACKEND_DIR
from database import db_session, fetch_departments_rows, fetch_queue_rows, now_iso
from schemas import (
    AdminKpis,
    DoctorKpis,
    KpiRoleKey,
    NurseKpis,
    PharmacistKpis,
    ReceptionistKpis,
    RoleKpisResponse,
)


def _parse_iso(val: Any) -> datetime | None:
    if not val:
        return None
    raw = str(val).strip()
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
            try:
                return datetime.strptime(raw, fmt).replace(tzinfo=timezone.utc)
            except Exception:
                continue
        return None


def _avg_minutes_diff(pairs: list[tuple[Any, Any]]) -> float | None:
    diffs: list[float] = []
    for start_raw, end_raw in pairs:
        s_dt = _parse_iso(start_raw)
        e_dt = _parse_iso(end_raw)
        if s_dt is None or e_dt is None:
            continue
        delta_m = (e_dt - s_dt).total_seconds() / 60.0
        if 0.0 <= delta_m <= 1440.0:
            diffs.append(delta_m)
    if not diffs:
        return None
    return round(sum(diffs) / len(diffs), 1)


def _latest_csrnet_crowd() -> tuple[int, str]:
    """Read latest CSRNet crowd prediction from video_intelligence outputs if available."""
    candidates = [
        BACKEND_DIR / "video_intelligence" / "reports" / "image_predictions" / "prediction_results.csv",
        BACKEND_DIR / "video_intelligence" / "reports" / "predictions.csv",
    ]
    best_count = 0
    best_ts = ""
    for path in candidates:
        if not path.exists():
            continue
        try:
            with path.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            if not rows:
                continue
            last = rows[-1]
            raw_cnt = (
                last.get("csrnet_rounded_count")
                or last.get("csrnet_predicted_count")
                or last.get("predicted_count")
                or "0"
            )
            cnt = max(0, int(round(float(raw_cnt))))
            ts = str(last.get("timestamp") or "")
            if ts >= best_ts:
                best_ts = ts
                best_count = cnt
        except Exception:
            continue

    if best_count >= 35:
        status = "High"
    elif best_count >= 18:
        status = "Moderate"
    elif best_count > 0:
        status = "Normal"
    else:
        status = "No Recent Scan"
    return best_count, status


def _read_sensor_db_alerts() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    try:
        import sensor_store

        alerts = sensor_store.list_alerts(asset_id=None, status=None, rule=None, limit=200)
        assets = {a["asset_id"]: a for a in sensor_store.list_assets()}
        return alerts, assets
    except Exception:
        return [], {}


def _count_odour_open_alerts() -> int:
    csv_path = BACKEND_DIR / "processed_data" / "odour_telemetry.csv"
    if not csv_path.exists():
        return 0
    try:
        latest_by_eq: dict[str, str] = {}
        with csv_path.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                eq = str(row.get("equipment_id") or "").strip()
                st = str(row.get("odour_status") or "").strip().upper()
                if eq:
                    latest_by_eq[eq] = st
        return sum(1 for st in latest_by_eq.values() if st in ("ODOUR_ALERT", "ELEVATED"))
    except Exception:
        return 0


def _collect_triage_rows() -> list[dict[str, Any]]:
    """Fetch triage rows from SQLite including DISMISSED records, falling back cleanly."""
    try:
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT te.*, p.created_at AS patient_created_at
                FROM triage_events te
                LEFT JOIN patients p ON p.id = te.patient_id
                ORDER BY te.id DESC
                """
            ).fetchall()
            if rows:
                return [dict(r) for r in rows]
    except Exception:
        pass

    try:
        pending, admitted, _, _ = fetch_queue_rows()
        return [*pending, *admitted]
    except Exception:
        return []


def _expected_level_from_risk(risk_score: int) -> str:
    if risk_score >= 75:
        return "RED"
    if risk_score >= 40:
        return "YELLOW"
    return "GREEN"


def _compute_doctor_kpis() -> DoctorKpis:
    rows = _collect_triage_rows()
    pending = [r for r in rows if r.get("status") == "PENDING_VERIFICATION"]
    critical_red = [
        r for r in rows if r.get("status") != "DISMISSED" and r.get("triage_level") == "RED"
    ]
    verified = [r for r in rows if r.get("status") in ("ADMITTED", "DISMISSED")]
    avg_review = _avg_minutes_diff([(r.get("created_at"), r.get("verified_at")) for r in verified])

    agreement_pct: float | None = None
    if verified:
        agreed = 0
        for r in verified:
            notes = str(r.get("clinician_notes") or "").lower()
            if "override" in notes:
                continue
            expected = _expected_level_from_risk(int(r.get("risk_score") or 50))
            if r.get("triage_level") == expected:
                agreed += 1
        agreement_pct = round((agreed / len(verified)) * 100.0, 1)

    alerts, assets = _read_sensor_db_alerts()
    red_facility = 0
    for a in alerts:
        if a.get("status") == "open" and str(a.get("triage_level", "")).upper() == "RED":
            asset = assets.get(a.get("asset_id", ""), {})
            hay = f"{a.get('asset_id', '')} {asset.get('name', '')} {asset.get('location', '')}".lower()
            if any(k in hay for k in ("ot", "icu", "er", "emergency", "trauma")):
                red_facility += 1

    try:
        with db_session() as conn:
            icu_red = conn.execute(
                """
                SELECT COUNT(*) AS c
                FROM sensor_alerts sa
                JOIN sensor_devices sd ON sd.id = sa.sensor_id
                WHERE sa.acknowledged = 0 AND sa.severity = 'CRITICAL'
                  AND (lower(sd.department_name) LIKE '%cardio%'
                       OR lower(sd.department_name) LIKE '%emerg%'
                       OR lower(sd.location_name) LIKE '%critical%'
                       OR lower(sd.location_name) LIKE '%ot%')
                """
            ).fetchone()["c"]
            red_facility += int(icu_red)
    except Exception:
        pass

    return DoctorKpis(
        pending_hitl_verifications=len(pending),
        critical_red_cases=len(critical_red),
        avg_intake_to_review_mins=avg_review,
        ai_agreement_rate_pct=agreement_pct,
        active_facility_red_alerts=red_facility,
    )


def _compute_nurse_kpis() -> NurseKpis:
    rows = _collect_triage_rows()
    waiting = [r for r in rows if r.get("status") in ("PENDING_VERIFICATION", "ADMITTED")]
    red_cnt = sum(1 for r in waiting if r.get("triage_level") == "RED")
    yellow_cnt = sum(1 for r in waiting if r.get("triage_level") == "YELLOW")
    green_cnt = sum(1 for r in waiting if r.get("triage_level") == "GREEN")

    unverified_mm = sum(
        1
        for r in rows
        if r.get("status") == "PENDING_VERIFICATION"
        and (
            bool(r.get("voice_transcript"))
            or bool(r.get("image_finding_json"))
            or bool(r.get("video_events_json"))
        )
    )
    avg_door = _avg_minutes_diff(
        [(r.get("patient_created_at"), r.get("created_at")) for r in rows if r.get("patient_created_at")]
    )

    distress_cnt = 0
    for r in rows:
        if r.get("status") == "DISMISSED":
            continue
        raw_vid = r.get("video_events_json")
        if not raw_vid:
            continue
        try:
            vid_obj = json.loads(raw_vid) if isinstance(raw_vid, str) else raw_vid
            for ev in (vid_obj or {}).get("events", []):
                if ev.get("event_type") in ("FALL_COLLAPSE", "IMMOBILITY", "DISTRESS"):
                    distress_cnt += 1
        except Exception:
            continue

    crowd_cnt, crowd_status = _latest_csrnet_crowd()
    return NurseKpis(
        waiting_queue_total=len(waiting),
        waiting_red=red_cnt,
        waiting_yellow=yellow_cnt,
        waiting_green=green_cnt,
        unverified_multimodal_intakes=unverified_mm,
        avg_door_to_triage_mins=avg_door,
        active_distress_events=distress_cnt,
        ward_crowd_level=crowd_cnt,
        ward_crowd_status=crowd_status,
    )


def _compute_pharmacist_kpis() -> PharmacistKpis:
    pending_rx = 0
    low_stock = 0
    expiring_30d = 0
    daily_dispensed = 0
    fridge_alerts = 0

    try:
        with db_session() as conn:
            pending_rx = int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM triage_events WHERE status = 'ADMITTED'"
                ).fetchone()["c"]
            )
            low_stock = int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM inventory_products WHERE is_archived = 0 AND quantity <= min_stock"
                ).fetchone()["c"]
            )
            expiring_30d = int(
                conn.execute(
                    """
                    SELECT COUNT(*) AS c FROM inventory_products
                    WHERE is_archived = 0
                      AND expiry_date >= date('now')
                      AND expiry_date <= date('now', '+30 day')
                    """
                ).fetchone()["c"]
            )
            daily_dispensed = int(
                conn.execute(
                    """
                    SELECT COUNT(*) AS c FROM inventory_movements
                    WHERE action = 'STOCK_OUT' AND date(created_at) = date('now')
                    """
                ).fetchone()["c"]
            )
            fridge_alerts += int(
                conn.execute(
                    """
                    SELECT COUNT(*) AS c
                    FROM sensor_alerts sa
                    JOIN sensor_devices sd ON sd.id = sa.sensor_id
                    WHERE sa.acknowledged = 0
                      AND (sd.sensor_type = 'COLD_CHAIN' OR lower(sd.name) LIKE '%fridge%' OR lower(sd.name) LIKE '%vaccine%')
                    """
                ).fetchone()["c"]
            )
    except Exception:
        pass

    alerts, assets = _read_sensor_db_alerts()
    for a in alerts:
        if a.get("status") != "open":
            continue
        asset = assets.get(a.get("asset_id", ""), {})
        hay = f"{a.get('asset_id', '')} {asset.get('name', '')} {asset.get('asset_type', '')} {a.get('metric', '')}".lower()
        if any(k in hay for k in ("fridge", "vaccine", "cold")):
            fridge_alerts += 1

    return PharmacistKpis(
        pending_prescriptions=pending_rx,
        low_stock_alerts=low_stock,
        expiring_soon_30d=expiring_30d,
        cold_chain_fridge_alerts=fridge_alerts,
        daily_dispensed_count=daily_dispensed,
    )


def _compute_receptionist_kpis() -> ReceptionistKpis:
    checked_in = 0
    total_today = 0
    avg_wait: float | None = None
    no_show_pct = 0.0
    pending_pay_cnt = 0
    pending_pay_amt = 0.0

    try:
        with db_session() as conn:
            today_rows = conn.execute(
                "SELECT * FROM appointments WHERE appointment_date = date('now')"
            ).fetchall()
            active_today = [r for r in today_rows if r["status"] != "CANCELLED"]
            total_today = len(active_today)
            checked_in = sum(1 for r in active_today if r["status"] in ("CHECKED_IN", "COMPLETED"))

            wait_pairs = []
            for r in active_today:
                if r["checked_in_at"]:
                    sched_iso = f"{r['appointment_date']}T{r['start_time']}:00Z"
                    wait_pairs.append((sched_iso, r["checked_in_at"]))
            avg_wait = _avg_minutes_diff(wait_pairs)

            all_appts = conn.execute("SELECT status FROM appointments").fetchall()
            if all_appts:
                ns = sum(1 for r in all_appts if r["status"] == "NO_SHOW")
                no_show_pct = round((ns / len(all_appts)) * 100.0, 1)

            unpaid_rows = conn.execute(
                """
                SELECT a.fee_amount
                FROM appointments a
                WHERE a.status NOT IN ('CANCELLED', 'NO_SHOW')
                  AND NOT EXISTS (
                      SELECT 1 FROM payments pay
                      WHERE pay.appointment_id = a.id AND pay.status = 'SUCCESS'
                  )
                """
            ).fetchall()
            pending_pay_rows = conn.execute(
                "SELECT amount FROM payments WHERE status = 'PENDING'"
            ).fetchall()
            pending_pay_cnt = len(unpaid_rows) + len(pending_pay_rows)
            pending_pay_amt = round(
                sum(float(r["fee_amount"]) for r in unpaid_rows)
                + sum(float(r["amount"]) for r in pending_pay_rows),
                2,
            )
    except Exception:
        pass

    crowd_cnt, crowd_status = _latest_csrnet_crowd()
    return ReceptionistKpis(
        todays_appointments_checked_in=checked_in,
        todays_appointments_total=total_today,
        avg_opd_wait_mins=avg_wait,
        no_show_rate_pct=no_show_pct,
        pending_payments_count=pending_pay_cnt,
        pending_payments_amount=pending_pay_amt,
        opd_lobby_crowd_level=crowd_cnt,
        opd_lobby_crowd_status=crowd_status,
    )


def _compute_admin_kpis() -> AdminKpis:
    throughput = 0
    revenue_today = 0.0
    hitl_pct = 100.0
    surge_status = "Normal"
    util_pct = 0.0
    open_alerts = 0
    mttr_mins: float | None = None

    try:
        depts = fetch_departments_rows()
        total_cap = sum(int(d.get("capacity") or 0) for d in depts)
        total_occ = sum(int(d.get("occupied") or 0) for d in depts)
        if total_cap > 0:
            util_pct = round((total_occ / total_cap) * 100.0, 1)
        is_surging = any(
            (int(d.get("occupied") or 0) / max(int(d.get("capacity") or 1), 1)) * 100.0
            >= int(d.get("surge_threshold_pct") or 85)
            for d in depts
        )
        max_pct = max(
            [
                (int(d.get("occupied") or 0) / max(int(d.get("capacity") or 1), 1)) * 100.0
                for d in depts
            ],
            default=0.0,
        )
        surge_status = "SURGE ACTIVE" if is_surging else ("Elevated" if max_pct >= 70.0 else "Normal")
    except Exception:
        pass

    triage_rows = _collect_triage_rows()
    if triage_rows:
        verified_cnt = sum(1 for r in triage_rows if r.get("status") in ("ADMITTED", "DISMISSED"))
        hitl_pct = round((verified_cnt / len(triage_rows)) * 100.0, 1)

    try:
        with db_session() as conn:
            admitted_today = int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM triage_events WHERE status = 'ADMITTED' AND date(created_at) = date('now')"
                ).fetchone()["c"]
            )
            checked_today = int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = date('now') AND status IN ('CHECKED_IN', 'COMPLETED')"
                ).fetchone()["c"]
            )
            throughput = admitted_today + checked_today

            rev = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE status = 'SUCCESS' AND date(paid_at) = date('now')"
            ).fetchone()["s"]
            revenue_today = round(float(rev or 0.0), 2)

            open_alerts += int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM sensor_alerts WHERE acknowledged = 0 AND severity IN ('CRITICAL', 'WARNING')"
                ).fetchone()["c"]
            )
    except Exception:
        pass

    sensor_alerts, _ = _read_sensor_db_alerts()
    open_alerts += sum(
        1
        for a in sensor_alerts
        if a.get("status") == "open" and str(a.get("triage_level", "")).upper() in ("RED", "YELLOW")
    )
    open_alerts += _count_odour_open_alerts()

    mttr_pairs = [
        (a.get("detected_ts"), a.get("verified_at"))
        for a in sensor_alerts
        if a.get("status") in ("approved", "dismissed") and a.get("verified_at")
    ]
    if not mttr_pairs:
        mttr_pairs = [
            (r.get("created_at"), r.get("verified_at"))
            for r in triage_rows
            if r.get("status") in ("ADMITTED", "DISMISSED") and r.get("verified_at")
        ]
    mttr_mins = _avg_minutes_diff(mttr_pairs)

    return AdminKpis(
        daily_patient_throughput=throughput,
        surge_status=surge_status,
        dept_utilization_pct=util_pct,
        open_facility_and_odour_alerts=open_alerts,
        alert_mttr_mins=mttr_mins,
        revenue_collected_today=revenue_today,
        hitl_compliance_pct=hitl_pct,
    )


def build_role_kpis(role_key: KpiRoleKey) -> RoleKpisResponse:
    """Compute typed KPI payload for the requested clinical/operational role."""
    payload = RoleKpisResponse(role=role_key, generated_at=now_iso())
    if role_key == "DOCTOR":
        payload.doctor = _compute_doctor_kpis()
    elif role_key == "NURSE":
        payload.nurse = _compute_nurse_kpis()
    elif role_key == "PHARMACIST":
        payload.pharmacist = _compute_pharmacist_kpis()
    elif role_key == "RECEPTIONIST":
        payload.receptionist = _compute_receptionist_kpis()
    else:
        payload.admin = _compute_admin_kpis()
    return payload
