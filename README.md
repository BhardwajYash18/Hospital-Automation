# HOSPIQ AI: Multimodal Clinical Triage Command Center

HOSPIQ AI is an academic multimodal clinical triage prototype. It combines speech-to-text intake, clinical image analysis, video distress monitoring, and a human-in-the-loop (HITL) verification queue backed by Supabase PostgreSQL with automatic local SQLite fallback.

> [!CAUTION]
> **Academic and synthetic-data disclaimer:**
> This project uses synthetic data only and is not a certified medical device. All AI triage outputs remain in `PENDING_VERIFICATION` until a clinician clicks **Approve & Admit** or **Dismiss**. Every sign-off writes an entry to `audit_logs`.

## Implemented modules

1. **Voice-to-Text Intake (`POST /api/v1/voice`):** Captures live mic audio or `.wav`/`.mp3`/`.webm` uploads via the local Whisper-Small LoRA server (`voice_server.py` on port `8001`), Gemini fallback, or offline mock. Transcripts load into an editable verification box before reaching triage synthesis.
2. **Image Clinical and Injury Triage (`POST /api/v1/image`):** Sends injury photos or intake slips to Gemini Structured Outputs (`gemini-2.5-flash`) with deterministic offline fallback, returning `finding_summary`, `detected_conditions`, `visual_severity` (`CRITICAL`, `MODERATE`, `MINOR`), and `suggested_department`.
3. **Video Distress Detection (`POST /api/v1/video`):** Supports clip upload and 5-second live webcam capture (`MultimodalIntakeWorkspace.tsx`), analyzing `.mp4`/`.webm` clips with Gemini Multimodal Vision and offline fallback to flag `FALL_COLLAPSE`, `IMMOBILITY`, and `DISTRESS` timestamps.
4. **Clinical Synthesis, HITL Gate, and Live Queue (`/api/v1/triage`, `/api/v1/triage/{id}/verify`, `/api/v1/triage/queue`, `/api/v1/departments`, `/api/v1/simulate/surge`, `/api/v1/triage/reset`):** Combines verified Voice, Image, and Video outputs into a `1-100` risk score and priority level (`RED`, `YELLOW`, `GREEN`), checks 85% department surge capacity, and enforces clinician sign-off before admitting into the priority-sorted queue.

## Clinical triage protocols

Triage synthesis applies these rule IDs directly in `backend/services/prompts.py` and maps applied rules into `cited_protocols` for the HITL review drawer:

| Protocol ID | Clinical Trigger / Condition | Assigned Priority | Target Department |
| :--- | :--- | :--- | :--- |
| `PROTO-01` | Acute chest pain, cardiac distress, or airway compromise / severe respiratory distress | `RED` | Emergency |
| `PROTO-02` | Severe physical trauma, active heavy bleeding, or witnessed fall / collapse / unresponsiveness | `RED` | Trauma |
| `PROTO-03` | Suspected bone fractures, joint dislocations, or deep lacerations requiring surgical repair | `YELLOW` | Orthopedics |
| `PROTO-04` | Moderate acute symptoms without immediate life threat (persistent high fever, localized infection, moderate pain) | `YELLOW` | General Medicine |
| `PROTO-05` | Mild symptoms, minor superficial scrapes/bruises, or routine outpatient checkups | `GREEN` | General Medicine |
| `PROTO-06` | Surge / Capacity Escalation Rule: flags a surge warning and prioritizes critical routing when a target department reaches or exceeds 85% occupancy | `Escalation Flag` | Active Target Dept |

## Tech stack

- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, Lucide React (`frontend/`)
- **Backend:** Python, FastAPI (`/api/v1/*`), Pydantic v2, `google-genai` (`backend/`)
- **Voice Server:** FastAPI + PyTorch + PEFT + Whisper-Small LoRA (`voice_server.py` on port `8001`)
- **Database:** Supabase PostgreSQL (`supabase_schema.sql` via `supabase`) with automatic SQLite fallback (`schema.sql`) when `SUPABASE_URL` is blank

## Project structure

```text
HospitalAutomation/
├── .env.example
├── README.md
├── schema.sql
├── supabase_schema.sql
├── verify_pipeline.py
├── voice_server.py
├── .agent/rules/always-use-skills.md
├── demo_assets/
│   ├── sample_distress.mp4
│   ├── sample_injury.jpg
│   └── sample_intake.wav
├── backend/
│   ├── config.py
│   ├── database.py
│   ├── main.py
│   ├── requirements.txt
│   ├── schemas.py
│   ├── routers/
│   │   ├── image.py
│   │   ├── triage.py
│   │   ├── video.py
│   │   └── voice.py
│   └── services/
│       ├── gemini_service.py
│       ├── inference_router.py
│       ├── media_utils.py
│       └── prompts.py
└── frontend/
    ├── package.json
    ├── scripts/dev-with-backend.mjs
    └── src/
        ├── App.tsx
        ├── api/
        ├── components/
        │   ├── HitlVerificationDrawer.tsx
        │   ├── LiveVoiceRecorder.tsx
        │   ├── MediaDropzone.tsx
        │   ├── MultimodalIntakeWorkspace.tsx
        │   ├── QueueAndSurgeMonitor.tsx
        │   ├── SeverityBadge.tsx
        │   └── StatusFeedback.tsx
        ├── types/hospiq.ts
        └── utils/demoSampleGenerators.ts
```

## Setup and verification

### 1. Environment configuration

```powershell
Copy-Item .env.example backend\.env
```

Set `GEMINI_API_KEY` (leave empty for offline deterministic fallbacks) and `VOICE_SERVER_URL=http://127.0.0.1:8001`. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to use Supabase (`supabase_schema.sql`), or leave them blank to use local SQLite (`schema.sql`).

### 2. Install backend and frontend dependencies

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt

cd ..\frontend
npm install
```

### 3. Run the full stack

```powershell
cd frontend
npm run dev
```

`npm run dev` executes `frontend/scripts/dev-with-backend.mjs`, launching FastAPI on `http://127.0.0.1:8000`, `voice_server.py` on `http://127.0.0.1:8001` (if `voice_venv/` exists), and Vite on `http://localhost:5173`.

### 4. Run end-to-end tests and frontend build

```powershell
backend\venv\Scripts\python.exe verify_pipeline.py
cd frontend
npx tsc --noEmit
npm run build
```

## Live demo flow

1. Open `http://localhost:5173` and select a clinician in the sidebar.
2. Dictate speech or upload `demo_assets/sample_intake.wav` (optionally attach `demo_assets/sample_injury.jpg` or `demo_assets/sample_distress.mp4`), edit the transcript, and click **Verify & Analyze**.
3. Review risk score, protocol citations, and department routing in the HITL drawer, then click **Approve & Admit**.
4. Open **Live Queue & Surge** and click **Simulate Patient Surge** in the top bar to test priority sorting (`RED`, `YELLOW`, `GREEN`) and the 85% capacity surge banner. Click **Reset Demo** to restore baseline loads.
