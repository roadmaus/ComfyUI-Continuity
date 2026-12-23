// Clearing out model files: the list Organize turns the LoRA grid and the
// checkpoints grid into.
//
// A list and not the cards. The cards are for choosing one file to use, and
// answer with a picture. This is for choosing many to lose, and the answer is in
// columns that can be compared and sorted: how often a file was rendered with,
// when last, how big it is. It holds every file of the folder, where the grid
// holds the newest few hundred, since what is cleared out is the oldest.
//
// A row is a file. The LoRA cards put a model's versions on one card, and the
// usual thing to throw away is two old versions out of three.
//
// The use count is a floor (`creator/usage.py`), so a file without one reads
// "no use found". What a piece or the settings name, and what is starred, is
// marked on its row, and Mark all passes over it.
//
// Delete asks once, and asks with the real numbers: the server counts the files,
// their sidecars and the bytes first. There is no undo. Archive does not ask,
// because it has one: the Archived view lists what was put away, to be restored
// or deleted from there.

import { el, icon, releaseVideo } from "./dom.js";
import { clearModels, listLorasNamed, listOrganize, loraPreviewUrl, planDelete, uiSetting } from "./api.js";
import { t, locale } from "./i18n.js";

const CHUNK = 80;
const LOOKAHEAD = 500;
const POLL_MS = 1500;
const MODEL_FILE = /\.(safetensors|sft|gguf|ckpt|pt2?|pth|bin|pkl)$/i;

const baseOf = (name) => name.split("/").pop();
const folderOf = (name) => name.split("/").slice(0, -1).join("/");

export function sizeText(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1024))} KB`;
}

const dateText = (seconds) => new Date(seconds * 1000)
  .toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

/** Every model file named anywhere in `value`. */
export function filesNamed(value, found = new Set(), seen = new Set()) {
  if (typeof value === "string") {
    if (MODEL_FILE.test(value)) found.add(value.replaceAll("\\", "/"));
  } else if (value && typeof value === "object" && !seen.has(value)) {
    seen.add(value);
    for (const item of Object.values(value)) filesNamed(item, found, seen);
  }
  return found;
}

/** What this piece and the settings' own picks name. */
export const filesInUse = (state) => filesNamed(
  [state, uiSetting("weights", null), uiSetting("upscale_weights", null), uiSetting("control_weights", null)]);

// Least used first is what the window is opened for; every other column starts
// on the end somebody clearing out would want to see.
const COLUMNS = [
  { key: "name", label: "File", down: false, by: (file) => baseOf(file.name).toLowerCase() },
  { key: "used", label: "Used", down: false, by: (file) => file.count },
  { key: "last", label: "Last used", down: false, by: (file) => file.last },
  { key: "added", label: "Added", down: false, by: (file) => file.mtime },
  { key: "size", label: "Size", down: true, by: (file) => file.size },
];

export class OrganizePane {
  /**
   * @param {object} options
   * @param {string} options.kind
   * @param {() => Set<string>} options.inUse
   * @param {() => string[]} [options.starred]
   * @param {() => object} [options.setUp]   name -> {at}, when a LoRA was last set up
   * @param {(names: string[], what: "delete"|"archive"|"restore") => void} options.onGone
   *        these left the model folder, or came back to it
   * @param {() => void} options.onDone
   */
  constructor({ kind, inUse, starred = () => [], setUp = () => ({}), onGone, onDone }) {
    Object.assign(this, { kind, inUse, starred, setUp, onGone, onDone });
    this.used = inUse();
    this.foot = el("div", { class: "mmc-modal-foot" });
    this.files = [];
    this.archived = false;   // showing what was put away, not what is installed
    this.marked = new Set();
    this.sort = "used";
    this.down = false;
    this.unusedOnly = false;
    this.view = () => true;
    this.query = "";
    this.known = new Map();   // name -> the sidecars' row, for the rows shown so far
    this.shown = 0;
    this.loaded = false;
    this.closed = false;
    this.from = null;
    this.plan = null;
    this.head = el("div", { class: "mmc-org-head" });
    this.list = el("div", { class: "mmc-org-list", onscroll: () => this.fill() });
    this.note = el("div", { class: "mmc-org-note" });
    this.element = el("div", { class: "mmc-org" }, [this.note, this.head, this.list, this.foot]);
    // Browsers cap how many videos a page may hold, so a row's preview has its
    // source only while it is near the screen.
    this.watch = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) releaseVideo(target);
        else if (!target.hasAttribute("src")) target.src = target.dataset.src;
      }
    }, { rootMargin: "300px" });
    this.renderFoot();
    this.load();
  }

  async load() {
    let body;
    try {
      body = await listOrganize(this.kind);
      this.error = null;
    } catch (error) {
      this.error = error.message;
    }
    if (this.closed) return;
    if (body) {
      this.body = body;
      this.files = (this.archived ? body.archived : body.files) ?? [];
      this.since = body.since;
      this.reading = body.reading;
      const held = new Set(this.files.map((file) => file.name));
      for (const name of [...this.marked]) if (!held.has(name)) this.marked.delete(name);
      // Old renders are still being read: the counts go up while it is open.
      if (this.reading) this.poll = setTimeout(() => this.load(), POLL_MS);
    }
    const first = !this.loaded;
    this.loaded = true;
    // Counts arriving must not take the list out from under a reader, nor an
    // armed Delete from under a finger: only the last answer redraws it.
    if (first || !this.reading) this.render();
    else this.renderNote();
  }

  /** Which files the window is on: its folder or shelf, and the search box. */
  show({ view = this.view, query = this.query }) {
    this.view = view;
    this.query = query.toLowerCase();
    if (this.loaded) this.render();
  }

  unused(file) {
    return !file.count && !this.setUp()[file.name]?.at;
  }

  visible() {
    const column = COLUMNS.find((entry) => entry.key === this.sort);
    const way = this.down ? -1 : 1;
    const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return this.files
      // The archive is one list: its folders may be gone from the ones beside it.
      .filter((file) => (this.archived || this.view(file.name)) && (!this.unusedOnly || this.unused(file))
        && (!this.query || `${file.name} ${this.known.get(file.name)?.title ?? ""}`.toLowerCase().includes(this.query)))
      // Among equals the biggest first: that is the one worth looking at.
      .sort((a, b) => way * order(column.by(a), column.by(b)) || b.size - a.size || order(a.name, b.name));
  }

  render() {
    this.renderNote();
    this.head.replaceChildren(el("span", {}), ...COLUMNS.map((column) => el("button", {
      class: `mmc-org-col mmc-org-${column.key}`, "aria-pressed": this.sort === column.key,
      onclick: () => {
        this.down = this.sort === column.key ? !this.down : column.down;
        this.sort = column.key;
        this.render();
      },
    }, [t(column.label), this.sort === column.key ? el("i", { class: this.down ? "down" : "" }, [icon("chevron", 10)]) : null])));
    for (const video of this.list.querySelectorAll("video")) releaseVideo(video);
    this.rows = this.visible();
    this.cells = new Map();
    this.shown = 0;
    this.from = null;
    this.list.scrollTop = 0;
    this.tail = el("div", { class: "mmc-org-tail" });
    this.list.replaceChildren(this.tail);
    if (!this.rows.length) {
      this.tail.textContent = this.error ? t("Could not read {kind}: {error}", { kind: this.kind, error: this.error })
        : this.unusedOnly ? t("Nothing unused here.") : t("No files here.");
    }
    this.fill();
    this.renderFoot();
  }

  renderNote() {
    const reading = this.reading && t("Reading your old renders for use counts: {done} of {total}", this.reading);
    this.note.replaceChildren(
      el("button", {
        class: "mmc-gal-type", "aria-pressed": this.unusedOnly,
        // Nothing is known to be unused until every render has been read.
        disabled: !!this.reading && !this.unusedOnly,
        text: t("No use found"),
        onclick: () => { this.unusedOnly = !this.unusedOnly; this.render(); },
      }),
      el("button", {
        class: "mmc-gal-type", "aria-pressed": this.archived,
        text: t("Archived ({count})", { count: this.body?.archived?.length ?? 0 }),
        onclick: () => this.setArchived(!this.archived),
      }),
      el("span", {
        text: reading || this.archived && t("Kept in {folder}", { folder: (this.body?.archive ?? []).join(", ") }) || t("Counted from the renders you still have, and from every run since {date}.",
                           { date: this.since ? dateText(this.since) : "" }),
      }),
    );
  }

  setArchived(archived) {
    if (this.busy) return;
    this.archived = archived;
    this.files = (archived ? this.body?.archived : this.body?.files) ?? [];
    this.marked.clear();
    this.render();
  }

  fill() {
    if (!this.rows || this.shown >= this.rows.length) return;
    const bottom = this.list.getBoundingClientRect().bottom + LOOKAHEAD;
    while (this.shown < this.rows.length && this.tail.getBoundingClientRect().top < bottom) {
      const batch = this.rows.slice(this.shown, this.shown + CHUNK);
      for (const file of batch) {
        const cell = this.row(file);
        this.cells.set(file.name, cell);
        this.list.insertBefore(cell, this.tail);
      }
      this.shown += batch.length;
      this.describe(batch.map((file) => file.name).filter((name) => !this.known.has(name)));
    }
  }

  /** Titles and pictures, for the rows on show. Late, and nothing waits for it. */
  async describe(names) {
    if (!names.length || this.archived) return;
    let body;
    try { body = await listLorasNamed(names, this.kind); } catch { return; }
    if (this.closed) return;
    for (const row of body.loras ?? []) {
      this.known.set(row.name, row);
      const cell = this.cells.get(row.name);
      const file = cell && this.files.find((entry) => entry.name === row.name);
      if (file) this.redraw(file);
    }
  }

  redraw(file) {
    const old = this.cells.get(file.name);
    if (!old) return;
    for (const video of old.querySelectorAll("video")) { this.watch.unobserve(video); releaseVideo(video); }
    const next = this.row(file);
    old.replaceWith(next);
    this.cells.set(file.name, next);
  }

  art(name) {
    const preview = this.known.get(name)?.preview;
    const art = el("span", { class: "mmc-org-art" });
    if (preview === "image") {
      art.appendChild(el("img", { src: loraPreviewUrl(name, this.kind), loading: "lazy", alt: "" }));
    } else if (preview === "video") {
      const video = el("video", { muted: true, playsinline: true, preload: "metadata" });
      video.muted = true;
      video.dataset.src = `${loraPreviewUrl(name, this.kind)}#t=0.12`;
      this.watch.observe(video);
      art.appendChild(video);
    } else {
      art.appendChild(icon(this.kind === "loras" ? "effect" : "weights", 18));
    }
    return art;
  }

  row(file) {
    const { name } = file;
    const row = this.known.get(name);
    const title = [row?.title, row?.version].filter(Boolean).join(" · ");
    const at = this.setUp()[name]?.at;
    const last = file.last ? dateText(file.last)
      : at ? t("set up {date}", { date: dateText(at / 1000) }) : "–";
    return el("button", {
      class: "mmc-org-row", role: "checkbox", "aria-checked": this.marked.has(name), title: name,
      // Shift-click is a run here, not a text selection.
      onmousedown: (event) => { if (event.shiftKey) event.preventDefault(); },
      onclick: (event) => this.mark(name, event.shiftKey),
    }, [
      el("span", { class: "mmc-org-box" }),
      el("span", { class: "mmc-org-name" }, [
        this.art(name),
        el("span", { class: "mmc-org-words" }, [
          el("b", { text: baseOf(name) }),
          el("small", { text: [title, folderOf(name)].filter(Boolean).join("  ·  ") }),
        ]),
        this.used.has(name) ? el("em", { text: t("in use"), title: t("This piece or your settings name this file.") }) : null,
        this.starred().includes(name) ? el("em", { title: t("Favorites") }, [icon("star", 12)]) : null,
      ]),
      el("span", { class: "mmc-org-used", text: file.count ? t("{count}×", { count: file.count })
        : this.reading ? "…" : this.unused(file) ? t("no use found") : "–" }),
      el("span", { class: "mmc-org-last", text: last }),
      el("span", { class: "mmc-org-added", text: dateText(file.mtime) }),
      el("span", { class: "mmc-org-size", text: sizeText(file.size) }),
    ]);
  }

  mark(name, run) {
    if (this.busy) return;
    const names = this.rows.map((file) => file.name);
    const start = run && this.from ? names.indexOf(this.from) : -1;
    if (start >= 0) {
      const end = names.indexOf(name);
      for (const each of names.slice(Math.min(start, end), Math.max(start, end) + 1)) this.marked.add(each);
    } else if (!this.marked.delete(name)) {
      this.marked.add(name);
    }
    this.from = name;
    this.remark();
  }

  /** The rows say what is marked, and so does the foot. */
  remark() {
    for (const [name, cell] of this.cells ?? []) cell.setAttribute("aria-checked", String(this.marked.has(name)));
    this.renderFoot();
  }

  /** What Mark all marks: everything shown but what is starred or in use. */
  loose() {
    const kept = new Set([...this.used, ...this.starred()]);
    return (this.rows ?? []).map((file) => file.name).filter((name) => !kept.has(name));
  }

  /** Rebuilt on every change of what is marked, which is also what disarms
   *  Delete: a confirmation is for the numbers it was asked with. */
  renderFoot(problem = null) {
    this.plan = null;
    const marked = this.files.filter((file) => this.marked.has(file.name));
    const shown = new Set((this.rows ?? []).map((file) => file.name));
    const away = marked.filter((file) => !shown.has(file.name)).length;
    const bytes = marked.reduce((sum, file) => sum + file.size, 0);
    const loose = this.loose();
    const all = loose.length > 0 && loose.every((name) => this.marked.has(name));
    this.says = el("span", {
      class: `mmc-slots${problem ? " full" : ""}`,
      text: problem || (!marked.length ? t("Click to mark, shift-click for a run")
        : [t("{count} marked", { count: marked.length }), sizeText(bytes),
           away ? t("{count} of them not shown", { count: away }) : null].filter(Boolean).join(" · ")),
    });
    this.deleteButton = el("button", {
      class: "mmc-del", text: t("Delete"), disabled: !marked.length, onclick: () => this.askDelete(),
    });
    this.foot.replaceChildren(
      this.says,
      el("button", {
        class: "mmc-ghost", disabled: !loose.length, text: all ? t("Unmark all") : t("Mark all"),
        title: t("Passes over what is starred or in use"),
        onclick: () => {
          for (const name of loose) { if (all) this.marked.delete(name); else this.marked.add(name); }
          this.remark();
        },
      }),
      el("button", {
        class: "mmc-ghost", disabled: !marked.length, text: this.archived ? t("Restore") : t("Archive"),
        title: this.archived ? t("Move back to the folder it came from")
          : t("Move out of ComfyUI's model folders, sidecars included. Can be restored; frees no disk space."),
        onclick: () => this.clear("archive", [...this.marked]),
      }),
      this.deleteButton,
      el("button", { class: "mmc-add", text: t("Done"), onclick: () => this.onDone() }),
    );
  }

  async askDelete() {
    if (this.busy) return;
    const names = [...this.marked];
    if (this.plan) return this.clear("delete", names);
    const button = this.deleteButton;
    button.disabled = true;
    let plan;
    try { plan = await planDelete(this.kind, names, this.archived); } catch (error) { return this.renderFoot(error.message); }
    // Something was marked meanwhile, and the foot has been drawn again.
    if (this.closed || button !== this.deleteButton) return;
    const live = this.archived ? 0 : names.filter((name) => this.used.has(name)).length;
    this.plan = plan;
    button.disabled = false;
    button.classList.add("armed");
    button.textContent = t("Really delete {count}?", { count: plan.files });
    this.says.classList.toggle("full", live > 0);
    this.says.textContent = [
      t("{sidecars} sidecar files go too, {size} in all. This cannot be undone.",
        { sidecars: plan.sidecars, size: sizeText(plan.bytes) }),
      live ? t("In use here: {count}.", { count: live }) : null,
    ].filter(Boolean).join(" ");
  }

  async clear(what, names) {
    if (this.busy) return;
    this.busy = true;
    for (const button of this.foot.querySelectorAll("button")) button.disabled = true;
    if (what === "delete") this.deleteButton.textContent = t("Deleting…");
    const live = names.filter((name) => this.used.has(name));
    let body = null;
    let problem = null;
    try {
      body = await clearModels(what, this.kind, names, this.archived);
    } catch (error) {
      problem = error.message;
    }
    this.busy = false;
    // Deleting from the archive takes nothing away that was still installed.
    if (body?.done.length && !(this.archived && what === "delete")) {
      this.onGone(body.done, this.archived ? "restore" : what);
      this.used = this.inUse();
    }
    if (this.closed) return;
    for (const name of body?.done ?? []) this.marked.delete(name);
    if (body?.failed.length) {
      const first = t("{name}: {error}", { name: baseOf(body.failed[0].name), error: body.failed[0].error });
      problem = body.failed.length === 1 ? first
        : t(what === "delete" ? "{count} files not deleted — {first}" : "{count} files not moved — {first}", { count: body.failed.length, first });
    }
    clearTimeout(this.poll);
    await this.load();
    if (this.closed) return;
    // The list is drawn by the last poll only while old renders are being read.
    if (this.reading) this.render();
    if (problem) return this.renderFoot(problem);
    const count = body.done.length;
    const hit = !this.archived && what === "archive" && body.done.filter((name) => live.includes(name)).length;
    this.says.textContent = what === "delete" ? t("Deleted {count}, {size} freed", { count, size: sizeText(body.bytes) })
      : this.archived ? t("Restored {count}", { count })
      : [t("Archived {count}", { count }), hit ? t("In use here: {count}.", { count: hit }) : null].filter(Boolean).join(". ");
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.poll);
    this.watch.disconnect();
    for (const video of this.list.querySelectorAll("video")) releaseVideo(video);
  }
}
