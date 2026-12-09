"""What Ideogram 4.6 is, before anything of Ideogram 4.6's is imported.

See `families/h3/declare.py` for why this is its own module.
"""

ID = "ideogram46"
LABEL = "Ideogram 4.6"

# Right after Ideogram 4.0 on the pill. Shares the number with Qwen Image Edit;
# ties break on id, which puts this one first.
ORDER = 5

# Still only — see krea2's declaration for what an absent RULES means.
PRODUCES = frozenset({"still"})
RULES = None

# What this family's stills are called under `continuity/stills/ideogram46/`.
OUTPUT_STEM = "Ideogram46"

# The pre-stage arch pill's own id for it, which is the family id.
STILL_ARCH = "ideogram46"

PROMPT_PIPELINE = "plain"
LORA_STACK = "core"
DURATION_HEAD = None
ROUTED = ()
