"""What is heard in one file of a training set: words, voices, sounds, music.

Spec: `specs/dataset-bench-spec.md`, §6.2 and §7. `listen` is the interface; the
model behind it is MOSS-Audio 4B (`mossaudio.py`) and could be another one.

**One small question at a time.** A model of this size answers "what is said"
better than it fills in an object, so it is asked in plain words, answers in
lines, and the record is built here.

**Whether the words are right.** They are asked for twice, once with times and
once without. A sentence that is not in both is not `sure`, and the bench asks
the person. That finds what the model wavers on, not what it gets wrong the
same way twice.

**Whose voice it is** is not asked of a model that sees nothing. `matched` lays
the times over when each mouth moves, which the look wrote down.

Times are in seconds of the source file, like a still's.
"""

import os
import re

from .dataset_look import prompt

NAME = "moss-audio-4b"
FOLDER = "audio_encoders"
FILES = tuple(f"model-0000{n}-of-00003.safetensors" for n in (1, 2, 3))
URL = "https://huggingface.co/OpenMOSS-Team/MOSS-Audio-4B-Instruct/resolve/main/"
# The rest of a long recording is not trained on.
LONGEST = 30.0
# A second person whose mouth moves for this share of the first's could be the
# one who speaks as well.
ALIKE = 0.7
MOST, TEXT_MAX = 60, 600
_NOTHING = re.compile(r"\W*(?:none|nothing|n/?a|no (?:music|speech|sounds?|one speaks|other sounds?)|there (?:is|are) no\b.*)\W*", re.I)
_TIME = r"(\d+(?::\d\d)*(?:\.\d+)?)\s*(?:s(?:ec(?:onds?)?)?)?"
_LINE = re.compile(rf"\W*{_TIME}(?:\s*(?:-|–|—|~|,|to)\s*{_TIME})?\s*[\])]?\s*(?:[\[(]\s*([^\W\d][\w ]*?)\s*[\])])?\s*(?::|-|–|—|(?<=[\])]))\s*(\S.*)", re.I)


# ---- the files ---------------------------------------------------------------


def files():
    """`[{file, folder, url, found}]`, `found` being the path or None."""
    import folder_paths

    return [{"file": f"{NAME}/{name}", "folder": FOLDER, "url": URL + name,
             "found": folder_paths.get_full_path(FOLDER, f"{NAME}/{name}")} for name in FILES]


def missing():
    return [{key: row[key] for key in ("file", "folder", "url")} for row in files() if not row["found"]]


def available():
    return not missing()


# ---- the answers -------------------------------------------------------------


def questions():
    """`{name: question}`, in the order they are asked."""
    out = {}
    for part in re.split(r"^## ", prompt("listen.txt"), flags=re.M)[1:]:
        name, _, text = part.partition("\n")
        out[name.strip()] = " ".join(text.split())
    return out


def _seconds(text):
    total = 0.0
    for part in text.split(":"):
        total = total * 60 + float(part)
    return total


def _lines(answer, start, length):
    """`[(start, end or None, in brackets, text)]`. A line without a time is
    kept, about the whole of the file: the words matter more."""
    out = []
    for line in answer.splitlines():
        line = line.strip().strip("`").strip()
        if not line or _NOTHING.fullmatch(line):
            continue
        found = _LINE.fullmatch(line)
        if not found:
            out.append((start, round(start + length, 2), "", line[:TEXT_MAX]))
            continue
        first, last, inside, text = found.groups()
        first = min(_seconds(first), length)
        last = None if last is None else min(max(_seconds(last), first), length)
        out.append((round(start + first, 2), None if last is None else round(start + last, 2), inside or "", text.strip()[:TEXT_MAX]))
    return out[:MOST]


def _bare(text):
    return "".join(re.findall(r"\w+", text.casefold()))


def record(said, start, length):
    """The answers, by the name of their question -> what is heard, as it is
    stored. `start` is where the trim begins, `length` how much was listened to."""
    again = _bare(said.get("check", ""))
    ended = round(start + length, 2)
    words, voices = [], []
    for first, last, language, text in _lines(said.get("words", ""), start, length):
        text = text.strip('"“” ')
        if _bare(text):
            words.append({"start": first, "end": ended if last is None else last, "text": text,
                          "language": language.strip().capitalize(), "sure": _bare(text) in again})
    for first, last, _, text in _lines(said.get("voices", ""), start, length):
        voices.append({"start": first, "end": ended if last is None else last, "voice": text.rstrip(" .")})
    music = " ".join(said.get("music", "").split())
    return {"words": words, "voices": voices if words else [],
            "sounds": [{"start": first, "what": text.rstrip(" .")} for first, _, _, text in _lines(said.get("sounds", ""), start, length)],
            "music": "" if _NOTHING.fullmatch(music) else music[:TEXT_MAX], "by": NAME}


# ---- whose voice -------------------------------------------------------------


def matched(heard, seen, start=0.0):
    """What is heard, with `who` on every stretch of speech: the id of the
    person whose mouth moves in it most. `unclear` where nobody's does, or two
    people's about equally, and somebody in the file has a name. `start` is
    where the clip begins: mouths are timed from there."""
    people = [(one.get("subject") or "", one.get("mouth_moves") or []) for one in (seen or {}).get("people") or []]
    named = any(subject for subject, _ in people)

    def whose(row):
        first, last = row["start"] - start, row["end"] - start
        moved = sorted(((sum(max(0.0, min(last, b) - max(first, a)) for a, b in spans), subject) for subject, spans in people), reverse=True)
        if not moved or moved[0][0] <= 0 or (len(moved) > 1 and moved[1][0] >= ALIKE * moved[0][0]):
            return {"who": "", **({"unclear": True} if named else {})}
        return {"who": moved[0][1]}

    def told(rows):
        return [{**{key: value for key, value in row.items() if key not in ("who", "unclear")}, **whose(row)} for row in rows]

    return {**heard, "words": told(heard["words"]), "voices": told(heard["voices"])}


# ---- listening ---------------------------------------------------------------


def _sound(path, start, end):
    """The stretch as one channel at the model's rate -> `(samples, seconds)`,
    or None for a file without a sound track."""
    import av
    import numpy as np
    import torch

    from . import mossaudio

    with av.open(path) as container:
        stream = next(iter(container.streams.audio), None)
        if stream is None:
            return None
        if start > 0:
            container.seek(int(start * av.time_base))
        resampler = av.AudioResampler(format="flt", layout="mono", rate=mossaudio.RATE)
        pieces, begins = [], None
        for frame in container.decode(stream):
            if frame.time is not None and frame.time >= end:
                break
            if begins is None:
                begins = frame.time or 0.0
            frame.pts = None
            pieces += [made.to_ndarray().reshape(-1) for made in resampler.resample(frame)]
        pieces += [made.to_ndarray().reshape(-1) for made in resampler.resample(None)]
    if not pieces:
        return None
    # A seek lands on a packet before the moment, and sound may begin late.
    samples, off = np.concatenate(pieces), int(round((start - begins) * mossaudio.RATE))
    samples = samples[off:] if off > 0 else np.concatenate([np.zeros(-off, samples.dtype), samples])
    samples = samples[:int(round((end - start) * mossaudio.RATE))]
    if len(samples) < mossaudio.RATE // 10:
        return None
    return torch.from_numpy(samples.copy()), len(samples) / mossaudio.RATE


def listen(path, start=0.0, end=None, answers=None):
    """What is heard in a stretch of a file, or None where it has no sound.

    `answers(sound, questions)` is the model, MOSS-Audio unless a test says
    otherwise. Raises `ValueError` where it cannot run."""
    end = start + LONGEST if end is None else min(end, start + LONGEST)
    if answers is None:
        rows = files()
        if not all(row["found"] for row in rows):
            raise ValueError("the listener's files are not there: " + ", ".join(row["file"] for row in rows if not row["found"]))

        def answers(sound, asked):
            from . import mossaudio

            try:
                return mossaudio.answers([row["found"] for row in rows], sound, asked)
            except mossaudio.TooOld as problem:
                raise ValueError(str(problem)) from problem
    found = _sound(path, start, end)
    if found is None:
        return None
    sound, length = found
    if float(sound.abs().max()) < 1e-4:
        return record({}, start, length)
    asked = questions()
    return record(dict(zip(asked, answers(sound, list(asked.values())))), start, length)


def second(path, start=0.0, end=None, ask=None):
    """The words of the same stretch as Whisper hears them, `[]` where there is
    no sound. Nothing else of the record is its business."""
    from . import whisper_check

    found = _sound(path, start, start + LONGEST if end is None else min(end, start + LONGEST))
    if found is None or float(found[0].abs().max()) < 1e-4:
        return []
    return whisper_check.words(found[0].numpy(), start, found[1], **({"ask": ask} if ask else {}))


def unload():
    from . import mossaudio

    mossaudio.unload()
