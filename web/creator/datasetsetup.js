// The Dataset bench's set panel: what the set teaches, who is in it, what every
// caption says, which models and trainer it is for, and what the checks found.
//
// **A field is not drawn again while it is being left.** A rule is kept when
// its field loses the focus, and drawing the panel then would take away the
// field the person is on the way to. Text changes the document and leaves the
// panel standing; only a choice that changes what the panel holds redraws it.

import { el, icon } from "./dom.js";
import { byId, PARTS, removeSubject, setTeaches } from "./datasetdoc.js";
import { says } from "./datasetchecks.js";
import { thumb } from "./datasetlist.js";
import { subjectForm } from "./datasetpanel.js";
import { t } from "./i18n.js";

export const TEACHES = {
  people: { name: () => t("People"), says: () => t("One or several, each with a word of their own") },
  style: { name: () => t("A style"), says: () => t("How things are drawn or shot") },
  action: { name: () => t("An action"), says: () => t("Something that is done, in the same words every time") },
  everything: { name: () => t("Everything"), says: () => t("A full fine-tune, with no trigger word") },
};

export const PART_NAMES = {
  look: () => t("Look"), who: () => t("Who"), does: () => t("Doing"), wears: () => t("Wearing"), where: () => t("Where"),
  cam: () => t("Camera"), light: () => t("Light"), sound: () => t("Sound"), words: () => t("Words"),
};

/** The captions per picture a trainer can use, by model: Fizgig alone, and
 *  only where it trains on pictures. */
const LENGTHS = { krea2: ["one", "two"], moss: ["one", "three"] };
const LENGTH_NAMES = {
  one: () => t("One caption for each picture"), two: () => t("Two: long and short"), three: () => t("Three: long, medium and short"),
};

export class SetPanel {
  constructor(bench) {
    this.bench = bench;
    this.root = el("aside", { class: "mmc-ds-panel mmc-ds-setup", "aria-label": t("The set") });
    this.checks = el("div", { class: "mmc-ds-part" });
    this.people = el("div", { class: "mmc-ds-part" });
    this.quiet = false;
  }

  render() {
    if (this.quiet) return;
    const { bench } = this;
    const { doc } = bench;
    const top = this.root.scrollTop;
    this.paintChecks();
    this.paintFaces();
    this.root.replaceChildren(...[
      this.checks,
      this.section(t("What it should teach"), [
        this.choice(Object.entries(TEACHES).map(([id, { name }]) => [id, name()]), doc.teaches, (held, id) => setTeaches(held, id), t("What it should teach")),
        el("p", { class: "mmc-ds-help", text: TEACHES[doc.teaches].says() }),
      ]),
      doc.teaches === "everything" ? null : this.people,
      this.rules(),
      this.section(t("Captions for"), bench.models.map((model) => {
        const on = doc.models.includes(model.id);
        return this.tick(model.label, on, (held, wanted) => {
          held.models = bench.models.map((row) => row.id).filter((id) => (id === model.id ? wanted : held.models.includes(id)));
          if (!held.models.includes(held.shown)) held.shown = held.models[0];
        }, on && doc.models.length === 1);
      })),
      this.section(t("Training"), [
        this.choice([["fizgig", "Fizgig"], ["ai-toolkit", "ai-toolkit"]], doc.trainer, (held, id) => { held.trainer = id; }, t("Trainer")),
        this.choice([["lora", t("A LoRA")], ["full", t("The whole model")]], doc.training, (held, id) => { held.training = id; }, t("What is trained")),
      ]),
      this.isolation(),
      this.lengths(),
    ].filter(Boolean));
    this.root.scrollTop = top;
  }

  section(name, children) {
    return el("section", { class: "mmc-ds-part" }, [el("h3", { text: name }), ...[].concat(children).filter(Boolean)]);
  }

  choice(rows, now, change, label) {
    const select = el("select", { "aria-label": label, onchange: (event) => this.bench.edit((doc) => change(doc, event.target.value)) },
      rows.map(([id, name]) => el("option", { value: id, text: name })));
    select.value = now;
    return select;
  }

  tick(label, on, change, disabled = false) {
    return el("label", { class: "mmc-ds-tick" }, [
      el("input", { type: "checkbox", checked: on, disabled, onchange: (event) => this.bench.edit((doc) => change(doc, event.target.checked)) }),
      el("span", { text: label }),
    ]);
  }

  /** The subjects. A face is a file of the set, and is given by selecting it. */
  paintFaces() {
    const { bench } = this;
    const { doc } = bench;
    if (!doc) return;
    const people = doc.teaches === "people";
    const picked = bench.chosen.size === 1 ? byId(doc.files, [...bench.chosen][0]) : null;
    const usable = picked && picked.kind !== "audio" && !bench.gone.has(picked.id);
    const row = (subject) => {
      const face = byId(doc.files, subject.face);
      return el("div", { class: "mmc-ds-subject" }, [
        people ? el("button", {
          class: "mmc-ds-face", disabled: !usable, title: t("Use the selected file to show who {name} is", { name: subject.name }),
          "aria-label": t("Use the selected file to show who {name} is", { name: subject.name }),
          onclick: () => bench.edit((held) => { byId(held.subjects, subject.id).face = picked.id; }),
        }, [face ? thumb(face, bench.gone.has(face.id), face.still?.at ?? null) : icon("face", 20)]) : null,
        el("div", {}, [
          el("span", { text: subject.class ? `${subject.name}, ${subject.class}` : subject.name }),
          el("span", { class: "mmc-ds-word", text: subject.word || t("no trigger word") }),
        ]),
        el("button", { class: "mmc-ds-edit", title: t("Change the name or the trigger word"), "aria-label": t("Change the name or the trigger word"),
          onclick: (event) => subjectForm(bench, event.currentTarget, subject) }, [icon("edit", 13)]),
        people ? el("button", { class: "mmc-ds-edit", title: t("Take {name} out of the set. Captions say the name instead.", { name: subject.name }),
          "aria-label": t("Take {name} out of the set. Captions say the name instead.", { name: subject.name }),
          onclick: () => bench.edit((held) => removeSubject(held, subject.id)) }, [icon("trash", 13)]) : null,
      ]);
    };
    this.people.replaceChildren(...[
      el("h3", { text: people ? t("Who is in it") : t("Trigger word") }),
      ...doc.subjects.map(row),
      people && doc.subjects.length > 1
        ? el("p", { class: "mmc-ds-help", text: t("Select a file that shows one of them well and press their circle: that is how they are told apart.") }) : null,
      people ? el("button", { class: "mmc-ds-small", onclick: (event) => subjectForm(bench, event.currentTarget, null) },
        [icon("plus", 12), el("span", { text: t("Somebody new") })]) : null,
    ].filter(Boolean));
  }

  rules() {
    const { bench } = this;
    const sounds = bench.doc.models.some((id) => bench.model(id).takes.includes("audio"));
    return this.section(t("Every caption says"), [
      el("p", { class: "mmc-ds-help", text: bench.doc.teaches === "action"
        ? t("Under Doing, write the action in the words every caption should use.")
        : t("Rules for one part of the caption, such as “her hair colour, every time”.") }),
      ...PARTS.filter((part) => sounds || (part !== "sound" && part !== "words")).map((part) => el("label", { class: "mmc-ds-rule" }, [
        el("span", { text: PART_NAMES[part]() }),
        el("textarea", {
          rows: "1", maxlength: "600", text: bench.doc.rules[part] ?? "",
          onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); if (event.key === "Enter") { event.preventDefault(); event.target.blur(); } },
          onchange: (event) => {
            const rule = event.target.value.replace(/\s+/g, " ").trim();
            this.quiet = true;
            bench.edit((doc) => { if (rule) doc.rules[part] = rule; else delete doc.rules[part]; });
            this.quiet = false;
          },
        }),
      ])),
    ]);
  }

  isolation() {
    const { bench } = this;
    const { doc } = bench;
    if (doc.trainer !== "fizgig" || doc.training !== "lora" || doc.teaches !== "people") return null;
    // Fizgig has it greyed out for one person.
    if (doc.subjects.length < 2) return null;
    return this.section(t("LoRA Isolation"), [
      ...doc.models.map((id) => this.tick(bench.model(id).label, doc.isolation[id], (held, on) => { held.isolation = { ...held.isolation, [id]: on }; })),
      doc.models.some((id) => bench.model(id).takes.includes("audio"))
        ? el("p", { class: "mmc-ds-help", text: t("Keeps several people apart in one LoRA. Off for MiniMax H3, where it would leave out clips and recordings.") }) : null,
    ]);
  }

  lengths() {
    const { bench } = this;
    const { doc } = bench;
    const rows = doc.trainer === "fizgig" ? doc.models.filter((id) => LENGTHS[id]) : [];
    if (!rows.length) return null;
    return this.section(t("Captions for each picture"), rows.flatMap((id) => [
      el("p", { class: "mmc-ds-help", text: bench.model(id).label }),
      this.choice(LENGTHS[id].map((length) => [length, LENGTH_NAMES[length]()]), doc.lengths[id],
        (held, length) => { held.lengths = { ...held.lengths, [id]: length }; }, bench.model(id).label),
    ]));
  }

  /** What the checks found, what stops an export first. A press selects the
   *  files it is about. */
  paintChecks() {
    const { bench } = this;
    if (!bench.doc) return;
    this.checks.hidden = !bench.checks.length;
    this.checks.replaceChildren(el("h3", { text: t("What to look at") }), ...bench.checks.map((row) => el("div", {
      class: `mmc-ds-check${row.stop ? " stop" : ""}`,
    }, [
      el("span", { text: row.model ? `${bench.model(row.model).label}: ${says(row)}` : says(row) }),
      row.files ? el("button", { text: t("Files: {n}", { n: row.files.length }), onclick: () => bench.gather(row.files, row.model) }) : null,
    ])));
  }
}
