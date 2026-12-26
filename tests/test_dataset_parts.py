"""Splitting, cutting, leaving out and masking by words on the Dataset bench.

    python3 tests/test_dataset_parts.py

The shot finder against clips whose cuts are known, the panel finder and the
arithmetic of a panel's crop against `creator/crop.py`, a file that is left out
in the checks and the export, and what is asked of SAM for a list of words.
Skips what needs Pillow, PyAV or node where that is missing.
"""

import json
import os
import shutil
import subprocess
import tempfile

import layout
from harness import check, passed

pkg = layout.load("prompting", "crop", "dataset", "dataset_look", "dataset_write", "dataset_checks", "dataset_masks", "dataset_export", "dataset_shots")
dataset, shots = pkg.dataset, pkg.dataset_shots

# ---- a file that is left out
row = lambda ident, **more: {"id": ident, "file": f"{ident}.png", "kind": "image", "captions": {}, **more}
doc = {"id": "x", **dataset.clean({"name": "X", "teaches": "everything", "models": ["krea2"], "shown": "krea2", "trainer": "ai-toolkit",
                     "files": [row("f1", captions={"krea2": {"parts": [["who", "A cat."]], "by": "hand"}}, approved=True),
                               row("f2", out=True, mask="0" * 24, approved=True, captions={"krea2": {"parts": [["who", "A dog."]], "by": "hand"}}), row("f3", out="yes")]})}
check("only a plain yes leaves a file out", [file["out"] for file in doc["files"]], [False, True, False])
size = lambda file: {"width": 1024, "height": 1024, "plain": ".png"}
rows = pkg.dataset_export.plan(doc, {}, "krea2", size)
check("it is not in the export", [one["file"] for one in rows], ["f1", "f3"])
check("nor does its mask ask for others", [one.get("mask") for one in rows], [None, None])
found = pkg.dataset_checks.run(doc, {}, gone=["f2"], masks={"f2": "lost"})
check("nothing is said of it, though it is gone", [one for one in found if "f2" in (one.get("files") or [])], [])
check("and it is no example", pkg.dataset_write.examples(doc, doc["files"][2], "krea2"), [[["who", "A cat."]]])

# ---- where one shot ends
try:
    import av
    import numpy as np
    from PIL import Image
except ImportError:
    np = None
if np is not None:
    rng = np.random.default_rng(3)
    scenes = [np.kron(rng.integers(0, 256, (6, 8, 3), dtype=np.uint8), np.ones((20, 20, 1), dtype=np.uint8)) for _ in range(4)]
    moving = lambda scene, at: np.roll(scenes[scene], at * 2, axis=1)
    plan = [(0, 20), (1, 15), (2, 30), (3, 11)]
    film = [moving(scene, at) for scene, long in plan for at in range(long)]
    # A flash in the third shot, which is no cut.
    film[50] = np.full_like(film[50], 255)
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "cuts.mp4")
        with av.open(path, "w") as out:
            stream = out.add_stream("libx264", rate=24)
            stream.width, stream.height, stream.pix_fmt = 160, 120, "yuv420p"
            for frame in film:
                out.mux(stream.encode(av.VideoFrame.from_ndarray(frame, format="rgb24")))
            out.mux(stream.encode(None))
        got = shots.cuts(path)
        check("every cut is found, and neither motion nor a flash is one", [round(at * 24, 1) for at in got["cuts"]], [19.5, 34.5, 64.5])
        check("in the source's own time where only a stretch is asked for", [round(at * 24, 1) for at in shots.cuts(path, 1.0, 2.0)["cuts"]], [34.5])
        check("a still picture has none", shots.find(np.stack([scenes[0]] * 9), [at / 24 for at in range(9)]), [])
        fast = np.stack([np.roll(scenes[0], at * 40, axis=1) for at in range(20)])
        check("nor has a pan as fast as they come", shots.find(fast, [at / 24 for at in range(20)]), [])

# ---- what SAM is asked for, and what is made of it
try:
    import torch
except ImportError:
    torch = None
if torch and np is not None:
    import sys
    import types

    asked = []
    sys.modules["folder_paths"] = types.ModuleType("folder_paths")
    sys.modules["nodes"] = nodes = types.ModuleType("nodes")

    class Sam:
        @staticmethod
        def execute(model, image, conditioning):
            asked.append(conditioning)
            mask = torch.zeros(image.shape[:3])
            if "person" in conditioning:
                mask[:, :, :32] = 1
            if "hat" in conditioning:
                mask[:, :16, :] = 1
            return [mask]
    nodes.NODE_CLASS_MAPPINGS = {"SAM3_Detect": Sam}
    clip = types.SimpleNamespace(tokenize=lambda text: text, encode_from_tokens_scheduled=lambda tokens: tokens)
    # The picture loader wants the whole of ComfyUI, and is not asked here.
    parts = layout.load("crop", "cutout", package="mmcwords")
    parts.media = sys.modules["mmcwords.media"] = types.ModuleType("mmcwords.media")
    parts = layout.load("crop", "cutout", "plate", package="mmcwords")
    import contextlib

    parts.cutout._node_context = contextlib.nullcontext
    parts.plate._segment_model = lambda name, words=False: ("model", clip)
    check("words are taken apart, without what core would read as a count", parts.plate.words_of(" Person , hat:3;(red) dress,,person,Person"), ["Person", "hat 3", "red dress", "person"])
    alpha = parts.plate.matte_named(torch.zeros(1, 64, 64, 3), ["person"], ["hat"])
    check("a word stands for everybody, not for the likeliest one", asked, ["person:20", "hat:20"])
    check("what is not wanted is taken off", [float(alpha[0, y, x]) for y, x in ((40, 10), (5, 10), (40, 50))], [1.0, 0.0, 0.0])

# ---- the browser's half
WHOLE = {"x": 0.1, "y": 0.2, "w": 0.6, "h": 0.5, "turn": 90, "mirror": "h"}
JS = """
const out = {};
const slanted = (i, j, at, c) => (i * 53 + at * 67 + c * 40) % 256, striped = (i, j, at, c) => (j * 91 + c * 40) % 256;
const sheet = (w, h, boxes, field, noise = 0, look = slanted) => {
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 5; const roll = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let n = 0; n < w * h; n += 1) for (let c = 0; c < 3; c += 1) data[n * 4 + c] = field + (roll() - 0.5) * noise;
  boxes.forEach(([x, y, bw, bh], at) => { for (let j = y; j < y + bh; j += 1) for (let i = x; i < x + bw; i += 1) for (let c = 0; c < 3; c += 1)
    data[(j * w + i) * 4 + c] = look((i + j) >> 3, j >> 3, at, c); });
  return S.panelsIn(data, w, h).map((box) => [box.x * w, box.y * h, box.w * w, box.h * h].map(Math.round));
};
out.grid = sheet(320, 220, [[10, 10, 145, 95], [165, 10, 145, 95], [10, 115, 145, 95], [165, 115, 145, 95]], 255, 12);
out.collage = sheet(300, 300, [[0, 0, 300, 140], [0, 150, 90, 150], [100, 150, 200, 150]], 0);
out.plain = sheet(200, 100, [[0, 0, 200, 100]], 255);
out.border = sheet(200, 100, [[20, 10, 160, 80]], 0);
out.striped = sheet(200, 100, [[0, 0, 200, 100]], 255, 0, striped).length;
out.abutting = sheet(200, 200, [[0, 0, 100, 100], [100, 0, 100, 100], [0, 100, 100, 100], [100, 100, 100, 100]], 0, 0, (i, j, at, c) => 40 + [0, 160, 200, 60][at] * (c + 1) / 3 + i % 5);
out.within = S.within(WHOLE, { x: 0.5, y: 0, w: 0.5, h: 0.5 });
out.even = S.evenly(3, 2).length;
out.trained = [0.1, 0.2, 0.21, 1, 3.7, 3.75, 5.1, 5.17, 60].map(S.trainedOf).map((long) => long && Math.round(long * 24));
out.pieces = S.piecesOf([3, 1, 9], 0.5, 4);
const doc = D.blank("Parts", "people", ["h3"]);
const [id] = D.addFiles(doc, [{ path: "a.mp4", kind: "video", trim: { start: 1, end: 9 }, crop: { x: 0, y: 0, w: 0.5, h: 1 } }]);
const mara = D.addSubject(doc, { name: "Mara" });
D.setWho(doc, [id], mara, true);
D.byId(doc.files, id).mute = true;
const before = JSON.stringify(doc), history = new D.History();
let ids;
history.step(doc, (held) => { ids = D.splitFile(held, id, [{ trim: { start: 1, end: 3 } }, { trim: { start: 3, end: 9 } }]); });
out.split = ids.map((one) => { const file = D.byId(doc.files, one); return [file.file, file.trim, file.crop, file.mute, file.out, D.whoIn(doc, file).join() === mara]; });
out.left = D.byId(doc.files, id).out;
out.doc = JSON.parse(JSON.stringify(doc));
history.undo(doc);
out.undone = JSON.stringify(doc) === before;
history.redo(doc);
out.redone = JSON.stringify(doc) === JSON.stringify(out.doc);
console.log(JSON.stringify(out));
"""
if shutil.which("node"):
    with open(layout.js("datasetsplit.js"), encoding="utf-8") as handle:
        text = handle.read()
    # Only what is arithmetic: the rest of the module wants a browser.
    pure = text[text.index("const SEARCHED"):text.index("/** What both windows have")]
    names = "panelsIn, evenly, within, piecesOf, trainedOf"
    code = f"import * as D from {json.dumps('file://' + layout.js('datasetdoc.js'))};\n{pure}\nconst S = {{ {names} }}, WHOLE = {json.dumps(WHOLE)};\n{JS}"
    ran = subprocess.run(["node", "--input-type=module"], input=code.replace("export ", ""), capture_output=True, text=True)
    if ran.returncode:
        raise SystemExit(ran.stderr[-3000:])
    out = json.loads(ran.stdout)

    near = lambda got, want: len(got) == len(want) and all(abs(a - b) <= 2 for one, other in zip(got, want) for a, b in zip(one, other))
    check("a contact sheet comes apart, noise and all", near(out["grid"], [[10, 10, 145, 95], [165, 10, 145, 95], [10, 115, 145, 95], [165, 115, 145, 95]]) or out["grid"], True)
    check("so does a collage of unequal rows", near(out["collage"], [[0, 0, 300, 140], [0, 150, 90, 150], [100, 150, 200, 150]]) or out["collage"], True)
    check("a picture stays one", out["plain"], [[0, 0, 200, 100]])
    check("and loses its border", near(out["border"], [[20, 10, 160, 80]]) or out["border"], True)
    check("stripes are no sheet", out["striped"], 1)
    check("panels with nothing between them are told by their edges", near(sorted(out["abutting"]), [[0, 0, 100, 100], [0, 100, 100, 100], [100, 0, 100, 100], [100, 100, 100, 100]]) or out["abutting"], True)
    check("an even grid", out["even"], 6)

    crop = pkg.crop
    whole, part = crop.parse(WHOLE), crop.parse(out["within"])
    (left, top, right, bottom), box = crop.box((1000, 800), whole), crop.box((1000, 800), part)
    check("a panel of a framed picture is that part of it, the turn and mirror kept", (box, part.turn, part.mirror),
          (((left + right) // 2, top, right, (top + bottom) // 2), 90, "h"))
    check("the browser knows what H3 trains on", out["trained"], [pkg.dataset_export.legal(int(long * 24 + 0.01)) or None for long in (0.1, 0.2, 0.21, 1, 3.7, 3.75, 5.1, 5.17)] + [124])
    check("cuts outside a stretch make no piece", out["pieces"], [{"start": 0.5, "end": 1}, {"start": 1, "end": 3}, {"start": 3, "end": 4}])
    half = {"x": 0, "y": 0, "w": 0.5, "h": 1}
    check("the pieces have the crop, the people and the sound of the whole", out["split"],
          [["a.mp4", {"start": 1, "end": 3}, half, True, False, True], ["a.mp4", {"start": 3, "end": 9}, half, True, False, True]])
    check("which is left out", out["left"], True)
    check("one step back, and forth", (out["undone"], out["redone"]), (True, True))
    kept = dataset.clean(out["doc"])
    check("the server keeps it as it is", [{key: file[key] for key in ("out", "trim", "mute", "frame")} for file in kept["files"]],
          [{key: file[key] for key in ("out", "trim", "mute", "frame")} for file in out["doc"]["files"]])

passed("all checks passed")
