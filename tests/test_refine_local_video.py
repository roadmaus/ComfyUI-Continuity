"""A clip reaches the model in ComfyUI: core's own Qwen3.5 tokenizer, our prompt.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_refine_local_video.py

The prompt is written here and the frames are put in by core, where it finds a
placeholder for each. One that is missing is no error: the model would caption a
clip it was never shown. So the tokens are counted, with no weights loaded.
"""

import os
import sys

import layout
from harness import check, passed, skip

sys.path.insert(0, os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI")))
try:
    import torch
    from comfy.text_encoders import qwen35, qwen3vl
except Exception as exc:  # noqa: BLE001
    skip(f"ComfyUI not importable ({type(exc).__name__}: {exc})")
if not hasattr(qwen35.Qwen35ImageTokenizer, "video_embeds"):
    skip("this ComfyUI has no video input for Qwen3.5")

pkg = layout.load("prompting", "refine_local")
local = pkg.refine_local
held = {}


class Clip:
    def __init__(self, tokenizer):
        self.tokenizer = tokenizer

    def tokenize(self, text, **options):
        held["tokens"] = self.tokenizer.tokenize_with_weights(text, **options)
        return held["tokens"]

    def generate(self, tokens, **_):
        return [1]

    def decode(self, _):
        return "A woman waits."


clip = Clip(qwen35.tokenizer("qwen35_2b")())
local.load = lambda name, device="": clip
local.release = lambda: None
frames = torch.linspace(0, 1, 107)[:, None, None, None].expand(107, 64, 96, 3)
check("Qwen3.5 is shown video", local.sees_video("qwen"), True)
reply = local.chat("qwen", "", "Write.", [torch.zeros(1, 32, 32, 3)], prefill="", reasoning=False, max_tokens=500, videos=[frames])
row = [token[0] for token in next(iter(held["tokens"].values()))[0]]
seen = [token for token in row if isinstance(token, dict)]
check("the picture first, then the whole clip two frames a second, in pairs", [one["type"] for one in seen], ["image"] + ["video"] * 4)
check("from its first frame to its last", [round(float(at), 2) for at in (seen[1]["data"][0].max(), seen[-1]["data"][-1].max())], [0.0, 1.0])
inner = clip.tokenizer
check("no placeholder is left without a frame", [token for token in row if not isinstance(token, dict) and token in (inner.image_token_id, inner.video_token_id)], [])
check("and it is answered", reply, "A woman waits.")
clip = Clip(qwen3vl.Qwen3VLTokenizer.__new__(qwen3vl.Qwen3VLTokenizer))
check("Qwen3-VL in ComfyUI is not, and gets frames", local.sees_video("qwen"), False)

passed("a clip is watched by the model in ComfyUI")
