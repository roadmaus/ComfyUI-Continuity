// What each combination of checkpoint and LoRAs was last rendered at.
//
// Comparing two checkpoints, or the same one under two LoRAs, means a different
// step count and cfg for each, and the sampler row holds one set of numbers.
// Switching family has always put the row away and brought the other one back
// (`state.setFamily`); swapping a file *inside* a family moves nothing, so the
// numbers that worked on the last one were simply gone. This remembers them.
//
// **A queue is what writes it.** Not every turn of a dial: a row halfway through
// being dialled is not an answer, and the last thing sent to the sampler is. The
// same event, and the same hook, as `seedmemory.js`.
//
// **It offers and never applies.** Running two checkpoints at one set of numbers
// is a comparison somebody may be in the middle of, and steps that moved under
// them would spoil it without saying so.
//
// A setup is read through the preset capture, off a node and off a finished file
// alike (`setupOfData`), so the gallery's label, the recent list and the pill on
// the row all mean the same thing by "the same setup".

import { api } from "../../../scripts/api.js";
import { renderSetups } from "./api.js";
import { stillFamily } from "./manifest.js";
import * as P from "./presets.js";
import * as S from "./state.js";
import { t } from "./i18n.js";

const FILE = "continuity.setups.json";
const KEY = "continuity-setups";

/** How many setups are kept beside the starred ones. */
export const MAX_SETUPS = 30;

/** The sections of a preset a setup is. */
const SECTIONS = ["weights", "speed", "loras"];

// The fields that say how this card runs a model rather than what comes out:
// `sampling.MACHINE` on the other side. Never offered, never put back.
const MACHINE = new Set(["attention", "sla_sparsity", "chunk_ffn", "fp16_accumulation"]);

const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

/** A file's own name, without its folder or its extension. */
export const shortName = (name) => String(name).split(/[\\/]/).pop()
  .replace(/\.(safetensors|sft|gguf|ckpt|pt|pth|bin)$/i, "");

const inForce = (loras) => (loras ?? []).filter((entry) => entry?.name
  && entry.enabled !== false && Math.round((Number(entry.strength ?? 1) || 0) * 100) !== 0);

/** The checkpoint files a setup is about. The encoder and the VAEs are not in
 *  it: nobody is comparing those. */
function checkpointFiles({ scope, family, models, turbo }) {
  if (scope === "prestage") {
    // Krea 2 ships its distillation as a checkpoint of its own, and that is the
    // file loaded while the switch is on without a LoRA (`krea2/still.py`).
    const swapped = turbo?.on && !turbo.lora && S.turboOfArch(family)?.checkpoint;
    return [models?.[swapped ? "turbo_model" : "model"]].filter(Boolean);
  }
  const routed = S.checkpointsOf(family);
  const route = models?.route;
  const slots = routed.includes(route) ? [route]
    : routed.length ? routed : S.modelFields(family).slice(0, 1);
  return slots.map((slot) => models?.[slot]).filter(Boolean);
}

const widgetsFor = (scope, family) =>
  (scope === "prestage" ? stillFamily(family).widgets : S.widgetsOf(family));

/**
 * One setup, off whatever holds the parts. -> `{key, base, scope, family, files,
 * turbo, loras, row}`.
 *
 * `key` names the combination: the family, the files, whether turbo is on, and
 * which LoRAs are in force. Not their strengths, or every nudge of a slider
 * would be a setup nobody had run before. `base` is the same without the LoRAs,
 * which is what "the nearest one" is found by.
 *
 * The row is filled in with the family's defaults: a field nobody touched is
 * absent from the blob, and absent has to compare equal to the default it means.
 */
function setupOf({ scope, family, models, turbo, loras, quality }, value) {
  const fields = Object.keys(scope === "prestage" ? S.stillRowFields(family)
                                                  : S.samplingFields(family));
  const defaults = Object.fromEntries(widgetsFor(scope, family).map((w) => [w.id, w.default]));
  const row = {};
  for (const name of fields) {
    if (MACHINE.has(name)) continue;
    // Ideogram's quality is the blob's own field, beside the row and not in it.
    const held = name === "quality" && quality ? quality : value(name, defaults[name]);
    if (held !== undefined && held !== null) row[name] = held;
  }
  const files = checkpointFiles({ scope, family, models, turbo });
  // A VDN stage changes what samples, so it is one of the files rather than one
  // of the numbers.
  if (row.vdn && row.vdn !== "off") files.push(row.vdn);
  const worn = new Map(inForce(loras).map((entry) => [entry.name, entry]));
  const base = JSON.stringify([scope, family, files, Boolean(turbo?.on)]);
  return {
    key: JSON.stringify([base, [...worn.keys()].sort()]),
    base, scope, family, files,
    turbo: Boolean(turbo?.on),
    loras: [...worn.values()].map(({ name, strength }) => ({ name, strength: Number(strength ?? 1) })),
    row,
  };
}

/** A piece's lone shot keeps its LoRAs on the shot; a strip's shots are theirs. */
const loneLoras = (segments) => ((segments ?? []).length === 1 ? segments[0].loras ?? [] : []);

export const setupOfPiece = (timeline, io) => setupOf({
  scope: "piece", family: S.pieceFamily(timeline), models: timeline.models, turbo: timeline.turbo,
  loras: [...(timeline.loras ?? []), ...loneLoras(timeline.segments)],
}, io.value);

export const setupOfStill = (state, io) => setupOf({
  scope: "prestage", family: state.arch, models: state.models?.[state.arch],
  turbo: state.turbo?.[state.arch], loras: state.loras, quality: state.quality,
}, io.value);

/** The same off a preset body, which is what a node's capture and a finished
 *  file both come to (`presets.captureFromRender`). */
export function setupOfData(data, scope) {
  const value = (name, fallback) => data.speed?.row?.[name] ?? fallback;
  if (scope === "prestage") {
    const arch = data.weights?.arch;
    return setupOf({ scope, family: arch, models: data.weights?.models?.[arch],
                     turbo: data.speed?.turbo?.[arch], loras: data.loras,
                     quality: data.weights?.quality }, value);
  }
  return setupOf({ scope: "piece", family: data.speed?.family, models: data.weights,
                   turbo: data.speed?.turbo,
                   loras: [...(data.loras ?? []), ...loneLoras(data.strip?.segments)] }, value);
}

/**
 * What it takes to put a setup back, cut out of a preset body: the files, the
 * stack, the switch and the whole row, defaults written out. Without those, a
 * field the setup left alone would keep whatever the node holds now.
 *
 * A still's block carries every family's files and switches. Only its own go
 * in, or putting a Krea setup back would also undo what was picked for Ideogram.
 */
export function setupBody(data, scope) {
  const setup = setupOfData(data, scope);
  const row = { ...setup.row };
  if (scope !== "prestage") {
    const { devices, ...weights } = clone(data.weights) ?? {};
    return { scope: "piece", family: setup.family, weights,
             loras: clone(data.loras) ?? [], shotLoras: clone(loneLoras(data.strip?.segments)),
             speed: { turbo: clone(data.speed?.turbo), family: setup.family, row } };
  }
  const arch = setup.family;
  const { devices, ...side } = clone(data.weights?.models?.[arch]) ?? {};
  delete row.quality;
  return { scope, family: arch,
           weights: { arch, quality: data.weights?.quality,
                      models: { [arch]: side, dtype: data.weights?.models?.dtype ?? "default" } },
           loras: clone(data.loras) ?? [],
           speed: { turbo: { [arch]: clone(data.speed?.turbo?.[arch]) }, row } };
}

// ---- putting one back -------------------------------------------------------

/** Onto a piece, in place; the caller commits. The family has already been
 *  switched where it had to be. Which card each slot runs on stays as it is:
 *  that is about this machine today. */
export function applySetupToPiece(body, timeline, io) {
  const devices = timeline.models?.devices;
  P.applyToPiece({ ...body, weights: { ...body.weights, ...(devices ? { devices } : {}) } },
                 SECTIONS, timeline, io);
  const shot = clone(body.shotLoras) ?? [];
  if (timeline.segments?.length === 1) {
    timeline.segments[0].loras = shot;
    return;
  }
  // A strip's shots keep the LoRAs they were each given, so what a lone shot
  // wore goes on the stack they all share.
  const held = new Set(timeline.loras.map((entry) => entry.name));
  timeline.loras.push(...shot.filter((entry) => !held.has(entry.name)));
}

/** Onto a pre-stage already switched to the setup's arch. */
export function applySetupToStill(body, state, io) {
  const arch = body.family;
  const live = state.models[arch] ?? {};
  // The setup's files and no others, so a slot it left empty comes back empty.
  const side = { devices: live.devices ?? {}, ...body.weights.models[arch] };
  P.applyToPreStage({
    ...body,
    weights: { ...body.weights, models: { ...body.weights.models, [arch]: side } },
    speed: { ...body.speed, turbo: { ...state.turbo, ...body.speed.turbo } },
  }, SECTIONS, state, io);
}

// ---- the memory -------------------------------------------------------------

let held = null;       // [record], newest first, once read
let reading = null;

/** The setups this machine has run, newest first, or null before they are read. */
export const setups = () => held;

const tidy = (raw) => (Array.isArray(raw?.setups) ? raw.setups : [])
  .filter((row) => typeof row?.key === "string" && row.row && row.body);

export function loadSetups() {
  reading ??= (async () => {
    let raw = null;
    try {
      const response = await api.getUserData(FILE);
      if (response.status === 200) raw = await response.json();
    } catch {
      try { raw = JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { /* fresh */ }
    }
    held = tidy(raw);
    return held;
  })();
  return reading;
}

function store() {
  // Counted by family, so a long run on one does not empty the others' lists.
  const kept = new Map();
  held = held.filter((row) => {
    if (row.star) return true;
    const shelf = `${row.scope}/${row.family}`;
    kept.set(shelf, (kept.get(shelf) ?? 0) + 1);
    return kept.get(shelf) <= MAX_SETUPS;
  });
  const body = { version: 1, setups: held };
  try { localStorage.setItem(KEY, JSON.stringify(body)); } catch { /* quota */ }
  // Fire and forget, as the picker's stars are.
  Promise.resolve(api.storeUserData(FILE, body, { stringify: true })).catch(() => {});
}

export async function starSetup(key, on) {
  await loadSetups();
  const row = held.find((entry) => entry.key === key);
  if (!row) return;
  row.star = on;
  store();
}

export async function forgetSetup(key) {
  await loadSetups();
  held = held.filter((row) => row.key !== key);
  store();
}

export async function clearSetups() {
  held = [];
  reading = Promise.resolve(held);
  try { localStorage.removeItem(KEY); } catch { /* nothing there */ }
  try { await api.deleteUserData?.(FILE); } catch { /* already gone */ }
}

// The row an offer replaced, by node, so taking one can be taken back.
const REPLACED = new WeakMap();

/**
 * Keep what a node was just queued with.
 *
 * @param {object} host  what a preset target's `setup()` answers, from either
 *   node body: `{id, scope, setup(), data(), setRow(row), use(body)}`
 */
export async function rememberSetup(host) {
  const data = host.data();
  const record = { ...setupOfData(data, host.scope), body: setupBody(data, host.scope), at: Date.now() };
  REPLACED.delete(host.id);
  // Waited for after the node was read, so what is kept is what was queued.
  await loadSetups();
  record.star = held.some((row) => row.key === record.key && row.star);
  held = [record, ...held.filter((row) => row.key !== record.key)];
  store();
}

// ---- the offer --------------------------------------------------------------

const same = (a, b) => (typeof a === "number" && typeof b === "number"
  ? Math.abs(a - b) < 1e-6 : a === b);

/** The fields two rows both have and disagree on, as the first one's values. */
function differing(from, now) {
  return Object.fromEntries(Object.entries(from)
    .filter(([name, value]) => name !== "vdn" && name in now && !same(value, now[name])));
}

/**
 * What the row offers back, or null. -> `{kind, row}`.
 *
 * `last`: this very setup was run before, at other numbers. `near`: this one
 * was not, but its checkpoint was, under other LoRAs. `undo`: an offer was just
 * taken, and this is what it replaced.
 */
export function offerFor(host) {
  if (!held) return null;
  const now = host.setup();
  const exact = held.find((row) => row.key === now.key);
  const from = exact ?? held.find((row) => row.base === now.base);
  if (from) {
    const row = differing(from.row, now.row);
    if (Object.keys(row).length) return { kind: exact ? "last" : "near", row };
  }
  const replaced = REPLACED.get(host.id);
  if (replaced?.key === now.key) {
    const row = differing(replaced.row, now.row);
    if (Object.keys(row).length) return { kind: "undo", row };
  }
  return null;
}

export function takeOffer(host, offer) {
  const now = host.setup();
  REPLACED.set(host.id, { key: now.key, row: now.row });
  host.setRow(offer.row);
}

// ---- the setups of finished renders ----------------------------------------

// path -> {mtime, made}, for as long as the page is open. `made` is null for a
// file that does not say.
const MADE = new Map();

/** What made a listed render, null where it does not say, undefined unread. */
export function madeWith(asset) {
  const known = MADE.get(asset.path);
  return known && known.mtime === asset.mtime ? known.made : undefined;
}

/** Read the setups of some listed renders. One that cannot be read is written
 *  down as saying nothing, so a page is never asked about twice. */
export async function readMade(assets) {
  const metas = await renderSetups(assets.map((asset) => asset.path)).catch(() => ({}));
  for (const asset of assets) {
    let made = null;
    try {
      if (metas[asset.path]) {
        const { scope, data } = P.captureFromRender(metas[asset.path], asset);
        const setup = setupOfData(data, scope);
        const texts = [data.prompt, ...(data.strip?.segments ?? [])].map((text) => text?.prompt ?? "");
        made = { setup, words: [filesLine(setup), familyLabel(setup), numbersLine(setup), ...texts]
          .join(" ").toLowerCase() };
      }
    } catch { /* not a render these nodes could have made */ }
    MADE.set(asset.path, { mtime: asset.mtime, made });
  }
}

// ---- saying one -------------------------------------------------------------

/** A row in words: the count and the cfg by name, the sampler by its own, and
 *  anything else under the label its family gave it. */
export function rowWords(row, { scope, family }, { only = null } = {}) {
  const labels = Object.fromEntries(widgetsFor(scope, family).map((w) => [w.id, w.label ?? w.id]));
  return Object.entries(row).filter(([name]) => !only || only.includes(name)).map(([name, value]) => {
    if (name === "steps") return t("{n} steps", { n: value });
    if (name === "cfg") return `cfg ${value}`;
    if (["sampler_name", "scheduler"].includes(name)) return String(value);
    if (name === "quality") return t(String(value));
    if (value === true) return t(labels[name]);
    if (value === false) return t("{label} off", { label: t(labels[name]) });
    return `${t(labels[name])} ${value}`;
  });
}

const MAIN = ["quality", "steps", "cfg", "sampler_name", "scheduler"];

/** The family as its own pill calls it. */
export const familyLabel = ({ scope, family }) => t((scope === "prestage"
  ? S.PRESTAGE_ARCH_LABEL[family] : S.FAMILY_LABEL[family]) ?? family);

/** Which files, as one line: the checkpoints, then what is worn over them. */
export function filesLine(setup, { strengths = true } = {}) {
  const base = setup.files.map(shortName).join(" / ") || familyLabel(setup);
  return [base, ...setup.loras.map(({ name, strength }) =>
    (strengths ? `${shortName(name)} ${Math.round(strength * 100) / 100}` : shortName(name)))].join(" + ");
}

/** The numbers, as one line. */
export const numbersLine = (setup) => [...rowWords(setup.row, setup, { only: MAIN }),
                                       ...(setup.turbo ? [t("turbo")] : [])].join(" · ");
