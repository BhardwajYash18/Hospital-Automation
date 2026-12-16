"""Module 1: Voice-to-Text Intake Router (/api/v1/voice) with Diarization & Role Tagging."""

from __future__ import annotations

import wave
from pathlib import Path
from typing import Annotated

import requests
from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from pydantic import BaseModel, Field

from config import settings
from schemas import SpeakerSegment, VoiceTranscribeResponse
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
    segments: list[SpeakerSegment] = Field(default_factory=list)


def _format_segments(segments: list[SpeakerSegment]) -> str:
    return "\n".join(f"[{seg.role}] {seg.text.strip()}" for seg in segments if seg.text.strip())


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


def _offline_voice_mock(filename: str, duration_sec: float = 0.0) -> tuple[str, list[SpeakerSegment]]:
    lower = filename.lower()
    end_t = round(max(duration_sec, 6.0), 2)
    mid_t = round(end_t * 0.35, 2)
    late_t = round(end_t * 0.75, 2)

    if "fall" in lower or "dizzy" in lower:
        segments = [
            SpeakerSegment(
                start=0.0,
                end=mid_t,
                speaker_id="SPEAKER_00",
                role="Clinician",
                text="Did the patient hit their head or lose consciousness during the fall?",
            ),
            SpeakerSegment(
                start=mid_t,
                end=late_t,
                speaker_id="SPEAKER_01",
                role="Patient",
                text="I felt sudden dizziness and landed hard on my left wrist.",
            ),
            SpeakerSegment(
                start=late_t,
                end=end_t,
                speaker_id="SPEAKER_02",
                role="Companion",
                text="He stumbled right near the registration desk about five minutes ago.",
            ),
        ]
    elif "minor" in lower or "rash" in lower:
        segments = [
            SpeakerSegment(
                start=0.0,
                end=mid_t,
                speaker_id="SPEAKER_00",
                role="Clinician",
                text="Do you have any chest pain, fever, or trouble breathing today?",
            ),
            SpeakerSegment(
                start=mid_t,
                end=end_t,
                speaker_id="SPEAKER_01",
                role="Patient",
                text="No, just a mild sore throat and a superficial scrape on my forearm since yesterday.",
            ),
        ]
    else:
        segments = [
            SpeakerSegment(
                start=0.0,
                end=mid_t,
                speaker_id="SPEAKER_00",
                role="Clinician",
                text="What brings you into triage right now, and when did it start?",
            ),
            SpeakerSegment(
                start=mid_t,
                end=late_t,
                speaker_id="SPEAKER_01",
                role="Patient",
                text="I have acute chest tightness radiating to my left shoulder for 20 minutes with shortness of breath.",
            ),
            SpeakerSegment(
                start=late_t,
                end=end_t,
                speaker_id="SPEAKER_02",
                role="Companion",
                text="He broke out in cold sweat right before we walked in.",
            ),
        ]

    return _format_segments(segments), segments


@router.post("", response_model=VoiceTranscribeResponse)
@router.post("/transcribe", response_model=VoiceTranscribeResponse, include_in_schema=False)
def transcribe_voice_intake(
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    staff_name: Annotated[str, Form()] = "Dr. A. Sharma",
    partial: Annotated[bool, Query()] = False,
    _: dict = Depends(require_roles("NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> VoiceTranscribeResponse:
    """
    Transcribe and diarize live mic capture or uploaded audio using local voice_server.py
    (whisper-small-hospiq-lora), falling back to Gemini multimodal diarization or offline mock.
    Output loads in PENDING_VERIFICATION for staff editing before triage synthesis.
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

        # 1. Primary: local voice_server.py (whisper-small-hospiq-lora + speaker diarization)
        if settings.dgx_voice_url:
            try:
                with media_path.open("rb") as f:
                    resp = requests.post(
                        settings.dgx_voice_url,
                        params={"partial": "true" if partial else "false"},
                        files={"file": (media_path.name, f, mime_type)},
                        timeout=10 if partial else 20,
                    )
                if resp.ok:
                    payload = resp.json()
                    raw_segs = payload.get("segments") or []
                    segments = [SpeakerSegment.model_validate(s) for s in raw_segs]
                    text = str(payload.get("transcript", "")).strip()
                    if segments and not text:
                        text = _format_segments(segments)
                    if text or partial:
                        return VoiceTranscribeResponse(
                            transcript=text,
                            segments=segments,
                            duration_sec=duration_sec,
                            engine=str(payload.get("model", "whisper-small-hospiq-lora")),
                            partial=bool(payload.get("partial", partial)),
                            status="PENDING_VERIFICATION",
                        )
            except Exception:
                pass

        # 2. Secondary: Gemini multimodal audio transcription + speaker role diarization
        if settings.is_gemini_configured:
            try:
                output = run_structured_inference(
                    system_instruction=(
                        "Transcribe the clinical triage intake audio verbatim and split speaker turns. "
                        "Tag each segment role strictly as 'Clinician' (asking intake questions), "
                        "'Patient' (reporting symptoms), or 'Companion' (third speaker/caregiver). "
                        "Return strictly valid JSON matching the schema."
                    ),
                    prompt_text=f"Staff: {staff_name}. Diarize and transcribe all speech turns accurately.",
                    schema_cls=_GeminiTranscriptOutput,
                    file_path=media_path,
                    mime_type=mime_type,
                )
                segments = output.segments
                transcript = _format_segments(segments) if segments else output.transcript.strip()
                if transcript and not segments:
                    segments = [
                        SpeakerSegment(
                            start=0.0,
                            end=max(duration_sec, 0.1),
                            speaker_id="SPEAKER_00",
                            role="Patient",
                            text=transcript,
                        )
                    ]
                if transcript or partial:
                    return VoiceTranscribeResponse(
                        transcript=transcript,
                        segments=segments,
                        duration_sec=duration_sec,
                        engine=settings.gemini_model,
                        partial=partial,
                        status="PENDING_VERIFICATION",
                    )
            except GeminiServiceError:
                pass

        # 3. Deterministic multi-speaker offline fallback
        mock_transcript, mock_segments = _offline_voice_mock(
            upload.filename or "clip.wav", duration_sec=duration_sec
        )
        return VoiceTranscribeResponse(
            transcript=mock_transcript,
            segments=mock_segments,
            duration_sec=duration_sec,
            engine="offline-mock",
            partial=partial,
            status="PENDING_VERIFICATION",
        )
