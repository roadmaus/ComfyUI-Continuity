"""What the prompt library does to a text (`web/creator/library.js`).

    python3 tests/test_library_text.py

An entry on a shot is its words in the shot's text, and what is on a shot is
read back off them. So an entry put on and taken off again has to leave the
text as it was, its own words only, and a text edited by hand has to stop
claiming the entry. None of this fails loudly: a wrong cut eats a sentence of
somebody's prompt.

Needs node, and skips itself without it.
"""

import shutil
import sys
import tempfile

import layout
from harness import check, passed

if not shutil.which("node"):
    print("node is not here: skipped")
    sys.exit(0)

pkg = layout.load("library")

SCRIPT = """
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const state = JSON.parse(process.argv[1]);
const L = await import("./web/creator/library.js");
const P = await import("./web/creator/presets.js");
const { categories } = state;
const label = new Map(categories.map((kind) => [kind.id, kind.label]));
const own = { id: "my.riso", category: "style", title: "Riso print", prompt: "Two-colour risograph print, coarse halftone", tags: [], origin: "user" };
const entries = [...state.entries, own].map((item) => ({ ...item, label: label.get(item.category) }));
const of = (id) => entries.find((item) => item.id === id);
const kind = (item) => categories.find((one) => one.id === item.category);
const put = (text, id) => L.withEntry(text, of(id), kind(of(id)), entries);
const ids = (text) => L.worn(text, entries.filter((item) => item.category !== "style")).map((item) => item.id);
P.addStyleVocabulary([own.prompt]);

const out = {};
// Every entry that ships, on and off again, over texts that end every way.
out.round = [];
for (const text of ["", "She waits.", "She waits", "Line one.\\n\\nLine two.", "Clothing: something of my own."]) {
  for (const item of state.entries) {
    const on = put(text, item.id);
    const back = L.without(on, of(item.id));
    if (ids(on).join() !== item.id) out.round.push(["not worn alone", text, item.id, ids(on)]);
    if (back.replace(/[.]$/, "") !== text.replace(/[.]$/, "")) out.round.push(["changed", text, item.id, back]);
  }
}
const coat = put("She waits", "clothing.wool-coat");
out.sentence = coat.slice(0, 40);
out.twice = put(coat, "clothing.wool-coat") === coat;
out.edited = ids(coat.replace("camel", "navy"));
out.reflowed = ids(coat.replace(/ /g, "  ").toUpperCase());
const lit = put(coat, "lighting.golden-hour");
out.both = ids(lit);
out.middle = L.without(lit, of("clothing.wool-coat")).startsWith("She waits. Lighting: ");
out.single = ids(L.withEntry(lit, of("lighting.neon"), { attach_mode: "single" }, entries));
const styled = L.withEntry("She waits.", own, null, entries);
out.styled = styled;
out.unstyled = L.without(styled, own);
out.search = L.search(entries, "put her in a wool coat").map(({ row }) => row.id)[0];
out.subject = L.search(entries, "", { category: "clothing", subject: "male" }).every(({ row }) => row.subject !== "female");
out.none = L.search(entries, "zeppelin").length;
out.near = L.nearest(entries, { category: "clothing", title: "Camel coat", prompt: of("clothing.wool-coat").prompt.replace("camel", "tan") })?.id;
out.far = L.nearest(entries, { category: "clothing", title: "Yellow oilskin", prompt: "A heavy yellow oilskin to the shin with a storm flap" });

// At a place in a text, as the prompt box writes it.
const sun = of("lighting.golden-hour"), wool = of("clothing.wool-coat");
const words = (item) => item.prompt.replace(/[.]$/, "");
const low = (item) => words(item)[0].toLowerCase() + words(item).slice(1);
const at = (text, item, mode = "multi") => L.place(text.replace("|", ""), text.indexOf("|"), item, { attach_mode: mode }, entries).text;
const same = (got, want) => (got.trimEnd() === want ? true : got);
out.place = {
  empty: same(at("|", sun), `Lighting: ${words(sun)}.`),
  joined: same(at("She is wearing | at the gate.", wool), `She is wearing ${low(wool)} at the gate.`),
  between: same(at("She waits. | He leaves.", sun), `She waits. Lighting: ${words(sun)}. He leaves.`),
  ended: same(at("She waits |", sun), `She waits. Lighting: ${words(sun)}.`),
  middle: same(at("She waits | at the gate.", wool), `She waits, ${low(wool)}, at the gate.`),
  stop: same(at("She waits|. He leaves.", sun), `She waits. Lighting: ${words(sun)}. He leaves.`),
  line: same(at("One.\\n|\\nTwo.", sun), `One.\\nLighting: ${words(sun)}.\\nTwo.`),
};
// Wherever it was put, taking it out again leaves the text, and it is found once.
out.places = [];
for (const text of ["|She waits.", "She is wearing | at the gate.", "She waits. | He leaves.", "She waits | at the gate.", "She waits|. He leaves."]) {
  for (const item of state.entries) {
    const on = at(text, item), spans = L.pills(on, entries);
    const back = spans.length === 1 ? L.cut(on, spans[0].start, spans[0].end).trim() : `${spans.length} pills`;
    if (back !== text.replace("|", "").replace(/ +/g, " ").trim()) out.places.push([text, item.id, back]);
  }
}
const both = at("She waits. | He leaves.", sun);
out.moved = same(at(`${both}|`, sun), `She waits. He leaves. Lighting: ${words(sun)}.`);
out.one = L.pills(at(`${both}|`, of("lighting.neon"), "single"), entries).map((one) => one.entry.id);
const [span] = L.pills(both, entries);
out.swapped = same(L.swapped(both, span, of("lighting.neon")), `She waits. Lighting: ${words(of("lighting.neon"))}. He leaves.`);

// Words that belong to another category.
out.strays = state.entries.map((item) => [item.id, L.strays(item.prompt, kind(item))]).filter(([, found]) => found.length);
out.worn = L.strays("A tall woman with long red hair in a green gown, worn with horsehair trim and walking boots", kind(wool));

// On the piece: a lone shot's own text, the film's where there are more.
const film = (n) => ({ prompt: "Film.", segments: Array.from({ length: n }, () => ({ prompt: "Shot.", assets: [], loras: [] })) });
const plus = (text) => `${text}+`;
const lone = film(1), many = film(2);
P.applyToPiece({ words: plus }, ["words"], lone, null); P.applyToPiece({ words: plus }, ["words"], many, null);
out.piece = [lone.prompt, lone.segments[0].prompt, many.prompt, many.segments[0].prompt];
console.log(JSON.stringify(out));
"""

with tempfile.TemporaryDirectory() as root, layout.pack(skip=["atlas"]) as target:
    out = layout.in_pack(SCRIPT, target, pkg.library.state(root))

check("every entry goes on and comes off and leaves the text", out["round"], [])
check("it goes in as a sentence after the category's name", out["sentence"], "She waits. Clothing: A knee-length doubl")
check("it is not put on twice", out["twice"], True)
check("words changed by hand are no longer the entry's", out["edited"], [])
check("spacing and case do not matter", out["reflowed"], ["clothing.wool-coat"])
check("two categories stand side by side", out["both"], ["clothing.wool-coat", "lighting.golden-hour"])
check("one is taken from before another", out["middle"], True)
check("a category of one at a time swaps", out["single"], ["clothing.wool-coat", "lighting.neon"])
check("a style leads", out["styled"].startswith("Two-colour risograph print, coarse halftone"), True)
check("and comes off by itself", out["unstyled"].lower(), "she waits.")
check("a request finds the entry it means", out["search"], "clothing.wool-coat")
check("nothing for the other body", out["subject"], True)
check("nothing found is nothing", out["none"], 0)
check("a near copy is seen", out["near"], "clothing.wool-coat")
check("something else is not", out["far"], None)
check("it is written for where it is put", out["place"], dict.fromkeys(out["place"], True))
check("and comes out of there leaving the text", out["places"], [])
check("one already in the text moves", out["moved"], True)
check("a category of one at a time holds one wherever it is put", out["one"], ["lighting.neon"])
check("one changed for another stays as it was written", out["swapped"], True)
check("what ships keeps to its categories", out["strays"], [])
check("an outfit that describes its wearer is caught", out["worn"], ["woman", "hair"])
check("a lone shot's text is its own", out["piece"], ["Film.", "Shot.+", "Film.+", "Shot."])

passed("the library's words go in and come out whole")
