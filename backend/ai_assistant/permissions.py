"""Role-Based Access Control (RBAC) & Suggested Questions for HOSPIQ AI Assistant."""

from __future__ import annotations

from typing import Any

# Strict tool-to-role authorization map (backend-enforced, never trusted from client)
TOOL_ROLE_ACCESS: dict[str, set[str]] = {
    "get_system_health": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR", "PATIENT"},
    "get_capability_registry": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR", "PATIENT"},
    "get_appointments": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "DOCTOR", "PATIENT"},
    "get_triage_queue": {"SUPER_ADMIN", "ADMIN", "NURSE", "DOCTOR"},
    "get_triage_summary": {"SUPER_ADMIN", "ADMIN", "NURSE", "DOCTOR"},
    "get_voice_job_statistics": {"SUPER_ADMIN", "ADMIN", "NURSE", "DOCTOR"},
    "get_image_job_statistics": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR"},
    "get_sensor_alerts": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST"},
    "get_sensor_status": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST"},
    "get_video_crowd_summary": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST"},
    "get_model_registry": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR"},
    "get_model_health": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST", "NURSE", "DOCTOR"},
    "get_inventory_summary": {"SUPER_ADMIN", "ADMIN", "RECEPTIONIST"},
    "get_patient_self_summary": {"PATIENT"},
    "get_admin_operational_summary": {"SUPER_ADMIN", "ADMIN"},
}

ROLE_SUGGESTED_QUESTIONS: dict[str, list[str]] = {
    "SUPER_ADMIN": [
        "Summarize today's operational status.",
        "Are all AI services operational?",
        "Show pending triage cases.",
        "Are there any critical sensor alerts?",
        "How many video jobs failed?",
    ],
    "RECEPTIONIST": [
        "How many appointments are scheduled today?",
        "Show pending appointments.",
        "What is the latest video crowd count?",
        "Are there any pharmacy inventory alerts?",
    ],
    "DOCTOR": [
        "Show pending clinical triage reviews.",
        "Summarize today's triage priority distribution.",
        "How many appointments are scheduled today?",
        "Which AI models are available?",
    ],
    "NURSE": [
        "Show pending triage reviews.",
        "How many patients are waiting in triage?",
        "Is the voice transcription service operational?",
        "Which AI models are available?",
    ],
    "PATIENT": [
        "Show my upcoming appointments.",
        "What is my booking and payment status?",
        "Are clinic services operational today?",
    ],
}


def is_tool_authorized(role: str, tool_name: str) -> bool:
    """Return True iff the authenticated database role is allowed to execute tool_name."""
    allowed = TOOL_ROLE_ACCESS.get(tool_name)
    if allowed is None:
        return False
    return role in allowed


def get_suggested_questions(role: str) -> list[str]:
    """Return role-scoped suggested questions."""
    return list(ROLE_SUGGESTED_QUESTIONS.get(role, ROLE_SUGGESTED_QUESTIONS["PATIENT"]))


def describe_role_scope(user: dict[str, Any]) -> str:
    """Human-readable scope summary for system prompt grounding."""
    role = user.get("role", "PATIENT")
    scopes = {
        "SUPER_ADMIN": "Organization-wide operational summaries, system health, model registry, triage queue, appointments, sensors, video analytics, and inventory.",
        "RECEPTIONIST": "Appointments, permitted patient registration summaries, video crowd analytics, sensor alerts, and pharmacy inventory. No restricted clinical notes or admin user management.",
        "DOCTOR": "Authorized clinical triage queue, triage summaries, appointments, and clinical AI status. No sensor/facility admin or user management.",
        "NURSE": "Clinical triage intake queue, pending nursing reviews, and voice/image AI operational status. Cannot independently approve/admit or access admin/sensor/inventory.",
        "PATIENT": "Own appointments, own booking/payment status, and clinic availability only. Strict isolation from all other patients and internal operations.",
    }
    return scopes.get(role, scopes["PATIENT"])
