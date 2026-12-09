"""Which Ideogram a checkpoint is, read off its header, and each family
refusing the other's.

A 4.0 file in the 4.6 family drops every picture without a word; a 4.6 file in
the 4.0 family samples on the wrong schedule and guider. Both are refused
before queueing (`ideogram4/checkpoint.py`), off the `ref_latent_proj` tensor
core's own detection keys on — with or without a repack's prefix, in
safetensors or GGUF. A file that cannot be read is not refused.

    python3 tests/test_ideogram46_guard.py
"""

import json
import os
import struct
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import layout  # noqa: E402
from harness import FAILURES, check  # noqa: E402

_pkg = layout.load("visionweights", "compile_image", "ideogram4_checkpoint",
                   "ideogram4_still", "ideogram46_still")
guard, v4, v46 = _pkg.ideogram4_checkpoint, _pkg.ideogram4_still, _pkg.ideogram46_still

WORK = tempfile.mkdtemp(prefix="mmc-ideogram-guard-")


def path(name):
    return os.path.join(WORK, name)


def safetensors(name, keys):
    header = {key: {"dtype": "BF16", "shape": [4], "data_offsets": [0, 8]} for key in keys}
    header["__metadata__"] = {"format": "pt"}
    blob = json.dumps(header).encode()
    with open(path(name), "wb") as handle:
        handle.write(struct.pack("<Q", len(blob)) + blob)
    return path(name)


def gguf(name, keys):
    def string(text):
        raw = text.encode()
        return struct.pack("<Q", len(raw)) + raw
    out = [b"GGUF", struct.pack("<I", 3), struct.pack("<QQ", len(keys), 1),
           string("general.architecture") + struct.pack("<I", 8) + string("ideogram4")]
    for key in keys:
        out.append(string(key) + struct.pack("<I", 1) + struct.pack("<Q", 16)
                   + struct.pack("<I", 0) + struct.pack("<Q", 0))
    with open(path(name), "wb") as handle:
        handle.write(b"".join(out))
    return path(name)


def raises(label, call, *fragments):
    try:
        call()
    except ValueError as problem:
        for fragment in fragments:
            if fragment not in str(problem):
                FAILURES.append(f"{label}: said {str(problem)!r}, want {fragment!r} in it")
    else:
        FAILURES.append(f"{label}: did not raise")


DIT = ["layers.0.attention.qkv.weight", "final_layer.linear.weight"]
V40 = safetensors("ideogram4_fp8.safetensors", DIT)
V46 = safetensors("ideogram_4.6_bf16.safetensors", DIT + ["ref_latent_proj.weight",
                                                           "ref_latent_proj.bias"])
V46_PREFIXED = safetensors("ideogram_4.6_comfy.safetensors",
                           ["model.diffusion_model." + k for k in DIT]
                           + ["model.diffusion_model.ref_latent_proj.weight"])
V46_GGUF = gguf("ideogram_4.6-Q8_0.gguf", DIT + ["ref_latent_proj.weight"])
V40_GGUF = gguf("ideogram4-Q8_0.gguf", DIT)
# A key that only ends in the same letters is not the projection.
LOOKALIKE = safetensors("other.safetensors", DIT + ["xref_latent_proj.weight"])
GARBAGE = path("broken.safetensors")
with open(GARBAGE, "wb") as handle:
    handle.write(b"not a header at all")

check("what each file says",
      [guard.is_46(p) for p in (V40, V46, V46_PREFIXED, V46_GGUF, V40_GGUF, LOOKALIKE,
                                GARBAGE, path("missing.safetensors"), None)],
      [False, True, True, True, False, False, None, None, None])

# The 4.6 family accepts a 4.6 file and refuses 4.0's by name.
v46.check_model(V46, "ideogram_4.6_bf16.safetensors")
v46.check_model(V46_GGUF, "ideogram_4.6-Q8_0.gguf")
raises("4.6 refuses a 4.0 checkpoint", lambda: v46.check_model(V40, "ideogram4_fp8.safetensors"),
       "ideogram4_fp8.safetensors is an Ideogram 4.0 checkpoint", "ignores pictures")
raises("...in GGUF too", lambda: v46.check_model(V40_GGUF, "ideogram4-Q8_0.gguf"),
       "Ideogram 4.0 checkpoint")
# And the other way round.
v4.check_model(V40, "ideogram4_fp8.safetensors")
raises("4.0 refuses a 4.6 checkpoint", lambda: v4.check_model(V46, "ideogram_4.6_bf16.safetensors"),
       "is an Ideogram 4.6 checkpoint", "Switch the model pill to Ideogram 4.6")
# An unreadable file is the loader's to complain about.
v46.check_model(GARBAGE, "broken.safetensors")
v4.check_model(GARBAGE, "broken.safetensors")
