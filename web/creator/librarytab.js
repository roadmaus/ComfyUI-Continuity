// The Library tab of the preset window: entries of every category but Style,
// and the category strip that Style is one of.
//
// It is drawn inside `PresetLibrary` (`presetlib.js`), in that window's own
// grid, shelf strip and inspector. Style keeps the drawing it had there: the
// atlas is nine hundred looks with media shelves and frames to cast, none of
// which an outfit has. While another category is up (`active`), the window asks
// this class for its shelves, grid and inspector instead.
//
// **A card is pressed to put it on the shot, and pressed again to take it off.**
// The window stays open, since an outfit, a light and a place are picked
// together. What is on the shot is read off its text (`library.worn`), so the
// strip of chips over the grid says what is there however it got there.
//
// An entry of one's own saves itself as it is edited, as a cast member's sheet
// does. A new one is a draft until it has a title and words, because the
// server draws a picture of it the moment it exists.

import { api } from "../../../scripts/api.js";
import { el, icon } from "./dom.js";
import { t } from "./i18n.js";
import { EVENT, STYLE, loadLibrary, previewFamilies, previewUrl, search, withEntry, without, worn, writeLibrary } from "./library.js";

const ALL = "all", PINNED = "fav";
/** The most tags the strip offers; the search reads them all. */
const MOST_TAGS = 16;
/** The presets whose picture is of the thing alone, so that it can be handed
 *  to a model as a reference without a stranger in it. */
const ALONE = { object: "object", clothing: "object", plate: "scene" };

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
    this.selected = null;    // the id of the entry in the inspector
    this.draft = null;       // an entry not saved yet
    this.form = null;        // a category being made, or changed
    this.armed = "";
    this.families = null;
    this.bar = el("div", { class: "mmc-lib-cats", role: "tablist", "aria-label": t("Categories") });
    this.onShot = el("div", { class: "mmc-lib-worn" });
    this.hear = ({ detail }) => this.heard(detail);
  }

  /** Whether this class draws the window just now. */
  get active() { return this.host.scope === STYLE && this.category !== STYLE; }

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
    await this.load();
  }

  close() {
    if (this.listening) api.removeEventListener(EVENT, this.hear);
    this.listening = false;
  }

  async load() {
    try {
      this.data = await loadLibrary();
      this.failed = "";
    } catch (error) {
      this.failed = error.message;
      this.host.say(t("Could not read the library — {error}", { error: error.message }));
    }
    if (this.host.scope !== STYLE) return;
    this.host.ownStyles();
    this.redraw();
  }

  /** A preview landed, or could not be drawn. */
  heard(detail) {
    if (!this.entry(detail?.id)) return;
    // Not while a field is being typed in: the caret would go with it.
    const typing = this.host.inspector.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/i.test(document.activeElement.tagName);
    loadLibrary().then((data) => {
      this.data = data;
      if (this.host.scope !== STYLE) return;
      this.host.ownStyles();
      if (this.active || this.entry(detail.id)?.category === STYLE) this.host.renderGrid();
      if (!typing && (this.active || this.host.selected?.own)) this.host.renderInspector();
    }, () => {});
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

  // ---- the strips ----------------------------------------------------------------

  redrawStrips() {
    const shown = this.host.scope === STYLE;
    this.bar.style.display = shown ? "" : "none";
    const kinds = this.kinds.length ? this.kinds : [{ id: STYLE, label: "Style", origin: "builtin" }];
    this.bar.replaceChildren(...kinds.map((kind) => el("button", {
      class: "mmc-lib-cat", role: "tab", "aria-selected": kind.id === this.category, title: kind.description ?? "",
      onclick: () => this.go(kind.id),
    }, [el("span", { text: this.nameOf(kind) }),
        ...(kind.origin !== "builtin" ? [this.marker(kind.origin)] : [])])),
      el("button", { class: "mmc-lib-cat mmc-lib-newcat", text: t("+ New category"), disabled: !this.data,
        onclick: () => { this.leave(); this.form = { label: "", description: "", preview_preset: "object", preview_hint: "", attach_mode: "multi" };
          if (!this.active) { this.category = this.kinds.find((kind) => kind.id !== STYLE).id; this.redraw(); } else this.renderInspector(); } }));
    this.renderWorn();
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
    this.selected = null;
    this.draft = null;
    this.form = null;
    this.armed = "";
  }

  /** What is on the shot, whichever category is up. */
  wornNow() {
    const words = this.host.target?.words?.();
    if (!words) return [];
    const styles = this.entries.filter((item) => item.category === STYLE);
    return [...worn(words.style, styles), ...worn(words.words, this.entries.filter((item) => item.category !== STYLE))];
  }

  renderWorn() {
    const on = this.host.scope === STYLE ? this.wornNow() : [];
    this.onShot.style.display = on.length ? "" : "none";
    this.onShot.replaceChildren(
      el("span", { class: "mmc-lib-worn-lead", text: t("On {label}", { label: this.host.target?.label ?? "" }) }),
      ...on.map((item) => el("span", { class: "mmc-lib-chip" }, [
        el("button", { class: "mmc-lib-chip-name", text: item.title, title: item.prompt, onclick: () => this.show(item) }),
        el("button", { class: "mmc-lib-chip-x", text: "×", "aria-label": t("Take {what} off", { what: item.title }), onclick: () => this.takeOff(item) }),
      ])));
  }

  /** Go to an entry, without putting it on or off. */
  show(item) {
    if (item.category === STYLE) {
      this.go(STYLE);
      this.host.selectOwn(item.id);
      return;
    }
    if (item.category !== this.category) this.go(item.category);
    this.leave();
    this.selected = item.id;
    this.renderGrid();
    this.renderInspector();
  }

  marker(origin) {
    return el("i", { class: "mmc-lib-mark", "data-origin": origin, title: t(ORIGIN_LABEL[origin] ?? origin) });
  }

  // ---- shelves and grid ----------------------------------------------------------

  /** The strip under the search: all, pinned, whose body, and the tags. */
  shelves() {
    const tags = new Map();
    for (const item of this.entries) {
      if (item.category === this.category) for (const tag of item.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    const named = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MOST_TAGS).map(([tag]) => [`tag:${tag}`, tag]);
    if (![ALL, PINNED, ...named.map(([key]) => key)].includes(this.host.shelf)) this.host.shelf = ALL;
    const shelf = ([key, label]) => el("button", { class: "mmc-shelf", "data-shelf": key, "aria-pressed": key === this.host.shelf, text: label,
      onclick: () => { this.host.shelf = key; this.host.renderShelves(); this.renderGrid(); } });
    const body = ([key, label]) => el("button", { class: "mmc-shelf", "data-shelf": `body:${key}`, "aria-pressed": key === this.subject, text: label,
      onclick: () => { this.subject = this.subject === key ? "" : key; this.host.renderShelves(); this.renderGrid(); } });
    return [...[[ALL, t("All")], [PINNED, t("★ Starred")]].map(shelf),
      ...(this.kind?.subject ? [["female", t("Female")], ["male", t("Male")]].map(body) : []), ...named.map(shelf)];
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
    const rows = this.data ? this.visible() : [];
    const on = new Set(this.wornNow().map((item) => item.id));
    const { grid } = this.host;
    grid.style.setProperty("--mmc-lib-ratio", (this.kind?.aspect ?? "1:1").replace(":", " / "));
    grid.classList.toggle("mmc-lib-wide", this.kind?.aspect === "4:3");
    if (rows.length) { grid.replaceChildren(...rows.map((item) => this.card(item, on.has(item.id)))); return; }
    grid.replaceChildren(el("div", { class: "mmc-preset-empty", text: this.failed ? t("The library could not be read.")
      : !this.data ? t("Reading…")
      : this.host.query ? t("Nothing here matches “{query}”.", { query: this.host.query })
      : t("Nothing here yet. Make an entry with New entry, or ask Stagehand for one.") }));
  }

  card(item, on) {
    return el("div", { class: "mmc-preset-holder" }, [
      el("button", { class: "mmc-preset-card", "data-entry": item.id, "aria-selected": item.id === this.selected, "aria-pressed": on,
        title: item.prompt, onclick: () => this.press(item) }, [
        this.picture(item, on),
        el("p", { class: "mmc-lib-name" }, [...(item.origin === "builtin" ? [] : [this.marker(item.origin)]), el("span", { text: item.title })]),
      ]),
      el("button", { class: "mmc-preset-star", "aria-pressed": item.pinned === true, title: item.pinned ? t("Remove from Starred") : t("Add to Starred"),
        onclick: () => this.pin(item) }, [icon("star", 14)]),
    ]);
  }

  /** An entry's picture, or what there is instead of one. */
  picture(item, on = false) {
    const url = previewUrl(item);
    const state = item.render?.state;
    return el("div", { class: "mmc-lib-hero", "data-empty": url ? null : "" }, [
      ...(url ? [el("img", { src: url, alt: "", loading: "lazy", onerror: (event) => event.target.remove() })]
        : state ? [] : [el("span", { class: "mmc-lib-none", text: t("No preview yet") })]),
      ...(state ? [el("em", { class: "mmc-lib-state", "data-state": state, title: item.render.error ?? "",
        text: state === "rendering" ? t("Rendering…") : t("Preview failed") })] : []),
      ...(on ? [el("em", { class: "mmc-lib-on", text: "✓" })] : []),
    ]);
  }

  // ---- on and off the shot -------------------------------------------------------

  press(item) {
    const on = this.host.target && worn(this.host.target.words?.().words, [item]).length;
    this.leave();
    this.selected = item.id;
    if (!this.host.target) { this.after(); return; }
    if (on) this.takeOff(item); else this.putOn(item);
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
    this.renderWorn();
    if (this.active) this.renderGrid();
    this.host.renderInspector();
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
    this.renderGrid();
  }

  // ---- the inspector -------------------------------------------------------------

  renderInspector() {
    const held = this.draft ?? this.entry(this.selected);
    const panel = this.form ? this.categoryForm() : held ? this.entryPanel(held) : this.categoryPanel();
    this.host.inspector.replaceChildren(...panel);
  }

  field(label, node) {
    return el("label", { class: "mmc-lib-field" }, [el("span", { text: label }), node]);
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
      options.map(([key, label]) => el("option", { value: key, text: label })));
    node.value = value;
    return node;
  }

  /** One entry: an editor for one's own, a read-back of a shipped one. */
  entryPanel(item) {
    const draft = item === this.draft, own = draft || item.origin !== "builtin";
    const kind = this.kindOf(item.category);
    const set = (key) => (value) => {
      if (draft) { item[key] = value; return; }
      this.save(item, { [key]: value });
    };
    const on = !draft && this.wornNow().some((other) => other.id === item.id);
    const { target } = this.host;
    const reference = ALONE[kind?.preview_preset];
    const subject = [["any", t("Anyone")], ["female", t("Female")], ["male", t("Male")]];
    const made = item.preview;
    return [
      ...(draft ? [] : [this.picture(item)]),
      ...(item.render?.state === "failed" ? [el("p", { class: "mmc-lib-why", text: t("The preview could not be drawn: {error}", { error: item.render.error }) })] : []),
      ...(own ? [
        this.field(t("Title"), this.typed("input", item.title, set("title"), { maxlength: "80", "data-field": "title" })),
        this.field(t("What it adds to a shot"), this.typed("textarea", item.prompt, set("prompt"), { rows: "7", maxlength: "2000",
          placeholder: t("Plain sentences that stand on their own. No style words: those go in Style.") })),
        this.field(t("Tags"), this.typed("input", (item.tags ?? []).join(", "), set("tags"), { placeholder: t("winter, formal") })),
        ...(kind?.subject ? [this.field(t("For"), this.choice(item.subject ?? "any", subject, set("subject")))] : []),
      ] : [
        el("div", { class: "mmc-preset-insp-title", text: item.title }),
        el("p", { class: "mmc-lib-prompt", text: item.prompt }),
        ...(item.tags?.length ? [el("p", { class: "mmc-preset-insp-meta", text: item.tags.join(" · ") })] : []),
      ]),
      ...(draft ? [el("button", { class: "mmc-preset-apply", text: t("Add to the library"), onclick: () => this.add(item) })] : [
        el("p", { class: "mmc-preset-insp-meta" }, [
          el("span", { text: [t(ORIGIN_LABEL[item.origin] ?? item.origin), made && t("preview by {model}, {date}",
            { model: made.label ?? made.family, date: new Date(made.date).toLocaleDateString() })].filter(Boolean).join(" · ") }),
        ]),
        ...(target ? [el("button", { class: "mmc-preset-apply", text: on ? t("Take it off {label}", { label: target.label }) : t("Add to {label}", { label: target.label }),
          onclick: () => (on ? this.takeOff(item) : this.putOn(item)) })] : []),
        ...(target && reference && target.scope !== "shot" ? [el("button", { class: "mmc-style-cast", disabled: !made,
          title: made ? t("Cast the preview as a reference picture and name it in the prompt, in place of the words.") : t("It has no preview yet."),
          onclick: () => this.asReference(item, reference) }, [icon("image", 13), el("span", { text: t("Use the picture as a reference") })])] : []),
        el("div", { class: "mmc-preset-insp-acts" }, [
          el("button", { class: "mmc-preset-danger", disabled: item.render?.state === "rendering", text: made ? t("Draw again") : t("Draw the preview"), onclick: () => this.draw([item.id]) }),
          el("button", { class: "mmc-preset-danger", text: t("Duplicate"), title: own ? "" : t("Duplicate to edit"), onclick: () => this.duplicate(item) }),
          ...(own ? [this.arm(`entry:${item.id}`, t("Delete"), () => this.remove(item))] : []),
        ]),
      ]),
    ];
  }

  /** Two presses, as everything that cannot be undone here takes. */
  arm(key, label, act) {
    return el("button", { class: `mmc-preset-danger${this.armed === key ? " armed" : ""}`, text: this.armed === key ? t("Really delete?") : label,
      onclick: () => { if (this.armed === key) { act(); return; } this.armed = key; this.host.renderInspector(); } });
  }

  /** Nothing picked: the category, and what the library itself is set to. */
  categoryPanel() {
    const { kind } = this;
    if (!kind || !this.data) return [el("div", { class: "mmc-preset-insp-hint", text: this.failed || t("Reading…") })];
    const bare = this.entries.filter((item) => item.category === kind.id && !item.preview && item.render?.state !== "rendering");
    if (!this.families) {
      this.families = [];
      previewFamilies().then((found) => { this.families = found.families; this.quickest = found.quickest; if (this.active && !this.selected && !this.draft && !this.form) this.renderInspector(); }, () => {});
    }
    const { settings } = this.data;
    const quick = this.families.find((family) => family.id === this.quickest)?.label;
    const setting = (key) => (value) => this.do(async () => { this.data.settings = (await writeLibrary("settings", { [key]: value })).settings; });
    return [
      el("div", { class: "mmc-preset-insp-title", text: this.nameOf(kind) }),
      el("p", { class: "mmc-preset-insp-hint", text: kind.description ?? "" }),
      el("p", { class: "mmc-preset-insp-hint", text: this.host.target
        ? t("Press a card to add its words to {label}, and again to take them out.", { label: this.host.target.label })
        : t("Open the library from a node to add entries to a shot.") }),
      ...(bare.length ? [el("button", { class: "mmc-style-cast", onclick: () => this.draw(bare.map((item) => item.id)) },
        [icon("image", 13), el("span", { text: t(bare.length === 1 ? "Draw {n} missing preview" : "Draw {n} missing previews", { n: bare.length }) })])] : []),
      ...(kind.origin !== "builtin" ? [el("button", { class: "mmc-style-cast", onclick: () => { this.form = { ...kind }; this.renderInspector(); } },
        [icon("edit", 13), el("span", { text: t("Edit this category") })])] : []),
      el("div", { class: "mmc-lib-settings" }, [
        this.field(t("Previews are drawn by"), this.choice(settings.family, [["", quick ? t("The quickest: {model}", { model: quick }) : t("The quickest model")],
          ...this.families.map((family) => [family.id, family.label]),
          ...(settings.family && !this.families.some((family) => family.id === settings.family) ? [[settings.family, settings.family]] : [])], setting("family"))),
        this.field(t("When Stagehand writes a new entry"), this.choice(settings.save, [["auto", t("Save it")], ["ask", t("Ask me first")], ["never", t("Never save")]], setting("save"))),
      ]),
    ];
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
      el("button", { class: "mmc-preset-danger", text: t("Cancel"), onclick: () => { this.form = null; this.armed = ""; this.renderInspector(); } }),
    ];
  }

  // ---- changes -------------------------------------------------------------------

  newEntry() {
    this.leave();
    this.draft = { category: this.category, title: "", prompt: "", tags: [], subject: this.subject || "any", origin: "user" };
    this.host.selected = null;
    this.host.renderGrid();
    this.renderInspector();
    this.host.inspector.querySelector?.("[data-field=title]")?.focus?.();
  }

  async add(item) {
    const saved = await this.do(() => writeLibrary("entry", { entry: item }));
    if (!saved) return;
    this.leave();
    await this.load();
    this.show(saved.entry);
  }

  async save(item, change) {
    if (!await this.do(() => writeLibrary("entry", { id: item.id, entry: change }))) { this.host.renderInspector(); return; }
    await this.load();
  }

  /** A copy to change: of an entry, or of a style of the atlas. */
  async duplicate(item) {
    const taken = new Set(this.entries.filter((other) => other.category === item.category).map((other) => other.title.toLowerCase()));
    const stem = item.title.slice(0, 68);
    let title = t("{title} copy", { title: stem });
    for (let n = 2; taken.has(title.toLowerCase()); n++) title = t("{title} copy {n}", { title: stem, n });
    const saved = await this.do(() => writeLibrary("entry", { copy: true, entry: { category: item.category, title, prompt: item.prompt, tags: item.tags ?? [], subject: item.subject ?? "any" } }));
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
    if (!await this.do(() => writeLibrary("render", { ids }))) return;
    await this.load();
  }

  async saveForm() {
    const { form } = this;
    const saved = await this.do(() => writeLibrary("category", { ...(form.id ? { id: form.id } : {}), category: form }));
    if (!saved) return;
    this.leave();
    this.category = saved.category.id;
    await this.load();
  }

  async dropCategory(to) {
    const { id } = this.form;
    if (!await this.do(() => writeLibrary("category/remove", { id, ...(to ? { to } : {}) }))) return;
    this.leave();
    this.category = to || this.kinds.find((kind) => kind.id !== STYLE && kind.id !== id).id;
    await this.load();
  }
}
