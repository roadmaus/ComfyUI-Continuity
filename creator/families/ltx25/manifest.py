"""LTX 2.5's manifest: the declarations behind every control the frontend draws
for this family.

The same rule H3's manifest follows — nothing here is a second copy of a
number. The sampler defaults are `families/ltx25/sampling.py`'s, the slots are
`families/ltx25/models.py`'s, the canvas is `declare.RULES`. The bounds are the
core nodes' own (`LTXVScheduler`, `LTXVDualCFGGuider`), read off their schemas
in `comfy_extras/nodes_lt.py`.

What this family declares that H3 does not, and the reverse, is the case
`families/manifest.py` exists for. There is no `routes` block: one transformer,
so there is no checkpoint for a payload to be routed between. There is no
`still` block: LTX 2.5 renders video and the pre-stage never reaches for it.
And there is a `duration` capability H3 has no answer to at all — the duration
head predicting a shot's length from its own prompt.

The `guidance` group is the other thing only this family has. H3's extra passes
are accelerators, which buy time and spend quality; these spend time and buy
quality, so they are drawn apart from the accelerator row and say what they
cost.
"""

from ... import canvas, compile, models as core
from .. import manifest as m
from . import declare, grammar, models, refine, sampling


def _widgets():
    d = sampling.DEFAULTS
    # Every control below that only describes the built-from-controls curve.
    # Declared once because it is one fact — `render.py` reads none of them on
    # the distilled route — and five copies of it would be five chances to
    # leave a pill behind saying something the render never hears.
    custom_curve = ("schedule", sampling.SCHEDULES[1])
    return [
        # First on the row, because it is what the four scheduler controls
        # after it belong to. The options are this family's own closed list
        # rather than a core node's, so the manifest carries them — under
        # display names, because `distilled` and `scheduler` say which node is
        # emitted and neither says which one a person wants.
        m.widget("schedule", "combo", label="recipe", group="sampler",
                 default=d["schedule"], options=sampling.SCHEDULES,
                 names={"distilled": "built-in", "scheduler": "custom"},
                 help="Which curve the render samples on. 'built-in' (distilled) is the trained one "
                      "the distilled transformer was made against — nine fixed sigmas, and the steps, "
                      "noise curve and stop-early controls say nothing about it, so they are not "
                      "drawn. 'custom' (scheduler) builds a curve from those controls instead, which "
                      "is what the full dev transformer wants."),
        m.widget("steps", "stepper", label="steps", group="sampler",
                 default=d["steps"], min=1, max=10000, step=1,
                 requires=custom_curve,
                 help="How many steps the custom curve is built with — the dev transformer "
                      "wants ~20. The built-in curve carries its own eight and ignores this."),
        # `cfg` is the term of art and it is in the help, where somebody who
        # knows it will find it. On the row it is how hard the render is pushed
        # toward what you wrote, which is the thing being set.
        m.widget("video_cfg", "slider", label="prompt strength", group="sampler",
                 default=d["video_cfg"], min=0.0, max=100.0, step=0.1,
                 help="How closely the picture follows the prompt — classifier-free guidance (cfg) "
                      "for the video half. 1 on the distilled weights, ~3 on the dev transformer."),
        m.widget("audio_cfg", "slider", label="sound strength", group="sampler",
                 default=d["audio_cfg"], min=0.0, max=100.0, step=0.1,
                 help="How closely the soundtrack follows the prompt — the audio half's own cfg. The "
                      "AV latent is packed and the two modalities are guided apart, so this is a "
                      "separate number rather than the same one twice. 1 on the distilled weights, "
                      "~7 on the dev transformer."),
        m.widget("sampler_name", "combo", label="sampler", group="sampler",
                 default=d["sampler_name"], advanced=True,
                 help="Ancestral is what Lightricks' own workflows pick in both stages — the noise "
                      "an ancestral step adds back is part of what the distilled curve was made "
                      "against, and plain euler over it comes out flat."),
        # The sigma shift's two ends, in one pill and in reading order: "noise
        # curve 0.95 to 2.05". As two loose pills they were two unrelated
        # numbers with no hint that either was half of the other.
        m.widget("base_shift", "slider", label="noise curve", group="sampler",
                 default=d["base_shift"], min=0.0, max=100.0, step=0.01,
                 requires=custom_curve, advanced=True, pill="curve",
                 help="The bottom of the sigma shift — how much noise the curve starts down at. "
                      "The scheduler and the model patch are given the same pair; they are two "
                      "readings of one curve. (LTXVScheduler's base_shift.)"),
        m.widget("max_shift", "slider", label="to", group="sampler",
                 default=d["max_shift"], min=0.0, max=100.0, step=0.01,
                 requires=custom_curve, advanced=True, pill="curve",
                 help="The top of the sigma shift, which the scheduler scales by the latent's token "
                      "count. See 'noise curve'. (LTXVScheduler's max_shift.)"),
        # Stretch and its terminal are one question — where does the schedule
        # finish — so they are one pill: "stop early | at 0.10". `off=False` is
        # what lets the terminal ask whether the stretch is doing anything.
        m.widget("stretch", "toggle", label="stop early", group="sampler",
                 default=d["stretch"], off=False,
                 requires=custom_curve, advanced=True, pill="stop",
                 help="Stretch the schedule so its final sigma lands on the value beside this "
                      "rather than on zero. (LTXVScheduler's stretch.)"),
        m.widget("terminal", "slider", label="at", group="sampler",
                 default=d["terminal"], min=0.0, max=0.99, step=0.01,
                 requires=[custom_curve, "stretch"], advanced=True, pill="stop",
                 help="Where a stretched schedule ends. (LTXVScheduler's terminal.)"),

        # Taste guidance. Its own group because it is its own kind of control:
        # nothing here changes the schedule, and each of them buys picture with
        # time at a rate worth saying out loud. `off` is what makes the pill
        # honest — 0 and 1.0 are core's own "does nothing", and neither is
        # guessable from the range beside it.
        m.widget("stg_scale", "slider", label="detail guidance", group="guidance",
                 default=d["stg_scale"], min=0.0, max=100.0, step=0.1, off=0.0,
                 help="Spatio-temporal guidance: one extra pass per step with the chosen blocks' "
                      "self-attention degraded, guided away from. Sharper spatial detail and "
                      "steadier motion, at roughly double the time of the stage it runs on. "
                      "Lightricks' own reference scale is 1."),
        m.widget("stg_blocks", "text", label="blocks", group="guidance",
                 default=d["stg_blocks"], requires="stg_scale",
                 help="Which transformer blocks detail guidance degrades, comma-separated. 29 is "
                      "the block core's own node points at; leaving this empty switches the "
                      "guidance off however high its scale."),
        m.widget("modality_scale", "slider", label="a/v sync", group="guidance",
                 default=d["modality_scale"], min=1.0, max=100.0, step=0.1, off=1.0,
                 help="Modality guidance: one extra pass per step with the audio-to-video "
                      "cross-attention severed, pushed toward the coupled prediction. Tighter "
                      "lip-sync and sound-to-picture timing, at roughly double the time of the "
                      "stage it runs on. Lightricks' own reference scale is 3."),
    ]


# What the weights popover says about each slot — the strings' single home,
# under the English keys the i18n dictionaries carry (the frontend runs them
# through t() at render). `hints` are the filename needles the guess fills an
# empty field from, `avoid` the patterns that rule a candidate out — the two
# VAEs share `models/vae`, so each has to say what it is not.
_UI = {
    "dit": {
        "title": "Transformer",
        "help": "The 22B DiT. The distilled file samples in 8 steps at cfg 1; the 'dev' file is the "
                "full, trainable one and wants ~20 steps at cfg 3/7. Comfy runs the int8-convrot "
                "builds; the nvfp4 build needs Blackwell.",
        "hints": ["ltx-2.5", "ltx2.5"],
        "avoid": ["upscaler", "duration"],
    },
    "clip": {
        "title": "Text encoder",
        "help": "Gemma 4 12B with LTX's projections — the '-with-proj' file, which carries the audio "
                "and video aggregate embeddings. Loaded as CLIPLoader type 'ltxv'.",
        "hints": ["gemma4-12b-with-proj", "with-proj"],
    },
    "vae": {
        "title": "Video VAE",
        "help": "Decodes the picture. The plain file is the diffusion decoder — sharper faces, "
                "text and texture, and heavier; '-conv-' is the fast one.",
        "hints": ["video-vae", "video_vae"],
        "avoid": ["audio"],
    },
    "audio_vae": {
        "title": "Audio VAE",
        "help": "Decodes the sound, vocoder included. LTX 2.5 generates audio with every render, so "
                "this is never optional.",
        "hints": ["audio-vae", "audio_vae"],
    },
    "duration_head": {
        "title": "Duration head",
        "help": "Optional. Predicts how long a shot wants to be from its own prompt, and snaps the "
                "answer to the frame grid — what the seconds pill's 'auto' asks. Without it the "
                "duration is yours to set, as it always is on H3.",
        "hints": ["duration-head", "duration_head"],
    },
    "ic_lora": {
        "title": "Ingredients IC-LoRA",
        "help": "Needed to cite a reference. Lightricks' 'Ingredients' adapter, from "
                "models/loras — it reads a composite reference sheet and holds the "
                "characters, props and locations on it consistent through the video. Its "
                "metadata also carries the downscale factor the sheet is encoded at.",
        "hints": ["ic-lora-ingredients", "ingredients"],
        "avoid": ["upscaler", "control", "motion"],
    },
    "cutout": {
        "title": "Background remover",
        "help": "Optional. A BiRefNet matte, from models/background_removal — what the "
                "picker's scissors run to lift each subject off its background, so the "
                "sheet is panels on black rather than photographs on black. This family "
                "starts every panel cut. Loaded when you press them, not when you render.",
        "hints": ["birefnet"],
    },
    "sam3": {
        "title": "Subject picker",
        "help": "Optional. A SAM3 checkpoint, from models/checkpoints — what the sheet "
                "editor asks when you click the subject you want cut out (and "
                "shift-click what you don't). Without it the scissors still work, "
                "taking the whole salient subject; with it a click says which one.",
        "hints": ["sam3"],
    },
    "upscaler": {
        "title": "Latent upscaler",
        "help": "Optional. The x2 spatial upscaler that is the second stage of Lightricks' own "
                "pipeline: sample at the native edge, upscale the latent, sample again.",
        "hints": ["spatial-upscaler", "latent-spatial"],
        "avoid": ["temporal"],
    },
}


def _weights():
    return [{
        "id": name,
        "folder": slot.folder,
        "label": slot.label,
        # Every slot here becomes a loader; the flag stays because the shape is
        # the frontend's contract, not this family's.
        "loads": bool(slot.loader),
        "routed": slot.routed,
        "audio": slot.audio,
        # Whether a render can go without the file at all — the two opt-in
        # passes. The popover draws a missing required slot in red and an
        # empty optional one as an offer.
        "required": not slot.optional,
        "gguf": slot.folder in core.GGUF_FOLDERS,
        # Asked of the wrapper table rather than assumed: ComfyUI-MultiGPU
        # subclasses the four core loaders, and neither `ModelPatchLoader` nor
        # `LatentUpscaleModelLoader` is one of them.
        "device": slot.loader in core.MULTIGPU,
        # KeyError by design: a slot without its popover strings should fail
        # here, where the family is named, not draw a blank row.
        "title": _UI[name]["title"],
        "help": _UI[name]["help"],
        "hints": _UI[name].get("hints", []),
        "avoid": _UI[name].get("avoid", []),
    } for name, slot in models.SLOTS.items()]


# What each refine template is for, in the words the pill and the panel share.
# Keyed by `refine.PROMPTING.templates`, so a template with no line here fails
# at `describe` — where the family is named — rather than drawing a bare chip.
_TEMPLATE_HELP = {
    "auto": "follows the card: a reference picks REF2V, then a start frame I2V, an end "
            "frame L2V, both FL2V, neither T2V.",
    "REF2V": "a reference sheet — the panels are described first, then the video that "
             "keeps what is on them.",
    "T2V": "text only — the scene is described from nothing.",
    "I2V": "first frame — the caption opens on the attached image and develops forward.",
    "L2V": "last frame — the caption arrives at the attached image at the end.",
    "FL2V": "first and last frame — the caption is the path between the two.",
    "SPLAT": "a capture for the Splats bench — the scene holds perfectly still while "
             "the camera circles slowly around it, one take, even light, everything sharp. "
             "Works on top of a first frame or a bare prompt; feed the clip to Splats › Scene.",
}


def manifest():
    from .. import registry

    return {
        # Both the declaration's, so the id a route answers to and the name a
        # pill shows have one home apiece.
        "id": declare.ID,
        "label": declare.LABEL,
        # What the family pill's tooltip says this family is.
        "description": "LTX 2.5 — Lightricks' 22B audio-video DiT. Picture and soundtrack come out of one "
                       "packed latent, guided apart; the frame rate is conditioning rather than a property "
                       "of the weights, and an optional duration head can pick a shot's length from its "
                       "own prompt.",
        "produces": sorted(declare.PRODUCES),
        "widgets": _widgets(),
        "weights": _weights(),
        # The payload shape -> the name it goes by on a card. Lightricks' own
        # vocabulary rather than H3's protocol names: this family conditions
        # through `LTXVAddGuide`, so what a card is is which guides its segment
        # node builds — and a `REF2V` card builds one more than the rest, the
        # Ingredients sheet.
        "modes": dict(grammar.GRAMMAR.modes),
        # The reference grammar, and it is this family's own rather than H3's
        # numbers borrowed. Nine pictures and nothing that is not a picture:
        # the adapter reads a composite sheet of stills, so a reference video or
        # a reference sound has no panel to be, and `grammar.refuse` says so
        # instead of counting to zero.
        #
        # `takes` is still the shared vocabulary, because the chips mean the same
        # thing here — what of a picture is the reference. Two of them mean more
        # than they did: `scene` and `style` are what the cutout leaves alone
        # (`creator/cutout.py`), so the chip decides whether a panel keeps its
        # background as well as what the caption says about it.
        "reference": {
            "takes": {kind: m.value_list(takes)
                      for kind, takes in compile.TAKES.items()},
            "tracks": m.value_list(compile.TRACKS),
            "default_track": compile.TRACKS[0],
            "sizes": dict(compile.DEFAULT_REF_SIZE),
            "max": {"image": grammar.GRAMMAR.max_images,
                    "video": grammar.GRAMMAR.max_videos,
                    "audio": grammar.GRAMMAR.max_audios,
                    "files": grammar.GRAMMAR.max_files},
            # The image references are the panels of ONE composite sheet, so
            # the caps above count panels and a card carries a single image
            # file. `state.js` reads this to count the same way the grammar
            # does — on a family without it a sheet is one image among others,
            # which is how H3 counts (`Grammar.refuse` counts attachments).
            "sheet": True,
        },
        "canvas": m.canvas_block(declare.RULES),
        "capabilities": {
            # The passes the loop may ask this family for. Audio always: LTX
            # 2.5 samples a packed AV latent and there is no soundless mode.
            #
            # `supplied` is whether a track laid on the piece's sound lane can be
            # *fixed* rather than described — which needs the audio stream of
            # that latent to be maskable, and so is a fact about the
            # architecture rather than about this pack. Core's own nested
            # `noise_mask` is what makes it true here (`audiolatent.py`); a
            # family that generated its sound in a second pass would declare it
            # false and the lane would not draw.
            "audio": {"supplied": True},
            # What the picker needs to make a plate for this family. On by
            # default here, unlike H3: a reference here becomes a panel of a
            # composite sheet, and a panel still carrying the room it was
            # photographed in is a sheet made of photographs rather than of
            # ingredients. Nothing saved changes by it — this family refused
            # every attachment until the sheet existed.
            "cutout": {"default": declare.CUTOUT_DEFAULT,
                       "backdrop": declare.REF_BACKDROP, "slot": "cutout",
                       "segment": "sam3"},
            # Chained seams with feathering. Core's reel/spill layer is
            # family-neutral by construction — `LTXVConcatAVLatent`'s own
            # description is what the joint latent was written against.
            "seams": True,
            # The second stage, and it is Lightricks' own rather than H3's:
            # sample at the native edge, run the trained x2 latent upscaler,
            # sample again over a tail of the schedule. So the upscale pill
            # means something different here — the factor is the model's and
            # not the resolution slider's — and it needs the `upscaler` slot
            # filled, which is why the slot is optional and this is a choice.
            #
            # The pill's `refine denoise` reaches the second stage only on the
            # `scheduler` route. On the trained curve the tail is its own
            # constant, three steps from 0.85, and there is no fraction to take
            # of a schedule the distillation fixed — see `render.emit_refine`.
            "refine": {"kind": "latent_upscale", "factor": 2,
                       "slot": "upscaler"},
            # The face pass is H3's crop-and-repair loop, written against its
            # detector and its re-encode. Untried here, so not offered.
            "face": False,
            # Several shots out of one generation, which 2.5 holds identity
            # across. This pack already has the control for it — merging cards
            # into one pass — so what a family declares is not *whether* it can
            # but how many cuts its own guidance advises: Lightricks says
            # "prefer 2-4 shots in one generation; more cuts usually need
            # clearer, shorter beats per shot". Advice, so the strip marks a
            # longer pass rather than refusing it, exactly as it marks a
            # duration outside the trained range. H3 declares no number because
            # nothing in its guide gives one.
            "multishot": {"advised_max": 4},
            # What this family has that H3 does not. `canDo(piece, "duration")`
            # is what gates the seconds pill's "auto" — the capability is asked
            # rather than an id branched on, precisely so a control can be
            # honest about a family the code predates.
            # The slot is the registry's, not a second spelling of it: the
            # compiler reads that table to decide whether a card's
            # `auto_duration` means anything, and a manifest naming a different
            # slot would be a pill pointing at a file nothing loads.
            #
            # The seconds are the *trained* range rather than the pill's, which
            # is the one place the two differ on purpose: this is the clamp
            # handed to `LTXVDurationPredictor`, and what it bounds is what
            # Lightricks taught the head to say, not what the pill will let a
            # user set by hand.
            "duration": {"slot": declare.DURATION_HEAD,
                         "min_seconds": round(declare.RULES.trained_min_frames
                                              / declare.RULES.fps, 4),
                         "max_seconds": round(declare.RULES.trained_max_frames
                                              / declare.RULES.fps, 4)},
        },
        "prompt": {
            # Plain prose straight through Gemma. No Context-IR: H3's ordinal
            # citation grammar is a property of its own training, and what
            # replaces it here — guides through `LTXVAddGuide`, IC-LoRA
            # references — is still undecided. Read off the registry's table,
            # which is what `compile.py` branches on: a manifest describing one
            # prompt while the compiler composed another would be a UI lying
            # about what the model was sent.
            "pipeline": declare.PROMPT_PIPELINE,
            # What the refiner's template pill offers: the four guide
            # configurations and the reference form, which is a real fifth here —
            # a REF2V card builds a guide the others do not and asks the model for
            # a field they do not.
            "templates": [
                {"name": name, "help": _TEMPLATE_HELP[name]}
                for name in refine.PROMPTING.templates
            ],
        },
    }
