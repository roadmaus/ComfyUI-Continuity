"""The words of a character swap that a vision model writes.

Two questions, both about pictures. *Who was clicked* is one phrase that fits
one person in the frame (`who`), and *who takes their place* is a gender and a
list of what is visible of them, head to foot (`looks`), which is the shape the
swap LoRA's `{details}` slot was trained on.

The second is not the cast card's Refine (`castdescribe`). That one is asked to
decide what a description leaves open, so that a member without a picture is
the same somebody in every shot. Here there is always a picture, and a coat
made up for somebody seen to the shoulders would be put on them.

Pure: no ComfyUI, no disk beyond the prompt files. `routes/swap.py` brings the
backend and the pictures.
"""

import os
import re

from .families import refine

_PROMPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "swap")
_read = {}

REPLY_TOKENS = 1024
MOST_WORDS = 12
MOST_LOOKS = 30
LONGEST_LOOK = 160
GENDERS = ("female", "male", "person")

WHO_SCHEMA = {
    "type": "object",
    "properties": {"who": {"type": "string"}},
    "required": ["who"],
}
LOOKS_SCHEMA = {
    "type": "object",
    "properties": {
        "gender": {"type": "string", "enum": list(GENDERS)},
        "looks": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["gender", "looks"],
}


def system(name):
    """One of the two prompt files, read once."""
    if name not in _read:
        with open(os.path.join(_PROMPTS, f"{name}.txt"), encoding="utf-8") as handle:
            _read[name] = handle.read().strip()
    return _read[name]


def _phrase(text):
    return re.sub(r"[<>{}]", "", " ".join(str(text).split())).strip(" .,;\"'")


def read_who(content):
    """The reply -> the phrase. Starts with "the", twelve words at most."""
    said = refine.json_object(content).get("who")
    phrase = _phrase(said) if isinstance(said, str) else ""
    if not phrase:
        raise refine.RefineError("the model did not say who that is")
    phrase = "the " + re.sub(r"^(the|an?)\s+", "", phrase, flags=re.IGNORECASE)
    return " ".join(phrase.split()[:MOST_WORDS])


def read_looks(content):
    """The reply -> `{"gender", "looks"}`. An unknown gender is "person"."""
    reply = refine.json_object(content)
    gender = str(reply.get("gender") or "").strip().lower()
    out, seen = [], set()
    for item in reply.get("looks") if isinstance(reply.get("looks"), list) else []:
        phrase = _phrase(item) if isinstance(item, str) else ""
        # The gender has its own field and leads the sentence; said twice it
        # reads "Male, male".
        if not phrase or phrase.lower() in seen or phrase.lower() in GENDERS:
            continue
        seen.add(phrase.lower())
        out.append(phrase[:LONGEST_LOOK])
        if len(out) == MOST_LOOKS:
            break
    if not out:
        raise refine.RefineError("the model wrote nothing about how they look")
    return {"gender": gender if gender in GENDERS else "person", "looks": out}


def who(ask, frame, close):
    """The phrase for the outlined person. `ask(system, message, pictures)` is
    the backend; the pictures are in the form it takes."""
    return read_who(ask(system("who"), "Which person has the orange line around them?",
                        [frame, close]))


def looks(ask, picture, written=()):
    """What is visible of the person in `picture`."""
    kept = [phrase for phrase in map(_phrase, written) if phrase]
    message = "\n".join(["WRITTEN ALREADY", *(f"  {row}" for row in kept or ["nothing"]), "",
                         "Describe the person in the picture, as the reply above."])
    return read_looks(ask(system("looks"), message, [picture]))
