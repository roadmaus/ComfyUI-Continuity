"""A splat can be watched while it is built.

    python3 tests/test_splat_live.py

The stage moves gaussian n of one snapshot to gaussian n of the next, so what
is held first is that they are the same gaussian: chosen once, only ever added
to, and written unsorted. Then what the stage works out from what it is sent.
Get either wrong and nothing fails; the scene just boils.

The JS half is left out if node is not installed.
"""

import io
import shutil
import sys

import numpy as np

import layout

pkg = layout.load("outputs", "splatlive", "splat")
splat, live = pkg.splat, pkg.splatlive

from harness import check, passed

# ---- which gaussians ----
sample = live.Sample(1000, 50000, seed=3, shown=400)
early, wide = sample.at(1000)
later, _ = sample.at(20000)
every, widen = sample.at(50000)
check("a snapshot is the last one with more on the end", list(later[:len(early)]), list(early))
check("nothing is shown that does not exist yet", bool(later.max() < 20000), True)
check("no more than there is room for", len(every), 400)
check("half the room is for what it starts from", len(early), 200)
check("nothing twice", len(set(every.tolist())), 400)
check("what stands for five is drawn wider", round(float(wide[0]), 3), round(5 ** 0.5, 3))
check("and never past the widest", float(widen.max()), live.WIDEST)
small, one = live.Sample(300, 100, shown=400).at(300)
check("a scene that fits is shown whole, as it is", (len(small), float(one.max())), (300, 1.0))

# ---- as bytes ----
xyz = np.arange(12, dtype=np.float32).reshape(4, 3)
sizes = np.array([1.0, 4.0, 2.0, 3.0], dtype=np.float32)[:, None].repeat(3, 1)
rest = (np.tile([1.0, 0, 0, 0], (4, 1)), np.ones((4, 1)), np.zeros((4, 1, 3)))
first = lambda raw: np.frombuffer(raw, "<f4").reshape(4, 8)[:, 0].tolist()  # noqa: E731
check("a snapshot keeps the order it was given", first(splat.splat_bytes(xyz, sizes, *rest, ranked=False)), [0, 3, 6, 9])
check("the viewer's file is still largest first", first(splat.splat_bytes(xyz, sizes, *rest)), [3, 9, 6, 0])

# ---- one build's worth ----
live.put("a", "splat", b"1")
live.put("a", "splat", b"2")
check("the newest is what is handed over", live.get("a", "splat")[0], b"2")
live.put("b", "sheet", b"3", "image/jpeg")
check("another build's is let go", (live.get("a", "splat"), live.get("b", "sheet")), (None, (b"3", "image/jpeg")))
live.drop("a")
check("a build only drops its own", live.get("b", "sheet") is None, False)
live.drop("b")
check("a build that is over has nothing", live.get("b", "sheet"), None)
check("and nobody's token is nobody's", live.get(None, "sheet"), None)

# ---- the views ----
from PIL import Image  # noqa: E402

page, laid = live.sheet((Image.new("RGB", s, c) for s, c in [((400, 200), "red"), ((200, 400), "blue")]), 2)
check("each photograph keeps its shape", laid["sizes"], [[144, 72], [72, 144]])
pixel = Image.open(io.BytesIO(page)).getpixel((144 + 30, 100))
check("and is in its own cell", pixel[2] > 200 and pixel[0] < 60, True)

# COLMAP's line has a `total` of its own beside the sheet, which has to get through.
said, say = [], splat._say
splat._say = lambda token, stage, **extra: said.append((stage, extra))
splat._contact_sheet("c", "features", [Image.new("RGB", (400, 200))], 1, done=0, total=1)
splat._say = say
live.drop("c")
check("the page goes out with COLMAP's count beside it", [(stage, extra["done"], extra["total"], extra["sheet"]["sizes"])
      for stage, extra in said], [("features", 0, 1, [[144, 72]])])

K = np.array([[100.0, 0, 50], [0, 100.0, 25], [0, 0, 1]])
pose = np.eye(4)
pose[:3, 3] = [-1, -2, -3]                      # stands at (1, 2, 3), Y down
row = live.cameras([pose], [K], [(100, 50)], [7])[0]
check("a camera is told Y-up", row, [1, -2, -3, 0, 0, -1, 0, 1, 0, 0.5, 0.25, 7])
check("agreeing with where the viewer opens", splat.first_camera(pose, np.zeros((1, 3)))["forward"], row[3:6])

if not shutil.which("node"):
    passed("splat snapshots (node is not installed, so not the stage's half)")
    sys.exit(0)

SCRIPT = """
const { startFrom, overlook } = await import("./web/creator/splatview.js");
const { grid, curve } = await import("./web/creator/splatlive.js");
const shot = (...xs) => {
  const data = new Float32Array(12 * 8), colour = new Uint8Array(4 * 8);
  xs.forEach((x, i) => { data[12 * i] = x; colour.set([100, 100, 100, 200], 4 * i); });
  return { count: xs.length, data, colour };
};
const said = ({ data, colour }, n) => Array.from({ length: n }, (_, i) => [data[12 * i], colour[4 * i + 3]]);
const was = shot(0, 0), now = shot(1, 100);
const ring = (from, to, n) => Array.from({ length: n }, (_, i) => {
  const a = from + ((to - from) * i) / n;
  return [4 * Math.sin(a), 1, 4 * Math.cos(a), -Math.sin(a), 0, -Math.cos(a), 0, 1, 0, 1, 1, i];
});
const all = overlook(ring(0, 2 * Math.PI, 12), 4), side = overlook(ring(-0.5, 0.5, 12), 4);
const hundreds = grid(500, 900, 500), few = grid(4, 900, 500);
console.log(JSON.stringify({
  first: said(startFrom(null, 1, 10, shot(5)), 1),
  there: said(startFrom({ was, now }, 1, 10, shot(2, 100, 7)), 3),
  between: said(startFrom({ was, now }, 0.25, 10, shot(2, 100)), 2),
  target: all.target.map((v) => Math.round(v * 10) / 10), round: all.sway,
  outside: all.distance > 4, sways: side.sway !== null, faces: Math.abs(side.yaw) % (2 * Math.PI),
  fits: Math.ceil(500 / hundreds.columns) * (hundreds.cell / 1.5 + 8) <= 509 && hundreds.columns * (hundreds.cell + 8) <= 909,
  few: few.cell <= 170,
  curve: curve([{ step: 0, steps: 100, psnr: 10 }, { step: 50, steps: 100, psnr: 20 }]), one: curve([{ step: 0, steps: 9, psnr: 1 }]),
}));
"""
with layout.pack() as tree:
    got = layout.in_pack(SCRIPT, tree)

check("the first snapshot comes up in place", got["first"], [[5, 0]])
check("the next starts where the last got to, new ones unseen", got["there"], [[1, 200], [100, 200], [7, 0]])
check("one overtaken is picked up on its way; one that was moved, where it went out",
      got["between"], [[0.25, 200], [0, 100]])
check("cameras all round something are watched from outside, looking at it", (got["target"], got["outside"]),
      ([0, 1, 0], True))
check("going all the way round it", got["round"], None)
check("cameras on one side of it are watched from that side", got["sways"], True)
check("facing them", min(got["faces"], 6.2832 - got["faces"]) < 0.1, True)
check("five hundred photographs fit", got["fits"], True)
check("four are not posters", got["few"], True)
check("the quality line keeps the bar's place", [[round(v, 3) for v in p] for p in got["curve"]], [[0.15, 1], [0.55, 0]])
check("one point is not a line", got["one"], [])

passed("splat snapshots, and the stage they are drawn on")
