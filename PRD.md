# Product Requirements Document (PRD)
# HOSPIQ AI — Multimodal Hospital Operations, Triage & Care Coordination Intelligence System

| Document Metadata | Details |
| :--- | :--- |
| **Project Name** | **HOSPIQ AI** (*Multimodal Hospital Operations, Triage & Care Coordination*) |
| **Version** | 2.0 (Aligned Specification — Voice, Image, Video Only; Zero Sensors) |
| **Core Model** | Google Gemini 2.5 Flash (`google-genai` SDK) |
| **Target Stack** | React (Vite) + Tailwind CSS + Lucide + Recharts \| FastAPI (`/api/v1`) + Pydantic v2 + SQLite |

---

## 1. Problem Statement & Scope

Hospitals face operational blind spots across **verbal communications** (ward rounds, triage calls), **physical documents and supply stores** (paper forms, shelf stock), and **corridor/waiting-area video** (queue congestion vs. counter logs).

**HOSPIQ AI** unifies these **3 core modalities** (explicitly excluding Sensor/IoT hardware, MQTT, Docker, MinIO, or local YOLO/Whisper dependencies) into a unified SQLite operational store (`hospital_events`), cross-source correlation engine (`correlations`), human-approved task queue (`tasks`), and cited AI assistant (`/api/v1/assistant/ask`).

---

## 2. Role-Based Access Control (6 Roles)

Users authenticate via `POST /api/v1/auth/login` (or `X-HOSPIQ-Role` / Bearer token) as one of 6 roles, with every upload, approval, and verification logged in `audit_logs`:
- `Administrator` — Full system, RBAC, correlation review, and audit log oversight
- `Doctor` — Ward rounds, order cross-checks, clinical task approval, and assistant queries
- `Nurse` — Shift handoffs, `Bed-4`/ward order checks, and alert verification
- `Pharmacist` — Medication label Q&A, supply requisitions, and shelf discrepancy audits
- `Facility Manager` — Video congestion timelines, OPD counter correlations, and corridor safety
- `Receptionist` — Paper intake form digitization, triage call Q&A, and draft task creation

---

## 3. Core 3×3 Multimodal Feature Matrix

| Modality | 1. Q&A | 2. Summarization / Processing | 3. Cross-Check / Correlation |
| :--- | :--- | :--- | :--- |
| **Voice + Text** | `POST /api/v1/voice/ask` | `POST /api/v1/voice/{id}/summarize` | `POST /api/v1/voice/cross-check` (**Workflow A:** Voice vs. Checklist) |
| **Image + Text** | `POST /api/v1/images/ask` | `POST /api/v1/images/{id}/process` | `POST /api/v1/images/discrepancy` (**Workflow B:** Image vs. Requisition) |
| **Video + Text** | `POST /api/v1/videos/ask` | `POST /api/v1/videos/{id}/process` + `/timeline` | `POST /api/v1/videos/correlate` (**Workflow C:** Video vs. OPD Logs) |

Plus cross-cutting capabilities:
- **Unified Events & Overview:** `GET /api/v1/dashboard/overview`, `GET /api/v1/events`
- **Cross-Source Correlation Engine:** `POST /api/v1/correlations/run`, `GET /api/v1/correlations`, `PATCH /api/v1/correlations/{id}/review`
- **Unified Hospital AI Assistant:** `POST /api/v1/assistant/ask` (role/department/date filtered, strict citations & disclaimer)
- **Task & Alert Governance:** `GET/POST /api/v1/tasks`, `PATCH /api/v1/tasks/{id}/approve`, `PATCH /api/v1/tasks/{id}/complete`, `GET /api/v1/alerts`, `PATCH /api/v1/alerts/{id}/resolve`

---

## 4. Non-Functional & Governance Requirements

- **Strict JSON Reliability:** Every Gemini 2.5 Flash call uses `google-genai` with `response_mime_type="application/json"` and Pydantic v2 `response_schema`.
- **Synthetic Data Only:** No real PHI or live hospital CCTV feeds. Synthetic identifiers (`PT-SYN-*`, `Bed-4`, `REQ-2026-309`) only.
- **Human-in-the-Loop (HITL):** AI correlations and alerts default to `verification_status = "pending_review"` and `requires_review = 1` until verified by an authorized human role.
