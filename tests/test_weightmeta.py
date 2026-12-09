"""Checkpoints read through the LoRA sidecar reader.

The Checkpoints tab and the weights popover describe diffusion models with the
same `lorameta` that describes LoRAs. What a checkpoint needs that a LoRA did
not is the file's own facts: how many parameters, what precision the tensors
are stored at, whether a VAE or text encoder is bundled — and for GGUF files,
which have no safetensors header at all, a reader of their own.

Runs standalone, without ComfyUI.
"""

import importlib.util
import json
import os
import struct
import tempfile

import layout

spec = importlib.util.spec_from_file_location("lorameta", layout.py("lorameta"))
lorameta = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lorameta)

from harness import check, passed  # noqa: E402


def safetensors(path, tensors, metadata=None):
    header = dict(tensors)
    if metadata:
        header["__metadata__"] = metadata
    blob = json.dumps(header).encode("utf-8")
    with open(path, "wb") as handle:
        handle.write(struct.pack("<Q", len(blob)) + blob)
    return path


def gguf_string(text):
    data = text.encode("utf-8")
    return struct.pack("<Q", len(data)) + data


def gguf(path, kv, tensors):
    """A GGUF v3 header: string and u32 values, an array to skip, tensor infos."""
    body = b"GGUF" + struct.pack("<I", 3) + struct.pack("<Q", len(tensors))
    body += struct.pack("<Q", len(kv) + 1)
    for key, value in kv.items():
        body += gguf_string(key)
        if isinstance(value, str):
            body += struct.pack("<I", 8) + gguf_string(value)
        else:
            body += struct.pack("<I", 4) + struct.pack("<I", value)
    # An array of strings, the shape a tokenizer vocabulary takes: skipped.
    body += gguf_string("tokenizer.tokens") + struct.pack("<I", 9)
    body += struct.pack("<I", 8) + struct.pack("<Q", 2) + gguf_string("a") + gguf_string("b")
    for name, shape, kind in tensors:
        body += gguf_string(name) + struct.pack("<I", len(shape))
        body += b"".join(struct.pack("<Q", dim) for dim in shape)
        body += struct.pack("<I", kind) + struct.pack("<Q", 0)
    with open(path, "wb") as handle:
        handle.write(body)
    return path


with tempfile.TemporaryDirectory() as root:
    # A bundled single-file checkpoint: transformer, VAE and text encoder.
    bundled = safetensors(os.path.join(root, "bundled.safetensors"), {
        "model.diffusion_model.blocks.0.weight": {"dtype": "I8", "shape": [64, 32], "data_offsets": [0, 0]},
        "model.diffusion_model.blocks.0.scale": {"dtype": "BF16", "shape": [64], "data_offsets": [0, 0]},
        "first_stage_model.decoder.weight": {"dtype": "BF16", "shape": [8, 8], "data_offsets": [0, 0]},
        "text_encoders.t5.weight": {"dtype": "BF16", "shape": [4, 4], "data_offsets": [0, 0]},
    }, {"modelspec.architecture": "minimax-h3"})
    header = lorameta.read_header(bundled)
    check("a safetensors header says its format", header["format"], "safetensors")
    check("parameters are the tensors' element count", header["params"], 64 * 32 + 64 + 64 + 16)
    check("the dtype census counts each tensor", header["dtypes"], {"I8": 1, "BF16": 3})
    check("a bundled checkpoint names its parts", header["parts"],
          ["diffusion model", "VAE", "text encoder"])
    check("a checkpoint has no LoRA ranks", header["ranks"], [])

    # A bare transformer, the shape a diffusion_models file has: no prefixes.
    bare = safetensors(os.path.join(root, "bare.safetensors"), {
        "blocks.0.attn.weight": {"dtype": "F8_E4M3", "shape": [16, 16], "data_offsets": [0, 0]},
    })
    check("a bare transformer names no parts", lorameta.read_header(bare)["parts"], [])

    # GGUF: metadata kept, arrays skipped, tensor types named.
    quant = gguf(os.path.join(root, "h3-Q4_K_M.gguf"),
                 {"general.architecture": "h3", "general.file_type": 15},
                 [("blocks.0.weight", [32, 64], 12), ("blocks.0.norm", [64], 0)])
    header = lorameta.read_header(quant)
    check("a GGUF file is read by its own reader", header["format"], "gguf")
    check("GGUF string metadata is kept", header["metadata"].get("general.architecture"), "h3")
    check("GGUF numbers come back as text", header["metadata"].get("general.file_type"), "15")
    check("GGUF arrays are skipped, not kept", "tokenizer.tokens" in header["metadata"], False)
    check("GGUF tensor types are named", header["dtypes"], {"Q4_K": 1, "F32": 1})
    check("GGUF parameters are counted", header["params"], 32 * 64 + 64)
    check("GGUF tensor count is reported", header["tensors"], 2)

    # A file named .gguf that is not one says so rather than raising.
    broken = os.path.join(root, "broken.gguf")
    with open(broken, "wb") as handle:
        handle.write(b"nope" + b"\0" * 64)
    check("a non-GGUF .gguf is an error, not a crash", "error" in lorameta.read_header(broken), True)

    # The row cache is keyed by path: two folders' same-named files do not share
    # a row. A LoRA and a checkpoint can both be called `h3.safetensors`.
    for folder, title in (("a", "First"), ("b", "Second")):
        os.makedirs(os.path.join(root, folder))
        path = safetensors(os.path.join(root, folder, "h3.safetensors"), {},
                           {"modelspec.title": title})
        check(f"the row for {folder}/ is its own file's",
              lorameta.row("h3.safetensors", path)["title"], title)

    # The detail sheet carries the checkpoint facts in its header.
    sheet = lorameta.detail("bundled.safetensors", bundled)
    check("the sheet's header carries parameters", sheet["header"]["params"], 64 * 32 + 64 + 64 + 16)

    # CiviMeta's checkpoint sidecar is the LoRA one: `{file}.civitai/meta.json`.
    model = safetensors(os.path.join(root, "civ.safetensors"), {})
    os.makedirs(model + ".civitai")
    with open(os.path.join(model + ".civitai", "meta.json"), "w", encoding="utf-8") as handle:
        json.dump({"name": "MiniMax H3 Test", "versionName": "conv int8", "type": "Checkpoint",
                   "baseModel": "MiniMax H3"}, handle)
    lorameta.forget()
    row = lorameta.row("civ.safetensors", model)
    check("a checkpoint's CiviMeta title reaches its row", row["title"], "MiniMax H3 Test")
    check("...with its version", row["version"], "conv int8")
    check("...and its type", row["type"], "Checkpoint")

passed("checkpoints are described: parameters, parts, GGUF, CiviMeta")
