// Splats: a picture of a thing, or footage of a place, made into a gaussian splat.
//
// The room is the image-to-3D tool's shape (`lift.js`) — a stage you turn the
// result on, a drawer of settings beside it, the build along its foot — and
// for the same reason: a splat is walked around, not compared on a light box.
// What is on the stage is `splatview.js`, a WebGL2 splat renderer of its own,
// because three.js draws triangles and a splat has none.
//
// **Two modes, said up front, because they promise different things.**
// Object reads one picture and invents the sides it cannot see (TripoSplat, or
// Idol). Scene reads a clip or several photographs of one place and invents
// nothing: COLMAP or DA3 poses the frames (`posesWith`: real footage is
// COLMAP's, a generated clip DA3's) and gsplat fits a splat to them. The mode
// switch is the first thing in the drawer and the empty stage says which
// promise is being made.
//
// **gsplat is optional, and the room installs it.** Scene needs it and Object
// does not, so the readiness card is only on the Scene side: ready, or a
// sentence and a button that fixes it — Install, or Build its kernels — and
// under every button the one line that does the same by hand, with a Copy.
// Without an NVIDIA GPU the card says so and offers nothing it cannot do.
//
// **A build is watched, not waited for.** The job says what it is doing on the
// websocket (`creator/splat.py`, `_say`), and what it has so far is on the
// stage: the splat itself, a snapshot every few seconds, turning slowly and
// always yours to turn (`splatlive.js`). When the finished one arrives the view
// glides to where it opens. Where the viewer could not start, the trainer's own
// small render stands in for it.

import { el, icon, mark, dragsFiles, mountOverlay, keepScroll, copyText, spinner } from "./dom.js";
import { upload, outputUrl, thumbUrl, revealFolder, download, splatStatus, splatShelf, splatRun,
         splatInstall, viewUrl } from "./api.js";
import { api } from "../../../scripts/api.js";
import { SplatLive } from "./splatlive.js";
import { openPicker } from "./picker.js";
import { t } from "./i18n.js";
import { stopPrompt, watch as watchQueue } from "./queue.js";

/** Where a dropped file is uploaded to, under input/. */
const SUBFOLDER = "continuity/splat";
/** Where a still of the stage is written, to be cited with @. */
const SHOTS = "continuity/splat/shots";
const PREFS_KEY = "mmc.splat";

const MODES = ["object", "scene"];
const DEFAULTS = { mode: "object", model: "triposplat", background: "remove", quality: "standard",
                   cameras: "auto", gaussians: 262144, seed: 46 };
const GAUSSIANS = [131072, 262144, 524288, 1048576];
const MAX_PHOTOS = 500;
const MIN_VIEWS = 4;

/** What each stage of the job is called on the foot. */
const STAGE_WORDS = {
  cutout: () => t("Cutting out the subject"),
  load: () => t("Loading the models"),
  encode: () => t("Reading the picture"),
  sample: (m) => (m.step ? t("Sampling the splat — step {step} of {steps}", { step: m.step, steps: m.steps }) : t("Sampling the splat")),
  decode: () => t("Decoding the gaussians"),
  frames: () => t("Choosing the sharpest frames"),
  features: (m) => t("COLMAP — reading picture {done} of {total}", { done: m.done, total: m.total }),
  match: (m) => t("COLMAP — comparing pair {done} of {total}", { done: m.done, total: m.total }),
  map: (m) => t("COLMAP — placing camera {done} of {total}", { done: m.done, total: m.total }),
  flatten: () => t("COLMAP — taking out the lens distortion"),
  pose: (m) => t("Posing {n} views with Depth Anything 3", { n: m.views ?? "" }),
  train: () => t("Training"),
  save: () => t("Writing the files"),
};

const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1000)}k` : String(n));
const seconds = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s`);

let open = null;

/**
 * Open the room. `source` is an asset (`{path, kind}`) to start from — the
 * piece's still or its take; a clip opens on Scene, a picture on Object.
 * `back` puts the dashboard up again from the wordmark.
 */
export function openSplat(options = {}) {
  open?.close();
  return new Promise((resolve) => {
    open = new SplatRoom(options, resolve);
    open.mount();
  });
}

/** The request a build sends, from the room's state. Exported for the suite. */
export function requestOf(settings, sources, token) {
  const body = {
    mode: settings.mode, model: settings.model, background: settings.background,
    quality: settings.quality, cameras: settings.cameras, gaussians: settings.gaussians, seed: settings.seed,
    sources: sources.map((source) => source.path), kinds: sources.map((source) => source.kind),
    token,
  };
  if (sources[0]?.name) body.name = sources[0].name;
  return body;
}

/** Why Build cannot be pressed yet, or null. Exported for the suite. */
export function blocker(settings, sources, status) {
  if (!sources.length) return settings.mode === "object" ? t("Add a picture of the thing.") : t("Add a clip or some pictures of the place.");
  if (settings.mode === "object") {
    if (sources.length !== 1 || sources[0].kind !== "image") return t("Object builds from one picture.");
  } else {
    const clips = sources.filter((source) => source.kind === "video").length;
    if (clips && sources.length > 1) return t("A scene is one clip or several pictures, not both.");
    if (!clips && sources.length < MIN_VIEWS) return t("A scene needs at least {n} pictures of the same place.", { n: MIN_VIEWS });
    if (sources.length > MAX_PHOTOS) return t("At most {n} pictures.", { n: MAX_PHOTOS });
    if (status?.gsplat && status.gsplat.state !== "ready") return t("gsplat is not ready yet.");
    if (settings.cameras === "colmap" && status?.colmap && status.colmap.state !== "ready") return t("COLMAP is not ready yet.");
  }
  if (status?.models) {
    const absent = needs(settings).filter((role) => status.models[role] && !status.models[role].found);
    if (absent.length) return t("Some models are missing.");
  }
  return null;
}

/** The model roles a request needs — the frontend's half of `splat.needs`. */
export function needs(settings) {
  if (settings.mode === "scene") return settings.cameras === "colmap" ? [] : ["da3"];
  const roles = [settings.model, `${settings.model}_decoder`, "dino", "flux2_vae"];
  if (settings.background === "remove") roles.push("cutout");
  return roles;
}

/** Who works out a scene's cameras — the frontend's half of `splat.poser`.
 *  What this ComfyUI rendered is DA3's; what was brought in is COLMAP's. */
export function posesWith(settings, sources, installed) {
  if (settings.cameras !== "auto") return settings.cameras;
  return installed && !sources.some((source) => source.path.endsWith("[output]")) ? "colmap" : "da3";
}

class SplatRoom {
  constructor(options, resolve) {
    this.resolve = resolve;
    this.back = options.back ?? null;
    this.settings = { ...DEFAULTS, ...this.remembered() };
    this.sources = [];
    const source = options.source;
    if (source?.path && (source.kind === "image" || source.kind === "video")) {
      this.sources = [{ path: source.path, kind: source.kind }];
      this.settings.mode = source.kind === "video" ? "scene" : "object";
    }
    this.status = null;
    this.shelf = [];
    this.view = null;
    this.running = false;
    this.promptId = null;
    this.progress = 0;
    this.stage = null;              // the last line the job said
    this.picture = null;            // the training preview, as a data URL
    this.result = null;             // the splat on the stage, as the job or the shelf described it
    this.error = null;
    this.began = null;
    this.queue = { remaining: 0, running: false };
    this.token = null;
  }

  remembered() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
      return Object.fromEntries(Object.entries(saved).filter(([key]) => key in DEFAULTS && key !== "mode"));
    } catch { return {}; }
  }

  remember() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.settings)); } catch { /* private mode */ }
  }

  // ---- the room ---------------------------------------------------------------

  mount() {
    this.glass = el("div", { class: "mmc-sp-glass" });
    this.live = new SplatLive();
    this.trainShot = el("img", { class: "mmc-sp-trainshot", alt: "", hidden: true });
    this.empty = el("div", { class: "mmc-sp-empty" });
    this.toolsBox = el("div", { class: "mmc-sp-tools" });
    this.toastBox = el("div", { class: "mmc-sp-toast", role: "status" });
    this.stageLine = el("div", { class: "mmc-sp-stageline" });
    this.bar = el("div", { class: "mmc-sp-bar" }, [el("i")]);
    this.runButton = el("button", { class: "mmc-sp-run", onclick: () => this.press() });
    this.note = el("div", { class: "mmc-sp-note" });
    const stageBox = el("section", { class: "mmc-sp-stage", "aria-label": t("Splat viewer") }, [
      this.trainShot, this.live.behind, this.glass, this.live.front, this.empty, this.live.pair, this.toolsBox, this.toastBox,
      el("div", { class: "mmc-sp-foot" }, [
        el("div", { class: "mmc-sp-progress" }, [this.stageLine, this.live.line, this.bar]),
        el("div", { class: "mmc-sp-go" }, [this.runButton, this.note]),
      ]),
    ]);

    this.drawerBody = keepScroll(el("div", { class: "mmc-sp-drawer-body" }));
    this.out = el("div", { class: "mmc-sp-out" });
    const drawer = el("aside", { class: "mmc-sp-drawer", "aria-label": t("Settings") }, [this.drawerBody, this.out]);

    this.sheet = el("div", { class: "mmc-sp" }, [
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
        el("span", { class: "mmc-bn-here", text: t("Splats") }),
        el("span", { class: "mmc-bn-gap" }),
        el("button", { class: "mmc-close", text: "✕", title: t("Close"), onclick: () => this.close() }),
      ]),
      el("div", { class: "mmc-sp-room" }, [stageBox, drawer]),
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
        this.takeFiles([...(event.dataTransfer?.files ?? [])]);
      },
    }, [this.sheet]);

    this.unmount = mountOverlay(this.overlay, () => this.close());
    this.unwatchQueue = watchQueue((state) => {
      this.queue = state;
      if (this.overlay.isConnected) this.paintRun();
    });
    this.onSay = ({ detail }) => this.heard(detail);
    api.addEventListener("continuity_splat", this.onSay);
    this.render();
    this.boot();
  }

  async boot() {
    try {
      const { SplatView } = await import("./splatview.js");
      if (!this.overlay.isConnected) return;
      this.view = new SplatView(this.glass);
      this.live.attach(this.view);
    } catch (error) {
      console.error("[Continuity] the splat viewer could not start", error);
      this.error = t("The viewer could not start: {message}", { message: String(error.message || error) });
    }
    await this.refresh();
  }

  async refresh() {
    try {
      const [status, shelf] = await Promise.all([splatStatus(), splatShelf().catch(() => [])]);
      this.status = status;
      this.shelf = shelf;
    } catch (error) {
      this.error ??= String(error.message || error);
    }
    if (!this.overlay.isConnected) return;
    this.render();
    // An install started in another tab, or before a reload, is still running:
    // look again until it is not.
    clearTimeout(this.poll);
    if ((this.status?.gsplat?.state === "busy" || this.status?.colmap?.state === "busy") && !this.installing) {
      this.poll = setTimeout(() => this.refresh(), 5000);
    }
  }

  close() {
    if (open === this) open = null;
    clearTimeout(this.poll);
    clearInterval(this.clock);
    clearTimeout(this.toastTimer);
    api.removeEventListener("continuity_splat", this.onSay);
    this.unwatchQueue?.();
    this.view?.dispose();
    this.view = null;
    this.unmount?.();
    this.resolve?.();
  }

  render() {
    this.paintEmpty();
    this.paintTools();
    this.paintDrawer();
    this.paintRun();
    this.paintOut();
  }

  toast(text) {
    this.toastBox.textContent = text;
    this.toastBox.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastBox.classList.remove("show"), 2600);
  }

  // ---- the stage ----------------------------------------------------------------

  paintEmpty() {
    const showing = this.result || this.picture || this.running;
    this.empty.hidden = Boolean(showing);
    if (showing) return;
    const object = this.settings.mode === "object";
    this.empty.replaceChildren(
      el("b", { text: object ? t("One picture, all the way round") : t("A place, from footage of it") }),
      el("span", {
        text: object
          ? t("Drop a picture of one thing. TripoSplat cuts it out and builds it as a splat; the sides the picture does not show are its guess.")
          : t("Drop a clip that moves through a place, or photographs of it. COLMAP or Depth Anything 3 finds where each frame was taken from and gsplat trains a splat to match them. Nothing is invented: what the camera never saw is not there."),
      }),
    );
  }

  paintTools() {
    const has = Boolean(this.result && this.view);
    this.toolsBox.hidden = !has;
    if (!has) return;
    this.toolsBox.replaceChildren(
      el("button", { class: "mmc-sp-chip", onclick: () => this.view?.reset() }, [el("span", { text: t("Reset view") })]),
      el("button", { class: "mmc-sp-chip", onclick: () => this.still() }, [el("span", { text: t("Take a still") })]),
    );
  }

  /** Put a splat on the stage. `built` is one that was being watched until now. */
  async show(result, built = false) {
    if (built) this.live.end();
    else { this.live.reset(); this.view?.clear(); }
    this.result = result;
    this.picture = null;
    this.trainShot.hidden = true;
    this.render();
    const file = result?.files?.view;
    if (!file || !this.view) return;
    try {
      await this.view.load(outputUrl(file), {
        mode: result.mode, camera: result.camera ?? null, glide: built,
        onProgress: (fraction) => { this.stageLine.textContent = t("Loading the splat — {p}%", { p: Math.round(fraction * 100) }); },
      });
      this.stageLine.textContent = "";
      this.paintRun();
    } catch (error) {
      this.toast(String(error.message || error));
    }
  }

  async still() {
    const blob = await this.view?.snapshot();
    if (!blob) return;
    try {
      const name = `${this.result?.name ?? "splat"}-still.png`;
      const asset = await upload(new File([blob], name, { type: "image/png" }), SHOTS);
      this.toast(t("Still written to input/{path}", { path: asset.path }));
    } catch (error) {
      this.toast(String(error.message || error));
    }
  }

  // ---- the drawer -------------------------------------------------------------------

  paintDrawer() {
    const s = this.settings;
    const object = s.mode === "object";
    const parts = [
      this.segment(t("What it is"), MODES.map((mode) => ({
        value: mode, label: mode === "object" ? t("Object") : t("Scene"),
      })), s.mode, (mode) => this.setMode(mode)),
      el("p", { class: "mmc-sp-hint", text: object
        ? t("One picture of one thing. Generative: the back is a guess.")
        : t("A clip, or 4 to {n} pictures of one place. Reconstructed: nothing is made up.", { n: MAX_PHOTOS }) }),
      this.sourcesField(),
    ];
    if (object) {
      parts.push(
        this.segment(t("Model"), [
          { value: "triposplat", label: "TripoSplat" },
          { value: "idol", label: "Idol" },
        ], s.model, (model) => this.set({ model }),
        s.model === "idol" ? t("Comfy-Org's fine-tune: a sharper read on stylised characters and props.") : t("VAST-AI's model, best on stylised objects.")),
        this.segment(t("Background"), [
          { value: "remove", label: t("Remove it") },
          { value: "keep", label: t("Already cut out") },
        ], s.background, (background) => this.set({ background }),
        s.background === "keep" ? t("The picture's own transparency is the cut-out.") : null),
        this.segment(t("Density"), GAUSSIANS.map((n) => ({ value: n, label: count(n) })), s.gaussians,
          (gaussians) => this.set({ gaussians }),
          t("262k is the model's own density. More is denser, not more detailed.")),
        this.seedField(),
      );
    } else {
      const who = posesWith(s, this.sources, this.status?.colmap?.state === "ready");
      const q = this.status?.quality?.[who]?.[s.quality];
      parts.push(
        this.segment(t("Cameras"), [
          { value: "auto", label: t("Auto") },
          { value: "colmap", label: "COLMAP" },
          { value: "da3", label: "Depth Anything" },
        ], s.cameras, (cameras) => this.set({ cameras }), this.camerasNote(who)),
        this.colmapCard(),
        this.segment(t("Quality"), [
          { value: "draft", label: t("Draft") },
          { value: "standard", label: t("Standard") },
          { value: "high", label: t("High") },
        ], s.quality, (quality) => this.set({ quality }),
        q ? [t("Up to {frames} views, trained at {edge} px for {steps} steps, up to {cap} gaussians.",
               { frames: q.frames, edge: q.long_edge, steps: q.steps.toLocaleString(), cap: count(q.cap) }),
             who === "colmap" && this.sources[0]?.kind === "video"
               ? t("COLMAP reads about 6 frames for each second of the clip, and at least 48.") : null,
            ].filter(Boolean).join(" ") : null),
        this.gsplatCard(),
      );
    }
    const absent = this.status?.models ? needs(s).filter((role) => !this.status.models[role]?.found) : [];
    if (absent.length) parts.push(this.missingField(absent));
    if (this.shelf.length) parts.push(this.shelfField());
    this.drawerBody.replaceChildren(...parts.filter(Boolean));
  }

  segment(label, options, value, choose, note = null) {
    return el("div", { class: "mmc-sp-field" }, [
      el("div", { class: "mmc-sp-label", text: label }),
      el("div", { class: "mmc-sp-seg", role: "group", "aria-label": label },
         options.map((option) => el("button", {
           text: option.label, "aria-pressed": String(option.value === value),
           disabled: this.running,
           onclick: () => choose(option.value),
         }))),
      note ? el("p", { class: "mmc-sp-hint", text: note }) : null,
    ]);
  }

  seedField() {
    const input = el("input", {
      type: "number", min: "0", class: "mmc-sp-seed", value: String(this.settings.seed), disabled: this.running,
      onchange: () => this.set({ seed: Math.max(0, Math.floor(Number(input.value) || 0)) }),
    });
    return el("div", { class: "mmc-sp-field" }, [
      el("div", { class: "mmc-sp-label", text: t("Seed") }),
      el("div", { class: "mmc-sp-seedrow" }, [
        input,
        el("button", {
          class: "mmc-sp-small", text: t("Another"), disabled: this.running,
          onclick: () => this.set({ seed: Math.floor(Math.random() * 1e9) }),
        }),
      ]),
    ]);
  }

  sourcesField() {
    const object = this.settings.mode === "object";
    const cells = this.sources.map((source, index) => el("div", { class: "mmc-sp-source" }, [
      el("img", { src: thumbUrl(source.path), alt: "", loading: "lazy" }),
      source.kind === "video" ? el("span", { class: "mmc-sp-kind" }, [icon("video", 12)]) : null,
      el("button", {
        class: "mmc-sp-x", title: t("Remove"), "aria-label": t("Remove"), disabled: this.running,
        onclick: () => { this.sources.splice(index, 1); this.render(); },
      }, [el("span", { text: "✕" })]),
    ]));
    const room = object ? 1 - this.sources.length : (this.sources.some((s) => s.kind === "video") ? 0 : MAX_PHOTOS - this.sources.length);
    if (room > 0) {
      cells.push(el("button", {
        class: "mmc-sp-source add", disabled: this.running, onclick: () => this.pick(),
      }, [el("b", { text: "+" }), el("span", { text: object ? t("Picture") : t("Add") })]));
    }
    const pictures = this.sources.filter((source) => source.kind === "image").length;
    const label = object ? t("Picture")
      : this.sources.some((source) => source.kind === "video") ? t("Clip")
        : pictures === 1 ? t("1 picture")
          : pictures ? t("{n} pictures", { n: pictures }) : t("Footage");
    return el("div", { class: "mmc-sp-field" }, [
      el("div", { class: "mmc-sp-label", text: label }),
      el("div", { class: "mmc-sp-sources" }, cells),
    ]);
  }

  camerasNote(who) {
    if (this.settings.cameras === "colmap") return t("For real photographs and footage. Exact, and takes hundreds of views; they have to overlap, with nothing moving.");
    if (this.settings.cameras === "da3") return t("For generated clips, and for a few pictures COLMAP cannot match.");
    if (!this.sources.length) return t("COLMAP for footage you bring in, Depth Anything for clips rendered here.");
    return who === "colmap"
      ? t("This will use COLMAP, and Depth Anything if COLMAP cannot place the views.")
      : t("This will use Depth Anything.");
  }

  /** COLMAP's install, while it is not here and could be wanted. */
  colmapCard() {
    const c = this.status?.colmap;
    if (!c || c.state === "ready" || this.settings.cameras === "da3") return null;
    const parts = [el("div", { class: "mmc-sp-cardtitle", text: t("COLMAP is not installed") })];
    if (c.state === "busy" || this.installing === "colmap") {
      parts.push(el("div", { class: "mmc-sp-busy" }, [spinner(), el("span", { text: t("Installing COLMAP with pip.") })]));
      return el("div", { class: "mmc-sp-card" }, parts);
    }
    parts.push(
      el("p", { class: "mmc-sp-hint", text: t("It makes far better scenes from real photographs. A small download, with nothing to compile.") }),
      el("button", {
        class: "mmc-sp-install", disabled: this.running || Boolean(this.installing), text: t("Install COLMAP"),
        onclick: () => this.install("colmap"),
      }),
      el("details", { class: "mmc-sp-manual" }, [
        el("summary", { text: t("Or install it yourself") }),
        el("code", { class: "mmc-sp-command", text: c.command }),
        el("div", { class: "mmc-sp-links" }, [this.copyButton(c.command)]),
      ]));
    if (this.colmapError) parts.push(el("pre", { class: "mmc-sp-said", text: this.colmapError }));
    return el("div", { class: "mmc-sp-card warn" }, parts);
  }

  copyButton(command) {
    return el("button", {
      class: "mmc-sp-small", text: t("Copy"),
      onclick: async (event) => {
        const button = event.currentTarget;
        button.textContent = (await copyText(command)) ? t("Copied") : t("Could not copy");
        setTimeout(() => { button.textContent = t("Copy"); }, 1400);
      },
    });
  }

  gsplatCard() {
    const g = this.status?.gsplat;
    if (!g) return el("div", { class: "mmc-sp-card" }, [el("p", { class: "mmc-sp-hint", text: t("Checking for gsplat…") })]);
    if (g.state === "ready") {
      return el("div", { class: "mmc-sp-card ok" }, [
        el("div", { class: "mmc-sp-cardtitle", text: t("gsplat {version} is ready", { version: g.version }) }),
      ]);
    }
    const busy = g.state === "busy" || (this.installing && this.installing !== "colmap");
    const parts = [el("div", { class: "mmc-sp-cardtitle", text: t("Scene splats need gsplat") })];
    if (busy) {
      const doing = (this.installing ?? g.doing) === "build"
        ? t("Building gsplat's CUDA kernels. This happens once and takes a few minutes.")
        : t("Installing gsplat with pip. Then its kernels are built, which takes a few minutes.");
      parts.push(el("div", { class: "mmc-sp-busy" }, [spinner(), el("span", { text: doing })]));
      return el("div", { class: "mmc-sp-card" }, parts);
    }
    if (g.reason) parts.push(el("p", { class: "mmc-sp-hint", text: g.reason }));
    if (g.state === "missing" || g.state === "build") {
      parts.push(el("button", {
        class: "mmc-sp-install", disabled: this.running || Boolean(this.installing),
        text: g.state === "missing" ? t("Install gsplat") : t("Build gsplat's kernels"),
        onclick: () => this.install(),
      }));
    }
    if (g.state === "missing" || g.state === "no_toolkit") {
      parts.push(el("details", { class: "mmc-sp-manual", open: g.state === "no_toolkit" }, [
        el("summary", { text: t("Or install it yourself") }),
        el("p", { class: "mmc-sp-hint", text: t("Run this with ComfyUI's own Python, then restart ComfyUI. It names your PyTorch so pip keeps it.") }),
        el("code", { class: "mmc-sp-command", text: g.command }),
        el("div", { class: "mmc-sp-links" }, [
          this.copyButton(g.command),
          el("a", { href: g.wheels, target: "_blank", rel: "noopener", text: t("Prebuilt wheels") }),
          el("a", { href: g.docs, target: "_blank", rel: "noopener", text: t("gsplat docs") }),
        ]),
        g.state === "no_toolkit" ? el("p", { class: "mmc-sp-hint", text: t("A prebuilt wheel needs no CUDA toolkit: pick the one for PyTorch {torch} and CUDA {cuda}.", { torch: g.torch, cuda: g.cuda }) }) : null,
      ]));
    }
    if (this.installError) parts.push(el("pre", { class: "mmc-sp-said", text: this.installError }));
    return el("div", { class: "mmc-sp-card warn" }, parts);
  }

  missingField(absent) {
    return el("div", { class: "mmc-sp-field" }, [
      el("div", { class: "mmc-sp-label", text: t("Models to download") }),
      el("div", { class: "mmc-sp-missing" }, absent.map((role) => {
        const entry = this.status.models[role];
        return el("div", { class: "mmc-sp-need" }, [
          el("span", { class: "mmc-sp-needfile", text: `models/${entry.folder}/${entry.file}` }),
          el("a", { href: entry.url, target: "_blank", rel: "noopener", text: t("Download") }),
        ]);
      })),
      el("p", { class: "mmc-sp-hint", text: t("Put each file in that folder, then reopen this room.") }),
    ]);
  }

  shelfField() {
    return el("div", { class: "mmc-sp-field" }, [
      el("div", { class: "mmc-sp-label", text: t("On the shelf") }),
      el("div", { class: "mmc-sp-shelf" }, this.shelf.slice(0, 12).map((row) => el("button", {
        class: "mmc-sp-shelfrow", "aria-current": String(this.result?.name === row.name),
        disabled: !row.files?.view || this.running,
        onclick: () => this.show(row),
      }, [
        row.picture ? el("img", { src: `data:image/jpeg;base64,${row.picture}`, alt: "" }) : el("i"),
        el("span", { class: "mmc-sp-shelfname", text: row.name }),
        el("span", { class: "mmc-sp-shelfsub", text: [row.mode === "scene" ? t("Scene") : t("Object"),
                                                      row.count ? count(row.count) : null].filter(Boolean).join(" · ") }),
      ]))),
    ]);
  }

  set(patch) {
    Object.assign(this.settings, patch);
    this.remember();
    this.render();
  }

  setMode(mode) {
    if (mode === this.settings.mode) return;
    this.settings.mode = mode;
    // What was picked for one mode is kept where it still makes sense in the
    // other: a picture can start a scene, but a scene's clip is not an object.
    if (mode === "object") this.sources = this.sources.filter((s) => s.kind === "image").slice(0, 1);
    this.render();
  }

  // ---- sources ----------------------------------------------------------------------

  async pick() {
    const object = this.settings.mode === "object";
    const max = object ? 1 : MAX_PHOTOS;
    const chosen = await openPicker({
      kinds: object ? ["image", "renders"] : ["video", "image", "renders"],
      // More of what is there already; a clip is where a scene usually starts.
      kind: object || this.sources.length ? "image" : "video",
      single: object,
      bulk: !object,
      rendersBucket: "image",
      // A scene is one clip or many pictures, so a clip fits only alone.
      capacity: (kind) => (kind === "video"
        ? { used: 0, max: 1, filesLeft: 1 }
        : { used: this.sources.length, max, filesLeft: max - this.sources.length }),
    });
    if (!chosen?.length || !this.overlay.isConnected) return;
    this.add(chosen.map((asset) => ({ path: asset.path, kind: asset.kind })));
  }

  async takeFiles(files) {
    for (const file of files) {
      try {
        const asset = await upload(file, SUBFOLDER);
        if (!this.overlay.isConnected) return;
        this.add([{ path: asset.path, kind: asset.kind }]);
      } catch (error) {
        this.toast(String(error.message || error));
      }
    }
  }

  add(assets) {
    const usable = assets.filter((asset) => asset.kind === "image" || asset.kind === "video");
    if (!usable.length) { this.toast(t("Pictures and clips only.")); return; }
    if (this.settings.mode === "object") {
      const picture = usable.find((asset) => asset.kind === "image");
      if (!picture) {
        // A clip dropped on Object is a scene; say so by going there.
        this.settings.mode = "scene";
        this.sources = [usable[0]];
      } else {
        this.sources = [picture];
      }
    } else if (usable.some((asset) => asset.kind === "video")) {
      this.sources = [usable.find((asset) => asset.kind === "video")];
    } else {
      const known = new Set(this.sources.filter((s) => s.kind === "image").map((s) => s.path));
      this.sources = [...this.sources.filter((s) => s.kind === "image"),
                      ...usable.filter((asset) => !known.has(asset.path))].slice(0, MAX_PHOTOS);
    }
    this.render();
  }

  // ---- gsplat and COLMAP -----------------------------------------------------------------------

  async install(what = "gsplat") {
    if (this.installing) return;
    const colmap = what === "colmap";
    this.installError = this.colmapError = null;
    this.installing = colmap ? "colmap" : this.status?.gsplat?.state === "build" ? "build" : "install";
    this.render();
    try {
      const state = await splatInstall(what);
      if (this.status) this.status[what] = state;
      this.toast(colmap ? t("COLMAP is ready.") : t("gsplat is ready."));
    } catch (error) {
      if (colmap) this.colmapError = String(error.message || error);
      else this.installError = String(error.message || error);
    }
    this.installing = null;
    await this.refresh();
  }

  // ---- building -----------------------------------------------------------------------

  paintRun() {
    if (!this.runButton) return;
    const why = this.running ? null : blocker(this.settings, this.sources, this.status);
    this.runButton.classList.toggle("stop", this.running);
    this.runButton.textContent = this.running ? t("Stop") : t("Build splat");
    this.runButton.disabled = !this.running && (Boolean(why) || !this.status);
    this.bar.style.setProperty("--p", String(this.running ? this.progress : 0));
    this.bar.hidden = !this.running;
    this.note.classList.toggle("bad", Boolean(this.error) && !this.running);
    if (this.running) {
      const elapsed = this.began ? seconds((Date.now() - this.began) / 1000) : "";
      const waiting = this.queue.remaining > 1 && this.progress === 0;
      this.note.textContent = waiting ? t("Waiting for the queue") : elapsed;
    } else {
      this.note.textContent = this.error ?? why ?? (this.result ? this.summary(this.result) : "");
    }
    if (!this.running && !this.result) this.stageLine.textContent = "";
  }

  summary(result) {
    const parts = [count(result.count ?? 0) + " " + t("gaussians")];
    if (result.psnr) parts.push(`${result.psnr} dB`);
    if (result.given) parts.push(t("COLMAP placed {placed} of {given} views", { placed: result.placed, given: result.given }));
    if (result.fallback) parts.push(t("Depth Anything, because COLMAP could not place enough views"));
    if (result.seconds) parts.push(seconds(result.seconds));
    return parts.join(" · ");
  }

  heard(detail) {
    if (!detail || detail.token !== this.token) return;
    this.stage = detail;
    const words = STAGE_WORDS[detail.stage]?.(detail) ?? detail.stage;
    let line = words;
    if (detail.stage === "train" && detail.step) {
      line = t("Training — step {step} of {steps} · {count} gaussians · {psnr} dB", {
        step: detail.step.toLocaleString(), steps: detail.steps.toLocaleString(),
        count: count(detail.count ?? 0), psnr: detail.psnr ?? "–",
      });
    }
    this.stageLine.textContent = line;
    this.live.hear(detail);
    if (detail.picture && !this.view) {
      this.picture = `data:image/jpeg;base64,${detail.picture}`;
      this.trainShot.src = this.picture;
      this.trainShot.hidden = false;
      this.paintEmpty();
    }
  }

  async press() {
    if (this.running) {
      if (this.promptId) await stopPrompt(this.promptId);
      return;
    }
    const why = blocker(this.settings, this.sources, this.status);
    if (why) { this.error = why; this.paintRun(); return; }
    this.error = null;
    this.running = true;
    this.progress = 0;
    this.began = Date.now();
    this.token = `sp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.result = null;
    this.view?.clear();
    this.live.begin(this.token, this.settings.mode === "object" ? viewUrl(this.sources[0].path) : null);
    this.stageLine.textContent = t("Queued");
    this.clock = setInterval(() => this.paintRun(), 1000);
    this.render();
    try {
      const result = await splatRun(requestOf(this.settings, this.sources, this.token), {
        onProgress: (fraction) => { this.progress = fraction; this.paintRun(); },
        onQueued: (id) => { this.promptId = id; },
      });
      this.running = false;
      await this.show(result, true);
      this.toast(t("Splat written to output/{folder}", { folder: result.folder }));
      splatShelf().then((shelf) => { this.shelf = shelf; if (this.overlay.isConnected) this.paintDrawer(); }).catch(() => {});
    } catch (error) {
      this.running = false;
      this.error = error.cancelled ? t("Stopped.") : String(error.message || error);
      if (!this.result) {
        this.picture = null;
        this.trainShot.hidden = true;
        this.live.reset();
        this.view?.clear();
      }
    }
    clearInterval(this.clock);
    this.promptId = null;
    this.token = null;
    if (this.overlay.isConnected) this.render();
  }

  // ---- what came out ------------------------------------------------------------------

  paintOut() {
    const result = this.result;
    if (!result) {
      this.out.replaceChildren(el("p", { class: "mmc-sp-hint", text: t("Splats are written to output/{folder} as .ply and .spz.", { folder: "continuity/splats" }) }));
      return;
    }
    const rows = [["ply", t("Full quality, every view-dependent colour — for SuperSplat, Blender or a game engine.")],
                  ["spz", t("Small, base colour only — for the web and ComfyUI's own 3D preview.")]]
      .filter(([kind]) => result.files?.[kind])
      .map(([kind, does]) => {
        const file = result.files[kind];
        return el("div", { class: "mmc-sp-file" }, [
          el("span", { class: "mmc-sp-glyph", text: kind.toUpperCase() }),
          el("div", { class: "mmc-sp-fileword" }, [
            el("div", { class: "mmc-sp-filename", text: file.filename }),
            el("div", { class: "mmc-sp-filesub", text: does }),
          ]),
          el("button", {
            class: "mmc-sp-icon", title: t("Download"), "aria-label": t("Download"),
            onclick: () => download(`${file.subfolder}/${file.filename} [output]`),
          }, [icon("download", 15)]),
        ]);
      });
    this.out.replaceChildren(...rows, el("button", {
      class: "mmc-sp-small wide", text: t("Show in folder"),
      onclick: () => revealFolder("output", result.folder).catch((error) => this.toast(String(error.message || error))),
    }));
  }
}
