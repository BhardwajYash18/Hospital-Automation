"""Mall Crowd-Counting Dataset Loader with strict 1-1400 / 1421-1700 / 1721-2000 split."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import numpy as np
import scipy.io as sio
import torch
from PIL import Image
from torch.utils.data import Dataset
from torchvision import transforms

from video_intelligence.crowd_density.density_map import generate_density_map

SplitName = Literal["train", "val", "test"]

SPLIT_RANGES: dict[SplitName, tuple[int, int]] = {
    "train": (1, 1400),
    "val": (1421, 1700),
    "test": (1721, 2000),
}


def resolve_frames_dir(dataset_dir: Path) -> Path:
    nested = dataset_dir / "frames" / "frames"
    if nested.exists() and any(nested.glob("*.jpg")):
        return nested
    return dataset_dir / "frames"


class MallCrowdDataset(Dataset):
    """PyTorch Dataset for Mall crowd-counting with 1/8-resolution density maps."""

    def __init__(
        self,
        dataset_dir: str | Path = r"C:\Users\prith\Downloads\archive (1)",
        split: SplitName = "train",
        sigma: float = 8.0,
        augment: bool = False,
    ) -> None:
        self.dataset_dir = Path(dataset_dir)
        self.frames_dir = resolve_frames_dir(self.dataset_dir)
        self.split = split
        self.sigma = sigma
        self.augment = augment and (split == "train")

        gt_mat = sio.loadmat(self.dataset_dir / "mall_gt.mat")
        self.frame_cell = gt_mat["frame"]
        self.counts = gt_mat["count"].reshape(-1)

        start_idx, end_idx = SPLIT_RANGES[split]
        self.indices = list(range(start_idx, end_idx + 1))  # 1-based frame IDs

        self.normalize = transforms.Compose([
            transforms.ToTensor(),
            transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
        ])

    def __len__(self) -> int:
        return len(self.indices)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor, float, str]:
        frame_num = self.indices[idx]
        fname = f"seq_{frame_num:06d}.jpg"
        img_path = self.frames_dir / fname
        img = Image.open(img_path).convert("RGB")
        w, h = img.size

        pts = np.asarray(self.frame_cell[0, frame_num - 1][0, 0][0], dtype=np.float32)
        if pts.ndim == 1 and pts.size == 0:
            pts = pts.reshape(0, 2)
        gt_count = float(self.counts[frame_num - 1])

        if self.augment and np.random.rand() < 0.5:
            img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            if len(pts) > 0:
                pts = pts.copy()
                pts[:, 0] = (w - 1) - pts[:, 0]

        density = generate_density_map(pts, img_height=h, img_width=w, downsample=8, sigma=self.sigma)
        img_t = self.normalize(img)
        den_t = torch.from_numpy(density).unsqueeze(0)  # [1, H/8, W/8]
        return img_t, den_t, gt_count, fname
