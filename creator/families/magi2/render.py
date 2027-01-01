"""How MAGI-2 renders: the family's half of the loop in `core/emit.py`.

Once per render, the weights:

    LoadModel(dit) -> home        VAELoader -> vae        ForKSampler(home) -> audio_vae

and per segment:

    Segment -> prompt, first_frame, last_frame, sound
    Reference (ours) -> Reference (the pack's), one after the other -> EncodeReferences
    home -> LoadLoRA... -> ForKSampler(references) -> MODEL
    TextEncode(prompt, references)        EmptyLatent(frames, pictures, sound)
    Preview -> KSampler

Every input of the pack's we do not set is sent at the value its class declares,
the optional ones included: a widget left out there means "a workflow from
before it existed", and several of them then behave as they used to.

Nothing but the preview goes on the model between the pack and the sampler. The
pack keeps its fast loop only for a model nobody else has patched.
"""

import json

from ... import compile as compiler
from ... import crop as framing
from ... import models as core
from ... import raylight
from .. import base
from . import declare, grammar, models, pack, sampling as sampling_mod


class Links:
    """What `emit_loaders` built, and what segments may share.

    `once` is the sharing: the same LoRAs or the same references on two shots are
    one node, so a cast is encoded once for the whole strip.
    """

    def __init__(self, home, vae, audio_vae, bridge):
        self.home, self.vae, self.audio_vae = home, vae, audio_vae
        self._made = {((), ()): bridge}

    def once(self, key, make):
        if key not in self._made:
            self._made[key] = make()
        return self._made[key]


class Segment:
    """`(model, positive, latent, negative)` behind `.out(i)`. The negative is
    the positive: cfg is 1, where a sampler never reads it."""

    def __init__(self, model, text, latent):
        self._outs = (model, text, latent, text)

    def out(self, index):
        return self._outs[index]


def reference_data(asset):
    """One reference as `ContinuityMAGI2Reference` reads it: the file and how it
    is cut, and nothing about the shot."""
    kind = "audio" if asset.kind == "video" and asset.track == "sound" else asset.kind
    return json.dumps({
        "kind": kind, "filename": asset.filename,
        "sound": kind == "video" and asset.track == "picture+sound",
        "trim": list(asset.trim) if asset.trim else None,
        "crop": framing.to_dict(asset.crop) if asset.crop else None,
    }, sort_keys=True)


class MAGI2(base.Family):
    """MAGI-2, behind the family contract. See the module docstring."""

    id = declare.ID
    label = declare.LABEL
    produces = declare.PRODUCES
    output_stem = declare.OUTPUT_STEM
    rules = declare.RULES
    compile_error = compiler.CompileError

    def weights_from_blob(self, data):
        weights = core.Weights.from_blob(data, models.SLOTS)
        # Part of the row is a loader's here, and `emit_loaders` is handed the
        # weights alone.
        weights.row = sampling_mod.resolve(data, {})[0]
        return weights

    def resolve_sampling(self, data, widgets):
        return sampling_mod.resolve(data, widgets)

    def run_context(self, data):
        # The piece's own switches are seen here and nowhere later.
        grammar.refuse_piece(data)
        return None

    def preflight(self, sampling, acceleration, weights):
        if raylight.enabled(weights):
            raise ValueError(
                "MAGI-2 runs each clip on one card, so the multi-GPU backend has "
                "nothing to split. Set the backend back to one GPU in the "
                "node's 'weights' control.")
        pack.require()
        offered = pack.options(pack.FOR_KSAMPLER, "quality")
        if offered and sampling.quality not in offered:
            raise sampling_mod.SamplingError(
                f"sampling.quality is {sampling.quality!r}, and the installed "
                f"{pack.NAME} offers {', '.join(map(str, offered))}")
        missing = pack.missing_sound_file()
        if missing:
            raise ValueError(missing)

    def compile(self, payload, image_size):
        grammar.refuse_payload(payload)
        compiled = compiler.compile_segment(payload, image_size, family=self.id)
        grammar.refuse_compiled(compiled)
        return compiled

    def padding_frames(self, compiled):
        return declare.padding(_opens(compiled), _closes(compiled))[1]

    def lead_frames(self, compiled):
        return declare.padding(_opens(compiled), _closes(compiled))[0]

    def routes(self, compiled, labels):
        return {}

    def check(self, weights, where, audio=True, face=False):
        core.check(weights, models.REQUIRED)
        if core.is_gguf(weights.dit):
            raise ValueError(
                f"{weights.dit} is a GGUF file, which MAGI-2 cannot load as its "
                f"model. Pick a safetensors file in the node's 'weights' control.")

    def emit_loaders(self, graph, weights, routes):
        home = pack.node(graph, pack.LOAD_MODEL, experts=weights.dit,
                         max_ram_gb=weights.row.max_ram_gb).out(0)
        vae = graph.node("VAELoader", vae_name=weights.vae).out(0)
        bridge = self._bridge(graph, home, weights)
        return Links(home, vae, bridge.out(2), bridge.out(0))

    def _bridge(self, graph, home, weights, **references):
        return pack.node(graph, pack.FOR_KSAMPLER, model=home,
                         text_encoder=weights.clip, quality=weights.row.quality,
                         **references)

    def _references(self, graph, links, compiled):
        """-> `(key, references link, latents link)`, or `((), None, None)`."""
        assets = grammar.reference_assets(
            compiled.ref_images, compiled.ref_videos, compiled.ref_audios)
        if not assets:
            return (), None, None
        key = tuple(map(reference_data, assets))

        def make():
            from ... import media

            chain = None
            for data in key:
                asked = json.loads(data)
                opened = graph.node(declare.REFERENCE_NODE, reference=data)
                wires = ({"image": opened.out(0)} if asked["kind"] == "image" else
                         {"audio": opened.out(1)} if asked["kind"] == "audio" else
                         {"video": opened.out(0), "fps": float(media.TARGET_FPS),
                          **({"audio": opened.out(1)} if asked["sound"] else {})})
                chain = pack.node(graph, pack.REFERENCE, **wires,
                                  **({"references": chain} if chain else {})).out(0)
            # One picture at full size, several at half: each one is paid for in
            # every step. A clip at half either way.
            pictures = sum(json.loads(data)["kind"] == "image" for data in key)
            latents = pack.node(graph, pack.ENCODE_REFERENCES, references=chain,
                                vae=links.vae, video_scale=0.5,
                                image_scale=1.0 if pictures <= 1 else 0.5).out(0)
            return chain, latents

        return (key, *links.once(("references", key), make))

    def emit_segment(self, graph, links, payload, compiled, weights, sampling,
                     seams, run):
        segment = graph.node(
            declare.SEGMENT_NODE,
            # sort_keys so an unchanged payload serialises identically every
            # time — this string is the segment node's cache key.
            segment_data=json.dumps(payload, sort_keys=True), **seams)
        refs, references, latents = self._references(graph, links, compiled)

        worn = tuple((entry["name"], float(entry.get("strength", 1.0)))
                     for entry in compiler.active_loras(
                         payload["request"].get("loras"), compiled.checkpoint, self.id))

        def bridge():
            home = links.home
            for name, strength in worn:
                # "auto" leaves out the layers a known distillation should not
                # touch, and is nothing for any other file.
                home = pack.node(graph, pack.LOAD_LORA, model=home, lora_name=name,
                                 strength_model=strength, skip_layers="auto").out(0)
            return self._bridge(graph, home, weights,
                                **({"ref_latents": latents} if refs else {})).out(0)

        model = links.once((worn, refs), bridge)
        text = pack.node(graph, pack.TEXT_ENCODE, text_encoder=weights.clip,
                         prompt=segment.out(0),
                         **({"references": references} if refs else {})).out(0)
        opens, closes = _opens(compiled), _closes(compiled)
        latent = pack.node(
            graph, pack.EMPTY_LATENT, width=compiled.width, height=compiled.height,
            fps=float(declare.RULES.fps), frames=compiled.frames, frame_fit="crop",
            **({"first_frame": segment.out(1)} if opens else {}),
            **({"last_frame": segment.out(2)} if closes else {}),
            **({"vae": links.vae} if opens or closes else {}),
            **({"guide_audio": segment.out(3)} if payload.get("sound") else {})).out(0)
        return Segment(model, text, latent)

    def emit_sampler(self, graph, links, segment, payload, compiled, sampling,
                     acceleration, weights, seed, run):
        # Our own preview and not KJNodes': that one is untried on this latent.
        # MAGI2-VERIFY: that it draws every step and leaves the result alone.
        model = core.builtin_preview(graph, segment.out(0), declare.RULES.fps)
        # MAGI2-VERIFY: that core's decoders, in the reel, take this latent and
        # the pack's audio_vae.
        return graph.node(
            "KSampler", model=model, seed=seed, steps=sampling.steps,
            cfg=sampling_mod.CFG, sampler_name=sampling.sampler_name,
            scheduler=sampling_mod.SCHEDULER, positive=segment.out(1),
            negative=segment.out(3), latent_image=segment.out(2), denoise=1.0).out(0)


def _opens(compiled):
    return compiled.continues or compiled.first_frame is not None


def _closes(compiled):
    return compiled.ends_on or compiled.last_frame is not None


FAMILY = MAGI2()
