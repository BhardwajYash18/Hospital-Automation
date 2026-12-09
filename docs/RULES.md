# Engineering & AI-Agent Guardrails (`docs/RULES.md`)

All team members and AI coding assistants working on **HOSPIQ AI** MUST follow these rules without exception.

---

## 0. Scope Exclusion Guardrail
- **NO Sensor / IoT / Docker / MinIO / Local YOLO or Whisper:** Keep strictly the 3 modalities (**Voice + Text**, **Image + Text**, **Video + Text**) on local **SQLite** + **Gemini 2.5 Flash** (`google-genai`).

## 1. Google Gemini SDK Rules (Mandatory)
- **Use ONLY the official `google-genai` SDK:**
  ```python
  from google import genai
  from google.genai import types
  ```
- **FORBIDDEN:** Do NOT import, install, or reference the deprecated `google-generativeai` package (`import google.generativeai as genai`). Any PR or file containing `google-generativeai` must be rejected immediately.
- **Model Pinning:** Use `gemini-2.5-flash` (configured via `GEMINI_MODEL` env var, defaulting to `gemini-2.5-flash`).
- **Strict Structured JSON Outputs:** Every single `client.models.generate_content(...)` call MUST specify:
  ```python
  config=types.GenerateContentConfig(
      system_instruction=SYSTEM_PROMPT,
      response_mime_type="application/json",
      response_schema=TargetPydanticModel,
      temperature=0.1,
  )
  ```
- **Never parse raw markdown code fences** (` ```json ... ``` `) as a primary path; rely on `response_schema` + `TargetPydanticModel.model_validate_json(response.text)`.

---

## 2. Backend Stack & FastAPI / Pydantic v2 Rules
- **Framework:** FastAPI with Python `3.11+` and **Pydantic v2** only.
  - Use `model_dump()`, `model_dump_json()`, and `model_validate_json()`.
  - Do NOT use deprecated Pydantic v1 methods (`.dict()`, `.json()`, `.parse_obj()`).
- **CORS Policy:** Configure `CORSMiddleware` explicitly for the Vite frontend:
  - `allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"]` (or parsed from `CORS_ORIGINS` env var).
  - Never use `allow_origins=["*"]` in production or alongside `allow_credentials=True`.
- **Database:** SQLite initialized via `schema.sql`. Use parameterized SQL queries (`?` placeholders) exclusively — **never** use f-strings or string concatenation in SQL queries.
- **Upload Validation & Cleanup:**
  - Enforce MIME-type and file-size caps before sending media to Gemini:
    - Audio: `<= 15 MB` (`audio/wav`, `audio/mpeg`, `audio/mp4`, `audio/ogg`, `audio/webm`)
    - Image: `<= 10 MB` (`image/jpeg`, `image/png`, `image/webp`)
    - Video: `<= 30 MB` (`video/mp4`, `video/webm`, `video/quicktime`)
  - Store temporary uploads only under `backend/uploads/` (gitignored). Clean up Gemini Files API remote files after video inference when possible.

---

## 3. Secrets & Environment Hygiene
- **NEVER hardcode API keys, tokens, or local absolute paths** anywhere in Python, React, tests, or markdown.
- Read `GEMINI_API_KEY` and `DATABASE_URL` via `os.getenv` / `pydantic-settings` from `.env` (which is gitignored).
- Never expose `GEMINI_API_KEY` to the React frontend. All Gemini calls happen strictly inside `/backend`.

---

## 4. Auth, Roles & Privacy Guardrails
- **Role-Based Access Control (6 Roles):** Authenticate via `POST /api/v1/auth/login` (role-based token) or `X-HOSPIQ-Role` header for the 6 roles (`Administrator`, `Doctor`, `Nurse`, `Pharmacist`, `Facility Manager`, `Receptionist`). Enforce RBAC dependencies on task approvals and log every approval/verification in `audit_logs`.
- **Synthetic Data Only:** All patient IDs (`PT-SYN-*`), bed aliases (`Bed-4`), voice recordings, images, and videos MUST be synthetic. Display the persistent academic/synthetic-data and human-in-the-loop disclaimer banner in the UI footer/header.

---

## 5. Frontend Rules (React + Vite + Tailwind + Lucide)
- **Icons:** Use `lucide-react` exclusively for iconography; avoid mixing multiple icon libraries.
- **Color-Coded Severity Consistency:**
  - `Red` → High risk / critical discrepancy / safety hazard (`bg-red-50 border-red-300 text-red-800` + Red badge)
  - `Amber` → Moderate discrepancy / partial illegibility / capacity warning (`bg-amber-50 border-amber-300 text-amber-800` + Amber badge)
  - `Green` → Verified match / zero discrepancies / normal flow (`bg-emerald-50 border-emerald-300 text-emerald-800` + Green badge)
- **UX States:** Every AI action button MUST implement `idle`, `uploading/analyzing` (spinner + disabled submit), `success` (structured result + confidence pill), and `error` (clear inline banner) states.

---

## 6. Contract Alignment Rule
- Any change to an endpoint path, request field, or JSON key MUST be updated simultaneously in `API_SPEC.md`, `docs/PROMPTS.md`, and the matching Pydantic model before merging.
