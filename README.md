# HOSPIQ AI — Multimodal Hospital Operations, Triage & Care Coordination

**HOSPIQ AI** is an AI-assisted hospital operations copilot built around **3 core modalities** (**Voice + Text**, **Image + Text**, and **Video + Text** — explicitly excluding Sensor/IoT hardware). It combines **Google Gemini 2.5 Flash** (`google-genai` SDK with strict Pydantic v2 JSON schemas) with a local **SQLite** database (`hospiq.db`) to unify operational events (`hospital_events`), run cross-source correlations (`correlations`), manage human-approved tasks (`tasks`), and answer cross-modal operational queries with strict record citations.

> [!CAUTION]
> **Academic & Synthetic-Data Disclaimer:**
> This software is an academic prototype built exclusively for **synthetic, non-identifiable demonstration data**. It is **not** a certified medical device and must **never** be used with real Protected Health Information (PHI) or live clinical decision-making. All generated correlations, tasks, and alerts require human verification and are recorded in `audit_logs`.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React (Vite), Tailwind CSS, Lucide React, Recharts |
| **Backend** | Python 3.11+, FastAPI (`/api/v1/*`), Uvicorn, Pydantic v2, `python-multipart` |
| **Database** | SQLite (`schema.sql` — 26 operational, RBAC, correlation, and audit tables) |
| **AI / Multimodal** | Google Gemini 2.5 Flash via official `google-genai` SDK (`from google import genai`) |

---

## Repository Structure

```text
HospitalAutomation/
├── .env.example                 # Environment template (GEMINI_API_KEY, DATABASE_URL=sqlite:///./hospiq.db)
├── .gitignore                   # Ignores .env, venv/, *.db, node_modules/, dist/, backend/uploads/*
├── PRD.md                       # Product Requirements Document
├── README.md                    # Project overview & local setup guide
├── API_SPEC.md                  # REST API contract under /api/v1/*
├── schema.sql                   # SQLite DDL (26 tables; Voice, Image, Video — NO Sensors)
├── docs/
│   ├── RULES.md                 # Engineering & AI-agent guardrails
│   ├── PROMPTS.md               # Gemini 2.5 Flash prompts & Pydantic schemas
│   ├── APP_FLOW.md              # UI flows & RBAC journeys
│   └── EVAL_CASES.md            # Synthetic test & demo cases
└── backend/
    ├── auth.py                  # Role-based token/header RBAC (6 roles) & audit_logs writer
    ├── database.py              # SQLite connection & schema initialization
    ├── main.py                  # FastAPI /api/v1 entry point + CORS + /api/v1/health
    ├── requirements.txt         # FastAPI, Pydantic v2, google-genai, dotenv, multipart
    ├── schemas.py               # Pydantic v2 request/response & response_schema models
    ├── seed.py                  # Synthetic HOSPIQ AI seeder
    ├── routers/
    │   ├── alerts.py            # /api/v1/alerts, lookups (orders, requisitions, opd-counter-logs)
    │   ├── assistant.py         # /api/v1/assistant/ask (7-field cited JSON)
    │   ├── correlations.py      # /api/v1/correlations/run & review (Workflows A, B, C)
    │   ├── dashboard.py         # /api/v1/dashboard/overview, /events, /audit-logs
    │   ├── image.py             # /api/v1/images/*
    │   ├── tasks.py             # /api/v1/tasks/* (draft -> approve -> complete)
    │   ├── video.py             # /api/v1/videos/* (including /{id}/timeline)
    │   └── voice.py             # /api/v1/voice/*
    └── services/
        ├── gemini_service.py    # google-genai SDK wrapper + Gemini Files API auto-cleanup
        ├── media_utils.py       # Upload persistence, validation, hospital_events & alerts helpers
        └── prompts.py           # Canonical Gemini system prompts
```

---

## Local Setup Instructions

### 1. Environment Configuration
```powershell
Copy-Item .env.example .env
```
Set your `GEMINI_API_KEY` inside `.env`.

### 2. Backend Setup (`/backend`)
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Seed SQLite (hospiq.db)
python seed.py

# Start FastAPI server
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Verify API health & Swagger docs:
- Health: `http://localhost:8000/api/v1/health`
- Swagger UI: `http://localhost:8000/docs`

### 3. Frontend Setup & Single-Command Dev Startup (`/frontend`)
Running `npm run dev` inside `/frontend` automatically starts the FastAPI backend on `127.0.0.1:8000` (using `backend/venv`), activates `voice_server.py` on `127.0.0.1:8001` (using `voice_venv` when present), and launches Vite on `http://localhost:5173` with `/api` proxying:
```powershell
cd frontend
npm install
npm run dev
```
*(Use `npm run dev:frontend` if you want to start Vite without launching the backend.)*
