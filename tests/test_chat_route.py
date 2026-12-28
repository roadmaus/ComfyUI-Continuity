"""The chat render route builds over the node on the canvas.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_chat_route.py

`tests/test_chat.py` pins the pure half — what a turn's action becomes over a
base blob. This is the route's half, which needs the node classes: that the
base the room sends is read and refused as it should be, that the node's own
widget values ride into the prompt over the family's defaults, and that a
render built for a clip carries the piece's sampler row, stack and turbo
switch rather than anything re-derived here. Nothing is queued and no model
folder has to hold a file: the listing and the machine's picks are stood in.

Skips itself with a message if ComfyUI cannot be imported.
"""

import asyncio
import importlib
import json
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
    _boot()
except Exception as exc:  # noqa: BLE001
    print(f"skipped: ComfyUI not importable ({type(exc).__name__}: {exc})")
    sys.exit(0)

importlib.import_module(PACKAGE)
route = importlib.import_module(f"{PACKAGE}.creator.routes.chat")
chat = importlib.import_module(f"{PACKAGE}.creator.chat")
core_models = importlib.import_module(f"{PACKAGE}.creator.models")

from harness import FAILURES, check, passed


def refuses(label, call, *fragments):
    try:
        call()
    except chat.ActionError as problem:
        for fragment in fragments:
            if fragment not in str(problem):
                FAILURES.append(f"{label}: {str(problem)!r} does not mention {fragment!r}")
    else:
        FAILURES.append(f"{label}: did not refuse")


# ---- the base --------------------------------------------------------------

PIECE = {"version": 2, "prompt": "", "family": "h3", "models": {},
         "loras": [{"name": "h3_lightx2v.safetensors", "strength": 0.6, "enabled": True}],
         "turbo": {"on": True, "lora": "h3_lightx2v.safetensors"},
         "sampling": {"steps": 6, "cfg": 1.0, "sampler_name": "euler", "scheduler": "beta"},
         "segments": [{"prompt": "one"}, {"prompt": "two"}]}
PRE = {"version": 1, "arch": "krea2", "prompt": "", "init": None, "refs": [],
       "loras": [], "turbo": {}, "models": {"krea2": {}, "dtype": "default"},
       "sampling": {"steps": 8, "cfg": 1.0}}

check("a piece is read as sent", route._base({"piece": PIECE, "widgets": {"seed": 7}}, False),
      (PIECE, {"seed": 7}))
check("and a blob still as a string is parsed",
      route._base({"piece": json.dumps(PRE)}, True), (PRE, {}))
refuses("no base is refused, not defaulted", lambda: route._base(None, False), "no node")
refuses("a still over a piece is refused", lambda: route._base({"piece": PIECE}, True), "not a pre-stage")
refuses("a clip over a pre-stage is refused", lambda: route._base({"piece": PRE}, False), "not a piece")

check("the rail names the piece's family", route._families_of(PIECE, False), {"video_family": "h3"})
check("and the pre-stage's arch as its family", route._families_of(PRE, True), {"still_family": "krea2"})
check("a pre-stage on MiniMax H3 Image draws the room's picture like any image arch",
      route._families_of({**PRE, "arch": "minimax"}, True), {"still_family": "h3image"})
refuses("an arch that is no image family is refused",
        lambda: route._families_of({**PRE, "arch": "bogus"}, True), "image model")

# ---- the widgets ------------------------------------------------------------

node = route._nodes()["MiniMaxH3Creator"]
family = route.manifest.describe("h3")
defaults = route._node_widgets(node, family, {})
own = route._node_widgets(node, family, {"seed": 42, "steps": 6, "sampler_name": "euler",
                                          "control_after_generate": "fixed", "nonsense": 1,
                                          "cfg": ["not", "a", "number"]})
check("the node's own values ride over the family's",
      (own["seed"], own["steps"], own["sampler_name"]), (42, 6, "euler"))
check("a name the schema does not declare is dropped",
      ("nonsense" in own, "control_after_generate" in own), (False, False))
check("and a value of the wrong shape leaves the default standing", own["cfg"], defaults["cfg"])
check("nothing else moved", {k: v for k, v in own.items() if k not in ("seed", "steps", "sampler_name")},
      {k: v for k, v in defaults.items() if k not in ("seed", "steps", "sampler_name")})

# ---- the build, over a machine with every file --------------------------------

FILES = {
    "diffusion_models": ["h3_fl2va.safetensors", "h3_ref2va.safetensors"],
    "text_encoders": ["qwen3.safetensors"], "vae": ["video_vae.safetensors", "audio_vae.safetensors"],
    "loras": ["h3_lightx2v.safetensors"],
}
STORED = {"h3": {"fl2va": "h3_fl2va.safetensors", "ref2va": "h3_ref2va.safetensors",
                 "clip": "qwen3.safetensors", "vae": "video_vae.safetensors",
                 "audio_vae": "audio_vae.safetensors"}}
_real_available = core_models.available
core_models.available = lambda: {"by_folder": FILES, "files": {}, "installed": {}}
try:
    action = chat.validate({"act": "render", "kind": "video", "prompt": "a fox", "seconds": 4}, [])
    rail = route._rail({"aspect": "16:9", "video_edge": 768, "video_family": "h3"})
    built = route._build(action, [], rail, STORED, (PIECE, {"seed": 42, "steps": 20}))
finally:
    core_models.available = _real_available

if "problem" in built:
    FAILURES.append(f"the build over a full machine was refused: {built['problem']}")
else:
    inputs = built["prompt"][chat.NODE]["inputs"]
    blob = json.loads(inputs["creator_data"])
    check("the render is a one-node prompt for the Creator, under the chat's own id",
          (list(built["prompt"]), built["prompt"][chat.NODE]["class_type"]), ([chat.NODE], "MiniMaxH3Creator"))
    check("the seed is the node's widget", inputs["seed"], 42)
    check("the blob carries the piece's row, stack and switch",
          (blob["sampling"], blob["loras"], blob["turbo"]),
          (PIECE["sampling"], PIECE["loras"], PIECE["turbo"]))
    check("the strip became one card with the turn's prompt",
          [card["prompt"] for card in blob["segments"]], ["a fox"])
    check("the machine's picks filled the piece's empty weights",
          blob["models"]["fl2va"], "h3_fl2va.safetensors")
    check("and the piece handed back is the one queued", built["piece"], blob)

# A shot on the strip, with somebody on the piece's cast: the room's strip
# goes with the request, the cast is the node's own, and the dry run takes the
# piece they make — the kept shot held on its take, the new card continuing
# from it, the member and their shelf picture standing.
LEDGER = [{"handle": "ref-1", "kind": "image", "filename": "anna.png", "text": "anna.png"},
          {"handle": "vid-1", "kind": "clip", "filename": "one.mp4 [output]", "text": "one"}]
CAST_PIECE = {**PIECE,
              "subjects": [{"handle": "anna", "takes": "person", "from": ["ref-1"],
                            "description": "a red coat"}],
              "assets": [{"handle": "ref-1", "kind": "image", "role": "reference",
                          "filename": "anna.png"}]}
STRIP = [{"chat_handle": "vid-1", "prompt": "one", "assets": [], "loras": [], "duration_s": 4,
          "checkpoint": "auto", "hold": True,
          "take": {"filename": "one.mp4 [output]", "duration_s": 4, "width": 1280, "height": 720,
                   "has_audio": True}}]
CAST = chat.cast_entries(CAST_PIECE)
core_models.available = lambda: {"by_folder": FILES, "files": {}, "installed": {}}
try:
    action = chat.validate({"act": "render", "kind": "video", "prompt": "@anna turns away",
                            "after": "vid-1", "seconds": 4}, LEDGER, strip=["vid-1"], cast=["anna"])
    built = route._build(action, LEDGER, rail, STORED, (CAST_PIECE, {"seed": 1}), STRIP, CAST)
finally:
    core_models.available = _real_available
if "problem" in built:
    FAILURES.append(f"the strip build was refused: {built['problem']}")
else:
    blob = built["piece"]
    check("the kept shot is in front, held on its take, and the new card follows it",
          [(c.get("chat_handle"), c.get("hold"), c.get("continue")) for c in blob["segments"]],
          [("vid-1", True, None), (None, None, True)])
    check("the piece's cast stands",
          [(s["handle"], s["from"]) for s in blob["subjects"]], [("anna", ["ref-1"])])
    check("and her picture is on the piece's shelf",
          [a["handle"] for a in blob["assets"]], ["ref-1"])

# ---- a Krea 2 still with a picture ------------------------------------------
#
# Krea 2 reads a picture only through a Krea 2 Edit LoRA and the room has no
# stack, so the build reads the `loras` folder and wears the one the turn
# wants — here Identity Edit, for a cast member put into a scene picture.

KREA_FILES = {"diffusion_models": ["krea2_raw.safetensors"], "text_encoders": ["qwen3vl_4b.safetensors"],
              "vae": ["qwen_image_vae.safetensors"]}
KREA_STORED = {"krea2": {"model": "krea2_raw.safetensors", "clip": "qwen3vl_4b.safetensors",
                         "vae": "qwen_image_vae.safetensors"}}
KREA_LEDGER = [{"handle": "pic-1", "kind": "still", "filename": "anna.png", "text": "anna"},
               {"handle": "pic-2", "kind": "still", "filename": "cafe.png", "text": "a cafe"}]
KREA_CAST = [{"name": "anna", "takes": "person", "from": ["pic-1"], "description": "a red coat"}]
_real_loras = route._loras
core_models.available = lambda: {"by_folder": KREA_FILES, "files": {}, "installed": {}}
route._loras = lambda: ["krea2_identity_edit_v2.safetensors", "krea2_general_edit_v2.safetensors"]
try:
    rail = route._rail({"aspect": "1:1", "still_edge": 1024, "still_family": "krea2"})
    action = chat.validate({"act": "render", "kind": "still", "prompt": "put @anna into @pic-2",
                            "from": ["pic-2"]}, KREA_LEDGER, cast=["anna"])
    built = route._build(action, KREA_LEDGER, rail, KREA_STORED, (PRE, {"seed": 3}), cast=KREA_CAST)
    route._loras = lambda: []
    # With no edit LoRA to say otherwise the scene is the picture changed, so
    # its size is read.
    _real_size, route.media.image_size = route.media.image_size, lambda name: (1024, 1024)
    without = route._build(action, KREA_LEDGER, rail, KREA_STORED, (PRE, {"seed": 3}), cast=KREA_CAST)
    _real_choice, route.settings.cast_pictures = route.settings.cast_pictures, lambda: True
    both = route._build(action, KREA_LEDGER, rail, KREA_STORED, (PRE, {"seed": 3}), cast=KREA_CAST)
    route.settings.cast_pictures = _real_choice
    route.media.image_size = _real_size
finally:
    core_models.available = _real_available
    route._loras = _real_loras
if "problem" in built:
    FAILURES.append(f"the Krea 2 still with a picture was refused: {built['problem']}")
else:
    blob = built["piece"]
    check("a Krea 2 still with a picture wears Identity Edit, off the disk",
          ([e["name"] for e in blob["loras"]], blob.get("ref_lora")),
          (["krea2_identity_edit_v2.safetensors"], "krea2_identity_edit_v2.safetensors"))
    check("...the scene first and the person last",
          [r["filename"] for r in blob["refs"]], ["cafe.png", "anna.png"])
check("with no edit LoRA on disk the same turn is built all the same, the member as their description",
      [r["filename"] for r in (without.get("piece") or {}).get("refs") or []], ["cafe.png"])
check("...and with their picture too, where the settings say so",
      [r["filename"] for r in (both.get("piece") or {}).get("refs") or []], ["cafe.png", "anna.png"])

# ---- the magic prompt ---------------------------------------------------------
#
# The second generation a still on Ideogram gets when the room's switch is on.
# The backend is stood in: what is pinned is who is asked what, the one re-ask,
# and that the caption a turn wrote is what the render reads.

GOOD = json.dumps({"aspect_ratio": "16:9", "high_level_description": "A red fox.",
                   "compositional_deconstruction": {"background": "Snow.", "elements": [
                       {"type": "obj", "bbox": [1, 2, 3, 4], "desc": "Red fox."}]}})
asked = []


def stand_in(*replies):
    queue = list(replies)

    def ask(model, system, message, images, **kw):
        asked.append({"system": system, "message": message, **kw})
        return queue.pop(0)
    return lambda block: (ask, None)


IDEO_RAIL = route._rail({"still_family": "ideogram4", "aspect": "1:1"})
MEMBER = [{"name": "anna", "takes": "person", "from": [], "description": "a red coat"}]
still_action = {**chat.validate({"act": "render", "kind": "still", "prompt": "@anna in snow"},
                                [], cast=["anna"]), "arch": "ideogram4"}
block = {"model": "m", "max_tokens": 4096}
_real_backend = route.refine_routes._backend
try:
    route.refine_routes._backend = stand_in("not json", GOOD)
    caption = route._magic(block, still_action, [], IDEO_RAIL, MEMBER)
    check("a still on Ideogram is captioned after one re-ask",
          (len(asked), json.loads(caption)["high_level_description"]), (2, "A red fox."))
    check("the magic prompt is the whole system prompt, and the member is words",
          (asked[0]["system"].startswith("You convert"),
           "User idea: a red coat in snow" in asked[0]["message"],
           "TARGET IMAGE ASPECT RATIO: 1:1" in asked[0]["message"]), (True, True, True))
    check("at the refiner's budget and upstream's temperature",
          (asked[0]["max_tokens"], asked[0]["temperature"]), (4096, 1.0))
    check("the re-ask says what was wrong, without the broken reply",
          ("held no JSON object" in asked[1]["message"], "not json" in asked[1]["message"]),
          (True, False))
    check("the boxes are dropped unless kept",
          "bbox" in caption, False)
    asked.clear()
    route.refine_routes._backend = stand_in(GOOD)
    check("and kept when the switch says so",
          "bbox" in route._magic({**block, "magic_bboxes": True}, still_action, [], IDEO_RAIL, MEMBER),
          True)
    asked.clear()
    route.refine_routes._backend = stand_in("no", '{"high_level_description": "a "bad" one"}')
    refuses("two failures refuse the turn, saying where the second broke",
            lambda: route._magic(block, still_action, [], IDEO_RAIL, MEMBER),
            "magic prompt", "did not parse", 'a "⟨HERE⟩bad')
    asked.clear()
    route.refine_routes._backend = stand_in()
    check("a still on a family with no magic prompt asks nothing",
          (route._magic(block, {**still_action, "arch": "krea2"}, [], IDEO_RAIL, MEMBER), asked),
          (None, []))
finally:
    route.refine_routes._backend = _real_backend

IDEO_PRE = {**PRE, "arch": "ideogram4", "models": {"ideogram4": {}, "dtype": "default"}}
carried = route._with_caption(still_action, GOOD, IDEO_PRE, True)
check("the render takes the turn's caption, tidied",
      carried["caption"].startswith('{"high_level_description"'), True)
check("an action with none is left as it was",
      route._with_caption(still_action, None, IDEO_PRE, True), still_action)
refuses("a caption over a base that reads prose is refused",
        lambda: route._with_caption(still_action, GOOD, PRE, True), "does not read one")
refuses("a caption that is not JSON is refused",
        lambda: route._with_caption(still_action, "a fox", IDEO_PRE, True), "not one its family reads")

# Flux 3 Klein's magic prompt is BFL's upsampler: the still's pictures go with
# it in the order the render cites them, the request cites them as `image N`,
# and the caption is the reply as written.
KLEIN3_RAIL = {**route._rail({"still_family": "flux3klein", "aspect": "1:1"}),
               "still_pictures": {"takes": True, "edits": True}}
KLEIN3_LEDGER = [{"handle": "pic-1", "kind": "image", "filename": "dog.png"}]
klein3_action = {**chat.validate({"act": "render", "kind": "still",
                                  "prompt": "put a red bandana on the dog in @pic-1",
                                  "from": ["pic-1"]}, KLEIN3_LEDGER), "arch": "flux3klein"}
_real_open, _real_resolve = route.Image.open, route.media.resolve
seen_images = []
try:
    route.Image.open = lambda path: __import__("PIL.Image").Image.new("RGB", (8, 8))
    route.media.resolve = lambda name: name
    asked.clear()

    def klein3_backend(block):
        def ask(model, system, message, images, **kw):
            asked.append({"system": system, "message": message, **kw})
            seen_images.extend(images)
            return '"A red bandana is tied around the dog\'s neck."'
        return ask, lambda image: "looked"
    route.refine_routes._backend = klein3_backend
    caption = route._magic(block, klein3_action, KLEIN3_LEDGER, KLEIN3_RAIL, [])
    check("a Flux 3 Klein still is captioned by BFL's i2i upsampler, with its picture",
          (asked[0]["system"].startswith("Your name is FLUX 3") and "image-editing model" in asked[0]["system"],
           "User request: put a red bandana on the dog in image 1" in asked[0]["message"],
           seen_images, asked[0]["temperature"]),
          (True, True, ["looked"], 0.0))
    check("...and the caption is the reply, unquoted",
          caption, "A red bandana is tied around the dog's neck.")
    KLEIN3_PRE = {**PRE, "arch": "flux3klein", "models": {"flux3klein": {}, "dtype": "default"}}
    check("the room's caption comes back as the prose it is",
          route._with_caption(klein3_action, " a dog ", KLEIN3_PRE, True)["caption"], "a dog")
finally:
    route.Image.open, route.media.resolve = _real_open, _real_resolve
    route.refine_routes._backend = _real_backend
    asked.clear()

# ...and the refine button on a Flux 3 Klein still is the same upsampler, by
# the family's own prompting: BFL's instruction for the mode, no JSON prefill,
# and no complaint that a caption did not say what it saw.
_real_picture = route.refine_routes._picture
refined_calls = []
try:
    route.refine_routes._picture = lambda asset: __import__("PIL.Image").Image.new("RGB", (8, 8))

    def refine_backend(block):
        def ask(model, system, message, images, **kw):
            refined_calls.append({"system": system, "message": message, "images": len(images), **kw})
            return "Tie a red bandana around the dog's neck."
        return ask, lambda image: image
    route.refine_routes._backend = refine_backend
    klein3_blob = {"arch": "flux3klein", "prompt": "put a bandana on @img-1", "aspect": "1:1",
                   "short_edge": 1024, "refs": [{"handle": "img-1", "filename": "dog.png"}],
                   "edit_first": True, "loras": []}
    edited = route.refine_routes._run({"kind": "still", "data": klein3_blob, "model": "m"})
    check("a Flux 3 Klein edit refines through BFL's i2i, plain, with its picture",
          ("image-editing model" in refined_calls[0]["system"],
           "User request: put a bandana on image 1" in refined_calls[0]["message"],
           refined_calls[0]["images"], refined_calls[0]["prefill"],
           edited["shots"][0]["body"], edited["problems"]),
          (True, True, 1, "", "Tie a red bandana around the dog's neck.", []))
    refined_calls.clear()
    route.refine_routes._run({"kind": "still", "model": "m",
                              "data": {**klein3_blob, "prompt": "a fox", "refs": [], "edit_first": False}})
    check("...and a still with nothing attached through t2i, the request as typed",
          ("text-to-image model" in refined_calls[0]["system"], refined_calls[0]["message"]),
          (True, "a fox"))

    # A cast member is the pack's, and BFL's instruction cannot know her: the
    # request lists her under it with the one rule kept — write the name — and
    # a caption that only describes her is said, because the name is what puts
    # her pictures and her LoRAs in the render.
    replies = ["@anna, a woman in a red coat, sits at the cafe counter in the first image.",
               "A woman in a red coat sits at the cafe counter."]

    def cast_backend(block):
        def ask(model, system, message, images, **kw):
            refined_calls.append({"message": message})
            return replies.pop(0)
        return ask, lambda image: image
    route.refine_routes._backend = cast_backend
    refined_calls.clear()
    cast_blob = {**klein3_blob, "prompt": "@anna at the counter in @img-1", "edit_first": False,
                 "refs": [{"handle": "img-1", "filename": "cafe.png"},
                          {"handle": "img-2", "filename": "anna.png"}],
                 "subjects": [{"handle": "anna", "from": ["img-2"], "description": "a woman in a red coat"}]}
    named = route.refine_routes._run({"kind": "still", "data": cast_blob, "model": "m"})
    check("the cast is listed under BFL's request, with the images that show them",
          ("User request: @anna at the counter in image 1" in refined_calls[0]["message"],
           "@anna: a woman in a red coat (shown in image 2)" in refined_calls[0]["message"],
           named["problems"]), (True, True, []))
    unnamed = route.refine_routes._run({"kind": "still", "data": cast_blob, "model": "m"})
    check("...and a caption that drops the name is said, by name",
          [p for p in unnamed["problems"] if "@anna" in p],
          ["the rewrite never names @anna — without the name they are not in the render. "
           "Refine again, or write it in."])
finally:
    route.refine_routes._picture = _real_picture
    route.refine_routes._backend = _real_backend

# ---- a render asked for again -----------------------------------------------
#
# Retake and Try again replay an action the turn stamped. The arch on it is the
# rail's at that moment, and the pill may have moved since: a still made on
# Krea, the room switched to Qwen, Retake pressed, must draw on Qwen.

fox = chat.validate({"act": "render", "kind": "still", "prompt": "a fox"}, [])
on_krea = {**fox, "arch": "krea2"}
QWEN_RAIL = {**route._rail({"still_family": "qwen21"}), "edit_arch": None}
check("a stamp follows the rail, not the arch the action was made on",
      route._stamp({}, on_krea, [], QWEN_RAIL, [], held=on_krea)["arch"], "qwen21")
check("a clip is left as it was", route._stamp({}, {**fox, "kind": "video"}, [], QWEN_RAIL, []),
      {**fox, "kind": "video"})

captioned = {**still_action, "caption": GOOD}
magic_on = {**block, "magic": True}
IDEO_STAMP = {**IDEO_RAIL, "edit_arch": None}
try:
    route.refine_routes._backend = stand_in()
    check("the same arch keeps the caption it was written, asking nothing",
          (route._stamp(magic_on, captioned, [], IDEO_STAMP, MEMBER, held=captioned)["caption"], asked),
          (GOOD, []))
    check("moved off Ideogram, the caption is dropped",
          "caption" in route._stamp(magic_on, captioned, [], QWEN_RAIL, MEMBER, held=captioned), False)
    check("and with the switch off, too",
          "caption" in route._stamp(block, captioned, [], IDEO_STAMP, MEMBER, held=captioned), False)
    route.refine_routes._backend = stand_in(GOOD)
    moved = route._stamp(magic_on, {**still_action, "arch": "krea2"}, [], IDEO_STAMP, MEMBER,
                         held={**still_action, "arch": "krea2"})
    check("moved onto Ideogram with the switch on, a caption is written",
          (moved["arch"], len(asked), "caption" in moved), ("ideogram4", 1, True))
finally:
    route.refine_routes._backend = _real_backend
    asked.clear()

_real_stamp_rail = route._stamp_rail
route._stamp_rail = lambda block: (IDEO_STAMP, None)
try:
    body = {"action": {**fox, "arch": "krea2"}, "settings": magic_on, "ledger": [], "piece": {}}
    check("without the model, a caption owed is said rather than written",
          route._again(body, write=False), None)
    route._stamp_rail = lambda block: (QWEN_RAIL, None)
    check("and a stamp that owes none answers inline",
          route._again(body, write=False)["arch"], "qwen21")
    refuses("an action that renders nothing is refused",
            lambda: route._again({**body, "action": {"act": "say", "say": "hi"}}), "nothing to render")
finally:
    route._stamp_rail = _real_stamp_rail

# Ideogram 4.6's magic prompt runs in its own render: the switch puts a flag on
# the action and asks the backend nothing, and the still's blob carries the
# flag with the prose as its prompt.
I46_STAMP = {**route._rail({"still_family": "ideogram46"}), "edit_arch": None}
try:
    route.refine_routes._backend = stand_in()
    stamped = route._stamp(magic_on, on_krea, [], I46_STAMP, [], held=on_krea)
    check("on Ideogram 4.6 the switch is a flag, and no caption is written",
          (stamped["arch"], stamped.get("magic"), "caption" in stamped, asked),
          ("ideogram46", True, False, []))
    check("...nothing is owed, so a retake answers inline",
          route._owes_caption(magic_on, stamped, {}), False)
    check("with the switch off there is no flag",
          "magic" in route._stamp(block, on_krea, [], I46_STAMP, [], held=on_krea), False)
    check("the flag survives the trip back to the render on 4.6 only",
          (route._with_magic(fox, {"magic": True}, {"arch": "ideogram46"}, True).get("magic"),
           "magic" in route._with_magic(fox, {"magic": True}, {"arch": "ideogram4"}, True)),
          (True, False))
finally:
    route.refine_routes._backend = _real_backend
    asked.clear()

# A fresh clip longer than one shot holds well is *offered* as a piece, by
# code and on the model's own reading of the request (`director.wants_plan`):
# the clip still renders, and the turn answers `plan` with why. With the Plan
# switch off the chat is the refiner, and it never starts a project by itself.

def turn_answering(reply, text, strip=()):
    real = route._ask
    route._ask = lambda *_args, **_kw: "```json\n" + json.dumps(reply) + "\n```"
    try:
        return route._run({"messages": [{"role": "user", "text": text}], "ledger": [],
                           "settings": {}, "piece": {}, "strip": list(strip)})
    finally:
        route._ask = real


SEA = {"act": "render", "kind": "video", "prompt": "the sea at dusk, waves rolling in", "say": "Here.",
       "seconds": 40}
ceiling = route._ceiling(route._rail({}))
planned = turn_answering(SEA, "a 40 second video of the sea at dusk")
check("a 40 s clip renders, and offers a plan",
      (planned.get("plan"), planned.get("action", {}).get("seconds"), "held" in planned),
      ("long", min(40, ceiling or 40), False))
check("asked as one continuous shot, it renders as one, with no offer",
      (turn_answering(SEA, "one continuous 40 second shot of the sea").get("action", {}).get("seconds"),
       turn_answering(SEA, "one continuous 40 second shot of the sea").get("plan")),
      (min(40, ceiling or 40), None))
over = turn_answering({**SEA, "seconds": ceiling + 10}, "one continuous shot of the sea")
check("past the family's ceiling it renders at the ceiling and offers a plan",
      (over.get("plan"), over.get("action", {}).get("seconds"), over.get("ceiling")),
      ("ceiling", ceiling, ceiling))
three = turn_answering({**SEA, "seconds": 8}, "three shots of the sea at dusk")
check("three shots named render as one clip and offer a plan",
      (three.get("plan"), "action" in three), ("shots", True))
short_said = turn_answering({**SEA, "seconds": 10}, "a 40 second video of the sea at dusk")
check("the person's 40 s wins over the model's 10",
      (short_said.get("plan"), short_said.get("action", {}).get("seconds")), ("long", min(40, ceiling or 40)))
check("a clip after another keeps the model's length",
      turn_answering({**SEA, "seconds": 6, "after": "clip-1"}, "now 40 seconds more",
                     strip=[{"handle": "clip-1", "seconds": 6}]).get("action", {}).get("seconds"), 6)
check("a short clip renders as it did", turn_answering({**SEA, "seconds": 8}, "the sea at dusk").get("plan"),
      None)

passed("the chat render route builds over the node on the canvas")
