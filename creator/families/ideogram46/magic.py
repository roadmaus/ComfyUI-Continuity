"""Ideogram 4.6's magic prompt, as the chat room sees it: a flag, not a pass.

4.0's magic prompt is a second generation on the chat's own backend, run on
the turn (`routes/chat._magic`), because the only thing that could write a 4.0
caption was a language model the room already had. 4.6 ships its own: a LoRA
over the Qwen3-VL-8B encoder the render loads anyway, with Ideogram's trained
system prompts for both drawing and editing, run by core's
`Ideogram46MagicPrompt` inside the render's graph (`still.emit_graph`). So
when the room's switch is on for this family, the action carries the prose
and a `magic` flag, the render does the expansion, and the room writes no
caption at all — `IN_GRAPH` is how `routes/chat` tells.

The rest of the module is the surface `routes/chat` reads off every family
with a magic prompt, so a caption that does arrive — one copied back from a
render into the box — is tidied the way the compile tidies it.
"""

from . import caption as _caption

# The expansion runs in the render, not on the turn.
IN_GRAPH = True

TEMPERATURE = 0.7


class MagicError(ValueError):
    def __init__(self, sentence):
        super().__init__(sentence)
        self.where = ""


def tidy(text):
    """A caption sent back by the room -> itself in the model's order, or None."""
    return _caption.tidy(text)
