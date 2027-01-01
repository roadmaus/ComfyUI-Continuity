"""The installed MAGI-2 pack against what Continuity assumes of it.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_magi2_contract.py

Needs the pack in that ComfyUI's `custom_nodes`, and no weights and no card.
Skipped without it, so a machine with the pack is the only one where this says
anything: run it there after every update of the pack.
"""

import asyncio
import glob
import importlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKAGE = os.path.basename(ROOT)
COMFY = os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI"))

from harness import FAILURES, check, passed, skip


def installed():
    for path in glob.glob(os.path.join(COMFY, "custom_nodes", "*", "pyproject.toml")):
        with open(path, encoding="utf-8", errors="replace") as handle:
            if "comfyui-magi2-mamad" in handle.read().lower():
                return os.path.dirname(path)
    return None


where = installed()
if where is None:
    skip("the ComfyUI-MAGI2-Mamad pack is not installed")

sys.path.insert(0, COMFY)
sys.argv = ["main.py", "--cpu"]
import nodes
import server

loop = asyncio.new_event_loop()
asyncio.set_event_loop(loop)
if getattr(server.PromptServer, "instance", None) is None:
    try:
        from app.assets.manager import default_asset_manager
        server.PromptServer(loop, default_asset_manager())
    except (ImportError, TypeError):
        server.PromptServer(loop)
loop.run_until_complete(nodes.load_custom_node(where))

sys.path.insert(0, os.path.dirname(ROOT))
importlib.import_module(PACKAGE)
family = f"{PACKAGE}.creator.families.magi2"
pack = importlib.import_module(f"{family}.pack")
declare = importlib.import_module(f"{family}.declare")
canvas = importlib.import_module(f"{PACKAGE}.creator.canvas")

check("the pack is accepted", pack.status()["reason"], "")
check("the default quality is one it offers",
      "balanced" in pack.options(pack.FOR_KSAMPLER, "quality"), True)

make = nodes.NODE_CLASS_MAPPINGS[pack.EMPTY_LATENT]
counts = canvas.legal_frame_counts(declare.RULES)


class FlatVAE:
    """Enough of a VAE for an end picture: one grey latent frame."""

    def encode(self, pixels):
        import torch
        return torch.zeros(1, 48, 1, pixels.shape[1] // 16, pixels.shape[2] // 16)


def decoded(frames, **ends):
    import torch

    inputs = {**pack.defaults(pack.EMPTY_LATENT), "width": 64, "height": 64,
              "fps": 25.0, "frames": frames,
              **{name: torch.zeros(1, 64, 64, 3) for name in ends}}
    if ends:
        inputs["vae"] = FlatVAE()
    latent = getattr(make(), make.FUNCTION)(**inputs)[0]
    return 4 * latent["samples"].unbind()[0].shape[2] - 3


for ends in ({}, {"first_frame": 1}, {"last_frame": 1}, {"first_frame": 1, "last_frame": 1}):
    lead, tail = declare.padding("first_frame" in ends, "last_frame" in ends)
    for frames in (counts[5], 123, 248 + 3, counts[-2]):
        try:
            got = decoded(frames, **ends) - frames
        except Exception as exc:  # noqa: BLE001 — say which, and go on
            FAILURES.append(f"{sorted(ends) or 'no ends'} at {frames}: {type(exc).__name__}: {exc}")
            break
        check(f"{sorted(ends) or 'no ends'} at {frames}: padding", got, lead + tail)

passed("the installed MAGI-2 pack is the one Continuity calls")
