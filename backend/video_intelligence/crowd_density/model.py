"""CSRNet Crowd-Counting Architecture with local VGG16-BN backbone loading."""

from __future__ import annotations

from pathlib import Path

import torch
import torch.nn as nn
from torchvision import models

DEFAULT_VGG16_BN_PATH = Path(r"C:\Users\prith\.cache\torch\hub\checkpoints\vgg16_bn-6c64b313.pth")


def _make_layers(cfg: list[int | str], in_channels: int = 3, batch_norm: bool = False, dilation: bool = False) -> nn.Sequential:
    d_rate = 2 if dilation else 1
    layers: list[nn.Module] = []
    for v in cfg:
        if v == "M":
            layers.append(nn.MaxPool2d(kernel_size=2, stride=2))
        else:
            v_int = int(v)
            conv2d = nn.Conv2d(in_channels, v_int, kernel_size=3, padding=d_rate, dilation=d_rate)
            if batch_norm:
                layers.extend([conv2d, nn.BatchNorm2d(v_int), nn.ReLU(inplace=True)])
            else:
                layers.extend([conv2d, nn.ReLU(inplace=True)])
            in_channels = v_int
    return nn.Sequential(*layers)


class CSRNet(nn.Module):
    """
    CSRNet (VGG16-BN frontend up to conv4_3 + 6 dilated conv backend layers + positive density head).
    Output resolution is 1/8 of input spatial size.
    """

    def __init__(self, vgg16_bn_path: str | Path | None = DEFAULT_VGG16_BN_PATH) -> None:
        super().__init__()
        self.frontend_feat: list[int | str] = [64, 64, "M", 128, 128, "M", 256, 256, 256, "M", 512, 512, 512]
        self.backend_feat: list[int | str] = [512, 512, 512, 256, 128, 64]

        self.frontend = _make_layers(self.frontend_feat, in_channels=3, batch_norm=True, dilation=False)
        self.backend = _make_layers(self.backend_feat, in_channels=512, batch_norm=False, dilation=True)
        self.output_layer = nn.Sequential(
            nn.Conv2d(64, 1, kernel_size=1),
            nn.ReLU(inplace=True),
        )
        self._initialize_weights()
        if vgg16_bn_path is not None and Path(vgg16_bn_path).exists():
            self.load_vgg16_bn_frontend(vgg16_bn_path)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.frontend(x)
        x = self.backend(x)
        x = self.output_layer(x)
        return x

    def load_vgg16_bn_frontend(self, ckpt_path: str | Path) -> int:
        """Load matching frontend parameters from local vgg16_bn-6c64b313.pth without downloading."""
        vgg = models.vgg16_bn(weights=None)
        state_dict = torch.load(ckpt_path, map_location="cpu", weights_only=True)
        vgg.load_state_dict(state_dict)

        src_state = vgg.features.state_dict()
        dst_state = self.frontend.state_dict()
        matched = 0
        for k, v in dst_state.items():
            if k in src_state and src_state[k].shape == v.shape:
                dst_state[k] = src_state[k]
                matched += 1
        self.frontend.load_state_dict(dst_state)
        return matched

    def _initialize_weights(self) -> None:
        for m in self.backend.modules():
            if isinstance(m, nn.Conv2d):
                nn.init.normal_(m.weight, std=0.01)
                if m.bias is not None:
                    nn.init.constant_(m.bias, 0.0)
        for m in self.output_layer.modules():
            if isinstance(m, nn.Conv2d):
                nn.init.normal_(m.weight, std=0.01)
                if m.bias is not None:
                    nn.init.constant_(m.bias, 0.0)
