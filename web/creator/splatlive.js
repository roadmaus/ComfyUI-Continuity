// A splat being built, on the splat room's stage.
//
// The splat itself is the viewer's (`splatview.js`, `feed`). This is what is
// drawn over and under it while the job runs, all of it something the job said
// (`creator/splat.py`, `_say`) and none of it decoration:
//
//   - **the views**, on a contact sheet while COLMAP reads them, lit as it does;
//   - **each one flying to where it was taken**, once the cameras are solved,
//     where it stays as that camera. COLMAP says how many it has placed as it
//     goes but not where, so the flight waits until all of them are known;
//   - **the camera being learned from**, lit, and in the corner its photograph
//     against the splat from the same spot. Move across it to compare;
//   - **how closely the splat matches**, as a line over the job's own bar.
//
// Two canvases, one behind the glass and one in front: a camera on the far side
// of the scene has to be hidden by the splat, and the splat has no depth to
// test a line against.
//
// Newest snapshot only. A pull that takes longer than the trainer does asks for
// whatever is newest when it is done, never for the ones in between.

import { el } from "./dom.js";
import { splatLive, splatLiveUrl } from "./api.js";
import { t } from "./i18n.js";

const FLIGHT = 900, SPREAD = 2300;      // one photograph's flight, and between the first and last leaving
const AMBER = "#f0a63c";                // on the stage's black in every theme, as the shader's is
const ease = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
const mix = (a, b, k) => a + (b - a) * k;

/** The grid that gives `count` cells of 3:2 the most room in `width` x `height`.
 *  -> `{columns, cell}`, `cell` its width. Exported for the suite. */
export function grid(count, width, height, gap = 8) {
  let best = { columns: 1, cell: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cell = Math.min((width - gap * (columns - 1)) / columns, ((height - gap * (rows - 1)) / rows) * 1.5, 170);
    if (cell > best.cell) best = { columns, cell };
  }
  return best;
}

/** The quality curve's points, in the bar's own terms: training is the bar's
 *  stretch from 15% to 95% (`creator/splat.py`). -> `[[x, y], …]`, 0 to 1, y
 *  down. Exported for the suite. */
export function curve(heard) {
  if (heard.length < 2) return [];
  const values = heard.map((h) => h.psnr);
  const low = Math.min(...values), high = Math.max(...values, low + 1);
  return heard.map((h) => [0.15 + (0.8 * h.step) / h.steps, 1 - (h.psnr - low) / (high - low)]);
}

export class SplatLive {
  constructor() {
    this.behind = el("canvas", { class: "mmc-sp-layer", "aria-hidden": "true" });
    this.front = el("canvas", { class: "mmc-sp-layer", "aria-hidden": "true" });
    this.photo = el("img", { alt: "" });
    this.render = el("img", { class: "mmc-sp-half", alt: "" });
    this.words = el("figcaption", {});
    this.pair = el("figure", {
      class: "mmc-sp-pair", hidden: true,
      onpointermove: (event) => {
        const box = this.photo.getBoundingClientRect();
        const cut = Math.min(1, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width)));
        this.pair.style.setProperty("--cut", `${Math.round(cut * 100)}%`);
      },
    }, [el("div", { class: "mmc-sp-pics" }, [this.photo, this.render, el("i")]), this.words]);
    this.line = el("div", { class: "mmc-sp-curve", hidden: true, "aria-hidden": "true" });
    this.reset();
  }

  /** The viewer to draw with. Without one there is nothing to be over. */
  attach(view) {
    this.view = view;
    view.over = this;
  }

  reset() {
    this.token = null;
    this.sheet = null;        // {image, cell, columns, sizes} once it has loaded
    this.read = null;         // the share of the views COLMAP has read, while it reads
    this.cameras = null;
    this.placed = 0;          // when the cameras were solved
    this.lit = -1;
    this.over = 0;            // when the build finished, while this fades
    this.heard = [];
    this.last = null;         // when the last snapshot landed
    this.pulling = this.again = false;
    this.pair.hidden = this.line.hidden = true;
    this.pair.classList.remove("lead", "single");
    this.pair.style.removeProperty("--cut");
    for (const image of [this.photo, this.render]) image.removeAttribute("src");
    this.view?.draw();
  }

  /** A build is starting. `picture` is the URL of the one an object is made from. */
  begin(token, picture = null) {
    this.reset();
    this.token = token;
    this.object = Boolean(picture);
    if (!picture) return;
    // Large, in the middle, while it is all there is to look at; out of the way
    // in the corner once the splat it becomes is there.
    this.photo.src = picture;
    this.words.replaceChildren(el("span", { text: t("The picture") }));
    this.pair.classList.add("lead", "single");
    this.pair.hidden = false;
  }

  /** The build finished: the finished splat has the stage. */
  end() {
    this.token = null;
    this.over = performance.now();
    this.pair.hidden = this.line.hidden = true;
    this.view?.draw();
  }

  hear(said) {
    if (!this.token) return;
    if (said.sheet) this.layOut(said.sheet);
    if (said.stage === "features") this.read = said.done / Math.max(1, said.total);
    else if (said.stage !== "frames") this.read = null;
    if (said.cameras?.length && this.view) {
      this.cameras = said.cameras;
      this.placed = performance.now();
      this.view.watch(said.cameras, said.camera?.distance || 1);
    }
    if (said.stage === "encode" && said.picture) this.photo.src = `data:image/jpeg;base64,${said.picture}`;
    if (said.stage === "train" && said.step) {
      this.lit = said.view ?? -1;
      this.heard.push({ step: said.step, steps: said.steps, psnr: said.psnr });
      this.drawCurve();
      if (said.photo && said.picture && this.view) {
        this.photo.src = `data:image/jpeg;base64,${said.photo}`;
        this.render.src = `data:image/jpeg;base64,${said.picture}`;
        this.words.replaceChildren(el("span", { text: t("Photo") }), el("span", { text: t("Splat") }));
        this.pair.hidden = false;
      }
    }
    if (said.live) this.pull();
    this.view?.draw();
  }

  async layOut(layout) {
    const image = new Image();
    const token = this.token;
    image.src = splatLiveUrl(token, "sheet");
    try { await image.decode(); } catch { return; }     // the views are nice to have
    if (token !== this.token) return;
    this.sheet = { ...layout, image, at: performance.now() };
    this.view?.draw();
  }

  async pull() {
    if (!this.view) return;
    if (this.pulling) { this.again = true; return; }
    const token = this.token;
    this.pulling = true;
    try {
      do {
        this.again = false;
        const bytes = await splatLive(token, "splat");
        if (token !== this.token) return;
        if (!bytes) break;
        // The next one is expected as long after this one as this was after
        // the last; the splat takes that long to get here, so it never stops.
        const now = performance.now();
        const span = this.last ? Math.min(8000, Math.max(300, now - this.last)) : 1200;
        const first = !this.last;
        this.last = now;
        const shown = await this.view.feed(bytes, { span, tint: !this.object, frame: this.object });
        if (token !== this.token) return;
        if (shown && first && this.object) {
          this.pair.classList.remove("lead");
          this.view.turn();
        }
      } while (this.again);
    } catch (error) {
      console.warn("[Continuity] a snapshot of the splat did not arrive", error);
    } finally {
      if (token === this.token) this.pulling = false;
    }
  }

  drawCurve() {
    const points = curve(this.heard);
    this.line.hidden = !points.length;
    if (!points.length) return;
    const path = points.map(([x, y]) => `${(x * 1000).toFixed(1)} ${(y * 26 + 2).toFixed(1)}`).join("L");
    const [from, to] = [points[0][0] * 1000, points[points.length - 1][0] * 1000];
    this.line.innerHTML = `<svg viewBox="0 0 1000 30" preserveAspectRatio="none">`
      + `<path class="fill" d="M${path}L${to} 30L${from} 30Z"/><path class="line" d="M${path}"/></svg>`;
  }

  // ---- on the glass ------------------------------------------------------------

  /** Whether something here is still moving, so the viewer keeps drawing. */
  busy() {
    const now = performance.now();
    return Boolean(this.over
      || (this.cameras && now - this.placed < SPREAD + FLIGHT + 1500)
      || (this.sheet && !this.cameras && now - this.sheet.at < 1200));
  }

  /** Called by the viewer with the camera it is about to draw through. */
  paint(camera) {
    const host = this.behind.parentElement;
    if (!host) return;
    const width = host.clientWidth, height = host.clientHeight, ratio = Math.min(2, window.devicePixelRatio || 1);
    const [behind, front] = [this.behind, this.front].map((canvas) => {
      const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const c = canvas.getContext("2d");
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, width, height);
      return c;
    });
    if (!this.token && !this.over) return;
    const now = performance.now();
    const fade = this.over ? 1 - ease((now - this.over) / 1300) : 1;
    if (fade <= 0) { this.over = 0; this.cameras = this.sheet = null; return; }
    if (this.cameras) this.paintCameras(behind, front, camera, width, height, now, fade);
    else if (this.sheet) this.paintSheet(front, width, height, now, fade);
  }

  /** The corners of photograph `n` on the contact sheet, inside its cell. */
  corners(n, width, height) {
    const { sizes } = this.sheet;
    const gap = sizes.length > 150 ? 3 : 8;
    const room = { width: width * 0.86, height: Math.max(80, (height - 130) * 0.84) };
    if (this.gridFor?.key !== `${sizes.length}/${width}/${height}`) {
      this.gridFor = { key: `${sizes.length}/${width}/${height}`, ...grid(sizes.length, room.width, room.height, gap) };
    }
    const { columns, cell } = this.gridFor;
    const tall = cell / 1.5, rows = Math.ceil(sizes.length / columns);
    const left = (width - columns * cell - (columns - 1) * gap) / 2 + (n % columns) * (cell + gap);
    const top = Math.max(12, (height - 110 - rows * tall - (rows - 1) * gap) / 2) + Math.floor(n / columns) * (tall + gap);
    const fit = Math.min(cell / sizes[n][0], tall / sizes[n][1]);
    const w = sizes[n][0] * fit, h = sizes[n][1] * fit, x = left + (cell - w) / 2, y = top + (tall - h) / 2;
    return [[x, y], [x + w, y], [x, y + h]];
  }

  /** Photograph `n` on three of its corners: across, down, and where it starts. */
  card(c, n, [a, b, d], alpha, edge, thick = 1) {
    if (alpha <= 0.01) return;
    if (this.sheet && this.sheet.sizes[n]) {
      const { image, cell, columns, sizes } = this.sheet, [w, h] = sizes[n];
      c.save();
      c.globalAlpha = alpha;
      c.transform((b[0] - a[0]) / w, (b[1] - a[1]) / w, (d[0] - a[0]) / h, (d[1] - a[1]) / h, a[0], a[1]);
      c.drawImage(image, (n % columns) * cell, Math.floor(n / columns) * cell, w, h, 0, 0, w, h);
      c.restore();
    }
    c.globalAlpha = Math.min(1, alpha * 1.4);
    c.strokeStyle = edge;
    c.lineWidth = thick;
    c.beginPath();
    c.moveTo(...a); c.lineTo(...b); c.lineTo(b[0] + d[0] - a[0], b[1] + d[1] - a[1]); c.lineTo(...d);
    c.closePath();
    c.stroke();
    c.globalAlpha = 1;
  }

  paintSheet(c, width, height, now, fade) {
    const total = this.sheet.sizes.length;
    for (let n = 0; n < total; n++) {
      const come = this.view.still.matches ? 1 : ease((now - this.sheet.at - (n / total) * 700) / 400);
      const known = this.read === null || n < this.read * total;
      this.card(c, n, this.corners(n, width, height), come * fade * (known ? 1 : 0.35),
                known && this.read !== null ? AMBER : "rgba(255, 255, 255, .4)");
    }
  }

  paintCameras(behind, front, { view, eye, distance }, width, height, now, fade) {
    const focal = height / (2 * Math.tan((25 * Math.PI) / 180));
    const seen = (p) => {
      const z = -(view[2] * p[0] + view[6] * p[1] + view[10] * p[2] + view[14]);
      if (z < distance * 0.02) return null;
      return [width / 2 + ((view[0] * p[0] + view[4] * p[1] + view[8] * p[2] + view[12]) * focal) / z,
              height / 2 - ((view[1] * p[0] + view[5] * p[1] + view[9] * p[2] + view[13]) * focal) / z, z];
    };
    const count = this.cameras.length, still = this.view.still.matches;
    // As large as they can be before they are a wall in front of the scene.
    const size = distance * Math.min(0.05, 0.32 / Math.sqrt(count));
    const settled = still ? 1 : ease((now - this.placed - SPREAD - FLIGHT) / 1500);
    const home = new Set();
    this.cameras.forEach((row, i) => {
      const at = row.slice(0, 3), forward = row.slice(3, 6), up = row.slice(6, 9), n = row[11];
      home.add(n);
      const right = [forward[1] * up[2] - forward[2] * up[1], forward[2] * up[0] - forward[0] * up[2],
                     forward[0] * up[1] - forward[1] * up[0]];
      const [w, h] = [row[9], row[10]].map((half) => (half / Math.max(row[9], row[10])) * size);
      const corner = (x, y) => at.map((v, k) => v + forward[k] * size * 1.6 + right[k] * w * x + up[k] * h * y);
      const plane = [corner(-1, 1), corner(1, 1), corner(-1, -1), corner(1, -1)].map(seen), from = seen(at);
      const moved = still ? 1 : ease((now - this.placed - (i / count) * SPREAD) / FLIGHT);
      const here = plane.every(Boolean) && from;
      if (!here && moved > 0) return;
      const lit = i === this.lit && moved === 1, c = here && from[2] > distance ? behind : front;
      if (moved === 1) {
        c.strokeStyle = lit ? AMBER : "#fff";
        c.globalAlpha = (lit ? 0.95 : mix(0.45, 0.18, settled)) * fade;
        c.lineWidth = lit ? 1.6 : 1;
        c.beginPath();
        for (const p of plane) { c.moveTo(from[0], from[1]); c.lineTo(p[0], p[1]); }
        c.stroke();
        c.globalAlpha = 1;
      }
      let quad = plane.slice(0, 3);
      if (moved < 1) {
        if (!this.sheet) return;
        const flat = this.corners(n, width, height);
        quad = moved ? flat.map((p, k) => [mix(p[0], plane[k][0], moved), mix(p[1], plane[k][1], moved)]) : flat;
      }
      // Near ones thin to an outline: they stand between the viewer and the splat.
      const rest = moved < 1 ? 1 : lit ? 1 : mix(0.9, c === front ? 0.05 : 0.32, settled);
      this.card(moved < 1 ? front : c, n, quad, rest * fade, lit ? AMBER : "rgba(255, 255, 255, .5)", lit ? 2 : 1);
    });
    // The views that found no place in the scene.
    const gone = still ? 0 : 1 - ease((now - this.placed) / 700);
    if (this.sheet && gone > 0) {
      this.sheet.sizes.forEach((_, n) => {
        if (!home.has(n)) this.card(front, n, this.corners(n, width, height), gone * fade, "rgba(255, 255, 255, .3)");
      });
    }
  }
}
