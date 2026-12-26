// Captioning: which files are looked at, which captions are written, and one
// request after another until it is done or stopped.
//
// **The browser drives.** It asks for one file at a time and lands each answer
// before it asks for the next. Stopping is then not asking again, a render can
// slip in between two files, and "the rest" is the same run once more over what
// is missing.
//
// **Listens, looks, writes, then compares.** One model after another, so that none is
// loaded twice: the listener is let go before the first look. Looking is the slow half and the writing
// of every model waits for it, so a run stopped half way has the facts, which
// are never asked for twice. Once everybody has been looked at it is settled what
// each person always looks like, so that every caption says it in the same words.
//
// **The captions are compared with their file last**, one request for all of a
// file's, so that they are there to read while that goes on, and a Stop in the
// middle of it costs none. What does not fit is marked on the caption and left:
// the person or Stagehand puts it right. A rewrite from what was seen before is
// not compared by itself, since a rule goes through a whole set without a
// picture being opened. One that was in doubt is, or the doubt would be lost.
//
// **Everything stays editable.** What a request was sent about is compared with
// what is there when it comes back: a caption somebody typed in meanwhile is
// theirs, and the answer is dropped.

import { datasetCall } from "./api.js";
import { byId, captioned, landCaption, whoIn } from "./datasetdoc.js";
import { filesWith } from "./datasetchecks.js";
import { run as runJob, stopPrompt } from "./queue.js";
import { refineRequest } from "./refine.js";
import { refinerRequest } from "./stagehand.js";
import { t } from "./i18n.js";

/** A set larger than `LARGE` is begun with `FIRST`, for the person to look
 *  through before the rest are written like them. */
const LARGE = 30, FIRST = 20;
/** This many failures one after another are not about the files. */
const GIVE_UP = 3;

/** In how many files somebody has to be seen before it can be settled what they
 *  always look like (`dataset_write.FEWEST`). */
const FEWEST = 3;

const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
/** A picture model trains on one still of a clip. */
const onStills = (model) => !model.takes.includes("audio");

/** What has to be looked at before a file can be captioned: "file", "still",
 *  or null. The server's `dataset_look.fresh`, for what changed since a save. */
export function needsLook(bench, file) {
  if (file.kind === "audio") return null;
  const facts = bench.facts[file.id];
  if (!facts?.seen || bench.replaced.has(file.id) || !same(facts.of.trim, file.trim) || !same(facts.of.crop, file.crop)) return "file";
  const stills = bench.doc.models.some((id) => onStills(bench.model(id)));
  return file.kind === "video" && stills && file.still && file.still.at !== facts.still?.at ? "still" : null;
}

/** Files with a caption of Stagehand's that nobody compared with them. */
export const unchecked = (bench) => possible(bench).filter((file) => file.kind !== "audio"
  && bench.doc.models.some((model) => captioned(file, model) && file.captions[model].by === "stagehand" && !file.captions[model].checked)).map((file) => file.id);

/** What is heard in a file: the person's word for it, else the listener's where
 *  that is about this stretch. The server's `dataset_look.heard`. */
export function heardIn(bench, file) {
  const facts = bench.facts[file.id];
  const found = file.heard ?? (facts?.listened && !bench.replaced.has(file.id) && same(facts.listened.trim, file.trim) ? facts.heard : null);
  return found && ["words", "voices", "sounds"].some((key) => found[key]?.length) || found?.music ? found : null;
}

/** Whether a file is still to be listened to, by a listener there is. */
export function needsHearing(bench, file) {
  if (!bench.listener?.available || file.kind === "image" || file.heard || (file.kind === "video" && file.mute)) return false;
  const listened = bench.facts[file.id]?.listened;
  return !listened || bench.replaced.has(file.id) || !same(listened.trim, file.trim);
}

/** Whether a file can be captioned: one that is gone waits for its return, and
 *  a recording for somebody to say what is heard in it, the listener or the
 *  person. */
export const canCaption = (bench, file) => !file.out && !bench.gone.has(file.id)
  && (file.kind !== "audio" || Boolean(heardIn(bench, file)) || needsHearing(bench, file));
const possible = (bench) => bench.doc.files.filter((file) => canCaption(bench, file));
const takenBy = (bench, file) => bench.doc.models.filter((id) => bench.model(id).takes.includes(file.kind));

/** The captions that are missing, as `[file id, model]`. */
export const missing = (bench) => possible(bench).flatMap((file) =>
  takenBy(bench, file).filter((model) => !captioned(file, model)).map((model) => [file.id, model]));

/** The captions Stagehand wrote from something that has changed since. */
export function outdated(bench) {
  return possible(bench).flatMap((file) => takenBy(bench, file).filter((model) =>
    file.captions[model]?.by === "stagehand"
    && (needsLook(bench, file) === "file" || filesWith(bench.checks, "stale", model).has(file.id))).map((model) => [file.id, model]));
}

/** Some of every frame and kind, so that the first batch shows the whole set. */
function varied(files, most) {
  const heaps = new Map();
  for (const file of files) {
    const key = `${file.frame} ${file.kind}`;
    heaps.set(key, [...(heaps.get(key) ?? []), file]);
  }
  const out = [];
  for (let at = 0; out.length < most && out.length < files.length; at += 1) {
    for (const heap of heaps.values()) {
      // Spread over the heap: files added together look alike.
      const next = heap[Math.floor((at * heap.length) / most)];
      if (next && !out.includes(next) && out.length < most) out.push(next);
    }
    if (at >= most) { out.push(...files.filter((file) => !out.includes(file)).slice(0, most - out.length)); }
  }
  return out;
}

export class Run {
  /**
   * @param {object} bench
   * @param {Array<[string, string]>} writes  the captions to write
   * @param {string[]} [look]  files to look at again whatever is known of them
   * @param {string[]} [listen]  files to listen to again, the same
   * @param {string[]} [check]  files to compare with all of their captions
   * @param {string} [asked]  what to change in the captions as they stand
   * @param {string} [step]  the step back these belong to, where a message of
   *   Stagehand's asked for them; one of their own otherwise
   * @param {Function} [told]  `(what, n, model)`, once per stretch of work:
   *   "looked" at n files, "checked" n of which `doubted` do not fit, "wrote" n captions for a model
   */
  constructor(bench, writes, { look = [], listen = [], asked = "", step = null, told = null, check = [] } = {}) {
    this.bench = bench;
    this.doc = bench.doc;
    this.writes = writes;
    this.again = new Set(look);
    this.listen = new Set(listen);
    this.checks = new Set(check);
    this.checking = check.length > 0;
    this.id = `run/${Math.random().toString(36).slice(2)}`;
    Object.assign(this, { asked, told, step: step ?? this.id });
    this.stopped = false;
    this.failed = 0;     // one after another
    this.wrote = 0;
    this.kept = 0;
    this.compared = 0;
    this.doubted = [];   // files with a caption that does not fit
    this.first = false;  // only the first batch of a large set
    this.says = "";
    this.at = null;      // the file it is on
  }

  /** The run for everything that is missing, a first batch where that is much. */
  static rest(bench) {
    let writes = missing(bench);
    const ids = new Set(writes.map(([id]) => id));
    const begun = bench.doc.files.some((file) => file.approved || Object.values(file.captions).some((caption) => caption.by === "stagehand"));
    const first = ids.size > LARGE && !begun;
    if (first) {
      const some = new Set(varied(bench.doc.files.filter((file) => ids.has(file.id)), FIRST).map((file) => file.id));
      writes = writes.filter(([id]) => some.has(id));
    }
    return Object.assign(new Run(bench, writes), { first });
  }

  /** The run for files named by the person: their captions are written again,
   *  by hand or not. */
  static named(bench, ids, { look = false } = {}) {
    const files = possible(bench).filter((file) => ids.includes(file.id));
    return new Run(bench, files.flatMap((file) => takenBy(bench, file).map((model) => [file.id, model])),
      { look: look ? files.filter((file) => file.kind !== "audio").map((file) => file.id) : [] });
  }

  /** The run that compares files with their captions. */
  static check(bench, ids, more = {}) {
    return new Run(bench, [], { ...more, check: possible(bench).filter((file) => file.kind !== "audio" && ids.includes(file.id)).map((file) => file.id) });
  }

  get live() { return !this.stopped && this.bench.doc === this.doc && this.bench.run === this; }

  async stop() {
    this.stopped = true;
    this.say(t("Stopping"));
    if (this.prompt) await stopPrompt(this.prompt);
    else await datasetCall("stop", { body: { run: this.id } }).catch(() => {});
  }

  say(text, file = null) {
    const before = this.at;
    this.says = text;
    this.at = file;
    this.bench.running(before, file);
  }

  async go() {
    const { bench, doc } = this;
    const files = [...new Set([...this.listen, ...this.again, ...this.writes.map(([id]) => id)])];
    for (const id of [...files, ...this.checks]) bench.trouble.delete(id);
    const looks = files.filter((id) => this.again.has(id) || needsLook(bench, byId(doc.files, id)));
    // Only for a model that trains on the sound.
    const sounding = new Set(this.writes.filter(([, model]) => !onStills(bench.model(model))).map(([id]) => id));
    const hears = files.filter((id) => this.listen.has(id) || (sounding.has(id) && needsHearing(bench, byId(doc.files, id))));
    // Which captions are compared once they are written, by file.
    const compares = new Map([...this.checks].map((id) => [id, new Set(takenBy(bench, byId(doc.files, id)))]));
    for (const [id, model] of this.writes) {
      const file = byId(doc.files, id), doubted = Object.keys(file.captions[model]?.checked?.wrong ?? {}).length > 0;
      if (file.kind === "audio" || !(looks.includes(id) || doubted || !captioned(file, model))) continue;
      if (!compares.has(id)) compares.set(id, new Set());
      compares.get(id).add(model);
    }
    this.left = looks.length + this.writes.length + compares.size;
    this.stood = new Map(doc.files.flatMap((file) => doc.models.map((model) => [`${file.id}/${model}`, this.caption(file.id, model)])));
    const bad = new Set();
    let looked = 0;
    for (const [at, id] of hears.entries()) {
      if (!this.live) break;
      this.say(t("Listening to {n} of {of}", { n: at + 1, of: hears.length }), id);
      // A clip can be captioned without its sound. A recording cannot.
      if (!(await this.hear(id, at === hears.length - 1)) && byId(doc.files, id)?.kind === "audio") bad.add(id);
    }
    for (const [at, id] of looks.entries()) {
      if (!this.live) break;
      this.say(t("Looking at {n} of {of}", { n: at + 1, of: looks.length }), id);
      if (await this.look(id, this.again.has(id))) looked += 1; else bad.add(id);
    }
    if (looked) this.told?.("looked", looked);
    await this.settle();
    let now = null, before = 0;
    const tell = () => { if (this.wrote > before) this.told?.("wrote", this.wrote - before, now); before = this.wrote; };
    for (const [at, [id, model]] of this.writes.entries()) {
      if (!this.live) break;
      if (model !== now) { tell(); now = model; }
      this.left = this.writes.length - at + compares.size;
      const file = byId(doc.files, id);
      if (!file || bad.has(id)) continue;
      this.say(t("Writing {n} of {of}, for {model}", { n: at + 1, of: this.writes.length, model: bench.model(model).label }), id);
      // The trim or the still may have been changed since the looks.
      if (needsLook(bench, file) && !(await this.look(id))) { bad.add(id); continue; }
      if (file.kind === "audio" && !heardIn(bench, file)) {
        if (!bench.trouble.has(id)) bench.trouble.set(id, t("Nothing was heard in this recording. Type in what is said."));
        bad.add(id);
        bench.landed(id);
        continue;
      }
      if (this.live) await this.write(id, model);
    }
    tell();
    // Not the files whose captions could not be written, or that are gone since.
    const last = [...compares].map(([id, models]) => [id, [...models].filter((model) => captioned(byId(doc.files, id) ?? { captions: {} }, model))])
      .filter(([id, models]) => models.length && !bad.has(id));
    for (const [at, [id, models]] of last.entries()) {
      if (!this.live) break;
      if (!byId(doc.files, id)) continue;
      this.left = last.length - at;
      this.say(t("Comparing {n} of {of} with the captions", { n: at + 1, of: last.length }), id);
      await this.compare(id, models);
    }
    if (this.compared) this.told?.("checked", this.compared);
    this.at = null;
    return this;
  }

  /** Compare a file with its captions, and mark on each what does not fit. No
   *  step to undo: no word of a caption changes. */
  async compare(id, models) {
    const { bench, doc } = this;
    const before = new Map(models.map((model) => [model, this.caption(id, model)]));
    const answer = await this.ask("check", id, { for: models });
    if (!answer || !byId(doc.files, id)) return;
    let wrong = false;
    for (const [model, checked] of Object.entries(answer.checked)) {
      // One that was changed meanwhile is not the one that was compared.
      if (!before.has(model) || this.caption(id, model) !== before.get(model)) continue;
      byId(doc.files, id).captions[model].checked = checked;
      wrong ||= Object.keys(checked.wrong).length > 0;
    }
    this.compared += 1;
    if (wrong) this.doubted.push(id);
    bench.dirty();
    bench.landed(id);
  }

  /** Settle what each person always looks like, once: while no caption but this
   *  run's own is about them, since it makes the others stale. */
  async settle() {
    const { bench, doc } = this;
    if (doc.teaches !== "people") return;
    const mine = new Set(this.writes.map(([id]) => id));
    for (const { id, name } of doc.subjects.filter((one) => typeof one.traits !== "string")) {
      const files = doc.files.filter((file) => whoIn(doc, file).includes(id));
      const seen = files.filter((file) => bench.facts[file.id]?.seen?.people?.some((row) => row.subject === id && (row.looks || row.hair)));
      const others = files.some((file) => !mine.has(file.id) && Object.values(file.captions).some((caption) => caption.by === "stagehand"));
      if (!this.live || others || seen.length < FEWEST || !files.some((file) => mine.has(file.id))) continue;
      this.left += 1;
      this.say(t("Settling what {name} always looks like", { name }));
      const answer = await this.ask("settle", null, { subject: id });
      if (!answer || typeof byId(doc.subjects, id)?.traits === "string") continue;
      this.land((held) => { byId(held.subjects, id).traits = answer.traits; });
    }
  }

  async ask(door, id, more = {}) {
    const { bench } = this;
    await bench.save();
    // The server reads the set off the disk, so what is not on it cannot be
    // asked about. Why is on the line already.
    if (bench.unsaved) { this.stopped = true; return null; }
    // What listens is no part of the chosen model's requests, nor of its ejecting.
    const listening = door === "hear" || door === "whisper";
    if (!listening) this.left -= 1;
    const { eject, ...model } = refinerRequest();
    this.prompt = null;
    try {
      const answer = await runJob(`/continuity/dataset/${door}`, listening ? { id: this.doc.id, file: id, ...more } : {
        ...model, max_tokens: refineRequest().max_tokens,
        // Not where Stagehand asked for it: it goes on talking on the same model.
        eject: eject && this.left <= 0 && !this.told, run: this.id, id: this.doc.id, file: id, ...more,
      }, { onQueued: (prompt) => { this.prompt = prompt; if (this.stopped) stopPrompt(prompt); } });
      if (answer.stopped) { this.stopped = true; return null; }
      this.failed = 0;
      return bench.doc === this.doc ? answer : null;
    } catch (error) {
      if (error.cancelled) this.stopped = true;
      if (this.stopped || bench.doc !== this.doc) return null;
      this.failed += 1;
      if (id) bench.trouble.set(id, error.message);
      if (this.failed >= GIVE_UP) {
        this.stopped = true;
        bench.error = t("Stopped after {n} failures one after another: {why}", { n: this.failed, why: error.message });
      }
      if (id) bench.landed(id);
      return null;
    } finally {
      this.prompt = null;
    }
  }

  async hear(id, last) {
    const { bench } = this;
    const answer = await this.ask("hear", id, { last });
    if (!answer) return false;
    bench.facts[id] = answer.facts;
    // Of a clip there is a look to be had still.
    if (byId(this.doc.files, id)?.kind === "audio") bench.replaced.delete(id);
    bench.landed(id);
    return true;
  }

  async look(id, again = false) {
    const { bench, doc } = this;
    const still = JSON.stringify(byId(doc.files, id)?.still ?? null);
    const answer = await this.ask("look", id, { again });
    if (!answer) return false;
    bench.facts[id] = answer.facts;
    bench.replaced.delete(id);
    const file = byId(doc.files, id);
    const chosen = answer.facts.still?.at;
    if (file && chosen !== undefined && file.still?.at !== chosen && JSON.stringify(file.still ?? null) === still) {
      this.land((held) => { byId(held.files, id).still = { at: chosen, by: "stagehand" }; });
    }
    bench.landed(id);
    return true;
  }

  async write(id, model) {
    const { bench, doc } = this;
    // As the run found it, not as this request did: what was typed into a caption
    // whose turn had not come yet is as much the person's.
    const mine = () => this.caption(id, model) !== this.stood.get(`${id}/${model}`);
    if (mine()) { this.keep(id); return; }
    const answer = await this.ask("write", id, { for: model, ...(this.asked ? { asked: this.asked } : {}) });
    if (!answer || !byId(doc.files, id)) return;
    if (mine()) this.keep(id);
    else {
      this.land((held) => landCaption(held, id, model, answer.caption));
      this.wrote += 1;
      bench.landed(id);
    }
  }

  caption(id, model) { return JSON.stringify(byId(this.doc.files, id)?.captions[model] ?? null); }

  /** The person changed this caption since the run began: theirs stays. */
  keep(id) {
    this.kept += 1;
    this.bench.trouble.set(id, t("Kept yours: you changed this caption while it was being written."));
    this.bench.landed(id);
  }

  land(change) {
    if (this.bench.history.step(this.doc, change, this.step, { join: true })) this.bench.dirty();
  }
}

/** Whisper asked for the words of one file. A run like the others, so that it
 *  waits its turn and can be stopped, but one that changes nothing: what it
 *  heard is held on the bench for the person to compare (`datasetheard.js`). */
export class WordCheck extends Run {
  constructor(bench, id) {
    super(bench, []);
    this.file = id;
  }

  async go() {
    const { bench, file: id } = this;
    const trim = structuredClone(byId(this.doc.files, id).trim);
    bench.trouble.delete(id);
    this.say(t("Checking the words with Whisper"), id);
    const answer = await this.ask("whisper", id);
    if (answer) {
      bench.second.set(id, { words: answer.words, trim });
      bench.landed(id);
    }
    this.at = null;
    return this;
  }
}

/** What Whisper heard in a file, where that is about the stretch it has now. */
export function secondIn(bench, file) {
  const held = bench.second.get(file.id);
  return held && !bench.replaced.has(file.id) && same(held.trim, file.trim) ? held.words : null;
}
