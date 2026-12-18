"""Stagehand's model skills: how each family wants to be prompted.

Spec: `specs/stagehand-model-skills-spec.md`. Each family has a folder under
`prompts/stagehand/skills/`, named by its registry id, holding up to two files:

- `light.md`, a short card. The active family's card is appended to the system
  prompt of every exchange (`stagehand.prompt`).
- `heavy.md`, the full structure and special cases. Read only when the model
  calls `load_model_skill`.

Files are read from disk each time they are needed, never cached, so an edit
counts from the next exchange without a restart.

A file that has only headings (the stubs the pack ships) counts as missing:
injecting empty sections would cost context and tell the model nothing. A
family without a written card therefore behaves exactly as before.

The folder is not `creator/skills/`: that one holds the refiner's skills,
which people drop in themselves.

No ComfyUI here; `tests/test_stagehand_skills.py` runs it on a temp folder.
"""

import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "stagehand", "skills")
LEVELS = ("light", "heavy")

_HEADING = re.compile(r"^\s*#.*$", re.MULTILINE)


def _folders(root):
    try:
        with os.scandir(root) as entries:
            return sorted(entry.name for entry in entries if entry.is_dir() and not entry.name.startswith("."))
    except OSError:
        return []


def read(family, level, root=None):
    """The text of one skill file, or "" when it is missing or holds only
    headings. `family` must be a folder that exists: nothing else reaches the
    disk, so no path can be built from it."""
    root = root or ROOT
    if level not in LEVELS or family not in _folders(root):
        return ""
    try:
        with open(os.path.join(root, family, f"{level}.md"), "r", encoding="utf-8") as handle:
            text = handle.read().strip()
    except OSError:
        return ""
    return text if _HEADING.sub("", text).strip() else ""


def levels(family, root=None):
    """The levels written for a family, in `LEVELS` order."""
    return [level for level in LEVELS if read(family, level, root)]


def families(root=None):
    """The families with at least one written skill file, from the folders on disk."""
    return [family for family in _folders(root or ROOT) if levels(family, root)]


def card(family, root=None, film=None):
    """What goes after the system prompt, or "" when no card is written.

    `family` is the family on the person's screen. On the pre-stage that is an
    image family, and `film` is the film's video family: the person makes a
    still there and then asks for it to be animated, so both cards go in, each
    saying what it is for. Without the video card the model had to guess the
    folder id of the video family to load it, and guessed wrong ("minimax")."""
    family, film = str(family or ""), str(film or "")
    still = read(family, "light", root) if family else ""
    movie = read(film, "light", root) if film and film != family else ""
    if not still and not movie:
        return ""
    shown = [name for name, text in ((family, still), (film, movie)) if text]
    others = [name for name in families(root) if name not in shown]
    if movie:
        parts = []
        if still:
            parts.append(f"Stills on the pre-stage are made with {family}. Use this card for pictures:\n\n{still}")
        parts.append(f"The film is rendered with {film}. Use this card for shot texts and anything that moves:\n\n{movie}")
        mine = " or ".join(shown)
        tail = f"load_model_skill reads the heavy version of {mine}"
    else:
        parts = [f"The person's model is {family}. How it wants to be prompted:\n\n{still}"]
        tail = "load_model_skill reads its heavy version"
    tail += f", and the cards of {', '.join(others)}." if others else "."
    return "\n\n".join([*parts, tail])


def load(family, level, root=None):
    """`load_model_skill` -> the file's text. Raises ValueError with a sentence
    the model can act on."""
    family, level = str(family or "").strip(), str(level or "").strip().lower()
    if level not in LEVELS:
        raise ValueError(f'level must be "light" or "heavy", not "{level}"')
    known = families(root)
    if family not in known:
        listed = ", ".join(known) if known else "none yet"
        raise ValueError(f'no skill files for "{family}". Families with skills: {listed}')
    text = read(family, level, root)
    if not text:
        other = [name for name in levels(family, root) if name != level]
        raise ValueError(f"{family} has no {level} skill; it has {other[0]}")
    return text
