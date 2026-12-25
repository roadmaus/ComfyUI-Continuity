// The preset library: the window you save a setup into and get it back from.
//
// It is the gallery's window with a different grid in it — scope tabs where the
// source tabs are, the folders down the left, search in the head — because a user
// who has opened the gallery once has already learned this one. It reopens where
// it was left, as the gallery does. What differs is the cell: a preset is picked
// by its name as much as by its picture, so the card is a whole picture with a
// name and a line of numbers under it. What is *in* a preset is not on the card:
// the panel beside the grid lists it, and seven coloured chips under every
// picture were louder than the pictures.
//
// The Style tab keeps the strip of chips over its grid: it is the Library tab's
// layout, which has a rail of its own where the folders would go.
//
// **The hero is the strip.** The node face already draws the piece as blocks at
// their real relative lengths, merged shots closed up under one casing; that
// drawing *is* the shape of the piece and it is generated from data the preset
// already holds. Where the preset carries a cover — the render it was saved from
// — the cover takes the band and the lane is redrawn as a ruler across its foot,
// so the shape stays legible without competing with the picture.
//
// Nothing here stores an image. A cover is a filename in the output folder and a
// block's picture is a filename the preset had to hold anyway; both are served by
// routes that shipped long before presets did.
//
// **The Library tab is the prompt library** (`librarytab.js`): outfits, poses,
// light, places, and Style, which is the category drawn here. What follows is
// about that one.
//
// **Style is the one exception, and it is a catalogue rather than a
// shelf.** Its rows are the vendored H3 Style Atlas — shipped, read-only, stills
// included — so its cards draw pictures this pack has on disk and its bar has
// nothing to save. It is a fourth scope because that is exactly what it is: a
// style is a thing a preset can be *of*, applicable to all three nodes and
// capturable off none of them. The module that builds those rows is imported the
// first time the tab is opened, and never at boot.
//
// **The Cast tab is a roster.** Its rows are people rather than setups — one
// member each, their pictures named rather than handled, so casting them into a
// piece attaches the files as it goes. Nothing is captured off a node *here*:
// somebody is kept from the star on their own card on the cast shelf, which is
// where they are being looked at, and this tab is where they are found again. See
// `presets.captureSubject`.

import { el, icon, mountOverlay } from "./dom.js";
import { t } from "./i18n.js";
import { deleteRefMod, describeRefMod, isRefMod, makeRefMod, moveRefMod, renderMeta, stillUrl,
         uploadRefMod, viewUrl } from "./api.js";
import { DEFAULT_SPACE, SUBFOLDER as MOD_FOLDER, castFamilies, forgetMods, keepSteps, modIn, modRow, modRows, modeWord, remakeMods, remakeRows } from "./refmod.js";
import { WearsPanel } from "./wears.js";
import { rememberedWeights } from "./models.js";
import { atlasRef } from "./presets/atlasref.js";
import { openPicker } from "./picker.js";
import { FolderSide, folderList, topOf } from "./foldertree.js";
import { familyLabel } from "./setups.js";
import { downloadMod, openLoraMenu, openMenu, noteField, sizeRows, triggerField, MARKER_LABEL,
         MARKER_NOTE, ROLES, TAKES_NOTE } from "./cast.js";
import { openLoras } from "./loras.js";
import { describeMember, refineButton } from "./refine.js";
import { SUBJECT_TAKES, landLooks, seedFeatures, showSeconds, splitTriggers, tagIndex, tidyWears, wearOn,
         GUIDE_LORA_STRENGTH, guideLoraStyle, DEFAULT_VIDEO_FAMILY, checkpointsOf, routing, routesOf } from "./state.js";
import { neuralDial } from "./neural.js";
import { attributeWarning, styleAttributes } from "./presets/stylelib.js";
import { BUILTIN } from "./presets/builtin.js";
import * as P from "./presets.js";
import { STYLE, ownStyleRow } from "./library.js";
import { LibraryTab } from "./librarytab.js";

const SHELF_ALL = "all";
const SHELF_FAV = "fav";
// Shelves that are not folders. A colon is the one thing `folderName` strips, so
// no folder somebody makes can be called one of these.
const SHELF_MINE = "is:mine";
const SHELF_SHIPPED = "is:shipped";
const SHELF_FAMILY = "family:";
const SHELF_KIND = "kind:";
const KIND_LABEL = { person: "People", object: "Objects", scene: "Places", style: "Looks" };

const within = (folder, parent) => folder === parent || folder.startsWith(`${parent}/`);

/** What was typed as a folder, as a path: `Ads / Spring/` is `Ads/Spring`. */
export const folderName = (typed) => String(typed ?? "").replace(/:/g, "")
  .split("/").map((part) => part.trim()).filter(Boolean).join("/");

// Cards are materialised a batch at a time behind a sentinel — the picker's own
// deal for the same problem. The Style tab is 941 rows, and rebuilding all of
// them on every keystroke of the search is a tab that stutters.
const PAGE_SIZE = 60;

/**
 * Open the library.
 *
 * @param {object} options
 * @param {object} options.target  what a preset can be applied to:
 *   `{scope, label, capture(), apply(body, keys, fromScope), arch()}`. Null opens
 *   the library read-only, which is what the node context menu does when there is
 *   nothing sensible to apply to.
 * @param {string} [options.scope]  which tab to open on, where the caller knows
 *   better than the target does — the cast shelf's own way in wants the roster,
 *   not the piece the roster would be applied to.
 * @param {string} [options.category]  which category of the Library tab.
 * @param {string} [options.entry]  the id of an entry of that category whose page to open on.
 * @param {string} [options.reveal]  a mod's path (`refmod:cast/anna`) to open
 *   the Cast tab's Saved references panel on — a card's "Show in library".
 * @param {object} [options.restyle]  open the Style tab as a picker for the
 *   guide-LoRA pass: `{frame, family, file, onRestyle}`. `frame` is a URL of
 *   the render's own frame, held on the left of a wipe while looks are
 *   pressed; `file` the style file's name under models/loras, or "" when none
 *   is installed; `onRestyle({row, clip, attributes, strength})` is called
 *   with the pick and the window closes on it.
 * @returns {Promise<void>}
 */
export function openPresetLibrary(options) {
  return new Promise((resolve) => new PresetLibrary(options, resolve).mount());
}

/** What stands in for a face on a member kept in words alone. Follows `takes`,
 *  the same four `cast.js` draws — a person glyph over a described loft says the
 *  wrong thing. */
const CAST_GLYPH = { person: "face", object: "weights", scene: "image", style: "effect" };

/** What each file lends them, by slot. Off `ROLES` rather than written out
 *  again: the shelf and the sheet answer the same question and must answer it
 *  in the same words. */
const ROLE = Object.fromEntries(ROLES.map((role) => [role.key, role]));

/**
 * A style's opening clauses as something you would type after an `@`.
 *
 * Off the lead rather than the whole descriptor: the lead is the medium, which
 * is what the look is *called* — `@lego_brickfilm`, `@claymation`. Trimmed to
 * three words because the handle is written into a prompt by hand and a
 * forty-character one never will be.
 *
 * It has to satisfy `state.SUBJECT_HANDLE_RE`, which every subject's does: a
 * letter, then letters, digits and underscores, up to 32. A quarter of the
 * atlas opens on a number — "2D cutout-paper", "1970s educational film", "16 mm
 * grain" — and `addSubjectToPiece` answers a handle it cannot use by falling
 * back to the word "subject". So every one of those looks was cast as
 * `@subject`, while the button that cast it promised `@2d_cutout_paper` in its
 * own tooltip. A leading digit is kept, not dropped — "2d_cutout_paper" and
 * "d_cutout_paper" are not the same name — so the prefix goes in front of it.
 */
export function styleHandle(lead) {
  const words = String(lead ?? "").toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/).filter(Boolean).slice(0, 3);
  const handle = words.join("_") || "look";
  return (/^[a-z]/.test(handle) ? handle : `look_${handle}`).slice(0, 32)
    .replace(/_+$/, "") || "look";
}

/** mm:ss, which is how a length is read off a strip. */
function clock(seconds) {
  const whole = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * One of a style's frames, as a cast member ready to be applied.
 *
 * The descriptor tells the model what the look is called; the frame shows it
 * one. For a medium nobody has a folder of — a 1972 educational puppet show, a
 * needle-felted diorama — the second is the only one you can get, which is why
 * the full-size frames are vendored at all rather than streamed on demand: a
 * node that needs the network to hand you a picture is a node that is broken on
 * half the machines it runs on.
 *
 * It is a subject rather than an attachment, because that is what this is:
 * `takes: "style"` is the pack's own word for a picture whose medium, palette
 * and rendering are kept and whose subject and layout are dropped — which is
 * precisely the distinction the descriptor is being cut along.
 *
 * The still is cited where it sits — `atlas:000123`, an address of its own that
 * `api.viewUrl` and `media.resolve` both know. It used to be copied into
 * `input/style_refs/` instead, on the grounds that an input-relative path was
 * the only kind of address anything downstream took; the copy was a file per
 * look ever cast, kept forever, sitting in the picker and in every core
 * LoadImage combo on the canvas. See `presets/atlasref.js`.
 *
 * Out here rather than on the library, because the `/` menu casts a look too and
 * has no library open to ask.
 */
export function styleCastMember(row, index = 0) {
  const clip = row?.data?.style?.clips?.[index];
  if (!clip) throw new Error(t("that style has no frame"));
  return {
    handle: styleHandle(row.name),
    takes: "style",
    description: row.data.style.text,
    files: [{ slot: "from", filename: atlasRef(clip), kind: "image", ref_size: "max" }],
  };
}

class PresetLibrary {
  constructor({ target = null, scope = null, category = null, entry = null, reveal = null, restyle = null }, resolve) {
    this.target = target;
    this.resolve = resolve;
    // The Style tab as a picker for the guide-LoRA pass — see `openPresetLibrary`.
    // The attributes are the selected look's until somebody edits them, and go
    // back to the look's when another look is pressed; the strength and the
    // wipe's seam outlive a selection, because they are about the render.
    this.restyle = restyle;
    this.attributes = null;
    this.attributesOf = null;
    this.strength = GUIDE_LORA_STRENGTH.default;
    this.seam = 50;
    // The Cast tab's other half: every RefMod on the machine, in the column the
    // inspector uses elsewhere. `reveal` is the one to scroll to and light on
    // arrival; `modArmed` is the one whose Delete has been pressed once.
    this.mods = [];
    this.modsFailed = null;
    this.modsRead = false;
    this.reveal = reveal;
    this.modArmed = null;
    // Members' bodies, read once for the panel's "in @anna" line: the index row
    // says how many files a member has, not which.
    this.bodies = new Map();
    // Opens on the scope the node can actually take, because that is what you
    // came for — unless the caller asked for a tab by name, which is what a
    // "From the library" button on a shelf is doing. The tabs are still there to
    // browse the rest.
    // With no node behind it there is no such answer, and it is the tab last used.
    this.place = P.libraryPlace();
    this.scope = restyle ? "style" : (scope ?? target?.scope ?? this.place.tab ?? "piece");
    this.query = "";
    this.shelf = this.shelfLeft();
    // The preset being dragged onto a folder.
    this.dragging = null;
    this.rows = [];
    this.selected = null;      // the row the inspector is showing
    this.body = null;          // its sections, once fetched
    // Which of a style's frames is the one to cast. Per selection, like the
    // body: a style read off five clips offers five, and the first is the one
    // the card already showed you.
    this.stillIndex = 0;
    this.keys = new Set();     // which of them are ticked
    this.problem = null;
    this.busy = false;
    // A member's pictures on the queue, being saved as mods — `{count, mode,
    // progress}` for the sheet's ledger — and what went wrong last time.
    this.encoding = null;
    this.modNote = null;
    // What each family gets when it renders a stored member — the same panel
    // the shelf's card draws, over the member's stored files rather than a
    // piece's assets. See `wears.js`.
    this.wears = new WearsPanel({
      families: () => this.modFamilies(),
      looks: (member) => this.lookEntries(member),
      canvas: () => null,
      busy: () => this.encoding,
      note: () => this.modNote,
      // Only with a piece behind the library — the VAE is the piece's.
      canSave: () => Boolean(this.target?.vae),
      save: (member, mode, family) => this.keepAsMod(member, mode, family),
      remake: (member, mode, mods, family) => this.remake(member, mode, mods, family),
      clear: (member, family, paths) => this.forgetMods(member, family, paths),
      library: (path) => { this.reveal = path; this.closeSheet(); this.renderInspector(); },
      hangLora: (member, family, reveal) => this.addLora(member, family, reveal),
      loraMenu: (anchor, member, family, entry) => this.pickLora(anchor, member, family, entry),
      touch: () => this.queueSave(),
      commit: () => this.flushSave(),
      redraw: () => { if (!this.sheetTyping()) this.renderSheet(); },
    });
    // The shipped catalogue, read on first sight of its tab. Kept apart from
    // `rows` rather than folded into it: nothing that writes a user's library
    // should ever have nine hundred read-only rows in its hands.
    this.styles = [];
    // Why the catalogue is empty: never asked for, or asked for and refused.
    this.atlasFailed = null;
    this.stylesLoading = false;
    this.atlas = null;
    // The Library tab's other categories. Not where a look is being picked for
    // the restyle pass, which reads the atlas's frames and nothing else.
    this.lib = restyle ? null : new LibraryTab(this, { handleOf: styleHandle });
    if (category && this.lib) this.lib.category = category;
    if (entry && this.lib) this.lib.opened = entry;
    // The grid, materialised in batches — see `appendCards`.
    this.gridRows = [];
    this.visibleCount = PAGE_SIZE;
    this.cards = new Map();
    this.observer = null;
    // Which preset's Delete is armed, if any — the picker's two-press confirm.
    this.armed = null;
    // The member the editor sheet is open on, if any. The sheet takes the whole
    // split rather than sitting in the 306px inspector — see `renderSheet`.
    this.editing = null;
    this.saveTimer = null;
  }

  mount() {
    this.grid = el("div", { class: "mmc-preset-grid" });
    this.inspector = el("aside", { class: "mmc-preset-insp" });
    this.problemLine = el("div", { class: "mmc-preset-problem", style: { display: "none" } });

    this.search = el("input", {
      class: "mmc-search",
      type: "search",
      placeholder: t("Search presets…"),
      oninput: (event) => { this.query = event.target.value.toLowerCase(); this.renderGrid(); },
      onkeydown: (event) => event.stopPropagation(),
    });

    this.side = new FolderSide({
      open: () => this.place.sidebar,
      keep: (open) => { this.place.sidebar = open; P.keepLibraryPlace(this.place); },
      pick: (key) => this.openShelf(key),
    });

    this.tabs = P.SCOPES.map((scope) => el("button", {
      class: "mmc-tab",
      "aria-selected": scope === this.scope,
      text: t(P.SCOPE_LABEL[scope]),
      onclick: () => this.selectScope(scope),
    }));

    // The chips go in the picker's scrolling strip: a library filed into more
    // folders than fit scrolls sideways rather than growing rows downwards and
    // pushing the grid off the modal.
    this.shelfRow = el("div", {
      class: "mmc-shelf-strip mmc-preset-shelf-strip",
      onkeydown: (event) => this.keyShelves(event),
    });
    // CSS overflow alone does not turn a mouse's vertical wheel sideways.
    // Keep trackpad horizontal gestures native; cancel only a wheel we move.
    this.shelfRow.addEventListener("wheel", (event) => this.scrollShelves(event), { passive: false });
    this.bar = el("div", { class: "mmc-modal-bar" });

    // The two faces of the window: the grid with its inspector, and the editor
    // sheet that replaces both. Built together and swapped by `renderSheet`,
    // rather than the sheet being a second overlay — it is the same window
    // showing one person instead of all of them, and a modal over a modal would
    // say otherwise.
    this.split = el("div", { class: "mmc-preset-split" }, [this.side.side, this.grid, this.inspector]);
    this.sheet = el("div", { class: "mmc-cast-sheet", style: { display: "none" } });
    this.shelves = el("div", { class: "mmc-shelves" }, [this.shelfRow]);

    this.closeButton = el("button", { class: "mmc-close", text: "✕", title: t("Close"), onclick: () => this.close() });
    this.head = el("div", { class: "mmc-modal-head" }, [
      el("div", { class: "mmc-gal-tabs" }, this.tabs),
      ...(this.lib ? [this.lib.head] : []),
      this.closeButton,
    ]);
    // One column, except on the Library tab, which lays the same parts out
    // beside its rail (`.mmc-lib-open`).
    this.frame = el("div", { class: "mmc-preset-frame" }, [
      ...(this.lib ? [this.lib.rail] : []),
      this.shelves,
      this.problemLine,
      this.split,
      this.sheet,
      ...(this.lib ? [this.lib.sheet] : []),
    ]);
    this.modal = el("div", { class: "mmc-modal mmc-gal mmc-preset-win" }, [this.head, this.frame]);
    this.renderBar();
    this.side.watch(this.modal);
    this.modal.style.position = "relative";

    this.overlay = el("div", {
      class: "mmc-overlay",
      onpointerdown: (event) => { if (event.target === this.overlay) this.close(); },
      // A card let go of beside the folders stops here, as in the gallery: past
      // the overlay is ComfyUI's own drop handler, which would import it.
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => { event.preventDefault(); event.stopPropagation(); },
    }, [this.modal]);

    this.unmount = mountOverlay(this.overlay, () => this.close());
    this.renderInspector();
    this.load();
    // Opened straight onto the Style tab — which is what a caller asking for
    // `scope: "style"` is doing, and what the `/` menu's door does every time.
    // The atlas used to be read by `selectScope` alone, so arriving on the tab
    // without pressing it left the grid on its own empty-state line: "The style
    // atlas could not be read", about a read nobody had started.
    if (this.scope === "style") this.readAtlas();
    if (this.scope === "cast") this.loadMods();
    this.lib?.redrawStrips();
    if (this.scope === "style") this.lib?.open();
  }

  /**
   * The search, and the verbs that make a preset: in the head beside the tabs,
   * and on the Library tab under them, where its rail starts.
   *
   * Rebuilt per scope rather than built once, for the Style tab's sake — the
   * catalogue is shipped and read-only, so Save, Import and *From a render* have
   * nothing to act on there and are gone rather than dimmed. The search element
   * itself is carried across, so switching tabs does not drop what was typed in
   * it or the caret sitting in it.
   */
  renderBar() {
    const catalogue = this.scope === "style";
    const roster = this.scope === "cast";
    if (catalogue && this.lib) this.frame.insertBefore(this.bar, this.shelves);
    else this.head.insertBefore(this.bar, this.closeButton);
    this.search.placeholder = this.lib?.active ? t("Search the library…") : catalogue
      ? t("Search styles…")
      : roster ? t("Search the cast…") : t("Search presets…");
    // Nothing on the Cast tab is captured off a node, so the two verbs that read
    // one are gone rather than dimmed: a member is kept from the ★ on their own
    // card, and a render holds a workflow rather than a person. Import stays —
    // a roster is exactly the thing you carry between machines.
    if (catalogue && this.lib) { this.bar.replaceChildren(...this.lib.renderBar()); return; }
    this.bar.replaceChildren(this.side.button, this.search, ...(catalogue ? [] : [
      el("button", {
        class: "mmc-organize",
        title: roster
          ? t("A .safetensors RefMod made anywhere — they join the cast, named after the "
            + "file. Or a .json of cast members exported from another machine.")
          : t("Read a .json of presets exported from another machine"),
        onclick: () => this.importFile(),
      }, [icon("folder", 14), el("span", { text: t("Import") }),
          ...(roster ? [el("span", { class: "mmc-preset-import-kinds", text: ".json · .safetensors" })] : [])]),
      // Not conditional on a target, unlike the button beside it: this reads a
      // file rather than a node, so it works in the read-only library the
      // context menu opens — and on a machine whose renders came from somewhere
      // else entirely.
      ...(roster ? [] : [el("button", {
        class: "mmc-organize",
        title: t("Take a preset from the workflow embedded in a finished render"),
        onclick: () => this.saveFromRender(),
      }, [icon("gallery", 14), el("span", { text: t("From a render") })])]),
      // Absent rather than disabled where there is nothing to save: the library
      // opened from a context menu has no node behind it.
      ...(this.target && !roster ? [el("button", {
        class: "mmc-upload",
        text: t("+  Save current setup"),
        onclick: () => this.saveCurrent(),
      })] : []),
      // The roster's own verb, in the slot Save leaves empty. Not conditional on
      // a target: a member is a person and their pictures, and neither of those
      // is read off a node — which is the whole reason making one used to mean
      // attaching a file somewhere else first and starring the result.
      ...(roster ? [el("button", {
        class: "mmc-upload",
        text: t("+  New cast member"),
        onclick: () => this.newMember(),
      })] : []),
    ]));
  }

  async load() {
    try {
      const stored = await P.listPresets({ force: true });
      // Builtins last within their scope: a shipped starter is a suggestion and
      // your own work is the library.
      this.rows = [...stored, ...BUILTIN];
    } catch (error) {
      this.rows = [...BUILTIN];
      this.say(t("Could not read the library — {error}", { error: error.message }));
    }
    this.renderShelves();
    this.renderGrid();
    this.returnTo();
    this.settle();
  }

  // ---- where it was left -----------------------------------------------------

  /** The shelf this tab was left on. The Library tab's are its own. */
  shelfLeft() {
    return this.scope === "style" ? SHELF_ALL : this.place.shelves[this.scope] ?? SHELF_ALL;
  }

  /** Note the shelf and the card at the top of it, before leaving either. A
   *  search is not a place, and neither is a grid that is not on screen. */
  keepPlace() {
    if (this.scope === "style") return;
    this.place.shelves[this.scope] = this.shelf;
    this.place.tab = this.scope;
    const top = this.query || this.editing ? undefined : topOf(this.grid, this.cards);
    const at = `${this.scope}/${this.shelf}`;
    if (top) this.place.tops[at] = top;
    else if (top === null) delete this.place.tops[at];
    P.keepLibraryPlace(this.place);
  }

  /** Scroll back to the card this shelf was left at. */
  returnTo() {
    if (this.query || this.scope === "style") return;
    this.cards.get(this.place.tops[`${this.scope}/${this.shelf}`])?.scrollIntoView({ block: "start" });
  }

  /** Never an empty panel beside a full grid: show the preset last picked on
   *  this tab, or the first one here. A cast card opens a page of its own and a
   *  look is picked against a frame, so neither is chosen for anybody. */
  settle() {
    if (this.scope === "cast" || this.scope === "style" || this.selected || !this.gridRows.length) return;
    const left = this.place.picked[this.scope];
    this.select(this.gridRows.find((row) => row.id === left) ?? this.gridRows[0], { quiet: true });
  }

  openShelf(key) {
    if (key === this.shelf) return;
    this.keepPlace();
    this.shelf = key;
    this.renderShelves();
    this.renderGrid();
    this.returnTo();
    if (this.scope !== "cast" && this.selected && !this.gridRows.some((row) => row.id === this.selected.id)) {
      this.selected = null;
      this.body = null;
      this.renderInspector();
      this.settle();
    }
  }

  close() {
    this.keepPlace();
    this.side.dispose();
    this.observer?.disconnect();
    this.observer = null;
    this.lib?.close();
    this.unmount();
    this.resolve();
  }

  say(problem) {
    this.problem = problem;
    this.problemLine.textContent = problem ?? "";
    this.problemLine.style.display = problem ? "" : "none";
  }

  selectScope(scope) {
    if (scope === this.scope) return;
    this.keepPlace();
    this.scope = scope;
    this.selected = null;
    this.body = null;
    // Every tab keeps a shelf of its own, as every type does in the gallery.
    this.shelf = this.shelfLeft();
    for (const [index, tab] of P.SCOPES.entries()) {
      this.tabs[index].setAttribute("aria-selected", String(tab === scope));
    }
    this.renderBar();
    this.renderShelves();
    this.renderGrid();
    this.renderInspector();
    if (scope === "style") this.readAtlas();
    if (scope === "cast") this.loadMods();
    this.lib?.leave();
    this.lib?.redrawStrips();
    if (scope === "style") this.lib?.open();
    this.returnTo();
    this.settle();
  }

  // ---- saved references ------------------------------------------------------
  //
  // The Cast tab's right-hand column. Elsewhere it is the inspector; on the
  // roster a card opens its own page, so the column stood empty saying "pick a
  // preset". What belongs there is the files: every RefMod in models/refmods,
  // what each costs, who is built out of it, and the way to bring one in — the
  // home a foreign mod never had, and the one place import and export live.

  /** Read the listing, and the members' bodies the "in @anna" line needs. */
  async loadMods() {
    try {
      this.mods = [...(await modRows()).values()];
      this.modsFailed = null;
    } catch (error) {
      this.mods = [];
      this.modsFailed = error.message ?? String(error);
    }
    this.modsRead = true;
    if (this.scope === "cast") this.renderInspector();
    const unread = this.rows.filter((row) => row.scope === "cast" && !row.builtin
                                             && !this.bodies.has(row.id));
    if (!unread.length) return;
    await Promise.all(unread.map(async (row) => {
      this.bodies.set(row.id, await P.loadBody(row).catch(() => null));
    }));
    if (this.scope === "cast") this.renderInspector();
  }

  /** The members built out of one mod, as index rows. */
  usedBy(path) {
    return this.rows.filter((row) => {
      if (row.scope !== "cast") return false;
      const files = this.bodies.get(row.id)?.cast?.files;
      if (files) return files.some((file) => file.filename === path);
      return (row.facts?.mods ?? []).includes(path);
    });
  }

  /** What the mods somebody is built out of add up to, or null while the
   *  listing is on its way. For the card's facts line. */
  modTokens(row) {
    const paths = row.facts?.mods ?? [];
    if (!paths.length || !this.mods.length) return null;
    const byPath = new Map(this.mods.map((mod) => [mod.path, mod]));
    return paths.reduce((sum, path) => sum + (byPath.get(path)?.tokens ?? 0), 0) || null;
  }

  renderModPanel() {
    const panel = this.inspector;
    panel.replaceChildren(
      el("div", { class: "mmc-mod-panel-head" }, [
        el("span", { class: "mmc-preset-insp-title", text: t("Saved references") }),
        el("button", {
          class: "mmc-mod-panel-import",
          title: t("A .safetensors RefMod made anywhere — the sibling pack, a download. It "
                 + "lands in models/refmods and they join the cast, named after the file."),
          onclick: () => this.importFile(".safetensors"),
        }, [icon("folder", 13), el("span", { text: t("Import") })]),
      ]),
      el("p", { class: "mmc-preset-insp-hint", text:
        t("RefMods in models/refmods — a character as one file. Import one and they "
        + "join the cast; save a member's pictures and theirs appears here.") }),
    );
    if (this.modsFailed) {
      panel.appendChild(el("p", { class: "mmc-mod-panel-bad",
                             text: t("Could not read models/refmods — {error}", { error: this.modsFailed }) }));
      return;
    }
    if (!this.modsRead) {
      panel.appendChild(el("p", { class: "mmc-preset-insp-hint", text: t("Reading…") }));
      return;
    }
    if (!this.mods.length) {
      panel.appendChild(el("p", { class: "mmc-mod-panel-empty", text:
        t("No RefMods yet — import a .safetensors and they join the cast, or save a "
        + "member's pictures from their page.") }));
      return;
    }
    // Grouped by folder, the folder named once. Ours land in `cast/`; the
    // sibling pack's and downloads land wherever they were put.
    const folders = new Map();
    for (const mod of this.mods) {
      const key = mod.subfolder ?? "";
      if (!folders.has(key)) folders.set(key, []);
      folders.get(key).push(mod);
    }
    const list = el("div", { class: "mmc-mod-list" });
    for (const [folder, mods] of [...folders.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      list.appendChild(el("div", { class: "mmc-mod-folder", text: folder ? `${folder}/` : t("(top level)") }));
      for (const mod of mods) list.appendChild(this.renderModRow(mod));
    }
    panel.appendChild(list);
    if (this.reveal) {
      const lit = list.querySelector(`[data-path="${CSS.escape(this.reveal)}"]`);
      lit?.scrollIntoView?.({ block: "center" });
      lit?.classList.add("lit");
      this.reveal = null;
    }
  }

  /** One mod: its picture, its name, what it costs, who uses it, and its menu. */
  renderModRow(mod) {
    const users = this.usedBy(mod.path);
    const facts = [
      mod.kind === "video" && mod.source !== "stack" ? t("video") : modeWord(mod),
      t("{tokens} tokens", { tokens: (mod.tokens ?? 0).toLocaleString() }),
      mod.grid ? (mod.kind === "video"
        ? t("{frames} frames of {grid}", { frames: mod.grid[0], grid: `${mod.grid[2]}×${mod.grid[1]}` })
        : `${mod.grid[2]}×${mod.grid[1]}`) : null,
      mod.foreign ? t("made elsewhere") : null,
    ].filter(Boolean).join(" · ");
    const who = users.length
      ? el("span", { class: "mmc-mod-who" }, [
          el("span", { text: t("in ") }),
          ...users.flatMap((row, index) => [
            ...(index ? [el("span", { text: ", " })] : []),
            el("span", { class: `mmc-mod-who-name mmc-tag-${tagIndex(row.name || "x")}`, text: `@${row.name}` }),
          ]),
        ])
      : el("span", { class: "mmc-mod-who off", text: t("not in any member") });
    return el("button", {
      class: "mmc-mod-row",
      "data-path": mod.path,
      title: mod.description ? mod.description : t("Press for what this file can do."),
      onclick: (event) => this.pickModRow(event.currentTarget, mod),
    }, [
      mod.preview
        ? el("img", { class: "mmc-mod-thumb", src: viewUrl(mod.path, { preview: true, version: mod.mtime }),
                      alt: "", loading: "lazy",
                      onerror: (event) => event.target.replaceWith(
                        el("span", { class: "mmc-mod-thumb" }, [icon(mod.kind === "video" ? "video" : "cube", 16)])) })
        : el("span", { class: "mmc-mod-thumb" }, [icon(mod.kind === "video" ? "video" : "cube", 16)]),
      el("span", { class: "mmc-mod-text" }, [
        el("span", { class: "mmc-mod-name", text: mod.name }),
        el("span", { class: "mmc-mod-facts", text: facts }),
        who,
      ]),
      el("span", { class: "mmc-mod-more", text: "⋯" }),
    ]);
  }

  /** The file's menu: into the roster, and the file itself. */
  pickModRow(anchor, mod) {
    const members = this.rows.filter((row) => row.scope === "cast" && !row.builtin);
    const armed = this.modArmed === mod.path;
    openMenu(anchor, {
      title: `${mod.name} · ${mod.kind === "video" && mod.source !== "stack" ? t("video") : modeWord(mod)} · ${t("{tokens} tokens", { tokens: (mod.tokens ?? 0).toLocaleString() })}`,
      // The description in the file's header, written back on Enter — the one
      // field of a mod worth editing, and the one every loader shows.
      lead: (close) => {
        let text = mod.description ?? "";
        return noteField({
          value: text,
          placeholder: t("what this is — written into the file's header"),
          title: t("The description in the RefMod's header, which every loader shows. "
                 + "Enter writes it back to the file."),
          write: (value) => { text = value; },
          done: () => {
            close();
            if (text === (mod.description ?? "")) return;
            describeRefMod(mod.path, text)
              .then(() => this.loadMods())
              .catch((error) => this.say(t("Could not write the description — {error}", { error: error.message })));
          },
        });
      },
      sections: [
        { rows: [
          ...(mod.kind === "image" || mod.source === "stack" ? [{
            label: this.usedBy(mod.path).length ? t("Open their page") : t("Cast as a new member"),
            note: this.usedBy(mod.path).length
              ? t("They are already in the cast — this file is their looks.")
              : t("Named after the file, described from its header, this file as their looks."),
            onPick: () => this.castMod(mod),
          }] : []),
        ] },
        { head: members.length && (mod.kind === "image" || mod.source === "stack") ? t("Hang on") : "",
          rows: mod.kind === "image" || mod.source === "stack" ? members.slice(0, 12).map((row) => ({
            label: `@${row.name}`,
            note: this.usedBy(mod.path).includes(row) ? t("already theirs") : t("as their looks"),
            checked: this.usedBy(mod.path).includes(row),
            onPick: () => this.hangOn(row, mod),
          })) : [] },
        { head: t("The file"), rows: [
          { label: t("Download .safetensors"),
            note: `models/refmods/${mod.path.replace(/^refmod:/, "")}.safetensors`,
            onPick: () => downloadMod(mod.path) },
          { label: t("Rename or move…"),
            note: t("A new name, or folder/name to move it. Members keep working — they are rewritten to the new name."),
            onPick: () => this.renameMod(anchor, mod) },
          { label: armed ? t("Really delete?") : t("Delete from disk"),
            note: armed
              ? t("Members built out of it will show a missing tile until it is replaced.")
              : t("Two presses. There is no undo."),
            onPick: () => {
              if (!armed) { this.modArmed = mod.path; this.pickModRow(anchor, mod); return; }
              this.modArmed = null;
              deleteRefMod(mod.path).then(() => this.loadMods())
                .catch((error) => this.say(t("Could not delete it — {error}", { error: error.message })));
            } },
        ] },
      ],
      onClose: () => { if (this.modArmed && this.modArmed !== mod.path) this.modArmed = null; },
    });
  }

  /** A field for the new name, in the place the menu was. */
  renameMod(anchor, mod) {
    const current = mod.path.replace(/^refmod:/, "");
    let name = current;
    const commit = () => {
      if (!name || name === current) return;
      moveRefMod(mod.path, name)
        .then((row) => this.rewritePaths(mod.path, row.path))
        .then(() => this.loadMods())
        .catch((error) => this.say(t("Could not rename it — {error}", { error: error.message })));
    };
    openMenu(anchor, {
      title: t("Rename {name}", { name: mod.name }),
      lead: (close) => noteField({
        value: current,
        placeholder: t("folder/name"),
        title: t("Enter renames the file. A folder in front moves it there."),
        write: (value) => { name = value; },
        done: () => { close(); commit(); },
      }),
      sections: [{ rows: [{
        label: t("Rename"),
        note: t("folder/name moves it between folders. Members built out of it follow."),
        onPick: commit,
      }] }],
    });
  }

  /** Every member built out of `from` now points at `to`. The roster is the
   *  only place the pack keeps a mod's path outside a piece; pieces on the
   *  canvas are not reachable from here and keep the old name. */
  async rewritePaths(from, to) {
    for (const row of this.usedBy(from)) {
      const body = this.bodies.get(row.id) ?? await P.loadBody(row);
      if (!body?.cast) continue;
      body.cast.files = (body.cast.files ?? []).map((file) =>
        (file.filename === from ? { ...file, filename: to } : file));
      const updated = await P.replaceBody(row.id, { data: body, scope: "cast" });
      this.bodies.set(row.id, body);
      this.rows = this.rows.map((entry) => (entry.id === row.id ? { ...entry, ...updated } : entry));
    }
    this.renderGrid();
  }

  /**
   * A new member out of a mod: named after the file, in its header's words,
   * with the file as their looks. -> `{row, body}`.
   *
   * A RefMod *is* a character — that is what the file is for — so nothing
   * asks: importing one makes the member, and a stray one on disk is one press
   * from being one. A mod already somebody's looks makes nobody twice.
   */
  async memberFromMod(mod) {
    const already = this.usedBy(mod.path)[0];
    if (already) {
      const body = this.bodies.get(already.id) ?? await P.loadBody(already);
      return { row: already, body };
    }
    const { row, body } = await P.memberFromMod(mod, this.rows);
    this.rows = [row, ...this.rows];
    this.bodies.set(row.id, body);
    return { row, body };
  }

  /** The panel's press: the member, and their page. */
  async castMod(mod) {
    if (this.busy) return;
    this.busy = true;
    try {
      const { row } = await this.memberFromMod(mod);
      this.busy = false;
      await this.edit(row);
    } catch (error) {
      this.busy = false;
      this.say(t("Could not make a cast member — {error}", { error: error.message }));
    }
  }

  /** Put a mod in somebody's looks, from the panel. */
  async hangOn(row, mod) {
    try {
      const body = this.bodies.get(row.id) ?? await P.loadBody(row);
      const cast = { handle: row.name, takes: "person", files: [], ...(body?.cast ?? {}) };
      if (cast.files.some((file) => file.filename === mod.path)) return;
      cast.files = [...cast.files, { slot: "from", filename: mod.path, kind: mod.kind === "video" ? "video" : "image" }];
      const data = { ...(body ?? {}), cast };
      const updated = await P.replaceBody(row.id, { data, scope: "cast" });
      this.bodies.set(row.id, data);
      this.rows = this.rows.map((entry) => (entry.id === row.id ? { ...entry, ...updated } : entry));
      this.renderGrid();
      this.renderInspector();
    } catch (error) {
      this.say(t("Could not hang it on @{handle} — {error}", { handle: row.name, error: error.message }));
    }
  }

  /**
   * Read the shipped style catalogue, once.
   *
   * A dynamic import rather than one at the top of the file: the atlas is a
   * sixth of a megabyte of descriptors, and a user who never opens this tab
   * should never pay for it. It arrives with its own vocabulary registered —
   * see `setStyleVocabulary` — which is what lets applying a second style swap
   * the first one out instead of stacking on it.
   */
  async readAtlas() {
    if (this.atlas || this.stylesLoading) return;
    this.stylesLoading = true;
    this.renderGrid();
    try {
      const [module, stars] = await Promise.all([
        import("./presets/stylelib.js"), P.starredStyles(),
      ]);
      // Copies, not the module's rows: the catalogue is shared and read-only,
      // and the star is this user's, kept beside it (see `P.starredStyles`).
      this.styles = module.styleRows().map((row) => ({ ...row, starred: stars.has(row.id) }));
      this.atlas = module.ATLAS;
      this.ownStyles();
    } catch (error) {
      // Remembered, not only announced: the grid's empty line used to read
      // "could not be read" whenever the catalogue was empty, which was also
      // true before anybody had asked for it — so a tab that had simply never
      // started loading reported a failure that had not happened.
      this.atlasFailed = error.message || true;
      this.say(t("Could not read the style atlas — {error}", { error: error.message }));
    }
    this.stylesLoading = false;
    if (this.scope !== "style") return;
    this.renderShelves();
    this.renderGrid();
    // The rail counts the looks, and the shot may be wearing one of them.
    this.lib?.redrawStrips();
    // Opened on a look by its id, which only now has a row.
    const look = this.lib?.opened && this.styles.find((row) => !row.own && row.id === this.lib.opened);
    if (look) { this.select(look); return; }
    if (this.lib && !this.selected && !this.lib.editing && !this.lib.form) this.renderInspector();
  }

  /** The person's own styles, in front of the atlas's, as rows like them. */
  ownStyles() {
    const own = (this.lib?.entries ?? []).filter((entry) => entry.category === STYLE).map(ownStyleRow);
    this.styles = [...own, ...this.styles.filter((row) => !row.own)];
  }

  // ---- shelves --------------------------------------------------------------

  /** The rows this tab is showing at all — a user's library, or the catalogue. */
  pool() {
    return this.scope === "style" ? this.styles : this.rows;
  }

  folders() {
    return [...new Set(this.pool().filter((row) => row.scope === this.scope && row.folder)
      .map((row) => row.folder))].sort();
  }

  /** The folders and what else this tab can be narrowed to, for the sidebar. */
  sideShelves() {
    const rows = this.pool().filter((row) => row.scope === this.scope);
    const count = (key) => rows.filter((row) => this.onShelf(row, key)).length;
    const shelf = (key, label, iconName) => ({ key, label, iconName, n: count(key), drops: key === SHELF_ALL });
    const shelves = [shelf(SHELF_ALL, t("All"), "gallery"), shelf(SHELF_FAV, t("Starred"), "star")];
    // A choice only where there is something on both sides of it.
    if (count(SHELF_MINE) && count(SHELF_SHIPPED)) {
      shelves.push(shelf(SHELF_MINE, t("Yours"), "edit"), shelf(SHELF_SHIPPED, t("Built-in"), "weights"));
    }
    const kinds = this.scope === "cast"
      ? Object.keys(KIND_LABEL).map((kind) => shelf(`${SHELF_KIND}${kind}`, t(KIND_LABEL[kind]), CAST_GLYPH[kind]))
      : [...new Set(rows.map((row) => this.familyOfRow(row)).filter(Boolean))]
        .map((family) => shelf(`${SHELF_FAMILY}${family}`, familyLabel({ scope: this.scope, family }), "effect"));
    const full = kinds.filter(({ n }) => n);
    if (full.length > 1) shelves.push(...full);

    const paths = this.folders().flatMap((folder) => folder.split("/")
      .map((_, at, parts) => parts.slice(0, at + 1).join("/")));
    const entries = [...new Set(paths)].map((path) => ({ path, count: count(path) }));
    if (![...shelves.map(({ key }) => key), ...entries.map(({ path }) => path)].includes(this.shelf)) {
      this.shelf = SHELF_ALL;
    }
    return { ...folderList(entries, ""), shelves, at: this.shelf, dress: (line, key) => this.dressDrop(line, key) };
  }

  /** The model a setup is for, or null where it is for any: a canvas or a seam
   *  on its own names no weights, and its facts then only hold the default. */
  familyOfRow(row) {
    if (row.scope === "prestage") return row.sections?.includes("weights") ? row.facts?.arch : null;
    if (!row.sections?.includes("weights") && !row.sections?.includes("speed")) return null;
    return row.facts?.family ?? null;
  }

  onShelf(row, key) {
    if (key === SHELF_ALL) return true;
    if (key === SHELF_FAV) return row.starred === true;
    if (key === SHELF_MINE) return !row.builtin;
    if (key === SHELF_SHIPPED) return row.builtin === true;
    if (key.startsWith(SHELF_FAMILY)) return this.familyOfRow(row) === key.slice(SHELF_FAMILY.length);
    if (key.startsWith(SHELF_KIND)) return (row.facts?.takes ?? "person") === key.slice(SHELF_KIND.length);
    return within(row.folder ?? "", key);
  }

  /** A folder's row takes a dragged card; the All row takes it out of one. */
  dressDrop(line, key) {
    line.addEventListener("dragover", (event) => {
      if (!this.dragging) return;
      event.preventDefault();
      line.classList.add("drop");
    });
    line.addEventListener("dragleave", () => line.classList.remove("drop"));
    line.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      line.classList.remove("drop");
      if (this.dragging) this.setFolder(this.dragging, key === SHELF_ALL ? "" : key);
    });
    return line;
  }

  /** File a preset, by dropping it on a folder or by typing one in its panel. */
  async setFolder(row, typed) {
    const folder = folderName(typed);
    if (folder === (row.folder ?? "")) return;
    try {
      // Filing is not an edit, so the date it was last changed stays.
      const updated = await P.updatePreset(row.id, { folder, updated: row.updated });
      this.rows = this.rows.map((entry) => (entry.id === row.id ? updated : entry));
      if (this.selected?.id === row.id) this.selected = updated;
      this.renderShelves();
      this.renderGrid();
      if (this.selected?.id === row.id) this.renderInspector();
    } catch (error) {
      this.say(error.message);
    }
  }

  scrollShelves(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.deltaX || !event.deltaY) return;
    const strip = this.shelfRow;
    const room = strip.scrollWidth - strip.clientWidth;
    if (room <= 0) return;
    const style = getComputedStyle(strip);
    const rtl = style.direction === "rtl";
    const unit = event.deltaMode === 1 ? (parseFloat(style.lineHeight) || 16)
      : event.deltaMode === 2 ? strip.clientWidth : 1;
    const delta = event.deltaY * unit * (rtl ? -1 : 1);
    const next = Math.max(rtl ? -room : 0, Math.min(rtl ? 0 : room, strip.scrollLeft + delta));
    if (next === strip.scrollLeft) return;
    // Repeated wheel events must accumulate rather than restart CSS smoothing.
    strip.scrollTo({ left: next, behavior: "instant" });
    event.preventDefault();
    event.stopPropagation();
  }

  keyShelves(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const strip = this.shelfRow;
    const focused = event.target.closest?.("button.mmc-shelf");
    if (!focused || focused.parentElement !== strip) return;
    const chips = [...strip.children];
    const index = chips.indexOf(focused);
    const step = (event.key === "ArrowRight" ? 1 : -1) * (getComputedStyle(strip).direction === "rtl" ? -1 : 1);
    const next = event.key === "Home" ? 0 : event.key === "End" ? chips.length - 1
      : Math.max(0, Math.min(chips.length - 1, index + step));
    event.preventDefault();
    event.stopPropagation();
    chips[next].focus({ preventScroll: true });
    chips[next].scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    // Browsing does not apply a filter. Enter/Space retain button activation.
  }

  renderShelves() {
    const strip = this.scope === "style";
    this.shelves.hidden = !strip;
    this.side.show(strip ? null : this.sideShelves());
    if (!strip) return;
    if (this.lib?.active) {
      this.shelfRow.replaceChildren(...this.lib.shelves());
      return;
    }
    const shelves = [
      [SHELF_ALL, t("All")],
      [SHELF_FAV, t("★ Starred")],
      // On the Style tab the atlas's eight media groups follow: they arrive as
      // folders, which is what a shelf already is.
      ...this.folders().map((folder) => [folder, folder]),
    ];
    if (!shelves.some(([key]) => key === this.shelf)) this.shelf = SHELF_ALL;
    // Rebuilt on every pick so the lit chip follows the shelf; the row's
    // scroll is kept because a rebuild resets it and the chip you just
    // pressed is usually the one scrolled into view.
    const scrolled = this.shelfRow.scrollLeft;
    // A filter click replaces every button. Restore its keyboard focus too,
    // so Enter followed by another arrow does not fall out of the strip.
    const active = document.activeElement;
    const focusedKey = active?.parentElement === this.shelfRow ? active.dataset.shelf : null;
    this.shelfRow.replaceChildren(...shelves.map(([key, label]) => el("button", {
      class: "mmc-shelf",
      "data-shelf": key,
      "aria-pressed": key === this.shelf,
      text: label,
      onclick: () => { this.shelf = key; this.renderShelves(); this.renderGrid(); },
    })));
    this.shelfRow.scrollTo({ left: scrolled, behavior: "instant" });
    if (focusedKey != null) {
      [...this.shelfRow.children].find((chip) => chip.dataset.shelf === focusedKey)?.focus({ preventScroll: true });
    }
  }

  visible() {
    return this.pool().filter((row) => {
      if (row.scope !== this.scope) return false;
      if (!this.onShelf(row, this.shelf)) return false;
      if (!this.query) return true;
      const family = this.familyOfRow(row);
      return [row.name, row.note, row.folder, family ? familyLabel({ scope: row.scope, family }) : ""]
        .join(" ").toLowerCase().includes(this.query);
    });
  }

  // ---- the grid -------------------------------------------------------------

  renderGrid() {
    this.observer?.disconnect();
    this.observer = null;
    this.cards.clear();
    if (this.lib) this.lib.syncs = [];
    if (this.lib?.active) { this.lib.renderGrid(); return; }
    this.gridRows = this.visible();
    this.visibleCount = PAGE_SIZE;
    if (!this.gridRows.length) {
      this.grid.replaceChildren(el("div", { class: "mmc-preset-empty", text: this.emptyWords() }));
      return;
    }
    this.grid.replaceChildren();
    this.appendCards(0);
  }

  /** Materialise cards from `from` up to `visibleCount`; where rows remain, a
   *  sentinel watches the grid's own scrollport and appends the next batch as it
   *  comes into view. Cards already built are never touched, so their stills are
   *  never re-fetched — the picker's arrangement, for the picker's reason. */
  appendCards(from) {
    const to = Math.min(this.visibleCount, this.gridRows.length);
    // Your own and the shipped ones under a heading each, as the gallery puts a
    // day over its pictures. Only where both are here: one kind needs no name.
    const both = this.scope !== "style" && this.gridRows.some((row) => row.builtin)
      && this.gridRows.some((row) => !row.builtin);
    for (const [at, row] of this.gridRows.slice(from, to).entries()) {
      const before = this.gridRows[from + at - 1];
      if (both && (!before || Boolean(before.builtin) !== Boolean(row.builtin))) {
        this.grid.appendChild(el("h3", { class: "mmc-preset-group", text: row.builtin ? t("Built-in") : t("Yours") }));
      }
      const holder = this.renderCard(row);
      this.cards.set(row.id, holder.firstElementChild);
      this.grid.appendChild(holder);
    }
    if (to >= this.gridRows.length) return;
    const sentinel = el("div", { class: "mmc-grid-sentinel" });
    this.grid.appendChild(sentinel);
    this.observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      this.observer.disconnect();
      this.observer = null;
      sentinel.remove();
      this.visibleCount = to + PAGE_SIZE;
      this.appendCards(to);
    }, { root: this.grid, rootMargin: "300px" });
    this.observer.observe(sentinel);
  }

  /** Move the selection ring without rebuilding the grid. Selecting is the one
   *  thing that happens constantly, and a rebuild would throw away every card
   *  scrolled to past the first batch — on the Style tab, most of them. */
  markSelected() {
    for (const [id, card] of this.cards) {
      card.setAttribute("aria-selected", String(this.selected?.id === id));
    }
  }

  emptyWords() {
    if (this.scope === "style" && this.stylesLoading) return t("Reading the style atlas…");
    if (this.query) return t("Nothing here matches “{query}”.", { query: this.query });
    if (this.shelf === SHELF_FAV) return t("No starred presets yet. The star on a card puts it here.");
    if (this.scope === "style") {
      return this.atlasFailed
        ? t("The style atlas could not be read.")
        : t("Reading the style atlas…");
    }
    if (this.scope === "cast") {
      return t("Nobody kept yet. A person, an object, a place or a look that has to be "
             + "the same one shot after shot — make them here, or press the ★ on "
             + "somebody already cast on a node to keep them.");
    }
    if (this.target?.scope === this.scope) {
      return t("No presets yet. Set this node up the way you want it, then Save current setup.");
    }
    return t("No presets of this kind yet.");
  }

  renderCard(row) {
    if (row.scope === "style" && this.lib) return this.lib.styleCard(row);
    // The card and its star are siblings in a wrapper rather than the star being
    // inside the card: a button inside a button is invalid, and the inner one's
    // clicks are the browser's to route however it likes.
    const holder = el("div", { class: "mmc-preset-holder" });
    // Yours can be dragged onto a folder; a shipped one is filed nowhere.
    if (!row.builtin && row.scope !== "style") {
      holder.draggable = true;
      holder.addEventListener("dragstart", (event) => {
        this.dragging = row;
        event.dataTransfer?.setData("text/plain", row.name);
        this.modal.classList.add("dragging");
      });
      holder.addEventListener("dragend", () => {
        this.dragging = null;
        this.modal.classList.remove("dragging");
      });
    }
    // A style card carries the descriptor: it *is* the content. The
    // opening clauses are the name and the rest of the sentence is set under it,
    // so the whole thing is readable and no half of it is printed twice.
    const style = row.scope === "style";
    // A member's name is a handle
    // rather than a title, so it is written the way it is written in a prompt —
    // with the @ on it, in the face the prompt box uses.
    const cast = row.scope === "cast";
    const card = el("button", {
      class: "mmc-preset-card",
      "aria-selected": this.selected?.id === row.id,
      "data-style": style ? "" : null,
      "data-cast": cast ? "" : null,
      onclick: () => this.select(row),
    }, [
      this.renderHero(row),
      el("p", { class: "mmc-preset-name", text: cast ? `@${row.name}` : row.name }),
      ...(style && row.rest ? [el("p", { class: "mmc-style-rest", text: row.rest })] : []),
      el("p", { class: "mmc-preset-facts", text: this.factsLine(row) }),
      // A member's own prose, under their numbers. Without it a roster of twelve
      // is twelve rows of "person · 2 pictures" and the only thing telling them
      // apart is a name you chose months ago — which is the same reason the
      // description exists on the shelf at all.
      ...(cast && row.blurb ? [el("p", { class: "mmc-cast-blurb", text: row.blurb })] : []),
    ]);
    holder.append(card);
    // Not on a builtin starter: it is the same for everybody and has nowhere
    // to keep a star. A catalogue style is shipped too, and keeps its star
    // beside the catalogue instead (#23) — the card looks the same either way,
    // which is the point: one star, in one place, on every card that can take
    // one.
    if (!row.builtin || style) {
      holder.append(el("button", {
        class: "mmc-preset-star",
        "aria-pressed": row.starred === true,
        title: row.starred ? t("Remove from Starred") : t("Add to Starred"),
        onclick: () => this.toggleStar(row),
      }, [icon("star", 14)]));
    }
    return holder;
  }

  /**
   * The hero, in its three states — see the stylesheet. Each is the fallback of
   * the one before it: a cover, else the pictured lane, else the bare shape.
   */
  renderHero(row) {
    // A style's picture is a file this pack ships, addressed directly — there is
    // no output folder behind it and no thumbnail route to resolve it through,
    // which is the one place the library's "nothing here stores an image" rule
    // does not hold. Where the descriptor was read off several clips, the first
    // fills the band and the others are counted in the corner; all of them are
    // in the inspector, which is where there is room to look at them.
    if (row.scope === "style") {
      const hero = el("div", { class: "mmc-preset-hero" });
      const [first, ...more] = row.thumbs ?? [];
      if (first) {
        hero.append(el("img", {
          class: "mmc-preset-cover",
          onerror: (event) => event.target.remove(),
          src: first, alt: "", loading: "lazy",
        }));
      }
      if (more.length) hero.append(el("em", { class: "mmc-style-more", text: `+${more.length}` }));
      return hero;
    }
    // A member's picture is one of their own references — an *input* file, not a
    // render — so it is addressed directly rather than through the still route.
    // A cover set by hand still wins: somebody who picked a frame of them walking
    // picked it because it is the better likeness.
    if (row.scope === "cast" && !row.cover) {
      const hero = el("div", { class: "mmc-preset-hero mmc-cast-hero" });
      // Somebody whose looks are saved files wears the word on their picture:
      // it is what a roster is scanned for once mods exist at all.
      if ((row.facts?.mods ?? []).length) {
        hero.append(el("span", { class: "mmc-cast-hero-mod", text: "RefMod" }));
      }
      if (row.portrait) {
        hero.append(el("img", {
          class: "mmc-preset-cover",
          onerror: (event) => { event.target.remove(); hero.append(this.renderCastGlyph(row)); },
          src: viewUrl(row.portrait, { preview: true }), alt: "", loading: "lazy",
        }));
      } else {
        hero.append(this.renderCastGlyph(row));
      }
      return hero;
    }
    const cover = stillUrl(row.cover);
    const hero = el("div", { class: "mmc-preset-hero", "data-cover": cover ? "" : null });
    if (cover) {
      hero.append(el("img", {
        class: "mmc-preset-cover",
        // A render since deleted is a 404, and the card falls back to the lane
        // underneath rather than showing a broken picture. The same honest
        // fallback a missing block has. Before `src`, because `el` sets props in
        // order and a listener attached after the request is a listener that can
        // miss it.
        onerror: (event) => {
          event.target.remove();
          hero.removeAttribute("data-cover");
        },
        src: cover, alt: "", loading: "lazy",
      }));
    }
    // A member with a cover is their cover and nothing else — there is no lane
    // behind a person to draw under it.
    if (row.scope === "cast") return hero;
    if (row.scope === "prestage") {
      if (!cover) hero.append(this.renderCanvasFigure(row));
      return hero;
    }
    if (row.scope === "shot") {
      if (!cover) hero.append(this.renderSolo(row));
      return hero;
    }
    // A piece preset that keeps settings alone has no strip to draw: its canvas
    // stands in where it sets one, and a glyph where it is a sampler row.
    if (!cover && !row.lane?.runs?.length) {
      hero.append(row.sections?.includes("look") ? this.renderCanvasFigure(row)
        : el("div", { class: "mmc-cast-hero-blank" }, [icon("effect", 26)]));
      return hero;
    }
    hero.append(this.renderLane(row, { pictured: !cover }));
    return hero;
  }

  /** Their glyph, where no picture of them exists — a member kept in words alone,
   *  or one whose file has since been deleted off this machine. */
  renderCastGlyph(row) {
    return el("div", { class: "mmc-cast-hero-blank" },
              [icon(CAST_GLYPH[row.facts?.takes ?? "person"] ?? "face", 26)]);
  }

  renderLane(row, { pictured }) {
    const runs = row.lane?.runs ?? [];
    const frames = new Map((row.frames ?? []).map((frame) => [frame.at, frame]));
    return el("div", { class: "mmc-preset-lane" }, runs.map((run) => {
      const seconds = run.blocks.reduce((total, block) => total + block.seconds, 0);
      return el("div", {
        class: "mmc-preset-pass",
        // A pass is as wide as it is long, and a block inside it is as wide as
        // its share of the pass — the reading the node's own reel gives.
        style: { flex: String(seconds) },
      }, run.blocks.map((block) => {
        const cell = el("i", {
          class: "mmc-preset-blk",
          "data-clip": block.clip ? "" : null,
          style: { flex: String(block.seconds) },
        });
        const picture = pictured ? stillUrl(frames.get(block.at)) : null;
        if (picture) {
          cell.append(el("img", {
            src: picture, alt: "", loading: "lazy",
            onerror: (event) => event.target.remove(),
          }));
        }
        return cell;
      }));
    }));
  }

  renderSolo(row) {
    const seconds = row.facts?.seconds ?? 0;
    // Against a nominal twenty-second card, so a 12 s shot is visibly longer
    // than a 6 s one without a 90 s one running off the end.
    const share = Math.max(0.14, Math.min(1, seconds / 20));
    const block = el("i", {
      class: "mmc-preset-blk",
      "data-clip": row.facts?.clip ? "" : null,
      style: { width: `${Math.round(share * 100)}%` },
    });
    const picture = stillUrl((row.frames ?? [])[0]);
    if (picture) {
      block.append(el("img", { src: picture, alt: "", loading: "lazy",
                               onerror: (event) => event.target.remove() }));
    }
    return el("div", { class: "mmc-preset-solo" }, [
      block,
      el("em", { text: t("{n} s", { n: +seconds.toFixed(1) }) }),
    ]);
  }

  renderCanvasFigure(row) {
    const [w, h] = String(row.canvas?.aspect ?? row.facts?.aspect ?? "16:9").split(":").map(Number);
    const holder = el("div", { class: "mmc-preset-canvas" });
    const blank = el("span", { style: { aspectRatio: w && h ? `${w} / ${h}` : "16 / 9" } });
    // A starter's shipped picture, else the picture the canvas was saved with,
    // whole: a sheet cut to the card's shape loses the panels that make it one.
    // The empty canvas is what is left where there is none, or it was deleted.
    const picture = row.picture ?? stillUrl(row.canvas?.picture);
    holder.append(picture
      ? el("img", { onerror: (event) => event.target.replaceWith(blank), src: picture, alt: "", loading: "lazy" })
      : blank);
    return holder;
  }

  factsLine(row) {
    const facts = row.facts ?? {};
    // What they are, then what they were built out of. Shared with the `@` menu,
    // which offers the same people mid-sentence — see `presets.castFactsLine`.
    if (row.scope === "cast") return P.castFactsLine(facts, { tokens: this.modTokens(row) });
    if (row.scope === "style") {
      const clips = facts.clips ?? 0;
      if (row.own) return facts.category;
      return [facts.category,
              t(clips === 1 ? "{count} clip" : "{count} clips", { count: clips })]
        .filter(Boolean).join(" · ");
    }
    if (row.scope === "prestage") {
      return [facts.arch && familyLabel({ scope: "prestage", family: facts.arch }), facts.aspect, facts.quality].filter(Boolean).join(" · ");
    }
    if (row.scope === "shot") {
      return [
        facts.clip ? t("clip") : t("shot"),
        t("{n} s", { n: +(facts.seconds ?? 0).toFixed(1) }),
        facts.feather ? t("feather {n}", { n: facts.feather }) : null,
        facts.checkpoint && facts.checkpoint !== "auto" ? facts.checkpoint : null,
      ].filter(Boolean).join(" · ");
    }
    const shots = facts.shots ?? 0;
    // No strip in it, so no shots to count: what it does set, by name.
    if (!shots) {
      return [row.sections?.includes("look") ? facts.aspect : null,
              ...(row.sections ?? []).map((key) => t(P.SECTION[key]?.label ?? key))]
        .filter(Boolean).join(" · ");
    }
    return [
      t(shots === 1 ? "{count} shot" : "{count} shots", { count: shots }),
      clock(facts.seconds),
      facts.passes && facts.passes !== shots
        ? t("{count} passes", { count: facts.passes }) : null,
      facts.route && facts.route !== "auto" ? facts.route : null,
      facts.aspect,
    ].filter(Boolean).join(" · ");
  }

  // ---- the inspector --------------------------------------------------------

  async select(row, { quiet = false } = {}) {
    // On the roster a card opens the editor rather than the inspector: a member
    // is a thing you keep working on — another picture, a line of description —
    // and the panel that could only read them back is what sent people to the
    // node and the star in the first place.
    if (row.scope === "cast") return this.edit(row);
    this.lib?.leave();
    this.selected = row;
    this.body = null;
    this.stillIndex = 0;
    // An armed Delete belongs to the preset it was armed on; moving away is
    // changing your mind about it.
    this.armed = null;
    // Not when nobody pressed anything: the line may be saying why the library
    // could not be read.
    if (!quiet) this.say(null);
    if (row.scope !== "style") {
      this.place.picked[row.scope] = row.id;
      P.keepLibraryPlace(this.place);
    }
    this.markSelected();
    this.renderInspector();
    const body = await P.loadBody(row);
    // A second click while the first was in flight: only paint for the row that
    // is still selected.
    if (this.selected?.id !== row.id) return;
    this.body = body;
    // Everything applicable, ticked — less whatever was last unticked, on any
    // preset: the ticks are remembered across the library rather than per
    // card (`P.sectionsOff`). "Everything" is the right default; being able to
    // take part of it is what stops the library going unused the moment you
    // have a prompt worth keeping.
    const off = P.sectionsOff();
    this.keys = new Set(Object.keys(body ?? {})
      .filter((key) => this.crossable(key, row).ok && !off.has(key)));
    this.renderInspector();
  }

  crossable(key, row) {
    if (!this.target) return { ok: false, why: t("Nothing to apply this to — open the library from a node.") };
    return P.crossable(key, row.scope, this.target.scope, {
      arch: row.facts?.arch ?? null,
      targetArch: this.target.arch?.() ?? null,
      // Off the index row, so which sections can land is answerable before the
      // body is fetched — the same reason `arch` is a fact.
      family: row.facts?.family ?? null,
      targetFamily: this.target.family?.() ?? null,
    });
  }

  // ---- the editor sheet -----------------------------------------------------
  //
  // Making somebody used to mean four surfaces: attach a picture to a node, add
  // a subject on the cast shelf, point the subject at the picture, then press
  // the star to keep the result. Three of those are about a node, and a member
  // is not about a node — their files are stored by *name* precisely so they can
  // outlive the graph they were built on (see `presets.captureSubject`). So the
  // roster makes its own, and nothing here reads a node at all.
  //
  // **The sheet takes the whole window rather than the inspector.** 306px fits a
  // read-back — four thumbnails and a paragraph — and does not fit an editor:
  // the files wrap into a ragged block at the width that also has to hold a
  // description worth writing. Across the split they sit in one row at the size
  // you recognise somebody at, and the description is a box instead of a line.
  // The cost is honest and paid once: while you are editing, the roster is not
  // on screen, and "Back to the cast" is the only way out.
  //
  // **There is no Save.** The row exists from the moment New is pressed —
  // saving it is what gives it an id to write a body against — so every edit is
  // a change to something that is already in the library, and a Save button
  // would be a lie about when it started counting. Delete is the way back, and
  // it is the two-press one the picker uses.

  /**
   * Cast somebody who does not exist yet.
   *
   * Named for the first free `subject`, `subject_2`… — `cast.js:addSubject`'s own
   * placeholder, because the name is the token the user will type and only they
   * know what it should be.
   */
  async newMember() {
    if (this.busy) return;
    this.busy = true;
    try {
      const taken = new Set(this.rows.filter((row) => row.scope === "cast")
                                     .map((row) => row.name));
      let handle = "subject";
      for (let n = 2; taken.has(handle); n += 1) handle = `subject_${n}`;
      const row = await P.savePreset({
        name: handle,
        scope: "cast",
        // Seeded, the same as casting somebody straight onto a piece: a member
        // made here is a person reference and carries what one carries, and
        // each of those is a row they can describe, change or drop.
        data: { cast: { handle, takes: "person", files: [],
                        features: seedFeatures("person"), seeded: true } },
      });
      this.rows = [row, ...this.rows];
      this.busy = false;
      await this.edit(row);
      // Straight into the name: it is the first thing to change about them, and
      // the placeholder is there to be typed over.
      const field = this.sheet.querySelector(".mmc-cast-sheet-name");
      field?.focus();
      field?.select();
    } catch (error) {
      this.busy = false;
      this.say(t("Could not make a cast member — {error}", { error: error.message }));
    }
  }

  /** Open the sheet on one member, fetching their body if it is not in hand. */
  async edit(row) {
    this.editing = row;
    this.selected = row;
    this.armed = null;
    this.looksNote = null;
    this.say(null);
    this.body = null;
    this.renderSheet();
    const body = await P.loadBody(row);
    if (this.editing?.id !== row.id) return;
    // A member with no `cast` section is a row from a broken import; giving them
    // an empty one here is what lets the editor put them right rather than
    // throwing on every field.
    this.body = { cast: { handle: row.name, takes: "person", files: [], ...(body?.cast ?? {}) } };
    this.keys = new Set(["cast"]);
    this.renderSheet();
  }

  /** Back to the grid. */
  closeSheet() {
    this.flushSave();
    this.editing = null;
    this.selected = null;
    this.body = null;
    this.armed = null;
    this.renderSheet();
    this.renderGrid();
  }

  /**
   * Persist the member being edited.
   *
   * Debounced, because the description is typed into and a write per keystroke
   * is a write per keystroke to userdata. Structural changes — a file added, a
   * slot moved, the name — call `flushSave` instead, since the thing that
   * follows them is a redraw that reads the index back.
   */
  queueSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 500);
  }

  async flushSave() {
    clearTimeout(this.saveTimer);
    const row = this.editing;
    const body = this.body;
    if (!row || !body) return;
    try {
      const name = String(body.cast.handle || "").trim() || t("Untitled preset");
      const updated = await P.replaceBody(row.id, { data: body, scope: "cast" });
      // The row's name *is* their handle — `keepSubject` files them under it, and
      // a roster where the card says one thing and the prompt token is another
      // would be unusable.
      const named = name === updated.name ? updated : await P.updatePreset(row.id, { name });
      this.rows = this.rows.map((entry) => (entry.id === row.id ? { ...entry, ...named } : entry));
      if (this.editing?.id === row.id) this.editing = { ...this.editing, ...named };
    } catch (error) {
      this.say(t("Could not save them — {error}", { error: error.message }));
    }
  }

  /** The sheet, or the grid — one of the two is showing at any time. */
  renderSheet() {
    const open = Boolean(this.editing);
    this.split.style.display = open ? "none" : "";
    this.sheet.style.display = open ? "" : "none";
    this.shelves.style.display = open ? "none" : "";
    this.bar.style.display = open ? "none" : "";
    if (!open) { this.sheet.replaceChildren(); return; }

    const row = this.editing;
    const member = this.body?.cast;
    this.sheet.replaceChildren(
      el("div", { class: "mmc-cast-sheet-bar" }, [
        el("button", { class: "mmc-cast-sheet-back", onclick: () => this.closeSheet() }, [
          icon("chevron", 15), el("span", { text: t("Back to the cast") }),
        ]),
        el("span", { class: "mmc-cast-sheet-saved", text: t("Saved as you type") }),
      ]),
      // Two columns: who they are, and what they are made of. The files are
      // rows rather than tiles because a row can say the filename, the role
      // and how the file is encoded — which is what a RefMod question needs and
      // a 46px square cannot hold.
      ...(member
        ? [el("div", { class: "mmc-cast-sheet-body" }, [
            el("div", { class: "mmc-cast-sheet-col" }, [
              this.sheetWho(member),
              this.sheetWords(member),
              this.sheetLooks(member),
            ]),
            el("div", { class: "mmc-cast-sheet-col" }, [
              this.sheetRefs(member),
              ...[this.wears.render(member)].filter(Boolean),
            ]),
          ]),
          this.sheetFoot(row, member)]
        : [el("div", { class: "mmc-preset-insp-hint", style: { padding: "26px 40px" },
                       text: t("Reading…") })]),
    );
  }

  /** Who they are: their face, their handle, and what they are. */
  sheetWho(member) {
    // A still, or a mod of either kind — a stack's picture is its first frame.
    const portrait = (member.files ?? []).find(
      (file) => file.slot === "from" && ((file.kind ?? "image") === "image" || isRefMod(file.filename)));
    const name = el("input", {
      class: "mmc-cast-sheet-name",
      value: member.handle ?? "",
      spellcheck: false,
      "aria-label": t("Their name"),
      placeholder: "subject",
      onkeydown: (event) => {
        event.stopPropagation();
        if (event.key === "Enter") event.target.blur();
      },
      // The handle is a token in a sentence, so the characters a sentence cannot
      // separate it from are refused as they are typed rather than at save —
      // "@a name" cites nobody, and finding that out later is worse.
      oninput: (event) => {
        const clean = event.target.value.replace(/[^A-Za-z0-9_-]/g, "_");
        if (clean !== event.target.value) {
          const at = event.target.selectionStart;
          event.target.value = clean;
          event.target.setSelectionRange(at, at);
        }
        member.handle = clean;
        this.queueSave();
      },
      onblur: () => this.flushSave().then(() => this.renderSheet()),
    });

    // Their identity hue, off the shelf's own call on the same handle — @ana is
    // one colour wherever they are drawn, which is the whole point of the hues.
    const files = member.files ?? [];
    return el("div", { class: `mmc-cast-sheet-band mmc-tag-${tagIndex(member.handle || "x")}` }, [
      el("div", { class: "mmc-cast-sheet-legend", text: t("Who they are") }),
      el("div", { class: "mmc-cast-sheet-who" }, [
        portrait
          ? el("img", {
              class: "mmc-cast-sheet-face",
              onerror: (event) => event.target.replaceWith(this.sheetBlankFace(member)),
              src: viewUrl(portrait.filename, { preview: true }), alt: "", loading: "lazy",
            })
          : this.sheetBlankFace(member),
        el("div", { class: "mmc-cast-sheet-fields" }, [
          el("div", { class: "mmc-cast-sheet-field" }, [
            el("span", { class: "mmc-cast-sheet-at", text: "@" }),
            name,
          ]),
          el("div", { class: "mmc-cast-sheet-field" }, [
            el("span", { class: "mmc-cast-sheet-is", text: t("is a") }),
            el("button", {
              class: "mmc-cast-sheet-takes",
              title: t("What of the pictures behind them is kept, and what it means where "
                     + "there are none. Same four an attached file takes."),
              text: `${t(member.takes ?? "person")}  ▾`,
              onclick: (event) => this.pickTakes(event.currentTarget, member),
            }),
          ]),
          // The retention marker: a statement about all of their files together,
          // beside the other statement about all of them. Only where there is
          // something to retain.
          ...(files.length ? [el("div", { class: "mmc-cast-sheet-field" }, [
            el("span", { class: "mmc-cast-sheet-is", text: t("what is kept") }),
            el("button", {
              class: "mmc-cast-sheet-takes",
              title: t("The reference guide's own relationship marker, written into the "
                     + "retention line. Left to decide, it is kept whole — or moved onto "
                     + "them, where they take somebody's place."),
              text: `${t(MARKER_LABEL[member.relationship ?? "derive"])}  ▾`,
              onclick: (event) => this.pickMarker(event.currentTarget, member),
            }),
          ])] : []),
        ]),
      ]),
    ]);
  }

  sheetBlankFace(member) {
    return el("span", { class: "mmc-cast-sheet-face mmc-cast-sheet-face-blank" },
              [icon(CAST_GLYPH[member.takes ?? "person"] ?? "face", 22)]);
  }

  /** What they are made of, one row a file, and under the rows the ledger:
   *  what their looks cost a render and the way to change it. */
  sheetRefs(member) {
    const files = member.files ?? [];
    return el("div", { class: "mmc-cast-sheet-band" }, [
      el("div", { class: "mmc-cast-sheet-legend", text: t("Made out of") }),
      el("div", { class: "mmc-cast-sheet-files" }, [
        ...files.map((file, index) => this.sheetFileRow(member, file, index)),
        el("div", { class: "mmc-cast-sheet-file-add" }, [
          el("button", {
            class: "mmc-cast-sheet-addfile",
            title: t("Attach a picture, a clip or a recording"),
            onclick: () => this.addFile(member),
          }, [el("span", { text: "+" }), el("span", { text: t("Attach a file") })]),
          el("button", {
            class: "mmc-cast-sheet-addfile",
            title: t("A RefMod already on this machine — one of theirs from another "
                   + "piece, or one that came from elsewhere."),
            onclick: () => this.addFile(member, { mods: true }),
          }, [icon("cube", 12), el("span", { text: t("Pick a saved reference") })]),
        ]),
      ]),
      ...(files.length ? [] : [el("p", { class: "mmc-cast-sheet-nothing", text:
        t("Pictures of them, a clip they move like, a recording of their voice. "
        + "Or nothing at all — a name and a description is a cast member too.") })]),
      ...(files.some((file) => file.slot === "replaces")
        ? [this.sheetReplaces(member)] : []),
    ]);
  }

  /** The chip's menu — the shelf's own, see `cast.openLoraMenu`. */
  pickLora(anchor, member, family, entry) {
    openLoraMenu(anchor, {
      handle: member.handle || "subject", entry, family: family.id,
      touch: () => this.queueSave(),
      done: () => this.flushSave().then(() => this.renderSheet()),
      settle: () => { if (!this.sheetTyping()) this.renderSheet(); },
      onManage: () => this.addLora(member, family, entry.name),
      onRemove: () => {
        const row = wearOn(member, family.id);
        row.loras = row.loras.filter((worn) => worn.name !== entry.name);
        tidyWears(member);
        this.flushSave().then(() => this.renderSheet());
      },
    });
  }

  /** The manager, on their row for `family`. It writes straight through to
   *  the member; the sheet saves as it goes and redraws when it shuts. */
  async addLora(member, family, reveal = null) {
    const row = wearOn(member, family.id);
    await openLoras({
      state: row,
      family: family.id,
      targets: routing(family.id) && (member.files ?? []).some((file) => file.slot === "from")
        ? [routesOf(family.id).reference] : [...checkpointsOf(family.id)],
      scope: "piece",
      reveal,
      onChange: () => this.queueSave(),
    });
    tidyWears(member);
    await this.flushSave();
    this.renderSheet();
  }

  /** Their looks as the ledger reads them: `from` stills, mod or picture. A
   *  stored file lands at max unless it says otherwise — `addSubjectToPiece`'s
   *  default — so the estimate says max. */
  lookEntries(member) {
    return (member.files ?? [])
      .filter((file) => file.slot === "from" && ["image", "video"].includes(file.kind ?? "image"))
      .map((file) => ({ filename: file.filename, kind: file.kind ?? "image", ref_size: file.ref_size ?? "max",
                        ...(file.mods ? { mods: file.mods } : {}) }));
  }

  /** Every family a stored member can be sent to — the piece's own first,
   *  off the target; the pack's default first without a piece behind the
   *  library, with nothing to encode through. */
  modFamilies() {
    return this.target?.families?.()
      ?? castFamilies(this.target?.family?.() ?? DEFAULT_VIDEO_FAMILY, this.target?.vae?.() ?? "", rememberedWeights());
  }
  ownFamily() { return this.modFamilies()[0] ?? null; }

  /** Whether a field on the sheet holds the caret — a redraw then would take it. */
  sheetTyping() {
    const active = this.sheet.ownerDocument?.activeElement;
    return Boolean(active && this.sheet.contains(active)
                   && (active.tagName === "INPUT" || active.tagName === "TEXTAREA"));
  }

  /** One file: its picture, what it lends them, its name and words, and how it
   *  is encoded — a picture at match or max with what that costs, or a RefMod
   *  with what it cost. Pressing the row opens its menu. */
  sheetFileRow(member, file, index) {
    const kind = file.kind ?? "image";
    const role = ROLE[file.slot] ?? ROLE.from;
    const mod = isRefMod(file.filename);
    const name = mod ? file.filename.replace(/^refmod:/, "refmods/") : file.filename.replace(/ \[\w+\]$/, "");
    let enc;
    if (mod) {
      const row = this.mods.find((entry) => entry.path === file.filename);
      enc = [el("b", { text: "RefMod" }),
             row ? el("span", { text: ` · ${modeWord(row)}` }) : null,
             el("br"),
             el("span", { text: row ? t("{tokens} tokens", { tokens: (row.tokens ?? 0).toLocaleString() })
                                    : t("not on this machine") })].filter(Boolean);
    } else if (kind === "image") {
      enc = [el("b", { text: t("picture") }), el("span", { text: ` · ${t(file.ref_size ?? "max")}` }),
             el("br"), el("span", { text: t("encoded every render") })];
    } else if (kind === "video") {
      enc = [el("b", { text: t("clip") }), el("span", { text: ` · ${t(file.ref_size ?? "max")}` })];
    } else {
      enc = [el("span", { text: t("voice") })];
    }
    return el("button", {
      class: `mmc-cast-sheet-file mmc-role-${file.slot}${mod ? " mod" : ""}`,
      title: t("{lead} — press to say what it shows of them, change what it lends "
             + "them, or take it off.", { lead: t(role.lead) }),
      onclick: (event) => this.pickSlot(event.currentTarget, member, index),
    }, [
      kind === "image" || mod
        ? el("img", {
            class: "mmc-cast-sheet-thumb",
            onerror: (event) => event.target.replaceWith(
              el("span", { class: "mmc-cast-sheet-thumb" }, [icon(mod ? "cube" : "image", 18)])),
            src: viewUrl(file.filename, { preview: true }), alt: "", loading: "lazy",
          })
        : el("span", { class: "mmc-cast-sheet-thumb" },
             [icon(kind === "audio" ? "audio" : "video", 18)]),
      el("span", { class: "mmc-cast-sheet-role" }, [
        ...(file.slot === "from" ? [] : [icon(role.glyph, 11)]),
        el("span", { text: t(role.label) }),
      ]),
      el("span", { class: "mmc-cast-sheet-fileid" }, [
        el("span", { class: "mmc-cast-sheet-filename", text: name }),
        el("span", { class: `mmc-cast-sheet-filenote${file.note ? "" : " off"}`,
                     text: file.note || t("no words attached") }),
        ...(file.trigger ? [el("span", { class: "mmc-cast-sheet-wake",
                                         text: t("wakes on {words}", { words: file.trigger }) })] : []),
      ]),
      el("span", { class: `mmc-cast-sheet-enc${mod ? " mod" : ""}` }, enc),
      el("span", { class: "mmc-cast-sheet-more", text: "⋯" }),
    ]);
  }

  /** Who they replace, which only exists once a clip says they replace somebody. */
  sheetReplaces(member) {
    const field = el("input", {
      class: "mmc-cast-sheet-desc mmc-cast-sheet-replaces",
      value: member.replaces_what ?? "",
      placeholder: t("who they replace in that clip — the person at the counter"),
      title: t("Written into the retention line, so the model knows who is going."),
      onkeydown: (event) => event.stopPropagation(),
      oninput: (event) => { member.replaces_what = event.target.value; this.queueSave(); },
    });
    return el("div", { class: "mmc-cast-sheet-line" }, [
      el("span", { class: "mmc-cast-sheet-of", text: t("in place of") }),
      field,
    ]);
  }

  /**
   * The description — the field that was the whole reason a member had to be
   * built on a node and starred, because it was the one thing the library could
   * show and not write.
   *
   * Two legends, because the field is doing two jobs. With pictures behind them
   * it fills in what a picture cannot say; with nothing behind them it *is* the
   * definition, and the box has to ask for enough. Both are `cast.js`'s own
   * words for the same two states.
   */
  sheetWords(member) {
    const bare = !(member.files ?? []).length;
    const field = el("textarea", {
      class: "mmc-cast-sheet-desc",
      rows: 3,
      // `text`, not `value`: a textarea has no value attribute — what it holds
      // is its content — and `el` sets attributes. As `value` this rendered an
      // empty box over the top of somebody's description on every open.
      text: member.description ?? "",
      placeholder: bare
        ? t("A retired lighthouse keeper in a salt-stained oilskin, white stubble, "
          + "one clouded eye…")
        : t("Nervous around strangers, never takes the cardigan off."),
      onkeydown: (event) => event.stopPropagation(),
      oninput: (event) => { member.description = event.target.value; this.queueSave(); },
      onblur: () => this.flushSave(),
    });
    return el("div", { class: "mmc-cast-sheet-band" }, [
      el("div", {
        class: "mmc-cast-sheet-legend",
        text: bare
          ? t("Describe them — this is all the model will know")
          : t("What a picture cannot say"),
      }),
      field,
    ]);
  }

  /**
   * How they look, one thing to a row, and Refine to fill in the rest.
   *
   * The rows the cast card holds under a member on a node, here on their own
   * page: a member made in the library had no way to reach them, and a member
   * with no pictures is exactly the one whose rows matter most. Drawn with the
   * card's own row classes so the two read as the same list. Refine is the
   * card's (`CastShelf.refineLooks`): the refiner's model writes what the words
   * leave open, never over a row somebody wrote, and what it wrote is marked
   * as a guess until it is typed over.
   */
  sheetLooks(member) {
    member.features = (member.features ?? []).map((row) => (typeof row === "string"
      ? { is: row, instead: "" } : row));
    const rows = member.features;
    const write = (row, value, event) => {
      row.is = value;
      if (row.guessed) {
        delete row.guessed;
        event.target.closest(".mmc-cast-feature")?.classList.remove("guessed");
      }
      this.queueSave();
    };
    const drop = (row) => {
      member.features = member.features.filter((other) => other !== row);
      this.flushSave().then(() => this.renderSheet());
    };
    const line = (row) => el("div", {
      class: `mmc-cast-feature${row.attr ? " attr" : ""}${row.guessed ? " guessed" : ""}`,
    }, [
      ...(row.attr ? [el("span", { class: "mmc-cast-feature-attr", text: t(row.attr) })] : []),
      el("input", {
        class: "mmc-cast-feature-is", value: row.is ?? "",
        placeholder: t(row.attr ? "describe it" : "one thing about them"),
        title: row.guessed
          ? t("Refine wrote this. Type over it to make it yours; pressing Refine again "
            + "writes it afresh.")
          : "",
        onkeydown: (event) => event.stopPropagation(),
        oninput: (event) => write(row, event.target.value, event),
        onblur: () => this.flushSave(),
      }),
      ...(row.instead ? [el("span", { class: "mmc-cast-feature-arrow", text: "→" }),
                         el("span", { class: "mmc-cast-sheet-of", text: row.instead })] : []),
      el("button", { class: "mmc-asset-x mmc-cast-feature-x", text: "✕",
                     title: t("Drop this feature"), onclick: () => drop(row) }),
    ]);
    return el("div", { class: "mmc-cast-sheet-band" }, [
      el("div", { class: "mmc-cast-features" }, [
        el("div", { class: "mmc-cast-features-head" }, [
          el("span", { class: "mmc-cast-sheet-legend", text: t("How they look") }),
          refineButton({
            run: (options) => this.refineLooks(member, options),
            className: "mmc-cast-refine",
            title: t("Fill in what your words leave open, one row each — age, face, hair, "
              + "what they wear — so a model with no picture draws the same somebody "
              + "every time. Rows you wrote stay as they are."),
          }),
          el("button", {
            class: "mmc-cast-feature-add", text: t("+ add a feature"),
            onclick: () => {
              member.features = [...member.features, { is: "", instead: "" }];
              this.renderSheet();
              const boxes = this.sheet.querySelectorAll(".mmc-cast-feature-is");
              boxes[boxes.length - 1]?.focus();
            },
          }),
        ]),
        ...rows.map(line),
        ...(this.looksNote ? [el("div", { class: "mmc-cast-bad", text: this.looksNote })] : []),
      ]),
    ]);
  }

  /** Refine, on their page: the member and their pictures to the refiner's
   *  model, the answer onto their rows, and the member saved. */
  async refineLooks(member, options) {
    const pictures = (member.files ?? [])
      .filter((file) => file.slot === "from" && (file.kind ?? "image") === "image"
        && file.filename && !isRefMod(file.filename))
      .map((file) => ({ filename: file.filename, kind: "image" }));
    try {
      const { looks } = await describeMember(member, pictures, options);
      this.looksNote = landLooks(member, looks, { guessed: true }) ? null
        : t("Refine found nothing new to add.");
      await this.flushSave();
    } catch (error) {
      this.looksNote = t("Could not refine them — {error}", { error: error.message ?? error });
    }
    if (this.body?.cast === member) this.renderSheet();
  }

  /** Delete them, export them, cast them. Export is the roster's .json — the
   *  member and the names of their files; a RefMod's own file is handed out
   *  from its row, and from the Saved references panel. */
  sheetFoot(row, member) {
    return el("div", { class: "mmc-cast-sheet-foot" }, [
      el("button", {
        class: `mmc-preset-danger${this.armed === row.id ? " armed" : ""}`,
        text: this.armed === row.id ? t("Really delete?") : t("Delete"),
        onclick: () => {
          if (this.armed === row.id) { this.removeEdited(row); return; }
          this.armed = row.id;
          this.renderSheet();
        },
      }),
      el("span", { class: "mmc-cast-sheet-foot-gap" }),
      el("button", {
        class: "mmc-preset-danger",
        title: t("The member as a .json: their name, words and the names of their files. "
               + "A RefMod's file itself is downloaded from its row."),
        text: t("Export .json"),
        onclick: () => P.exportPresets([row], [this.body]),
      }),
      ...(this.target ? [el("button", {
        class: "mmc-preset-apply mmc-cast-sheet-apply",
        disabled: this.busy,
        text: t("Cast @{handle} into {label}",
                { handle: member.handle || row.name, label: this.target.label }),
        onclick: () => this.castEdited(row),
      })] : []),
    ]);
  }

  async removeEdited(row) {
    clearTimeout(this.saveTimer);
    try {
      await P.deletePreset(row.id);
      this.rows = this.rows.filter((entry) => entry.id !== row.id);
      // Let go of them before the sheet closes: `closeSheet` flushes, and a
      // flush against a deleted row writes their body back and then reads a row
      // that is no longer in the index.
      this.editing = null;
      this.body = null;
    } catch (error) {
      this.say(t("Could not delete it — {error}", { error: error.message }));
    }
    this.closeSheet();
  }

  async castEdited(row) {
    if (this.busy) return;
    this.busy = true;
    await this.flushSave();
    try {
      this.target.apply(this.body, ["cast"], "cast");
      this.close();
    } catch (error) {
      this.busy = false;
      this.say(t("Could not cast them — {error}", { error: error.message }));
      this.renderSheet();
    }
  }

  /** Attach a file to them, uploading it if that is what the picker comes back
   *  with. The slot is guessed from what the file *is* — a sound file is a voice
   *  and a still is a look — which is the same guess `cast.js` makes when
   *  something is dropped on a card, and it is right almost every time.
   *
   *  The scissors ride along wherever the library was opened over a piece
   *  (`target.plate`): a member's picture is the purest cutout case there is,
   *  and this used to be the one picker without the chip. A cut picture comes
   *  back as a plate — the file stored is the cutout the server wrote, and the
   *  panels ride with it so casting them into a piece keeps the clicks. */
  /** What one job can be saved out of, per mode: their looks, not already
   *  mods, not sheets; clips for a stack and the clip modes, stills for the
   *  rest. Mirrors `refmod.keepable` for a stored member. */
  modSources(member, mode = "stack", space = DEFAULT_SPACE) {
    const kind = mode === "clip" || mode === "motion" ? "video" : "image";
    return (member.files ?? []).filter((file) =>
      file.slot === "from" && ["image", "video"].includes(file.kind ?? "image")
      && !modIn(file, space) && !file.panels?.length
      && (mode === "stack" || (file.kind ?? "image") === kind));
  }

  /** Take a stored member's renditions for one family off their pictures —
   *  every one, or only `paths` — and save the roster. The files stay in
   *  models/refmods; the Saved references column is where they are deleted. */
  async forgetMods(member, family, paths = null) {
    if (this.encoding) return;
    const files = (member.files ?? []).filter((file) => file.slot === "from");
    this.modNote = null;
    if (forgetMods(files, family?.space ?? DEFAULT_SPACE, paths)) await this.flushSave();
    this.renderSheet();
  }

  /** Write their mods again for one family, in place. The roster does not
   *  change — the files keep their names — so this only has to say how it is
   *  going and then draw the new cost off a fresh listing. */
  async remake(member, mode, mods, family = null) {
    if (!this.target?.vae || this.encoding) return;
    this.encoding = { count: mods.length, mode, progress: 0, remake: true, family };
    this.modNote = null;
    this.say(null);
    this.renderSheet();
    try {
      await remakeMods(mods, mode, {
        vae: family?.vae ?? this.target?.vae?.() ?? "",
        onProgress: (fraction) => {
          if (!this.encoding) return;
          this.encoding.progress = fraction;
          const bar = this.sheet.querySelector(".mmc-wears-bar i");
          if (bar) bar.style.width = `${Math.round(fraction * 100)}%`;
        },
      });
      await this.loadMods();
    } catch (error) {
      this.modNote = t("Could not re-encode @{handle} — {error}",
                       { handle: member.handle || "", error: error.message ?? error });
    }
    this.encoding = null;
    this.renderSheet();
  }

  /**
   * Encode the member's pictures and file the mods in their place.
   *
   * The same job the shelf's cube runs (`refmod.keepAsMod`), on stored files
   * rather than attached assets: each `from` picture becomes a `from` mod with
   * the same words and narrowing, and the roster is saved. Nothing on any
   * piece changes — a member cast out of the library afterwards arrives with
   * the mods, and one cast before keeps the pictures they arrived with.
   */
  async keepAsMod(member, mode, family = null) {
    if (this.encoding) return;
    if (Array.isArray(family)) {
      // The "every family" row: one job after the other.
      for (const one of family) await this.keepAsMod(member, mode, one);
      return;
    }
    const space = family?.space ?? DEFAULT_SPACE;
    // The same steps a card runs (`refmod.keepSteps`): the clips first, each
    // its own file, then the stills — every step's files read up front.
    const steps = keepSteps(mode, family)
      .map((step) => ({ ...step, sources: this.modSources(member, step.mode, space) }))
      .filter((step) => step.sources.length);
    const total = steps.reduce((sum, step) => sum + step.sources.length, 0);
    if (!total) return;
    this.encoding = { count: total, mode, progress: 0, family };
    this.modNote = null;
    this.say(null);
    this.renderSheet();
    try {
      let done = 0;
      for (const step of steps) {
        await this.keepStep(member, step, family, (fraction) => {
          if (!this.encoding) return;
          this.encoding.progress = (done + fraction * step.sources.length) / total;
          const bar = this.sheet.querySelector(".mmc-wears-bar i");
          if (bar) bar.style.width = `${Math.round(this.encoding.progress * 100)}%`;
        });
        done += step.sources.length;
      }
      await this.flushSave();
      await this.loadMods();
    } catch (error) {
      this.modNote = t("Could not save @{handle} — {error}",
                       { handle: member.handle || "", error: error.message ?? error });
    }
    this.encoding = null;
    this.renderSheet();
  }

  /** One job of `keepAsMod`: a step's files encoded, and filed on the member. */
  async keepStep(member, step, family, onProgress) {
    const stack = step.mode === "stack";
    const space = family?.space ?? DEFAULT_SPACE;
    const sources = step.sources;
    // A stack's header carries the words that were on its files — see
    // `refmod.keepAsMod`, which does the same on a card.
    const noted = stack ? sources.map((file) => file.note).filter(Boolean) : [];
    const answer = await makeRefMod({
      name: member.handle || "subject",
      subfolder: MOD_FOLDER,
      sources: sources.map((file) => file.filename),
      ...step.body,
      description: [member.description ?? "", ...noted].filter(Boolean).join("; "),
      concept: { person: "identity", object: "generic", scene: "background", style: "style" }[member.takes ?? "person"] ?? "generic",
      vae: family?.vae ?? this.target?.vae?.() ?? "",
      ...(family?.id ? { family: family.id } : {}),
    }, { onProgress });
    const rows = answer?.mods ?? [];
    if (!rows.length) throw new Error(t("the server saved nothing"));
    if (stack) {
      // One file in the place of all of them, at the first one's position.
      const [first] = sources;
      const rest = new Set(sources.slice(1));
      member.files = member.files
        .filter((file) => !rest.has(file))
        .map((file) => (file === first
          ? { slot: "from", filename: rows[0].path, kind: rows[0].kind === "video" ? "video" : "image",
              ...(file.takes ? { takes: file.takes } : {}) }
          : file));
    } else {
      // One mod per file, hung on the file it was made of: the picture
      // stays theirs and carries its rendition for that family.
      sources.forEach((file, index) => {
        const row = rows[index];
        if (row) file.mods = { ...(file.mods ?? {}), [row.space ?? space]: row.path };
      });
    }
  }

  /** Attach a file, or — `mods` — a RefMod already on the machine. */
  async addFile(member, { mods = false } = {}) {
    const spec = this.target?.plate?.() ?? null;
    const chosen = await openPicker({
      kinds: mods ? ["refmods"] : ["image", "video", "audio", "renders", "refmods"],
      kind: mods ? "refmods" : "image",
      capacity: () => ({ used: 0, max: 8, filesLeft: 8 }),
      plate: spec ? { ...spec, panels: [] } : null,
    });
    if (!chosen?.length) return;
    for (const asset of chosen) {
      const kind = asset.kind ?? "image";
      const slot = (ROLES.find((role) => role.fits({ kind })) ?? ROLE.from).key;
      member.files = [...(member.files ?? []), {
        slot, filename: asset.path, kind,
        ...(asset.panels?.length
          ? { panels: asset.panels.map((panel) => ({ ...panel })) } : {}),
      }];
    }
    await this.flushSave();
    this.renderSheet();
  }

  /** What this file lends them — the shelf's own four answers, and the way off. */
  pickSlot(anchor, member, index) {
    const file = member.files[index];
    const kind = file.kind ?? "image";
    // A kept file lands at max unless it says otherwise — `addSubjectToPiece`'s
    // default — so the menu shows that as the standing answer.
    const sizes = kind === "audio" || isRefMod(file.filename) ? []
      : sizeRows({ ...file, ref_size: file.ref_size ?? "max" }, (key) => {
      member.files = member.files.map((entry, at) =>
        (at === index ? { ...entry, ref_size: key } : entry));
      this.flushSave().then(() => this.renderSheet());
    });
    // One field per word-shaped fact on the file, written back the same way.
    const wordsOn = (key, text) => {
      member.files = member.files.map((entry, at) => {
        if (at !== index) return entry;
        const { [key]: _, ...rest } = entry;
        return text ? { ...rest, [key]: text } : rest;
      });
      this.queueSave();
    };
    openMenu(anchor, {
      title: t("What this file lends them"),
      lead: (close) => el("div", { class: "mmc-cast-menu-words" }, [
        noteField({
          value: file.note ?? "",
          write: (text) => wordsOn("note", text),
          done: () => { close(); this.flushSave().then(() => this.renderSheet()); },
        }),
        triggerField({
          value: file.trigger ?? "",
          write: (text) => wordsOn("trigger", splitTriggers(text).length ? text : ""),
          done: () => { close(); this.flushSave().then(() => this.renderSheet()); },
        }),
      ]),
      sections: [{
        rows: [
          ...ROLES.filter((role) => role.fits({ kind })).map((role) => ({
            label: t(role.lead),
            note: t(role.note),
            checked: file.slot === role.key,
            onPick: () => this.setSlot(member, index, role.key),
          })),
          {
            label: t("Take it off them"),
            onPick: () => {
              member.files = member.files.filter((_, at) => at !== index);
              this.flushSave().then(() => this.renderSheet());
            },
          },
        ],
      }, ...(sizes.length ? [{ head: t("Encoded at"), rows: sizes }] : []),
      // The other mode, on the row itself: this file, from its picture.
      ...(isRefMod(file.filename) && this.target?.vae && !this.encoding ? [{
        head: t("Encoded as"),
        rows: remakeRows([modRow(file.filename)].filter(Boolean),
                         (mode, mods) => this.remake(member, mode, mods)),
      }] : []),
      ...(isRefMod(file.filename) ? [{ head: t("The file"), rows: [
        { label: t("Download .safetensors"),
          note: `models/refmods/${file.filename.replace(/^refmod:/, "")}.safetensors`,
          onPick: () => downloadMod(file.filename) },
        { label: t("Show in library"),
          note: t("The Saved references panel, on this file."),
          onPick: () => { this.reveal = file.filename; this.closeSheet(); this.renderInspector(); } },
      ] }] : [])],
      onClose: () => this.flushSave().then(() => this.renderSheet()),
    });
  }

  /** Move a file into a slot. Their voice holds one file, so one moving into
   *  it sends the sitting tenant back to `from` — the shelf's own rule, and the
   *  alternative is a silently dropped picture. The other three are lists. */
  setSlot(member, index, slot) {
    if (slot === "voice") {
      member.files = member.files.map((file, at) =>
        (at !== index && file.slot === slot ? { ...file, slot: "from" } : file));
    }
    member.files = member.files.map((file, at) =>
      (at === index ? { ...file, slot } : file));
    this.flushSave().then(() => this.renderSheet());
  }

  /** What they are: person, object, scene or look. */
  pickTakes(anchor, member) {
    openMenu(anchor, {
      title: t("What they are"),
      sections: [{
        rows: SUBJECT_TAKES.map((key) => ({
          label: t(key),
          note: t(TAKES_NOTE[key]),
          checked: key === (member.takes ?? "person"),
          onPick: () => {
            member.takes = key;
            this.flushSave().then(() => this.renderSheet());
          },
        })),
      }],
    });
  }

  /** The retention marker, said as what happens rather than as the value. */
  pickMarker(anchor, member) {
    openMenu(anchor, {
      title: t("What happens to what they are made of"),
      sections: [{
        rows: Object.keys(MARKER_LABEL).map((key) => ({
          label: t(MARKER_LABEL[key]),
          note: t(MARKER_NOTE[key]),
          checked: key === (member.relationship ?? "derive"),
          onPick: () => {
            if (key === "derive") delete member.relationship;
            else member.relationship = key;
            this.flushSave().then(() => this.renderSheet());
          },
        })),
      }],
    });
  }

  renderInspector() {
    const row = this.selected;
    this.inspector.classList.toggle("mmc-mod-panel", this.scope === "cast");
    if (this.scope === "cast") { this.renderModPanel(); return; }
    if (this.scope === "style" && this.lib && !row) { this.lib.renderInspector(); return; }
    if (!row) {
      this.inspector.replaceChildren(el("div", { class: "mmc-preset-insp-hint", text:
        this.restyle
          ? t("Pick a look to see it against your own frame.")
          : this.target
            ? t("Pick a preset to see what is in it and choose what to apply.")
            : t("Pick a preset to see what is in it.") }));
      return;
    }
    if (!this.body) {
      this.inspector.replaceChildren(
        el("div", { class: "mmc-preset-insp-title", text: row.name }),
        el("div", { class: "mmc-preset-insp-hint", text: t("Reading…") }));
      return;
    }
    if (row.scope === "style") { this.renderStyleInspector(row); return; }

    const applicable = [...this.keys].length;
    this.inspector.replaceChildren(
      // A builtin's name is not editable — it is the same for everybody, and
      // "Save as…" from one is how you get a copy that is yours.
      row.builtin
        ? el("div", { class: "mmc-preset-insp-title", text: row.name })
        : el("input", {
            class: "mmc-preset-insp-name",
            value: row.name,
            "aria-label": t("Preset name"),
            onkeydown: (event) => {
              event.stopPropagation();
              if (event.key === "Enter") event.target.blur();
            },
            onchange: (event) => this.rename(row, event.target.value),
          }),
      ...(row.note ? [el("p", { class: "mmc-preset-insp-hint mmc-preset-note", text: t(row.note) })] : []),
      ...(row.builtin ? [] : [this.renderMeta(row), this.renderFolder(row)]),
      el("div", { class: "mmc-preset-rows" }, this.renderSectionRows(row)),
      ...(this.target ? [el("button", {
        class: "mmc-preset-apply",
        disabled: !applicable || this.busy,
        // A member is cast, not applied. The verb is the one the shelf uses for
        // the same act, and it says where they land — which is the question
        // somebody with two nodes open actually has.
        text: applicable
          ? (row.scope === "cast"
              ? t("Cast @{handle} into {label}",
                  { handle: this.body?.cast?.handle ?? row.name, label: this.target.label })
              : t("Apply to {label} ({count})", { label: this.target.label, count: applicable }))
          : t("Nothing here fits this node"),
        onclick: () => this.apply(row),
      })] : []),
      el("div", { class: "mmc-preset-insp-acts" }, [
        el("button", {
          class: "mmc-preset-danger",
          text: t("Export"),
          onclick: () => P.exportPresets([row], [this.body]),
        }),
        // Two presses, the picker's own deal for the same irreversible verb —
        // rather than a browser confirm() this page cannot style or place.
        ...(row.builtin ? [] : [el("button", {
          class: `mmc-preset-danger${this.armed === row.id ? " armed" : ""}`,
          text: this.armed === row.id ? t("Really delete?") : t("Delete"),
          onclick: () => {
            if (this.armed === row.id) { this.remove(row); return; }
            this.armed = row.id;
            this.renderInspector();
          },
        })]),
      ]),
    );
  }

  /**
   * A style, in the inspector.
   *
   * Its own renderer rather than a handful of branches through the preset one,
   * because almost none of that panel applies: there is no name to edit, no
   * cover to set, nothing to export and nothing to delete. What is left is the
   * descriptor — the whole of it, selectable, because it is the text that is
   * about to go into the prompt — every still the atlas read it off, and Apply.
   *
   * The stills are the panel's argument, and now they are also a way in. A
   * descriptor is a paragraph of English and two of them can read almost
   * identically; the frames are what tell "grainy 16mm exploitation print" from
   * "faded 35mm exploitation print" at a glance. Pressing one casts it — see
   * `castStill` — because the picture is the better half of what a style is and
   * there is no other way to get a frame of an obscure look.
   */
  renderStyleInspector(row) {
    if (this.restyle) { this.renderRestyleInspector(row); return; }
    const clips = row.data?.style?.clips ?? [];
    const caption = row.data?.style?.caption ?? "";
    const item = this.lib.asItem(row);
    const on = this.lib.wornNow().some((one) => one.id === row.id);
    this.inspector.replaceChildren(
      el("button", { class: "mmc-lib-crumb", "data-act": "back", onclick: () => this.lib.back() }, [
        icon("chevron", 13), el("span", { text: this.target?.label ?? t("Library") }),
      ]),
      el("div", { class: "mmc-preset-insp-title", text: row.name }),
      ...(row.rest ? [el("p", { class: "mmc-style-full", text: row.rest })] : []),
      el("p", { class: "mmc-preset-insp-meta", text: this.factsLine(row) }),
      // The frames pick as well as show, where there is more than one of them.
      // A figure is a choice rather than a button, and the one verb sits under
      // the strip: five clips of a look are five views of one thing, not five
      // things to do.
      el("div", { class: "mmc-style-shots" }, (row.thumbs ?? []).map((url, index) => {
        const chosen = index === this.stillIndex;
        const only = (row.thumbs ?? []).length < 2;
        const figure = el("figure", { "data-chosen": chosen && !only ? "" : null }, [
          el("img", { onerror: (event) => event.target.remove(),
                      src: url, alt: "", loading: "lazy" }),
          el("figcaption", { text: clips[index] ?? "" }),
        ]);
        if (only) return figure;
        return el("button", {
          class: "mmc-style-shot",
          "aria-pressed": chosen,
          title: t("Read off clip {clip}", { clip: clips[index] ?? "" }),
          onclick: () => { this.stillIndex = index; this.renderInspector(); },
        }, [figure]);
      })),
      // The picture is the half of a style that words cannot carry, and for a
      // medium nobody has a folder of it is the only picture there is. So the
      // frame is offered as plainly as the phrase, right under it.
      // Only onto a piece: a look is cast the way anybody is cast, and a card of
      // a strip has its cast a level up — `applyToPiece` is the only apply that
      // takes a `cast` section, so pressing this on a shot uploaded a frame and
      // then quietly did nothing with it.
      ...(this.target?.scope === "piece" && row.stills?.length ? [el("button", {
        class: "mmc-style-cast",
        disabled: this.busy,
        title: t("Attach the frame at its full size as a look to build from, and put the "
               + "style's own words in its description. It arrives as @{handle} at the "
               + "front of the prompt — click the name to edit it, delete it to take the "
               + "look off. Replaces whatever look was there.",
          { handle: styleHandle(row.name) }),
        onclick: () => this.castStill(row, this.stillIndex),
      }, [icon("effect", 13), el("span", { text: t("Cast this frame as a look") })])] : []),
      // What the clip's caption said, where it said more than the style. Not
      // applied and not searchable-only: somebody comparing this entry against
      // the atlas page has to be able to see the sentence they remember, and
      // somebody wondering why the phrase is short has to be able to see what
      // came out of it.
      ...(caption ? [el("details", { class: "mmc-style-caption" }, [
        el("summary", { text: t("What the clip's own caption said") }),
        el("p", { text: caption }),
      ])] : []),
      ...(this.target ? [el("button", {
        class: "mmc-preset-apply",
        text: on ? t("Take it off {label}", { label: this.target.label }) : t("Attach to {label}", { label: this.target.label }),
        onclick: () => this.lib.toggle(item),
      })] : []),
      ...(this.lib?.data ? [el("button", {
        class: "mmc-preset-danger",
        text: t("Duplicate to edit"),
        onclick: () => this.lib.duplicate({ category: STYLE, title: row.name, prompt: row.data?.style?.text ?? row.name }),
      })] : []),
      // The atlas is somebody else's work and the dataset under it is somebody
      // else's again. Both are named where a style is used, not only in a readme.
      el("p", { class: "mmc-style-credit", text:
        t("Style Atlas by hoodtronik · dataset {dataset} by ostris",
          { dataset: this.atlas?.dataset ?? "minimax_h3_1k" }) }),
    );
  }

  /**
   * A look, against the render it is about to be applied to.
   *
   * The inspector's one new thing is the wipe: the render's own frame on the
   * left, the look's frame on the right, one seam between them that drags.
   * The atlas tab shows what a look *is*; what it could not show is what the
   * look does to this footage, and a wipe answers that without a render.
   *
   * Under it, what the file is told: the fixed clause in the file's own
   * grammar, then the descriptor cut into attributes as chips — struck, added,
   * never free-typed into a sentence the file has not seen. A marked chip says
   * why it is marked and stays; it is the user's to keep.
   */
  renderRestyleInspector(row) {
    const clips = row.data?.style?.clips ?? [];
    const { frame, family, file } = this.restyle;
    const grammar = guideLoraStyle(family);
    if (this.attributesOf !== row.id) {
      this.attributes = styleAttributes(row.data?.style?.text ?? row.name);
      this.attributesOf = row.id;
    }
    const still = row.stills?.[this.stillIndex] ?? row.stills?.[0];
    const clip = clips[this.stillIndex] ?? clips[0] ?? "";

    const wipe = el("div", { class: "mmc-restyle-wipe", style: { "--seam": `${this.seam}%` } }, [
      ...(frame ? [el("img", { class: "mmc-restyle-yours", src: frame, alt: "" })] : []),
      el("img", { class: "mmc-restyle-look", src: still, alt: "" }),
      ...(frame ? [
        el("input", {
          type: "range", class: "mmc-restyle-seam", min: "8", max: "92", value: String(this.seam),
          "aria-label": t("Wipe between your frame and the look"),
          oninput: (event) => {
            this.seam = Number(event.target.value);
            wipe.style.setProperty("--seam", `${this.seam}%`);
          },
          onkeydown: (event) => event.stopPropagation(),
        }),
        el("span", { class: "mmc-restyle-line" }),
        el("span", { class: "mmc-restyle-knob" }),
        el("span", { class: "mmc-restyle-tag", text: t("your frame") }),
      ] : []),
      el("span", { class: "mmc-restyle-tag end", text: clip }),
    ]);

    const chip = (attribute, index) => {
      const why = attributeWarning(attribute);
      return el("span", { class: `mmc-restyle-chip${why ? " marked" : ""}`, title: why ? t(why) : null }, [
        el("span", { text: attribute }),
        el("button", {
          class: "mmc-restyle-x", "aria-label": t("Remove {what}", { what: attribute }), text: "×",
          onclick: () => { this.attributes.splice(index, 1); this.renderInspector(); },
        }),
      ]);
    };
    const adder = el("input", {
      type: "text", class: "mmc-restyle-add", placeholder: t("+ attribute"),
      onkeydown: (event) => {
        event.stopPropagation();
        if (event.key !== "Enter") return;
        const word = event.target.value.trim().toLowerCase();
        if (!word) return;
        this.attributes.push(word);
        this.renderInspector();
        this.inspector.querySelector(".mmc-restyle-add")?.focus();
      },
    });

    this.inspector.replaceChildren(
      wipe,
      el("div", { class: "mmc-preset-insp-title", text: row.name }),
      ...(row.rest ? [el("p", { class: "mmc-style-full", text: row.rest })] : []),
      el("p", { class: "mmc-preset-insp-meta", text: `${this.factsLine(row)} · ${clip}` }),
      // Several frames of one look: pick the one that goes in as the picture.
      ...(clips.length > 1 ? [el("div", { class: "mmc-style-shots" }, (row.thumbs ?? []).map((url, index) =>
        el("button", {
          class: "mmc-style-shot", "aria-pressed": index === this.stillIndex,
          title: t("Read off clip {clip}", { clip: clips[index] ?? "" }),
          onclick: () => { this.stillIndex = index; this.renderInspector(); },
        }, [el("figure", { "data-chosen": index === this.stillIndex ? "" : null }, [
          el("img", { src: url, alt: "", loading: "lazy" }),
          el("figcaption", { text: clips[index] ?? "" }),
        ])])))] : []),
      el("div", { class: "mmc-restyle-says" }, [
        el("span", { class: "mmc-restyle-k", text: t("What the file is told") }),
        el("div", { class: "mmc-restyle-fixed" }, [
          el("code", { text: grammar?.prefix ?? "" }),
          el("span", { text: ` ${(grammar?.picture_form ?? "").replace("<Picture 1>", t("the picture"))}` }),
        ]),
        el("div", { class: "mmc-restyle-chips" }, [...this.attributes.map(chip), adder]),
        el("span", { class: "mmc-restyle-hint", text:
          t("Three to five things a painter would copy. Nothing about who or what is in the picture.") }),
      ]),
      el("div", { class: "mmc-restyle-dial" }, [neuralDial({
        key: "strength", label: t("strength"), value: this.strength, range: GUIDE_LORA_STRENGTH,
        note: "How hard the file is applied. 1 is its own unit; 0.7 holds the motion where 1 moves it.",
        onChange: (next) => { this.strength = next; },
      })]),
      el("button", {
        class: "mmc-preset-apply",
        disabled: !file || !this.attributes.length || this.busy,
        text: file ? t("Restyle this render") : t("No style file in models/loras"),
        title: file ? "" : t("Get minimax_h3_style_transfer from Alissonerdx/Minimax-H3-ComfyUI and drop it in models/loras."),
        onclick: () => {
          this.restyle.onRestyle({ row, clip, attributes: [...this.attributes], strength: this.strength });
          this.close();
        },
      }),
      el("p", { class: "mmc-style-credit", text:
        t("Only the restyle runs. The render underneath is kept, and so is its sound.") }),
    );
  }

  /**
   * One of a style's frames, cast as a look to build from — see
   * `styleCastMember`, which is the half of this that both callers need.
   *
   * The descriptor tells the model what the look is called; the frame shows it
   * one. For a medium nobody has a folder of — a 1972 educational puppet show, a
   * needle-felted diorama — the second is the only one you can get, which is why
   * the full-size frames are vendored at all rather than streamed on demand: a
   * node that needs the network to hand you a picture is a node that is broken
   * on half the machines it runs on.
   *
   * It arrives as a subject rather than as an attachment, because that is what
   * this is: `takes: "style"` is the pack's own word for a picture whose medium,
   * palette and rendering are kept and whose subject and layout are dropped —
   * which is precisely the distinction the descriptor is being cut along.
   *
   * The still is cited where it sits, not copied into the input folder — see
   * `presets/atlasref.js`. Which is also why nothing here waits on anything: the
   * frame is a file the pack already ships, so casting it is a field being
   * written and the window can close on it.
   */
  castStill(row, index) {
    if (this.busy) return;
    try {
      this.target.apply({ cast: styleCastMember(row, index) }, ["cast"], "cast");
      this.close();
    } catch (error) {
      this.say(t("Could not cast that frame — {error}", { error: error.message }));
      this.renderInspector();
    }
  }

  renderMeta(row) {
    const meta = el("p", { class: "mmc-preset-insp-meta" });
    const when = new Date(row.updated ?? row.created ?? Date.now());
    meta.append(el("span", { text: t("Updated {date}", { date: when.toLocaleDateString() }) }));
    meta.append(el("br"));
    meta.append(el("span", {
      // The bare filename: the folder is the output prefix's business and the
      // ` [output]` annotation is machinery, not something to read.
      text: row.cover
        ? t("Cover: {name} · ", { name: row.cover.path.replace(/ \[\w+\]$/, "").split("/").pop() })
        : t("No cover · "),
    }));
    meta.append(el("button", {
      text: row.cover ? t("Change") : t("Set"),
      onclick: () => this.pickCover(row),
    }));
    if (row.cover) {
      meta.append(el("span", { text: " · " }));
      meta.append(el("button", { text: t("Clear"), onclick: () => this.setCover(row, null) }));
    }
    return meta;
  }

  /** Which folder it is filed in, typed: a new name makes the folder. */
  renderFolder(row) {
    const known = el("datalist", { id: "mmc-preset-folders" },
                     this.folders().map((folder) => el("option", { value: folder })));
    return el("label", { class: "mmc-preset-folder" }, [
      icon("folder", 14),
      el("input", {
        value: row.folder ?? "", placeholder: t("No folder"), "aria-label": t("Folder"),
        list: "mmc-preset-folders",
        title: t("Type a name to file this preset in a folder. Ads/Spring makes one inside the other."),
        onkeydown: (event) => {
          event.stopPropagation();
          if (event.key === "Enter") event.target.blur();
        },
        onchange: (event) => this.setFolder(row, event.target.value),
      }),
      known,
    ]);
  }

  renderSectionRows(row) {
    return (row.sections ?? []).map((key) => {
      const section = P.SECTION[key];
      const cross = this.crossable(key, row);
      const on = this.keys.has(key);
      return el("button", {
        class: "mmc-preset-row",
        "aria-checked": on,
        disabled: !cross.ok,
        // A section that cannot cross is shown and disabled with the reason on
        // it, never hidden: a missing row is a bug the user reports.
        title: cross.ok ? "" : t(cross.why, cross.params),
        onclick: () => {
          if (on) this.keys.delete(key); else this.keys.add(key);
          P.rememberSection(key, !on);
          this.renderInspector();
        },
      }, [
        el("span", { class: "mmc-preset-box" }),
        el("span", { class: "mmc-preset-text" }, [
          el("b", { text: t(section?.label ?? key) }),
          el("span", { text: cross.ok ? this.describeSection(key) : t(cross.why) }),
        ]),
      ]);
    });
  }

  /** What this section actually holds, read off the body — so the row says "3
   *  LoRAs" rather than repeating the same sentence about what a LoRA is. */
  describeSection(key) {
    const body = this.body ?? {};
    const section = P.SECTION[key];
    switch (key) {
      case "look": {
        const look = body.look ?? {};
        return [look.aspect, look.short_edge ? t("{n} short edge", { n: look.short_edge }) : null,
                look.upscale === "two_pass" ? t("two-pass") : null].filter(Boolean).join(" · ");
      }
      case "weights": {
        const weights = body.weights ?? {};
        if (weights.arch) return t("{arch}, its own files", { arch: familyLabel({ scope: "prestage", family: weights.arch }) });
        const files = Object.keys(weights).filter((field) => typeof weights[field] === "string"
          && field !== "dtype" && field !== "route").length;
        return [t(files === 1 ? "{count} file" : "{count} files", { count: files }),
                weights.route && weights.route !== "auto" ? t("routed {route}", { route: weights.route }) : null]
          .filter(Boolean).join(" · ");
      }
      case "speed": {
        const row = body.speed?.row ?? {};
        return [row.steps ? t("{n} steps", { n: row.steps }) : null,
                row.sampler_name, row.scheduler,
                body.speed?.turbo?.on ? t("turbo") : null].filter(Boolean).join(" · ");
      }
      case "prompt": {
        const text = (body.prompt?.prompt ?? "").trim();
        const shown = text ? text.slice(0, 90) : t("empty");
        // The rewrite is part of what lands, so the row says it is there.
        return body.prompt?.refined?.body ? `${shown} · ${t("refined")}` : shown;
      }
      case "loras": {
        const count = (body.loras ?? []).length;
        return t(count === 1 ? "{count} LoRA" : "{count} LoRAs", { count });
      }
      case "refs": {
        const refs = body.refs;
        const count = Array.isArray(refs)
          ? refs.length
          : (refs?.refs?.length ?? 0) + (refs?.init ? 1 : 0);
        return t(count === 1 ? "{count} file" : "{count} files", { count });
      }
      case "strip": {
        const segments = body.strip?.segments ?? [];
        const seams = segments.filter((segment) => segment.continue).length;
        return [t(segments.length === 1 ? "{count} card" : "{count} cards", { count: segments.length }),
                seams ? t("{count} continuations", { count: seams }) : null].filter(Boolean).join(" · ");
      }
      case "cast": {
        const member = body.cast ?? {};
        const files = (member.files ?? []).length;
        return [
          `@${member.handle ?? "subject"}`,
          t(files === 1 ? "{count} file" : "{count} files", { count: files }),
          t("added to the cast"),
        ].join(" · ");
      }
      case "shot": {
        const shot = body.shot ?? {};
        return [t("{n} s", { n: showSeconds(shot.duration_s ?? 0) }),
                shot.continue ? t("continues") : t("hard cut"),
                shot.merge ? t("merged") : null].filter(Boolean).join(" · ");
      }
      default:
        return t(section?.hint ?? "");
    }
  }

  // ---- the verbs ------------------------------------------------------------

  async apply(row) {
    if (this.busy) return;
    this.busy = true;
    try {
      this.target.apply(this.body, [...this.keys], row.scope);
      this.close();
    } catch (error) {
      this.busy = false;
      this.say(t("Could not apply it — {error}", { error: error.message }));
      this.renderInspector();
    }
  }

  /**
   * Save what the node is set to right now.
   *
   * Saved first and named after, rather than asked for a name up front: the
   * preset is the work, the name is a label on it, and there is nowhere better
   * to type one than the field the inspector already has. So it lands under the
   * first line of its own prompt, opens selected, and the name field takes focus
   * with the text selected — type over it or leave it.
   *
   * No `prompt()` and no `confirm()` anywhere in here. Nothing else in this pack
   * uses a browser dialog, and a modal the page cannot style is exactly the kind
   * of seam a library is supposed to hide.
   */
  async saveCurrent() {
    return this.commit(this.target.capture(), this.target.scope);
  }

  /**
   * Take a preset from a finished render instead of from a node.
   *
   * The other half of "a preset is a setup you can put back": the first half
   * assumes the setup is still on a node, and by the time you know a render was
   * the good one you have usually moved on. Both save nodes embed the workflow
   * that made the file, so the setup was never actually lost — it was in the
   * render, and this is the reader.
   *
   * The gallery is the picker, exactly as *Set cover…* opens it. There is no new
   * window here and nothing to learn: pick the render you liked, and its setup is
   * in the library with that render already on the card.
   */
  async saveFromRender() {
    const chosen = await openPicker({
      kinds: ["renders"],
      kind: "renders",
      capacity: () => ({ used: 0, max: 1, filesLeft: 1 }),
    });
    if (!chosen?.length) return;
    const asset = chosen[0];
    try {
      const captured = P.captureFromRender(await renderMeta(asset.path), asset);
      const saved = await this.commit(captured, captured.scope);
      // Said after the save rather than instead of it: the preset is a real one
      // off a real node, it may simply be off the other one of two.
      if (saved && captured.ambiguous) {
        this.say(t("That workflow holds {count} nodes this could have come from — this is node {node}.",
                   { count: captured.ambiguous, node: captured.node }));
      }
    } catch (error) {
      this.say(error.message);
    }
  }

  /** Store one capture, show it, and put the caret in its name. Both save verbs
   *  end here, so a preset made either way is the same preset. */
  async commit(captured, scope) {
    try {
      const row = await P.savePreset({
        name: captured.defaultName || t("Untitled preset"),
        scope,
        data: captured.data,
        cover: captured.cover ?? null,
      });
      this.keepPlace();
      this.rows = [row, ...this.rows];
      this.scope = row.scope;
      this.shelf = this.shelfLeft();
      // It is made to be seen, so not on a shelf or in a search it is not in.
      if (!this.onShelf(row, this.shelf)) this.shelf = SHELF_ALL;
      this.query = "";
      this.search.value = "";
      for (const [index, tab] of P.SCOPES.entries()) {
        this.tabs[index].setAttribute("aria-selected", String(tab === this.scope));
      }
      this.say(null);
      this.renderBar();
      this.renderShelves();
      this.renderGrid();
      await this.select(row);
      // The name is the one thing still to decide, so the caret is already in it.
      const field = this.inspector.querySelector?.(".mmc-preset-insp-name");
      field?.focus();
      field?.select?.();
      return row;
    } catch (error) {
      this.say(error.message);
      return null;
    }
  }

  async toggleStar(row) {
    try {
      let updated;
      if (row.own) {
        await this.lib.pin(row.own);
        updated = { ...row, starred: row.own.pinned === true };
        this.styles = this.styles.map((entry) => (entry.id === row.id ? updated : entry));
      } else if (row.scope === "style") {
        // A catalogue row is not in the index; its star is a set of ids beside
        // it, and the row on screen is this tab's copy.
        await P.setStyleStar(row.id, !row.starred);
        updated = { ...row, starred: !row.starred };
        this.styles = this.styles.map((entry) => (entry.id === row.id ? updated : entry));
      } else {
        updated = await P.updatePreset(row.id, { starred: !row.starred, updated: row.updated });
        this.rows = this.rows.map((entry) => (entry.id === row.id ? updated : entry));
      }
      if (this.selected?.id === row.id) this.selected = updated;
      this.renderShelves();
      this.renderGrid();
    } catch (error) {
      this.say(error.message);
    }
  }

  async rename(row, name) {
    const trimmed = name.trim();
    if (!trimmed || trimmed === row.name) return;
    try {
      const updated = await P.updatePreset(row.id, { name: trimmed });
      this.rows = this.rows.map((entry) => (entry.id === row.id ? updated : entry));
      this.selected = updated;
      this.renderGrid();
    } catch (error) {
      this.say(error.message);
    }
  }

  /** Set the cover from the gallery — the same window the rail's Gallery tool
   *  opens, because picking a render is exactly what it is for. */
  async pickCover(row) {
    const chosen = await openPicker({
      kinds: ["renders"],
      kind: "renders",
      capacity: () => ({ used: 0, max: 1, filesLeft: 1 }),
    });
    if (!chosen?.length) return;
    const picked = chosen[0];
    // The picker's row *is* the shape a cover is stored in — see
    // `coverFromResult`. Copied field for field rather than rebuilt.
    this.setCover(row, { path: picked.path, kind: picked.kind, mtime: picked.mtime });
  }

  async setCover(row, cover) {
    try {
      // The frames go with it: with a cover the lane is a ruler and draws no
      // pictures, and clearing one has to put them back.
      const updated = await P.updatePreset(row.id, {
        cover,
        ...P.describe(this.body ?? {}, row.scope, { cover }),
      });
      this.rows = this.rows.map((entry) => (entry.id === row.id ? updated : entry));
      this.selected = updated;
      this.renderGrid();
      this.renderInspector();
    } catch (error) {
      this.say(error.message);
    }
  }

  async remove(row) {
    try {
      await P.deletePreset(row.id);
      this.armed = null;
      this.rows = this.rows.filter((entry) => entry.id !== row.id);
      this.selected = null;
      this.body = null;
      this.renderShelves();
      this.renderGrid();
      this.renderInspector();
      this.settle();
    } catch (error) {
      this.say(error.message);
    }
  }

  /** Read files in. A `.json` is presets; on the roster a `.safetensors` is a
   *  RefMod for models/refmods, and the one button takes either — a character
   *  is carried between machines as whichever of the two somebody has. */
  importFile(accept = null) {
    const roster = this.scope === "cast";
    const input = el("input", {
      type: "file", multiple: roster,
      accept: accept ?? (roster ? ".json,application/json,.safetensors" : ".json,application/json"),
      style: { display: "none" },
    });
    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      input.remove();
      if (files.length) this.takeIn(files);
    });
    document.body.appendChild(input);
    input.click();
  }

  /**
   * Read the files in.
   *
   * A RefMod is a character, so importing one makes the member: the file lands
   * in models/refmods, a member named after it is made on the spot, and their
   * page opens — name, words and files there to be looked over, and the Cast
   * button at its foot for when they are. Never straight onto the piece: a file
   * just imported is a stranger, and the page is where you meet them. A
   * `.json` is presets, as before.
   */
  async takeIn(files) {
    const roster = this.scope === "cast";
    try {
      const arrived = [];
      for (const file of files) {
        if (file.name.toLowerCase().endsWith(".safetensors")) {
          const mod = await uploadRefMod(file, roster ? "" : MOD_FOLDER);
          arrived.push(await this.memberFromMod(mod));
          continue;
        }
        const saved = await P.importPresets(file);
        await this.load();
        if (saved.length) this.select(saved[0]);
      }
      this.say(null);
      if (!arrived.length) return;
      await this.loadMods();
      this.renderGrid();
      await this.edit(arrived[arrived.length - 1].row);
    } catch (error) {
      this.say(t("Could not import — {error}", { error: error.message }));
    }
  }
}
