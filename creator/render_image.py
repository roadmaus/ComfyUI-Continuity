"""One image generation, as a graph. The PreStage's half of `render.py`.

The PreStage owns its sampler for the reason the Creator does: a node that
samples has to *be* the sampler, and ComfyUI has no way to say that except by
returning a subgraph. Unlike the video render there is no segment worker node —
an image render is loaders, an encode, a sampler and a decode, all of which are
core's, so the graph is emitted from core nodes directly and core's caching
falls out per node (an unchanged prompt re-decodes nothing).

This is the *shared* half: the loaders, the LoRA patching, the starting
latent and the save tail that every image family's graph is built around. The
sampler shape between them is the family's own — `emit` takes the family
module and hands off to its `emit_graph`, so Krea 2's `KSampler` branch lives
in `families/krea2/still.py` and Ideogram's dual-model
`SamplerCustomAdvanced` branch in `families/ideogram4/still.py`, both taken
verbatim from the official ComfyUI templates rather than invented.

The weights are named in the blob per architecture, so switching the model
pill never forgets the other side's files — the same reason `models.Weights`
keeps both video checkpoints.
"""

import dataclasses
import hashlib
from dataclasses import dataclass, field

from . import models as core, neural, outputs
from .compile import CompileError
from .models import is_gguf, loader_for

SAVE_NODE = "MiniMaxH3SaveImage"

# The preview override wants a playback rate for the animated clip it makes of a
# video latent. A still has one frame and no such clip; this is what gets passed
# so the required input has a number.
PREVIEW_FPS = 24.0


def default_prefix(family):
    """Where `family`'s stills land when the caller names nowhere.

    A folder per family under the stills shelf — `outputs` owns the shape of
    that tree and what a typed prefix is allowed to be, and the family owns its
    name. `family` is a family id — `emit` below takes the still *module* and
    maps its `ARCH` through the registry, because "minimax" is the pre-stage's
    permanent alias for MiniMax H3 Image and not a folder anybody should see.

    Every real caller passes a prefix: they resolve the setting above the graph,
    so an unusable one stops the queue before anything is sampled. This is the
    save node's own widget default and what a hand-driven `emit` gets.
    """
    from .families import registry

    return outputs.default_image(family, registry.OUTPUT_STEM[family])


# Which directory each pickable field browses — ComfyUI's own folder keys, and
# the listing route hands the same map to the frontend.
FOLDERS = {
    "model": "diffusion_models",
    "turbo_model": "diffusion_models",
    "uncond_model": "diffusion_models",
    "clip": "text_encoders",
    "vae": "vae",
    # A model patch rather than a ControlNet: core's `ModelPatchLoader` browses
    # this folder, and the Fun branches for the image DiTs load through it.
    "control": "model_patches",
    # A LoRA over the text encoder, read by a node in the graph rather than
    # patched on the DiT: Ideogram 4.6's magic prompt.
    "magic_lora": "loras",
}

# The core loader each field is emitted through, before `loader_for` swaps it
# for a GGUF or ComfyUI-MultiGPU class. This is the still side's answer to a
# `models.Slot`'s `loader`, and what decides which fields can be pinned to a
# device: the three DiT fields, the encoder and the VAE can; the ControlNet
# branch is a `ModelPatchLoader`, which the MultiGPU pack does not wrap.
LOADERS = {
    "model": "UNETLoader",
    "turbo_model": "UNETLoader",
    "uncond_model": "UNETLoader",
    "clip": "CLIPLoader",
    "vae": "VAELoader",
    "control": "ModelPatchLoader",
    "magic_lora": "LoraLoader",
}

LABEL = {
    "model": "the checkpoint",
    "turbo_model": "the Turbo checkpoint",
    "uncond_model": "the unconditional checkpoint",
    "clip": "the text encoder",
    "vae": "the VAE",
    "control": "the ControlNet branch",
    "magic_lora": "the magic-prompt LoRA",
}

@dataclass(frozen=True)
class ImageWeights:
    """The files the node was pointed at for one architecture.

    Unset is the normal state of a freshly spawned node, so this validates at
    emit time and names the empty field — the same contract `models.Weights`
    holds for the video side.
    """

    arch: str
    files: dict = field(default_factory=dict)
    dtype: str = "default"
    # `{field: "cuda:1"}`, through ComfyUI-MultiGPU — `models.Weights.devices`
    # for a still. Empty is the normal state and means wherever ComfyUI would
    # have put it.
    devices: dict = field(default_factory=dict)

    @classmethod
    def from_blob(cls, data, family):
        """The `models` block of a prestage_data blob, for `family`'s arch.

        The block is `{krea2: {...}, ideogram4: {...}, dtype}` — per-arch
        sub-blocks so flipping the model pill never forgets the other side.
        Which fields a side carries is the family's declaration.

        A side's `devices` is per arch too, for the files' own reason: a pin
        names a field, and `model` on one arch is not the file it is on
        another. Read through `models.pinned_devices`, the rule the video
        block's pins go through.
        """
        arch = family.ARCH
        block = (data or {}).get("models")
        if not isinstance(block, dict):
            block = {}
        side = block.get(arch)
        if not isinstance(side, dict):
            side = {}
        files = {}
        for name in family.FIELDS:
            value = side.get(name)
            if isinstance(value, str) and value.strip():
                files[name] = value.strip()
        dtype = block.get("dtype")
        devices = core.pinned_devices(side.get("devices"),
                                      {name: LOADERS.get(name) for name in family.FIELDS})
        return cls(arch=arch,
                   files=files,
                   dtype=dtype if isinstance(dtype, str) and dtype else "default",
                   devices=devices)

    def get(self, name):
        return self.files.get(name)

    def device(self, name):
        """Where `name` should be loaded, or None for wherever ComfyUI would —
        `models.Weights.device`, for a still."""
        return self.devices.get(name) or None


def check(weights, payload, family):
    """Refuse now if a file this render needs was never picked — or if the
    VAE that was picked is another model's (`family.VAE_KIND`, via `vaekind`).

    The DiT field is whichever one the payload resolved (`model` or
    `turbo_model`); the unconditional checkpoint is never required, because the
    guider degrades to ordinary CFG without it.
    """
    for name in ("clip", "vae", payload.checkpoint_field):
        if weights.get(name):
            continue
        # Not .capitalize(), which would lowercase "Turbo" mid-label.
        label = LABEL[name][0].upper() + LABEL[name][1:]
        raise ValueError(
            f"{label} has not been picked. Open the "
            f"pre-stage node's 'weights' control and choose a file from "
            f"models/{FOLDERS[name]}."
        )
    if payload.control is not None:
        # Before the VAE header read, for `check`'s own reason: everything the
        # blob alone can refuse is refused before anything is read off disk.
        family.require_control()
        # A family whose guide is a mask rather than a branch loads nothing for
        # it (`CONTROL_WEIGHTS = False` — MiniMax H3 Image's inpainting, where
        # the matte is the sampler's noise mask), so there is no file to ask for.
        if getattr(family, "CONTROL_WEIGHTS", True) and not weights.get("control"):
            raise ValueError(
                "This still has a guide on it and no ControlNet branch has been "
                "picked. Open the pre-stage node's 'weights' control and choose a "
                f"file from models/{FOLDERS['control']} — the family's Fun "
                "ControlNet-Union — or take the guide off."
            )
    import folder_paths

    from . import vaekind

    vaekind.check(folder_paths.get_full_path(FOLDERS["vae"], weights.get("vae")),
                  family.VAE_KIND, weights.get("vae"))
    # A family whose encoder ships in cuts core cannot all load says which by
    # the header, the same way the VAE is refused above (`moss.still.check_clip`).
    check_clip = getattr(family, "check_clip", None)
    if check_clip:
        check_clip(folder_paths.get_full_path(FOLDERS["clip"], weights.get("clip")),
                   weights.get("clip"))
    # And a family whose checkpoint shares its filename shape with another
    # family's weights says which is which off the file's table — the two
    # Ideograms, where the wrong file renders without a word
    # (`ideogram4/checkpoint.py`).
    check_model = getattr(family, "check_model", None)
    if check_model:
        name = payload.checkpoint_field
        check_model(folder_paths.get_full_path(FOLDERS[name], weights.get(name)),
                    weights.get(name))


def check_vision(weights, payload, family):
    """Refuse a text-only encoder on a render that has pictures to encode.

    Both VL encoders ship in two cuts, and the text-only one is the same
    filename shape as the other: it loads, it tokenizes the sentence, and then
    the reference images reach a vision tower that is not in the file. Nothing
    errors — the render just quietly ignores every picture it was given, which
    is the failure this pack exists to make impossible, so it is caught here
    instead of noticed in the output.

    Only on a render that actually carries references: a text-to-image still on
    the same weights has nothing to encode and no reason to care. And only on a
    family whose references go *through* the encoder — Flux 2 Klein's arrive as
    VAE latents chained onto the conditioning, its matched encoder is the
    text-only Qwen3, and refusing that file would ground every reference render
    the family can do (`REFS_NEED_VISION`). `has_vision` answers `None` for a
    file it could not read, and that is deliberately not a refusal — see
    `visionweights`.
    """
    if not payload.refs or not getattr(family, "REFS_NEED_VISION", True):
        return
    # A family whose edit LoRAs differ on it answers per render — MOSS-Image.
    per_render = getattr(family, "refs_need_vision", None)
    if per_render is not None and not per_render(payload):
        return
    import folder_paths

    from . import visionweights

    filename = weights.get("clip")
    path = folder_paths.get_full_path("text_encoders", filename)
    if visionweights.has_vision(path) is not False:
        return
    raise ValueError(
        f"{filename} is the text-only cut of this encoder — it has no vision "
        f"tower, so the references would not be read at all. Pick the full VL "
        f"encoder from models/{FOLDERS['clip']}, or clear the references."
    )


def edit_seed(sampling, payload, family):
    """`sampling` with the seed an edit actually samples on.

    On a family whose first picture is the one edited (`EDITS_FIRST_REF`),
    every attached picture reaches the model as a reference latent and the
    sampler starts from an empty latent — so the render is *nothing but* the
    noise the seed makes and the pictures it is told to change. Hand it the
    seed that made one of those pictures and it collapses back onto the
    picture: the same noise that drew it is the strongest possible pull toward
    drawing it again, and the instruction loses. That is the default path a
    user walks — render a still, attach it, write what changes, press Render
    with the seed still sitting in the widget — and on the lab it produced a
    sharpened copy with the edit ignored, on every one of three edit families,
    until the seed moved.

    So the seed the sampler sees is derived from the widget's seed *and* the
    pictures: the same widget value and the same pictures give the same render
    (a re-queue is still a cache hit), and no render can start from the noise
    that made a picture it is attached to. Only where there are pictures on
    such a family; a text-to-image still keeps the widget's seed exactly, and
    so does every family whose references are not the subject.
    """
    if not payload.refs or not getattr(family, "EDITS_FIRST_REF", False):
        return sampling
    digest = hashlib.blake2b((f"{sampling.seed}:" + "|".join(payload.refs)).encode(),
                             digest_size=8).digest()
    return dataclasses.replace(sampling, seed=int.from_bytes(digest, "big"))


# Each field's filename input on its core loader. GGUF's loaders and
# MultiGPU's wrappers keep the same names, which is why one table serves all
# three classes.
LOADER_INPUT = {"UNETLoader": "unet_name", "CLIPLoader": "clip_name",
                "VAELoader": "vae_name"}


def emit_loader(graph, weights, name, **extra):
    """One field's loader -> its output socket, on the device it was pinned to.

    The still side of `models.Links._loader`, and through the same
    `loader_for`: a `.gguf` filename swaps the class for ComfyUI-GGUF's, a
    pinned device swaps whatever that produced for its ComfyUI-MultiGPU
    subclass, and with neither the core loader is emitted unchanged — so a still
    nobody asked to quantize or split never depends on another pack.
    `weight_dtype` is only the core DiT loader's input; a quantized file's
    precision was decided when it was quantized. `extra` is the loader's fixed
    inputs, e.g. `CLIPLoader`'s `type`.
    """
    filename = weights.get(name)
    loader = LOADERS[name]
    node_id, pin = loader_for(loader, weights.device(name), filename)
    if loader == "UNETLoader" and not is_gguf(filename):
        extra = {**extra, "weight_dtype": weights.dtype}
    return graph.node(node_id, **{LOADER_INPUT[loader]: filename}, **extra, **pin).out(0)


def emit_unet(graph, weights, name):
    """One DiT loader — `emit_loader` for one of the three DiT fields. Kept by
    name because Ideogram's branch loads its unconditional checkpoint here."""
    return emit_loader(graph, weights, name)


def manifest_weight(name, ui, *, gguf, required=True):
    """One row of an image family's manifest `weights` -> the dict the frontend
    reads.

    Every still family wrote this dict out for itself, which is how they all
    came to say `"device": False` while the video families derived theirs from
    the slot table. Built here instead, from the same tables the render reads:
    the folder and label from `FOLDERS` / `LABEL`, whether a device can be
    pinned from `LOADERS` against the MultiGPU wrappers. What stays the
    family's is what the family knows — its strings (`ui`: title, help, hints,
    avoid), which of its fields ComfyUI-GGUF can load, and whether a field may
    be left empty (`required`, only written when it may: absent reads as
    required on the frontend).
    """
    row = {
        "id": name,
        "folder": FOLDERS[name],
        "label": LABEL[name],
        "loads": True,
        # No still family routes between checkpoints the way H3's pair is
        # routed: a Turbo file is picked by the turbo pill, not the payload.
        "routed": False,
        "audio": False,
    }
    if not required:
        row["required"] = False
    row.update({
        "gguf": gguf,
        "device": LOADERS.get(name) in core.MULTIGPU,
        "title": ui["title"],
        "help": ui["help"],
        "hints": ui["hints"],
        "avoid": ui.get("avoid", []),
    })
    return row


def emit(payload, weights, sampling, unique_id, family, filename_prefix=None):
    """-> the graph, which the caller finalizes with `render.expanded`.

    `sampling` is a `render.Sampling` — the same widget names as the video
    nodes, meaning the same thing; what each family's branch does with the row
    is its own (Ideogram's schedule ignores `scheduler` outright). `family` is
    the same module `compile_prestage` compiled the payload with.
    """
    from comfy_execution.graph_utils import GraphBuilder

    from .families import registry

    if filename_prefix is None:
        filename_prefix = default_prefix(registry.STILL_ARCHES[family.ARCH])
    if payload.arch != weights.arch:
        raise CompileError("the payload and the weights disagree about the architecture")
    family.require_support()
    check(weights, payload, family)
    check_vision(weights, payload, family)

    graph = GraphBuilder()

    # Every loader through `emit_loader`, so a device pinned in the weights
    # popover moves it exactly as it moves the video node's.
    clip = emit_loader(graph, weights, "clip", type=family.CLIP_TYPE)
    vae = emit_loader(graph, weights, "vae")
    model = emit_unet(graph, weights, payload.checkpoint_field)
    # Model-only, exactly as the official workflows patch these DiTs — there is
    # no text-encoder half to a Krea or Ideogram LoRA.
    for entry in payload.loras:
        model = graph.node("LoraLoaderModelOnly", model=model,
                           lora_name=entry["name"],
                           strength_model=entry["strength"]).out(0)
    # The same preview override the video render is patched with, and here
    # for the same reason: core's previewer paints its frames
    # onto the canvas node over the top of the node body, where the stage card
    # is not, and where the fullscreen editor cannot see them at all. The
    # override broadcasts them instead — `kj_preview_override`, which stage.js
    # reads — and suppresses core's. `preview_frames` is ignored on a 4D image
    # latent, and so is the rate; both are passed because the node requires
    # them. Adds nothing when KJNodes is not installed.
    #
    # Patched here rather than in each family's branch because every wrapper
    # downstream of it clones the patcher and carries it along: Krea's
    # `ModelSamplingFlux` on the reference branch, Ideogram's `CFGOverride` and
    # its guider.
    model = core.graph_preview(graph, model, weights, PREVIEW_FPS)

    family.emit_graph(graph, payload, edit_seed(sampling, payload, family),
                      weights, clip, vae, model, unique_id, filename_prefix)
    return graph


def load_picture(graph, payload, slot, filename):
    """`LoadImage` for one of the payload's pictures, framed if it was. -> socket.

    `slot` is `"ref:<i>"` or `"init"` — the key `compile_image` filed the
    picture's framing under. Every still family loads through here so a crop
    set on a chip reaches the graph on all of them the same way: core's own
    rotate, flip and crop nodes after the load, and nothing at all when the
    picture is used whole.
    """
    from . import crop as framing

    image = graph.node("LoadImage", image=filename).out(0)
    entry = (payload.framing or {}).get(slot)
    if not entry:
        return image
    return framing.nodes(graph, image, framing.parse(entry["crop"], slot), entry["size"])


def emit_latent(graph, payload, vae, empty_node, promoted_empty=False):
    """The starting latent: empty for t2i, the encoded init image for img2img.

    The init is scaled to the resolved canvas rather than the canvas following
    the init exactly — `compile_image` already derived the aspect from the
    image, so this only absorbs the /16 snap. Returns (latent, denoise).

    `promoted_empty` starts an edit in place empty as well: the picture being
    changed is already in the conditioning as a reference, and at full denoise
    an encode of it is noise with an encoder pass behind it.
    """
    init = payload.init
    if init is None or (promoted_empty and payload.refs and init["denoise"] >= 1.0
                        and init["filename"] == payload.refs[0]):
        empty = graph.node(empty_node, width=payload.width, height=payload.height,
                           batch_size=1)
        return empty.out(0), 1.0
    image = load_picture(graph, payload, "init", payload.init["filename"])
    scaled = graph.node("ImageScale", image=image, upscale_method="lanczos",
                        width=payload.width, height=payload.height,
                        crop="center").out(0)
    encoded = graph.node("VAEEncode", pixels=scaled, vae=vae).out(0)
    return encoded, payload.init["denoise"]


def refined(graph, image, request):
    """`image` through the DLSS 5 refine node when `request` asks; else as is.

    `request` is the payload's `neural` dict (`compile_image.neural_block`) or
    None. A dict rather than the object because the payload is a plain,
    comparable, JSON-shaped record — and a dict with `on` false is off.
    """
    if isinstance(request, dict):
        request = neural.Request(**request)
    if not request:
        return image
    from . import neuralpass

    return neuralpass.emit_still(graph, image, request)


def screened(graph, image, screens, unique_id):
    """`image` through the screen node when the still replaces screens; else as
    is. `screens` is the payload's `Screen.to_json()` dicts."""
    if not screens:
        return image
    from .screens import node as screen_node, spec as screen_spec

    return screen_node.emit_still(
        graph, image, [screen_spec.Screen.from_json(s) for s in screens], 0, unique_id)


def emit_tail(graph, samples, vae, unique_id, filename_prefix, request=None, screens=(),
              post_decode=None, caption=None):
    """Decode, refine if asked, and save — reported against the node the user
    is looking at.

    The display-id stamp is the same mechanism `render.emit_tail` uses and
    exists for the same reason: the save node lives in an expanded graph on
    nobody's canvas, and the stamp files its `executed` message under the
    PreStage node so the stage card can show what it just made.

    `request` is the payload's DLSS 5 refiner block (`payload.neural`) or
    None. On, the refine node sits between the decode and the save, so the
    file written is the refined picture and the stage shows it; off or absent,
    the graph is exactly what it was before the refiner existed.

    `screens` is the payload's screens, replaced after the refiner for the
    reason the video pass runs last: the refiner would re-draw their text.

    `post_decode(graph, image) -> image` is the family's own pass over the
    decoded picture, before anything else sees it — Ideogram 4.6's snapback,
    which puts back the pixels an edit did not change. First, so the refiner
    and the screens work on the picture the family meant. None, the default,
    is every other family's graph exactly as it was.

    `caption` is a socket carrying the text the render was drawn from, where
    the graph wrote it itself (Ideogram 4.6's magic prompt): the save node
    files it beside the picture so it can be read back and frozen. None adds
    no input.
    """
    image = graph.node("VAEDecode", samples=samples, vae=vae).out(0)
    if post_decode is not None:
        image = post_decode(graph, image)
    image = refined(graph, image, request)
    image = screened(graph, image, screens, unique_id)
    extra = {"caption": caption} if caption is not None else {}
    save = graph.node(SAVE_NODE, images=image, filename_prefix=filename_prefix, **extra)
    save.set_override_display_id(unique_id)
    return save
