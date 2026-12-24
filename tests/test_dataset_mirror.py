"""The Dataset bench's document in the browser, held against the server's.

    python3 tests/test_dataset_mirror.py

`web/creator/datasetdoc.js` makes and changes the document that
`creator/dataset.py` keeps. Everything it builds here is put through the
server's `clean` and has to come back unchanged, the two have to agree on what
training reads, and every change has to be undone to the letter.

Needs node, and skips itself without it.
"""

import json

import layout
from harness import check, passed

layout.skip_without_node()
dataset = layout.load("crop", "dataset").dataset

PEOPLE = [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"}, {"id": "s2", "name": "Ada", "word": "dlor", "class": "engineer"},
          {"id": "s3", "name": "Riso", "word": "vorlk", "class": ""}, {"id": "s4", "name": "Teo", "word": "", "class": "unicorn"}]
CASES = ["{s1} waves. {s1} leaves.", "{s2} and {s4}", " {s3}, {s9} and {S1} ", "nobody", "", "{s1}{s1}", "a {b} {s2}"]

SCRIPT = """
const D = await import("./web/creator/datasetdoc.js");
const [people, cases, filled] = JSON.parse(process.argv[1]);
// As the bench has it: made here, the rest filled in by the first save.
const made = (name, teaches) => ({ ...filled, ...D.blank(name, teaches) });
const out = { read: cases.map((text) => D.captionText([["who", text.slice(0, 3)], ["does", text.slice(3)]], people)) };
const copy = (value) => JSON.parse(JSON.stringify(value));

// ---- typing keeps the parts
const parts = [["who", "{s1} with a bob"], ["does", " strides"], ["wears", " in a grey suit."]];
const typed = (next, from = parts) => D.retext(from, next);
out.typed = {
  same: typed("{s1} with a bob strides in a grey suit."),
  middle: typed("{s1} with a bob strides in a dark grey suit."),
  join: typed("{s1} with a bob quickly strides in a grey suit."),
  end: typed("{s1} with a bob strides in a grey suit. Night."),
  start: typed("Here {s1} with a bob strides in a grey suit."),
  across: typed("{s1} with a coat in a grey suit."),
  gone: typed("{s1} with a bob in a grey suit."),
  all: typed("Rain."),
  none: typed(""),
  first: typed("Rain.", []),
  swapped: typed("{s2} with a bob strides in a grey suit."),
};
out.token = D.retext([["who", "{s1}"], ["does", "{s2} waves"]], "{s2} waves");
out.pair = D.retext([["who", "a \\u{1F600}"], ["does", " b"]], "a \\u{1F601} b");
let seed = 7;
const roll = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const bits = ["{s1}", "{s2}", " ", "a", "bob", "{", "}", "\\u{1F600}", "s1"];
out.fuzz = 0;
for (let turn = 0; turn < 4000; turn += 1) {
  const some = () => Array.from({ length: roll(5) }, () => bits[roll(bits.length)]).join("");
  const from = ["who", "does", "wears"].map((part) => [part, some()]).filter(([, text]) => text);
  const old = D.rawText(from), a = roll(old.length + 1), b = a + roll(old.length - a + 1);
  const next = old.slice(0, a) + some() + old.slice(b);
  if (D.rawText(D.retext(from, next)) !== next) out.fuzz += 1;
}

// ---- a set of people, every change a step
const doc = made("Mara and Teo", "people");
const history = new D.History();
const states = [copy(doc)];
const step = (change) => { history.step(doc, change); states.push(copy(doc)); };
let files, mara, teo, ada;
step((d) => { files = D.addFiles(d, Array.from({ length: 12 }, (_, at) => ({ path: `clips/${at}.mp4`, kind: "video", trim: at ? null : { start: 1, end: 2 } }))); });
step((d) => { mara = D.addSubject(d, { name: "Mara", word: D.freeWord(d), class: "woman" }); D.setWho(d, files.slice(0, 10), mara, true); });
step((d) => { teo = D.addSubject(d, { name: "Teo", word: D.freeWord(d), class: "man" }); D.setWho(d, files.slice(8), teo, true); });
step((d) => { ada = D.addSubject(d, { name: "Ada", word: D.freeWord(d) }); });
step((d) => D.setWho(d, [files[0]], ada, true));
step((d) => D.setWho(d, [files[8]], mara, false));
step((d) => D.typeCaption(d, files[0], "h3", `{${mara}} waves`));
step((d) => D.changeSubject(d, mara, { name: "Mara K", word: "jeskv" }));
step((d) => { d.name = "Mara, Teo and Ada"; d.rules.who = "Hair every time."; });
step((d) => D.removeFiles(d, [files[0], files[5]]));
out.words = doc.subjects.map((subject) => subject.word);
out.frames = doc.frames.map((frame) => [frame.name, frame.subjects.length, doc.files.filter((file) => file.frame === frame.id).length]);
const spots = doc.files.map((file) => `${file.frame} ${file.x} ${file.y}`);
out.apart = new Set(spots).size === spots.length;
out.boxes = doc.frames.every((a, at) => doc.frames.every((b, to) => at === to || a.x + a.w <= b.x || b.x + b.w <= a.x));
out.inside = doc.files.every((file) => { const f = D.byId(doc.frames, file.frame); return !f || (file.x + file.w <= f.w && file.y + file.w <= f.h); });
out.states = copy(states);
out.back = [];
for (let at = states.length - 2; at >= 0; at -= 1) { history.undo(doc); out.back.push(JSON.stringify(doc) === JSON.stringify(states[at])); }
out.bottom = history.undo(doc);
out.forth = [];
for (let at = 1; at < states.length; at += 1) { history.redo(doc); out.forth.push(JSON.stringify(doc) === JSON.stringify(states[at])); }

// ---- a sentence typed is one step; which model is shown is none
const typing = made("Typing", "action");
const [one] = D.addFiles(typing, [{ path: "a.png", kind: "image" }]);
const keys = new D.History();
for (const text of ["j", "ju", "jum", "jump"]) keys.step(typing, (d) => D.typeCaption(d, one, "h3", text), "caption");
keys.rest();
keys.step(typing, (d) => D.typeCaption(d, one, "h3", "jumps"), "caption");
keys.step(typing, (d) => { d.shown = "moss"; });
out.lead = typing.files[0].captions.h3.parts;
out.steps = keys.back.length;
keys.undo(typing);
out.once = D.rawText(typing.files[0].captions.h3.parts);
keys.undo(typing);
out.twice = typing.files[0].captions;
out.styled = [typing.subjects.length, typing.frames.length, typing.files[0].frame === typing.frames[0].id];
out.everything = made("All", "everything");

// ---- a run is one step, whatever is typed in between
const set = made("Run", "people");
const ids = D.addFiles(set, ["a", "b", "c"].map((name) => ({ path: `${name}.mp4`, kind: "video", trim: { start: 0, end: 4 } })));
const steps = new D.History();
const land = (id, text) => steps.step(set, (d) => { D.byId(d.files, id).captions.moss = { parts: [["who", text]], by: "stagehand" };
  D.byId(d.files, id).still = { at: 1, by: "stagehand" }; }, "run/1", { join: true });
land(ids[0], "one");
steps.step(set, (d) => { D.typeCaption(d, ids[1], "moss", "mine"); D.byId(d.files, ids[0]).trim = { start: 1, end: 3 }; });
land(ids[2], "three");
out.runs = steps.back.length;
const caps = () => set.files.map((file) => [D.rawText(D.partsOf(file, "moss")), file.still?.at ?? null, file.trim.end]);
out.landed = caps();
steps.undo(set); steps.undo(set);
out.unrun = caps();
steps.redo(set); steps.redo(set);
out.rerun = caps();
D.typeCaption(set, ids[0], "moss", "short one", 2);
out.lengths = D.byId(set.files, ids[0]).captions.moss;

// ---- somebody taken out, and a set that teaches something else
const pair = made("Pair", "people");
const [p1, p2] = D.addFiles(pair, ["a", "b"].map((name) => ({ path: `${name}.png`, kind: "image" })));
const eve = D.addSubject(pair, { name: "Eve", word: "zwxem", class: "woman" }), bob = D.addSubject(pair, { name: "Bob", word: "gwelt", class: "man" });
D.setWho(pair, [p1, p2], eve, true); D.setWho(pair, [p2], bob, true);
D.typeCaption(pair, p2, "h3", `{${eve}} and {${bob}}`);
const back = copy(pair), turned = new D.History();
turned.step(pair, (d) => D.setTeaches(d, "style"));
out.style = [pair.subjects.map((one) => [one.name, one.class]), D.captionText(pair.files[1].captions.h3.parts, pair.subjects),
  pair.files.every((file) => D.whoIn(pair, file).join() === eve), pair.frames.length];
out.states.push(copy(pair), copy(set));
turned.undo(pair);
out.unstyled = JSON.stringify(pair) === JSON.stringify(back);
console.log(JSON.stringify(out));
"""

out = layout.run(SCRIPT, [PEOPLE, CASES, dataset.clean({})])

for text, got in zip(CASES, out["read"]):
    check(f"what training reads of {text!r}", got, dataset.caption_text([["who", text[:3]], ["does", text[3:]]], PEOPLE))

who, does, wears = ["who", "{s1} with a bob"], ["does", " strides"], ["wears", " in a grey suit."]
check("typing keeps the parts", out["typed"], {
    "same": [who, does, wears],
    "middle": [who, does, ["wears", " in a dark grey suit."]],
    "join": out["typed"]["join"],
    "end": [who, does, ["wears", " in a grey suit. Night."]],
    "start": [["who", "Here {s1} with a bob"], does, wears],
    "across": [["who", "{s1} with a coat"], wears],
    "gone": [who, wears],
    "all": out["typed"]["all"], "none": [], "first": [["who", "Rain."]],
    "swapped": [["who", "{s2} with a bob"], does, wears],
})
check("a word at a join lands in one of the two", [part for part, _ in out["typed"]["join"]], ["who", "does", "wears"])
check("a subject is never cut in two", out["token"], [["does", "{s2} waves"]])
check("nor is a character", out["pair"], [["who", "a \U0001F601"], ["does", " b"]])
check("whatever is typed is what is there", out["fuzz"], 0)

check("trigger words are proposed one after another", out["words"], ["jeskv", "gwelt", "jeskv"])
check("a frame for each set of people, by name", out["frames"],
      [["Mara K", 1, 6], ["Mara + Teo", 2, 1], ["Teo", 1, 3], ["Mara + Ada", 2, 0]])
check("no two files in one place", out["apart"], True)
check("no two frames either", out["boxes"], True)
check("every file inside its frame", out["inside"], True)
check("each step undone to the letter", out["back"], [True] * len(out["back"]))
check("nothing left to undo", out["bottom"], False)
check("and each done again", out["forth"], [True] * len(out["forth"]))
check("an action's caption starts with what is done", out["lead"], [["does", "jumps"]])
check("a run of typing is one step, the model shown none", (out["steps"], out["once"], out["twice"]), (2, "jump", {}))
check("an action's files are all in its one frame", out["styled"], [1, 1, True])

check("a run is one step beside what was typed", out["runs"], 2)
check("and lands beside it", out["landed"], [["one", 1, 3], ["mine", None, 4], ["three", 1, 4]])
check("undone and done again without the typing", (out["unrun"], out["rerun"]), ([["", None, 4]] * 3, out["landed"]))
check("a shorter caption is typed beside the long one", out["lengths"],
      {"parts": [["who", "one"]], "by": "hand", "shorter": [[], [["who", "short one"]]]})
check("a style keeps the first subject, and captions name the other", out["style"], [[["Eve", ""]], "zwxem and Bob", True, 1])
check("which is one step back", out["unstyled"], True)

for at, made in enumerate([*out["states"], out["everything"]]):
    kept = dataset.clean(made)
    check(f"the server keeps document {at} as it is", json.loads(json.dumps(kept)), made)

passed("the bench's document and the server's agree")
