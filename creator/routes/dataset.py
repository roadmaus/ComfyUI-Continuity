"""`/continuity/dataset`: the Dataset bench's doors.

The store is `creator/dataset.py`. The status is part of the answer: 404 for a
set that is not there, 409 for a save from a tab that is behind, 400 for a
document that cannot be kept, each with a sentence in `error`.
"""

import asyncio
import functools
import os

from aiohttp import web

from server import PromptServer

from .. import dataset
from ..guard import same_origin


def dataset_root():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), "continuity", "datasets")


def _gone(held):
    """The ids of the files whose source is no longer in ComfyUI's folders."""
    import folder_paths

    return [file["id"] for file in held["files"] if not folder_paths.exists_annotated_filepath(file["file"])]


async def _answer(work, *args):
    """Run the blocking half off the loop, and say a refusal with its status."""
    try:
        return web.json_response(await asyncio.get_running_loop().run_in_executor(None, functools.partial(work, *args)))
    except dataset.Conflict as problem:
        return web.json_response({"error": str(problem)}, status=409)
    except dataset.Missing as problem:
        return web.json_response({"error": str(problem)}, status=404)
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)
    except OSError as problem:
        return web.json_response({"error": f"the set's folder could not be used: {problem}"}, status=500)


async def _body(request):
    try:
        body = await request.json()
    except ValueError:
        body = None
    return body if isinstance(body, dict) else {}


@PromptServer.instance.routes.get("/continuity/dataset/list")
async def every(request):
    """-> `{sets: [{id, name, teaches, shown, files, captioned, cover, changed}], models}`."""
    return await _answer(lambda: {"sets": dataset.listing(dataset_root()), "models": dataset.models()})


@PromptServer.instance.routes.get("/continuity/dataset/set")
async def one(request):
    """`?id=` -> `{set, facts, gone, models}`."""
    def read(ident):
        held = dataset.load(dataset_root(), ident)
        return {"set": held, "facts": dataset.facts(dataset_root(), ident), "gone": _gone(held),
                "models": dataset.models()}

    return await _answer(read, request.query.get("id", ""))


@PromptServer.instance.routes.post("/continuity/dataset/save")
@same_origin
async def save(request):
    """`{set}` -> `{id, rev}`. A set without an id is a new one."""
    body = await _body(request)
    return await _answer(lambda: dataset.save(dataset_root(), body.get("set")))


@PromptServer.instance.routes.post("/continuity/dataset/remove")
@same_origin
async def remove(request):
    """`{id}` -> `{id}`. The set moves to `.removed/`; nothing is deleted."""
    body = await _body(request)
    return await _answer(lambda: dataset.remove(dataset_root(), body.get("id")))
