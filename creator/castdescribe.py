"""The cast card's Refine: a member's few words in, the rest of how they look out.

A member nobody has a picture of is known to a model by words alone, and the
words people type are a line: "a 60 year old bearded lighthouse keeper". Every
render then decides the beard's colour, the coat and the build for itself, and
decides them differently on every seed and in every shot. Refine decides them
once, on the card, where the person can read and change each one, and the
decision is stored with the member — so a still on a model with no reference
input and the tenth shot of a film are given the same words.

**Rows, not a paragraph.** The answer lands in the card's feature rows
(`state.landLooks`), the shape the member was already being written in: the
seeded attribute rows (face, hair, build, clothing for a person) are filled
where they are empty, and whatever else is said comes in as rows of its own.
One thing to a row is what lets somebody keep the beard and change the coat,
and it is what H3's definitions and every caption family read
(`subjects.appearance`).

**What the person wrote stands.** A row with words in it that Refine did not
write is shown to the model as written and is never handed back; the model is
told not to contradict or repeat it. A row Refine wrote before is marked
(`guessed`) until somebody types in it, and pressing Refine again writes those
afresh rather than piling a second guess on top of the first.

**Shaped for the floor.** One small object (`{"looks": [...]}`), one worked
example in a prompt file read once, and what varies in the message in a fixed
order that ends on the instruction — the director's bargain
(`director_calls`), for the reason it gives: a small model holding one
question gets it right.

Pure: no ComfyUI, no disk beyond the prompt file. The route
(`routes/cast.py`) brings the backend and the pictures.
"""

import os

from .families import refine

_PROMPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "cast", "describe.txt")
_read = {}

# What the reply may hold: enough for a person head to foot, not a page.
MOST_LOOKS = 16
LONGEST_LOOK = 240
# The pictures of them a message carries. A face, a full figure and the coat
# say what there is to say; more is context spent on the same person.
MOST_PICTURES = 3
# A reply is a dozen short phrases. The budget where a request names none:
# the card sends the refiner's own reply length, because the error a cut-off
# reply raises tells the person to raise exactly that setting, and a budget
# of our own would make the advice a lie.
REPLY_TOKENS = 1024

TAKES = ("person", "object", "scene", "style")
_WHAT = {"person": "a person", "object": "an object", "scene": "a place", "style": "a style"}

SCHEMA = {
    "type": "object",
    "properties": {"looks": {"type": "array", "items": {"type": "string"}}},
    "required": ["looks"],
}


def system():
    """The prompt, read once."""
    if "text" not in _read:
        with open(_PROMPT, encoding="utf-8") as handle:
            _read["text"] = handle.read().strip()
    return _read["text"]


def _rows(member):
    """The card's rows as the message tells them -> `(written, to_fill)`.

    `written` is every row somebody typed into, as "attr: words" or "words";
    `to_fill` the seeded attributes still empty, and those only Refine has
    written so far. A free row Refine wrote is in neither: it is what is
    being written again.
    """
    written, to_fill = [], []
    for row in member.get("features") or []:
        if isinstance(row, str):
            row = {"is": row}
        if not isinstance(row, dict):
            continue
        attr = str(row.get("attr") or "").strip()
        said = str(row.get("is") or "").strip()
        guessed = row.get("guessed") is True
        if said and not guessed:
            # A change the target makes is a fact about one render, not about
            # who they are: it is the reference's own feature that is said here.
            written.append(f"{attr}: {said}" if attr else said)
        elif attr:
            to_fill.append(attr)
    return written, to_fill


def message(member, pictures=0):
    """The user message for one member -> str.

    `member` is the blob's subject (`handle`, `takes`, `description`,
    `features`); `pictures` how many pictures of them ride with it.
    Raises `refine.RefineError` where there is nothing to go on, which is a
    sentence for the card rather than a model asked to invent somebody.
    """
    handle = str(member.get("handle") or "").strip()
    takes = member.get("takes") if member.get("takes") in TAKES else "person"
    description = str(member.get("description") or "").strip().rstrip(".")
    written, to_fill = _rows(member)
    if not description and not written and not pictures:
        raise refine.RefineError(
            f"say who @{handle} is first: a few words in their description are "
            f"enough to refine from")
    lines = ["WHO", f"@{handle}, {_WHAT[takes]}" + (f": {description}" if description else "")]
    if pictures:
        lines.append("")
        lines.append("PICTURES")
        lines.append("One picture of them is attached." if pictures == 1
                     else f"{pictures} pictures of them are attached.")
    lines += ["", "WRITTEN ALREADY"]
    lines += [f"  {row}" for row in written] or ["  nothing"]
    lines += ["", "ROWS TO FILL"]
    lines.append(f"  {', '.join(to_fill)}" if to_fill else "  none")
    lines += ["", "Write what is still missing about how they look, as the reply above."]
    return "\n".join(lines)


def read(content):
    """The model's reply -> the phrases, tidied. Raises `refine.RefineError`.

    Tolerant of the transport (a fence, a preamble: `refine.json_object`) and
    of the small slips a model makes in a list — a trailing full stop, an
    empty entry, the same phrase twice. Strict about the one thing that
    matters: a reply with no phrase in it is not an answer.
    """
    looks = refine.json_object(content).get("looks")
    if not isinstance(looks, list):
        raise refine.RefineError("the model answered without a list of looks")
    out, seen = [], set()
    for item in looks:
        if not isinstance(item, str):
            continue
        phrase = " ".join(item.split()).strip().rstrip(".").strip()
        if not phrase or phrase.lower() in seen:
            continue
        seen.add(phrase.lower())
        out.append(phrase[:LONGEST_LOOK])
        if len(out) == MOST_LOOKS:
            break
    if not out:
        raise refine.RefineError("the model wrote nothing about how they look")
    return out


def describe(member, ask, pictures=()):
    """One Refine -> the phrases. `ask(system, message, pictures)` is the
    backend, bound by the route; `pictures` are already in the form it takes."""
    pictures = list(pictures)[:MOST_PICTURES]
    return read(ask(system(), message(member, len(pictures)), pictures))
