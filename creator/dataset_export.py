"""A training set written as the folder a trainer reads.

Spec: `specs/dataset-bench-spec.md`, §13, and §3 for what each trainer takes.
Copies only: a source file is read and never touched. The folder is written
beside the one it replaces and swapped in, and the one before it is kept in
`.versions/` (`forge/project.swap_folder`).

**`plan` says what will be written and `write` writes exactly that.** The bench
shows the plan before anything is pressed, so whatever a trainer would refuse
is a sentence on a file and not a failure after ten minutes.

**A clip is made legal here because Fizgig never converts one**: 24 frames a
second, 17n+5 frames and at most 124, both sides a multiple of 32. What the
header promises and what the decoder gives are not always the same, so every
clip is counted after it is written, and written again shorter when it came
out short.

**Two files must not share a stem.** `a.mp4` and `a.png` in one folder would
both be captioned by `a.txt`, and one of them would train on the other's words.
"""

import base64
import json
import math
import os
import re
import shutil
import tempfile

from . import crop as framing
from . import dataset, dataset_look, dataset_masks, dataset_write
from .forge import project

RATE = dataset_look.RATE
# The shortest recording Fizgig takes: 22 frames' worth of time.
LEAST_VOICE = 22
SIDE = 32
CRF = 12
# A clip that is only watched: in megapixels at the most, since a model looks at
# less, and packed closer, since it goes out in a request.
WATCHED, WATCHED_CRF = 1.0, 18
OTHERS = "others"
MUTE = "_mute"
# A picture's mask lies beside it for Fizgig, by this ending, and for ai-toolkit
# in a folder of its own under the picture's own name. No person's folder can be
# called that: `dataset._slug` begins with no underscore.
MASKED = "-masklabel"
MASKS = "_masks"
# What a black pixel still counts. Fizgig starts at this; ai-toolkit would take 0.
FLOOR = 0.1
# Written as they are when nothing has to be done to them.
PLAIN = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp"}

# What ai-toolkit has to be told. Its own defaults for the two picture models are
# the distilled files, which are not the ones to train on.
AI_TOOLKIT = {"h3": {"arch": "minimax_h3", "path": None},
              "krea2": {"arch": "krea2", "path": "krea/Krea-2-Raw"},
              "moss": {"arch": "moss_image", "path": "OpenMOSS-Team/MOSS-Image-Base"}}
BASE = {"h3": "MiniMax H3", "krea2": "Krea 2 Raw (use the finished LoRA on Turbo)",
        "moss": "MOSS-Image Base (use the finished LoRA on SFT)"}


class ExportError(ValueError):
    """The set cannot be written as it stands."""


# ---- what a file comes to ----------------------------------------------------


legal = dataset_look.legal


def fitted(width, height, size):
    """The size a clip is written at: about `size` megapixels, never larger than
    the source, both sides a multiple of 32. (0, 0) for one that is too small."""
    if min(width, height) < SIDE:
        return 0, 0
    scale = 1.0 if size == "full" else min(1.0, math.sqrt(float(size) * 1024 * 1024 / (width * height)))
    return tuple(max(1, min(side // SIDE, round(side * scale / SIDE))) * SIDE for side in (width, height))


def measure(path, kind):
    """What the source is, off its header and its first frame."""
    if kind == "image":
        from PIL import Image

        with Image.open(path) as picture:
            turned = picture.getexif().get(0x0112, 1)
            width, height = picture.size
            return {"width": height if turned >= 5 else width, "height": width if turned >= 5 else height,
                    "plain": PLAIN.get(picture.format) if turned == 1 and getattr(picture, "n_frames", 1) == 1 else None}
    import av

    from . import media

    with av.open(path) as container:
        stream = next(iter(container.streams.audio if kind == "audio" else container.streams.video), None)
        if stream is None:
            raise ExportError("there is no " + ("sound" if kind == "audio" else "picture") + " in it")
        seconds = float(stream.duration * stream.time_base) if stream.duration else (container.duration or 0) / av.time_base
        if kind == "audio":
            return {"seconds": seconds, "rate": stream.rate, "channels": min(2, stream.channels)}
        sound = next(iter(container.streams.audio), None)
        turned = media.stream_rotation(container, stream) % 180 != 0
        width, height = stream.width, stream.height
        return {"seconds": seconds, "width": height if turned else width, "height": width if turned else height,
                "sound": sound is not None, "channels": min(2, sound.channels) if sound else 0}


def _folders(doc):
    """What each file's folder is called, by the subject it is filed under."""
    if doc["teaches"] != "people":
        return {}
    out, taken = {}, {OTHERS}
    for subject in doc["subjects"]:
        stem = dataset._slug(subject["name"]) or dataset._slug(subject["word"]) or subject["id"]
        name, n = stem, 2
        while name in taken:
            name, n = f"{stem}-{n}", n + 1
        taken.add(name)
        out[subject["id"]] = name
    return out


def _stem(file, trainer):
    base = os.path.splitext(os.path.basename(dataset._PLACE.sub("", file["file"]).replace("\\", "/")))[0]
    base = re.sub(r"[^\w.-]+", "_", base).strip("._")[:80] or file["id"]
    # Fizgig would train this one without the sound it is meant to have.
    if trainer == "fizgig" and base.lower().endswith(MUTE):
        base += "_"
    # And this one it would take for the mask of another.
    if base.lower().endswith(MASKED):
        base += "_"
    return base


def _row(doc, facts, file, model, found):
    """One file as it will be written. A `problem` is why it cannot be."""
    trim, start = file["trim"], (file["trim"] or {}).get("start") or 0.0
    if file["kind"] == "image":
        width, height = framing.size((found["width"], found["height"]), framing.parse(file["crop"], "the picture"))
        return {"as": "picture", "width": width, "height": height, "copied": bool(found["plain"]) and not file["crop"],
                **({"mask": "own"} if file["mask"] else {}),
                "ext": found["plain"] if found["plain"] and not file["crop"] else ".png"}
    if file["kind"] == "video" and not dataset_write.takes_sound(model):
        at = dataset_write.still_time(file, facts)
        width, height = framing.size((found["width"], found["height"]), framing.parse(file["crop"], "the clip"))
        return {"as": "still", "width": width, "height": height, "ext": ".png",
                **({"problem": "no_still"} if at is None else {"at": at})}
    ends = [end for end in ((trim or {}).get("end"), found["seconds"]) if end]
    # A hair over, so that a trim of exactly 107 frames is not 106.
    count = int((min(ends) - start) * RATE + 0.01) if ends else 0
    frames = legal(count) if count > 0 else 0
    if file["kind"] == "audio":
        row = {"as": "voice", "start": start, "frames": frames, "seconds": round(frames / RATE, 3), "ext": ".wav",
               "rate": found["rate"], "channels": found["channels"]}
        return {**row, "problem": "short_voice"} if frames < LEAST_VOICE else row
    width, height = fitted(*framing.size((found["width"], found["height"]), framing.parse(file["crop"], "the clip")), doc["size"])
    row = {"as": "clip", "start": start, "frames": frames, "seconds": round(frames / RATE, 3), "width": width, "height": height,
           "ext": ".mp4", "sound": found["sound"] and not file["mute"], "channels": found["channels"]}
    problem = "too_short" if not frames else "too_small" if not width else None
    return {**row, "problem": problem} if problem else row


def plan(doc, facts, model, look, only=None):
    """What an export of the set for one model writes -> rows, in the set's order.

    `look(file)` measures a source; one it cannot read is a row with a
    `problem` and `why`. `only` is one file's id: names depend on the whole set,
    measuring it does not.
    """
    if model not in doc["models"]:
        raise ExportError("the set is not for that model")
    doc = dataset.training(doc)
    folders, taken, rows = _folders(doc), set(), []
    for file in doc["files"]:
        if file["kind"] not in dataset.MODEL_TABLE[model]["takes"]:
            continue
        who = dataset.who_in(doc, file)
        folder = folders.get(who[0], OTHERS) if folders and who else OTHERS if doc["teaches"] == "people" else doc["id"]
        still = file["kind"] == "video" and not dataset_write.takes_sound(model)
        stem = _stem(file, doc["trainer"]) + ("_still" if still else "")
        if doc["trainer"] == "fizgig" and dataset.is_face(doc, file) and not stem.startswith(dataset.FACE_CROP):
            stem = dataset.FACE_CROP + stem
        end = MUTE if file["kind"] == "video" and not still and file["mute"] and doc["trainer"] == "fizgig" else ""
        name, n = stem + end, 2
        while (folder, name.lower()) in taken:
            name, n = f"{stem}-{n}{end}", n + 1
        taken.add((folder, name.lower()))
        if only and file["id"] != only:
            continue
        row = {"file": file["id"], "folder": folder, "name": name}
        try:
            rows.append({**row, **_row(doc, facts.get(file["id"]), file, model, look(file))})
        except (ValueError, OSError, ArithmeticError) as problem:
            rows.append({**row, "as": file["kind"], "problem": "unreadable", "why": str(problem)})
    # Where one picture of a batch has a mask, ai-toolkit gives one without no
    # weight at all, so each of the others gets one that is white all over.
    if doc["trainer"] == "ai-toolkit" and any(file["mask"] for file in doc["files"]):
        for row in rows:
            if row["as"] in ("picture", "still"):
                row.setdefault("mask", "white")
    return rows


# ---- the captions ------------------------------------------------------------


def _line(text):
    return " ".join(text.split())


def _several(doc, model):
    """Whether Fizgig is given more than one caption for each picture."""
    return doc["trainer"] == "fizgig" and doc["lengths"].get(model, "one") != "one"


# How ai-toolkit's guide for H3 opens a caption, by what the look says.
_KINDS = ((r"claymation|stop[- ]motion", "Claymation"), (r"\b3d\b|\bcgi?\b|render", "3D CG"),
          (r"watercolou?r", "Watercolor"), (r"anime|cartoon|animat|cel[- ]shaded|drawn|drawing|illustrat|comic", "2D-animated"))
FIELDS = "integrated_multimodal_description:"
_QUOTED = re.compile(r'(?:,?\s*\bsaying\b\s*[,:]?)?\s*["“]([^"”]+)["”]')


def _kind(look):
    return next((name for pattern, name in _KINDS if re.search(pattern, look, re.I)), "Live-action")


def fields(doc, file, caption, facts):
    """The three fields ai-toolkit's H3 captions are made of, out of the parts.

    The words stay the caption's own; code only sets them in their frame. A
    sound part that leads up to spoken words says how they are spoken and stays
    with them; the others are the soundscape.
    """
    parts, told, around = caption["parts"], [], []
    moving = file["kind"] != "image"
    heard = (dataset_look.heard(file, facts) or {}) if moving and not file["mute"] else {}
    spoken = heard.get("words") if isinstance(heard.get("words"), list) else []
    speakers = []

    def said(match):
        words = _line(match.group(1))
        row = next((one for one in spoken if isinstance(one, dict) and _line(str(one.get("text") or "")).strip(" .") == words.strip(" .")), {})
        who = row.get("who") or ""
        if who not in speakers:
            speakers.append(who)
        return f" (S{speakers.index(who) + 1}), saying: <d>[{row.get('language') or 'English'}] {words}</d>"

    for at, (part, text) in enumerate(parts):
        if part == "look":
            continue
        if part in ("sound", "words") and (not moving or file["mute"]):
            continue
        if part == "words":
            if told and re.match(r"\s*,?\s*saying\b", text):
                told[-1] = told[-1].rstrip(" ,")
            told.append(_QUOTED.sub(said, text))
        elif part == "sound" and heard.get("music") and text.startswith(" Music: "):
            continue  # it has a field of its own
        elif part == "sound" and not (at + 1 < len(parts) and parts[at + 1][0] == "words"):
            around.append(text)
        else:
            told.append(text)
    words = _line(dataset.caption_text([["who", text] for text in told], doc["subjects"]))
    if words and words[-1] not in ".!?>":
        words = words.rstrip(",;:") + "."
    if not moving and "camera" not in words.lower():
        words += " The camera is static."
    if doc["teaches"] != "style":
        # A caption in one piece does not say apart what medium it is of.
        look = "".join(text for part, text in parts if part == "look") or doc["rules"].get("look") or ((facts or {}).get("seen") or {}).get("look") or ""
        words = f"{_kind(look)}. {words}"
    sounds = _line(dataset.caption_text([["sound", text] for text in around], doc["subjects"])).lstrip(" ,.;")
    music = _line(str(heard.get("music") or ""))
    return (f"{FIELDS} [Shot 1] {words}\n\n"
            f"overall_soundscape: {sounds or 'N/A'}\n\nnon_diegetic_music: {music or 'N/A'}\n")


def caption(doc, file, model, facts=None):
    """What goes in the `.txt` beside a file."""
    held = file["captions"][model]
    if model == "h3" and "".join(text for _, text in held["parts"]).startswith(FIELDS):
        # Brought in already in H3's own fields.
        return dataset.join_others(dataset.caption_text(held["parts"], doc["subjects"]), doc, file, model) + "\n"
    if model == "h3" and doc["trainer"] == "ai-toolkit":
        return fields(doc, file, held, facts)
    lines = [held["parts"], *((held.get("shorter") or []) if _several(doc, model) else [])]
    lines = [dataset.join_others(_line(dataset.caption_text(parts, doc["subjects"])), doc, file, model) for parts in lines]
    return "\n".join(line for line in lines if line) + "\n"


# ---- the files ---------------------------------------------------------------


def _picture(path, target, row, crop):
    if row["copied"]:
        shutil.copyfile(path, target)
        return
    from PIL import Image, ImageOps

    with Image.open(path) as opened:
        framing.pil(ImageOps.exif_transpose(opened), crop).convert("RGB").save(target, "PNG")


def _clip(path, target, row, crop, crf=CRF):
    """One clip as Fizgig takes it. The row's `frames` is put right when the
    source held fewer than its header said."""
    import av

    from . import mux

    frames = row["frames"]
    while frames:
        spec = {"path": path, "start": row["start"], "duration": frames / RATE, "width": row["width"], "height": row["height"],
                "sound": row["sound"], "crop": framing.to_dict(crop) if crop else None,
                **({"rate": 48000, "channels": row["channels"]} if row["sound"] else {})}
        mux.write(target, [{"clip": spec}], RATE, crf)
        with av.open(target) as container:
            stream = container.streams.video[0]
            made, rate, size = sum(1 for _ in container.decode(stream)), stream.average_rate, (stream.width, stream.height)
        if made == frames and rate == RATE and size == (row["width"], row["height"]):
            row.update(frames=frames, seconds=round(frames / RATE, 3))
            return
        frames = legal(min(made, frames - 1))
    raise ExportError("fewer than 5 frames of it could be read")


def watched(doc, file, path):
    """A clip as it will be exported, for a model that watches it -> a
    `data:video/mp4` URL, or None for one that cannot be exported. Without its
    sound: what is heard is not the model's to say."""
    row = _row(doc, None, file, "h3", measure(path, "video"))
    if row.get("problem"):
        return None
    if row["width"] * row["height"] > WATCHED * 1024 * 1024:
        row["width"], row["height"] = fitted(row["width"], row["height"], WATCHED)
    row["sound"] = False
    with tempfile.TemporaryDirectory() as folder:
        target = os.path.join(folder, "clip.mp4")
        try:
            _clip(path, target, row, framing.parse(file["crop"], "the clip"), WATCHED_CRF)
        except ExportError:
            return None
        with open(target, "rb") as handle:
            return "data:video/mp4;base64," + base64.b64encode(handle.read()).decode("ascii")


def _voice(path, target, row):
    import wave

    import av
    import numpy as np

    from . import mux

    layout = "stereo" if row["channels"] == 2 else "mono"
    blocks = list(mux.sound_blocks(av, path, row["start"], row["frames"] / RATE, row["rate"], layout))
    sound = np.concatenate(blocks, axis=1) if blocks else np.zeros((1, 0), np.float32)
    samples = (np.clip(sound, -1.0, 1.0) * 32767).round().astype("<i2")
    if not samples.any():
        raise ExportError("the recording is silent, which Fizgig refuses")
    with wave.open(target, "wb") as out:
        out.setnchannels(samples.shape[0])
        out.setsampwidth(2)
        out.setframerate(row["rate"])
        out.writeframes(samples.T.tobytes())


def _mask(source, target, row, file, size):
    """A picture's mask, at the size the picture was written."""
    from PIL import Image

    here = (row["width"], row["height"])
    if row["mask"] == "white":
        Image.new("L", here, 255).save(target, "PNG")
        return
    if not source or not os.path.isfile(source):
        raise ExportError("its mask is no longer in the set's folder")
    dataset_masks.framed(source, framing.parse(file["crop"], "the picture"), size).save(target, "PNG")


def _write_one(path, target, row, file):
    crop = framing.parse(file["crop"], "the file")
    if row["as"] == "picture":
        _picture(path, target, row, crop)
    elif row["as"] == "still":
        from . import dataset_look

        dataset_look.frame_at(path, row["at"], crop).convert("RGB").save(target, "PNG")
    elif row["as"] == "clip":
        _clip(path, target, row, crop)
    else:
        _voice(path, target, row)


# ---- what is said beside them ------------------------------------------------


def config(doc, model, folders, masks=None):
    """The part of an ai-toolkit job this bench knows. `folders` are absolute, and
    `masks` says for each where the masks of its pictures are, if it has any."""
    row = AI_TOOLKIT[model]
    # A JSON string is a YAML one, whatever is in the path.
    lines = ["# Paste these two blocks into an ai-toolkit job.", "model:", f"  arch: {json.dumps(row['arch'])}"]
    if row["path"]:
        lines.append(f"  name_or_path: {json.dumps(row['path'])}")
    else:
        lines.append("  # name_or_path: keep the one the trainer fills in")
    lines.append("datasets:")
    for folder in folders:
        lines += [f"  - folder_path: {json.dumps(folder, ensure_ascii=False)}", '    caption_ext: "txt"']
        lines += ["    auto_frame_count: true", f"    fps: {RATE}", "    do_audio: true"] if model == "h3" else ["    resolution: [1024]"]
        if (masks or {}).get(folder):
            lines += [f"    mask_path: {json.dumps(masks[folder], ensure_ascii=False)}", f"    mask_min_value: {FLOOR}"]
    return "\n".join(lines) + "\n"


def readme(doc, model, rows):
    """The steps for the trainer, as a text file. Only what the bench knows."""
    fizgig, people = doc["trainer"] == "fizgig", doc["teaches"] == "people"
    lora = doc["training"] == "lora"
    used = {row["folder"] for row in rows}
    names = _folders(doc)
    known = [one for one in doc["subjects"] if doc["teaches"] != "everything" and (not people or names[one["id"]] in used)]
    apart = dataset.isolated(doc, model)
    # Those who are only in pictures filed under somebody else.
    here = {row["file"] for row in rows}
    seen = {ident for file in doc["files"] if file["id"] in here for ident in dataset.who_in(doc, file)}
    guests = [one for one in doc["subjects"] if people and one["id"] in seen and one not in known]
    out = [doc["name"], "", f"For {'Fizgig' if fizgig else 'ai-toolkit'}, to train {'a LoRA' if lora else 'the whole model'}.", ""]
    steps = [f"Train on {BASE[model]}."]
    if not fizgig:
        steps.append("Paste the blocks of ai-toolkit.yaml into a job. The folders in it are where this export was written.")
    elif people:
        steps.append("Give each person their own folder and trigger word: "
                     + "; ".join(f"{names[one['id']]}/ is {one['word']}, {one['class'] or 'no class'}" for one in known) + ".")
        if apart:
            steps.append("Turn on LoRA Isolation." + (" On H3 it trains photos only: clips and recordings are left out. It needs Fizgig 9.7.6 or "
                                                      "newer: before that it learned nothing on H3." if model == "h3" else ""))
            if len(apart) > dataset.APART_MOST:
                steps.append(f"LoRA Isolation takes {dataset.APART_MOST} people at most. Pick {dataset.APART_MOST} of the folders.")
            odd = [one for one in apart if dataset.noun(one) not in dataset.CLASS_WORDS]
            if odd:
                steps.append("Tick Correct a trigger word, or what a subject is, and type what they are: "
                             + "; ".join(f"{one['word']} is {one['class'] or '(woman, man, dog...)'}" for one in odd) + ".")
            kinds = [dataset.noun(one) for one in apart]
            if any(kind and kinds.count(kind) > 1 for kind in kinds):
                steps.append("Some of them are the same kind of person, which takes about 1.6 times the epochs.")
        elif len(known) > 1 and lora:
            steps.append("Leave LoRA Isolation off and choose More than one subject.")
        for one in guests:
            steps.append(f"{one['name']} ({one['word']}) has no folder, because every picture of them is filed under somebody else. "
                         + ("LoRA Isolation does not cover them." if apart
                            else "LoRA Isolation needs a folder for each person, so it cannot be turned on for them." if dataset.wants_isolation(doc, model)
                            else "They train from those pictures alone.")
                         + " Give them pictures of their own and export again to change that.")
        if OTHERS in used:
            steps.append(f"{OTHERS}/ holds the files nobody is named in." + (" Leave it out: LoRA Isolation needs a trigger word for every folder."
                                                                            if apart else ""))
    else:
        steps.append(f"The folder is {doc['id']}/.")
    if _several(doc, model):
        steps.append("Tick Several captions per picture: every line of a .txt is one caption.")
    if fizgig and known and model == "moss":
        # H3 reads captions with the tokenizer Krea 2 does.
        steps.append("Run Check a trigger word on the Subjects card. The words were only checked for Krea 2 and MiniMax H3.")
    if any(row.get("mask") == "own" for row in rows):
        steps.append(f"Tick Train on the parts your masks show, and leave How much outside the mask counts at {FLOOR}. "
                     "A picture without a mask trains whole." if fizgig else
                     f"The masks are in {MASKS}/ and the blocks name them. mask_min_value is how much a black part still counts. "
                     "A picture without a mask of its own has a white one, because ai-toolkit would leave it out of a batch where another has one.")
    if known or guests:
        # Fizgig trains `word, a class` as one word under LoRA Isolation, and
        # only there (spec, §3).
        words = [dataset.joined(one) if one in apart else one["word"] for one in [*known, *guests]]
        steps.append("Prompt what comes out of it with: " + ", ".join(words) + ".")
    return "\n".join([*out, *(f"{at}. {step}" for at, step in enumerate(steps, 1))]) + "\n"


# ---- writing it --------------------------------------------------------------


def write(doc, facts, model, root, look, resolve, tell=None, when="", masks=None):
    """Write the set for one model under `root` -> what was written.

    `resolve(filename)` is a source's path, `masks(name)` a mask's. `tell(share)` moves the bar, and
    raises where ComfyUI was told to cancel; nothing is swapped in then.
    """
    tell = tell or (lambda share: None)
    doc = dataset.training(doc)
    rows = plan(doc, facts, model, look)
    files = {file["id"]: file for file in doc["files"]}
    if not rows:
        raise ExportError("there is nothing in the set this model trains on")
    for row in rows:
        if row.get("problem"):
            raise ExportError(f"{files[row['file']]['file']} cannot be exported: {row.get('why') or row['problem'].replace('_', ' ')}")
        if not dataset.caption_of(files[row["file"]], model):
            raise ExportError(f"{files[row['file']]['file']} has no caption")
    folders = sorted({row["folder"] for row in rows})
    fizgig = doc["trainer"] == "fizgig"
    # The folders ai-toolkit is given masks for.
    masked = [] if fizgig else sorted({row["folder"] for row in rows if row.get("mask")})
    # Resolved, because an output folder is often a link to another disk.
    home = os.path.realpath(os.path.join(root, doc["id"]))
    target = os.path.join(home, model)

    def text(path, words):
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(words)

    def fill(staging):
        # `mkdtemp` makes a folder only its owner can read, and a trainer may be
        # somebody else.
        os.chmod(staging, 0o755)
        for folder in folders:
            os.mkdir(os.path.join(staging, folder))
        for folder in masked:
            os.makedirs(os.path.join(staging, MASKS, folder))
        for at, row in enumerate(rows):
            tell(at / len(rows))
            file = files[row["file"]]
            stem = os.path.join(staging, row["folder"], row["name"])
            try:
                _write_one(resolve(file["file"]), stem + row["ext"], row, file)
                if row.get("mask"):
                    beside = f"{stem}{MASKED}.png" if fizgig else os.path.join(staging, MASKS, row["folder"], f"{row['name']}.png")
                    size = look(file) if row["mask"] == "own" else None
                    _mask(masks(file["mask"]) if masks and file["mask"] else None, beside, row, file, size and (size["width"], size["height"]))
            except (ValueError, OSError, ArithmeticError) as problem:
                raise ExportError(f"{file['file']} could not be exported: {problem}") from problem
            text(f"{stem}.txt", caption(doc, file, model, facts.get(file["id"])))
        for folder in folders:
            names = os.listdir(os.path.join(staging, folder))
            here = sum(1 for row in rows if row["folder"] == folder)
            beside = sum(1 for row in rows if row["folder"] == folder and row.get("mask")) if fizgig else 0
            if len(names) != 2 * here + beside or sum(name.endswith(".txt") for name in names) != here:
                raise ExportError(f"{folder} does not hold a caption for each of its files")
        text(os.path.join(staging, "READ ME.txt"), readme(doc, model, rows))
        if doc["trainer"] == "ai-toolkit":
            text(os.path.join(staging, "ai-toolkit.yaml"), config(doc, model, [os.path.abspath(os.path.join(target, one)) for one in folders],
                                                                 {os.path.abspath(os.path.join(target, one)): os.path.abspath(os.path.join(target, MASKS, one)) for one in masked}))
        text(os.path.join(staging, "dataset.json"), json.dumps({
            "set": doc["id"], "name": doc["name"], "rev": doc["rev"], "model": model, "trainer": doc["trainer"], "when": when,
            "files": [{**{key: row[key] for key in ("as", "seconds", "frames", "width", "height", "mask") if key in row},
                       "file": f"{row['folder']}/{row['name']}{row['ext']}", "from": files[row["file"]]["file"],
                       "trim": files[row["file"]]["trim"], "crop": files[row["file"]]["crop"]} for row in rows]},
            ensure_ascii=False, indent=1) + "\n")

    os.makedirs(home, exist_ok=True)
    project.swap_folder(home, model, fill)
    tell(1.0)
    counts = {kind: sum(1 for row in rows if row["as"] == kind) for kind in ("picture", "still", "clip", "voice")}
    return {"path": target, "folder": f"{doc['id']}/{model}", "files": len(rows), "counts": counts,
            "masks": sum(row.get("mask") == "own" for row in rows)}
