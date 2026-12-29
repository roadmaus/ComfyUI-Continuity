"""Both of the DLL's networks come out of it, over whatever was extracted before.

    <comfy-venv>/bin/python3 tests/test_neural_extract.py

The file is a made-up one: a PE image small enough to write by hand, with a
version string and the weights resources a build of that version carries, each
holding one invented tensor. Finding the resources, naming the build and
writing the packed intermediate are the vendored code's, run for real; the
decoder is stood in for, because it refuses anything but a whole network and
nobody here may have one.

Skips itself if torch is not importable — the vendored package needs it.
"""

import os
import pathlib
import struct
import sys
import tempfile
import types

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import harness
import layout
from harness import FAILURES, check

try:
    import numpy as np
    import torch  # noqa: F401
except Exception as exc:  # noqa: BLE001
    harness.skip(f"torch not importable ({type(exc).__name__}: {exc})")

models = tempfile.TemporaryDirectory()
sys.modules["folder_paths"] = types.SimpleNamespace(
    models_dir=models.name, folder_names_and_paths={},
    add_model_folder_path=lambda *args, **kw: None)

pkg = layout.load("outputs", "settings", "neural", "mlxdlss")
neural, port = pkg.neural, pkg.mlxdlss


def weight_map(value):
    """One serialized tensor, in the DLL's own framing."""
    data = np.asarray([value] * 3, dtype="<f2").tobytes()
    name, tail = b"block0.layer0.layer", struct.pack("<QQI", 0, 1, 3)
    size = 20 + len(data) + len(tail)
    body = (struct.pack("<Q", len(name)) + name
            + struct.pack("<QQQI", size, size, len(data), 1) + data + tail)
    return struct.pack("<Q", len(body) + 8) + body


def dll(version, resources):
    """A PE image whose one section is its resource directory."""
    base, count = 0x1000, len(resources)
    names_at = 24 + 16 + 8 * count
    leaf_at = names_at + sum(2 + 2 * len(name) for name in resources)
    leaf_at += -leaf_at % 8
    data_at = leaf_at + count * (24 + 16)
    root = struct.pack("<IIHHHHII", 0, 0, 0, 0, 0, 1, 10, 0x80000000 | 24)
    table, names, leaves, blobs = b"", b"", b"", b""
    for index, (name, blob) in enumerate(resources.items()):
        leaf = leaf_at + index * 40
        table += struct.pack("<II", 0x80000000 | (names_at + len(names)), 0x80000000 | leaf)
        names += struct.pack("<H", len(name)) + name.encode("utf-16-le")
        leaves += struct.pack("<IIHHHHII", 0, 0, 0, 0, 0, 1, 1033, leaf + 24)
        leaves += struct.pack("<IIII", base + data_at + len(blobs), len(blob), 0, 0)
        blobs += blob
    section = root + struct.pack("<IIHHHH", 0, 0, 0, 0, count, 0) + table + names
    section = section.ljust(leaf_at, b"\0") + leaves + blobs
    section += "FileVersion".encode("utf-16-le") + b"\0\0" + version.encode("utf-16-le") + b"\0\0"
    optional = bytearray(240)
    struct.pack_into("<H", optional, 0, 0x20B)
    struct.pack_into("<I", optional, 108, 16)
    struct.pack_into("<II", optional, 112 + 16, base, len(section))
    head = b"MZ".ljust(60, b"\0") + struct.pack("<I", 64) + b"PE\0\0"
    head += struct.pack("<HHIIIHH", 0x8664, 1, 0, 0, 0, len(optional), 0) + bytes(optional)
    head += b".rsrc\0\0\0" + struct.pack("<IIII", len(section), base, len(section), 0x400) + bytes(16)
    return head.ljust(0x400, b"\0") + section


SMALL, ORIGINAL = "WEIGHTS_CC_SMALL_FP8", "WEIGHTS_HT"
folder = pathlib.Path(models.name, neural.FOLDER)
decoded = []


def convert(packed, logical):
    from safetensors.numpy import load_file

    decoded.append(load_file(packed)["block0.layer0.layer"].tobytes())
    if logical.exists():
        raise FileExistsError(logical)
    logical.write_bytes(decoded[-1])


port.convert = convert
half = lambda value: np.asarray([value] * 3, dtype="<f2").tobytes()

with tempfile.TemporaryDirectory() as directory:
    def write(name, version, resources):
        path = os.path.join(directory, name)
        with open(path, "wb") as handle:
            handle.write(dll(version, resources))
        return path

    old = write("old.dll", "310.8.0.0", {ORIGINAL: weight_map(1.0)})
    new = write("new.dll", "310.9.16.0", {SMALL: weight_map(2.0), ORIGINAL: weight_map(1.5)})
    empty = write("empty.dll", "310.9.16.0", {"SOMETHING": b"else"})
    other = write("other.dll", "310.7.0.0", {ORIGINAL: weight_map(1.0)})

    checked = neural.check_dll(old)
    check("the older build is supported, for its one network",
          (checked["supported"], checked["version"], checked["networks"]),
          (True, "310.8.0.0", ["original"]))
    checked = neural.check_dll(new)
    check("the newer build carries both, newest first",
          (checked["supported"], checked["version"], checked["networks"]),
          (True, "310.9.16.0", ["small", "original"]))
    check("...and bytes nobody verified are not called verified", checked["verified"], False)
    check("the right version with no weights in it is refused", neural.check_dll(empty)["supported"], False)
    check("a build outside the table is refused", neural.check_dll(other)["supported"], False)
    digest = neural.sha256_of(new)
    held = neural.DLL_BUILDS["310.9.16.0"]
    neural.DLL_BUILDS["310.9.16.0"] = (digest,)
    checked = neural.check_dll(new)
    check("a file upstream hashed is verified, and still says what is in it",
          (checked["verified"], checked["networks"]), (True, ["small", "original"]))
    neural.DLL_BUILDS["310.9.16.0"] = held

    neural.extract(old)
    check("the older DLL gives the original", neural.status()["networks"], ["original"])
    neural.extract(new)
    check("the newer one adds the small, over an extraction already there",
          neural.status()["networks"], ["small", "original"])
    check("...each from its own resource",
          [(folder / neural.NETWORKS[name]["file"]).read_bytes() for name in ("small", "original")],
          [half(2.0), half(1.5)])
    check("nothing else is left in the folder", len(list(folder.iterdir())), 2)

    def broken(packed, logical):
        if "original" in packed.name:
            raise ValueError("a tensor is the wrong shape")
        convert(packed, logical)

    port.convert = broken
    newer = write("newer.dll", "310.9.16.0", {SMALL: weight_map(3.0), ORIGINAL: weight_map(3.0)})
    try:
        neural.extract(newer)
        FAILURES.append("a failed decode was reported as an extraction")
    except neural.NeuralError as exc:
        check("a failed step names itself and the model",
              "decode" in str(exc) and "original" in str(exc), True)
    check("...and leaves what was extracted before as it was",
          (folder / neural.NETWORKS["small"]["file"]).read_bytes(), half(2.0))
    check("...with nothing half-done beside it", len(list(folder.iterdir())), 2)

models.cleanup()
