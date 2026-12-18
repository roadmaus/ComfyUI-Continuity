"""Each combination of checkpoint and LoRAs gives back the numbers it last ran at.

    python3 tests/test_setups.py

Three things, none of which fails loudly on its own. That the same setup is
recognised whether it is read off a node or out of a finished file, or the
gallery narrows to nothing. That putting one back leaves what was written alone
and carries every number, defaults included. And that the server's cut of an
embedded prompt still reads as the setup the whole one does.

The JS half skips itself without node.
"""

import json
import sys
import types

import domshim
import layout
from harness import check, passed

# `setups.py` reads files through `assets`, which wants ComfyUI's folder_paths.
sys.modules.setdefault("folder_paths", types.ModuleType("folder_paths"))
pkg = layout.load("neuraltwin", "assets", "setups")

BLOB = {
    "version": 2, "prompt": "a lighthouse in fog", "family": "h3",
    "models": {"fl2va": "h3/base_a.safetensors", "clip": "c.safetensors", "vae": "v.safetensors"},
    "loras": [{"name": "film/grain.safetensors", "strength": 0.8},
              {"name": "off.safetensors", "strength": 1, "enabled": False}],
    "assets": [{"handle": "img-1", "kind": "image", "role": "reference", "filename": "p.png"}],
    "sampling": {"steps": 30, "cfg": 4.5},
    "segments": [{"prompt": "waves", "duration_s": 5,
                  "loras": [{"name": "shot.safetensors", "strength": 0.5}],
                  "assets": [{"handle": "img-2", "kind": "image", "role": "reference",
                              "filename": "q.png"}]}],
}
META = {"prompt": {
    "4": {"class_type": "MiniMaxH3Creator",
          "inputs": {"creator_data": json.dumps(BLOB), "seed": 9, "steps": 20, "image": ["7", 0]}},
    "7": {"class_type": "LoadImage", "inputs": {"image": "x.png"}}},
    "continuity_producer": {"node": "4", "index": 0}}

slim = pkg.setups.slim(META)
check("only our nodes are sent", list(slim["prompt"]), ["4"])
check("the producer rides along", slim["producer"], {"node": "4", "index": 0})
inputs = slim["prompt"]["4"]["inputs"]
sent = json.loads(inputs["creator_data"])
check("the references stay behind", "assets" in sent or "assets" in sent["segments"][0], False)
check("the bare widgets go, for renders from before the row moved",
      (inputs["steps"], inputs["seed"], "image" in inputs), (20, 9, False))
check("a file with no prompt says nothing", pkg.setups.slim({"prompt": None}), None)
check("nor does somebody else's graph",
      pkg.setups.slim({"prompt": {"7": META["prompt"]["7"]}}), None)
check("a file that is not there says nothing", pkg.setups.read("/no/such/file.png"), None)

layout.skip_without_node()

SCRIPT = r"""
const U = await import("./web/creator/setups.js");
const P = await import("./web/creator/presets.js");
const S = await import("./web/creator/state.js");
const { blob, slim, whole } = JSON.parse(process.argv[1]);
const out = {};
const clip = { path: "a.mp4 [output]", kind: "video", name: "a.mp4" };

const ioOf = (state) => ({
  value: (name, fallback) => state.sampling?.[name] ?? fallback,
  set: (name, value) => { state.sampling = { ...state.sampling, [name]: value }; },
});
const piece = (over = {}) => {
  const timeline = S.parseTimeline(JSON.stringify({ ...blob, ...over }));
  S.syncTimeline(timeline);
  return timeline;
};
const hostOf = (timeline) => ({
  id: timeline, scope: "piece",
  setup: () => U.setupOfPiece(timeline, ioOf(timeline)),
  data: () => P.capturePiece(timeline, ioOf(timeline)),
  setRow: (row) => { for (const [k, v] of Object.entries(row)) ioOf(timeline).set(k, v); },
});
const settle = () => new Promise((done) => setTimeout(done, 0));

// One setup, three ways of reading it.
const live = hostOf(piece()).setup();
const fromFile = (meta) => { const c = P.captureFromRender(meta, clip); return U.setupOfData(c.data, c.scope); };
out.sameKey = [fromFile(whole).key === live.key, fromFile(slim).key === live.key];
out.files = U.filesLine(live);
out.row = [live.row.steps, live.row.cfg, live.row.sampler_name, "attention" in live.row];

// What makes it another setup, and what does not.
const keyOf = (over) => hostOf(piece(over)).setup().key === live.key;
out.strength = keyOf({ loras: [{ name: "film/grain.safetensors", strength: 0.3 }] });
out.zero = keyOf({ loras: [{ name: "film/grain.safetensors", strength: 0 }] });
out.checkpoint = keyOf({ models: { ...blob.models, fl2va: "h3/base_b.safetensors" } });
out.vae = keyOf({ models: { ...blob.models, vae: "other.safetensors" } });

// The errand itself: run A, move to B, run B, come back.
const node = piece();
const host = hostOf(node);
await U.loadSetups();
out.fresh = U.offerFor(host);
await U.rememberSetup(host);
out.settled = U.offerFor(host);
node.models.fl2va = "h3/base_b.safetensors";
out.unknown = U.offerFor(host);
host.setRow({ steps: 8, cfg: 1 });
await U.rememberSetup(host);
node.models.fl2va = "h3/base_a.safetensors";
const back = U.offerFor(host);
out.back = back;
U.takeOffer(host, back);
out.taken = [node.sampling.steps, node.sampling.cfg];
out.undo = U.offerFor(host);
// New LoRAs on a checkpoint that has run: the nearest, and named as that.
node.loras = [];
host.setRow({ steps: 12 });
out.near = U.offerFor(host);

// The file on disk, a star that outlives the cap, and forgetting.
const first = U.setups().at(-1).key;
await U.starSetup(first, true);
for (let n = 0; n < U.MAX_SETUPS + 5; n++) {
  node.models.fl2va = `many/${n}.safetensors`;
  await U.rememberSetup(host);
}
await settle();
out.capped = [U.setups().length, U.setups().some((row) => row.key === first && row.star)];
await U.forgetSetup(first);
out.forgotten = U.setups().some((row) => row.key === first);

// Putting one back on a piece that differs in everything.
const body = U.setupBody(P.captureFromRender(whole, clip).data, "piece");
const other = piece({ prompt: "mine", loras: [{ name: "x.safetensors", strength: 1 }],
  models: { fl2va: "z.safetensors", devices: { fl2va: "cuda:1" } },
  sampling: { steps: 4, cfg: 9, scheduler: "beta", attention: "sage" },
  segments: [{ prompt: "my shot", duration_s: 3 }] });
U.applySetupToPiece(body, other, ioOf(other));
out.applied = {
  words: [other.prompt, other.segments[0].prompt, other.segments[0].duration_s],
  same: hostOf(other).setup().key === live.key,
  row: [other.sampling.steps, other.sampling.cfg, other.sampling.scheduler === live.row.scheduler],
  attention: other.sampling.attention, devices: other.models.devices,
  shot: other.segments[0].loras.map((entry) => entry.name),
};
const strip = piece({ segments: [{ prompt: "1", duration_s: 3 }, { prompt: "2", duration_s: 3,
  loras: [{ name: "own.safetensors", strength: 1 }] }] });
U.applySetupToPiece(body, strip, ioOf(strip));
out.strip = [strip.loras.some((entry) => entry.name === "shot.safetensors"),
             strip.segments[1].loras.map((entry) => entry.name)];

// A still: only its own family's files go in, and only those move.
const still = S.emptyPreStage();
still.arch = "krea2"; still.prompt = "keep me";
still.models.krea2.model = "krea_raw.safetensors";
still.models.ideogram4.model = "ideo.safetensors";
still.sampling = { steps: 33, cfg: 3.5 };
const kept = U.setupBody(P.capturePreStage(still, ioOf(still)), "prestage");
out.stillFiles = Object.keys(kept.weights.models).sort();
const later = S.emptyPreStage();
later.arch = "krea2"; later.prompt = "new words";
later.models.krea2 = { model: "krea_b.safetensors", control: "c.safetensors", devices: { model: "cuda:1" } };
later.models.ideogram4.model = "ideo_new.safetensors";
U.applySetupToStill(kept, later, ioOf(later));
out.still = [later.prompt, later.models.krea2.model, later.models.krea2.control ?? null,
             later.models.krea2.devices, later.models.ideogram4.model, later.sampling.steps];

// Ideogram's quality is not in its row, and is still one of the numbers.
const ideo = S.emptyPreStage();
ideo.arch = "ideogram4"; ideo.quality = "turbo";
out.quality = [U.setupOfStill(ideo, ioOf(ideo)).row.quality,
               U.setupOfData(P.capturePreStage(ideo, ioOf(ideo)), "prestage").row.quality];
// Every family has a setup to speak of, by whatever it calls its checkpoint.
out.families = S.VIDEO_FAMILIES.map((family) => {
  const slot = (S.checkpointsOf(family)[0] ?? S.modelFields(family)[0]);
  const one = piece({ family, models: { [slot]: "dit.safetensors" }, sampling: {}, loras: [], segments: [{ prompt: "x" }] });
  return hostOf(one).setup().files;
});
out.archs = S.PRESTAGE_ARCHES.filter((arch) => {
  const one = S.emptyPreStage();
  one.arch = arch; one.models[arch].model = "dit.safetensors";
  return U.setupOfStill(one, ioOf(one)).files[0] !== "dit.safetensors";
});
console.log(JSON.stringify(out));
"""

with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack("globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };\n"
                         + SCRIPT, target,
                         {"blob": BLOB, "slim": slim,
                          "whole": {"prompt": META["prompt"], "producer": META["continuity_producer"]}})

check("a file, whole or cut, reads as the setup on the node", got["sameKey"], [True, True])
check("it names the checkpoint and what is worn", got["files"], "base_a + grain 0.8 + shot 0.5")
check("the row has its numbers and not the machine's", (got["row"][:2], got["row"][3]), ([30, 4.5], False))
check("a strength is not another setup", got["strength"], True)
check("a LoRA at zero is", got["zero"], False)
check("a checkpoint is", got["checkpoint"], False)
check("a VAE is not", got["vae"], True)
check("nothing is offered before anything ran", got["fresh"], None)
check("nor what is already on the row", got["settled"], None)
check("nor on a checkpoint that never ran", got["unknown"], None)
check("coming back offers the numbers it ran at", got["back"], {"kind": "last", "row": {"steps": 30, "cfg": 4.5}})
check("taking it writes them", got["taken"], [30, 4.5])
check("and offers the way back", got["undo"], {"kind": "undo", "row": {"steps": 8, "cfg": 1}})
check("new LoRAs get the checkpoint's nearest run, said as that", got["near"]["kind"], "near")
check("the list is capped and the starred one stays", got["capped"], [31, True])
check("a forgotten setup is gone", got["forgotten"], False)
applied = got["applied"]
check("what was written stays", applied["words"], ["mine", "my shot", 3])
check("the setup lands whole", applied["same"], True)
check("defaults included", applied["row"], [30, 4.5, True])
check("how this machine runs it stays",
      (applied["attention"], applied["devices"]), ("sage", {"fl2va": "cuda:1"}))
check("the lone shot's LoRA lands on the shot", applied["shot"], ["shot.safetensors"])
check("on a strip it joins the shared stack and a shot keeps its own",
      got["strip"], [True, ["own.safetensors"]])
check("a still's setup holds its own family's files", got["stillFiles"], ["dtype", "krea2"])
check("and moves nothing else", got["still"],
      ["new words", "krea_raw.safetensors", None, {"model": "cuda:1"}, "ideo_new.safetensors", 33])
check("Ideogram's quality counts as one of the numbers", got["quality"], ["turbo", "turbo"])
check("every video family names its checkpoint", all("dit.safetensors" in f for f in got["families"]), True)
check("every still family does", got["archs"], [])

# ---- the gallery and the row, mounted ---------------------------------------

MOUNTED = domshim.DOM + r"""
const { Picker } = await import("./web/creator/picker.js");
const { setupPills } = await import("./web/creator/setuppill.js");
const U = await import("./web/creator/setups.js");
const { api } = await import("../scripts/api.js");
const { metas } = JSON.parse(process.argv[1]);
const asked = [];
const plain = api.fetchApi;
api.fetchApi = async (url, init) => {
  if (!String(url).startsWith("/continuity/setups")) return plain(url, init);
  const { files } = JSON.parse(init.body);
  asked.push(files.length);
  return { ok: true, status: 200, json: async () => ({ files: Object.fromEntries(files.map((f) => [f, metas[f] ?? null])) }) };
};
const settle = async () => { for (let n = 0; n < 20; n++) await new Promise((done) => setTimeout(done, 0)); };
const out = {};
const picker = new Picker({ kinds: ["renders"], kind: "renders", viewOnly: true }, () => {});
picker.mount();
await settle();
picker.renders = Object.keys(metas).map((path, n) => (
  { path, name: path.replace(" [output]", ""), kind: "video", subfolder: "", mtime: n + 1 }));
picker.loaded = true; picker.loadError = null; picker.shelf = "all";
picker.renderGrid();
await settle();
const said = (path) => picker.cells.get(path)?.querySelector(".mmc-cell-setup")?.text ?? null;
out.cells = Object.keys(metas).map(said);
const search = (query) => { picker.query = query; picker.renderGrid(); return picker.visible().map((a) => a.name); };
out.search = [search("grain 30"), search("base_b"), search("waves"), search("b.mp4"), search("nothing here")];
search("");
const label = picker.cells.get("a.mp4 [output]").querySelector(".mmc-cell-setup");
label.listeners.click[0]({ stopPropagation() {} });
out.only = [picker.visible().map((a) => a.name), picker.onlyChip.hidden];
picker.showOnly(null);
out.all = picker.visible().length;
const before = asked.length;
picker.renderGrid(); await settle();
out.askedAgain = asked.length - before;
picker.close(null);

// The row: nothing but the list where there is nothing to give back, and no
// controls at all for a target that has no setup of its own.
out.none = setupPills({ scope: "shot" }, () => {}).length;
await U.loadSetups();
const setup = { key: "k", base: "b", scope: "piece", family: "h3", files: [], loras: [], turbo: false, row: { steps: 20, cfg: 1 } };
const host = { id: {}, scope: "piece", setup: () => setup, setRow: (row) => { setup.row = { ...setup.row, ...row }; } };
let drawn = 0;
const target = { setup: () => host };
out.quiet = setupPills(target, () => {}).length;
U.setups().push({ ...setup, row: { steps: 8, cfg: 1 }, body: {} });
const [pill] = setupPills(target, () => { drawn++; });
out.pill = pill.text;
pill.listeners.click[0]({});
out.after = [setup.row.steps, drawn, setupPills(target, () => {})[0].text];
// The list holds the node's own family and kind, and follows the node to another.
const other = (key, scope, family, file) => ({ ...setup, key, base: key, scope, family, files: [file], body: {} });
U.setups().splice(0, Infinity, other("1", "piece", "h3", "mine"), other("2", "piece", "elsewhere", "theirs"),
                  other("3", "prestage", "h3", "still"));
const listed = () => {
  const shown = document.body.children.length;
  setupPills(target, () => {}).at(-1).listeners.click[0]({ currentTarget: pill });
  return document.body.children.slice(shown)
    .flatMap((pop) => pop.querySelectorAll(".mmc-setup-files")).map((node) => node.text);
};
out.listed = [listed()];
setup.family = "elsewhere";
out.listed.push(listed());
// And the cap is each family's own.
U.setups().push(...Array.from({ length: 40 }, (_, n) => other(`m${n}`, "piece", "h3", "x")));
await U.starSetup("3", false);
out.kept = ["h3", "elsewhere"].map((f) => U.setups().filter((r) => r.scope === "piece" && r.family === f).length);
console.log(JSON.stringify(out));
"""


def meta(steps, checkpoint):
    blob = {**BLOB, "models": {**BLOB["models"], "fl2va": checkpoint},
            "sampling": {"steps": steps, "cfg": 4.5}}
    return pkg.setups.slim({"prompt": {"4": {"class_type": "MiniMaxH3Creator",
                                             "inputs": {"creator_data": json.dumps(blob)}}}})


with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack(MOUNTED, target, {"metas": {
        "a.mp4 [output]": meta(30, "h3/base_a.safetensors"),
        "b.mp4 [output]": meta(12, "h3/base_a.safetensors"),
        "c.mp4 [output]": meta(8, "h3/base_b.safetensors"),
        "d.mp4 [output]": None}})

check("the list shows the family the node is on and no other", got["listed"], [["mine"], ["theirs"]])
check("and one family's runs never push out another's", got["kept"], [30, 1])
check("a render's cell names its files and its numbers",
      [("base_a + grain + shot" in (got["cells"][0] or ""), "30 steps" in (got["cells"][0] or ""))],
      [(True, True)])
check("a file that says nothing has no line", got["cells"][3], None)
check("the search reads the setup, the prompt and the path",
      got["search"], [["a.mp4"], ["c.mp4"], ["a.mp4", "b.mp4", "c.mp4"], ["b.mp4"], []])
check("pressing the line shows that setup's runs, whatever their numbers",
      got["only"], [["a.mp4", "b.mp4"], False])
check("and the chip puts the rest back", got["all"], 4)
check("a file is not asked about twice", got["askedAgain"], 0)
check("a card of a strip draws none of it", got["none"], 0)
check("with nothing to give back the row has the list alone", got["quiet"], 1)
check("the offer names only what differs", "8 steps" in got["pill"] and "cfg" not in got["pill"], True)
check("pressing it writes the row and redraws", got["after"][:2], [8, 1])
check("and it becomes the way back", "20 steps" in got["after"][2], True)

# ---- the queue is what writes it --------------------------------------------

QUEUED = domshim.DOM + r"""
const { app } = await import("../scripts/app.js");
const { rememberQueuedSeeds } = await import("./web/creator/seedmemory.js");
const { PreStageBody } = await import("./web/creator/prestage.js");
const S = await import("./web/creator/state.js");
const U = await import("./web/creator/setups.js");
const settle = async () => { for (let n = 0; n < 20; n++) await new Promise((done) => setTimeout(done, 0)); };
const nodeOf = (id, model) => {
  const state = S.parsePreStage(S.serializePreStage(S.emptyPreStage()));
  state.arch = "krea2"; state.models.krea2.model = model; state.sampling = { steps: 11, cfg: 2 };
  const seed = { name: "seed", value: 5 };
  return { id, widgets: [seed], mmcBody: new PreStageBody({ state, onCommit() {}, nodeId: String(id),
    samplingWidgets: { seed }, onWidgetChange() {} }) };
};
app.graph = { _nodes: [nodeOf(1, "ran.safetensors"), nodeOf(2, "muted.safetensors")] };
app.graphToPrompt = async () => ({ output: { 1: { inputs: { seed: 5 } } } });
app.queuePrompt = async () => { await app.graphToPrompt(); return true; };
rememberQueuedSeeds();
const out = {};
await app.graphToPrompt(); await settle();
out.saved = (U.setups() ?? []).length;
await app.queuePrompt(); await settle();
out.queued = U.setups().map((row) => [row.files[0], row.row.steps]);
app.graph._nodes[0].mmcBody.presetTarget = () => { throw new Error("broken"); };
const warn = console.warn; console.warn = () => {};
out.survives = await app.queuePrompt();
console.warn = warn;
console.log(JSON.stringify(out));
"""
with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack(QUEUED, target)
check("saving the workflow records nothing", got["saved"], 0)
check("a queue records the nodes that were in it, and only those", got["queued"], [["ran.safetensors", 11]])
check("and goes out even if the memory breaks", got["survives"], True)

# ---- which LoRAs make it another setup ----------------------------------------
#
# The bug these hold down: two setups that differ only in a LoRA being on or
# off were read as one, and running either wrote its numbers over the other's.

WORN = r"""
const U = await import("./web/creator/setups.js");
const P = await import("./web/creator/presets.js");
const S = await import("./web/creator/state.js");
const ioOf = (state) => ({ value: (n, f) => state.sampling?.[n] ?? f,
                           set: (n, v) => { state.sampling = { ...state.sampling, [n]: v }; } });
const piece = (over) => { const t = S.parseTimeline(JSON.stringify({ version: 2, family: "h3",
  models: { fl2va: "a.safetensors", ref2va: "r.safetensors" }, sampling: { steps: 30 },
  segments: [{ prompt: "s", duration_s: 5 }], ...over })); S.syncTimeline(t); return t; };
const key = (t) => U.setupOfPiece(t, ioOf(t)).key;
const X = { name: "x.safetensors", strength: 1 };
const strip = (one) => [{ prompt: "1", duration_s: 3, ...(one ? { loras: [X] } : {}) }, { prompt: "2", duration_s: 3 }];
const out = {};
out.strip = key(piece({ segments: strip(true) })) === key(piece({ segments: strip(false) }));
// Muted on the shot and live on the piece: the shot's copy is what runs.
out.shotMute = key(piece({ loras: [X], segments: [{ prompt: "s", duration_s: 5, loras: [{ ...X, enabled: false }] }] }))
  === key(piece({}));
// Claimed for the checkpoint the piece is not routed to: patches nothing.
const pinned = (loras) => piece({ models: { fl2va: "a.safetensors", ref2va: "r.safetensors", route: "fl2va" }, loras });
out.unrouted = key(pinned([{ ...X, modes: ["ref2va"] }])) === key(pinned([]));
out.routed = key(pinned([{ ...X, modes: ["fl2va"] }])) === key(pinned([]));
// A strip's setup, read off its body as the stored list re-keys it, is itself.
const two = piece({ segments: strip(true) });
const data = P.capturePiece(two, ioOf(two));
const body = U.setupBody(data, "piece");
out.body = body.shotLoras.map((e) => e.name);
// Put back on a lone shot, the strip's card LoRA is worn.
const lone = piece({});
U.applySetupToPiece(body, lone, ioOf(lone));
out.lands = key(lone) === key(two);
console.log(JSON.stringify(out));
"""
with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack("globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };\n"
                         + WORN, target)
check("a LoRA on one card of a strip makes it another setup", got["strip"], False)
check("a file muted on the shot is not worn, though the piece wears it", got["shotMute"], True)
check("a LoRA claimed for the checkpoint not routed to is not worn", got["unrouted"], True)
check("one claimed for the routed one is", got["routed"], False)
check("a strip's setup keeps its cards' LoRAs", got["body"], ["x.safetensors"])
check("and puts them back on a lone shot as the same setup", got["lands"], True)

# ---- the stored list survives a bad read, and is filed under today's rules ----

STORED = r"""
const { api } = await import("../scripts/api.js");
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, v),
                            removeItem: (k) => local.delete(k) };
const record = (key, star, at) => ({ key, base: "b", scope: "prestage", family: "krea2", files: ["k.safetensors"],
  turbo: false, loras: [], row: { steps: 20 }, at, ...(star ? { star: true } : {}),
  body: { scope: "prestage", family: "krea2", weights: { arch: "krea2", models: { krea2: { model: "k.safetensors" } } },
          loras: [], speed: { turbo: {}, row: { steps: 20 } } } });
local.set("continuity-setups", JSON.stringify({ version: 1, setups: [record("old-new", false, 2), record("old", true, 1)] }));
api.getUserData = async () => ({ status: 500, json: async () => { throw new Error("no"); } });
const U = await import("./web/creator/setups.js");
const rows = await U.loadSetups();
console.log(JSON.stringify({ count: rows.length, star: rows[0]?.star ?? false, at: rows[0]?.at,
                             key: rows[0]?.key.startsWith("[") }));
"""
with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack(STORED, target)
check("a file that will not read falls back to the browser's copy, not to nothing", got["count"] > 0, True)
check("records kept under older keys are filed as one setup, the newest, starred if any was",
      (got["count"], got["star"], got["at"], got["key"]), (1, True, 2, True))

# ---- a setup put back keeps its pins as they ran ------------------------------

PINNED = domshim.DOM + r"""
const { api } = await import("../scripts/api.js");
const { claimPins, settlePins } = await import("./web/creator/loras.js");
const { loadLoraPrefs } = await import("./web/creator/api.js");
const PIN = { name: "style/clay.safetensors", strength: 0.8 };
await api.storeUserData("continuity.loras.json", { wears: { krea2: [PIN] } });
await loadLoraPrefs();
const settle = async () => { for (let n = 0; n < 4; n++) await new Promise((d) => setTimeout(d, 0)); };
const out = {};
// Without the claim, a muted copy nobody has seen takes the record.
const plain = { loras: [{ ...PIN, enabled: false }] };
settlePins(plain, "krea2");
out.unclaimed = plain.loras[0].enabled;
// With it, the setup's mute stands and becomes the record.
const muted = { loras: [{ ...PIN, enabled: false }] };
claimPins(muted, "krea2");
settlePins(muted, "krea2");
await settle();
out.muted = [muted.loras[0].enabled, (await loadLoraPrefs()).wears.krea2[0].enabled ?? true];
// A setup that ran without the pin gets it muted, and keeps it so.
const bare = { loras: [] };
out.added = claimPins(bare, "krea2");
settlePins(bare, "krea2");
out.bare = bare.loras.map((e) => [e.name, e.enabled]);
// And one that ran with it live brings it back live.
const live = { loras: [{ ...PIN, strength: 0.5 }] };
claimPins(live, "krea2");
settlePins(live, "krea2");
await settle();
out.live = [live.loras[0].enabled !== false, live.loras[0].strength, (await loadLoraPrefs()).wears.krea2[0].enabled ?? true];
console.log(JSON.stringify(out));
"""
with layout.pack(skip=["atlas"]) as target:
    got = layout.in_pack(PINNED, target)
check("unclaimed, a pin's copy is put back to the record", got["unclaimed"], True)
check("claimed, the setup's mute stands and is the record", got["muted"], [False, False])
check("a pin the setup ran without goes on muted", (got["added"], got["bare"]),
      (True, [["style/clay.safetensors", False]]))
check("one it ran with comes back live at its strength", got["live"], [True, 0.5, True])

passed("setups are kept, offered, put back and read out of renders")
