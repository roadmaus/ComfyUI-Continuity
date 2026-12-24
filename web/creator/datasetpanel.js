// The Dataset bench's file panel: what the selected file is, who is in it, and
// what training will read for it. With several files selected it holds only
// what can be said of all of them at once.
//
// **Who is this** is how a file gets its people. What it sets is the frame the
// file is in (`datasetdoc.setWho`): the document knows nothing else about who
// is where, so the board, when it comes, shows what was said here.

import { el, icon, placeNear, dismissable } from "./dom.js";
import { viewUrl } from "./api.js";
import { openLoupe } from "./loupe.js";
import { openTrim, trimLabel } from "./trim.js";
import { addSubject, byId, captionText, changeSubject, freeWord, setWho, whoIn } from "./datasetdoc.js";
import { captionEditor, leftOut, nameOf, thumb } from "./datasetlist.js";
import { t } from "./i18n.js";

export class FilePanel {
  constructor(bench) {
    this.bench = bench;
    this.root = el("aside", { class: "mmc-ds-panel", "aria-label": t("The selected file") });
    this.editor = null;
  }

  render() {
    const { bench } = this;
    const files = bench.doc.files.filter((file) => bench.chosen.has(file.id));
    this.editor = this.reads = null;
    const top = this.root.scrollTop;
    this.root.replaceChildren(...(files.length === 0
      ? [el("p", { class: "mmc-ds-none", text: t("Pick a file to see what is known about it.") })]
      : files.length === 1 ? this.one(files[0]) : this.several(files)).filter(Boolean));
    this.root.scrollTop = top;
  }

  /** The caption changed under another hand, or this one: say what it now reads. */
  refresh() {
    this.editor?.refresh();
    this.read();
  }

  read() {
    if (!this.reads) return;
    const { doc } = this.bench;
    const file = byId(doc.files, [...this.bench.chosen][0]);
    const words = captionText(file?.captions[doc.shown]?.parts, doc.subjects);
    this.reads.textContent = words || t("Nothing yet. A file without a caption does not train.");
    this.reads.classList.toggle("empty", !words);
  }

  section(name, children) {
    return el("section", { class: "mmc-ds-part" }, [el("h3", { text: name }), ...[].concat(children)]);
  }

  one(file) {
    const { bench } = this;
    const gone = bench.gone.has(file.id);
    const out = leftOut(file, bench.model());
    if (!out) {
      this.editor = captionEditor(bench, file.id);
      this.reads = el("p", { class: "mmc-ds-reads" });
      this.read();
    }
    return [
      file.kind === "audio" && !gone
        ? el("audio", { class: "mmc-ds-audio", controls: true, preload: "metadata", src: viewUrl(file.file) })
        : el("button", {
            class: "mmc-ds-big", title: t("Look at it closely"), disabled: gone,
            onclick: () => openLoupe({ source: { path: file.file, kind: file.kind } }),
          }, [thumb(file, gone)]),
      el("div", { class: "mmc-ds-fileline" }, [
        el("span", { class: "mmc-ds-file", text: nameOf(file), title: file.file }),
        file.kind === "image" ? null : el("button", {
          class: "mmc-ds-small", title: t("Choose the stretch to train on"), disabled: gone,
          onclick: () => this.trim(file),
        }, [icon("scissors", 13), el("span", { text: trimLabel(file) })]),
      ]),
      gone ? el("p", { class: "mmc-ds-bad", text: t("{file} is no longer in ComfyUI's folders. Its caption is kept.", { file: nameOf(file) }) }) : null,
      this.who([file]),
      out ? el("p", { class: "mmc-ds-out", text: out }) : this.section(t("Caption"), [this.editor.root, this.names()]),
      file.kind === "video" && bench.model().takes.includes("audio") ? el("label", { class: "mmc-ds-tick" }, [
        el("input", {
          type: "checkbox", checked: file.mute,
          onchange: (event) => bench.edit((doc) => { byId(doc.files, file.id).mute = event.target.checked; }),
        }),
        el("span", { text: t("Train without its sound") }),
      ]) : null,
      out ? null : this.section(t("What training reads"), this.reads),
      this.remove([file]),
    ];
  }

  several(files) {
    return [
      el("p", { class: "mmc-ds-count", text: t("{n} files selected", { n: files.length }) }),
      this.who(files),
      this.remove(files),
    ];
  }

  remove(files) {
    return el("button", {
      class: "mmc-ds-small mmc-ds-remove", title: t("The files themselves stay where they are"),
      onclick: () => this.bench.removeChosen(),
    }, [icon("trash", 13), el("span", { text: files.length === 1 ? t("Remove from the set") : t("Remove {n} from the set", { n: files.length }) })]);
  }

  /** The set's subjects as chips to put in the caption. */
  names() {
    const { subjects } = this.bench.doc;
    if (!subjects.length) return null;
    return el("div", { class: "mmc-ds-names" }, subjects.map((subject) => el("button", {
      class: "mmc-ds-chip", title: t("Name {name} in the caption", { name: subject.name }),
      // Not on press: a press takes the focus, and with it where the caret was.
      onpointerdown: (event) => event.preventDefault(),
      onclick: () => this.editor.insert(subject.id),
    }, [icon("plus", 10), el("span", { text: subject.name })])));
  }

  who(files) {
    const { bench } = this;
    const { doc } = bench;
    if (doc.teaches === "everything") return null;
    const pencil = (subject) => el("button", {
      class: "mmc-ds-edit", title: t("Change the name or the trigger word"), "aria-label": t("Change the name or the trigger word"),
      onclick: (event) => this.subjectForm(event.currentTarget, subject),
    }, [icon("edit", 13)]);
    const word = (subject) => el("span", { class: "mmc-ds-word", text: subject.word || t("no trigger word") });
    // A style or an action has one subject and every file is of it.
    if (doc.teaches !== "people") {
      return this.section(t("Trigger word"), doc.subjects.map((subject) =>
        el("div", { class: "mmc-ds-person" }, [word(subject), pencil(subject)])));
    }
    const ids = files.map((file) => file.id);
    return this.section(files.length === 1 ? t("Who is this") : t("Who is in these"), [
      ...doc.subjects.map((subject) => {
        const on = files.filter((file) => whoIn(doc, file).includes(subject.id)).length;
        const tick = el("input", {
          type: "checkbox", checked: on === files.length,
          onchange: (event) => bench.edit((held) => setWho(held, ids, subject.id, event.target.checked)),
        });
        tick.indeterminate = on > 0 && on < files.length;
        return el("div", { class: "mmc-ds-person" }, [
          el("label", { class: "mmc-ds-tick" }, [tick, el("span", { text: subject.name })]), word(subject), pencil(subject),
        ]);
      }),
      el("button", {
        class: "mmc-ds-small", onclick: (event) => this.subjectForm(event.currentTarget, null, ids),
      }, [icon("plus", 12), el("span", { text: t("Somebody new") })]),
    ]);
  }

  /** A subject's name, trigger word and class: a new one, who is then in
   *  `ids`, or a change to one there is. */
  subjectForm(anchor, subject, ids = []) {
    const { bench } = this;
    const person = bench.doc.teaches === "people";
    const field = (label, value, hint, extra = {}) => {
      const input = el("input", { type: "text", value, placeholder: hint, spellcheck: "false", ...extra });
      return { input, row: el("label", { class: "mmc-ds-field" }, [el("span", { text: label }), input]) };
    };
    const name = field(t("Name"), subject?.name ?? "", t("Only you see this"), { maxlength: "80" });
    const word = field(t("Trigger word"), subject?.word ?? freeWord(bench.doc), t("a made-up word"), { maxlength: "40" });
    const kind = field(t("What they are"), subject?.class ?? "", t("woman, man, dog…"), { maxlength: "40" });
    const save = () => {
      const given = { name: name.input.value.trim(), word: word.input.value.trim(), class: person ? kind.input.value.trim() : "" };
      if (!given.name) { name.input.focus(); return; }
      bench.edit((doc) => {
        if (subject) { changeSubject(doc, subject.id, given); return; }
        const id = addSubject(doc, given);
        setWho(doc, ids, id, true);
      });
      close();
    };
    const pop = el("form", {
      class: "mmc-pop mmc-ds-pop",
      onsubmit: (event) => { event.preventDefault(); save(); },
      onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); },
    }, [
      name.row, word.row, person ? kind.row : null,
      el("p", { class: "mmc-ds-help", text: person
        ? t("The word is made up, so that training can give it a meaning. Captions say it with what they are: “zwxem, a woman”.")
        : t("The word is made up, so that training can give it a meaning.") }),
      el("div", { class: "mmc-ds-popfoot" }, [
        el("button", { class: "mmc-add", type: "submit", text: subject ? t("Save") : t("Add") }),
      ]),
    ]);
    document.body.append(pop);
    placeNear(pop, anchor, { above: false });
    const close = dismissable(pop);
    (person ? name : word).input.focus();
  }

  async trim(file) {
    const answer = await openTrim({ path: file.file, kind: file.kind, trim: file.trim, showTrack: false });
    if (!answer) return;
    this.bench.edit((doc) => { const held = byId(doc.files, file.id); if (held) held.trim = answer.trim ?? null; });
  }
}
