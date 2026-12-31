// What a swap runs on: the files, the turbo LoRA, the sampler row and the size.
//
// The bench opens on the shot's own, and works on a copy: nothing changed here
// is written back to the node or to what this machine remembers. Two places to
// start from, one press each. The shot's is what the person already chose. The
// author's is what the swap LoRA was published with, for when the shot's gives
// a worse swap.
//
// A shot has none to give where it is on another family, or where the bench was
// opened without one. Then it is the files H3 last ran on here and the author's
// row, and the rail says so.

import { uiSetting } from "./api.js";
import { el, fileFace } from "./dom.js";
import { t } from "./i18n.js";
import { adoptWeights, catalogDevices, catalogFiles, catalogFolder, refreshCatalog, weightDevicePill } from "./models.js";
import { openChoicePopover, stepperPill } from "./pills.js";
import { samplingBar } from "./sampling.js";
import * as S from "./state.js";
import { looksTurbo, NO_LORA, openTurboChoice } from "./turbo.js";
import { openWeightChoice } from "./weights.js";

const FAMILY = "h3";
/** What a swap loads. It always samples on Ref2VA, whatever the shot routes to. */
const CHECKPOINT = "ref2va";
const FILES = [CHECKPOINT, "clip", "vae"];
const MACHINE = ["attention", "sla_sparsity", "chunk_ffn", "fp16_accumulation"];

const copy = (value) => JSON.parse(JSON.stringify(value));
/** H3's row, less VDN: a stage is a transformer no swap LoRA was made for. */
const fields = () => S.widgetsOf(FAMILY).filter((w) => ["sampler", "accel"].includes(w.group) && w.id !== "vdn");
const blankRow = () => Object.fromEntries(fields().map((w) => [w.id, w.default]));

/** An H3 `models` block with its empty slots filled the way a node fills them. */
function filled(models) {
  const own = S.parseModels(models ? copy(models) : null, FAMILY);
  // One card and no route: the pass has no Ray path and one checkpoint.
  own.backend = "default";
  own.route = "auto";
  adoptWeights({ family: FAMILY, models: own });
  return own;
}

const usable = (entry) => !entry.modes?.length || entry.modes.includes(CHECKPOINT);
const enabled = (entry) => entry.enabled !== false && (Number(entry.strength ?? 1) || 0) !== 0;

/** The turbo LoRA a shot wears: the switch's, or one put on the stack by hand,
 *  whose step count means nothing without it. */
function turboOf(piece) {
  const worn = [...(piece.loras ?? []), ...(piece.segments ?? []).flatMap((segment) => segment.loras ?? [])].filter(enabled);
  const own = piece.turbo?.on && piece.turbo.lora;
  return worn.find((entry) => entry.name === own) ?? worn.find((entry) => looksTurbo(entry.name)) ?? null;
}

/** The recipe's author's half of a setup, over the machine's half of `row`. */
export function authors(recipe, row = {}) {
  const machine = Object.fromEntries(MACHINE.filter((name) => row[name] !== undefined).map((name) => [name, row[name]]));
  const distill = recipe?.distill;
  return {
    row: { ...blankRow(), ...machine, ...(recipe?.row ?? {}) },
    distill: distill ? { name: distill.name, strength: distill.strength } : null,
  };
}

/**
 * The setup a bench opens on. -> `{models, row, distill, edge, why}`
 *
 * `shot` is `{piece, value}`: the piece's blob and its sampler row's reader.
 * `why` is what of the shot's could not be used, for the rail, or null.
 */
export function opening(shot, recipe, status) {
  const piece = shot?.piece;
  if (!piece || S.pieceFamily(piece) !== FAMILY) {
    return {
      models: filled(null), ...authors(recipe, (uiSetting("accel", {}) ?? {})[FAMILY]), edge: status.short_edge,
      why: piece ? "family" : "none",
    };
  }
  const row = Object.fromEntries(fields().map((w) => [w.id, shot.value(w.id, w.default)]));
  const [least, most] = status.edges;
  const out = {
    models: filled(piece.models), edge: Math.max(least, Math.min(most, S.sampleEdge(piece) || status.short_edge)),
  };
  const turbo = turboOf(piece);
  const vdn = S.vdnOn(FAMILY, shot.value);
  if (vdn || (turbo && !usable(turbo))) {
    return { ...out, ...authors(recipe, row), why: vdn ? "vdn" : "turbo" };
  }
  return { ...out, row, distill: turbo ? { name: turbo.name, strength: Number(turbo.strength ?? 1) } : null, why: null };
}

const WHY = {
  none: "Not opened from a shot, so these are the files H3 last ran on here and the LoRA author's sampler settings.",
  family: "This shot is not on H3, which a swap runs on. So these are the files H3 last ran on here and the LoRA author's sampler settings.",
  vdn: "The shot runs on VDN-H3, which a swap cannot. So the sampler settings are the LoRA author's.",
  turbo: "The shot's turbo LoRA is not for Ref2VA, which a swap runs on. So the sampler settings are the LoRA author's.",
};

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The part two setups are compared by, in one order. */
const made = ({ row, distill }) => [Object.entries(row).sort(), distill];
export const isAuthors = (run, recipe) => same(made(run), made(authors(recipe, run.row)));
const isOpening = (run, start) => same(made(run), made(start)) && run.edge === start.edge && same(run.models, start.models);

/** The files the render would be refused without, as labels. */
export const lackingFiles = (run) => FILES.filter((field) => !run.models[field])
  .map((field) => t(S.modelLabels(FAMILY)[field]));

/** What of a setup goes to the server, and into what a render is told apart by. */
export const asked = (run) => copy({
  models: S.serializedModels(run.models, FAMILY), sampling: run.row, distill: run.distill, short_edge: run.edge,
});

/**
 * The rail's controls for a setup.
 *
 * @param {object} spec
 * @param {object} spec.run       the setup, changed in place
 * @param {object} spec.start     what it opened on, for the way back
 * @param {boolean} spec.shot     whether `start` is a shot's
 * @param {object} spec.recipe    the swap recipe's row out of the status
 * @param {object} spec.status    the server's answer: lists and edges
 * @param {() => void} spec.onChange
 */
export function setupControls({ run, start, shot, recipe, status, onChange }) {
  const labels = S.modelLabels(FAMILY);
  const hints = S.modelHints(FAMILY);
  const none = t(NO_LORA);
  const author = isAuthors(run, recipe);
  const opened = isOpening(run, start);
  const preset = (on, text, title, go) => el("button", {
    class: `mmc-bn-opt${on ? " on" : ""}`, "aria-pressed": on, text, title, onclick: () => { go(); onChange(); },
  });
  const row = (name, button, extra = null, missing = false) => el("div", { class: `mmc-weight-row mmc-sw-file${missing ? " missing" : ""}` }, [
    el("span", { class: "mmc-weight-name", text: name }), button, extra,
  ].filter(Boolean));
  const file = (field) => {
    const chosen = run.models[field];
    const label = t(labels[field]);
    return row(label, el("button", {
      class: `mmc-weight-file${chosen ? "" : " empty"}`, "data-slot": field,
      title: [chosen, t(hints[field])].filter(Boolean).join("\n"), text: chosen ? null : t("not set"),
      onclick: (event) => {
        refreshCatalog();
        const files = catalogFiles()[field] ?? [];
        openWeightChoice(event.currentTarget, {
          kind: catalogFolder(field), title: label, value: chosen, options: files,
          onPick: (picked) => { run.models[field] = picked; onChange(); },
        });
      },
    }, fileFace(chosen)), S.deviceFields(FAMILY).includes(field) ? weightDevicePill({
      pins: run.models.devices, field, label, devices: catalogDevices(), onChange,
    }) : null, !chosen);
  };
  // The row draws itself off widgets, for the lists a node's schema holds.
  const widgets = Object.fromEntries(fields().map((w) => [w.id, { value: w.default, options: { values: status.lists[w.id] ?? [] } }]));
  const [least, most, step] = status.edges;
  return [
    el("div", { class: "mmc-bn-opts", role: "group", "aria-label": t("Settings from") }, [
      shot ? preset(opened, t("The shot's"), t("The files, sampler settings and size of the shot this was opened from."),
        () => Object.assign(run, copy(start))) : null,
      preset(author, t("The LoRA author's"), t("The sampler settings and turbo LoRA the swap LoRA was published with. The files and the size stay."),
        () => Object.assign(run, authors(recipe, run.row))),
    ].filter(Boolean)),
    start.why && !(shot && !opened) ? el("p", { class: "mmc-sw-hint", text: t(WHY[start.why]) }) : null,
    author && recipe?.distill?.fallback ? el("p", { class: "mmc-sw-hint",
      text: t("{file} stands in for the swap's own turbo LoRA.", { file: recipe.distill.name.split(/[\\/]/).pop() }) }) : null,
    el("div", { class: "mmc-sw-setup" }, [
      ...FILES.map(file),
      row(t("Turbo LoRA"), el("button", {
        class: `mmc-weight-file${run.distill ? "" : " empty"}`, "data-slot": "distill",
        title: t("The LoRA that lets it run in few steps. Without one, use the steps the checkpoint itself needs."),
        text: run.distill ? null : t("none"),
        onclick: (event) => openTurboChoice(event.currentTarget, {
          includeNone: NO_LORA, value: run.distill?.name ?? none,
          onPick: (picked) => {
            run.distill = picked === none ? null
              : { name: picked, strength: picked === recipe?.distill?.name ? recipe.distill.strength : S.turboStrength(picked, FAMILY) };
            onChange();
          },
        }),
      }, fileFace(run.distill?.name))),
      row(t("Precision"), el("button", {
        class: "mmc-weight-file", text: run.models.dtype,
        onclick: (event) => openChoicePopover(event.currentTarget, {
          title: t("Precision"), options: S.MODEL_DTYPES, value: run.models.dtype,
          onPick: (picked) => { run.models.dtype = picked; onChange(); },
        }),
      })),
    ]),
    samplingBar({
      widgets, family: FAMILY, borrowed: true,
      value: (name, fallback) => run.row[name] ?? fallback,
      set: (name, value) => { run.row = { ...run.row, [name]: value }; onChange(); },
      trailing: [
        run.distill ? stepperPill({
          value: Number(run.distill.strength), min: 0, max: 2, step: 0.05, width: "52px",
          title: t("How strongly the turbo LoRA is applied."),
          format: (n) => t("turbo {n}", { n: n.toFixed(2) }),
          onChange: (next) => { run.distill = { ...run.distill, strength: next }; onChange(); },
        }) : null,
        stepperPill({
          value: run.edge, min: least, max: most, step, width: "56px",
          title: t("The short side of the whole clip's swap. The test stays small."),
          format: (n) => `${n} px`,
          onChange: (next) => { run.edge = next; onChange(); },
        }),
      ].filter(Boolean),
    }),
  ].filter(Boolean);
}
