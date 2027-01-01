"""MAGI-2's sampler row.

No cfg and no scheduler: the model was made for cfg 1, above which every step
costs twice, and its schedule is core's `simple`. `render.py` writes both.
"""

from dataclasses import dataclass

from ... import accel
from .. import row as base_row

CFG = 1.0
SCHEDULER = "simple"

MAX_RAM_GB = 512


@dataclass(frozen=True)
class Sampling:
    seed: int = 0
    steps: int = 16
    #: One of the installed node's options, checked against them in preflight.
    quality: str = "balanced"
    sampler_name: str = "euler"
    #: RAM ComfyUI may use in all. 0 leaves it to the pack.
    max_ram_gb: int = 0


DEFAULTS = {"steps": 16, "quality": "balanced", "sampler_name": "euler",
            "max_ram_gb": 0}


class SamplingError(ValueError):
    """A `sampling` block this family will not run."""


def _ram(value):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or value != int(value) or not 0 <= value <= MAX_RAM_GB):
        raise SamplingError(f"sampling.max_ram_gb must be a whole number from 0 "
                            f"(automatic) to {MAX_RAM_GB}")
    return int(value)


_WHOLE = ("steps",)
_NUMBER = ("max_ram_gb",)
_FLAG = ()

ROW = base_row.Row(DEFAULTS, error=SamplingError, whole=_WHOLE, number=_NUMBER,
                   custom={"max_ram_gb": _ram})


def resolve(data, widgets):
    """-> `(Sampling, accel.Settings)`. The seed comes off the node, as on LTX
    2.5. The accelerators come back off: every one of them is H3's."""
    return (Sampling(seed=int(widgets.get("seed", 0)),
                     **{**DEFAULTS, **ROW.stored(data)}),
            accel.Settings())
