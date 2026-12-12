"""Inspect Mall crowd-counting dataset (2,000 frames + mall_gt.mat + perspective_roi.mat)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np
import scipy.io as sio
from PIL import Image

DATASET_DIR = Path(r"C:\Users\prith\Downloads\archive (1)")
VI_ROOT = Path(__file__).resolve().parent.parent
REPORT_DIR = VI_ROOT / "reports"
REPORT_DIR.mkdir(parents=True, exist_ok=True)


def resolve_frames_dir(dataset_dir: Path) -> Path:
    nested = dataset_dir / "frames" / "frames"
    if nested.exists() and any(nested.glob("*.jpg")):
        return nested
    return dataset_dir / "frames"


def inspect_mall_dataset(dataset_dir: Path = DATASET_DIR) -> dict[str, Any]:
    frames_dir = resolve_frames_dir(dataset_dir)
    gt_path = dataset_dir / "mall_gt.mat"
    roi_path = dataset_dir / "perspective_roi.mat"

    gt_mat = sio.loadmat(gt_path)
    roi_mat = sio.loadmat(roi_path)

    frame_cell = gt_mat["frame"]
    counts_arr = gt_mat["count"].reshape(-1)
    n_ann = len(counts_arr)

    image_files = sorted(frames_dir.glob("*.jpg"))
    if not image_files:
        image_files = sorted(frames_dir.glob("seq_*.jpg"))

    dimensions: dict[str, int] = {}
    corrupted: list[str] = []
    hashes: dict[str, str] = {}
    duplicates: list[tuple[str, str]] = []
    invalid_coords = 0
    count_mismatches = 0
    zero_count_frames = 0
    per_frame_counts: list[int] = []

    for idx, img_path in enumerate(image_files):
        try:
            with Image.open(img_path) as im:
                im.verify()
            with Image.open(img_path) as im:
                w, h = im.size
                dim_key = f"{w}x{h}"
                dimensions[dim_key] = dimensions.get(dim_key, 0) + 1
            digest = hashlib.md5(img_path.read_bytes()).hexdigest()
            if digest in hashes:
                duplicates.append((hashes[digest], img_path.name))
            else:
                hashes[digest] = img_path.name
        except Exception:
            corrupted.append(img_path.name)
            w, h = 640, 480

        if idx < n_ann:
            pts = np.asarray(frame_cell[0, idx][0, 0][0], dtype=np.float32)
            if pts.ndim == 1 and pts.size == 0:
                pts = pts.reshape(0, 2)
            gt_cnt = int(counts_arr[idx])
            per_frame_counts.append(gt_cnt)
            if gt_cnt == 0:
                zero_count_frames += 1
            if len(pts) != gt_cnt:
                count_mismatches += 1
            if len(pts) > 0:
                bad_x = np.any((pts[:, 0] < 0) | (pts[:, 0] >= w))
                bad_y = np.any((pts[:, 1] < 0) | (pts[:, 1] >= h))
                if bad_x or bad_y:
                    invalid_coords += 1

    stats = {
        "dataset_path": str(dataset_dir),
        "frames_subdir": str(frames_dir),
        "total_images": len(image_files),
        "total_annotations": n_ann,
        "dimensions": dimensions,
        "corrupted_images": len(corrupted),
        "duplicate_images": len(duplicates),
        "count_mismatches": count_mismatches,
        "invalid_coordinate_frames": invalid_coords,
        "zero_count_frames": zero_count_frames,
        "min_count": int(min(per_frame_counts)) if per_frame_counts else 0,
        "max_count": int(max(per_frame_counts)) if per_frame_counts else 0,
        "mean_count": round(float(np.mean(per_frame_counts)), 3) if per_frame_counts else 0.0,
        "std_count": round(float(np.std(per_frame_counts)), 3) if per_frame_counts else 0.0,
        "total_annotated_heads": int(sum(per_frame_counts)),
        "first_frame": image_files[0].name if image_files else None,
        "last_frame": image_files[-1].name if image_files else None,
        "roi_keys": [k for k in roi_mat.keys() if not k.startswith("__")],
        "train_split_mean": round(float(np.mean(per_frame_counts[0:1400])), 3),
        "val_split_mean": round(float(np.mean(per_frame_counts[1420:1700])), 3),
        "test_split_mean": round(float(np.mean(per_frame_counts[1720:2000])), 3),
    }

    report_md = f"""# Mall Dataset Validation Report

- **Dataset Path:** `{stats['dataset_path']}`
- **Frames Subdirectory:** `{stats['frames_subdir']}`
- **Total JPEG Images:** {stats['total_images']} (`{stats['first_frame']}` .. `{stats['last_frame']}`)
- **Total Annotated Frames (`mall_gt.mat`):** {stats['total_annotations']}
- **Image Dimensions:** `{json.dumps(stats['dimensions'])}`
- **Corrupted Images:** {stats['corrupted_images']}
- **Duplicate Images (MD5):** {stats['duplicate_images']}
- **Annotation Count Mismatches (`len(points) != count`):** {stats['count_mismatches']}
- **Frames with Out-of-Bounds Coordinates:** {stats['invalid_coordinate_frames']}
- **Zero-Count Frames:** {stats['zero_count_frames']}

## Crowd Count Distribution
- **Total Annotated Head Points:** {stats['total_annotated_heads']}
- **Min / Max Count:** {stats['min_count']} / {stats['max_count']}
- **Overall Mean ± Std:** {stats['mean_count']} ± {stats['std_count']}
- **Split Means:**
  - Train (1–1400, 1,400 frames): {stats['train_split_mean']}
  - Val (1421–1700, 280 frames): {stats['val_split_mean']}
  - Test (1721–2000, 280 frames): {stats['test_split_mean']}
"""
    (REPORT_DIR / "DATASET_VALIDATION_REPORT.md").write_text(report_md, encoding="utf-8")
    return stats


if __name__ == "__main__":
    print(json.dumps(inspect_mall_dataset(), indent=2))
