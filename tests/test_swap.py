"""The character swap's recipe: the template, what goes in it, and which files.

    python3 tests/test_swap.py

Pure: no torch, no ComfyUI. The graph is `test_swap_graph.py`'s and the request
is `test_swap_route.py`'s.
"""

import hashlib

import layout
from harness import FAILURES, check, passed

pkg = layout.load("canvas", "guidelora", "swap")
swap = pkg.swap

passed("the swap's prompt is the author's, and its files are the recipe's")

RECIPE = swap.RECIPES[0]
WORDED = {**RECIPE, "wording": "<{who}>".replace("<", "[").replace(">", "]")}
LOOKS = "Female, tall, red coat"


def refusal(run):
    try:
        run()
    except swap.SwapError as problem:
        return str(problem)
    return None


# --- the template ---------------------------------------------------------------

# Copied byte for byte from the author's page (docs/character-swap.md, v1.1). If
# this fails, somebody edited the template; the page asks for it not to be.
check("the template is the author's",
      hashlib.sha256(RECIPE["template"].encode()).hexdigest(),
      "4fe4013f34064bd1a218b615a0ae470ef93433ee780a2e88d394c680f6a5c5bc")
check("its double spaces are there", RECIPE["template"].count("  "), 2)
check("it is one line", "\n" in RECIPE["template"], False)
check("the slot is in it once", RECIPE["template"].count("{details}"), 1)
check("...and so is its phrase for the main subject", RECIPE["template"].count(RECIPE["who"]), 1)

# --- compose --------------------------------------------------------------------

plain = swap.compose(RECIPE, LOOKS)
check("without a phrase only the slot changes", plain, RECIPE["template"].replace("{details}", LOOKS))
check("a blank phrase is no phrase", swap.compose(RECIPE, LOOKS, "  <> "), plain)
check("a full stop after the description is dropped", swap.compose(RECIPE, LOOKS + ". "), plain)

phrase = "the man on the left in the grey coat"
check("a phrase replaces the template's own, once, and nothing else moves",
      swap.compose(WORDED, LOOKS, phrase),
      plain.replace("the main subject of the guide video", f"[{phrase}]"))
check("the phrase is not looked for in the description",
      swap.compose(WORDED, "Male, " + RECIPE["who"], phrase).count(RECIPE["who"]), 1)

check("line breaks, tags and braces are taken out of the description",
      swap.compose(RECIPE, "Female,\n tall,\r\n<Subject 1> {details} red coat"),
      swap.compose(RECIPE, "Female, tall, Subject 1 details red coat"))
check("...and out of the phrase",
      swap.compose(WORDED, LOOKS, "the man\n<Picture 1>{details}"),
      swap.compose(WORDED, LOOKS, "the man Picture 1details"))
for empty in ("", " \n ", "<>{}", None, 4):
    check(f"a description of {empty!r} is refused",
          "description" in (refusal(lambda: swap.compose(RECIPE, empty)) or ""), True)

# --- what phase 0 still owes ----------------------------------------------------

# These read the table rather than pin it, so they hold on both sides of phase 0.
settled = {**RECIPE, "row": {"steps": 8}, "distill_strength": 0.5, "wording": "{who}"}
check("a measured recipe owes nothing", swap.pending(settled, phrase), [])
owing = {**settled, "row": {"steps": 8, "cfg": swap.PHASE_0}, "distill_strength": swap.PHASE_0,
         "wording": swap.PHASE_0}
check("what is missing is named", swap.pending(owing, phrase), ["row.cfg", "distill_strength", "wording"])
check("the wording only matters with a phrase", swap.pending(owing), ["row.cfg", "distill_strength"])
check("a phrase with no measured wording is refused, not guessed",
      "phase 0" in (refusal(lambda: swap.compose(owing, LOOKS, phrase)) or ""), True)
check("the row has every key the pass and the shift need", sorted(RECIPE["row"]),
      sorted(pkg.guidelora.ROW))

# --- the files ------------------------------------------------------------------

LORA = "h3/minimax_h3_character_swap_v1.1_ref2va_fro.safetensors"
OWN = "minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors"
SHARPEN = "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors"

check("the recipe is found by its file, in a subfolder",
      swap.pick(["a.safetensors", LORA]), (RECIPE, LORA))
check("...on Windows too", swap.pick([LORA.replace("/", "\\")])[1], LORA.replace("/", "\\"))
check("v1.0 is not v1.1",
      "not in models/loras" in (refusal(lambda: swap.pick(
          ["minimax_h3_character_swap_v1.0_ref2va_r64_gl.safetensors"])) or ""), True)
check("a recipe nobody wrote is refused", "no swap recipe" in (refusal(lambda: swap.pick([LORA], "v9")) or ""), True)

both = sorted([OWN, SHARPEN, LORA])
check("with both distills installed the swap wears its own",
      swap.distill(RECIPE, both),
      {"name": OWN, "strength": RECIPE["distill_strength"], "fallback": False})
check("...while the guide pass keeps the 4-step file", pkg.guidelora.pick_distill(both), SHARPEN)
check("without its own it falls back, and says so",
      swap.distill(RECIPE, [LORA, SHARPEN]),
      {"name": SHARPEN, "strength": pkg.guidelora.DISTILL_STRENGTH, "fallback": True})
check("with neither it is refused", "distill" in (refusal(lambda: swap.distill(RECIPE, [LORA])) or ""), True)
