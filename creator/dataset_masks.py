"""The masks of a training set: which part of a picture training looks at.

Spec: `specs/dataset-bench-spec.md`, §4.1. A mask is a grey PNG in the set's
`masks/` folder. White counts fully, grey partly, and black as little as the
trainer is told. The document names it (`files[].mask`), and only a picture has
one: neither trainer reads a mask for a clip.

**A mask is of the whole source picture**, upright and before the crop. A crop
that is changed later, or the same picture in the set a second time with another
one, then needs no other mask.

**The name is the content, and a mask is never written over.** Undo puts the
name back that was there before, so what it names has to be there still. What
nothing names any more is swept up when the set is opened, a week later.
"""

import functools
import hashlib
import io
import os
import time

from . import crop as framing
from . import dataset

# Fizgig leaves a mask out that is further from its picture's shape than this,
# or has less white in it than this (its `dataset/masks.py`).
SHAPE_OFF = 0.02
LEAST_WHITE = 0.01
# A trainer reads a mask at an eighth of the picture's size or less.
EDGE = 4096
# How long a mask that nothing names is kept: an undo in another tab may want it.
KEPT = 7 * 24 * 3600
SHADE = 0.74


def path(root, ident, name):
    """Where a mask is. Raises `Missing` for what is not the name of one."""
    if not isinstance(name, str) or not dataset.MASK.fullmatch(name):
        raise dataset.Missing("that is not a mask")
    return os.path.join(dataset._folder(root, ident), dataset.MASKS, f"{name}.png")


def _grey(opened):
    """Any picture as a mask, upright. What is transparent counts as black."""
    import numpy as np
    from PIL import Image, ImageChops, ImageOps

    image = ImageOps.exif_transpose(opened)
    if image.mode.startswith(("I", "F")):
        # 16 bits a pixel, which Pillow would cut off at 255 instead of scaling.
        held = np.asarray(image, dtype=np.float32)
        image = Image.fromarray((held / (257.0 if held.max() > 255 else 1.0)).clip(0, 255).astype(np.uint8))
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        image = image.convert("RGBA")
        return ImageChops.multiply(image.convert("RGB").convert("L"), image.getchannel("A"))
    return image.convert("L")


def _off(size, of):
    """Whether a mask is of another shape than its picture."""
    return abs(size[0] * of[1] / (size[1] * of[0]) - 1) > SHAPE_OFF


def keep(root, ident, data, of=None):
    """Keep a mask -> its name, or None for one that is black all over, which is
    no mask. `of` is the size of the picture it is for."""
    from PIL import Image

    folder = dataset._folder(root, ident)
    if not os.path.isfile(os.path.join(folder, dataset.FILE)):
        raise dataset.Missing("there is no such set any more")
    try:
        with Image.open(io.BytesIO(data)) as opened:
            image = _grey(opened)
    except (OSError, SyntaxError, Image.DecompressionBombError) as problem:
        raise ValueError("the mask could not be read as a picture") from problem
    if of and _off(image.size, of):
        raise ValueError(f"the mask is {image.width} × {image.height} and its picture {of[0]} × {of[1]}, which is another shape")
    if max(image.size) > EDGE:
        image.thumbnail((EDGE, EDGE), Image.Resampling.LANCZOS)
    if not image.getbbox():
        return None
    name = hashlib.sha256(repr(image.size).encode() + image.tobytes()).hexdigest()[:24]
    target = path(root, ident, name)
    if os.path.exists(target):
        os.utime(target)  # the sweep counts from when it was last wanted
    else:
        os.makedirs(os.path.dirname(target), exist_ok=True)
        temporary = f"{target}.{os.getpid()}.{time.monotonic_ns()}.tmp"
        image.save(temporary, "PNG")
        os.replace(temporary, target)
    return name


def framed(source, crop, size=None):
    """A mask as its picture is framed. With `size`, the source picture's, it
    comes out at exactly the size the framed picture does."""
    from PIL import Image

    with Image.open(source) as opened:
        image = opened.convert("L")
    if size and image.size != tuple(size):
        if _off(image.size, size):
            raise ValueError("its mask was made for a picture of another shape. Take the mask off, or make a new one")
        image = image.resize(tuple(size), Image.Resampling.BILINEAR)
    return framing.pil(image, crop)


@functools.lru_cache(maxsize=8192)
def _white(source, crop):
    counted = framed(source, crop).histogram()
    return sum(counted[128:]) / max(1, sum(counted))


def wrong(root, held):
    """What is wrong with the masks of a set, by file: "lost", or "blank" where
    the crop leaves so little white that Fizgig trains the picture whole."""
    out = {}
    for file in held["files"]:
        if not file["mask"]:
            continue
        source = path(root, held["id"], file["mask"])
        try:
            if not os.path.isfile(source):
                raise FileNotFoundError(source)
            if _white(source, framing.parse(file["crop"], "a file")) < LEAST_WHITE:
                out[file["id"]] = "blank"
        except OSError:
            out[file["id"]] = "lost"
    return out


def drawn(source, how, crop=None):
    """A mask as the browser lays it on a picture -> PNG bytes. "paint" is white
    that is as opaque as the mask is white, whole; "shade" is black over what
    counts less, framed and small, for a thumbnail."""
    from PIL import Image

    image = framed(source, crop if how == "shade" else None)
    if how == "shade":
        image.thumbnail((512, 512))
        out = Image.new("RGBA", image.size, (0, 0, 0, 0))
        out.putalpha(image.point(lambda value: round((255 - value) * SHADE)))
    else:
        out = Image.new("RGBA", image.size, (255, 255, 255, 0))
        out.putalpha(image)
    made = io.BytesIO()
    out.save(made, "PNG", compress_level=4)
    return made.getvalue()


def sweep(root, held):
    """Delete the masks nothing in the set names, a week after they were made."""
    folder = os.path.join(dataset._folder(root, held["id"]), dataset.MASKS)
    named = {f"{file['mask']}.png" for file in held["files"] if file["mask"]}
    try:
        names = os.listdir(folder)
    except FileNotFoundError:
        return
    for name in names:
        stem = name.split(".")[0]
        where = os.path.join(folder, name)
        try:
            if name not in named and dataset.MASK.fullmatch(stem) and time.time() - os.path.getmtime(where) > KEPT:
                os.remove(where)
        except OSError:
            continue  # gone already, or held open: the next time
