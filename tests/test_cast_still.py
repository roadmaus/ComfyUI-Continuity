"""A still has the cast a shot has (`compile_image.cast_into_still`).

The image compilers know pictures and a prompt, so a member is written in
those — their picture where their name stood, their description after it,
what they wear on this family onto the stack — by one expansion the PreStage
node and the chat's room both run. Runs standalone, like `test_cast_lora.py`.

    python3 tests/test_cast_still.py
"""

import json
import os
import sys

import layout

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from harness import FAILURES, check, passed

_pkg = layout.load("canvas", "registry", "contextir", "subjects", "compile", "compile_image", "h3image_still",
                   "krea2_still", "ideogram4_still", "qwenedit_still", "flux2klein_still", "moss_still")
ci, compiler = _pkg.compile_image, _pkg.compile
krea, klein, qwen, ideogram = _pkg.krea2_still, _pkg.flux2klein_still, _pkg.qwenedit_still, _pkg.ideogram4_still
moss = _pkg.moss_still

ANNA_KLEIN = {"name": "people/anna_klein.safetensors", "strength": 0.7, "triggers": ["ann4"]}
ANNA_H3 = {"name": "people/anna_h3.safetensors", "strength": 0.8, "triggers": ["ohwx anna"]}
ADAPTER = {"name": "krea2_identity_edit_v2.safetensors", "strength": 1.0}


def anna(**extra):
    return {"handle": "anna", "from": ["img-1", "img-2"], "description": "a red coat", **extra}


def blob(prompt, subjects, refs=None, **extra):
    return {"version": 1, "arch": "flux2klein", "prompt": prompt, "aspect": "1:1", "short_edge": 1024,
            "refs": refs if refs is not None else [{"handle": "img-1", "filename": "anna_front.png"},
                                                    {"handle": "img-2", "filename": "anna_side.png"}],
            "subjects": subjects, "loras": [{"name": "style.safetensors", "strength": 0.5}], **extra}


def refs_of(payload):
    return payload.refs


# ---- the expansion ------------------------------------------------------------

out = ci.cast_into_still(blob("@anna at dusk", [anna(wears={"flux2klein": {"loras": [ANNA_KLEIN]},
                                                            "h3": {"loras": [ANNA_H3]}})]),
                         "flux2klein", "flux2")
check("her name becomes her first picture, with her words after it",
      out["prompt"], "@img-1 (a red coat) at dusk")
check("only the picture that stands for her rides in — her second stays off the render",
      [r["handle"] for r in out["refs"]], ["img-1"])
check("she wears Klein's row on Klein, after the stack's own",
      [e["name"] for e in out["loras"]], ["style.safetensors", "people/anna_klein.safetensors"])
check("on an edit family her picture is never the one changed",
      out.get(ci.EDIT_FIRST_FIELD), None)

plain = ci.cast_into_still(blob("@anna beside @img-9", [anna()],
                                refs=[{"handle": "img-9", "filename": "wall.png"},
                                      {"handle": "img-1", "filename": "anna_front.png"}]),
                           "flux2klein", "flux2")
check("a picture cited plain leads, hers follows, and the render edits the plain one",
      ([r["handle"] for r in plain["refs"]], plain.get(ci.EDIT_FIRST_FIELD)), (["img-9", "img-1"], None))

uncited = ci.cast_into_still(blob("a fox", [anna()]), "flux2klein", "flux2")
check("a member nobody names takes their pictures with them", uncited["refs"], [])
check("...unless the prompt writes the handle itself",
      [r["handle"] for r in ci.cast_into_still(blob("a fox by @img-2", [anna()]), "flux2klein", "flux2")["refs"]],
      ["img-2"])

words = ci.cast_into_still(blob("@anna at dusk", [anna(wears={"flux2klein": {"send": "words"}})]),
                           "flux2klein", "flux2")
check("sent as words, she is her description and no picture", (words["prompt"], words["refs"]),
      ("a red coat at dusk", []))
bound = [{"handle": "img-1", "filename": "anna_front.png",
          "mods": {"flux2": "refmod:cast/anna.flux2", "h3_video": "refmod:cast/anna"}}]
saved = ci.cast_into_still(blob("@anna", [anna()], refs=bound), "flux2klein", "flux2")
check("left to decide, her picture rides in with its renditions",
      saved["refs"][0].get("mods"), {"flux2": "refmod:cast/anna.flux2", "h3_video": "refmod:cast/anna"})
pictures = ci.cast_into_still(blob("@anna", [anna(wears={"flux2klein": {"send": "pictures"}})], refs=bound),
                              "flux2klein", "flux2")
check("sent as pictures, the picture and none of its renditions", "mods" in pictures["refs"][0], False)

mod_only = [{"handle": "img-1", "filename": "refmod:cast/anna", "space": "h3_video"}]
check("a saved reference in another family's space is her words",
      ci.cast_into_still(blob("@anna", [anna()], refs=mod_only), "flux2klein", "flux2")["prompt"], "a red coat")
check("...and one in this family's space is her picture",
      ci.cast_into_still(blob("@anna", [anna()], refs=[{**mod_only[0], "space": "flux2"}]),
                         "flux2klein", "flux2")["prompt"], "@img-1 (a red coat)")
check("a family whose published weights drop pictures gets her words",
      [ci.cast_into_still(blob("@anna", [anna()]), "ideogram4", None)[key] for key in ("prompt", "refs")],
      ["a red coat", []])
check("...her picture where somebody chose it",
      ci.cast_into_still(blob("@anna", [anna(wears={"ideogram4": {"send": "pictures"}})]),
                         "ideogram4", None)["prompt"], "@img-1 (a red coat)")
check("...and her picture where there are no words to send",
      ci.cast_into_still(blob("@anna", [{"handle": "anna", "from": ["img-1"]}]),
                         "ideogram4", None)["prompt"], "@img-1")
bare = ci.cast_into_still(blob("@anna at dusk", [{"handle": "anna", "wears": {"flux2klein": {"loras": [ANNA_KLEIN]}}}],
                               refs=[]), "flux2klein", "flux2")
check("somebody who is only a LoRA is its trigger word, where the name stood",
      (bare["prompt"], [(e["name"], e.get("triggers")) for e in bare["loras"]]),
      ("ann4 at dusk", [("style.safetensors", None), ("people/anna_klein.safetensors", [])]))
check("...which the compiled prompt says once", klein.compile_still(bare, lambda name: (1024, 1024)).prompt, "ann4 at dusk")
try:
    ci.cast_into_still(blob("@anna", [{"handle": "anna", "wears": {"krea2": {"loras": [ANNA_KLEIN]}}}], refs=[]),
                       "flux2klein", "flux2")
    FAILURES.append("a member whose only LoRA is another family's is drawn")
except compiler.CompileError:
    pass
try:
    ci.cast_into_still(blob("@anna", [{"handle": "anna", "from": ["img-7"]}], refs=[]), "flux2klein", "flux2")
    FAILURES.append("a member with no picture here and no words is drawn")
except compiler.CompileError as exc:
    check("a member with no picture here and no words is refused, with the way out",
          "describe them" in str(exc), True)
check("no cast is the blob untouched", ci.cast_into_still({"prompt": "x", "refs": []}, "krea2", None),
      {"prompt": "x", "refs": []})

# ---- through the still compiler -----------------------------------------------

payload = ci.compile_prestage(blob("@anna at dusk", [anna(wears={"flux2klein": {"loras": [ANNA_KLEIN]}})]), klein)
check("the still cites her picture by its slot, her trigger word in front",
      payload.prompt, "ann4, Picture 1 (a red coat) at dusk")
check("...loads that picture alone, wearing her LoRA", (payload.refs, [e["name"] for e in payload.loras]),
      (["anna_front.png"], ["style.safetensors", "people/anna_klein.safetensors"]))

krea_blob = {**blob("@anna at dusk", [anna(wears={"krea2": {"loras": [ADAPTER]}})]), "arch": "krea2",
             "models": {"krea2": {}}}
adapted = ci.compile_prestage(krea_blob, krea)
check("Krea 2 reads her picture through the adapter she wears, with no field naming it",
      (adapted.refs, [e["name"] for e in adapted.loras]),
      (["anna_front.png"], ["style.safetensors", "krea2_identity_edit_v2.safetensors"]))
bare = ci.compile_prestage({**krea_blob, "subjects": [anna()]}, krea)
check("...and without one she is her description", (bare.refs, bare.prompt), ([], "a red coat at dusk"))
BOTH = (["anna_front.png"], "Picture 1 (a red coat) at dusk")


def sent(arch, module, member=None, **extra):
    out = ci.compile_prestage({**krea_blob, "arch": arch, "subjects": [member or anna()], **extra}, module)
    return out.refs, out.prompt


check("...or both, where the settings say so", sent("krea2", krea, cast_pictures=True), BOTH)
check("...or where her card says so",
      sent("krea2", krea, anna(wears={"krea2": {"send": "pictures"}})), BOTH)
check("...and her picture where there are no words", sent("krea2", krea, {"handle": "anna", "from": ["img-1", "img-2"]}),
      (["anna_front.png"], "Picture 1 at dusk"))
check("an edit checkpoint is sent her picture",
      sent("krea2", krea, models={"krea2": {"model": "krea2_edit.safetensors"}}), BOTH)
check("...and only the checkpoint this render loads counts",
      sent("krea2", krea, models={"krea2": {"model": "krea2_edit.safetensors"}},
           turbo={"krea2": {"on": True, "quality": "good"}}), ([], "a red coat at dusk"))
check("a LoRA named as the adapter counts, one turned down to nothing does not",
      [sent("krea2", krea, ref_lora="mine.safetensors",
            loras=[{"name": "mine.safetensors", "strength": s}])[0] for s in (1, 0)], [["anna_front.png"], []])
check("MOSS-Image goes by the same rule",
      [sent("moss", moss)[0], sent("moss", moss, loras=[{"name": "moss_edit.safetensors", "strength": 1}])[0],
       sent("moss", moss, cast_pictures=True)[0]], [[], ["anna_front.png"], ["anna_front.png"]])
check("a picture cited by hand is sent whatever the setting",
      sent("krea2", krea, prompt="a fox by @img-2")[0], ["anna_side.png"])
check("Ideogram 4.0 drops pictures, so the setting does not send it one",
      ci.cast_into_still({**blob("@anna", [anna()]), "cast_pictures": True}, "ideogram4", None)["refs"], [])

# ---- a prompt that is a JSON layout ---------------------------------------------
#
# MOSS-Image's layout names the cast by handle like any prompt; what stands in
# for the handle and the trigger words in front must leave it valid JSON.

QUOTED = {"handle": "anna", "from": [], "description": 'a jacket with "STAFF" on the back, a \\ in her badge'}
LAYOUT = json.dumps({"summary": {"caption": "@anna at a market stall", "canvas": "single"},
                     "items": [{"label": "character", "caption": "@anna, waving", "bbox": [-100, -50, 100, 50]}],
                     "bbox_coord_space": "abs_centralized", "bbox_format": "yxyx"})
moss_blob = {"version": 1, "arch": "moss", "prompt": LAYOUT, "aspect": "1:1", "short_edge": 1024,
             "refs": [], "subjects": [QUOTED],
             "loras": [{"name": "grain.safetensors", "strength": 0.6, "triggers": ["film grain"]}]}
laid = ci.cast_into_still(moss_blob, "moss", None)
check("in a layout her handle becomes her words, escaped, and the layout stays JSON",
      json.loads(laid["prompt"])["items"][0]["caption"],
      'a jacket with "STAFF" on the back, a \\ in her badge, waving')
check("in prose a description's backslash is text, not a template escape",
      ci.cast_into_still({**moss_blob, "prompt": "@anna waves"}, "moss", None)["prompt"],
      'a jacket with "STAFF" on the back, a \\ in her badge waves')
compiled = json.loads(ci.compile_prestage(moss_blob, moss).prompt)
check("MOSS-Image: the trigger words go in front of the layout's caption, not in front of the layout",
      compiled["summary"]["caption"].startswith("film grain, a jacket with"), True)
check("...and the rest of the layout is as written",
      (compiled["items"][0]["bbox"], compiled["bbox_format"]), ([-100, -50, 100, 50], "yxyx"))
check("a prose prompt still takes them in front",
      ci.compile_prestage({**moss_blob, "prompt": "a fox"}, moss).prompt, "film grain, a fox")
check("Ideogram's pasted caption takes them in its high-level description",
      ci._with_triggers('{"high_level_description": "a fox"}', ["ann4"]), '{"high_level_description": "ann4, a fox"}')
check("Ideogram 4.6's edit caption takes them in its high-level instruction",
      ci._with_triggers('{"instruction_caption": {"high_level_instruction": "Add a hat"}}', ["ann4"]),
      '{"instruction_caption": {"high_level_instruction": "ann4, Add a hat"}}')
check("a layout with no caption field takes them in front, as before",
      ci._with_triggers('{"items": []}', ["ann4"]), 'ann4, {"items": []}')
check("braces that are not a JSON object are prose", ci.layout_of("{day|night} street"), None)

passed("a still has the cast a shot has: pictures, words and what they wear, per family")
