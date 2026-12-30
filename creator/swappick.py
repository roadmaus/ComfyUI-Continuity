"""Choosing somebody in a clip by clicking on them.

SAM3 on the one frame that was clicked, and nothing else: the mask draws an
outline on the bench and shows a vision model who was meant. It never reaches
the render, which is told in words (`families/h3/swap.compose`).

The last few picks are held so that asking for the words does not run SAM3 a
second time. That matters beyond the seconds: with a remote refiner the words
are asked for off the queue, where nothing here may touch the GPU.
"""

import base64
import io

from . import cutout, media, plate

NOTHING = "Nothing there to pick. Click on the person."
AGAIN = "Click on the person again."
# The frame is judged and drawn at this size at most. A click is a fraction of
# the picture, so it lands in the same place at any size.
EDGE = 1280
# How much of the frame has to be in the mask for it to be somebody.
LEAST = 0.0004
AMBER = (255, 150, 30)
_HELD = {}
_KEEP = 12


def points_of(raw):
    """The clicks out of a request -> `[{x, y, include}]`, at least one of them
    on the person."""
    out = []
    for point in raw if isinstance(raw, list) else []:
        try:
            x, y = float(point["x"]), float(point["y"])
        except (KeyError, TypeError, ValueError):
            continue
        if 0 <= x <= 1 and 0 <= y <= 1:
            out.append({"x": x, "y": y, "include": point.get("include") is not False})
    if not any(point["include"] for point in out):
        raise ValueError("click on the person first")
    return out


def key(filename, at, points, model=""):
    return (media.stamp(filename), round(float(at), 3), str(model),
            tuple((round(p["x"], 4), round(p["y"], 4), p["include"]) for p in points))


def frame(filename, at):
    """The frame a player shows at `at` seconds, upright, `EDGE` at most -> PIL.

    The last one that has started by then, not the next one to start: it is the
    one on the bench under the click.
    """
    import av
    from PIL import Image

    shown = None
    with av.open(media.resolve(filename)) as container:
        stream = container.streams.video[0]
        rotation = media.stream_rotation(container, stream)
        origin = float((stream.start_time or 0) * stream.time_base)
        if at > 0:
            container.seek(int((at + origin) / stream.time_base), stream=stream)
        for decoded in container.decode(stream):
            if shown is not None and float(decoded.pts * stream.time_base) - origin > at + 1e-3:
                break
            shown = decoded
        if shown is None:
            raise ValueError("the clip has no picture at that moment")
        picture = Image.fromarray(media.turned(shown.to_ndarray(format="rgb24"), rotation))
    picture.thumbnail((EDGE, EDGE))
    return picture


def edge(mask, width=None):
    """The line around a mask -> PIL "L". Outside it, so the line does not
    cover what it is around."""
    from PIL import ImageChops, ImageFilter

    width = width or max(3, round(min(mask.size) / 150) | 1)
    # Dilated from a mask with room around it, or a person cut by the frame
    # would have no line where they leave it.
    return ImageChops.subtract(mask.filter(ImageFilter.MaxFilter(width * 2 + 1)), mask)


def _held(name, at, points, model):
    return _HELD.get(key(name, at, points, model))


def pick(filename, at, points, model=""):
    """Who is under the clicks -> `(frame, mask)`, PIL. Raises on nobody."""
    import numpy as np
    import torch
    from PIL import Image

    held = _held(filename, at, points, model)
    if held:
        return held
    picture = frame(filename, at)
    image = torch.from_numpy(np.asarray(picture).astype(np.float32) / 255.0)[None]
    alpha = cutout.matte_points(plate._segment_model(model), image, points)
    solid = (alpha[0].to("cpu").numpy() > 0.5)
    if solid.mean() < LEAST:
        raise ValueError(NOTHING)
    mask = Image.fromarray(solid.astype(np.uint8) * 255, "L")
    while len(_HELD) >= _KEEP:
        _HELD.pop(next(iter(_HELD)))
    _HELD[key(filename, at, points, model)] = (picture, mask)
    return picture, mask


def outline(mask):
    """The line as a `data:` PNG whose alpha is the line. The bench colours it."""
    from PIL import Image

    line = edge(mask)
    made = Image.merge("LA", (Image.new("L", mask.size, 255), line))
    out = io.BytesIO()
    made.save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")


def pictures(picture, mask):
    """What the vision model is shown: the frame with the line drawn on it, and
    the person cropped with room around them -> two PIL images."""
    from PIL import Image

    marked = picture.copy()
    marked.paste(Image.new("RGB", picture.size, AMBER), (0, 0), edge(mask))
    left, top, right, bottom = mask.getbbox()
    room = round(max(right - left, bottom - top) * 0.15)
    close = picture.crop((max(0, left - room), max(0, top - room),
                          min(picture.width, right + room), min(picture.height, bottom + room)))
    return marked, close


def recall(filename, at, points, model=""):
    """A pick made a moment ago, without running anything."""
    held = _held(filename, at, points, model)
    if not held:
        raise ValueError(AGAIN)
    return held
