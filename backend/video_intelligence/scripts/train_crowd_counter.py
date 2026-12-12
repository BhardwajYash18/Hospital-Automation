"""Train CSRNet on Mall Dataset (Train: 1-1400, Val: 1421-1700; Test 1721-2000 untouched)."""

from __future__ import annotations

import csv
import json
import math
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import DataLoader

VI_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = VI_ROOT.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from video_intelligence.crowd_density.dataset import MallCrowdDataset, SPLIT_RANGES  # noqa: E402
from video_intelligence.crowd_density.model import CSRNet, DEFAULT_VGG16_BN_PATH  # noqa: E402

MODEL_DIR = VI_ROOT / "models" / "crowd_counter"
REPORT_DIR = VI_ROOT / "reports"
MODEL_DIR.mkdir(parents=True, exist_ok=True)
REPORT_DIR.mkdir(parents=True, exist_ok=True)


def set_seed(seed: int = 42) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def train_csrnet(
    dataset_dir: str | Path = r"C:\Users\prith\Downloads\archive (1)",
    epochs: int = 15,
    batch_size: int = 8,
    lr: float = 1e-4,
    patience: int = 6,
) -> dict:
    set_seed(42)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_amp = device.type == "cuda"

    train_ds = MallCrowdDataset(dataset_dir=dataset_dir, split="train", sigma=8.0, augment=True)
    val_ds = MallCrowdDataset(dataset_dir=dataset_dir, split="val", sigma=8.0, augment=False)

    current_bs = batch_size
    while True:
        try:
            train_loader = DataLoader(train_ds, batch_size=current_bs, shuffle=True, num_workers=0, pin_memory=use_amp)
            val_loader = DataLoader(val_ds, batch_size=current_bs, shuffle=False, num_workers=0, pin_memory=use_amp)

            model = CSRNet(vgg16_bn_path=DEFAULT_VGG16_BN_PATH).to(device)
            criterion = nn.MSELoss(reduction="sum")
            optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
            scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

            history: list[dict] = []
            best_val_mae = float("inf")
            best_epoch = 0
            epochs_no_improve = 0

            for epoch in range(1, epochs + 1):
                t0 = time.perf_counter()
                if use_amp:
                    torch.cuda.reset_peak_memory_stats(device)

                model.train()
                train_loss_sum = 0.0
                for imgs, dens, _, _ in train_loader:
                    imgs = imgs.to(device, non_blocking=True)
                    dens = dens.to(device, non_blocking=True)
                    optimizer.zero_grad(set_to_none=True)
                    with torch.amp.autocast("cuda", enabled=use_amp):
                        preds = model(imgs)
                        loss = criterion(preds, dens) / imgs.size(0)
                    scaler.scale(loss).backward()
                    scaler.unscale_(optimizer)
                    torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=5.0)
                    scaler.step(optimizer)
                    scaler.update()
                    train_loss_sum += float(loss.item()) * imgs.size(0)

                train_loss = train_loss_sum / len(train_ds)

                # Validation
                model.eval()
                val_loss_sum = 0.0
                abs_errs: list[float] = []
                sq_errs: list[float] = []
                with torch.no_grad():
                    for imgs, dens, gt_cnts, _ in val_loader:
                        imgs = imgs.to(device, non_blocking=True)
                        dens = dens.to(device, non_blocking=True)
                        with torch.amp.autocast("cuda", enabled=use_amp):
                            preds = model(imgs)
                            vloss = criterion(preds, dens) / imgs.size(0)
                        val_loss_sum += float(vloss.item()) * imgs.size(0)
                        pred_cnts = preds.sum(dim=(1, 2, 3)).detach().cpu().numpy()
                        gt_np = gt_cnts.numpy()
                        for p, g in zip(pred_cnts, gt_np):
                            err = float(p - g)
                            abs_errs.append(abs(err))
                            sq_errs.append(err * err)

                val_loss = val_loss_sum / len(val_ds)
                val_mae = float(np.mean(abs_errs))
                val_rmse = float(math.sqrt(np.mean(sq_errs)))
                peak_vram_mb = (
                    round(torch.cuda.max_memory_allocated(device) / (1024**2), 1)
                    if use_amp
                    else 0.0
                )
                epoch_sec = round(time.perf_counter() - t0, 2)
                cur_lr = float(optimizer.param_groups[0]["lr"])

                row = {
                    "epoch": epoch,
                    "train_loss": round(train_loss, 4),
                    "val_loss": round(val_loss, 4),
                    "val_mae": round(val_mae, 4),
                    "val_rmse": round(val_rmse, 4),
                    "lr": cur_lr,
                    "epoch_sec": epoch_sec,
                    "peak_vram_mb": peak_vram_mb,
                }
                history.append(row)
                print(
                    f"Epoch {epoch:02d}/{epochs} | train_loss={row['train_loss']:.4f} | "
                    f"val_loss={row['val_loss']:.4f} | val_MAE={row['val_mae']:.3f} | "
                    f"val_RMSE={row['val_rmse']:.3f} | {epoch_sec}s | VRAM={peak_vram_mb}MB",
                    flush=True,
                )

                ckpt_meta = {
                    "epoch": epoch,
                    "model_state_dict": model.state_dict(),
                    "optimizer_state_dict": optimizer.state_dict(),
                    "val_mae": val_mae,
                    "val_rmse": val_rmse,
                    "config": {
                        "architecture": "CSRNet (VGG16-BN frontend + 6 dilated conv layers)",
                        "sigma": 8.0,
                        "downsample": 8,
                        "batch_size": current_bs,
                        "lr": lr,
                        "splits": SPLIT_RANGES,
                        "dataset_dir": str(dataset_dir),
                        "trained_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                    },
                }
                torch.save(ckpt_meta, MODEL_DIR / "last.pt")

                if val_mae < best_val_mae:
                    best_val_mae = val_mae
                    best_epoch = epoch
                    epochs_no_improve = 0
                    torch.save(ckpt_meta, MODEL_DIR / "best.pt")
                else:
                    epochs_no_improve += 1
                    if epochs_no_improve >= patience:
                        print(f"Early stopping triggered at epoch {epoch} (patience={patience}).", flush=True)
                        break
            break
        except torch.cuda.OutOfMemoryError:
            if current_bs <= 2:
                raise
            current_bs = max(2, current_bs // 2)
            print(f"CUDA OOM: reducing batch_size to {current_bs} and retrying...", flush=True)
            torch.cuda.empty_cache()

    # Save logs & plots
    with open(REPORT_DIR / "training_log.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(history[0].keys()))
        writer.writeheader()
        writer.writerows(history)
    (REPORT_DIR / "training_log.json").write_text(json.dumps(history, indent=2), encoding="utf-8")

    # Plot training & validation curves
    eps = [h["epoch"] for h in history]
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
    axes[0].plot(eps, [h["train_loss"] for h in history], marker="o", label="Train Loss")
    axes[0].plot(eps, [h["val_loss"] for h in history], marker="s", label="Val Loss")
    axes[0].set_title("CSRNet Training & Validation Loss")
    axes[0].set_xlabel("Epoch")
    axes[0].set_ylabel("MSE Loss")
    axes[0].legend()
    axes[0].grid(alpha=0.3)

    axes[1].plot(eps, [h["val_mae"] for h in history], marker="o", color="#2563EB", label="Val MAE")
    axes[1].plot(eps, [h["val_rmse"] for h in history], marker="s", color="#1E40AF", label="Val RMSE")
    axes[1].set_title("Validation MAE & RMSE")
    axes[1].set_xlabel("Epoch")
    axes[1].set_ylabel("Count Error")
    axes[1].legend()
    axes[1].grid(alpha=0.3)
    plt.tight_layout()
    plt.savefig(REPORT_DIR / "training_curve.png", dpi=150)
    plt.savefig(REPORT_DIR / "training_loss_curve.png", dpi=150)
    plt.close(fig)

    best_row = next(h for h in history if h["epoch"] == best_epoch)
    md = f"""# CSRNet Training Report (New Training Run)

- **Note:** Previous training history was unavailable in the repository; this is a fresh training run from local VGG16-BN weights (`vgg16_bn-6c64b313.pth`).
- **Device:** `{torch.cuda.get_device_name(0) if device.type == 'cuda' else 'CPU'}` (`{device}`)
- **Dataset:** `{dataset_dir}`
- **Splits:** Train `1–1400` (1,400 frames), Val `1421–1700` (280 frames), Test `1721–2000` (280 frames, untouched during training)
- **Hyperparameters:** Epochs={len(history)}/{epochs}, Batch Size={current_bs}, LR={lr}, Optimizer=AdamW, AMP={use_amp}, Patience={patience}
- **Best Checkpoint:** `models/crowd_counter/best.pt` (Epoch {best_epoch}, Val MAE={best_row['val_mae']}, Val RMSE={best_row['val_rmse']})
"""
    (REPORT_DIR / "CSRNET_TRAINING_REPORT.md").write_text(md, encoding="utf-8")
    return {"best_epoch": best_epoch, "best_val_mae": best_val_mae, "history": history}


if __name__ == "__main__":
    train_csrnet()
