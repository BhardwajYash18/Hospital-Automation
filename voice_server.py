import os
import tempfile
import torch
import librosa
from fastapi import FastAPI, UploadFile, File
from transformers import WhisperProcessor, WhisperForConditionalGeneration
from peft import PeftModel

app = FastAPI(title="HOSPIQ Local Whisper-Small LoRA Server")

BASE_MODEL = "openai/whisper-small"
ADAPTER_DIR = "D:/Codes/College/HospitalAutomation/models/whisper-small-hospiq-lora"

processor = WhisperProcessor.from_pretrained(ADAPTER_DIR)
base = WhisperForConditionalGeneration.from_pretrained(
    BASE_MODEL, torch_dtype=torch.float16
).to("cuda")
model = PeftModel.from_pretrained(base, ADAPTER_DIR).eval()

@app.get("/health")
def health():
    return {"status": "ok", "model": "whisper-small-hospiq-lora"}

@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...)):
    suffix = os.path.splitext(file.filename or "clip.wav")[1] or ".wav"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        tmp.write(await file.read())
        tmp.close()
        audio, _ = librosa.load(tmp.name, sr=16000)
    finally:
        if os.path.exists(tmp.name):
            os.remove(tmp.name)

    inputs = processor(
        audio, sampling_rate=16000, return_tensors="pt"
    ).input_features.to("cuda", dtype=torch.float16)

    with torch.no_grad():
        pred_ids = model.generate(inputs)

    transcript = processor.batch_decode(
        pred_ids, skip_special_tokens=True
    )[0].strip()
    return {"transcript": transcript, "model": "whisper-small-hospiq-lora"}