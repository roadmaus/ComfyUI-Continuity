// The prompt library's data and its rules about text (`creator/library.py`,
// `/continuity/library`). The Library tab (`librarytab.js`) draws it and
// Stagehand (`stagehand.js`) reads and writes it; neither keeps a copy.
//
// **An entry on a shot is its words in the shot's text.** Adding one writes a
// labelled sentence at the end ("Lighting: low, warm sunlight…"), and which
// entries a text has is read back off the text (`worn`), the way the style a
// text opens with always was (`presets.styleLeadOf`). So nothing else in the
// pack had to learn about entries: the compiler, the refiner, the workflow
// file and somebody reading the prompt all see plain words, a film renders the
// same on a machine without the entry, and changing the words by hand is how
// one is taken loose from the library.
//
// A style is the exception, as it was: it leads the text, one at a time.
//
// The prompt box draws each entry's words as a pill (`PromptBox.buildWords`),
// found by the same match (`pills`). `place` and `swapped` are what it writes
// when one is added at the caret, dragged, or changed for another.

import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { JSON_HEADERS } from "./api.js";
import { t } from "./i18n.js";
import { preStageFamilyId } from "./state.js";
import { SAFE_LEAD, addStyleVocabulary, leadWithStyle } from "./presets.js";

const ROUTE = "/continuity/library";
export const STYLE = "style";
/** What the server says on the socket when a preview lands or fails. */
export const EVENT = "mmc_library";

// ---- the server ------------------------------------------------------------------

async function answered(response, what) {
  const body = await response.json().catch(() => ({}));
  if (body.error) throw new Error(body.error);
  if (!response.ok) throw new Error(`${what} (${response.status})`);
  return body;
}

/** The whole library as it stands. A person's own styles are taught to the
 *  style swap on the way, which can only take off an opening it knows. */
export async function loadLibrary() {
  const data = await answered(await api.fetchApi(ROUTE), "the library could not be read");
  // Each entry carries its category's name: it is the label its words are
  // written under, and the one taken out with them.
  const labels = new Map((data.categories ?? []).map((category) => [category.id, category.label]));
  for (const entry of data.entries ?? []) entry.label = labels.get(entry.category) ?? "";
  const styles = (data.entries ?? []).filter((entry) => entry.category === STYLE);
  addStyleVocabulary(styles.map((entry) => entry.prompt));
  own = styles.map(ownStyleRow);
  held = data;
  for (const hear of hearers) hear();
  return data;
}

let held = null;
const hearers = new Set();
/** The library as it was last read by anybody, or null before that. */
export const library = () => held;
/** Be told whenever it has been read again. */
export function onLibrary(hear) { hearers.add(hear); }

let reading = null, refused = false;
/** Read the library once for the page; every later read is the one somebody
 *  made for a reason of their own. Never throws. One that failed is asked for
 *  again only with `again`, which an open menu passes: the prompt boxes ask on
 *  every redraw. */
export function readLibrary({ again = false } = {}) {
  if (held) return Promise.resolve(held);
  if (refused && again) reading = null;
  refused = refused && !again;
  return (reading ??= loadLibrary().catch(() => { refused = true; return null; }));
}

let own = null;
/** The person's own styles as the library last read them, as rows of the style
 *  list, or null before the first read. What the `/` menu draws from, which
 *  cannot wait for the server. */
export const ownStyles = () => own;

/** One of the person's own styles as a row of the style list (`stylelib.js`):
 *  no clip behind it, and a picture only once one was drawn. */
export function ownStyleRow(entry) {
  const picture = previewUrl(entry);
  const folder = t(entry.origin === "stagehand" ? "Stagehand" : "Mine");
  return {
    id: entry.id, name: entry.title, scope: "style", own: entry, builtin: true, starred: entry.pinned === true,
    note: [entry.prompt, ...(entry.tags ?? [])].join(" "), folder, created: 0, updated: 0, sections: ["style"], cover: null,
    data: { style: { text: entry.prompt, category: "", clips: [] } }, lead: entry.title, rest: entry.prompt,
    thumbs: picture ? [picture] : [], stills: [], facts: { category: folder, clips: 0 }, frames: [],
  };
}

// The doors that may draw a preview, and so are told what is in use.
const DRAWS = new Set(["entry", "category", "category/remove", "render"]);

/**
 * The image family the person is working with, which draws previews unless the
 * library was set to another: the pre-stage's own, where the library was
 * opened from one, else that of the pre-stage on the graph, the selected one
 * first. "" where there is none.
 */
export function familyInUse(target = null) {
  const stages = (app.graph?._nodes ?? []).filter((node) => node.comfyClass === "MiniMaxH3PreStage" && node.mmcBody?.state?.arch);
  const stage = stages.find((node) => node.is_selected || app.canvas?.selected_nodes?.[node.id]) ?? stages[0];
  const arch = target?.arch?.() ?? stage?.mmcBody.state.arch;
  return arch ? preStageFamilyId(arch) : "";
}

/** One write: `entry`, `entry/remove`, `mark`, `category`, `category/remove`,
 *  `settings`, `render` or `reference`. Throws the server's own sentence. */
export async function writeLibrary(door, body) {
  const now = DRAWS.has(door) ? body.now ?? familyInUse() : "";
  if (now) body = { ...body, now };
  return answered(await api.fetchApi(`${ROUTE}/${door}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) }),
    "the library could not be written");
}

export async function previewFamilies() {
  return answered(await api.fetchApi(`${ROUTE}/families`), "the image models could not be read");
}

/** An entry's picture, or "". The stamp is in the address, so one drawn again
 *  is asked for again. */
export function previewUrl(entry) {
  return entry?.preview ? api.apiURL(`${ROUTE}/preview?${new URLSearchParams({ id: entry.id, v: entry.preview.stamp ?? "" })}`) : "";
}

// ---- entries in a text -----------------------------------------------------------

const trimmed = (words) => String(words ?? "").trim().replace(/[.,;:\s]+$/, "");
const escaped = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Kept per entry: every redraw of every prompt box asks for all of them.
const PATTERNS = new WeakMap();

/** The pattern of an entry's words, its label (group 1) and full stop included,
 *  or null. Spacing and case may differ; the words may not. */
function patternOf(entry) {
  const key = `${entry.label ?? ""}\n${entry.prompt}`;
  const kept = PATTERNS.get(entry);
  if (kept?.key === key) return kept.pattern;
  const words = trimmed(entry.prompt).split(/\s+/).map(escaped).join("\\s+");
  const label = entry.label ? `((?<![\\p{L}\\p{N}])${escaped(entry.label)}:\\s*)?` : "()";
  const pattern = words ? new RegExp(`${label}(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])[.]?`, "giu") : null;
  PATTERNS.set(entry, { key, pattern });
  return pattern;
}

/** Where an entry's words first are in a text, or null. */
function spot(text, entry) {
  const pattern = patternOf(entry);
  if (!pattern) return null;
  pattern.lastIndex = 0;
  return pattern.exec(String(text ?? ""));
}

/**
 * Every place in a text that is an entry's words, in order and never
 * overlapping: `[{entry, start, end, source, labelled}]`. Styles are not among
 * them; which style a text opens with is `presets.styleLeadOf`'s answer.
 *
 * Words in the middle of a sentence leave its full stop out: that one belongs
 * to the sentence, and has to stay when the words are moved away.
 */
export function pills(text, entries = held?.entries ?? []) {
  const said = String(text ?? ""), found = [];
  if (!said) return found;
  for (const entry of entries) {
    const pattern = entry.category === STYLE ? null : patternOf(entry);
    if (!pattern) continue;
    pattern.lastIndex = 0;
    for (let match; (match = pattern.exec(said));) {
      const labelled = Boolean(match[1]);
      const source = labelled ? match[0] : match[0].replace(/[.]$/, "");
      found.push({ entry, start: match.index, end: match.index + source.length, source, labelled });
    }
  }
  // Two entries can hold the same words (a duplicate, before it is edited):
  // the longer match is the one whose label is written.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  let end = 0;
  return found.filter((one) => one.start >= end && (end = one.end, true));
}

/** The entries whose words are in a text, in the order they come there. */
export function worn(text, entries) {
  return entries.map((entry) => ({ entry, at: spot(text, entry)?.index ?? -1 }))
    .filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at).map(({ entry }) => entry);
}

/** A text without an entry's words. */
export function without(text, entry) {
  const said = String(text ?? "");
  if (entry.category === STYLE) return worn(said, [entry]).length ? leadWithStyle(said, "") : said;
  const found = spot(said, entry);
  if (!found) return said;
  const before = said.slice(0, found.index).replace(/[ \t]+$/, ""), after = said.slice(found.index + found[0].length).replace(/^[ \t]+/, "");
  return (before && after && !/\n$/.test(before) && !/^\n/.test(after) ? `${before} ${after}` : before + after).trim();
}

/** A text with an entry's words in it: a style in front, in place of the one
 *  there; anything else at the end, after the category's name. In a category
 *  that takes one at a time, the entry that was there comes out. */
export function withEntry(text, entry, category, entries = []) {
  if (entry.category === STYLE) return leadWithStyle(text, entry.prompt);
  let said = String(text ?? "").trim();
  if (worn(said, [entry]).length) return said;
  if (category?.attach_mode === "single") {
    for (const other of worn(said, entries.filter((item) => item.category === entry.category))) said = without(said, other);
  }
  const line = `${entry.label || category?.label || entry.category}: ${trimmed(entry.prompt)}.`;
  if (!said) return line;
  return `${said}${/[.!?:;,…"”]$/.test(said) ? "" : "."} ${line}`;
}

// ---- an entry at a place in a text -----------------------------------------------

// A word that what follows it belongs to: "wearing", "lit by". After one of
// these the entry's words carry the sentence on.
const JOINS = /(?<![\p{L}\p{N}])(?:a|an|the|in|into|inside|on|onto|at|with|without|of|by|from|under|over|near|behind|beside|through|to|and|or|as|like|is|are|wears|wearing|dressed|holding|showing|while)$/iu;
// Marks a place while the text around it is cut. Private use, so never typed.
const MARK = "\uE000";

/** A text without one span, and without the gap or the pair of commas that was
 *  only there for it. */
export function cut(text, start, end) {
  const before = text.slice(0, start).replace(/[ \t]+$/, "");
  const after = text.slice(end).replace(/^[ \t]+/, "");
  if (/,$/.test(before) && /^,/.test(after)) return before.slice(0, -1) + after.slice(1);
  return before + (before && after && !/\n$/.test(before) && !/^[\n.,;:!?)]/.test(after) ? " " : "") + after;
}

const inside = (words) => (SAFE_LEAD.test(words) ? words[0].toLowerCase() + words.slice(1) : words);

/**
 * A text with an entry's words at an offset -> `{text, caret}`, `caret` just
 * past them. An entry already in the text moves there instead of being said
 * twice, and in a category that takes one at a time the other one comes out.
 *
 * How it is written follows from where: a labelled sentence between sentences
 * and at the end, the bare words after a word that leads into them ("wearing
 * |"), and between commas anywhere else in a sentence.
 */
export function place(text, at, entry, category = null, entries = [entry]) {
  let said = `${text.slice(0, at)}${MARK}${text.slice(at)}`;
  const out = entries.filter((item) => item.id === entry.id || (category?.attach_mode === "single" && item.category === entry.category));
  for (const one of pills(said, out).reverse()) said = cut(said, one.start, one.end);
  const mark = said.indexOf(MARK);
  let before = said.slice(0, mark).replace(/[ \t]+$/, "");
  let after = said.slice(mark + 1).replace(/^[ \t]+/, "");
  const words = trimmed(entry.prompt);
  const label = entry.label || category?.label || entry.category;
  let body = `${label}: ${words}.`;
  if (!before || /(?:\n|[.!?…]["”'’)]*)$/.test(before)) {
    // Between sentences: as it is.
  } else if (/[,:;(–—-]$/.test(before) || JOINS.test(before)) {
    body = inside(words);
  } else if (!after || /^\n/.test(after)) {
    before += ".";
  } else if (/^[.!?…]/.test(after)) {
    before += after[0];
    after = after.slice(1).replace(/^[ \t]+/, "");
  } else {
    before += ",";
    body = `${inside(words)}${/^[,;:)]/.test(after) ? "" : ","}`;
  }
  const head = `${before}${before && !/\n$/.test(before) ? " " : ""}${body}`;
  const gap = /^[\n.,;:!?)]/.test(after) ? "" : " ";
  return { text: head + gap + after, caret: head.length + gap.length };
}

/** A text with another entry's words where one span of `pills` is, written the
 *  way that one was. */
export function swapped(text, span, entry) {
  const words = trimmed(entry.prompt);
  const body = span.labelled
    ? `${entry.label || entry.category}: ${words}${/[.]$/.test(span.source) ? "." : ""}`
    : /^\p{Ll}/u.test(span.source) ? inside(words) : words;
  return text.slice(0, span.start) + body + text.slice(span.end);
}

// ---- what belongs in an entry ----------------------------------------------------

/** The words of an entry that belong to another category, or to the person in
 *  the picture it was taken from: hair in an outfit, a coat in a pose. Each
 *  category ships its list (`strays`); one of the person's own has none. */
export function strays(prompt, kind) {
  const said = String(prompt ?? "");
  return (kind?.strays ?? []).filter((word) => new RegExp(`(?<![\\p{L}\\p{N}-])${escaped(word)}(?![\\p{L}\\p{N}-])`, "iu").test(said));
}

// ---- searching -------------------------------------------------------------------

const wordsOf = (text) => String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// Words that say nothing about which entry is meant.
const SMALL = new Set("a an the in on at of to and or with her his their him them it is for into from by as put make wearing some like look looks".split(" "));

/**
 * The rows a query means, best first. A row is an entry, or a style of the
 * atlas in an entry's shape. A word counts most in the title, then in the
 * tags, then in the words themselves, and from its start: "rain" finds
 * "raincoat". Among equals a pinned one leads, then the one used most.
 * -> `[{row, matched, points, of}]`, `of` the words that were looked for.
 */
export function search(rows, query, { category = "", subject = "" } = {}) {
  const asked = [...new Set(wordsOf(query))];
  const words = asked.filter((word) => !SMALL.has(word));
  const wanted = words.length ? words : asked;
  return rows.filter((row) => (!category || row.category === category)
      && (!subject || subject === "any" || !row.subject || row.subject === "any" || row.subject === subject))
    .map((row) => {
      const title = ` ${wordsOf(row.title).join(" ")}`, tags = ` ${wordsOf((row.tags ?? []).join(" ")).join(" ")}`;
      const said = ` ${wordsOf(`${row.prompt} ${row.more ?? ""}`).join(" ")}`;
      let matched = 0, points = 0;
      for (const word of wanted) {
        const at = ` ${word}`;
        const got = title.includes(at) ? 4 : tags.includes(at) ? 3 : said.includes(at) ? 1 : 0;
        if (got) { matched++; points += got; }
      }
      return { row, matched, points, of: wanted.length };
    })
    .filter((item) => !wanted.length || item.matched)
    .sort((a, b) => b.matched - a.matched || b.points - a.points
      || Number(Boolean(b.row.pinned)) - Number(Boolean(a.row.pinned)) || (b.row.uses ?? 0) - (a.row.uses ?? 0));
}

/** An entry there is that says nearly what a new one would, or null: most of
 *  the telling words of the shorter of the two are in the other. */
export function nearest(rows, { category, title, prompt }) {
  const telling = (text) => new Set(wordsOf(text).filter((word) => word.length > 2 && !SMALL.has(word)));
  const alike = (a, b) => {
    const small = Math.min(a.size, b.size);
    return small < 2 ? 0 : [...a].filter((word) => b.has(word)).length / small;
  };
  const name = telling(title), words = telling(prompt);
  let best = null, most = 0;
  for (const row of rows) {
    if (row.category !== category) continue;
    const score = Math.max(alike(words, telling(row.prompt)), alike(name, telling(row.title)) * 0.85);
    if (score > most) { most = score; best = row; }
  }
  return most >= 0.75 ? best : null;
}
