"""One registry for every family, whatever it produces.

A family declares what it renders — H3 produces video *and* still, Krea 2 and
Ideogram 4 are still-only — and this is the one place that knows they exist.
Callers name a family instead of importing its modules: the PreStage resolves
its arch pill here, the video nodes take their `Family` singleton here, and the
manifest route lists what this lists. One registry rather than one per kind,
because "which families exist" is one question and H3 answers it twice.

**Discovered, not written down.** This module used to carry six tables keyed by
family id — what each produces, how its prose reaches its encoder, which LoRA
stack it takes, whether it can pick a shot's length, what it routes between —
and `canvas.py` carried a seventh with the frame grids. Every value in them was
a fact its family already knew, and a new family meant seven edits to two files
it does not live in before its own package would run. Each family carries them
in a `declare.py` of its own now, and this walks the package for them: a family
becomes real by being a directory with a declaration in it.

`declare.py` is deliberately the one module of a family that imports nothing
heavy, which is what makes the walk affordable. `compile.py` has to know which
checkpoints a piece routes between before a loader exists, and importing a
family's `render.py` to find out would pull in the sampler.

Everything else resolves lazily, for the same reason: the video half of H3 pulls
in ComfyUI at import time and the pure suites load family modules without a
server to boot.
"""

import importlib
import os
import pkgutil

from .. import outputs

# The directory this module sits in — `families/`, whose subpackages are the
# families. `__path__` would be the package's, and this is a module inside it.
_HERE = os.path.dirname(os.path.abspath(__file__))


def _declarations():
    """Every family's declaration, in the order anything listing them shows.

    A subpackage of `families/` **is** a family, and one without a `declare.py`
    is a mistake worth naming rather than a directory to skip quietly. Plain
    modules beside them (`base.py`, `row.py`, `manifest.py`, this one) are not
    packages and are not candidates.

    Ordered by each family's own `ORDER`, ties broken by id so the list is
    stable whatever the filesystem hands back.
    """
    found = []
    for entry in pkgutil.iter_modules([_HERE]):
        if not entry.ispkg:
            continue
        try:
            module = importlib.import_module(f".{entry.name}.declare", __package__)
        except ModuleNotFoundError as exc:
            raise ImportError(
                f"families/{entry.name}/ is a family package with no "
                f"declare.py — every family declares what it is before any of "
                f"it is imported. See families/h3/declare.py."
            ) from exc
        found.append(module)
    return tuple(sorted(found, key=lambda m: (m.ORDER, m.ID)))


DECLARED = _declarations()

# Every family, in the order anything listing them shows them — the video
# families first, since that is the order the family pill offers.
FAMILIES = tuple(module.ID for module in DECLARED)

# The declaration of one family, by id.
DECLARATION = {module.ID: module for module in DECLARED}

# What each family renders. The manifest serves this; the split between the
# video loop and the still flow dispatches on it.
PRODUCES = {module.ID: module.PRODUCES for module in DECLARED}

# How a family's prose reaches its text encoder, as one word. Descriptive now
# rather than load-bearing: `compile.py` used to branch on it, and asks the
# family's grammar instead (`families/grammar.py`), so this is what the manifest
# tells the UI about the family rather than what decides the prompt.
PROMPT_PIPELINE = {module.ID: module.PROMPT_PIPELINE for module in DECLARED}

# How a family's LoRAs reach its transformer. A file that has nothing to do with
# the weights it is pointed at is the user's mistake and is reported as one:
# `lora.apply` raises when a stack places nothing at all rather than rendering as
# though it had.
LORA_STACK = {module.ID: module.LORA_STACK for module in DECLARED}

# Which families can be asked to pick a shot's own length, and the weight slot
# that does it. `None` where the family has no answer at all.
DURATION_HEAD = {module.ID: module.DURATION_HEAD for module in DECLARED}

# The checkpoints each family routes a generation between. The manifests'
# `routed` flags are the same answer served to the frontend, and
# `tests/test_families.py` holds the two together.
ROUTED = {module.ID: tuple(module.ROUTED) for module in DECLARED}

# What a cut-out reference is composited onto, per family, as one grey level, and
# whether a piece cuts them out unless it says otherwise. See `creator/cutout.py`
# for what a cutout is and `compile.cutout_piece` for what "unless it says
# otherwise" means.
#
# `getattr` with a default here rather than a bare attribute, which is the one
# place these tables differ from the six above: a reference is a thing a *video*
# request attaches, and the still families compile through `compile_image.py`,
# which has no reference pool to cut anything out of. Asking them to declare a
# backdrop for a pass they cannot run would be a field with no reader. The
# fallbacks are the neutral answer — no cutout, mid grey if one ever happened.
REF_BACKDROP = {module.ID: getattr(module, "REF_BACKDROP", 0.5)
                for module in DECLARED}
CUTOUT_DEFAULT = {module.ID: bool(getattr(module, "CUTOUT_DEFAULT", False))
                  for module in DECLARED}

# Whether a shot may be shown a storyboard of the shots before it. A default
# for the same reason the two above have one: it is a thing a *video* strip
# does, and the still families have no strip. See `h3/declare.py`.
STORYBOARD = {module.ID: bool(getattr(module, "STORYBOARD", False))
              for module in DECLARED}

# Whether a family has a second pass to refine up with. One that has none samples
# at the size the slider says, whatever a piece carried over from another family
# asks. Served as `capabilities.refine`, which `state.twoPass` reads.
REFINES = {module.ID: bool(getattr(module, "REFINES", True)) for module in DECLARED}

# How each family keeps a saved reference (`creator/refmod.py`): the latent
# space its mods are in and the maker's defaults, or None for a family whose
# references never pass through a VAE it could cache — Ideogram is an API,
# LTX 2.5 reads one composited sheet per card. Read by the make route to
# encode for a family, by the image compiler to hand a still family the
# rendition in its own space, and served to the frontend as
# `capabilities.refmod` so the cast ledger knows which families to offer.
REFMOD = {module.ID: getattr(module, "REFMOD", None) for module in DECLARED}

# Whose cast rows each family reads (`subjects.Subject.wears`): its own, unless
# it declares `CAST_AS` — a family that is another's weights under a second
# name, where a member's LoRAs and what they are sent are one answer and not
# two. MiniMax H3 Still is the one that does, and reads H3's.
CAST_AS = {module.ID: getattr(module, "CAST_AS", module.ID) for module in DECLARED}

# The families whose published weights drop an attached picture.
REFS_IGNORED = frozenset(module.ID for module in DECLARED
                         if getattr(module, "REFS_IGNORED", False))

# The families that follow a picture only through an edit LoRA or checkpoint.
REFS_BY_EDIT = frozenset(module.ID for module in DECLARED
                         if getattr(module, "REFS_BY_EDIT", False))

# What each family's files are called. The folder they land in is the family id
# and the tree is `outputs.py`'s; this is the stem every file in it is numbered
# off. See `h3/declare.py` for why it is declared rather than lowercased off ID.
OUTPUT_STEM = {module.ID: module.OUTPUT_STEM for module in DECLARED}

# The families that render nothing but stills, in the registry's order.
IMAGE_FAMILIES = tuple(module.ID for module in DECLARED
                       if module.PRODUCES == frozenset({"still"}))

# What the pre-stage blob's `arch` pill calls each still-capable family, in the
# order the pill offers them: the families that are *only* stills first, then
# the still branch of any family that also renders video. No family has one
# today — H3's was a video generation one latent frame of which was decoded,
# and MiniMax H3 Image replaced it — but the ordering stays for the next.
#
# "minimax" predates the family ids and is frozen in every saved blob, so that
# alias is permanent — the id it maps to is the family's own declaration
# (MiniMax H3 Image's now; it was H3's).
STILL_ARCHES = {
    module.STILL_ARCH: module.ID
    for module in sorted(DECLARED, key=lambda m: (len(m.PRODUCES), m.ORDER))
    if module.STILL_ARCH
}

# The canvas and duration arithmetic of every family that has any. A still-only
# family has no entry — there is no duration and no frame grid to have one for.
# `compile.rules_of` is what looks a piece's family up in it.
RULES = {module.ID: module.RULES for module in DECLARED if module.RULES}

# What a blob with no arch means: the pill's first entry.
DEFAULT_STILL_ARCH = "krea2"

# What a piece with no `family` means. Every workflow saved before the field
# existed is one, so like `STILL_ARCHES`' "minimax" alias this default is
# permanent: it is what "the video node" meant when there was only one answer.
DEFAULT_VIDEO = "h3"

# The family a cited picture is changed on when the still family has nothing on
# disk that edits and more than one family could: the chat's *Edits* choice before anybody
# has made it. A product choice, like the two above — Flux 2 Klein because it
# is the smaller of the two edit families and edits from pictures natively —
# and only a preference: `chat.pick_edit_family` takes the rail's own choice
# first, this second where it is ready, and whatever is ready otherwise.
DEFAULT_EDIT = "flux2klein"


def cast_family(family):
    """The family whose cast rows `family` reads — see `CAST_AS`. An id this
    install does not know is its own, as `subjects._parse_wears` keeps it."""
    return CAST_AS.get(family, family)


def refs_ignored(family):
    """Whether `family`'s published weights are known to drop an attached
    picture — `declare.REFS_IGNORED`, Ideogram 4.0's."""
    return family in REFS_IGNORED


def refs_followed(family, data, loras):
    """Whether this render's weights were trained to follow a picture: always on
    a family that reads them natively, and on one that needs an edit LoRA or
    checkpoint only where `data` (the still's blob) or `loras` (the entries that
    will be patched on) has one — the family's own `still.follows_refs`."""
    if family in REFS_IGNORED:
        return False
    if family not in REFS_BY_EDIT:
        return True
    module = importlib.import_module(f".{family}.still", __package__)
    return module.follows_refs(data, loras)


def rules(family):
    """The canvas rules of `family`, or None where it renders no video."""
    return RULES.get(family)


def video_families():
    """Every family that renders video, in the registry's order.

    What the piece's family pill may hold, and what `compile.piece_family`
    validates against — asked of the registry rather than written down, so a
    family becomes selectable by being registered.
    """
    return tuple(f for f in FAMILIES if "video" in PRODUCES.get(f, ()))


def still_families():
    """Every family that renders stills, in the registry's order.

    The still half of `video_families` above. `IMAGE_FAMILIES` is a narrower
    question — the families that render *nothing but* stills — and the two are
    not interchangeable: H3 files stills like everybody else and belongs in any
    list of where stills can land.
    """
    return tuple(f for f in FAMILIES if "still" in PRODUCES.get(f, ()))


def default_prefixes():
    """Where every family files what it makes, before anyone has said otherwise:
    `{"video": {family: prefix}, "still": {family: prefix}}`.

    What `settings.py` starts from and what the settings page draws a row per.
    Built from the registry rather than written down, which is the whole point
    of the stem being a declaration: a family gets its folder by existing.
    """
    return {
        "video": {f: outputs.default_video(f, OUTPUT_STEM[f])
                  for f in video_families()},
        "still": {f: outputs.default_image(f, OUTPUT_STEM[f])
                  for f in still_families()},
    }


def still(arch):
    """The still module answering for a pre-stage `arch`, or None.

    What comes back is the family's `still.py` — the uniform surface the
    PreStage drives: `compile_still(data, image_size_lookup)` and
    `emit_still(data, plan, sampling, unique_id)`.
    """
    family = STILL_ARCHES.get(arch)
    if family is None:
        return None
    return importlib.import_module(f".{family}.still", __package__)


def segment_nodes():
    """Every video family's segment node, for the pack's ComfyUI extension.

    Asked of the families rather than listed by the extension, which is what
    makes registering one the family's own business: a new package used to need
    a line in `creator_node.py` before its node existed at all — the last edit
    outside a family package that adding a family still required.

    Imported here and not at module scope, for the reason everything else in
    this module is lazy: a segment node pulls in ComfyUI and the pure suites
    load declarations without a server.
    """
    nodes = []
    for family in video_families():
        module = importlib.import_module(f".{family}.segment", __package__)
        nodes.extend(module.NODES)
    return nodes


def video(family=DEFAULT_VIDEO):
    """The video `Family` singleton (`families/base.py`) for `family`.

    Imported on demand because the video hooks pull in ComfyUI — asking for a
    family is asking for its whole render half.
    """
    if "video" not in PRODUCES.get(family, ()):
        raise KeyError(f"{family!r} renders no video")
    return importlib.import_module(f".{family}.render", __package__).FAMILY
