"""HOSPIQ AI Intelligent Operations Assistant Router (/api/v1/assistant)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from services.auth_service import get_current_user
from ai_assistant.assistant_service import handle_assistant_chat
from ai_assistant.context_manager import context_manager
from ai_assistant.permissions import get_suggested_questions
from ai_assistant.provider import probe_gemini_connectivity
from ai_assistant.telemetry import get_live_telemetry

router = APIRouter(prefix="/api/v1/assistant", tags=["AI Operations Assistant"])


class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: str = Field(default="default", min_length=1, max_length=64)


@router.get("/telemetry")
def get_assistant_telemetry(
    session_id: str = Query(default="default", max_length=64),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return real backend telemetry, role-specific suggestions, and session history."""
    probe_gemini_connectivity(force=False)
    telemetry = get_live_telemetry(current_user)
    suggestions = get_suggested_questions(current_user.get("role", "PATIENT"))
    history = context_manager.get_history_payload(
        int(current_user["id"]), current_user.get("role", "PATIENT"), session_id
    )
    return {
        "telemetry": telemetry,
        "suggested_questions": suggestions,
        "history": history,
    }


@router.post("/chat")
def assistant_chat(
    payload: AssistantChatRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Process a role-scoped, database-grounded assistant query."""
    try:
        return handle_assistant_chat(
            user=current_user,
            message=payload.message,
            session_id=payload.session_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/history")
def clear_assistant_history(
    session_id: str = Query(default="default", max_length=64),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    """Clear conversation context for the authenticated user's session."""
    context_manager.clear_session(
        int(current_user["id"]), current_user.get("role", "PATIENT"), session_id
    )
    return {"status": "cleared", "session_id": session_id}
