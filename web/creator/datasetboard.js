// The Dataset bench's board: the files as pictures on a table without edges,
// the frames that say who is in them, and the notes for Stagehand.
//
// **It is a third view of the same set**, beside the list and the grid
// (`datasetlist.js`), and answers to the same calls: `render`, `select`,
// `refresh`, `flag`, `flags`, `reveal`, `focus`, `rows`. Every change goes
// through the bench as one step, so Undo knows the board as it knows the rest.
//
// **Only what is on the screen is in the page.** Everything lies in one layer
// that is moved and scaled as a whole; panning changes one transform, and a
// file is mounted when it comes near the window and taken out when it has left.
//
// **A drag moves what is drawn, and the document at the end of it.** Until the
// button is up nothing is changed, so Escape has nothing to take back.
//
// **Two fingers move the board, a wheel zooms it.** Both arrive as the same
// event, so `isNotch` tells them apart. A trackpad has no middle button, and
// when every scroll zoomed there was no way across the board on one.
//
// **It is the Blockout's table**: inset, on the pack's dots, and its tools are the
// same dark groups of words over the corners (`mmc-bo-switch`, `mmc-bo-seg`).
//
// **A file is drawn inside a square** as wide as the document says it is: a
// portrait is as tall as a landscape is wide. The document does not know how
// tall a picture is, and this way nothing it lays out can overlap.

import { el, icon, dismissable, placeNear, releaseVideo } from "./dom.js";
import { isFramed, viewUrl } from "./api.js";
import {
  addNote, byId, changeNote, dragFiles, dragFrame, frameAt, frameFor, partsOf, pieces, placeOf, rawText, removeFrame, removeNote,
  sizeFile, sizeFrame, tidy, whoIn,
} from "./datasetdoc.js";
import { leftOut, nameOf } from "./datasetlist.js";
import { subjectForm } from "./datasetpanel.js";
import { t } from "./i18n.js";

const NEAR = 0.04, FAR = 6;
/** How far a press may slip and still be a click, in pixels of the screen. */
const SLIP = 4;
/** How far outside the window something is already mounted. */
const MARGIN = 240;
/** Wider than this on the screen, a thumbnail is no longer enough. */
const SHARP = 420;
const NOTE_W = 230;
/** Where a clip is shown when it has neither a still nor a trim: a little in,
 *  since a first frame is often black. */
const EARLY = 0.5;

/** Where each set was left on this page: set id -> {x, y, z}. */
const LEFT_AT = new Map();
const WORDS = "mmc.dataset.words";

/** The moment of a clip the board shows. */
const momentOf = (file) => (file.kind === "video" ? file.still?.at ?? file.trim?.start ?? EARLY : null);

/** How far apart the table's dots are on the screen, at the least: they spread
 *  with the zoom up to twice that, and then there are twice as many. */
const DOTS = 18;
/** Scrolls closer together than this are one gesture, in milliseconds. */
const GESTURE = 180;

/** Whether a scroll is a mouse wheel's notch. Browsers do not say, but a notch
 *  is told in lines, or in whole steps of 120 that do not match the pixels the
 *  way a trackpad's always do (three to one). */
const isNotch = (event) => event.deltaMode === 1
  || (!event.deltaX && Boolean(event.wheelDeltaY) && event.wheelDeltaY % 120 === 0 && Math.abs(event.wheelDeltaY + 3 * event.deltaY) > 1);

const faceUrl = (file, sharp) => {
  const at = momentOf(file);
  return viewUrl(file.file, { preview: !sharp, crop: file.crop, at: at === null ? null : { fraction: 0, start: at, end: at + 1 } });
};

export class BoardView {
  constructor(bench) {
    this.bench = bench;
    this.rows = new Map();    // file id -> its tile, for those that are mounted
    this.frames = new Map();
    this.notes = new Map();
    this.shapes = new Map();  // file id -> {url, ratio}: width over height, once a picture has come
    this.tool = "select";
    this.drag = null;
    this.fresh = null;        // a note that has no words yet: {x, y, on}
    this.words = localStorage.getItem(WORDS) === "1";
    this.lines = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.lines.classList.add("mmc-ds-lines");
    this.under = el("div");
    this.tiles = el("div");
    this.over = el("div");
    this.layer = el("div", { class: "mmc-ds-layer" }, [this.under, this.tiles, this.lines, this.over]);
    this.box = el("div", { class: "mmc-ds-marquee", hidden: true });
    this.tools = el("div", { class: "mmc-bo-hud bottom mmc-ds-tools", role: "toolbar", "aria-label": t("Board"),
      // The space bar is for panning, not for the button pressed last.
      onmousedown: (event) => event.preventDefault() });
    this.table = el("div", { class: "mmc-ds-board", tabindex: "-1" }, [this.layer, this.box, this.tools]);
    this.hint = el("p", { class: "mmc-ds-hint" });
    this.root = el("div", { class: "mmc-ds-boardroom" }, [this.table, this.hint]);
    this.table.addEventListener("pointerdown", (event) => this.down(event));
    this.table.addEventListener("pointermove", (event) => this.move(event));
    this.table.addEventListener("pointerup", (event) => this.up(event));
    this.table.addEventListener("pointercancel", () => this.cancel());
    this.table.addEventListener("wheel", (event) => this.wheel(event), { passive: false });
    this.table.addEventListener("pointerover", (event) => this.hover(event));
    this.table.addEventListener("pointerleave", () => this.quiet());
    // The middle button scrolls a page on some systems.
    this.table.addEventListener("mousedown", (event) => { if (event.button === 1) event.preventDefault(); });
    this.wide = this.tall = 0;
    new ResizeObserver(([{ contentRect }]) => {
      this.wide = contentRect.width;
      this.tall = contentRect.height;
      if (!this.wide) { this.quiet(); return; }
      if (!this.view) this.fit();
      this.apply();
    }).observe(this.table);
    // Ahead of the overlay's own Escape, which closes the bench.
    window.addEventListener("keydown", this.escape = (event) => {
      if (event.key !== "Escape" || !this.table.isConnected || !this.bench.onTop()) return;
      const typing = this.over.contains(document.activeElement) && document.activeElement.matches("textarea");
      if (!typing && !this.drag && this.tool === "select") return;
      event.stopPropagation();
      event.preventDefault();
      if (typing) document.activeElement.blur(); else if (this.drag) this.cancel(); else this.take("select");
    }, true);
    window.addEventListener("keyup", this.lifted = (event) => { if (event.key === " ") this.hold(false); }, true);
  }

  /** The bench is closed: nothing of this listens any more. */
  leave() {
    window.removeEventListener("keydown", this.escape, true);
    window.removeEventListener("keyup", this.lifted, true);
    this.quiet();
  }

  /** How much larger than the pictures a note is drawn: it has to stay readable
   *  from further away than they do. */
  get noteScale() { return Math.min(3, Math.max(1, 0.9 / (this.view?.z ?? 1))); }

  get doc() { return this.bench.doc; }

  // ---- where the window is ---------------------------------------------------------

  get view() { return LEFT_AT.get(this.doc?.id) ?? null; }

  look(x, y, z) {
    LEFT_AT.set(this.doc.id, { x, y, z: Math.min(FAR, Math.max(NEAR, z)) });
    this.apply();
  }

  /** A place in the window -> on the board. */
  at(event) {
    const box = this.table.getBoundingClientRect(), { x, y, z } = this.view;
    return { x: (event.clientX - box.left - x) / z, y: (event.clientY - box.top - y) / z };
  }

  zoom(by, px = this.wide / 2, py = this.tall / 2) {
    const { x, y, z } = this.view;
    const next = Math.min(FAR, Math.max(NEAR, z * by));
    this.look(px - (px - x) * (next / z), py - (py - y) * (next / z), next);
  }

  wheel(event) {
    if (!this.view) return;
    // Also over the tools and during a drag: a pinch that is let through zooms
    // the whole page, and a sideways swipe goes back in the browser's history.
    event.preventDefault();
    if (this.drag) return;
    const box = this.table.getBoundingClientRect(), px = event.clientX - box.left, py = event.clientY - box.top;
    // One swipe may hold a step that looks like a notch: it stays a swipe.
    const same = event.timeStamp - (this.scrolled?.at ?? -Infinity) < GESTURE;
    const notch = isNotch(event) && !(same && !this.scrolled.notch);
    this.scrolled = { at: event.timeStamp, notch };
    if (notch) {
      const steps = event.deltaMode === 1 ? event.deltaY / 3 : -event.wheelDeltaY / 120;
      this.zoom(1.2 ** -Math.max(-3, Math.min(3, steps)), px, py);
    } else if (event.ctrlKey || event.metaKey) {
      // A pinch comes as a scroll with Ctrl held.
      this.zoom(Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01), px, py);
    } else {
      const { x, y, z } = this.view;
      this.look(x - event.deltaX, y - event.deltaY, z);
    }
  }

  /** Bring all of it, or some files, into the window. */
  fit(ids = null) {
    if (!this.doc || !this.wide) return;
    const { doc } = this;
    const files = ids?.length ? doc.files.filter((file) => ids.includes(file.id)) : doc.files;
    const boxes = [...files.map((file) => this.square(file)),
      ...(ids?.length ? [] : [...doc.frames, ...doc.notes.map(({ x, y }) => ({ x, y, w: NOTE_W, h: 120 }))])];
    if (!boxes.length) { this.look(60, 60, 0.6); return; }
    const left = Math.min(...boxes.map((box) => box.x)), top = Math.min(...boxes.map((box) => box.y));
    const w = Math.max(...boxes.map((box) => box.x + box.w)) - left, h = Math.max(...boxes.map((box) => box.y + box.h)) - top;
    const z = Math.min((this.wide - 60) / w, (this.tall - 110) / h, 1.2);
    this.look((this.wide - w * z) / 2 - left * z, (this.tall - 50 - h * z) / 2 - top * z, z);
  }

  apply() {
    const { view } = this;
    if (!view) return;
    this.layer.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    // The frames' names and the handles keep their size on the screen.
    this.table.style.setProperty("--mmc-ds-unit", String(1 / view.z));
    this.table.style.setProperty("--mmc-ds-card", String(this.noteScale));
    this.table.classList.toggle("far", view.z < 0.28);
    // The dots lie on the board and move with it.
    const step = DOTS * 2 ** ((((Math.log2(view.z) % 1) + 1) % 1));
    this.table.style.backgroundSize = `${step}px ${step}px`;
    this.table.style.backgroundPosition = `${view.x % step}px ${view.y % step}px`;
    if (this.percent) this.percent.textContent = `${Math.round(view.z * 100)}%`;
    this.due ??= requestAnimationFrame(() => { this.due = null; this.cull(); });
  }

  // ---- sizes -------------------------------------------------------------------------

  /** The square a file is laid out in. */
  square(file) { return { ...placeOf(this.doc, file), w: file.w, h: file.w }; }

  /** How large a file is drawn, once its picture has been seen. */
  size(file) {
    if (file.kind === "audio") return { w: file.w, h: Math.min(file.w, 96) };
    const ratio = this.shapes.get(file.id)?.ratio ?? 1;
    return ratio >= 1 ? { w: file.w, h: file.w / ratio } : { w: file.w * ratio, h: file.w };
  }

  // ---- drawing -------------------------------------------------------------------------

  render() {
    this.paintTools();
    this.drawFrames();
    this.cull(true);
    this.select();
  }

  /** Mount what is near the window and take out what is not. `all` draws the
   *  ones that stay mounted again too. */
  cull(all = false) {
    const { doc, view } = this;
    if (!doc || !view || !this.wide) return;
    const m = MARGIN / view.z, x0 = -view.x / view.z - m, y0 = -view.y / view.z - m;
    const x1 = x0 + this.wide / view.z + 2 * m, y1 = y0 + this.tall / view.z + 2 * m;
    const near = (box) => box.x < x1 && box.y < y1 && box.x + box.w > x0 && box.y + box.h > y0;
    const held = this.drag?.kind === "files" ? this.drag.ids : [];
    const shown = new Set(this.bench.visible().map((file) => file.id));
    const files = doc.files.filter((file) => held.includes(file.id) || near(this.square(file)));
    const wanted = new Set(files.map((file) => file.id));
    for (const [id, tile] of this.rows) if (!wanted.has(id)) { if (this.playing?.id === id) this.quiet(); tile.root.remove(); this.rows.delete(id); }
    let added = false;
    for (const file of files) {
      let tile = this.rows.get(file.id);
      if (!tile) { tile = this.tile(file); added = true; } else if (!all) { this.sharpen(file, tile); continue; }
      this.place(file, tile);
      this.dress(file, tile, shown);
      this.sharpen(file, tile);
    }
    this.drawNotes(near);
    if (added) this.select();
  }

  tile(file) {
    const image = el("img", { alt: "", draggable: "false", decoding: "async" });
    const tile = {
      image, face: el("div", { class: "mmc-ds-pic" }), said: el("p", { class: "mmc-ds-under" }), flag: el("span", { class: "mmc-ds-mark" }),
      areas: el("div"), loose: el("span", { class: "mmc-ds-loose", text: t("No trigger"), title: t("Outside every frame: captioned as a stranger, with no trigger word.") }),
    };
    image.addEventListener("load", () => {
      const now = byId(this.doc?.files ?? [], file.id);
      if (!now || !image.naturalWidth || tile.url !== image.getAttribute("src")) return;
      const ratio = image.naturalWidth / image.naturalHeight;
      if (Math.abs((this.shapes.get(file.id)?.ratio ?? 0) - ratio) < 0.01) return;
      this.shapes.set(file.id, { ratio });
      if (this.drag?.kind !== "files") this.place(now, tile);
      this.apply();
    });
    image.addEventListener("error", () => { if (tile.url === image.getAttribute("src")) this.glyph(file, tile); });
    tile.root = el("div", { class: "mmc-ds-tile", "data-file": file.id, title: nameOf(file) }, [
      tile.face, tile.areas, tile.said, tile.flag, tile.loose, el("i", { class: "mmc-ds-size", "data-size": "file" }),
    ]);
    this.rows.set(file.id, tile);
    this.tiles.append(tile.root);
    return tile;
  }

  glyph(file, tile) { tile.face.replaceChildren(el("span", { class: "mmc-ds-noface" }, [icon(file.kind, 40)])); }

  place(file, tile, by = { x: 0, y: 0 }, w = null) {
    const at = placeOf(this.doc, file), size = this.size(w === null ? file : { ...file, w });
    Object.assign(tile.root.style, { left: `${at.x + by.x}px`, top: `${at.y + by.y}px`, width: `${size.w}px`, height: `${size.h}px` });
    // The words go in what the picture leaves of its square, or over its foot.
    const room = (w ?? file.w) - size.h;
    tile.root.classList.toggle("tight", room < 70);
    tile.said.style.maxHeight = `${Math.max(70, room + 14)}px`;
  }

  /** Everything about a tile but its place and its picture. */
  dress(file, tile, shown) {
    const { doc, bench } = this;
    tile.root.classList.toggle("dim", !shown.has(file.id));
    tile.root.classList.toggle("out", file.out === true);
    tile.loose.hidden = doc.teaches !== "people" || Boolean(whoIn(doc, file).length);
    tile.said.hidden = !this.words || Boolean(leftOut(file, bench.model()));
    if (!tile.said.hidden) {
      const text = rawText(partsOf(file, doc.shown));
      tile.said.textContent = pieces(text, doc.subjects).map((piece) => piece.subject?.name ?? piece.text).join("") || t("No caption yet");
      tile.said.classList.toggle("empty", !text);
    }
    tile.areas.replaceChildren(...doc.notes.filter((note) => note.on?.file === file.id && note.on.area).map((note) => this.area(note.on.area, note.state)));
    this.flag(file.id);
  }

  area([x, y, w, h], state) {
    return el("i", { class: `mmc-ds-area ${state}`, style: { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` } });
  }

  /** The picture, as fine as it is looked at. */
  sharpen(file, tile) {
    if (file.kind === "audio" || this.bench.gone.has(file.id)) { if (tile.url !== "") { tile.url = ""; this.glyph(file, tile); } return; }
    const small = faceUrl(file, false);
    if (tile.of !== small) Object.assign(tile, { of: small, sharp: false });
    // Once fine it stays so: zooming out is no reason to load it again.
    tile.sharp ||= file.w * this.view.z * (window.devicePixelRatio || 1) > SHARP;
    const url = faceUrl(file, tile.sharp);
    if (tile.url === url) return;
    tile.url = url;
    tile.image.src = url;
    tile.face.replaceChildren(tile.image, ...(file.kind === "video" ? [el("span", { class: "mmc-ds-play" }, [icon("play", 10)])] : []));
  }

  drawFrames() {
    const { doc } = this;
    for (const [id, one] of this.frames) if (!byId(doc.frames, id)) { one.root.remove(); this.frames.delete(id); }
    for (const frame of doc.frames) {
      let one = this.frames.get(frame.id);
      if (!one) {
        const name = el("span"), count = el("small");
        const pencil = el("button", { class: "mmc-ds-edit", title: t("Rename or remove the frame"), "aria-label": t("Rename or remove the frame"),
          onpointerdown: (event) => event.stopPropagation(), onclick: (event) => this.frameForm(event.currentTarget, frame.id) }, [icon("edit", 13)]);
        one = { name, count, root: el("section", { class: "mmc-ds-frame", "data-frame": frame.id }, [
          el("header", { "data-head": "" }, [name, count, pencil]), el("i", { class: "mmc-ds-size", "data-size": "frame" })]) };
        this.frames.set(frame.id, one);
        this.under.append(one.root);
      }
      one.name.textContent = frame.name;
      one.count.textContent = String(doc.files.filter((file) => file.frame === frame.id).length);
      this.placeFrame(frame, one);
    }
  }

  placeFrame(frame, one) {
    Object.assign(one.root.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${frame.w}px`, height: `${frame.h}px` });
  }

  // ---- notes ------------------------------------------------------------------------------

  drawNotes(near = () => true) {
    const { doc } = this;
    const all = [...doc.notes, ...(this.fresh ? [{ id: "", text: "", state: "waiting", answer: "", ...this.fresh }] : [])];
    // The one that is being typed in stays, wherever the window goes.
    const typing = document.activeElement?.closest?.("[data-note]")?.dataset.note;
    const here = all.filter((note) => note.id === typing || near({ x: note.x, y: note.y, w: NOTE_W * this.noteScale, h: 400 * this.noteScale }) || this.target(note) && near(this.target(note)));
    const wanted = new Set(here.map((note) => note.id));
    for (const [id, card] of this.notes) if (!wanted.has(id)) { this.notes.delete(id); card.root.remove(); }
    for (const note of here) {
      const card = this.notes.get(note.id) ?? this.card(note);
      if (document.activeElement !== card.text && card.text.value !== note.text) card.text.value = note.text;
      card.root.className = `mmc-ds-note ${note.state}`;
      card.answer.textContent = note.answer;
      card.answer.hidden = !note.answer;
      Object.assign(card.root.style, { left: `${note.x}px`, top: `${note.y}px` });
    }
    this.drawLines(here);
  }

  card(note) {
    const { id } = note;
    const text = el("textarea", { rows: "1", maxlength: "2000", placeholder: t("Say it to Stagehand"), "aria-label": t("Note"), onkeydown: (event) => {
      if (event.key !== "Escape") event.stopPropagation();
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.target.blur();
    } });
    text.value = note.text;
    text.addEventListener("blur", () => this.written(id, text.value.trim()));
    const answer = el("p", { hidden: true });
    const root = el("div", { "data-note": id }, [
      el("header", {}, [el("button", { class: "mmc-ds-edit", title: t("Remove the note"), "aria-label": t("Remove the note"),
        onpointerdown: (event) => { event.stopPropagation(); event.preventDefault(); },
        onclick: () => { if (id) this.bench.edit((doc) => removeNote(doc, id)); else { this.fresh = null; this.drawNotes(); } } }, [icon("close", 12)])]),
      text, answer]);
    const card = { root, text, answer };
    this.notes.set(id, card);
    this.over.append(root);
    return card;
  }

  /** A note was left: kept if it says something. */
  written(id, text) {
    if (!this.doc) return;
    if (id) {
      const note = byId(this.doc.notes, id);
      if (note && text !== note.text) this.bench.edit((doc) => (text ? changeNote(doc, id, text) : removeNote(doc, id)));
      return;
    }
    const { fresh } = this;
    if (!fresh) return;
    this.fresh = null;
    if (text) this.bench.edit((doc) => addNote(doc, { ...fresh, text })); else this.drawNotes();
  }

  /** What a note is on, as a box on the board, or null for the whole set. */
  target(note) {
    const { doc } = this;
    const frame = byId(doc.frames, note.on?.frame), file = byId(doc.files, note.on?.file);
    if (frame) return { x: frame.x, y: frame.y, w: 120, h: 40 };
    if (!file) return null;
    const at = placeOf(doc, file), { w, h } = this.size(file), [ax, ay, aw, ah] = note.on.area ?? [0, 0, 1, 1];
    return { x: at.x + ax * w, y: at.y + ay * h, w: aw * w, h: ah * h };
  }

  drawLines(notes, by = null) {
    this.lines.replaceChildren(...notes.map((note) => {
      const box = this.target(note);
      if (!box) return null;
      const x = note.x + (by?.id === note.id ? by.x : 0), y = note.y + (by?.id === note.id ? by.y : 0);
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      // From the card's nearest edge to the nearest edge of what it is on.
      const ends = { x1: Math.min(x + NOTE_W * this.noteScale, Math.max(x, cx)), y1: y + 14, x2: 0, y2: 0 };
      ends.x2 = Math.min(box.x + box.w, Math.max(box.x, ends.x1));
      ends.y2 = Math.min(box.y + box.h, Math.max(box.y, ends.y1));
      if (ends.x2 === ends.x1 && ends.y2 === ends.y1) Object.assign(ends, { x2: cx, y2: cy });
      for (const [key, value] of Object.entries(ends)) line.setAttribute(key, String(value));
      line.setAttribute("class", note.state);
      return line;
    }).filter(Boolean));
  }

  // ---- what the bench asks of a view -----------------------------------------------------------

  select() {
    for (const [id, { root }] of this.rows) root.classList.toggle("on", this.bench.chosen.has(id));
    if (this.fitButton) this.fitButton.title = this.fitButton.ariaLabel = this.bench.chosen.size ? t("Fit what is selected (F)") : t("Fit everything (F)");
  }

  light() {}

  refresh(fileId) {
    const file = byId(this.doc.files, fileId), tile = this.rows.get(fileId);
    if (file && tile) this.dress(file, tile, new Set(this.bench.visible().map((one) => one.id)));
  }

  flag(fileId) {
    const tile = this.rows.get(fileId);
    if (!tile) return;
    const { bench } = this, busy = bench.run?.at === fileId;
    const odd = bench.trouble.has(fileId) || bench.problems(fileId).length > 0;
    const news = Boolean(byId(bench.doc.files, fileId)?.captions[bench.doc.shown]?.was);
    tile.root.classList.toggle("busy", busy);
    tile.flag.className = `mmc-ds-mark ${odd ? "odd" : news ? "news" : ""}`;
    tile.flag.hidden = busy || (!odd && !news);
    tile.flag.title = odd ? t("Something to look at: select it") : t("Changed by Stagehand: select it");
  }

  flags() { for (const id of this.rows.keys()) this.flag(id); }

  reveal(ids) { this.fit(ids); }

  /** Select a file and go on in its caption, which is in the panel. */
  focus(fileId) {
    this.bench.pick(fileId);
    const file = byId(this.doc.files, fileId), { x, y, z } = this.view, at = this.square(file);
    const [px, py] = [at.x * z + x, at.y * z + y];
    if (px < 0 || py < 0 || px + at.w * z > this.wide || py + at.h * z > this.tall) {
      this.look(this.wide / 2 - (at.x + at.w / 2) * z, this.tall / 2 - (at.y + at.h / 2) * z, z);
    }
    this.bench.panel.editor?.focus();
  }

  // ---- the tools ----------------------------------------------------------------------------------

  take(tool) {
    this.tool = tool;
    this.table.dataset.tool = tool;
    this.paintTools();
  }

  paintTools() {
    const { doc } = this;
    const seg = (face, title, onclick, on = null) => el("button", {
      class: `mmc-bo-seg${on ? " on" : ""}`, title, "aria-label": title, onclick, ...(on === null ? {} : { "aria-pressed": String(on) }),
    }, [face]);
    const tool = (id, word, title) => seg(word, title, () => this.take(id), this.tool === id);
    const group = (...all) => el("div", { class: "mmc-bo-switch" }, all.filter(Boolean));
    this.percent = el("span", { class: "mmc-ds-percent", text: this.view ? `${Math.round(this.view.z * 100)}%` : "" });
    this.tools.replaceChildren(
      group(tool("select", t("Select"), t("Select and move (V)")), tool("hand", t("Hand"), t("Move the board (H, or hold Space)")),
        tool("note", t("Note"), t("Put a note for Stagehand (N)")),
        tool("area", t("Mark"), t("Mark a part of a picture and say something about it (A)"))),
      el("span", { class: "mmc-bn-gap" }),
      group(
        doc.teaches === "people" ? seg(t("+ Person"), t("Add a frame for somebody, or for several together"), (event) => this.addFrame(event.currentTarget)) : null,
        seg(t("Tidy up"), t("Tidy up: put everything in rows"), () => { this.bench.edit((held) => tidy(held)); this.fit(); }),
        seg(t("Captions"), t("Show the captions under the pictures"), () => {
          this.words = !this.words;
          try { localStorage.setItem(WORDS, this.words ? "1" : "0"); } catch { /* private window */ }
          this.render();
        }, this.words)),
      group(seg(icon("zoomOut", 14), t("Smaller"), () => this.zoom(1 / 1.3)), this.percent, seg(icon("zoomIn", 14), t("Larger"), () => this.zoom(1.3)),
        this.fitButton = seg(t("Fit"), "", () => this.fit([...this.bench.chosen].length && this.bench.chosen.size < doc.files.length ? [...this.bench.chosen] : null))));
    this.hint.textContent = {
      hand: t("Hand: drag anywhere to move the board. Esc when done."),
      note: t("Note: click a file, a frame or the table, and write what Stagehand should do."),
      area: t("Mark: drag over a part of a picture, and write what Stagehand should know about it."),
    }[this.tool] ?? t("Scroll with two fingers to move the board, pinch to zoom. With a mouse, the wheel zooms and Space with a drag moves.");
    this.select();
  }

  /** A key pressed on the bench while this is the view -> whether it was for it. */
  key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === " ") { if (event.target.matches?.("button")) return false; this.hold(true); return true; }
    const tool = { v: "select", h: "hand", n: "note", a: "area" }[event.key.toLowerCase()];
    if (tool) { this.take(tool); return true; }
    if (event.key.toLowerCase() === "f") { this.fitButton.click(); return true; }
    return false;
  }

  /** The space bar turns the pointer into a hand while it is down. */
  hold(on) { this.space = on; this.table.classList.toggle("hand", on); }

  // ---- the pointer ------------------------------------------------------------------------------------

  down(event) {
    if (!this.view || this.drag || event.target.closest(".mmc-ds-tools")) return;
    const pan = event.button === 1 || (event.button === 0 && (this.space || this.tool === "hand"));
    if ((!pan || this.tool === "hand") && event.target.closest("textarea, button")) return;
    if (!pan && event.button !== 0) return;
    // Taking the focus out of what is typed in is what keeps it.
    this.table.focus({ preventScroll: true });
    this.quiet();
    const at = this.at(event), start = { x: event.clientX, y: event.clientY };
    const find = (name) => event.target.closest(`[data-${name}]`)?.dataset[name];
    const file = byId(this.doc.files, find("file")), frame = byId(this.doc.frames, find("frame")), note = byId(this.doc.notes, find("note"));
    const more = event.shiftKey || event.ctrlKey || event.metaKey;
    const begin = (drag) => {
      this.drag = { ...drag, start, at, moved: false };
      this.table.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    if (pan) { begin({ kind: "pan", from: { ...this.view } }); this.table.classList.add("held"); return; }
    if (this.tool === "note") {
      event.preventDefault();
      this.take("select");
      this.startNote({ ...at, on: file ? { file: file.id } : frame ? { frame: frame.id } : null });
      return;
    }
    if (this.tool === "area") {
      if (file && file.kind !== "audio") begin({ kind: "area", file });
      return;
    }
    if (note) { begin({ kind: "note", note }); return; }
    if (find("size")) { begin(file ? { kind: "size", file } : { kind: "resize", frame }); return; }
    if (file) {
      const was = this.bench.chosen.has(file.id);
      if (more) this.bench.pick(file.id, { more: true }); else if (!was) this.bench.pick(file.id);
      if (this.bench.chosen.has(file.id)) begin({ kind: "files", file, was: was && !more, ids: [...this.bench.chosen] });
      return;
    }
    if (frame && event.target.closest("[data-head]")) { begin({ kind: "frame", frame }); return; }
    begin({ kind: "marquee", before: more ? [...this.bench.chosen] : [] });
  }

  move(event) {
    const { drag } = this;
    if (!drag) return;
    const px = event.clientX - drag.start.x, py = event.clientY - drag.start.y;
    if (!drag.moved && Math.hypot(px, py) < SLIP) return;
    drag.moved = true;
    if (drag.kind === "pan") { this.look(drag.from.x + px, drag.from.y + py, drag.from.z); return; }
    const { doc } = this, z = this.view.z, x = px / z, y = py / z, to = this.at(event);
    drag.by = { x, y };
    drag.to = to;
    if (drag.kind === "files") {
      for (const id of drag.ids) {
        const file = byId(doc.files, id), tile = this.rows.get(id);
        if (file && tile) { this.place(file, tile, drag.by); tile.root.classList.add("moving"); }
      }
      const at = placeOf(doc, drag.file), { w, h } = this.size(drag.file);
      const into = doc.teaches === "people" ? frameAt(doc, at.x + x + w / 2, at.y + y + h / 2)?.id : null;
      for (const [id, { root }] of this.frames) root.classList.toggle("into", id === into);
    } else if (drag.kind === "frame") {
      this.frames.get(drag.frame.id).root.style.translate = `${x}px ${y}px`;
      for (const file of doc.files) if (file.frame === drag.frame.id && this.rows.has(file.id)) this.place(file, this.rows.get(file.id), drag.by);
    } else if (drag.kind === "resize") {
      this.placeFrame({ ...drag.frame, w: Math.max(100, drag.frame.w + x), h: Math.max(100, drag.frame.h + y) }, this.frames.get(drag.frame.id));
    } else if (drag.kind === "size") {
      this.place(drag.file, this.rows.get(drag.file.id), undefined, this.sized(drag));
    } else if (drag.kind === "note") {
      Object.assign(this.notes.get(drag.note.id).root.style, { left: `${drag.note.x + x}px`, top: `${drag.note.y + y}px` });
      this.drawLines(doc.notes.filter((note) => this.notes.has(note.id)), { id: drag.note.id, ...drag.by });
    } else if (drag.kind === "area") {
      const tile = this.rows.get(drag.file.id);
      drag.shape?.remove();
      tile.areas.append(drag.shape = this.area(this.marked(drag), "waiting"));
    } else if (drag.kind === "marquee") {
      const box = this.table.getBoundingClientRect();
      const [left, top] = [Math.min(drag.start.x, event.clientX) - box.left, Math.min(drag.start.y, event.clientY) - box.top];
      Object.assign(this.box.style, { left: `${left}px`, top: `${top}px`, width: `${Math.abs(px)}px`, height: `${Math.abs(py)}px` });
      this.box.hidden = false;
      const [x0, x1] = [drag.at.x, to.x].sort((a, b) => a - b), [y0, y1] = [drag.at.y, to.y].sort((a, b) => a - b);
      drag.ids = doc.files.filter((file) => {
        const at = placeOf(doc, file), { w, h } = this.size(file);
        return at.x < x1 && at.y < y1 && at.x + w > x0 && at.y + h > y0;
      }).map((file) => file.id);
      const on = new Set([...drag.before, ...drag.ids]);
      for (const [id, { root }] of this.rows) root.classList.toggle("on", on.has(id));
    }
  }

  up() {
    const { drag, bench } = this;
    if (!drag) return;
    this.clear();
    const { by } = drag;
    if (!drag.moved) {
      // A press on one of several that did not become a drag means that one.
      if (drag.kind === "files" && drag.was) bench.pick(drag.file.id);
      if (drag.kind === "marquee" && !drag.before.length) bench.choose([]);
      return;
    }
    if (drag.kind === "marquee") bench.choose([...drag.before, ...drag.ids]);
    if (drag.kind === "files") bench.edit((doc) => dragFiles(doc, drag.ids, by.x, by.y, (file) => this.size(file)));
    if (drag.kind === "frame") bench.edit((doc) => dragFrame(doc, drag.frame.id, by.x, by.y));
    if (drag.kind === "resize") bench.edit((doc) => sizeFrame(doc, drag.frame.id, drag.frame.w + by.x, drag.frame.h + by.y));
    if (drag.kind === "size") bench.edit((doc) => sizeFile(doc, drag.file.id, this.sized(drag)));
    if (drag.kind === "note") bench.edit((doc) => { const note = byId(doc.notes, drag.note.id); note.x += by.x; note.y += by.y; });
    if (drag.kind === "area") {
      this.take("select");
      const area = this.marked(drag), at = placeOf(this.doc, drag.file), { w } = this.size(drag.file);
      if (area[2] < 0.01 || area[3] < 0.01) { this.render(); return; }
      this.startNote({ x: at.x + w + 24, y: at.y + area[1] * this.size(drag.file).h,
        on: { file: drag.file.id, area, ...(drag.file.kind === "video" ? { at: momentOf(drag.file) } : {}) } });
      return;
    }
    // What a clamp gave back is drawn as it now stands.
    if (drag.kind !== "marquee") this.render();
  }

  /** Let go without a change. */
  cancel() {
    if (!this.drag) return;
    const { kind, from } = this.drag;
    this.clear();
    if (kind === "pan") this.look(from.x, from.y, from.z); else this.render();
  }

  clear() {
    this.drag = null;
    this.box.hidden = true;
    this.table.classList.remove("held");
    for (const { root } of this.frames.values()) { root.classList.remove("into"); root.style.translate = ""; }
    for (const { root } of this.rows.values()) root.classList.remove("moving");
  }

  /** A file dragged by its corner: how wide its square becomes. */
  sized({ file, by }) {
    const { w, h } = this.size(file);
    return Math.min(4000, Math.max(80, file.w * Math.max((w + by.x) / w, (h + by.y) / h)));
  }

  /** The part of a picture between two places, in fractions of it. */
  marked({ file, at, to }) {
    const from = placeOf(this.doc, file), { w, h } = this.size(file);
    const part = (a, b, start, long) => [a, b].map((one) => Math.min(1, Math.max(0, (one - start) / long))).sort((one, other) => one - other);
    const [x0, x1] = part(at.x, to.x, from.x, w), [y0, y1] = part(at.y, to.y, from.y, h);
    return [x0, y0, x1 - x0, y1 - y0].map((side) => Math.round(side * 1e4) / 1e4);
  }

  /** An empty note where the pointer is, to type in. It is one of the set's
   *  once it says something. */
  startNote(fresh) {
    this.fresh = fresh;
    this.drawNotes();
    this.notes.get("").text.focus({ preventScroll: true });
  }

  // ---- a clip under the pointer plays ----------------------------------------------------------------------

  hover(event) {
    const id = event.target.closest("[data-file]")?.dataset.file;
    if (this.hovered === id) return;
    this.hovered = id;
    this.quiet();
    const file = byId(this.doc?.files ?? [], id);
    // A framed clip is not played: the player shows the whole picture.
    if (!file || file.kind !== "video" || this.drag || isFramed(file.crop) || this.bench.gone.has(id) || file.w * this.view.z < 90) return;
    this.waits = setTimeout(() => {
      const tile = this.rows.get(id);
      if (!tile) return;
      const start = file.trim?.start ?? 0, end = file.trim?.end ?? Infinity;
      const video = el("video", { muted: true, playsinline: true, loop: true, src: viewUrl(file.file) });
      video.muted = true;
      video.addEventListener("loadedmetadata", () => { video.currentTime = start; });
      video.addEventListener("timeupdate", () => { if (video.currentTime >= end || video.currentTime < start - 0.3) video.currentTime = start; });
      // Shown once there is something to see, so that the still does not blink.
      video.addEventListener("seeked", () => video.classList.add("on"), { once: true });
      tile.face.append(video);
      this.playing = { id, video };
      video.play().catch(() => {});
    }, 220);
  }

  quiet() {
    clearTimeout(this.waits);
    if (!this.playing) return;
    releaseVideo(this.playing.video);
    this.playing.video.remove();
    this.playing = null;
  }

  // ---- frames ------------------------------------------------------------------------------------------------------

  addFrame(anchor) {
    const { bench, doc } = this;
    const ticks = doc.subjects.map((subject) => ({ id: subject.id, name: subject.name, input: el("input", { type: "checkbox", onchange: () => { add.disabled = !ticks.some((one) => one.input.checked); } }) }));
    const add = el("button", { class: "mmc-add", type: "submit", text: t("Add"), disabled: true });
    const pop = el("form", { class: "mmc-pop mmc-ds-pop", onsubmit: (event) => {
      event.preventDefault();
      let id = null;
      const who = ticks.filter((one) => one.input.checked).map((one) => one.id);
      close();
      bench.edit((held) => { id = frameFor(held, who); });
      const frame = byId(bench.doc.frames, id ?? frameFor(structuredClone(bench.doc), who));
      if (frame) this.look(this.wide / 2 - (frame.x + frame.w / 2) * this.view.z, 80 - frame.y * this.view.z, this.view.z);
    } }, [
      el("p", { class: "mmc-ds-help", text: t("Who is in the files you put there?") }),
      ...ticks.map(({ name, input }) => el("label", { class: "mmc-ds-tick" }, [input, el("span", { text: name })])),
      el("button", { class: "mmc-ds-small", type: "button", onclick: () => { close(); subjectForm(bench, anchor, null); } }, [icon("plus", 12), el("span", { text: t("Somebody new") })]),
      ticks.length ? el("div", { class: "mmc-ds-popfoot" }, [add]) : null,
    ]);
    document.body.append(pop);
    placeNear(pop, anchor);
    const close = dismissable(pop);
  }

  frameForm(anchor, id) {
    const { bench } = this, frame = byId(bench.doc.frames, id);
    const name = el("input", { type: "text", value: frame.name, maxlength: "80", spellcheck: "false" });
    const pop = el("form", { class: "mmc-pop mmc-ds-pop", onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); }, onsubmit: (event) => {
      event.preventDefault();
      const said = name.value.trim();
      close();
      if (said) bench.edit((doc) => { byId(doc.frames, id).name = said; });
    } }, [
      el("label", { class: "mmc-ds-field" }, [el("span", { text: t("Name") }), name]),
      bench.doc.teaches === "people" ? el("button", { class: "mmc-ds-small", type: "button", title: t("Its files stay on the board and have no trigger word then."),
        onclick: () => { close(); bench.edit((doc) => removeFrame(doc, id)); } }, [icon("trash", 13), el("span", { text: t("Remove the frame") })]) : null,
      el("div", { class: "mmc-ds-popfoot" }, [el("button", { class: "mmc-add", type: "submit", text: t("Save") })]),
    ]);
    document.body.append(pop);
    placeNear(pop, anchor, { above: false });
    const close = dismissable(pop);
    name.focus();
  }
}
