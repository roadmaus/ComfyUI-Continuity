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
WORDED = RECIPE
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
check("...and so is each place it names the main subject",
      [RECIPE["template"].count(theirs) for theirs, _ in RECIPE["target"]], [1, 1, 1])

# --- compose --------------------------------------------------------------------

plain = swap.compose(RECIPE, LOOKS)
check("without a phrase only the slot changes", plain, RECIPE["template"].replace("{details}", LOOKS))
check("a blank phrase is no phrase", swap.compose(RECIPE, LOOKS, "  <> "), plain)
check("a full stop after the description is dropped", swap.compose(RECIPE, LOOKS + ". "), plain)

phrase = "the man on the left in the grey coat"
named = swap.compose(WORDED, LOOKS, phrase)
check("a phrase is said in all three places", named.count(phrase), 3)
check("...and the template's own words for them are gone",
      [words in named for words in ("the main subject", "the guide subject")], [False, False])
check("...and nothing else moves", (named.split("; only ")[0], named.split("identity from ")[1]),
      (plain.split("; only ")[0], plain.split("identity from ")[1]))
check("the phrase is not looked for in the description",
      swap.compose(WORDED, "Male, the guide subject", phrase).count("the guide subject"), 1)

check("line breaks, tags and braces are taken out of the description",
      swap.compose(RECIPE, "Female,\n tall,\r\n<Subject 1> {details} red coat"),
      swap.compose(RECIPE, "Female, tall, Subject 1 details red coat"))
check("...and out of the phrase",
      swap.compose(WORDED, LOOKS, "the man\n<Picture 1>{details}"),
      swap.compose(WORDED, LOOKS, "the man Picture 1details"))
for empty in ("", " \n ", "<>{}", None, 4):
    check(f"a description of {empty!r} leaves it to the picture",
          swap.compose(RECIPE, empty), RECIPE["template"].replace("{details}", "Person"))
    check("...and is refused where there is no picture either",
          "description" in (refusal(lambda: swap.compose(RECIPE, empty, pictured=False)) or ""), True)

unpictured = swap.compose(RECIPE, LOOKS, phrase, pictured=False)
check("without a picture nothing cites one, and the rest stands",
      ("<Picture" in unpictured, unpictured.count(phrase), f"is the {LOOKS}, whose identity" in unpictured,
       "keeping their complete identity: facial structure" in unpictured), (False, 3, True, True))

# --- a recipe with a value missing ------------------------------------------------

check("the recipe as shipped lacks nothing", swap.pending(RECIPE, phrase), [])
check("its row is the author's", RECIPE["row"], {"steps": 8, "cfg": 1.0, "sampler_name": "euler",
      "scheduler": "simple", "shift_video": 12.0, "shift_audio": 3.0})
settled = {**RECIPE, "row": {"steps": 8}, "distill_strength": 0.5}
check("a measured recipe owes nothing", swap.pending(settled, phrase), [])
owing = {**settled, "row": {"steps": 8, "cfg": swap.PHASE_0}, "distill_strength": swap.PHASE_0,
         "target": swap.PHASE_0}
check("what is missing is named", swap.pending(owing, phrase), ["row.cfg", "distill_strength", "target"])
check("how one person is named only matters with a phrase", swap.pending(owing), ["row.cfg", "distill_strength"])
check("a phrase a recipe has no words for is refused, not guessed",
      "not known yet" in (refusal(lambda: swap.compose(owing, LOOKS, phrase)) or ""), True)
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
