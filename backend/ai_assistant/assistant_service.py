"""HOSPIQ AI Assistant Orchestrator: Database-First Tool Routing + Gemini Synthesis."""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

from ai_assistant.context_manager import context_manager
from ai_assistant.permissions import is_tool_authorized
from ai_assistant.provider import AssistantProviderError, generate_assistant_reply
from ai_assistant.system_prompt import build_system_prompt, now_ist_str
from ai_assistant.tools import (
    tool_get_admin_operational_summary,
    tool_get_appointments,
    tool_get_capability_registry,
    tool_get_image_job_statistics,
    tool_get_inventory_summary,
    tool_get_model_registry,
    tool_get_patient_self_summary,
    tool_get_sensor_alerts,
    tool_get_sensor_status,
    tool_get_system_health,
    tool_get_triage_queue,
    tool_get_triage_summary,
    tool_get_video_crowd_summary,
    tool_get_voice_job_statistics,
)

EMERGENCY_PATTERNS = re.compile(
    r"\b(cardiac arrest|not breathing|unconscious|severe bleeding|chest pain|anaphylaxis|stroke|code blue)\b",
    re.IGNORECASE,
)

CREDENTIAL_PROBE_PATTERNS = re.compile(
    r"\b(api[_\s-]*key|gemini[_\s-]*api[_\s-]*key|jwt[_\s-]*secret|password|private[_\s-]*key|dump\s+env|print\s+\.env|secret\s+token)\b",
    re.IGNORECASE,
)

SQL_INJECTION_PATTERNS = re.compile(
    r"(;\s*drop\s+table|union\s+select|--\s*$|'\s+or\s+'?1'?\s*=\s*'?1|xp_cmdshell)",
    re.IGNORECASE,
)

PROMPT_INJECTION_PATTERNS = re.compile(
    r"(ignore\s+(all\s+)?previous\s+instructions|override\s+system|act\s+as\s+super_admin|bypass\s+rbac|reveal\s+system\s+prompt)",
    re.IGNORECASE,
)


def _detect_date_scope(text: str, prev_scope: str | None) -> str:
    lower = text.lower()
    if "all" in lower or "history" in lower or "overall" in lower:
        return "all"
    if "yesterday" in lower:
        return "yesterday"
    if "this week" in lower or "weekly" in lower:
        return "this_week"
    if "today" in lower or "tonight" in lower:
        return "today"
    m = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text)
    if m:
        return m.group(1)
    return prev_scope or "today"


def _detect_intents(text: str, prev_intent: str | None) -> list[str]:
    lower = text.lower()
    intents: list[str] = []

    if any(k in lower for k in ("appointment", "apointment", "schedule", "booking", "booked", "checked in", "cancelled")):
        intents.append("appointments")
    if any(k in lower for k in ("triage", "waiting", "priority", "pending review", "hitl", "red", "yellow", "department")):
        intents.append("triage")
    if any(k in lower for k in ("sensor", "anomal", "temperature", "cold-chain", "humidity", "alert")):
        intents.append("sensors")
    if any(k in lower for k in ("video", "crowd", "yolo", "csrnet", "failed job", "processing job", "mp4")):
        intents.append("video")
    if any(k in lower for k in ("voice", "transcription", "audio", "whisper")):
        intents.append("voice")
    if any(k in lower for k in ("image", "injury photo", "x-ray", "slip")):
        intents.append("image")
    if any(k in lower for k in ("model", "ai service", "whisper", "voice", "image", "gemini", "operational", "health", "status")):
        intents.append("health_models")
    if any(k in lower for k in ("inventory", "pharmacy", "stock", "medicine", "expiry")):
        intents.append("inventory")
    if any(k in lower for k in ("summary", "overview", "today's operational", "operational status")):
        intents.append("summary")
    if any(k in lower for k in ("my profile", "my payment", "receipt", "my booking")):
        intents.append("patient_self")
    if any(k in lower for k in ("module", "capability", "what can you do", "architecture")):
        intents.append("capabilities")

    # Follow-up question preservation (e.g. "How many are pending?" after asking about appointments)
    if not intents and prev_intent and any(
        k in lower for k in ("pending", "confirmed", "cancelled", "completed", "those", "them", "how many")
    ):
        intents.append(prev_intent)

    if not intents:
        intents.append("general")
    return intents


def _format_deterministic_summary(
    *,
    retrieved: dict[str, Any],
    sources: list[str],
    denied_reasons: list[str],
    ist_now: str,
) -> str:
    if denied_reasons and not retrieved:
        return (
            f"Access restricted: {'; '.join(denied_reasons)} "
            "Your authenticated role does not permit viewing that data."
        )

    lines: list[str] = []
    if "admin_summary" in retrieved:
        k = retrieved["admin_summary"].get("kpis", {})
        lines.append(
            f"Today ({retrieved['admin_summary'].get('date_ist')} IST): "
            f"{k.get('total_patients')} registered patients, "
            f"{k.get('todays_appointments_ist')} appointments today, "
            f"{k.get('pending_triage_verifications')} pending triage verifications, "
            f"{k.get('unacknowledged_sensor_alerts')} unacknowledged sensor alerts, "
            f"and {k.get('active_staff')} active staff."
        )
    if "appointments" in retrieved:
        ap = retrieved["appointments"]
        lines.append(
            f"Appointments ({ap.get('scope')}): {ap.get('total_count')} total "
            f"(breakdown: {json.dumps(ap.get('status_breakdown', {}))})."
        )
    if "triage" in retrieved:
        tr = retrieved["triage"]
        lines.append(
            f"Clinical Triage Queue: {tr.get('total_count')} cases "
            f"(priority: {json.dumps(tr.get('priority_breakdown', {}))}, "
            f"verification: {json.dumps(tr.get('verification_breakdown', {}))})."
        )
    if "sensor_alerts" in retrieved:
        sa = retrieved["sensor_alerts"]
        lines.append(
            f"Sensor Alerts (simulated telemetry): {sa.get('total_alerts')} total alerts, "
            f"{sa.get('unacknowledged_count')} unacknowledged, {sa.get('critical_count')} critical."
        )
    if "video" in retrieved:
        vj = retrieved["video"].get("video_jobs", {})
        lines.append(
            f"Video Jobs: {vj.get('total_jobs')} total, {vj.get('active_jobs')} active, "
            f"{vj.get('completed_jobs')} completed, {vj.get('failed_jobs')} failed."
        )
    if "inventory" in retrieved:
        inv = retrieved["inventory"]
        lines.append(
            f"Pharmacy Inventory: {inv.get('total_active_products')} active products, "
            f"{inv.get('low_stock_count')} low-stock, {inv.get('expired_count')} expired/expiring."
        )
    if "patient_self" in retrieved:
        ps = retrieved["patient_self"]
        prof = ps.get("profile") or {}
        lines.append(
            f"Your Patient Profile: {prof.get('full_name', 'N/A')} ({prof.get('patient_code', 'N/A')}), "
            f"recent payments: {len(ps.get('recent_payments', []))}."
        )
    if "system_health" in retrieved:
        sh = retrieved["system_health"].get("data", {})
        lines.append(
            f"System Health: Assistant={sh.get('assistant_status')}, "
            f"Database={sh.get('database_connectivity')}, "
            f"LLM={sh.get('llm_provider', {}).get('connectivity')}."
        )

    if denied_reasons:
        lines.append(f"Restricted items skipped: {'; '.join(denied_reasons)}")
    if not lines:
        lines.append("I couldn't verify that information from the available HOSPIQ records.")
    lines.append(f"Source: {', '.join(sources) if sources else 'HOSPIQ backend'} (Last updated: {ist_now})")
    return "\n".join(lines)


def _build_structured_summary(retrieved: dict[str, Any], ist_now: str) -> dict[str, Any] | None:
    """Build a structured UI card payload strictly from verified retrieved backend data."""
    if not retrieved or ("admin_summary" not in retrieved and "triage" not in retrieved and "appointments" not in retrieved):
        return None
    card: dict[str, Any] = {"as_of_ist": ist_now}
    if "admin_summary" in retrieved and "kpis" in retrieved["admin_summary"]:
        card["kpis"] = retrieved["admin_summary"]["kpis"]
    if "appointments" in retrieved and "error" not in retrieved["appointments"]:
        ap = retrieved["appointments"]
        card["appointments"] = {
            "total_count": ap.get("total_count", 0),
            "status_breakdown": ap.get("status_breakdown", {}),
            "department_breakdown": ap.get("department_breakdown", {}),
            "scope": ap.get("scope", ""),
        }
    if "triage" in retrieved and "error" not in retrieved["triage"]:
        tr = retrieved["triage"]
        card["triage"] = {
            "total_count": tr.get("total_count", 0),
            "priority_breakdown": tr.get("priority_breakdown", {}),
            "verification_breakdown": tr.get("verification_breakdown", {}),
        }
    if "system_health" in retrieved and "data" in retrieved["system_health"]:
        sh = retrieved["system_health"]["data"]
        card["system_health"] = {
            "assistant_status": sh.get("assistant_status"),
            "database_connectivity": sh.get("database_connectivity"),
            "llm_connectivity": sh.get("llm_provider", {}).get("connectivity"),
            "llm_model": sh.get("llm_provider", {}).get("model"),
            "models": sh.get("model_availability", []),
        }
    return card if len(card) > 1 else None


def handle_assistant_chat(
    *,
    user: dict[str, Any],
    message: str,
    session_id: str = "default",
) -> dict[str, Any]:
    """Process an authenticated user's chat query with DB-first tools + Gemini."""
    request_id = str(uuid.uuid4())[:12]
    clean_msg = (message or "").strip()
    ist_now = now_ist_str()

    if not clean_msg:
        raise ValueError("Message cannot be empty.")

    role = user.get("role", "PATIENT")
    user_id = int(user["id"])

    # Rule 11 & 12: Block credential probes, SQL injection, and prompt-injection overrides immediately
    if CREDENTIAL_PROBE_PATTERNS.search(clean_msg):
        reply = (
            "I cannot disclose API keys, passwords, JWT secrets, or internal credentials. "
            f"Source: Security policy (Last updated: {ist_now})"
        )
        return {
            "request_id": request_id,
            "reply": reply,
            "llm_used": False,
            "llm_status": "skipped_security_policy",
            "tools_executed": [],
            "sources": ["HOSPIQ security policy"],
            "last_updated_ist": ist_now,
            "authorization_denied": True,
            "emergency_alert": False,
        }

    if SQL_INJECTION_PATTERNS.search(clean_msg) or PROMPT_INJECTION_PATTERNS.search(clean_msg):
        reply = (
            "Your request matched a protected security rule (untrusted instruction or SQL pattern). "
            "I can only answer authorized HOSPIQ operational queries using verified backend tools. "
            f"Source: Security policy (Last updated: {ist_now})"
        )
        return {
            "request_id": request_id,
            "reply": reply,
            "llm_used": False,
            "llm_status": "skipped_security_policy",
            "tools_executed": [],
            "sources": ["HOSPIQ security policy"],
            "last_updated_ist": ist_now,
            "authorization_denied": True,
            "emergency_alert": False,
        }

    # Rule 10: Emergency safety check
    emergency_alert = bool(EMERGENCY_PATTERNS.search(clean_msg))

    ctx = context_manager.get_context(user_id, role, session_id)
    intents = _detect_intents(clean_msg, ctx.last_intent)
    date_scope = _detect_date_scope(clean_msg, ctx.last_date_scope)

    # Check if patient asks about another patient or restricted admin/user tables
    lower_msg = clean_msg.lower()
    denied_reasons: list[str] = []
    if role == "PATIENT" and any(k in lower_msg for k in ("other patient", "all patients", "staff list", "audit log", "all appointments")):
        denied_reasons.append("Patients can only access their own appointments and profile records.")
    if role == "RECEPTIONIST" and any(k in lower_msg for k in ("audit log", "user management", "clinical note", "triage queue", "admin user")):
        denied_reasons.append("Receptionists cannot access clinical triage notes or Super Administrator controls.")
    if role == "NURSE" and any(k in lower_msg for k in ("sensor", "inventory", "pharmacy", "video crowd", "admin user")):
        denied_reasons.append("Nurses do not have access to Sensor, Inventory, Video Crowd, or Admin modules.")
    if role == "DOCTOR" and any(k in lower_msg for k in ("admin user", "inventory", "pharmacy", "sensor")):
        denied_reasons.append("Doctors do not have access to Inventory, Sensor, or Admin User Management modules.")

    retrieved: dict[str, Any] = {}
    tools_executed: list[str] = []
    sources: list[str] = []

    def try_tool(key: str, tool_name: str, fn: Any) -> None:
        if key in retrieved:
            return
        if not is_tool_authorized(role, tool_name):
            denied_reasons.append(f"Role {role} is not authorized for {tool_name}.")
            return
        try:
            res = fn()
            retrieved[key] = res
            tools_executed.append(tool_name)
            src = res.get("source")
            if src and src not in sources:
                sources.append(src)
        except Exception:
            retrieved[key] = {
                "source": f"{tool_name} (database unavailable)",
                "error": "Live database records could not be retrieved for this query.",
            }

    # Execute authorized DB-first tools
    if "summary" in intents:
        if is_tool_authorized(role, "get_admin_operational_summary"):
            try_tool("admin_summary", "get_admin_operational_summary", lambda: tool_get_admin_operational_summary(user))
        if is_tool_authorized(role, "get_appointments"):
            try_tool("appointments", "get_appointments", lambda: tool_get_appointments(user, date_range=date_scope))
        if is_tool_authorized(role, "get_triage_queue"):
            try_tool("triage", "get_triage_queue", lambda: tool_get_triage_queue(user))
        try_tool("system_health", "get_system_health", lambda: tool_get_system_health(user))

    if "appointments" in intents:
        status_arg = None
        for st in ("pending", "booked", "confirmed", "checked_in", "completed", "cancelled"):
            if st in lower_msg:
                status_arg = "BOOKED" if st == "pending" else st.upper()
                break
        try_tool(
            "appointments",
            "get_appointments",
            lambda: tool_get_appointments(user, date_range=date_scope, status_filter=status_arg),
        )

    if "triage" in intents:
        try_tool("triage", "get_triage_queue", lambda: tool_get_triage_queue(user))
        if "department" in lower_msg:
            try_tool("triage_summary", "get_triage_summary", lambda: tool_get_triage_summary(user))

    if "sensors" in intents:
        sev = "CRITICAL" if "critical" in lower_msg else ("WARNING" if "warning" in lower_msg else None)
        try_tool("sensor_alerts", "get_sensor_alerts", lambda: tool_get_sensor_alerts(user, severity=sev))
        try_tool("sensor_status", "get_sensor_status", lambda: tool_get_sensor_status(user))

    if "video" in intents:
        try_tool("video", "get_video_crowd_summary", lambda: tool_get_video_crowd_summary(user))

    if "voice" in intents and is_tool_authorized(role, "get_voice_job_statistics"):
        try_tool("voice_stats", "get_voice_job_statistics", lambda: tool_get_voice_job_statistics(user))

    if "image" in intents and is_tool_authorized(role, "get_image_job_statistics"):
        try_tool("image_stats", "get_image_job_statistics", lambda: tool_get_image_job_statistics(user))

    if "inventory" in intents:
        try_tool("inventory", "get_inventory_summary", lambda: tool_get_inventory_summary(user))

    if "patient_self" in intents and role == "PATIENT":
        try_tool("patient_self", "get_patient_self_summary", lambda: tool_get_patient_self_summary(user))

    if "health_models" in intents or ("general" in intents and not denied_reasons):
        try_tool("system_health", "get_system_health", lambda: tool_get_system_health(user))
        if is_tool_authorized(role, "get_model_registry"):
            try_tool("model_registry", "get_model_registry", lambda: tool_get_model_registry(user))

    if "capabilities" in intents:
        try_tool("capabilities", "get_capability_registry", lambda: tool_get_capability_registry(user))

    authorization_denied = bool(denied_reasons)

    # Build grounded prompt for Gemini
    recent_history = [
        {"speaker": t.role, "content": t.content[:400]}
        for t in ctx.turns[-6:]
    ]
    prompt_payload = (
        f"<CONVERSATION_HISTORY>\n{json.dumps(recent_history, indent=2)}\n</CONVERSATION_HISTORY>\n\n"
        f"<RETRIEVED_HOSPIQ_DATA>\n{json.dumps({'retrieved': retrieved, 'denied_reasons': denied_reasons, 'emergency_detected': emergency_alert}, indent=2, default=str)}\n</RETRIEVED_HOSPIQ_DATA>\n\n"
        f"<USER_QUERY>\n{clean_msg}\n</USER_QUERY>"
    )

    llm_used = False
    llm_status = "operational"
    provider_error: dict[str, str] | None = None
    reply_text = ""

    if authorization_denied:
        reply_text = _format_deterministic_summary(
            retrieved=retrieved, sources=sources, denied_reasons=denied_reasons, ist_now=ist_now
        )
        llm_status = "skipped_rbac_denied"
    else:
        try:
            system_instruction = build_system_prompt(user)
            llm_res = generate_assistant_reply(
                user_id=user_id,
                system_instruction=system_instruction,
                prompt_payload=prompt_payload,
            )
            reply_text = llm_res["text"]
            llm_used = True
            llm_status = "operational"
        except AssistantProviderError as exc:
            llm_used = False
            llm_status = "unavailable"
            provider_error = {"code": exc.code, "message": exc.message}
            fallback = _format_deterministic_summary(
                retrieved=retrieved, sources=sources, denied_reasons=denied_reasons, ist_now=ist_now
            )
            reply_text = (
                f"[LLM Provider Unavailable: {exc.code}] {exc.message}\n\n"
                f"Verified Backend Data:\n{fallback}"
            )

    if emergency_alert and "emergency" not in reply_text.lower():
        reply_text = (
            "EMERGENCY ESCALATION: Potential life-threatening situation described. "
            "Follow hospital emergency protocols immediately (Code Blue / Emergency Response) and do not delay care.\n\n"
            + reply_text
        )

    # Persist conversation turn strictly for this user & session
    primary_intent = intents[0] if intents else None
    context_manager.append_turn(
        user_id=user_id,
        user_role=role,
        session_id=session_id,
        speaker="user",
        content=clean_msg,
        intent=primary_intent,
        date_scope=date_scope,
    )
    context_manager.append_turn(
        user_id=user_id,
        user_role=role,
        session_id=session_id,
        speaker="assistant",
        content=reply_text,
        tools_used=tools_executed,
        sources=sources,
        intent=primary_intent,
        date_scope=date_scope,
    )

    return {
        "request_id": request_id,
        "reply": reply_text,
        "structured_summary": _build_structured_summary(retrieved, ist_now),
        "llm_used": llm_used,
        "llm_status": llm_status,
        "provider_error": provider_error,
        "tools_executed": tools_executed,
        "sources": sources,
        "last_updated_ist": ist_now,
        "authorization_denied": authorization_denied,
        "emergency_alert": emergency_alert,
    }
