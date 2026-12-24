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
            "mute": False, "frame": "g1", "x": 30, "y": 70, "w": 340, "still": None, "heard": None, "approved": False,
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
    layout.load("guard", "dataset_route")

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
    check("a set is made through the door", (status, kept), (200, {"id": "mara-and-teo", "rev": 1}))
    status, answer = ask("set", query={"id": kept["id"]})
    check("and read through it", (status, len(answer["set"]["files"]), answer["facts"]), (200, 50, {}))
    check("which says whose source is gone", answer["gone"], ["f3"])
    check("a save that is behind is a 409", ask("save", {"set": {**answer["set"], "rev": 7}})[0], 409)
    check("a set that is not there is a 404", ask("set", query={"id": "nobody"})[0], 404)
    check("a set that cannot be kept is a 400", ask("save", {"set": caption([["mood", "sad"]])})[0], 400)
    check("no body is a 400", ask("save")[0], 400)
    check("the list is served", [row["id"] for row in ask("list")[1]["sets"]], ["mara-and-teo"])
    for door in ("save", "remove"):
        check(f"{door} from another site is refused",
              ask(door, {"id": "mara-and-teo"}, headers={"Content-Type": "text/plain", "Host": "x"})[0], 415)
    check("a set is removed", ask("remove", {"id": "mara-and-teo"}), (200, {"id": "mara-and-teo"}))
    check("and gone from the list", ask("list")[1]["sets"], [])
    passed("the dataset store and its doors hold")
