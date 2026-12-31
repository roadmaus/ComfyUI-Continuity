"""Choosing somebody in a clip by clicking on them.

SAM 3 on the one frame that was clicked: what is under the click becomes an
outline on the bench, and the other people in the frame say where this one
stands (`swapwords.place`). The mask never reaches the render, which is told in
words (`families/h3/swap.compose`).
"""

import base64
import io
import logging

from . import cutout, media, plate, swapwords

log = logging.getLogger(__name__)

NOTHING = "Nothing there to pick. Click on the person."
# The frame is judged and drawn at this size at most. A click is a fraction of
# the picture, so it lands in the same place at any size.
EDGE = 1280
# How much of the frame has to be in the mask for it to be somebody.
LEAST = 0.0004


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


def _people(image, model):
    """The boxes of everybody in the frame -> `[(left, top, right, bottom)]`.

    By name, out of the same checkpoint. A file without its text encoder, or
    anything else that stops it, is no reason to refuse the click: the outline
    is what was asked for, and the words can be typed.
    """
    try:
        found = cutout.boxes_of(*plate._segment_model(model, words=True), image, "person")
    except Exception:  # noqa: BLE001 — see above
        log.warning("[Continuity] could not count the people in the frame", exc_info=True)
        return None
    return [(box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"]) for box in found]


def pick(filename, at, points, model=""):
    """Who is under the clicks -> `{"outline", "who", "alone"}`. Raises on nobody.

    `who` is where they are among the others, and "" where nobody else is in the
    frame (`alone`) or where the others could not be found.
    """
    import numpy as np
    import torch
    from PIL import Image

    picture = frame(filename, at)
    image = torch.from_numpy(np.asarray(picture).astype(np.float32) / 255.0)[None]
    # First, because it loads the checkpoint with its text encoder: the other
    # way round the file would be read twice.
    people = _people(image, model)
    alpha = cutout.matte_points(plate._segment_model(model), image, points)
    solid = (alpha[0].to("cpu").numpy() > 0.5)
    if solid.mean() < LEAST:
        raise ValueError(NOTHING)
    mask = Image.fromarray(solid.astype(np.uint8) * 255, "L")
    who = swapwords.place(mask.getbbox(), people or [], picture.width)
    return {"outline": outline(mask), "who": who, "alone": people is not None and not who}


def outline(mask):
    """The line as a `data:` PNG whose alpha is the line. The bench colours it."""
    from PIL import Image

    line = edge(mask)
    made = Image.merge("LA", (Image.new("L", mask.size, 255), line))
    out = io.BytesIO()
    made.save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")
