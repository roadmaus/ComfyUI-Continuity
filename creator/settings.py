"""Preferences that belong to this ComfyUI rather than to a workflow.

The line this file draws: a workflow says what the piece *is* — the prompt, the
references, the duration. This says how this machine writes it. Two people
opening the same `.json` should get the same shot, and should not also be made
to agree about how many megabytes it may take or which folder on their own disk
it lands in.

Encoding quality was the first thing on this side of the line; the output
folders followed it, for the same reason and one more. A prefix stored per node
meant every node was a place the answer could differ, so a workflow with a
Creator, a Timeline and a pre-stage in it had three, and moving a project to
another machine carried someone else's folder names along with it.

So it is not in `creator_data` and it is not a widget. It is one small JSON file
that the settings page writes and the save node reads.

**Where it lives, and why not under `user/default/`.** The picker's favorites go
through the frontend's userdata API, which files them per ComfyUI user. This
cannot: it is read while a queued prompt executes, and an execution has no
request behind it and therefore no user. A file that the settings page wrote to
one place and the node read from another would be a setting that silently does
nothing. One file beside `user/`, read the same way by both.

This file decides what a setting is *allowed* to be; `web/creator/
settings.js` decides what the page *offers*. They are not mirrors and there is
no mirror test: the encoder's whole scale is legal here, so a value typed into
the file by hand is honoured and shown, while the page offers the four points on
it worth choosing between.

Nothing here imports torch or ComfyUI at module scope — `tests/test_settings.py`
runs it standalone, the same way `outputs.py` is tested.
"""

import json
import os

from . import outputs, sampling
from .families.h3 import derope
from .families import registry
from .screens import spec as screen_spec

FILE = "continuity.settings.json"

# What this file was called when the pack was called MiniMax Creator. Read as a
# fallback and never written, so an install that has one keeps its encoder
# quality and — more to the point — its output folders. The rule this follows: a rename does not get to move where somebody's renders land.
# Delete this and the `load` branch below one release after the rename ships.
LEGACY_FILE = "minimax_creator.settings.json"

# libx264's own scale, verbatim: 0 is (near) lossless and 51 is unwatchable.
# Refusing anything outside it here means the number reaching the encoder is
# always a number the encoder has an answer for.
MIN_CRF = 0
MAX_CRF = 51

# What libx264 picks when nothing tells it otherwise, which is exactly what this
# pack wrote before the setting existed. Passing it explicitly changes no file.
DEFAULT_CRF = 23

# Where each family files what it makes, under ComfyUI's output directory.
# Prefixes, not folders: core's `filename_prefix` names the folder *and* the
# stem every file in it is numbered off, and expands `%year%`-style tokens per
# render. `outputs.py` owns what one is allowed to be and the shape of the tree;
# the families own their names; this asks the registry to put the two together.
#
# **One row per family, and that is the fix these two keys exist to record.**
# They used to be one string each, which meant an LTX 2.5 piece wrote
# `minimax/renders/H3_00021_.mp4` — the wrong shelf and somebody else's name on
# the file. A render lands somewhere because of what rendered it, so the answer
# is keyed by the family that did.
#
# A function rather than two constants, because it is two tables that grow a row
# each time a family package appears, and `clean` needs a fresh copy of both
# every time it fills a settings blob in.
def default_prefixes():
    """`{"video": {family: prefix}, "still": {family: prefix}}` — the registry's."""
    return registry.default_prefixes()


# The roads a blended seam can take, see `DEFAULTS["seam_handoff"]`.
SEAM_HANDOFFS = ("frames", "latent", "levelled", "masked")
# What a continued shot carries from the start of its scene, see
# `DEFAULTS["keystone"]`.
KEYSTONES = ("off", "keystone", "capstone")
MAX_KEYSTONE_LOCK = 50
MAX_KEYSTONE_ATTENTION = 100.0
# Which loader puts H3's LoRAs on, see `DEFAULTS["lora_loader"]`.
LORA_LOADERS = ("vendored", "core")
DEFAULTS = {
    "video_crf": DEFAULT_CRF,
    # `{family: prefix}` apiece — see `default_prefixes` above. Asked of the
    # registry rather than written out, so the tree has one author; asked once,
    # at import, because a family is a directory in this pack and one appearing
    # is a restart either way.
    "video_prefix": default_prefixes()["video"],
    "image_prefix": default_prefixes()["still"],
    # Whether the sampler row draws the two flow-shift pills. Off by default:
    # most rows never leave the checkpoints' own schedule, and two more numbers
    # on every node is a cost only the people dialling schedules should pay.
    # Nothing queued ever reads this — it is a UI preference — but it lives
    # here because it is per-machine like everything else in this file, and one
    # settings page writing one file beats a second store for one boolean.
    "show_shift_pills": False,
    # Whether the node faces offer the controls most rows never touch — the
    # turbo lead-in, and the two accelerators that trade something subtle
    # enough that a row wearing them is not a row anybody set by accident.
    # Off by default, for the same reason as the pills above: the sampler row
    # should be the length of the decisions actually being made.
    #
    # It hides rather than disables, and it never hides something that is on.
    # A control in force keeps its pill whatever this says — the rule the
    # shift pills and the custom quality row already live by — so switching
    # this off can never quietly change what a render does.
    "advanced": False,
    # Whether the stage plays a clip the moment it has one — the finished
    # render, and the animated step previews while it samples. On by default
    # because it is what the stage has always done; off is for the canvases
    # where a dozen finished renders is a dozen looping decoders playing for
    # nobody. UI-only like the pills above: nothing queued ever reads it.
    "autoplay_previews": True,
    # Whether a cast member's pictures go along with their description to a
    # still model that was not trained to follow pictures: Krea 2 and MOSS-Image
    # without an edit LoRA or checkpoint, whose text encoder sees a picture and
    # draws from it loosely. Off sends the description alone. A model that reads
    # pictures natively always gets them, and what a member's own card says for
    # a model outranks this. See `compile_image.cast_into_still`.
    "cast_pictures": False,
    # Card labels only; loading and the detail sheet keep their model metadata.
    "lora_skip_metadata": False,
    # How many of a turbo render's opening steps run on the un-distilled
    # weights — the turbo LoRA held off the model for those steps and patched
    # on for the rest. 0 is off, which is what every render did before this
    # existed. See `render.LeadIn` for what it builds and why.
    #
    # Four by default since 2026-09-11. Measured on an 8-hop turbo strip, the
    # brightness step at each cut goes +2.86 (off) -> +1.74 (three) -> +0.98
    # (four), and the texture ratchet falls with it — it is the one lever
    # found that reduces the drift rather than trading it. The cost is those
    # four steps at the base weights' speed.
    #
    # This reaches the render, which is the line the rest of this file draws
    # and the reason it is worth naming out loud: two people opening the same
    # `.json` get the same shot only if they agree about it. It sits here
    # anyway because it is a statement about how you use a distillation rather
    # than about this piece. The LoRA, the steps and the schedule are all still
    # the workflow's; this only says where in that schedule the distillation
    # takes over.
    "turbo_lead_in": 4,
    # What a blended seam hands the next shot. "latent": the run sliced off the
    # source pass's sampler latent (`encode._context_slice`). "levelled": the
    # same slice, pulled back to the first pass's channel statistics before it
    # is pinned (`encode._level`), so the model's own brightening and
    # sharpening stop stacking down a strip. "masked": the same slice written
    # into the next pass's own latent and held there by a noise mask, so the
    # model continues the tokens it made rather than generating new ones under
    # guidance (`encode._masked_prefix`). "frames": the decoded tail encoded
    # again — the road every render took before any of these existed, kept so
    # the four can be compared on the same strip.
    "seam_handoff": "latent",
    # The keystone (`creator/keystone.py`, after roycho87's Geiru Context
    # Suite): what a continued shot carries forward from the first shot of
    # its scene, so the drift a strip picks up seam by seam has a clean frame
    # to be pulled back toward. "keystone": that shot's first latent held in
    # this shot's latent 0. "capstone": the same, plus its last single-frame
    # latent tacked onto the end of every model call from `keystone_lock`
    # steps in. "off": neither, which is every render before this existed.
    # It rides on the masked seam — a blended seam with the keystone on takes
    # the masked road whatever `seam_handoff` says — and a hard cut starts a
    # new scene, so the source moves with the strip on its own. Per seam, the
    # blend pill can switch it off (`keystone: false` on the segment).
    "keystone": "off",
    # The step the capstone joins at: the shot settles its own pose first.
    "keystone_lock": 4,
    # Context noise on the masked run's held steps (ethanfel's): 0..1, the
    # share of the current noise the oldest held step gets, fading to none at
    # the join. Only alongside a keystone.
    "keystone_noise": 1.0,
    # Keystone attention (roycho87's): how much harder the keystone pulls
    # than the carried run on the blocks that carry brightness, taken from the
    # carried run's share only. 1 is off; 20 is the suite's default. Single
    # GPU only — a Raylight render leaves it out and says so.
    "keystone_attention": 20.0,
    # What a screen's tracker looks like: `{"pattern", "colour"}`, from
    # `screens.spec.PATTERNS` and `COLOURS`. The first screen on a shot takes
    # this colour and a second the next free one. It reaches the render — the
    # tracker is a reference picture and the prompt describes it — and sits
    # here anyway, like the turbo lead-in: it says how this machine renders a
    # screen, not what the screen shows. The node stamps it onto each screen
    # before compiling (`screens.spec.stamp`), so a change re-runs the pass.
    "screen_tracker": dict(screen_spec.DEFAULT_STYLE),
    # Whether a render with screens also keeps the raw render and a view of
    # what the screen pass saw — its matte, what stayed on top, the tracked
    # screen — as two more files beside the finished one. For finding out why
    # a screen went wrong; off, a render writes the one file it always did.
    "screen_debug": False,
    # Which loader puts an H3 piece's LoRAs on its quantized checkpoint.
    # "vendored": the pack's stack, which keeps the int8 bake as it is and runs
    # each file as an exact bf16 branch beside it. "core": ComfyUI's own, which
    # dequantizes every layer a file touches, adds the delta and requantizes
    # with fresh rounding — what every published workflow runs on, at the cost
    # of a slightly different base under every LoRA (measured 2026-09-13: the
    # same seed lands on a different shot). Per machine, like the seam
    # handoff; it reaches the graph as a segment input, so a change re-runs
    # the pass. The guide LoRA pass always uses core's, its files' own.
    "lora_loader": "vendored",
    # The motion fix's gate: a pass whose peak frame-to-frame change, at
    # thumbnail scale on 0-255, is under this is left alone
    # (`families/h3/derope.GATE`, and why it is the frames and not the
    # profile). 0 fixes every card that asks. A per-machine dial while the
    # number is being measured; it reaches the graph as a node input, so a
    # change re-runs the pass.
    "motion_fix_abstain": derope.GATE,
    # The weight files this machine last picked, by family: `{family: {slot:
    # filename, dtype, route, devices}}` — the same block a piece carries, in
    # the same shape.
    #
    # Which checkpoints are on this disk is the definition of a per-machine
    # setting, and it is the one this pack kept asking for twice: every new node
    # started with six empty rows, and switching a piece between architectures
    # threw away the files picked for the one being left. A node fills an
    # *empty* row from this and never overrides one the blob answered, so a
    # workflow still says what it rendered on.
    #
    # Nothing queued reads it — a render loads what the piece names. The blocks
    # are not checked against this install's families or folders either: the
    # frontend reads each one back through that family's own slot table, where a
    # key it does not have is dropped.
    "weights": {},
    # The half of the sampler row that is about this card rather than the
    # piece, by family: `{family: {attention, sla_sparsity, chunk_ffn,
    # fp16_accumulation}}` (`sampling.MACHINE`). A node writes it when one of
    # those pills changes; the headless route renders with it, since a script
    # has no node to read the row off and every render it queued ran plain
    # attention with nothing to keep the DiT inside the card. A request may
    # still say otherwise for one render.
    "accel": {},
    # The same answer for the two benches: which checkpoint each of their
    # backends was last run with. They have no piece to record it in — a bench
    # writes a file and forgets — so the pick comes here, keyed by the backend's
    # id the way `weights` is keyed by a family's. Both were being written by
    # the frontend long before this file had a home for them, which meant the
    # pick survived exactly as long as the tab did.
    "upscale_weights": {},
    "control_weights": {},
    # The chat room's rail: which family draws its pictures and which renders
    # its clips, the shape and the short edge it asks for, the turbo and refine
    # switches, and what happens to the seed between renders.
    #
    # Here rather than in the browser's own store for the same reason the
    # weights above are: every one of these is a statement about this machine
    # rather than about any piece — the families it has files for, the size its
    # card can render, whether its GPU wants the distilled checkpoint — and a
    # room that forgot them on every reload would ask the same four questions
    # every morning. Nothing queued reads it; the room sends the rail with each
    # turn and each render, and this is only where it is remembered between them.
    "chat": {},
    # The prompt refiner's choices: which backend answers, which model on each,
    # and the dials around a rewrite. These lived in the browser's own store,
    # which made them a property of one browser profile — a room set up in
    # Firefox was a room with no model in Chrome, on the same machine, against
    # the same server. Every one of them is an answer about this install (the
    # text encoder on this disk, the server on this LAN), so they come here
    # with the rest. The URL and the key are not in it: `refine_remote.py` keeps
    # those, and only the backend's *name* and the model's travel.
    "refiner": {},
    # The DLSS refiner's saved setups, in the order they were saved:
    # `[{"name": "...", "block": {...}}]`. Six numbers is not much to keep, and
    # keeping them is the difference between a profile somebody found by eye and
    # a profile they have to find again on every piece. The block is stored as
    # written and read back through `state.parseNeural`, which clamps it onto
    # this build's ranges — the same deal `weights` has with its slot table.
    "neural_profiles": [],
    # And which of them a piece starts from, as a block rather than a name: a
    # profile deleted after being made the starting one should leave the numbers
    # standing, not send every new piece back to the defaults.
    "neural_start": None,
    # How large this pack draws its own text, as a multiplier on every size in
    # it. 1 is what those sizes were written to be; the Appearance tab offers
    # four points and this file will hold anything between MIN and MAX_TEXT_SCALE
    # so a machine with an unusual screen can go past them by hand.
    #
    # UI-only, like the pills and the previews above: nothing queued reads it,
    # and a `.json` shared with someone else renders the same shot at whatever
    # size their own copy draws its buttons. It is here because it is per-machine
    # — which is the whole of what this file is — and because a screen you have
    # to lean into is not a per-workflow problem.
    "text_scale": 1.0,
    # Whether this pack wears ComfyUI's palette or a dark one of its own.
    #
    # "follow" is the default and is what the stylesheet does unaided: every
    # colour in styles/ derives from the palette the Appearance tab is set to,
    # so the pack changes when the desk does. "dark" keeps a dark ground for the
    # fullscreen editor whatever the desk is set to, which is not stubbornness —
    # it is what a tool for judging pictures is: a still or a frame read against
    # white is read against the wrong thing, and every editor that grades or cuts
    # is dark for that reason. There is deliberately no "light": a light editor
    # over a dark graph is the one combination nobody asks for.
    #
    # "slate" is that same pinned dark with the hue taken out: a near-black
    # neutral ground, the accent drawn in the ink, square corners. The values
    # are in `styles/base.js` under `.mmc-slate`.
    #
    # It reaches the fullscreen shell and not the node faces. A node body sits
    # inside a node ComfyUI draws in its own palette — title, chrome, the padding
    # around whatever the custom node put there — so a dark body on a light desk
    # is a dark island in a white card rather than a dark editor. The shell
    # covers the viewport and has no host chrome left to disagree with.
    #
    # UI-only, like the pills and the text scale above.
    "theme": "follow",
    # How far this pack's surfaces step off the ground beneath them.
    #
    # The four surfaces are each a mix of the palette's ground and its ink; this
    # multiplies how far along that mix each one sits. 1 is the ladder as drawn.
    # It exists because the ladder is proportional to a palette's own contrast,
    # and some palettes have very little — on Github, Nord and Solarized the
    # four surfaces come out close enough to read as two. Below 1 for a flatter
    # face, above 1 to pull the cards apart from what they sit on.
    #
    # UI-only. Applies to whatever palette is in force, including the pinned
    # dark one above and any palette that does not exist yet.
    "surface_lift": 1.0,
    # Whether a reference's latents are kept between renders. On by default:
    # the segment node caches on its whole payload, so editing one word of the
    # prompt re-decodes and re-encodes every reference the shot cites, and a
    # reference does not know the prompt exists. See `latents.py`.
    #
    # This reaches the render the way the lead-in does, and like it, it is a
    # statement about the machine rather than about the piece — off is for a
    # disk with nothing to spare. It cannot change what a render produces:
    # `encode._quantize` runs whether this is on or off, so a hit and a miss
    # send the model the same tensors and this only decides how long the wait is.
    "latent_cache": True,
    # How much of ComfyUI's user directory those latents may fill, in
    # gigabytes. Past it the least recently read entries go. 0 keeps the
    # in-session cache and writes nothing to disk, which is the setting for a
    # box with no room to spare.
    "latent_cache_gb": 8.0,
    # How large each step's preview may be drawn, in pixels on its long edge,
    # and at what quality.
    #
    # The preview is a full-clip animated WebP, re-encoded and broadcast on
    # *every sampling step*, and the box it lands in is a node body — a few
    # hundred pixels wide, or the fullscreen dock at most. Asking for 1024
    # bought nothing anybody could see and cost the encode and the bytes every
    # step; worse, past a few megabytes a frame it is a size some deployments
    # cannot carry at all. A websocket behind a reverse proxy has a frame cap —
    # aiohttp's is 4 MiB and is not raised by default — and a frame over it
    # takes the socket down mid-render rather than arriving late
    # ([#24](https://github.com/roadmaus/ComfyUI-Continuity/issues/24)).
    #
    # So the default is the size a preview is actually looked at, and both
    # numbers are here rather than fixed: a long 720p clip can still cross a cap
    # at 640, and a machine with room to spare can have its 1024 back. Nothing
    # about the render changes either way — this is the picture you watch while
    # it happens, not the one it writes.
    "preview_max_px": 640,
    "preview_quality": 80,
    # Where the user's own `nvngx_dlssnr.dll` is, for the DLSS 5 refiner's
    # extraction on the settings page. A path and nothing else: the pack
    # never reads the DLL to render — it reads the weights the extraction
    # wrote into models/dlss — so this is only what the page shows in its box
    # next time, and empty is the ordinary state of a machine that has not
    # set the refiner up. Per machine by definition: it is a path on this
    # disk. See `neural.py`.
    "neural_dll": "",
    # How long a reference nothing has read is kept, in days. 0 is forever,
    # which is a real answer here rather than a footgun: the ceiling above is
    # what actually bounds the store, and ageing is only for the reference
    # nobody is ever coming back to. Counted from the last read, not the write.
    "latent_cache_days": 30.0,
}

# What the text scale is allowed to be. The floor is where the 9px captions stop
# being legible at all; the ceiling is where a node face holds one pill. Wider
# than the four points the page offers, because the page is a set of good answers
# and this is the limit of the honest ones.
MIN_TEXT_SCALE = 0.8
MAX_TEXT_SCALE = 1.6

# What the pack may wear. "follow" reads ComfyUI's palette; "dark" pins a dark
# ground regardless of it, and "slate" pins a monochrome one. No "light": see
# the note on the setting itself.
THEMES = ("follow", "dark", "slate")

# How far the surface ladder may be pushed. The floor is where the four surfaces
# stop being four; the ceiling is where the cards stop looking like they belong
# to the ground they are on. Wider than the page offers, for the same reason the
# text scale is.
MIN_SURFACE_LIFT = 0.4
MAX_SURFACE_LIFT = 2.0

# How far the lead-in may reach. Not a hard truth about the model — it is the
# point past which the idea stops being a lead-in: the distillation is what the
# remaining steps are for, and a render that spends most of its schedule on the
# base weights at turbo step counts is a bad 20-step render, not a fast one.
MAX_LEAD_IN = 4

# How large the reference cache may be told to grow. Not a truth about disks —
# it is the point past which nobody is choosing a cache size any more, and the
# thing actually wanted is a store somewhere this pack does not put files.
MAX_CACHE_GB = 256.0

# How long the cache may be told to keep a reference. A year, past which the
# honest setting is 0 — forever — rather than a larger number pretending to be
# a policy.
MAX_CACHE_DAYS = 365.0

# What the step preview may be sized and encoded at. The ceiling is the override
# node's own maximum, so a number this file accepts is a number that node has an
# answer for; the floor is where a preview stops being one.
MIN_PREVIEW_PX = 128
MAX_PREVIEW_PX = 1024
MIN_PREVIEW_QUALITY = 1
MAX_PREVIEW_QUALITY = 100


def clean(raw):
    """A settings blob -> the settings this pack will use. Unknown keys dropped.

    Raises ValueError on a key that is present and unusable, so the route can
    refuse it rather than store a value the node would then ignore. A missing
    key is not an error: it is the default, and a file written by an older
    version is missing every key added since.
    """
    if not isinstance(raw, dict):
        raise ValueError("settings must be an object")
    clean_settings = dict(DEFAULTS)
    if "video_crf" in raw and raw["video_crf"] is not None:
        crf = raw["video_crf"]
        # `True` is an int in Python and would sail through as crf 1.
        if isinstance(crf, bool) or not isinstance(crf, (int, float)) or crf != int(crf):
            raise ValueError("video_crf must be a whole number")
        crf = int(crf)
        if not MIN_CRF <= crf <= MAX_CRF:
            raise ValueError(f"video_crf must be between {MIN_CRF} and {MAX_CRF}")
        clean_settings["video_crf"] = crf
    if "turbo_lead_in" in raw and raw["turbo_lead_in"] is not None:
        lead = raw["turbo_lead_in"]
        # `True` is an int in Python and would sail through as a one-step
        # lead-in, the same trap `video_crf` sets above.
        if isinstance(lead, bool) or not isinstance(lead, (int, float)) or lead != int(lead):
            raise ValueError("turbo_lead_in must be a whole number of steps")
        lead = int(lead)
        if not 0 <= lead <= MAX_LEAD_IN:
            raise ValueError(f"turbo_lead_in must be between 0 and {MAX_LEAD_IN}")
        clean_settings["turbo_lead_in"] = lead
    if "motion_fix_abstain" in raw and raw["motion_fix_abstain"] is not None:
        gate = raw["motion_fix_abstain"]
        if isinstance(gate, bool) or not isinstance(gate, (int, float)):
            raise ValueError("motion_fix_abstain must be a number")
        if not 0 <= gate <= 50:
            raise ValueError("motion_fix_abstain must be between 0 and 50")
        clean_settings["motion_fix_abstain"] = float(gate)
    if "screen_tracker" in raw and raw["screen_tracker"] is not None:
        clean_settings["screen_tracker"] = screen_spec.clean_style(raw["screen_tracker"])
    if "screen_debug" in raw and raw["screen_debug"] is not None:
        if not isinstance(raw["screen_debug"], bool):
            raise ValueError("screen_debug must be true or false")
        clean_settings["screen_debug"] = raw["screen_debug"]
    if "neural_dll" in raw and raw["neural_dll"] is not None:
        dll = raw["neural_dll"]
        if not isinstance(dll, str):
            raise ValueError("neural_dll must be a path")
        clean_settings["neural_dll"] = dll.strip()
    if "text_scale" in raw and raw["text_scale"] is not None:
        scale = raw["text_scale"]
        # `True` is an int in Python and would sail through as scale 1, the same
        # trap the two counts above set.
        if isinstance(scale, bool) or not isinstance(scale, (int, float)):
            raise ValueError("text_scale must be a number")
        scale = float(scale)
        if not MIN_TEXT_SCALE <= scale <= MAX_TEXT_SCALE:
            raise ValueError(
                f"text_scale must be between {MIN_TEXT_SCALE} and {MAX_TEXT_SCALE}"
            )
        clean_settings["text_scale"] = scale
    if "surface_lift" in raw and raw["surface_lift"] is not None:
        lift = raw["surface_lift"]
        # `True` is an int in Python and would sail through as lift 1, the same
        # trap every count above sets.
        if isinstance(lift, bool) or not isinstance(lift, (int, float)):
            raise ValueError("surface_lift must be a number")
        lift = float(lift)
        if not MIN_SURFACE_LIFT <= lift <= MAX_SURFACE_LIFT:
            raise ValueError(
                f"surface_lift must be between {MIN_SURFACE_LIFT} and {MAX_SURFACE_LIFT}"
            )
        clean_settings["surface_lift"] = lift
    if "theme" in raw and raw["theme"] is not None:
        theme = raw["theme"]
        if theme not in THEMES:
            raise ValueError("theme must be one of: " + ", ".join(THEMES))
        clean_settings["theme"] = theme
    if "latent_cache_gb" in raw and raw["latent_cache_gb"] is not None:
        size = raw["latent_cache_gb"]
        # `True` is an int in Python and would sail through as one gigabyte,
        # the same trap every count above sets.
        if isinstance(size, bool) or not isinstance(size, (int, float)):
            raise ValueError("latent_cache_gb must be a number")
        size = float(size)
        if not 0 <= size <= MAX_CACHE_GB:
            raise ValueError(f"latent_cache_gb must be between 0 and {MAX_CACHE_GB}")
        clean_settings["latent_cache_gb"] = size
    if "latent_cache_days" in raw and raw["latent_cache_days"] is not None:
        days = raw["latent_cache_days"]
        # `True` is an int in Python and would sail through as one day, the
        # same trap every count above sets.
        if isinstance(days, bool) or not isinstance(days, (int, float)):
            raise ValueError("latent_cache_days must be a number")
        days = float(days)
        if not 0 <= days <= MAX_CACHE_DAYS:
            raise ValueError(f"latent_cache_days must be between 0 and {MAX_CACHE_DAYS}")
        clean_settings["latent_cache_days"] = days
    for key, low, high, unit in (
            ("preview_max_px", MIN_PREVIEW_PX, MAX_PREVIEW_PX, " of pixels"),
            ("preview_quality", MIN_PREVIEW_QUALITY, MAX_PREVIEW_QUALITY, "")):
        if key in raw and raw[key] is not None:
            value = raw[key]
            # `True` is an int in Python and would sail through as 1, the same
            # trap every count above sets.
            if isinstance(value, bool) or not isinstance(value, (int, float)) \
                    or value != int(value):
                raise ValueError(f"{key} must be a whole number{unit}")
            value = int(value)
            if not low <= value <= high:
                raise ValueError(f"{key} must be between {low} and {high}")
            clean_settings[key] = value
    if "weights" in raw and raw["weights"] is not None:
        clean_settings["weights"] = clean_weights(raw["weights"])
    for key in ("upscale_weights", "control_weights"):
        if key in raw and raw[key] is not None:
            clean_settings[key] = clean_weights(raw[key], key)
    if "accel" in raw and raw["accel"] is not None:
        clean_settings["accel"] = clean_accel(raw["accel"])
    if "chat" in raw and raw["chat"] is not None:
        clean_settings["chat"] = clean_chat(raw["chat"])
    if "refiner" in raw and raw["refiner"] is not None:
        clean_settings["refiner"] = clean_refiner(raw["refiner"])
    if "neural_profiles" in raw and raw["neural_profiles"] is not None:
        clean_settings["neural_profiles"] = clean_neural_profiles(raw["neural_profiles"])
    if "neural_start" in raw and raw["neural_start"] is not None:
        clean_settings["neural_start"] = clean_neural_block(raw["neural_start"], "neural_start")
    if "seam_handoff" in raw and raw["seam_handoff"] is not None:
        if raw["seam_handoff"] not in SEAM_HANDOFFS:
            raise ValueError(f"seam_handoff must be one of {', '.join(SEAM_HANDOFFS)}")
        clean_settings["seam_handoff"] = raw["seam_handoff"]
    if "keystone" in raw and raw["keystone"] is not None:
        if raw["keystone"] not in KEYSTONES:
            raise ValueError(f"keystone must be one of {', '.join(KEYSTONES)}")
        clean_settings["keystone"] = raw["keystone"]
    if "keystone_lock" in raw and raw["keystone_lock"] is not None:
        step = raw["keystone_lock"]
        if isinstance(step, bool) or not isinstance(step, (int, float)) or step != int(step):
            raise ValueError("keystone_lock must be a whole number of steps")
        if not 0 <= int(step) <= MAX_KEYSTONE_LOCK:
            raise ValueError(f"keystone_lock must be between 0 and {MAX_KEYSTONE_LOCK}")
        clean_settings["keystone_lock"] = int(step)
    if "keystone_noise" in raw and raw["keystone_noise"] is not None:
        share = raw["keystone_noise"]
        if isinstance(share, bool) or not isinstance(share, (int, float)):
            raise ValueError("keystone_noise must be a number")
        if not 0 <= share <= 1:
            raise ValueError("keystone_noise must be between 0 and 1")
        clean_settings["keystone_noise"] = float(share)
    if "keystone_attention" in raw and raw["keystone_attention"] is not None:
        weight = raw["keystone_attention"]
        if isinstance(weight, bool) or not isinstance(weight, (int, float)):
            raise ValueError("keystone_attention must be a number")
        if not 1 <= weight <= MAX_KEYSTONE_ATTENTION:
            raise ValueError(f"keystone_attention must be between 1 and {MAX_KEYSTONE_ATTENTION:g}")
        clean_settings["keystone_attention"] = float(weight)
    if "lora_loader" in raw and raw["lora_loader"] is not None:
        if raw["lora_loader"] not in LORA_LOADERS:
            raise ValueError(f"lora_loader must be one of {', '.join(LORA_LOADERS)}")
        clean_settings["lora_loader"] = raw["lora_loader"]
    for flag in ("show_shift_pills", "autoplay_previews", "advanced", "latent_cache",
                 "lora_skip_metadata", "cast_pictures"):
        if flag in raw and raw[flag] is not None:
            if not isinstance(raw[flag], bool):
                raise ValueError(f"{flag} must be true or false")
            clean_settings[flag] = raw[flag]
    defaults = default_prefixes()
    for key, kind, legacy in (
            ("video_prefix", "video", outputs.LEGACY_VIDEO_PREFIX),
            ("image_prefix", "still", outputs.LEGACY_IMAGE_PREFIX)):
        clean_settings[key] = clean_prefixes(
            key, raw.get(key), dict(defaults[kind]), legacy)
    return clean_settings


def clean_prefixes(key, raw, defaults, legacy):
    """One kind's `{family: prefix}` block, filled in for every family here.

    Filled rather than sparse because this is what the settings page draws its
    rows from: a family with no entry would be a row with nothing in it, and the
    page would have to know how to compose a default the registry already knows.

    **A string is a settings file written before families had their own
    folders**, and it migrates rather than being refused — but onto *every*
    family of its kind, not just the one that existed. Somebody who pointed
    their stills at `client/stills` meant every still, and a migration that
    quietly moved two of the three architectures somewhere else would be this
    change breaking a working setup. The one string that does not migrate is the
    old default itself: nobody chose it, and carrying it forward would pin the
    whole install to the flat layout it is the point of this to leave.

    A family this install has never heard of keeps its entry, for the reason
    `clean_weights` keeps an unknown slot: a family that is temporarily not
    installed is not a folder anybody wants to type again.
    """
    def cleaned(value, fallback):
        # `outputs.clean` is what the save nodes are held to, so a prefix that
        # would be refused at the end of a render is refused here instead —
        # while it is still a field somebody is editing.
        try:
            return outputs.clean(value, fallback)
        except outputs.PrefixError as exc:
            raise ValueError(f"{key}: {exc}") from exc

    if raw is None:
        return defaults
    if isinstance(raw, str):
        typed = cleaned(raw, legacy)
        if typed != legacy:
            return {family: typed for family in defaults}
        return defaults
    if not isinstance(raw, dict):
        raise ValueError(f"{key} must map a family id to a folder")
    for family, value in raw.items():
        if not isinstance(family, str):
            raise ValueError(f"{key}: a family id must be a string")
        if value is None:
            continue
        defaults[family] = cleaned(value, defaults.get(family, legacy))
    return defaults


# The settings that map a family or backend id to a block of its own, which
# `save` merges per id rather than replacing whole.
KEYED_MAPS = ("weights", "upscale_weights", "control_weights", "accel")


def clean_accel(raw):
    """The remembered machine rows, by family, each held to the row's own checks."""
    if not isinstance(raw, dict):
        raise ValueError("accel must map a family id to a row")
    out = {}
    for family, block in raw.items():
        if not isinstance(family, str):
            raise ValueError("accel: a family id must be a string")
        kept = sampling.machine(block)
        if kept:
            out[family] = kept
    return out


def clean_weights(raw, label="weights"):
    """The remembered weights, as this file will store them.

    Structural only: family -> slot -> filename, plus the `devices` map and the
    two scalars a block carries. What a slot id *means* is the family's, and the
    frontend resolves that against the family's own table on the way back in —
    so a block naming a slot this install has never heard of is stored as
    written rather than refused. What is enforced is that it is a nest of
    strings, because that is what makes the file safe to read back.

    `label` is which setting is being read: the two benches store the same shape
    keyed by a backend id rather than a family, and a refusal has to name the
    key the caller actually sent.
    """
    if not isinstance(raw, dict):
        raise ValueError(f"{label} must be an object")
    out = {}
    for family, block in raw.items():
        if not isinstance(family, str) or not isinstance(block, dict):
            raise ValueError(f"{label} must map a family id to a block of files")
        kept = {}
        for key, value in block.items():
            if not isinstance(key, str):
                raise ValueError(f"{label}: a slot id must be a string")
            if isinstance(value, str):
                kept[key] = value
            elif key == "devices" and isinstance(value, dict):
                kept[key] = {slot: device for slot, device in value.items()
                             if isinstance(slot, str) and isinstance(device, str)}
            else:
                raise ValueError(f"{label}: {family}.{key} must be a filename")
        if kept:
            out[family] = kept
    return out


# The rail's fields, by what each one has to be. Listed rather than validated
# one `if` at a time because they are one control panel and they are read back
# as one block; what they *mean* is the room's and the manifest's, exactly as a
# slot id's meaning is the family's in `clean_weights` above.
#
# The room renders from its own piece, so the two families are its own —
# `video_family` makes the clips and `still_arch` (the pre-stage pill's name
# for an image family) draws the pictures. Which files a family loads is
# `weights` above, the machine's. How a render samples follows the node on
# the canvas unless a side is *pinned*, in which case the room keeps a row of
# its own under `pinned_still` / `pinned_video`: a blank blob of the room's
# family with the sampler row and the turbo switch on it, serialized as the
# node's own widget holds one and read back by the same parser. The rest is
# the shape and the two sizes — a message names a shape — the seed and what
# happens to it after a render, the Refine switch, and a skill appended to
# the room's own prompting. A field this build has never heard of is dropped
# on read, the same way a field a newer build wrote is.
CHAT_NAMES = ("aspect", "skill", "pinned_still", "pinned_video", "video_family", "still_arch",
              "edit_arch")
# `setup` is whether the room's first run has been answered on this machine —
# the three questions are asked until it is, and "Set up again" clears it.
# `magic` has a family's own magic prompt write the caption a still is drawn
# from where the family reads one (`routes/chat._magic`), and `magic_bboxes`
# keeps the element boxes that prompt places, which upstream drops by default.
CHAT_FLAGS = ("refine", "setup", "magic", "magic_bboxes")
# `short_edge` is what a rail saved before the edge was split per kind holds;
# the room reads it for both and writes the two it has now.
CHAT_COUNTS = (("short_edge", 1), ("still_edge", 1), ("video_edge", 1), ("seed", 0),
               ("reply_tokens", 1))
# What the seed does after a render: kept, or rolled — the room's version of
# the node's `control_after_generate`.
SEED_POLICIES = ("fixed", "random")
# The verbosity dial, 0 to 1: a fraction, not a count, so it has its own check.
CHAT_DIALS = ("verbosity",)
# How many model calls Director plans a piece in (`director_calls.STEPS`):
# many small ones, which hold on every model, or two large ones for a model
# that can carry a whole brief at once.
PLAN_STEPS = ("small", "large")


def clean_chat(raw):
    """The chat room's rail, as this file will store it.

    Structural only: an aspect label is checked against the family's table
    where the pill is drawn, not here, and a skill name against the folder
    when it is read. What *is* enforced is that every field is the kind of thing it says it is,
    because that is what makes the file safe to read back — and a field this
    build has never heard of is dropped rather than refused, so a rail written
    by a newer version does not cost somebody the rest of their settings.
    """
    if not isinstance(raw, dict):
        raise ValueError("chat must be an object")
    kept = {}
    for key in CHAT_NAMES:
        if raw.get(key) is None:
            continue
        if not isinstance(raw[key], str):
            raise ValueError(f"chat.{key} must be a name")
        kept[key] = raw[key]
    for key in CHAT_FLAGS:
        if raw.get(key) is None:
            continue
        if not isinstance(raw[key], bool):
            raise ValueError(f"chat.{key} must be true or false")
        kept[key] = raw[key]
    for key, floor in CHAT_COUNTS:
        if raw.get(key) is None:
            continue
        value = raw[key]
        # `True` is an int in Python and would sail through as one pixel, the
        # same trap every count in `clean` sets.
        if isinstance(value, bool) or not isinstance(value, (int, float)) \
                or value != int(value):
            raise ValueError(f"chat.{key} must be a whole number")
        if int(value) < floor:
            raise ValueError(f"chat.{key} must be {floor} or more")
        kept[key] = int(value)
    for key in CHAT_DIALS:
        if raw.get(key) is None:
            continue
        value = raw[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)) \
                or not 0 <= value <= 1:
            raise ValueError(f"chat.{key} must be a number from 0 to 1")
        kept[key] = float(value)
    if raw.get("seed_policy") is not None:
        if raw["seed_policy"] not in SEED_POLICIES:
            raise ValueError("chat.seed_policy must be one of " + ", ".join(SEED_POLICIES))
        kept["seed_policy"] = raw["seed_policy"]
    if raw.get("plan_steps") is not None:
        if raw["plan_steps"] not in PLAN_STEPS:
            raise ValueError("chat.plan_steps must be one of " + ", ".join(PLAN_STEPS))
        kept["plan_steps"] = raw["plan_steps"]
    return kept


REFINER_BACKENDS = ("local", "remote")
REFINER_NAMES = ("model", "remoteModel", "language", "skill")
# `reasoning` lets every LLM call think (`families/refine.reasoning`): off,
# the suppression the small models need; on, room for the large ones.
REFINER_FLAGS = ("eject", "reasoning")
REFINER_TABLES = ("skillModes", "templates")


def clean_refiner(raw):
    """The prompt refiner's choices, as this file will store them.

    Structural, on the same terms `clean_chat` sets: a model name is kept as
    written and judged where it is loaded, a table maps names to names, and a
    key this build has never heard of is dropped rather than refused. The
    numbers are checked for being numbers and nothing more — `refine.py` clamps
    a reply budget onto its own range where it is spent, and a temperature is
    the model's to complain about.
    """
    if not isinstance(raw, dict):
        raise ValueError("refiner must be an object")
    kept = {}
    if raw.get("backend") is not None:
        if raw["backend"] not in REFINER_BACKENDS:
            raise ValueError("refiner.backend must be one of " + ", ".join(REFINER_BACKENDS))
        kept["backend"] = raw["backend"]
    for key in REFINER_NAMES:
        if raw.get(key) is None:
            continue
        if not isinstance(raw[key], str):
            raise ValueError(f"refiner.{key} must be a name")
        kept[key] = raw[key]
    for key in REFINER_FLAGS:
        if raw.get(key) is None:
            continue
        if not isinstance(raw[key], bool):
            raise ValueError(f"refiner.{key} must be true or false")
        kept[key] = raw[key]
    for key in ("temperature", "seed", "maxTokens"):
        if raw.get(key) is None:
            continue
        value = raw[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"refiner.{key} must be a number")
        kept[key] = value
    for key in REFINER_TABLES:
        if raw.get(key) is None:
            continue
        table = raw[key]
        if not isinstance(table, dict) or not all(
                isinstance(name, str) and isinstance(value, str)
                for name, value in table.items()):
            raise ValueError(f"refiner.{key} must map names to names")
        kept[key] = dict(table)
    return kept


# How long a saved refiner setup's name may be, and how many may be kept. Both
# are about the popover that lists them rather than about the file: a name that
# does not fit on a row is a name nobody can tell from the one above it, and a
# list past this length has stopped being a shelf of favourites.
MAX_PROFILE_NAME = 40
MAX_NEURAL_PROFILES = 24


def clean_neural_block(raw, label):
    """One refiner setup: the fields `neural.Request` is built from.

    Numbers are stored as sent, not clamped. `neural.py` clamps every one of
    them at the point it builds a request, and `state.parseNeural` does the same
    on the way into a popover, so a profile saved on a build with wider ranges
    comes back narrowed rather than refused — which is what keeps a settings
    file readable by the build before and after this one.
    """
    if not isinstance(raw, dict):
        raise ValueError(f"{label} must be an object")
    block = {}
    for key in ("model", "profile", "precision"):
        value = raw.get(key)
        if value is not None:
            if not isinstance(value, str):
                raise ValueError(f"{label}: {key} must be a word")
            block[key] = value
    for key in ("scale", "detail", "colour", "intensity", "structure", "tone", "skin"):
        value = raw.get(key)
        if value is not None:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"{label}: {key} must be a number")
            block[key] = float(value)
    for key in ("on", "auto_mask"):
        value = raw.get(key)
        if value is not None:
            if not isinstance(value, bool):
                raise ValueError(f"{label}: {key} must be true or false")
            block[key] = value
    return block


def clean_neural_profiles(raw):
    """The saved refiner setups: a list of `{name, block}`, in order.

    A list rather than a map because the order is the user's — they are read
    back as a row of chips, and a map would hand that order to whatever the JSON
    decoder felt like. Names are unique: saving over one is how a setup is
    edited, and two chips reading the same is not a shelf anybody can use.
    """
    if not isinstance(raw, list):
        raise ValueError("neural_profiles must be a list")
    out, seen = [], set()
    for entry in raw[:MAX_NEURAL_PROFILES]:
        if not isinstance(entry, dict):
            raise ValueError("neural_profiles: each entry must be an object")
        name = entry.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError("neural_profiles: each entry needs a name")
        name = name.strip()[:MAX_PROFILE_NAME]
        if name in seen:
            continue
        seen.add(name)
        out.append({"name": name,
                    "block": clean_neural_block(entry.get("block"), f"neural_profiles: {name}")})
    return out


def path():
    """The settings file. Imported lazily so this module stays standalone."""
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), FILE)


def legacy_path():
    """Where the same settings sat under the old name. See `LEGACY_FILE`.

    Off `path()` rather than off `folder_paths` a second time: this module keeps
    exactly one ComfyUI import, in `path`, so that it runs standalone under
    `tests/test_settings.py` — and a second one here would be a second thing a
    caller has to know to replace.
    """
    return os.path.join(os.path.dirname(path()), LEGACY_FILE)


def load():
    """The stored settings, with every key filled in.

    A file that cannot be read or cannot be understood reads as the defaults —
    which is what this pack did before anyone opened the settings page, and what
    the page will show, so a value that did not survive is visibly gone rather
    than quietly in force.
    """
    for candidate in (path(), legacy_path()):
        try:
            with open(candidate, "r", encoding="utf-8") as handle:
                return clean(json.load(handle))
        except (OSError, ValueError):
            continue
    # Through `clean` rather than a copy of DEFAULTS, so the per-family
    # folder blocks come back as this file's own dicts and no caller can
    # reach the defaults through them.
    return clean({})


def save(raw):
    """Store a settings patch and hand back the whole stored file. Raises
    ValueError on a value this pack will not write.

    A patch, not a replacement: the settings page sends the one field somebody
    just edited, and every field it did not send is one somebody chose earlier.
    `clean` starts from the defaults — it has to, since it is also what reads a
    file written by an older version — so the merge happens here, over what is
    on disk, or typing a video folder would quietly put the stills folder back.
    """
    if not isinstance(raw, dict):
        raise ValueError("settings must be an object")
    current = load()
    merged = {**current, **raw}
    # The per-family (per-backend) maps merge one level down: a patch
    # naming Krea 2's files says nothing about H3's. Every writer of these
    # used to send the whole map from its own cache of it, and a cache primed
    # before another tab, the chat room or the node had written — or never
    # primed at all — put an empty map over every other family's picks. The
    # block a patch does name replaces that family's whole block: a node
    # writes only what is picked, so a slot it cleared is cleared here too.
    for key in KEYED_MAPS:
        if isinstance(raw.get(key), dict) and isinstance(current.get(key), dict):
            merged[key] = {**current[key], **raw[key]}
    stored = clean(merged)
    target = path()
    os.makedirs(os.path.dirname(target), exist_ok=True)
    # Written whole and moved into place: the save node reads this file while
    # renders are queued, and a half-written one would read as the defaults.
    temporary = f"{target}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(stored, handle, indent=2)
    os.replace(temporary, target)
    return stored


def reset():
    """Throw the settings file away and hand back the defaults.

    Deleted rather than overwritten with `DEFAULTS`: a file holding every
    default is indistinguishable on disk from a file somebody set every value in
    by hand, and this pack's own rule is that an absent file *is* the defaults
    (see `load`). Taking the legacy one with it, or the next `load` would find
    the old name and put the old choices straight back.

    A file that is already gone is not a failure — the end state is what was
    asked for either way.
    """
    for candidate in (path(), legacy_path()):
        try:
            os.remove(candidate)
        except FileNotFoundError:
            pass
    return clean({})


def video_crf():
    """The quality target for every video this pack writes."""
    return load()["video_crf"]


def video_prefix(family):
    """Where `family`'s finished renders land, unless the blob says otherwise."""
    return (load()["video_prefix"].get(family)
            or default_prefixes()["video"][family])


def image_prefix(family):
    """Where `family`'s pre-stage stills land, unless the blob says otherwise."""
    return (load()["image_prefix"].get(family)
            or default_prefixes()["still"][family])


def turbo_lead_in():
    """How many opening steps a turbo render samples without the distillation."""
    return load()["turbo_lead_in"]


def seam_handoff():
    """What a blended seam hands the next shot: one of `SEAM_HANDOFFS`."""
    return load()["seam_handoff"]


def keystone():
    """What a continued shot carries from its scene's start: `KEYSTONES`.

    -> `{"capstone": bool, "lock": int, "noise": float, "attention": float}`,
    or None when off. `attention` 1.0 is keystone attention off.
    """
    clean = load()
    if clean["keystone"] == "off":
        return None
    return {"capstone": clean["keystone"] == "capstone",
            "lock": int(clean["keystone_lock"]),
            "noise": float(clean["keystone_noise"]),
            "attention": float(clean["keystone_attention"])}


def lora_loader():
    """Which loader puts an H3 piece's LoRAs on: one of `LORA_LOADERS`."""
    return load()["lora_loader"]


def motion_fix_abstain():
    """The peak motion under which the motion fix leaves a pass alone."""
    return float(load()["motion_fix_abstain"])


def cast_pictures():
    """Whether stills send a member's pictures to weights that do not follow them."""
    return bool(load()["cast_pictures"])


def screen_tracker():
    """What a screen's tracker looks like on this machine: `{"pattern", "colour"}`."""
    return dict(load()["screen_tracker"])


def screen_debug():
    """Whether a render with screens also keeps its raw render and debug view."""
    return bool(load()["screen_debug"])


def neural_dll():
    """Where the settings page last pointed at the user's DLSS DLL; "" if never."""
    return load()["neural_dll"]
