"""Background Video Crowd Counting (CSRNet best.pt) + Person Detection (YOLO) & Annotated MP4 Generator."""

from __future__ import annotations

import csv
import json
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import imageio_ffmpeg
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from video_intelligence.crowd_density.detector import (
    DEFAULT_YOLO_CONF,
    draw_hospital_overlay,
    run_csrnet_and_yolo,
)

VI_ROOT = Path(__file__).resolve().parent.parent
VIDEO_PRED_ROOT = VI_ROOT / "reports" / "video_predictions"
VIDEO_PRED_ROOT.mkdir(parents=True, exist_ok=True)

_JOBS: dict[str, dict[str, Any]] = {}
_CANCEL_FLAGS: dict[str, threading.Event] = {}
_JOBS_LOCK = threading.Lock()


def _format_ts(seconds: float) -> str:
    secs = max(0, int(seconds))
    h = secs // 3600
    m = (secs % 3600) // 60
    s = secs % 60
    return f"{h:02d}:{m:02d}:{s:02d}"


def probe_video_metadata(video_path: Path) -> dict[str, Any]:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Unable to open video file: {video_path.name}")
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
        if fps <= 0 or np.isnan(fps):
            fps = 25.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        duration = round(total_frames / fps, 2) if total_frames > 0 else 0.0
        if width <= 0 or height <= 0:
            raise ValueError("Video has invalid dimensions.")
        return {
            "fps": round(fps, 2),
            "total_frames": total_frames,
            "width": width,
            "height": height,
            "duration_sec": duration,
        }
    finally:
        cap.release()


def get_job_status(job_id: str) -> dict[str, Any] | None:
    with _JOBS_LOCK:
        if job_id in _JOBS:
            return dict(_JOBS[job_id])
    summary_path = VIDEO_PRED_ROOT / job_id / "reports" / "video_summary.json"
    if summary_path.exists():
        return json.loads(summary_path.read_text(encoding="utf-8"))
    return None


def cancel_job(job_id: str) -> bool:
    ev = _CANCEL_FLAGS.get(job_id)
    if ev is not None:
        ev.set()
        with _JOBS_LOCK:
            if job_id in _JOBS and _JOBS[job_id]["status"] in ("QUEUED", "PROCESSING"):
                _JOBS[job_id]["status"] = "CANCELLED"
        return True
    return False


def _remux_h264_and_audio(raw_mp4: Path, orig_video: Path, final_mp4: Path) -> bool:
    """Transcode raw OpenCV MP4 to browser-playable H.264 (yuv420p) and preserve audio if present."""
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    # Check if original has audio by attempting mux with -map 0:v:0 -map 1:a:0? -shortest
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        str(raw_mp4),
        "-i",
        str(orig_video),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-map",
        "0:v:0",
        "-map",
        "1:a?",
        "-c:a",
        "aac",
        "-shortest",
        "-movflags",
        "+faststart",
        str(final_mp4),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180)
    return proc.returncode == 0 and final_mp4.exists() and final_mp4.stat().st_size > 0


def _process_video_worker(
    job_id: str,
    orig_path: Path,
    sample_interval: int,
    conf_threshold: float,
) -> None:
    job_dir = VIDEO_PRED_ROOT / job_id
    annotated_dir = job_dir / "annotated"
    reports_dir = job_dir / "reports"
    charts_dir = job_dir / "charts"
    for d in (annotated_dir, reports_dir, charts_dir):
        d.mkdir(parents=True, exist_ok=True)

    cancel_ev = _CANCEL_FLAGS[job_id]
    t_start = time.perf_counter()

    try:
        meta = probe_video_metadata(orig_path)
        fps = meta["fps"]
        width = meta["width"]
        height = meta["height"]
        total_frames = meta["total_frames"]

        with _JOBS_LOCK:
            _JOBS[job_id]["status"] = "PROCESSING"
            _JOBS[job_id]["metadata"] = meta

        raw_mp4 = annotated_dir / f"{job_id}_raw.mp4"
        final_mp4 = annotated_dir / f"{job_id}_annotated.mp4"
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(raw_mp4), fourcc, fps, (width, height))
        if not writer.isOpened():
            raise RuntimeError("Failed to initialize OpenCV VideoWriter.")

        cap = cv2.VideoCapture(str(orig_path))
        frame_records: list[dict[str, Any]] = []
        last_result: dict[str, Any] | None = None
        frame_idx = 0

        try:
            while True:
                if cancel_ev.is_set():
                    with _JOBS_LOCK:
                        _JOBS[job_id]["status"] = "CANCELLED"
                    return
                ok, frame_bgr = cap.read()
                if not ok:
                    break
                frame_idx += 1
                ts_sec = (frame_idx - 1) / fps
                ts_str = _format_ts(ts_sec)

                if (frame_idx - 1) % sample_interval == 0 or last_result is None:
                    res = run_csrnet_and_yolo(frame_bgr, conf_threshold=conf_threshold)
                    last_result = res
                    frame_records.append({
                        "frame_number": frame_idx,
                        "video_timestamp": ts_str,
                        "csrnet_predicted_count": res["csrnet_count"],
                        "csrnet_rounded_count": res["csrnet_rounded"],
                        "yolo_person_detections": res["yolo_count"],
                        "yolo_average_confidence": res["yolo_avg_conf"],
                        "csrnet_inference_ms": res["csrnet_ms"],
                        "yolo_inference_ms": res["yolo_ms"],
                    })
                else:
                    res = last_result

                annotated = draw_hospital_overlay(
                    frame_bgr,
                    csrnet_rounded=res["csrnet_rounded"],
                    csrnet_ms=res["csrnet_ms"],
                    yolo_count=res["yolo_count"],
                    yolo_boxes=res["yolo_boxes"],
                    video_timestamp=ts_str,
                )
                writer.write(annotated)

                with _JOBS_LOCK:
                    _JOBS[job_id]["frames_processed"] = frame_idx
                    _JOBS[job_id]["total_frames"] = max(total_frames, frame_idx)
                    _JOBS[job_id]["progress_pct"] = round(
                        min(95.0, (frame_idx / max(total_frames, frame_idx, 1)) * 95.0), 1
                    )
        finally:
            cap.release()
            writer.release()

        if not frame_records:
            raise ValueError("Video contained 0 decodable frames.")

        # Re-encode to H.264 + preserve original audio
        remux_ok = _remux_h264_and_audio(raw_mp4, orig_path, final_mp4)
        if remux_ok:
            raw_mp4.unlink(missing_ok=True)
        else:
            raw_mp4.replace(final_mp4)

        # Save CSV
        csv_path = reports_dir / "prediction_results.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            w_csv = csv.DictWriter(f, fieldnames=list(frame_records[0].keys()))
            w_csv.writeheader()
            w_csv.writerows(frame_records)

        # Summary analytics
        csr_vals = [r["csrnet_predicted_count"] for r in frame_records]
        yolo_vals = [r["yolo_person_detections"] for r in frame_records]
        peak_idx = int(np.argmax(csr_vals))
        proc_sec = round(time.perf_counter() - t_start, 2)
        avg_csr = round(float(np.mean(csr_vals)), 2)
        avg_yolo = round(float(np.mean(yolo_vals)), 2)
        diff_ratio = abs(avg_csr - avg_yolo) / max(avg_csr, avg_yolo, 1.0)
        disagreement_warning = abs(avg_csr - avg_yolo) >= 5.0 and diff_ratio >= 0.35

        # Chart: crowd_count_over_time.png
        chart_path = charts_dir / "crowd_count_over_time.png"
        fig, ax = plt.subplots(figsize=(9, 4.0))
        x_frames = [r["frame_number"] for r in frame_records]
        ax.plot(x_frames, csr_vals, label="CSRNet Predicted Crowd Count", color="#2563EB", linewidth=1.8)
        ax.plot(x_frames, yolo_vals, label="YOLO Person Detections", color="#06B6D4", linewidth=1.4, linestyle="--")
        ax.set_title("Video Crowd Count & Person Detections Over Time")
        ax.set_xlabel("Frame Number")
        ax.set_ylabel("Count")
        ax.legend()
        ax.grid(alpha=0.3)
        plt.tight_layout()
        plt.savefig(chart_path, dpi=140)
        plt.close(fig)

        summary = {
            "job_id": job_id,
            "status": "COMPLETED",
            "progress_pct": 100.0,
            "frames_processed": frame_idx,
            "frames_analyzed": len(frame_records),
            "sample_interval": sample_interval,
            "total_frames": frame_idx,
            "metadata": {**meta, "total_frames": frame_idx, "duration_sec": round(frame_idx / fps, 2)},
            "analytics": {
                "avg_predicted_crowd": avg_csr,
                "max_predicted_crowd": round(float(np.max(csr_vals)), 2),
                "min_predicted_crowd": round(float(np.min(csr_vals)), 2),
                "peak_crowd_timestamp": frame_records[peak_idx]["video_timestamp"],
                "avg_yolo_detections": avg_yolo,
                "disagreement_warning": disagreement_warning,
                "disagreement_message": (
                    f"Model estimates disagree substantially (CSRNet avg {avg_csr} vs YOLOv8s avg {avg_yolo}). "
                    "CSRNet estimates head-density (trained on Mall dataset) while YOLOv8s counts clearly visible person boxes; human verification recommended."
                    if disagreement_warning
                    else ""
                ),
                "processing_duration_sec": proc_sec,
            },
            "outputs": {
                "original_video": str(orig_path),
                "annotated_video": str(final_mp4),
                "csv_report": str(csv_path),
                "chart": str(chart_path),
                "video_url": f"/api/v1/video/crowd-analysis/{job_id}/download",
                "chart_url": f"/api/v1/video/crowd-analysis/{job_id}/chart",
                "csv_url": f"/api/v1/video/crowd-analysis/{job_id}/report",
            },
            "completed_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        (reports_dir / "video_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

        md = f"""# Video Crowd Analysis Report — Job `{job_id}`

- **Original Video:** `{orig_path.name}` ({width}x{height} @ {fps} FPS, {frame_idx} frames)
- **Sample Interval:** Every {sample_interval} frame(s) ({len(frame_records)} frames analyzed)
- **Processing Time:** {proc_sec}s
- **CSRNet Average / Max / Min Crowd Count:** {summary['analytics']['avg_predicted_crowd']} / {summary['analytics']['max_predicted_crowd']} / {summary['analytics']['min_predicted_crowd']}
- **Peak Crowd Timestamp:** {summary['analytics']['peak_crowd_timestamp']}
- **YOLO Average Person Detections:** {summary['analytics']['avg_yolo_detections']}
- **Annotated MP4:** `{final_mp4}`
"""
        (reports_dir / "processing_report.md").write_text(md, encoding="utf-8")

        with _JOBS_LOCK:
            _JOBS[job_id] = summary

    except Exception as exc:
        with _JOBS_LOCK:
            _JOBS[job_id]["status"] = "FAILED"
            _JOBS[job_id]["error"] = str(exc)


def start_video_analysis_job(
    source_video: Path,
    sample_interval: int = 1,
    conf_threshold: float = DEFAULT_YOLO_CONF,
) -> dict[str, Any]:
    """Create a job directory, copy original video, and start background processing thread."""
    meta = probe_video_metadata(source_video)
    job_id = f"vid_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{uuid.uuid4().hex[:6]}"
    job_dir = VIDEO_PRED_ROOT / job_id
    orig_dir = job_dir / "original"
    orig_dir.mkdir(parents=True, exist_ok=True)
    orig_copy = orig_dir / source_video.name
    orig_copy.write_bytes(source_video.read_bytes())

    # Auto-adjust sampling only for very long videos (>600 frames) unless explicitly specified
    eff_interval = sample_interval
    if eff_interval <= 1 and meta["total_frames"] > 600:
        eff_interval = 3

    init_state = {
        "job_id": job_id,
        "status": "QUEUED",
        "progress_pct": 0.0,
        "frames_processed": 0,
        "total_frames": meta["total_frames"],
        "sample_interval": eff_interval,
        "metadata": meta,
    }
    with _JOBS_LOCK:
        _JOBS[job_id] = init_state
        _CANCEL_FLAGS[job_id] = threading.Event()

    t = threading.Thread(
        target=_process_video_worker,
        args=(job_id, orig_copy, eff_interval, conf_threshold),
        daemon=True,
    )
    t.start()
    return init_state
