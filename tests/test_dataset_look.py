"""One file of a training set: what a model is shown of it, the still, comparing.

    python3 tests/test_dataset_look.py

No model: `ask` here is a function that keeps what it was given. The clip is
made on the spot, one sharp frame in every second of blur, and the suite skips
without PyAV and Pillow. `media` is stood in for, as in the review's suite.
"""

import base64
import io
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
layout.load("stagehand_clip", "dataset", "dataset_shots", "dataset_look")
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
asked = []


def words(content):
    return "\n".join(part["text"] for part in content if part["type"] == "text")


def sizes(content):
    out = []
    for part in content:
        if part["type"] == "image_url":
            out.append(Image.open(io.BytesIO(base64.b64decode(part["image_url"]["url"].split(",", 1)[1]))).size)
    return out


# ---- a clip ------------------------------------------------------------------

clip = {"file": source, "kind": "video", "trim": {"start": 1.0, "end": 7.5}, "crop": None}
facts = look.measure(clip, source, (5, 6))
choices = facts["still"]["choices"]
check("the stills are in order, one from each sixth", (len(choices), choices == sorted(choices)), (6, True))
check("and every sharp frame among them", {1.5, 2.5, 3.5, 4.5, 5.5} <= set(choices), True)
check("the one that stands for the clip is a sharp one", facts["still"]["at"] in {1.5, 2.5, 3.5, 4.5, 5.5}, True)
check("the clip's own length and rate are kept", (facts["of"]["seconds"], facts["of"]["rate"]), (8.0, 24.0))
try:
    look.measure({**clip, "trim": {"start": 9.0, "end": 10.0}}, source, (5, 6))
    check("a trim behind the end is refused", "measured", "refused")
except ValueError:
    pass

content, count = look.shown(clip, source)
check("a clip is eight frames and nothing else", ([part["type"] for part in content], count), (["image_url"] * 8, 8))
check("which share a megapixel, a quarter each at the least", sizes(content)[0], (640, 360))
moments = [at for at, _, _ in look._clips().pictures(source, 1.0, 1.0 + look.LONGEST, 24)]
check("no further than training goes", 5.0 < moments[-1] < look.LONGEST, True)
check("one that is short has as many as there are", len(look.frames(source, 1.0, 1.1)) <= 3, True)
face = Image.new("RGB", (900, 900))
content, count = look.shown(clip, source, None, PEOPLE, {"s1": face}, [{"text": "Not Teo.", "on": {"file": "f1", "area": [0, 0.7, 0.2, 0.3], "at": 2.0}}])
check("faces and a marked part come first, each with what it is", [part["type"] for part in content][:5], ["text", "image_url", "text", "image_url", "text"])
check("a face by name", ("This is Mara, from another file" in words(content), "Teo, from" in words(content)), (True, False))
text, images, videos = look.as_turn(content)
check("the model in ComfyUI is told which picture is which", (len(images), "Picture 3: The clip to caption" in text), (10, True))
content, count = look.shown(clip, source, video="data:clip")
check("a model that can watch gets the clip instead", (content, count), ([{"type": "video_url", "video_url": {"url": "data:clip"}}], "video"))
content, _ = look.shown(clip, source, None, PEOPLE, {"s1": face}, video="data:clip")
text, images, videos = look.as_turn(content)
check("in ComfyUI it stands behind the pictures", (len(images), videos, text.splitlines()[-1]), (1, ["data:clip"], "The video: The file to caption:"))
check("the stretch ends where the export ends it", [look.exported({"trim": {"start": 1.0, "end": end}}, 8.0) for end in (7.5, 3.0, 1.1)],
      [(1.0, 1.0 + 124 / 24), (1.0, 1.0 + 39 / 24), (1.0, 1.1)])
content, count = look.shown(clip, source, 2.5)
check("for a picture model it is the one still", (sizes(content), count), ([(640, 360)], 0))

# ---- a picture ---------------------------------------------------------------

row = {"file": still, "kind": "image", "trim": None, "crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}}
content, count = look.shown(row, still)
check("a picture is itself, as it is framed", (sizes(content), count), ([(320, 360)], 0))
check("a lone picture is not numbered", look.as_turn([*content, {"type": "text", "text": "Write."}])[0], "Write.")
check("a large one goes at a megapixel", [side // 8 for side in look._held(Image.new("RGB", (4096, 4096)), look.PIXELS).size], [128, 128])
facts = look.measure(row, still, (1, 2))
check("nothing is measured of a picture but which it is", facts, {"v": 2, "of": {"stamp": [1, 2], "trim": None, "crop": row["crop"]}})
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
for label, models, kinds in (("a clip is compared as a clip, and a picture model's caption with the still", ("h3", "moss"), (1, 1)),
                             ("without a model that trains on the clip only the still is sent", ("krea2", "moss"), (0, 1)),
                             ("and without one that trains on pictures no still", ("h3",), (1, 0))):
    look.compare(clip, source, {model: SAID for model in models}, verdicts(), PEOPLE, video="data:clip", still=2.5)
    sent = [part["type"] for part in asked.pop()[1]]
    check(label, (sent.count("video_url"), sent.count("image_url")), kinds)
for label, reply in (("no verdict at all", "{}"), ("a verdict that is none", '{"h3": {"who": {"verdict": "", "now": ""}}}')):
    try:
        look.compare(row, still, {"h3": SAID}, lambda *_: reply, PEOPLE)
        check(f"{label} is refused", "kept", "refused")
    except refine.RefineError:
        pass

passed("a file is shown as Fizgig shows it, and measured by code")
