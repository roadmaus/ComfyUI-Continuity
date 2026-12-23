// Browsing checkpoints: the LoRA manager's Checkpoints tab, and the "Browse…"
// window the weights popover opens for one field.
//
// The weights rows used to be names in a list, and a list of names is a poor
// way to choose between `minimaxh3_test_convrot_int8` and three siblings whose
// differences are in the last twenty characters. The tools that download
// checkpoints — CiviMeta, Civitai Helper, Lora Manager — leave the same
// companions beside them that they leave beside LoRAs, and `lorameta.py` reads
// any model file, so this is the LoRA manager's card and detail sheet pointed
// at another folder: the title and version Civitai gave the file, its base
// model, a preview, and on the sheet what the file says about itself —
// parameters, the precision its tensors are stored at, whether a VAE or text
// encoder is bundled.
//
// Nothing is picked in the manager's tab: a checkpoint is a field of the weights panel,
// and which field depends on the family and the route, which the panel knows
// and the manager does not. Opened from a field (`use`), each card and the
// sheet get a button that picks the file for it.
//
// No chunking, unlike the LoRA grid: a checkpoint folder is tens of files, not
// thousands, and the server caps a listing at the same MAX_LORAS anyway.

import { el, ICONS, svg, icon, fileFace, releaseVideo, mountOverlay } from "./dom.js";
import { listWeights, weightsKnown, loraPreviewUrl, loadLoraPrefs, loraPlace, keepLoraPlace,
         keepLoraTop } from "./api.js";
import { FolderSide, folderList, topOf } from "./foldertree.js";
import { OrganizePane } from "./organize.js";
import { openLoraDetail } from "./loradetail.js";
import { openChoicePopover } from "./pills.js";
import { t } from "./i18n.js";

/** The folders the tab browses, in the order the picker offers them. The
 *  server holds `kind` to the folders the pack loads from; these are the ones
 *  worth a card, and a field's own folder is added if it is not among them. */
export const WEIGHT_KINDS = [
  { kind: "diffusion_models", label: "Diffusion models" },
  { kind: "checkpoints", label: "Checkpoints" },
  { kind: "text_encoders", label: "Text encoders" },
  { kind: "vae", label: "VAEs" },
];

const kindLabel = (kind) => t(WEIGHT_KINDS.find((entry) => entry.kind === kind)?.label ?? kind);

function fmtBytes(size) {
  if (!Number.isFinite(size) || size <= 0) return null;
  if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(size / 1024 ** 2)} MB`;
}

const extOf = (name) => (name.match(/\.([^./]+)$/)?.[1] ?? "").toLowerCase();
const stemOf = (name) => name.split("/").pop().replace(/\.[^.]+$/, "");

/** The second line a weights popover shows under a filename: what Civitai (or
 *  whatever sidecar) calls the file. Null when nothing does — the filename is
 *  then all there is, and repeating it would be noise. */
export function weightSubline(row) {
  if (!row) return null;
  const words = [row.title, row.version].filter(Boolean);
  return words.length ? words.join(" · ") : null;
}

/**
 * The grid, its folder picker and its search line, as one element.
 *
 * @param {object} options
 * @param {string} [options.kind]     the folder to open on
 * @param {boolean} [options.fixed]   hide the folder-kind picker: a window
 *        opened for one field browses that field's folder only
 * @param {{current: string, label: string, onUse: (name: string) => void}} [options.use]
 * @param {() => Set<string>} [options.inUse]  the files Organize should warn about
 * @param {() => void} [options.onOrganize]    Organize was turned on or off
 */
export class WeightsPane {
  constructor({ kind = WEIGHT_KINDS[0].kind, fixed = false, use = null,
                inUse = () => new Set(), onOrganize = null } = {}) {
    this.inUse = inUse;
    this.onOrganize = onOrganize;
    this.organize = null;
    this.cards = new Map();
    this.kind = kind;
    this.fixed = fixed;
    this.use = use;
    this.folder = "";
    this.query = "";
    this.rows = [];
    this.folders = [];
    this.loaded = false;
    this.error = null;
  }

  mount() {
    this.kindPicker = el("div", { class: "mmc-gal-types", role: "group" });
    this.side = new FolderSide({
      open: () => loraPlace().sidebar, keep: (sidebar) => keepLoraPlace({ sidebar }),
      pick: (folder) => this.setFolder(folder),
    });
    this.search = el("input", {
      class: "mmc-search", type: "search", placeholder: t("Search models..."),
      oninput: (event) => {
        this.query = event.target.value.toLowerCase();
        if (this.organize) this.organize.show({ query: this.query });
        else this.renderGrid();
      },
    });
    this.grid = el("div", { class: "mmc-grid mmc-lora-grid" });
    this.element = el("div", { class: "mmc-weights-panel" }, [
      el("div", { class: "mmc-modal-bar" }, [
        this.fixed ? null : this.kindPicker,
        this.side.button,
        this.search,
        this.fixed ? null : this.organizeButton = el("button", {
          class: "mmc-organize mmc-gal-icon", "aria-pressed": false, "aria-label": t("Organize"),
          title: t("See how often each file is used, and delete several at once"),
          onclick: () => this.setOrganize(!this.organize),
        }, [icon("check", 17)]),
        el("button", { class: "mmc-ghost", text: t("Rescan"), onclick: () => this.rescan() }),
      ]),
      el("div", { class: "mmc-gal-body" }, [
        this.side.side,
        this.main = el("div", { class: "mmc-gal-main" }, [this.grid]),
      ]),
    ]);
    this.side.watch(this.element);
    this.start();
    return this.element;
  }

  /** The tab reopens on the kind, the folder and the card it was left on. A
   *  window opened for one field starts at the top instead, where the file that
   *  field holds is. */
  async start() {
    await loadLoraPrefs();
    if (this.gone) return;
    if (!this.fixed) {
      const { kind, folders } = loraPlace();
      if (WEIGHT_KINDS.some((entry) => entry.kind === kind)) this.kind = kind;
      this.folder = folders[this.kind] ?? "";
    }
    this.load();
  }

  setKind(kind) {
    if (kind === this.kind) return;
    this.leaveGrid();
    this.kind = kind;
    this.folder = loraPlace().folders[kind] ?? "";
    keepLoraPlace({ kind });
    if (this.organize) {
      this.organize.dispose();
      this.openOrganize();
    }
    this.load();
  }

  setFolder(folder) {
    this.leaveGrid();
    this.folder = folder;
    if (!this.fixed) keepLoraPlace({ folders: { ...loraPlace().folders, [this.kind]: folder } });
    this.organize?.show({ view: (name) => this.inFolder(name) });
    this.load();
  }

  inFolder(name) { return !this.folder || name.startsWith(`${this.folder}/`); }

  leaveGrid() {
    if (this.fixed || this.organize || !this.loaded || this.query) return;
    keepLoraTop(`${this.kind}:${this.folder}`, topOf(this.grid, this.cards));
  }

  rescan() {
    if (!this.organize) return this.load({ force: true });
    clearTimeout(this.organize.poll);
    this.organize.load();
  }

  openOrganize() {
    this.organize = new OrganizePane({
      kind: this.kind, inUse: this.inUse,
      // Read again for the folder counts beside the list.
      onGone: () => this.load({ force: true }),
      onDone: () => this.setOrganize(false),
    });
    this.organize.show({ view: (name) => this.inFolder(name), query: this.query });
    this.main.replaceChildren(this.organize.element);
  }

  setOrganize(on) {
    if (on === !!this.organize) return;
    if (on) {
      this.leaveGrid();
      this.releaseVideos();
      this.openOrganize();
    } else {
      this.organize.dispose();
      this.organize = null;
      this.main.replaceChildren(this.grid);
      this.load();
    }
    this.organizeButton.setAttribute("aria-pressed", String(on));
    this.onOrganize?.();
  }

  focus() { this.search?.focus(); }

  async load({ force = false } = {}) {
    const kind = this.kind;
    const folder = this.folder;
    this.renderKinds();
    this.loaded = false;
    this.renderGrid();
    let body;
    try {
      body = await listWeights({ kind, folder, force });
      this.error = null;
    } catch (error) {
      body = { rows: [], folders: [] };
      this.error = error.message;
    }
    if (this.gone || kind !== this.kind || folder !== this.folder) return;
    this.rows = body.rows ?? [];
    this.folders = body.folders ?? [];
    this.truncated = !!body.truncated;
    this.matched = body.matched ?? this.rows.length;
    this.loaded = true;
    this.renderFolders();
    this.renderGrid();
    if (this.fixed || this.organize || this.query) return;
    this.cards.get(loraPlace().tops[`${kind}:${folder}`])?.scrollIntoView({ block: "start" });
  }

  renderFolders() {
    // One folder is no choice; the tree would only repeat the count.
    const list = folderList(this.folders, this.folder);
    this.side.show(list.folders.length ? {
      ...list, at: this.folder,
      shelves: [{ key: "", label: t("All folders"), iconName: "gallery", n: list.counts.get("") }],
    } : null);
  }

  renderKinds() {
    this.kindPicker.replaceChildren(...WEIGHT_KINDS.map(({ kind, label }) => el("button", {
      class: "mmc-gal-type", "aria-pressed": kind === this.kind, text: t(label),
      onclick: () => this.setKind(kind),
    })));
  }

  visible() {
    if (!this.query) return this.rows;
    return this.rows.filter((row) =>
      [row.name, row.title, row.version, row.base_model, row.type, ...(row.tags || [])]
        .filter(Boolean).join(" ").toLowerCase().includes(this.query));
  }

  message(text) {
    this.releaseVideos();
    this.grid.replaceChildren(el("div", { class: "mmc-empty", text }));
  }

  renderGrid() {
    // Out of the page while organizing; read again on the way back.
    if (!this.grid || this.organize) return;
    if (!this.loaded) return this.message(t("Loading…"));
    if (this.error) return this.message(t("Could not read {kind}: {error}", { kind: kindLabel(this.kind), error: this.error }));
    const rows = this.visible();
    if (!rows.length) {
      return this.message(this.query
        ? t("Nothing matching “{query}” in {kind}.", { query: this.query, kind: kindLabel(this.kind) })
        : t("No files in {kind} yet.", { kind: kindLabel(this.kind) }));
    }
    this.releaseVideos();
    // The file the field holds first: it is what you are comparing against.
    const current = this.use?.current;
    const ordered = current
      ? [...rows.filter((row) => row.name === current), ...rows.filter((row) => row.name !== current)]
      : rows;
    this.cards = new Map(ordered.map((row) => [row.name, this.card(row)]));
    this.grid.replaceChildren(...this.cards.values(),
      ...(this.truncated ? [el("div", {
        class: "mmc-grid-note",
        text: t("Only the {shown} most recent of {matched} here were listed — try a narrower folder.",
                { shown: this.rows.length, matched: this.matched }),
      })] : []));
  }

  releaseVideos() {
    for (const video of this.grid?.querySelectorAll("video") ?? []) releaseVideo(video);
  }

  openDetail(row) {
    openLoraDetail(row, null, {
      kind: this.kind,
      use: this.use ? { label: this.use.label, onUse: () => this.use.onUse(row.name) } : null,
    });
  }

  card(row) {
    const chosen = this.use?.current === row.name;
    const preview = loraPreviewUrl(row.name, this.kind);
    const art = el("div", {
      class: "mmc-lora-art", role: "button", tabindex: "0",
      title: t("{name} — click for details", { name: row.name }),
      onclick: () => this.openDetail(row),
      onkeydown: (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openDetail(row); }
      },
    }, [el("div", { class: "mmc-cell-fallback" }, [svg(ICONS.weights, 26)])]);
    if (row.preview === "image") {
      art.appendChild(el("img", { src: preview, loading: "lazy", alt: "" }));
    } else if (row.preview === "video") {
      // A first frame at rest, the clip on hover — the LoRA cards' behaviour
      // without their canvas still, which a grid of tens does not need.
      const video = el("video", { muted: true, playsInline: true, loop: true, preload: "metadata" });
      video.src = `${preview}#t=0.12`;
      art.appendChild(video);
      art.addEventListener("pointerenter", () => { video.play().catch(() => {}); });
      art.addEventListener("pointerleave", () => { video.pause(); });
    }

    const subtitle = [row.base_model, row.type].filter(Boolean).join(" · ");
    const facts = [extOf(row.name) === "gguf" ? "GGUF" : null, fmtBytes(row.size)].filter(Boolean).join(" · ");
    const body = el("div", { class: "mmc-lora-body" }, [
      el("div", { class: "mmc-lora-name", text: row.title || stemOf(row.name), title: row.name }),
      row.version || subtitle ? el("div", {
        class: "mmc-lora-sub",
        text: [row.version, subtitle].filter(Boolean).join(" · "),
      }) : null,
      // The filename is the card's identity whenever Civitai has named the file
      // something else: the weights row shows the filename, and this is how
      // the two are matched up. Cut at its end, like the row's.
      el("div", { class: "mmc-weights-file", title: row.name }, fileFace(row.name)),
      facts ? el("div", { class: "mmc-weights-facts", text: facts }) : null,
      this.use ? el("button", {
        class: `mmc-weights-use${chosen ? " on" : ""}`,
        text: chosen ? t("In use") : t("Use"),
        disabled: chosen ? true : null,
        onclick: () => this.use.onUse(row.name),
      }) : null,
    ]);
    return el("div", { class: "mmc-lora", "aria-selected": chosen }, [art, body]);
  }

  dispose() {
    this.leaveGrid();
    this.gone = true;
    this.organize?.dispose();
    this.side.dispose();
    this.releaseVideos();
  }
}

/**
 * The pane in a window of its own, for one weights field. Resolves when it
 * closes; `onPick` has already run by then if a file was chosen.
 *
 * @param {object} options
 * @param {string} options.kind     the field's model folder
 * @param {string} options.title    the field's label
 * @param {string} options.current  the file the field holds now, "" for none
 * @param {(name: string) => void} options.onPick
 */
export function openWeightsBrowser({ kind, title, current = "", onPick }) {
  return new Promise((resolve) => {
    let unmount = () => {};
    const close = () => { pane.dispose(); unmount(); resolve(); };
    const pane = new WeightsPane({
      kind, fixed: true,
      use: {
        current,
        label: t("Use as {field}", { field: title }),
        onUse: (name) => { close(); onPick(name); },
      },
    });
    const modal = el("div", { class: "mmc-modal mmc-gal mmc-models" }, [
      el("div", { class: "mmc-modal-head" }, [
        el("button", { class: "mmc-tab", "aria-selected": true, text: title }),
        el("button", { class: "mmc-close", text: "✕", onclick: () => close() }),
      ]),
      pane.mount(),
    ]);
    const overlay = el("div", {
      class: "mmc-overlay",
      onpointerdown: (event) => { if (event.target === overlay) close(); },
    }, [modal]);
    unmount = mountOverlay(overlay, () => close());
    setTimeout(() => pane.focus(), 30);
  });
}

/**
 * A weights field's file popover: the filenames as before, each with the name
 * its sidecar gives it on a second line (and searchable by it), a details mark
 * that opens the file's sheet with a button to use it, and a way into the
 * whole folder as cards.
 *
 * The second lines come from the folder listing, which may not be here on the
 * first press of the session. The popover opens at once either way; when the
 * listing lands while it is still up and nothing has been typed into it, it is
 * drawn again with the lines in — a list that grows its second lines is better
 * than a press that does nothing for a second.
 *
 * @param {HTMLElement} anchor
 * @param {object} options
 * @param {string} options.kind      the field's model folder
 * @param {string} options.title     the field's label
 * @param {string[]} options.options the filenames, plus any "none" row first
 * @param {string} options.value     what the popover marks as chosen
 * @param {string} [options.none]    the "none" row's text, which has no sheet
 * @param {(picked: string) => void} options.onPick
 */
export function openWeightChoice(anchor, { kind, title, options, value, none = null, onPick }) {
  // A field whose folder is not known yet (the listing has not answered) is
  // still a list of names: pickable, just without what the folder would add.
  if (!kind) return openChoicePopover(anchor, { title, options, value, onPick, find: true });
  const open = () => {
    const known = weightsKnown(kind);
    return openChoicePopover(anchor, {
      title, options, value, onPick, find: true,
      sub: (option) => weightSubline(known.get(option)),
      hasInfo: (option) => option !== none,
      info: (option) => openLoraDetail(known.get(option) ?? { name: option, base: stemOf(option) }, null, {
        kind, use: { label: t("Use as {field}", { field: title }), onUse: () => onPick(option) },
      }),
      extra: (close) => el("div", { class: "mmc-twopass" }, [
        el("button", {
          class: "mmc-opt",
          onclick: () => {
            close();
            openWeightsBrowser({
              kind, title, current: value === none ? "" : value,
              onPick: (name) => onPick(name),
            });
          },
        }, [el("span", { class: "mmc-opt-label", text: t("Browse with previews…") })]),
      ]),
    });
  };
  if (weightsKnown(kind).size) return open();
  let handle = open();
  listWeights({ kind }).then(() => {
    if (!handle.open() || handle.query()) return;
    handle.close();
    handle = open();
  }).catch(() => {});
  return handle;
}
