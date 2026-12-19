"""Stagehand's memory: what it keeps about the person between conversations.

Spec: `specs/stagehand-memory-spec.md`. One file, `memory.json`, beside the
conversation log (`stagehand.log_root()`, under ComfyUI's `user/`), holding
short one-line entries. Each entry is `general` or belongs to one family
(`family:<id>`), so a lesson about one model's prompting is only in front of
the model when that family is on the person's screen, or belongs to one
persona (`persona:<id>`, `stagehand_personas`), and is in front of the model
only while Stagehand works as that persona: a persona has memory of its own.

The model writes entries itself (`remember`, `change_memory`, `forget_memory`
in `web/creator/stagehand.js`), and the person sees every write in the chat
with Undo, and the whole list in the Memory panel. What goes into the system
prompt is taken once per conversation (`stagehand._Session.memory`): the
front of every request stays the same, so a server's prompt cache keeps
holding.

Every error is a `ValueError` whose text is a sentence the model can act on.

No ComfyUI here; `tests/test_stagehand_memory.py` runs it on a temp folder
with a stand-in list of families.
"""

import json
import os
import re
import secrets
import threading
import time

FILE = "memory.json"
VERSION = 1

# The most text one entry holds, and the most the block put into the prompt
# may cost, in estimated tokens. First guesses, to tune on the 27B floor.
TEXT_MAX = 300
TOKENS_MAX = 1500

GENERAL = "general"
PERSONA = "persona:"
_ID = re.compile(r"m-[0-9a-f]{6}")
_LOCK = threading.Lock()

LEAD = ("What you know about this person, from earlier conversations. Follow it unless they say "
        "otherwise now. Ids are for change_memory and forget_memory.")


def known_families():
    """`{id: label}` of every registered family. Imported late: the registry
    walks the family packages, which a pure suite may not want."""
    from .families import registry

    return {module.ID: module.LABEL for module in registry.DECLARED}


def _path(root):
    return os.path.join(root, FILE)


def _empty():
    return {"version": VERSION, "enabled": True, "entries": []}


def load(root):
    """The whole file. Missing is empty; unreadable is moved aside to
    `memory.json.bad` (never overwritten) and read as empty."""
    path = _path(root)
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        if not isinstance(data, dict) or not isinstance(data.get("entries"), list):
            raise ValueError("not a memory file")
    except FileNotFoundError:
        return _empty()
    except (OSError, ValueError):
        try:
            os.replace(path, path + ".bad")
        except OSError:
            pass
        return _empty()
    entries = [entry for entry in data["entries"] if _sound(entry)]
    return {"version": VERSION, "enabled": data.get("enabled", True) is not False, "entries": entries}


def _sound(entry):
    return (isinstance(entry, dict) and isinstance(entry.get("id"), str) and _ID.fullmatch(entry["id"])
            and isinstance(entry.get("text"), str) and isinstance(entry.get("scope"), str))


def _save(root, data):
    os.makedirs(root, exist_ok=True)
    path = _path(root)
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
    os.replace(temporary, path)


def entries(root):
    return load(root)["entries"]


def enabled(root):
    return load(root)["enabled"]


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _clean_text(text):
    text = " ".join(str(text or "").split())
    if not text:
        raise ValueError("the memory has no text")
    if len(text) > TEXT_MAX:
        raise ValueError(f"a memory is one line of at most {TEXT_MAX} characters; this one has {len(text)}. Say it shorter")
    return text


def scope_of(scope, families=None, personas=None):
    """`general`, a family id, `family:<id>` or `persona:<id>` -> the stored
    scope. Raises for a family that is not registered, and for a persona
    there is none of (`personas` is `{id: name}`): no free-form scopes."""
    scope = str(scope or "").strip()
    if scope.lower() == GENERAL:
        return GENERAL
    if scope.startswith(PERSONA):
        persona = scope[len(PERSONA):]
        if persona not in (personas or {}):
            raise ValueError(f'there is no persona "{persona}"')
        return scope
    family = scope[len("family:"):] if scope.startswith("family:") else scope
    families = known_families() if families is None else families
    if family not in families:
        raise ValueError(f'the scope is "general" or a family id ({", ".join(families)}), not "{scope}"')
    return f"family:{family}"


def _family(scope):
    return scope[len("family:"):] if scope.startswith("family:") else None


def _persona(scope):
    return scope[len(PERSONA):] if scope.startswith(PERSONA) else None


def known_personas(root):
    """`{id: name}` of every persona there is."""
    from . import stagehand_personas

    return stagehand_personas.known(root)


def _same(a, b):
    return " ".join(a.lower().split()) == " ".join(b.lower().split())


def block(items, family, families=None, persona=None):
    """The text that goes after the family card, or "" when there is nothing
    to say. `items` are the entries, `family` the family on screen, `persona`
    the persona Stagehand works as (`{id, name}`), whose own entries follow."""
    general = [entry for entry in items if entry["scope"] == GENERAL]
    own = [entry for entry in items if family and entry["scope"] == f"family:{family}"]
    theirs = [entry for entry in items if persona and entry["scope"] == f"{PERSONA}{persona['id']}"]
    if not general and not own and not theirs:
        return ""
    families = known_families() if families is None else families
    parts = [LEAD]
    for title, rows in (("General", general), (families.get(family, family), own),
                        (f"As {persona['name']}" if persona else "", theirs)):
        if rows:
            parts.append(f"{title}:\n" + "\n".join(f"- [{entry['id']}] {entry['text']}" for entry in rows))
    return "\n\n".join(parts)


def size(items, family, families=None, persona=None):
    """Estimated tokens of `block`: characters over four."""
    return len(block(items, family, families, persona)) // 4


def _cost(items, scope, families):
    """The most the prompt can carry for `scope`: the general entries with
    the heaviest family and the heaviest persona, or with `scope`'s own."""
    present = {entry["scope"] for entry in items}
    fams = [_family(scope)] if _family(scope) else [None, *(_family(one) for one in present if _family(one))]
    pers = [_persona(scope)] if _persona(scope) else [None, *(_persona(one) for one in present if _persona(one))]
    return max(size(items, family, families, {"id": persona, "name": persona} if persona else None)
               for family in fams for persona in pers)


def used(items, families=None):
    """The most the prompt carries for any family and persona: what the
    panel's meter shows."""
    families = known_families() if families is None else families
    return _cost(items, GENERAL, families)


def add(text, scope, session="", root=None, families=None, personas=None):
    """Save one entry -> it. Refused when off, empty, too long, a duplicate in
    the same scope, or when the prompt would carry too much."""
    text = _clean_text(text)
    families = known_families() if families is None else families
    scope = scope_of(scope, families, known_personas(root) if personas is None else personas)
    with _LOCK:
        data = load(root)
        if not data["enabled"]:
            raise ValueError("the person has switched memory off")
        if any(entry["scope"] == scope and _same(entry["text"], text) for entry in data["entries"]):
            raise ValueError("that is already in memory")
        used = {entry["id"] for entry in data["entries"]}
        ident = f"m-{secrets.token_hex(3)}"
        while ident in used:
            ident = f"m-{secrets.token_hex(3)}"
        stamp = _now()
        entry = {"id": ident, "text": text, "scope": scope, "created": stamp, "changed": stamp,
                 "session": str(session or "")}
        if _cost([*data["entries"], entry], scope, families) > TOKENS_MAX:
            raise ValueError(f"memory is full (about {TOKENS_MAX} tokens). Merge related entries with change_memory "
                             "or remove stale ones with forget_memory, then save; ask the person if unsure what to drop")
        data["entries"].append(entry)
        _save(root, data)
    return entry


def _find(data, ident):
    for at, entry in enumerate(data["entries"]):
        if entry["id"] == ident:
            return at, entry
    raise ValueError(f'there is no memory "{ident}"')


def change(ident, text, root=None, families=None, agent=False):
    """Rewrite an entry's text -> it. `agent`: asked by the model, which is
    refused while memory is off; the person's panel is not."""
    text = _clean_text(text)
    families = known_families() if families is None else families
    with _LOCK:
        data = load(root)
        if agent and not data["enabled"]:
            raise ValueError("the person has switched memory off")
        at, entry = _find(data, str(ident or "").strip())
        changed = {**entry, "text": text, "changed": _now()}
        others = [other for other in data["entries"] if other is not entry]
        if any(other["scope"] == entry["scope"] and _same(other["text"], text) for other in others):
            raise ValueError("that is already in memory; forget this one instead")
        if len(text) > len(entry["text"]) and _cost([*others, changed], entry["scope"], families) > TOKENS_MAX:
            raise ValueError(f"memory would be over {TOKENS_MAX} tokens with that; say it shorter")
        data["entries"][at] = changed
        _save(root, data)
    return changed


def remove(ident, root=None, agent=False):
    """Take an entry out -> it, so Undo can put it back with `restore`.
    `agent` as for `change`."""
    with _LOCK:
        data = load(root)
        if agent and not data["enabled"]:
            raise ValueError("the person has switched memory off")
        at, entry = _find(data, str(ident or "").strip())
        del data["entries"][at]
        _save(root, data)
    return entry


def restore(entry, root=None, families=None, personas=None):
    """Put back an entry `remove` returned, with its own id and dates. An id
    taken since is refused rather than doubled."""
    if not _sound(entry):
        raise ValueError("that is not a memory entry")
    text = _clean_text(entry["text"])
    scope = scope_of(entry["scope"], families, known_personas(root) if personas is None else personas)
    with _LOCK:
        data = load(root)
        if any(other["id"] == entry["id"] for other in data["entries"]):
            raise ValueError("that memory is already there")
        kept = {"id": entry["id"], "text": text, "scope": scope, "created": str(entry.get("created") or _now()),
                "changed": str(entry.get("changed") or _now()), "session": str(entry.get("session") or "")}
        data["entries"].append(kept)
        _save(root, data)
    return kept


def set_enabled(on, root=None):
    """Switch memory on or off -> whether it is on. Off, nothing goes into the
    prompt and the tools are refused; the entries stay."""
    with _LOCK:
        data = load(root)
        data["enabled"] = bool(on)
        _save(root, data)
    return data["enabled"]


def snapshot(root):
    """What a conversation starts with: the entries, or [] when off."""
    data = load(root)
    return list(data["entries"]) if data["enabled"] else []


def drop_scope(scope, root=None):
    """Take out every entry of one scope -> how many: a persona that was
    deleted takes its memory with it."""
    with _LOCK:
        data = load(root)
        kept = [entry for entry in data["entries"] if entry["scope"] != scope]
        gone = len(data["entries"]) - len(kept)
        if gone:
            data["entries"] = kept
            _save(root, data)
    return gone
