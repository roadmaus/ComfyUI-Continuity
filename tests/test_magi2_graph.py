"""What a MAGI-2 piece expands into, and what our two nodes hand the pack's.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_magi2_graph.py

The pack's nodes are stand-ins (`magi2_fakes.py`): a graph is built off their
declared inputs and none is run.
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
        # Core 2026-09 hands the server an asset manager; older cores take none.
        from app.assets.manager import default_asset_manager
        server.PromptServer(loop, default_asset_manager())
    except (ImportError, TypeError):
        server.PromptServer(loop)
    asyncio.set_event_loop(loop)
    loop.run_until_complete(nodes.init_extra_nodes(init_custom_nodes=False))

    sys.path.insert(0, os.path.dirname(ROOT))
    return nodes


try:
    comfy_nodes = _boot()
except Exception as exc:  # noqa: BLE001
    print(f"skipped: ComfyUI not importable ({type(exc).__name__}: {exc})")
    sys.exit(0)

importlib.import_module(PACKAGE)
creator = f"{PACKAGE}.creator"
cn = importlib.import_module(f"{creator}.creator_node")
media = importlib.import_module(f"{creator}.media")
settings = importlib.import_module(f"{creator}.settings")
pack = importlib.import_module(f"{creator}.families.magi2.pack")
segment_mod = importlib.import_module(f"{creator}.families.magi2.segment")

import magi2_fakes
from goldens import compare
from harness import FAILURES, check, passed

comfy_nodes.NODE_CLASS_MAPPINGS.update(magi2_fakes.nodes())
pack.missing_sound_file = lambda: None
settings.load = lambda: dict(settings.DEFAULTS)
real_size, real_resolve = media.image_size, media.resolve
media.image_size = lambda filename, crop=None: (1920, 1080)
media.resolve = lambda filename: f"/input/{filename}"

MODELS = {"dit": "magi2_qtip_15_mix.safetensors", "clip": "qwen3.5_27b_w4a8_int.safetensors",
          "vae": "wan2.2_vae.safetensors"}


def with_id(run):
    from comfy_api.latest import io as comfy_io

    holder = comfy_io.HiddenHolder(
        unique_id="7", prompt=None, extra_pnginfo=None, dynprompt=None,
        auth_token_comfy_org=None, api_key_comfy_org=None)
    nodes = (cn.MiniMaxH3Creator, segment_mod.ContinuityMAGI2Segment)
    before = [node.hidden for node in nodes]
    for node in nodes:
        node.hidden = holder
    try:
        return run()
    finally:
        for node, was in zip(nodes, before):
            node.hidden = was


def graph_of(segments, **fields):
    data = json.dumps({"version": 2, "family": "magi2", "prompt": "", "aspect": "16:9",
                       "short_edge": 512, "models": MODELS, **fields,
                       "segments": [{"prompt": "a red room", "duration_s": 5, **s} for s in segments]})
    return with_id(lambda: cn.MiniMaxH3Creator.execute(
        creator_data=data, seed=100, steps=20, cfg=4.0,
        sampler_name="res_multistep", scheduler="beta")).expand


def by_class(graph):
    out = {}
    for node_id, node in graph.items():
        out.setdefault(node["class_type"], []).append((node_id, node["inputs"]))
    return out


def asset(role, kind="image", filename="a.png", handle=None, **more):
    return {"handle": handle or {"image": "img-1", "video": "vid-1", "audio": "aud-1"}[kind],
            "kind": kind, "role": role, "filename": filename, **more}


CASES = {
    "magi2_text": [{}],
    "magi2_first_frame": [{"assets": [asset("first_frame")]}],
    "magi2_continuation": [{}, {"prompt": "closer", "continue": True, "continue_audio": True}],
    "magi2_references": [{"prompt": "@img-1 dances like @vid-1", "assets": [
        asset("reference", takes="person"), asset("reference", "video", "dance.mp4", takes="motion"),
        asset("reference", "audio", "voice.wav", takes="voice")]}],
}
made = {name: graph_of(segments) for name, segments in CASES.items()}
made["magi2_lora"] = graph_of([{}], loras=[{"name": "magi/look.safetensors", "strength": 0.8}])
for name, graph in made.items():
    compare(name, graph, FAILURES)

# ---- what every one of them keeps ----------------------------------------------

for name, graph in made.items():
    kinds = by_class(graph)
    for _, inputs in kinds["KSampler"]:
        check(f"{name}: the row is the model's, whatever the node's widgets say",
              (inputs["cfg"], inputs["scheduler"], inputs["sampler_name"], inputs["steps"], inputs["seed"]),
              (1.0, "simple", "euler", 16, 100))
        preview = graph[inputs["model"][0]]
        check(f"{name}: nothing but the preview between the pack and the sampler",
              (preview["class_type"], graph[preview["inputs"]["model"][0]]["class_type"]),
              ("ContinuityPreview", pack.FOR_KSAMPLER))
        check(f"{name}: the preview plays at 25", preview["inputs"]["fps"], 25.0)
    check(f"{name}: one loader for the strip", len(kinds[pack.LOAD_MODEL]), 1)
    check(f"{name}: 123 frames a shot", {i["frames"] for _, i in kinds[pack.EMPTY_LATENT]}, {123})
    check(f"{name}: the reel drops the padding",
          [(i.get("head"), i["tail"]) for _, i in kinds["MiniMaxH3Reel"]],
          [(None, 2)] * len(kinds["MiniMaxH3Reel"]))

# ---- ends --------------------------------------------------------------------------

ends = by_class(graph_of([{"assets": [asset("first_frame"), asset("last_frame", handle="img-2")]}]))
_, latent = ends[pack.EMPTY_LATENT][0]
check("both ends reach the latent", [latent[k][1] for k in ("first_frame", "last_frame")], [1, 2])
check("...and come off the reel", ends["MiniMaxH3Reel"][0][1]["tail"], 6)
last = by_class(graph_of([{"assets": [asset("last_frame")]}]))["MiniMaxH3Reel"][0][1]
check("an end picture alone is trimmed at both ends", (last["head"], last["tail"]), (6, 4))
CLIP = {"kind": "clip", "filename": "cut.mp4", "duration_s": 4, "width": 1920, "height": 1080}
into = by_class(graph_of([{}, {**CLIP, "continue": True}]))
check("running into a clip ends on its first frame",
      ("next_image" in into["ContinuityMAGI2Segment"][0][1],
       into[pack.EMPTY_LATENT][0][1]["last_frame"][1]), (True, 2))
check("a strip may open on a clip with sound", "MiniMaxH3ClipReel" in by_class(
    graph_of([{**CLIP, "sound": True}, {"continue": True}])), True)

# ---- sharing -----------------------------------------------------------------------

anna = [asset("reference", takes="person")]
twice = by_class(graph_of([{"prompt": "@img-1 sits", "assets": anna},
                           {"prompt": "@img-1 stands", "assets": anna}]))
check("the same references on two shots are encoded once",
      [len(twice[k]) for k in (pack.ENCODE_REFERENCES, pack.REFERENCE, pack.TEXT_ENCODE)], [1, 1, 2])
check("...one picture at full size", twice[pack.ENCODE_REFERENCES][0][1]["image_scale"], 1.0)
check("...shown from the second step, as the pack's own widget says",
      twice[pack.ENCODE_REFERENCES][0][1]["pictures_after"], 0.1)
pair = by_class(graph_of([{"prompt": "@img-1 and @img-2", "assets": [
    *anna, asset("reference", filename="b.png", handle="img-2")]}]))
check("several at half", pair[pack.ENCODE_REFERENCES][0][1]["image_scale"], 0.5)
muted = by_class(graph_of([{}], loras=[{"name": "x.safetensors", "enabled": False}]))
check("a muted LoRA is no node", pack.LOAD_LORA in muted, False)

lane = by_class(graph_of([{}, {}], sound=[{"filename": "a.wav", "at_s": 0, "in_s": 0, "out_s": 4}]))
check("the lane reaches the shot it covers and no other",
      ["guide_audio" in i for _, i in lane[pack.EMPTY_LATENT]], [True, False])

# ---- our nodes, on real files -------------------------------------------------------

media.image_size, media.resolve = real_size, real_resolve
with tempfile.TemporaryDirectory() as work:
    import av
    import numpy as np
    import torch
    from PIL import Image

    media.resolve = lambda filename: os.path.join(work, filename)
    Image.new("RGB", (320, 180), (200, 10, 10)).save(os.path.join(work, "a.png"))
    with av.open(os.path.join(work, "clip.mp4"), "w") as out:
        video = out.add_stream("libx264", rate=24)
        video.width, video.height, video.pix_fmt = 1920, 1080, "yuv420p"
        for shade in range(24):
            for packet in video.encode(av.VideoFrame.from_ndarray(
                    np.full((1080, 1920, 3), shade * 10, np.uint8), format="rgb24")):
                out.mux(packet)
        for packet in video.encode():
            out.mux(packet)
    for name, rate, channels in (("a.wav", 44100, 2), ("b.wav", 22050, 1)):
        with av.open(os.path.join(work, name), "w") as out:
            layout_ = "stereo" if channels == 2 else "mono"
            stream = out.add_stream("pcm_s16le", rate=rate, layout=layout_)
            frame = av.AudioFrame.from_ndarray(
                np.full((1, rate * 2 * channels), 8000, np.int16), format="s16", layout=layout_)
            frame.sample_rate = rate
            for packet in [*stream.encode(frame), *stream.encode()]:
                out.mux(packet)

    def run(payload, **seams):
        return with_id(lambda: segment_mod.ContinuityMAGI2Segment.execute(
            json.dumps({"request": {"prompt": "a red room", "duration_s": 5}, **payload}), **seams)).result

    text, first, final, sound = run({})
    check("text alone is a prompt and nothing else", (text, first, final, sound),
          ("a red room", None, None, None))
    _, first, _, _ = run({"request": {"prompt": "x", "duration_s": 5, "assets": [asset("first_frame")]}})
    check("a first frame is the picture", tuple(first.shape), (1, 180, 320, 3))
    carried = torch.arange(3.0).view(3, 1, 1, 1).expand(3, 8, 8, 3)
    _, first, _, _ = run({"continue": True}, prev_image=carried)
    check("a continuation opens on the last frame it is handed",
          (first.shape[0], float(first[0, 0, 0, 0])), (1, 2.0))
    _, _, final, _ = run({"ends_on": True}, next_image=carried)
    check("running into a clip ends on its first", (final.shape[0], float(final[0, 0, 0, 0])), (1, 0.0))
    check("a prompt override is sent as it is", run({"prompt_override": "exactly this"})[0], "exactly this")
    *_, sound = run({"sound": [
        {"filename": "a.wav", "at": 0, "frames": 25, "in_s": 0.0, "seconds": 1.0},
        {"filename": "b.wav", "at": 25, "frames": 25, "in_s": 0.0, "seconds": 1.0}]})
    check("two touching tracks are one sound, at one rate",
          (sound["sample_rate"], tuple(sound["waveform"].shape[:2]),
           abs(sound["waveform"].shape[-1] - 88200) < 64), (44100, (1, 2), True))

    def opened(**data):
        return segment_mod.ContinuityMAGI2Reference.execute(json.dumps(
            {"trim": None, "crop": None, "sound": False, **data})).result

    picture, heard = opened(kind="image", filename="a.png")
    check("a reference picture", (tuple(picture.shape), heard), ((1, 180, 320, 3), None))
    picture, heard = opened(kind="video", filename="clip.mp4")
    check("a reference clip, no larger than the model reads it",
          (picture.shape[0], picture.shape[1] * picture.shape[2] <= 896 * 512 * 1.01, heard),
          (24, True, None))
    picture, heard = opened(kind="audio", filename="a.wav", trim=[0.5, 1.5])
    check("a reference sound, cut", (picture, heard["waveform"].shape[-1]), (None, 44100))

passed("MAGI-2's graphs hold together")
