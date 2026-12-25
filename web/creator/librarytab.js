// The Library tab of the preset window: phrases for a prompt, each with a
// picture, in categories. This class says what the window's own parts show while
// the tab is up: the rows down the left, the line of tags, the cards, the panel
// on the right, and an entry's own page over all of it.
//
// `PresetLibrary` (`presetlib.js`) owns the window, pages the cards and
// remembers the place. Style is one category among the others here, though its
// rows come from somewhere else: the atlas is nine hundred looks the window
// reads, and `asItem` gives them an entry's shape.
//
// **A press on a card shows it; the + on it puts it on the shot.** So does the
// panel's button, and a double press. The window stays open, since an outfit, a
// light and a place are picked together. What is on the shot is read off its
// text (`library.worn`), so the list in the panel says what is there however it
// got there. A change of it lights the cards in place (`syncs`): the grid is
// never rebuilt for it, which on Style would throw away the scroll.
//
// An entry of one's own saves itself as it is edited, as a cast member's sheet
// does; Save waits for that and goes back to the cards. A new one is a draft
// until it has a title and words, because the server draws a picture of it the
// moment it exists.
//
// **Personas are in the list too**, under the categories, though one is not an
// entry: it is somebody Stagehand works as. While Personas is picked,
// `PersonaShelf` (`personatab.js`) fills the cards, the panel and the page in
// this class's place.

import { api } from "../../../scripts/api.js";
import { el, icon } from "./dom.js";
import { t } from "./i18n.js";
import { styleLeadOf } from "./presets.js";
import { EVENT, STYLE, familyInUse, loadLibrary, previewFamilies, previewUrl, search, withEntry, without, worn, writeLibrary } from "./library.js";
import { PERSONA } from "./personas.js";
import { PersonaShelf } from "./personatab.js";

const ALL = "all", PINNED = "fav", MINE = "is:mine", BY_STAGEHAND = "is:stagehand", SHIPPED = "is:shipped";
/** Rows that are a category (`cat:style/2D Animation` is a folder of one), and
 *  the one that makes a category instead of going to one. */
const CATEGORY = "cat:", NEW = "new:category";
/** The shelves that are about who wrote an entry. */
const ORIGIN = { [MINE]: "user", [BY_STAGEHAND]: "stagehand", [SHIPPED]: "builtin" };
const KIND_ICON = { clothing: "bookmark", pose: "grip", expression: "face", camera: "video", lighting: "effect", location: "globe", style: "palette" };
/** The most tags the line offers; the search reads them all. */
const MOST_TAGS = 24;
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

const ratioOf = (aspect) => { const [w, h] = String(aspect ?? "1:1").split(":").map(Number); return w / h || 1; };

export class LibraryTab {
  /** `handleOf(title)` names the cast member a reference arrives as. */
  constructor(host, { handleOf }) {
    this.host = host;
    this.handleOf = handleOf;
    this.data = null;
    this.failed = "";
    this.tag = "";           // the one tag the cards are narrowed to
    this.subject = "";
    this.picked = "";        // the id of the card the panel shows
    this.asking = false;     // whether the preview settings are open
    this.on = new Set();     // what is on the shot, as the cards were last lit
    this.opened = null;      // the id of the entry whose page is up
    this.draft = null;       // an entry not saved yet
    this.form = null;        // a category being made, or changed
    this.armed = "";
    this.families = null;
    this.saving = null;      // the last write of an entry, for Save to wait for
    this.page = null;        // the parts of the open page a save changes
    this.syncs = [];         // one per card: light it, or not
    this.prefs = el("div", { class: "mmc-lib-prefs", hidden: true });
    this.sheet = el("section", { class: "mmc-lib-page" });
    this.hear = ({ detail }) => this.heard(detail);
    this.people = new PersonaShelf(this);
  }

  /** The row a category is on. */
  shelfOf(category) { return category === PERSONA ? PERSONA : CATEGORY + category; }
  /** The category that is open, or "" on a shelf that goes across them. */
  get category() {
    const { scope, shelf } = this.host;
    if (scope !== STYLE) return "";
    return shelf === PERSONA ? PERSONA : shelf.startsWith(CATEGORY) ? shelf.slice(CATEGORY.length).split("/")[0] : "";
  }
  get onPeople() { return this.category === PERSONA; }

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
    if (!this.listening) {
      api.addEventListener(EVENT, this.hear);
      this.host.modal.addEventListener("pointerdown", (event) => {
        if (!this.asking || this.prefs.contains(event.target) || event.target.closest?.("[data-act=prefs]")) return;
        this.asking = false;
        this.renderPrefs();
      });
      this.listening = true;
    }
    this.arrive();
    if (!this.families) {
      previewFamilies().then((found) => { this.families = found.families; this.quickest = found.quickest; this.renderPrefs(); },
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
    if (!quiet) { this.landed(); return; }
    this.redrawStrips();
    this.host.renderGrid();
    if (this.editing) this.refreshPage(); else if (!this.form) this.renderInspector();
  }

  /** The library or the atlas is in: draw it, and go back to where the shelf
   *  was left, unless somebody has scrolled since the window opened. */
  landed() {
    // Opened on a look by its id, which only the atlas has a row for.
    const look = this.opened && !this.entry(this.opened) && this.host.styles.some((row) => row.id === this.opened);
    if (look) { this.picked = this.host.pin = this.opened; this.opened = null; }
    // Not a page that is up: somebody may be typing in it.
    if (this.editing && this.sheet.firstElementChild) { this.redrawStrips(); this.host.renderGrid(); return; }
    this.redraw();
    this.settle();
  }

  /** On a shelf just opened, or on the tab: no tag, and the place it was left. */
  arrive() {
    this.tag = "";
    this.subject = "";
    if (this.data) this.leave();
    this.redraw();
    this.host.returnTo();
    this.settle();
  }

  /** The panel shows the card last picked here, or the first one. */
  settle() {
    const { gridRows, place } = this.host;
    if (this.editing || this.form || !gridRows.length) return;
    const here = (id) => gridRows.some((item) => item.id === id);
    const next = [place.picked[STYLE], this.picked].find(here) ?? gridRows[0].id;
    if (next === this.picked) return;
    this.picked = next;
    this.host.stillIndex = 0;
    this.host.markSelected();
    this.renderInspector();
  }

  /** A preview landed, or could not be drawn. */
  heard(detail) {
    if (this.entry(detail?.id)) this.load({ quiet: true });
  }

  redraw() {
    this.redrawStrips();
    this.host.renderBar();
    this.host.renderGrid();
    this.renderInspector();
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

  // ---- the list on the left ------------------------------------------------------

  /** The rows on the left, the tags and the settings, brought up to date. */
  redrawStrips() {
    this.host.modal.classList.toggle("mmc-lib-editing", this.editing);
    this.host.renderShelves();
    this.renderPrefs();
  }

  /** What the window's sidebar lists: who wrote it, the categories, and Personas. */
  sideShelves() {
    const items = this.items();
    const { shelf } = this.host;
    const count = (key) => items.filter((item) => this.onShelf(item, key)).length;
    const row = (key, label, iconName, more = {}) => ({ key, label, iconName, n: count(key), ...more });
    const folders = [...new Set(items.filter((item) => item.category === STYLE).map((item) => this.folderOf(item)))].sort();
    const kinds = this.kinds.length ? this.kinds : [{ id: STYLE, label: "Style", origin: "builtin" }];
    const shelves = [
      row(ALL, t("All"), "gallery"), row(PINNED, t("Starred"), "star"), row(MINE, t("Yours"), "edit"),
      row(BY_STAGEHAND, t("By Stagehand"), "wand"), row(SHIPPED, t("Built-in"), "weights"),
      { head: t("Categories") },
      ...kinds.map((kind) => row(CATEGORY + kind.id, this.nameOf(kind), KIND_ICON[kind.id] ?? "folder", {
        title: kind.description || undefined,
        ...(kind.id === STYLE ? { kids: folders.map((folder) => row(`${CATEGORY}${STYLE}/${folder}`, folder, "folder")) } : {}),
        ...(kind.origin !== "builtin" ? { act: { label: t("Edit this category"), iconName: "edit", go: () => this.openForm({ ...kind }) } } : {}),
      })),
      ...(this.data ? [{ key: NEW, label: t("New category"), iconName: "plus", n: 0 }] : []),
      { head: t("Stagehand") },
      { key: PERSONA, label: t("Personas"), iconName: "speech", n: this.people.count,
        title: t("Who Stagehand works as: a way of working, a kit and a taste of their own") },
    ];
    // A shelf that is gone is only known to be once everything has been read.
    const known = shelves.flatMap((one) => [one.key, ...(one.kids ?? []).map((kid) => kid.key)]);
    if (this.data && this.host.atlas && !known.includes(shelf)) this.host.shelf = ALL;
    return { folders: [], counts: new Map(), shelves, at: this.host.shelf };
  }

  /** Whether a row does something else than open: the one that makes a category. */
  takes(key) {
    if (key !== NEW) return false;
    this.openForm({ label: "", description: "", preview_preset: "object", preview_hint: "", attach_mode: "multi" });
    return true;
  }

  openForm(form) {
    this.leave();
    this.form = form;
    this.renderInspector();
  }

  /** The image family in use, which draws the previews until another is picked. */
  get now() { return familyInUse(this.host.target); }

  /** A write that may draw a preview, from this window's own node. */
  put(door, body) { return writeLibrary(door, { ...body, now: this.now || undefined }); }

  /** What is set once and then left alone, behind one button: which model draws
   *  the previews and of whom, and what Stagehand may keep. The first model goes
   *  along with the pre-stage; any other one stays picked. */
  renderPrefs() {
    const shown = this.asking && this.host.scope === STYLE && Boolean(this.data) && !this.editing;
    this.prefs.hidden = !shown;
    this.host.bar?.querySelector?.("[data-act=prefs]")?.setAttribute("aria-expanded", String(shown));
    if (!shown) return;
    const picked = this.data.settings.family, families = this.families ?? [];
    const used = families.find((family) => family.id === this.now && family.ready);
    const first = used ?? families.find((family) => family.id === this.quickest);
    const rest = families.filter((family) => family !== first || family.id === picked);
    const bare = this.entries.filter((item) => this.onShelf(item, this.host.shelf) && !item.preview && item.render?.state !== "rendering");
    this.prefs.replaceChildren(
      this.field(t("Preview model"), this.choice(picked, [
        ["", used ? t("{model} · as on the pre-stage", { model: t(used.label) }) : first ? t("{model} · the quickest here", { model: t(first.label) })
          : this.families ? t("No image model is set up") : t("Reading…")],
        ...rest.map((family) => [family.id, family.ready ? t(family.label) : t("{model} · not set up", { model: t(family.label) }), !family.ready]),
        ...(picked && !families.some((family) => family.id === picked) ? [[picked, picked]] : [])],
      (family) => this.set({ family }), { "data-field": "family" })),
      el("div", { class: "mmc-lib-field" }, [el("span", { text: t("Preview figure") }), this.segments(t("Preview figure"), this.subject || "any", (key) => {
        this.subject = key === "any" ? "" : key;
        this.renderPrefs();
        this.host.renderGrid();
        this.settle();
      })]),
      this.field(t("When Stagehand writes a new entry"),
        this.choice(this.data.settings.save, [["auto", t("Save it")], ["ask", t("Ask me first")], ["never", t("Never save")]], (save) => this.set({ save }), { "data-field": "save" })),
      ...(bare.length ? [el("button", { class: "mmc-lib-btn", "data-act": "missing", onclick: () => this.draw(bare.map((item) => item.id)),
        text: t(bare.length === 1 ? "Draw {n} missing preview" : "Draw {n} missing previews", { n: bare.length }) })] : []),
    );
  }

  set(change) {
    return this.do(async () => { this.data.settings = (await writeLibrary("settings", change)).settings; });
  }

  /** The window's verbs on this tab, after its search. */
  actions() {
    if (this.onPeople) return this.people.actions();
    if (!this.data) return [];
    return [
      el("button", { class: "mmc-organize", "data-act": "prefs", "aria-expanded": this.asking, onclick: () => { this.asking = !this.asking; this.renderPrefs(); } },
        [icon("sliders", 14), el("span", { text: t("Preview settings") })]),
      el("button", { class: "mmc-upload", "data-act": "new", text: t("+ New entry"), onclick: () => this.newEntry() }),
    ];
  }

  /** Female, Male, Any: one of them lit. */
  segments(label, value, pick) {
    return el("div", { class: "mmc-lib-seg", role: "group", "aria-label": label },
      [["female", t("Female")], ["male", t("Male")], ["any", t("Any")]].map(([key, words]) => el("button", {
        "aria-pressed": key === value, "data-subject": key, text: words, onclick: () => pick(key) })));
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

  /** Under the card that is picked: the shot, and what is on it. */
  shotPanel() {
    const { target } = this.host;
    if (!target) return [el("p", { class: "mmc-preset-insp-hint", text: t("Open the library from a node to add entries to a shot.") })];
    const worn = this.wornNow();
    return [el("section", { class: "mmc-lib-worn" }, [
      el("div", { class: "mmc-lib-over", text: t("On {label}", { label: target.label }) }),
      ...worn.map((item) => {
        const url = this.urlOf(item);
        return el("div", { class: "mmc-lib-worn-row", "data-worn": item.id }, [
          url ? el("img", { onerror: (event) => event.target.remove(), src: url, alt: "" }) : el("i", {}, [icon(KIND_ICON[item.category] ?? "folder", 15)]),
          el("button", { class: "mmc-lib-worn-name", text: item.title, title: item.prompt, onclick: () => this.pick(item) }),
          el("button", { class: "mmc-lib-worn-x", text: "×", "aria-label": t("Take {what} off", { what: item.title }), onclick: () => this.takeOff(item) }),
        ]);
      }),
      ...(worn.length ? [] : [el("p", { class: "mmc-preset-insp-hint", text: t("Nothing yet. The + on a picture puts its words in the prompt.") })]),
    ])];
  }

  /** Show a card in the panel. */
  pick(item) {
    this.leave();
    this.picked = item.id;
    this.host.stillIndex = 0;
    this.host.place.picked[STYLE] = item.id;
    this.host.say(null);
    this.host.markSelected();
    this.renderInspector();
  }

  /** Open an entry's page; a look of the atlas has none, and is picked. */
  show(item) {
    if (!this.onShelf(item, this.host.shelf)) {
      this.host.shelf = this.shelfOf(item.category);
      this.tag = "";
      this.redrawStrips();
      this.host.renderGrid();
    }
    this.pick(item);
    if (item.atlas) return;
    this.opened = item.id;
    this.renderInspector();
  }

  /** Back from a page or a form to the cards. */
  back() {
    this.leave();
    this.host.renderGrid();
    this.renderInspector();
    this.settle();
  }

  marker(origin) {
    return el("i", { class: "mmc-lib-mark", "data-origin": origin, title: t(ORIGIN_LABEL[origin] ?? origin) });
  }

  // ---- the cards -----------------------------------------------------------------

  /** Everything there is, category by category, a starred entry first in its own. */
  items() {
    const rank = new Map(this.kinds.map((kind, at) => [kind.id, at]));
    const own = this.entries.filter((item) => item.category !== STYLE);
    const looks = this.host.styles.map((row) => this.asItem(row));
    return [...own, ...looks].map((item, at) => ({ item, at }))
      .sort((a, b) => (rank.get(a.item.category) ?? 99) - (rank.get(b.item.category) ?? 99)
        || (a.item.category === STYLE ? this.folderOf(a.item).localeCompare(this.folderOf(b.item)) : 0)
        || Number(Boolean(b.item.pinned)) - Number(Boolean(a.item.pinned)) || a.at - b.at).map(({ item }) => item);
  }

  /** Which folder of Style a look is in. */
  folderOf(item) { return item.atlas ? item.atlas.folder || t("Style") : t(item.origin === "stagehand" ? "Stagehand" : "Mine"); }

  onShelf(item, key) {
    if (key === ALL) return true;
    if (key === PINNED) return item.pinned === true;
    if (ORIGIN[key]) return item.origin === ORIGIN[key];
    if (!key.startsWith(CATEGORY)) return false;
    const [category, ...folder] = key.slice(CATEGORY.length).split("/");
    return item.category === category && (!folder.length || this.folderOf(item) === folder.join("/"));
  }

  /** The line of tags over the cards, the commonest first. Style has folders
   *  instead, and its nine hundred looks no tags. */
  chips() {
    if (this.onPeople || this.category === STYLE) return { chips: [] };
    const tags = new Map();
    for (const item of this.entries) {
      if (this.onShelf(item, this.host.shelf)) for (const tag of item.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    if (this.tag && !tags.has(this.tag)) this.tag = "";
    if (!tags.size) return { chips: [] };
    const named = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag).slice(0, MOST_TAGS);
    if (this.tag && !named.includes(this.tag)) named.push(this.tag);
    return { chips: [["", t("All")], ...named.map((tag) => [tag, tag])], at: this.tag, pick: (tag) => {
      this.tag = tag === this.tag ? "" : tag;
      this.host.pin = null;
      this.host.renderShelves();
      this.host.renderGrid();
      this.settle();
    } };
  }

  /** What the open shelf, the tag and the search leave. Ranked only for a
   *  search. Browsing keeps the library's own order, so that a card does not
   *  move from under the pointer for having been used. */
  visible() {
    this.on = new Set(this.wornNow().map((item) => item.id));
    if (!this.data && !this.host.styles.length) return [];
    const { shelf, query } = this.host;
    const rows = this.items().filter((item) => this.onShelf(item, shelf) && (!this.tag || item.tags?.includes(this.tag)));
    const found = new Map(search(rows, query, { subject: this.subject }).map(({ row }, at) => [row, at]));
    const left = rows.filter((item) => found.has(item));
    return query.trim() ? left.sort((a, b) => found.get(a) - found.get(b)) : left;
  }

  /** What a card stands under; a search is one list, best first. */
  groupOf(item) {
    if (this.host.query.trim()) return "";
    const kind = this.nameOf(this.kindOf(item.category) ?? { origin: "builtin", label: item.category === STYLE ? "Style" : item.category });
    return item.category === STYLE ? `${kind} · ${this.folderOf(item)}` : kind;
  }

  emptyWords() {
    const { shelf, query } = this.host;
    if (this.failed && !this.host.styles.length) return t("The library could not be read.");
    if (!this.data || (this.category === STYLE && this.host.stylesLoading)) return t("Reading…");
    if (query) return t("Nothing here matches “{query}”.", { query });
    if (shelf === PINNED) return t("No starred presets yet. The star on a card puts it here.");
    if (this.category === STYLE && this.host.atlasFailed) return t("The style atlas could not be read.");
    return t("Nothing here yet. Make an entry with New entry, or ask Stagehand for one.");
  }

  /** The address of an entry's picture, or "". */
  urlOf(item) { return (item.atlas ? item.atlas.thumbs?.[0] : previewUrl(item)) || ""; }

  /** One card: its picture and its name, and over the picture the star and the
   *  + that puts it on the shot. */
  card(item) {
    const { host } = this;
    const picture = this.picture(item);
    const more = (item.atlas?.thumbs?.length ?? 1) - 1;
    const holder = el("div", { class: "mmc-preset-holder mmc-lib-item", "data-entry": item.id }, [
      el("button", { class: "mmc-preset-card", "aria-selected": this.picked === item.id, title: item.title,
        onclick: () => this.pick(item), ondblclick: host.target ? () => this.toggle(item) : null }, [
        el("div", { class: "mmc-preset-hero" }, [picture, ...(more > 0 ? [el("em", { class: "mmc-style-more", text: `+${more}` })] : [])]),
        el("p", { class: "mmc-preset-name", text: item.title }),
      ]),
      host.starOf(item.pinned === true, () => (item.atlas ? host.toggleStar(item.atlas) : this.pin(item))),
    ]);
    if (host.target) {
      const quick = el("button", { class: "mmc-lib-quick", onclick: () => this.toggle(item) });
      const sync = (lit) => {
        const words = lit ? t("Take it off {label}", { label: host.target.label }) : t("Add to {label}", { label: host.target.label });
        quick.setAttribute("aria-pressed", String(lit));
        quick.setAttribute("aria-label", words);
        quick.title = words;
        quick.replaceChildren(lit ? el("b", { text: "✓" }) : icon("plus", 15));
      };
      sync(this.on.has(item.id));
      this.syncs.push({ id: item.id, sync });
      holder.append(quick);
    }
    return host.shape(holder, picture.querySelector("img"), this.urlOf(item), item.atlas ? 4 / 3 : ratioOf(this.kindOf(item.category)?.aspect));
  }

  /** The button that casts its picture, where there is one to cast: of a thing
   *  or a place alone, or a frame of an atlas look, and onto a whole piece.
   *  A pose's picture has a stranger in it. */
  refDoor(item, style, label) {
    const { target } = this.host;
    if (item.atlas) {
      return target?.scope === "piece" && item.atlas.stills?.length ? [el("button", { class: style, text: label,
        title: t("Cast this look's frame, in place of the look on the film now."), onclick: () => this.host.castStill(item.atlas, this.host.stillIndex) })] : [];
    }
    const takes = ALONE[this.kindOf(item.category)?.preview_preset];
    if (!target || !takes || target.scope === "shot") return [];
    return [el("button", { class: style, disabled: !item.preview, text: label,
      title: item.preview ? t("Cast the preview as a reference picture and name it in the prompt, in place of the words.") : t("It has no preview yet."),
      onclick: () => this.asReference(item, takes) })];
  }

  /** An entry's picture, or what there is instead of one. */
  picture(item) {
    const url = this.urlOf(item);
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
    this.on = on;
    for (const { id, sync } of this.syncs) sync(on.has(id));
    if (this.page?.attach) this.page.attach(on);
    if (!this.editing) this.renderInspector();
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
    this.host.renderShelves();
    this.host.renderGrid();
  }

  // ---- the inspector -------------------------------------------------------------

  /** An entry's page over the window, or the panel beside the cards. */
  renderInspector() {
    if (this.onPeople) { this.people.renderInspector(); return; }
    const held = this.draft ?? this.entry(this.opened);
    this.host.modal.classList.toggle("mmc-lib-editing", Boolean(held));
    if (held) { this.sheet.replaceChildren(...this.entryPage(held)); return; }
    this.page = null;
    this.sheet.replaceChildren();
    if (this.form) { this.host.inspector.replaceChildren(...this.categoryForm()); return; }
    const item = this.items().find((one) => one.id === this.picked);
    this.host.inspector.replaceChildren(...(item ? this.itemPanel(item) : []), ...this.shotPanel(), ...(item ? this.itemDoors(item) : []));
  }

  /** The card that is picked: its picture, what it is and its words. A look of
   *  the atlas has the frames it was read off, and one of them is what As
   *  reference casts. */
  itemPanel(item) {
    const { host } = this, row = item.atlas;
    const clips = row?.data?.style?.clips ?? [], caption = row?.data?.style?.caption ?? "";
    const url = row ? row.stills?.[host.stillIndex] ?? row.thumbs?.[host.stillIndex] : this.urlOf(item);
    const kind = this.kindOf(item.category);
    const state = item.render?.state;
    return [
      ...(url ? [host.coverOf(url, (image) => image.remove(), { class: "mmc-preset-insp-pic" })]
        : [el("p", { class: "mmc-preset-insp-hint", text: state === "rendering" ? t("Rendering…") : state ? t("Preview failed") : t("No preview yet") })]),
      ...((row?.thumbs?.length ?? 0) > 1 ? [el("div", { class: "mmc-style-shots" }, row.thumbs.map((thumb, index) => el("button", {
        class: "mmc-style-shot", "aria-pressed": index === host.stillIndex, title: t("Read off clip {clip}", { clip: clips[index] ?? "" }),
        onclick: () => { host.stillIndex = index; this.renderInspector(); },
      }, [el("figure", { "data-chosen": index === host.stillIndex ? "" : null }, [
        el("img", { onerror: (event) => event.target.remove(), src: thumb, alt: "", loading: "lazy" })])])))] : []),
      el("div", {}, [
        el("div", { class: "mmc-preset-insp-title", text: item.title }),
        el("p", { class: "mmc-lib-of", text: [kind ? this.nameOf(kind) : t("Style"), row ? row.folder : t(ORIGIN_LABEL[item.origin] ?? item.origin)].filter(Boolean).join(" · ") }),
      ]),
      el("p", { class: "mmc-lib-says", text: item.prompt }),
      // What the clip's caption said, where it said more than the style: for
      // somebody comparing this against the sentence they remember.
      ...(caption ? [el("details", { class: "mmc-style-caption" }, [el("summary", { text: t("What the clip's own caption said") }), el("p", { text: caption })])] : []),
    ];
  }

  /** What can be done with it, at the foot of the panel. */
  itemDoors(item) {
    const { target } = this.host, row = item.atlas;
    const lit = this.on.has(item.id);
    return [
      ...(target ? [el("button", { class: "mmc-preset-apply", "data-act": "attach", "aria-pressed": lit, onclick: () => this.toggle(item),
        text: lit ? t("Take it off {label}", { label: target.label }) : t("Add to {label}", { label: target.label }) })] : []),
      el("div", { class: "mmc-preset-insp-acts" }, [
        ...(row ? (this.data ? [el("button", { class: "mmc-preset-danger", "data-act": "duplicate", text: t("Duplicate to edit"), onclick: () => this.duplicate(item) })] : [])
          : [el("button", { class: "mmc-preset-danger", "data-act": "open", text: item.origin === "builtin" ? t("Open") : t("Edit"), onclick: () => this.show(item) })]),
        ...this.refDoor(item, "mmc-preset-danger mmc-lib-ref", t("As reference")),
      ]),
      // The atlas is somebody else's work and the dataset under it is somebody
      // else's again. Both are named where a style is used, not only in a readme.
      ...(row ? [el("p", { class: "mmc-style-credit", text: t("Style Atlas by hoodtronik · dataset {dataset} by ostris", { dataset: this.host.atlas?.dataset ?? "minimax_h3_1k" }) })] : []),
    ];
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
        // Made from a shelf that goes across the categories, it has to be told.
        ...(draft ? [this.field(t("Category"), this.choice(item.category, this.kinds.map((one) => [one.id, this.nameOf(one)]),
          (category) => { item.category = category; this.renderInspector(); }, { "data-field": "category" }))] : []),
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
    const category = this.category || this.items().find((item) => item.id === this.picked)?.category || this.kinds[0]?.id;
    this.leave();
    this.draft = { category, title: "", prompt: "", tags: [], subject: this.subject || "any", origin: "user" };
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
    this.host.shelf = this.shelfOf(saved.category.id);
    await this.load();
  }

  async dropCategory(to) {
    const { id } = this.form;
    if (!await this.do(() => this.put("category/remove", { id, ...(to ? { to } : {}) }))) return;
    this.leave();
    this.host.shelf = to ? this.shelfOf(to) : ALL;
    await this.load();
  }
}
