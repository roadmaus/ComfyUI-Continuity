"""MOSS-Image's own half of an image render: the constants and the sampler
branch.

The shared flow — prompt, triggers, the init image, the /16 canvas — is
`compile_image.compile_prestage` and `render_image.emit`, which take this
module as the `family` and read the declarations below. What stays here is
what only MOSS-Image knows: it sees pictures through its text
encoder, and an edit LoRA gets them as reference latents too, in the layout it
was trained with (`EDIT_FORMATS`, `reads_latents`); its unconditional pass runs
with one layer skipped, which is the model card's guidance rather than a
tuning of ours; and its text encoder has to be a file core can recognise,
which not every published cut is (`check_clip`).

Everything it emits is core's (Comfy-Org/ComfyUI#17095). The schedule is not
emitted at all: `supported_models.MOSSImage` already carries the card's shift
of 5 at a timestep multiplier of 1. The `ModelSamplingSD3` node the community
workflows put in front of the sampler is a different statement — it builds the
same shift at a multiplier of 1000, which is what the third-party plugin's DiT
reads and not what core's does, so copied onto core's model it would hand
every block a timestep a thousand times too large.
"""

import re
import sys

ARCH = "moss"

# Which weights fields this architecture has. One DiT and no speed axis: the
# published 8-step distillations (data-space DMD) only work under their own
# sampler loop — every step re-mixes the same starting noise with the previous
# clean estimate through a learned matrix — and their own cards say a stock
# sampler at 8 steps and cfg 1 is not equivalent. No turbo pill until core
# can sample one.
FIELDS = ("model", "clip", "vae")

# Which VAE the `vae` field has to hold, checked off the file's header before
# the render is queued — see `vaekind`. The Flux 2 VAE (the card ships its
# small decoder); Klein's and Ideogram's file is the same one.
VAE_KIND = "flux2"

# What CLIPLoader calls the Qwen3.5-9B encoder these weights read prose
# through. Core only routes a Qwen3.5 *9B* to MOSS's tokenizer under this
# type — the chat template with an open think block, last hidden state.
CLIP_TYPE = "moss_image"

# What an attached picture is called. The card's weights are text to image, but
# their text encoder is a vision model, so a picture shown to it steers them.
# Reference latents are read by an edit LoRA on the stack, or a checkpoint with
# one merged in, and by nothing else (`reads_latents`).
REFS_NOUN = ("picture", "pictures")

# `Picture 1` can be the picture changed: it sets the canvas, and the latent
# starts empty because the picture arrives as a reference (`emit_graph`).
EDITS_FIRST_REF = True

# The node the pictures go through, and how an edit LoRA was trained to see
# them — core's own three names. ai-toolkit's layout shows each picture to the
# text encoder and to the DiT; its `kv_cache` option decides whether the
# pictures also attend to the image being made. Moss-Image-Edit's shows them to
# the DiT alone. Nothing in a LoRA file says which, so the blob may
# (`EDIT_FORMAT_FIELD`), and a filename that names the second is taken at its
# word where the blob does not.
EDIT_NODE = "TextEncodeMOSSImageEdit"
EDIT_FORMATS = ("ai-toolkit", "ai-toolkit (kv_cache off)", "Moss-Image-Edit")
DEFAULT_EDIT_FORMAT = EDIT_FORMATS[0]
EDIT_FORMAT_FIELD = "ref_format"
EDIT_FORMAT_HINTS = (("moss-image-edit", "Moss-Image-Edit"),)
# Which of them put the pictures in front of the text encoder.
VISION_FORMATS = EDIT_FORMATS[:2]

# Each picture's working size before it is encoded: the edit node reads what it
# is given ("scale them first"), and the weights were trained around 1 MP.
REFS_MEGAPIXELS = 1.0

# The tell core's Qwen3.5 detection reads (`sd.detect_te_model`), with and
# without the `model.` in front of it. Some community repacks of the MOSS
# encoder save the keys without it; core's detection then finds nothing it
# knows, falls through to loading the file as a CLIP-L, and the render dies
# inside the DiT's text projection on a 768-wide conditioning — after the
# 18 GB of weights have been read. The header says so before anything loads.
QWEN35_KEY = "model.language_model.layers.0.linear_attn.A_log"
QWEN35_KEY_BARE = "language_model.layers.0.linear_attn.A_log"

# The guidance the card ships: the unconditional pass runs with layer 22
# (zero-based) skipped, the release pipeline's `uncond_skip_layers=[22]`.
# Core's `SkipLayerGuidanceDiTSimple` is the same statement — it touches the
# uncond pass only, and MOSS's blocks answer to its `("single_block", i)`
# patches. Over the whole schedule, as the card runs it.
UNCOND_SKIP_LAYERS = "22"

# The sampler row the card ships: flow-matching Euler, 50 steps at cfg 3,
# shift 5 (detected, see the module header). `simple` over that shifted flow
# is the release scheduler's linear timesteps; the card's 30 is the floor of
# the range it recommends, 50 is the default it runs.
MOSS_BASE = {"steps": 50, "cfg": 3.0, "sampler_name": "euler", "scheduler": "simple"}


def plan(data):
    """The blob's arch-specific decisions -> (checkpoint field, schedule).

    One checkpoint, and the schedule is core's detection. What rides along is
    the edit LoRA's picture layout where the blob names one.
    """
    from ...compile import CompileError

    chosen = data.get(EDIT_FORMAT_FIELD)
    if chosen is None:
        return "model", {}
    if chosen not in EDIT_FORMATS:
        raise CompileError(f"unknown MOSS-Image edit format {chosen!r} — "
                           f"{', '.join(EDIT_FORMATS)}")
    return "model", {EDIT_FORMAT_FIELD: chosen}


def edit_format(payload):
    """The layout this render's pictures are encoded in: the blob's, else the
    one a LoRA on the stack is named after, else ai-toolkit's."""
    chosen = payload.schedule.get(EDIT_FORMAT_FIELD)
    if chosen:
        return chosen
    for entry in payload.loras:
        name = re.sub(r"[\s_.-]+", "-", entry["name"].lower())
        for needle, layout in EDIT_FORMAT_HINTS:
            if needle in name:
                return layout
    return DEFAULT_EDIT_FORMAT


def reads_latents(payload, checkpoint):
    """Whether these weights were trained on reference latents: the blob names
    the layout they were trained with, or a LoRA on the stack or the checkpoint
    says in its filename that it edits."""
    return _has_edit(payload.schedule.get(EDIT_FORMAT_FIELD), payload.loras, checkpoint)


def _has_edit(chosen, loras, checkpoint):
    names = [checkpoint or "", *(entry["name"] for entry in loras)]
    return bool(chosen or any("edit" in name.lower() for name in names))


def follows_refs(data, loras):
    """`reads_latents`, asked of the still's blob before there is a payload —
    see `registry.refs_followed`."""
    side = (data.get("models") or {}).get(ARCH) or {}
    return _has_edit(data.get(EDIT_FORMAT_FIELD), loras, side.get("model"))


def refs_need_vision(payload):
    """Whether this render shows its pictures to the text encoder at all — see
    `render_image.check_vision`."""
    return edit_format(payload) in VISION_FORMATS


def require_edit():
    """Refuse pictures on a core without the node that encodes them."""
    import nodes

    if EDIT_NODE not in nodes.NODE_CLASS_MAPPINGS:
        raise ValueError(
            "This ComfyUI cannot show MOSS-Image a picture yet (no "
            f"{EDIT_NODE} node). Update ComfyUI and restart, or take the "
            "pictures off."
        )


def require_support():
    """Refuse a core that does not know MOSS-Image yet — see krea2's twin.

    Keyed off what is registered rather than a version number: `CLIPLoader`
    learning the type arrived with the model, and the guidance node is the
    one this branch cannot sample the card's row without.
    """
    import nodes

    declared = nodes.NODE_CLASS_MAPPINGS["CLIPLoader"].INPUT_TYPES()
    types = declared.get("required", {}).get("type", [[]])[0]
    if CLIP_TYPE not in types or "SkipLayerGuidanceDiTSimple" not in nodes.NODE_CLASS_MAPPINGS:
        raise ValueError(
            "This ComfyUI does not know MOSS-Image yet (no 'moss_image' "
            "CLIPLoader type). Update ComfyUI and restart."
        )


def check_clip(path, filename):
    """Refuse an encoder core will not recognise as Qwen3.5 — see `QWEN35_KEY`.

    Only the one positive tell: a file that could not be read, or that is some
    other encoder entirely, is left to the loader, which names its own errors.
    """
    from ... import visionweights

    if not path or not path.lower().endswith((".safetensors", ".sft")):
        return
    try:
        header = visionweights.safetensors_header(path)
    except (OSError, ValueError):
        return
    if header and QWEN35_KEY_BARE in header and QWEN35_KEY not in header:
        raise ValueError(
            f"{filename} saves its weights without the 'model.' key prefix, "
            f"and ComfyUI's text-encoder loader does not recognise it as "
            f"Qwen3.5 that way — it only loads through the MOSS-Image plugin's "
            f"own loader. Pick Comfy-Org's qwen3.5_9b file from "
            f"models/text_encoders instead."
        )


def emit_graph(graph, payload, sampling, weights, clip, vae, model, unique_id,
               filename_prefix):
    """The sampler branch over the shared prologue's loaders."""
    from ... import manypictures, render_image

    if payload.refs:
        require_edit()
        # resolution_steps is always sent: it is required on current cores and
        # a prompt that omits it gets no default. 16 is the canvas's own snap.
        pictures = [graph.node("ImageScaleToTotalPixels",
                               image=render_image.load_picture(graph, payload, f"ref:{i}", name),
                               upscale_method="lanczos", megapixels=REFS_MEGAPIXELS,
                               resolution_steps=16).out(0)
                    for i, name in enumerate(payload.refs)]

        # Without a VAE the node shows them to the text encoder alone.
        wired = {"vae": vae} if reads_latents(payload, weights.get(payload.checkpoint_field)) else {}

        def encode(text):
            return manypictures.emit(graph, EDIT_NODE, pictures, clip=clip, **wired,
                                     prompt=text, edit_format=edit_format(payload),
                                     image_strength=1.0).out(0)
    else:
        def encode(text):
            return graph.node("CLIPTextEncode", clip=clip, text=text).out(0)

    positive = encode(payload.prompt)
    if sampling.cfg == 1.0:
        # The sampler never evaluates the unconditional at cfg 1, so neither
        # the empty-prompt encode nor the layer skip below would be read.
        negative = graph.node("ConditioningZeroOut", conditioning=positive).out(0)
    else:
        # The card's negative is the empty prompt, encoded — not a zeroed copy —
        # and on an edit it is shown the same pictures.
        negative = encode("")
        model = graph.node("SkipLayerGuidanceDiTSimple", model=model,
                           double_layers="", single_layers=UNCOND_SKIP_LAYERS,
                           start_percent=0.0, end_percent=1.0).out(0)

    latent, denoise = render_image.emit_latent(graph, payload, vae,
                                               "EmptyFlux2LatentImage",
                                               promoted_empty=True)
    sampled = graph.node(
        "KSampler", model=model, positive=positive, negative=negative,
        latent_image=latent, seed=sampling.seed, steps=sampling.steps,
        cfg=sampling.cfg, sampler_name=sampling.sampler_name,
        scheduler=sampling.scheduler, denoise=denoise,
    )
    render_image.emit_tail(graph, sampled.out(0), vae, unique_id, filename_prefix,
                           request=payload.neural, screens=payload.screens)


def compile_still(data, image_size_lookup=None):
    """The uniform still surface — see `families/registry.py`. The flow is the
    shared `compile_image.compile_prestage`, handed this module as the family."""
    from ... import compile_image

    return compile_image.compile_prestage(data, sys.modules[__name__],
                                          image_size_lookup)


def emit_still(data, plan, sampling, unique_id):
    """The uniform still surface over the shared `render_image.emit`."""
    from ... import outputs, render_image, settings
    from . import declare

    weights = render_image.ImageWeights.from_blob(data, sys.modules[__name__])
    return render_image.emit(plan, weights, sampling, unique_id,
                             sys.modules[__name__],
                             filename_prefix=outputs.image(
                                 data, settings.image_prefix(declare.ID)))
