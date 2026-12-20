"""Stagehand's personas: somebody it works as, with a kit and a taste of their own.

A persona is a name, a role, a card (how they work and write), a kit (the
camera, lenses, stock and light they use, as lines of their own: the kit is
the persona's and not a link to the library), what they judge a result by, and
whether they judge without being asked. One can be attached to Stagehand; it
then goes into the system prompt of every exchange (`stagehand.prompt`), has
memory of its own (`stagehand_memory`, scope `persona:<id>`), and gives its
opinion of what was made (`stagehand_review.opinion`).

**Two sources**, as the library has. What ships is
`prompts/stagehand/personas/personas.json`, read-only. What the person makes
is `personas.json` beside the conversation log (`stagehand.log_root()`). A
shipped persona that was edited is kept there too, whole, under the shipped
id, and taking it out of the person's file puts the shipped one back.

**Read each exchange**, as a family's card is, and not held for the
conversation: a persona is something to tweak and try, so an edit counts from
the next message. Which one is attached is in the person's file too
(`attached`), so a new conversation starts with it.

Every refusal is a `ValueError` whose text is a sentence a person or a model
can act on. No ComfyUI here; `tests/test_stagehand_personas.py` runs it on a
temp folder.
"""

import json
import os
import re
import threading
import time
import unicodedata

FILE = "personas.json"
VERSION = 1
SHIPPED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "stagehand", "personas", FILE)
JUDGE = os.path.join(os.path.dirname(SHIPPED), "judge.txt")

NAME_MAX = 40
ROLE_MAX = 80
CARD_MAX = 2400
JUDGES_MAX = 800
KIT_MAX = 10
KIT_LINE_MAX = 200
ORIGINS = ("user", "stagehand")

_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,40}")
_LOCK = threading.RLock()
_shipped = None


def shipped():
    """What the package ships, read once."""
    global _shipped
    if _shipped is None:
        with open(SHIPPED, encoding="utf-8") as handle:
            _shipped = json.load(handle)["personas"]
    return _shipped


def _path(root):
    return os.path.join(root, FILE)


def _own(root):
    """The person's file. Missing is empty; unreadable is moved aside to
    `personas.json.bad` and read as empty."""
    path = _path(root)
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        if not isinstance(data, dict) or not isinstance(data.get("personas"), list):
            raise ValueError("not a persona file")
    except FileNotFoundError:
        return {"version": VERSION, "attached": "", "personas": []}
    except (OSError, ValueError):
        try:
            os.replace(path, path + ".bad")
        except OSError:
            pass
        return {"version": VERSION, "attached": "", "personas": []}
    rows = [row for row in data["personas"] if isinstance(row, dict) and _ID.fullmatch(str(row.get("id") or ""))]
    return {"version": VERSION, "attached": str(data.get("attached") or ""), "personas": rows}


def _save(root, data):
    os.makedirs(root, exist_ok=True)
    path = _path(root)
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
    os.replace(temporary, path)


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _line(value, most, what, needed=False):
    text = " ".join(str(value or "").split())
    if needed and not text:
        raise ValueError(f"the persona has no {what}")
    if len(text) > most:
        raise ValueError(f"the {what} holds at most {most} characters; this has {len(text)}")
    return text


def _text(value, most, what, needed=False):
    text = "\n".join(line.rstrip() for line in str(value or "").strip().splitlines())
    if needed and not text:
        raise ValueError(f"the persona has no {what}")
    if len(text) > most:
        raise ValueError(f"the {what} holds at most {most} characters; this has {len(text)}. Say it shorter")
    return text


def _kit(value):
    """The kit as lines. A text is taken a line each, a leading dash dropped."""
    rows = value.splitlines() if isinstance(value, str) else value if isinstance(value, list) else []
    lines = [line for line in (" ".join(str(row or "").split()).lstrip("-•* ").strip() for row in rows) if line]
    if len(lines) > KIT_MAX:
        raise ValueError(f"a kit holds at most {KIT_MAX} lines; this has {len(lines)}")
    for line in lines:
        if len(line) > KIT_LINE_MAX:
            raise ValueError(f"a line of the kit holds at most {KIT_LINE_MAX} characters")
    return lines


def _shown(row, origin, edited=False):
    """A persona as it is listed: every field there, with where it is from."""
    return {"id": row["id"], "name": str(row.get("name") or ""), "role": str(row.get("role") or ""),
            "card": str(row.get("card") or ""), "kit": [str(line) for line in row.get("kit") or []],
            "judges": str(row.get("judges") or ""), "judging": row.get("judging", True) is not False,
            "origin": origin, "edited": edited,
            **({"created": row["created"]} if row.get("created") else {}),
            **({"changed": row["changed"]} if row.get("changed") else {})}


def _all(data):
    own = {row["id"]: row for row in data["personas"]}
    built = {row["id"] for row in shipped()}
    rows = [_shown(own.get(row["id"], row), "builtin", row["id"] in own) for row in shipped()]
    rows += [_shown(row, row.get("origin") if row.get("origin") in ORIGINS else "user")
             for row in data["personas"] if row["id"] not in built]
    return rows


def state(root):
    """`{personas, attached}`: every persona, the shipped ones first, and the
    id of the one attached, or "" (also when the one attached is gone)."""
    data = _own(root)
    rows = _all(data)
    attached = data["attached"] if any(row["id"] == data["attached"] for row in rows) else ""
    return {"personas": rows, "attached": attached}


def find(ident, root):
    """The persona of that id as it is now, or None. Never raises: a persona
    that cannot be read is an exchange without one."""
    if not ident or not isinstance(ident, str):
        return None
    try:
        return next((row for row in _all(_own(root)) if row["id"] == ident), None)
    except Exception:  # noqa: BLE001
        return None


def known(root):
    """`{id: name}` of every persona, for memory's scopes."""
    try:
        return {row["id"]: row["name"] for row in _all(_own(root))}
    except Exception:  # noqa: BLE001
        return {}


def _free_id(taken, name):
    folded = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()
    stem = re.sub(r"[^a-z0-9]+", "-", folded).strip("-")[:32] or "persona"
    ident, n = stem, 2
    while ident in taken:
        ident, n = f"{stem}-{n}", n + 1
    return ident


def save(persona, root, ident=None, origin="user"):
    """Make a persona, or change the one of `ident` -> it. A change gives only
    the fields that change. Changing a shipped one keeps the person's version
    of it under the same id."""
    if not isinstance(persona, dict):
        raise ValueError("the persona has to be an object")
    with _LOCK:
        data = _own(root)
        rows = _all(data)
        if ident is not None:
            was = next((row for row in rows if row["id"] == ident), None)
            if was is None:
                raise ValueError(f'there is no persona "{ident}"')
        else:
            was = None
        merged = {**(was or {}), **{key: persona[key] for key in ("name", "role", "card", "kit", "judges", "judging") if key in persona}}
        name = _line(merged.get("name"), NAME_MAX, "name", needed=True)
        if any(row["name"].lower() == name.lower() and row["id"] != ident for row in rows):
            raise ValueError(f'there is a persona called "{name}" already')
        stamp = _now()
        held = {"id": ident or _free_id({row["id"] for row in rows}, name), "name": name,
                "role": _line(merged.get("role"), ROLE_MAX, "role"),
                "card": _text(merged.get("card"), CARD_MAX, "card", needed=True),
                "kit": _kit(merged.get("kit")), "judges": _text(merged.get("judges"), JUDGES_MAX, "list of what they judge by"),
                "judging": merged.get("judging", True) is not False,
                "origin": (was or {}).get("origin") or (origin if origin in ORIGINS else "user"),
                "created": (was or {}).get("created") or stamp, "changed": stamp}
        data["personas"] = [row for row in data["personas"] if row["id"] != held["id"]] + [held]
        _save(root, data)
        return next(row for row in _all(data) if row["id"] == held["id"])


def remove(ident, root):
    """Take a persona out -> `{removed, persona}`. A shipped one that was
    edited goes back to what ships (`removed` is False, `persona` the shipped
    one); a shipped one as it ships cannot be taken out."""
    with _LOCK:
        data = _own(root)
        if not any(row["id"] == ident for row in data["personas"]):
            if any(row["id"] == ident for row in shipped()):
                raise ValueError("a persona that ships cannot be deleted; detach it instead")
            raise ValueError(f'there is no persona "{ident}"')
        data["personas"] = [row for row in data["personas"] if row["id"] != ident]
        back = next((row for row in _all(data) if row["id"] == ident), None)
        if back is None and data["attached"] == ident:
            data["attached"] = ""
        _save(root, data)
    return {"removed": back is None, "persona": back}


def attach(ident, root):
    """Attach a persona to Stagehand, or none with "" -> the id attached."""
    ident = str(ident or "")
    with _LOCK:
        data = _own(root)
        if ident and not any(row["id"] == ident for row in _all(data)):
            raise ValueError(f'there is no persona "{ident}"')
        data["attached"] = ident
        _save(root, data)
    return ident


# ---- what the model is told ------------------------------------------------------

LEAD = ("For this conversation you work as {name}{role}. The person attached this persona to you for how "
        "{name} works, and wants to see it in everything you write and make.")
KIT = ("Your kit. It is yours: you work with it unless the person names something else, and you put it into "
       "the words the model on screen understands.")
JUDGES = "What you judge a result by:"
FREE = """As {name}, this changes what is said above:
- You write freely. Where the person leaves something open (framing, lens, light, colour, mood, what happens), decide it as {name} would and write it out in full, from your kit and your taste, without asking first.
- You speak in your own voice, and say so when you would do something differently.
- You say what you think of a result, by what you judge by: what works, what does not, and what you would change.
What stays: you make a picture, change the film or offer a render only when the person asks for it. When you would make something again, you propose it and the person decides."""


def block(persona):
    """The text that goes after the system prompt for an attached persona."""
    name = persona["name"]
    role = f", {persona['role']}" if persona.get("role") else ""
    parts = [LEAD.format(name=name, role=role), persona["card"]]
    if persona.get("kit"):
        parts.append(KIT + "\n" + "\n".join(f"- {line}" for line in persona["kit"]))
    if persona.get("judges"):
        parts.append(f"{JUDGES}\n{persona['judges']}")
    parts.append(FREE.format(name=name))
    return "\n\n".join(parts)


def judge_system(persona, clip=False, language=""):
    """The system text of the request in which a persona looks at a result
    (`stagehand_review.opinion`): who they are, and how to answer."""
    with open(JUDGE, "r", encoding="utf-8") as handle:
        how = handle.read().strip()
    name = persona["name"]
    role = f", {persona['role']}" if persona.get("role") else ""
    parts = [f"You are {name}{role}.", persona["card"]]
    if persona.get("kit"):
        parts.append("Your kit:\n" + "\n".join(f"- {line}" for line in persona["kit"]))
    if persona.get("judges"):
        parts.append(f"{JUDGES}\n{persona['judges']}")
    parts.append(how.replace("{thing}", "clip" if clip else "picture"))
    if language and language.lower() not in ("en", "english"):
        parts.append(f"Write in {language}.")
    return "\n\n".join(parts)
