"""The manager's Organize: every model file of one folder, and deleting some.

A listing of its own rather than the card grid's. That one describes only the
newest `MAX_LORAS` files, and what anybody clears out is the oldest. Nothing is
read here but sizes, dates and the use count, so the whole folder is one quick
answer; the client asks for the sidecars of the rows it is showing.

Deleting is permanent, as it is in the gallery: the point is the disk space, and
a system trash would keep holding it. The client asks `plan` first, so what is
confirmed is the number of files and bytes that will really go.

Archiving is the way back: the file and its sidecars move to `ARCHIVE`, a folder
beside the model folder they were in, under the same relative name. On the same
disk that is a rename whatever the size, and outside every folder ComfyUI lists
the file is gone from all of its menus. It frees no space, and says so.
"""

import asyncio
import os

import folder_paths
from aiohttp import web
from server import PromptServer

from .. import lorameta, models, server_routes, usage
from ..guard import same_origin

if hasattr(PromptServer.instance, "add_on_prompt_handler"):
    def _count(data):
        usage.queued(data.get("prompt"))
        return data

    PromptServer.instance.add_on_prompt_handler(_count)


ARCHIVE = "continuity_archive"


def _roots(kind):
    """`{model folder: its archive}` for every folder this kind is read from."""
    def folders(key):
        try:
            return [os.path.realpath(path) for path in folder_paths.get_folder_paths(key)]
        except Exception:  # noqa: BLE001 — an unconfigured key has no folders
            return []

    listed = {path for each in server_routes._kinds() for path in folders(each)}
    found = {}
    for root in [*folders(kind), *folders(models.GGUF_FOLDERS.get(kind, kind))]:
        # Beside the folder, and further up when that is itself a model folder:
        # an archive inside one would be listed like everything else in it.
        above = os.path.dirname(root)
        while any(above == path or above.startswith(path + os.sep) for path in listed):
            above = os.path.dirname(above)
        found[root] = os.path.join(above, ARCHIVE, os.path.basename(root))
    return found


def _archived(kind):
    """`{name: (path, where it goes back to)}` for every archived model file."""
    found = {}
    for root, archive in _roots(kind).items():
        for directory, _, names in os.walk(archive):
            for filename in names:
                if not filename.lower().endswith(lorameta.MODEL_FILES):
                    continue
                path = os.path.join(directory, filename)
                name = os.path.relpath(path, archive).replace(os.sep, "/")
                found.setdefault(name, (path, os.path.join(root, *name.split("/"))))
    return found


def _paths(kind, names, archived=False):
    """`{name: path}` for the names that are listed in this folder right now.

    Checked against the listing and not just resolved: the listing holds only
    model files under the folders ComfyUI is set up with, so nothing else can
    be named here whatever the request says.
    """
    if archived:
        held = _archived(kind)
        return {name: held[name][0] for name in names if name in held}
    listed = set(server_routes._names(kind))
    found = {}
    for name in names:
        path = server_routes._full_path(kind, name) if name in listed else None
        if path is not None:
            found[name] = path
    return found


def _collect(kind):
    usage.recover(folder_paths.get_output_directory())
    counted = usage.counts()

    def rows(pairs):
        for name, path in pairs:
            if path is None:
                continue
            try:
                stat = os.stat(path)
            except OSError:
                continue
            used = counted["files"].get(name) or {}
            yield {"name": name, "size": stat.st_size, "mtime": stat.st_mtime,
                   "count": used.get("count", 0), "last": used.get("last", 0)}

    names = server_routes._names(kind)
    return {"files": list(rows((name, server_routes._full_path(kind, name)) for name in names)),
            "archived": list(rows((name, held[0]) for name, held in _archived(kind).items())),
            "archive": list(dict.fromkeys(_roots(kind).values())),
            "since": counted["since"], "reading": counted["reading"]}


def _plan(kind, names, archived=False):
    paths = list(_paths(kind, names, archived).values())
    beside = {extra for path in paths for extra in lorameta.companions(path, leaving=paths)}
    return {"files": len(paths), "sidecars": len(beside),
            "bytes": sum(lorameta.weight(path) for path in [*paths, *beside])}


def _delete(kind, names, archived=False):
    return _each(names, _paths(kind, names, archived), lambda name, path: lorameta.remove(path))


def _archive(kind, names, archived=False):
    """Into the archive, or with `archived` back out of it."""
    if archived:
        held = _archived(kind)
        done = _each(names, {name: held[name][0] for name in names if name in held},
                     lambda name, path: lorameta.move(path, held[name][1]))
        for name in done["done"]:
            _prune(os.path.dirname(held[name][0]))
        return done
    roots = _roots(kind)

    def put_away(name, path):
        # The folder a file is listed under is what its name hangs off.
        root = os.path.realpath(path[:-len(name)])
        if root not in roots:
            return {"gone": False, "sidecars": 0, "bytes": 0, "error": "not in a model folder"}
        return lorameta.move(path, os.path.join(roots[root], *name.split("/")))

    return _each(names, _paths(kind, names), put_away)


def _prune(directory):
    """Take away the archive's folders that have nothing left in them."""
    while ARCHIVE in directory.split(os.sep):
        try:
            os.rmdir(directory)
        except OSError:
            return
        directory = os.path.dirname(directory)


def _each(names, found, act):
    done = {"done": [], "sidecars": 0, "bytes": 0, "failed": []}
    for name in names:
        if name not in found:
            done["failed"].append({"name": name, "error": "no such file"})
            continue
        removed = act(name, found[name])
        done["sidecars"] += removed["sidecars"]
        done["bytes"] += removed["bytes"]
        if removed["gone"]:
            done["done"].append(name)
        if removed["error"]:
            done["failed"].append({"name": name, "error": removed["error"]})
    lorameta.forget()
    return done


async def _asked(request):
    """-> `(kind, names, archived)` of a request body, or None when it is not one."""
    body = await request.json()
    if not isinstance(body, dict):
        return None
    kind, names = body.get("kind"), body.get("names")
    if not isinstance(kind, str) or kind not in server_routes._kinds():
        return None
    if not isinstance(names, list) or not names or not all(isinstance(name, str) for name in names):
        return None
    return kind, list(dict.fromkeys(names)), body.get("archived") is True


@PromptServer.instance.routes.get("/continuity/organize")
async def list_organize(request):
    kind = server_routes._kind(request)
    if kind is None:
        return web.json_response({"error": "no such model folder"}, status=404)
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _collect, kind))


@PromptServer.instance.routes.post("/continuity/organize/plan")
@same_origin
async def plan_organize(request):
    asked = await _asked(request)
    if asked is None:
        return web.json_response({"error": "a model folder and a list of names"}, status=400)
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _plan, *asked))


@PromptServer.instance.routes.post("/continuity/organize/delete")
@same_origin
async def delete_organize(request):
    asked = await _asked(request)
    if asked is None:
        return web.json_response({"error": "a model folder and a list of names"}, status=400)
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _delete, *asked))


@PromptServer.instance.routes.post("/continuity/organize/archive")
@same_origin
async def archive_organize(request):
    asked = await _asked(request)
    if asked is None:
        return web.json_response({"error": "a model folder and a list of names"}, status=400)
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _archive, *asked))
