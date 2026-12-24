"""Gaussian splats: one picture of a thing, or footage of a place, made into a splat.

ComfyUI core ships the parts and no whole. TripoSplat (and Idol, Comfy-Org's
fine-tune of it, on the same nodes) turns one picture into a splat of the object
in it, generatively: it sees the front and invents the back. Depth Anything 3,
in multi-view mode, reads several frames of one place and answers with a depth
map and a camera for each. Nothing in core turns that second answer into a
splat, so this bench does: the frames' depth becomes the first gaussians and a
real 3DGS trainer, gsplat, fits them to the frames.

**Two ways in, because they are two different questions.**

- **Object** asks "what does this thing look like all the way round". One
  picture, cut out, through TripoSplat. Seconds, not minutes; no gsplat. It is
  invention, and it is labelled as invention: the side nobody photographed is a
  guess.
- **Scene** asks "what did this place look like from where the camera was".
  A clip or photographs of one place, posed, then trained by gsplat. Nothing
  is invented, so what was never filmed is simply not there.

**A scene is posed one of two ways, because footage is one of two things.**
Real footage agrees with itself, and COLMAP (`sfm.py`) turns that into cameras
good to a fraction of a pixel, from hundreds of views of any shape. A
generated clip only nearly agrees, and COLMAP may place a few of its frames or
none; DA3 answers for all of them, from a few dozen views at once. `auto` reads
which it is from where the file is (`poser`): what this ComfyUI rendered goes
to DA3, what was brought in goes to COLMAP, and to DA3 after all when COLMAP
could not place it.

**gsplat is optional, and the bench installs it.** It is a compiled CUDA
library, and the pack's rule is that nothing needs installing — so the Object
side works without it, and the Scene side reads as not ready until it is there
and says why. Pressing Install runs pip in ComfyUI's own interpreter with the
installed torch named in the same command, which is what stops pip from
"upgrading" a CUDA build of torch into whatever PyPI has. Then the kernels are
built once, in a child process, so the minutes that takes are spent on a button
that says so rather than inside the first Build (`install`, `warm_up`).

Without an NVIDIA GPU there is no gsplat to install, and the bench says that
instead of offering a button that cannot work.

**Every splat is written in 3DGS's own frame: Y down, Z ahead.** TripoSplat
answers in it, DA3's cameras and so the trained scenes are in it, and whatever
opens a splat (ComfyUI's 3D preview, SuperSplat) expects it and turns it
upright on load. The bench's viewer does the same (`splatview.js`), so nothing
is turned here; only a scene's opening camera is recorded Y-up (`first_camera`).

Import-light at the top, like `lift.py`: the planning, the writers and the
status check need no torch, so the suite reads them without ComfyUI. Everything
that runs a model imports it where it runs.
"""

import importlib.metadata
import importlib.util
import json
import logging
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time

import numpy as np

from . import splatlive
from .outputs import SPLATS  # noqa: F401  (re-exported)

log = logging.getLogger(__name__)


class SplatError(ValueError):
    """A request the bench cannot run. Reported under the button."""


# ---- the models -------------------------------------------------------------

# Each role: the folder core's loader reads it from, the file names it may be
# under (the first is the one to download), and where it is downloaded from.
# The DINOv3 encoder is the same network in two precisions; whichever is on
# disk serves either model.
_DINO = ("dino_v3_vit_h.safetensors", "dino_v3_vit_h_bf16.safetensors")
MODELS = {
    "triposplat": ("diffusion_models", ("triposplat_fp16.safetensors",),
                   "https://huggingface.co/VAST-AI/TripoSplat/resolve/main/diffusion_models/triposplat_fp16.safetensors"),
    "triposplat_decoder": ("vae", ("triposplat_vae_decoder_fp16.safetensors",),
                           "https://huggingface.co/VAST-AI/TripoSplat/resolve/main/vae/triposplat_vae_decoder_fp16.safetensors"),
    "idol": ("diffusion_models", ("idol_fp16.safetensors",),
             "https://huggingface.co/Comfy-Org/Idol/resolve/main/diffusion_models/idol_fp16.safetensors"),
    "idol_decoder": ("vae", ("idol_decoder_fp16.safetensors",),
                     "https://huggingface.co/Comfy-Org/Idol/resolve/main/vae/idol_decoder_fp16.safetensors"),
    "dino": ("clip_vision", _DINO,
             "https://huggingface.co/VAST-AI/TripoSplat/resolve/main/clip_vision/dino_v3_vit_h.safetensors"),
    "flux2_vae": ("vae", ("flux2-vae.safetensors",),
                  "https://huggingface.co/VAST-AI/TripoSplat/resolve/main/vae/flux2-vae.safetensors"),
    "cutout": ("background_removal", ("birefnet.safetensors",),
               "https://huggingface.co/Comfy-Org/BiRefNet/resolve/main/background_removal/birefnet.safetensors"),
    # The two DA3 variants with a camera decoder: the only ones whose
    # multi-view mode answers with poses. Base first, because it is the better
    # of the two and a machine with both should use it.
    "da3": ("geometry_estimation",
            ("depth_anything_3_base.safetensors", "depth_anything_3_small.safetensors"),
            "https://huggingface.co/Comfy-Org/Depth-Anything-3/resolve/main/geometry_estimation/depth_anything_3_base.safetensors"),
}

MODES = ("object", "scene")

CHOICES = {
    "mode": MODES,
    "model": ("triposplat", "idol"),
    "background": ("remove", "keep"),
    "quality": ("draft", "standard", "high"),
    "cameras": ("auto", "colmap", "da3"),
}
DEFAULTS = {"mode": "object", "model": "triposplat", "background": "remove",
            "quality": "standard", "cameras": "auto", "gaussians": 262144, "seed": 46}

# TripoSplat's decode density. 262144 is the octree's own point count (the
# template's note: more oversamples the same points); the floor and ceiling
# are the decode node's.
GAUSSIANS_MIN, GAUSSIANS_MAX = 32768, 1048576

# What the Object path samples at: the template's numbers
# (`3d_triposplat_image_to_gaussian_splat`), not dials, for the reason
# `lift.py` gives for its own — nobody choosing a picture has an opinion about
# the sampler, and the people who trained the model did.
OBJECT_STEPS, OBJECT_CFG = 20, 3.0
OBJECT_SAMPLER = ("dpmpp_2m", "simple")
OBJECT_SIZE, OBJECT_ERODE = 1024, 1

# What each Scene quality costs, by who poses it. `frames` is how many views are
# used: DA3 holds them all in one forward pass, so there it is the memory dial;
# COLMAP does not, so there it is time. `long_edge` is the size gsplat trains
# at; `steps` and `cap` are the trainer's length and its ceiling on gaussians,
# both higher under COLMAP because there are more views to visit and more in
# them to describe. Draft is a look at whether the footage works at all; High
# is the one to keep.
QUALITY = {
    "da3": {
        "draft": {"frames": 16, "long_edge": 720, "steps": 3000, "cap": 300_000},
        "standard": {"frames": 32, "long_edge": 1080, "steps": 7000, "cap": 1_000_000},
        "high": {"frames": 48, "long_edge": 1440, "steps": 15000, "cap": 2_000_000},
    },
    "colmap": {
        "draft": {"frames": 80, "long_edge": 720, "steps": 5000, "cap": 500_000},
        "standard": {"frames": 200, "long_edge": 1080, "steps": 15000, "cap": 1_500_000},
        "high": {"frames": 500, "long_edge": 1600, "steps": 30000, "cap": 3_000_000},
    },
}

# The fewest views a scene can be posed from. Two is DA3's minimum; four is
# the fewest that gives the trainer anything to triangulate against.
MIN_VIEWS = 4
MAX_PHOTOS = 500

# DA3's working size: its own default, on its 14-pixel patch grid.
DA3_RESOLUTION = 504


def _choice(body, key):
    value = body.get(key, DEFAULTS[key])
    if value not in CHOICES[key]:
        raise SplatError(f"{key} must be one of {', '.join(CHOICES[key])}")
    return value


def _int(body, key, low, high):
    try:
        value = int(body.get(key, DEFAULTS[key]))
    except (TypeError, ValueError):
        raise SplatError(f"{key} must be a whole number") from None
    return max(low, min(high, value))


def _trim(raw):
    if raw is None:
        return None
    try:
        start, end = max(0.0, float(raw["start"])), float(raw["end"])
    except (KeyError, TypeError, ValueError):
        raise SplatError("trim must be {start, end} in seconds") from None
    if end <= start:
        raise SplatError("a cut has to end after it starts")
    return [start, end]


def spec(body):
    """A request body -> the settings `run` takes, validated and defaulted.

    `sources` is a list of input-relative paths, as the picker hands them over.
    Object takes exactly one picture. Scene takes one clip, or several
    pictures of the same place — never a mix, because a clip's frames and a
    stranger's photograph are not views of one moment.
    """
    out = {key: _choice(body, key) for key in CHOICES}
    raw = body.get("sources")
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list) or not raw:
        raise SplatError("add a picture or a clip")
    sources = [str(item) for item in raw if item]
    if not sources:
        raise SplatError("add a picture or a clip")
    kinds = body.get("kinds")
    kinds = [str(k) for k in kinds] if isinstance(kinds, list) else ["image"] * len(sources)
    if len(kinds) != len(sources):
        raise SplatError("every source needs its kind")
    if out["mode"] == "object":
        if len(sources) != 1 or kinds[0] != "image":
            raise SplatError("Object builds from one picture")
    else:
        videos = kinds.count("video")
        if videos and len(sources) > 1:
            raise SplatError("a scene is one clip or several pictures, not both")
        if not videos and len(sources) < MIN_VIEWS:
            raise SplatError(f"a scene needs at least {MIN_VIEWS} pictures of the same place, "
                             "or one clip moving through it")
        if len(sources) > MAX_PHOTOS:
            raise SplatError(f"at most {MAX_PHOTOS} pictures")
    out["sources"] = sources
    out["kinds"] = kinds
    out["trim"] = _trim(body.get("trim"))
    out["gaussians"] = _int(body, "gaussians", GAUSSIANS_MIN, GAUSSIANS_MAX)
    out["seed"] = _int(body, "seed", 0, 2 ** 48)
    out["name"] = stem(body.get("name") or sources[0])
    token = str(body.get("token") or "")
    out["token"] = token if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", token) else ""
    return out


def stem(name):
    """A file name for the splat, from whatever the source was called.

    The same cleaning `lift.stem` does, for the same reason: it becomes a path
    under the output folder, and a request can say anything.
    """
    bare = re.sub(r"\s*\[(input|output|temp)\]$", "", str(name))
    base = re.sub(r"\.[A-Za-z0-9]+$", "", bare.replace("\\", "/").split("/")[-1])
    clean = re.sub(r"[^A-Za-z0-9_-]+", "_", base).strip("_")
    return clean[:80] or "splat"


def needs(settings):
    """The model roles a request needs on disk, in the order they load."""
    if settings["mode"] == "scene":
        # Auto may still end at DA3, so it is asked for before COLMAP is tried.
        return [] if settings["cameras"] == "colmap" else ["da3"]
    model = settings["model"]
    roles = [model, f"{model}_decoder", "dino", "flux2_vae"]
    if settings["background"] == "remove":
        roles.append("cutout")
    return roles


def poser(settings, installed):
    """Who works out a scene's cameras: `colmap` or `da3`. `installed` is
    whether COLMAP is here.

    A file under output/ was rendered by this ComfyUI, and a generated place
    does not hold still the way COLMAP needs. What was brought in is taken for
    real footage; `_scene` turns to DA3 when it proves not to be.
    """
    if settings["cameras"] != "auto":
        return settings["cameras"]
    rendered = any(source.endswith("[output]") for source in settings["sources"])
    return "colmap" if installed and not rendered else "da3"


def catalogue():
    """Which of the models this machine has. Walks the model folders — run it
    off the event loop.

    `{role: {file, folder, found, url}}`, `file` being the name core's loader
    is handed: the first of the role's names found anywhere under its folder,
    subfolders included, or the one to download when none is.
    """
    import folder_paths

    out = {}
    for role, (folder, names, url) in MODELS.items():
        try:
            listed = folder_paths.get_filename_list(folder)
        except Exception:  # noqa: BLE001 — a folder core does not know yet holds nothing
            listed = []
        by_base = {}
        for entry in listed:
            by_base.setdefault(entry.replace("\\", "/").split("/")[-1], entry)
        found = next((by_base[name] for name in names if name in by_base), None)
        out[role] = {"file": found or names[0], "folder": folder, "found": found is not None,
                     "url": url}
    return out


def missing(settings, models):
    """The model entries this request needs and the machine does not have."""
    return [dict(models[role], role=role) for role in needs(settings) if not models[role]["found"]]


# ---- gsplat: whether it is here, and putting it here --------------------------

# What is installed. Bounded above so a gsplat 2 with a different API is not
# pulled in under code written for this one.
GSPLAT_REQUIREMENT = "gsplat>=1.5,<2"
GSPLAT_DOCS = "https://docs.gsplat.studio/main/"
GSPLAT_WHEELS = "https://docs.gsplat.studio/whl"

# The child process that builds the kernels: importing the backend is what
# compiles them (gsplat's own JIT, into torch's extension cache), and `_C` is
# None afterwards when it could not.
WARM_UP = ("import sys\n"
           "from gsplat.cuda._backend import _C\n"
           "sys.exit(0 if _C is not None else 3)\n")
# Long enough for a cold compile on a slow machine; gsplat's own message says
# "a few minutes", and a laptop with four cores takes longer than that.
WARM_UP_SECONDS = 45 * 60
INSTALL_SECONDS = 20 * 60

_INSTALLING = threading.Lock()
_STATE = {"busy": None}   # what the install job is doing right now, for the status


def _torch_facts():
    """(torch version or None, CUDA version or None, whether a GPU answers)."""
    try:
        import torch
    except Exception:  # noqa: BLE001 — a status check must not raise
        return None, None, False
    try:
        available = bool(torch.cuda.is_available())
    except Exception:  # noqa: BLE001
        available = False
    return torch.__version__, getattr(torch.version, "cuda", None), available


def install_command(torch_version=None, python=None, requirement=GSPLAT_REQUIREMENT):
    """The one line that installs gsplat (or `requirement`) into this ComfyUI, as a list.

    The installed torch is named beside gsplat, exactly as it is (`+cu128`
    and all): pip then has to keep it, and fails rather than replacing it.
    gsplat asks for "torch" and a resolver left alone may read that as
    permission to fetch a newer, CPU-only one from PyPI over a working CUDA
    build — the one way this button could break somebody's install.
    """
    command = [python or sys.executable, "-m", "pip", "install", requirement]
    if torch_version:
        command.append(f"torch=={torch_version}")
    return command


def shell_line(command):
    """`command` as one line somebody can paste into a terminal."""
    def quote(part):
        return f'"{part}"' if re.search(r'[\s<>|&=()^]', part) else part
    return " ".join(quote(part) for part in command)


def _gsplat_version():
    importlib.invalidate_caches()
    if importlib.util.find_spec("gsplat") is None:
        return None
    try:
        return importlib.metadata.version("gsplat")
    except importlib.metadata.PackageNotFoundError:
        return "unknown"


def _toolkit():
    """Whether there is an `nvcc` for gsplat's JIT to compile with — asked the
    way gsplat asks, without importing the backend that would start it."""
    try:
        from torch.utils.cpp_extension import CUDA_HOME
    except Exception:  # noqa: BLE001
        CUDA_HOME = None
    if CUDA_HOME and os.path.isfile(os.path.join(CUDA_HOME, "bin", "nvcc" + (".exe" if os.name == "nt" else ""))):
        return True
    return shutil.which("nvcc") is not None


def _kernels_built():
    """Whether gsplat's kernels are ready to load: a prebuilt wheel carries
    them as `gsplat.csrc`; a PyPI install builds them on first use into torch's
    extension cache, under the name gsplat gives them."""
    try:
        if importlib.util.find_spec("gsplat.csrc") is not None:
            return True
    except (ImportError, ValueError):
        pass
    try:
        from torch.utils.cpp_extension import _get_build_directory
        build = _get_build_directory("gsplat_cuda", verbose=False)
    except Exception:  # noqa: BLE001 — a torch without the helper has no cache to look in
        return False
    return any(os.path.exists(os.path.join(build, f"gsplat_cuda{ext}"))
               for ext in (".so", ".pyd", ".lib"))


def status():
    """Where gsplat stands on this machine, and what the bench can do about it.

    `state` is one of:

    - `ready`: installed, kernels built — Scene builds.
    - `build`: installed, kernels not built yet — Prepare builds them.
    - `missing`: not installed — Install installs it.
    - `no_toolkit`: installed, nothing built and no `nvcc` to build with. The
      prebuilt wheels are the way out, and the sentence links them.
    - `unsupported`: no CUDA GPU, so no gsplat at all.
    - `busy`: an install or a build is running now.

    Never imports gsplat: importing its backend is what starts the compile.
    """
    torch_version, cuda, available = _torch_facts()
    version = _gsplat_version()
    command = install_command(torch_version)
    out = {"version": version, "torch": torch_version, "cuda": cuda,
           "command": shell_line(command), "docs": GSPLAT_DOCS, "wheels": GSPLAT_WHEELS}
    if _STATE["busy"] in ("install", "build"):
        return dict(out, state="busy", doing=_STATE["busy"])
    if not torch_version or not cuda or not available:
        return dict(out, state="unsupported",
                    reason="gsplat runs on NVIDIA GPUs through CUDA, and this ComfyUI's PyTorch "
                           "has no CUDA device. Object splats still work here.")
    if version is None:
        return dict(out, state="missing",
                    reason="Scene splats are trained by gsplat, which is not installed.")
    if _kernels_built():
        return dict(out, state="ready")
    if not _toolkit():
        return dict(out, state="no_toolkit",
                    reason="gsplat is installed but its CUDA kernels are not built, and there is no "
                           "CUDA toolkit (nvcc) here to build them. Install a prebuilt gsplat wheel "
                           "for your PyTorch and CUDA instead.")
    return dict(out, state="build",
                reason="gsplat is installed; its CUDA kernels are built once, the first time. "
                       "That takes a few minutes.")


# COLMAP's own Python build. The plain package rather than `pycolmap-cuda12`:
# this one asks for numpy and nothing else, on Windows, Linux and Apple silicon
# alike, where the other brings a second set of CUDA libraries in beside
# torch's. Bounded below by the release `sfm.py` was written against.
COLMAP_REQUIREMENT = "pycolmap>=4.2,<5"
COLMAP_DOCS = "https://colmap.github.io/pycolmap/index.html"


def _version_of(package):
    importlib.invalidate_caches()
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return None


def colmap_status():
    """Where COLMAP stands: `ready`, `missing` or `busy`. Never imports it."""
    version = _version_of("pycolmap") or _version_of("pycolmap-cuda12")
    out = {"version": version, "docs": COLMAP_DOCS,
           "command": shell_line(install_command(_torch_facts()[0], requirement=COLMAP_REQUIREMENT))}
    if _STATE["busy"] == "colmap":
        return dict(out, state="busy")
    try:
        numbers = tuple(int(part) for part in version.split(".")[:2]) if version else None
    except ValueError:
        numbers = (4, 2)    # a source build with a name of its own: believed
    if numbers is None:
        return dict(out, state="missing", reason="COLMAP is not installed.")
    if not (4, 2) <= numbers < (5, 0):
        return dict(out, state="missing", reason=f"COLMAP {version} is installed; this needs 4.2 or newer.")
    return dict(out, state="ready")


def _pip(command, what):
    """Run a pip line, or raise with what it said."""
    log.info("[Continuity] installing %s: %s", what, shell_line(command))
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=INSTALL_SECONDS)
    except FileNotFoundError:
        raise SplatError("this ComfyUI's Python could not be started to run pip") from None
    except subprocess.TimeoutExpired:
        raise SplatError("pip did not finish in twenty minutes") from None
    if done.returncode != 0:
        said = _tail(done.stderr or done.stdout)
        if "No module named pip" in said:
            raise SplatError(f"this ComfyUI's Python has no pip; install {what} by hand with the line below")
        raise SplatError(f"pip could not install {what}:\n{said}")


def install_colmap():
    """Install COLMAP. -> `colmap_status()`. Off the queue, like `install`,
    and under the same lock: two pips in one Python undo each other."""
    if not _INSTALLING.acquire(blocking=False):
        raise SplatError("something is already being installed")
    try:
        if colmap_status()["state"] != "ready":
            _STATE["busy"] = "colmap"
            _pip(install_command(_torch_facts()[0], requirement=COLMAP_REQUIREMENT), "COLMAP")
    finally:
        _STATE["busy"] = None
        _INSTALLING.release()
    state = colmap_status()
    if state["state"] != "ready":
        raise SplatError("pip finished but COLMAP is still not found; restart ComfyUI and try again")
    return state


def _tail(text, lines=12):
    return "\n".join(str(text or "").strip().splitlines()[-lines:])


def _reason(text, lines=4):
    """The end of what COLMAP printed, without the stack trace. When a check
    fails in C++ the reason comes first and the frames after it, so a plain
    tail is addresses and nothing anybody could act on."""
    said = [line for line in str(text or "").splitlines()
            if line.strip() and not re.match(r"\s*(@\s+0x|PC: @|\*\*\* Check failure stack trace)", line)]
    return _tail("\n".join(said), lines) or _tail(text, lines)


def install(notify=None):
    """Install gsplat (if it is not here) and build its kernels. -> `status()`.

    Run off the event loop and off the queue: it spends no GPU while pip runs,
    and the build is a compiler, not a model. One at a time — a second press
    while the first is running is told so rather than started.

    The build runs in a child process for two reasons. A failed compile inside
    this one would leave gsplat's backend imported with `_C` set to None,
    cached in `sys.modules` until ComfyUI restarts, so a Build after fixing the
    toolkit would still fail. And whatever the compiler prints is caught there,
    where its last lines can be said under the button.
    """
    if not _INSTALLING.acquire(blocking=False):
        raise SplatError("something is already being installed")
    try:
        torch_version, cuda, available = _torch_facts()
        if not torch_version or not cuda or not available:
            raise SplatError("gsplat needs an NVIDIA GPU with a CUDA build of PyTorch; this ComfyUI has neither")
        if _gsplat_version() is None:
            _STATE["busy"] = "install"
            if notify:
                notify("install")
            _pip(install_command(torch_version), "gsplat")
            if _gsplat_version() is None:
                raise SplatError("pip finished but gsplat is still not importable; restart ComfyUI and try again")
        warm_up(notify)
        return status()
    finally:
        _STATE["busy"] = None
        _INSTALLING.release()


def warm_up(notify=None):
    """Build gsplat's kernels once, in a child process. Raises with the
    compiler's last lines when it cannot."""
    if _kernels_built():
        return
    if not _toolkit():
        raise SplatError("there is no CUDA toolkit (nvcc) here to build gsplat's kernels; "
                         f"install a prebuilt wheel for your PyTorch and CUDA from {GSPLAT_WHEELS}")
    _STATE["busy"] = "build"
    if notify:
        notify("build")
    try:
        done = subprocess.run([sys.executable, "-c", WARM_UP], capture_output=True, text=True,
                              timeout=WARM_UP_SECONDS)
    except subprocess.TimeoutExpired:
        raise SplatError("building gsplat's kernels took longer than forty-five minutes") from None
    if done.returncode != 0 or not _kernels_built():
        raise SplatError(f"gsplat's kernels could not be built:\n{_tail(done.stderr or done.stdout)}")


# ---- the arithmetic that needs no model ----------------------------------------

SH_C0 = 0.28209479177387814


def ply_bytes(positions, scales, rotations, opacities, sh):
    """Activated gaussians -> a binary INRIA-layout `.ply`, full SH.

    The same storage as core's `SplatToFile3D` (log scale, logit opacity,
    channel-major `f_rest`), built with one structured array rather than a
    tuple per gaussian: a trained scene is two million of them.
    """
    xyz = np.asarray(positions, dtype=np.float32).reshape(-1, 3)
    n = xyz.shape[0]
    if n == 0:
        raise SplatError("the splat came out empty")
    sh = np.asarray(sh, dtype=np.float32).reshape(n, -1, 3)
    f_dc = sh[:, 0, :]
    f_rest = sh[:, 1:, :].transpose(0, 2, 1).reshape(n, -1)
    opacity = np.clip(np.asarray(opacities, dtype=np.float32).reshape(n, 1), 1e-6, 1 - 1e-6)
    columns = [
        ("xyz", xyz),
        ("normal", np.zeros_like(xyz)),
        ("f_dc", f_dc),
        ("f_rest", f_rest),
        ("opacity", np.log(opacity / (1.0 - opacity))),
        ("scale", np.log(np.clip(np.asarray(scales, dtype=np.float32).reshape(n, 3), 1e-8, None))),
        ("rot", np.asarray(rotations, dtype=np.float32).reshape(n, 4)),
    ]
    names = (["x", "y", "z", "nx", "ny", "nz"] + [f"f_dc_{i}" for i in range(3)]
             + [f"f_rest_{i}" for i in range(f_rest.shape[1])]
             + ["opacity"] + [f"scale_{i}" for i in range(3)] + [f"rot_{i}" for i in range(4)])
    body = np.concatenate([values for _, values in columns], axis=1).astype("<f4")
    assert body.shape[1] == len(names)
    header = ("ply\nformat binary_little_endian 1.0\n" + f"element vertex {n}\n"
              + "".join(f"property float {name}\n" for name in names) + "end_header\n")
    return header.encode("ascii") + np.ascontiguousarray(body).tobytes()


def splat_bytes(positions, scales, rotations, opacities, sh, ranked=True):
    """Activated gaussians -> the 32-byte-a-gaussian `.splat` the bench's
    viewer reads (antimatter15's layout): position and linear scale as float32,
    base colour and opacity as bytes, the rotation as four bytes, w first.

    Sorted largest and most opaque first, so a viewer that has only loaded
    part of the file shows the part that matters — unless not `ranked`: a
    snapshot of a build keeps the order it was given (`splatlive.py`).
    """
    xyz = np.asarray(positions, dtype=np.float32).reshape(-1, 3)
    n = xyz.shape[0]
    scale = np.asarray(scales, dtype=np.float32).reshape(n, 3)
    alpha = np.asarray(opacities, dtype=np.float32).reshape(n)
    rgb = 0.5 + SH_C0 * np.asarray(sh, dtype=np.float32).reshape(n, -1, 3)[:, 0, :]
    quat = np.asarray(rotations, dtype=np.float32).reshape(n, 4)
    quat = quat / np.clip(np.linalg.norm(quat, axis=1, keepdims=True), 1e-12, None)
    order = np.argsort(-(scale.prod(axis=1) * alpha), kind="stable") if ranked else slice(None)
    record = np.empty(n, dtype=[("pos", "<f4", 3), ("scale", "<f4", 3), ("rgba", "u1", 4), ("rot", "u1", 4)])
    record["pos"] = xyz[order]
    record["scale"] = scale[order]
    record["rgba"][:, :3] = np.clip(np.round(rgb[order] * 255.0), 0, 255)
    record["rgba"][:, 3] = np.clip(np.round(alpha[order] * 255.0), 0, 255)
    record["rot"] = np.clip(np.round(quat[order] * 128.0 + 128.0), 0, 255)
    return record.tobytes()


def sharpness(grey):
    """How sharp a greyscale frame is: the variance of its Laplacian. Motion
    blur is the commonest fault in handheld footage, and a blurred view
    teaches the trainer a blurred scene."""
    g = np.asarray(grey, dtype=np.float32)
    if g.shape[0] < 3 or g.shape[1] < 3:
        return 0.0
    lap = (g[1:-1, :-2] + g[1:-1, 2:] + g[:-2, 1:-1] + g[2:, 1:-1] - 4.0 * g[1:-1, 1:-1])
    return float(lap.var())


def pick(scores, count):
    """The sharpest frame of each of `count` equal stretches of a clip.

    `scores` is one sharpness per decoded frame, in order. -> sorted indices,
    at most `count`, at most one per stretch — even coverage first, sharpness
    second, because a scene posed from twelve sharp frames of its first second
    is worse than one posed from soft frames of all of it.
    """
    total = len(scores)
    if total == 0:
        return []
    count = max(1, min(count, total))
    bounds = np.linspace(0, total, count + 1)
    chosen = []
    for start, end in zip(bounds[:-1], bounds[1:]):
        lo, hi = int(math.floor(start)), max(int(math.floor(start)) + 1, int(math.floor(end)))
        window = scores[lo:hi]
        chosen.append(lo + int(np.argmax(window)))
    return sorted(set(chosen))


def scaled_intrinsics(K, source, target):
    """A pixel-space camera matrix for `source` (w, h) restated for `target`."""
    K = np.array(K, dtype=np.float64, copy=True)
    sx, sy = target[0] / source[0], target[1] / source[1]
    K[0, 0] *= sx
    K[0, 2] *= sx
    K[1, 1] *= sy
    K[1, 2] *= sy
    return K


def train_size(width, height, long_edge):
    """The size gsplat trains at: the source shrunk to `long_edge`, never grown,
    on an even grid."""
    scale = min(1.0, long_edge / max(width, height))
    return max(2, int(round(width * scale / 2)) * 2), max(2, int(round(height * scale / 2)) * 2)


# ---- the shelf ----------------------------------------------------------------

# Beside each splat, in a dot folder the picker and the gallery skip: the copy
# the viewer reads and the record of how it was made.
KEPT = ".splat"


def _shelf_dir():
    import folder_paths

    return os.path.join(folder_paths.get_output_directory(), *SPLATS.split("/"))


def _write(directory, name, data):
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, name)
    temporary = path + ".part"
    with open(temporary, "wb") as handle:
        handle.write(data)
    os.replace(temporary, path)


def _free_stem(directory, base):
    """A stem nothing on the shelf uses yet, counted like the benches count."""
    taken = lambda s: any(os.path.exists(os.path.join(directory, s + ext)) for ext in (".ply", ".spz"))  # noqa: E731
    name, index = base, 2
    while taken(name):
        name = f"{base}-{index}"
        index += 1
    return name


def save(gaussians, settings, extra):
    """Write one finished splat: `.ply` (full quality), `.spz` (small, for the
    web and ComfyUI's own 3D preview), and the viewer's copy with its record.
    -> the result the frontend reads.
    """
    positions, scales, rotations, opacities, sh = gaussians
    directory = _shelf_dir()
    name = _free_stem(directory, settings["name"])
    _write(directory, f"{name}.ply", ply_bytes(*gaussians))
    try:
        import torch
        from comfy_extras.nodes_gaussian_splat import _gaussian_spz_bytes

        tensors = [torch.from_numpy(np.ascontiguousarray(a)) for a in gaussians]
        _write(directory, f"{name}.spz", _gaussian_spz_bytes(*tensors))
        spz = True
    except Exception:  # noqa: BLE001 — the .ply is the splat; the .spz is a convenience
        log.warning("[Continuity] the .spz copy of %s could not be written", name, exc_info=True)
        spz = False
    kept = os.path.join(directory, KEPT)
    _write(kept, f"{name}.splat", splat_bytes(*gaussians))
    record = {"mode": settings["mode"], "count": int(len(positions)),
              "settings": {key: settings[key] for key in DEFAULTS},
              "sources": settings["sources"], "made": time.time(), **extra}
    _write(kept, f"{name}.json", json.dumps(record, indent=1, sort_keys=True).encode("utf-8"))
    folder = SPLATS
    files = {"ply": {"filename": f"{name}.ply", "subfolder": folder, "type": "output"},
             "view": {"filename": f"{name}.splat", "subfolder": f"{folder}/{KEPT}", "type": "output"}}
    if spz:
        files["spz"] = {"filename": f"{name}.spz", "subfolder": folder, "type": "output"}
    return {"name": name, "folder": folder, "files": files, **record}


def shelf():
    """Every splat on the shelf, newest first: `[{name, files, ...record}]`.
    Walks a folder — run it off the event loop."""
    directory = _shelf_dir()
    try:
        names = [entry for entry in os.listdir(directory) if entry.lower().endswith(".ply")]
    except OSError:
        return []
    rows = []
    for filename in names:
        name = filename[:-4]
        path = os.path.join(directory, filename)
        viewer = os.path.join(directory, KEPT, f"{name}.splat")
        try:
            with open(os.path.join(directory, KEPT, f"{name}.json"), encoding="utf-8") as handle:
                record = json.load(handle)
            if not isinstance(record, dict):
                record = {}
        except (OSError, ValueError):
            record = {}
        files = {"ply": {"filename": filename, "subfolder": SPLATS, "type": "output"}}
        if os.path.exists(viewer):
            files["view"] = {"filename": f"{name}.splat", "subfolder": f"{SPLATS}/{KEPT}", "type": "output"}
        if os.path.exists(os.path.join(directory, f"{name}.spz")):
            files["spz"] = {"filename": f"{name}.spz", "subfolder": SPLATS, "type": "output"}
        try:
            mtime = os.stat(path).st_mtime
        except OSError:
            continue
        rows.append({**record, "name": name, "folder": SPLATS, "files": files, "mtime": mtime})
    rows.sort(key=lambda row: row["mtime"], reverse=True)
    return rows


# ---- running it ----------------------------------------------------------------


def _say(token, stage, **extra):
    """A line for the bench about what the job is doing, on the websocket.

    The queue's own bar says how far; this says *what*, which for a job of
    four very different stages is most of what somebody watching wants to
    know. Addressed by the token the bench sent, since a job does not know its
    own prompt id.
    """
    if not token:
        return
    try:
        from server import PromptServer

        PromptServer.instance.send_sync("continuity_splat", {"token": token, "stage": stage, **extra})
    except Exception:  # noqa: BLE001 — a missed line is not worth a failed job
        pass


def _interrupted():
    import comfy.model_management

    comfy.model_management.throw_exception_if_processing_interrupted()


def run(body, tell=None):
    """One splat, on the queue. -> `save`'s result. See `routes/splat.py`."""
    settings = spec(body)
    tell = tell or (lambda fraction: None)
    models = catalogue()
    absent = missing(settings, models)
    if absent:
        raise SplatError("missing " + ", ".join(f"{e['folder']}/{e['file']}" for e in absent))
    files = {role: models[role]["file"] for role in models}
    began = time.time()
    try:
        if settings["mode"] == "object":
            gaussians, extra = _object(settings, files, tell)
        else:
            state = status()
            if state["state"] != "ready":
                raise SplatError(state.get("reason") or "gsplat is not ready")
            gaussians, extra = _scene(settings, files, tell)
    finally:
        splatlive.drop(settings["token"])
    _say(settings["token"], "save")
    result = save(gaussians, settings, dict(extra, seconds=round(time.time() - began, 1)))
    tell(1.0)
    return result


def _resolve(path):
    from . import media

    try:
        return media.resolve(path)
    except media.MediaError as exc:
        raise SplatError(str(exc)) from None


# ---- Object: one picture, through TripoSplat ------------------------------------


def _object_models(settings, files):
    """The four (or five) models the Object path runs, held between presses —
    `bench.hold`, so a second build of a different picture loads nothing, and
    `jobs.release_all` gives the GPU back after each one."""
    from . import bench

    model = settings["model"]
    key = (files[model], files[f"{model}_decoder"], files["dino"], files["flux2_vae"])

    def load():
        import nodes

        return (nodes.UNETLoader().load_unet(files[model], "default")[0],
                nodes.VAELoader().load_vae(files[f"{model}_decoder"])[0],
                nodes.CLIPVisionLoader().load_clip(files["dino"])[0],
                nodes.VAELoader().load_vae(files["flux2_vae"])[0])

    return bench.hold("splat-object", key, load)


def _cutout_model(name):
    from . import bench

    def load():
        from comfy_extras.nodes_bg_removal import LoadBackgroundRemovalModel

        return LoadBackgroundRemovalModel.execute(name).args[0]

    return bench.hold("splat-cutout", name, load)


def _picture(path, keep):
    """The picture as an IMAGE and its foreground as a MASK (1 = subject).

    A kept background means the picture carries its own cut-out, in its alpha.
    """
    import torch
    from PIL import Image, ImageOps

    with Image.open(path) as opened:
        picture = ImageOps.exif_transpose(opened).convert("RGBA")
    rgba = torch.from_numpy(np.asarray(picture).copy()).float().div_(255.0)
    image = rgba[..., :3].unsqueeze(0)
    if keep:
        alpha = rgba[..., 3]
        if float(alpha.min()) > 0.98:
            raise SplatError("this picture has no transparency to cut out along — let the bench remove the background")
        return image, alpha.unsqueeze(0)
    return image, None


def _object(settings, files, tell):
    import nodes
    from comfy_extras.nodes_bg_removal import RemoveBackground
    from comfy_extras.nodes_triposplat import (TripoSplatConditioning, TripoSplatPreprocessImage,
                                                VAEDecodeTripoSplat)

    token = settings["token"]
    path = _resolve(settings["sources"][0])
    keep = settings["background"] == "keep"
    _say(token, "cutout")
    image, mask = _picture(path, keep)
    if mask is None:
        mask = RemoveBackground.execute(_cutout_model(files["cutout"]), image).args[0]
    if float(mask.max()) < 0.5:
        raise SplatError("nothing in this picture stood out from its background to build")
    tell(0.08)
    _interrupted()
    prepared = TripoSplatPreprocessImage.execute(image, mask, OBJECT_ERODE, OBJECT_SIZE).args[0]

    _say(token, "load")
    unet, decoder, dino, flux_vae = _object_models(settings, files)
    tell(0.15)
    _say(token, "encode", picture=_jpeg(prepared[0].cpu().numpy()))
    positive, negative, latent = TripoSplatConditioning.execute(dino, flux_vae, prepared).args
    _interrupted()
    _say(token, "sample")
    sampled = nodes.common_ksampler(_watched(unet, decoder, settings) if token else unet, settings["seed"], OBJECT_STEPS, OBJECT_CFG,
                                    OBJECT_SAMPLER[0], OBJECT_SAMPLER[1], positive, negative, latent)[0]
    _interrupted()
    _say(token, "decode")
    splat = VAEDecodeTripoSplat.execute(sampled, decoder, settings["gaussians"], settings["seed"]).args[0]
    count = int(splat.counts[0]) if splat.counts is not None else splat.positions.shape[1]
    gaussians = tuple(t[0, :count].float().cpu().numpy() for t in
                      (splat.positions, splat.scales, splat.rotations, splat.opacities, splat.sh))
    preview = _jpeg(prepared[0].cpu().numpy())
    return gaussians, {"picture": preview}


# What each sampling step's look at the splat is decoded at: core's own numbers
# for its preview node. Coarse, and a fraction of a step.
LOOK_LEVEL, LOOK_GAUSSIANS = 5, 16384
LOOK_SHARE = 0.25         # the most of the sampling's time that looking may take


def _watched(unet, decoder, settings):
    """The model, sending the bench the splat as it stands after each step.

    Core's `TripoSplatSamplingPreview` does this and draws a picture of it on
    the server; the bench wants the gaussians, to turn and to move, so this is
    that node's wrapper with a different last line. One seed for every decode:
    the octree is sampled in order from it, which is what keeps most gaussians
    where they were from one step to the next.

    A look is worth nothing beside the splat, so one that fails is the last
    one, and on a machine where decoding is slow, steps go by without.
    """
    import comfy.model_management as mm
    import comfy.patcher_extension
    import torch

    token = settings["token"]
    network = decoder.first_stage_model
    state = {"on": True, "loaded": False, "free": 0.0}

    def look(step, x0, total):
        began = time.monotonic()
        if not state["on"] or step + 1 >= total or began < state["free"]:
            _say(token, "sample", step=step + 1, steps=total)
            return
        try:
            from comfy.ldm.triposplat.preview import _extract_latent

            latent = _extract_latent(x0)
            if not state["loaded"]:
                points = LOOK_GAUSSIANS // network.gaussians_per_point
                memory = (latent.shape[1] * 4 + points * 10) * network.gs.model_channels * mm.dtype_size(decoder.vae_dtype)
                mm.load_models_gpu(mm.loaded_models(only_currently_used=True) + [decoder.patcher], memory_required=memory)
                state["loaded"] = True
            generator = torch.Generator(device="cpu").manual_seed(settings["seed"])
            splat = network.decode(latent.to(decoder.device, decoder.vae_dtype), num_gaussians=LOOK_GAUSSIANS,
                                   level=LOOK_LEVEL, generator=generator)[0].render_tensors()
            splatlive.put(token, "splat", splat_bytes(*(t.float().cpu().numpy() for t in splat), ranked=False))
            now = time.monotonic()
            state["free"] = now + (now - began) * (1 / LOOK_SHARE - 1)
            _say(token, "sample", step=step + 1, steps=total, live=True)
        except Exception as exc:  # noqa: BLE001 — watching must not cost the build
            state["on"] = False
            log.warning("[Continuity] the splat cannot be shown while it is sampled: %s", exc)

    def wrapper(executor, *args, **kwargs):
        # outer_sample(noise, latent_image, sampler, sigmas, denoise_mask, callback, disable_pbar, seed)
        args = list(args)
        theirs = args[5] if len(args) > 5 else kwargs.get("callback")

        def callback(step, x0, x, total):
            if theirs is not None:
                theirs(step, x0, x, total)
            look(step, x0, total)

        if len(args) > 5:
            args[5] = callback
        else:
            kwargs["callback"] = callback
        return executor(*args, **kwargs)

    watched = unet.clone()
    watched.add_wrapper_with_key(comfy.patcher_extension.WrappersMP.OUTER_SAMPLE, "continuity_splat_live", wrapper)
    return watched


def _contact_sheet(token, stage, pictures, count, **extra):
    """Every view on one page, for the stage to lay out and then to put where
    COLMAP or DA3 says each was taken. Nice to have: never a reason to fail."""
    if not token:
        return
    try:
        data, layout = splatlive.sheet(pictures, count)
        splatlive.put(token, "sheet", data, "image/jpeg")
        _say(token, stage, sheet=layout, **extra)
    except Exception as exc:  # noqa: BLE001
        log.warning("[Continuity] the views could not be laid out for the bench: %s", exc)


def _reopened(paths, long_edge=splatlive.CELL):
    """Each picture, read no bigger than a thumbnail of it needs."""
    from PIL import Image

    for path in paths:
        _interrupted()
        with Image.open(path) as opened:
            opened.draft("RGB", (long_edge, long_edge))
            yield opened.convert("RGB")


def _jpeg(frame, long_edge=384):
    """A small JPEG of a frame, as base64 — the record's thumbnail and the
    picture the bench shows while training."""
    import base64
    import io

    from PIL import Image

    array = np.asarray(frame)
    if array.dtype != np.uint8:
        array = np.clip(np.round(array * 255.0), 0, 255).astype(np.uint8)
    picture = Image.fromarray(array)
    picture.thumbnail((long_edge, long_edge))
    buffer = io.BytesIO()
    picture.save(buffer, "JPEG", quality=80)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


# ---- Scene: footage of a place, posed by DA3 and trained by gsplat --------------


# Frames are decoded no bigger than this — DA3 reads 504, and the trainer at
# most High's long edge — so a 4K clip is not held at 4K.
DECODE_LONG_EDGE = 1600
# Each stretch of a clip is judged on frames this small: sharpness at this
# size still finds the blurred frame, and costs nothing.
JUDGE_LONG_EDGE = 320


def _clip_frames(path, count, trim):
    """The sharpest frame of each of `count` stretches of a clip, uint8 RGB,
    upright, no bigger than `DECODE_LONG_EDGE`.

    One pass of decoding: every frame in the cut is scored small and only the
    best of each stretch so far is kept large, so memory is `count` frames and
    not the clip.
    """
    import av
    from PIL import Image

    from . import media

    with av.open(path) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        rotation = media.stream_rotation(container, stream)
        duration = float(stream.duration * stream.time_base) if stream.duration and stream.time_base else (
            float(container.duration) / 1e6 if container.duration else None)
        frames_total = stream.frames or (int(duration * float(stream.average_rate)) if duration and stream.average_rate else 0)
        start, end = (trim or (0.0, duration or float("inf")))
        if trim and stream.time_base:
            try:
                container.seek(int(start / stream.time_base), stream=stream)
            except Exception:  # noqa: BLE001 — decode from the top instead
                container.seek(0)
        span = (min(end, duration) - start) if duration else None
        expected = int(span * float(stream.average_rate)) if span and stream.average_rate else frames_total
        expected = max(expected, count)
        stretch = expected / count
        best = {}   # stretch index -> (score, frame)
        index = 0
        for frame in container.decode(stream):
            when = float(frame.pts * frame.time_base) if frame.pts is not None and frame.time_base else None
            if when is not None and when < start:
                continue
            if when is not None and when > end:
                break
            slot = min(count - 1, int(index / stretch))
            index += 1
            picture = frame.to_image()
            small = picture.copy()
            small.thumbnail((JUDGE_LONG_EDGE, JUDGE_LONG_EDGE))
            score = sharpness(np.asarray(small.convert("L"), dtype=np.float32))
            if slot not in best or score > best[slot][0]:
                big = picture
                if max(big.size) > DECODE_LONG_EDGE:
                    big = big.copy()
                    big.thumbnail((DECODE_LONG_EDGE, DECODE_LONG_EDGE), Image.LANCZOS)
                best[slot] = (score, media.turned(np.asarray(big.convert("RGB")), rotation))
    frames = [best[slot][1] for slot in sorted(best)]
    if len(frames) < MIN_VIEWS:
        raise SplatError(f"the clip gave only {len(frames)} frames; a scene needs at least {MIN_VIEWS}")
    return frames


# COLMAP is handed this many frames of each second of a clip. A slow orbit
# moves a few degrees between two of them, which is close enough to match and
# far enough apart to triangulate; every frame would be the same view again.
FRAMES_A_SECOND = 6
# The corners COLMAP looks for in a picture. Its default is twice this, at four
# times the matching, for cameras no better.
FEATURES = 4096
FOCAL_35MM = 0xA405       # EXIF: the focal length a 35 mm camera would need


def _clip_seconds(path, trim):
    import av

    with av.open(path) as container:
        stream = container.streams.video[0]
        whole = float(stream.duration * stream.time_base) if stream.duration and stream.time_base else (
            float(container.duration) / 1e6 if container.duration else 0.0)
    if trim:
        return max(0.0, min(trim[1], whole or trim[1]) - trim[0])
    return whole


def lens(size, exif):
    """What tells one camera from another: pictures that agree on all of it
    share their focal length and distortion, which is what lets forty views
    settle one lens instead of one view guessing its own. `exif` is the EXIF
    sub-block."""
    # As text: a camera that wrote 0/0 for its focal length has written NaN,
    # which as a number equals nothing, itself included.
    return (*size, *(str(exif.get(tag) or "") for tag in (0x920A, FOCAL_35MM, 0xA434)))


def _photo_work(paths, folder):
    """The photographs as COLMAP reads them: upright, one folder a camera,
    named in the order they were given, and still saying their focal length.
    Any shape and any mix, unlike `_photo_frames`."""
    from PIL import Image, ImageOps

    cameras = {}
    for index, path in enumerate(paths):
        _interrupted()
        with Image.open(path) as opened:
            block = dict(opened.getexif().get_ifd(0x8769))
            picture = ImageOps.exif_transpose(opened).convert("RGB")
        key = lens(picture.size, block)
        picture.thumbnail((DECODE_LONG_EDGE, DECODE_LONG_EDGE), Image.LANCZOS)
        camera = cameras.setdefault(key, f"c{len(cameras):03d}")
        os.makedirs(os.path.join(folder, camera), exist_ok=True)
        exif = Image.Exif()
        if block.get(FOCAL_35MM):
            exif.get_ifd(0x8769)[FOCAL_35MM] = int(block[FOCAL_35MM])
        picture.save(os.path.join(folder, camera, f"{index:05d}.jpg"), "JPEG", quality=97, exif=exif)


def _photo_frames(paths):
    """Several photographs of one place, upright, all one size.

    DA3 reads its views as one batch, so they share a shape. Photographs of
    one shape at different sizes are brought to the first one's size; a
    portrait among landscapes is refused rather than squashed.
    """
    from PIL import Image

    from . import bench

    frames = [bench.fit(bench.open_image(path), DECODE_LONG_EDGE) for path in paths]
    height, width = frames[0].shape[:2]
    out = []
    for path, frame in zip(paths, frames):
        h, w = frame.shape[:2]
        if abs(w / h - width / height) > 0.02 * (width / height):
            raise SplatError(f"{os.path.basename(path)} is a different shape from the first picture; "
                             "a scene's pictures must all be one shape")
        if (w, h) != (width, height):
            frame = np.asarray(Image.fromarray(frame).resize((width, height), Image.LANCZOS))
        out.append(frame)
    return out


def _da3_model(name):
    from . import bench

    def load():
        import comfy.sd

        return comfy.sd.load_diffusion_model(bench.model_path(("geometry_estimation",), name))

    return bench.hold("splat-da3", name, load)


def _pose(frames, model_name):
    """DA3 multi-view over every frame at once. -> (depth (S,h,w), confidence
    (S,h,w), world-to-camera (S,4,4), intrinsics (S,3,3) at (w,h), (w, h)),
    numpy, all at DA3's working size.

    Called on the diffusion model directly rather than through `DA3Inference`:
    the node resamples depth back to the source size but leaves the camera
    matrices at the size the model worked at, and the two have to agree.
    """
    import comfy.model_management as mm
    import torch
    from comfy.ldm.depth_anything_3 import preprocess as da3

    patcher = _da3_model(model_name)
    mm.load_model_gpu(patcher)
    diffusion = patcher.model.diffusion_model
    if getattr(diffusion, "cam_dec", None) is None:
        raise SplatError(f"{model_name} cannot pose a scene — only DA3 Small and Base have a camera "
                         "decoder. Download depth_anything_3_base.safetensors.")
    device = mm.get_torch_device()
    dtype = diffusion.dtype if diffusion.dtype is not None else torch.float32
    batch = torch.from_numpy(np.stack(frames)).float().div_(255.0)
    x = da3.preprocess_image(batch.to(device), process_res=DA3_RESOLUTION).to(dtype=dtype).unsqueeze(0)
    with torch.no_grad():
        out = diffusion(x, use_ray_pose=False, ref_view_strategy="saddle_balanced")
    height, width = x.shape[-2:]
    depth = out["depth"].float().reshape(-1, height, width).cpu().numpy()
    confidence = (out["depth_conf"].float().reshape(-1, height, width).cpu().numpy()
                  if "depth_conf" in out else np.ones_like(depth))
    w2c = out["extrinsics"][0].float().cpu().numpy()
    w2c = np.concatenate([w2c, np.tile(np.array([[[0, 0, 0, 1]]], dtype=np.float32), (len(w2c), 1, 1))], axis=1)
    intrinsics = out["intrinsics"][0].float().cpu().numpy()
    del out, x
    mm.soft_empty_cache()
    return depth, confidence, w2c, intrinsics, (int(width), int(height))


def seed_points(depth, confidence, w2c, intrinsics, colours, budget, rng, keep=0.7):
    """The trainer's first gaussians, from posed depth. Pure numpy.

    Each view's pixels are lifted along their rays to their depth and carried
    into the world by the inverse of the view's pose. The least confident
    `1 - keep` of each view are dropped (DA3's confidence is lowest on edges,
    sky and reflections, which are exactly the places a lifted point is
    wrong), and what remains is sampled down to `budget` across all views.
    `colours` is (S, h, w, 3) uint8 at the same size as `depth`.

    -> (points (N,3), rgb (N,3) in 0..1, footprint (N,)), the footprint being
    how wide one pixel is at that depth: the size a gaussian has to start at
    to cover the pixel it came from.
    """
    views, height, width = depth.shape
    per_view = max(1, budget // views)
    ys, xs = np.mgrid[0:height, 0:width].astype(np.float32)
    pixels = np.stack([xs + 0.5, ys + 0.5, np.ones_like(xs)], axis=-1).reshape(-1, 3)
    points, rgb, footprint = [], [], []
    for view in range(views):
        d = depth[view].reshape(-1)
        c = confidence[view].reshape(-1)
        good = np.isfinite(d) & (d > 0)
        if good.sum() == 0:
            continue
        floor = np.quantile(c[good], 1.0 - keep)
        chosen = np.flatnonzero(good & (c >= floor))
        # A point sampled out of many stands for all of them: its gaussian
        # starts wide enough to cover the pixels it was chosen to represent.
        spread = 1.0
        if chosen.size > per_view:
            spread = math.sqrt(chosen.size / per_view)
            chosen = rng.choice(chosen, per_view, replace=False)
        K = intrinsics[view].astype(np.float64)
        rays = pixels[chosen] @ np.linalg.inv(K).T
        camera = rays * d[chosen, None]
        c2w = np.linalg.inv(w2c[view].astype(np.float64))
        world = camera @ c2w[:3, :3].T + c2w[:3, 3]
        points.append(world.astype(np.float32))
        rgb.append(colours[view].reshape(-1, 3)[chosen].astype(np.float32) / 255.0)
        footprint.append((d[chosen] / float(K[0, 0]) * spread).astype(np.float32))
    if not points:
        raise SplatError("DA3 found no depth it was confident of in any frame")
    return np.concatenate(points), np.concatenate(rgb), np.concatenate(footprint)


def scene_scale(w2c, points):
    """How big the scene is, for the learning rates and the trainer's limits:
    gsplat's own measure (the spread of the cameras about their centre, plus a
    tenth), floored by the depth of the scene for footage that hardly moved."""
    centres = np.linalg.inv(w2c.astype(np.float64))[:, :3, 3]
    middle = centres.mean(axis=0)
    spread = float(np.linalg.norm(centres - middle, axis=1).max()) * 1.1
    depthwise = float(np.median(np.linalg.norm(points - middle, axis=1))) * 0.5
    return max(spread, depthwise, 1e-3)


def _ssim(a, b):
    """Structural similarity of two (B,3,H,W) batches, the 11-tap Gaussian
    window the 3DGS papers use. Torch only — no torchmetrics in a ComfyUI."""
    import torch
    import torch.nn.functional as F

    size, sigma = 11, 1.5
    axis = torch.arange(size, dtype=a.dtype, device=a.device) - size // 2
    g = torch.exp(-(axis ** 2) / (2 * sigma ** 2))
    g = g / g.sum()
    window = (g[:, None] @ g[None, :]).expand(3, 1, size, size).contiguous()
    blur = lambda t: F.conv2d(t, window, padding=size // 2, groups=3)  # noqa: E731
    mu_a, mu_b = blur(a), blur(b)
    var_a = blur(a * a) - mu_a ** 2
    var_b = blur(b * b) - mu_b ** 2
    cov = blur(a * b) - mu_a * mu_b
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    value = ((2 * mu_a * mu_b + c1) * (2 * cov + c2)) / ((mu_a ** 2 + mu_b ** 2 + c1) * (var_a + var_b + c2))
    return value.mean()


# The trainer's numbers: gsplat's `simple_trainer` with its MCMC strategy,
# which is the configuration its own benchmarks report and the one with a cap
# on how many gaussians there can be — a bench that may be handed an hour of
# footage needs a ceiling more than it needs the last tenth of a dB.
LR = {"means": 1.6e-4, "scales": 5e-3, "quats": 1e-3, "opacities": 5e-2, "sh0": 2.5e-3, "shN": 2.5e-3 / 20}
SH_DEGREE = 3
SH_EVERY = 1000           # one more SH degree each this many steps
SSIM_WEIGHT = 0.2
OPACITY_REG, SCALE_REG = 0.01, 0.01
INIT_OPACITY = 0.5
EXPOSURE_LR, EXPOSURE_REG = 1e-3, 0.1
TRAIN_DEVICE = "cuda"     # gsplat has no other; the suite trains a stand-in on the CPU
PREVIEW_EVERY = 250       # steps between the pictures the bench is sent while training


def _scene(settings, files, tell):
    import comfy.model_management as mm

    token = settings["token"]
    paths = [_resolve(path) for path in settings["sources"]]
    who = poser(settings, colmap_status()["state"] == "ready")
    said = {}
    if who == "colmap":
        try:
            posed = _by_colmap(paths, settings, tell)
        except SplatError as exc:
            if settings["cameras"] != "auto":
                raise
            # Said in the record too, so the bench can say why a folder of
            # photographs was built from three dozen of them.
            log.info("[Continuity] COLMAP could not pose this scene, using Depth Anything 3: %s", exc)
            said = {"fallback": str(exc)}
            who = "da3"
            try:
                posed = _by_da3(paths, settings, files, tell)
            except SplatError as also:
                raise SplatError(f"{exc}. Depth Anything 3 could not either: {also}") from None
    else:
        posed = _by_da3(paths, settings, files, tell)
    points, rgb, footprint, images, w2c, Ks, photos, counted = posed
    quality = QUALITY[who][settings["quality"]]
    scale = scene_scale(w2c, points)
    preview = _jpeg(images[0])

    # The GPU is the trainer's now: DA3 and anything a render left loaded go.
    mm.unload_all_models()
    mm.soft_empty_cache()

    start = first_camera(w2c[0], points)
    _say(token, "train", steps=quality["steps"], camera=start,
         cameras=splatlive.cameras(w2c, Ks, [(i.shape[1], i.shape[0]) for i in images], photos))
    gaussians, psnr = _train(points, rgb, footprint, images, w2c.astype(np.float32), Ks, scale,
                             quality, settings, tell, who == "colmap")
    return gaussians, {
        "views": len(images), "steps": quality["steps"], "psnr": round(psnr, 2), "cameras": who,
        "size": [int(images[0].shape[1]), int(images[0].shape[0])], "picture": preview,
        "camera": first_camera(w2c[0], gaussians[0]), **counted, **said}


def _by_da3(paths, settings, files, tell):
    """A few dozen views, posed by DA3 in one pass, seeded from its depth.
    -> what `_scene` trains from: (points, rgb, footprint, images, w2c, Ks,
    each view's place on the contact sheet, what to add to the record)."""
    import torch
    from PIL import Image

    token = settings["token"]
    quality = QUALITY["da3"][settings["quality"]]
    _say(token, "frames")
    if settings["kinds"][0] == "video":
        frames = _clip_frames(paths[0], quality["frames"], settings["trim"])
    else:
        frames = _photo_frames(_sharpest(paths, quality["frames"]))
    tell(0.05)
    _interrupted()

    _say(token, "pose", views=len(frames))
    _contact_sheet(token, "pose", (Image.fromarray(f) for f in frames), len(frames), views=len(frames))
    try:
        depth, confidence, w2c, K_pose, pose_size = _pose(frames, files["da3"])
    except torch.cuda.OutOfMemoryError:
        raise SplatError(f"posing {len(frames)} views ran out of GPU memory — try Draft") from None
    tell(0.12)
    _interrupted()

    # The colours of the seed points, at DA3's size, so each point takes the
    # colour of the pixel whose depth placed it.
    colours = np.stack([np.asarray(Image.fromarray(f).resize(pose_size, Image.BILINEAR)) for f in frames])
    points, rgb, footprint = seed_points(depth, confidence, w2c, K_pose, colours,
                                         budget=min(quality["cap"] // 2, 600_000),
                                         rng=np.random.default_rng(settings["seed"]))
    # The trainer's own view of the frames: shrunk to the quality's size, the
    # cameras restated for that size.
    size = train_size(frames[0].shape[1], frames[0].shape[0], quality["long_edge"])
    images = [np.asarray(Image.fromarray(f).resize(size, Image.LANCZOS)) for f in frames]
    Ks = np.stack([scaled_intrinsics(K, pose_size, size) for K in K_pose]).astype(np.float32)
    return points, rgb, footprint, images, w2c, Ks, range(len(images)), {}


def _sharpest(paths, count):
    """At most `count` of the photographs, evenly through them, the sharpest of
    each stretch. Read one at a time and small: there may be five hundred."""
    if len(paths) <= count:
        return paths
    from PIL import Image

    scores = []
    for path in paths:
        _interrupted()
        with Image.open(path) as opened:
            opened.draft("L", (JUDGE_LONG_EDGE, JUDGE_LONG_EDGE))
            small = opened.convert("L")
        small.thumbnail((JUDGE_LONG_EDGE, JUDGE_LONG_EDGE))
        scores.append(sharpness(np.asarray(small, dtype=np.float32)))
    return [paths[i] for i in pick(scores, count)]


def _by_colmap(paths, settings, tell):
    """Up to hundreds of views, posed by COLMAP, seeded from its points.
    -> as `_by_da3`."""
    import tempfile

    from PIL import Image

    token = settings["token"]
    quality = QUALITY["colmap"][settings["quality"]]
    work = tempfile.mkdtemp(prefix="continuity-sfm-")
    try:
        _say(token, "frames")
        images = os.path.join(work, "images")
        film = settings["kinds"][0] == "video"
        if film:
            wanted = int(math.ceil(_clip_seconds(paths[0], settings["trim"]) * FRAMES_A_SECOND))
            count = min(quality["frames"], max(48, wanted))
            os.makedirs(os.path.join(images, "c000"))
            for index, frame in enumerate(_clip_frames(paths[0], count, settings["trim"])):
                Image.fromarray(frame).save(os.path.join(images, "c000", f"{index:05d}.jpg"), "JPEG", quality=97)
        else:
            _photo_work(_sharpest(paths, quality["frames"]), images)
        # By file name, which is the order they were given: the folder in front
        # is only which camera took it.
        views = sorted((os.path.join(at, name) for at, _, names in os.walk(images) for name in names),
                       key=os.path.basename)
        _contact_sheet(token, "features", _reopened(views), len(views), done=0, total=len(views))
        tell(0.03)
        with open(os.path.join(work, "job.json"), "w", encoding="utf-8") as handle:
            json.dump({"features": FEATURES, "sequence": film}, handle)
        _photogrammetry(work, token, tell)
        with np.load(os.path.join(work, "result.npz")) as answer:
            solved = {key: answer[key] for key in answer.files}
        placed, total = len(solved["names"]), int(solved["total"])
        # A folder with some strangers in it is still a scene; one where most
        # pictures found no place is not the scene somebody meant.
        if placed < MIN_VIEWS or (settings["cameras"] == "auto" and placed < total / 2):
            raise SplatError(f"COLMAP could place only {placed} of {total} views — it needs pictures that overlap "
                             "by more than half, taken from different spots, with nothing moving in them")
        from . import sfm

        w2c, points = sfm.level(solved["w2c"], solved["points"], scene_scale)
        if len(points) < 100:
            raise SplatError("COLMAP found too few points in this scene to start from")
        frames, Ks = [], []
        for name, K, was in zip(solved["names"], solved["K"], solved["size"]):
            with Image.open(os.path.join(work, "flat", "images", *str(name).split("/"))) as opened:
                size = train_size(*opened.size, quality["long_edge"])
                frames.append(np.asarray(opened.convert("RGB").resize(size, Image.LANCZOS)))
            Ks.append(scaled_intrinsics(K, tuple(was), size))
        photo = {os.path.basename(path): index for index, path in enumerate(views)}
        photos = [photo[str(name).split("/")[-1]] for name in solved["names"]]
    finally:
        shutil.rmtree(work, ignore_errors=True)
    points = points.astype(np.float32)
    return (points, solved["rgb"].astype(np.float32) / 255.0, spacing(points), frames, w2c,
            np.stack(Ks).astype(np.float32), photos, {"placed": placed, "given": total})


def spacing(points, share=0.1):
    """How wide each of COLMAP's points starts: a tenth of the way to its three
    nearest neighbours, gsplat's own start for the MCMC strategy."""
    from scipy.spatial import cKDTree

    distance = cKDTree(points).query(points, k=4)[0][:, 1:]
    return (np.sqrt((distance ** 2).mean(axis=1)) * share).clip(1e-6).astype(np.float32)


# Where each of COLMAP's steps sits on the job's bar, and what it is called.
SFM_BAR = {"features": (0.03, 0.06), "match": (0.06, 0.10), "map": (0.10, 0.14), "flatten": (0.14, 0.15)}


def _photogrammetry(work, token, tell):
    """Run `sfm.py` on a work folder, saying how far it is, and stop it when
    the queue is stopped."""
    command = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "sfm.py"), work]
    log_path = os.path.join(work, "log.txt")
    said = None
    with open(log_path, "wb") as output:
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT)
        try:
            while child.poll() is None:
                time.sleep(0.25)
                _interrupted()
                try:
                    with open(os.path.join(work, "progress.json"), encoding="utf-8") as handle:
                        now = json.load(handle)
                except (OSError, ValueError):
                    continue
                if now != said:
                    said = now
                    low, high = SFM_BAR[now["stage"]]
                    tell(low + (high - low) * now["done"] / max(now["total"], 1))
                    _say(token, now["stage"], done=now["done"], total=now["total"])
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
    if child.returncode != 0 or not os.path.exists(os.path.join(work, "result.npz")):
        with open(log_path, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
        log.warning("[Continuity] COLMAP stopped:\n%s", _tail(text, 40))
        raise SplatError(f"COLMAP stopped before it finished:\n{_reason(text)}")


def first_camera(w2c, positions):
    """Where the first frame was taken from: `{eye, forward, distance}` — what
    the viewer opens on, so a scene is first seen the way the footage saw it.
    The pose and the points are in the splat's frame (Y down); the answer is
    Y-up, the frame the viewer stands the splat in."""
    c2w = np.linalg.inv(np.asarray(w2c, dtype=np.float64))
    flip = np.array([1.0, -1.0, -1.0])
    eye = c2w[:3, 3]
    forward = c2w[:3, 2]                   # OpenCV looks down +Z
    ahead = np.asarray(positions, dtype=np.float64) - eye
    depth = ahead @ forward
    in_front = depth[depth > 0]
    distance = float(np.median(in_front)) if in_front.size else 1.0
    return {"eye": [round(float(v), 5) for v in eye * flip],
            "forward": [round(float(v), 5) for v in forward * flip],
            "distance": round(distance, 5)}


def _train(*args):
    """`_fit`, with autograd on. The queue runs every node under inference
    mode, where nothing records a gradient and `loss.backward()` cannot run;
    the parameters have to be made outside it too, not only the loss."""
    import torch

    with torch.inference_mode(False), torch.set_grad_enabled(True):
        return _fit(*args)


def _fit(points, rgb, footprint, images, w2c, Ks, scale, quality, settings, tell, exposure=False):
    """gsplat, fitting the seed gaussians to the frames. -> (activated arrays
    in the frames' frame, the last stretch's mean PSNR).

    `images` is one (H, W, 3) uint8 array a view, of any size each. They stay
    in system memory and go over one at a time: five hundred of them are more
    than the scene. `exposure` gives each view a colour correction of its own,
    for footage whose camera set its own exposure as it went; without it the
    difference between two frames of one wall becomes haze in front of it."""
    import torch
    from gsplat import rasterization
    from gsplat.strategy import MCMCStrategy

    device = torch.device(TRAIN_DEVICE)
    token = settings["token"]
    steps = quality["steps"]
    torch.manual_seed(settings["seed"])

    n = len(points)
    sh = torch.zeros((n, (SH_DEGREE + 1) ** 2, 3))
    sh[:, 0, :] = (torch.from_numpy(rgb) - 0.5) / SH_C0
    quats = torch.zeros((n, 4))
    quats[:, 0] = 1.0
    params = torch.nn.ParameterDict({
        "means": torch.nn.Parameter(torch.from_numpy(points)),
        # Each starts as wide as the pixel it was lifted from.
        "scales": torch.nn.Parameter(torch.log(torch.from_numpy(footprint).clamp(min=1e-7)).unsqueeze(-1).repeat(1, 3)),
        "quats": torch.nn.Parameter(quats),
        "opacities": torch.nn.Parameter(torch.logit(torch.full((n,), INIT_OPACITY))),
        "sh0": torch.nn.Parameter(sh[:, :1, :].contiguous()),
        "shN": torch.nn.Parameter(sh[:, 1:, :].contiguous()),
    }).to(device)
    lrs = dict(LR, means=LR["means"] * scale)
    optimizers = {name: torch.optim.Adam([{"params": params[name], "lr": lr, "name": name}], eps=1e-15)
                  for name, lr in lrs.items()}
    decay = torch.optim.lr_scheduler.ExponentialLR(optimizers["means"], gamma=0.01 ** (1.0 / steps))
    strategy = MCMCStrategy(cap_max=quality["cap"], refine_stop_iter=int(steps * 0.8))
    strategy.check_sanity(params, optimizers)
    state = strategy.initialize_state()

    views = len(images)
    shown = splatlive.Sample(n, quality["cap"], settings["seed"]) if token else None
    # A 3x3 and an offset a view, held near "no change" so the scene keeps
    # its own colours rather than drifting with all of them together.
    neutral = torch.eye(3, 4, device=device)
    tint = torch.nn.Parameter(neutral.repeat(views, 1, 1)) if exposure else None
    if exposure:
        tinting = torch.optim.Adam([tint], lr=EXPOSURE_LR)
    viewmats = torch.from_numpy(w2c).to(device)
    Kt = torch.from_numpy(Ks).to(device)
    order = []
    recent = []
    for step in range(steps):
        if not order:
            order = torch.randperm(views).tolist()
        view = order.pop()
        target = torch.from_numpy(np.array(images[view])).to(device).unsqueeze(0).float() / 255.0
        height, width = target.shape[1:3]
        degree = min(step // SH_EVERY, SH_DEGREE)
        colours = torch.cat([params["sh0"], params["shN"]], 1)
        render, _alpha, info = rasterization(
            means=params["means"], quats=params["quats"], scales=torch.exp(params["scales"]),
            opacities=torch.sigmoid(params["opacities"]), colors=colours,
            viewmats=viewmats[view:view + 1], Ks=Kt[view:view + 1], width=width, height=height,
            sh_degree=degree, packed=False, rasterize_mode="antialiased")
        if exposure:
            render = render @ tint[view, :, :3].T + tint[view, :, 3]
        render = render.clamp(0.0, 1.0)
        l1 = (render - target).abs().mean()
        ssim = _ssim(render.permute(0, 3, 1, 2), target.permute(0, 3, 1, 2))
        loss = (1 - SSIM_WEIGHT) * l1 + SSIM_WEIGHT * (1 - ssim)
        loss = loss + OPACITY_REG * torch.sigmoid(params["opacities"]).mean()
        loss = loss + SCALE_REG * torch.exp(params["scales"]).mean()
        if exposure:
            loss = loss + EXPOSURE_REG * ((tint[view] - neutral) ** 2).sum()
        loss.backward()
        if exposure:
            tinting.step()
            tinting.zero_grad(set_to_none=True)
        for optimizer in optimizers.values():
            optimizer.step()
            optimizer.zero_grad(set_to_none=True)
        decay.step()
        strategy.step_post_backward(params, optimizers, state, step, info, lr=decay.get_last_lr()[0])

        with torch.no_grad():
            mse = float(((render - target) ** 2).mean())
            recent.append(-10.0 * math.log10(max(mse, 1e-10)))
            recent = recent[-100:]
        if step % 20 == 0:
            tell(0.15 + 0.8 * step / steps)
            _interrupted()
        if step % PREVIEW_EVERY == 0 or step == steps - 1:
            if token:
                splatlive.put(token, "splat", _snapshot(params, shown))
            # The view it has just learned from, as it renders and as it was
            # taken: the stage lights that camera and holds the two together.
            _say(token, "train", step=step + 1, steps=steps, count=int(len(params["means"])),
                 psnr=round(sum(recent) / len(recent), 2), view=view, live=True,
                 picture=_jpeg(render[0].detach().cpu().numpy()), photo=_jpeg(images[view]))

    with torch.no_grad():
        opacity = torch.sigmoid(params["opacities"])
        alive = opacity > 1.0 / 255.0
        quats = params["quats"][alive]
        quats = quats / quats.norm(dim=-1, keepdim=True).clamp(min=1e-12)
        out = (params["means"][alive], torch.exp(params["scales"][alive]), quats,
               opacity[alive].unsqueeze(-1), torch.cat([params["sh0"], params["shN"]], 1)[alive])
        arrays = tuple(t.float().cpu().numpy() for t in out)
    del params, optimizers
    torch.cuda.empty_cache()
    return arrays, (sum(recent) / len(recent) if recent else 0.0)


def _snapshot(params, shown):
    """The scene as it stands, thinned to what the stage is sent, in the
    order `splatlive.py` promises it."""
    import torch

    with torch.no_grad():
        members, widen = shown.at(len(params["means"]))
        at = torch.from_numpy(members).to(params["means"].device)
        parts = (params["means"][at], torch.exp(params["scales"][at]), params["quats"][at],
                 torch.sigmoid(params["opacities"][at]), params["sh0"][at])
        means, scales, quats, opacities, sh = (t.float().cpu().numpy() for t in parts)
    return splat_bytes(means, scales * widen[:, None], quats, opacities, sh, ranked=False)
