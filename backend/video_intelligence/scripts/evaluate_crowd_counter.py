"""Evaluate CSRNet best.pt on the 280 held-out Mall test frames (1721-2000)."""

from __future__ import annotations

import csv
import json
import math
import sys
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import torch
from torch.utils.data import DataLoader

VI_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = VI_ROOT.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from video_intelligence.crowd_density.dataset import MallCrowdDataset  # noqa: E402
from video_intelligence.crowd_density.model import CSRNet  # noqa: E402

MODEL_PATH = VI_ROOT / "models" / "crowd_counter" / "best.pt"
REPORT_DIR = VI_ROOT / "reports"
REPORT_DIR.mkdir(parents=True, exist_ok=True)


def evaluate_csrnet(
    checkpoint_path: str | Path = MODEL_PATH,
    dataset_dir: str | Path = r"C:\Users\prith\Downloads\archive (1)",
) -> dict:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(checkpoint_path, map_location=device, weights_only=False)

    model = CSRNet(vgg16_bn_path=None).to(device)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()

    test_ds = MallCrowdDataset(dataset_dir=dataset_dir, split="test", sigma=8.0, augment=False)
    test_loader = DataLoader(test_ds, batch_size=1, shuffle=False, num_workers=0)

    # Warm-up
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats(device)
    dummy = torch.randn(1, 3, 480, 640, device=device)
    with torch.no_grad():
        for _ in range(5):
            _ = model(dummy)
        if device.type == "cuda":
            torch.cuda.synchronize()

    rows: list[dict] = []
    with torch.no_grad():
        for img_t, _, gt_cnt_t, fname_t in test_loader:
            img_t = img_t.to(device, non_blocking=True)
            if device.type == "cuda":
                torch.cuda.synchronize()
            t0 = time.perf_counter()
            pred_map = model(img_t)
            if device.type == "cuda":
                torch.cuda.synchronize()
            inf_ms = (time.perf_counter() - t0) * 1000.0

            pred_cnt = float(pred_map.sum().item())
            gt_cnt = float(gt_cnt_t.item())
            err = pred_cnt - gt_cnt
            abs_err = abs(err)
            sq_err = err * err
            pct_err = (abs_err / gt_cnt * 100.0) if gt_cnt > 0 else 0.0

            rows.append({
                "frame_name": fname_t[0],
                "ground_truth_count": round(gt_cnt, 2),
                "predicted_count": round(pred_cnt, 4),
                "absolute_error": round(abs_err, 4),
                "squared_error": round(sq_err, 4),
                "percentage_error": round(pct_err, 4),
                "inference_time_ms": round(inf_ms, 3),
            })

    with open(REPORT_DIR / "predictions.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    gts = np.array([r["ground_truth_count"] for r in rows])
    preds = np.array([r["predicted_count"] for r in rows])
    abs_errs = np.array([r["absolute_error"] for r in rows])
    sq_errs = np.array([r["squared_error"] for r in rows])
    non_zero_mask = gts > 0
    mape = float(np.mean(abs_errs[non_zero_mask] / gts[non_zero_mask]) * 100.0) if np.any(non_zero_mask) else 0.0
    avg_ms = float(np.mean([r["inference_time_ms"] for r in rows]))
    fps = 1000.0 / avg_ms if avg_ms > 0 else 0.0
    peak_vram = round(torch.cuda.max_memory_allocated(device) / (1024**2), 1) if device.type == "cuda" else 0.0

    metrics = {
        "test_frames": len(rows),
        "mae": round(float(np.mean(abs_errs)), 4),
        "rmse": round(float(math.sqrt(np.mean(sq_errs))), 4),
        "mape_pct": round(mape, 4),
        "mean_gt_count": round(float(np.mean(gts)), 4),
        "mean_pred_count": round(float(np.mean(preds)), 4),
        "count_bias": round(float(np.mean(preds - gts)), 4),
        "median_abs_error": round(float(np.median(abs_errs)), 4),
        "max_abs_error": round(float(np.max(abs_errs)), 4),
        "avg_inference_ms": round(avg_ms, 3),
        "fps": round(fps, 2),
        "peak_vram_mb": peak_vram,
        "device": torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU",
    }

    # Plots: prediction_vs_ground_truth.png & error_distribution.png
    fig, ax = plt.subplots(figsize=(10, 4.2))
    ax.plot(gts, label="Ground Truth Count", color="#142B4D", linewidth=1.6)
    ax.plot(preds, label="CSRNet Predicted Count", color="#2563EB", linewidth=1.4, alpha=0.9)
    ax.set_title("CSRNet Held-Out Test (Frames 1721–2000): Prediction vs Ground Truth")
    ax.set_xlabel("Test Frame Index")
    ax.set_ylabel("Crowd Count")
    ax.legend()
    ax.grid(alpha=0.3)
    plt.tight_layout()
    plt.savefig(REPORT_DIR / "prediction_vs_ground_truth.png", dpi=150)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(7, 4.2))
    ax.hist(abs_errs, bins=20, color="#2563EB", edgecolor="white", alpha=0.9)
    ax.axvline(metrics["mae"], color="#C83F45", linestyle="--", label=f"MAE = {metrics['mae']:.3f}")
    ax.set_title("CSRNet Held-Out Test Absolute Error Distribution")
    ax.set_xlabel("Absolute Error (|Pred - GT|)")
    ax.set_ylabel("Frame Count")
    ax.legend()
    ax.grid(alpha=0.3)
    plt.tight_layout()
    plt.savefig(REPORT_DIR / "error_distribution.png", dpi=150)
    plt.close(fig)

    md = f"""# CSRNet Held-Out Test Evaluation Report

- **Checkpoint:** `{checkpoint_path}` (Epoch {ckpt.get('epoch')})
- **Held-Out Split:** Mall frames `1721–2000` ({metrics['test_frames']} frames, unseen during training/validation)
- **Hardware:** `{metrics['device']}`

## Metrics
| Metric | Value |
|---|---:|
| MAE (Mean Absolute Error) | {metrics['mae']} |
| RMSE (Root Mean Squared Error) | {metrics['rmse']} |
| MAPE (zero-count frames excluded) | {metrics['mape_pct']}% |
| Mean Ground-Truth Count | {metrics['mean_gt_count']} |
| Mean Predicted Count | {metrics['mean_pred_count']} |
| Count Bias (Pred - GT) | {metrics['count_bias']} |
| Median Absolute Error | {metrics['median_abs_error']} |
| Maximum Absolute Error | {metrics['max_abs_error']} |
| Avg Inference Time (ms/frame) | {metrics['avg_inference_ms']} ms |
| Inference Throughput (FPS) | {metrics['fps']} FPS |
| Peak GPU Memory | {metrics['peak_vram_mb']} MB |
"""
    (REPORT_DIR / "CSRNET_TEST_REPORT.md").write_text(md, encoding="utf-8")
    return metrics


if __name__ == "__main__":
    print(json.dumps(evaluate_csrnet(), indent=2))
