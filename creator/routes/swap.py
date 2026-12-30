"""`/continuity/swap/run`: one of the cast in somebody else's place.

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
     "strength": 1.0, "seed": 7, "short_edge": 768, "recipe": "bfs_v1_1"}

Answers `{prompt_id, recipe, distill, seed, frames, canvas, notes}`, or
`{problem}` with a 400. `distill.fallback` says that the recipe's own distill is
not installed and another one stood in.

**It refuses every request until phase 0 has been measured** (`swap.PHASE_0`).
"""

import asyncio
import os
import random

from aiohttp import web

from server import PromptServer

from .. import canvas, jobs, media, models as core_models, server_routes, settings
from ..families import manifest
from ..families.h3 import declare, swap, swappass
from ..guard import same_origin
from . import chat as room

FAMILY = declare.ID
RULES = declare.RULES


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


def _clip(body):
    """The clip and the span of it -> `(name, (start, end), header, frames)`."""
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
            f"{recipe['label']} cannot run yet: {', '.join(waiting)} still to be measured. "
            f"Run tools/swap_phase0.py and fill them in in creator/families/h3/swap.py.")

    clip, span, header, frames = _clip(body)
    picture = _picture(body)
    prompt = swap.compose(recipe, body.get("details"), who)
    width, height, _, _ = canvas.canvas_from_image(
        header["width"], header["height"],
        _number(body, "short_edge", RULES.native_short_edge), RULES)
    seed = int(_number(body, "seed", random.getrandbits(32)))
    if not 0 <= seed <= 0xffffffffffffffff:
        raise swap.SwapError("seed must be a whole number from 0 up.")

    notes = []
    if frames < RULES.trained_min_frames:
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
        filename_prefix=swappass.prefix(clip, _text(body, "name") or picture))
    return {"prompt": graph, "recipe": recipe["key"], "distill": distill, "seed": seed,
            "frames": frames, "canvas": [width, height], "notes": notes}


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
