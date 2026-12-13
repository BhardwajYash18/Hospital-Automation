"""Module 1: Voice-to-Text Intake Router (/api/v1/voice)."""

from __future__ import annotations

import wave
from pathlib import Path
from typing import Annotated

import requests
from fastapi import APIRouter, Depends, File, Form, UploadFile
from pydantic import BaseModel

from config import settings
from schemas import VoiceTranscribeResponse
from services.auth_service import require_roles
from services.gemini_service import GeminiServiceError
from services.inference_router import run_structured_inference
from services.media_utils import (
    AUDIO_EXT_MIME,
    AUDIO_MIME_TYPES,
    MAX_AUDIO_BYTES,
    raise_api_error,
    resolve_media_input,
)

router = APIRouter(prefix="/api/v1/voice", tags=["Voice Intake"])


class _GeminiTranscriptOutput(BaseModel):
    transcript: str


def _probe_wav_duration(path: Path) -> float:
    if path.suffix.lower() != ".wav":
        return 0.0
    try:
        with wave.open(str(path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate() or 16000
            return round(frames / float(rate), 2)
    except Exception:
        return 0.0


def _offline_voice_mock(filename: str) -> str:
    lower = filename.lower()
    if "fall" in lower or "dizzy" in lower:
        return (
            "Patient stumbled in waiting corridor, complains of sudden dizziness "
            "and left wrist pain after impact. [Offline Mock STT]"
        )
    if "minor" in lower or "rash" in lower:
        return (
            "Patient reports mild sore throat and superficial scrape on right forearm "
            "since yesterday, vitals stable. [Offline Mock STT]"
        )
    return (
        "Patient reports acute chest tightness radiating to left shoulder for 20 minutes "
        "with mild shortness of breath and diaphoresis. [Offline Mock STT]"
    )


@router.post("", response_model=VoiceTranscribeResponse)
@router.post("/transcribe", response_model=VoiceTranscribeResponse, include_in_schema=False)
def transcribe_voice_intake(
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    staff_name: Annotated[str, Form()] = "Dr. A. Sharma",
    _: dict = Depends(require_roles("NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> VoiceTranscribeResponse:
    """
    Transcribe live mic capture or uploaded .wav/.webm audio using local voice_server.py
    (whisper-small-hospiq-lora), falling back to Gemini 2.5 Flash or deterministic offline mock.
    Output always loads in PENDING_VERIFICATION for staff editing before triage synthesis.
    """
    upload = audio_file or file
    if upload is None:
        raise_api_error(
            400,
            "MEDIA_REQUIRED",
            "Provide 'audio_file' or 'file' (.wav/.webm/.mp3) for transcription.",
            field="audio_file",
        )

    with resolve_media_input(
        upload=upload,
        allowed_mimes=AUDIO_MIME_TYPES,
        ext_map=AUDIO_EXT_MIME,
        max_bytes=MAX_AUDIO_BYTES,
        field_name="audio_file",
        required=True,
        persist=False,
    ) as (media_path, mime_type, _):
        assert media_path is not None and mime_type is not None
        duration_sec = _probe_wav_duration(media_path)

        # 1. Primary: local voice_server.py (whisper-small-hospiq-lora)
        if settings.dgx_voice_url:
            try:
                with media_path.open("rb") as f:
                    resp = requests.post(
                        settings.dgx_voice_url,
                        files={"file": (media_path.name, f, mime_type)},
                        timeout=15,
                    )
                if resp.ok:
                    payload = resp.json()
                    text = str(payload.get("transcript", "")).strip()
                    if text:
                        return VoiceTranscribeResponse(
                            transcript=text,
                            duration_sec=duration_sec,
                            engine=str(payload.get("model", "whisper-small-hospiq-lora")),
                            status="PENDING_VERIFICATION",
                        )
            except Exception:
                pass

        # 2. Secondary: Gemini 2.5 Flash multimodal audio transcription
        if settings.is_gemini_configured:
            try:
                output = run_structured_inference(
                    system_instruction=(
                        "Transcribe the clinical patient intake audio verbatim into clean plain text. "
                        "Return strictly valid JSON with a single 'transcript' string field."
                    ),
                    prompt_text=f"Staff: {staff_name}. Transcribe the patient's symptoms accurately.",
                    schema_cls=_GeminiTranscriptOutput,
                    file_path=media_path,
                    mime_type=mime_type,
                )
                return VoiceTranscribeResponse(
                    transcript=output.transcript.strip(),
                    duration_sec=duration_sec,
                    engine=settings.gemini_model,
                    status="PENDING_VERIFICATION",
                )
            except GeminiServiceError:
                pass

        # 3. Deterministic offline fallback
        return VoiceTranscribeResponse(
            transcript=_offline_voice_mock(upload.filename or "clip.wav"),
            duration_sec=duration_sec,
            engine="offline-mock",
            status="PENDING_VERIFICATION",
        )
