"""MAGI-2's frame grid and canvases, in Python and in the browser's mirror.

    python3 tests/test_magi2_frames.py
"""

import layout
from harness import check, passed

layout.skip_without_node()

_pkg = layout.load("canvas", "magi2_declare")
canvas, declare = _pkg.canvas, _pkg.magi2_declare
RULES = declare.RULES

counts = canvas.legal_frame_counts(RULES)
check("every legal count is 4n+3", {n % 4 for n in counts}, {3})
check("5 s is 123 frames", canvas.frames_for_seconds(5, RULES), 123)
check("1 s is 23 frames", canvas.frames_for_seconds(1, RULES), 23)
check("only the single frame crosses a seam", canvas.feather_grid(RULES), (1,))
# 4L-3 decoded frames, whatever ends the shot has, for every length on offer.
for opens in (False, True):
    for closes in (False, True):
        check(f"padding fills whole latents (start {opens}, end {closes})",
              {(n + sum(declare.padding(opens, closes)) + 3) % 4 for n in counts}, {0})

SIZES = {("16:9", 512): (896, 512), ("16:9", 720): (1280, 720),
         ("9:16", 512): (512, 896), ("9:16", 720): (720, 1280),
         ("1:1", 512): (512, 512)}
for (label, edge), want in SIZES.items():
    check(f"{label} at {edge}",
          canvas.resolve_canvas(RULES.aspects[label], edge, RULES), want)

mirror = layout.run("""
const C = await import(process.argv[1]);
const r = C.rulesFor("magi2");
console.log(JSON.stringify({
  five: C.framesForSeconds(5, r), counts: C.legalFrameCounts(r), grid: C.featherGrid(r),
  sizes: JSON.parse(process.argv[2]).map(([ratio, edge]) => C.resolveCanvas(ratio, edge, r)),
}));
""", layout.js("canvas.js"), [[RULES.aspects[label], edge] for label, edge in SIZES])
check("the mirror's 5 s", mirror["five"], 123)
check("the mirror's counts", mirror["counts"], counts)
check("the mirror's seams", mirror["grid"], [1])
check("the mirror's canvases", mirror["sizes"], [list(size) for size in SIZES.values()])

passed("MAGI-2 renders 4n+3 frames on the canvases it is made for")
