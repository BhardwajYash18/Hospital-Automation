# HOSPIQ AI — Multimodal Clinical Triage Command Center

**HOSPIQ AI** is an academic clinical triage prototype combining **Voice Intake** (`voice_server.py` Whisper-Small LoRA + editable HITL gate), **Image Injury Triage** (Gemini Structured Outputs), **Video Distress Detection** (Gemini Multimodal Video), and **Clinical Synthesis & Priority Queueing** (`PROTO-01`–`PROTO-06` system-prompt rules + Supabase/SQLite persistence).

> [!CAUTION]
> **Academic & Synthetic-Data Disclaimer:**
> Uses synthetic data only. All AI assessments hold at `PENDING_VERIFICATION` until a clinician approves or dismisses them.

## Stack

- **Frontend:** React 18 (Vite + TypeScript), Tailwind CSS, Lucide icons (`frontend/`)
- **Backend:** Python, FastAPI (`/api/v1/*`), Pydantic v2 (`backend/`)
- **Voice STT:** Local Whisper-Small LoRA microservice (`voice_server.py` on `:8001`) with Gemini/offline fallbacks
- **Database:** Supabase PostgreSQL (`supabase_schema.sql`) with automatic local SQLite fallback (`schema.sql`)

## Quick Start

```powershell
# 1. Configure backend/.env from .env.example
Copy-Item .env.example backend\.env

# 2. Launch FastAPI (:8000), Whisper LoRA (:8001), and Vite (:5173)
cd frontend
npm run dev
```

## Verification

```powershell
backend\venv\Scripts\python.exe verify_pipeline.py
```
