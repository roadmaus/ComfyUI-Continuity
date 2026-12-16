"""What Stagehand is told before it adds to the prompt library.

    python3 tests/test_stagehand_library.py

Drives the tools of the real conversation class with the shipped library behind
them and nothing saved anywhere. What is checked: it reads what belongs in a
category before it first keeps something there, words about the person wearing
an outfit are sent back once, and a good entry goes in as it was written.

Needs node, and skips itself without it.
"""

import tempfile

import layout
from harness import check, passed

layout.skip_without_node()
pkg = layout.load("library")

SCRIPT = """
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const state = JSON.parse(process.argv[1]);
const H = await import("./web/creator/stagehand.js");
const S = await import("./web/creator/state.js");
const labels = new Map(state.categories.map((kind) => [kind.id, kind.label]));
const rows = state.entries.map((item) => ({ ...item, label: labels.get(item.category) }));
const saved = [];
const settings = { save: "auto", family: "" };
const shelves = { read: async () => ({ rows, categories: state.categories, settings }),
  write: async (door, body) => { saved.push(body.entry.title); return { entry: { id: "my.new", tags: [], ...body.entry } }; } };
const fresh = () => {
  const piece = S.parseTimeline("");
  const hand = new H.Stagehand({ timeline: () => piece, apply() {}, shelves });
  hand.abort = new AbortController();
  return async (name, args) => {
    await hand.answer({ id: "c", function: { name, arguments: JSON.stringify(args) } });
    return hand.messages.at(-1).content;
  };
};
const out = {};
const worn = { category: "clothing", title: "Green gown", prompt: "A tall woman with long red hair, smiling, in a floor-length green velvet gown." };
const gown = { category: "clothing", title: "Green gown", prompt: "A floor-length gown in deep green velvet with a square neckline and a narrow gold belt." };

let use = fresh();
out.first = await use("save_to_library", gown);
out.again = await use("save_to_library", gown);
const coat = state.entries.find((item) => item.id === "clothing.wool-coat");
out.alike = await use("save_to_library", { category: "clothing", title: coat.title, prompt: coat.prompt });

use = fresh();
out.searched = await use("find_in_library", { query: "zeppelin", category: "clothing" });
out.worn = await use("save_to_library", worn);
out.insisted = await use("save_to_library", worn);
out.other = await use("save_to_library", { category: "location", title: "Salt flat", prompt: "A white salt flat to the horizon." });

settings.save = "never";
out.never = await fresh()("save_to_library", gown);
out.saved = saved;
const { lineOf } = await import("./web/creator/stagehandwindow.js");
out.lines = [out.first, out.again].map((answer) => lineOf("save_to_library", gown, answer));
console.log(JSON.stringify(out));
"""

with tempfile.TemporaryDirectory() as root, layout.pack(skip=["atlas"]) as target:
    out = layout.in_pack(SCRIPT, target, pkg.library.state(root))

BRIEF = "An entry in clothing says one thing only. The garments only"
check("it is told what belongs before the first is kept", out["first"].startswith(f"Not kept yet: check your words first. {BRIEF}"), True)
check("...with a request cut down to it", "Her height, hair, smile and the balcony are not clothes." in out["first"], True)
check("and the same words then go in", out["again"].startswith("Kept as my.new [clothing] Green gown"), True)
check("one like an entry there is goes in too", out["alike"].startswith("Kept as my.new"), True)
check("a search that finds nothing tells it too", BRIEF in out["searched"], True)
check("an outfit that describes its wearer is sent back",
      out["worn"].startswith('Not kept yet: "woman", "hair", "smiling" do not belong in clothing.'), True)
check("once, since a word can have a use the list does not know", out["insisted"].startswith("Kept as"), True)
check("each category is told by itself", "An entry in location says one thing only." in out["other"], True)
check("where it may not save it is told only that", "cannot add to it" in out["never"], True)
check("nothing else was written", out["saved"], ["Green gown", pkg.library.entry(pkg.library.load(""), "clothing.wool-coat")["title"], "Green gown"])
check("the conversation says saved only where it was", out["lines"], ["Checking the words of “Green gown”", "Saved “Green gown” to the library"])

passed("Stagehand is told what belongs in a library entry")
