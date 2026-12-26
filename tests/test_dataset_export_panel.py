"""The Dataset bench's export panel, mounted.

    python3 tests/test_dataset_export_panel.py

The real panel over a bench that is a plain object and a server that is a
script. What is held: nothing can be written before the set is saved and
planned, what stands in the way is said and shuts the button, an answer for a
set that has moved on is dropped, and a press goes out, can be stopped, and
says where the folder is.

Needs node, and skips itself without it.
"""

import json
import os
import shutil
import subprocess
import tempfile

import layout
from domshim import DOM
from harness import check, passed

layout.skip_without_node()

API = """
const listeners = {};
export const api = {
  clientId: "tab", apiURL: (u) => u,
  addEventListener(name, fn) { (listeners[name] ??= new Set()).add(fn); },
  removeEventListener(name, fn) { listeners[name]?.delete(fn); },
  async fetchApi(url, options) {
    if (String(url).startsWith("/continuity/families")) {
      const body = (await import("node:fs")).readFileSync(new URL("./families.json", import.meta.url), "utf8");
      return { ok: true, status: 200, json: async () => JSON.parse(body) };
    }
    const given = options?.body ? JSON.parse(options.body) : null;
    const [status, answer] = await globalThis.server(String(url), given) ?? [200, {}];
    return { ok: status < 400, status, json: async () => answer };
  },
  async getUserData() { return { status: 404, json: async () => null }; },
  async storeUserData() { return { status: 200 }; },
};
globalThis.fire = (name, detail) => { for (const fn of [...listeners[name] ?? []]) fn({ detail }); };
"""

CHECK = r"""
await import("./dom.mjs");
const { ExportPanel, comesTo } = await import("./web/creator/datasetexport.js");
const out = {};
const asked = [];
const rest = () => new Promise((done) => setTimeout(done, 5));
const every = (node, found = []) => { for (const kid of node.children ?? []) { found.push(kid); every(kid, found); } return found; };
const words = (node) => [node, ...every(node)].map((one) => one.textContent).filter(Boolean).join(" | ");
const press = (panel, text) => every(panel.root).find((one) => one.tagName.toLowerCase() === "button" && words(one).includes(text));
const shut = (button) => Boolean(button.disabled || button.attrs.disabled !== undefined);
const click = (button) => { for (const fn of button.listeners.click ?? []) fn({ currentTarget: button, target: button }); };

const doc = { id: "mara", rev: 3, shown: "h3", models: ["h3", "krea2"], trainer: "fizgig", size: "0.25", files: [{ id: "f1", file: "clips/a.mp4" }] };
const bench = {
  doc, side: "export", unsaved: true, stuck: null, run: null, checks: [],
  model: (id = doc.shown) => ({ label: id, takes: id === "h3" ? ["image", "video", "audio"] : ["image", "video"] }),
  setup: { section: (name, kids) => { const { el } = globalThis.dom; return el("section", {}, [el("h3", { text: name }), ...kids]); } },
  edit(change) { change(doc); }, show(id) { doc.shown = id; }, gather(ids) { out.gathered = ids; },
  async save() { bench.unsaved = false; },
};
globalThis.dom = await import("./web/creator/dom.js");
const clip = { file: "f1", folder: "mara", name: "a", as: "clip", seconds: 4.458, frames: 107, width: 640, height: 384, sound: true };
let plan = [clip];
globalThis.server = async (url, given) => {
  asked.push([url, given]);
  if (url.endsWith("/plan")) return [200, { rows: plan }];
  if (url.endsWith("/export")) return [200, { prompt_id: "p1" }];
  return [200, {}];
};

const panel = new ExportPanel(bench);
panel.render(); await rest();
out.unsaved = [asked.length, shut(press(panel, "Write the folder"))];
bench.unsaved = false;
await panel.refresh();
out.planned = [asked.length, asked[0][1], words(panel.files), shut(press(panel, "Write the folder"))];
await panel.refresh();
out.once = asked.length;

bench.checks = [{ check: "no_caption", stop: true, model: "krea2", files: ["f1"] }, { check: "cut", stop: false, model: "h3", files: ["f1"] }];
panel.paint();
out.others = [panel.stops.hidden, shut(press(panel, "Write the folder"))];
bench.checks = [{ check: "gone", stop: true, files: ["f1"] }];
panel.paint();
out.stopped = [panel.stops.hidden, shut(press(panel, "Write the folder"))];
click(press(panel, "Files: 1"));
bench.checks = [];
doc.rev = 4; plan = [{ ...clip, problem: "too_small" }];
await panel.refresh();
out.problem = [words(panel.stops), shut(press(panel, "Write the folder"))];

// An answer that comes after the set was changed again.
let late;
doc.rev = 5;
globalThis.server = async (url, given) => (url.endsWith("/plan") ? new Promise((done) => { late ??= () => done([200, { rows: [] }]); if (doc.rev === 6) done([200, { rows: [clip] }]); }) : [200, {}]);
const first = panel.refresh();
await rest();
doc.rev = 6;
await panel.refresh();
late(); await first;
out.late = panel.rows.length;

const sent = [];
globalThis.server = async (url, given) => { sent.push([url, given]); return [200, url.endsWith("/export") ? { prompt_id: "p1" } : url.endsWith("/plan") ? { rows: [clip] } : {}]; };
click(press(panel, "Write the folder")); await rest();
out.sent = sent.find(([url]) => url.endsWith("/export"))?.[1];
fire("progress_state", { prompt_id: "p1", nodes: { a: { value: 500, max: 1000 } } });
out.share = panel.going.share;
fire("executed", { prompt_id: "p1", output: { continuity: [{ path: "/out/mara/h3", folder: "continuity/datasets/mara/h3", files: 1, counts: {} }] } });
await rest();
out.done = words(panel.end);
click(press(panel, "Open folder")); await rest();
out.revealed = sent.at(-1);

click(press(panel, "Write the folder")); await rest();
click(press(panel, "Stop")); await rest();
out.halted = sent.some(([url]) => url === "/interrupt");
fire("execution_interrupted", { prompt_id: "p1" }); await rest();
out.after = [panel.going, panel.failed, shut(press(panel, "Write the folder"))];
click(press(panel, "Write the folder")); await rest();
fire("execution_error", { prompt_id: "p1", exception_message: "a.mp4 could not be exported" }); await rest();
out.failed = words(panel.end).includes("a.mp4 could not be exported");
out.lines = [clip, { ...clip, as: "picture", copied: true }, { ...clip, as: "still" }, { ...clip, as: "voice" }, { problem: "unreadable", why: "x" }, { ...clip, as: "picture", copied: true, mask: "own" }].map(comesTo);
console.log("@@" + JSON.stringify(out));
process.exit(0);
"""

stage = tempfile.mkdtemp(prefix="dataset-panel-")
layout.copy_web(os.path.join(stage, "pack", "web"))


def put(where, text):
    os.makedirs(os.path.dirname(where), exist_ok=True)
    with open(where, "w", encoding="utf-8") as handle:
        handle.write(text)


here = os.path.join(stage, "pack")
put(os.path.join(stage, "scripts", "api.js"), API)
put(os.path.join(stage, "scripts", "app.js"), "export const app = { registerExtension() {}, extensionManager: null };")
put(os.path.join(stage, "scripts", "widgets.js"), "export const ComfyWidgets = {};")
put(os.path.join(stage, "scripts", "families.json"), layout.catalog_json())
put(os.path.join(here, "dom.mjs"), DOM)
put(os.path.join(here, "check.mjs"), CHECK)
ran = subprocess.run(["node", "check.mjs"], cwd=here, capture_output=True, text=True, timeout=25)
line = next((line for line in ran.stdout.splitlines() if line.startswith("@@")), None)
if line is None:
    raise RuntimeError(f"the panel did not run:\n{ran.stdout[-1500:]}\n{ran.stderr[-3000:]}")
out = json.loads(line[2:])
shutil.rmtree(stage, ignore_errors=True)

check("an unsaved set is not planned, and cannot be written", out["unsaved"], [0, True])
check("a saved one is, for the model on screen", (out["planned"][:2], out["planned"][3]), ([1, {"id": "mara", "for": "h3"}], False))
check("with what goes where", [bit in out["planned"][2] for bit in ("Clips: 1", "mara/", "Files: 1")], [True] * 3)
check("and not twice for one save", out["once"], 1)
check("another model's stop is none here, nor is a warning", out["others"], [True, False])
check("a stop shuts the button", out["stopped"], [False, True])
check("and leads to its files", out["gathered"], ["f1"])
check("so does what the plan found", ("32 pixels" in out["problem"][0], "a.mp4" in out["problem"][0], out["problem"][1]), (True, True, True))
check("a late answer is dropped", out["late"], 1)
check("a press sends the set and the model", (out["sent"]["id"], out["sent"]["for"]), ("mara", "h3"))
check("the bar follows", out["share"], 0.5)
check("the folder is named when it is done", "/out/mara/h3" in out["done"], True)
check("and can be opened", out["revealed"], ["/continuity/reveal", {"root": "output", "subfolder": "continuity/datasets/mara/h3"}])
check("Stop interrupts it, which is no failure", (out["halted"], out["after"]), (True, [None, None, False]))
check("a failure is said", out["failed"], True)
check("a file's line", out["lines"], ["4.46 s at 24 fps, 107 frames, 640 × 384, with sound", "Copied as it is, 640 × 384", "One still, 640 × 384",
                                      "4.46 s of sound", "The file could not be read: x", "Copied as it is, 640 × 384, with its mask"])
passed("the export panel says what it will write, and writes it")
