"""The character swap's graph, and the node that puts a file on a reel.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_swap_graph.py

No weights: the graph is held to its order, its files and its row, and to one
golden, and is put through ComfyUI's own prompt validation. The source node is
run for real, on small clips written here, through to the file the save node
writes, so what is not covered is the sampling in between.

Skips itself with a message if ComfyUI cannot be imported.
"""

import asyncio
import importlib
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKAGE = os.path.basename(ROOT)

COMFY = os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI"))
BASE = os.environ.get("COMFYUI_BASE", COMFY)


def _boot():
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


try:
    _boot()
except Exception as exc:  # noqa: BLE001
    print(f"skipped: ComfyUI not importable ({type(exc).__name__}: {exc})")
    sys.exit(0)

importlib.import_module(PACKAGE)
swap = importlib.import_module(f"{PACKAGE}.creator.families.h3.swap")
swappass = importlib.import_module(f"{PACKAGE}.creator.families.h3.swappass")
spill = importlib.import_module(f"{PACKAGE}.creator.spill")
mux = importlib.import_module(f"{PACKAGE}.creator.mux")
settings = importlib.import_module(f"{PACKAGE}.creator.settings")

from fractions import Fraction  # noqa: E402

import av  # noqa: E402
import folder_paths  # noqa: E402
import numpy as np  # noqa: E402

import goldens  # noqa: E402
from harness import FAILURES, check, passed  # noqa: E402

passed("the swap is the guide pass over a file, on its recipe's row, with the clip's own sound")
settings.load = lambda: dict(settings.DEFAULTS)

# Not the recipe's numbers, and odd on purpose: what is checked is that the
# recipe's row reaches the sampler, whatever it says.
STAND_IN = {"steps": 8, "cfg": 1.25, "sampler_name": "heun", "scheduler": "beta",
            "shift_video": 7.5, "shift_audio": 2.5}
MEASURED = {**swap.RECIPES[0], "row": STAND_IN, "distill_strength": 0.77}

LORA = "minimax_h3_character_swap_v1.1_ref2va_fro.safetensors"
DISTILL = "minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors"
MODELS = {"fl2va": "fl2va.safetensors", "ref2va": "ref2va.safetensors",
          "clip": "te.safetensors", "vae": "vae.safetensors", "audio_vae": "avae.safetensors"}


def build(**changes):
    asked = {"recipe": MEASURED, "lora": LORA, "strength": 0.9,
             "distill": {"name": DISTILL, "strength": 0.77, "fallback": False},
             "prompt": "body_swap: x", "clip": "walk.mp4", "span": (1.0, 6.0),
             "canvas": (1344, 768), "picture": "anna.png", "models": MODELS, "accel": None,
             "seed": 11, "filename_prefix": "continuity/swapped/walk_anna"}
    return swappass.build(**{**asked, **changes})


def by_class(graph):
    return {node["class_type"]: node["inputs"] for node in graph.values()}


def refusal(run):
    try:
        run()
    except ValueError as problem:
        return str(problem)
    return ""


# --- the graph ------------------------------------------------------------------

graph = build()
goldens.compare("swap", graph, FAILURES)
kinds = by_class(graph)
name = {node["class_type"]: node_id for node_id, node in graph.items()}
check("node ids are not a canvas node's", [i for i in graph if i.isdigit()], [])
check("only the files a swap opens are loaded",
      sorted(v for n in graph.values() for k, v in n["inputs"].items()
             if k in ("unet_name", "clip_name", "vae_name")),
      ["ref2va.safetensors", "te.safetensors", "vae.safetensors"])
check("the distill goes on first, then the swap", json.loads(kinds["MiniMaxH3GuideModel"]["loras"]),
      [{"name": DISTILL, "strength": 0.77}, {"name": LORA, "strength": 0.9}])
check("the shift sits behind the LoRAs, at the recipe's values", kinds["MiniMaxH3SigmaShift"],
      {"model": [name["MiniMaxH3GuideModel"], 0], "shift_video": 7.5, "shift_audio": 2.5})
guide = kinds["MiniMaxH3GuidePass"]
check("the pass samples on the recipe's row",
      {k: guide[k] for k in ("steps", "cfg", "sampler_name", "scheduler")},
      {k: STAND_IN[k] for k in ("steps", "cfg", "sampler_name", "scheduler")})
check("with the picture, the words and the seed",
      (guide["picture"], guide["prompt"], guide["seed"]), ("anna.png", "body_swap: x", 11))
check("over the clip", guide["reel"], [name["ContinuitySwapSource"], 0])
check("...cut to the span, at the canvas", kinds["ContinuitySwapSource"],
      {"filename": "walk.mp4", "start": 1.0, "end": 6.0, "width": 1344, "height": 768})
check("and saves what comes back, on its own shelf",
      (kinds["MiniMaxH3Save"]["reel"], kinds["MiniMaxH3Save"]["filename_prefix"]),
      ([name["MiniMaxH3GuidePass"], 0], "continuity/swapped/walk_anna"))

# No accelerator pack is installed under the suites, so its own refusal is the
# evidence that the machine's row was read.
check("the machine's half of the row reaches it",
      "SageAttention" in refusal(lambda: build(accel={"attention": "sage"})), True)
check("Raylight is refused as the guide pass refuses it",
      refusal(lambda: build(models={**MODELS, "backend": "raylight"})), swappass.render.NO_RAYLIGHT)
check("no Ref2VA checkpoint is said before anything is queued",
      "ref2va checkpoint" in refusal(lambda: build(models={**MODELS, "ref2va": ""})), True)
owing = {**MEASURED, "row": {**STAND_IN, "scheduler": swap.PHASE_0}}
check("a row phase 0 has not filled in never reaches a sampler",
      "row.scheduler" in refusal(lambda: build(recipe=owing)), True)

# ComfyUI's own reading of it, on a machine whose lists do not spell the files
# as this pack does: Windows, where they come with backslashes.
real = folder_paths.get_filename_list
folder_paths.get_filename_list = lambda folder: ["h3\\ref2va.safetensors", *real(folder)]
import execution  # noqa: E402
import nodes  # noqa: E402

loop = asyncio.new_event_loop()
pack = loop.run_until_complete(importlib.import_module(PACKAGE).comfy_entrypoint())
for node in loop.run_until_complete(pack.get_node_list()):
    nodes.NODE_CLASS_MAPPINGS.setdefault(node.define_schema().node_id, node)
foreign = build(models={**MODELS, "ref2va": "h3/ref2va.safetensors"})
bare = loop.run_until_complete(execution.validate_prompt("bare", foreign, None))
wrapped = swappass.queued(foreign)
valid = loop.run_until_complete(execution.validate_prompt("swap", wrapped, None))
folder_paths.get_filename_list = real
check("the loaders on the queue by themselves would be refused", bare[0], False)
jobs = importlib.import_module(f"{PACKAGE}.creator.jobs")
check("...and the refusal says by whom and over which file",
      ("UNETLoader" in jobs.refusal(bare), "h3/ref2va.safetensors" in jobs.refusal(bare)), (True, True))
check("inside the swap's own node ComfyUI queues them", (valid[0], valid[1], valid[3]), (True, None, {}))
(only,) = wrapped.values()
queue = execution.PromptQueue(swappass.PromptServer.instance)
swappass.PromptServer.instance.prompt_queue = queue
opened = swappass.ContinuitySwap.execute(**only["inputs"])
check("ComfyUI is asked to unload the models once it is over", queue.get_flags(), {"unload_models": True})
check("the node opens into the graph, whole", opened.expand, json.loads(json.dumps(foreign)))
check("...and waits for the file", [foreign[key]["class_type"] for key, _ in opened.args], ["MiniMaxH3Save"])

# --- names ----------------------------------------------------------------------

check("the file is named for the clip and who is in it",
      swappass.prefix("H3_00012_.mp4 [output]", "anna"), "continuity/swapped/H3_00012_anna")
check("folders and awkward characters are left behind",
      swappass.prefix("a\\b/my: clip.%year%.mov", "../An na?"), "continuity/swapped/my__clip._year_An_na")
check("an empty name still names something", swappass.prefix("...", ""), "continuity/swapped/clip_swap")

# --- a file on a reel -----------------------------------------------------------


def clip(path, size, rate, frames, sound=True, turn=None):
    """Grey that brightens a step a frame, with a red left edge; a tone beside it."""
    width, height = size
    with av.open(path, "w") as out:
        video = out.add_stream("libx264", rate=rate)
        context = video.codec_context
        context.width, context.height, context.pix_fmt = width, height, "yuv444p"
        context.options = {"crf": "1"}
        if turn is not None:
            video.set_display_rotation(turn)
        tone = out.add_stream("aac", rate=48000) if sound else None
        for index in range(frames):
            picture = np.full((height, width, 3), 20 + index * 200 // frames, np.uint8)
            picture[:, :width // 8] = (250, 0, 0)
            frame = av.VideoFrame.from_ndarray(picture, format="rgb24")
            frame.pts, frame.time_base = index, Fraction(1, rate)
            for packet in video.encode(frame):
                out.mux(packet)
        for packet in video.encode():
            out.mux(packet)
        if sound:
            count = 48000 * frames // rate
            wave = (0.4 * np.sin(np.arange(count) * 2 * np.pi * 440 / 48000)).astype(np.float32)
            for start in range(0, count - 1023, 1024):
                block = av.AudioFrame.from_ndarray(np.stack([wave[start:start + 1024]] * 2),
                                                   format="fltp", layout="stereo")
                block.sample_rate, block.pts = 48000, start
                for packet in tone.encode(block):
                    out.mux(packet)
            for packet in tone.encode():
                out.mux(packet)


def read(filename, start, end, size):
    reel = swappass.ContinuitySwapSource.execute(filename, start, end, *size).args[0]
    (part,) = reel
    return part["pass"], np.array(spill.open_frames(part["pass"]))


with tempfile.TemporaryDirectory() as work:
    folder_paths.set_input_directory(work)
    folder_paths.set_temp_directory(work)
    folder_paths.set_output_directory(os.path.join(work, "out"))

    clip(os.path.join(work, "odd.mp4"), (322, 182), 24, 48)
    spec, frames = read("odd.mp4", 0.0, 0.0, (320, 160))
    check("an odd size is cut to the canvas, and every frame is there",
          (frames.shape, spec["fps"]), ((48, 160, 320, 3), 24.0))
    check("the sound comes along, as long as the picture",
          abs(spec["samples"] / spec["rate"] - 2.0) < 0.05, True)

    # 322x182 on a square canvas: covered and cut about the middle, so the red
    # edge (the left eighth) is outside. Stretching would have kept it.
    _, frames = read("odd.mp4", 0.0, 0.0, (160, 160))
    check("it is cropped, never stretched", int(frames[0, :, 0, 0].max()) < 100, True)

    clip(os.path.join(work, "fast.mp4"), (320, 192), 30, 60)
    spec, frames = read("fast.mp4", 0.0, 0.0, (320, 192))
    check("30 fps becomes 24 over the same two seconds", len(frames), 48)

    spec, cut = read("fast.mp4", 0.5, 1.5, (320, 192))
    check("a trim is the span asked for", (len(cut), abs(spec["samples"] / spec["rate"] - 1.0) < 0.05),
          (24, True))
    check("...from where it starts", abs(int(cut[0, 90, 200, 0]) - int(frames[12, 90, 200, 0])) <= 4, True)

    clip(os.path.join(work, "phone.mp4"), (320, 192), 24, 24, turn=-90)
    _, frames = read("phone.mp4", 0.0, 0.0, (192, 320))
    # The red stripe was the left edge as stored; upright, it runs along one end.
    check("a phone's clip comes out upright",
          (frames.shape[1:3], bool((frames[0, 5, :, 0] > 180).all() or (frames[0, -5, :, 0] > 180).all())),
          ((320, 192), True))

    clip(os.path.join(work, "mute.mp4"), (320, 192), 24, 24, sound=False)
    spec, frames = read("mute.mp4", 0.0, 0.0, (320, 192))
    check("a clip with no sound has none", (len(frames), "audio_path" in spec), (24, False))

    clip(os.path.join(work, "long.mp4"), (64, 64), 24, 380, sound=False)
    check("a span past the model's length stops there", len(read("long.mp4", 0.0, 0.0, (64, 64))[1]), 362)

    before = swappass.ContinuitySwapSource.fingerprint_inputs("mute.mp4", 0.0, 0.0, 320, 192)
    clip(os.path.join(work, "mute.mp4"), (320, 192), 24, 30, sound=False)
    check("a file replaced under its name is read again",
          before == swappass.ContinuitySwapSource.fingerprint_inputs("mute.mp4", 0.0, 0.0, 320, 192), False)

    # What the pass does to the reel, less the sampling: new pictures over the
    # same sound (`spill.rewrite`), then the file.
    import torch  # noqa: E402

    spec, frames = read("odd.mp4", 0.0, 0.0, (320, 160))
    swapped = spill.rewrite(spec, iter([torch.zeros(48, 160, 320, 3)]))
    path = os.path.join(work, "swapped.mp4")
    mux.write(path, [{"pass": swapped}], fps=24.0, crf=10)
    with av.open(path) as container:
        heard = np.concatenate([f.to_ndarray() for f in container.decode(audio=0)], axis=1)
    check("the finished file has the clip's own sound", bool(np.abs(heard).max() > 0.2), True)
