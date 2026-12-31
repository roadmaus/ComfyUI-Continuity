"""The character swap: which LoRA, what it is told, and what it runs on.

A clip goes in, one person in it is replaced by somebody from a picture, and the
same clip comes back with the same moves. Published LoRAs do the work; each one
this pack knows how to drive is a row in `RECIPES`: the author's template, how
the clip is fed, its companion distill, its sampler row. Another LoRA is another
row. `specs/continuity-swap-bench-spec.md` is the whole design.

The numbers are the author's, read out of their published workflow, and are not
guessed: a value a new recipe does not have yet is marked `PHASE_0`, `pending`
lists those, and the route refuses to queue while there is one.
`tools/swap_phase0.py` holds a recipe against its author's graph.

No torch, no ComfyUI: `swappass.py` builds the graph.
"""

import re

from . import guidelora


class _Phase0:
    """A value the phase 0 measurements have to supply. Falsy, and says so."""

    def __bool__(self):
        return False

    def __repr__(self):
        return "PHASE_0"


PHASE_0 = _Phase0()

# The clip pinned at frame 0 as an aligned guide, which is how `guidepass.py`
# feeds one. Akatz Labs' LoRA takes the clip as <Video 1> instead and would be
# a second value here.
FEEDS_GUIDE = "guide"

# The author's, copied byte for byte from `docs/character-swap.md` (v1.1) in
# the repository `source` names, double spaces included: the page asks for it
# to be used as it is, on one line. `tests/test_swap.py` pins its hash.
BFS_V1_1 = (
    "body_swap: subject_definitions: <Subject 1> is the {details} shown in <Picture 1>, "
    "whose identity, face, head, hair or fur, skin, body shape, proportions and clothing "
    "define the character in the target video. The guide video provides the scene and the "
    "performance: its background, environment, lighting, camera, framing, body pose, hand "
    "and arm movement, head rotation, gaze direction, lip movement and facial expression, "
    "frame by frame; only the main subject of the guide video is replaced: its face, hair, "
    "body and clothing become <Subject 1>.  summary: [video generation + reference] Replace "
    "the guide subject with <Subject 1>, keeping the scene, camera and the complete motion "
    "and performance of the guide video.  detailed_description: [Shot 1] <Subject 1> takes "
    "the exact place of the guide subject and moves with the same timing, body pose, "
    "gestures, head motion, gaze, speech and facial expressions, while keeping the complete "
    "identity from <Picture 1>: facial structure, hair or fur, skin, body shape and clothing "
    "stay stable in every frame. The background, lighting, colors and camera of the guide "
    "video are preserved. Prevent identity drift, clothing changes, texture crawling and "
    "flicker."
)

# Naming one of several people. The author's page only says to do it; their
# Shot Planner workflow has the words, in a second prompt ("Target e Ref
# Details") that says who in all three places the first says "the main subject"
# or "the guide subject". These are those three changes, as (template, targeted).
BFS_V1_1_TARGET = (
    ("only the main subject of the guide video is replaced: its face",
     "only {who} is replaced: their face"),
    ("Replace the guide subject with", "Replace {who} in the guide video with"),
    ("takes the exact place of the guide subject", "takes the exact place of {who}"),
)

# And without a picture: somebody who is a LoRA, or only words. The LoRA was
# trained with one, so this is the template with what cites it taken out and
# nothing put in its place.
BFS_V1_1_UNPICTURED = (
    (" shown in <Picture 1>, whose", ", whose"),
    ("the complete identity from <Picture 1>:", "their complete identity:"),
)

RECIPES = [{
    "key": "bfs_v1_1",
    "label": "Character Swap v1.1",
    "match": r"character_swap_v1\.1.*ref2va",
    "file": "minimax_h3_character_swap_v1.1_ref2va_fro.safetensors",
    "source": "Alissonerdx/Minimax-H3-ComfyUI",
    "feeds": FEEDS_GUIDE,
    "distill": r"dmd.*ref2va.*8step.*turbo",
    "distill_strength": 1.0,       # the author's Shot Planner workflow
    "strength": 1.0,               # the author's page
    "row": {                       # that workflow too
        "steps": 8,
        "cfg": 1.0,
        "sampler_name": "euler",
        "scheduler": "simple",
        "shift_video": 12.0,
        "shift_audio": 3.0,
    },
    "template": BFS_V1_1,
    "target": BFS_V1_1_TARGET,
    "unpictured": BFS_V1_1_UNPICTURED,
}]


class SwapError(ValueError):
    """A swap that cannot be built as asked."""


def pending(recipe, who=""):
    """The values this recipe still needs, as dotted names. How one person is
    named is only one of them when a phrase is used."""
    out = [f"row.{key}" for key, value in recipe["row"].items() if value is PHASE_0]
    if recipe["distill_strength"] is PHASE_0:
        out.append("distill_strength")
    if _plain(who) and recipe["target"] is PHASE_0:
        out.append("target")
    return out


def _find(pattern, installed):
    wanted = re.compile(pattern, re.IGNORECASE)
    for name in installed or ():
        if wanted.search(re.split(r"[/\\]", str(name))[-1]):
            return str(name)
    return ""


def pick(installed, key=""):
    """-> `(recipe, file)` for the swap LoRA in models/loras: the recipe asked
    for, or the first one installed. Refused when there is none."""
    rows = [row for row in RECIPES if row["key"] == key] if key else RECIPES
    if not rows:
        raise SwapError(f"there is no swap recipe called {key!r}. "
                        f"There is: {', '.join(row['key'] for row in RECIPES)}.")
    for recipe in rows:
        found = _find(recipe["match"], installed)
        if found:
            return recipe, found
    raise SwapError(f"{rows[0]['label']} is not in models/loras. "
                    f"It is published at huggingface.co/{rows[0]['source']}.")


def distill(recipe, installed):
    """The distill the swap wears -> `{"name", "strength", "fallback"}`.

    The recipe's own file. Without it the one the guide pass wears stands in, at
    that pass's strength, and `fallback` is there for the bench to say so.
    """
    own = _find(recipe["distill"], installed)
    if own:
        return {"name": own, "strength": recipe["distill_strength"], "fallback": False}
    other = guidelora.pick_distill(installed)
    if other:
        return {"name": other, "strength": guidelora.DISTILL_STRENGTH, "fallback": True}
    raise SwapError("the swap needs its 8-step distill, "
                    "minimax_h3_dmd_ref2va_8step_turbo_pruned, in models/loras. "
                    f"The workflows at huggingface.co/{recipe['source']} link to it.")


def _plain(text):
    """Typed or model-written words, safe to put in a template: one line, and
    nothing that reads as a tag or a slot."""
    text = re.sub(r"[<>{}]", "", text if isinstance(text, str) else "")
    return " ".join(text.split())


def compose(recipe, details, who="", pictured=True):
    """The prompt: the template with `details` in its slot, and with `who` named
    in place of its main subject where there is one.

    With a picture the details may be empty, because the picture says it. The
    slot then holds the one word the sentence needs. Without one they are all
    there is to say who this is.
    """
    details = _plain(details).rstrip(" .,;")
    if not details:
        if not pictured:
            raise SwapError("without a picture or a LoRA, the swap needs a description "
                            "of who takes their place.")
        details = "Person"
    prompt = recipe["template"]
    if not pictured:
        for theirs, plain in recipe["unpictured"]:
            prompt = prompt.replace(theirs, plain, 1)
    who = _plain(who).rstrip(" .,;")
    if who:
        if recipe["target"] is PHASE_0:
            raise SwapError("how this recipe names one person in the clip is not known yet. "
                            "Leave the phrase out to replace the main subject.")
        for theirs, targeted in recipe["target"]:
            prompt = prompt.replace(theirs, targeted.replace("{who}", who), 1)
    return prompt.replace("{details}", details, 1)
