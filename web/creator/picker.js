// The asset picker modal: where to look, what kind, a folder tree beside a grid,
// and a slot counter that stops you selecting more than the model accepts.

import { el, ICONS, svg, icon, mountOverlay, dismissable } from "./dom.js";
import { listAssets, listingTruncated, listedFolders, makeFolder, removeFolder,
         revealFolder, viewUrl, stillUrl, upload, moveAsset,
         deleteAsset, loadPickerPrefs, savePickerPrefs, buildPlate,
         cutPanel, uploadRefMod, download } from "./api.js";
import { folderTree, NARROW } from "./foldertree.js";
import { openTrim, trimLabel } from "./trim.js";
import { openPicture, cropLabel } from "./picture.js";
import { greyField } from "./subject.js";
import { t, locale } from "./i18n.js";
import { peaks, draw } from "./waveform.js";
import { takeSlate, turner } from "./slate.js";
import { memberFromMod } from "./presets.js";
import { filesLine, madeWith, numbersLine, readMade } from "./setups.js";
import { queueState, watch as watchQueue, dropQueued } from "./queue.js";

// "renders" is a tab, not a kind: it browses the output folder instead of a
// slice of the input one, and the files under it keep their own kinds — a
// picked render is attached as the video it is.
//
// Everything else about it is the same folder: shelves, stars, organize mode,
// drag-to-move and delete all work there exactly as they do on the input tabs,
// because a finished render needs filing more than an uploaded clip does. The
// only thing the gallery cannot do is take an upload, since renders arrive by
// being rendered. `activeAssets` is what keeps that one implementation: it is
// the list the current tab is looking at, and every organize path goes through
// it rather than reaching for `this.assets`.
const KIND_LABEL = { image: "Image", video: "Video", audio: "Audio", inputs: "File",
                     renders: "Renders", guides: "Guide", refmods: "RefMod", meshes: "Meshes" };

// The head asks two questions, in order: which *source*, then which *type* in
// it. A flat row of tabs asked them as one, which left the renders with no way
// to say "only the clips" and made every kind of input look like a place of its
// own. `kind` still names the pair for everything below the head: an input type
// is its own kind, "inputs" is all of them at once, and the renders carry their
// type beside it in `renderType`.
const SOURCE_LABEL = { renders: "Renders", inputs: "Inputs", refmods: "RefMod", meshes: "Meshes" };
const TYPE_LABEL = {
  renders: { video: "Videos", image: "Stills", audio: "Audio", all: "All" },
  inputs: { image: "Images", video: "Videos", audio: "Audio", guides: "Guides", all: "All" },
};
const MEDIA = ["video", "image", "audio"];
const sourceOf = (kind) => (kind === "renders" || kind === "refmods" || kind === "meshes" ? kind : "inputs");

const ACCEPT = { image: "image/*", video: "video/*", audio: "audio/*", inputs: "image/*,video/*,audio/*",
                 guides: "image/*,video/*", refmods: ".safetensors" };

// Where the ControlNet bench writes, and so the whole of what the guide tab
// shows. Mirrors `control.SUBFOLDER`.
//
// A tab and not a kind, exactly as "renders" is one: that tab browses a
// different *folder* while its files keep their own kinds, and this browses a
// different *corner* of the input folder while its files stay clips and stills. Both are
// the same idea — a tab is a place to look, a kind is what a file is — and
// making the guide a fourth kind would have meant teaching the caps, the
// grammar and compile.py about a kind that does not exist.
const GUIDE_SUBFOLDER = "continuity/control";
const isGuide = (asset) =>
  (asset.kind === "video" || asset.kind === "image")
  && (asset.subfolder || "").startsWith(GUIDE_SUBFOLDER);
// What a configured video cell says about itself, short enough for the badge.
const TRACK_BADGE = { "picture+sound": "sound", "picture": "silent", "sound": "sound only" };
// How many cells the grid materialises per batch. A folder of hundreds of
// files used to become hundreds of cells and thumbnail requests at once, which
// froze the browser; now a sentinel at the bottom fetches the next batch as it
// scrolls into view.
const PAGE_SIZE = 60;
// How many renders are asked about at once — see `Picker.readWaiting`.
const MADE_BATCH = 40;
// Where lazy scrolling stops and pages begin. Within a page cells still arrive
// in PAGE_SIZE batches; past it a pager appears, because a ten-thousand-file
// folder should be jumped through, not scrolled end to end.
const PER_PAGE = 240;
// How wide each file turned out to be for its height, by path and mtime. The
// listing does not know — reading every header in a folder of thousands is what
// makes a listing slow — so a cell guesses until its thumbnail lands, and the
// second time that file is drawn there is nothing left to guess.
const SHAPES = new Map();
const GUESS = { image: 1.5, video: 16 / 9, audio: 16 / 9, mesh: 1 };
const shapeKey = (asset) => `${asset.path}|${asset.mtime ?? ""}`;
// Past these a cell is a sliver or a banner; the picture keeps its own shape
// inside and the cell shows its ground either side.
const shapeOf = (ratio) => Math.min(2.4, Math.max(0.66, ratio));
// The preferences as the last picker had them, so the next one can open on the
// right view at once rather than on a guess it corrects when the file is read.
let known = null;

/** The day a file landed, as the heading over it says it. */
function dayLabel(mtime) {
  const day = new Date(mtime * 1000);
  const back = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toDateString(); };
  if (day.toDateString() === back(0)) return t("Today");
  if (day.toDateString() === back(1)) return t("Yesterday");
  const year = day.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  return day.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long", ...year });
}

/** A face count the way the image-to-3D tool writes one: 200k, 1.2M. */
const meshFaces = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/**
 * @param {object} options
 * @param {string[]} options.kinds        what the caller takes: input kinds, and
 *   the other sources by name. The renders offer only the types among them, so a
 *   slot that takes a picture is not shown clips
 * @param {string} options.kind           what to open on where nothing is
 *   remembered, or where what is remembered is not among `kinds`
 * @param {boolean} options.asked         `kind` was named by the button pressed
 *   (Add video), so it outranks the type last looked at. The source does not
 *   change: Add video from somebody working in the renders opens on the clips
 * @param {(kind:string)=>{used:number,max:number,filesLeft:number}} options.capacity
 *   how many slots the caller's buckets have left. **Optional.** Omitted means
 *   the caller is not bounded by reference slots at all — the sound lane is
 *   bounded by the length of the piece, not by a bucket — and the picker then
 *   counts what is selected instead of pricing it against a maximum. It used to
 *   be read unconditionally, so a caller that had no slots to report crashed the
 *   modal on mount rather than being told it had to invent some.
 * @param {boolean|"all"} options.bulk    the opener takes pictures by the folder:
 *   offer Select all beside the counter. "all" takes the clips and recordings in
 *   sight as well
 * @param {Set<string>} options.held       paths the caller has already: marked in
 *   the grid, and passed over by Select all. They can still be picked by hand
 * @param {boolean} options.tracks         false leaves the picture/sound choice out
 *   of the segment editor, for a caller that has no use for one
 * @param {boolean} options.single        pick exactly one (start/end frame)
 * @param {string} options.only           show only this kind, on every tab the
 *   renders one included — a swap has to be the kind whose handle it inherits
 * @param {boolean} options.viewOnly      browse and play, select nothing — the
 *   Timeline's gallery, which has no segment to attach a pick to
 * @returns {Promise<Array|null>} chosen assets, or null if cancelled
 */
export function openPicker(options) {
  return new Promise((resolve) => {
    new Picker(options, resolve).mount();
  });
}

export class Picker {
  constructor(options, resolve) {
    this.options = options;
    this.resolve = resolve;
    this.kind = options.kind || options.kinds[0];
    this.query = "";
    this.selected = [];   // asset rows, in click order
    this.assets = [];
    this.renders = [];    // the output folder, only fetched when the tab exists
    // Saved references, out of the model folders: a third place, like renders,
    // whose rows keep their own kinds (a mod is a picture or a clip). See
    // `creator/refmod.py`.
    this.mods = [];
    // The image-to-3D tool's shelf: a fourth place, of GLBs, each shown by the
    // picture it was lifted from. See `creator/lift.py`, `shelf`.
    this.meshes = [];
    this.loaded = false;
    // Which shelf the grid shows: "all", "fav", or a folder. Every view keeps
    // its own — see `placeKey`.
    this.shelf = "all";
    // Set once the first listing has landed and the remembered place has been
    // opened; every later reload leaves the view alone.
    this.restored = false;
    this.prefs = known ?? { favorites: [], places: {}, last: null, sidebar: true };
    // Folders opened or shut by hand in the tree, over what it would do itself.
    this.unfolded = new Map();
    this.menuOpen = false;
    this.narrow = false;
    // The file the grid is being held at while thumbnails land and move it, and
    // the newest file that had been seen when this view was last left.
    this.pin = null;
    this.newSince = 0;
    // Whether the front of this view has been on screen, which is what makes the
    // files at it seen.
    this.sawTop = false;
    this.renderType = null;
    // Whether a view was chosen by hand in here. Only that, or the gallery, or a
    // pick, says where "last" is — see `close`.
    this.moved = false;
    Object.assign(this, this.opening());
    // path -> {trim, track}. Set only for files the user opened the segment
    // editor on; everything else is attached whole and silent, as before.
    this.settings = new Map();
    // Organize mode: clicks mark files for moving or deleting instead of
    // picking them. Its own list, because `selected` means "attach to the
    // node" and is bounded by slots — marking is bounded by nothing.
    this.organize = false;
    this.marked = [];   // paths, in click order
    // Lazy grid state: which page is open, how many of its rows have cells,
    // and the cells themselves by path so a click can update one instead of
    // rebuilding all.
    this.page = 0;
    this.visibleCount = PAGE_SIZE;
    this.cells = new Map();
    this.openPiece = null;   // the render whose shots are open under its row
    // Renders whose setup is still to be read, the ones on screen first, and
    // the one setup the grid is narrowed to. See `wantMade`.
    this.unread = [];
    this.reading = false;
    this.only = null;

    // ---- the sheet ---------------------------------------------------------
    //
    // `options.plate` is the family's answer to "how is a sheet made"
    // (`state.plateSpec`): the backdrop its panels sit on, whether a fresh pick
    // starts out cut, the matte model, the canvas — plus `sheet: true` on a
    // family whose image references *are* one composite sheet (LTX 2.5), and
    // the panels of a sheet already attached, which is what makes pairing
    // survive reopening the picker.
    // Every picker can cut. A caller with a piece hands in its family's spec
    // (`S.plateSpec`); one without — a swap, a keyframe, a bench — gets the
    // plain one, the matte weights left for the server to resolve
    // (`plate.default_models`). The scissors are one thing on every surface,
    // and a picker that only cut where its caller remembered to say so was
    // how a swap came to open a poorer editor than an attachment.
    this.plate = options.plate || { backdrop: 0.5, cut: false, model: "", segment: "",
                                    width: 1280, height: 704, sheet: false };
    // path -> whether that picture is cut out of its background. Absent means
    // the family's default, so a picture the user has not touched follows the
    // family and one they have touched stays where they put it.
    this.cuts = new Map((options.plate?.panels ?? [])
      .map((panel) => [panel.path, Boolean(panel.cut)]));
    // path -> [x, y, w, h] fractions of the canvas: where the user put that
    // panel in the sheet editor. Absent means the grid cell, which is where
    // every panel sat before arranging existed.
    this.rects = new Map((options.plate?.panels ?? [])
      .filter((panel) => panel.rect).map((panel) => [panel.path, [...panel.rect]]));
    // path -> [{x, y, include}]: the SAM clicks that said which subject the
    // scissors mean. Fractions of the source picture, so they survive resizes.
    this.points = new Map((options.plate?.panels ?? [])
      .filter((panel) => panel.points?.length)
      .map((panel) => [panel.path, panel.points.map((point) => ({ ...point }))]));
    // The framing each seeded panel already wears rides in through the same
    // per-file settings a segment does, so the picture editor opens on it.
    for (const panel of options.plate?.panels ?? []) {
      if (panel.crop) this.settings.set(panel.path, { crop: { ...panel.crop } });
    }
    // The connected group: paths, in layout order. On a sheet family every
    // selected image is a panel and this stays empty; elsewhere it is what
    // Connect built, and it holds until the sheet is taken off the piece.
    this.sheet = this.plate?.sheet ? [] : (this.plate?.panels ?? []).map((p) => p.path);
    this.committing = false;   // a commit that has to build the sheet first, in flight
    this.queuedPlate = null;   // the prompt id of a cut sheet waiting its turn
    // path -> {key, url, pending}: the grid's own cut previews, from the same
    // in-memory route the sheet stage reads. A cell whose scissors are on shows
    // the cutout itself — the chip's promise is the picture, not a state.
    this.cutUrls = new Map();
  }

  mount() {
    this.grid = el("div", { class: "mmc-grid mmc-gal-grid" });
    // The shots row sits under a line of cells, and a resize moves the lines.
    if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(() => {
        this.fit();
        if (this.shotsRow) this.renderShots();
      });
      this.resize.observe(this.grid);
    }
    // The first touch of the grid is somebody reading it: from there it is
    // theirs and nothing moves it under them.
    for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) {
      this.grid.addEventListener(type, () => { this.pin = null; }, { passive: true });
    }
    this.search = el("input", {
      class: "mmc-search",
      type: "search",
      placeholder: this.searchHint(),
      oninput: (event) => {
        this.query = event.target.value.toLowerCase();
        this.page = 0;
        this.visibleCount = PAGE_SIZE;
        this.renderGrid();
        if (this.query) this.wantAllMade();
      },
    });
    // The setup the grid is narrowed to, and the way back out of it.
    this.onlyChip = el("button", {
      class: "mmc-only-setup", hidden: true, title: t("Show every render again"),
      onclick: () => this.showOnly(null),
    });

    // Which source, then which type in it. Drawn by `renderHead`, because the
    // types are the source's. One source is a title, not a choice.
    this.tabs = el("div", { class: "mmc-gal-tabs" });
    this.typeRow = el("div", { class: "mmc-gal-types", role: "group" });

    this.slots = el("span", { class: "mmc-slots" });
    // Children come from renderFoot: picking and organizing want different rows.
    this.foot = el("div", { class: "mmc-modal-foot" });
    // Floats bottom-left, mirroring the foot; renderPager fills it, and hides
    // it entirely while everything fits on one page.
    this.pager = el("div", { class: "mmc-pager" });
    // Files that landed since this view was last left, when it opens below them.
    this.newButton = el("button", { class: "mmc-gal-new", hidden: true, onclick: () => this.newest() });

    // The folders: a tree beside the grid, or folded away behind `menuButton`,
    // where the same tree opens over the grid. One node either way.
    this.side = el("nav", { class: "mmc-gal-side", "aria-label": t("Folders") });
    this.menuLabel = el("span", {});
    this.menuButton = el("button", {
      class: "mmc-gal-menu", hidden: true, "aria-expanded": false,
      onclick: () => { this.menuOpen = !this.menuOpen; this.dressSide(); },
    }, [icon("folder", 15), this.menuLabel, icon("chevron", 12)]);
    this.modal = el("div", {
      class: "mmc-modal mmc-gal",
      onpointerdown: (event) => {
        if (!this.menuOpen || this.side.contains(event.target)
            || this.menuButton.contains(event.target)) return;
        this.menuOpen = false;
        this.dressSide();
      },
    }, [
      el("div", { class: "mmc-modal-head" }, [
        this.tabs,
        this.typeRow,
        this.menuButton,
        this.search,
        this.onlyChip,
        el("button", { class: "mmc-upload", text: this.uploadLabel(), onclick: () => this.pickFile() }),
        el("button", {
          class: "mmc-organize mmc-gal-icon",
          "aria-pressed": false, "aria-label": t("Organize"),
          title: t("Select files to move between folders or delete"),
          onclick: () => this.setOrganize(!this.organize),
        }, [icon("check", 17)]),
        // The folder being browsed, in the OS's own file manager — Finder,
        // Explorer, whatever xdg-open answers to. Beside Organize because it is
        // the other way of organizing: everything this window cannot do to a
        // folder (delete a full one, rename, drag a file in from elsewhere) is
        // a thing to do there. It opens on the machine ComfyUI runs on, so on a
        // remote install the press reports the path instead (#23).
        el("button", {
          class: "mmc-reveal mmc-gal-icon", "aria-label": t("Open folder"),
          title: t("Open this folder in the file manager of the machine ComfyUI runs on"),
          onclick: () => this.reveal(),
        }, [icon("folderOpen", 17)]),
        el("button", { class: "mmc-close", text: "✕", "aria-label": t("Close"), onclick: () => this.close(null) }),
      ]),
      el("div", { class: "mmc-gal-body" }, [
        this.side,
        el("div", { class: "mmc-gal-main" }, [
          this.grid,
          el("div", { class: "mmc-gal-float" }, [this.pager, this.newButton]),
        ]),
      ]),
      this.foot,
    ]);
    this.uploadButton = this.modal.querySelector(".mmc-upload");
    this.organizeButton = this.modal.querySelector(".mmc-organize");
    this.revealButton = this.modal.querySelector(".mmc-reveal");
    this.modal.style.position = "relative";

    this.overlay = el("div", {
      class: "mmc-overlay",
      onpointerdown: (event) => { if (event.target === this.overlay) this.close(null); },
      // A drag that ends anywhere but a shelf chip stops here. Left to bubble,
      // it reaches ComfyUI's own document drop handler, which reads the drag as
      // a file to import and tries to write a file named after the thumbnail's
      // URL into the input folder.
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => { event.preventDefault(); event.stopPropagation(); },
    }, [this.modal]);

    this.unmount = mountOverlay(this.overlay, () => this.close(null));

    this.renderHead();
    this.dressTools();
    this.dressSide();
    this.renderFoot();
    this.load();
    setTimeout(() => this.search.focus(), 30);
  }

  async load({ force = false } = {}) {
    try {
      // All three at once. The two folders have nothing to say to each other,
      // and waiting for input to come back before asking for output made a slow
      // disk twice as slow for no reason (#4).
      const [assets, renders, mods, meshes, prefs] = await Promise.all([
        listAssets({ force }),
        this.options.kinds.includes("renders") ? listAssets({ force, root: "output" }) : [],
        this.options.kinds.includes("refmods") ? listAssets({ force, root: "refmods" }) : [],
        this.options.kinds.includes("meshes") ? listAssets({ force, root: "meshes" }) : [],
        loadPickerPrefs(),
      ]);
      this.assets = assets;
      this.renders = renders;
      this.mods = mods;
      this.meshes = meshes;
      this.prefs = known = prefs;
      // A mark on a file the listing no longer has is a mark on nothing.
      this.marked = this.marked.filter((p) => this.activeAssets().some((a) => a.path === p));
      this.loaded = true;
      // First listing: open where this was last left. Only the first, and only
      // if nothing has been clicked — a reload after a move must not drag the
      // user back out of the folder they are working in.
      if (!this.restored) {
        this.restored = true;
        if (!this.moved) Object.assign(this, this.opening());
        this.openPlace();
        this.renderHead();
        this.dressTools();
        // Re-opened on a card that already carries a sheet: the pictures it
        // was made of come back selected and paired, in the order they are
        // laid out, so changing one panel is changing one panel rather than
        // building the sheet again from nothing. A source that has since been
        // deleted simply is not there — the sheet keeps the panel until the
        // selection is committed, which is the same bargain every attached
        // file has.
        this.selected = (this.plate?.panels ?? [])
          .map((panel) => this.assets.find((a) => a.path === panel.path)
                       ?? this.renders.find((a) => a.path === panel.path))
          .filter(Boolean);
      }
    } catch (error) {
      this.assets = [];
      this.renders = [];
      this.mods = [];
      this.meshes = [];
      this.loaded = true;
      this.loadError = error.message;
    }
    this.renderShelves();
    this.renderGrid();
    this.holdPin();
    this.drawNew();
    this.renderFoot();
    // Sent here to edit an attached sheet (the card's "Edit sheet…" and
    // "Combine…"):
    // the editor is the point, so it opens itself over the grid.
    if (this.plate?.edit && !this.editOpened && this.sheetPanels().length) {
      this.editOpened = true;
      this.openSheet();
    }
  }

  // ---- which view ------------------------------------------------------------

  /** The sources this caller takes, in the order the head shows them. */
  sources() {
    const offered = new Set(this.options.kinds.map(sourceOf));
    return Object.keys(SOURCE_LABEL).filter((source) => offered.has(source));
  }

  /** The kinds a file may be to be worth showing under Renders: what the caller
   *  takes, which is everything where it did not say. A caller after sound is
   *  shown the clips as well, since a clip can be taken for its track alone. */
  renderKinds() {
    if (this.options.only) return [this.options.only];
    const taken = MEDIA.filter((kind) => this.options.kinds.includes(kind));
    if (taken.includes("audio") && !taken.includes("video")) return ["video", ...taken];
    return taken.length ? taken : MEDIA;
  }

  /** The types a source is cut into for this caller, "all" last where there is
   *  more than one to put together. A source with one type has no choice in it.
   *  Sound on its own under Renders is rare enough to be left to "all". */
  types(source) {
    if (source === "renders") {
      const kinds = this.renderKinds();
      const cuts = kinds.length > 1 ? kinds.filter((kind) => kind !== "audio") : kinds;
      return kinds.length > 1 ? [...cuts, "all"] : cuts;
    }
    if (source !== "inputs") return [];
    const kinds = this.options.kinds.filter((kind) => sourceOf(kind) === "inputs");
    return kinds.filter((kind) => kind !== "guides").length > 1 ? [...kinds, "all"] : kinds;
  }

  /** A source and a type -> the `kind` and `renderType` everything else reads.
   *  Renders with no type named open on what the caller is mostly after. */
  viewOf(source, type) {
    const types = this.types(source);
    const usual = source === "renders" && types.includes(this.options.rendersBucket)
      ? this.options.rendersBucket : types[0];
    const held = types.includes(type) ? type : usual;
    if (source === "renders") return { kind: "renders", renderType: held };
    return { kind: source !== "inputs" ? source : held === "all" ? "inputs" : held, renderType: null };
  }

  source() {
    return sourceOf(this.kind);
  }

  type() {
    return this.kind === "renders" ? this.renderType : this.kind === "inputs" ? "all" : this.kind;
  }

  /** The view to open on: the last one, wherever in the pack it was, as long as
   *  this caller takes it.
   *
   *  Three callers are not asking that. One with a sheet already laid out is
   *  coming back to its pictures; one after a guide wants the bench's folder;
   *  and one whose button named a kind gets that kind, in the source last
   *  worked in. */
  opening() {
    const { options } = this;
    const { last } = this.prefs;
    const first = sourceOf(options.kind || options.kinds[0]);
    const plain = this.viewOf(first, options.kind || options.kinds[0]);
    if (!last || options.plate?.edit || options.plate?.panels?.length
        || options.kinds.includes("guides")) return plain;
    if (options.asked) {
      const here = this.sources().includes(last.source) && this.types(last.source).includes(options.kind);
      return here ? this.viewOf(last.source, options.kind) : plain;
    }
    if (!this.sources().includes(last.source)) return plain;
    const type = last.types?.[last.source];
    const fallback = first === last.source ? options.kind : undefined;
    return this.viewOf(last.source, this.types(last.source).includes(type) ? type : fallback);
  }

  /** Is this file one the open view is about? The renders are a place and not a
   *  kind, and so are the guides, the mods and the meshes. */
  onView(asset) {
    const { only } = this.options;
    if (this.kind === "renders") {
      return this.renderType === "all" ? this.renderKinds().includes(asset.kind)
        : asset.kind === this.renderType;
    }
    if (only && asset.kind !== only) return false;
    // The guide view is the bench's folder — everything it has traced, clips
    // and stills, and nothing else in the input folder.
    if (this.kind === "guides") return isGuide(asset);
    if (this.kind === "inputs") return this.options.kinds.includes(asset.kind);
    return this.kind === "refmods" || this.kind === "meshes" || asset.kind === this.kind;
  }

  renderHead() {
    const sources = this.sources();
    const here = this.source();
    this.tabs.replaceChildren(...sources.map((source) => (sources.length === 1
      ? el("span", { class: "mmc-tab", "aria-selected": "true", text: t(SOURCE_LABEL[source]) })
      : el("button", {
          class: "mmc-tab", "aria-selected": source === here, text: t(SOURCE_LABEL[source]),
          onclick: () => { if (source !== this.source()) this.openView(source, this.prefs.last?.types?.[source]); },
        }))));
    const types = this.types(here);
    this.typeRow.hidden = types.length < 2;
    this.typeRow.replaceChildren(...types.map((type) => el("button", {
      class: "mmc-gal-type", "aria-pressed": type === this.type(),
      text: t(TYPE_LABEL[here][type]),
      onclick: () => { if (type !== this.type()) this.openView(here, type); },
    })));
  }

  /** What the toolbar offers over this view.
   *
   *  Nothing uploads into the output folder: renders arrive by being rendered.
   *  A mesh arrives by being built, and the move and delete routes act on the
   *  two media roots alone, so neither the meshes nor the mods are organized
   *  here — a moved GLB would leave its papers behind. */
  dressTools() {
    const fixed = this.kind === "refmods" || this.kind === "meshes";
    this.uploadButton.style.display = this.kind === "renders" || this.kind === "meshes" ? "none" : "";
    this.organizeButton.style.display = fixed ? "none" : "";
    this.revealButton.style.display = fixed ? "none" : "";
    if (!this.uploadButton.disabled) this.uploadButton.textContent = this.uploadLabel();
    if (fixed && this.organize) this.setOrganize(false);
    this.search.setAttribute("placeholder", this.searchHint());
  }

  /** Go to a view because somebody pressed for it. */
  openView(source, type) {
    this.leavePlace();
    const from = this.kind;
    Object.assign(this, this.viewOf(source, type));
    this.moved = true;
    this.rememberView();
    if (this.kind !== from) {
      // Selections do not survive a change of kind: they go into different
      // slots. The sheet does not either — its panels were part of them. The
      // renders' own types are one list seen two ways, and keep them.
      this.selected = [];
      this.sheet = [];
      this.only = null;
      this.drawOnly();
    }
    if (source !== sourceOf(from)) this.marked = [];
    this.openPiece = null;
    this.openPlace();
    this.renderHead();
    this.dressTools();
    this.renderShelves();
    this.renderGrid();
    if (!this.pin) this.grid.scrollTop = 0;
    this.holdPin();
    this.drawNew();
    this.renderFoot();
  }

  selectTab(kind) {
    if (kind !== this.kind) this.openView(sourceOf(kind), kind);
  }

  /** Write down which view is the last one. */
  rememberView() {
    const source = this.source();
    this.keep({ last: { source, types: { ...this.prefs.last?.types, ...(this.type() ? { [source]: this.type() } : {}) } } });
  }

  // ---- the place in it ---------------------------------------------------------

  keep(patch) {
    this.prefs = known = { ...this.prefs, ...patch };
    savePickerPrefs(this.prefs);
  }

  /** Each view of each source keeps its own place: the clips and the stills are
   *  filed in different folders, and going to the other and back has to land
   *  where you were. */
  placeKey() {
    const type = this.type();
    return this.source() === "inputs" || this.source() === "renders" ? `${this.source()}:${type}` : this.source();
  }

  /** Is the grid at its very start, with the newest file on screen? */
  atTop() {
    return this.page === 0 && (this.grid?.scrollTop ?? 0) < 8;
  }

  /** Open where this view was last left. A remembered folder that has since been
   *  renamed, emptied or deleted is not a place any more, so the fallback is the
   *  whole source rather than an empty grid nobody asked for. */
  openPlace() {
    const place = this.prefs.places?.[this.placeKey()];
    this.shelf = "all";
    this.page = 0;
    this.visibleCount = PAGE_SIZE;
    this.pin = null;
    this.newSince = place?.seen || 0;
    this.sawTop = true;
    if (!place) return;
    const folder = place.folder;
    if (folder === "fav" || (folder !== "all" && this.activeAssets().some((asset) =>
      this.under(asset.subfolder, folder) && this.onView(asset)))) this.shelf = folder;
    if (this.shelf !== folder || !place.anchor) return;
    const rows = this.visible();
    const found = rows.findIndex((asset) => asset.path === place.anchor);
    // Gone since: the row it stood on is the nearest thing to where it was.
    const at = found >= 0 ? found : Math.min(place.at, rows.length - 1);
    if (at < 0) return;
    this.page = Math.floor(at / PER_PAGE);
    this.visibleCount = Math.ceil((at % PER_PAGE + 1) / PAGE_SIZE) * PAGE_SIZE;
    this.pin = { path: rows[at].path, off: place.off };
    this.sawTop = false;
  }

  /** Write down where this view stands. Under a search or a setup the grid is
   *  not the folder, so the place it had before stands. */
  leavePlace() {
    if (!this.loaded || this.loadError || !this.gridRows) return;
    if (this.atTop()) this.sawTop = true;
    const key = this.placeKey();
    const before = this.prefs.places?.[key];
    let place = { folder: this.shelf, anchor: null, off: 0, at: 0, seen: this.newSince };
    if (this.query || this.only) {
      if (before?.folder === this.shelf) place = { ...before };
      this.keep({ places: { ...this.prefs.places, [key]: place } });
      return;
    }
    if (this.sawTop || !this.newSince) place.seen = this.newestTime();
    if (!this.atTop()) {
      const top = this.grid.scrollTop ?? 0;
      const row = this.gridRows.findIndex((asset) => {
        const cell = this.cells.get(asset.path);
        return cell && (cell.offsetTop ?? 0) + (cell.offsetHeight ?? 0) > top;
      });
      const at = Math.max(row, 0);
      const cell = this.gridRows[at] && this.cells.get(this.gridRows[at].path);
      if (cell) {
        place.anchor = this.gridRows[at].path;
        place.off = Math.round((cell.offsetTop ?? 0) - top);
        place.at = this.page * PER_PAGE + at;
      }
    }
    this.keep({ places: { ...this.prefs.places, [key]: place } });
  }

  /** Put the grid back on the file it was left at. Called again as thumbnails
   *  land, since each can change the height of what is above, until somebody
   *  takes hold of the grid. */
  holdPin() {
    const cell = this.pin && this.cells.get(this.pin.path);
    if (cell) this.grid.scrollTop = Math.max(0, (cell.offsetTop ?? 0) - this.pin.off);
  }

  newestTime() {
    return this.visible().reduce((newest, asset) => Math.max(newest, asset.mtime ?? 0), 0);
  }

  /** The button over a grid opened below files that have landed since. */
  drawNew() {
    const count = this.newSince && !this.query && !this.only && (this.page > 0 || this.pin)
      ? this.visible().filter((asset) => (asset.mtime ?? 0) > this.newSince).length : 0;
    this.newButton.hidden = !count;
    if (count) this.newButton.textContent = t("{count} new — show the newest", { count });
  }

  newest() {
    this.pin = null;
    this.sawTop = true;
    this.page = 0;
    this.visibleCount = PAGE_SIZE;
    this.renderGrid();
    this.grid.scrollTop = 0;
    this.newButton.hidden = true;
  }

  // ---- shelves -------------------------------------------------------------

  isFav(path) {
    return this.prefs.favorites.includes(path);
  }

  toggleFav(asset) {
    const favorites = this.isFav(asset.path)
      ? this.prefs.favorites.filter((p) => p !== asset.path)
      : [...this.prefs.favorites, asset.path];
    this.keep({ favorites });
    this.renderShelves();
    // On the favorites shelf a star changes what is visible; anywhere else it
    // only changes the one cell.
    if (this.shelf === "fav") this.renderGrid();
    else this.refreshCell(asset);
  }

  /** The listing the current tab is browsing. The one place that knows the
   *  renders tab reads a different folder; everything organize-related goes
   *  through it, which is why there is only one implementation of any of it. */
  activeAssets() {
    return this.kind === "renders" ? this.renders
      : this.kind === "refmods" ? this.mods
        : this.kind === "meshes" ? this.meshes : this.assets;
  }

  /** The label the upload button wears when it is not uploading. */
  uploadLabel() {
    // A mod is imported rather than uploaded: it is a file made elsewhere,
    // and it lands in the model folder, not the input folder.
    if (this.kind === "refmods") return t("+  Import RefMod");
    const kind = t(KIND_LABEL[this.kind].toLowerCase());
    // On a shelf it lands there, so the button says where.
    return this.here() ? t("+  Upload {kind} to {shelf}", { kind, shelf: this.here() }) : t("+  Upload {kind}", { kind });
  }

  /** Take the rows an upload just produced into the input listing, newest
   *  first, which is the order the server sorts in. Uploads only ever land in
   *  input, so `renders` is not touched and does not have to be re-read. */
  absorb(added) {
    this.assets = [...added, ...this.assets.filter((a) => !added.some((b) => b.path === a.path))];
    this.renderShelves();
    this.renderGrid();
    // Uploaded here is picked here, as far as there is room for it.
    if (!this.organize) this.take(added.filter((asset) => this.onView(asset)));
  }

  /** Which root the tab is browsing, as the server names it. */
  rootName() {
    return this.kind === "renders" ? "output"
      : this.kind === "refmods" || this.kind === "meshes" ? this.kind : "input";
  }

  /** Every place a file can live, as the disk has them.
   *
   *  One source, and it is the filesystem: the listing walks the root and says
   *  which directories are under it, empty ones included. Nothing is added from
   *  memory — a shelf the picker remembers and the disk does not is a shelf that
   *  outlives the folder it named, which is exactly what went wrong (#40).
   *
   *  A nested path still brings its ancestors, because a walk can miss one an
   *  asset path implies: the subfolders of the files are folded in for the same
   *  reason, so a listing and its rows can never disagree about where a file is.
   *  Sorted. */
  folders() {
    const seen = new Set();
    const add = (path) => {
      const parts = path.split("/");
      for (let i = 1; i <= parts.length; i++) seen.add(parts.slice(0, i).join("/"));
    };
    for (const name of listedFolders(this.rootName())) add(name);
    for (const asset of this.activeAssets()) if (asset.subfolder) add(asset.subfolder);
    return [...seen].sort((a, b) => a.localeCompare(b));
  }

  /** The folders one step inside `parent` — "" is the root. */
  childFolders(parent) {
    const prefix = parent ? `${parent}/` : "";
    return this.folders().filter((folder) =>
      folder !== parent && folder.startsWith(prefix) && !folder.slice(prefix.length).includes("/"));
  }

  /** Is `subfolder` that folder or anywhere under it? Browsing a folder shows
   *  everything it holds, however deep — the tree narrows from there, so no
   *  folder is ever an empty room with the files one level down. */
  under(subfolder, folder) {
    if (!folder) return true;
    const sub = subfolder || "";
    return sub === folder || sub.startsWith(`${folder}/`);
  }

  /** The folder being browsed. "all" and the star are shelves, not places, so
   *  both sit at the root. */
  here() {
    return this.shelf === "all" || this.shelf === "fav" ? "" : this.shelf;
  }

  setShelf(shelf) {
    this.shelf = shelf;
    this.page = 0;
    this.visibleCount = PAGE_SIZE;
    this.pin = null;
    this.menuOpen = false;
    this.renderShelves();
    this.renderGrid();
    this.grid.scrollTop = 0;
    this.sawTop = true;
    this.leavePlace();
    this.newButton.hidden = true;
    this.dressSide();
    if (this.organize) this.renderFoot();
  }

  /** Beside the grid, or behind the button in the head: by choice, or because
   *  the window is too narrow to have both. */
  dressSide() {
    const folded = this.narrow || !this.prefs.sidebar;
    this.side.classList.toggle("over", folded);
    this.side.hidden = !this.loaded || !!this.loadError || (folded && !this.menuOpen);
    this.menuButton.hidden = !folded;
    this.menuButton.setAttribute("aria-expanded", String(this.menuOpen));
    this.menuLabel.textContent = this.shelf === "all" ? t("All folders")
      : this.shelf === "fav" ? t("Favorites") : this.shelf.split("/").slice(-2).join(" / ");
  }

  fit() {
    const width = this.modal?.clientWidth;
    if (!width || (width < NARROW) === this.narrow) return;
    this.narrow = width < NARROW;
    this.renderShelves();
  }

  /** Fold the tree away or bring it back. A preference and not a state: it is
   *  how much room somebody wants for the pictures, on every picker. */
  foldSide() {
    this.keep({ sidebar: !this.prefs.sidebar });
    this.menuOpen = false;
    this.renderShelves();
    if (this.shotsRow) this.renderShots();
  }

  /** The tree. Each folder counts the files of the open view under it, however
   *  deep. One that holds files, but none of this view, is left out: under
   *  Videos the stills' folders are noise. An empty one stays, because it was
   *  made to be filled. */
  renderShelves() {
    this.dressSide();
    if (!this.loaded || this.loadError) return;
    if (!this.uploadButton.disabled) this.uploadButton.textContent = this.uploadLabel();
    const here = this.here();
    const counts = new Map();
    const holds = new Set();
    let all = 0;
    let stars = 0;
    for (const asset of this.activeAssets()) {
      const shown = this.onView(asset);
      if (shown && !this.derived(asset)) all += 1;
      if (shown && this.isFav(asset.path)) stars += 1;
      const parts = asset.subfolder ? asset.subfolder.split("/") : [];
      for (let i = 1; i <= parts.length; i++) {
        const folder = parts.slice(0, i).join("/");
        holds.add(folder);
        if (shown) counts.set(folder, (counts.get(folder) ?? 0) + 1);
      }
    }
    const folders = this.folders().filter((folder) =>
      counts.has(folder) || !holds.has(folder) || folder === here);
    // Any row can be dropped on: dragging a cell onto a place moves the file
    // there.
    const droppable = (node, target) => {
      node.addEventListener("dragover", (event) => {
        if (!this.dragging) return;
        event.preventDefault();
        node.classList.add("drop");
      });
      node.addEventListener("dragleave", () => node.classList.remove("drop"));
      node.addEventListener("drop", (event) => {
        event.preventDefault();
        node.classList.remove("drop");
        this.moveTo(target);
      });
      return node;
    };
    const fold = this.prefs.sidebar ? t("Fold the folders away") : t("Keep the folders open");
    // Folders under the meshes are made in a file manager, if at all: the
    // folder routes act on the media roots.
    const fixed = this.kind === "meshes";
    const list = this.side.querySelector(".mmc-gal-tree");
    const top = list?.scrollTop ?? 0;
    const tree = folderTree({
      shelves: [
        { key: "all", label: t("All folders"), iconName: "gallery", n: all },
        { key: "fav", label: t("Favorites"), iconName: "star", n: stars, drops: false },
      ],
      folders, counts, at: this.shelf, here, unfolded: this.unfolded,
      pick: (key) => this.setShelf(key), redraw: () => this.renderShelves(), dress: droppable,
    });
    const drop = fixed ? null : this.emptyShelfChip(here);
    this.side.replaceChildren(
      el("div", { class: "mmc-gal-side-head" }, [
        el("span", { text: t("Folders") }),
        ...(fixed ? [] : [this.newShelfChip(here)]),
        ...(this.narrow ? [] : [el("button", {
          class: "mmc-gal-fold", title: fold, "aria-label": fold, onclick: () => this.foldSide(),
        }, [icon("panel", 16)])]),
      ]),
      tree,
      ...(drop ? [drop] : []),
    );
    tree.scrollTop = top;
  }

  /** The trailing "+" that flips into a name field. A new shelf is the folder:
   *  the name goes straight to `mkdir` and the next listing finds it there.
   *
   *  It used to be a name the picker remembered until a file landed on it, which
   *  is how a shelf came to outlive its directory (#40). Making it now costs one
   *  round trip and means the row is never showing a place that is not there.
   *
   *  It lands inside the folder being browsed. */
  newShelfChip(parent = "") {
    const add = el("button", { class: "mmc-shelf mmc-shelf-new", text: "+", title: t("New shelf") });
    add.addEventListener("click", () => {
      const field = el("input", {
        class: "mmc-shelf-input", type: "text", placeholder: t("shelf name"),
        onkeydown: (event) => {
          event.stopPropagation();
          if (event.key === "Escape") this.renderShelves();
          if (event.key !== "Enter") return;
          const typed = field.value.trim().replace(/^\/+|\/+$/g, "");
          if (!typed || /(^|\/)\.|\\/.test(typed)) { this.warn(t("Shelf names cannot start with a dot.")); return; }
          this.addShelf(parent ? `${parent}/${typed}` : typed);
        },
        onblur: () => this.renderShelves(),
      });
      add.replaceWith(field);
      field.focus();
    });
    return add;
  }

  /** The "throw this shelf away" chip, or null where there is nothing to throw.
   *
   *  Only over an empty folder, and only the one being browsed. A shelf used to
   *  be a name nobody could get rid of because nobody could see it; it is a
   *  directory now, and a directory somebody made by mistake has to be
   *  removable from where they made it. Full ones are a file manager's job —
   *  the server refuses those, and this does not offer them.
   *
   *  Asks once, the way Delete does: the press is irreversible. */
  emptyShelfChip(here) {
    if (!here) return null;
    if (this.childFolders(here).length) return null;
    if (this.activeAssets().some((asset) => this.under(asset.subfolder, here))) return null;
    const label = el("span", { text: t("Remove shelf") });
    const node = el("button", {
      class: "mmc-shelf mmc-shelf-drop",
      title: t("Remove this empty folder from the disk."),
      onclick: () => {
        if (node.classList.contains("armed")) { this.dropShelf(here); return; }
        node.classList.add("armed");
        label.textContent = t("Really remove?");
        setTimeout(() => { if (node.isConnected) this.renderShelves(); }, 5000);
      },
    }, [icon("close", 13), label]);
    return node;
  }

  /** Make the folder, then open it. A refusal — a name the server will not take,
   *  a read-only disk — leaves the row exactly as it was and says why, which is
   *  the honest answer now that a shelf is a thing that can fail to exist. */
  async addShelf(name) {
    try {
      await makeFolder(this.rootName(), name);
    } catch (error) {
      this.warn(error.message);
      this.renderShelves();
      return;
    }
    await this.load({ force: true });
    this.setShelf(name);
  }

  /** Show the folder being browsed in the server machine's file manager. The
   *  path is the caption either way: with a window it says where that window
   *  is, and without one — a remote box with nothing to open it in — it is the
   *  whole of the answer, so it stays up long enough to be read. */
  async reveal() {
    try {
      this.warn(await revealFolder(this.rootName(), this.here()), { quiet: true });
    } catch (error) {
      this.warn(error.path ? `${error.message} — ${error.path}` : error.message, { ms: 12000 });
    }
  }

  /** Throw away the shelf being browsed, which the server allows only while it
   *  is empty. Back up to its parent afterwards — the place you were is gone. */
  async dropShelf(name) {
    try {
      await removeFolder(this.rootName(), name);
    } catch (error) {
      this.warn(error.message);
      return;
    }
    const parent = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "all";
    await this.load({ force: true });
    this.setShelf(parent);
  }

  /** Drop a dragged cell onto a shelf. In organize mode a marked cell carries
   *  the whole marked set with it — drag and the Move to… menu are two doors
   *  to the same room. */
  async moveTo(folder) {
    const dragged = this.dragging;
    this.dragging = null;
    if (!dragged) return;
    const batch = this.organize && this.marked.includes(dragged.path)
      ? this.activeAssets().filter((asset) => this.marked.includes(asset.path))
      : [dragged];
    await this.moveMany(batch, folder === "all" ? "" : folder);
  }

  /** Move files into a subfolder of the folder they are in ("" is its root),
   *  carrying each one's
   *  star, segment settings, mark and selection over to its new path. Per-file
   *  failures (a name collision, say) skip that file rather than the batch. */
  async moveMany(batch, target) {
    const failures = [];
    for (const asset of batch) {
      if ((asset.subfolder || "") === target) continue;
      try {
        const path = await moveAsset(asset.path, target);
        const rename = (p) => (p === asset.path ? path : p);
        // The places held by it go along too, or the next opening looks for it
        // where it was.
        this.prefs = { ...this.prefs, favorites: this.prefs.favorites.map(rename),
          places: Object.fromEntries(Object.entries(this.prefs.places ?? {})
            .map(([key, place]) => [key, { ...place, anchor: rename(place.anchor) }])) };
        if (this.settings.has(asset.path)) {
          this.settings.set(path, this.settings.get(asset.path));
          this.settings.delete(asset.path);
        }
        this.marked = this.marked.map(rename);
        for (const chosen of this.selected) {
          if (chosen.path === asset.path) { chosen.path = path; chosen.subfolder = target; }
        }
      } catch (error) {
        failures.push(t("{name}: {error}", { name: asset.name, error: error.message }));
      }
    }
    this.keep({});
    await this.load({ force: true });
    this.renderFoot();
    if (failures.length) {
      this.warn(failures.length === 1 ? failures[0]
        : t("{count} files stayed put — {first}", { count: failures.length, first: failures[0] }));
    }
  }

  // ---- organize mode -------------------------------------------------------

  setOrganize(on) {
    if (this.organize === on) return;
    this.organize = on;
    this.marked = [];
    this.anchor = null;
    this.organizeButton.setAttribute("aria-pressed", String(on));
    this.renderGrid();
    this.renderFoot();
  }

  mark(asset) {
    const at = this.marked.indexOf(asset.path);
    if (at >= 0) this.marked.splice(at, 1);
    else this.marked.push(asset.path);
    this.anchor = asset.path;
    this.syncSelected();
    this.renderFoot();
  }

  /** Shift-click: mark everything from the last cell clicked to this one, in
   *  the grid's order. Additive on purpose — a run never unmarks anything, so
   *  a shift-click on the wrong tile costs one click to undo rather than the
   *  selection. The anchor moves to this cell, so runs chain: first, last,
   *  then the next last. With no anchor yet it is a plain click. */
  markRun(asset) {
    const rows = this.visible();
    const from = rows.findIndex((a) => a.path === this.anchor);
    const to = rows.findIndex((a) => a.path === asset.path);
    if (from < 0 || to < 0) { this.mark(asset); return; }
    const run = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
    this.marked = [...new Set([...this.marked, ...run.map((a) => a.path)])];
    this.anchor = asset.path;
    this.syncSelected();
    this.renderFoot();
  }

  markedAssets() {
    return this.activeAssets().filter((asset) => this.marked.includes(asset.path));
  }

  /** The Move to… popover: every shelf, the root, and a field for a new one.
   *  Picking a destination moves the whole marked set. */
  moveMenu() {
    const menu = el("div", { class: "mmc-move-menu" });
    const go = (target) => { close(); this.moveMany(this.markedAssets(), target); };
    menu.appendChild(el("button", { class: "mmc-move-opt", onclick: () => go("") },
      [icon("image", 13), el("span", {
        text: this.kind === "renders" ? t("Output folder (root)") : t("Input folder (root)") })]));
    // The whole tree, but read as a tree: each folder under the one it sits in,
    // named by its own last step. A flat column of full paths is unreadable
    // once the output folder is a few days deep.
    for (const folder of this.folders()) {
      const depth = folder.split("/").length - 1;
      const option = el("button", { class: "mmc-move-opt", title: folder, onclick: () => go(folder) },
        [icon("folder", 13), el("span", { text: folder.slice(folder.lastIndexOf("/") + 1) })]);
      option.style.paddingLeft = `${10 + depth * 14}px`;
      menu.appendChild(option);
    }
    // The same rules as newShelfChip: a name that needs rewriting is refused.
    const field = el("input", {
      class: "mmc-shelf-input", type: "text", placeholder: t("New folder…"),
      onkeydown: (event) => {
        event.stopPropagation();
        if (event.key === "Escape") { close(); return; }
        if (event.key !== "Enter") return;
        const name = field.value.trim().replace(/^\/+|\/+$/g, "");
        if (!name || /(^|\/)\.|\\/.test(name)) { this.warn(t("Folder names cannot start with a dot.")); return; }
        go(name);
      },
    });
    menu.appendChild(field);
    this.modal.appendChild(menu);
    const close = dismissable(menu);
  }

  /** Delete is irreversible, so the button asks once: the first press arms it,
   *  the second (within a few seconds) fires. */
  confirmDelete() {
    if (!this.deleteButton || !this.marked.length) return;
    if (!this.deleteArmed) {
      this.deleteArmed = true;
      this.deleteButton.textContent = t("Really delete {count}?", { count: this.marked.length });
      this.deleteButton.classList.add("armed");
      this.armTimer = setTimeout(() => this.renderFoot(), 5000);
      return;
    }
    this.deleteMarked();
  }

  async deleteMarked() {
    this.deleteButton.disabled = true;
    this.deleteButton.textContent = t("Deleting…");
    const failures = [];
    for (const asset of this.markedAssets()) {
      try {
        await deleteAsset(asset.path);
        this.settings.delete(asset.path);
        this.prefs = { ...this.prefs, favorites: this.prefs.favorites.filter((p) => p !== asset.path) };
        this.selected = this.selected.filter((chosen) => chosen.path !== asset.path);
        this.marked = this.marked.filter((p) => p !== asset.path);
      } catch (error) {
        failures.push(t("{name}: {error}", { name: asset.name, error: error.message }));
      }
    }
    this.keep({});
    await this.load({ force: true });
    this.renderFoot();
    if (failures.length) {
      this.warn(failures.length === 1 ? failures[0]
        : t("{count} files not deleted — {first}", { count: failures.length, first: failures[0] }));
    }
  }

  /** Files the pack wrote for itself: the `_plates` composites. "All" leaves
   *  them out. A sheet is made *of* the grid's pictures, and a folder of them
   *  mixed back in offers every old sheet as a panel for the next one. They stay
   *  reachable in their own folder. */
  derived(asset) {
    return (asset.subfolder || "").startsWith("_");
  }

  visible() {
    const onShelf = this.shelf === "all" ? (asset) => !this.derived(asset)
      : this.shelf === "fav" ? (asset) => this.isFav(asset.path)
        : (asset) => this.under(asset.subfolder, this.shelf);
    const rows = this.activeAssets().filter((asset) =>
      this.onView(asset) && onShelf(asset)
      && (!this.only || madeWith(asset)?.setup.key === this.only.key)
      && this.matches(asset));
    // A shot's working file is shown under the render it went into, wherever
    // that render is in the same listing; on its own shelf it is a row.
    const under = new Set(rows.flatMap((asset) => asset.shots ?? []));
    return under.size ? rows.filter((asset) => !(asset.take && under.has(asset.path))) : rows;
  }

  /** A render is found by more than its name, and nothing else would say so. */
  searchHint() {
    return this.kind === "renders" ? t("Search by name, model, LoRA, settings or prompt…") : t("Search...");
  }

  /** Whether a file answers the search: by its path, and a render by what made
   *  it too, every word somewhere in the model, the LoRAs, the numbers or the
   *  prompt. */
  matches(asset) {
    if (!this.query || asset.path.toLowerCase().includes(this.query)) return true;
    const made = madeWith(asset);
    if (!made) return false;
    const text = `${asset.path.toLowerCase()} ${made.words}`;
    return this.query.split(/\s+/).every((word) => text.includes(word));
  }

  // ---- what made each render -------------------------------------------------
  //
  // Read out of the files, a batch at a time behind the grid: the cells being
  // looked at first, and the rest of the folder only once something has to be
  // found in it. A folder of thousands on a network share is not read through
  // because somebody opened the gallery.

  /** Ask for these files' setups, ahead of whatever is already waiting. */
  wantMade(assets) {
    const fresh = assets.filter((asset) => this.turnable(asset) && !asset.take
      && madeWith(asset) === undefined);
    if (!fresh.length) return;
    const asked = new Set(fresh.map((asset) => asset.path));
    this.unread = [...fresh, ...this.unread.filter((asset) => !asked.has(asset.path))];
    if (!this.reading) this.readWaiting();
  }

  wantAllMade() {
    if (this.kind === "renders") this.wantMade(this.renders);
  }

  async readWaiting() {
    this.reading = true;
    while (this.unread.length && !this.closed) {
      const batch = this.unread.splice(0, MADE_BATCH);
      await readMade(batch);
      if (this.closed) break;
      // Narrowed, a file just read may belong in the grid now; otherwise it is
      // only its own cell that has something new to say.
      if ((this.query || this.only) && this.visible().length !== this.rowCount) {
        const top = this.grid.scrollTop;
        this.renderGrid();
        this.grid.scrollTop = top;
      } else {
        for (const asset of batch) this.sayMade(this.cells.get(asset.path), asset);
      }
    }
    this.reading = false;
  }

  /** The line on a render's cell: its checkpoint, its LoRAs and its numbers.
   *  Pressed, it shows only the renders of that setup, which is how two runs of
   *  it at different numbers end up side by side. */
  sayMade(cell, asset) {
    const made = madeWith(asset);
    if (!cell || !made || cell.querySelector(".mmc-cell-setup")) return;
    const { setup } = made;
    cell.classList.add("made");
    cell.appendChild(el("button", {
      class: "mmc-cell-setup",
      title: `${filesLine(setup)}\n${numbersLine(setup)}\n\n${
        t("Click to show only the renders made with this checkpoint and these LoRAs")}`,
      onclick: (event) => { event.stopPropagation(); this.showOnly(setup); },
      onkeydown: (event) => event.stopPropagation(),
    }, [
      el("span", { text: filesLine(setup, { strengths: false }) }),
      el("span", { class: "mmc-cell-numbers", text: numbersLine(setup) }),
    ]));
  }

  showOnly(setup) {
    this.only = setup;
    this.drawOnly();
    this.page = 0;
    this.visibleCount = PAGE_SIZE;
    this.renderGrid();
    if (setup) this.wantAllMade();
  }

  drawOnly() {
    this.onlyChip.hidden = !this.only;
    this.onlyChip.replaceChildren(...(this.only
      ? [el("span", { text: filesLine(this.only, { strengths: false }) }), icon("close", 11)] : []));
  }

  /** The slot a selection will actually take. A video kept for its soundtrack
   *  alone costs an audio slot and no video one — the same rule state.js and
   *  compile.py bucket by — so the counter has to follow it across tabs. */
  targetKind(asset) {
    return this.settings.get(asset.path)?.track === "sound" ? "audio" : asset.kind;
  }

  claimed(kind) {
    let count = this.selected.filter((asset) => this.targetKind(asset) === kind).length;
    // A connected group attaches as one file, so it claims one image slot —
    // except on a sheet family, where the slots *are* panels and every picture
    // costs one. Mirrors how the two grammars count: H3's `Grammar.refuse`
    // counts attachments, `LTX25Grammar.refuse` counts panels.
    const group = this.sheetFamily() ? 0 : this.sheetPanels().length;
    if (kind === "image" && group > 1) count -= group - 1;
    return count;
  }

  /** How many files the selection will attach as — the group is one of them. */
  claimedFiles() {
    const group = this.sheetFamily() ? 0 : this.sheetPanels().length;
    return this.selected.length - (group > 1 ? group - 1 : 0);
  }

  /**
   * Does what is selected fit in `kind`'s bucket, with `extra` more files on top?
   * `extra: 1` asks whether one more can be added; `0` re-checks a selection that
   * has just moved between buckets.
   */
  fits(kind, extra = 0) {
    if (this.options.single) return this.selected.length + extra <= 1;
    // No buckets to price against — see `openPicker`'s `capacity`.
    if (!this.options.capacity) return true;
    const { used, max, filesLeft } = this.options.capacity(kind);
    // filesLeft is the shared total and reads the same whichever bucket is
    // asked, so every selection counts against it, not just this bucket's.
    return used + this.claimed(kind) + extra <= max && this.claimedFiles() + extra <= filesLeft;
  }

  /** Has the caller no bucket at all for `kind`? Not a full one: none. */
  bucketless(kind) {
    return !this.options.single && this.options.capacity?.(kind).max === 0;
  }

  /** A file shown to be looked at, where the caller can never attach its kind —
   *  the pre-stage's gallery shows clips. Pressing it opens it, because a press
   *  that is refused with nothing said reads as a broken grid. */
  lookOnly(asset) {
    return this.bucketless(this.targetKind(asset));
  }

  room(kind) {
    return this.fits(kind, 1);
  }

  renderGrid() {
    // Select all is about what the grid shows, so it is redrawn with it.
    if (this.options.bulk && this.foot && !this.committing) this.renderFoot();
    this.observer?.disconnect();
    this.observer = null;
    this.cells.clear();
    this.grid.replaceChildren();
    this.gridRows = [];
    this.pages = 1;
    this.renderPager();
    if (!this.loaded) {
      this.grid.appendChild(el("div", { class: "mmc-empty", text: t("Loading…") }));
      return;
    }
    if (this.loadError) {
      this.grid.appendChild(el("div", { class: "mmc-empty", text: t("Could not read the input folder: {error}", { error: this.loadError }) }));
      return;
    }
    const rows = this.visible();
    this.rowCount = rows.length;
    if (!rows.length) {
      this.grid.appendChild(el("div", {
        class: "mmc-empty",
        text: this.query
          ? (this.kind === "renders"
              ? t("No renders matching “{query}”.", { query: this.query })
              : this.kind === "inputs" ? t("No files matching “{query}”.", { query: this.query })
              : t("No {kind} files matching “{query}”.", { kind: t(this.kind), query: this.query }))
          : this.kind === "refmods"
            ? t("No RefMods yet — import a .safetensors and they join the cast, or save "
              + "a cast member's pictures from their card.")
          : this.kind === "meshes" && this.shelf === "all"
            ? t("No meshes yet. Build one in Image to 3D and it is kept here.")
          : this.shelf === "all" && this.kind === "renders" && this.renders.length
            ? (this.renderType === "image" ? t("No stills here yet.") : t("No videos here yet."))
          : this.kind === "inputs"
            ? t("Nothing in the input folder yet — upload a file.")
          : this.shelf === "fav"
            ? t("No favorites yet — hover a file and hit the star.")
            : this.shelf !== "all"
              ? this.kind === "renders"
                ? t("Nothing on this shelf yet — drag renders here, or point a node's output folder at it.")
                : t("Nothing on this shelf yet — drag files here, or upload while it is open.")
              : this.kind === "renders"
                ? t("Nothing in the output folder yet — queue a render.")
                : t("No {kind} files in the input folder yet — upload one.", { kind: t(this.kind) }),
      }));
      return;
    }
    // Clamp rather than reset: a delete that empties the last page should land
    // on the new last page, not back at the first.
    this.pages = Math.ceil(rows.length / PER_PAGE);
    this.page = Math.min(this.page, this.pages - 1);
    this.gridRows = rows.slice(this.page * PER_PAGE, (this.page + 1) * PER_PAGE);
    this.renderPager();
    this.appendCells(0);
  }

  setPage(page) {
    if (page === this.page || page < 0 || page >= this.pages) return;
    this.page = page;
    this.visibleCount = PAGE_SIZE;
    this.pin = null;
    this.renderGrid();
    this.grid.scrollTop = 0;
    this.leavePlace();
    this.drawNew();
  }

  /** The page numbers worth a button: first, last, and the current page's
   *  neighbours, with a gap marker over each run left out. */
  pageList() {
    const want = new Set([0, this.pages - 1, this.page - 1, this.page, this.page + 1]);
    const list = [];
    for (let i = 0; i < this.pages; i++) {
      if (want.has(i)) list.push(i);
      else if (list[list.length - 1] !== "gap") list.push("gap");
    }
    return list;
  }

  renderPager() {
    if (this.pages <= 1) {
      this.pager.style.display = "none";
      return;
    }
    this.pager.style.display = "";
    const button = (label, page, { current = false, disabled = false } = {}) =>
      el("button", {
        class: "mmc-page", text: label,
        "aria-current": current,
        disabled: disabled || null,
        onclick: () => this.setPage(page),
      });
    this.pager.replaceChildren(
      button("‹", this.page - 1, { disabled: this.page === 0 }),
      ...this.pageList().map((p) => p === "gap"
        ? el("span", { class: "mmc-page-gap", text: "…" })
        : button(String(p + 1), p, { current: p === this.page })),
      button("›", this.page + 1, { disabled: this.page === this.pages - 1 }),
    );
  }

  /** Materialise cells from `from` up to `visibleCount`. When rows remain, a
   *  sentinel cell watches the grid's own scrollport and appends the next
   *  batch as it comes into view — already-built cells are never touched, so
   *  their thumbnails are never re-fetched. */
  appendCells(from) {
    const to = Math.min(this.visibleCount, this.gridRows.length);
    if (from === 0) this.day = null;
    // The filler that closed the last line would now stand in the middle of one.
    this.tail?.remove();
    // Newest first is the media folders' order alone; the mods and the meshes
    // are not a diary.
    const dated = this.source() === "renders" || this.source() === "inputs";
    for (const asset of this.gridRows.slice(from, to)) {
      const day = dated && asset.mtime ? dayLabel(asset.mtime) : null;
      if (day && day !== this.day) {
        if (this.day) this.grid.appendChild(el("i", { class: "mmc-gal-fill" }));
        this.grid.appendChild(el("h3", { class: "mmc-gal-day", text: day }));
        this.day = day;
      }
      const cell = this.cell(asset);
      this.cells.set(asset.path, cell);
      this.grid.appendChild(cell);
    }
    this.tail = el("i", { class: "mmc-gal-fill" });
    this.grid.appendChild(this.tail);
    this.wantMade(this.gridRows.slice(from, to));
    this.renderShots();
    if (to >= this.gridRows.length) {
      // The very end of the listing: if the server capped it, this is the one
      // place a browsing user can be told the folder holds more.
      const root = this.kind === "renders" ? "output" : "input";
      if (this.page === this.pages - 1 && listingTruncated(root)) {
        this.grid.appendChild(el("div", {
          class: "mmc-grid-note",
          text: t("The folder holds more — only the newest {count} files are listed.", { count: this.activeAssets().length }),
        }));
      }
      return;
    }
    const sentinel = el("div", { class: "mmc-grid-sentinel" });
    this.grid.appendChild(sentinel);
    this.observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      this.observer.disconnect();
      sentinel.remove();
      this.visibleCount = to + PAGE_SIZE;
      this.appendCells(to);
    }, { root: this.grid, rootMargin: "300px" });
    this.observer.observe(sentinel);
  }

  /** The open render's shots, as a row of ordinary cells across the grid, under
   *  the line of cells the render sits on. */
  renderShots() {
    this.shotsRow?.remove();
    this.shotsRow = null;
    const piece = this.gridRows.find((asset) => asset.path === this.openPiece);
    const home = piece && this.cells.get(piece.path);
    if (!home?.parentNode) return;
    const files = new Map(this.activeAssets().map((asset) => [asset.path, asset]));
    const shots = piece.shots.map((path) => files.get(path)).filter(Boolean);
    this.shotsRow = el("div", { class: "mmc-shots" }, shots.map((asset, index) => {
      const cell = this.cell(asset);
      cell.querySelector(".mmc-cell-home")?.remove();
      cell.querySelector(".mmc-cell-shots")?.remove();
      cell.querySelector(".mmc-cell-name")?.replaceChildren(t("Shot {n}", { n: index + 1 }));
      if (!this.gridRows.some((row) => row.path === asset.path)) this.cells.set(asset.path, cell);
      return cell;
    }));
    this.shotsRow.appendChild(el("i", { class: "mmc-gal-fill" }));
    let last = home;
    while (last.nextElementSibling?.classList.contains("mmc-cell")
           && last.nextElementSibling.offsetTop === home.offsetTop) last = last.nextElementSibling;
    // The filler belongs to the line it closes.
    if (last.nextElementSibling?.classList.contains("mmc-gal-fill")) last = last.nextElementSibling;
    last.after(this.shotsRow);
  }

  toggleShots(asset) {
    const was = this.gridRows.find((row) => row.path === this.openPiece);
    this.openPiece = this.openPiece === asset.path ? null : asset.path;
    // The closing row's cells go with it, all but a file that is also a row.
    for (const path of was?.shots ?? []) {
      if (!this.gridRows.some((row) => row.path === path)) this.cells.delete(path);
    }
    for (const row of new Set([was, asset])) if (row) this.refreshCell(row);
    this.renderShots();
    if (this.openPiece) this.shotsRow?.scrollIntoView({ block: "nearest" });
  }

  /** Rebuild one cell in place — for a change that lives inside it, like its
   *  star or segment badge. Cells not yet materialised have nothing to show. */
  refreshCell(asset) {
    const old = this.cells.get(asset.path);
    if (!old) return;
    if (this.shotsRow?.contains(old)) { this.renderShots(); return; }
    const fresh = this.cell(asset);
    this.cells.set(asset.path, fresh);
    old.replaceWith(fresh);
  }

  /** Reflect the selection (or, organizing, the marks) onto the cells already
   *  in the DOM. This is what a click changes — rebuilding the whole grid for
   *  it re-created every cell and re-fired every thumbnail request, which is
   *  what made large folders freeze. */
  syncSelected() {
    for (const [path, cell] of this.cells) {
      const chosen = this.organize
        ? this.marked.includes(path)
        : this.selected.some((a) => a.path === path);
      cell.setAttribute("aria-selected", String(chosen));
    }
  }

  cell(asset) {
    const chosen = this.organize
      ? this.marked.includes(asset.path)
      : this.selected.some((a) => a.path === asset.path);
    // A div rather than a button: the segment badge is itself a button, and a
    // button inside a button is not something the DOM is willing to lay out.
    const cell = el("div", {
      class: `mmc-cell${asset.mod || asset.kind === "mesh" ? " named" : ""}`,
      role: "button",
      tabindex: "0",
      "aria-selected": chosen,
      title: t("{path} — double-click to view", { path: asset.path }),
      // Double-clicks are detected by hand rather than with dblclick: the
      // second click re-toggles first, so viewing leaves the selection exactly
      // where it stood, and viewOnly grids get a single-click view.
      // A shift-click would start selecting the page's text and images.
      onmousedown: (event) => { if (event.shiftKey && !this.options.viewOnly) event.preventDefault(); },
      onclick: (event) => {
        if (this.organize && event.shiftKey) { this.markRun(asset); return; }
        const now = Date.now();
        const double = this.lastClick
          && this.lastClick.path === asset.path && now - this.lastClick.at < 400;
        this.lastClick = double ? null : { path: asset.path, at: now };
        if (this.organize) {
          this.mark(asset);
          if (double) this.view(asset);
          return;
        }
        if (this.options.viewOnly || this.lookOnly(asset)) {
          if (!double) this.view(asset);
          return;
        }
        if (event.shiftKey) { this.lastClick = null; this.toggleRun(asset); return; }
        this.toggle(asset);
        if (double) this.view(asset);
      },
      onkeydown: (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (this.organize) (event.shiftKey ? this.markRun(asset) : this.mark(asset));
        else if (this.lookOnly(asset)) this.view(asset);
        else (event.shiftKey ? this.toggleRun(asset) : this.toggle(asset));
      },
    });

    this.shape(cell, asset, SHAPES.get(shapeKey(asset)) ?? GUESS[asset.kind] ?? 1);
    if (this.newSince && (asset.mtime ?? 0) > this.newSince) {
      cell.classList.add("new");
      cell.appendChild(el("i", { class: "mmc-gal-dot", title: t("New since you last looked") }));
    }

    // Which route shows this file is `api.stillUrl`'s to know — the same
    // question the preset library's cards ask, answered in one place.
    const framing = this.settings.get(asset.path)?.crop ?? null;
    const still = framing && !asset.mod
      ? viewUrl(asset.path, { preview: true, version: asset.mtime, crop: framing })
      : stillUrl(asset);
    // A cut cell shows the cutout itself, on the family's own backdrop — the
    // scissors' promise is a picture, and this is it. The original stands in
    // until the matte lands; `previewCut` swaps the cell when it does.
    const held = this.chipPossible(asset) && this.cutOf(asset)
      ? this.cutUrls.get(asset.path) : null;
    if (held?.url) {
      cell.classList.add("cutout");
      cell.style.background = greyField(this.plate.backdrop);
    }
    if (still) {
      // Filenames reach the DOM only as attributes/text, never as markup.
      const thumb = el("img", { src: held?.url ?? still, loading: "lazy", alt: asset.name });
      thumb.addEventListener("load", () => {
        if (!thumb.naturalWidth || !thumb.naturalHeight) return;
        const ratio = thumb.naturalWidth / thumb.naturalHeight;
        // A framed or cut cell is that picture's shape for now, not the file's.
        if (!framing && !held?.url) SHAPES.set(shapeKey(asset), ratio);
        if (this.shape(cell, asset, ratio) && this.pin) this.holdPin();
      });
      // A clip the decoder cannot open answers 404, and the cell falls back to
      // the same icon tile audio uses rather than showing a broken image.
      if (asset.kind === "video") {
        thumb.addEventListener("error", () => thumb.replaceWith(this.fallback(asset, "video")));
      }
      // A mod made elsewhere has no picture beside it until a render decodes
      // one; the cell says what it is rather than showing a broken image.
      if (asset.mod || asset.kind === "mesh") {
        thumb.addEventListener("error", () => thumb.replaceWith(this.fallback(asset, "cube")));
      }
      cell.appendChild(thumb);
    } else {
      // A mesh kept without its papers has no picture to be shown by.
      const tile = this.fallback(asset, asset.kind === "mesh" ? "cube" : "audio");
      cell.appendChild(tile);
      if (asset.kind === "audio") this.wave(tile, asset);
    }

    // Told apart from a still at a glance, which nothing about a first frame is.
    if (asset.kind === "video" && !asset.mod) {
      cell.appendChild(el("div", { class: "mmc-gal-play" }, [icon("play", 11)]));
    }
    cell.appendChild(el("div", { class: "mmc-check" }));
    if (this.options.held?.has(asset.path)) {
      cell.appendChild(el("div", { class: "mmc-cell-held", text: t("In this set") }));
    }
    // Paired: this picture is a panel of the connected sheet, and the number is
    // where it sits — the same numbering the sheet editor and the card use.
    if (!this.organize && this.sheet.includes(asset.path)) {
      const number = this.sheetPanels().findIndex((a) => a.path === asset.path);
      if (number >= 0) {
        cell.appendChild(el("div", { class: "mmc-cell-sheet", text: `⧉ ${number + 1}` }));
      }
    }
    // The sweep while a cutout is on its way: the cell is about to change.
    if (this.chipPossible(asset) && held?.pending) {
      cell.appendChild(el("div", { class: "mmc-plate-scan" }));
    }
    // No segment badge while organizing: configuring a segment selects the
    // file for attachment, which is exactly not what a mark means.
    // A mod has no segment to cut and no soundtrack to bring; what it wears
    // instead is what it costs — the grid it was pooled to and the tokens it
    // spends — which is the one fact a row of mods is read for.
    if (asset.mod) {
      cell.appendChild(el("div", {
        class: "mmc-cell-mod",
        title: asset.description || "",
        text: `${asset.space && asset.space !== "h3_video" ? `${asset.space_label} · ` : ""}${
          t(asset.source === "stack" ? "stack" : asset.mode === "training" ? "compressed" : "full")} · ${
          t("{count} tokens", { count: asset.tokens ?? 0 })}`,
      }));
    } else if (asset.kind === "mesh") {
      // What a mesh is read for at a glance: how heavy it is.
      if (asset.lift?.faces) {
        cell.appendChild(el("div", { class: "mmc-cell-mod",
                                     text: t("{count} faces", { count: meshFaces(asset.lift.faces) }) }));
      }
    } else if (!this.organize) {
      if (asset.kind !== "image") cell.appendChild(this.badge(asset));
      if (asset.kind !== "audio") cell.appendChild(this.cropBadge(asset));
    }
    if (asset.kind !== "audio") cell.appendChild(el("div", { class: "mmc-cell-name", text: asset.name }));
    if (asset.shots) {
      const open = this.openPiece === asset.path;
      cell.classList.add("piece");
      cell.appendChild(el("button", {
        class: "mmc-cell-shots", "aria-expanded": String(open),
        title: open ? t("Close its shots") : t("Show its shots"),
        onclick: (event) => { event.stopPropagation(); this.toggleShots(asset); },
        onkeydown: (event) => event.stopPropagation(),
      }, [el("span", { text: t("{count} shots", { count: asset.shots.length }) }), icon("chevron", 12)]));
    }

    // Stars and dragging on every tab, renders included: a finished clip is the
    // thing most worth starring, and where a render was *written* is not where
    // it has to stay — the keeper gets dragged out of the dated folder it
    // landed in and onto a shelf of its own.
    const starred = this.isFav(asset.path);
    cell.appendChild(el("button", {
      class: `mmc-cell-star${starred ? " on" : ""}`,
      title: starred ? t("Remove from favorites") : t("Add to favorites"),
      onclick: (event) => { event.stopPropagation(); this.toggleFav(asset); },
    }, [icon("star", 13)]));
    // What made it, one place further in again: straight to the back of the
    // card, where the prompt can be copied and the settings put on the node.
    if (this.turnable(asset)) {
      cell.appendChild(el("button", {
        class: "mmc-cell-made", title: t("What made this — copy its prompt, or use its settings"),
        onclick: (event) => { event.stopPropagation(); this.view(asset, { turned: true }); },
      }, [icon("flip", 13)]));
    }
    // Download beside it, on the star's terms: quiet until hovered. The one way
    // a file on a remote box reaches the machine the browser is on. A mod is
    // left out — its .safetensors is downloaded from its own row's menu.
    if (!asset.mod) {
      cell.appendChild(el("button", {
        class: "mmc-cell-save", title: t("Download"),
        onclick: (event) => { event.stopPropagation(); download(asset.path); },
      }, [icon("download", 13)]));
    }

    // A file's home is worth a caption whenever the row above does not already
    // say it: the full path out on All, and the part below here when the grid
    // is showing what a folder holds further down.
    const here = this.here();
    const home = asset.subfolder || "";
    if (home && home !== here) {
      cell.appendChild(el("div", {
        class: "mmc-cell-home",
        text: here ? home.slice(here.length + 1) : home,
      }));
    }

    if (this.turnable(asset)) this.sayMade(cell, asset);

    // Organizing is dragging: the cell rides to a shelf chip. The chips take
    // it from `this.dragging` — dataTransfer only carries strings.
    // A mod's home is the model folders; the shelves are input's.
    cell.draggable = !asset.mod && asset.kind !== "mesh";
    cell.addEventListener("dragstart", (event) => {
      this.dragging = asset;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", asset.path);
      this.modal.classList.add("dragging");
      // Folded away, the places to drop it are too.
      if (this.side.hidden) { this.menuOpen = this.menuForDrag = true; this.dressSide(); }
    });
    cell.addEventListener("dragend", () => {
      this.dragging = null;
      this.modal.classList.remove("dragging");
      if (this.menuForDrag) { this.menuOpen = this.menuForDrag = false; this.dressSide(); }
    });
    return cell;
  }

  /** Give a cell its file's shape. -> whether that changed anything. */
  shape(cell, asset, ratio) {
    const next = shapeOf(ratio).toFixed(3);
    if (cell.style.getPropertyValue("--mmc-ar") === next) return false;
    cell.style.setProperty("--mmc-ar", next);
    return true;
  }

  /** The sound itself on an audio cell, over the icon that stands in for it.
   *  Asked for as the cell comes into view and one file at a time: the server
   *  decodes a file whole the first time, and a folder of albums is not decoded
   *  because somebody opened it. */
  wave(tile, asset) {
    this.waves ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        this.waves.unobserve(entry.target);
        const job = entry.target.mmcWave;
        this.waveQueue = (this.waveQueue ?? Promise.resolve()).then(() => job?.());
      }
    }, { root: this.grid });
    tile.mmcWave = async () => {
      if (this.closed || !tile.isConnected) return;
      const data = await peaks(asset.path);
      if (!data?.length || this.closed || !tile.isConnected) return;
      const canvas = el("canvas", { class: "mmc-gal-wave", "aria-hidden": "true" });
      tile.querySelector("svg")?.remove();
      tile.insertBefore(canvas, tile.firstChild);
      draw(canvas, data, getComputedStyle(canvas).color);
    };
    this.waves.observe(tile);
  }

  /** The icon tile a cell shows when there is no picture to show: every audio
   *  file, and a video whose first frame could not be decoded. */
  fallback(asset, kind) {
    return el("div", { class: "mmc-cell-fallback" }, [svg(ICONS[kind], 26), el("span", { text: asset.name })]);
  }

  /** The segment/sound button on a video or audio cell. Hidden until the cell is
   *  hovered or selected unless it has something to say, so a grid of untouched
   *  files stays as quiet as it was before. */
  badge(asset) {
    const setting = this.settings.get(asset.path);
    const parts = [];
    if (setting?.trim) parts.push(trimLabel(setting));
    // Only once the editor has been used: until then the track is still the
    // default, and the badge would be claiming a decision nobody made.
    if (setting?.track && asset.kind === "video") parts.push(t(TRACK_BADGE[setting.track]));
    return el("button", {
      class: `mmc-cell-trim${parts.length ? " set" : ""}`,
      title: asset.kind === "video"
        ? t("Use only part of this clip, bring its soundtrack along, or take the sound on its own")
        : t("Use only part of this file"),
      onclick: (event) => { event.stopPropagation(); this.editSegment(asset); },
    }, [icon("scissors", 12), el("span", { text: parts.join(" · ") || t("Segment") })]);
  }

  /** The picture editor's door on a cell — the segment badge's twin, quiet
   *  on the same terms, and the one door: the window, the turn, the mirror,
   *  and where the family can cut, the scissors and the clicks that say which
   *  subject they mean. The label reads what is set, so a cut cell says so
   *  where the scissors chip used to sit. */
  cropBadge(asset) {
    const framing = this.settings.get(asset.path)?.crop ?? null;
    const label = [this.chipPossible(asset) && this.cutOf(asset) ? t("cut out") : "",
                   cropLabel(framing)].filter(Boolean).join(" · ");
    return el("button", {
      class: `mmc-cell-trim mmc-cell-crop${label ? " set" : ""}`,
      title: this.chipPossible(asset)
        ? t("Crop this picture to the part that is the reference, turn or mirror it, "
          + "and choose the subject the scissors cut out")
        : t("Crop this picture to the part that is the reference, or turn and mirror it"),
      onclick: (event) => { event.stopPropagation(); this.editPicture(asset); },
    }, [icon("edit", 12), el("span", { text: label || t("Edit") })]);
  }

  async editPicture(asset) {
    const setting = this.settings.get(asset.path) || {};
    const canCut = this.chipPossible(asset);
    const result = await openPicture({
      path: asset.path,
      kind: asset.kind,
      crop: setting.crop ?? null,
      trim: setting.trim ?? null,
      aspect: this.options.aspect ?? null,
      cutout: canCut ? { plate: this.plate, cut: this.cutOf(asset),
                         points: this.points.get(asset.path) ?? [] } : null,
    });
    if (!result) return;
    const next = { ...setting };
    if (result.crop) next.crop = result.crop;
    else delete next.crop;
    this.settings.set(asset.path, next);
    if (canCut) {
      if (result.points.length) this.points.set(asset.path, result.points);
      else this.points.delete(asset.path);
      this.cuts.set(asset.path, result.cut);
    }
    // Editing a file is how you say you want it, the way cutting a segment is.
    if (!this.selected.some((a) => a.path === asset.path)) this.toggle(asset);
    if (canCut) this.previewCut(asset);
    else this.refreshCell(asset);
    this.renderFoot();
  }

  async editSegment(asset) {
    const setting = this.settings.get(asset.path) || {};
    const result = await openTrim({
      path: asset.path,
      kind: asset.kind,
      trim: setting.trim ?? null,
      // undefined until the editor has been opened once: the track switch shows
      // the default rather than a stale "picture".
      track: setting.track,
      showTrack: asset.kind === "video" && this.options.tracks !== false,
      // Passed straight through from whoever opened the picker: a file is
      // trimmed here before it is attached, and the card it is about to be
      // attached to is the one it will be read against.
      cardSeconds: this.options.cardSeconds,
    });
    if (!result) return;
    // Stored even when it matches the default, because "the user looked at this
    // and left the sound off" has to outrank the on-by-default rule. The
    // framing, set in the other editor, rides along untouched.
    this.settings.set(asset.path, { ...(setting.crop ? { crop: setting.crop } : {}), ...result });
    const selected = this.selected.some((a) => a.path === asset.path);
    // Switching to sound-only moves the file between buckets, and the one it
    // lands in may be full. Say so and put the choice back rather than letting a
    // selection through that compile.py would refuse.
    if (selected && !this.fits(this.targetKind(asset))) {
      this.settings.set(asset.path, { ...(setting.crop ? { crop: setting.crop } : {}),
                                      ...result, track: setting.track });
      this.refreshCell(asset);   // the segment still changed, even if the track did not
      this.warn(t("No {kind} slot left for {name}.", { kind: t(this.targetKind(asset)), name: asset.name }));
      return;
    }
    this.refreshCell(asset);
    // Configuring a file is how you say you want it: select it if it wasn't.
    if (!selected) this.toggle(asset);
    else this.renderFoot();
  }

  /** A transient line in the footer, where the slot counter already is — the
   *  picker has no other place to answer back. */
  /** A line in the foot for a few seconds. `quiet` says it in the plain
   *  colour — a caption, not a warning. */
  warn(message, { ms = 4000, quiet = false } = {}) {
    this.slots.textContent = message;
    this.slots.classList.toggle("full", !quiet);
    // Browsing has no foot, and still has things to be told.
    if (this.options.viewOnly && !this.organize) {
      this.foot.replaceChildren(this.slots);
      this.foot.style.display = "";
    }
    clearTimeout(this.warnTimer);
    this.warnTimer = setTimeout(() => this.renderFoot(), ms);
  }

  /** Full size, in an overlay above the modal: a video plays with the
   *  browser's controls and its sound, an image just gets the room the grid
   *  cell could not give it. Opened by double-click on any tab. */
  /** Whether a file has a back to turn to: something these nodes rendered,
   *  which is the only kind of file that carries what made it. */
  turnable(asset) {
    return !asset.mod && (asset.kind === "image" || asset.kind === "video")
      && / \[output\]$/.test(asset.path);
  }

  view(asset, { turned = false } = {}) {
    let unmount;
    // A mesh is shown by its picture here; the tool is where it is walked around.
    if (asset.kind === "mesh" && !stillUrl(asset)) return;
    const media = asset.kind === "mesh"
      ? el("img", { class: "mmc-light-media", src: stillUrl(asset), alt: asset.name })
      : asset.kind === "audio"
      ? el("audio", { class: "mmc-light-audio", src: viewUrl(asset.path), controls: true, autoplay: true })
      : asset.kind === "video" && !asset.mod
        ? el("video", { class: "mmc-light-media", src: viewUrl(asset.path), controls: true, autoplay: true, loop: true })
        : el("img", { class: "mmc-light-media", src: viewUrl(asset.path), alt: asset.name });
    // A render turns over to what made it, as a take on the fullscreen lip
    // does — and from there back onto the node this gallery was opened from.
    let turn = null;
    let shown = media;
    if (this.turnable(asset)) {
      shown = el("div", { class: "mmc-light-card" }, [media]);
      const made = turner(shown, media, () => takeSlate({
        source: { path: asset.path, kind: asset.kind }, name: asset.name, media,
        home: this.options.home ?? null,
      }));
      shown.appendChild(made.button);
      turn = made.turn;
    }
    const overlay = el("div", {
      class: "mmc-overlay",
      onpointerdown: (event) => { if (event.target === overlay) unmount(); },
    }, [
      el("div", { class: "mmc-light" }, [shown, el("div", { class: "mmc-light-name", text: asset.name })]),
    ]);
    unmount = mountOverlay(overlay, () => unmount());
    if (turned) turn?.();
  }

  // ---- the sheet ------------------------------------------------------------
  //
  // What used to happen invisibly at render time — the subject lifted off its
  // background, the pictures laid out as one composite — happens in the open.
  // The scissors live on the grid cells themselves; the modal here is for
  // *combining* pictures, opened by Combine… (or, on a sheet family, on the
  // way out through Add). It shows the picture the model will actually be
  // handed and rebuilds it as you work. `creator/plate.py` does the making.

  /** Whether this family's image references *are* the panels of one composite
   *  sheet (LTX 2.5). There the whole image selection is the sheet and the
   *  compiler refuses loose seconds; elsewhere (H3) a sheet is something
   *  Connect builds out of part of the selection, and it rides as one
   *  reference among the others. */
  sheetFamily() {
    return Boolean(this.plate?.sheet);
  }

  /** Whether a sheet can be made in this session at all. Not while organizing,
   *  not for a single-pick caller (a keyframe is one frame of the video, not a
   *  sheet of references), and only on the tabs pictures live on. */
  sheetsPossible() {
    if (!this.plate || this.organize || this.options.viewOnly) return false;
    return this.kind === "image" || this.kind === "inputs"
      || (this.kind === "renders" && this.renderKinds().includes("image"));
  }

  /** The images selected, in click order. Renders count: a character you
   *  generated last night is a better reference than a photograph of somebody
   *  else. */
  selectedImages() {
    return this.selected.filter((asset) => asset.kind === "image");
  }

  /** The panels of the sheet, as asset rows in layout order. On a sheet family
   *  that is every selected image; elsewhere it is the connected group —
   *  `this.sheet`'s order, minus anything since deselected. */
  sheetPanels() {
    const images = this.selectedImages();
    if (this.sheetFamily()) return images;
    const byPath = new Map(images.map((asset) => [asset.path, asset]));
    return this.sheet.map((path) => byPath.get(path)).filter(Boolean);
  }

  /** Whether this picture is cut out. The family's default until somebody says
   *  otherwise about this particular file. */
  cutOf(asset) {
    return this.cuts.has(asset.path) ? this.cuts.get(asset.path) : Boolean(this.plate?.cut);
  }

  /** Whether a cell's picture can be cut: a still, not a saved reference, in
   *  a session that is picking rather than organizing or browsing. Nothing
   *  about the caller — a swap, a keyframe and a fresh attachment all open
   *  the same editor with the same scissors in it. */
  chipPossible(asset) {
    return Boolean(this.plate) && asset.kind === "image" && !asset.mod
      && !this.organize && !this.options.viewOnly;
  }

  /** Fetch the cutout a cut cell shows, from the same in-memory route the
   *  sheet stage reads. One matte per press, no debounce — the runs of clicks
   *  that need one happen in the subject view, which has its own. */
  previewCut(asset) {
    if (!this.cutOf(asset)) { this.refreshCell(asset); return; }
    const key = JSON.stringify([asset.path, this.points.get(asset.path) ?? [],
                                this.settings.get(asset.path)?.crop ?? null]);
    const have = this.cutUrls.get(asset.path) ?? {};
    if (have.key === key || have.pending === key) { this.refreshCell(asset); return; }
    this.cutUrls.set(asset.path, { ...have, pending: key });
    this.refreshCell(asset);
    cutPanel({ model: this.plate.model, segment: this.plate.segment,
               panels: [this.panelPayload(asset)] })
      .then((url) => {
        const now = this.cutUrls.get(asset.path);
        if (!now || now.pending !== key) { URL.revokeObjectURL(url); return; }
        if (now.url) URL.revokeObjectURL(now.url);
        this.cutUrls.set(asset.path, { key, url });
        this.refreshCell(asset);
      })
      .catch((error) => {
        const now = this.cutUrls.get(asset.path);
        if (!now || now.pending !== key) return;
        this.cutUrls.set(asset.path, { key: now.key, url: now.url });
        this.warn(error.message);
        this.refreshCell(asset);
      });
  }

  /** Whether `panels` add up to a file that has to be built at all.
   *
   *  One picture, used whole, *is* the reference — there is no layout to make
   *  and no matte to take, so attaching it is attaching it, and writing a
   *  byte-identical copy into `_plates/` would be a second file to keep track
   *  of for nothing. Everything else is a plate: two pictures need laying out,
   *  and one that is cut needs making. */
  sheetNeeded(panels = this.sheetPanels()) {
    return panels.length > 1
      || (panels.length === 1
          && (this.cutOf(panels[0]) || this.rects.has(panels[0].path)));
  }

  /** One panel as the plate routes read it: path, scissors, and — only where
   *  they exist — the arrangement and the clicks. The rect is rounded to the
   *  1e-4 the server hashes at, so a re-accepted sheet finds its own file. */
  panelPayload(asset) {
    const points = this.points.get(asset.path) ?? [];
    const rect = this.rects.get(asset.path);
    const crop = this.settings.get(asset.path)?.crop;
    return {
      path: asset.path,
      cut: this.cutOf(asset),
      ...(rect ? { rect: rect.map((v) => Math.round(v * 1e4) / 1e4) } : {}),
      ...(this.cutOf(asset) && points.length ? { points } : {}),
      ...(crop ? { crop } : {}),
    };
  }

  /** Redraw the pairing badges on the cells named — after the group changes,
   *  the numbers behind it change too. Cells not materialised have nothing to
   *  show and `refreshCell` skips them. */
  refreshSheetCells(paths) {
    for (const path of paths) {
      const asset = this.selected.find((a) => a.path === path)
        ?? this.activeAssets().find((a) => a.path === path);
      if (asset) this.refreshCell(asset);
    }
  }

  /** The answer a built sheet closes with: the composite the card attaches,
   *  and the pictures it was laid out from. `Editor.attachAssets` turns it
   *  into the one entry. */
  sheetAnswer(built, panels) {
    return {
      plate: true,
      kind: "image",
      path: built.path,
      name: built.path.split("/").pop(),
      panels: panels.map((asset) => this.panelPayload(asset)),
    };
  }

  /**
   * The sheet editor: a stage the shape of the shot's canvas, with the panels
   * on it where they will actually sit. Drag a panel to place it, take its
   * corner to resize it, reorder the citations in the strip below, scissors
   * per panel. Choosing *which* subject a panel's scissors mean is the subject
   * view's job — opened from the toolbar for the picked panel — so a click on
   * the stage only ever means layout.
   *
   * The preview is composited here in the browser, from per-panel cutouts the
   * server serves out of memory. Nothing touches the input folder until the
   * sheet is confirmed — Accept on a sheet family, Add on the others — and
   * Cancel forgets everything done here, files included, because there are
   * none.
   *
   * On a sheet family OK *commits*: the sheet is the card's one image
   * reference, so confirming what it looks like is the end of the pick.
   * Elsewhere OK saves the group back into the session — the panels stay
   * selected and paired, and Add is still to come, with whatever loose
   * references ride alongside.
   */
  openSheet() {
    // The group being edited: the sheet as it stands, plus any images selected
    // since — which is how pictures are added to an existing sheet.
    const inSheet = new Set(this.sheet);
    let order = this.sheetFamily()
      ? [...this.selectedImages()]
      : [...this.sheetPanels(),
         ...this.selectedImages().filter((a) => !inSheet.has(a.path))];
    // This session's scissors, layout and clicks, committed only by OK — so
    // Cancel really cancels, and cancels everything.
    const cuts = new Map(this.cuts);
    const rects = new Map([...this.rects].map(([path, r]) => [path, [...r]]));
    const points = new Map([...this.points]
      .map(([path, list]) => [path, list.map((point) => ({ ...point }))]));
    const cut = (asset) =>
      cuts.has(asset.path) ? cuts.get(asset.path) : Boolean(this.plate?.cut);
    const needed = () => order.length > 1
      || (order.length === 1 && (cut(order[0]) || rects.has(order[0].path)));

    const W = this.plate.width || 1280, H = this.plate.height || 704;
    let picked = order[0]?.path ?? null;   // the panel the toolbar acts on
    let saving = false, buildError = "";
    let drag = null;                       // strip reorder source index
    let fetchTimer = null;
    // path -> {key, url, pending}: the cut-out panels as object URLs from the
    // server's memory, revoked when the cutout changes and on the way out.
    const urls = new Map();

    const round4 = (v) => Math.round(v * 1e4) / 1e4;
    const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    // The grid cell a panel without a rect sits in — `plate.grid`'s walk in
    // fractions, so the stage agrees with the bake to the pixel.
    const gridRect = (index, count) => {
      const cols = Math.ceil(Math.sqrt(Math.max(1, count)));
      const rows = Math.ceil(count / cols);
      return [(index % cols) / cols, Math.floor(index / cols) / rows,
              1 / cols, 1 / rows];
    };
    const rectOf = (asset) =>
      rects.get(asset.path) ?? gridRect(order.indexOf(asset), order.length);

    const payload = (asset) => ({
      path: asset.path,
      cut: cut(asset),
      ...(rects.has(asset.path)
        ? { rect: rects.get(asset.path).map(round4) } : {}),
      ...(cut(asset) && points.get(asset.path)?.length
        ? { points: points.get(asset.path) } : {}),
      // The cell's framing, baked into the sheet with the rest of the panel.
      ...(this.settings.get(asset.path)?.crop
        ? { crop: this.settings.get(asset.path).crop } : {}),
    });

    // ---- the cutouts, fetched as they are asked for ------------------------
    const wantKey = (asset) => JSON.stringify(
      [asset.path, points.get(asset.path) ?? []]);
    const srcOf = (asset) => (cut(asset) && urls.get(asset.path)?.url)
      || viewUrl(asset.path, { preview: true });
    const fetchCuts = () => {
      for (const asset of order) {
        if (!cut(asset)) continue;
        const key = wantKey(asset);
        const have = urls.get(asset.path) ?? {};
        if (have.key === key || have.pending === key) continue;
        urls.set(asset.path, { ...have, pending: key });
        cutPanel({ model: this.plate.model, segment: this.plate.segment,
                   panels: [payload(asset)] })
          .then((url) => {
            const now = urls.get(asset.path);
            if (!now || now.pending !== key) { URL.revokeObjectURL(url); return; }
            if (now.url) URL.revokeObjectURL(now.url);
            urls.set(asset.path, { key, url });
            buildError = "";
            render();
          })
          .catch((error) => {
            const now = urls.get(asset.path);
            if (!now || now.pending !== key) return;
            urls.set(asset.path, { key: now.key, url: now.url });
            buildError = error.message;
            render();
          });
      }
    };
    // Fetch after the change settles: a run of clicks is many mattes, and only
    // where it ends is a picture anybody is waiting on.
    const schedule = () => {
      clearTimeout(fetchTimer);
      fetchTimer = setTimeout(fetchCuts, 250);
      render();
    };

    // ---- the stage ---------------------------------------------------------
    const stage = el("div", { class: "mmc-plate-stage" });
    stage.style.aspectRatio = W + " / " + H;
    stage.style.maxWidth = "min(100%, calc(48vh * " + (W / H) + "))";
    stage.style.background = greyField(this.plate.backdrop);

    // Select without redrawing: a redraw under a live pointer capture would
    // end the drag it belongs to. The full render comes when the gesture does.
    const pick = (asset, box) => {
      if (picked === asset.path) return;
      picked = asset.path;
      for (const other of stage.querySelectorAll(".mmc-st-panel.picked")) {
        other.classList.remove("picked");
      }
      box?.classList.add("picked");
      renderTools();
    };

    const startMove = (event, box, asset, grip) => {
      const stageRect = stage.getBoundingClientRect();
      const from = rectOf(asset);
      const sx = event.clientX, sy = event.clientY;
      const target = grip || box;
      target.setPointerCapture(event.pointerId);
      const onMove = (ev) => {
        const dx = (ev.clientX - sx) / Math.max(1, stageRect.width);
        const dy = (ev.clientY - sy) / Math.max(1, stageRect.height);
        let r;
        if (grip) {
          // Resize from the corner; the picture inside keeps its own aspect.
          r = [from[0], from[1],
               clampTo(from[2] + dx, 0.04, 2), clampTo(from[3] + dy, 0.04, 2)];
        } else {
          // Move. A sliver has to stay on the canvas, or there is nothing left
          // to take hold of and bring back.
          r = [clampTo(from[0] + dx, 0.03 - from[2], 0.97),
               clampTo(from[1] + dy, 0.03 - from[3], 0.97), from[2], from[3]];
        }
        rects.set(asset.path, r);
        box.style.left = (r[0] * 100) + "%";
        box.style.top = (r[1] * 100) + "%";
        box.style.width = (r[2] * 100) + "%";
        box.style.height = (r[3] * 100) + "%";
      };
      const done = () => {
        target.removeEventListener("pointermove", onMove);
        render();
      };
      target.addEventListener("pointermove", onMove);
      target.addEventListener("pointerup", done, { once: true });
      target.addEventListener("pointercancel", done, { once: true });
    };

    const panelEl = (asset, index) => {
      const r = rectOf(asset);
      const box = el("div", {
        class: "mmc-st-panel" + (asset.path === picked ? " picked" : ""),
        title: t("{name} — drag to place, corner to resize", { name: asset.name }),
      });
      box.style.left = (r[0] * 100) + "%";
      box.style.top = (r[1] * 100) + "%";
      box.style.width = (r[2] * 100) + "%";
      box.style.height = (r[3] * 100) + "%";
      box.style.zIndex = String(index + 1);
      box.appendChild(el("img", { class: "mmc-st-img", src: srcOf(asset),
                                  alt: asset.name, draggable: "false" }));
      box.appendChild(el("span", { class: "mmc-st-no", text: String(index + 1) }));
      const grip = el("div", { class: "mmc-st-grip", title: t("Resize") });
      grip.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        event.preventDefault();
        pick(asset, box);
        startMove(event, box, asset, grip);
      });
      box.appendChild(grip);
      if (cut(asset) && urls.get(asset.path)?.pending) {
        box.appendChild(el("div", { class: "mmc-plate-scan" }));
      }
      box.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        pick(asset, box);
        startMove(event, box, asset, null);
      });
      return box;
    };

    // ---- the toolbar -------------------------------------------------------
    //
    // The picked panel's own tools, then the stage's. The stage is only ever
    // about layout now: choosing which subject a panel's scissors mean is the
    // subject view's job, one picture at a time, where a click cannot also
    // mean a drag — the armed click mode this row used to carry is what made
    // the old editor confusing.
    const pickedAsset = () => order.find((asset) => asset.path === picked) ?? null;
    const which = el("span", { class: "mmc-plate-which" });
    const cutButton = el("button", {
      class: "mmc-ghost mmc-tool",
      "aria-pressed": "false",
      title: t("Lift this panel's subject off its background — or put the background back"),
      text: t("Cut out"),
      onclick: () => {
        const asset = pickedAsset();
        if (!asset) return;
        cuts.set(asset.path, !cut(asset));
        schedule();
      },
    });
    const subjectButton = el("button", {
      class: "mmc-ghost mmc-tool",
      title: t("Crop this panel to the part that is the reference, turn or mirror it, "
             + "and choose the subject the scissors cut out"),
      text: t("Edit…"),
      onclick: async () => {
        const asset = pickedAsset();
        if (!asset) return;
        const setting = this.settings.get(asset.path) || {};
        const got = await openPicture({
          path: asset.path, kind: "image", crop: setting.crop ?? null,
          aspect: this.options.aspect ?? null,
          cutout: { plate: this.plate, cut: cut(asset), points: points.get(asset.path) ?? [] },
        });
        if (!got) return;
        const next = { ...setting };
        if (got.crop) next.crop = got.crop;
        else delete next.crop;
        this.settings.set(asset.path, next);
        cuts.set(asset.path, got.cut);
        if (got.points.length) points.set(asset.path, got.points);
        else points.delete(asset.path);
        schedule();
      },
    });
    const autoButton = el("button", {
      class: "mmc-ghost mmc-tool",
      title: t("Put every panel back in its grid cell"),
      text: t("Auto-arrange"),
      onclick: () => { rects.clear(); schedule(); },
    });
    const tools = el("div", { class: "mmc-plate-tools" },
                     [which, cutButton, subjectButton, autoButton]);

    const caliper = el("div", { class: "mmc-plate-caliper" });
    const say = el("div", { class: "mmc-plate-say" });
    const strip = el("div", { class: "mmc-plate-strip" });
    const okButton = el("button", { class: "mmc-add", onclick: () => finish() });

    const cell = (asset, index) => {
      const on = cut(asset);
      const scissors = el("button", {
        class: `mmc-pl-cut${on ? " on" : ""}`,
        "aria-pressed": String(on),
        title: on
          ? t("{name} is cut out: the subject is lifted off its background onto the flat "
            + "field the panels sit on, so the room it was photographed in stops "
            + "conditioning the render alongside it. Click to keep the background.",
              { name: asset.name })
          : t("{name} is used whole, background and all. Click to lift the subject off it "
            + "— which is what you want when you are citing a person or an object and not "
            + "the place they were photographed in.", { name: asset.name }),
        onclick: (event) => {
          event.stopPropagation();
          cuts.set(asset.path, !on);
          schedule();
        },
      }, [icon("scissors", 12)]);

      const box = el("div", {
        class: `mmc-pl-cell${on ? " cut" : ""}${asset.path === picked ? " picked" : ""}`,
        title: t("{name} — drag to rearrange, click to select", { name: asset.name }),
        onclick: () => { picked = asset.path; render(); },
      }, [
        el("img", { class: "mmc-pl-thumb", src: viewUrl(asset.path, { preview: true }), alt: asset.name }),
        el("span", { class: "mmc-pl-no", text: String(index + 1) }),
        scissors,
        el("button", {
          class: "mmc-pl-x", text: "✕",
          title: t("Take {name} off the sheet", { name: asset.name }),
          onclick: (event) => {
            event.stopPropagation();
            order = order.filter((a) => a.path !== asset.path);
            // On a sheet family every selected image is a panel, so off the
            // sheet is out of the selection; elsewhere the picture goes back
            // to being an ordinary loose pick.
            if (this.sheetFamily()) {
              this.selected = this.selected.filter((a) => a.path !== asset.path);
              this.syncSelected();
              this.renderFoot();
            }
            if (!order.length) { shut(); return; }
            schedule();
          },
        }),
      ]);
      // Drag to rearrange. The panel numbering is the citation — `panel 3` in
      // the caption is cell 3 of this strip — so the order is worth a gesture.
      box.draggable = true;
      box.addEventListener("dragstart", (event) => {
        drag = index;
        event.dataTransfer.effectAllowed = "move";
        // An inert payload: Firefox refuses to start a drag with none, and a
        // real one (a URL) is what ComfyUI's drop handler would try to import
        // if the drop ever escaped the modal.
        event.dataTransfer.setData("text/plain", "");
      });
      box.addEventListener("dragover", (event) => {
        event.preventDefault();
        if (drag === null || drag === index) return;
        const [moved] = order.splice(drag, 1);
        order.splice(index, 0, moved);
        drag = index;
        schedule();
      });
      box.addEventListener("dragend", () => { drag = null; });
      return box;
    };

    const render = () => {
      stage.replaceChildren(...order.map(panelEl));

      // The caliper: what the sheet is, in numbers — panels, the canvas it
      // will bake at (the canvas the shot generates at), what has been cut.
      const parts = order.length > 1 ? [t("{count} panels", { count: order.length })] : [];
      parts.push(`${W} × ${H}`);
      const cutCount = order.filter(cut).length;
      if (cutCount) parts.push(t("{count} cut out", { count: cutCount }));
      if (rects.size) parts.push(t("arranged by hand"));
      caliper.textContent = parts.join("  ·  ");

      say.textContent = buildError;
      say.classList.toggle("bad", Boolean(buildError));
      say.style.display = say.textContent ? "" : "none";

      renderTools();
      strip.replaceChildren(...order.map(cell));
      okButton.textContent = saving
        ? (this.queuedPlate && queueState().remaining > 1 ? t("Waiting for the render…") : t("Laying it out…"))
        : this.sheetFamily()
          ? (order.length > 1 ? t("Add sheet") : t("Add"))
          : t("Use this sheet");
      okButton.disabled = !order.length || saving;
    };
    const renderTools = () => {
      const asset = pickedAsset();
      const on = Boolean(asset && cut(asset));
      which.textContent = asset ? t("Panel {n}", { n: order.indexOf(asset) + 1 }) : "";
      cutButton.disabled = !asset;
      // A text button says what pressing it does, so the state lives in the
      // label rather than in chrome the ghost style does not have.
      cutButton.textContent = on ? t("Keep the background") : t("Cut out");
      cutButton.setAttribute("aria-pressed", String(on));
      subjectButton.disabled = !asset;
      autoButton.disabled = !rects.size;
    };

    const finish = async () => {
      if (saving) return;
      this.cuts = cuts;
      this.rects = rects;
      this.points = points;
      if (!needed()) {
        if (this.sheetFamily()) {
          shut();
          // A lone uncut picture *is* the reference: attached as itself.
          this.close([{ ...order[0], ...(this.settings.get(order[0].path) || {}) }]);
          return;
        }
        // A group of one uncut picture is not a sheet — it dissolves back into
        // a loose pick, which is also how a sheet is dismantled on purpose.
        const before = this.sheet;
        this.sheet = [];
        shut();
        this.refreshSheetCells([...new Set(before)]);
        this.renderFoot();
        return;
      }
      if (this.sheetFamily()) {
        // Accept is the approval, so this is the one moment a file is made.
        saving = true;
        buildError = "";
        render();
        try {
          const built = await this.buildPlate({ ...this.plate,
            panels: order.map((asset) => this.panelPayload(asset)) });
          shut();
          this.close([this.sheetAnswer(built, order)]);
        } catch (error) {
          saving = false;
          buildError = error.message;
          render();
        }
        return;
      }
      // Elsewhere the group holds in the session and Add writes the file.
      const before = this.sheet;
      this.sheet = order.map((a) => a.path);
      shut();
      this.refreshSheetCells([...new Set([...before, ...this.sheet])]);
      this.renderFoot();
    };

    const sheetEl = el("div", { class: "mmc-plate-edit" }, [
      el("div", { class: "mmc-plate-title", text: t("Combine into one sheet") }),
      el("div", { class: "mmc-plate-stage-wrap" }, [stage]),
      say,
      tools,
      caliper,
      strip,
      el("div", { class: "mmc-plate-foot" }, [
        el("button", { class: "mmc-ghost", text: t("Cancel"), onclick: () => shut() }),
        okButton,
      ]),
    ]);
    const overlay = el("div", {
      class: "mmc-overlay",
      onpointerdown: (event) => { if (event.target === overlay) shut(); },
      // Same seal as the picker's own overlay: a panel dropped outside the
      // strip must not fall through to ComfyUI's file-import drop handler.
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => { event.preventDefault(); event.stopPropagation(); },
    }, [sheetEl]);
    const remove = mountOverlay(overlay, () => shut());
    this.repaintSheet = render;
    const shut = () => {
      this.repaintSheet = null;
      clearTimeout(fetchTimer);
      for (const held of urls.values()) {
        if (held.url) URL.revokeObjectURL(held.url);
      }
      urls.clear();
      remove();
    };
    schedule();
  }

  /** Select every one of `assets` that is not selected yet and still fits, in
   *  the order given. One redraw for the lot: a folder can be hundreds. */
  take(assets) {
    if (this.options.viewOnly || !assets.length) return;
    if (this.options.single) { this.toggleTo(assets[assets.length - 1]); return; }
    const known = new Set(this.selected.map((a) => a.path));
    for (const asset of assets) {
      if (known.has(asset.path) || !this.room(this.targetKind(asset))) continue;
      known.add(asset.path);
      this.selected.push(asset);
    }
    this.syncSelected();
    this.renderFoot();
  }

  toggleTo(asset) {
    if (!this.selected.some((a) => a.path === asset.path)) this.toggle(asset);
  }

  /** Shift-click while picking: `markRun`'s rules, for the selection. Taken
   *  from the anchor outwards, so the order is the way it was dragged and a run
   *  longer than the slots fills them from the end it started at. */
  toggleRun(asset) {
    const rows = this.visible();
    const from = rows.findIndex((a) => a.path === this.anchor);
    const to = rows.findIndex((a) => a.path === asset.path);
    if (this.options.single || from < 0 || to < 0) { this.toggle(asset); return; }
    const run = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
    this.anchor = asset.path;
    this.take(from > to ? run.reverse() : run);
  }

  toggle(asset) {
    if (this.options.viewOnly) return;
    this.anchor = asset.path;
    const at = this.selected.findIndex((a) => a.path === asset.path);
    if (at >= 0) this.selected.splice(at, 1);
    else if (this.options.single) this.selected = [asset];
    else if (this.room(this.targetKind(asset))) this.selected.push(asset);
    else return;  // at capacity: the counter already says why
    // Deselecting a paired picture takes it off the sheet too — the sheet is
    // made of selected pictures — and the badges behind it renumber.
    if (at >= 0 && this.sheet.includes(asset.path)) {
      this.sheet = this.sheet.filter((path) => path !== asset.path);
      this.refreshSheetCells([asset.path, ...this.sheet]);
    }
    this.syncSelected();
    this.renderFoot();
  }

  /** The bucket the counter reads. A view of one kind counts that kind. A
   *  view of several has no bucket of its own, so it counts where the last pick
   *  went — and before there is one, what the opener is mostly after. */
  bucket() {
    if (this.kind === "refmods") return "image";
    if (this.kind === "renders" && this.renderType !== "all") return this.renderType;
    if (this.kind !== "renders" && this.kind !== "inputs") return this.kind;
    const last = this.selected.at(-1);
    if (last) return this.targetKind(last);
    return this.kind === "renders" ? (this.options.rendersBucket ?? "video")
      : this.options.kinds.find((kind) => MEDIA.includes(kind));
  }

  renderFoot() {
    clearTimeout(this.warnTimer);
    clearTimeout(this.armTimer);
    this.deleteArmed = false;
    // viewOnly has nothing to commit, but organizing still needs its buttons.
    this.foot.style.display = this.options.viewOnly && !this.organize ? "none" : "";

    if (this.organize) {
      this.slots.classList.remove("full");
      this.slots.textContent = this.marked.length
        ? t("{count} marked", { count: this.marked.length })
        : t("Click to mark, shift-click for a run");
      this.deleteButton = el("button", {
        class: "mmc-del", text: t("Delete"), disabled: !this.marked.length,
        onclick: () => this.confirmDelete(),
      });
      // Mark everything in sight — what makes clearing a shelf of hundreds of
      // stale files (a `_plates` folder full of old sheets, say) one press
      // instead of hundreds.
      const inView = this.visible();
      const allMarked = inView.length
        && inView.every((asset) => this.marked.includes(asset.path));
      this.foot.replaceChildren(
        this.slots,
        el("button", {
          class: "mmc-ghost", disabled: !inView.length,
          text: allMarked ? t("Unmark all") : t("Mark all"),
          onclick: () => {
            this.marked = allMarked ? []
              : [...new Set([...this.marked, ...inView.map((asset) => asset.path)])];
            this.renderGrid();
            this.renderFoot();
          },
        }),
        el("button", {
          class: "mmc-ghost", text: t("Move to…"), disabled: !this.marked.length,
          onclick: () => this.moveMenu(),
        }),
        // One zip of the marked set, so a shelf of keepers comes off a remote
        // box in one press rather than a click per file.
        el("button", {
          class: "mmc-ghost", text: t("Download {count}", { count: this.marked.length }),
          disabled: !this.marked.length,
          onclick: () => download(this.marked, { name: this.here().split("/").pop() || undefined }),
        }),
        this.deleteButton,
        el("button", { class: "mmc-add", text: t("Done"), onclick: () => this.setOrganize(false) }),
      );
      return;
    }

    this.deleteButton = null;
    const panels = this.sheetFamily() ? [] : this.sheetPanels();
    // Named after what pressing it produces. On a sheet family the whole image
    // selection is one sheet — that is the family's grammar, not a choice — so
    // the button says so, and pressing it goes through the sheet editor where
    // the composite is looked at before it lands.
    this.addButton = el("button", {
      class: "mmc-add",
      text: this.sheetFamily() && this.selectedImages().length > 1 ? t("Add sheet") : t("Add"),
      onclick: () => this.commit(),
    });
    const row = [
      this.slots,
      el("button", { class: "mmc-ghost", text: t("Cancel"), onclick: () => this.close(null) }),
      this.addButton,
    ];
    // Every picture in sight, for an opener that wants a folder of them. Clips
    // are left out unless it takes "all": a reference set is one or the other.
    const wanted = this.options.bulk === "all" ? (asset) => MEDIA.includes(asset.kind) && this.options.kinds.includes(asset.kind)
      : (asset) => asset.kind === "image";
    const pictures = this.options.bulk
      ? this.visible().filter((asset) => wanted(asset) && !this.options.held?.has(asset.path)) : [];
    if (pictures.length) {
      const all = pictures.every((asset) => this.selected.some((a) => a.path === asset.path));
      row.splice(1, 0, el("button", {
        class: "mmc-ghost mmc-all", text: all ? t("Select none") : t("Select all"),
        onclick: () => {
          if (!all) { this.take(pictures); return; }
          this.selected = [];
          this.syncSelected();
          this.renderFoot();
        },
      }));
    }
    // Combine: lay the selected pictures out as one sheet, which then attaches
    // as a single reference and stays paired until it is taken off the piece.
    // Only where that is a choice — a sheet family has no button because its
    // selection is the sheet already. Cutting is not why anybody comes here
    // any more: the scissors live on the cells.
    if (this.sheetsPossible() && !this.sheetFamily()) {
      const joinable = new Set([...panels.map((a) => a.path),
                               ...this.selectedImages().map((a) => a.path)]).size;
      row.splice(2, 0, el("button", {
        class: "mmc-ghost mmc-connect",
        text: panels.length ? t("Edit sheet…") : t("Combine…"),
        title: t("Lay the selected pictures out as one sheet — arrange them on the shot's "
               + "canvas and attach the result as a single reference."),
        disabled: !(panels.length || joinable >= 2),
        onclick: () => this.openSheet(),
      }));
    }
    this.foot.replaceChildren(...row);
    if (this.options.single) {
      this.slots.textContent = this.selected.length ? t("1 selected") : t("Pick one");
      this.slots.classList.remove("full");
    } else if (!this.options.capacity
        || this.options.capacity(this.bucket()).max === Infinity) {
      // Nothing to fill, so nothing is reported as filling it: a caller with no
      // buckets gets a count. "0 / ∞ slots filled" would be a control pretending
      // to be a limit.
      this.slots.textContent = this.selected.length
        ? t("{count} selected", { count: this.selected.length })
        : t("Pick as many as you like");
      this.slots.classList.remove("full");
    } else if (this.bucketless(this.bucket())) {
      // "0 / 0 slots filled" would be a limit reported on something never taken.
      this.slots.textContent = this.selected.length
        ? t("{count} selected", { count: this.selected.length })
        : t("Click a file to view it");
      this.slots.classList.remove("full");
    } else {
      const bucket = this.bucket();
      const { used, max } = this.options.capacity(bucket);
      const filled = used + this.claimed(bucket);
      // A clip taken for its sound alone is not in this tab's bucket, so it is
      // reported against the one it does land in rather than silently omitted.
      const elsewhere = bucket === "audio" ? 0 : this.claimed("audio");
      const audio = this.options.capacity("audio");
      this.slots.textContent = t("{filled} / {max} slots filled", { filled, max })
        + (elsewhere ? t(" · {used} / {max} audio", { used: audio.used + this.claimed("audio"), max: audio.max }) : "");
      this.slots.classList.toggle("full", filled >= max);
    }
    if (this.options.bulk && !this.selected.length) this.slots.textContent += t(" · shift-click for a run");
    // The group is one of the slots, and the counter says which.
    if (panels.length > 1) {
      this.slots.textContent += t(" · sheet of {count}", { count: panels.length });
    }
    // A cut sheet is a matte per panel and takes its turn on the queue; while
    // that turn is somebody's render, the greyed Add says what it is waiting
    // on rather than just being grey (#89). Cancel still works, and it takes
    // the waiting job off the queue with it.
    if (this.committing && this.queuedPlate && queueState().remaining > 1) {
      this.slots.textContent = t("Waiting for the render…");
    }
    this.addButton.disabled = this.selected.length === 0 || this.committing;
  }

  /** `api.buildPlate`, remembering the queue entry while there is one, so a
   *  picker closed mid-wait can drop it. An uncut sheet never queues — the
   *  route answers it inside the request — and never lands here. */
  async buildPlate(body) {
    let unwatch = null;
    try {
      return await buildPlate(body, {
        onQueued: (promptId) => {
          this.queuedPlate = promptId;
          // The label follows the queue: "waiting" while a render is ahead,
          // "laying it out" once the sheet's own turn comes.
          unwatch = watchQueue(() => { this.renderFoot(); this.repaintSheet?.(); });
        },
      });
    } finally {
      unwatch?.();
      this.queuedPlate = null;
    }
  }

  pickFile() {
    const input = el("input", { type: "file", accept: ACCEPT[this.kind], multiple: !this.options.single });
    input.style.display = "none";
    input.addEventListener("change", async () => {
      const files = Array.from(input.files || []);
      input.remove();
      if (!files.length) return;
      this.uploadButton.disabled = true;
      this.uploadButton.textContent = t("Uploading…");
      // An upload lands on the shelf being looked at — that is what makes a
      // shelf a place rather than a filter.
      const into = this.shelf === "all" || this.shelf === "fav" ? "" : this.shelf;
      try {
        const added = [];
        // A .safetensors on the RefMod tab goes to models/refmods, read as a
        // mod on the way in; the row comes back and the tab is re-read.
        if (this.kind === "refmods") {
          // A RefMod is a character: the file lands, and a cast member named
          // after it is filed in the library at the same time, so it is in
          // the roster the next "From the library" opens on.
          for (const file of files) {
            const mod = await uploadRefMod(file, into);
            added.push(mod);
            await memberFromMod(mod).catch(() => {});
          }
          this.uploadButton.textContent = this.uploadLabel();
          await this.load({ force: true });
          return;
        }
        for (const file of files) added.push(await upload(file, into));
        // "Uploading…" stops when the uploading does. It used to stay up for the
        // re-listing that followed, so a finished upload read as a stuck one and
        // got reported as one (#4).
        this.uploadButton.textContent = this.uploadLabel();
        // Each row came back complete, so the grid redraws from what is already
        // known. A file neither the browser nor core can classify has no kind to
        // draw a cell with, and that one case reads the folder properly.
        if (added.every((asset) => asset.kind)) this.absorb(added);
        else await this.load({ force: true });
      } catch (error) {
        this.grid.replaceChildren(el("div", { class: "mmc-empty", text: t("Upload failed: {error}", { error: error.message }) }));
      } finally {
        this.uploadButton.disabled = false;
        this.uploadButton.textContent = this.uploadLabel();
      }
    });
    document.body.appendChild(input);
    input.click();
  }

  async commit() {
    if (!this.selected.length || this.committing) return;
    // On a sheet family the image selection *is* the sheet, and a *layout* is
    // confirmed by being looked at: two or more pictures still leave through
    // the editor. A lone cut picture no longer does — its cell has been
    // showing the cutout since the scissors were pressed, so there is nothing
    // left for the editor to reveal.
    if (this.sheetFamily() && this.selectedImages().length > 1) {
      this.openSheet();
      return;
    }
    const panels = this.sheetFamily() ? [] : this.sheetPanels();
    const grouped = new Set(panels.map((asset) => asset.path));
    const loose = this.selected.filter((asset) => !grouped.has(asset.path));
    // A loose picture the scissors touched closes as a plate of one — the cut
    // baked exactly once, here, the way a sheet's is on Accept. The rest
    // attach as themselves.
    const cut = loose.filter((asset) => this.chipPossible(asset) && this.sheetNeeded([asset]));
    const plain = loose.filter((asset) => !cut.includes(asset))
      .map((asset) => ({ ...asset, ...(this.settings.get(asset.path) || {}) }));
    if (!cut.length && (!panels.length || !this.sheetNeeded(panels))) {
      this.close(plain);
      return;
    }
    // Each group closes as one thing, because it is one thing: the file the
    // server wrote, and the pictures it was laid out from — `Editor.attachAssets`
    // turns each into one reference. Usually the file exists already (the
    // sheet editor or the chip's preview built its panels), so these awaits
    // are mostly stats; they are awaited anyway because the selection may have
    // changed since — a panel deselected from the grid.
    this.committing = true;
    this.renderFoot();
    try {
      const answers = [];
      if (panels.length && this.sheetNeeded(panels)) {
        const built = await this.buildPlate({ ...this.plate,
          panels: panels.map((asset) => this.panelPayload(asset)) });
        answers.push(this.sheetAnswer(built, panels));
      }
      for (const asset of cut) {
        const built = await this.buildPlate({ ...this.plate,
          panels: [this.panelPayload(asset)] });
        answers.push(this.sheetAnswer(built, [asset]));
      }
      this.close([...answers, ...plain]);
    } catch (error) {
      this.committing = false;
      this.renderFoot();
      this.warn(error.message);
    }
  }

  close(result) {
    // Written before anything is taken down: the place is read off the grid.
    this.leavePlace();
    // Which view is "last" is whichever was chosen, browsed or picked from. One
    // that was only opened on because the slot takes nothing else, and then
    // cancelled, leaves it alone.
    if (this.loaded && !this.moved && (this.options.viewOnly || result?.length)) this.rememberView();
    this.closed = true;
    clearTimeout(this.warnTimer);
    clearTimeout(this.armTimer);
    // Cancel while a cut sheet waits behind a render: the job would otherwise
    // run for nobody and write a plate nothing attaches.
    if (this.queuedPlate !== null) dropQueued(this.queuedPlate);
    for (const held of this.cutUrls.values()) {
      if (held.url) URL.revokeObjectURL(held.url);
    }
    this.cutUrls.clear();
    this.resize?.disconnect();
    this.observer?.disconnect();
    this.waves?.disconnect();
    this.unmount();
    this.resolve(result);
  }
}
