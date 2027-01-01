"""What MAGI-2 is, before anything of MAGI-2's is imported.

See `families/h3/declare.py` for why this is its own module.
"""

from ... import canvas

ID = "magi2"
LABEL = "MAGI-2 (experimental)"

ORDER = 3

PRODUCES = frozenset({"video"})

OUTPUT_STEM = "MAGI2"

STILL_ARCH = None

# Plain prose. See `grammar.py`.
PROMPT_PIPELINE = "plain"

# One transformer and no routing, so a LoRA claims nothing. The files go through
# the pack's own node rather than through `lora.apply`.
LORA_STACK = "core"

DURATION_HEAD = None
ROUTED = ()

# No second pass: a size above the native edge is sampled in one go.
REFINES = False

SEGMENT_NODE = "ContinuityMAGI2Segment"

REFERENCE_NODE = "ContinuityMAGI2Reference"


def padding(opens, closes):
    """`(lead, tail)`: frames a latent decodes to around the ones asked for.

    The pack makes them and its own decoder drops them; ours is core's, so the
    reel does. On the 4n+3 grid: two near-still frames at the end as a rule. With
    an end picture, the picture's own latent frame and the blend into it. With an
    end picture and no start picture, six more at the front, where the model
    would otherwise show the end picture too.

    Worked out from the pack's documented frame rule, 2.9.8. What it really adds
    is `tests/test_magi2_contract.py`'s to check, where the pack is installed.
    MAGI2-VERIFY: that suite, once, on the real install.
    """
    if not closes:
        return 0, 2
    return (0, 6) if opens else (6, 4)


# - The latent holds 4L-3 frames and two of those are padding, which leaves
#   4L-5: a 4n+3 grid. Off it the pack adds more than `padding` says.
# - 25 fps, fixed. The model was made for 12.5 as well, which needs fractional
#   rates in code every family shares.
# - `native_max_pixels` is 512*512*16/9 rounded up, and not 896*512: with that,
#   `resolve_canvas` gives 896x512 at 512 and exactly 1280x720 at 720.
# - `trained_*` is the range offered here, 1 to 30 s on the grid. Nobody has
#   published a training range; past 30 s the pack reports coloured stains.
RULES = canvas.Rules(
    multiple=16,
    fps=25,
    fps_fixed=True,
    native_short_edge=512,
    native_max_pixels=466034,
    min_short_edge=352,
    max_short_edge=720,
    min_ratio=9 / 21,
    max_ratio=21 / 9,
    aspects={
        "16:9": 16 / 9,
        "21:9": 21 / 9,
        "3:2": 3 / 2,
        "4:3": 4 / 3,
        "5:4": 5 / 4,
        "1:1": 1.0,
        "4:5": 4 / 5,
        "3:4": 3 / 4,
        "2:3": 2 / 3,
        "9:16": 9 / 16,
        "9:21": 9 / 21,
    },
    frame_step=4,
    frame_offset=3,
    trained_min_frames=23,
    trained_max_frames=747,
    min_seconds=1,
    max_seconds=30,
    feathers=False,
)
