"""The Dataset bench's store and its doors.

    python3 tests/test_dataset.py

What is held: a set of fifty files comes back from the disk as it went, a save
from a tab that is behind is refused and changes nothing, a file nobody can read
is moved aside and said, and a caption is never cut or dropped without a word.
The doors are the real handlers against a stub server.
"""

import asyncio
import json
import os
import sys
import tempfile
import types

import layout
from harness import FAILURES, check, passed

pkg = layout.load("crop", "dataset")
dataset = pkg.dataset
root = tempfile.mkdtemp(prefix="datasets-")


def refused(label, work, kind=ValueError, says=""):
    try:
        work()
    except ValueError as problem:
        check(f"{label}: the kind of refusal", type(problem), kind)
        check(f"{label}: says why", says in str(problem), True)
        return
    FAILURES.append(f"{label}: was not refused")


def file(at, **more):
    return {"id": f"f{at}", "file": f"clips/{at}.mp4", "kind": "video", "trim": {"start": 1.2, "end": 5.66}, "crop": None,
            "mute": False, "frame": "g1", "x": 30, "y": 70, "w": 340, "still": None, "heard": None, "approved": False, "out": False, "face": False, "mask": None,
            "captions": {"h3": {"parts": [["who", "{s1} with a short dark bob"], ["does", f" strides past window {at}."]],
                                "by": "hand"}}, **more}


def document(**more):
    return {"name": "Mara and Teo", "teaches": "people",
            "subjects": [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman", "face": "f3"},
                         {"id": "s2", "name": "Teo", "word": "gwelt", "class": "man", "face": None}],
            "frames": [{"id": "g1", "name": "Mara", "subjects": ["s1"], "x": 0, "y": 0, "w": 1190, "h": 900}],
            "files": [file(at) for at in range(50)], "rules": {"who": "Hair every time."},
            "notes": [{"id": "n1", "x": 1, "y": 2, "text": "Not Mara.", "on": {"file": "f1", "area": [0, 0, 0.5, 1.5]},
                       "state": "waiting", "answer": ""}], **more}


# ---- there and back ----------------------------------------------------------

made = dataset.save(root, document())
check("a new set is called after its name", made, {"id": "mara-and-teo", "rev": 1})
held = dataset.load(root, "mara-and-teo")
check("fifty files come back", len(held["files"]), 50)
check("a file comes back as it went", held["files"][7], file(7))
check("in the order they were in", [f["id"] for f in held["files"]], [f"f{at}" for at in range(50)])
check("with every setting", held, {**document(), **held})
check("a rule is kept", held["rules"], {"who": "Hair every time."})
check("with the moment of the clip it was drawn on", dataset._pinned({"file": "f1", "area": [0, 0, 1, 1], "at": 2.5}, {"f1"}, {}), {"file": "f1", "area": [0, 0, 1, 1], "at": 2.5})
check("an area is held inside the picture", held["notes"][0]["on"], {"file": "f1", "area": [0, 0, 0.5, 1]})
check("isolation starts off for H3 alone", held["isolation"], {"h3": False, "krea2": True, "moss": True})
again = dataset.save(root, held)
check("a save moves the revision on", again, {"id": "mara-and-teo", "rev": 2})
check("and what is saved twice is the same", dataset.load(root, "mara-and-teo"), {**held, "rev": 2})
check("no half-written file is left", os.listdir(os.path.join(root, "mara-and-teo")), ["set.json"])
check("a second set of that name has a folder of its own", dataset.save(root, document(files=[]))["id"], "mara-and-teo-2")
check("a name with no letters in it still makes one", dataset.save(root, {"name": "数据"})["id"].startswith("set-"), True)

# ---- two tabs ----------------------------------------------------------------

one, other = dataset.load(root, "mara-and-teo"), dataset.load(root, "mara-and-teo")
one["name"] = "From the first tab"
one["rev"] = dataset.save(root, one)["rev"]
other["name"] = "From the second"
refused("the tab that is behind", lambda: dataset.save(root, other), dataset.Conflict, "another tab")
check("what the first saved stands", dataset.load(root, "mara-and-teo")["name"], "From the first tab")
check("and it can go on", dataset.save(root, one)["rev"], one["rev"] + 1)
refused("a save that names no revision", lambda: dataset.save(root, {**document(), "id": "mara-and-teo"}), dataset.Conflict)

# ---- what is put right, and what is refused ----------------------------------

odd = dataset.clean(document(name="x" * 200, shown="flux", models=["moss", "nobody"], trainer=7, frames=[], colour="red",
                             files=[file(1, x=float("nan"), w=9, trim={"start": 3, "end": 2}, frame="g9")]))
check("a name is cut to length", len(odd["name"]), 80)
check("unknown models are dropped", (odd["models"], odd["shown"]), (["moss"], "moss"))
check("a number that is none is the default", (odd["files"][0]["x"], odd["files"][0]["w"]), (0.0, 40))
check("a trim that ends before it starts is none", odd["files"][0]["trim"], None)
check("a frame that is not there is no frame", odd["files"][0]["frame"], None)
check("a face that is not there is no face", odd["subjects"][0]["face"], None)
check("a field nobody knows is not kept", "colour" in odd, False)
check("a set with no models has them all", dataset.clean({})["models"], ["h3", "krea2", "moss"])

caption = lambda parts: document(files=[file(1, captions={"h3": {"parts": parts}})])
refused("an unknown part", lambda: dataset.clean(caption([["mood", "sad"]])), says="mood")
refused("a caption that is too long", lambda: dataset.clean(caption([["who", "x" * 20000]])), says="at most")
refused("a part that is not a pair", lambda: dataset.clean(caption([["who"]])))
refused("two files with one id", lambda: dataset.clean(document(files=[file(1), file(1)])))
refused("too many files", lambda: dataset.clean(document(files=[file(at) for at in range(dataset.FILES_MAX + 1)])), says="at most")
refused("a crop outside the picture", lambda: dataset.clean(document(files=[file(1, crop={"x": 0.9, "w": 0.5})])))
for path in ("../secrets.png", "a/../../b.png", "/etc/passwd", "C:\\x.png", "", "refmod:mara", "atlas:000123", None, "a\0.png"):
    refused(f"the path {path!r}", lambda path=path: dataset.clean(document(files=[file(1, file=path)])), says="ComfyUI")
for path in ("shot 12:30.png", "a..b/c.png", "clips/x.mp4 [output]"):
    check(f"the path {path!r} is kept", dataset.clean(document(files=[file(1, file=path)]))["files"][0]["file"], path)

# ---- what training reads -----------------------------------------------------

people = [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"}, {"id": "s2", "name": "Ada", "word": "dlor", "class": "engineer"},
          {"id": "s3", "name": "Riso", "word": "vorlk", "class": ""}, {"id": "s4", "name": "Teo", "word": "", "class": "unicorn"}]
text = lambda *parts: dataset.caption_text(list(parts), people)
check("the class with the first mention only", text(["who", "{s1} waves. "], ["does", "{s1} leaves."]), "zwxem, a woman waves. zwxem leaves.")
check("an engineer", text(["who", "{s2} waits"]), "dlor, an engineer waits")
check("no class, no article", text(["who", "{s3} and {s3}"]), "vorlk and vorlk")
check("no word yet goes by name", text(["who", "{s4} eats"]), "Teo, a unicorn eats")
check("nobody in the set stays as written", text(["who", "{s9} eats"]), "{s9} eats")

# ---- broken, newer, removed --------------------------------------------------

broken = os.path.join(root, "mara-and-teo-2", "set.json")
with open(broken, "w", encoding="utf-8") as handle:
    handle.write('{"name": "half a fi')
refused("a set that cannot be read", lambda: dataset.load(root, "mara-and-teo-2"), dataset.Missing, "set.json.bad")
with open(f"{broken}.bad", encoding="utf-8") as handle:
    check("is kept as it was", handle.read(), '{"name": "half a fi')
refused("and is not written over", lambda: dataset.save(root, {**document(), "id": "mara-and-teo-2", "rev": 1}), dataset.Missing)

newer = dataset.save(root, {"name": "Newer"})["id"]
with open(os.path.join(root, newer, "set.json"), "w", encoding="utf-8") as handle:
    json.dump({"v": 99, "files": "a list no more"}, handle)
refused("a set from a newer version", lambda: dataset.load(root, newer), says="newer version")
check("is left where it is", os.listdir(os.path.join(root, newer)), ["set.json"])

rows = {row["id"]: row for row in dataset.listing(root)}
check("the list counts", (rows["mara-and-teo"]["files"], rows["mara-and-teo"]["captioned"]), (50, 50))
check("shows a cover", rows["mara-and-teo"]["cover"]["file"], "clips/0.mp4")
check("and says what cannot be opened", ["problem" in rows[one] for one in ("mara-and-teo-2", newer)], [True, True])
check("nothing there is an empty list", dataset.listing(os.path.join(root, "nowhere")), [])

dataset.remove(root, "mara-and-teo")
check("a removed set leaves the list", "mara-and-teo" in {row["id"] for row in dataset.listing(root)}, False)
check("and is kept on the shelf", os.path.isfile(os.path.join(root, ".removed", "mara-and-teo", "set.json")), True)
refused("saving it from a tab still open", lambda: dataset.save(root, one), dataset.Missing, "another tab")
for ident in ("../x", ".removed", "", None, "A"):
    refused(f"the id {ident!r}", lambda ident=ident: dataset.load(root, ident), dataset.Missing)

facts = os.path.join(root, newer, "facts")
os.makedirs(facts)
for name, body in (("f1.json", '{"people": []}'), ("f2.json", "{"), ("notes.txt", "x")):
    with open(os.path.join(facts, name), "w", encoding="utf-8") as handle:
        handle.write(body)
check("facts come by file, the unreadable left out", dataset.facts(root, newer), {"f1": {"people": []}})

# ---- the doors ---------------------------------------------------------------

try:
    from aiohttp import web  # noqa: F401
except ImportError:
    passed("the dataset store holds (its routes were not run: no aiohttp)")
else:
    folders = types.ModuleType("folder_paths")
    home = tempfile.mkdtemp(prefix="dataset-user-")
    folders.get_user_directory = lambda: home
    folders.exists_annotated_filepath = lambda name: name != "clips/3.mp4"
    sys.modules["folder_paths"] = folders
    doors = layout.stub_server()
    media = types.ModuleType("mmcpkg.media")
    media.MediaError = type("MediaError", (ValueError,), {})
    stamps = {}
    media.resolve = lambda name: name
    media.stamp = lambda name: (name, stamps.get(name, 1), 1)
    sys.modules["mmcpkg.media"] = pkg.media = media
    layout.load("prompting", "guard", "dataset_route")
    route, jobs, write = pkg.dataset_route, pkg.jobs, pkg.dataset_write

    def ask(door, body=None, query=None, headers=None):
        async def read():
            if body is None:
                raise ValueError("no body")
            return body
        request = types.SimpleNamespace(headers=headers or {"Content-Type": "application/json", "Host": "x"},
                                        query=query or {}, json=read, method="POST", path=door)
        answer = asyncio.run(doors[f"/continuity/dataset/{door}"](request))
        return answer.status, json.loads(answer.body)

    status, kept = ask("save", {"set": document()})
    check("a set is made through the door", (status, kept["id"], kept["rev"]), (200, "mara-and-teo", 1))
    check("and looked over at once", [row["check"] for row in kept["checks"] if row["stop"]], ["gone", "no_caption", "no_caption"])
    status, answer = ask("set", query={"id": kept["id"]})
    check("and read through it", (status, len(answer["set"]["files"]), answer["facts"]), (200, 50, {}))
    check("which says whose source is gone", answer["gone"], ["f3"])
    check("a save that is behind is a 409", ask("save", {"set": {**answer["set"], "rev": 7}})[0], 409)
    check("a set that is not there is a 404", ask("set", query={"id": "nobody"})[0], 404)
    check("a set that cannot be kept is a 400", ask("save", {"set": caption([["mood", "sad"]])})[0], 400)
    check("no body is a 400", ask("save")[0], 400)
    check("the list is served", [row["id"] for row in ask("list")[1]["sets"]], ["mara-and-teo"])
    for door in ("save", "remove", "look", "write", "hear", "stop", "plan", "export"):
        check(f"{door} from another site is refused",
              ask(door, {"id": "mara-and-teo"}, headers={"Content-Type": "text/plain", "Host": "x"})[0], 415)

    # ---- the model's doors: ids go in, and the set is read off the disk
    seen = {"v": 2, "of": {"stamp": [1, 1], "trim": {"start": 1.2, "end": 5.66}, "crop": None}, "cuts": [], "still": {"at": 2.0, "choices": [2.0]}}
    looked, later, queued = [], [], []
    route.dataset_look.measure = lambda file, path, stamp: (looked.append(file["id"]), {**seen, "of": {**seen["of"], "stamp": stamp}})[1]
    showed = []
    route.dataset_look.shown = lambda file, path, still, subjects, faces, notes, video: (showed.append((file["id"], still, [one["id"] for one in subjects], video)), ([], "video" if video else 0))[1]
    route.dataset_export.watched = lambda doc, file, path: "the clip"
    route.stagehand.sees_video = lambda *args: True
    route.refine_remote.chat = lambda model, system, content, **rest: (queued.append({**rest, "system": system}), "A woman waits.")[1]
    jobs.answer_later = lambda work, client, expected: (later.append(work), "answer-1")[1]

    async def submit(kind, body, client):
        queued.append((kind, body.get("file")))
        return "prompt-1"
    jobs.submit = submit
    remote = {"id": "mara-and-teo", "file": "f1", "backend": "remote", "model": "qwen", "run": "r1"}
    check("no model chosen is said at once", (ask("look", {**remote, "model": ""})[0], "No model" in ask("look", {**remote, "model": ""})[1]["error"]), (400, True))
    check("a server is answered on the socket", ask("look", remote), (200, {"answer_id": "answer-1"}))
    check("what was measured is kept before it is answered", (later.pop()()["facts"], dataset.facts(route.dataset_root(), "mara-and-teo")["f1"]), (seen, seen))
    check("and nothing was asked of the model for it", queued, [])
    ask("write", {**remote, "for": "h3", "max_tokens": 9000, "eject": True})
    caption = later.pop()()["caption"]
    check("a caption is answered, not put in the set", (caption["parts"], caption["by"]), ([["whole", "{s1}, a woman waits."]], "stagehand"))
    check("it is asked for as Fizgig asks: no system prompt, no shape, warmer", [queued[-1][key] for key in ("system", "schema", "temperature")], ["", None, 0.5])
    check("somebody alone needs nobody's face, and a model that can watches the clip", showed, [("f1", None, [], "the clip")])
    check("the larger reply length, and the model let go", (queued[-1]["max_tokens"], queued[-1]["eject"]), (9000, True))
    ask("write", {**remote, "for": "h3", "file": "f2"})
    try:
        later.pop()()
        FAILURES.append("a file nobody measured was captioned")
    except ValueError as problem:
        check("a file has to be measured first", "measured first" in str(problem), True)
    check("a model in ComfyUI is a job", (ask("look", {**remote, "backend": "local"})[1], queued[-1]), ({"prompt_id": "prompt-1"}, ("dataset_look", "f1")))

    # ---- listening: always a job, and it keeps what was seen
    heard, let_go = [], []
    row = {"start": 1.6, "end": 3.0, "text": "We land at six.", "language": "English", "sure": True}
    route.hear.listen = lambda path, start, end: (heard.append((path, start, round(end, 2))), {"words": [row], "voices": [], "sounds": [], "music": ""})[1]
    route.hear.unload = lambda: let_go.append(True)
    folders.get_full_path = lambda folder, name: None
    check("what is missing for the listener", (ask("listener", query={})[1]["available"], len(ask("listener", query={})[1]["missing"])), (False, 3))
    check("Whisper is a job too", (ask("whisper", {"id": "mara-and-teo", "file": "f1"})[1], queued[-1]), ({"prompt_id": "prompt-1"}, ("dataset_whisper", "f1")))
    check("listening is a job", (ask("hear", {"id": "mara-and-teo", "file": "f1"})[1], queued[-1]), ({"prompt_id": "prompt-1"}, ("dataset_hear", "f1")))
    got = route._hear({"id": "mara-and-teo", "file": "f1"})["facts"]
    check("the trim is listened to, and what was measured stays", (heard, got["still"], got["listened"]["sound"], let_go),
          ([("clips/1.mp4", 1.2, 5.66)], seen["still"], True, []))
    check("and it is what the set holds", dataset.facts(route.dataset_root(), "mara-and-teo")["f1"]["heard"]["words"][0]["text"], "We land at six.")
    route.hear.listen = lambda *args: None
    quiet = route._hear({"id": "mara-and-teo", "file": "f1", "last": True})["facts"]
    check("a clip without sound has nothing heard, and the last lets the model go", ("heard" in quiet, quiet["listened"]["sound"], let_go), (False, False, [True]))

    now = dataset.load(route.dataset_root(), "mara-and-teo")
    now["files"][1].update(still={"at": 3.0, "by": "hand"}, captions={"krea2": caption})
    ask("save", {"set": now})
    ask("write", {**remote, "for": "krea2"})
    later.pop()()
    check("a picture model is shown the still the person picked", showed[-1], ("f1", 3.0, [], None))
    stamps["clips/1.mp4"] = 2
    status, answer = ask("set", query={"id": "mara-and-teo"})
    check("a file replaced since is said to be another", (answer["changed"], "look_again" in [row["check"] for row in answer["checks"]]), (["f1"], True))
    ask("check", remote)
    held_open = route._running["r1"]
    check("a run is stopped by closing its connection", (ask("stop", {"run": "r1"})[1], held_open.closed), ({"stopped": True}, True))
    route.dataset_look.compare = lambda *args: (_ for _ in ()).throw(pkg.prompting.RefineError("closed"))
    check("which is no failure", later.pop()(), {"stopped": True})
    check("and nothing is left to stop", ask("stop", {"run": "r1"})[1], {"stopped": False})

    # ---- the masks
    try:
        import io

        import torch
        from PIL import Image
    except ImportError:
        torch = None
    if torch:
        def send(of, image):
            held = io.BytesIO()
            image.save(held, "PNG")

            async def body():
                return held.getvalue()
            request = types.SimpleNamespace(headers={"X-Continuity-Request": "1", "Host": "x"}, query={"id": "mara-and-teo", "of": of}, read=body, method="POST")
            answer = asyncio.run(route.keep_mask(request))
            return answer.status, json.loads(answer.text)

        kept_measure, route._measure = route._measure, lambda file: {"width": 200, "height": 100}
        status, answer = send("clips/1.png", Image.new("L", (100, 50), 255))
        check("a mask is kept and answers its name", (status, bool(dataset.MASK.fullmatch(answer["mask"]))), (200, True))
        check("one of another shape is a 400 with a sentence", (send("clips/1.png", Image.new("L", (50, 50), 255))[0], "another shape" in send("clips/1.png", Image.new("L", (50, 50), 255))[1]["error"]), (400, True))
        route._measure = kept_measure
        draw = lambda **query: asyncio.run(route.mask(types.SimpleNamespace(query={"id": "mara-and-teo", **query})))
        check("and is drawn", (draw(name=answer["mask"]).status, draw(name=answer["mask"], crop='{"w": 0.5}', **{"as": "shade"}).content_type), (200, "image/png"))
        check("what is no mask is a 404, wherever it points", (draw(name="../set").status, draw(name="0" * 24).status), (404, 404))

        cuts, have = [], {"segment": "", "cutout": "birefnet"}
        plate = types.ModuleType("mmcpkg.plate")
        plate.default_models = lambda: have
        plate.words_of = lambda text: [word.strip() for word in (text or "").split(",") if word.strip()]
        sought = []
        def named(image, words, but=(), name=""):
            sought.append((tuple(image.shape), words, but))
            return torch.ones(image.shape[:3]) * (0.0 if "unicorn" in words else 1.0)
        plate.matte_named = named
        plate.cut_panel = lambda panel, models: (cuts.append(panel), (None, torch.tensor([[[0.0, 1.0], [0.5, 0.0]]])))[1]
        sys.modules["mmcpkg.plate"] = pkg.plate = plate
        folders.get_temp_directory = lambda: home
        now = dataset.load(route.dataset_root(), "mara-and-teo")
        before, still = json.loads(json.dumps(now)), now["files"][0]
        still.update(kind="image", crop={"x": 0.0, "y": 0.0, "w": 0.5, "h": 1.0})
        ask("save", {"set": now})
        for given, says in (({"points": [{"x": 0.5, "y": 0.5}]}, "SAM 3"), ({}, None)):
            try:
                path = route._matte({"id": "mara-and-teo", "file": still["id"], **given})["path"]
                check("the main subject needs no SAM", says, None)
            except ValueError as problem:
                check("a click without SAM says what is missing", bool(says) and says in str(problem), True)
        made = Image.open(os.path.join(home, *path.removesuffix(" [temp]").split("/")))
        check("what was found is white, and as opaque as it is there", [made.getpixel(at) for at in ((0, 0), (1, 0), (0, 1))], [(255, 255, 255, 0), (255, 255, 255, 255), (255, 255, 255, 128)])
        have["segment"] = "sam3"
        route._matte({"id": "mara-and-teo", "file": still["id"], "points": [{"x": 0.25, "y": 3}]})
        check("a click is asked of the picture as it is cropped", (cuts[-1]["crop"], cuts[-1]["points"]), (still["crop"], [{"x": 0.25, "y": 1.0, "include": True}]))
        check("and is a job", (ask("matte", {"id": "mara-and-teo", "file": still["id"]})[1], queued[-1][0]), ({"prompt_id": "prompt-1"}, "dataset_matte"))
        # By words: many at a time, each kept, and on no picture yet.
        photo = os.path.join(home, "photo.png")
        Image.new("RGB", (100, 50), (90, 20, 20)).save(photo)
        kept_resolve, route.media.resolve = route.media.resolve, lambda name: photo
        jobs.progress = lambda: (lambda share: None)
        asked = {"id": "mara-and-teo", "files": [still["id"], "gone"], "words": "person, hair", "but": "hat"}
        check("words are a job for many files", (ask("words", asked)[1], queued[-1][0] if queued else None), ({"prompt_id": "prompt-1"}, "dataset_words"))
        found = route._words(asked)
        check("each picture found gets a mask of its whole self", (list(found["masks"]), found["none"], sought[-1]), ([still["id"]], [], ((1, 50, 100, 3), ["person", "hair"], ["hat"])))
        check("which is in the set's folder", draw(name=found["masks"][still["id"]]).status, 200)
        check("and is not in the document", next(one for one in dataset.load(route.dataset_root(), "mara-and-teo")["files"] if one["id"] == still["id"])["mask"], None)
        check("nothing found is said", route._words({**asked, "words": "unicorn"})["none"], [still["id"]])
        route._matte({"id": "mara-and-teo", "file": still["id"], "words": "person"})
        check("one picture is searched as it is cropped", sought[-1][0], (1, 50, 50, 3))
        have["segment"] = ""
        for work, given in ((route._words, asked), (route._matte, {**asked, "file": still["id"]})):
            try:
                work(given)
                check("words without SAM are refused", False, True)
            except ValueError as problem:
                check("words without SAM are refused, saying what is missing", "SAM 3" in str(problem), True)
        route.media.resolve = kept_resolve
        ask("save", {"set": {**before, "rev": dataset.load(route.dataset_root(), "mara-and-teo")["rev"]}})

    # ---- the shot changes, which wait on no render
    spans = []
    route.dataset_shots.cuts = lambda path, start, end: (spans.append((path, start, end)), {"cuts": [2.5], "rate": 24.0})[1]
    check("looking for cuts is answered later", ask("shots", {"file": "clips/1.mp4", "trim": {"start": 1, "end": 4}}), (200, {"answer_id": "answer-1"}))
    check("for the stretch it has", (later.pop()()["cuts"], spans), ([2.5], [("clips/1.mp4", 1.0, 4.0)]))

    # ---- the export
    target = tempfile.mkdtemp(prefix="dataset-out-")
    folders.get_output_directory = lambda: target
    jobs.progress = lambda: (lambda share: None)
    measured, written = [], []
    route.dataset_export.measure = lambda path, kind: (measured.append(path), {"seconds": 8.0, "width": 640, "height": 360, "sound": True, "channels": 2})[1]
    route.dataset_export._write_one = lambda path, where, row, file: (written.append(path), open(where, "wb").close())
    status, answer = ask("plan", {"id": "mara-and-teo", "for": "h3", "file": "f1"})
    check("one file's line is planned", (status, [(row["file"], row["frames"], row["width"]) for row in answer["rows"]]), (200, [("f1", 107, 640)]))
    ask("plan", {"id": "mara-and-teo", "for": "h3", "file": "f1"})
    check("and measured once", len(measured), 1)
    check("a model the set is not for is a 400", ask("plan", {"id": "mara-and-teo", "for": "flux"})[0], 400)
    check("an export is a job", (ask("export", {"id": "mara-and-teo", "for": "h3", "file": ""})[1], queued[-1][0]), ({"prompt_id": "prompt-1"}, "dataset_export"))
    check("one for no model is a 400", ask("export", {"id": "mara-and-teo"})[0], 400)
    try:
        route._export({"id": "mara-and-teo", "for": "h3"})
        FAILURES.append("a set with a stop was exported")
    except ValueError as problem:
        check("what stops it is said, and nothing is written", ("gone" in str(problem), written, os.listdir(target)), (True, [], []))
    now = dataset.load(route.dataset_root(), "mara-and-teo")
    now["files"] = [{**one, "captions": {"h3": {"parts": [["who", "{s1} waits."]], "by": "hand"}}} for one in now["files"][4:7]]
    ask("save", {"set": now})
    done = route._export({"id": "mara-and-teo", "for": "h3"})
    check("a set in order is written", (done["files"], done["folder"], len(written)), (3, "continuity/datasets/mara-and-teo/h3", 3))
    check("under the output folder", os.path.isfile(os.path.join(target, done["folder"], "READ ME.txt")), True)

    check("a set is removed", ask("remove", {"id": "mara-and-teo"}), (200, {"id": "mara-and-teo"}))
    check("and gone from the list", ask("list")[1]["sets"], [])
    passed("the dataset store and its doors hold")
