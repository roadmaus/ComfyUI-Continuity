"""What Organize counts, and what it deletes.

    python3 tests/test_organize.py

Both halves fail quietly. A count that misses a render calls a file unused that
is used every day, and a delete that takes a neighbour's sidecar says nothing
about it. Everything here happens in a temporary directory.
"""

import asyncio
import json
import os
import sys
import tempfile
import types

import layout
from harness import check, passed

HOLD = tempfile.TemporaryDirectory()
ROOT = HOLD.name
LORAS, USER, OUTPUT = (os.path.join(ROOT, name) for name in ("loras", "user", "output"))
for made in (LORAS, USER, OUTPUT):
    os.makedirs(made)

folder_paths = types.ModuleType("folder_paths")
folder_paths.get_user_directory = lambda: USER
folder_paths.get_output_directory = lambda: OUTPUT
folder_paths.get_folder_paths = lambda kind: [LORAS]
sys.modules["folder_paths"] = folder_paths


class _Web:
    @staticmethod
    def json_response(body, status=200):
        return (status, body)


# The queue's own context: a graph built outside it is not a render.
running = types.SimpleNamespace(now=None)
utils = types.ModuleType("comfy_execution.utils")
utils.get_executing_context = lambda: running.now
sys.modules["comfy_execution"] = types.ModuleType("comfy_execution")
sys.modules["comfy_execution.utils"] = utils

pkg = layout.load("lorameta", "neuraltwin", "assets", "usage")
lorameta, usage = pkg.lorameta, pkg.usage


def write(relative, size=1000, root=LORAS):
    path = os.path.join(root, relative)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(b"x" * size)
    return path


def beside(relative, leaving=()):
    path = os.path.join(LORAS, relative)
    return [os.path.basename(found) for found in
            lorameta.companions(path, leaving=[os.path.join(LORAS, other) for other in leaving])]


# ---- which sidecars are whose -----------------------------------------------

for name in ("a/style.safetensors", "a/style.cm-info.json", "a/style.metadata.json", "a/style.civitai.info",
             "a/style.preview.jpeg", "a/style.png", "a/style_0.jpg", "a/style.txt",
             "a/style.safetensors.civitai/meta.json", "a/style.safetensors.civitai/media/001.mp4",
             # Neighbours that only share the beginning of the name.
             "a/style_3.safetensors", "a/style_3.jpg", "a/style_3.json", "a/style v2.safetensors",
             "a/style v2.preview.png", "a/style-notes.txt", "a/style.workflow.json", "a/Style.md"):
    write(name)

OWN = ["style.civitai.info", "style.cm-info.json", "style.metadata.json", "style.png", "style.preview.jpeg",
       "style.safetensors.civitai", "style.txt", "style_0.jpg"]
check("a model's sidecars are the ones named after it", beside("a/style.safetensors"), OWN)
check("a sibling's preview is the sibling's, not picture three", beside("a/style_3.safetensors"),
      ["style_3.jpg", "style_3.json"])

for name in ("two/m.safetensors", "two/m.gguf", "two/m.json", "two/m.safetensors.civitai/meta.json"):
    write(name)
check("two formats of one model share their sidecars, so they stay with the one left",
      beside("two/m.safetensors"), ["m.safetensors.civitai"])
check("...and go when both do", beside("two/m.safetensors", leaving=["two/m.gguf"]),
      ["m.json", "m.safetensors.civitai"])

# ---- the routes -------------------------------------------------------------

handlers = layout.stub_server()
hooks = []
sys.modules["server"].PromptServer.instance.add_on_prompt_handler = hooks.append
routes = types.ModuleType("mmcpkg.server_routes")


def names(kind):
    found = [os.path.relpath(os.path.join(directory, name), LORAS).replace(os.sep, "/")
             for directory, _, files in os.walk(LORAS) for name in files]
    return sorted(name for name in found if name.endswith((".safetensors", ".gguf")))


routes._names = names
routes._kinds = lambda: {"loras"}
routes._kind = lambda request: request.query.get("kind") if request.query.get("kind") == "loras" else None
# Resolves anything, on purpose: what keeps a name inside is the listing.
routes._full_path = lambda kind, name: os.path.join(LORAS, name)
sys.modules["mmcpkg.server_routes"] = pkg.server_routes = routes
sys.modules["mmcpkg.models"] = pkg.models = types.SimpleNamespace(GGUF_FOLDERS={})
guard = types.ModuleType("mmcpkg.guard")
guard.same_origin = lambda handler: handler
sys.modules["mmcpkg.guard"] = pkg.guard = guard
aiohttp = types.ModuleType("aiohttp")
aiohttp.web = _Web
sys.modules["aiohttp"] = aiohttp
import importlib  # noqa: E402

holder = types.ModuleType("mmcpkg.routes")
holder.__path__ = [os.path.join(layout.PY_ROOT, "routes")]
sys.modules["mmcpkg.routes"] = holder
organize = importlib.import_module("mmcpkg.routes.organize")


def post(path, body):
    async def read():
        return body
    return asyncio.run(handlers["/continuity/organize/" + path](types.SimpleNamespace(json=read)))


def ask(*chosen, path="plan", kind="loras"):
    return post(path, {"kind": kind, "names": list(chosen)})


outside = write("keep.safetensors", root=ROOT)
check("the plan counts files, sidecars and bytes, and touches nothing",
      (ask("a/style.safetensors"), len(os.listdir(os.path.join(LORAS, "a")))),
      ((200, {"files": 1, "sidecars": 8, "bytes": 10000}), 17))
check("a name outside the folder is not there to delete",
      ask("../keep.safetensors", path="delete")[1]["failed"],
      [{"name": "../keep.safetensors", "error": "no such file"}])
check("...nor is a file that is no model", ask("a/style.txt", path="delete")[1]["done"], [])
check("...and it is still on disk", os.path.exists(outside), True)
check("a kind the pack does not load is refused", ask("x", kind="custom_nodes")[0], 400)
check("no names is refused", ask()[0], 400)

status, gone = ask("a/style.safetensors", "two/m.safetensors", "two/m.gguf", path="delete")
check("deleting reports what went", (gone["done"], gone["sidecars"], gone["bytes"], gone["failed"]),
      (["a/style.safetensors", "two/m.safetensors", "two/m.gguf"], 10, 14000, []))
check("the neighbours are all still there", sorted(os.listdir(os.path.join(LORAS, "a"))),
      sorted(["style_3.safetensors", "style_3.jpg", "style_3.json", "style v2.safetensors",
              "style v2.preview.png", "style-notes.txt", "style.workflow.json", "Style.md"]))
check("the second format took the shared sidecar with it", os.listdir(os.path.join(LORAS, "two")), [])

# A linked model gives back the link, never what it points at.
write("linked.safetensors", 500, root=ROOT)
try:
    os.symlink(os.path.join(ROOT, "linked.safetensors"), os.path.join(LORAS, "link.safetensors"))
except OSError:
    pass
else:
    ask("link.safetensors", path="delete")
    check("a link is removed and its target kept",
          (os.path.lexists(os.path.join(LORAS, "link.safetensors")),
           os.path.exists(os.path.join(ROOT, "linked.safetensors"))), (False, True))

# ---- the archive -----------------------------------------------------------

AWAY = os.path.join(ROOT, "continuity_archive", "loras")
write("b/put.safetensors")
write("b/put.preview.png")
write("b/put.safetensors.civitai/meta.json")
write("b/stay.safetensors")
status, done = ask("b/put.safetensors", path="archive")
check("archiving takes the sidecars along", (done["done"], done["sidecars"], done["failed"]),
      (["b/put.safetensors"], 2, []))
check("...out of the model folder", os.listdir(os.path.join(LORAS, "b")), ["stay.safetensors"])
check("...to the same place in the archive", sorted(os.listdir(os.path.join(AWAY, "b"))),
      ["put.preview.png", "put.safetensors", "put.safetensors.civitai"])


def back(*chosen, path="archive"):
    return post(path, {"kind": "loras", "names": list(chosen), "archived": True})[1]


write("b/put.safetensors", 5)
check("restoring never writes over a file", back("b/put.safetensors")["failed"],
      [{"name": "b/put.safetensors", "error": "a file of that name is already there"}])
check("...and neither does archiving", ask("b/put.safetensors", path="archive")[1]["done"], [])
check("both are still there", (os.path.getsize(os.path.join(LORAS, "b/put.safetensors")),
                               os.path.getsize(os.path.join(AWAY, "b/put.safetensors"))), (5, 1000))
os.remove(os.path.join(LORAS, "b/put.safetensors"))
check("a name outside the archive cannot be restored", back("../../keep.safetensors")["done"], [])
check("restoring brings everything back", (back("b/put.safetensors")["sidecars"],
                                            sorted(os.listdir(os.path.join(LORAS, "b")))),
      (2, ["put.preview.png", "put.safetensors", "put.safetensors.civitai", "stay.safetensors"]))
check("...and leaves no empty folders behind", os.path.exists(os.path.join(ROOT, "continuity_archive")), False)
ask("b/put.safetensors", path="archive")
check("an archived file can be deleted for good", (back("b/put.safetensors", path="delete")["sidecars"],
                                                    os.path.exists(os.path.join(AWAY, "b/put.safetensors"))), (2, False))
folder_paths.get_folder_paths = lambda kind: [LORAS, os.path.join(LORAS, "b")]
check("the archive is never inside a folder ComfyUI lists",
      set(organize._roots("loras").values()),
      {os.path.join(os.path.realpath(ROOT), "continuity_archive", name) for name in ("loras", "b")})
folder_paths.get_folder_paths = lambda kind: [LORAS]

# ---- what counts as a use ---------------------------------------------------

BLOB = {"models": {"dit": "h3\\base.safetensors"}, "models_spare": {"krea2": {"dit": "spare.safetensors"}},
        "loras": [{"name": "on.safetensors"}, {"name": "off.safetensors", "enabled": False}]}
check("a blob names what it runs: not the muted, not the spare", usage.named({"data": json.dumps(BLOB)}),
      {"h3/base.safetensors", "on.safetensors"})

OURS = {"1": {"class_type": "MiniMaxH3Creator", "inputs": {"creator_data": json.dumps(BLOB)}}}
PLAIN = {"2": {"class_type": "LoraLoader", "inputs": {"lora_name": "plain.safetensors", "model": ["1", 0]}}}


def count():
    return {name: entry["count"] for name, entry in usage.counts()["files"].items()}


check("the queue hook hands the prompt on untouched", hooks[0]({"prompt": {**OURS, **PLAIN}})["prompt"],
      {**OURS, **PLAIN})
check("queueing counts other nodes; ours waits for its graph", count(), {"plain.safetensors": 1})
GRAPH = {"3": {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": "on.safetensors"}},
         "4": {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": "on.safetensors"}}}
usage.rendered(GRAPH)
check("a graph nobody queued is not a render", count(), {"plain.safetensors": 1})
running.now = object()
usage.rendered(GRAPH)
check("a render counts a file once however often it is loaded", count(),
      {"plain.safetensors": 1, "on.safetensors": 1})
check("broken input costs the count and nothing else", (usage.queued([1]), usage.rendered(object())), (None, None))

# ---- the renders from before ------------------------------------------------

from PIL import Image  # noqa: E402
from PIL.PngImagePlugin import PngInfo  # noqa: E402


def render(name, prompt, at):
    info = PngInfo()
    info.add_text("prompt", json.dumps(prompt))
    path = os.path.join(OUTPUT, name)
    Image.new("RGB", (4, 4)).save(path, pnginfo=info)
    os.utime(path, (at, at))


other = json.loads(json.dumps(PLAIN))
other["2"]["inputs"]["seed"] = 2
since = usage.counts()["since"]
render("one.png", {**OURS, **PLAIN}, since - 300)
render("one-again.png", {**OURS, **PLAIN}, since - 200)   # the same queue, a second file
render("two.png", other, since - 100)
render("after.png", other, since + 100)                    # counted as it ran
write("notes.png", root=OUTPUT)                            # no picture at all
usage.recover(OUTPUT).join()
got = usage.counts()
check("old renders are added once per queue", count(),
      {"plain.safetensors": 3, "on.safetensors": 2, "h3/base.safetensors": 1})
check("the last use is the newest file's", round(got["files"]["h3/base.safetensors"]["last"]), round(since - 200))
check("they are read once ever", usage.recover(OUTPUT), None)

usage._data = None
check("...and all of it is still known after a restart", (count(), usage.recover(OUTPUT)),
      ({"plain.safetensors": 3, "on.safetensors": 2, "h3/base.safetensors": 1}, None))

write("plain.safetensors", 700)
listed = asyncio.run(handlers["/continuity/organize"](types.SimpleNamespace(query={"kind": "loras"})))[1]
row = next(entry for entry in listed["files"] if entry["name"] == "plain.safetensors")
check("the listing carries the count and the size", (row["count"], row["size"], listed["reading"]), (3, 700, None))

HOLD.cleanup()
passed("Organize counts every render once, and deletes a model with its own sidecars and nobody else's")
