"""The cast card's Refine, and the rows it writes reaching every model.

    python3 tests/test_cast_describe.py

Three halves of one feature. `castdescribe` is what the model is asked and how
its answer is read; `state.landLooks` is how that answer (or Stagehand's) is put
onto the member's rows without writing over anything somebody typed; and
`subjects.appearance` is what those rows become on a surface that knows a member
by words alone — a still on a model with no reference input, and the caption
families' refiners — which used to read the description and drop the rows.

The JS half needs node and skips itself without it; the rest is pure Python.
"""

import json

import layout
from harness import check, passed

pkg = layout.load("prompting", "canvas", "registry", "contextir", "subjects", "compile",
                  "compile_image", "flux2klein_still", "castdescribe")
describe, subjects, ci, RefineError = pkg.castdescribe, pkg.subjects, pkg.compile_image, \
    pkg.prompting.RefineError


def raises(label, fn, needle):
    try:
        fn()
    except RefineError as exc:
        check(f"{label} says why", needle in str(exc), True)
        return
    check(f"{label} refuses", "returned", "raised")


# ---- what the model is asked ------------------------------------------------------

KEEPER = {"handle": "keeper", "takes": "person",
          "description": "a 60 year old bearded lighthouse keeper.",
          "features": [{"attr": "face", "is": ""},
                       {"attr": "hair", "is": "thinning white hair", "instead": ""},
                       {"attr": "build", "is": "wiry", "guessed": True},
                       {"attr": "clothing", "is": ""},
                       {"is": "a red knit watch cap", "guessed": True},
                       {"is": "a scar through the left eyebrow"}]}

said = describe.message(KEEPER)
check("the member is named with what they are and the person's own words",
      said.splitlines()[:2], ["WHO", "@keeper, a person: a 60 year old bearded lighthouse keeper"])
check("a row somebody wrote is shown as written, attribute first",
      "  hair: thinning white hair" in said and "  a scar through the left eyebrow" in said, True)
check("a row Refine wrote is not shown as written: it is what is being written again",
      "wiry" in said or "watch cap" in said, False)
check("the rows to fill are the empty attributes and the guessed ones",
      "ROWS TO FILL\n  face, build, clothing" in said, True)
check("the message ends on the instruction", said.splitlines()[-1].startswith("Write what is still missing"), True)
check("no pictures, no pictures block", "PICTURES" in said, False)
check("pictures are counted", "2 pictures of them are attached." in describe.message(KEEPER, 2), True)
check("an object is called one", describe.message({"handle": "lamp", "takes": "object",
                                                   "description": "a brass lamp"}).splitlines()[1],
      "@lamp, an object: a brass lamp")
raises("a member with no words, no rows and no pictures",
       lambda: describe.message({"handle": "nobody", "features": [{"attr": "face"}]}),
       "say who @nobody is first")
check("...but a picture is enough to go on",
      "@nobody, a person" in describe.message({"handle": "nobody"}, 1), True)

# ---- how the answer is read --------------------------------------------------------

check("a fenced object is read, stops and doubles tidied away",
      describe.read('Here:\n```json\n{"looks": ["hair: white hair.", "  a navy  peacoat ", "a navy peacoat", "", 3]}\n```'),
      ["hair: white hair", "a navy peacoat"])
check("a long list is cut to the most a member holds",
      len(describe.read(json.dumps({"looks": [f"thing {n}" for n in range(40)]}))),
      describe.MOST_LOOKS)
raises("a reply with no list", lambda: describe.read('{"rows": []}'), "without a list")
raises("a reply whose list says nothing", lambda: describe.read('{"looks": ["", "  "]}'), "nothing about how they look")

seen = []


def ask(system, message, pictures):
    seen.append((system, message, list(pictures)))
    return '{"looks": ["face: a weathered, wind-burnt face", "a full grey-white beard"]}'


check("describe asks once and answers the phrases",
      describe.describe(KEEPER, ask, ["p1", "p2", "p3", "p4"]),
      ["face: a weathered, wind-burnt face", "a full grey-white beard"])
check("...with the prompt file as the system text", seen[0][0].startswith("You help keep a member"), True)
check("...and at most three pictures, counted in the message",
      (seen[0][2], "3 pictures of them are attached." in seen[0][1]), (["p1", "p2", "p3"], True))

# ---- the rows reach a model that knows them by words ------------------------------

member = subjects.parse([{"handle": "keeper", "description": "a lighthouse keeper.",
                          "features": [{"attr": "face"}, {"attr": "hair", "is": "white hair"},
                                       {"attr": "clothing", "is": "a grey coat", "instead": "a yellow oilskin"},
                                       {"is": "a full grey-white beard"}]}])[0]
check("appearance is the description, then the described rows, the change as it will be",
      member.appearance, "a lighthouse keeper, with white hair, a yellow oilskin, and a full grey-white beard")
check("no rows, the description alone",
      subjects.parse([{"handle": "a", "description": "a red coat."}])[0].appearance, "a red coat")
check("rows and no description: the noun carries them",
      subjects.parse([{"handle": "a", "features": ["short silver hair"]}])[0].appearance,
      "the person with short silver hair")

still = ci.cast_into_still({"version": 1, "arch": "flux2klein", "prompt": "@keeper on the gallery at dusk",
                            "refs": [], "loras": [],
                            "subjects": [{"handle": "keeper", "from": [], "description": "a lighthouse keeper",
                                          "features": [{"attr": "hair", "is": "white hair"},
                                                       {"is": "a red knit watch cap"}]}]},
                           "flux2klein", "flux2")
check("a still with no picture of them is given their rows as well as their words",
      still["prompt"], "a lighthouse keeper, with white hair and a red knit watch cap on the gallery at dusk")

# ---- landing phrases on the rows (the frontend) -------------------------------------

layout.skip_without_node()

SCRIPT = """
const s = await import(process.argv[1]);
const keeper = () => ({ handle: "keeper", takes: "person", from: [], description: "a lighthouse keeper",
  features: [{ attr: "face", is: "" }, { attr: "hair", is: "thinning white hair" },
             { attr: "build", is: "" }, { attr: "clothing", is: "" }], seeded: true });
const first = keeper();
const landed = s.landLooks(first, ["face: a weathered face", "hair: a black quiff", "Clothing: a navy peacoat.",
  "a red knit watch cap", "a red knit watch cap", "eyes: pale blue"], { guessed: true });
const again = structuredClone(first);
again.features.find((row) => row.attr === "face").is = "a long, narrow face";
delete again.features.find((row) => row.attr === "face").guessed;
s.landLooks(again, ["build: heavy-set", "a yellow sou'wester"], { guessed: true });
const fresh = s.seedSubject({ handle: "ben", takes: "person", from: [] });
s.landLooks(fresh, ["hair: red hair", "freckles"]);
const replaced = structuredClone(fresh);
replaced.features.find((row) => row.attr === "hair").instead = "a shaved head";
s.landLooks(replaced, ["face: a round face"], { replace: true });
console.log(JSON.stringify({
  landed, first: first.features, again: again.features, fresh: fresh.features, replaced: replaced.features,
  looks: s.looksOf(first), kept: s.subjectFeatures({ features: [{ is: "x", guessed: true }, { is: "y", guessed: "yes" }] }),
}));
"""
js = layout.run(SCRIPT, layout.js("state.js"))
check("phrases land: empty attributes filled, a written one passed by, the rest as rows of their own",
      js["first"], [{"attr": "face", "is": "a weathered face", "instead": "", "guessed": True},
                    {"attr": "hair", "is": "thinning white hair", "instead": ""},
                    {"attr": "build", "is": "", "instead": ""},
                    {"attr": "clothing", "is": "a navy peacoat", "instead": "", "guessed": True},
                    {"is": "a red knit watch cap", "instead": "", "guessed": True},
                    {"is": "eyes: pale blue", "instead": "", "guessed": True}])
check("...and how many landed", js["landed"], 4)
check("a second Refine takes back what the first guessed, and keeps what was typed over",
      js["again"], [{"attr": "face", "is": "a long, narrow face", "instead": ""},
                    {"attr": "hair", "is": "thinning white hair", "instead": ""},
                    {"attr": "build", "is": "heavy-set", "instead": "", "guessed": True},
                    {"attr": "clothing", "is": "", "instead": ""},
                    {"is": "a yellow sou'wester", "instead": "", "guessed": True}])
check("Stagehand's looks are not guesses",
      js["fresh"], [{"attr": "face", "is": "", "instead": ""}, {"attr": "hair", "is": "red hair", "instead": ""},
                    {"attr": "build", "is": "", "instead": ""}, {"attr": "clothing", "is": "", "instead": ""},
                    {"is": "freckles", "instead": ""}])
check("a whole new list takes the words' place and leaves a change on its row",
      js["replaced"], [{"attr": "face", "is": "a round face", "instead": ""},
                       {"attr": "hair", "is": "", "instead": "a shaved head"},
                       {"attr": "build", "is": "", "instead": ""}, {"attr": "clothing", "is": "", "instead": ""}])
check("looks read back as Stagehand writes them",
      js["looks"], ["face: a weathered face", "hair: thinning white hair", "clothing: a navy peacoat",
                    "a red knit watch cap", "eyes: pale blue"])
check("the guessed mark survives a save, and only as true",
      js["kept"], [{"is": "x", "instead": "", "guessed": True}, {"is": "y", "instead": ""}])

# The two sides agree on which phrases a member's rows say, in which order.
rows = [{"attr": "face", "is": "a weathered face"}, {"attr": "hair", "is": "white hair", "instead": "a shaved head"},
        {"attr": "build"}, {"is": "a red knit watch cap"}]
mirror = layout.run("""
const s = await import(process.argv[1]);
console.log(JSON.stringify(s.looksOf({ features: JSON.parse(process.argv[2]) })));
""", layout.js("state.js"), rows)
check("looksOf says the phrases appearance joins, in its order",
      (mirror, subjects.parse([{"handle": "a", "features": rows}])[0].appearance),
      (["face: a weathered face", "hair: a shaved head", "a red knit watch cap"],
       "the person with a weathered face, a shaved head, and a red knit watch cap"))

passed("the cast card's Refine asks, lands and reaches every model")
