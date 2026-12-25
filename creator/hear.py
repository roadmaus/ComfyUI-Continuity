"""What is heard in one file of a training set: words, voices, sounds, music.

Spec: `specs/dataset-bench-spec.md`, §6.2 and §7. `listen` is the interface; the
model behind it is MOSS-Audio 4B (`mossaudio.py`) and could be another one.

**One small question at a time**, in plain words and without a form to fill in.
Told how to write a line, MOSS-Audio invents the times and copies the
instruction into its answer; asked only for "the start and end time", it writes
its own `[1.22]words[2.3]`, close to the real ones (measured on a film's
dialogue against its subtitles, 2026-12-25).

**A voice is asked about on its own.** Over a whole conversation the model loses
count of who speaks. Given one sentence cut out, it tells a man from a woman, so
sentences of the same kind of voice in a row are one voice, described together.
"Or a child" is not offered: it then calls women children.

**Whether the words are right.** They are asked for twice, once with times and
once without. A sentence that is not in both is not `sure`, and the bench asks
the person. That finds what the model wavers on, not what it gets wrong the
same way twice.

**Whose voice it is** is not asked of a model that sees nothing. `matched` lays
the times over when each mouth moves, which the look wrote down.

Times are in seconds of the source file, like a still's.
"""

import math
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
_NOTHING = re.compile(r"\W*(?:none|nothing|n/?a|no|no (?:music|speech|sounds?|one speaks|other sounds?)|there (?:is|are) no\b.*|no, there\b.*|.*\b(?:with )?no other sounds\b.*)\W*", re.I | re.S)
# A sentence as the model times it. What stands in brackets itself, `[Music]`, is not said.
_SENTENCE = re.compile(r"\[(\d+(?:\.\d+)?)\]([^\[\]]+)\[(\d+(?:\.\d+)?)\]")
# Shorter than anything that can be said: the model spelling out noise.
BRIEFEST = 0.08
# Said this often in a row it is the model that is stuck, not the speaker.
STUCK = 5
_AGAIN = re.compile(rf"(\b\w.{{1,100}}?)(?:[\s,.!?…]*\1){{{STUCK - 1},}}[\s,.!?…]*", re.I | re.S)
# Sentences further apart are not one stretch of a voice, whoever speaks.
PAUSE = 2.0
# How much is listened to for music at a time, in seconds.
PIECE = 8.0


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


def sentences(answer, length):
    """`[(start, end, text, stuck)]` in seconds of the sound. An answer without
    times is one sentence about the whole of it: the words matter more."""
    found = [(float(first), float(last), text) for first, text, last in _SENTENCE.findall(answer)]
    if not found:
        # Only here is "none" the model's word and not somebody's.
        bare = re.sub(r"\[[^\]]*\]", " ", answer)
        found = [] if _NOTHING.fullmatch(bare) else [(0.0, length, bare)]
    out = []
    for first, last, text in found:
        text = " ".join(text.split()).strip('"“” ')
        whole = _AGAIN.sub(lambda met: met.group(1) + " ", text).strip()
        first, last = min(first, length), min(last, length)
        if not _bare(whole) or last - first < BRIEFEST:
            continue
        out.append((first, last, whole[:TEXT_MAX], whole != text))
    kept = []
    for at, row in enumerate(out):
        same = _bare(row[2])
        first = last = at
        while first and _bare(out[first - 1][2]) == same:
            first -= 1
        while last + 1 < len(out) and _bare(out[last + 1][2]) == same:
            last += 1
        if last - first + 1 < STUCK:
            kept.append(row)
        elif at == first:
            kept.append((*row[:3], True))
    return kept[:MOST]


def _bare(text):
    return "".join(re.findall(r"\w+", text.casefold()))


def _sentence(answer):
    """The first sentence of an answer, as a part of another."""
    first = re.split(r"(?<=[.!?])\s", " ".join(answer.split()), maxsplit=1)[0].rstrip(" .")
    return first[:TEXT_MAX]


def _sounds(answer):
    """The sounds an answer names, without the sentence around them."""
    if _NOTHING.fullmatch(answer.strip()):
        return ""
    said = _sentence(answer)
    said = re.sub(r"^In this audio,\s*(?:besides speech and music,\s*)?(?:there (?:is|are)\s*(?:also\s*)?)?", "", said, flags=re.I)
    return re.sub(r"\s+(?:is|are|can be|could be)\s+(?:also\s+)?(?:present|heard|audible)\b.*$", "", said, flags=re.I)


def _music(answer):
    """"Yes, there is music in the form of a slow waltz." is the waltz."""
    if _NOTHING.fullmatch(answer.strip()):
        return ""
    return _sentence(re.sub(r"^\s*yes\b[\s,.]*(?:there is music\b(?: in this audio)?(?: in the form of|[\s,.]*it is)?[\s,.:]*)?", "", answer, flags=re.I))


def record(said, start, length, voices=()):
    """The answers, by the name of their question -> what is heard, as it is
    stored. `start` is where the trim begins, `length` how much was listened to,
    `voices` what `voiced` found. A sound has no time: the model gives none that
    holds."""
    again = _bare(said.get("check", ""))
    language = _bare(said.get("language", "")).capitalize()
    words = [{"start": round(start + first, 2), "end": round(start + last, 2), "text": text,
              # An answer in more than a word is not the name of a language.
              "language": language if len(language) <= 20 and not _NOTHING.fullmatch(language) else "",
              "sure": not stuck and _bare(text) in again} for first, last, text, stuck in sentences(said.get("words", ""), length)]
    sounds = _sounds(said.get("sounds", ""))
    return {"words": words, "voices": [{"start": round(start + first, 2), "end": round(start + last, 2), "voice": voice} for first, last, voice in voices],
            "sounds": [{"what": sounds}] if sounds else [], "music": _music(said.get("music", "")), "by": NAME}


def scored(sound, rate, answers, asked):
    """The music of a sound, described, or "". Asked about half a minute the
    model overlooks music that comes in late, so it is asked piece by piece, and
    then about the stretch that has some. Asked only to describe it, it finds
    music in a hum."""
    count = max(1, math.ceil(len(sound) / (PIECE * rate)))
    edges = [len(sound) * n // count for n in range(count + 1)]
    heard = [n for n in range(count) if _bare(answers(sound[edges[n]:edges[n + 1]], [asked["any music"]])[0]).startswith("yes")]
    return answers(sound[edges[heard[0]]:edges[heard[-1] + 1]], [asked["music"]])[0] if heard else ""


def voiced(sound, spoken, rate, answers, asked):
    """The voices of the sentences in `spoken`, `[(start, end)]`, each heard on
    its own -> `[(start, end, voice)]`."""
    def piece(first, last):
        return sound[int(first * rate):max(int(last * rate), int(first * rate) + rate // 2)]

    out = []
    for first, last in spoken:
        [said] = answers(piece(first, last), [asked["who"]])
        who = "a woman" if re.search(r"\b(?:woman|female|girl)\b", said, re.I) else "a man" if re.search(r"\b(?:man|male|boy)\b", said, re.I) else ""
        if out and out[-1][2] == who and first - out[-1][1] <= PAUSE:
            out[-1][1] = last
        else:
            out.append([first, last, who])
    rows = []
    for first, last, who in out:
        [said] = answers(piece(first, last), [asked["voice"]])
        how = re.sub(r"^(?:the|this|his|her|a) (?:speaker'?s? )?(?:voice )?(?:is|has|sounds)\s+", "", _sentence(said), flags=re.I)
        rows.append((first, last, ", ".join(part for part in (who, how[:1].lower() + how[1:]) if part)))
    return rows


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
    otherwise, and is asked again about each voice. Raises `ValueError` where it cannot run."""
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
    from .mossaudio import RATE

    asked = questions()
    whole = ("words", "check", "language", "sounds")
    said = dict(zip(whole, answers(sound, [asked[name] for name in whole])))
    said["music"] = scored(sound, RATE, answers, asked)
    # Words the second pass knows nothing of may be nobody's: no voice is made up for them.
    sure = any(row["sure"] for row in record(said, start, length)["words"])
    spoken = [row[:2] for row in sentences(said["words"], length)] if sure else []
    return record(said, start, length, voiced(sound, spoken, RATE, answers, asked))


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
