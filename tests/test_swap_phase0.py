"""`tools/swap_phase0.py` reads a workflow's first pass and builds both arms.

    python3 tests/test_swap_phase0.py

No server. The two workflows are written here, one with a `KSampler` and one
with the custom sampler nodes and a second pass; neither is the author's file,
which is not in this repository.
"""

import contextlib
import importlib.util
import io
import json
import os
import tempfile

import layout
from harness import check, passed

spec = importlib.util.spec_from_file_location("swap_phase0", os.path.join(layout.ROOT, "tools", "swap_phase0.py"))
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

passed("phase 0 reads the row out of a workflow, and both arms get the same clip, words, row and seed")

DISTILL = "x/minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors"
SWAP = "minimax_h3_character_swap_v1.1_ref2va_fro.safetensors"


def node(kind, **inputs):
    return {"class_type": kind, "inputs": inputs}


COMMON = {
    "1": node("UNETLoader", unet_name="ref2va.safetensors", weight_dtype="default"),
    "2": node("LoraLoaderModelOnly", model=["1", 0], lora_name=DISTILL, strength_model=0.7),
    "3": node("LoraLoaderModelOnly", model=["2", 0], lora_name=SWAP, strength_model=1.0),
    "5": node("CLIPLoader", clip_name="te.safetensors", type="minimax"),
    "6": node("VAELoader", vae_name="vae.safetensors"),
    "7": node("LoadVideo", file="his.mp4"),
    "8": node("GetVideoComponents", video=["7", 0]),
    "9": node("LoadImage", image="his.png"),
    "10": node("TextGenerate", image=["9", 0]),
    "11": node("MiniMaxH3ReferenceToVideo", **{"clip": ["5", 0], "vae": ["6", 0], "prompt": ["10", 0], "width": 1280,
               "height": 704, "length": 124, "ref_image_size": "match", "ref_images.ref_image_0": ["9", 0]}),
    "12": node("MiniMaxH3AddGuide", positive=["11", 0], vae=["6", 0], latent=["11", 1], image=["8", 0], frame_idx=0),
}
PLAIN = {**COMMON,
         "4": node("MiniMaxH3SigmaShift", model=["3", 0], shift_video=9.0, shift_audio=4.0),
         "13": node("ConditioningZeroOut", conditioning=["12", 0]),
         "14": node("KSampler", model=["4", 0], positive=["12", 0], negative=["13", 0], latent_image=["11", 1],
                    seed=1, steps=8, cfg=1.5, sampler_name="heun", scheduler="beta", denoise=1.0)}
CUSTOM = {**COMMON,
          "11": node("MiniMaxH3ReferenceToVideo", **{**COMMON["11"]["inputs"], "ref_image_size": "max"}),
          "12": node("MiniMaxH3AddGuide", **{**COMMON["12"]["inputs"], "audio": ["8", 1], "audio_vae": ["6", 0]}),
          "20": node("PrimitiveInt", value=8), "21": node("PrimitiveInt", value=20),
          "22": node("ComfySwitchNode", switch=True, on_true=["20", 0], on_false=["21", 0]),
          "23": node("BasicScheduler", model=["3", 0], steps=["22", 0], scheduler="simple", denoise=1.0),
          "24": node("KSamplerSelect", sampler_name="lcm"), "25": node("RandomNoise", noise_seed=1),
          "26": node("BasicGuider", model=["3", 0], conditioning=["12", 0]),
          "27": node("SamplerCustomAdvanced", noise=["25", 0], guider=["26", 0], sampler=["24", 0],
                     sigmas=["23", 0], latent_image=["11", 1]),
          "28": node("SamplerCustomAdvanced", noise=["25", 0], guider=["26", 0], sampler=["24", 0],
                     sigmas=["23", 0], latent_image=["27", 0]),
          "29": node("SaveVideo", video=["28", 0])}


def read(graph):
    """-> (Workflow, "") or (None, what it said)"""
    said = io.StringIO()
    with tempfile.TemporaryDirectory() as work, contextlib.redirect_stderr(said):
        path = os.path.join(work, "flow.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(graph, handle)
        try:
            return tool.Workflow(path), ""
        except SystemExit:
            return None, said.getvalue()


JOB = {"ready": "ready.mp4 [output]", "picture": "anna.png", "prompt": "body_swap: x", "seed": 7,
       "width": 1344, "height": 768, "frames": 124}

plain, _ = read(PLAIN)
check("a KSampler's row, with the shift behind it", plain.row,
      {"steps": 8, "cfg": 1.5, "sampler_name": "heun", "scheduler": "beta", "shift_video": 9.0, "shift_audio": 4.0})
check("the distill's strength", plain.distill, {"name": DISTILL, "strength": 0.7})
check("nothing to say about a graph like ours", plain.notes, [])

custom, _ = read(CUSTOM)
check("the custom sampler's row, through a switch, on the checkpoint's shifts", custom.row,
      {"steps": 8, "cfg": 1.0, "sampler_name": "lcm", "scheduler": "simple", "shift_video": 12.0, "shift_audio": 3.0})
check("the first pass is the one read, not the second", custom.sampler, "27")
check("what the pair does not do is said", len(custom.notes), 2)

for flow, name in ((plain, "KSampler"), (custom, "custom")):
    author, ours = flow.author(JOB, "a/b"), flow.ours(JOB, "a/b")
    kinds = lambda graph: {n["class_type"]: n["inputs"] for n in graph.values()}
    his, mine = kinds(author), kinds(ours)
    check(f"{name}: only our clip and picture are read", (his["LoadVideo"]["file"], his["LoadImage"]["image"],
          mine["ContinuitySwapSource"]["filename"], mine["MiniMaxH3GuidePass"]["picture"]),
          ("ready.mp4 [output]", "anna.png") * 2)
    check(f"{name}: nothing writes the prompt but us", ("TextGenerate" in his, his["MiniMaxH3ReferenceToVideo"]["prompt"],
          mine["MiniMaxH3GuidePass"]["prompt"]), (False, "body_swap: x", "body_swap: x"))
    check(f"{name}: one seed", (author[flow.seed_at[0]]["inputs"][flow.seed_at[1]], mine["MiniMaxH3GuidePass"]["seed"]), (7, 7))
    check(f"{name}: ours wears the distill, then the swap", json.loads(mine["MiniMaxH3GuideModel"]["loras"]),
          [flow.distill, flow.swap])
    check(f"{name}: one checkpoint file", (his["UNETLoader"], mine["UNETLoader"]), (COMMON["1"]["inputs"],) * 2)
    check(f"{name}: no link points outside the graph",
          [v for g in (author, ours) for n in g.values() for v in n["inputs"].values() if tool.link(v) and v[0] not in g], [])

_, said = read({"nodes": [], "links": []})
check("the ordinary workflow file is told from the export", "Export (API)" in said, True)
_, said = read({**CUSTOM, "23": node("ManualSigmas", sigmas="1, 0")})
check("a schedule the pass cannot run is an answer, not a guess", "phase 0 answer" in said, True)
_, said = read({k: v for k, v in PLAIN.items() if k != "2"} | {"3": node(
    "LoraLoaderModelOnly", model=["1", 0], lora_name=SWAP, strength_model=1.0)})
check("a workflow without the distill is said", "distill" in said, True)

# --- the plan -------------------------------------------------------------------

cases = tool.EXAMPLE
check("the renders each question takes", {what: len(tool.plan(cases, what)) for what in tool.QUESTIONS},
      {"cost": 2, "match": 3, "wording": 7, "quick": 3})
prompts = {job["key"].rsplit("/", 1)[-1]: job["prompt"] for job in tool.plan(cases, "wording") if "/left/" in job["key"]}
phrase = cases["two_people"][0]["people"][0]["phrase"]
own = tool.swap.compose(tool.RECIPE, cases["two_people"][0]["details"])
check("as_is changes the template's one phrase", prompts["as_is"], own.replace("the main subject of the guide video", phrase))
check("in_guide adds where they are", f"only {phrase} in the guide video is replaced" in prompts["in_guide"], True)
check("the author's leaves no guide subject", ("the guide subject" in prompts["author"], prompts["author"].count(phrase)), (False, 3))
