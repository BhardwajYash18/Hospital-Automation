"""Real Backend-Powered Telemetry for HOSPIQ AI Assistant."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from config import BACKEND_DIR, settings
from database import check_db_health
from ai_assistant.system_prompt import now_ist_str

_telemetry_lock = threading.Lock()
_llm_status: dict[str, Any] = {
    "state": "Unknown" if settings.is_gemini_configured else "Offline",
    "provider": settings.model_provider,
    "model": settings.gemini_model,
    "last_checked_ist": None,
    "last_error": None if settings.is_gemini_configured else "GEMINI_API_KEY not configured",
}


def record_llm_probe(state: str, error: str | None = None) -> None:
    """Update live LLM provider connectivity state after an actual API call or probe."""
    with _telemetry_lock:
        _llm_status["state"] = state
        _llm_status["last_checked_ist"] = now_ist_str()
        _llm_status["last_error"] = error


def _inspect_model_checkpoints() -> list[dict[str, Any]]:
    candidates = [
        {
            "name": "CSRNet Crowd Counter",
            "modality": "Video / Image",
            "path": BACKEND_DIR / "video_intelligence" / "models" / "crowd_counter" / "best.pt",
        },
        {
            "name": "YOLOv8s Person Detector",
            "modality": "Video / Image",
            "path": BACKEND_DIR / "video_intelligence" / "models" / "yolo" / "yolov8s.pt",
        },
        {
            "name": "Clinical Triage LightGBM",
            "modality": "Clinical Triage",
            "path": BACKEND_DIR / "ml" / "checkpoints" / "triage_risk_lightgbm.pkl",
        },
        {
            "name": "Clinical Triage MLP",
            "modality": "Clinical Triage",
            "path": BACKEND_DIR / "ml" / "checkpoints" / "triage_risk_mlp.pt",
        },
        {
            "name": "Sensor Anomaly Detector",
            "modality": "Sensor Intelligence",
            "path": BACKEND_DIR / "ml" / "checkpoints" / "sensor_anomaly_best.pkl",
        },
    ]
    out: list[dict[str, Any]] = []
    for item in candidates:
        p: Path = item["path"]
        exists = p.exists()
        out.append(
            {
                "name": item["name"],
                "modality": item["modality"],
                "available": exists,
                "status": "Operational" if exists else "Offline",
                "size_mb": round(p.stat().st_size / (1024 * 1024), 2) if exists else None,
            }
        )
    return out


def _inspect_video_jobs() -> dict[str, Any]:
    try:
        from video_intelligence.crowd_density.video_processor import VIDEO_JOBS

        jobs = list(VIDEO_JOBS.values())
        active = sum(1 for j in jobs if j.get("status") in ("QUEUED", "PROCESSING"))
        failed = sum(1 for j in jobs if j.get("status") == "FAILED")
        completed = [j for j in jobs if j.get("status") == "COMPLETED"]
        latest_completed = completed[-1] if completed else None
        return {
            "total_jobs": len(jobs),
            "active_jobs": active,
            "failed_jobs": failed,
            "completed_jobs": len(completed),
            "latest_completed_job_id": latest_completed.get("job_id") if latest_completed else None,
        }
    except Exception:
        return {
            "total_jobs": None,
            "active_jobs": None,
            "failed_jobs": None,
            "completed_jobs": None,
            "latest_completed_job_id": None,
        }


def get_live_telemetry(user: dict[str, Any]) -> dict[str, Any]:
    """Assemble real backend telemetry without any fabricated green states."""
    db_raw = check_db_health()
    db_state = "Operational" if db_raw == "connected" else "Offline"

    with _telemetry_lock:
        llm_snapshot = dict(_llm_status)

    if not settings.ai_assistant_enabled:
        assistant_state = "Offline"
    elif db_state == "Offline" or llm_snapshot["state"] in ("Offline", "Degraded"):
        assistant_state = "Degraded" if db_state == "Operational" else "Offline"
    elif llm_snapshot["state"] == "Operational":
        assistant_state = "Operational"
    else:
        assistant_state = "Operational" if settings.is_gemini_configured else "Degraded"

    models = _inspect_model_checkpoints()
    video_jobs = _inspect_video_jobs()

    return {
        "assistant_status": assistant_state,
        "ai_assistant_enabled": settings.ai_assistant_enabled,
        "llm_provider": {
            "provider": settings.model_provider,
            "model": settings.gemini_model,
            "configured": settings.is_gemini_configured,
            "connectivity": llm_snapshot["state"],
            "last_checked_ist": llm_snapshot["last_checked_ist"],
            "last_error": llm_snapshot["last_error"],
        },
        "database_connectivity": db_state,
        "api_health": "Operational" if db_state == "Operational" else "Degraded",
        "authenticated_role": user.get("role", "UNKNOWN"),
        "model_availability": models,
        "video_processing_jobs": video_jobs,
        "last_data_sync_ist": now_ist_str(),
    }
