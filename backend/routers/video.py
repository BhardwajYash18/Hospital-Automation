"""Module 3: Video + Text API router (/api/v1/videos/* — Crowd/Queue Only, No Face Recognition)."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile

from auth import require_permission
from database import get_db
from schemas import (
    BottleneckCorrelatorOutput,
    BottleneckCorrelatorResponse,
    LoggedCounterMetrics,
    UserInfo,
    VideoHighlightsOutput,
    VideoHighlightsResponse,
    VideoQueryResponse,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import (
    MAX_VIDEO_BYTES,
    VIDEO_EXT_MIME,
    VIDEO_MIME_TYPES,
    insert_alert,
    insert_hospital_event,
    raise_api_error,
    record_audit_log,
    resolve_media_input,
)
from services.prompts import (
    VIDEO_CORRELATOR_SYSTEM_PROMPT,
    VIDEO_HIGHLIGHTS_SYSTEM_PROMPT,
    VIDEO_QUERY_SYSTEM_PROMPT,
)

router = APIRouter(prefix="/api/v1/videos", tags=["Video + Text"])


@router.post("/ask", response_model=VideoQueryResponse)
def video_ask(
    question: Annotated[str, Form(...)],
    video_file: Annotated[UploadFile | None, File()] = None,
    zone_id: Annotated[str | None, Form()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("video")),
) -> VideoQueryResponse:
    """Q&A on corridor/waiting-area clips for crowd congestion or safety hazards (no face recognition)."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = f"Zone ID: {zone_id or 'Unspecified'}\nOperational/Safety Question: {question}"

    with resolve_media_input(
        upload=video_file,
        allowed_mimes=VIDEO_MIME_TYPES,
        ext_map=VIDEO_EXT_MIME,
        max_bytes=MAX_VIDEO_BYTES,
        field_name="video_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="video",
                task="ask",
                system_instruction=VIDEO_QUERY_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=VideoQueryResponse,
                file_path=media_path,
                mime_type=mime_type,
                prefer_files_api=True,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Video {stored_rel_path} ({zone_id or 'Facility'}) @ {now_iso}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="video",
        department="OPD & Admissions",
        reference_id=zone_id,
        event_type="video_qa",
        event_timestamp=now_iso,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )
    record_audit_log(
        conn,
        user_role=user.role,
        action="VIDEO_ASK",
        target_type="hospital_event",
        target_id=event_code,
        notes=question[:120],
    )
    conn.commit()
    output.evidence_ref = evidence_ref
    return output


@router.post("/highlights", response_model=VideoHighlightsResponse)
def video_highlights(
    zone_id: Annotated[str, Form(...)],
    shift_label: Annotated[str, Form(...)],
    video_file: Annotated[UploadFile | None, File()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("video")),
) -> VideoHighlightsResponse:
    """Timestamped crowd/queue highlight log for Recharts congestion visualization."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Zone ID: {zone_id}\nShift Window: {shift_label}\n"
        "Summarize queue density, active counter counts, and physical safety hazards (no face identification)."
    )

    with resolve_media_input(
        upload=video_file,
        allowed_mimes=VIDEO_MIME_TYPES,
        ext_map=VIDEO_EXT_MIME,
        max_bytes=MAX_VIDEO_BYTES,
        field_name="video_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="video",
                task="highlights",
                system_instruction=VIDEO_HIGHLIGHTS_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=VideoHighlightsOutput,
                file_path=media_path,
                mime_type=mime_type,
                prefer_files_api=True,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Video {stored_rel_path} ({zone_id}) @ {shift_label}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="video",
        department="OPD & Admissions",
        reference_id=zone_id,
        event_type="video_highlights",
        event_timestamp=now_iso,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )
    record_audit_log(
        conn,
        user_role=user.role,
        action="VIDEO_HIGHLIGHTS",
        target_type="hospital_event",
        target_id=event_code,
        notes=f"Zone={zone_id}; Peak={output.peak_occupancy_estimate}",
    )
    conn.commit()

    return VideoHighlightsResponse(
        event_code=event_code,
        zone_id=zone_id,
        shift_label=shift_label,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        **output.model_dump(),
    )


@router.post("/correlate", response_model=BottleneckCorrelatorResponse)
def video_correlate(
    counter_log_id: Annotated[int, Form(...)],
    video_file: Annotated[UploadFile | None, File()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("video")),
) -> BottleneckCorrelatorResponse:
    """Correlate video crowd spikes vs opd_counter_logs for bottleneck insights."""
    row = conn.execute(
        "SELECT * FROM opd_counter_logs WHERE id = ?",
        (counter_log_id,),
    ).fetchone()
    if row is None:
        raise_api_error(
            404,
            "COUNTER_LOG_NOT_FOUND",
            f"OPD counter log id={counter_log_id} not found.",
            field="counter_log_id",
        )

    log_dict = dict(row)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Reviewer Role: {user.role}\n"
        f"Authoritative Digital opd_counter_logs Record:\n{json.dumps(log_dict, indent=2)}\n"
        "Estimate aggregate waiting count and active counters (never identify individuals), then correlate."
    )

    with resolve_media_input(
        upload=video_file,
        allowed_mimes=VIDEO_MIME_TYPES,
        ext_map=VIDEO_EXT_MIME,
        max_bytes=MAX_VIDEO_BYTES,
        field_name="video_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="video",
                task="correlate",
                system_instruction=VIDEO_CORRELATOR_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=BottleneckCorrelatorOutput,
                file_path=media_path,
                mime_type=mime_type,
                prefer_files_api=True,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Video {stored_rel_path} @ {log_dict['time_slot']} · {log_dict['zone_id']}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="video",
        department="OPD & Admissions",
        reference_id=log_dict["zone_id"],
        event_type="crowd_congestion",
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
        ) VALUES ('video_vs_opd', ?, ?, ?, ?, 'pending_review')
        """,
        (json.dumps([event_code]), output.summary, evidence_ref, output.severity),
    )

    alert_id = insert_alert(
        conn,
        module="video",
        severity=output.severity,
        title=output.title,
        details=output.summary,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="VIDEO_CORRELATE",
        target_type="opd_counter_log",
        target_id=str(log_dict["id"]),
        notes=f"Severity={output.severity}; event={event_code}; alert_id={alert_id}",
    )
    conn.commit()

    return BottleneckCorrelatorResponse(
        alert_id=alert_id,
        event_code=event_code,
        counter_log_id=log_dict["id"],
        zone_id=log_dict["zone_id"],
        severity=output.severity,
        status=output.status,
        video_metrics=output.video_metrics,
        logged_metrics=LoggedCounterMetrics(
            time_slot=log_dict["time_slot"],
            counter_name=log_dict["counter_name"],
            active_counters=log_dict["active_counters"],
            total_counters=log_dict["total_counters"],
            tokens_issued=log_dict["tokens_issued"],
            tokens_served=log_dict["tokens_served"],
            avg_wait_mins=log_dict["avg_wait_mins"],
        ),
        discrepancies=output.discrepancies,
        recommended_action=output.recommended_action,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        confidence=output.confidence,
    )
