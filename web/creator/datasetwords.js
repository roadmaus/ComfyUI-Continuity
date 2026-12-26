// Masks from words, for many pictures of a set at once: what to look for, and
// the run that does it.
//
// The pictures go to the server a few at a time. Each request is a job on
// ComfyUI's queue, so a render can go in between, and stopping keeps what was
// found so far. All of it is one step of the set's undo. A mask that somebody
// changed while this was on its way is theirs, and stays.

import { dismissable, el, icon, placeNear } from "./dom.js";
import { byId, setMask } from "./datasetdoc.js";
import { run as runJob, stopPrompt } from "./queue.js";
import { t } from "./i18n.js";

const AT_ONCE = 10;

/** A run like those that write captions (`datasetrun.js`), to the bench. */
export class WordMasks {
  constructor(bench, ids, words, but) {
    Object.assign(this, { bench, doc: bench.doc, ids, words, but, stopped: false, says: "", at: null, writes: [],
      id: `words/${Math.random().toString(36).slice(2)}`, masked: 0, none: [], failed: 0 });
  }

  get live() { return !this.stopped && this.bench.doc === this.doc && this.bench.run === this; }

  async stop() {
    this.stopped = true;
    this.says = t("Stopping");
    this.bench.paintSay();
    if (this.prompt) await stopPrompt(this.prompt);
  }

  async go() {
    const { bench, doc, ids } = this;
    const stood = new Map(ids.map((id) => [id, byId(doc.files, id)?.mask ?? null]));
    for (const id of ids) bench.trouble.delete(id);
    for (let at = 0; at < ids.length && this.live; at += AT_ONCE) {
      const some = ids.slice(at, at + AT_ONCE);
      this.says = t("Masking pictures, {n} of {of}", { n: at + 1, of: ids.length });
      bench.paintSay();
      await bench.save();
      if (bench.unsaved) { this.stopped = true; break; }
      try {
        const answer = await runJob("/continuity/dataset/words", { id: doc.id, files: some, words: this.words, but: this.but },
          { onQueued: (prompt) => { this.prompt = prompt; if (this.stopped) stopPrompt(prompt); } });
        if (bench.doc !== doc) return;
        this.land(answer, stood);
      } catch (error) {
        this.stopped = true;
        if (!error.cancelled && bench.doc === doc) bench.error = error.message;
      } finally {
        this.prompt = null;
      }
    }
  }

  land({ masks, none, failed }, stood) {
    const { bench, doc } = this;
    const mine = Object.entries(masks).filter(([id]) => byId(doc.files, id) && byId(doc.files, id).mask === stood.get(id));
    if (bench.history.step(doc, (held) => { for (const [id, mask] of mine) setMask(held, [id], mask); }, this.id, { join: true })) bench.dirty();
    this.masked += mine.length;
    this.none.push(...none);
    for (const [id, why] of Object.entries(failed)) { bench.trouble.set(id, why); this.failed += 1; }
    bench.redraw();
  }

  outcome() {
    return [t("Masks put on pictures: {n}.", { n: this.masked }), this.none.length ? t("Nothing was found in {n} pictures.", { n: this.none.length }) : "",
      this.failed ? t("Files that need a look: {n}.", { n: this.failed }) : ""].filter(Boolean).join(" ");
  }
}

/** Ask what to mask in these pictures, and begin. */
export function askWords(bench, anchor, files) {
  const pictures = files.filter((file) => file.kind === "image" && !file.out && !bench.gone.has(file.id));
  const has = pictures.filter((file) => file.mask).length;
  const field = (label, value, hint) => {
    const input = el("input", { type: "text", value, placeholder: hint, maxlength: "300", spellcheck: "false" });
    return { input, row: el("label", { class: "mmc-ds-field" }, [el("span", { text: label }), input]) };
  };
  const words = field(t("What counts"), bench.words?.words ?? "", t("person, hair")), but = field(t("But not"), bench.words?.but ?? "", t("glasses"));
  const again = el("input", { type: "checkbox", onchange: () => paint() });
  const go = el("button", { class: "mmc-add", type: "submit" });
  const wanted = () => pictures.filter((file) => again.checked || !file.mask).map((file) => file.id);
  const paint = () => { const n = wanted().length; go.textContent = t("Mask {n} pictures", { n }); go.disabled = !n || Boolean(bench.run); };
  const pop = el("form", {
    class: "mmc-pop mmc-ds-pop",
    onsubmit: (event) => {
      event.preventDefault();
      if (!words.input.value.trim()) { words.input.focus(); return; }
      bench.words = { words: words.input.value, but: but.input.value };
      const ids = wanted();
      close();
      bench.begin(() => new WordMasks(bench, ids, bench.words.words, bench.words.but));
    },
    onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); },
  }, [
    words.row, but.row,
    has ? el("label", { class: "mmc-ds-tick" }, [again, el("span", { text: t("Also the {n} that have a mask", { n: has }) })]) : null,
    el("p", { class: "mmc-ds-help", text: t("Plain English words for things that can be seen, with commas between them. Everything one of them fits is found, everybody in a picture too.") }),
    el("div", { class: "mmc-ds-popfoot" }, [go]),
  ]);
  document.body.append(pop);
  placeNear(pop, anchor, { above: false });
  const close = dismissable(pop);
  paint();
  words.input.focus();
}

export const wordsButton = (bench, files, label = t("Mask by words")) => el("button", {
  class: "mmc-ds-small", title: t("Finds what you name in every one of these pictures"), onclick: (event) => askWords(bench, event.currentTarget, files()),
}, [icon("wand", 13), el("span", { text: label })]);
