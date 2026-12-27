"""What refining a prompt is, before any family says what a prompt looks like.

The refiner started as H3's, because H3 is the family that cannot be prompted
with a sentence: `families/h3/refine.py` hands a vision LLM the user's request,
a per-mode template distilled from MiniMax's guides, and pictures of whatever is
attached, and asks for the Context-IR prose back. Everything about that
arrangement read as H3's, so all of it lived in H3's package — and most of it
was never H3's at all.

Two halves came apart when a second family asked for the same button.

**This module is the half that is about the harness**, and it is the same
whatever writes the prose: the `@handle` representation and the conversion back
to it, the checks that report a citation pointing at nothing, the quoted-span
fidelity check, the ChatML turns and the prefill that stop a small model
answering the request instead of expanding it, the reply-length budget, the
image long edge, and the two field names — `what_i_see` and `global_prompt` —
that are about *this pack's* two questions rather than about any model's
training.

**The other half is the family's**, and it is `Prompting` below: which templates
exist, what a mode is called, what the reply object holds, how several shots
become one body. Those are statements about what a checkpoint was trained to
read, and two families do not share them any more than they share a sampler.

`refine_routes.py` is written against `Prompting` alone and reads nothing off a
family package directly, which is what makes the refine button follow the
piece's model pill. `of(family)` is the lookup, lazy for the reason everything
in `registry.py` is lazy: the pure suites load a family's prompting without a
server to boot.

No torch, no ComfyUI: request building and reply parsing are ordinary data and
are unit-tested that way. `refine_local.py` is what loads the model and
`refine_routes.py` is what knows about disk.
"""

import importlib
import re

from .. import variations


def footage_lines(footage, count):
    """What the rewriter is told of the supplied clips among `count` shots.

    See `user_message`'s `footage`. A clip its card describes is material for
    the shots around it; one it does not is only a cut to write around.
    """
    def place(cut):
        at = int(cut["before"])
        if count == 1:
            return "after this shot" if at >= count else "before this shot"
        return "after the last shot" if at >= count else f"before shot {at + 1}"

    where = ", ".join(f"{float(cut['seconds']):.1f} s {place(cut)}" for cut in footage)
    opening = (
        f"The piece also cuts to footage that already exists and is played as "
        f"it is, not generated: {where}. Do not write it and do not return an "
        f"entry for it. Write the shots around it knowing the cut is there — ")
    told = [cut for cut in footage if cut.get("text")]
    if not told:
        return [opening +
                "what it shows is not yours to describe, and a shot on either side of "
                "it should not claim continuity through it."]
    lines = [opening +
             "what is known of it is below. Keep its people, place and light where a "
             "shot shares them, and start a shot that follows it from where it ends. "
             "Do not tell its action again: it has happened by then. Footage with no "
             "note is not yours to describe or to claim continuity through."]
    for cut in told:
        lines += [f"The footage {place(cut)} shows roughly:", "<footage>", cut["text"], "</footage>"]
    return lines


class RefineError(RuntimeError):
    """The refiner could not produce a usable rewrite."""


# ---- what one call costs ----------------------------------------------------

# How long a reply may run, in tokens. Not a context size: nothing on this
# backend has one. `Qwen3VLSDTokenizer` is built with `max_length=99999999` and
# `pad_to_max_length=False`, so the prompt is never truncated however long it
# gets, and `BaseGenerate.generate` sizes its KV cache as `len(prompt) + this`.
# So this is purely the output budget — what decides whether a twelve-card
# rewrite finishes its last body or stops mid-sentence, and how much of the KV
# cache is reserved for text that has not been written yet.
NUM_PREDICT = 6144

# What the setting may be moved to. The floor is one short single-shot rewrite;
# the ceiling is where the cache reservation starts costing real VRAM for a
# reply no model is going to fill.
MIN_PREDICT = 1024
MAX_PREDICT = 32768

# Long side of an image handed to the LLM. It is looking at the picture to say
# what is in it, not to reproduce it, and a 4000px reference costs seconds of
# transfer and encode for nothing.
IMAGE_LONG_EDGE = 1024


def reply_tokens(value):
    """The user's reply-length setting, made usable. Junk falls back to default."""
    try:
        return max(MIN_PREDICT, min(MAX_PREDICT, int(value)))
    except (TypeError, ValueError):
        return NUM_PREDICT


# ---- letting the model think (experimental) ----------------------------------
#
# Every call this pack makes switches reasoning off: the in-process prompt ends
# in an empty `<think>` block and the wire asks for `reasoning_effort: "none"`.
# That was right for the 2B–8B models the harness was written against, which
# spend a whole budget on a trace and never answer. It is wrong for the large
# open models that reason well — a 100B-class model told not to think is a
# worse writer than the same model allowed to — so the refiner's settings carry
# one switch, `reasoning`, that lifts the suppression on every call at once:
# refine, stills, the chat room, Director and the magic prompts all reach a
# model through `refine_local.chat` or `refine_remote.chat`, and both read it.
#
# Read off the settings file rather than off each request, because it is a
# fact about the model this machine points at, not about one press — and
# threading it through every caller is a dozen places to forget it. A caller
# that knows better (a test) passes it explicitly.

# What thinking is given on top of the reply budget. The budget was sized for
# the answer alone; a trace runs into the thousands of tokens on a hard brief,
# and a reply cut off inside its own reasoning returns nothing at all.
REASONING_ALLOWANCE = 8192


def reasoning(explicit=None):
    """Whether this call may think: `explicit` when given, else the setting.

    Off wherever the settings cannot be read — the pure suites, a broken file —
    because off is what every call did before the switch existed.
    """
    if explicit is not None:
        return bool(explicit)
    try:
        from .. import settings

        return bool((settings.load().get("refiner") or {}).get("reasoning"))
    except Exception:  # noqa: BLE001
        return False


def answer(content):
    """A reply with its reasoning trace taken off -> the answer alone.

    Two shapes reach here. A trace the model opened itself, `<think>…</think>`,
    which `THINK_RE` already strips. And a trace whose opening tag was in the
    *prompt* — Qwen3's thinking templates and several servers without a
    reasoning parser write `<think>` into the assistant turn, so the reply
    begins mid-thought and only the closing tag arrives. Everything up to the
    last `</think>` is trace either way.

    Applied by both backends' `chat` while thinking is on, so every reader
    downstream — the families' `parse_reply`, the chat room, Director, the
    skill path — is handed an answer and never has to know a trace existed.

    A trace that never closed — the budget ran out mid-thought — is trace to
    the end, and comes back as nothing rather than as half a thought.
    """
    text = content or ""
    if "</think>" in text:
        text = text.rsplit("</think>", 1)[1]
    return THINK_RE.sub("", text).split("<think>", 1)[0].strip()


# ---- the two fields that are the pack's, not a family's ---------------------

# The first thing the model writes when anything is attached, and the only field
# in a reply that is not part of the prompt.
#
# Reasoning is suppressed and the reply is prefilled with `{`, so without this
# the very first token generated is already the rewrite: the model can write a
# whole description having never attended to the pictures, and on a 4B one it
# does. Asking it to say what is in them first is a grounding pass paid for in
# about fifty tokens, and it happens *inside* the JSON object rather than before
# it so the prefill still holds.
#
# It is read back and shown in the panel rather than dropped, because "did it
# actually look at my images" is the question this whole field exists to answer.
SEEN_FIELD = "what_i_see"

# The piece's standing description, rewritten. Only a whole-timeline refine asks
# for it: the global prompt is placed ahead of every shot's own description at
# generation time, so what the shots share — the style, the world, the cast —
# belongs in it, said once, rather than copied into every body. It is written
# right after `SEEN_FIELD` so the establishing pass comes before the shots that
# inherit from it, and it is stored back into the same editable box it came
# from: the join stays a compile-time fact, not something baked into the prose.
PIECE_FIELD = "global_prompt"


# ---- cutting a lone card into shots -----------------------------------------
#
# Whether a family *offers* the choice is the family's (`Prompting.shot_limit`);
# the arithmetic of making the answer fit is arithmetic.

# The shortest a shot may be, and the most a rewrite may hold. The floor is what
# turns a duration into a shot ceiling: a six-second clip cannot be five cuts,
# and saying so in the grammar is better than clamping it afterwards.
MIN_SHOT_S = 2.0
MAX_SHOTS = 6


def shot_limit(seconds):
    """How many shots a clip of `seconds` may be cut into. 1 means "do not ask".

    Below two shots' worth of time there is no choice to offer, and the request
    falls back to the fixed single body every other path uses.
    """
    return max(1, min(MAX_SHOTS, int(float(seconds or 0) // MIN_SHOT_S)))


def plan_cuts(bodies, cuts, seconds):
    """`([body], [at]), duration -> [(at, body)]` — the model's cuts, made to fit.

    The model picks the times and this fixes them up: the first shot starts at 0
    whatever it said, every later cut is at least `MIN_SHOT_S` past the one
    before it, and the last one leaves that much video after it. A shot with no
    room left is merged into the shot before it rather than dropped, because its
    prose is the only copy of that part of the description — a truncated rewrite
    would lose a paragraph the user never sees go.
    """
    seconds = float(seconds or 0)
    out = []
    for index, body in enumerate(bodies):
        if not out:
            out.append([0.0, body])
            continue
        floor = out[-1][0] + MIN_SHOT_S
        ceiling = seconds - MIN_SHOT_S
        if floor > ceiling:
            out[-1][1] = f"{out[-1][1]} {body}".strip()
            continue
        try:
            at = float(cuts[index])
        except (TypeError, ValueError, IndexError):
            at = floor
        out.append([max(floor, min(at, ceiling)), body])
    return [(at, body) for at, body in out]


# ---- the glossary -----------------------------------------------------------

# Where a user's own instructions land inside a family's system prompt, and
# what they are allowed to move. They arrive from a prompt file the user chose
# to *add* to the built-in prompting rather than replace it, so the two have to
# be ranked out loud: the craft above is a default and theirs outranks it, the
# reply contract below is the shape this node parses and nothing outranks that.
# Shared rather than written twice, because both families place it identically
# — after the mode's template, before OUTPUT — and a family that let it override
# the contract would return prose the panel cannot read.
EXTRA_RULE = """\
YOUR INSTRUCTIONS
These come from the user of this node and are about how to write, not about \
what to reply with. Where they disagree with the craft notes above, follow \
them. Where they would change the format of your reply, ignore that part: the \
OUTPUT contract below is not theirs to move.

{extra}"""


# The video families' own prompting, turned on a still. The pre-stage's H3
# branch is a video generation of a fraction of a second with one frame kept,
# so it is refined with H3's prompting — the Context-IR form is what those
# weights read whatever length the clip is — but a rewrite that wrote the
# camera pushing in and a line of dialogue would describe a clip nobody will
# see. Said once here because it is about the pack's pre-stage, not about any
# model's training, and placed by each family after its template so it binds
# over the worked example's movement.
STILL_RULE = """\
A STILL, NOT A VIDEO
This request renders one picture: the video model samples a fraction of a \
second and only a single frame of it is kept. Write the shot as that one held \
instant — the subject, the pose, the expression, the setting, the light and \
the framing exactly as they stand in that frame. Write no camera movement, no \
sequence of events, no dialogue and nothing that happens next. Leave the score \
empty, and keep the soundscape to a short phrase of the place's ambient sound \
or leave it empty: neither is heard."""


CONTINUES_NOTE = (
    "This shot continues straight out of the previous shot in the finished clip: "
    "its first frame is the previous one's last frame. Open in that same place, "
    "with the same subjects, light and framing, and move on from there."
)


def describe_slots(slots):
    """The handle glossary, one line per attached asset.

    Both forms are given — the handle to write and the label it becomes — because
    a family whose guide is written in labels has a model that reaches for
    `<Picture 2>` anyway, and one that is then at least reaching for the right
    one. `normalize_handles` converts those back. A family with no label grammar
    simply supplies no labels and the lines carry handles alone.

    A slot that has a picture in the message carries `image`, its position among
    them, and says so. Only some assets have one — an audio reference has none, a
    video taken for its soundtrack alone has none — so "the Nth picture is the
    Nth line" is wrong the moment one of those is attached, and the number is
    what ties each picture to the handle it is actually of.
    """
    lines = []
    for slot in slots:
        label = f" (becomes {slot['label']})" if slot.get("label") else ""
        where = f" [image {slot['image']}]" if slot.get("image") else ""
        extra = f" — {slot['note']}" if slot.get("note") else ""
        lines.append(f"@{slot['handle']}{label}{where}: {slot['what']}{extra}")
    return lines


# ---- the ChatML form --------------------------------------------------------
#
# `CLIP.tokenize` gets one string, and a Qwen tokenizer that sees it begin with
# `<|im_start|>` passes it through verbatim rather than wrapping it in the
# single-user-turn template it would otherwise use. So the turns are written
# here, which is also what makes room for the two things that template has no
# slot for: a system turn, and a prefilled reply.

VISION_BLOCK = "<|vision_start|><|image_pad|><|vision_end|>"

# The reply opens mid-JSON. Nothing constrains the sampler to a shape, and the
# failure that actually happens is not malformed JSON — it is a model that
# answers "Here is the rewrite:" first and fences the object afterwards.
# Starting its turn inside the object removes the place where that goes, and
# each family's `parse_reply` is handed the brace back.
PREFILL = "{"


def chatml(system, message, images=0, prefill=PREFILL, think=False, video=""):
    """system + user + an assistant turn already begun, as one Qwen prompt.

    `images` vision blocks are placed at the head of the user turn, in the order
    the images are passed alongside it — the tokenizer binds the Nth
    `<|image_pad|>` to the Nth image, and the glossary in `message` names them in
    that same order.

    `video` is what stands for the videos, behind the pictures: the tokenizer
    writes it (`refine_local.chat`), since it knows which frames it takes.

    The empty `<think>` block is Qwen3's convention for "answer without
    reasoning". It has to be written by hand here for the same reason the turns
    do: skipping the template skips that too, and a reasoning model with no
    suppression spends the whole token budget thinking and returns nothing.

    `think` leaves the assistant turn open instead — no empty block and no
    prefill, since a reply begun with `{` has already skipped the place a
    trace would go. See `reasoning`.
    """
    turns = (
        ("<|im_start|>system\n" + system + "<|im_end|>\n" if system else "") +
        "<|im_start|>user\n" + VISION_BLOCK * int(images) + video + message + "<|im_end|>\n"
        "<|im_start|>assistant\n"
    )
    if think:
        return turns
    return turns + "<think>\n\n</think>\n\n" + prefill


def chatml_turns(system, turns, think=False):
    """A conversation of several turns as one Qwen prompt, the assistant's next
    turn begun: `chatml` for a caller that holds more than one exchange.

    `turns` is `[(role, text, images)]`, role "user" or "assistant", `images`
    how many pictures stand at the head of that turn. They are bound in the
    order the turns are written, so the pictures are passed in that same order.
    No prefill: the reply is a line and then an object, as the chat's is.
    """
    written = "<|im_start|>system\n" + system + "<|im_end|>\n"
    for role, text, images in turns:
        written += f"<|im_start|>{role}\n" + VISION_BLOCK * int(images) + text + "<|im_end|>\n"
    written += "<|im_start|>assistant\n"
    return written if think else written + "<think>\n\n</think>\n\n"


# ---- handles and labels -----------------------------------------------------

LABEL_RE = re.compile(r"<\s*(Picture|Video|Audio)\s+(\d+)\s*>")

# The same with `<Subject N>` in it. Kept apart because the two are only the
# same question where a cast exists: without one, every `<Subject N>` in a reply
# is the model's own invention, defined inside its own sections and pointing at
# nothing outside the rewrite — so reporting them as stray or rewriting them to
# a handle would both be wrong. With a cast, they are pinned labels like any
# other and are read back the same way.
ANY_LABEL_RE = re.compile(r"<\s*(Picture|Video|Audio|Subject)\s+(\d+)\s*>")

HANDLE_RE = re.compile(r"@([A-Za-z]+-\d+)")


def _pinned_subjects(labels):
    """Whether this label map carries a cast — see `ANY_LABEL_RE`."""
    return any(str(label).startswith("<Subject") for label in (labels or {}).values())


def normalize_handles(text, labels):
    """`<Picture 2>` -> `@img-3`, using the label map this request will produce.

    The model is asked for handles and shown the mapping, and mostly complies —
    but a family whose guide is written in labels has a model that reaches for
    the other form anyway. Converting it back here means one representation
    reaches storage and `compile._substitute` stays the only thing that writes an
    ordinal.

    A label with no asset behind it is left exactly as written: it is a real
    mistake and `check` is what reports it, so silently deleting it here would
    hide the one failure that produces a wrong video rather than an error.

    `<Subject N>` is untouched where the piece has no cast — those are a
    reference guide's own invention, defined inside the rewrite and pointing at
    nothing outside it. Where there *is* a cast the label is pinned and means a
    subject the user declared, so it reads back to that subject's name exactly
    as a picture's ordinal reads back to its handle.
    """
    back = {label: handle for handle, label in (labels or {}).items() if ":" not in handle}
    if not back:
        return text

    def swap(match):
        canonical = f"<{match.group(1)} {int(match.group(2))}>"
        handle = back.get(canonical)
        return f"@{handle}" if handle else match.group(0)

    pattern = ANY_LABEL_RE if _pinned_subjects(labels) else LABEL_RE
    return pattern.sub(swap, text)


def check(text, handles, labels):
    """What is wrong with a rewrite, as messages. Empty means nothing is.

    Advisory rather than fatal: the panel shows these next to the text the user
    can edit, which is a better place to resolve them than a queue-time refusal
    on prose that is one word away from being right.
    """
    problems = []

    unknown = sorted({h for h in HANDLE_RE.findall(text) if h not in handles})
    if unknown:
        problems.append(
            "refers to " + ", ".join("@" + h for h in unknown)
            + ", which is not attached — edit it out before queueing"
        )

    # A video's soundtrack has a label but no handle of its own, so `<Audio 1>`
    # written for it is correct as it stands and must not be reported.
    known = set((labels or {}).values())
    pattern = ANY_LABEL_RE if _pinned_subjects(labels) else LABEL_RE
    stray = sorted({f"<{kind} {int(n)}>" for kind, n in
                    (m.groups() for m in pattern.finditer(text))} - known)
    if stray:
        problems.append(
            "writes " + ", ".join(stray) + ", which no attached asset will be given"
        )
    return problems


def names(text, handle):
    """Whether `text` names the cast member `handle` — `@anna`, not `@annabel`."""
    return re.search(rf"@{re.escape(handle)}(?![A-Za-z0-9_])", text or "") is not None


def uncited(text, handles, labels, cast=()):
    """Attached references the rewrite never cites, as handles. Empty means none.

    `text` is everything the model wrote joined together — the bodies, any
    reference sections, the two audio fields — because a reference legitimately
    lives in only one of them: H3's reference form defines an image inside
    `subject_definitions`, folds it into a `<Subject N>`, and never names it
    again. A handle counts as cited when it appears as `@handle` or as any label
    it will be given, a video's soundtrack label included.

    Only for the references: a keyframe is bound by the instruction line, so a
    body that never says `@img-1` about its own start frame is correct.
    """
    written_handles = set(HANDLE_RE.findall(text))
    # Writing `@anna` cites every file they are made of: they were pulled into
    # this generation *because* they were cited, and the rewrite naming them is the
    # citation that keeps them there. Reporting them as unmentioned would be
    # asking for exactly the doubled naming H3's `CAST_NOTE` forbids.
    for subject in cast or ():
        if subject.handle in re.findall(r"@([A-Za-z][A-Za-z0-9_]*)", text):
            written_handles.update(subject.files)
    written_labels = {f"<{kind} {int(n)}>" for kind, n in
                      (m.groups() for m in LABEL_RE.finditer(text))}
    missing = []
    for handle in sorted(handles):
        if handle in written_handles:
            continue
        own = {label for key, label in (labels or {}).items()
               if key == handle or key.startswith(handle + ":")}
        if own & written_labels:
            continue
        missing.append(handle)
    return missing


_QUOTED_RE = re.compile(r'"([^"\n]{2,120})"|“([^”\n]{2,120})”')


def _plain(text):
    """Text made comparable: one spacing, one apostrophe, one case."""
    text = text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return re.sub(r"\s+", " ", text).lower()


def quoted(text):
    """The spans the request itself puts in quotation marks, in order."""
    return [a or b for a, b in _QUOTED_RE.findall(text or "")]


def dropped_quotes(requests, written):
    """Quoted request text the rewrite does not carry, verbatim-ish. Empty is good.

    Quotation marks in a request are the user dictating exact words — a spoken
    line, an on-screen sign — and every family's guide demands they survive
    letter for letter. This is the code-side check on the one fidelity promise
    that *can* be checked mechanically: prose fidelity is a judgement, but a
    quoted span either appears in the rewrite or it does not. Advisory like
    `check`, because the panel beside editable text is the right place for it.

    The comparison forgives what the craft rules themselves change — casing,
    curly quotes, spacing, terminal punctuation — and nothing else.
    """
    haystack = _plain(written or "")
    missing = []
    for request in requests:
        for span in quoted(request):
            needle = _plain(span).strip(" .!?,;:")
            if needle and needle not in haystack and span not in missing:
                missing.append(span)
    return missing


def dropped_variations(requests, written):
    """Request groups — `{day|night}` — the rewrite no longer offers. Empty is good.

    A group is the user leaving a choice to the seed, and a rewrite that made
    the choice for them, or merged the alternatives into one sentence, has
    quietly turned many videos back into one. The rules ask the model to keep
    every group; this is the check on it. Matched by the number of alternatives
    rather than by the words, because the words are exactly what a rewrite is
    allowed to grow — `{day|night}` legitimately comes back as
    `{under a flat noon sun|under sodium streetlights}` and is the same choice.
    """
    offered = [count for _, count in variations.shapes(written)]
    missing = []
    for request in requests:
        for source, count in variations.shapes(request):
            if count in offered:
                offered.remove(count)
            elif source not in missing:
                missing.append(source)
    return missing


# ---- the reply --------------------------------------------------------------

_FENCE_RE = re.compile(r"^```(?:\w+)?\s*(.*?)\s*```$", re.DOTALL)

# A reasoning model's trace, which is never addressed to whoever asked. Public
# because three readers of a reply strip it — this module's `json_object`, the
# skill path's `parse_reply`, and the chat surface's, which has to strip it off
# prose as well as off JSON — and two copies of one regex are two things that
# can drift apart while both keep passing.
THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)


def json_object(content):
    """The model's content string -> the object it meant to return.

    Tolerant on the way in, because the failures here are transport noise rather
    than disagreement about the contract: a reasoning model leaks a `<think>`
    block, a chat model wraps the object in a fence, a small one writes a
    sentence in front of it. What the object *holds* is each family's own
    `parse_reply` to judge, and that half is strict.
    """
    import json

    text = THINK_RE.sub("", content).strip()
    fenced = _FENCE_RE.match(text)
    if fenced:
        text = fenced.group(1).strip()
    if text.find("{") < 0:
        raise RefineError(f"the model did not return JSON: {content[:300]}")
    try:
        data = json.loads(text)
    except ValueError as exc:
        data = _first_object(text)
        if data is None:
            raise RefineError(f"the model's JSON could not be read ({exc}): {text[:300]}") from exc
    if not isinstance(data, dict):
        raise RefineError("the model returned JSON, but not an object")
    return data


# A fenced block anywhere in a reply, closed or not. The prompts ask for the
# object in a fence, so a fence is where the answer is looked for first.
_FENCES_RE = re.compile(r"```(?:\w+)?\s*(.*?)\s*(?:```|$)", re.DOTALL)


def _first_object(text):
    """The object a reply that is not one clean object meant -> a dict, or None.

    Two shapes the small models write, both seen on the 2B floor: an object
    and then the real answer in a fence (`{"act": "say", …}` followed by the
    render, fenced — the fence is what was asked for, and the last fence is
    the answer the model settled on), and one object with something after it
    (a stray closing brace, a second sentence). Each is read with
    `raw_decode`, which takes one object and ignores what follows, rather
    than handing everything between the first `{` and the last `}` to a
    parser that wants exactly one value.

    Only from the first `{` of each block. An object that does not decode
    from there is broken or unclosed, and every later brace is inside it: a
    shot from an unclosed shot list is not the answer, and is left for the
    caller's own repair (`director_calls._closed`).
    """
    import json

    decoder = json.JSONDecoder()

    def first_in(chunk):
        at = chunk.find("{")
        if at < 0:
            return None
        try:
            value, _end = decoder.raw_decode(chunk, at)
        except ValueError:
            return None
        return value if isinstance(value, dict) else None

    for block in reversed(_FENCES_RE.findall(text)):
        found = first_in(block)
        if found is not None:
            return found
    return first_in(text)


# ---- what a family says a prompt looks like ---------------------------------


class Prompting:
    """One family's half of the refiner. Stateless; a singleton per family.

    Everything above is the harness; this is what a checkpoint's training
    decided. The bodies here raise rather than pass, so a family that forgets a
    hook fails by name at the call site — `families/base.py`'s rule, for the
    same reason.

    The hooks fall into three groups.

    **What form the rewrite is in** — `templates`, `choose_template`,
    `representative`, `pin_note`. A family declares the template names it
    offers, which one a mixed strip is written under, and what pinning one
    across a boundary costs.

    **What is asked and what comes back** — `shot_limit`, `ref_shots`,
    `reply_shape`, `system_prompt`, `user_message`, `parse_reply`, `join_shots`.
    The JSON contract is asked for in words because nothing in ComfyUI's
    generation loop constrains a reply to a shape, so the family that writes the
    contract is the family that reads it back.

    **What an attachment is called** — `slot_row`, and `cast_sections` for the
    section names a declared cast owns rather than the rewrite.
    """

    #: the family id this belongs to — "h3", "ltx25".
    id = None

    #: the template names the settings pill offers, "auto" first. The manifest
    #: serves these with their help text; the route validates a pin against them.
    templates = ()

    #: capture templates: name -> a section that binds over the mode's own
    #: template, for footage made to be measured rather than watched (SPLAT,
    #: frames the Splats bench poses and trains on). Not a mode: the mode is
    #: still derived from what is attached, so a start frame still opens the
    #: video, and the section goes after the mode's template as `STILL_RULE`
    #: does. Listed in `templates` after the modes.
    captures = {}

    #: section names a declared cast writes itself, which a rewrite must not
    #: also carry. Empty on a family with no subject grammar.
    cast_sections = ()

    #: what the reply is begun with. The harness's opening brace on a family
    #: whose reply is the JSON contract; empty on one whose reply is the
    #: prompt itself.
    prefill = PREFILL

    #: whether the reply says what the model saw in the attached pictures, so
    #: that its absence is worth reporting.
    reports_seen = True

    #: whether the rewrite points at each picture by its handle, so that one it
    #: never names is worth reporting. Off, only a cast member the request
    #: named and the rewrite dropped is.
    cites_pictures = True

    def choose_template(self, choice, mode):
        """Which template the rewrite is written in -> `(template, forced)`.

        `mode` is what the compiler derived from the attachments, and `auto` —
        the default — follows it exactly: the mode *is* the template. A pinned
        choice replaces it everywhere the prompting looks, which is the same
        dial the weights pill has, for the same reason: the derivation is
        usually right, and the day it is not, the override should be visible
        rather than a code edit.
        """
        raise NotImplementedError(f"{self.id}.choose_template")

    def capture(self, choice):
        """The capture section a pinned template names, or "" when it names a
        mode, `auto` or nothing. See `captures`."""
        return self.captures.get(str(choice or "").strip().upper(), "")

    def representative(self, modes):
        """The one mode the system prompt is written for, across a strip.

        A whole-timeline refine is one call over cards that need not agree about
        what they are. Which of their modes writes the guide is the family's:
        H3 answers with its reference form, because that is the superset of
        everything else it can be asked.
        """
        raise NotImplementedError(f"{self.id}.representative")

    def shot_limit(self, seconds):
        """How many shots the model may cut a lone card into. 1 means "do not ask".

        On a piece of several cards nobody asks — the cards *are* the shots and
        their cut times are the running sum of the durations the user set. On a
        piece of one there is nothing else to divide the clip, so a family that
        has a cut grammar offers the choice and a family whose captions describe
        their own cuts in prose does not.
        """
        return 1

    def ref_shots(self, kind, mode, shots, single):
        """Which shots (0-based) carry their own reference sections in the reply.

        Empty on a family that has no reference form, and on any arrangement
        where the sections are written once for the whole reply instead.
        """
        return ()

    def pin_note(self, mode, derived):
        """What pinning `mode` over `derived` costs, as a sentence, or None.

        A pin is always honoured — it is the user saying which form they want —
        so this is a quality hint rather than a refusal.
        """
        return None

    def reply_shape(self, mode, shots, cuts=0, shown=(), piece=False, ref_shots=(),
                    cast=()):
        """The JSON contract, written out for the model to read.

        `cast` is the piece's declared subjects, for a family whose contract
        changes when the compiler writes part of the document itself; a
        family with no subject grammar ignores it.
        """
        raise NotImplementedError(f"{self.id}.reply_shape")

    def system_prompt(self, mode, language="English", shape=None, cuts=0, extra="",
                      cast=(), still=False, attached=True, capture=""):
        """The whole instruction: rules, craft, the mode's template, the contract.

        `capture` is a section from `captures`, placed after the mode's
        template; only a family that declares captures is ever handed one.

        `attached` is whether the request carries anything at all — a file
        on a shot, the piece's pool, a cast. A family that teaches handles
        leaves that lesson out without one (H3's `_REFS_RULE`).

        `extra` is the user's own instructions, from a prompt file they put in
        the node's skills/ folder and set to add to the built-in prompting
        rather than replace it. It goes after the family's own craft and before
        the reply contract — late enough to bind, early enough that the shape
        of the reply is still the last thing read. `cast` as in `reply_shape`.
        `still` is a video family refining the pre-stage's one kept frame, and
        adds `STILL_RULE`; the still-only families' prompting ignores it,
        because a picture is all it ever writes.
        """
        raise NotImplementedError(f"{self.id}.system_prompt")

    def user_message(self, shots, seconds=None, shown=(), mode=None, piece=None,
                     pool=None, footage=(), cast=()):
        """What to rewrite, and what is attached to rewrite it against."""
        raise NotImplementedError(f"{self.id}.user_message")

    def parse_reply(self, content, mode, shots, cuts=0, piece=False, ref_shots=()):
        """The model's content string -> `{"shots": [str], "soundscape", ...}`."""
        raise NotImplementedError(f"{self.id}.parse_reply")

    def join_shots(self, bodies, cuts, seconds):
        """Several shots the model cut for itself -> the one body a card holds.

        The family's own, exactly as `grammar.join_shots` is: H3 marks its cuts
        because Context-IR is what it was trained on, and a family whose
        captions carry no markers must not.
        """
        raise NotImplementedError(f"{self.id}.join_shots")

    def slot_row(self, asset, label=None, show_label=False):
        """One glossary line's worth of an asset, in this family's vocabulary."""
        raise NotImplementedError(f"{self.id}.slot_row")


def of(family):
    """The prompting of `family`. Imported on demand and pure, like `grammar.of`.

    A still-only family with no `refine.py` of its own is answered by
    `stillrefine`, the one prompting every image family shares — see there for
    why one serves them all. A video family without one is a bug and raises.
    """
    try:
        return importlib.import_module(f".{family}.refine", __package__).PROMPTING
    except ModuleNotFoundError as exc:
        if exc.name != f"{__package__}.{family}.refine":
            raise
        from . import registry

        if family not in registry.IMAGE_FAMILIES:
            raise
    return importlib.import_module(".stillrefine", __package__).PROMPTING
