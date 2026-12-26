"""One caption, for one file and one model, written from the facts.

Spec: `specs/dataset-bench-spec.md`, §6.4 and §8. No picture goes out from
here: what is in the file was seen once (`dataset_look`), and this puts it into
the words one model wants.

**`basis` is everything a caption depends on**, and its hash is stored with the
caption as `from`. When the hash of today's basis is another one the caption is
stale. What is left out of it is as deliberate as what is in: trigger words,
names and classes are filled in when a caption is rendered, so changing one
makes nothing stale, and neither does marking a caption as a good example.

**A part that was put right stays right.** Correcting a caption leaves the facts
as they were, and the next rewrite would bring the mistake back. So the caption
carries the corrected words (`fixed`), the writer is told them after the facts,
and they go along to the caption that replaces it. They are not in the basis:
the caption that has them is right already, and nothing is stale for it.

**The reply is parts by name** (`{"part", "text"}`), because a server can hold a
model to that shape and cannot hold it to a pair. It is stored as pairs. What a
small model gets wrong about spaces, commas and full stops is put right here, and
so is a name written where its token belongs. A token of somebody who is not in
the file is a question asked once more with the reason.

**Nothing in a prompt can pass for a fact.** The prompts had a worked example at
first, and a 2B model dressed everybody in its grey suit. They show the shape of
a reply and no words that could end up in one, and the name of a subject is told
only where a rule or a note uses it.
"""

import hashlib
import json
import re

from . import dataset
from .dataset_look import heard as heard_in, noted, prompt
from .families import refine

TOKENS = 2500
EXAMPLES = 3
SHORTER = {"one": (), "two": ("short",), "three": ("medium", "short")}
_LENGTHS = {"medium": "medium: only who, does, wears and where, in one or two sentences",
            "short": "short: one line, who and what they do"}
# A picture model never hears about these.
_HEARD_PARTS = ("sound", "words")
# These say something new rather than going on with the sentence before.
_APART = ("cam", "light", "look", "sound")


def takes_sound(model):
    return "audio" in dataset.MODEL_TABLE[model]["takes"]


def still_time(file, facts):
    """Where in a clip the still that stands for it is: the document's choice,
    or the one made when it was looked at."""
    chosen = file.get("still") or (facts or {}).get("still") or {}
    return chosen.get("at")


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
    """What is heard as the writer is told it: a voice goes by the token of
    somebody who is in the file, or by none. A recording of one person is that
    person's. Whether the listener was sure is for the person, not the caption.
    A time that has been through the browser comes back as 0 where it was 0.0,
    and is the same time: every one is a float here."""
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
    """What a caption says something about -> plain data."""
    seen = dict((facts or {}).get("seen") or {})
    clip, moving = file["kind"] == "video", takes_sound(model)
    if doc["teaches"] == "style":
        seen.pop("look", None)
    out = {"for": model, "teaches": doc["teaches"], "kind": file["kind"], "who": dataset.who_in(doc, file),
           "rules": {part: rule for part, rule in doc["rules"].items() if moving or part not in _HEARD_PARTS},
           "notes": _notes(doc, file)}
    looks = {one["id"]: one["traits"] for one in doc["subjects"] if one["id"] in out["who"] and one.get("traits")}
    if looks and doc["teaches"] == "people":
        # Left out where there are none, so that a set from before has the hash it had.
        out["traits"] = looks
    if clip and not moving:
        # One still stands for the clip. What people look like holds for it;
        # what they do, and where they are by then, is the still's own.
        out["still"] = facts["still"]["shows"]
        seen.pop("happens", None)
        seen.pop("cuts", None)
        seen["people"] = [{key: row[key] for key in ("subject", "looks", "hair", "wears") if key in row} for row in seen["people"]]
        seen["camera"] = {key: value for key, value in seen["camera"].items() if key == "angle"}
    elif moving and not file["mute"]:
        heard = heard_in(file, facts)
        if heard:
            out["heard"] = _whose(heard, out["who"], file["kind"] == "audio")
    if file["kind"] != "audio":
        seen.pop("unsure", None)
        out["seen"] = seen
    return out


def fingerprint(basis_):
    return hashlib.sha256(json.dumps(basis_, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


# ---- the request -------------------------------------------------------------


def _told(value, names):
    """Facts as lines a small model can read, without the fields that are empty."""
    out = []
    for key, held in value.items():
        if held in ("", [], {}, None):
            continue
        name = names.get(key, key)
        if isinstance(held, dict):
            held = "; ".join(f"{names.get(k, k)}: {v}" for k, v in held.items() if v not in ("", [], None))
            if not held:
                continue
        elif isinstance(held, list):
            rows = [("; ".join(f"{names.get(k, k)}: {json.dumps(v) if isinstance(v, list) else v}"
                               for k, v in row.items() if v not in ("", [], None))
                     if isinstance(row, dict) else str(row)) for row in held]
            out.append(f"{name}:")
            out += [f"- {row}" for row in rows if row]
            continue
        out.append(f"{name}: {held}")
    return out


_NAMES = {"what": "what happens", "at": "at second", "text": "writing", "on": "written on", "look": "medium and look",
          "mouth_moves": "mouth moves, seconds", "subject": "token", "who": "spoken by"}


def _as_objects(parts):
    return [{"part": part, "text": text} for part, text in parts]


def examples(doc, file, model):
    """Up to three captions somebody marked as good, the same kind of file first."""
    good = [other for other in doc["files"] if other["approved"] and not other["out"] and other["id"] != file["id"] and dataset.caption_of(other, model)]
    good.sort(key=lambda other: other["kind"] != file["kind"])
    return [other["captions"][model]["parts"] for other in good[:EXAMPLES]]


def message(doc, file, held, shorter=(), now=None, asked="", right=None):
    """The user's half of the request. `held` is the file's `basis`, `right`
    what `corrected` gives."""
    subjects = {one["id"]: one for one in doc["subjects"]}
    who = [subjects[ident] for ident in held["who"]]
    lines = []
    if held["rules"]:
        lines += ["THE SET'S RULES", *(f"- {part}: {rule}" for part, rule in held["rules"].items()), ""]
    for at, parts in enumerate(examples(doc, file, held["for"]), 1):
        lines += [f"A GOOD CAPTION FROM THIS SET ({at}). Its wording and order are the example, not what it says or its tokens.",
                  json.dumps({"parts": _as_objects(parts)}, ensure_ascii=False), ""]
    lines.append("THE FILE")
    lines.append({"image": "A picture.", "video": "One still of a clip." if "still" in held else "A clip.", "audio": "A recording."}[file["kind"]])
    if doc["teaches"] == "people":
        spoken = " ".join([*held["rules"].values(), *held["notes"], asked])
        for one in who:
            named = one["name"] and re.search(rf"(?<!\w){re.escape(one['name'])}(?!\w)", spoken)
            lines.append(f"In it: {{{one['id']}}}" + (f", a {one['class']}." if one["class"] else ".")
                         + (f" {one['name']} means {{{one['id']}}}." if named else ""))
        lines += [f"What {{{ident}}} always looks like, as far as it can be seen here: {looks}." for ident, looks in held.get("traits", {}).items()]
        if not who:
            lines.append("Nobody in it has a token. Use none.")
    elif who:
        lines.append(f"The set's token: {{{who[0]['id']}}}")
    if "still" in held:
        lines += ["", "WHAT IS SEEN IN THE STILL", held["still"], "",
                  "MORE ABOUT THE SAME THINGS, from the whole clip. Where it disagrees with the still, the still is right."]
    elif "seen" in held:
        lines += ["", "WHAT IS SEEN"]
    if "seen" in held:
        seen = {**held["seen"], "people": [{**row, "subject": f"{{{row['subject']}}}" if row["subject"] in held["who"] else "none"}
                                           for row in held["seen"]["people"]]}
        lines += _told(seen, _NAMES)
    if "heard" in held:
        lines += ["", "WHAT IS HEARD", *_told(held["heard"], _NAMES)]
    if held["notes"]:
        lines += ["", "WHAT THE PERSON SAYS ABOUT IT", *(f"- {note}" for note in held["notes"])]
    if right:
        lines += ["", "PUT RIGHT BY SOMEBODY WHO LOOKED AT THE FILE. Where anything above says otherwise, this is so:",
                  *(f"- {part}: {words or 'nothing is said about it'}" for part, words in right.items())]
    if now:
        lines += ["", "THE CAPTION AS IT STANDS", json.dumps({"parts": _as_objects(now)}, ensure_ascii=False)]
    if asked:
        lines += ["", "CHANGE IT LIKE THIS, and leave the rest as it is", asked]
    lines.append("")
    if shorter:
        lines.append(f"Write the caption in full as parts. Then write it {len(shorter)} more time{'s' if len(shorter) > 1 else ''}, "
                     "shorter, in shorter, a list of such lists of parts, in this order: "
                     + "; ".join(_LENGTHS[one] for one in shorter) + ".")
    else:
        lines.append("Write the caption.")
    if doc["teaches"] == "people" and who:
        # Said last as well: a small model copies "a man with ..." out of the notes.
        lines.append("It calls " + " and ".join(f"the {one['class'] or 'person'} {{{one['id']}}}" for one in who) + ", in the part who.")
    return "\n".join(lines)


def schema(model, shorter=()):
    names = [part for part in dataset.PARTS if takes_sound(model) or part not in _HEARD_PARTS]
    parts = {"type": "array", "minItems": 1, "maxItems": 20,
             "items": {"type": "object", "required": ["part", "text"],
                       "properties": {"part": {"type": "string", "enum": names}, "text": {"type": "string"}}}}
    fields = {"parts": parts}
    if shorter:
        fields["shorter"] = {"type": "array", "minItems": len(shorter), "maxItems": len(shorter), "items": parts}
    return {"type": "object", "properties": fields, "required": list(fields)}


# ---- the reply ---------------------------------------------------------------


def joined(rows):
    """Parts from a reply as they are stored: one space between words, none
    before a comma, no full stop twice, and one at the end."""
    out, before = [], ""
    for part, text in rows:
        text = re.sub(r"\s+", " ", text)
        text = re.sub(r" ([,.;:!?])(?!\.)", r"\1", text)
        text = re.sub(r"(?<!\.)\.\.(?!\.)", ".", text)
        if part in _APART and before.strip() and before.rstrip()[-1] not in ".,;:!?" and text.strip() and text.strip()[0] not in ".,;:!?":
            text = f"{'.' if text.strip()[0].isupper() else ','} {text.strip()}"
        elif before.strip() and re.match(r"[\w{]", text) and re.search(r"[\w}]$", before):
            # Written as a list and not as one sentence: neither side left room.
            text = f", {text}"
        if not before:
            text = text.lstrip()
        elif before.endswith(" "):
            text = text.lstrip()
        elif text and text[0] not in " ,.;:!?)”’'":
            text = f" {text}"
        if out and text[:1] and text[0] in ",.;:!?":
            before = out[-1][1] = before.rstrip()
            if before[-1:] in (".", ",") and text[0] in ".,":
                text = text[1:]
        if text.strip():
            out.append([part, text])
            before = text
    if out:
        out[-1][1] = re.sub(r"[\s,;:]+$", "", out[-1][1])
        if out[-1][1][-1:] not in ('.', '!', '?', '"', "”"):
            out[-1][1] += "."
    return out


def _tokened(parts, subjects):
    """A name written out, turned into the token it stands for."""
    for subject in subjects:
        if subject["name"]:
            name = re.compile(rf"(?<!\w){re.escape(subject['name'])}(?!\w)")
            parts = [[part, name.sub(f"{{{subject['id']}}}", text)] for part, text in parts]
    return parts


def _rows(value, sounds):
    rows = []
    for item in value if isinstance(value, list) else []:
        if isinstance(item, dict):
            item = (item.get("part"), item.get("text"))
        if not isinstance(item, (list, tuple)) or len(item) != 2 or not isinstance(item[1], str):
            raise ValueError("every part is an object with part and text")
        if item[0] not in dataset.PARTS:
            raise ValueError(f"there is no part called {item[0]!r}")
        if sounds or item[0] not in _HEARD_PARTS:
            rows.append(item)
    return rows


def read(reply, doc, held, shorter=()):
    """The reply -> `{parts, shorter?}`. Raises `ValueError` with a reason the
    model can act on."""
    try:
        data = refine.json_object(reply)
    except refine.RefineError as problem:
        raise ValueError(str(problem)) from None
    # A sound part with nothing heard is made up, whatever the model says.
    sounds = "heard" in held
    captions = [joined(_rows(data.get("parts"), sounds))]
    rest = data.get("shorter") if isinstance(data.get("shorter"), list) else []
    captions += [joined(_rows(one, sounds)) for one in rest[:len(shorter)]]
    if len(captions) != 1 + len(shorter):
        raise ValueError(f"shorter has to hold {len(shorter)} captions")
    if doc["teaches"] == "people":
        captions = [_tokened(parts, [one for one in doc["subjects"] if one["id"] in held["who"]]) for parts in captions]
    for parts in captions:
        text = "".join(words for _, words in parts)
        if not text.strip(" ."):
            raise ValueError("a caption is empty")
        if "..." in text or "…" in text:
            raise ValueError("the dots of the shape were copied: write what the notes say in their place")
        used = set(dataset.tokens(text))
        wrong = sorted(used - set(held["who"]))
        if wrong or re.search(r"\{(?!s[0-9a-z]+\})", text):
            raise ValueError("the caption uses a token that is not in this file"
                             + (f": {', '.join('{' + one + '}' for one in wrong)}" if wrong else ""))
        for ident in held["who"]:
            if ident not in used:
                raise ValueError(f"the caption does not use the token {{{ident}}}, which is in the file")
    return {"parts": captions[0], **({"shorter": captions[1:]} if shorter else {})}


def write(doc, file, model, facts, ask, asked=""):
    """One caption, as it is stored. `ask(system, content, schema, tokens)` is
    the backend. Raises `refine.RefineError` when the second reply is no good
    either."""
    held = basis(doc, file, model, facts)
    shorter = SHORTER[doc["lengths"].get(model, "one")]
    system = "\n\n".join(prompt(name) for name in ("write.txt", f"models/{model}.md", f"teaches/{doc['teaches']}.md"))
    now = (file["captions"].get(model) or {}).get("parts") if asked else None
    right = corrected(file, model, facts)
    words = message(doc, file, held, shorter, now, asked, right)
    shape, tokens = schema(model, shorter), TOKENS * (1 + len(shorter))
    wrong = ""
    for _ in range(2):
        content = words + (f"\n\nYour last answer could not be used: {wrong}. Write it again." if wrong else "")
        reply = ask(system, [{"type": "text", "text": content}], shape, tokens)
        try:
            return {**read(reply, doc, held, shorter), "by": "stagehand", "from": fingerprint(held),
                    **({"fixed": file["captions"][model]["fixed"]} if right else {})}
        except ValueError as problem:
            wrong = str(problem)
    raise refine.RefineError(f"the model's caption could not be used: {wrong}")


# ---- what somebody always looks like ------------------------------------------

_TRAITS = ("age", "build", "skin", "hair", "facial_hair", "face")
TRAIT_TOKENS = 600
# Below this many files there is nothing to settle, and more than this many
# say the same again.
FEWEST, MOST = 3, 40


def described(doc, facts, ident):
    """How somebody was described in each file they were seen in, the files
    spread over the set where there are many."""
    rows = []
    for file in doc["files"]:
        if ident in dataset.who_in(doc, file):
            for row in ((facts.get(file["id"]) or {}).get("seen") or {}).get("people", []):
                said = "; ".join(filter(None, (row.get("looks"), row.get("hair")))) if row.get("subject") == ident else ""
                if said:
                    rows.append(said)
    return rows if len(rows) <= MOST else [rows[at * len(rows) // MOST] for at in range(MOST)]


def settle(doc, subject, facts, ask):
    """One description of somebody for every caption, out of all that was seen
    of them -> a line, "" where the files say nothing they agree on."""
    rows = described(doc, facts, subject["id"])
    if len(rows) < FEWEST:
        raise ValueError(f"somebody has to be seen in {FEWEST} files before it can be said what they always look like")
    words = (f"The {subject['class']}" if subject["class"] else "The person") + ", in " + f"{len(rows)} files:\n" + "\n".join(f"- {row}" for row in rows)
    shape = {"type": "object", "properties": {name: {"type": "string"} for name in _TRAITS}, "required": list(_TRAITS)}
    data = refine.json_object(ask(prompt("traits.txt"), [{"type": "text", "text": words}], shape, TRAIT_TOKENS))
    said = [" ".join(data[name].split()).rstrip(".,;") for name in _TRAITS if isinstance(data.get(name), str)]
    return ", ".join(one for one in said if one)[:dataset.RULE_MAX]


# ---- what still holds --------------------------------------------------------


def stale(doc, file, model, facts):
    """Whether a caption Stagehand wrote was written from something else than
    what stands now. One by hand never is: it is the person's."""
    caption = file["captions"].get(model)
    if not caption or caption["by"] != "stagehand":
        return False
    if not (heard_in(file, facts) if file["kind"] == "audio" else (facts or {}).get("seen")):
        return False
    if file["kind"] == "video" and not takes_sound(model):
        if not facts.get("still") or still_time(file, facts) != facts["still"]["at"]:
            return True
    if len(caption.get("shorter") or []) < len(SHORTER[doc["lengths"].get(model, "one")]):
        return True
    return caption.get("from") != fingerprint(basis(doc, file, model, facts))

