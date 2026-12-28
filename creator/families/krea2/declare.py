"""What Krea 2 is, before anything of Krea 2's is imported.

See `families/h3/declare.py` for why this is its own module.
"""

ID = "krea2"
LABEL = "Krea 2"

ORDER = 3

# Still only. There is no duration, no frame grid and no seam, which is why
# `RULES` is None: a family with nothing to snap a frame count to has no canvas
# arithmetic to declare, and `registry.rules` says so by not having an entry.
PRODUCES = frozenset({"still"})
RULES = None

# What this family's stills are called under `continuity/stills/krea2/`. See
# `h3/declare.py` for why the stem is declared rather than derived.
OUTPUT_STEM = "Krea2"

# The pre-stage arch pill's own id for it, which is the family id: unlike H3's
# "minimax" there was never an earlier spelling to stay compatible with.
STILL_ARCH = "krea2"

# Pictures are followed only by an edit LoRA or an edit checkpoint; the published
# weights just see them through the text encoder. `still.follows_refs` says
# whether a render has one, which is what decides whether a cast member goes as
# their pictures or as their description (`registry.refs_followed`).
REFS_BY_EDIT = True

PROMPT_PIPELINE = "plain"
LORA_STACK = "core"
DURATION_HEAD = None
ROUTED = ()
