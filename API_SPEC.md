# REST API Specification — HOSPIQ AI (`/api/v1`)

- **Base URL:** `http://localhost:8000/api/v1`
- **CORS Allowed Origins:** `http://localhost:5173`, `http://127.0.0.1:5173`
- **Auth Headers:** `Authorization: Bearer <token>` (from `POST /api/v1/auth/login`) or `X-HOSPIQ-Role: <RoleName>`

---

## 1. Auth, Health, Dashboard & Unified Events
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | FastAPI, SQLite (`hospiq.db`), and Gemini 2.5 Flash readiness check |
| `POST` | `/api/v1/auth/login` | Role-based login (`Administrator`, `Doctor`, `Nurse`, `Pharmacist`, `Facility Manager`, `Receptionist`) |
| `GET` | `/api/v1/auth/me` | Active RBAC user profile |
| `GET` | `/api/v1/dashboard/overview` | Executive KPIs, Voice/Image/Video processing cards, recent correlations & summaries |
| `GET` | `/api/v1/events` | Unified `hospital_events` filtered by `source_type`, `department_id`, `verification_status`, date range |
| `GET` | `/api/v1/audit-logs` | Immutable governance audit trail |

## 2. Module 1: Voice + Text (`/api/v1/voice/*`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/voice/upload` | Upload audio (`multipart/form-data`), save `media_files` + `recordings` + `hospital_events` |
| `POST` | `/api/v1/voice/ask` | Q&A over `recordings`/`transcripts`/`patient_orders` + optional `audio_file` or `recording_id` |
| `POST` | `/api/v1/voice/{id}/summarize` | Summarize uploaded `recording_id` into ISBAR, `transcripts`, `voice_actions`, and `hospital_events` |
| `POST` | `/api/v1/voice/cross-check` | Cross-check verbal audio vs. `patient_orders`, emit `correlations`, `alerts`, and `hospital_events` |
| `GET` | `/api/v1/voice/orders` | List `patient_orders` & recent recordings |

## 3. Module 2: Image + Text (`/api/v1/images/*`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/images/upload` | Upload image (`multipart/form-data`), save `media_files` + `documents` + `hospital_events` |
| `POST` | `/api/v1/images/ask` | Visual Ops Q&A on uploaded `image_file` or stored `document_id` |
| `POST` | `/api/v1/images/{id}/process` | Digitize uploaded `document_id` into `extracted_fields` and `hospital_events` |
| `POST` | `/api/v1/images/discrepancy` | Audit shelf/room photo vs. `requisitions`, create `inventory_snapshots`, `correlations`, and `alerts` |
| `GET` | `/api/v1/images/requisitions` | List `requisitions` |

## 4. Module 3: Video + Text (`/api/v1/videos/*`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/videos/upload` | Upload video (`multipart/form-data`), save `media_files` + `video_records` + `hospital_events` |
| `POST` | `/api/v1/videos/ask` | Flow & Safety footage Q&A via Gemini Files API |
| `POST` | `/api/v1/videos/{id}/process` | Process uploaded `video_id` into highlight reel & `video_events` |
| `GET` | `/api/v1/videos/{id}/timeline` | Return timestamped `video_events` for Recharts congestion chart |
| `POST` | `/api/v1/videos/correlate` | Correlate video crowd/counters vs. `opd_counter_logs`, emit `correlations` & `alerts` |
| `GET` | `/api/v1/videos/counter-logs` | List `opd_counter_logs` |

## 5. Correlations, Assistant, Tasks & Alerts
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/correlations/run` | Run Workflow A (`voice_vs_checklist`), B (`image_vs_requisition`), or C (`video_vs_counter_log`) |
| `GET` | `/api/v1/correlations` | List cross-source correlations |
| `PATCH` | `/api/v1/correlations/{id}/review` | Confirm or dismiss a correlation and verify linked `hospital_events` |
| `POST` | `/api/v1/assistant/ask` | Cross-modal assistant returning `answer`, `department`, `time_range`, `supporting_records`, `timestamps`, `verification_status`, `confidence`, `disclaimer` |
| `GET/POST` | `/api/v1/tasks` | List or create draft operational tasks |
| `PATCH` | `/api/v1/tasks/{id}/approve` | RBAC-enforced task approval (`approved` / `rejected`) + `audit_logs` |
| `PATCH` | `/api/v1/tasks/{id}/complete` | Mark task `completed` + `audit_logs` |
| `GET` | `/api/v1/alerts` | List operational alerts (`Red` / `Amber` / `Green`) |
| `PATCH` | `/api/v1/alerts/{id}/resolve` | Mark alert reviewed/verified + `audit_logs` |
| `POST` | `/api/v1/alerts/seed-sample` | Reset & seed synthetic HOSPIQ AI dataset |
