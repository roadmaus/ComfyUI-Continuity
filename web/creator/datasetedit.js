// The Dataset bench's masking view: one picture as large as the room allows,
// and what training looks at in it. It takes the place of the list while it is
// open, with the other pictures of the list in a strip underneath.
//
// **A mask is painted in the source picture's own coordinates**, and only shown
// through the crop. A crop that is changed later cuts the mask with it, and the
// canvas here never has to be turned back (`creator/dataset_masks.py`).
//
// **Every stroke is a step of the set's own undo.** The canvas goes to the
// server when the hand lets go, which answers with a name, and that name is
// what the document holds. Undo puts the name before it back and the picture is
// drawn from that. Nothing waits for a Save, and leaving loses nothing.
//
// **No mask means the whole picture counts.** So the first thing added begins a
// mask of that thing alone, and the first thing taken away begins a white one
// with a hole in it.
//
// **A click is a job on ComfyUI's queue**, like all work on the GPU, and lands
// on the picture it was made on, whichever is open by then.

import { el, icon } from "./dom.js";
import { datasetMask, maskUrl, viewUrl } from "./api.js";
import { byId } from "./datasetdoc.js";
import { nameOf, thumb } from "./datasetlist.js";
import { run as runJob } from "./queue.js";
import { t } from "./i18n.js";

/** The longest side a mask is painted at. Training reads it at an eighth of the
 *  picture or less. */
const EDGE = 2048;
const CLOSEST = 12;
const LOOKS = { dim: () => t("Dimmed"), tint: () => t("Tinted"), mask: () => t("Mask"), none: () => t("Picture") };
const HANDS = { click: ["pointer", () => t("Click"), "C"], brush: ["pen", () => t("Brush"), "B"], eraser: ["eraser", () => t("Eraser"), "E"] };

const picture = (url) => new Promise((done, fail) => {
  const image = new Image();
  image.onload = () => done(image);
  image.onerror = () => fail(new Error(t("The picture could not be shown.")));
  image.src = url;
});

const canvas = (width, height) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });

/** How a source picture of `w` by `h` lies in its frame -> `{matrix, width,
 *  height}`, the matrix from source pixels to the frame's: the turn, then the
 *  mirror, then the window, as `creator/crop.py` has them. */
export function framing(w, h, crop) {
  const { x = 0, y = 0, w: cw = 1, h: ch = 1, turn = 0, mirror = "" } = crop ?? {};
  const [tw, th] = turn % 180 ? [h, w] : [w, h];
  // [a, b, c, d, e, f] as a canvas takes them.
  let [a, b, c, d, e, f] = { 90: [0, 1, -1, 0, tw, 0], 180: [-1, 0, 0, -1, tw, th], 270: [0, -1, 1, 0, 0, th] }[turn] ?? [1, 0, 0, 1, 0, 0];
  if (mirror.includes("h")) [a, c, e] = [-a, -c, tw - e];
  if (mirror.includes("v")) [b, d, f] = [-b, -d, th - f];
  return { matrix: [a, b, c, d, e - x * tw, f - y * th], width: cw * tw, height: ch * th };
}

export class EditView {
  constructor(bench) {
    this.bench = bench;
    this.at = null;        // the picture on the stage, see `open`
    this.hand = "click";
    this.adding = true;    // what a click does: add, or take away
    this.size = 60;        // the brush, in pixels of the screen
    this.look = "dim";
    this.words = "";       // what is looked for by its name
    this.zoom = 1;
    this.pan = [0, 0];
    this.tail = Promise.resolve();
    this.owing = 0;        // strokes that are not in the document yet
    this.finding = 0;      // clicks that are with the server
    this.screen = el("canvas", { class: "mmc-ds-canvas", "aria-label": t("The picture and its mask") });
    this.ring = el("i", { class: "mmc-ds-ring", hidden: true });
    this.stage = el("div", {
      class: "mmc-ds-stage",
      onpointerdown: (event) => this.press(event), onpointermove: (event) => this.hover(event),
      onpointerleave: () => { this.ring.hidden = true; },
      ondblclick: (event) => event.preventDefault(),
    }, [this.screen, this.ring]);
    this.stage.addEventListener("wheel", (event) => this.wheel(event), { passive: false });
    this.film = el("div", { class: "mmc-ds-film", role: "listbox", "aria-label": t("The pictures of the list") });
    this.panel = el("aside", { class: "mmc-ds-panel", "aria-label": t("Mask") });
    this.covers = el("p", { class: "mmc-ds-help", role: "status" });
    this.root = el("div", { class: "mmc-ds-desk" }, [el("div", { class: "mmc-ds-main" }, [this.stage, this.film]), this.panel]);
    if (globalThis.ResizeObserver) new ResizeObserver(() => this.paint()).observe(this.stage);
  }

  // ---- the picture -------------------------------------------------------------

  get file() { return byId(this.bench.doc?.files ?? [], this.bench.editing); }

  render() {
    const { file } = this;
    if (!file) return;
    if (this.at?.id !== file.id || this.at.path !== file.file || this.at.doc !== this.bench.doc) this.open(file);
    else {
      // Undone, or changed in some other way than by the hand on this canvas.
      if (!this.owing && this.at.image && file.mask !== this.at.mask) this.reload(this.at, file.mask);
      if (JSON.stringify(file.crop) !== this.at.crop) { this.at.crop = JSON.stringify(file.crop); this.fit(); }
    }
    this.paintPanel();
    this.paintFilm();
    this.paint();
  }

  async open(file) {
    const at = this.at = { id: file.id, path: file.file, doc: this.bench.doc, crop: JSON.stringify(file.crop), mask: undefined, image: null, sheet: null, has: false, error: null, loaded: null };
    this.fit();
    try {
      const image = await picture(viewUrl(file.file));
      const scale = Math.min(1, EDGE / Math.max(image.naturalWidth, image.naturalHeight));
      Object.assign(at, { image, w: image.naturalWidth, h: image.naturalHeight, sheet: canvas(image.naturalWidth * scale, image.naturalHeight * scale) });
      await this.reload(at, byId(at.doc.files, at.id)?.mask ?? null);
    } catch (error) {
      at.error = error.message;
    }
    if (this.at === at && this.bench.editing === at.id) this.render();
  }

  /** Draw the mask of a name on the canvas, or none. Nothing is painted until it
   *  is there: a stroke on the empty canvas would be kept without the rest. */
  reload(at, name) {
    const loading = at.loaded = this.fetch(at, name).finally(() => { if (at.loaded === loading) at.loaded = null; });
    return loading;
  }

  async fetch(at, name) {
    at.mask = name;
    let image = null;
    try {
      if (name) image = await picture(maskUrl(at.doc.id, name));
      at.error = null;
    } catch {
      at.error = t("The mask is no longer in the set's folder. Make a new one, or clear it.");
    }
    // Another name may have been asked for since.
    if (at.mask !== name) return;
    const ctx = at.sheet.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, at.sheet.width, at.sheet.height);
    if (image) ctx.drawImage(image, 0, 0, at.sheet.width, at.sheet.height);
    at.has = Boolean(image);
    if (this.at === at) { this.paint(); this.count(); }
  }

  fit() { this.zoom = 1; this.pan = [0, 0]; }

  /** Source pixels to the stage's, and the frame's: a DOMMatrix each. */
  lens() {
    const { at, stage } = this;
    const { matrix, width, height } = framing(at.w, at.h, this.file?.crop);
    const [sw, sh] = [stage.clientWidth, stage.clientHeight];
    const scale = Math.min((sw - 24) / width, (sh - 24) / height) * this.zoom;
    const frame = new DOMMatrix([scale, 0, 0, scale, (sw - width * scale) / 2 + this.pan[0], (sh - height * scale) / 2 + this.pan[1]]);
    return { frame, source: frame.multiply(new DOMMatrix(matrix)), width, height, scale };
  }

  /** On the next frame, once, however often it is asked for. */
  paint() {
    this.due ??= requestAnimationFrame(() => { this.due = null; this.draw(); });
  }

  draw() {
    const { at, screen, stage } = this;
    const dense = globalThis.devicePixelRatio || 1;
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    if (!w || !h) return;
    if (screen.width !== Math.round(w * dense) || screen.height !== Math.round(h * dense)) Object.assign(screen, { width: Math.round(w * dense), height: Math.round(h * dense) });
    const ctx = screen.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, screen.width, screen.height);
    if (!at?.image) return;
    const { frame, source, width, height } = this.lens();
    const base = new DOMMatrix([dense, 0, 0, dense, 0, 0]);
    const window = (on) => { on.setTransform(base.multiply(frame)); on.beginPath(); on.rect(0, 0, width, height); };
    const lay = (on, what) => { on.setTransform(base.multiply(source)); on.drawImage(what, 0, 0, at.w, at.h); };
    ctx.save();
    window(ctx);
    ctx.clip();
    ctx.imageSmoothingQuality = "high";
    if (this.look === "mask") {
      ctx.fillStyle = at.has ? "#000" : "#fff";
      ctx.fill();
      if (at.has) lay(ctx, at.sheet);
    } else {
      lay(ctx, at.image);
      if (at.has && this.look !== "none") {
        this.layer ??= canvas(1, 1);
        Object.assign(this.layer, { width: screen.width, height: screen.height });
        const over = this.layer.getContext("2d");
        window(over);
        over.fillStyle = this.look === "dim" ? "rgba(0,0,0,.76)" : "rgba(80,170,255,.5)";
        over.fill();
        over.globalCompositeOperation = this.look === "dim" ? "destination-out" : "destination-in";
        lay(over, at.sheet);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(this.layer, 0, 0);
      }
    }
    ctx.restore();
  }

  /** Say how much of the picture counts, as it is framed. */
  count() {
    const { at } = this;
    if (at?.error) { this.covers.textContent = at.error; return; }
    if (this.finding) { this.covers.textContent = t("Looking for its outline"); return; }
    if (!at?.image) { this.covers.textContent = t("Reading the picture…"); return; }
    if (!at.has) { this.covers.textContent = t("No mask: the whole picture counts."); return; }
    const { matrix, width, height } = framing(at.w, at.h, this.file?.crop);
    const small = canvas(96, 96), ctx = small.getContext("2d", { willReadFrequently: true });
    ctx.setTransform(new DOMMatrix([96 / width, 0, 0, 96 / height, 0, 0]).multiply(new DOMMatrix(matrix)));
    ctx.drawImage(at.sheet, 0, 0, at.w, at.h);
    const { data } = ctx.getImageData(0, 0, 96, 96);
    let sum = 0;
    for (let n = 3; n < data.length; n += 4) sum += data[n];
    this.covers.textContent = t("{n} % of the picture counts.", { n: Math.round((sum / 255 / 96 / 96) * 100) });
  }

  // ---- changing the mask --------------------------------------------------------

  /** Change a picture's canvas and send it: `change(ctx, sheet)` draws. `whole`
   *  is whether it takes away, and so begins from white where there is no mask. */
  alter(at, change, { whole = false, send = true } = {}) {
    if (!at?.sheet || at.loaded) return;
    const ctx = at.sheet.getContext("2d");
    const plain = () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "source-over"; };
    plain();
    if (!at.has) {
      ctx.clearRect(0, 0, at.sheet.width, at.sheet.height);
      if (whole) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, at.sheet.width, at.sheet.height); }
      at.has = true;
    }
    at.error = null;
    change(ctx, at.sheet);
    plain();
    if (send) this.send(at);
    if (this.at === at) this.paint();
  }

  /** Keep the canvas as it is now, after whatever was sent before it. */
  send(at) {
    const { bench } = this;
    const stroke = at.stroke = {};
    this.owing += 1;
    // Taken now: the next stroke may be on it before this one's turn comes.
    const drawn = new Promise((done) => at.sheet.toBlob(done, "image/png"));
    this.tail = this.tail.then(async () => {
      const { mask } = await datasetMask(at.doc.id, at.path, await drawn);
      if (at.stroke === stroke) at.has = mask !== null;
      at.mask = mask;
      if (bench.doc === at.doc) bench.setMask([at.id], mask);
    }).catch((error) => {
      at.mask = undefined;  // so that what is shown is what was kept
      if (bench.doc === at.doc) bench.complain(t("The mask was not kept: {why}", { why: error.message }));
    }).finally(() => {
      this.owing -= 1;
      if (this.at === at && bench.editing === at.id && bench.doc === at.doc) { this.render(); this.count(); }
    });
    if (this.at === at) this.count();
  }

  /** Once everything the hand did is in the document. */
  async settled() {
    while (this.owing) await this.tail;
  }

  /** Find what is at a point of the framed picture, what words name in it, or
   *  the main subject. */
  async find(point, adding, words = "") {
    const { at, bench } = this;
    if (!at?.image) return;
    const crop = this.file.crop;
    this.finding += 1;
    this.paintPanel();
    this.count();
    try {
      await bench.save();
      if (bench.unsaved) return;
      const { path } = await runJob("/continuity/dataset/matte", { id: at.doc.id, file: at.id, points: point ? [point] : [], words });
      const found = await picture(viewUrl(path));
      if (bench.doc !== at.doc || !byId(at.doc.files, at.id)) return;
      while (at.loaded) await at.loaded;
      const { matrix, width, height } = framing(at.w, at.h, crop);
      this.alter(at, (ctx, sheet) => {
        ctx.setTransform(new DOMMatrix([sheet.width / at.w, 0, 0, sheet.height / at.h, 0, 0]).multiply(new DOMMatrix(matrix).inverse()));
        ctx.globalCompositeOperation = adding ? "source-over" : "destination-out";
        ctx.drawImage(found, 0, 0, width, height);
      }, { whole: !adding });
    } catch (error) {
      if (!error.cancelled && bench.doc === at.doc) bench.complain(error.message);
    } finally {
      this.finding -= 1;
      if (bench.editing) { this.paintPanel(); this.count(); }
    }
  }

  clear() {
    const { at, bench } = this;
    if (!at || !this.file) return;
    this.settled().then(() => { if (bench.doc === at.doc) bench.setMask([at.id], null); });
  }

  invert() {
    this.alter(this.at, (ctx, sheet) => {
      ctx.globalCompositeOperation = "source-out";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, sheet.width, sheet.height);
    });
  }

  /** Make the mask larger or smaller by about a hundredth of the picture: the
   *  same shape drawn in a ring around itself, or the outside of it. */
  grow(by) {
    this.alter(this.at, (ctx, sheet) => {
      const reach = Math.max(1, Math.max(sheet.width, sheet.height) * 0.006);
      const copy = canvas(sheet.width, sheet.height), on = copy.getContext("2d");
      const turnOver = (target) => {
        target.globalCompositeOperation = "source-out";
        target.fillStyle = "#fff";
        target.fillRect(0, 0, sheet.width, sheet.height);
        target.globalCompositeOperation = "source-over";
      };
      on.drawImage(sheet, 0, 0);
      if (by < 0) { turnOver(on); turnOver(ctx); }
      for (let n = 0; n < 16; n += 1) ctx.drawImage(copy, Math.cos(n * Math.PI / 8) * reach, Math.sin(n * Math.PI / 8) * reach);
      if (by < 0) turnOver(ctx);
    });
  }

  // ---- the hand -------------------------------------------------------------------

  /** Where an event is, on the stage. */
  spot(event) {
    const box = this.stage.getBoundingClientRect();
    return new DOMPoint(event.clientX - box.left, event.clientY - box.top);
  }

  press(event) {
    const { at } = this;
    if (!at?.image || at.loaded || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    this.stage.setPointerCapture(event.pointerId);
    const from = this.spot(event);
    if (event.button === 1 || this.hand === "click") this.clicked(event, from);
    else this.stroke(at, from);
  }

  /** Follow the pointer until it is let go. */
  follow(move, end = () => {}) {
    const { stage } = this;
    const stop = (event) => {
      stage.removeEventListener("pointermove", move);
      for (const name of ["pointerup", "pointercancel"]) stage.removeEventListener(name, stop);
      end(event);
    };
    stage.addEventListener("pointermove", move);
    for (const name of ["pointerup", "pointercancel"]) stage.addEventListener(name, stop);
  }

  /** A press that stays where it is asks for what is there; one that moves
   *  moves the picture. */
  clicked(event, from) {
    const adding = event.altKey ? !this.adding : this.adding;
    const start = [...this.pan], asks = event.button === 0;
    let moved = false;
    this.follow((next) => {
      const now = this.spot(next);
      if (!moved && Math.hypot(now.x - from.x, now.y - from.y) < 5) return;
      moved = true;
      this.pan = [start[0] + now.x - from.x, start[1] + now.y - from.y];
      this.paint();
    }, (last) => {
      if (moved || !asks || last.type !== "pointerup") return;
      const { frame, width, height } = this.lens();
      const point = frame.inverse().transformPoint(from);
      if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return;
      this.find({ x: point.x / width, y: point.y / height }, adding);
    });
  }

  stroke(at, from) {
    const taking = this.hand === "eraser";
    const { source, scale } = this.lens();
    const back = source.inverse();
    let last = back.transformPoint(from);
    const line = (to, send) => this.alter(at, (ctx, sheet) => {
      ctx.setTransform(sheet.width / at.w, 0, 0, sheet.height / at.h, 0, 0);
      ctx.globalCompositeOperation = taking ? "destination-out" : "source-over";
      Object.assign(ctx, { lineCap: "round", lineJoin: "round", lineWidth: this.size / scale, strokeStyle: "#fff" });
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      last = to;
    }, { whole: taking, send });
    line(last, false);
    this.follow((next) => {
      // Every place it was between two frames, or a quick curve has corners.
      const between = next.getCoalescedEvents?.() ?? [];
      for (const one of between.length ? between : [next]) line(back.transformPoint(this.spot(one)), false);
    }, () => line(last, true));
  }

  hover(event) {
    const { x, y } = this.spot(event);
    this.ring.hidden = this.hand === "click";
    Object.assign(this.ring.style, { width: `${this.size}px`, height: `${this.size}px`, left: `${x - this.size / 2}px`, top: `${y - this.size / 2}px` });
  }

  /** A pinch or a wheel with Ctrl comes closer, any other wheel moves. */
  wheel(event) {
    event.preventDefault();
    if (!this.at?.image) return;
    if (event.ctrlKey || event.metaKey) this.closer(Math.exp(-event.deltaY * 0.008), this.spot(event));
    else if (this.zoom > 1) { this.pan = [this.pan[0] - event.deltaX, this.pan[1] - event.deltaY]; this.paint(); }
  }

  closer(by, about = null) {
    const { clientWidth: w, clientHeight: h } = this.stage;
    const next = Math.min(CLOSEST, Math.max(1, this.zoom * by)), ratio = next / this.zoom;
    const [x, y] = about ? [about.x - w / 2, about.y - h / 2] : [0, 0];
    this.pan = next === 1 ? [0, 0] : [x - (x - this.pan[0]) * ratio, y - (y - this.pan[1]) * ratio];
    this.zoom = next;
    this.paint();
  }

  resize(size) {
    this.size = Math.min(400, Math.max(4, Math.round(size)));
    const slider = this.panel.querySelector("[data-size]");
    if (slider) slider.value = String(this.size);
    Object.assign(this.ring.style, { width: `${this.size}px`, height: `${this.size}px` });
  }

  /** The bench's keys while this is open -> whether it was one. */
  key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const held = Object.entries(HANDS).find(([, [, , key]]) => key.toLowerCase() === event.key.toLowerCase());
    if (held) this.take(held[0]);
    else if (event.key === "[") this.resize(this.size / 1.2);
    else if (event.key === "]") this.resize(this.size * 1.2 + 1);
    else if (event.key === "ArrowLeft") this.next(-1);
    else if (event.key === "ArrowRight") this.next(1);
    else if (event.key === "+" || event.key === "=") this.closer(1.4);
    else if (event.key === "-") this.closer(1 / 1.4);
    else if (event.key === "0") { this.fit(); this.paint(); }
    else return false;
    return true;
  }

  take(hand) {
    this.hand = hand;
    this.ring.hidden = true;
    this.paintPanel();
  }

  // ---- around it --------------------------------------------------------------------

  /** The pictures of the list, as it is filtered, and always the one that is open. */
  pictures() {
    const rows = this.bench.visible().filter((file) => file.kind === "image" && !this.bench.gone.has(file.id));
    return rows.includes(this.file) ? rows : [this.file, ...rows];
  }

  next(by) {
    const rows = this.pictures();
    const file = rows[rows.indexOf(this.file) + by];
    if (file) this.bench.openMask(file.id);
  }

  paintFilm() {
    const rows = this.pictures();
    const drawn = JSON.stringify([this.bench.doc.id, rows.map((file) => [file.id, file.file, file.crop])]);
    if (this.filmOf !== drawn) {
      this.filmOf = drawn;
      this.film.replaceChildren(...rows.map((file) => el("button", {
        class: "mmc-ds-shot", role: "option", "data-file": file.id, title: nameOf(file), "aria-label": nameOf(file),
        onclick: () => this.bench.openMask(file.id),
      }, [thumb(file, false)])));
    }
    for (const button of this.film.children) {
      const file = byId(this.bench.doc.files, button.dataset.file), here = file.id === this.bench.editing;
      button.classList.toggle("masked", Boolean(file.mask));
      if (here && button.getAttribute("aria-selected") !== "true") button.scrollIntoView({ block: "nearest", inline: "nearest" });
      button.setAttribute("aria-selected", String(here));
    }
  }

  paintPanel() {
    const { bench, file, at } = this;
    if (!file) return;
    const rows = this.pictures(), place = rows.indexOf(file);
    const ready = Boolean(at?.sheet), busy = this.finding > 0;
    const seg = (label, options, now, pick) => el("div", { class: "mmc-ds-models", role: "group", "aria-label": label }, options.map(([id, name, title, glyph]) =>
      el("button", { class: "mmc-ds-model", "aria-pressed": String(id === now), title: title ?? null, onclick: () => pick(id) },
        glyph ? [icon(glyph, 13), el("span", { text: name })] : [el("span", { text: name })])));
    const act = (label, title, onclick, disabled = false, glyph = null) => el("button", { class: "mmc-ds-small", title, disabled, onclick },
      [glyph ? icon(glyph, 13) : null, el("span", { text: label })].filter(Boolean));
    const held = document.activeElement;
    const focused = this.panel.contains(held) ? [...this.panel.querySelectorAll("button, input")].indexOf(held) : -1;
    this.panel.replaceChildren(
      el("div", { class: "mmc-ds-fileline" }, [el("span", { class: "mmc-ds-file", text: nameOf(file), title: file.file }),
        el("button", { class: "mmc-add", text: t("Done"), title: t("Back to the set (Esc)"), onclick: () => bench.leaveEdit() })]),
      el("div", { class: "mmc-ds-doing" }, [
        act(t("Previous"), t("The picture before (←)"), () => this.next(-1), place <= 0),
        act(t("Next"), t("The next picture (→)"), () => this.next(1), place >= rows.length - 1),
        act(t("Crop"), t("Choose the part of the picture to train on"), () => bench.panel.crop(file), false, "crop"),
      ]),
      el("section", { class: "mmc-ds-part" }, [el("h3", { text: t("What training looks at") }), this.covers,
        el("div", { class: "mmc-ds-doing" }, [
          act(t("Main subject"), t("Finds who or what the picture is of, and adds it to the mask"), () => this.find(null, true), !ready || busy, "wand"),
          act(t("Clear"), t("Takes the mask off: the whole picture counts"), () => this.clear(), !file.mask),
        ]),
        el("div", { class: "mmc-ds-byword" }, [
          el("input", { type: "text", value: this.words, maxlength: "300", spellcheck: "false", placeholder: t("Or name it: hair, dress"), "aria-label": t("What to look for"),
            oninput: (event) => { this.words = event.target.value; for (const button of this.panel.querySelectorAll("[data-words]")) button.disabled = !ready || busy || !this.words.trim(); },
            onkeydown: (event) => { if (event.key !== "Escape") event.stopPropagation(); if (event.key === "Enter" && this.words.trim() && ready && !busy) this.find(null, true, this.words); } }),
          ...[[t("Add"), true], [t("Take away"), false]].map(([label, adding]) => el("button", { class: "mmc-ds-small", "data-words": "", text: label,
            disabled: !ready || busy || !this.words.trim(), onclick: () => this.find(null, adding, this.words) })),
        ])]),
      el("section", { class: "mmc-ds-part" }, [el("h3", { text: t("By hand") }),
        seg(t("What the pointer does"), Object.entries(HANDS).map(([id, [glyph, name, key]]) => [id, name(), t("{name} ({key})", { name: name(), key }), glyph]), this.hand, (id) => this.take(id)),
        this.hand === "click"
          ? seg(t("What a click does"), [["add", t("Add")], ["take", t("Take away")]], this.adding ? "add" : "take", (id) => { this.adding = id === "add"; this.paintPanel(); })
          : el("label", { class: "mmc-ds-scrub" }, [el("span", { text: t("Size") }), el("input", { type: "range", min: "4", max: "400", step: "1", value: String(this.size), "data-size": "1",
            title: t("Smaller and larger with [ and ]"), oninput: (event) => this.resize(Number(event.target.value)) })]),
        el("p", { class: "mmc-ds-help", text: this.hand === "click"
          ? this.adding ? t("Click a thing in the picture to add it. Alt-click takes it away.") : t("Click a thing in the picture to take it away. Alt-click adds it.")
          : t("Pinch, or Ctrl and the wheel, to come closer.") }),
        el("div", { class: "mmc-ds-doing" }, [
          act(t("Grow"), t("Makes the mask a little larger all round"), () => this.grow(1), !at?.has),
          act(t("Shrink"), t("Makes the mask a little smaller all round"), () => this.grow(-1), !at?.has),
          act(t("Invert"), t("What counted does not, and the other way round"), () => this.invert(), !at?.has),
        ])]),
      el("section", { class: "mmc-ds-part" }, [el("h3", { text: t("Show") }),
        seg(t("Show"), Object.entries(LOOKS).map(([id, name]) => [id, name()]), this.look, (id) => { this.look = id; this.paintPanel(); this.paint(); })]),
      el("p", { class: "mmc-ds-help", text: t("The rest of the picture still counts a little: a tenth, unless you set the trainer otherwise. A caption should only tell of what counts.") }),
    );
    if (focused >= 0) this.panel.querySelectorAll("button, input")[focused]?.focus();
    this.count();
  }
}
