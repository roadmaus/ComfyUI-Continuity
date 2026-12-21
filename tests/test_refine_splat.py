"""The SPLAT refine template: a capture the Splats bench can pose and train on.

    python3 tests/test_refine_splat.py

Runs standalone: no torch, no ComfyUI, no model. The model is a stub that
records what it was asked and answers with a valid reply.

SPLAT is a capture template, not a mode. The mode is still derived from what is
attached — so a start frame still opens the video — and SPLAT's section goes
after the mode's template, where it binds over the worked example's movement.
These checks pin that: both families offer it, both put it after the mode's own
template, a pinned SPLAT never forces the mode, and a lone card is never asked
for cuts under it.
"""

import importlib.util
import json
import re
import sys
import types

import layout
from harness import check, passed


def _load():
    """`refine_routes`, with the model and the disk stubbed — `test_refine_plan`'s way."""
    web = types.ModuleType("aiohttp.web")
    for name in ("get", "post", "json_response", "Response"):
        setattr(web, name, lambda *a, **k: None)
    aiohttp = types.ModuleType("aiohttp")
    aiohttp.web = web

    def route(*a, **k):
        return lambda handler: handler

    server = types.ModuleType("server")
    server.PromptServer = types.SimpleNamespace(
        instance=types.SimpleNamespace(
            routes=types.SimpleNamespace(get=route, post=route)))
    sys.modules.setdefault("aiohttp", aiohttp)
    sys.modules.setdefault("aiohttp.web", web)
    sys.modules.setdefault("server", server)
    layout.load("canvas", "contextir", "compile", "prompting", "refine",
                "ltx25_grammar", "ltx25_refine", package="mmc")
    for name in ("media", "preview", "refine_local", "refine_skill"):
        sys.modules[f"mmc.{name}"] = types.ModuleType(f"mmc.{name}")
    sys.modules["mmc.media"].image_size = None
    spec = importlib.util.spec_from_file_location(
        "mmc.refine_routes", layout.py("refine_routes"))
    module = importlib.util.module_from_spec(spec)
    sys.modules["mmc.refine_routes"] = module
    spec.loader.exec_module(module)
    return module


routes = _load()
h3 = sys.modules["mmc.families.h3.refine"]
ltx = sys.modules["mmc.families.ltx25.refine"]


def flat(text):
    return re.sub(r"\s+", " ", text)


# ---- the templates ----------------------------------------------------------

for name, family, mode in (("h3", h3, "I2VA"), ("ltx25", ltx, "I2V")):
    prompting = family.PROMPTING
    check(f"{name} offers SPLAT, after the modes", prompting.templates[-1], "SPLAT")
    section = prompting.capture("splat")
    check(f"{name}: the pin is read in any case", section, prompting.capture("SPLAT"))
    check(f"{name}: a mode is not a capture", prompting.capture(mode), "")
    check(f"{name}: nor is auto", prompting.capture("auto"), "")
    text = flat(section)
    for phrase in ("Splats bench", "Nothing in the scene moves", "constant distance",
                   "deep focus", "no zoom", "Leave non_diegetic_music empty",
                   "Where a first frame is attached"):
        check(f"{name}: the section says {phrase!r}", phrase in text, True)
    # The worked example is a reply in the family's own JSON shape, so the one
    # thing the model imitates from it is what it is supposed to return.
    example = section[section.index('{"what_i_see"'):].strip()
    reply = json.loads(example)
    check(f"{name}: the example is one shot", len(reply["shots"]), 1)
    check(f"{name}: the example writes no score", reply["non_diegetic_music"], "")

    system = prompting.system_prompt(mode, capture=section)
    check(f"{name}: the mode's template stays",
          family.MODE_TEMPLATE[mode] in system, True)
    check(f"{name}: and SPLAT binds after it",
          system.index(section) > system.index(family.MODE_TEMPLATE[mode]), True)
    check(f"{name}: without a capture the prompt is unchanged",
          prompting.system_prompt(mode), prompting.system_prompt(mode, capture=""))
    still = prompting.system_prompt(mode, capture=section, still=True)
    check(f"{name}: a still's rule still has the last word",
          still.index("A STILL, NOT A VIDEO") > still.index(section), True)

check("H3's SPLAT writes its arc in H3's camera words", "Arc Shot" in h3.CAPTURE_TEMPLATE["SPLAT"], True)
check("LTX's SPLAT carries no H3 camera labels", "Arc Shot" in ltx.CAPTURE_TEMPLATE["SPLAT"], False)


# ---- through the route ------------------------------------------------------

ASKED = []
REPLY = json.dumps({"shots": [{"body": "A slow orbit around a still bronze lion."}],
                    "overall_soundscape": "A quiet room tone.", "non_diegetic_music": ""})


def chat(model, system, message, images, **kwargs):
    ASKED.append({"system": system, "message": message})
    # The backends hand back the whole object, prefill included.
    return REPLY


sys.modules["mmc.refine_local"].chat = chat
sys.modules["mmc.refine_local"].to_tensor = lambda picture: picture


def piece(family, seconds=12):
    return {"version": 2, "render": "chained", "prompt": "", "aspect": "16:9",
            "family": family,
            "segments": [{"prompt": "the lion statue, walk around it", "duration_s": seconds,
                          "assets": [], "loras": []}]}


for name, family, derived in (("h3", h3, "T2VA"), ("ltx25", ltx, "T2V")):
    ASKED.clear()
    plain = routes._run({"kind": "segment", "index": 0, "data": piece(name)})
    splat = routes._run({"kind": "segment", "index": 0, "data": piece(name),
                         "template": "splat"})
    check(f"{name}: unpinned, no capture is written", family.CAPTURE_TEMPLATE["SPLAT"]
          in ASKED[0]["system"], False)
    check(f"{name}: pinned, SPLAT's section is in the system prompt",
          family.CAPTURE_TEMPLATE["SPLAT"] in ASKED[1]["system"], True)
    check(f"{name}: over the derived mode's own template",
          family.MODE_TEMPLATE[derived] in ASKED[1]["system"], True)
    check(f"{name}: the mode is still the derived one", splat["mode"], derived)
    check(f"{name}: the result names the template that wrote it", splat["template"], "SPLAT")
    check(f"{name}: and says it was pinned", splat["forced"], True)
    check(f"{name}: crossing no boundary, so no pin warning",
          any("pinned" in problem for problem in splat.get("problems", [])), False)
    check(f"{name}: unpinned is still auto", (plain["template"], plain["forced"]),
          (derived, False))
    check(f"{name}: the rewrite comes back", splat["shots"][0]["body"],
          "A slow orbit around a still bronze lion.")

# A twelve-second H3 card is long enough to be cut into shots, and is asked for
# them unpinned. A capture is one continuous move, so under SPLAT it is not.
ASKED.clear()
routes._run({"kind": "segment", "index": 0, "data": piece("h3")})
routes._run({"kind": "segment", "index": 0, "data": piece("h3"), "template": "SPLAT"})
check("H3 asks a long lone card for cuts unpinned", "CUTS" in ASKED[0]["system"]
      or "cut" in ASKED[0]["system"].split("OUTPUT", 1)[1], True)
check("...and for exactly one shot under SPLAT",
      "exactly 1 entry" in ASKED[1]["system"].split("OUTPUT", 1)[1], True)

passed("the SPLAT template is offered, placed and honoured")
