"""Inference dispatcher routing structured multimodal calls via Gemini 2.5 Flash."""

from __future__ import annotations

from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel

from services.gemini_service import generate_structured_media

T = TypeVar("T", bound=BaseModel)


def run_structured_inference(
    *,
    system_instruction: str,
    prompt_text: str,
    schema_cls: type[T],
    file_path: Path | None = None,
    mime_type: str | None = None,
    prefer_files_api: bool = False,
) -> T:
    """Run strict Pydantic JSON inference through Gemini 2.5 Flash."""
    return generate_structured_media(
        system_instruction=system_instruction,
        prompt_text=prompt_text,
        schema_cls=schema_cls,
        file_path=file_path,
        mime_type=mime_type,
        prefer_files_api=prefer_files_api,
    )
