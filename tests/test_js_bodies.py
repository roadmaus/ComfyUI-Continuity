"""The frontend loads, and all three node bodies actually mount.

Everything else in `tests/` checks what the backend builds. This checks the half
that runs in the browser, because the failure it exists for is silent from
Python's side and total from the user's: one throw anywhere in the module graph
and `app.registerExtension` never runs, so every node in the pack renders as its
raw widgets and nothing says why.

That has now happened twice for reasons no syntax check could catch — the CSS
lives in template literals (one per module under `web/creator/styles/`,
concatenated by `styles.js`), so a backtick inside a CSS comment ends the string
and turns the rest of the stylesheet into code that still parses. `node --check`
passes; the extension is dead.

So this imports the extension for real, against a DOM small enough to write down
(`dom.mjs`, generated below) and stubs for the three ComfyUI modules the pack
imports. Then it builds each node's body and reads the rendered text back. It is
not a rendering test — the shim has no layout and no CSS — it answers "did it
mount, and is the expected furniture in it".

    python3 tests/test_js_bodies.py

Skips itself if node is not installed.
"""

import json
import os
import shutil
import subprocess
import sys

import harness
import layout
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# ---- the stylesheet is one template literal per file ------------------------
#
# Every module under web/creator/styles/ is `export const css = ` and then
# the whole stylesheet, so one stray backtick — in a comment, around a property
# name, anywhere — closes the literal early and the rest of the file parses as
# JavaScript. What that costs is not the rule: it is the module, and with it the
# extension, and with that every node body on the canvas.
#
# The run below already catches it, as an import stack twenty frames deep with
# nothing in it about backticks. This says which file and which line.

STYLES = layout.js("styles")
stray = []
for name in sorted(os.listdir(STYLES)):
    if not name.endswith(".js"):
        continue
    inside = False
    with open(os.path.join(STYLES, name), encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            # The header comment above the literal says the rule and so contains
            # the very characters it is about. Only what is inside counts.
            if line.strip() == "export const css = `":
                inside = True
                continue
            if line.strip() == "`;":
                inside = False
                continue
            if inside and ("`" in line or "${" in line):
                stray.append(f"{name}:{number}: {line.strip()[:70]}")
if stray:
    # `harness.died`, not a bare `sys.exit(1)`: the harness reports from
    # `atexit`, so exiting on its own printed the diagnostic and then the
    # suite's success line right under it. Anything reading the output — a
    # person, or a runner that greps rather than checking the code — saw a pass.
    harness.died("a stylesheet has a backtick or ${} outside its delimiters — "
                 "the module will not parse:\n  " + "\n  ".join(stray))


if shutil.which("node") is None:
    print("skipped: node is not installed")
    sys.exit(0)

from domshim import DOM  # noqa: E402  (after the node check above)

STUBS = {
    # `queuePrompt` and `graphToPrompt` are here because the pack wraps them —
    # what the last queue ran on is read off the serialized prompt, so the stub
    # has to be able to hand one back.
    "app.js": """
export const app = {
  registerExtension: (e) => { globalThis.__ext = e; },
  graph: null, canvas: null,
  async queuePrompt(number, batch, targets) {
    // Recorded raw, because the third argument means two different things
    // depending on which frontend reads it — see the fullscreen block below,
    // which puts what the pack sends through both.
    globalThis.__queued = targets ?? null;
    // A refused prompt is caught by ComfyUI itself: it puts the dialog up and
    // resolves, exactly as this does. Only an accepted one is announced.
    if (!globalThis.__refuse) globalThis.__say?.("promptQueued", { batchCount: 1 });
    const prompt = await this.graphToPrompt();
    // Where the real frontend runs each widget's `afterQueued` — inside the
    // call, after serialization, which is what moves a seed on "increment".
    globalThis.__afterQueued?.();
    return prompt;
  },
  async graphToPrompt() { return globalThis.__prompt ?? { output: {} }; },
};
""",
    # `fetchApi` answers the settings route the way the server does, and records
    # what was posted — which is what lets the settings page be exercised here.
    "api.js": """
globalThis.__posted = [];
// A row per family, the way the settings route serves it — the page draws one
// field per entry and a patch must not drop the entries it did not touch.
// The lead-in off, so the row is an advanced one and not one in force.
let stored = { video_crf: 23, turbo_lead_in: 0,
               video_prefix: { h3: "continuity/renders/h3/H3",
                               ltx25: "continuity/renders/ltx25/LTX25" },
               image_prefix: { h3: "continuity/stills/h3/H3",
                               krea2: "continuity/stills/krea2/Krea2",
                               ideogram4: "continuity/stills/ideogram4/Ideogram4" } };
// A real listener table, because the shell now listens for the one thing the
// frontend says out loud when a prompt is accepted — see `promptQueued` below.
const listeners = {};
globalThis.__say = (type, detail) => {
  for (const fn of [...(listeners[type] ?? [])]) fn({ type, detail });
};
export const api = {
  addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
  removeEventListener(type, fn) {
    listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
  },
  apiURL: (u) => u,
  interrupt() { globalThis.__interrupted = true; },
  async fetchApi(route, options) {
    // The family catalog, written beside this stub — manifest.js loads it at
    // import, the same way the real route serves it.
    if (String(route).startsWith("/continuity/families")) {
      const body = (await import("node:fs")).readFileSync(new URL("./families.json", import.meta.url), "utf8");
      return { ok: true, status: 200, json: async () => JSON.parse(body) };
    }
    if (route.endsWith("/settings") && options?.method === "POST") {
      const patch = JSON.parse(options.body);
      globalThis.__posted.push(patch);
      stored = { ...stored, ...patch };
    }
    // The compiler's answer, in the shape `server_routes.compiled_prompt`
    // sends it: one entry per pass, and a card -> pass map whose keys are
    // strings because that is what JSON does to Python's int keys.
    // The server's record of a finished prompt — what the stage reads back when
    // the `executed` message never reached it. Empty until a test fills it,
    // which is the "still running" answer.
    // What a file is, off its header. Every surface that draws a source at a
    // size asks this — the bench's locator and the loupe's zoom both — and a
    // stub that answered nothing would leave both describing a picture with no
    // size, which is the state the bug guarded below actually produced.
    // What a render says about the refiner, and the queue item that renders its
    // twin. Both answer out of globals so one test can be a file with a prompt
    // in it and the next a photograph.
    if (String(route).startsWith("/continuity/neural/of")) {
      return { ok: true, status: 200, json: async () => (globalThis.__neuralOf
        ?? { ours: false, on: false, settings: null, node: null }) };
    }
    if (String(route).startsWith("/continuity/neural/twin")) {
      globalThis.__twinAsked = JSON.parse(options.body);
      return { ok: true, status: 200, json: async () => ({ prompt_id: "twin-1", node: "7", index: 0 }) };
    }
    if (String(route).startsWith("/continuity/probe")) {
      return { ok: true, status: 200, json: async () => (globalThis.__probe
        ?? { has_audio: false, duration: null, width: 1920, height: 1080 }) };
    }
    if (String(route).startsWith("/history/")) {
      return { ok: true, status: 200, json: async () => (globalThis.__history ?? {}) };
    }
    if (route.endsWith("/compiled_prompt")) {
      return { ok: true, status: 200, json: async () => ({
        passes: [{ index: 0, clip: false, mode: "REF2VA", overridden: false,
                   prompt: "subject_definitions: <Subject 1> is the person in <Picture 1>."
                         + "\\n\\ndetailed_description: [Shot 1] They turn to the camera." }],
        cards: { "0": 0 },
      }) };
    }
    return { ok: true, status: 200, json: async () => ({ settings: stored }) };
  },
};
""",
    "widgets.js": "export const ComfyWidgets = {};",
}

CHECK = """
await import("./dom.mjs");
await import("./web/creator.js");
const S = await import("./web/creator/state.js");
const { app } = await import("../scripts/app.js");
const ext = globalThis.__ext;
// The seed memory is installed here, the same way the frontend installs it.
await ext.setup?.();

const out = { registered: ext?.name ?? null, nodes: {}, still: null, leads: {}, errors: [] };

const fakeNode = (comfyClass, widgetName, blob) => ({
  comfyClass, id: 3, size: [400, 300], pos: [0, 0], title: comfyClass,
  widgets: [
    { name: widgetName, value: blob, type: "customtext", options: {}, computeSize: () => [0, 0] },
    // The after-generate control is a *linked* widget the frontend hangs off the
    // seed, which is where the pack finds it — and it arrives on "randomize",
    // which is the thing being overridden.
    { name: "seed", value: 0,
      linkedWidgets: [{ name: "control_after_generate", value: "randomize", options: {} }] },
    { name: "steps", value: 20 }, { name: "cfg", value: 1 },
    { name: "sampler_name", value: "res_multistep" }, { name: "scheduler", value: "simple" },
  ],
  addDOMWidget(name, type, el) { this.dom = el; return { name, element: el }; },
  graph: { setDirtyCanvas() {}, _nodes: [], add() {} },
  properties: {},
});

// The two piece ids are one node now, so what a body wears is decided by the
// piece and not by which id was dropped: one shot gets that shot's editor, and
// a strip gets the strip's summary. Both are driven here, under the id a saved
// workflow would carry them under.
const ONE_SHOT = JSON.stringify({
  version: 2, prompt: "", models: {},
  segments: [{ prompt: "", assets: [], loras: [], duration_s: 6 }],
});
const A_STRIP = JSON.stringify({
  version: 2, prompt: "", models: {},
  segments: [{ prompt: "shot 1", assets: [], loras: [], duration_s: 5 },
             { prompt: "shot 2", assets: [], loras: [], duration_s: 5 }],
});

for (const [cls, widget, blob] of [
  ["MiniMaxH3Creator", "creator_data", ONE_SHOT],
  ["MiniMaxH3Timeline", "timeline_data", A_STRIP],
  ["MiniMaxH3PreStage", "prestage_data", "{}"],
  ["MiniMaxH3PreStage", "prestage_data", JSON.stringify({ arch: "minimax" })],
]) {
  const node = fakeNode(cls, widget, blob);
  try {
    await ext.nodeCreated(node);
    const key = cls + (cls === "MiniMaxH3PreStage" && blob !== "{}" ? " (MiniMax)" : "");
    // Where the piece object hangs off the body, which is not the same property
    // on both kinds — see the `pieceRead` block below for what that costs.
    out.holds ??= {};
    out.holds[key] = {
      timeline: !!node.mmcBody?.timeline,
      state: !!node.mmcBody?.state,
    };
    out.nodes[key] = { mounted: !!node.mmcBody && !!node.dom,
                       body: node.mmcBody?.editor?.constructor.name
                          ?? node.mmcBody?.constructor.name };
    if (cls === "MiniMaxH3PreStage" && blob !== "{}") out.still = node.mmcBody.root.text;
    if (cls === "MiniMaxH3Creator") out.creator = node.mmcBody.root.text;
    // Which architecture renders this is the choice every other pill is read
    // against, so it leads the piece's row on every face — the shot's, the
    // strip's summary, both pre-stages. It used to sit in the sampler row,
    // behind a disclosure, which is the one place a decision that governs the
    // whole body must not be. Read as "first pill of the first row", because
    // that is the promise; the label itself is the family's and moves.
    const rows = [];
    const findRows = (n) => {
      if (String(n.className ?? "").split(" ")[0] === "mmc-pills") rows.push(n);
      (n.children ?? []).forEach(findRows);
    };
    findRows(node.mmcBody.root);
    out.leads[key] = String(rows[0]?.children?.[0]?.className ?? "")
      .split(" ").includes("mmc-pill-model");
  } catch (error) {
    out.errors.push(`${cls}: ${error.message}`);
  }
}

// The pre-stage's arch-dependent rows, which the two blobs above do not reach:
// Ideogram's turbo pill (a LoRA route with no distilled checkpoint behind it)
// and Krea's reference adapter and dials, which draw only when the arch and
// the attachments line up. A body that throws while drawing them is a body
// nobody sees, so this mounts each one and reports the pills it got.
try {
  out.prestageRows = {};
  const variants = {
    ideogramTurbo: { arch: "ideogram4", prompt: "p",
                     turbo: { ideogram4: { on: true, quality: "medium",
                                           lora: "ideogram4_turbotime.safetensors" } },
                     loras: [{ name: "ideogram4_turbotime.safetensors", strength: 1 }] },
    kreaTurboLora: { arch: "krea2", prompt: "p",
                     turbo: { krea2: { on: true, quality: "good",
                                       lora: "krea2_turbo_distill.safetensors" } },
                     loras: [{ name: "krea2_turbo_distill.safetensors", strength: 1 }] },
    kreaRefs: { arch: "krea2", prompt: "p",
                refs: [{ handle: "ref-1", filename: "a.png" }],
                loras: [{ name: "krea2_identity_edit_v2.safetensors", strength: 1 }] },
    // General Edit: the same one picture, held at its own default and kept
    // where it is, because an edit is the same picture with something changed.
    kreaGeneral: { arch: "krea2", prompt: "p",
                   refs: [{ handle: "ref-1", filename: "a.png" }],
                   loras: [{ name: "krea2_general_edit_v2.safetensors", strength: 1 }] },
    kreaRefsNoAdapter: { arch: "krea2", prompt: "p",
                         refs: [{ handle: "ref-1", filename: "a.png" }], loras: [] },
    // A stack with a LoRA in it and nothing in it that reads references. The
    // failure this pair is really about: counting the stack passes this render
    // and its picture goes nowhere, so the adapter is named and this one has to
    // draw as having none.
    kreaRefsStyleOnly: { arch: "krea2", prompt: "p",
                        refs: [{ handle: "ref-1", filename: "a.png" }],
                        loras: [{ name: "some_painting_style.safetensors", strength: 1 }] },
    // The edit family: references on the base weights, so no layout to pick and
    // no adapter to be missing — and the first chip is the picture being
    // changed rather than a style to carry.
    qwenEdit: { arch: "qwenedit", prompt: "p",
                refs: [{ handle: "ref-1", filename: "a.png" },
                       { handle: "ref-2", filename: "b.png" }], loras: [] },
    // The first Qwen-Image-Edit weights read one picture, so the second chip is
    // one the compile will refuse — drawn struck rather than dropped, because a
    // chip that vanished when the edition pill moved would take the file with
    // it and say nothing.
    qwenEditBase: { arch: "qwenedit", prompt: "p", edition: "base",
                    refs: [{ handle: "ref-1", filename: "a.png" },
                           { handle: "ref-2", filename: "b.png" }], loras: [] },
    // The same two pictures with the first asked to be edited in place: the
    // canvas follows it and its chip says so.
    qwenEditBlank: { arch: "qwenedit", prompt: "p", edit_first: true,
                     refs: [{ handle: "ref-1", filename: "a.png" },
                            { handle: "ref-2", filename: "b.png" }], loras: [] },
    // A guide off the tracing bench, which on these weights is a picture the
    // render is aimed at rather than the init image it used to become.
    qwenEditGuide: { arch: "qwenedit", prompt: "p",
                     refs: [{ handle: "ref-1", filename: "depth.png",
                              role: "guide", guide: "depth" }], loras: [] },
    // ...and one the weights were never post-trained on, which is a warning
    // rather than a refusal: it is still a picture, it is just not a guide.
    qwenEditOddGuide: { arch: "qwenedit", prompt: "p",
                        refs: [{ handle: "ref-1", filename: "lines.png",
                                 role: "guide", guide: "lines" }], loras: [] },
    qwenTurbo: { arch: "qwenedit", prompt: "p",
                 turbo: { qwenedit: { on: true, quality: "draft",
                                      lora: "qwen_edit_lightning_4step.safetensors" } },
                 loras: [{ name: "qwen_edit_lightning_4step.safetensors", strength: 1 }] },
  };
  for (const [name, blob] of Object.entries(variants)) {
    const node = fakeNode("MiniMaxH3PreStage", "prestage_data", JSON.stringify(blob));
    await ext.nodeCreated(node);
    const text = [];
    const walk = (n) => {
      if (n.text) text.push(String(n.text));
      (n.children ?? []).forEach(walk);
    };
    walk(node.mmcBody.root);
    out.prestageRows[name] = text.join(" ");
    // The reference pill's own class, not the body's: the weights pill wears
    // `missing` too on a node with no files picked, which every one of these has.
    const labels = ["no adapter", "Identity Edit", "General Edit"];
    // Deepest first: every ancestor up to the root "contains" the label, and
    // the one worth reading is the pill itself.
    const find = (n) => {
      for (const child of n.children ?? []) {
        const hit = find(child);
        if (hit) return hit;
      }
      const own = [];
      walk2(n, own);
      // The pill, not the span inside it: the class this is reading for is the
      // pill's own, and the span that carries the label has none.
      return String(n.className ?? "").split(" ").includes("mmc-pill")
        && labels.some((label) => own.includes(label)) ? n : null;
    };
    const walk2 = (n, into) => {
      if (n.text) into.push(String(n.text));
      (n.children ?? []).forEach((child) => walk2(child, into));
    };
    const pill = find(node.mmcBody.root);
    out.refPill ??= {};
    out.refPill[name] = pill ? String(pill.className ?? "") : null;
    // Every class the body drew, so a chip's own state can be read without
    // hunting for the element that wears it.
    const classes = [];
    const sweep = (n) => {
      if (n.className) classes.push(String(n.className));
      (n.children ?? []).forEach(sweep);
    };
    sweep(node.mmcBody.root);
    out.prestageClasses ??= {};
    out.prestageClasses[name] = classes.join(" ");
  }
} catch (error) {
  out.errors.push(`prestageRows: ${error.stack}`);
}

// The pre-stage's aspect pill opens its grid. It stopped doing so when the
// handler moved into the wrong class during a refactor — the pill drew, was
// enabled, and threw `this.openAspect is not a function` on every click, on
// both image families, with nothing visible to say so.
try {
  const node = fakeNode("MiniMaxH3PreStage", "prestage_data",
                        JSON.stringify({ arch: "ideogram4", prompt: "p" }));
  await ext.nodeCreated(node);
  const pills = [];
  const find = (n) => {
    if ((n.attrs?.title ?? n.title) === "Aspect Ratio") pills.push(n);
    (n.children ?? []).forEach(find);
  };
  find(node.mmcBody.root);
  const pill = pills[0];
  for (const handler of pill.listeners.click ?? []) handler({ currentTarget: pill });
  const tiles = document.body.querySelectorAll(".mmc-aspect-tile");
  out.aspectPill = { found: pills.length, tiles: tiles.length };
  // With pictures on it the pill lists them, over an edit's own as well.
  document.body.replaceChildren?.();
  const held = fakeNode("MiniMaxH3PreStage", "prestage_data", JSON.stringify({
    arch: "flux2klein", prompt: "p", edit_first: true,
    refs: [{ handle: "img-1", filename: "a.png" }, { handle: "img-2", filename: "b.png" }] }));
  await ext.nodeCreated(held);
  const saved = () => JSON.parse(held.widgets.find((w) => w.name === "prestage_data").value).aspect_source ?? null;
  const press = (label) => {
    held.mmcBody.editor.openAspect(pill);
    const rows = document.body.querySelectorAll(".mmc-opt");
    const words = (n) => [n.text ?? n.textContent ?? "", ...(n.children ?? []).map(words)].join(" ");
    const row = [...rows].reverse().find((n) => words(n).includes(label));
    for (const handler of row.listeners.click ?? []) handler({ currentTarget: row });
    return saved();
  };
  out.aspectFrom = [press("@img-2"), press("Auto")];
} catch (error) {
  out.errors.push(`aspectPill: ${error.stack}`);
}

// Which property a host has to read to get the piece, and what happens when it
// reads the wrong one. `familyOf` used to answer a missing piece with the
// default family, so a host that reached for `.state` on a piece node got a
// valid, confident, wrong answer — which is how the fullscreen bar spent its
// whole life drawing "MiniMax H3" over an LTX 2.5 shot without looking broken.
// It refuses now, and this is what pins that: the wrong read has to be an
// error and not an answer.
try {
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data",
                        JSON.stringify({ ...JSON.parse(A_STRIP), family: "ltx25" }));
  await ext.nodeCreated(node);
  let refused = null;
  try { S.familyOf(node.mmcBody.state); } catch (error) { refused = error.message; }
  out.pieceRead = {
    onTimeline: S.familyOf(node.mmcBody.timeline).label,
    // Not just that it threw — that it threw something naming the way out.
    refusesMissing: Boolean(refused?.includes("mmcBody.timeline")),
    // A piece that names no family at all is a different thing and keeps the
    // default: that is a blob written before the field existed, not a bug.
    noFamilyField: S.familyOf({ segments: [] }).label,
  };
} catch (error) {
  out.errors.push(`pieceRead: ${error.stack}`);
}

// Somebody typed into the sentence. The `@` menu offers the cast library where
// the host owns a piece to cast her into, and picking her is what attaches her
// files — so the hook the menu calls has to land a whole subject, not a name.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const hooks = node.mmcBody.faceBody().prompt.hooks;
  const handle = await hooks.castFromLibrary({
    handle: "anna", takes: "person", description: "dark coat",
    files: [{ slot: "from", filename: "anna/face.png", kind: "image" },
            { slot: "voice", filename: "anna/voice.wav", kind: "audio" }],
  });
  const piece = node.mmcBody.timeline;
  const shot = piece.segments[0];
  out.castFromMention = {
    handle,
    cast: (piece.subjects ?? []).length,
    // Her files are ordinary references on the shot the face is drawing — a
    // piece of one shot has no pool worth the name.
    attached: (shot.assets ?? []).map((asset) => `${asset.handle}=${asset.filename}`).join(","),
    poolLeftAlone: (piece.assets ?? []).length === 0,
    voiceBound: piece.subjects?.[0]?.voice === shot.assets?.[1]?.handle,
    // Every pre-stage offers it over its own refs: a still has the cast a shot
    // has (`compile_image.cast_into_still`). The MiniMax one included — it is
    // an image family like the rest now.
    onAnImagePreStage: null,
    onTheMiniMaxStill: null,
  };
  for (const [key, blob] of [["onAnImagePreStage", "{}"],
                             ["onTheMiniMaxStill", JSON.stringify({ arch: "minimax" })]]) {
    const image = fakeNode("MiniMaxH3PreStage", "prestage_data", blob);
    await ext.nodeCreated(image);
    const hooks = image.mmcBody.editor?.prompt?.hooks;
    const got = (await hooks?.castFromLibrary?.({
      handle: "anna", takes: "person", description: "dark coat",
      files: [{ slot: "from", filename: "anna/face.png", kind: "image" }],
    })) ?? null;
    const state = image.mmcBody.state;
    out.castFromMention[key] = {
      handle: got, cast: (state.subjects ?? []).length,
      attached: (state.refs ?? []).map((ref) => `${ref.handle}=${ref.filename}`).join(","),
      offered: (hooks?.getCast?.() ?? []).map((subject) => subject.handle).join(","),
    };
  }
} catch (error) {
  out.errors.push(`castFromMention: ${error.message}`);
}

// ---- an image pre-stage keeps its cast the way a shot does ------------------
//
// The same three rules as the shot's face, because two faces of one node pack
// that disagree about where somebody's pictures are is the confusing part: the
// row is the pictures you attached, the shelf is folded until asked for and
// holds hers, and the Cast tool's count goes amber when she leaves the prompt.
try {
  const node = fakeNode("MiniMaxH3PreStage", "prestage_data", JSON.stringify({
    prompt: "@anna by @img-2",
    refs: [{ handle: "img-1", filename: "anna.png" }, { handle: "img-2", filename: "chair.png" }],
    subjects: [{ handle: "anna", takes: "person", from: ["img-1"] }],
  }));
  await ext.nodeCreated(node);
  const editor = node.mmcBody.editor;
  const find = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const look = () => String(find(editor.root, "mmc-tool-count")[0]?.className ?? "")
    .split(" ").includes("look");
  const tiles = () => find(editor.castHost, "mmc-cast-ref").map((tile) =>
    `${tile.dataset.handle}${String(tile.className).split(" ").includes("asleep") ? "!" : ""}`);
  const row = find(editor.assetsHost, "mmc-asset-handle").map((n) => n.text);
  const folded = (editor.castHost.children ?? []).length;
  const plain = look();
  editor.toggleCast();
  const named = tiles();
  editor.state.prompt = "a chair";
  editor.commit();
  out.prestageCast = { row, folded, plain, named, away: tiles(), look: look() };
} catch (error) {
  out.errors.push(`prestage cast: ${error.stack}`);
}

// …and her name is written into the sentence by string surgery rather than by
// caret surgery, because casting her rebuilds the box the caret was in. This is
// the bug: the "@" was typed, she was cast, and the name never arrived.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const box = editor.prompt;
  box.setValue("a woman at the door, @");
  editor.state.prompt = box.getValue();
  const before = box.getValue();
  const handle = await box.hooks.castFromLibrary({
    handle: "anna", takes: "person",
    files: [{ slot: "from", filename: "anna/face.png", kind: "image" }],
  });
  box.writeName(before, { at: before.length - 1, length: 1 }, handle);
  out.wroteName = {
    // In the state, which is what queues…
    state: editor.state.prompt,
    // …and in the box, read back through the chips it was rebuilt into.
    value: box.getValue(),
  };
} catch (error) {
  out.errors.push(`wroteName: ${error.message}`);
}

// …and deleting a chip takes what it named back out again.
//
// The @ menu creates the thing and writes the chip in one gesture, so the chip
// *is* the attachment and deleting it has to be the way out. The half of that
// which is not cosmetic: a bare reference sits in `assets`, and everything in
// `assets` is encoded and shown to the model whether or not a word of the
// prompt mentions it — so a name deleted out of the sentence left a picture
// conditioning the render exactly as hard as one still named.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const box = editor.prompt;
  const piece = node.mmcBody.timeline;
  const shot = piece.segments[0];

  // Everything arrives the way the redesign makes it arrive: through the menu.
  const anna = await box.hooks.castFromLibrary({
    handle: "anna", takes: "person",
    files: [{ slot: "from", filename: "anna/face.png", kind: "image" }],
  });
  const door = box.hooks.onAttach({ path: "doors/red.png", kind: "image" });
  const lamp = box.hooks.onAttach({ path: "lamps/brass.png", kind: "image" });

  // Backspace against a chip, which is the only way one can be deleted: it is
  // contenteditable="false", so the caret cannot get inside it.
  const cut = (handle) => {
    const chip = box.root.children.find((n) => n.dataset?.handle === handle);
    chip?.remove();
    box.onEdit();
    return chip;
  };
  // A muted reference is still attached — that is the whole point of it — so
  // the readout has to tell the two apart: `img-2!` is on the node and out of
  // the run, and a handle that is simply gone is gone.
  const refs = () => (shot.assets ?? [])
    .map((a) => `${a.handle}${a.enabled === false ? "!" : ""}`).join(",");
  const cast = () => (piece.subjects ?? []).map((s) => s.handle).join(",");

  box.setValue(`@${anna} at @${door}, lit by @${lamp}`);
  editor.state.prompt = box.getValue();
  editor.render();
  // The row is the files you attached; hers are on the shelf, under her.
  const row = [...editor.assetsHost.querySelectorAll(".mmc-asset")]
    .map((chip) => chip.querySelector(".mmc-asset-handle")?.text ?? "");
  // The lamp is written in the soundscape too, so cutting it out of the prompt
  // is the deletion of one occurrence and not of the reference.
  editor.state.soundscape = `a hum off @${lamp}`;
  out.reap = { chips: box.chipped.size, refs: refs(), cast: cast(), row };

  // Her picture written beside her, then the picture's own chip cut: she is
  // still in the sentence and compile still sends the file through her name,
  // so it is not muted for having lost its second mention (#92).
  box.setValue(`@${anna} and @img-1 at @${door}, lit by @${lamp}`);
  box.onEdit();
  cut("img-1");
  out.reap.herFileUnnamed = refs();
  cut(lamp);
  out.reap.citedElsewhere = refs();
  cut(door);
  out.reap.afterTheRef = refs();
  out.reap.castUntouched = cast();
  const her = cut(anna);
  out.reap.afterTheName = cast();
  // She stays on the shelf: deleting a sentence is trying the shot without
  // somebody, not striking them off the piece (#52). But the picture casting
  // her attached goes quiet with her — compile cuts an uncited member's files
  // at queue time, and the row has to say so rather than show a live chip the
  // render never sees.
  out.reap.andHerPictures = refs();
  // And all of it is in the blob, which is what queues.
  out.reap.blob = JSON.parse(node.widgets[0].value).segments[0].assets
    .map((a) => `${a.handle}${a.enabled === false ? "!" : ""}`).join(",");
  // Written back — undone, retyped, pasted: the chip is in the box again on a
  // keystroke — she brings her picture with her.
  box.root.appendChild(her);
  box.onEdit();
  out.reap.writtenBack = refs();
} catch (error) {
  out.errors.push(`reap: ${error.stack}`);
}

// ---- the row says what this sentence sends ----------------------------------
//
// Somebody cast and never yet written sat on the row lit, and a plate whose word
// the sentence said stayed dark until the card was closed and opened again: the
// row was drawn on render and never on a keystroke, and it never asked whether a
// member's owner was in the shot at all (#92, items 2 and 3).
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const box = editor.prompt;
  const shot = node.mmcBody.timeline.segments[0];
  const piece = node.mmcBody.timeline;
  await box.hooks.castFromLibrary({
    handle: "anna", takes: "person",
    files: [{ slot: "from", filename: "anna/face.png", kind: "image" },
            { slot: "from", filename: "anna/hat.png", kind: "image" }],
  });
  const anna = piece.subjects.find((s) => s.handle === "anna");
  anna.triggers = { "img-2": "hat" };
  // Her files are on the shelf, so that is where they go dark and light.
  editor.toggleCast();
  const dark = () => [...editor.castHost.querySelectorAll(".mmc-cast-ref")]
    .map((tile) => `@${tile.dataset.handle}${
      String(tile.className).split(" ").includes("asleep") ? "!" : ""}`).join(",");
  out.lit = { untouched: dark(), mode: S.mode(shot, piece) };
  // Typed, not rendered: the row has to move under the caret.
  box.setValue("@anna waits");
  box.onEdit();
  out.lit.named = dark();
  box.setValue("@anna waits in her hat");
  box.onEdit();
  out.lit.worded = dark();
  out.lit.modeWorded = S.mode(shot, piece);

  // Her file muted from its tile's menu — the row's switch is not there for
  // her files any more, so the shelf has to carry it. Then brought back.
  const textOf = (n) => (n.text ?? n.textContent ?? "") + (n.children ?? []).map(textOf).join("");
  const pickOnTile = (handle, label) => {
    const tile = editor.castHost.querySelectorAll(".mmc-cast-ref")
      .find((n) => n.dataset.handle === handle);
    tile.listeners.click[0]({ currentTarget: tile });
    const menu = document.body.children.at(-1);
    const rows = menu.querySelectorAll(".mmc-opt");
    rows.find((n) => textOf(n).includes(label))?.listeners.click[0]();
  };
  const her = () => shot.assets.find((a) => a.handle === "img-1");
  const tileOff = () => String(editor.castHost.querySelectorAll(".mmc-cast-ref")
    .find((n) => n.dataset.handle === "img-1")?.className ?? "").split(" ").includes("off");
  pickOnTile("img-1", "Mute @img-1");
  out.lit.mutedFromTile = { enabled: her().enabled ?? true, tileOff: tileOff(),
                            look: editor.castNeedsLook() !== "" };
  pickOnTile("img-1", "Bring @img-1 back");
  out.lit.backFromTile = { enabled: her().enabled ?? true, look: editor.castNeedsLook() !== "" };
} catch (error) {
  out.errors.push(`lit: ${error.stack}`);
}

// ---- and the switch that does it by hand ------------------------------------
//
// The same mute a LoRA carries, on a reference: out of the run, kept exactly as
// it was attached. It is the other half of the deletion above — that is how you
// take a picture out of a shot while writing, this is how you do it without
// touching the sentence, and it is the only way back from either.
//
// Not the name, which is how a LoRA spells it: a reference's name is already the
// door onto its card. So it is a glyph beside the ✕, and this presses it.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const shot = node.mmcBody.timeline.segments[0];
  editor.prompt.hooks.onAttach({ path: "doors/red.png", kind: "image" });
  const asset = shot.assets[0];
  const mute = () => editor.assetsHost.querySelectorAll(".mmc-asset-mute")[0];
  const press = () => mute()?.listeners?.click?.forEach((fn) => fn({
    preventDefault() {}, stopPropagation() {},
  }));
  const chip = () => String(editor.assetsHost.querySelectorAll(".mmc-asset")[0]?.className ?? "")
    .split(" ").includes("off");

  // The piece on every `mode` call: which mode a card is in is the family's
  // vocabulary, and the card alone cannot say whose.
  const piece = node.mmcBody.timeline;
  const liveMode = S.mode(shot, piece);
  press();
  const offMode = S.mode(shot, piece);
  const dimmedWhileOff = chip();
  const blob = JSON.parse(node.widgets[0].value).segments[0].assets[0];
  press();
  out.mute = {
    liveMode, offMode, backMode: S.mode(shot, piece),
    // Attached throughout — that is the whole difference between this and ✕.
    kept: shot.assets.length,
    file: shot.assets[0]?.filename,
    // The blob is what queues, and compile reads exactly this key.
    written: blob?.enabled,
    // ...and absent again once it is live, so nothing that was never muted
    // grows a key.
    clean: JSON.parse(node.widgets[0].value).segments[0].assets[0]?.enabled === undefined,
    dimmedWhileOff, dimmedAfter: chip(),
  };
} catch (error) {
  out.errors.push(`mute: ${error.stack}`);
}

// The face is typed into, and the window is where a prompt goes when it stops
// fitting. The box on the face is the live one — that is the whole point of it
// being there — and the corner control opens the same body full size.
try {
  const find = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 1, prompt: "a long sentence about a lighthouse. ".repeat(40),
    assets: [], loras: [],
  }));
  await ext.nodeCreated(node);
  const expand = find(node.mmcBody.root, "mmc-expand");
  const before = document.body.children.length;
  expand?.listeners?.click?.[0]?.();
  const sheet = document.body.children.at(-1);
  out.face = {
    boxOnFace: !!find(node.mmcBody.root, "mmc-prompt"),
    expand: !!expand,
    opened: document.body.children.length === before + 1,
    boxInSheet: !!find(sheet, "mmc-prompt"),
    // The window's box is a different box over the same state, so the face's
    // own is still there behind it.
    sameState: find(sheet, "mmc-prompt") !== find(node.mmcBody.root, "mmc-prompt"),
  };
} catch (error) {
  out.errors.push(`node face: ${error.message}`);
}

// ---- what the model reads ---------------------------------------------------
//
// The rail under the prompt box, opened. The failure it exists for shipped once
// and was completely silent: the hook the lone-shot face handed the box called
// `this.compiledFor`, a method that lives on the other class, so opening the
// panel threw inside an async function nobody awaited and the box just sat
// there empty. So this presses the rail for real and reads back what landed —
// a panel that draws nothing is the bug, whatever the reason.
try {
  const first = (root, cls) => root.querySelectorAll("." + cls)[0] ?? null;
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const rail = first(node.mmcBody.root, "mmc-compiled-rail");
  rail?.listeners?.click?.forEach((fn) => fn({ stopPropagation() {}, preventDefault() {} }));
  // The rail draws its waiting state before it asks, so there is something on
  // screen either side of this await.
  const waiting = first(node.mmcBody.root, "mmc-compiled-doc")?.children.length ?? 0;
  // Let the stubbed fetch and the .json() inside it settle.
  await new Promise((done) => setTimeout(done, 0));
  const doc = first(node.mmcBody.root, "mmc-compiled-doc");
  const keys = (doc?.children ?? [])
    .map((block) => (first(block, "mmc-compiled-key")?.text ?? "").trim())
    .filter(Boolean);
  out.compiled = {
    settled: doc?.children.length ?? 0,
    // Not on the fold's <summary>: it was, and every click that missed it
    // folded the prompt away instead of opening anything.
    railOutsideTheHead: !!rail && rail.parent?.className !== "mmc-prompt-head",
    waiting,
    keys,
    // The block holding the description is marked, and it is the only one.
    mine: (doc?.children ?? [])
      .filter((block) => String(block.className ?? "").split(" ").includes("mine"))
      .map((block) => (first(block, "mmc-compiled-key")?.text ?? "").trim()),
  };
} catch (error) {
  out.errors.push(`compiled: ${error.stack}`);
}

// ---- the body leaves the node, and comes back -------------------------------
//
// The fullscreen editor borrows the body's element rather than rebuilding one.
// That only holds if the element can travel: `attach()` gives the DOM widget a
// wrapper to keep positioning, and the editor moves the body between that
// wrapper and its own column. What is checked is the round trip, because the
// failure it guards against is silent — a body that goes fullscreen and does
// not come back leaves a node with a blank face and no error anywhere.
try {
  const fs = await import("./web/creator/fullscreen.js");
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  // The editor scans the graph for the piece and its PreStage, so the node has
  // to actually be in one — `nodeCreated` runs before the frontend adds it.
  node.graph._nodes.push(node);
  app.graph = node.graph;

  const body = node.mmcBody;
  const parked = body.root.parent === node.mmcHost;

  fs.openFullscreen(node);
  out.__docked = body.satellite?.docked?.className === "mmc-fs-dock";
  const shell = document.body.children.at(-1);
  // Inside the card, in the wrapper the card keeps for it — the step turn is
  // run on that wrapper, because the body itself is replaced by the swap.
  const inShell = body.root.parent?.className === "mmc-fs-face"
    && body.root.parent.parent?.className === "mmc-fs-col";
  // Read before the press below, which puts the shell into its working state
  // and turns the Render label into a progress report.
  const opened = shell?.className === "mmc-fs simple";
  const hasRender = (shell?.text ?? "").includes("Render");

  // Each press names its node. Both bodies are outputs of one graph, so a
  // plain queue runs the pair — which is what the shell used to do, and why
  // touching the still's prompt made the next Render remake the still too.
  const press = (root, cls) => {
    const hit = root.querySelectorAll("." + cls)[0];
    hit?.listeners?.click?.forEach((fn) => fn({ stopPropagation() {}, preventDefault() {} }));
    return globalThis.__queued;
  };
  const raw = press(shell, "mmc-fs-run");
  // The same argument, read by both generations of frontend. 1.47 and 1.49+
  // normalize an array into `{ queueNodeIds }`; 1.44, 1.45 and 1.48 take the
  // whole argument *as* the id list and forward it verbatim to the server as
  // `partial_execution_targets`. Reported in #27 as "The prompt has no
  // outputs": an object reaches the older ones intact, the server asks whether
  // the node id is one of its *keys*, and a graph whose output node is sitting
  // right there is refused for having none.
  const shotAim = Array.isArray(raw) ? raw : raw?.queueNodeIds;
  // `x in partial_execution_list` as execution.validate_prompt spells it —
  // over a list it is the ids, over a dict it is the keys.
  const reaches = (targets) => (Array.isArray(targets)
    ? targets.includes(String(node.id))
    : Object.keys(targets ?? {}).includes(String(node.id)));
  const everyFrontend = reaches(shotAim) && reaches(raw);
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const runLabel = () => shell?.querySelectorAll(".mmc-fs-run")[0]?.text ?? "";
  // The press that was accepted stands as a report of the render it started.
  await settle();
  const busyWhenAccepted = runLabel().includes("Sampling");
  // ...and the press that was refused does not. ComfyUI catches the refusal
  // itself — dialog up, promise resolved — so nothing here rejects and nothing
  // is announced, and a row that only ever spends its optimism on success goes
  // on saying "Sampling" over a render that was never queued. #27, where the
  // log shows the way out that leaves: Cancel, three times.
  globalThis.__refuse = true;
  press(shell, "mmc-fs-run");
  await settle();
  const freeAgainWhenRefused = runLabel().includes("Render");
  globalThis.__refuse = false;

  fs.close();
  out.fullscreen = {
    // The queue is aimed, not broadcast.
    rendersOneNode: JSON.stringify(shotAim) === JSON.stringify([String(node.id)]),
    // ...at a node the server can find, whichever frontend forwards the aim.
    everyFrontend,
    busyWhenAccepted,
    freeAgainWhenRefused,
    // The widget is handed a wrapper, never the body itself.
    widgetHost: node.dom?.className,
    parkedOnTheNode: parked,
    opened,
    bodyMoved: inShell,
    // The one control the canvas used to provide, and the one that stops it
    // being provided twice.
    hasRender,
    hasCancel: (shell?.text ?? "").includes("Cancel"),
    // Gallery and Settings stay in the body's rail; the bar does not repeat them.
    barIsNotARail: !(shell?.children?.[0]?.text ?? "").includes("Gallery"),
    // The satellite stops following and hands its stage over.
    dockedWhileOpen: out.__docked,
    undocked: body.satellite?.docked === null,
    // …and the body is back where the widget can position it.
    cameBack: body.root.parent === node.mmcHost,
    closed: !document.body.children.includes(shell),
  };
} catch (error) {
  out.errors.push(`fullscreen: ${error.message}`);
}

// The rewrite is edited in place, never rebuilt under the caret.
//
// Typing in the refined box commits, and on the node face a commit re-renders
// the whole body — which used to replace the very textarea being typed into.
// A browser gives the focus to nobody when the element holding it is removed,
// and the replacement starts scrolled to the top, so the box took one character
// per click and jumped back to the top after each one. Nothing here has a caret
// to lose, so what is checked is the thing the caret rides on: the box you are
// writing in has to be the same object afterwards.
try {
  const find = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  // No `model` on the rewrite: with none chosen here either, the panel's head
  // says the same thing before and after the second rewrite lands below, which
  // is what makes that one a refresh rather than a rebuild.
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "", models: {},
    segments: [{
      prompt: "a lighthouse", assets: [], loras: [], duration_s: 6, soundscape: "surf",
      refined: { body: "A lighthouse at dusk.", source: "a lighthouse", enabled: true,
                 sections: { subject_definitions: "", summary: "", retention_analysis: "" } },
    }],
  }));
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const type = (box, text) => {
    box.value = text;
    box.listeners.input.forEach((fn) => fn({ target: box }));
  };

  const first = find(body.root, "mmc-refined-box");
  document.activeElement = first;
  type(first, "A lighthouse at dusk, lamp turning.");
  const afterOne = find(body.root, "mmc-refined-box");
  type(afterOne, "A lighthouse at dusk, lamp turning slowly.");

  out.refineBox = {
    drawn: !!first,
    // The whole bug, in two comparisons.
    sameAfterOne: first === afterOne,
    sameAfterTwo: first === find(body.root, "mmc-refined-box"),
    stillFocused: document.activeElement === first,
    // ...and it is still writing through to the blob on every one of them.
    written: JSON.parse(node.widgets[0].value).segments[0].refined.body,
  };

  // The other half: a panel that is not rebuilt still has to show a rewrite
  // that lands on top of an identical one, or refining twice would leave the
  // first rewrite's prose on screen.
  body.faceEditor.refinePanel.apply(
    { soundscape: "surf", music: "", seen: "", problems: [],
      sections: { subject_definitions: "", summary: "", retention_analysis: "" } },
    { body: "A second rewrite." });
  const afterApply = find(body.root, "mmc-refined-box");
  out.refineBox.applied = afterApply?.value;
  out.refineBox.sameAfterApply = first === afterApply;
} catch (error) {
  out.errors.push(`refine box: ${error.message}`);
}

// A strip with supplied footage in it, on the node and in the modal.
//
// A clip card is not a generation and holds none of one's machinery — no
// assets, no prompt, no checkpoint — so every accessor the two renders call
// over the segments has to answer for it without asking it a sampler's
// question. One that does throws mid-render and takes the whole body with it,
// which is invisible from Python and total from the user's side: the strip
// stops redrawing and the card never appears.
try {
  const clipBlob = JSON.stringify({
    version: 2, render: "chained", prompt: "a corridor", aspect: "16:9", short_edge: 768,
    segments: [
      { prompt: "shot 1", duration_s: 5, assets: [], loras: [] },
      { kind: "clip", filename: "footage/take-3.mp4", duration_s: 12.5,
        width: 1920, height: 1080, continue: true, feather: 22 },
      { prompt: "shot 3", duration_s: 5, assets: [], loras: [], continue: true },
    ],
  });
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", clipBlob);
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  out.clip = { mounted: !!node.dom, node: body.root.text };
  const { openTimeline } = await import("./web/creator/timeline.js");
  openTimeline({ timeline: body.timeline, onCommit: () => body.commit() });
  await new Promise((done) => setTimeout(done, 0));
  out.clip.modal = document.body.children.at(-1).text;
  // ...and the strip still redraws once something on it is touched, which is
  // the path an added clip actually takes.
  body.commit();
  out.clip.recommitted = body.root.children.length > 0;
} catch (error) {
  out.errors.push(`clip card: ${error.message}`);
}

// The motion fix chip on a card is a switch, and the switch has to be seen to
// move: it once read the flag off the piece instead of the card, so a click
// wrote `motion_fix` into the blob while the chip kept saying "no motion fix".
try {
  const blob = JSON.stringify({
    version: 2, prompt: "", aspect: "16:9", short_edge: 768,
    segments: [{ prompt: "a kick", duration_s: 2, assets: [], loras: [] },
               { prompt: "a bow", duration_s: 2, assets: [], loras: [], continue: true }],
  });
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", blob);
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const { openTimeline } = await import("./web/creator/timeline.js");
  openTimeline({ timeline: body.timeline, onCommit: () => body.commit() });
  await new Promise((done) => setTimeout(done, 0));
  const find = (root, cls, found = []) => {
    if ((root.className ?? "").split(" ").includes(cls)) found.push(root);
    (root.children ?? []).forEach((child) => find(child, cls, found));
    return found;
  };
  // This modal and not the body: earlier blocks leave their modals open on
  // the document, each with a reel of its own. The switch is on the selected
  // shot's side, so each shot is selected in turn and its switch read.
  const modal = document.body.children.at(-1);
  const readAll = async () => {
    const states = [];
    for (let i = 0; i < 2; i += 1) {
      find(modal, "mmc-reel-card")[i].listeners.click[0]();
      await new Promise((done) => setTimeout(done, 0));
      const toggle = find(modal, "mmc-reel-motion")[0]?.children?.[0];
      states.push(toggle ? (toggle.attrs?.["aria-checked"] ?? toggle.getAttribute?.("aria-checked")) === "true" ? "on" : "off" : undefined);
    }
    return states;
  };
  const before = await readAll();
  find(modal, "mmc-reel-card")[0].listeners.click[0]();
  await new Promise((done) => setTimeout(done, 0));
  find(modal, "mmc-reel-motion")[0].children[0].listeners.click[0]({ stopPropagation() {} });
  await new Promise((done) => setTimeout(done, 0));
  out.motionChip = {
    before, after: await readAll(),
    written: JSON.parse(S.serializeTimeline(body.timeline)).segments.map((seg) => seg.motion_fix ?? false),
    // The lone shot's own switch, on the editor's row rather than a card.
    lone: await (async () => {
      const one = fakeNode("MiniMaxH3Timeline", "timeline_data", JSON.stringify({
        version: 2, prompt: "", aspect: "16:9", short_edge: 768,
        segments: [{ prompt: "a kick", duration_s: 2, assets: [], loras: [] }] }));
      await ext.nodeCreated(one);
      const pills = (root, found = []) => {
        if ((root.className ?? "").split(" ").includes("mmc-pill-motion")) found.push(root);
        (root.children ?? []).forEach((child) => pills(child, found));
        return found;
      };
      const first = pills(one.mmcBody.root).map((pill) => pill.text.trim());
      pills(one.mmcBody.root)[0]?.listeners.click[0]({ stopPropagation() {} });
      await new Promise((done) => setTimeout(done, 0));
      return { first, then: pills(one.mmcBody.root).map((pill) => pill.text.trim()),
               written: JSON.parse(S.serializeTimeline(one.mmcBody.timeline)).segments[0].motion_fix ?? false };
    })(),
  };
} catch (error) {
  out.errors.push(`motion chip: ${error.message}`);
}

// A piece cannot be empty.
//
// The strip could hold no cards at all while it was a node of its own, and the
// two ways to begin one were the whole of what it showed. Under one node that
// state is a dead end: it is reached by deleting cards, and what it leaves is a
// summary reporting nothing with a button that opens a strip holding nothing.
// So a piece is at least one shot, and clearing the last card blanks it instead
// — from a blob that says otherwise, from a fresh node, and from the delete.
try {
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", "{}");
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  out.empty = {
    // An empty blob opens as one blank shot, which is the Creator's own default.
    cards: body.timeline.segments.length,
    // ...and writes one back. Committed first on purpose: the widget still holds
    // the blob it was given until something commits, so reading it before that
    // would be reading the input rather than what the node now holds.
    written: (() => { body.commit(); return JSON.parse(body.read()).segments.length; })(),
    wears: body.editor ? "shot" : "strip",
    // ...but one written to hold none stays empty: it is a strip whose cards
    // were all deleted.
    fromEmptyList: (() => {
      const other = S.parseTimeline(JSON.stringify({ version: 2, segments: [] }));
      return other.segments.length;
    })(),
    // Deleting down to nothing leaves the strip empty, on the strip face, with
    // the Timeline pill as the way back; switching it off starts a blank shot
    // and the face is that shot's editor again.
    cleared: await (async () => {
      const two = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
        version: 2, prompt: "", models: {},
        segments: [{ prompt: "shot 1", assets: [], loras: [], duration_s: 5 },
                   { prompt: "shot 2", assets: [], loras: [], duration_s: 5 }],
      }));
      await ext.nodeCreated(two);
      openTimelineModal({ timeline: two.mmcBody.timeline,
                          onCommit: () => two.mmcBody.commit() });
      await new Promise((done) => setTimeout(done, 0));
      two.mmcBody.timeline.segments.splice(0, 2);
      two.mmcBody.commit();
      const cards = two.mmcBody.timeline.segments.length;
      const written = JSON.parse(two.mmcBody.read()).segments.length;
      const wears = two.mmcBody.editor ? "shot" : "strip";
      const view = two.mmcBody.pieceView();
      view?.toggle();
      return { cards, written, wears, toggle: Boolean(view),
               back: two.mmcBody.timeline.segments.length,
               prompt: two.mmcBody.timeline.segments[0]?.prompt,
               backWears: two.mmcBody.editor ? "shot" : "strip" };
    })(),
    // ...and the strip still redraws once something is added, which is the path
    // every piece takes on its first click.
    added: (() => {
      body.timeline.segments.push(S.continuingSegment(body.timeline));
      body.commit();
      return S.passes(body.timeline).length;
    })(),
  };
} catch (error) {
  out.errors.push(`empty timeline: ${error.message}`);
}

// Clear: the piece goes, the machine stays.
//
// The line it draws between the two halves is the whole feature, so it is
// driven through the rail rather than through `S.clearPiece` — a tool the face
// does not draw is the same bug to the user as one that empties the wrong half.
try {
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const press = (node) => node?.listeners?.click?.[0]?.();
  const shot = (prompt) => ({ prompt, assets: [], loras: [], duration_s: 5 });
  const written = (segments) => JSON.stringify({
    version: 2,
    prompt: "the whole piece",
    soundscape: "rain",
    music: "strings",
    aspect: "9:16",
    short_edge: 512,
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "sheet.png" }],
    // Somebody cast into the piece. Written here with the prompt that cites
    // them, and so gone with it — a subject left behind is a shelf of people
    // the next scene never asked for, still riding down onto every card.
    subjects: [{ handle: "anna", from: ["ref-1"], takes: "person" }],
    loras: [{ name: "style.safetensors", strength: 0.8 }],
    // A track laid on the lane. The piece's own sound: the shots under it are
    // generated against it, so leaving it behind hands the next scene the last
    // one's soundtrack.
    sound: [{ filename: "score.wav", at_s: 0, in_s: 0, out_s: 4 }],
    models: { fl2va: "fl2va.safetensors", clip: "clip.safetensors", vae: "vae.safetensors" },
    turbo: { lora: "turbo.safetensors" },
    // The blockout's room for this scene, the storyboard's words about it and
    // the stamp of its last film: this scene's, and gone with it. How the
    // storyboard holds and how the bench stages are settings, and stay.
    sets: [{ id: "set-1", name: "Yard", objects: [{ id: 1, kind: "block", x: 0, z: 2, w: 1, h: 1, d: 1 }] }],
    storyboard: "all",
    storyboard_carries: "the red door, the dog",
    staging_say: "own",
    cut: "a1b2c3",
    segments,
  });

  const strip = fakeNode("MiniMaxH3Creator", "creator_data",
                         written([shot("shot 1"), shot("shot 2")]));
  await ext.nodeCreated(strip);
  const tool = () => all(strip.mmcBody.root, "mmc-tool-danger")[0];
  out.clear = { onStrip: Boolean(tool()) };
  // The first press only arms it — the piece is still whole afterwards, and the
  // label is now the question.
  press(tool());
  out.clear.armedLabel = (tool()?.text ?? "").trim();
  out.clear.survivesOnePress = strip.mmcBody.timeline.segments.length;
  press(tool());

  const after = strip.mmcBody.timeline;
  out.clear.kept = {
    models: after.models.fl2va,
    turbo: after.turbo.lora,
    loras: after.loras.length,
    aspect: after.aspect,
    short_edge: after.short_edge,
  };
  out.clear.emptied = {
    prompt: after.prompt,
    soundscape: after.soundscape,
    music: after.music,
    assets: after.assets.length,
    cast: after.subjects.length,
    cards: after.segments.length,
    cardPrompt: after.segments[0].prompt,
    lane: (after.sound ?? []).length,
  };
  // ...and in the widget, which is what actually queues.
  out.clear.blob = JSON.parse(strip.mmcBody.read());
  // Nobody rides down onto the blank card either — `syncCanvas` mirrors the
  // cast onto every segment, and a stale copy there is what the prompt box's
  // chips and `mode()` would still be reading.
  out.clear.cardCast = (after.segments[0].cast ?? []).length;
  // Emptied, the tool has nothing left to do and says so rather than arming
  // over an empty piece.
  out.clear.disabledAfter = tool()?.attrs?.disabled !== undefined;

  // The other face: one shot wears that shot's editor, and Clear is in its rail
  // too — the piece is what it empties from either.
  const lone = fakeNode("MiniMaxH3Creator", "creator_data", written([shot("the only shot")]));
  await ext.nodeCreated(lone);
  const loneTool = () => all(lone.mmcBody.root, "mmc-tool-danger")[0];
  out.clear.onLoneShot = Boolean(loneTool());
  press(loneTool());
  press(loneTool());
  out.clear.loneEmptied = lone.mmcBody.timeline.segments[0].prompt;
  out.clear.loneKept = lone.mmcBody.timeline.models.fl2va;

  // A piece whose only writing is a set staged on the bench still has
  // something to clear, and the tool says so.
  const staged = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "", segments: [{ prompt: "", assets: [], loras: [] }],
    sets: [{ id: "set-1", name: "Yard", objects: [{ id: 1, kind: "block", x: 0, z: 2, w: 1, h: 1, d: 1 }] }],
  }));
  await ext.nodeCreated(staged);
  const stagedTool = () => all(staged.mmcBody.root, "mmc-tool-danger")[0];
  out.clear.setOnlyClearable = stagedTool()?.attrs?.disabled === undefined;
  press(stagedTool());
  press(stagedTool());
  out.clear.setOnlyBlob = JSON.parse(staged.mmcBody.read()).sets ?? null;
} catch (error) {
  out.errors.push(`clear: ${error.message}`);
}

// LoRAs: muted rather than removed, swapped in place, and named wherever a
// piece is written.
//
// The stack used to be a row of labels with one control on it — the ✕ — so the
// ordinary question "is this LoRA the reason it looks like that" cost the
// strength, the checkpoint and the trigger words to ask. On the strip it cost
// more than that: the timeline drew a pill counting the stack and nothing that
// named it, so the answer was not reachable at all.
try {
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const click = (node) => node?.listeners?.click?.[0]?.();
  const stack = [{ name: "styles/glow.safetensors", strength: 0.8, triggers: ["glow"] },
                 { name: "turbo.safetensors", strength: 1 }];

  // The shot face, where the stack belongs to the shot.
  // Nothing written on the piece: a piece prompt, a piece reference or a piece
  // LoRA is what makes the node wear the strip instead. See `loneShot`.
  const creator = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "", assets: [],
    segments: [{ prompt: "a lighthouse", assets: [], loras: stack, duration_s: 5 }],
  }));
  await ext.nodeCreated(creator);
  const names = () => all(creator.mmcBody.root, "mmc-asset-name");
  const entry = () => creator.mmcBody.timeline.segments[0].loras[0];
  out.loras = { named: names().map((n) => n.text.trim()) };
  // The name is the mute, and it is the same click back.
  click(names()[0]);
  out.loras.muted = entry().enabled;
  out.loras.stillThere = {
    count: creator.mmcBody.timeline.segments[0].loras.length,
    strength: entry().strength,
    triggers: (entry().triggers ?? []).length,
  };
  // ...and the run is told: a muted LoRA is off the checkpoint and its trigger
  // words are off the front of the prompt.
  out.loras.active = S.activeLoras(creator.mmcBody.timeline.segments[0]).length;
  out.loras.triggers = S.promptTriggers(creator.mmcBody.timeline.segments[0]).length;
  out.loras.serialized = (JSON.parse(creator.mmcBody.read()).segments[0].loras ?? [])[0]?.enabled;
  click(names()[0]);
  out.loras.backOn = entry().enabled;

  // The strip, where it belongs to the piece and was drawn nowhere.
  const strip = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "the piece", assets: [], loras: stack,
    segments: [{ prompt: "shot 1", assets: [], loras: [], duration_s: 5 },
               { prompt: "shot 2", assets: [], loras: [], duration_s: 5 }],
  }));
  await ext.nodeCreated(strip);
  const { openTimeline: openStrip } = await import("./web/creator/timeline.js");
  openStrip({ timeline: strip.mmcBody.timeline, onCommit: () => strip.mmcBody.commit() });
  await new Promise((done) => setTimeout(done, 0));
  const sheet = document.body.children.at(-1);
  // Nothing selected: the inspector is the piece, and its Look row is the stack.
  out.loras.onStrip = all(sheet, "mmc-reel-lora").map((n) => n.children[0].text.trim());
  click(all(sheet, "mmc-reel-lora")[1]);
  out.loras.stripMuted = strip.mmcBody.timeline.loras[1].enabled;
  // The pill over the chips counts what is in the run, so it moves with them.
  out.loras.stripActive = S.activeGlobalLoras(strip.mmcBody.timeline).length;

  // The swap: a different file in the same slot, keeping what the slot is for.
  const piece = { loras: [{ name: "a.safetensors", strength: 0.8, modes: ["fl2va"], enabled: false },
                          { name: "b.safetensors", strength: 1, modes: ["fl2va", "ref2va"] }] };
  S.replaceLora(piece, "a.safetensors", "c.safetensors", ["trig"], 0.55);
  out.loras.swapped = {
    order: piece.loras.map((l) => l.name),
    strength: piece.loras[0].strength,
    modes: piece.loras[0].modes,
    muted: piece.loras[0].enabled,
    triggers: piece.loras[0].triggers,
  };
  // Onto a file already in the stack: the same LoRA cannot be patched twice, so
  // the old slot goes rather than the stack holding it under two names.
  S.replaceLora(piece, "c.safetensors", "b.safetensors");
  out.loras.swappedOntoTwin = piece.loras.map((l) => l.name);
} catch (error) {
  out.errors.push(`loras: ${error.message}`);
}

// A pin does not hold a lone shot on the strip.
//
// The strip window settles the family's pins onto the piece's stack, and a
// piece LoRA is what makes the node wear the strip. So opening the timeline
// once on a shot with a pinned LoRA left no way back to the shot.
try {
  const { loadLoraPrefs, saveLoraPrefs } = await import("./web/creator/api.js");
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const click = (node) => node?.listeners?.click?.[0]?.();
  const settled = async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 0)); };
  const prefs = await loadLoraPrefs();
  const PIN = "styles/pinned.safetensors";
  const pin = { name: PIN, strength: 0.8 };
  saveLoraPrefs({ ...prefs, wears: { h3: [pin] } });
  const blob = (over = {}) => JSON.stringify({
    version: 2, prompt: "", assets: [], loras: [],
    segments: [{ prompt: "a lighthouse", assets: [], loras: [], duration_s: 5 }], ...over });
  const names = (list) => (list ?? []).map((entry) => entry.name);
  const face = (node) => ({ wears: node.mmcBody.editor ? "shot" : "strip",
                            piece: names(node.mmcBody.timeline.loras),
                            shot: names(node.mmcBody.timeline.segments[0]?.loras) });

  // Saved while stuck: the pin is on the piece in the blob.
  const stuck = fakeNode("MiniMaxH3Creator", "creator_data", blob({ loras: [pin] }));
  await ext.nodeCreated(stuck);
  await settled();
  out.pinnedShot = { stuck: face(stuck) };

  const node = fakeNode("MiniMaxH3Creator", "creator_data", blob());
  await ext.nodeCreated(node);
  await settled();
  const body = node.mmcBody;
  body.open();
  await settled();
  const reel = body.reel;
  out.pinnedShot.open = { reel: Boolean(reel), onPiece: names(body.timeline.loras), toggle: Boolean(body.pieceView()) };
  // Muted in the window: the shot's copy is the one that renders.
  const sheet = document.body.children.at(-1);
  click(all(sheet, "mmc-reel-lora")[0]);
  await settled();
  out.pinnedShot.muted = body.timeline.segments[0].loras.map((entry) => entry.enabled);
  click(all(sheet, "mmc-reel-lora")[0]);
  await settled();
  // Unpinned in the window.
  click(all(sheet, "mmc-reel-unpin")[0]);
  await settled();
  out.pinnedShot.unpinned = { record: names((await loadLoraPrefs()).wears.h3),
                              buttons: all(sheet, "mmc-reel-unpin").length };
  body.windowClosed(reel);
  await settled();
  out.pinnedShot.closed = face(node);
  out.pinnedShot.written = names(JSON.parse(body.read()).loras);

  // A LoRA put on the piece by hand still holds the strip.
  const held = fakeNode("MiniMaxH3Creator", "creator_data", blob({ loras: [{ name: "own.safetensors", strength: 1 }] }));
  await ext.nodeCreated(held);
  await settled();
  out.pinnedShot.held = face(held).wears;
  saveLoraPrefs({ ...(await loadLoraPrefs()), wears: {} });
} catch (error) {
  out.errors.push(`pinned shot: ${error.message} ${error.stack}`);
}

// Two controls that write through somebody else's callback, and were dead.
//
// The render toggle wrote merge flags, which are statements about the seam in
// front of a card — so on a strip of one card, where there is no seam, it wrote
// nothing and the control did not move. The route badge in the shot window
// writes through the *node's* editor, which re-rendered the face and left the
// window drawing the answer from before the click.
try {
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const click = (node) => node?.listeners?.click?.[0]?.();

  // The route badge, clicked in the window rather than on the face.
  const creator = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 1, prompt: "a lighthouse", assets: [], loras: [],
  }));
  await ext.nodeCreated(creator);
  click(all(creator.mmcBody.root, "mmc-expand")[0]);
  const sheet = document.body.children.at(-1);
  const badge = () => all(sheet, "mmc-mode")[0];
  const before = badge()?.text;
  click(badge());
  out.controls = {
    route: creator.mmcBody.timeline.models.route,
    // The window has to redraw itself: the click landed on the node's editor.
    badgeMoved: badge()?.text !== before,
  };
} catch (error) {
  out.errors.push(`live controls: ${error.message}`);
}

// One window, opened from two places.
//
// A shot's body over a shot's state is the same thing whether the shot is a
// card on a strip or the node's own — and for a while it was two windows, built
// and sized separately, so the one the face opened drifted: full-bleed, an
// uncapped prompt box, a body centred in a column of its own. Both go through
// `openEditorSheet` now, and this is what says so.
try {
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const click = (node) => node?.listeners?.click?.[0]?.();
  const sheetClass = () => String(all(document.body.children.at(-1), "mmc-modal")[0]?.className ?? "");

  const creator = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 1, prompt: "a lighthouse", assets: [], loras: [],
  }));
  await ext.nodeCreated(creator);
  click(all(creator.mmcBody.root, "mmc-expand")[0]);
  const fromFace = sheetClass();

  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", JSON.stringify({
    version: 2, segments: [{ prompt: "shot 1", duration_s: 5, assets: [], loras: [] }],
  }));
  await ext.nodeCreated(node);
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline: node.mmcBody.timeline, onCommit: () => node.mmcBody.commit() });
  await new Promise((done) => setTimeout(done, 0));
  all(document.body.children.at(-1), "mmc-reel-card")[0]?.listeners?.dblclick?.[0]?.();
  const fromCard = sheetClass();

  out.window = {
    fromFace, fromCard,
    same: !!fromFace && fromFace === fromCard,
    // ...and it is the shot's body in there, not a bare box.
    body: all(document.body.children.at(-1), "mmc-prompt").length === 1,
  };
} catch (error) {
  out.errors.push(`editor window: ${error.message}`);
}

// A piece that *opens* on supplied footage.
//
// The strip has to hold a card, so a new node starts as one empty shot — which
// is what used to make the first card of every piece a generation. The card is
// a placeholder now (`state.blankSegment`) and a clip cut into a strip that is
// still nothing but that card takes its place, so both renders have to survive
// a clip at index 0: no pass in front of it to inherit from, and no seam.
try {
  const firstBlob = JSON.stringify({
    version: 2, render: "chained", prompt: "", aspect: "16:9", short_edge: 768,
    segments: [
      { kind: "clip", filename: "footage/opening.mp4", duration_s: 8,
        width: 1920, height: 1080 },
      { prompt: "shot 2", duration_s: 5, assets: [], loras: [], continue: true },
    ],
  });
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", firstBlob);
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline: body.timeline, onCommit: () => body.commit() });
  await new Promise((done) => setTimeout(done, 0));
  out.clipFirst = {
    mounted: !!node.dom,
    modal: document.body.children.at(-1).text,
  };
} catch (error) {
  out.errors.push(`clip first: ${error.message}`);
}

// The global prompt is the same rich box a segment's is, so a pool handle
// written into it is a chip rather than grey text — that is the whole reason
// it stopped being a textarea, and a chip is what says "@" works here.
try {
  const poolBlob = JSON.stringify({
    version: 2, render: "chained", prompt: "@ref-1 walks the corridor",
    aspect: "16:9", short_edge: 768,
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "sheet.png" }],
    segments: [{ prompt: "shot 1", duration_s: 5, assets: [], loras: [] }],
  });
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", poolBlob);
  await ext.nodeCreated(node);
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline: node.mmcBody.timeline, onCommit: () => {} });
  await new Promise((done) => setTimeout(done, 0));
  const modal = document.body.children.at(-1);
  const chips = [];
  const walk = (element) => {
    if (element.dataset?.handle) chips.push(element.dataset.handle);
    (element.children ?? []).forEach(walk);
  };
  walk(modal);
  out.globalPrompt = { chips, text: modal.text.includes("walks the corridor") };
} catch (error) {
  out.errors.push(`global prompt: ${error.message}`);
}

// The pre-stage swaps its whole body when the model pill changes, which is the
// one place a rebuild can leave the node blank.
try {
  const node = fakeNode("MiniMaxH3PreStage", "prestage_data", JSON.stringify({ arch: "minimax" }));
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  body.state.prompt = "a lighthouse";
  body.state.short_edge = 4096;
  body.setArch("krea2");
  const image = body.editor.constructor.name;
  // The edge is the arch's: MiniMax H3 Image's 4096 is past Krea's ceiling,
  // so arriving on Krea lands on Krea's default rather than its 2048 end.
  const kreaEdge = body.state.short_edge;
  body.setArch("minimax");
  out.switch = { image, back: body.editor.constructor.name,
                 promptKept: body.state.prompt === "a lighthouse",
                 edges: [kreaEdge, body.state.short_edge],
                 rendered: body.root.children.length > 0 };
} catch (error) {
  out.errors.push(`arch switch: ${error.message}`);
}

// The settings page: one page with an index down the side, every setting a
// row with its name, its buttons and the note for the pressed one. Read the
// rendered tree rather than a screenshot — what matters is that the groups
// exist, every row finds its default pressed, the folder fields carry the
// stored prefixes, and a press posts the key the server expects.
try {
  const { openSettings } = await import("./web/creator/settings.js");
  openSettings();
  await new Promise((done) => setTimeout(done, 0));
  const page = document.body.children.at(-1);
  const found = (root, cls) => {
    const hits = [];
    const walk = (node) => {
      if (String(node.className ?? "").split(" ").includes(cls)) hits.push(node);
      (node.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const rowOf = (key) => found(page, "mmc-set-row").find((row) => row.getAttribute("data-key") === key);
  // A row's buttons, as the word on each and whether it is pressed.
  const buttonsOf = (key) => found(rowOf(key), "mmc-set-seg-opt");
  const pressedOf = (key) => buttonsOf(key).map((b) => b.getAttribute("aria-pressed"));
  // The word alone: a button may carry the value beside it (crf 23, 112%).
  // A stepper row has no buttons to be pressed: its word is the value shown
  // between the two steps, and its list is the stop count it declares.
  const labelOf = (key) => buttonsOf(key).find((b) => b.getAttribute("aria-pressed") === "true")
    ?.children[0]?.textContent ?? found(rowOf(key), "mmc-set-step-val")[0]?.textContent;
  const stopsOf = (key) => buttonsOf(key).length
    || Number(found(rowOf(key), "mmc-set-stepper")[0]?.getAttribute("data-stops") ?? 0);
  const press = async (key, index) => {
    buttonsOf(key)[index].listeners.click[0]();
    await new Promise((done) => setTimeout(done, 0));
  };
  out.settings = {
    index: found(page, "mmc-set-ix").map((b) => b.text.trim()),
    groups: found(page, "mmc-set-group").map((g) => g.getAttribute("data-group")),
    quality: page.text.includes("crf 23"),
  };

  // The folders: commit a new renders prefix, the way the field does.
  const fields = found(page, "mmc-out-field");
  // The field is a token field, not an input: `%year%` is drawn as one tile
  // wearing the plain word, and the stored string is what the tiles and the
  // text between them spell. So it is read the way the page reads it and
  // written the way typing writes it — a text node, then the change the caret
  // leaving the field would fire.
  const spell = (node) => (node.childNodes ?? []).map((child) => (
    child.nodeType === 3 ? child.nodeValue
      : child.dataset?.token ?? spell(child))).join("");
  out.settings.fields = fields.map(spell);
  // Typing core's own spelling turns into the tile where it stands. Someone who
  // knows `%year%` should not have to unlearn it — and should not be left
  // holding eight loose characters either, which is the state this field exists
  // to make unreachable. Before the commit below, while these nodes are still
  // the ones on screen: `set` re-renders the page, and every field found above
  // is detached the moment it does.
  fields[1].replaceChildren(document.createTextNode("shoot/%year%/take"));
  fields[1].listeners.input[0]();
  out.settings.folderTyped = spell(fields[1]);
  out.settings.folderTiles = (fields[1].childNodes ?? [])
    .filter((node) => node.dataset?.token).map((node) => node.textContent);
  fields[0].replaceChildren(document.createTextNode("client/shoot-3/take"));
  fields[0].listeners.blur[0]();
  await new Promise((done) => setTimeout(done, 0));
  // Copied, not referenced: the presses below append to the same array.
  out.settings.posted = [...globalThis.__posted];

  // Nothing on the row wears a `%`: not the field, not the chips that write
  // into it. That spelling is core's and the stored value's, and putting it in
  // front of anyone is what made this field typeable into nonsense.
  out.settings.folderPercent = found(page, "mmc-set-dest").some((row) => row.text.includes("%"));

  // The way back to the shipped folder is only up on a row that has left it.
  // The page was rendered from the defaults, so H3 — edited above and posted —
  // is the one offering it; nothing else is.
  const resets = found(page, "mmc-set-dest").map((row) => found(row, "mmc-set-reset")[0]);
  out.settings.folderResets = resets.map((r) => r.style.display);
  globalThis.__posted.length = 0;
  resets[0].listeners.click[0]();
  await new Promise((done) => setTimeout(done, 0));
  out.settings.folderResetPosted = [...globalThis.__posted];

  // Every row, by the key it writes, with the pressed button's word. A fresh
  // settings file lands every one of them on a named button — a page that
  // opened on a value it does not offer would grow a Custom button, and the
  // word here would say so.
  const KEYS = ["video_crf", "seam_handoff", "motion_fix_abstain", "lora_loader",
                "latent_cache", "latent_cache_days", "latent_cache_gb", "advanced",
                "show_shift_pills", "autoplay_previews", "preview_max_px", "preview_quality",
                "text_scale", "theme", "surface_lift"];
  out.settings.pressed = Object.fromEntries(KEYS.map((key) => [key, labelOf(key)]));
  out.settings.stops = Object.fromEntries(KEYS.map((key) => [key, stopsOf(key)]));
  out.settings.leadInIdle = Boolean(rowOf("turbo_lead_in"));
  // The retention row is live: the ceiling ships at 8 GB, so there is a store
  // for it to age. It goes quiet only when the ceiling is Off.
  out.settings.daysDisabled = buttonsOf("latent_cache_days").every((b) => b.getAttribute("disabled") != null);

  // The advanced switch brings the turbo lead-in onto the page: it is an
  // advanced control, and while the switch is off its row is not there at all.
  await press("advanced", 1);
  out.settings.leadInShown = Boolean(rowOf("turbo_lead_in"));
  out.settings.leadInPressed = labelOf("turbo_lead_in");
  out.settings.advancedPosted = globalThis.__posted.at(-1);

  // The interface rows: each is a number or a class the stylesheet reads, so
  // for each one the press has to land in two places — on the server, and on
  // the document element. A setting stored and never drawn is the failure
  // being watched for.
  const packStyles = await import("./web/creator/styles.js");
  // The number in force reads under the name — 100% on a fresh file, and the
  // multiplier just chosen the moment it is pressed.
  const readingOf = (key) => found(rowOf(key), "mmc-set-hint")[0]?.textContent;
  out.settings.textReading = readingOf("text_scale");
  out.settings.liftReading = readingOf("surface_lift");
  await press("text_scale", 2);
  out.settings.textReadingAfter = readingOf("text_scale");
  out.settings.textPosted = globalThis.__posted.at(-1);
  out.settings.typeVar = document.documentElement.style["--mmc-type"];

  // Pinning the pack dark is a class rather than a property: what it turns on is
  // a block of tokens and the light-accent correction it has to turn off. It is
  // also two facts and not one — the preference *and* an open shell — so setting
  // it from this page must not by itself darken anything: the node faces behind
  // this page are part of nodes ComfyUI draws in its own palette.
  await press("theme", 1);
  out.settings.themePosted = globalThis.__posted.at(-1);
  out.settings.darkClassIdle = document.documentElement.classList.contains("mmc-force-dark");
  // With the shell up, the same preference does apply.
  packStyles.noteFullscreen(true);
  out.settings.darkClassOpen = document.documentElement.classList.contains("mmc-force-dark");
  packStyles.noteFullscreen(false);
  out.settings.darkClassShut = document.documentElement.classList.contains("mmc-force-dark");
  // And going back to following has to leave it off even with the shell up — a
  // pin that cannot be unpinned is worse than no pin.
  await press("theme", 0);
  packStyles.noteFullscreen(true);
  out.settings.followClass = document.documentElement.classList.contains("mmc-force-dark");
  packStyles.noteFullscreen(false);
  // Slate is the pin with a second class on it, under the same two facts.
  const themeClasses = () => ["mmc-force-dark", "mmc-slate"].map((name) => document.documentElement.classList.contains(name));
  await press("theme", 2);
  out.settings.slatePosted = globalThis.__posted.at(-1);
  out.settings.slateIdle = themeClasses();
  packStyles.noteFullscreen(true);
  out.settings.slateOpen = themeClasses();
  await press("theme", 1);
  out.settings.slateToDark = themeClasses();
  packStyles.noteFullscreen(false);
  await press("theme", 0);

  await press("surface_lift", 2);
  out.settings.liftPosted = globalThis.__posted.at(-1);
  out.settings.liftVar = document.documentElement.style["--mmc-lift"];

  // The inventory. It is a list before it is a set of buttons, so what is
  // checked is that it counts what is there: a row over an empty store is
  // inert, and a row over three saved shots offers to remove three. The count
  // is not taken until the page is read down to it — the index's press is one
  // way there.
  const presets = { version: 1, presets: [
    { id: "a", scope: "shot", name: "one", updated: 3 },
    { id: "b", scope: "shot", name: "two", updated: 2 },
    { id: "c", scope: "cast", name: "vera", updated: 1 },
  ] };
  localStorage.setItem("continuity-presets", JSON.stringify(presets));
  out.stored = { beforeCounting: found(page, "mmc-zone-held")[0]?.textContent };
  found(page, "mmc-set-ix").at(-1).listeners.click[0]();
  // Two turns: one for the render, one for the counts to land behind it.
  await new Promise((done) => setTimeout(done, 0));
  await new Promise((done) => setTimeout(done, 0));
  const zoneRows = () => found(page, "mmc-zone-row");
  const heldOf = (row) => found(row, "mmc-zone-held")[0]?.textContent ?? "";
  const pressOf = (row) => found(row, "mmc-zone-go")[0];
  Object.assign(out.stored, {
    rows: zoneRows().length,
    held: zoneRows().map(heldOf),
    empty: zoneRows().map((row) => row.getAttribute("data-empty")),
  });

  // Arming and firing the Shots row. The first press only asks; the second is
  // what removes, and afterwards the row has to say so on its own rather than
  // still offering two.
  const shots = zoneRows()[1];
  pressOf(shots).listeners.click[0]();
  out.stored.armedLabel = pressOf(zoneRows()[1]).textContent;
  pressOf(zoneRows()[1]).listeners.click[0]();
  for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 0));
  out.stored.afterHeld = zoneRows().map(heldOf);
  out.stored.afterStored = JSON.parse(localStorage.getItem("continuity-presets")).presets
    .map((row) => row.id);
} catch (error) {
  out.errors.push(`settings page: ${error.message}`);
}

// ---- the face rule ---------------------------------------------------------
//
// The face is the smallest one that can show everything this piece has set. One
// segment is not enough on its own: a global prompt, a reference pool, LoRAs
// patched onto every shot and the two audio fields all live at piece level and
// none of them has anywhere to go on a one-shot face. A face that cannot draw a
// field it still queues is a trap, so any of them takes the strip instead.
//
// Every case here is one segment. What changes is only what else is set.
try {
  const has = (root, cls) => {
    let hit = false;
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hit = true;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  const shot = { prompt: "a lighthouse", assets: [], loras: [], duration_s: 6 };
  const faceOf = async (extra) => {
    const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
      version: 2, models: {}, segments: [{ ...shot }], ...extra,
    }));
    await ext.nodeCreated(node);
    return {
      wears: node.mmcBody.editor ? "shot" : "strip",
      // The pill that grows the piece a shot — only ever on the one-shot face,
      // because on a strip the way to another card is the strip.
      grow: has(node.mmcBody.root, "mmc-grow-shot"),
    };
  };

  out.faces = {
    lone: await faceOf({}),
    globalPrompt: await faceOf({ prompt: "Dawn on the estuary" }),
    pool: await faceOf({ assets: [{ handle: "ref-1", kind: "image",
                                    role: "reference", filename: "sheet.png" }] }),
    globalLoras: await faceOf({ loras: [{ name: "grain.safetensors", strength: 0.8 }] }),
    soundscape: await faceOf({ soundscape: "wind over water" }),
    music: await faceOf({ music: "a slow piano" }),
    twoShots: await faceOf({ segments: [{ ...shot }, { ...shot }] }),
    // A piece of one supplied clip has no generation to put on a face at all.
    oneClip: await faceOf({ segments: [{ kind: "clip", filename: "b-roll.mp4",
                                         duration_s: 4 }] }),
    // A v1 blob is a lone shot, which is the whole point of lifting one.
    legacy: await (async () => {
      const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
        version: 1, prompt: "a lighthouse", assets: [], loras: [], duration_s: 6,
      }));
      await ext.nodeCreated(node);
      return { wears: node.mmcBody.editor ? "shot" : "strip",
               grow: has(node.mmcBody.root, "mmc-grow-shot") };
    })(),
  };

  // ---- the panel is the writing area ----
  //
  // A contenteditable is only clickable where its box is, and its box is the
  // text's slot rather than the panel around it — so the panel's padding and
  // the gaps between its rows looked like somewhere to write and were not.
  // Clicking one of them now puts the caret at the end. Controls and the pill
  // row keep their own clicks.
  {
    const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
      version: 2, models: {}, segments: [{ ...shot }],
    }));
    await ext.nodeCreated(node);
    const first = (root, cls) => {
      let hit = null;
      const walk = (n) => {
        if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
        (n.children ?? []).forEach(walk);
      };
      walk(root);
      return hit;
    };
    const box = first(node.mmcBody.root, "mmc-prompt");
    const panel = first(node.mmcBody.root, "mmc-panel");
    const down = (target) => {
      document.activeElement = null;
      target.listeners?.pointerdown?.forEach((fn) => fn({
        target, preventDefault() {}, stopPropagation() {},
      }));
      // Dispatched on the panel too, the way a real bubble would reach it.
      if (target !== panel) {
        panel.listeners?.pointerdown?.forEach((fn) => fn({
          target, preventDefault() {}, stopPropagation() {},
        }));
      }
      return document.activeElement === box;
    };
    out.claim = {
      panelItself: down(panel),
      // The pill row is a region of the panel that is not the writing area.
      pills: down(first(node.mmcBody.root, "mmc-pills")),
      // ...and so is anything that answers a click for itself.
      aButton: down(first(node.mmcBody.root, "mmc-pill")),
    };
  }

  // ---- the piece-view toggle ----
  //
  // A piece holds things a shot does not — the standing prompt, the reference
  // pool, the LoRAs on every shot — and while it has one shot none of them has
  // anywhere to be shown. Without a way to the strip face they would not be
  // reachable at all: you would need a second shot before you could set the
  // standing prompt the second shot is for.
  const pieced = (pinned, segments) => {
    const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
      version: 2, models: {}, segments,
    }));
    node.properties = pinned ? { mmc_face_piece: true } : {};
    return node;
  };
  const find = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };

  const off = pieced(false, [{ ...shot }]);
  await ext.nodeCreated(off);
  const on = pieced(true, [{ ...shot }]);
  await ext.nodeCreated(on);
  const many = pieced(false, [{ ...shot }, { ...shot }]);
  await ext.nodeCreated(many);

  // Clicking it on the shot face pins the piece view; the pin is a node
  // property rather than anything in the blob, which the render never reads.
  const blobBefore = off.widgets.find((w) => w.name === "creator_data").value;
  find(off.mmcBody.root, "mmc-piece-toggle")?.listeners?.click?.[0]?.();
  out.pieceView = {
    shotFaceOffers: !!find(off.mmcBody.root, "mmc-piece-toggle"),
    pinnedWears: on.mmcBody.editor ? "shot" : "strip",
    stripFaceOffersWayBack: !!find(on.mmcBody.root, "mmc-piece-toggle"),
    // Nothing to go back to once there are two shots, so no control claiming so.
    manyShotsHideIt: !find(many.mmcBody.root, "mmc-piece-toggle"),
    clickPinned: off.properties.mmc_face_piece === true,
    clickSwitchedFace: off.mmcBody.editor ? "shot" : "strip",
    blobUntouched: off.widgets.find((w) => w.name === "creator_data").value === blobBefore,
    // ...and clicking it again comes back, leaving the property as it found it.
    backAgain: (() => {
      find(on.mmcBody.root, "mmc-piece-toggle")?.listeners?.click?.[0]?.();
      return { wears: on.mmcBody.editor ? "shot" : "strip",
               pinGone: !("mmc_face_piece" in on.properties) };
    })(),
  };

  // ---- and growing one into a strip ----
  //
  // The face must not mutate behind the user: the shot they wrote becomes card
  // 1, a new card 2 opens for writing, and the window is what narrates it.
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, models: {}, segments: [{ ...shot }],
  }));
  await ext.nodeCreated(node);
  const before = document.body.children.length;
  const grow = (() => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes("mmc-grow-shot")) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(node.mmcBody.root);
    return hit;
  })();
  grow?.listeners?.click?.[0]?.();
  await new Promise((done) => setTimeout(done, 0));
  out.grew = {
    cards: node.mmcBody.timeline.segments.length,
    // The shot that was on the face is card 1, untouched. Promoting its text to
    // the piece's standing prompt would change what card 2 generates.
    firstKept: node.mmcBody.timeline.segments[0].prompt,
    piecePromptStillEmpty: !(node.mmcBody.timeline.prompt || "").trim(),
    // The new card opens the way appending to the strip already opens one.
    secondContinues: node.mmcBody.timeline.segments[1].continue === true,
    // The strip arrived, rather than the face quietly becoming a summary.
    windowOpened: document.body.children.length > before,
    // ...and the face has changed by the time it is closed.
    faceNow: node.mmcBody.editor ? "shot" : "strip",
  };
} catch (error) {
  out.errors.push(`face rule: ${error.message}`);
}

// ---- the way into the fullscreen shell --------------------------------------
//
// The shell has always had a command and a keybinding, and the setting in
// ComfyUI's own page decides what a *new* node opens as — none of which is a
// door you can see. Both faces grow one, and the node's menu carries a third.
try {
  const shot = { prompt: "a lighthouse", assets: [], loras: [], duration_s: 6 };
  const face = (segments) => {
    const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
      version: 2, models: {}, segments,
    }));
    return node;
  };
  const hunt = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  const one = face([{ ...shot }]);
  await ext.nodeCreated(one);
  const strip = face([{ ...shot }, { ...shot }]);
  await ext.nodeCreated(strip);
  // The window over a card is not a node face and has no node to draw over.
  const card = new (await import("./web/creator/editor.js")).CreatorEditor({
    state: { ...shot }, onCommit: () => {},
  });
  // The menu entry is installed on the node *type*, not on an instance, so it
  // is registered the way ComfyUI registers it and then called off the
  // prototype with a node as `this`.
  const nodeType = { prototype: {} };
  ext.beforeRegisterNodeDef?.(nodeType, { name: "MiniMaxH3Creator" });
  const menu = [];
  nodeType.prototype.getExtraMenuOptions?.call(one, null, menu);
  out.fsDoor = {
    onShot: !!hunt(one.mmcBody.root, "mmc-tool-expand"),
    onStrip: !!hunt(strip.mmcBody.root, "mmc-fs-enter"),
    notInACard: !hunt(card.root, "mmc-tool-expand"),
    inTheMenu: menu.some((entry) => String(entry.content).toLowerCase().includes("fullscreen")),
  };
} catch (error) {
  out.errors.push(`fullscreen door: ${error.message}`);
}

// ---- the cast shelf, folded and unfolded ------------------------------------
//
// One shelf, every view. It used to be hidden outright in the simple
// fullscreen view and summoned by a press on a name, with a chevron to send it
// away again — and a member whose chip was deleted (#52 keeps them) sat in
// the piece with nothing on screen to say so. Then it came up whenever there
// was a cast, which on a face with four people was four rows of shelf between
// the rail and the sentence. Now every view starts it folded, the Cast tool's
// count turns amber when somebody is not in the sentence, a press on a name
// brings it up on them, and nothing takes it away but the rail's own tool.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, models: {},
    subjects: [{ handle: "vera", takes: "person", from: [] }],
    segments: [{ prompt: "@vera waits", assets: [], loras: [], duration_s: 6 }],
  }));
  await ext.nodeCreated(node);
  const editor = node.mmcBody.editor;
  const rows = () => (editor.castHost.children ?? []).length;
  const shut = () => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes("mmc-cast-shut")) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(editor.castHost);
    return hit;
  };
  // Folded, with somebody cast, on the canvas as everywhere.
  const faceRows = rows();
  const countLook = () => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes("mmc-tool-count")) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(editor.root);
    return String(hit?.className ?? "").split(" ").includes("look");
  };
  // She is in the sentence, so the count is plain; take her out and it says so.
  const plain = countLook();
  editor.state.prompt = "somebody waits";
  editor.render();
  const look = countLook();
  editor.state.prompt = "@vera waits";
  editor.render();
  editor.openCastMember("vera");
  const opened = { rows: rows(), onThem: editor.castShelf?.opened?.handle === "vera",
                   hasShut: !!shut() };
  // Their chevron shuts the card and leaves the shelf: it is a shelf, not a
  // summons.
  shut()?.listeners?.click?.[0]?.();
  await new Promise((done) => setTimeout(done, 0));
  const afterShut = { rows: rows(), open: editor.castShelf?.opened ?? null };
  // A name nobody answers to leaves the shelf exactly as it was.
  editor.castOpen = false;
  editor.render();
  editor.openCastMember("nobody");
  const strangerIgnored = rows() === 0 && editor.castOpen === false;
  // The tool is the way back up and back down.
  editor.toggleCast();
  const toggledUp = rows();
  editor.toggleCast();
  const toggledDown = rows();
  out.castFold = { faceRows, plain, look, opened, afterShut, strangerIgnored,
                   toggledUp, toggledDown };
} catch (error) {
  out.errors.push(`cast fold: ${error.stack}`);
}

// ---- a card in the Timeline window carries the cast's shelf itself (#124) ---
//
// The card is a sheet over the window, so the window's shelf is behind it. A
// card that drew none, with a member's files kept off its reference row, showed
// nobody's picture and had no way to change one: #91, back as #124. So the card
// draws the piece's shelf and the Cast tool, built exactly as `timeline.edit`
// builds it, and a name pressed in it opens the member right there.
try {
  const findAll = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", JSON.stringify({
    version: 2, render: "chained", prompt: "", aspect: "16:9", short_edge: 768,
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "vera.png",
               ref_size: "max" }],
    subjects: [{ handle: "vera", takes: "person", from: ["ref-1"] }],
    segments: [{ prompt: "@vera waits", duration_s: 5, assets: [], loras: [] },
               { prompt: "@vera leaves", duration_s: 5, assets: [], loras: [] }],
  }));
  await ext.nodeCreated(node);
  const timeline = node.mmcBody.timeline;
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline, onCommit: () => node.mmcBody.commit() });
  await new Promise((done) => setTimeout(done, 0));
  findAll(document.body.children.at(-1), "mmc-reel-card")[1].listeners.dblclick[0]();
  const sheet = document.body.children.at(-1);
  const castHost = () => findAll(sheet, "mmc-cast-host")[0];
  const tiles = () => findAll(castHost() ?? sheet, "mmc-cast-ref").map((t) => t.dataset.handle);
  const tool = findAll(sheet, "mmc-tool-cast")[0] ?? null;
  const folded = (castHost()?.children ?? []).length;
  const box = findAll(sheet, "mmc-prompt")[0];
  box.listeners?.click?.forEach((fn) => fn({
    target: box.querySelectorAll('.mmc-ref-cast[data-handle="vera"]')[0],
    preventDefault() {}, stopPropagation() {},
  }));
  const opened = findAll(castHost() ?? sheet, "mmc-cast-card")
    .filter((c) => String(c.className).split(" ").includes("open"))
    .map((c) => findAll(c, "mmc-cast-name")[0]?.attrs?.value ?? null);
  out.castCard = {
    tool: !!tool, toolCount: tool?.text?.includes("1") ?? false,
    folded, opened, tiles: tiles(),
  };
} catch (error) {
  out.errors.push(`cast card: ${error.stack}`);
}

// ---- ...and the fold survives the editor being rebuilt under the shell ------
//
// The face's editor is rebuilt whenever the segment object under it changes —
// a preset carrying a strip, Clear, a re-read of the blob. The view used to
// stamp a folded default onto each one; folded is the default everywhere now,
// and this keeps the replacement honest about it.
try {
  const fs = await import("./web/creator/fullscreen.js");
  globalThis.localStorage = { getItem: (k) => (k === "mmc.fullscreen.view" ? "simple" : null),
                              setItem() {}, removeItem() {} };
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, models: {},
    subjects: [{ handle: "vera", takes: "person", from: [] }],
    segments: [{ prompt: "@vera waits", assets: [], loras: [], duration_s: 6 }],
  }));
  await ext.nodeCreated(node);
  node.graph._nodes.push(node);
  app.graph = node.graph;
  fs.openFullscreen(node);
  const simple = String(document.body.children.at(-1)?.className ?? "").includes("simple");
  const foldedRows = (node.mmcBody.editor?.castHost.children ?? []).length;
  // The tool is still on the rail in this view, wearing the count.
  const rail = node.mmcBody.editor?.root;
  let tool = null;
  const walk = (n) => {
    if (!tool && String(n.className ?? "").split(" ").includes("mmc-tool-cast")) tool = n;
    (n.children ?? []).forEach(walk);
  };
  walk(rail);

  // What a preset apply carrying a strip does to the face.
  node.mmcBody.dropFaceEditor();
  node.mmcBody.render();
  const editor = node.mmcBody.editor;
  const rebuiltFolded = (editor.castHost.children ?? []).length;
  const box = editor.prompt.root;
  box.listeners?.click?.forEach((fn) => fn({
    target: box.querySelectorAll('.mmc-ref-cast[data-handle="vera"]')[0],
    preventDefault() {}, stopPropagation() {},
  }));
  out.castRebuilt = {
    simple, foldedRows, rebuiltFolded,
    toolOnRail: !!tool, toolCount: tool?.text?.includes("1") ?? false,
    pressedUp: (editor.castHost.children ?? []).length,
    onThem: editor.castShelf?.opened?.handle ?? null,
  };
  fs.close();
} catch (error) {
  out.errors.push(`cast rebuilt: ${error.stack}`);
}

// ---- and summoned by clicking the name, which is the gesture ----------------
//
// The block above drives `openCastMember` directly, on the grounds that the
// gesture is the box's business and the hand-off is what a body test can see.
// That left the gesture itself — the only part of this a person ever performs —
// covered by nothing, and it has been broken by unrelated work in the prompt box
// more than once: the chip stops carrying the class, or the hook stops being
// passed, or the handler is hung on an element the click never reaches, and
// every one of those looks exactly like a chip that does nothing.
//
// So this clicks it. The listener is delegated to the box, which is where a
// chip rebuilt on every keystroke has to be listened for, so the press is
// delivered the way the browser delivers it: to the box, with the chip as the
// target.
//
// A look is a cast member too — `presets.castIntoPiece` makes a style subject —
// so the same press opens it, and that is checked here rather than assumed.
try {
  const first = (root, sel) => root.querySelectorAll(sel)[0] ?? null;
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, models: {},
    subjects: [{ handle: "vera", takes: "person", description: "close-cropped hair" },
               { handle: "lego_brickfilm", takes: "style", description: "a brickfilm look" }],
    segments: [{ prompt: "@lego_brickfilm, @vera waits by @img-1",
                 assets: [{ handle: "img-1", kind: "image", filename: "a.png",
                            role: "reference" }],
                 loras: [], duration_s: 6 }],
  }));
  await ext.nodeCreated(node);
  const editor = node.mmcBody.editor;
  const box = editor.prompt.root;
  const press = (handle) => {
    const chip = first(box, `.mmc-ref-cast[data-handle="${handle}"]`);
    if (!chip) return false;
    box.listeners?.click?.forEach((fn) => fn({
      target: chip, preventDefault() {}, stopPropagation() {},
    }));
    return true;
  };
  // What the browser would do with the press if nobody stopped it: select the
  // whole chip and leave the name sitting in a blue block until you click
  // elsewhere. Cancelled at mousedown, which is where the selection is made.
  const held = (root, sel) => root.querySelectorAll(sel)[0] ?? null;
  const cancelled = (node) => {
    let stopped = false;
    box.listeners?.mousedown?.forEach((fn) => fn({
      target: node, preventDefault() { stopped = true; }, stopPropagation() {},
    }));
    return stopped;
  };
  const chips = box.querySelectorAll(".mmc-ref").length;
  // The other way this gesture dies, and the one no click can catch: the body
  // is rebuilt on a render, so the chip the press started on is detached before
  // the browser can finish the click on it. A face editor kept across renders is
  // what makes a chip pressable at all.
  const beforeEditor = editor;
  const beforeChip = first(box, `.mmc-ref-cast[data-handle="vera"]`);
  node.mmcBody.render();
  node.mmcBody.render();
  const stable = {
    editorKept: node.mmcBody.editor === beforeEditor,
    boxKept: node.mmcBody.editor?.prompt?.root === box,
    chipKept: first(box, `.mmc-ref-cast[data-handle="vera"]`) === beforeChip,
  };
  out.castClick = {
    ...stable,
    // Three chips: two names and a file, and only the names are somebody.
    chips,
    cast: box.querySelectorAll(".mmc-ref-cast").length,
    // The affordance: without it the chip is a pointer nobody grows.
    castable: String(box.className).split(" ").includes("mmc-prompt-castable"),
    pressedPerson: press("vera"),
    onPerson: editor.castShelf?.opened?.handle ?? null,
    pressedStyle: press("lego_brickfilm"),
    onStyle: editor.castShelf?.opened?.handle ?? null,
  };
  out.castClick.noSelectOnName =
    cancelled(held(box, `.mmc-ref-cast[data-handle="vera"]`));
  // ...and a file's chip is not a control, so it goes on selecting the way any
  // other part of the sentence does.
  out.castClick.fileStillSelects =
    !cancelled(held(box, `.mmc-ref[data-handle="img-1"]`));
  // The press is its own undo: the same name again shuts the card it opened.
  press("lego_brickfilm");
  out.castClick.shutAgain = editor.castShelf?.opened ?? null;
  // ...and a third press opens them once more, rather than latching shut.
  press("lego_brickfilm");
  out.castClick.reopened = editor.castShelf?.opened?.handle ?? null;
} catch (error) {
  out.errors.push(`cast click: ${error.stack}`);
}

// ---- a popover outlives the row that opened it ------------------------------
//
// Rows that commit — the face pass's on/off, the two-pass section's — re-render
// the node underneath the open popover, so the button that was clicked is
// replaced by an identical one. The popover then grows (the face pass's knobs
// appear), its ResizeObserver re-places it, and if that measures the *old*
// button it measures nothing and the popover lands in the top-left corner.
try {
  const dom = await import("./web/creator/dom.js");
  const row = dom.el("div");
  const anchor = dom.el("button", { text: "faces off" });
  row.appendChild(anchor);
  document.body.appendChild(row);
  // Measured only while it is in the document — a detached element really does
  // report all zeros, and that is the whole of what goes wrong here.
  anchor.getBoundingClientRect = () => (anchor.isConnected
    ? { top: 700, left: 420, width: 60, height: 24, bottom: 724, right: 480 }
    : { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 });
  const pop = dom.el("div");
  document.body.appendChild(pop);
  dom.placeNear(pop, anchor);
  const placed = { left: pop.style.left, top: pop.style.top };
  // What committing does: the row is redrawn and the old button is detached.
  row.replaceChildren(dom.el("button", { text: "faces" }));
  globalThis.__observers.forEach((observer) => observer.fire());
  out.placement = { placed, after: { left: pop.style.left, top: pop.style.top },
                    anchorGone: anchor.isConnected === false };
} catch (error) {
  out.errors.push(`placement: ${error.message}`);
}

// ---- the way back into the pre-stage ----------------------------------------
//
// Three of the chips on a finished still send it *on*, to the shot. The fourth
// is the loop: the render you are looking at, back into this node as the next
// one's subject. On an edit family that means the first picture slot, replaced
// and keeping its handle so a prompt citing `@ref-1` still cites what is in
// front of it.
//
// The door the ControlNet bench knocks on is checked in the same breath, and
// for a related reason: it looks for `takeGuide` on `mmcBody`, which is a
// `PreStageBody`, and a method that only existed on the editor inside it was a
// button that silently never drew.
try {
  const node = fakeNode("MiniMaxH3PreStage", "prestage_data", JSON.stringify({
    arch: "qwenedit", prompt: "the coat is red now",
    refs: [{ handle: "ref-1", filename: "her.png" }],
  }));
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const saved = { filename: "QwenEdit_00001_.png", subfolder: "continuity/stills/qwenedit" };
  const press = (node) => node?.listeners?.click?.[0]?.();
  const chips = body.renderResultChips(saved);
  press(chips[0]);
  out.takeBack = {
    // Drawn first and drawn at all: this node has no peer, and the three chips
    // that need one are the ones that are missing.
    labels: chips.map((c) => c.getAttribute("aria-label")),
    door: typeof body.takeGuide === "function",
    slots: body.state.refs.length,
    handle: body.state.refs[0].handle,
    filename: body.state.refs[0].filename,
  };
  // ...and on weights known to drop an attached picture, the same chip is the
  // init image instead: the one way to carry on from the render there.
  const drawn = fakeNode("MiniMaxH3PreStage", "prestage_data",
                         JSON.stringify({ arch: "ideogram4", prompt: "p" }));
  await ext.nodeCreated(drawn);
  press(drawn.mmcBody.renderResultChips(saved)[0]);
  out.takeBack.drawn = {
    label: drawn.mmcBody.renderResultChips(saved)[0].getAttribute("aria-label"),
    init: drawn.mmcBody.state.init?.filename ?? null,
    refs: drawn.mmcBody.state.refs.length,
  };
} catch (error) {
  out.errors.push(`takeBack: ${error.stack}`);
}

// ---- the contact sheet's arithmetic ------------------------------------------
//
// Two pure functions, and both of them are only ever seen as a picture: a sheet
// laid a pixel wrong is a sheet whose ninth tile is a sliver of the eighth, and
// nothing on screen says so until the split comes back wrong. So the geometry
// is checked here rather than by looking at it.
try {
  const contact = await import("./web/creator/contact.js");
  const sheet = contact.sheetSize(16 / 9, 3, 3);
  out.contact = {
    // Whole tiles: `cols * tile` *is* the sheet, which is what makes the cut
    // on the way back out the same arithmetic as the lay on the way in.
    exact: sheet.width === sheet.tileWidth * 3 && sheet.height === sheet.tileHeight * 3,
    // Inside the pre-stage's own canvas envelope, because the sheet is about
    // to be a pre-stage canvas.
    capped: Math.max(sheet.width, sheet.height) <= 2048 && sheet.width * sheet.height <= 2048 * 2048,
    portrait: contact.sheetSize(9 / 16, 2, 2).height > contact.sheetSize(9 / 16, 2, 2).width,
  };
  // A width that does not divide by three, which is what a /16 render canvas
  // routinely is: the tiles still have to meet and still have to reach the far
  // edge. Walked rather than spot-checked — a gap is a lost strip of frame.
  const W = 1024;
  const H = 592;
  const rects = Array.from({ length: 9 }, (_, i) => contact.tileRect(W, H, 3, 3, i));
  out.contact.tiles = {
    meetAcross: [0, 3, 6].every((first) =>
      rects[first].x === 0
      && rects[first].x + rects[first].width === rects[first + 1].x
      && rects[first + 1].x + rects[first + 1].width === rects[first + 2].x
      && rects[first + 2].x + rects[first + 2].width === W),
    meetDown: [0, 1, 2].every((top) =>
      rects[top].y === 0
      && rects[top].y + rects[top].height === rects[top + 3].y
      && rects[top + 3].y + rects[top + 3].height === rects[top + 6].y
      && rects[top + 6].y + rects[top + 6].height === H),
  };
} catch (error) {
  out.errors.push(`contact: ${error.stack}`);
}

// ---- the resolution popover opens on every finish it offers -----------------
//
// It threw and never appeared, for one afternoon, because the row offering the
// re-detail finish asked for the size of a backend the piece had not chosen —
// which is null everywhere except on the piece that already chose it. A popover
// that throws is a pill that does nothing, with nothing on screen to say why,
// so the check is the crude one: click it in each mode and see it land.
try {
  const dom = await import("./web/creator/dom.js");
  const opened = {};
  for (const mode of ["two_pass", "direct", "redetail"]) {
    const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
    await ext.nodeCreated(node);
    const editor = node.mmcBody.faceBody();
    // Past native, where the section has every row it can have.
    editor.piece.short_edge = 1088;
    editor.piece.upscale = mode;
    const anchor = dom.el("button");
    document.body.appendChild(anchor);
    editor.openResolution(anchor);
    const pop = document.body.children.at(-1);
    opened[mode] = {
      appeared: String(pop?.className ?? "").includes("mmc-slider"),
      rows: (pop?.querySelectorAll(".mmc-opt") ?? []).length,
    };
  }
  out.resolutionPopover = opened;
} catch (error) {
  out.errors.push(`resolutionPopover: ${error.message}`);
}

// ---- the seed does not move on its own, and the last one is reachable -------
//
// A render here is minutes, and the seed widget is hidden — so the frontend's
// own "randomize" would roll the one variable being held still, invisibly. The
// node opens on "fixed" instead, and because a fixed seed is only half the
// answer, the row also offers the seed the last queue actually ran on: the way
// back to a shot worth keeping once the number has moved on.
try {
  const first = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const seed = node.widgets.find((w) => w.name === "seed");
  const backButton = () => first(node.mmcBody.root, "mmc-seed-last");
  // A second fresh node, only for its seed: the number has to be this node's
  // and not the schema's, or every first render anyone makes is the same noise.
  const twin = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(twin);
  out.seed = {
    // Set at creation, over what the frontend handed us.
    control: seed.linkedWidgets[0].value,
    // Captured before the queue below moves it.
    fresh: seed.value,
    twin: twin.widgets.find((w) => w.name === "seed").value,
    // The button is there from the start — it is how anyone finds out the
    // feature exists — but nothing has been queued, so it is inert.
    beforeQueue: !!backButton(),
    beforeQueueOff: "disabled" in (backButton()?.attrs ?? {}),
  };

  // A queue goes out. What the server was asked to run is what gets remembered
  // — read off the serialized prompt, not off the widget, because the widget is
  // free to have moved on by then. Which is what happens next.
  globalThis.__prompt = { output: { "3": { inputs: { seed: 4242 } } } };
  app.graph = { _nodes: [node], setDirtyCanvas() {} };
  await app.queuePrompt();
  seed.value = 999;
  node.mmcBody.render();

  const back = backButton();
  out.seed.afterQueue = !("disabled" in (back?.attrs ?? {}));
  back?.listeners?.click?.[0]?.();
  out.seed.restored = seed.value;
  // ...and once the seed *is* that one, it goes inert again rather than
  // offering a click that would change nothing.
  out.seed.thenOff = "disabled" in (backButton()?.attrs ?? {});

  // #73: with the control mode on "after", the frontend rolls the widget inside
  // the queue call, once the prompt is serialized. The widget is hidden and the
  // pill is a snapshot taken at render — so unless the queue itself redraws the
  // row, the pill keeps showing the seed that was *sent*, one behind the node,
  // until something unrelated happens to redraw it.
  const pill = () => first(node.mmcBody.root, "mmc-seed-input");
  globalThis.__afterQueued = () => { seed.value = seed.value + 1; };
  globalThis.__prompt = { output: { "3": { inputs: { seed: seed.value } } } };
  await app.queuePrompt();
  globalThis.__afterQueued = null;
  out.seed.rolled = seed.value;
  out.seed.shown = pill()?.attrs?.value ?? pill()?.value;
} catch (error) {
  out.errors.push(`seed: ${error.message}`);
}

// The pool shelf reports where each piece reference is used, and it has to do
// it while the card that cites it is being written — the shelf was redrawn only
// by a full render of the modal, so a handle typed into a segment left the chip
// on "cited nowhere yet" for the whole of the edit that cited it. Reported in
// #12: from the outside that is the feature simply not working.
try {
  const findAll = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", JSON.stringify({
    version: 2, render: "chained", prompt: "", aspect: "16:9", short_edge: 768,
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "sheet.png" }],
    segments: [{ prompt: "shot 1", duration_s: 5, assets: [], loras: [] },
               { prompt: "shot 2", duration_s: 5, assets: [], loras: [] }],
  }));
  await ext.nodeCreated(node);
  const timeline = node.mmcBody.timeline;
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline, onCommit: () => node.mmcBody.commit() });
  await new Promise((done) => setTimeout(done, 0));
  const modal = document.body.children.at(-1);
  const textOf = (n) => [n.text ?? "", ...(n.children ?? []).map(textOf)].join(" ");
  // The reference, selected in the row above the script: its side says where it is used.
  const frame = () => findAll(modal, "mmc-reel-face").find((n) => String(n.className).includes("frame"));
  frame().listeners.click[0]();
  const shelf = () => textOf(findAll(modal, "mmc-reel-inspect")[0] ?? {});

  out.poolShelf = { idle: shelf().includes("not written into any shot yet") };

  // Open card 1 and write the citation into its box, the way a user does.
  findAll(modal, "mmc-reel-card")[0].listeners.dblclick[0]();
  const sheet = document.body.children.at(-1);
  const box = findAll(sheet, "mmc-prompt")[0];
  box.append(document.createTextNode(" @ref-1"));
  box.listeners.input.forEach((fn) => fn({ target: box }));

  out.poolShelf.wrote = timeline.segments[0].prompt;
  // The whole bug: this used to still say it was used nowhere.
  out.poolShelf.live = shelf().includes("in shot 1");
} catch (error) {
  out.errors.push(`pool shelf: ${error.message}`);
}

// ...and the one way that readout is true and still reads as broken: the same
// picture attached to a card in its own right. The piece copy is uncited, the
// card copy is doing the work, and "cited nowhere yet" said nothing about the
// reference plainly on screen in that card. Also #12.
try {
  const findAll = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", JSON.stringify({
    version: 2, render: "chained", prompt: "", aspect: "16:9", short_edge: 768,
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "sheet.png" }],
    segments: [{
      prompt: "shot 1 with @img-2", duration_s: 5, loras: [],
      assets: [{ handle: "img-2", kind: "image", role: "reference", filename: "sheet.png" }],
    }],
  }));
  await ext.nodeCreated(node);
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  openTimelineModal({ timeline: node.mmcBody.timeline, onCommit: () => {} });
  await new Promise((done) => setTimeout(done, 0));
  const modal = document.body.children.at(-1);
  const textOf = (n) => [n.text ?? "", ...(n.children ?? []).map(textOf)].join(" ");
  findAll(modal, "mmc-reel-face").find((n) => String(n.className).includes("frame")).listeners.click[0]();
  const shelf = textOf(findAll(modal, "mmc-reel-inspect")[0] ?? {});
  out.poolDouble = {
    says: shelf.includes("shot 1 (@img-2)"),
    notIdle: !shelf.includes("not written into any shot yet"),
  };
} catch (error) {
  out.errors.push(`pool double: ${error.message}`);
}

// A rewrite takes only what the reply carries. The two audio fields are typed
// in by hand as often as they are written, and a reply that skipped them used
// to blank them — deleting a line the user wrote, in a box they were looking
// at. The timeline has always taken them this way; this is the face agreeing.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "", models: {},
    segments: [{ prompt: "a lighthouse", assets: [], loras: [], duration_s: 6,
                 soundscape: "surf on shingle", music: "a low drone" }],
  }));
  await ext.nodeCreated(node);
  const shot = node.mmcBody.timeline.segments[0];
  node.mmcBody.faceEditor.refinePanel.apply(
    { soundscape: "", music: "", seen: "", problems: [] },
    { body: "A lighthouse at dusk." });
  out.audioKept = { soundscape: shot.soundscape, music: shot.music };
  // ...and a reply that *does* carry them still wins.
  node.mmcBody.faceEditor.refinePanel.apply(
    { soundscape: "wind over the lamp", music: "", seen: "", problems: [] },
    { body: "A lighthouse at dusk." });
  out.audioKept.written = shot.soundscape;
  out.audioKept.musicStill = shot.music;
} catch (error) {
  out.errors.push(`audio kept: ${error.message}`);
}

// The prompt box reads back whatever is actually in it.
//
// Its DOM is meant to be flat and everything the box does keeps it that way,
// but undo restores the engine's snapshot rather than ours and Ctrl+B is the
// browser's own command on a contenteditable. Reading the top level only made
// a wrapper the engine put there cost the line break it stands for and turned
// a chip inside it into its own label — silently, on a keystroke, straight
// into the state. Built here the way an engine builds it, not the way the box
// does.
try {
  const find = (root, cls) => {
    let hit = null;
    const walk = (n) => {
      if (!hit && String(n.className ?? "").split(" ").includes(cls)) hit = n;
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hit;
  };
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "", models: {},
    segments: [{
      prompt: "", duration_s: 6, loras: [],
      assets: [{ handle: "img-1", kind: "image", role: "reference", filename: "a.png" }],
    }],
  }));
  await ext.nodeCreated(node);
  const body = node.mmcBody;
  const box = find(body.root, "mmc-prompt");
  const chip = document.createElement("span");
  chip.setAttribute("data-handle", "img-1");
  chip.textContent = "@img-1";
  const wrapper = document.createElement("div");
  wrapper.append(document.createTextNode("second line about "), chip);
  box.replaceChildren(document.createTextNode("first line"), wrapper);
  box.listeners.input.forEach((fn) => fn({ target: box }));
  out.nested = { read: body.timeline.segments[0].prompt };

  // ...and a wrapper around the whole content is not a blank first line.
  const whole = document.createElement("div");
  whole.append(document.createTextNode("all of it"));
  box.replaceChildren(whole);
  box.listeners.input.forEach((fn) => fn({ target: box }));
  out.nested.wrapped = body.timeline.segments[0].prompt;
} catch (error) {
  out.errors.push(`nested: ${error.message}`);
}

// The cast, on the node's own face.
//
// The shelf used to live only in the Timeline window and to refuse to open at
// all until a reference had been attached — which put it out of reach of a
// text-only generation, where a name and a description are the whole of what
// keeps the same woman in shot 1 and in shot 9. It is on the rail now, on a
// node with nothing attached to it, and this is the path end to end: press the
// rail, name her, describe her, cite her, and read `subjects` back out of the
// blob the node writes.
try {
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const click = (node) => node?.listeners?.click?.[0]?.();
  const type = (field, value) => {
    field._value = value;
    field.listeners?.input?.forEach((fn) => fn({ target: { value } }));
  };

  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 1, prompt: "a bare loft at dusk", assets: [], loras: [],
  }));
  await ext.nodeCreated(node);
  const body = node.mmcBody;

  const railCast = () => all(body.root, "mmc-tool").find((b) => b.text.includes("Cast"));
  const beforePress = all(body.root, "mmc-cast-card").length;
  const shelfUp = () => all(body.root, "mmc-cast").length;
  const shelfBefore = shelfUp();
  click(railCast());
  const cards = () => all(body.root, "mmc-cast-card");
  // The rail is a switch and nothing else: the shelf comes up empty, and a
  // second press folds it again with nobody cast. Casting the first person is
  // the shelf's own empty-state button.
  const railOpened = { shelf: shelfUp(), cards: cards().length };
  click(railCast());
  const railFolded = { shelf: shelfUp(), cards: cards().length };
  click(railCast());
  click(all(body.root, "mmc-cast-empty")[0]);

  const name = all(body.root, "mmc-cast-name")[0];
  type(name, "anna");
  name.listeners?.blur?.forEach((fn) => fn());
  const desc = all(body.root, "mmc-cast-desc")[0];
  type(desc, "a woman in her thirties, close-cropped hair");
  desc.listeners?.blur?.forEach((fn) => fn());

  // Cast but never written into a prompt: the readout says so, and clicking it
  // is what fixes it.
  const idle = all(body.root, "mmc-cast-where-idle");
  click(idle[0]);

  // The shelf must not redraw itself while it holds the caret. Every keystroke
  // in a cast field is written straight through to the blob, and writing to the
  // blob is what redraws the node — so a shelf that rebuilt on demand would
  // rebuild the field under the caret between one letter and the next, and you
  // could type exactly one character before the focus went with it.
  const shelf = body.faceEditor.castShelf;
  const card = () => all(shelf.root, "mmc-cast-card")[0];
  const held = card();
  shelf.root.contains = () => true;          // ...as it would while typing
  globalThis.document.activeElement = all(shelf.root, "mmc-cast-name")[0];
  shelf.render();
  const survived = card() === held;
  globalThis.document.activeElement = null;
  shelf.root.contains = () => false;
  shelf.render();
  const rebuilt = card() !== held;

  const blob = JSON.parse(node.widgets.find((w) => w.name === "creator_data").value);
  out.cast = {
    onRail: !!railCast(),
    // Ungated: nothing is attached to this node at all.
    railEnabled: !railCast()?.attrs?.disabled,
    beforePress, shelfBefore, railOpened, railFolded,
    afterPress: cards().length,
    // The tool wears the head count once there is one.
    count: all(railCast(), "mmc-tool-count")[0]?.text ?? null,
    idleBefore: idle.length,
    idleAfter: all(body.root, "mmc-cast-where-idle").length,
    survived, rebuilt,
    prompt: body.timeline.segments[0].prompt,
    subjects: blob.subjects,
  };

  // Last, because it takes her away: casting somebody attaches files, so
  // removing them has to detach them. Here rather than in `test_cast_detach`
  // because the interesting half is this body's own host callback — the
  // `piece === state` branch, which reads its own texts with no timeline around
  // it and would throw if that branch were wrong.
  const shot = body.faceEditor;
  shot.state.assets.push(
    { handle: "img-1", kind: "image", role: "reference", filename: "anna.png" },
    { handle: "img-2", kind: "image", role: "reference", filename: "kept.png" });
  const anna = shot.piece.subjects[0];
  anna.from = ["img-1"];
  // A second file nobody is built out of, written into the prompt by hand: it
  // has to survive somebody else's departure.
  shot.state.prompt = `${shot.state.prompt} — @img-2 on the table`;
  shelf.remove(anna);
  out.cast.detached = {
    left: shot.state.assets.map((a) => a.handle),
    cast: shot.piece.subjects.length,
  };
} catch (error) {
  out.errors.push(`cast: ${error.stack}`);
}


// ---- the @ menu says who is already in the piece ----------------------------
//
// Somebody taken out of the roster is in the piece from then on: the roster
// stops offering them (`options` filters names the cast already holds), and
// they come back under the cast group instead. With the shelf folded, the
// menu row is the one place that says they are the same person and not in
// this sentence — deleting their chip keeps them (#52) — so the group is
// named for where they are and the row says whether the prompt writes them.
try {
  const findAll = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const node = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, models: {},
    subjects: [{ handle: "vera", takes: "person", from: [], description: "cropped hair" },
               { handle: "ben", takes: "person", from: [], description: "a tall man" }],
    segments: [{ prompt: "@vera waits", assets: [], loras: [], duration_s: 6 }],
  }));
  await ext.nodeCreated(node);
  const box = node.mmcBody.editor.prompt;
  await box.openMenu("", "@");
  await new Promise((done) => setTimeout(done, 0));
  const heads = findAll(box.menu, "mmc-mention-head").map((h) => h.text);
  const subs = Object.fromEntries(findAll(box.menu, "mmc-mention-row").map((row) => [
    findAll(row, "mmc-mention-handle")[0]?.text,
    findAll(row, "mmc-mention-sub")[0]?.text ?? "",
  ]));
  box.closeMenu();
  out.castMenu = { heads, subs };
} catch (error) {
  out.errors.push(`cast menu: ${error.stack}`);
}

// ---- a name is a door, in every box that draws one --------------------------
//
// The regression this exists for: `onCastChip` was wired on the Creator's face
// and nowhere else, so the Timeline window's standing prompt and a card's
// editor both drew cast chips that changed the cursor and did nothing. It was
// invisible from every other test — the chips render, the sentence queues, and
// only the click is dead.
try {
  const { openTimeline: openTimelineModal } = await import("./web/creator/timeline.js");
  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  // Read off the element rather than off the hook: the class is the pointer the
  // user is being promised, and a box that answers for the chip without wearing
  // it is the same dead click from the other side.
  const castable = (root) =>
    all(root, "mmc-prompt").map((box) => String(box.className).includes("mmc-prompt-castable"));

  const strip = fakeNode("MiniMaxH3Creator", "creator_data", JSON.stringify({
    version: 2, prompt: "@anna walks", models: {},
    assets: [{ handle: "ref-1", kind: "image", role: "reference", filename: "anna.png" }],
    subjects: [{ handle: "anna", from: ["ref-1"], takes: "person" }],
    segments: [{ prompt: "shot 1", assets: [], loras: [], duration_s: 5 },
               { prompt: "@anna at the door", assets: [], loras: [], duration_s: 5 }],
  }));
  await ext.nodeCreated(strip);

  const single = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(single);
  out.doors = { onTheFace: castable(single.mmcBody.root).join(",") };

  openTimelineModal({ timeline: strip.mmcBody.timeline,
                      onCommit: () => strip.mmcBody.commit() });
  await new Promise((done) => setTimeout(done, 0));
  const modal = document.body.children.at(-1);
  out.doors.inTheWindow = castable(modal).join(",");

  // ...and a card of the strip, which is where a cast is owned a level up. Its
  // editor used to look the piece's subjects up on the segment, find none, and
  // open nothing — while deleting a chip took nobody out of anything.
  const card = all(modal, "mmc-reel-card")[1] ?? all(modal, "mmc-reel-card")[0];
  card?.listeners?.dblclick?.[0]?.();
  await new Promise((done) => setTimeout(done, 0));
  const sheet = document.body.children.at(-1);
  out.doors.inACard = sheet === modal ? "no card opened" : castable(sheet).join(",");
} catch (error) {
  out.errors.push(`doors: ${error.stack}`);
}

// Clicking the name opens that member, and only that member — on a body with no
// node, where the shelf is not resident and has to arrive with the summons.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const box = editor.prompt;
  const anna = await box.hooks.castFromLibrary({
    handle: "anna", takes: "person",
    files: [{ slot: "from", filename: "anna/face.png", kind: "image" }],
  });
  // A style is a subject too — same shelf, same chip, same way out. This is the
  // shape `presetlib.castStill` puts in.
  const look = await box.hooks.castFromLibrary({
    handle: "claymation", takes: "style", description: "Claymation, fingerprint texture",
    files: [{ slot: "from", filename: "styles/clay.webp", kind: "image" }],
  });
  box.setValue(`@${look}, @${anna} at the door`);
  editor.state.prompt = box.getValue();

  box.hooks.onCastChip(look);
  out.summon = {
    opened: editor.castShelf?.opened?.handle ?? null,
    takes: editor.castShelf?.opened?.takes ?? null,
    // A name nobody answers to leaves the shelf exactly as it was, rather than
    // putting up an empty one.
    strangerLeavesItAlone: (() => {
      box.hooks.onCastChip("nobody");
      return editor.castShelf?.opened?.handle ?? null;
    })(),
  };

  // ...and deleting the style's chip leaves the style on the node, picture and
  // all — the same keeping a cast member gets, because it is the same thing.
  box.root.children.find((n) => n.dataset?.handle === look)?.remove();
  box.onEdit();
  out.summon.styleGone = (node.mmcBody.timeline.subjects ?? [])
    .map((s) => s.handle).join(",");
  out.summon.andItsPicture = (node.mmcBody.timeline.segments[0].assets ?? [])
    .map((a) => a.filename).join(",");
} catch (error) {
  out.errors.push(`summon: ${error.stack}`);
}

// ---- the reference card -----------------------------------------------------
//
// The chip's four narrowing buttons are one door now. What this guards is the
// thing the simple fullscreen view could not do at all: take a picture that is
// at its default and make it a style reference.
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const editor = node.mmcBody.faceBody();
  const handle = editor.prompt.hooks.onAttach({ path: "doors/red.png", kind: "image" });
  const asset = editor.state.assets.find((a) => a.handle === handle);

  const all = (root, cls) => {
    const hits = [];
    const walk = (n) => {
      if (String(n.className ?? "").split(" ").includes(cls)) hits.push(n);
      (n.children ?? []).forEach(walk);
    };
    walk(root);
    return hits;
  };
  const door = all(editor.root, "mmc-asset-door")[0];
  out.refsheet = { hasDoor: Boolean(door), said: all(editor.root, "mmc-asset-said").length };
  door?.listeners?.click?.[0]?.({ currentTarget: door });
  const sheet = all(document.body, "mmc-refsheet")[0];
  out.refsheet.opened = Boolean(sheet);
  const options = all(sheet ?? { children: [] }, "mmc-refsheet-opt");
  out.refsheet.offers = options.map((o) => o.text.trim()).join(",");
  options.find((o) => o.text.trim() === "style")?.listeners?.click?.[0]?.();
  out.refsheet.takes = asset.takes ?? "full";
  // ...and the chip now says so, where before it said nothing until you opened
  // the row of buttons that were hidden for saying nothing.
  out.refsheet.chipSays = all(editor.root, "mmc-asset-said").map((n) => n.text).join(",");

  // ---- and what the picture is *for*, which is the row above all of that.
  //
  // A narrowed reference is not a whole frame, so the card says so rather than
  // letting the compiler refuse it later: the option stays in the row, drawn as
  // unavailable and carrying the reason.
  const opt = (label) => all(all(document.body, "mmc-refsheet")[0] ?? { children: [] },
                             "mmc-refsheet-opt").find((o) => o.text.trim() === label);
  out.refsheet.guideOpen = String(opt("guide")?.attrs?.["aria-disabled"] ?? "") !== "true";
  const end = opt("end");
  out.refsheet.blockedEnd = String(end?.attrs?.["aria-disabled"] ?? "") === "true";
  end?.listeners?.click?.[0]?.();
  out.refsheet.stillReference = asset.role;
  // Whole again, and now it can be the frame the shot closes on — under the
  // handle it arrived with, which is the whole point of moving the role rather
  // than detaching and picking the file again.
  opt("full")?.listeners?.click?.[0]?.();
  opt("end")?.listeners?.click?.[0]?.();
  out.refsheet.promoted = `${asset.handle}:${asset.role}:${asset.filename}`;
  // The chip wears the word, and the word is the door back.
  const word = all(editor.root, "mmc-asset-role-pick")[0];
  out.refsheet.chipRole = word?.text ?? "";
} catch (error) {
  out.errors.push(`refsheet: ${error.stack}`);
}

// ---- the / menu -------------------------------------------------------------
try {
  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const box = node.mmcBody.faceBody().prompt;

  await box.openMenu("", "/");
  // The input folder answers with two files — openMenu re-reads it, so they go
  // in after. A bare "/" listing them under the sources is the failure this
  // checks for.
  box.library = [{ path: "doors/red.png", kind: "image" },
                 { path: "lamps/brass.png", kind: "image" }];
  out.slash = {
    sources: box.groups().flatMap((g) => g.options).map((o) => o.branch ?? o.door).join(","),
    head: box.groups()[0]?.head ?? null,
    // Typing searches every source at once, without choosing one first.
    across: (() => {
      box.query = "lamp";
      // Less the looks, which are checked below: whether the catalogue has been
      // read yet depends on what the boxes before this one had written in them.
      const found = box.groups().flatMap((g) => g.options)
        .filter((o) => o.kind !== "style" && o.door !== "style")
        .map((o) => o.path ?? o.branch ?? `door:${o.door}`).join(",");
      box.query = "";
      return found;
    })(),
  };
  // Drilling into a source narrows what is listed; the way back restores it.
  box.branch = "refs";
  out.slash.inRefs = box.groups().map((g) => g.head).join("|");
  // The catalogue, searched in the menu rather than behind a door. This is the
  // thing the branch was missing: typing "claymation" after a slash found
  // nothing, not even inside the Style branch, because the branch was one row
  // that opened a window.
  box.branch = "style";
  await box.readStyles();
  const looks = () => box.groups().flatMap((g) => g.options);
  out.slash.styleRows = looks().filter((o) => o.kind === "style").length;
  box.query = "claymation";
  const clay = looks().filter((o) => o.kind === "style");
  out.slash.clay = clay.length;
  out.slash.clayFirst = clay[0]?.row?.lead ?? null;
  // ...and it is found from the top level too, without choosing Style first.
  box.branch = null;
  out.slash.clayFromEverything =
    looks().filter((o) => o.kind === "style").length > 0;
  // The whole descriptor is searched, not only the lead: "needle-felted" is in
  // the middle of one.
  box.query = "needle-felted";
  out.slash.midDescriptor = looks().filter((o) => o.kind === "style").length > 0;
  box.query = "";

  // `@` is untouched by any of it — the two openings share one renderer and
  // this is the half that already worked.
  await box.openMenu("", "@");
  out.slash.mentionStillWorks = box.mode;
} catch (error) {
  out.errors.push(`slash: ${error.stack}`);
}

// ---- casting a look out of the atlas ----------------------------------------
//
// Three bugs in one gesture, all of them silent. The atlas is only read when its
// tab is *pressed*, so opening the library straight onto it showed the grid's
// empty line — which said "could not be read" about a read nobody had started.
// The handle a style is cast under has to satisfy SUBJECT_HANDLE_RE, and a
// quarter of the atlas opens on a number, so every one of those arrived as
// `@subject` while the button promised its own name. And nothing wrote the name
// into the sentence, so there was no chip to click even when it was right.
try {
  const { styleRows } = await import("./web/creator/presets/stylelib.js");
  const { styleCastMember } = await import("./web/creator/presetlib.js");
  const P = await import("./web/creator/presets.js");
  const rows = styleRows();
  out.atlas = { rows: rows.length };

  const node = fakeNode("MiniMaxH3Creator", "creator_data", ONE_SHOT);
  await ext.nodeCreated(node);
  const piece = node.mmcBody.timeline;
  const shot = piece.segments[0];
  shot.prompt = "A woman waits at the gate.";

  // The row whose name opens on a number — the case that produced `@subject`.
  const numeric = rows.find((row) => /^[0-9]/.test(row.name)) ?? rows[0];
  out.atlas.rowName = numeric.name;
  // The very member `castStill` passes — not one the test made up, or this
  // checks a rule nothing follows. Built without a fetch or an upload, which is
  // the point of it: a look's frame is a file the pack already ships and is
  // cited where it sits.
  const cast = styleCastMember(numeric, 0);
  out.atlas.cited = cast.files[0].filename;
  P.applyToPiece({ cast }, ["cast"], piece,
    node.mmcBody.widgetIO?.() ?? { set() {}, value: () => 0 }, { from: "cast" });

  const look = (piece.subjects ?? [])[0] ?? {};
  out.atlas.handle = look.handle;
  out.atlas.takes = look.takes;
  // ...and it leads the prompt that is actually on screen — a piece of one shot
  // wears that shot's editor, not the standing prompt behind it.
  out.atlas.leads = shot.prompt;
  out.atlas.standingLeftAlone = piece.prompt;

  // A second look replaces the first rather than stacking on it — the promise
  // the descriptor-swap used to make, kept now that a look is a subject.
  const other = rows.find((row) => /^[A-Za-z]/.test(row.name) && row !== numeric);
  const second = styleCastMember(other, 0);
  P.applyToPiece({ cast: second }, ["cast"], piece,
                 { set() {}, value: () => 0 }, { from: "cast" });
  out.atlas.afterSecond = {
    prompt: shot.prompt,
    cast: (piece.subjects ?? []).map((s) => s.handle).join(","),
    // ...and the first look's picture goes with it, rather than riding into
    // every render as an uncited reference.
    files: (shot.assets ?? []).map((a) => a.filename).join(","),
    cited: second.files[0].filename,
  };
} catch (error) {
  out.errors.push(`atlas: ${error.stack}`);
}

// ---- the wordmark's destinations --------------------------------------------
//
// The wordmark turns the room over to the dashboard, and its one card today is
// the preset library. Checked as the whole gesture — the mark pressed, the card
// pressed, the library standing open — from a strip, because the card has to
// find its target on whichever body is in front, and the strip's answers under
// a different name than the shot's.
try {
  const fs = await import("./web/creator/fullscreen.js");
  const node = fakeNode("MiniMaxH3Timeline", "timeline_data", A_STRIP);
  node.id = 21;
  await ext.nodeCreated(node);
  node.graph._nodes.push(node);
  app.graph = node.graph;

  fs.openFullscreen(node);
  const shell = document.body.children.at(-1);
  const press = (root) => root?.listeners?.click?.forEach(
    (fn) => fn({ stopPropagation() {}, preventDefault() {}, currentTarget: root }));
  const rowWith = (root, cls, text) =>
    root?.querySelectorAll("." + cls).find((h) => (h.text ?? "").includes(text));

  const mark = rowWith(shell, "mmc-fs-mark", "Continuity");
  press(mark);
  const dash = shell.querySelectorAll(".mmc-dash")[0];
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const opened = {
    // The dashboard is the shell's own layer, inside the room rather than a
    // popover portalled to the body — that is what keeps the bar, and the mark
    // that closes it again, on screen.
    dashOpened: !!dash,
    markSaysOpen: mark?.getAttribute?.("aria-expanded") === "true",
    // The graph's pieces are deliberately not cards — the grid is tools only.
    noPieceHistory: !rowWith(dash, "mmc-dash-name", "Untitled")
      && !rowWith(dash, "mmc-dash-name", node.title),
    // ...and the empty place the next tool lands in is not pressable.
    holdsAPlace: !!rowWith(dash, "mmc-dash-name", "More to come"),
    // The chat is a place a piece is made, so it is a Go-to card beside the
    // pre-stage and the shot, not a bench under Tools.
    chatIsAGoTo: !!rowWith(dash.querySelectorAll(".mmc-dash-grid")[0], "mmc-dash-name", "Chat"),
  };
  press(rowWith(dash, "mmc-dash-card", "Presets"));
  await settle(); await settle();
  const top = document.body.children.at(-1);
  out.navigate = {
    ...opened,
    opensTheLibrary: String(top?.className ?? "").includes("mmc-overlay"),
    // Going somewhere puts the room back — the dashboard is not left standing
    // under whatever it opened.
    dashGone: !shell.querySelectorAll(".mmc-dash").length,
  };
  fs.close();
} catch (error) {
  out.errors.push(`navigate: ${error.stack}`);
}

// ---- a render the stage stopped hearing about --------------------------------
//
// The socket dies mid-render. `executed` is sent once, to whoever is listening,
// and is never replayed — so without a way back the stage sits on a step frame
// under a clock that never stops while the file lands on disk (#24). Driven
// through the events themselves rather than through a node body: the stage is
// the thing under test and it listens to `api` directly.
try {
  const { Stage } = await import("./web/creator/stage.js");
  const stage = new Stage({ nodeId: () => 7 });
  globalThis.__say("execution_start", { prompt_id: "p-1" });
  globalThis.__say("progress_state", { nodes: {
    "7.9": { parent_node_id: "7", state: "running", value: 3, max: 20 },
  } });
  const sampling = stage.state;

  // ...and here the wire goes. Nothing else arrives, ever. A minute of silence,
  // written rather than waited for.
  stage.lastNewsAt = Date.now() - 90000;
  stage.renderReadout();
  const saidSo = (stage.readout.text ?? "").includes("out of contact");

  // Asking while the render is genuinely still going changes nothing: a prompt
  // the server has not filed yet is a prompt still running, and a slow step is
  // silence too.
  globalThis.__history = {};
  stage.probedAt = 0;
  await stage.probe();
  const stillSampling = stage.state;

  // Then it lands. History carries the same payload the message would have,
  // keyed by the expanded node that made it and naming our id as its display.
  globalThis.__history = { "p-1": {
    outputs: { "7.4": { mmc_video: [
      { filename: "shot_00003_.mp4", subfolder: "", type: "output" }] } },
    meta: { "7.4": { display_node: "7" } },
    status: { status_str: "success", completed: true },
  } };
  stage.probedAt = 0;
  await stage.probe();
  out.recovery = {
    sampling, saidSo, stillSampling,
    state: stage.state,
    file: stage.result?.name ?? null,
    // The frozen step frame is gone, the way it goes when `executed` arrives.
    frameCleared: stage.frame === null,
  };
  stage.destroy();

  // The other end of it: a run that ended without writing anything — cancelled
  // or failed while nobody was listening. Silence is not the answer there
  // either, and "still sampling" least of all.
  const second = new Stage({ nodeId: () => 7 });
  globalThis.__say("execution_start", { prompt_id: "p-2" });
  globalThis.__say("progress_state", { nodes: {
    "7.9": { parent_node_id: "7", state: "running", value: 1, max: 20 },
  } });
  globalThis.__history = { "p-2": { outputs: {}, meta: {}, status: {
    status_str: "error", completed: false,
    messages: [["execution_error", { exception_message: "out of memory" }]],
  } } };
  second.probedAt = 0;
  await second.probe();
  out.recovery.failedState = second.state;
  out.recovery.failedSays = second.failure?.items.map((item) => item.what).join(" ");
  second.destroy();
  globalThis.__history = null;
} catch (error) {
  out.errors.push(`recovery: ${error.stack}`);
}

// ---- a preview frame that names somebody else's node -------------------------
//
// The previewer's frames carry the id of the node that first built the
// previewer, which ComfyUI's cache keeps across prompts when the inputs match
// (stage.js, `kj_preview_override`). So a pre-stage sampling the weights the
// chat last previewed gets every frame tagged `continuity-chat.…`, and a stage
// that trusted the tag showed nothing until the file landed. `executing` names
// the running prompt's display node, and that is ours; the frame is taken on
// the strength of that instead.
try {
  const { Stage } = await import("./web/creator/stage.js");
  const stage = new Stage({ nodeId: () => 7 });
  const foreign = { node_id: "continuity-chat.0.0.4", step: 1, total: 20,
                    image: "AAAA", mime: "image/jpeg" };
  // Before any word that the run is ours, a foreign frame is somebody else's.
  globalThis.__say("execution_start", { prompt_id: "p-3" });
  globalThis.__say("kj_preview_override", foreign);
  const beforeClaim = stage.state;
  // The executor stepping into one of our expanded nodes claims the run —
  // without opening the box, which waits for something worth showing.
  // The frontend dispatches `executing` as the bare display node id.
  globalThis.__say("executing", "7");
  const onClaim = stage.state;
  globalThis.__say("kj_preview_override", foreign);
  out.foreignFrame = {
    beforeClaim, onClaim,
    state: stage.state,
    frame: stage.frame,
    step: stage.progress?.step ?? null,
  };
  // Another prompt starting withdraws the claim, so that run's frames are not
  // taken on the last one's say-so.
  globalThis.__say("execution_start", { prompt_id: "p-4" });
  out.foreignFrame.claimedAfterNext = stage.claimed;
  stage.destroy();
} catch (error) {
  out.errors.push(`foreignFrame: ${error.stack}`);
}

// ---- the upscale bench's locator says where the tile actually is ----------
//
// Two bugs in one place, and the second was the visible one. The bench took a
// picture's size off the thumbnail in its own locator — `/continuity/thumb`
// caps that at 320 pixels — so the square it drew described a 320-pixel copy of
// the file while the server cut 384 pixels out of the full-size one: on a 1080p
// still the square covered more than half the frame while the glass showed a
// fifth of it. And the repaint that landing a size triggered rebuilt the
// thumbnail, whose fresh `load` fired the repaint again, at the speed the tab
// could decode — which is what froze the tab.
//
// So the size comes off the probe now, and the thumbnail is inert.
try {
  const { openUpscale } = await import("./web/creator/upscale.js");
  openUpscale({ source: { path: "in/vera.png", kind: "image" } });
  for (let n = 0; n < 8; n += 1) await new Promise((done) => setTimeout(done, 0));
  const shots = [];
  const findShots = (node) => {
    if (node.className === "mmc-up-locshot") shots.push(node);
    (node.children ?? []).forEach(findShots);
  };
  findShots(document.body);
  const shot = shots.at(-1);
  const column = document.body.querySelector(".mmc-bn-stops");
  const before = [...column.children];
  // The thumbnail arriving, three times over. It is a thumbnail: nothing is
  // read off it, so nothing may be redrawn because of it.
  shot.naturalWidth = 320; shot.naturalHeight = 180;
  for (let n = 0; n < 3; n += 1) (shot.listeners?.load ?? []).forEach((fire) => fire());
  const square = document.body.querySelector(".mmc-up-locsquare");
  out.upscaleLocator = {
    stillSameColumn: before.length > 0 && [...column.children].every((child, i) => child === before[i]),
    width: square.style.width,
    height: square.style.height,
  };
  const close = document.body.querySelector(".mmc-close");
  (close.onclick ?? close.listeners.click[0])();
} catch (error) {
  out.errors.push(`upscaleLocator: ${error.stack}`);
}

// ---- a render of ours compares against its own other version --------------
//
// The point of the whole room. Refining a picture that was already refined
// compares one pass against two; the honest other half is the same render with
// the refiner off, which is one boolean on a prompt the file already carries —
// and nearly free, because ComfyUI keys an expanding node's subcache by its id
// rather than by its inputs (`creator/neuraltwin.py`).
try {
  const { openLoupe } = await import("./web/creator/loupe.js");
  globalThis.__neuralOf = { ours: true, on: true, node: "7",
                            settings: { on: true, profile: "natural", scale: 1, detail: 1.5,
                                        colour: 1, intensity: 0.85, precision: "reference" } };
  openLoupe({ source: { path: "renders/shot.png [output]", kind: "image" }, compare: true });
  for (let n = 0; n < 8; n += 1) await new Promise((done) => setTimeout(done, 0));
  const rail = document.body.querySelector(".mmc-lp-rail");
  const run = rail.querySelector(".mmc-lp-run");
  const twin = {
    // No dials over a press that takes the pass *out*: there is nothing to set,
    // and sliders above it would suggest the render on the left had options.
    dials: rail.querySelectorAll(".mmc-nr-range").length,
    said: (rail.querySelector(".mmc-lp-was")?.textContent ?? ""),
    // The label is in a span beside the spinner's place, and this DOM does not
    // gather a parent's text for it.
    label: run.querySelector("span").textContent,
  };
  (run.onclick ?? run.listeners.click[0])();
  for (let n = 0; n < 6; n += 1) await new Promise((done) => setTimeout(done, 0));
  twin.asked = globalThis.__twinAsked;
  // The queue answering, on the wire, the way a render answers.
  globalThis.__say("executed", { prompt_id: "twin-1", node: "7.0.save", display_node: "7",
                                 output: { mmc_image: [{ filename: "shot-2.png",
                                                         subfolder: "continuity/stills",
                                                         type: "output" }] } });
  await new Promise((done) => setTimeout(done, 0));
  const box = document.body.querySelector(".mmc-lp-tilebox");
  twin.boxUp = box.hidden === false;
  // Whole-frame, not a square: the twin is the same render at the same size.
  twin.width = box.style.width;
  twin.tags = [box.querySelector(".mmc-lp-tag.left").textContent,
               box.querySelector(".mmc-lp-tag.right").textContent];
  out.twin = twin;
  const closes = document.body.querySelectorAll(".mmc-close");
  (closes[closes.length - 1].onclick ?? closes[closes.length - 1].listeners.click[0])();
  globalThis.__neuralOf = null;
} catch (error) {
  out.errors.push(`twin: ${error.stack}`);
}

// ---- the loupe opens, zooms, and compares ---------------------------------
//
// The room that replaced `requestFullscreen` on a finished render. What is
// checked is the arithmetic nothing else can see: that a picture opens fitted
// to the room, that 1:1 is 1:1, and that Compare puts up the refiner's own
// dials rather than a panel of nothing.
try {
  const { openLoupe } = await import("./web/creator/loupe.js");
  openLoupe({ source: { path: "renders/shot.png [output]", kind: "image" } });
  const glass = document.body.querySelector(".mmc-lp-glass");
  // 800 by 600 of room over a 1920 by 1080 picture. Set before the probe lands,
  // so the fit that lands with it is measured against this.
  glass.rect = { width: 800, height: 600 };
  for (let n = 0; n < 8; n += 1) await new Promise((done) => setTimeout(done, 0));
  const zoom = () => document.body.querySelector(".mmc-lp-zoom").textContent;
  // By class: a button whose label is an icon and a span has no textContent of
  // its own in this DOM, and the compare press is one of those.
  const press = (selector, label = null) => {
    const found = [...document.body.querySelectorAll(selector)]
      .find((button) => label === null || (button.textContent ?? "") === label);
    (found.onclick ?? found.listeners.click[0])({ currentTarget: found });
  };
  const opened = zoom();
  press(".mmc-lp-jump", "1:1");
  const actual = zoom();
  press(".mmc-lp-compare");
  const rail = document.body.querySelector(".mmc-lp-rail");
  out.loupe = {
    opened,
    actual,
    railUp: rail.hidden === false,
    dials: rail.querySelectorAll(".mmc-nr-range").length,
    // At 1:1 in an 800 by 600 room, the square offered for comparison is the
    // 600 pixels of picture on the glass — not the whole 1920-pixel frame.
    estimate: document.body.querySelector(".mmc-lp-estimate")?.textContent ?? "",
  };
  const closes = document.body.querySelectorAll(".mmc-close");
  const close = closes[closes.length - 1];
  (close.onclick ?? close.listeners.click[0])();
} catch (error) {
  out.errors.push(`loupe: ${error.stack}`);
}

console.log(JSON.stringify(out));
"""

work = tempfile.mkdtemp(prefix="mmc-js-")
try:
    # The pack imports ComfyUI's own modules from above its own directory, the
    # way the frontend serves them — so the copy keeps that shape: the js tree
    # inside a stand-in for the pack, and the stubs beside it.
    pack = os.path.join(work, "pack")
    layout.copy_web(os.path.join(pack, "web"))
    os.makedirs(os.path.join(work, "scripts"), exist_ok=True)
    for name, source in STUBS.items():
        with open(os.path.join(work, "scripts", name), "w", encoding="utf-8") as handle:
            handle.write(source)
    with open(os.path.join(work, "scripts", "families.json"), "w", encoding="utf-8") as handle:
        handle.write(layout.catalog_json())
    for name, source in (("dom.mjs", DOM), ("check.mjs", CHECK)):
        with open(os.path.join(pack, name), "w", encoding="utf-8") as handle:
            handle.write(source)

    result = subprocess.run(["node", os.path.join(pack, "check.mjs")],
                            capture_output=True, text=True, cwd=pack)
finally:
    shutil.rmtree(work, ignore_errors=True)

if result.returncode != 0:
    # The whole point: a module-level throw takes the extension with it, and
    # this is where that shows up as a failure rather than as a dead canvas.
    harness.died("the frontend did not load:\n" + (result.stderr.strip() or result.stdout.strip()))

report = json.loads(result.stdout.strip().splitlines()[-1])
from harness import FAILURES, check, passed


FAILURES.extend(report["errors"])
check("the extension registers", report["registered"], "continuity")

# Each node's body, and which editor drives it. The H3 pre-stage is the one that
# differs: its still is a video generation, so it is driven by the Creator's own
# body rather than by the image-model editor beside it.
#
# The two piece ids mount the same body and differ only in what the blob says:
# one shot wears that shot's editor, a strip wears the strip's summary. Driven
# under both ids because a saved workflow may carry either.
check("a piece of one shot wears that shot's editor",
      report["nodes"].get("MiniMaxH3Creator"),
      {"mounted": True, "body": "CreatorEditor"})
check("a piece of several wears the strip", report["nodes"].get("MiniMaxH3Timeline"),
      {"mounted": True, "body": "TimelineBody"})
# A piece keeps its blob on `timeline`; only a pre-stage keeps one on `state`.
# Both are reached through the same `mmcBody`, so a host has to know which — and
# nothing tells it, which is what the pair after this is really about.
check("a piece holds its blob on `timeline`, not `state`",
      report["holds"].get("MiniMaxH3Timeline"), {"timeline": True, "state": False})
check("...and a pre-stage the other way round",
      report["holds"].get("MiniMaxH3PreStage"), {"timeline": False, "state": True})
check("an LTX 2.5 piece reads as LTX 2.5 off `timeline`",
      report["pieceRead"].get("onTimeline"), "LTX 2.5")
check("...and reading `state` instead is refused, naming the way out",
      report["pieceRead"].get("refusesMissing"), True)
check("...while a piece that simply names no family keeps the default",
      report["pieceRead"].get("noFamilyField"), "MiniMax H3")

rows = report.get("prestageRows", {})
check("Ideogram's turbo pill draws its own step ladder and its LoRA route",
      ("turbo" in rows.get("ideogramTurbo", ""),
       "2" in rows.get("ideogramTurbo", ""),
       "turbotime" in rows.get("ideogramTurbo", "")),
      (True, True, True))
check("Krea's turbo pill names the route it is on",
      "krea2_turbo_distill" in rows.get("kreaTurboLora", ""), True)
check("Identity Edit's dials draw with a reference attached, at the card's defaults",
      ("beside" in rows.get("kreaRefs", ""), "likeness 2.00" in rows.get("kreaRefs", "")),
      (True, True))
check("...and General Edit's at its own",
      ("pinned" in rows.get("kreaGeneral", ""), "likeness 4.00" in rows.get("kreaGeneral", "")),
      (True, True))
check("...and neither draws with no edit LoRA to default from",
      "likeness" in rows.get("kreaRefsNoAdapter", ""), False)
pill = report.get("refPill", {})
check("...and is no warning when nothing in the stack is named",
      ("missing" in (pill.get("kreaRefsNoAdapter") or ""),
       "missing" in (pill.get("kreaRefs") or "")),
      (False, False))
check("...and does not draw at all where there is no reference",
      pill.get("kreaTurboLora"), None)

# The adapter that reads the references, named on the pill. A stack holding one
# unrelated LoRA has to read as having no adapter — that is the whole difference
# between naming it and counting the stack.
check("the adapter pill names the reference LoRA it found in the stack, and which it is",
      ("krea2_identity_edit_v2" in rows.get("kreaRefs", ""),
       "Identity Edit" in rows.get("kreaRefs", "")), (True, True))
check("...and says there is none where the stack only holds a style",
      ("no adapter" in rows.get("kreaRefsStyleOnly", ""),
       "no adapter" in rows.get("kreaRefs", "")),
      (True, False))
check("...and none where the stack is empty",
      "no adapter" in rows.get("kreaRefsNoAdapter", ""), True)

# The edition pill, which is only a pill because nothing in the checkpoint says
# which release it is — and the release is what decides whether they follow a
# guide.
check("the edition pill draws the release, and no count",
      ("2511" in rows.get("qwenEdit", ""), "base" in rows.get("qwenEditBase", ""),
       " ref" in rows.get("qwenEdit", "")), (True, True, False))
check("...and does not draw on a family with one answer for every file",
      "2511" in rows.get("kreaRefs", ""), False)

# The first picture on an edit family is the one whose role is a decision, so
# the word is a switch: "Picture 1" while it is a reference like the rest, which
# is the default, and "editing" once asked to be the subject.
check("...and as the one being changed once asked",
      ("editing" in rows.get("qwenEditBlank", ""),
       "Picture 1" in rows.get("qwenEditBlank", "")),
      (True, False))
# And nothing on an edit family calls an attached picture a style reference —
# on these weights that names the one property they are not read for.
check("the edit family's pictures are not styles",
      "style" in rows.get("qwenEdit", ""), False)
check("...nor Krea 2's, which are cited the way its model card writes them",
      ("style reference" in rows.get("kreaRefs", ""), "image 1" in rows.get("kreaRefs", "")),
      (False, True))

# A guide is never the picture being edited: it is the drawing the render is
# aimed at, whichever slot it happens to sit in.
check("a guide chips as a guide rather than as the subject",
      ("guide" in rows.get("qwenEditGuide", ""),
       "editing" in rows.get("qwenEditGuide", "")),
      (True, False))

classes = report.get("prestageClasses", {})
check("a tracing these weights never learned is flagged, not refused",
      ("mmc-asset-offshape" in classes.get("qwenEditOddGuide", ""),
       "mmc-asset-offshape" in classes.get("qwenEditGuide", "")),
      (True, False))
check("no picture is drawn as one too many",
      "mmc-asset-refused" in classes.get("qwenEditBase", ""), False)
# Qwen Image Edit reads references on the base weights, so there is no layout to
# pick and no adapter that could be missing — the pill core's detection already
# answers is a pill nobody should be shown.
check("...nor on the family whose base weights read references",
      pill.get("qwenEdit"), None)
# Unasked, every picture is a numbered citation. The chips used to read "style",
# which named the one property these weights do not read an attached picture
# for — an edit model is being told what is *in* the picture, not what it looks
# like — and the first used to read "editing" by default, which made attaching
# a picture an edit of it.
check("the edit family's pictures are chipped as citations until asked",
      ("editing" in rows.get("qwenEdit", ""), "Picture 1" in rows.get("qwenEdit", ""),
       "Picture 2" in rows.get("qwenEdit", "")),
      (False, True, True))
check("its turbo pill draws the Lightning ladder and names the LoRA",
      ("4" in rows.get("qwenTurbo", ""),
       "qwen_edit_lightning_4step" in rows.get("qwenTurbo", "")),
      (True, True))

back = report.get("takeBack", {})
check("the finished still can go back in, and the bench's door is on the body",
      (back.get("labels"), back.get("door")), (["Edit again"], True))
check("...replacing the picture being edited, handle and all",
      (back.get("slots"), back.get("handle"), back.get("filename")),
      (1, "ref-1", "continuity/stills/qwenedit/QwenEdit_00001_.png [output]"))
check("...and landing in the init slot on weights that drop pictures",
      back.get("drawn"),
      {"label": "Start again from this", "refs": 0,
       "init": "continuity/stills/qwenedit/QwenEdit_00001_.png [output]"})

contact = report.get("contact", {})
check("a contact sheet is whole tiles, inside the pre-stage's canvas envelope",
      (contact.get("exact"), contact.get("capped"), contact.get("portrait")),
      (True, True, True))
check("...and the cuts meet, on a width that does not divide by the grid",
      contact.get("tiles"), {"meetAcross": True, "meetDown": True})

check("the image pre-stage mounts", report["nodes"].get("MiniMaxH3PreStage"),
      {"mounted": True, "body": "PreStageEditor"})
check("the MiniMax pre-stage mounts the image body like every other arch",
      report["nodes"].get("MiniMaxH3PreStage (MiniMax)"),
      {"mounted": True, "body": "PreStageEditor"})

# The model leads the piece's row on every face. Four bodies, one slot: the
# shot's editor and the strip's summary name a video family, both pre-stages
# name an image architecture, and all four put it first — see `familyPill`.
check("the model pill leads every piece's row", report["leads"],
      {"MiniMaxH3Creator": True, "MiniMaxH3Timeline": True,
       "MiniMaxH3PreStage": True, "MiniMaxH3PreStage (MiniMax)": True})

# What a MiniMax still is set up with: an image model's rail, with the mask
# that is its inpainting beside the pictures.
for wanted in ("MiniMax H3 Image", "Pictures", "Mask", "Init image", "From video"):
    if wanted not in (report["still"] or ""):
        FAILURES.append(f"the MiniMax still's body has no {wanted!r}")

# ...and nothing of the video branch it replaced: no clip length, no keyframe
# slots, no checkpoint route, and no settings page.
for unwanted in ("Settings", "5f", "T2VA", "Start frame", "End frame", "Add audio"):
    if unwanted in (report["still"] or ""):
        FAILURES.append(f"the MiniMax still's body should not carry {unwanted!r}")
check("the Creator keeps the settings tool", "Settings" in (report["creator"] or ""), True)

# ---- somebody typed into the sentence ---------------------------------------

mention = report.get("castFromMention", {})
check("picking a kept member out of the @ menu casts her", mention.get("handle"), "anna")
check("...as one subject on the piece", mention.get("cast"), 1)
check("...with her files attached as ordinary references on the shot",
      mention.get("attached"), "img-1=anna/face.png,aud-1=anna/voice.wav")
check("...and nothing hidden in a pool the face does not draw",
      mention.get("poolLeftAlone"), True)
check("...and her voice still bound to the file that is her voice",
      mention.get("voiceBound"), True)
for key, label in (("onAnImagePreStage", "an image pre-stage"),
                   ("onTheMiniMaxStill", "the MiniMax pre-stage")):
    on_image = mention.get(key) or {}
    check(f"{label} is offered the roster too, and she lands on its refs",
          (on_image.get("handle"), on_image.get("cast"), on_image.get("offered")), ("anna", 1, "anna"))
    check(f"...her picture among them, under {label}'s own handle",
          on_image.get("attached"), "img-1=anna/face.png")

pre = report.get("prestageCast", {})
check("an image pre-stage's row is the pictures you attached, not hers",
      pre.get("row"), ["@img-2"])
check("...its shelf starts folded", pre.get("folded"), 0)
check("...with a plain count while she is in the prompt", pre.get("plain"), False)
check("...and her picture is under her on the shelf", pre.get("named"), ["img-1"])
check("...greyed once the prompt stops naming her", pre.get("away"), ["img-1!"])
check("...and the count goes amber", pre.get("look"), True)

wrote = report.get("wroteName", {})
check("her name lands where the @ was typed, not on a lost caret",
      wrote.get("state"), "a woman at the door, @anna ")
check("...and reads back off the box as the same sentence",
      wrote.get("value"), "a woman at the door, @anna ")

# ---- ...and deleted it out again ---------------------------------------------
#
# The chip is the attachment, so deleting it is the way out. What makes this a
# contract rather than a tidy-up is the last line: `assets` is what gets encoded
# and shown to the model, and a reference nobody mentions conditions the render
# exactly as hard as one they do.

reap = report.get("reap", {})
check("the box knows which chips it is showing", reap.get("chips"), 3)
check("...over the shot's own references", reap.get("refs"), "img-1,img-2,img-3")
check("...and the piece's cast", reap.get("cast"), "anna")
check("the row draws the files you attached and leaves hers to the shelf",
      reap.get("row"), ["@img-2", "@img-3"])
# One occurrence deleted is not the reference deleted: the soundscape still
# writes the lamp, so the lamp stays.
check("a member's file loses its own mention and stays live, since she is still written",
      reap.get("herFileUnnamed"), "img-1,img-2,img-3")
check("a handle still written elsewhere survives losing its chip",
      reap.get("citedElsewhere"), "img-1,img-2,img-3")
check("a reference whose last mention goes is muted, not detached",
      reap.get("afterTheRef"), "img-1,img-2!,img-3")
check("...and takes nobody out of the cast with it", reap.get("castUntouched"), "anna")
# Deleting a name is not deleting a member. It used to be — the member and the
# pictures casting them attached went with the sentence — and a piece built
# with care lost its cast to a prompt rewrite (#52). The shelf's ✕ is the
# gesture that means "out of the cast".
check("deleting a name leaves the member on the shelf", reap.get("afterTheName"), "anna")
check("...and the picture casting her attached goes quiet with her", reap.get("andHerPictures"),
      "img-1!,img-2!,img-3")
check("...and all of it is written through to the blob that queues",
      reap.get("blob"), "img-1!,img-2!,img-3")
check("writing her name back wakes her picture", reap.get("writtenBack"), "img-1,img-2!,img-3")

# The row is drawn off the sentence, and moves with it.
lit = report.get("lit", {})
check("a member nobody has written yet is dark on the shelf", lit.get("untouched"), "@img-1!,@img-2!")
check("...and the card reads as text-only, which is what compile sends", lit.get("mode"), "T2VA")
check("writing her name lights her picture and leaves the plate waiting for its word",
      lit.get("named"), "@img-1,@img-2!")
check("...and saying the word lights the plate, without closing the card",
      lit.get("worded"), "@img-1,@img-2")
check("...and the card is a reference generation now", lit.get("modeWorded"), "REF2VA")
check("her file mutes from its tile on the shelf, and the Cast tool says so",
      lit.get("mutedFromTile"), {"enabled": False, "tileOff": True, "look": True})
check("...and comes back the same way", lit.get("backFromTile"), {"enabled": True, "look": False})

# The same switch by hand: the glyph beside the ✕, which is where the other
# thing you can do to a whole file already lives.
mute = report.get("mute", {})
check("a live reference routes the shot to Ref2VA", mute.get("liveMode"), "REF2VA")
check("...and muting it takes the shot back to text", mute.get("offMode"), "T2VA")
check("...and unmuting brings it back", mute.get("backMode"), "REF2VA")
check("a muted reference is still attached", mute.get("kept"), 1)
check("...with its file still on it", mute.get("file"), "doors/red.png")
check("...said in the blob compile reads", mute.get("written"), False)
check("...and unsaid again once it is live", mute.get("clean"), True)
check("the chip is dimmed while it is out of the run", mute.get("dimmedWhileOff"), True)
check("...and lit again after", mute.get("dimmedAfter"), False)

# ---- the body leaves the node, and comes back --------------------------------
#
# The fullscreen editor is a host, not a second frontend: it moves the body's
# element into a shell and puts it back. Everything below is that contract.

full = report.get("fullscreen", {})
check("the DOM widget is handed a wrapper, not the body",
      full.get("widgetHost"), "mmc-widget-host")
check("...which is where the body sits on the canvas", full.get("parkedOnTheNode"), True)
check("the shell opens, on the simple view when nothing is stored", full.get("opened"), True)
check("...and the body moves into its column", full.get("bodyMoved"), True)
check("...with a Render button, since ComfyUI's is behind it", full.get("hasRender"), True)
# A pre-stage is an output node of the same graph, so a plain queue runs it
# alongside the shot — right for the canvas Run button, wrong for a button at
# the foot of one column. Each press names its own node.
check("...that queues that node alone, not every output in the graph",
      full.get("rendersOneNode"), True)
# The aim is sent as a bare array, which is the one shape both generations of
# frontend read the same way. Wrapped in `{ queueNodeIds }` it survives 1.47 and
# 1.49+ and reaches 1.44, 1.45 and 1.48 as the id list itself — so the server is
# asked for a node id among the *keys* of an object, finds none, and refuses the
# prompt for having no outputs. #27.
check("...and reaches the node whichever frontend forwards the aim",
      full.get("everyFrontend"), True)
check("...and the row reports the render it started",
      full.get("busyWhenAccepted"), True)
# ComfyUI catches a refused prompt itself, so the press resolves and the row's
# optimism was never spent: "Sampling" over a render that was never queued, and
# Cancel the only thing left to press. #27.
check("...and offers the press again when the prompt is refused",
      full.get("freeAgainWhenRefused"), True)
check("...and a Cancel beside it", full.get("hasCancel"), True)
check("...but no second Gallery: the rail already has one",
      full.get("barIsNotARail"), True)
check("the satellite hands its stage to the dock", full.get("dockedWhileOpen"), True)
check("closing gives the picture back to the canvas", full.get("undocked"), True)
check("...and the body back to the node", full.get("cameBack"), True)
check("...and takes the shell down with it", full.get("closed"), True)

# The wordmark's dashboard: the tools open as cards over the room, hold no
# piece history, keep a marked-out place for the tools still to come, and the
# Presets card opens the same library the rail's button does — found through the
# body in front, which on a strip answers under a different name.
nav = report.get("navigate", {})
check("the wordmark turns the room over to the dashboard", nav.get("dashOpened"), True)
check("...and the mark says which side you are on", nav.get("markSaysOpen"), True)
check("...with no piece history in it", nav.get("noPieceHistory"), True)
check("...and a place kept for the next tool", nav.get("holdsAPlace"), True)
check("the chat is a Go-to card, where a piece is made", nav.get("chatIsAGoTo"), True)
check("Presets opens the library", nav.get("opensTheLibrary"), True)
check("...and the room comes back with the press", nav.get("dashGone"), True)

# The settings page is one page: an index down the side names the five groups
# — what a render writes, how it is sampled, what a node face draws, how the
# pack is drawn, and what the pack is holding — and every setting is one row
# with its buttons beside it. The folder fields are the only place the
# prefixes can be set.
settings = report.get("settings", {})
# The lockup this pack shipped for a while: `executed` is broadcast once, to
# whoever is listening, and a socket that drops mid-render takes the end of the
# render with it — the file is written, the queue empties, and the node sits on
# a step frame under a clock that never stops. `/history/{prompt_id}` holds the
# same payload the message carried, so there is a way back and this is it.
#
# The middle answer matters as much as the recovery: a prompt the server has not
# filed yet is a prompt still running, and a stage that took silence for failure
# would call every slow step a dead render.
recovery = report.get("recovery", {})
check("the stage says out loud that it has lost contact",
      (recovery.get("sampling"), recovery.get("saidSo")), ("sampling", True))
check("...and asking about a render still running changes nothing",
      recovery.get("stillSampling"), "sampling")
check("...but a render that finished unheard is read back off the server",
      (recovery.get("state"), recovery.get("file"), recovery.get("frameCleared")),
      ("done", "shot_00003_.mp4", True))
check("...and one that ended without a file says why rather than nothing",
      (recovery.get("failedState"), recovery.get("failedSays")),
      ("failed", "out of memory"))

# A preview frame tagged with another node's id — the cached previewer's — is
# taken once `executing` has named this stage's node as the run's, and not
# before; and the claim does not outlive the prompt.
foreign = report.get("foreignFrame", {})
check("a frame naming another node is nobody's until the run is claimed",
      (foreign.get("beforeClaim"), foreign.get("onClaim")), ("idle", "idle"))
check("...and the stage's own once `executing` has named it",
      (foreign.get("state"), foreign.get("frame"), foreign.get("step")),
      ("sampling", "data:image/jpeg;base64,AAAA", 1))
check("...until the next prompt starts", foreign.get("claimedAfterNext"), False)

# --- what the pack is holding, and taking it back -----------------------------
#
# The rows of the inventory, in page order, against a fake user whose only
# saved work is two shots and one cast member. Spelled out rather than derived
# from the JS: the point of the inventory is that it reports what is really
# there, and a check that recomputed the same list from the same table would
# pass on a page that counted nothing at all.
STORED_ROWS = ["Pieces", "Shots", "Pre-stages", "Cast", "Styles",
               "Picker stars and folders", "LoRA notes", "Recent setups",
               "Refiner choices", "Reference cache", "Remote refiner",
               "Settings"]
NOTHING = "none"
# The settings row is always offered and has no count: its value cell is empty.
STORED_HELD = [NOTHING, "2", NOTHING, "1", NOTHING, NOTHING, NOTHING, NOTHING,
               NOTHING, NOTHING, NOTHING, ""]
STORED_EMPTY = ["true", "false", "true", "false", "true", "true", "true", "true",
                "true", "true", "true", "false"]

stored = report.get("stored", {})
# The count reads every preset index on disk, so it waits until the page is
# read down to the inventory: opened, the rows say they are counting.
check("the inventory is not counted until it is reached", stored.get("beforeCounting"), "Counting…")
check("the inventory lists every store", stored.get("rows"), len(STORED_ROWS))
check("...and counts what is actually in each one", stored.get("held"), STORED_HELD)
check("...marking the empty ones as empty", stored.get("empty"), STORED_EMPTY)
check("a remove press asks before it acts", stored.get("armedLabel"), "Really remove?")
check("...and the second press empties that store and nothing else",
      stored.get("afterStored"), ["c"])
check("...after which the row says it is empty",
      (stored.get("afterHeld") or [None, None])[1], "none")

check("the index names the five groups", settings.get("index"),
      ["Output", "Rendering", "Nodes", "Interface", "Stored data"])
check("...and the page draws them in that order", settings.get("groups"),
      ["output", "rendering", "nodes", "interface", "data"])
# Every row, by the key it writes, with the button a fresh settings file lands
# on. Previews ship playing, the seam handoff on the plain latent and the
# reference cache on, the advanced controls and the shift pills off; the
# motion gate at the measured default between its two clips. A default that
# missed every button would grow a "Custom" one, and this is where it would
# show.
check("every row opens on its default", settings.get("pressed"), {
    "video_crf": "Standard",
    "seam_handoff": "Latent",
    "motion_fix_abstain": "Fast motion",
    "lora_loader": "This pack",
    "latent_cache": "Keep",
    "latent_cache_days": "1 month",
    "latent_cache_gb": "8 GB",
    "advanced": "Standard",
    "show_shift_pills": "Hidden",
    "autoplay_previews": "Plays itself",
    "preview_max_px": "640 px",
    "preview_quality": "80",
    "text_scale": "Default",
    "theme": "Follow ComfyUI",
    "surface_lift": "Default",
})
# And every row offers the whole of its list — a stop list that silently lost
# its ends would still draw. The step preview's two rows are the one setting
# here that is not purely cosmetic: the frame is broadcast on every sampling
# step, and a frame past a proxy's websocket cap drops the socket mid-render
# rather than arriving late (#24). So the page has to open on this pack's own
# numbers, not the override node's 1024/80 — checked above.
check("...with the whole of each list on offer", settings.get("stops"), {
    "video_crf": 4, "seam_handoff": 4, "motion_fix_abstain": 4, "lora_loader": 2,
    "latent_cache": 2, "latent_cache_days": 6, "latent_cache_gb": 9, "advanced": 2,
    "show_shift_pills": 2, "autoplay_previews": 2, "preview_max_px": 7, "preview_quality": 7,
    "text_scale": 4, "theme": 3, "surface_lift": 4,
})
check("the retention row is live while there is a store to bound",
      settings.get("daysDisabled"), False)
check("the quality row shows the encoder value", settings.get("quality"), True)
# The turbo lead-in is an advanced control: not on the page while the switch is
# off (and the stub's file has it off — set, it would be in force and shown
# either way), on it the moment the switch goes on. That is the
# whole of what the switch does to this page: it adds a row, it never disables
# one.
check("the turbo lead-in waits on the advanced switch",
      (settings.get("leadInIdle"), settings.get("advancedPosted"),
       settings.get("leadInShown"), settings.get("leadInPressed")),
      (False, {"advanced": True}, True, "Off"))
# The text scale and the separation each read their multiplier under the name
# as a percentage — "112%" is the one reading of a multiplier nobody has to be
# told how to read — and the reading moves with the press.
check("the text size and the separation read their multiplier in force",
      (settings.get("textReading"), settings.get("liftReading")), ("100%", "100%"))
check("...and the reading follows the press", settings.get("textReadingAfter"), "112%")
# And the press has to land in two places. The multiplier goes to the server,
# because it is a per-machine preference like every other one on this page; and
# it goes onto the document element, because a scale nothing reads is a number
# in a file. `--mmc-type` on :root is what every rule in styles/ multiplies by.
check("choosing a size posts the multiplier", settings.get("textPosted"),
      {"text_scale": 1.12})
check("...and writes it where the stylesheet reads it",
      settings.get("typeVar"), "1.12")
# The colour: following is not a neutral default here — it is the whole of
# what the stylesheet does unaided, so a fresh file has to land on it (checked
# above), and pinning is the one press away from it.
check("pinning the pack dark posts the theme", settings.get("themePosted"),
      {"theme": "dark"})
# The pin is where it is *not* applied that matters. A node face is part of a
# node ComfyUI draws in its own palette, so the preference alone changes nothing.
check("...but on its own darkens nothing, so no node face becomes an island",
      settings.get("darkClassIdle"), False)
check("...and with the fullscreen shell up it takes hold",
      settings.get("darkClassOpen"), True)
check("...and leaving the shell puts the palette back",
      settings.get("darkClassShut"), False)
check("...and following again stays light even with the shell up",
      settings.get("followClass"), False)
check("choosing Slate posts the theme", settings.get("slatePosted"),
      {"theme": "slate"})
check("...and like the pin it changes nothing until the shell is up",
      settings.get("slateIdle"), [False, False])
check("...where it is the pinned dark with its own class on top",
      settings.get("slateOpen"), [True, True])
check("...and going back to plain dark takes only the Slate class off",
      settings.get("slateToDark"), [True, False])
check("choosing a separation posts the multiplier", settings.get("liftPosted"),
      {"surface_lift": 1.4})
check("...and writes it where the stylesheet reads it",
      settings.get("liftVar"), "1.4")
# A field per family, renders first: an LTX 2.5 render used to land in H3's
# folder with H3's name on it, and one field for every family is what says
# out loud that it no longer does.
check("the folders carry a field per family, renders then stills",
      settings.get("fields"),
      ["continuity/renders/h3/H3", "continuity/renders/ltx25/LTX25",
       "continuity/renders/magi2/MAGI2",
       "continuity/stills/krea2/Krea2",
       "continuity/stills/ideogram4/Ideogram4", "continuity/stills/ideogram46/Ideogram46",
       "continuity/stills/qwenedit/QwenEdit",
       "continuity/stills/flux2klein/Flux2Klein", "continuity/stills/flux3klein/Flux3Klein",
       "continuity/stills/qwen21/Qwen21",
       "continuity/stills/moss/MOSS", "continuity/stills/h3image/H3Image",
       "continuity/stills/h3still/H3Still"])
# The token is one object or it is nothing: it went in as eight characters and
# came back as a tile wearing the plain word, with the stored string untouched.
check("a typed token becomes one tile, and the stored string keeps its spelling",
      (settings.get("folderTyped"), settings.get("folderTiles")),
      ("shoot/%year%/take", ["year"]))
check("no `%` reaches the screen on a folder row", settings.get("folderPercent"), False)
# Only the row that has left its default offers the way back — H3's, edited
# above. A button that would do nothing is worse than no button.
check("the reset is offered on the edited row and no other",
      settings.get("folderResets"), ["", *["none"] * 12])
# And it posts the whole block, the same way an edit does: the shipped folder
# for this family and this shelf, with every other family's left as it was.
check("resetting posts the family's shipped folder back",
      settings.get("folderResetPosted"),
      [{"video_prefix": {"h3": "continuity/renders/h3/H3",
                         "ltx25": "continuity/renders/ltx25/LTX25"}}])
# The whole block goes back, not the one row: the settings route patches
# shallowly, so posting `{h3: …}` alone would drop LTX 2.5's folder.
check("editing one family's folder posts the block, leaving the others alone",
      settings.get("posted"),
      [{"video_prefix": {"h3": "client/shoot-3/take",
                         "ltx25": "continuity/renders/ltx25/LTX25"}}])
# The node face is a preview and the prompt is written in a sheet.
face = report.get("face", {})
check("the face carries the live prompt box", face.get("boxOnFace"), True)
check("...and a way into the window", face.get("expand"), True)
check("clicking it opens the window", face.get("opened"), True)
check("...with a box of its own in it", face.get("boxInSheet"), True)
check("...which is not the face's", face.get("sameState"), True)

# The compiled prompt, under the box rather than in place of it.
compiled = report.get("compiled", {})
check("the rail is not on the prompt's own fold head", compiled.get("railOutsideTheHead"), True)
check("opening it draws a waiting state before it asks", compiled.get("waiting"), 3)
# Every section the compiler wrote, under the field name the model is handed.
check("...and then a block per section, keyed as the model is given them",
      (compiled.get("settled"), compiled.get("keys")),
      (2, ["subject_definitions", "detailed_description yours"]))
# One mark, on the one block that is yours: that is the whole answer to "what
# did the compiler add", and a panel that marks everything or nothing gives it
# back as a question.
check("the description is marked as yours, and nothing else is",
      compiled.get("mine"), ["detailed_description yours"])

# Clicking somebody's name in the sentence opens them. The gesture, not the
# hand-off it ends in — this is the half that keeps being broken by work
# elsewhere in the box, because nothing performed it.
click = report.get("castClick", {})
check("both names and the file are chips", click.get("chips"), 3)
check("...and both are marked as somebody, a look included", click.get("cast"), 2)
check("...in a box that says so with the pointer", click.get("castable"), True)
# A press is a pointerdown and a click on the same element. Rebuild the body
# between the two and the browser has nothing to fire the click on — which is a
# chip that does nothing, from an edit nowhere near the prompt box.
check("a render leaves the face editor where it was", click.get("editorKept"), True)
check("...the box with it", click.get("boxKept"), True)
check("...and the chip the press would land on", click.get("chipKept"), True)
check("clicking a person opens them on the shelf",
      (click.get("pressedPerson"), click.get("onPerson")), (True, "vera"))
check("...and clicking a look opens the look",
      (click.get("pressedStyle"), click.get("onStyle")), (True, "lego_brickfilm"))
# A press on a name is a command, so the browser must not also turn the name
# into a blue block — which is what a click on a contenteditable="false" chip
# does if nobody stops it, and it stays one until you click somewhere else.
check("pressing a name makes no selection", click.get("noSelectOnName"), True)
check("...while a file's chip still selects", click.get("fileStillSelects"), True)
check("clicking the same name again shuts the card", click.get("shutAgain"), None)
check("...and once more opens it", click.get("reopened"), "lego_brickfilm")

# The rewrite is edited in place. A commit re-renders the body, and the box the
# rewrite is written in is on the commit path of its own keystrokes — so it has
# to survive them as the same element, or it loses the caret once per character.
box = report.get("refineBox", {})
check("the rewrite is drawn in a box", box.get("drawn"), True)
check("...which survives a keystroke", box.get("sameAfterOne"), True)
check("...and the next one", box.get("sameAfterTwo"), True)
check("...keeping the focus it had", box.get("stillFocused"), True)
check("...while still writing through to the blob",
      box.get("written"), "A lighthouse at dusk, lamp turning slowly.")
check("a second rewrite still lands in it", box.get("applied"), "A second rewrite.")
check("...without rebuilding it", box.get("sameAfterApply"), True)

# ...and it is the same window a card on the strip opens.
window = report.get("window", {})
check("the face and a strip card open one window", window.get("same"), True)
check("...with the shot's body in it", window.get("body"), True)

# Supplied footage: both renders survive it, and both say it is there.
motion = report.get("motionChip", {})
check("every shot offers the motion fix, off", motion.get("before"), ["off", "off"])
check("switching it on in one shot's side turns it on, and only on that shot",
      (motion.get("after"), motion.get("written")),
      (["on", "off"], [True, False]))
check("a lone shot has the switch as a pill on its row, off",
      (motion.get("lone") or {}).get("first"), ["motion fix off"])
check("...and the pill switches it on in the blob",
      ((motion.get("lone") or {}).get("then"), (motion.get("lone") or {}).get("written")),
      (["motion fix"], True))

clip = report.get("clip", {})
check("a timeline with a clip in it mounts", clip.get("mounted"), True)
check("the strip still redraws after a clip is committed", clip.get("recommitted"), True)
for wanted in ("clip", "take-3.mp4"):
    if wanted not in (clip.get("modal") or ""):
        FAILURES.append(f"the timeline modal does not name the clip's {wanted!r}")

# The Timeline node's own rail: the Creator's two clusters, with the piece's
# reference pool standing in for a card's attachments.
for wanted in ("Add image", "Add video", "Add audio", "Add LoRA", "Gallery", "Settings"):
    if wanted not in (clip.get("node") or ""):
        FAILURES.append(f"the timeline node body has no {wanted!r} tool")

# A fresh node is one blank shot; a strip emptied by deleting its cards stays
# empty until the face is switched back to a shot.
empty = report.get("empty", {})
cleared = empty.get("cleared") or {}
check("an empty blob opens as one blank shot", empty.get("cards"), 1)
check("...which is what gets written back", empty.get("written"), 1)
check("...and it wears that shot's editor", empty.get("wears"), "shot")
check("a blob written with no cards opens empty", empty.get("fromEmptyList"), 0)
check("deleting every card leaves the strip empty", cleared.get("cards"), 0)
check("...and writes it back empty", cleared.get("written"), 0)
check("...on the strip face", cleared.get("wears"), "strip")
check("...which offers the Timeline pill to leave it", cleared.get("toggle"), True)
check("switching it off starts one blank shot", cleared.get("back"), 1)
check("...with nothing written in it", cleared.get("prompt"), "")
check("...and the face is that shot's editor", cleared.get("backWears"), "shot")
check("...and the strip still draws once a second is added", empty.get("added"), 2)

# ---- Clear ------------------------------------------------------------------
#
# One control, one line: what you wrote for this scene goes, what you set up for
# this machine stays. Both halves are checked, because getting either wrong is
# what makes the button unusable — one loses the setup, the other does nothing.
clear = report.get("clear", {})
check("the strip face carries Clear", clear.get("onStrip"), True)
check("...and so does the lone shot's", clear.get("onLoneShot"), True)
check("one press only asks", clear.get("armedLabel"), "Really clear?")
check("...and changes nothing", clear.get("survivesOnePress"), 2)
check("clearing keeps the machine",
      clear.get("kept"),
      {"models": "fl2va.safetensors", "turbo": "turbo.safetensors", "loras": 1,
       "aspect": "9:16", "short_edge": 512})
check("...and empties the piece",
      clear.get("emptied"),
      {"prompt": "", "soundscape": "", "music": "", "assets": 0, "cast": 0,
       "cards": 1, "cardPrompt": "", "lane": 0})
check("...leaving nobody mirrored onto the blank card", clear.get("cardCast"), 0)
check("...in the blob the node queues", (clear.get("blob") or {}).get("prompt"), "")
check("...which casts nobody", (clear.get("blob") or {}).get("subjects"), None)
check("...and lays no sound", (clear.get("blob") or {}).get("sound"), None)
check("...which keeps its weights", ((clear.get("blob") or {}).get("models") or {}).get("fl2va"),
      "fl2va.safetensors")
check("...and leaves no set, no storyboard words and no stamp of the last film",
      {key: (clear.get("blob") or {}).get(key) for key in ("sets", "storyboard_carries", "cut")},
      {"sets": None, "storyboard_carries": None, "cut": None})
check("...but keeps how the storyboard holds and how the bench stages",
      {key: (clear.get("blob") or {}).get(key) for key in ("storyboard", "staging_say")},
      {"storyboard": "all", "staging_say": "own"})
check("a piece with only a set on the bench can be cleared", clear.get("setOnlyClearable"), True)
check("...and the set goes", clear.get("setOnlyBlob"), None)
check("an emptied piece has nothing left to clear", clear.get("disabledAfter"), True)
check("clearing from the lone shot empties it too", clear.get("loneEmptied"), "")
check("...and keeps the weights there as well", clear.get("loneKept"), "fl2va.safetensors")

# ---- the LoRA stack ---------------------------------------------------------
#
# One chip, four things to do to a LoRA: mute it, re-weight it, swap the file
# under it, drop it. The mute is the one this section exists for — it is what
# makes "is this LoRA the problem" a question you can ask twice.
loras = report.get("loras", {})
check("the shot face names its LoRAs", loras.get("named"), ["glow", "turbo"])
check("clicking a name mutes it", loras.get("muted"), False)
check("...and keeps everything set up on it",
      loras.get("stillThere"), {"count": 2, "strength": 0.8, "triggers": 1})
check("...takes it off the checkpoint", loras.get("active"), 1)
check("...and its trigger words off the prompt", loras.get("triggers"), 0)
check("...in the blob the node queues", loras.get("serialized"), False)
check("...and the same click brings it back", loras.get("backOn"), True)
check("the strip names the piece's stack too", loras.get("onStrip"), ["glow", "turbo"])
check("...and mutes from there", loras.get("stripMuted"), False)
check("...which is one fewer in the run", loras.get("stripActive"), 1)
check("a swap keeps the slot and takes the new file's setup",
      loras.get("swapped"),
      {"order": ["c.safetensors", "b.safetensors"], "strength": 0.55,
       "modes": ["fl2va"], "muted": False, "triggers": ["trig"]})
check("...and swapping onto one already in the stack is a removal",
      loras.get("swappedOntoTwin"), ["b.safetensors"])

# Controls that write through an owner's callback still move what they draw.
# ---- the face rule ----------------------------------------------------------

faces = report.get("faces", {})
check("one shot and nothing else wears the shot's editor",
      faces.get("lone"), {"wears": "shot", "grow": True})
check("...and a version-1 blob lifts into exactly that",
      faces.get("legacy"), {"wears": "shot", "grow": True})
# Each of these is still one segment. What takes the strip is that the one-shot
# face has nowhere to show them — and a face that hides a queued field is worse
# than a face that is bigger than it needs to be.
for name, what in [("globalPrompt", "a standing prompt"),
                   ("pool", "a reference pool"),
                   ("globalLoras", "LoRAs on every shot"),
                   ("soundscape", "a soundscape"),
                   ("music", "a score")]:
    check(f"one shot plus {what} wears the strip",
          faces.get(name), {"wears": "strip", "grow": False})
check("two shots wear the strip", faces.get("twoShots"), {"wears": "strip", "grow": False})
check("a piece of one supplied clip wears the strip — there is no shot to show",
      faces.get("oneClip"), {"wears": "strip", "grow": False})

# The panel is the writing area, not just the box inside it.
claim = report.get("claim", {})
check("clicking the panel's dead space puts the caret in the box",
      claim.get("panelItself"), True)
check("...but the pill row keeps its own clicks", claim.get("pills"), False)
check("...and so does a control", claim.get("aButton"), False)

# The piece-view toggle: the only way to the piece's own controls while the
# piece is one shot, and the way back once you are there.
pins = report.get("pinnedShot", {})
PINNED = ["styles/pinned.safetensors"]
check("a one-shot piece saved with a pin on the piece opens on the shot",
      pins.get("stuck"), {"wears": "shot", "piece": [], "shot": PINNED})
check("the strip window puts the pin on the piece and leaves the way back",
      pins.get("open"), {"reel": True, "onPiece": PINNED, "toggle": True})
check("a pin muted in the window is muted on the shot", pins.get("muted"), [False])
check("a pin comes off in the window",
      pins.get("unpinned"), {"record": [], "buttons": 0})
check("closing the window goes back to the shot, which keeps the LoRA",
      pins.get("closed"), {"wears": "shot", "piece": [], "shot": PINNED})
check("...and the piece is written without it", pins.get("written"), [])
check("a LoRA put on the piece by hand still holds the strip", pins.get("held"), "strip")

view = report.get("pieceView", {})
check("the shot face offers the toggle", view.get("shotFaceOffers"), True)
check("pinned, one shot wears the strip", view.get("pinnedWears"), "strip")
check("...and offers the way back", view.get("stripFaceOffersWayBack"), True)
check("two shots hide it — there is no shot face to go back to",
      view.get("manyShotsHideIt"), True)
check("clicking it pins the node, not the blob", view.get("clickPinned"), True)
check("...switches the face", view.get("clickSwitchedFace"), "strip")
check("...and writes nothing the render reads", view.get("blobUntouched"), True)
check("clicking it again comes back to the shot",
      (view.get("backAgain") or {}).get("wears"), "shot")
check("...leaving the property as it found it",
      (view.get("backAgain") or {}).get("pinGone"), True)

menu = report.get("castMenu", {})
check("the @ menu groups the cast as who is in the piece",
      "In this piece" in (menu.get("heads") or []), True)
check("...a member the sentence writes shows what they are made of",
      (menu.get("subs") or {}).get("@vera"), "cropped hair")
check("...and one it does not says so",
      (menu.get("subs") or {}).get("@ben"), "cast, not in this prompt yet · a tall man")

door = report.get("fsDoor", {})
check("the shot face carries a way into the shell", door.get("onShot"), True)
check("...and so does the strip face", door.get("onStrip"), True)
check("...but a card's editor does not — there is no node to draw over",
      door.get("notInACard"), True)
check("the node's own menu carries it too", door.get("inTheMenu"), True)

fold = report.get("castFold", {})
check("a face starts the shelf folded, cast or not", fold.get("faceRows"), 0)
check("...with a plain count while everybody is in the sentence", fold.get("plain"), False)
check("...and an amber one when somebody is not", fold.get("look"), True)
check("a press on a name brings it up", (fold.get("opened") or {}).get("rows"), 1)
check("...on that member, and nobody else", (fold.get("opened") or {}).get("onThem"), True)
check("...with the chevron that shuts them", (fold.get("opened") or {}).get("hasShut"), True)
check("their chevron shuts the card and leaves the shelf",
      (fold.get("afterShut") or {}).get("rows"), 1)
check("...with nobody open on it", (fold.get("afterShut") or {}).get("open"), None)
check("a name nobody answers to leaves the shelf where it was",
      fold.get("strangerIgnored"), True)
check("the rail's tool brings it up", fold.get("toggledUp"), 1)
check("...and folds it again", fold.get("toggledDown"), 0)

card = report.get("castCard", {})
check("a card in the Timeline window carries the Cast tool (#124)", card.get("tool"), True)
check("...wearing the head count", card.get("toolCount"), True)
check("...with its shelf folded until asked for", card.get("folded"), 0)
check("a name pressed in the card opens them on the card's own shelf",
      card.get("opened"), ["vera"])
check("...where her picture is, though it lives in the piece's pool",
      card.get("tiles"), ["ref-1"])

# The same fold, after the face's editor was rebuilt under the open shell —
# which is what applying a preset that carries a strip does. Folded is every
# editor's default, so the replacement starts folded with nothing to be told.
rebuilt = report.get("castRebuilt", {})
check("the shell opens on the simple view", rebuilt.get("simple"), True)
check("...so the shelf is folded", rebuilt.get("foldedRows"), 0)
check("...with the Cast tool still on the rail", rebuilt.get("toolOnRail"), True)
check("...wearing the head count", rebuilt.get("toolCount"), True)
check("an editor rebuilt under it starts folded too", rebuilt.get("rebuiltFolded"), 0)
check("...and a press on a name brings the shelf up", rebuilt.get("pressedUp"), 1)
check("...on the member whose name was pressed", rebuilt.get("onThem"), "vera")

grew = report.get("grew", {})
check("writing the next shot adds a card", grew.get("cards"), 2)
check("...leaves the first one's prompt where it was", grew.get("firstKept"), "a lighthouse")
check("...does not promote it to the piece's standing prompt",
      grew.get("piecePromptStillEmpty"), True)
check("...opens the new card's seam the way the strip does",
      grew.get("secondContinues"), True)
check("...and narrates it by opening the strip rather than swapping the face",
      grew.get("windowOpened"), True)
check("...after which the face is the strip", grew.get("faceNow"), "strip")

controls = report.get("controls", {})
check("the route badge in the window changes the route", controls.get("route"), "fl2va")
check("...and the window redraws it", controls.get("badgeMoved"), True)

# A piece that opens on footage, and the placeholder rule that lets it.
first = report.get("clipFirst", {})
check("a timeline whose first card is a clip mounts", first.get("mounted"), True)
if "opening.mp4" not in (first.get("modal") or ""):
    FAILURES.append("the timeline modal does not name the clip it opens on")


# "@" in the global prompt: the pool handle is a chip, which is what says the
# box is the same one a segment has rather than a textarea.
global_prompt = report.get("globalPrompt", {})
check("a pool citation in the global prompt is a chip", global_prompt.get("chips"), ["ref-1"])
check("...and the prose around it is still there", global_prompt.get("text"), True)

# A wrapper the engine put in the box costs neither the line it stands for nor
# the chip inside it.
nested = report.get("nested", {})
check("a block in the prompt box reads back as the newline it is",
      nested.get("read"), "first line\nsecond line about @img-1")
check("...but one around the whole content is not a blank first line",
      nested.get("wrapped"), "all of it")

# The pool shelf: where each piece reference is used, kept true while the card
# that cites it is being written rather than only after the window closes.
shelf = report.get("poolShelf", {})
check("a pool reference nothing cites says so", shelf.get("idle"), True)
check("...and writing its handle into a card lands in that card's prompt",
      shelf.get("wrote"), "shot 1 @ref-1")
check("...which the shelf reports without waiting for the window to close",
      shelf.get("live"), True)

double = report.get("poolDouble", {})
check("a piece reference attached to a card in its own right names that card",
      double.get("says"), True)
check("...rather than reporting a picture plainly in use as unused",
      double.get("notIdle"), True)

# A rewrite writes what it returned and nothing else.
audio = report.get("audioKept", {})
check("a reply with no soundscape leaves the one that was typed",
      audio.get("soundscape"), "surf on shingle")
check("...and the score with it", audio.get("music"), "a low drone")
check("a reply that carries a soundscape still writes it",
      audio.get("written"), "wind over the lamp")
check("...without blanking the score it said nothing about",
      audio.get("musicStill"), "a low drone")

check("switching to an image model rebuilds the body",
      report.get("switch", {}).get("image"), "PreStageEditor")
check("and switching back rebuilds it again",
      report.get("switch", {}).get("back"), "PreStageEditor")
# Krea's 1024 is inside MiniMax H3 Image's range, so it is kept on the way back.
check("the short edge lands inside each arch's own range",
      report.get("switch", {}).get("edges"), [1024, 1024])
check("the prompt survives the round trip",
      report.get("switch", {}).get("promptKept"), True)
check("the rebuilt body is not empty",
      report.get("switch", {}).get("rendered"), True)

placement = report.get("placement", {})
check("the popover is placed against the pill that opened it",
      (placement.get("placed") or {}).get("top"), "592px")
check("the row under it is redrawn and the pill it was placed against is gone",
      placement.get("anchorGone"), True)
check("...and the popover stays where it was rather than jumping to the corner",
      placement.get("after"), placement.get("placed"))

# The seed: fixed on arrival, and the last queued one always reachable.
seed = report.get("seed", {})
check("a fresh node opens on a fixed seed", seed.get("control"), "fixed")
# Not the schema's 0. There is no seed known to be better for H3 — the one study
# of "golden" seeds reports different winners per model, and none for this one —
# so the fix is not a better constant, it is not being a constant: 0 was the same
# 0 for everybody, and with the control pinned to "fixed" it stays for the whole
# session. A saved workflow is unaffected, because its widget values land after
# `nodeCreated`.
check("...on a seed of its own rather than the schema's",
      (seed.get("fresh") != 0, seed.get("fresh") != seed.get("twin")), (True, True))
check("the way back to the last seed is on the row from the start",
      seed.get("beforeQueue"), True)
check("...inert until something has been queued", seed.get("beforeQueueOff"), True)
check("after a queue it offers the seed that ran", seed.get("afterQueue"), True)
check("...and clicking it puts that seed back", seed.get("restored"), 4242)
check("...after which it is inert again", seed.get("thenOff"), True)
# #73: the seed moved inside the queue call; the pill has to say so without
# waiting for some other redraw.
check("the pill shows the seed the node holds after the queue rolled it",
      str(seed.get("shown")), str(seed.get("rolled")))


# ---- the cast, on the node face ---------------------------------------------
cast = report.get("cast") or {}
check("the cast is on the rail", cast.get("onRail"), True)
check("and is not gated on having attached anything", cast.get("railEnabled"), True)
check("the shelf is folded until it is asked for", cast.get("shelfBefore"), 0)
check("...with nobody on it", cast.get("beforePress"), 0)
check("a press of the rail puts the shelf up", (cast.get("railOpened") or {}).get("shelf"), 1)
check("...and casts nobody", (cast.get("railOpened") or {}).get("cards"), 0)
check("a second press folds it", (cast.get("railFolded") or {}).get("shelf"), 0)
check("...still with nobody cast", (cast.get("railFolded") or {}).get("cards"), 0)
check("the shelf's own button casts the first person", cast.get("afterPress"), 1)
check("...and the rail counts them", cast.get("count"), "1")
check("a subject nobody cites says so", cast.get("idleBefore"), 1)
check("and clicking that is what cites her", cast.get("idleAfter"), 0)
pop = report.get("resolutionPopover") or {}
for mode in ("two_pass", "direct", "redetail"):
    check(f"the resolution popover opens on {mode}",
          (pop.get(mode) or {}).get("appeared"), True)
# Two family rows past native, plus the backend's own.
check("...offering all three finishes",
      (pop.get("two_pass") or {}).get("rows"), 3)

check("the shelf does not redraw under the caret", cast.get("survived"), True)
check("and redraws once the field is left", cast.get("rebuilt"), True)
check("the citation lands in the prompt",
      "@anna" in (cast.get("prompt") or ""), True)
check("she is described in words alone, with no reference behind her",
      (cast.get("subjects") or [{}])[0].get("description"),
      "a woman in her thirties, close-cropped hair")
check("and rides in the blob the node writes",
      (cast.get("subjects") or [{}])[0].get("handle"), "anna")

# Casting somebody attaches files, so removing them has to detach them — on this
# body, whose piece and state are the same object and whose only texts are its
# own. See tests/test_cast_detach.py for the rule itself.
detached = cast.get("detached") or {}
check("removing her takes her own picture off the node, and leaves the one "
      "the prompt writes by hand", detached.get("left"), ["img-2"])
check("...and she is out of the cast", detached.get("cast"), 0)

# ---- a name is a door -------------------------------------------------------
#
# `onCastChip` was wired on the Creator's face and nowhere else, so the Timeline
# window's standing prompt and a card's editor both drew cast chips that changed
# the cursor and did nothing. Every one of these read "false" before the fix, and
# nothing else in this file noticed: the chips render and the sentence queues.
doors = report.get("doors") or {}
check("a cast chip on the node face opens somebody", doors.get("onTheFace"), "true")
# Stagehand's message box is not among them: it is in its own floating window
# on the page, not inside the timeline's.
check("...and so does one in the window's scene and every shot of its script",
      doors.get("inTheWindow"), "true,true,true")
check("...and one in a card of the strip, whose cast is owned a level up",
      doors.get("inACard"), "true")

summon = report.get("summon") or {}
check("clicking a name opens that member", summon.get("opened"), "claymation")
check("a style is a subject like any other, and opens the same shelf",
      summon.get("takes"), "style")
check("a name nobody answers to leaves the shelf as it was",
      summon.get("strangerLeavesItAlone"), "claymation")
check("deleting a style's chip leaves the style on the node",
      summon.get("styleGone"), "anna,claymation")
check("...and its picture with it", summon.get("andItsPicture"), "anna/face.png,styles/clay.webp")

# ---- the reference card -----------------------------------------------------
#
# The chip's four narrowing buttons are one door now, which is what lets the
# simple fullscreen view narrow a reference at all: it hid any of them still
# holding a default, and the default is the answer you are trying to leave.
sheet = report.get("refsheet") or {}
check("a reference's handle is a button", sheet.get("hasDoor"), True)
check("...that opens the card", sheet.get("opened"), True)
check("...leading with what the picture is for, then every narrowing, defaults included",
      sheet.get("offers"),
      "start,end,reference,guide,full,person,object,scene,style,action,match,max")
# A still is a guide — the shape is the shot's question, not the file's, and
# `compile._parse_assets` says the same. What decides the row is the weights:
# on a family with no ControlNet a guide is a file the render ignores.
check("a still can be the drawing the shot is aimed at", sheet.get("guideOpen"), True)
check("...and picking one lands on the asset", sheet.get("takes"), "style")
check("...where the chip then says so without being opened again",
      sheet.get("chipSays"), "style · max")
# The role is a property of the attachment, not of the pill the file was picked
# with — so it moves, and the handle the prompt cites moves with it.
check("a reference narrowed to a part of itself cannot be a whole frame",
      sheet.get("blockedEnd"), True)
check("...and pressing it anyway changes nothing", sheet.get("stillReference"), "reference")
check("whole again, it becomes the frame the shot closes on, handle and all",
      sheet.get("promoted"), "img-1:last_frame:doors/red.png")
check("...and the chip wears the word, which is the door back",
      sheet.get("chipRole"), "end")

# ---- the / menu -------------------------------------------------------------
slash = report.get("slash") or {}
check("slash offers the three sources", slash.get("sources"), "style,cast,refs")
check("...under one head", slash.get("head"), "Bring in")
check("...and nothing else until something is asked",
      slash.get("sources"), "style,cast,refs")
check("typing searches every source at once, with the way to the picker under it",
      slash.get("across"), "lamps/brass.png,door:browse")
check("drilling into references narrows the menu to the input folder",
      slash.get("inRefs"), "Input folder")
check("the style branch lists the catalogue", slash.get("styleRows"), 40)
check("...typing finds the claymation entries", (slash.get("clay") or 0) > 0, True)
check("...by the medium their name opens on",
      "laymation" in (slash.get("clayFirst") or ""), True)
check("...and finds them from the top level too, without choosing Style first",
      slash.get("clayFromEverything"), True)
check("...searching the whole descriptor, not just its lead",
      slash.get("midDescriptor"), True)
check("and the @ menu is untouched by any of it",
      slash.get("mentionStillWorks"), "@")

# ---- casting a look out of the atlas ----------------------------------------
atlas = report.get("atlas") or {}
check("the shipped atlas reads", atlas.get("rows"), 941)
check("a look whose name opens on a number keeps its name",
      atlas.get("handle"), "look_2d_cutout_paper")
check("...and is cast as a style", atlas.get("takes"), "style")
check("...leading the prompt the node is actually showing",
      atlas.get("leads"), "@look_2d_cutout_paper, a woman waits at the gate.")
check("...and not the standing one behind it", atlas.get("standingLeftAlone"), "")
second = atlas.get("afterSecond") or {}
check("a second look replaces the first in the sentence",
      second.get("prompt"), "@claymation_animation_with, a woman waits at the gate.")
check("...and on the piece", second.get("cast"), "claymation_animation_with")
check("...taking the first one's picture with it",
      second.get("files"), second.get("cited"))
# The frame is cited where the pack ships it, not copied into ComfyUI/input —
# a copy per look ever cast used to pile up in the picker forever.
check("...and a look's frame is cited, not copied into the input folder",
      str(atlas.get("cited") or "").startswith("atlas:"), True)

passed(f"the frontend loads and all {len(report['nodes'])} bodies mount")

# The upscale bench's locator. The size behind it comes off the probe, so the
# square it draws is the square the server cuts — and the thumbnail under it is
# inert, which is what ends the repaint loop that froze the tab (2026-09-06).
locator = report.get("upscaleLocator", {})
check("the thumbnail arriving repaints nothing", locator.get("stillSameColumn"), True)
check("the locator square is 384 of 1920 across", locator.get("width"), "20%")
check("...and 384 of 1080 down", locator.get("height"), f"{384 / 1080 * 100}%")

# The loupe: the room that replaced the browser's own fullscreen.
loupe = report.get("loupe", {})
check("a picture opens fitted to the room", loupe.get("opened"), "42%")
check("...and 1:1 is one pixel to one pixel", loupe.get("actual"), "100%")
check("Compare puts the rail up", loupe.get("railUp"), True)
# Structure and tone, three strengths and, for a still, the processing scale. A
# clip's rail has no scale: its history has to run at the frame's own size.
check("...with the refiner's dials on it", loupe.get("dials"), 6)
check("...and the compared square is what is on the glass",
      "600" in loupe.get("estimate", ""), True)

# A render of this pack's compares against the same render with the refiner
# flipped, not against itself refined twice.
twin = report.get("twin", {})
check("the press renders the other version", twin.get("label"),
      "Render it without the refiner")
check("...with no dials over it, because taking the pass out has no settings",
      twin.get("dials"), 0)
check("the pre-stage's aspect pill takes the shape of an attached picture, and lets go of it",
      report.get("aspectFrom"), ["img-2", None])
check("the pre-stage's aspect pill opens its grid",
      (report.get("aspectPill", {}).get("found"), (report.get("aspectPill", {}).get("tiles") or 0) > 0),
      (1, True))
check("...and it says what the render did run", "natural" in twin.get("said", ""), True)
check("...asking for the refiner off, on this file",
      {key: twin.get("asked", {}).get(key) for key in ("filename", "on", "block")},
      {"filename": "renders/shot.png [output]", "on": False, "block": None})
check("the file it wrote goes on the other half of the seam", twin.get("boxUp"), True)
check("...over the whole frame rather than a square", twin.get("width"), "100%")
check("...with each half named for what it is", twin.get("tags"),
      ["Refiner on", "Refiner off"])
