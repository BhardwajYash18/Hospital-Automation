"""Ground-truth density map generation from head-point coordinates with 1/8 downsampling."""

from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter


def generate_density_map(
    points: np.ndarray,
    img_height: int = 480,
    img_width: int = 640,
    downsample: int = 8,
    sigma: float = 8.0,
) -> np.ndarray:
    """
    Generate a 2D density map at (img_height // downsample, img_width // downsample)
    with exact head-count integral preservation.
    """
    out_h = img_height // downsample
    out_w = img_width // downsample
    density = np.zeros((out_h, out_w), dtype=np.float32)

    if points is None or len(points) == 0:
        return density

    pts = np.asarray(points, dtype=np.float32)
    if pts.ndim == 1:
        pts = pts.reshape(-1, 2)

    scaled_sigma = sigma / float(downsample)
    for x, y in pts:
        ix = min(max(int(round(x / downsample)), 0), out_w - 1)
        iy = min(max(int(round(y / downsample)), 0), out_h - 1)
        # Accumulate per-head impulse and apply Gaussian blur per-frame, preserving exact sum
        single = np.zeros((out_h, out_w), dtype=np.float32)
        single[iy, ix] = 1.0
        blurred = gaussian_filter(single, sigma=scaled_sigma, mode="constant")
        s = float(blurred.sum())
        if s > 0:
            blurred *= 1.0 / s
        density += blurred

    return density
