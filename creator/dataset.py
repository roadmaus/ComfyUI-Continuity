"""A training set: which files are in it, who is in them, and every caption.

Spec: `specs/dataset-bench-spec.md`, §4. A set is a folder under
`user/continuity/datasets/`, and its document is `set.json`. The browser holds
the document while the bench is open and sends the whole of it back
(`routes/dataset.py`); what a model saw in each file is the server's to write,
in `facts/`, so the two never write over each other.

**Two tabs.** A document carries a `rev`, and `save` takes it only when that is
still the one on disk. A tab that is behind is told (`Conflict`) and keeps what
it has on screen; it never replaces what the other one saved.

**What a save does to a document.** It is rebuilt from the fields this module
knows. Names are cut to length, numbers brought into range, and a reference to
something no longer there is dropped. A caption is different: it is somebody's
writing, so one that is too long, or that names a part nobody has heard of, is
refused with a sentence and nothing is saved.

**Where a file sits.** A file's `x` and `y` are measured from the corner of the
frame it is in, so moving a frame moves nothing else. Outside every frame they
are the board's own.

**A caption is a list of `[part, text]`**, and `{s1}` in it stands for a
subject. `caption_text` is what training reads. `web/creator/datasetdoc.js` has
the same function for the screen; `tests/test_dataset_mirror.py` holds the two
together.

Every refusal is a `ValueError` whose text is a sentence for the person. No
ComfyUI here: `tests/test_dataset.py` runs it on a temp folder.
"""

import json
import math
import os
import re
import secrets
import shutil
import threading
import time
import unicodedata

from . import crop as framing
from . import dataset_instruct

FILE = "set.json"
FACTS = "facts"
MASKS = "masks"
REMOVED = ".removed"
VERSION = 1

TEACHES = ("people", "style", "action", "everything")
TRAININGS = ("lora", "full")
TRAINERS = ("fizgig", "ai-toolkit")
LENGTHS = ("one", "two", "three")
# How large clips are exported, in megapixels.
SIZES = ("0.25", "0.5", "full")
KINDS = ("image", "video", "audio")
# The models a set can be captioned for, and which kinds of file each trains on.
# Served to the bench with every answer, which knows none of them by name: a new
# model is a row here.
MODEL_TABLE = {"h3": {"label": "MiniMax H3", "takes": KINDS},
               "krea2": {"label": "Krea 2", "takes": ("image", "video")},
               "moss": {"label": "MOSS-Image", "takes": ("image", "video")}}
MODELS = tuple(MODEL_TABLE)
# `whole` is a caption as a model writes it, in one piece. The others are the parts
# of one that came apart, and of what is heard.
PARTS = ("whole", "look", "who", "does", "wears", "where", "cam", "light", "sound", "words")
WRITERS = ("stagehand", "hand")
# Fizgig's LoRA Isolation: what it can read a subject to be from the captions,
# how many it takes, and how many photos of each it sets beside a stranger.
CLASS_WORDS = ("woman", "man", "girl", "boy", "lady", "guy", "person", "child", "kid", "baby", "teenager", "dog", "cat",
               "puppy", "kitten", "horse")
APART_MOST = 4
APART_PHOTOS = 16
# What a file is called for Fizgig to take it for a face crop.
FACE_CROP = "FaceCrop_"

NAME_MAX = 80
WORD_MAX = 40
RULE_MAX = 600
ASK_MAX = 4000
NOTE_MAX = 2000
CAPTION_MAX = 12000
FILES_MAX = 5000
SUBJECTS_MAX = 50
FRAMES_MAX = 300
NOTES_MAX = 2000
DISTINCT_MAX = 2000
PARTS_MAX = 60
BOARD = 1_000_000.0

_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,60}")
_KEY = re.compile(r"[a-z]{1,3}[0-9a-z]{1,12}")
_TOKEN = re.compile(r"\{(s[0-9a-z]{1,12})\}")
# A mask goes by what is in it (`dataset_masks.py`).
MASK = re.compile(r"[0-9a-f]{24}")
_PLACE = re.compile(r" \[(input|output|temp)\]\Z")
_LOCK = threading.RLock()


class Missing(ValueError):
    """There is no such set."""


class Conflict(ValueError):
    """Somebody else has saved the set since this copy of it was read."""


# ---- names and values --------------------------------------------------------


def _slug(words):
    flat = unicodedata.normalize("NFKD", str(words)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", flat).strip("-")[:48].strip("-")


def _line(value, most):
    return " ".join(str(value if value is not None else "").split())[:most].rstrip()


def _number(value, least, most, otherwise):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return otherwise
    return round(min(most, max(least, number)), 4) if math.isfinite(number) else otherwise


def _one_of(value, options, otherwise):
    return value if isinstance(value, str) and value in options else otherwise


def _rows(value, most, what):
    rows = [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []
    if len(rows) > most:
        raise ValueError(f"a set holds at most {most} {what}; this one has {len(rows)}")
    return rows


def _keyed(rows, what):
    """Rows by their id, each of which has to be there once."""
    out = {}
    for row in rows:
        ident = row.get("id")
        if not isinstance(ident, str) or not _KEY.fullmatch(ident) or ident in out:
            raise ValueError(f"the set has {what} without an id of its own")
        out[ident] = row
    return out


def _filename(value):
    """The picker's name for a file, refused when it points outside the folders
    ComfyUI serves. Whether the file is still there is not asked: a set whose
    source has gone has to stay one that opens and saves."""
    name = value if isinstance(value, str) else ""
    bare = _PLACE.sub("", name).replace("\\", "/")
    if (not bare or len(name) > 1000 or "\0" in name or bare.startswith("/") or ".." in bare.split("/")
            or re.match(r"(?:[a-z]|atlas|refmod):", bare, re.I)):
        raise ValueError(f"{name!r} is not a file in ComfyUI's folders")
    return name


def models():
    """The table as the bench reads it. A picture model takes a clip as well: one
    still stands for it (spec, §2)."""
    return [{"id": ident, "label": row["label"], "takes": list(row["takes"]),
             "usual": {teaches: dataset_instruct.usual(teaches, ident) for teaches in TEACHES}, "tasks": dataset_instruct.TASKS}
            for ident, row in MODEL_TABLE.items()]


# ---- the parts of a document -------------------------------------------------


def _parts(value):
    """A caption's parts, checked. Text nobody could read back is refused."""
    if not isinstance(value, list) or len(value) > PARTS_MAX:
        raise ValueError("a caption has to be a list of parts")
    out = []
    for item in value:
        if not isinstance(item, (list, tuple)) or len(item) != 2 or not isinstance(item[1], str):
            raise ValueError("a caption's part is its name and its text")
        if item[0] not in PARTS:
            raise ValueError(f"a caption has no part called {item[0]!r}: they are {', '.join(PARTS)}")
        if item[1]:
            out.append([item[0], item[1]])
    if sum(len(text) for _, text in out) > CAPTION_MAX:
        raise ValueError(f"a caption is at most {CAPTION_MAX} characters")
    return out


def _by_part(value):
    """Words by the part of a caption they are about."""
    given = value if isinstance(value, dict) else {}
    return {part: given[part][:CAPTION_MAX] for part in PARTS if isinstance(given.get(part), str)}


def _fixed(value):
    """The parts of a caption that were put right after a look at the file, with
    the stretch, the framing and the still they were right about."""
    if not isinstance(value, dict) or not _by_part(value.get("parts")):
        return None
    try:
        window = framing.parse(value.get("crop"), "a corrected caption")
    except framing.CropError as problem:
        raise ValueError(str(problem)) from None
    at = value.get("still")
    return {"parts": _by_part(value["parts"]), "trim": _trim(value.get("trim")), "crop": framing.to_dict(window) if window else None,
            "still": _number(at, 0, BOARD, 0.0) if isinstance(at, (int, float)) else None}


def _caption(value):
    if not isinstance(value, dict):
        return None
    out = {"parts": _parts(value.get("parts") or []), "by": _one_of(value.get("by"), WRITERS, "hand")}
    if isinstance(value.get("shorter"), list) and value["shorter"]:
        out["shorter"] = [_parts(one) for one in value["shorter"][:2]]
    if value.get("was") is not None:
        out["was"] = _parts(value["was"])
    if isinstance(value.get("from"), str):
        out["from"] = value["from"][:64]
    if isinstance(value.get("checked"), dict):
        out["checked"] = {"wrong": _by_part(value["checked"].get("wrong"))}
    fixed = _fixed(value.get("fixed"))
    if fixed:
        out["fixed"] = fixed
    return out if out["parts"] or out.get("shorter") or "was" in out else None


def _trim(value):
    if not isinstance(value, dict):
        return None
    start = _number(value.get("start"), 0, BOARD, 0.0)
    end = _number(value.get("end"), 0, BOARD, 0.0)
    return {"start": start, "end": end} if end > start else None


def _still(value):
    if not isinstance(value, dict):
        return None
    return {"at": _number(value.get("at"), 0, BOARD, 0.0), "by": _one_of(value.get("by"), WRITERS, "hand")}


def _heard(value):
    """The person's correction of what was heard, kept as it was given: phase 6
    owns its shape. Bounded, so a set cannot be made to hold anything."""
    if not isinstance(value, dict):
        return None
    if len(json.dumps(value)) > 100_000:
        raise ValueError("what is heard in one file is too long to keep")
    return value


def _file(ident, row, frames):
    try:
        window = framing.parse(row.get("crop"), "a file")
    except framing.CropError as problem:
        raise ValueError(str(problem)) from None
    kind = row.get("kind")
    if kind not in KINDS:
        raise ValueError(f"a set holds pictures, clips and recordings, not {kind!r}")
    captions = row.get("captions") if isinstance(row.get("captions"), dict) else {}
    kept = {model: _caption(captions.get(model)) for model in MODELS}
    return {"id": ident, "file": _filename(row.get("file")), "kind": kind,
            "trim": _trim(row.get("trim")) if kind != "image" else None,
            "crop": framing.to_dict(window) if window else None,
            "mute": row.get("mute") is True,
            "frame": row.get("frame") if row.get("frame") in frames else None,
            "x": _number(row.get("x"), -BOARD, BOARD, 0.0), "y": _number(row.get("y"), -BOARD, BOARD, 0.0),
            "w": _number(row.get("w"), 40, 4000, 340.0),
            "still": _still(row.get("still")), "heard": _heard(row.get("heard")),
            "approved": row.get("approved") is True,
            # Still in the set, but in no caption run, check or export.
            "out": row.get("out") is True,
            # Cropped to one person's face by the bench, for LoRA Isolation.
            "face": row.get("face") is True,
            # Which part of the picture training looks at, by the mask's name.
            "mask": row["mask"] if kind == "image" and isinstance(row.get("mask"), str) and MASK.fullmatch(row["mask"]) else None,
            "captions": {model: caption for model, caption in kept.items() if caption}}


def _pinned(value, files, frames):
    """What a note is on: a file or an area of one, a frame, or the whole set."""
    if not isinstance(value, dict):
        return None
    if value.get("file") in files:
        area = value.get("area")
        if isinstance(area, list) and len(area) == 4:
            # `at` is the moment of the clip the area was drawn on.
            at = {"at": _number(value["at"], 0, 1e6, 0.0)} if isinstance(value.get("at"), (int, float)) else {}
            return {"file": value["file"], "area": [_number(side, 0, 1, 0.0) for side in area], **at}
        return {"file": value["file"]}
    return {"frame": value["frame"]} if value.get("frame") in frames else None


def _ask(value):
    """How captions for one model are asked for: a task of `dataset_instruct`,
    and the person's own words for it where they changed it."""
    given = value if isinstance(value, dict) else {}
    task, own = _one_of(given.get("task"), tuple(dataset_instruct.TASKS), ""), _line(given.get("text"), ASK_MAX)
    return {**({"task": task} if task else {}), **({"text": own} if own else {})}


def _distinct(value, files):
    """Files that look alike and are all wanted, in the groups somebody said so of."""
    groups = [[ident for ident in files if ident in {one for one in group if isinstance(one, str)}]
              for group in (value if isinstance(value, list) else [])[-DISTINCT_MAX:] if isinstance(group, list)]
    return [group for group in groups if len(group) > 1]


def clean(given):
    """A document as it is kept, out of whatever was sent. Raises `ValueError`."""
    if not isinstance(given, dict):
        raise ValueError("expected a set")
    subjects = {ident: {"id": ident, "name": _line(row.get("name"), NAME_MAX), "word": _line(row.get("word"), WORD_MAX),
                        "class": _line(row.get("class"), WORD_MAX),
                        "face": row.get("face") if isinstance(row.get("face"), str) else None,
                        # What they look like in every caption. None until it has
                        # been settled, and "" where the person wants none.
                        "traits": _line(row["traits"], RULE_MAX) if isinstance(row.get("traits"), str) else None}
                for ident, row in _keyed(_rows(given.get("subjects"), SUBJECTS_MAX, "people"), "a person").items()}
    frames = {}
    for ident, row in _keyed(_rows(given.get("frames"), FRAMES_MAX, "frames"), "a frame").items():
        named = row.get("subjects") if isinstance(row.get("subjects"), list) else []
        frames[ident] = {"id": ident, "name": _line(row.get("name"), NAME_MAX),
                         "subjects": [one for one in subjects if one in named],
                         "x": _number(row.get("x"), -BOARD, BOARD, 0.0), "y": _number(row.get("y"), -BOARD, BOARD, 0.0),
                         "w": _number(row.get("w"), 100, BOARD, 1190.0), "h": _number(row.get("h"), 100, BOARD, 900.0)}
    files = {ident: _file(ident, row, frames)
             for ident, row in _keyed(_rows(given.get("files"), FILES_MAX, "files"), "a file").items()}
    for subject in subjects.values():
        if subject["face"] not in files:
            subject["face"] = None
    notes = [{"id": ident, "x": _number(row.get("x"), -BOARD, BOARD, 0.0), "y": _number(row.get("y"), -BOARD, BOARD, 0.0),
              "text": str(row.get("text") or "")[:NOTE_MAX], "on": _pinned(row.get("on"), files, frames),
              "state": _one_of(row.get("state"), ("waiting", "done"), "waiting"),
              "answer": str(row.get("answer") or "")[:NOTE_MAX]}
             for ident, row in _keyed(_rows(given.get("notes"), NOTES_MAX, "notes"), "a note").items()]
    asked = given.get("models") if isinstance(given.get("models"), list) else []
    models = [model for model in MODELS if model in asked] or list(MODELS)
    isolation = given.get("isolation") if isinstance(given.get("isolation"), dict) else {}
    lengths = given.get("lengths") if isinstance(given.get("lengths"), dict) else {}
    rules = given.get("rules") if isinstance(given.get("rules"), dict) else {}
    asks = given.get("asks") if isinstance(given.get("asks"), dict) else {}
    return {"v": VERSION, "name": _line(given.get("name"), NAME_MAX) or "Untitled set",
            "teaches": _one_of(given.get("teaches"), TEACHES, "people"),
            "training": _one_of(given.get("training"), TRAININGS, "lora"),
            "trainer": _one_of(given.get("trainer"), TRAINERS, "fizgig"),
            "size": _one_of(given.get("size"), SIZES, "0.25"),
            "models": models, "shown": _one_of(given.get("shown"), models, models[0]),
            # On for the picture models and off for H3, where it would leave
            # every clip out of the training (spec, §12.5).
            "isolation": {model: isolation[model] if isinstance(isolation.get(model), bool) else model != "h3"
                          for model in MODELS},
            "lengths": {model: _one_of(lengths.get(model), LENGTHS, "one") for model in ("krea2", "moss")},
            "subjects": list(subjects.values()), "frames": list(frames.values()),
            # How captions are asked for, where it is not the usual way.
            "asks": {model: row for model in MODELS if (row := _ask(asks.get(model)))},
            "rules": {part: _line(rules[part], RULE_MAX) for part in PARTS if part != "whole" and _line(rules.get(part), RULE_MAX)},
            "files": list(files.values()), "notes": notes, "distinct": _distinct(given.get("distinct"), files)}


# ---- who is in a file --------------------------------------------------------


def who_in(doc, file):
    """The subjects of the frame a file is in. A set that teaches everything
    has no trigger words, and so nobody to name."""
    if doc["teaches"] == "everything":
        return []
    return next((frame["subjects"] for frame in doc["frames"] if frame["id"] == file["frame"]), [])


def tokens(text):
    """The subjects a caption names, in order."""
    return _TOKEN.findall(text)


# ---- what training reads -----------------------------------------------------


def _article(noun):
    return "an" if re.match(r"(?!uni|use|eu|one)[aeiou]", noun, re.I) else "a"


def caption_text(parts, subjects):
    """The caption as one line of text. A subject is `word, a class` where it
    is first named and the word alone after that, or where the caption goes on to
    say what they are ("zwxem, a young woman in a coat"). One without a trigger word yet
    goes by name, so that the line can still be read."""
    known = {subject["id"]: subject for subject in subjects}
    met = set()

    def named(match):
        subject = known.get(match.group(1))
        if subject is None:
            return match.group(0)
        word = subject.get("word") or subject.get("name") or ""
        if subject["id"] in met or not subject.get("class"):
            return word
        met.add(subject["id"])
        if re.match(rf",\s+an?\s+(?:[^\s,.;:]+\s+){{0,3}}{re.escape(noun(subject))}(?!\w)", text[match.end():], re.I):
            return word
        return f"{word}, {_article(subject['class'])} {subject['class']}"

    text = "".join(words for _, words in parts)
    return _TOKEN.sub(named, text).strip()


# ---- several people in one LoRA ----------------------------------------------


def training(doc):
    """The set without the files somebody left out."""
    return {**doc, "files": [file for file in doc["files"] if not file["out"]]}


def photos_of(doc, model):
    """The files a trainer has a photo from, by the subject whose folder they go
    in: the first one named. A picture model has a still of every clip; H3 keeps
    clips as clips, and LoRA Isolation leaves those out."""
    kinds = ("image",) if "audio" in MODEL_TABLE[model]["takes"] else ("image", "video")
    out = {subject["id"]: [] for subject in doc["subjects"]}
    for file in training(doc)["files"]:
        who = who_in(doc, file)
        if who and file["kind"] in kinds:
            out[who[0]].append(file["id"])
    return out


def is_face(doc, file):
    """Whether a picture is a crop of one person's face, made here or by Fizgig's
    own Image Prep. Those are what its side-by-side pictures are made of first,
    and as they are; in any other picture it goes for the largest face, which in
    a picture of two can be the wrong one's."""
    made = file["face"] or os.path.basename(_PLACE.sub("", file["file"]).replace("\\", "/")).startswith(FACE_CROP)
    return file["kind"] == "image" and made and len(who_in(doc, file)) == 1


def wants_isolation(doc, model):
    """Whether Fizgig's LoRA Isolation is asked for, and there is more than one
    person to keep apart. Fizgig does not offer it for one."""
    return (doc["trainer"] == "fizgig" and doc["training"] == "lora" and doc["teaches"] == "people"
            and doc["isolation"][model] and len(doc["subjects"]) > 1)


def isolated(doc, model):
    """The subjects LoRA Isolation is given a folder for. None of them where that
    is fewer than two, because then it cannot be turned on."""
    if not wants_isolation(doc, model):
        return []
    photos = photos_of(doc, model)
    held = [subject for subject in doc["subjects"] if photos[subject["id"]]]
    return held if len(held) > 1 else []


def noun(subject):
    """What Fizgig joins to the trigger: the last word of what they are."""
    return (subject["class"].split() or [""])[-1].lower()


def joined(subject):
    """The one word Fizgig trains a subject as under LoRA Isolation."""
    return re.sub(r"\s+", "", subject["word"]) + noun(subject)


def join_others(text, doc, file, model):
    """A caption with everybody but the folder's own person already joined.

    Fizgig joins `zwxem, a woman` into `zwxemwoman` itself, but in each folder
    only for the person that folder is of. Somebody else in the same picture
    would train as the bare trigger beside the plain "man" that every other man
    shares, and the pass that protects the model would not know them. The
    folder's own person stays as they are: that opening is what Fizgig reads the
    trigger and the class from.
    """
    who = who_in(doc, file)
    for subject in isolated(doc, model) if len(who) > 1 else []:
        if subject["id"] in who[1:] and subject["word"] and subject["class"]:
            named = rf"(?<!\w){re.escape(subject['word'])}(?:,?\s+an?\s+{re.escape(noun(subject))})?(?!\w)"
            text = re.sub(named, lambda _, word=joined(subject): word, text, flags=re.I)
    return text


# ---- the folder --------------------------------------------------------------


def _folder(root, ident):
    if not isinstance(ident, str) or not _ID.fullmatch(ident):
        raise Missing("that is not a set")
    return os.path.join(root, ident)


def _write(path, data):
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=1)
    os.replace(temporary, path)


def load(root, ident):
    """A set's document. One that cannot be read is moved to `set.json.bad`,
    never written over, and the refusal says so."""
    folder = _folder(root, ident)
    path = os.path.join(folder, FILE)
    with _LOCK:
        try:
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            if not isinstance(data, dict):
                raise ValueError("not a set")
            if isinstance(data.get("v"), int) and data["v"] > VERSION:
                newer = True
            else:
                newer = False
                held = clean(data)
                rev = max(1, int(data.get("rev") or 1))
        except FileNotFoundError:
            if os.path.exists(f"{path}.bad"):
                raise Missing(f"{ident} could not be read. What it held is kept in {path}.bad") from None
            raise Missing("there is no such set any more: it may have been removed in another tab") from None
        except (ValueError, TypeError):
            aside = f"{path}.bad"
            if os.path.exists(aside):
                aside = f"{path}.{int(time.time())}.bad"
            os.replace(path, aside)
            raise Missing(f"{ident} could not be read. What it held is kept in {aside}") from None
    if newer:
        raise ValueError("this set was made by a newer version of Continuity. Update to open it")
    return {"id": ident, "rev": rev, **held}


def _take_masks(root, ident, source, held):
    """Bring the masks a copied document names along from the set it was."""
    for name in {file["mask"] for file in held["files"] if file["mask"]}:
        here, there = (os.path.join(_folder(root, one), MASKS) for one in (ident, source))
        try:
            os.makedirs(here, exist_ok=True)
            shutil.copyfile(os.path.join(there, f"{name}.png"), os.path.join(here, f"{name}.png"))
        except OSError:
            continue  # the checks say which file has lost its mask


def save(root, given, masks_from=None):
    """Keep a document -> `{id, rev}`. One without an id is a new set, and gets
    one from its name; a copy of another set says which with `masks_from`.
    Raises `Conflict` when the set has moved on."""
    held = clean(given)
    with _LOCK:
        ident = given.get("id")
        if not ident:
            os.makedirs(root, exist_ok=True)
            stem = _slug(held["name"]) or f"set-{secrets.token_hex(3)}"
            ident, n = stem, 2
            while True:
                try:
                    os.mkdir(os.path.join(root, ident))
                    break
                except FileExistsError:
                    ident, n = f"{stem}-{n}", n + 1
            rev = 1
            if masks_from:
                _take_masks(root, ident, masks_from, held)
        else:
            now = load(root, ident)["rev"]
            if given.get("rev") != now:
                raise Conflict("this set was changed in another tab")
            rev = now + 1
        _write(os.path.join(_folder(root, ident), FILE), {"id": ident, "rev": rev, **held})
    return {"id": ident, "rev": rev}


def remove(root, ident):
    """Move a set out of the list, into `.removed/`. Its source files are not
    its own and stay where they are."""
    with _LOCK:
        folder = _folder(root, ident)
        if not os.path.isdir(folder):
            raise Missing("there is no such set any more")
        shelf = os.path.join(root, REMOVED)
        os.makedirs(shelf, exist_ok=True)
        target, n = os.path.join(shelf, ident), 2
        while os.path.exists(target):
            target, n = os.path.join(shelf, f"{ident}-{n}"), n + 1
        os.rename(folder, target)
    return {"id": ident}


def listing(root):
    """Every set, the last changed first: what the page of sets draws. One that
    cannot be read is listed with the reason, not left out."""
    out = []
    try:
        names = os.listdir(root)
    except FileNotFoundError:
        return out
    for ident in names:
        folder = os.path.join(root, ident)
        if not _ID.fullmatch(ident) or not os.path.isdir(folder):
            continue
        try:
            held = load(root, ident)
            cover = next((f for f in held["files"] if f["kind"] != "audio"), None)
            out.append({"id": ident, "name": held["name"], "teaches": held["teaches"], "shown": held["shown"],
                        "files": len(training(held)["files"]),
                        "captioned": sum(1 for f in training(held)["files"] if caption_of(f, held["shown"])),
                        "cover": {key: cover[key] for key in ("file", "kind", "trim", "crop")} if cover else None,
                        "changed": os.path.getmtime(os.path.join(folder, FILE))})
        except (ValueError, OSError) as problem:
            out.append({"id": ident, "name": ident, "problem": str(problem),
                        "changed": os.path.getmtime(folder) if os.path.isdir(folder) else 0})
    return sorted(out, key=lambda row: -row["changed"])


def caption_of(file, model):
    """Whether a file has a caption for a model."""
    caption = file["captions"].get(model)
    return bool(caption and "".join(text for _, text in caption["parts"]).strip())


def facts(root, ident):
    """What was seen and heard, by file id. A record that cannot be read is left
    out: the file is then one that has not been looked at."""
    folder = os.path.join(_folder(root, ident), FACTS)
    out = {}
    try:
        names = os.listdir(folder)
    except FileNotFoundError:
        return out
    for name in names:
        stem, dot = os.path.splitext(name)
        if dot != ".json" or not _KEY.fullmatch(stem):
            continue
        try:
            with open(os.path.join(folder, name), encoding="utf-8") as handle:
                out[stem] = json.load(handle)
        except (ValueError, OSError):
            continue
    return out


def keep_facts(root, ident, file_id, record):
    """Write what was seen in one file. The set has to be there still: a look
    that ends after its set was removed must not make the folder again."""
    if not isinstance(file_id, str) or not _KEY.fullmatch(file_id):
        raise ValueError("that is not a file of a set")
    with _LOCK:
        folder = _folder(root, ident)
        if not os.path.isfile(os.path.join(folder, FILE)):
            raise Missing("there is no such set any more")
        os.makedirs(os.path.join(folder, FACTS), exist_ok=True)
        _write(os.path.join(folder, FACTS, f"{file_id}.json"), record)
    return record
