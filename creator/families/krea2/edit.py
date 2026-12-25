"""Krea 2's reference paths as nodes the graph can build.

All are internal, like `ContinuityVDN`: they exist so `still.emit_graph` has
something to wire. Two are the Krea 2 Edit pair's, and with one picture or two
each body is one call into the vendored Krea2Edit classes
(`creator/krea2edit/`), which are never registered themselves. That package's
docstring says what the two halves are and why they are copied. Its classes
have two image sockets; its forward pass and its template take any number, so
past two this module composes the same helpers itself (`_patch_all`) and the
vendored file stays the copy it is.

The third, `ContinuityKrea2ReferenceEncode`, is for everything else:
ai-toolkit's Krea 2 layout, read by core's own model. An edit LoRA or an edit
checkpoint gets the pictures as reference latents too; the base weights, which
were not trained on those, only have them shown to the text encoder.

**Which picture is which.** Upstream's convention, and the training's: with two
references the first is the scene and the second the subject — frame 1 and
frame 2 — and the `ref_boost` / `ref_position` pair applies to the *last* one,
`_a` to those before it. With one reference it is the last, so the subject
dials are the only ones in play. `still.emit_graph` hands the pictures over in
slot order, which `compile_image.cast_into_still` already writes as plain
pictures first and a cast member's after: the scene, then the person.
"""

import math

from comfy_api.latest import io

from ... import manypictures
from . import still

Pictures = io.Custom(manypictures.LIST_TYPE)

# How the pair's pictures are fitted to the canvas -> upstream's option. `crop`
# is what the v1 weights were trained on.
FITS = {"fit": "fit", "crop": "crop (legacy)"}

# ai-toolkit's Krea 2 edit training: what the text encoder is shown each picture
# at, what it is VAE-encoded at, and the grid the latter lands on. Both only
# ever shrink a picture.
VISION_PIXELS = 384 * 384
LATENT_PIXELS = 1024 * 1024
LATENT_STEP = 16
# ...and where its reference tokens sit: after the picture being made, at
# timestep zero. Core's name for it.
REFERENCE_METHOD = "index_timestep_zero"


def _patch_all(model, vae, target, images, fit, boost, boost_a, place, place_a):
    """`Krea2EditModelPatch.patch` for a list of pictures.

    The pixel path alone, which is the only one this pack uses: every picture
    encoded at the target's grid before sampling starts, handed to the vendored
    forward as a list. That forward gives the last one `boost` / `place` and
    the rest the `_a` pair.
    """
    import comfy.patcher_extension

    from ...krea2edit import nodes as port

    patched = model.clone()
    inner = model.model
    cache = {}

    def sources(height, width):
        return [inner.process_latent_in(port._fit_encode_image(
                    image, vae, height, width, cache, (slot, height, width), fit))
                for slot, image in enumerate(images)]

    # Here rather than on the first step, where loading the VAE could push the
    # model being sampled off the card. The cache is keyed by size, so the
    # wrapper below finds these.
    sources(*target["samples"].shape[-2:])

    def wrapper(executor, x, timesteps, context, *args, **kwargs):
        options = kwargs.pop("transformer_options", None)
        if options is None:
            options = next((a for a in reversed(args) if isinstance(a, dict)), {})
        return port.krea2_edit_forward(
            executor.class_obj, x, timesteps, context, sources(*x.shape[-2:]), options,
            ref_boost=boost, ref_boost_a=boost_a, ref_native=fit == "fit",
            pos_mode="stride1" if fit == "fit" else "anchor",
            ref_position=place, ref_position_a=place_a)

    comfy.patcher_extension.add_wrapper_with_key(
        comfy.patcher_extension.WrappersMP.DIFFUSION_MODEL, "krea2_edit", wrapper,
        patched.model_options.setdefault("transformer_options", {}))
    return patched


class ContinuityKrea2EditPatch(io.ComfyNode):
    """The references laid into Krea 2's token sequence as clean frames."""

    @classmethod
    def define_schema(cls):
        places = list(still.PLACEMENTS)
        return io.Schema(
            node_id="ContinuityKrea2EditPatch",
            display_name="Continuity Krea 2 Edit (references)",
            category="Continuity/internal",
            description="The Krea 2 Identity / General Edit reference path over a Krea 2 model, "
                        "from the vendored Krea2Edit nodes.",
            is_dev_only=True,
            inputs=[
                io.Model.Input("model", tooltip="Krea 2, with the edit LoRA already patched on."),
                io.Vae.Input("vae"),
                io.Latent.Input("target",
                    tooltip="The latent the sampler starts from — tells the patch the output "
                            "grid so the references are encoded before sampling."),
                io.Image.Input("image", tooltip="The first reference: the scene, or the only picture."),
                io.Image.Input("image_b", optional=True,
                    tooltip="The second reference, the subject, when there are two."),
                io.Float.Input("boost", default=1.0, min=0.0, max=20.0, step=0.05,
                    tooltip="Likeness of the last reference: >1 pulls harder toward it."),
                io.Float.Input("boost_a", default=1.0, min=0.0, max=20.0, step=0.05,
                    tooltip="Likeness of the first reference when there are two."),
                io.Combo.Input("place", options=places, default=places[0],
                    tooltip="Where the last reference sits: pinned onto the output layout, or beside it."),
                io.Combo.Input("place_a", options=places, default=places[0],
                    tooltip="Where the first reference sits when there are two."),
                Pictures.Input("more", optional=True,
                    tooltip="Every reference past the second, in order. The last is the subject."),
                io.Combo.Input("fit", options=list(FITS), default="fit", optional=True,
                    tooltip="How a reference is fitted to the canvas. crop is for the v1 and v1.1 LoRAs."),
            ],
            outputs=[io.Model.Output()],
        )

    @classmethod
    def execute(cls, model, vae, target, image, boost, boost_a, place, place_a,
                image_b=None, more=None, fit="fit") -> io.NodeOutput:
        from ...krea2edit import nodes as port

        if more:
            return io.NodeOutput(_patch_all(
                model, vae, target, [image, image_b, *more], FITS[fit], boost, boost_a,
                still.PLACEMENTS[place], still.PLACEMENTS[place_a]))
        # Upstream takes a source latent as its required input and then, with
        # the pixel path wired, never reads it: the pictures are fitted and
        # encoded at the target's grid instead. The target is a latent of the
        # right space to hand it.
        return io.NodeOutput(port.Krea2EditModelPatch().patch(
            model, target, vae=vae, source_image=image, source_image_b=image_b,
            target_latent=target, fit_mode=FITS[fit],
            ref_boost=boost, ref_boost_a=boost_a,
            ref_position=still.PLACEMENTS[place], ref_position_a=still.PLACEMENTS[place_a])[0])


class ContinuityKrea2EditEncode(io.ComfyNode):
    """The instruction read by Qwen3-VL with the references in view."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ContinuityKrea2EditEncode",
            display_name="Continuity Krea 2 Edit (grounded encode)",
            category="Continuity/internal",
            description="The Krea 2 edit instruction encoded with the references in view, "
                        "from the vendored Krea2Edit nodes.",
            is_dev_only=True,
            inputs=[
                io.Clip.Input("clip"),
                io.String.Input("prompt", multiline=True, default=""),
                io.Image.Input("image"),
                io.Image.Input("image_b", optional=True),
                io.Int.Input("grounding_px", default=still.GROUNDING_PX, min=0, max=4096, step=64,
                    tooltip="The longest side the text encoder sees each picture at."),
                Pictures.Input("more", optional=True,
                    tooltip="Every reference past the second, in order."),
            ],
            outputs=[io.Conditioning.Output()],
        )

    @classmethod
    def execute(cls, clip, prompt, image, grounding_px, image_b=None,
                more=None) -> io.NodeOutput:
        from ...krea2edit import nodes as port

        if more:
            encoder = port.Krea2EditGroundedEncode()
            seen = [encoder._prep(one, grounding_px) for one in (image, image_b, *more)]
            return io.NodeOutput(clip.encode_from_tokens_scheduled(clip.tokenize(
                prompt, images=seen, llama_template=encoder._template(len(seen)))))
        return io.NodeOutput(port.Krea2EditGroundedEncode().encode(
            clip, prompt, image=image, image_b=image_b, grounding_px=grounding_px)[0])


def _shrunk(image, pixels, step=1):
    """`image` at no more than `pixels`, its shape kept, on a `step` grid."""
    import comfy.utils

    height, width = image.shape[1:3]
    scale = min(1.0, math.sqrt(pixels / (width * height)))
    size = tuple(max(step, round(side * scale / step) * step) for side in (width, height))
    if size == (width, height):
        return image[:, :, :, :3]
    return comfy.utils.common_upscale(image[:, :, :, :3].movedim(-1, 1), *size,
                                      "area", "disabled").movedim(1, -1)


class ContinuityKrea2ReferenceEncode(io.ComfyNode):
    """Any number of pictures the way ai-toolkit's edit LoRAs were trained on
    them; without a VAE, for the text encoder alone."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ContinuityKrea2ReferenceEncode",
            display_name="Continuity Krea 2 References",
            category="Continuity/internal",
            description="Encodes a Krea 2 edit instruction with reference pictures in ai-toolkit's "
                        "layout: each shown to the text encoder and, with a VAE, attached as a "
                        "reference latent.",
            is_dev_only=True,
            inputs=[
                io.Clip.Input("clip"),
                io.String.Input("prompt", multiline=True, default=""),
                Pictures.Input("pictures"),
                io.Vae.Input("vae", optional=True,
                    tooltip="Attaches each picture as a reference latent, for weights trained to read them."),
            ],
            outputs=[io.Conditioning.Output()],
        )

    @classmethod
    def execute(cls, clip, prompt, pictures, vae=None) -> io.NodeOutput:
        import node_helpers
        from comfy.text_encoders.krea2 import KREA2_TEMPLATE

        pictures = [picture[:1] for picture in pictures]
        labels = "".join(f"Picture {n}: <|vision_start|><|image_pad|><|vision_end|>"
                         for n in range(1, len(pictures) + 1))
        # Alone, what the encoder sees is all there is of the picture, so it is
        # shown larger than the LoRAs were trained at.
        seen = VISION_PIXELS if vae is not None else still.GROUNDING_PX ** 2
        conditioning = clip.encode_from_tokens_scheduled(clip.tokenize(
            labels + prompt, images=[_shrunk(one, seen) for one in pictures],
            llama_template=KREA2_TEMPLATE))
        if vae is None:
            return io.NodeOutput(conditioning)
        conditioning = node_helpers.conditioning_set_values(
            conditioning,
            {"reference_latents": [vae.encode(_shrunk(one, LATENT_PIXELS, LATENT_STEP))
                                   for one in pictures]}, append=True)
        # Core's Krea 2 reads reference latents only where the conditioning
        # says how: its base weights have no default.
        return io.NodeOutput(node_helpers.conditioning_set_values(
            conditioning, {"reference_latents_method": REFERENCE_METHOD}))


NODES = [ContinuityKrea2EditPatch, ContinuityKrea2EditEncode, ContinuityKrea2ReferenceEncode]
