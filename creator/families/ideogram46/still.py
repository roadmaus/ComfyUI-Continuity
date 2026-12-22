"""Ideogram 4.6's own half of an image render: the constants, the reference
budget, and the sampler branch.

The shared flow — prompt, triggers, citations, the init, the canvas — is
`compile_image.compile_prestage` and `render_image.emit`, which take this
module as the `family`. What stays here is what only 4.6 knows:

- **References by budget, not by count.** Each picture is downscaled (never
  up) to at most 4096×4096 pixels and floored to the 32 px grid its tokens
  are cut on, and every 32×32 tile is one reference token, 20,480 of them per
  render (~21 MP in all). Upstream's numbers (`docs/inference.md`); worked
  out here at compile time from the pictures' sizes (`fit_reference`). A set
  past the budget is not refused: every picture gives up size until they all
  fit (`fit_budget`), so any number can be attached. The resize itself is in
  the graph — `ImageScale` to the computed size — so the payload carries the
  sizes, the way Qwen 2.1 carries its `ref_resolution`.
- **Edit in place.** With the first picture promoted (`edit_first`), the
  canvas is that picture's own size floored to /32 — upstream's rule — not
  the aspect pill's arithmetic. After the decode, core's `Ideogram46Snapback`
  resizes the render back to the picture's exact size and puts back the
  pixels the edit did not change, so they do not drift over repeated edits.
  On by default; off for a full-image restyle, which snapback would partly
  revert.
- **No CFG.** One model, one pass a step, 12 steps on `Ideogram4Scheduler`
  at mu 1.25, std 2.25 and a resolution weight (`alpha`) of 0.25. No
  `ModelSamplingAuraFlow`, no `CFGOverride`, no dual guider: core's detected
  shift is 1 and the shape lives in the scheduler.
- **The caption.** Prose is wrapped into the schema it was trained on
  (`caption.py`), or — with the magic switch — expanded in the graph by core's
  `Ideogram46MagicPrompt` over the encoder with Ideogram's magic-prompt LoRA,
  then encoded on the encoder *without* the LoRA, as core's tooltip says.

Everything emitted is core's (ComfyUI v0.48, `nodes_ideogram4.py`). There is
no official template for 4.6 yet; the graph is built from the node
definitions and upstream's inference doc.
"""

import hashlib
import logging
import math
import sys

from ..ideogram4 import schedule as _schedule

log = logging.getLogger(__name__)

ARCH = "ideogram46"

# One DiT, the encoder, the VAE, and the magic prompt's LoRA — optional, read
# only with the switch on.
FIELDS = ("model", "clip", "vae", "magic_lora")

# The Flux 2 VAE *file*. 4.6 normalises its latents with its own per-channel
# statistics (`latent_formats.Ideogram46`), but that is core's detection of
# the DiT, not another VAE.
VAE_KIND = "flux2"

# The same encoder file and type as 4.0.
CLIP_TYPE = "ideogram4"

# Native references, chained onto the conditioning as VAE latents
# (`ReferenceLatent`) — the encoder reads only the prose, so a text-only cut
# of Qwen3-VL would do for the render. The magic prompt does look at the
# pictures through the vision tower; `emit_graph` refuses a text-only file
# there rather than here.
REFS_NOUN = ("picture", "pictures")
REFS_NEED_VISION = False

# How the prompt names them: "image 1", "image 2", lowercase and spaced, as
# every example in upstream's `docs/prompting.md` writes it.
REFS_CITATION = "image {n}"

# `Picture 1` is the one edited in place when the blob asks.
EDITS_FIRST_REF = True

# Upstream's reference arithmetic (`docs/inference.md`).
REF_GRID = 32
REF_MAX_PIXELS = 4096 * 4096
REF_TOKEN_BUDGET = 20480
REF_MIN_SIDE = 256
REF_MAX_SIDE = 8192
REF_MAX_RATIO = 6.0

# The preset (`V4_6_TURBO_12`, the only official one). Steps ride the sampler
# row and stay editable; the schedule's shape is the family's.
STEPS = 12
MU = 1.25
STD = 2.25
ALPHA = 0.25
CFG = 1.0
SAMPLER = "euler"

# Canvas: upstream's output limits — 256 to 8192 a side, at most 4096×4096 in
# all, at most 6:1 — on the shared /16 grid.
CANVAS = {
    "min_short_edge": 256,
    "max_short_edge": 4096,
    "max_long_edge": 8192,
    "max_pixels": 4096 * 4096,
    "min_ratio": 1 / 6,
    "max_ratio": 6.0,
}

# Snapback's defaults — core's node defaults, which are upstream's.
SNAPBACK = {"change_threshold": 15.0, "blur": 8.0, "feather": 60.0, "shade_match": True}

# The blob's switches. Snapback is on unless written off; the magic prompt is
# off unless written on, and its seed is derived unless pinned.
SNAPBACK_FIELD = "snapback"
MAGIC_FIELD = "magic"
MAGIC_SEED_FIELD = "magic_seed"

# `Ideogram46MagicPrompt`'s sampling, its own defaults — the LoRA's.
MAGIC_ROW = {"max_length": 2048, "temperature": 0.7, "top_k": 20, "top_p": 0.8}

MAGIC_NEEDS_LORA = (
    "The magic prompt is on and no magic-prompt LoRA has been picked. Open the "
    "pre-stage node's 'weights' control and choose "
    "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16 from models/loras, or "
    "turn the magic prompt off.")

# Re-exported for the tests: the schedule this family hands the scheduler.
sigmas = _schedule.sigmas


def plan(data):
    """The blob's arch-specific decisions -> (checkpoint field, schedule).

    One checkpoint, no turbo pill, one preset. The schedule block starts as
    the scheduler's shape; `compile_still` adds what only the compile can know
    (the pictures' sizes, whether this is an edit, the magic prompt).
    """
    return "model", {"mu": MU, "std": STD, "alpha": ALPHA}


def fit_reference(width, height):
    """A picture's size -> the size the model reads it at, upstream's way:
    downscaled (never up) to `REF_MAX_PIXELS` with the aspect kept, then both
    sides floored to the 32 px grid. 1000×750 -> 992×736."""
    if width * height > REF_MAX_PIXELS:
        scale = math.sqrt(REF_MAX_PIXELS / (width * height))
        width, height = int(width * scale), int(height * scale)
    return width // REF_GRID * REF_GRID, height // REF_GRID * REF_GRID


def tokens(width, height):
    """What a fitted picture costs: one token per 32×32 tile."""
    return (width // REF_GRID) * (height // REF_GRID)


def check_reference(n, source, fitted):
    """Refuse a picture the model refuses, naming it and the rule."""
    from ...compile import CompileError

    width, height = fitted
    if min(width, height) < REF_MIN_SIDE:
        raise CompileError(
            f"picture {n} is {source[0]}×{source[1]}, and Ideogram 4.6 reads a "
            f"picture only from {REF_MIN_SIDE} px a side — attach a bigger one")
    if max(width, height) > REF_MAX_SIDE:
        raise CompileError(
            f"picture {n} comes to {width}×{height}, and Ideogram 4.6 reads at most "
            f"{REF_MAX_SIDE} px a side — crop it")
    # The ratio on the picture's own sides: the /32 floor can tip an exact 6:1
    # (6000×1000 -> 5984×992) past the line it was on.
    if max(source) / min(source) > REF_MAX_RATIO:
        raise CompileError(
            f"picture {n} is {source[0]}×{source[1]}, wider than the 6:1 Ideogram "
            f"4.6 reads — crop it")


def fit_budget(sizes, hold_first=False):
    """The fitted sizes, scaled down together until they are inside the token
    budget. Unchanged where they already are.

    Evenly, by one factor, so no picture is singled out — except that an edit in
    place holds its first picture (`hold_first`) at full size while the others
    can make the room, because the render is drawn at that size and compared
    with it afterwards. No side goes under `REF_MIN_SIDE`, the smallest the
    model reads; a set so large that all of them stand there and still pass the
    budget is sent as it is, past what upstream says the model was fitted to.
    """
    def total(chosen):
        return sum(tokens(*size) for size in chosen)

    def shrunk(size, factor):
        # Both sides by one factor, stopped where the short one is at the
        # model's smallest, so a wide picture keeps its shape.
        factor = min(1.0, max(factor, REF_MIN_SIDE / min(size)))
        return tuple(int(side * factor + 1e-6) // REF_GRID * REF_GRID for side in size)

    def scaled(factor, held):
        return [size if slot < held else shrunk(size, factor)
                for slot, size in enumerate(sizes)]

    if total(sizes) <= REF_TOKEN_BUDGET:
        return list(sizes)
    held = 1 if hold_first and total(scaled(0.0, 1)) <= REF_TOKEN_BUDGET else 0
    low, high = 0.0, 1.0
    for _ in range(24):
        middle = (low + high) / 2
        if total(scaled(middle, held)) <= REF_TOKEN_BUDGET:
            low = middle
        else:
            high = middle
    return scaled(low, held)


def magic_seed(prompt, refs):
    """The magic prompt's seed where none is pinned: derived from the prose and
    the pictures, never from the sampler's seed — a retake on a new seed is the
    same caption, so the caption cannot move with it."""
    digest = hashlib.blake2b(("\x1f".join([prompt, *refs])).encode(), digest_size=6).digest()
    return int.from_bytes(digest, "big")


def _picture_size(payload, slot, filename, image_size_lookup):
    from ... import crop as framing
    from ...compile import CompileError

    entry = (payload.framing or {}).get(f"ref:{slot}")
    if entry:
        return tuple(framing.size(entry["size"], framing.parse(entry["crop"], f"picture {slot + 1}")))
    if image_size_lookup is None:
        raise CompileError("Ideogram 4.6 sizes its pictures before queueing, and no "
                           "size could be looked up")
    return tuple(image_size_lookup(filename))


def require_support():
    """Refuse a core that does not know Ideogram 4.6 yet.

    Keyed off the snapback node: it and the scheduler's `alpha` input landed
    together (ComfyUI v0.48), and the magic-prompt node with them.
    """
    import nodes

    if "Ideogram46Snapback" not in nodes.NODE_CLASS_MAPPINGS:
        raise ValueError(
            "This ComfyUI does not know Ideogram 4.6 yet (no Ideogram46Snapback "
            "node). Update ComfyUI and restart.")


def check_model(path, filename):
    """Refuse an Ideogram 4.0 checkpoint here — it would ignore every picture
    without a word. See `ideogram4/checkpoint.py`."""
    from ..ideogram4 import checkpoint

    checkpoint.check(path, filename, want_46=True)


def emit_graph(graph, payload, sampling, weights, clip, vae, model, unique_id,
               filename_prefix):
    """The sampler branch over the shared prologue's loaders."""
    from ... import manypictures, render_image

    sched = payload.schedule
    if sched.get("shrunk"):
        log.info("Continuity: %d reference pictures are past Ideogram 4.6's %d-token budget at "
                 "their own size, so they are read smaller", len(payload.refs), REF_TOKEN_BUDGET)
    pictures = [render_image.load_picture(graph, payload, f"ref:{i}", name)
                for i, name in enumerate(payload.refs)]

    # The caption. With the magic switch, core's node writes it from the prose
    # and the pictures over the encoder with the magic LoRA on — a separate
    # patch of the same loaded file — and the encode below reads it on the
    # bare encoder. Without, the compile already wrapped the prose.
    text, caption = payload.prompt, None
    magic = sched.get("magic")
    if magic:
        if not weights.get("magic_lora"):
            raise ValueError(MAGIC_NEEDS_LORA)
        if payload.refs:
            _check_magic_vision(weights)
        lora_clip = graph.node("LoraLoader", model=model, clip=clip,
                               lora_name=weights.get("magic_lora"),
                               strength_model=0.0, strength_clip=1.0).out(1)
        inputs = {"clip": lora_clip, "prompt": payload.prompt, "seed": magic["seed"],
                  **MAGIC_ROW}
        if not pictures:
            # Framed for the canvas: only the aspect is read, and only without
            # pictures.
            inputs.update({"width": payload.width, "height": payload.height})
        text = caption = manypictures.emit(graph, "Ideogram46MagicPrompt", pictures,
                                           **inputs).out(0)

    positive = graph.node("CLIPTextEncode", clip=clip, text=text).out(0)
    for (width, height), image in zip(sched.get("refs") or [], pictures):
        scaled = graph.node("ImageScale", image=image, upscale_method="lanczos",
                            width=width, height=height, crop="disabled").out(0)
        latent = graph.node("VAEEncode", pixels=scaled, vae=vae).out(0)
        positive = graph.node("ReferenceLatent", conditioning=positive,
                              latent=latent).out(0)

    # No CFG: at cfg 1 the negative is never evaluated, so there is none. A
    # raised cfg is an experiment, and gets the zeroed copy every cfg-1 family
    # here samples against.
    if sampling.cfg == 1.0:
        guider = graph.node("BasicGuider", model=model, conditioning=positive).out(0)
    else:
        negative = graph.node("ConditioningZeroOut", conditioning=positive).out(0)
        guider = graph.node("CFGGuider", model=model, positive=positive,
                            negative=negative, cfg=sampling.cfg).out(0)

    sigmas_ = graph.node("Ideogram4Scheduler", steps=sampling.steps,
                         width=payload.width, height=payload.height,
                         mu=sched["mu"], std=sched["std"], alpha=sched["alpha"]).out(0)
    if payload.init is not None and payload.init["denoise"] < 1.0:
        # img2img on the custom schedule, as on 4.0: keep the tail of the sigmas.
        latent, denoise = render_image.emit_latent(graph, payload, vae,
                                                   "EmptyFlux2LatentImage")
        sigmas_ = graph.node("SplitSigmasDenoise", sigmas=sigmas_, denoise=denoise).out(1)
    else:
        # Empty at full denoise, the promoted first picture included: it
        # reaches the model as a reference latent.
        latent = graph.node("EmptyFlux2LatentImage", width=payload.width,
                            height=payload.height, batch_size=1).out(0)

    sampled = graph.node(
        "SamplerCustomAdvanced",
        noise=graph.node("RandomNoise", noise_seed=sampling.seed).out(0),
        guider=guider,
        sampler=graph.node("KSamplerSelect", sampler_name=sampling.sampler_name).out(0),
        sigmas=sigmas_, latent_image=latent,
    )

    post = None
    if sched.get("edit") and sched.get("snapback") and pictures:
        # The unresized first picture: core resizes the /32 render back to it
        # before comparing, so the saved file is the picture's exact size.
        def post(graph_, image):
            return graph_.node("Ideogram46Snapback", image=image, reference=pictures[0],
                               **SNAPBACK).out(0)

    render_image.emit_tail(graph, sampled.out(0), vae, unique_id, filename_prefix,
                           request=payload.neural, screens=payload.screens,
                           post_decode=post, caption=caption)


def _check_magic_vision(weights):
    """Refuse a text-only encoder under the magic prompt with pictures: the
    render reads them as latents and would not care, but the magic prompt
    reads them through the vision tower, and without one it would write an
    edit caption about pictures it never saw. `None` (unreadable) passes, as
    in `render_image.check_vision`."""
    import folder_paths

    from ... import visionweights

    filename = weights.get("clip")
    if visionweights.has_vision(folder_paths.get_full_path("text_encoders", filename)) is not False:
        return
    raise ValueError(
        f"{filename} is the text-only cut of Qwen3-VL — the magic prompt reads the "
        "pictures through the vision tower, and this file has none. Pick the full "
        "VL encoder, or turn the magic prompt off.")


def compile_still(data, image_size_lookup=None):
    """The uniform still surface — see `families/registry.py`.

    The shared `compile_prestage`, then what only this family adds: each
    picture's size inside the budget, the edit canvas, the switches, and
    the caption the prompt becomes.
    """
    import dataclasses

    from ... import compile_image
    from . import caption

    payload = compile_image.compile_prestage(data, sys.modules[__name__],
                                             image_size_lookup)
    fitted_sizes = []
    for slot, filename in enumerate(payload.refs):
        source = _picture_size(payload, slot, filename, image_size_lookup)
        fitted = fit_reference(*source)
        check_reference(slot + 1, source, fitted)
        fitted_sizes.append(fitted)

    width, height = payload.width, payload.height
    edit = bool(payload.refs and payload.init is not None
                and payload.init["denoise"] >= 1.0
                and payload.init["filename"] == payload.refs[0])
    # An edit on another shape than the picture's is a new picture made from it:
    # there is no pixel for pixel to draw or to snap back to.
    shape = compile_image.aspect_source(data)
    if shape == "pill" or (shape and shape["filename"] != payload.refs[0]):
        edit = False
    if edit:
        # Upstream's rule: the output is the first picture's size, generated at
        # the /32 floor of it and resized back by the snapback node.
        width, height = fitted_sizes[0]
    sizes = fit_budget(fitted_sizes, hold_first=edit)

    schedule = {**payload.schedule, "refs": [list(s) for s in sizes]}
    if sizes != fitted_sizes:
        schedule["shrunk"] = True
    if edit:
        schedule["edit"] = True
        schedule["snapback"] = data.get(SNAPBACK_FIELD) is not False
    if data.get(MAGIC_FIELD) is True:
        pinned = data.get(MAGIC_SEED_FIELD)
        seed = (int(pinned) if isinstance(pinned, int) and not isinstance(pinned, bool)
                and pinned >= 0 else magic_seed(payload.prompt, payload.refs))
        schedule["magic"] = {"seed": seed}
        prompt = payload.prompt
    else:
        prompt = caption.format_prompt(payload.prompt, bool(payload.refs))

    return dataclasses.replace(payload, prompt=prompt, width=width, height=height,
                               schedule=schedule)


def emit_still(data, plan, sampling, unique_id):
    """The uniform still surface over the shared `render_image.emit`."""
    from ... import outputs, render_image, settings
    from . import declare

    weights = render_image.ImageWeights.from_blob(data, sys.modules[__name__])
    return render_image.emit(plan, weights, sampling, unique_id,
                             sys.modules[__name__],
                             filename_prefix=outputs.image(
                                 data, settings.image_prefix(declare.ID)))
