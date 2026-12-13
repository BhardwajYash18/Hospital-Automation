"""Module 2: Image-to-Text Clinical & Injury Triage Router (/api/v1/image)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile

from config import settings
from schemas import ImageTriageOutput, ImageTriageResponse
from services.auth_service import require_roles
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import (
    IMAGE_EXT_MIME,
    IMAGE_MIME_TYPES,
    MAX_IMAGE_BYTES,
    resolve_media_input,
)
from services.prompts import IMAGE_TRIAGE_SYSTEM_PROMPT

router = APIRouter(prefix="/api/v1/image", tags=["Image Triage"])


def _offline_image_fallback(filename: str, clinical_note: str, evidence_ref: str) -> ImageTriageResponse:
    combined = f"{filename} {clinical_note}".lower()
    if any(k in combined for k in ("bleed", "hemorrhage", "deep", "burn", "chest", "critical", "trauma")):
        return ImageTriageResponse(
            finding_summary=(
                "Offline clinical fallback: high-acuity trauma/hemorrhage pattern indicated by input context; "
                "immediate physical inspection required."
            ),
            detected_conditions=["Suspected deep soft-tissue injury", "Possible active bleeding"],
            visual_severity="CRITICAL",
            suggested_department="Emergency / Trauma",
            confidence=0.78,
            source_mode="offline_fallback",
            evidence_ref=evidence_ref,
        )
    if any(k in combined for k in ("fracture", "swollen", "sprain", "ankle", "wrist", "laceration", "moderate")):
        return ImageTriageResponse(
            finding_summary=(
                "Offline clinical fallback: moderate localized musculoskeletal swelling or laceration noted; "
                "requires orthopedic evaluation."
            ),
            detected_conditions=["Localized soft-tissue edema", "Possible closed fracture"],
            visual_severity="MODERATE",
            suggested_department="Orthopedics",
            confidence=0.76,
            source_mode="offline_fallback",
            evidence_ref=evidence_ref,
        )
    return ImageTriageResponse(
        finding_summary=(
            "Offline clinical fallback: superficial skin abrasion or routine intake slip without visible acute hemorrhage."
        ),
        detected_conditions=["Superficial abrasion / contusion"],
        visual_severity="MINOR",
        suggested_department="General Medicine",
        confidence=0.74,
        source_mode="offline_fallback",
        evidence_ref=evidence_ref,
    )


@router.post("", response_model=ImageTriageResponse)
def analyze_clinical_image(
    image_file: Annotated[UploadFile | None, File()] = None,
    clinical_note: Annotated[str, Form()] = "",
    _: dict = Depends(require_roles("RECEPTIONIST", "NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> ImageTriageResponse:
    """
    Analyze uploaded injury photo or intake document via Gemini 2.5 Flash multimodal LLM,
    with deterministic offline fallback if GEMINI_API_KEY is missing or unreachable.
    """
    with resolve_media_input(
        upload=image_file,
        allowed_mimes=IMAGE_MIME_TYPES,
        ext_map=IMAGE_EXT_MIME,
        max_bytes=MAX_IMAGE_BYTES,
        field_name="image_file",
        required=True,
        persist=True,
    ) as (media_path, mime_type, stored_rel_path):
        assert media_path is not None and mime_type is not None and stored_rel_path is not None
        evidence_ref = stored_rel_path

        if settings.is_gemini_configured:
            try:
                prompt = (
                    f"Additional Intake Note: {clinical_note.strip() or 'None provided'}\n"
                    "Assess visual clinical severity and recommend receiving hospital department."
                )
                llm_out = run_structured_inference(
                    system_instruction=IMAGE_TRIAGE_SYSTEM_PROMPT,
                    prompt_text=prompt,
                    schema_cls=ImageTriageOutput,
                    file_path=media_path,
                    mime_type=mime_type,
                )
                return ImageTriageResponse(
                    **llm_out.model_dump(),
                    source_mode="gemini",
                    evidence_ref=evidence_ref,
                )
            except GeminiServiceError:
                pass

        return _offline_image_fallback(
            image_file.filename if image_file and image_file.filename else "upload.png",
            clinical_note,
            evidence_ref,
        )
