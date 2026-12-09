"""Ideogram 4.6's prompt: prose wrapped into the schema it was trained on,
pasted captions of either schema kept and reordered, and the magic prompt's
seed held still across a reseed.

    python3 tests/test_ideogram46_caption.py
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import layout  # noqa: E402
from harness import FAILURES, check  # noqa: E402

_pkg = layout.load("compile_image", "ideogram4_magic", "ideogram4_still",
                   "ideogram46_caption", "ideogram46_still")
cap, st, v4 = _pkg.ideogram46_caption, _pkg.ideogram46_still, _pkg.ideogram4_still

# ---- prose ---------------------------------------------------------------------

check("prose with no pictures is 4.0's minimal t2i caption",
      cap.format_prompt("a lighthouse at dusk", False), v4.format_prompt("a lighthouse at dusk"))
wrapped = json.loads(cap.format_prompt("make the sky stormy", True))
check("prose with pictures is the instruction caption, keys in core's order",
      list(wrapped["instruction_caption"]), list(cap.INSTRUCTION_KEYS))
check("...the prose as the instruction and one general_edits change",
      (wrapped["instruction_caption"]["high_level_instruction"],
       wrapped["instruction_caption"]["content_change_instructions"]),
      ("make the sky stormy", [{"type": "general_edits", "desc": "make the sky stormy"}]))
check("...minified, non-ASCII as itself",
      cap.format_prompt("café sign", True).startswith('{"instruction_caption":{"high_level_instruction":"café sign"'),
      True)

# ---- pasted captions -------------------------------------------------------------

pasted = json.dumps({"target_canvas": {"aspect_ratio": "1:1"}, "instruction_caption": {
    "style_that_stay_the_same": [],
    "content_change_instructions": [{"desc": "add a hat", "type": "object_add"}],
    "high_level_instruction": "The man from image 1 in a hat",
    "content_that_stay_the_same": [], "style_change_instructions": []}})
kept = cap.format_prompt(pasted, True)
check("a pasted instruction caption keeps its words, in the model's order",
      (list(json.loads(kept)), list(json.loads(kept)["instruction_caption"]),
       json.loads(kept)["instruction_caption"]["content_change_instructions"]),
      (["instruction_caption"], list(cap.INSTRUCTION_KEYS),
       [{"type": "object_add", "desc": "add a hat"}]))
check("...target_canvas dropped, as core drops it", "target_canvas" in kept, False)
t2i = json.dumps({"compositional_deconstruction": {"elements": [], "background": "sea"},
                  "high_level_description": "sea"})
check("a pasted t2i caption is reordered whatever pictures are attached",
      list(json.loads(cap.format_prompt(t2i, True))),
      ["high_level_description", "compositional_deconstruction"])
check("a line that only starts with a brace is prose",
      json.loads(cap.format_prompt("{not json} a sign", False))["high_level_description"],
      "{not json} a sign")

# ---- the magic prompt's seed --------------------------------------------------------

SIZES = {"room.png": (1000, 750)}


def magic(**data):
    blob = {"arch": "ideogram46", "prompt": "make it night", "magic": True,
            "refs": ["room.png"], "edit_first": True}
    blob.update(data)
    return st.compile_still(blob, lambda name: SIZES[name])


first = magic()
check("with the switch on the prose goes to the graph unwrapped", first.prompt, "make it night")
check("the magic seed is the prose and pictures', not the sampler's",
      first.schedule["magic"]["seed"], st.magic_seed("make it night", ["room.png"]))
check("...so the same prose and pictures give the same seed",
      magic().schedule["magic"]["seed"], first.schedule["magic"]["seed"])
check("...and other prose another",
      magic(prompt="make it day").schedule["magic"]["seed"] != first.schedule["magic"]["seed"],
      True)
check("a pinned seed wins", magic(magic_seed=42).schedule["magic"]["seed"], 42)
check("a bool is not a pinned seed",
      magic(magic_seed=True).schedule["magic"]["seed"], first.schedule["magic"]["seed"])
check("the seed fits the node's widget", 0 <= first.schedule["magic"]["seed"] < 2 ** 64, True)
