"""The masks of a training set: kept, framed like their pictures, and exported
the way each trainer finds them.

    <comfy-venv>/bin/python3 tests/test_dataset_masks.py

The picture has a corner of its own and the mask is white exactly there, so a
mask that was turned, mirrored or cropped any other way than its picture shows
in the pixels. Where node is, the browser's framing is held against the same.

Needs Pillow and numpy, and skips itself without them.
"""

import io
import json
import os
import shutil
import tempfile
import time

import layout
from harness import FAILURES, check, passed, skip

try:
    import numpy as np
    from PIL import Image
except ImportError as missing:
    skip(str(missing))

pkg = layout.load("prompting", "crop", "dataset", "dataset_look", "dataset_write", "dataset_masks", "dataset_export", "dataset_checks")
dataset, masks, export, framing = pkg.dataset, pkg.dataset_masks, pkg.dataset_export, pkg.crop
root, source, out = (tempfile.mkdtemp(prefix=f"masks-{name}-") for name in ("sets", "from", "to"))


def png(image, kind="PNG"):
    held = io.BytesIO()
    image.save(held, kind)
    return held.getvalue()


def refused(label, work, says):
    try:
        work()
    except ValueError as problem:
        check(label, says in str(problem), True)
        return
    FAILURES.append(f"{label}: was not refused")


# Red in the upper left ninth and blue elsewhere; the mask is white where it is red.
W, H = 300, 180
picture = Image.new("RGB", (W, H), "blue")
picture.paste("red", (0, 0, 100, 60))
picture.save(os.path.join(source, "a.png"))
picture.save(os.path.join(source, "b.png"))
picture.save(os.path.join(source, "c-masklabel.png"))
corner = Image.new("L", (W, H), 0)
corner.paste(255, (0, 0, 100, 60))

ident = dataset.save(root, {"name": "Mara"})["id"]
name = masks.keep(root, ident, png(corner), (W, H))
at = lambda name: masks.path(root, ident, name)

# ---- keeping one -------------------------------------------------------------

check("a mask is kept by what is in it", (bool(dataset.MASK.fullmatch(name)), masks.keep(root, ident, png(corner))), (True, name))
check("and only once", os.listdir(os.path.join(root, ident, "masks")), [f"{name}.png"])
clear = Image.new("RGBA", (W, H), (255, 255, 255, 0))
clear.paste((255, 255, 255, 255), (0, 0, 100, 60))
check("what is transparent is black", masks.keep(root, ident, png(clear)), name)
deep = Image.fromarray(np.asarray(corner).astype(np.uint16) * 257)
check("16 bits are read as well as 8", masks.keep(root, ident, png(deep)), name)
check("a black one is no mask", masks.keep(root, ident, png(Image.new("L", (W, H)))), None)
check("a smaller one of the same shape will do", bool(masks.keep(root, ident, png(corner.resize((150, 90))), (W, H))), True)
refused("one of another shape will not", lambda: masks.keep(root, ident, png(corner.resize((180, 180))), (W, H)), "another shape")
refused("nor what is no picture", lambda: masks.keep(root, ident, b"no"), "could not be read")
refused("nor one for a set that is gone", lambda: masks.keep(root, "nobody", png(corner)), "no such set")
refused("a name cannot lead out of the folder", lambda: at("../../set"), "not a mask")

# ---- the document ------------------------------------------------------------

row = lambda ident, file="a.png", kind="image", **more: {"id": ident, "file": file, "kind": kind, "captions": {
    model: {"parts": [["who", "A corner."]], "by": "hand"} for model in dataset.MODELS}, **more}
clean = lambda *files, **more: {"id": ident, "rev": 1, **dataset.clean({"name": "Mara", "teaches": "everything", "files": list(files), **more})}
kept = clean(row("f1", mask=name), row("f2", "a.mp4", "video", mask=name), row("f3", mask="../x"), row("f4"))
check("only a picture has one, and only by a name", [file["mask"] for file in kept["files"]], [name, None, None, None])
copy = dataset.save(root, {"name": "Copy", "files": [row("f1", mask=name)]}, ident)["id"]
check("a copy of the set takes the masks along", os.listdir(os.path.join(root, copy, "masks")), [f"{name}.png"])

lost = "0" * 24
beyond = {"x": 0.5, "y": 0.5, "w": 0.5, "h": 0.5}
found = masks.wrong(root, clean(row("f1", mask=name), row("f2", mask=lost), row("f3", mask=name, crop=beyond), row("f4")))
check("a lost mask is known, and one the crop leaves nothing of", found, {"f2": "lost", "f3": "blank"})
stops = {one["check"]: one["stop"] for one in pkg.dataset_checks.run(clean(row("f2", mask=lost), row("f3", mask=name)), {}, masks={"f2": "lost", "f3": "blank"})}
check("the first stops an export, the second does not", (stops["mask_lost"], stops["mask_blank"]), (True, False))

# ---- framed as its picture is ------------------------------------------------

CROPS = [None, {"x": 0.1, "y": 0.05, "w": 0.45, "h": 0.6}, *({"x": 0.05, "y": 0.1, "w": 0.7, "h": 0.8, "turn": turn, "mirror": mirror}
                                                          for turn in framing.TURNS for mirror in framing.MIRRORS)]
same = []
for crop in CROPS:
    window = framing.parse(crop)
    shown = np.asarray(framing.pil(picture, window))[..., 0] > 127
    same.append(bool((shown == (np.asarray(masks.framed(at(name), window, (W, H))) > 127)).all()))
check("a mask is turned, mirrored and cropped with its picture", same, [True] * len(CROPS))
laid = np.asarray(Image.open(io.BytesIO(masks.drawn(at(name), "paint"))))
check("to paint on, it is white and as opaque as it counts", (laid[5, 5].tolist(), laid[170, 290, 3]), ([255] * 4, 0))
laid = np.asarray(Image.open(io.BytesIO(masks.drawn(at(name), "shade", framing.parse({"x": 0, "y": 0, "w": 0.5, "h": 1})))))
check("to dim with, it is dark where nothing counts, and framed", (laid.shape[:2], laid[5, 5, 3], laid[170, 140, 3] > 150), ((180, 150), 0, True))

# ---- the export --------------------------------------------------------------

resolve = lambda name: os.path.join(source, name)
look = lambda file: export.measure(resolve(file["file"]), file["kind"])
write = lambda doc, model="krea2", **more: export.write(doc, {}, model, out, look, resolve, masks=at, **more)
turned = {"x": 0, "y": 0, "w": 0.6, "h": 0.5, "turn": 90, "mirror": "h"}
files = [row("f1", mask=name), row("f2", "b.png", mask=name, crop=turned), row("f3"), row("f4", "c-masklabel.png")]


def tree(home):
    return sorted(os.path.relpath(os.path.join(where, one), home) for where, _, held in os.walk(home) for one in held)


def agree(one, other):
    """Whether a written mask is white exactly where its written picture is red."""
    shown, held = Image.open(one).convert("RGB"), Image.open(other)
    return held.mode == "L" and shown.size == held.size and bool(((np.asarray(shown)[..., 0] > 127) == (np.asarray(held) > 127)).all())


done = write(clean(*files))
home = os.path.join(out, ident, "krea2")
check("Fizgig finds each beside its picture, and no picture goes by a mask's name", tree(os.path.join(home, ident)), sorted([
    "a.png", "a.txt", "a-masklabel.png", "b.png", "b.txt", "b-masklabel.png", "a-2.png", "a-2.txt", "c-masklabel_.png", "c-masklabel_.txt"]))
check("cropped, turned and mirrored with it", [agree(os.path.join(home, ident, f"{one}.png"), os.path.join(home, ident, f"{one}-masklabel.png")) for one in "ab"], [True, True])
check("they are counted", (done["files"], done["masks"]), (4, 2))
read = lambda *where: open(os.path.join(home, *where), encoding="utf-8").read()
check("and the steps say to tick it", "Tick Train on the parts your masks show" in read("READ ME.txt"), True)

people = dict(teaches="people", trainer="ai-toolkit", subjects=[{"id": "s1", "name": "_masks", "word": "zwxem", "class": "woman"}], frames=[{"id": "g1", "name": "Mara", "subjects": ["s1"]}])
write(clean({**files[0], "frame": "g1"}, {**files[1], "frame": "g1"}, files[2], **people))
check("ai-toolkit gets them in a folder of their own, and a white one for the rest", tree(os.path.join(home, "_masks")), ["masks/a.png", "masks/b.png", "others/a.png"])
check("each like its picture", [agree(os.path.join(home, "masks", f"{one}.png"), os.path.join(home, "_masks", "masks", f"{one}.png")) for one in "ab"], [True, True])
white = Image.open(os.path.join(home, "_masks", "others", "a.png"))
check("the white one is white", (white.size, white.getextrema()), ((W, H), (255, 255)))
job = read("ai-toolkit.yaml")
check("its job names both folders, and what black counts", (job.count("mask_path: "), json.dumps(os.path.join(os.path.realpath(home), "_masks", "others")) in job, job.count("mask_min_value: 0.1")), (2, True, 2))

write(clean(row("f1"), trainer="ai-toolkit"))
check("a set without masks is written as before", (os.path.exists(os.path.join(home, "_masks")), "mask_" in read("ai-toolkit.yaml") or "The masks" in read("READ ME.txt")), (False, False))
refused("a lost mask is no reason to train it whole", lambda: write(clean(row("f1", mask=lost))), "its mask is no longer")

# ---- what nothing names ------------------------------------------------------

spare = masks.keep(root, ident, png(Image.new("L", (W, H), 90)))
old = time.time() - masks.KEPT - 60
os.utime(at(name), (old, old))
os.utime(at(spare), (old, old))
fresh = masks.keep(root, ident, png(Image.new("L", (W, H), 91)))
masks.sweep(root, clean(row("f1", mask=name)))
check("only an old one that nothing names is swept up", [os.path.exists(at(one)) for one in (name, spare, fresh)], [True, False, True])

# ---- the browser's arithmetic ------------------------------------------------

if shutil.which("node"):
    import re
    import subprocess

    with open(os.path.join(layout.ROOT, "web", "creator", "datasetedit.js"), encoding="utf-8") as handle:
        code = re.search(r"export (function framing\(.*?\n}\n)", handle.read(), re.S).group(1)
    ran = subprocess.run(["node", "-e", code + f"console.log(JSON.stringify({json.dumps(CROPS)}.map((crop) => framing({W}, {H}, crop))))"], capture_output=True, text=True, check=True)
    ramp = Image.fromarray(np.stack([np.tile(np.arange(W) % 256, (H, 1)), np.tile(np.arange(H)[:, None], (1, W)), np.tile(np.arange(W) // 256, (H, 1))], -1).astype(np.uint8))
    off = []
    for crop, lens in zip(CROPS, json.loads(ran.stdout)):
        framed = np.asarray(framing.pil(ramp, framing.parse(crop)))
        a, b, c, d, e, f = lens["matrix"]
        met = 0
        for px, py in ((px + 0.5, py + 0.5) for px in range(0, W, 23) for py in range(0, H, 17)):
            x, y = a * px + c * py + e, b * px + d * py + f
            if not (1 <= x < framed.shape[1] - 1 and 1 <= y < framed.shape[0] - 1):
                continue
            met += 1
            r, g, over = map(int, framed[int(y), int(x)])
            off.append(max(abs(r + 256 * over - int(px)), abs(g - int(py))))
        off.append(0 if met > 20 else 99)
        off.append(max(abs(lens["width"] - framed.shape[1]), abs(lens["height"] - framed.shape[0])) - 0.5)
    check("the browser frames a picture as the export does, to the pixel", max(off) <= 1, True)

for folder in (root, source, out):
    shutil.rmtree(folder, ignore_errors=True)
passed("a mask stays on its picture, from the brush to the trainer")
