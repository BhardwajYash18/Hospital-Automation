"""Optional Local Whisper-Small LoRA Voice Transcription Server (Port 8001).

Configurable via WHISPER_ADAPTER_PATH and WHISPER_BASE_MODEL environment variables.
Supports CUDA GPU acceleration with automatic CPU fallback and graceful startup
when the adapter directory is not present.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile

app = FastAPI(title="HOSPIQ Local Whisper-Small LoRA Server")

BASE_MODEL = os.getenv("WHISPER_BASE_MODEL", "openai/whisper-small")
ADAPTER_DIR = os.getenv("WHISPER_ADAPTER_PATH", "").strip()

_processor = None
_model = None
_device = "cpu"
_load_error: str | None = None


def _try_load_model() -> None:
    global _processor, _model, _device, _load_error
    if not ADAPTER_DIR or not Path(ADAPTER_DIR).exists():
        _load_error = "WHISPER_ADAPTER_PATH is unset or directory not found; running in standby mode."
        return
    try:
        import torch
        from peft import PeftModel
        from transformers import WhisperForConditionalGeneration, WhisperProcessor

        _device = "cuda" if torch.cuda.is_available() else "cpu"
        dtype = torch.float16 if _device == "cuda" else torch.float32
        _processor = WhisperProcessor.from_pretrained(ADAPTER_DIR)
        base = WhisperForConditionalGeneration.from_pretrained(BASE_MODEL, torch_dtype=dtype).to(_device)
        _model = PeftModel.from_pretrained(base, ADAPTER_DIR).eval()
    except Exception as exc:
        _load_error = f"Failed to load Whisper LoRA adapter: {exc}"


_try_load_model()


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok" if _model is not None else "standby",
        "model": "whisper-small-hospiq-lora" if _model is not None else "unavailable",
        "device": _device,
        "adapter_configured": bool(ADAPTER_DIR),
        "note": _load_error,
    }


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...)) -> dict:
    if _model is None or _processor is None:
        raise HTTPException(
            status_code=503,
            detail=_load_error or "Whisper LoRA model not loaded; backend will fall back to Gemini or offline STT.",
        )
    import librosa
    import torch

    suffix = os.path.splitext(file.filename or "clip.wav")[1] or ".wav"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        tmp.write(await file.read())
        tmp.close()
        audio, _ = librosa.load(tmp.name, sr=16000)
    finally:
        if os.path.exists(tmp.name):
            os.remove(tmp.name)

    dtype = torch.float16 if _device == "cuda" else torch.float32
    inputs = _processor(audio, sampling_rate=16000, return_tensors="pt").input_features.to(_device, dtype=dtype)
    with torch.no_grad():
        pred_ids = _model.generate(inputs)
    transcript = _processor.batch_decode(pred_ids, skip_special_tokens=True)[0].strip()
    return {"transcript": transcript, "model": "whisper-small-hospiq-lora", "device": _device}
