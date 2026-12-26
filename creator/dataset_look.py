"""One file of a training set, looked at once.

Spec: `specs/dataset-bench-spec.md`, §6.1 and §6.3. The model sees a file one
time and what it saw is stored as facts; every caption, for every model, is
written from those (`dataset_write`). So the question here is only what is
visible, never how to say it, and a changed rule or trigger word needs no
second look.

**The still.** A picture model trains on one frame of a clip. Code finds six
sharp ones, spread over the clip, and the same request that looks at the clip
picks the one that shows the most and says what is seen in it.

**What is looked at is what is trained on.** H3 uses at most the first 124
frames of a trim, so a clip is shown up to there and no further. A caption
about a tenth second that never reaches the training would teach a lie.

**The captions are compared with the file** (`compare`), once they are written, by
the same model with nothing else in front of it. The captions and not the facts,
because a mistake can also be made in the writing, and one request does for all
the models of a file. It is asked for a verdict on each part: asked what is
wrong, a small model always finds something. What it doubts is marked on the
caption, for the person or Stagehand, and told to the next look.

**A face is a head and nothing around it** (`head`). Shown the whole picture a
face comes from, a small model described that picture instead of the file.

The request goes out through `ask(system, content, schema, tokens)`, bound by
the route: `content` is a chat completion's list of parts, and the model in
ComfyUI is given the same as numbered pictures (`as_turn`).
"""

import os
import re

from . import crop as framing, dataset
from .families import refine

VERSION = 1
# 124 frames at 24 fps: the longest clip H3 trains on.
LONGEST = 124 / 24
# Text and small faces have to be readable; a still candidate only has to be
# told from the five others.
PICTURE_EDGE, STILL_EDGE, FACE_EDGE = 1536, 768, 512
# A comparison looks for what anybody would see at once.
CHECK_EDGE = 1024
STILLS, SAMPLE_RATE, SHARP_EDGE = 6, 4, 320
# A pick below this share of the clip's sharpest frame is said to be blurred.
BLURRED = 0.5
MOST_FACES = 4
MOST_AREAS = 6
TOKENS, STILL_TOKENS, CHECK_TOKENS, HEAD_TOKENS = 3000, 700, 2000, 200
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


FACES = ("full", "profile", "turned", "hidden")


def schema(clip, stills, subjects):
    """The reply's shape. A picture is not asked what only a clip can answer."""
    person = {"subject": {"type": "string", "enum": ["", *[subject["id"] for subject in subjects]]},
              "looks": _S, "hair": _S, "wears": _S, "does": _S, "where": _S,
              "face": {"type": "string", "enum": list(FACES)}}
    if clip:
        person["mouth_moves"] = _array(_array(_N, 2))
    fields = {"people": _array(_object(**person), 12), "things": _array(_S)}
    if clip:
        fields.update(happens=_array(_object(at=_N, what=_S)), cuts=_array(_N))
    fields.update(place=_S, background=_S, text=_array(_object(words=_S, on=_S, lettering=_S)),
                  camera=_object(framing=_S, angle=_S, **({"move": _S} if clip else {})), light=_S, look=_S)
    if stills:
        fields["still"] = _object(pick={"type": "integer", "minimum": 1, "maximum": stills}, shows=_S)
    fields["unsure"] = _array(_S, 8)
    return _object(**fields)


# ---- what is shown -----------------------------------------------------------


def window(file, seconds=None):
    """The stretch of a clip that is trained on, in the source's seconds."""
    trim = file.get("trim") or {}
    start = float(trim.get("start") or 0.0)
    ends = [end for end in (trim.get("end"), seconds) if end]
    return start, min([start + LONGEST, *ends])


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
    """Content parts as the model in ComfyUI takes them -> `(text, images)`. Its
    pictures stand ahead of the words, so every label says which picture it is."""
    lines, images, waiting = [], [], []
    for part in content:
        if part["type"] == "image_url":
            images.append(part["image_url"]["url"])
            lines.append(f"Picture {len(images)}: " + " ".join(waiting) if waiting else f"Picture {len(images)}.")
            waiting = []
        else:
            waiting.append(part["text"])
    return "\n".join([*lines, *waiting]), images


# ---- asking ------------------------------------------------------------------


def _people(subjects, faces):
    """Who to expect, and a face for each that has one."""
    if not subjects:
        return [_says("Nobody in this file has been named. Leave subject empty for everybody.")]
    out = [_says("Who is in this file: "
                 + "; ".join(f"{one['id']} is {one['name']}" + (f", a {one['class']}" if one.get("class") else "")
                             for one in subjects)
                 + ". Anybody else is a stranger: leave subject empty for them.")]
    for one in subjects[:MOST_FACES]:
        if one["id"] in faces:
            out += [_says(f"This is {one['name']} ({one['id']}), from another file, only so that you know the face:"),
                    _part(faces[one["id"]], FACE_EDGE)]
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


def _notes(notes, picture):
    """`picture(at)` is what the person marked an area on, framed."""
    if not notes:
        return []
    out = [_says("The person who made the set says: " + " ".join(f'"{noted(note)}"' for note in notes))]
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


def _clip(file, start, end, crop, video):
    url, length = _clips().encoded(file["file"], start, end, crop)
    return [_says(f"The clip, {length:g} s" + (", as video without sound:" if video else ", as frames in order:")),
            *_clips().parts(url, video)]


def doubted(file):
    """What the comparisons found wrong in a file's captions, by part."""
    out = {}
    for caption in (file.get("captions") or {}).values():
        for part, now in ((caption.get("checked") or {}).get("wrong") or {}).items():
            out[part] = out.get(part) or now
    return out


def _doubts(wrong):
    if not wrong:
        return []
    return [_says("Somebody compared earlier captions of this file with it and doubted these parts. They may be mistaken too, so look for yourself:\n"
                  + "\n".join(f"- {part}: {now or 'not what is shown'}" for part, now in wrong.items()))]


def look(file, path, stamp, ask, subjects=(), faces=None, notes=(), video=False, model="", doubts=None):
    """One file looked at -> its facts, as they are stored.

    `file` is the document's row, `path` its source. `subjects` are the ones it
    is said to show, `faces` their pictures by id, `notes` the document's notes
    on it, `doubts` what `compare` found wrong in its captions. Raises `refine.RefineError`
    for a reply that cannot be used and `ValueError` for a file that cannot.
    """
    crop = framing.parse(file.get("crop"), "the file")
    of = {"stamp": list(stamp), "trim": file.get("trim"), "crop": file.get("crop"),
          "subjects": [one["id"] for one in subjects]}
    clip, stills = file["kind"] == "video", []
    content = _people(subjects, faces or {})
    if clip:
        seconds, rate = _source(path)
        start, end = window(file, seconds)
        if end <= start:
            raise ValueError("the trim starts after the clip has ended")
        of.update(seconds=seconds, rate=rate)
        content += _clip(file, start, end, crop, video)
        stills = candidates(path, start, end, crop)
        for at, (moment, _, picture) in enumerate(stills, 1):
            content += [_says(f"Still {at}, taken from the clip at {moment - start:.1f} s:"), _part(picture, STILL_EDGE)]
    else:
        content += [_says("The picture:"), _part(_open(path, crop), PICTURE_EDGE)]
    content += _notes(notes, lambda at: frame_at(path, at if at is not None else start, crop) if clip else _open(path, crop))
    content += _doubts(doubts)
    content.append(_says(f"Fill in the object for this {'clip' if clip else 'picture'}."))
    seen = read(ask(prompt("look.txt"), content, schema(clip, len(stills), subjects), TOKENS), clip, subjects)
    facts = {"v": VERSION, "of": of, "by": model, "as": ("video" if video else "frames") if clip else "picture"}
    if clip:
        pick = seen.pop("still", None) or {}
        at = min(max(int(pick.get("pick") or 1), 1), len(stills)) - 1
        best = max(score for _, score, _ in stills)
        facts["still"] = {"at": stills[at][0], "shows": pick.get("shows", ""), "best": round(best, 2),
                          "blurred": stills[at][1] < BLURRED * best, "choices": [moment for moment, _, _ in stills]}
        if not facts["still"]["shows"]:
            raise refine.RefineError("the model did not say what is seen in the still")
    return {**facts, "seen": seen}


def look_at_still(file, path, facts, at, ask, subjects=()):
    """Another still chosen: that one picture looked at -> the facts with it."""
    crop = framing.parse(file.get("crop"), "the file")
    picture = frame_at(path, at, crop)
    shape = _object(shows=_S)
    content = [*_people(subjects, {}), _says("One still of a clip:"), _part(picture, PICTURE_EDGE),
               _says('Answer with one JSON object, {"shows": "..."}: what is seen in this one still, in four to six '
                     "plain sentences.")]
    shows = _text(refine.json_object(ask(prompt("look.txt"), content, shape, STILL_TOKENS)).get("shows"))
    if not shows:
        raise refine.RefineError("the model did not say what is seen in the still")
    before = facts.get("still") or {}
    best = before.get("best") or 0.0
    return {**facts, "still": {**before, "at": round(at, 3), "shows": shows, "blurred": sharpness(picture) < BLURRED * best}}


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


def compare(file, path, captions, ask, subjects=(), video=False, still=None):
    """Captions held against their file. `captions` is `{model: parts}`, `still`
    the moment that stands for a clip where a model trains on pictures ->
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
            content += _clip(file, *window(file, _source(path)[0]), crop, video)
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


def _number(value):
    return round(float(value), 2) if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value < 1e6 else None


def _rows(value):
    return [row for row in value if isinstance(row, dict)][:LIST_MAX] if isinstance(value, list) else []


def _texts(value):
    return [text for text in map(_text, value if isinstance(value, list) else []) if text][:LIST_MAX]


def read(reply, clip, subjects=()):
    """The reply's object, cleaned. Raises `refine.RefineError` where there is
    nothing in it to write a caption from."""
    data = refine.json_object(reply)
    known, people, taken = {one["id"] for one in subjects}, [], set()
    for row in _rows(data.get("people")):
        person = {key: _text(row.get(key)) for key in ("looks", "hair", "wears", "does", "where")}
        subject = row.get("subject") if row.get("subject") in known - taken else ""
        if not subject and not any(person.values()):
            continue
        # One person is in a frame once: a second row under the same name is
        # somebody the model could not tell apart.
        taken.add(subject)
        person = {"subject": subject, **person, "face": row.get("face") if row.get("face") in FACES else ""}
        if clip:
            spans = [[_number(side) for side in span] for span in row.get("mouth_moves") or []
                     if isinstance(span, list) and len(span) == 2] if isinstance(row.get("mouth_moves"), list) else []
            person["mouth_moves"] = [span for span in spans if None not in span and span[1] > span[0]]
        people.append(person)
    # Told who is there, and one person seen: that is who it is.
    if len(known) == 1 and len(people) == 1:
        people[0]["subject"] = next(iter(known))
    camera = data.get("camera") if isinstance(data.get("camera"), dict) else {}
    seen = {"people": people, "things": _texts(data.get("things"))}
    if clip:
        seen["happens"] = [{"at": _number(row.get("at")) or 0.0, "what": _text(row.get("what"))}
                           for row in _rows(data.get("happens")) if _text(row.get("what"))]
        seen["cuts"] = [cut for cut in map(_number, data.get("cuts") if isinstance(data.get("cuts"), list) else []) if cut]
        still = data.get("still") if isinstance(data.get("still"), dict) else {}
        seen["still"] = {"pick": _number(still.get("pick")) or 1, "shows": _text(still.get("shows"))}
    seen.update({key: _text(data.get(key)) for key in ("place", "background", "light", "look")},
                text=[{key: _text(row.get(key)) for key in ("words", "on", "lettering")}
                      for row in _rows(data.get("text")) if _text(row.get("words"))],
                camera={key: _text(camera.get(key)) for key in (("framing", "angle", "move") if clip else ("framing", "angle"))},
                unsure=_texts(data.get("unsure")))
    if not (people or seen["things"] or seen["place"] or seen.get("happens")):
        raise refine.RefineError("the model's answer says nothing about what is in the file")
    return seen


def fresh(facts, file, stamp=None):
    """Whether facts are still about this file: the same source, trim and crop."""
    of = (facts or {}).get("of") or {}
    return (bool((facts or {}).get("seen")) and of.get("trim") == file.get("trim") and of.get("crop") == file.get("crop")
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
