"""Ideogram 4.6's prompt without the magic prompt: prose -> the JSON caption.

4.6 reads plain prose, and its authors say so ("it will work"), but it gives
its best results on the structured captions it was trained on, and 4.0 — the
same DiT — drew its "blocked by safety filter" card on plain prose. So the
compile wraps prose into the smallest caption of the right schema rather than
sending the line as typed. There are two schemas, and which one is decided by
whether pictures are attached, the way upstream's pipeline decides it:

- **No pictures:** the text-to-image caption, 4.0's own minimal wrap
  (`ideogram4.still.format_prompt`), imported rather than copied.
- **Pictures:** the *instruction caption* the edit path was trained on. Its
  key order is core's (`nodes_ideogram4.INSTRUCTION_KEYS`) and its entries
  are `{"type", "desc"}`. The minimal wrap is the prose as the
  `high_level_instruction` and as one `content_change_instructions` entry of
  type `general_edits` — the type upstream's own edit system prompt
  (`magic_prompt_system_prompts/image_to_image_v1.txt`) names as the one to
  use when nothing else fits. The two style lists may be empty in that same
  prompt's words; the content-kept list is left empty too, because nothing in
  a sentence says what it keeps.

A prompt that already is either schema — pasted, or written by the magic
prompt and copied back into the box — keeps every word and is only put in the
model's key order, minified.
"""

import json

from ..ideogram4 import magic as v4magic

# Core's order (`nodes_ideogram4.INSTRUCTION_KEYS`), which is the order the
# DiT was trained on.
INSTRUCTION_KEYS = ("high_level_instruction", "content_change_instructions",
                    "content_that_stay_the_same", "style_change_instructions",
                    "style_that_stay_the_same")
ENTRY_KEYS = ("type", "desc")

# Upstream's fallback type: "If none of the above fits precisely, use
# general_edits." A sentence is not parsed into object_add / text_modify here;
# that is the magic prompt's job.
FALLBACK_TYPE = "general_edits"


def _ordered(block, order):
    known = [key for key in order if key in block]
    return {key: block[key] for key in (*known, *(k for k in block if k not in order))}


def tidy_instruction(data):
    """An instruction caption in the model's key order, on a copy. Unknown keys
    are kept after the known ones — whoever wrote them is the judge."""
    data = json.loads(json.dumps(data))
    inner = data.get("instruction_caption")
    if not isinstance(inner, dict):
        return data
    inner = _ordered(inner, INSTRUCTION_KEYS)
    for key in INSTRUCTION_KEYS[1:]:
        entries = inner.get(key)
        if isinstance(entries, list):
            inner[key] = [_ordered(e, ENTRY_KEYS) if isinstance(e, dict) else e
                          for e in entries]
    return _ordered({**data, "instruction_caption": inner}, ("instruction_caption",))


def tidy(text):
    """A caption of either schema -> itself in the model's order, minified;
    None when the text is not a JSON object."""
    try:
        data = json.loads(str(text or "").strip())
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    if "instruction_caption" in data:
        data.pop("target_canvas", None)         # core drops it as well
        return v4magic.serialize(tidy_instruction(data))
    return v4magic.serialize(v4magic.canonical(data, keep_bboxes=True))


def instruction(prose):
    """Prose -> the minimal instruction caption."""
    return v4magic.serialize({"instruction_caption": {
        "high_level_instruction": prose,
        "content_change_instructions": [{"type": FALLBACK_TYPE, "desc": prose}],
        "content_that_stay_the_same": [],
        "style_change_instructions": [],
        "style_that_stay_the_same": [],
    }})


def format_prompt(prompt, pictures):
    """The prompt as the model reads it. `pictures` is whether any are
    attached, which picks the schema."""
    from ..ideogram4 import still as v4

    text = prompt.strip()
    if text.startswith("{"):
        tidied = tidy(text)
        if tidied is not None:
            return tidied
    return instruction(text) if pictures else v4.format_prompt(text)
