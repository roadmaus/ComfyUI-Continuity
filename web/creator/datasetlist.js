// The Dataset bench's list: every caption at reading size, each one editable
// where it stands. And the caption editor itself, which the file panel uses too.
//
// **What is edited is a string with subjects in it.** On screen `{s1}` is a
// chip with a name; in the document it stays the token, so a new trigger word
// changes every caption and rewrites none. The editor reads its own contents
// back into that string (`read`) and the document works out which part of the
// caption was typed in (`datasetdoc.retext`). The boxes are drawn from the
// document and never the other way round, so whatever a browser does to the
// inside of an editable element ends at the next drawing.
//
// **Typing redraws nothing under the hand.** A change is told to the bench,
// which refreshes the other places the same caption is shown.

import { el, icon } from "./dom.js";
import { maskUrl, viewUrl } from "./api.js";
import { formatTime } from "./trim.js";
import { says } from "./datasetchecks.js";
import { byId, compared, partsOf, pieces, rawText, whoIn } from "./datasetdoc.js";
import { t } from "./i18n.js";

// Keeps a caret possible behind a chip that ends the line. Never read back.
const EDGE = "\u200b";

/** The still a file is shown by, or null for a recording. A clip is shown at
 *  `moment`, or from where its trim begins. */
export function pictureOf(file, moment = null) {
  if (file.kind === "audio") return null;
  const at = file.kind !== "video" ? null
    : moment !== null ? { fraction: 0, start: moment, end: moment + 1 }
    : file.trim ? { fraction: 0, start: file.trim.start, end: file.trim.end } : null;
  return viewUrl(file.file, { preview: true, crop: file.crop, at });
}

/** The moment a clip is shown at for a model: a picture model's is the still
 *  that stands for it there. */
export const momentFor = (file, model) => (file.kind === "video" && !model.takes.includes("audio") ? file.still?.at ?? null : null);

export const nameOf = (file) => file.file.replace(/ \[(input|output|temp)\]$/, "").split("/").pop();

/** A file's picture, or its kind's glyph where there is nothing to see. */
export function thumb(file, gone, moment = null) {
  const url = gone ? null : pictureOf(file, moment);
  const glyph = () => el("span", { class: "mmc-ds-noface" }, [icon(file.kind, 22)]);
  if (!url) return glyph();
  const image = el("img", { src: url, alt: "", loading: "lazy", draggable: "false" });
  image.addEventListener("error", () => image.replaceWith(glyph()));
  return image;
}

/** What dims a picture where its mask is black, to lie over its thumbnail. */
export const shade = (bench, file, gone = false) => (file.mask && !gone && bench.shading ? [el("img", {
  class: "mmc-ds-shade", src: maskUrl(bench.doc.id, file.mask, { as: "shade", crop: file.crop }), alt: "", loading: "lazy", draggable: "false",
  onerror: (event) => event.target.remove(),
})] : []);

/** Why a file has no caption for a model (its row in the server's table), or
 *  null when it takes one. */
export function leftOut(file, model) {
  if (file.out) return t("Left out: it does not train. Its caption is kept.");
  return model.takes.includes(file.kind) ? null : t("A recording. This model trains on pictures only.");
}

/** The contents of an editor as the document keeps them. */
function read(node) {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === 3) out += child.data;
    else if (child.dataset?.subject) out += `{${child.dataset.subject}}`;
    else if (child.nodeName === "BR") out += " ";
    else out += read(child);
  }
  return out.replaceAll(EDGE, "").replace(/[\u00a0\r\n\t]/g, " ");
}

/**
 * One caption, editable.
 *
 * @param {object} bench   the bench: `doc`, `typed(fileId, text)`, `step(by)`
 * @param {string} fileId  the file it is on. The caption is the one for the
 *   model the bench shows.
 * @param {number} [which]  which of the caption's lengths, the long one first
 * @returns {{root: Element, refresh(): void, focus(): void, insert(id): void}}
 */
export function captionEditor(bench, fileId, which = 0) {
  const box = el("div", {
    class: "mmc-ds-text", contenteditable: "true", role: "textbox", "aria-multiline": "true", spellcheck: "true",
    "aria-label": t("Caption"), "data-hint": t("Write what training should read"),
  });
  const text = () => rawText(partsOf(byId(bench.doc.files, fileId), bench.doc.shown, which));
  const empty = () => box.classList.toggle("empty", read(box) === "");

  function refresh() {
    const wanted = text();
    if (read(box) === wanted && box.dataset.names === names()) { empty(); return; }
    const held = document.activeElement === box ? caret() : null;
    box.replaceChildren(...pieces(wanted, bench.doc.subjects).map((piece) => (piece.subject
      ? el("span", { class: "mmc-ds-chip", contenteditable: "false", "data-subject": piece.subject.id,
          title: piece.subject.word ? t("Trained as {word}", { word: piece.subject.word }) : t("No trigger word yet"),
          text: piece.subject.name })
      : document.createTextNode(piece.text))));
    if (box.lastChild?.dataset?.subject) box.append(EDGE);
    box.dataset.names = names();
    empty();
    if (held !== null) place(Math.min(held, wanted.length));
  }

  /** What the chips say: a renamed subject is a reason to draw again. */
  const names = () => bench.doc.subjects.map((subject) => `${subject.id}${subject.name}${subject.word}`).join();

  /** How far into the caption the caret is, or null when it is not in here. */
  function caret() {
    const chosen = getSelection();
    if (!chosen.rangeCount || !box.contains(chosen.focusNode)) return null;
    const before = document.createRange();
    before.setStart(box, 0);
    before.setEnd(chosen.focusNode, chosen.focusOffset);
    return read(before.cloneContents()).length;
  }

  function place(offset) {
    let left = offset;
    const range = document.createRange();
    range.selectNodeContents(box);
    range.collapse(false);
    for (const child of box.childNodes) {
      const length = child.nodeType === 3 ? child.data.replaceAll(EDGE, "").length : read({ childNodes: [child] }).length;
      if (child.nodeType === 3 && left <= length) { range.setStart(child, left); range.collapse(true); break; }
      if (left < length) { range.setStartBefore(child); range.collapse(true); break; }
      left -= length;
    }
    const chosen = getSelection();
    chosen.removeAllRanges();
    chosen.addRange(range);
  }

  // Where the caret was when the editor was left: a chip pressed in the panel
  // goes there, and pressing it is what took the focus away.
  let last = null;

  function insert(subjectId) {
    const now = text();
    const at = Math.min(caret() ?? last ?? now.length, now.length);
    const before = now.slice(0, at), after = now.slice(at);
    const put = `${before && !/\s$/.test(before) ? " " : ""}{${subjectId}}${/^[\s.,;:!?]/.test(after) ? "" : " "}`;
    bench.typed(fileId, before + put + after, which);
    refresh();
    box.focus();
    place(before.length + put.length);
  }

  /** Whether the caret is on the first line (`-1`) or the last (`1`). */
  function onEdge(by) {
    const chosen = getSelection();
    if (!chosen.isCollapsed || !chosen.rangeCount) return false;
    const lines = document.createRange();
    lines.selectNodeContents(box);
    const all = lines.getBoundingClientRect(), here = chosen.getRangeAt(0).getClientRects()[0];
    if (!here || !all.height) return true;
    return by < 0 ? here.top - all.top < here.height * 0.6 : all.bottom - here.bottom < here.height * 0.6;
  }

  box.addEventListener("input", () => { bench.typed(fileId, read(box), which); empty(); });
  box.addEventListener("blur", () => bench.history.rest());
  for (const event of ["keyup", "pointerup", "input"]) box.addEventListener(event, () => { last = caret(); });
  // A caption is one line of plain text: no bold, no pasted markup, no breaks.
  box.addEventListener("beforeinput", (event) => { if (event.inputType.startsWith("format")) event.preventDefault(); });
  box.addEventListener("drop", (event) => { if (!event.dataTransfer?.types.includes("Files")) event.preventDefault(); });
  box.addEventListener("paste", (event) => {
    if (event.clipboardData.files.length && !event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    event.stopPropagation();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain").replace(/\s+/g, " "));
  });
  box.addEventListener("keydown", (event) => {
    // The graph under the bench has keys of its own, Ctrl+Enter among them.
    if (event.key !== "Escape") event.stopPropagation();
    if (event.isComposing) return;
    // Kept, and on to the next.
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) bench.judge([fileId], true);
    const by = event.key === "Enter" ? 1 : event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by || (event.key !== "Enter" && (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !onEdge(by)))) return;
    event.preventDefault();
    bench.step(fileId, by);
  });
  refresh();
  return { root: box, refresh, insert, focus() { box.focus(); place(text().length); } };
}

/** What the list can be read for, and the parts of a caption that hold it. */
export const READS = {
  who: [["who"], () => t("Who")], does: [["does"], () => t("Doing")], wears: [["wears"], () => t("Wearing")], where: [["where"], () => t("Where")],
  cam: [["cam"], () => t("Camera")], light: [["light"], () => t("Light")], sound: [["sound", "words"], () => t("Sound")], look: [["look"], () => t("Look")],
};

// The lit part is painted and not wrapped: a caption being edited stays plain
// text. A browser that cannot (no Highlight API) is not offered it.
const LIT = typeof Highlight === "function" && globalThis.CSS?.highlights ? new Highlight() : null;
if (LIT) CSS.highlights.set("mmc-ds-part", LIT);
export const canRead = Boolean(LIT);

/** The stretches of a drawn caption that these parts are, as ranges. */
function stretches(box, parts, wanted) {
  const out = [];
  let from = 0;
  for (const [part, text] of parts) {
    const to = from + text.length;
    if (wanted.includes(part) && text) {
      let at = 0;
      for (const child of box.childNodes) {
        const length = child.nodeType === 3 ? child.data.replaceAll(EDGE, "").length : read({ childNodes: [child] }).length;
        const a = Math.max(from - at, 0), b = Math.min(to - at, length);
        if (a < b) {
          const range = document.createRange();
          if (child.nodeType === 3) { range.setStart(child, a); range.setEnd(child, b); } else { range.selectNodeContents(child); child.classList.add("lit"); }
          out.push(range);
        }
        at += length;
      }
    }
    from = to;
  }
  return out;
}

export class ListView {
  constructor(bench) {
    this.bench = bench;
    this.rows = new Map();   // file id -> {root, editor}
    this.faces = new Map();  // file id -> {key, node}: a picture is asked for once
    this.root = el("div", { class: "mmc-ds-list", role: "list" });
  }

  render() {
    const top = this.root.scrollTop;
    const files = this.bench.visible();
    this.rows.clear();
    this.root.replaceChildren(...(files.length ? files.map((file) => this.row(file)) : [this.nothing()]));
    this.root.scrollTop = top;
    this.select();
    this.light();
  }

  /** Light up the part the bench is read for, in every caption. */
  light() {
    if (!LIT) return;
    const wanted = READS[this.bench.reading]?.[0];
    this.root.classList.toggle("reading", Boolean(wanted));
    LIT.clear();
    for (const chip of this.root.querySelectorAll(".lit")) chip.classList.remove("lit");
    if (!wanted) return;
    const { doc } = this.bench;
    for (const [id, { said }] of this.rows) {
      if (said) for (const range of stretches(said, partsOf(byId(doc.files, id), doc.shown), wanted)) LIT.add(range);
    }
  }

  face(file, gone) {
    const moment = momentFor(file, this.bench.model());
    const key = `${gone} ${pictureOf(file, moment)} ${file.mask} ${file.out} ${this.bench.shading}`;
    if (this.faces.get(file.id)?.key !== key) this.faces.set(file.id, { key, node: el("div", {
      class: "mmc-ds-thumb", ondblclick: () => this.bench.openMask(file.id),
    }, [thumb(file, gone, moment), ...shade(this.bench, file, gone),
      file.mask ? el("span", { class: "mmc-ds-hasmask", text: t("Mask") }) : null,
      file.out ? el("span", { class: "mmc-ds-isout", text: t("Left out") }) : null,
      file.kind === "video" ? el("span", { class: "mmc-ds-play" }, [icon("play", 10)]) : null]) });
    return this.faces.get(file.id).node;
  }

  nothing() {
    return el("p", { class: "mmc-ds-none", text: t("No files under this filter.") });
  }

  row(file) {
    const { bench } = this;
    const { doc } = bench;
    const gone = bench.gone.has(file.id);
    const out = leftOut(file, bench.model());
    const editor = out ? null : captionEditor(bench, file.id);
    const flag = el("p", { class: "mmc-ds-flag" });
    const change = el("div", { class: "mmc-ds-change", hidden: true });
    const people = doc.teaches === "people"
      ? whoIn(doc, file).map((id) => byId(doc.subjects, id)?.name).filter(Boolean).join(", ") || t("Nobody named") : null;
    const root = el("div", {
      class: `mmc-ds-row${file.out ? " out" : ""}`, role: "listitem", tabindex: "-1", "data-file": file.id,
      onpointerdown: (event) => {
        if (event.button !== 0) return;
        const more = event.shiftKey || event.ctrlKey || event.metaKey;
        if (more) event.preventDefault();
        bench.pick(file.id, { run: event.shiftKey, more: event.ctrlKey || event.metaKey });
      },
      onfocusin: () => { if (!bench.chosen.has(file.id)) bench.pick(file.id); },
    }, [
      this.face(file, gone),
      el("div", { class: "mmc-ds-words" }, [
        el("div", { class: "mmc-ds-meta" }, [
          el("span", { class: "mmc-ds-file", text: nameOf(file), title: file.file }),
          people ? el("span", { text: people }) : null,
          file.trim ? el("span", { text: `${formatTime(file.trim.start)}–${formatTime(file.trim.end)}` }) : null,
          gone ? el("span", { class: "bad", text: t("The file is gone") }) : null,
        ]),
        editor ? editor.root : el("p", { class: "mmc-ds-out", text: out }), change, flag,
      ]),
    ]);
    this.rows.set(file.id, { root, editor, flag, change, said: editor?.root });
    this.flag(file.id);
    this.change(file.id);
    return root;
  }

  /** What there is to say about a file: what the run is doing with it, what
   *  went wrong, or the first of what the checks found. */
  flag(fileId) {
    const row = this.rows.get(fileId);
    if (!row) return;
    const { bench } = this;
    const found = bench.problems(fileId);
    const busy = bench.run?.at === fileId;
    const said = busy ? bench.run.says : bench.trouble.get(fileId) ?? (found.length ? says(found[0]) : "");
    const more = !busy && !bench.trouble.has(fileId) && found.length > 1 ? ` ${t("And {n} more.", { n: found.length - 1 })}` : "";
    row.flag.textContent = said + more;
    row.flag.classList.toggle("busy", busy);
    row.root.classList.toggle("odd", !busy && said !== "");
  }

  /** What Stagehand changed in a caption, until the person says whether it stays:
   *  the words that went and the ones that came, in the sentence they are in. */
  change(fileId) {
    const row = this.rows.get(fileId);
    if (!row) return;
    const { bench } = this, { doc } = bench;
    const caption = byId(doc.files, fileId)?.captions[doc.shown];
    row.change.hidden = !caption?.was || !row.editor;
    if (row.change.hidden) { row.change.replaceChildren(); return; }
    const named = (text) => pieces(text, doc.subjects).map((piece) => piece.subject?.name ?? piece.text).join("");
    const act = (label, title, keep) => el("button", {
      class: "mmc-ds-small", text: label, title, onpointerdown: (event) => event.stopPropagation(), onclick: () => bench.judge([fileId], keep),
    });
    row.change.replaceChildren(
      el("p", { "aria-label": t("What Stagehand changed") }, compared(rawText(caption.was), rawText(caption.parts)).map(({ kind, text }) => (
        kind === "same" ? document.createTextNode(named(text)) : el(kind === "gone" ? "del" : "ins", { text: named(text) })))),
      act(t("Keep"), t("Keep the change (Ctrl+Enter in the caption)"), true), act(t("Put back"), t("Put the caption back as it was"), false));
  }

  flags() { for (const id of this.rows.keys()) this.flag(id); }

  select() {
    for (const [id, { root }] of this.rows) root.classList.toggle("on", this.bench.chosen.has(id));
  }

  /** The caption of one file was changed somewhere else. */
  refresh(fileId) {
    this.rows.get(fileId)?.editor?.refresh();
    this.change(fileId);
    if (this.bench.reading) this.light();
  }

  /** Bring files on the screen: the first of them, here. */
  reveal([id], block = "nearest") { this.rows.get(id)?.root.scrollIntoView({ block }); }

  /** Put the caret in a file's caption, scrolled to where it can be read. */
  focus(fileId) {
    const row = this.rows.get(fileId);
    row?.root.scrollIntoView({ block: "nearest" });
    if (row?.editor) row.editor.focus(); else row?.root.focus();
  }
}

/** The grid: every file the same width with the first lines of its caption, for
 *  going through the pictures. The caption is edited in the panel beside it. */
export class GridView extends ListView {
  constructor(bench) {
    super(bench);
    this.root.classList.add("mmc-ds-grid");
  }

  row(file) {
    const { bench } = this;
    const out = leftOut(file, bench.model());
    const said = el("p", { class: out ? "mmc-ds-out" : "mmc-ds-said", text: out });
    const flag = el("p", { class: "mmc-ds-flag" });
    const root = el("div", {
      class: `mmc-ds-cell${file.out ? " out" : ""}`, role: "listitem", tabindex: "-1", "data-file": file.id, title: nameOf(file),
      onclick: (event) => bench.pick(file.id, { run: event.shiftKey, more: event.ctrlKey || event.metaKey }),
    }, [this.face(file, bench.gone.has(file.id)), said, flag]);
    this.rows.set(file.id, { root, flag, said: out ? null : said });
    this.flag(file.id);
    this.words(file.id);
    return root;
  }

  words(fileId) {
    const row = this.rows.get(fileId);
    if (!row?.said) return;
    const { doc } = this.bench, file = byId(doc.files, fileId);
    const text = rawText(partsOf(file, doc.shown));
    row.said.replaceChildren(...(text ? pieces(text, doc.subjects).map((piece) => (piece.subject
      ? el("span", { class: "mmc-ds-chip", "data-subject": piece.subject.id, text: piece.subject.name }) : document.createTextNode(piece.text)))
      : [el("span", { class: "mmc-ds-help", text: t("No caption yet") })]));
    row.root.classList.toggle("news", Boolean(file.captions[doc.shown]?.was));
  }

  refresh(fileId) {
    this.words(fileId);
    if (this.bench.reading) this.light();
  }

  /** Select a file and go on in its caption, which is in the panel. */
  focus(fileId) {
    this.bench.pick(fileId);
    this.reveal([fileId]);
    this.bench.panel.editor?.focus();
  }

  /** The arrow keys: how many files on, for the way they point. */
  stride(key) {
    const tops = [...this.rows.values()].map(({ root }) => root.offsetTop);
    const across = Math.max(1, tops.filter((top) => top === tops[0]).length);
    return { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across }[key] ?? 0;
  }
}
