"""One caption, for one file and one model, written while looking at the file.

Spec: `specs/dataset-bench-spec.md`, §6. It is done as Fizgig does it: the
picture, or eight frames of a clip, goes out with one short instruction
(`dataset_instruct`), and what comes back is the caption, in plain sentences. An
earlier version had a model fill in a form about each file and wrote every
caption from the form. What the form got wrong or had no field for was in every
caption, and whoever wrote them could not see it.

**The reply is prose and is kept as one part, `whole`.** Asked for the parts of a
caption as JSON, a small model spends itself on the shape.

**Trigger words are put in by code.** Somebody alone in a file is what the
caption begins with, so their token goes in front of it, as Fizgig puts the
trigger word there. Where several have a token the model has to say who is who:
it is told their names, shown their faces, and each name becomes its token.

**What is heard is put in by code too**, behind what the model saw, in the form
Fizgig's own tools write: who speaks and how, then `saying "…"`. Nobody rewords
what was said, and a recording needs no model at all. The model is told what was
heard all the same, to see the clip by: that somebody is speaking and not
yawning, or what the two are arguing about.

**`basis` is everything a caption depends on**, and its hash is stored with the
caption as `from`. When the hash of today's basis is another one the caption is
stale. Trigger words, names and classes are not in it: they are filled in when a
caption is rendered, so changing one makes nothing stale. Neither does marking a
caption as a good example.
"""

import hashlib
import json
import re

from . import dataset, dataset_instruct
from .dataset_look import heard as heard_in, noted
from .families import refine

# Fizgig stops a caption at 120 to 240 tokens, in the middle of a word if need
# be. Here the instruction says how long, and this only ends a model that runs on.
TOKENS = 800
EXAMPLES = 3
SHORTER = {"one": (), "two": ("short",), "three": ("medium", "short")}
_HEARD_PARTS = ("sound", "words")


def takes_sound(model):
    return "audio" in dataset.MODEL_TABLE[model]["takes"]


def still_time(file, facts):
    """Where in a clip the still that stands for it is: the document's choice,
    or the one made when the clip was measured."""
    chosen = file.get("still") or (facts or {}).get("still") or {}
    return chosen.get("at")


def instruction(doc, model):
    """What the set asks for in a caption for this model."""
    asks = doc["asks"].get(model) or {}
    return dataset_instruct.text(asks.get("task") or dataset_instruct.usual(doc["teaches"], model), asks.get("text") or "",
                                 doc["rules"].get("does", "") if doc["teaches"] == "action" else "")


def corrected(file, model, facts):
    """The parts of a file's caption that were put right by looking at it ->
    `{part: words}`, while they are about the same stretch, framing and still."""
    fixed = (file["captions"].get(model) or {}).get("fixed")
    if not fixed or fixed["trim"] != file["trim"] or fixed["crop"] != file["crop"]:
        return {}
    if file["kind"] == "video" and not takes_sound(model) and fixed["still"] != still_time(file, facts):
        return {}
    return fixed["parts"]


def _notes(doc, file):
    """What the person has pinned to a file, to its frame, or to the whole set."""
    here = []
    for note in doc["notes"]:
        on = note["on"]
        if note["text"].strip() and (on is None or on.get("file") == file["id"] or (on.get("frame") and on["frame"] == file["frame"])):
            here.append(noted(note))
    return here


def _whose(heard, who, recording):
    """What is heard, with the token of whoever speaks where they are in the file.
    A recording of one person is that person's. Whether the listener was sure is
    for the person, not the caption. A time that has been through the browser
    comes back as 0 where it was 0.0, and is the same time: every one is a float
    here."""
    def plain(row):
        return {key: float(value) if key in ("start", "end") and isinstance(value, (int, float)) else value for key, value in row.items()}

    def told(row):
        whose = row.get("who") if row.get("who") in who else who[0] if recording and len(who) == 1 else ""
        return {**{key: value for key, value in plain(row).items() if key not in ("who", "sure", "unclear")}, **({"who": f"{{{whose}}}"} if whose else {})}

    out = {key: value for key, value in heard.items() if key != "by"}
    out.update({key: [told(row) for row in heard[key] if isinstance(row, dict)] for key in ("words", "voices") if isinstance(heard.get(key), list)})
    if isinstance(heard.get("sounds"), list):
        out["sounds"] = [plain(row) for row in heard["sounds"] if isinstance(row, dict)]
    return out


def basis(doc, file, model, facts):
    """What a caption depends on -> plain data."""
    who, recording = dataset.who_in(doc, file), file["kind"] == "audio"
    out = {"for": model, "kind": file["kind"], "who": who}
    if takes_sound(model) and not file["mute"] and file["kind"] != "image":
        heard = heard_in(file, facts)
        if heard:
            out["heard"] = _whose(heard, who, recording)
    if recording:
        return out
    out.update(teaches=doc["teaches"], asks=instruction(doc, model), crop=file["crop"], notes=_notes(doc, file),
               # Sound is put in by code, and no rule reaches it.
               rules={part: rule for part, rule in doc["rules"].items() if part not in _HEARD_PARTS})
    looks = {one["id"]: one["traits"] for one in doc["subjects"] if one["id"] in who and one.get("traits")}
    if looks and doc["teaches"] == "people":
        out["traits"] = looks
    if file["kind"] == "video":
        out.update({"trim": file["trim"]} if takes_sound(model) else {"still": still_time(file, facts)})
    return out


def fingerprint(basis_):
    return hashlib.sha256(json.dumps(basis_, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


# ---- names and tokens --------------------------------------------------------


def _called(subject):
    return subject["name"] or f"Person {subject['id'][1:]}"


def _noun(subject):
    return f"{dataset._article(subject['class'])} {subject['class']}" if subject["class"] else ""


def _alone(doc, held):
    """The one subject a caption begins with, or None: in a set of people whoever
    is alone in the file, in the others what the trigger word stands for."""
    subjects = [one for one in doc["subjects"] if one["id"] in held["who"]]
    return subjects[0] if subjects and (len(subjects) == 1 or doc["teaches"] != "people") else None


def plain(parts, doc, held):
    """A caption as the model may read it: no tokens, and nothing of what is
    heard, which it cannot check."""
    text = "".join(words for part, words in parts if part not in _HEARD_PARTS).strip()
    alone = _alone(doc, held)
    for subject in doc["subjects"]:
        token = f"{{{subject['id']}}}"
        if subject is alone:
            text = re.sub(rf"^{re.escape(token)},\s*", "", text)
            text = text.replace(token, f"the {subject['class'] or 'subject'}")
        else:
            text = text.replace(token, _called(subject))
    return text[:1].upper() + text[1:]


def tokened(text, doc, held):
    """The model's sentence with a token for everybody who has one."""
    text = re.sub(r"[{}]", "", text)
    subjects = [one for one in doc["subjects"] if one["id"] in held["who"]]
    alone = _alone(doc, held)
    if doc["teaches"] == "people":
        # The longest first: Ann is also in Ann Marie.
        for one in sorted(subjects, key=lambda one: -len(_called(one))):
            text = re.sub(rf"(?<!\w){re.escape(_called(one))}(?!\w)", f"{{{one['id']}}}", text)
    if alone and not text.startswith(f"{{{alone['id']}}}"):
        # "zwxem, a woman in a red coat". `dataset.caption_text` does not say
        # what she is again where the caption goes on to say it.
        text = f"{{{alone['id']}}}, " + re.sub(r"^(?:A|An|The)(?=\s)", lambda met: met.group().lower(), text)
    return text


# ---- the request -------------------------------------------------------------


def examples(doc, file, model):
    """Up to three captions somebody marked as good, the same kind of file first."""
    good = [other for other in doc["files"] if other["approved"] and not other["out"] and other["id"] != file["id"] and dataset.caption_of(other, model)]
    good.sort(key=lambda other: other["kind"] != file["kind"])
    return [plain(other["captions"][model]["parts"], doc, {"who": dataset.who_in(doc, other)}) for other in good[:EXAMPLES]]


def message(doc, file, held, asks, frames=0, now="", asked="", right=None):
    """The words that go out behind the pictures: the instruction, and whatever
    this set and this file add to it."""
    lines = [dataset_instruct.VIDEO] if frames == "video" else [dataset_instruct.FRAMES.format(n=frames)] if frames > 1 else []
    lines.append(asks)
    subjects = [one for one in doc["subjects"] if one["id"] in held["who"]] if doc["teaches"] == "people" else []
    alone = _alone(doc, held)
    if len(subjects) > 1:
        lines.append("In it are " + " and ".join(_called(one) + (f", {_noun(one)}" if one["class"] else "") for one in subjects)
                     + ". Call them by these names, every one of them, and nobody else by a name.")
    elif subjects and alone["class"]:
        lines.append(f"The subject is {_noun(alone)}. Begin the caption with it.")
    for one in subjects:
        if one["id"] in held.get("traits", {}):
            lines.append(f"In words every caption uses, as far as it can be seen here, {_called(one) if len(subjects) > 1 else 'the subject'} has: {held['traits'][one['id']]}.")
    if "heard" in held:
        heard = "".join(words for _, words in spoken(held["heard"]))
        if heard:
            lines.append(dataset_instruct.HEARD.format(heard=plain([["whole", heard]], doc, held)))
    if held["rules"]:
        lines.append("Every caption of this set follows these rules:\n" + "\n".join(f"- {part}: {rule}" for part, rule in held["rules"].items()))
    if held["notes"]:
        lines.append("The person who made the set says:\n" + "\n".join(f"- {note}" for note in held["notes"]))
    good = examples(doc, file, held["for"])
    if good:
        lines.append("Captions of other files, for their wording and order only. What they show is not in this file:\n" + "\n".join(f"- {one}" for one in good))
    if right:
        lines.append("Somebody looked at this file and says of it:\n" + "\n".join(f"- {part}: {words or 'say nothing about it'}" for part, words in right.items()))
    if asked:
        lines.append(f'This is the caption now: "{now}"\nChange it like this and leave the rest in the same words: {asked}\nReply with the changed caption only.')
    elif now:
        lines.append(dataset_instruct.REVISE.format(caption=now))
    return "\n\n".join(lines)


# ---- what is heard -----------------------------------------------------------


def _sentence(text):
    text = " ".join(str(text).split())
    return text if not text or text[-1] in '.!?"”' else f"{text}."


def _voice(said):
    said = " ".join(str(said or "").split()).strip(" .,")
    if not said:
        return ""
    return f", with the voice of {said}" if re.match(r"an?\s", said, re.I) else f", {said}"


def spoken(heard, recording=False):
    """What is heard, as parts to go behind the rest of a caption."""
    voices, out, before = list(heard.get("voices") or []), [], None
    words = [row for row in heard.get("words") or [] if str(row.get("text") or "").strip()]

    def voice_of(row):
        def shared(one):
            if row.get("start") is None or one.get("start") is None:
                return 0.0
            return min(row.get("end") or 0.0, one.get("end") or 0.0) - max(row["start"], one["start"])
        same = [one for one in voices if one.get("who") == row.get("who")]
        best = max(same, key=shared, default=None)
        return best if best is not None and (shared(best) > 0 or len(same) == 1) else None

    verb, told = "speaking" if recording else "speaks", []
    for row in words:
        voice = voice_of(row)
        quote = " ".join(str(row["text"]).replace('"', "'").split())
        by = (row.get("who"), (voice or {}).get("voice"))
        if out and by == before:
            out[-1][1] += f' "{quote}"'
            continue
        out.append(["sound", f" {row.get('who') or 'A voice'} {verb}{_voice(by[1])},"])
        out.append(["words", f' saying "{quote}"'])
        before = by
        told.append(voice)
    for voice in voices:
        if not any(voice is one for one in told) and not words:
            out.append(["sound", f" {voice.get('who') or 'A voice'} {verb}{_voice(voice.get('voice'))}."])
    for part in out:
        if part[0] == "words" and part[1][-2:-1] not in (".", "!", "?"):
            part[1] += "."
    out += [["sound", f" {_sentence(row['what'])}"] for row in heard.get("sounds") or [] if str(row.get("what") or "").strip()]
    if str(heard.get("music") or "").strip():
        out.append(["sound", f" Music: {_sentence(heard['music'])}"])
    if out and recording:
        out[0][1] = out[0][1].lstrip()
    return out


# ---- writing -----------------------------------------------------------------


def write(doc, file, model, facts, ask, shown=(), frames=0, asked="", revise=False):
    """One caption, as it is stored. `shown` is the file as content parts and
    `frames` how many pictures of a clip are in it, or "video" (`dataset_look.shown`),
    `ask(system, content, schema, tokens)` the backend. `asked` is a change to
    the caption as it stands; `revise` has it corrected against the file."""
    held = basis(doc, file, model, facts)
    heard = spoken(held["heard"], file["kind"] == "audio") if "heard" in held else []
    done = {"by": "stagehand", "from": fingerprint(held)}
    if file["kind"] == "audio":
        if not heard:
            raise refine.RefineError("nothing is known of what is heard in this recording")
        return {"parts": heard, **done}
    before = file["captions"].get(model) or {}
    right = corrected(file, model, facts)
    wanted = [(instruction(doc, model), before.get("parts") or [])]
    kept = before.get("shorter") or []
    wanted += [(dataset_instruct.TASKS[dataset_instruct.LENGTHS[length] if doc["teaches"] != "style" else "style"]
                + (" Use one short sentence." if doc["teaches"] == "style" and length == "short" else ""), kept[at] if at < len(kept) else [])
               for at, length in enumerate(SHORTER[doc["lengths"].get(model, "one")])]
    captions = []
    for asks, parts in wanted:
        now = plain(parts, doc, held) if asked or revise else ""
        words = message(doc, file, held, asks, frames, now, asked if now else "", right)
        if asked and not now:
            words += f"\n\nThe person also asks: {asked}"
        reason = ""
        for _ in range(2):
            text = dataset_instruct.tidy(ask("", [*shown, {"type": "text", "text": words + reason}], None, TOKENS))
            text = tokened(text, doc, held) if text else ""
            missing = [one for one in doc["subjects"] if one["id"] in held["who"] and one["id"] not in dataset.tokens(text)] if doc["teaches"] == "people" else []
            if text and not missing:
                break
            reason = "\n\nThe caption has to name " + " and ".join(_called(one) for one in missing) + "." if text else ""
        if not text:
            raise refine.RefineError("the model wrote no caption")
        # One that still leaves somebody out is kept: the checks say so on the file.
        captions.append([["whole", _sentence(text)], *heard])
    return {"parts": captions[0], **({"shorter": captions[1:]} if captions[1:] else {}), **done, **({"fixed": before["fixed"]} if right else {})}


# ---- what still holds --------------------------------------------------------


def stale(doc, file, model, facts):
    """Whether a caption Stagehand wrote was written from something else than
    what stands now. One by hand never is: it is the person's."""
    caption = file["captions"].get(model)
    if not caption or caption["by"] != "stagehand":
        return False
    if file["kind"] == "audio" and not heard_in(file, facts):
        return False
    if len(caption.get("shorter") or []) < len(SHORTER[doc["lengths"].get(model, "one")]):
        return True
    return caption.get("from") != fingerprint(basis(doc, file, model, facts))
