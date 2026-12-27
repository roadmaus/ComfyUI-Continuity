"""One file of a training set, as a model is shown it.

Spec: `specs/dataset-bench-spec.md`, §6. Every caption is written with the file
in front of the model (`dataset_write`), and this makes what goes out: the
picture, a clip, or the one still that stands for it.

**A model that can watch is given the clip itself**, as it would be exported
(`dataset_export.watched`): the same frames at the same rate, in the same crop.
One that cannot is given eight frames of that stretch. The route knows which.

**A clip is measured once** (`measure`), by code: its length and rate, the cuts in
it, and six sharp frames spread over it. The sharpest is the still a picture
model trains on until the person picks another. Nothing is asked of a model.

**What is shown is what is trained on.** H3 uses at most the first 124 frames of
a trim, so a clip is shown up to there and no further. A caption about a tenth
second that never reaches the training would teach a lie.

**Captions can be compared with their file** (`compare`), by the same model with
nothing else in front of it, where the person or Stagehand asks for it. It is
asked for a verdict on each part: asked what is wrong, a small model always finds
something. What it doubts is marked on the caption.

**A face is a head and nothing around it** (`head`). Shown the whole picture a
face comes from, a small model described that picture instead of the file.

The request goes out through `ask(system, content, schema, tokens)`, bound by
the route: `content` is a chat completion's list of parts, and the model in
ComfyUI is given the same as numbered pictures (`as_turn`).
"""

import os
import re

from . import crop as framing, dataset, dataset_shots
from .families import refine

VERSION = 2
# 124 frames at 24 fps: the longest clip H3 trains on.
LONGEST = 124 / 24
PICTURE_EDGE, FACE_EDGE = 1536, 512
# What H3 takes of a clip: 17n+5 frames at 24 a second, 124 at the most.
RATE, STEP, LEAST, MOST = 24, 17, 5, 124
# What a caption is written from, as Fizgig has it: a picture at a megapixel, the
# frames of a clip sharing it, each with a quarter of one at least.
FRAMES, PIXELS, FRAME_PIXELS = 8, 1024 * 1024, 256 * 1024
# A comparison looks for what anybody would see at once.
CHECK_EDGE = 1024
STILLS, SAMPLE_RATE, SHARP_EDGE = 6, 4, 320
MOST_FACES = 4
MOST_AREAS = 6
CHECK_TOKENS, HEAD_TOKENS = 2000, 200
# How much is kept around a head, as a share of its size.
AROUND = 0.25
TEXT_MAX, LIST_MAX = 1200, 24

_PROMPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "dataset")
_S = {"type": "string"}
_N = {"type": "number"}


def _clips():
    # Not at the top: it needs Pillow, and the checks read this module without.
    from . import stagehand_clip

    return stagehand_clip


def prompt(name):
    with open(os.path.join(_PROMPTS, *name.split("/")), encoding="utf-8") as handle:
        return handle.read().strip()


def _object(**fields):
    return {"type": "object", "properties": fields, "required": list(fields)}


def _array(items, most=LIST_MAX):
    return {"type": "array", "maxItems": most, "items": items}


# ---- what is shown -----------------------------------------------------------


def window(file, seconds=None):
    """The stretch of a clip that is trained on, in the source's seconds."""
    trim = file.get("trim") or {}
    start = float(trim.get("start") or 0.0)
    ends = [end for end in (trim.get("end"), seconds) if end]
    return start, min([start + LONGEST, *ends])


def legal(count):
    """The most frames of `count` a clip may keep, or 0."""
    count = min(int(count), MOST)
    return (count - LEAST) // STEP * STEP + LEAST if count >= LEAST else 0


def exported(file, seconds):
    """`window`, ended where the export ends it. One too short to be exported
    is left as it is trimmed."""
    start, end = window(file, seconds)
    # A hair over, so that a trim of exactly 107 frames is not 106.
    count = legal((end - start) * RATE + 0.01) if end > start else 0
    return start, start + count / RATE if count else end


def sharpness(picture):
    """How sharp a picture is: the variance of its Laplacian, at a small size."""
    import numpy as np

    small = picture.convert("L")
    small.thumbnail((SHARP_EDGE, SHARP_EDGE))
    a = np.asarray(small, dtype=np.float32)
    if min(a.shape) < 3:
        return 0.0
    return float((a[1:-1, :-2] + a[1:-1, 2:] + a[:-2, 1:-1] + a[2:, 1:-1] - 4 * a[1:-1, 1:-1]).var())


def candidates(path, start, end, crop=None):
    """The sharpest frame of each sixth of a clip -> `[(seconds in the source,
    sharpness, picture)]`, in the clip's order."""
    best = {}
    for at, length, picture in _clips().pictures(path, start, end, SAMPLE_RATE, crop):
        part = min(STILLS - 1, int(at / length * STILLS))
        score = sharpness(picture)
        if part not in best or score > best[part][1]:
            small = picture.copy()
            small.thumbnail((PICTURE_EDGE, PICTURE_EDGE))
            best[part] = (round(start + at, 3), score, small)
    return [best[part] for part in sorted(best)]


def frame_at(path, seconds, crop=None):
    """The frame of a clip shown at a moment of it."""
    for _, _, picture in _clips().pictures(path, max(0.0, seconds), seconds + 1.0, SAMPLE_RATE, crop):
        return picture
    raise ValueError("the clip has no picture at that moment")


def _open(path, crop):
    from PIL import Image, ImageOps

    with Image.open(path) as picture:
        return framing.pil(ImageOps.exif_transpose(picture), crop).convert("RGB")


def _part(picture, edge):
    from . import refine_remote

    return {"type": "image_url", "image_url": {"url": refine_remote.to_data_url(picture, edge)}}


def _says(text):
    return {"type": "text", "text": text}


def _source(path):
    """A clip's length and rate, off its header."""
    import av

    with av.open(path) as container:
        stream = next(iter(container.streams.video), None)
        if stream is None:
            raise ValueError("the file has no picture in it")
        seconds = float(stream.duration * stream.time_base) if stream.duration else (container.duration or 0) / av.time_base
        return round(seconds, 3), round(float(stream.average_rate or 0), 3)


def as_turn(content):
    """Content parts as the model in ComfyUI takes them -> `(text, images,
    videos)`. Its pictures stand ahead of the words and a video behind them, so
    every label says what it is of."""
    lines, images, videos, waiting = [], [], [], []
    for part in content:
        if part["type"] == "image_url":
            images.append(part["image_url"]["url"])
            lines.append(f"Picture {len(images)}: " + " ".join(waiting) if waiting else f"Picture {len(images)}.")
            waiting = []
        elif part["type"] == "video_url":
            videos.append(part["video_url"]["url"])
            lines += ["The video: " + " ".join(waiting)] if waiting else []
            waiting = []
        else:
            waiting.append(part["text"])
    if len(images) == 1 and lines == ["Picture 1."]:
        lines = []
    return "\n".join([*lines, *waiting]), images, videos


# ---- asking ------------------------------------------------------------------


def _faces(subjects, faces):
    """A face for each of several people that has one, to tell them apart by."""
    out = []
    for one in subjects[:MOST_FACES]:
        if one["id"] in faces:
            out += [_says(f"This is {one['name'] or 'Person ' + one['id'][1:]}, from another file, only so that you know the face:"), _part(faces[one["id"]], FACE_EDGE)]
    return out


def noted(note):
    """A note in words, with where in the picture it is about."""
    area = (note["on"] or {}).get("area")
    text = " ".join(note["text"].split())
    if not area:
        return text
    x, y, w, h = area
    across, down = x + w / 2, y + h / 2
    side = "left" if across < 0.38 else "right" if across > 0.62 else ""
    level = "upper" if down < 0.38 else "lower" if down > 0.62 else ""
    return f"About the {' '.join(filter(None, [level, side])) or 'middle'} part of the picture: {text}"


def _marked(notes, picture):
    """The parts of a file the person marked, cut out of it. `picture(at)` is
    what they marked them on, framed. What they say goes with the instruction."""
    out = []
    for note in [one for one in notes if (one["on"] or {}).get("area")][:MOST_AREAS]:
        x, y, w, h = note["on"]["area"]
        whole = picture(note["on"].get("at"))
        left, top = int(x * whole.width), int(y * whole.height)
        cut = whole.crop((left, top, max(left + 8, round((x + w) * whole.width)), max(top + 8, round((y + h) * whole.height))))
        out += [_says(f'This is the part they mean with "{" ".join(note["text"].split())}", cut out of the file:'), _part(cut, FACE_EDGE)]
    return out


def head(picture, subject, ask):
    """Where somebody's head is in the picture that shows who they are ->
    `[left, top, right, bottom]` as shares of it, or None."""
    who = f"the {subject['class']}" if subject.get("class") else "the person"
    side = _array(_N, 4)
    reply = ask(prompt("head.txt"), [_part(picture, PICTURE_EDGE), _says(f"The head of {who} the picture is mostly about.")],
                _object(box=side), HEAD_TOKENS)
    try:
        box = refine.json_object(reply).get("box")
    except refine.RefineError:
        return None
    if not isinstance(box, list) or len(box) != 4 or not all(isinstance(at, (int, float)) and 0 <= at <= 1000 for at in box):
        return None
    left, top, right, bottom = (at / 1000 for at in box)
    # A sliver, or all of the picture, is not a head that was found.
    if right - left < 0.02 or bottom - top < 0.02 or (right - left) * (bottom - top) > 0.8:
        return None
    return [left, top, right, bottom]


def headshot(picture, box):
    """The head cut out of its picture, with a little around it."""
    left, top, right, bottom = box
    across, down = (right - left) * AROUND, (bottom - top) * AROUND
    return picture.crop((round(max(0, left - across) * picture.width), round(max(0, top - down) * picture.height),
                         round(min(1, right + across) * picture.width), round(min(1, bottom + down) * picture.height)))


def _watch(url):
    return {"type": "video_url", "video_url": {"url": url}}


def _clip(file, path, crop, video):
    if video:
        return [_says("The clip, as video without sound:"), _watch(video)]
    url, length = _clips().encoded(file["file"], *exported(file, _source(path)[0]), crop)
    return [_says(f"The clip, {length:g} s, as frames in order:"), *_clips().parts(url, False)]


def _held(picture, pixels):
    """A picture at no more than so many pixels, never larger than it is."""
    from PIL import Image

    wide, high = picture.size
    if wide * high <= pixels:
        return picture
    scale = (pixels / (wide * high)) ** 0.5
    return picture.resize((max(1, round(wide * scale)), max(1, round(high * scale))), Image.LANCZOS)


def frames(path, start, end, crop=None, count=FRAMES):
    """`count` frames spread evenly through a stretch, the middle of each part of
    it, or as many as it has."""
    due, out = [(at + 0.5) / count for at in range(count)], []
    for at, length, picture in _clips().pictures(path, start, end, 24, crop):
        if len(out) < count and at / length >= due[len(out)] - 1e-6:
            out.append(_held(picture, max(FRAME_PIXELS, PIXELS // count)))
    return out or [frame_at(path, start, crop)]


def shown(file, path, still=None, subjects=(), faces=None, notes=(), video=None):
    """A file as a request's content parts -> `(parts, how many frames)`. `still` is
    the moment that stands for a clip where the model trains on pictures; without
    it a clip is shown as `video`, a `data:` URL of it, or as frames. `frames`
    is `"video"` for the first of these."""
    crop = framing.parse(file.get("crop"), "the file")
    clip, start = file["kind"] == "video", 0.0
    if clip and still is None:
        start, end = exported(file, _source(path)[0])
        if end <= start:
            raise ValueError("the trim starts after the clip has ended")
        pictures = [] if video else frames(path, start, end, crop)
    else:
        pictures = [_held(frame_at(path, still, crop) if clip else _open(path, crop), PIXELS)]
    beside = [*_faces(subjects, faces or {}),
              *_marked(notes, lambda at: frame_at(path, at if at is not None else still if still is not None else start, crop) if clip else _open(path, crop))]
    sent = [_part(picture, max(picture.size)) for picture in pictures] or [_watch(video)]
    if beside:
        sent.insert(0, _says("The file to caption:" if len(sent) == 1 else "The clip to caption, as frames in order:"))
    return [*beside, *sent], 0 if not clip or still is not None else len(pictures) or "video"


def measure(file, path, stamp):
    """A picture or a clip as it is known before anything is written -> its
    facts, as they are stored. Raises `ValueError` for a clip that has no
    picture where it is trimmed."""
    of = {"stamp": list(stamp), "trim": file.get("trim"), "crop": file.get("crop")}
    if file["kind"] != "video":
        return {"v": VERSION, "of": of}
    seconds, rate = _source(path)
    start, end = window(file, seconds)
    if end <= start:
        raise ValueError("the trim starts after the clip has ended")
    choices = [(at, score) for at, score, _ in candidates(path, start, end, framing.parse(file.get("crop"), "the file"))]
    if not choices:
        raise ValueError("the clip has no picture in this stretch")
    return {"v": VERSION, "of": {**of, "seconds": seconds, "rate": rate}, "cuts": dataset_shots.cuts(path, start, end)["cuts"],
            "still": {"at": max(choices, key=lambda one: one[1])[0], "choices": [at for at, _ in choices]}}


# ---- comparing ---------------------------------------------------------------


# The model that compares is given no sound.
_UNSEEN = ("sound", "words")


def claims(parts, subjects=()):
    """What a caption says, by part, with people by name."""
    names = {one["id"]: one["name"] or "somebody" for one in subjects}
    out = {}
    for part, text in parts:
        if part in _UNSEEN:
            continue
        said = re.sub(r"\{(s[0-9a-z]+)\}", lambda met: names.get(met.group(1), "somebody"), text).strip(" ,.;:")
        if said:
            out[part] = f"{out[part]}; {said}" if part in out else said
    return out


def compare(file, path, captions, ask, subjects=(), video=None, still=None):
    """Captions held against their file. `captions` is `{model: parts}`, `video`
    the clip as a `data:` URL for a model that can watch it, `still` the moment that stands for a clip where a model trains on pictures ->
    `{model: {"wrong": {part: what is shown instead}}}`."""
    crop = framing.parse(file.get("crop"), "the file")
    said = {model: claims(parts, subjects) for model, parts in captions.items()}
    said = {model: parts for model, parts in said.items() if parts}
    if not said:
        raise ValueError("there is no caption to compare with the file")
    if file["kind"] == "video":
        # A picture model's caption is about one still, and is not wrong for
        # leaving out the rest of the clip.
        stills = [model for model in said if still is not None and "audio" not in dataset.MODEL_TABLE[model]["takes"]]
        moving = [model for model in said if model not in stills]
        content = []
        if moving:
            content += _clip(file, path, crop, video)
            content.append(_says(f"The clip is what {' and '.join(moving)} is about."))
        if stills:
            content += [_says(f"One still of the clip, which is all that {' and '.join(stills)} is about:"),
                        _part(frame_at(path, still, crop), CHECK_EDGE)]
    else:
        content = [_says("The picture:"), _part(_open(path, crop), CHECK_EDGE)]
    # The shape in words too: the model in ComfyUI is held to no schema.
    shape = "{" + ", ".join(f'"{model}": {{' + ", ".join(f'"{part}": {{"verdict": "", "now": ""}}' for part in parts) + "}"
                            for model, parts in said.items()) + "}"
    content.append(_says("\n\n".join(f"Caption {model}:\n" + "\n".join(f"{part}: {text}" for part, text in parts.items())
                                     for model, parts in said.items())
                         + f"\n\nAnswer in this shape, with every verdict filled in:\n{shape}"))
    verdict = _object(verdict={"type": "string", "enum": ["fits", "wrong"]}, now=_S)
    data = refine.json_object(ask(prompt("check.txt"), content,
                                  _object(**{model: _object(**{part: verdict for part in parts}) for model, parts in said.items()}), CHECK_TOKENS))
    out = {}
    for model, parts in said.items():
        given = data.get(model) if isinstance(data.get(model), dict) else {}
        rows = {part: given[part] for part in parts if isinstance(given.get(part), dict) and given[part].get("verdict") in ("fits", "wrong")}
        if rows:
            out[model] = {"wrong": {part: _text(row.get("now")) for part, row in rows.items() if row["verdict"] == "wrong"}}
    if not out:
        raise refine.RefineError("the model gave no verdict on the captions")
    return out


# ---- the reply ---------------------------------------------------------------


# What a small model writes where it was asked to leave a field empty.
_NOTHING = re.compile(r"(?:none|nothing|n/?a|null|unknown|not (?:visible|specified|applicable)|none (?:visible|specified))\.?", re.I)


def _text(value):
    text = " ".join(value.split())[:TEXT_MAX] if isinstance(value, str) else ""
    return "" if _NOTHING.fullmatch(text) else text


def fresh(facts, file, stamp=None):
    """Whether facts are still about this file: the same source, trim and crop."""
    of = (facts or {}).get("of") or {}
    return (bool(of.get("stamp")) and of.get("trim") == file.get("trim") and of.get("crop") == file.get("crop")
            and (stamp is None or of.get("stamp") == list(stamp)))


def heard(file, facts, stamp=None):
    """What is heard in a file: what the person says, else what the listener
    wrote down where that is still about this stretch. None where nothing is."""
    found = file.get("heard")
    if not found:
        of = (facts or {}).get("listened") or {}
        if of.get("trim") == file.get("trim") and (stamp is None or of.get("stamp") == list(stamp)):
            found = (facts or {}).get("heard")
    return found if found and any(found.get(key) for key in ("words", "voices", "sounds", "music")) else None
