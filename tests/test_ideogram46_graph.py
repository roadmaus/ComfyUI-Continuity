"""What an Ideogram 4.6 still expands to: text to image, a two-picture combine,
and an edit in place with and without snapback and the magic prompt.

A graph suite: it boots ComfyUI so `render_image.emit` can build the graph
with core's own `GraphBuilder`, and nothing is sampled. The assertions are the
ones the family exists for — no CFG machinery, the scheduler's `alpha`, the
reference chain in picture order, the magic prompt reading the LoRA'd encoder
while the encode reads the bare one — and each case is frozen whole as a
golden (`goldens.py`).

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_ideogram46_graph.py

Skips itself with a message if ComfyUI cannot be imported, or if the core
predates Ideogram 4.6.
"""

import asyncio
import importlib
import os
import sys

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
    return nodes


try:
    comfy_nodes = _boot()
except Exception as exc:  # noqa: BLE001
    print(f"skipped: ComfyUI not importable ({type(exc).__name__}: {exc})")
    sys.exit(0)

# Outside the guard, for `test_prestage_graph.py`'s reason.
package = importlib.import_module(PACKAGE)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import goldens  # noqa: E402
from harness import FAILURES, check, passed, skip  # noqa: E402

if "Ideogram46Snapback" not in comfy_nodes.NODE_CLASS_MAPPINGS:
    skip("this core predates Ideogram 4.6")
passed("Ideogram 4.6 graphs: t2i, combine, edit with and without snapback and the magic prompt")

st = importlib.import_module(f"{PACKAGE}.creator.families.ideogram46.still")
ri = importlib.import_module(f"{PACKAGE}.creator.render_image")
sampling_mod = importlib.import_module(f"{PACKAGE}.creator.sampling")
core_ideogram = importlib.import_module("comfy_extras.nodes_ideogram4")

FILES = {
    "model": "ideogram_4.6_bf16.safetensors",
    "clip": "qwen3vl_8b_bf16.safetensors",
    "vae": "flux2-vae.safetensors",
    "magic_lora": "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
}
SIZES = {"room.png": (1000, 750), "cup.png": (2048, 2048), "coat.png": (768, 1152)}
NODE_ID = "9"


def expect_error(label, fn, fragment):
    try:
        fn()
    except Exception as exc:  # noqa: BLE001
        if fragment not in str(exc):
            FAILURES.append(f"{label}: error {str(exc)!r} does not mention {fragment!r}")
    else:
        FAILURES.append(f"{label}: expected an error mentioning {fragment!r}, got none")


def build(data, files=FILES, **row):
    blob = {"arch": "ideogram46", "prompt": "a red room", "aspect": "16:9",
            "short_edge": 1024, "refs": [], "loras": []}
    blob.update(data)
    settings = dict(seed=11, steps=st.STEPS, cfg=st.CFG, sampler_name=st.SAMPLER,
                    scheduler="simple")
    settings.update(row)
    payload = st.compile_still(blob, lambda name: SIZES[name])
    graph = ri.emit(payload, ri.ImageWeights(arch="ideogram46", files=dict(files)),
                    sampling_mod.Sampling(**settings), NODE_ID, st).finalize()
    return payload, graph


def by_class(graph):
    out = {}
    for node_id, node in graph.items():
        out.setdefault(node["class_type"], []).append((node_id, node["inputs"]))
    return out


def one(kinds, name):
    return kinds[name][0][1]


ROOM = {"filename": "room.png", "handle": "img-1"}
CUP = {"filename": "cup.png", "handle": "img-2"}

# ---- text to image ------------------------------------------------------------

t2i_payload, t2i_graph = build({})
t2i = by_class(t2i_graph)
goldens.compare("ideogram46_t2i", t2i_graph, FAILURES)
check("no CFG machinery: no dual guider, no CFG override, no shift node",
      [name for name in ("DualModelGuider", "CFGOverride", "ModelSamplingAuraFlow",
                         "CFGGuider") if name in t2i], [])
check("one model under a basic guider at cfg 1", "BasicGuider" in t2i, True)
sched = one(t2i, "Ideogram4Scheduler")
check("the scheduler gets 4.6's numbers, alpha included",
      (sched["steps"], sched["mu"], sched["std"], sched["alpha"],
       sched["width"], sched["height"]),
      (12, 1.25, 2.25, 0.25, t2i_payload.width, t2i_payload.height))
check("the schedule mirrored here is core's, at 4.6's alpha",
      [round(v, 6) for v in st.sigmas(12, 1024, 1024, st.MU, st.STD, st.ALPHA)],
      [round(float(v), 6) for v in core_ideogram.ideogram4_sigmas(
          12, 1024, 1024, st.MU, st.STD, st.ALPHA)])
check("the encoder is the 4.0 type, the latent Flux 2's",
      (one(t2i, "CLIPLoader")["type"], "EmptyFlux2LatentImage" in t2i), ("ideogram4", True))
check("prose reaches the encoder as the t2i caption",
      one(t2i, "CLIPTextEncode")["text"].startswith('{"high_level_description": "a red room"'),
      True)
check("no snapback and no magic prompt on a plain render",
      ("Ideogram46Snapback" in t2i, "Ideogram46MagicPrompt" in t2i, "LoraLoader" in t2i),
      (False, False, False))
check("t2i keeps the widget's seed", one(t2i, "RandomNoise")["noise_seed"], 11)

_, raised = build({}, cfg=3.0)
raised_k = by_class(raised)
check("a raised cfg samples against the zeroed copy",
      ("CFGGuider" in raised_k, "ConditioningZeroOut" in raised_k), (True, True))

# ---- two pictures, references only ----------------------------------------------

combine_payload, combine_graph = build({"prompt": "put the cup from @img-2 on the table in @img-1",
                                        "refs": [ROOM, CUP]})
combine = by_class(combine_graph)
goldens.compare("ideogram46_combine", combine_graph, FAILURES)
loads = {nid: inputs["image"] for nid, inputs in combine["LoadImage"]}
scales = {nid: inputs for nid, inputs in combine["ImageScale"]}
encodes = {nid: inputs for nid, inputs in combine["VAEEncode"]}
refs = {nid: inputs for nid, inputs in combine["ReferenceLatent"]}


def chain_order():
    """The pictures in the order the ReferenceLatent chain adds them."""
    out = []
    node = one(combine, "CLIPTextEncode")
    link = [nid for nid, inputs in refs.items()
            if inputs["conditioning"][0] not in refs][0]
    while link is not None:
        latent = refs[link]["latent"][0]
        scale = encodes[latent]["pixels"][0]
        out.append((loads[scales[scale]["image"][0]], scales[scale]["width"],
                    scales[scale]["height"]))
        nxt = [nid for nid, inputs in refs.items() if inputs["conditioning"][0] == link]
        link = nxt[0] if nxt else None
    return node, out


_, order = chain_order()
check("the ReferenceLatent chain follows picture order, each fitted to the /32 grid",
      order, [("room.png", 992, 736), ("cup.png", 2048, 2048)])
check("the guider reads the end of the chain",
      one(combine, "BasicGuider")["conditioning"][0] in refs
      and not any(inputs["conditioning"][0] == one(combine, "BasicGuider")["conditioning"][0]
                  for inputs in refs.values()), True)
check("references only: the aspect pill's canvas and an empty latent",
      (combine_payload.width, combine_payload.height, "Ideogram46Snapback" in combine),
      (1824, 1024, False))
check("citations become image N inside the instruction caption",
      '"high_level_instruction":"put the cup from image 2 on the table in image 1"'
      in one(combine, "CLIPTextEncode")["text"], True)

# ---- edit in place ------------------------------------------------------------------

edit_payload, edit_graph = build({"prompt": "make it night", "refs": [ROOM], "edit_first": True})
edit = by_class(edit_graph)
goldens.compare("ideogram46_edit_snapback", edit_graph, FAILURES)
check("an edit is drawn at the picture's /32 floor (1000x750 -> 992x736)",
      (edit_payload.width, edit_payload.height), (992, 736))
latent = one(edit, "EmptyFlux2LatentImage")
check("...from an empty latent, the picture arriving as a reference",
      (latent["width"], latent["height"], "SplitSigmasDenoise" in edit), (992, 736, False))
snap = one(edit, "Ideogram46Snapback")
room_load = [nid for nid, inputs in edit["LoadImage"] if inputs["image"] == "room.png"][0]
check("snapback compares with the unresized picture, at core's defaults",
      (snap["reference"][0], snap["change_threshold"], snap["blur"], snap["feather"],
       snap["shade_match"]),
      (room_load, 15.0, 8.0, 60.0, True))
save = one(edit, ri.SAVE_NODE)
check("the snapped picture is what is saved",
      save["images"][0], [nid for nid, _ in edit["Ideogram46Snapback"]][0])
check("an edit samples on the seed derived from the widget's and the picture",
      one(edit, "RandomNoise")["noise_seed"] != 11, True)

off_payload, off_graph = build({"prompt": "make it night", "refs": [ROOM], "edit_first": True,
                                "snapback": False})
goldens.compare("ideogram46_edit_plain", off_graph, FAILURES)
check("snapback off leaves the decode to the save",
      "Ideogram46Snapback" in by_class(off_graph), False)

# ---- the magic prompt ---------------------------------------------------------------

magic_payload, magic_graph = build({"prompt": "make it night", "refs": [ROOM],
                                    "edit_first": True, "magic": True})
magic = by_class(magic_graph)
goldens.compare("ideogram46_edit_magic", magic_graph, FAILURES)
lora = magic["LoraLoader"][0]
mp = one(magic, "Ideogram46MagicPrompt")
clip_loader = magic["CLIPLoader"][0][0]
check("the magic prompt reads the LoRA'd encoder, at clip strength 1 and model 0",
      (mp["clip"], lora[1]["clip"][0], lora[1]["strength_clip"], lora[1]["strength_model"],
       lora[1]["lora_name"]),
      ([lora[0], 1], clip_loader, 1.0, 0.0, FILES["magic_lora"]))
enc = one(magic, "CLIPTextEncode")
check("...and the encode reads its caption on the bare encoder",
      (enc["clip"][0], enc["text"][0]),
      (clip_loader, magic["Ideogram46MagicPrompt"][0][0]))
magic_room = [nid for nid, inputs in magic["LoadImage"] if inputs["image"] == "room.png"][0]
check("the magic prompt sees the picture and the prose as written, no canvas",
      (mp["prompt"], mp["images.image1"][0] == magic_room, "width" in mp),
      ("make it night", True, False))
check("the caption is filed with the picture",
      one(magic, ri.SAVE_NODE)["caption"][0], magic["Ideogram46MagicPrompt"][0][0])
_, reseeded = build({"prompt": "make it night", "refs": [ROOM], "edit_first": True,
                     "magic": True}, seed=999)
check("a new sampler seed is the same caption",
      one(by_class(reseeded), "Ideogram46MagicPrompt")["seed"], mp["seed"])
_, t2i_magic = build({"magic": True})
tm = one(by_class(t2i_magic), "Ideogram46MagicPrompt")
check("without pictures the magic prompt is told the canvas",
      (tm["width"], tm["height"]), (t2i_payload.width, t2i_payload.height))
_, pinned = build({"magic": True, "magic_seed": 7})
check("a pinned magic seed is used as is",
      one(by_class(pinned), "Ideogram46MagicPrompt")["seed"], 7)
expect_error("the switch on with no LoRA picked is refused by name",
             lambda: build({"magic": True}, files={k: v for k, v in FILES.items()
                                                   if k != "magic_lora"}),
             "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16")

# ---- img2img ---------------------------------------------------------------------------

_, i2i_graph = build({"init": {"filename": "room.png", "denoise": 0.6}})
i2i = by_class(i2i_graph)
check("an init below full denoise splits the schedule, as on 4.0",
      (one(i2i, "SplitSigmasDenoise")["denoise"], "EmptyFlux2LatentImage" in i2i), (0.6, False))
