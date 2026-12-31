"""The words of a character swap: which person goes, and who comes.

**Which person** needs no language model. SAM 3 says where the people in the
frame are, so the one who was clicked is the person on the left, or the second
from the right (`place`). With nobody else in the frame there is nothing to say.

**Who comes** is in their picture, and the render reads that by itself. Putting
them into words as well is what the LoRA's author does and can bring the
likeness closer, so the bench offers it (`looks`) and never waits for it. The
answer is a plain line of attributes: a local model is not held to a schema, and
asking it for JSON only added a way to fail.

Pure: no ComfyUI, no disk beyond the prompt file.
"""

import os
import re

from .families import refine

_PROMPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "swap", "looks.txt")
_read = {}

REPLY_TOKENS = 512
MOST_LOOKS = 40
LONGEST_LOOK = 160
_GENDER = {"female": "female", "woman": "female", "girl": "female", "lady": "female",
           "male": "male", "man": "male", "boy": "male"}

# Somebody this much shorter than the person clicked is a passer-by at the back,
# not who a reader of "the person on the left" would look at.
BYSTANDER = 0.35
_ORDER = ("", "second ", "third ", "fourth ", "fifth ")


def _overlap(a, b):
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0.0
    shared = width * height
    area = lambda box: (box[2] - box[0]) * (box[3] - box[1])
    return shared / min(area(a), area(b))


def place(picked, people, width):
    """Where the picked person is among `people` -> a phrase, or "" when they
    are the only one. Boxes are `(left, top, right, bottom)`."""
    tall = picked[3] - picked[1]
    middle = lambda box: (box[0] + box[2]) / 2
    # The detector's box for the person who was clicked is not somebody else.
    # Two people can overlap a lot, so it is the one that fits best and no more.
    fits = [_overlap(picked, box) for box in people]
    same = fits.index(max(fits)) if fits and max(fits) > 0.5 else None
    others = [box for at, box in enumerate(people)
              if at != same and box[3] - box[1] >= tall * BYSTANDER]
    if not others:
        return ""
    if len(others) == 1 and abs(middle(others[0]) - middle(picked)) < width * 0.05:
        # One behind the other: the nearer one stands lower in the frame.
        return "the person in front" if picked[3] >= others[0][3] else "the person at the back"
    left = sum(middle(box) < middle(picked) for box in others)
    right = len(others) - left
    if len(others) == 2 and left == 1:
        return "the person in the middle"
    if left <= right:
        return f"the {_ORDER[left]}person from the left" if left else "the person on the left"
    return f"the {_ORDER[min(right, 4)]}person from the right" if right else "the person on the right"


def system():
    """The prompt, read once."""
    if "text" not in _read:
        with open(_PROMPT, encoding="utf-8") as handle:
            _read["text"] = handle.read().strip()
    return _read["text"]


def read_looks(content):
    """The reply -> `{"gender", "looks"}`, whatever it is wrapped in.

    Commas and line breaks separate, and everything around a phrase goes:
    bullets, quotes, brackets, a label in front. So a model that answers with a
    list, or with JSON after all, has answered.
    """
    text = refine.THINK_RE.sub("", str(content or ""))
    text = re.sub(r"```\w*", "", text)
    gender, out, seen = "person", [], set()
    for part in re.split(r"[,;\n]+", text):
        phrase = re.sub(r"[<>{}\[\]\"*]", " ", part)
        phrase = re.sub(r"^\s*(?:[-•]|\d+[.)])\s*", "", phrase)
        phrase = re.sub(r"^\s*[A-Za-z][\w /-]{0,24}:\s*", "", phrase)
        phrase = " ".join(phrase.split()).strip(" .'")
        if phrase.lower() in _GENDER:
            gender = _GENDER[phrase.lower()]
        elif phrase and phrase.lower() not in seen:
            seen.add(phrase.lower())
            out.append(phrase[:LONGEST_LOOK])
    if not out:
        raise refine.RefineError("the model's answer was empty. Try again, or type the words.")
    return {"gender": gender, "looks": out[:MOST_LOOKS]}


def looks(ask, picture):
    """What is visible of the person in `picture`. `ask(system, message,
    pictures)` is the backend; the picture is in the form it takes."""
    return read_looks(ask(system(), "Describe the person in the picture.", [picture]))
