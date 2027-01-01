"""Whether the node pack MAGI-2 needs is here, and what is said when it is not.

    python3 tests/test_magi2_pack.py

The pack is a stand-in (`magi2_fakes.py`), broken one way at a time.
"""

import os
import sys
import tempfile
import types

import layout
import magi2_fakes
from harness import FAILURES, check, passed

_pkg = layout.load("accel", "registry", "manifest", "magi2_pack")
pack, manifest = _pkg.magi2_pack, _pkg.manifest

nodes = types.ModuleType("nodes")
paths = types.ModuleType("folder_paths")


def install(mappings):
    nodes.NODE_CLASS_MAPPINGS = mappings
    sys.modules["nodes"] = nodes


def says(label, *fragments):
    status = pack.status()
    check(f"{label}: not ok", status["ok"], False)
    for fragment in (*fragments, pack.SOURCE):
        if fragment not in status["reason"]:
            FAILURES.append(f"{label}: {status['reason']!r} does not say {fragment!r}")
    return status


# ---- no ComfyUI, and no pack -------------------------------------------------

sys.modules.pop("nodes", None)
check("without ComfyUI the status is an answer", pack.status()["installed"], False)
install({"KSampler": object})
check("absent", says("absent", "not installed")["installed"], False)
check("the catalog is served without it",
      [f["id"] for f in manifest.catalog()["families"]], list(_pkg.registry.FAMILIES))

# ---- there -------------------------------------------------------------------

install(magi2_fakes.nodes())
check("a version nobody can read refuses nothing", pack.status(),
      {"installed": True, "version": "", "ok": True, "reason": "", "source": pack.SOURCE})
check("the defaults are the node's", pack.defaults(pack.LOAD_MODEL),
      {"experts": "auto", "trunk": "auto", "ram_gb": 7, "max_ram_gb": 0})
check("...the optional widgets' included, which mean something else left out",
      pack.defaults(pack.ENCODE_REFERENCES)["pictures_after"], 0.1)
widgets = {w["id"]: w for w in manifest.describe("magi2")["widgets"]}
check("quality offers what the node offers", widgets["quality"]["options"],
      ["fast", "balanced", "best"])
nodes.NODE_CLASS_MAPPINGS[pack.FOR_KSAMPLER].INPUT_TYPES = classmethod(lambda cls: {
    "required": {"quality": ("COMBO", {"options": ["new"]})}})
check("...in the newer spelling too", pack.options(pack.FOR_KSAMPLER, "quality"), ["new"])

# ---- there, and not what we call -----------------------------------------------

broken = magi2_fakes.nodes()
del broken[pack.TEXT_ENCODE]
install(broken)
check("a node gone", says("a node gone", pack.TEXT_ENCODE)["installed"], True)

broken = magi2_fakes.nodes()
broken[pack.LOAD_MODEL] = magi2_fakes._class("Renamed", {"weights": ("INT", {"default": 1})})
install(broken)
says("inputs renamed", pack.LOAD_MODEL, "experts, max_ram_gb")

broken = magi2_fakes.nodes()
broken[pack.TEXT_ENCODE] = magi2_fakes._class("Grown", {
    "text_encoder": ([],), "prompt": ("STRING", {}), "mystery": ("MYSTERY",)},
    {"references": ("MAGI2_REFERENCES",)})
install(broken)
says("an input added", pack.TEXT_ENCODE, "mystery")


def explode(cls):
    raise RuntimeError("half loaded")


broken = magi2_fakes.nodes()
broken[pack.EMPTY_LATENT].INPUT_TYPES = classmethod(explode)
install(broken)
says("a class that raises", pack.EMPTY_LATENT, "half loaded")
check("...and the manifest stands", manifest.describe("magi2")["id"], "magi2")

# ---- the version ---------------------------------------------------------------

with tempfile.TemporaryDirectory() as root:
    def versioned(text):
        """The fakes, with their loader living in a pack that says `text`."""
        folder = os.path.join(root, "custom_nodes", "pack")
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, "pyproject.toml"), "w") as handle:
            handle.write(text)
        module = types.ModuleType("fake_magi2")
        module.__file__ = os.path.join(folder, "nodes.py")
        open(module.__file__, "w").close()
        sys.modules["fake_magi2"] = module
        mappings = magi2_fakes.nodes()
        mappings[pack.LOAD_MODEL].__module__ = "fake_magi2"
        install(mappings)

    # ComfyUI's own file, two folders up: never this pack's version.
    with open(os.path.join(root, "pyproject.toml"), "w") as handle:
        handle.write('name = "ComfyUI"\nversion = "0.50.0"\n')

    versioned('name = "comfyui-magi2-mamad"\nversion = "2.9.7"\n')
    check("too old says both versions",
          says("too old", "2.9.8", "2.9.7")["version"], "2.9.7")
    for text, version in (('name = "comfyui-magi2-mamad"\nversion = "2.9.8"\n', "2.9.8"),
                          ('name = "comfyui-magi2-mamad"\nversion = "2.10.0"\n', "2.10.0"),
                          ('name = "comfyui-magi2-mamad"\nversion = "nightly"\n', ""),
                          ("not toml at all", "")):
        versioned(text)
        check(f"{version or 'unreadable'} is fine",
              (pack.status()["ok"], pack.status()["version"]), (True, version))

    # ---- the sound decoder -----------------------------------------------------

    paths.models_dir = os.path.join(root, "models")
    elsewhere, vae = os.path.join(root, "other"), os.path.join(root, "vae")
    paths.folder_names_and_paths = {"vae": ([vae], set())}
    paths.get_folder_paths = lambda key: paths.folder_names_and_paths[key][0]
    sys.modules["folder_paths"] = paths

    said = pack.missing_sound_file() or ""
    for fragment in ("ear_vae.pyt", os.path.join(root, "models", "magi2")):
        check(f"a missing decoder names {fragment}", fragment in said, True)
    os.makedirs(vae)
    open(os.path.join(vae, "ear_vae_44k.pyt"), "w").close()
    check("found among the VAEs, by its other name", pack.missing_sound_file(), None)
    os.remove(os.path.join(vae, "ear_vae_44k.pyt"))
    paths.folder_names_and_paths["magi2"] = ([elsewhere], set())
    os.makedirs(elsewhere)
    open(os.path.join(elsewhere, "ear_vae.pyt"), "w").close()
    check("found on an extra model path", pack.missing_sound_file(), None)
    os.remove(os.path.join(elsewhere, "ear_vae.pyt"))
    magi2_fakes.sound(paths.models_dir)
    check("found in models/magi2", pack.missing_sound_file(), None)

passed("MAGI-2 says what is missing, and nothing else minds")
