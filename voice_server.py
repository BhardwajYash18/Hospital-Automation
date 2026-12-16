"""HOSPIQ Local Whisper-Small LoRA Voice Server with Live Streaming Speaker Diarization."""

from __future__ import annotations

import io
import os
import re
import tempfile
from typing import Any

import librosa
import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, File, UploadFile
from peft import PeftModel
from transformers import WhisperForConditionalGeneration, WhisperProcessor

try:
    from sklearn.cluster import AgglomerativeClustering
except ImportError:
    AgglomerativeClustering = None  # type: ignore[assignment]

try:
    from silero_vad import get_speech_timestamps, load_silero_vad  # type: ignore[import-not-found]
except ImportError:
    get_speech_timestamps = None  # type: ignore[assignment]
    load_silero_vad = None  # type: ignore[assignment]

try:
    from speechbrain.inference.speaker import EncoderClassifier  # type: ignore[import-not-found]
    from speechbrain.utils.fetching import LocalStrategy  # type: ignore[import-not-found]
except ImportError:
    EncoderClassifier = None  # type: ignore[assignment]
    LocalStrategy = None  # type: ignore[assignment]

app = FastAPI(title="HOSPIQ Local Whisper-Small LoRA Server")

BASE_MODEL = "openai/whisper-small"
ADAPTER_DIR = "D:/Codes/College/HospitalAutomation/models/whisper-small-hospiq-lora"
SAMPLE_RATE = 16000
PARTIAL_WINDOW_SEC = 15

processor = WhisperProcessor.from_pretrained(ADAPTER_DIR)
_has_cuda = torch.cuda.is_available()
_device = "cuda" if _has_cuda else "cpu"
_sb_device = "cuda:0" if _has_cuda else "cpu"
_dtype = torch.float16 if _has_cuda else torch.float32
base = WhisperForConditionalGeneration.from_pretrained(
    BASE_MODEL, torch_dtype=_dtype
).to(_device)
model = PeftModel.from_pretrained(base, ADAPTER_DIR).eval()

_silero_model: Any | None = None
_spk_encoder: Any | None = None

_CLINICIAN_CUES = (
    "what brings",
    "brings you",
    "where is the pain",
    "where is",
    "since when",
    "how long",
    "any other symptoms",
    "any fever",
    "any chest",
    "any pain",
    "symptom",
    "tell me",
    "good morning",
    "good afternoon",
    "hello",
    "do you have",
    "are you experiencing",
    "shortness of breath",
    "where does",
    "rate your pain",
    "on a scale",
    "allergies",
    "medications",
    "let me check",
    "can you tell me",
    "when did",
    "what happened",
    "are you having",
    "do you feel",
)
_CLINICIAN_WORD_RE = re.compile(r"\b(?:what|where|any|pain|symptom|symptoms|hello)\b")
_PATIENT_CUES = (
    "i have",
    "i've",
    "i feel",
    "i am",
    "i'm",
    "my ",
    "hurts",
    "pain",
    "dizzy",
    "dizziness",
    "bleeding",
    "fell",
    "tightness",
    "since ",
)
_COMPANION_CUES = (
    "he ",
    "she ",
    "they ",
    "his ",
    "her ",
    "my father",
    "my mother",
    "my husband",
    "my wife",
    "brought him",
    "brought her",
    "collapsed",
)


def _get_silero_vad() -> Any | None:
    global _silero_model
    if load_silero_vad is None:
        return None
    if _silero_model is None:
        try:
            _silero_model = load_silero_vad()
        except Exception:
            return None
    return _silero_model


def _get_speaker_encoder() -> Any | None:
    global _spk_encoder
    if EncoderClassifier is None:
        return None
    if _spk_encoder is None:
        try:
            kwargs: dict[str, Any] = {
                "source": "speechbrain/spkrec-ecapa-voxceleb",
                "savedir": os.path.join(tempfile.gettempdir(), "speechbrain_ecapa"),
                "run_opts": {"device": _sb_device},
            }
            if LocalStrategy is not None:
                kwargs["local_strategy"] = LocalStrategy.COPY
            _spk_encoder = EncoderClassifier.from_hparams(**kwargs)
        except Exception as exc:
            print(f"[voice_server] Failed to load speaker encoder: {exc}")
            return None
    return _spk_encoder


# Warm singleton caches at startup so 3.5s partial chunks execute with minimal overhead
_get_silero_vad()
_get_speaker_encoder()


def _decode_audio_bytes(raw_bytes: bytes, filename: str, in_memory_only: bool) -> np.ndarray:
    """Decode uploaded audio to 16 kHz mono float32; keep partial chunks purely in memory."""
    try:
        data, sr = sf.read(io.BytesIO(raw_bytes), dtype="float32", always_2d=False)
        if isinstance(data, np.ndarray) and data.ndim > 1:
            data = np.mean(data, axis=1)
        audio = np.asarray(data, dtype=np.float32)
        if sr != SAMPLE_RATE and len(audio) > 0:
            audio = librosa.resample(audio, orig_sr=int(sr), target_sr=SAMPLE_RATE)
        return audio
    except Exception:
        if in_memory_only:
            return np.zeros(0, dtype=np.float32)

    suffix = os.path.splitext(filename or "clip.wav")[1] or ".wav"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        tmp.write(raw_bytes)
        tmp.close()
        audio, _ = librosa.load(tmp.name, sr=SAMPLE_RATE, mono=True)
        return np.asarray(audio, dtype=np.float32)
    finally:
        if os.path.exists(tmp.name):
            os.remove(tmp.name)


def _split_long_span(
    audio: np.ndarray,
    s_sec: float,
    e_sec: float,
    sr: int = SAMPLE_RATE,
    max_dur: float = 6.0,
    min_sub_dur: float = 1.2,
) -> list[tuple[float, float]]:
    """Sub-split turns longer than max_dur at local RMS energy minima."""
    dur = e_sec - s_sec
    if dur <= max_dur or dur < min_sub_dur * 2:
        return [(round(s_sec, 2), round(e_sec, 2))]

    start_i = int(s_sec * sr)
    end_i = int(e_sec * sr)
    segment = audio[start_i:end_i]
    hop = 256
    frame = 1024
    if len(segment) <= frame:
        return [(round(s_sec, 2), round(e_sec, 2))]

    rms = librosa.feature.rms(y=segment, frame_length=frame, hop_length=hop)[0]
    margin_frames = max(1, int((min_sub_dur * sr) / hop))
    if len(rms) <= margin_frames * 2:
        return [(round(s_sec, 2), round(e_sec, 2))]

    search_slice = rms[margin_frames : len(rms) - margin_frames]
    min_idx = int(np.argmin(search_slice)) + margin_frames
    split_sec = s_sec + (min_idx * hop) / float(sr)

    left = _split_long_span(audio, s_sec, split_sec, sr=sr, max_dur=max_dur, min_sub_dur=min_sub_dur)
    right = _split_long_span(audio, split_sec, e_sec, sr=sr, max_dur=max_dur, min_sub_dur=min_sub_dur)
    return left + right


def _normalize_spans(
    audio: np.ndarray, spans: list[tuple[float, float]], sr: int = SAMPLE_RATE
) -> list[tuple[float, float]]:
    """Enforce >=0.35s pause separation and sub-split >6.0s turns at energy minima."""
    out: list[tuple[float, float]] = []
    for s_sec, e_sec in spans:
        if e_sec - s_sec < 0.25:
            continue
        out.extend(_split_long_span(audio, s_sec, e_sec, sr=sr, max_dur=6.0))
    return out


def _segment_speech_energy(audio: np.ndarray, sr: int = SAMPLE_RATE) -> list[tuple[float, float]]:
    """Split 16 kHz mono audio into speech windows via energy/pause thresholding (>=0.35s)."""
    total_dur = len(audio) / float(sr)
    if total_dur <= 0.15:
        return []

    intervals = librosa.effects.split(audio, top_db=24, frame_length=1024, hop_length=256)
    if len(intervals) == 0:
        return _split_long_span(audio, 0.0, round(total_dur, 2), sr=sr, max_dur=6.0)

    merged: list[tuple[float, float]] = []
    min_gap_sec = 0.35
    for start_idx, end_idx in intervals:
        s_sec = start_idx / float(sr)
        e_sec = end_idx / float(sr)
        if e_sec - s_sec < 0.25:
            continue
        if merged and (s_sec - merged[-1][1]) < min_gap_sec and (e_sec - merged[-1][0]) <= 6.0:
            merged[-1] = (merged[-1][0], e_sec)
        else:
            merged.append((s_sec, e_sec))

    spans = _normalize_spans(audio, merged, sr=sr)
    return spans or _split_long_span(audio, 0.0, round(total_dur, 2), sr=sr, max_dur=6.0)


def _segment_speech(audio: np.ndarray, sr: int = SAMPLE_RATE) -> list[tuple[float, float]]:
    """Use silero-vad (>=0.35s silence split) when available, else energy/pause segmentation."""
    vad = _get_silero_vad()
    if vad is not None and get_speech_timestamps is not None:
        try:
            wav_tensor = torch.from_numpy(audio.astype(np.float32))
            stamps = get_speech_timestamps(
                wav_tensor,
                vad,
                sampling_rate=sr,
                min_silence_duration_ms=350,
                speech_pad_ms=80,
                return_seconds=True,
            )
            raw_spans = [
                (float(st["start"]), float(st["end"]))
                for st in stamps
                if float(st["end"]) - float(st["start"]) >= 0.25
            ]
            spans = _normalize_spans(audio, raw_spans, sr=sr)
            if spans:
                return spans
        except Exception:
            pass
    return _segment_speech_energy(audio, sr=sr)


def _diarize_segments(
    audio: np.ndarray, spans: list[tuple[float, float]], sr: int = SAMPLE_RATE
) -> list[str]:
    """
    Cluster speaker turns using SpeechBrain ECAPA-TDNN + AgglomerativeClustering.
    Falls back cleanly to single-speaker SPEAKER_00 if dependencies are absent.
    """
    if len(spans) <= 1 or AgglomerativeClustering is None:
        return ["SPEAKER_00"] * len(spans)

    encoder = _get_speaker_encoder()
    if encoder is None:
        return ["SPEAKER_00"] * len(spans)

    embeddings: list[np.ndarray] = []
    for s_sec, e_sec in spans:
        chunk = audio[int(s_sec * sr) : int(e_sec * sr)]
        if len(chunk) < int(0.4 * sr):
            pad = np.zeros(int(0.4 * sr) - len(chunk), dtype=np.float32)
            chunk = np.concatenate([chunk, pad])
        try:
            wav = torch.tensor(chunk, dtype=torch.float32).unsqueeze(0).to(_sb_device)
            with torch.no_grad():
                emb = encoder.encode_batch(wav).squeeze().detach().cpu().numpy()
            emb = np.asarray(emb, dtype=np.float32).reshape(-1)
            norm = float(np.linalg.norm(emb)) or 1.0
            embeddings.append(emb / norm)
        except Exception:
            return ["SPEAKER_00"] * len(spans)

    try:
        clustering = AgglomerativeClustering(
            n_clusters=None,
            metric="cosine",
            linkage="average",
            distance_threshold=0.65,
        )
        labels = clustering.fit_predict(np.vstack(embeddings))
        remap: dict[int, str] = {}
        out: list[str] = []
        for lbl in labels:
            int_lbl = int(lbl)
            if int_lbl not in remap:
                remap[int_lbl] = f"SPEAKER_{len(remap):02d}"
            out.append(remap[int_lbl])
        return out
    except Exception:
        return ["SPEAKER_00"] * len(spans)


def _transcribe_chunk(chunk: np.ndarray) -> str:
    if len(chunk) < int(0.2 * SAMPLE_RATE):
        return ""
    inputs = processor(
        chunk, sampling_rate=SAMPLE_RATE, return_tensors="pt"
    ).input_features.to(_device, dtype=_dtype)
    with torch.no_grad():
        pred_ids = model.generate(inputs)
    return processor.batch_decode(pred_ids, skip_special_tokens=True)[0].strip()


def _score_clinician_cues(joined: str) -> int:
    phrase_hits = sum(1 for c in _CLINICIAN_CUES if c in joined)
    word_hits = len(_CLINICIAN_WORD_RE.findall(joined))
    q_hits = joined.count("?")
    return phrase_hits * 2 + word_hits + q_hits * 2


def _assign_clinical_roles(turns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tag speaker clusters as Clinician, Patient, or Companion (Companion only for >=3 speakers)."""
    if not turns:
        return []

    by_speaker: dict[str, list[str]] = {}
    speaker_order: list[str] = []
    for t in turns:
        spk = t["speaker_id"]
        if spk not in by_speaker:
            by_speaker[spk] = []
            speaker_order.append(spk)
        by_speaker[spk].append(t["text"].lower())

    role_map: dict[str, str] = {}

    if len(speaker_order) == 1:
        spk = speaker_order[0]
        joined = " ".join(by_speaker[spk])
        clin_hits = sum(1 for c in _CLINICIAN_CUES if c in joined) + joined.count("?")
        pat_hits = sum(1 for p in _PATIENT_CUES if p in joined)
        role_map[spk] = "Clinician" if (clin_hits >= 1 and clin_hits > pat_hits) else "Patient"
    elif len(speaker_order) == 2:
        s0, s1 = speaker_order[0], speaker_order[1]
        c0 = _score_clinician_cues(" ".join(by_speaker[s0]))
        c1 = _score_clinician_cues(" ".join(by_speaker[s1]))
        p0 = sum(2 for p in _PATIENT_CUES if p in " ".join(by_speaker[s0]))
        p1 = sum(2 for p in _PATIENT_CUES if p in " ".join(by_speaker[s1]))

        if c0 == 0 and c1 == 0:
            clinician_spk, patient_spk = s0, s1
        elif (c0 - p0, c0) >= (c1 - p1, c1):
            clinician_spk, patient_spk = s0, s1
        else:
            clinician_spk, patient_spk = s1, s0

        role_map[clinician_spk] = "Clinician"
        role_map[patient_spk] = "Patient"
    else:
        clin_scores: dict[str, int] = {}
        pat_scores: dict[str, int] = {}
        comp_scores: dict[str, int] = {}
        for spk in speaker_order:
            joined = " ".join(by_speaker[spk])
            clin_scores[spk] = _score_clinician_cues(joined)
            pat_scores[spk] = sum(2 for p in _PATIENT_CUES if p in joined)
            comp_scores[spk] = sum(2 for k in _COMPANION_CUES if k in joined)

        if any(clin_scores[s] > 0 for s in speaker_order):
            clinician_spk = max(
                speaker_order,
                key=lambda s: (clin_scores[s] - pat_scores[s], clin_scores[s], -speaker_order.index(s)),
            )
        else:
            clinician_spk = speaker_order[0]
        role_map[clinician_spk] = "Clinician"

        remaining = [s for s in speaker_order if s != clinician_spk]

        def _is_clinician_question(spk_id: str) -> bool:
            txt = " ".join(by_speaker[spk_id])
            return (
                "?" in txt
                or any(
                    q in txt
                    for q in (
                        "do you feel",
                        "any other symptoms",
                        "since when",
                        "how long",
                        "where is",
                        "what brings",
                    )
                )
                or clin_scores[spk_id] > pat_scores[spk_id]
            )

        patient_pool = [s for s in remaining if not _is_clinician_question(s)] or remaining
        patient_spk = max(
            patient_pool,
            key=lambda s: (pat_scores[s] - comp_scores[s], -speaker_order.index(s)),
        )
        role_map[patient_spk] = "Patient"

        for spk in remaining:
            if spk != patient_spk:
                role_map[spk] = "Clinician" if _is_clinician_question(spk) else "Companion"

    for t in turns:
        t["role"] = role_map.get(t["speaker_id"], "Patient")
    return turns


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "model": "whisper-small-hospiq-lora", "diarization": "enabled"}


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...), partial: bool = False) -> dict[str, Any]:
    raw_bytes = await file.read()
    audio = _decode_audio_bytes(raw_bytes, file.filename or "clip.wav", in_memory_only=partial)
    if len(audio) == 0:
        return {
            "transcript": "",
            "segments": [],
            "model": "whisper-small-hospiq-lora",
            "partial": partial,
        }

    if partial and len(audio) > PARTIAL_WINDOW_SEC * SAMPLE_RATE:
        audio = audio[-PARTIAL_WINDOW_SEC * SAMPLE_RATE :]

    spans = _segment_speech(audio, sr=SAMPLE_RATE)
    speaker_ids = _diarize_segments(audio, spans, sr=SAMPLE_RATE)

    # Merge consecutive same-speaker turns across pauses < 1.2s before transcription
    merged_turns: list[tuple[float, float, str]] = []
    for (s_sec, e_sec), spk_id in zip(spans, speaker_ids):
        s_f, e_f = float(s_sec), float(e_sec)
        if merged_turns and merged_turns[-1][2] == spk_id and (s_f - merged_turns[-1][1]) < 1.2:
            merged_turns[-1] = (merged_turns[-1][0], e_f, spk_id)
        else:
            merged_turns.append((s_f, e_f, spk_id))

    audio_dur = len(audio) / float(SAMPLE_RATE)
    pad_sec = 0.15
    raw_turns: list[dict[str, Any]] = []
    for s_sec, e_sec, spk_id in merged_turns:
        pad_start = max(0.0, s_sec - pad_sec)
        pad_end = min(audio_dur, e_sec + pad_sec)
        chunk = audio[int(pad_start * SAMPLE_RATE) : int(pad_end * SAMPLE_RATE)]
        text = re.sub(r"\s+", " ", _transcribe_chunk(chunk)).strip()
        if not text:
            continue
        raw_turns.append(
            {
                "start": round(s_sec, 2),
                "end": round(e_sec, 2),
                "speaker_id": spk_id,
                "role": "Patient",
                "text": text,
            }
        )

    if not raw_turns:
        full_text = re.sub(r"\s+", " ", _transcribe_chunk(audio)).strip()
        if full_text:
            raw_turns.append(
                {
                    "start": 0.0,
                    "end": round(len(audio) / float(SAMPLE_RATE), 2),
                    "speaker_id": "SPEAKER_00",
                    "role": "Patient",
                    "text": full_text,
                }
            )

    segments = _assign_clinical_roles(raw_turns)
    formatted_transcript = "\n".join(f"[{seg['role']}] {seg['text']}" for seg in segments)
    return {
        "transcript": formatted_transcript,
        "segments": segments,
        "model": "whisper-small-hospiq-lora",
        "partial": partial,
    }
