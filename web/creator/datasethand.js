// Stagehand on the Dataset bench: the bench as a host of its conversation, as
// `NodeHost` (stagehandhosts.js) is for the node. What it can do there is
// `datasettools.js`.
//
// **The bench stays the person's while it works.** Writing captions takes
// minutes, so nothing is locked: what is typed meanwhile is theirs, and a
// caption that comes back for one they changed is dropped (`datasetrun.js`).
//
// **One message is one step back**, however many calls it made and whatever
// was typed in between: every change lands under the same step (`History.step`
// with `join`). There is no Undo in Stagehand's window here, because the
// bench has its own.
//
// **The conversation belongs to the set.** It is kept by the set's id for as
// long as the page lives, since opening a set makes a new document each time,
// and the newest saved one is opened with a set that has none on the page.

import { Talk } from "./stagehandwindow.js";
import { listTalks } from "./stagehandstore.js";
import { Run } from "./datasetrun.js";
import { notesMessage, SET, SET_KEY, setScreen } from "./datasettools.js";
import { waiting } from "./datasetdoc.js";
import { t } from "./i18n.js";

const TALKS = new Map();

export class SetHand {
  constructor(bench) {
    this.desk = bench;    // the Dataset bench itself, for the tools
    this.worded = new Set(); // files whose captions it worded itself in this message
    this.step = null;     // the step back this message's changes belong to
    this.talk = null;
  }

  // ---- what a tool may do -------------------------------------------------------------

  /** Change the set -> what `change` returns. It is given a copy, which takes
   *  the set's place only when nothing was thrown. */
  edit(change) {
    const draft = structuredClone(this.desk.doc);
    const out = change(draft);
    this.land(draft);
    return out;
  }

  land(next) {
    const bench = this.desk;
    const { id, rev, shown } = bench.doc;
    const landed = bench.history.step(bench.doc, (doc) => Object.assign(doc, structuredClone(next), { id, rev, shown }), this.under, { join: true });
    if (!landed) return;
    bench.dirty();
    bench.redraw();
  }

  get under() { return (this.step ??= `hand/${Math.random().toString(36).slice(2)}`); }

  /** Keep the set now, so that the server's checks are about what stands. */
  async save() {
    const bench = this.desk;
    await bench.save();
    // One that was under way already may have ended just before the change.
    if (bench.unsaved && !bench.stuck && !bench.error) await bench.save();
    if (bench.unsaved) throw new Error(`the change is on the screen but could not be saved: ${bench.stuck?.text ?? bench.error ?? "no reason was given"}`);
  }

  /** Write captions, and say in the window how far it is -> the run. A Stop
   *  in Stagehand's window stops it as the bench's own does. */
  async write(writes, { asked = "", hand, check = null }) {
    const bench = this.desk;
    const say = (text) => hand.told({ kind: "note", text });
    const told = (what, n, model) => say(what === "looked" ? t("Looked at {n} files, one at a time.", { n })
      : what === "checked" ? t("Compared {n} files with what was written down. Looked at again: {again}.", { n, again: run.redone.length })
      : t("Wrote {n} captions for {model}.", { n, model: bench.model(model).label }));
    let run;
    const stop = () => { run?.stop(); }, { signal } = hand.abort;
    signal.addEventListener("abort", stop, { once: true });
    try {
      await bench.begin(() => (run = check ? Run.check(bench, check, { step: this.under, told }) : new Run(bench, writes, { asked, step: this.under, told })));
    } finally {
      signal.removeEventListener("abort", stop);
    }
    return run;
  }

  // ---- what the conversation asks of a host ----------------------------------------------

  /** The end of a message, or a question put to the person: what comes after
   *  is another step. */
  oneStep() {
    this.step = null;
    this.worded.clear();
    this.desk.history.rest();
  }

  renderLock() {}
  paintAgent() {}
  lit() {}
  agentScreen() { return setScreen(this.desk); }
  handOpened() { this.desk.paintHand(); }

  // ---- opening and leaving ------------------------------------------------------------------

  get shown() { return Boolean(this.talk?.win?.shown); }
  get working() { return Boolean(this.talk?.working); }

  toggle() {
    if (this.shown) { this.talk.window.toggle(false); return; }
    const { doc } = this.desk;
    const fresh = !TALKS.has(doc.id);
    if (fresh) TALKS.set(doc.id, new Talk(doc, SET));
    const talk = this.talk = TALKS.get(doc.id);
    talk.timeline = doc;
    talk.attach(this, () => this.desk.dirty(), "dataset");
    this.heard ??= () => this.desk.paintHand();
    talk.listeners.add(this.heard);
    talk.window.toggle(true);
    return fresh ? this.goOn(talk) : null;
  }

  /** Say the waiting notes to Stagehand, in its window. */
  sendNotes() {
    return waiting(this.desk.doc).length ? this.tell(notesMessage) : null;
  }

  /** Have Stagehand ask what the set should teach and who is who, once the
   *  first files are there. Not by itself: it looks at files, and nothing is
   *  looked at until the person says so. How it asks is in `dataset.txt`. */
  askAbout() {
    return this.tell(() => ({
      words: t("I have added the first files. Look at them and ask me what you need to know: what the set should teach, and who is who."), files: [],
    }), () => { this.desk.fresh = false; this.desk.paintSay(); });
  }

  /** A message the bench writes for the person. `sent` is called when it went
   *  out: without a model it does not, and the window says so. */
  async tell(message, sent = null) {
    const { doc } = this.desk;
    if (this.working) return;
    if (!this.shown) await this.toggle();
    if (this.desk.doc !== doc || !this.talk || this.talk.working) return;
    const { words, files } = message(doc);
    if (this.talk.send(words, files)) sent?.();
  }

  /** The set's newest conversation, where nothing was said on this page yet. */
  async goOn(talk) {
    try {
      const last = (await listTalks()).filter((one) => one.piece === SET_KEY(this.desk.doc?.id)).sort((a, b) => b.updated - a.updated)[0];
      if (last && this.talk === talk && !talk.working && !talk.items.length && !talk.draft) await talk.open(last.session);
    } catch { /* an old conversation is a convenience: the new one is there */ }
  }

  /** The set got another id: it was kept as a copy. */
  renamed(from) {
    if (!this.talk) return;
    TALKS.delete(from);
    TALKS.set(this.desk.doc.id, this.talk);
  }

  /** The set is being left: nothing more may land in it. */
  leave() {
    const { talk } = this;
    if (!talk) return;
    this.talk = null;
    talk.stop();
    talk.win?.toggle(false);
    talk.listeners.delete(this.heard);
    talk.detach(this);
    this.step = null;
  }
}
