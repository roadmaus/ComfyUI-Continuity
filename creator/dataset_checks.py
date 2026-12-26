"""What is wrong with a training set, or will surprise whoever trains on it.

Spec: `specs/dataset-bench-spec.md`, §11. Pure: a document, the facts, and
which source files are gone or changed go in, rows come out. The route answers
every save with them, so what the bench shows is never older than what is on
the disk.

A row is `{check, stop, files?, model?, with?}`. `check` is a name; the sentence
is the bench's (`web/creator/datasetchecks.js`), which knows the language. A
`stop` keeps the set from being exported, the rest is for the person to weigh.
"""

import re

from . import dataset, dataset_look, dataset_sift, dataset_write

# Fizgig refuses a clip under five frames.
SHORTEST = 5 / 24
SHORTEST_VOICE = 22 / 24
SLOWEST = 23.5
# These are only so for the model that trains on the clip itself.
_OF_CLIPS = ("too_short", "too_long", "cut", "slow", "short_voice", "check_words", "whose_voice")

STYLE_WORDS = re.compile(
    r"\b(in the style of|watercolou?rs?|oil painting|gouache|acrylic|ink drawing|line art|pencil sketch|illustrations?|illustrated|"
    r"painterly|brush ?strokes?|3d render(?:ed|ing)?|cgi|cel[- ]shaded|anime|cartoon|comic book|pixel art|low[- ]poly|vector art|"
    r"risograph|screen ?print|woodcut|linocut|engraving|film grain|vintage|retro|cinematic|photorealistic)\b", re.I)
# In a caption for one still: what only a clip can show or a room can hear.
MOVING_WORDS = re.compile(
    r"\b(then|begins? to|starts? to|continues? to|after(?:wards| that)|camera (?:pans?|tilts?|tracks?|pushes|pulls|follows|moves|orbits)|"
    r"tracking shot|says?|saying|speaks?|voice|sounds? of|music)\b", re.I)


def _row(check, stop=False, files=None, model=None, **given):
    return {"check": check, "stop": stop, **({"files": files} if files else {}), **({"model": model} if model else {}),
            **({"with": given} if given else {})}


def _odd_word(subject):
    """Why a trigger word is a poor one, or None."""
    word = subject["word"].lower()
    if word.startswith("qr"):
        return "qr"
    if word in (subject["class"].lower(), subject["name"].lower()):
        return "real"
    if not re.fullmatch(r"[a-z]{3,}", word) or word[-1] in "aeiou":
        return "shape"
    return None


def _subjects(doc):
    if doc["teaches"] == "everything":
        return
    known = doc["subjects"] if doc["teaches"] == "people" else doc["subjects"][:1]
    for subject in known:
        if not subject["word"]:
            yield _row("no_word", True, name=subject["name"])
        elif _odd_word(subject):
            yield _row(f"word_{_odd_word(subject)}", name=subject["name"], word=subject["word"])
    named = [subject for subject in known if subject["word"]]
    for at, one in enumerate(named):
        for other in named[at + 1:]:
            if one["word"].lower() == other["word"].lower():
                yield _row("same_word", True, one=one["name"], other=other["name"], word=one["word"])
            elif one["word"][0].lower() == other["word"][0].lower():
                yield _row("near_words", one=one["word"], other=other["word"])


def _text(caption):
    return "".join(text for _, text in caption["parts"])


def _captions(doc, facts, gone):
    """The checks that read captions, for each model in turn."""
    action = " ".join(doc["rules"].get("does", "").lower().split()).rstrip(".")
    for model in doc["models"]:
        found = {}

        def flag(check, file):
            found.setdefault(check, []).append(file["id"])

        for file in doc["files"]:
            if file["kind"] not in dataset.MODEL_TABLE[model]["takes"]:
                continue
            if not dataset.caption_of(file, model):
                flag("no_caption", file)
                continue
            caption = file["captions"][model]
            text, who = _text(caption), set(dataset.who_in(doc, file))
            used = set(dataset.tokens(text))
            # Typed as the word itself, a trigger would not follow a new one.
            typed = {one["id"] for one in doc["subjects"]
                     if one["word"] and re.search(rf"(?<!\w){re.escape(one['word'])}(?!\w)", text, re.I)}
            if file["kind"] == "video" and not dataset_write.takes_sound(model) \
                    and dataset_write.still_time(file, facts.get(file["id"])) is None:
                flag("no_still", file)
            if (caption.get("checked") or {}).get("wrong") and not file["approved"] and file["id"] not in gone:
                flag("doubted", file)
            if (used | typed) - who:
                flag("stranger", file)
            if who - used - typed:
                flag("not_named", file)
            if doc["teaches"] == "style" and STYLE_WORDS.search(text):
                flag("style_words", file)
            if doc["teaches"] == "action" and action and action not in " ".join(text.lower().split()):
                flag("other_words", file)
            if file["kind"] == "video" and not dataset_write.takes_sound(model) and MOVING_WORDS.search(text):
                flag("moving_words", file)
            if file["id"] not in gone and dataset_write.stale(doc, file, model, facts.get(file["id"])):
                flag("stale", file)
        for check, files in found.items():
            yield _row(check, check in ("no_caption", "no_still"), files, model)


def _files(doc, facts, gone, changed, masks, measured):
    found = {}

    def flag(check, file):
        found.setdefault(check, []).append(file["id"])

    trained = "h3" in doc["models"]
    pictures = any(not dataset_write.takes_sound(model) for model in doc["models"])
    for file in doc["files"]:
        if file["id"] in gone:
            flag("gone", file)
            continue
        if file["id"] in masks:
            flag(f"mask_{masks[file['id']]}", file)
        # Called good, a dark picture is meant to be dark.
        if file["id"] in measured and not file["approved"]:
            for fault in dataset_sift.faults(file, measured[file["id"]], doc["size"]):
                flag(fault, file)
        held = facts.get(file["id"])
        heard = dataset_look.heard(file, held) if trained and not file["mute"] and not file["heard"] and file["id"] not in changed else None
        if held and not held.get("seen"):
            # Only listened to so far.
            held = None
        if held and (file["id"] in changed or not dataset_look.fresh(held, file)):
            flag("look_again", file)
            held = None
        if file["kind"] == "video":
            whole = ((held or {}).get("of") or {}).get("seconds")
            trim = file["trim"] or ({"start": 0.0, "end": whole} if whole else None)
            length = min(trim["end"], whole or trim["end"]) - trim["start"] if trim else None
            if length is not None and trained:
                if length < SHORTEST:
                    if doc["trainer"] == "fizgig":
                        flag("too_short", file)
                elif length > dataset_look.LONGEST + 0.05:
                    flag("too_long", file)
        if file["kind"] == "audio" and trained and file["trim"] and file["trim"]["end"] - file["trim"]["start"] < SHORTEST_VOICE - 0.01:
            flag("short_voice", file)
        spoken = [*heard.get("words", []), *heard.get("voices", [])] if heard else []
        if any(row.get("sure") is False for row in spoken):
            flag("check_words", file)
        if doc["teaches"] == "people" and (any(row.get("unclear") for row in spoken) or
                                           (spoken and file["kind"] == "audio" and len(dataset.who_in(doc, file)) > 1)):
            flag("whose_voice", file)
        if not held:
            continue
        # Called good, or written by hand: somebody has looked.
        settled = file["approved"] or any(caption["by"] == "hand" for caption in file["captions"].values())
        if held["seen"].get("unsure") and not settled:
            flag("unsure", file)
        if file["kind"] == "video":
            if trained and held["seen"].get("cuts"):
                flag("cut", file)
            if trained and 0 < (held["of"].get("rate") or 0) < SLOWEST:
                flag("slow", file)
            still = held.get("still") or {}
            if pictures and still.get("blurred") and (file["still"] or {}).get("by") != "hand" and dataset_write.still_time(file, held) == still.get("at"):
                flag("blurred", file)
    for check, files in found.items():
        yield _row(check, check in ("gone", "too_short", "short_voice", "mask_lost"), files, "h3" if check in _OF_CLIPS else None)


def _apart(doc):
    """What Fizgig's LoRA Isolation will not take, or will do otherwise than meant."""
    wanted = [model for model in doc["models"] if dataset.wants_isolation(doc, model)]
    if not wanted:
        return
    if len(doc["subjects"]) > dataset.APART_MOST:
        yield _row("many_people", n=len(doc["subjects"]), most=dataset.APART_MOST)
    for subject in doc["subjects"]:
        if not subject["class"]:
            yield _row("no_class", name=subject["name"])
        elif dataset.noun(subject) not in dataset.CLASS_WORDS:
            yield _row("odd_class", name=subject["name"], kind=subject["class"])
    for model in wanted:
        for ident, photos in dataset.photos_of(doc, model).items():
            name = next(one["name"] for one in doc["subjects"] if one["id"] == ident)
            here = [file for file in doc["files"] if file["id"] in photos]
            shared = [file["id"] for file in here if len(dataset.who_in(doc, file)) > 1]
            faces = sum(dataset.is_face(doc, file) for file in here)
            if not photos:
                yield _row("no_photos", model=model, name=name)
            elif shared and faces < dataset.APART_PHOTOS:
                # It fills up from the other photos, the shared ones too.
                yield _row("shared_faces", files=shared, model=model, name=name, n=faces, want=dataset.APART_PHOTOS)
            elif len(photos) < dataset.APART_PHOTOS:
                yield _row("few_photos", files=photos, model=model, name=name, n=len(photos), want=dataset.APART_PHOTOS)
        nobody = [file["id"] for file in doc["files"] if file["kind"] in dataset.MODEL_TABLE[model]["takes"] and not dataset.who_in(doc, file)]
        if nobody:
            yield _row("nobody", files=nobody, model=model)
        left = [file["id"] for file in doc["files"] if file["kind"] != "image"] if model == "h3" else []
        if left:
            yield _row("isolation", files=left, model=model)


def run(doc, facts, gone=(), changed=(), masks=None, measured=None):
    """Everything there is to say about a set, what stops an export first.
    `masks` is what `dataset_masks.wrong` found, `measured` the records of
    `dataset_sift` that are still about their files."""
    doc = dataset.training(doc)
    rows = [*_subjects(doc), *_apart(doc), *_files(doc, facts, set(gone), set(changed), masks or {}, measured or {}), *_captions(doc, facts, set(gone))]
    return sorted(rows, key=lambda row: not row["stop"])


CHECKS = ("no_word", "same_word", "gone", "mask_lost", "mask_blank", "too_short", "short_voice", "no_caption", "no_still", "word_qr", "word_real", "word_shape", "near_words",
          "look_again", "too_long", "unsure", "doubted", "check_words", "whose_voice", "cut", "slow", "blurred", "isolation", "many_people", "no_class", "odd_class",
          "small", "soft", "dark", "burnt", "blocky", "no_photos", "shared_faces", "few_photos", "nobody", "stranger", "not_named", "style_words",
          "other_words", "moving_words", "stale")
