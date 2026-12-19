// The Library tab of the preset window: a rail of categories, the cards of one
// of them, what is on the shot, and an entry's own page.
//
// `PresetLibrary` (`presetlib.js`) owns the window and the elements; while this
// tab is up the window is laid out as rail, cards and shot (`.mmc-lib-open`),
// and this class fills the rail, the bar, the right-hand side and every card.
// The rows of Style are still the window's: the atlas is nine hundred looks
// with media shelves, batches and frames to cast, and an atlas look opens in
// the window's own inspector. Its cards are drawn here, like all the others.
//
// **Attach puts an entry on the shot, and pressed again takes it off.** So does
// its picture. The window stays open, since an outfit, a light and a place are
// picked together. The words of a card open the entry. What is on the shot is
// read off its text (`library.worn`), so the list on the right says what is
// there however it got there. A change of it lights the cards in place
// (`syncs`): the grid is never rebuilt for it, which on Style would throw away
// the scroll.
//
// An entry of one's own saves itself as it is edited, as a cast member's sheet
// does; Save waits for that and goes back to the cards. A new one is a draft
// until it has a title and words, because the server draws a picture of it the
// moment it exists.
//
// **Personas are in the rail too**, under the categories, though one is not an
// entry: it is somebody Stagehand works as. While Personas is picked,
// `PersonaShelf` (`personatab.js`) fills the bar, the cards, the right-hand
// side and the page in this class's place.

import { api } from "../../../scripts/api.js";
import { el, icon } from "./dom.js";
import { t } from "./i18n.js";
import { styleLeadOf } from "./presets.js";
import { FAMILY_LABEL, PRESTAGE_ARCH_LABEL } from "./state.js";
import { EVENT, STYLE, familyInUse, loadLibrary, previewFamilies, previewUrl, search, withEntry, without, worn, writeLibrary } from "./library.js";
import { PERSONA } from "./personas.js";
import { PersonaShelf } from "./personatab.js";

const ALL = "all", PINNED = "fav";
/** The most tags the strip offers; the search reads them all. */
const MOST_TAGS = 16;
/** The presets whose picture is of the thing alone, so that it can be handed
 *  to a model as a reference without a stranger in it. */
const ALONE = { object: "object", clothing: "object", plate: "scene" };

/** What a category's previews show, said beside its name. */
const SHOWN = {
  clothing: "Ghost mannequin on white", figure: "Reference figure on white", head: "Head and shoulders on white",
  camera: "Reference figure, framed, on white", lighting: "Reference figure on mid-grey", plate: "Empty place, no people",
  object: "Object on white", scene: "One reference scene, drawn each way",
};

/** The ones drawn on white: shown whole, on white. The others fill the plate. */
const ON_WHITE = new Set(["clothing", "figure", "head", "camera", "object"]);

export const ORIGIN_LABEL = { builtin: "Built-in", user: "Mine", stagehand: "Stagehand" };

export class LibraryTab {
  /** `handleOf(title)` names the cast member a reference arrives as. */
  constructor(host, { handleOf }) {
    this.host = host;
    this.handleOf = handleOf;
    this.data = null;
    this.failed = "";
    this.category = STYLE;
    this.subject = "";
    this.opened = null;      // the id of the entry whose page is up
    this.draft = null;       // an entry not saved yet
    this.form = null;        // a category being made, or changed
    this.armed = "";
    this.families = null;
    this.saving = null;      // the last write of an entry, for Save to wait for
    this.page = null;        // the parts of the open page a save changes
    this.syncs = [];         // one per card: light it, or not
    this.rail = el("nav", { class: "mmc-lib-rail", "aria-label": t("Categories") });
    this.head = el("label", { class: "mmc-lib-model" });
    this.sheet = el("section", { class: "mmc-lib-page" });
    this.hear = ({ detail }) => this.heard(detail);
    this.people = new PersonaShelf(this);
  }

  /** Whether Personas is picked in the rail, and `PersonaShelf` draws. */
  get onPeople() { return this.category === PERSONA; }

  /** Whether this class draws the window just now. */
  get active() { return this.host.scope === STYLE && this.category !== STYLE; }
  /** Whether an entry's page stands where the cards are. */
  get editing() { return this.host.scope === STYLE && (this.onPeople ? this.people.editing : Boolean(this.draft ?? this.entry(this.opened))); }

  get entries() { return this.data?.entries ?? []; }
  get kinds() { return this.data?.categories ?? []; }
  kindOf(id) { return this.kinds.find((kind) => kind.id === id) ?? null; }
  get kind() { return this.kindOf(this.category); }
  entry(id) { return this.entries.find((item) => item.id === id) ?? null; }
  nameOf(kind) { return kind.origin === "builtin" ? t(kind.label) : kind.label; }

  // ---- coming and going ----------------------------------------------------------

  async open() {
    this.redrawStrips();
    if (!this.listening) { api.addEventListener(EVENT, this.hear); this.listening = true; }
    if (!this.families) {
      previewFamilies().then((found) => { this.families = found.families; this.quickest = found.quickest; this.renderHead(); },
        (problem) => this.host.say(problem.message));
    }
    await this.load();
  }

  close() {
    if (this.listening) api.removeEventListener(EVENT, this.hear);
    this.listening = false;
  }

  /** Read the library again. `quiet` leaves the bar and the open page or form
   *  standing, a page with its name and picture brought up to date: a save or a
   *  landed preview must not take the field being typed in, or the button being
   *  pressed, from under anybody. */
  async load({ quiet = false } = {}) {
    try {
      this.data = await loadLibrary();
      this.failed = "";
    } catch (error) {
      this.failed = error.message;
      this.host.say(t("Could not read the library — {error}", { error: error.message }));
    }
    if (!quiet) await this.people.load();
    if (this.host.scope !== STYLE) return;
    this.host.ownStyles();
    if (!quiet) { this.redraw(); return; }
    this.redrawStrips();
    this.host.renderShelves();
    this.host.renderGrid();
    if (this.editing) this.refreshPage(); else if (!this.form) this.host.renderInspector();
  }

  /** A preview landed, or could not be drawn. */
  heard(detail) {
    if (this.entry(detail?.id)) this.load({ quiet: true });
  }

  redraw() {
    this.redrawStrips();
    this.host.renderBar();
    this.host.renderShelves();
    this.host.renderGrid();
    this.host.renderInspector();
  }

  async do(work) {
    try {
      const out = await work();
      this.host.say(null);
      return out;
    } catch (error) {
      this.host.say(error.message);
      return null;
    }
  }

  // ---- the rail and the head -----------------------------------------------------

  redrawStrips() {
    const shown = this.host.scope === STYLE;
    this.host.modal.classList.toggle("mmc-lib-open", shown);
    this.host.modal.classList.toggle("mmc-lib-editing", this.editing);
    this.renderHead();
    if (!shown) return;
    const kinds = this.kinds.length ? this.kinds : [{ id: STYLE, label: "Style", origin: "builtin" }];
    const held = new Map();
    for (const item of this.entries) held.set(item.category, (held.get(item.category) ?? 0) + 1);
    held.set(STYLE, Math.max(held.get(STYLE) ?? 0, this.host.styles.length));
    const origin = (key) => el("span", { class: "mmc-lib-origin" }, [this.marker(key), el("span", { text: t(ORIGIN_LABEL[key]) })]);
    this.rail.replaceChildren(
      el("div", { class: "mmc-lib-eyebrow", text: t("Categories") }),
      el("div", { class: "mmc-lib-cats", role: "tablist", "aria-orientation": "vertical", "aria-label": t("Categories") },
        kinds.map((kind) => el("button", {
          class: "mmc-lib-cat", role: "tab", "data-category": kind.id, "aria-selected": kind.id === this.category, title: kind.description ?? "",
          onclick: () => this.go(kind.id),
        }, [el("span", { class: "mmc-lib-cat-name" }, [el("span", { text: this.nameOf(kind) }),
              ...(kind.origin !== "builtin" ? [this.marker(kind.origin)] : [])]),
            el("span", { class: "mmc-lib-count", text: String(held.get(kind.id) ?? 0) })]))),
      el("button", { class: "mmc-lib-newcat", text: t("+ New category"), disabled: !this.data, onclick: () => {
        this.leave();
        this.host.selected = null;
        this.form = { label: "", description: "", preview_preset: "object", preview_hint: "", attach_mode: "multi" };
        this.host.renderInspector();
      } }),
      el("div", { class: "mmc-lib-rule" }),
      el("div", { class: "mmc-lib-eyebrow", text: t("Stagehand") }),
      el("div", { class: "mmc-lib-cats" }, [el("button", { class: "mmc-lib-cat", "data-category": PERSONA, "aria-selected": this.onPeople,
        title: t("Who Stagehand works as: a way of working, a kit and a taste of their own"), onclick: () => this.go(PERSONA) },
      [el("span", { class: "mmc-lib-cat-name" }, [el("span", { text: t("Personas") })]), el("span", { class: "mmc-lib-count", text: String(this.people.count) })])]),
      el("div", { class: "mmc-lib-rule" }),
      el("div", { class: "mmc-lib-eyebrow", text: t("Origin") }),
      el("div", { class: "mmc-lib-origins" }, ["builtin", "user", "stagehand"].map(origin)),
      ...(this.data ? [el("div", { class: "mmc-lib-rule" }),
        el("div", { class: "mmc-lib-railfield" }, [this.field(t("When Stagehand writes a new entry"),
          this.choice(this.data.settings.save, [["auto", t("Save it")], ["ask", t("Ask me first")], ["never", t("Never save")]], (save) => this.set({ save })))])] : []),
    );
  }

  /** The image family in use, which draws the previews until another is picked. */
  get now() { return familyInUse(this.host.target); }

  /** A write that may draw a preview, from this window's own node. */
  put(door, body) { return writeLibrary(door, { ...body, now: this.now || undefined }); }

  /** Which model draws the previews, by name, in the window's head. The first
   *  choice goes along with the pre-stage; any other one stays picked. */
  renderHead() {
    const shown = this.host.scope === STYLE && this.data;
    this.head.style.display = shown ? "" : "none";
    if (!shown) return;
    const picked = this.data.settings.family, families = this.families ?? [];
    const used = families.find((family) => family.id === this.now && family.ready);
    const first = used ?? families.find((family) => family.id === this.quickest);
    const rest = families.filter((family) => family !== first || family.id === picked);
    this.head.replaceChildren(el("span", { text: t("Preview model") }),
      this.choice(picked, [
        ["", used ? t("{model} · as on the pre-stage", { model: t(used.label) }) : first ? t("{model} · the quickest here", { model: t(first.label) })
          : this.families ? t("No image model is set up") : t("Reading…")],
        ...rest.map((family) => [family.id, family.ready ? t(family.label) : t("{model} · not set up", { model: t(family.label) }), !family.ready]),
        ...(picked && !families.some((family) => family.id === picked) ? [[picked, picked]] : [])],
      (family) => this.set({ family })));
  }

  set(change) {
    return this.do(async () => { this.data.settings = (await writeLibrary("settings", change)).settings; });
  }

  /** The bar over the cards: the category, what its previews show, the search
   *  (the window's own), whose body, and a new entry. */
  renderBar() {
    if (this.onPeople) return this.people.bar();
    const { kind } = this;
    const made = kind && kind.origin !== "builtin" ? kind : null;
    const shown = kind && t(kind.id === STYLE ? "A rendering look, one at a time" : SHOWN[kind.preview_preset] ?? "");
    const hint = !made ? shown : t(made.origin === "stagehand" ? "Category by Stagehand · {shows}" : "Your category · {shows}", { shows: shown });
    return [
      el("h2", { class: "mmc-lib-title", text: kind ? this.nameOf(kind) : t("Library") }),
      ...(made ? [el("button", { class: "mmc-lib-edit", title: t("Edit this category"), "aria-label": t("Edit this category"),
        onclick: () => { this.leave(); this.host.selected = null; this.form = { ...made }; this.host.renderInspector(); } }, [icon("edit", 14)])] : []),
      el("span", { class: "mmc-lib-hint", text: hint ?? "" }),
      this.host.search,
      ...(kind?.subject ? [this.segments(t("Preview figure"), this.subject || "any", (key) => {
        this.subject = key === "any" ? "" : key;
        this.host.renderBar();
        this.host.renderGrid();
      })] : []),
      ...(this.data ? [el("button", { class: "mmc-lib-btn", "data-act": "new", text: t("+ New entry"), onclick: () => this.newEntry() })] : []),
    ];
  }

  /** Female, Male, Any: one of them lit. */
  segments(label, value, pick) {
    return el("div", { class: "mmc-lib-seg", role: "group", "aria-label": label },
      [["female", t("Female")], ["male", t("Male")], ["any", t("Any")]].map(([key, words]) => el("button", {
        "aria-pressed": key === value, "data-subject": key, text: words, onclick: () => pick(key) })));
  }

  go(id) {
    this.leave();
    this.category = id;
    this.subject = "";
    this.host.shelf = ALL;
    this.host.selected = null;
    this.host.body = null;
    this.redraw();
  }

  leave() {
    this.opened = null;
    this.draft = null;
    this.form = null;
    this.armed = "";
    this.page = null;
    this.people.leave();
    this.host.modal?.classList.remove("mmc-lib-editing");
  }

  // ---- what is on the shot -------------------------------------------------------

  /** A look of the atlas as an entry, or the person's own one behind its row. */
  asItem(row) {
    return row.own ?? { id: row.id, category: STYLE, title: row.name, prompt: row.data?.style?.text ?? row.name, origin: "builtin",
      pinned: row.starred === true, atlas: row };
  }

  /** What is on the shot, whichever category is up. */
  wornNow() {
    const words = this.host.target?.words?.();
    if (!words) return [];
    const lead = styleLeadOf(words.style);
    const look = lead && this.host.styles.map((row) => this.asItem(row)).find((item) =>
      item.prompt.trim().replace(/[,.;:\s]+$/, "").toLowerCase() === lead);
    return [...(look ? [look] : []), ...worn(words.words, this.entries.filter((item) => item.category !== STYLE))];
  }

  /** The right-hand side with nothing open: the shot, and what is on it. */
  shotPanel() {
    const { target } = this.host;
    if (!target) return [el("p", { class: "mmc-preset-insp-hint", text: t("Open the library from a node to add entries to a shot.") })];
    const on = this.wornNow();
    const model = FAMILY_LABEL[target.family?.()] ?? PRESTAGE_ARCH_LABEL[target.arch?.()];
    const words = target.words?.() ?? { style: "", words: "" };
    const said = [...new Set([words.style, words.words])].map((text) => text.trim()).filter(Boolean).join("\n\n");
    return [
      el("div", { class: "mmc-lib-eyebrow", text: t("Attaching to") }),
      el("div", { class: "mmc-lib-shot" }, [el("b", { text: target.label }), ...(model ? [el("span", { text: t(model) })] : [])]),
      el("div", { class: "mmc-lib-eyebrow", text: t("Attached from the library") }),
      on.length ? el("div", { class: "mmc-lib-worn" }, on.map((item) => el("div", { class: "mmc-lib-worn-row", "data-worn": item.id }, [
        el("span", { class: "mmc-lib-worn-kind", text: this.nameOf(this.kindOf(item.category) ?? { label: item.category }) }),
        el("button", { class: "mmc-lib-worn-name", text: item.title, title: item.prompt, onclick: () => this.show(item) }),
        el("button", { class: "mmc-lib-worn-x", text: "×", "aria-label": t("Take {what} off", { what: item.title }), onclick: () => this.takeOff(item) }),
      ]))) : el("p", { class: "mmc-preset-insp-hint", text: t("Nothing yet. Attach on a card puts its words in the prompt.") }),
      ...(said ? [el("div", { class: "mmc-lib-eyebrow", text: t("The prompt now") }), el("div", { class: "mmc-lib-said", text: said })] : []),
      el("p", { class: "mmc-preset-insp-hint", text: t("What you attach is ordinary text in the prompt. Change its words there and it comes loose from the library; the entry stays as it is.") }),
    ];
  }

  /** Go to an entry, without putting it on or off. */
  show(item) {
    if (item.category !== this.category) this.go(item.category);
    this.leave();
    if (item.atlas) { this.host.select(item.atlas); return; }
    this.host.selected = null;
    this.opened = item.id;
    this.renderInspector();
  }

  /** Back from a page, a form or a look to the cards and the shot. */
  back() {
    this.leave();
    this.host.selected = null;
    this.host.body = null;
    this.host.markSelected();
    this.host.renderInspector();
  }

  marker(origin) {
    return el("i", { class: "mmc-lib-mark", "data-origin": origin, title: t(ORIGIN_LABEL[origin] ?? origin) });
  }

  // ---- shelves and grid ----------------------------------------------------------

  /** The strip under the bar: all, pinned, the tags, and the previews there are none of yet. */
  shelves() {
    if (this.onPeople) return [];
    const tags = new Map();
    for (const item of this.entries) {
      if (item.category === this.category) for (const tag of item.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    const named = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MOST_TAGS).map(([tag]) => [`tag:${tag}`, tag]);
    if (![ALL, PINNED, ...named.map(([key]) => key)].includes(this.host.shelf)) this.host.shelf = ALL;
    const shelf = ([key, label]) => el("button", { class: "mmc-shelf", "data-shelf": key, "aria-pressed": key === this.host.shelf, text: label,
      onclick: () => { this.host.shelf = key; this.host.renderShelves(); this.renderGrid(); } });
    const bare = this.entries.filter((item) => item.category === this.category && !item.preview && item.render?.state !== "rendering");
    return [...[[ALL, t("All")], [PINNED, t("★ Starred")]].map(shelf),
      ...named.map(shelf),
      ...(bare.length ? [el("button", { class: "mmc-lib-missing", onclick: () => this.draw(bare.map((item) => item.id)) },
        [icon("image", 13), el("span", { text: t(bare.length === 1 ? "Draw {n} missing preview" : "Draw {n} missing previews", { n: bare.length }) })])] : [])];
  }

  visible() {
    const { shelf, query } = this.host;
    // Ranked only for a search. Browsing keeps the library's own order, so that
    // a card does not move from under the pointer for having been used.
    const found = new Map(search(this.entries, query, { category: this.category, subject: this.subject }).map(({ row }, at) => [row, at]));
    const rows = this.entries.filter((item) => found.has(item));
    return (query.trim() ? rows.sort((a, b) => found.get(a) - found.get(b)) : rows)
      .filter((item) => (shelf === PINNED ? item.pinned : shelf.startsWith("tag:") ? item.tags?.includes(shelf.slice(4)) : true))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }

  renderGrid() {
    this.syncs = [];
    if (this.onPeople) { this.people.renderGrid(); return; }
    const rows = this.data ? this.visible() : [];
    const on = new Set(this.wornNow().map((item) => item.id));
    const { grid } = this.host;
    if (rows.length) { grid.replaceChildren(...rows.map((item) => this.card(item, on.has(item.id)))); return; }
    grid.replaceChildren(el("div", { class: "mmc-preset-empty", text: this.failed ? t("The library could not be read.")
      : !this.data ? t("Reading…")
      : this.host.query ? t("Nothing here matches “{query}”.", { query: this.host.query })
      : t("Nothing here yet. Make an entry with New entry, or ask Stagehand for one.") }));
  }

  /** A row of the window's style list, drawn like any other entry. */
  styleCard(row) {
    const item = this.asItem(row);
    return this.card(item, this.wornNow().some((one) => one.id === item.id), row);
  }

  /** Its picture and Attach put it on or take it off; its words open it. */
  card(item, on, row = null) {
    const { target } = this.host;
    const attach = target ? el("button", { class: "mmc-lib-attach", onclick: () => this.toggle(item) }) : null;
    const plate = el("button", { class: "mmc-lib-plate", "data-entry": item.id, "aria-selected": this.host.selected?.id === item.id, title: item.title,
      onclick: () => (target ? this.toggle(item) : this.show(item)) }, [this.picture(item, row), this.marker(item.origin)]);
    const sync = (lit) => {
      plate.setAttribute("aria-pressed", String(lit));
      if (!attach) return;
      attach.setAttribute("aria-pressed", String(lit));
      attach.textContent = lit ? t("Attached ✓") : t("Attach");
    };
    sync(on);
    this.syncs.push({ id: item.id, sync });
    return el("article", { class: "mmc-lib-card" }, [
      plate,
      el("button", { class: "mmc-preset-star", "aria-pressed": item.pinned === true, title: item.pinned ? t("Remove from Starred") : t("Add to Starred"),
        onclick: () => (row ? this.host.toggleStar(row) : this.pin(item)) }, [icon("star", 14)]),
      el("button", { class: "mmc-lib-words", title: t("Open {what}", { what: item.title }), onclick: () => this.show(item) }, [
        el("b", { text: item.title }), el("span", { text: item.prompt }),
      ]),
      ...(target ? [el("div", { class: "mmc-lib-acts-row" }, [attach, ...this.refDoor(item, "mmc-lib-ref", t("As ref"))])] : []),
    ]);
  }

  /** The button that casts its picture, where there is one to cast: of a thing
   *  or a place alone, or a frame of an atlas look, and onto a whole piece.
   *  A pose's picture has a stranger in it. */
  refDoor(item, style, label) {
    const { target } = this.host;
    if (item.atlas) {
      return target?.scope === "piece" && item.atlas.stills?.length ? [el("button", { class: style, text: label,
        title: t("Cast this look's frame, in place of the look on the film now."), onclick: () => this.host.castStill(item.atlas, 0) })] : [];
    }
    const takes = ALONE[this.kindOf(item.category)?.preview_preset];
    if (!target || !takes || target.scope === "shot") return [];
    return [el("button", { class: style, disabled: !item.preview, text: label,
      title: item.preview ? t("Cast the preview as a reference picture and name it in the prompt, in place of the words.") : t("It has no preview yet."),
      onclick: () => this.asReference(item, takes) })];
  }

  /** An entry's picture, or what there is instead of one. */
  picture(item, row = null) {
    const url = row ? row.thumbs?.[0] : previewUrl(item);
    const state = item.render?.state;
    const kind = this.kindOf(item.category);
    return el("div", { class: "mmc-lib-hero", "data-empty": url ? null : "", "data-white": url && ON_WHITE.has(kind?.preview_preset) ? "" : null,
      style: { "--mmc-lib-ratio": (kind?.aspect ?? "1:1").replace(":", " / ") } }, [
      ...(url ? [el("img", { src: url, alt: "", loading: "lazy", onerror: (event) => event.target.remove() })]
        : state ? [] : [el("span", { class: "mmc-lib-none", text: t("No preview yet") })]),
      ...(state ? [el("em", { class: "mmc-lib-state", "data-state": state, title: item.render.error ?? "",
        text: state === "rendering" ? t("Rendering…") : t("Preview failed") })] : []),
    ]);
  }

  // ---- on and off the shot -------------------------------------------------------

  toggle(item) {
    if (this.wornNow().some((one) => one.id === item.id)) this.takeOff(item); else this.putOn(item);
  }

  /** Change the shot's words, and draw what that changed. */
  write(change, section = "words", body = { words: change }) {
    try {
      this.host.target.apply(body, [section], STYLE);
      this.host.say(null);
      return true;
    } catch (error) {
      this.host.say(t("Could not apply it — {error}", { error: error.message }));
      return false;
    } finally {
      this.after();
    }
  }

  after() {
    const on = new Set(this.wornNow().map((item) => item.id));
    for (const { id, sync } of this.syncs) sync(on.has(id));
    if (this.page?.attach) this.page.attach(on);
    if (!this.editing) this.host.renderInspector();
  }

  putOn(item) {
    const done = item.category === STYLE ? this.write(null, "style", { style: { text: item.prompt } })
      : this.write((text) => withEntry(text, item, this.kindOf(item.category), this.entries));
    if (done) writeLibrary("mark", { id: item.id, used: true }).catch(() => {});
  }

  takeOff(item) {
    if (item.category === STYLE) this.write(null, "style", { style: { text: "" } });
    else this.write((text) => without(text, item));
  }

  /** Its picture instead of its words: cast as a thing or a place, whose
   *  description the words become, and named in the text. */
  async asReference(item, takes) {
    const file = await this.do(() => writeLibrary("reference", { id: item.id }));
    if (!file) return;
    const cast = { handle: this.handleOf(item.title), takes, description: item.prompt,
      files: [{ slot: "from", filename: file.filename, kind: "image", ref_size: "max" }] };
    const words = (text, member) => {
      const rest = without(text, item).trim();
      const line = `${item.label}: @${member?.handle ?? cast.handle}.`;
      return rest ? `${rest}${/[.!?:;,…"”]$/.test(rest) ? "" : "."} ${line}` : line;
    };
    try {
      this.host.target.apply({ cast, words }, ["cast", "words"], "cast");
      this.host.say(null);
    } catch (error) {
      this.host.say(t("Could not apply it — {error}", { error: error.message }));
    }
    this.after();
  }

  async pin(item) {
    if (!await this.do(() => writeLibrary("mark", { id: item.id, pinned: !item.pinned }))) return;
    item.pinned = !item.pinned;
    this.host.renderGrid();
  }

  // ---- the inspector -------------------------------------------------------------

  /** An entry's page over the cards, or the right-hand side beside them. */
  renderInspector() {
    if (this.onPeople) { this.people.renderInspector(); return; }
    const held = this.draft ?? this.entry(this.opened);
    this.host.modal.classList.toggle("mmc-lib-editing", Boolean(held));
    if (held) { this.sheet.replaceChildren(...this.entryPage(held)); return; }
    this.page = null;
    this.sheet.replaceChildren();
    this.host.inspector.replaceChildren(...(this.form ? this.categoryForm() : this.shotPanel()));
  }

  field(label, node, note = "") {
    return el("label", { class: "mmc-lib-field" }, [el("span", { text: label }), node, ...(note ? [el("small", { text: note })] : [])]);
  }

  typed(tag, value, change, props = {}) {
    const node = el(tag, { class: "mmc-lib-input", ...props, onkeydown: (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && tag === "input") event.target.blur();
    }, onchange: (event) => change(event.target.value) });
    node.value = value ?? "";
    return node;
  }

  choice(value, options, change, props = {}) {
    const node = el("select", { class: "mmc-lib-input", ...props, onchange: (event) => change(event.target.value) },
      options.map(([key, label, off = false]) => el("option", { value: key, text: label, disabled: off })));
    node.value = value;
    return node;
  }

  /** One entry's page: its picture and how that was drawn, and beside it the
   *  fields of one's own, or a read-back of one that ships. */
  entryPage(item) {
    const draft = item === this.draft, own = draft || item.origin !== "builtin";
    const kind = this.kindOf(item.category);
    const { target } = this.host;
    const set = (key) => (value) => {
      if (draft) { item[key] = value; return true; }
      return this.save(item, { [key]: value });
    };
    const now = () => (draft ? item : this.entry(item.id) ?? item);
    this.page = {};
    const title = el("h2", { class: "mmc-lib-title", text: item.title || t("New entry") });
    const left = el("div", { class: "mmc-lib-page-left" });
    this.page.refresh = () => {
      title.textContent = now().title || t("New entry");
      left.replaceChildren(...this.pagePicture(now(), draft));
    };
    this.page.refresh();

    const doors = [];
    if (!draft) {
      if (target) {
        const attach = el("button", { class: "mmc-lib-btn", "data-act": "attach", onclick: () => this.toggle(now()) });
        this.page.attach = (on) => {
          const lit = on.has(item.id);
          attach.setAttribute("aria-pressed", String(lit));
          attach.textContent = lit ? t("Attached ✓") : t("Attach to {label}", { label: target.label });
        };
        this.page.attach(new Set(this.wornNow().map((one) => one.id)));
        doors.push(attach);
      }
      doors.push(el("button", { class: "mmc-lib-btn", "data-act": "duplicate", text: own ? t("Duplicate") : t("Duplicate to edit"), onclick: () => this.duplicate(now()) }));
      if (own) doors.push(this.arm(`entry:${item.id}`, t("Delete"), () => this.remove(item)));
    }
    if (own) {
      doors.push(el("button", { class: "mmc-lib-btn primary", "data-act": "save", text: draft ? t("Add to the library") : t("Save"), onclick: async () => {
        if (draft) { this.add(item); return; }
        // The field just left is being saved: a refusal keeps the page up.
        if (await (this.saving ?? true)) this.back();
      } }));
    }

    const made = item.created ? t("{origin} · {date}", { origin: t(ORIGIN_LABEL[item.origin] ?? item.origin), date: new Date(item.created).toLocaleDateString() })
      : t(ORIGIN_LABEL[item.origin] ?? item.origin);
    return [
      el("header", { class: "mmc-lib-page-head" }, [
        el("button", { class: "mmc-lib-crumb", "data-act": "back", title: t("Back to the cards"), onclick: () => this.back() },
          [icon("chevron", 13), el("span", { text: `${t("Library")} / ${kind ? this.nameOf(kind) : item.category} /` })]),
        title,
        ...(draft ? [] : [el("span", { class: "mmc-lib-badge", "data-origin": item.origin }, [this.marker(item.origin), el("span", { text: made })])]),
        el("span", { class: "mmc-lib-gap" }),
        ...doors,
      ]),
      el("div", { class: "mmc-lib-page-body" }, [left, el("div", { class: "mmc-lib-page-right" }, [
        ...(own ? [
          this.field(t("Title"), this.typed("input", item.title, set("title"), { maxlength: "80", "data-field": "title" })),
          this.field(t("Prompt · natural language, for any model"), this.typed("textarea", item.prompt, set("prompt"), { rows: "7", maxlength: "2000", "data-field": "prompt",
            placeholder: t("Plain sentences that stand on their own.") }),
            item.category === STYLE ? "" : t("No style words, no weights, no tag syntax. Looks go in Style.")),
        ] : [this.field(t("Prompt · natural language, for any model"), el("p", { class: "mmc-lib-prompt", text: item.prompt }))]),
        el("div", { class: "mmc-lib-pair" }, [
          ...(kind?.subject && own ? [this.subjectField(now, set("subject"))] : []),
          ...(draft ? [] : [this.pinField(now)]),
        ]),
        this.tagsField(now, own ? set("tags") : null),
      ])]),
    ];
  }

  /** The left of a page: the picture, its two doors and how it was drawn. */
  pagePicture(item, draft) {
    const kind = this.kindOf(item.category), made = item.preview;
    const facts = draft ? [] : [
      ...(made ? [[t("Preview model"), made.label ?? made.family], [t("Template"), `${kind?.preview_preset ?? item.category} / v${made.template}`],
        [t("Seed"), t("{seed} (fixed)", { seed: made.seed })]] : []),
      [t("Attached"), t(item.uses === 1 ? "{n} time" : "{n} times", { n: item.uses ?? 0 })],
    ];
    return [
      el("div", { class: "mmc-lib-frame" }, [this.picture(item),
        ...(SHOWN[kind?.preview_preset] ? [el("span", { class: "mmc-lib-caption", text: t(SHOWN[kind.preview_preset]) })] : [])]),
      ...(draft ? [el("p", { class: "mmc-preset-insp-hint", text: t("The preview is drawn when you add the entry.") })] : [el("div", { class: "mmc-lib-page-acts" }, [
        el("button", { class: "mmc-lib-btn", "data-act": "draw", disabled: item.render?.state === "rendering", text: made ? t("Draw again") : t("Draw the preview"), onclick: () => this.draw([item.id]) }),
        ...this.refDoor(item, "mmc-lib-btn", t("Use as reference")),
      ])]),
      ...(item.render?.state === "failed" ? [el("p", { class: "mmc-lib-why", text: t("The preview could not be drawn: {error}", { error: item.render.error }) })] : []),
      el("dl", { class: "mmc-lib-facts" }, facts.flatMap(([name, value]) => [el("dt", { text: name }), el("dd", { text: value })])),
    ];
  }

  /** After a save or a landed preview: the name and the picture, and nothing
   *  that is being typed in or pressed. */
  refreshPage() { this.page?.refresh?.(); }

  subjectField(now, set) {
    const box = el("div", { class: "mmc-lib-field" });
    const draw = () => box.replaceChildren(el("span", { text: t("Subject") }),
      this.segments(t("Subject"), now().subject ?? "any", async (key) => { if (await set(key)) draw(); }));
    draw();
    return box;
  }

  pinField(now) {
    const box = el("div", { class: "mmc-lib-field" });
    const draw = () => {
      const lit = now().pinned === true;
      box.replaceChildren(el("span", { text: t("Starred") }), el("button", { class: "mmc-lib-pin", "aria-pressed": lit,
        text: lit ? t("★ Starred") : t("☆ Star it"), onclick: async () => { await this.pin(now()); draw(); } }));
    };
    draw();
    return box;
  }

  /** The tags as chips: × takes one off, and the last one is typed into. */
  tagsField(now, set) {
    const box = el("div", { class: "mmc-lib-field" });
    const change = async (tags, again = false) => {
      if (await set(tags) === false) return;
      draw();
      if (again) box.querySelector?.("input")?.focus?.();
    };
    const draw = () => {
      const tags = now().tags ?? [];
      box.replaceChildren(el("span", { text: t("Tags") }), el("div", { class: "mmc-lib-tags" }, [
        ...tags.map((tag) => el("span", { class: "mmc-lib-tag" }, [el("span", { text: tag }),
          ...(set ? [el("button", { text: "×", "aria-label": t("Take {what} off", { what: tag }), onclick: () => change(tags.filter((one) => one !== tag)) })] : [])])),
        ...(set ? [el("input", { class: "mmc-lib-tag new", placeholder: t("+ tag"), "aria-label": t("Add a tag"), onkeydown: (event) => {
          event.stopPropagation();
          if (event.key === "Enter") { event.preventDefault(); this.entered = true; event.target.blur(); }
        }, onchange: (event) => {
          const added = event.target.value.split(",").map((tag) => tag.trim().toLowerCase()).filter((tag) => tag && !tags.includes(tag));
          const again = this.entered === true;
          this.entered = false;
          if (added.length) change([...tags, ...new Set(added)], again); else event.target.value = "";
        } })] : []),
      ]));
    };
    draw();
    return box;
  }

  /** Two presses, as everything that cannot be undone here takes. */
  arm(key, label, act) {
    const button = el("button", { class: "mmc-lib-btn danger", "data-act": "delete", text: label, onclick: () => {
      if (this.armed === key) { act(); return; }
      this.armed = key;
      button.classList.add("armed");
      button.textContent = t("Really delete?");
    } });
    return button;
  }

  categoryForm() {
    const { form } = this;
    const set = (key) => (value) => { form[key] = value; };
    const others = this.kinds.filter((kind) => kind.id !== form.id && kind.id !== STYLE);
    const inside = this.entries.filter((item) => item.category === form.id).length;
    return [
      el("div", { class: "mmc-preset-insp-title", text: form.id ? t("Edit this category") : t("New category") }),
      this.field(t("Name"), this.typed("input", form.label, set("label"), { maxlength: "40", "data-field": "label", placeholder: t("Vehicles") })),
      this.field(t("What belongs in it"), this.typed("textarea", form.description, set("description"), { rows: "3", maxlength: "300" })),
      this.field(t("Its previews show"), this.choice(form.preview_preset, this.data.presets.map((preset) => [preset.id, t(preset.label)]), set("preview_preset"))),
      this.field(t("Framing, in words"), this.typed("input", form.preview_hint, set("preview_hint"), { maxlength: "300", placeholder: t("three-quarter front view") })),
      this.field(t("On one shot"), this.choice(form.attach_mode, [["multi", t("As many as you like")], ["single", t("One at a time")]], set("attach_mode"))),
      el("button", { class: "mmc-preset-apply", text: form.id ? t("Save") : t("Add the category"), onclick: () => this.saveForm() }),
      ...(form.id ? [el("div", { class: "mmc-lib-settings" }, [
        ...(inside ? [this.field(t("If deleted, its entries"), this.choice(form.to ?? others[0]?.id ?? "", [...others.map((kind) => [kind.id, t("go to {category}", { category: this.nameOf(kind) })]),
          ["", t("are deleted too")]], set("to")))] : []),
        this.arm(`category:${form.id}`, t("Delete"), () => this.dropCategory(inside ? form.to ?? others[0]?.id ?? "" : "")),
      ])] : []),
      el("button", { class: "mmc-preset-danger", text: t("Cancel"), onclick: () => this.back() }),
    ];
  }

  // ---- changes -------------------------------------------------------------------

  newEntry() {
    this.leave();
    this.draft = { category: this.category, title: "", prompt: "", tags: [], subject: this.subject || "any", origin: "user" };
    this.host.selected = null;
    this.renderInspector();
    this.sheet.querySelector?.("[data-field=title]")?.focus?.();
  }

  async add(item) {
    const saved = await this.do(() => this.put("entry", { entry: item }));
    if (!saved) return;
    await this.load();
    this.show(saved.entry);
  }

  /** -> whether it was taken. One that was not stays in its field, with the
   *  reason over the page. */
  save(item, change) {
    this.saving = this.do(() => this.put("entry", { id: item.id, entry: change })).then(async (saved) => {
      if (!saved) return false;
      await this.load({ quiet: true });
      return true;
    });
    return this.saving;
  }

  /** A copy to change: of an entry, or of a style of the atlas. */
  async duplicate(item) {
    const taken = new Set(this.entries.filter((other) => other.category === item.category).map((other) => other.title.toLowerCase()));
    const stem = item.title.slice(0, 68);
    let title = t("{title} copy", { title: stem });
    for (let n = 2; taken.has(title.toLowerCase()); n++) title = t("{title} copy {n}", { title: stem, n });
    const saved = await this.do(() => this.put("entry", { entry: { category: item.category, title, prompt: item.prompt, tags: item.tags ?? [], subject: item.subject ?? "any" } }));
    if (!saved) return;
    await this.load();
    this.show(saved.entry);
  }

  async remove(item) {
    if (!await this.do(() => writeLibrary("entry/remove", { id: item.id }))) return;
    this.leave();
    this.host.selected = null;
    await this.load();
  }

  async draw(ids) {
    if (!await this.do(() => this.put("render", { ids }))) return;
    await this.load({ quiet: true });
  }

  async saveForm() {
    const { form } = this;
    const saved = await this.do(() => this.put("category", { ...(form.id ? { id: form.id } : {}), category: form }));
    if (!saved) return;
    this.leave();
    this.category = saved.category.id;
    await this.load();
  }

  async dropCategory(to) {
    const { id } = this.form;
    if (!await this.do(() => this.put("category/remove", { id, ...(to ? { to } : {}) }))) return;
    this.leave();
    this.category = to || this.kinds.find((kind) => kind.id !== STYLE && kind.id !== id).id;
    await this.load();
  }
}
