"""Cross-Source Correlation Engine router (/api/v1/correlations/*)."""

from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, Query

from auth import require_permission
from database import get_db
from schemas import (
    CorrelationGeminiOutput,
    CorrelationItem,
    CorrelationRunRequest,
    CorrelationsListResponse,
    TaskVerifyRequest,
    UserInfo,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import insert_alert, raise_api_error, record_audit_log
from services.prompts import CORRELATION_ENGINE_SYSTEM_PROMPT

router = APIRouter(prefix="/api/v1/correlations", tags=["Cross-Source Correlations"])

WORKFLOW_CONFIG = {
    "voice_vs_orders": {
        "source_type": "voice",
        "baseline_table": "patient_orders",
        "baseline_pk": "order_code",
    },
    "image_vs_requisition": {
        "source_type": "image",
        "baseline_table": "supply_requisitions",
        "baseline_pk": "req_code",
    },
    "video_vs_opd": {
        "source_type": "video",
        "baseline_table": "opd_counter_logs",
        "baseline_pk": "zone_id",
    },
}


def _row_to_correlation(r: sqlite3.Row) -> CorrelationItem:
    return CorrelationItem(
        id=r["id"],
        correlation_type=r["correlation_type"],
        related_event_ids=json.loads(r["related_event_ids"]),
        finding=r["finding"],
        evidence_ref=r["evidence_ref"],
        severity=r["severity"],
        verification_status=r["verification_status"],
        created_at=r["created_at"],
    )


@router.get("", response_model=CorrelationsListResponse)
def list_correlations(
    correlation_type: str | None = Query(default=None),
    severity: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    conn: sqlite3.Connection = Depends(get_db),
) -> CorrelationsListResponse:
    """List cross-source correlations ordered by pending review and severity."""
    clauses: list[str] = []
    params: list[object] = []
    if correlation_type:
        clauses.append("correlation_type = ?")
        params.append(correlation_type)
    if severity:
        clauses.append("severity = ?")
        params.append(severity)
    if verification_status:
        clauses.append("verification_status = ?")
        params.append(verification_status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT * FROM correlations
        {where_sql}
        ORDER BY CASE verification_status WHEN 'pending_review' THEN 1 ELSE 2 END ASC,
                 CASE severity WHEN 'Red' THEN 1 WHEN 'Amber' THEN 2 ELSE 3 END ASC,
                 id DESC
        LIMIT ?
        """,
        (*params, limit),
    ).fetchall()
    items = [_row_to_correlation(r) for r in rows]
    return CorrelationsListResponse(correlations=items, total=len(items))


@router.post("/run", response_model=CorrelationItem)
def run_correlation(
    payload: CorrelationRunRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("verify")),
) -> CorrelationItem:
    """Execute correlation workflow across Voice vs Orders, Image vs Requisition, or Video vs OPD."""
    cfg = WORKFLOW_CONFIG[payload.correlation_type]
    baseline_row = conn.execute(
        f"SELECT * FROM {cfg['baseline_table']} WHERE {cfg['baseline_pk']} = ? ORDER BY id DESC LIMIT 1",
        (payload.reference_id.strip(),),
    ).fetchone()
    if baseline_row is None:
        raise_api_error(
            404,
            "BASELINE_NOT_FOUND",
            f"No {cfg['baseline_table']} record found for '{payload.reference_id}'.",
            field="reference_id",
        )

    if payload.event_id is not None:
        event_row = conn.execute(
            "SELECT * FROM hospital_events WHERE id = ?",
            (payload.event_id,),
        ).fetchone()
    else:
        event_row = conn.execute(
            """
            SELECT * FROM hospital_events
            WHERE source_type = ? AND reference_id = ?
            ORDER BY id DESC LIMIT 1
            """,
            (cfg["source_type"], payload.reference_id.strip()),
        ).fetchone()
        if event_row is None:
            event_row = conn.execute(
                "SELECT * FROM hospital_events WHERE source_type = ? ORDER BY id DESC LIMIT 1",
                (cfg["source_type"],),
            ).fetchone()

    if event_row is None:
        raise_api_error(
            404,
            "EVENT_NOT_FOUND",
            f"No {cfg['source_type']} hospital_events record found to correlate.",
        )

    prompt = (
        f"Correlation Type: {payload.correlation_type}\n"
        f"Hospital Event ({event_row['event_code']} @ {event_row['source_timestamp_or_ref']}):\n"
        f"{event_row['extracted_json']}\n"
        f"Authoritative Baseline ({cfg['baseline_table']}):\n{json.dumps(dict(baseline_row), indent=2)}"
    )

    try:
        output = run_structured_inference(
            modality=cfg["source_type"],
            task="correlate",
            system_instruction=CORRELATION_ENGINE_SYSTEM_PROMPT,
            prompt_text=prompt,
            schema_cls=CorrelationGeminiOutput,
        )
    except GeminiServiceError as exc:
        raise_api_error(exc.status_code, exc.code, exc.message)

    cur = conn.execute(
        """
        INSERT INTO correlations (
            correlation_type, related_event_ids, finding, evidence_ref, severity, verification_status
        ) VALUES (?, ?, ?, ?, ?, 'pending_review')
        """,
        (
            payload.correlation_type,
            json.dumps([event_row["event_code"]]),
            output.finding,
            output.evidence_ref or event_row["source_timestamp_or_ref"],
            output.severity,
        ),
    )
    corr_id = int(cur.lastrowid)

    insert_alert(
        conn,
        module=cfg["source_type"],
        severity=output.severity,
        title=f"{payload.correlation_type.replace('_', ' ').title()} ({payload.reference_id})",
        details=f"{output.finding} Recommended: {output.recommended_action}",
        evidence_ref=output.evidence_ref or event_row["source_timestamp_or_ref"],
        verification_status="pending_review",
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="RUN_CORRELATION",
        target_type="correlation",
        target_id=str(corr_id),
        notes=f"Type={payload.correlation_type}; ref={payload.reference_id}; severity={output.severity}",
    )
    conn.commit()

    created = conn.execute("SELECT * FROM correlations WHERE id = ?", (corr_id,)).fetchone()
    return _row_to_correlation(created)


@router.patch("/{correlation_id}/verify", response_model=CorrelationItem)
def verify_correlation(
    correlation_id: int,
    payload: TaskVerifyRequest,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("verify")),
) -> CorrelationItem:
    """Human verification of a correlation (pending_review -> verified/rejected) + audit log."""
    row = conn.execute("SELECT * FROM correlations WHERE id = ?", (correlation_id,)).fetchone()
    if row is None:
        raise_api_error(404, "CORRELATION_NOT_FOUND", f"Correlation id={correlation_id} not found.")

    conn.execute(
        "UPDATE correlations SET verification_status = ? WHERE id = ?",
        (payload.approval_status, correlation_id),
    )
    if payload.approval_status == "verified":
        for ev_code in json.loads(row["related_event_ids"]):
            conn.execute(
                "UPDATE hospital_events SET verification_status = 'verified' WHERE event_code = ?",
                (ev_code,),
            )

    record_audit_log(
        conn,
        user_role=user.role,
        action="VERIFY_CORRELATION",
        target_type="correlation",
        target_id=str(correlation_id),
        notes=f"Status -> {payload.approval_status}. {payload.notes or ''}".strip(),
    )
    conn.commit()
    updated = conn.execute("SELECT * FROM correlations WHERE id = ?", (correlation_id,)).fetchone()
    return _row_to_correlation(updated)
