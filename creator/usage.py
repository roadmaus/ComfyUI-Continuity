"""How often each model file was rendered with, for the manager's Organize.

A collection of LoRAs and checkpoints only grows, and the question that would
let anyone clear it out ("did I ever use this?") had no answer anywhere: the
manager remembers what a LoRA was last set to, not whether it ever ran.

**Counted where the files are known.** A piece's own node is counted when it
expands (`rendered`, called from `core.emit.expanded`), because the finished
graph names every file it loads and only those: a muted LoRA is gone from it,
and the spare picks of a family that did not render were never in it. Every
other node is counted as its prompt is queued (`queued`), so a LoRA that only
ever runs in a plain ComfyUI workflow is not called unused here. The two never
count the same node: `queued` passes over this pack's.

**What came before is read off the renders.** Counting starts the day this
arrives, and a manager that called everything unused on that day would be worse
than none. Every saved render embeds its prompt, so `recover` reads them once,
for the files written before the count began. Files saved by one queue (the
shots of a piece and the piece) carry the same prompt and count once.

So the count is a floor. A render deleted before then, one saved without
metadata or into another folder left nothing to read. The manager therefore
says that no use was *found*, and never that there was none.

Kept by relative filename alone. Two model folders holding the same relative
name share a count, which errs towards keeping a file.
"""

import hashlib
import json
import logging
import os
import threading
import time

from . import neuraltwin

FILE = "continuity.usage.json"
EXTENSIONS = (".safetensors", ".sft", ".gguf", ".ckpt", ".pt", ".pt2", ".pth", ".bin", ".pkl")
# The render types that can carry a prompt (`assets.read_embedded`).
RENDERS = (".mp4", ".png", ".webp")

log = logging.getLogger("Continuity")

_lock = threading.Lock()
_data = None
_recovering = None   # {"done", "total"} while the old renders are being read


def _path():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), FILE)


def _load():
    """The store, read once. Called with the lock held."""
    global _data
    if _data is None:
        try:
            with open(_path(), encoding="utf-8") as handle:
                raw = json.load(handle)
        except (OSError, ValueError):
            raw = None
        raw = raw if isinstance(raw, dict) else {}
        files = raw.get("files") if isinstance(raw.get("files"), dict) else {}
        _data = {"since": raw.get("since") or time.time(), "recovered": raw.get("recovered") is True,
                 "files": {name: {"count": int(entry.get("count") or 0), "last": float(entry.get("last") or 0)}
                           for name, entry in files.items() if isinstance(entry, dict)}}
    return _data


def _save():
    path = _path()
    with open(path + ".tmp", "w", encoding="utf-8") as handle:
        json.dump(_data, handle, indent=1)
    os.replace(path + ".tmp", path)


def named(value, found=None):
    """Every model file `value` names, as forward-slash relative names.

    Walks JSON held in strings too, which is how this pack's nodes carry
    everything. Skips what would not run: a switched-off entry, and the picks
    kept aside for a family or a row that is not the one in force.
    """
    found = set() if found is None else found
    if isinstance(value, dict):
        if value.get("enabled") is False:
            return found
        for key, item in value.items():
            if not (isinstance(key, str) and key.endswith("_spare")):
                named(item, found)
    elif isinstance(value, (list, tuple)):
        for item in value:
            named(item, found)
    elif isinstance(value, str):
        if value.lower().endswith(EXTENSIONS):
            found.add(value.replace("\\", "/"))
        elif value[:1] in ("{", "["):
            try:
                named(json.loads(value), found)
            except (ValueError, RecursionError):
                pass
    return found


def _add(names):
    if not names:
        return
    with _lock:
        files = _load()["files"]
        now = time.time()
        for name in names:
            entry = files.setdefault(name, {"count": 0, "last": 0})
            entry["count"] += 1
            entry["last"] = now
        _save()


def rendered(graph):
    """Count one render of ours, by the graph its node expanded to."""
    try:
        from comfy_execution.utils import get_executing_context

        # A graph built outside the queue renders nothing.
        if get_executing_context() is not None:
            _add(named(graph))
    except Exception as exc:  # noqa: BLE001 — a count is never worth a render
        log.warning("[Continuity] could not count the models this render used: %s", exc)


def queued(prompt):
    """Count a queued prompt's other nodes. Ours are counted by `rendered`."""
    try:
        _add(named([node.get("inputs") for node in (prompt or {}).values()
                    if isinstance(node, dict) and node.get("class_type") not in neuraltwin.BLOB_WIDGETS]))
    except Exception as exc:  # noqa: BLE001 — as above
        log.warning("[Continuity] could not count the models this prompt names: %s", exc)


def counts():
    """-> `{files: {name: {count, last}}, since, reading}`."""
    with _lock:
        data = _load()
        return {"files": {name: dict(entry) for name, entry in data["files"].items()},
                "since": data["since"], "reading": dict(_recovering) if _recovering else None}


def recover(root):
    """Start reading the renders under `root` that predate the count, once ever.

    In a thread of its own: a few thousand renders are minutes on a slow disk,
    and the list is useful meanwhile. Interrupted, it starts over next time;
    nothing is added until every file has been read.
    """
    global _recovering
    with _lock:
        if _recovering is not None or _load()["recovered"]:
            return None
        _recovering = {"done": 0, "total": 0}
        since = _data["since"]
    thread = threading.Thread(target=_recover, args=(root, since), daemon=True,
                              name="continuity-usage")
    thread.start()
    return thread


def _recover(root, since):
    global _recovering
    from . import assets

    try:
        files = []
        for directory, _, names in os.walk(root):
            files += [os.path.join(directory, name) for name in names if name.lower().endswith(RENDERS)]
        _recovering = {"done": 0, "total": len(files)}
        seen = set()
        found = {}
        for path in files:
            _recovering["done"] += 1
            try:
                made = os.path.getmtime(path)
                prompt = assets.read_embedded(path, ("prompt",)).get("prompt") if made < since else None
            except Exception:  # noqa: BLE001 — a file that cannot be read has nothing to say
                continue
            if not isinstance(prompt, dict):
                continue
            digest = hashlib.sha256(json.dumps(prompt, sort_keys=True).encode()).digest()
            again = digest in seen
            seen.add(digest)
            for name in named([node.get("inputs") for node in prompt.values() if isinstance(node, dict)]):
                entry = found.setdefault(name, {"count": 0, "last": 0})
                entry["count"] += 0 if again else 1
                entry["last"] = max(entry["last"], made)
        with _lock:
            data = _load()
            for name, entry in found.items():
                held = data["files"].setdefault(name, {"count": 0, "last": 0})
                held["count"] += entry["count"]
                held["last"] = max(held["last"], entry["last"])
            data["recovered"] = True
            _save()
    except Exception as exc:  # noqa: BLE001 — no history is a shorter list, not an error
        log.warning("[Continuity] could not read past renders for model usage: %s", exc)
    finally:
        _recovering = None
