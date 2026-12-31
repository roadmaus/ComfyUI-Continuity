// The swap bench: somebody from the cast in somebody else's place.
//
// A clip goes in, you click who to replace, pick who takes their place, and the
// same clip comes back with the same moves and the new person in it. The room is
// the other benches' (`styles/bench.js`), and the seam through the glass is the
// upscale bench's: footage on the left, the swap on the right.
//
// **What is clicked and what is sent are not the same thing.** The click makes an
// outline, and where that person stands among the others makes a phrase ("the
// person on the left"), which is what the render is told. So the phrase is on
// the rail, in a field, and without SAM 3 it is typed there. The mask never
// leaves the bench.
//
// **No language model is needed.** The render reads who comes out of their
// picture, or out of the LoRA they wear. Words beside that are a help, and a
// press on the rail writes them for whoever has a model that can see.
//
// **A test first.** A whole clip is minutes. The test is the first five seconds
// at half the size, and is the lit press until there is one that still answers
// to the rail. It is another render and not a preview of the full one, whose
// noise is different.
//
// **It runs on the shot's settings.** The files, the turbo LoRA, the sampler row
// and the size are the node's when the bench is opened from one, are all on the
// rail, and can be changed for the swap alone (`swapsetup.js`).
//
// **The glass shows the render as it comes.** Each step is broadcast as a small
// looping clip, which cannot be kept in step with the footage, so it has the
// glass to itself and not one side of the seam.
//
// What is queued is an ordinary render (`creator/routes/swap.py`), so ComfyUI's
// own Cancel stops it as well as the one here.

import { api } from "../../../scripts/api.js";
import { buildPlate, castStill, download, invalidate, primeSettings, probe, stillUrl, swapRun, swapStatus, upload, viewUrl } from "./api.js";
import { dragsFiles, drawFrame, el, icon, keepScroll, mark, mountOverlay, releaseVideo, spinner } from "./dom.js";
import { t } from "./i18n.js";
import { FAMILIES, castFamily } from "./manifest.js";
import { openLoupe } from "./loupe.js";
import { openPicker } from "./picker.js";
import { openPlace } from "./placerender.js";
import { loadCatalog } from "./models.js";
import * as P from "./presets.js";
import { follow, promptOutcome, promptQueueState, run as runJob, stopPrompt, watch as watchQueue } from "./queue.js";
import { chosenModel, openSettings, refineRequest } from "./refine.js";
import { isRefMod, landLooks, subjectFeatures, subjectLoras } from "./state.js";
import * as Setup from "./swapsetup.js";
import { formatTime, mountTrim } from "./trim.js";
import { openUpscale } from "./upscale.js";

/** A sampling step as a picture: KJNodes' previewer, or this pack's own where
 *  that is not installed (`creator/livepreview.py`). The payload is the same. */
const PREVIEWS = ["kj_preview_override", "mmc_preview"];

/** Minutes and seconds, for a clock nobody reads tenths off. */
const clock = (ms) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const SUBFOLDER = "continuity/footage";
const PICTURES = "continuity/cast";
const SHELF = "continuity/swapped/";

const GENDERS = ["female", "male", "person"];
const GENDER_LABEL = { female: "Female", male: "Male", person: "Not said" };
const SAYS = {
  female: /\b(woman|women|female|girl|lady|actress)\b/i,
  male: /\b(man|men|male|boy|gentleman|actor)\b/i,
};

/** The gender some words give, or null. Read from what was written about
 *  somebody and never from their name. */
export function genderIn(words) {
  const text = words.join(", ");
  const found = Object.keys(SAYS).filter((gender) => SAYS[gender].test(text));
  return found.length === 1 ? found[0] : null;
}

/** What the render is told about who takes their place: the gender, the trigger
 *  words of what they wear, then the chips, as the recipe's `{details}` wants them. */
export function detailsOf(gender, looks) {
  const lead = { female: "Female", male: "Male" }[gender] ?? "Person";
  return [lead, ...looks.map((look) => look.trim()).filter(Boolean)].join(", ");
}

/** Everything written about a member: their description, then their rows. */
function wordsOf(member) {
  const description = String(member?.description ?? "").replace(/\s+/g, " ").trim().replace(/[.,;]+$/, "");
  const rows = subjectFeatures(member).map((row) => row.instead || row.is).filter(Boolean);
  return [...(description ? [description] : []), ...rows];
}

/** How a kept member looks, as chips: what they will look like where a row is
 *  changed, and the row itself where it is not. */
export function looksOfMember(member) {
  return wordsOf(member)
    .filter((look, at, all) => all.indexOf(look) === at && !["female", "male"].includes(look.toLowerCase()));
}

/** The pictures a kept member can be swapped in from. A saved reference is not
 *  one: it has no pixels to hand over. */
export const picturesOf = (member) => (member?.files ?? [])
  .filter((file) => file.slot === "from" && (file.kind ?? "image") === "image" && file.filename && !isRefMod(file));

/** The LoRAs a member wears that are switched on, for one family. */
const wornOn = (member, family) => subjectLoras(member, family).filter((entry) => entry.enabled !== false);

/** The image families a member could be drawn on, by the LoRAs they wear. H3's
 *  still last: a family made for pictures draws the better one. */
export const drawnOn = (member) => FAMILIES
  .filter((entry) => (entry.produces ?? []).includes("still") && wornOn(member, entry.id).length)
  .sort((a, b) => (castFamily(a.id) === "h3") - (castFamily(b.id) === "h3"));

const freshSeed = () => Math.floor(Math.random() * 2 ** 32);

let open = null;

/** The benches that were closed, newest last. Closing one puts it away and does
 *  not end it: a render under way goes on landing in it, and it comes back as it
 *  was left. They are written down as the page goes, for the next one. */
const kept = [];
const KEEPS = 6;

/** The tab's own storage, as ComfyUI's client id is: a reload keeps both, so the
 *  render's events find the same tab, and two tabs do not share a bench. */
const STORE = "continuity-swap-benches";

function remember() {
  const benches = [...kept, ...(open ? [open] : [])].filter((bench) => bench.source).map((bench) => bench.saved());
  try {
    sessionStorage.setItem(STORE, JSON.stringify(benches));
  } catch {
    // Over the quota: the outlines are the big part, and one click makes one again.
    try {
      sessionStorage.setItem(STORE, JSON.stringify(benches.map((bench) => ({ ...bench, outline: null, points: [] }))));
    } catch { /* no storage at all, and then there is nothing to come back to */ }
  }
}

let recalled = false;

/** The benches of the page before this one, once. A render goes on being
 *  followed from here on, whether or not the bench is opened. */
function recall() {
  if (recalled) return;
  recalled = true;
  try {
    for (const saved of JSON.parse(sessionStorage.getItem(STORE)) ?? []) {
      const bench = new Bench({}, null);
      bench.restore(saved);
      kept.push(bench);
    }
  } catch (error) {
    console.warn("[Continuity] the swap benches could not be read back", error);
  }
}

/** What is written down of a bench as it stands. Its source, picture and job
 *  are said apart (`saved`). */
const FIELDS = ["run", "start", "recipe", "strength", "seed", "trim", "natural", "duration", "opened", "points", "pickedAt",
  "outline", "who", "alone", "member", "pictures", "worn", "wear", "cut", "gender", "looks", "draft", "wrote", "kept",
  "test", "result", "compare", "seam", "error", "unfolded", "steps", "begun", "beganAt", "watching", "source", "job"];

/** The bench to come back to. From the dashboard, the one that is rendering,
 *  or the last one used; from a finished clip, the one that has that clip. */
function keptFor({ source, resume }) {
  if (resume) return kept.findLast((bench) => bench.busy) ?? kept.at(-1) ?? null;
  return source ? kept.findLast((bench) => bench.source?.path === source.path) ?? null : null;
}

/**
 * Open the bench.
 *
 * @param {object} [options]
 * @param {object} [options.source]  a clip to start on, `{path, kind}`
 * @param {boolean} [options.resume]  come back to the bench as it was left where
 *   there is one, whatever clip it has; `source` is then only for a first one
 * @param {Array}  [options.targets]  where the finished file can be sent, as the
 *   upscale bench takes them
 * @param {object} [options.shot]  the piece whose settings it runs on,
 *   `{piece, value}`: the blob, and its sampler row's reader
 * @param {Function} [options.back]  where the wordmark goes
 * @returns {Promise<void>}  resolves when the bench is closed
 */
export function openSwap(options = {}) {
  recall();
  open?.close();
  return new Promise((resolve) => {
    const back = keptFor(options);
    if (back) kept.splice(kept.indexOf(back), 1);
    open = back ?? new Bench(options, resolve);
    if (back) back.comeBack(options, resolve);
    open.mount();
  });
}

class Bench {
  constructor(options, resolve) {
    this.resolve = resolve;
    this.targets = options.targets ?? [];
    this.source = options.source?.kind === "video" ? options.source : null;
    this.back = options.back ?? null;
    this.shot = options.shot ?? null;
    this.run = null;         // what it runs on, once the server has said
    this.start = null;       // ...as it opened
    this.answered = false;   // whether this machine's files and memory are here
    this.status = null;
    this.recipe = "";
    this.strength = null;
    this.seed = freshSeed();
    this.trim = null;
    this.natural = null;
    this.duration = 0;
    // Who goes. `points` are fractions of the frame at `pickedAt`.
    this.points = [];
    this.pickedAt = 0;
    this.outline = null;
    this.who = "";
    this.alone = false;
    this.picking = false;
    this.asked = 0;
    // Who comes.
    this.cast = [];
    this.member = null;      // {row, body, cast}
    this.pictures = [];
    this.picture = null;     // {path, crop}
    this.worn = [];          // the LoRAs they wear on H3
    this.wear = true;
    this.cut = true;
    this.gender = "person";
    this.looks = [];
    this.draft = "";         // a chip still being typed, which counts already
    this.wrote = false;      // whether the chips came from a model just now
    this.kept = false;
    this.describing = false;
    this.described = 0;
    // What was made: the test and the whole clip, each with the settings it
    // was made from and the span of the source it covers.
    this.test = null;
    this.result = null;
    this.compare = false;
    this.seam = 0.5;
    this.job = null;         // the queued render, as `finish` takes it
    this.wanted = null;      // how many steps it runs
    this.busy = null;        // "test" | "full" | "still"
    this.steps = null;       // the sampler's `{at, of, since, first}`, once it runs
    this.live = null;        // the newest step of what is rendering, `{node, tag, width, height}`
    this.watching = true;    // whether that is on the glass, or the clip is
    this.uploading = false;
    this.error = null;
    this.sentTo = new Set();
    this.queue = { remaining: 0, running: false };
  }

  /** Opened again after it was put away: from another door, maybe, and maybe
   *  from another shot. */
  comeBack(options, resolve) {
    this.resolve = resolve;
    this.targets = options.targets ?? [];
    this.back = options.back ?? null;
    if (!options.shot) return;
    this.shot = options.shot;
    this.reshot = true;
    this.followShot();
  }

  /** What was changed on the bench stays. What was only ever the shot's follows it. */
  followShot() {
    if (!this.reshot || !this.run || !this.status || !this.answered) return;
    this.reshot = false;
    const followed = Setup.same(this.run, this.start);
    this.start = Setup.opening(this.shot, this.recipeRow(), this.status);
    if (followed && !this.busy) this.run = JSON.parse(JSON.stringify(this.start));
  }

  /** The bench as plain values, for `restore` on the next page. */
  saved() {
    const out = Object.fromEntries(FIELDS.map((name) => [name, this[name] ?? null]));
    return {
      ...out, leftAt: this.cutter?.media?.currentTime || this.leftAt || 0, sentTo: [...this.sentTo],
      // Which of them, as they are told apart by identity. -1 is none.
      chosen: this.pictures.indexOf(this.picture),
    };
  }

  restore({ chosen, sentTo, job, ...saved }) {
    Object.assign(this, saved);
    this.picture = this.pictures[chosen] ?? null;
    this.sentTo = new Set(sentTo);
    this.restored = Boolean(this.recipe);
    if (job) this.rejoin(job);
  }

  // ---- the room --------------------------------------------------------------

  mount() {
    this.stops = el("div", { class: "mmc-bn-stops" });
    this.bench = keepScroll(el("div", { class: "mmc-bn-rail" }, [
      this.stops,
      el("div", { class: "mmc-bn-where" }, [
        el("b", { text: t("Lands on the shelf") }),
        el("span", { class: "mmc-bn-path", text: `output/${SHELF}` }),
      ]),
    ]));
    this.frame = el("div", { class: "mmc-bn-frame" });
    this.frame.onpointerdown = (event) => this.onPress(event);
    this.frame.ondragstart = (event) => event.preventDefault();
    this.flip = el("button", {
      class: "mmc-up-try", onpointerdown: (event) => event.stopPropagation(),
      onclick: () => {
        if (this.live) this.watching = !this.watching;
        else this.compare = !this.compare;
        this.paintBox();
      },
    });
    this.box = el("div", { class: "mmc-bn-box" }, [this.frame, this.flip]);
    this.cutRow = el("div", { class: "mmc-bn-cut" });
    this.foot = el("div", { class: "mmc-bn-foot" });
    this.resultRow = el("div", { class: "mmc-bn-out" });
    this.work = el("div", { class: "mmc-bn-work" }, [this.box, this.cutRow, this.foot, this.resultRow]);
    this.sheet = el("div", { class: "mmc-bn mmc-sw" }, [
      el("div", { class: "mmc-bn-bar" }, [
        this.back
          ? el("button", {
              class: "mmc-bn-home", title: t("Back to the tools"),
              onclick: () => { this.close(); this.back(); },
            }, [
              el("span", { class: "mmc-bn-logo" }, [mark(20)]),
              el("span", { text: "Continuity" }),
              el("span", { class: "mmc-bn-caret" }, [icon("chevron", 12)]),
            ])
          : el("span", { class: "mmc-bn-mark" }, [
              el("span", { class: "mmc-bn-logo" }, [mark(20)]),
              el("span", { class: "mmc-bn-word", text: "Continuity" }),
            ]),
        el("span", { class: "mmc-bn-slash", text: "/" }),
        el("span", { class: "mmc-bn-here", text: t("Swap") }),
        el("span", { class: "mmc-bn-gap" }),
        el("button", {
          class: "mmc-close", text: "✕", title: t("Close the bench"), onclick: () => this.close(),
        }),
      ]),
      el("div", { class: "mmc-bn-room" }, [this.bench, this.work]),
    ]);
    this.overlay = el("div", {
      class: "mmc-overlay mmc-bn-over",
      ondragover: (event) => {
        if (!dragsFiles(event)) return;
        event.preventDefault();
        this.overlay.classList.add("dropping");
      },
      ondragleave: (event) => { if (event.target === this.overlay) this.overlay.classList.remove("dropping"); },
      ondrop: (event) => {
        if (!dragsFiles(event)) return;
        event.preventDefault();
        this.overlay.classList.remove("dropping");
        const file = event.dataTransfer?.files?.[0];
        if (file) this.take(file);
      },
    }, [this.sheet]);
    this.unmount = mountOverlay(this.overlay, () => this.close());
    this.unwatchQueue = watchQueue((state) => {
      const before = JSON.stringify(this.queue);
      this.queue = state;
      if (this.busy && JSON.stringify(state) !== before && this.overlay?.isConnected) this.paintFoot();
    });
    this.watcher = new ResizeObserver(() => this.fit());
    this.watcher.observe(this.box);
    this.render();
    if (this.source) this.openSource(this.source);
    if (this.compare && this.shown()) { this.showMade(); this.render(); }
    this.load();
    Promise.all([
      new Promise((done) => { primeSettings(done); }),
      new Promise((done) => { if (loadCatalog(done)) done(); }),
    ]).then(() => {
      if (!this.alive()) return;
      this.answered = true;
      this.setUp();
      this.render();
    });
  }

  async load() {
    const [status, rows] = await Promise.all([
      swapStatus().catch((error) => { this.error = String(error.message || error); return null; }),
      P.listPresets().catch(() => []),
    ]);
    const first = !this.status;
    this.status = status ?? this.status;
    if (first && !this.restored) {
      this.recipe = (status?.recipes?.find((row) => row.installed) ?? status?.recipes?.[0])?.key ?? "";
      this.strength ??= this.recipeRow()?.strength ?? 1;
      this.cut = status?.cutout === true;
    }
    this.cast = rows.filter((row) => row.scope === "cast" && !row.builtin
      && (row.facts?.takes ?? "person") === "person");
    // The bar is told how much one swap holds once the server has said.
    if (first && this.source && this.cutter) this.openSource(this.source);
    this.setUp();
    this.render();
  }

  /** The setup it opens on, once the status, the model folders and what this
   *  machine remembers are all here: any of the three can be last. */
  setUp() {
    if (this.run) { this.followShot(); return; }
    if (!this.status || !this.answered) return;
    this.start = Setup.opening(this.shot, this.recipeRow(), this.status);
    this.run = JSON.parse(JSON.stringify(this.start));
  }

  /** Ask what is installed again, after a file was put where it goes. */
  async lookAgain() {
    const author = this.run && Setup.isAuthors(this.run, this.recipeRow());
    this.status = await swapStatus().catch(() => this.status);
    if (!this.alive()) return;
    if (author) Object.assign(this.run, Setup.authors(this.recipeRow(), this.run.row));
    this.setUp();
    this.render();
  }

  alive() { return this.overlay?.isConnected === true; }

  close() {
    if (open === this) open = null;
    this.unwatchQueue?.();
    this.watcher?.disconnect();
    this.dropMade();
    this.leftAt = this.cutter?.media?.currentTime || 0;
    this.cutter?.destroy();
    this.cutter = null;
    // A render under way is left alone, and so is everything set here: only the
    // players are given back. See `kept`.
    this.unmount?.();
    kept.push(this);
    if (kept.length > KEEPS) {
      const idle = kept.findIndex((bench) => !bench.busy);
      if (idle >= 0) kept.splice(idle, 1);
    }
    this.resolve?.();
  }

  recipeRow() { return this.status?.recipes?.find((row) => row.key === this.recipe) ?? null; }

  // ---- the clip --------------------------------------------------------------

  /** A dropped file: a clip is the source, a picture is who takes their place. */
  async take(file) {
    this.error = null;
    this.uploading = true;
    this.paintRail();
    try {
      const still = (file.type || "").startsWith("image/");
      const asset = await upload(file, still ? PICTURES : SUBFOLDER);
      this.uploading = false;
      if (asset.kind === "video") this.openSource(asset);
      else if (asset.kind === "image") this.usePicture({ path: asset.path });
      else throw new Error(t("Drop a clip, or a picture of who takes their place."));
      this.render();
    } catch (error) {
      this.uploading = false;
      this.error = String(error.message || error);
      if (this.alive()) this.render();
    }
  }

  async browse() {
    const chosen = await openPicker({
      kinds: ["video", "renders"], kind: "video", single: true,
      capacity: () => ({ used: 0, max: 1, filesLeft: 1 }),
    });
    if (chosen?.[0]?.kind === "video") this.openSource(chosen[0]);
  }

  openSource(asset) {
    const same = asset.path === this.source?.path && this.opened;
    this.opened = true;
    const trim = same ? this.trim : asset.trim ?? null;
    this.source = { path: asset.path, kind: "video" };
    this.error = null;
    if (!same) {
      this.natural = null;
      this.duration = 0;
      this.forgetPick();
      this.dropMade();
      this.test = this.result = null;
      this.compare = false;
      this.sentTo.clear();
    }
    this.trim = trim;
    // Put away: the bar is made when it comes back.
    if (!this.alive()) return;
    const at = same ? this.cutter?.media.currentTime || this.leftAt || 0 : 0;
    this.cutter?.destroy();
    this.cutter = mountTrim({
      path: asset.path, kind: "video", trim, showTrack: false, picture: false,
      maxSeconds: this.status ? this.status.max_frames / this.status.fps : null,
      onFrame: (media) => this.onFrame(media),
      onChange: ({ trim: next }) => { this.trim = next; this.paintRail(); this.paintFoot(); this.paintStale(); },
    });
    this.cutRow.replaceChildren(this.cutter.root);
    // Back on the frame it was on, which is the one the outline belongs to.
    const { media } = this.cutter;
    if (at) media.addEventListener("loadedmetadata", () => { media.currentTime = at; }, { once: true });
    probe(asset.path).then(({ width, height, duration }) => {
      if (this.source?.path !== asset.path || !this.alive()) return;
      if (width && height) this.natural ??= { width, height };
      this.duration = duration || this.duration;
      this.paintRail();
      this.fit();
    });
    this.render();
  }

  length() {
    const all = this.cutter?.media?.duration || this.duration || 0;
    return this.trim ? this.trim.end - this.trim.start : all;
  }

  /** The length of the file where only part of it is taken, else null. */
  cutFrom() { return this.trim ? this.cutter?.media?.duration || this.duration || null : null; }

  frames() { return Math.round(this.length() * (this.status?.fps ?? 24)); }

  /** The bar has a new frame: draw it, and put the swap on the same one. */
  onFrame(media) {
    if (media.videoWidth && this.natural?.width !== media.videoWidth) {
      this.natural = { width: media.videoWidth, height: media.videoHeight };
      this.paintRail();
      this.fit();
    }
    if (this.showsLive()) return;
    drawFrame(this.under, media, 1080);
    this.paintPick();
    if (this.compare) this.follow(media);
  }

  /** The made clip, kept in step with the source. The source leads because the
   *  bar and its sound are its own. */
  follow(media) {
    const made = this.shown();
    const over = this.player;
    if (!made || !over?.duration) return;
    const at = media.currentTime - made.span[0];
    if (!media.paused && (at < -0.05 || at > over.duration - 0.03)) {
      // Past the end of the test, which is shorter than the clip: around again.
      media.currentTime = made.span[0];
      return;
    }
    const want = Math.max(0, Math.min(over.duration - 0.02, at + 0.004));
    if (media.paused) {
      over.pause();
      if (Math.abs(over.currentTime - want) > 0.01) over.currentTime = want;
    } else {
      if (over.paused) over.play().catch(() => {});
      if (Math.abs(over.currentTime - want) > 0.12) over.currentTime = want;
    }
    drawFrame(this.over, over, 1080);
  }

  // ---- who goes ----------------------------------------------------------------

  forgetPick() {
    this.asked += 1;
    this.points = [];
    this.outline = null;
    this.who = "";
    this.alone = this.picking = false;
  }

  onPress(event) {
    if (!this.source || event.button || this.showsLive()) return;
    if (this.compare && this.shown()) return this.dragSeam(event);
    event.preventDefault();
    const media = this.cutter?.media;
    if (!media?.videoWidth) return;
    // A press while it plays stops it: nobody can hit somebody who is walking.
    if (!media.paused) { media.pause(); return; }
    if (!this.status?.segment || this.busy) return;
    const box = this.frame.getBoundingClientRect();
    const point = {
      x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(1, (event.clientY - box.top) / box.height)),
      include: !event.altKey,
    };
    // Points on another frame are about other pixels.
    const at = media.currentTime;
    if (Math.abs(at - this.pickedAt) > 0.02 || !this.outline) this.points = [];
    if (!point.include && !this.points.length) return;
    this.pickedAt = at;
    this.pick([...this.points, point]);
  }

  async pick(points) {
    const turn = ++this.asked;
    const mine = () => turn === this.asked;
    const before = this.points;
    this.points = points;
    this.picking = true;
    this.error = null;
    this.render();
    try {
      const { outline, who, alone } = await runJob("/continuity/swap/pick",
        { clip: this.source.path, at: this.pickedAt, points });
      if (!mine()) return;
      this.outline = outline;
      this.who = who;
      this.alone = alone;
    } catch (error) {
      if (!mine()) return;
      this.points = before;
      if (!error.cancelled) this.error = String(error.message || error);
    }
    this.picking = false;
    this.render();
  }

  /** The outline, on the frame it was made of and on no other. */
  paintPick() {
    const media = this.cutter?.media;
    const here = !this.compare && media && Math.abs(media.currentTime - this.pickedAt) < 0.02;
    if (this.line) this.line.style.display = here && this.outline ? "" : "none";
    if (this.dots) this.dots.style.display = here && this.points.length ? "" : "none";
  }

  // ---- who comes -----------------------------------------------------------------

  async useMember(row) {
    this.error = null;
    const turn = ++this.described;
    this.describing = false;
    const body = await P.loadBody(row).catch(() => null);
    if (turn !== this.described) return;
    const member = body?.cast ?? {};
    this.member = { row, body: { ...(body ?? {}), cast: member } };
    this.worn = wornOn(member, "h3");
    this.wear = true;
    this.pictures = picturesOf(member).map((file) => ({ path: file.filename, crop: file.crop ?? null }));
    this.picture = this.pictures[0] ?? null;
    this.looks = looksOfMember(member);
    this.gender = genderIn(wordsOf(member)) ?? "person";
    this.draft = "";
    this.wrote = this.kept = false;
    this.render();
  }

  usePicture(picture) {
    this.member = null;
    this.worn = [];
    this.pictures = [picture];
    this.picture = picture;
    this.looks = [];
    this.draft = "";
    this.gender = "person";
    this.wrote = this.kept = false;
    this.render();
  }

  /** A picture for a member who has none, for this swap alone. */
  lendPicture(picture) {
    this.pictures = [picture];
    this.picture = picture;
    this.changed();
  }

  /** Draw them with the LoRA they wear, and swap them in from that. */
  async makePicture(family) {
    const member = this.member;
    if (this.busy || !member) return;
    this.begin("still");
    const following = this.listen();
    try {
      const promptId = await castStill(member.row.name, family);
      await this.finish(following, { what: "still", promptId, member: member.row.id });
    } catch (error) {
      following.abandon();
      this.failed(error);
    }
    this.done();
  }

  /** Hear a render of ours, from before it is asked for. */
  listen() {
    this.heardMade = null;
    return follow({
      started: () => { this.begun = true; this.paintProgress(); },
      progress: (nodes) => this.heard(nodes),
      executed: (_node, output) => { this.heardMade = output?.mmc_video?.[0] ?? output?.mmc_image?.[0] ?? this.heardMade; },
    });
  }

  /** Wait for a queued job and take what it made. `job` is all that is needed
   *  for it, and is what the next page is given if this one goes first. */
  async finish(following, job, rejoined = false) {
    this.job = { ...job, wanted: this.wanted };
    this.promptId = job.promptId;
    following.expect(job.promptId);
    remember();
    if (this.stopped) stopPrompt(job.promptId);
    if (this.alive()) this.paintFoot();
    await (rejoined ? Promise.race([following.promise, this.lookFor(this.job)]) : following.promise);
    const made = this.heardMade;
    if (!made) throw new Error(t("the job finished without an answer"));
    const path = `${made.subfolder ? `${made.subfolder}/` : ""}${made.filename}`;
    invalidate("output");
    if (job.what === "still") {
      if (this.member?.row.id === job.member) this.lendPicture({ path: `${path} [output]`, crop: null });
      return;
    }
    const row = { path, of: job.of, span: job.span, canvas: job.canvas, frames: job.frames, when: Date.now() };
    if (job.what === "test") this.test = row;
    else { this.result = row; this.sentTo.clear(); }
    if (this.source?.path === job.clip) this.showMade();
  }

  /** Follow a render the page before this one started. */
  async rejoin(job) {
    const { steps, begun, beganAt, watching } = this;
    this.begin(job.what);
    Object.assign(this, { steps, begun, beganAt, watching, wanted: job.wanted });
    const following = this.listen();
    try {
      await this.finish(following, job, true);
    } catch (error) {
      this.failed(error);
    }
    following.abandon();
    this.done();
  }

  /** Ask after a render until it is over. What it said while the page was away
   *  was said to nobody, so its events alone would not do. */
  async lookFor(job) {
    for (let missed = 0; this.job === job;) {
      try {
        const at = await promptQueueState(job.promptId);
        if (at === "running" && !this.begun) { this.begun = true; this.paintProgress(); }
        const over = at ? null : await promptOutcome(job.promptId);
        if (over?.cancelled || over?.error) {
          throw Object.assign(new Error(over.error ?? "stopped"), { cancelled: over.cancelled, ended: true });
        }
        if (over) {
          this.heardMade ??= over.outputs.flatMap((output) => output.mmc_video ?? output.mmc_image ?? [])[0] ?? null;
          return;
        }
        // Twice, as it is in neither for a moment on its way from one to the other.
        missed = at ? 0 : missed + 1;
        if (missed > 1) {
          throw Object.assign(new Error(t("ComfyUI no longer knows this render. If it finished, its file is on the shelf.")), { ended: true });
        }
      } catch (error) {
        // A server that does not answer may be back in a moment.
        if (error.ended) throw error;
      }
      await new Promise((next) => { setTimeout(next, 3000); });
    }
  }

  failed(error) { this.error = error.cancelled ? t("Stopped.") : String(error.message || error); }

  begin(what) {
    this.busy = what;
    this.watching = true;
    this.steps = null;
    this.begun = false;      // whether the queue has reached it
    this.beganAt = Date.now();
    // As it was pressed: the rail can be changed while it runs.
    this.wanted = what === "still" ? null : Number(this.run?.row.steps);
    this.onPreview = (event) => this.heardFrame(event.detail);
    for (const name of PREVIEWS) api.addEventListener(name, this.onPreview);
    this.ticker = setInterval(() => this.paintProgress(), 1000);
    this.promptId = null;
    this.stopped = false;
    this.error = null;
    this.paintFoot();
    this.paintRail();
  }

  done() {
    this.busy = null;
    clearInterval(this.ticker);
    for (const name of PREVIEWS) api.removeEventListener(name, this.onPreview);
    this.promptId = null;
    this.job = null;
    this.dropLive();
    remember();
    if (this.alive()) this.render();
  }

  async choosePicture(lend = false) {
    const chosen = await openPicker({
      kinds: ["image", "renders"], kind: "image", single: true,
      capacity: () => ({ used: 0, max: 1, filesLeft: 1 }),
    });
    if (chosen?.[0]?.kind !== "image") return;
    const picture = { path: chosen[0].path, crop: chosen[0].crop ?? null };
    if (lend) this.lendPicture(picture);
    else this.usePicture(picture);
  }

  /** Put who is in the picture into words. Everything that was written by hand
   *  goes with the rest: the press says Write again. */
  async describe() {
    if (!this.picture || !chosenModel()) { this.paintRail(); return; }
    const turn = ++this.described;
    this.describing = true;
    this.error = null;
    this.paintRail();
    this.paintFoot();
    try {
      const { gender, looks } = await runJob("/continuity/swap/looks",
        { picture: this.picture.path, ...(this.picture.crop ? { crop: this.picture.crop } : {}), ...refineRequest() });
      if (turn !== this.described) return;
      this.gender = gender;
      this.looks = looks;
      this.wrote = true;
      this.kept = false;
    } catch (error) {
      if (turn !== this.described) return;
      if (!error.cancelled) this.error = String(error.message || error);
    }
    this.describing = false;
    this.changed();
  }

  /** The words a model wrote, filed on the member's own card. Asked for, never
   *  done by itself. */
  async keepWords() {
    const { row, body } = this.member ?? {};
    if (!row) return;
    const cast = JSON.parse(JSON.stringify(body.cast));
    landLooks(cast, [...(this.gender === "person" ? [] : [this.gender]), ...this.looks]);
    try {
      await P.replaceBody(row.id, { data: { ...body, cast }, scope: "cast" });
      this.member.body = { ...body, cast };
      this.kept = true;
    } catch (error) {
      this.error = String(error.message || error);
    }
    if (this.alive()) this.render();
  }

  /** What they wear in this swap. */
  wearing() { return this.wear ? this.worn : []; }

  /** The chips, and the one being typed. */
  said() { return this.draft.trim() ? [...this.looks, this.draft.trim()] : this.looks; }

  changed() {
    this.paintRail();
    this.paintFoot();
    this.paintStale();
  }

  // ---- the run -------------------------------------------------------------------

  /** Everything a render is made from, so that one can be told from another. */
  settings() {
    return {
      clip: this.source?.path ?? "", trim: this.trim ? [this.trim.start, this.trim.end] : null,
      who: this.who.trim(), picture: this.picture, details: detailsOf(this.gender,
        [...new Set(this.wearing().flatMap((entry) => entry.triggers ?? [])), ...this.said()]),
      loras: this.wearing().map(({ name, strength, modes }) => ({ name, strength: strength ?? 1, ...(modes ? { modes } : {}) })),
      cut: this.cut, strength: this.strength, recipe: this.recipe, seed: this.seed,
      ...(this.run ? Setup.asked(this.run) : {}),
    };
  }

  current(made) { return Boolean(made) && made.of === JSON.stringify(this.settings()); }

  /** What the glass compares with: the whole clip where there is one that is
   *  newer than the test. */
  shown() {
    if (this.result && this.test) return this.result.when > this.test.when ? this.result : this.test;
    return this.result ?? this.test;
  }

  /** What is still missing, first thing first, or null. */
  missing() {
    const recipe = this.recipeRow();
    if (!this.source) return t("Pick a clip first.");
    if (!this.status) return this.error ? null : t("Reading what is installed…");
    if (!recipe?.installed) return t("The swap LoRA is not installed.");
    if (!this.run) return t("Reading what is installed…");
    const files = Setup.lackingFiles(this.run);
    if (files.length) return t("Not picked yet: {models}. The render is refused without them.", { models: files.join(", ") });
    if (this.needsDistill()) return t("The 8-step turbo LoRA is not installed.");
    if (this.picking) return t("Looking at who you clicked…");
    if (!this.picture && !this.member) return t("Pick who takes their place.");
    if (this.describing) return t("Writing what they look like…");
    if (!this.picture && !this.wearing().length && !this.said().length) {
      return t("Add a picture of them, or say what they look like.");
    }
    return null;
  }

  /** The author's eight steps with nothing to make them in. */
  needsDistill() {
    const recipe = this.recipeRow();
    return Boolean(recipe && !recipe.distill && this.run && Setup.isAuthors(this.run, recipe));
  }

  async make(test) {
    if (this.busy || this.missing() || !this.status) return;
    const asked = this.settings();
    const of = JSON.stringify(asked);
    this.begin(test ? "test" : "full");
    const following = this.listen();
    try {
      let picture = asked.picture?.path ?? "";
      if (picture && (asked.cut || asked.picture.crop)) {
        // Off its background and onto the grey H3's references sit on, which is
        // how the LoRA's author feeds it. The plate is a file, made once.
        const plate = await buildPlate({
          panels: [{ path: picture, cut: asked.cut, ...(asked.picture.crop ? { crop: asked.picture.crop } : {}) }],
          backdrop: this.status.backdrop,
        }, { onQueued: (id) => { this.plateId = id; } });
        this.plateId = null;
        picture = plate.path;
      }
      if (this.stopped) throw Object.assign(new Error("stopped"), { cancelled: true });
      const answer = await swapRun({
        clip: asked.clip, ...(asked.trim ? { trim: asked.trim } : {}), picture,
        details: asked.details, loras: asked.loras, who: asked.who, name: this.member?.row.name ?? "",
        strength: asked.strength, seed: asked.seed, recipe: asked.recipe, test,
        models: asked.models, sampling: asked.sampling, distill: asked.distill, short_edge: asked.short_edge,
      });
      await this.finish(following, {
        what: this.busy, promptId: answer.prompt_id, of, clip: asked.clip,
        span: answer.span, canvas: answer.canvas, frames: answer.frames,
      });
    } catch (error) {
      following.abandon();
      this.failed(error);
    }
    this.done();
  }

  stop() {
    this.stopped = true;
    if (this.plateId) stopPrompt(this.plateId);
    if (this.promptId) stopPrompt(this.promptId);
    this.paintFoot();
  }

  heard(nodes) {
    this.begun = true;
    // The sampler is told from a loader or a decoder by its count: the row's
    // steps for a swap, and anything longer than theirs for a picture.
    const { wanted } = this;
    const sampler = Object.values(nodes ?? {}).find((node) => node.state === "running"
      && (wanted ? node.max === wanted : (node.max ?? 0) >= 4));
    if (sampler && !(this.steps && this.steps.at >= this.steps.of)) {
      const at = sampler.value ?? 0;
      const now = Date.now();
      this.steps ??= { at: -1, of: sampler.max, first: null };
      if (at !== this.steps.at) {
        // Timed from the first step's end: that one has the model's loading in it.
        if (at >= 1 && !this.steps.first) this.steps.first = { at, when: now };
        this.steps.at = at;
        this.steps.when = now;
      }
    }
    this.paintProgress();
  }

  /** What is happening now, and how long it has been and will be. */
  progressLine() {
    const spent = clock(Date.now() - this.beganAt);
    if (this.stopped) return t("Stopping…");
    const say = (what) => t("{what} · {time} so far", { what, time: spent });
    if (!this.promptId) return say(t("Getting the picture ready"));
    if (!this.begun) return say(this.queue.remaining > 1 ? t("Waiting for the render ahead of it") : t("Starting…"));
    if (!this.steps) return say(t("Loading the models and reading the clip"));
    const { at, of, first, when } = this.steps;
    if (at >= of) return say(t("Steps done, making the file"));
    const line = say(t("Step {n} of {total}", { n: at + 1, total: of }));
    if (!first || at <= first.at) return line;
    const each = (when - first.when) / (at - first.at);
    const left = each * (of - at) - (Date.now() - when);
    return `${line} · ${t("about {time} of steps left", { time: clock(Math.max(1000, left)) })}`;
  }

  paintProgress() {
    if (!this.busy || !this.sayLine?.isConnected) return;
    this.sayLine.textContent = this.progressLine();
    const done = this.steps ? Math.max(0, this.steps.at) / this.steps.of : 0;
    this.meter.firstChild.style.width = `${done * 100}%`;
    this.meter.setAttribute("aria-valuenow", String(Math.round(done * 100)));
  }

  /** A step of the render as a picture. The render is ours by its prompt id;
   *  a frame without one is ours while our own steps are being counted, as the
   *  queue runs one thing at a time. */
  heardFrame(detail) {
    if (!this.busy || !this.promptId || !detail?.image) return;
    if (detail.prompt_id ? detail.prompt_id !== this.promptId : !this.steps) return;
    const mime = detail.mime || "image/jpeg";
    // With NVENC, KJNodes sends the step as an mp4, which an <img> cannot show.
    const tag = mime.startsWith("video/") ? "video" : "img";
    const first = this.live?.tag !== tag;
    if (first) {
      this.dropLive();
      const node = el(tag, { class: "mmc-bn-layer mmc-sw-live", draggable: "false" });
      if (tag === "video") Object.assign(node, { muted: true, loop: true, autoplay: true, playsInline: true });
      // The src is gone with the next step, so nothing in the menu would work.
      node.oncontextmenu = (event) => event.preventDefault();
      this.live = { node, tag };
    }
    const was = [this.live.width, this.live.height];
    Object.assign(this.live, { width: detail.w || was[0], height: detail.h || was[1] });
    this.live.node.src = `data:${mime};base64,${detail.image}`;
    if (first) this.paintBox();
    else if (was[0] !== this.live.width || was[1] !== this.live.height) this.fit();
  }

  showsLive() { return Boolean(this.live && this.watching); }

  dropLive() {
    if (this.live?.tag === "video") releaseVideo(this.live.node);
    this.live = null;
  }

  dropMade() {
    if (!this.player) return;
    releaseVideo(this.player);
    this.player = null;
  }

  /** Load the newest clip that was made and put it on the glass. */
  showMade() {
    this.dropMade();
    const made = this.shown();
    if (!made) return;
    this.compare = true;
    // Landed while the bench was put away: it is loaded when it comes back.
    if (!this.alive()) return;
    const player = document.createElement("video");
    player.muted = true;
    player.playsInline = true;
    player.preload = "auto";
    player.src = viewUrl(`${made.path} [output]`);
    player.addEventListener("loadeddata", () => {
      if (this.player !== player) return;
      const media = this.cutter?.media;
      const at = media ? media.currentTime - made.span[0] : 0;
      if (media && (at < 0 || at > player.duration)) media.currentTime = made.span[0];
      else if (media) this.follow(media);
      drawFrame(this.over, player, 1080);
    });
    player.addEventListener("seeked", () => { if (this.player === player) drawFrame(this.over, player, 1080); });
    this.player = player;
  }

  // ---- drawing ---------------------------------------------------------------------

  render() {
    this.paintRail();
    this.paintBox();
    this.paintFoot();
  }

  section(title, children) {
    return el("div", { class: "mmc-bn-stop" }, [
      el("div", { class: "mmc-bn-stopname", text: title }), ...children.filter(Boolean),
    ]);
  }

  paintRail() {
    if (!this.stops) return;     // read back, and not opened yet
    // A repaint under a caret would take it away: a job landing, or settings.
    const focus = this.stops.contains(document.activeElement) ? document.activeElement : null;
    const held = focus?.dataset?.field ? { field: focus.dataset.field, start: focus.selectionStart, end: focus.selectionEnd } : null;
    this.stops.replaceChildren(...[
      this.lacking(), this.clipStop(), this.whoStop(), this.withStop(),
      this.picture || this.member ? this.toldStop() : null, this.runStop(), this.moreStop(),
    ].filter(Boolean));
    if (!held) return;
    const again = this.stops.querySelector(`[data-field="${held.field}"]`);
    if (!again) return;
    again.focus();
    try { again.setSelectionRange(held.start, held.end); } catch { /* not a text field */ }
  }

  /** The files a swap cannot do without, with where they are and where they go. */
  lacking() {
    const recipe = this.recipeRow();
    const distill = this.needsDistill();
    if (!recipe || (recipe.installed && !distill)) return null;
    const file = (name, url) => el("li", {}, [
      el("a", { href: url, target: "_blank", rel: "noreferrer", text: name }),
      el("span", { text: t("goes in models/{folder}", { folder: "loras" }) }),
    ]);
    return this.section(t("Not installed yet"), [
      el("ul", { class: "mmc-sw-files" }, [
        recipe.installed ? null : file(recipe.needs, `https://huggingface.co/${recipe.source}`),
        !distill ? null : file("minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors",
          "https://huggingface.co/drbaph/MiniMax-H3-Turbo-Lora-ComfyUI"),
      ].filter(Boolean)),
      el("button", {
        class: "mmc-bn-verb", text: t("Look again"),
        onclick: () => this.lookAgain(),
      }),
    ]);
  }

  clipStop() {
    const line = [];
    if (this.natural) line.push(`${this.natural.width}×${this.natural.height}`);
    const whole = this.cutFrom();
    if (this.length()) line.push(whole ? t("{length} of {whole}", { length: formatTime(this.length()), whole: formatTime(whole) })
      : formatTime(this.length()), t("{n} frames", { n: this.frames() }));
    const least = this.status?.min_frames;
    return this.section(t("The clip"), [
      this.source
        ? el("div", { class: "mmc-bn-file" }, [
            el("span", { class: "mmc-bn-filename", text: this.source.path.replace(/ \[\w+\]$/, "").split("/").pop(), title: this.source.path }),
            el("span", { class: "mmc-bn-filenote", text: line.join(" · ") }),
          ])
        : el("p", { class: "mmc-bn-empty", text: t("One continuous shot, up to 15 seconds.") }),
      whole ? el("p", { class: "mmc-sw-hint", text: t("Only {from} – {to} is swapped, and the new file is that long. Move it on the bar.",
        { from: formatTime(this.trim.start), to: formatTime(this.trim.end) }) }) : null,
      this.source && least && this.length() && this.frames() < least
        ? el("p", { class: "mmc-bn-needs open", text: t("Short: H3 was trained on clips of {seconds} seconds and up.",
            { seconds: Math.round(least / this.status.fps) }) }) : null,
      el("button", {
        class: "mmc-bn-verb", disabled: this.uploading || Boolean(this.busy) || null, onclick: () => this.browse(),
      }, [icon("folder", 14), el("span", {
        text: this.uploading ? t("Uploading…") : this.source ? t("Change the clip") : t("Choose a clip"),
      })]),
    ]);
  }

  whoStop() {
    const clicks = this.status?.segment === true;
    const hint = this.picking ? t("Looking at who you clicked…")
      : this.who.trim() ? null
        : this.outline ? (this.alone ? t("There is nobody else in the picture, so nothing has to be said.")
            : t("Say who that is, in a few words. What they wear works best."))
          : clicks ? t("Click a person in the clip. With one person in it you can skip this.")
            : t("Say who to replace. With one person in the clip you can skip this.");
    this.whoField = el("textarea", {
      class: "mmc-bn-text mmc-sw-who", rows: "2", "data-field": "who", value: this.who,
      placeholder: t("the man on the left in the grey coat"),
      "aria-label": t("Who is replaced"),
      onkeydown: (event) => event.stopPropagation(),
      oninput: (event) => { this.who = event.target.value; this.paintFoot(); this.paintStale(); },
    });
    this.whoField.value = this.who;
    return this.section(t("Replace"), [
      this.source ? this.whoField : null,
      hint ? el("p", { class: "mmc-sw-hint" }, [this.picking ? spinner() : null, el("span", { text: hint })]) : null,
      this.source && !clicks && this.status
        ? el("p", { class: "mmc-bn-needs", text: t("Clicking needs a SAM 3 checkpoint in models/checkpoints.") }) : null,
      this.outline || this.who ? el("button", {
        class: "mmc-bn-verb", text: t("Pick somebody else"), disabled: Boolean(this.busy) || null,
        title: t("Clears this, so you can click again."),
        onclick: () => { this.forgetPick(); this.compare = false; this.render(); },
      }) : null,
    ]);
  }

  withStop() {
    const face = (row) => {
      const on = this.member?.row.id === row.id;
      return el("button", {
        class: `mmc-sw-face${on ? " on" : ""}`, "aria-pressed": on, disabled: Boolean(this.busy) || null, title: `@${row.name}`,
        onclick: () => this.useMember(row),
      }, [
        row.portrait ? el("img", { src: viewUrl(row.portrait, { preview: true }), alt: "", draggable: "false" }) : icon("face", 18),
        el("span", { text: `@${row.name}` }),
      ]);
    };
    const own = this.picture && !this.member;
    const bare = this.member && !this.picture;
    const draws = bare ? drawnOn(this.member.body.cast)[0] : null;
    return this.section(t("With"), [
      el("div", { class: "mmc-sw-cast" }, [
        ...this.cast.map(face),
        own ? el("button", { class: "mmc-sw-face on", "aria-pressed": true, onclick: () => this.choosePicture() }, [
          el("img", { src: stillUrl({ path: this.picture.path, kind: "image" }), alt: "", draggable: "false" }),
          el("span", { text: t("A picture") }),
        ]) : null,
        el("button", {
          class: "mmc-sw-face add", title: t("A picture of somebody who is not in your cast"),
          disabled: Boolean(this.busy) || null, onclick: () => this.choosePicture(),
        }, [icon("plus", 18), el("span", { text: own ? t("Another") : t("A picture") })]),
      ].filter(Boolean)),
      this.pictures.length > 1 ? el("div", { class: "mmc-sw-shots" }, this.pictures.map((picture) => el("button", {
        class: picture === this.picture ? "on" : "", "aria-pressed": picture === this.picture,
        title: t("Swap them in from this picture"), disabled: Boolean(this.busy) || null,
        onclick: () => { this.picture = picture; this.changed(); },
      }, [el("img", { src: viewUrl(picture.path, { preview: true, crop: picture.crop }), alt: "", draggable: "false" })]))) : null,
      bare ? el("p", { class: "mmc-sw-hint", text: this.worn.length
        ? t("No picture, so their LoRA alone says who they are. A picture usually comes closer.")
        : draws ? t("Their LoRA is for {model}, which H3 cannot wear. Make a picture with it, or add one.", { model: draws.label })
          : t("No picture and no LoRA for H3, so their words alone say who they are.") }) : null,
      draws ? el("button", {
        class: "mmc-bn-verb", disabled: Boolean(this.busy) || null, onclick: () => this.makePicture(draws.id),
        title: t("Draws them once on {model}, with the LoRA they wear there.", { model: draws.label }),
      }, [this.busy === "still" ? spinner() : icon("image", 14), el("span", {
        text: this.busy === "still" ? t("Drawing them…") : t("Make a picture of them") })]) : null,
      bare ? el("button", { class: "mmc-bn-verb", disabled: Boolean(this.busy) || null, onclick: () => this.choosePicture(true) },
        [icon("folder", 14), el("span", { text: t("Add a picture") })]) : null,
      this.worn.length ? el("label", { class: "mmc-bn-switch", title: this.worn.map((entry) => entry.name).join("\n") }, [
        el("input", { type: "checkbox", checked: this.wear || null, disabled: Boolean(this.busy) || null,
          onchange: (event) => { this.wear = event.target.checked; this.changed(); } }),
        el("span", { text: t("Wear their LoRA") }),
      ]) : null,
      this.picture && this.status?.cutout ? el("label", {
        class: "mmc-bn-switch",
        title: t("Takes them off the background of their picture, so that nothing of it gets into the clip."),
      }, [
        el("input", { type: "checkbox", checked: this.cut || null, disabled: Boolean(this.busy) || null,
          onchange: (event) => { this.cut = event.target.checked; this.changed(); } }),
        el("span", { text: t("Cut them out") }),
      ]) : null,
    ]);
  }

  toldStop() {
    const model = chosenModel();
    const chip = (look, at) => el("span", { class: "mmc-restyle-chip" }, [
      el("span", { text: look }),
      el("button", {
        class: "mmc-restyle-x", text: "×", "aria-label": t("Remove {what}", { what: look }),
        onclick: () => { this.looks.splice(at, 1); this.changed(); },
      }),
    ]);
    const add = () => {
      const look = this.draft.trim();
      if (!look) return;
      this.draft = "";
      this.looks.push(...look.split(",").map((part) => part.trim()).filter(Boolean));
      this.changed();
    };
    return this.section(t("What the model is told"), [
      el("div", { class: "mmc-bn-opts", role: "group", "aria-label": t("Gender") }, GENDERS.map((gender) => el("button", {
        class: `mmc-bn-opt${gender === this.gender ? " on" : ""}`, "aria-pressed": gender === this.gender,
        text: t(GENDER_LABEL[gender]), onclick: () => { this.gender = gender; this.changed(); },
      }))),
      this.describing
        ? el("p", { class: "mmc-sw-hint" }, [spinner(), el("span", { text: t("Writing what they look like…") })])
        : el("div", { class: "mmc-restyle-chips mmc-sw-looks" }, [
            ...this.looks.map(chip),
            el("input", {
              type: "text", class: "mmc-restyle-add", "data-field": "add", value: this.draft, placeholder: t("+ how they look"),
              "aria-label": t("Add how they look"),
              onkeydown: (event) => { event.stopPropagation(); if (event.key === "Enter") add(); },
              oninput: (event) => { this.draft = event.target.value; this.paintFoot(); this.paintStale(); },
            }),
          ]),
      !this.looks.length && !this.describing && (this.picture || this.wearing().length)
        ? el("p", { class: "mmc-sw-hint", text: t("You can leave this empty. Saying what they look like, head to foot, can bring the likeness closer.") }) : null,
      !this.picture ? null : model
        ? el("button", {
            class: "mmc-bn-verb", disabled: this.describing || Boolean(this.busy) || null,
            text: this.looks.length ? t("Write again") : t("Write it from the picture"), onclick: () => this.describe(),
          })
        : el("button", {
            class: "mmc-bn-verb", text: t("Choose a model to write it"),
            onclick: (event) => openSettings(event.currentTarget, () => { if (this.alive()) this.paintRail(); }),
          }),
      this.member && this.wrote && this.looks.length ? el("button", {
        class: "mmc-bn-verb", disabled: this.kept || null, onclick: () => this.keepWords(),
        text: this.kept ? t("Kept with @{name}", { name: this.member.row.name })
          : t("Keep these with @{name}", { name: this.member.row.name }),
      }) : null,
    ]);
  }

  /** The model, the sampler and the size: the shot's, until changed here. */
  runStop() {
    if (!this.run || !this.status) return null;
    return this.section(t("What it runs on"), Setup.setupControls({
      run: this.run, start: this.start, shot: Boolean(this.shot && !["family", "none"].includes(this.start.why)),
      recipe: this.recipeRow(), status: this.status, onChange: () => { if (this.alive()) this.changed(); },
    }));
  }

  moreStop() {
    if (!this.status) return null;
    const installed = this.status.recipes.filter((row) => row.installed);
    const readout = el("span", { class: "mmc-bn-value", text: Number(this.strength ?? 1).toFixed(2) });
    const fold = el("details", {
      class: "mmc-sw-more", ontoggle: (event) => { this.unfolded = event.target.open; },
    }, [
      el("summary", { text: t("Strength and seed") }),
      installed.length > 1 ? el("div", { class: "mmc-bn-list" }, installed.map((row) => el("button", {
        class: `mmc-bn-pick${row.key === this.recipe ? " on" : ""}`, "aria-pressed": row.key === this.recipe,
        onclick: () => {
          const author = this.run && Setup.isAuthors(this.run, this.recipeRow());
          this.recipe = row.key;
          this.strength = row.strength;
          if (author) Object.assign(this.run, Setup.authors(row, this.run.row));
          this.changed();
        },
      }, [el("span", { class: "mmc-bn-pickname", text: row.label })]))) : null,
      el("div", { class: "mmc-bn-dial", title: t("How strongly the swap LoRA is applied. 1 is what its author uses.") }, [
        el("div", { class: "mmc-bn-diallabel" }, [el("span", { text: t("Strength") }), readout]),
        el("input", {
          type: "range", class: "mmc-bn-range", min: "0.5", max: "1.3", step: "0.05", value: String(this.strength ?? 1),
          "aria-label": t("Strength"),
          oninput: (event) => {
            this.strength = Number(event.target.value);
            readout.textContent = this.strength.toFixed(2);
            this.paintFoot();
            this.paintStale();
          },
        }),
      ]),
      el("div", { class: "mmc-bn-dial" }, [
        el("div", { class: "mmc-bn-diallabel" }, [el("span", { text: t("Seed") })]),
        el("div", { class: "mmc-sw-seed" }, [
          el("input", {
            class: "mmc-bn-text", inputmode: "numeric", value: String(this.seed), "data-field": "seed", "aria-label": t("Seed"),
            onkeydown: (event) => event.stopPropagation(),
            // As it is typed: a repaint on the way out would take the button
            // from under the press that caused it.
            oninput: (event) => {
              const next = Number(event.target.value);
              if (event.target.value.trim() && Number.isSafeInteger(next) && next >= 0) this.seed = next;
              this.paintFoot();
              this.paintStale();
            },
          }),
          el("button", { class: "mmc-bn-second", title: t("Another seed"), "aria-label": t("Another seed"),
            onclick: () => { this.seed = freshSeed(); this.changed(); } }, [icon("dice", 16)]),
        ]),
      ]),
    ].filter(Boolean));
    fold.open = this.unfolded === true;
    return this.section(t("More"), [fold]);
  }

  paintBox() {
    if (!this.box) return;
    const live = this.showsLive();
    this.box.classList.toggle("bare", !this.source && !live);
    const made = this.shown();
    if (this.live) {
      this.flip.style.display = this.source ? "" : "none";
      this.flip.textContent = live ? t("Show the clip") : t("Show the preview");
    }
    if (live) {
      this.frame.classList.remove("solo", "mmc-sw-aim");
      this.under = this.over = this.line = this.dots = null;
      this.frame.replaceChildren(this.live.node, el("span", { class: "mmc-bn-tag left", text: t("Preview") }));
      if (this.live.tag === "video") this.live.node.play().catch(() => {});
      this.fit();
      this.paintStale();
      return;
    }
    if (!this.live) {
      this.flip.style.display = made && this.source ? "" : "none";
      this.flip.textContent = this.compare ? t("Show the clip alone") : t("Compare");
    }
    if (!this.source) {
      this.frame.classList.remove("solo", "mmc-sw-aim");
      this.frame.style.width = this.frame.style.height = "";
      this.frame.replaceChildren(el("div", { class: "mmc-bn-drop" }, [
        icon("swapPeople", 40),
        el("p", { class: "mmc-bn-dropline", text: t("Drop a clip here") }),
        el("p", { class: "mmc-bn-dropnote", text: t("Then click who to replace, and pick who takes their place.") }),
      ]));
      this.under = this.over = this.line = this.dots = null;
      return;
    }
    const compare = this.compare && made;
    this.frame.classList.toggle("solo", !compare);
    this.frame.classList.toggle("mmc-sw-aim", !compare && this.status?.segment === true);
    this.under = el("canvas", { class: "mmc-bn-layer mmc-sw-layer" });
    this.over = el("canvas", { class: "mmc-bn-layer mmc-bn-over-layer mmc-sw-layer" });
    // The line comes as an alpha and is coloured here, so it is the theme's amber.
    this.line = this.outline ? el("div", { class: "mmc-sw-line" }) : null;
    if (this.line) this.line.style.setProperty("--mmc-line-mask", `url("${this.outline}")`);
    this.dots = el("div", { class: "mmc-sw-dots" }, this.points.map((point) => {
      const dot = el("span", { class: point.include ? "" : "not" });
      dot.style.left = `${point.x * 100}%`;
      dot.style.top = `${point.y * 100}%`;
      return dot;
    }));
    this.frame.replaceChildren(...[
      this.under,
      ...(compare ? [
        this.over,
        el("div", { class: "mmc-bn-seam" }, [el("span", { class: "mmc-bn-grip" }, [icon("swap", 14)])]),
        el("span", { class: "mmc-bn-tag left", text: t("Footage") }),
        el("span", { class: "mmc-bn-tag right", text: made === this.test ? t("Test") : t("Swapped") }),
      ] : [this.line, this.dots]),
    ].filter(Boolean));
    this.frame.style.setProperty("--mmc-seam", `${(this.seam * 100).toFixed(2)}%`);
    this.fit();
    const media = this.cutter?.media;
    if (media?.videoWidth) this.onFrame(media);
    if (compare && this.player) drawFrame(this.over, this.player, 1080);
    this.paintStale();
  }

  /** What is on the glass was made from other settings than the rail now says.
   *  It stays, cooled, as the thing the next one is compared with. */
  paintStale() {
    if (!this.box) return;
    const made = this.shown();
    this.box.classList.toggle("held", Boolean(this.compare && made && !this.current(made)));
  }

  dragSeam(event) {
    event.preventDefault();
    const move = (at) => {
      const box = this.frame.getBoundingClientRect();
      if (!box.width) return;
      this.seam = Math.max(0, Math.min(1, (at.clientX - box.left) / box.width));
      this.frame.style.setProperty("--mmc-seam", `${(this.seam * 100).toFixed(2)}%`);
    };
    move(event);
    this.frame.setPointerCapture(event.pointerId);
    const up = () => {
      this.frame.removeEventListener("pointermove", move);
      this.frame.removeEventListener("pointerup", up);
      this.frame.removeEventListener("pointercancel", up);
    };
    this.frame.addEventListener("pointermove", move);
    this.frame.addEventListener("pointerup", up);
    this.frame.addEventListener("pointercancel", up);
  }

  /** The glass takes the shape of what is on it: the footage alone, or the
   *  canvas the swap was made at, which the footage is then cropped to. */
  fit() {
    if (!this.box) return;
    const live = this.showsLive();
    if (!this.source && !live) return;
    const made = this.compare ? this.shown() : null;
    const shape = live && this.live.width && this.live.height ? this.live : made ? { width: made.canvas[0], height: made.canvas[1] } : this.natural ?? { width: 16, height: 9 };
    const room = this.box.getBoundingClientRect();
    if (!room.width || !room.height) return;
    const scale = Math.min(room.width / shape.width, room.height / shape.height);
    this.frame.style.width = `${Math.round(shape.width * scale)}px`;
    this.frame.style.height = `${Math.round(shape.height * scale)}px`;
  }

  paintFoot() {
    if (!this.foot) return;
    const missing = this.missing();
    const off = Boolean(missing) || Boolean(this.busy) || !this.status || null;
    const tested = this.current(this.test);
    const done = this.current(this.result);
    const button = (test, lit, text, before) => el("button", {
      class: lit ? "mmc-bn-run" : "mmc-bn-second", disabled: off, title: missing ?? "",
      onclick: () => { before?.(); this.make(test); }, text,
    });
    const another = () => { this.seed = freshSeed(); this.changed(); };
    const presses = this.busy ? [
      el("button", { class: "mmc-bn-second", text: t("Stop"), disabled: this.stopped || null, onclick: () => this.stop() }),
      el("button", { class: "mmc-bn-run busy", disabled: true }, [spinner(), el("span", { text: this.runLabel() })]),
    ] : done ? [
      button(false, false, t("Swap again with another seed"), another),
    ] : tested ? [
      button(true, false, t("Test another seed"), another),
      button(false, true, this.trim ? t("Swap these {seconds} seconds", { seconds: Math.round(this.length()) }) : t("Swap the whole clip")),
    ] : [
      el("button", { class: "mmc-sw-skip", disabled: off, text: t("Skip the test"), onclick: () => this.make(false) }),
      button(true, true, t("Test")),
    ];
    this.sayLine = this.busy ? el("span", { class: "mmc-sw-say" }) : null;
    this.meter = this.busy ? el("div", {
      class: "mmc-sw-meter", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": t("Progress"),
    }, [el("i")]) : null;
    this.foot.replaceChildren(...[
      this.busy ? el("div", { class: "mmc-sw-progress" }, [this.sayLine, this.meter]) : this.error ? el("span", { class: "mmc-bn-bad", text: this.error })
        : el("span", { class: "mmc-sw-say", text: this.footLine(missing, tested, done) }),
      this.busy ? null : el("span", { class: "mmc-bn-gap" }), ...presses,
    ].filter(Boolean));
    this.paintProgress();
    this.paintResult();
  }

  footLine(missing, tested, done) {
    if (missing) return this.source ? missing : "";
    if (done) return "";
    if (tested) return t("This one is made at full size, so its details will differ from the test.");
    return t("The test is the first {seconds} seconds, small.",
      { seconds: Math.round(Math.min(this.length() || 99, this.status.test_frames / this.status.fps)) });
  }

  runLabel() {
    if (this.stopped) return t("Stopping…");
    if (this.busy === "still") return t("Drawing them…");
    return this.busy === "test" ? t("Testing…") : t("Swapping…");
  }

  paintResult() {
    const made = this.result;
    this.resultRow.classList.toggle("on", Boolean(made));
    if (!made) { this.resultRow.replaceChildren(); return; }
    const file = { path: `${made.path} [output]`, kind: "video" };
    const name = made.path.split("/").pop();
    const door = (id, label, does, go, lead = false) => el("button", {
      class: `mmc-bn-door${lead ? " lead" : ""}${this.sentTo.has(id) ? " done" : ""}`, onclick: go,
    }, [
      el("span", { class: "mmc-bn-doorname", text: label }),
      el("span", { class: "mmc-bn-doordoes", text: this.sentTo.has(id) ? t("Sent. The file is on the shelf either way.") : does }),
    ]);
    const sent = (id) => { this.sentTo.add(id); if (this.alive()) this.paintResult(); };
    this.resultRow.replaceChildren(
      el("div", { class: "mmc-bn-outword" }, [
        el("span", { class: "mmc-bn-outname", text: name, title: name }),
        el("span", { class: "mmc-bn-outnote", text:
          `${made.canvas[0]}×${made.canvas[1]} · ${formatTime(made.span[1] - made.span[0])}` }),
      ]),
      el("span", { class: "mmc-bn-gap" }),
      el("div", { class: "mmc-bn-doors" }, [
        door("place", t("Put it on the timeline"), t("As footage, in a piece you have or a new one."),
          () => openPlace({ path: file.path, name, clip: true, done: () => sent("place") }), this.current(made)),
        ...this.targets.filter((target) => !target.kinds || target.kinds.includes("video")).map((target) =>
          door(target.id, target.label, target.does ?? "", () => {
            target.take(file);
            sent(target.id);
            if (target.closeOnSend) this.close();
          })),
        el("button", { class: "mmc-up-open", text: t("Upscale"), title: t("Open it on the upscale bench."),
          onclick: () => openUpscale({ source: file, targets: this.targets }) }),
        el("button", { class: "mmc-up-open", text: t("Look at it"), title: t("Open it in the viewer, at its own pixels."),
          onclick: () => openLoupe({ source: file }) }),
        el("button", { class: "mmc-up-open", text: t("Download"), title: t("Save it to this computer's Downloads folder."),
          onclick: () => download(file.path) }),
      ]),
    );
  }
}

globalThis.addEventListener?.("pagehide", () => { if (recalled) remember(); });
// Once every module is there, and not when the bench is first opened: a step
// that lands before that would be missed.
setTimeout(recall);
