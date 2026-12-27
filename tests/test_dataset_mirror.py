"""The Dataset bench's document in the browser, held against the server's.

    python3 tests/test_dataset_mirror.py

`web/creator/datasetdoc.js` makes and changes the document that
`creator/dataset.py` keeps. Everything it builds here is put through the
server's `clean` and has to come back unchanged, the two have to agree on what
training reads, and every change has to be undone to the letter.

Needs node, and skips itself without it.
"""

import json
import re

import layout
from harness import check, passed

layout.skip_without_node()
dataset = layout.load("crop", "dataset").dataset

PEOPLE = [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"}, {"id": "s2", "name": "Ada", "word": "dlor", "class": "engineer"},
          {"id": "s3", "name": "Riso", "word": "vorlk", "class": ""}, {"id": "s4", "name": "Teo", "word": "", "class": "unicorn"}]
CASES = ["{s1} waves. {s1} leaves.", "{s2} and {s4}", " {s3}, {s9} and {S1} ", "nobody", "", "{s1}{s1}", "a {b} {s2}"]



def together(**more):
    """Two people, each with a folder, and one picture of both."""
    texts = (("g1", "{s1} waves"), ("g2", "{s1} and {s2}, then {s2} by Gwelt+, an old man, and gwelt+er"), ("g3", "{s2}"), (None, "gwelt+"))
    return dataset.clean({"teaches": "people", "models": ["h3", "krea2", "moss"],
        "subjects": [{"id": "s1", "name": "A", "word": "zwxem", "class": "woman"}, {"id": "s2", "name": "B", "word": "gwelt+", "class": "Old  Man"}],
        "frames": [{"id": "g1", "subjects": ["s1"]}, {"id": "g2", "subjects": ["s1", "s2"]}, {"id": "g3", "subjects": ["s2"]}],
        "files": [{"id": f"f{at}", "file": f"{at}.png", "kind": "video" if at == 0 else "image", "frame": frame,
                   "captions": {"krea2": {"parts": [["who", text]], "by": "hand"}}} for at, (frame, text) in enumerate(texts)], **more})


SETS = [together(), together(isolation={"h3": True, "krea2": False}), together(trainer="ai-toolkit"), together(training="full"), together(files=[])]

SCRIPT = """
const D = await import("./web/creator/datasetdoc.js");
const [people, cases, filled, sets, table_] = JSON.parse(process.argv[1]);
// As the bench has it: made here, the rest filled in by the first save.
const made = (name, teaches) => ({ ...filled, ...D.blank(name, teaches, filled.models) });
const out = { read: cases.map((text) => D.captionText([["who", text.slice(0, 3)], ["does", text.slice(3)]], people)) };
out.trained = sets.map((doc) => table_.map((model) => doc.files.map((file) => D.trainedText(doc, file, model, file.captions.krea2.parts))));
const copy = (value) => JSON.parse(JSON.stringify(value));

// ---- captions that came with the files
const brought = made("Brought", "people");
brought.models = ["h3", "krea2"];
brought.lengths = { ...brought.lengths, krea2: "two" };
const [plain, own] = D.addFiles(brought, [{ path: "x/1.png", kind: "image" }, { path: "x/2 (1).png [input]", kind: "image" }]);
D.importCaption(brought, plain, brought.models, "One long.\\r\\n\\nShort.\\nMore.");
D.importCaption(brought, own, brought.models, "integrated_multimodal_description: A.\\n\\noverall_soundscape: B.\\n");
const texts = (id) => { const { captions } = D.byId(brought.files, id); return Object.entries(captions).map(([model, one]) => [model, D.rawText(one.parts), (one.shorter ?? []).map(D.rawText)]); };
out.brought = [texts(plain), texts(own), D.importCaption(brought, plain, brought.models, "Other."), D.importCaption(brought, own, ["krea2"], " ")];
out.pairs = [[...D.pairs(["a/1.png", "b/1.png", "c.d.png"], ["a/1.txt", "c.d.png.txt", "1.txt"])],
  D.pairsInSet(brought, ["p/1.txt", "2 (1).caption"]).map(([id, path]) => [id === plain ? 1 : 2, path]), D.pairsInSet(brought, ["p/1.txt", "q/1.txt"])];

// ---- and are taken off again, as one step
D.byId(brought.files, plain).approved = true;
const worded = copy(brought), strips = new D.History();
strips.step(brought, (doc) => D.stripCaptions(doc, [plain]));
out.stripped = [texts(plain), D.byId(brought.files, plain).approved, texts(own).length];
strips.undo(brought);
out.unstripped = JSON.stringify(brought) === JSON.stringify(worded);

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
out.drawn = Array.from({ length: 300 }, () => {
  const crowd = { subjects: [] };
  for (let word = D.freeWord(crowd); word; word = D.freeWord(crowd)) crowd.subjects.push({ word });
  return crowd.subjects.map((subject) => subject.word);
});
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
const face = D.addFace(pair, p2, bob, { x: 0.5, y: 0, w: 0.25, h: 0.25 });
out.face = [D.byId(pair.files, face).face, D.byId(pair.files, face).file, D.whoIn(pair, D.byId(pair.files, face)).join() === bob, D.whoIn(pair, D.byId(pair.files, p2)).length];
out.states.push(copy(pair));

// ---- masks: on pictures only, carried by a crop, and found among the files
const clip = D.addFiles(pair, [{ path: "x/9.mp4", kind: "video", trim: { start: 1, end: 3 } }])[0];
const unmasked = copy(pair), masking = new D.History(), MASK = "0123456789abcdef01234567";
masking.step(pair, (doc) => D.setMask(doc, [p2, clip], MASK));
out.masked = [D.byId(pair.files, p2).mask, D.byId(pair.files, clip).mask];
const part = D.addCrop(pair, p2, { x: 0, y: 0, w: 0.5, h: 0.5 }), cut = D.addCrop(pair, clip, { x: 0, y: 0, w: 0.5, h: 0.5 });
out.part2 = [D.byId(pair.files, part).mask, D.whoIn(pair, D.byId(pair.files, part)).length, D.byId(pair.files, part).face, D.byId(pair.files, cut).trim.end];
out.states.push(copy(pair));
D.removeFiles(pair, [part, cut]);
masking.undo(pair);
out.unmasked = JSON.stringify(pair) === JSON.stringify(unmasked);
D.removeFiles(pair, [clip]);
const among = D.masksAmong(["s/a.jpg", "s/a-masklabel.png", "s/b.png", "s/c-MASKLABEL.png", "r/mara/d.png", "r/_masks/mara/d.png", "r/masks/e.png", "s/a.png", "o/a-masklabel.png"]);
out.among = [[...among.of], among.alone];
out.maskedSet = D.masksInSet({ files: [{ id: "f1", kind: "image", file: "x/a.jpg [input]" }, { id: "f2", kind: "video", file: "x/b.mp4" }] }, ["o/a-masklabel.png", "b-masklabel.png"]);

// ---- what Stagehand changed, until somebody has judged it
const told = made("Told", "people");
const [c1, c2] = D.addFiles(told, ["a", "b"].map((name) => ({ path: `${name}.png`, kind: "image" })));
const said = (id) => D.byId(told.files, id).captions.h3;
const say = (id, text) => D.landCaption(told, id, "h3", { parts: [["who", text]], by: "stagehand", from: "x" });
say(c1, "one"); out.first = "was" in said(c1);
say(c1, "two"); say(c1, "three"); say(c2, "b"); say(c2, "c");
out.was = said(c1).was;
out.states.push(copy(told));
out.unjudged = D.unjudged(told, "h3").length;
D.judge(told, [c1], "h3", false); D.judge(told, [c2], "h3", true);
out.judged = [said(c1), said(c2)];
say(c2, "d"); D.typeCaption(told, c2, "h3", "d, mine");
out.typedOver = "was" in said(c2);
const caption = [["who", "{s1} with a bob"], ["does", " strides past"], ["wears", ", in a grey suit."], ["cam", " The camera is static."]];
out.part = [["wears", "in a red coat."], ["wears", ""], ["cam", ""], ["who", ""], ["where", "on a wet street"], ["light", "low evening sun"], ["look", "Grainy film"]]
  .map(([part, words]) => D.rawText(D.withPart(caption, part, words)));
told.files[0].captions = { h3: { parts: caption, by: "hand" }, moss: { parts: [["who", "Grey suits, ungreyed."]], shorter: [[["who", "a grey suit"]]], by: "stagehand" } };
out.replaced = D.replaceWords(told, [c1, c2], ["h3", "moss"], "grey", "$& dark").map(([, model]) => model);
out.words2 = ["h3", "moss"].map((model) => D.rawText(told.files[0].captions[model].parts)).concat(D.rawText(told.files[0].captions.moss.shorter[0]));
const sides = (kind, was, now) => D.compared(was, now).filter((one) => one.kind !== kind).map((one) => one.text).join("");
out.compared = Array.from({ length: 400 }, () => {
  const line = () => Array.from({ length: roll(12) }, () => ["a", " ", "bob", "{s1}", ", ", "."][roll(6)]).join("");
  const was = line(), now = line();
  return sides("new", was, now) === was && sides("gone", was, now) === now;
}).every(Boolean);

// ---- a message's step does not take back what was typed over it
const both = made("Both", "people"), order = new D.History();
const [b1] = D.addFiles(both, [{ path: "a.png", kind: "image" }]);
const hand = (text) => order.step(both, (d) => D.landCaption(d, b1, "h3", { parts: [["who", text]], by: "stagehand" }), "hand/1", { join: true });
hand("one"); hand("two");
out.joined = order.back.length;
order.step(both, (d) => D.typeCaption(d, b1, "h3", "mine"));
hand("three");
const reads = () => D.rawText(D.partsOf(both.files[0], "h3"));
out.taken = [order.back.length, order.undo(both) && reads(), order.undo(both) && reads(), order.undo(both) && reads()];

// ---- the board: what is dragged where, and the notes on it
const table = made("Table", "people"), past = new D.History();
const [t1, t2, t3] = D.addFiles(table, ["a", "b", "c"].map((name) => ({ path: `${name}.png`, kind: "image" })));
const ann = D.addSubject(table, { name: "Ann" }), home = D.frameFor(table, [ann]);
D.dragFiles(table, [t1], 1200, 0);
const on = D.addNote(table, { x: 500, y: 500, text: "Not Ann.", on: { file: t1, area: [0.5, 0, 0.5, 1] } });
const all = D.addNote(table, { x: 0, y: -90, text: "", on: null });
const spot = (id) => { const { x, y } = D.byId(table.notes, id); return [x, y]; };
out.board = { frame: D.byId(table.files, t1).frame === home, others: [t2, t3].map((id) => D.byId(table.files, id).frame) };
out.states.push(copy(table));
const was = copy(table);
past.step(table, (d) => D.dragFrame(d, home, 40, 7));
out.board.carried = [spot(on), spot(all), D.byId(table.files, t1).x === was.files[0].x];
past.step(table, (d) => D.dragFiles(d, [t1], -3000, 0));
out.board.outside = [D.byId(table.files, t1).frame, spot(on)];
past.undo(table); past.undo(table);
out.board.undone = JSON.stringify(table) === JSON.stringify(was);
out.board.waiting = D.waiting(table).length;
D.answerNote(table, on, "Done.");
out.board.answered = [D.waiting(table).length, (D.changeNote(table, on, "Not Ann."), D.waiting(table).length), (D.changeNote(table, on, "Still not Ann."), D.waiting(table).length), D.byId(table.notes, on).answer];
D.addFiles(table, Array.from({ length: 23 }, (_, at) => ({ path: `m${at}.png`, kind: "image" })));
D.tidy(table);
const boxes = table.files.map((file) => ({ ...D.placeOf(table, file), w: file.w }));
out.board.tidy = boxes.every((a, i) => boxes.every((b, j) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.w <= b.y || b.y + b.w <= a.y));
out.board.apart = table.files.every((file) => file.frame === home || D.placeOf(table, file).x + file.w < D.byId(table.frames, home).x);
D.addNote(table, { x: 0, y: 0, text: "Every one of these.", on: { frame: home } });
out.states.push(copy(table));
D.removeFrame(table, home);
out.board.removed = [table.frames.length, table.files.some((file) => file.frame), table.notes.map((note) => note.id === on || note.id === all)];
console.log(JSON.stringify(out));
"""

out = layout.run(SCRIPT, [PEOPLE, CASES, dataset.clean({}), SETS, dataset.models()])

for text, got in zip(CASES, out["read"]):
    check(f"what training reads of {text!r}", got, dataset.caption_text([["who", text[:3]], ["does", text[3:]]], PEOPLE))

check("what a file's text will say is the same on both sides", out["trained"], [[[
    dataset.join_others(dataset.caption_text(file["captions"]["krea2"]["parts"], doc["subjects"]), doc, file, model["id"]) for file in doc["files"]]
    for model in dataset.models()] for doc in SETS])
check("and is joined for the second person", "gwelt+man" in out["trained"][0][1][1], True)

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
check("captions are taken off the files asked for, and nothing else", out["stripped"], [[], False, 1])
check("and an undo puts them back", out["unstripped"], True)
check("lines are lengths where the set has several; H3's fields are H3's; nothing is written over", out["brought"], [
    [["h3", "One long. Short. More.", []], ["krea2", "One long.", ["Short."]]],
    [["h3", "integrated_multimodal_description: A.\n\noverall_soundscape: B.", []]], False, False])
check("a caption goes with the file of its name in its folder", out["pairs"],
      [[["a/1.png", "a/1.txt"], ["c.d.png", "c.d.png.txt"]], [[1, "p/1.txt"], [2, "2 (1).caption"]], []])
check("a word at a join lands in one of the two", [part for part, _ in out["typed"]["join"]], ["who", "does", "wears"])
check("a subject is never cut in two", out["token"], [["does", "{s2} waves"]])
check("nor is a character", out["pair"], [["who", "a \U0001F601"], ["does", " b"]])
check("whatever is typed is what is there", out["fuzz"], 0)

check("a trigger word that was typed in stays", out["words"][0], "jeskv")
check("every set draws its own trigger words", len({words[0] for words in out["drawn"]}) > 50, True)
check("no two in a set begin alike, for as many people as there are letters",
      {(len(words), len({word[0] for word in words})) for words in out["drawn"]}, {(13, 13)})
check("and each has the shape the checks ask for",
      [word for words in out["drawn"] for word in words if not re.fullmatch(r"[a-z]{4,6}", word) or word[-1] in "aeiou" or word.startswith("qr")], [])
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
check("a face cropped out is another file of that person alone", out["face"], [True, "b.png", True, 2])
check("which is one step back", out["unstyled"], True)

check("a first caption replaces nothing", out["first"], False)
check("two changes on, what the person last agreed to is remembered", out["was"], [["who", "one"]])
check("both wait to be judged", out["unjudged"], 2)
check("a mask goes on a picture and on no clip", out["masked"], ["0123456789abcdef01234567", None])
check("another part of a file has its mask, its people and its trim", out["part2"], ["0123456789abcdef01234567", 2, False, 3])
check("and a mask is undone to the letter", out["unmasked"], True)
check("masks are told from pictures, as either trainer names them", out["among"], [
    [["s/a.jpg", "s/a-masklabel.png"], ["s/a.png", "s/a-masklabel.png"], ["r/mara/d.png", "r/_masks/mara/d.png"]], ["s/c-MASKLABEL.png", "o/a-masklabel.png"]])
check("one alone goes on the picture of its name", out["maskedSet"], [["f1", "o/a-masklabel.png"]])
check("put back is the person's own; kept is as it was written", out["judged"],
      [{"parts": [["who", "one"]], "by": "hand", "from": "x"}, {"parts": [["who", "c"]], "by": "stagehand", "from": "x"}])
check("typed over, there is nothing left to judge", out["typedOver"], False)
check("a part said otherwise leaves one caption", out["part"], [
    "{s1} with a bob strides past, in a red coat. The camera is static.",
    "{s1} with a bob strides past. The camera is static.",
    "{s1} with a bob strides past, in a grey suit.",
    "strides past, in a grey suit. The camera is static.",
    "{s1} with a bob strides past, in a grey suit, on a wet street. The camera is static.",
    "{s1} with a bob strides past, in a grey suit. The camera is static. Low evening sun.",
    "Grainy film. {s1} with a bob strides past, in a grey suit. The camera is static."])
check("the same words everywhere, whole ones, the shorter captions too", (out["replaced"], out["words2"]),
      (["h3", "moss"], ["{s1} with a bob strides past, in a $& dark suit. The camera is static.", "$& dark suits, ungreyed.", "a $& dark suit"]))
check("a comparison holds all of both", out["compared"], True)
check("a message is one step, until somebody typed over it", (out["joined"], out["taken"]), (1, [3, "mine", "two", ""]))

check("a file dropped in a frame is in it, and nothing else is", (out["board"]["frame"], out["board"]["others"]), (True, [None, None]))
check("a frame takes its files and their notes along, and no other note", out["board"]["carried"], [[540, 507], [0, -90], True])
check("a file dragged out is nobody's, its note with it", out["board"]["outside"], [None, [-2460, 507]])
check("all of it undone to the letter", out["board"]["undone"], True)
check("a note without words waits for nothing", out["board"]["waiting"], 1)
check("answered it is done, and waits again once it says something else", out["board"]["answered"], [0, 0, 1, ""])
check("tidied, nothing lies on anything", (out["board"]["tidy"], out["board"]["apart"]), (True, True))
check("a frame taken away leaves its files, and takes its own notes", out["board"]["removed"], [0, False, [True, True]])

for at, made in enumerate([*out["states"], out["everything"]]):
    kept = dataset.clean(made)
    check(f"the server keeps document {at} as it is", json.loads(json.dumps(kept)), made)

passed("the bench's document and the server's agree")
