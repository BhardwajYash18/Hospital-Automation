# HOSPIQ AI — Dashboard Separation, Video Intelligence Fix & Intake Demographics Removal Report

## 1. Strict Separation of Intelligence Modules
- **`VoiceIntelligencePanel.tsx`**: Dedicated voice-only workspace (live microphone recording via `LiveVoiceRecorder`, audio upload, `<audio controls>` playback, speech-to-text transcription via `POST /api/v1/voice`, editable transcript verification). No image, video, or patient demographics UI.
- **`ImageIntelligencePanel.tsx`**: Dedicated image-only workspace (image upload, preview, clinical image analysis via `POST /api/v1/image`, structured findings, severity badge, suggested department, confidence). No voice, video, or patient demographics UI.
- **`VideoIntelligencePanel.tsx`**: Dedicated video-only workspace (MP4/AVI/MOV upload, pre-analysis video preview, `Analyze Video` button, live progress bar + frame count + cancel, CSRNet `best.pt` + YOLO `yolov8n.pt` analytics, embedded `<video controls>` annotated MP4 playback, MP4 download, crowd-count-over-time chart, CSV download). No voice or image UI.
- **`App.tsx`**: Routes `voice`, `image`, and `video` tabs directly to their dedicated single-modality panels instead of rendering the combined `MultimodalIntakeWorkspace`.

## 2. Patient Intake Demographics Removal
- Removed the `Patient Intake Demographics` section, `Clear All Inputs` button, `Patient Name`, `Age`, `Sex`, and `Arrival Mode` fields and unused state from `frontend/src/components/MultimodalIntakeWorkspace.tsx` (preserving `synthesizeTriage` and all patient/appointment database records in `Appointments & Patients`).

## 3. Video Intelligence Upload & Playback Fixes
- Added `resolveApiMediaUrl()` in `frontend/src/api/client.ts` so `<video src>`, `<img src>`, and download `<a href>` resolve cleanly against `API_BASE_URL` in both Vite dev proxy and production builds.
- Updated `backend/routers/video.py` `start_crowd_video_analysis` to use unique UUID-prefixed temporary filenames (`uuid4().hex[:8]`) so concurrent or space-containing uploads never collide.
- Preserved H.264 (`libx264`, `yuv420p`, `+faststart`) encoding via `imageio-ffmpeg` in `video_processor.py` for universal browser `<video>` playback.

## 4. Verification Results
- **Frontend Build (`npx tsc --noEmit && npm run build`):** Passed with `0` errors.
- **Backend Regression Suite (`tests/test_hospiq_complete.py`):** `6 / 6` tests passed in `1.055s`.
- **Video Router E2E (`POST /api/v1/video/crowd-analysis` -> polling -> `/download`, `/report`, `/chart`):** Verified on `demo_assets/mall_test_clip.mp4` (`60` frames, `COMPLETED`, annotated MP4 + CSV + PNG chart generated and served).
