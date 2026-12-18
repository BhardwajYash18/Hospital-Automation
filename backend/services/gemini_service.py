"""Unified Gemini 3.5 Flash Lite service using the official google-genai SDK."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

from config import settings
from schemas import SpeakerSegment

logger = logging.getLogger("hospiq.gemini")

T = TypeVar("T", bound=BaseModel)

INLINE_BYTES_THRESHOLD = 15 * 1024 * 1024


class GeminiServiceError(Exception):
    """Structured error raised when Gemini configuration, upload, or validation fails."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _build_client() -> genai.Client:
    if not settings.is_gemini_configured:
        raise GeminiServiceError(
            status_code=503,
            code="GEMINI_NOT_CONFIGURED",
            message="GEMINI_API_KEY is missing or still set to the template placeholder in .env.",
        )
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(timeout=30_000),
    )


def _normalize_audio_mime(mime_type: str | None) -> str:
    clean = (mime_type or "audio/wav").split(";")[0].strip().lower()
    if clean in ("video/webm", "audio/webm"):
        return "audio/webm"
    if clean == "audio/mp3":
        return "audio/mpeg"
    if clean == "audio/x-wav":
        return "audio/wav"
    if clean == "audio/x-m4a":
        return "audio/mp4"
    return clean or "audio/wav"


def _validate_response(response: object, schema_cls: type[T]) -> T:
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise GeminiServiceError(
            status_code=502,
            code="GEMINI_EMPTY_RESPONSE",
            message="Gemini returned an empty response payload.",
        )
    try:
        return schema_cls.model_validate_json(raw_text)
    except ValidationError as exc:
        logger.warning("Gemini schema validation failed for %s: %s (raw=%r)", schema_cls.__name__, exc, raw_text[:400])
        raise GeminiServiceError(
            status_code=422,
            code="SCHEMA_VALIDATION_FAILED",
            message=f"Gemini response failed {schema_cls.__name__} validation: {exc}",
        ) from exc


def generate_structured_inline(
    *,
    system_instruction: str,
    prompt_text: str,
    schema_cls: type[T],
    media_bytes: bytes | None = None,
    mime_type: str | None = None,
) -> T:
    """Run Gemini 3.5 Flash Lite with strict Pydantic JSON schema using inline bytes/text."""
    client = _build_client()
    contents: list[object] = []
    if media_bytes is not None and mime_type:
        contents.append(types.Part.from_bytes(data=media_bytes, mime_type=mime_type))
    contents.append(prompt_text)

    try:
        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                response_schema=schema_cls,
                temperature=0.1,
            ),
        )
    except GeminiServiceError:
        raise
    except Exception as exc:
        logger.warning("Gemini inline API error (model=%s, mime=%s): %s", settings.gemini_model, mime_type, exc)
        raise GeminiServiceError(
            status_code=502,
            code="GEMINI_API_ERROR",
            message=f"Gemini API call failed: {exc}",
        ) from exc

    return _validate_response(response, schema_cls)


def generate_structured_from_file(
    *,
    system_instruction: str,
    prompt_text: str,
    file_path: Path,
    mime_type: str,
    schema_cls: type[T],
    poll_timeout_secs: int = 90,
) -> T:
    """Upload media via Gemini Files API, run structured inference, and delete remote file."""
    client = _build_client()
    uploaded_file = None

    try:
        uploaded_file = client.files.upload(
            file=str(file_path),
            config=types.UploadFileConfig(mime_type=mime_type),
        )

        deadline = time.monotonic() + poll_timeout_secs
        while getattr(getattr(uploaded_file, "state", None), "name", None) == "PROCESSING":
            if time.monotonic() > deadline:
                raise GeminiServiceError(
                    status_code=504,
                    code="GEMINI_FILE_TIMEOUT",
                    message="Timed out waiting for Gemini Files API to process uploaded media.",
                )
            time.sleep(1.5)
            uploaded_file = client.files.get(name=uploaded_file.name)

        state_name = getattr(getattr(uploaded_file, "state", None), "name", None)
        if state_name == "FAILED":
            raise GeminiServiceError(
                status_code=502,
                code="GEMINI_FILE_PROCESSING_FAILED",
                message="Gemini Files API failed to process the uploaded media file.",
            )

        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=[uploaded_file, prompt_text],
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
                response_schema=schema_cls,
                temperature=0.1,
            ),
        )
        return _validate_response(response, schema_cls)
    except GeminiServiceError:
        raise
    except Exception as exc:
        raise GeminiServiceError(
            status_code=502,
            code="GEMINI_API_ERROR",
            message=f"Gemini Files API inference failed: {exc}",
        ) from exc
    finally:
        if uploaded_file is not None and getattr(uploaded_file, "name", None):
            try:
                client.files.delete(name=uploaded_file.name)
            except Exception:
                pass


def generate_structured_media(
    *,
    system_instruction: str,
    prompt_text: str,
    schema_cls: type[T],
    file_path: Path | None = None,
    mime_type: str | None = None,
    prefer_files_api: bool = False,
) -> T:
    """Dispatch media to inline bytes or Gemini Files API depending on modality/size."""
    if file_path is None or mime_type is None:
        return generate_structured_inline(
            system_instruction=system_instruction,
            prompt_text=prompt_text,
            schema_cls=schema_cls,
        )

    file_size = file_path.stat().st_size
    if prefer_files_api or file_size > INLINE_BYTES_THRESHOLD:
        return generate_structured_from_file(
            system_instruction=system_instruction,
            prompt_text=prompt_text,
            file_path=file_path,
            mime_type=mime_type,
            schema_cls=schema_cls,
        )

    return generate_structured_inline(
        system_instruction=system_instruction,
        prompt_text=prompt_text,
        schema_cls=schema_cls,
        media_bytes=file_path.read_bytes(),
        mime_type=mime_type,
    )


class GeminiVoiceDiarizationOutput(BaseModel):
    """Single-pass structured multilingual transcription, bidirectional translation, and diarization."""

    language: str = "en"
    conversation_patient_language: str = "en"
    transcript: str = ""
    english_transcript: str = ""
    native_transcript: str = ""
    segments: list[SpeakerSegment] = Field(default_factory=list)


def _finalize_gemini_voice_output(
    out: GeminiVoiceDiarizationOutput, requested_lang: str
) -> GeminiVoiceDiarizationOutput:
    """Guarantee bidirectional native_text + english_text across every turn and formatted transcripts."""
    seg_non_en = next(
        (
            str(s.detected_language).strip().lower()
            for s in out.segments
            if s.detected_language and str(s.detected_language).strip().lower() not in ("en", "auto", "")
        ),
        "",
    )
    lang_hint = (requested_lang or "").strip().lower()
    patient_lang = (out.conversation_patient_language or "").strip().lower()
    if patient_lang in ("", "auto") or (patient_lang == "en" and seg_non_en):
        patient_lang = seg_non_en or (out.language or "").strip().lower()
    if patient_lang in ("", "auto"):
        patient_lang = lang_hint if lang_hint not in ("", "auto") else "en"

    normalized: list[SpeakerSegment] = []
    for seg in out.segments:
        native = (seg.native_text or seg.text or seg.english_text).strip()
        english = (seg.english_text or seg.text or seg.native_text).strip()
        if not native and not english:
            continue
        native = native or english
        english = english or native
        seg_lang = (seg.detected_language or "").strip().lower()
        if seg_lang in ("", "auto") or (patient_lang != "en" and seg.role == "Clinician" and native != english):
            seg_lang = patient_lang
        normalized.append(
            SpeakerSegment(
                start=seg.start,
                end=seg.end,
                speaker_id=seg.speaker_id or "SPEAKER_00",
                role=seg.role,
                text=english,
                native_text=native,
                english_text=english,
                detected_language=seg_lang or patient_lang,
            )
        )

    eng_lines = "\n".join(f"[{s.role}] {s.english_text}" for s in normalized)
    nat_lines = "\n".join(f"[{s.role}] {s.native_text}" for s in normalized)
    fallback = (out.english_transcript or out.transcript or out.native_transcript).strip()
    return GeminiVoiceDiarizationOutput(
        language=patient_lang,
        conversation_patient_language=patient_lang,
        transcript=eng_lines or fallback,
        english_transcript=eng_lines or fallback,
        native_transcript=nat_lines or (out.native_transcript or out.transcript).strip() or fallback,
        segments=normalized,
    )


def transcribe_multilingual_voice_with_gemini(
    *,
    audio_bytes: bytes,
    mime_type: str,
    staff_name: str,
    language: str = "auto",
    task: str = "transcribe",
    partial: bool = False,
) -> GeminiVoiceDiarizationOutput:
    """
    Transcribe and bidirectionally translate clinical audio (English <-> Marathi/Hindi/etc.)
    with speaker diarization and role tagging in a single google-genai structured pass.
    """
    lang_map = {
        "auto": "auto-detect (English, Hindi, Marathi, Gujarati, Tamil, or Hinglish code-mixed speech)",
        "en": "English",
        "hi": "Hindi (including Hinglish code-mixed speech)",
        "mr": "Marathi",
    }
    lang_desc = lang_map.get(language, lang_map["auto"])

    silence_rule = (
        "This is a rolling live chunk (`partial=true`); if only silence or background noise is audible with "
        "no clear speech, return empty strings for all transcripts and `segments: []` without inventing any words."
        if partial
        else "Never invent or guess words on silence or noise; if no intelligible speech is present, return empty strings and `segments: []`."
    )

    system_instruction = (
        "You are a multilingual hospital triage audio transcription, bidirectional translation, and speaker diarization assistant (HOSPIQ AI).\n"
        f"Expected / hinted patient language: {lang_desc} (mode: '{task}').\n"
        "Single-pass bidirectional dual-window rules (REQUIRED):\n"
        "1. First detect the patient's primary spoken language across the audio and set `conversation_patient_language` "
        "(e.g., `'mr'` for Marathi, `'hi'` for Hindi/Hinglish, `'gu'` for Gujarati, `'ta'` for Tamil, or `'en'` if the whole conversation is English-only).\n"
        "2. For EVERY speaker turn in `segments` (both `Clinician` and `Patient`/`Companion`), populate ALL of:\n"
        "   - `english_text`: clean, accurate clinical English for the Doctor Box (verbatim English if spoken in English, or translated into natural clinical English if spoken in another language).\n"
        "   - `native_text`: patient-readable text in `conversation_patient_language` for the Patient Box:\n"
        "       * If the Patient/Companion spoke in a non-English language (e.g., Marathi/Hindi), write their exact spoken native script verbatim here.\n"
        "       * CRITICAL BIDIRECTIONAL RULE: When `conversation_patient_language` is non-English (e.g., `'mr'` or `'hi'`) AND the **Clinician/Doctor speaks English**, TRANSLATE the Clinician's English question/sentence into natural, polite `conversation_patient_language` (e.g., Devanagari Marathi/Hindi) inside `native_text` so the patient can read BOTH their own words and the doctor's questions in their native language!\n"
        "       * If `conversation_patient_language` is `'en'` (English-only conversation), set `native_text` identical to `english_text`.\n"
        "   - `text`: mirror `english_text`.\n"
        "   - `detected_language`: `conversation_patient_language`.\n"
        "3. Populate `english_transcript` with `[Role] english_text` lines, `native_transcript` with `[Role] native_text` lines, and `transcript` matching `english_transcript`.\n"
        "Diarization & clinical role assignment rules:\n"
        "- Split speaker turns cleanly with timestamps (`start`, `end` in seconds) and sequential `speaker_id` labels (`SPEAKER_00`, `SPEAKER_01`, ...).\n"
        "- Assign `role` strictly as 'Clinician', 'Patient', or 'Companion'. In 2-speaker conversations assign strictly 'Clinician' and 'Patient' (NEVER 'Companion').\n"
        "- Tag clinical intake/screening questions asking about symptoms, pain, onset, or fever (in any language) as 'Clinician'; symptom/history statements as 'Patient'.\n"
        f"- {silence_rule}\n"
        "Return strictly valid JSON matching the schema."
    )

    prompt_text = (
        f"Intake clinician on duty: {staff_name}. "
        f"Requested language='{language}', task='{task}'. "
        "Detect `conversation_patient_language`, diarize speaker turns, and in a single pass fill both `english_text` (Doctor view) "
        "and `native_text` in `conversation_patient_language` (Patient view, translating Clinician English turns into the patient's native language)."
    )

    clean_mime = _normalize_audio_mime(mime_type)
    if len(audio_bytes) > INLINE_BYTES_THRESHOLD:
        import tempfile

        suffix = ".wav" if "wav" in clean_mime else ".webm"
        tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
        try:
            tmp.write(audio_bytes)
            tmp.close()
            raw_out = generate_structured_from_file(
                system_instruction=system_instruction,
                prompt_text=prompt_text,
                file_path=Path(tmp.name),
                mime_type=clean_mime,
                schema_cls=GeminiVoiceDiarizationOutput,
            )
            return _finalize_gemini_voice_output(raw_out, language)
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    raw_out = generate_structured_inline(
        system_instruction=system_instruction,
        prompt_text=prompt_text,
        schema_cls=GeminiVoiceDiarizationOutput,
        media_bytes=audio_bytes,
        mime_type=clean_mime,
    )
    return _finalize_gemini_voice_output(raw_out, language)
