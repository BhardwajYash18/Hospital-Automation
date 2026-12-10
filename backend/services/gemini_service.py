"""Unified Gemini 3.5 Flash Lite service using the official google-genai SDK."""

from __future__ import annotations

import time
from pathlib import Path
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, ValidationError

from config import settings

T = TypeVar("T", bound=BaseModel)

INLINE_BYTES_THRESHOLD = 15 * 1024 * 1024


class GeminiServiceError(Exception):
    """Structured error raised when Gemini configuration, upload, or validation fails."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def get_gemini_model() -> str:
    return settings.gemini_model


def is_gemini_configured() -> bool:
    return settings.is_gemini_configured


def _build_client() -> genai.Client:
    if not settings.is_gemini_configured:
        raise GeminiServiceError(
            status_code=503,
            code="GEMINI_NOT_CONFIGURED",
            message="GEMINI_API_KEY is missing or still set to the template placeholder in .env.",
        )
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(timeout=12_000),
    )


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
