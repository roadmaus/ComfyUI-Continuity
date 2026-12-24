"""A splat while it is being built: what the bench's stage is sent to draw.

The bench used to show one small render every few hundred steps. The trainer
has the whole splat in memory at that moment, so what goes over instead is the
splat itself, thinned to what a browser can take every few seconds, and the
stage draws it, turns it, and moves each gaussian from where it was to where it
is (`web/creator/splatlive.js`).

**The same gaussians every time, in the same order.** Moving a gaussian from
one snapshot to the next needs the n-th of one to be the n-th of the other.
The MCMC strategy makes that possible: it relocates a dead gaussian in place
and adds new ones at the end, and never reorders. So which gaussians are shown
is decided once, by index, before training starts (`Sample`), and a snapshot is
however many of those exist yet: each is the last one, moved, with more on the
end. Written in that order too, never the viewer file's largest-first.

**One build's worth, in memory, the newest only.** The websocket line says a
snapshot is there and `/continuity/splat/live` hands it over. A browser that is
still loading the last one skips to the newest rather than queueing them up,
which is what lets a slow connection watch a fast trainer. The queue runs one
build at a time, so there is one build's to keep.

Pure numpy and PIL, like the rest of what the suite reads without ComfyUI.
"""

import io
import math

import numpy as np

# How many gaussians a snapshot holds. At 32 bytes each this is 4 MB, every few
# seconds: nothing on one machine, and still fine over a home network.
SHOWN = 131072

# What stands for many is drawn wider, or a tenth of a scene reads as a tenth
# of one: dust. Past this the picture is only blur.
WIDEST = 2.5

# The contact sheet's cells. Five hundred photographs at the larger size would
# be a picture bigger than the photographs' own thumbnails are worth.
CELL, CELL_SMALL, MANY = 144, 72, 100

_held = {"token": None, "parts": {}}


def put(token, name, data, mime="application/octet-stream"):
    """Keep `data` as this build's newest `name`. Another build's is dropped."""
    global _held
    if _held["token"] != token:
        _held = {"token": token, "parts": {}}
    _held["parts"][name] = (data, mime)


def get(token, name):
    """-> `(bytes, mime)`, or None when that build has none, or is over."""
    held = _held
    return held["parts"].get(name) if token and held["token"] == token else None


def drop(token):
    """The build is over: its snapshots are memory nobody will ask for again."""
    global _held
    if _held["token"] == token:
        _held = {"token": None, "parts": {}}


class Sample:
    """Which of a scene's gaussians are shown while it trains.

    Half the room is for the ones it starts from, or COLMAP's few thousand
    points would be thinned to nothing; the rest is spread evenly over every
    one that may be added up to `cap`.
    """

    def __init__(self, first, cap, seed=0, shown=SHOWN):
        rng = np.random.default_rng(seed)
        cap = max(first, cap)
        added = cap - first
        seeds = min(first, max(shown // 2, shown - added))
        later = min(added, shown - seeds)
        pick = lambda n, k: np.sort(rng.choice(n, k, replace=False)) if k < n else np.arange(n)  # noqa: E731
        self.members = np.concatenate([pick(first, seeds), first + pick(added, later)]).astype(np.int64)
        widen = lambda n, k: min(WIDEST, math.sqrt(n / k)) if k else 1.0  # noqa: E731
        self.widen = np.concatenate([np.full(seeds, widen(first, seeds)),
                                     np.full(later, widen(added, later))]).astype(np.float32)

    def at(self, count):
        """-> (indices, how much wider to draw each), of the `count` there are."""
        there = int(np.searchsorted(self.members, count))
        return self.members[:there], self.widen[:there]


def sheet(pictures, total):
    """Every photograph on one JPEG, in order. `pictures` yields PIL images.
    -> (bytes, `{cell, columns, sizes}`): photograph n is in the n-th cell,
    row by row, from its corner, at `sizes[n]`."""
    from PIL import Image

    cell = CELL if total <= MANY else CELL_SMALL
    columns = max(1, math.ceil(math.sqrt(total)))
    page = Image.new("RGB", (columns * cell, math.ceil(total / columns) * cell))
    sizes = []
    for index, picture in enumerate(pictures):
        small = picture.convert("RGB")
        small.thumbnail((cell, cell))
        page.paste(small, ((index % columns) * cell, (index // columns) * cell))
        sizes.append(list(small.size))
    out = io.BytesIO()
    page.save(out, "JPEG", quality=82)
    return out.getvalue(), {"cell": cell, "columns": columns, "sizes": sizes}


def cameras(w2c, Ks, sizes, photos):
    """Each view as the stage draws it: `[eye, forward, up, half width, half
    height, photograph]` flattened, Y-up like `splat.first_camera`; the halves
    are the picture plane's at a distance of one."""
    flip = np.array([1.0, -1.0, -1.0])
    out = []
    for pose, K, (width, height), photo in zip(w2c, Ks, sizes, photos):
        c2w = np.linalg.inv(np.asarray(pose, dtype=np.float64))
        row = np.concatenate([c2w[:3, 3] * flip, c2w[:3, 2] * flip, -c2w[:3, 1] * flip,
                              [width / 2 / float(K[0, 0]), height / 2 / float(K[1, 1])]])
        out.append([round(float(v), 4) for v in row] + [int(photo)])
    return out
