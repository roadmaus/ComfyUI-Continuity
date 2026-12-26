// The Dataset bench's file panel: what the selected file is, who is in it, and
// what training will read for it. With several files selected it holds only
// what can be said of all of them at once.
//
// **Who is this** is how a file gets its people. What it sets is the frame the
// file is in (`datasetdoc.setWho`): the document knows nothing else about who
// is where, so the board, when it comes, shows what was said here.

import { el, icon, placeNear, dismissable } from "./dom.js";
import { datasetCall, viewUrl } from "./api.js";
import { openLoupe } from "./loupe.js";
import { openPicture } from "./picture.js";
import { openCut, openSplit, trainedOf } from "./datasetsplit.js";
import { wordsButton } from "./datasetwords.js";
import { formatTime, openTrim, trimLabel } from "./trim.js";
import { addSubject, byId, captioned, changeSubject, frameFor, freeWord, partsOf, setWho, shorterFor, trainedText, whoIn } from "./datasetdoc.js";
import { doubts, says } from "./datasetchecks.js";
import { captionEditor, leftOut, momentFor, nameOf, shade, thumb } from "./datasetlist.js";
import { comesTo } from "./datasetexport.js";
import { heardPart } from "./datasetheard.js";
import { canCaption, Run } from "./datasetrun.js";
import { t } from "./i18n.js";

const LENGTHS = { medium: () => t("Medium"), short: () => t("Short") };
/** How far the scrubber for a still stops short of the end, where there is no
 *  frame any more. */
const LAST = 0.05;

export class FilePanel {
  constructor(bench) {
    this.bench = bench;
    this.root = el("aside", { class: "mmc-ds-panel", "aria-label": t("The selected file") });
    this.editor = null;
    this.editors = [];
    this.flags = el("div", { class: "mmc-ds-found" });
    this.doing = el("div", { class: "mmc-ds-doing" });
    this.comes = el("p", { class: "mmc-ds-help" });
    this.asked = 0;
    this.sound = {};  // what is being added under "What is heard"
  }

  render() {
    const { bench } = this;
    const files = bench.doc.files.filter((file) => bench.chosen.has(file.id));
    this.editor = this.reads = null;
    this.editors = [];
    this.paintFlags();
    this.paintDoing();
    const top = this.root.scrollTop;
    this.root.replaceChildren(...(files.length === 0
      ? [el("p", { class: "mmc-ds-none", text: t("Pick a file to see what is known about it.") })]
      : files.length === 1 ? this.one(files[0]) : this.several(files)).filter(Boolean));
    this.root.scrollTop = top;
    this.measure();
  }

  /** What an export will make of the selected file: the server's to say, off
   *  the set as it is saved. A save that is still due asks for it when done. */
  async measure() {
    const { bench } = this;
    const { doc } = bench;
    const files = this.chosen();
    const turn = this.asked += 1;
    if (files.length !== 1 || bench.side !== "file" || leftOut(files[0], bench.model()) || bench.gone.has(files[0].id)) { this.comes.textContent = ""; return; }
    // The line of another file or model must not stand while this one is read.
    const about = `${files[0].id}/${doc.shown}`;
    if (this.comesOf !== about) this.comes.textContent = "";
    this.comesOf = about;
    if (bench.unsaved) return;
    const answer = await datasetCall("plan", { body: { id: doc.id, for: doc.shown, file: files[0].id } }).catch(() => null);
    if (turn !== this.asked) return;
    this.comes.textContent = answer?.rows[0] ? t("In the export: {what}", { what: comesTo(answer.rows[0]) }) : "";
  }

  /** The caption changed under another hand, or this one: say what it now reads. */
  refresh() {
    for (const editor of this.editors) editor.refresh();
    this.read();
    this.paintFlags();
    this.paintDoing();
  }

  chosen() { return this.bench.doc?.files.filter((file) => this.bench.chosen.has(file.id)) ?? []; }

  /** What was found out about the one file that is selected. */
  paintFlags() {
    const files = this.chosen();
    const { bench } = this;
    const [file] = files;
    const rows = files.length !== 1 ? [] : [
      ...(bench.trouble.has(file.id) ? [bench.trouble.get(file.id)] : []),
      ...bench.problems(file.id).flatMap((row) => (row.check === "unsure" ? bench.facts[file.id]?.seen.unsure ?? [says(row)]
        : row.check === "doubted" ? doubts(file.captions[bench.doc.shown]) : [says(row)])),
    ];
    this.flags.replaceChildren(...rows.map((text) => el("p", { class: "mmc-ds-flag", text })));
    this.flags.hidden = !rows.length;
  }

  /** Captioning what is selected. */
  paintDoing() {
    const { bench } = this;
    const chosen = this.chosen(), files = chosen.filter((file) => canCaption(bench, file));
    // Also off a file that cannot be captioned now, such as one that is gone.
    const worded = chosen.filter((file) => bench.worded(file.id)).map((file) => file.id);
    const ids = files.map((file) => file.id);
    const busy = Boolean(bench.run);
    const written = files.some((file) => bench.doc.models.some((model) => captioned(file, model)));
    // Those under "What is heard" wait for a run as these do.
    for (const button of this.root.querySelectorAll("[data-listens]")) button.disabled = busy;
    this.doing.hidden = !files.length && !worded.length;
    this.doing.replaceChildren(...[
      files.length ? el("button", {
        class: "mmc-ds-small", disabled: busy, title: t("Writes the captions for every model again, yours too. It can be undone."),
        onclick: () => bench.begin(() => Run.named(bench, ids)),
      }, [icon("wand", 13), el("span", { text: written ? t("Write again") : t("Write the captions") })]) : null,
      written && files.some((file) => file.kind !== "audio") ? el("button", {
        class: "mmc-ds-small", disabled: busy, title: t("Look at the file again first, then write the captions"),
        onclick: () => bench.begin(() => Run.named(bench, ids, { look: true })),
      }, [icon("zoomIn", 13), el("span", { text: t("Look again") })]) : null,
      worded.length ? el("button", {
        class: "mmc-ds-small", disabled: busy, title: t("Takes every model's caption off, yours too. It can be undone."),
        onclick: () => bench.strip(worded),
      }, [icon("close", 13), el("span", { text: worded.length === 1 ? t("Remove the caption") : t("Remove the captions of {n} files", { n: worded.length }) })]) : null,
    ].filter(Boolean));
  }

  read() {
    if (!this.reads) return;
    const { doc } = this.bench;
    const file = byId(doc.files, [...this.bench.chosen][0]);
    const words = [0, ...shorterFor(doc, doc.shown).map((_, at) => at + 1)]
      .map((at) => trainedText(doc, file, this.bench.model(), partsOf(file, doc.shown, at))).filter(Boolean).join("\n");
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
    const shorter = out ? [] : shorterFor(bench.doc, bench.doc.shown);
    if (!out) {
      this.editors = [captionEditor(bench, file.id), ...shorter.map((_, at) => captionEditor(bench, file.id, at + 1))];
      this.editor = this.editors[0];
      // A chip goes to the caption that was typed in last.
      for (const editor of this.editors) editor.root.addEventListener("focus", () => { this.editor = editor; });
      this.reads = el("p", { class: "mmc-ds-reads" });
      this.read();
    }
    return [
      file.kind === "audio" && !gone
        ? el("audio", { class: "mmc-ds-audio", controls: true, preload: "metadata", src: viewUrl(file.file) })
        : el("button", {
            class: "mmc-ds-big", title: t("Look at it closely"), disabled: gone,
            onclick: () => openLoupe({ source: { path: file.file, kind: file.kind } }),
          }, [thumb(file, gone, momentFor(file, bench.model())), ...shade(bench, file, gone)]),
      el("div", { class: "mmc-ds-fileline" }, [
        el("span", { class: "mmc-ds-file", text: nameOf(file), title: file.file }),
        file.kind === "image" ? null : el("button", {
          class: "mmc-ds-small", title: t("Choose the stretch to train on"), disabled: gone,
          onclick: () => this.trim(file),
        }, [icon("scissors", 13), el("span", { text: trimLabel(file) })]),
      ]),
      file.kind === "audio" || gone ? null : el("div", { class: "mmc-ds-doing" }, [
        file.kind === "image" ? el("button", {
          class: "mmc-ds-small", title: t("Say which part of the picture training looks at"), onclick: () => bench.openMask(file.id),
        }, [icon("mask", 13), el("span", { text: file.mask ? t("Edit the mask") : t("Mask") })]) : null,
        el("button", {
          class: "mmc-ds-small", title: file.kind === "image" ? t("Choose the part of the picture to train on") : t("Choose the part of the clip to train on"),
          onclick: () => this.crop(file),
        }, [icon("crop", 13), el("span", { text: file.crop ? t("Change the crop") : t("Crop") })]),
        file.kind === "image" ? el("button", {
          class: "mmc-ds-small", title: t("Make a file of each panel of a contact sheet or a collage"), onclick: () => this.split(file),
        }, [icon("grid", 13), el("span", { text: t("Split") })]) : this.cutter(file),
      ].filter(Boolean)),
      file.kind === "audio" && !gone ? el("div", { class: "mmc-ds-doing" }, [this.cutter(file)]) : null,
      gone ? el("p", { class: "mmc-ds-bad", text: t("{file} is no longer in ComfyUI's folders. Its caption is kept.", { file: nameOf(file) }) }) : null,
      this.flags,
      file.kind === "video" && !gone && !bench.model().takes.includes("audio") ? this.still(file) : null,
      this.who([file]),
      out ? el("p", { class: "mmc-ds-out", text: out }) : this.section(t("Caption"), [
        this.editors[0].root,
        ...shorter.flatMap((length, at) => [el("h4", { text: LENGTHS[length]() }), this.editors[at + 1].root]),
        this.names(), this.doing,
      ]),
      file.kind !== "image" && !file.mute && bench.model().takes.includes("audio") ? this.section(t("What is heard"), this.heard(file)) : null,
      file.kind === "video" && bench.model().takes.includes("audio") ? el("label", { class: "mmc-ds-tick" }, [
        el("input", {
          type: "checkbox", checked: file.mute,
          onchange: (event) => { bench.edit((doc) => { byId(doc.files, file.id).mute = event.target.checked; }); this.render(); },
        }),
        el("span", { text: t("Train without its sound") }),
      ]) : null,
      out ? null : el("label", { class: "mmc-ds-tick", title: t("The captions of other files are written like the ones ticked here") }, [
        el("input", {
          type: "checkbox", checked: file.approved,
          onchange: (event) => bench.edit((doc) => { byId(doc.files, file.id).approved = event.target.checked; }),
        }),
        el("span", { text: t("Good example") }),
      ]),
      out ? null : this.section(t("What training reads"), [this.reads, this.comes]),
      this.outs([file]),
      this.remove([file]),
    ];
  }

  heard(file) {
    if (this.sound.id !== file.id) this.sound = { id: file.id, adding: null };
    return heardPart(this.bench, file, () => {
      this.render();
      if (this.sound.adding) this.root.querySelector(".mmc-ds-heard input[data-new]")?.focus();
    }, this.sound);
  }

  several(files) {
    return [
      el("p", { class: "mmc-ds-count", text: t("{n} files selected", { n: files.length }) }),
      this.who(files),
      this.doing,
      files.some((file) => file.mask) ? el("button", {
        class: "mmc-ds-small", title: t("The whole picture counts again. It can be undone."),
        onclick: () => this.bench.setMask(files.map((file) => file.id), null),
      }, [icon("mask", 13), el("span", { text: t("Remove the masks of {n} files", { n: files.filter((file) => file.mask).length }) })]) : null,
      files.some((file) => file.kind === "image") ? wordsButton(this.bench, () => this.chosen()) : null,
      this.outs(files),
      this.remove(files),
    ];
  }

  /** Leave files out, or take them in again. */
  outs(files) {
    const out = files.every((file) => file.out);
    return el("button", {
      class: "mmc-ds-small mmc-ds-outs", title: out ? t("It trains again (X)") : t("Stays in the set with its caption, but does not train (X)"),
      onclick: () => this.bench.leaveFilesOut(files.map((file) => file.id), !out),
    }, [icon(out ? "plus" : "eyeOff", 13), el("span", { text: out ? t("Take in again") : files.length === 1 ? t("Leave out") : t("Leave {n} out", { n: files.length }) })]);
  }

  remove(files) {
    return el("button", {
      class: "mmc-ds-small mmc-ds-remove", title: t("The files themselves stay where they are"),
      onclick: () => this.bench.removeChosen(),
    }, [icon("trash", 13), el("span", { text: files.length === 1 ? t("Remove from the set") : t("Remove {n} from the set", { n: files.length }) })]);
  }

  // ---- the still ---------------------------------------------------------------

  /** A picture model trains on one frame of a clip: which, and another. */
  still(file) {
    const { bench } = this;
    const pick = (at) => {
      bench.edit((doc) => { byId(doc.files, file.id).still = { at, by: "hand" }; });
      this.render();
    };
    const look = bench.facts[file.id]?.still;
    return this.section(t("The still that stands for this clip"), [
      el("p", { class: "mmc-ds-help", text: file.still
        ? look && look.at !== file.still.at ? t("At {time}. The caption is for the one before: write it again.", { time: formatTime(file.still.at) })
          : t("At {time}.", { time: formatTime(file.still.at) })
        : t("Chosen when the clip is looked at, or by you now.") }),
      el("button", {
        class: "mmc-ds-small", onclick: (event) => this.stillPicker(event.currentTarget, file, look?.choices ?? [], pick),
      }, [icon("image", 13), el("span", { text: t("Pick another still") })]),
    ]);
  }

  stillPicker(anchor, file, choices, pick) {
    const face = (at) => el("div", { class: "mmc-ds-moment" }, [thumb(file, false, at)]);
    const done = (at) => { close(); pick(at); };
    const seconds = file.trim ?? { start: 0, end: this.bench.facts[file.id]?.of?.seconds ?? 0 };
    const last = Math.max(seconds.start, seconds.end - LAST);
    let at = Math.min(last, Math.max(seconds.start, file.still?.at ?? seconds.start)), wait;
    const big = el("div", {}, [face(at)]);
    const time = el("span", { text: formatTime(at) });
    const scrub = el("input", {
      type: "range", min: String(seconds.start), max: String(last), step: "0.04", value: String(at), "aria-label": t("The moment"),
      oninput: (event) => {
        at = Math.round(Number(event.target.value) * 1000) / 1000;
        time.textContent = formatTime(at);
        // The server cuts the frame, so it is asked for where the hand rests.
        clearTimeout(wait);
        wait = setTimeout(() => big.replaceChildren(face(at)), 160);
      },
    });
    const pop = el("div", { class: "mmc-pop mmc-ds-pop mmc-ds-stills" }, [
      choices.length ? el("div", { class: "mmc-ds-choices" }, choices.map((moment) => el("button", {
        class: "mmc-ds-choice", "aria-pressed": moment === file.still?.at, title: formatTime(moment), "aria-label": formatTime(moment),
        onclick: () => done(moment),
      }, [face(moment)]))) : null,
      ...(last > seconds.start ? [big, el("div", { class: "mmc-ds-scrub" }, [scrub, time]),
        el("div", { class: "mmc-ds-popfoot" }, [el("button", { class: "mmc-add", text: t("Use this moment"), onclick: () => done(at) })])]
        : [el("p", { class: "mmc-ds-help", text: t("Trim the clip first, or let it be looked at: its length is not known yet.") })]),
    ]);
    document.body.append(pop);
    placeNear(pop, anchor, { above: false });
    const close = dismissable(pop);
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
      ...(files.length === 1 ? this.faces(files[0]) : []),
    ]);
  }

  /** A button for each person in a picture, to crop their face out of it. */
  faces(file) {
    const { bench } = this;
    if (file.kind !== "image" || file.face || bench.gone.has(file.id)) return [];
    return whoIn(bench.doc, file).map((id) => byId(bench.doc.subjects, id)).filter(Boolean).map((subject) => el("button", {
      class: "mmc-ds-small", title: t("Adds the face alone as another picture of {name}. This one stays as it is.", { name: subject.name }),
      onclick: () => this.cropFace(file, subject),
    }, [icon("crop", 13), el("span", { text: t("Crop the face of {name}", { name: subject.name }) })]));
  }

  async cropFace(file, subject) {
    const { bench } = this;
    const { doc } = bench;
    const answer = await openPicture({ path: file.file, kind: file.kind, crop: file.crop });
    // The whole picture again is no face, and another set may be open by now.
    if (!answer?.crop || bench.doc?.id !== doc.id || JSON.stringify(answer.crop) === JSON.stringify(file.crop)) return;
    bench.addFace(file.id, subject.id, answer.crop);
  }

  cutter(file) {
    return el("button", {
      class: "mmc-ds-small", title: t("Make several files of it, at its shot changes or where you say"), onclick: () => this.split(file),
    }, [icon("scissors", 13), el("span", { text: t("Cut into pieces") })]);
  }

  /** A sheet into its panels, or a clip into pieces. */
  async split(file) {
    const { bench } = this;
    const { doc } = bench;
    const answer = await (file.kind === "image" ? openSplit({ path: file.file, crop: file.crop })
      : openCut({ path: file.file, kind: file.kind, trim: file.trim, trains: this.trains(file) }));
    if (answer?.parts.length && bench.doc === doc && byId(doc.files, file.id)) bench.split(file.id, answer.parts, answer.keep);
  }

  /** How many seconds of a stretch train, for H3; nothing for other models, and
   *  for a recording, which is not held to a number of frames. */
  trains(file) { return file.kind === "video" && this.bench.doc.models.includes("h3") ? trainedOf : undefined; }

  /** Another crop for a file, or another file with it. */
  async crop(file) {
    const { bench } = this;
    const { doc } = bench;
    const answer = await openPicture({ path: file.file, kind: file.kind, crop: file.crop, trim: file.trim, another: true });
    const held = bench.doc === doc ? byId(doc.files, file.id) : null;
    if (!answer || !held || (!answer.another && JSON.stringify(answer.crop) === JSON.stringify(held.crop))) return;
    if (answer.another) { bench.addCrop(file.id, answer.crop); return; }
    // The whole picture again is no longer a crop of a face.
    bench.edit(() => { held.crop = answer.crop; if (!answer.crop) held.face = false; });
  }

  subjectForm(anchor, subject, ids = []) { subjectForm(this.bench, anchor, subject, ids); }

  async trim(file) {
    const answer = await openTrim({ path: file.file, kind: file.kind, trim: file.trim, showTrack: false, trains: this.trains(file) });
    if (!answer) return;
    this.bench.edit((doc) => { const held = byId(doc.files, file.id); if (held) held.trim = answer.trim ?? null; });
  }
}

/** A subject's name, trigger word and class: a new one, who is then in `ids`,
 *  or a change to one there is. The set panel asks with it too. */
export function subjectForm(bench, anchor, subject, ids = []) {
  const person = bench.doc.teaches === "people";
  const field = (label, value, hint, extra = {}) => {
    const input = el("input", { type: "text", value, placeholder: hint, spellcheck: "false", ...extra });
    return { input, row: el("label", { class: "mmc-ds-field" }, [el("span", { text: label }), input]) };
  };
  const name = field(t("Name"), subject?.name ?? "", t("Only you see this"), { maxlength: "80" });
  const word = field(t("Trigger word"), subject?.word ?? freeWord(bench.doc), t("a made-up word"), { maxlength: "40" });
  const kind = field(t("What they are"), subject?.class ?? "", t("woman, man, dog…"), { maxlength: "40" });
  // Text of any length, and as it is where nobody has settled it yet.
  const looks = el("textarea", { rows: "3", maxlength: "600", spellcheck: "false", text: subject?.traits ?? "",
    placeholder: t("Settled when the set is captioned") });
  const save = () => {
    const traits = looks.value.replace(/\s+/g, " ").trim();
    const given = { name: name.input.value.trim(), word: word.input.value.trim(), class: person ? kind.input.value.trim() : "",
      ...(person && traits !== (subject?.traits ?? "") ? { traits } : {}) };
    if (!given.name) { name.input.focus(); return; }
    bench.edit((doc) => {
      if (subject) { changeSubject(doc, subject.id, given); return; }
      const id = addSubject(doc, given);
      // A place on the board from the start, also while they are in no file.
      if (person) frameFor(doc, [id]);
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
    person ? el("label", { class: "mmc-ds-field" }, [el("span", { text: t("Always looks like") }), looks]) : null,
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
