"""What a finished render was made with, small enough to send for a whole page.

Both save nodes embed the prompt in the file, so every render already says which
checkpoint, which LoRAs and which numbers made it. `render_meta` serves that for
one file, whole. The gallery asks about a page of them at once, to write it on
each cell and to search by it, and a piece's blob with its cast and references
is tens of kilobytes. So this cuts it down first.

Nothing is interpreted here. What goes out is the same `{prompt, producer}`
shape, with keys taken out, and the frontend reads it through the function that
makes a preset from a render (`presets.captureFromRender`). A second reading on
this side would be a second opinion about what an old blob means.
"""

import json
import logging
import os

from . import assets, neuraltwin

# Keys that say nothing about the setup and are most of a blob's size. Named as
# what goes rather than what stays: a blob from an older build spells its
# checkpoints and its row in ways only the frontend's parser knows, and a list
# of what to keep would drop those silently.
DROPPED = ("assets", "subjects", "refs", "init", "refined", "screens", "sound",
           "models_spare", "sampling_spare")

# path -> ((mtime, size), meta). A file that was written once does not change,
# and the gallery is opened many times a session.
_seen = {}
MAX_SEEN = 20000


def _trim(blob):
    kept = {key: value for key, value in blob.items() if key not in DROPPED}
    if isinstance(kept.get("segments"), list):
        kept["segments"] = [_trim(segment) if isinstance(segment, dict) else segment
                            for segment in kept["segments"]]
    return kept


def slim(meta):
    """An embedded `{prompt, continuity_producer}` cut to its setup, or None."""
    prompt = meta.get("prompt")
    if not isinstance(prompt, dict):
        return None
    nodes = {}
    for node_id, widget, blob in neuraltwin._blob_nodes(prompt):
        node = prompt[node_id]
        # The bare widgets stay: a render from before the row moved into the
        # blob has its step count there and nowhere else.
        inputs = {name: value for name, value in node["inputs"].items()
                  if isinstance(value, (str, int, float, bool)) and name != widget}
        nodes[node_id] = {"class_type": node["class_type"],
                          "inputs": {**inputs, widget: json.dumps(_trim(blob))}}
    if not nodes:
        return None
    return {"prompt": nodes, "producer": meta.get(neuraltwin.PRODUCER_KEY)}


def read(path):
    """`slim` of one file on disk, remembered until the file changes."""
    try:
        stat = os.stat(path)
        stamp = (stat.st_mtime_ns, stat.st_size)
        known = _seen.get(path)
        if known and known[0] == stamp:
            return known[1]
        meta = slim(assets.read_embedded(path, ("prompt", neuraltwin.PRODUCER_KEY)))
    except Exception as exc:  # noqa: BLE001 — a file nobody can read has no setup to show
        logging.debug("[Continuity] no setup read from %s: %s", path, exc)
        return None
    if len(_seen) >= MAX_SEEN:
        _seen.clear()
    _seen[path] = (stamp, meta)
    return meta
