"""The checkpoint browser: the manager's Checkpoints tab, a weights field's
popover with sidecar names and details, and the window it opens.

All model names and metadata here are fictitious.
"""

import domshim
import layout
from harness import check, passed

layout.skip_without_node()

API = """
import { readFileSync } from "node:fs";
const store = new Map();
globalThis.__asked = [];
const rows = [
  {
    name: "minimax/minimaxh3_test_convrot_int8.safetensors", base: "minimaxh3_test_convrot_int8",
    title: "MiniMax H3 Test", version: "convrot int8", base_model: "MiniMax H3", type: "Checkpoint",
    size: 14 * 1024 ** 3, preview: "image", sources: ["civimeta"],
  },
  {
    name: "h3-Q4_K_M.gguf", base: "h3-Q4_K_M", size: 6 * 1024 ** 3, preview: null, sources: ["header"],
  },
];
export const api = {
  apiURL: (u) => u,
  addEventListener() {}, removeEventListener() {},
  async fetchApi(url) {
    const text = String(url);
    globalThis.__asked.push(text);
    let body = {};
    if (text.startsWith("/continuity/families")) {
      body = JSON.parse(readFileSync(new URL("./families.json", import.meta.url), "utf8"));
    } else if (text === "/continuity/settings") {
      body = { settings: {} };
    } else if (text.startsWith("/continuity/weights")) {
      body = { rows, folders: [{path: "", count: 2}, {path: "minimax", count: 1}],
               folder: "", kind: "diffusion_models", matched: 2, truncated: false };
    } else if (text.startsWith("/continuity/loras")) {
      body = { loras: [], folders: [{path: "", count: 0}], folder: "", matched: 0, truncated: false };
    } else if (text.startsWith("/continuity/lora_detail")) {
      body = { name: "h3-Q4_K_M.gguf", size: 6 * 1024 ** 3, mtime: 0, meta: null, showcase: [],
               header: { format: "gguf", metadata: {"general.architecture": "h3"}, tensors: 900,
                         dtypes: {Q4_K: 600, F32: 300}, ranks: [], params: 13.4e9, parts: [] } };
    }
    return { ok: true, status: 200, json: async () => body };
  },
  async getUserData(file) {
    return store.has(file)
      ? { status: 200, json: async () => JSON.parse(store.get(file)) }
      : { status: 404, json: async () => null };
  },
  async storeUserData(file, value) { store.set(file, JSON.stringify(value)); return { status: 200 }; },
};
"""

SCRIPT = domshim.DOM + """
import { openLoras } from "./web/creator/loras.js";
import { openWeightChoice } from "./web/creator/weights.js";
import { fileFace } from "./web/creator/dom.js";

const all = (cls, node = document.body, out = []) => {
  if (String(node.className || "").split(" ").includes(cls)) out.push(node);
  for (const child of node.children ?? []) all(cls, child, out);
  return out;
};
const one = (cls, node) => all(cls, node)[0];
const text = (node) => node?.textContent ?? null;
const fire = (node, type, event = {}) => {
  if (!node) throw new Error("missing target for " + type);
  for (const fn of node.listeners?.[type] ?? []) fn({
    stopPropagation() {}, preventDefault() {}, currentTarget: node, target: node, ...event,
  });
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((done) => setTimeout(done, 0));
};
const out = {};

// The filename face: folder and file as two spans, a bare name as one.
out.face = fileFace("minimax/minimaxh3_test.safetensors").map((node) => [node.className, node.textContent]);
out.bare = fileFace("h3.gguf").map((node) => node.className);

// ---- the manager's Checkpoints tab ----------------------------------------
openLoras({ state: { loras: [], assets: [] }, onChange() {} });
await settle();
const tab = all("mmc-tab").find((node) => node.textContent === "Checkpoints");
out.hasTab = !!tab;
fire(tab, "click");
await settle();
const pane = all("mmc-weights-panel").at(-1);
const cards = all("mmc-lora", pane);
out.cards = cards.map((card) => [text(one("mmc-lora-name", card)), text(one("mmc-lora-sub", card)),
                                 text(one("mmc-weights-file", card)), text(one("mmc-weights-facts", card))]);
out.useInTab = all("mmc-weights-use", pane).length;
out.kindAsked = globalThis.__asked.some((url) => url.includes("kind=diffusion_models"));
// Search reaches the sidecar's title.
fire(one("mmc-search", pane), "input", { target: { value: "convrot" } });
out.searched = all("mmc-lora", pane).length;
fire(one("mmc-search", pane), "input", { target: { value: "" } });
// A card opens the sheet: the GGUF one is a spec sheet read from its header.
fire(one("mmc-lora-art", all("mmc-lora", pane)[1]), "click");
await settle();
const sheet = all("mmc-sheet").at(-1);
out.sheetSpec = all("mmc-sheet-spec-row", sheet).map((row) =>
  [text(one("mmc-sheet-spec-k", row)), text(one("mmc-sheet-spec-v", row))]);
out.sheetAsked = globalThis.__asked.find((url) => url.startsWith("/continuity/lora_detail"));
out.sheetUse = all("mmc-sheet-use", sheet).length;
fire(one("mmc-sheet-close", sheet), "click");
fire(all("mmc-close").at(-1), "click");
await settle();
out.overlaysLeft = all("mmc-overlay").length;

// ---- a weights field's popover ----------------------------------------------
const picks = [];
const anchor = document.createElement("button");
document.body.appendChild(anchor);
const options = ["— none —", "minimax/minimaxh3_test_convrot_int8.safetensors", "h3-Q4_K_M.gguf"];
openWeightChoice(anchor, { kind: "diffusion_models", title: "Ref2VA checkpoint", none: "— none —",
                           options, value: "h3-Q4_K_M.gguf", onPick: (name) => picks.push(name) });
await settle();
const subs = () => all("mmc-opt-sub").map(text);
out.subs = subs();
out.infoMarks = all("mmc-opt-info").length;
// The details mark opens the sheet with a Use button that picks the file.
fire(all("mmc-opt-info")[0], "click");
await settle();
const use = all("mmc-sheet-use").at(-1);
out.useLabel = text(use);
fire(use, "click");
await settle();
out.pickedFromSheet = picks.slice();

// "Browse with previews…" opens the folder as cards with a Use button each.
openWeightChoice(anchor, { kind: "diffusion_models", title: "Ref2VA checkpoint", none: "— none —",
                           options, value: "h3-Q4_K_M.gguf", onPick: (name) => picks.push(name) });
await settle();
fire(all("mmc-opt").find((node) => text(node) === "Browse with previews…"), "click");
await settle();
const browser = all("mmc-weights-panel").at(-1);
const uses = all("mmc-weights-use", browser);
out.browserUses = uses.map(text);
// The field's own file is first, and marked.
out.firstIsCurrent = text(one("mmc-weights-file", all("mmc-lora", browser)[0]));
fire(uses[1], "click");
await settle();
out.picks = picks;
out.overlaysAtEnd = all("mmc-overlay").length;
console.log(JSON.stringify(out));
"""

with layout.pack(skip=("atlas",), extra_stubs={"api.js": API}) as target:
    got = layout.in_pack(SCRIPT, target)

CKPT = "minimax/minimaxh3_test_convrot_int8.safetensors"
check("a folder-qualified filename is two spans, folder first",
      got["face"], [["mmc-weight-dir", "minimax/"], ["mmc-weight-base", "minimaxh3_test.safetensors"]])
check("a bare filename is one span", got["bare"], ["mmc-weight-base"])
check("the manager has a Checkpoints tab", got["hasTab"], True)
check("the tab lists the folder with sidecar titles, versions and file facts", got["cards"], [
    ["MiniMax H3 Test", "convrot int8 · MiniMax H3 · Checkpoint", CKPT, "14.0 GB"],
    ["h3-Q4_K_M", None, "h3-Q4_K_M.gguf", "GGUF · 6.0 GB"],
])
check("the tab browses diffusion_models", got["kindAsked"], True)
check("the tab is browse-only", got["useInTab"], 0)
check("search reaches the sidecar's version", got["searched"], 1)
check("the sheet asks for the file under its kind",
      got["sheetAsked"], "/continuity/lora_detail?name=h3-Q4_K_M.gguf&kind=diffusion_models")
check("a GGUF sheet reads its header as a checkpoint", got["sheetSpec"], [
    ["Precision", "Q4_K (600) + F32 (300)"], ["Format", "GGUF"], ["Architecture", "h3"],
    ["Parameters", "13.4B"], ["Tensors", "900"], ["File size", "6.00 GB"],
])
check("the tab's sheet has no Use button", got["sheetUse"], 0)
check("closing leaves no overlays", got["overlaysLeft"], 0)
check("the popover shows sidecar names under the files that have them",
      got["subs"], ["MiniMax H3 Test · convrot int8"])
check("every file row has a details mark, the none row none", got["infoMarks"], 2)
check("the sheet from a field offers to use the file", got["useLabel"], "Use as Ref2VA checkpoint")
check("using it from the sheet picks it", got["pickedFromSheet"], [CKPT])
check("the browser window has a Use per card, the current one marked",
      got["browserUses"], ["In use", "Use"])
check("the field's own file leads the browser", got["firstIsCurrent"], "h3-Q4_K_M.gguf")
check("using a card picks it and closes the window", got["picks"], [CKPT, CKPT])
check("nothing is left open", got["overlaysAtEnd"], 0)
passed("checkpoints are browsed, described and picked from the weights rows")
