"""One file of a training set looked at: what is sent, the still, the reply.

    python3 tests/test_dataset_look.py

No model: `ask` here is a function that keeps what it was given. The clip is
made on the spot, one sharp frame in every second of blur, and the suite skips
without PyAV and Pillow. `media` is stood in for, as in the review's suite.
"""

import json
import os
import sys
import tempfile
import types

import layout
from harness import check, passed, skip

try:
    import av
    import numpy as np
    from PIL import Image
except ImportError as missing:
    skip(str(missing))

pkg = layout.load("prompting", "refine_remote", "crop")
media = types.ModuleType("mmcpkg.media")
media.resolve = lambda filename: filename
media.stream_rotation = lambda container, stream: 0
media.turned = lambda array, rotation: array
sys.modules["mmcpkg.media"] = pkg.media = media
layout.load("stagehand_clip", "dataset", "dataset_look")
look, refine = pkg.dataset_look, pkg.prompting

folder = tempfile.mkdtemp(prefix="dataset-look-")
source, still = os.path.join(folder, "take.mp4"), os.path.join(folder, "one.png")
rng = np.random.default_rng(3)
sharp = np.kron(rng.integers(0, 2, (45, 80)), np.ones((8, 8)))[..., None].repeat(3, 2).astype(np.uint8) * 255
SHARP = {round(second * 24 + 12) for second in range(8)}
with av.open(source, "w") as out:
    video = out.add_stream("libx264", rate=24)
    video.width, video.height, video.pix_fmt = 640, 360, "yuv420p"
    for n in range(8 * 24):
        picture = sharp if n in SHARP else np.full((360, 640, 3), 90 + n % 60, np.uint8)
        out.mux(video.encode(av.VideoFrame.from_ndarray(picture, format="rgb24")))
    out.mux(video.encode(None))
Image.fromarray(sharp).save(still)

PEOPLE = [{"id": "s1", "name": "Mara", "class": "woman"}, {"id": "s2", "name": "Teo", "class": "man"}]
GOOD = {"people": [{"subject": "s1", "looks": "about thirty", "hair": "a short dark bob", "wears": "a grey suit", "does": "strides",
                    "where": "centre", "face": "profile", "mouth_moves": [[0.4, 1.9], [3, 2], "x"]},
                   {"subject": "s1", "looks": "somebody else"}, {"subject": "s9", "looks": ""}],
        "things": ["a rolled paper"], "happens": [{"at": 0.5, "what": "she crosses the room"}], "cuts": [], "place": "an office",
        "background": "tall windows", "text": [], "camera": {"framing": "full length", "angle": "side view", "move": "static"},
        "light": "warm", "look": "colour photograph", "still": {"pick": 2, "shows": "Mid-stride beside a window."}, "unsure": []}
asked = []


def ask(system, content, schema, tokens):
    asked.append((system, content, schema))
    return json.dumps(GOOD if "people" in schema["properties"] else {"shows": "Standing at the door."})


def words(content):
    return "\n".join(part["text"] for part in content if part["type"] == "text")


# ---- a clip ------------------------------------------------------------------

clip = {"file": source, "kind": "video", "trim": {"start": 1.0, "end": 7.5}, "crop": None}
face = Image.new("RGB", (900, 900))
facts = look.look(clip, source, (5, 6), ask, PEOPLE, {"s1": face}, [{"text": "Not Teo.", "on": {"file": "f1", "area": [0, 0.7, 0.2, 0.3], "at": 2.0}}], video=True, model="qwen")
system, content, schema = asked.pop()
kinds = [part["type"] for part in content]
check("a server that sees video gets the clip, a face, six stills and the marked part", (kinds.count("video_url"), kinds.count("image_url")), (1, 8))
check("who to expect is said by id", "s1 is Mara, a woman; s2 is Teo, a man" in words(content), True)
check("and so is what the person noted, and where", "About the lower left part of the picture: Not Teo." in words(content), True)
check("no further than training goes", "The clip, 5.2 s" in words(content), True)
choices = facts["still"]["choices"]
check("the stills are in order, one from each sixth", (len(choices), choices == sorted(choices)), (6, True))
check("and every sharp frame among them", {1.5, 2.5, 3.5, 4.5, 5.5} <= set(choices), True)
check("the pick is one of them", (facts["still"]["at"], facts["still"]["blurred"]), (facts["still"]["choices"][1], False))
check("what is seen in it is kept apart", (facts["still"]["shows"], "still" in facts["seen"]), ("Mid-stride beside a window.", False))
check("two rows for one person are not both hers", [row["subject"] for row in facts["seen"]["people"]], ["s1", ""])
check("a stretch that ends before it starts is none", facts["seen"]["people"][0]["mouth_moves"], [[0.4, 1.9]])
check("the clip's own length and rate are kept", (facts["of"]["seconds"], facts["of"]["rate"]), (8.0, 24.0))

look.look(clip, source, (5, 6), ask, video=False)
content = asked.pop()[1]
check("one that does not gets frames", [part["type"] for part in content].count("image_url"), look._clips().FRAMES + look.STILLS)
text, images = look.as_turn(content)
check("the model in ComfyUI is told which picture is which",
      (f"Picture {len(images)}: Still 6" in text, text.startswith("Picture 1: Nobody in this file")), (True, True))

again = look.look_at_still(clip, source, facts, 2.0, ask)
content = asked.pop()[1]
check("another still is one more picture", [part["type"] for part in content].count("image_url"), 1)
check("only the still changes", ({**again, "still": None}, again["still"]["at"], again["still"]["shows"]),
      ({**facts, "still": None}, 2.0, "Standing at the door."))
check("and a flat one is said to be blurred", again["still"]["blurred"], True)

# ---- a picture ---------------------------------------------------------------

row = {"file": still, "kind": "image", "trim": None, "crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}}
facts = look.look(row, still, (1, 2), ask, PEOPLE[:1])
schema = asked.pop()[2]
check("a picture is not asked about time", [key for key in ("happens", "cuts", "still") if key in schema["properties"]], [])
check("nor answered about it", (facts["as"], "happens" in facts["seen"], "still" in facts), ("picture", False, False))
check("facts hold until the crop, the trim or the file is another",
      [look.fresh(facts, row, (1, 2)), look.fresh(facts, {**row, "crop": None}), look.fresh(facts, row, (9, 2)), look.fresh(None, row)],
      [True, False, False, False])

# ---- a head out of the picture that shows somebody ---------------------------

for label, reply, box in (("a head is found", '{"box": [400, 100, 600, 300]}', [0.4, 0.1, 0.6, 0.3]), ("none is seen", '{"box": []}', None),
                          ("the whole picture is no head", '{"box": [0, 0, 1000, 1000]}', None), ("corners the wrong way round", '{"box": [600, 100, 400, 300]}', None),
                          ("prose", "At the top.", None)):
    check(label, look.head(face, PEOPLE[0], lambda *_: reply), box)
check("it is cut out with a little around it", look.headshot(face, [0.4, 0.1, 0.6, 0.3]).size, (270, 270))
check("and never past the edge", look.headshot(face, [0, 0, 0.5, 0.5]).size, (562, 562))

# ---- the captions, held against the file -------------------------------------

def verdicts(**wrong):
    def one(system, content, schema, tokens):
        asked.append((system, content, schema))
        return json.dumps({model: {part: {"verdict": "wrong" if part in wrong.get(model, {}) else "fits", "now": wrong.get(model, {}).get(part, "nothing to say")}
                                   for part in shape["properties"]} for model, shape in schema["properties"].items()})
    return one

SAID = [["who", "{s1} with a bob"], ["wears", ", a grey suit"], ["where", " by a door."], ["words", 'saying "Hello."']]
found = look.compare(row, still, {"h3": SAID, "krea2": SAID[:2]}, verdicts(h3={"wears": "a black shirt"}), PEOPLE)
system, content, schema = asked.pop()
check("it is shown the file and the captions, and nobody's face", [part["type"] for part in content], ["text", "image_url", "text"])
check("one request does for every model", list(schema["properties"]), ["h3", "krea2"])
check("the captions go by part, with people by name", "who: Mara with a bob\nwears: a grey suit" in words(content), True)
check("what is said is not asked about, since it hears nothing", list(schema["properties"]["h3"]["properties"]), ["who", "wears", "where"])
check("the shape is said in words, for a model held to no schema", '"krea2": {"who": {"verdict": "", "now": ""}' in words(content), True)
check("only what is wrong is kept, by model", found, {"h3": {"wrong": {"wears": "a black shirt"}}, "krea2": {"wrong": {}}})
taken = {**row, "captions": {"h3": {"checked": found["h3"]}, "krea2": {"checked": {"wrong": {"wears": "", "where": "a yard"}}}, "moss": {}}}
check("what the captions of a file are doubted for is one list", look.doubted(taken), {"wears": "a black shirt", "where": "a yard"})
look.look(row, still, (1, 2), ask, PEOPLE[:1], doubts=look.doubted(taken))
check("the next look hears what was doubted", "- wears: a black shirt" in words(asked.pop()[1]), True)
for label, models, kinds in (("a clip is compared as a clip, and a picture model's caption with the still", ("h3", "moss"), (1, 1)),
                             ("without a model that trains on the clip only the still is sent", ("krea2", "moss"), (0, 1)),
                             ("and without one that trains on pictures no still", ("h3",), (1, 0))):
    look.compare(clip, source, {model: SAID for model in models}, verdicts(), PEOPLE, video=True, still=2.5)
    sent = [part["type"] for part in asked.pop()[1]]
    check(label, (sent.count("video_url"), sent.count("image_url")), kinds)
for label, reply in (("no verdict at all", "{}"), ("a verdict that is none", '{"h3": {"who": {"verdict": "", "now": ""}}}')):
    try:
        look.compare(row, still, {"h3": SAID}, lambda *_: reply, PEOPLE)
        check(f"{label} is refused", "kept", "refused")
    except refine.RefineError:
        pass

one = look.read(json.dumps({"people": [{"subject": "", "hair": "red", "wears": "None specified."}], "camera": "low"}), False, PEOPLE[:1])
check("one person seen and one named are the same", one["people"][0]["subject"], "s1")
check("a field filled with nothing is empty", one["people"][0]["wears"], "")
for label, reply in (("prose", "A woman walks."), ("an empty object", "{}"), ("the wrong shapes", '{"people": "Mara", "things": {}}')):
    try:
        look.read(reply, True)
        check(f"{label} is refused", "read", "refused")
    except refine.RefineError:
        pass

passed("a file is looked at once, and what was seen is kept")
