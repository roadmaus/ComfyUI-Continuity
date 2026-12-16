"""The prompt library: reusable phrases, each with a picture of what it says.

Spec: `specs/PROMPT_LIBRARY_SPEC.md`. An entry is a short piece of natural
language (an outfit, a pose, a light, a place) in one category, and a preview
rendered from it. The person browses and adds them in the Library tab
(`web/creator/librarytab.js`); Stagehand searches, uses and adds to them
(`web/creator/stagehand.js`).

**Two sources.** What ships is `prompts/library/library.json`: the built-in
categories, the preview templates and a small seed. It is read-only. What the
person and Stagehand make is `user/continuity/library/library.json`, with the
previews as files beside it, so an update never touches either. A pin, a use
count or a preview on a shipped entry is kept in the person's file too, under
`marks`, keyed by the entry's id.

**Styles.** The shipped styles are the vendored atlas, which lives in the
frontend (`web/creator/presets/stylelib.js`) and is read-only. There has never
been a store for a person's own styles, so theirs are entries here like any
other, in the category `style`; the Library tab draws the two together.

**Previews** are built from a template for each preset, with one seed and one
reference figure, so that between two previews of a category only the entry
differs. The rendering is the route's (`routes/library.py`).

Every refusal is a `ValueError` whose text is a sentence a person or a model
can act on. No ComfyUI here: `tests/test_library.py` runs it on a temp folder.
"""

import json
import os
import re
import secrets
import threading
import time
import unicodedata

FILE = "library.json"
PREVIEWS = "previews"
VERSION = 1
SHIPPED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "library", FILE)

TITLE_MAX = 80
PROMPT_MAX = 2000
NOTE_MAX = 300
TAGS_MAX = 12
TAG_MAX = 30

STYLE = "style"
SUBJECTS = ("any", "female", "male")
ORIGINS = ("user", "stagehand")
ATTACH = ("multi", "single")
SAVE_MODES = ("auto", "ask", "never")
# The presets a category of one's own may pick; the others belong to a
# built-in category.
PRESETS = ("object", "figure", "head", "plate", "scene")

_ID = re.compile(r"[a-z0-9][a-z0-9._-]{0,90}")
_LOCK = threading.RLock()
_shipped = None


def shipped():
    """What the package ships, read once."""
    global _shipped
    if _shipped is None:
        with open(SHIPPED, encoding="utf-8") as handle:
            _shipped = json.load(handle)
    return _shipped


def _empty():
    return {"version": VERSION, "settings": {"save": "auto", "family": ""},
            "categories": [], "entries": [], "marks": {}}


def _path(root):
    return os.path.join(root, FILE)


def load(root):
    """The person's file. Missing is empty; unreadable is moved aside to
    `library.json.bad` (never overwritten) and read as empty."""
    path = _path(root)
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
        if not isinstance(data, dict) or not isinstance(data.get("entries"), list):
            raise ValueError("not a library file")
    except FileNotFoundError:
        return _empty()
    except ValueError:
        aside = f"{path}.bad"
        if os.path.exists(aside):
            aside = f"{path}.{int(time.time())}.bad"
        os.replace(path, aside)
        return _empty()
    out = _empty()
    stored = data.get("settings") if isinstance(data.get("settings"), dict) else {}
    out["settings"].update({key: value for key, value in stored.items()
                            if key in out["settings"] and isinstance(value, str)})
    out["categories"] = [c for c in data.get("categories") or []
                         if isinstance(c, dict) and _is_id(c.get("id")) and c.get("label")
                         and c.get("preview_preset") in PRESETS]
    out["entries"] = [e for e in data["entries"]
                      if isinstance(e, dict) and _is_id(e.get("id")) and e.get("prompt") and e.get("title")]
    out["marks"] = {key: value for key, value in (data.get("marks") or {}).items()
                    if _is_id(key) and isinstance(value, dict)}
    return out


def _save(root, data):
    os.makedirs(root, exist_ok=True)
    path = _path(root)
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
    os.replace(temporary, path)


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _is_id(value):
    return isinstance(value, str) and bool(_ID.fullmatch(value))


def _slug(words):
    flat = unicodedata.normalize("NFKD", str(words)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", flat).strip("-")[:48].strip("-")


def _line(value, most, what):
    text = " ".join(str(value or "").split())
    if len(text) > most:
        raise ValueError(f"{what} is at most {most} characters; this one has {len(text)}")
    return text


def _flat(words):
    """Words for comparing two entries: case, spacing and the end's full stop aside."""
    return " ".join(str(words or "").lower().split()).rstrip(" .,;:")


# ---- reading ---------------------------------------------------------------------


def categories(data):
    """Every category, the built-in ones first, each with its `origin`."""
    return [*({**c, "origin": "builtin"} for c in shipped()["categories"]),
            *({"subject": False, **c} for c in data["categories"])]


def category(data, ident):
    found = next((c for c in categories(data) if c["id"] == ident), None)
    if found is None:
        names = ", ".join(c["id"] for c in categories(data))
        raise ValueError(f'there is no category "{ident}" in the library: it has {names}')
    return found


def _marked(data, entry):
    mark = data["marks"].get(entry["id"]) or {}
    return {**entry, "pinned": mark.get("pinned") is True, "uses": int(mark.get("uses") or 0),
            "preview": mark.get("preview") or None}


def entries(data):
    """Every entry, the person's first, with its pin, uses and preview."""
    return [_marked(data, entry) for entry in
            (*data["entries"], *({**e, "origin": "builtin"} for e in shipped()["entries"]))]


def entry(data, ident):
    found = next((e for e in entries(data) if e["id"] == ident), None)
    if found is None:
        raise ValueError(f'there is no entry "{ident}" in the library')
    return found


def state(root):
    """What the frontend draws the library from."""
    data = load(root)
    held = entries(data)
    counts = {}
    for item in held:
        counts[item["category"]] = counts.get(item["category"], 0) + 1
    # A style of the atlas is not an entry here; its uses are still counted.
    marks = {key: {"uses": int(mark.get("uses") or 0)} for key, mark in data["marks"].items()
             if key.startswith("style.")}
    return {"settings": data["settings"],
            "categories": [{**c, "count": counts.get(c["id"], 0), "aspect": shipped()["presets"][c["preview_preset"]]["aspect"]}
                           for c in categories(data)],
            "presets": [{"id": ident, "label": shipped()["presets"][ident]["label"]} for ident in PRESETS],
            "template_version": shipped()["version"], "entries": held, "marks": marks}


# ---- entries ---------------------------------------------------------------------


def _own(data, ident):
    for at, item in enumerate(data["entries"]):
        if item["id"] == ident:
            return at, item
    if any(item["id"] == ident for item in shipped()["entries"]):
        raise ValueError("that entry comes with Continuity and cannot be changed. Duplicate it, and change the copy")
    raise ValueError(f'there is no entry "{ident}" in the library')


def _tags(raw):
    given = raw.split(",") if isinstance(raw, str) else raw or []
    if not isinstance(given, list):
        raise ValueError("tags has to be a list of words")
    out = []
    for tag in given:
        tag = _line(tag, TAG_MAX, "a tag").lower()
        if tag and tag not in out:
            out.append(tag)
    if len(out) > TAGS_MAX:
        raise ValueError(f"an entry has at most {TAGS_MAX} tags")
    return out


def save_entry(given, root, ident=None, origin="user", copy=False):
    """Add an entry, or change the one `ident` names -> `(entry, redraw)`.

    `redraw` says the preview no longer shows what the entry says. A new entry
    that repeats one there is (the same words, or the same title in the
    category) is refused; `copy` lets a duplicate keep the words it was made
    from, since changing them is what it is for.
    """
    with _LOCK:
        data = load(root)
        at, was = _own(data, ident) if ident else (None, None)
        merged = {**(was or {}), **{key: given[key] for key in
                  ("category", "title", "prompt", "tags", "subject") if given.get(key) is not None}}
        kind = category(data, merged.get("category"))
        title = _line(merged.get("title"), TITLE_MAX, "the title")
        prompt = _line(merged.get("prompt"), PROMPT_MAX, "the prompt")
        if not title:
            raise ValueError("the entry has no title")
        if not prompt:
            raise ValueError("the entry has no prompt: say what it adds to a shot")
        if re.search(r"(?<!\w)@\w", prompt):
            raise ValueError("an entry is used in any film, so it cannot name somebody with @. Say what it is without them")
        subject = merged.get("subject") or "any"
        if subject not in SUBJECTS:
            raise ValueError(f"subject is one of {', '.join(SUBJECTS)}")
        for other in entries(data):
            if other["id"] == ident:
                continue
            same_title = other["category"] == kind["id"] and _flat(other["title"]) == _flat(title)
            if same_title or (not copy and _flat(other["prompt"]) == _flat(prompt)):
                raise ValueError(f'the library already has that: "{other["title"]}" ({other["id"]}) in {other["category"]}')
        stamp = _now()
        held = {"id": ident or _free_id(data, title), "category": kind["id"], "title": title, "prompt": prompt,
                "tags": _tags(merged.get("tags")), "subject": subject if kind.get("subject") else "any",
                "origin": was["origin"] if was else (origin if origin in ORIGINS else "user"),
                "created": was["created"] if was else stamp, "changed": stamp}
        redraw = was is None or any(was.get(key) != held[key] for key in ("category", "prompt", "subject"))
        if was is None:
            data["entries"].insert(0, held)
        else:
            data["entries"][at] = held
        _save(root, data)
        return _marked(data, held), redraw


def _free_id(data, title):
    taken = {item["id"] for item in entries(data)}
    stem = f"my.{_slug(title) or secrets.token_hex(3)}"
    ident, n = stem, 2
    while ident in taken:
        ident, n = f"{stem}-{n}", n + 1
    return ident


def remove_entry(ident, root):
    """Take an entry of one's own out, with its preview -> it."""
    with _LOCK:
        data = load(root)
        at, held = _own(data, ident)
        del data["entries"][at]
        data["marks"].pop(ident, None)
        _save(root, data)
        _drop_preview(root, ident)
        return held


def mark(ident, root, pinned=None, used=False):
    """Pin or unpin an entry, or count a use -> its mark. A style of the atlas
    (`style.000123`) is counted under its own id."""
    if not _is_id(ident):
        raise ValueError("that is not an entry of the library")
    with _LOCK:
        data = load(root)
        if not re.fullmatch(r"style\.\d+", ident):
            entry(data, ident)
        held = data["marks"].setdefault(ident, {})
        if pinned is not None:
            held["pinned"] = bool(pinned)
        if used:
            held["uses"] = int(held.get("uses") or 0) + 1
        _save(root, data)
        return held


# ---- categories ------------------------------------------------------------------


def save_category(given, root, ident=None, origin="user"):
    """Add a category, or change one of one's own -> `(category, redraw)`,
    `redraw` the ids of the entries whose previews a new preset makes stale."""
    with _LOCK:
        data = load(root)
        was = None
        if ident:
            was = category(data, ident)
            if was["origin"] == "builtin":
                raise ValueError(f'{was["label"]} comes with Continuity and cannot be changed')
        merged = {"attach_mode": "multi", **(was or {}), **{key: given[key] for key in
                  ("label", "description", "preview_preset", "preview_hint", "attach_mode") if given.get(key) is not None}}
        label = _line(merged.get("label"), 40, "the name")
        if not label:
            raise ValueError("the category has no name")
        for other in categories(data):
            if other["id"] != ident and _flat(other["label"]) == _flat(label):
                raise ValueError(f'there is a category {other["label"]} already: use it')
        preset = merged.get("preview_preset")
        if preset not in PRESETS:
            raise ValueError(f"preview_preset is one of {', '.join(PRESETS)}")
        if merged["attach_mode"] not in ATTACH:
            raise ValueError(f"attach_mode is one of {', '.join(ATTACH)}")
        held = {"id": ident, "label": label, "description": _line(merged.get("description"), NOTE_MAX, "the description"),
                "preview_preset": preset, "preview_hint": _line(merged.get("preview_hint"), NOTE_MAX, "the preview hint"),
                "attach_mode": merged["attach_mode"],
                "origin": was["origin"] if was else (origin if origin in ORIGINS else "user")}
        redraw = []
        if was is None:
            taken = {c["id"] for c in categories(data)}
            stem = _slug(label) or f"category-{secrets.token_hex(2)}"
            held["id"], n = stem, 2
            while held["id"] in taken:
                held["id"], n = f"{stem}-{n}", n + 1
            data["categories"].append(held)
        else:
            data["categories"] = [held if c["id"] == ident else c for c in data["categories"]]
            if (was["preview_preset"], was["preview_hint"]) != (held["preview_preset"], held["preview_hint"]):
                redraw = [e["id"] for e in data["entries"] if e["category"] == ident]
        _save(root, data)
        return {**held, "subject": False}, redraw


def remove_category(ident, root, to=None):
    """Delete a category of one's own. Its entries go to the category `to`
    (which is also how two are merged), or with it where `to` is None.
    -> the ids moved, whose previews are made from another template now."""
    with _LOCK:
        data = load(root)
        gone = category(data, ident)
        if gone["origin"] == "builtin":
            raise ValueError(f'{gone["label"]} comes with Continuity and cannot be deleted')
        inside = [e for e in data["entries"] if e["category"] == ident]
        if to is not None:
            if to == ident:
                raise ValueError("the entries have to go to another category")
            target = category(data, to)
            titles = {_flat(e["title"]) for e in entries(data) if e["category"] == to}
            for item in inside:
                if _flat(item["title"]) in titles:
                    raise ValueError(f'{target["label"]} already has an entry called "{item["title"]}": rename one of them first')
                item["category"] = to
        else:
            data["entries"] = [e for e in data["entries"] if e["category"] != ident]
            for item in inside:
                data["marks"].pop(item["id"], None)
        data["categories"] = [c for c in data["categories"] if c["id"] != ident]
        _save(root, data)
        if to is None:
            for item in inside:
                _drop_preview(root, item["id"])
            return []
        return [item["id"] for item in inside]


def set_settings(given, root):
    """`save` (whether Stagehand may add to the library) and `family` (which
    image model draws previews, "" for the one in use, see `drawer`) -> both."""
    with _LOCK:
        data = load(root)
        if "save" in given:
            if given["save"] not in SAVE_MODES:
                raise ValueError(f"save is one of {', '.join(SAVE_MODES)}")
            data["settings"]["save"] = given["save"]
        if "family" in given:
            data["settings"]["family"] = str(given["family"] or "")[:60]
        _save(root, data)
        return data["settings"]


# ---- previews --------------------------------------------------------------------


def preview_request(root, ident):
    """How an entry's preview is asked for -> `{prompt, aspect, seed, template}`."""
    data = load(root)
    item = entry(data, ident)
    kind = category(data, item["category"])
    have = shipped()
    preset = have["presets"][kind["preview_preset"]]
    words = item["prompt"].strip()
    if words[-1] not in ".!?":
        words += "."
    hint = (kind.get("preview_hint") or "").strip()
    if hint and hint[-1] not in ".!?":
        hint += "."
    # Filled in one pass, so braces in somebody's own words are only words.
    parts = {"prompt": words, "hint": hint, "figure": have["figure"][item.get("subject") or "any"]}
    text = re.sub(r"\{(prompt|hint|figure)\}", lambda match: parts[match.group(1)], preset["template"])
    return {"prompt": " ".join(text.split()), "aspect": preset["aspect"], "seed": preset["seed"],
            "template": have["version"]}


def preview_path(root, ident):
    if not _is_id(ident):
        raise ValueError("that is not an entry of the library")
    return os.path.join(root, PREVIEWS, f"{ident}.webp")


def _drop_preview(root, ident):
    try:
        os.remove(preview_path(root, ident))
    except OSError:
        pass


def keep_preview(root, ident, picture, meta):
    """Put a rendered picture (a path) in as an entry's preview. The old one
    stands until this one is written whole. -> the preview's record, or None
    where the entry was deleted while it rendered."""
    from PIL import Image

    with _LOCK:
        data = load(root)
        if not any(item["id"] == ident for item in entries(data)):
            return None
        path = preview_path(root, ident)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        temporary = f"{path}.{os.getpid()}.tmp"
        with Image.open(picture) as image:
            image = image.convert("RGB")
            image.thumbnail((1024, 1024))
            image.save(temporary, "WEBP", quality=90)
            width, height = image.size
        os.replace(temporary, path)
        record = {**meta, "width": width, "height": height, "date": _now(), "stamp": secrets.token_hex(4)}
        data["marks"].setdefault(ident, {})["preview"] = record
        _save(root, data)
        return record


def drawer(families, chosen="", now=""):
    """The image family a preview is drawn with -> its id, or None where none
    is ready: the one chosen in the library, else the one the person is working
    with (`now`, the pre-stage's), else the quickest. A chosen one is kept even
    where it is not set up, so that the reason is said instead of another model
    drawing; `now` was never chosen for this, so it only counts when ready."""
    if chosen:
        return chosen
    if any(f["id"] == now and f.get("ready") and "still" in (f.get("produces") or []) for f in families):
        return now
    return quickest(families)


def quickest(families):
    """The image family previews fall back to -> its id, or None where none is
    ready. `families` is `/continuity/render`'s own listing. The few-step ones
    first, by how few, then the rest in the order they are listed."""
    ready = [f for f in families if f.get("ready") and "still" in (f.get("produces") or [])]

    def steps(family):
        fast = family.get("fast") or {}
        loras = fast.get("loras")
        if fast.get("switch") and (fast.get("checkpoint") or (isinstance(loras, list) and len(loras) == 1)):
            return (fast.get("qualities") or {}).get(fast.get("default_quality")) or 999
        return 999

    return min(ready, key=steps)["id"] if ready else None
