# HOSPIQ AI — CSRNet + YOLO Image Prediction Output Report

- **CSRNet Checkpoint:** `backend/video_intelligence/models/crowd_counter/best.pt` (`MAE = 1.7022`, `RMSE = 2.0852`, `MAPE = 5.3763%` on 280 held-out Mall test frames)
- **YOLO Model & Weights:** `backend/video_intelligence/models/yolo/yolov8n.pt` (official Ultralytics v8.4.0 COCO pretrained weights, `6.2 MB`, COCO person class `0` only, NMS `iou=0.45`, confidence threshold `0.30`)
- **Overlay:** Compact dark translucent header (`PREDICTED CROWD: [count] PEOPLE`, `Model: CSRNet | Inference: [ms] ms`, `PERSON DETECTIONS: [yolo_count]`) with **no GPU/device name**; thin cyan-blue bounding boxes with confidence percentages.
- **API Endpoint:** `POST /api/v1/video/crowd-count`
- **Frontend Location:** `frontend/src/components/VideoCrowdCountPanel.tsx`

## Verified Predictions (5 Held-Out Mall Test Images)

| Image | CSRNet Predicted (Rounded) | YOLO Person Detections | YOLO Avg Conf | CSRNet Time | YOLO Time | Counted Image Path | Heatmap Path |
|---|---:|---:|---:|---:|---:|---|---|
| `seq_001721.jpg` | 37.2263 (37) | 18 | 0.5951 | 273.287 ms | 438.212 ms | `backend/video_intelligence/reports/image_predictions/counted/20261211T140047Z_41bc8c_counted_seq_001721.png` | `backend/video_intelligence/reports/image_predictions/density_maps/20261211T140047Z_41bc8c_heatmap_seq_001721.png` |
| `seq_001750.jpg` | 31.7164 (32) | 15 | 0.6458 | 41.753 ms | 9.210 ms | `backend/video_intelligence/reports/image_predictions/counted/20261211T140047Z_e6f8e7_counted_seq_001750.png` | `backend/video_intelligence/reports/image_predictions/density_maps/20261211T140047Z_e6f8e7_heatmap_seq_001750.png` |
| `seq_001800.jpg` | 35.5577 (36) | 17 | 0.6123 | 41.616 ms | 7.744 ms | `backend/video_intelligence/reports/image_predictions/counted/20261211T140047Z_e00a13_counted_seq_001800.png` | `backend/video_intelligence/reports/image_predictions/density_maps/20261211T140047Z_e00a13_heatmap_seq_001800.png` |
| `seq_001900.jpg` | 33.1924 (33) | 13 | 0.5701 | 39.701 ms | 16.029 ms | `backend/video_intelligence/reports/image_predictions/counted/20261211T140047Z_428e4f_counted_seq_001900.png` | `backend/video_intelligence/reports/image_predictions/density_maps/20261211T140047Z_428e4f_heatmap_seq_001900.png` |
| `seq_001999.jpg` | 23.9596 (24) | 11 | 0.6801 | 39.755 ms | 15.183 ms | `backend/video_intelligence/reports/image_predictions/counted/20261211T140048Z_5e5e19_counted_seq_001999.png` | `backend/video_intelligence/reports/image_predictions/density_maps/20261211T140048Z_5e5e19_heatmap_seq_001999.png` |

## CSV Output
- `backend/video_intelligence/reports/image_predictions/prediction_results.csv`
