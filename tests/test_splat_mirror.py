"""`splat.js` refuses the same builds and names the same models as `splat.py`.

    python3 tests/test_splat_mirror.py

The room greys Build out with its own `blocker`, and lists missing downloads
from its own `needs`; the route refuses on `spec` and `missing`. A room that
lets Build be pressed on a request the route then refuses, or asks for a
download the build never reads, is the drift this catches. The Python is
authoritative; the gsplat and model checks are left out of the comparison
(they are the status's, not the request's).

Skips itself if node is not installed.
"""

import itertools

import layout

layout.skip_without_node()

splat = layout.load("outputs", "splat").splat

from harness import check, passed

SOURCES = {
    "none": [],
    "one picture": [("a.png", "image")],
    "one clip": [("walk.mp4", "video")],
    "three pictures": [(f"p{i}.png", "image") for i in range(3)],
    "four pictures": [(f"p{i}.png", "image") for i in range(4)],
    "too many pictures": [(f"p{i}.png", "image") for i in range(splat.MAX_PHOTOS + 1)],
    "a render": [("shelf/take.mp4 [output]", "video")],
    "clip and picture": [("walk.mp4", "video"), ("a.png", "image")],
    "two clips": [("a.mp4", "video"), ("b.mp4", "video")],
}

CASES = []
for mode, model, background, quality, cameras, sources in itertools.product(
        splat.CHOICES["mode"], splat.CHOICES["model"], splat.CHOICES["background"],
        splat.CHOICES["quality"], splat.CHOICES["cameras"], SOURCES):
    CASES.append({"mode": mode, "model": model, "background": background, "quality": quality,
                  "cameras": cameras,
                  "gaussians": splat.DEFAULTS["gaussians"], "seed": splat.DEFAULTS["seed"],
                  "sources": [{"path": path, "kind": kind} for path, kind in SOURCES[sources]],
                  "label": sources})

# In the packed tree, because `splat.js` reaches ComfyUI's `scripts/api.js`
# through its imports and a bare checkout has no such file two directories up.
SCRIPT = """
const m = await import("./web/creator/splat.js");
const { table, rows } = JSON.parse(process.argv[1]);
const cases = rows.map(([label, settings]) => ({ ...settings, sources: table[label] }));
console.log(JSON.stringify(cases.map((c) => ({
  needs: m.needs(c),
  blocked: m.blocker(c, c.sources, null) !== null,
  poser: [true, false].map((installed) => m.posesWith(c, c.sources, installed)),
  request: m.requestOf(c, c.sources, "tok_1"),
}))));
"""

# The sources once and the cases by name: they travel on a command line, and
# five hundred pictures in every case is longer than one may be.
sent = {"table": {case["label"]: case["sources"] for case in CASES},
        "rows": [[case["label"], {k: v for k, v in case.items() if k not in ("label", "sources")}] for case in CASES]}
with layout.pack() as tree:
    # A slice at a time, for the same reason.
    reflected = [row for at in range(0, len(CASES), 300)
                 for row in layout.in_pack(SCRIPT, tree, dict(sent, rows=sent["rows"][at:at + 300]))]

for case, js in zip(CASES, reflected):
    what = f"{case['mode']}/{case['model']}/{case['background']} with {case['label']}"
    try:
        settings = splat.spec(js["request"])
    except splat.SplatError:
        settings = None
    check(f"room and route agree whether to build {what}", js["blocked"], settings is None)
    if settings is not None:
        check(f"needs {what}", js["needs"], splat.needs(settings))
        check(f"the request keeps its settings {what}",
              {key: settings[key] for key in ("mode", "model", "background", "quality", "cameras", "gaussians", "seed")},
              {key: case[key] for key in ("mode", "model", "background", "quality", "cameras", "gaussians", "seed")})
        check(f"who poses {what}", js["poser"], [splat.poser(settings, True), splat.poser(settings, False)])
        check(f"the token survives {what}", settings["token"], "tok_1")

passed(f"splat.js agrees with splat.py in all {len(CASES)} cases")
