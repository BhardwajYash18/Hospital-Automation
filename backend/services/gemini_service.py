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
    """Structured multilingual audio transcription, translation, and speaker diarization schema."""

    language: str = "en"
    transcript: str = ""
    segments: list[SpeakerSegment] = Field(default_factory=list)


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
    Transcribe/translate multilingual clinical audio (English, Hindi, Marathi, Hinglish)
    with speaker diarization and clinical role tagging via google-genai structured JSON.
    """
    lang_map = {
        "auto": "auto-detect (English, Hindi, Marathi, or Hinglish code-mixed speech)",
        "en": "English",
        "hi": "Hindi (including Hinglish code-mixed speech)",
        "mr": "Marathi",
    }
    lang_desc = lang_map.get(language, lang_map["auto"])

    task_rule = (
        "TASK = TRANSLATE: Translate every speaker turn accurately into clear, concise clinical English, "
        "preserving exact symptom details, onset timings, severity, and speaker identity. Populate `transcript` "
        "and each `segments[i].text` strictly in English."
        if task == "translate"
        else "TASK = TRANSCRIBE: Preserve the spoken language verbatim in each turn (use Devanagari script "
        "for spoken Hindi/Marathi phrases, or natural Hinglish/English as spoken)."
    )

    clean_mime = _normalize_audio_mime(mime_type)
    silence_rule = (
        "This is a rolling live chunk (`partial=true`); if only silence or background noise is audible with "
        "no clear speech, return `transcript: \"\"` and `segments: []` without inventing any words."
        if partial
        else "Never invent or guess words on silence or noise; if no intelligible speech is present, return `transcript: \"\"` and `segments: []`."
    )

    system_instruction = (
        "You are a multilingual hospital triage audio transcription and speaker diarization assistant (HOSPIQ AI).\n"
        f"Expected / hinted language: {lang_desc}.\n"
        f"{task_rule}\n"
        "Diarization & clinical role assignment rules:\n"
        "- Split speaker turns cleanly with timestamps (`start`, `end` in seconds) and sequential `speaker_id` labels "
        "(`SPEAKER_00`, `SPEAKER_01`, `SPEAKER_02`, ...).\n"
        "- Assign `role` strictly as 'Clinician', 'Patient', or 'Companion'.\n"
        "- In a 2-speaker conversation, assign roles strictly as 'Clinician' and 'Patient' (NEVER 'Companion'). "
        "Use 'Companion' only when 3 or more distinct speakers exist and the extra speaker is a caregiver/relative.\n"
        "- Tag clinical intake or screening questions asking about symptoms, pain location, onset, or fever across "
        "English, Hindi, Marathi, or Hinglish as 'Clinician'.\n"
        "- Tag symptom/history reports as 'Patient'.\n"
        "- Report `language` as one of `'en'`, `'hi'`, `'mr'`, or `'hinglish'` matching the audio.\n"
        f"- {silence_rule}\n"
        "Return strictly valid JSON matching the schema."
    )

    prompt_text = (
        f"Intake clinician on duty: {staff_name}. "
        f"Requested language='{language}', task='{task}'. "
        "Transcribe/diarize strictly what is audible in this audio clip."
    )

    if len(audio_bytes) > INLINE_BYTES_THRESHOLD:
        import tempfile

        suffix = ".wav" if "wav" in clean_mime else ".webm"
        tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
        try:
            tmp.write(audio_bytes)
            tmp.close()
            return generate_structured_from_file(
                system_instruction=system_instruction,
                prompt_text=prompt_text,
                file_path=Path(tmp.name),
                mime_type=clean_mime,
                schema_cls=GeminiVoiceDiarizationOutput,
            )
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    return generate_structured_inline(
        system_instruction=system_instruction,
        prompt_text=prompt_text,
        schema_cls=GeminiVoiceDiarizationOutput,
        media_bytes=audio_bytes,
        mime_type=clean_mime,
    )
