"""The doors of `/continuity/stagehand`: an exchange is answered with an id and
its reply follows on the socket, what cannot be asked is refused inside the
request, and Stop takes a session.

    python3 tests/test_stagehand_route.py

`routes/stagehand.py` is imported over a stub server with the socket's half
(`jobs.answer_later`) and the agent's (`stagehand.turn`) replaced: what is
checked is what the route hands each of them.
"""

import asyncio
import json
import sys
from types import ModuleType

import layout
from harness import check, passed

later, turned, stopped, queued, kinds = [], [], [], [], {}


class _Jobs:
    class JobError(ValueError):
        pass

    @staticmethod
    def register(kind, run):
        kinds[kind] = run

    @staticmethod
    async def submit(kind, body, client_id=None):
        queued.append((kind, body, client_id))
        return "prompt-9"

    @staticmethod
    def answer_later(work, client_id=None, expected=()):
        later.append((client_id, expected))
        work()
        return "answer-3"


PACKAGE = "stagehand_route_test"
handlers = layout.stub_server()
pkg = layout.load("prompting", "refine_remote", "stagehand_skills", "stagehand_memory", "stagehand", package=PACKAGE)
sys.modules[f"{PACKAGE}.jobs"] = _Jobs
pkg.jobs = _Jobs
# The model in ComfyUI and its devices, stood in for: torch is not here.
wrote = []
local = ModuleType("refine_local")
local.converse = lambda name, system, turns, images, **options: wrote.append((name, system, turns, images, options)) or '```json\n{"say": "Done."}\n```'
local.to_tensor = lambda image: image.size
models = ModuleType("models")
models.device_options = lambda: ["cuda:1"]
for name, stub in (("refine_local", local), ("models", models)):
    sys.modules[f"{PACKAGE}.{name}"] = stub
    setattr(pkg, name, stub)
guard = ModuleType("guard")
guard.same_origin = lambda handler: handler   # test_guard.py holds the real one
sys.modules[f"{PACKAGE}.guard"] = guard
layout.load("stagehand_route", package=PACKAGE)
stagehand = pkg.stagehand
real_turn = stagehand.turn
stagehand.turn = lambda *args, **options: turned.append((args, options))
stagehand.stop = lambda session: stopped.append(session) or True


class Request:
    def __init__(self, body):
        self.body = body

    async def json(self):
        if self.body is None:
            raise json.JSONDecodeError("no", "", 0)
        return self.body


def post(path, body):
    response = asyncio.run(handlers[path](Request(body)))
    return response.status, json.loads(response.text)


said = [{"role": "user", "content": "a street"}]
body = {"session": "2026-a", "backend": "remote", "model": "big", "device": "", "eject": True,
        "messages": said, "tools": [], "seen": 0, "client_id": "tab"}
check("an exchange is answered with an id", post("/continuity/stagehand", body), (200, {"answer_id": "answer-3"}))
check("addressed to the tab that asked", later[0][0], "tab")
check("with a refusal said as a sentence", pkg.prompting.RefineError in later[0][1], True)
heard = turned[0][1].pop("heard", None)
check("and the agent given the request", turned,
      [(("2026-a", "big", said, [], 0), {"backend": "remote", "eject": True, "family": None, "film": None, "rewound": False, "persona": None})])
check("with what the model writes told to the tab that asked, by session",
      (type(heard).__name__, getattr(heard, "session", None)), ("Heard", "2026-a"))
# An older page still says where it is talking from: that is read past.
check("a place from an older page is answered", post("/continuity/stagehand", {**body, "place": "reel"})[0], 200)
check("and not handed on", "place" in turned.pop()[1], False)
post("/continuity/stagehand", {**body, "family": "ltx25"})
check("the family on the screen is handed on", turned.pop()[1].get("family"), "ltx25")
post("/continuity/stagehand", {**body, "room": "dataset", "shown": "moss"})
check("and so is the Dataset bench", [(row.get("room"), row.get("shown")) for row in [turned.pop()[1]]], [("dataset", "moss")])
del later[1:]

for label, change, said_as in (
        ("no model", {"model": ""}, "No model chosen"),
        ("no text encoder", {"model": "", "backend": "local"}, "No text encoder chosen"),
        ("a bad session", {"session": "../up"}, "bad session id"),
        ("no messages", {"messages": None}, "expected a JSON body")):
    status, answer = post("/continuity/stagehand", {**body, **change})
    check(f"{label} is refused inside the request", (status, said_as in answer["error"]), (400, True))
check("no body is refused", post("/continuity/stagehand", None)[0], 400)
check("and none of those was asked", len(turned), 1)

# A model in ComfyUI is a job on the queue, and the job asks it in words.
status, answer = post("/continuity/stagehand", {**body, "backend": "local", "model": "qwen35_27b", "device": "cuda:1"})
check("a model in ComfyUI is queued", (status, answer), (200, {"prompt_id": "prompt-9"}))
check("under its kind, addressed to the tab", [(kind, client) for kind, _, client in queued], [("stagehand", "tab")])
check("a backend nobody named is the one in ComfyUI",
      post("/continuity/stagehand", {**body, "backend": "elsewhere", "model": "qwen35_27b"})[1], {"prompt_id": "prompt-9"})
check("and neither was asked inside the request", len(turned), 1)

import base64  # noqa: E402
import io  # noqa: E402
import tempfile  # noqa: E402

try:
    from PIL import Image
except ImportError:
    Image = None
stagehand.turn = real_turn
with tempfile.TemporaryDirectory() as root:
    stagehand.log_root = lambda: root
    job = queued[0][1]
    if Image is not None:
        raw = io.BytesIO()
        Image.new("RGB", (8, 4)).save(raw, "PNG")
        job = {**job, "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(raw.getvalue()).decode()}},
            {"type": "text", "text": "a street like this"}]}]}
    reply = kinds["stagehand"](job)
    check("the job answers as a server answers", reply["choices"][0]["message"], {"role": "assistant", "content": "Done."})
    name, system, turns, images, options = wrote[0]
    check("on the selected text encoder", name, "qwen35_27b")
    check("with the prompt in front", system.startswith(stagehand.system()), True)
    check("the conversation as turns", turns, [("user", "a street like this" if Image else "a street", 1 if Image else 0)])
    check("its pictures as tensors, in order", images, [(8, 4)] if Image else [])
    told = options.pop("heard", None)
    check("what it writes told to the tab as it is written", callable(told), True)
    check("on the device, cold, with a budget of its own",
          options, {"temperature": 0.3, "seed": -1, "max_tokens": stagehand.FENCED_TOKENS, "device": "cuda:1"})
    try:
        kinds["stagehand"]({**job, "device": "cuda:7", "session": "2026-b"})
        check("a device that is gone is refused", "taken", "refused")
    except _Jobs.JobError as problem:
        check("a device that is gone is refused in the chat's words", str(problem),
              "the selected local LLM device 'cuda:7' is no longer available")
stagehand.turn = lambda *args, **options: turned.append((args, options))

check("Stop takes the session", post("/continuity/stagehand/stop", {"session": "2026-a"}), (200, {"stopped": True}))
check("and hands it on", stopped, ["2026-a"])
check("Stop with no session is refused", post("/continuity/stagehand/stop", {})[0], 400)

# The saved conversations: each door hands the agent's half what it was given,
# off the loop, and a bad session is refused inside the request.
import os
import tempfile

with tempfile.TemporaryDirectory() as root:
    stagehand.log_root = lambda: root
    talk = {"title": "A", "place": "shot", "piece": "c1", "items": [{"kind": "user", "text": "Hi."}], "messages": [{"role": "user", "content": "Hi."}]}
    status, summary = post("/continuity/stagehand/keep", {"session": "2026-k", "talk": talk})
    check("keep saves a conversation", (status, summary["title"], "place" in summary), (200, "A", False))
    check("keep with no talk is refused", post("/continuity/stagehand/keep", {"session": "2026-k"})[0], 400)
    check("keep with a bad session is refused", post("/continuity/stagehand/keep", {"session": "../x", "talk": talk}),
          (400, {"error": "bad session id"}))

    class Get:
        def __init__(self, **query):
            self.query = query

    listed = asyncio.run(handlers["/continuity/stagehand/talks"](Get()))
    check("talks lists it", [item["session"] for item in json.loads(listed.text)["talks"]], ["2026-k"])
    loaded = asyncio.run(handlers["/continuity/stagehand/talk"](Get(session="2026-k")))
    check("talk loads it", json.loads(loaded.text)["items"], talk["items"])
    check("a missing one is a 404", asyncio.run(handlers["/continuity/stagehand/talk"](Get(session="2026-none"))).status, 404)
    check("a bad session is a 400", asyncio.run(handlers["/continuity/stagehand/talk"](Get(session="../x"))).status, 400)
    check("a picture that is not one of its files is a 404",
          asyncio.run(handlers["/continuity/stagehand/file"](Get(session="2026-k", name="talk.json"))).status, 404)
    check("mark pins it", post("/continuity/stagehand/mark", {"session": "2026-k", "pinned": True})[1]["pinned"], True)
    check("forget deletes it", post("/continuity/stagehand/forget", {"session": "2026-k"}), (200, {"forgotten": True}))
    check("and it is gone", os.path.isdir(os.path.join(root, "2026-k")), False)

# The model skills, read from a folder of the test's own.
with tempfile.TemporaryDirectory() as root:
    pkg.stagehand_skills.ROOT = root
    os.makedirs(os.path.join(root, "h3"))
    with open(os.path.join(root, "h3", "heavy.md"), "w", encoding="utf-8") as handle:
        handle.write("# H3 (heavy)\nLong.\n")

    def skill(**query):
        response = asyncio.run(handlers["/continuity/stagehand/skill"](Get(**query)))
        return response.status, json.loads(response.text)

    check("skill answers with the file", skill(family="h3", level="heavy"), (200, {"text": "# H3 (heavy)\nLong."}))
    check("a level that is missing is said plainly", skill(family="h3", level="light"),
          (404, {"error": "h3 has no light skill; it has heavy"}))
    check("an unknown family lists the ones there are", skill(family="krea2", level="light")[1]["error"],
          'no skill files for "krea2". Families with skills: h3')

# Memory, in a folder of the test's own.
with tempfile.TemporaryDirectory() as root:
    stagehand.log_root = lambda: root
    pkg.stagehand_memory.known_families = lambda: {"h3": "MiniMax H3", "krea2": "Krea 2"}

    def memory():
        return json.loads(asyncio.run(handlers["/continuity/stagehand/memory"](Get())).text)

    check("memory starts empty and on", {key: memory()[key] for key in ("enabled", "entries", "used")},
          {"enabled": True, "entries": [], "used": 0})
    check("with the families for the panel", memory()["families"], [{"id": "h3", "label": "MiniMax H3"}, {"id": "krea2", "label": "Krea 2"}])
    status, added = post("/continuity/stagehand/memory/add", {"text": "Muted colour.", "scope": "krea2", "session": "2026-m"})
    check("add saves an entry", (status, added["entry"]["scope"], added["entry"]["session"]), (200, "family:krea2", "2026-m"))
    ident = added["entry"]["id"]
    check("an unknown scope is a 400 with a sentence", post("/continuity/stagehand/memory/add", {"text": "x", "scope": "sdxl", "session": ""})[0], 400)
    check("a body without its keys is a 400", post("/continuity/stagehand/memory/add", {"text": "x"}), (400, {"error": "expected a JSON body"}))
    status, changed = post("/continuity/stagehand/memory/change", {"id": ident, "text": "Muted colour, film grain."})
    check("change answers with the entry and its old text", (status, changed["entry"]["text"], changed["was"]),
          (200, "Muted colour, film grain.", "Muted colour."))
    status, gone = post("/continuity/stagehand/memory/forget", {"id": ident})
    check("forget answers with the entry taken out", (status, gone["entry"]["id"], memory()["entries"]), (200, ident, []))
    check("restore puts it back", post("/continuity/stagehand/memory/restore", {"entry": gone["entry"]})[1]["entry"]["id"], ident)
    check("an unknown id is a 400", post("/continuity/stagehand/memory/forget", {"id": "m-000000"})[0], 400)
    check("enabled switches it off", post("/continuity/stagehand/memory/enabled", {"on": False}), (200, {"enabled": False}))
    check("and the list says so", memory()["enabled"], False)
    check("off: the model's forget is refused", post("/continuity/stagehand/memory/forget", {"id": ident, "agent": True}),
          (400, {"error": "the person has switched memory off"}))
    check("off: the panel's change still works", post("/continuity/stagehand/memory/change", {"id": ident, "text": "Grain."})[0], 200)
    check("the file is beside the log", os.path.exists(os.path.join(root, "memory.json")), True)

passed("the stagehand's doors answer as a chat turn's do")
