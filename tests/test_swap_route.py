"""`/continuity/swap/run`: what it queues, and everything it says no to.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_swap_route.py

The graph is `test_swap_graph.py`'s. This is the request: which files it picks,
what it tells the caller, and that each thing that can be missing is a sentence
rather than a render that fails. Nothing is queued and no file is read: the
clip's header, the folder listings and the picks are stood in.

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
route = importlib.import_module(f"{PACKAGE}.creator.routes.swap")
swap = route.swap

from harness import FAILURES, check, passed  # noqa: E402,F401

passed("a swap is queued from a clip, a picture and words, or refused in a sentence")

# Not the recipe's numbers, and odd on purpose: what is checked is that the
# recipe's row reaches the graph, whatever it says.
STAND_IN = {"steps": 8, "cfg": 1.25, "sampler_name": "heun", "scheduler": "beta",
            "shift_video": 7.5, "shift_audio": 2.5}
MEASURED = {**swap.RECIPES[0], "row": STAND_IN, "distill_strength": 0.77}

LORA = "minimax_h3_character_swap_v1.1_ref2va_fro.safetensors"
OWN = "minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors"
FOUR = "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors"
STORED = {"h3": {"ref2va": "h3_ref2va.safetensors", "clip": "te.safetensors",
                 "vae": "video_vae.safetensors", "dtype": "fp8_e4m3fn"}}

installed = [LORA, OWN, FOUR]
stored = {"weights": STORED}
header = {"has_audio": True, "duration": 6.0, "width": 1920, "height": 1080}

route.core_models.available = lambda: {"by_folder": {}, "files": {}, "installed": {}}
route.settings.load = lambda: {**route.settings.DEFAULTS, **stored}
route.server_routes._lora_names = lambda: installed
route.server_routes._read_header = lambda path: header


def resolve(name):
    if name.startswith("gone"):
        raise route.media.MediaError(f"{name!r} is not in the input folder any more")
    return "/nowhere/" + name.split(" [")[0]


route.media.resolve = resolve

ASK = {"clip": "walk.mp4", "picture": "anna.png", "details": "Female, tall", "name": "anna", "seed": 5}


def run(**changes):
    try:
        return route._run({**ASK, **changes})
    except ValueError as problem:
        return {"problem": str(problem)}


def says(label, words, **changes):
    check(label, words in run(**changes).get("problem", "it was queued"), True)


# --- until phase 0 --------------------------------------------------------------

shipped = swap.RECIPES[:]
swap.RECIPES[:] = [{**MEASURED, "row": {**STAND_IN, "cfg": swap.PHASE_0}, "target": swap.PHASE_0}]
says("an unmeasured row is refused by name", "row.cfg")
says("...and how one person is named, when there is a phrase", "target", who="the man on the left")
swap.RECIPES[:] = shipped
check("the recipe as shipped runs", run(who="the man on the left").get("problem"), None)
swap.RECIPES[:] = [MEASURED]

# --- a request ------------------------------------------------------------------

built = run(who="the man on the left")
kinds = {node["class_type"]: node["inputs"] for node in built.get("prompt", {}).values()}
if "problem" in built:
    FAILURES.append(f"a whole request was refused: {built['problem']}")
else:
    guide = kinds["MiniMaxH3GuidePass"]
    check("the words and the phrase are in the prompt", guide["prompt"],
          swap.compose(MEASURED, "Female, tall", "the man on the left"))
    check("nobody sees the trigger, and it is there", guide["prompt"].startswith("body_swap:"), True)
    check("the canvas is the source's shape on H3's grid", built["canvas"], [1344, 768])
    check("the whole clip, at 24 fps", (built["frames"], kinds["ContinuitySwapSource"]["end"]), (144, 6.0))
    check("the seed is the one asked for", (built["seed"], guide["seed"]), (5, 5))
    check("the machine's picks, at its precision", kinds["UNETLoader"],
          {"unet_name": "h3_ref2va.safetensors", "weight_dtype": "fp8_e4m3fn"})
    check("its own distill, and nothing to say", (built["distill"]["fallback"], built["notes"]), (False, []))
    check("the file is on the swap shelf", kinds["MiniMaxH3Save"]["filename_prefix"],
          "continuity/swapped/walk_anna")
check("without a phrase the template is the author's", [n["inputs"]["prompt"] for n in run()["prompt"].values()
      if n["class_type"] == "MiniMaxH3GuidePass"], [swap.compose(MEASURED, "Female, tall")])
check("a seed nobody gave is made up and told", isinstance(run(seed=None)["seed"], int), True)
check("a short clip is allowed, with a word about it",
      ["124 frames" in note for note in run(trim=[0, 2])["notes"]], [True])

tested = run(test=True)
check("a test is the first 124 frames, small, under a name of its own",
      (tested["frames"], tested["canvas"], tested["notes"],
       [n["inputs"]["filename_prefix"] for n in tested["prompt"].values() if n["class_type"] == "MiniMaxH3Save"]),
      (124, [672, 384], [], ["continuity/swapped/walk_anna_test"]))
check("...from where the trim starts", run(test=True, trim=[0.5, 6])["span"][0], 0.5)

check("words are not needed beside a picture", "problem" in run(details=""), False)

# --- somebody who is a LoRA ----------------------------------------------------

import json as _json  # noqa: E402

ANNA = "people/anna.safetensors"
installed = [LORA, OWN, FOUR, ANNA]


def stack(built):
    return [(e["name"], e["strength"]) for n in built["prompt"].values() if n["class_type"] == "MiniMaxH3GuideModel"
            for e in _json.loads(n["inputs"]["loras"])]


worn = run(picture="", details="", loras=[{"name": ANNA, "strength": 0.8}, {"name": "off", "enabled": False},
                                          {"name": "other", "modes": ["fl2va"]}])
check("what they wear goes on last, and only what is on for this checkpoint",
      stack(worn), [(OWN, 0.77), (LORA, 1.0), (ANNA, 0.8)])
wired = next(n["inputs"] for n in worn["prompt"].values() if n["class_type"] == "MiniMaxH3GuidePass")
check("no picture is wired in and none is cited", ("picture" in wired, "<Picture" in wired["prompt"]), (False, False))
says("a LoRA that is gone", "not in models/loras any more", loras=[{"name": "gone.safetensors"}])

# --- the shot's settings ----------------------------------------------------------


def node(built, kind):
    return next((n["inputs"] for n in built["prompt"].values() if n["class_type"] == kind), None)


SHOT = {"models": {"ref2va": "mine.safetensors", "clip": "te2.safetensors", "vae": "vae2.safetensors"},
        "sampling": {"steps": 14, "cfg": 2.0, "sampler_name": "res_multistep", "scheduler": "sgm_uniform",
                     "shift_video": 6.0, "shift_audio": 3.0, "attention": "default", "vdn": "stage"},
        "distill": {"name": FOUR, "strength": 0.6}, "short_edge": 512}
own = run(**SHOT)
check("it runs on the files sent, and on none this machine remembers", node(own, "UNETLoader"),
      {"unet_name": "mine.safetensors", "weight_dtype": "default"})
check("...on the row sent", {k: node(own, "MiniMaxH3GuidePass")[k] for k in ("steps", "cfg", "sampler_name", "scheduler")},
      {k: SHOT["sampling"][k] for k in ("steps", "cfg", "sampler_name", "scheduler")})
check("...with its shifts", node(own, "MiniMaxH3SigmaShift")["shift_video"], 6.0)
check("...on the turbo LoRA sent", (stack(own), own["distill"]["fallback"]), ([(FOUR, 0.6), (LORA, 1.0)], False))
check("...at the size sent, with the test no bigger", (own["canvas"][1], run(**{**SHOT, "test": True})["canvas"][1]), (512, 384))
check("a row with one field keeps the author's others", node(run(sampling={"steps": 14}), "MiniMaxH3GuidePass")["scheduler"], "beta")
check("no turbo LoRA is an answer too", stack(run(**{**SHOT, "distill": None})), [(LORA, 1.0)])
stored = {"weights": STORED, "accel": {"h3": {"attention": "sage"}}}
says("the machine's accelerators are used where no row is sent", "SageAttention")
check("...and not where one is", run(**SHOT).get("problem"), None)
stored = {"weights": STORED}
says("a file taken off the bench is not filled in from memory", "has not been picked",
     models={**SHOT["models"], "ref2va": ""})
says("a turbo LoRA that is gone", "not in models/loras any more", distill={"name": "gone.safetensors"})
says("a row that is not one", "sampling.steps", sampling={"steps": "twenty"})
says("models that are not a block", "models must be", models=[1])
offered = route._status()
check("the bench is told the author's row and what a row is picked from",
      (offered["recipes"][0]["row"], "euler" in offered["lists"]["sampler_name"], "simple" in offered["lists"]["scheduler"]),
      (STAND_IN, True, True))

# --- refusals -------------------------------------------------------------------

says("no clip", "pick a clip", clip="")
says("a clip that is gone", "not in the input folder", clip="gone.mp4")
says("a picture that is gone", "not in the input folder", picture="gone.png")
says("a clip in the picture's place", "is not a picture", picture="walk.mp4")
says("no picture, no LoRA and no words", "description", picture="", details="")
says("a trim that is not one", "[start, end]", trim=[1])
says("an empty trim", "no frames", trim=[4, 4])
says("an unknown recipe", "no swap recipe", recipe="v9")
says("a seed that is not a number", "seed must be", seed="x")

header = {**header, "duration": 30.0}
says("a span over 362 frames", "holds 362")
check("...and exactly 362 is allowed", run(trim=[0, 362 / 24]).get("frames"), 362)
check("...and a trim makes it fit", run(trim=[10, 20]).get("frames"), 240)
header = {"has_audio": False, "duration": None, "width": 640, "height": 480}
says("a still where the clip goes", "is not a clip")
header = {"has_audio": True, "duration": 6.0, "width": 1920, "height": 1080}

installed = [LORA, FOUR]
check("without its distill another stands in, and the answer says so",
      run()["distill"], {"name": FOUR, "strength": 1.0, "fallback": True})
installed = [LORA]
says("no distill at all", "8-step distill")
installed = [OWN]
says("no swap LoRA", "not in models/loras")
installed = [LORA, OWN]
stored = {"weights": {}}
says("no checkpoint picked", "has not been picked")
stored = {"weights": STORED}

# --- through the handler --------------------------------------------------------


class Request:
    headers = {"Content-Type": "application/json"}

    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


queued = []


async def enqueue(prompt, client_id=None):
    queued.append((prompt, client_id))
    return "id-1"


route.jobs.enqueue = enqueue
loop = asyncio.new_event_loop()
answer = loop.run_until_complete(route.run(Request({**ASK, "client_id": "tab"})))
told = json.loads(answer.body)
check("the route queues the graph for the tab that asked", (answer.status, len(queued), queued[0][1]), (200, 1, "tab"))
check("and answers with its id, not with the graph", (told["prompt_id"], "prompt" in told), ("id-1", False))
answer = loop.run_until_complete(route.run(Request({**ASK, "clip": ""})))
check("a refusal is a 400 with a sentence", (answer.status, "problem" in json.loads(answer.body)), (400, True))
check("and queues nothing", len(queued), 1)
