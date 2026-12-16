"""`/continuity/library`: the prompt library's doors, and its previews' renders.

The store is `creator/library.py`. What is here is what needs a server: JSON in
and out, and a preview drawn on ComfyUI's queue.

**A preview is an ordinary headless render** (`routes/render.py`), so it waits
its turn behind a film, Cancel reaches it, and it runs on the weights this
machine has picked. It is saved under an output folder of its own and moved
from there into the library when the queue is done with it (`_land`), so the
gallery does not fill with reference figures. Each press has a folder name of
its own: the seed and words of a preview are fixed, and a second press with the
same prompt would be answered from ComfyUI's cache with a file that has been
moved away.

Which previews are on their way is kept in memory only. A restart drops the
queue as well, so an entry without a picture is then simply one without a
picture, with a button beside it.
"""

import asyncio
import functools
import json
import logging
import os
import secrets

from aiohttp import web

from server import PromptServer

from .. import library
from ..guard import same_origin

log = logging.getLogger(__name__)

# Said to every tab when a preview lands or fails: `{id, state, error}`.
EVENT = "mmc_library"
SHELF = "continuity-library"
LOOK_EVERY = 1.0

# entry id -> {"state": "rendering"} or {"state": "failed", "error": ...}
RENDERS = {}
# The tasks waiting on the queue: the loop itself keeps only weak references.
_waiting = set()


def library_root():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), "continuity", "library")


async def _off_loop(work, *args, **kwargs):
    return await asyncio.get_running_loop().run_in_executor(None, functools.partial(work, *args, **kwargs))


def _state():
    out = library.state(library_root())
    for item in out["entries"]:
        item["render"] = RENDERS.get(item["id"])
    return out


# ---- previews --------------------------------------------------------------------


def _build(ident, now=""):
    """The blocking half of a preview -> `(prompt, meta)`. `now` is the image
    family the person is working with, see `library.drawer`. Raises a
    `ValueError` with the reason where this machine cannot draw one."""
    from .. import server_routes
    from . import render

    root = library_root()
    asked = library.preview_request(root, ident)
    families = render._machine()["families"]
    family = library.drawer(families, library.load(root)["settings"]["family"], now)
    if not family:
        raise ValueError("no image model is set up on this machine yet, so there is nothing to draw previews with")
    held = next((f for f in families if f["id"] == family), None)
    if held is None or not held["ready"]:
        raise ValueError(f"the preview model {held['label'] if held else family} is not set up on this machine. Pick another in the library's settings")
    body = {"family": family, "prompt": asked["prompt"], "still": True, "aspect": asked["aspect"],
            "seed": asked["seed"], "output_prefix": f"{SHELF}/{secrets.token_hex(6)}/preview"}
    fast = bool((held.get("fast") or {}).get("switch"))
    try:
        built = render._render({**body, "fast": fast})
        if "problem" in built:
            raise ValueError(built["problem"])
    except render.headless.HeadlessError:
        # No distillation to be had, or several to choose from: the model's own
        # steps then. A preview is a picture, not the hour a clip is, and the
        # record below says which it was.
        fast = False
        built = render._render({**body, "fast": False})
    except server_routes.COMPILE_FAILURES as problem:
        raise ValueError(str(problem)) from None
    if "problem" in built:
        raise ValueError(built["problem"])
    return built["prompt"], {"family": family, "label": held["label"], "seed": asked["seed"],
                             "template": asked["template"], "fast": fast}


async def _finished(prompt_id):
    """Wait until the queue is done with a prompt -> its history, or None for
    one taken off the queue before it ran."""
    queue = PromptServer.instance.prompt_queue
    while True:
        await asyncio.sleep(LOOK_EVERY)
        running, pending = queue.get_current_queue_volatile()
        held = any(item[1] == prompt_id for item in (*running, *pending))
        # Asked after the queue: what has just left it is in the history.
        done = queue.get_history(prompt_id=prompt_id).get(prompt_id)
        if done is not None or not held:
            return done


def _land(ident, history, meta):
    """Move a finished render into the library."""
    import folder_paths

    saved = next((picture for output in (history.get("outputs") or {}).values()
                  for picture in output.get("mmc_image") or []), None)
    if saved is None:
        status = history.get("status") or {}
        why = next((detail.get("exception_message") for name, detail in status.get("messages") or []
                    if name == "execution_error"), None)
        raise ValueError(str(why or "the render ended without a picture").strip())
    base = os.path.realpath(folder_paths.get_output_directory())
    folder = os.path.realpath(os.path.join(base, saved.get("subfolder") or ""))
    path = os.path.join(folder, os.path.basename(saved["filename"]))
    library.keep_preview(library_root(), ident, path, meta)
    # Only ever out of the shelf this module renders into.
    shelf = os.path.join(base, SHELF)
    if os.path.dirname(folder) == shelf:
        os.remove(path)
        for empty in (folder, shelf):
            try:
                os.rmdir(empty)
            except OSError:
                break


def _tell(ident, state, error=""):
    PromptServer.instance.send_sync(EVENT, {"id": ident, "state": state, "error": error})


async def _draw(ident, now=""):
    """Queue one entry's preview and wait for it. Never raises: a preview that
    could not be drawn is said on the entry, and the entry is there either way."""
    from .. import jobs

    token = RENDERS[ident] = {"state": "rendering"}
    try:
        prompt, meta = await _off_loop(_build, ident, now)
        history = await _finished(await jobs.enqueue(prompt))
        # Asked for again meanwhile, with other words: the newer one lands.
        if RENDERS.get(ident) is not token:
            return
        if history is None:
            raise ValueError("the render was taken off the queue")
        await _off_loop(_land, ident, history, meta)
    except Exception as problem:  # noqa: BLE001 — said on the entry, not swallowed
        if RENDERS.get(ident) is not token:
            return
        if not isinstance(problem, ValueError):
            log.exception("[Continuity] a library preview failed")
        RENDERS[ident] = {"state": "failed", "error": str(problem)}
        _tell(ident, "failed", str(problem))
        return
    RENDERS.pop(ident, None)
    _tell(ident, "done")


def draw(idents, now=""):
    """Queue previews for these entries. Must be called on the event loop."""
    now = str(now or "")
    for ident in idents:
        task = asyncio.get_running_loop().create_task(_draw(ident, now))
        _waiting.add(task)
        task.add_done_callback(_waiting.discard)
        RENDERS[ident] = {"state": "rendering"}


# ---- doors -----------------------------------------------------------------------


@PromptServer.instance.routes.get("/continuity/library")
async def whole(request):
    """-> `{settings, categories, presets, entries, marks, template_version}`."""
    return web.json_response(await _off_loop(_state))


@PromptServer.instance.routes.get("/continuity/library/families")
async def families(request):
    """The image models there are, and which of them can draw here ->
    `{families: [{id, label, ready}], quickest}`."""
    def read():
        from . import render

        listed = [f for f in render._machine()["families"] if "still" in f["produces"]]
        return {"families": [{"id": f["id"], "label": f["label"], "ready": f["ready"]} for f in listed],
                "quickest": library.quickest(listed)}

    return web.json_response(await _off_loop(read))


@PromptServer.instance.routes.get("/continuity/library/preview")
async def preview(request):
    """`?id=` -> the entry's picture."""
    try:
        path = library.preview_path(library_root(), request.query.get("id", ""))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)
    if not os.path.isfile(path):
        return web.json_response({"error": "there is no preview of that yet"}, status=404)
    return web.FileResponse(path, headers={"Cache-Control": "private, max-age=86400"})


def _door(path):
    """A POST that reads a JSON object, and answers a `ValueError` as a 400
    with its sentence."""
    def wrap(handler):
        @PromptServer.instance.routes.post(f"/continuity/library/{path}")
        @same_origin
        @functools.wraps(handler)
        async def answer(request):
            try:
                body = await request.json()
            except ValueError:
                body = None
            if not isinstance(body, dict):
                return web.json_response({"error": "expected a JSON body"}, status=400)
            try:
                return web.json_response(await handler(body))
            except ValueError as problem:
                return web.json_response({"error": str(problem)}, status=400)
        return answer
    return wrap


def _drawn(item):
    return {**item, "render": RENDERS.get(item["id"])}


@_door("entry")
async def put_entry(body):
    """`{entry, id?, origin?, copy?, now?}` -> `{entry}`. A new one, or one
    whose words changed, has its preview queued. `now`, here and below, is the
    image family in use (`library.drawer`)."""
    if not isinstance(body.get("entry"), dict):
        raise ValueError("expected an entry")
    item, redraw = await _off_loop(library.save_entry, body["entry"], library_root(), body.get("id") or None,
                                   body.get("origin") or "user", body.get("copy") is True)
    if redraw:
        draw([item["id"]], body.get("now"))
    return {"entry": _drawn(item)}


@_door("entry/remove")
async def drop_entry(body):
    """`{id}` -> `{entry}`, the one taken out."""
    gone = await _off_loop(library.remove_entry, body.get("id"), library_root())
    RENDERS.pop(gone["id"], None)
    return {"entry": gone}


@_door("mark")
async def put_mark(body):
    """`{id, pinned?, used?}` -> `{mark}`."""
    return {"mark": await _off_loop(library.mark, body.get("id"), library_root(), body.get("pinned"), body.get("used") is True)}


@_door("category")
async def put_category(body):
    """`{category, id?, origin?}` -> `{category}`. A changed preset draws its
    entries again."""
    if not isinstance(body.get("category"), dict):
        raise ValueError("expected a category")
    held, redraw = await _off_loop(library.save_category, body["category"], library_root(), body.get("id") or None,
                                   body.get("origin") or "user")
    draw(redraw, body.get("now"))
    return {"category": held}


@_door("category/remove")
async def drop_category(body):
    """`{id, to?}` -> `{moved}`: its entries go to the category `to`, or with it."""
    moved = await _off_loop(library.remove_category, body.get("id"), library_root(), body.get("to") or None)
    draw(moved, body.get("now"))
    return {"moved": moved}


@_door("settings")
async def put_settings(body):
    """`{save?, family?}` -> `{settings}`."""
    return {"settings": await _off_loop(library.set_settings, body, library_root())}


@_door("render")
async def render_previews(body):
    """`{ids}` -> `{queued}`. The previews there are stay until new ones land."""
    asked = body.get("ids")
    if not isinstance(asked, list) or not asked or len(asked) > 200:
        raise ValueError("expected the ids of the entries to draw")
    data = await _off_loop(library.load, library_root())
    idents = [library.entry(data, ident)["id"] for ident in dict.fromkeys(str(i) for i in asked)]
    idents = [ident for ident in idents if (RENDERS.get(ident) or {}).get("state") != "rendering"]
    draw(idents, body.get("now"))
    return {"queued": idents}


@_door("reference")
async def as_reference(body):
    """`{id}` -> `{filename}`: the preview as a file in the input folder, which
    is what a film can cite. A copy, so that a film keeps its picture when the
    entry is drawn again or deleted."""
    def copy():
        import shutil

        import folder_paths

        root = library_root()
        item = library.entry(library.load(root), body.get("id"))
        path = library.preview_path(root, item["id"])
        if not item["preview"] or not os.path.isfile(path):
            raise ValueError("that entry has no preview yet")
        name = f"{SHELF}/{item['id']}-{item['preview']['stamp']}.webp"
        target = os.path.join(folder_paths.get_input_directory(), *name.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if not os.path.isfile(target):
            shutil.copyfile(path, target)
        return {"filename": name}

    return await _off_loop(copy)
