# HOSPIQ AI Assistant — Implementation Report

## 1. Gemini Configuration & Live Verification
- **Provider**: Google Gemini (`google-genai`)
- **Model**: `gemini-3.1-flash-lite` (verified live via `client.models.get` and `generate_content`)
- **Environment Variables** (`backend/.env`, template in `.env.example`):
  - `GEMINI_API_KEY` (backend-only, never exposed to frontend/logs/Git)
  - `GEMINI_MODEL=gemini-3.1-flash-lite`
  - `AI_ASSISTANT_ENABLED=true`
  - `HOSPITAL_TIMEZONE=Asia/Kolkata`

## 2. Database Tools Implemented (`backend/ai_assistant/tools.py`)
All tools are read-only, parameterized, role-checked, and logged to `audit_logs`:
- `tool_get_admin_operational_summary` (patients, today's IST appointments, active staff, pending/critical triage, unacknowledged sensor alerts, low-stock inventory)
- `tool_get_appointments` (supports `today`, `yesterday`, `this_week`, `all`, `YYYY-MM-DD`, status & department breakdowns, strict `PATIENT` self-isolation and `DOCTOR` scope)
- `tool_get_triage_queue` & `tool_get_triage_summary` (triage priority & status breakdown + department capacity)
- `tool_get_voice_job_statistics` & `tool_get_image_job_statistics` (triage-linked voice/image counts; clearly reports stateless standalone runs as unavailable)
- `tool_get_sensor_alerts` & `tool_get_sensor_status` (simulated telemetry alerts & latest `sensor_readings`)
- `tool_get_video_crowd_summary` (`VIDEO_JOBS` active/completed/failed counts + `prediction_results.csv`)
- `tool_get_inventory_summary` (active products, low-stock, out-of-stock, expiry counts)
- `tool_get_patient_self_summary` (patient's own profile & `payments`/`payment_receipts`)
- `tool_get_system_health`, `tool_get_model_registry`, `tool_get_capability_registry`

## 3. Role Permissions (`backend/ai_assistant/permissions.py`)
Enforced on the backend for `SUPER_ADMIN`, `ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST`, and `PATIENT` from the verified JWT session (`get_current_user`).

## 4. Files Changed
- Backend: `config.py`, `main.py`, `routers/assistant.py`, `ai_assistant/{permissions,system_prompt,context_manager,telemetry,tools,provider,assistant_service}.py`
- Frontend: `frontend/src/components/AiAssistantDrawer.tsx`
- Config & Tests: `.env.example`, `backend/tests/test_ai_assistant.py`, `backend/tests/test_assistant_permissions.py`, `backend/tests/test_assistant_accuracy.py`
