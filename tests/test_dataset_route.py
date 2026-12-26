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
check("a caption that is not there is not compared", given[0], ({"h3": [["who", "A man"]]}, False, None))
check("the answer is for the browser to put on the captions", json.dumps(answer), '{"checked": {"h3": {"wrong": {}}}}')

passed("the bench's requests do not think, and compare the captions there are")
