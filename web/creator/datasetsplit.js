// Splitting one picture into several, or one clip: the two windows for it, and
// how the panels of a contact sheet are found.
//
// **Nothing is cut on the disk.** A panel is the same file with another crop and
// a piece of a clip the same file with another trim, so both can be changed
// afterwards like any other, and a mask of the sheet is there on every panel.
//
// **The one that was split is left out, not removed**, unless it is to train as
// well. Its caption is of the whole and would be wrong on a part, so the parts
// begin without one.
//
// **Finding panels needs no model.** What lies between them is a band of one
// colour from one side to the other, or a line where the whole row changes at
// once. The sheet is cut at those, and each part again, until none is left: a
// collage of unequal rows comes apart as well as a grid.

import { drawFrame, el, icon, mountOverlay } from "./dom.js";
import { viewUrl } from "./api.js";
import { framing } from "./datasetedit.js";
import { run as runJob } from "./queue.js";
import { formatTime } from "./trim.js";
import { t } from "./i18n.js";

/** The longest side a sheet is searched at, and shown at. */
const SEARCHED = 1000, SHOWN = 1800;
/** How far a pixel may be from the colour of the band it lies in. JPEG leaves
 *  this much around the edge of a panel. */
const NEAR = 20;
/** The smallest panel, as a share of the part it is cut from, and of the sheet. */
const SMALLEST = 0.08, LEAST = 0.03;
/** How large a share of a row has to change for a line with no band. */
const CHANGED = 0.72, CHANGE = 36;
/** More of those than this are stripes in a picture and no sheet. */
const LINES = 7;
const DEEPEST = 5, MOST = 60;
/** How many seconds of a stretch H3 trains on: 17n + 5 frames at 24 a second and
 *  at most 124 (`creator/dataset_export.py`). Null where it is too short. */
export function trainedOf(seconds) {
  const frames = Math.min(124, Math.floor(seconds * 24 + 0.01));
  return frames < 5 ? null : (Math.floor((frames - 5) / 17) * 17 + 5) / 24;
}

/** The shortest piece of a clip, in seconds. */
export const SHORTEST = 0.25;

/** The panels of a sheet, from its pixels (RGBA) -> `[{x, y, w, h}]` in
 *  fractions of it, as they are read. One panel is a picture that is no sheet. */
export function panelsIn(data, w, h) {
  const at = (x, y, c) => data[(y * w + x) * 4 + c];
  /** The colour of a line across a part, or null where it has more than one. */
  const plain = (box, along, n, tone) => {
    const [from, to] = along === "y" ? [box.x, box.x + box.w] : [box.y, box.y + box.h];
    const pixel = (m, c) => (along === "y" ? at(m, n, c) : at(n, m, c));
    const first = tone ?? [0, 1, 2].map((c) => pixel(from + ((to - from) >> 1), c));
    let off = 0;
    for (let m = from; m < to; m += 1) if ([0, 1, 2].some((c) => Math.abs(pixel(m, c) - first[c]) > NEAR)) off += 1;
    // A speck of dust is no panel.
    return off <= (to - from) * 0.01 ? first : null;
  };
  /** The bands across a part: `[from, to, colour]`, the end not in it. */
  const bands = (box, along, tone) => {
    const [from, to] = along === "y" ? [box.y, box.y + box.h] : [box.x, box.x + box.w];
    const out = [];
    let open = null;
    for (let n = from; n <= to; n += 1) {
      const colour = n < to ? plain(box, along, n, open?.[2] ?? tone) : null;
      if (colour && open) open[1] = n + 1;
      else if (colour) out.push(open = [n, n + 1, colour]);
      else open = null;
    }
    return out;
  };
  /** The lines where nearly all of a row changes at once. */
  const edges = (box, along) => {
    const [from, to] = along === "y" ? [box.y, box.y + box.h] : [box.x, box.x + box.w];
    const [low, high] = along === "y" ? [box.x, box.x + box.w] : [box.y, box.y + box.h];
    const out = [];
    for (let n = from + 1; n < to; n += 1) {
      let changed = 0;
      for (let m = low; m < high; m += 1) {
        const [a, b] = along === "y" ? [[m, n - 1], [m, n]] : [[n - 1, m], [n, m]];
        if ([0, 1, 2].some((c) => Math.abs(at(...a, c) - at(...b, c)) > CHANGE)) changed += 1;
      }
      if (changed > (high - low) * CHANGED) out.push([n, n, null]);
    }
    return out.length > LINES ? [] : out;
  };
  /** A part cut at its bands along one way -> the parts between them. */
  const parts = (box, along, cutsHere) => {
    const [from, size] = along === "y" ? [box.y, box.h] : [box.x, box.w];
    const out = [];
    let start = from;
    for (const [a, b] of [...cutsHere, [from + size, from + size]]) {
      if (a - start >= size * SMALLEST) out.push(along === "y" ? { ...box, y: start, h: a - start } : { ...box, x: start, w: a - start });
      start = b;
    }
    return out;
  };
  const cut = (box, tone, depth) => {
    if (depth < DEEPEST) {
      for (const find of [bands, edges]) {
        const ways = ["y", "x"].map((along) => ({ along, cuts: find(box, along, tone) }))
          .map((way) => ({ ...way, parts: way.cuts.length ? parts(box, way.along, way.cuts) : [] }));
        // The way that gives more. With one part, only a border came off.
        const best = ways.sort((a, b) => b.parts.length - a.parts.length)[0];
        const [only] = best.parts;
        const smaller = best.parts.length === 1 && (only.w < box.w || only.h < box.h);
        if (best.parts.length > 1 || (smaller && find === bands)) {
          const colour = tone ?? best.cuts.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))[2];
          return best.parts.flatMap((part) => cut(part, colour, depth + 1));
        }
      }
    }
    return [box];
  };
  const found = cut({ x: 0, y: 0, w, h }, null, 0).filter((box) => box.w >= w * LEAST && box.h >= h * LEAST);
  return (found.length > MOST ? [{ x: 0, y: 0, w, h }] : found).map((box) => ({ x: box.x / w, y: box.y / h, w: box.w / w, h: box.h / h }));
}

/** An even grid of panels. */
export const evenly = (across, down) => Array.from({ length: across * down }, (_, n) => ({
  x: (n % across) / across, y: Math.floor(n / across) / down, w: 1 / across, h: 1 / down }));

const round = (value) => Math.round(value * 10000) / 10000;

/** A part of a framed picture as a crop of its source: the turn and the mirror
 *  stay, and the window is in the picture after them. */
export function within(crop, part) {
  const { x = 0, y = 0, w = 1, h = 1, ...rest } = crop ?? {};
  const left = round(x + part.x * w), top = round(y + part.y * h);
  return { ...rest, x: left, y: top, w: round(Math.min(1 - left, part.w * w)), h: round(Math.min(1 - top, part.h * h)) };
}

/** Where a clip is cut -> its pieces, between `start` and `end`. */
export function piecesOf(marks, start, end) {
  const at = [start, ...marks.filter((mark) => mark > start && mark < end).sort((a, b) => a - b), end];
  return at.slice(1).map((to, n) => ({ start: at[n], end: to }));
}

/** What both windows have: a head, a foot with the count, and what becomes of
 *  the one that is split. */
class Splitter {
  constructor(options, resolve) {
    Object.assign(this, options);
    this.resolve = resolve;
    this.off = new Set();   // panels or pieces that are not wanted
    this.count = el("span", { class: "mmc-ds-help", role: "status" });
    this.keep = el("input", { type: "checkbox" });
    this.use = el("button", { class: "mmc-add", onclick: () => this.done() });
  }

  mount(name, body, tools) {
    this.overlay = el("div", { class: "mmc-overlay" }, [el("div", { class: "mmc-ds-split", role: "dialog", "aria-label": name }, [
      el("div", { class: "mmc-ds-splithead" }, [el("b", { text: name }), el("span", { class: "mmc-ds-file", text: this.path.split("/").pop() }),
        el("button", { class: "mmc-close", text: "✕", title: t("Cancel"), onclick: () => this.close(null) })]),
      ...body.filter(Boolean),
      el("div", { class: "mmc-ds-doing" }, tools), this.count,
      el("div", { class: "mmc-ds-splitfoot" }, [
        el("label", { class: "mmc-ds-tick", title: t("Otherwise it is left out: it stays in the set, but does not train") },
          [this.keep, el("span", { text: t("Train on the whole one too") })]),
        el("button", { class: "mmc-ghost", text: t("Cancel"), onclick: () => this.close(null) }), this.use]),
    ])]);
    this.unmount = mountOverlay(this.overlay, () => this.close(null));
    document.addEventListener("keydown", this.keys = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches?.("input:not([type=checkbox])") || !this.key?.(event)) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  tally(n, text) {
    this.count.textContent = this.problem ?? text;
    this.use.textContent = t("Add {n} files", { n });
    this.use.disabled = n < 1;
  }

  done() { this.close({ parts: this.parts(), keep: this.keep.checked }); }

  close(answer) {
    if (!this.unmount) return;
    document.removeEventListener("keydown", this.keys, true);
    this.leave?.();
    this.unmount();
    this.unmount = null;
    this.resolve(answer);
  }
}

/** Ask for the panels of a picture -> `{parts: [{crop}], keep}`, or null. */
export const openSplit = (options) => new Promise((resolve) => new Sheet(options, resolve).open());

class Sheet extends Splitter {
  open() {
    this.panels = [];
    this.canvas = el("canvas", {});
    this.over = el("div", { class: "mmc-ds-panes" });
    const number = (label) => el("input", { type: "number", min: "1", max: "12", value: "2", "aria-label": label, title: label });
    const across = number(t("Columns")), down = number(t("Rows"));
    const grid = () => this.lay(evenly(...[across, down].map((one) => Math.min(12, Math.max(1, Math.round(Number(one.value)) || 1)))));
    for (const one of [across, down]) one.addEventListener("input", grid);
    this.mount(t("Split the picture"), [el("div", { class: "mmc-ds-sheet" }, [el("div", { class: "mmc-ds-sheetin" }, [this.canvas, this.over])])], [
      el("button", { class: "mmc-ds-small", onclick: () => this.find(), title: t("Looks for the lines between the panels") },
        [icon("wand", 13), el("span", { text: t("Find the panels") })]),
      el("span", { class: "mmc-ds-gridof" }, [across, el("span", { text: "×" }), down,
        el("button", { class: "mmc-ds-small", text: t("Even grid"), onclick: grid })]),
      el("span", { class: "mmc-ds-help", text: t("Click a panel to leave it out. Drag an edge to move it.") }),
    ]);
    this.paint();
    const image = new Image();
    image.onload = () => { if (this.unmount) { this.draw(image); this.find(); } };
    image.onerror = () => { this.problem = t("The picture could not be shown."); this.paint(); };
    image.src = viewUrl(this.path);
  }

  draw(image) {
    const { naturalWidth: w, naturalHeight: h } = image, { matrix, width, height } = framing(w, h, this.crop);
    const scale = Math.min(1, SHOWN / Math.max(width, height));
    Object.assign(this.canvas, { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(new DOMMatrix([this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0]).multiply(new DOMMatrix(matrix)));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0);
  }

  find() {
    const { canvas } = this;
    if (!canvas.width) return;
    const scale = Math.min(1, SEARCHED / Math.max(canvas.width, canvas.height));
    const small = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(canvas.width * scale)), height: Math.max(1, Math.round(canvas.height * scale)) });
    const ctx = small.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, small.width, small.height);
    this.lay(panelsIn(ctx.getImageData(0, 0, small.width, small.height).data, small.width, small.height), true);
  }

  lay(panels, found = false) {
    this.panels = panels;
    this.off.clear();
    this.alone = found && panels.length === 1;
    this.paint();
  }

  parts() { return this.panels.filter((panel) => !this.off.has(panel)).map((panel) => ({ crop: within(this.crop, panel) })); }

  paint() {
    this.over.replaceChildren(...this.panels.map((panel, n) => {
      const node = el("button", {
        class: `mmc-ds-pane${this.off.has(panel) ? " off" : ""}`, "aria-pressed": String(!this.off.has(panel)), "aria-label": t("Panel {n}", { n: n + 1 }),
        style: { left: `${panel.x * 100}%`, top: `${panel.y * 100}%`, width: `${panel.w * 100}%`, height: `${panel.h * 100}%` },
        onclick: () => { if (this.moved) { this.moved = false; return; } if (this.off.has(panel)) this.off.delete(panel); else this.off.add(panel); this.paint(); this.over.children[n]?.focus(); },
      }, [el("b", { text: String(n + 1) })]);
      for (const side of ["left", "right", "top", "bottom"]) {
        node.append(el("i", { class: `mmc-ds-side ${side}`, onclick: (event) => event.stopPropagation(), onpointerdown: (event) => this.drag(event, panel, side) }));
      }
      return node;
    }));
    const n = this.panels.length - this.off.size;
    this.tally(n, !this.panels.length ? t("Reading the picture…")
      : this.alone ? t("No panels were found. Say how many columns and rows there are.") : t("{n} of {of} panels", { n, of: this.panels.length }));
  }

  /** Move an edge, and with it the edges of other panels that lie on it. */
  drag(event, panel, side) {
    event.preventDefault();
    event.stopPropagation();
    const [low, size] = side === "left" || side === "right" ? ["x", "w"] : ["y", "h"];
    const first = side === "left" || side === "top";
    const line = panel[low] + (first ? 0 : panel[size]);
    const held = this.panels.flatMap((one) => [[one, true, one[low]], [one, false, one[low] + one[size]]])
      .filter(([one, begins, at]) => (one === panel && begins === first) || Math.abs(at - line) < 0.002).map(([one, begins]) => ({ one, begins, x: one[low], w: one[size] }));
    const least = Math.max(...held.filter(({ begins }) => !begins).map(({ x }) => x + 0.02), 0);
    const most = Math.min(...held.filter(({ begins }) => begins).map(({ x, w }) => x + w - 0.02), 1);
    const box = this.over.getBoundingClientRect(), from = low === "x" ? event.clientX : event.clientY, long = low === "x" ? box.width : box.height;
    const nodes = [...this.over.children];
    this.moved = false;
    const move = (next) => {
      // Let go over a panel, this ends in a click on it.
      this.moved = true;
      const at = Math.min(most, Math.max(least, line + ((low === "x" ? next.clientX : next.clientY) - from) / long));
      for (const { one, begins, x, w } of held) {
        if (begins) Object.assign(one, { [low]: at, [size]: x + w - at }); else one[size] = at - x;
        const { style } = nodes[this.panels.indexOf(one)];
        style[low === "x" ? "left" : "top"] = `${one[low] * 100}%`;
        style[low === "x" ? "width" : "height"] = `${one[size] * 100}%`;
      }
    };
    const stop = () => { for (const [name, hear] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]]) window.removeEventListener(name, hear); };
    for (const [name, hear] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]]) window.addEventListener(name, hear);
  }
}

/** Ask where to cut a clip or a recording -> `{parts: [{trim}], keep}`, or null.
 *  `trains(seconds)` says how much of a piece that long is trained on, or null
 *  for a piece that is too short. */
export const openCut = (options) => new Promise((resolve) => new Cutter(options, resolve).open());

const FRAME = 1 / 24;

class Cutter extends Splitter {
  open() {
    this.marks = [];
    this.from = this.trim?.start ?? 0;
    this.to = this.trim?.end ?? 0;
    const clip = this.kind === "video";
    this.media = el(clip ? "video" : "audio", { src: viewUrl(this.path), preload: "auto", playsinline: true });
    // Copied into a canvas and never in the page itself (`trim.js` says why).
    this.stage = clip ? el("canvas", {}) : null;
    this.media.addEventListener("loadeddata", () => this.follow());
    this.media.addEventListener("loadedmetadata", () => {
      const long = this.media.duration;
      if (Number.isFinite(long)) this.to = Math.min(this.to || long, long);
      this.seek(this.from);
      this.paint();
    });
    this.media.addEventListener("error", () => { this.problem = t("This browser cannot play this file. The shot changes can still be found."); this.paint(); });
    for (const name of ["timeupdate", "seeked", "play", "pause"]) this.media.addEventListener(name, () => this.follow());
    this.bar = el("div", { class: "mmc-ds-cutbar", onpointerdown: (event) => { if (this.to > this.from) this.seek(this.at(event)); } });
    this.head = el("i", { class: "mmc-ds-cuthead" });
    this.rows = el("div", { class: "mmc-ds-cuts" });
    this.play = el("button", { class: "mmc-ds-small", title: t("Play or stop (Space)"), "aria-label": t("Play or stop (Space)"), onclick: () => this.toggle() }, [icon("play", 13)]);
    this.finder = el("button", { class: "mmc-ds-small", title: t("Compares the frames, without a model"), onclick: () => this.shots() },
      [icon("wand", 13), el("span", { text: t("Cut at every shot change") })]);
    const every = el("input", { type: "number", min: "0.5", max: "600", step: "0.5", value: "5", "aria-label": t("Seconds") });
    this.mount(clip ? t("Cut the clip") : t("Cut the recording"), [
      clip ? el("div", { class: "mmc-ds-cutstage" }, [this.stage]) : null, el("div", { class: "mmc-ds-cutline" }, [this.play, this.bar]), this.rows,
    ], [
      el("button", { class: "mmc-ds-small", title: t("Cut where the playhead is (S)"), onclick: () => this.mark(this.media.currentTime) },
        [icon("scissors", 13), el("span", { text: t("Cut here") })]),
      clip ? this.finder : null,
      el("span", { class: "mmc-ds-gridof" }, [every, el("button", { class: "mmc-ds-small", text: t("Cut every so many seconds"), onclick: () => {
        const by = Math.max(0.5, Number(every.value) || 5), marks = [];
        for (let at = this.from + by; at < this.to - SHORTEST && marks.length < 200; at += by) marks.push(at);
        this.set(marks);
      } })]),
      el("button", { class: "mmc-ds-small", text: t("Clear"), onclick: () => this.set([]) }),
    ].filter(Boolean));
    this.paint();
  }

  leave() { this.media.pause(); this.media.removeAttribute("src"); this.media.load(); }

  at(event) {
    const box = this.bar.getBoundingClientRect();
    return this.from + Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (this.to - this.from);
  }

  seek(seconds) { this.media.currentTime = Math.min(this.to, Math.max(this.from, seconds)); this.follow(); }

  toggle() {
    if (!this.media.paused) { this.media.pause(); return; }
    if (this.media.currentTime >= this.to - FRAME) this.media.currentTime = this.from;
    this.media.play().catch(() => {});
  }

  follow() {
    const { media } = this;
    if (this.stage && media.readyState >= 2) drawFrame(this.stage, media);
    if (!media.paused && media.currentTime >= this.to) media.pause();
    this.head.style.left = `${this.share(media.currentTime) * 100}%`;
    this.play.replaceChildren(icon(media.paused ? "play" : "pause", 13));
    if (!media.paused && !this.due) this.due = requestAnimationFrame(() => { this.due = null; if (this.unmount) this.follow(); });
  }

  share(at) { return this.to > this.from ? Math.min(1, Math.max(0, (at - this.from) / (this.to - this.from))) : 0; }

  key(event) {
    if (event.key === " ") { if (event.target.matches?.("button, input")) return false; this.toggle(); }
    else if (event.key.toLowerCase() === "s") this.mark(this.media.currentTime);
    else if (event.key === "ArrowLeft") { this.media.pause(); this.seek(this.media.currentTime - (event.shiftKey ? 1 : FRAME)); }
    else if (event.key === "ArrowRight") { this.media.pause(); this.seek(this.media.currentTime + (event.shiftKey ? 1 : FRAME)); }
    else return false;
    return true;
  }

  /** Cut at a moment, unless a piece would be nothing. */
  mark(at) { this.set([...this.marks, at]); }

  set(marks) {
    this.marks = [];
    for (const at of [...marks].sort((a, b) => a - b)) {
      const before = this.marks.at(-1) ?? this.from;
      if (at - before >= SHORTEST && this.to - at >= SHORTEST) this.marks.push(Math.round(at * 1000) / 1000);
    }
    this.off.clear();
    this.problem = null;
    this.paint();
  }

  async shots() {
    this.finder.disabled = true;
    this.problem = t("Comparing the frames");
    this.paint();
    try {
      const { cuts } = await runJob("/continuity/dataset/shots", { file: this.path, trim: this.trim ?? null });
      if (!this.unmount) return;
      // A browser that cannot play the file does not know how long it is.
      if (!this.to && cuts.length) this.problem = t("Trim the clip first, so that its length is known.");
      else { this.set(cuts); if (!this.marks.length) this.problem = t("No shot change was found."); }
    } catch (error) {
      this.problem = error.message;
    } finally {
      this.finder.disabled = false;
      this.paint();
    }
  }

  parts() {
    return piecesOf(this.marks, this.from, this.to).filter((_, n) => !this.off.has(n))
      .map((piece) => ({ trim: { start: Math.round(piece.start * 1000) / 1000, end: Math.round(piece.end * 1000) / 1000 } }));
  }

  paint() {
    const pieces = this.to > this.from ? piecesOf(this.marks, this.from, this.to) : [];
    this.bar.replaceChildren(
      ...pieces.map((piece, n) => el("span", { class: this.off.has(n) ? "off" : "", style: { left: `${this.share(piece.start) * 100}%`, width: `${(this.share(piece.end) - this.share(piece.start)) * 100}%` } }, [el("b", { text: String(n + 1) })])),
      ...this.marks.map((mark, n) => el("button", { class: "mmc-ds-cutmark", style: { left: `${this.share(mark) * 100}%` },
        title: t("Drag to move the cut, double-click to take it away"), "aria-label": formatTime(mark),
        onpointerdown: (event) => this.slide(event, n), ondblclick: () => this.set(this.marks.filter((_, at) => at !== n)) })), this.head);
    this.rows.replaceChildren(...(this.marks.length ? pieces : []).map((piece, n) => {
      const long = piece.end - piece.start, used = this.trains?.(long);
      const says = used === null ? t("too short to train on") : used !== undefined && long - used > 0.1 ? t("trains on {seconds} s", { seconds: used.toFixed(1) }) : "";
      return el("div", { class: "mmc-ds-cutrow" }, [
        el("label", { class: "mmc-ds-tick" }, [el("input", { type: "checkbox", checked: !this.off.has(n),
          onchange: (event) => { if (event.target.checked) this.off.delete(n); else this.off.add(n); this.paint(); } }), el("span", { text: String(n + 1) })]),
        el("button", { class: "mmc-ds-small", title: t("Go to this piece"), text: `${formatTime(piece.start)}–${formatTime(piece.end)}`, onclick: () => this.seek(piece.start) }),
        el("span", { class: "mmc-ds-help", text: [t("{length} s", { length: long.toFixed(1) }), says].filter(Boolean).join(", ") }),
      ]);
    }));
    const n = this.marks.length ? pieces.length - this.off.size : 0;
    this.tally(n, this.marks.length ? t("{n} of {of} pieces", { n, of: pieces.length }) : t("Play it and press S where it should be cut, or let the shot changes be found."));
    this.follow();
  }

  slide(event, n) {
    event.preventDefault();
    event.stopPropagation();
    const node = event.currentTarget, low = (this.marks[n - 1] ?? this.from) + SHORTEST, high = (this.marks[n + 1] ?? this.to) - SHORTEST;
    let moved = false;
    this.media.pause();
    const move = (next) => {
      moved = true;
      this.marks[n] = Math.round(Math.min(high, Math.max(low, this.at(next))) * 1000) / 1000;
      node.style.left = `${this.share(this.marks[n]) * 100}%`;
      this.seek(this.marks[n]);
    };
    const stop = () => {
      for (const [name, hear] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]]) window.removeEventListener(name, hear);
      // Drawn again only after a move: a double click needs the same button twice.
      if (moved) this.paint(); else this.seek(this.marks[n]);
    };
    for (const [name, hear] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]]) window.addEventListener(name, hear);
  }
}
