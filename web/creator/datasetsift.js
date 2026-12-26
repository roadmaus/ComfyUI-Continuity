// Sorting a set out: every file measured once, the ones that look alike shown
// side by side, and an order to go through the rest in.
//
// What is measured and what counts as alike is `creator/dataset_sift.py`'s, and
// what is wrong with a file comes with the other checks. The groups are made
// here (`datasetdoc.alikeGroups`), out of the files that still train, so that
// leaving one out, or an undo, shows at once.
//
// **Nothing is left out by itself.** One of each group is proposed to stay, and
// the person says. Files that look alike and are all wanted are remembered in
// the document (`distinct`) and not brought up again.
//
// **A number holds for a file as it was framed and trimmed.** Each is kept with
// what it was measured of, so one that is cropped afterwards has none until it
// is measured again, and has it back when the crop is undone.

import { el, icon, mountOverlay } from "./dom.js";
import { datasetCall, viewUrl } from "./api.js";
import { alikeGroups, byId, captioned, leaveOut, tellApart } from "./datasetdoc.js";
import { nameOf, thumb } from "./datasetlist.js";
import { run as runJob } from "./queue.js";
import { t } from "./i18n.js";

const AT_ONCE = 12;

/** The server's checks that are about a file as a picture, as the filters say them. */
export const FAULTS = {
  soft: () => t("Blurred"), small: () => t("Small"), dark: () => t("Dark"), burnt: () => t("Burnt out"), blocky: () => t("Compressed"),
};

/** What the list can be sorted by: a number, the least of it first. */
export const ORDERS = {
  sharp: [() => t("Blurred first"), (one) => one.sharp ?? Infinity],
  small: [() => t("Smallest first"), (one) => one.width * one.height],
  dark: [() => t("Darkest first"), (one) => one.light],
  pale: [() => t("Brightest first"), (one) => -(one.white >= 1 ? 255 : one.rest)],
};

const formOf = (file) => JSON.stringify([file.file, file.trim ?? null, file.crop ?? null]);

/** What the bench knows of its files as pictures. */
export class Sifted {
  constructor(bench) {
    this.bench = bench;
    this.measured = {};
    this.pairs = [];
    this.of = new Map();      // file id -> what its numbers are about
    this.failed = new Map();  // file id -> the same, for one that could not be read
  }

  /** Read what the server has. The set has to be saved. */
  async read() {
    const { bench } = this, { doc } = bench;
    const forms = new Map(doc.files.map((file) => [file.id, formOf(file)]));
    const { measured, pairs } = await datasetCall("sift", { query: { id: doc.id } });
    if (bench.doc !== doc) return;
    Object.assign(this, { measured, pairs, of: new Map(Object.keys(measured).map((id) => [id, forms.get(id)])) });
  }

  /** The numbers of a file, or null where they are not about it as it is. */
  numbers(file) { return this.of.get(file.id) === formOf(file) ? this.measured[file.id] : null; }

  get any() { return this.bench.doc.files.some((file) => this.numbers(file)); }

  /** The files that are still to be measured. */
  rest() {
    return this.bench.doc.files.filter((file) => file.kind !== "audio" && !file.out && !this.bench.gone.has(file.id)
      && !this.numbers(file) && this.failed.get(file.id) !== formOf(file));
  }

  groups() { return alikeGroups(this.bench.doc, this.pairs, (file) => this.numbers(file)); }

  sorted(files, order) {
    const by = ORDERS[order]?.[1];
    if (!by) return files;
    const rank = new Map(files.map((file) => { const one = this.numbers(file); return [file.id, one ? by(one) : Infinity]; }));
    return [...files].sort((a, b) => (rank.get(a.id) === rank.get(b.id) ? 0 : rank.get(a.id) - rank.get(b.id)));
  }
}

/** A run like those that write captions (`datasetrun.js`), to the bench. */
export class Sift {
  constructor(bench) {
    const files = bench.sifted.rest();
    Object.assign(this, { bench, doc: bench.doc, stopped: false, says: "", at: null, writes: [], id: "sift",
      ids: files.map((file) => file.id), measured: 0, failed: 0 });
  }

  get live() { return !this.stopped && this.bench.doc === this.doc && this.bench.run === this; }

  /** The few files that are being opened are finished; no more are asked for. */
  async stop() {
    this.stopped = true;
    this.says = t("Stopping");
    this.bench.paintSay();
  }

  async go() {
    const { bench, doc, ids } = this;
    for (const id of ids) bench.trouble.delete(id);
    for (let at = 0; at < ids.length && this.live; at += AT_ONCE) {
      this.says = t("Measuring the files, {n} of {of}", { n: at + 1, of: ids.length });
      bench.paintSay();
      await bench.save();
      if (bench.unsaved) { this.stopped = true; break; }
      const some = ids.slice(at, at + AT_ONCE).filter((id) => byId(doc.files, id));
      const forms = new Map(some.map((id) => [id, formOf(byId(doc.files, id))]));
      try {
        const { failed } = await runJob("/continuity/dataset/measure", { id: doc.id, files: some });
        if (bench.doc !== doc) return;
        for (const [id, why] of Object.entries(failed)) { bench.sifted.failed.set(id, forms.get(id)); bench.trouble.set(id, why); }
        this.failed += Object.keys(failed).length;
        this.measured += some.length - Object.keys(failed).length;
      } catch (error) {
        this.stopped = true;
        if (bench.doc === doc) bench.error = error.message;
      }
    }
    if (bench.doc !== doc || !this.measured) return;
    try {
      await bench.sifted.read();
      // The checks come with a save, and nothing in the set has changed.
      bench.unsaved = true;
      await bench.save();
    } catch (error) {
      bench.error = error.message;
    }
    if (bench.doc === doc) bench.redraw();
  }

  outcome() {
    if (!this.measured && !this.failed) return null;
    const { bench } = this, groups = bench.sifted.groups().length;
    const poor = new Set(bench.checks.filter((row) => row.check in FAULTS).flatMap((row) => row.files)).size;
    return [t("Files measured: {n}.", { n: this.measured }),
      groups ? t("Groups that look alike: {n}.", { n: groups }) : t("No two of them look alike."),
      poor ? t("Blurred, small, dark, burnt out or compressed: {n}.", { n: poor }) : "",
      this.failed ? t("Files that need a look: {n}.", { n: this.failed }) : ""].filter(Boolean).join(" ");
  }
}

/** Go through the groups that look alike, one after another. */
export const openAlike = (bench) => new Alike(bench).open();

class Alike {
  constructor(bench) {
    Object.assign(this, { bench, doc: bench.doc, at: 0, off: new Set(), done: 0 });
  }

  open() {
    this.title = el("span", { class: "mmc-ds-help", role: "status" });
    this.cards = el("div", { class: "mmc-ds-twins" });
    this.go = el("button", { class: "mmc-add", onclick: () => this.settle(this.off) });
    this.all = el("button", { class: "mmc-ds-small", title: t("They are different enough, and are not brought up again (A)"), text: t("Keep them all"), onclick: () => this.settle(new Set()) });
    const step = (by, text, title) => el("button", { class: "mmc-ds-small", title, "aria-label": title, text, onclick: () => this.move(by) });
    this.steps = el("div", { class: "mmc-ds-doing" }, [step(-1, "←", t("The group before (left arrow)")), step(1, "→", t("Skip this group (right arrow)"))]);
    this.overlay = el("div", { class: "mmc-overlay" }, [el("div", { class: "mmc-ds-split mmc-ds-alike", role: "dialog", "aria-label": t("Files that look alike") }, [
      el("div", { class: "mmc-ds-splithead" }, [el("b", { text: t("Files that look alike") }), this.title,
        el("button", { class: "mmc-close", text: "✕", title: t("Close"), onclick: () => this.close() })]),
      this.cards,
      el("p", { class: "mmc-ds-help", text: t("Click a file, or press its number, to keep it or leave it out. Enter goes on, Ctrl+Z takes the last answer back.") }),
      el("div", { class: "mmc-ds-splitfoot" }, [this.steps, el("span", { class: "mmc-bn-gap" }), this.all, this.go]),
    ])]);
    this.unmount = mountOverlay(this.overlay, () => this.close());
    document.addEventListener("keydown", this.keys = (event) => this.key(event), true);
    this.show();
  }

  show() {
    const groups = this.bench.sifted.groups();
    if (this.bench.doc !== this.doc || !groups.length) { this.close(); return; }
    this.at = Math.min(Math.max(0, this.at), groups.length - 1);
    this.group = groups[this.at];
    this.off = new Set(this.group.slice(1).map((file) => file.id));
    this.title.textContent = t("{n} of {of}", { n: this.at + 1, of: groups.length });
    this.steps.hidden = groups.length < 2;
    this.paint();
    this.go.focus({ preventScroll: true });
  }

  paint() {
    const { bench } = this;
    this.cards.replaceChildren(...this.group.map((file, at) => {
      const one = bench.sifted.numbers(file), out = this.off.has(file.id);
      const said = [`${one.width} × ${one.height}`, one.sharp === null ? null : t("Sharpness {n}", { n: Math.round(one.sharp * 100) }),
        bench.doc.models.some((model) => captioned(file, model)) ? t("Has a caption") : null, file.approved ? t("Good example") : null, file.mask ? t("Mask") : null];
      // Whole, not the small one of the list: this is where they are told apart.
      const picture = file.kind === "image" ? el("img", { src: viewUrl(file.file, { crop: file.crop }), alt: "", draggable: "false" }) : thumb(file, false);
      return el("button", { class: `mmc-ds-twin${out ? " out" : ""}`, "aria-pressed": !out, "data-file": file.id, onclick: () => this.flip(at) }, [
        el("div", { class: "mmc-ds-twinpic" }, [picture, file.kind === "video" ? el("span", { class: "mmc-ds-play" }, [icon("play", 10)]) : null]),
        el("b", { text: `${at < 9 ? `${at + 1}  ` : ""}${out ? t("Leave out") : t("Keep")}` }),
        el("span", { class: "mmc-ds-file", text: nameOf(file), title: file.file }),
        el("small", { text: said.filter(Boolean).join(" · ") }),
      ]);
    }));
    const n = this.off.size;
    this.go.textContent = n ? t("Leave {n} out", { n }) : t("Keep them all");
    // One of them has to stay: a group nobody wants is left out in the list.
    this.go.disabled = n === this.group.length;
    this.all.hidden = !n;
  }

  flip(at) {
    const id = this.group[at]?.id;
    if (!id) return;
    if (!this.off.delete(id)) this.off.add(id);
    this.paint();
    this.cards.children[at].focus({ preventScroll: true });
  }

  /** Leave these out, and remember that the others of the group are all wanted. */
  settle(off) {
    if (this.bench.doc !== this.doc) { this.close(); return; }
    const out = [...off], kept = this.group.map((file) => file.id).filter((id) => !off.has(id));
    if (!kept.length) return;
    this.bench.history.rest();
    this.bench.edit((doc) => { leaveOut(doc, out, true); if (kept.length > 1) tellApart(doc, kept); });
    this.done += 1;
    this.show();
  }

  move(by) { this.at += by; this.show(); }

  async back() {
    if (!this.done) return;
    this.done -= 1;
    await this.bench.turn(false);
    if (this.unmount) this.show();
  }

  key(event) {
    if ([...document.querySelectorAll(".mmc-overlay")].at(-1) !== this.overlay || event.altKey) return;
    const undo = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey;
    if (!undo && (event.ctrlKey || event.metaKey)) return;
    const does = undo ? () => this.back()
      : /^[1-9]$/.test(event.key) ? () => this.flip(Number(event.key) - 1)
      : { ArrowLeft: () => this.move(-1), ArrowRight: () => this.move(1), a: () => this.settle(new Set()), A: () => this.settle(new Set()),
        // On a card too, where a press would turn it over. Space does that.
        Enter: () => { if (!event.repeat && !this.go.disabled && !event.target.closest?.(".mmc-close, .mmc-ds-small")) this.settle(this.off); else return false; return true; } }[event.key];
    if (!does || does() === false) return;
    event.preventDefault();
    event.stopPropagation();
  }

  close() {
    if (!this.unmount) return;
    document.removeEventListener("keydown", this.keys, true);
    this.unmount();
    this.unmount = null;
  }
}
