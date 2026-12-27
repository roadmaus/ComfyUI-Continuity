// The Dataset bench: a set of pictures, clips and recordings, and the caption
// each is trained with. This is the shell: the page of sets, the open set, and
// the saving. The design is `specs/dataset-bench-spec.md`.
//
//   - `datasetdoc.js`    the document and everything that may be done to it
//   - `datasetlist.js`   the list and the grid, and the caption editor
//   - `datasetboard.js`  the board: the same files as pictures, and the notes
//   - `datasetpanel.js`  the selected file
//   - `datasetedit.js`   masking a picture
//   - `datasetwords.js`  masking many of them by what is named
//   - `datasetsplit.js`  a sheet into its panels, a clip into pieces
//   - `datasetsift.js`   files that look alike, and poor ones
//   - `datasetsetup.js`  the set: what it teaches, who is in it, its rules
//   - `datasetrun.js`    looking and captioning, one request after another
//   - `datasetexport.js` the folder for the trainer
//   - `datasetchecks.js` what the server's checks say, in words
//   - `datasethand.js`   Stagehand on the bench; its tools are `datasettools.js`
//
// It belongs to no piece. A set outlives any one film, so it is opened from the
// tools and keeps itself in ComfyUI's `user/` folder.
//
// **Saving is not a button.** Every change is sent a moment after it is made,
// one request at a time, and closing waits for the last. The set carries a
// revision: a tab that is behind another is refused, and then this one stops
// saving and asks, because either answer it could pick alone would throw
// somebody's captions away.

import { droppedFiles, el, icon, mark, dragsFiles, mountOverlay } from "./dom.js";
import { datasetCall, datasetMask, kindOf, upload } from "./api.js";
import { openPicker } from "./picker.js";
import { addCrop, addFace, addFiles, blank, byId, CAPTION_FILE, CAPTION_MAX, captioned, History, importCaption, judge, leaveOut, masksAmong, masksInSet, pairs, pairsInSet, partsOf, removeFiles, setMask, splitFile, stripCaptions, typeCaption, unjudged, waiting, whoIn } from "./datasetdoc.js";
import { about, filesWith } from "./datasetchecks.js";
import { canRead, GridView, leftOut, ListView, READS, thumb } from "./datasetlist.js";
import { BoardView } from "./datasetboard.js";
import { EditView } from "./datasetedit.js";
import { wordsButton } from "./datasetwords.js";
import { FAULTS, openAlike, ORDERS, Sift, Sifted } from "./datasetsift.js";
import { FilePanel } from "./datasetpanel.js";
import { ExportPanel } from "./datasetexport.js";
import { SetHand } from "./datasethand.js";
import { canCaption, missing, outdated, Run } from "./datasetrun.js";
import { SetPanel, TEACHES } from "./datasetsetup.js";
import { t } from "./i18n.js";

/** Where a file brought in from this computer lands: the other benches' shelf. */
const SUBFOLDER = "continuity/footage";
/** Which set was open last, on this browser. */
const LAST = "mmc.dataset.last";
/** How the set was looked at last, on this browser: a key of `LOOKS`. */
const LOOKED = "mmc.dataset.look";
const LOOKS = { board: () => t("Board"), grid: () => t("Grid"), list: () => t("List") };
/** How long after a change it is saved, in milliseconds. */
const SAVE_AFTER = 600;

/** The bench, or null. One at a time: it is the room. */
let open = null;

/**
 * Open the Dataset bench.
 *
 * @param {object} [options]
 * @param {Function} [options.back]  where the wordmark goes once it is closed
 * @returns {Promise<void>}  resolves when the bench is closed
 */
export function openDataset(options = {}) {
  if (open) return open.closed;
  open = new Dataset(options);
  open.mount();
  return open.closed;
}

const lastSet = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
const lookLast = () => { try { const held = localStorage.getItem(LOOKED); return held in LOOKS ? held : "list"; } catch { return "list"; } };
const keepLast = (id) => { try { if (id) localStorage.setItem(LAST, id); else localStorage.removeItem(LAST); } catch { /* private window */ } };

/** A picture that trains whole. */
const unmasked = (file) => file.kind === "image" && !file.mask && !file.out;

class Dataset {
  constructor(options) {
    this.back = options.back ?? null;
    this.closed = new Promise((resolve) => { this.resolve = resolve; });
    this.models = [];          // the server's table: {id, label, takes}
    this.sets = null;          // the page of sets, or null while it is read
    this.doc = null;           // the open set
    this.gone = new Set();     // files whose source is no longer there
    this.replaced = new Set(); // files whose source is another one than was looked at
    this.facts = {};           // what was seen in each file: the server's, by id
    this.listener = null;      // whether what is heard can be written down here, and what is missing for it
    this.checks = [];          // what the server's checks found, as of the last save
    this.second = new Map();   // file id -> what Whisper heard in it, where it was asked
    this.trouble = new Map();  // file id -> what went wrong with it in the last run
    this.run = null;
    this.offer = [];           // files just added, to be captioned if asked
    this.brought = [];         // those of them that came with a caption
    this.fresh = false;        // whether those are the set's first
    this.notice = null;
    this.side = "file";        // which panel is beside the list: "file", "set" or "export"
    this.chosen = new Set();
    this.anchor = null;        // where a shift-click's run starts
    this.filter = "all";
    this.editing = null;       // the picture that is being masked, in place of the list
    this.shading = true;       // whether the thumbnails show their masks
    this.sifted = new Sifted(this); // the numbers of the files as pictures
    this.order = null;         // what the list is sorted by: a key of `ORDERS`
    this.history = new History();
    this.unsaved = false;
    this.saving = null;
    this.stuck = null;         // {status, text}: why this set cannot be saved at all
    this.error = null;
    this.working = null;
    this.draft = { name: "", teaches: "people", models: [] };
  }

  // ---- the room --------------------------------------------------------------

  mount() {
    this.bar = el("div", { class: "mmc-bn-bar" });
    this.say = el("div", { class: "mmc-ds-say", role: "status" });
    this.room = el("div", { class: "mmc-ds-room" });
    this.overlay = el("div", {
      class: "mmc-overlay mmc-bn-over",
      ondragover: (event) => {
        if (!dragsFiles(event) || !this.doc) return;
        event.preventDefault();
        this.overlay.classList.add("dropping");
      },
      ondragleave: (event) => { if (!this.overlay.contains(event.relatedTarget)) this.overlay.classList.remove("dropping"); },
      ondrop: (event) => {
        if (!dragsFiles(event)) return;
        event.preventDefault();
        this.overlay.classList.remove("dropping");
        if (this.doc) this.bringIn(droppedFiles(event.dataTransfer));
      },
    }, [el("div", { class: "mmc-bn mmc-ds" }, [this.bar, this.say, this.room])]);
    this.overlay.dataset.surface = "";   // Stagehand's window floats over this
    // Three views of one set. `list` is the one that is shown.
    this.views = { list: new ListView(this), grid: new GridView(this), board: new BoardView(this) };
    this.looks = lookLast();
    this.reading = null;       // which part the captions are read for: a key of `READS`
    this.panel = new FilePanel(this);
    this.desk = new EditView(this);
    this.setup = new SetPanel(this);
    this.exporter = new ExportPanel(this);
    this.hand = new SetHand(this);
    // Drawn again when the hand has left the field: see `redraw`.
    this.room.addEventListener("focusout", (event) => {
      if (this.owed && !this.typing(event.relatedTarget)) setTimeout(() => { if (this.owed && this.doc && !this.typing()) this.changed(); });
    });
    this.pills = el("div", { class: "mmc-ds-filters" });
    this.readFor = el("select", {
      "aria-label": t("Read for"), title: t("Light one thing up in every caption, to see where it is missing or said otherwise"),
      onchange: (event) => { this.reading = event.target.value || null; event.target.blur(); this.list.light(); },
    }, [el("option", { value: "", text: t("Read for…") }), ...Object.entries(READS).map(([id, [, name]]) => el("option", { value: id, text: name() }))]);
    this.lookers = el("div", { class: "mmc-ds-models mmc-ds-looks", role: "group", "aria-label": t("Look at the set as") },
      Object.entries(LOOKS).map(([id, name]) => el("button", { class: "mmc-ds-model", "data-look": id, text: name(), onclick: () => this.lookAs(id) })));
    this.shader = el("button", {
      class: "mmc-ds-filter mmc-ds-shader", title: t("Dim what does not count in every picture that has a mask"),
      onclick: () => { this.shading = !this.shading; this.render(); },
    }, [icon("mask", 13), el("span", { text: t("Show masks") })]);
    this.worder = wordsButton(this, () => (this.chosen.size > 1 ? this.doc.files.filter((file) => this.chosen.has(file.id)) : this.visible()));
    this.worder.classList.add("mmc-ds-worder");
    this.sifter = el("button", {
      class: "mmc-ds-small mmc-ds-sifter", title: t("Finds files that look alike, and blurred, small, dark or compressed ones. Nothing is left out by itself."),
      onclick: () => this.begin(() => new Sift(this)),
    }, [icon("zoomIn", 13), el("span", { text: t("Sort out") })]);
    this.twins = el("button", { class: "mmc-ds-small mmc-ds-sifter", title: t("See them side by side, and say which stay"), onclick: () => openAlike(this) },
      [icon("gallery", 13), el("span")]);
    this.orderer = el("select", {
      "aria-label": t("Order"), title: t("The order of the list and the grid. The set itself stays as it is."),
      onchange: (event) => { this.order = event.target.value || null; event.target.blur(); this.list.root.scrollTop = 0; this.render(); },
    }, [el("option", { value: "", text: t("As added") }), ...Object.entries(ORDERS).map(([id, [name]]) => el("option", { value: id, text: name() }))]);
    this.top = el("div", { class: "mmc-ds-top" }, [this.pills, this.twins, this.sifter, this.orderer, this.worder, this.shader, this.readFor, this.lookers]);
    this.main = el("div", { class: "mmc-ds-main" }, [this.top, this.list.root]);
    this.unmount = mountOverlay(this.overlay, () => (this.editing ? this.leaveEdit() : this.close()));
    this.keys = (event) => this.key(event);
    this.pasted = (event) => this.paste(event);
    this.leaving = (event) => { if (this.unsaved || this.saving) event.preventDefault(); };
    document.addEventListener("keydown", this.keys, true);
    document.addEventListener("paste", this.pasted, true);
    window.addEventListener("beforeunload", this.leaving);
    this.render();
    const last = lastSet();
    if (last) this.openSet(last, { quiet: true }); else this.openSets();
  }

  get list() { return this.views[this.looks]; }

  /** Look at the set another way. What is selected stays, and is shown. */
  lookAs(looks) {
    if (looks === this.looks) return;
    this.looks = looks;
    try { localStorage.setItem(LOOKED, looks); } catch { /* private window */ }
    this.render();
    if (looks !== "board" && this.anchor && this.chosen.has(this.anchor)) this.list.reveal([this.anchor], "center");
  }

  /** Whether the bench is what the person is looking at: nothing over it. */
  onTop() {
    return !document.querySelector(".mmc-pop") && [...document.querySelectorAll(".mmc-overlay")].at(-1) === this.overlay;
  }

  key(event) {
    if (!this.doc || !this.onTop()) return;
    const at = event.target;
    // Stagehand's window has keys of its own, and its box is a field to type in.
    if (at !== document.body && !this.overlay.contains(at)) return;
    // A plain field undoes its own typing; a caption's is the set's.
    if (at.matches?.("input, textarea, select")) return;
    const undo = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "z";
    const redo = undo ? event.shiftKey : (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y";
    if (undo || redo) {
      event.preventDefault();
      event.stopPropagation();
      this.turn(redo);
      return;
    }
    if (this.editing) {
      if (!this.desk.key(event)) return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && !at.isContentEditable) {
      event.preventDefault();
      event.stopPropagation();
      this.removeChosen();
      return;
    }
    if (at.isContentEditable || !this.doc.files.length) return;
    if (event.key.toLowerCase() === "x" && !event.ctrlKey && !event.metaKey && !event.altKey && this.chosen.size) {
      event.preventDefault();
      event.stopPropagation();
      const files = this.doc.files.filter((file) => this.chosen.has(file.id));
      this.leaveFilesOut(files.map((file) => file.id), !files.every((file) => file.out));
      return;
    }
    let mine = this.looks === "board" && this.list.key(event);
    if (this.looks === "grid" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const by = this.list.stride(event.key), rows = this.visible();
      const next = by && rows[rows.findIndex((file) => file.id === this.anchor) + by];
      if (next) { this.pick(next.id, { run: event.shiftKey }); this.list.reveal([next.id]); }
      mine = by !== 0;
    }
    if (!mine) return;
    event.preventDefault();
    event.stopPropagation();
  }

  paste(event) {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length || !this.doc || !this.onTop() || (event.target !== document.body && !this.overlay.contains(event.target)) || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    event.stopPropagation();
    this.bringIn(files.map((file) => ({ file, path: file.name })));
  }

  /** Close, once what was typed is kept. Where it cannot be, the first press
   *  says so and the second closes all the same. */
  async close() {
    this.halt();
    if (!(await this.settled())) return false;
    if (open !== this) return true;
    this.hand.leave();
    this.views.board.leave();
    open = null;
    document.removeEventListener("keydown", this.keys, true);
    document.removeEventListener("paste", this.pasted, true);
    window.removeEventListener("beforeunload", this.leaving);
    this.unmount();
    this.resolve();
    return true;
  }

  async settled() {
    await this.desk.settled();
    if (!this.doc || (!this.unsaved && !this.saving) || this.warned) return true;
    await this.save();
    if (!this.unsaved) return true;
    this.warned = true;
    this.paintSay();
    return false;
  }

  // ---- the page of sets --------------------------------------------------------

  async openSets() {
    this.hand.leave();
    this.doc = this.editing = null;
    this.sets = null;
    this.stuck = null;
    this.unsaved = this.warned = false;
    keepLast(null);
    this.render();
    try {
      const answer = await datasetCall("list");
      this.models = answer.models;
      this.sets = answer.sets;
    } catch (error) {
      this.error = error.message;
      this.sets = [];
    }
    if (open === this && !this.doc) this.render();
  }

  async leaveSet() { this.halt(); if (await this.settled()) { this.error = null; this.openSets(); } }

  async openSet(id, { quiet = false } = {}) {
    this.error = null;
    this.working = t("Opening the set");
    this.paintSay();
    try {
      const answer = await datasetCall("set", { query: { id } });
      if (open !== this) return;
      this.models = answer.models;
      this.take(answer);
    } catch (error) {
      // The set open last may have been removed since: then the page of sets
      // is simply where the bench opens. Any other reason is said.
      if (!(quiet && error.status === 404)) this.error = error.message;
      this.working = null;
      await this.openSets();
      return;
    }
    this.working = null;
    this.render();
    this.findListener();
    this.readSift();
  }

  /** What was measured in an earlier session. Without it the bench is as it is
   *  before the first time, so a failure is not worth a sentence. */
  async readSift() {
    const { sifted } = this;
    await sifted.read().catch(() => null);
    if (open === this && this.sifted === sifted && this.doc && sifted.any) this.paintSift();
  }

  /** Asked for with every set that is opened: its files may have been put there. */
  async findListener() {
    const before = JSON.stringify(this.listener);
    this.listener = await datasetCall("listener").catch(() => null);
    if (open !== this || !this.doc || JSON.stringify(this.listener) === before) return;
    this.paintBar();
    if (this.panel.root.contains(document.activeElement)) this.panel.paintDoing(); else this.panel.render();
  }

  take(answer) {
    this.hand.leave();
    this.editing = null;
    const doc = this.doc = answer.set;
    this.facts = answer.facts;
    this.checks = answer.checks;
    this.gone = new Set(answer.gone);
    this.replaced = new Set(answer.changed);
    this.trouble = new Map();
    this.second = new Map();
    this.offer = [];
    this.brought = [];
    this.fresh = false;
    this.notice = null;
    this.exporter.forget();
    this.history = new History();
    this.chosen = new Set(doc.files.length ? [doc.files[0].id] : []);
    this.anchor = doc.files[0]?.id ?? null;
    this.filter = "all";
    this.sifted = new Sifted(this);
    this.order = null;
    this.unsaved = this.warned = false;
    this.stuck = null;
    keepLast(doc.id);
  }

  async create() {
    const name = this.draft.name.trim();
    const { teaches, models } = this.draft;
    if (!name || !models.length || this.working) return;
    const doc = blank(name, teaches, models);
    this.working = t("Making the set");
    this.error = null;
    this.paintSay();
    try {
      const { id } = await datasetCall("save", { body: { set: doc } });
      this.draft = { name: "", teaches: "people", models: [] };
      this.working = null;
      // Read back rather than kept: the server filled in what goes by model.
      await this.openSet(id);
    } catch (error) {
      this.working = null;
      this.error = error.message;
      this.render();
    }
  }

  async removeSet(row) {
    try {
      await datasetCall("remove", { body: { id: row.id } });
      this.error = null;
    } catch (error) {
      this.error = error.message;
    }
    this.openSets();
  }

  // ---- saving ------------------------------------------------------------------

  dirty() {
    this.unsaved = true;
    this.warned = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), SAVE_AFTER);
  }

  save() {
    clearTimeout(this.timer);
    this.saving ??= this.flush().finally(() => { this.saving = null; if (open === this) this.paintSay(); });
    return this.saving;
  }

  async flush() {
    const { doc } = this;
    while (this.unsaved && !this.stuck && this.doc === doc) {
      this.unsaved = false;
      try {
        const kept = await datasetCall("save", { body: { set: doc } });
        doc.rev = kept.rev;
        this.error = null;
        if (this.doc === doc) this.checked(kept);
      } catch (error) {
        if (this.doc !== doc) return;
        this.unsaved = true;
        if (error.status === 409 || error.status === 404) this.stuck = { status: error.status, text: error.message };
        else this.error = t("Not saved: {why}", { why: error.message });
        return;
      }
    }
  }

  /** Another tab got there first: what is on screen becomes a set of its own. */
  async keepAsCopy() {
    const doc = this.doc, from = doc.id;
    const copy = { ...doc, id: null, rev: 0, name: t("{name} (copy)", { name: doc.name }) };
    // Before it is sent, so that what is typed meanwhile counts as unsaved.
    this.unsaved = this.warned = false;
    try {
      const kept = await datasetCall("save", { body: { set: copy, masks_from: from } });
      Object.assign(doc, { id: kept.id, rev: kept.rev, name: copy.name });
      this.hand.renamed(from);
      // What was seen stayed with the set this was copied from.
      this.facts = {};
      this.checked(kept);
      this.stuck = null;
      this.error = null;
      keepLast(doc.id);
      if (this.unsaved) this.dirty();
    } catch (error) {
      this.unsaved = true;
      this.error = t("Not saved: {why}", { why: error.message });
    }
    this.render();
  }

  // ---- changes -------------------------------------------------------------------

  /** Change the set as one step, and draw what it now is. */
  edit(change) {
    if (!this.doc || !this.history.step(this.doc, change)) return;
    this.dirty();
    this.changed();
  }

  /** A caption was typed in: the long one, or a shorter one of the model's
   *  (`at`). Nothing under the hand is drawn again. */
  typed(fileId, text, at = 0) {
    const model = this.doc.shown;
    if (!this.history.step(this.doc, (doc) => typeCaption(doc, fileId, model, text, at), `caption/${fileId}/${model}/${at}`)) return;
    this.trouble.delete(fileId);
    this.dirty();
    this.list.refresh(fileId);
    if (this.chosen.has(fileId)) this.panel.refresh();
    this.paintBar();
    this.pills.replaceChildren(...this.filters());
    clearTimeout(this.pause);
    this.pause = setTimeout(() => this.history.rest(), 1500);
  }

  async turn(forward) {
    const { doc } = this;
    // A stroke that is still on its way is the step to take back.
    await this.desk.settled();
    if (this.doc !== doc) return;
    if (!(forward ? this.history.redo(this.doc) : this.history.undo(this.doc))) return;
    // A caption that is back is not to be written over by the offer.
    this.offer = this.offer.filter((id) => canCaption(this, byId(this.doc.files, id) ?? { out: true }) && !this.worded(id));
    // It told of what has just been taken back.
    this.notice = null;
    this.dirty();
    this.changed();
  }

  /** Whether the person is typing in the bench. */
  typing(at = document.activeElement) {
    return Boolean(at && this.room.contains(at) && (at.isContentEditable || at.matches("input:not([type=checkbox]), textarea, select")));
  }

  /** After a change that is not the person's own. While they type in a field it
   *  stays: the captions around it are drawn, and the rest once they leave it. */
  redraw() {
    if (!this.typing()) { this.changed(); return; }
    this.owed = true;
    for (const id of this.list.rows.keys()) this.list.refresh(id);
    this.list.flags();
    if (this.side === "file") this.panel.refresh();
    this.paintBar();
    this.pills.replaceChildren(...this.filters());
  }

  /** Keep what Stagehand changed in these captions, or put them back. */
  judge(ids, keep) {
    this.history.rest();
    this.edit((doc) => judge(doc, ids, doc.shown, keep));
  }

  /** After any change to what is in the set: what is selected has to exist. */
  changed() {
    this.owed = false;
    this.chosen = new Set([...this.chosen].filter((id) => byId(this.doc.files, id)));
    if (!["all", "none", "look", "news", "bare", "out"].includes(this.filter) && !(this.filter in FAULTS) && !byId(this.doc.subjects, this.filter)) this.filter = "all";
    this.render();
  }

  removeChosen() {
    if (!this.chosen.size) return;
    const rows = this.visible();
    const after = rows.slice(rows.findLastIndex((file) => this.chosen.has(file.id)) + 1)[0]
      ?? rows.findLast((file) => !this.chosen.has(file.id));
    const ids = [...this.chosen];
    this.chosen = new Set(after ? [after.id] : []);
    this.edit((doc) => removeFiles(doc, ids));
  }

  /** The server has kept the set and looked it over. Only what says so is
   *  drawn: the person may be typing. */
  checked({ gone, changed, checks }) {
    this.gone = new Set(gone);
    this.replaced = new Set(changed);
    this.checks = checks;
    this.list.flags();
    this.panel.paintFlags();
    this.setup.paintChecks();
    this.panel.measure();
    if (this.side === "export") { this.exporter.paint(); this.exporter.refresh(); }
    this.paintBar();
    this.pills.replaceChildren(...this.filters());
  }

  // ---- captioning -----------------------------------------------------------------

  /** Whether there is something the person should look at in a file. */
  problems(fileId) { return about(this.checks, fileId, this.doc.shown); }

  toLookAt() {
    return this.doc.files.filter((file) => this.trouble.has(file.id) || this.problems(file.id).length);
  }

  async begin(make) {
    if (this.run || !this.doc) return;
    // Made first: which files it is for may be the offer that is cleared here.
    const run = this.run = make();
    this.offer = [];
    this.brought = [];
    this.notice = this.error = null;
    this.paintBar();
    this.paintSift();
    this.paintSay();
    this.panel.paintDoing();
    try {
      await run.go();
    } finally {
      const here = this.run === run;
      if (here) this.run = null;
      if (here && this.doc === run.doc) {
        this.history.rest();
        await this.save();
        this.notice = this.outcome(run);
        this.list.flags();
        this.panel.paintDoing();
        this.paintBar();
        this.paintSift();
        this.paintSay();
      }
    }
  }

  outcome(run) {
    if (run.outcome) return run.outcome();
    const said = run.checking ? [t("Files compared: {n}.", { n: run.compared })] : [];
    if (run.writes.length) said.push(t("Captions written: {n}.", { n: run.wrote }));
    if (run.compared) said.push(run.doubted.length ? t("Files with a caption that may be wrong: {n}.", { n: run.doubted.length }) : t("Every caption that was compared fits its file."));
    if (this.trouble.size) said.push(t("Files that need a look: {n}.", { n: this.trouble.size }));
    if (run.first && !run.stopped) {
      said.push(t("This was a first batch. Look it through and tick “Good example” on the best ones: the rest are written like them."));
    }
    return said.join(" ") || null;
  }

  /** Stop a run because the set is being left. */
  halt() {
    const { run } = this;
    this.run = null;
    if (run && !run.stopped) run.stop();
  }

  /** The run has moved on from one file to another. */
  running(before, now) {
    for (const id of [before, now]) if (id) this.list.flag(id);
    this.paintSay();
  }

  /** Something was found out about a file, or written for it. */
  landed(fileId) {
    this.list.refresh(fileId);
    this.list.flag(fileId);
    if (this.chosen.size === 1 && this.chosen.has(fileId)) {
      // A field keeps what is being typed. A button that was pressed does not
      // hold the panel back: it is often the one that asked for this.
      if (this.typing() && this.panel.root.contains(document.activeElement)) this.panel.refresh(); else this.panel.render();
    }
    this.paintBar();
    this.pills.replaceChildren(...this.filters());
  }

  // ---- files -----------------------------------------------------------------------

  async addFromPicker() {
    const sound = this.hears();
    const { doc } = this;
    const picked = await openPicker({
      kinds: ["image", "video", ...(sound ? ["audio"] : []), "renders"], kind: "image", bulk: "all", tracks: false,
      held: new Set(doc.files.map((file) => file.file)),
    });
    if (picked?.length && this.doc === doc) this.land(picked);
  }

  /** A folder of this computer, with the captions in it. */
  addFolder() {
    const input = el("input", { type: "file", onchange: () =>
      this.bringIn([...input.files].map((file) => ({ file, path: file.webkitRelativePath }))) });
    input.webkitdirectory = true;
    input.click();
  }

  /** The set's models that train on a file. */
  takers(file) { return this.doc.models.filter((id) => this.model(id).takes.includes(file.kind)); }

  /** Put files in the set; a row's `caption` is the one that came with it. */
  land(rows) {
    let ids = [];
    this.editing = null;
    this.fresh = !this.doc.files.length;
    this.history.rest();
    this.filter = "all";
    this.history.step(this.doc, (doc) => {
      ids = addFiles(doc, rows);
      rows.forEach(({ caption }, at) => { if (caption) importCaption(doc, ids[at], this.takers(byId(doc.files, ids[at])), caption); });
    });
    this.chosen = new Set(ids);
    this.anchor = ids[0];
    // Never one that came with a caption: those asked for by name are written over.
    this.brought = ids.filter((id) => this.worded(id));
    this.offer = ids.filter((id) => canCaption(this, byId(this.doc.files, id)) && !this.worded(id));
    this.notice = null;
    this.dirty();
    this.changed();
    this.list.reveal(ids);
  }

  /** A person's face, cropped out of a picture of the set. The picture stays the
   *  one selected, so that the next person in it can be cropped too. */
  addFace(fileId, subjectId, crop) {
    if (!byId(this.doc?.files ?? [], fileId) || !byId(this.doc.subjects, subjectId)) return;
    let id;
    this.history.rest();
    this.history.step(this.doc, (doc) => { id = addFace(doc, fileId, subjectId, crop); });
    if (canCaption(this, byId(this.doc.files, id))) this.offer = [...this.offer, id];
    this.notice = t("A face crop of {name} was added. There are {n} of them now.", { name: byId(this.doc.subjects, subjectId).name,
      n: this.doc.files.filter((file) => file.face && whoIn(this.doc, file).join() === subjectId).length });
    this.dirty();
    this.changed();
    this.paintSay();
  }

  /** Another part of a file, as another file. */
  addCrop(fileId, crop) {
    let id;
    this.history.rest();
    this.edit((doc) => { id = addCrop(doc, fileId, crop); });
    if (canCaption(this, byId(this.doc.files, id))) this.offer = [...this.offer, id];
    this.notice = t("Added as another file of the set.");
    this.paintSay();
  }

  // ---- masks -------------------------------------------------------------------------

  // ---- parts of a file, and files that stay out ------------------------------------

  /** Split a file: its parts are what is selected then, ready to be captioned. */
  split(fileId, parts, keep) {
    let ids = [];
    this.history.rest();
    this.edit((doc) => { ids = splitFile(doc, fileId, parts, keep); });
    this.offer = [...this.offer, ...ids.filter((id) => canCaption(this, byId(this.doc.files, id)))];
    this.notice = keep ? t("{n} files added.", { n: ids.length }) : t("{n} files added. The whole one is left out.", { n: ids.length });
    this.gather(ids);
    this.paintSay();
  }

  leaveFilesOut(ids, out) {
    this.history.rest();
    this.edit((doc) => leaveOut(doc, ids, out));
    this.offer = this.offer.filter((id) => canCaption(this, byId(this.doc.files, id)));
    this.paintSay();
  }

  setMask(ids, mask) { this.edit((doc) => setMask(doc, ids, mask)); }

  /** Open a picture to mask it, in place of the list. */
  openMask(id) {
    const file = byId(this.doc?.files ?? [], id);
    if (file?.kind !== "image" || this.gone.has(id)) return;
    this.editing = id;
    this.chosen = new Set([id]);
    this.anchor = id;
    this.render();
  }

  leaveEdit() {
    const id = this.editing;
    this.editing = null;
    this.side = "file";
    this.barOf = null;
    this.render();
    if (id) this.list.reveal([id], "center");
  }

  /** Say what went wrong, on the one line for it. */
  complain(text) {
    this.error = text;
    this.paintSay();
  }

  /** Whether a file has a caption for any model. */
  worded(id) {
    const file = byId(this.doc.files, id);
    return Boolean(file) && this.doc.models.some((model) => captioned(file, model));
  }

  /** Take the captions off files, for every model. */
  strip(ids) {
    for (const id of ids) this.trouble.delete(id);
    this.history.rest();
    this.edit((doc) => stripCaptions(doc, ids));
  }

  /** The files that were just added, without the captions that came with them:
   *  they are then offered for captioning like any other new file. */
  leaveOut() {
    const ids = this.brought.filter((id) => byId(this.doc.files, id));
    this.offer = [...this.offer, ...ids.filter((id) => canCaption(this, byId(this.doc.files, id)))];
    this.brought = [];
    this.notice = null;
    this.strip(ids);
    this.paintSay();
  }

  /** Bring in files of this computer, `[{file, path}]` or the promise of them. A
   *  caption file goes on the file of its name; captions alone go on the files
   *  the set already has. */
  async bringIn(given) {
    if (this.working) return;
    const { doc } = this;
    const kinds = ["image", "video", ...(this.hears() ? ["audio"] : [])];
    const media = [], captions = new Map(), refused = [], landed = [], masked = [];
    this.working = t("Reading the files");
    this.paintSay();
    try {
      for (const row of await given) {
        const { file, path } = row, within = path.includes("/"), kind = kindOf(file);
        if (within && file.name.startsWith(".")) continue;
        if (CAPTION_FILE.test(path)) {
          const text = await file.text();
          if (text.length > CAPTION_MAX) refused.push(t("{name} (longer than {n} characters)", { name: file.name, n: CAPTION_MAX }));
          else captions.set(path, text);
        } else if (kinds.includes(kind)) media.push(row);
        // What else lies in a folder was not asked for.
        else if (kind || !within) refused.push(file.name);
      }
      if (media.some(({ path }) => path.includes("/"))) media.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    } catch (error) {
      this.working = null;
      if (this.doc !== doc) return;
      this.error = t("The files could not be read: {why}", { why: error.message });
      this.paintSay();
      return;
    }
    const masks = masksAmong(media.filter((row) => kindOf(row.file) === "image").map(({ path }) => path));
    const drawn = new Map(media.map((row) => [row.path, row.file]));
    for (const path of [...masks.of.values(), ...masks.alone]) {
      const at = media.findIndex((row) => row.path === path);
      if (at >= 0) media.splice(at, 1);
    }
    // A mask that will not do leaves its picture without one, and says why.
    const maskFor = async (path, of) => {
      try {
        return (await datasetMask(doc.id, of, drawn.get(path))).mask;
      } catch (error) {
        refused.push(`${path.split("/").pop()} (${error.message})`);
        return null;
      }
    };
    const beside = pairs(media.map(({ path }) => path), [...captions.keys()]);
    for (const [at, { file, path }] of media.entries()) {
      this.working = t("Uploading {n} of {of}", { n: at + 1, of: media.length });
      this.paintSay();
      try {
        const held = await upload(file, SUBFOLDER);
        landed.push({ ...held, caption: captions.get(beside.get(path)), mask: masks.of.has(path) ? await maskFor(masks.of.get(path), held.path) : null });
      } catch (error) {
        refused.push(`${file.name} (${error.message})`);
      }
    }
    // On the pictures the set had before; those that came now have theirs.
    const own = masksInSet(doc, masks.alone);
    for (const [id, path] of own) masked.push([id, await maskFor(path, byId(doc.files, id)?.file ?? "")]);
    this.working = null;
    if (this.doc !== doc) return;
    const lonely = masks.alone.filter((path) => !own.some(([, one]) => one === path));
    this.error = refused.length ? t("Not added: {list}", { list: refused.join(", ") }) : null;
    const kept = masked.filter(([, mask]) => mask);
    if (kept.length) this.edit((held) => { for (const [id, mask] of kept) setMask(held, [id], mask); });
    if (landed.length) this.land(landed);
    if (captions.size) this.sayImported(landed, captions, media.length ? [...beside.values()] : this.captionSet(captions));
    const more = kept.length + landed.filter(({ mask }) => mask).length;
    const said = [...(more ? [t("Masks put on pictures: {n}.", { n: more })] : []),
      ...(lonely.length ? [t("Masks without a picture of their name: {list}", { list: lonely.slice(0, 5).join(", ") + (lonely.length > 5 ? " …" : "") })] : [])];
    if (said.length) this.notice = [this.notice ?? (landed.length ? t("{n} files added.", { n: landed.length }) : null), ...said].filter(Boolean).join(" ");
    this.paintSay();
  }

  /** Put captions on the files the set has -> the ones that have a file there. */
  captionSet(captions) {
    const found = pairsInSet(this.doc, [...captions.keys()]);
    this.took = 0;
    this.history.rest();
    this.edit((doc) => {
      for (const [id, path] of found) if (importCaption(doc, id, this.takers(byId(doc.files, id)), captions.get(path))) this.took += 1;
    });
    return found.map(([, path]) => path);
  }

  sayImported(landed, captions, used) {
    const said = [landed.length
      ? t("{n} files added, {m} with a caption.", { n: landed.length, m: landed.filter(({ caption }) => caption?.trim()).length })
      : t("Captions put on files: {n}. A caption that was there stays.", { n: this.took })];
    const alone = [...captions.keys()].filter((path) => !used.includes(path));
    if (alone.length) said.push(t("Captions without a file of their name: {list}", { list: alone.slice(0, 5).join(", ") + (alone.length > 5 ? " …" : "") }));
    this.notice = said.join(" ");
  }

  /** A model's row in the server's table; the one on screen unless named. */
  model(id = this.doc.shown) { return this.models.find((row) => row.id === id); }

  /** Whether any of the set's models trains on recordings. */
  hears() { return this.doc.models.some((id) => this.model(id).takes.includes("audio")); }

  // ---- what is on screen --------------------------------------------------------------

  visible() { return this.sifted.sorted(this.filtered(), this.order); }

  filtered() {
    const { doc, filter } = this;
    if (filter === "all") return doc.files;
    if (filter === "none") return this.bare ?? [];
    if (filter === "look") return this.odd ?? [];
    if (filter === "news") return this.news ?? [];
    if (filter in FAULTS) return this.poor ?? [];
    if (filter === "bare") return doc.files.filter(unmasked);
    if (filter === "out") return doc.files.filter((file) => file.out);
    return doc.files.filter((file) => whoIn(doc, file).includes(filter));
  }

  /** Files the model on screen would train on that have no caption yet. */
  uncaptioned() {
    return this.doc.files.filter((file) => !leftOut(file, this.model()) && !captioned(file, this.doc.shown));
  }

  /** Files with something wrong with them as pictures: a key of `FAULTS`. */
  faulty(fault) { const ids = filesWith(this.checks, fault); return this.doc.files.filter((file) => ids.has(file.id)); }

  /** Files whose caption on screen Stagehand changed and nobody has judged. */
  unjudged() { return unjudged(this.doc, this.doc.shown).map((id) => byId(this.doc.files, id)); }

  setFilter(filter) {
    this.filter = filter;
    // Held as it was when it was asked for: a file must not leave the list at
    // the first letter typed into it.
    this.bare = filter === "none" ? this.uncaptioned() : null;
    this.odd = filter === "look" ? this.toLookAt() : null;
    this.news = filter === "news" ? this.unjudged() : null;
    this.poor = filter in FAULTS ? this.faulty(filter) : null;
    this.list.root.scrollTop = 0;
    this.render();
  }

  /** Select these and nothing else. */
  choose(ids) {
    this.chosen = new Set(ids);
    this.anchor = ids[0] ?? null;
    this.list.select();
    if (this.side === "set") this.setup.paintFaces();
    this.panel.render();
  }

  pick(id, { run = false, more = false } = {}) {
    if (run && this.anchor) {
      const rows = this.visible().map((file) => file.id);
      const [from, to] = [rows.indexOf(this.anchor), rows.indexOf(id)].sort((a, b) => a - b);
      this.chosen = new Set(from < 0 ? [id] : rows.slice(from, to + 1));
    } else if (more) {
      if (this.chosen.has(id)) this.chosen.delete(id); else this.chosen.add(id);
      this.anchor = id;
    } else {
      this.anchor = id;
      if (this.chosen.size === 1 && this.chosen.has(id)) return;
      this.chosen = new Set([id]);
    }
    this.list.select();
    if (this.side === "set") this.setup.paintFaces();
    this.panel.render();
  }

  /** From one caption to the next, or the one before. */
  step(id, by) {
    this.history.rest();
    const rows = this.visible().filter((file) => !leftOut(file, this.model()));
    const next = rows[rows.findIndex((file) => file.id === id) + by];
    if (next) this.list.focus(next.id);
  }

  show(model) {
    this.doc.shown = model;
    if (this.filter === "none") this.bare = this.uncaptioned();
    if (this.filter === "look") this.odd = this.toLookAt();
    if (this.filter === "news") this.news = this.unjudged();
    this.dirty();
    this.render();
  }

  // ---- drawing --------------------------------------------------------------------------

  render() {
    this.paintBar();
    this.paintSay();
    if (!this.doc) { this.room.replaceChildren(this.setsPage()); return; }
    const still = (files) => files?.map((file) => byId(this.doc.files, file.id)).filter(Boolean) ?? [];
    if (this.filter === "none") this.bare = still(this.bare);
    if (this.filter === "look") this.odd = still(this.odd);
    if (this.filter === "news") this.news = still(this.news);
    if (this.filter in FAULTS) this.poor = still(this.poor);
    if (this.editing && this.gone.has(this.editing)) this.editing = null;
    if (this.editing && !byId(this.doc.files, this.editing)) this.editing = null;
    if (this.editing) {
      if (this.desk.root.parentNode !== this.room) this.room.replaceChildren(this.desk.root);
      this.desk.render();
      return;
    }
    const aside = { set: this.setup, export: this.exporter }[this.side] ?? this.panel;
    if (!this.doc.files.length && this.side === "file") {
      this.room.replaceChildren(el("div", { class: "mmc-ds-start" }, [
        el("p", { text: this.hears()
          ? t("Add the pictures, clips and recordings to train on. Each gets a caption here.")
          : t("Add the pictures and clips to train on. Each gets a caption here.") }),
        el("div", { class: "mmc-ds-jobs" }, [this.addButton(),
          el("button", { class: "mmc-ds-small", onclick: () => this.addFolder() }, [icon("folder", 13), el("span", { text: t("Import a folder") })])]),
        el("p", { class: "mmc-ds-help", text: t("Or drop files anywhere on this page.") }),
        el("p", { class: "mmc-ds-help", text: t("Already captioned? Bring the .txt files along: each becomes the caption of the file with its name.") }),
      ]));
      return;
    }
    this.list.render();
    aside.render();
    this.pills.replaceChildren(...this.filters());
    // The list stays mounted from one drawing to the next: taken out and put
    // back it would lose its place.
    if (this.list.root.parentNode !== this.main) this.main.replaceChildren(this.top, this.list.root);
    this.shader.hidden = this.looks === "board" || !this.doc.files.some((file) => file.mask);
    this.worder.hidden = !this.doc.files.some((file) => file.kind === "image");
    this.paintSift();
    this.shader.setAttribute("aria-pressed", String(this.shading));
    // Only for what some caption holds apart: one in a single piece has no parts.
    const apart = new Set(this.doc.files.flatMap((file) => partsOf(file, this.doc.shown).map(([part]) => part)));
    for (const option of this.readFor.options) option.hidden = Boolean(option.value) && !READS[option.value][0].some((part) => apart.has(part));
    this.readFor.hidden = !canRead || this.looks === "board" || [...this.readFor.options].every((option) => !option.value || option.hidden);
    this.readFor.value = this.reading ?? "";
    for (const button of this.lookers.children) button.setAttribute("aria-pressed", String(button.dataset.look === this.looks));
    if (this.main.parentNode !== this.room || aside.root.parentNode !== this.room) this.room.replaceChildren(this.main, aside.root);
  }

  /** The buttons for sorting out: only while there is something to measure, to
   *  compare, or to sort by. */
  paintSift() {
    if (!this.doc) return;
    const groups = this.sifted.groups().length;
    this.sifter.hidden = !this.sifted.rest().length;
    this.sifter.disabled = Boolean(this.run);
    this.twins.hidden = !groups;
    this.twins.lastChild.textContent = t("Look alike ({n})", { n: groups });
    this.orderer.hidden = this.looks === "board" || !this.sifted.any;
    this.orderer.value = this.order ?? "";
  }

  /** Show the files a check is about, and select them. */
  gather(ids, model = null) {
    if (model && model !== this.doc.shown) this.show(model);
    this.filter = "all";
    this.editing = null;
    this.chosen = new Set(ids.filter((id) => byId(this.doc.files, id)));
    this.anchor = [...this.chosen][0] ?? null;
    this.side = "file";
    this.barOf = null;
    this.render();
    this.list.reveal([...this.chosen], "center");
  }

  /** The panel beside the list: the selected file, or the set. */
  showSide(side) {
    this.editing = null;
    this.side = side;
    this.barOf = null;
    this.render();
  }

  addButton() {
    return el("button", { class: "mmc-add", text: t("Add files"), onclick: () => this.addFromPicker() });
  }

  filters() {
    const { doc } = this;
    const pill = (id, name, count) => el("button", {
      class: "mmc-ds-filter", "aria-pressed": this.filter === id, onclick: () => this.setFilter(id),
    }, [el("span", { text: name }), el("b", { text: String(count) })]);
    return [
      pill("all", t("All"), doc.files.length),
      ...(doc.teaches === "people" ? doc.subjects.map((subject) =>
        pill(subject.id, subject.name, doc.files.filter((file) => whoIn(doc, file).includes(subject.id)).length)) : []),
      pill("none", t("No caption yet"), this.uncaptioned().length),
      pill("look", t("To look at"), this.toLookAt().length),
      // Only once masks are used: a set without any is not missing them.
      ...(this.filter === "bare" || doc.files.some((file) => file.mask)
        ? [pill("bare", t("Without a mask"), doc.files.filter(unmasked).length)] : []),
      ...(this.filter === "out" || doc.files.some((file) => file.out) ? [pill("out", t("Left out"), doc.files.filter((file) => file.out).length)] : []),
      ...Object.entries(FAULTS).map(([id, name]) => [id, name, filesWith(this.checks, id).size])
        .filter(([id, , n]) => n || this.filter === id).map(([id, name, n]) => pill(id, name(), n)),
      ...this.changes(),
      ...this.noted(),
    ];
  }

  /** The notes nobody has answered yet, and the button that sends them. */
  noted() {
    const n = waiting(this.doc).length;
    if (!n) return [];
    return [el("span", { class: "mmc-ds-noted" }, [el("span", { text: n === 1 ? t("1 note for Stagehand") : t("{n} notes for Stagehand", { n }) }),
      el("button", { class: "mmc-ds-small mmc-ds-all", text: t("Send"), disabled: this.hand.working, title: t("Stagehand changes the captions and answers each note"),
        onclick: () => this.hand.sendNotes() })])];
  }

  /** The pill for what Stagehand changed, with what can be done to all of it. */
  changes() {
    const ids = unjudged(this.doc, this.doc.shown);
    if (!ids.length && this.filter !== "news") return [];
    const act = (label, title, keep) => el("button", { class: "mmc-ds-small mmc-ds-all", text: label, title, disabled: !ids.length, onclick: () => this.judge(ids, keep) });
    return [
      el("button", { class: "mmc-ds-filter", "aria-pressed": this.filter === "news", onclick: () => this.setFilter("news") },
        [el("span", { text: t("Just changed") }), el("b", { text: String(ids.length) })]),
      act(t("Keep all"), t("Keep every changed caption for this model"), true),
      act(t("Put all back"), t("Put every changed caption for this model back as it was"), false),
    ];
  }

  /** Stagehand's button: whether its window is open, and a dot while it works. */
  paintHand() {
    if (!this.handButton) return;
    this.handButton.setAttribute("aria-pressed", String(this.hand.shown));
    this.handDot.hidden = !this.hand.working;
    if (this.doc && this.sending !== this.hand.working) { this.sending = this.hand.working; this.pills.replaceChildren(...this.filters()); }
  }

  paintBar() {
    const { doc } = this;
    const home = this.back
      ? el("button", {
          class: "mmc-bn-home", title: t("Back to the tools"),
          onclick: async () => { if (await this.close()) this.back(); },
        }, [el("span", { class: "mmc-bn-logo" }, [mark(20)]), el("span", { text: "Continuity" }),
            el("span", { class: "mmc-bn-caret" }, [icon("chevron", 12)])])
      : el("span", { class: "mmc-bn-mark" }, [el("span", { class: "mmc-bn-logo" }, [mark(20)]),
          el("span", { class: "mmc-bn-word", text: "Continuity" })]);
    const shut = el("button", { class: "mmc-close", text: "✕", title: t("Close the bench"), onclick: () => this.close() });
    const slash = () => el("span", { class: "mmc-bn-slash", text: "/" });
    if (!doc) {
      this.bar.replaceChildren(home, slash(), el("span", { class: "mmc-bn-here", text: t("Dataset") }),
        el("span", { class: "mmc-bn-gap" }), shut);
      return;
    }
    const takes = doc.files.filter((file) => !leftOut(file, this.model()));
    const done = t("{n} of {of} captioned", { n: takes.filter((file) => captioned(file, doc.shown)).length, of: takes.length });
    // Typing repaints this and nothing else, so the name field is only built
    // when it is not the thing being typed in.
    if (this.count?.isConnected && this.barOf === doc && this.barModel === doc.shown && this.barModels === doc.models.join()) {
      this.count.textContent = done;
      this.jobs.replaceChildren(...this.work());
      this.undoButton.disabled = !this.history.back.length;
      this.redoButton.disabled = !this.history.forth.length;
      if (document.activeElement !== this.nameField) this.nameField.value = doc.name;
      return;
    }
    Object.assign(this, { barOf: doc, barModel: doc.shown, barModels: doc.models.join() });
    this.jobs = el("div", { class: "mmc-ds-jobs" }, this.work());
    this.count = el("span", { class: "mmc-ds-done", text: done });
    this.undoButton = el("button", { class: "mmc-ds-tool", title: t("Undo (Ctrl+Z)"), "aria-label": t("Undo"),
      disabled: !this.history.back.length, onclick: () => this.turn(false) }, [icon("turnLeft", 15)]);
    this.redoButton = el("button", { class: "mmc-ds-tool", title: t("Redo (Ctrl+Shift+Z)"), "aria-label": t("Redo"),
      disabled: !this.history.forth.length, onclick: () => this.turn(true) }, [icon("turnRight", 15)]);
    this.handDot = el("i", { class: "mmc-st-handdot", hidden: true });
    this.handButton = el("button", {
      class: "mmc-ds-small mmc-ds-hand", title: t("Talk to Stagehand about the captions and the set"), onclick: () => this.hand.toggle(),
    }, [icon("wand", 13), el("span", { text: t("Stagehand") }), this.handDot]);
    this.paintHand();
    this.nameField = el("input", {
      class: "mmc-ds-name", type: "text", value: doc.name, maxlength: "80", "aria-label": t("The set's name"), spellcheck: "false",
      onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); if (event.key === "Enter") event.target.blur(); },
      onchange: (event) => {
        const name = event.target.value.trim();
        if (!name) { event.target.value = this.doc.name; return; }
        this.edit((held) => { held.name = name; });
      },
    });
    this.bar.replaceChildren(home, slash(),
      el("button", { class: "mmc-ds-crumb", text: t("Dataset"), title: t("All sets"), onclick: () => this.leaveSet() }),
      slash(), this.nameField, this.undoButton, this.redoButton,
      el("span", { class: "mmc-bn-gap" }),
      el("div", { class: "mmc-ds-models", role: "group", "aria-label": t("Captions for") }, doc.models.map((model) => el("button", {
        class: "mmc-ds-model", "aria-pressed": model === doc.shown, text: this.model(model).label, onclick: () => this.show(model),
      }))),
      this.count,
      el("button", { class: "mmc-ds-small", onclick: () => this.addFromPicker() }, [icon("plus", 13), el("span", { text: t("Add files") })]),
      el("button", { class: "mmc-ds-small", title: t("Import a folder, with the captions in it"), "aria-label": t("Import a folder"),
        onclick: () => this.addFolder() }, [icon("folder", 13)]),
      el("button", {
        class: "mmc-ds-small", "aria-pressed": this.side === "set", title: t("What it teaches, who is in it, and what every caption says"),
        onclick: () => this.showSide(this.side === "set" ? "file" : "set"),
      }, [icon("sliders", 13), el("span", { text: t("The set") })]),
      this.handButton,
      el("button", {
        class: "mmc-ds-small", "aria-pressed": this.side === "export", title: t("Write the folder a trainer reads"),
        onclick: () => this.showSide(this.side === "export" ? "file" : "export"),
      }, [icon("download", 13), el("span", { text: t("Export") })]),
      this.jobs, shut);
  }

  /** The captioning buttons: what is missing, and what has gone stale. */
  work() {
    if (this.run) return [];
    const files = (writes) => new Set(writes.map(([id]) => id)).size;
    const rest = files(missing(this)), old = outdated(this);
    return [
      old.length ? el("button", {
        class: "mmc-ds-small", title: t("Only captions Stagehand wrote. Yours stay as they are."),
        onclick: () => this.begin(() => new Run(this, outdated(this))),
      }, [icon("rewind", 13), el("span", { text: t("Rewrite what changed ({n})", { n: files(old) }) })]) : null,
      rest ? el("button", {
        class: "mmc-add mmc-ds-go", title: t("Look at the files without a caption and write one for each model"),
        text: files(missing(this)) === this.doc.files.filter((file) => !file.out).length ? t("Caption all") : t("Caption the rest ({n})", { n: rest }),
        onclick: () => this.begin(() => Run.rest(this)),
      }) : null,
    ].filter(Boolean);
  }

  /** The one line for what the bench is doing and what went wrong. */
  paintSay() {
    const act = (label, onclick) => el("button", { class: "mmc-ds-small", text: label, onclick });
    let row = [];
    const without = this.doc && this.brought.some((id) => this.worded(id)) ? act(t("Leave the captions out"), () => this.leaveOut()) : null;
    const going = this.run && !this.stuck ? [el("span", { class: "mmc-ds-busy", text: this.run.says }),
      this.run.stopped ? null : act(t("Stop"), () => this.run?.stop())] : [];
    if (this.stuck) {
      row = [el("span", { class: "bad", text: this.stuck.status === 409
        ? t("This set was changed in another tab, so nothing more is saved from this one.")
        : t("This set is no longer there, so nothing more is saved.") }),
        this.stuck.status === 409 ? act(t("Open the saved one"), () => this.openSet(this.doc.id)) : null,
        act(t("Keep this one as a copy"), () => this.keepAsCopy()),
        this.warned ? el("span", { text: t("Close again to lose what is not saved.") }) : null];
    } else if (this.error) {
      row = [el("span", { class: "bad", text: this.error }),
        this.unsaved ? act(t("Try again"), () => this.save()) : act(t("Dismiss"), () => { this.error = null; this.paintSay(); }),
        this.warned ? el("span", { text: t("Close again to lose what is not saved.") }) : null];
    } else if (this.working) row = [el("span", { text: this.working })];
    else if (!this.run && this.offer.length) {
      row = [el("span", { text: this.notice ?? t("{n} files added.", { n: this.offer.length }) }),
        this.fresh ? act(t("Let Stagehand ask about the set"), () => this.hand.askAbout()) : null,
        act(t("Caption the new files"), () => this.begin(() => Run.named(this, this.offer))), without,
        act(t("Later"), () => { this.offer = []; this.brought = []; this.notice = null; this.paintSay(); })];
    } else if (!this.run && this.notice) {
      row = [el("span", { text: this.notice }), without, act(t("Dismiss"), () => { this.brought = []; this.notice = null; this.paintSay(); })];
    }
    this.say.replaceChildren(...[...going, ...row].filter(Boolean));
  }

  setsPage() {
    const { draft } = this;
    const ready = () => { make.disabled = !draft.name.trim() || !draft.models.length; };
    const page = el("div", { class: "mmc-ds-sets" });
    const name = el("input", {
      class: "mmc-bn-text", type: "text", value: this.draft.name, maxlength: "80", placeholder: t("Name"), "aria-label": t("Name"),
      onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); },
      oninput: (event) => { draft.name = event.target.value; ready(); },
    });
    const make = el("button", { class: "mmc-add", type: "submit", text: t("Make the set") });
    ready();
    page.append(el("form", {
      class: "mmc-ds-new", onsubmit: (event) => { event.preventDefault(); this.create(); },
    }, [
      el("h2", { text: t("New set") }), name,
      el("div", { class: "mmc-ds-teaches", role: "radiogroup", "aria-label": t("What it should teach") },
        Object.entries(TEACHES).map(([id, { name: label, says }]) => el("label", { class: "mmc-ds-teach" }, [
          el("input", { type: "radio", name: "mmc-ds-teaches", checked: this.draft.teaches === id,
            onchange: () => { this.draft.teaches = id; } }),
          el("span", {}, [el("b", { text: label() }), el("small", { text: says() })]),
        ]))),
      // None is ticked: every model more is another caption for every file.
      this.models.length ? el("div", { class: "mmc-ds-teaches mmc-ds-for", role: "group", "aria-label": t("Captions for") }, [
        el("h3", { text: t("Captions for") }),
        ...this.models.map((model) => el("label", { class: "mmc-ds-tick" }, [
          el("input", { type: "checkbox", checked: draft.models.includes(model.id), onchange: (event) => {
            draft.models = this.models.map(({ id }) => id).filter((id) => (id === model.id ? event.target.checked : draft.models.includes(id)));
            ready();
          } }),
          el("span", { text: model.label }),
        ])),
        el("small", { class: "mmc-ds-help", text: t("The models you will train. Each gets a caption of its own for every file.") }),
      ]) : null,
      make,
    ]));
    const shelf = el("div", { class: "mmc-ds-shelf" }, [el("h2", { text: t("Your sets") })]);
    if (this.sets === null) shelf.append(el("p", { class: "mmc-ds-none", text: t("Reading the sets") }));
    else if (!this.sets.length) shelf.append(el("p", { class: "mmc-ds-none", text: t("No sets yet.") }));
    else shelf.append(el("div", { class: "mmc-ds-cards" }, this.sets.map((row) => this.card(row))));
    page.append(shelf);
    return page;
  }

  card(row) {
    // Two presses, the second on a button that says what it does.
    const remove = el("button", {
      class: "mmc-ds-small mmc-ds-carddrop", title: t("Take this set off the list. Its files stay where they are."),
      onclick: () => {
        if (remove.dataset.sure) { this.removeSet(row); return; }
        remove.dataset.sure = "1";
        remove.replaceChildren(el("span", { text: t("Really remove?") }));
      },
      onblur: () => { delete remove.dataset.sure; remove.replaceChildren(icon("trash", 13)); },
    }, [icon("trash", 13)]);
    return el("div", { class: "mmc-ds-card" }, [
      el("button", { class: "mmc-ds-cardopen", disabled: Boolean(row.problem), onclick: () => this.openSet(row.id) }, [
        el("div", { class: "mmc-ds-cover" }, [row.cover ? thumb(row.cover, false) : el("span", { class: "mmc-ds-noface" }, [icon("gallery", 26)])]),
        el("b", { text: row.name }),
        el("small", { class: row.problem ? "bad" : null, text: row.problem
          ?? t("{files} files, {n} captioned for {model}", { files: row.files, n: row.captioned, model: this.model(row.shown).label }) }),
      ]),
      row.problem ? null : remove,
    ]);
  }
}
