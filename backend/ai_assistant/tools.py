"""Controlled, Parameterized, Role-Checked Backend Tools for HOSPIQ AI Assistant."""

from __future__ import annotations

import csv
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from config import BACKEND_DIR, settings
from database import db_session, fetch_departments_rows, fetch_queue_rows
from services.auth_service import record_security_audit
from ai_assistant.permissions import is_tool_authorized
from ai_assistant.system_prompt import CAPABILITY_REGISTRY, now_ist_str
from ai_assistant.telemetry import get_live_telemetry


def _ist_now() -> datetime:
    try:
        tz = ZoneInfo(settings.hospital_timezone)
    except Exception:
        try:
            tz = ZoneInfo("Asia/Kolkata")
        except Exception:
            tz = timezone(timedelta(hours=5, minutes=30), "IST")
    return datetime.now(tz)


def _ist_today_str() -> str:
    return _ist_now().strftime("%Y-%m-%d")


def _resolve_date_range(date_range: str | None) -> tuple[str | None, str | None]:
    """Return (start_date, end_date) inclusive in YYYY-MM-DD (IST), or (None, None) for 'all'."""
    if not date_range or date_range == "all":
        return None, None
    now = _ist_now()
    if date_range == "today":
        d = now.strftime("%Y-%m-%d")
        return d, d
    if date_range == "yesterday":
        d = (now - timedelta(days=1)).strftime("%Y-%m-%d")
        return d, d
    if date_range == "this_week":
        start = (now - timedelta(days=now.weekday())).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        return start, end
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_range):
        raise ValueError("Invalid date format; expected YYYY-MM-DD, 'today', 'yesterday', 'this_week', or 'all'.")
    return date_range, date_range


def _authorize_and_audit(user: dict[str, Any], tool_name: str, summary: str) -> None:
    role = user.get("role", "")
    if not is_tool_authorized(role, tool_name):
        raise PermissionError(f"Role '{role}' is not authorized to invoke tool '{tool_name}'.")
    try:
        record_security_audit(
            user_id=user.get("id"),
            actor_name=user.get("full_name", "Assistant"),
            actor_role=role,
            action=f"ASSISTANT_TOOL:{tool_name}",
            resource_type="ai_assistant_tool",
            resource_id=tool_name,
            details={"summary": summary},
        )
    except Exception:
        pass


def tool_get_system_health(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_system_health", "Checked live system telemetry")
    telemetry = get_live_telemetry(user)
    return {
        "source": "System health & telemetry service",
        "last_updated_ist": now_ist_str(),
        "data": telemetry,
    }


def tool_get_capability_registry(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_capability_registry", "Inspected capability registry")
    return {
        "source": "HOSPIQ capability registry",
        "last_updated_ist": now_ist_str(),
        "modules": CAPABILITY_REGISTRY,
    }


def tool_get_appointments(
    user: dict[str, Any],
    *,
    date_range: str = "today",
    status_filter: str | None = None,
) -> dict[str, Any]:
    _authorize_and_audit(user, "get_appointments", f"date_range={date_range}, status={status_filter}")
    start_date, end_date = _resolve_date_range(date_range)

    clauses: list[str] = []
    params: list[Any] = []
    if start_date and end_date:
        if start_date == end_date:
            clauses.append("a.appointment_date = ?")
            params.append(start_date)
        else:
            clauses.append("a.appointment_date BETWEEN ? AND ?")
            params.extend([start_date, end_date])
    if status_filter:
        clean_status = status_filter.strip().upper()
        if clean_status not in ("BOOKED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW"):
            raise ValueError(f"Unsupported appointment status filter: {status_filter}")
        clauses.append("a.status = ?")
        params.append(clean_status)

    role = user.get("role", "PATIENT")
    if role == "PATIENT":
        clauses.append("p.user_id = ?")
        params.append(user["id"])
    elif role == "DOCTOR":
        clauses.append("(doc.user_id = ? OR doc.full_name = ?)")
        params.extend([user["id"], user.get("full_name", "")])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT a.id, a.appointment_code, a.appointment_date, a.start_time, a.end_time,
                   a.status, a.consultation_type, a.fee_amount,
                   p.patient_code, p.full_name AS patient_name,
                   doc.full_name AS doctor_name,
                   dept.name AS department_name
            FROM appointments a
            JOIN patients p ON p.id = a.patient_id
            JOIN doctors doc ON doc.id = a.doctor_id
            JOIN departments dept ON dept.id = a.department_id
            {where_sql}
            ORDER BY a.appointment_date DESC, a.start_time ASC
            LIMIT 50
            """,
            tuple(params),
        ).fetchall()

    items = [dict(r) for r in rows]
    status_counts: dict[str, int] = {}
    dept_counts: dict[str, int] = {}
    for item in items:
        st = str(item.get("status") or "UNKNOWN")
        status_counts[st] = status_counts.get(st, 0) + 1
        dn = str(item.get("department_name") or "Unknown")
        dept_counts[dn] = dept_counts.get(dn, 0) + 1

    return {
        "source": "Appointments database",
        "last_updated_ist": now_ist_str(),
        "scope": f"date_range={date_range} ({start_date or 'all'}..{end_date or 'all'}), role_scope={role}",
        "total_count": len(items),
        "status_breakdown": status_counts,
        "department_breakdown": dept_counts,
        "records": items[:20],
    }


def tool_get_triage_queue(
    user: dict[str, Any],
    *,
    status_filter: str | None = None,
) -> dict[str, Any]:
    _authorize_and_audit(user, "get_triage_queue", f"status={status_filter}")
    clauses: list[str] = []
    params: list[Any] = []
    if status_filter:
        clean_st = status_filter.strip().upper()
        if clean_st not in ("PENDING_VERIFICATION", "ADMITTED", "DISMISSED"):
            raise ValueError(f"Unsupported triage status filter: {status_filter}")
        clauses.append("t.status = ?")
        params.append(clean_st)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        db_rows = conn.execute(
            f"""
            SELECT t.id, t.triage_code, t.triage_level, t.risk_score, t.recommended_department,
                   t.surge_warning, t.status, t.created_at, p.full_name AS patient_name
            FROM triage_events t
            JOIN patients p ON p.id = t.patient_id
            {where_sql}
            ORDER BY CASE t.triage_level WHEN 'RED' THEN 1 WHEN 'YELLOW' THEN 2 ELSE 3 END, t.created_at DESC
            LIMIT 50
            """,
            tuple(params),
        ).fetchall()
    rows = [dict(r) for r in db_rows]

    by_priority: dict[str, int] = {"RED": 0, "YELLOW": 0, "GREEN": 0}
    by_status: dict[str, int] = {}
    for r in rows:
        pri = str(r.get("triage_level") or "GREEN").upper()
        if pri in by_priority:
            by_priority[pri] += 1
        st = str(r.get("status") or "PENDING_VERIFICATION").upper()
        by_status[st] = by_status.get(st, 0) + 1

    compact_rows = [
        {
            "id": r.get("id"),
            "triage_code": r.get("triage_code"),
            "patient_name": r.get("patient_name"),
            "triage_level": r.get("triage_level"),
            "risk_score": r.get("risk_score"),
            "status": r.get("status"),
            "department": r.get("recommended_department"),
            "created_at": r.get("created_at"),
        }
        for r in rows[:20]
    ]
    return {
        "source": "Clinical triage queue",
        "last_updated_ist": now_ist_str(),
        "total_count": len(rows),
        "priority_breakdown": by_priority,
        "verification_breakdown": by_status,
        "records": compact_rows,
    }


def tool_get_triage_summary(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_triage_summary", "Triage + department capacity summary")
    queue_res = tool_get_triage_queue(user)
    depts = fetch_departments_rows()
    return {
        "source": "Clinical triage queue & departments table",
        "last_updated_ist": now_ist_str(),
        "triage": {
            "total": queue_res["total_count"],
            "priority_breakdown": queue_res["priority_breakdown"],
            "verification_breakdown": queue_res["verification_breakdown"],
        },
        "departments": [
            {
                "name": d.get("name"),
                "occupied": d.get("occupied"),
                "capacity": d.get("capacity"),
                "surge_threshold_pct": d.get("surge_threshold_pct"),
            }
            for d in depts
        ],
    }


def tool_get_voice_job_statistics(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_voice_job_statistics", "Voice transcription intake stats")
    with db_session() as conn:
        total_with_voice = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE voice_transcript IS NOT NULL AND TRIM(voice_transcript) != ''"
        ).fetchone()["c"]
        pending_review = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE voice_transcript IS NOT NULL AND TRIM(voice_transcript) != '' AND status = 'PENDING_VERIFICATION'"
        ).fetchone()["c"]
    return {
        "source": "Triage events voice transcripts (standalone voice jobs are not persisted separately)",
        "last_updated_ist": now_ist_str(),
        "triage_records_with_voice_transcript": total_with_voice,
        "pending_clinician_verification": pending_review,
        "standalone_voice_job_table": "Unavailable (transcriptions are stateless unless attached to a triage event)",
    }


def tool_get_image_job_statistics(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_image_job_statistics", "Image analysis intake stats")
    with db_session() as conn:
        total_with_image = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE image_finding_json IS NOT NULL AND TRIM(image_finding_json) != ''"
        ).fetchone()["c"]
        pending_review = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE image_finding_json IS NOT NULL AND TRIM(image_finding_json) != '' AND status = 'PENDING_VERIFICATION'"
        ).fetchone()["c"]
    return {
        "source": "Triage events image findings (standalone image analyses are not persisted separately)",
        "last_updated_ist": now_ist_str(),
        "triage_records_with_image_analysis": total_with_image,
        "pending_clinician_verification": pending_review,
        "standalone_image_job_table": "Unavailable (image analyses are stateless unless attached to a triage event)",
    }


def tool_get_sensor_alerts(user: dict[str, Any], *, severity: str | None = None) -> dict[str, Any]:
    _authorize_and_audit(user, "get_sensor_alerts", f"severity={severity}")
    clauses: list[str] = []
    params: list[Any] = []
    if severity:
        clean_sev = severity.strip().upper()
        if clean_sev not in ("CRITICAL", "WARNING", "NORMAL"):
            raise ValueError(f"Unsupported sensor severity: {severity}")
        clauses.append("a.severity = ?")
        params.append(clean_sev)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db_session() as conn:
        rows = conn.execute(
            f"""
            SELECT a.id, a.severity, a.message, a.acknowledged, a.acknowledged_by, a.created_at,
                   d.sensor_code, d.name AS sensor_name, d.location_name, d.department_name
            FROM sensor_alerts a
            JOIN sensor_devices d ON d.id = a.sensor_id
            {where_sql}
            ORDER BY a.created_at DESC
            LIMIT 25
            """,
            tuple(params),
        ).fetchall()
    alerts = [dict(r) for r in rows]
    unack = sum(1 for a in alerts if not a.get("acknowledged"))
    critical = sum(1 for a in alerts if a.get("severity") == "CRITICAL")
    warning = sum(1 for a in alerts if a.get("severity") == "WARNING")
    return {
        "source": "Sensor monitoring service (simulated telemetry)",
        "last_updated_ist": now_ist_str(),
        "total_alerts": len(alerts),
        "unacknowledged_count": unack,
        "critical_count": critical,
        "warning_count": warning,
        "alerts": alerts[:15],
    }


def tool_get_sensor_status(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_sensor_status", "Sensor device status")
    with db_session() as conn:
        devices = conn.execute(
            """
            SELECT d.id, d.sensor_code, d.name, d.location_name, d.department_name,
                   d.metric_name, d.unit, d.min_threshold, d.max_threshold, d.status,
                   d.is_simulated, d.last_updated_at,
                   (SELECT r.value FROM sensor_readings r WHERE r.sensor_id = d.id ORDER BY r.id DESC LIMIT 1) AS latest_value
            FROM sensor_devices d
            ORDER BY d.id ASC
            """
        ).fetchall()
    return {
        "source": "Sensor monitoring service (simulated telemetry)",
        "last_updated_ist": now_ist_str(),
        "device_count": len(devices),
        "devices": [dict(d) for d in devices],
    }


def tool_get_video_crowd_summary(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_video_crowd_summary", "Video jobs & crowd summary")
    jobs_summary: dict[str, Any] = {
        "total_jobs": 0,
        "active_jobs": 0,
        "failed_jobs": 0,
        "completed_jobs": 0,
        "latest_job": None,
    }
    try:
        from video_intelligence.crowd_density.video_processor import VIDEO_JOBS

        jobs = list(VIDEO_JOBS.values())
        completed = [j for j in jobs if j.get("status") == "COMPLETED"]
        latest = completed[-1] if completed else (jobs[-1] if jobs else None)
        jobs_summary = {
            "total_jobs": len(jobs),
            "active_jobs": sum(1 for j in jobs if j.get("status") in ("QUEUED", "PROCESSING")),
            "failed_jobs": sum(1 for j in jobs if j.get("status") == "FAILED"),
            "completed_jobs": len(completed),
            "latest_job": {
                "job_id": latest.get("job_id"),
                "status": latest.get("status"),
                "analytics": latest.get("analytics"),
            }
            if latest
            else None,
        }
    except Exception:
        jobs_summary["error"] = "Video job manager unavailable."

    csv_path: Path = BACKEND_DIR / "video_intelligence" / "reports" / "image_predictions" / "prediction_results.csv"
    recent_image_predictions: list[dict[str, Any]] = []
    if csv_path.exists():
        try:
            with csv_path.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
                recent_image_predictions = rows[-5:]
        except Exception:
            pass

    return {
        "source": "Video analytics job store & CSRNet image prediction log",
        "last_updated_ist": now_ist_str(),
        "video_jobs": jobs_summary,
        "recent_image_crowd_predictions": recent_image_predictions,
    }


def tool_get_model_registry(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_model_registry", "Model registry & health")
    telemetry = get_live_telemetry(user)
    return {
        "source": "Model registry & filesystem checkpoints",
        "last_updated_ist": now_ist_str(),
        "llm": telemetry["llm_provider"],
        "models": telemetry["model_availability"],
    }


def tool_get_inventory_summary(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_inventory_summary", "Pharmacy inventory summary")
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, product_code, name, category, quantity, min_stock, expiry_date, location
            FROM inventory_products
            WHERE is_archived = 0
            ORDER BY quantity ASC
            LIMIT 100
            """
        ).fetchall()
    items = [dict(r) for r in rows]
    today = _ist_today_str()
    low_stock = [i for i in items if 0 < int(i.get("quantity", 0)) <= int(i.get("min_stock", 0))]
    out_of_stock = [i for i in items if int(i.get("quantity", 0)) == 0]
    expired_or_soon = [i for i in items if str(i.get("expiry_date") or "") <= today]
    return {
        "source": "Pharmacy & Stores inventory database",
        "last_updated_ist": now_ist_str(),
        "total_active_products": len(items),
        "low_stock_count": len(low_stock),
        "out_of_stock_count": len(out_of_stock),
        "expired_count": len(expired_or_soon),
        "low_stock_items": low_stock[:10],
        "out_of_stock_items": out_of_stock[:10],
    }


def tool_get_patient_self_summary(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_patient_self_summary", "Patient own profile & payments")
    with db_session() as conn:
        patient_row = conn.execute(
            "SELECT id, patient_code, full_name, phone, email, blood_group FROM patients WHERE user_id = ? LIMIT 1",
            (user["id"],),
        ).fetchone()
        payments_rows = conn.execute(
            """
            SELECT pay.id, pay.payment_code, pay.amount, pay.status, pay.payment_method, pay.paid_at,
                   rec.receipt_number
            FROM payments pay
            LEFT JOIN payment_receipts rec ON rec.payment_id = pay.id
            JOIN patients p ON p.id = pay.patient_id
            WHERE p.user_id = ?
            ORDER BY pay.paid_at DESC
            LIMIT 10
            """,
            (user["id"],),
        ).fetchall()
    return {
        "source": "Patient profile & payments database (self-scoped)",
        "last_updated_ist": now_ist_str(),
        "profile": dict(patient_row) if patient_row else None,
        "recent_payments": [dict(r) for r in payments_rows],
    }


def tool_get_admin_operational_summary(user: dict[str, Any]) -> dict[str, Any]:
    _authorize_and_audit(user, "get_admin_operational_summary", "Super Admin full summary")
    today = _ist_today_str()
    with db_session() as conn:
        total_patients = conn.execute("SELECT COUNT(*) AS c FROM patients").fetchone()["c"]
        todays_appointments = conn.execute(
            "SELECT COUNT(*) AS c FROM appointments WHERE appointment_date = ?", (today,)
        ).fetchone()["c"]
        active_staff = conn.execute(
            "SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND role != 'PATIENT'"
        ).fetchone()["c"]
        pending_triage = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE status = 'PENDING_VERIFICATION'"
        ).fetchone()["c"]
        critical_triage = conn.execute(
            "SELECT COUNT(*) AS c FROM triage_events WHERE triage_level = 'RED' AND status = 'PENDING_VERIFICATION'"
        ).fetchone()["c"]
        unack_alerts = conn.execute(
            "SELECT COUNT(*) AS c FROM sensor_alerts WHERE acknowledged = 0"
        ).fetchone()["c"]
        low_stock_inv = conn.execute(
            "SELECT COUNT(*) AS c FROM inventory_products WHERE is_archived = 0 AND quantity <= min_stock"
        ).fetchone()["c"]
    return {
        "source": "Super Administrator operational summary",
        "last_updated_ist": now_ist_str(),
        "date_ist": today,
        "kpis": {
            "total_patients": total_patients,
            "todays_appointments_ist": todays_appointments,
            "active_staff": active_staff,
            "pending_triage_verifications": pending_triage,
            "critical_pending_triage": critical_triage,
            "unacknowledged_sensor_alerts": unack_alerts,
            "low_stock_inventory_items": low_stock_inv,
        },
    }
