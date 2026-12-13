"""Shared cached CSRNet (best.pt) + YOLOv8s (COCO person) inference & resolution-aware overlay."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import torch
from PIL import Image
from torchvision import transforms
from ultralytics import YOLO

from video_intelligence.crowd_density.model import CSRNet

VI_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSRNET_CKPT = VI_ROOT / "models" / "crowd_counter" / "best.pt"
DEFAULT_YOLO_CKPT = VI_ROOT / "models" / "yolo" / "yolov8s.pt"
FALLBACK_YOLO_CKPT = VI_ROOT / "models" / "yolo" / "yolov8n.pt"
DEFAULT_YOLO_CONF = float(os.getenv("YOLO_CONF_THRESHOLD", "0.25"))
DEFAULT_YOLO_IMGSZ = int(os.getenv("YOLO_IMGSZ", "960"))

_CSRNET_CACHE: tuple[str, torch.device, CSRNet] | None = None
_YOLO_CACHE: tuple[str, str, YOLO] | None = None

_TFM = transforms.Compose([
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
])


def get_csrnet(checkpoint_path: Path = DEFAULT_CSRNET_CKPT) -> tuple[torch.device, CSRNet]:
    global _CSRNET_CACHE
    if not checkpoint_path.exists():
        raise FileNotFoundError(f"CSRNet checkpoint not found: {checkpoint_path}")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    key = str(checkpoint_path.resolve())
    if _CSRNET_CACHE is not None and _CSRNET_CACHE[0] == key and _CSRNET_CACHE[1] == device:
        return _CSRNET_CACHE[1], _CSRNET_CACHE[2]
    ckpt = torch.load(checkpoint_path, map_location=device, weights_only=False)
    model = CSRNet(vgg16_bn_path=None).to(device)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()
    _CSRNET_CACHE = (key, device, model)
    return device, model


def get_yolo_person(weights_path: Path = DEFAULT_YOLO_CKPT) -> tuple[str, YOLO]:
    global _YOLO_CACHE
    chosen = weights_path if weights_path.exists() else FALLBACK_YOLO_CKPT
    wpath = str(chosen.resolve()) if chosen.exists() else "yolov8s.pt"
    dev_str = "0" if torch.cuda.is_available() else "cpu"
    if _YOLO_CACHE is not None and _YOLO_CACHE[0] == wpath and _YOLO_CACHE[1] == dev_str:
        return _YOLO_CACHE[1], _YOLO_CACHE[2]
    model = YOLO(wpath)
    _YOLO_CACHE = (wpath, dev_str, model)
    return dev_str, model


def run_csrnet_and_yolo(
    frame_bgr: np.ndarray,
    conf_threshold: float = DEFAULT_YOLO_CONF,
    imgsz: int = DEFAULT_YOLO_IMGSZ,
    csrnet_ckpt: Path = DEFAULT_CSRNET_CKPT,
    yolo_ckpt: Path = DEFAULT_YOLO_CKPT,
) -> dict[str, Any]:
    """
    Run CSRNet (at its trained 640x480 spatial scale) and YOLOv8s (COCO class 0 person + NMS)
    on the original BGR frame.
    """
    device, csrnet = get_csrnet(csrnet_ckpt)
    dev_str, yolo = get_yolo_person(yolo_ckpt)

    # Resize CSRNet input to 640x480 so receptive field matches Mall training scale
    h, w = frame_bgr.shape[:2]
    csr_bgr = frame_bgr if (w == 640 and h == 480) else cv2.resize(frame_bgr, (640, 480), interpolation=cv2.INTER_AREA)
    rgb = cv2.cvtColor(csr_bgr, cv2.COLOR_BGR2RGB)
    inp = _TFM(Image.fromarray(rgb)).unsqueeze(0).to(device)

    with torch.no_grad():
        if device.type == "cuda":
            torch.cuda.synchronize()
        t0 = time.perf_counter()
        den_map = csrnet(inp)
        if device.type == "cuda":
            torch.cuda.synchronize()
        csr_ms = (time.perf_counter() - t0) * 1000.0

    csr_count = float(den_map.sum().item())
    den_2d = den_map.squeeze().detach().cpu().numpy()

    # YOLO person detection (class 0 only + NMS iou=0.45) on original-aspect frame
    t1 = time.perf_counter()
    yolo_res = yolo.predict(
        source=frame_bgr,
        classes=[0],
        conf=conf_threshold,
        iou=0.45,
        imgsz=imgsz,
        device=dev_str,
        verbose=False,
    )
    if device.type == "cuda":
        torch.cuda.synchronize()
    yolo_ms = (time.perf_counter() - t1) * 1000.0

    boxes_out: list[dict[str, Any]] = []
    if yolo_res and yolo_res[0].boxes is not None:
        for b in yolo_res[0].boxes:
            x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
            conf = float(b.conf[0].item())
            boxes_out.append({
                "x1": max(0, min(w - 1, int(round(x1)))),
                "y1": max(0, min(h - 1, int(round(y1)))),
                "x2": max(0, min(w - 1, int(round(x2)))),
                "y2": max(0, min(h - 1, int(round(y2)))),
                "conf": round(conf, 4),
            })

    avg_conf = round(float(np.mean([b["conf"] for b in boxes_out])), 4) if boxes_out else 0.0
    csr_rounded = int(round(csr_count))
    yolo_cnt = len(boxes_out)
    diff_ratio = abs(csr_rounded - yolo_cnt) / max(csr_rounded, yolo_cnt, 1)
    disagree = (abs(csr_rounded - yolo_cnt) >= 6 and diff_ratio >= 0.35)

    return {
        "csrnet_count": round(csr_count, 4),
        "csrnet_rounded": csr_rounded,
        "csrnet_ms": round(csr_ms, 3),
        "density_2d": den_2d,
        "yolo_boxes": boxes_out,
        "yolo_count": yolo_cnt,
        "yolo_avg_conf": avg_conf,
        "yolo_ms": round(yolo_ms, 3),
        "total_ms": round(csr_ms + yolo_ms, 3),
        "disagreement": disagree,
        "device": torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU",
    }


def draw_hospital_overlay(
    frame_bgr: np.ndarray,
    *,
    csrnet_rounded: int,
    csrnet_ms: float,
    yolo_count: int,
    yolo_boxes: list[dict[str, Any]],
    video_timestamp: str | None = None,
) -> np.ndarray:
    """Draw resolution-aware cyan/blue person boxes + large readable header (no GPU/device name)."""
    out = frame_bgr.copy()
    h, w = out.shape[:2]
    scale = max(0.75, min(2.0, w / 640.0))
    box_thick = max(2, int(round(1.6 * scale)))
    font_sm = 0.42 * scale
    font_lg = 0.72 * scale

    # 1. Draw YOLO person bounding boxes + confidence above each box
    box_color = (235, 190, 30)  # Crisp cyan-blue in BGR
    for b in yolo_boxes:
        x1, y1, x2, y2 = b["x1"], b["y1"], b["x2"], b["y2"]
        cv2.rectangle(out, (x1, y1), (x2, y2), box_color, box_thick)
        label = f"{int(round(b['conf'] * 100))}%"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, font_sm, 1)
        ly = max(th + 6, y1)
        lx = min(max(0, x1), max(0, w - tw - 6))
        cv2.rectangle(out, (lx, ly - th - 6), (lx + tw + 6, ly), box_color, -1)
        cv2.putText(out, label, (lx + 3, ly - 3), cv2.FONT_HERSHEY_SIMPLEX, font_sm, (15, 23, 42), max(1, int(scale)), cv2.LINE_AA)

    # 2. Compact dark translucent top header (large crowd count, no GPU name)
    banner_h = int(round(68 * scale))
    overlay = out.copy()
    cv2.rectangle(overlay, (0, 0), (w, banner_h), (18, 28, 48), -1)
    cv2.addWeighted(overlay, 0.80, out, 0.20, 0, out)
    cv2.line(out, (0, banner_h), (w, banner_h), (235, 99, 37), max(2, int(round(2 * scale))))

    cv2.putText(
        out,
        f"PREDICTED CROWD: {csrnet_rounded} PEOPLE",
        (int(14 * scale), int(27 * scale)),
        cv2.FONT_HERSHEY_SIMPLEX,
        font_lg,
        (255, 255, 255),
        max(2, int(round(2 * scale))),
        cv2.LINE_AA,
    )
    sub_line = f"CSRNet | Detections (YOLOv8s): {yolo_count}"
    if video_timestamp:
        sub_line += f" | Time: {video_timestamp}"
    else:
        sub_line += f" | {csrnet_ms:.1f} ms"

    cv2.putText(
        out,
        sub_line,
        (int(14 * scale), int(53 * scale)),
        cv2.FONT_HERSHEY_SIMPLEX,
        font_sm,
        (230, 240, 255),
        max(1, int(scale)),
        cv2.LINE_AA,
    )
    return out
