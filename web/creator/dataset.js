// The Dataset bench: a set of pictures, clips and recordings, and the caption
// each is trained with. This is the shell: the page of sets, the open set, and
// the saving. The design is `specs/dataset-bench-spec.md`.
//
//   - `datasetdoc.js`    the document and everything that may be done to it
//   - `datasetlist.js`   the list, and the caption editor
//   - `datasetpanel.js`  the selected file
//
// It belongs to no piece. A set outlives any one film, so it is opened from the
// tools and keeps itself in ComfyUI's `user/` folder.
//
// **Saving is not a button.** Every change is sent a moment after it is made,
// one request at a time, and closing waits for the last. The set carries a
// revision: a tab that is behind another is refused, and then this one stops
// saving and asks, because either answer it could pick alone would throw
// somebody's captions away.

import { el, icon, mark, dragsFiles, mountOverlay } from "./dom.js";
import { datasetCall, upload } from "./api.js";
import { openPicker } from "./picker.js";
import { addFiles, blank, byId, captioned, History, removeFiles, typeCaption, whoIn } from "./datasetdoc.js";
import { leftOut, ListView, thumb } from "./datasetlist.js";
import { FilePanel } from "./datasetpanel.js";
import { t } from "./i18n.js";

/** Where a file brought in from this computer lands: the other benches' shelf. */
const SUBFOLDER = "continuity/footage";
/** Which set was open last, on this browser. */
const LAST = "mmc.dataset.last";
/** How long after a change it is saved, in milliseconds. */
const SAVE_AFTER = 600;

const TEACHES = {
  people: { name: () => t("People"), says: () => t("One or several, each with a word of their own") },
  style: { name: () => t("A style"), says: () => t("How things are drawn or shot") },
  action: { name: () => t("An action"), says: () => t("Something that is done, in the same words every time") },
  everything: { name: () => t("Everything"), says: () => t("A full fine-tune, with no trigger word") },
};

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
const keepLast = (id) => { try { if (id) localStorage.setItem(LAST, id); else localStorage.removeItem(LAST); } catch { /* private window */ } };

class Dataset {
  constructor(options) {
    this.back = options.back ?? null;
    this.closed = new Promise((resolve) => { this.resolve = resolve; });
    this.models = [];          // the server's table: {id, label, takes}
    this.sets = null;          // the page of sets, or null while it is read
    this.doc = null;           // the open set
    this.gone = new Set();     // files whose source is no longer there
    this.chosen = new Set();
    this.anchor = null;        // where a shift-click's run starts
    this.filter = "all";
    this.history = new History();
    this.unsaved = false;
    this.saving = null;
    this.stuck = null;         // {status, text}: why this set cannot be saved at all
    this.error = null;
    this.working = null;
    this.draft = { name: "", teaches: "people" };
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
        if (this.doc) this.bringIn([...event.dataTransfer.files]);
      },
    }, [el("div", { class: "mmc-bn mmc-ds" }, [this.bar, this.say, this.room])]);
    this.list = new ListView(this);
    this.panel = new FilePanel(this);
    this.pills = el("div", { class: "mmc-ds-filters" });
    this.main = el("div", { class: "mmc-ds-main" }, [this.pills, this.list.root]);
    this.unmount = mountOverlay(this.overlay, () => this.close());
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

  /** Whether the bench is what the person is looking at: nothing over it. */
  onTop() {
    return !document.querySelector(".mmc-pop") && [...document.querySelectorAll(".mmc-overlay")].at(-1) === this.overlay;
  }

  key(event) {
    if (!this.doc || !this.onTop()) return;
    const at = event.target;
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
    if ((event.key === "Delete" || event.key === "Backspace") && !at.isContentEditable) {
      event.preventDefault();
      event.stopPropagation();
      this.removeChosen();
    }
  }

  paste(event) {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length || !this.doc || !this.onTop() || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    event.stopPropagation();
    this.bringIn(files);
  }

  /** Close, once what was typed is kept. Where it cannot be, the first press
   *  says so and the second closes all the same. */
  async close() {
    if (!(await this.settled())) return false;
    if (open !== this) return true;
    open = null;
    document.removeEventListener("keydown", this.keys, true);
    document.removeEventListener("paste", this.pasted, true);
    window.removeEventListener("beforeunload", this.leaving);
    this.unmount();
    this.resolve();
    return true;
  }

  async settled() {
    if (!this.doc || (!this.unsaved && !this.saving) || this.warned) return true;
    await this.save();
    if (!this.unsaved) return true;
    this.warned = true;
    this.paintSay();
    return false;
  }

  // ---- the page of sets --------------------------------------------------------

  async openSets() {
    this.doc = null;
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

  async leaveSet() { if (await this.settled()) { this.error = null; this.openSets(); } }

  async openSet(id, { quiet = false } = {}) {
    this.error = null;
    this.working = t("Opening the set");
    this.paintSay();
    try {
      const answer = await datasetCall("set", { query: { id } });
      if (open !== this) return;
      this.models = answer.models;
      this.take(answer.set, answer.gone);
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
  }

  take(doc, gone = []) {
    this.doc = doc;
    this.gone = new Set(gone);
    this.history = new History();
    this.chosen = new Set(doc.files.length ? [doc.files[0].id] : []);
    this.anchor = doc.files[0]?.id ?? null;
    this.filter = "all";
    this.unsaved = this.warned = false;
    this.stuck = null;
    keepLast(doc.id);
  }

  async create() {
    const name = this.draft.name.trim();
    if (!name || this.working) return;
    const doc = blank(name, this.draft.teaches);
    this.working = t("Making the set");
    this.error = null;
    this.paintSay();
    try {
      const { id } = await datasetCall("save", { body: { set: doc } });
      this.draft = { name: "", teaches: "people" };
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
        doc.rev = (await datasetCall("save", { body: { set: doc } })).rev;
        this.error = null;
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
    const doc = this.doc;
    const copy = { ...doc, id: null, rev: 0, name: t("{name} (copy)", { name: doc.name }) };
    // Before it is sent, so that what is typed meanwhile counts as unsaved.
    this.unsaved = this.warned = false;
    try {
      const kept = await datasetCall("save", { body: { set: copy } });
      Object.assign(doc, kept, { name: copy.name });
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

  /** A caption was typed in. Nothing under the hand is drawn again. */
  typed(fileId, text) {
    const model = this.doc.shown;
    if (!this.history.step(this.doc, (doc) => typeCaption(doc, fileId, model, text), `caption/${fileId}/${model}`)) return;
    this.dirty();
    this.list.refresh(fileId);
    if (this.chosen.has(fileId)) this.panel.refresh();
    this.paintBar();
    this.pills.replaceChildren(...this.filters());
    clearTimeout(this.pause);
    this.pause = setTimeout(() => this.history.rest(), 1500);
  }

  turn(forward) {
    if (!(forward ? this.history.redo(this.doc) : this.history.undo(this.doc))) return;
    this.dirty();
    this.changed();
  }

  /** After any change to what is in the set: what is selected has to exist. */
  changed() {
    this.chosen = new Set([...this.chosen].filter((id) => byId(this.doc.files, id)));
    if (this.filter !== "all" && this.filter !== "none" && !byId(this.doc.subjects, this.filter)) this.filter = "all";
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

  land(rows) {
    let ids = [];
    this.history.rest();
    this.filter = "all";
    this.history.step(this.doc, (doc) => { ids = addFiles(doc, rows); });
    this.chosen = new Set(ids);
    this.anchor = ids[0];
    this.dirty();
    this.changed();
    this.list.rows.get(ids[0])?.root.scrollIntoView({ block: "nearest" });
  }

  async bringIn(files) {
    if (this.working) return;
    const { doc } = this;
    const sound = this.hears();
    const landed = [], refused = [];
    for (const [at, file] of files.entries()) {
      this.working = t("Uploading {n} of {of}", { n: at + 1, of: files.length });
      this.paintSay();
      try {
        const asset = await upload(file, SUBFOLDER);
        if (["image", "video", ...(sound ? ["audio"] : [])].includes(asset.kind)) landed.push(asset);
        else refused.push(file.name);
      } catch (error) {
        refused.push(`${file.name} (${error.message})`);
      }
    }
    this.working = null;
    if (this.doc !== doc) return;
    this.error = refused.length ? t("Not added: {list}", { list: refused.join(", ") }) : null;
    if (landed.length) this.land(landed); else this.paintSay();
  }

  /** A model's row in the server's table; the one on screen unless named. */
  model(id = this.doc.shown) { return this.models.find((row) => row.id === id); }

  /** Whether any of the set's models trains on recordings. */
  hears() { return this.doc.models.some((id) => this.model(id).takes.includes("audio")); }

  // ---- what is on screen --------------------------------------------------------------

  visible() {
    const { doc, filter } = this;
    if (filter === "all") return doc.files;
    if (filter === "none") return this.bare ?? [];
    return doc.files.filter((file) => whoIn(doc, file).includes(filter));
  }

  /** Files the model on screen would train on that have no caption yet. */
  uncaptioned() {
    return this.doc.files.filter((file) => !leftOut(file, this.model()) && !captioned(file, this.doc.shown));
  }

  setFilter(filter) {
    this.filter = filter;
    // Held as it was when it was asked for: a file must not leave the list at
    // the first letter typed into it.
    this.bare = filter === "none" ? this.uncaptioned() : null;
    this.list.root.scrollTop = 0;
    this.render();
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
    this.dirty();
    this.render();
  }

  // ---- drawing --------------------------------------------------------------------------

  render() {
    this.paintBar();
    this.paintSay();
    if (!this.doc) { this.room.replaceChildren(this.setsPage()); return; }
    if (this.filter === "none") this.bare = this.bare?.map((file) => byId(this.doc.files, file.id)).filter(Boolean) ?? [];
    if (!this.doc.files.length) {
      this.room.replaceChildren(el("div", { class: "mmc-ds-start" }, [
        el("p", { text: this.hears()
          ? t("Add the pictures, clips and recordings to train on. Each gets a caption here.")
          : t("Add the pictures and clips to train on. Each gets a caption here.") }),
        this.addButton(),
        el("p", { class: "mmc-ds-help", text: t("Or drop files anywhere on this page.") }),
      ]));
      return;
    }
    this.list.render();
    this.panel.render();
    this.pills.replaceChildren(...this.filters());
    // The list stays mounted from one drawing to the next: taken out and put
    // back it would lose its place.
    if (this.main.parentNode !== this.room) this.room.replaceChildren(this.main, this.panel.root);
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
    ];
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
    if (this.count?.isConnected && this.barOf === doc && this.barModel === doc.shown) {
      this.count.textContent = done;
      this.undoButton.disabled = !this.history.back.length;
      this.redoButton.disabled = !this.history.forth.length;
      if (document.activeElement !== this.nameField) this.nameField.value = doc.name;
      return;
    }
    Object.assign(this, { barOf: doc, barModel: doc.shown });
    this.count = el("span", { class: "mmc-ds-done", text: done });
    this.undoButton = el("button", { class: "mmc-ds-tool", title: t("Undo (Ctrl+Z)"), "aria-label": t("Undo"),
      disabled: !this.history.back.length, onclick: () => this.turn(false) }, [icon("turnLeft", 15)]);
    this.redoButton = el("button", { class: "mmc-ds-tool", title: t("Redo (Ctrl+Shift+Z)"), "aria-label": t("Redo"),
      disabled: !this.history.forth.length, onclick: () => this.turn(true) }, [icon("turnRight", 15)]);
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
      shut);
  }

  /** The one line for what the bench is doing and what went wrong. */
  paintSay() {
    const act = (label, onclick) => el("button", { class: "mmc-ds-small", text: label, onclick });
    let row = [];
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
    this.say.replaceChildren(...row.filter(Boolean));
  }

  setsPage() {
    const page = el("div", { class: "mmc-ds-sets" });
    const name = el("input", {
      class: "mmc-bn-text", type: "text", value: this.draft.name, maxlength: "80", placeholder: t("Name"), "aria-label": t("Name"),
      onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); },
      oninput: (event) => { this.draft.name = event.target.value; make.disabled = !this.draft.name.trim(); },
    });
    const make = el("button", { class: "mmc-add", type: "submit", text: t("Make the set"), disabled: !this.draft.name.trim() });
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
