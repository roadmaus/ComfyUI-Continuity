"""`/continuity/splat/*`: the splat bench, served.

Five routes. `status` answers the two questions the bench asks before anybody
presses anything: which of the models this machine has, and where gsplat and
COLMAP stand (`splat.status`, `splat.colmap_status`). `install` puts either
there. `run` validates a
request and queues it. `shelf` lists what has been made, for opening again.
`live` hands over a build's newest snapshot while it runs (`splatlive.py`).

**Install is not on the queue.** It runs pip and a compiler, neither of which
touches the GPU a render is using, and it can take many minutes — a queued
install would hold every render behind it for no reason. It is answered the
way the remote refiner is (`jobs.answer_later`): an id at once, the result on
the websocket. One at a time, enforced in `splat.install`.

**A build is on the queue**, for every reason `jobs.py` gives: TripoSplat and
gsplat are the GPU, Cancel has to reach a training run that would otherwise
take twenty minutes to stop, and the bar is the real one.
"""

import asyncio
import json

from aiohttp import web
from server import PromptServer

from .. import jobs, media, splat, splatlive
from ..guard import same_origin


@PromptServer.instance.routes.get("/continuity/splat/status")
async def get_status(request):
    loop = asyncio.get_running_loop()
    models = await loop.run_in_executor(None, splat.catalogue)
    gsplat = await loop.run_in_executor(None, splat.status)
    colmap = await loop.run_in_executor(None, splat.colmap_status)
    return web.json_response({"models": models, "gsplat": gsplat, "colmap": colmap, "quality": splat.QUALITY})


@PromptServer.instance.routes.get("/continuity/splat/shelf")
async def get_shelf(request):
    loop = asyncio.get_running_loop()
    return web.json_response({"splats": await loop.run_in_executor(None, splat.shelf)})


@PromptServer.instance.routes.get("/continuity/splat/live")
async def get_live(request):
    """The splat as it stands, or the contact sheet of its views. 404 once the
    build is over, which the stage takes to mean the finished one is coming."""
    held = splatlive.get(request.query.get("token"), request.query.get("part"))
    if held is None:
        return web.json_response({"error": "nothing to show"}, status=404)
    data, mime = held
    return web.Response(body=data, content_type=mime, headers={"Cache-Control": "no-store"})


@PromptServer.instance.routes.post("/continuity/splat/install")
@same_origin
async def post_install(request):
    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        body = {}
    work = splat.install_colmap if body.get("what") == "colmap" else splat.install
    answer_id = jobs.answer_later(work, body.get("client_id"), expected=(splat.SplatError,))
    return web.json_response({"answer_id": answer_id})


def _run_job(body):
    """One splat, on the queue. See `creator/jobs.py`."""
    return splat.run(body, jobs.progress())


jobs.register("splat", _run_job)


@PromptServer.instance.routes.post("/continuity/splat/run")
@same_origin
async def post_run(request):
    """Validate, check what is missing, queue.

    Everything knowable now is said now — a missing model, a source that is
    not there, gsplat not ready — as a sentence under the button rather than
    an error dialog once the queue reaches the job.
    """
    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    try:
        settings = splat.spec(body)
    except splat.SplatError as exc:
        return web.json_response({"error": str(exc)}, status=400)

    for path in settings["sources"]:
        try:
            media.resolve(path)
        except media.MediaError as exc:
            return web.json_response({"error": str(exc)}, status=400)

    loop = asyncio.get_running_loop()
    models = await loop.run_in_executor(None, splat.catalogue)
    absent = splat.missing(settings, models)
    if absent:
        names = ", ".join(f"{entry['folder']}/{entry['file']}" for entry in absent)
        return web.json_response({"error": f"missing {names}", "missing": absent}, status=400)
    if settings["mode"] == "scene":
        state = await loop.run_in_executor(None, splat.status)
        if state["state"] != "ready":
            return web.json_response({"error": state.get("reason") or "gsplat is not ready",
                                      "gsplat": state}, status=400)
        if settings["cameras"] == "colmap":
            state = await loop.run_in_executor(None, splat.colmap_status)
            if state["state"] != "ready":
                return web.json_response({"error": state.get("reason") or "COLMAP is not ready",
                                          "colmap": state}, status=400)

    # The request as the job will read it again: only the keys `spec` reads,
    # so nothing the browser added rides into the queue's history.
    job = {key: body.get(key) for key in ("mode", "model", "background", "quality", "cameras", "gaussians",
                                          "seed", "sources", "kinds", "trim", "name", "token")}
    try:
        prompt_id = await jobs.submit("splat", job, body.get("client_id"))
    except jobs.JobError as exc:
        return web.json_response({"error": str(exc)}, status=500)
    return web.json_response({"prompt_id": prompt_id, "name": settings["name"]})
