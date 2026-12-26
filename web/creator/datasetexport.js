// The Dataset bench's export panel: which model and trainer the folder is for,
// what will be in it, what stands in the way, and the button.
//
// **The plan is the server's.** `POST /continuity/dataset/plan` measures the
// sources and says what each file will come to, by the same code that writes
// them, so nothing here works out a frame count. It is read off the saved set:
// it is asked for after a save and never while one is due.
//
// **Writing is a job on ComfyUI's queue**, with its progress bar and its Cancel.
// It goes on when the panel is left, and the result is here on coming back.

import { el, icon } from "./dom.js";
import { datasetCall, revealFolder } from "./api.js";
import { byId } from "./datasetdoc.js";
import { says } from "./datasetchecks.js";
import { nameOf } from "./datasetlist.js";
import { run as runJob, stopPrompt } from "./queue.js";
import { t } from "./i18n.js";

const PROBLEMS = {
  too_short: () => t("Shorter than 5 frames at 24 a second."),
  short_voice: () => t("Shorter than 0.92 s, which is the shortest recording that trains."),
  too_small: () => t("Smaller than 32 pixels on one side."),
  no_still: () => t("No still has been chosen for this clip. Pick one, or let it be looked at."),
  unreadable: (row) => t("The file could not be read: {why}", { why: row.why }),
};
const KINDS = {
  picture: (n) => t("Pictures: {n}", { n }), still: (n) => t("Stills from clips: {n}", { n }),
  clip: (n) => t("Clips: {n}", { n }), voice: (n) => t("Recordings: {n}", { n }),
};
const SIZES = [["0.25", () => t("About 0.25 megapixels")], ["0.5", () => t("About 0.5 megapixels")], ["full", () => t("As large as they are")]];

/** What an export makes of one file, in a line. */
export function comesTo(row) {
  if (row.mask === "own" && !row.problem) return t("{what}, with its mask", { what: comesTo({ ...row, mask: null }) });
  if (row.problem) return PROBLEMS[row.problem](row);
  const size = `${row.width} × ${row.height}`;
  if (row.as === "voice") return t("{seconds} s of sound", { seconds: row.seconds.toFixed(2) });
  if (row.as === "still") return t("One still, {size}", { size });
  if (row.as === "picture") return row.copied ? t("Copied as it is, {size}", { size }) : t("Written as PNG, {size}", { size });
  const told = { seconds: row.seconds.toFixed(2), frames: row.frames, size };
  return row.sound ? t("{seconds} s at 24 fps, {frames} frames, {size}, with sound", told)
    : t("{seconds} s at 24 fps, {frames} frames, {size}, without sound", told);
}

export class ExportPanel {
  constructor(bench) {
    this.bench = bench;
    this.root = el("aside", { class: "mmc-ds-panel mmc-ds-setup", "aria-label": t("Export") });
    this.files = el("div", { class: "mmc-ds-part" });
    this.stops = el("div", { class: "mmc-ds-part" });
    this.end = el("div", { class: "mmc-ds-part" });
    this.forget();
  }

  /** Another set was opened: nothing said about the last one holds. */
  forget() {
    this.rows = null;    // the plan, for `rowsFor`
    this.rowsFor = null;
    this.error = null;
    this.done = null;    // what the last export wrote
    this.failed = null;
    this.going = null;   // {share, prompt, stopped}
    this.asked = 0;
  }

  render() {
    const { bench } = this;
    const { doc } = bench;
    const clips = bench.model().takes.includes("audio");
    this.root.replaceChildren(...[
      bench.setup.section(t("Export for"), [
        this.choice(doc.models.map((id) => [id, bench.model(id).label]), doc.shown, (id) => bench.show(id), t("Model")),
        this.choice([["fizgig", "Fizgig"], ["ai-toolkit", "ai-toolkit"]], doc.trainer,
          (id) => bench.edit((held) => { held.trainer = id; }), t("Trainer")),
      ]),
      clips ? bench.setup.section(t("Size of the clips"), [
        this.choice(SIZES.map(([id, name]) => [id, name()]), doc.size, (id) => bench.edit((held) => { held.size = id; }), t("Size of the clips")),
        el("p", { class: "mmc-ds-help", text: t("Never larger than the source. More pixels train more slowly.") }),
      ]) : null,
      this.stops, this.files, this.end,
    ].filter(Boolean));
    this.paint();
    this.refresh();
  }

  choice(rows, now, change, label) {
    const select = el("select", { "aria-label": label, disabled: Boolean(this.going), onchange: (event) => change(event.target.value) },
      rows.map(([id, name]) => el("option", { value: id, text: name })));
    select.value = now;
    return select;
  }

  /** Ask what would be written, for the set as it was last saved. */
  async refresh() {
    const { bench } = this;
    const { doc } = bench;
    if (bench.side !== "export" || !doc || bench.unsaved || bench.stuck) return;
    const wanted = `${doc.id}/${doc.rev}/${doc.shown}`;
    if (this.rowsFor === wanted) return;
    const turn = this.asked += 1;
    try {
      const answer = await datasetCall("plan", { body: { id: doc.id, for: doc.shown } });
      if (turn !== this.asked || bench.doc !== doc) return;
      Object.assign(this, { rows: answer.rows, rowsFor: wanted, error: null });
    } catch (error) {
      if (turn !== this.asked || bench.doc !== doc) return;
      Object.assign(this, { rows: null, rowsFor: null, error: error.message });
    }
    this.paint();
  }

  /** What stops an export for the model on screen, as rows of the checks. */
  blocked() {
    const { doc, checks } = this.bench;
    return checks.filter((row) => row.stop && (!row.model || row.model === doc.shown));
  }

  paint() {
    const { bench, going } = this;
    const { doc } = bench;
    if (!doc) return;
    const ready = this.rowsFor === `${doc.id}/${doc.rev}/${doc.shown}` && !bench.unsaved;
    const rows = ready ? this.rows : null;
    // The checks have said these already, in their own words.
    const named = new Set(this.blocked().flatMap((row) => row.files ?? []));
    const bad = (rows ?? []).filter((row) => row.problem);
    const press = (ids, text) => el("button", { text, onclick: () => bench.gather(ids, doc.shown) });
    const stops = [
      ...this.blocked().map((row) => [says(row), row.files ? press(row.files, t("Files: {n}", { n: row.files.length })) : null]),
      ...bad.filter((row) => !named.has(row.file)).map((row) => [comesTo(row), press([row.file], nameOf(byId(doc.files, row.file) ?? { file: row.name }))]),
    ];
    this.stops.hidden = !stops.length;
    this.stops.replaceChildren(el("h3", { text: t("Before it can be written") }),
      ...stops.map(([text, button]) => el("div", { class: "mmc-ds-check stop" }, [el("span", { text }), button].filter(Boolean))));

    const folders = new Map();
    for (const row of rows ?? []) folders.set(row.folder, (folders.get(row.folder) ?? 0) + 1);
    const kinds = Object.entries(KINDS).map(([kind, name]) => [name, (rows ?? []).filter((row) => row.as === kind).length]).filter(([, n]) => n);
    this.files.replaceChildren(el("h3", { text: t("What will be written") }), ...(this.error ? [el("p", { class: "mmc-ds-bad", text: this.error })]
      : !rows ? [el("p", { class: "mmc-ds-help mmc-ds-busy", text: t("Reading the files") })]
      : !rows.length ? [el("p", { class: "mmc-ds-help", text: t("Nothing in the set is for this model.") })]
      : [el("p", { class: "mmc-ds-help", text: kinds.map(([name, n]) => name(n)).join(" · ") }),
        ...this.masks(rows),
        ...[...folders].map(([folder, n]) => el("div", { class: "mmc-ds-folder" }, [el("span", { class: "mmc-ds-word", text: `${folder}/` }), el("span", { text: t("Files: {n}", { n }) })]))]));

    const done = this.done?.doc === doc.id ? this.done : null;
    this.end.replaceChildren(...(going ? [
      el("progress", { class: "mmc-ds-bar", max: "1", value: String(going.share), "aria-label": t("Writing the folder") }),
      el("span", { class: "mmc-ds-help", text: going.stopped ? t("Stopping") : t("Writing the folder") }),
      going.stopped ? null : el("button", { class: "mmc-ds-small", text: t("Stop"), onclick: () => this.stop() }),
    ] : [
      el("button", { class: "mmc-add", text: t("Write the folder"), disabled: !rows?.length || stops.length > 0, onclick: () => this.go() }),
      this.failed ? el("p", { class: "mmc-ds-bad", text: this.failed }) : null,
      done ? el("p", { class: "mmc-ds-help", text: t("Written, {n} files with their captions. READ ME.txt in it has the steps for the trainer.", { n: done.files }) }) : null,
      done ? el("p", { class: "mmc-ds-reads", text: done.path }) : null,
      done ? el("button", { class: "mmc-ds-small", onclick: () => this.reveal(done) }, [icon("folder", 13), el("span", { text: t("Open folder") })]) : null,
      el("p", { class: "mmc-ds-help", text: t("Copies only. An earlier export for this model is kept in .versions.") }),
    ]).filter(Boolean));
  }

  /** What becomes of the masks, where the set has any. */
  masks(rows) {
    const own = rows.filter((row) => row.mask === "own").length, white = rows.filter((row) => row.mask === "white").length;
    if (!own) return [];
    const said = this.bench.doc.trainer === "fizgig"
      ? t("Each lies beside its picture as -masklabel.png. In Fizgig, tick “Train on the parts your masks show”.")
      : white ? t("In a folder of their own. {n} pictures without one get a white mask, because ai-toolkit would otherwise skip them beside a picture that has one.", { n: white })
        : t("In a folder of their own, which ai-toolkit.yaml names.");
    return [el("p", { class: "mmc-ds-help", text: `${t("Masks: {n}", { n: own })}. ${said}` })];
  }

  async go() {
    const { bench } = this;
    const { doc } = bench;
    if (this.going) return;
    const going = this.going = { share: 0, prompt: null, stopped: false };
    this.failed = this.done = null;
    this.render();
    try {
      await bench.save();
      if (bench.unsaved) return;
      const done = await runJob("/continuity/dataset/export", { id: doc.id, for: doc.shown }, {
        onQueued: (prompt) => { going.prompt = prompt; if (going.stopped) stopPrompt(prompt); },
        onProgress: (share) => { going.share = share; const bar = this.end.querySelector?.("progress"); if (bar) bar.value = share; },
      });
      if (this.going === going) this.done = { ...done, doc: doc.id };
    } catch (error) {
      if (this.going === going && !error.cancelled) this.failed = error.message;
    } finally {
      if (this.going === going) {
        this.going = null;
        if (bench.side === "export" && bench.doc === doc) this.render();
      }
    }
  }

  stop() {
    this.going.stopped = true;
    if (this.going.prompt) stopPrompt(this.going.prompt);
    this.paint();
  }

  async reveal(done) {
    try {
      await revealFolder("output", done.folder);
    } catch (error) {
      this.failed = error.message;
      this.paint();
    }
  }
}
