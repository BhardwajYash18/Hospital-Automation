"""Pluggable AI inference router supporting Gemini 3.5 Flash Lite (default) and optional DGX endpoint."""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from config import settings
from services.gemini_service import GeminiServiceError, generate_structured_media

T = TypeVar("T", bound=BaseModel)


def _call_dgx_provider(
    *,
    modality: str,
    task: str,
    system_instruction: str,
    prompt_text: str,
    schema_cls: type[T],
    file_path: Path | None = None,
    mime_type: str | None = None,
) -> T:
    """Delegate structured inference to a self-hosted DGX endpoint (Whisper/Qwen2.5-VL/YOLOv8)."""
    endpoint = f"{settings.dgx_base_url.rstrip('/')}/infer/{modality}/{task}"
    payload = {
        "system_instruction": system_instruction,
        "prompt_text": prompt_text,
        "response_schema": schema_cls.model_json_schema(),
        "file_path": str(file_path) if file_path else None,
        "mime_type": mime_type,
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            raw = resp.read().decode("utf-8")
        return schema_cls.model_validate_json(raw)
    except ValidationError as exc:
        raise GeminiServiceError(
            status_code=422,
            code="DGX_SCHEMA_VALIDATION_FAILED",
            message=f"DGX response failed {schema_cls.__name__} validation: {exc}",
        ) from exc
    except Exception as exc:
        raise GeminiServiceError(
            status_code=502,
            code="DGX_ENDPOINT_ERROR",
            message=f"DGX inference request to {endpoint} failed: {exc}",
        ) from exc


def run_structured_inference(
    *,
    modality: str,
    task: str,
    system_instruction: str,
    prompt_text: str,
    schema_cls: type[T],
    file_path: Path | None = None,
    mime_type: str | None = None,
    prefer_files_api: bool = False,
) -> T:
    """Route multimodal structured JSON inference through Gemini (default) or DGX."""
    provider = settings.model_provider
    if provider == "dgx":
        return _call_dgx_provider(
            modality=modality,
            task=task,
            system_instruction=system_instruction,
            prompt_text=prompt_text,
            schema_cls=schema_cls,
            file_path=file_path,
            mime_type=mime_type,
        )

    return generate_structured_media(
        system_instruction=system_instruction,
        prompt_text=prompt_text,
        schema_cls=schema_cls,
        file_path=file_path,
        mime_type=mime_type,
        prefer_files_api=prefer_files_api,
    )
