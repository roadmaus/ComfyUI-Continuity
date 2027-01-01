"""`creator_data` (the UI's JSON blob) -> a validated, ordered generation request.

This is the load-bearing module. The `@chip` a user types in the prompt box is
not decoration: it is how they bind a slot to a role ("use @img-2 for their
face"), and H3 only understands that binding through its own ordinal labels,
`<Picture N>` / `<Video N>` / `<Audio N>`.

So the ordinals assigned here MUST match the order the encoder presents
references to the tokenizer, or `<Picture 3>` in the prompt points at the wrong
tensor and the failure is silent — a slightly-wrong video, not an exception.
That order is: images, then videos (each video's soundtrack emitting its
`<Audio j>` label *before* its own `<Video k>`), then standalone audio, with
ordinals counted 1-based per type across that sequence. `encode.py` walks the
lists this module produces in exactly that order; the two must be read together.
"""

import re
from dataclasses import dataclass, field, replace

from . import canvas
from . import crop as framing
from . import redetail
from . import refmod
from . import sound
from . import variations
from .families import grammar, registry
from .families.h3 import contextir, declare as h3, subjects
from .screens import spec as screen_spec

# Two bounds, on two different quantities, and only the second one is about work.
#
# Cards are bounded so that a corrupt or generated blob is not walked at all —
# nothing structural, and deliberately far above any real piece. It used to be 24
# and it used to claim to be the work bound ("low enough that a malformed blob
# does not run for a day"), which it never was in either direction: a segment
# stopped being a generation when merging arrived, so 24 cards merged end to end
# is *one* pass, while 24 unmerged cards of a minute each is 24 generations of
# 1445 frames — exactly the runaway it was meant to prevent. Cards do not measure
# work, and a real ten-minute piece was being refused by a number that was not
# measuring anything.
MAX_SEGMENTS = 240

# What does measure work: the frames the queue will actually deliver, summed over
# the passes and less what each seam re-generates. Frames are the only quantity
# here that maps to time — passes do not, because a pass is anything from 5 to
# 1445 frames, and cards do not, because a run of them is one generation.
#
# Half an hour of finished video. Not a statement about the weights: no
# deliberate piece in one node reaches it, and a blob that asks for more asked by
# accident. `timeline_frames` is what `max_timeline_frames` is checked against.
#
# Held in minutes and converted per family, because a frame is not an amount of
# time. It is 1/`rules.fps` of one, so the same frame count is half an hour on
# H3 and twenty-four minutes on a family sampling at 30 — and the bound is a
# statement about length, which is what makes minutes the honest unit for it.
MAX_TIMELINE_MINUTES = 30


def max_timeline_frames(rules):
    """The work bound in this family's own frames."""
    return MAX_TIMELINE_MINUTES * 60 * rules.fps

# How much of the previous segment's sound is handed to the next one.
#
# Not the whole thing: a reference audio block costs `40 * seconds * 2` rows in
# the packed sequence, and those rows ride through every sampling step.
#
# It used to cost more than that. An audio reference advances the layout's RoPE
# cursor by its own length, and stock pins keyframe cond rows at the text — so a
# long tail turned the inherited start frame from "this is frame 0" into "this is
# from some seconds earlier", and the seam quietly stopped being a seam.
# `encode.py` now keys every keyframe with its real pixel index and `payload.py`
# places it on the target clip's own origin, so the tail's length no longer moves
# the inherited frame. Only the sampling cost argues for a short one.
#
# A short tail is also all a seam needs: what carries across a cut is the room
# tone, the key and the tempo, not the phrase.
DEFAULT_AUDIO_TAIL_S = 1.0
MAX_AUDIO_TAIL_S = 4.0

HANDLE_RE = re.compile(r"@([A-Za-z]+-\d+)")

# How a piece reaches the size it is finished at — one choice, three answers,
# and the pill asks it once. "two_pass" samples at `sample_edge` — the trained
# 768 px edge unless the blob lowers it — and refines up to the slider;
# "direct" is the old behaviour, one pass at the slider's size, which past
# native is off-distribution. "redetail" hands the finished pass to an upscale
# backend that is not the family's own: one sampling pass, never above the
# native edge, then a generative x2 re-render through LTX 2.5's IC-LoRA
# (`redetail.py`). It is the only one of the three whose finished size is not
# the slider's — it is twice what was sampled, which is the only way any of
# them reaches past the family's own edge. Mirrored by the resolution popover
# in `pills.js`.
UPSCALE_MODES = ("two_pass", "direct", "redetail")

# How much of the schedule the refine pass runs. 0.5 keeps the first pass's
# composition and motion while re-resolving the detail the interpolation
# blurred; the ceiling stays under 1.0 because at 1.0 the pass is a fresh
# generation that owes the first one nothing — and because the audio ride-along
# divides by (1 - the starting sigma), which full denoise would send to zero.
DEFAULT_REFINE_DENOISE = 0.5
MIN_REFINE_DENOISE = 0.1
MAX_REFINE_DENOISE = 0.9
# What draws the first pass's picture up to the target before the refine.
# "bicubic" is the road every two-pass render took; "trained" is the family's
# latent upscaler, a file the piece picks under weights (H3's `upscaler` slot).
# The frontend applies the measured recipe when the switch is thrown — 0.3 and
# 3 steps for the trained net — but the numbers are the blob's, not implied.
REFINE_UPSCALERS = ("bicubic", "trained")
DEFAULT_REFINE_UPSCALER = "bicubic"
# Steps the refine runs at the target; 0 is the sampler's own count, which
# with `denoise` under 1 means the whole count again over the lower schedule.
DEFAULT_REFINE_STEPS = 0
MAX_REFINE_STEPS = 200

# How far the seam restore re-noises the frames a continued shot inherits. 0 is
# off, and the default: the pass in front hands over its tail exactly as it
# wrote it. On, the tail is re-sampled from this far down the schedule against
# the shot's own references before the next pass conditions on it — see
# `Compiled.seam_restore`. The ceiling is the refine pass's, for the same
# reason: at 1.0 nothing of the frames being restored survives.
MIN_SEAM_RESTORE = 0.1
MAX_SEAM_RESTORE = 0.9

# The face pass: after a pass is decoded, its face is cropped out frame by frame,
# re-generated by H3 at a canvas where it is large, and composited back. See
# `faces.py` for why that is a different fix from a bigger canvas — H3 draws a
# face badly in proportion to how small the head is *in frame*, which no amount
# of resolution reaches.
#
# The canvas the crop is generated at. Square, because a head with its shoulders
# is, and because the crop's aspect has to be the canvas's or the resize hands
# the model a face it has never seen. 512 by default: the face fills it, so the
# detail is in the head rather than in the pixels around it, and it costs about a
# quarter of a 768-native pass. The ceiling is native — past it the weights are
# off-distribution again and the crop has no more detail to give.
#
# H3's edges, spelled as H3's: the pass is written against its detector, its
# frame grid and its re-encode, and every other family declares `face: False`.
# A family that grows a face pass brings its own bounds with it.
DEFAULT_FACE_CANVAS = 512
MIN_FACE_CANVAS = h3.RULES.min_short_edge
MAX_FACE_CANVAS = h3.RULES.native_short_edge

# How much of the schedule the face pass runs. Not an SDXL number and not
# comparable to one: H3 is flow matching under a large sigma shift, so at the
# checkpoints' own shift of 12 this starts around an effective sigma of 0.66.
# It is also only the *ceiling* — `faces.strengths` scales it down per frame by
# how big the face already is, and the two are calibrated as a pair.
DEFAULT_FACE_DENOISE = 0.45
MIN_FACE_DENOISE = 0.1
MAX_FACE_DENOISE = 0.9

# What a shot may say about the piece's face pass. Absent is the third state and
# the default: inherit. A shot cannot set the canvas or the denoise — those are
# how the pass works, and one render has one answer; what a card gets to say is
# whether this shot is one of the ones that needs it.
FACE_OVERRIDES = ("on", "off")

# H3's pair, which is what every reader that predates a second family spells.
# `registry.ROUTED` is the family-aware answer and is what the functions below
# ask; this stays because H3's own modules mean these two and nothing else.
CHECKPOINTS = registry.ROUTED[registry.DEFAULT_VIDEO]

# Which of a reference video's streams are actually referenced. "sound" drops the
# picture entirely: the file becomes an audio reference like any other, which is
# how you cite a clip's soundtrack without also citing how it looks.
TRACKS = ("picture", "picture+sound", "sound")

# What a reference is encoded at when the blob does not say, per kind.
#
# Both entries are the behaviour that shipped before the setting reached video,
# so a blob written without one is read exactly as it used to be. They differ
# because `max` means something different for each: an image's is the reference
# pipeline's 2048 short edge, a video's is core's 768-short-edge reference
# canvas, which is already the ceiling — for video the setting only ever buys
# speed, never more detail than it had.
DEFAULT_REF_SIZE = {"image": "match", "video": "max"}

# What of a reference is actually the reference. "full" — the default and the
# only behaviour that existed before the setting — is the whole file.
#
# The others narrow it: a "person" reference contributes the person's likeness
# and nothing else, so the picture's background, palette and pose stop bleeding
# into the target video the moment the user says "them from @img-1". The DiT is
# handed the same tensor either way — the narrowing lives in the prose, which
# is where H3's reference form expresses it (`retention_analysis`) — so the
# field is read by the refiner's glossary and by nothing on the encode path.
#
# A still can also be narrowed to "motion": the guide lists actions and poses
# among what a `<Subject N>` may denote, and a photograph of somebody mid-swing
# lends that swing to whoever the cast puts in the shot — one pose, where a clip
# lends the whole movement.
#
# A clip can be narrowed the same five ways, and three more that only a moving
# picture has. They are the roles H3's reference guide gives a video, and each
# one is a different label in the rewrite: "motion" and the four content takes
# mine the clip for a `<Subject N>` and leave its structure behind, while
# "camera", "edit" and "continue" are the whole-video relationships the guide
# reserves `<Video N>` for. Naming the role here is what lets the refiner pick
# the label — the file rides in identically either way.
#
# Audio narrows too, along the roles the guide gives `<Audio N>`: a signal that
# is copied outright, or one only referenced for its timbre, its style or its
# texture. Those are the two task-type prefixes ("audio reuse" against "audio
# reference") and the two ends of the audio retention scale, so naming the role
# on the chip is what decides both.
IMAGE_TAKES = ("full", "person", "object", "scene", "style", "motion")
VIDEO_TAKES = IMAGE_TAKES + ("camera", "edit", "continue")
AUDIO_TAKES = ("full", "voice", "music", "ambience", "copy")
TAKES = {"image": IMAGE_TAKES, "video": VIDEO_TAKES, "audio": AUDIO_TAKES}

# The storyboard: a contact sheet of the shots before a card, handed to it as
# one more picture reference (issue #43). It is made in the graph, off the
# passes as they were rendered, so it has no file and no place in a blob's
# asset list — the compiler adds it to the plan itself when the payload says
# there is one, under a handle no `@` citation can spell (`HANDLE_RE` wants a
# dash and a number) and a take no picker offers. It rides *last* among the
# pictures so every reference the user attached keeps the `<Picture N>` it had
# without it, and the cache entry that goes with it.
STORYBOARD_HANDLE = "storyboard"
STORYBOARD_TAKE = "storyboard"
# 3 x 3 — the sheet the reporter measured with, and the largest grid on which a
# cell still reads as a room at the generation's own canvas (`ref_size` match):
# each is a ninth of the area, which is enough for where things stand and not
# for whose face it is.
STORYBOARD_CELLS = 9
# What every shot on the strip is shown, unless its card says otherwise:
# nothing, the shot in front of it, or every shot before it. `all` is the one
# worth defaulting to when the switch is on — the first shot's cells stay in
# view as the tone the piece opened on, where a sheet of the previous shot
# alone shows each shot the drift of the one before it as the room.
STORYBOARD_MODES = ("previous", "all")
# How firmly the sheet holds (issue #96): the retention marker its line in the
# prompt carries, strongest first. The piece stores the marker itself, and only
# when it is not the first, so every piece written before the choice existed
# keeps its prompt and its cache. What each one says is the H3 prompt's
# (`families/h3/contextir.STORYBOARD_RETAINS`).
STORYBOARD_HOLDS = ("fully_preserved", "partially_preserved", "weak_reference")
# The longest line the piece may write about what carries over. It stands in
# one line of `retention_analysis`, where a paragraph would crowd out the
# lines about every other reference.
STORYBOARD_CARRIES_MAX = 400


class CompileError(ValueError):
    """A `creator_data` blob that cannot become a valid H3 request."""


@dataclass
class Asset:
    handle: str          # "img-1", "vid-1", "aud-1" — what the user types after @
    kind: str            # image | video | audio
    role: str            # reference | first_frame | last_frame
    filename: str        # relative to ComfyUI/input
    track: str | None = None   # video only: one of TRACKS; None for images and audio
    ref_size: str = "match"    # reference image/video: match | max; see DEFAULT_REF_SIZE
    trim: tuple[float, float] | None = None   # video/audio only: (start, end) seconds; None = whole file
    takes: str = "full"        # reference: one of TAKES[kind]; what of it is the reference
    # guide only: which tracing the bench wrote it with ("edges", "depth", ...).
    # Read by nothing on the encode path — a guide is not encoded — and only so
    # that a family can say when its weights were never post-trained on this
    # kind of drawing. Empty for a guide that did not come off the bench, which
    # is a thing nothing can be said about rather than a thing to guess at.
    op: str = ""
    # guide only: how firmly this one drawing holds, where it says — a shot the
    # blockout bench staged carries its own (firm or loose). None is the
    # switch's strength, which is every guide that did not come off the bench.
    strength: float | None = None
    # Whether the picker lifted this picture off its background before writing
    # it. Recorded rather than acted on: the file named above *is* the cut-out
    # one, so nothing downstream has anything left to do — this is what lets the
    # card say so, and what lets the picker rebuild the same plate.
    cut: bool = False
    # A plate's panels, in layout order — `Asset`s of their own, each naming one
    # of the pictures that went into the composite this asset's `filename`
    # points at. Empty on an ordinary attachment, which is every asset that is
    # one photograph. See `creator/plate.py`.
    panels: tuple = ()
    # A panel arranged by hand: `(x, y, w, h)` fractions of the sheet's canvas,
    # or None for a grid cell. Recorded for the same reason `cut` is — the
    # composite already looks like this — and read by exactly one thing, the
    # caption's "panel 3 is top right" (`families/ltx25/sheet._placed`).
    rect: tuple | None = None
    # The framing set on a picture or a clip — a turn, a mirror, a window — or
    # None for the file as it is. Applied wherever the file is read
    # (`media.load_image`, `media.load_video`, the clip graph, the still
    # families' graph) and reflected wherever its size is asked for. See
    # `creator/crop.py`.
    crop: framing.Crop | None = None
    # The saved renditions of this picture, by latent space: `{"h3_video":
    # "refmod:cast/anna", "flux2": "refmod:cast/anna.flux2"}`. The picture
    # stays the reference on the piece — it is what every family can read and
    # what the still families are handed — and the family rendering it takes
    # the mod for its own space (`mod_for`) or encodes the picture as it always
    # has. Empty on a picture nobody saved, and on a mod asset, which *is* one
    # rendition. See `creator/refmod.py` and `families/h3/encode`.
    mods: dict = field(default_factory=dict)
    # The storyboard's alone (issue #96): the marker its retention line
    # carries, and the line the piece wrote about what carries over, or empty
    # for the defaults. On the sheet's asset because the prompt is written from
    # the plan, and the asset is what the plan holds. See `storyboard_hold`.
    hold: str = ""
    carries: str = ""

    @property
    def mod(self):
        """A saved reference (`refmod:<name>`): its latent is read off the file
        and never encoded, and its picture is decoded from that latent. Read off
        the filename rather than stored beside it, so a blob cannot say one thing
        in two places. See `creator/refmod.py`."""
        return refmod.is_mod(self.filename)

    def mod_for(self, space):
        """The mod a family in `space` reads this reference from, or None to
        encode the file. A mod asset answers itself; a picture answers the
        rendition it carries for that space, if it has one."""
        if self.mod:
            return self.filename
        return self.mods.get(space) or None


@dataclass
class CanvasSpec:
    """A resolved canvas, so a timeline can hold every segment to one geometry.

    Segments are concatenated frame-by-frame at the end, which is only defined if
    they all came out the same size. So the first segment resolves the canvas
    the way a lone generation would — from its own keyframe, if it has one — and
    every segment after it is compiled against that answer rather than its own.
    """
    width: int
    height: int
    ratio: float
    label: str
    from_image: bool
    clamped: bool


@dataclass(frozen=True)
class Refine:
    """The second half of a two-pass render: the canvas the refinement lands on
    and how much of the schedule it runs. On `Compiled` only when the first
    pass samples under the slider's canvas — past native by default, or
    anywhere the blob's `sample_edge` sits below the slider — and the mode says
    "two_pass". With the two edges equal the passes collapse into one render
    and there is nothing to refine up to.
    """
    width: int
    height: int
    denoise: float
    # See `REFINE_UPSCALERS` and `DEFAULT_REFINE_STEPS`. Both read by H3's
    # `emit_refine`; LTX's second stage is its own trained upscaler on a
    # fixed schedule and reads neither.
    upscaler: str = DEFAULT_REFINE_UPSCALER
    steps: int = DEFAULT_REFINE_STEPS


@dataclass(frozen=True)
class Face:
    """The face pass: the canvas each crop is generated at, and how much of the
    schedule it runs. On `Compiled` when the piece asks for it and this shot has
    not turned it off. The canvas is square — see `DEFAULT_FACE_CANVAS`.
    """
    width: int
    height: int
    denoise: float


@dataclass(frozen=True)
class ReDetail:
    """The re-detail pass: the canvas the finished pass is re-rendered at.

    On `Compiled` when the upscale pill says "redetail". Unlike `Refine` it
    changes nothing about what the sampler is handed — it happens after the pass
    is decoded and written, like `Face` — and unlike `Face` it hands back a pass
    at a *different size*, which is why every part of the reel has to be running
    it and why a strip carrying supplied footage cannot.

    No denoise: the schedule is the model's own eight steps and there is no
    partial version of it (`redetail.SIGMAS`).
    """
    width: int
    height: int


@dataclass
class Compiled:
    mode: str
    checkpoint: str                 # fl2va | ref2va — which MODEL input is routed out
    prompt: str                     # the composed Context-IR: instruction + sections
    body: str                       # just the description, @handles and triggers resolved
    frames: int
    seconds: float                  # the real duration, not the pill's whole number
    width: int
    height: int
    ratio: float
    ratio_label: str
    ratio_from_image: bool
    ratio_clamped: bool
    soundscape: str = ""            # overall_soundscape, as written
    music: str = ""                 # non_diegetic_music, as written
    first_frame: Asset | None = None
    last_frame: Asset | None = None
    # The ControlNet guide this shot is aimed at, or None. An `Asset` like the
    # keyframes beside it, so its window comes off `trim` exactly as a reference
    # clip's does and nothing had to invent a second way of saying "these
    # seconds of that file". Whether the branch that reads it is actually loaded
    # is the guide *switch*'s answer, not this one's — see `creator/guide.py`.
    guide: Asset | None = None
    ref_images: list[Asset] = field(default_factory=list)
    ref_videos: list[Asset] = field(default_factory=list)
    ref_audios: list[Asset] = field(default_factory=list)
    labels: dict[str, str] = field(default_factory=dict)   # handle -> "<Picture 1>"
    # The cast this generation carries — the subjects its own text cited — and
    # what each became. Kept apart from `labels` rather than merged into it
    # because the two are addressed differently: a file's handle is recognised
    # by its shape, a subject's only by being declared. See `subjects.py`.
    cast: list = field(default_factory=list)               # subjects.Subject
    subject_labels: dict[str, str] = field(default_factory=dict)  # name -> "<Subject 1>"
    # The reference walk, on a reference generation only — whatever the family
    # calls one (H3's REF2VA, LTX 2.5's REF2V). See `plan_references`.
    plan: list[dict] = field(default_factory=list)
    triggers: list[str] = field(default_factory=list)      # already prefixed onto `prompt`
    checkpoint_pinned: bool = False                        # the user chose it; not derived
    # Whether this generation's length is the model's to pick. `frames` above
    # is still filled in — it is what the strip's bar counts and what the queue
    # guard is checked against — but on a family with a duration head the
    # segment node replaces it with the head's answer, which cannot be known
    # until the prompt has been encoded and the transformer loaded. So this is
    # the one number in `Compiled` that is an estimate rather than a fact, and
    # it is flagged here rather than left for a reader to discover.
    auto_duration: bool = False
    # Timeline only: the first frame is the previous segment's last frame, which
    # is a tensor produced mid-graph and so has no Asset and no filename.
    continues: bool = False
    # Timeline only: whether a storyboard of earlier shots rides in as the last
    # picture reference. The asset is in `ref_images` under `STORYBOARD_HANDLE`
    # like any other; this says so without a scan, for the node that has to
    # fill it from its socket.
    storyboard: bool = False
    # How many of the source segment's last frames the seam inherits. 1 is the
    # classic seam — the last frame becomes this segment's first. More pins the
    # whole run as never-denoised context at the head of this segment's
    # timeline, so the model reads real motion instead of guessing it from a
    # still; those frames are re-generated and trimmed off after decode. Only
    # the counts the video VAE's temporal grid can encode standalone.
    feather: int = 1
    # How far the inherited run is re-noised and re-sampled before this segment
    # conditions on it, or 0 for handed over as written (issue #41). Every
    # continued pass comes out a little softer than the one it continues, and
    # because the next seam anchors on that softer tail the loss compounds
    # down a strip. Restoring the tail first breaks the chain at every seam:
    # the run is re-drawn against the source shot's references and prompt, at
    # the same canvas, from partway down the schedule — enough to re-resolve
    # detail, not enough to move the picture. A family with no such pass
    # ignores it; see `base.Family.restores_seams`.
    seam_restore: float = 0.0
    # Whether the seam's *boundary* frame — the source segment's last one — is
    # also presented to the text encoder as a picture, on top of the inherited
    # run going to the DiT as pinned guides.
    #
    # Off by default on a blended seam, and that is a correction. It used to be
    # unconditional on the keyframe road: the encoder was told "this exact still
    # is <Picture 1>" while the DiT was handed a run of motion ending on that
    # still — a pin arguing with the blend. The reference road never did it
    # (`_encode_references` leaves a seam unpresented and says so), so the same
    # seam conditioned the model two different ways depending on whether the
    # card happened to carry a reference. It does not any more.
    #
    # Still worth being able to ask for: naming the arrival frame is the whole
    # point of an unblended seam, and wanting the blend *and* the hard statement
    # about where it lands is a legitimate thing to want.
    #
    # Meaningless on an unblended seam, where the boundary frame is the entire
    # seam and is always presented; normalised to False there so the two ways of
    # saying the same thing cannot disagree.
    feather_pin: bool = False
    # Timeline only: the previous segment's audio tail rides in as a reference so
    # the sound carries across the seam. Independent of `continues` — a hard cut
    # whose music keeps playing is an ordinary thing to want.
    continues_audio: bool = False
    audio_tail_s: float = 0.0
    # Timeline only: the piece's sound lane has a block over this pass, cut to
    # it by `_stamp_sound`. A fact about the payload rather than the request,
    # which is why it arrives as its own flag — and it is an encode, so it
    # counts for `encodes_audio` exactly as a seam's sound does.
    carries_sound: bool = False
    # The seam running the other way: the pass after this one is supplied
    # footage, and this generation ends on the clip's opening frame rather than
    # cutting to it. `ends_feather` is the same idea as `feather` at the other
    # end — the clip's first frames pinned across this segment's last ones, so
    # the motion runs into the cut instead of arriving at a still. Those frames
    # are re-generated here and trimmed off the end after decode, exactly as a
    # head feather's are trimmed off the front.
    ends_on: bool = False
    ends_feather: int = 1
    # The same switch at the other end. See `feather_pin`.
    ends_feather_pin: bool = False
    ends_on_audio: bool = False
    ends_tail_s: float = 0.0
    # The two-pass upscale, when the resolution slider is past the native edge
    # and the user has not chosen "direct". `width`/`height` above are then the
    # native-capped canvas the first pass samples at; this is where the second
    # pass takes it.
    refine: Refine | None = None
    # The face pass, when the piece asks for it and this shot has not said no.
    # Unlike `refine` it does not change what the sampler is handed: it happens
    # after this pass is decoded and written, which is why it carries only its
    # own canvas and denoise.
    face: Face | None = None
    # The motion fix, when this card asks for it: after the pass is decoded and
    # written, the frames where it moved too fast for the model are slowed
    # down, drawn again and put back on the clock (`families/h3/derope.py`).
    # Like the face pass it changes nothing the sampler is handed, which is why
    # it is a flag and not a pass spec: the dials are the method's measured
    # defaults. A family with no such pass ignores it; see
    # `base.Family.fixes_motion`.
    motion_fix: bool = False
    # The re-detail pass, when the upscale pill named a backend that is not this
    # family's own. `width`/`height` above are what was sampled; this is what the
    # finished file is, and it is the one upscale mode where those differ.
    redetail: ReDetail | None = None
    # The screens this shot replaces (`creator/screens`), each a
    # `screen_spec.Screen`. Their trackers are already in `ref_images`, under
    # each screen's own handle; this is what the screen pass reads after
    # decode — which file each screen shows, and how.
    screens: tuple = ()

    def encodes_video(self):
        """Whether building this segment's conditioning calls `vae.encode`.

        True when there is a keyframe or a visual reference to turn into a
        condition latent — the encoder reaches for the video VAE only inside
        `if keyframes:`. A text-only segment encodes no picture and so needs the
        video VAE at decode time only, which is why `render` gates the loader on
        this rather than wiring it in unconditionally: an unused VAE resident
        during sampling is VRAM the DiT could have had.
        """
        return bool(self.continues or self.ends_on or self.first_frame
                    or self.last_frame or self.ref_images or self.ref_videos)

    @property
    def presents_head_frame(self):
        """Whether the head seam's boundary frame is sent to the text encoder.

        Always on the classic single-frame seam — the frame *is* the seam, and
        there is nothing else to present. On a blended one only when asked for.

        Read in three places: by `encode.py` for what to present, by
        `_keyframe_labels` for whether the ordinal is consumed, and by the
        prompt mode for whether the alignment line has a picture to name. Those
        three each decided it separately, which is how they came to disagree.
        """
        return self.continues and (self.feather == 1 or self.feather_pin)

    @property
    def presents_tail_frame(self):
        """The same, for the seam running into a supplied clip."""
        return self.ends_on and (self.ends_feather == 1 or self.ends_feather_pin)

    def encodes_audio(self):
        """Whether building this segment's conditioning calls `audio_vae.encode`.

        True for a continuing sound seam, a reference-audio block, a reference
        video cited with its soundtrack, or a sound-lane block over this pass —
        the things the encoder turns into an audio latent (`_encode_ref_audio`,
        `audiolatent.fill`). A picture-only video reference does not count, which
        is the same line `families/h3/still.py` draws when it decides whether to
        build the audio loader at all. Otherwise the audio VAE is a decode-time
        loader only — the counterpart to `encodes_video`, gated the same way for
        the same reason.

        The lane used to be missing here, so a first shot with a music cue under
        it and no seam or reference audio was handed no audio VAE and the fill
        died on `None.encode` (issue #47).
        """
        return bool(self.continues_audio or self.ends_on_audio or self.ref_audios
                    or self.carries_sound
                    or any(v.track == "picture+sound" for v in self.ref_videos))


def lora_modes(entry, family=registry.DEFAULT_VIDEO):
    """The checkpoints a LoRA entry claims. Missing or unrecognised means all of
    the family's — and none at all where the family routes between none, which
    is what `active_loras` reads as "patch it, there is one set of weights"."""
    routed = registry.ROUTED.get(family, ())
    claimed = tuple(m for m in (entry.get("modes") or ()) if m in routed)
    return claimed or routed


def active_loras(entries, checkpoint, family=registry.DEFAULT_VIDEO):
    """The entries that will actually be patched onto `checkpoint`, in order.

    Lives here rather than in `lora.py` so that the trigger words and the weights
    can never disagree about which LoRAs are in the run — `lora.py` imports this.
    This module stays free of torch and ComfyUI, which is also what keeps it
    testable.

    A falsy `checkpoint` is a family that routes between none: there is one
    transformer, every enabled entry is patched onto it, and a claim is not
    consulted because there is nothing for one to select. Reading it the other
    way round — an empty claim as "both of H3's" — is what put an H3
    distillation on an LTX 2.5 render.
    """
    active = []
    for entry in entries or []:
        if not entry.get("name") or entry.get("enabled") is False:
            continue
        if checkpoint and checkpoint not in lora_modes(entry, family):
            continue
        try:
            if float(entry.get("strength", 1.0)) == 0.0:
                continue
        except (TypeError, ValueError):
            raise CompileError(f"LoRA {entry['name']}: strength must be a number")
        active.append(entry)
    return active


def collect_triggers(entries):
    """The trigger words of the LoRAs in the run, in order, deduped.

    Deduped case-insensitively but kept in the casing they were written with: two
    LoRAs from the same family routinely share a token, and repeating it in the
    prompt would weight it twice for no reason the user asked for.
    """
    triggers = []
    seen = set()
    for entry in entries:
        for word in entry.get("triggers") or ():
            word = str(word).strip()
            if not word or word.lower() in seen:
                continue
            seen.add(word.lower())
            triggers.append(word)
    return triggers


def _parse_trim(handle, kind, raw):
    """`{"start": s, "end": s}` -> (start, end) seconds on the source timeline.

    Absent means the whole file, which is the default everywhere. Only time-based
    media can be cut: a still has no timeline to cut on, and silently accepting a
    trim on one would hide a mistake in the blob.
    """
    if raw is None:
        return None
    if kind not in ("video", "audio"):
        raise CompileError(f"@{handle}: only video and audio can be trimmed")
    try:
        start = float(raw["start"])
        end = float(raw["end"])
    except (TypeError, KeyError, ValueError) as exc:
        raise CompileError(f"@{handle}: trim needs numeric 'start' and 'end' seconds") from exc
    if start < 0 or end <= start:
        raise CompileError(f"@{handle}: trim must satisfy 0 <= start < end (got {start} .. {end})")
    return (start, end)


def _parse_crop(handle, kind, raw):
    """The framing blob -> `Crop`, or None. Only a picture can be framed."""
    if raw is None:
        return None
    if kind == "audio":
        raise CompileError(f"@{handle}: a sound has no picture to crop")
    try:
        return framing.parse(raw, f"@{handle}")
    except framing.CropError as exc:
        raise CompileError(str(exc)) from exc


def _parse_assets(raw):
    assets = []
    seen = set()
    for index, item in enumerate(raw or []):
        handle = str(item.get("handle") or "").strip()
        if not handle:
            raise CompileError(f"asset #{index + 1} has no handle")
        if handle in seen:
            raise CompileError(f"duplicate asset handle @{handle}")
        seen.add(handle)

        kind = item.get("kind")
        if kind not in ("image", "video", "audio"):
            raise CompileError(f"@{handle}: unknown kind {kind!r}")

        role = item.get("role", "reference")
        if role not in ("reference", "first_frame", "last_frame", "guide"):
            raise CompileError(f"@{handle}: unknown role {role!r}")
        # The two keyframe roles are a still the shot opens or closes on, so
        # they are pictures. A guide is the opposite constraint and for the
        # opposite reason: it is what the render is aimed at frame for frame, so
        # a single picture held for six seconds is a shot told not to move.
        if role in ("first_frame", "last_frame") and kind != "image":
            raise CompileError(f"@{handle}: only images can be a {role}")
        # A guide is a picture or a clip, and which one is right is the *shot's*
        # question rather than the file's. A clip is what a moving shot wants:
        # every frame aimed at its own drawing. A still is what a one-frame
        # generation wants, and the pre-stage makes exactly those — a rule that
        # said "clips only" left H3's pre-stage unable to be aimed at anything,
        # which is what a still branch that is a one-frame video render should
        # be best at.
        #
        # Neither is refused on the other, because neither is wrong: a picture
        # on a moving shot is held for every frame, which is "aim the whole shot
        # at this one drawing" and is a real thing to ask for. `guide.read`
        # holds it, the same way it holds a clip that runs out early.
        if role == "guide" and kind == "audio":
            raise CompileError(
                f"@{handle}: a guide is something the render is aimed at, and "
                f"there is nothing in a sound to aim at. Trace a picture or a "
                f"clip on the ControlNet bench."
            )

        # Muted, the way a LoRA is: attached, kept exactly as it was set up, and
        # out of this run. Dropped here rather than filtered downstream so the
        # mode, the limits, the plan, the checkpoint pin and the cache key are
        # every one of them derived from what is actually being sent.
        #
        # After the handle is registered, so a blob carrying a muted @img-1 and
        # a live one is still a duplicate. Before the rest of the validation,
        # because a file that is not being sent has nothing to answer for —
        # which is the same bargain a muted LoRA gets.
        #
        # References only. A keyframe is where the shot opens or closes, not
        # something the prompt reaches for, so there is nothing for it to be out
        # of; a blob muting one is refused rather than quietly queued without
        # the frame the user can see on the node.
        if item.get("enabled") is False:
            if role != "reference":
                raise CompileError(
                    f"@{handle}: only a reference can be muted — a "
                    f"{role.replace('_', ' ')} is the shot's own opening or "
                    f"closing frame, so remove it instead"
                )
            continue

        filename = str(item.get("filename") or "").strip()
        if not filename:
            raise CompileError(f"@{handle}: no filename")

        # A saved reference is a latent with a picture decoded from it, so it
        # is a reference and only that: there is no file to open at a frame, no
        # background to cut, no soundtrack, no stretch of it to trim, and no
        # size to encode it at — it was encoded when it was made. Each of those
        # is refused by name rather than ignored, because a blob asking for one
        # is asking for something the render cannot do.
        if refmod.is_mod(filename):
            try:
                refmod.name_of(filename)
            except refmod.RefModError as exc:
                raise CompileError(f"@{handle}: {exc}") from exc
            if role != "reference":
                raise CompileError(
                    f"@{handle}: a saved reference is a reference — it has no "
                    f"frame to open or close a shot on, and nothing to aim a "
                    f"render at")
            if kind == "audio":
                raise CompileError(
                    f"@{handle}: an audio RefMod — voices are bound as files, not mods")
            if item.get("trim"):
                raise CompileError(f"@{handle}: a saved reference cannot be trimmed")
            if item.get("crop"):
                raise CompileError(
                    f"@{handle}: a saved reference is already encoded — crop the "
                    f"picture before keeping it as a mod")
            if item.get("panels") or item.get("cut"):
                raise CompileError(
                    f"@{handle}: a saved reference is already encoded — cut the "
                    f"picture out before keeping it as a mod")
            if kind == "video" and item.get("track") not in (None, "", "picture"):
                raise CompileError(
                    f"@{handle}: a saved clip carries no soundtrack")
            if item.get("mods"):
                raise CompileError(
                    f"@{handle}: a saved reference is one rendition already — "
                    f"mods hang on the picture it was made of")

        # The picture's saved renditions, by latent space. A reference and only
        # that: a keyframe is pinned as pixels and a sound has no latent a mod
        # could stand in for, so the field is refused rather than ignored there.
        try:
            mods = refmod.parse_mods(item.get("mods"), owner=f"@{handle}: ")
        except refmod.RefModError as exc:
            raise CompileError(str(exc)) from exc
        if mods and (role != "reference" or kind == "audio"):
            raise CompileError(
                f"@{handle}: only a reference picture or clip carries saved "
                f"renditions — a {role.replace('_', ' ')} {kind} is used as it is")

        # Defaulted per kind rather than globally — see DEFAULT_REF_SIZE. Audio
        # has no size to speak of and is left on the dataclass default, which
        # nothing downstream reads.
        ref_size = item.get("ref_size") or DEFAULT_REF_SIZE.get(kind, "match")
        if ref_size not in ("match", "max"):
            raise CompileError(f"@{handle}: ref_size must be 'match' or 'max'")

        track = _parse_track(handle, kind, item)

        # Only a reference has anything to narrow: a keyframe is bound whole by
        # the alignment line, so a narrowing on one is refused rather than
        # ignored — a blob claiming a person-only end frame must not queue
        # quietly meaning something else.
        #
        # A clip taken for its soundtrack alone scopes as the audio it has
        # become: it arrives in `ref_audios`, takes an `<Audio N>` and never has
        # its picture encoded, so the picture vocabulary would be narrowing a
        # file that is not there.
        takes = item.get("takes") or "full"
        allowed = ((TAKES["audio"] if track == "sound" else TAKES.get(kind, ()))
                   if role == "reference" else ())
        if takes != "full":
            if not allowed:
                raise CompileError(
                    f"@{handle}: 'takes' narrows a reference; a "
                    f"{role.replace('_', ' ')} {kind} is always used whole"
                )
            if takes not in allowed:
                raise CompileError(
                    f"@{handle}: takes must be one of {', '.join(allowed)} (got {takes!r})")

        assets.append(Asset(
            handle=handle,
            kind=kind,
            role=role,
            filename=filename,
            track=track,
            ref_size=ref_size,
            trim=_parse_trim(handle, kind, item.get("trim")),
            # A sound taken off a clip has no picture, so the framing goes
            # with the track: refused where it would frame nothing.
            crop=_parse_crop(handle, "audio" if track == "sound" else kind, item.get("crop")),
            takes=takes,
            cut=bool(item.get("cut")),
            panels=_parse_panels(handle, role, kind, item.get("panels"), seen),
            # The bench's tracing id, on a guide and nowhere else. Not validated
            # against a list: the catalogue of tracings is `control.py`'s and
            # grows, and a guide naming one this build has never heard of is
            # still a drawing the branch can read.
            op=str(item.get("op") or "") if role == "guide" else "",
            strength=_guide_strength(item) if role == "guide" else None,
            mods=mods,
        ))
    return assets


def _guide_strength(item):
    """A guide asset's own strength, clamped to the switch's range, or None."""
    raw = item.get("strength")
    if raw is None or isinstance(raw, bool):
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value != value:
        return None
    return min(1.0, max(0.0, value))


def staging_words(segment):
    """What the blockout bench wrote about a staged shot: who stands where and
    how the camera moves, in the model's own words. Empty for a shot that was
    never staged. Added after the shot's own prose — where the bench's Copy
    used to have it pasted — so a rewrite of that prose cannot lose it."""
    staging = segment.get("staging") if isinstance(segment, dict) else None
    if not isinstance(staging, dict) or not segment.get("set"):
        return ""
    return str(staging.get("words") or "").strip()


def _with_staging(segment, text):
    words = staging_words(segment)
    text = str(text or "").strip()
    if not words:
        return text
    return f"{text}\n{words}" if text else words


def _parse_panels(owner, role, kind, raw, seen):
    """A plate's panels -> a tuple of `Asset`s, or `()` where there are none.

    A panel is an asset in its own right and is parsed as one, because that is
    what it has to be for everything downstream to work unchanged: it carries a
    handle the prompt can cite and the cast can claim, and a `takes` chip saying
    what of it is the reference. What it does *not* carry is a role of its own —
    a panel is part of the plate that holds it, and the plate is what has a role.

    The handles go into the same `seen` set as the top-level ones. A blob whose
    plate holds `@img-1` while a loose attachment is also `@img-1` is refused
    rather than resolved to whichever the substitution reached first.
    """
    if not raw:
        return ()
    if role != "reference" or kind != "image":
        raise CompileError(
            f"@{owner}: only a reference picture can be a plate — panels are the "
            f"pictures a composite was laid out from"
        )
    panels = []
    for index, item in enumerate(raw):
        handle = str(item.get("handle") or "").strip()
        if not handle:
            raise CompileError(f"@{owner}: panel #{index + 1} has no handle")
        if handle in seen:
            raise CompileError(f"duplicate asset handle @{handle}")
        seen.add(handle)
        filename = str(item.get("filename") or "").strip()
        if not filename:
            raise CompileError(f"@{handle}: no filename")
        takes = item.get("takes") or "full"
        if takes != "full" and takes not in TAKES.get("image", ()):
            raise CompileError(
                f"@{handle}: takes must be one of {', '.join(TAKES['image'])} "
                f"(got {takes!r})")
        rect = item.get("rect")
        if rect is not None:
            if not isinstance(rect, (list, tuple)) or len(rect) != 4:
                raise CompileError(
                    f"@{handle}: rect must be [x, y, w, h] fractions of the sheet")
            rect = tuple(float(v) for v in rect)
        panels.append(Asset(handle=handle, kind="image", role="reference",
                            filename=filename, takes=takes,
                            cut=bool(item.get("cut")), rect=rect,
                            # Recorded, like `cut` and `rect`: the plate file
                            # already looks this way. Validated so a blob
                            # cannot carry a framing nothing could apply.
                            crop=_parse_crop(handle, "image", item.get("crop"))))
    return tuple(panels)


def _parse_track(handle, kind, item):
    """Which streams of a reference video are referenced. Video only.

    Blobs written before the picture/sound split carry the `with_audio` boolean
    instead; it says the same thing about the two states it could express, so it
    is read as one rather than being migrated on disk.
    """
    if kind != "video":
        if item.get("track"):
            raise CompileError(f"@{handle}: only video has a track selection")
        return None
    track = item.get("track") or ("picture+sound" if item.get("with_audio") else "picture")
    if track not in TRACKS:
        raise CompileError(f"@{handle}: unknown track {track!r}")
    return track


def _derive_mode(grammar, first_frame, last_frame, ref_images, ref_videos,
                 ref_audios, continues=False, ends_on=False, any_pictures=False):
    """What this payload is, in the family's own name for it.

    The *shape* is read here — something opens, something closes, something is
    cited — because that is bookkeeping about the strip and the attachments.
    The name, the caps and whether references are a shape at all are the
    family's, and are asked of its grammar: `families/grammar.py` says why.
    """
    has_refs = bool(ref_images or ref_videos or ref_audios)

    # Continuing *is* having a start frame — it is the source segment's last
    # one — so a segment cannot also name a file for the slot.
    if continues and first_frame is not None:
        raise CompileError(
            "this segment continues from an earlier one, so its start frame is "
            "already the source segment's last frame — remove the start frame "
            "or turn continuation off"
        )

    # ...and ending on the clip that follows is having an end frame, which is
    # the clip's opening one. Same statement, the other way round.
    if ends_on and last_frame is not None:
        raise CompileError(
            "this segment runs into the clip after it, so its end frame is "
            "already that clip's first frame — remove the end frame, or make "
            "the cut into the clip a hard one"
        )

    # References and frames used to lock each other out (FL2VA vs Ref2VA), but
    # the continuation seam already proved the combination: an inherited frame
    # rides as a pinned guide that payload.py places on the target timeline,
    # and Ref2VA reads it alongside its references. A segment's own start/end
    # frames — and the pinned frame of a seam into a clip — now ride the same
    # road: Ref2VA is the superset training, and it is what a mixed segment
    # runs on.
    if has_refs:
        # Which list a clip's soundtrack lands in is this module's bookkeeping,
        # so the count is worked out here and the family is asked only whether
        # it is too many.
        total_audio = len(ref_audios) + sum(1 for v in ref_videos
                                            if v.track == "picture+sound")
        grammar.refuse(CompileError, ref_images, ref_videos, total_audio,
                       any_pictures=any_pictures)

    # The inherited frame fills the first slot and the clip after this one
    # fills the last, so both roads land on the same shapes as a pair of
    # attached stills would.
    return grammar.mode(cited=has_refs,
                        opens=continues or first_frame is not None,
                        closes=ends_on or last_frame is not None)


def _resolve_checkpoint(grammar, mode, raw, family=registry.DEFAULT_VIDEO):
    """Which weights the generation runs on, given the mode and the user's pin.

    The mode says how the request is *encoded*; the checkpoint says which weights
    it is encoded for. Those normally follow each other, but not always: FL2VA
    and Ref2VA are two trainings of one architecture, so keyframe conditioning is
    a payload Ref2VA can also take, and running start/end frames through it is a
    legitimate thing to want.

    The reverse used to be refused — reference blocks have nothing to attend to
    in the original FL2VA training. But the slot names an input, not a training:
    merges of the two checkpoints exist now, and whatever the user loaded into
    the `fl2va` input is what a pin against a REF2VA request runs on. The pin is
    an explicit statement about those weights, so it is honoured and flagged
    (`pinned`) rather than second-guessed here.
    """
    routed = registry.ROUTED.get(family, ())
    # A family that ships one transformer routes between nothing, and a pin left
    # on a card by a family that did is not an error — it is a field the piece
    # has since stopped having a use for, exactly like `auto_duration` on a
    # family with no duration head.
    if not routed:
        return "", False
    choice = raw or "auto"
    if choice not in ("auto",) + routed:
        raise CompileError(f"unknown checkpoint {choice!r}")
    derived = grammar.checkpoint(mode)
    if choice == "auto":
        return derived, False
    return choice, choice != derived


def plan_references(ref_images, ref_videos, ref_audios, family_grammar=None):
    """The one ordered walk that both the labels and the DiT payload come from.

    `encode.py` executes this plan step by step rather than re-deriving the order
    from the three lists, so the ordinals in the prompt and the tensors in the
    payload cannot drift apart — there is only one order and both sides read it
    from here.

    A reference video with a soundtrack produces two steps: its `soundtrack`
    comes first and takes an `<Audio j>`, then the video itself takes its
    `<Video k>`. That is the presentation order the tokenizer expects.

    A video referenced for its sound alone never reaches `ref_videos` at all —
    it arrives in `ref_audios` and is walked as a plain audio reference.

    The *order* is this module's, because it is bookkeeping about three lists.
    What each step is *called* is the family's (`Grammar.cite`), because it is a
    form of the encoder's training — H3 cites by the ordinal a file took in the
    presentation, an encoder trained on captions has to be given words. The walk
    is the same either way, which is why there is still one of these.
    """
    if family_grammar is None:
        family_grammar = grammar.of(registry.DEFAULT_VIDEO)
    plan = []
    picture = video = audio = 0

    def step(op, asset, ordinal):
        plan.append({"op": op, "asset": asset,
                     "label": family_grammar.cite(op, ordinal)})
        return plan[-1]

    for asset in ref_images:
        # **A plate is one picture and several citations, and which of the two a
        # family counts in is a statement about its encoder.** LTX 2.5 is handed
        # the composite itself and addresses what is on it in English, so a panel
        # *is* a citation there and the ordinals run over panels. H3 is handed
        # the composite as one `<Picture N>` — the ordinal is the file's place in
        # a presentation, and inventing a second one for something inside a file
        # would be addressing a picture the tokenizer never saw separately. So
        # there the plate takes the ordinal and its panels are named against it
        # (`Grammar.panel_cite`), which is a label the reference section goes on
        # to define rather than a number pointing at nothing.
        if asset.panels and family_grammar.cites_panels:
            for panel in asset.panels:
                picture += 1
                step("image", panel, picture)
            continue
        picture += 1
        made = step("image", asset, picture)
        if asset.panels:
            made["panels"] = [
                (family_grammar.panel_cite(made["label"], index + 1,
                                           len(asset.panels)), panel)
                for index, panel in enumerate(asset.panels)]
    for asset in ref_videos:
        if asset.track == "picture+sound":
            audio += 1
            step("soundtrack", asset, audio)
        video += 1
        step("video", asset, video)
    for asset in ref_audios:
        audio += 1
        step("audio", asset, audio)
    return plan


def _labels_from_plan(plan):
    """handle -> label. A video with a soundtrack owns two, so the soundtrack's
    is keyed `"<handle>:audio"`."""
    labels = {}
    for step in plan:
        key = step["asset"].handle
        if step["op"] == "soundtrack":
            key += ":audio"
        labels[key] = step["label"]
        # A plate the family did not expand into panels still has to answer for
        # every handle inside it: the panels are citable and the cast claims
        # them, so a prompt saying `@img-2` must substitute to something rather
        # than be left with an unresolved handle in it.
        for label, panel in step.get("panels", ()):
            labels[panel.handle] = label
    return labels


def _trailing_frame_labels(plan, first_frame, last_frame, family_grammar):
    """handle -> `<Picture N>` for start/end frames riding in a reference
    generation.

    The frames are presented to the tokenizer *after* the reference plan, so
    every reference keeps the `<Picture N>` it would have had without them —
    a cached reference-only prompt is byte-identical — and the frames take the
    next ordinals. `encode.py` appends them in this same order.
    """
    labels = {}
    ordinal = sum(1 for step in plan if step["op"] == "image")
    for asset in (first_frame, last_frame):
        if asset is not None:
            ordinal += 1
            labels[asset.handle] = family_grammar.frame_cite(asset.role, ordinal)
    return labels


def _keyframe_labels(first_frame, last_frame, seam_presented=False,
                     family_grammar=None):
    """handle -> `<Picture N>` for the keyframe modes.

    A continuing segment's start frame is a tensor from the previous segment, so
    it has no handle to map — but where it is presented it goes to the tokenizer
    first and consumes `<Picture 1>`. Counting it without keying it is what keeps
    an end frame in the same segment correctly labelled `<Picture 2>`.

    `seam_presented` rather than `continues`, because a blended seam presents
    nothing unless it is pinned (`Compiled.presents_head_frame`) — and counting
    an ordinal for a picture nobody sent would label the end frame
    `<Picture 2>` in a prompt holding one picture.

    The seam's own presentation and nothing else: an attached first frame is
    counted *and keyed* by the branch below, and folding the two into one
    "something opens this segment" flag swallows that branch — which is exactly
    what `test_compile.py` caught when this first went in.
    """
    if family_grammar is None:
        family_grammar = grammar.of(registry.DEFAULT_VIDEO)
    labels = {}
    ordinal = 0
    if seam_presented:
        ordinal += 1
    elif first_frame is not None:
        ordinal += 1
        labels[first_frame.handle] = family_grammar.frame_cite("first_frame", ordinal)
    if last_frame is not None:
        ordinal += 1
        labels[last_frame.handle] = family_grammar.frame_cite("last_frame", ordinal)
    return labels


def _substitute(prompt, labels, assets, where="prompt", muted=()):
    """Replace every `@handle` with its H3 label.

    Only handles that name a real asset are touched, so ordinary prose ("meet me
    @ 5") survives. A handle-shaped token with no asset behind it is an error:
    it means an asset was deleted and the prompt now refers to something that
    will not be in the payload.

    `where` names the field in the error, because this runs over more than the
    prompt: the refiner writes `@handles` into the reference sections and the
    two audio fields too, and they are substituted with the same labels.
    """
    # A plate's panels are handles too. They are what the prompt cites on a
    # family whose citation is a panel — `@img-2` becomes `panel 2` — so a walk
    # that only saw the attachments would call every one of them dangling and
    # refuse a card the picker had just built.
    known = {a.handle for a in assets}
    known.update(panel.handle for a in assets for panel in a.panels)
    dangling = sorted({h for h in HANDLE_RE.findall(prompt) if h not in known})
    # A muted reference is attached and on screen, so "no such asset" is a lie
    # about the one case where the user is looking straight at the file. It is
    # still a refusal: the label it would take names a picture this run does not
    # send, and a sentence about a picture the model never sees is not the
    # sentence that was written.
    silent = sorted(h for h in dangling if h in set(muted))
    if silent:
        one = len(silent) == 1
        raise CompileError(
            f"{where} references " + ", ".join("@" + h for h in silent)
            + (" but it is muted — unmute it to send the picture, or take the "
               "mention out to render without it" if one else
               " but they are muted — unmute them to send the pictures, or take "
               "the mentions out to render without them")
        )
    if dangling:
        raise CompileError(
            f"{where} references " + ", ".join("@" + h for h in dangling)
            + " but no such asset is attached"
        )
    return HANDLE_RE.sub(lambda m: labels.get(m.group(1), m.group(0)), prompt)


def _substitute_subjects(text, cast, subject_labels):
    """Replace every `@name` the cast declares with its `<Subject N>`.

    A second pass rather than part of `_substitute` because the two handle
    shapes are matched differently and deliberately so: an asset handle is
    recognised by its shape, a subject only ever by being declared. Nothing in
    prose is reinterpreted by a cast existing somewhere else in the piece.
    """
    pattern = subjects.citation_re(cast)
    if pattern is None:
        return text
    return pattern.sub(lambda m: subject_labels[m.group(1)], text)


def refined_body(data):
    """The refiner's prose for this request, or None if it is not to be used.

    A refined body is stored with its `@handles` intact rather than with H3's
    ordinals in it, which is what lets it be treated as an ordinary prompt from
    here on: `_substitute` assigns the labels at queue time exactly as it does
    for typed text, so adding or removing an asset re-labels a refined prompt
    correctly instead of leaving it pointing at the tensor that used to be there.

    `enabled: false` is the toggle in the panel — the rewrite is kept so it can
    be switched back on, and the user's own sentence is used meanwhile.
    """
    refined = data.get("refined")
    if not isinstance(refined, dict) or refined.get("enabled") is False:
        return None
    body = str(refined.get("body") or "").strip()
    return body or None


def refined_scope(data):
    """What a refined body stands for: `"shot"`, or None for the whole request.

    A rewrite made since the global prompt became the refiner's own field is
    the shot alone — `scope: "shot"` — and the global prompt is joined in front
    of it at compile time exactly as it is for typed text, which is what keeps
    the timeline's global box live after refining. A blob without the marker
    was written when the rewrite absorbed the join, and is left whole: joining
    the global onto one of those would say it twice.

    None when there is no usable rewrite at all, so callers can gate the join
    on the scope without re-checking `refined_body`.
    """
    refined = data.get("refined")
    if not isinstance(refined, dict) or refined.get("enabled") is False:
        return None
    if not str(refined.get("body") or "").strip():
        return None
    return "shot" if refined.get("scope") == "shot" else None


def refined_sections(data, family_grammar=None):
    """The reference form's extra sections, when a refiner wrote them.

    Which names those are is the family's (`Grammar.written_sections`): H3's
    three are the parts of its Context-IR document, and LTX 2.5's one is the
    reference-sheet half of its caption. Filtered rather than passed through, so
    a rewrite written on one family and opened on another cannot put the first
    family's document into the second's prompt.
    """
    if family_grammar is None:
        family_grammar = grammar.of(registry.DEFAULT_VIDEO)
    refined = data.get("refined")
    if not isinstance(refined, dict) or refined.get("enabled") is False:
        return None
    sections = refined.get("sections")
    if not isinstance(sections, dict):
        return None
    kept = {name: str(sections.get(name) or "").strip()
            for name in family_grammar.written_sections}
    return kept if any(kept.values()) else None


def audio_tail_seconds(raw):
    """The requested tail length in seconds, clamped to something sendable."""
    if raw is None:
        return DEFAULT_AUDIO_TAIL_S
    try:
        seconds = float(raw)
    except (TypeError, ValueError):
        raise CompileError(f"audio_tail_s must be a number (got {raw!r})")
    if seconds <= 0:
        raise CompileError("audio_tail_s must be greater than 0")
    return min(seconds, MAX_AUDIO_TAIL_S)


def refine_denoise(raw):
    """The blob's `refine_denoise`, defaulted and clamped. Raises on non-numbers."""
    if raw is None:
        return DEFAULT_REFINE_DENOISE
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise CompileError(f"refine_denoise must be a number (got {raw!r})")
    return min(MAX_REFINE_DENOISE, max(MIN_REFINE_DENOISE, value))


def refine_upscaler(raw):
    """The blob's `refine_upscaler`, defaulted. Whether "trained" has a file
    behind it is the family's to check, where the weights are (`emit_refine`)."""
    if raw is None:
        return DEFAULT_REFINE_UPSCALER
    if raw not in REFINE_UPSCALERS:
        raise CompileError(f"refine_upscaler must be one of {', '.join(REFINE_UPSCALERS)} "
                           f"(got {raw!r})")
    return raw


def refine_steps(raw):
    """The blob's `refine_steps`, defaulted and clamped; 0 is the sampler's count."""
    if raw is None:
        return DEFAULT_REFINE_STEPS
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise CompileError(f"refine_steps must be a whole number (got {raw!r})")
    return min(MAX_REFINE_STEPS, max(0, value))


def seam_restore_denoise(raw):
    """A segment's `seam_restore`, clamped -> the denoise, or 0.0 for off."""
    if raw is None or raw is False:
        return 0.0
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise CompileError(f"seam_restore must be a number (got {raw!r})")
    if value <= 0:
        return 0.0
    return min(MAX_SEAM_RESTORE, max(MIN_SEAM_RESTORE, value))


def face_piece(data):
    """The piece's face-pass settings, validated -> `{canvas, denoise}`, or None.

    None means the piece is not running one, which is both the default and what
    an `off` switch leaves behind. The numbers are clamped rather than refused —
    they come off a pill with its own stops, so a value outside the range is a
    hand-edited blob rather than a mistake worth failing a render over — but a
    value that is not a number at all is refused, because that is a blob this
    module cannot read.
    """
    raw = data.get("face")
    if not isinstance(raw, dict) or not raw.get("on"):
        return None
    try:
        edge = int(raw.get("canvas", DEFAULT_FACE_CANVAS))
    except (TypeError, ValueError):
        raise CompileError(f"face canvas must be a number (got {raw.get('canvas')!r})")
    try:
        denoise = float(raw.get("denoise", DEFAULT_FACE_DENOISE))
    except (TypeError, ValueError):
        raise CompileError(f"face denoise must be a number (got {raw.get('denoise')!r})")
    edge = min(MAX_FACE_CANVAS, max(MIN_FACE_CANVAS, edge))
    # The same /32 snap every other canvas takes, so the crop latent is a shape
    # the DiT accepts without anybody having to think about it.
    edge = canvas.resolve_canvas(1.0, edge, h3.RULES)[0]
    # `on` is kept in the returned shape so a resolved setting is still the same
    # kind of object the blob wrote, and a payload carrying one can be read back
    # by this very function — which is what `compile_request` does with it.
    return {"on": True, "canvas": edge,
            "denoise": min(MAX_FACE_DENOISE, max(MIN_FACE_DENOISE, denoise))}


def face_for(data, segment):
    """The face settings one shot actually runs, or None.

    Three states on the card and only three: `on`, `off`, or nothing said, which
    inherits. A shot cannot turn the pass *on* with settings of its own — it
    turns on the piece's — so the two knobs stay single-valued across a render
    and a card is only ever answering "does this shot need it".
    """
    override = str(segment.get("face") or "").strip().lower() if isinstance(segment, dict) else ""
    if override and override not in FACE_OVERRIDES:
        raise CompileError(
            f"a shot's face switch is {', '.join(FACE_OVERRIDES)} or nothing at "
            f"all (got {override!r})")
    if override == "off":
        return None
    settings = face_piece(data)
    if override == "on" and settings is None:
        # The piece is not running one, so there is nothing for the card to opt
        # into. Said rather than ignored: a card showing "on" while the render
        # does nothing is worse than a refusal that names the switch.
        raise CompileError(
            "a shot asks for the face pass but the piece has it switched off — "
            "turn it on for the piece, or clear the shot's switch")
    return settings


def face_label(settings):
    """A resolved face setting as the one line `_agree` names it by in an error."""
    if not settings:
        return "off"
    return f"on ({settings['canvas']} px, denoise {settings['denoise']:g})"


def first_pass_edge(raw, short_edge, rules):
    """The short edge the first of two passes samples at: the blob's
    `sample_edge`, defaulted to the native edge and clamped between the
    canvas floor and the lower of the target and native. The first pass
    exists to stay on-distribution, so above native it buys nothing, and
    above the target there would be nothing left to refine up to.
    """
    ceiling = min(int(short_edge), rules.native_short_edge)
    if raw is None:
        return ceiling
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise CompileError(f"sample_edge must be a number (got {raw!r})")
    return max(rules.min_short_edge, min(ceiling, value))


def plain_prompt(body, soundscape, music):
    """The whole prompt, for a family whose encoder reads prose.

    Context-IR is H3's: its section headers, its `[Shot 2] At 00:05.000` cut
    lines, its `<Picture 1>` glossary. Gemma was trained on captions, so what it
    should be sent is the description the user wrote — already substituted, with
    the trigger words already in front of it — and the two sound fields appended
    as the sentences they are written as. Nothing is invented and no format is
    imposed; a piece with neither sound field is its body, unchanged.

    A reference generation's citations are already in the body when this is
    reached, in whatever words the family cites with (`Grammar.cite`) — and
    saying what those words mean is the family's job too, not this one's. LTX 2.5
    wraps the result in `Reference sheet: … Generated video: …` and defines every
    panel in the first half; see `families/ltx25/grammar.compose`.
    """
    parts = [str(body or "").strip(),
             str(soundscape or "").strip(),
             str(music or "").strip()]
    return " ".join(part for part in parts if part).strip()


def plain_shot_body(shots):
    """`[(at_seconds, text), ...]` -> one paragraph, for a family with no markup.

    The other half of the split `plain_prompt` makes. `contextir.shot_body` is
    H3's — `[Shot 2] At 00:05.000,` in front of every cut — and it was being run
    for every family, so a merged LTX pass reached Gemma as
    `[Shot 1] ... [Shot 2] At 00:05.000, ...`.

    That is not a stylistic quibble. Lightricks' own trainer captions multi-shot
    footage as "a single continuous paragraph ... if the video contains multiple
    shots, describe each one in turn", with "no section headers, bullet points,
    or labels like 'Audio:' / 'Visual:' / 'Shot:'" — so a bracketed shot marker
    is a token sequence the weights were trained never to see, sitting exactly
    where a cut is meant to be described. The cut is prose to this family: their
    prompting guide asks for "A hard cut transitions to…", "A match cut
    connects…", named in the sentence itself.

    So the shots are simply run together in the order they play, with a full
    stop inserted where one is missing. No timestamp — the model has no cut-time
    grammar to read one with — and no transition verb invented, for the reason
    `shot_body` gives: which cut this is belongs to the description the user
    wrote, and their guide lists several to choose between.

    A shot that carries `[Shot n]` markers of its own is left exactly as typed.
    That is `plain_prompt`'s standing rule — nothing invented, no format
    imposed — and it is the honest one here too: the markers are the user's
    prose, and stripping them would be editing what they wrote on a guess about
    where it came from.
    """
    out = []
    for position, (_at, text) in enumerate(shots, start=1):
        text = (text or "").strip()
        if not text:
            raise ValueError(
                f"shot {position} has no prompt — the shots of one pass are a "
                f"single description with cuts in it, so an empty one would leave "
                f"a cut with nothing on the far side of it"
            )
        # Joined as sentences, because that is what the paragraph is. Only where
        # the shot does not end in its own terminal mark; a description ending
        # in a quoted line of dialogue closes on the quote and is left alone.
        if out and out[-1][-1] not in ".!?…\"'”’":
            out[-1] += "."
        out.append(text)
    return " ".join(out)


def _check_feather(width, live, what, rules):
    """A blend's width, validated against the seam it belongs to.

    The same check at both ends of a segment: only the runs the video VAE can
    encode standalone, and only where there is a live seam for them to cross.
    The grid is the family's — a width off it is a seam that would silently
    stop being feathered, which is the whole reason `canvas.feather_grid`
    derives it rather than the two families sharing H3's numbers.
    """
    grid = canvas.feather_grid(rules)
    width = int(width or 1)
    if width not in grid:
        raise CompileError(
            f"a seam can inherit {', '.join(map(str, grid))} frames — "
            f"the runs the video VAE's temporal grid can encode — not {width}"
        )
    if width > 1 and not live:
        raise CompileError(
            f"blending is a property of a live seam — this segment does not {what}"
        )
    return width


def compile_request(data, image_size_lookup=None, continues=False, canvas_spec=None,
                    continues_audio=False, shots=1, feather=1, feather_pin=False,
                    seam_restore=0.0, carries_sound=False,
                    ends_on=False, ends_on_audio=False, ends_feather=1,
                    ends_feather_pin=False, storyboard=False, motion_fix=False,
                    any_pictures=False, family=registry.DEFAULT_VIDEO):
    """`creator_data` dict -> `Compiled`.

    `family` is which architecture this generation is for, and it decides two
    things nothing else in this function can be asked: the canvas and duration
    arithmetic (`registry.RULES` — a frame grid and a native edge are the
    weights', not a taste), and how it reads a request at all
    (`families/grammar.py` — the caps, the mode names, the routing rule and what
    the encoder is sent). It defaults to H3 because `data` here is one
    request rather than a piece, and every caller that had no answer before this
    existed was compiling for the only family there was.

    `image_size_lookup(filename) -> (width, height)` supplies the keyframe
    dimensions for the adaptive canvas in the image modes. It is injected so
    this module stays free of disk access and stays unit-testable.

    `continues` and `canvas_spec` are the timeline's two additions and are both
    off in the single-generation path: the first says the start frame arrives as
    a tensor from the previous segment, the second pins the geometry the first
    segment resolved onto every segment after it.

    `ends_on` is the same statement about the *other* end — the pass after this
    one is supplied footage and this generation runs into it, so its last frame
    arrives as a tensor too. Only a timeline can say it, and only in front of a
    clip: a generated pass after this one has nothing to hand backwards, since
    it does not exist until this one has been sampled.

    `any_pictures` takes the family's cap off the reference pictures: a still
    sampled on a video family's weights says it (`h3still.segment_payload`).

    `storyboard` is the timeline's third addition: a contact sheet of earlier
    shots arrives as a tensor and is cited as the last picture reference. Like
    the seam frame it has no file, and unlike it, it is a *reference* — so it
    puts the generation on the reference road, whatever else the card carries.
    It is the payload's `storyboard` block, falsy for none; its `hold` and
    `carries`, where the piece set them, go on the sheet's asset.

    Every reference is defined and scoped in the prompt unconditionally. That
    used to be a machine setting (`define_refs`, off by default), which meant
    the ordinary render told the model nothing about what any of its files were
    for — see `contextir.compose`. A label the prompt never defines is a label
    pointing at nothing, and there is no reading of the guide on which that is
    the better prompt, so there is no longer a switch for it.
    """
    if not isinstance(data, dict):
        raise CompileError("creator_data must be a JSON object")

    rules = registry.RULES[family]
    # How this family reads a request — its caps, its mode names, its routing
    # rule and what its encoder is sent. See `families/grammar.py`.
    family_grammar = grammar.of(family)

    assets = _parse_assets(data.get("assets"))
    # Muted references are dropped by the parse above, so by the time a citation
    # of one is walked it looks exactly like a citation of nothing. Kept here so
    # the refusal can say which of the two it is — see `_substitute`.
    muted = {str(item.get("handle") or "").strip()
             for item in (data.get("assets") or [])
             if item.get("enabled") is False}

    # The cast, cut down to the subjects this generation actually cites. Read
    # before any substitution, because a citation is `@anna` in what the user
    # wrote and the labels are what it becomes. An uncited subject is not an
    # error and costs nothing: the piece holds one cast and a shot carries the
    # part of it that walks on.
    try:
        cast = subjects.parse(data.get("subjects"), family)
    except subjects.SubjectError as exc:
        raise CompileError(str(exc)) from exc
    raw_body = refined_body(data) or str(data.get("prompt") or "")
    raw_sections = refined_sections(data, family_grammar)
    everybody = cast
    prose = [raw_body,
             str(data.get("soundscape") or ""),
             str(data.get("music") or "")] + list((raw_sections or {}).values())
    cast = subjects.cited(cast, prose)
    # Only members in this shot can refuse words-only input or override a
    # shared picture's saved rendition. Keep `everybody` above intact for
    # ownership pruning: an absent member's files must still leave with them.
    try:
        cast, assets = subjects.sent(cast, assets, _refmod_space(family))
    except subjects.SubjectError as exc:
        raise CompileError(str(exc)) from exc

    # ...and their pictures cut with them.
    #
    # Casting somebody attaches their files — that is what makes @anna mean
    # anything — so a subject who is not in this shot leaves references behind
    # that exist for no other reason. Encoding those sends the model a picture of
    # somebody the prompt never mentions, which conditions the render exactly as
    # hard as one it does mention: taking a member out of a shot by deleting
    # their name looked like it had worked and had not.
    #
    # Sole claims only. A file two subjects share stays while either of them is
    # cited, and a file the user attached in its own right is nobody's to remove
    # — it is in `assets` because they put it there, not because casting did.
    # Before the split below, so the mode, the plan and every limit are derived
    # from what is actually going to be sent.
    #
    # A cited member's plate that waits for a word the prose does not say is
    # cut the same way (`subjects.asleep`): for this shot it is a picture of a
    # costume nobody is wearing. Read off `prose` after `varied_piece` made its
    # choices, so a `{hat|cap}` wakes the plate the seed picked.
    absent = subjects.claimed(everybody) - subjects.awake(cast, prose)
    # ...unless the prose names the file itself. `@ref-1` written into a shot
    # that never says `@vera` is the piece shelf's own promise ("cite the
    # handle in a segment's own prompt to use it just there"), and `cited_pool`
    # keeps it by exactly this rule — cutting it here left the citation
    # dangling and refused the shot for a picture that was attached (#91).
    absent -= {h for text in prose for h in HANDLE_RE.findall(text)}
    for subject in cast:
        # Every file of theirs cut for want of a word, and no words of their
        # own to stand on: `subjects.here` would refuse this as pictures not
        # attached, which is not what happened. Say what did.
        sleeping = subjects.asleep(subject, prose)
        if sleeping and subject.files and absent >= set(subject.files) \
                and not subject.description and not subject.features \
                and not subject.replaces:
            words = sorted({w for h in sleeping for w in subject.triggers[h]})
            raise CompileError(
                f"@{subject.handle} walks on here, and every picture they are "
                f"built out of waits for a word this shot does not say "
                f"({', '.join(words)}) — write one of them, or take the words "
                f"off one of their pictures, or describe them")
    if absent:
        assets = [a for a in assets
                  if a.role != "reference" or a.handle not in absent]

    frame_assets = [a for a in assets if a.role in ("first_frame", "last_frame")]
    for role in ("first_frame", "last_frame"):
        if sum(1 for a in frame_assets if a.role == role) > 1:
            raise CompileError(f"only one {role} is allowed")
    first_frame = next((a for a in frame_assets if a.role == "first_frame"), None)
    last_frame = next((a for a in frame_assets if a.role == "last_frame"), None)

    # The ControlNet guide: the clip this shot is aimed at, frame for frame.
    # Its own role rather than a narrowed reference, because a reference is
    # something the prompt reaches for by ordinal and a guide is not cited at
    # all — it never takes a `<Video N>` label, never enters the reference caps,
    # and reaches the model through a control branch instead of the encoder.
    # One per shot: the branch injects a single control latent, and two drawings
    # for one shot is a question with no answer.
    guides = [a for a in assets if a.role == "guide"]
    if len(guides) > 1:
        raise CompileError(
            "only one guide is allowed on a shot — a shot is aimed at one "
            "drawing, and two would be two answers to the same question"
        )
    guide = guides[0] if guides else None

    refs = [a for a in assets if a.role == "reference"]
    ref_images = [a for a in refs if a.kind == "image"]
    # A video referenced for its soundtrack alone is an audio reference and
    # nothing else: it takes an <Audio> label, no <Video> one, and its picture is
    # never encoded. Which bucket a file lands in is settled here, once, so the
    # limits, the plan and the loader all count it the same way.
    ref_videos = [a for a in refs if a.kind == "video" and a.track != "sound"]
    ref_audios = [a for a in refs if a.kind == "audio" or (a.kind == "video" and a.track == "sound")]

    # The screens: one tracker per screen, as one more picture reference each.
    # After the user's own pictures, so every file they attached keeps the
    # `<Picture N>` it had, and before the storyboard, which rides last.
    try:
        screens = screen_spec.parse(data.get("screens"))
    except screen_spec.ScreenError as exc:
        raise CompileError(str(exc)) from exc
    if screens:
        if not family_grammar.takes_screens:
            raise CompileError(
                "this family cannot be shown a screen tracker — screen "
                "replacement needs one that takes reference pictures one by one")
        if not any_pictures and len(ref_images) + len(screens) > family_grammar.max_images:
            raise CompileError(
                f"this shot already cites {len(ref_images)} pictures, and its "
                f"{len(screens)} screen{'s' if len(screens) > 1 else ''} need"
                f"{'' if len(screens) > 1 else 's'} "
                f"{len(screens)} more of the {family_grammar.max_images} — take a "
                f"picture off it, or a screen")
        clash = sorted({s.handle for s in screens} & {a.handle for a in assets})
        if clash:
            raise CompileError(
                f"@{clash[0]} is the name of an attached file and of a screen — "
                f"rename the file")
        uncited = screen_spec.uncited(
            screens, {h for text in prose for h in HANDLE_RE.findall(text)})
        if uncited:
            raise CompileError(uncited)
    # Citable like any attachment: the body's `@phone-1` is substituted with
    # the tracker's `<Picture N>` by the same pass, and refused by the same
    # dangling-handle rule when the screen is gone.
    screen_assets = [Asset(handle=screen.handle, kind="image", role="reference",
                           filename=screen.tracker_file, takes=screen_spec.TAKE)
                     for screen in screens]
    ref_images = ref_images + screen_assets
    citable = assets + screen_assets

    if storyboard:
        if any(a.handle == STORYBOARD_HANDLE for a in assets):
            raise CompileError(
                f"@{STORYBOARD_HANDLE} is the name of the sheet the timeline "
                f"makes of earlier shots — rename the attached file")
        if "reference" not in family_grammar.modes:
            raise CompileError(
                "this family takes no references, so there is nothing for a "
                "storyboard of earlier shots to ride in as — turn it off")
        # Said here rather than left to `grammar.refuse`, whose count would be
        # right and whose message would name a picture the user never attached.
        if len(ref_images) >= family_grammar.max_images:
            raise CompileError(
                f"this shot already cites {len(ref_images)} pictures, and the "
                f"storyboard of earlier shots needs one of the "
                f"{family_grammar.max_images} — take a picture off it, or turn "
                f"the storyboard off for this shot")
        spec = storyboard if isinstance(storyboard, dict) else {}
        ref_images = ref_images + [Asset(handle=STORYBOARD_HANDLE, kind="image",
                                         role="reference", filename="",
                                         takes=STORYBOARD_TAKE,
                                         hold=spec.get("hold", ""),
                                         carries=spec.get("carries", ""))]

    mode = _derive_mode(family_grammar, first_frame, last_frame,
                        ref_images, ref_videos, ref_audios, continues, ends_on,
                        any_pictures=any_pictures)

    feather = _check_feather(feather, continues, "continue from an earlier one", rules)
    ends_feather = _check_feather(ends_feather, ends_on, "run into a clip", rules)
    # Only a blended seam has anything to pin *in addition*: on the classic
    # single-frame one the boundary frame is the seam, and `presents_head_frame`
    # answers True whatever this says. Normalised rather than refused, because a
    # card whose blend was narrowed back to 1 is carrying a leftover, not making
    # a mistake — the same reading the seam flags on segment 1 get.
    feather_pin = bool(feather_pin) and feather > 1
    ends_feather_pin = bool(ends_feather_pin) and ends_feather > 1
    # Only a seam has frames to restore; on a hard cut the value is a leftover,
    # read the same way a feather on a hard cut is.
    seam_restore = seam_restore_denoise(seam_restore) if continues else 0.0
    audio_tail_s = audio_tail_seconds(data.get("audio_tail_s")) if continues_audio else 0.0
    # A feathered seam pins the tail end-aligned with the inherited frames on
    # this segment's own timeline, and the two are the tail of the same source:
    # they have to cover the same instants, not merely overlap. So the blend
    # decides the tail outright rather than capping it. Longer would reach back
    # past the clip's origin into coordinates nothing was trained on; shorter
    # would pin frames across a span the sound says nothing about, and the
    # sound is what the model follows hardest — the picture would carry the
    # motion through while the soundtrack restarted inside the same instants.
    # The piece's tail setting still governs every unblended sound seam; see
    # `timeline.js`, which hides it once there are none left to govern.
    if feather > 1 and continues_audio:
        audio_tail_s = feather / rules.fps
    # The same rule at the other end: what crosses into the clip is its own
    # opening, and the sound has to cover the instants the pinned frames do.
    ends_tail_s = audio_tail_seconds(data.get("audio_tail_s")) if ends_on_audio else 0.0
    if ends_feather > 1 and ends_on_audio:
        ends_tail_s = ends_feather / rules.fps

    # Which of this segment's boundary frames actually reach the tokenizer as
    # pictures. The mode says how the request is *encoded* and which weights it
    # runs on; this says what the prompt may name, and on a blended seam whose
    # frame is not pinned the two differ. Worked out once here and read by the
    # label map, the alignment line and the encoder alike — three readers that
    # each decided it for themselves until they disagreed.
    # The seams' own, kept apart from the attached frames': a seam's picture is
    # counted without being keyed (it has no handle), where an attached frame is
    # both — so `_keyframe_labels` needs the seam alone, and the prompt's
    # alignment line needs either.
    head_seam_shown = continues and (feather == 1 or feather_pin)
    tail_seam_shown = ends_on and (ends_feather == 1 or ends_feather_pin)
    opens_presented = first_frame is not None or head_seam_shown
    closes_presented = last_frame is not None or tail_seam_shown

    checkpoint, pinned = _resolve_checkpoint(family_grammar, mode,
                                             data.get("checkpoint"), family)
    if mode == family_grammar.modes.get("reference"):
        plan = plan_references(ref_images, ref_videos, ref_audios, family_grammar)
        labels = _labels_from_plan(plan)
        labels.update(_trailing_frame_labels(plan, first_frame, last_frame,
                                             family_grammar))
    else:
        plan = []
        labels = _keyframe_labels(first_frame, last_frame, head_seam_shown,
                                  family_grammar)

    try:
        # The cast as this generation has them. A member's pictures are the
        # piece's and the row is a shot's, so a picture taken off one card is
        # not a claim gone wrong — it is the member as that card has them. See
        # `subjects.here`; everything else a claim can get wrong is still
        # `check`'s.
        cast = subjects.here(cast, assets)
        subjects.check(cast, assets)
    except subjects.SubjectError as exc:
        raise CompileError(str(exc)) from exc
    subject_labels = subjects.labels(cast)
    # Who vocalises, numbered in cast order. Off the *raw* body, because the
    # `(S@anna)` tokens it is read from are about to be substituted away, and
    # `sections` below still needs the same numbering to write the voice line.
    speaker_ids = subjects.speakers(cast, [raw_body])

    # The refiner's prose stands in for the user's sentence and is substituted the
    # same way — it holds the same `@handles`, which is the whole reason it is
    # stored in that form. Switching the panel's toggle off falls back here
    # rather than anywhere downstream, so nothing else has to know it exists.
    #
    # Speakers before subjects, and it has to be that way round: the `@anna`
    # inside a `(S@anna)` is a citation like any other, so the subject pass
    # would reach it first and leave `(S<Subject 1>)` behind.
    try:
        body = _substitute_subjects(
            subjects.substitute_speakers(
                _substitute(raw_body, labels, citable, muted=muted),
                subject_labels, speaker_ids),
            cast, subject_labels)
    except subjects.SubjectError as exc:
        raise CompileError(str(exc)) from exc

    # Trigger words come from the LoRAs that are actually in this run — an entry
    # set to the other checkpoint contributes neither weights nor words. Keyed on
    # the routed checkpoint rather than the mode, so pinning moves the words and
    # the weights together. They go in front, which is the convention every LoRA
    # is documented against, and after substitution because they are literal
    # words with no @handles in them.
    #
    # In front of the *body*, not of the finished prompt: the keyframe-alignment
    # instruction has to be the prompt's first line, so words prefixed above it
    # would push it out of position.
    triggers = collect_triggers(active_loras(data.get("loras"), checkpoint, family))
    if triggers:
        prefix = ", ".join(triggers)
        body = f"{prefix}, {body}" if body.strip() else prefix

    seconds_shown = data.get("duration_s", 6)
    frames = canvas.frames_for_seconds(seconds_shown, rules)
    short_edge = data.get("short_edge", rules.native_short_edge)

    # Whether the model picks this shot's length. Only where the family has
    # weights that can — H3 has none, and a blob carrying the flag from a piece
    # that was switched back is read as the "no" it is rather than refused, the
    # same forgiveness `piece_family` extends to an id this install has not got.
    # `frames` above stays the estimate: it is what the bar counts and what the
    # queue guard is checked against, and the segment node is where the head's
    # answer replaces it.
    auto_duration = (bool(data.get("auto_duration"))
                     and registry.DURATION_HEAD.get(family) is not None)

    # The inherited run is re-generated at the head of this segment and trimmed
    # off after decode, so it spends this segment's frames without delivering
    # any. It must stay a small fraction of the clip: at half or more, what is
    # left after the trim is shorter than the overlap that produced it.
    # Both blends spend frames the same way, so what has to fit is the two of
    # them together: a segment blended at both ends re-generates a run at each,
    # and both are trimmed off after decode.
    overlap = (feather if feather > 1 else 0) + (ends_feather if ends_feather > 1 else 0)
    if overlap and frames < 2 * overlap:
        raise CompileError(
            f"a {overlap}-frame blend needs a segment of at least "
            f"{2 * overlap} frames (~{2 * overlap / rules.fps:.1f} s) — the "
            f"blended run is trimmed off after decode, and this segment has "
            f"only {frames}"
        )

    # A render whose first pass sits under the slider goes one of two ways: one
    # pass at the slider's size ("direct" — past native, off-distribution), or
    # a pass at the first-pass edge that a second pass refines up to the target
    # ("two_pass", the default). The first-pass edge is native unless the blob
    # lowers it, so past native two passes happen on their own, and under it
    # only when `sample_edge` asks — which is how a blob written before the
    # setting existed keeps meaning what it meant. The still branch pins
    # "direct": it has one decode and no refine pass to hand this to.
    # A third answer, which is the backend one: "redetail" samples once and
    # never above the native edge — going off-distribution and then asking a
    # second family to invent detail on top of the result is two ways of being
    # wrong about the same frame — and the finished size is twice what was
    # sampled rather than the slider's. So the slider stops being the target
    # here, and the pill is what says so.
    mode_raw = str(data.get("upscale") or UPSCALE_MODES[0])
    if mode_raw not in UPSCALE_MODES:
        raise CompileError(f"unknown upscale mode {mode_raw!r}")
    first_edge = first_pass_edge(data.get("sample_edge"), short_edge, rules)
    two_pass = (first_edge < short_edge and mode_raw == "two_pass"
                and registry.REFINES[family])
    sample_edge = first_edge if two_pass or mode_raw == "redetail" else short_edge

    # The instruction line carries the real duration to two decimals, so this has
    # to come after the frame count and never off `duration_s`.
    #
    # Substituted like the body: the reference form cites `<Audio N>` in the
    # soundscape, and the refiner stores that citation as `@aud-1` exactly as it
    # does in a shot body.
    soundscape = _substitute_subjects(
        _substitute(str(data.get("soundscape") or ""), labels, citable,
                    where="overall_soundscape", muted=muted), cast, subject_labels)
    music = _substitute_subjects(
        _substitute(str(data.get("music") or ""), labels, citable,
                    where="non_diegetic_music", muted=muted), cast, subject_labels)
    sections = raw_sections
    if sections:
        sections = {name: _substitute_subjects(
                        _substitute(text, labels, citable, where=name, muted=muted),
                        cast, subject_labels)
                    for name, text in sections.items()}

    # The files no subject claimed are defined in this same section rather than
    # in a paragraph of their own: the guide puts every label's meaning in
    # `subject_definitions`, and two places to look is one too many.
    #
    # `subject_definitions` and `retention_analysis` are the compiler's wherever
    # a cast exists: the user pinned who is in the video, and a rewrite that
    # renumbered or redefined them would be pinning nothing. The refiner keeps
    # `summary`, which is the film rather than the cast, and is told as much —
    # see `refine.cast_glossary`.
    #
    # All three are derived for a reference generation whether or not there is a
    # cast, because the alternative is what the direct path used to emit: a
    # sentence with `<Picture 1>` substituted into it and nothing anywhere
    # saying what `<Picture 1>` is. Section 2 of the guide is the whole
    # rebuttal — a label the prompt never defines is a label pointing at
    # nothing — and section 4.1 asks for one retention line per label, which is
    # what `retention_lines` writes for the files no subject claimed.
    #
    # A refined section always wins: `raw_sections` is merged over these, not
    # under them.
    # The sections themselves are the family's to derive — H3 writes
    # `subject_definitions`, `retention_analysis` and `summary` in its guide's
    # own forms, and a family with no such document has none to write. A refined
    # section always wins: `raw_sections` is merged over these, not under them.
    derived = family_grammar.sections(
        cast=cast, labels=labels, subject_labels=subject_labels, plan=plan,
        body=body, shots=shots, framed=bool(first_frame or last_frame),
        speaker_ids=speaker_ids)
    if derived:
        merged = {name: text for name, text in derived.items() if str(text or "").strip()}
        for name, text in (sections or {}).items():
            if str(text or "").strip():
                merged[name] = text
        sections = merged
    # The mode as far as the *prompt* is concerned. H3's `contextir.instruction`
    # quotes the guide's alignment line by mode — I2VA names <Picture 1> at
    # 0.00 s, FL2VA names two — and a blended seam whose frame is not pinned
    # sends no picture for that slot to name. So the line is chosen by what was
    # presented, while `mode` goes on deciding the checkpoint and the encode
    # path, which are still right: the run is pinned as latent guides either
    # way, and it is only the tokenizer's picture list that changed.
    #
    # Read through the family's own names, because that is what the shape is
    # being spelled in — a family that does not distinguish these gets its own
    # answer out of the same three booleans.
    #
    # `cited` is the encode mode's own answer and not `False`. A citation
    # decides how the *whole* prompt is written, not merely which pictures are
    # in it: on a reference generation the ordinals belong to the references, so
    # the guide's base-mode line — "at 0.00 seconds <Picture 1> is fully
    # referenced" — names the first reference and says the target opens on it.
    # The seam is never presented there at all (`encode._encode_references`),
    # and an attached start frame is presented *after* the references and
    # already named by the alignment preamble, which knows the ordinal it
    # really took. Said `False`, a chained reference segment told the model to
    # open on the character sheet while the DiT was handed the previous pass's
    # own frames as pinned guides — the two conditionings arguing, and in a
    # timeline the loser inherited by the segment after it.
    prompt_mode = family_grammar.mode(
        cited=mode == family_grammar.modes.get("reference"),
        opens=opens_presented, closes=closes_presented)
    # And what the encoder is actually sent. Everything above assembled the
    # parts; which of them reach the model, and in what form, is the family's —
    # H3 was trained on its own Context-IR and an encoder trained on captions
    # was not. See `families/grammar.py`.
    #
    # The parts are named rather than pre-composed, which is what stopped this
    # being an H3 shape with a `pipeline` switch across it: the alignment line
    # and the seam sentence used to be built here, out of `contextir`, and
    # handed in as a finished `preamble` that only one family could have used.
    prompt = family_grammar.compose(
        mode=prompt_mode, encode_mode=mode, body=body,
        soundscape=soundscape, music=music,
        frames=frames, seconds=canvas.seconds_for_frames(frames, rules),
        # The labels this generation assigned, and the two frames that may hold
        # one. A family that cites by ordinal has to say what the ordinals are;
        # one that does not has no use for either.
        labels=labels, first_frame=first_frame, last_frame=last_frame,
        # Whether the sound crosses the cut unlabelled — the case where a
        # family citing by ordinal has a label with nothing defining it.
        audio_seam=continues_audio and feather == 1,
        shots=shots, sections=sections)

    # In the image modes the aspect comes from the keyframe (the hosted API calls
    # this "adaptive"); the slider still owns the scale. The first frame wins
    # when both are set, because the encoder treats it as the geometry anchor
    # and cover-crops the last frame onto the canvas it defines.
    #
    # A pinned canvas overrides the lot: within a timeline the geometry was
    # settled by segment 1 and every later segment has to land on it, or the
    # frames cannot be concatenated at the end. `continues` also removes the only
    # anchor a later segment could have had — the inherited frame is already at
    # the canvas size, so there is nothing to adapt to.
    anchor = first_frame or last_frame
    # Where the ratio comes from is a choice now, not only a rule: `auto` is
    # the rule above (the anchor, then the pill), `pill` forces the preset even
    # against an anchor, and a handle names any attached picture — a reference
    # image or video as much as a frame — whose own dimensions the canvas
    # adapts to. `ratio_from_image` stays what it always meant: the canvas is
    # the anchor's own shape, so the anchor may be stretched onto it rather
    # than cover-cropped into it.
    aspect_source = data.get("aspect_source") or "auto"
    if canvas_spec is not None:
        width, height = canvas_spec.width, canvas_spec.height
        ratio, clamped, ratio_from_image = canvas_spec.ratio, canvas_spec.clamped, canvas_spec.from_image
    elif aspect_source not in ("auto", "pill") and image_size_lookup is not None:
        chosen = next((a for a in assets if a.handle == aspect_source), None)
        if chosen is None:
            raise CompileError(
                f"aspect_source @{aspect_source} names nothing attached to this generation")
        if chosen.kind == "audio" or (chosen.kind == "video" and chosen.track == "sound"):
            raise CompileError(
                f"@{aspect_source} has no picture to take an aspect ratio from")
        source_w, source_h = framing.size(image_size_lookup(chosen.filename), chosen.crop)
        width, height, ratio, clamped = canvas.canvas_from_image(
            source_w, source_h, sample_edge, rules)
        ratio_from_image = chosen is anchor
    elif aspect_source == "auto" and anchor is not None and image_size_lookup is not None:
        source_w, source_h = framing.size(image_size_lookup(anchor.filename), anchor.crop)
        width, height, ratio, clamped = canvas.canvas_from_image(
            source_w, source_h, sample_edge, rules)
        ratio_from_image = True
    else:
        label = data.get("aspect", "16:9")
        if label not in rules.aspects:
            raise CompileError(f"unknown aspect ratio {label!r}")
        ratio = rules.aspects[label]
        width, height = canvas.resolve_canvas(ratio, sample_edge, rules)
        clamped = False
        ratio_from_image = False

    # The refine target is resolved off the same ratio the first pass settled
    # on — a pinned timeline canvas included — so the two passes always agree
    # about the shape and disagree only about the scale.
    refine = None
    if two_pass:
        target = canvas.resolve_canvas(ratio, short_edge, rules)
        if target != (width, height):
            refine = Refine(*target, denoise=refine_denoise(data.get("refine_denoise")),
                            upscaler=refine_upscaler(data.get("refine_upscaler")),
                            steps=refine_steps(data.get("refine_steps")))

    # The re-detail pass takes the canvas as sampled and doubles it. No ratio to
    # re-resolve and no snapping: doubling a canvas already on the /32 grid puts
    # it on the /64 one the IC-LoRA needs, which is the whole reason the factor
    # is the model's rather than a number on a slider (`redetail.target`).
    redetail_pass = None
    if mode_raw == "redetail":
        redetail_pass = ReDetail(*redetail.target(width, height))

    # The face pass, read off the same key the piece writes: `timeline_payloads`
    # has already resolved the piece setting against this shot's own switch, so
    # what arrives here is either the settings this pass runs or nothing at all.
    # It is square and it is its own canvas — it has nothing to do with the
    # ratio above, because it is not a canvas the finished picture is ever seen
    # at, only the one a crop of it is re-generated on.
    face_settings = face_piece(data)
    face = Face(face_settings["canvas"], face_settings["canvas"],
                face_settings["denoise"]) if face_settings else None

    return Compiled(
        mode=mode,
        checkpoint=checkpoint,
        checkpoint_pinned=pinned,
        prompt=prompt,
        body=body,
        soundscape=soundscape,
        music=music,
        frames=frames,
        seconds=canvas.seconds_for_frames(frames, rules),
        width=width,
        height=height,
        ratio=ratio,
        ratio_label=canvas.describe_ratio(ratio, rules),
        ratio_from_image=ratio_from_image,
        ratio_clamped=clamped,
        first_frame=first_frame,
        last_frame=last_frame,
        guide=guide,
        ref_images=ref_images,
        ref_videos=ref_videos,
        ref_audios=ref_audios,
        labels=labels,
        cast=cast,
        subject_labels=subject_labels,
        plan=plan,
        triggers=triggers,
        feather_pin=feather_pin,
        ends_feather_pin=ends_feather_pin,
        auto_duration=auto_duration,
        continues=continues,
        storyboard=bool(storyboard),
        continues_audio=continues_audio,
        carries_sound=bool(carries_sound),
        audio_tail_s=audio_tail_s,
        feather=feather,
        seam_restore=seam_restore,
        ends_on=ends_on,
        ends_on_audio=ends_on_audio,
        ends_feather=ends_feather,
        ends_tail_s=ends_tail_s,
        refine=refine,
        face=face,
        motion_fix=bool(motion_fix),
        redetail=redetail_pass,
        screens=screens,
    )


# ---- timeline ---------------------------------------------------------------

# How a timeline becomes video.
#
# "chained" is the original: every segment is its own generation and they are
# concatenated, so the clip can run to any length and a segment can start from
# the previous one's decoded last frame.
#
# "single" is one generation. The segments stop being separate renders and become
# the shots of one Context-IR description — `[Shot 2] At 00:05.000, ...` — which
# is the format the model documents and was trained on. Nothing is decoded and
# re-encoded in the middle, so there is no seam to carry a frame or a tail across
# and no roundtrip drift; the whole clip's picture and sound are generated at
# once. The price is that everything the pass can only have one of — mode,
# checkpoint, LoRA stack — is now the timeline's rather than the segment's. (The
# seed is the timeline's either way: every pass runs on the one set on the node.)
RENDER_MODES = ("chained", "single")

_HANDLE_PREFIX = {"image": "img", "video": "vid", "audio": "aud"}

# What a card on the strip is. A shot is a generation — everything this module
# was written for. A clip is footage the user already has, cut into the piece
# and played as it is: no prompt, no references, no LoRAs, no sampler.
#
# It is a *card* rather than an asset because it occupies time on the strip. A
# reference clip is something a generation looks at; this one is part of the
# finished video, so it is the same kind of thing a shot is — it has a length,
# a place in the order, and seams on both sides of it.
SEGMENT_KINDS = ("shot", "clip")


def segment_kind(segment):
    """Which kind of card this is. Absent means a shot, which is every card
    written before clips existed."""
    kind = segment.get("kind") or "shot"
    if kind not in SEGMENT_KINDS:
        raise CompileError(f"unknown segment kind {kind!r}")
    return kind


def is_clip(segment):
    return segment_kind(segment) == "clip"


def clip_spec(segment, index):
    """A clip card -> what the graph needs to splice it. Validated here.

    `start`/`duration` are seconds on the source's own timeline, which is what
    both the demuxer and `media.load_video` take. The length is the trim's when
    there is one and the card's stored `duration_s` otherwise — written by the
    UI off the probe route, because a clip's length is a fact about a file and
    this module never touches disk.
    """
    filename = str(segment.get("filename") or "").strip()
    if not filename:
        raise CompileError(f"segment {index + 1}: a clip card names no file")

    trim = _parse_trim(f"clip on segment {index + 1}", "video", segment.get("trim"))
    if trim is not None:
        start, duration = trim[0], trim[1] - trim[0]
    else:
        start, duration = 0.0, _stored_seconds(segment, index)

    spec = {"filename": filename, "start": start, "duration": duration,
            # A clip usually comes with its sound, and a clip chosen for a
            # moment of action is usually wanted for the sound of it too. Off
            # is a deliberate choice — scoring a shot from elsewhere — and is
            # the only state written to the blob.
            "sound": segment.get("sound") is not False}
    # What the UI probed: the file's own pixel size, which is what lets the
    # aspect come off the clip without this module opening it. Absent in a
    # hand-written blob, where the ratio pill decides exactly as it always did.
    # Distinct from `width`/`height`, which `timeline_payloads` stamps on
    # afterwards and which are the size the clip is *conformed to*.
    for key in ("width", "height"):
        try:
            value = int(segment[key])
        except (KeyError, TypeError, ValueError):
            continue
        if value > 0:
            spec[f"source_{key}"] = value
    # The card's framing rides along for the muxer, and the source size is
    # the window's: the canvas that follows a cropped clip follows the crop.
    crop = _parse_crop(f"clip on segment {index + 1}", "video", segment.get("crop"))
    if crop is not None:
        spec["crop"] = framing.to_dict(crop)
        if "source_width" in spec and "source_height" in spec:
            spec["source_width"], spec["source_height"] = framing.size(
                (spec["source_width"], spec["source_height"]), crop)
    return spec


def _stored_seconds(segment, index):
    try:
        seconds = float(segment.get("duration_s") or 0)
    except (TypeError, ValueError) as exc:
        raise CompileError(
            f"segment {index + 1}: a clip's length must be a number of seconds") from exc
    if seconds <= 0:
        raise CompileError(
            f"segment {index + 1}: a clip card needs its length — trim it, or "
            f"re-attach the file so its duration is read"
        )
    return seconds


def clip_size(segments):
    """(width, height) of the first supplied clip that knows its own, or None.

    Which clip: the first on the strip. A piece holding footage at two aspects
    can only be one of them, and the first is the one whose framing the rest is
    cut against.
    """
    for segment in segments:
        if not is_clip(segment):
            continue
        spec = clip_spec(segment, 0)
        if "source_width" in spec and "source_height" in spec:
            return spec["source_width"], spec["source_height"]
    return None


# ---- takes and holds --------------------------------------------------------

# A card that is not in the next render, and what it plays instead.
#
# A piece is built a pass at a time — you write the whole strip, shoot the first
# stretch of it, look at what came back, and only then shoot the next. Two keys
# say that much:
#
#   `hold`  this card is not sampled by the next render
#   `take`  the render this card already has: a file, and what is in it
#
# The four readings fall out of the pair, so there is no third key and no state
# machine. Held with a take is a card playing the film it already has; held with
# none is a card that has not been shot yet and is simply not in this render.
# Unheld is a card that is sampled, whether or not there is an old take sitting
# on it — retaking is the absence of a hold, not a mode.
#
# **A take is a clip.** Everything a kept take needs — spliced into the reel
# rather than sampled, read at its tail by the seam after it, conformed to the
# piece's canvas — is what supplied footage has always done here, and there is
# nothing about a file this pack made that makes it a different kind of file.
# So `rendered_piece` rewrites a kept card into a clip card and the rest of this
# module never learns that takes exist.
#
# **Holds belong to the pass, not the card.** A pass is one generation and there
# is no half of one to hold, so a run of merged cards is held or shot together
# and its take is the pass's. Read off the run's first card, the same place the
# seam flags are read from.
#
# A clip card carries neither: it is played rather than generated, so "not in
# the next render" could only mean "not in the piece", which is what removing it
# is for.


def is_held(segment):
    """Whether this card is out of the next render. Meaningless on a clip."""
    return not is_clip(segment) and bool(segment.get("hold"))


def take_of(segment):
    """This card's kept take — the render it plays instead of being sampled —
    or None.

    Only while the card is held: a take on a card that is in the render is a
    take about to be replaced, which is the whole of what "retake" is.
    """
    take = segment.get("take")
    if not is_held(segment) or not isinstance(take, dict):
        return None
    return take if str(take.get("filename") or "").strip() else None


def is_kept(segment):
    """Whether this card plays a take instead of being sampled."""
    return take_of(segment) is not None


def take_spec(segment, index):
    """A card's kept take -> what the graph needs to splice it, as a clip card.

    A pass was generated with its soundtrack, so a take plays with it. That is
    the one place this differs from a clip card, which has a switch for it: a
    clip's sound is somebody else's and may be the wrong sound for the piece,
    while a take's is the sound this piece generated for exactly these frames.

    A trim or crop set on the card's take rides along unchanged: the card is a
    clip card from here on, and `clip_spec` validates and applies them exactly
    as it does a supplied clip's.
    """
    take = take_of(segment)
    duration = take.get("duration_s")
    try:
        seconds = float(duration or 0)
    except (TypeError, ValueError) as exc:
        raise CompileError(
            f"segment {index + 1}: this card's take does not say how long it is"
        ) from exc
    if seconds <= 0:
        raise CompileError(
            f"segment {index + 1}: this card's take does not say how long it is — "
            f"retake it, or drop the take and shoot the card again")

    card = {"kind": "clip", "filename": str(take["filename"]).strip(),
            "duration_s": seconds,
            "sound": take.get("has_audio") is not False,
            "has_audio": take.get("has_audio") is not False}
    for key in ("width", "height"):
        try:
            value = int(take[key])
        except (KeyError, TypeError, ValueError):
            continue
        if value > 0:
            card[key] = value
    for key in ("trim", "crop"):
        if take.get(key):
            card[key] = take[key]
    return card


def segment_seed(segment, index):
    """This card's own seed, or None for the piece's.

    Absent is the default and means the number on the node: a piece is one look
    and the seed is the handle on it. A card that carries one is a card that was
    retaken until it came out right, and the number that made it is a fact about
    that take rather than about the piece.
    """
    raw = segment.get("seed")
    if raw is None or raw == "":
        return None
    try:
        seed = int(raw)
    except (TypeError, ValueError) as exc:
        raise CompileError(
            f"segment {index + 1}: seed must be a whole number") from exc
    if seed < 0:
        raise CompileError(f"segment {index + 1}: seed cannot be negative")
    return seed


def shot_seed(data, segment, index, seed):
    """The seed the pass headed by this card samples on, or None for the piece's.

    The card's own where it has one. Otherwise, on a piece whose `seeds` is
    "each", the piece's plus the card's place on the strip: the first shot keeps
    the piece's number and every later one starts from noise of its own. Shared
    noise is what lets a chained turbo shot redraw the ending of the one before.

    `card_no` where the render holds cards back, so a shot's seed is the same
    whether the strip is rendered whole or in part.
    """
    own = segment_seed(segment, index)
    place = int(segment.get("card_no") or index + 1) - 1
    if own is not None or not place or as_piece(data).get("seeds") != "each":
        return own
    return (int(seed) + place) & 0xffffffffffffffff


def rendered_piece(data):
    """The piece as the next render will make it: holds resolved, takes spliced.

    Two rewrites, run by run, both of them the strip's own state said in the one
    vocabulary the rest of this module has:

    - a **kept** pass becomes a single clip card of its take, because that is
      what it is — footage this piece already has;
    - a **held** pass with no take is dropped, because there is nothing to play
      and nothing is being generated.

    A strip where every card is kept is not refused: it samples nothing and
    writes the piece out of the takes it already has, which is exactly the
    gesture that finishes a piece shot a pass at a time.

    Run by run rather than card by card: a pass is one generation and its take
    is one file, so rewriting a merged run card by card would splice the same
    take once per card.

    The incoming seam is dropped from a rewritten card. A kept take is film that
    already exists and the cut in front of it is already in it, so the flags that
    described how it was generated have nothing left to describe — and a live
    seam in front of a clip means the other thing entirely (the pass behind it
    ends on the clip's opening frame), which is not what the strip was saying.
    The seam *after* it is untouched and goes on working: the next pass inherits
    its first frame from the take's tail exactly as it would from a pass's.

    Each rendered card carries `card_no`, its 1-based number on the strip the
    user is looking at, so an error about it names the card they can go and open
    rather than the position it happens to occupy in a shortened render.

    Returns `data` itself when nothing is held, so a strip that has never
    touched any of this compiles to exactly what it always did.
    """
    data = as_piece(data)
    segments = timeline_segments(data)
    if not any(is_held(segment) for segment in segments):
        return data

    runs = timeline_runs(data, segments)
    rendered = []
    # Where each card of the strip ended up in the render, so a seam naming one
    # can be pointed at it afterwards. A dropped card has no entry, which is the
    # whole of the test below. Every card of a kept run maps to the one clip
    # that stands in for it: a seam reaching into a merged run lands on the pass
    # that produces its frames, and a take is that pass.
    place = {}
    for start, end in runs:
        head = segments[start]
        if not is_held(head):
            first = len(rendered)
            for index in range(start, end):
                place[index] = len(rendered)
                rendered.append({**segments[index], "card_no": index + 1})
            _rebase_seam(rendered[first], segments, start, first, place)
            _rebase_storyboard(rendered[first], data, segments, start, place)
            continue
        if is_kept(head):
            for index in range(start, end):
                place[index] = len(rendered)
            rendered.append({**take_spec(head, start), "card_no": start + 1})
        # ...and a held pass with no take is not in this render at all.

    if not rendered:
        raise CompileError(
            "every card on this strip is held with nothing to play, so there is "
            "nothing to render — put one back in the render to shoot it")

    # A rewritten card is a clip, and a strip holding one is never a single
    # pass. The runs above were read off the strip as the user set it, so the
    # merging that survived the rewrite is already written on the cards.
    return {**data, "segments": rendered, "render": "chained"}


def varied_piece(data, seed):
    """The piece with every `{a|b|c}` chosen, for the render `seed` runs on.

    Chosen here, on the piece, rather than in `compile_request`: a request is
    the segment node's cache key and the seed is deliberately kept out of it
    (see `_chained_request`), so the choice has to be written into the text
    before a request exists — and a text with nothing to choose is left as the
    bytes it was, so a card without a group keeps the cache entry it had.

    A card chooses on its own seed where it has one and the piece's otherwise,
    the same rule the sampler follows, keyed by its number on the strip so the
    choice holds still while other cards are held back. The piece's own fields
    — the standing prompt, the soundscape, the score — choose once, as the
    piece: a standing description that changed at every cut would not be
    standing. Runs after `rendered_piece`, which is where `card_no` comes from.

    A reference the sentence wrote inside an alternative the seed passed over
    is muted for this render. Everything live in a card's `assets` is encoded
    whether the prompt names it or not, so `{@img-1|@img-2}` would otherwise
    choose the words and send both pictures — and a file the user put in the
    sentence is only in the shot while the sentence keeps it. A cast member
    passed over needs nothing here: `compile_request` cuts an uncited subject
    and their files with them, off the chosen text.

    Returns `data` itself when nothing in it varies. The refiner never sees
    this: it is handed the groups as typed and asked to keep them.
    """
    data = as_piece(data)
    piece = variations.vary_mapping(data, seed, "piece")
    segments = timeline_segments(data)
    chosen = []
    changed = False
    for index, segment in enumerate(segments):
        own = segment_seed(segment, index)
        card = int(segment.get("card_no") or index + 1)
        varied = variations.vary_mapping(
            segment, seed if own is None else own, card)
        if varied is not segment:
            passed = variations.passed_over(segment, varied, HANDLE_RE)
            if passed:
                varied["assets"] = [
                    {**asset, "enabled": False}
                    if isinstance(asset, dict)
                    and asset.get("role", "reference") == "reference"
                    and asset.get("handle") in passed
                    else asset
                    for asset in (varied.get("assets") or [])]
        changed = changed or varied is not segment
        chosen.append(varied)
    if not changed:
        return piece
    return {**piece, "segments": chosen}


def _rebase_seam(card, segments, start, first, place):
    """Point a live card's seam at the card it names, in a shortened render.

    Two things go wrong when a render holds cards back, and both are silent.

    A seam inherits from *the card in front of it*, which the payloads read as
    "the payload before this one" — so with the cards between them dropped, a
    card shot by itself continues from whatever happens to precede it in the
    shortened render. Shooting card 6 with cards 4 and 5 not yet shot had it
    open on card 3's last frame and say nothing about it. There is no right
    answer to reach for there: the frames it should continue from do not exist
    yet, so this refuses, and the two ways out — shoot the card in front first,
    or cut the seam and start fresh — are the two things the user actually
    means. Shooting out of order is exactly as free as the cuts allow, which is
    the rule anyone building this way already has in their head.

    And `continue_from` is a number on the strip, read against a position in the
    render. Those are the same number until something earlier is dropped, after
    which a card naming its source silently inherits from a different one. It is
    rewritten here to the position the source actually landed at.

    Nothing is checked on the first card of the strip, on a clip, or on a card
    whose seam is off: the flags there are leftovers from reordering rather than
    a statement, which is how `timeline_payloads` reads them too.
    """
    head = segments[start]
    if not start or is_clip(head):
        return
    if not (head.get("continue") or head.get("continue_audio")):
        return
    source = _continue_source(head.get("continue_from"), start)
    if source is None:
        source = start - 1
    if source not in place:
        raise CompileError(
            f"segment {start + 1} continues from segment {source + 1}, which is "
            f"not in this render — it is held with nothing to play. Shoot "
            f"segment {source + 1} first, or turn off the seam in front of "
            f"segment {start + 1} to start it on nothing."
        )
    # Absent means "the card in front of me", which is what the source is
    # whenever it landed immediately behind: saying it again would say nothing.
    if place[source] == first - 1:
        card.pop("continue_from", None)
    else:
        card["continue_from"] = place[source] + 1


def _rebase_storyboard(card, data, segments, start, place):
    """Write the storyboard a live card gets, as card numbers in a shortened
    render.

    The piece's setting and the card's own list are both statements about the
    strip, and `timeline_payloads` reads them against the render — so with
    cards held back, "the shot in front of it" would be whatever landed there
    and a named card would be a different one. Resolved here onto the render's
    own numbering, the way `_rebase_seam` resolves a seam's source.

    A named card that is not in the render is refused, for the seam's reason:
    the frames do not exist yet, and the two ways out are the two things the
    user means. "Every shot so far" is not refused — it means the shots that
    exist, and a held card with nothing to play is not one of them.
    """
    if not start or is_clip(segments[start]) \
            or not registry.STORYBOARD.get(piece_family(data)):
        return
    own = _storyboard_cards(segments[start], start)
    if own is not None:
        indices = own
        missing = [index for index in indices if index not in place]
        if missing:
            raise CompileError(
                f"segment {start + 1}'s storyboard shows segment "
                f"{missing[0] + 1}, which is not in this render — it is held "
                f"with nothing to play. Shoot segment {missing[0] + 1} first, "
                f"or take it off segment {start + 1}'s storyboard."
            )
    else:
        policy = storyboard_policy(data)
        if policy is None:
            return
        if policy == "previous":
            if start - 1 not in place:
                raise CompileError(
                    f"segment {start + 1} is shown a storyboard of the shot in "
                    f"front of it, segment {start}, which is not in this render "
                    f"— it is held with nothing to play. Shoot segment {start} "
                    f"first, or turn the storyboard off for segment {start + 1}."
                )
            indices = [start - 1]
        else:
            indices = [index for index in range(start) if index in place]
    numbers = sorted({place[index] + 1 for index in indices})
    card["storyboard"] = numbers or False


def render_mode(data):
    """Which of `RENDER_MODES` a timeline blob asks for. Absent means chained."""
    mode = data.get("render") or "chained"
    if mode not in RENDER_MODES:
        raise CompileError(f"unknown render mode {mode!r}")
    return mode


def timeline_runs(data, segments=None):
    """The segments as passes: `[(start, end), ...]`, half-open, in play order.

    A segment carrying `merge` is generated in the same pass as the one before
    it, so a pass is a maximal run of them. The flag is ignored on the first
    segment — there is nothing in front of it to merge into — exactly as the
    seam flags are, and for the same reason.

    This is where the two render modes turn out to be the same thing. No merge
    flags is one pass per segment, which is what "chained" meant; the flag on
    every segment but the first is one pass over all of them, which is what
    "single" meant. Everything in between is what a whole-timeline switch had
    no way to say: a strip that runs shots 2-4 as one generation and chains the
    rest, so a pass can hold a cut the model draws itself while the piece as a
    whole keeps the length and the seams only chaining can give it.

    `render: "single"` still wins outright, so a timeline saved before the flags
    existed opens as the one pass it was saved as.
    """
    if segments is None:
        segments = timeline_segments(data)
    # A clip is not generated, so it cannot share a generation. Checked before
    # the runs are built rather than dropped quietly: merging is the statement
    # that two cards are one sampler pass, and a strip that silently ignored it
    # would price itself wrong on the bar and refuse at the graph instead.
    for index, segment in enumerate(segments):
        if not is_clip(segment):
            continue
        if index and segment.get("merge"):
            raise CompileError(
                f"segment {index + 1} is a supplied clip, so it is not generated "
                f"and cannot share a generation with the segment before it"
            )
        if index + 1 < len(segments) and segments[index + 1].get("merge"):
            raise CompileError(
                f"segment {index + 2} is merged into segment {index + 1}, which is "
                f"a supplied clip — there is no generation there to merge into"
            )
    if render_mode(data) == "single":
        if any(is_clip(segment) for segment in segments):
            raise CompileError(
                "this timeline holds supplied footage, which is played rather "
                "than generated — so it cannot be rendered as one pass. Chain "
                "it instead."
            )
        return [(0, len(segments))]
    runs = []
    for index, segment in enumerate(segments):
        if index and segment.get("merge"):
            runs[-1][1] = index + 1
        else:
            runs.append([index, index + 1])
    return [(start, end) for start, end in runs]


def timeline_windows(data, segments=None, runs=None):
    """Where every pass lands in the finished piece — one `Window` per run.

    The piece is its passes laid end to end, and this is the arithmetic that
    says where each one starts. Two frame counts, and the difference between
    them is the whole reason this is not a running sum of durations:

    - `at`/`frames` are what the pass **delivers** — its place in the file the
      muxer writes, which is what a soundtrack is laid against.
    - `sampled_at`/`sampled` are what it **generates**, which is wider at both
      ends by the seams it re-makes and `MiniMaxH3Reel` then trims off.

    A feathered seam re-generates the run it inherits at the head of the pass,
    and those frames cover the same instants as the tail of the pass in front
    — so `sampled_at` is `at` minus the head blend, in piece time, not a
    separate clock. That is what lets supplied sound cross a seam without a
    join in it: both passes are handed the same stretch of the same track for
    the frames they share, so the overlap agrees by construction instead of
    being crossfaded afterwards.

    Mirrors `state.passWindows`.
    """
    if segments is None:
        segments = timeline_segments(data)
    if runs is None:
        runs = timeline_runs(data, segments)

    rules = rules_of(data)
    windows = []
    at = 0
    for position, (start, end) in enumerate(runs):
        seconds = sum(_duration_seconds(segment) for segment in segments[start:end])
        head = segments[start]
        # A clip is played, not sampled, so its length is its own — there is no
        # 17n+5 grid to snap it to and snapping would price the strip wrong on
        # the bar. A clip is always a run of one, so this is the whole pass.
        if is_clip(head):
            frames = round(seconds * rules.fps)
            windows.append(Window(at=at, frames=frames, sampled_at=at,
                                  sampled=frames, clip=True))
            at += frames
            continue

        sampled = canvas.frames_for_seconds(seconds, rules)
        # A feathered seam re-generates its inherited run at the head of the pass
        # and trims it off after decode, so those frames are sampled but never
        # delivered. Only between passes: a seam inside one does not exist. Read
        # leniently — a bad feather is `compile_request`'s to refuse, with the
        # frame count in hand to say why.
        lead = _blend(head) if position and head.get("continue") else 0
        # ...and the blend at the far end, which a clip in front of this pass
        # owns: those frames are re-generated at this pass's tail and trimmed
        # off it, so they are sampled and never delivered just the same.
        after = segments[end] if end < len(segments) else None
        tail = _blend(after) if after is not None and is_clip(after) \
            and after.get("continue") else 0

        windows.append(Window(at=at, frames=sampled - lead - tail,
                              sampled_at=at - lead, sampled=sampled, clip=False))
        at += sampled - lead - tail
    return windows


@dataclass(frozen=True)
class Window:
    """One pass's place in the finished piece, in frames. See `timeline_windows`."""
    at: int             # first delivered frame, on the piece's clock
    frames: int         # how many it delivers
    sampled_at: int     # first *generated* frame — `at` less the head blend
    sampled: int        # how many it generates, seams included
    clip: bool          # supplied footage, which generates nothing


def timeline_frames(data, segments=None, runs=None):
    """The frames the finished clip holds: every pass's own, less what each seam
    re-generates and `MiniMaxH3Reel` then trims off before writing the pass out.

    Counted per pass rather than per card because a pass is what gets snapped to
    the 17n+5 grid — a run of three five-second cards is one 362-frame generation,
    not three 120-frame ones, and summing the cards would be wrong by the
    rounding on each. This is the quantity `MAX_TIMELINE_FRAMES` bounds, and the
    one the cost line shows; mirrors `state.timelineFrames`.
    """
    return sum(window.frames
               for window in timeline_windows(data, segments, runs))


def _blend(segment):
    """A seam's width as frames re-generated and then dropped. Read leniently —
    a bad feather is `compile_request`'s to refuse, with the frame count in
    hand to say why."""
    try:
        width = int(segment.get("feather") or 1)
    except (TypeError, ValueError):
        return 0
    return width if width > 1 else 0


def _duration_seconds(segment):
    """A card's length, defaulting the way `compile_request` defaults it.

    A clip's is not a setting: it is the window of the file that plays, so the
    trim decides it and the pill on the card only reports it.
    """
    if is_clip(segment):
        spec = clip_spec(segment, 0)
        return spec["duration"]
    try:
        return float(segment.get("duration_s", 6) or 0)
    except (TypeError, ValueError) as exc:
        raise CompileError("duration_s must be a number of seconds") from exc


def _join_prompt(global_prompt, segment_prompt):
    """The global prompt in front of the segment's own.

    Two lines rather than a comma splice: the global prompt is a standing
    description of the piece and the segment's is what happens in this shot, and
    running them together as one sentence reads as one clause qualifying the
    other. The only `@handles` with meaning in the global prompt are the
    reference pool's: citing one there injects the asset into every segment
    (see `cited_pool`), so `_substitute` finds it attached wherever the join
    lands. A segment-asset handle stays what it always was — a name that means
    a different file in every card, and prose to this pass.
    """
    parts = [p for p in (global_prompt.strip(), str(segment_prompt or "").strip()) if p]
    return "\n".join(parts)


def merge_loras(global_entries, segment_entries):
    """The timeline's LoRAs plus a segment's own, as one stack.

    Global first, then the segment's, so a turbo LoRA meant for the whole piece
    is patched before anything a single shot adds. A segment naming a LoRA the
    timeline already carries replaces it rather than stacking a second copy of
    the same weights at two strengths — the more specific entry is the one the
    user was editing when they set it.

    Trigger words follow the entries, because `collect_triggers` walks whatever
    `active_loras` returns and this is what it will be handed.
    """
    segment_entries = list(segment_entries or [])
    named = {e.get("name") for e in segment_entries if isinstance(e, dict)}
    kept = [e for e in (global_entries or [])
            if isinstance(e, dict) and e.get("name") not in named]
    return kept + segment_entries


def timeline_pool(data):
    """The timeline's own reference pool, validated: assets any segment may cite.

    Attached once, on the timeline, and injected into exactly the segments
    whose text cites the asset's handle. Cited per segment, a character sheet
    rides into shots 2 and 5 and no other; cited in the *global prompt*, the
    join carries the citation into every segment, which is the attach-once,
    applies-everywhere gesture. Injection stays cite-gated rather than
    unconditional because an uncited reference is not free: it forces the
    segment onto the Ref2VA checkpoint (refusing any keyframe segment
    outright), costs packed-sequence rows through every sampling step, and
    would put the whole pool into every segment's cache key.

    Only references: a keyframe is a fact about one segment's opening or
    closing frame, so a pool entry claiming a frame role is a mistake, not a
    feature to resolve.
    """
    # A lone generation's `assets` are its own keyframes and references, not a
    # pool — lifted first so an old blob reaching here through the refine route
    # is refused for nothing.
    raw = as_piece(data).get("assets")
    if not raw:
        return []
    pool = _parse_assets(raw)
    for asset in pool:
        if asset.role != "reference":
            raise CompileError(
                f"@{asset.handle}: a timeline-level asset is a reference any "
                f"segment can cite — a {asset.role.replace('_', ' ')} belongs "
                f"to one segment, so attach it there"
            )
    return pool


def timeline_cast(data):
    """The piece's cast, validated for shape. Empty where nobody declared one.

    Piece-level for the same reason the pool is: Anna is Anna in shot 1 and in
    shot 9, and a cast held per card would be nine unrelated Annas. What is per
    card is which of them walk on — a shot carries the subjects its own text
    cites, and `<Subject N>` is numbered off that.
    """
    try:
        return subjects.parse(as_piece(data).get("subjects"), piece_family(data))
    except subjects.SubjectError as exc:
        raise CompileError(str(exc)) from exc


def cited_pool(pool, request, extra_texts=(), cast=()):
    """Which pool assets this segment's text cites, in pool order.

    The texts scanned are exactly the ones `compile_request` will substitute:
    the prompt (or the refined body standing in for it — both, since the
    toggle can flip after queueing was planned), the refined reference
    sections, and the two audio fields. A citation anywhere in them is what
    carries the asset into this segment's generation — and since the chained
    prompt already holds the global prompt joined in front, a citation *there*
    is a citation in every segment, which is the whole "attach once, applies
    everywhere" gesture. `extra_texts` is for callers whose request does not
    carry those global fields yet (one pass joins them later).
    """
    if not pool:
        return []
    texts = _cited_texts(request, extra_texts)
    found = set()
    for text in texts:
        found.update(HANDLE_RE.findall(text))
    # A subject citation is a citation of every file behind it: writing `@anna`
    # is the whole gesture, and it would be a strange one that made you name them
    # photographs beside them. Only the files a subject is *made of* — the clip
    # somebody is replaced in comes along too, because the replacement is stated
    # against it.
    pattern = subjects.citation_re(cast)
    if pattern is not None:
        named = set()
        for text in texts:
            named.update(pattern.findall(text))
        for subject in cast:
            if subject.handle in named:
                # Minus the plates whose word the prose does not say: a member
                # with a sheet per costume brings the one the sentence dressed
                # them in. See `subjects.asleep`.
                found.update(h for h in subject.files
                             if h not in subjects.asleep(subject, texts))
                # `update`, not `add`: this is a list of clips now, and adding
                # the tuple itself put an object in a set of handles that
                # matched nothing — so a subject standing in for somebody across
                # two clips carried neither of them into the segment, and the
                # generation was refused for a file the citation should have
                # brought with it.
                found.update(subject.replaces)
    return [asset for asset in pool if asset.handle in found]


def _cited_texts(request, extra_texts=()):
    """Every text of a request a citation counts in — see `cited_pool`."""
    texts = [str(request.get("prompt") or ""),
             str(request.get("soundscape") or ""),
             str(request.get("music") or "")]
    texts.extend(str(text or "") for text in extra_texts)
    refined = request.get("refined")
    if isinstance(refined, dict) and refined.get("enabled") is not False:
        texts.append(str(refined.get("body") or ""))
        sections = refined.get("sections")
        if isinstance(sections, dict):
            texts.extend(str(text or "") for text in sections.values())
    return texts


def cast_loras(cast, request, extra_texts=()):
    """The LoRAs the members this segment cites wear, in cast order.

    A LoRA hung on a person goes on with them: patched onto the shots their
    name is written into and no other, with its trigger words in front of
    those shots' prompts. Read off the same texts a citation of their pictures
    is read off, so the two cannot disagree about which shots they are in.
    Merged into the shot's stack by the caller — between the piece's and the
    shot's own, so a shot that names the same file at another strength is the
    more specific entry and wins, the rule `merge_loras` already applies.

    Here at request-building time rather than in `compile_request`, because
    the segment node patches straight off `request["loras"]` and the request
    is its cache key: the stack has to be whole before either reads it.
    """
    if not cast:
        return []
    texts = _cited_texts(request, extra_texts)
    return [dict(entry) for subject in subjects.cited(cast, texts)
            for entry in subject.loras]


def _inject_pool(pool, request, extra_texts=(), cast=()):
    """The cited pool assets, merged in front of the segment's own list.

    In front, so a reference shared by several segments keeps the low ordinals
    and the same `<Picture N>` wherever the citing sets agree. A segment whose
    own list already uses a cited handle keeps its own — the more specific
    entry is the one the user was editing, the same rule `merge_loras` applies
    to a shadowed name.
    """
    cited = cited_pool(pool, request, extra_texts, cast)
    if not cited:
        return request.get("assets")
    own = list(request.get("assets") or [])
    named = {item.get("handle") for item in own if isinstance(item, dict)}
    inject = [_asset_dict(asset) for asset in cited if asset.handle not in named]
    return inject + own if inject else own


# The fields a piece owns and a shot does not — the whole of the old
# creator/timeline split, written down as a list. A lone generation kept all of
# these inline because it had nowhere else to keep them; a piece holds them once
# and every shot on the strip is held to them. Mirrors `state.PIECE_FIELDS`.
# `models_spare` and `sampling_spare` are the odd ones out and are here for one
# reason: they are fields of the piece, so a v1 blob being lifted must carry
# them up with the rest. They are the weights and the sampler row this piece has
# for the families it is *not* on — the node's memory, so switching
# architectures does not mean re-picking six files and re-dialling a row each
# way — and nothing on this side ever reads either.
PIECE_FIELDS = ("family", "aspect", "aspect_source", "short_edge", "upscale",
                "sample_edge", "refine_denoise", "refine_upscaler", "refine_steps",
                "face", "models",
                "models_spare", "upscale_models", "turbo",
                "output_prefix", "subjects", "sampling", "sampling_spare")

# What only a lone generation ever carried at the top level. Used to tell a
# version-1 `creator_data` blob from a fresh node's "{}" — which is an empty
# piece and must not become a shot nobody wrote.
_LONE_SHOT_KEYS = ("prompt", "assets", "loras", "duration_s", "checkpoint",
                   "refined", "soundscape", "music")


def as_piece(data):
    """A version-1 `creator_data` blob, read as the one-shot piece it always was.

    Every workflow saved while the Creator and the Timeline were two nodes holds
    one of these, so this is not a migration that runs once — it runs on every
    load of every one of those workflows, for good. It is the exact inverse of
    the split `PIECE_FIELDS` names and nothing else: those fields move up, and
    what is left is the shot.

    Idempotent. A blob that already has a strip is returned unchanged, so the
    entry points below can each ask without anyone having to track who asked
    first. A v2 blob always writes `segments` (possibly empty), which is what
    makes the absence of that key a reliable answer rather than a guess.

    Three placements are the whole of the care needed here:

    - `prompt` goes to the shot, never to the piece. A piece's prompt is the
      standing description every shot inherits, and promoting one shot's text to
      it would change what a *second* shot generates the moment one is added.
    - `assets` goes to the shot too. At piece level the key means the reference
      pool — reference role only, cited by handle — and a keyframe cannot live
      there; `timeline_pool` refuses one outright.
    - `models` is emitted even when the blob carried none, so a lifted creator
      goes on routing the way it ran. The empty piece routes to Ref2VA by
      preference, and a blob that rendered on `auto` must not quietly change
      weights by being opened.
    """
    if not isinstance(data, dict) or isinstance(data.get("segments"), list):
        return data
    if data.get("version") != 1 and not any(key in data for key in _LONE_SHOT_KEYS):
        return data

    shot = dict(data)
    shot.pop("version", None)
    piece = {"version": 2, "prompt": "", "models": {}}
    for field in PIECE_FIELDS:
        if field in shot:
            piece[field] = shot.pop(field)
    piece["segments"] = [shot]
    return piece


def _refmod_space(family):
    """The latent space a family reads saved references in, or None."""
    return (registry.REFMOD.get(family) or {}).get("space")


def piece_family(data):
    """Which family renders this piece.

    A piece names its family the way it names its canvas — one field, at piece
    level, because the segments are concatenated at the end and cannot come out
    of two architectures any more than they can come out two sizes.

    Absent means H3, and permanently: every workflow saved before a second video
    family existed is a piece with no `family` key, and opening one must not
    change what it renders with. Anything unrecognised reads as the default
    too — a blob naming a family this install does not have is a blob to render,
    not a queue to refuse, and the alternative is a hand-edit or a downgrade
    turning into a crash at graph time.
    """
    named = as_piece(data).get("family") if isinstance(data, dict) else None
    return named if named in registry.video_families() else registry.DEFAULT_VIDEO


def rules_of(data):
    """The canvas and duration arithmetic a piece renders under.

    Every piece-level helper below asks this rather than taking a `rules`
    argument, because a piece already says which family it is — the argument
    only exists on `compile_request` and `compile_segment`, whose `data` is one
    generation's request and carries no family of its own.
    """
    return registry.RULES[piece_family(data)]


def timeline_segments(data):
    """The segment list off a timeline blob, validated. Shared by both render modes.

    `MAX_SEGMENTS` is only the corrupt-blob bound — a card is not a unit of work,
    so how long the queue runs is `MAX_TIMELINE_FRAMES`' question and is asked in
    `timeline_payloads`. This one exists so that a garbage list is refused before
    anything walks it.
    """
    if not isinstance(data, dict):
        raise CompileError("timeline_data must be a JSON object")

    segments = as_piece(data).get("segments")
    if not isinstance(segments, list) or not segments:
        # The state a new node opens in, and the only moment it is wrong is
        # this one — the strip starts empty because a piece may begin with a
        # written shot or with footage, and neither is a default worth putting
        # a card there for. See `state.emptyTimeline`.
        raise CompileError(
            "this timeline has nothing on it — add a segment, or cut in a clip")
    if len(segments) > MAX_SEGMENTS:
        raise CompileError(f"at most {MAX_SEGMENTS} segments ({len(segments)} given)")
    for index, segment in enumerate(segments):
        if not isinstance(segment, dict):
            raise CompileError(f"segment {index + 1} is not a JSON object")
    return segments


def _continue_source(raw, index):
    """`continue_from` off a segment dict -> a 0-based source index, or None.

    None means "the previous segment" — the default seam, and what anything
    unusable quietly becomes. Only a source strictly before the previous
    segment is worth recording: naming the previous one is saying nothing.
    """
    try:
        number = int(raw)
    except (TypeError, ValueError):
        return None
    return number - 1 if 1 <= number < index else None


def storyboard_policy(data):
    """What the piece shows each shot of the shots before it — one of
    `STORYBOARD_MODES`, or None for nothing. Absent means nothing, so a blob
    written before the sheet existed renders as it did."""
    mode = as_piece(data).get("storyboard")
    if mode in (None, "", False):
        return None
    if mode not in STORYBOARD_MODES:
        raise CompileError(
            f"unknown storyboard setting {mode!r} — one of "
            f"{', '.join(STORYBOARD_MODES)}, or nothing")
    return mode


def storyboard_wording(data):
    """How firmly the piece's storyboard holds, and what it says carries over.

    -> `{"hold": ..., "carries": ...}`, each only where the piece set it. The
    hold is one of `STORYBOARD_HOLDS`, absent for the first; the line is the
    piece's own, on one line and with no closing full stop (the prompt adds
    one), absent when blank. Read off the piece whether or not the storyboard
    is on: it is a setting of the sheet, and turning the sheet off and on again
    should not lose it."""
    piece = as_piece(data)
    out = {}
    hold = piece.get("storyboard_hold")
    if hold not in (None, "", STORYBOARD_HOLDS[0]):
        if hold not in STORYBOARD_HOLDS:
            raise CompileError(
                f"unknown storyboard hold {hold!r} — one of "
                f"{', '.join(STORYBOARD_HOLDS)}")
        out["hold"] = hold
    carries = piece.get("storyboard_carries")
    if carries not in (None, ""):
        if not isinstance(carries, str):
            raise CompileError("the storyboard's line about what carries over "
                               "must be text")
        carries = " ".join(carries.split()).rstrip(" .")
        if len(carries) > STORYBOARD_CARRIES_MAX:
            raise CompileError(
                f"the storyboard's line about what carries over is "
                f"{len(carries)} characters — keep it to "
                f"{STORYBOARD_CARRIES_MAX}")
        if carries:
            out["carries"] = carries
    return out


def _storyboard_cards(segment, index):
    """A card's own answer about the storyboard, off its `storyboard` key.

    -> None to inherit the piece's setting, `[]` for none, or the 0-based
    indices of the cards it names, in strip order. Only cards *before* it are
    worth keeping: a number pointing at itself or past it is a leftover from
    reordering, read the way a stale `continue_from` is.
    """
    raw = segment.get("storyboard")
    if raw is None:
        return None
    if raw is False:
        return []
    if not isinstance(raw, list):
        raise CompileError(
            f"segment {index + 1}: storyboard must be false or a list of "
            f"segment numbers")
    cards = []
    for item in raw:
        try:
            number = int(item)
        except (TypeError, ValueError) as exc:
            raise CompileError(
                f"segment {index + 1}: storyboard names must be segment "
                f"numbers") from exc
        if 1 <= number <= index and number - 1 not in cards:
            cards.append(number - 1)
    return sorted(cards)


def _storyboard_indices(data, segments, start):
    """Which cards the run opening at `start` is shown, as 0-based strip
    indices in order, resolved from the card's own key or the piece's setting.
    Nothing on the first card, and nothing on a clip — footage is played, not
    generated, so there is nothing for a sheet to condition."""
    head = segments[start]
    if not start or is_clip(head):
        return []
    # A family without the sheet renders as though the switch were off — a
    # piece moved across families keeps its blob, and the setting is a leftover
    # there rather than a mistake. The frontend draws no switch on it.
    if not registry.STORYBOARD.get(piece_family(data)):
        return []
    own = _storyboard_cards(head, start)
    if own is not None:
        return own
    policy = storyboard_policy(data)
    if policy == "previous":
        return [start - 1]
    if policy == "all":
        return list(range(start))
    return []


def storyboard_cells(seconds, cells=STORYBOARD_CELLS):
    """How many of a sheet's cells each source gets, in order -> a list as
    long as `seconds`, or as long as `cells` when there are more sources
    than that.

    Proportional to how long each source plays, by largest remainder, and
    never zero: a two-second insert between two long shots is still a shot the
    sheet should show. With more sources than cells the most recent ones are
    kept — continuity is about what the eye just saw, and a sheet of the first
    nine shots of a twelve-shot piece would say nothing about the three the
    new shot follows.

    Mirrored in `state.js` (`storyboardCells`) so the popover's diagram draws
    the sheet the render will make; `tests/test_storyboard_mirror.py` holds
    the two to each other.
    """
    seconds = [max(0.0, float(value)) for value in seconds][-cells:]
    if not seconds:
        return []
    count = len(seconds)
    spare = cells - count
    total = sum(seconds)
    if spare <= 0 or total <= 0:
        return [1] * count
    shares = [value / total * spare for value in seconds]
    counts = [1 + int(share) for share in shares]
    for index in sorted(range(count), key=lambda i: shares[i] - int(shares[i]),
                        reverse=True)[:cells - sum(counts)]:
        counts[index] += 1
    return counts


def _run_seconds(segments, run):
    """How long a pass plays, as its cards add up."""
    start, end = run
    return sum(_duration_seconds(segments[index]) for index in range(start, end))


def timeline_payloads(data, image_size_lookup=None):
    """`timeline_data` dict -> one self-contained payload per segment, in play order.

    A payload is everything one segment needs and nothing the others do: a
    single-generation request with the global prompt already folded in, whether
    it starts from an earlier segment's last frame (the previous one unless the
    seam names another), and the canvas the whole timeline is held to.

    Splitting before compiling is what makes the cache useful. The segments run
    as separate nodes and a node's cache key is its inputs, so handing each one
    the whole timeline would mean editing the last shot re-generated all of them.
    A payload only changes when its own segment does.
    """
    # Rebound rather than lifted piecemeal: everything below reads the piece —
    # the global prompt, the pool, the canvas — and a half-lifted blob would
    # read a lone generation's keyframes as a reference pool.
    data = as_piece(data)
    segments = timeline_segments(data)
    global_prompt = str(data.get("prompt") or "")
    pool = timeline_pool(data)
    cast = timeline_cast(data)
    # A pool handle written in the global prompt is a citation in *every*
    # segment — the join puts it in front of each one, and `_inject_pool` reads
    # the joined prompt. That is the attach-once gesture: a character sheet
    # cited globally rides into the whole strip without a per-segment mention,
    # keyframe segments included, whose frames ride as pinned guides on Ref2VA.
    runs = timeline_runs(data, segments)

    # The work bound, asked here because this is the one function both node paths
    # go through and because it is answerable off the blob alone — before a
    # loader is built, let alone a sampler run. Frames rather than cards or
    # passes: see `MAX_TIMELINE_MINUTES`.
    rules = rules_of(data)
    frames = timeline_frames(data, segments, runs)
    if frames > max_timeline_frames(rules):
        raise CompileError(
            f"this timeline runs to "
            f"{canvas.seconds_for_frames(frames, rules) / 60:.1f} minutes "
            f"({frames} frames) and one node will not queue more than "
            f"{MAX_TIMELINE_MINUTES} — shorten it, or split the piece "
            f"across two Timeline nodes"
        )

    # The re-detail pass hands every generated pass back at twice the canvas,
    # and supplied footage is spliced at the size it already is — it is never
    # decoded, which is the whole reason a clip costs nothing to carry. So a
    # strip with both in it would reach the muxer as parts that do not match
    # (`mux.reel_geometry`), and the honest place to say so is here, off the
    # blob, rather than after the last pass has sampled.
    if str(data.get("upscale") or "") == "redetail" \
            and any(is_clip(segment) for segment in segments):
        raise CompileError(
            "this piece is set to finish through ReDetail, which re-renders "
            "every pass at twice the canvas — and the strip has supplied "
            "footage on it, which is spliced in at the size it already is. "
            "Take the clip off the strip, or set the upscale pill back to a "
            "pass this family makes on its own."
        )

    payloads = []
    # Which payload each segment ends up in, so a seam naming an earlier segment
    # can be pointed at the generation that actually produces its frames. A
    # segment merged into a pass has no decoded frames of its own — the pass
    # does — so a seam reaching into the middle of one lands on the pass.
    payload_of = {}

    for position, (start, end) in enumerate(runs):
        head = segments[start]
        for index in range(start, end):
            payload_of[index] = position

        if is_clip(head):
            # Nothing to compile: a clip carries no prompt, no references and
            # no checkpoint, so its payload is the file and the window, and the
            # graph splices it. The seam keys below are read the same way they
            # are for a generation — what happens at the cut in front of a card
            # is a fact about the cut, not about how the card is made.
            payloads.append({"clip": clip_spec(head, start)})
        elif end - start > 1:
            payloads.append(group_payload(data, start, end))
        else:
            payloads.append({"request": _chained_request(
                data, head, pool, global_prompt, cast)})

        payload = payloads[-1]

        # `prompt_override` replaces the composed prompt verbatim, and the
        # segment node reads it off the *payload* — so it has to be lifted out
        # of the request that carries it. It describes one generation, which is
        # why only a pass of one segment can have one: in a merged run the
        # description is assembled from several shots and an override on one of
        # them would silently discard the others.
        #
        # A hand-written blob is the only thing that carries one now — the
        # refiner's editable rewrite is the same escape hatch with a UI on it —
        # but it carried one on the Creator node before that node and this path
        # became the same path, and it is honoured here so that it still does.
        if "request" in payload:
            override = payload["request"].pop("prompt_override", None)
            if override:
                payload["prompt_override"] = override

        # Segment 1 has nothing in front of it, so the flags are ignored there
        # rather than rejected: they are leftovers from reordering, not a
        # mistake worth refusing a whole timeline over. Read off the run's first
        # segment, which is the one the seam is actually in front of — the flags
        # on a merged segment describe a seam that no longer exists.
        # A clip is not conditioned on anything, so the seam in front of it
        # cannot be a continuation *into* it — what those switches mean on a
        # clip card is the seam running the other way (the shot before it ends
        # on the clip's first frame), which is read separately below.
        live = start > 0 and not is_clip(head)
        payload["continue"] = live and bool(head.get("continue"))
        # Independent of the picture: a hard cut whose music keeps playing is
        # an ordinary thing to want, and so is a match cut that resets the
        # sound. Two switches on the seam rather than one with three states.
        payload["continue_audio"] = live and bool(head.get("continue_audio"))
        # A clip that plays no sound has none to carry over, so the shot after
        # it starts its own. Whether a file has any is the UI's probe to say.
        if payload["continue_audio"]:
            source = _continue_source(head.get("continue_from"), start)
            donor = segments[start - 1 if source is None else source]
            if is_clip(donor) and (donor.get("sound") is False or donor.get("has_audio") is False):
                payload["continue_audio"] = False

        # Which earlier segment the seam inherits from — 1-based in the segment
        # data because that is the number on the card, a payload index here
        # because that is what the emitter joins on. Absent means the previous
        # payload, which is also what a stale source falls back to: like the
        # flags above, that is a leftover from reordering rather than a mistake
        # worth refusing a whole timeline over.
        if payload["continue"] or payload["continue_audio"]:
            source = _continue_source(head.get("continue_from"), start)
            if source is not None and payload_of[source] != position - 1:
                payload["continue_from"] = payload_of[source]
        # The seam's width. Validated in compile_request, where the frame count
        # is known; only carried when it says something — absent means the
        # classic single-frame seam, like the other seam keys.
        if payload["continue"]:
            try:
                feather = int(head.get("feather") or 1)
            except (TypeError, ValueError) as exc:
                raise CompileError(f"segment {start + 1}: feather must be a "
                                   f"number of frames") from exc
            if feather > 1:
                payload["feather"] = feather
                # Only alongside a blend, because that is the only place it
                # says anything — see `Compiled.feather_pin`.
                if head.get("feather_pin"):
                    payload["feather_pin"] = True
            # The restore rides the seam the same way: validated where the
            # value is read, carried only when it is on.
            restore = seam_restore_denoise(head.get("seam_restore"))
            if restore:
                payload["seam_restore"] = restore
            # The keystone is the machine's (`settings.keystone`); a seam
            # can only opt out of it. Carried only when it does, so every
            # other seam's payload — and cache key — is what it was.
            if head.get("keystone") is False:
                payload["keystone"] = False
        # The motion fix is the card's own switch rather than the seam's, read
        # off the run's first segment like the rest; carried only when it is
        # on, so a strip without it keeps every cache key it had. Never on
        # footage: nothing sampled a clip.
        if not is_clip(head) and head.get("motion_fix"):
            payload["motion_fix"] = True

        # The storyboard: which earlier passes this one is shown, and how many
        # of the sheet's cells each fills. Resolved through `payload_of` the
        # way a seam's source is — a card merged into a pass has no frames of
        # its own, the pass does — and written as payload positions, which is
        # what the emitter reads frames by. Only where there is one, so a
        # strip without it keeps every cache key it had.
        if "request" in payload:
            sources = []
            for index in _storyboard_indices(data, segments, start):
                where = payload_of[index]
                if where < position and where not in sources:
                    sources.append(where)
            if sources:
                counts = storyboard_cells(
                    [_run_seconds(segments, runs[where]) for where in sources])
                payload["storyboard"] = {
                    "cells": [[where, count] for where, count
                              in zip(sources[-len(counts):], counts)],
                    # Only where the piece loosened it or wrote its own line,
                    # so a sheet on the defaults keeps the cache key it had.
                    **storyboard_wording(data)}

    _stamp_sound(data, segments, runs, payloads, rules, frames)

    # One pass over the whole strip has nothing to be concatenated with, so
    # there is nothing to hold to one geometry and a start frame sets the aspect
    # adaptively exactly as it does in a lone generation. Everything else is
    # joined frame by frame at the end, which is only defined if every payload
    # came out the same size.
    if len(payloads) == 1 and runs[0][1] - runs[0][0] > 1:
        return payloads

    _stamp_clip_seams(segments, runs, payloads)

    spec = _timeline_canvas(data, segments, payloads, image_size_lookup)
    delivered = output_canvas(data, spec)
    for payload in payloads:
        payload["canvas"] = dict(spec)
        if "clip" in payload:
            # What the clip is conformed to on the way into the file: the size
            # the generated passes *deliver*, which past a two-pass render is
            # not the size they sample at. Written onto the payload rather than
            # worked out in the graph, so the segment's cache key moves when
            # the canvas does.
            payload["clip"]["width"], payload["clip"]["height"] = delivered
    return payloads


def _stamp_sound(data, segments, runs, payloads, rules, total_frames):
    """The lane's blocks, cut up and written onto the passes they cover.

    Each payload is handed only its own stretch, on its own clock, and that is
    deliberate rather than incidental: a payload string is the segment node's
    cache key, so a lane written this way means moving a cue over shot five
    re-runs shot five and nothing else. Handing every pass the whole lane would
    make one drag invalidate the entire strip.

    A clip is played, not sampled, so there is no latent to fix part of — what
    a supplied track does over supplied footage is a mix, and the muxer does
    that (`mux._write_clip`). The blocks reach it on the clip's own spec as
    `mix`, in the same shape and on the same clock, so a cue dragged over a
    clip re-runs that clip's reel node — which decodes nothing — and no pass.
    They used to be dropped here on the strength of a comment saying the muxer
    read the lane itself, which it never did (issue #47).
    """
    lane = sound.parse(data.get("sound"), rules, total_frames)
    if not lane:
        return
    windows = timeline_windows(data, segments, runs)
    for payload, window in zip(payloads, windows):
        blocks = sound.for_window(lane, window, rules)
        if not blocks:
            continue
        if "clip" in payload or window.clip:
            payload["clip"]["mix"] = _block_dicts(blocks, rules)
        else:
            payload["sound"] = _block_dicts(blocks, rules)


def _block_dicts(blocks, rules):
    """Lane blocks -> the dicts a payload carries, on the pass's own clock."""
    return [
        {"filename": block.filename, "at": block.at,
         "frames": block.frames, "in_s": round(block.in_s, 6),
         # The window's real duration, resolved here rather than left for the
         # tensor half to divide out again: this is the side that knows the
         # piece's frame rate, and two answers to one question can differ in
         # the last decimal and cut a file a sample short of where it was
         # dragged.
         "seconds": round(block.seconds(rules), 6)}
        for block in blocks
    ]


def _stamp_clip_seams(segments, runs, payloads):
    """The seam in front of a clip, written onto the pass *behind* it.

    Every other seam is a fact about the card it sits in front of: that card is
    generated, and the seam says what it starts from. A clip is not generated,
    so a seam in front of one can only act the other way — the shot before it
    ends on the clip's opening frame, and runs into the cut instead of arriving
    at a still.

    The switches live on the clip card all the same, because that is where the
    seam is: the strip draws it there, and moving the clip moves it. What
    changes is which payload they land on. Only the pass immediately in front
    counts — `continue_from` is meaningless here, since what a generation can
    end on is decided while it is being sampled and not afterwards.
    """
    for position, (start, _end) in enumerate(runs):
        head = segments[start]
        if not position or not is_clip(head):
            continue
        before = payloads[position - 1]
        if "clip" in before:
            # Clip into clip: two files played end to end, with nothing being
            # generated on either side to condition. The switches say nothing
            # here rather than being an error — reordering leaves them behind
            # exactly as it leaves the ordinary seam flags behind.
            continue
        if head.get("continue"):
            before["ends_on"] = True
            width = int(head.get("feather") or 1)
            if width > 1:
                before["ends_feather"] = width
                if head.get("feather_pin"):
                    before["ends_feather_pin"] = True
        if head.get("continue_audio"):
            before["ends_on_audio"] = True


def _timeline_canvas(data, segments, payloads, image_size_lookup):
    """The one geometry every pass is held to, and where it comes from.

    Three sources, in order, and the order is the whole of the decision:

    1. **The first pass's own answer.** A lone generation takes its aspect from
       its keyframe if it has one, and payload 1 is compiled exactly as a lone
       generation would be. Unchanged, and it is what every timeline without
       supplied footage still does.
    2. **The first supplied clip.** Footage is a fact — it was shot at the size
       it was shot at, and cropping it to a pill's preference throws away
       picture that cannot be got back. A ratio pill is a preference, so the
       clip outranks it. The scale is still the slider's: generated video stops
       at 896 and is off-distribution past 768, so a 1080p source is played at
       the render's size and the card says so.
    3. **The ratio pill**, which is what a strip of prompts has always used.

    A clip is only consulted for its *aspect*; `canvas_from_image` is the same
    call a keyframe goes through, so the clamp and the area cap are the ones
    that already exist. `from_image` stays False when a clip decided it —
    nothing in this generation is being matched to a still, and `encode.py`
    reads that flag to decide whether a keyframe may be stretched onto the
    canvas or has to be cover-cropped into it.

    `aspect_source` outranks the order entirely — it is the user naming the
    source instead of accepting the rule: `"pill"` forces the preset, and
    `{card, handle}` names any card's attached picture (`{card}` alone for a
    clip card, `{handle}` alone for a pool reference).
    """
    source = data.get("aspect_source")
    if source == "pill":
        return _pill_canvas(data)
    if isinstance(source, str) and source not in ("", "auto"):
        # A hand-written blob's shorthand for the first card's asset — the
        # same reading the frontend's parse gives it.
        source = {"card": 1, "handle": source}
    if isinstance(source, dict):
        return _source_canvas(data, segments, source, image_size_lookup)

    if is_clip(segments[0]):
        # Payload 1 is footage: there is nothing to compile, and the clip is
        # the piece's own framing whether or not a later one disagrees.
        source = payloads[0]["clip"]
        return _clip_canvas(
            data, (source.get("source_width"), source.get("source_height")))

    try:
        first = compile_request(payloads[0]["request"], image_size_lookup,
                                family=piece_family(data))
    except CompileError as exc:
        raise CompileError(f"segment 1: {exc}") from exc
    if not first.ratio_from_image:
        supplied = clip_size(segments)
        if supplied:
            return _clip_canvas(data, supplied)
    return {
        "width": first.width, "height": first.height, "ratio": first.ratio,
        "label": first.ratio_label, "from_image": first.ratio_from_image,
        "clamped": first.ratio_clamped,
    }


def _sampling_edge(data):
    """The short edge the first pass actually samples at, for this piece.

    The same answer `compile_request` reaches: the first-pass edge only when
    a second pass is going to refine up from it ("two_pass" under the slider)
    or the re-detail pass doubles it; the slider's own edge otherwise. A
    pinned canvas resolved at the first-pass edge regardless was right only
    under two passes — under "direct" there is no refine to carry a 768
    first part up to an 864 slider, and a strip whose first part was footage
    or a held take came out with its later parts one size smaller (#15).
    """
    rules = rules_of(data)
    short_edge = data.get("short_edge", rules.native_short_edge)
    mode_raw = str(data.get("upscale") or UPSCALE_MODES[0])
    first_edge = first_pass_edge(data.get("sample_edge"), short_edge, rules)
    two_pass = (first_edge < short_edge and mode_raw == "two_pass"
                and registry.REFINES[piece_family(data)])
    return first_edge if two_pass or mode_raw == "redetail" else short_edge


def _clip_canvas(data, size):
    """The canvas a supplied clip's own dimensions give.

    The spec every payload is pinned to is the canvas the *first* pass samples
    at, so this resolves against `_sampling_edge` exactly as `compile_request`
    does — otherwise a two-pass timeline would pin its refine target as its
    sampling size. `output_canvas` is what the finished frames come out at.

    Falls back to the ratio pill when the blob never recorded the clip's
    dimensions — a hand-written card, where guessing would be worse than the
    ratio the user can see on the bar.
    """
    width, height = size
    if not width or not height:
        return _pill_canvas(data)
    rules = rules_of(data)
    resolved_w, resolved_h, ratio, clamped = canvas.canvas_from_image(
        width, height, _sampling_edge(data), rules)
    return {"width": resolved_w, "height": resolved_h, "ratio": ratio,
            "label": canvas.describe_ratio(ratio, rules), "from_image": False,
            "clamped": clamped}


def _pill_canvas(data):
    """The ratio pill resolved at the first pass's own edge — what a timeline
    with nothing better to consult is held to, and what `aspect_source: "pill"`
    holds it to on purpose."""
    rules = rules_of(data)
    label = data.get("aspect", "16:9")
    if label not in rules.aspects:
        raise CompileError(f"unknown aspect ratio {label!r}")
    ratio = rules.aspects[label]
    resolved_w, resolved_h = canvas.resolve_canvas(ratio, _sampling_edge(data), rules)
    return {"width": resolved_w, "height": resolved_h, "ratio": ratio,
            "label": label, "from_image": False, "clamped": False}


def _source_canvas(data, segments, source, image_size_lookup):
    """The canvas the piece's chosen aspect source gives.

    The source names a picture the piece already holds — a card's attached
    frame or reference, a clip card's footage, or a pool reference — and the
    canvas adapts to that picture's own dimensions exactly as the auto rule
    adapts to a keyframe. `from_image` is True only when the choice lands on
    what payload 1's own anchor already is, because that is the one case where
    a keyframe and the canvas are the same shape and stretching is honest.
    """
    handle = source.get("handle")
    try:
        card = int(source.get("card") or 0)
    except (TypeError, ValueError) as exc:
        raise CompileError(f"aspect source names no card: {source!r}") from exc

    if not card:
        pooled = next((a for a in timeline_pool(data) if a.handle == handle), None)
        if pooled is None:
            raise CompileError(f"aspect source @{handle} is not in the reference pool")
        if pooled.kind == "audio" or (pooled.kind == "video" and pooled.track == "sound"):
            raise CompileError(f"@{handle} has no picture to take an aspect ratio from")
        return _sized_canvas(data, image_size_lookup, pooled.filename,
                             framing.to_dict(pooled.crop) if pooled.crop else None)

    # By the number on the strip rather than by position: a render that holds
    # cards back (`rendered_piece`) is a shorter list whose cards carry their
    # strip number as `card_no`, and the donor is whichever card wears it. A
    # strip nothing is held from has no `card_no` and the two agree.
    segment = next((one for index, one in enumerate(segments)
                    if int(one.get("card_no") or index + 1) == card), None)
    if segment is None:
        if any(one.get("card_no") for one in segments):
            raise CompileError(
                f"aspect source names card {card}, which is held out of this "
                f"render with no take to play — put it back in, or pick another "
                f"picture to take the aspect from")
        raise CompileError(
            f"aspect source names card {card}, but the strip has {len(segments)}")
    if is_clip(segment):
        spec = clip_spec(segment, card - 1)
        return _clip_canvas(data, (spec.get("source_width"), spec.get("source_height")))

    item = next((a for a in (segment.get("assets") or [])
                 if isinstance(a, dict) and a.get("handle") == handle), None)
    if item is None:
        raise CompileError(f"aspect source @{handle} is not attached to card {card}")
    if item.get("kind") == "audio" or (item.get("kind") == "video"
                                       and item.get("track") == "sound"):
        raise CompileError(f"@{handle} has no picture to take an aspect ratio from")
    resolved = _sized_canvas(data, image_size_lookup, item.get("filename"), item.get("crop"))
    if card == 1 and item.get("role") in ("first_frame", "last_frame"):
        anchor = next((a.get("handle") for role in ("first_frame", "last_frame")
                       for a in (segment.get("assets") or [])
                       if isinstance(a, dict) and a.get("role") == role), None)
        resolved["from_image"] = handle == anchor
    return resolved


def _sized_canvas(data, image_size_lookup, filename, crop=None):
    """`_clip_canvas`'s arithmetic for a file whose size the backend reads
    itself rather than trusts from the blob. `crop` is the asset's framing
    blob: the canvas follows the window, not the file."""
    if image_size_lookup is None:
        return _pill_canvas(data)
    try:
        framed = framing.parse(crop, filename)
    except framing.CropError as exc:
        raise CompileError(str(exc)) from exc
    return _clip_canvas(data, framing.size(image_size_lookup(filename), framed))


def output_canvas(data, spec):
    """(width, height) the finished frames come out at.

    The pinned spec is the sampling canvas, and a two-pass render refines up
    from it — so what a generated pass *delivers* is the ratio at the slider's
    own edge. A supplied clip is conformed to that rather than to the sampling
    size, because what it has to match is the frames it is played beside. With
    one pass the two are the same number and this is the identity.
    """
    rules = rules_of(data)
    return canvas.resolve_canvas(
        spec["ratio"], data.get("short_edge", rules.native_short_edge), rules)


def _chained_request(data, segment, pool, global_prompt, cast=()):
    """One unmerged segment's request: everything it needs and nothing the
    others do. Split out of `timeline_payloads` when a payload stopped being one
    segment, and unchanged otherwise — a segment in no pass compiles to exactly
    the bytes it did before merging existed, which is what keeps its node a
    cache hit."""
    request = dict(segment)
    # Lifted out of the request and onto the payload: they are facts about
    # the seam in front of this segment, not about the generation. `merge` goes
    # with them — it is the statement that there is no seam here at all, and it
    # was answered before this function was reached.
    request.pop("continue", None)
    request.pop("continue_audio", None)
    request.pop("continue_from", None)
    request.pop("feather", None)
    request.pop("feather_pin", None)
    request.pop("seam_restore", None)
    request.pop("keystone", None)
    request.pop("motion_fix", None)
    request.pop("merge", None)
    request.pop("storyboard", None)
    # ...and the bookkeeping the strip keeps about a card, which describes what
    # has been *done* with the generation rather than what it is. This request
    # is the segment node's cache key, so anything left in it here is a
    # re-encode of conditioning that did not change:
    #
    # - `seed` goes to the sampler and never to the encoder. `render.emit` holds
    #   it in a lookup beside the payloads for exactly this reason, and said so;
    #   copied in off the segment, it undid that and made re-rolling a card
    #   re-encode it.
    # - `take` is the film the card already has. A card that has rendered once
    #   describes the same generation it did before it rendered.
    # - `hold` is whether the card is in this render at all, which it plainly
    #   is by the time anything is compiling it.
    # - `card_no` is the number on the strip, written by `rendered_piece` so
    #   errors and announcements can name the card. It only exists on a render
    #   that holds something back, so leaving it in meant every card of a
    #   part-render missed the cache the whole render had just filled.
    # - `card_id` is persistent UI ownership for queued takes, not a model
    #   input. Assigning/recovering an identity must not re-encode a shot.
    # - `lock` is the reel's promise to keep a take whatever changes around
    #   it. A locked card is held, so it only reaches here when it is shot on
    #   purpose, and locking or unlocking it must not cost a re-encode.
    for key in ("seed", "take", "hold", "lock", "card_no", "card_id"):
        request.pop(key, None)
    # The staging reaches the model twice, and as neither of these keys: as the
    # guide asset the bench derived from it, and as its words, joined onto the
    # shot's own prose here. The marks themselves are nothing a model reads.
    request.pop("set", None)
    request.pop("staging", None)
    request["prompt"] = _join_prompt(global_prompt, _with_staging(segment, segment.get("prompt")))
    # A shot-scoped rewrite gets the same join: it stands in for the
    # segment's own sentence, not for the piece, so the global prompt goes
    # in front of it here exactly as it goes in front of typed text — which
    # is what keeps the timeline's global box a live input after refining.
    # An unmarked rewrite absorbed the join when it was written and is left
    # whole; see `refined_scope`.
    if refined_scope(segment) == "shot":
        request["refined"] = {**segment["refined"],
                              "body": _join_prompt(global_prompt,
                                                   _with_staging(segment, segment["refined"].get("body")))}
    request["aspect"] = data.get("aspect", "16:9")
    request["short_edge"] = data.get("short_edge", rules_of(data).native_short_edge)
    # The two-pass choice travels with the canvas it is a property of.
    for key in ("upscale", "sample_edge", "refine_denoise", "refine_upscaler",
                "refine_steps"):
        request.pop(key, None)
        if key in data:
            request[key] = data[key]
    # The face pass is the piece's, resolved here against this card's own
    # switch — so what reaches the segment node is the answer rather than the
    # question, and a shot that turned it off carries no key at all and keeps
    # the cache entry it had before the feature existed.
    request.pop("face", None)
    face = face_for(data, segment)
    if face:
        request["face"] = face
    # The soundscape and the score are properties of the piece, not of one
    # shot — a cut is not where the room tone changes. A segment may still
    # say its own; an empty one inherits rather than clearing.
    for key in ("soundscape", "music"):
        request[key] = str(segment.get(key) or data.get(key) or "")
    # The piece's stack, then what the members this shot cites wear, then the
    # shot's own — after every text above is final, since the middle one is
    # read off them. A piece whose cast wears nothing compiles to the bytes it
    # did before, so its segment nodes stay cache hits.
    request["loras"] = merge_loras(
        merge_loras(data.get("loras"), cast_loras(cast, request)),
        segment.get("loras"))
    # The tail length is the timeline's — one seam sounding different from
    # the next is not a thing anyone tunes per cut.
    request["audio_tail_s"] = data.get("audio_tail_s", DEFAULT_AUDIO_TAIL_S)
    # The piece's own references, where this segment cites them — its own
    # text, or the global prompt riding in front of it. After every text
    # field above is final, so the scan reads exactly what will be
    # substituted; a segment citing none is byte-identical to one compiled
    # before the pool existed, which is what keeps its cache key still.
    merged_assets = _inject_pool(pool, request, cast=cast)
    if merged_assets is not request.get("assets"):
        request["assets"] = merged_assets
    # The cast rides along whole and `compile_request` cuts it down to the
    # subjects this segment cites — the same division of labour the pool has,
    # and for the same reason: the citation scan wants the text after every
    # join above is final. Written only where there is a cast at all, so a piece
    # without one compiles to the bytes it did before the feature existed and
    # its segment nodes stay cache hits.
    if cast:
        request["subjects"] = [_subject_dict(s) for s in cast]
    # Nothing here resolves a cutout any more: a cut-out reference is a file the
    # picker already wrote (`creator/plate.py`), so what reaches the segment node
    # is the picture itself rather than an instruction to make one.
    return request


# ---- one pass ---------------------------------------------------------------


def _asset_dict(asset):
    """`Asset` -> the blob shape `_parse_assets` reads. The inverse of parsing.

    Only what differs from the default is written, so the merged request looks
    like something a user could have typed and diffs cleanly against a segment's
    own list.
    """
    out = {"handle": asset.handle, "kind": asset.kind, "role": asset.role,
           "filename": asset.filename}
    if asset.track:
        out["track"] = asset.track
    # Video parsing defaults to max, unlike images. Omitting an explicit match
    # here changes both the reference canvas and the memory cost after a merge
    # or pool injection. Keep existing max serialization/cache keys unchanged.
    if asset.kind == "video" or asset.ref_size != "match":
        out["ref_size"] = asset.ref_size
    if asset.trim:
        out["trim"] = {"start": asset.trim[0], "end": asset.trim[1]}
    if asset.crop:
        out["crop"] = framing.to_dict(asset.crop)
    if asset.takes != "full":
        out["takes"] = asset.takes
    # The fields `_parse_assets` reads that used to be lost here: a plate's
    # panels — the handles the merged prompt cites — a guide's tracing op, which
    # is what routes a matte to the inpaint branch, and the cut-out flag. Each
    # was parsed on a card and silently absent from the merged pass (issue #47).
    if asset.cut:
        out["cut"] = True
    if asset.op:
        out["op"] = asset.op
    if asset.strength is not None:
        out["strength"] = asset.strength
    if asset.panels:
        out["panels"] = [_panel_dict(panel) for panel in asset.panels]
    # Pool injection and one-pass merging parse this again. Dropping the map
    # silently re-encodes the picture instead of using its saved conditioning.
    if asset.mods:
        out["mods"] = dict(asset.mods)
    return out


def _panel_dict(panel):
    """`Asset` (a panel) -> the blob shape `_parse_panels` reads."""
    out = {"handle": panel.handle, "filename": panel.filename}
    if panel.takes != "full":
        out["takes"] = panel.takes
    if panel.cut:
        out["cut"] = True
    if panel.rect:
        out["rect"] = list(panel.rect)
    if panel.crop:
        out["crop"] = framing.to_dict(panel.crop)
    return out


def _renamed(subject, rename):
    """A subject whose file handles are the ones the merged asset list uses."""
    if not rename:
        return subject
    pick = lambda h: rename.get(h, h) if h else h
    return subjects.Subject(
        handle=subject.handle,
        sources=[pick(h) for h in subject.sources],
        takes=subject.takes,
        description=subject.description,
        motion=[pick(h) for h in subject.motion],
        voice=pick(subject.voice),
        notes={pick(h): text for h, text in subject.notes.items()},
        triggers={pick(h): words for h, words in subject.triggers.items()},
        features=subject.features,
        seeded=subject.seeded,
        replaces=[pick(h) for h in subject.replaces],
        replaces_what=subject.replaces_what,
        marker=subject.marker,
        loras=subject.loras,
        wears=subject.wears,
        send=subject.send,
    )


def _subject_dict(subject):
    """`Subject` -> the blob shape `subjects.parse` reads. The inverse of
    parsing, and like `_asset_dict` it writes only what differs from the
    default."""
    out = {"handle": subject.handle, "from": list(subject.sources)}
    if subject.takes != "person":
        out["takes"] = subject.takes
    # What they are, feature by feature — the rows the card holds. This is the
    # blob `compile_request` re-parses, so a feature missing here is a feature
    # the prompt never sees: it was left out, and every subject compiled through
    # a segment or a merged pass reached the model as a bare `from` list with
    # the general claim its `takes` word makes and nothing anybody had typed.
    # `seeded` rides with them, because an empty list means two different things
    # without it. See `subjects.Subject`.
    if subject.features:
        out["features"] = [
            {"is": f.text, **({"instead": f.instead} if f.instead else {}),
             **({"attr": f.attr} if f.attr else {})}
            for f in subject.features]
    if subject.seeded:
        out["seeded"] = True
    # A list, always, where there is one at all: `subjects.parse` still reads
    # the scalar a blob written before somebody could stand in for two clips
    # carries, but nothing writes one any more.
    if subject.replaces:
        out["replaces"] = list(subject.replaces)
    if subject.motion:
        out["motion"] = list(subject.motion)
    if subject.notes:
        out["notes"] = dict(subject.notes)
    if subject.triggers:
        out["triggers"] = {h: ", ".join(words) for h, words in subject.triggers.items()}
    # The wardrobe whole, by family, so the family this segment renders on
    # picks its own row again when the request is re-parsed — and every other
    # family's row survives the round trip.
    if subject.wears:
        out["wears"] = {family: {**({"send": row["send"]} if row.get("send") else {}),
                                 **({"loras": [dict(e) for e in row["loras"]]} if row.get("loras") else {})}
                        for family, row in subject.wears.items()}
    for key, value in (("description", subject.description),
                       ("voice", subject.voice),
                       ("replaces_what", subject.replaces_what),
                       ("relationship", subject.marker)):
        if value:
            out[key] = value
    return out


def _agree(values, what, blank=""):
    """The one value the shots agree on, or an error naming the disagreement.

    One pass has one of each of these. A shot setting its own is a deliberate
    override in a chained timeline and simply has nowhere to go here, so it is
    refused rather than quietly resolved in favour of whichever shot came first.
    """
    distinct = [v for v in dict.fromkeys(values) if v and v != blank]
    if len(distinct) > 1:
        raise CompileError(
            f"the shots disagree about {what} ({', '.join(map(str, distinct))}) — "
            f"one pass has only one, so it has to be the same across the timeline"
        )
    return distinct[0] if distinct else blank


def _asset_identity(asset):
    """What a reference means, without its card-local spelling.

    A sheet's ordered panel metadata and a picture's saved renditions are part
    of its meaning, not just its filename. Aliases can deduplicate; different
    cuts, layouts, roles or conditioning inputs cannot.
    """
    return (asset.kind, asset.role, asset.filename, asset.track, asset.ref_size,
            asset.trim, asset.crop, asset.takes, asset.cut, asset.op, asset.rect,
            tuple(_asset_identity(panel) for panel in asset.panels),
            tuple(sorted(asset.mods.items())))


def group_payload(data, start=0, end=None):
    """`timeline_data` + a run of segments -> one payload generating all of them.

    The segments in the run stop being renders of their own and become the shots
    of one Context-IR description. What that costs is everything a single pass
    can only have one of, and each of those is resolved here rather than
    deferred:

    - **One reference pool.** Handles are allocated per segment, so `img-1`
      means a different file in each of them. Every segment's attachments are
      merged — same file, role, trim and panel interpretation is the same reference:
      a face cited in shot 1 and again in shot 4 is one `<Picture N>` — and each
      shot's prompt is rewritten onto the merged handles before the labels are
      assigned. There is no second labelling scheme; `compile_request` does it.
    - **One keyframe pair.** A start frame opens the pass and an end frame closes
      it, so they belong to its first and last shot and nowhere else.
    - **One LoRA stack, one checkpoint, one soundscape.** Folded and checked for
      agreement rather than per shot.

    Each of those is now a question about the pass rather than about the whole
    timeline, which is the point of runs shorter than the strip: a pass of
    reference shots and a pass of keyframe shots are two generations and may
    disagree about all of it, where one pass over the same six shots could not.

    The seam flags are ignored here, not refused: they describe the seam in
    front of the run, which is `timeline_payloads`' business — and inside a run
    there are no seams at all, which is what merging means.
    """
    segments = timeline_segments(data)
    group = segments[start:len(segments) if end is None else end]
    if not group:
        raise CompileError("a pass needs at least one segment")
    # Absolute card numbers throughout: every refusal below names a segment the
    # user can go and look at, and "shot 2 of pass 3" is not a thing on screen.
    first_number = start + 1
    last_number = start + len(group)
    global_prompt = str(data.get("prompt") or "").strip()
    pool = timeline_pool(data)
    pool_identities = {asset.handle: _asset_identity(asset) for asset in pool}
    cast = timeline_cast(data)
    # A card's own assets are renamed onto the merged list, so a subject built
    # out of one has to be renamed with them. Accumulated across the shots and
    # first-appearance-wins, which is the same rule the merged list itself
    # follows — and a pool asset keeps its handle, so a cast attached where a
    # cast belongs passes through untouched.
    cast_rename = {}
    # The global prompt opens the pass's first shot and the global audio fields
    # are merged into its one request, so a pool citation in any of them is that
    # shot's to carry — the merge below then owns it for the whole pass.
    global_texts = (global_prompt,
                    str(data.get("soundscape") or ""),
                    str(data.get("music") or ""))

    assets = []          # the merged reference list, in first-appearance order
    position_of = {}     # dedup key -> index into `assets`
    counters = {}        # kind -> how many merged handles of it exist
    # Owners and panels share one namespace when the request is parsed again.
    # Reserve the pool up front: a reference first cited in a later shot must
    # not collide with a local owner or panel allocated by an earlier shot.
    reserved = {handle for asset in pool
                for handle in (asset.handle, *(p.handle for p in asset.panels))}
    used = reserved | {subject.handle for subject in cast}
    claimed = set()
    cast_handles = {subject.handle for subject in cast}

    def allocate(kind, preferred=None, pooled=False):
        # A pool entry may claim its reservation, but a shot-local override of
        # that entry is a second reference if its content/metadata differs.
        if preferred and preferred not in (claimed if pooled else used):
            used.add(preferred)
            claimed.add(preferred)
            return preferred
        while True:
            counters[kind] = counters.get(kind, 0) + 1
            handle = f"{_HANDLE_PREFIX[kind]}-{counters[kind]}"
            if handle not in used:
                used.add(handle)
                claimed.add(handle)
                return handle

    def merged_asset(asset):
        identity = _asset_identity(asset)
        # A local override has the pool's spelling, not its identity. Letting it
        # claim the reserved name would silently redirect unchanged global prose.
        pooled = pool_identities.get(asset.handle) == identity
        conflict = cast_handles.intersection(
            [asset.handle, *(panel.handle for panel in asset.panels)])
        if conflict:
            handle = sorted(conflict)[0]
            raise CompileError(f"@{handle} is both a subject and an attached file — "
                               "one @ must mean one thing; rename one of them")
        key = (asset.handle if pooled else None, identity)
        position = position_of.get(key)
        if position is None:
            position = position_of[key] = len(assets)
            handle = allocate(asset.kind, asset.handle if pooled else None, pooled)
            assets.append(replace(
                asset, handle=handle,
                panels=tuple(replace(panel, handle=allocate(panel.kind, panel.handle, pooled))
                             for panel in asset.panels)))
        return assets[position]

    shots = []           # (cut time in seconds, text) per shot
    audio_fields = {key: [str(data.get(key) or "")] for key in ("soundscape", "music")}
    at = 0.0
    stack = data.get("loras")
    piece_aspect_source = data.get("aspect_source")
    # "pill" and a pool handle survive the merge as they are — a pool asset
    # keeps its handle (see the rename note below); a card's asset is renamed,
    # and the loop translates it as it goes.
    merged_aspect_source = (
        "pill" if piece_aspect_source == "pill"
        else piece_aspect_source.get("handle")
        if (isinstance(piece_aspect_source, dict)
            and not piece_aspect_source.get("card"))
        else None)

    for number, segment in enumerate(group, start=first_number):
        try:
            # A cited pool reference joins this shot exactly as it joins a
            # chained segment — the global texts count as the pass's first
            # shot's, since that is the shot the join lands on. The merge below
            # dedups on the handle, so a sheet cited in shots 1 and 4 lands in
            # the pool once and takes one <Picture N> — which is the point of
            # citing it twice.
            parsed = _parse_assets(_inject_pool(
                pool, segment, extra_texts=global_texts if number == first_number else (),
                cast=cast))
        except CompileError as exc:
            raise CompileError(f"shot {number}: {exc}") from exc

        if number == first_number:
            # Normally _inject_pool already supplies these in pool order. Only
            # seed an original that the first card shadows: the unrenamed global
            # description must still mean that original, even if every card has
            # its own override. Ordinary payload ordering/cache keys stay put.
            for asset in cited_pool(pool, {}, extra_texts=global_texts, cast=cast):
                if not any(a.handle == asset.handle and _asset_identity(a) == _asset_identity(asset)
                           for a in parsed):
                    merged_asset(asset)
                    for handle in (asset.handle, *(panel.handle for panel in asset.panels)):
                        cast_rename.setdefault(handle, handle)

        rename = {}
        for asset in parsed:
            if asset.role == "first_frame" and number != first_number:
                raise CompileError(
                    f"shot {number} has a start frame, but the pass it is in opens on "
                    f"shot {first_number} — a start frame is the first frame a "
                    f"generation makes, so it can only be that shot's. Split the pass "
                    f"in front of shot {number} to give it one of its own."
                )
            if asset.role == "last_frame" and number != last_number:
                raise CompileError(
                    f"shot {number} has an end frame, but the pass it is in ends on "
                    f"shot {last_number} — an end frame is the last frame a generation "
                    f"makes, so it can only be that shot's. Split the pass after shot "
                    f"{number} to give it one of its own."
                )
            target_asset = merged_asset(asset)
            rename[asset.handle] = target_asset.handle
            cast_rename.setdefault(asset.handle, target_asset.handle)
            # Also map aliases on a deduplicated sheet: retaining only its first
            # owner's name leaves later shots citing panels that were discarded.
            for source, target in zip(asset.panels, target_asset.panels):
                rename[source.handle] = target.handle
                cast_rename.setdefault(source.handle, target.handle)
            # The piece's chosen aspect source, carried through the merge: the
            # request below is a single generation, so `{card, handle}` has to
            # become the handle the asset wears after renaming.
            if (isinstance(piece_aspect_source, dict)
                    and int(piece_aspect_source.get("card") or 0) == number
                    and piece_aspect_source.get("handle") == asset.handle):
                merged_aspect_source = target_asset.handle

        # A refined shot replaces the typed one here rather than downstream,
        # because the merged request is a single generation and `compile_request`
        # would otherwise see one `refined` blob standing for the whole strip.
        written = refined_body(segment)

        # One pass, single-pass substitution: a rename map applied in two passes
        # could turn this shot's img-1 into img-2 and then that into img-3.
        text = HANDLE_RE.sub(
            lambda m: "@" + rename.get(m.group(1), m.group(1)),
            _with_staging(segment, written or str(segment.get("prompt") or "")),
        ).strip()
        # Audio prose can cite these same references. Compare/join it only
        # after the shot's aliases have been mapped to the merged namespace.
        for key, values in audio_fields.items():
            values.append(HANDLE_RE.sub(
                lambda m: "@" + rename.get(m.group(1), m.group(1)),
                str(segment.get(key) or "")))
        # The standing description of the piece opens the description, which is
        # where the guide puts the style and the initial composition — in front
        # of typed text, and in front of a shot-scoped rewrite, which stands in
        # for the shot alone. Only a rewrite from before the scope marker
        # existed absorbed the global itself and is not given it a second time;
        # see `refined_scope`. A terminator is added when the user left none,
        # because without one the two clauses run together into a sentence
        # neither of them is.
        if number == first_number and global_prompt and (not written
                                                         or refined_scope(segment) == "shot"):
            joiner = "" if global_prompt[-1] in ".!?,;:—" else "."
            text = f"{global_prompt}{joiner} {text}".strip()
        shots.append((at, text))
        at += float(segment.get("duration_s", 6) or 0)

        stack = merge_loras(
            merge_loras(stack, cast_loras(
                cast, segment,
                extra_texts=global_texts if number == first_number else ())),
            segment.get("loras"))

    # How the shots of one pass become one description, which is the family's —
    # see `Grammar.join_shots`. The same grammar that composes the finished
    # prompt, so a family cannot join its shots one way and be described the
    # other.
    family_grammar = grammar.of(piece_family(data))
    try:
        body = family_grammar.join_shots(shots)
    except ValueError as exc:
        raise CompileError(str(exc)) from exc

    request = {
        "prompt": body,
        "assets": [_asset_dict(a) for a in assets],
        "loras": stack,
        # The whole clip is one generation, so there is one duration and it snaps
        # to the 17n+5 grid once, at the end — not per shot.
        "duration_s": at,
        "aspect": data.get("aspect", "16:9"),
        **({"aspect_source": merged_aspect_source} if merged_aspect_source else {}),
        "short_edge": data.get("short_edge", rules_of(data).native_short_edge),
        # The two-pass choice is the timeline's, like the canvas it belongs to.
        **{key: data[key] for key in ("upscale", "sample_edge", "refine_denoise",
                                      "refine_upscaler", "refine_steps") if key in data},
        # The unblended sound seam's tail is the timeline's setting, the same
        # one `_chained_request` writes; a merged pass used to fall back to the
        # default on its own seam (issue #47).
        "audio_tail_s": data.get("audio_tail_s", DEFAULT_AUDIO_TAIL_S),
    }
    for key in ("soundscape", "music"):
        request[key] = _agree(audio_fields[key], key)
    # One pass is one face pass. The cards in a merged run are a single
    # generation, so a card that turned it off inside one is asking for
    # something a pass cannot do — refused by name here rather than resolved in
    # favour of whichever card came first, exactly like the checkpoint pin below.
    faces = [face_for(data, segment) for segment in group]
    _agree([face_label(face) for face in faces], "the face pass")
    if faces[0]:
        request["face"] = faces[0]
    # Screens ride on a pass of one card as they would on the card. Over several
    # merged cards they would have to follow the shot list's own cuts, one
    # screen to each card's stretch of the clip, and nothing says which card a
    # stretch belongs to until after it is decoded — so that is refused by name
    # rather than guessed.
    if any(segment.get("screens") for segment in group):
        if len(group) > 1:
            raise CompileError(
                f"cards {first_number}-{last_number} are merged into one pass, and "
                f"screens on a merged pass are not supported — take the screens "
                f"off, or split the cards into passes of their own")
        request["screens"] = group[0]["screens"]
    # One pass is one reference pool, so the reference form's analysis sections
    # describe the whole clip and are the timeline's rather than a shot's. Only
    # the sections: the body is the assembled shot list above.
    #
    # Only when the pass *is* the timeline. The refiner writes one set of
    # sections for a one-pass strip and has no way yet to write one per pass, so
    # a partially merged timeline would otherwise put the same reference
    # analysis into passes it does not describe.
    sections = (refined_sections(data, family_grammar)
                if len(group) == len(segments) else None)
    if sections:
        request["refined"] = {"sections": sections}
    # One pass is one generation, so it carries the whole cast and
    # `compile_request` cuts it down to whoever the assembled description cites.
    if cast:
        request["subjects"] = [_subject_dict(_renamed(s, cast_rename)) for s in cast]
    pin = _agree([s.get("checkpoint") for s in group], "the checkpoint", blank="auto")
    if pin != "auto":
        request["checkpoint"] = pin

    # `shots` is counted off the finished description rather than taken as the
    # number of cards, because a card may number several shots of its own. The
    # end frame is reached by the last of them, whichever card wrote it.
    #
    # No canvas and no seam flags: both are facts about this pass's place among
    # the others, which is `timeline_payloads`' to say. A pass compiled alone —
    # `compile_single` — is the whole timeline and has neither.
    # How many shots this pass holds — the family's count, since only a family
    # that numbers its shots has anything in the text to count. Only H3 reads
    # the number (the end frame is reached by the last shot, and
    # `contextir.instruction` says which); it rides on the payload either way so
    # the pass can describe itself.
    return {"request": request,
            "shots": family_grammar.count_shots(body, len(group)),
            "continue": False, "continue_audio": False}


def single_payload(data):
    """`timeline_data` -> one payload, the whole timeline as a single generation.

    The one-pass case of `group_payload`, kept under its own name because that
    is what a timeline with no merged run in it and `render: "single"` still
    means to every caller that only ever wanted all of it.
    """
    return group_payload(data)


def compile_segment(payload, image_size_lookup=None, family=registry.DEFAULT_VIDEO):
    """One payload from `timeline_payloads` or `single_payload` -> `Compiled`.

    `family` is not read off the payload, because it is not in one: a payload is
    one generation's request and its place in the strip, and which architecture
    renders it is the *piece's* answer. The two callers that have a piece in hand
    — the render loop, through `Family.compile`, and each family's own segment
    node — supply it; everything else is compiling for H3 and says so by
    default.
    """
    spec = payload.get("canvas")
    return compile_request(
        payload["request"], image_size_lookup, family=family,
        continues=bool(payload.get("continue")),
        continues_audio=bool(payload.get("continue_audio")),
        carries_sound=bool(payload.get("sound")),
        shots=int(payload.get("shots", 1)),
        feather=int(payload.get("feather", 1)),
        feather_pin=bool(payload.get("feather_pin")),
        seam_restore=payload.get("seam_restore", 0.0),
        motion_fix=bool(payload.get("motion_fix")),
        # The seam on this pass's *far* side, stamped on by `timeline_payloads`
        # when the pass after it is supplied footage.
        ends_on=bool(payload.get("ends_on")),
        ends_on_audio=bool(payload.get("ends_on_audio")),
        ends_feather=int(payload.get("ends_feather", 1)),
        ends_feather_pin=bool(payload.get("ends_feather_pin")),
        any_pictures=bool(payload.get("any_pictures")),
        # Stamped on by `timeline_payloads` with the cells it is made of, and
        # with how firmly it holds where the piece said.
        storyboard=payload.get("storyboard") if (payload.get("storyboard") or {}).get("cells") else None,
        canvas_spec=CanvasSpec(**spec) if spec else None)


def compile_single(data, image_size_lookup=None):
    """`timeline_data` -> the one `Compiled` a one-pass render generates."""
    return compile_segment(single_payload(data), image_size_lookup,
                           family=piece_family(data))


def compile_timeline(data, image_size_lookup=None):
    """`timeline_data` dict -> one `Compiled` per segment, in play order.

    Each segment is a whole generation, as capable as a lone Creator node —
    same references, same LoRAs, same checkpoint routing. Only three things are
    the timeline's rather than the segment's: the prompt every segment inherits,
    the canvas they must all share to be concatenable at the end, and whether a
    segment starts from the previous one's last frame.
    """
    compiled = []
    for index, payload in enumerate(timeline_payloads(data, image_size_lookup)):
        try:
            compiled.append(compile_segment(payload, image_size_lookup,
                                            family=piece_family(data)))
        except CompileError as exc:
            raise CompileError(f"segment {index + 1}: {exc}") from exc
    return compiled
