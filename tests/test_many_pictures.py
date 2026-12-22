"""Core's reference encoders, handed more pictures than they have sockets.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_many_pictures.py

`creator/manypictures.py` calls core's own executors with a list. What that
rests on is core's and can move under it: the socket counts, the names of the
slots, the order an executor reads them in, and the body of the one encoder
written out here because it cannot be called with more than three. Each is held
to this core's.
"""

import asyncio
import importlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import layout  # noqa: E402
from harness import FAILURES, check, passed, skip  # noqa: E402

passed("any number of pictures reaches core's encoders, in order")

# ---- what is emitted ----------------------------------------------------------

many = layout.load("manypictures").manypictures


class Node:
    def __init__(self, graph, name, inputs):
        self.name, self.inputs, self.id = name, inputs, len(graph.nodes)

    def out(self, index):
        return [self.id, index]


class Graph:
    def __init__(self):
        self.nodes = []

    def node(self, name, **inputs):
        self.nodes.append(Node(self, name, inputs))
        return self.nodes[-1]


for name, (sockets, _) in many.CORE.items():
    for count, wanted in ((0, name), (sockets, name), (sockets + 1, "ContinuityManyPictures")):
        graph = Graph()
        got = many.emit(graph, name, [["p", i] for i in range(count)], clip=["c", 0], prompt="x")
        check(f"{name} with {count}", got.name, wanted)
    check(f"{name}: past the sockets, one link a picture and the wires stay wires",
          (len(graph.nodes) - 1, got.inputs["clip"], got.inputs["values"]),
          (sockets + 1, ["c", 0], '{"prompt": "x"}'))

# ---- against core ---------------------------------------------------------------

try:
    import torch
except Exception as exc:  # noqa: BLE001
    skip(f"torch not importable ({type(exc).__name__}: {exc})")

ROOT = os.path.dirname(layout.PY_ROOT)
PACKAGE = os.path.basename(ROOT)
COMFY = os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI"))
BASE = os.environ.get("COMFYUI_BASE", COMFY)
try:
    sys.path.insert(0, COMFY)
    sys.argv = ["main.py", "--base-directory", BASE]
    import nodes
    import server
    loop = asyncio.new_event_loop()
    try:
        from app.assets.manager import default_asset_manager
        server.PromptServer(loop, default_asset_manager())
    except (ImportError, TypeError):
        server.PromptServer(loop)
    asyncio.set_event_loop(loop)
    loop.run_until_complete(nodes.init_extra_nodes(init_custom_nodes=False))
    sys.path.insert(0, os.path.dirname(ROOT))
except Exception as exc:  # noqa: BLE001
    skip(f"ComfyUI not importable ({type(exc).__name__}: {exc})")

many = importlib.import_module(f"{PACKAGE}.creator.manypictures")
listed = importlib.import_module(f"{PACKAGE}.creator.manypicturesnode")


class Clip:
    """Keeps every picture it is shown, by the grey it is painted in."""

    def __init__(self):
        self.seen, self.texts, self.kw = [], [], []

    def tokenize(self, text, images=(), image_embeds=None, **kw):
        self.texts.append(text)
        self.kw.append({k: v for k, v in kw.items() if isinstance(v, str)})
        self.seen.append([round(float(i.mean()), 2) for i in images])
        return {"x": [[(0, 1.0)]]}

    def encode_from_tokens_scheduled(self, tokens, **_):
        return [[torch.zeros(1, 4, 8), {}]]


class VAE:
    def encode(self, pixels, **_):
        return torch.full((1, 16, 1, pixels.shape[-3] // 8, pixels.shape[-2] // 8),
                          round(float(pixels.mean()), 2))


def pictures(count):
    return [torch.full((1, 64, 96 if n % 2 else 64, 3), (n + 1) / 100) for n in range(count)]


GREYS = [round((n + 1) / 100, 2) for n in range(40)]
WANTED = [name for name in many.CORE if name in nodes.NODE_CLASS_MAPPINGS]


def slots_of(name):
    """The image inputs core's node declares, by the names a graph uses."""
    schema = nodes.NODE_CLASS_MAPPINGS[name].GET_SCHEMA()
    out = []
    for given in schema.inputs:
        template = getattr(given, "template", None)
        if template is not None:
            out += [f"{given.id}.{slot}" for slot in template.names]
        elif given.id.startswith("image") and given.id[5:].isdigit():
            out.append(given.id)
    return out


for name in WANTED:
    have = slots_of(name)
    used = [many.slot_name(name, n) for n in range(1, many.CORE[name][0] + 1)]
    check(f"{name}: every socket used is one core declares",
          [slot for slot in used if slot not in have], [])
    check(f"{name}: and none after the last is left out", have[-1], used[-1])

chain = None
for picture in pictures(3):
    chain = listed.ContinuityPictureList.execute(picture, chain).args[0]
check("the list node keeps each picture at its own size",
      [tuple(p.shape[1:3]) for p in chain], [(64, 64), (64, 96), (64, 64)])

# The encoder written out here: the same tokens, text and latents as core's for
# as many as core takes.
if "TextEncodeQwenImageEditPlus" in WANTED:
    big = [torch.rand(1, 700, 1100, 3), torch.rand(1, 300, 200, 3), torch.rand(1, 1024, 1024, 3)]
    ours, theirs = Clip(), Clip()
    own = many.encode("TextEncodeQwenImageEditPlus", {"prompt": "swap"}, big, clip=ours, vae=VAE())[0]
    core = nodes.NODE_CLASS_MAPPINGS["TextEncodeQwenImageEditPlus"].execute(
        theirs, "swap", vae=VAE(), image1=big[0], image2=big[1], image3=big[2]).args[0]
    check("the Qwen edit encode is core's, words and pictures",
          (ours.texts, ours.kw, ours.seen), (theirs.texts, theirs.kw, theirs.seen))
    check("...and latents", [tuple(l.shape) for l in own[0][1]["reference_latents"]],
          [tuple(l.shape) for l in core[0][1]["reference_latents"]])

VALUES = {
    "TextEncodeQwenImageEditPlus": {"prompt": "x"},
    "TextEncodeQwenImage21": {"prompt": "x", "negative_prompt": "", "resolution": 1024},
    "MiniMaxH3ImageConditioning": {"prompt": "x", "width": 1024, "height": 1024},
    "TextEncodeMOSSImageEdit": {"prompt": "x", "edit_format": "ai-toolkit", "image_strength": 1.0},
}
for name, values in VALUES.items():
    if name not in WANTED:
        continue
    count = 40
    clip = Clip()
    out = listed.ContinuityManyPictures.execute(name, __import__("json").dumps(values),
                                                pictures(count), clip=clip, vae=VAE())
    check(f"{name}: forty pictures are read, in order", clip.seen[0], GREYS[:count])
    refs = out.args[0][0][1].get("reference_latents")
    if refs is not None:
        check(f"{name}: ...and attached, in order",
              [round(float(r.mean()), 2) for r in refs], GREYS[:count])
