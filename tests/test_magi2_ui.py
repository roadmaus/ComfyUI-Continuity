"""The two popovers that read differently on MAGI-2: size and weights.

    python3 tests/test_magi2_ui.py

Skips itself if node is not installed.
"""

import domshim
import layout
from harness import check, passed

layout.skip_without_node()

SCRIPT = domshim.DOM + """
const S = await import("./web/creator/state.js");
const P = await import("./web/creator/pills.js");
const M = await import("./web/creator/models.js");
const all = (cls, node = document.body, out = []) => {
  if (String(node.className || "").split(" ").includes(cls)) out.push(node);
  for (const child of node.children ?? []) all(cls, child, out);
  return out;
};
const piece = (family, more = {}) => S.parseTimeline(JSON.stringify(
  { version: 2, family, segments: [{ prompt: "one" }], ...more }));
const anchor = document.createElement("button");
document.body.appendChild(anchor);
const sizes = (target) => {
  P.openResolutionPopover(anchor, target, () => ({ width: 1280, height: 720, ratio: 16 / 9 }), () => {});
  const pop = all("mmc-slider").at(-1);
  return { choices: all("mmc-opt", pop).length, rows: all("mmc-refine-row", pop).length };
};
const weights = (target) => {
  M.openWeightsPopover(anchor, { piece: target, models: target.models, checkpoints: [], onChange() {} });
  const pop = all("mmc-weights-pop").at(-1);
  const links = [];
  (function walk(node) { if (node.tagName?.toLowerCase() === "a") links.push(node.getAttribute("href"));
    (node.children ?? []).forEach(walk); })(pop);
  return { names: all("mmc-weight-name", pop).map((node) => node.textContent), links };
};
const big = { short_edge: 720 };
console.log(JSON.stringify({
  twoPass: [S.twoPass(piece("magi2", big)), S.twoPass(piece("ltx25", { short_edge: 1088 }))],
  magi: sizes(piece("magi2", big)),
  carried: sizes(piece("magi2", { upscale: "redetail" })),
  ltx: sizes(piece("ltx25", { short_edge: 1088 })),
  weights: weights(piece("magi2")), ltxWeights: weights(piece("ltx25")),
}));
"""

with layout.pack(skip=("atlas",)) as target:
    got = layout.in_pack(SCRIPT, target)

check("MAGI-2 never renders in two passes; LTX 2.5 still does", got["twoPass"], [False, True])
check("its size popover has nothing to choose", got["magi"], {"choices": 0, "rows": 0})
check("...but the way off ReDetail, on a piece that brought it", got["carried"]["choices"], 2)
check("LTX 2.5's is as it was", (got["ltx"]["choices"], got["ltx"]["rows"]), (3, 2))
check("its weights are three files and no precision", got["weights"]["names"],
      ["MAGI-2 model", "Text encoder", "Video VAE"])
check("...with the licence under them",
      [str(link).endswith("/LICENSE") for link in got["weights"]["links"]], [True])
check("LTX 2.5 keeps its precision row and no licence line",
      ("Precision" in got["ltxWeights"]["names"], got["ltxWeights"]["links"]), (True, []))

passed("MAGI-2's popovers offer what it has")
