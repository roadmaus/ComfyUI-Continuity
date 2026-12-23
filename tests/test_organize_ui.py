"""The Organize list: what it marks, what it passes over, and what it asks
before anything is deleted.

    python3 tests/test_organize_ui.py

All model names here are fictitious. Skips itself without node.
"""

import domshim
import layout
from harness import check, passed

layout.skip_without_node()

API = """
import { readFileSync } from "node:fs";
const store = new Map();
globalThis.__userdata = store;
globalThis.__posts = [];
globalThis.__archived = [];
const file = (name, size, count, last = 0) => ({ name, size, mtime: 1000, count, last });
globalThis.__files = {
  loras: [file("new.safetensors", 3e9, 12, 5000), file("chars/old.safetensors", 1e9, 0),
          file("chars/older.safetensors", 2e9, 0), file("worn.safetensors", 1e9, 0),
          file("star.safetensors", 1e9, 0)],
  diffusion_models: [file("h3/base.safetensors", 9e9, 4, 5000), file("h3/unused.gguf", 8e9, 0)],
};
const folders = (kind) => {
  const names = globalThis.__files[kind].map((entry) => entry.name);
  const all = [...new Set(names.filter((name) => name.includes("/")).map((name) => name.split("/")[0]))];
  return [{ path: "", count: names.length },
          ...all.map((path) => ({ path, count: names.filter((name) => name.startsWith(path + "/")).length }))];
};
export const api = {
  apiURL: (u) => u,
  addEventListener() {}, removeEventListener() {},
  async fetchApi(url, init) {
    const [path, query] = String(url).split("?");
    const asked = new URLSearchParams(query || "");
    const sent = init?.body ? JSON.parse(init.body) : null;
    let body = {};
    if (path === "/continuity/families") {
      body = JSON.parse(readFileSync(new URL("./families.json", import.meta.url), "utf8"));
    } else if (path === "/continuity/settings") {
      body = { settings: { weights: { h3: { fl2va: "h3/base.safetensors" } } } };
    } else if (path === "/continuity/organize") {
      body = { files: globalThis.__files[asked.get("kind")], archived: globalThis.__archived, archive: ["/models/continuity_archive/loras"], since: 900, reading: globalThis.__reading ?? null };
    } else if (path.startsWith("/continuity/organize/")) {
      globalThis.__posts.push([path.split("/").pop(), sent.kind, sent.names]);
      if (path.endsWith("plan")) body = { files: sent.names.length, sidecars: 7, bytes: 3 * 1024 ** 3 };
      else if (path.endsWith("archive")) {
        const [from, to] = sent.archived ? [globalThis.__archived, globalThis.__files[sent.kind]]
          : [globalThis.__files[sent.kind], globalThis.__archived];
        for (const name of sent.names) to.push(...from.splice(from.findIndex((entry) => entry.name === name), 1));
        body = { done: sent.names, sidecars: 1, bytes: 1, failed: [] };
      } else {
        const stuck = sent.names.filter((name) => name === globalThis.__stuck);
        const gone = sent.names.filter((name) => name !== globalThis.__stuck);
        globalThis.__files[sent.kind] = globalThis.__files[sent.kind].filter((entry) => !gone.includes(entry.name));
        body = { done: gone, sidecars: 7, bytes: 3 * 1024 ** 3,
                 failed: stuck.map((name) => ({ name, error: "in use by another process" })) };
      }
    } else if (path === "/continuity/loras_named") {
      body = { loras: sent.names.map((name) => ({ name, title: "Title of " + name })), missing: [], folders: [] };
    } else if (path === "/continuity/loras" || path === "/continuity/weights") {
      const kind = asked.get("kind") || "loras";
      const rows = globalThis.__files[kind].map(({ name, size }) =>
        ({ name, size, base: name.split("/").pop().replace(/[.][^.]+$/, "") }));
      body = { loras: rows, rows, folders: folders(kind), matched: rows.length, truncated: false };
    }
    return { ok: true, status: 200, json: async () => body };
  },
  async getUserData(name) {
    return store.has(name) ? { status: 200, json: async () => JSON.parse(store.get(name)) }
      : { status: 404, json: async () => null };
  },
  async storeUserData(name, value) { store.set(name, JSON.stringify(value)); return { status: 200 }; },
};
store.set("continuity.loras.json", JSON.stringify({
  folder: "", favorites: ["star.safetensors"], used: { "worn.safetensors": { strength: 1, at: 5e6 },
                                                        "chars/old.safetensors": { strength: 1, at: 0 } },
  pinned: { model: "chars/old.safetensors" },
}));
"""

SCRIPT = domshim.DOM + """
import { openLoras } from "./web/creator/loras.js";

const all = (cls, node = document.body, out = []) => {
  if (String(node.className || "").split(" ").includes(cls)) out.push(node);
  for (const child of node.children ?? []) all(cls, child, out);
  return out;
};
const one = (cls, node) => all(cls, node)[0];
const click = (node, event = {}) => {
  if (!node) throw new Error("nothing to click");
  for (const fn of node.listeners?.click ?? []) fn({ stopPropagation() {}, preventDefault() {},
                                                      currentTarget: node, target: node, ...event });
};
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 0)); };
const prefs = () => JSON.parse(globalThis.__userdata.get("continuity.loras.json"));

let pane = document.body;
const rows = () => all("mmc-org-row", pane);
const names = () => rows().map((row) => row.attrs.title);
const marked = () => rows().filter((row) => row.attrs["aria-checked"] === "true").map((row) => row.attrs.title);
const row = (name) => rows().find((node) => node.attrs.title === name);
const says = () => one("mmc-slots", one("mmc-org", pane)).textContent;
const button = (label) => all("mmc-ghost", one("mmc-org", pane)).find((node) => node.textContent === label);
const del = () => one("mmc-del", one("mmc-org", pane));
const folder = (label) => click(all("mmc-gal-folder", pane).find(
  (node) => one("mmc-gal-folder-name", node).textContent === label));
const out = {};

let changed = 0;
const state = { assets: [], loras: [{ name: "new.safetensors", strength: 1 }, { name: "chars/old.safetensors", strength: 1 }] };
openLoras({ state, onChange() { changed += 1; } });
await settle();
click(one("mmc-organize"));
await settle();

out.order = names();
out.used = rows().map((node) => one("mmc-org-used", node).textContent);
out.titled = one("small", row("chars/older.safetensors")) ?? all("mmc-org-words", row("chars/older.safetensors"))[0]
  .children[1].textContent;
click(all("mmc-org-col").find((node) => node.textContent.startsWith("Size")));
out.bySize = names();
click(all("mmc-org-col").find((node) => node.textContent.startsWith("Used")));

// The filter leaves out what was at least set up, and Mark all what is starred
// or on this piece.
click(all("mmc-gal-type").find((node) => node.textContent === "No use found"));
out.unused = names();
click(button("Mark all"));
out.markedAll = marked();

// A run, from the last mark to a shift-click.
click(all("mmc-gal-type").find((node) => node.textContent === "No use found"));
click(row("chars/older.safetensors"));
click(rows()[0]);
click(rows()[2], { shiftKey: true });
out.run = marked().length === 3;
for (const name of marked()) click(row(name));
out.none = [marked(), del().attrs.disabled !== undefined];

// Folder and list agree, and what is marked elsewhere is said.
click(row("star.safetensors"));
folder("chars");
await settle();
out.inFolder = names().sort();
click(row("chars/old.safetensors"));
out.away = says();
click(del());
await settle();
out.asked = [del().textContent, says(), globalThis.__posts.map(([what]) => what)];
// Any change of what is marked takes the question back.
click(row("chars/older.safetensors"));
out.disarmed = del().textContent;
click(row("chars/older.safetensors"));
folder("All folders");
click(row("star.safetensors"));
click(del());
await settle();
click(del());
await settle();
out.deleted = globalThis.__posts.at(-1);
out.left = names().sort();
out.said = says();
out.stack = state.loras.map((entry) => entry.name);
out.changed = changed;
out.notes = [Object.keys(prefs().used), prefs().pinned, prefs().favorites];

// A file that will not go stays marked and says why.
globalThis.__stuck = "chars/older.safetensors";
click(row("chars/older.safetensors"));
click(del());
await settle();
click(del());
await settle();
out.stuck = [marked(), says()];

// Archived files leave the list and the piece, and come back with their star.
click(row("chars/older.safetensors"));
click(row("star.safetensors"));
click(row("new.safetensors"));
click(button("Archive"));
await settle();
out.archived = [names(), says(), state.loras.length, prefs().favorites];
click(all("mmc-gal-type", one("mmc-org-note")).find((node) => node.textContent === "Archived (2)"));
out.away2 = names().sort();
click(row("star.safetensors"));
click(row("new.safetensors"));
click(button("Restore"));
await settle();
out.restored = [names(), says(), globalThis.__posts.at(-1)];
click(all("mmc-gal-type", one("mmc-org-note")).find((node) => node.textContent === "Archived (0)"));
out.whole = names().length;

// Back to the cards, which no longer hold the deleted one.
click(all("mmc-add", one("mmc-org"))[0]);
await settle();
out.cards = all("mmc-lora-name").map((node) => node.textContent).sort();

// ---- checkpoints ------------------------------------------------------------
click(all("mmc-tab").find((node) => node.textContent === "Checkpoints"));
await settle();
pane = one("mmc-weights-panel", all("mmc-weights-panel")[0]);
click(one("mmc-organize", all("mmc-weights-panel").at(-1)));
await settle();
pane = all("mmc-weights-panel").at(-1);
click(button("Mark all"));
out.weights = [names(), marked()];
click(del());
await settle();
click(del());
await settle();
out.weightsDeleted = globalThis.__posts.at(-1);
folder("h3");
click(all("mmc-add", one("mmc-org", pane))[0]);
await settle();
click(all("mmc-close").at(-1));

// ---- it reopens where it was left -------------------------------------------
out.place = [prefs().folder, prefs().place.folders];
document.body.children.length = 0;
openLoras({ state, onChange() {} });
await settle();
pane = document.body;
folder("chars");
await settle();
click(one("mmc-gal-fold"));
click(all("mmc-close").at(-1));
document.body.children.length = 0;
globalThis.__reading = { done: 3, total: 9 };
openLoras({ state, onChange() {} });
await settle();
out.reopened = [one("mmc-gal-menu").hidden, one("mmc-gal-menu").textContent];

// While old renders are being read, a zero is not an answer.
click(one("mmc-organize"));
await settle();
out.reading = [rows().map((node) => one("mmc-org-used", node).textContent),
               all("mmc-gal-type", one("mmc-org-note"))[0].attrs.disabled !== undefined];
click(all("mmc-close").at(-1));

// The card a view was left on, and the two answers that are not one.
const { topOf } = await import("./web/creator/foldertree.js");
const box = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom }) });
const cards = [["a", box(-300, -10)], ["b", box(-5, 280)]];
const grid = (scrollTop, clientHeight) => ({ scrollTop, clientHeight, ...box(0, clientHeight) });
out.tops = [topOf(grid(300, 500), cards), topOf(grid(0, 500), cards), topOf(grid(0, 0), cards) === undefined];
console.log(JSON.stringify(out));
"""

with layout.pack(skip=("atlas",), extra_stubs={"api.js": API}) as target:
    got = layout.in_pack(SCRIPT, target)

check("least used first, and the biggest first among equals", got["order"],
      ["chars/older.safetensors", "chars/old.safetensors", "star.safetensors", "worn.safetensors", "new.safetensors"])
check("a file says how often it ran, or that no use was found", got["used"],
      ["no use found", "no use found", "no use found", "–", "12×"])
check("the sidecar's title joins the filename", got["titled"], "Title of chars/older.safetensors  ·  chars")
check("a heading sorts by its column", got["bySize"][:2], ["new.safetensors", "chars/older.safetensors"])
check("the filter leaves out what somebody set up", got["unused"],
      ["chars/older.safetensors", "chars/old.safetensors", "star.safetensors"])
check("Mark all passes over the starred and the ones on this piece", got["markedAll"], ["chars/older.safetensors"])
check("shift-click marks the run", got["run"], True)
check("with nothing marked there is nothing to delete", got["none"], [[], True])
check("the folder narrows the list", got["inFolder"], ["chars/old.safetensors", "chars/older.safetensors"])
check("what is marked out of sight is said", got["away"], "2 marked · 1.9 GB · 1 of them not shown")
check("Delete asks first, with the server's numbers and what is in use", got["asked"],
      ["Really delete 2?", "7 sidecar files go too, 3.0 GB in all. This cannot be undone. In use here: 1.", ["plan"]])
check("marking another takes the question back", got["disarmed"], "Delete")
check("the second press deletes exactly what is marked", got["deleted"],
      ["delete", "loras", ["chars/old.safetensors"]])
check("...and the list is read again", got["left"],
      ["chars/older.safetensors", "new.safetensors", "star.safetensors", "worn.safetensors"])
check("...and says what it freed", got["said"], "Deleted 1, 3.0 GB freed")
check("a deleted LoRA comes off the piece", (got["stack"], got["changed"]), (["new.safetensors"], 1))
check("...and out of the notes on it", got["notes"], [["worn.safetensors"], {}, ["star.safetensors"]])
check("a file that will not go stays marked, with the reason", got["stuck"],
      [["chars/older.safetensors"], "older.safetensors: in use by another process"])
check("archiving takes files off the list and the piece, and keeps their star", got["archived"],
      [["chars/older.safetensors", "worn.safetensors"], "Archived 2. In use here: 1.", 0, ["star.safetensors"]])
check("the archive lists them", got["away2"], ["new.safetensors", "star.safetensors"])
check("...and gives them back", got["restored"],
      [[], "Restored 2", ["archive", "loras", ["star.safetensors", "new.safetensors"]]])
check("...to the list", got["whole"], 4)
check("the cards come back without what was deleted", got["cards"], ["new", "older", "star", "worn"])
check("the checkpoints have the same list, and the settings' own pick is passed over", got["weights"],
      [["h3/unused.gguf", "h3/base.safetensors"], ["h3/unused.gguf"]])
check("...and delete from their own folder", got["weightsDeleted"], ["delete", "diffusion_models", ["h3/unused.gguf"]])
check("the folders are remembered for each", got["place"], ["", {"diffusion_models": "h3"}])
check("the window reopens in the folder it was left in, sidebar still folded", got["reopened"], [False, "chars"])
check("until the old renders are read a zero is not an answer", got["reading"], [["…"], True])
check("a view is remembered by the card at its top; unscrolled is no card, and a hidden grid is no answer",
      got["tops"], ["b", None, True])

passed("Organize marks, asks and deletes what it says it will, for LoRAs and checkpoints")
