"""The files MAGI-2 loads.

`dit` and `clip` have no core loader: both are handed to the pack by filename,
so `models.Links` cannot build them and `REQUIRED` is written out rather than
derived from the loaders. The sound decoder is a fourth file and not a slot —
the pack opens it by name, see `pack.missing_sound_file`.
"""

from ... import models as core

SLOTS = {
    "dit": core.Slot("diffusion_models", "the MAGI-2 model"),
    "clip": core.Slot("text_encoders", "the text encoder"),
    "vae": core.Slot("vae", "the video VAE",
                     loader="VAELoader", input="vae_name", kind="wan22"),
}

REQUIRED = ("dit", "clip", "vae")
