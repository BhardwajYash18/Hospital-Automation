"""CSRNet (best.pt) + YOLO (yolov8n.pt COCO person) Image Prediction Pipeline."""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, UnidentifiedImageError

VI_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = VI_ROOT.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from video_intelligence.crowd_density.detector import (  # noqa: E402
    DEFAULT_CSRNET_CKPT,
    DEFAULT_YOLO_CONF,
    draw_hospital_overlay,
    run_csrnet_and_yolo,
)

PRED_BASE_DIR = VI_ROOT / "reports" / "image_predictions"
ORIGINAL_DIR = PRED_BASE_DIR / "original"
COUNTED_DIR = PRED_BASE_DIR / "counted"
HEATMAP_DIR = PRED_BASE_DIR / "density_maps"
RESULTS_CSV = PRED_BASE_DIR / "prediction_results.csv"


def _ensure_dirs() -> None:
    for d in (ORIGINAL_DIR, COUNTED_DIR, HEATMAP_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _save_density_heatmap(
    density_2d: np.ndarray,
    out_path: Path,
    orig_size: tuple[int, int],
    predicted_count: float,
) -> None:
    w, h = orig_size
    fig, ax = plt.subplots(figsize=(w / 100.0, h / 100.0), dpi=100)
    im = ax.imshow(density_2d, cmap="jet", interpolation="bilinear")
    ax.set_title(f"CSRNet Density Heatmap (Sum = {predicted_count:.2f})", fontsize=11, pad=6)
    ax.axis("off")
    cbar = fig.colorbar(im, ax=ax, fraction=0.036, pad=0.02)
    cbar.ax.tick_params(labelsize=8)
    plt.tight_layout(pad=0.3)
    plt.savefig(out_path, dpi=120)
    plt.close(fig)


def predict_image(
    image_path: str | Path,
    checkpoint_path: str | Path = DEFAULT_CSRNET_CKPT,
    conf_threshold: float = DEFAULT_YOLO_CONF,
) -> dict[str, Any]:
    """Run CSRNet best.pt + YOLO person detection on an image and save visual & CSV outputs."""
    _ensure_dirs()
    src_path = Path(image_path)
    if not src_path.exists():
        raise FileNotFoundError(f"Input image not found: {src_path}")

    try:
        with Image.open(src_path) as im:
            im.verify()
        with Image.open(src_path) as im:
            w, h = im.size
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError(f"Invalid or corrupted image file: {src_path.name}") from exc

    frame_bgr = cv2.imread(str(src_path))
    if frame_bgr is None:
        raise ValueError(f"Unable to decode image: {src_path.name}")

    res = run_csrnet_and_yolo(
        frame_bgr,
        conf_threshold=conf_threshold,
        csrnet_ckpt=Path(checkpoint_path),
    )
    annotated_bgr = draw_hospital_overlay(
        frame_bgr,
        csrnet_rounded=res["csrnet_rounded"],
        csrnet_ms=res["csrnet_ms"],
        yolo_count=res["yolo_count"],
        yolo_boxes=res["yolo_boxes"],
    )

    ts_tag = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    uid = f"{ts_tag}_{uuid.uuid4().hex[:6]}"
    orig_name = f"{uid}_{src_path.name}"
    counted_name = f"{uid}_counted_{src_path.stem}.png"
    heatmap_name = f"{uid}_heatmap_{src_path.stem}.png"

    orig_out = ORIGINAL_DIR / orig_name
    counted_out = COUNTED_DIR / counted_name
    heatmap_out = HEATMAP_DIR / heatmap_name

    shutil.copy2(src_path, orig_out)
    cv2.imwrite(str(counted_out), annotated_bgr)
    _save_density_heatmap(res["density_2d"], heatmap_out, (w, h), res["csrnet_count"])

    csv_fields = [
        "image_filename",
        "csrnet_predicted_count",
        "csrnet_rounded_count",
        "yolo_person_detections",
        "yolo_average_confidence",
        "csrnet_inference_ms",
        "yolo_inference_ms",
        "total_inference_ms",
        "timestamp",
        "original_path",
        "counted_path",
        "heatmap_path",
    ]
    row = {
        "image_filename": src_path.name,
        "csrnet_predicted_count": res["csrnet_count"],
        "csrnet_rounded_count": res["csrnet_rounded"],
        "yolo_person_detections": res["yolo_count"],
        "yolo_average_confidence": res["yolo_avg_conf"],
        "csrnet_inference_ms": res["csrnet_ms"],
        "yolo_inference_ms": res["yolo_ms"],
        "total_inference_ms": res["total_ms"],
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "original_path": str(orig_out),
        "counted_path": str(counted_out),
        "heatmap_path": str(heatmap_out),
    }

    # Preserve existing CSV rows if schema matches, otherwise migrate header cleanly
    existing_rows: list[dict[str, str]] = []
    if RESULTS_CSV.exists():
        with open(RESULTS_CSV, "r", newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames == csv_fields:
                existing_rows = list(reader)
            else:
                for old in reader:
                    existing_rows.append({
                        "image_filename": old.get("filename", ""),
                        "csrnet_predicted_count": old.get("predicted_count", ""),
                        "csrnet_rounded_count": str(round(float(old["predicted_count"]))) if old.get("predicted_count") else "",
                        "yolo_person_detections": "N/A",
                        "yolo_average_confidence": "N/A",
                        "csrnet_inference_ms": old.get("inference_time_ms", ""),
                        "yolo_inference_ms": "N/A",
                        "total_inference_ms": old.get("inference_time_ms", ""),
                        "timestamp": old.get("timestamp", ""),
                        "original_path": old.get("original_path", ""),
                        "counted_path": old.get("counted_path", ""),
                        "heatmap_path": old.get("heatmap_path", ""),
                    })

    existing_rows.append({k: str(v) for k, v in row.items()})
    with open(RESULTS_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=csv_fields)
        writer.writeheader()
        writer.writerows(existing_rows)

    return {
        "filename": src_path.name,
        "model": "CSRNet (best.pt) + YOLO (yolov8n)",
        "predicted_count": res["csrnet_count"],
        "rounded_count": res["csrnet_rounded"],
        "yolo_person_detections": res["yolo_count"],
        "yolo_average_confidence": res["yolo_avg_conf"],
        "inference_time_ms": res["csrnet_ms"],
        "yolo_inference_ms": res["yolo_ms"],
        "total_inference_ms": res["total_ms"],
        "original_filename": orig_name,
        "counted_filename": counted_name,
        "heatmap_filename": heatmap_name,
        "original_path": str(orig_out),
        "counted_path": str(counted_out),
        "heatmap_path": str(heatmap_out),
        "csv_path": str(RESULTS_CSV),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True, nargs="+")
    parser.add_argument("--checkpoint", default=str(DEFAULT_CSRNET_CKPT))
    parser.add_argument("--conf", type=float, default=DEFAULT_YOLO_CONF)
    args = parser.parse_args()
    outputs = [predict_image(p, args.checkpoint, args.conf) for p in args.image]
    print(json.dumps(outputs if len(outputs) > 1 else outputs[0], indent=2))
