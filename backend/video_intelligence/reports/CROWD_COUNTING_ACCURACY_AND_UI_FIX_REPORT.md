# HOSPIQ AI — Crowd Counting Accuracy, Person Detection & Dashboard UX Report

## 1. Root Causes of Previous Prediction Gap
1. **Detector Capacity & Threshold:** `yolov8n.pt` at `conf=0.30` and `imgsz=640` missed partially occluded, seated, or distant individuals in crowded corridors (averaging `14.05` on Mall frames `1721–1740`, and `15.08` on `mall_test_clip.mp4`).
2. **CSRNet Input Scale:** CSRNet (`best.pt`) was trained exclusively on `640×480` Mall frames (`sigma=8.0`). Feeding non-`640×480` videos directly into CSRNet without resizing to `640×480` shifts the head-size receptive field and causes density-sum drift.
3. **Model Role Clarity:** CSRNet estimates total head-point density (including partially occluded heads), whereas YOLO counts clearly visible person bounding boxes. Without a disagreement warning, users saw two different numbers without context.

## 2. Detector Benchmark (RTX 4050 Laptop GPU, 20 Mall Frames `1721–1740`)
*Note: Mall dataset provides head-point coordinates, not bounding boxes; therefore precision/recall/F1 for bounding boxes are not fabricated.*

| Model | Conf | Imgsz | Mall Avg Detections | Latency (ms/frame) | Peak VRAM |
|---|---:|---:|---:|---:|---:|
| YOLOv8n | 0.30 | 640 | 14.05 | 75.79 ms | 27.8 MB |
| YOLOv8n | 0.25 | 640 | 15.35 | 66.06 ms | 27.8 MB |
| YOLOv8n | 0.25 | 960 | 17.25 | 72.18 ms | 49.4 MB |
| YOLOv8s | 0.30 | 640 | 14.55 | 53.15 ms | 82.0 MB |
| YOLOv8s | 0.25 | 640 | 16.30 | 61.35 ms | 82.0 MB |
| **YOLOv8s (Selected)** | **0.25** | **960** | **18.10** | **61.82 ms** | **117.0 MB** |

- **Selected Detector:** `backend/video_intelligence/models/yolo/yolov8s.pt` (`conf=0.25`, `imgsz=960`, COCO class `0` person only, NMS `iou=0.45`). It increased visible person detections by **+28.8%** over the `YOLOv8n` baseline while running faster per frame (`61.82 ms` vs `75.79 ms`).

## 3. Before / After Video Verification
- **`demo_assets/mall_test_clip.mp4` (`60` frames, `640×480` @ `10 FPS`)**:
  - **Before (`YOLOv8n`):** CSRNet Avg `32.0` | YOLO Avg `15.08` (`9.01s`)
  - **After (`YOLOv8s`):** CSRNet Avg `32.0` (`Max 38.33`, `Min 26.27`, Peak `00:00:03`) | YOLO Avg **`20.05`** (`8.71s`) | `disagreement_warning = true`
  - **Output MP4:** `backend/video_intelligence/reports/video_predictions/vid_20261211T143745Z_373c34/annotated/vid_20261211T143745Z_373c34_annotated.mp4`
- **`demo_assets/sample_distress.mp4` (synthetic geometric clip)**:
  - CSRNet Avg `0.0` | YOLOv8s Avg `0.0` (`6.44s`, zero false positives on synthetic shapes).
  - **Output MP4:** `backend/video_intelligence/reports/video_predictions/vid_20261211T143754Z_349b2d/annotated/vid_20261211T143754Z_349b2d_annotated.mp4`

## 4. Overlay & Dashboard Improvements
- **Resolution-Aware Overlay (`detector.py`):** Scaled bounding-box thickness and typography relative to frame width, enlarged `PREDICTED CROWD: XX PEOPLE`, removed GPU/device name, and kept confidence labels above boxes.
- **Empty-State & Separation (`VideoIntelligencePanel.tsx`, `VoiceIntelligencePanel.tsx`, `ImageIntelligencePanel.tsx`):** Added drag-and-drop upload cards, feature overview cards, and 3-stage workflow guides before upload, while keeping Video, Image, and Voice strictly separated.

## 5. Verification & Limitations
- **Backend Regression Suite (`tests/test_hospiq_complete.py`):** `6 / 6` tests passed in `1.097s`.
- **Frontend Build (`npx tsc --noEmit && npm run build`):** Passed with `0` errors in `2.13s`.
- **Remaining Limitation:** CSRNet was trained on the Mall dataset (`640×480`), not labeled hospital corridor footage; without a labeled hospital test dataset, hospital-specific MAE/mAP cannot be claimed.
