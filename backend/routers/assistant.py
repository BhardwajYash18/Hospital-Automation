"""Unified Cross-Modality Hospital AI Assistant router (/api/v1/assistant/ask)."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends

from auth import get_current_user
from database import get_db
from schemas import (
    AssistantAskRequest,
    AssistantAskResponse,
    AssistantGeminiOutput,
    UserInfo,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import raise_api_error, record_audit_log
from services.prompts import ASSISTANT_SYSTEM_PROMPT

router = APIRouter(prefix="/api/v1/assistant", tags=["Unified AI Assistant"])


@router.post("/ask", response_model=AssistantAskResponse)
def assistant_ask(
    payload: AssistantAskRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(get_current_user),
) -> AssistantAskResponse:
    """Cross-modality Q&A across hospital_events, voice_logs, tasks, and alerts with source citations."""
    clauses: list[str] = []
    params: list[object] = []
    if payload.source_type:
        clauses.append("source_type = ?")
        params.append(payload.source_type)
    if payload.department:
        clauses.append("department LIKE ?")
        params.append(f"%{payload.department}%")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    events = conn.execute(
        f"SELECT event_code, source_type, department, reference_id, event_type, event_timestamp, source_timestamp_or_ref, extracted_json, verification_status FROM hospital_events {where_sql} ORDER BY id DESC LIMIT 15",
        params,
    ).fetchall()

    voice_logs = conn.execute(
        "SELECT id, shift, recorded_at, ward, call_type, transcript FROM voice_logs ORDER BY id DESC LIMIT 10"
    ).fetchall()
    tasks = conn.execute(
        "SELECT id, title, department, assigned_role, priority, approval_status, completion_status, evidence_ref FROM tasks ORDER BY id DESC LIMIT 10"
    ).fetchall()
    alerts = conn.execute(
        "SELECT id, module, severity, title, details, evidence_ref, verification_status, created_at FROM alerts ORDER BY id DESC LIMIT 10"
    ).fetchall()
    correlations = conn.execute(
        "SELECT id, correlation_type, related_event_ids, finding, evidence_ref, severity, verification_status FROM correlations ORDER BY id DESC LIMIT 10"
    ).fetchall()

    context = {
        "user_role": user.role,
        "hospital_events": [dict(r) for r in events],
        "voice_logs": [dict(r) for r in voice_logs],
        "tasks": [dict(r) for r in tasks],
        "alerts": [dict(r) for r in alerts],
        "correlations": [dict(r) for r in correlations],
    }

    dept_label = payload.department or "All Permitted Departments"
    prompt = (
        f"Question: {payload.question}\n"
        f"Department Scope: {dept_label}\n"
        f"Source Type Filter: {payload.source_type or 'All Modalities'}\n"
        f"Grounded SQLite Records:\n{json.dumps(context, indent=2)}"
    )

    try:
        output = run_structured_inference(
            modality=payload.source_type or "voice",
            task="assistant",
            system_instruction=ASSISTANT_SYSTEM_PROMPT,
            prompt_text=prompt,
            schema_cls=AssistantGeminiOutput,
        )
    except GeminiServiceError as exc:
        raise_api_error(exc.status_code, exc.code, exc.message)

    record_audit_log(
        conn,
        user_role=user.role,
        action="ASSISTANT_ASK",
        target_type="assistant",
        target_id=dept_label,
        notes=payload.question[:120],
    )
    conn.commit()

    return AssistantAskResponse(
        department=dept_label,
        **output.model_dump(),
    )
