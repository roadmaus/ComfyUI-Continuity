// The Personas page of the Library tab: who Stagehand can work as.
//
// A persona is not a library entry: an entry is a phrase that goes into a
// shot's text, and a persona is somebody Stagehand works as, who writes the
// text (`creator/stagehand_personas.py`). They are kept in the Library all the
// same, because that is where a person goes for what they reuse. So the rail
// has Personas under the categories, and while it is picked this class fills
// what `LibraryTab` fills for a category: the bar, the cards, the right-hand
// side, and a persona's own page.
//
// **Attach is to Stagehand, not to the shot.** One persona at a time, on the
// machine: it stays attached in every conversation until it is taken off, here
// or with the chip in Stagehand's window.
//
// A persona saves itself as it is edited, as an entry does, and the change
// counts from Stagehand's next message. One that ships can be changed too:
// the change is the person's, and Reset puts the shipped one back. A new one
// is a draft until it has a name and a card.

import { el, icon } from "./dom.js";
import { t } from "./i18n.js";
import { PERSONA, attachPersona, loadPersonas, personas, removePersona, savePersona } from "./personas.js";
import { listMemory, forgetMemory } from "./stagehandstore.js";

const KIT_SHOWN = 4;
const ORIGIN_WORDS = { builtin: "Built-in", user: "Mine", stagehand: "Stagehand" };

export class PersonaShelf {
  /** `tab` is the `LibraryTab`, whose window, fields and two-press delete this borrows. */
  constructor(tab) {
    this.tab = tab;
    this.draft = null;     // a persona not saved yet
    this.memory = null;    // what the open persona remembers, once read
  }

  get host() { return this.tab.host; }
  get rows() { return personas()?.personas ?? []; }
  get attached() { return personas()?.attached ?? ""; }
  get count() { return this.rows.length; }
  one(id) { return this.rows.find((persona) => persona.id === id) ?? null; }
  /** Whether a persona's page stands where the cards are. */
  get editing() { return Boolean(this.draft ?? this.one(this.tab.opened)); }

  leave() {
    this.draft = null;
    this.memory = null;
  }

  async load() {
    try { await loadPersonas(); } catch (error) { this.host.say(t("Could not read the personas — {error}", { error: error.message })); }
  }

  redraw() {
    this.tab.redrawStrips();
    this.host.renderBar();
    this.renderGrid();
    this.renderInspector();
  }

  // ---- the bar and the cards -----------------------------------------------------

  bar() {
    return [
      el("h2", { class: "mmc-lib-title", text: t("Personas") }),
      el("span", { class: "mmc-lib-hint", text: t("Who Stagehand works as: a way of working, a kit and a taste of their own") }),
      el("button", { class: "mmc-lib-btn", "data-act": "new", text: t("+ New persona"), onclick: () => this.create() }),
    ];
  }

  renderGrid() {
    const { grid } = this.host;
    if (!this.rows.length) {
      grid.replaceChildren(el("div", { class: "mmc-preset-empty", text: personas() ? t("No personas yet.") : t("Reading…") }));
      return;
    }
    grid.replaceChildren(...this.rows.map((persona) => this.card(persona)));
  }

  card(persona) {
    const on = persona.id === this.attached;
    const more = persona.kit.length - KIT_SHOWN;
    return el("article", { class: "mmc-lib-card mmc-per-card", "data-persona": persona.id, "data-attached": on ? "" : null }, [
      el("button", { class: "mmc-lib-words", title: t("Open {what}", { what: persona.name }), onclick: () => this.show(persona.id) }, [
        el("b", { text: persona.name }), el("span", { text: persona.role }),
      ]),
      el("ul", { class: "mmc-per-kit" }, [
        ...persona.kit.slice(0, KIT_SHOWN).map((line) => el("li", { text: line })),
        ...(more > 0 ? [el("li", { class: "more", text: t("and {n} more", { n: more }) })] : []),
      ]),
      el("div", { class: "mmc-lib-acts-row" }, [this.attachDoor(persona, "mmc-lib-attach")]),
      this.tab.marker(persona.origin),
    ]);
  }

  attachDoor(persona, style) {
    const on = persona.id === this.attached;
    return el("button", { class: style, "data-act": "attach", "aria-pressed": String(on),
      text: on ? t("Attached ✓") : t("Attach to Stagehand"),
      title: on ? t("Stagehand works as {name}. Press to take them off.", { name: persona.name })
        : t("Stagehand works as {name} from its next message, in every conversation, until you take them off.", { name: persona.name }),
      onclick: () => this.attach(on ? "" : persona.id) });
  }

  async attach(id) {
    if (await this.tab.do(() => attachPersona(id)) === null) return;
    this.renderGrid();
    this.renderInspector();
  }

  // ---- the right-hand side, and a persona's page ----------------------------------

  renderInspector() {
    const held = this.draft ?? this.one(this.tab.opened);
    this.host.modal.classList.toggle("mmc-lib-editing", Boolean(held));
    this.tab.page = null;
    if (held) { this.tab.sheet.replaceChildren(...this.page(held)); return; }
    this.tab.sheet.replaceChildren();
    const now = this.one(this.attached);
    this.host.inspector.replaceChildren(
      el("div", { class: "mmc-lib-eyebrow", text: t("Stagehand works as") }),
      el("div", { class: "mmc-lib-shot" }, now ? [el("b", { text: now.name }), el("span", { text: now.role })] : [el("b", { text: t("Nobody") })]),
      ...(now ? [el("div", { class: "mmc-lib-eyebrow", text: t("Their kit") }),
        el("ul", { class: "mmc-per-kit" }, now.kit.map((line) => el("li", { text: line })))] : []),
      el("p", { class: "mmc-preset-insp-hint", text: t("An attached persona writes freely from its own kit and taste, says what it thinks of a result, and keeps a memory of its own. It still makes a picture or changes the film only when you ask.") }),
      el("p", { class: "mmc-preset-insp-hint", text: t("Change a card or a kit and try again: an edit counts from Stagehand's next message.") }),
    );
  }

  show(id) {
    this.tab.leave();
    this.host.selected = null;
    this.tab.opened = id;
    this.renderInspector();
  }

  create(from = null) {
    this.tab.leave();
    this.host.selected = null;
    this.draft = from ?? { name: "", role: "", card: "", kit: [], judges: "", judging: true, origin: "user" };
    this.renderInspector();
    this.tab.sheet.querySelector?.("[data-field=name]")?.focus?.();
  }

  /** A copy to change, under a name that is free. */
  duplicate(persona) {
    const taken = new Set(this.rows.map((row) => row.name.toLowerCase()));
    const stem = persona.name.slice(0, 32);
    let name = t("{title} copy", { title: stem });
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = t("{title} copy {n}", { title: stem, n });
    this.create({ name, role: persona.role, card: persona.card, kit: [...persona.kit], judges: persona.judges, judging: persona.judging, origin: "user" });
  }

  page(item) {
    const draft = item === this.draft;
    const now = () => (draft ? item : this.one(item.id) ?? item);
    const title = el("h2", { class: "mmc-lib-title", text: item.name || t("New persona") });
    const set = (key) => async (value) => {
      if (draft) { item[key] = value; return true; }
      const saved = await this.tab.do(() => savePersona({ [key]: value }, item.id));
      if (!saved) return false;
      title.textContent = saved.name;
      return true;
    };

    const doors = [];
    if (!draft) {
      doors.push(this.attachDoor(now(), "mmc-lib-btn"));
      doors.push(el("button", { class: "mmc-lib-btn", "data-act": "duplicate", text: t("Duplicate"), onclick: () => this.duplicate(now()) }));
      if (item.origin !== "builtin") doors.push(this.tab.arm(`persona:${item.id}`, t("Delete"), () => this.remove(item)));
      else if (now().edited) {
        doors.push(el("button", { class: "mmc-lib-btn", "data-act": "reset", text: t("Reset to the shipped one"),
          title: t("Put {name} back as they ship. What they remember stays.", { name: item.name }), onclick: () => this.remove(item) }));
      }
    }
    doors.push(el("button", { class: "mmc-lib-btn primary", "data-act": "save", text: draft ? t("Add to the library") : t("Done"), onclick: async () => {
      if (draft) { this.add(item); return; }
      // The field just left is saving itself: let it land first.
      await new Promise((resolve) => setTimeout(resolve));
      this.tab.back();
    } }));

    const judging = el("button", { class: "mmc-lib-pin", "data-field": "judging" });
    const drawJudging = () => {
      const lit = now().judging !== false;
      judging.setAttribute("aria-pressed", String(lit));
      judging.textContent = lit ? t("Judges what it makes ✓") : t("Judges only when asked");
    };
    judging.onclick = async () => { if (await set("judging")(now().judging === false)) drawJudging(); };
    drawJudging();

    const memory = el("div", { class: "mmc-lib-field mmc-per-memory" });
    if (!draft) this.drawMemory(memory, item.id);

    const badge = t(ORIGIN_WORDS[item.origin] ?? item.origin) + (now().edited ? ` · ${t("edited")}` : "");
    return [
      el("header", { class: "mmc-lib-page-head" }, [
        el("button", { class: "mmc-lib-crumb", "data-act": "back", title: t("Back to the cards"), onclick: () => this.tab.back() },
          [icon("chevron", 13), el("span", { text: `${t("Library")} / ${t("Personas")} /` })]),
        title,
        ...(draft ? [] : [el("span", { class: "mmc-lib-badge", "data-origin": item.origin }, [this.tab.marker(item.origin), el("span", { text: badge })])]),
        el("span", { class: "mmc-lib-gap" }),
        ...doors,
      ]),
      el("div", { class: "mmc-lib-page-body" }, [
        el("div", { class: "mmc-lib-page-left" }, [
          this.tab.field(t("Name"), this.tab.typed("input", item.name, set("name"), { maxlength: "40", "data-field": "name", placeholder: t("Vera") })),
          this.tab.field(t("Role"), this.tab.typed("input", item.role, set("role"), { maxlength: "80", "data-field": "role", placeholder: t("documentary photographer") })),
          this.tab.field(t("Kit · one line each"), this.tab.typed("textarea", item.kit.join("\n"), (value) => set("kit")(value.split("\n")), { rows: "8", "data-field": "kit",
            placeholder: t("35mm rangefinder\n35mm and 50mm lenses\nColour slide film\nAvailable light only") }),
            t("Camera, lenses, stock or grade, light, movement. The kit is theirs, and they work with it unless you name something else. Up to 10 lines.")),
          el("div", { class: "mmc-lib-field" }, [el("span", { text: t("Judging") }), judging,
            el("small", { text: t("On, they look at each picture and render they made, in a request of their own, and say what they would change. You decide whether it is made again.") })]),
        ]),
        el("div", { class: "mmc-lib-page-right" }, [
          this.tab.field(t("Card · how they work, write and speak, said to them"), this.tab.typed("textarea", item.card, set("card"), { rows: "14", maxlength: "2400", "data-field": "card",
            placeholder: t("You photograph people where they are…") }),
            t("Habits that can be followed: what they look for, what they name first, what they never write.")),
          this.tab.field(t("What they judge a result by"), this.tab.typed("textarea", item.judges, set("judges"), { rows: "5", maxlength: "800", "data-field": "judges",
            placeholder: t("Is there a moment? You reject posed and centred pictures.") })),
          ...(draft ? [] : [memory]),
        ]),
      ]),
    ];
  }

  /** What this persona remembers: its own lines of Stagehand's memory. */
  async drawMemory(box, id) {
    const draw = (rows) => box.replaceChildren(el("span", { text: t("What they remember") }),
      rows === null ? el("small", { text: t("Reading…") })
        : rows.length ? el("ul", { class: "mmc-per-memlist" }, rows.map((entry) => el("li", {}, [el("span", { text: entry.text }),
          el("button", { text: "×", "aria-label": t("Forget"), title: t("Forget"),
            onclick: () => this.tab.do(() => forgetMemory(entry.id)).then((gone) => { if (gone) this.drawMemory(box, id); }) })])))
          : el("small", { text: t("Nothing yet. While they are attached, Stagehand saves what you correct about their work here.") }));
    draw(null);
    const memory = await listMemory().catch(() => null);
    draw((memory?.entries ?? []).filter((entry) => entry.scope === `${PERSONA}:${id}`));
  }

  async add(item) {
    const saved = await this.tab.do(() => savePersona(item));
    if (!saved) return;
    this.draft = null;
    this.tab.redrawStrips();
    this.renderGrid();
    this.show(saved.id);
  }

  /** Delete one of the person's own, or put a shipped one back. */
  async remove(item) {
    const out = await this.tab.do(() => removePersona(item.id));
    if (!out) return;
    if (out.removed) { this.tab.back(); this.redraw(); return; }
    this.show(item.id);
  }
}
