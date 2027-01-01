"""The node pack MAGI-2 renders through: which one, and is it usable here.

ComfyUI-MAGI2-Mamad and no other. Node ids, input names and the name of the one
file it opens by itself are the whole of the contact: none of the pack's code
or settings is copied here, and its defaults are read off the installed classes
when a graph is built.

The pack moves fast, so the contract — every node registered, every input we
pass declared — decides more than the version does. A version that cannot be
read refuses nothing.

`nodes` and `folder_paths` are imported inside the functions: the manifest
reads this module in suites that run without ComfyUI.
"""

import inspect
import os
import re

NAME = "ComfyUI-MAGI2-Mamad"
SOURCE = "https://github.com/mamad8c/ComfyUI-MAGI2-Mamad"
LICENCE = f"{SOURCE}/blob/HEAD/LICENSE"
MINIMUM = (2, 9, 8)

LOAD_MODEL = "MAGI2HomeLoadModel"
FOR_KSAMPLER = "MAGI2HomeForKSampler"
TEXT_ENCODE = "MAGI2HomeTextEncode"
EMPTY_LATENT = "MAGI2HomeEmptyLatent"
LOAD_LORA = "MAGI2HomeLoadLoRA"
REFERENCE = "MAGI2HomeReference"
ENCODE_REFERENCES = "MAGI2HomeEncodeReferences"

# The inputs we pass, per node. `check_contract` holds the installed pack to it.
CONTRACT = {
    LOAD_MODEL: ("experts", "max_ram_gb"),
    FOR_KSAMPLER: ("model", "text_encoder", "quality", "ref_latents"),
    TEXT_ENCODE: ("text_encoder", "prompt", "references"),
    EMPTY_LATENT: ("width", "height", "fps", "frames", "first_frame",
                   "last_frame", "guide_audio", "vae", "frame_fit"),
    LOAD_LORA: ("model", "lora_name", "strength_model", "skip_layers"),
    REFERENCE: ("references", "image", "video", "audio", "fps"),
    ENCODE_REFERENCES: ("references", "vae", "video_scale", "image_scale"),
}

# The sound decoder, and the paths other packs leave the same file at.
SOUND_FOLDER = "magi2"
SOUND_FILE = "ear_vae.pyt"
SOUND_PATHS = (SOUND_FILE, "ear_vae_44k.pyt",
               os.path.join("pretrained_weight", "ear_vae_44k.pyt"),
               os.path.join("ear_vae", "pretrained_weight", "ear_vae_44k.pyt"))


class PackError(ValueError):
    """The pack is absent, too old, or not the shape this family was written for."""


def _node(node_id):
    """The registered class, or None — also where there is no ComfyUI at all."""
    try:
        import nodes
    except ImportError:
        return None
    return getattr(nodes, "NODE_CLASS_MAPPINGS", {}).get(node_id)


def _inputs(node):
    """`{"required": {name: declaration}, "optional": ...}` off a class."""
    declared = node.INPUT_TYPES()
    return {part: dict(declared.get(part) or {}) for part in ("required", "optional")}


def _choices(declaration):
    """A combo's options in either of ComfyUI's two spellings, else None."""
    if not isinstance(declaration, (tuple, list)) or not declaration:
        return None
    if isinstance(declaration[0], (tuple, list)):
        return list(declaration[0])
    extra = declaration[1] if len(declaration) > 1 else None
    if isinstance(extra, dict) and isinstance(extra.get("options"), (tuple, list)):
        return list(extra["options"])
    return None


def options(node_id, name):
    """What the installed node offers for a combo. `[]` where it cannot say."""
    node = _node(node_id)
    if node is None:
        return []
    try:
        parts = _inputs(node)
    except Exception:  # noqa: BLE001 — somebody else's class
        return []
    return _choices({**parts["optional"], **parts["required"]}.get(name)) or []


def defaults(node_id):
    """What the frontend would send for the installed node, untouched.

    The optional widgets too. Left out, they fall to the Python signature, which
    the pack keeps at "a workflow from before this existed" — for the references
    that is the behaviour where a clip opens on one of them.
    """
    node = _node(node_id)
    if node is None:
        raise PackError(_absent())
    found = {}
    for part, inputs in _inputs(node).items():
        for name, declared in inputs.items():
            extra = declared[1] if len(declared) > 1 else None
            if isinstance(extra, dict) and "default" in extra:
                found[name] = extra["default"]
            elif part == "required" and _choices(declared):
                found[name] = _choices(declared)[0]
    return found


def node(graph, node_id, **inputs):
    """One of the pack's nodes in the graph, at its own defaults but for `inputs`."""
    return graph.node(node_id, **{**defaults(node_id), **inputs})


def version():
    """The installed pack's version as a tuple, or None where it cannot be read.

    Off the `pyproject.toml` above the loader node's module, and only one that
    names a MAGI2 pack: climbing on would reach ComfyUI's own.
    """
    try:
        folder = os.path.dirname(inspect.getfile(_node(LOAD_MODEL)))
    except (TypeError, OSError):
        return None
    for _ in range(3):
        try:
            with open(os.path.join(folder, "pyproject.toml"), encoding="utf-8") as handle:
                text = handle.read()
        except (OSError, UnicodeDecodeError):
            text = ""
        named = re.search(r'^name\s*=\s*["\']([^"\']+)', text, re.M)
        if named and "magi2" in named.group(1).lower():
            found = re.search(r'^version\s*=\s*["\'](\d+(?:\.\d+)*)', text, re.M)
            return tuple(int(part) for part in found.group(1).split(".")) if found else None
        folder = os.path.dirname(folder)
    return None


def _dotted(numbers):
    return ".".join(map(str, numbers))


def _absent():
    return (f"MAGI-2 renders through the {NAME} nodes, and they are not "
            f"installed here or did not load. Install the pack ({SOURCE}) and "
            f"restart ComfyUI, or switch the piece to another model.")


def check_contract():
    """Raise where the installed nodes are not the ones this family calls."""
    if all(_node(node_id) is None for node_id in CONTRACT):
        raise PackError(_absent())
    for node_id, passed in CONTRACT.items():
        node = _node(node_id)
        if node is None:
            raise PackError(
                f"The installed {NAME} has no '{node_id}' node, which MAGI-2 "
                f"needs. Update the pack ({SOURCE}) and restart ComfyUI.")
        try:
            parts = _inputs(node)
            given = {*defaults(node_id), *passed}
        except Exception as exc:  # noqa: BLE001 — somebody else's class
            raise PackError(
                f"{NAME}'s '{node_id}' node could not be read ({exc}). Update "
                f"the pack ({SOURCE}) and restart ComfyUI.") from exc
        gone = [name for name in passed
                if name not in parts["required"] and name not in parts["optional"]]
        if gone:
            raise PackError(
                f"{NAME}'s '{node_id}' node does not take {', '.join(gone)}, "
                f"which MAGI-2 needs. This Continuity was written for "
                f"{_dotted(MINIMUM)} of the pack ({SOURCE}); update whichever "
                f"of the two is older.")
        new = [name for name in parts["required"] if name not in given]
        if new:
            raise PackError(
                f"{NAME}'s '{node_id}' node now needs {', '.join(new)}, which "
                f"this Continuity does not know. Update Continuity, or install "
                f"{_dotted(MINIMUM)} of the pack ({SOURCE}).")


def require():
    """Raise, with the link, unless the pack is here and usable."""
    found = version()
    if found and found < MINIMUM:
        raise PackError(
            f"MAGI-2 needs {NAME} {_dotted(MINIMUM)} or newer, and "
            f"{_dotted(found)} is installed. Update the pack ({SOURCE}) and "
            f"restart ComfyUI.")
    check_contract()


def status():
    """What the UI asks before it offers the family. Never raises."""
    installed = any(_node(node_id) is not None for node_id in CONTRACT)
    found = version() if installed else None
    reason = ""
    try:
        require()
    except Exception as exc:  # noqa: BLE001
        reason = str(exc)
    return {"installed": installed, "version": _dotted(found) if found else "",
            "ok": not reason, "reason": reason, "source": SOURCE}


def missing_sound_file():
    """The sentence for an absent sound decoder, or None where it is there.

    The pack opens this file by name, so no slot asks for it and no popover can
    show it missing.
    """
    import folder_paths

    folders = [os.path.join(folder_paths.models_dir, SOUND_FOLDER)]
    for key in (SOUND_FOLDER, "vae"):
        if key in folder_paths.folder_names_and_paths:
            folders += folder_paths.get_folder_paths(key)
    # MAGI2-VERIFY: the pack has one more search of its own, for files left in
    # other places. A file only that finds is reported missing here.
    if any(os.path.isfile(os.path.join(folder, name))
           for folder in folders for name in SOUND_PATHS):
        return None
    return (f"MAGI-2 makes sound with every clip, and its sound decoder is "
            f"missing: put {SOUND_FILE} in {folders[0]}. The pack's Download "
            f"button fetches it ({SOURCE}).")
