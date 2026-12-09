"""Module 1: Voice + Text API router (/api/v1/voice/*)."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel
import requests

from auth import require_permission
from config import settings
from database import get_db
from schemas import (
    OrderTrackerOutput,
    OrderTrackerResponse,
    UserInfo,
    VoiceHandoffOutput,
    VoiceHandoffResponse,
    VoiceLogSummary,
    VoiceQueryResponse,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import (
    AUDIO_EXT_MIME,
    AUDIO_MIME_TYPES,
    MAX_AUDIO_BYTES,
    insert_alert,
    insert_hospital_event,
    raise_api_error,
    record_audit_log,
    resolve_media_input,
)
from services.prompts import (
    VOICE_HANDOFF_SYSTEM_PROMPT,
    VOICE_ORDER_TRACKER_SYSTEM_PROMPT,
    VOICE_QUERY_SYSTEM_PROMPT,
    VOICE_UPLOADED_AUDIO_QUERY_PROMPT,
)

router = APIRouter(prefix="/api/v1/voice", tags=["Voice + Text"])


class LiveTranscriptOutput(BaseModel):
    transcript: str


@router.post("/transcribe")
def voice_transcribe(
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    user: UserInfo = Depends(require_permission("voice")),
) -> dict[str, str]:
    """Transcribe short live dictation clip via DGX_VOICE_URL (Whisper LoRA) or Gemini fallback."""
    upload = audio_file or file
    if upload is None:
        raise_api_error(400, "MEDIA_REQUIRED", "Provide 'audio_file' or 'file' to transcribe.", field="audio_file")

    with resolve_media_input(
        upload=upload,
        allowed_mimes=AUDIO_MIME_TYPES,
        ext_map=AUDIO_EXT_MIME,
        max_bytes=MAX_AUDIO_BYTES,
        field_name="audio_file",
        required=True,
        persist=False,
    ) as (media_path, mime_type, _):
        assert media_path is not None and mime_type is not None
        if settings.dgx_voice_url:
            try:
                with media_path.open("rb") as f:
                    resp = requests.post(
                        settings.dgx_voice_url,
                        files={"file": (media_path.name, f, mime_type)},
                        timeout=20,
                    )
                if resp.ok:
                    data = resp.json()
                    return {
                        "transcript": str(data.get("transcript", "")).strip(),
                        "model": str(data.get("model", "whisper-small-hospiq-lora")),
                    }
            except Exception:
                # Fall back to Gemini structured transcription if local Whisper server is offline
                pass

        try:
            output = run_structured_inference(
                modality="voice",
                task="transcribe",
                system_instruction=(
                    "Transcribe the clinical speech audio verbatim into plain text. "
                    "Return strictly valid JSON with a single 'transcript' string field."
                ),
                prompt_text=f"Speaker Role: {user.role}. Transcribe the audio accurately.",
                schema_cls=LiveTranscriptOutput,
                file_path=media_path,
                mime_type=mime_type,
            )
            return {"transcript": output.transcript.strip(), "model": settings.gemini_model}
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)


@router.get("/logs")
def list_voice_logs(
    ward: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, list[dict[str, object]]]:
    """List stored voice_logs for the Voice & Rounds tab."""
    if ward:
        rows = conn.execute(
            "SELECT * FROM voice_logs WHERE ward LIKE ? ORDER BY id DESC LIMIT ?",
            (f"%{ward}%", limit),
        ).fetchall()
    else:
        rows = conn.execute("SELECT * FROM voice_logs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()

    items = [
        VoiceLogSummary(
            id=r["id"],
            shift=r["shift"],
            recorded_at=r["recorded_at"],
            ward=r["ward"],
            call_type=r["call_type"],
            transcript=r["transcript"],
            summary_json=json.loads(r["summary_json"]),
            file_path=r["file_path"],
            created_at=r["created_at"],
        ).model_dump()
        for r in rows
    ]
    return {"voice_logs": items}


def _should_use_uploaded_only(scope: str, has_audio: bool, question: str) -> bool:
    normalized = (scope or "auto").strip().lower()
    if normalized not in {"auto", "uploaded_only", "all_logs"}:
        raise_api_error(
            400,
            "INVALID_SCOPE",
            "scope must be one of 'auto', 'uploaded_only', or 'all_logs'.",
            field="scope",
        )
    if normalized == "uploaded_only":
        if not has_audio:
            raise_api_error(
                400,
                "MEDIA_REQUIRED",
                "Provide an uploaded audio file when scope is 'uploaded_only'.",
                field="audio_file",
            )
        return True
    if normalized == "all_logs":
        return False

    if not has_audio:
        return False
    q_lower = question.lower()
    explicit_db_keywords = ("all logs", "shift logs", "database", "sqlite")
    return not any(kw in q_lower for kw in explicit_db_keywords)


def _transcribe_with_whisper_if_available(media_path, mime_type: str) -> str | None:
    if not settings.dgx_voice_url:
        return None
    try:
        with media_path.open("rb") as f:
            resp = requests.post(
                settings.dgx_voice_url,
                files={"file": (media_path.name, f, mime_type)},
                timeout=20,
            )
        if resp.ok:
            text = str(resp.json().get("transcript", "")).strip()
            return text or None
    except Exception:
        return None
    return None


@router.post("/ask", response_model=VoiceQueryResponse)
@router.post("/query", response_model=VoiceQueryResponse)
def voice_ask(
    question: Annotated[str, Form(...)],
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    ward: Annotated[str | None, Form()] = None,
    scope: Annotated[str, Form()] = "auto",
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("voice")),
) -> VoiceQueryResponse:
    """Shift & Triage Query Bot: answers over uploaded audio only or SQLite voice_logs."""
    upload = audio_file or file
    uploaded_only = _should_use_uploaded_only(scope, upload is not None, question)

    with resolve_media_input(
        upload=upload,
        allowed_mimes=AUDIO_MIME_TYPES,
        ext_map=AUDIO_EXT_MIME,
        max_bytes=MAX_AUDIO_BYTES,
        field_name="audio_file",
        required=uploaded_only,
        persist=False,
    ) as (media_path, mime_type, _):
        if uploaded_only:
            assert media_path is not None and mime_type is not None
            whisper_transcript = _transcribe_with_whisper_if_available(media_path, mime_type)
            if whisper_transcript:
                prompt = (
                    f"Staff Question: {question}\n"
                    f"Uploaded Audio Transcript:\n\"\"\"\n{whisper_transcript}\n\"\"\""
                )
                infer_file_path = None
                infer_mime = None
            else:
                prompt = (
                    f"Staff Question: {question}\n"
                    "Answer strictly from the attached Uploaded Audio clip."
                )
                infer_file_path = media_path
                infer_mime = mime_type

            try:
                result = run_structured_inference(
                    modality="voice",
                    task="ask",
                    system_instruction=VOICE_UPLOADED_AUDIO_QUERY_PROMPT,
                    prompt_text=prompt,
                    schema_cls=VoiceQueryResponse,
                    file_path=infer_file_path,
                    mime_type=infer_mime,
                )
            except GeminiServiceError as exc:
                raise_api_error(exc.status_code, exc.code, exc.message)

            result.cited_logs = []
            result.citations = []
        else:
            if ward:
                logs = conn.execute(
                    "SELECT id, shift, recorded_at, ward, call_type, transcript FROM voice_logs WHERE ward LIKE ? ORDER BY id DESC LIMIT 10",
                    (f"%{ward}%",),
                ).fetchall()
                orders = conn.execute(
                    "SELECT order_code, patient_ref, ward, order_items, status, priority FROM patient_orders WHERE ward LIKE ? ORDER BY id DESC LIMIT 10",
                    (f"%{ward}%",),
                ).fetchall()
            else:
                logs = conn.execute(
                    "SELECT id, shift, recorded_at, ward, call_type, transcript FROM voice_logs ORDER BY id DESC LIMIT 10"
                ).fetchall()
                orders = conn.execute(
                    "SELECT order_code, patient_ref, ward, order_items, status, priority FROM patient_orders ORDER BY id DESC LIMIT 10"
                ).fetchall()

            context = {
                "voice_logs": [dict(r) for r in logs],
                "patient_orders": [dict(r) for r in orders],
            }
            prompt = (
                f"Staff Question: {question}\n"
                f"Ward Filter: {ward or 'All Wards'}\n"
                f"SQLite Context:\n{json.dumps(context, indent=2)}"
            )
            try:
                result = run_structured_inference(
                    modality="voice",
                    task="ask",
                    system_instruction=VOICE_QUERY_SYSTEM_PROMPT,
                    prompt_text=prompt,
                    schema_cls=VoiceQueryResponse,
                    file_path=media_path,
                    mime_type=mime_type,
                )
            except GeminiServiceError as exc:
                raise_api_error(exc.status_code, exc.code, exc.message)

            if not result.citations and result.cited_logs:
                result.citations = list(result.cited_logs)

    record_audit_log(
        conn,
        user_role=user.role,
        action="VOICE_ASK",
        target_type="uploaded_audio" if uploaded_only else "voice_logs",
        target_id=ward or ("uploaded_clip" if uploaded_only else "all"),
        notes=f"[{scope}] {question[:110]}",
    )
    conn.commit()
    return result


def _run_voice_audio_or_text(
    *,
    upload: UploadFile | None,
    transcript_text: str | None,
    task: str,
    system_instruction: str,
    prompt_text: str,
    schema_cls,
):
    """Run voice inference from either uploaded audio or edited live-dictation transcript."""
    clean_text = (transcript_text or "").strip()
    if upload is None and not clean_text:
        raise_api_error(
            400,
            "MEDIA_OR_TRANSCRIPT_REQUIRED",
            "Provide either an audio file upload or non-empty transcript_text.",
            field="transcript_text",
        )

    if upload is not None:
        with resolve_media_input(
            upload=upload,
            allowed_mimes=AUDIO_MIME_TYPES,
            ext_map=AUDIO_EXT_MIME,
            max_bytes=MAX_AUDIO_BYTES,
            field_name="audio_file",
            required=True,
            persist=True,
        ) as (media_path, mime_type, stored_rel_path):
            try:
                output = run_structured_inference(
                    modality="voice",
                    task=task,
                    system_instruction=system_instruction,
                    prompt_text=prompt_text,
                    schema_cls=schema_cls,
                    file_path=media_path,
                    mime_type=mime_type,
                )
            except GeminiServiceError as exc:
                raise_api_error(exc.status_code, exc.code, exc.message)
        return output, stored_rel_path

    full_prompt = (
        f"{prompt_text}\n\n"
        f"Staff-Reviewed Dictated Transcript:\n\"\"\"\n{clean_text}\n\"\"\""
    )
    try:
        output = run_structured_inference(
            modality="voice",
            task=task,
            system_instruction=system_instruction,
            prompt_text=full_prompt,
            schema_cls=schema_cls,
            file_path=None,
            mime_type=None,
        )
    except GeminiServiceError as exc:
        raise_api_error(exc.status_code, exc.code, exc.message)
    return output, None


@router.post("/summarize", response_model=VoiceHandoffResponse)
def voice_summarize(
    ward: Annotated[str, Form(...)],
    shift: Annotated[str, Form(...)],
    recorded_at: Annotated[str | None, Form()] = None,
    transcript_text: Annotated[str | None, Form()] = None,
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("voice")),
) -> VoiceHandoffResponse:
    """Ward Rounds & Shift Handoff: Summarize audio or edited transcript into ISBAR, tasks, and hospital_events."""
    rec_ts = recorded_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Ward: {ward}\nShift: {shift}\nRecorded At: {rec_ts}\nSpeaker Role: {user.role}\n"
        "Analyze the clinical round transcript/audio and extract structured ISBAR + tasks."
    )
    upload = audio_file or file
    output, stored_rel_path = _run_voice_audio_or_text(
        upload=upload,
        transcript_text=transcript_text,
        task="summarize",
        system_instruction=VOICE_HANDOFF_SYSTEM_PROMPT,
        prompt_text=prompt,
        schema_cls=VoiceHandoffOutput,
    )

    cur = conn.execute(
        """
        INSERT INTO voice_logs (shift, recorded_at, ward, call_type, transcript, summary_json, file_path)
        VALUES (?, ?, ?, 'handoff', ?, ?, ?)
        """,
        (shift, rec_ts, ward, output.transcript, output.model_dump_json(), stored_rel_path),
    )
    voice_log_id = int(cur.lastrowid)
    evidence_ref = (
        f"Audio VLOG-{voice_log_id} ({stored_rel_path}) @ {rec_ts}"
        if stored_rel_path
        else f"Live Dictation VLOG-{voice_log_id} @ {rec_ts}"
    )

    event_id, event_code = insert_hospital_event(
        conn,
        source_type="voice",
        department=ward,
        reference_id=f"VLOG-{voice_log_id}",
        event_type="shift_handoff",
        event_timestamp=rec_ts,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )

    # Create draft tasks for extracted handoff action items (pending human verification)
    for item in output.action_items:
        conn.execute(
            """
            INSERT INTO tasks (
                title, description, department, assigned_role, priority,
                approval_status, completion_status, source_event_id, evidence_ref
            ) VALUES (?, ?, ?, ?, ?, 'pending_review', 'open', ?, ?)
            """,
            (
                f"{item.patient_ref}: {item.task[:80]}",
                f"From {ward} {shift} handoff — due {item.due_window}.",
                ward,
                item.owner_role if item.owner_role in {"Doctor", "Nurse", "Pharmacist", "Receptionist", "Admin"} else "Nurse",
                "STAT" if item.priority == "STAT" else ("High" if item.priority == "Urgent" else "Medium"),
                event_id,
                f"{event_code} @ {item.timestamp_ref}",
            ),
        )

    record_audit_log(
        conn,
        user_role=user.role,
        action="VOICE_SUMMARIZE",
        target_type="hospital_event",
        target_id=event_code,
        notes=f"Summarized {ward} {shift} audio into VLOG-{voice_log_id}",
    )
    conn.commit()

    return VoiceHandoffResponse(
        voice_log_id=voice_log_id,
        event_code=event_code,
        ward=ward,
        shift=shift,
        recorded_at=rec_ts,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        **output.model_dump(),
    )


@router.post("/cross-check", response_model=OrderTrackerResponse)
def voice_cross_check(
    order_code: Annotated[str, Form(...)],
    transcript_text: Annotated[str | None, Form()] = None,
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("voice")),
) -> OrderTrackerResponse:
    """Order-to-Action Tracker: Compare spoken audio or edited transcript vs patient_orders."""
    row = conn.execute(
        "SELECT * FROM patient_orders WHERE order_code = ?",
        (order_code.strip(),),
    ).fetchone()
    if row is None:
        raise_api_error(404, "ORDER_NOT_FOUND", f"Order '{order_code}' not found.", field="order_code")

    order_dict = {
        "order_code": row["order_code"],
        "patient_ref": row["patient_ref"],
        "ward": row["ward"],
        "order_items": json.loads(row["order_items"]),
        "status": row["status"],
        "priority": row["priority"],
    }
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Speaker Role: {user.role}\n"
        f"Authoritative Digital patient_orders Record:\n{json.dumps(order_dict, indent=2)}\n"
        "Compare the verbal clinical instructions against this digital checklist."
    )

    upload = audio_file or file
    output, stored_rel_path = _run_voice_audio_or_text(
        upload=upload,
        transcript_text=transcript_text,
        task="cross-check",
        system_instruction=VOICE_ORDER_TRACKER_SYSTEM_PROMPT,
        prompt_text=prompt,
        schema_cls=OrderTrackerOutput,
    )

    cur = conn.execute(
        """
        INSERT INTO voice_logs (shift, recorded_at, ward, call_type, transcript, summary_json, file_path)
        VALUES ('Active Shift', ?, ?, 'order_check', ?, ?, ?)
        """,
        (now_iso, order_dict["ward"], output.transcript, output.model_dump_json(), stored_rel_path),
    )
    voice_log_id = int(cur.lastrowid)
    evidence_ref = (
        f"Audio VLOG-{voice_log_id} @ {output.audio_timestamp_ref} vs. {order_dict['order_code']}"
        if stored_rel_path
        else f"Live Dictation VLOG-{voice_log_id} @ {now_iso} vs. {order_dict['order_code']}"
    )

    event_id, event_code = insert_hospital_event(
        conn,
        source_type="voice",
        department=order_dict["ward"],
        reference_id=order_dict["order_code"],
        event_type="order_cross_check",
        event_timestamp=now_iso,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )

    conn.execute(
        """
        INSERT INTO correlations (
            correlation_type, related_event_ids, finding, evidence_ref, severity, verification_status
        ) VALUES ('voice_vs_orders', ?, ?, ?, ?, 'pending_review')
        """,
        (json.dumps([event_code]), output.summary, evidence_ref, output.severity),
    )

    alert_id = insert_alert(
        conn,
        module="voice",
        severity=output.severity,
        title=output.title,
        details=output.summary,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="VOICE_CROSS_CHECK",
        target_type="patient_order",
        target_id=order_dict["order_code"],
        notes=f"Severity={output.severity}; event={event_code}; alert_id={alert_id}",
    )
    conn.commit()

    return OrderTrackerResponse(
        alert_id=alert_id,
        voice_log_id=voice_log_id,
        event_code=event_code,
        order_code=order_dict["order_code"],
        patient_ref=order_dict["patient_ref"],
        severity=output.severity,
        status=output.status,
        transcript=output.transcript,
        discrepancies=output.discrepancies,
        recommended_action=output.recommended_action,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        confidence=output.confidence,
    )
