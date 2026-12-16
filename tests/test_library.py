"""The prompt library: the store (`creator/library.py`), what ships in it, and
the routes with a queue that is a stand-in (`creator/routes/library.py`).

    python3 tests/test_library.py

No ComfyUI: the library is a temp folder and a render is a file put where one
would have landed.
"""

import asyncio
import json
import os
import re
import sys
import tempfile
from types import ModuleType

import layout
from harness import check, passed

PACKAGE = "library_test"
handlers = layout.stub_server()
pkg = layout.load("library", package=PACKAGE)
library = pkg.library


def refused(work):
    try:
        work()
    except ValueError as exc:
        return str(exc)
    return "taken"


# ---- what ships ------------------------------------------------------------------

have = library.shipped()
kinds = {c["id"]: c for c in have["categories"]}
check("seven categories ship", list(kinds), ["clothing", "pose", "expression", "camera", "lighting", "location", "style"])
check("each says how it is written", [c["id"] for c in have["categories"] if not (c["write"] and c["example"] and c["strays"])], [])
check("each is drawn by a template there is", [c["id"] for c in have["categories"] if c["preview_preset"] not in have["presets"]], [])
check("the five a person can pick have names", all(have["presets"][p].get("label") for p in library.PRESETS), True)
check("four seeds in each but style, which has the atlas",
      {ident: sum(e["category"] == ident for e in have["entries"]) for ident in kinds},
      {**dict.fromkeys(kinds, 4), "style": 0})
STYLE_WORDS = re.compile(r"cinematic|photoreal|anime|film grain|35mm|16mm|render|illustration|painting|4k|8k|masterpiece|\(.*:\d", re.I)
check("no seed uses style words or weights", [e["id"] for e in have["entries"] if STYLE_WORDS.search(e["prompt"])], [])
check("seed ids are ids, and their own", len({e["id"] for e in have["entries"] if library._is_id(e["id"])}), len(have["entries"]))
check("every seed is detailed", [e["id"] for e in have["entries"] if not 120 < len(e["prompt"]) < 600], [])

with tempfile.TemporaryDirectory() as root:
    # ---- entries -----------------------------------------------------------------
    data = library.load(root)
    check("no file is the shipped library", len(library.entries(data)), len(have["entries"]))

    red, redraw = library.save_entry({"category": "clothing", "title": "Red raincoat", "prompt": "A long red raincoat  with a hood.",
                                      "tags": "Rain, red, rain", "subject": "female"}, root, origin="stagehand")
    check("a new entry has an id from its title", red["id"], "my.red-raincoat")
    check("spacing is folded, tags are lowered and not doubled", (red["prompt"], red["tags"]),
          ("A long red raincoat with a hood.", ["rain", "red"]))
    check("who made it is kept, and its preview is wanted", (red["origin"], redraw), ("stagehand", True))
    check("the same words are refused", refused(lambda: library.save_entry(
        {"category": "pose", "title": "Other", "prompt": "a long red raincoat with a hood"}, root)).startswith("the library already has that"), True)
    check("a shipped title is refused in its category", "clothing.wool-coat" in refused(lambda: library.save_entry(
        {"category": "clothing", "title": "double-breasted wool coat with relaxed trousers", "prompt": "x"}, root)), True)
    check("@ is refused", "cannot name somebody" in refused(lambda: library.save_entry(
        {"category": "pose", "title": "At", "prompt": "@ana sits"}, root)), True)
    check("an unknown category is refused, naming those there are", refused(lambda: library.save_entry(
        {"category": "hats", "title": "Hat", "prompt": "A hat."}, root)).startswith('there is no category "hats"'), True)

    changed, redraw = library.save_entry({"title": "Red hooded raincoat"}, root, red["id"])
    check("a new title keeps id, origin and preview", (changed["id"], changed["origin"], redraw), (red["id"], "stagehand", False))
    check("new words want a new preview", library.save_entry({"prompt": "A short red raincoat."}, root, red["id"])[1], True)
    check("a shipped entry is not changed", "Duplicate it" in refused(lambda: library.save_entry({"title": "x"}, root, "pose.walking")), True)
    seed = library.entry(library.load(root), "pose.walking")
    twin, _ = library.save_entry({**seed, "title": "Walking, copy"}, root, copy=True)
    check("a duplicate may keep the words", (twin["prompt"], twin["origin"]), (seed["prompt"], "user"))

    library.mark("pose.walking", root, pinned=True, used=True)
    library.mark("style.000006", root, used=True)
    check("a shipped entry takes a pin and a use", [library.entry(library.load(root), "pose.walking")[k] for k in ("pinned", "uses")], [True, 1])
    check("a style of the atlas is counted", library.state(root)["marks"], {"style.000006": {"uses": 1}})
    check("a mark on nothing is refused", refused(lambda: library.mark("my.nothing", root, used=True)), 'there is no entry "my.nothing" in the library')

    # ---- categories --------------------------------------------------------------
    ships, _ = library.save_category({"label": "Spaceships", "description": "Vessels.", "preview_preset": "object"}, root, origin="stagehand")
    check("a category has an id from its name", (ships["id"], ships["attach_mode"], ships["origin"]), ("spaceships", "multi", "stagehand"))
    check("a name there is, is refused", refused(lambda: library.save_category({"label": "clothing", "preview_preset": "object"}, root)).startswith("there is a category Clothing"), True)
    check("a built-in preset is not offered", refused(lambda: library.save_category({"label": "X", "preview_preset": "lighting"}, root)).startswith("preview_preset is one of"), True)
    check("a built-in category stays", "cannot be deleted" in refused(lambda: library.remove_category("style", root)), True)
    ship, _ = library.save_entry({"category": "spaceships", "title": "Tug", "prompt": "A squat orbital tug {figure} with grapples"}, root)
    asked = library.preview_request(root, ship["id"])
    check("braces in somebody's words stay words", "orbital tug {figure} with grapples. Isolated" in asked["prompt"], True)
    _, redraw = library.save_category({"preview_hint": "three-quarter view"}, root, "spaceships")
    check("a new hint draws its entries again", redraw, [ship["id"]])
    check("and is in the template", "grapples. three-quarter view. Isolated" in library.preview_request(root, ship["id"])["prompt"], True)
    check("merging moves the entries", library.remove_category("spaceships", root, "location"), [ship["id"]])
    check("and they are there", library.entry(library.load(root), ship["id"])["category"], "location")
    library.save_category({"label": "Props", "preview_preset": "object"}, root)
    prop, _ = library.save_entry({"category": "props", "title": "Lantern", "prompt": "A brass lantern"}, root)
    library.remove_category("props", root)
    check("or deleting takes them along", "there is no entry" in refused(lambda: library.entry(library.load(root), prop["id"])), True)

    # ---- preview requests --------------------------------------------------------
    walk, leap = library.preview_request(root, "pose.walking"), library.preview_request(root, "pose.leaping")
    check("two poses differ in the pose alone", (walk["seed"], walk["aspect"], walk["prompt"].replace(seed["prompt"], "")),
          (leap["seed"], leap["aspect"], leap["prompt"].replace(library.entry(library.load(root), "pose.leaping")["prompt"], "")))
    check("a woman's outfit is still empty clothes", "no person" in library.preview_request(root, red["id"])["prompt"], True)
    check("no request cites or leaves a hole", [e["id"] for e in have["entries"]
          if re.search(r"[{}@]", library.preview_request(root, e["id"])["prompt"])], [])

    families = [{"id": "video", "ready": True, "produces": ["video"]},
                {"id": "slow", "ready": True, "produces": ["still"], "fast": {"switch": False}},
                {"id": "eight", "ready": True, "produces": ["still"], "fast": {"switch": True, "checkpoint": "t", "qualities": {"a": 8}, "default_quality": "a"}},
                {"id": "four", "ready": True, "produces": ["still"], "fast": {"switch": True, "loras": ["x"], "qualities": {"a": 4}, "default_quality": "a"}},
                {"id": "two", "ready": False, "produces": ["still"], "fast": {"switch": True, "checkpoint": "t", "qualities": {"a": 2}, "default_quality": "a"}}]
    check("the quickest ready image model draws", (library.quickest(families), library.quickest(families[:2]), library.quickest(families[:1])), ("four", "slow", None))
    check("the model in use draws, if it can; a chosen one always",
          [library.drawer(families, *given) for given in (("", "slow"), ("", "two"), ("", "video"), ("", ""), ("eight", "slow"), ("two", "slow"))],
          ["slow", "four", "four", "four", "eight", "two"])

    with open(os.path.join(root, library.FILE), "w") as handle:
        handle.write("{broken")
    check("a broken file is set aside, not written over", (len(library.load(root)["entries"]), os.path.exists(os.path.join(root, library.FILE + ".bad"))), (0, True))

# ---- the routes ------------------------------------------------------------------

with tempfile.TemporaryDirectory() as root:
    import PIL.Image

    out, put = os.path.join(root, "output"), os.path.join(root, "input")
    os.makedirs(out)
    folders = ModuleType("folder_paths")
    folders.get_user_directory = lambda: os.path.join(root, "user")
    folders.get_output_directory = lambda: out
    folders.get_input_directory = lambda: put
    sys.modules["folder_paths"] = folders
    guard = ModuleType("guard")
    guard.same_origin = lambda handler: handler   # test_guard.py holds the real one
    sys.modules[f"{PACKAGE}.guard"] = pkg.guard = guard

    history, waiting, queued, told = {}, [], [], []

    class _Queue:
        def get_current_queue_volatile(self):
            return [], [(0, ident) for ident in waiting]

        def get_history(self, prompt_id=None):
            return {prompt_id: history[prompt_id]} if prompt_id in history else {}

    jobs = ModuleType("jobs")

    async def enqueue(prompt, client_id=None):
        queued.append(prompt)
        return f"p{len(queued)}"

    jobs.enqueue = enqueue
    sys.modules[f"{PACKAGE}.jobs"] = pkg.jobs = jobs
    layout.load("library_route", package=PACKAGE)
    route = sys.modules[f"{PACKAGE}.routes.library"]
    server = route.PromptServer.instance
    server.prompt_queue = _Queue()
    server.send_sync = lambda event, body, client_id=None: told.append((event, body["id"], body["state"], body["error"]))
    route.LOOK_EVERY = 0
    can = {"draw": True}

    used = []

    def build(ident, now=""):
        used.append(now)
        if not can["draw"]:
            raise ValueError("no image model is set up")
        return {"for": ident}, {"family": "krea2", "label": "Krea 2", "seed": 1, "template": 1, "fast": True}

    real_build, route._build = route._build, build

    class Request:
        def __init__(self, body=None, query=None):
            self.body, self.query = body, query or {}

        async def json(self):
            return self.body

    def lands(ident, shelf="continuity-library/abc"):
        folder = os.path.join(out, *shelf.split("/"))
        os.makedirs(folder, exist_ok=True)
        PIL.Image.new("RGB", (1600, 1200), "white").save(os.path.join(folder, "preview_1.png"))
        history[ident] = {"outputs": {"9": {"mmc_image": [{"filename": "preview_1.png", "subfolder": shelf, "type": "output"}]}}}
        return folder

    async def post(path, body):
        answer = await handlers[f"/continuity/library/{path}"](Request(body))
        return answer.status, json.loads(answer.text)

    async def whole():
        return json.loads((await handlers["/continuity/library"](Request())).text)

    async def settle():
        while route._waiting:
            await asyncio.gather(*list(route._waiting))

    async def run():
        folder = lands("p1")
        status, body = await post("entry", {"entry": {"category": "clothing", "title": "Cape", "prompt": "A black cape."}})
        check("an entry is there at once, its preview rendering", (status, body["entry"]["id"], body["entry"]["render"]), (200, "my.cape", {"state": "rendering"}))
        await settle()
        held = next(e for e in (await whole())["entries"] if e["id"] == "my.cape")
        check("the render lands in the library", (held["render"], held["preview"]["family"], held["preview"]["width"]), (None, "krea2", 1024))
        check("every tab is told", told, [("mmc_library", "my.cape", "done", "")])
        check("and the output folder is left clean", (os.path.exists(folder), os.listdir(out)), (False, []))
        first = held["preview"]["stamp"]

        can["draw"] = False
        status, body = await post("entry", {"id": "my.cape", "entry": {"prompt": "A grey cape."}})
        await settle()
        held = next(e for e in (await whole())["entries"] if e["id"] == "my.cape")
        check("one that cannot be drawn says why and keeps the old picture", (held["render"], held["preview"]["stamp"]),
              ({"state": "failed", "error": "no image model is set up"}, first))
        can["draw"] = True
        history["p2"] = {"outputs": {}, "status": {"messages": [["execution_error", {"exception_message": "out of memory"}]]}}
        await post("render", {"ids": ["my.cape"]})
        await settle()
        check("a render that failed says the error", told[-1][2:], ("failed", "out of memory"))
        await post("render", {"ids": ["my.cape"], "now": "krea2"})
        await settle()
        check("a render is told the model in use", used[-2:], ["", "krea2"])
        check("one taken off the queue is not waited for", told[-1][2:], ("failed", "the render was taken off the queue"))

        status, body = await post("reference", {"id": "my.cape"})
        check("a reference is a copy in the input folder", (body["filename"], os.path.isfile(os.path.join(put, body["filename"]))),
              (f"continuity-library/my.cape-{first}.webp", True))
        check("one without a preview is refused", await post("reference", {"id": "pose.walking"}), (400, {"error": "that entry has no preview yet"}))
        check("a refusal is a 400 with its sentence", await post("entry", {"entry": {"category": "clothing", "title": "cape", "prompt": "x"}}),
              (400, {"error": 'the library already has that: "Cape" (my.cape) in clothing'}))
        check("a body that is no object is refused", (await post("settings", []))[0], 400)
        check("the settings are kept", (await post("settings", {"save": "ask"}))[1], {"settings": {"save": "ask", "family": ""}})
        check("a path is not an id", (await handlers["/continuity/library/preview"](Request(query={"id": "../library"}))).status, 400)
        await post("entry/remove", {"id": "my.cape"})
        check("deleting takes the picture along", os.listdir(os.path.join(root, "user", "continuity", "library", "previews")), [])

    asyncio.run(run())

passed("the prompt library keeps, refuses and draws what it should")
