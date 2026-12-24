"""The scene trainer can take a gradient step where the queue runs it.

    <comfy-venv>/bin/python3 tests/test_splat_train.py

ComfyUI executes every node under `torch.inference_mode()`, in which
`loss.backward()` raises. gsplat and CUDA are stood in for, by a rasterizer
that is differentiable and nothing else and by the CPU, so what is held is
that `_train` learns from inside inference mode and leaves it as it was.

Skips itself if torch is not installed.
"""

import sys
import types
from unittest import mock

import numpy as np

try:
    import torch
except ImportError as exc:
    print(f"skipped: {exc}")
    sys.exit(0)

import layout

splat = layout.load("outputs", "splat").splat

from harness import check, passed


def rasterization(means, quats, scales, opacities, colors, width, height, **_):
    touch = (means.sum() + quats.sum() + scales.sum() + colors[:, 1:].sum()) * 1e-6
    shade = (opacities[:, None] * (0.5 + splat.SH_C0 * colors[:, 0])).mean(0)
    return (shade + touch).expand(1, height, width, 3), None, {}


class MCMCStrategy:
    def __init__(self, **_):
        pass

    def check_sanity(self, params, optimizers):
        pass

    def initialize_state(self):
        return {}

    def step_post_backward(self, params, optimizers, state, step, info, lr):
        pass


gsplat = types.ModuleType("gsplat")
gsplat.rasterization = rasterization
gsplat.strategy = types.ModuleType("gsplat.strategy")
gsplat.strategy.MCMCStrategy = MCMCStrategy

n, views, size = 8, 4, 16
points = np.random.default_rng(0).normal(size=(n, 3)).astype(np.float32)
rgb = np.full((n, 3), 0.2, dtype=np.float32)
images = np.full((views, size, size, 3), 200, dtype=np.uint8)
poses = np.tile(np.eye(4, dtype=np.float32), (views, 1, 1))
Ks = np.tile(np.eye(3, dtype=np.float32), (views, 1, 1))

with mock.patch.dict(sys.modules, {"gsplat": gsplat, "gsplat.strategy": gsplat.strategy}), \
        mock.patch.object(splat, "TRAIN_DEVICE", "cpu"), \
        mock.patch.object(splat, "_interrupted", lambda: None), \
        torch.inference_mode():
    arrays, psnr = splat._train(points, rgb, np.full(n, 0.01, dtype=np.float32), images, poses, Ks, 1.0,
                                {"steps": 30, "cap": 100}, {"seed": 0, "token": None}, lambda fraction: None)
    check("inference mode is back on afterwards", torch.is_inference_mode_enabled(), True)

    # Photographs of two shapes, one of them taken a stop darker.
    mixed = [np.full((16, 16, 3), 200, dtype=np.uint8), np.full((12, 20, 3), 100, dtype=np.uint8)] * 2
    _, plain = splat._train(points, rgb, np.full(n, 0.01, dtype=np.float32), mixed, poses, Ks, 1.0,
                                 {"steps": 200, "cap": 100}, {"seed": 0, "token": None}, lambda fraction: None)
    mixed_arrays, tinted = splat._train(points, rgb, np.full(n, 0.01, dtype=np.float32), mixed, poses, Ks, 1.0,
                                  {"steps": 200, "cap": 100}, {"seed": 0, "token": None}, lambda fraction: None, True)

    # Watched: what the stage is told, and that the snapshot is all there.
    told = []
    with mock.patch.object(splat, "_say", lambda token, stage, **extra: told.append(extra)):
        splat._train(points, rgb, np.full(n, 0.01, dtype=np.float32), images, poses, Ks, 1.0,
                     {"steps": 30, "cap": 100}, {"seed": 0, "token": "tok"}, lambda fraction: None)

check("the first step and the last are shown", [line["step"] for line in told], [1, 30])
check("with the view it learned from, both ways", all(line["live"] and line["photo"] and line["picture"]
      and 0 <= line["view"] < views for line in told), True)
check("and every gaussian there is", len(splat.splatlive.get("tok", "splat")[0]), n * 32)

check("every gaussian comes back", [a.shape for a in arrays],
      [(n, 3), (n, 3), (n, 4), (n, 1), (n, 16, 3)])
check("training moved the colour toward the frames",
      float(arrays[4][:, 0].mean()) > (0.2 - 0.5) / splat.SH_C0, True)

check("views of different shapes train together", len(mixed_arrays[0]), n)
check("a view's own exposure is not left to the scene", tinted > plain + 1, True)

passed("splat trainer under inference mode")
