"""Module 2: Image + Text API router (/api/v1/images/*)."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile

from auth import require_permission
from database import get_db
from schemas import (
    DiscrepancySpotterOutput,
    DiscrepancySpotterResponse,
    FormDigitizerOutput,
    FormDigitizerResponse,
    ImageQueryResponse,
    UserInfo,
)
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import (
    IMAGE_EXT_MIME,
    IMAGE_MIME_TYPES,
    MAX_IMAGE_BYTES,
    insert_alert,
    insert_hospital_event,
    raise_api_error,
    record_audit_log,
    resolve_media_input,
)
from services.prompts import (
    IMAGE_DIGITIZE_SYSTEM_PROMPT,
    IMAGE_QUERY_SYSTEM_PROMPT,
    IMAGE_SPOTTER_SYSTEM_PROMPT,
)

router = APIRouter(prefix="/api/v1/images", tags=["Image + Text"])


@router.post("/ask", response_model=ImageQueryResponse)
def image_ask(
    question: Annotated[str, Form(...)],
    image_file: Annotated[UploadFile | None, File()] = None,
    context_type: Annotated[str | None, Form()] = None,
    department: Annotated[str, Form(...)] = "Pharmacy & Stores",
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("image")),
) -> ImageQueryResponse:
    """Visual Q&A on handwritten slips, medicine labels, whiteboards, or equipment panels."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = f"Context Type: {context_type or 'general'}\nOperational Question: {question}"

    with resolve_media_input(
        upload=image_file,
        allowed_mimes=IMAGE_MIME_TYPES,
        ext_map=IMAGE_EXT_MIME,
        max_bytes=MAX_IMAGE_BYTES,
        field_name="image_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="image",
                task="ask",
                system_instruction=IMAGE_QUERY_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=ImageQueryResponse,
                file_path=media_path,
                mime_type=mime_type,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Photo {stored_rel_path} @ {now_iso}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="image",
        department=department,
        reference_id=context_type or "visual_qa",
        event_type="image_qa",
        event_timestamp=now_iso,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )
    record_audit_log(
        conn,
        user_role=user.role,
        action="IMAGE_ASK",
        target_type="hospital_event",
        target_id=event_code,
        notes=question[:120],
    )
    conn.commit()
    output.evidence_ref = evidence_ref
    return output


@router.post("/digitize", response_model=FormDigitizerResponse)
def image_digitize(
    document_type: Annotated[str, Form(...)],
    image_file: Annotated[UploadFile | None, File()] = None,
    department: Annotated[str, Form(...)] = "OPD & Admissions",
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("image")),
) -> FormDigitizerResponse:
    """Convert paper requisitions, intake slips, whiteboards, or shelves into structured JSON."""
    allowed_doc_types = {"intake_form", "inventory_sheet", "medication_chart", "whiteboard"}
    if document_type not in allowed_doc_types:
        raise_api_error(
            400,
            "INVALID_DOCUMENT_TYPE",
            f"document_type must be one of {sorted(allowed_doc_types)}.",
            field="document_type",
        )

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Document Type: {document_type}\n"
        "Extract header fields and line items. Flag any smudged or unreadable handwriting as Illegible."
    )

    with resolve_media_input(
        upload=image_file,
        allowed_mimes=IMAGE_MIME_TYPES,
        ext_map=IMAGE_EXT_MIME,
        max_bytes=MAX_IMAGE_BYTES,
        field_name="image_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="image",
                task="digitize",
                system_instruction=IMAGE_DIGITIZE_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=FormDigitizerOutput,
                file_path=media_path,
                mime_type=mime_type,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Photo {stored_rel_path} @ {now_iso}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="image",
        department=output.header_fields.department or department,
        reference_id=output.header_fields.form_id,
        event_type="document_digitization",
        event_timestamp=now_iso,
        source_file_path=stored_rel_path,
        source_timestamp_or_ref=evidence_ref,
        extracted_payload=output.model_dump(),
        verification_status="pending_review",
    )
    record_audit_log(
        conn,
        user_role=user.role,
        action="IMAGE_DIGITIZE",
        target_type="hospital_event",
        target_id=event_code,
        notes=f"Digitized {document_type}",
    )
    conn.commit()

    return FormDigitizerResponse(
        event_code=event_code,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        **output.model_dump(),
    )


@router.post("/discrepancy", response_model=DiscrepancySpotterResponse)
def image_discrepancy(
    req_code: Annotated[str, Form(...)],
    image_file: Annotated[UploadFile | None, File()] = None,
    conn: sqlite3.Connection = Depends(get_db),
    user: UserInfo = Depends(require_permission("image")),
) -> DiscrepancySpotterResponse:
    """Compare shelf/room photo vs supply_requisitions to spot missing/damaged stock."""
    row = conn.execute(
        "SELECT * FROM supply_requisitions WHERE req_code = ?",
        (req_code.strip(),),
    ).fetchone()
    if row is None:
        raise_api_error(
            404,
            "REQUISITION_NOT_FOUND",
            f"Requisition '{req_code}' not found.",
            field="req_code",
        )

    req_dict = {
        "req_code": row["req_code"],
        "department": row["department"],
        "location_code": row["location_code"],
        "expected_items": json.loads(row["expected_items"]),
        "condition_standard": row["condition_standard"],
        "status": row["status"],
    }
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prompt = (
        f"Inspector Role: {user.role}\n"
        f"Authoritative Digital supply_requisitions Record:\n{json.dumps(req_dict, indent=2)}\n"
        "Count visible items, calculate variance, and check storage/packaging conditions."
    )

    with resolve_media_input(
        upload=image_file,
        allowed_mimes=IMAGE_MIME_TYPES,
        ext_map=IMAGE_EXT_MIME,
        max_bytes=MAX_IMAGE_BYTES,
        field_name="image_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        try:
            output = run_structured_inference(
                modality="image",
                task="discrepancy",
                system_instruction=IMAGE_SPOTTER_SYSTEM_PROMPT,
                prompt_text=prompt,
                schema_cls=DiscrepancySpotterOutput,
                file_path=media_path,
                mime_type=mime_type,
            )
        except GeminiServiceError as exc:
            raise_api_error(exc.status_code, exc.code, exc.message)

    evidence_ref = f"Photo {stored_rel_path} @ {now_iso} · {req_dict['req_code']}"
    _, event_code = insert_hospital_event(
        conn,
        source_type="image",
        department=req_dict["department"],
        reference_id=req_dict["req_code"],
        event_type="shelf_discrepancy",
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
        ) VALUES ('image_vs_requisition', ?, ?, ?, ?, 'pending_review')
        """,
        (json.dumps([event_code]), output.summary, evidence_ref, output.severity),
    )

    alert_id = insert_alert(
        conn,
        module="image",
        severity=output.severity,
        title=output.title,
        details=output.summary,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
    )

    record_audit_log(
        conn,
        user_role=user.role,
        action="IMAGE_DISCREPANCY",
        target_type="supply_requisition",
        target_id=req_dict["req_code"],
        notes=f"Severity={output.severity}; event={event_code}; alert_id={alert_id}",
    )
    conn.commit()

    return DiscrepancySpotterResponse(
        alert_id=alert_id,
        event_code=event_code,
        req_code=req_dict["req_code"],
        location_code=req_dict["location_code"],
        severity=output.severity,
        status=output.status,
        observed_items=output.observed_items,
        condition_violations=output.condition_violations,
        recommended_action=output.recommended_action,
        evidence_ref=evidence_ref,
        verification_status="pending_review",
        confidence=output.confidence,
    )
