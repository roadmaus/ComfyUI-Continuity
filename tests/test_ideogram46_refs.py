"""Ideogram 4.6's reference arithmetic, without ComfyUI.

Each picture is downscaled (never up) to 4096x4096 pixels, floored to the
32 px grid, held to 256-8192 a side and 6:1, and costs one token per 32x32
tile against a budget of 20,480 — upstream's `docs/inference.md`. The compile
works all of it out before queueing, so a picture core would raise on
mid-render is refused first, by name; and an edit in place is drawn at the
first picture's floored size.

    python3 tests/test_ideogram46_refs.py
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import layout  # noqa: E402
from harness import FAILURES, check  # noqa: E402

_pkg = layout.load("compile_image", "ideogram46_still")
st, ci = _pkg.ideogram46_still, _pkg.compile_image


def raises(label, call, *fragments):
    try:
        call()
    except Exception as problem:  # noqa: BLE001
        for fragment in fragments:
            if fragment not in str(problem):
                FAILURES.append(f"{label}: said {str(problem)!r}, want {fragment!r} in it")
    else:
        FAILURES.append(f"{label}: did not raise")


# ---- one picture's size ------------------------------------------------------

check("a picture under the cap is only floored to the grid", st.fit_reference(1000, 750), (992, 736))
check("on the grid already, it is left alone", st.fit_reference(2048, 1024), (2048, 1024))
check("never upscaled", st.fit_reference(300, 300), (288, 288))
w, h = st.fit_reference(8000, 6000)
check("past 4096x4096 it comes down to the cap, aspect kept, on the grid",
      (w * h <= st.REF_MAX_PIXELS, w % 32, h % 32, abs(w / h - 4 / 3) < 0.02), (True, 0, 0, True))
check("a token is a 32x32 tile", (st.tokens(4096, 4096), st.tokens(2048, 2048)), (16384, 4096))

raises("a picture under 256 a side is refused by name",
       lambda: st.check_reference(2, (300, 200), st.fit_reference(300, 200)), "picture 2", "256")
raises("past 6:1 is refused by name",
       lambda: st.check_reference(1, (7000, 1000), st.fit_reference(7000, 1000)), "picture 1", "6:1")
st.check_reference(1, (6000, 1000), st.fit_reference(6000, 1000))

# ---- the budget ------------------------------------------------------------------

def spent(sizes):
    return sum(st.tokens(*size) for size in sizes)


check("five 2048-square pictures are exactly the budget, and are left alone",
      (spent([(2048, 2048)] * 5), st.fit_budget([(2048, 2048)] * 5)), (20480, [(2048, 2048)] * 5))
six = st.fit_budget([(2048, 2048)] * 6)
check("a sixth makes them all a little smaller, on the grid and inside the budget",
      (len(set(six)), six[0][0] % 32, spent(six) <= 20480, six[0][0] >= 1800), (1, 0, True, True))
wide = st.fit_budget([(4096, 1024)] * 9 + [(1024, 4096)])
check("a wide picture keeps its shape",
      (3.8 < wide[0][0] / wide[0][1] < 4.2, spent(wide) <= 20480), (True, True))
held = st.fit_budget([(2048, 2048)] * 12, hold_first=True)
check("the picture edited in place keeps its size while the rest make the room",
      (held[0], held[1][0] < 2048, spent(held) <= 20480), ((2048, 2048), True, True))
whole = st.fit_budget([(4096, 4096)] + [(2048, 2048)] * 100, hold_first=True)
check("...and gives some up once they no longer can",
      (whole[0][0] < 4096, min(whole[1]) >= 256, spent(whole) <= 20480), (True, True, True))
check("more than fit at the smallest are sent at the smallest",
      set(st.fit_budget([(1024, 1024)] * 400)), {(256, 256)})

# ---- through the compile -----------------------------------------------------------

SIZES = {"room.png": (1000, 750), "big.png": (8000, 6000), "tiny.png": (200, 200),
         "sq.png": (2048, 2048)}


def compile_(**data):
    blob = {"arch": "ideogram46", "prompt": "a room", "aspect": "16:9", "short_edge": 1024}
    blob.update(data)
    return st.compile_still(blob, lambda name: SIZES[name])


edit = compile_(refs=["room.png"], edit_first=True)
check("an edit is drawn at Picture 1's /32 floor", (edit.width, edit.height), (992, 736))
check("...and the payload carries every picture's fitted size",
      edit.schedule["refs"], [[992, 736]])
check("snapback is on by default on an edit", edit.schedule.get("snapback"), True)
check("...off when the blob says so",
      compile_(refs=["room.png"], edit_first=True, snapback=False).schedule["snapback"], False)
big = compile_(refs=["big.png"], edit_first=True)
check("a huge Picture 1 is edited at its capped size",
      (big.width, big.height) == tuple(big.schedule["refs"][0]), True)
refs_only = compile_(refs=["room.png"])
check("pictures without the switch are references on the aspect pill's canvas",
      (refs_only.width, refs_only.height, "edit" in refs_only.schedule), (1824, 1024, False))
raises("a picture the model refuses is refused before queueing",
       lambda: compile_(refs=["tiny.png"]), "picture 1", "256")
many = compile_(refs=["sq.png"] * 60)
check("sixty pictures compile, read at a size that fits",
      (len(many.schedule["refs"]), spent(many.schedule["refs"]) <= 20480, many.schedule["shrunk"]),
      (60, True, True))
crowd = compile_(refs=["sq.png"] * 30, edit_first=True)
check("...and an edit is still drawn at Picture 1's own size", (crowd.width, crowd.height), (2048, 2048))
for source in ("pill", "img-2"):
    moved = compile_(refs=[{"filename": "room.png", "handle": "img-1"},
                           {"filename": "sq.png", "handle": "img-2"}],
                     edit_first=True, aspect_source=source)
    check(f"an edit shaped by {source} is a new picture, with nothing to snap back to",
          (moved.width, moved.height, "edit" in moved.schedule, "snapback" in moved.schedule),
          ((1824, 1024) if source == "pill" else (1024, 1024)) + (False, False))
crop = compile_(refs=[{"filename": "room.png", "handle": "img-1",
                       "crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}}], edit_first=True)
check("a framed picture is sized by its crop", crop.schedule["refs"][0][0] < 992, True)
check("the canvas allows up to 4096 a short edge and 6:1",
      (ci.canvas_of(st)["max_short_edge"], ci.canvas_of(st)["max_ratio"]), (4096, 6.0))
