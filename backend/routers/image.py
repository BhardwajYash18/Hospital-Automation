"""Module 2: Image-to-Text Clinical, Injury & Document Triage Router (/api/v1/image)."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from config import settings
from schemas import (
    CentralizedUploadLLMOutput,
    CentralizedUploadResponse,
    ClinicalDocumentResult,
    ImageTriageOutput,
    ImageTriageResponse,
)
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

CENTRALIZED_INTAKE_PROMPT = """
You are HOSPIQ AI Multimodal Clinical Intake Classifier & Document Extractor.
Inspect the uploaded image or PDF/DOCX document visually (do NOT rely only on filename) and classify it into ONE of:
1. "INJURY_PHOTO" -> Patient wound, burn, swelling, rash, fracture, or visible physical trauma photo.
2. "CLINICAL_DOCUMENT" -> Prescription, medicine list, laboratory report, blood test, discharge summary, referral slip, or hospital letterhead.
3. "UNCLASSIFIED" -> Non-medical, blank, or completely unreadable file.

EXTRACTION RULES:
- Always provide a clear 1-2 sentence classification_reasoning based on visual evidence.
- If detected_type == "INJURY_PHOTO": populate image_result and set document_result = null.
- If detected_type == "CLINICAL_DOCUMENT": set image_result = null and populate document_result thoroughly:
  * document_type: PRESCRIPTION, LAB_REPORT, DISCHARGE_SUMMARY, INTAKE_SLIP, or OTHER
  * patient_name, patient_age, patient_sex, document_date (only if visible; else null)
  * summary: concise clinical summary of the prescription or report
  * findings: all readable lab values, diagnoses, vitals, or clinical notes
  * medicines: extract EVERY visible medicine with medicine_name, strength, dosage, frequency, route, food_instruction, duration, additional_instructions, confidence (0.0-1.0), and unclear_fields
  * unclear_fields: list any field names that are partially illegible or missing
  * overall_confidence: 0.0-1.0 based on image clarity
- Never invent values not visible in the document.
""".strip()


def _offline_image_fallback(filename: str, clinical_note: str, evidence_ref: str) -> ImageTriageResponse:
    combined = f"{filename} {clinical_note}".lower()
    if any(k in combined for k in ("bleed", "hemorrhage", "deep", "burn", "chest", "critical", "trauma")):
        return ImageTriageResponse(
            finding_summary="Offline fallback: high-acuity trauma pattern; immediate physical inspection required.",
            detected_conditions=["Suspected deep soft-tissue injury"],
            visual_severity="CRITICAL",
            suggested_department="Emergency / Trauma",
            confidence=0.78,
            source_mode="offline_fallback",
            evidence_ref=evidence_ref,
        )
    if any(k in combined for k in ("fracture", "swollen", "sprain", "ankle", "wrist", "laceration", "moderate")):
        return ImageTriageResponse(
            finding_summary="Offline fallback: moderate localized swelling or laceration noted.",
            detected_conditions=["Localized soft-tissue edema"],
            visual_severity="MODERATE",
            suggested_department="Orthopedics",
            confidence=0.76,
            source_mode="offline_fallback",
            evidence_ref=evidence_ref,
        )
    return ImageTriageResponse(
        finding_summary="Offline fallback: minor superficial abrasion without visible acute hemorrhage.",
        detected_conditions=["Superficial abrasion / contusion"],
        visual_severity="MINOR",
        suggested_department="General Medicine",
        confidence=0.74,
        source_mode="offline_fallback",
        evidence_ref=evidence_ref,
    )


def _offline_centralized_fallback(filename: str, clinical_note: str, reason: str = "") -> CentralizedUploadResponse:
    lower = f"{filename} {clinical_note}".lower()
    diag = f" ({reason})" if reason else ""
    if any(k in lower for k in ("lab", "report", "rx", "presc", "blood", "cbc", "pdf", "doc", "discharge", "slip", "test")):
        doc_type = "PRESCRIPTION" if any(k in lower for k in ("rx", "presc")) else "LAB_REPORT"
        return CentralizedUploadResponse(
            detected_type="CLINICAL_DOCUMENT",
            classification_confidence=0.80,
            classification_reasoning=f"Fallback mode active{diag}. Classified {filename} as clinical document.",
            image_result=None,
            document_result=ClinicalDocumentResult(
                document_type=doc_type,
                summary=f"Uploaded clinical document ({filename}).{diag}",
                findings=[f"Gemini OCR unavailable{diag}. Check GEMINI_API_KEY in backend/.env."],
                medicines=[],
                unclear_fields=["All fields require manual review until valid GEMINI_API_KEY is active"],
                overall_confidence=0.75,
            ),
        )
    img_fb = _offline_image_fallback(filename, clinical_note, filename)
    return CentralizedUploadResponse(
        detected_type="INJURY_PHOTO",
        classification_confidence=0.78,
        classification_reasoning=f"Fallback mode active{diag}. Classified {filename} as injury image.",
        image_result=img_fb,
        document_result=None,
    )


@router.post("", response_model=ImageTriageResponse)
def analyze_clinical_image(
    image_file: Annotated[UploadFile | None, File()] = None,
    clinical_note: Annotated[str, Form()] = "",
    _: dict = Depends(require_roles("RECEPTIONIST", "NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> ImageTriageResponse:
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
        if settings.is_gemini_configured:
            try:
                llm_out = run_structured_inference(
                    system_instruction=IMAGE_TRIAGE_SYSTEM_PROMPT,
                    prompt_text=f"Additional Intake Note: {clinical_note.strip() or 'None provided'}",
                    schema_cls=ImageTriageOutput,
                    file_path=media_path,
                    mime_type=mime_type,
                )
                return ImageTriageResponse(**llm_out.model_dump(), source_mode="gemini", evidence_ref=stored_rel_path)
            except GeminiServiceError:
                pass
        return _offline_image_fallback(
            image_file.filename if image_file and image_file.filename else "upload.png",
            clinical_note,
            stored_rel_path,
        )


@router.post("/analyze-upload", response_model=CentralizedUploadResponse)
async def analyze_centralized_intake_upload(
    file: Annotated[UploadFile, File(...)],
    clinical_note: Annotated[str, Form()] = "",
    _: dict = Depends(require_roles("RECEPTIONIST", "NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> CentralizedUploadResponse:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    filename = Path(file.filename or "upload.png").name
    ext = Path(filename).suffix.lower()
    mime_map = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }
    mime_type = mime_map.get(ext, file.content_type or "image/png")

    if not settings.is_gemini_configured:
        return _offline_centralized_fallback(filename, clinical_note, "GEMINI_API_KEY missing in backend/.env")

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=ext or ".png") as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)
        llm_out = run_structured_inference(
            system_instruction=CENTRALIZED_INTAKE_PROMPT,
            prompt_text=f"Filename: {filename} | Additional Clinical Note: {clinical_note.strip() or 'None provided'}",
            schema_cls=CentralizedUploadLLMOutput,
            file_path=tmp_path,
            mime_type=mime_type,
        )
        img_resp = (
            ImageTriageResponse(**llm_out.image_result.model_dump(), source_mode="gemini", evidence_ref=filename)
            if llm_out.image_result
            else None
        )
        return CentralizedUploadResponse(
            detected_type=llm_out.detected_type,
            classification_confidence=llm_out.classification_confidence,
            classification_reasoning=llm_out.classification_reasoning,
            image_result=img_resp,
            document_result=llm_out.document_result,
        )
    except Exception as exc:
        err_msg = f"Gemini error: {type(exc).__name__}: {str(exc)[:180]}"
        print(f"[HOSPIQ][analyze-upload] {err_msg}")
        return _offline_centralized_fallback(filename, clinical_note, err_msg)
    finally:
        if tmp_path and tmp_path.exists():
            try:
                tmp_path.unlink()
            except Exception:
                pass
