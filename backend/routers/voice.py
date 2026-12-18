"""Module 1: Voice-to-Text Intake Router (/api/v1/voice) with Diarization & Role Tagging."""

from __future__ import annotations

import logging
import wave
from pathlib import Path
from typing import Annotated

import requests
from fastapi import APIRouter, Depends, File, Form, Query, UploadFile

from config import settings
from schemas import SpeakerSegment, VoiceTranscribeResponse
from services.auth_service import require_roles
from services.gemini_service import (
    GeminiServiceError,
    transcribe_multilingual_voice_with_gemini,
)
from services.media_utils import (
    AUDIO_EXT_MIME,
    AUDIO_MIME_TYPES,
    MAX_AUDIO_BYTES,
    raise_api_error,
    resolve_media_input,
)

logger = logging.getLogger("hospiq.voice")
router = APIRouter(prefix="/api/v1/voice", tags=["Voice Intake"])

_VALID_LANGUAGES = {"auto", "en", "hi", "mr"}
_VALID_TASKS = {"transcribe", "translate"}


def _format_segments(segments: list[SpeakerSegment], mode: str = "english") -> str:
    lines: list[str] = []
    for seg in segments:
        body = (
            (seg.english_text or seg.text or seg.native_text)
            if mode == "english"
            else (seg.native_text or seg.text or seg.english_text)
        ).strip()
        if body:
            lines.append(f"[{seg.role}] {body}")
    return "\n".join(lines)


def _normalize_segments_dual(
    segments: list[SpeakerSegment], default_lang: str = "en"
) -> list[SpeakerSegment]:
    lang = default_lang if default_lang != "auto" else "en"
    out: list[SpeakerSegment] = []
    for seg in segments:
        native = (seg.native_text or seg.text or seg.english_text).strip()
        english = (seg.english_text or seg.text or seg.native_text).strip()
        if not native and not english:
            continue
        native = native or english
        english = english or native
        out.append(
            SpeakerSegment(
                start=seg.start,
                end=seg.end,
                speaker_id=seg.speaker_id,
                role=seg.role,
                text=english,
                native_text=native,
                english_text=english,
                detected_language=seg.detected_language or lang,
            )
        )
    return out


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

    raw_eng = _format_segments(segments, mode="english")
    raw_nat = _format_segments(segments, mode="native")
    norm = _normalize_segments_dual(segments, "en")
    return raw_eng or raw_nat, norm


@router.post("", response_model=VoiceTranscribeResponse)
@router.post("/transcribe", response_model=VoiceTranscribeResponse, include_in_schema=False)
def transcribe_voice_intake(
    audio_file: Annotated[UploadFile | None, File()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    staff_name: Annotated[str, Form()] = "Dr. A. Sharma",
    language: Annotated[str, Form()] = "auto",
    task: Annotated[str, Form()] = "transcribe",
    partial: Annotated[bool, Query()] = False,
    _: dict = Depends(require_roles("NURSE", "DOCTOR", "SUPER_ADMIN")),
) -> VoiceTranscribeResponse:
    """
    Transcribe/translate and diarize live mic capture or uploaded audio.
    Routes multilingual/translation requests (language != 'en' or task == 'translate') to
    Gemini multimodal API directly; routes English transcription through local Whisper LoRA
    when available, falling back automatically to Gemini or offline mock.
    """
    upload = audio_file or file
    if upload is None:
        raise_api_error(
            400,
            "MEDIA_REQUIRED",
            "Provide 'audio_file' or 'file' (.wav/.webm/.mp3) for transcription.",
            field="audio_file",
        )

    lang_norm = (language or "auto").strip().lower()
    if lang_norm not in _VALID_LANGUAGES:
        raise_api_error(
            400,
            "INVALID_LANGUAGE",
            f"Unsupported language '{language}'. Allowed: auto, en, hi, mr.",
            field="language",
        )

    task_norm = (task or "transcribe").strip().lower()
    if task_norm not in _VALID_TASKS:
        raise_api_error(
            400,
            "INVALID_TASK",
            f"Unsupported task '{task}'. Allowed: transcribe, translate.",
            field="task",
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

        # 1. Local Whisper-Small LoRA ONLY for English verbatim transcription when running
        if lang_norm == "en" and task_norm == "transcribe" and settings.dgx_voice_url:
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
                    segments = _normalize_segments_dual(
                        [SpeakerSegment.model_validate(s) for s in raw_segs], "en"
                    )
                    eng_text = _format_segments(segments, mode="english") if segments else str(payload.get("transcript", "")).strip()
                    nat_text = _format_segments(segments, mode="native") if segments else eng_text
                    if eng_text or partial:
                        return VoiceTranscribeResponse(
                            transcript=eng_text,
                            english_transcript=eng_text,
                            native_transcript=nat_text,
                            conversation_patient_language="en",
                            segments=segments,
                            duration_sec=duration_sec,
                            language="en",
                            engine=str(payload.get("model", "whisper-small-hospiq-lora")),
                            partial=bool(payload.get("partial", partial)),
                            status="PENDING_VERIFICATION",
                        )
            except Exception:
                pass

        is_live_capture = (upload.filename or "").startswith("live_")

        # 2. Multilingual / Translation / Fallback: single-pass Gemini Audio API
        if settings.is_gemini_configured:
            try:
                output = transcribe_multilingual_voice_with_gemini(
                    audio_bytes=media_path.read_bytes(),
                    mime_type=mime_type,
                    staff_name=staff_name,
                    language=lang_norm,
                    task=task_norm,
                    partial=partial,
                )
                detected_lang = (
                    output.conversation_patient_language
                    or output.language
                    or (lang_norm if lang_norm != "auto" else "en")
                )
                segments = _normalize_segments_dual(output.segments, detected_lang)
                eng_text = _format_segments(segments, mode="english") if segments else (output.english_transcript or output.transcript).strip()
                nat_text = _format_segments(segments, mode="native") if segments else (output.native_transcript or eng_text).strip()
                if (eng_text or nat_text) and not segments:
                    eng_val = eng_text or nat_text
                    nat_val = nat_text or eng_text
                    segments = [
                        SpeakerSegment(
                            start=0.0,
                            end=max(duration_sec, 0.1),
                            speaker_id="SPEAKER_00",
                            role="Patient",
                            text=eng_val,
                            native_text=nat_val,
                            english_text=eng_val,
                            detected_language=detected_lang,
                        )
                    ]
                    eng_text = _format_segments(segments, mode="english")
                    nat_text = _format_segments(segments, mode="native")
                if eng_text or partial:
                    return VoiceTranscribeResponse(
                        transcript=eng_text,
                        english_transcript=eng_text,
                        native_transcript=nat_text,
                        conversation_patient_language=detected_lang,
                        segments=segments,
                        duration_sec=duration_sec,
                        language=detected_lang,
                        engine=settings.gemini_model,
                        partial=partial,
                        status="PENDING_VERIFICATION",
                    )
            except GeminiServiceError as exc:
                logger.warning(
                    "Gemini voice transcription failed (lang=%s, task=%s, mime=%s, partial=%s): [%s] %s",
                    lang_norm,
                    task_norm,
                    mime_type,
                    partial,
                    exc.code,
                    exc.message,
                )
                raise_api_error(exc.status_code, exc.code, exc.message, field="audio_file")

        # 3. Guard live dictation / multilingual requests from silently injecting mock text
        if is_live_capture or lang_norm in ("hi", "mr") or task_norm == "translate":
            raise_api_error(
                503,
                "VOICE_ENGINE_UNAVAILABLE",
                "Gemini transcription is unavailable (check GEMINI_API_KEY in backend/.env) and local Whisper does not serve non-English/live fallback.",
                field="audio_file",
            )

        # 4. Deterministic multi-speaker offline fallback (offline test/sample clips only)
        mock_transcript, mock_segments = _offline_voice_mock(
            upload.filename or "clip.wav", duration_sec=duration_sec
        )
        return VoiceTranscribeResponse(
            transcript=mock_transcript,
            english_transcript=mock_transcript,
            native_transcript=mock_transcript,
            conversation_patient_language="en" if task_norm == "translate" or lang_norm == "auto" else lang_norm,
            segments=mock_segments,
            duration_sec=duration_sec,
            language="en" if task_norm == "translate" or lang_norm == "auto" else lang_norm,
            engine="offline-mock",
            partial=partial,
            status="PENDING_VERIFICATION",
        )
