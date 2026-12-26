"""Which files of a training set look alike, and which are poor pictures.

    python3 tests/test_dataset_sift.py

Pictures and clips made on the spot, each spoiled in one way, and the browser's
grouping in node. Skips without Pillow, PyAV and numpy.
"""

import json
import os
import shutil
import sys
import tempfile
import types

import layout
from harness import check, passed, skip

try:
    import av
    import numpy as np
    from PIL import Image, ImageEnhance, ImageFilter
except ImportError as missing:
    skip(str(missing))

pkg = layout.load("prompting", "refine_remote", "crop")
media = types.ModuleType("mmcpkg.media")
media.stream_rotation = lambda container, stream: 0
media.turned = lambda array, rotation: array
sys.modules["mmcpkg.media"] = pkg.media = media
layout.load("stagehand_clip", "dataset", "dataset_look", "dataset_sift")
dataset, sift = pkg.dataset, pkg.dataset_sift

folder = tempfile.mkdtemp(prefix="dataset-sift-")
root = os.path.join(folder, "sets")


def scene(seed, wide=1280, high=960):
    """Something with large shapes, fine grain and soft light, as a photo has."""
    rng = np.random.default_rng(seed)
    large = Image.fromarray(rng.integers(30, 220, (6, 8, 3), dtype=np.uint8)).resize((wide, high), Image.Resampling.BICUBIC)
    fine = np.kron(rng.integers(-28, 28, (high // 3 + 1, wide // 3 + 1, 1)), np.ones((3, 3, 1), dtype=int))[:high, :wide]
    return Image.fromarray((np.asarray(large).astype(int) + fine).clip(0, 255).astype(np.uint8))


def record(ident, picture, kind="image", trim=None, crop=None, file=None, **save):
    name = file or f"{ident}.{'jpg' if save else 'png'}"
    path = os.path.join(folder, name)
    if picture is not None:
        picture.save(path, **save)
    row = {"id": ident, "file": name, "kind": kind, "trim": trim, "crop": crop, "face": False}
    return row, sift.measure(row, path, [1, 1])


one = scene(1)
poor = lambda ident, picture, **save: sift.faults(*record(ident, picture, **save), "0.25")
check("a good picture has no fault", poor("good", one), [])
check("nor has a good JPEG", poor("jpeg", one, quality=88), [])
check("a blurred one", poor("soft", one.filter(ImageFilter.GaussianBlur(6))), ["soft"])
sharp_face = one.filter(ImageFilter.GaussianBlur(8))
sharp_face.paste(one.crop((400, 200, 900, 760)), (400, 200))
check("a sharp face before a soft background is a sharp picture", poor("face", sharp_face), [])
check("a small one", poor("small", one.resize((640, 480))), ["small"])
check("a dark one, and nothing is said of its edges", poor("dark", ImageEnhance.Brightness(one).enhance(0.15)), ["dark"])
check("one that is burnt out", poor("burnt", ImageEnhance.Brightness(one).enhance(3.2)), ["burnt"])
backdrop = Image.new("RGB", one.size, "white")
backdrop.paste(one.crop((400, 100, 900, 960)), (400, 100))
check("a white backdrop is no fault", poor("backdrop", backdrop), [])
check("a JPEG that was saved badly", poor("bad", one, quality=20), ["blocky"])
row, held = record("resaved", Image.open(os.path.join(folder, "bad.jpg")).crop((3, 5, 1200, 900)))
check("it leaves its grid when it is saved as something else, cropped too", held["blocky"] > 1.15 > sift.measure(row, os.path.join(folder, "good.png"), [1, 1])["blocky"], True)
face = {"id": "f", "kind": "image", "face": True}
check("a crop of a face is small by nature", sift.faults(face, {**held, "width": 300, "height": 300, "blocky": 1}, "full"), [])

# ---- alike
made = [record("a1", one), record("a2", one.resize((900, 675))), record("a3", one, quality=60), record("a4", one.crop((50, 30, 1280, 960))),
        record("a5", ImageEnhance.Brightness(one).enhance(1.15)), record("b1", scene(2)), record("b2", scene(3)),
        record("c1", one.convert("L").convert("RGB")), record("d1", Image.new("RGB", (800, 600), (90, 90, 90))), record("d2", Image.new("RGB", (800, 600), (90, 90, 90))),
        record("e1", None, file="a1.png", crop={"x": 0, "y": 0, "w": 0.98, "h": 1}), record("e2", None, file="a1.png")]
files, records = [row for row, _ in made], {row["id"]: found for row, found in made}
pairs = sift.alike(files, records)
of = lambda ident: sorted({name for pair in pairs if ident in pair for name in pair} - {ident})
check("a smaller copy, a worse one, a closer crop and another exposure are the same picture", [name for name in of("a1") if name[0] == "a"], ["a2", "a3", "a4", "a5"])
check("another picture is not, nor the same without its colour, nor two plain ones", [of(name) for name in ("b1", "b2", "c1", "d1")], [[]] * 4)
check("another part of the same file is no duplicate, the same part twice is", [name for name in of("a1") if name[0] == "e"], ["e2"])


def film(name, pictures, rate=24):
    path = os.path.join(folder, name)
    with av.open(path, "w") as out:
        stream = out.add_stream("libx264", rate=rate)
        stream.width, stream.height, stream.pix_fmt = 640, 480, "yuv420p"
        for picture in pictures:
            out.mux(stream.encode(av.VideoFrame.from_image(picture)))
        out.mux(stream.encode(None))


first, second = one.resize((640, 480)), scene(2).resize((640, 480))
film("v1.mp4", [first] * 24 + [second] * 24)
film("v2.mp4", [first] * 12 + [second] * 12, 12)
film("v3.mp4", [first] * 48)
clips = [record(name, None, "video", file=f"{name}.mp4") for name in ("v1", "v2", "v3")]
check("a clip saved at another rate is the same, one that only begins so is not", sift.alike([row for row, _ in clips], {row["id"]: found for row, found in clips}), [["v1", "v2"]])
check("a clip is held to the size it is exported at", [sift.faults(clips[0][0], {**clips[0][1], "width": 320, "height": 240}, size) for size in ("0.25", "0.5", "full")], [["small"], ["small"], []])

# ---- what is kept
ident = dataset.save(root, {"name": "Set", "files": [{"id": "a1", "file": "a1.png", "kind": "image"}], "distinct": [["a1", "gone"], ["a1"], 7]})["id"]
check("files nobody has are not told apart", dataset.load(root, ident)["distinct"], [])
sift.keep(root, ident, records)
check("only files of the set are kept", list(sift.load(root, ident)), ["a1"])
check("a number holds for the crop it was measured at", [sift.fresh(records["a1"], {"trim": None, "crop": crop}, [1, 1]) for crop in (None, {"w": 0.5})], [True, False])
with open(os.path.join(root, ident, sift.FILE), "w") as handle:
    handle.write("{")
check("a file that cannot be read is no more than nothing measured", sift.load(root, ident), {})

# ---- the browser's groups
if shutil.which("node"):
    script = """
import { alikeGroups, tellApart, leaveOut } from "DOC";
const numbers = { a: [512, 512, 0.9], b: [4000, 3000, 0.5], c: [2000, 1500, 0.7], d: [2000, 1500, 0.9], e: [1024, 1024, 0.2] };
const doc = { files: Object.keys(numbers).map((id) => ({ id, out: false, approved: false })), distinct: [] };
const of = (file) => (numbers[file.id] ? { width: numbers[file.id][0], height: numbers[file.id][1], sharp: numbers[file.id][2] } : null);
const pairs = [["a", "b"], ["b", "c"], ["a", "c"], ["d", "e"]];
const now = () => alikeGroups(doc, pairs, of).map((group) => group.map((file) => file.id).join(""));
const out = [now()];
doc.files[0].approved = true; out.push(now());
doc.files[0].approved = false; leaveOut(doc, ["c"], true); out.push(now());
tellApart(doc, ["a", "b"]); out.push(now());
delete numbers.d; out.push(now());
numbers.d = numbers.e; doc.distinct = []; doc.files[2].out = false; pairs.pop(); pairs.splice(0, 3, ["a", "b"], ["b", "d"], ["d", "e"]); numbers.b[2] = 1; out.push(now());
console.log(JSON.stringify(out));
""".replace("DOC", "file://" + layout.js("datasetdoc.js"))
    import subprocess

    ran = subprocess.run(["node", "--input-type=module"], input=script, capture_output=True, text=True)
    if ran.returncode:
        raise SystemExit(ran.stderr[-3000:])
    first, good, out, apart, unmeasured, chain = json.loads(ran.stdout)
    check("a larger one stays before a sharper one, and past a megapixel the sharpest", first, ["cba", "de"])
    check("one that was called good stays first", good, ["acb", "de"])
    check("what is left out is in no group", out, ["ba", "de"])
    check("nor are files that are all wanted", apart, ["de"])
    check("nor is one without numbers", unmeasured, [])
    check("everything in a group is alike to the one that stays", chain, ["bda"])

passed("look-alikes and poor files are found, and good ones left alone")
