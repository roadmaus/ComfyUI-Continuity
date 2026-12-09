"""`Ideogram4Scheduler`'s sigmas in plain Python, for both Ideogram families.

Ideogram 4.0 and 4.6 sample on the same logit-normal schedule and differ only
in its numbers: 4.6 brought a third one, `alpha`, the weight of the
resolution term in the schedule's mean, and core's scheduler grew an optional
input for it whose default (0.5) is 4.0's. So the function lives here, beside
the family that had it first, with the same default, and `ideogram4.still`
re-exports it under its old name.

Mirrored from core's `nodes_ideogram4.ideogram4_sigmas` so the schedule can be
reasoned about (and tested) without a ComfyUI to import.
"""

import math
from statistics import NormalDist

# `Ideogram4Scheduler`'s logSNR clamp.
_LOGSNR_MIN = -15.0
_LOGSNR_MAX = 18.0
_NORMAL = NormalDist()

# Ideogram 4.0's resolution weight, and core's default for the input.
DEFAULT_ALPHA = 0.5


def sigmas(steps, width, height, mu, std, alpha=DEFAULT_ALPHA):
    """The descending sigmas `Ideogram4Scheduler` will hand the sampler.

    A logit-normal schedule whose mean carries a resolution term, which is why
    the same preset lands its steps somewhere else on a 2K canvas than on a 1K
    one. `alpha` is how much: 0.5 on 4.0, 0.25 on 4.6.
    """
    mean = mu + alpha * math.log((width * height) / (512 * 512))
    t_min = 1.0 / (1.0 + math.exp(0.5 * _LOGSNR_MAX))
    t_max = 1.0 / (1.0 + math.exp(0.5 * _LOGSNR_MIN))
    out = []
    for i in range(steps + 1):
        u = (steps - i) / steps
        # The quantile blows up at the ends; the clamp below is where both
        # infinities land anyway, so they are taken there directly.
        if u <= 0.0:
            t = t_max
        elif u >= 1.0:
            t = t_min
        else:
            t = 1.0 / (1.0 + math.exp(mean + std * _NORMAL.inv_cdf(u)))
            t = min(max(t, t_min), t_max)
        out.append(1.0 - t)
    out[-1] = 0.0                       # core forces the last sigma to zero
    return out
