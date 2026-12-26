"""How good each file of a training set is as a picture, and which are alike.

Spec: `specs/dataset-bench-spec.md`, §4.3. No model: a file is opened once, as
it is framed and trimmed, and what is kept of it is a few numbers and a very
small print. Both are in `measured.json` in the set's folder, which is the
server's own, like the facts. It is not kept with the facts because a look can
take minutes, and would write over what was measured meanwhile.

**Sharpness is asked of the picture itself.** `dataset_look.sharpness` tells the
sharpest frame of one clip, but between two pictures it mostly tells which has
more in it. Here a picture is blurred once more and what that takes away is
measured: much from a sharp one, next to nothing from one that was blurred
already. It is asked at about the size training reads, and of the sharpest
parts, because a face before a soft background is a sharp picture.

**Alike is the same picture**, not the same person: a burst, a smaller copy, one
saved again. Two prints are compared as patterns, so that another exposure does
not hide it, and then by colour. A clip has three prints, and all three have to
agree. Two parts of one file are never alike, because somebody made them.

**Nothing is left out here.** The checks say what was found
(`dataset_checks.py`), and the browser makes the groups, because which are still
in the set, and which one is kept, can change there at any moment.
"""

import base64
import json
import os

from . import crop as framing
from . import dataset, dataset_look

FILE = "measured.json"
# Raised when the numbers would come out otherwise: old ones are measured again.
VERSION = 1

# The long edge a picture is judged at, about what one of a megapixel has.
EDGE = 1024
TILES = 8
# Under this a tile is plain wall or sky, and neither sharp nor blurred.
FLAT = 1.0
# A picture of little but plain tiles has at least one edge this steep, in levels
# from a point to the next, or it was blurred until none was left.
STEEP = 8
PRINT, TINT = 32, 4
# How many of its cells a print may be moved by to fit another.
MOVED = 2
# A clip is judged by so many frames a second of the stretch that trains.
RATE = 2

# Where a number is said to be a fault. Tuned to be silent rather than wrong.
BLURRED = 0.33
DARK = 64
WHITE, PALE = 0.2, 200
BLOCKY, QUALITY = 1.6, 45
# Pictures train at about a megapixel, clips at the set's own size. Under half
# of it more than half of what is learned was made up by the enlarging.
MEGAPIXEL = 1024 * 1024
SMALL = 0.5

# How near two prints are: the pattern (1 is the same), and the colour in levels.
ALIKE, TINTED = 0.92, 10.0
# Pairs further off than this as they lie are not moved about to see.
WORTH = 0.5
# A print is square whatever its picture was, so the shapes are compared too.
SHAPE = 1.25
# A pattern this faint is noise, and any two of them would be compared by it.
FAINT = 3.0
# How many a file can be alike to. The nearest are kept.
MOST = 60


# ---- one picture -------------------------------------------------------------


def _sharp(grey):
    """0 for a picture that was blurred, towards 1 for one that is sharp. None for
    one that is too plain to tell."""
    import numpy as np

    a = grey.astype(np.float32)
    if min(a.shape) < TILES * 4:
        return None
    out = []
    for lines in (a, a.T):
        total = np.cumsum(np.pad(lines, ((0, 0), (5, 4)), mode="edge"), axis=1)
        soft = (total[:, 9:] - np.concatenate([np.zeros((len(lines), 1), np.float32), total[:, :-10]], axis=1)[:, :total.shape[1] - 9]) / 9
        soft = soft[:, :lines.shape[1]]
        out.append((np.abs(np.diff(lines, axis=1)), np.abs(np.diff(soft, axis=1))))
    scores = []
    for edge, left in out:
        # What of each edge the blur took, never less than nothing.
        lost = np.maximum(0, edge - left)
        for down in np.array_split(np.arange(edge.shape[0]), TILES):
            for across in np.array_split(np.arange(edge.shape[1]), TILES):
                part = slice(down[0], down[-1] + 1), slice(across[0], across[-1] + 1)
                there = float(edge[part].mean())
                if there >= FLAT:
                    scores.append(float(lost[part].mean()) / there)
    if len(scores) < 4:
        return None if max(float(np.percentile(edge, 99.9)) for edge, _ in out) >= STEEP else 0.0
    # The sharpest quarter stands for the picture.
    return round(float(np.mean(sorted(scores)[-max(1, len(scores) // 4):])), 3)


def _blocky(grey):
    """How much stronger the steps are on one line of every eight than on the
    others: the grid a JPEG leaves. The grid can begin anywhere, after a crop."""
    import numpy as np

    a = grey.astype(np.float32)
    if min(a.shape) < 64:
        return None
    worst = []
    for lines in (a, a.T):
        step = np.abs(np.diff(lines, axis=1)).mean(axis=0)
        by = np.array([step[at::8].mean() for at in range(8)])
        worst.append(float((by.max() + 0.25) / (np.median(by) + 0.25)))
    # A real grid runs both ways. Blinds, bricks and text run one way.
    return round(min(worst), 2)


def _light(grey):
    """The level nearly all of a picture is under, how much of it is white, and
    the middle level of what is not. A white backdrop is no fault, and what stands
    before it is as dark as ever; in a picture that is burnt out the rest is pale."""
    import numpy as np

    rest = grey[grey < 250]
    return (round(float(np.percentile(grey, 95)), 1), round(1 - rest.size / grey.size, 3),
            round(float(np.median(rest)), 1) if rest.size else 255.0)


# The sum of the table a JPEG of quality 50 has for its brightness.
_TABLE = 3685


def _quality(path):
    """How well a JPEG was saved, 1 to 100, by the table in it. None for others."""
    from PIL import Image

    with Image.open(path) as opened:
        tables = getattr(opened, "quantization", None) if opened.format == "JPEG" else None
    if not tables:
        return None
    scale = 100 * sum(tables[min(tables)]) / _TABLE
    return round(min(100, max(1, 5000 / scale if scale > 100 else (200 - scale) / 2)))


def _print(picture):
    from PIL import Image

    small = picture.resize((PRINT * 2, PRINT * 2), Image.Resampling.BOX).convert("YCbCr")
    light, *colour = small.split()
    return b"".join([light.resize((PRINT, PRINT), Image.Resampling.BOX).tobytes(),
                     *(one.resize((TINT, TINT), Image.Resampling.BOX).tobytes() for one in colour)])


def judge(picture, whole=True):
    """One picture -> its numbers. `whole` is off for a frame of a clip, whose
    codec leaves no such grid."""
    import numpy as np

    small = picture
    if max(picture.size) > EDGE:
        small = picture.copy()
        small.thumbnail((EDGE, EDGE))
    grey = np.asarray(small.convert("L"))
    most, white, rest = _light(grey)
    out = {"sharp": _sharp(grey), "light": most, "white": white, "rest": rest}
    if whole:
        # At its own size, where the grid still is. A part of it is enough.
        w, h = picture.size
        left, top = max(0, w // 2 - 768), max(0, h // 2 - 768)
        out["blocky"] = _blocky(np.asarray(picture.crop((left, top, min(w, left + 1536), min(h, top + 1536))).convert("L")))
    return out


# ---- one file ----------------------------------------------------------------


def measure(file, path, stamp):
    """One picture or clip of a set -> its record. Raises `ValueError` or
    `OSError` for a source that cannot be read."""
    import numpy as np

    crop = framing.parse(file["crop"], "the file")
    of = {"v": VERSION, "stamp": list(stamp), "trim": file["trim"], "crop": file["crop"]}
    if file["kind"] == "image":
        picture = dataset_look._open(path, crop)
        judged, prints = {**judge(picture), "quality": _quality(path)}, [picture]
    else:
        start, end = dataset_look.window(file, dataset_look._source(path)[0])
        shown = [one for _, _, one in dataset_look._clips().pictures(path, start, end, RATE, crop)]
        if not shown:
            raise ValueError("the clip has no picture in its trim")
        picture = shown[0]
        every = [judge(one, whole=False) for one in shown]
        # The middle one: a cut to black or a fast turn is not the clip.
        judged = {key: float(np.median(held)) if (held := [one[key] for one in every if one[key] is not None]) else None
                  for key in ("sharp", "light", "white", "rest")}
        prints = [shown[min(len(shown) - 1, int(len(shown) * at / 6))] for at in (1, 3, 5)]
    return {"of": of, "width": picture.width, "height": picture.height, **judged,
            "print": base64.b64encode(b"".join(map(_print, prints))).decode()}


def fresh(record, file, stamp):
    return (record or {}).get("of") == {"v": VERSION, "stamp": list(stamp), "trim": file["trim"], "crop": file["crop"]}


# ---- what is kept ------------------------------------------------------------


def load(root, ident):
    """The records by file id. One that cannot be read is no loss: the files are
    measured again."""
    try:
        with open(os.path.join(dataset._folder(root, ident), FILE), encoding="utf-8") as handle:
            held = json.load(handle)
        return held if isinstance(held, dict) else {}
    except (ValueError, OSError):
        return {}


def keep(root, ident, records):
    """Add records to those there are, and drop those of files that have gone."""
    with dataset._LOCK:
        here = {file["id"] for file in dataset.load(root, ident)["files"]}
        held = {name: record for name, record in {**load(root, ident), **records}.items() if name in here}
        dataset._write(os.path.join(dataset._folder(root, ident), FILE), held)


# ---- what is said of it ------------------------------------------------------


def faults(file, record, size):
    """What is wrong with one file, by the names of the checks. `size` is the
    set's own for clips, as `dataset.SIZES` has it."""
    out = []
    pixels = record["width"] * record["height"]
    if file["kind"] == "video":
        wanted = 0 if size == "full" else float(size) * MEGAPIXEL
    else:
        # A crop of a face is a small one by nature.
        wanted = 0 if file["face"] else MEGAPIXEL
    if pixels < SMALL * wanted:
        out.append("small")
    if record["light"] < DARK:
        out.append("dark")
    elif record["white"] > WHITE and record["rest"] > PALE:
        out.append("burnt")
    # In the dark there is no edge to go by.
    elif record["sharp"] is not None and record["sharp"] < BLURRED:
        out.append("soft")
    # The grid is for what was a bad JPEG once and has been saved as something else.
    if (record.get("blocky") or 0) > BLOCKY or (record.get("quality") or 100) < QUALITY:
        out.append("blocky")
    return out


def _patterns(records):
    """The prints as arrays: `[n, 3, 32, 32]` patterns, and colours. A picture's
    one print stands for all three. A pattern that is too faint is all nothing."""
    import numpy as np

    each = PRINT * PRINT + 2 * TINT * TINT
    raw = []
    for record in records:
        held = np.frombuffer(base64.b64decode(record["print"]), dtype=np.uint8).reshape(-1, each)
        raw.append(held if len(held) == 3 else np.repeat(held[:1], 3, axis=0))
    raw = np.stack(raw).astype(np.float32)
    light, colour = raw[..., :PRINT * PRINT], raw[..., PRINT * PRINT:]
    light = light - light.mean(axis=-1, keepdims=True)
    light[light.std(axis=-1).min(axis=-1) < FAINT] = 0
    return light.reshape(len(raw), 3, PRINT, PRINT), colour


def _near(one, others):
    """How near a pattern is to others, moved by up to a sixteenth of the picture:
    one that is framed a little otherwise is the same one."""
    import numpy as np

    def cut(held, down, across):
        part = held[:, MOVED + down:PRINT - MOVED + down, MOVED + across:PRINT - MOVED + across]
        # Two by two, so that it is not the grain that is compared.
        part = part.reshape(len(held), (PRINT - 2 * MOVED) // 2, 2, (PRINT - 2 * MOVED) // 2, 2).mean(axis=(2, 4)).reshape(len(held), -1)
        part = part - part.mean(axis=1, keepdims=True)
        return part / np.maximum(np.linalg.norm(part, axis=1, keepdims=True), 1e-6)

    mine, steps = cut(one[None], 0, 0)[0], range(-MOVED, MOVED + 1)
    return np.max([cut(others, down, across) @ mine for down in steps for across in steps], axis=0)


def alike(files, records):
    """Which files are nearly the same picture -> `[[id, id]]`, each pair once.
    A picture is held against pictures and a clip against clips."""
    import numpy as np

    out = []
    for kind, moments in (("image", (0,)), ("video", (0, 1, 2))):
        held = [file for file in files if file["kind"] == kind and file["id"] in records]
        if len(held) < 2:
            continue
        shape = np.array([records[file["id"]]["width"] / records[file["id"]]["height"] for file in held])
        light, colour = _patterns([records[file["id"]] for file in held])
        flat = light[:, 1 if kind == "video" else 0].reshape(len(held), -1)
        flat = flat / np.maximum(np.linalg.norm(flat, axis=1, keepdims=True), 1e-6)
        for at, file in enumerate(held[:-1]):
            found = at + 1 + np.flatnonzero(flat[at + 1:] @ flat[at] >= WORTH)
            found = found[np.maximum(shape[found] / shape[at], shape[at] / shape[found]) <= SHAPE]
            found = found[np.abs(colour[found] - colour[at]).mean(axis=-1).max(axis=-1) <= TINTED] if len(found) else found
            if not len(found):
                continue
            near = np.min([_near(light[at, one], light[found, one]) for one in moments], axis=0)
            for nth in [nth for nth in np.argsort(-near) if near[nth] >= ALIKE][:MOST]:
                two = held[int(found[nth])]
                # Two parts of one file are two on purpose; the same part twice is not.
                if two["file"] != file["file"] or (two["crop"], two["trim"]) == (file["crop"], file["trim"]):
                    out.append([file["id"], two["id"]])
    return out
