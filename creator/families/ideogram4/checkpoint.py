"""Which Ideogram is this checkpoint — 4.0 or 4.6?

The two are the same 9.3B DiT, the same filename shape and the same folder,
and core loads either one without a word. What 4.6 adds is a projection for
reference tokens, `ref_latent_proj`, and core's detection keys on exactly that
tensor (`model_detection.py`: its presence sets `ref_in_channels`). Without
it the DiT drops every reference latent it is handed (`ldm/ideogram4/model.py`:
"only Ideogram 4.6 reads references") — so a 4.0 file picked into the 4.6
family renders as if no picture were attached. The other way round is as
quiet: a 4.6 file under 4.0's row samples on the wrong schedule with a
guider it was never trained for, and comes out off with nothing saying why.

Both families ask this module before queueing. The answer is read off the
weights file's table of tensor names (`visionweights.tensor_names`, which
reads safetensors and GGUF alike) and matched on the key's tail, because a
Comfy repack may carry a `model.diffusion_model.` prefix the upstream file
does not. `None` — a file that could not be read — is not a refusal, for the
reason `vaekind` gives: the loader gets to complain about a file this could
not open.
"""

import os
import struct

REF_KEY = "ref_latent_proj.weight"


def is_46(path):
    """True for a 4.6 checkpoint, False for one without the reference
    projection, None when the file did not say."""
    from ... import visionweights

    if not path or not os.path.isfile(path):
        return None
    try:
        names = visionweights.tensor_names(path)
    except (OSError, ValueError, struct.error, UnicodeDecodeError):
        return None
    if not names:
        return None
    return any(name == REF_KEY or name.endswith("." + REF_KEY) for name in names)


def check(path, filename, want_46):
    """Raise if the checkpoint at `path` is positively the other Ideogram."""
    found = is_46(path)
    if found is None or found == want_46:
        return
    if want_46:
        raise ValueError(
            f"{filename} is an Ideogram 4.0 checkpoint. It ignores pictures. "
            "Pick an ideogram_4.6 file, or switch the model pill to Ideogram 4.0.")
    raise ValueError(
        f"{filename} is an Ideogram 4.6 checkpoint, and this family samples "
        "Ideogram 4.0's schedule with its dual-model guider. Switch the model "
        "pill to Ideogram 4.6, or pick an Ideogram 4.0 file.")
