"""What ComfyUI loads. The pack itself is `creator/`.

Everything used to sit here, at the root of the clone, which put thirty-four
modules in the same listing as the README, the tests, the docs and the vendored
tools — and gave the code no boundary to be inside of. It is a package now, and
this file is what ComfyUI still finds: the entry point it imports, the two
route modules that register themselves, and where the frontend lives.

Two things deliberately did *not* move. `locales/` stays at the root because
ComfyUI reads it from the custom-node directory itself rather than from any
module (`app/custom_node_manager.py`), so a translation filed under `creator/`
would be a translation nobody loads. And the node class ids inside are frozen
whatever the directories do — they are what saved workflows name.
"""

from .creator import refine_routes  # noqa: F401  (registers /continuity/refine)
from .creator import server_routes  # noqa: F401  (registers /continuity/assets)
from .creator.creator_node import comfy_entrypoint  # noqa: F401
from .creator.routes import blockout  # noqa: F401  (registers /continuity/blockout)
from .creator.routes import stagehand  # noqa: F401  (registers /continuity/stagehand)
from .creator.routes import cast  # noqa: F401  (registers /continuity/cast)
from .creator.routes import chat  # noqa: F401  (registers /continuity/chat)
from .creator.routes import control  # noqa: F401  (registers /continuity/control)
from .creator.routes import dataset  # noqa: F401  (registers /continuity/dataset)
from .creator.routes import director  # noqa: F401  (registers /continuity/director)
from .creator.routes import download  # noqa: F401  (registers /continuity/download)
from .creator.routes import families  # noqa: F401  (registers /continuity/families)
from .creator.routes import forge  # noqa: F401  (registers /continuity/forge)
from .creator.routes import library  # noqa: F401  (registers /continuity/library)
from .creator.routes import lift  # noqa: F401  (registers /continuity/lift)
from .creator.routes import neural  # noqa: F401  (registers /continuity/neural)
from .creator.routes import organize  # noqa: F401  (registers /continuity/organize)
from .creator.routes import plate  # noqa: F401  (registers /continuity/plate)
from .creator.routes import refmod  # noqa: F401  (registers /continuity/refmod)
from .creator.routes import render  # noqa: F401  (registers /continuity/render)
from .creator.routes import reveal  # noqa: F401  (registers /continuity/reveal)
from .creator.routes import splat  # noqa: F401  (registers /continuity/splat)
from .creator.routes import swap  # noqa: F401  (registers /continuity/swap)
from .creator.routes import upscale  # noqa: F401  (registers /continuity/upscale)

WEB_DIRECTORY = "./web"


def _announce():
    """One line in the startup log: which build loaded, and where it lives."""
    import logging
    import os
    import re

    version = ""
    try:
        with open(os.path.join(os.path.dirname(__file__), "pyproject.toml"), encoding="utf-8") as handle:
            found = re.search(r'^version\s*=\s*"([^"]+)"', handle.read(), re.M)
        version = f" {found.group(1)}" if found else ""
    except OSError:
        pass
    logging.getLogger("Continuity").info(
        "[Continuity]%s loaded. Free and open source: https://github.com/roadmaus/ComfyUI-Continuity",
        version)


_announce()

__all__ = ["comfy_entrypoint", "WEB_DIRECTORY"]
