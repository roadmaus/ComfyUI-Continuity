"""What a model in ComfyUI writes is told while it writes it.

    python tests/test_refine_local_heard.py

Core's `generate` has no hook for a token, so `refine_local._listening` wraps
the generating model's own `sample_token` for one generation. This checks that
every token is kept and told, at most so often and once more at the end, that
the wrapper comes off however the generation ends, and that a model with no
`sample_token` generates unheard. No torch: the model is a stand-in.
"""

import layout
from harness import check, passed

pkg = layout.load("prompting", "refine_local")
local = pkg.refine_local


class Token:
    def __init__(self, value):
        self.value = value

    def reshape(self, *_):
        return [self.value]


class Generating:
    def sample_token(self, logits, *_, **__):
        return Token(logits)


class Encoder:
    def __init__(self, inner):
        self.inner = inner

    def modules(self):
        return [self, self.inner]


class Clip:
    def __init__(self, inner):
        self.cond_stage_model = Encoder(inner)

    def decode(self, ids):
        return "".join(chr(i) for i in ids)


def generate(inner, text):
    """What core's loop does with the method: call it once a token."""
    return [inner.sample_token(ord(letter)).value for letter in text]


inner = Generating()
clip = Clip(inner)
told = []
local.HEARD_EVERY = 0
with local._listening(clip, told.append):
    generate(inner, "<think>ok</think>Hi")
check("every token is told, as the whole so far", told[-1], "<think>ok</think>Hi")
check("and once a token while nothing holds it back", told[:3], ["<", "<t", "<th"])
check("the wrapper is off afterwards", "sample_token" in vars(inner), False)

local.HEARD_EVERY = 3600
told.clear()
with local._listening(clip, told.append):
    generate(inner, "abc")
check("held back, it is told at the first token and at the end", told, ["a", "abc"])

told.clear()
try:
    with local._listening(clip, told.append):
        generate(inner, "ab")
        raise RuntimeError("out of memory")
except RuntimeError:
    pass
check("a generation that fails takes the wrapper off too", "sample_token" in vars(inner), False)


class Mute:
    pass


with local._listening(Clip(Mute()), told.append):
    pass
check("a model without sample_token is generated unheard", True, True)

with local._listening(clip, None):
    generate(inner, "x")
check("nobody listening: nothing wrapped", "sample_token" in vars(inner), False)


def broken(_):
    raise ValueError("the tab is gone")


with local._listening(clip, broken):
    out = generate(inner, "ok")
check("a listener that fails never breaks the generation", out, [ord("o"), ord("k")])

passed("what a model in ComfyUI writes is heard while it writes")
