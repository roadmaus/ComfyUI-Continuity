"""What the Dataset bench's requests ask a model for: no thinking, whatever the
refiner is set to, on a server and in ComfyUI.

    python3 tests/test_dataset_route.py

`routes/dataset.py` is imported over a stub server; the two backends' `chat` are
stood in for and keep what they were given.
"""

import json
import sys
import tempfile
from types import ModuleType, SimpleNamespace

import layout
from harness import check, passed

PACKAGE = "dataset_route_test"
layout.stub_server()
pkg = layout.load("prompting", "crop", "refine_remote", "dataset", "dataset_look", "dataset_write", "dataset_checks", package=PACKAGE)
asked = {"remote": [], "local": []}


def stub(name, **given):
    module = ModuleType(name)
    vars(module).update(given)
    sys.modules[f"{PACKAGE}.{name}"] = module
    setattr(pkg, name, module)


stub("jobs", register=lambda kind, run: None, JobError=ValueError)
stub("media", stamp=lambda name: (name, 1, 1), resolve=lambda name: name, MediaError=ValueError)
stub("guard", same_origin=lambda handler: handler)
stub("refine_local", chat=lambda *given, **options: asked["local"].append(options) or "{}")
for name in ("dataset_export", "hear", "outputs", "stagehand", "whisper_check"):
    stub(name)
pkg.refine_remote.chat = lambda *given, **options: asked["remote"].append((given, options)) or "{}"
layout.load("dataset_route", package=PACKAGE)
route = sys.modules[f"{PACKAGE}.routes.dataset"]

shape = {"type": "object"}
for backend in ("remote", "local"):
    route._asker({"backend": backend, "model": "big"}, None)("system", [{"type": "text", "text": "Look."}], shape, 200)
check("a server is asked without thinking, and with the shape of the reply",
      (asked["remote"][0][1]["reasoning"], asked["remote"][0][1]["schema"]), (False, shape))
check("a model in ComfyUI is too", asked["local"][0]["reasoning"], False)

# ---- comparing: the captions the set has, for the models that were asked for ---

root = tempfile.mkdtemp(prefix="dataset-route-")
route.dataset_root = lambda: root
said = lambda text: {"parts": [["who", text]], "by": "stagehand"}
kept = pkg.dataset.save(root, {"name": "One", "files": [{"id": "f1", "file": "a.png", "kind": "image", "captions": {"h3": said("A man"), "krea2": said("A dog")}}]})
given = []
route.dataset_look = SimpleNamespace(compare=lambda file, path, captions, ask, subjects, video, still: given.append((captions, video, still)) or {"h3": {"wrong": {}}})
answer = route._check({"backend": "remote", "model": "big", "id": kept["id"], "file": "f1", "for": ["h3", "moss"]})
check("a caption that is not there is not compared", given[0], ({"h3": [["who", "A man"]]}, None, None))
check("the answer is for the browser to put on the captions", json.dumps(answer), '{"checked": {"h3": {"wrong": {}}}}')

# ---- a clip is watched by a model that can, whole captions only ---

clip = pkg.dataset.save(root, {"name": "Clip", "files": [{"id": "f1", "file": "a.mp4", "kind": "video", "captions": {"h3": said("A man"), "krea2": said("A dog")}}]})
sees = {"remote": True, "local": False}
pkg.stagehand.sees_video = lambda ask, model, held: sees["remote"]
pkg.refine_local.sees_video = lambda name, device: sees["local"]
route.refine_remote.converse = None
pkg.dataset_export.watched = lambda doc, file, path: f"clip of {path}"
for backend, models, want in (("remote", ["h3"], "clip of a.mp4"), ("local", ["h3"], None), ("remote", ["krea2"], None)):
    route._check({"backend": backend, "model": "big", "id": clip["id"], "file": "f1", "for": models})
    check(f"{backend} for {models[0]}", given[-1][1], want)
sees["local"] = True
route._check({"backend": "local", "model": "big", "id": clip["id"], "file": "f1"})
check("a model in ComfyUI that takes video watches it too", given[-1][1], "clip of a.mp4")

# ---- sorting out: one bad file does not cost the others ---

route.media.MediaError = type("MediaError", (ValueError,), {})
sift = route.dataset_sift
two = pkg.dataset.save(root, {"name": "Two", "files": [{"id": name, "file": f"{name}.png", "kind": "image"} for name in ("f1", "f2", "f3")]})
number = {"width": 9, "height": 9, "sharp": 0.1, "light": 200, "white": 0, "rest": 90, "print": ""}


def measured(file, path, stamp):
    if file["id"] == "f2":
        raise ValueError("not a picture")
    return {**number, "of": {"v": sift.VERSION, "stamp": stamp, "trim": None, "crop": None}}


sift.measure = measured
check("a file that cannot be measured is said", route._measure_files({"id": two["id"], "files": ["f1", "f2"]}), {"failed": {"f2": "not a picture"}})
held = pkg.dataset.load(root, two["id"])
check("the others are kept", sorted(route._measured_of(held)), ["f1"])
route.media.stamp = lambda name: (name, 2, 2)
check("until their source is another one", route._measured_of(held), {})

passed("the bench's requests do not think, and compare the captions there are")
