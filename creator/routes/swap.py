"""`/continuity/swap/…`: one of the cast in somebody else's place.

`GET /swap` says what is installed, `/swap/pick` outlines who was clicked,
`/swap/who` puts that person into words, `/swap/looks` puts the replacement
into words, and `/swap/run` queues the swap.

A clip, a picture, the words for who is in the picture, and optionally a phrase
for who in the clip they replace. What is queued is an ordinary render, so
Cancel, the progress bar and `/history` treat it as one, and the file lands on
the `continuity/swapped` shelf under `mmc_video`.

Request (POST, JSON):

    {"clip": "walk.mp4",               # input/ name, or "x.mp4 [output]"
     "trim": [0.0, 5.2],               # seconds; left out, the whole clip
     "picture": "anna.png",            # what goes in as <Picture 1>
     "details": "Female, tall, ...",   # who that is, head to foot, gender first
     "who": "the man on the left",     # left out, the main subject
     "name": "anna",                   # only names the file
     "strength": 1.0, "seed": 7, "short_edge": 768, "recipe": "bfs_v1_1",
     "test": true}                     # small and short; see `TEST_EDGE`

Answers `{prompt_id, recipe, distill, seed, frames, span, canvas, notes}`, or
`{problem}` with a 400. `distill.fallback` says that the recipe's own distill is
not installed and another one stood in.

**It refuses every request while a recipe has a value missing** (`swap.PHASE_0`).
"""

import asyncio
import os
import random

from aiohttp import web

from server import PromptServer

from .. import (canvas, crop as framing, jobs, media, models as core_models, plate, refine_routes,
                server_routes, settings, swappick, swapwords)
from ..families import manifest, refine
from ..families.h3 import declare, swap, swappass
from ..guard import same_origin
from . import chat as room

FAMILY = declare.ID
RULES = declare.RULES

# The quick test: as many frames as the model was trained on at least, at half
# the size. A shorter one at full size is further from what H3 has seen, and so
# says less about the whole clip. Which predicts better is still to be measured
# (§3 of the spec); neither is a preview of the exact result.
TEST_EDGE = 384
TEST_FRAMES = RULES.trained_min_frames


def _text(body, key):
    value = body.get(key)
    return value.strip() if isinstance(value, str) else ""


def _number(body, key, fallback):
    value = body.get(key)
    if value is None:
        return fallback
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        raise swap.SwapError(f"{key} must be a number.")
    return value


def _clip(body, most=None):
    """The clip and the span of it -> `(name, (start, end), header, frames)`.
    `most` cuts the span to that many frames."""
    name = _text(body, "clip")
    if not name:
        raise swap.SwapError("pick a clip to swap somebody in.")
    path = media.resolve(name)
    try:
        header = server_routes._read_header(path)
    except Exception as problem:  # noqa: BLE001 — whatever the decoder calls it
        raise swap.SwapError(f"{name!r} could not be read as a clip: {problem}") from problem
    if not header.get("duration") or not header.get("width"):
        raise swap.SwapError(f"{name!r} is not a clip.")

    whole = header["duration"]
    trim = body.get("trim")
    if trim is None:
        start, end = 0.0, whole
    else:
        if not isinstance(trim, (list, tuple)) or len(trim) != 2 \
                or any(isinstance(t, bool) or not isinstance(t, (int, float)) for t in trim):
            raise swap.SwapError("trim must be [start, end] in seconds.")
        start, end = max(0.0, float(trim[0])), min(whole, float(trim[1]))
    if most:
        end = min(end, start + most / RULES.fps)
    frames = round((end - start) * RULES.fps)
    if frames < 1:
        raise swap.SwapError("that span has no frames in it.")
    if frames > RULES.trained_max_frames:
        raise swap.SwapError(
            f"that is {frames} frames, and one swap holds {RULES.trained_max_frames} "
            f"(about {RULES.trained_max_frames / RULES.fps:.0f} seconds). Trim the clip.")
    return name, (start, end), header, frames


def _picture(body):
    name = _text(body, "picture")
    if not name:
        raise swap.SwapError("the swap needs a picture of who takes their place.")
    path = media.resolve(name)
    if os.path.splitext(path)[1].lower() not in server_routes._STILL_SUFFIXES:
        raise swap.SwapError(f"{name!r} is not a picture.")
    return name


def _run(body):
    """The blocking half. -> `{"prompt", ...the answer}`."""
    installed = server_routes._lora_names()
    recipe, lora = swap.pick(installed, _text(body, "recipe"))
    distill = swap.distill(recipe, installed)
    who = _text(body, "who")
    waiting = swap.pending(recipe, who)
    if waiting:
        raise swap.SwapError(
            f"{recipe['label']} cannot run yet: {', '.join(waiting)} not known. "
            f"They belong in creator/families/h3/swap.py.")

    test = body.get("test") is True
    clip, span, header, frames = _clip(body, TEST_FRAMES if test else None)
    picture = _picture(body)
    prompt = swap.compose(recipe, body.get("details"), who)
    width, height, _, _ = canvas.canvas_from_image(
        header["width"], header["height"],
        TEST_EDGE if test else _number(body, "short_edge", RULES.native_short_edge), RULES)
    seed = int(_number(body, "seed", random.getrandbits(32)))
    if not 0 <= seed <= 0xffffffffffffffff:
        raise swap.SwapError("seed must be a whole number from 0 up.")

    notes = []
    if frames < RULES.trained_min_frames and not test:
        notes.append(f"H3 was trained on clips of {RULES.trained_min_frames} frames "
                     f"(about {RULES.trained_min_frames / RULES.fps:.0f} seconds) and up; "
                     f"this one is {frames}.")

    machine = settings.load()
    stored = machine.get("weights") or {}
    family = manifest.describe(FAMILY)
    picked = room._picked(family, stored, core_models.available())
    graph = swappass.build(
        recipe=recipe, lora=lora, distill=distill, prompt=prompt,
        strength=_number(body, "strength", recipe["strength"]),
        clip=clip, span=span, canvas=(width, height), picture=picture, seed=seed,
        models=room._video_models(family, stored, {}, picked),
        accel=(machine.get("accel") or {}).get(FAMILY),
        filename_prefix=swappass.prefix(clip, _text(body, "name") or picture, test))
    return {"prompt": graph, "recipe": recipe["key"], "distill": distill, "seed": seed,
            "frames": frames, "span": list(span), "canvas": [width, height], "notes": notes}


@PromptServer.instance.routes.post("/continuity/swap/run")
@same_origin
async def run(request):
    """Queue one swap."""
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"problem": "the request body was not JSON"}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"problem": "the request body must be a JSON object"}, status=400)
    loop = asyncio.get_running_loop()
    try:
        # `ValueError` is what every refusal in here is, the media and weight
        # readers' included.
        built = await loop.run_in_executor(None, _run, body)
    except ValueError as problem:
        return web.json_response({"problem": str(problem)}, status=400)
    try:
        prompt_id = await jobs.enqueue(built.pop("prompt"), body.get("client_id"))
    except jobs.JobError as problem:
        return web.json_response({"problem": str(problem)}, status=500)
    return web.json_response({"prompt_id": prompt_id, **built})


# --- what the bench asks before that --------------------------------------------


def _segmenter():
    """The SAM 3 file: the one picked as H3's face detector, or the one there is."""
    picked = ((settings.load().get("weights") or {}).get(FAMILY) or {}).get("sam3")
    return str(picked or "") or plate.default_models()["segment"]


def _status():
    """What this machine has for a swap. Nothing is loaded."""
    installed = server_routes._lora_names()
    recipes = []
    for recipe in swap.RECIPES:
        try:
            found = swap.pick(installed, recipe["key"])[1]
        except swap.SwapError:
            found = ""
        row = {"key": recipe["key"], "label": recipe["label"], "source": recipe["source"],
               "needs": recipe["file"], "installed": found, "strength": recipe["strength"],
               "pending": swap.pending(recipe), "distill": None}
        try:
            row["distill"] = swap.distill(recipe, installed)
        except swap.SwapError:
            pass
        if row["distill"] and row["distill"]["strength"] is swap.PHASE_0:
            row["distill"] = {**row["distill"], "strength": None}
        recipes.append(row)
    return {"recipes": recipes, "segment": bool(_segmenter()),
            "cutout": bool(plate.default_models()["cutout"]), "backdrop": declare.REF_BACKDROP, "fps": RULES.fps,
            "min_frames": RULES.trained_min_frames, "max_frames": RULES.trained_max_frames,
            "test_frames": TEST_FRAMES}


@PromptServer.instance.routes.get("/continuity/swap")
async def status(request):
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _status))


def _asked(body):
    """Which frame, and where on it -> the arguments `swappick` takes."""
    name = _text(body, "clip")
    if not name:
        raise swap.SwapError("pick a clip first.")
    return name, float(_number(body, "at", 0.0)), swappick.points_of(body.get("points")), _segmenter()


def _pick(body):
    _, mask = swappick.pick(*_asked(body))
    return {"outline": swappick.outline(mask)}


def _words(body, look_schema):
    """The refiner's model as `(ask, look)`, answering to a schema."""
    chat, look = refine_routes._backend(body)
    options = {"schema": look_schema} if body.get("backend") == "remote" else {}

    def ask(system, message, pictures):
        return chat(body.get("model") or "", system, message, pictures,
                    # Reading a picture, not writing: the coolest the dial goes
                    # without repeating itself.
                    temperature=0.2, seed=body.get("seed", -1),
                    max_tokens=body.get("max_tokens") or swapwords.REPLY_TOKENS,
                    prefill="", **options)

    return ask, look


def _who(body):
    # Off the queue only what is already in hand may be used: `swappick`.
    find = swappick.recall if body.get("backend") == "remote" else swappick.pick
    marked, close = swappick.pictures(*find(*_asked(body)))
    ask, look = _words(body, swapwords.WHO_SCHEMA)
    return {"who": swapwords.who(ask, look(marked), look(close))}


def _looks(body):
    from PIL import Image, ImageOps

    name = _picture(body)
    path = media.resolve(name)
    # A member's picture may be framed to them alone; the one beside them is not
    # who this is about.
    crop = framing.parse(body.get("crop"), name)
    ask, look = _words(body, swapwords.LOOKS_SCHEMA)
    with Image.open(path) as opened:
        picture = look(framing.pil(ImageOps.exif_transpose(opened).convert("RGB"), crop))
    written = body.get("written")
    return swapwords.looks(ask, picture, written if isinstance(written, list) else ())


def _job(work):
    def run_job(body):
        try:
            return work(body)
        except (refine.RefineError, ValueError) as problem:
            raise jobs.JobError(str(problem)) from problem
    return run_job


jobs.register("swap_pick", _job(_pick))
jobs.register("swap_who", _job(_who))
jobs.register("swap_looks", _job(_looks))


async def _start(request, kind, work, worded):
    """Queue one of the three, or answer it off the queue where a remote model
    does the work. `worded` is whether a language model is needed at all."""
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"error": "the request body was not JSON"}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"error": "the request body was not an object"}, status=400)
    if worded and not _text(body, "model"):
        return web.json_response({"error":
            "No model chosen. Pick one that can see pictures in the refiner's settings."}, status=400)
    if worded and body.get("backend") == "remote":
        answer_id = jobs.answer_later(lambda: work(body), body.get("client_id"),
                                      (refine.RefineError, ValueError))
        return web.json_response({"answer_id": answer_id})
    try:
        prompt_id = await jobs.submit(kind, body, body.get("client_id"))
    except jobs.JobError as problem:
        return web.json_response({"error": str(problem)}, status=500)
    return web.json_response({"prompt_id": prompt_id})


@PromptServer.instance.routes.post("/continuity/swap/pick")
@same_origin
async def pick(request):
    """Outline who was clicked. `{outline}` follows on the socket."""
    return await _start(request, "swap_pick", _pick, False)


@PromptServer.instance.routes.post("/continuity/swap/who")
@same_origin
async def who(request):
    """Who was clicked, as a phrase. `{who}` follows on the socket."""
    return await _start(request, "swap_who", _who, True)


@PromptServer.instance.routes.post("/continuity/swap/looks")
@same_origin
async def looks(request):
    """Who is in the replacement's picture. `{gender, looks}` follows."""
    return await _start(request, "swap_looks", _looks, True)
