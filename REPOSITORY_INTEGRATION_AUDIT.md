# HOSPIQ AI — Repository Integration & Duplicate Audit

## 1. Repository Comparison Summary
- **Remote Repository**: `https://github.com/BhardwajYash18/Hospital-Automation.git` (`main` at `775cfab57a3c6ef28f144cd6063803a389067936`, 51 tracked files).
- **Local Project Root**: `C:\Users\prith\Downloads\Hospital-Automation-main\Hospital-Automation-main` (255 non-ignored files scanned; downloaded ZIP without `.git`).
- **Overlap Metrics (SHA-256 verified)**:
  - Exact identical files: **3**
  - Modified / upgraded locally (same relative path): **48**
  - Remote-only files (present in remote, missing locally): **0**
  - Local-only files (new modules, ML pipelines, assistant, tests, reports): **204**

| Category | Remote Repository (`main`) | Local Project | Recommended Action |
|---|---|---|---|
| **Frontend** | Basic React + Vite multimodal triage UI (16 files under `frontend/src`) | Upgraded blue-themed 5-role RBAC UI (`AdminDashboard`, `AppointmentsPanel`, `PharmacyInventory`, `SensorDashboard`, separated `Voice/Image/VideoIntelligencePanel`, `AiAssistantDrawer`, `AssistantMarkdown`, `MotionPrimitives`) | **Replace / Merge cleanly** on `hospiq-integration` (keep single authoritative component per feature; exclude `node_modules` and `dist`) |
| **Backend** | FastAPI with 4 base routers (`voice`, `image`, `video`, `triage`) + `gemini_service.py` | Full 12-router FastAPI backend (`auth`, `admin_ops`, `patients`, `appointments`, `payments`, `inventory`, `sensors`, `voice`, `image`, `video`, `triage`, `assistant`) + `ai_assistant/` package | **Merge / Upgrade** while preserving existing router URLs and excluding `venv`, `.env`, and runtime `uploads/` |
| **ML Models** | No trained local ML/CV checkpoints tracked | Clinical Triage (`LightGBM`, `XGBoost`, `RandomForest`, `MLP`), Sensor Anomaly (`sensor_anomaly_best.pkl`), Video (`CSRNet best.pt` 186.26 MB, `YOLOv8s` 21.54 MB) | **Retain single best checkpoints**; exclude `last.pt` (186.26 MB) and superseded `yolov8n.pt`; use Git LFS for `best.pt` (>100 MB) or document external download if LFS unavailable |
| **Datasets** | Not stored in Git | Mall dataset kept externally at `C:\Users\prith\Downloads\archive (1)`; small `demo_assets/` (`mall_test_clip.mp4`, `sample_distress.mp4`, `sample_injury.jpg`, `sample_voice.wav`) | **Keep external dataset reference** (do not duplicate `archive (1)` into Git); retain `demo_assets/` |
| **Database** | `schema.sql`, `supabase_schema.sql` (base triage schema) | Synchronized `schema.sql` & `supabase_schema.sql` with RBAC, appointments, payments, inventory, sensors, audit logs + local `backend/hospiq.db` | **Commit schemas only**; exclude `backend/hospiq.db` (`*.db` in `.gitignore`) |
| **Documentation & Tests** | `README.md` | `verify_pipeline.py`, `backend/tests/*` (4 suites), ML/Video/Assistant/UI audit reports | **Retain source tests & curated reports**; exclude repeated timestamped `video_predictions/` and `image_predictions/` media outputs |

## 2. Duplicate & Redundant Files Identified
1. **Exact Remote-Local Matches (3 files)**: No conflict.
2. **Internal Local Duplicates (19 SHA-256 groups)**:
   - `backend/uploads/*` duplicates `demo_assets/sample_injury.jpg` and uploaded test videos (already git-ignored by `backend/uploads/*`).
   - `backend/video_intelligence/reports/training_curve.png` and `backend/video_intelligence/reports/training_loss_curve.png` share identical SHA-256 hash.
   - `backend/video_intelligence/reports/image_predictions/{original,counted,density_maps}/*` and `backend/video_intelligence/reports/video_predictions/*` contain repeated timestamped prediction runs (including 4 duplicate `16755243_2560_1440_30fps.mp4` runs at ~8.74 MB each).

## 3. Files Excluded From Git Upload (`.gitignore`)
- Secrets & local DB: `.env`, `backend/.env`, `frontend/.env`, `*.db`, `*.sqlite*` (`backend/hospiq.db`)
- Environments & build artifacts: `venv/`, `.venv/`, `node_modules/`, `dist/`, `.vite/`, `__pycache__/`
- Runtime media & redundant checkpoints:
  - `backend/uploads/*`
  - `backend/video_intelligence/reports/video_predictions/`
  - `backend/video_intelligence/reports/image_predictions/original/`
  - `backend/video_intelligence/reports/image_predictions/counted/`
  - `backend/video_intelligence/reports/image_predictions/density_maps/`
  - `backend/video_intelligence/models/crowd_counter/last.pt`
  - `backend/video_intelligence/models/yolo/yolov8n.pt`
