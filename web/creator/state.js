// The UI's model of creator_data, and the rules the backend will enforce anyway.
// Mirrors compile.py: it validates here so the user sees the problem while
// editing rather than at queue time, but compile.py stays authoritative.

import { VIDEO_RULES, featherGrid, framesForSeconds, secondsForFrames,
         matchSeconds, resolveCanvas, rulesFor } from "./canvas.js";
import { resolve as resolveVariations } from "./variations.js";
import { DEFAULT_STILL_ARCH, DEFAULT_VIDEO_FAMILY, STILL_ARCHES,
         UPSCALERS, VIDEO_FAMILIES, castFamily, family as anyFamily, stillFamily, upscaler, videoFamily } from "./manifest.js";
import { t } from "./i18n.js";
import { parseScreens, serializeScreens } from "./screenspec.js";
// Where files land is not in the blob any more — it is a preference of this
// machine, in `settings.js`, so a shared workflow does not carry one person's
// folder names onto another person's disk.

// What a fresh card is worth. Mirrors `compile._duration_seconds`' default, and
// is what `addSegmentRefusal` weighs against the frame budget.
export const DEFAULT_DURATION_S = 6;

// ---- which family renders the piece -----------------------------------------
//
// A piece names its family the way it names its canvas: one field, at piece
// level, because the segments are concatenated at the end and cannot come out
// of two architectures any more than they can come out two sizes. Mirrors
// `compile.piece_family` — including its forgiveness, which is `videoFamily`'s.
//
// Every block a control reads off a family — the reference grammar, the weight
// slots, the routing table, the turbo declarations, the pre-stage's still —
// has an accessor here taking a family id, and a constant beside it bound to
// the default family under the name the readers already spell. The constants
// are what the H3-shaped UI still reads; the accessors are what a control
// becomes when it is taught to ask the piece which family it is drawing.

export { VIDEO_FAMILIES, DEFAULT_VIDEO_FAMILY };

/** The id a piece renders with, validated. An absent or unknown one is the
 *  default — see `compile.piece_family` for why an unrecognised id is a piece
 *  to draw rather than a blob to refuse.
 *
 *  **A missing *piece* is not an absent family, and does not get the default.**
 *  The two used to give the same answer, and that made a whole class of caller
 *  bug invisible: a host that reached through `mmcBody` for the wrong property
 *  — `.state` on a piece node, where the blob is `.timeline` — got `undefined`,
 *  and got a confident "MiniMax H3" back. The fullscreen bar shipped that way
 *  and drew H3 over every LTX 2.5 shot without ever looking broken. Refusing is
 *  `manifest.family`'s own rule one level up: an unknown id is a bug rather
 *  than a state, and so is a piece that is not there. */
export const pieceFamily = (piece) => {
  if (!piece) {
    throw new Error("pieceFamily: no piece. A piece node keeps its blob on "
                  + "`mmcBody.timeline`; only a pre-stage keeps one on `.state`.");
  }
  return VIDEO_FAMILIES.includes(piece.family) ? piece.family : DEFAULT_VIDEO_FAMILY;
};

/** That family's whole manifest. Refuses a missing piece for `pieceFamily`'s
 *  reason, which is the whole point of routing through it rather than reaching
 *  past it to `videoFamily(piece?.family)` as this used to. */
export const familyOf = (piece) => videoFamily(pieceFamily(piece));

/** What the family pill calls each choice, and what it says about it — the
 *  families' own strings, translation keys like any written in source. */
export const FAMILY_LABEL = Object.fromEntries(
  VIDEO_FAMILIES.map((id) => [id, videoFamily(id).label]));
export const FAMILY_DESCRIPTION = Object.fromEntries(
  VIDEO_FAMILIES.map((id) => [id, videoFamily(id).description]));

// The blocks, by family id. One line each, so that "what does a control need
// from a family" stays a list rather than a habit of reaching into `.manifest`
// from wherever the question came up.
export const referenceOf = (id) => videoFamily(id).reference;
/** Any family's, not only a video family's: a LoRA on a cast member is filed
 *  under the family it was hung for, and a still family's slots have to
 *  answer "which checkpoints" with their own (none routed) rather than with
 *  H3's through `videoFamily`'s forgiveness. */
export const weightsOf = (id) =>
  (VIDEO_FAMILIES.includes(id) ? videoFamily(id) : anyFamily(id)).weights ?? [];

/** What a family with one checkpoint routes between: nothing. A `routes` block
 *  describes a standing choice among a family's *routed* slots, and LTX 2.5
 *  ships one transformer, so its manifest declares none rather than a control
 *  offering a single option. "auto" is what every reader already spells for
 *  "follow the mode", and with nothing to follow it to it stays there — which
 *  is why `serializeModels` writes no `route` key for such a family at all. */
const NO_ROUTING = { options: ["auto"], default: "auto" };
export const routesOf = (id) => videoFamily(id).routes ?? NO_ROUTING;
export const modesOf = (id) => videoFamily(id).modes;
export const turboOf = (id) => videoFamily(id).capabilities.turbo;

/** Whether this family can sample through Raylight's Ray workers. Declared by
 *  the family rather than assumed, and false for every family that does not say
 *  so: the switch would otherwise offer a graph nothing can build. */
export const raylightOf = (id) => videoFamily(id).capabilities.raylight === true;
/** How this family takes a ControlNet guide, or undefined where it has no
 *  answer at all. `method` is the whole of the difference between the two that
 *  exist: `branch` loads a control model beside the checkpoint and puts it on
 *  the conditioning, `native` means the weights read a tracing arriving in an
 *  ordinary picture slot and there is nothing to load. Absent on a core without
 *  the family's apply node — see the manifest — so the pill is not drawn rather
 *  than drawn over a render that would fail at queue time. */
export const controlOf = (id) => videoFamily(id).capabilities.control;

/** What a family lets a LoRA entry carry beyond its strength — the manifest's
 *  `capabilities.lora`. Looked up on the family itself, image families
 *  included: the video fallback would answer for H3 on a Krea or Ideogram
 *  stack, and put a soundtrack slider on a still. */
const loraCapsOf = (id) => {
  try { return anyFamily(id).capabilities?.lora ?? {}; } catch { return videoFamily(id).capabilities?.lora ?? {}; }
};

/** Whether this family's LoRAs can be held off the soundtrack — see the same
 *  entry in `families/h3/manifest.py` for why it is a fact about the family. */
export const loraAudioOf = (id) => Boolean(loraCapsOf(id).audio);

/** Whether this family patches a LoRA onto a second, unconditional checkpoint
 *  at a weight of its own — Ideogram 4's pair; see `families/ideogram4`. */
export const loraUncondOf = (id) => Boolean(loraCapsOf(id).uncond);

/** How a family runs a second pass, or a falsy value where it has none.
 *
 *  Declared as *what kind* rather than as a flag because the two families do
 *  genuinely different things: H3 re-encodes the request at the target canvas
 *  and samples again, so its target is the resolution slider's; LTX runs a
 *  trained latent upscaler, so its target is the first pass times a factor the
 *  model fixed. A control that said "refined up to this size" for both would
 *  be right about one of them. */
export const refineOf = (id) => videoFamily(id).capabilities?.refine;

/** What the prompt refiner's template pill offers for a family, as
 *  `{name, help}` in the order the chips are drawn, "auto" first.
 *
 *  The pill used to carry one hardcoded list, which was the default family's
 *  five modes — so a piece on any other family was offered templates its
 *  refiner does not have and, worse, was rewritten into that family's prompt
 *  form. What a rewrite looks like is a statement about what a checkpoint was
 *  trained to read, so the names and the copy travel in the manifest and the
 *  server resolves a pin against the same list. */
export const templatesOf = (id) => templateFamily(id).prompt?.templates ?? [];

/** Whose manifest a template pill reads. A pre-stage on an image family asks
 *  by that family's own id, and the still prompting's templates are served on
 *  it (`manifest.with_still_templates`) — forgiving it to the default video
 *  family, as `videoFamily` would, put H3's five modes on a Krea still. An id
 *  nobody declares still gets the video default, for `videoFamily`'s reason. */
const templateFamily = (id) => {
  try { return anyFamily(id); } catch { return videoFamily(id); }
};
export const widgetsOf = (id) => videoFamily(id).widgets;

/** Whether a family declares a capability at all. Bidirectional by design: a
 *  new family may *have* things H3 lacks (LTX's duration predictor), and H3
 *  lacks things a later one has, so a capability-gated control asks rather
 *  than branching on an id. */
export const canDo = (piece, capability) =>
  Boolean(familyOf(piece).capabilities?.[capability]);

/** The whole of a capability's declaration, or null. `canDo` answers whether
 *  there is one; this is for a control that needs what it says. */
export const capabilityOf = (piece, capability) =>
  familyOf(piece).capabilities?.[capability] ?? null;

/** The chips a cutout would destroy the meaning of — there the background *is*
 *  the reference. Mirrors `cutout.KEEPS_BACKGROUND`. */
export const KEEPS_BACKGROUND = ["scene", "style"];

/** Whether cutting this picture out would leave the reference intact. -> bool.
 *
 *  Asked per picture and answered by its chip: a `scene` reference cites where
 *  something was photographed and a `style` one cites how it looks, and both
 *  live in exactly the pixels a matte throws away. Everything else — `full`
 *  included, which means "this whole picture is a reference to something" — is a
 *  subject the render wants and a background it does not. Mirrors
 *  `cutout.wanted`, which is the backend's copy of the same list. */
export const canCut = (takes) => !KEEPS_BACKGROUND.includes(takes ?? "full");

/** Whether this asset is a plate — a picture the picker made out of pictures.
 *  A plate carries its panels; an ordinary attachment is one photograph and
 *  carries none. See `creator/plate.py`. */
export const isPlate = (asset) => Boolean(asset?.panels?.length);

/** Every handle a piece has spoken for, plates' panels included.
 *
 *  Panels are citable and the cast claims them, so they are handles in exactly
 *  the sense `nextHandle` has to avoid — a plate holding `@img-2` and a loose
 *  attachment called `@img-2` is a prompt with two answers, and `compile.py`
 *  refuses the blob rather than picking one. */
export function takenHandles(state) {
  const taken = new Set();
  for (const asset of state?.assets ?? []) {
    taken.add(asset.handle);
    for (const panel of asset.panels ?? []) taken.add(panel.handle);
  }
  return taken;
}

/**
 * What the picker needs to build a plate for this piece, or null where it
 * cannot build one at all.
 *
 * The three things it cannot work out for itself: which grey the family lays
 * its panels on, whether a fresh pick starts out cut (`declare.CUTOUT_DEFAULT`
 * — on for LTX 2.5, whose panels are ingredients rather than photographs; off
 * for H3, where every piece ever saved was rendered against whole pictures),
 * and which background-removal model the weights control names. The last of
 * those comes off the capability's own `slot`, so the matte the picker takes is
 * the file the node says it uses rather than a field name guessed here.
 *
 * The canvas is the caller's, because the sheet is built at the size the shot
 * generates at.
 *
 * The model may be empty, and that is not a reason to refuse the plate: laying
 * two pictures out side by side needs no matte at all, and the missing weight
 * is only reported when the scissors are actually pressed.
 */
/** The next free `<prefix>-N`, marking it taken. Shared by the two numbering
 *  schemes a plate can land in — `img-N` on a card, `ref-N` in a pool. */
function nextIn(taken, prefix) {
  for (let n = 1; ; n += 1) {
    const handle = `${prefix}-${n}`;
    if (!taken.has(handle)) { taken.add(handle); return handle; }
  }
}

/**
 * A plate answer from the picker -> the entry a card or a pool carries.
 *
 * One asset, holding the composite's own filename and the panels it was laid
 * out from. The panels keep handles because they are what the prompt cites and
 * what the cast claims — `panel 2` on LTX 2.5, `panel 2 of <Picture 1>` on H3 —
 * and the plate keeps one of its own so there is something to hang the chip and
 * the ✕ off. See `compile._parse_panels`.
 *
 * `taken` is every handle already spoken for (`takenHandles`), and it is
 * *mutated*: the plate and its panels are numbered against one another as they
 * are issued, so no two of them can be handed the same name. The prefixes are
 * the caller's because the two hosts number differently — a card's references
 * are `img-N`, a pool's are all `ref-N`.
 *
 * `kept` is `filename -> panel` from a plate being re-picked. A picture that
 * comes back keeps its handle and its chip, so a prompt citing `@img-2` still
 * means the picture it meant and a panel does not lose what it reads as for
 * having been dragged one cell to the left.
 */
export function plateEntry(picked, taken, {
  plate = "plate", panel = "img", handle = null, kept = new Map(),
} = {}) {
  if (handle) taken.delete(handle);        // a re-pick keeps the name it had
  const entry = {
    handle: handle ?? nextIn(taken, plate),
    kind: "image",
    role: "reference",
    filename: picked.path,
    ref_size: "max",
    panels: [],
  };
  taken.add(entry.handle);
  for (const source of picked.panels ?? []) {
    const before = kept.get(source.path);
    const made = {
      handle: before && !taken.has(before.handle) ? before.handle : nextIn(taken, panel),
      filename: source.path,
      ...(source.cut ? { cut: true } : {}),
    };
    // The arrangement and the clicks ride with the panel for the same reason
    // `cut` does: they are what the composite already looks like, and what
    // re-opening the editor has to start from.
    if (source.rect) made.rect = source.rect;
    if (source.points?.length) made.points = source.points;
    if (source.crop) made.crop = source.crop;
    if (before?.takes) made.takes = before.takes;
    taken.add(made.handle);
    entry.panels.push(made);
  }
  return entry;
}

export function plateSpec(piece, { width, height } = {}) {
  // Every piece has one. A family that declares the capability says what a
  // cutout means to it — the field's grey, whether it is on by default, and
  // which weights slots name the matte; one that does not (the still
  // families) gets the plain spec, with the matte weights left unnamed and
  // resolved by the server to the files the install has
  // (`plate.default_models`). The scissors are one thing on every surface.
  const capability = (piece && capabilityOf(piece, "cutout")) || {};
  return {
    backdrop: capability.backdrop ?? 0.5,
    cut: Boolean(capability.default),
    model: piece?.models?.[capability.slot || "cutout"] ?? "",
    // The click-to-cut segmenter (SAM3), where the family names one. Empty is
    // fine: the scissors still work whole-subject, and only a click asks.
    segment: piece?.models?.[capability.segment || ""] ?? "",
    width: width || 1280,
    height: height || 704,
    // Whether the family's image references *are* one sheet (LTX 2.5). The
    // picker treats the whole image selection as the sheet where this is set;
    // elsewhere a sheet is something Connect builds out of part of it.
    sheet: piece ? sheetRefs(piece) : false,
  };
}

/** Whether this family's image references are the panels of ONE composite
 *  sheet — LTX 2.5's `reference.sheet` declaration. Decides how image slots
 *  are counted (panels there, attachments elsewhere: the two grammars'
 *  `refuse` methods count the same ways) and how the picker behaves. */
export const sheetRefs = (piece) => Boolean(referenceOf(pieceFamily(piece)).sheet);

// The reference grammar — what may be attached, how much of it, and what a
// chip may narrow it to.
//
// **The vocabulary is shared; the counts are the piece's family's.**
//
// This used to be read wholesale off the default family, with a note saying it
// would become `referenceOf(pieceFamily(piece))` the day one family's
// declaration differed from another's. That day is here: LTX 2.5 takes no
// references at all, because a citation reaches its encoder as a bare
// `<Picture 1>` with no picture behind it, and drawing an enabled "Add image"
// on a piece the compiler will refuse is the UI lying about what the model can
// be sent.
//
// What stays global is the *vocabulary* — the takes, the tracks, the default
// sizes — because those are `compile.py`'s own constants and shared by
// construction. What moves is the counts, which are now asked of the piece.
// `test_family_select` holds the vocabulary identical across the families and
// no longer holds the counts, which is the difference this split makes real.
const REFERENCE = referenceOf(DEFAULT_VIDEO_FAMILY);

/** How many of each kind this piece's family takes, and how many files in all.
 *  Zero on a family with no reference grammar, which is what every capacity
 *  check and every attach control below reads. */
export const refCaps = (piece) => referenceOf(pieceFamily(piece)).max;

/** Whether this piece's family reads attached files at all. What the rail asks
 *  before it draws a tool that would only ever refuse. */
export const takesReferences = (piece) => refCaps(piece).files > 0;

/** Whether this piece's family reads attached files *of this kind*.
 *
 *  A second question from `takesReferences`, and it became one the day a family
 *  read some kinds and not others: LTX 2.5's reference grammar is a composite
 *  sheet of stills, so it takes nine images and no video and no sound. The rail
 *  asks per tool, so a family that cannot use a clip does not offer to attach
 *  one — the same reasoning that hides all three on a family that reads none. */
export const takesKind = (piece, kind) => (refCaps(piece)[kind] ?? 0) > 0;

const PREFIX = { image: "img", video: "vid", audio: "aud" };

/** Which of a reference video's streams are referenced. Mirrors compile.TRACKS.
 *  "sound" drops the picture, so the clip counts as an audio reference and
 *  nothing else. */
export const TRACKS = REFERENCE.tracks;
export const DEFAULT_TRACK = REFERENCE.default_track;

/** What a reference is encoded at when nobody said. Mirrors compile.DEFAULT_REF_SIZE.
 *
 *  Per kind, because "max" is a different ceiling for each: an image's is the
 *  reference pipeline's 2048 short edge, a video's is core's 768 reference
 *  canvas, which is already all a video ever gets. Audio has no size and is not
 *  in the table. */
export const DEFAULT_REF_SIZE = REFERENCE.sizes;

/** The track a picked clip lands with: what it asked for, else the default —
 *  and `picture` for a saved clip, which carries no soundtrack to bring. Takes
 *  a picker row (`path`) or an asset (`filename`). */
export const trackFor = (picked) =>
  isRefMod({ filename: picked.filename ?? picked.path }) ? "picture"
    : (picked.track ?? DEFAULT_TRACK);

/** The setting in force for an asset — the stored one, or its kind's default.
 *  Read this rather than `asset.ref_size`, which an older blob simply omits. */
export const refSize = (asset) => asset.ref_size || DEFAULT_REF_SIZE[asset.kind] || "match";

/** A saved reference: its latent was encoded when it was made and is read off
 *  the file, so it has no size, no cut, no trim and no soundtrack to choose.
 *  Mirrors `compile.Asset.mod`. */
export const isRefMod = (asset) => String(asset?.filename ?? "").startsWith("refmod:");

/** Forget a picture's saved renditions: a mod is the latent of the window
 *  the picture was framed to when it was made, so a new frame — or a new
 *  file under the handle — makes every one of them a picture of something
 *  else. Called wherever `asset.crop` or `asset.filename` is set. */
export function dropMods(asset) {
  if (asset && asset.mods) delete asset.mods;
}

/** Whether a file has a picture to frame — crop, turn, mirror (`picture.js`).
 *  A still or a clip; not a saved reference, which was encoded before any
 *  window could be drawn on it; not a clip taken for its sound alone; and
 *  not a sheet of several pictures, whose panels are framed on the sheet. */
export const croppable = (asset) =>
  (asset?.kind === "image" || asset?.kind === "video") && !isRefMod(asset)
  && asset.track !== "sound" && !(isPlate(asset) && asset.panels.length > 1);

/** Where a picture's framing lives: on the one panel of a cut-out plate —
 *  the plate file is what that panel *becomes*, so the window is drawn on
 *  the source and baked in when the plate is built — and on the asset itself
 *  everywhere else. */
export const cropOf = (asset) =>
  (isPlate(asset) ? asset.panels[0]?.crop : asset?.crop) ?? null;

/** The framing a thumbnail of this asset is drawn with: none for a plate,
 *  whose file already looks the way its panel was framed. */
export const thumbCrop = (asset) => (isPlate(asset) ? null : asset?.crop ?? null);

/** `{width, height}` of a picture after its framing — the mirror of
 *  `crop.size`: a quarter turn swaps the edges, and the window is a fraction
 *  of what is left. Undefined and null pass through, so a probe still out is
 *  still "not measured yet". */
export function framedSize(size, crop) {
  if (!size?.width || !crop) return size;
  let { width, height } = size;
  if ((Number(crop.turn) || 0) % 180) [width, height] = [height, width];
  return {
    width: Math.max(1, Math.round(width * (crop.w ?? 1))),
    height: Math.max(1, Math.round(height * (crop.h ?? 1))),
  };
}

/** Whether an asset has a size to choose at all. */
export const sizeable = (asset) =>
  asset.role === "reference" && DEFAULT_REF_SIZE[asset.kind] !== undefined && !isRefMod(asset);

/** What of a reference is actually the reference. "full" — the default — is
 *  the whole file; the others narrow it so "them from @img-1" stops dragging the
 *  picture's background, palette and pose into the video. The DiT gets the same
 *  tensor either way, so this is prose or it is nothing: the refiner's glossary
 *  reads it, and so does the prompt the compiler writes — every reference is
 *  defined and scoped in it, always. Mirrors compile.TAKES.
 *
 *  A clip takes the same four and four more, which are the roles H3's reference
 *  guide gives a video: the content takes and "motion" mine it for a
 *  `<Subject N>`, while "camera", "edit" and "continue" are the whole-video
 *  relationships `<Video N>` is reserved for. Audio takes the guide's own audio
 *  roles, whose split is copy against reference — the difference between an
 *  "audio reuse" task-type prefix and an "audio reference" one. */
export const IMAGE_TAKES = REFERENCE.takes.image;
export const VIDEO_TAKES = REFERENCE.takes.video;
export const AUDIO_TAKES = REFERENCE.takes.audio;
export const TAKES = REFERENCE.takes;

/** Which vocabulary an asset scopes with. A clip taken for its soundtrack alone
 *  is an audio reference and scopes as one: it arrives among the audio, takes an
 *  `<Audio N>` and never has its picture encoded, so the picture words would be
 *  narrowing a file that is not there. Mirrors `compile._parse_assets`. */
export const scopeKind = (asset) =>
  (asset.kind === "audio" || asset.track === "sound") ? "audio" : asset.kind;

/** The list an asset may choose from — empty for anything with nothing to
 *  narrow, which is what `takeable` reads. */
export const takeOptions = (asset) =>
  (asset.role === "reference" && TAKES[scopeKind(asset)]) || [];

/** What a take is called on screen, where that differs from what the blob
 *  stores. "motion" is the guide's word and the stored value — its own example
 *  is "whose walking motion comes from <Video 1>" — but the thing somebody
 *  hangs on a cast member is an action: the golf swing, the turn at the door.
 *  So the chip, the role and the facts line say "action", and the blob, the
 *  compiled prose and the refiner's glossary go on saying motion. */
export const TAKE_WORD = { motion: "action" };
export const takeWord = (key) => TAKE_WORD[key] ?? key;

/** The narrowing in force for an asset — the stored one, or the whole file. */
export const takes = (asset) =>
  (takeOptions(asset).includes(asset.takes) ? asset.takes : "full");

/** Whether an asset has a narrowing to choose at all: references only — a
 *  keyframe is bound whole by the alignment line. */
export const takeable = (asset) => takeOptions(asset).length > 0;

// ---- what a file lending itself to somebody is narrowed to -------------------
//
// A picture hung on @anna as their looks *is* a person reference, and leaving it at
// "full" says the opposite in the one place the model reads: "what the target
// video takes from it is what the picture actually shows" — its background, its
// pose, the lot. The two settings were never independent; the second one was
// just being typed twice, and the second typing was easy to forget.
//
// So hanging a file on somebody narrows the file, and the four slots map onto
// the vocabulary the file already has:
//
//   their looks    -> what they are: person, object, scene or style
//   they move    -> motion, the guide's own word for mining a clip for movement
//   their voice    -> voice, likewise for timbre
//   their place    -> edit, which is "the target video is an edited version of
//                   this one, and everything the description does not change
//                   stays" — the whole of swapping them in for its occupant
//
// **Only over the default.** A narrowing somebody chose is theirs: this fills a
// blank rather than overruling an answer, and the one moment it moves an answer
// is when *they* changes, where the old answer was this rule's own doing.

/** What the slot a file sits in says the file should be narrowed to, or null
 *  where the file has no such word to take. */
export function slotTake(subject, slot, asset) {
  const wanted = slot === "from" ? (subject.takes ?? "person")
    : slot === "motion" ? "motion"
    : slot === "voice" ? "voice"
    : slot === "replaces" ? "edit"
    : null;
  return wanted && takeOptions(asset).includes(wanted) ? wanted : null;
}

/** Narrow a file to what its slot says, unless somebody has already narrowed it
 *  themselves. `over` is the value that counts as unanswered beside "full" —
 *  the take they used to carry, when what they *is* has just been changed.
 *  Answers whether anything moved. */
export function inheritTake(subject, slot, asset, { over = null } = {}) {
  if (!asset || !takeable(asset)) return false;
  const wanted = slotTake(subject, slot, asset);
  if (!wanted) return false;
  const standing = takes(asset);
  if (standing === wanted) return false;
  if (standing !== "full" && standing !== over) return false;
  asset.takes = wanted;
  return true;
}

/** Every file behind a subject, narrowed to what its slot says. Handed the files
 *  that exist here — a handle attached somewhere else is not this surface's to
 *  change — and `over` where they have just stopped being one thing and started
 *  being another. */
export function inheritTakes(subject, assets, { over = null } = {}) {
  let moved = false;
  const find = (handle) => (assets ?? []).find((asset) => asset.handle === handle);
  for (const handle of subject.from ?? []) {
    moved = inheritTake(subject, "from", find(handle), { over }) || moved;
  }
  // The same pair read the same way, and broken by the same change: `find` was
  // handed the whole list and matched no asset, so a clip dropped in the action
  // slot quietly stopped being narrowed to "motion" the way every other slot
  // narrows its file.
  for (const handle of motionOf(subject)) {
    moved = inheritTake(subject, "motion", find(handle)) || moved;
  }
  if (subject.voice) moved = inheritTake(subject, "voice", find(subject.voice)) || moved;
  for (const handle of replacesOf(subject)) {
    moved = inheritTake(subject, "replaces", find(handle)) || moved;
  }
  return moved;
}

// The sentences that used to live here — one per scope, mirroring
// `contextir._DEFINE` — are gone. They existed to feed the band above the
// prompt, and the box shows the compiler's own finished prompt now
// (`api.compiledPrompt`), so there is nothing left for a copy of them to say
// that the real thing does not say better. The copy drifted from the compiler
// twice while it existed, which is the argument against ever keeping one.

// ---- weights ----------------------------------------------------------------
//
// Which files the node loads. These used to be sockets; they are named in the
// blob now and `models.py` builds the loaders inside the subgraph. The slots
// are the family's — served in its manifest, in the order the weights popover
// lists them — and the backend reads exactly these keys, because the manifest
// is built from the same `models.SLOTS` the loaders are.
//
// Every reading of the table is a function of the family, because the slot ids
// *are* the family's — a filename in `dit` means nothing to a family whose
// checkpoint slot is called `fl2va`. The constants under them are the default
// family's, which is what the popover and the LoRA manager still read.

const slotTable = (id, key) =>
  Object.fromEntries(weightsOf(id).filter((slot) => key in slot)
                                  .map((slot) => [slot.id, slot[key]]));

export const modelFields = (id) => weightsOf(id).map((slot) => slot.id);
export const modelLabels = (id) => slotTable(id, "title");
export const modelHints = (id) => slotTable(id, "help");

export const MODEL_FIELDS = modelFields(DEFAULT_VIDEO_FAMILY);

/** What the popover calls each slot, and what each is for — the family's own
 *  strings, translation keys like any written in source. */
export const MODEL_LABEL = modelLabels(DEFAULT_VIDEO_FAMILY);
export const MODEL_HINT = modelHints(DEFAULT_VIDEO_FAMILY);

/** UNETLoader's own list. Core's vocabulary, not a family's — applies to any
 *  checkpoint slot on any machine. */
export const MODEL_DTYPES = ["default", "fp8_e4m3fn", "fp8_e4m3fn_fast", "fp8_e5m2"];

// Where the transformer is loaded and sampled. "default" is this machine's own
// card, which is what every render before the Raylight backend existed did and
// what a blob with no `backend` at all still means. "raylight" hands the
// checkpoint to Ray workers, one per GPU, and samples the sequence split across
// them — see `creator/raylight.py` for what that costs and what it refuses.
export const MODEL_BACKENDS = ["default", "raylight"];
export const DEFAULT_GPUS = 2;
export const MAX_GPUS = 8;

/**
 * What `models.route` may hold — the family's standing instruction to run
 * everything on one checkpoint whatever the mode works out to. Worth having
 * because H3's two are one architecture trained twice; see `models.ROUTES`.
 *
 * The per-request `checkpoint` pin could already say that for one generation,
 * but it is not sticky: attaching a reference makes the pin illegal,
 * `normalizeCheckpoint` drops it, and removing the reference leaves you back on
 * auto. A route survives that, and applies to every segment of a timeline.
 */
export const routeOptions = (id) => routesOf(id).options;
const DEFAULT_ROUTE = routesOf(DEFAULT_VIDEO_FAMILY).default;

/** The next route in the cycle — the *family's* cycle, since what a route may
 *  name is its routed slots. Here rather than in the badge that cycles it, so
 *  the popover that lists them and the badge that steps through them cannot
 *  disagree about the order. */
export function nextRoute(route, family = DEFAULT_VIDEO_FAMILY) {
  const options = routeOptions(family);
  return options[(options.indexOf(route) + 1) % options.length];
}

/** Which fields a device can be pinned for: the slots that become a loader.
 *  `preview` is not one — it is a filename handed to KJNodes' node, which puts
 *  its decoder wherever the sampler is — and neither is `sam3`, which the face
 *  pass loads and releases inside its own node. Mirrors `models.DEVICE_FIELDS`. */
export const deviceFields = (id) => weightsOf(id).filter((slot) => slot.device)
                                                 .map((slot) => slot.id);
export const DEVICE_FIELDS = deviceFields(DEFAULT_VIDEO_FAMILY);

/** The slots a render can never go without whatever the mode derives: loaders
 *  that are not routed and not opt-in. Of the routed checkpoints, only the one
 *  the mode routes to is needed — `requiredModels` answers that for a given
 *  state.
 *
 *  `required` absent means required, which is the reading every family written
 *  before the key existed needs. A slot that says otherwise is a file the
 *  family can render without at all — LTX's duration head and latent upscaler
 *  are each an opt-in pass — and an empty one of those is an offer rather than
 *  the missing weights that refuse a queue. */
export const alwaysRequired = (id) => weightsOf(id)
  .filter((slot) => slot.loads && !slot.routed && slot.required !== false)
  .map((slot) => slot.id);
export const ALWAYS_REQUIRED = alwaysRequired(DEFAULT_VIDEO_FAMILY);

/** A blank weights block for one family. Family-shaped by construction: the
 *  keys are that family's slot ids, which is why switching families builds a
 *  new block rather than carrying the old one across. */
export function emptyModels(family = DEFAULT_VIDEO_FAMILY) {
  const empty = {
    dtype: "default",
    // Which checkpoint everything runs on whatever the mode derives.
    route: routesOf(family).default,
    // `{field: "cuda:1"}` for anything pinned to a card of its own, through
    // ComfyUI-MultiGPU. Empty is the normal state and means wherever ComfyUI
    // would have put it.
    devices: {},
    // Which side of the wire the transformer is on, and how many cards it is
    // split over when it is Ray's. `gpus` is stored whatever the backend is, so
    // switching the backend off and on again does not forget the number.
    backend: "default",
    gpus: DEFAULT_GPUS,
  };
  for (const field of modelFields(family)) empty[field] = "";
  return empty;
}

/** Coerce whatever was in the blob into a full weights block. Every field may
 *  legitimately be empty: that is what a node nobody has set up yet looks like,
 *  and it is also what a workflow saved when these were sockets loads as.
 *
 *  A block stored under another family's slot ids parses to an empty one, which
 *  is the honest reading: those filenames named that family's loaders. */
export function parseModels(raw, family = DEFAULT_VIDEO_FAMILY) {
  const out = emptyModels(family);
  if (!raw || typeof raw !== "object") return out;
  for (const field of modelFields(family)) {
    if (typeof raw[field] === "string") out[field] = raw[field].trim();
  }
  if (MODEL_DTYPES.includes(raw.dtype)) out.dtype = raw.dtype;
  if (routeOptions(family).includes(raw.route)) out.route = raw.route;
  // Not validated against the machine's device list: the blob may have been
  // saved on a two-card box and opened on a one-card one, and silently dropping
  // the pin would lose the setting rather than report it. `models.loader_for`
  // refuses at queue time, naming the pack.
  if (MODEL_BACKENDS.includes(raw.backend)) out.backend = raw.backend;
  // Clamped rather than dropped, for the reason the device pins below are not
  // validated either: a blob saved on an eight-card box should open on a
  // two-card one saying something sensible, and how many cards Ray can actually
  // see is Ray's to complain about.
  const gpus = Number.parseInt(raw.gpus, 10);
  if (Number.isFinite(gpus)) out.gpus = Math.max(2, Math.min(MAX_GPUS, gpus));
  if (raw.devices && typeof raw.devices === "object") {
    for (const field of deviceFields(family)) {
      if (typeof raw.devices[field] === "string" && raw.devices[field].trim()) {
        out.devices[field] = raw.devices[field].trim();
      }
    }
  }
  return out;
}

/**
 * The weights this piece picked for the families it is not on — `{family:
 * block}`, each block in that family's own slot ids.
 *
 * Set aside by `setFamily` and read back by it, so a piece that has been tried
 * on two architectures remembers both sets of files. Kept per family and not
 * merged into one block, for the reason `parseModels` gives: `vae` means a
 * different file to each of them.
 *
 * Only known video families are kept. A block for a family this install has
 * not got is dropped rather than carried, because there is no slot table to
 * read it against and nothing that could ever hand it back.
 */
export function parseSpareModels(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const family of VIDEO_FAMILIES) {
    const block = serializeModels(parseModels(raw[family], family), family).models;
    if (Object.keys(block).length) out[family] = block;
  }
  return out;
}

/** Absent when nothing is set aside, so every piece that has never switched
 *  families round-trips to the bytes it always did. */
function serializeSpareModels(raw) {
  const spare = parseSpareModels(raw);
  return Object.keys(spare).length ? { models_spare: spare } : {};
}

// ---- the upscale backend's own weights ---------------------------------------
//
// Its own block beside `models`, mirroring `redetail.Weights`. Four of its five
// slot ids are LTX 2.5's own — they are the same files from the same folders —
// which is exactly why they cannot share a block with the piece's: `vae` on an
// H3 piece is H3's video VAE, and two files cannot live under one key.

/** Which of a backend's slots a piece rendering on `family` has to fill. The
 *  backend declares the family whose weights are already these, and there the
 *  render's own loaders answer — see `redetail.needed`. */
export function upscalerFields(backend, family = DEFAULT_VIDEO_FAMILY) {
  if (!backend) return [];
  return backend.weights
    .filter((slot) => backend.shares_with !== family || !slot.loads)
    .map((slot) => slot.id);
}

export function emptyUpscalerModels() {
  return {};
}

/** Whatever was in the blob, as a block of filenames. Every backend's slots at
 *  once rather than the active one's: a piece that has been switched between
 *  backends should not lose the files it picked for the other. */
export function parseUpscalerModels(raw) {
  const out = emptyUpscalerModels();
  if (!raw || typeof raw !== "object") return out;
  for (const backend of UPSCALERS) {
    for (const slot of backend.weights) {
      if (typeof raw[slot.id] === "string" && raw[slot.id].trim()) {
        out[slot.id] = raw[slot.id].trim();
      }
    }
  }
  return out;
}

/** Absent when nothing was picked, so every piece that never touched a backend
 *  round-trips to the bytes it always did. */
function serializeUpscalerModels(models) {
  const picked = parseUpscalerModels(models);
  return Object.keys(picked).length ? { upscale_models: picked } : {};
}

/** Only what was actually picked, so a blob says nothing about fields nobody
 *  has touched — and a `dtype` left alone adds nothing at all. */
function serializeModels(models, family = DEFAULT_VIDEO_FAMILY) {
  const picked = parseModels(models, family);
  const out = {};
  for (const field of modelFields(family)) {
    if (picked[field]) out[field] = picked[field];
  }
  if (picked.dtype !== "default") out.dtype = picked.dtype;
  // Absent means "follow the mode", so the common case adds nothing.
  if (picked.route !== routesOf(family).default) out.route = picked.route;
  // Absent means "wherever ComfyUI would", so a single-GPU blob adds nothing.
  if (Object.keys(picked.devices).length) out.devices = { ...picked.devices };
  // Both absent on the default backend, so every workflow saved before this
  // existed still serialises identically — and so does every one that never
  // touches the switch.
  if (picked.backend !== "default") {
    out.backend = picked.backend;
    out.gpus = picked.gpus;
  }
  return { models: out };
}

/** One weights block as a blob writes it: only what was picked. The machine's
 *  own memory of a family's files stores exactly this shape — see
 *  `models.rememberWeights` — so the two cannot drift apart. */
export const serializedModels = (models, family = DEFAULT_VIDEO_FAMILY) =>
  serializeModels(models, family).models;

/**
 * Fill empty fields from what this machine last picked for the family, in
 * place. -> whether it changed anything.
 *
 * The same rescue `guessModels` performs and a better-informed one, so it runs
 * first: a filename guess is this pack reading a folder listing, and this is
 * the answer the user gave the last time they were asked. Only ever fills an
 * empty field — a piece that says which transformer it rendered on is not
 * corrected by a memory of a later pick — and only fields the family has.
 */
export function adoptRemembered(models, remembered, family = DEFAULT_VIDEO_FAMILY) {
  const block = remembered?.[family];
  if (!block || typeof block !== "object") return false;
  const stored = parseModels(block, family);
  let changed = false;
  for (const field of modelFields(family)) {
    if (models[field] || !stored[field]) continue;
    models[field] = stored[field];
    changed = true;
  }
  return changed;
}

/**
 * Fill empty fields from unambiguous filename matches, in place.
 *
 * For the case that matters: a workflow saved when these were sockets loads with
 * nothing chosen, and the files are almost always already on disk under
 * recognisable names. Only ever fills a field that is empty, and only when
 * exactly one candidate matches — guessing between two is wrong half the time,
 * and the node asks instead. Returns whether it changed anything.
 */
export function guessModels(models, files, family = DEFAULT_VIDEO_FAMILY) {
  let changed = false;
  for (const slot of weightsOf(family)) {
    if (models[slot.id] || !slot.hints.length) continue;
    // A candidate matches on any of the slot's needles and none of its
    // exclusions — the manifest's exclusions are how a slot sharing a folder
    // with another (the two VAEs, the T=1 image decoder) rules out the files
    // that answer to the shared name but are not it.
    const matched = (files?.[slot.id] ?? []).filter((name) =>
      slot.hints.some((needle) => name.toLowerCase().includes(needle))
      && !slot.avoid.some((pattern) => new RegExp(pattern, "i").test(name)));
    if (matched.length !== 1) continue;
    models[slot.id] = matched[0];
    changed = true;
  }
  return changed;
}

/**
 * Which fields a render cannot go without: the three constants plus whichever
 * checkpoints it routes to. Mirrors `models.check`, which refuses at queue time
 * on exactly this list — a Creator passes `[checkpoint(state)]` and a Timeline
 * passes `timelineCheckpoints(timeline)`, because a chained clip legitimately
 * runs some shots on one checkpoint and some on the other.
 */
export function requiredModels(checkpoints, face = false,
                               family = DEFAULT_VIDEO_FAMILY) {
  // The detector only when a pass in this render actually asks for one — a file
  // nothing loads is not a file anybody has to own. Mirrors `models.check`. And
  // only where the family has one at all: `sam3` is H3's SAM3 crop detector,
  // and a family with no face pass has no slot of that name to require.
  const detector = face && modelFields(family).includes("sam3") ? ["sam3"] : [];
  return [...alwaysRequired(family), ...detector, ...checkpoints];
}

/**
 * The checkpoints a render will actually load, after the route has had its say.
 *
 * A forced route collapses the set to one whatever the modes derived, which is
 * the point of it: "always Ref2VA" on a timeline means one loader for the whole
 * clip rather than one per checkpoint its shots happened to want.
 */
export function routedCheckpoints(models, derived) {
  const route = models?.route ?? "auto";
  return route === "auto" ? derived : [route];
}

/** Which required fields are still empty, in listing order — the family's own
 *  slot order, which is the order the popover draws the rows in. */
export function missingModels(models, required, family = DEFAULT_VIDEO_FAMILY) {
  const order = modelFields(family);
  return required.filter((field) => !models[field])
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

// ---- turbo ------------------------------------------------------------------
//
// The turbo block is the switch's memory, not the LoRA itself. Engaged, the
// distillation LoRA is an ordinary entry in `loras` — same stack, same manager,
// same one-click disable — and this records which file the switch reaches for,
// which quality it was left at, and what the sampler row said before it was
// thrown, so switching off puts the row back rather than guessing at defaults.
// compile.py never reads it.

// The family's declarations — step counts, the row the switch sets and where
// it resets to, how far the lead-in stepper reaches (the server refuses
// anything past it either way), and what a distill file engages at.
const TURBO = turboOf(DEFAULT_VIDEO_FAMILY);

export const TURBO_QUALITIES = Object.keys(TURBO.steps);
export const TURBO_STEPS = TURBO.steps;
export const TURBO_LEAD_MAX = TURBO.lead_max;
export const TURBO_SAMPLER = TURBO.row.sampler_name;
export const TURBO_SCHEDULER = TURBO.row.scheduler;
export const TURBO_RESET = TURBO.reset;

/** What the switch engages a file at — strength and the flow shifts its card
 *  was distilled against, guessed off the filename by the family's preset
 *  table; the manager's slider and the shift pills override it like any
 *  other value.
 *
 *  A preset may also own the sampler row and the step counts. Most distills do
 *  not care past "euler and few steps", but a parallel-decoded one is trained
 *  against fixed places on the flow grid and only lands on them at certain step
 *  counts under one scheduler — so where a file says which, the switch sets
 *  what it says instead of the family's own. */
export function turboPreset(name, family = DEFAULT_VIDEO_FAMILY, vdn = false) {
  const TURBO = turboOf(family) ?? turboOf(DEFAULT_VIDEO_FAMILY);
  // Under VDN-H3 the file is left off the run and the stage's own adapter is
  // the distillation, so the family's `vdn` block owns the row outright —
  // one count, spelled into every quality so the switch's table keeps its
  // shape, and `fixed` so the pill knows not to draw the stops.
  if (vdn && TURBO.vdn) {
    const v = TURBO.vdn;
    return { strength: TURBO.default_strength, shift_video: v.shift_video, shift_audio: v.shift_audio,
             row: v.row, steps: Object.fromEntries(Object.keys(TURBO.steps).map((q) => [q, v.steps])),
             note: v.note ?? "", fixed: true };
  }
  const hit = TURBO.presets.find((p) => new RegExp(p.match, "i").test(name || ""));
  if (hit) {
    return { strength: hit.strength, shift_video: hit.shift_video, shift_audio: hit.shift_audio,
             row: hit.row ?? TURBO.row, steps: hit.steps ?? TURBO.steps, note: hit.note ?? "" };
  }
  return { strength: TURBO.default_strength,
           shift_video: TURBO_RESET.shift_video, shift_audio: TURBO_RESET.shift_audio,
           row: TURBO.row, steps: TURBO.steps, note: "" };
}

export const turboStrength = (name, family = DEFAULT_VIDEO_FAMILY) =>
  turboPreset(name, family).strength;

/** The step table the switch's qualities write for one file, and the sampler
 *  row it sets. Both are the family's unless the file's preset owns them. */
export const turboSteps = (name, family = DEFAULT_VIDEO_FAMILY, vdn = false) =>
  turboPreset(name, family, vdn).steps;

export const turboRow = (name, family = DEFAULT_VIDEO_FAMILY, vdn = false) =>
  turboPreset(name, family, vdn).row;

/** Whether the row's VDN-H3 pill is thrown, read through the family's own
 *  declaration of the field — a family with no `vdn` widget is never under it,
 *  whatever a blob carries. `value` is the body's widget reader. */
export function vdnOn(family, value) {
  const control = widgetsOf(family).find((w) => w.id === "vdn");
  return !!control && String(value("vdn", control.default)) !== control.off;
}

/** The switch's block, off. `family` decides only the quality it starts on —
 *  a family with no turbo switch never draws the pill, and the block rides its
 *  blob inert. Written per family rather than off the default's because
 *  `setFamily` resets the switch on a switch, and the default family's "medium"
 *  in another family's blob is a number from a step table it does not have. */
export function emptyTurbo(family = DEFAULT_VIDEO_FAMILY) {
  const TURBO = turboOf(family);
  return {
    // The file the switch engages, relative to models/loras. Picked in the
    // weights popover, because it is machine configuration like the files above
    // it: set once when the LoRA is downloaded, then thrown from the pill.
    lora: "",
    // The user said their checkpoint is a merged distill — turbo with no LoRA
    // at all, the switch owning only the sampler row. Remembered so the pill
    // engages directly on the next press instead of asking again.
    merged: false,
    quality: TURBO?.default_quality ?? "",
    // Whether the switch is thrown. The LoRA entry itself can be removed from
    // two other places — the chip and the manager — which is why this is
    // reconciled against the stack on every commit rather than trusted.
    on: false,
    // Thrown by the VDN-H3 pill with no file and no merged claim — on for the
    // stage's adapter alone, so the pill going off releases it too.
    byVdn: false,
    // The sampler row as it stood when the switch was thrown: {steps,
    // sampler_name, scheduler}. Null when off.
    saved: null,
  };
}

export function parseTurbo(raw) {
  const out = emptyTurbo();
  if (!raw || typeof raw !== "object") return out;
  if (typeof raw.lora === "string") out.lora = raw.lora.trim();
  out.merged = raw.merged === true;
  if (TURBO_QUALITIES.includes(raw.quality)) out.quality = raw.quality;
  out.on = raw.on === true;
  out.byVdn = out.on && raw.byVdn === true;
  if (raw.saved && typeof raw.saved === "object") {
    out.saved = {
      steps: Number(raw.saved.steps) || TURBO_RESET.steps,
      sampler_name: typeof raw.saved.sampler_name === "string"
        ? raw.saved.sampler_name : TURBO_RESET.sampler_name,
      scheduler: typeof raw.saved.scheduler === "string"
        ? raw.saved.scheduler : TURBO_RESET.scheduler,
      // Rows saved before the shifts existed restore the defaults, which is
      // exactly what those rows were running at.
      shift_video: Number(raw.saved.shift_video) || TURBO_RESET.shift_video,
      shift_audio: Number(raw.saved.shift_audio) || TURBO_RESET.shift_audio,
    };
  }
  return out;
}

/** Nothing at all until a file is picked, so every blob from before the switch
 *  existed — and every node nobody turbos — says nothing about it. */
export function serializeTurbo(turbo) {
  const picked = parseTurbo(turbo);
  if (!picked.lora && !picked.merged && !picked.on) return {};
  const out = { lora: picked.lora };
  if (picked.merged) out.merged = true;
  if (picked.quality !== "medium") out.quality = picked.quality;
  if (picked.on) out.on = true;
  if (picked.byVdn) out.byVdn = true;
  if (picked.saved) out.saved = { ...picked.saved };
  return { turbo: out };
}

// ---- the ControlNet guide ----------------------------------------------------
//
// **The drawing is not here.** It is an ordinary asset on the shot, with
// `role: "guide"` — attached by the picker, trimmed in the overlay every
// reference clip uses, and drawn as a chip beside them. What lives in this
// block is only the half of a guide that is not media: whether the control
// branch is loaded at all, and how hard it pulls.
//
// Split that way because they are two people's decisions at two different
// moments. Attaching a drawing is authoring; loading several gigabytes of
// branch weights beside the checkpoint is a machine decision, and it is the one
// the pill on the sampler row makes. A drawing attached with the switch off is
// a file the render ignores — which is what makes the branch something you opt
// into rather than something that happens because a clip landed on a card.
//
// The block rides a blob whose family has no ControlNet inert, exactly as the
// turbo block does. It is *not* reset when the family is switched: every number
// the turbo switch throws is the family's, while a strength is a fraction of
// full control and 0.8 means the same thing on any weights.

/** The stops a family offers, or an empty pair where it declares none. Read
 *  through a fallback for the reason `turboPreset` reads one: a piece can be
 *  carried onto a family with no guide at all, and the block still has to
 *  answer what it is holding. */
function guideStops(family = DEFAULT_VIDEO_FAMILY) {
  return controlOf(family)?.stops ?? {};
}

export const guideStopNames = (family = DEFAULT_VIDEO_FAMILY) =>
  Object.keys(guideStops(family));

/** The strength a named stop writes. */
export const guideStopStrength = (name, family = DEFAULT_VIDEO_FAMILY) =>
  guideStops(family)[name];

/** Which stop a strength is sitting on, or null for a number between them.
 *  Derived rather than stored, for the reason the turbo pill derives its
 *  pressed quality from the real step count: a hand-edited strength should
 *  un-press all of them rather than leave one lying about it. */
export function guideStopOf(guide, family = DEFAULT_VIDEO_FAMILY) {
  const stops = guideStops(family);
  const at = Math.round((Number(guide?.strength) || 0) * 100);
  return Object.keys(stops).find((name) => Math.round(stops[name] * 100) === at) ?? null;
}

/** The switch, off. `family` decides only the strength it starts at — a family
 *  with no guide never draws the pill, and the block rides its blob inert. */
export function emptyGuide(family = DEFAULT_VIDEO_FAMILY) {
  const control = controlOf(family);
  return {
    // Whether the branch is loaded and the drawings are followed.
    on: false,
    strength: control?.stops?.[control?.default_stop]
      ?? control?.default_strength ?? 1,
    // The stretch of the schedule the branch is in force over. Not on the pill;
    // see the manifest's `schedule`.
    start: 0,
    end: 1,
  };
}

const clamp01 = (value, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
};

export function parseGuide(raw, family = DEFAULT_VIDEO_FAMILY) {
  const out = emptyGuide(family);
  if (!raw || typeof raw !== "object") return out;
  out.on = raw.on === true;
  out.strength = clamp01(raw.strength, out.strength);
  out.start = clamp01(raw.start, 0);
  out.end = clamp01(raw.end, 1);
  // Two ends of one control, dragged past each other. The mirror of
  // `guide.Guide.of`, so the pill and the queue cannot disagree about which
  // span a blob means.
  if (out.end < out.start) [out.start, out.end] = [out.end, out.start];
  return out;
}

/** Nothing at all until the switch has been thrown, like the turbo block above:
 *  every blob from before guides existed, and every piece nobody has aimed,
 *  says nothing about one. */
export function serializeGuide(guide, family = DEFAULT_VIDEO_FAMILY) {
  const picked = parseGuide(guide, family);
  if (!picked.on) return {};
  const out = { on: true, strength: round2(picked.strength) };
  if (picked.start !== 0) out.start = round2(picked.start);
  if (picked.end !== 1) out.end = round2(picked.end);
  return { guide: out };
}

/** The drawing this shot is aimed at, or null. An ordinary asset, which is the
 *  whole point — see the note at the top of this section. */
export const guideAsset = (state) =>
  (state?.assets ?? []).find((a) => a.role === "guide") ?? null;

/**
 * Put a drawing on a shot, and arm the switch that reads it.
 *
 * Here rather than on the editor because there is more than one way in and
 * there must not be more than one attach. The Guide tab picks a file, the
 * ControlNet bench sends one, and the bench can send one to a node whose face
 * is showing a strip and has no card editor built at all — three callers, and a
 * drawing that arrived by the third would otherwise land by a fourth set of
 * rules nobody wrote down.
 *
 * A second drawing replaces the first rather than joining it, and keeps its
 * place among the chips and its handle: swapping the guide is a change to this
 * shot, not a detach and a re-attach.
 *
 * @param {object} segment  the shot the drawing goes on
 * @param {?object} piece   the container holding the switch, where there is one
 */
export function attachGuide(segment, piece, { path, kind = "video", op = "", trim = null, crop = null, strength = null }) {
  if (!segment || !path) return null;
  const existing = guideAsset(segment);
  const at = existing ? segment.assets.indexOf(existing) : segment.assets.length;
  const entry = {
    handle: existing?.handle ?? nextHandle(segment, kind),
    kind,
    role: "guide",
    filename: path,
    ...(op ? { op } : {}),
    ...(trim ? { trim } : {}),
    ...(crop ? { crop } : {}),
    ...(Number.isFinite(strength) ? { strength } : {}),
    // Silent, always, and only a clip has a soundtrack to silence. A guide is a
    // drawing; whatever the footage it was traced from happened to carry is not
    // something the branch reads, and attaching it with sound would spend an
    // audio slot on nothing.
    ...(kind === "video" ? { track: "picture" } : {}),
  };
  segment.assets.splice(at, existing ? 1 : 0, entry);
  // Thrown on by the arrival, which is what the switch being separate is for:
  // you attach a drawing because you want it followed, and having to find a
  // second control to say so is a step nobody wants the first time. Off is then
  // one press away, and stays where it is put — so a piece rendered once without
  // the branch does not quietly re-arm on the next attach.
  if (piece?.guide && !piece.guide.on) piece.guide.on = true;
  return entry;
}

/** Every drawing on the piece — a lone shot's own, and one per card of a strip.
 *  A piece and a segment are the same shape here, which is what lets a Creator
 *  node and a timeline ask this the same way. */
export function guideAssets(container) {
  const own = guideAsset(container);
  return [
    ...(own ? [own] : []),
    ...(container?.segments ?? []).map(guideAsset).filter(Boolean),
  ];
}

/** Whether anything on the piece is aimed at a drawing. What the pill reads to
 *  decide whether to draw at all: a switch over a strip with nothing attached
 *  would load a branch to discover there is nothing to aim at. */
export const guidedAnywhere = (container) => guideAssets(container).length > 0;

/** Whether any drawing on the piece is a tracing these weights never saw.
 *
 *  Never a refusal. A guide the checkpoint was not post-trained on is still a
 *  picture, and the render comes out looking like the drawing rather than aimed
 *  by it — worth a word on the pill, and not worth a wall. Mirrors
 *  `guide.untrained`, which says the same thing to the log for a blob nobody
 *  opened.
 *
 *  A drawing that did not come off the bench carries no tracing at all, and
 *  nothing can be said about it: an unknown tracing is not an untrained one. */
export function guidesUntrained(container, tracings) {
  if (!tracings?.length) return false;
  return guideAssets(container).some((a) => a.op && !tracings.includes(a.op));
}

/** What a declared control carries in the blob, by widget type. The manifest's
 *  vocabulary is about how a value is *drawn*; this is the JSON type behind it,
 *  and it is the only thing the store needs to know. */
const FIELD_KIND = { stepper: "number", slider: "number",
                     toggle: "boolean", combo: "string", text: "string" };

const SAMPLING_FIELD_CACHE = new Map();

/** Every field this family's sampler row keeps in the blob, and what each has
 *  to be.
 *
 *  Derived from the family's own widget declarations, because a list written
 *  down here is one family's: this was H3's, and an LTX 2.5 piece lost every
 *  field of its row but `steps` on the way through — `video_cfg` and the sigma
 *  pair dropped on load and on save both, so the pills wrote a store that
 *  forgot them and the render ran the distilled defaults whatever the row said.
 *  `tests/test_sampling_mirror.py` holds each family's list against the
 *  `DEFAULTS` its own backend module resolves against. The seed is in neither:
 *  it stays a widget, for the reason `sampling.WIDGET_ONLY` gives.
 *
 *  All three groups, because the accelerators and the taste guidance are row
 *  too — they are declared apart because they are *drawn* apart, lit rather
 *  than dialled. A family that has not tried them declares none, and then it
 *  has none. `weights` and `reference` are not here: those groups describe
 *  files and attachments, which live in their own blocks of the blob.
 *
 *  The *values* are deliberately not mirrored. A default here would be a second
 *  place the row's numbers live, and the whole point of the move is that the
 *  backend resolves an absent field against its own defaults — so this says
 *  what a field is, and says nothing about what it should be. */
export function samplingFields(family = DEFAULT_VIDEO_FAMILY) {
  return rowFields(videoFamily(family));
}

/** The same, for a pre-stage's architecture. Its row is a family's row too —
 *  Krea 2 declares four controls and Ideogram 4 declares three *different*
 *  ones — and the only thing that differs is which manifest answers. */
export const stillRowFields = (arch) => rowFields(stillFamily(arch));

/** The list itself, off one manifest. Keyed on the manifest object rather than
 *  on an id, because the two callers above address a family by two different
 *  vocabularies and there is one answer per manifest either way. */
function rowFields(manifest) {
  let fields = SAMPLING_FIELD_CACHE.get(manifest);
  if (!fields) {
    fields = Object.fromEntries(manifest.widgets
      .filter((w) => w.group === "sampler" || w.group === "accel"
                     || w.group === "guidance")
      .map((w) => [w.id, FIELD_KIND[w.type]]));
    SAMPLING_FIELD_CACHE.set(manifest, fields);
  }
  return fields;
}

/** The row as stored, for the family whose row it is. Unknown keys and wrong
 *  types dropped, the rest kept as written — this is not the place that decides
 *  what a legal step count is, because a blob queued without ever being opened
 *  here never passes through it and the backend has to decide that anyway. */
export function parseSampling(raw, family = DEFAULT_VIDEO_FAMILY) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [name, kind] of Object.entries(samplingFields(family))) {
    const value = raw[name];
    if (value === undefined || value === null) continue;
    if (typeof value === kind) out[name] = value;
  }
  return out;
}

/** Absent until something is in it, like the turbo block above: a piece nobody
 *  has tuned says nothing about how it is sampled, and queues off the family's
 *  own defaults exactly as every piece did before the row moved. */
export function serializeSampling(sampling, family = DEFAULT_VIDEO_FAMILY) {
  const picked = parseSampling(sampling, family);
  return Object.keys(picked).length ? { sampling: picked } : {};
}

/**
 * The rows this piece dialled for the families it is not on — `{family: row}`.
 *
 * The weights' stash, for the sampler row, and for the same reason: the row is
 * the family's. Two of its fields are spelled the same on both — `steps` and
 * `sampler_name` — and mean different things, so a row carried across a switch
 * puts H3's 20 res_multistep steps on a transformer distilled to want 8 euler
 * ones, quietly, on a piece nobody touched the row of. `setFamily` sets it
 * aside instead, and hands it back on the way home.
 */
export function parseSamplingSpare(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const family of VIDEO_FAMILIES) {
    // Each stashed row read as its own family's — that is the whole point of
    // the stash, and reading LTX's aside through H3's list would empty it.
    const row = parseSampling(raw[family], family);
    if (Object.keys(row).length) out[family] = row;
  }
  return out;
}

/** Absent when nothing is set aside — every piece that never switched. */
function serializeSamplingSpare(raw) {
  const spare = parseSamplingSpare(raw);
  return Object.keys(spare).length ? { sampling_spare: spare } : {};
}

/** The family's routed slots, which is also the granularity a LoRA belongs
 *  to: every mode a checkpoint answers for runs the same weights. */
export const checkpointsOf = (id) => weightsOf(id).filter((slot) => slot.routed)
                                                  .map((slot) => slot.id);
export const CHECKPOINTS = checkpointsOf(DEFAULT_VIDEO_FAMILY);

/** What each of a family's routed checkpoints is called, and when it is used.
 *  Empty for a family that ships one transformer — which is what every reader
 *  of these should branch on rather than assuming two. */
export const checkpointLabels = (id) => slotTable(id, "name");
export const checkpointWhen = (id) => slotTable(id, "when");

/** Whether a family routes at all: two or more checkpoints to choose between.
 *  A family with one has no route pill, no per-LoRA checkpoint mode and no
 *  idle marks, because there is nothing for any of the three to say. */
export const routing = (id) => checkpointsOf(id).length > 1;
export const CHECKPOINT_LABEL = slotTable(DEFAULT_VIDEO_FAMILY, "name");
export const CHECKPOINT_WHEN = slotTable(DEFAULT_VIDEO_FAMILY, "when");

// Which checkpoint the mode implies, and what each payload shape's mode is
// called — the family's declarations, mirrored from compile.py through the
// manifest. See `derivedCheckpoint` and `mode`.
const ROUTED = routesOf(DEFAULT_VIDEO_FAMILY);
/** What `state.checkpoint` may hold: follow the mode, or pin one.
 *
 *  The default family's names, and deliberately: this is reached on parse,
 *  where a segment does not yet know whose strip it is on. Nothing downstream
 *  reads a pin the family cannot honour — `checkpoint()` answers null on a
 *  family that routes between nothing, `setFamily` deletes every pin on a
 *  switch, and `compile._resolve_checkpoint` ignores one for the same stated
 *  reason. So the worst this does is keep a string nobody asks for. */
export const CHECKPOINT_CHOICES = ["auto", ...CHECKPOINTS];
export const DEFAULT_STRENGTH = 1.0;

/** How far a LoRA's weight may go in either direction. Well past where a style
 *  LoRA is useful, because slider LoRAs are not style LoRAs — see the manager's
 *  SCALES, whose widest span this is. */
export const MAX_STRENGTH = 25;

/** Mirrors compile.UPSCALE_MODES, first_pass_edge and the refine-denoise
 *  clamp. How a piece reaches the size it is finished at, asked once: sample
 *  at the first-pass edge and refine up ("two_pass", the default), one pass at
 *  the slider's size ("direct" — past native, off-distribution), or hand the
 *  finished pass to a backend that is not the family's own ("redetail" — one
 *  pass at the native edge, then a generative x2 re-render). The first-pass
 *  edge is native unless lowered, so past native two passes happen on their
 *  own, and under it only when the user lowers the edge — a blob without the
 *  key keeps meaning what it meant.
 *
 *  "redetail" is the one whose finished size is not the slider's: it is twice
 *  what was sampled, which is also the only way any of the three reaches past
 *  the family's own edge. `redetailTarget` is what says so on the pill. */
export const UPSCALE_MODES = ["two_pass", "direct", "redetail"];
export const DEFAULT_REFINE_DENOISE = 0.5;
export const MIN_REFINE_DENOISE = 0.1;
export const MAX_REFINE_DENOISE = 0.9;
/** What draws the first pass up before the refine: bicubic, or the family's
 *  trained latent upscaler (a file picked under weights). Mirrors
 *  `compile.REFINE_UPSCALERS`. The recipe the switch applies when thrown to
 *  "trained" — 0.3 and 3 steps — is what the lab measured on 2026-09-16: the
 *  net holds a face at that denoise where bicubic smears it, at a third of
 *  the refine's cost. Values, not defaults: the blob carries them. */
export const REFINE_UPSCALERS = ["bicubic", "trained"];
export const DEFAULT_REFINE_UPSCALER = REFINE_UPSCALERS[0];
export const TRAINED_REFINE = { refine_denoise: 0.3, refine_steps: 3 };
export const BICUBIC_REFINE = { refine_denoise: DEFAULT_REFINE_DENOISE, refine_steps: 0 };
/** Steps the refine runs at the target; 0 is the sampler's own count. */
export const DEFAULT_REFINE_STEPS = 0;
export const MAX_REFINE_STEPS = 200;

/** `rules` rather than the default family's constants: "native" is where a
 *  family's weights were trained, and the two this pack ships were trained at
 *  different sizes. Every caller has the piece, so every caller can say which. */
const clampSampleEdge = (value, rules) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return rules.nativeShortEdge;
  const snapped = Math.round(n / rules.multiple) * rules.multiple;
  return Math.min(rules.nativeShortEdge, Math.max(rules.minShortEdge, snapped));
};

/** The short edge the first of two passes samples at: the stored edge, capped
 *  by the slider — at the cap the two passes collapse into one render.
 *  Mirrors `compile.first_pass_edge`, which takes the family for this reason. */
export const sampleEdge = (target) =>
  Math.min(clampSampleEdge(target.sample_edge, rulesFor(pieceFamily(target))),
           target.short_edge);

/** Whether this canvas owner renders in two passes. `target` is anything with
 *  `short_edge`, `sample_edge` and `upscale` — a state or a timeline.
 *
 *  A backend mode is not two passes: "redetail" samples once and then re-renders
 *  what came out, which is a different thing from refining a latent up. */
export const twoPass = (target) =>
  sampleEdge(target) < target.short_edge
  && target.upscale !== "direct" && !upscalerOf(target)
  // A family with no second pass samples at the slider's size. Mirrors
  // `registry.REFINES`.
  && Boolean(refineOf(pieceFamily(target)));

/** The backend this piece finishes through, or undefined where the mode is a
 *  pass the family makes on its own. Mirrors what `compile_request` does with
 *  the same field: `two_pass` and `direct` name no backend. */
export const upscalerOf = (target) => upscaler(target?.upscale);

/** What a piece finishing through a backend is finished at: the canvas as
 *  sampled, times the backend's own factor. `null` where no backend is in play.
 *
 *  The slider is the *sampled* size under a backend and the finished size under
 *  the other two, which is the one thing the pill has to say out loud — see
 *  `pills.js`. Mirrors `redetail.target`: doubling a canvas already on the /32
 *  grid is what puts it on the /64 grid the guide's dilation needs, which is why
 *  the factor is the model's and not a number anyone gets to set.
 *
 *  `backend` is passed explicitly by the one caller that has to ask about a
 *  finish the piece has *not* chosen: the option row offering it, which has to
 *  print the size you would get before you get it. Default is the piece's own
 *  choice, which is what every readout wants. */
export function redetailTarget(target, ratio, backend = upscalerOf(target)) {
  if (!backend) return null;
  const rules = rulesFor(pieceFamily(target));
  const [width, height] = resolveCanvas(ratio, sampleEdge(target), rules);
  return { sampled: { width, height }, scale: backend.scale,
           width: width * backend.scale, height: height * backend.scale };
}

/**
 * The face pass. Mirrors `compile.face_piece` / `compile.face_for`.
 *
 * H3 draws a face badly in proportion to how small the head is in frame, which
 * is not something a bigger canvas reaches. So after a pass is decoded, the
 * face is cropped out frame by frame, re-drawn at a canvas where it fills the
 * picture, and composited back.
 *
 * The piece owns the two knobs and a card owns only the switch: "on", "off", or
 * nothing at all, which inherits. How the pass works is one answer per render;
 * what a card gets to say is whether this shot is one that needs it.
 */
export const DEFAULT_FACE_CANVAS = 512;
// The face pass belongs to the default family — it is written against that
// family's detector, frame grid and re-encode, and every other family declares
// `face: false` — so these are that family's edges, spelled as such. A family
// that grows a face pass brings its own bounds and these become a declaration.
export const MIN_FACE_CANVAS = VIDEO_RULES.minShortEdge;
export const MAX_FACE_CANVAS = VIDEO_RULES.nativeShortEdge;
export const DEFAULT_FACE_DENOISE = 0.45;
export const MIN_FACE_DENOISE = 0.1;
export const MAX_FACE_DENOISE = 0.9;
export const FACE_OVERRIDES = ["on", "off"];

/**
 * The DLSS 5 neural refiner: a material pass over the finished frames.
 *
 * Mirrors `neural.py` — its profiles, its ranges and its defaults — and the
 * same one block rides on a piece, a timeline and a pre-stage, because the
 * request is the same three questions whatever made the picture: which style,
 * how much of the model's detail and colour, how strongly it is blended. The
 * scale is read by stills only (a clip's history runs at the frame's own size)
 * and is carried on every block anyway, so a still made from a piece's
 * settings asks for what the piece asked for.
 *
 * Off is nothing: the block is written only while it is on, so every blob that
 * never asked round-trips to the bytes it always did.
 */
export const NEURAL_MODELS = ["auto", "small", "original"];
/** What a block that names no model was made with — there was only the one. */
export const NEURAL_LEGACY_MODEL = "original";
export const NEURAL_PROFILES = ["standard", "natural", "cinematic", "neutral"];
export const NEURAL_PRECISIONS = ["reference", "fast"];
export const NEURAL_RANGES = {
  scale: { min: 1, max: 4, step: 0.25, default: 1 },
  detail: { min: 0, max: 4, step: 0.25, default: 1.25 },
  colour: { min: 0, max: 2, step: 0.25, default: 0 },
  intensity: { min: 0, max: 1, step: 0.05, default: 1 },
  structure: { min: 0, max: 2, step: 0.05, default: 1 },
  tone: { min: 0, max: 2, step: 0.05, default: 1 },
  skin: { min: 0, max: 2, step: 0.05, default: 1 },
};

/** What each style preset opens at, mirrored from `neural.PROFILE_DEFAULTS`.
 *  The strengths are the preset's; everything else on a block is shared. See
 *  that table for why colour starts at 0 and why neutral's row changes nothing. */
const NEURAL_DRIVER = { structure: 1, tone: 1, auto_mask: false, skin: 1 };
export const NEURAL_PROFILE_DEFAULTS = {
  standard: { detail: 1.25, colour: 0, intensity: 1, ...NEURAL_DRIVER },
  natural: { detail: 1, colour: 0, intensity: 1, ...NEURAL_DRIVER },
  cinematic: { detail: 1.25, colour: 0, intensity: 1, ...NEURAL_DRIVER },
  neutral: { detail: 1, colour: 0, intensity: 1, ...NEURAL_DRIVER, structure: 0, tone: 0 },
};

/** The setups the pack brings, mirrored from `neural.SETUPS` — whose numbers
 *  they are is written there. Looks only: neither names a model, a scale or a
 *  precision, so putting one on leaves those where they were. */
export const NEURAL_SETUPS = {
  "AI faces": { profile: "standard", detail: 1, colour: 0, intensity: 1,
                structure: 1.5, tone: 1, auto_mask: true, skin: 2 },
  "Subtle": { profile: "standard", detail: 1, colour: 0, intensity: 1,
              structure: 0.65, tone: 0.3, auto_mask: true, skin: 0.25 },
};

export const NEURAL_DEFAULTS = {
  on: false, model: "auto", profile: "standard", scale: 1, precision: "reference",
  ...NEURAL_PROFILE_DEFAULTS.standard,
};

/** The whole block a preset opens at. Mirrors `neural.defaults_for`. */
export const neuralDefaultsFor = (profile) => {
  const name = NEURAL_PROFILES.includes(profile) ? profile : NEURAL_DEFAULTS.profile;
  return { ...NEURAL_DEFAULTS, profile: name, ...NEURAL_PROFILE_DEFAULTS[name] };
};

export const emptyNeural = () => ({ ...NEURAL_DEFAULTS });

/** Upstream's extent rule, mirrored from `neural.py`: the network runs on the
 *  frame resampled by the scale, on a 64 grid of at least 320 a side, and costs
 *  about a gigabyte per megapixel of *that* at float32 — half in fast. */
export const NEURAL_MIN_EXTENT = 320;
export const NEURAL_EXTENT_MULTIPLE = 64;
export const NEURAL_GB_PER_MEGAPIXEL = 1.0;
export const NEURAL_FAST_FRACTION = 0.5;

const neuralAligned = (extent) =>
  Math.ceil(Math.max(NEURAL_MIN_EXTENT, extent) / NEURAL_EXTENT_MULTIPLE) * NEURAL_EXTENT_MULTIPLE;

/** The network's extent for a frame at `scale`. Mirrors `neural.network_extent`. */
export function neuralNetworkExtent(width, height, scale = 1) {
  return [neuralAligned(Math.round(width * scale)), neuralAligned(Math.round(height * scale))];
}

/** About how many gigabytes one frame costs. Mirrors `neural.estimate_gb`. */
export function neuralEstimateGb(width, height, scale = 1, precision = "reference") {
  const [w, h] = neuralNetworkExtent(width, height, scale);
  const gigabytes = (w * h / 1_000_000) * NEURAL_GB_PER_MEGAPIXEL
    * (precision === "fast" ? NEURAL_FAST_FRACTION : 1);
  return Math.round(gigabytes * 100) / 100;
}

const neuralNumber = (value, range) => {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(range.max, Math.max(range.min, number)) : range.default;
};

/** Whatever was in the blob, clamped onto `neural.py`'s ranges. */
export function parseNeural(raw) {
  const given = raw && typeof raw === "object" ? raw : {};
  // A missing strength opens where its *preset* opens, as `Request.of` does.
  // The model is the exception: a block in use that names none was tuned on the
  // original network and goes on meaning it.
  const legacy = given.on === true || "profile" in given;
  const block = { ...neuralDefaultsFor(given.profile),
                  ...(legacy ? { model: NEURAL_LEGACY_MODEL } : {}), ...given };
  block.on = block.on === true;
  block.auto_mask = block.auto_mask === true;
  if (!NEURAL_MODELS.includes(block.model)) block.model = NEURAL_DEFAULTS.model;
  if (!NEURAL_PROFILES.includes(block.profile)) block.profile = NEURAL_DEFAULTS.profile;
  if (!NEURAL_PRECISIONS.includes(block.precision)) block.precision = NEURAL_DEFAULTS.precision;
  for (const key of Object.keys(NEURAL_RANGES)) block[key] = neuralNumber(block[key], NEURAL_RANGES[key]);
  return block;
}

/** Absent while it is off, so every blob that never asked for one is unchanged. */
export const serializeNeural = (block) => (block?.on
  ? { neural: { on: true, model: block.model, profile: block.profile, scale: block.scale,
                detail: block.detail, colour: block.colour, intensity: block.intensity,
                structure: block.structure, tone: block.tone, auto_mask: block.auto_mask,
                skin: block.skin, precision: block.precision } }
  : {});

/**
 * The guide-LoRA pass: every written pass generated again from noise with
 * itself pinned as an aligned guide, under a file trained to map one video to
 * another — a sharpener, a style transfer. H3's alone (`families/h3/guidelora.py`
 * is authoritative; the capability block carries its checkpoints and the
 * strength's stops). One block on a piece and on a timeline; off is nothing,
 * so a blob that never asked round-trips to the bytes it always did.
 */
export const GUIDE_LORA_STRENGTH = { min: 0, max: 2, step: 0.05, default: 1 };
export const GUIDE_LORA_DEFAULT_CHECKPOINT = "ref2va";
export const emptyGuideLora = () => ({
  on: false, lora: "", strength: GUIDE_LORA_STRENGTH.default, prompt: "",
  checkpoint: GUIDE_LORA_DEFAULT_CHECKPOINT,
  // A reference picture beside the guide — a look's frame, `atlas:000123` —
  // presented as <Picture 1>. What a restyle sets; a sharpen leaves it empty.
  picture: "",
  // What the look is called, for the pill. The picture is the fact; this is
  // its name, and a hand-edited block that names none reads as the picture.
  look: "",
});

/** Whatever was in the blob, clamped onto `guidelora.py`'s ranges. */
export function parseGuideLora(raw, family = DEFAULT_VIDEO_FAMILY) {
  const block = emptyGuideLora();
  const given = raw && typeof raw === "object" ? raw : {};
  block.on = given.on === true;
  if (typeof given.lora === "string") block.lora = given.lora.trim();
  const strength = Number(given.strength);
  block.strength = Number.isFinite(strength)
    ? Math.min(GUIDE_LORA_STRENGTH.max, Math.max(GUIDE_LORA_STRENGTH.min, strength))
    : GUIDE_LORA_STRENGTH.default;
  if (typeof given.prompt === "string") block.prompt = given.prompt.trim();
  if (typeof given.picture === "string") block.picture = given.picture.trim();
  if (typeof given.look === "string") block.look = given.look.trim();
  const allowed = videoFamily(family).capabilities?.guide_lora?.checkpoints
    ?? [GUIDE_LORA_DEFAULT_CHECKPOINT];
  block.checkpoint = allowed.includes(given.checkpoint)
    ? given.checkpoint : GUIDE_LORA_DEFAULT_CHECKPOINT;
  return block;
}

/** The published caption for a guide file, off the family's table, or "".
 *  Mirrors `guidelora.caption_for`: the stem, lower-cased, first match wins. */
export function guideLoraCaption(name, family = DEFAULT_VIDEO_FAMILY) {
  const stem = String(name ?? "").split("/").pop().toLowerCase();
  const table = videoFamily(family).capabilities?.guide_lora?.captions ?? [];
  return table.find((entry) => stem.includes(entry.match))?.prompt ?? "";
}

/** Absent while it is off, so every blob that never asked for one is unchanged. */
export const serializeGuideLora = (block) => (block?.on
  ? { guide_lora: { on: true, lora: block.lora, strength: block.strength,
                    prompt: block.prompt, checkpoint: block.checkpoint,
                    picture: block.picture, look: block.look } }
  : {});

/** The roles the pass can play, off the family's table — `guidelora.ROLES`:
 *  `{key, label, match, blurb, prompt}`, the style role with its grammar too.
 *  Empty where the family has no guide pass. */
export const guideLoraRoles = (family = DEFAULT_VIDEO_FAMILY) =>
  videoFamily(family).capabilities?.guide_lora?.roles ?? [];

/** The role a file plays, by its name — the first row whose `match` is in the
 *  stem, lower-cased — or null for a file the table does not know. */
export function guideLoraRole(name, family = DEFAULT_VIDEO_FAMILY) {
  const stem = String(name ?? "").split("/").pop().toLowerCase();
  if (!stem) return null;
  return guideLoraRoles(family).find((role) => stem.includes(role.match)) ?? null;
}

/** The style file's caption grammar, off the family's table: `{match, prefix,
 *  picture_form}`. Mirrors `guidelora.STYLE`; null where the family has none. */
export const guideLoraStyle = (family = DEFAULT_VIDEO_FAMILY) =>
  videoFamily(family).capabilities?.guide_lora?.style ?? null;

/** The sentence a restyle tells the file: the trigger, the picture form, then
 *  the attributes — lower-case, comma-separated, one full stop. */
export function restyleCaption(attributes, family = DEFAULT_VIDEO_FAMILY) {
  const style = guideLoraStyle(family);
  if (!style) return "";
  const list = attributes.map((word) => String(word).trim().toLowerCase()).filter(Boolean);
  return `${style.prefix} ${style.picture_form} ${list.join(", ")}.`;
}

/** Whether a guide-LoRA block is a restyle: it carries a picture. The pill
 *  reads its label off this. */
export const isRestyle = (block) => Boolean(block?.on && block.picture);

export const emptyFace = () => ({
  on: false, canvas: DEFAULT_FACE_CANVAS, denoise: DEFAULT_FACE_DENOISE,
});

export function parseFace(raw) {
  const face = { ...emptyFace(), ...(raw && typeof raw === "object" ? raw : {}) };
  const canvas = Number(face.canvas);
  const denoise = Number(face.denoise);
  face.on = Boolean(face.on);
  face.canvas = Number.isFinite(canvas)
    ? Math.min(MAX_FACE_CANVAS, Math.max(MIN_FACE_CANVAS,
        Math.round(canvas / VIDEO_RULES.multiple) * VIDEO_RULES.multiple))
    : DEFAULT_FACE_CANVAS;
  face.denoise = Number.isFinite(denoise)
    ? Math.min(MAX_FACE_DENOISE, Math.max(MIN_FACE_DENOISE, denoise))
    : DEFAULT_FACE_DENOISE;
  return face;
}

/** Absent while it is off, so every blob that never asked for one is unchanged. */
export const serializeFace = (face) =>
  (face?.on ? { face: { on: true, canvas: face.canvas, denoise: face.denoise } } : {});

/** What one card's switch says: "on", "off", or "" for inherit. */
export const faceOverride = (segment) =>
  (FACE_OVERRIDES.includes(segment?.face) ? segment.face : "");

/** Whether this shot runs the face pass, piece and card taken together. */
export const faceOn = (piece, segment) => {
  const override = faceOverride(segment);
  if (override) return override === "on" && Boolean(piece?.face?.on);
  return Boolean(piece?.face?.on);
};

/** Whether any shot on this strip runs one — what decides if a detector is
 *  needed at all. Mirrors the `face` flag `render.emit` hands `models.check`. */
export const faceAnywhere = (timeline) =>
  Boolean(timeline?.face?.on)
  && (timeline.segments ?? []).some((segment) => !isClip(segment) && faceOn(timeline, segment));

const clampRefineDenoise = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_REFINE_DENOISE;
  return Math.min(MAX_REFINE_DENOISE, Math.max(MIN_REFINE_DENOISE, n));
};
const parseRefineUpscaler = (value) =>
  REFINE_UPSCALERS.includes(value) ? value : DEFAULT_REFINE_UPSCALER;
const clampRefineSteps = (value) => {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_REFINE_STEPS;
  return Math.min(MAX_REFINE_STEPS, Math.max(0, n));
};
/** The two-pass knobs' serialization, absent at their defaults. */
const serializeRefine = (owner) => ({
  ...(owner.refine_denoise !== DEFAULT_REFINE_DENOISE
    ? { refine_denoise: owner.refine_denoise } : {}),
  ...(owner.refine_upscaler !== DEFAULT_REFINE_UPSCALER
    ? { refine_upscaler: owner.refine_upscaler } : {}),
  ...(owner.refine_steps !== DEFAULT_REFINE_STEPS
    ? { refine_steps: owner.refine_steps } : {}),
});

/** A fresh generation. `prefix` is where its renders land when the blob does
 *  not say — the video default, or the stills folder for the pre-stage's H3
 *  branch, whose request is one of these too. */
export function emptyState() {
  return {
    version: 1,
    prompt: "",
    // The refiner's rewrite of `prompt`, when there is one: `{body, sections?,
    // source, model, enabled}`. Stored with its `@handles` intact rather than
    // with H3's ordinals in it, so compile.py substitutes it exactly as it
    // substitutes typed text and attaching an asset re-labels it correctly.
    refined: null,
    // The two Context-IR audio fields. The timeline owns its own pair and hands
    // them down; a lone generation has nowhere else to keep them.
    soundscape: "",
    music: "",
    assets: [],
    // The cast, where this state is a lone generation — the pre-stage's H3
    // still. A timeline segment never carries one; the piece's is mirrored
    // down as `cast`, read-only, and this list stays empty there.
    subjects: [],
    loras: [],
    duration_s: DEFAULT_DURATION_S,
    // Whether the model picks the length instead. Only a family with a
    // duration head can — see `canDo(piece, "duration")` — and `duration_s`
    // stays what it is while auto is on, because it is the estimate the strip
    // counts with and what the card falls back to when auto goes off again.
    auto_duration: false,
    aspect: "16:9",
    short_edge: VIDEO_RULES.nativeShortEdge,
    // The two-pass choice and its two knobs. Owned wherever the canvas is
    // owned; all inert while the first-pass edge is not under the slider.
    upscale: UPSCALE_MODES[0],
    sample_edge: VIDEO_RULES.nativeShortEdge,
    refine_denoise: DEFAULT_REFINE_DENOISE,
    refine_upscaler: DEFAULT_REFINE_UPSCALER,
    refine_steps: DEFAULT_REFINE_STEPS,
    // The face pass, off until asked for. Owned wherever the canvas is owned.
    face: emptyFace(),
    // The DLSS 5 refiner over the finished frames, off until asked for.
    neural: emptyNeural(),
    // The guide-LoRA pass over the written passes, off until asked for.
    guide_lora: emptyGuideLora(),
    // "auto" follows the mode. Pinning it runs the same payload on the other
    // weights; compile.py decides which pins it will accept.
    checkpoint: "auto",
    // Which files to load. Owned by the node, not by a segment — a timeline
    // segment inherits the timeline's and never carries its own.
    models: emptyModels(),
    // And the upscale backend's own, on the same terms. Empty until a piece
    // asks to finish through one.
    upscale_models: emptyUpscalerModels(),
    // The turbo switch. Owned by the node for the same reason the weights are.
    turbo: emptyTurbo(),
    // The ControlNet guide, on the same terms — and for a stronger reason: a
    // guide is a clip laid along the whole piece, so a card cannot own one.
    guide: emptyGuide(),
  };
}

/** A blob's cast list, stripped to what the shelf and compile.py read. Shared
 *  by the timeline and by a still's request — the two places a cast is stored,
 *  and the same shape in both. */
function parseSubjects(raw, family = DEFAULT_VIDEO_FAMILY) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && typeof s.handle === "string")
    // Seeded on the way in, which is the repair that gives a piece written
    // before the rows existed a row per attribute. See `seedSubject`.
    .map((s) => seedSubject({
      handle: s.handle,
      from: Array.isArray(s.from) ? s.from.filter((h) => typeof h === "string") : [],
      takes: SUBJECT_TAKES.includes(s.takes) ? s.takes : "person",
      ...(s.description ? { description: String(s.description) } : {}),
      ...(subjectFeatures(s).length ? { features: subjectFeatures(s) } : {}),
      // Two states, one empty list: see `seedSubject`. Written only where it is
      // true, so a piece nobody has opened since is byte-identical.
      ...(s.seeded ? { seeded: true } : {}),
      ...(motionOf(s).length ? { motion: motionOf(s) } : {}),
      ...(s.voice ? { voice: String(s.voice) } : {}),
      ...(replacesOf(s).length ? { replaces: replacesOf(s) } : {}),
      ...(s.replaces_what ? { replaces_what: String(s.replaces_what) } : {}),
      ...(SUBJECT_MARKERS.includes(s.relationship) ? { relationship: s.relationship } : {}),
      ...(Object.keys(subjectNotes(s)).length ? { notes: subjectNotes(s) } : {}),
      ...(Object.keys(subjectTriggers(s)).length ? { triggers: subjectTriggers(s) } : {}),
      ...parseWears(s, family),
    }));
}

/** A blob's `wears`, and the flat `loras` list a blob written before the rows
 *  existed carries — which was the piece's family's all along, and is read as
 *  that family's row. Mirrors `subjects.parse`. */
function parseWears(s, family) {
  family = castFamily(family);
  const wears = { ...subjectWears(s) };
  const legacy = Array.isArray(s.loras) ? s.loras.filter((e) => e && typeof e.name === "string" && e.name.trim()) : [];
  if (legacy.length && !wears[family]) wears[family] = { loras: legacy };
  for (const [id, row] of Object.entries(wears)) {
    const kept = { ...(row.send ? { send: row.send } : {}),
                   ...(Array.isArray(row.loras) && row.loras.length ? { loras: row.loras } : {}) };
    if (Object.keys(kept).length) wears[id] = kept; else delete wears[id];
  }
  return Object.keys(wears).length ? { wears } : {};
}

/** The cast as the blob stores it. A subject is written as it is held, bar
 *  the LoRAs they wear, which go through the stack's own serializer so an
 *  entry on a person and the same entry on the piece are the same bytes. */
function serializeSubjects(subjects) {
  return subjects.map((subject) => {
    const { wears: _dropped, loras: _legacy, ...rest } = subject;
    const wears = serializeWears(subject);
    return wears ? { ...rest, wears } : rest;
  });
}

/** The wardrobe as the blob stores it: a row per family that says something,
 *  each family's LoRAs through the stack's own serializer *for that family*
 *  — a checkpoint claim means nothing on a family that routes between none.
 *  Exported for the library, whose stored member is the same bytes. */
export function serializeWears(subject) {
  const out = {};
  for (const [family, row] of Object.entries(subjectWears(subject))) {
    const loras = Array.isArray(row.loras) ? row.loras : [];
    const kept = { ...(row.send ? { send: row.send } : {}),
                   ...(loras.length ? { loras: serializeLoras(loras, family) } : {}) };
    if (Object.keys(kept).length) out[family] = kept;
  }
  return Object.keys(out).length ? out : null;
}

export function parseState(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const state = { ...emptyState(), ...parsed };
      // Workflows saved before LoRAs existed have no key at all, and a
      // hand-edited blob can have the wrong type in it.
      if (!Array.isArray(state.loras)) state.loras = [];
      // A prompt of only whitespace is no prompt: the compiler strips it to
      // nothing, and the box's placeholder hangs off the box being empty. Old
      // saves carry a "\n" from a box cleared to the browser's own <br>.
      if (typeof state.prompt !== "string" || !state.prompt.trim()) state.prompt = "";
      if (!Array.isArray(state.assets)) state.assets = [];
      if (!state.refined || typeof state.refined !== "object") state.refined = null;
      for (const key of ["soundscape", "music"]) {
        if (typeof state[key] !== "string") state[key] = "";
      }
      if (!CHECKPOINT_CHOICES.includes(state.checkpoint)) state.checkpoint = "auto";
      // A hand-edited blob can hold anything, and a card carrying the flag
      // from a piece that has since been switched to a family with no duration
      // head means "the number beside it" — the same reading `compile_request`
      // gives it, so the pill and the queue agree.
      state.auto_duration = state.auto_duration === true;
      if (!UPSCALE_MODES.includes(state.upscale)) state.upscale = UPSCALE_MODES[0];
      state.sample_edge = clampSampleEdge(state.sample_edge,
                                          rulesFor(pieceFamily(state)));
      state.refine_denoise = clampRefineDenoise(state.refine_denoise);
      state.refine_upscaler = parseRefineUpscaler(state.refine_upscaler);
      state.refine_steps = clampRefineSteps(state.refine_steps);
      state.face = parseFace(state.face);
      state.neural = parseNeural(state.neural);
      // The screens this shot replaces (`screens.js`). Absent is none, which
      // is what every card written before them says.
      state.screens = parseScreens(state.screens);
      if (!state.screens.length) delete state.screens;
      state.guide_lora = parseGuideLora(state.guide_lora, pieceFamily(state));
      state.models = parseModels(state.models);
      state.upscale_models = parseUpscalerModels(state.upscale_models);
      state.turbo = parseTurbo(state.turbo);
      state.guide = parseGuide(state.guide, pieceFamily(state));
      normalizeCheckpoint(state);
      // The cast, on the same terms a timeline's is read — a still's request
      // holds one of its own, there being no piece above it to hold it.
      state.subjects = parseSubjects(state.subjects, pieceFamily(state));
      for (const asset of state.assets) {
        if (asset?.kind !== "video") continue;
        // Workflows saved before the picture/sound split carry the two-state
        // `with_audio` boolean. compile.py still reads it; the editor works in
        // tracks from here on, so it is converted on the way in.
        if (!TRACKS.includes(asset.track)) asset.track = asset.with_audio ? "picture+sound" : DEFAULT_TRACK;
        delete asset.with_audio;
      }
      return state;
    }
  } catch {
    // A malformed blob is recoverable: fall back to empty rather than leaving
    // the node unusable. The user's text is gone either way.
  }
  return emptyState();
}

/** LoRA entries, stripped to what compile.py reads. Shared by a segment's own
 *  list and the timeline's global one — they are the same kind of entry and are
 *  merged into one stack by `compile.merge_loras`.
 *
 *  Exported for the LoRA manager's saved stacks, which are preset bodies: a
 *  stack kept from that window and one captured by the preset library have to be
 *  the same bytes, and the way to be sure of that is one serializer. */
export function serializeLoras(entries, family = DEFAULT_VIDEO_FAMILY) {
  return entries.map((entry) => {
    const out = { name: entry.name, strength: round2(entry.strength) };
    if (entry.enabled === false) out.enabled = false;
    // The soundtrack damping, only where it was turned down: full is what an
    // absent key means to `lora.modality`, and it was never written at all
    // before this — a clone or a reload put every slider back to 1 (#52).
    if (Number.isFinite(entry.audio) && entry.audio !== 1) out.audio = round2(entry.audio);
    // The unconditional branch's weight, only where it was set apart from the
    // strength: absent means the same weight on both checkpoints.
    if (Number.isFinite(entry.uncond) && round2(entry.uncond) !== round2(entry.strength)) {
      out.uncond = round2(entry.uncond);
    }
    // The literal words, not a pointer at the sidecar: creator_data has to
    // still say what it means on a machine where that LoRA is missing.
    if (entry.triggers?.length) out.triggers = [...entry.triggers];
    // Absent means both checkpoints, so the common case adds nothing — and on
    // a family that routes between none, `modes` means nothing at all and is
    // never written.
    if (!claimsBoth(entry, family)) out.modes = [...entry.modes];
    return out;
  });
}

/** The refiner's rewrite, stripped to what compile.py reads, or nothing.
 *
 *  An empty body is nothing at all rather than an empty rewrite: reverting
 *  should leave a blob that looks like one the refiner was never run on. */
function serializeRefined(refined) {
  const body = (refined?.body ?? "").trim();
  const sections = refined?.sections;
  // A timeline's own `refined` may hold nothing but `replaced` — a chained
  // refine-all writes the rewritten global prompt and audio into the visible
  // fields and keeps only the originals here — and dropping it would leave
  // Revert nothing to restore after a reload.
  if (!body && !sections && !refined?.replaced) return {};
  return {
    refined: {
      ...(body ? { body } : {}),
      // The rewrite is the shot alone, and compile joins the global prompt in
      // front of it as it does for typed text. Absent means it absorbed the
      // join when it was written, and compile leaves it whole.
      ...(refined.scope === "shot" ? { scope: "shot" } : {}),
      ...(sections ? { sections: { ...sections } } : {}),
      // Kept so the panel can say the prompt has moved on since; compile.py
      // never reads either, and both are small enough not to be worth splitting
      // out of the one object that says "this was refined".
      source: refined.source ?? "",
      ...(refined.model ? { model: refined.model } : {}),
      // Which template wrote this prose, and whether it was pinned — kept for
      // the same reason as `model`: after a reload it is the only record of
      // which form the stored rewrite is in.
      ...(refined.template ? { template: refined.template } : {}),
      ...(refined.forced ? { forced: true } : {}),
      // What the rewrite overwrote in `soundscape` and `music`, so Revert puts
      // them back rather than leaving generated prose in fields the user never
      // typed in — including after a reload, which is exactly when nobody
      // remembers what was in them.
      // Two empty strings when that is what was there: "the user had typed
      // nothing" is the fact Revert needs most, and dropping it as falsy would
      // leave the rewrite's own prose behind on exactly that case.
      ...(refined.replaced ? { replaced: { ...refined.replaced } } : {}),
      // Absent means on, so the common case adds nothing.
      ...(refined.enabled === false ? { enabled: false } : {}),
    },
  };
}

/** A handle no file of the piece has now, so a citation cannot mean two files. */
function freePictureHandle(timeline) {
  const taken = new Set((timeline.assets ?? []).map((asset) => asset.handle));
  for (const segment of timeline.segments ?? []) for (const asset of segment.assets ?? []) taken.add(asset.handle);
  for (let n = 1; ; n += 1) if (!taken.has(`img-${n}`)) return `img-${n}`;
}

/**
 * Put a picture on the piece: as the frame shot `index` opens or ends on, as a
 * reference of that shot, or with `index` null as a reference of the whole
 * piece. A frame already there is replaced. `made` is how Stagehand made it,
 * kept beside the file (see `madeRecord`). Throws the sentence a refusal is
 * said in, and has then changed nothing that matters: callers try it on a
 * copy first. -> `{asset, replaced}`.
 */
export function placePicture(timeline, { index, role }, filename, made = null) {
  const target = index === null ? timeline : timeline.segments[index];
  target.assets ??= [];
  const replaced = role === "reference" ? null : frameAsset(target, role);
  if (index !== null && role !== "reference") {
    const why = blockedReason(target, role);
    if (why) throw new Error(why);
  }
  const asset = { handle: freePictureHandle(timeline), kind: "image", role, filename,
    ...(role === "reference" ? { ref_size: "max" } : {}), ...(made ? { made } : {}) };
  if (replaced) target.assets = target.assets.filter((entry) => entry !== replaced);
  target.assets.push(asset);
  const problem = overflow(target, timeline);
  if (problem) throw new Error(problem);
  return { asset, replaced };
}

/** An asset's `made` record, cleaned, or null. */
function madeRecord(made) {
  if (!made || typeof made !== "object" || typeof made.text !== "string") return null;
  const strings = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === "string" && item) : []);
  const from = strings(made.from), variants = strings(made.variants);
  return { text: made.text, ...(from.length ? { from } : {}), ...(variants.length > 1 ? { variants } : {}) };
}

/** Asset entries, stripped to what compile.py reads. Shared by a state's own
 *  list and the timeline's reference pool — same shape, same defaults. */
function serializeAssets(assets) {
  return assets.map((asset) => {
    const out = { handle: asset.handle, kind: asset.kind, role: asset.role, filename: asset.filename };
    // Absent means live, so nothing that was never muted grows a key.
    if (asset.enabled === false) out.enabled = false;
    if (asset.kind === "video") out.track = asset.track || DEFAULT_TRACK;
    // Only what departs from the backend's own default for the kind, so the
    // common setting adds nothing and an old blob round-trips unchanged.
    if (sizeable(asset) && refSize(asset) !== DEFAULT_REF_SIZE[asset.kind]) {
      out.ref_size = refSize(asset);
    }
    // Absent means the whole file, so a clip nobody trimmed adds nothing.
    if (asset.trim && asset.kind !== "image") {
      out.trim = { start: asset.trim.start, end: asset.trim.end };
    }
    // Absent means the whole picture, so an unnarrowed reference adds nothing
    // and compile.py refuses the field anywhere it means nothing.
    if (takeable(asset) && takes(asset) !== "full") {
      out.takes = takes(asset);
    }
    // Which tracing a guide is, in the bench's own vocabulary. Carried so both
    // ends can say when these weights were never post-trained on it — a worse
    // render rather than an impossible one. Only the bench knows: a drawing
    // picked back off the folder carries none, and an absent id says nothing
    // rather than something false.
    if (asset.role === "guide" && asset.op) out.op = asset.op;
    // How firmly this one drawing holds, where it says: a staged shot's guide
    // carries its own (`STAGING_HOLDS`), and absent is the switch's strength.
    if (asset.role === "guide" && Number.isFinite(asset.strength)) out.strength = round2(asset.strength);
    // The framing (`picture.js`), read by `crop.py` wherever the file is; and
    // a plate's panels, which are what the prompt cites and the picker
    // re-opens on. Neither was written until 2026-09-13: a window set in the
    // editor rendered whole and was forgotten on reload, and a cut-out came
    // back as the flat composite with its panels' handles gone.
    if (asset.crop) out.crop = { ...asset.crop };
    // The picture's saved renditions, by latent space (`compile.Asset.mods`).
    // Only where there are any, so a picture nobody saved adds nothing.
    if (asset.mods && Object.keys(asset.mods).length) out.mods = { ...asset.mods };
    // How a picture Stagehand made for the film was made: its words, what it
    // was made from, and the pictures made beside it. Nothing renders from it
    // (`compile._parse_assets` reads only what it knows); it is kept so the
    // picture can be made again, or swapped for one of the others.
    const made = madeRecord(asset.made);
    if (made) out.made = made;
    if (isPlate(asset)) {
      out.panels = asset.panels.map((panel) => ({
        handle: panel.handle, filename: panel.filename,
        ...(panel.cut ? { cut: true } : {}),
        ...(panel.takes && panel.takes !== "full" ? { takes: panel.takes } : {}),
        ...(panel.rect ? { rect: [...panel.rect] } : {}),
        ...(panel.points?.length ? { points: panel.points.map((p) => ({ ...p })) } : {}),
        ...(panel.crop ? { crop: { ...panel.crop } } : {}),
      }));
    }
    return out;
  });
}

/** The parts of a state every generation has, timeline segment or not.
 *  `family` is the *piece's* — a segment carries none of its own — and only
 *  decides what a LoRA's checkpoint claim is worth. */
function serializeCommon(state, family = DEFAULT_VIDEO_FAMILY) {
  return {
    prompt: state.prompt ?? "",
    ...serializeRefined(state.refined),
    // An empty field is emitted as nothing, which is not the same as "N/A" —
    // see contextir.compose. A segment leaving them blank inherits the
    // timeline's rather than clearing them.
    ...(state.soundscape?.trim() ? { soundscape: state.soundscape } : {}),
    ...(state.music?.trim() ? { music: state.music } : {}),
    assets: serializeAssets(state.assets),
    loras: serializeLoras(state.loras, family),
    duration_s: state.duration_s,
    // Only the deliberate state is written: absent is "the length is the
    // number beside it", which is what every blob written before the head
    // existed says and means.
    ...(state.auto_duration ? { auto_duration: true } : {}),
    // Absent means "follow the mode", so the common case adds nothing.
    ...(state.checkpoint && state.checkpoint !== "auto" ? { checkpoint: state.checkpoint } : {}),
    // The screens, only where there are some: a card without writes what it
    // always did, which is what keeps its segment a cache hit.
    ...(state.screens?.length ? { screens: serializeScreens(state.screens) } : {}),
  };
}

export function serializeState(state) {
  return JSON.stringify({
    version: 1,
    ...serializeCommon(state),
    aspect: state.aspect,
    short_edge: state.short_edge,
    // Absent means the default, so a blob that never left native adds nothing.
    // Native is the *piece's* family's — `first_pass_edge` reads an absent one
    // as that family's own edge, so comparing against another family's would
    // write out the number that was already going to be assumed.
    ...(state.upscale !== UPSCALE_MODES[0] ? { upscale: state.upscale } : {}),
    ...(state.sample_edge !== rulesFor(pieceFamily(state)).nativeShortEdge
      ? { sample_edge: state.sample_edge } : {}),
    ...serializeRefine(state),
    ...serializeFace(state.face),
    ...serializeNeural(state.neural),
    ...serializeGuideLora(state.guide_lora),
    // The cast, absent when nobody was cast — the same terms as the timeline's.
    // Not in serializeCommon: a segment's cast is the piece's, mirrored down,
    // and writing the mirror back would store every subject once per card.
    ...(state.subjects?.length
      ? { subjects: serializeSubjects(state.subjects) } : {}),
    // Not in serializeCommon: the weights belong to the node, and a timeline
    // segment goes through that function too. The turbo switch likewise.
    ...serializeModels(state.models),
    ...serializeUpscalerModels(state.upscale_models),
    ...serializeTurbo(state.turbo),
    ...serializeGuide(state.guide, pieceFamily(state)),
  }, null, 2);
}

// ---- timeline ---------------------------------------------------------------
//
// A timeline is a global prompt, one canvas, and a list of segments. A segment
// is an ordinary state — same assets, same LoRAs, same checkpoint routing, so
// the same editor drives it — minus the canvas, which belongs to the timeline
// because the segments are concatenated at the end and have to match, plus one
// flag saying whether it starts from the previous segment's last frame.

// Mirrors compile.MAX_SEGMENTS / compile.MAX_TIMELINE_MINUTES — two bounds on two
// quantities, and only the second is about work. Cards are bounded so a corrupt
// blob is refused before it is walked; how long the queue runs is a question
// about frames, because a pass is anything from 5 to 1445 of them and a run of
// cards is one generation. `canAddSegment` is what the strip actually asks.
export const MAX_SEGMENTS = 240;
export const MAX_TIMELINE_MINUTES = 30;

/** Mirrors compile.RENDER_MODES. "chained" is a generation per segment,
 *  concatenated; "single" is one generation whose description holds every
 *  segment as a `[Shot n]` with its own cut time.
 *
 *  Both are now readings of the same thing — see `passes` — and `render` is
 *  derived from the merge flags rather than set. It is still written, and still
 *  what every "is the whole strip one generation" question asks. */
export const RENDER_MODES = ["chained", "single"];
export const isSingle = (timeline) => timeline.render === "single";

/** Whether a segment is generated in the same pass as the one before it.
 *  Meaningless on the first — there is nothing in front of it to merge into —
 *  which `syncTimeline` keeps true by clearing it there. */
export const merged = (segment) => segment.merge === true;

/**
 * The strip as passes: `[{ start, end, segments }]`, in play order.
 *
 * Mirrors `compile.timeline_runs`. A pass is one generation, so a pass is what
 * a seam sits between, what a checkpoint and a LoRA stack belong to, and what
 * the cost line counts. Most passes are one segment long, which is what chained
 * always was; a strip merged end to end is one pass, which is what one pass
 * always was. The middle — a run of shots the model cuts between, chained to
 * the rest — is what neither could say.
 */
export function passes(timeline) {
  const runs = [];
  timeline.segments.forEach((segment, index) => {
    if (index && merged(segment)) runs[runs.length - 1].end = index + 1;
    else runs.push({ start: index, end: index + 1 });
  });
  return runs.map((run) => ({ ...run, segments: timeline.segments.slice(run.start, run.end) }));
}

/** The pass a segment is generated in. */
export function passOf(timeline, index) {
  return passes(timeline).find((pass) => index >= pass.start && index < pass.end);
}

/** Which pass, by position — what indexes anything held one-per-pass, such as
 *  `passWindows`. Separate from `passOf` because a caller with a window list in
 *  hand wants the subscript and not the pass. */
export function passIndexOf(timeline, index) {
  return passes(timeline).findIndex((pass) => index >= pass.start && index < pass.end);
}

/** Mirrors compile.DEFAULT_AUDIO_TAIL_S / MAX_AUDIO_TAIL_S. Short on purpose:
 *  the reference rows ride through every sampling step, and a long tail pushes
 *  the target's time origin away from the inherited start frame. */
export const DEFAULT_AUDIO_TAIL_S = 1.0;
export const MAX_AUDIO_TAIL_S = 4.0;

const clampTail = (value) => {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_AUDIO_TAIL_S;
  return Math.min(seconds, MAX_AUDIO_TAIL_S);
};

// ---- clip cards -------------------------------------------------------------
//
// A card that is not a generation: footage the user already has, cut into the
// piece and played as it is. Mirrors compile.SEGMENT_KINDS.
//
// It is a card rather than a reference because it occupies time on the strip —
// it has a length, a place in the order and seams on both sides of it, which
// is exactly what a shot has. A reference clip is something a generation looks
// at; this one is part of the finished video.

export const SEGMENT_KINDS = ["shot", "clip"];

/** Whether a card is supplied footage. Absent means a shot, which is every
 *  card written before clips existed. */
export const isClip = (segment) => segment?.kind === "clip";

/** A clip card's length: its trim's, or the whole file's as the probe read it.
 *  Not a setting — how much of the file plays is what decides it. */
export function clipSeconds(segment) {
  const trim = segment?.trim;
  if (trim && Number.isFinite(trim.start) && Number.isFinite(trim.end) && trim.end > trim.start) {
    return trim.end - trim.start;
  }
  return Number(segment?.duration_s) || 0;
}

/** Whether a clip card plays with its own sound. On unless the card says not:
 *  a clip chosen for a moment of action is usually wanted for the sound of it. */
export const clipSound = (segment) => segment?.sound !== false;

/**
 * A clip card, from what the picker and the probe route between them know.
 *
 * `width`/`height` are the file's own, and are what lets the timeline take its
 * aspect from the footage without the backend opening the file. `has_audio` is
 * the probe's too — a clip with no soundtrack cannot carry one across a seam,
 * and the switch has to be able to say so rather than fail at queue time.
 */
export function clipSegment({ filename, duration, width, height, hasAudio }) {
  return {
    kind: "clip",
    filename,
    duration_s: Number(duration) || 0,
    ...(width && height ? { width, height } : {}),
    // Serialized only when false: a seam out of it has no sound to carry.
    has_audio: hasAudio !== false,
    // The seam in front of a clip runs backwards: the shot before it ends on
    // this clip's opening frame. Off on a new card, unlike a new shot's seam,
    // because turning it on changes how the card *before* it is generated —
    // it pins that generation's last frame, which a shot carrying references
    // cannot do. A hard cut is the one default that is always available.
    continue: false,
    continue_audio: false,
  };
}

// ---- takes and holds --------------------------------------------------------
//
// A piece built a pass at a time. Mirrors the same section of compile.py, which
// is where the argument for the shape lives; what is here is what the strip
// needs to draw it.
//
// Two keys and four readings. `hold` takes a card out of the next render;
// `take` is the render it already has. Held with a take is a card playing the
// film it already has, held without one is a card that has not been shot yet,
// and no hold at all is a card that is sampled — whether or not an old take is
// sitting on it, because retaking is the absence of a hold rather than a mode
// of its own.
//
// Neither belongs to a clip card: it is played rather than generated, so "not
// in the next render" could only mean "not in the piece", which is what
// removing it is for.

/** Whether this card is out of the next render. Mirrors `compile.is_held`. */
export const isHeld = (segment) => !isClip(segment) && segment?.hold === true;

/** The render this card has, kept or not. A card being retaken still has last
 *  time's until this one lands. */
export const takeOn = (segment) =>
  (segment?.take && String(segment.take.filename || "").trim() ? segment.take : null);

/** Whether this card plays a take instead of being sampled. Mirrors
 *  `compile.take_of`: a take only counts while the card is held, because a take
 *  on a card that is in the render is a take about to be replaced. */
export const isKept = (segment) => isHeld(segment) && takeOn(segment) !== null;

/** Whether a pass is sampled by the next render. A pass is one generation and
 *  there is no half of one to hold, so the run's first card answers for it —
 *  the same place the seam flags and the mode are read from. */
export const passShot = (pass) => !isClip(pass.segments[0]) && !isHeld(pass.segments[0]);

/**
 * Whether a pass's take is locked: kept whatever happens to the piece around it.
 *
 * A kept take is kept *until something says otherwise*, and nearly everything
 * says otherwise — a comma in the shot's sentence, a new take of the shot it
 * continues from, a card dragged past it. That is the right default (a take
 * that no longer describes its card is last week's shot shipped quietly) and
 * the wrong one for the take you have decided is the shot. A lock is that
 * decision written down: `releaseEdited`, `reshoot`, `releaseRearranged` and
 * `settleHolds` all pass it by, and only the lock's own button lets it go.
 *
 * Frontend only, like `hold`'s bookkeeping: a locked pass is a held pass with
 * a take, which is all `compile.py` ever needs to know, and the key is popped
 * from the request with the rest of the card's bookkeeping. A lock with no take
 * behind it means nothing and is cleared by `settleHolds`. Read off the pass's
 * first card, like the hold.
 */
export const isLocked = (segment) =>
  !isClip(segment) && segment?.lock === true && takeOn(segment) !== null;

/** The film a pass head plays, by name: a clip's file or a take's, or null. */
const filmName = (head) => (isClip(head) ? head.filename : takeOn(head)?.filename) ?? null;

/**
 * A card's own seed, or null for the piece's.
 *
 * Absent is the default and means the number on the node: a piece is one look
 * and the seed is the handle on it. A card carries one when it has been retaken
 * until it came out right — the number that made that take is a fact about the
 * take. Mirrors `compile.segment_seed`.
 */
export function segmentSeed(segment) {
  const raw = segment?.seed;
  if (raw === null || raw === undefined || raw === "") return null;
  const seed = Number(raw);
  return Number.isInteger(seed) && seed >= 0 ? seed : null;
}

/** The seed the card at `index` has from the piece: the piece's, or that plus
 *  its pass's place where every shot has one of its own. */
export function inheritedSeed(timeline, index, piece) {
  return timeline.seeds === "each" ? piece + passOf(timeline, index).start : piece;
}

/** The seed the card at `index` samples on: its pass's own, or the inherited
 *  one. Mirrors `compile.shot_seed`. */
export function shotSeed(timeline, index, piece) {
  return segmentSeed(passOf(timeline, index).segments[0]) ?? inheritedSeed(timeline, index, piece);
}

/**
 * The takes a finished render reported, onto the cards that made them.
 *
 * -> whether any landed. Report numbers address the submitted snapshot, not
 * the live strip. Its persistent card ids survive reloads/reorders; a removed
 * card's result remains in history rather than landing on an identical copy.
 *
 * A take that lands is kept: its pass is held, so the next render plays it
 * rather than sampling it again. The reel's rule is that film which exists is
 * kept until something says otherwise — an edit to the card (see
 * `releaseEdited`) or an explicit `reshoot`. Keeping it here is what lets a
 * second render shoot only what changed instead of the whole piece.
 *
 * `stamp` comes from that same submitted snapshot, so an edit made while the
 * render ran is not approved by landing: that take is attached but left in
 * the next render, and so is everything that follows from it.
 */
export function attachTakes(timeline, reports, queued = null) {
  // One serialization for the whole report rather than one per take: the strip
  // is the thing being hashed, and it is the same strip for all of them.
  const stamps = stampsOf(timeline);
  let landed = false;
  const arrived = [];
  for (const report of reports ?? []) {
    const number = Number(report.segment);
    const index = queued ? queuedIndex(timeline, queued, number, stamps) : number - 1;
    if (index < 0) continue;
    const segment = timeline.segments[index];
    if (!segment || isClip(segment)) continue;
    // Stamped as the card was when it was queued where that is known, so an
    // edit made while its own render ran is marked rather than shipped.
    segment.take = takeFrom(report, queued?.stamps[number - 1] ?? stamps[index]);
    // A locked pass shot on purpose stays locked, to the take that just came
    // back: the lock says "this pass plays its take", and asking for a new one
    // is asking for which take that is.
    if (segment.take.stamp === stamps[index] || segment.lock === true) holdPassAt(timeline, index, true);
    arrived.push(index);
    landed = true;
  }
  // What each new take was made from, written once every take of the report is
  // on its card so a pass shot together with its source names the new film.
  // `settleHolds` reads it to tell a take that continued from film the piece
  // no longer has.
  if (arrived.length) {
    const runs = passes(timeline);
    const sources = passSources(timeline);
    for (const index of arrived) {
      const k = passIndexOf(timeline, index);
      const take = takeOn(timeline.segments[index]);
      if (k >= 0 && take) take.from = [...sources[k]].sort((a, b) => a - b).map((j) => filmName(runs[j].segments[0]));
    }
  }
  if (landed) settleHolds(timeline);
  return landed;
}

// ---- the reel: what has to be shot again ------------------------------------
//
// A pass reads from earlier passes in two ways: its seam continues from one
// (picture and sound share a source — `compile.py` reads `continue_from` for
// both), and its storyboard sheet draws frames from others. Either way, a new
// take upstream is a different input, so the take downstream describes a piece
// that no longer exists. These are the passes that follow it.

/** Per pass, the set of earlier pass indices it reads from. */
export function passSources(timeline) {
  const runs = passes(timeline);
  const where = (segmentIndex) =>
    runs.findIndex((pass) => segmentIndex >= pass.start && segmentIndex < pass.end);
  return runs.map((pass, k) => {
    const sources = new Set();
    const head = pass.segments[0];
    if (k && !isClip(head) && (continues(head) || continuesAudio(head))) {
      const from = where(continueSource(head, pass.start) - 1);
      if (from >= 0 && from < k) sources.add(from);
    }
    for (const { pass: drawn } of storyboardSheet(timeline, pass.start)) {
      const from = runs.indexOf(drawn);
      if (from >= 0 && from < k) sources.add(from);
    }
    return sources;
  });
}

/**
 * The passes that would have to be shot again if pass `passIndex` were.
 *
 * -> ascending pass indices, not including `passIndex` itself. Transitive: a
 * pass that continues from one that continues from this one follows it too.
 * A clip pass is never in the list — it is played, not generated — and a pass
 * that reads from a clip does not follow anything through it.
 */
export function followers(timeline, passIndex) {
  const runs = passes(timeline);
  const sources = passSources(timeline);
  const affected = new Set([passIndex]);
  for (let k = passIndex + 1; k < runs.length; k += 1) {
    // A locked pass keeps its take whatever it continues from, so nothing
    // follows through it either: what comes after it reads film that stays.
    if (isClip(runs[k].segments[0]) || isLocked(runs[k].segments[0])) continue;
    for (const from of sources[k]) {
      if (affected.has(from)) { affected.add(k); break; }
    }
  }
  affected.delete(passIndex);
  return [...affected].sort((a, b) => a - b);
}

/** Hold or release a whole pass, found by any card in it. -> whether it changed. */
function holdPassAt(timeline, index, held) {
  const pass = passOf(timeline, index);
  if (!pass || isClip(pass.segments[0])) return false;
  let changed = false;
  for (const segment of pass.segments) {
    if (held === (segment.hold === true)) continue;
    if (held) segment.hold = true; else delete segment.hold;
    changed = true;
  }
  return changed;
}

/** Release every pass that has nothing to play, or that reads from a pass in
 *  the next render. -> changed. The two invariants the reel keeps: a held pass
 *  always has a take (a hold with nothing behind it would drop the shot from
 *  the piece), and nothing kept continues from something about to be replaced,
 *  or the piece would splice a take onto film that no longer exists. */
function settleHolds(timeline) {
  const runs = passes(timeline);
  const sources = passSources(timeline);
  let changed = false;
  runs.forEach((pass, k) => {
    const head = pass.segments[0];
    if (isClip(head)) return;
    // A lock with nothing behind it locks nothing.
    if (head.lock === true && !takeOn(head)) {
      for (const segment of pass.segments) delete segment.lock;
      changed = true;
    }
    if (isLocked(head)) return;
    if (!isHeld(head)) return;
    if (!takeOn(head)) { if (holdPassAt(timeline, pass.start, false)) changed = true; return; }
    if (sourcesMoved(timeline, k, runs, sources) && holdPassAt(timeline, pass.start, false)) changed = true;
  });
  return changed;
}

/**
 * Whether pass `k`'s take reads from film the piece is replacing or has
 * replaced: a source in the next render, or a source playing a different take
 * than the one this take was continued from. The second only where the take
 * says what it was made from (`take.from`, written by `attachTakes`), so a take
 * from before that existed is never second-guessed.
 */
function sourcesMoved(timeline, k, runs = passes(timeline), sources = passSources(timeline)) {
  const from = [...sources[k]].sort((a, b) => a - b);
  if (from.some((j) => {
    const source = runs[j].segments[0];
    return !isClip(source) && !isHeld(source);
  })) return true;
  const made = takeOn(runs[k].segments[0])?.from;
  return Array.isArray(made)
    && JSON.stringify(made) !== JSON.stringify(from.map((j) => filmName(runs[j].segments[0])));
}

/**
 * The locked passes whose cut in may jump: each reads from film that is being
 * replaced or has been since its take was made, and the lock keeps it playing
 * the take that continued from the old film. -> a Set of pass indices.
 */
export function lockedJumps(timeline) {
  const runs = passes(timeline);
  const sources = passSources(timeline);
  const out = new Set();
  runs.forEach((pass, k) => {
    if (isLocked(pass.segments[0]) && sourcesMoved(timeline, k, runs, sources)) out.add(k);
  });
  return out;
}

/**
 * Lock or unlock the take of the pass holding card `index`. -> whether it changed.
 *
 * Locking holds the pass, whatever has happened to it since its take was made:
 * that is the point. Unlocking leaves the hold where it is and lets the rules
 * that a lock suspends run again on the next commit (`releaseEdited`,
 * `settleHolds`), so a shot edited under its lock goes back into the render the
 * moment it is unlocked, which is what the person unlocking it means.
 */
export function lockTake(timeline, index, locked = true) {
  const pass = passOf(timeline, index);
  if (!pass || isClip(pass.segments[0])) return false;
  if (locked && !takeOn(pass.segments[0])) return false;
  let changed = false;
  for (const segment of pass.segments) {
    if (locked === (segment.lock === true)) continue;
    if (locked) segment.lock = true; else delete segment.lock;
    changed = true;
  }
  if (locked && holdPassAt(timeline, index, true)) changed = true;
  if (!locked && settleHolds(timeline)) changed = true;
  return changed;
}

/**
 * Put the pass holding card `index`, and every pass that follows from it, into
 * the next render. -> whether anything changed.
 *
 * The takes stay where they are: a pass being reshot keeps last time's take
 * until the new one lands, and a pass that follows keeps its take too, so
 * nothing is lost by reshooting.
 */
export function reshoot(timeline, index) {
  const passIndex = passIndexOf(timeline, index);
  if (passIndex < 0) return false;
  const runs = passes(timeline);
  let changed = false;
  for (const k of [passIndex, ...followers(timeline, passIndex)]) {
    if (isLocked(runs[k].segments[0])) continue;
    if (holdPassAt(timeline, runs[k].start, false)) changed = true;
  }
  return changed;
}

/**
 * Keep the take the pass holding card `index` already has, taking it back out
 * of the next render. -> whether anything changed.
 *
 * Refused (false) when there is nothing to keep, when the card has been edited
 * since the take was made, or when the pass reads from one that is being
 * reshot: in each case the take no longer describes the piece.
 */
export function keepTake(timeline, index) {
  const passIndex = passIndexOf(timeline, index);
  if (passIndex < 0) return false;
  const runs = passes(timeline);
  const head = runs[passIndex].segments[0];
  if (isClip(head) || !takeOn(head)) return false;
  if (editedSince(timeline).has(runs[passIndex].start)) return false;
  const live = [...passSources(timeline)[passIndex]].some((from) => {
    const source = runs[from].segments[0];
    return !isClip(source) && !isHeld(source);
  });
  if (live) return false;
  return holdPassAt(timeline, runs[passIndex].start, true);
}

/**
 * Release every kept pass whose card has changed since its take was made,
 * along with everything that follows from it. -> whether anything changed.
 *
 * Called after each edit. Undoing the edit does not keep the take again on its
 * own; `keepTake` does that, so a release is never silently reversed.
 */
export function releaseEdited(timeline) {
  let changed = false;
  for (const index of editedSince(timeline)) {
    const segment = timeline.segments[index];
    if (isHeld(segment) && !isLocked(segment) && reshoot(timeline, index)) changed = true;
  }
  if (settleHolds(timeline)) changed = true;
  return changed;
}

/**
 * What each generated pass is made from besides its own cards' settings: the
 * shots sharing it, the passes it reads from, and the clip it runs into.
 *
 * -> a Map of the pass's first card id to a string that changes when any of
 * them does. A card's stamp cannot say this: a seam that names no source means
 * "whatever is in front", so moving a card changes what it continues from
 * without changing a word on it.
 */
export function arrangement(timeline) {
  ensureCardIds(timeline);
  const runs = passes(timeline);
  const sources = passSources(timeline);
  const film = (card) => (isClip(card)
    ? [card.card_id, card.filename, card.trim ?? null, card.crop ?? null] : card.card_id);
  const out = new Map();
  runs.forEach((pass, k) => {
    const head = pass.segments[0];
    if (isClip(head)) return;
    const next = runs[k + 1]?.segments[0];
    const into = next && isClip(next) && (continues(next) || continuesAudio(next)) ? film(next) : null;
    out.set(head.card_id, JSON.stringify([
      pass.segments.map((card) => card.card_id),
      [...sources[k]].sort((a, b) => a - b).map((from) => film(runs[from].segments[0])),
      into]));
  });
  return out;
}

/** Release every kept pass made from something else than `before` (an earlier
 *  `arrangement`) says it was, with everything that follows from it. */
export function releaseRearranged(timeline, before) {
  for (const [id, made] of arrangement(timeline)) {
    if (!before.has(id) || before.get(id) === made) continue;
    reshoot(timeline, timeline.segments.findIndex((card) => card.card_id === id));
  }
}

/**
 * What the next render will shoot, for the reel's Shoot button.
 *
 * -> `{ shoot, kept }`: pass indices that will be sampled and pass indices
 * that will play a take. Clip passes are in neither.
 */
export function shootPlan(timeline) {
  const shoot = [];
  const kept = [];
  passes(timeline).forEach((pass, k) => {
    const head = pass.segments[0];
    if (isClip(head)) return;
    if (isHeld(head) && takeOn(head)) kept.push(k);
    // Held with nothing to play is out of this render altogether. Never on the
    // live strip (`settleHolds` releases it), only on a part-render's blob.
    else if (!isHeld(head)) shoot.push(k);
  });
  return { shoot, kept };
}

// ---- shooting only some of it ------------------------------------------------
//
// The reel's Shoot takes everything that needs shooting. Picking shots and
// shooting only those is the other gesture, and it is not a different render:
// it is the same blob with every other pass held, which `compile.rendered_piece`
// has always known how to make — a held pass with a take plays it, a held pass
// with none is out of the render. So nothing here reaches the server but a blob.
//
// Two rules make that blob honest. A picked pass that continues from a pass
// with no film yet cannot go alone (the frames it starts from do not exist,
// and `_rebase_seam` refuses it), so that pass is shot with it, in the same
// render. And a pass that is not picked and that no picked pass reads from has
// its take left off the blob, so the film this render writes is the picked
// shots and what they start from rather than the whole piece spliced again.

/**
 * The renders a pick queues, one per entry, in the order the shots were picked.
 *
 * `picks` are pass indices in click order. -> `{ entries, problem }`: each
 * entry is `{ passes, added }`, ascending pass indices it generates and the ones
 * among them nobody picked (sources with nothing filmed). A pick that needs a
 * source already picked earlier joins that source's entry, because the frames
 * it starts from only exist inside that render. `busy` holds the pass indices a
 * render already on the queue is generating: a pass that needs one of those
 * with no film yet is refused rather than shot twice.
 */
export function shootEntries(timeline, picks, busy = new Set()) {
  const runs = passes(timeline);
  const sources = passSources(timeline);
  const entries = [];
  const home = new Map();
  let problem = null;
  for (const k of picks) {
    if (home.has(k) || !runs[k] || isClip(runs[k].segments[0])) continue;
    const chain = new Set([k]);
    const joins = new Set();
    let waits = false;
    const walk = (j) => {
      for (const from of sources[j]) {
        const head = runs[from].segments[0];
        if (isClip(head) || takeOn(head) || chain.has(from)) continue;
        if (home.has(from)) { joins.add(home.get(from)); continue; }
        if (busy.has(from)) {
          problem ??= { pass: k, source: from };
          waits = true;
          continue;
        }
        chain.add(from);
        walk(from);
      }
    };
    walk(k);
    if (waits) continue;
    const into = joins.size ? Math.min(...joins) : entries.length;
    if (into === entries.length) entries.push({ passes: [], added: [] });
    // Entries this pick ties together become one render.
    for (const other of [...joins].sort((a, b) => b - a)) {
      if (other === into) continue;
      const [gone] = entries.splice(other, 1);
      entries[into].passes.push(...gone.passes);
      entries[into].added.push(...gone.added);
      for (const [pass, at] of home) home.set(pass, at === other ? into : at > other ? at - 1 : at);
    }
    for (const pass of chain) {
      entries[into].passes.push(pass);
      if (pass !== k && !picks.includes(pass)) entries[into].added.push(pass);
      home.set(pass, into);
    }
  }
  for (const entry of entries) {
    entry.passes = [...new Set(entry.passes)].sort((a, b) => a - b);
    entry.added = [...new Set(entry.added)].filter((k) => !picks.includes(k)).sort((a, b) => a - b);
  }
  return { entries, problem };
}

/**
 * A submitted blob with every hold and lock taken off, so it samples every
 * card. -> the text unchanged when nothing was held, else the rewritten text.
 *
 * For the render a node queues while it shows one shot on its face and no
 * timeline window is open. Keeping a take only pays where the strip is
 * visible: there you can see which shots are kept, and keeping one means the
 * other shots can be shot around it. On the shot face a kept take is just the
 * last render played back. A changed seed does not release it (the seed is
 * not in the stamp), and nothing on the face shows that it is kept. So Run
 * there always renders. The take stays on the card in the widget, which is
 * what the strip shows when it is opened; only the outgoing prompt changes.
 *
 * Works on the raw text, not on `parseTimeline`, so a blob with nothing held
 * goes out byte for byte as it was written.
 */
export function unheldBlob(raw) {
  let blob;
  try { blob = JSON.parse(raw); } catch { return raw; }
  const cards = Array.isArray(blob?.segments) ? blob.segments : blob && typeof blob === "object" ? [blob] : [];
  let changed = false;
  for (const card of cards) {
    if (!card || typeof card !== "object") continue;
    for (const key of ["hold", "lock"]) {
      if (key in card) { delete card[key]; changed = true; }
    }
  }
  return changed ? JSON.stringify(blob) : raw;
}

/**
 * The blob that shoots only `wanted` (pass indices) of the piece. -> a string,
 * as the node's widget would hold it.
 *
 * Every other pass is held. A held pass a wanted one reads from keeps its take
 * and plays it, stale or not — shooting shot 5 alone means starting it from
 * the shot 4 there is. Every other held pass loses its take on the blob only,
 * which takes it out of this render. The live strip is not touched.
 */
export function partialPiece(timeline, wanted) {
  const copy = parseTimeline(serializeTimeline(timeline));
  const runs = passes(copy);
  const sources = passSources(copy);
  const want = new Set(wanted);
  const plays = new Set();
  for (const k of want) for (const from of sources[k] ?? []) if (!want.has(from)) plays.add(from);
  runs.forEach((pass, k) => {
    const head = pass.segments[0];
    if (isClip(head)) return;
    for (const segment of pass.segments) {
      if (want.has(k)) delete segment.hold; else segment.hold = true;
    }
    if (!want.has(k) && !plays.has(k)) delete head.take;
  });
  return serializeTimeline(copy);
}

/**
 * The strip as submitted: card identities in queue order and render stamps.
 * `legacy` is only for explicit recovery of an old saved prompt without ids;
 * a live snapshot never falls back to identical content after deletion.
 */
export function queuedCards(timeline, { legacy = false } = {}) {
  ensureCardIds(timeline);
  const shot = shootPlan(timeline).shoot
    .flatMap((k) => passes(timeline)[k].segments.map((card) => card.card_id));
  // A part-render (`partialPiece`) leaves passes out with nothing to play, so
  // the film it writes is not the piece even where every stamp agrees.
  const partial = passes(timeline).some(
    (pass) => isHeld(pass.segments[0]) && !takeOn(pass.segments[0]));
  return { ids: timeline.segments.map((card) => card.card_id),
           stamps: stampsOf(timeline), legacy, shot, cut: cutStamp(timeline, shot), partial };
}

/**
 * What a finished film of the piece is made from, hashed: every card as it
 * stands, in order, with the film it plays. The films of the cards in `shot`
 * are left out, because a render queued to shoot them has not made them yet.
 */
export function cutStamp(timeline, shot = []) {
  const { cut, sets, ...blob } = JSON.parse(serializeTimeline(parseTimeline(serializeTimeline(timeline))));
  return hash(JSON.stringify([blob, (sets ?? []).map(setStamped), blob.segments.map((card) =>
    (!card.take || shot.includes(card.card_id) ? null : [card.take.filename, card.take.trim, card.take.crop]))],
  (key, value) => (["hold", "lock", "take", "words"].includes(key) ? undefined : value)));
}

/** Whether the last film made of the piece is the piece as it stands. */
export const isPutTogether = (timeline) => Boolean(timeline.cut) && timeline.cut === cutStamp(timeline);

/**
 * Where the card that was number `number` at queue time sits now, or -1.
 *
 * Never infer live identity from equal prompts. Explicit legacy history
 * recovery permits a positional match only if its stamp is unique in both
 * strips; ambiguous identical cards remain unattached in history.
 */
function queuedIndex(timeline, queued, number, stamps) {
  const id = queued.ids?.[number - 1];
  if (id) {
    const index = timeline.segments.findIndex((card) => card.card_id === id);
    if (index >= 0) return index;
  }
  const stamp = queued.stamps[number - 1];
  const legacy = Array.isArray(queued.legacy) ? queued.legacy[number - 1] : queued.legacy === true;
  if (legacy && stamp !== undefined && stamps[number - 1] === stamp
      && queued.stamps.filter((value) => value === stamp).length === 1
      && stamps.filter((value) => value === stamp).length === 1) return number - 1;
  return -1;
}

/** Frontend ownership only: not part of the description the model renders. */
let nextCardId = 0;
function newCardId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `card-${Date.now().toString(36)}-${++nextCardId}-${Math.random().toString(36).slice(2)}`;
}

export function ensureCardIds(timeline) {
  const seen = new Set();
  let changed = false;
  for (const card of timeline.segments ?? []) {
    if (typeof card.card_id !== "string" || !card.card_id || seen.has(card.card_id)) {
      card.card_id = newCardId();
      changed = true;
    }
    seen.add(card.card_id);
  }
  return changed;
}

function takeFrom(report, stamp) {
  return {
    // Annotated the way the picker annotates a file from the gallery, because
    // that is what this is: a video under output/, named so that
    // `folder_paths.get_annotated_filepath` finds it. Without the tag it would
    // be looked for in the input folder and the take would simply not exist.
    filename: `${[report.subfolder, report.filename].filter(Boolean).join("/")} [output]`,
    duration_s: Number(report.duration_s) || 0,
    ...(report.width && report.height
      ? { width: Number(report.width), height: Number(report.height) } : {}),
    has_audio: report.has_audio !== false,
    ...(Number.isInteger(report.seed) ? { seed: report.seed } : {}),
    stamp,
  };
}

/**
 * Which cards' kept takes no longer describe the card.
 *
 * -> a Set of segment indices. Editing a kept card is allowed — the take is
 * still the film that exists — but the card has stopped being a description of
 * it, and marking that is the difference between a strip you can trust and one
 * that quietly ships last week's shot. The piece's own fields are in the stamp
 * too: changing the global prompt or the canvas changes what every card would
 * render to, so every take goes stale together, which is the truth.
 */
export function editedSince(timeline) {
  const stamps = stampsOf(timeline);
  const edited = new Set();
  timeline.segments.forEach((segment, index) => {
    const take = takeOn(segment);
    if (take && take.stamp && take.stamp !== stamps[index]) edited.add(index);
  });
  return edited;
}

/** One stamp per card, off a single serialization of the piece. Per card rather
 *  than per call because a strip of twenty would otherwise serialize the piece
 *  twenty times to answer one question about it. */
function stampsOf(timeline) {
  // Read back once, because that is the form the submitted prompt is stamped in
  // (`queuedCards` is handed a parsed blob). A live piece can hold the same
  // facts with their keys in another order, and this is a hash of text.
  const blob = JSON.parse(serializeTimeline(parseTimeline(serializeTimeline(timeline))));
  // The sets and the piece's default pass are left out of the head: a set
  // belongs to the shots staged on it, and changing one must release those and
  // no others. Each staged card reads its own set and pass below instead.
  //
  // The guide switch is left out of the head too. It changes what a shot that
  // carries a guide renders and nothing else (`emit` applies the branch only
  // where a shot has a drawing), so it is stamped into those shots alone —
  // otherwise the first shot the bench gives a guide would release every kept
  // take on the piece by throwing the switch.
  const { segments, sets, staging_pass, staging_clip, staging_say, staging_depth, guide, cut, ...piece } = blob;
  const head = JSON.stringify(piece);
  return (segments ?? []).map((card, index) => {
    const { hold, lock, take, card_id, ...rest } = card;
    // A staging's words are derived from the staging and its set, which are
    // both stamped; leaving them out means writing them is never an edit.
    if (rest.staging?.words) rest.staging = { ...rest.staging, words: undefined };
    // Appended only where there is a staging, so every card that has none
    // stamps exactly as it always did and no old take is released by this.
    const staged = rest.staging && rest.set
      ? JSON.stringify([setStamped((sets ?? []).find((set) => set.id === rest.set)),
                        stagingPass(blob, rest), ...(staging_clip ? [staging_clip] : []),
                        // Only where it is not the bench's own words, so no
                        // take shot before there was a choice is released.
                        ...(stagingSay(blob, rest) === "own" ? ["own"] : []),
                        ...(stagingDepth(blob, rest) ? ["depth"] : [])])
      : "";
    const guided = (rest.assets ?? []).some((asset) => asset.role === "guide")
      ? JSON.stringify(guide ?? null) : "";
    return hash(head + JSON.stringify(rest) + staged + guided);
  });
}

/** FNV-1a, base 36. Not a checksum of anything anyone else reads — it only has
 *  to change when the card does. */
function hash(text) {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(36);
}

// ---- sets and staging ---------------------------------------------------------
//
// What the blockout bench stages a piece on. A set belongs to the piece and is
// shared by every shot staged on it: walls, blocks, posts and people, each a box
// on three turns. A shot names its set and carries its own staging — the shot
// camera's marks, and marks for each person — so moving a wall changes every
// shot of its scene and moving a person changes only the shot it is moved in.
// A piece without either behaves exactly as it always did.

/** The passes a staged shot can send, plus none (the words alone). Labelled is
 *  the stage as it is handled: the clay with the cast in their hues and every
 *  named piece's name drawn into the frame. */
export const STAGING_PASSES = ["as_staged", "labelled", "depth", "blocks", "lines"];
export const DEFAULT_STAGING_PASS = "depth";
/** How firmly a staged shot's guide holds: the strength the asset carries. */
export const STAGING_HOLDS = { firm: 1.0, loose: 0.6 };
/** Where the derived guides live, and what marks one as derived. */
export const STAGED_GUIDE_DIR = "continuity/blockout";
export const STAGED_GUIDE_PREFIX = "staged-";
/** How marks are walked between. Moves when that changes, so a guide drawn the
 *  old way is drawn again. */
const STAGING_MOTION = 3;
/** Whatever a piece of a set can be, with the size a new one starts at. */
export const SET_KINDS = {
  person: { w: 0.5, h: 1.75, d: 0.35 },
  block: { w: 1.2, h: 0.9, d: 0.8 },
  wall: { w: 3.2, h: 2.6, d: 0.14 },
  post: { w: 0.16, h: 2.4, d: 0.16 },
};
const SET_FAR = 40;
const SET_BIG = 60;
const MOST_SET_PIECES = 200;
const MOST_MARKS = 64;

const finiteIn = (value, fallback, low, high) => {
  const number = Number(value);
  return Math.min(high, Math.max(low, Number.isFinite(number) ? number : fallback));
};
const turn = (value) => finiteIn(value, 0, -Math.PI, Math.PI);

/** How much of a model is drawn: the box it fills, its rough shape, or all of it. */
export const SET_DETAILS = ["block", "shape", "detailed"];

/** What a piece looks like, where it is more than a box. A person never is. */
const lookOf = (raw) => (raw.kind !== "person" && raw.model ? {
  model: String(raw.model).slice(0, 32),
  detail: SET_DETAILS.includes(raw.detail) ? raw.detail : "shape",
} : {});

/** One piece of a set, filled in and clamped. -> null for a kind nobody draws. */
export function setPiece(raw, id = raw?.id) {
  const spec = SET_KINDS[raw?.kind];
  if (!spec) return null;
  return {
    // At most 253: the renderer keeps a piece's id in a byte, and 254/255 are
    // the ground's and the sky's.
    id: Math.max(1, Math.round(finiteIn(id, 1, 1, 253))),
    kind: raw.kind,
    x: finiteIn(raw.x, 0, -SET_FAR, SET_FAR),
    y: finiteIn(raw.y, 0, 0, SET_BIG),
    z: finiteIn(raw.z, 0, -SET_FAR, SET_FAR),
    w: finiteIn(raw.w, spec.w, 0.05, SET_BIG),
    h: finiteIn(raw.h, spec.h, 0.05, SET_BIG),
    d: finiteIn(raw.d, spec.d, 0.05, SET_BIG),
    // `rot` is what the old bench wrote before there were three turns.
    rx: turn(raw.rx),
    ry: turn(raw.ry ?? raw.rot),
    rz: turn(raw.rz),
    plays: String(raw.plays ?? "").slice(0, 32),
    word: String(raw.word ?? "").slice(0, 48),
    ...lookOf(raw),
  };
}

/** The free look a set was last seen from. Not part of the set: looking
 *  around releases nothing, so it is kept apart from what a stamp reads. */
function setView(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    yaw: finiteIn(raw.yaw, -0.62, -100, 100),
    pitch: finiteIn(raw.pitch, -0.2, -1.5, 1.5),
    orbit: finiteIn(raw.orbit, 12, 0.5, 200),
    x: finiteIn(raw.x, 0, -SET_FAR, SET_FAR),
    y: finiteIn(raw.y, 1, -SET_FAR, SET_FAR),
    z: finiteIn(raw.z, 1.4, -SET_FAR, SET_FAR),
  };
}

/** The piece's sets, as read off a blob. Ids are strings and unique. */
export function parseSets(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id ?? "").slice(0, 32);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const ids = new Set();
    const objects = [];
    for (const piece of Array.isArray(item.objects) ? item.objects : []) {
      const made = setPiece(piece);
      if (!made || ids.has(made.id)) continue;
      ids.add(made.id);
      objects.push(made);
      if (objects.length >= MOST_SET_PIECES) break;
    }
    const set = { id, name: String(item.name ?? "").slice(0, 48) || id, objects };
    const view = setView(item.view);
    if (view) set.view = view;
    out.push(set);
  }
  return out;
}

/** How fast a mark is arrived at and left, as multiples of the stretch's average,
 *  and how the curve bends there. Absent where it was never set. */
function shapeOfMark(raw) {
  const out = {};
  if (raw?.bend && typeof raw.bend === "object") {
    out.bend = Object.fromEntries(["x", "y", "z"].map((key) => [key, finiteIn(raw.bend[key], 0, -SET_FAR, SET_FAR)]));
  }
  if (raw?.corner === true) out.corner = true;
  for (const key of ["in", "out"]) if (Number.isFinite(raw?.[key])) out[key] = finiteIn(raw[key], 1, 0, 3);
  return out;
}

function cameraMark(raw) {
  return {
    t: finiteIn(raw?.t, 0, 0, 3600),
    x: finiteIn(raw?.x, 0, -SET_FAR, SET_FAR),
    y: finiteIn(raw?.y, 1.6, -SET_FAR, SET_FAR),
    z: finiteIn(raw?.z, -3.6, -SET_FAR, SET_FAR),
    yaw: finiteIn(raw?.yaw, 0, -100, 100),
    pitch: finiteIn(raw?.pitch, 0, -1.5, 1.5),
    mm: finiteIn(raw?.mm, 32, 8, 300),
    ...shapeOfMark(raw),
  };
}

function personMark(raw) {
  return {
    t: finiteIn(raw?.t, 0, 0, 3600),
    x: finiteIn(raw?.x, 0, -SET_FAR, SET_FAR),
    y: finiteIn(raw?.y, 0, 0, SET_BIG),
    z: finiteIn(raw?.z, 0, -SET_FAR, SET_FAR),
    rx: turn(raw?.rx),
    ry: turn(raw?.ry),
    rz: turn(raw?.rz),
    ...shapeOfMark(raw),
  };
}

const byTime = (a, b) => a.t - b.t;

/** How a shot camera can shake. None is the absence of one. */
export const SHAKES = ["barely", "hand", "walking", "running"];

/** A camera's shake, as read off a blob, or null. */
function parseShake(raw) {
  if (!SHAKES.includes(raw?.kind)) return null;
  return {
    kind: raw.kind,
    amount: finiteIn(raw.amount ?? 1, 1, 0.1, 3),
    rate: finiteIn(raw.rate ?? 1, 1, 0.25, 3),
    seed: Math.round(finiteIn(raw.seed, 1, 0, 0xffffff)),
  };
}

/** A shot's staging, as read off a blob, or null where it has none. */
export function parseStaging(raw) {
  if (!raw || typeof raw !== "object") return null;
  const camera = (Array.isArray(raw.camera) ? raw.camera : [])
    .slice(0, MOST_MARKS).map(cameraMark).sort(byTime);
  const people = {};
  if (raw.people && typeof raw.people === "object") {
    for (const [key, marks] of Object.entries(raw.people)) {
      const id = Math.round(Number(key));
      if (!(id >= 1) || !Array.isArray(marks) || !marks.length) continue;
      people[id] = marks.slice(0, MOST_MARKS).map(personMark).sort(byTime);
    }
  }
  const out = { camera, people };
  if (raw.pass === "none" || STAGING_PASSES.includes(raw.pass)) out.pass = raw.pass;
  if (raw.hold === "loose") out.hold = "loose";
  if (raw.say === "own" || raw.say === "written") out.say = raw.say;
  if (typeof raw.depth === "boolean") out.depth = raw.depth;
  const look = Math.round(Number(raw.look));
  if (look >= 1) out.look = look;
  const shake = parseShake(raw.shake);
  if (shake) out.shake = shake;
  if (typeof raw.words === "string" && raw.words.trim()) out.words = raw.words.slice(0, 2000);
  return out;
}

const roundAll = (object) => Object.fromEntries(
  Object.entries(object).map(([key, value]) => [key, typeof value === "number" ? round3(value)
    : key === "bend" ? roundAll(value) : value]));

export function serializeSets(sets) {
  return parseSets(sets).map((set) => ({
    id: set.id, name: set.name,
    objects: set.objects.map((piece) => {
      const out = roundAll(piece);
      for (const key of ["y", "rx", "ry", "rz"]) if (!out[key]) delete out[key];
      if (!out.plays) delete out.plays;
      if (!out.word) delete out.word;
      return out;
    }),
    ...(set.view ? { view: roundAll(set.view) } : {}),
  }));
}

export function serializeStaging(staging) {
  const picked = parseStaging(staging);
  if (!picked) return null;
  const people = {};
  for (const [id, marks] of Object.entries(picked.people)) {
    people[id] = marks.map((mark) => {
      const out = roundAll(mark);
      for (const key of ["y", "rx", "ry", "rz"]) if (!out[key]) delete out[key];
      return out;
    });
  }
  return {
    camera: picked.camera.map(roundAll),
    ...(Object.keys(people).length ? { people } : {}),
    ...(picked.pass ? { pass: picked.pass } : {}),
    ...(picked.hold ? { hold: picked.hold } : {}),
    ...(picked.say ? { say: picked.say } : {}),
    ...(picked.depth !== undefined ? { depth: picked.depth } : {}),
    ...(picked.look ? { look: picked.look } : {}),
    ...(picked.shake ? { shake: roundAll(picked.shake) } : {}),
    ...(picked.words ? { words: picked.words } : {}),
  };
}

/** The set a shot is staged on, or null. */
export const setOf = (timeline, segment) =>
  (segment?.set && (timeline.sets ?? []).find((set) => set.id === segment.set)) || null;

/** Whether a shot has been given a staging. A clip never is. */
export const isStaged = (timeline, segment) =>
  !isClip(segment) && Boolean(segment?.staging) && Boolean(setOf(timeline, segment));

/** Whether a staged shot's clip goes to the model as a reference video: a family
 *  that reads one is shown the blockout as it is. Any other is given a guide. */
export const stagesByReference = (timeline) =>
  (referenceOf(pieceFamily(timeline)).max?.video ?? 0) > 0;

/** Whether a staged shot's reference clip is written at the render's own size.
 *  Half of it is the default: the clip rides through every sampling step, and
 *  boxes read as well small. */
export const fullStagingClip = (timeline) => timeline?.staging_clip === "full";

/** The pass a piece sends where it says nothing: the clay itself as a reference,
 *  depth as a guide. */
export const defaultStagingPass = (timeline) =>
  stagesByReference(timeline) ? "as_staged" : DEFAULT_STAGING_PASS;

/** The piece's default pass. */
export const pieceStagingPass = (timeline) =>
  (timeline?.staging_pass === "none" || STAGING_PASSES.includes(timeline?.staging_pass))
    ? timeline.staging_pass : defaultStagingPass(timeline);

/** The pass a staged shot sends: its own, or the piece's. */
export const stagingPass = (timeline, segment) =>
  segment?.staging?.pass ?? pieceStagingPass(timeline);

/** Whose words a piece's staged shots send where they say nothing: "written",
 *  the staging and the move said by the bench after the shot's own prose, or
 *  "own", the shot's prose and nothing the bench wrote about the scene. */
export const pieceStagingSay = (timeline) => (timeline?.staging_say === "own" ? "own" : "written");

/** The passes that are footage of the set, which depth can be laid into. */
export const CLAY_PASSES = ["as_staged", "labelled"];

/**
 * Whether a staged shot's clip carries its depth as an alpha, flattened: the
 * frame laid over black with how near each pixel is as its opacity, so what is
 * near is as drawn and what is far fades out. A video file and a model's
 * encoder hold three channels, so an alpha reaches neither as a fourth; this
 * is what an alpha is once it has been put on a ground, and it puts depth
 * into a clip that is otherwise only footage. The shot's own choice or the
 * piece's, and only on a pass that is footage.
 */
export const stagingDepth = (timeline, segment) =>
  CLAY_PASSES.includes(stagingPass(timeline, segment)) && (segment?.staging?.depth ?? timeline?.staging_depth === true);

/** Whose words a staged shot sends: its own choice, or the piece's. */
export const stagingSay = (timeline, segment) =>
  segment?.staging?.say ?? pieceStagingSay(timeline);

/** How firmly its guide holds, as the strength the asset carries. */
export const stagingStrength = (segment) =>
  STAGING_HOLDS[segment?.staging?.hold === "loose" ? "loose" : "firm"];

/** Which shots are staged on a set, as indices. */
export const shotsOnSet = (timeline, id) =>
  timeline.segments.map((segment, index) => (!isClip(segment) && segment.set === id ? index : -1))
    .filter((index) => index >= 0);

/** The part of a set a stamp reads: everything but where it was looked at from. */
const setStamped = (set) => (set ? { id: set.id, name: set.name, objects: set.objects } : null);

/**
 * How shot `index` shakes, as part of the run of shots it continues from: shots
 * joined without a cut are one camera, so its shake goes on from shot to shot
 * rather than starting again. -> `{ shake, owner, seed, from, before }`: its own
 * shake or null, the shot whose seed the run goes by, the seconds of the run
 * before it, and the shake it takes over from. Null where nothing shakes.
 */
export function shakeRun(timeline, index) {
  const joined = (at) => at > 0 && (continues(timeline.segments[at]) || merged(timeline.segments[at]))
    && isStaged(timeline, timeline.segments[at - 1]);
  const shakeOf = (at) => timeline.segments[at]?.staging?.shake ?? null;
  const shake = shakeOf(index), before = joined(index) ? shakeOf(index - 1) : null;
  if (!shake && !before) return null;
  let owner = shake ? index : index - 1;
  while (joined(owner) && shakeOf(owner - 1)) owner -= 1;
  let from = 0;
  for (let at = index; joined(at); at -= 1) from += Number(timeline.segments[at - 1].duration_s) || 0;
  return { shake, owner, seed: shakeOf(owner).seed, from, before };
}

/**
 * What the derived guide of shot `index` is drawn from, hashed: the staging,
 * the set, the pass, the canvas and the length. The guide's file is named after
 * it, so a shot whose stamp has not moved reuses the file it already has.
 * Null for a shot that sends no guide.
 */
export function stagingStamp(timeline, index) {
  const segment = timeline.segments[index];
  if (!isStaged(timeline, segment)) return null;
  const pass = stagingPass(timeline, segment);
  if (pass === "none") return null;
  // Whose words go with it is not what the guide is drawn from.
  const { words, say, depth, ...staging } = serializeStaging(segment.staging);
  const run = shakeRun(timeline, index);
  return hash(JSON.stringify([
    STAGING_MOTION,
    staging, serializeSets([setStamped(setOf(timeline, segment))])[0]?.objects ?? [],
    pass, timeline.aspect, timeline.short_edge, pieceFamily(timeline),
    segment.duration_s,
    // Where the frame is taken from a still or a clip, which one: the guide is
    // drawn in its shape, so another source is another guide.
    ...(frameSource(timeline) ? [frameSource(timeline)] : []),
    stagesByReference(timeline) ? (fullStagingClip(timeline) ? "full" : "half") : "",
    // Only where it is on, so every guide drawn before there was a choice keeps its name.
    ...(stagingDepth(timeline, segment) ? ["depth"] : []),
    ...(run ? [run] : []),
  ]));
}

/** What the frame is read from when it is not the preset: the file and its
 *  framing, or a clip's own size. "" for the preset. */
export function frameSource(timeline) {
  let read = "";
  const size = timelineAspectSize(timeline, (asset) => {
    read = `${asset.filename}|${JSON.stringify(asset.crop ?? null)}`;
    return null;
  });
  return read || (size ? `${size.width}x${size.height}` : "");
}

/** The file a staged shot's derived guide is written to. */
export const stagedGuideName = (timeline, index) => {
  const stamp = stagingStamp(timeline, index);
  return stamp ? `${STAGED_GUIDE_PREFIX}${stamp}-${stagingPass(timeline, timeline.segments[index])}` : null;
};

/** Whether a guide asset is one the bench derived, rather than one somebody picked. */
export const isStagedGuide = (asset) =>
  (asset?.role === "guide" || asset?.role === "reference")
  && String(asset.filename ?? "").startsWith(`${STAGED_GUIDE_DIR}/${STAGED_GUIDE_PREFIX}`);

/** The clip the bench derived for a shot, or null. */
export const stagedClip = (segment) => (segment?.assets ?? []).find(isStagedGuide) ?? null;

/** Put a derived clip on a shot as a reference video, in place of the last one:
 *  the same handle, at the render's own size, and silent. */
export function attachStagedReference(segment, path) {
  const before = stagedClip(segment);
  const assets = segment.assets.filter((asset) => !isStagedGuide(asset));
  assets.push({
    handle: before?.handle ?? nextHandle(segment, "video"),
    kind: "video", role: "reference", filename: path, track: "picture", ref_size: "match",
  });
  segment.assets = assets;
}

/**
 * A scene the old bench saved beside a guide (`{objects, marks, duration, ...}`),
 * as a set and a first shot's staging. The old bench walked its marks evenly
 * over the clip, so each is given its even share of the time.
 */
export function sceneAsStaging(scene, { id = "s1", name = "" } = {}) {
  if (!scene || typeof scene !== "object") return null;
  const objects = (Array.isArray(scene.objects) ? scene.objects : [])
    .map((piece, at) => setPiece(piece, piece?.id ?? at + 1)).filter(Boolean);
  const duration = finiteIn(scene.duration, 4, 1, 60);
  const raw = Array.isArray(scene.marks) && scene.marks.length
    ? scene.marks : scene.shot ? [scene.shot] : [];
  const last = Math.max(1, raw.length - 1);
  // The new bench writes each mark's time and the people's blocking beside the
  // marks; the old one walked its marks evenly and blocked nobody.
  const times = Array.isArray(scene.times) && scene.times.length === raw.length ? scene.times : null;
  const camera = raw.map((mark, at) => cameraMark({ ...mark,
    t: times ? Number(times[at]) || 0 : raw.length > 1 ? (at / last) * duration : 0 }));
  const staging = { camera, people: parseStaging({ camera: [], people: scene.people })?.people ?? {} };
  const shake = parseShake(scene.shake);
  if (shake) staging.shake = shake;
  if (Number(scene.look) >= 1) staging.look = Math.round(scene.look);
  if (STAGING_PASSES.includes(scene.pass)) staging.pass = scene.pass;
  const set = { id, name: name || id, objects };
  const view = setView(scene.view && { yaw: scene.view.yaw, pitch: scene.view.pitch });
  if (view) set.view = view;
  return { set, staging, duration };
}

export function emptySegment() {
  const state = emptyState();
  delete state.version;
  state.continue = false;
  // The sound seam, independent of the picture one: a hard cut whose music keeps
  // playing and a match cut that resets the sound are both ordinary.
  state.continue_audio = false;
  return state;
}

/** A segment added behind another. A strip is usually one continuous piece, so
 *  the seam opens live on both tracks with a medium blend of motion across the
 *  cut — the settings a hard cut would make the user click on every card. The
 *  first segment has no seam and stays `emptySegment`, and a loaded timeline
 *  keeps exactly what it stored. */
export function continuingSegment(piece) {
  const state = emptySegment();
  state.continue = true;
  state.continue_audio = true;
  // Medium — the third of the family's four widths, which is ~0.9 s of
  // inherited motion on H3 and ~0.7 s on LTX 2.5. The position in the grid
  // rather than the number, because the number is the family's. A family that
  // blends nothing has no third width, and its seam is the classic one.
  const medium = featherGridOf(piece)[2];
  if (medium) state.feather = medium;
  return state;
}

export function emptyTimeline() {
  return {
    version: 2,
    // Which architecture renders it. One for the whole piece, like the canvas
    // and for the same reason; the default is the family this pack shipped
    // alone, so a fresh node is the node it always was.
    family: DEFAULT_VIDEO_FAMILY,
    // How the segments become video. Chained by default: it is the mode with no
    // length limit, and it is what every timeline saved before this existed was.
    render: "chained",
    // Every shot on noise of its own; absent is one seed for all of them, which
    // is every piece saved before there was a choice. See `compile.shot_seed`.
    seeds: "each",
    prompt: "",
    // The two Context-IR audio fields, global because a soundscape and a score
    // belong to the piece rather than to one shot. See contextir.py.
    soundscape: "",
    music: "",
    // The reference form's three analysis sections, in one pass only: there the
    // shots are a single generation over one merged reference pool, so the
    // analysis describes the whole clip. Chained, each segment keeps its own.
    refined: null,
    aspect: "16:9",
    short_edge: VIDEO_RULES.nativeShortEdge,
    // The two-pass choice rides with the canvas, which is the timeline's.
    upscale: UPSCALE_MODES[0],
    sample_edge: VIDEO_RULES.nativeShortEdge,
    refine_denoise: DEFAULT_REFINE_DENOISE,
    refine_upscaler: DEFAULT_REFINE_UPSCALER,
    refine_steps: DEFAULT_REFINE_STEPS,
    // The face pass, off until asked for. One answer for the whole piece; a
    // card may still opt out of it.
    face: emptyFace(),
    // The DLSS 5 refiner over the finished frames, off until asked for.
    neural: emptyNeural(),
    // The guide-LoRA pass over the written passes, off until asked for.
    guide_lora: emptyGuideLora(),
    // Patched onto every segment, in front of whatever that segment adds. What
    // a turbo LoRA is for: you want it on the whole clip, not shot by shot.
    loras: [],
    // The piece's own reference pool — a character sheet, a location plate —
    // cited by @handle from any segment's text and injected into exactly the
    // segments that cite it. Mirrors compile.timeline_pool.
    assets: [],
    // The cast: who the piece is about. Written alongside the prompt that cites
    // them and cleared with it — a subject nobody names is a shelf of files the
    // next scene never asked for.
    subjects: [],
    // How much of the previous segment's sound a continuing seam inherits.
    // Mirrors compile.DEFAULT_AUDIO_TAIL_S.
    audio_tail_s: DEFAULT_AUDIO_TAIL_S,
    // The sound lane: files placed on the finished piece's own clock, which the
    // picture is generated against. Empty until one is laid down. See sound.py.
    sound: [],
    // One set of weights for the whole clip. Chained or not, the segments are
    // concatenated at the end and cannot come from different checkpoints of the
    // same name any more than they can come out different sizes.
    //
    // Routed to Ref2VA rather than auto: it is the stronger checkpoint — a
    // superset of what FL2VA was trained for, handling text-only and keyframe
    // segments alongside references — and one route means a strip mixing
    // reference and plain cards runs on one set of weights. The pill still
    // overrides it, and a saved timeline keeps whatever it stored (a blob with
    // a models block and no route reads back as auto, exactly as it ran).
    models: { ...emptyModels(), route: ROUTED.timeline },
    // The weights this piece picked for the families it is not on. Empty until
    // it has been switched at least once — see `setFamily`.
    models_spare: {},
    // The upscale backend's own files, when the piece finishes through one.
    upscale_models: emptyUpscalerModels(),
    // The turbo switch. Global like the LoRA it engages: a speed-up belongs to
    // the run, not to shot 3.
    turbo: emptyTurbo(),
    // The ControlNet guide. Global for a reason of its own: the drawing runs
    // the length of the piece and every pass takes its own seconds out of it.
    guide: emptyGuide(),
    // The rows dialled for the families this piece is not on. See `setFamily`.
    sampling_spare: {},
    // How the piece is sampled. Empty on a fresh node and empty in every blob
    // saved before the row moved off the widgets: an absent field falls back to
    // the widget it always used, so a piece that says nothing here samples the
    // way it always did. See `sampling.py`.
    sampling: {},
    // One blank shot, because that is what this node is when you drop it. It
    // was empty while the strip was a node of its own: a new timeline was a
    // reel with nothing on it and two equally good ways to begin, and an
    // opening card would have had to be a shot when a clip was just as likely.
    //
    // The merge answers that question for it. A piece of one shot *is* the
    // Creator — you drop this node to write a video — so the shot is the
    // default and the clip is the other thing you can do to a strip that
    // exists. A default, not a floor: the last card deletes like any other, and
    // a strip with nothing on it is the add tile, offering both ways to begin.
    segments: [emptySegment()],
  };
}

/**
 * What "Clear" empties: the piece as it was written.
 *
 * The standing prompt, the two Context-IR audio fields, the rewrite over them,
 * the reference pool, the cast, the sound lane, and the strip — which goes back
 * to one blank shot, the same thing a piece is when you drop the node.
 *
 * The lane goes because a laid track is the piece's own sound: the shots under
 * it are generated against it, and leaving it behind hands the next scene a
 * soundtrack somebody wrote for the one before it. The files are untouched —
 * what is cleared is where they were laid, which is writing like the rest.
 *
 * The blockout's sets go with the shots staged on them: a set is the room one
 * scene happens in, and the bench reopening on it is the last scene's room
 * handed to the next. The storyboard's own words about what carries over are
 * that film's too, and the stamp of the last finished film describes a piece
 * that is no longer there. How the bench stages and how the storyboard holds
 * (`staging_*`, `storyboard`, `storyboard_hold`) are settings, and stay.
 *
 * The cast goes with the prose that cites it. Left behind, it is a set of
 * subjects no `@handle` in the piece names any more: they draw a shelf, they
 * ride down onto every card as `segment.cast`, and they make the next scene's
 * first prompt answer to somebody it never cast.
 *
 * Everything not named here survives, and that is the whole point of the
 * control. Where the weights are, which LoRAs are patched onto them, the turbo
 * switch, the canvas, the face pass and the render mode are all set once for a
 * machine or for a project; retyping them is not part of starting the next
 * scene. The sampler row is not in the blob at all and so is untouched by
 * construction.
 */
export const CLEARED_KEYS = ["prompt", "soundscape", "music", "refined", "assets", "subjects",
                             "sound", "segments", "sets", "storyboard_carries", "cut"];

/** The shot's own writing — everything on a card that is not mirrored down onto
 *  it by `syncCanvas`, which is where the canvas and the pool arrive from. */
const segmentWritten = (segment) =>
  Boolean((segment.prompt || "").trim()
    || (segment.soundscape || "").trim()
    || (segment.music || "").trim()
    || segment.refined
    || segment.assets?.length
    || segment.loras?.length
    || isClip(segment)
    || segment.duration_s !== DEFAULT_DURATION_S
    || segment.auto_duration
    || (segment.checkpoint && segment.checkpoint !== "auto")
    || faceOverride(segment));

/** A shot with nothing in it to lose: a clip can take its place outright. Its
 *  length is not counted, since a clip brings its own. */
export const blankShot = (segment) =>
  !isClip(segment) && !takeOn(segment)
  && !segmentWritten({ ...segment, duration_s: DEFAULT_DURATION_S, auto_duration: false });

/** Whether `clearPiece` would change anything. A piece still as it was dropped
 *  has nothing to clear, and the tool says so by being unavailable rather than
 *  by arming, confirming and then doing nothing. */
export function pieceWritten(timeline) {
  if (CLEARED_KEYS.some((key) => typeof timeline[key] === "string" && timeline[key].trim())) return true;
  if (timeline.refined) return true;
  if (timeline.assets?.length) return true;
  if (timeline.subjects?.length) return true;
  if (timeline.sound?.length) return true;
  // A set staged on the bench is the scene's room, written for this scene.
  if (timeline.sets?.length) return true;
  const segments = timeline.segments ?? [];
  return segments.length > 1 || (segments.length === 1 && segmentWritten(segments[0]));
}

/** Empty the piece, in place — the body holds this object and everything else
 *  in the node mutates it rather than replacing it. */
export function clearPiece(timeline) {
  const blank = emptyTimeline();
  // What a fresh piece has no key for at all (the bench's sets, the
  // storyboard's own words, the stamp of the last film) goes as a key, so the
  // blob is the one a fresh piece writes rather than one carrying an empty one.
  for (const key of CLEARED_KEYS) {
    if (key in blank) timeline[key] = blank[key];
    else delete timeline[key];
  }
}

/**
 * Render this piece with another family, in place.
 *
 * What the writing is stays: the prompt, the cast, the reference pool, the
 * strip and its seams are a piece, not a checkpoint's idea of one. What goes is
 * everything keyed by the old family's own vocabulary, because carrying it
 * across would not be carrying a setting — it would be naming slots and
 * checkpoints the new family does not have:
 *
 * - the weights block, whose keys *are* the old family's slot ids;
 * - the turbo switch, whose LoRA was distilled against the old weights — and
 *   the LoRA with it: the switch owns that entry, and a distill left in the
 *   stack after its switch is gone is a file patched onto weights it was never
 *   trained against, with no control left that admits to owning it;
 * - every card's checkpoint pin, which names a routed slot by id;
 * - each LoRA's `modes`, for the same reason — the file is left in the stack,
 *   because a LoRA is the user's and dropping it silently would be losing work,
 *   and it is retargeted at whatever the new family routes to.
 *
 * **The weights are set aside rather than thrown away.** They are not writing,
 * they are which files this machine has, and re-picking six of them for every
 * trip between two families is the kind of chore that makes a switch not worth
 * making. The outgoing block is stashed on the piece under its family's id and
 * the incoming one comes back from that stash — and failing that from
 * `remembered`, the last block this machine picked for the family it is going
 * to (`settings.weights`, which the pill supplies because this module holds no
 * machine settings of its own).
 *
 * The canvas survives but is re-clamped: the edges are the new family's, and a
 * 1024 short edge on a family that stops at 768 is not a canvas.
 */
export function setFamily(timeline, id, remembered = null) {
  const family = VIDEO_FAMILIES.includes(id) ? id : DEFAULT_VIDEO_FAMILY;
  const was = pieceFamily(timeline);
  if (family === was) return false;
  timeline.family = family;

  // Set aside under the family it belongs to, so coming back is free. Only
  // what was picked — an untouched block stashes nothing, and the stash a
  // piece never fills is never written to its blob.
  const spare = parseSpareModels(timeline.models_spare);
  const incoming = spare[family] ?? remembered?.[family];
  const outgoing = serializeModels(timeline.models, was).models;
  if (Object.keys(outgoing).length) spare[was] = outgoing;
  else delete spare[was];
  // The family being switched *to* keeps nothing in the stash: its block is
  // about to be the live one, and two copies of it would be one to go stale.
  delete spare[family];
  timeline.models_spare = spare;

  timeline.models = parseModels(incoming, family);
  // The sampler row, on the same terms and for a sharper reason: `steps` and
  // `sampler_name` are spelled the same on both families and mean different
  // things, so a row left in place is H3's 20 res_multistep steps quietly in
  // force on a transformer distilled to want 8 euler ones.
  //
  // The turbo switch is released into it first. Switching off *is* putting the
  // row back — that is the whole bargain the switch strikes — and a switch
  // reset without it would set aside a row that is a distillation's step count
  // rather than the one the user dialled.
  if (timeline.turbo?.on && timeline.turbo.saved) {
    timeline.sampling = { ...(timeline.sampling ?? {}), ...timeline.turbo.saved };
  }
  const rows = parseSamplingSpare(timeline.sampling_spare);
  const row = rows[family];
  const dialled = parseSampling(timeline.sampling, was);
  if (Object.keys(dialled).length) rows[was] = dialled;
  else delete rows[was];
  delete rows[family];
  timeline.sampling_spare = rows;
  timeline.sampling = row ?? {};

  // The switch's own entry goes with the switch. Every other LoRA stays: it is
  // the user's file and theirs to keep or remove, and the chip is where that is
  // said. See the note above.
  if (timeline.turbo?.lora) removeLora(timeline, timeline.turbo.lora);
  timeline.turbo = emptyTurbo(family);

  // **The guide is not reset, and that is the difference between the two
  // switches.** Every number the turbo switch throws is the family's — a step
  // table, a sampler row, a flow shift a distill was trained against — so
  // carrying it across would be one family's numbers quietly in force on
  // another's weights. A guide is a file. The drawing is the same drawing
  // whatever renders it, and a piece switched from H3 to LTX is still a piece
  // aimed at that clip. What does not carry is the branch that reads it, and
  // that is a weights slot, which `models_spare` above already stashes per
  // family. On a family that declares no guide at all the block rides the blob
  // inert and the pill is not drawn, exactly as the turbo block does.
  //
  // The strength is left where it stands for the same reason: it is a fraction
  // of full control, not a step count, and 0.8 means the same thing on both.

  const routed = checkpointsOf(family);
  // A seam's width is retargeted rather than dropped, for the same reason a
  // LoRA is: the user asked for a blend of about that length and the new
  // family can make one, just not out of the same number of frames. The
  // nearest width its video VAE can encode standalone is what they meant —
  // H3's medium 22 becomes LTX's 25. `syncCanvas` drops anything that is
  // still off the grid or that the card can no longer afford.
  const grid = featherGrid(rulesFor(family));
  const nearest = (width) => grid.reduce(
    (best, f) => (Math.abs(f - width) < Math.abs(best - width) ? f : best), grid[0]);
  for (const entry of timeline.loras ?? []) entry.modes = [...routed];
  const predicts = Boolean(videoFamily(family).capabilities?.duration);
  for (const segment of timeline.segments ?? []) {
    delete segment.checkpoint;
    if (segment.feather > 1) segment.feather = nearest(segment.feather);
    // Unlike the blend, this is dropped rather than retargeted: there is no
    // nearest answer to "let the model choose" on a family whose weights
    // cannot. The card falls back to the length beside the pill, which is what
    // `duration_s` has been holding all along.
    if (!predicts) segment.auto_duration = false;
    for (const entry of segment.loras ?? []) entry.modes = [...routed];
  }

  // The same two clamps `clampSampleEdge` and the resolution slider apply, on
  // the new family's numbers: the canvas snaps to its grid and stops at its
  // ceiling, and the first-pass edge stops at its native size — past which
  // there is no second pass to be the first half of.
  const rules = rulesFor(family);
  const edge = (value, ceiling) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return rules.nativeShortEdge;
    const snapped = Math.round(n / rules.multiple) * rules.multiple;
    return Math.min(ceiling, Math.max(rules.minShortEdge, snapped));
  };
  timeline.short_edge = edge(timeline.short_edge, rules.maxShortEdge);
  timeline.sample_edge = edge(timeline.sample_edge, rules.nativeShortEdge);
  // An aspect the new family does not list is its nearest listed shape, which
  // is `describeRatio`'s question asked of the ratio the label stood for.
  if (!rules.aspects.some(([label]) => label === timeline.aspect)) {
    // Looked up in the family being *left*, which is what the label meant: read
    // off the default family's list it was the right ratio only while the piece
    // happened to be on that family, and every other switch resolved the label
    // against a list it was never written in.
    const ratio = rulesFor(was).aspects
      .find(([label]) => label === timeline.aspect)?.[1] ?? 16 / 9;
    timeline.aspect = rules.aspects.reduce(
      (best, entry) => Math.abs(entry[1] - ratio) < Math.abs(best[1] - ratio) ? entry : best,
      rules.aspects[0])[0];
  }
  return true;
}

/**
 * The files a subject's handles can name in a piece: the pool, and a lone
 * shot's own row.
 *
 * A piece of one shot keeps its cast's pictures on that shot — see
 * `promoteCastFiles` for why — so the two lists are one scope wherever the
 * question is "what is this piece's cast built out of". The same pair
 * `parseTimeline` narrows against on the way in.
 */
export function castAssets(timeline) {
  const segments = timeline.segments ?? [];
  const lone = segments.length === 1 ? (segments[0].assets ?? []) : [];
  return [...(timeline.assets ?? []), ...lone];
}

/** `text` with `@old` rewritten to `@new` for each entry of `renamed`. The
 *  word boundary is what keeps `@img-1` off the front of `@img-10`. */
function renameCitations(text, renamed) {
  let out = String(text ?? "");
  for (const [from, to] of renamed) {
    out = out.replace(new RegExp(`@${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), `@${to}`);
  }
  return out;
}

/**
 * The copies a duplicated card left behind, sent after the files they copy.
 *
 * `Timeline.duplicate` copies a card whole, so duplicating the only shot of a
 * piece hands the new card its own deep copy of every one of the cast's files —
 * and it is the *original* the promotion above then moves into the pool. What
 * is left on the clone is the same picture again, under the handle the original
 * wore, claimed by no subject: invisible in the cast shelf, uncited by anything
 * the shelf can see, and a second reference the model is billed for at queue
 * time. It is the copy of a file that has moved, so it follows it.
 *
 * Handle *and* filename, which is exactly the clone's signature. A handle is
 * one card's own vocabulary — `img-1` on card 5 is not the file `img-1` on card
 * 1 was — and the same picture attached to another card by hand under a handle
 * of its own is a second reference somebody meant, which `poolDoubles` reports
 * rather than repairs.
 *
 * The card's own prose follows too, for the reason card 1's does: the old name
 * meant something there and now names nothing.
 */
function followPromoted(timeline, moved, renamed) {
  timeline.segments.forEach((segment, index) => {
    if (!index || isClip(segment)) return;
    const dropped = new Map();
    for (const asset of [...(segment.assets ?? [])]) {
      if (asset.role !== "reference" || moved.get(asset.handle) !== asset.filename) continue;
      dropped.set(asset.handle, renamed.get(asset.handle));
      segment.assets = segment.assets.filter((entry) => entry !== asset);
    }
    if (!dropped.size) return;
    for (const key of ["prompt", "soundscape", "music"]) {
      if (segment[key]) segment[key] = renameCitations(segment[key], dropped);
    }
    const refined = segment.refined;
    if (refined?.body) refined.body = renameCitations(refined.body, dropped);
    for (const [name, text] of Object.entries(refined?.sections ?? {})) {
      refined.sections[name] = renameCitations(text, dropped);
    }
    // The piece's aspect source, where it named this card's copy. Card 0 is the
    // pool, which is where the picture is now — the same move card 1's source
    // makes at the foot of `promoteCastFiles`.
    const source = timeline.aspect_source;
    if (source && typeof source === "object" && Number(source.card) === index + 1
        && dropped.has(source.handle)) {
      timeline.aspect_source = { handle: dropped.get(source.handle) };
    }
  });
}

/**
 * A piece of more than one shot keeps its cast's files in the pool.
 *
 * A piece of one shot keeps them on that shot's own row instead — both
 * `presets.addSubjectToPiece` and the face's own "attach a file…" put them
 * there — because a piece with a pool is not a lone shot any more and the node
 * would answer casting somebody by folding its face into the strip summary.
 *
 * The cast itself is the piece's either way, and that is where the two part
 * company the moment a second card exists: the files are somewhere only card 1
 * can see. The shelf in the Timeline window draws a member with no pictures
 * behind them, and citing them on card 2 is refused at queue time over files
 * that are sitting right there on card 1.
 *
 * So growing the strip moves them, once, here — which is also what repairs a
 * piece that was grown before this existed, since every load syncs. Handles are
 * reallocated: `ref-N` is what a pool entry is called, and `img-1` on card 1 is
 * not the same file as `img-1` on card 5. Card 1's own prose is rewritten to
 * follow, because that is where the old name meant something — and so is the
 * prose of a card holding a copy of what moved, which `followPromoted` sends
 * after it.
 */
function promoteCastFiles(timeline) {
  const segment = timeline.segments?.[0];
  if ((timeline.segments?.length ?? 0) < 2 || isClip(segment)) return;
  moveCastFilesToPool(timeline, segment);
}

/**
 * A card about to be removed hands the cast's pictures to the pool first.
 *
 * On a one-card piece `collapsePool` keeps the cast's files on the card, so
 * removing that card used to remove the members' every picture with it while
 * the members stayed, standing for nothing (#52). The files are the cast's,
 * not the card's; they go to the pool the same way growing the strip sends
 * them, and `collapsePool` brings them back onto whatever card is left.
 */
export function rescueCastFiles(timeline, segment) {
  if (!segment || isClip(segment)) return;
  moveCastFilesToPool(timeline, segment);
}

/**
 * A member's files were renamed: every slot and every key that named them
 * follows. One walk for both directions of the move — the strip growing sends
 * the cast's files to the pool, shrinking brings them back — so the two cannot
 * disagree about what a member is made of.
 *
 * An action is a *list* of clips and a voice is one file — see `motionOf`, and
 * the serializer that writes the two apart. Both were once renamed as if they
 * were one handle, which stopped meaning anything the day an action became a
 * list: `renamed.has(["vid-1"])` is false, so the clip moved into the pool under
 * its new `ref-N` while the member went on pointing at the `vid-N` that nothing
 * holds any more. Their action then rode into no shot at all (#91).
 *
 * The words attached to a file — a note, and the triggers that wake it — are
 * keyed by its handle, so they move with it. Triggers were left behind, and
 * `subjectTriggers` reads only the keys a member still claims: the word came
 * off the clip the moment the strip grew, and a plate meant to wait for
 * "running" rode into every shot instead (#92).
 */
function followRenamed(subject, renamed) {
  const rename = (handle) => renamed.get(handle) ?? handle;
  if (Array.isArray(subject.from)) subject.from = subject.from.map(rename);
  const motion = motionOf(subject);
  if (motion.length) subject.motion = motion.map(rename);
  if (renamed.has(subject.voice)) subject.voice = renamed.get(subject.voice);
  for (const key of ["notes", "triggers"]) {
    if (!subject[key]) continue;
    subject[key] = Object.fromEntries(Object.entries(subject[key])
      .map(([handle, text]) => [rename(handle), text]));
  }
  const stood = replacesOf(subject);
  if (stood.length) subject.replaces = stood.map(rename);
}

function moveCastFilesToPool(timeline, segment) {
  const cast = timeline.subjects ?? [];
  if (!cast.length) return;
  const claimed = new Set();
  for (const subject of cast) {
    for (const handle of subjectFiles(subject)) claimed.add(handle);
    for (const handle of replacesOf(subject)) claimed.add(handle);
  }
  if (!Array.isArray(timeline.assets)) timeline.assets = [];
  const renamed = new Map();
  // What each promoted handle was a picture of, for the copies below.
  const moved = new Map();
  for (const asset of [...(segment.assets ?? [])]) {
    // References only. A keyframe a subject claims is refused by
    // `subjectProblem` and by `subjects.check`, and moving it would turn a
    // refusal the user can still act on into a picture that quietly changed
    // card.
    if (!claimed.has(asset.handle) || asset.role !== "reference") continue;
    const was = asset.handle;
    asset.handle = nextPoolHandle(timeline);
    renamed.set(was, asset.handle);
    moved.set(was, asset.filename);
    timeline.assets.push(asset);
    segment.assets = segment.assets.filter((entry) => entry !== asset);
  }
  if (!renamed.size) return;
  for (const subject of cast) followRenamed(subject, renamed);
  for (const key of ["prompt", "soundscape", "music"]) {
    if (segment[key]) segment[key] = renameCitations(segment[key], renamed);
  }
  const refined = segment.refined;
  if (refined?.body) refined.body = renameCitations(refined.body, renamed);
  for (const [name, text] of Object.entries(refined?.sections ?? {})) {
    refined.sections[name] = renameCitations(text, renamed);
  }
  // The piece's aspect source, where it named one of these on card 1. Card 0 is
  // the pool, which is where the file is now.
  const source = timeline.aspect_source;
  if (source && typeof source === "object" && renamed.has(source.handle)) {
    timeline.aspect_source = { handle: renamed.get(source.handle) };
  }
  followPromoted(timeline, moved, renamed);
}

/**
 * A piece back down to one shot keeps its references on that shot.
 *
 * The exact inverse of `promoteCastFiles`, and it exists for the same sentence
 * read the other way. Growing a strip moves the cast's files into the pool
 * because they are somewhere only card 1 can see; a strip that shrinks back to
 * one card has no second card left to see them from, and the reason for the
 * pool is gone with it.
 *
 * Without this the pool was a one-way door, and an expensive one: the piece
 * goes on carrying a field a shot's face has no slot for, so `loneShot` stays
 * false, the node stays folded into the strip summary, and the toggle back is
 * drawn dead over "the reference pool" — a field nothing on that face can
 * empty. Add a second card once and the Creator never wears its own face again.
 *
 * The cast's files and nothing else, which is the promotion's own filter read
 * backwards. A pool entry no subject claims was attached to the *piece* on
 * purpose — from the strip's own bar, where that is the only thing attaching
 * means — and it holds the strip open by design: the shot's face has no row for
 * a reference every card shares. Emptying that is the user's to do, and the
 * dead toggle already names it.
 *
 * At one shot the pool and the shot's own row are a single scope already —
 * `castAssets` reads them as one, and `syncCanvas` mirrors the pool onto the
 * segment for compile — so what moves changes address, not meaning.
 */
function collapsePool(timeline) {
  const segments = timeline.segments ?? [];
  const segment = segments[0];
  const cast = timeline.subjects ?? [];
  if (segments.length !== 1 || isClip(segment) || !cast.length) return;
  if (!(timeline.assets ?? []).length) return;
  const claimed = new Set();
  for (const subject of cast) {
    for (const handle of subjectFiles(subject)) claimed.add(handle);
    for (const handle of replacesOf(subject)) claimed.add(handle);
  }
  if (!Array.isArray(segment.assets)) segment.assets = [];
  const renamed = new Map();
  for (const asset of [...timeline.assets]) {
    if (!claimed.has(asset.handle) || asset.role !== "reference") continue;
    const was = asset.handle;
    // The shot's vocabulary: img-1, vid-2, aud-1. `ref-N` says "the piece's",
    // and there is no piece left to say it about.
    asset.handle = nextHandle(segment, asset.kind);
    if (was !== asset.handle) renamed.set(was, asset.handle);
    segment.assets.push(asset);
    timeline.assets = timeline.assets.filter((entry) => entry !== asset);
  }
  if (!renamed.size) return;
  for (const subject of timeline.subjects ?? []) followRenamed(subject, renamed);
  // Both scopes' prose. The piece's own text can cite a pool handle, and it
  // still holds the strip open on its own — but a citation left pointing at a
  // handle nothing answers to would survive being emptied, which is worse than
  // the rewrite being redundant here.
  for (const key of ["prompt", "soundscape", "music"]) {
    if (timeline[key]) timeline[key] = renameCitations(timeline[key], renamed);
    if (segment[key]) segment[key] = renameCitations(segment[key], renamed);
  }
  for (const holder of [timeline.refined, segment.refined]) {
    if (holder?.body) holder.body = renameCitations(holder.body, renamed);
    for (const [name, text] of Object.entries(holder?.sections ?? {})) {
      holder.sections[name] = renameCitations(text, renamed);
    }
  }
  // The piece's aspect source, in the shape a card's file takes: the pool is
  // card 0, and the file is on card 1 now.
  const src = timeline.aspect_source;
  if (src && typeof src === "object" && renamed.has(src.handle)) {
    timeline.aspect_source = { handle: renamed.get(src.handle), card: 1 };
  }
}

/**
 * Mirror the timeline's canvas onto each segment, so a segment state answers
 * `resolved()` and `mode()` on its own and the editor needs no special case.
 * Stripped again by `serializeTimeline` — the segments do not own it.
 */
function syncCanvas(timeline) {
  // A clip is not generated, so it cannot share a generation — neither by
  // being merged into the pass in front of it nor by having a card merged into
  // it. Cleared here rather than guarded at every read, the same way the seam
  // flags on segment 1 are, so reordering cannot leave a merge behind that
  // `compile.timeline_runs` would refuse the whole strip over.
  timeline.segments.forEach((segment, index) => {
    if (isClip(segment)) delete segment.merge;
    if (index && isClip(timeline.segments[index - 1])) delete segment.merge;
    // A clip is played rather than generated, so it has no hold to be out of
    // the render by and no take to play instead of one.
    if (isClip(segment)) { delete segment.hold; delete segment.lock; delete segment.take; }
  });
  // Holds belong to the pass. A pass is one generation and its take is one
  // file, so a run of merged cards is shot or held together and the run's first
  // card is where both are read from — the same rule the mode badge and the
  // off-distribution mark already follow. Cleared here rather than guarded at
  // every read, so merging a kept card into a live pass cannot leave half a
  // pass holding a take of the other half.
  for (const pass of passes(timeline)) {
    if (pass.segments.length < 2) continue;
    const held = isHeld(pass.segments[0]);
    const locked = pass.segments[0].lock === true;
    pass.segments.forEach((segment, offset) => {
      if (held) segment.hold = true; else delete segment.hold;
      if (locked) segment.lock = true; else delete segment.lock;
      if (offset) delete segment.take;
    });
  }
  // Before the aspect source is pruned, because a promoted or demoted file is
  // one of the things it can name and it must be renamed rather than dropped.
  // The two are exclusive by segment count and neither is a toggle: each is
  // asked on every load and answers about the strip as it stands.
  promoteCastFiles(timeline);
  collapsePool(timeline);
  // The piece's aspect source, pruned before it is mirrored: a card that was
  // deleted or an asset that was detached leaves a name pointing at nothing,
  // and compile would refuse the strip over it. Cleared here once, like every
  // other stale flag, rather than guarded at every read.
  const source = timeline.aspect_source;
  if (source !== undefined && source !== "pill" && !validAspectSource(timeline, source)) {
    delete timeline.aspect_source;
  }
  timeline.segments.forEach((segment, index) => {
    if (isClip(segment)) return;   // no canvas, no pool, no prompt to mirror
    segment.aspect = timeline.aspect;
    // Mirrored in the segment's own vocabulary — a handle, "pill", or nothing
    // — so `aspectSourceAsset` answers per segment. A source naming another
    // card's asset mirrors as nothing here; only the timeline bar can show it.
    delete segment.aspect_source;
    const src = timeline.aspect_source;
    if (src === "pill") segment.aspect_source = "pill";
    else if (src && typeof src === "object" && src.handle
             && (!src.card || Number(src.card) === index + 1)) {
      segment.aspect_source = src.handle;
    }
    segment.short_edge = timeline.short_edge;
    segment.upscale = timeline.upscale;
    segment.sample_edge = timeline.sample_edge;
    segment.refine_denoise = timeline.refine_denoise;
    segment.refine_upscaler = timeline.refine_upscaler;
    segment.refine_steps = timeline.refine_steps;
    // The face pass is *not* mirrored down: a segment's `face` key is its own
    // switch, not a copy of the piece's settings. What is cleaned up here is a
    // card left saying "on" after the piece was switched off — compile refuses
    // that pairing by name, and a switch nobody can see is not worth being
    // refused over. Same repair `merge` gets on a clip, two blocks up.
    if (!timeline.face?.on && faceOverride(segment) === "on") delete segment.face;
    // The piece's reference pool, mirrored like the canvas so a segment state
    // answers `mode()`, `checkpoint()` and the prompt box's chips on its own:
    // a segment citing @ref-1 is a reference generation and every accessor has
    // to say so. The global texts ride along because a citation in them is a
    // citation here too — the join and the audio inheritance are compile's,
    // and `citedPool` mirrors both. Never serialized — all of it is the
    // timeline's.
    segment.pool = timeline.assets ?? [];
    // The cast rides down with the pool and for the same reason: a segment
    // citing @anna is a reference generation, and every accessor that reads the
    // prompt — `citedPool`, the chips, `mode()` — has to be able to tell.
    segment.cast = timeline.subjects ?? [];
    segment.globalTexts = {
      prompt: timeline.prompt ?? "",
      soundscape: timeline.soundscape ?? "",
      music: timeline.music ?? "",
    };
  });
  // Segment 1 has nothing in front of it. Kept in step here rather than guarded
  // at every read, so reordering cannot leave a stale flag behind. `merge` goes
  // with the seam flags because it is one of them — the statement that there is
  // no seam here at all — and a segment moved to the front has nothing left to
  // be merged into.
  if (timeline.segments.length) {
    timeline.segments[0].continue = false;
    timeline.segments[0].continue_audio = false;
    delete timeline.segments[0].merge;
  }
  // `render` is derived, not set: it is the name for a strip that turned out to
  // be one pass end to end, which is a fact about the merge flags. Everything
  // that asks `isSingle` is asking exactly that. A lone segment keeps whatever
  // it was told — with no seam in the strip there is nothing to derive from,
  // and the answer only decides whether the card is called a shot.
  if (timeline.segments.length > 1) {
    timeline.render = timeline.segments.every((segment, index) => !index || merged(segment))
      ? "single" : "chained";
  }
  // A strip holding footage is never one pass, whatever the flags say: a clip
  // is played rather than generated, so there is no single generation for the
  // strip to collapse into. A timeline saved as one pass before a clip was cut
  // into it opens as the chain it now is.
  if (timeline.segments.some(isClip)) timeline.render = "chained";
  // A seam may name any earlier segment as its source; anything else — the
  // previous one included, which is what absence already means — is dropped.
  // Same policy as the flags: pruned here once rather than guarded at every
  // read, so reordering and deleting cannot leave a stale source behind.
  const rules = rulesFor(pieceFamily(timeline));
  const grid = featherGrid(rules);
  // "Let the model choose" is meaningless on a family with no weights that
  // can. Cleared here, like every other stale flag, so a hand-edited blob and
  // a piece switched away from LTX arrive in the same shape — and so the flag
  // is never written where `compile_request` would read it as a no anyway.
  const predicts = canDo(timeline, "duration");
  const pins = canDo(timeline, "seam_pin");
  const restores = canDo(timeline, "seam_restore");
  timeline.segments.forEach((segment, index) => {
    if (!predicts) segment.auto_duration = false;
    const from = segment.continue_from;
    if (!Number.isInteger(from) || from < 1 || from >= index) delete segment.continue_from;
    // A feather the duration can no longer afford — the overlap is trimmed
    // off after decode, so it must stay under half the clip — is dropped the
    // same way, rather than left to fail at queue time.
    // A blend the segment it is generated in can no longer afford — the
    // overlap is trimmed off after decode, so it must stay under half the
    // clip — is dropped the same way, rather than left to fail at queue time.
    // For a clip card the blend is spent by the card *before* it, since that
    // is the generation re-making those frames.
    // A width off this family's own grid goes with it: the run a seam inherits
    // has to be one its video VAE can encode standalone, and a strip switched
    // between families carries the old family's numbers until something drops
    // them. `compile_request` refuses them, so this is what keeps the pill and
    // the queue saying the same thing.
    if (segment.feather) {
      const paying = isClip(segment) ? timeline.segments[index - 1] : segment;
      if (!paying || isClip(paying)
          || !grid.includes(segment.feather)
          || 2 * segment.feather > framesForSeconds(paying.duration_s, rules)) {
        delete segment.feather;
      }
    }
    // The pin goes with the blend it modifies — on an unblended seam the
    // boundary frame is the seam and is named whatever this says, and on a
    // family with one conditioning channel there is nothing to pin twice.
    if (segment.feather_pin && (!segment.feather || !pins)) delete segment.feather_pin;
    // The restore is a fact about a seam: on a hard cut, on a family without
    // the pass, or at zero it says nothing and is dropped for the same reason.
    // Neither side may be supplied footage: a clip card is played rather than
    // sampled, so there is no pass to re-draw its frames in, and a run
    // inherited *from* a clip has lost nothing to restore. `emit.is_clip_source`
    // reads it the same way, so dropping it here is what keeps the pill and the
    // graph saying the same thing.
    const donor = timeline.segments[Number.isInteger(segment.continue_from)
      ? segment.continue_from : index - 1];
    if (segment.seam_restore !== undefined
        && (!segment.continue || !restores || !(Number(segment.seam_restore) > 0)
            || isClip(segment) || !donor || isClip(donor))) {
      delete segment.seam_restore;
    }
    // A card's opt-out of the keystone, on the same terms: only `false` says
    // anything (on is the machine's setting), and only on a seam that could
    // carry one — a blend between two generated shots on a family that can.
    if (segment.keystone !== undefined && !keystoneOff(segment, timeline, index)) {
      delete segment.keystone;
    }
    // The motion fix is a fact about a generated pass: not on footage, and
    // not where the family has no such pass.
    if (segment.motion_fix !== undefined && !motionFix(segment, timeline)) {
      delete segment.motion_fix;
    }
    // Nothing runs into a clip that has no generation in front of it — two
    // clips end to end have no sampler between them to condition.
    if (isClip(segment) && (!index || isClip(timeline.segments[index - 1]))) {
      segment.continue = false;
      segment.continue_audio = false;
      delete segment.feather;
    }
    // Nor does one that plays no sound have any to carry forwards.
    if (silentSource(timeline, index)) segment.continue_audio = false;
    // A clip with no soundtrack has none to carry backwards across the seam.
    if (isClip(segment) && segment.has_audio === false) segment.continue_audio = false;
    // A storyboard naming a card at or past this one is a leftover from
    // reordering, dropped the way a stale source is. `false` and an absent
    // key both survive: they are the two deliberate answers.
    if (Array.isArray(segment.storyboard)) {
      segment.storyboard = segment.storyboard.filter(
        (card) => Number.isInteger(card) && card >= 1 && card <= index);
    }
  });
  // The sheet each card is shown, mirrored onto it the way the pool is and for
  // the same reason: a card shown one is a reference generation, and `mode()`,
  // `checkpoint()` and the picker's slot count have to be able to tell from
  // the card alone. Never serialized — it is derived from the strip.
  timeline.segments.forEach((segment, index) => {
    if (isClip(segment)) return;
    const sheet = storyboardSheet(timeline, index);
    if (sheet.length) segment.storyboardSheet = sheet;
    else delete segment.storyboardSheet;
  });
  syncSound(timeline);
  return timeline;
}

/**
 * Keep the sound lane inside the piece it is laid on.
 *
 * The lane is placed in piece time and the piece can get shorter underneath it —
 * shorten a shot, delete a card, switch to a family whose grid rounds the other
 * way, and a cue that ended on the last frame now runs off the end. `sound.parse`
 * refuses that, which is right for a hand-edited blob and wrong as the thing a
 * user meets for trimming a shot: the render would stop with an error about a
 * file they were not touching.
 *
 * So the same rule the feathers above follow — what the piece can no longer
 * afford is cut here rather than left to fail at queue time. Cut and not
 * dropped: a cue is minutes of somebody's music and losing all of it because the
 * piece lost a second is not a trade anybody would make. Only a block left with
 * nothing at all goes.
 */
function syncSound(timeline) {
  if (!timeline.sound?.length) return timeline;
  const rules = rulesFor(pieceFamily(timeline));
  const total = timelineFrames(timeline);
  const kept = [];
  for (const entry of timeline.sound) {
    const at = Math.max(0, Math.round((Number(entry.at_s) || 0) * rules.fps));
    const room = (total - at) / rules.fps;
    if (room < MIN_SOUND_SECONDS) continue;
    const length = (Number(entry.out_s) || 0) - (Number(entry.in_s) || 0);
    kept.push(length <= room ? entry
      : { ...entry, out_s: Number((entry.in_s + room).toFixed(3)) });
  }
  timeline.sound = kept;
  return timeline;
}

/**
 * The lane, read off a blob that may have been hand-written.
 *
 * `sound.parse` refuses what this drops — that is the right answer on the
 * Python side, where a bad block is a render that must not start, and the wrong
 * one here, where it is a node that will not open. Same rule the rest of this
 * reader follows: keep what can be read, drop what cannot, and let the surface
 * show what survived.
 */
function parseSound(raw) {
  if (!Array.isArray(raw)) return [];
  // Dropped on exactly what `sound.parse` raises on, so the lane never draws a
  // block the compiler will refuse: a lane that showed one would send the user
  // to a queue-time error about a file they cannot see anything wrong with.
  const number = (value) => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? round3(parsed) : null;
  };
  return raw
    .filter((entry) => entry && typeof entry.filename === "string" && entry.filename)
    .map((entry) => ({
      filename: entry.filename,
      at_s: number(entry.at_s),
      in_s: number(entry.in_s),
      out_s: number(entry.out_s),
    }))
    .filter((entry) => entry.at_s !== null && entry.in_s !== null && entry.out_s !== null
                    && entry.at_s >= 0 && entry.out_s - entry.in_s >= MIN_SOUND_SECONDS);
}

/** The lane, as the blob stores it. Same three decimals `soundlane.store`
 *  writes: the lane is placed on a clock, and rounding it to the two the rest
 *  of this file uses would move a cue by up to half a frame every save. */
const serializeSound = (blocks) => blocks.map((block) => ({
  filename: block.filename,
  at_s: round3(block.at_s),
  in_s: round3(block.in_s),
  out_s: round3(block.out_s),
}));

const round3 = (value) => Number((Number(value) || 0).toFixed(3));

/** Mirrors `sound.MIN_SECONDS`. Spelled here rather than imported: `sound.js`
 *  imports this module, and a cycle for one constant is a worse trade than one
 *  number said twice with the mirror suite holding them equal. */
const MIN_SOUND_SECONDS = 0.25;

export { syncCanvas as syncTimeline };

/**
 * The fields a piece owns and a shot does not — the whole of the old
 * creator/timeline split, written down as a list. A lone generation kept all of
 * these inline because it had nowhere else to keep them; a piece holds them once
 * and every shot on the strip is held to them. `syncCanvas` mirrors the first
 * five back down, so a segment state still answers `resolved()` on its own.
 *
 * Mirrors `compile.PIECE_FIELDS`.
 */
export const PIECE_FIELDS = ["family", "aspect", "aspect_source", "short_edge",
                             "upscale", "sample_edge", "refine_denoise",
                             "refine_upscaler", "refine_steps", "face",
                             "models", "models_spare", "upscale_models", "turbo",
                             "output_prefix", "subjects", "sampling",
                             "sampling_spare"];

/** What only a lone generation ever carried at the top level. Tells a version-1
 *  `creator_data` blob from a fresh node's "{}" — which is an empty piece and
 *  must not become a shot nobody wrote. Mirrors `compile._LONE_SHOT_KEYS`. */
const LONE_SHOT_KEYS = ["prompt", "assets", "loras", "duration_s", "checkpoint",
                        "refined", "soundscape", "music"];

/**
 * A version-1 `creator_data` blob, read as the one-shot piece it always was.
 *
 * The mirror of `compile.as_piece`, and everything argued there holds here: it
 * runs on every load of every workflow saved while these were two nodes, it is
 * the exact inverse of the split `PIECE_FIELDS` names, and the three placements
 * it gets right are `prompt` and `assets` going *down* to the shot while the
 * seven piece fields go up.
 *
 * Idempotent — a blob that already has a strip is returned untouched.
 */
export function asPiece(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed.segments)) return parsed;
  if (parsed.version !== 1 && !LONE_SHOT_KEYS.some((key) => key in parsed)) return parsed;

  const shot = { ...parsed };
  delete shot.version;
  // `models` even when the blob carried none: the empty piece routes to Ref2VA
  // by preference, and a lone generation that rendered on `auto` must not
  // quietly change weights by being opened. An empty block parses to auto.
  const piece = { version: 2, prompt: "", models: {} };
  for (const field of PIECE_FIELDS) {
    if (field in shot) {
      piece[field] = shot[field];
      delete shot[field];
    }
  }
  piece.segments = [shot];
  return piece;
}

export function parseTimeline(raw) {
  try {
    const parsed = asPiece(JSON.parse(raw));
    if (parsed && typeof parsed === "object") {
      const timeline = { ...emptyTimeline(), ...parsed };
      // Workflows saved before either existed have no key at all, and a
      // hand-edited blob can have the wrong type in it.
      if (!Array.isArray(timeline.loras)) timeline.loras = [];
      // Blank is empty — see `parseState`.
      if (typeof timeline.prompt !== "string" || !timeline.prompt.trim()) timeline.prompt = "";
      if (!Array.isArray(timeline.assets)) timeline.assets = [];
      // Absent in every blob saved before the sampler row moved, and anything
      // at all in a hand-edited one.
      timeline.sampling = parseSampling(timeline.sampling, pieceFamily(timeline));
      // The cast. Absent in every workflow saved before it existed, and a
      // hand-edited blob can hold anything; kept as written otherwise, because
      // whether a subject's files are still attached is the band's readout
      // rather than a reason to drop somebody the user cast.
      timeline.subjects = parseSubjects(timeline.subjects, pieceFamily(timeline));
      timeline.assets = timeline.assets.filter(
        (asset) => asset && typeof asset.handle === "string" && typeof asset.filename === "string");
      for (const asset of timeline.assets) {
        // A pool entry is a reference by definition — compile.timeline_pool
        // refuses anything else, so nothing else is kept here either.
        asset.role = "reference";
        if (asset.kind === "video" && !TRACKS.includes(asset.track)) {
          asset.track = asset.with_audio ? "picture+sound" : DEFAULT_TRACK;
        }
        delete asset.with_audio;
      }
      // Absent in every workflow saved before a second video family existed,
      // and anything at all in a hand-edited one. Both read as the default,
      // which is what `compile.piece_family` will do with them anyway.
      timeline.family = pieceFamily(timeline);
      if (!RENDER_MODES.includes(timeline.render)) timeline.render = "chained";
      if (parsed.seeds !== "each") delete timeline.seeds;
      // The piece form is "pill" or {card?, handle?}. A bare handle is a
      // hand-written blob's shorthand for the first card's asset (a lone
      // generation, usually), read as such; anything else is dropped and
      // `syncCanvas` prunes what no longer names a picture.
      const src = timeline.aspect_source;
      if (typeof src === "string" && src && src !== "pill" && src !== "auto") {
        timeline.aspect_source = { card: 1, handle: src };
      } else if (src !== "pill" && (!src || typeof src !== "object")) {
        delete timeline.aspect_source;
      }
      timeline.audio_tail_s = clampTail(timeline.audio_tail_s);
      // What each shot is shown of the shots before it. Absent means nothing,
      // which is what every piece written before the sheet existed says.
      if (!STORYBOARD_MODES.includes(timeline.storyboard)) delete timeline.storyboard;
      // How firmly it holds and what it says carries over (issue #96): absent
      // for the defaults, which is what every piece before the choice says.
      if (!STORYBOARD_HOLDS.includes(timeline.storyboard_hold)
          || timeline.storyboard_hold === STORYBOARD_HOLDS[0]) delete timeline.storyboard_hold;
      if (typeof timeline.storyboard_carries !== "string" || !timeline.storyboard_carries.trim()) {
        delete timeline.storyboard_carries;
      }
      timeline.sound = parseSound(timeline.sound);
      for (const key of ["soundscape", "music"]) {
        if (typeof timeline[key] !== "string") timeline[key] = "";
      }
      if (!timeline.refined || typeof timeline.refined !== "object") timeline.refined = null;
      if (!UPSCALE_MODES.includes(timeline.upscale)) timeline.upscale = UPSCALE_MODES[0];
      timeline.sample_edge = clampSampleEdge(timeline.sample_edge,
                                             rulesFor(pieceFamily(timeline)));
      timeline.refine_denoise = clampRefineDenoise(timeline.refine_denoise);
      timeline.refine_upscaler = parseRefineUpscaler(timeline.refine_upscaler);
      timeline.refine_steps = clampRefineSteps(timeline.refine_steps);
      timeline.face = parseFace(timeline.face);
      timeline.neural = parseNeural(timeline.neural);
      timeline.guide_lora = parseGuideLora(timeline.guide_lora, pieceFamily(timeline));
      timeline.models = parseModels(timeline.models, timeline.family);
      timeline.models_spare = parseSpareModels(timeline.models_spare);
      timeline.sampling_spare = parseSamplingSpare(timeline.sampling_spare);
      timeline.upscale_models = parseUpscalerModels(timeline.upscale_models);
      timeline.turbo = parseTurbo(timeline.turbo);
      timeline.guide = parseGuide(timeline.guide, pieceFamily(timeline));
      timeline.sets = parseSets(parsed.sets);
      if (!timeline.sets.length) delete timeline.sets;
      if (pieceStagingPass(parsed) !== defaultStagingPass(parsed)) timeline.staging_pass = parsed.staging_pass;
      else delete timeline.staging_pass;
      if (parsed.staging_clip !== "full") delete timeline.staging_clip;
      if (parsed.staging_say !== "own") delete timeline.staging_say;
      if (parsed.staging_depth !== true) delete timeline.staging_depth;
      // A blob with no `segments` key — a fresh node's widget is "{}" — keeps
      // `emptyTimeline`'s blank shot. One saved with an empty list stays empty:
      // that is a strip whose cards were all deleted, and opening it must not
      // put one back.
      timeline.segments = !Array.isArray(parsed.segments) ? timeline.segments : parsed.segments.map((raw) => {
        // A clip card holds none of a generation's machinery — no prompt, no
        // assets, no LoRAs — so it is read on its own terms rather than through
        // `parseState`, which would fill it with fields that mean nothing here.
        // The seam keys are still read below, because the seam in front of a
        // clip is a seam like any other; only which way it runs is different.
        if (raw?.kind === "clip") {
          const segment = clipSegment({
            filename: String(raw.filename ?? ""),
            duration: Number(raw.duration_s) || 0,
            width: Number(raw.width) || 0,
            height: Number(raw.height) || 0,
            // Unknown until the file is probed again. Assumed present so a
            // stored sound seam is not silently dropped on load; the card
            // re-probes and corrects it.
            hasAudio: raw.has_audio !== false,
          });
          if (raw.sound === false) segment.sound = false;
          if (typeof raw.prompt === "string" && raw.prompt.trim()) segment.prompt = raw.prompt;
          const start = Number(raw.trim?.start);
          const end = Number(raw.trim?.end);
          if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
            segment.trim = { start, end };
          }
          // Clip cards bypass parseState; their framing still belongs to the
          // file, and must reach the same backend crop validator as an asset's.
          if (raw.crop) segment.crop = { ...raw.crop };
          segment.continue = raw.continue === true;
          segment.continue_audio = raw.continue_audio === true;
          const width = Number(raw.feather);
          if (featherGridOf(timeline).includes(width) && width > 1) segment.feather = width;
          if (raw.feather_pin === true) segment.feather_pin = true;
          if (typeof raw.card_id === "string") segment.card_id = raw.card_id;
          return segment;
        }
        const segment = parseState(JSON.stringify(raw ?? {}));
        delete segment.version;
        // The weights are the timeline's. A segment carrying its own would be a
        // second answer to a question that has one. The turbo switch likewise.
        delete segment.models;
        delete segment.turbo;
        delete segment.guide;
        segment.continue = raw?.continue === true;
        segment.continue_audio = raw?.continue_audio === true;
        // Which pass this segment is generated in. A timeline saved as one pass
        // before the flags existed is every segment merged into the first,
        // which is the same timeline said the new way — and is what stops
        // `passes` from having to know about `render` at all.
        delete segment.merge;
        if (raw?.merge === true || timeline.render === "single") segment.merge = true;
        // The seam's source, as the 1-based number on the card it names.
        // `syncCanvas` prunes anything that does not point at an earlier
        // segment, so only the type is checked here.
        delete segment.continue_from;
        const from = Number(raw?.continue_from);
        if (Number.isInteger(from)) segment.continue_from = from;
        // The card's own answer about the storyboard: `false` for none, a list
        // of the cards it names, absent to take the piece's setting. Pruned in
        // `syncCanvas` like the source above. Mirrors `compile._storyboard_cards`.
        delete segment.storyboard;
        if (raw?.storyboard === false) segment.storyboard = false;
        else if (Array.isArray(raw?.storyboard)) {
          segment.storyboard = raw.storyboard.map(Number).filter(Number.isInteger);
        }
        // The seam's width. Off the grid means the classic single frame,
        // which is also what absence means.
        delete segment.feather;
        delete segment.feather_pin;
        const width = Number(raw?.feather);
        if (featherGridOf(timeline).includes(width) && width > 1) segment.feather = width;
        if (raw?.feather_pin === true) segment.feather_pin = true;
        // Whether this card is in the next render, and the render it already
        // has. Both survive a reload for the same reason the prompt does: a
        // piece shot a pass at a time is shot over days, and a strip that
        // forgot which cards were done would ask for them all again.
        delete segment.hold;
        if (raw?.hold === true) segment.hold = true;
        delete segment.lock;
        if (raw?.lock === true) segment.lock = true;
        delete segment.take;
        const take = raw?.take;
        if (take && typeof take === "object" && String(take.filename || "").trim()) {
          segment.take = {
            filename: String(take.filename),
            duration_s: Number(take.duration_s) || 0,
            ...(Number(take.width) > 0 && Number(take.height) > 0
              ? { width: Number(take.width), height: Number(take.height) } : {}),
            has_audio: take.has_audio !== false,
            ...(Number.isInteger(take.seed) ? { seed: take.seed } : {}),
            ...(take.stamp ? { stamp: String(take.stamp) } : {}),
            ...(Array.isArray(take.from)
              ? { from: take.from.map((name) => (name == null ? null : String(name))) } : {}),
          };
          // The window and framing set on the take, read the way a clip card's
          // are: a take is spliced as a clip, and these are its clip settings.
          const start = Number(take.trim?.start);
          const end = Number(take.trim?.end);
          if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
            segment.take.trim = { start, end };
          }
          if (take.crop && typeof take.crop === "object") segment.take.crop = { ...take.crop };
        }
        // The card's own seed. Absent — which is every card until somebody
        // rolls one here — means the number on the node.
        delete segment.seed;
        const seed = Number(raw?.seed);
        if (Number.isInteger(seed) && seed >= 0) segment.seed = seed;
        // The set it is staged on and its staging. Neither alone means
        // anything, and a set that is not on the piece is no set at all.
        delete segment.set;
        delete segment.staging;
        const staging = parseStaging(raw?.staging);
        if (staging && typeof raw?.set === "string"
            && (timeline.sets ?? []).some((set) => set.id === raw.set)) {
          segment.set = raw.set;
          segment.staging = staging;
        }
        return segment;
      });
      // Every cast file narrowed to what its slot says — once, on the way in.
      //
      // A piece written before hanging a file on somebody narrowed it carries
      // their pictures at "full", which tells the model the opposite of what they
      // are: "what the target video takes from it is what the picture actually
      // shows", background and pose and all. That is not a preference anybody
      // set, it is a line nobody knew was there, so it is repaired here rather
      // than left for the user to find four shots later.
      //
      // Read against the lists a subject's handle can actually name — the pool,
      // and a lone shot's own row, which is where a piece of one shot keeps their
      // pictures. Never across cards: `img-1` on card 2 is a different file
      // from `img-1` on card 5, and narrowing somebody else's picture because
      // it shares a handle is worse than the line this is fixing.
      //
      // After the promotion rather than before it, so a piece grown into a
      // strip before that repair existed is narrowed on the load that moves its
      // cast's files rather than on the one after. `syncCanvas` runs it again
      // below and has nothing left to do.
      promoteCastFiles(timeline);
      collapsePool(timeline);
      for (const subject of timeline.subjects) {
        inheritTakes(subject, castAssets(timeline));
      }
      return syncCanvas(timeline);
    }
  } catch {
    // Same reasoning as parseState: an unreadable blob leaves the node usable.
  }
  return emptyTimeline();
}

export function serializeTimeline(timeline) {
  return JSON.stringify({
    version: 2,
    // Absent means the default, so every piece rendered before a second family
    // existed round-trips to the bytes it always did — the same rule `upscale`
    // and `aspect_source` follow, and the one `compile.piece_family` reads.
    ...(pieceFamily(timeline) !== DEFAULT_VIDEO_FAMILY ? { family: timeline.family } : {}),
    render: timeline.render === "single" ? "single" : "chained",
    ...(timeline.seeds === "each" ? { seeds: "each" } : {}),
    prompt: timeline.prompt ?? "",
    // Absent means the field is not emitted at all, which is not the same as
    // "N/A" — see contextir.compose — so an empty box writes nothing.
    ...(timeline.soundscape?.trim() ? { soundscape: timeline.soundscape } : {}),
    ...(timeline.music?.trim() ? { music: timeline.music } : {}),
    // Sections only: the timeline has no body of its own, and `single_payload`
    // assembles the shots into one. `serializeRefined` drops the key when there
    // is nothing in it, which is every timeline that is not a refined one-pass.
    ...serializeRefined(timeline.refined),
    aspect: timeline.aspect,
    // Absent means auto — the rule that always held — so a piece that never
    // chose a source round-trips exactly as it always did.
    ...(timeline.aspect_source ? { aspect_source: timeline.aspect_source } : {}),
    short_edge: timeline.short_edge,
    ...(timeline.upscale !== UPSCALE_MODES[0] ? { upscale: timeline.upscale } : {}),
    ...(timeline.sample_edge !== rulesFor(pieceFamily(timeline)).nativeShortEdge
      ? { sample_edge: timeline.sample_edge } : {}),
    ...serializeRefine(timeline),
    ...serializeFace(timeline.face),
    ...serializeNeural(timeline.neural),
    ...serializeGuideLora(timeline.guide_lora),
    loras: serializeLoras(timeline.loras ?? [], pieceFamily(timeline)),
    // The reference pool. Absent when empty, so a timeline that never used one
    // round-trips exactly as it always did.
    ...(timeline.assets?.length ? { assets: serializeAssets(timeline.assets) } : {}),
    // The cast, on the same terms: absent when nobody was cast, so a piece
    // without one round-trips to the bytes it always did.
    ...(timeline.subjects?.length
      ? { subjects: serializeSubjects(timeline.subjects) } : {}),
    audio_tail_s: clampTail(timeline.audio_tail_s),
    // The storyboard. Absent when off, so a piece that never asked for one
    // round-trips to the bytes it always did.
    ...(STORYBOARD_MODES.includes(timeline.storyboard) ? { storyboard: timeline.storyboard } : {}),
    // Its hold and its line, each only where the piece changed it. Kept while
    // the sheet is off: they are settings of the sheet, and turning it off and
    // on again should not lose them.
    ...(storyboardHold(timeline) !== STORYBOARD_HOLDS[0]
      ? { storyboard_hold: storyboardHold(timeline) } : {}),
    ...(typeof timeline.storyboard_carries === "string" && timeline.storyboard_carries.trim()
      ? { storyboard_carries: timeline.storyboard_carries } : {}),
    // The sound lane. Absent when nothing is on it, so a piece that never laid
    // a track down round-trips to the bytes it always did — and present the
    // moment one is, which is the whole of what a lane is for: it is the piece
    // being cut to something, and a piece that forgot it on reload was not.
    ...(timeline.sound?.length ? { sound: serializeSound(timeline.sound) } : {}),
    // Where this node's renders land, when the blob overrides the setting. No
    // control writes it — it is the hand-edit the README documents as the only
    // way to have two nodes write to different places — so it is carried
    // through rather than understood. Dropping it here is what made editing
    // anything on the node quietly move its output back to the default folder.
    ...(timeline.output_prefix ? { output_prefix: timeline.output_prefix } : {}),
    ...serializeModels(timeline.models, pieceFamily(timeline)),
    ...serializeSpareModels(timeline.models_spare),
    ...serializeUpscalerModels(timeline.upscale_models),
    ...serializeTurbo(timeline.turbo),
    ...serializeGuide(timeline.guide, pieceFamily(timeline)),
    ...serializeSampling(timeline.sampling, pieceFamily(timeline)),
    ...serializeSamplingSpare(timeline.sampling_spare),
    // The sets the piece is staged on, and the pass its staged shots send
    // unless they say otherwise. Absent when nothing is staged, so a piece
    // that never met the bench round-trips to the bytes it always did.
    ...(timeline.sets?.length ? { sets: serializeSets(timeline.sets) } : {}),
    ...(timeline.staging_pass && pieceStagingPass(timeline) !== defaultStagingPass(timeline)
      ? { staging_pass: pieceStagingPass(timeline) } : {}),
    ...(fullStagingClip(timeline) ? { staging_clip: "full" } : {}),
    ...(pieceStagingSay(timeline) === "own" ? { staging_say: "own" } : {}),
    ...(timeline.staging_depth === true ? { staging_depth: true } : {}),
    // What the last finished film was made from; see `cutStamp`.
    ...(timeline.cut ? { cut: timeline.cut } : {}),
    segments: timeline.segments.map((segment, index) => {
      if (isClip(segment)) {
        return {
          kind: "clip",
          ...(segment.card_id ? { card_id: segment.card_id } : {}),
          filename: segment.filename,
          // What it shows, for the rewrite of the shots beside it; nothing is
          // generated from it.
          ...((segment.prompt || "").trim() ? { prompt: segment.prompt } : {}),
          duration_s: round2(segment.duration_s),
          ...(segment.width && segment.height
            ? { width: segment.width, height: segment.height } : {}),
          ...(segment.trim ? { trim: { start: round2(segment.trim.start),
                                       end: round2(segment.trim.end) } } : {}),
          ...(segment.crop ? { crop: { ...segment.crop } } : {}),
          // Only the deliberate choice is written: sound on is what a clip
          // comes with, so an absent key reads as it always would.
          ...(clipSound(segment) ? {} : { sound: false }),
          ...(segment.has_audio === false ? { has_audio: false } : {}),
          // The seam in front of it, which acts on the card behind it. Same
          // keys as any other seam, and never on the first card — there is
          // nothing in front of it to run into this one.
          ...(index > 0 && segment.continue ? { continue: true } : {}),
          ...(index > 0 && segment.continue_audio ? { continue_audio: true } : {}),
          ...(index > 0 && segment.continue && feather(segment, timeline) > 1
            ? { feather: feather(segment, timeline) } : {}),
          ...(index > 0 && segment.continue && featherPin(segment, timeline)
            ? { feather_pin: true } : {}),
        };
      }
      const out = serializeCommon(segment, pieceFamily(timeline));
      if (segment.card_id) out.card_id = segment.card_id;
      // Which pass this segment belongs to, said as "the same one as the
      // segment before me" — so a pass survives inserting, moving and deleting
      // with no numbers to keep in step. Never on the first segment, which is
      // always a pass of its own.
      if (index > 0 && merged(segment)) out.merge = true;
      // The card's own answer about the face pass, and only when it has one:
      // absent is the third state and the default, which is to inherit.
      if (faceOverride(segment)) out.face = faceOverride(segment);
      // Absent means a hard cut, which is the default, so only continuations
      // add anything. Never on the first segment: there is nothing to continue.
      if (index > 0 && segment.continue) out.continue = true;
      if (index > 0 && segment.continue_audio) out.continue_audio = true;
      // Only on a live seam, and only when it names something other than the
      // previous segment — which is what an absent key already says.
      if ((out.continue || out.continue_audio)
          && Number.isInteger(segment.continue_from)
          && segment.continue_from >= 1 && segment.continue_from < index) {
        out.continue_from = segment.continue_from;
      }
      // The seam's width — only on a live picture seam, and only past the
      // classic single frame, which absence already says.
      if (out.continue && feather(segment, timeline) > 1) {
        out.feather = feather(segment, timeline);
        // Only alongside the blend, and only the deliberate state — absent is
        // "the blend speaks for itself", which is the default and what every
        // blob written before the switch existed says.
        if (featherPin(segment, timeline)) out.feather_pin = true;
      }
      // The restore, on the same terms as the rest of the seam — but not tied
      // to the blend: a single-frame seam restores too, widened to the grid's
      // first member by `emit`. Absent is off, which is the default and what
      // every blob written before the pass existed says.
      if (seamRestore(segment, timeline)) out.seam_restore = seamRestore(segment, timeline);
      // The keystone opt-out, only where it says something: absent is "as the
      // machine is set", which is what every blob before it existed says.
      if (keystoneOff(segment, timeline, index)) out.keystone = false;
      // The card's motion fix, only when it is on: absent is off, which is the
      // default and what every blob written before the pass existed says.
      if (motionFix(segment, timeline)) out.motion_fix = true;
      // The card's own answer about the storyboard, only where it gave one:
      // absent is "as the piece is set". Never on the first card, which has
      // nothing before it to be shown.
      if (index > 0 && storyboardCards(segment, index) !== null) {
        out.storyboard = storyboardCards(segment, index).map((card) => card + 1);
        if (!out.storyboard.length) out.storyboard = false;
      }
      // Out of the next render, and the render it already has. Only the
      // deliberate states are written: a card nobody has held and nothing has
      // rendered writes exactly what it always did.
      if (segment.hold === true) out.hold = true;
      if (segment.lock === true && takeOn(segment)) out.lock = true;
      if (takeOn(segment)) out.take = { ...segment.take };
      if (segmentSeed(segment) !== null) out.seed = segmentSeed(segment);
      // The set it is staged on and its staging, only where it has them.
      if (segment.set && segment.staging) {
        out.set = segment.set;
        out.staging = serializeStaging(segment.staging);
      }
      return out;
    }),
  }, null, 2);
}

/** A copy that shares nothing with the original — for "duplicate segment". */
export function cloneSegment(segment) {
  const copy = JSON.parse(JSON.stringify(segment));
  // A clone may look identical, but it never owns the original's in-flight take.
  copy.card_id = newCardId();
  return copy;
}

/**
 * Where each shot of one pass cuts in, and what its shots add up to before
 * snapping.
 *
 * Takes the pass's own segments, because a cut time is written against the
 * generation it happens inside: shot 1 of every pass opens at 00:00, whatever
 * has played before it. Off the raw durations rather than the snapped ones,
 * mirroring `compile.group_payload` — a pass has one frame count and it is the
 * total, so there is no per-shot grid for a cut time to land on.
 */
export function cutTimes(segments) {
  const at = [];
  let total = 0;
  for (const segment of segments) {
    at.push(total);
    total += segmentSeconds(segment);
  }
  return { at, total };
}

/** A card's length. A clip's is its window's — see `clipSeconds`. Mirrors
 *  `compile._duration_seconds`. */
export const segmentSeconds = (segment) =>
  (isClip(segment) ? clipSeconds(segment) : Number(segment.duration_s) || 0);

/** `5` -> `"00:05.000"`. Mirrors `contextir.shot_time`, which writes the real one. */
export function shotTime(seconds) {
  const ms = Math.round(Number(seconds) * 1000);
  const pad = (n, width) => String(n).padStart(width, "0");
  return `${pad(Math.floor(ms / 60000), 2)}:${pad(Math.floor(ms / 1000) % 60, 2)}.${pad(ms % 1000, 3)}`;
}

/**
 * The frames the finished clip holds.
 *
 * One pass is one generation, so its shots are summed and snapped to the 17n+5
 * grid once — which is not the same number as snapping each of them. The passes
 * are then concatenated, which is what a strip of unmerged segments always was:
 * every one its own pass, every one snapped alone.
 */
/**
 * Where every pass lands in the finished piece — one window per pass.
 *
 * Two frame counts per pass, and the difference between them is why this is not
 * a running sum of durations. `at`/`frames` are what the pass *delivers*, which
 * is its place in the file and so the axis a soundtrack is laid against.
 * `sampledAt`/`sampled` are what it *generates*, which is wider at both ends by
 * the seams it re-makes and the reel then trims off.
 *
 * A feathered seam re-generates its inherited run at the head of the pass, and
 * those frames cover the same instants as the tail of the pass in front — so
 * `sampledAt` is `at` less the head blend, on one clock rather than two. That is
 * what lets supplied sound cross a seam: both passes are handed the same stretch
 * of the same track for the frames they share.
 *
 * Mirrors `compile.timeline_windows`.
 */
export function passWindows(timeline) {
  const all = passes(timeline);
  // The piece's own family's: the grid a pass snaps to and the rate a clip's
  // seconds become frames at are both the weights', and this readout is the
  // number on the strip's bar. Mirrors `compile.timeline_windows`, which asks
  // `rules_of(data)` for exactly the same two things.
  const rules = rulesFor(pieceFamily(timeline));
  const windows = [];
  let at = 0;
  all.forEach((pass, index) => {
    const head = pass.segments[0];
    const seconds = cutTimes(pass.segments).total;
    // A clip is played, not sampled, so its length is its own — there is no
    // frame grid to snap it to. Mirrors `compile.timeline_windows`.
    if (isClip(head)) {
      const frames = Math.round(seconds * rules.fps);
      windows.push({ at, frames, sampledAt: at, sampled: frames, clip: true });
      at += frames;
      return;
    }
    // A blended seam re-generates its inherited run at the pass's head and
    // trims it off after decode, so those frames are sampled but never
    // delivered. Only between passes: a seam inside one does not exist.
    //
    // Never on a clip: its seam flags describe the blend running *backwards*
    // into it, which is paid for by the pass in front and is subtracted there.
    // Read here as well, they would take it off the strip twice.
    const lead = index > 0 && continues(head) && feather(head, timeline) > 1
      ? feather(head, timeline) : 0;
    // ...and the same at the far end, where a clip in front of the next pass
    // owns the blend: those frames are re-generated at *this* pass's tail.
    const after = all[index + 1]?.segments[0];
    const tail = after && isClip(after) && continues(after) && feather(after, timeline) > 1
      ? feather(after, timeline) : 0;
    const sampled = framesForSeconds(seconds, rules);
    windows.push({ at, frames: sampled - lead - tail,
                   sampledAt: at - lead, sampled, clip: false });
    at += sampled - lead - tail;
  });
  return windows;
}

export function timelineFrames(timeline) {
  return passWindows(timeline).reduce((total, window) => total + window.frames, 0);
}

/** How many shots this piece's family advises putting in one generation, or
 *  null where its guidance gives no number. Advice rather than a limit: a
 *  longer pass is marked, never refused. */
export const advisedShots = (piece) =>
  familyOf(piece).capabilities?.multishot?.advised_max ?? null;

/** Whether a pass holds more cuts than its family advises. What LTX 2.5's own
 *  prompting guide says is "prefer 2-4 shots in one generation; more cuts
 *  usually need clearer, shorter beats per shot" — so this is the same kind of
 *  statement `isTrainedLength` makes about a duration, and wears the same mark. */
export function overAdvisedShots(timeline, pass) {
  const advised = advisedShots(timeline);
  return advised !== null && pass.segments.length > advised;
}

/** Whether any card on this strip has its length picked by the model, which
 *  makes every total above an estimate rather than a count. The readouts say so
 *  with a "~"; see `_predicted_frames` for why no better number exists before
 *  the render. */
export const hasAutoDuration = (timeline) =>
  canDo(timeline, "duration")
  && (timeline.segments ?? []).some((segment) => segment.auto_duration === true);

/** What the finished clip will run to. */
export function timelineSeconds(timeline) {
  return secondsForFrames(timelineFrames(timeline),
                          rulesFor(pieceFamily(timeline)));
}

/**
 * How much of the piece the next queue will actually make.
 *
 * The same arithmetic as `timelineFrames` over the passes that are sampled: a
 * held card is not one, and neither is a card playing a take or a supplied
 * clip. Equal to the whole piece on a strip that has never held anything, which
 * is why the bar only shows it when the two differ — a number that always
 * matched its neighbour would be noise on every render anyone has run so far.
 */
export function sampledFrames(timeline) {
  const all = passes(timeline);
  const rules = rulesFor(pieceFamily(timeline));
  return all.reduce((total, pass, index) => {
    if (!passShot(pass)) return total;
    const head = pass.segments[0];
    const overlap = index > 0 && continues(head) && feather(head, timeline) > 1
      ? feather(head, timeline) : 0;
    const after = all[index + 1]?.segments[0];
    const runs = after && isClip(after) && continues(after) && feather(after, timeline) > 1
      ? feather(after, timeline) : 0;
    return total + framesForSeconds(cutTimes(pass.segments).total, rules) - overlap - runs;
  }, 0);
}

/** ...in seconds of finished video. */
export function sampledSeconds(timeline) {
  return secondsForFrames(sampledFrames(timeline),
                          rulesFor(pieceFamily(timeline)));
}

/**
 * Forget the take on this card. -> whether there was one.
 *
 * The card goes back to what it was before it rendered: in the next render,
 * along with anything that followed from it, since a held pass with nothing to
 * play would drop the shot from the piece. Only the strip's memory of the file is
 * dropped — the take itself stays under output/ with the rest of them, because
 * it is a render somebody may still want and this is a card saying it is not
 * the one.
 *
 * The pass's, like everything else about a take: a pass is one generation and
 * its take is one file, so the run's first card answers for it.
 */
export function dropTake(timeline, index) {
  const segment = passes(timeline).find(
    (pass) => pass.start <= index && index < pass.start + pass.segments.length,
  )?.segments[0];
  if (!segment || !takeOn(segment)) return false;
  delete segment.take;
  settleHolds(timeline);
  return true;
}

/**
 * Forget every take whose file is gone. -> how many were dropped.
 *
 * `gone` is the set of filenames the strip has found missing on disk — the
 * strip's knowledge, not the piece's, which is why it is handed in rather than
 * read here. A strip reopened after `takes/` was cleared out is fourteen dead
 * takes, and the ✕ on each chip is fourteen clicks (issue #42).
 */
export function dropMissingTakes(timeline, gone) {
  let dropped = 0;
  for (const pass of passes(timeline)) {
    const take = takeOn(pass.segments[0]);
    if (take && gone.has(take.filename)) { delete pass.segments[0].take; dropped += 1; }
  }
  if (dropped) settleHolds(timeline);
  return dropped;
}

/** Whether the strip is holding anything back — which is what decides whether
 *  any of this is drawn at all. */
export const shotInParts = (timeline) =>
  timeline.segments.some((segment) => isHeld(segment) || takeOn(segment));

/**
 * Why another card cannot be added, or null when it can — the string goes
 * straight into the button's tooltip.
 *
 * Asked with the card that *would* be added rather than after the fact, so a
 * control goes dead on the click that queueing would have refused instead of
 * letting the strip reach a state `timeline_payloads` throws on. The frame bound
 * is the one that will actually be met: at six seconds a card, half an hour is
 * three hundred cards against a card cap of 240, so `MAX_SEGMENTS` only ever
 * catches a blob nobody built by clicking.
 */
export function addSegmentRefusal(timeline, seconds = DEFAULT_DURATION_S) {
  if (timeline.segments.length >= MAX_SEGMENTS) {
    return t("A timeline holds at most {max} segments.", { max: MAX_SEGMENTS });
  }
  const rules = rulesFor(pieceFamily(timeline));
  const cap = MAX_TIMELINE_MINUTES * 60 * rules.fps;
  if (timelineFrames(timeline) + framesForSeconds(seconds, rules) > cap) {
    return t("A timeline holds at most {minutes} minutes of finished video. "
           + "Shorten it, or split the piece across two Timeline nodes.",
             { minutes: MAX_TIMELINE_MINUTES });
  }
  return null;
}

// ---- pre-stage --------------------------------------------------------------
//
// The PreStage node's blob. Mirrors compile_image.py the way this file mirrors
// compile.py and canvas.js mirrors canvas.py: the UI shows the resolved canvas
// and refuses the illegal combinations early, and compile_image.py stays
// authoritative at queue time.

/** The arch pill's vocabulary and order — the catalog's still_arches, named
 *  by each family's own label. */
export const PRESTAGE_ARCHES = Object.keys(STILL_ARCHES);
export const PRESTAGE_ARCH_LABEL = Object.fromEntries(
  PRESTAGE_ARCHES.map((arch) => [arch, stillFamily(arch).label]));

/** Every arch is an image family. MiniMax's used to be the exception — a
 *  video generation one latent frame of which was decoded, with a Creator
 *  request of its own — until MiniMax H3 Image replaced it; `migratePreStage`
 *  is where a blob from then is read. The name stays because the readers of
 *  it mean "the arches with weights of their own", which is now every one. */
export const PRESTAGE_IMAGE_ARCHES = PRESTAGE_ARCHES;

// The image families' shared canvas — the block most families serve, built
// from compile_image.py, which stays authoritative at queue time. Wider than
// the video envelope on purpose: a style sheet is a legitimate still. The
// aspects are [label, ratio] pairs in the popover's order, the declaration's
// own. These constants are the default arch's; a family that declares its own
// canvas (MiniMax H3 Image, at 4-20 MP) is read through `preStageCanvas`.
const IMAGE_CANVAS = stillFamily(DEFAULT_STILL_ARCH).canvas;
export const PRESTAGE_CANVAS_MULTIPLE = IMAGE_CANVAS.multiple;
export const PRESTAGE_MIN_EDGE = IMAGE_CANVAS.min_short_edge;
export const PRESTAGE_MAX_EDGE = IMAGE_CANVAS.max_short_edge;
export const PRESTAGE_DEFAULT_EDGE = IMAGE_CANVAS.default_short_edge;
export const PRESTAGE_MAX_PIXELS = IMAGE_CANVAS.max_pixels;
export const PRESTAGE_MIN_RATIO = IMAGE_CANVAS.min_ratio;
export const PRESTAGE_MAX_RATIO = IMAGE_CANVAS.max_ratio;
export const PRESTAGE_ASPECTS = Object.entries(IMAGE_CANVAS.aspects);
const PRESTAGE_DEFAULT_ASPECT = IMAGE_CANVAS.default_aspect;

/** The canvas block `arch` renders on — `compile_image.canvas_of` as its
 *  manifest serves it, with the per-axis ceiling falling back to the short
 *  edge's on a manifest written before the two were separate. */
export function preStageCanvas(arch) {
  const canvas = (STILL_ARCHES[arch] ? stillFamily(arch) : stillFamily(DEFAULT_STILL_ARCH)).canvas;
  return { ...canvas, max_long_edge: canvas.max_long_edge ?? canvas.max_short_edge };
}

/** `edge` held inside `arch`'s slider, or its default where it is outside —
 *  what the arch pill writes on arrival, so MiniMax H3 Image's 4096 is not
 *  silently read as Krea's 2048 ceiling. */
export function preStageEdgeFor(arch, edge) {
  const canvas = preStageCanvas(arch);
  const value = Number(edge);
  return Number.isFinite(value) && value >= canvas.min_short_edge && value <= canvas.max_short_edge
    ? value : canvas.default_short_edge;
}

const IMAGE_FAMILY = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch, stillFamily(arch)]));
const KREA = IMAGE_FAMILY.krea2;
const IDEOGRAM = IMAGE_FAMILY.ideogram4;
const widgetDefaults = (family, ids) => Object.fromEntries(
  family.widgets.filter((w) => ids.includes(w.id)).map((w) => [w.id, w.default]));

/** The grid step of a family whose edit canvas is its encoder's own resize of
 *  the picture (`canvas.encoder_fit`) — Qwen Image 2.1's `fit_canvas` — and
 *  null on the families that keep the shared /16 canvas. */
export const PRESTAGE_ENCODER_FIT = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch, IMAGE_FAMILY[arch].canvas?.encoder_fit ?? null]));
/** The edit canvas of a family that draws an edit at its picture's own size
 *  floored to a grid (`canvas.edit_fit`: `{grid, max_pixels}`) — Ideogram
 *  4.6's `still.fit_reference` — and null on the rest. */
export const PRESTAGE_EDIT_FIT = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch, IMAGE_FAMILY[arch].canvas?.edit_fit ?? null]));

/** A picture's size on an `edit_fit` family: downscaled (never up) to the
 *  pixel cap, then floored to the grid. Mirrors `ideogram46.still.fit_reference`. */
export function editFitSize(fit, width, height) {
  if (width * height > fit.max_pixels) {
    const scale = Math.sqrt(fit.max_pixels / (width * height));
    width = Math.trunc(width * scale);
    height = Math.trunc(height * scale);
  }
  return [Math.floor(width / fit.grid) * fit.grid, Math.floor(height / fit.grid) * fit.grid];
}

/** The pre-stage switches a family declares beside its sampler row, by arch:
 *  the snapback pill on an edit in place, and a magic prompt that runs in the
 *  render (`capabilities.snapback` / `capabilities.magic.in_graph`). */
export const PRESTAGE_SNAPBACK = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch, IMAGE_FAMILY[arch].capabilities.snapback ?? null]));
export const PRESTAGE_MAGIC = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => {
    const magic = IMAGE_FAMILY[arch].capabilities.magic;
    return [arch, magic?.in_graph ? magic : null];
  }));

/** The sampler row each image arch runs with nothing distilled on it — the
 *  family's own widget defaults, which is what the arch pill writes into the
 *  widgets on arrival and what the turbo switch returns to on release.
 *
 *  Per arch rather than Krea's row for everyone: this node has one static
 *  schema wearing Krea's numbers, and an arch that samples 20 steps at cfg 4
 *  arriving on 52 at 3.5 is a slow render nobody asked for. Ideogram is the one
 *  exception and says so itself — its steps are the quality preset's, not a
 *  widget default. */
export const PRESTAGE_BASE_ROW = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    widgetDefaults(IMAGE_FAMILY[arch], ["steps", "cfg", "sampler_name", "scheduler"])]));

/** Krea 2's turbo row and step table — its turbo capability's own. */
export const PRESTAGE_KREA_TURBO = KREA.capabilities.turbo.row;
export const PRESTAGE_TURBO_QUALITIES = Object.keys(KREA.capabilities.turbo.steps);
export const PRESTAGE_TURBO_STEPS = KREA.capabilities.turbo.steps;

/** Every image arch's turbo declaration, by arch. The pill is one pill and it
 *  does not mean one thing: Krea's throws a distilled checkpoint *or* the SVD
 *  extraction of it as a LoRA, Ideogram's has no distilled checkpoint to throw
 *  and is a LoRA or nothing. `checkpoint` and `lora` are which of the two a
 *  family offers, so the pill can draw the choice rather than assume it. */
export const PRESTAGE_TURBO = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES
    .filter((arch) => IMAGE_FAMILY[arch].capabilities.turbo)
    .map((arch) => [arch, IMAGE_FAMILY[arch].capabilities.turbo]));
export const turboOfArch = (arch) => PRESTAGE_TURBO[arch] ?? null;

/** Krea 2's reference dials: which of the two Krea 2 Edit V2 LoRAs a file is,
 *  and what each wants by default for one picture or two — where the last one
 *  sits (`place`) and how hard it is held to (`boost`). The blob's `ref_place`
 *  and `ref_boost` are that one family's fields; absent is the LoRA's default.
 *  Mirrors `families/krea2/still.EDIT_DEFAULTS`. */
export const PRESTAGE_REF_EDIT = KREA.capabilities.refs.edit;

/** What an attached picture *means* on each image arch. Every one takes them, as
 *  many as are attached, cited beside the sentence or with the first one changed
 *  in place. What differs is what reads them: the weights themselves, or an edit
 *  LoRA on the stack (`needsLora`, a hint for routing and never a refusal). */
export const PRESTAGE_REFS = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => {
    const refs = IMAGE_FAMILY[arch].capabilities.refs;
    return [arch, {
      // The layouts this family's edit LoRAs were trained in, where there is
      // more than one, the blob field that picks it and the filename needles
      // that say it — MOSS-Image's.
      methods: refs?.methods ?? [],
      defaultMethod: refs?.default_method ?? null,
      methodField: refs?.method_field ?? null,
      methodHints: refs?.method_hints ?? [],
      needsLora: refs?.needs_lora === true,
      // The published weights are known to drop pictures (Ideogram 4.0). They
      // are attached all the same; this is what lets the node say so.
      ignored: refs?.ignored === true,
      editsFirst: refs?.edits_first === true,
      // The blob field that makes the first picture the one edited in place,
      // on the family that can.
      editFirst: refs?.edit_first ?? null,
      // The tracings this family's weights follow when one arrives as a
      // picture, and the editions that learned to. Empty where a guide is not
      // a picture at all — on those families it is the init image, which is
      // what every guide was before these weights had a built-in ControlNet.
      nativeControl: refs?.native_control ?? [],
      controlEditions: refs?.control_editions ?? [],
      // Which blob field names the adapter that reads them, on the family where
      // one has to, and the filename needles the picker pre-selects from.
      adapter: refs?.adapter ?? null,
      adapterHints: refs?.adapter_hints ?? [],
      // Krea 2's: which edit LoRA the adapter is and the dials that follow
      // from it — see `PRESTAGE_REF_EDIT`.
      edit: refs?.edit ?? null,
      // The releases these weights came in, where a guide reads differently on
      // them (`controlEditions`) and nothing in the file says which it is.
      editions: refs?.editions ?? null,
      defaultEdition: refs?.default_edition ?? null,
      editionHints: refs?.edition_hints ?? [],
      // The ControlNet branch a guide loads, where the family has one and this
      // core can load it — `capabilities.control`, absent otherwise.
      control: IMAGE_FAMILY[arch].capabilities.control ?? null,
    }];
  }));

/** A guide's strength where nobody has pressed a stop — `guide.DEFAULT_STRENGTH`,
 *  off whichever image family declares a branch, the same number on all. */
export const PRESTAGE_GUIDE_STRENGTH = Object.values(PRESTAGE_REFS)
  .find((refs) => refs.control)?.control.default_strength ?? 1;

/** The stop names and their strengths for this arch's branch, in order. */
export const preStageGuideStops = (state) =>
  Object.entries(PRESTAGE_REFS[state?.arch]?.control?.stops ?? {});

/** Qwen Image Edit's releases, newest first. */
const QWEN_REFS = PRESTAGE_REFS.qwenedit ?? {};
export const PRESTAGE_EDITIONS = QWEN_REFS.editions ?? [];
export const PRESTAGE_DEFAULT_EDITION = QWEN_REFS.defaultEdition ?? null;

/** Which edition a checkpoint filename looks like, or null when it says
 *  nothing — a guess offered to the pill, never a decision taken behind it.
 *  Mirrors `families/qwenedit/still.EDITION_HINTS`. */
export function preStageEditionGuess(filename) {
  const name = (filename ?? "").toLowerCase();
  if (!name) return null;
  for (const [needle, edition] of QWEN_REFS.editionHints ?? []) {
    if (name.includes(needle)) return edition;
  }
  return null;
}

/** Which Krea 2 edit LoRA reads this node's references — the named adapter
 *  while it is on the stack, else the first entry that names itself one — as
 *  `"identity"`, `"general"`, or null for any other, which reads them in
 *  ai-toolkit's layout. Mirrors `families/krea2/still.adapter_of` / `kind_of`. */
export function preStageRefKind(state) {
  const edit = PRESTAGE_REFS[state?.arch]?.edit;
  if (!edit) return null;
  const kindOf = (name) => {
    const lowered = (name ?? "").toLowerCase();
    return edit.kinds.find(([needle]) => lowered.includes(needle))?.[1] ?? null;
  };
  const stack = (state.loras ?? []).filter((entry) => entry?.name
    && entry.enabled !== false && Number(entry.strength ?? 1) !== 0);
  if (stack.some((entry) => entry.name === state.ref_lora)) return kindOf(state.ref_lora);
  return stack.map((entry) => kindOf(entry.name)).find(Boolean) ?? null;
}

/** The layout this render's pictures are encoded in, or null on a family with
 *  one: the blob's, else what a LoRA on the stack is named after, else the
 *  family's default. Mirrors `families/moss/still.edit_format`. */
export function preStageRefFormat(state) {
  const refs = PRESTAGE_REFS[state?.arch];
  if (!refs?.methodField) return null;
  if (refs.methods.includes(state.ref_format)) return state.ref_format;
  for (const entry of state.loras ?? []) {
    if (!entry?.name || entry.enabled === false || Number(entry.strength ?? 1) === 0) continue;
    const name = entry.name.toLowerCase().replace(/[\s_.-]+/g, "-");
    const hinted = refs.methodHints.find(([needle]) => name.includes(needle));
    if (hinted) return hinted[1];
  }
  return refs.defaultMethod;
}

/** Whether MOSS-Image's pictures go to an edit LoRA or an edit checkpoint as
 *  latents too, or to the text encoder alone. Mirrors
 *  `families/moss/still.reads_latents`. */
export function preStageReadsLatents(state) {
  const refs = PRESTAGE_REFS[state?.arch];
  if (!refs?.methodField) return false;
  if (refs.methods.includes(state.ref_format)) return true;
  const stack = (state.loras ?? []).filter((entry) => entry?.name
    && entry.enabled !== false && Number(entry.strength ?? 1) !== 0);
  return [state.models?.[state.arch]?.model, ...stack.map((entry) => entry.name)]
    .some((name) => (name ?? "").toLowerCase().includes("edit"));
}

/** Whether this render's weights were trained to follow a picture: natively, or
 *  through an edit LoRA or checkpoint on the families that need one. Where they
 *  were not, a cast member goes as their description unless the settings say to
 *  send both. Mirrors `registry.refs_followed`. */
export function preStageFollowsRefs(state) {
  const refs = PRESTAGE_REFS[state?.arch];
  if (!refs || refs.ignored) return false;
  if (!refs.needsLora) return true;
  if (refs.methodField) return preStageReadsLatents(state);
  if (preStageRefKind(state)) return true;
  if (state.ref_lora && (state.loras ?? []).some((entry) => entry?.name === state.ref_lora
      && entry.enabled !== false && Number(entry.strength ?? 1) !== 0)) return true;
  const turbo = state.turbo?.[state.arch];
  const field = turbo?.on && !turbo.lora ? "turbo_model" : "model";
  return (state.models?.[state.arch]?.[field] ?? "").toLowerCase().includes("edit");
}

/** The last picture's dials as this render will use them: what the blob set,
 *  else the LoRA's default for this many pictures. -> `{boost, place}`, or null
 *  where there is no edit LoRA to default from. Mirrors `still.edit_dials`. */
export function preStageRefDials(state) {
  const edit = PRESTAGE_REFS[state?.arch]?.edit;
  const kind = preStageRefKind(state);
  if (!edit || !kind) return null;
  const count = Math.min(Math.max(preStageCountedRefs(state).length, 1), 2);
  const row = edit.defaults[kind][String(count)];
  return {
    boost: state.ref_boost ?? row.boost,
    place: state.ref_place ?? row.place,
  };
}

/** Does this arch change its first picture in place, when asked? */
export function preStageEditable(state) {
  return PRESTAGE_REFS[state?.arch]?.editsFirst === true;
}

/** Whether a finished still goes back in as the picture to edit. Everywhere but
 *  on weights known to drop pictures, where the init image is the way a render
 *  can be carried on from. */
export function preStageEditsAgain(state) {
  return preStageEditable(state) && !PRESTAGE_REFS[state.arch].ignored;
}

/** Fill in the reference adapter and the Qwen edition where the blob can say
 *  what they are — the one guess each, run after anything that could have
 *  changed the answer. Returns whether it wrote anything.
 *
 *  Neither is a decision taken behind the user: the adapter is only ever filled
 *  from a filename that names itself a reference LoRA (a stack holding one
 *  unrelated LoRA is left alone, which is the whole point of the field), and
 *  the edition only from a checkpoint filename that names a release. */
export function syncPreStageGuesses(state) {
  let changed = false;
  const refs = PRESTAGE_REFS[state.arch];
  if (refs?.adapter && !state.ref_lora && state.refs?.length) {
    const named = (state.loras ?? [])
      .filter((entry) => entry?.name && entry.enabled !== false)
      .map((entry) => entry.name)
      .find((name) => refs.adapterHints.some((hint) => name.toLowerCase().includes(hint)));
    if (named) {
      state.ref_lora = named;
      changed = true;
    }
  }
  if (refs?.editions) {
    const guess = preStageEditionGuess(state.models?.[state.arch]?.model);
    if (guess && guess !== state.edition) {
      state.edition = guess;
      changed = true;
    }
  }
  return changed;
}

/** Ideogram's official preset table. The presets own steps *and* the schedule
 *  shape; the widget cfg feeds the dual-model guider. */
export const PRESTAGE_IDEOGRAM_QUALITIES = Object.keys(IDEOGRAM.capabilities.qualities);
export const PRESTAGE_IDEOGRAM_STEPS = Object.fromEntries(
  Object.entries(IDEOGRAM.capabilities.qualities).map(([name, preset]) => [name, preset.steps]));
export const PRESTAGE_IDEOGRAM_ROW = widgetDefaults(IDEOGRAM, ["cfg", "sampler_name"]);
const PRESTAGE_DEFAULT_QUALITY = widgetDefaults(IDEOGRAM, ["quality"]).quality;

export const PRESTAGE_DEFAULT_DENOISE = KREA.capabilities.init_image.default_denoise;
export const PRESTAGE_MIN_DENOISE = KREA.capabilities.init_image.min_denoise;

/** Which weight fields each architecture has — its manifest's slots, in
 *  popover order — and what the popover calls each one. */
export const PRESTAGE_FIELDS = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch, IMAGE_FAMILY[arch].weights.map((w) => w.id)]));
/** Which of each architecture's fields a device can be pinned for — the
 *  manifest's `device` flag, which `render_image.manifest_weight` derives from
 *  the field's loader exactly as the video families derive theirs from a slot.
 *  `deviceFields` for a still. */
export const PRESTAGE_DEVICE_FIELDS = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    IMAGE_FAMILY[arch].weights.filter((w) => w.device).map((w) => w.id)]));
export const PRESTAGE_FIELD_LABEL = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.flatMap((arch) =>
    IMAGE_FAMILY[arch].weights.map((w) => [w.id, w.title])));
export const PRESTAGE_FIELD_HINT = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    Object.fromEntries(IMAGE_FAMILY[arch].weights.map((w) => [w.id, w.help]))]));

/** Filename hints for `guessPreStageModels`, per arch per field. */
const PRESTAGE_HINTS = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    Object.fromEntries(IMAGE_FAMILY[arch].weights.map((w) => [w.id, w.hints]))]));
/** The manifest's exclusions per field — patterns, as `chat.guess_weights`
 *  reads them: a name that matches a hint and one of these is not the file. */
const PRESTAGE_AVOID = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    Object.fromEntries(IMAGE_FAMILY[arch].weights.map((w) => [w.id, w.avoid ?? []]))]));

/** The folder each arch's field browses, off its manifest — `render_image.FOLDERS`.
 *  Read rather than written out per field, so a field a family adds (Qwen
 *  Image 2.1's ControlNet branch, in model_patches) is a row that lists its
 *  own folder instead of one that throws. */
export const PRESTAGE_FIELD_FOLDER = Object.fromEntries(
  PRESTAGE_IMAGE_ARCHES.map((arch) => [arch,
    Object.fromEntries(IMAGE_FAMILY[arch].weights.map((w) => [w.id, w.folder]))]));

/** The files a pre-stage field can be pointed at, out of `catalogByFolder()`. */
export const preStageFieldFiles = (arch, field, byFolder) =>
  byFolder?.[PRESTAGE_FIELD_FOLDER[arch]?.[field]] ?? [];

export function emptyPreStage() {
  return {
    version: 1,
    arch: DEFAULT_STILL_ARCH,
    prompt: "",
    // The refiner's rewrite of `prompt`, in the shape a shot keeps one (see
    // `emptyState`). Read by `compile_image.with_refined`, which stands it in
    // for the sentence.
    refined: null,
    aspect: PRESTAGE_DEFAULT_ASPECT,
    short_edge: PRESTAGE_DEFAULT_EDGE,
    // {"filename", "denoise"} for img2img, or null.
    init: null,
    // [{handle, filename}] — the attached pictures, on the families that read
    // them; a cast member's pictures among them, by handle.
    refs: [],
    // Who is in the picture: the same cast a shot has, over the pictures
    // above. `compile_image.cast_into_still` writes them into the still.
    subjects: [],
    loras: [],
    // The turbo pill, per arch the way `models` is: it does not mean the same
    // thing on both sides, so one shared block would carry Krea's distilled
    // file onto Ideogram the moment the arch pill moved. Either way it keeps
    // the H3 contract — the sampler row is saved once per throw and put back
    // exactly on release — and `lora` is the entry in the ordinary stack the
    // switch owns, which is H3's arrangement too.
    turbo: emptyPreStageTurbo(),
    // Krea 2's last-picture dials, null for the edit LoRA's own default. See
    // `PRESTAGE_REF_EDIT`.
    ref_place: null,
    ref_boost: null,
    // Which entry in the stack reads the references: it decides the layout they
    // are sent in. Krea 2's field; null until a reference is attached and one is
    // picked or recognised.
    ref_lora: null,
    // The layout MOSS-Image's edit LoRA was trained in, null for the one its
    // filename or the family says. See `preStageRefFormat`.
    ref_format: null,
    // Edit the first attached picture in place — the canvas follows it — rather
    // than draw a new picture beside the attached ones on the aspect pill's
    // canvas. Only an edit family reads it; see `preStageEditsFirst`. Off by
    // default: a picture dropped on the node is a reference until asked.
    edit_first: false,
    // How hard a loaded ControlNet branch pulls toward the guide —
    // `guide.Guide`'s strength, written as the blob's `guide` block. The
    // attachment is the switch: a still has one drawing, put there on purpose.
    guide: { strength: PRESTAGE_GUIDE_STRENGTH },
    // Which Qwen-Image-Edit release the checkpoint is, which decides how many
    // pictures it reads — nothing in the file says, so it is declared here and
    // guessed from the filename. See `PRESTAGE_EDITIONS`.
    edition: PRESTAGE_DEFAULT_EDITION,
    // Ideogram's speed axis: which official preset shapes the schedule.
    quality: PRESTAGE_DEFAULT_QUALITY,
    // Put back what an edit in place did not change, on the family with a
    // snapback pass. On unless switched off.
    snapback: true,
    // The magic prompt, on a family whose render runs it itself; and its seed
    // where one is pinned, null for the one derived from the prose.
    magic: false,
    magic_seed: null,
    // The rows dialled for the arches this node is not on — `{arch: row}`,
    // the piece's `sampling_spare` on the still side. See `PreStageRow.setArch`.
    sampling_spare: {},
    // See the piece's: empty until a pill writes one, and an absent field falls
    // back to the widget it always used.
    sampling: {},
    models: emptyPreStageModels(),
    // The DLSS 5 refiner over the finished still, off until asked for.
    neural: emptyNeural(),
    // A hint for peer discovery, never authoritative — ids renumber on paste,
    // so the pre-stage pill re-derives the pairing by scan.
    peer: null,
  };
}

/** What Clear takes off a pre-stage: a prompt, an init and its references.
 *  The machine — arch, canvas, LoRAs, turbo, the checkpoints — stays, the line
 *  the piece's Clear draws. `ref_lora` names a LoRA in the stack, so it is
 *  machine and stays; with no references it reads nothing. */
const PRESTAGE_CLEARED_KEYS = ["prompt", "refined", "init", "refs", "subjects", "screens",
                               "aspect_source"];

export function preStageWritten(state) {
  return Boolean((state.prompt || "").trim() || state.refined || state.init || state.refs?.length
    || state.screens?.length);
}

/** Empty the pre-stage's writing in place — the body holds this object. A
 *  key a fresh pre-stage has none of (its screens) goes as a key. */
export function clearPreStage(state) {
  const blank = emptyPreStage();
  for (const key of PRESTAGE_CLEARED_KEYS) {
    if (key in blank) state[key] = blank[key];
    else delete state[key];
  }
}

export function emptyPreStageTurbo() {
  const empty = {};
  for (const [arch, turbo] of Object.entries(PRESTAGE_TURBO)) {
    empty[arch] = { on: false, quality: turbo.default_quality, saved: null, lora: null, merged: false };
  }
  return empty;
}

/** The pre-stage turbo block, validated per arch.
 *
 *  A blob written before the pill went per-arch has the flat shape, and is read
 *  as Krea 2's: it was the only arch with a turbo pill at all. The same reading
 *  the compiler does — see `compile_image.turbo_block`. */
export function parsePreStageTurbo(raw) {
  const out = emptyPreStageTurbo();
  const stored = raw && typeof raw === "object" ? raw : {};
  const blocks = typeof stored.on === "boolean" ? { krea2: stored } : stored;
  for (const [arch, empty] of Object.entries(out)) {
    const side = blocks[arch];
    if (!side || typeof side !== "object") continue;
    empty.on = side.on === true;
    if (Object.keys(PRESTAGE_TURBO[arch].steps).includes(side.quality)) empty.quality = side.quality;
    if (side.saved && typeof side.saved === "object") empty.saved = { ...side.saved };
    if (typeof side.lora === "string" && side.lora.trim()) empty.lora = side.lora.trim();
    // Said, not guessed: only an arch whose checkpoint can carry the
    // distillation (`merged` in its manifest) keeps the choice.
    else if (side.merged === true && PRESTAGE_TURBO[arch].merged) empty.merged = true;
    // A LoRA-only arch cannot be on without one: Ideogram ships no distilled
    // checkpoint, so an `on` with no file is a compile refusal waiting to
    // happen. Read as off, which is what it will render as either way.
    if (empty.on && !empty.lora && !empty.merged && !PRESTAGE_TURBO[arch].checkpoint) empty.on = false;
  }
  return out;
}

export function emptyPreStageModels() {
  const empty = { dtype: "default" };
  // Each side carries its own `devices` — `{field: "cuda:1"}`, through
  // ComfyUI-MultiGPU — for the reason its files are per side: a pin names a
  // field, and `model` on Krea 2 is not the file it is on Ideogram.
  for (const arch of PRESTAGE_IMAGE_ARCHES) empty[arch] = { devices: {} };
  return empty;
}

/** A side's device pins, as `parseModels` reads the video block's: only the
 *  fields that can be pinned, and not checked against this machine's device
 *  list, so a blob saved on a two-card box keeps its pin on a one-card one and
 *  the render names the missing pack (`models.loader_for`). Mirrors
 *  `models.pinned_devices`. */
export function parsePreStageDevices(raw, arch) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const field of PRESTAGE_DEVICE_FIELDS[arch] ?? []) {
    if (typeof raw[field] === "string" && raw[field].trim()) out[field] = raw[field].trim();
  }
  return out;
}

/** The rows this node dialled for the arches it is not on — `{arch: row}`.
 *  The piece's `parseSamplingSpare`, keyed by arch: `cfg` is spelled the same
 *  on Krea and Ideogram and means numbers an order apart, so a row carried
 *  across the arch pill is one model's guidance quietly in force on another's
 *  weights. `PreStageRow.setArch` sets it aside and hands it back instead. */
export function parsePreStageSamplingSpare(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const arch of PRESTAGE_ARCHES) {
    const row = parseSampling(raw[arch]);
    if (Object.keys(row).length) out[arch] = row;
  }
  return out;
}

/** `[arch, blob key]` of the family that took over an old video-branch still
 *  — the manifest's `legacy_still_block` — or null where none did. */
const LEGACY_STILL = PRESTAGE_ARCHES
  .map((arch) => [arch, stillFamily(arch).legacy_still_block])
  .find(([, key]) => key) ?? null;

/** A pre-stage blob from before MiniMax H3 Image -> one every family reads.
 *  Mirrors `h3image.still.migrate`, which is authoritative: the old branch's
 *  Creator-shaped request (`<block>.request`, the block named by the
 *  manifest) is lifted into the shared fields where the arch is still the
 *  family's — its sentence, its pictures, its
 *  LoRAs, its aspect, its screens — and the block is dropped either way. The
 *  clip length and the latent frame it decoded mean nothing to an image model
 *  and go with it. */
export function migratePreStage(data) {
  if (!LEGACY_STILL) return data;
  const [arch, key] = LEGACY_STILL;
  const block = data?.[key];
  const request = block && typeof block === "object" ? block.request : null;
  if (!request || typeof request !== "object" || Array.isArray(request)) return data;
  const out = { ...data };
  delete out[key];
  if (data.arch !== arch) return out;
  out.prompt = request.prompt || "";
  if (request.refined && typeof request.refined === "object") out.refined = request.refined;
  else delete out.refined;
  out.refs = (Array.isArray(request.assets) ? request.assets : [])
    .filter((asset) => asset && typeof asset === "object" && (asset.kind ?? "image") === "image"
      && asset.role !== "guide" && asset.filename)
    .map((asset) => {
      const ref = { filename: asset.filename };
      for (const key of ["handle", "crop", "mods"]) if (asset[key]) ref[key] = asset[key];
      return ref;
    });
  out.loras = Array.isArray(request.loras) ? [...request.loras] : [];
  if (request.aspect) out.aspect = request.aspect;
  if (request.screens) out.screens = request.screens;
  return out;
}

export function parsePreStage(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const state = { ...emptyPreStage(), ...migratePreStage(parsed) };
      if (!PRESTAGE_ARCHES.includes(state.arch)) state.arch = DEFAULT_STILL_ARCH;
      // Blank is empty — see `parseState`.
      if (typeof state.prompt !== "string" || !state.prompt.trim()) state.prompt = "";
      if (!state.refined || typeof state.refined !== "object") state.refined = null;
      if (!Array.isArray(state.refs)) state.refs = [];
      // Not truncated to the cap. The compile refuses a render carrying more
      // references than its weights read, and a blob quietly losing the fourth
      // one on the way in would put those two on different terms — and would
      // silently drop two pictures the moment the Qwen edition pill moved to
      // the release that reads one. The chips past the cap are drawn as
      // refused instead; see `renderRefChip`.
      state.refs = state.refs
        .filter((ref) => ref && typeof ref.filename === "string")
        // `guide` is the only role a picture can have beyond being one: it says
        // this slot holds a tracing the weights follow rather than a picture
        // they read. On a family that reads it natively it is Picture N like
        // any other; on one that loads a branch for it (Qwen Image 2.1) the
        // compile lifts it out of the pictures and hands it to the ControlNet.
        .map((ref) => (ref.role === "guide"
          ? { handle: ref.handle, filename: ref.filename, ...preStageFraming(ref), role: "guide",
              guide: typeof ref.guide === "string" ? ref.guide : null }
          // Every other slot is a reference picture — said so on the entry,
          // because the cast shelf reads a file's kind and role to know what
          // it may lend somebody, and the saved renditions it carries by
          // latent space (`mods`) are what the family reads it from.
          : { handle: ref.handle, filename: ref.filename, ...preStageFraming(ref), kind: "image", role: "reference",
              ...(ref.mods && typeof ref.mods === "object" && Object.keys(ref.mods).length
                ? { mods: { ...ref.mods } } : {}) }));
      if (!Array.isArray(state.loras)) state.loras = [];
      // The cast, on the same terms the piece's is read — the still family's
      // row is what a flat list from before the rows existed would mean here.
      state.subjects = parseSubjects(state.subjects, preStageFamilyId(state.arch));
      // UI-only, never serialized: the LoRA manager and `promptTriggers` walk
      // the video-state accessors (`checkpoint`, `references`), which want
      // these two fields to exist even though an image render has neither.
      state.assets = [];
      state.checkpoint = "auto";
      if (!state.init || typeof state.init !== "object" || !state.init.filename) state.init = null;
      if (state.init) {
        const denoise = Number(state.init.denoise);
        state.init.denoise = Number.isFinite(denoise)
          ? Math.min(1, Math.max(PRESTAGE_MIN_DENOISE, denoise)) : PRESTAGE_DEFAULT_DENOISE;
      }
      if (!PRESTAGE_IDEOGRAM_QUALITIES.includes(state.quality)) state.quality = PRESTAGE_DEFAULT_QUALITY;
      // The canvas slider is per arch: an edge outside this one's range
      // (a blob saved before the arch had a canvas of its own) lands on its
      // default rather than being clamped to an end of it.
      state.short_edge = preStageEdgeFor(state.arch, state.short_edge);
      // The sampler row, on the same terms as the piece's — absent in every
      // blob saved before it moved off the widgets. See `sampling.py`.
      //
      // Read through the default family's list, which is deliberate: this node
      // samples stills, and every one of its five widgets is named in that
      // list. A still architecture that wants a row of its own would ask for it
      // here, the way `parseTimeline` asks for the piece's family's.
      state.sampling = parseSampling(state.sampling);
      state.sampling_spare = parsePreStageSamplingSpare(state.sampling_spare);
      // `ref_method` was the layout pill core's Qwen-edit path needed; the
      // edit LoRAs have one layout, so a blob that carried it is read without.
      delete state.ref_method;
      const boost = Number(state.ref_boost);
      state.ref_boost = state.ref_boost != null && Number.isFinite(boost)
        && boost >= PRESTAGE_REF_EDIT.boost.min && boost <= PRESTAGE_REF_EDIT.boost.max
        ? boost : null;
      state.ref_place = PRESTAGE_REF_EDIT.placements.includes(state.ref_place)
        ? state.ref_place : null;
      state.ref_lora = typeof state.ref_lora === "string" && state.ref_lora.trim()
        ? state.ref_lora.trim() : null;
      state.ref_format = Object.values(PRESTAGE_REFS)
        .some((refs) => refs.methodField && refs.methods.includes(state.ref_format))
        ? state.ref_format : null;
      // The old `start_blank` field, the same switch upside down, is not read:
      // a blob that carried it wanted the default this now is.
      state.edit_first = state.edit_first === true;
      state.snapback = state.snapback !== false;
      state.magic = state.magic === true;
      state.magic_seed = Number.isInteger(state.magic_seed) && state.magic_seed >= 0
        ? state.magic_seed : null;
      if (typeof state.aspect_source !== "string") delete state.aspect_source;
      if (!PRESTAGE_EDITIONS.includes(state.edition)) {
        state.edition = PRESTAGE_DEFAULT_EDITION;
      }
      state.turbo = parsePreStageTurbo(state.turbo);
      state.neural = parseNeural(state.neural);
      state.screens = parseScreens(state.screens);
      if (!state.screens.length) delete state.screens;
      // The branch's strength, clamped as `guide.Guide.of` clamps it.
      const strength = Number(state.guide?.strength);
      state.guide = { strength: Number.isFinite(strength)
        ? Math.min(1, Math.max(0, strength)) : PRESTAGE_GUIDE_STRENGTH };
      const models = state.models && typeof state.models === "object" ? state.models : {};
      state.models = emptyPreStageModels();
      for (const arch of PRESTAGE_IMAGE_ARCHES) {
        const side = models[arch];
        if (!side || typeof side !== "object") continue;
        for (const field of PRESTAGE_FIELDS[arch]) {
          if (typeof side[field] === "string" && side[field].trim()) {
            state.models[arch][field] = side[field].trim();
          }
        }
        state.models[arch].devices = parsePreStageDevices(side.devices, arch);
      }
      if (MODEL_DTYPES.includes(models.dtype)) state.models.dtype = models.dtype;
      // Last, because both guesses read fields filled above — the LoRA stack
      // and the checkpoint this arch loads. A blob written before either field
      // existed comes in with the answer already worked out, rather than
      // wearing "no adapter" over a stack that plainly has one.
      syncPreStageGuesses(state);
      return state;
    }
  } catch {
    // Same reasoning as parseState: an unreadable blob leaves the node usable.
  }
  return emptyPreStage();
}

/** The picture editor must reopen on its source, and the compiler must see
 *  the same window the chip shows. Applies to init, references and guides. */
function preStageFraming(asset) {
  return {
    ...(asset.crop ? { crop: { ...asset.crop } } : {}),
    ...(Array.isArray(asset.panels) && asset.panels.length ? {
      panels: asset.panels.map((panel) => ({
        filename: panel.filename,
        ...(panel.cut ? { cut: true } : {}),
        ...(panel.points?.length ? { points: panel.points.map((p) => ({ ...p })) } : {}),
        ...(panel.crop ? { crop: { ...panel.crop } } : {}),
      })),
    } : {}),
  };
}

export function serializePreStage(state) {
  const models = {};
  for (const arch of PRESTAGE_IMAGE_ARCHES) {
    const side = {};
    for (const field of PRESTAGE_FIELDS[arch]) {
      if (state.models?.[arch]?.[field]) side[field] = state.models[arch][field];
    }
    const devices = parsePreStageDevices(state.models?.[arch]?.devices, arch);
    if (Object.keys(devices).length) side.devices = devices;
    if (Object.keys(side).length) models[arch] = side;
  }
  if (state.models?.dtype && state.models.dtype !== "default") models.dtype = state.models.dtype;
  return JSON.stringify({
    version: 1,
    arch: state.arch,
    prompt: state.prompt ?? "",
    ...serializeRefined(state.refined),
    aspect: state.aspect,
    ...(preStageAspectSource(state) ? { aspect_source: preStageAspectSource(state) } : {}),
    short_edge: state.short_edge,
    ...(state.init ? { init: { filename: state.init.filename, denoise: round2(state.init.denoise),
      ...preStageFraming(state.init) } } : {}),
    ...(state.refs.length ? { refs: state.refs.map((r) => ({
      handle: r.handle, filename: r.filename,
      ...preStageFraming(r),
      ...(r.role === "guide" ? { role: r.role } : {}),
      ...(r.guide ? { guide: r.guide } : {}),
      ...(r.mods && Object.keys(r.mods).length ? { mods: { ...r.mods } } : {}),
    })) } : {}),
    ...(state.subjects?.length ? { subjects: serializeSubjects(state.subjects) } : {}),
    loras: serializeLoras(state.loras),
    ...serializePreStageTurbo(state.turbo),
    ...serializeNeural(state.neural),
    ...(state.screens?.length ? { screens: serializeScreens(state.screens) } : {}),
    // "default" names a 20-step preset, not the family's current default.
    // Store the selection explicitly so a changed default cannot change it.
    quality: state.quality,
    ...(state.ref_lora ? { ref_lora: state.ref_lora } : {}),
    ...(state.ref_format ? { ref_format: state.ref_format } : {}),
    ...(state.ref_place ? { ref_place: state.ref_place } : {}),
    ...(state.ref_boost != null ? { ref_boost: state.ref_boost } : {}),
    // Only where the arch can do it now: Krea 2's switch stays set across an
    // adapter change, and the compile would honour it on Identity Edit.
    ...(state.edit_first && preStageEditable(state) ? { edit_first: true } : {}),
    // Written only off their defaults, so every other family's blob is the
    // bytes it was.
    ...(state.snapback === false ? { snapback: false } : {}),
    ...(state.magic === true ? { magic: true } : {}),
    ...(Number.isInteger(state.magic_seed) ? { magic_seed: state.magic_seed } : {}),
    ...(state.guide && state.guide.strength !== PRESTAGE_GUIDE_STRENGTH
      ? { guide: { strength: state.guide.strength } } : {}),
    ...(state.edition !== PRESTAGE_DEFAULT_EDITION ? { edition: state.edition } : {}),
    ...serializeSampling(state.sampling),
    ...(Object.keys(parsePreStageSamplingSpare(state.sampling_spare)).length
      ? { sampling_spare: parsePreStageSamplingSpare(state.sampling_spare) } : {}),
    ...(Object.keys(models).length ? { models } : {}),
    ...(state.peer != null ? { peer: state.peer } : {}),
  }, null, 2);
}

/** The turbo block, arches that have nothing to say left out — a pill never
 *  thrown writes nothing, exactly as the flat block did. */
function serializePreStageTurbo(turbo) {
  const out = {};
  for (const [arch, side] of Object.entries(turbo ?? {})) {
    if (!side?.on && !side?.saved) continue;
    out[arch] = {
      on: side.on, quality: side.quality,
      ...(side.lora ? { lora: side.lora } : {}),
      ...(side.merged ? { merged: true } : {}),
      ...(side.saved ? { saved: { ...side.saved } } : {}),
    };
  }
  return Object.keys(out).length ? { turbo: out } : {};
}

/** Fill empty weight fields from unambiguous filename matches — the same
 *  service `guessModels` does for the video nodes, for the same first-run. */
/**
 * Fill an image arch's empty weight fields from what this machine last picked
 * for that family, in place. -> whether it changed anything.
 *
 * `remembered` is `settings.weights`, keyed by family id — the same block the
 * chat room's first run writes and `adoptRemembered` reads for the video
 * families. The pre-stage guessed from the folder listing alone before this,
 * so a machine set up in the room opened its first pre-stage with the rows
 * the room had already answered sitting empty. Runs before the guess for the
 * reason `adoptRemembered` does: an answer somebody gave beats a filename read.
 */
export function adoptRememberedPreStage(models, remembered) {
  let changed = false;
  for (const arch of PRESTAGE_IMAGE_ARCHES) {
    const block = remembered?.[IMAGE_FAMILY[arch].id];
    if (!block || typeof block !== "object") continue;
    for (const field of PRESTAGE_FIELDS[arch]) {
      if (models[arch][field] || typeof block[field] !== "string" || !block[field].trim()) continue;
      models[arch][field] = block[field].trim();
      changed = true;
    }
  }
  return changed;
}

/** The family an arch's picks are remembered under — "minimax" is filed under
 *  MiniMax H3 Image's id, not its own. */
export const preStageFamilyId = (arch) => stillFamily(arch).id;

export function guessPreStageModels(models, byFolder) {
  let changed = false;
  for (const arch of PRESTAGE_IMAGE_ARCHES) {
    for (const field of PRESTAGE_FIELDS[arch]) {
      if (models[arch][field]) continue;
      const needles = PRESTAGE_HINTS[arch][field];
      const avoid = PRESTAGE_AVOID[arch][field];
      let matched = preStageFieldFiles(arch, field, byFolder).filter((name) =>
        needles.some((needle) => name.toLowerCase().includes(needle))
        && !avoid.some((pattern) => new RegExp(pattern, "i").test(name)));
      // RAW vs Turbo vs unconditional share stems; whichever says the more
      // specific word belongs to the more specific field.
      if (field === "model" && arch === "ideogram4") {
        matched = matched.filter((name) => !name.toLowerCase().includes("unconditional"));
      }
      if (matched.length !== 1) continue;
      models[arch][field] = matched[0];
      changed = true;
    }
  }
  return changed;
}

/** Which picture this render's canvas follows, or null.
 *
 *  The init image, and on an edit family the first reference when the render
 *  edits it in place: `Picture 1` is the thing being changed, so the compile
 *  promotes it to the init at denoise 1 and the aspect comes off it. Mirrored
 *  here so the aspect pill says "from image" for the same renders the compile
 *  resolves that way — see `compile_image.compile_prestage`. */
export function preStageSource(state) {
  return preStageSourceChip(state)?.filename ?? null;
}

/** The same picture as the entry it is attached as, so its framing comes with
 *  it: the one `aspect_source` names, none under a preset chosen over the
 *  pictures, and otherwise the one the render starts from. */
export function preStageSourceChip(state) {
  const source = preStageAspectSource(state);
  if (source === "pill") return null;
  if (source) return preStageAspectDonors(state).find((ref) => ref.handle === source);
  return preStageAutoSource(state);
}

/** The picture the canvas follows when nobody chose one, or null. */
export function preStageAutoSource(state) {
  if (state.init) return state.init;
  return preStageEditsFirst(state) ? preStagePlainRefs(state)[0] ?? null : null;
}

/** The attached pictures an aspect ratio can be taken from: all of them, a
 *  cast member's and a guide included. A saved reference is no picture. */
export const preStageAspectDonors = (state) =>
  (state.refs ?? []).filter((ref) => ref.handle && !isRefMod(ref));

/** The chosen aspect source as it stands: a handle, "pill", or undefined for
 *  the rule. A handle whose picture is gone, and a preset held over a picture
 *  that no longer sets anything, both read as the rule. So does any choice under
 *  a mask, which has to land where it was drawn on Picture 1. */
export function preStageAspectSource(state) {
  const source = state.aspect_source;
  if (!source || source === "auto") return undefined;
  if (preStageMasks(state) && preStageLiftedGuide(state)) return undefined;
  if (source === "pill") return preStageAutoSource(state) ? "pill" : undefined;
  return preStageAspectDonors(state).some((ref) => ref.handle === source) ? source : undefined;
}

/** Drop a choice that no longer means anything, in place. */
export function settlePreStageAspect(state) {
  const source = preStageAspectSource(state);
  if (source === undefined) delete state.aspect_source;
}

/** Is the picture edited in place also the one the canvas follows? The edit is
 *  drawn over its own pixels only then (`ideogram46.still.compile_still`). */
export function preStageDrawnInPlace(state) {
  return preStageEditsFirst(state)
    && preStageSource(state) === preStagePlainRefs(state)[0]?.filename;
}

/** The attached pictures no cast member is built out of, in slot order — the
 *  ones an edit family changes. A member's picture is put after them and
 *  never edited (`compile_image.cast_into_still`), so the first picture a
 *  render starts from is the first of these. */
export function preStagePlainRefs(state) {
  const claimed = new Set((state.subjects ?? []).flatMap((subject) => subjectFiles(subject)));
  return (state.refs ?? []).filter((ref) => !claimed.has(ref.handle));
}

/** A picture the edit loop may replace, never a cast source, guide or an
 *  already encoded latent. A reference's raw slot is not its ownership. */
export function preStageEditableRef(state) {
  return preStagePlainRefs(state).find((ref) => ref.role !== "guide" && !isRefMod(ref)) ?? null;
}

/** Does this render read a ControlNet guide as one of its pictures?
 *
 *  True only where the weights were post-trained to follow one — which is a
 *  property of the edition, not of the family. Everywhere else a guide belongs
 *  in the init slot, at a denoise, the way every guide did before the built-in
 *  ControlNet existed. See `families/qwenedit/still.NATIVE_CONTROL`. */
export function preStageReadsGuides(state) {
  const refs = PRESTAGE_REFS[state?.arch];
  if (!refs?.nativeControl?.length) return false;
  return !refs.controlEditions.length
    || refs.controlEditions.includes(state.edition);
}

/** Whether this pre-stage aims its still through a *loaded* ControlNet branch,
 *  as against reading a tracing natively out of a picture slot.
 *
 *  The two are not interchangeable and the difference is a file on disk.
 *  Qwen-Image-Edit 2509 and 2511 were post-trained to follow a tracing that
 *  simply arrives as `Picture 1`, so there is nothing to load. Qwen Image 2.1
 *  is the other kind: its Fun ControlNet is a file the guide loads
 *  (`capabilities.control`), there only on a core that can load it. Everywhere
 *  else a drawing has no reader at all and belongs in the init slot, the way
 *  every guide went before either of these existed — except on MiniMax H3
 *  Image, where it is a mask (`preStageMasks`). */
export function preStageLoadsBranch(state) {
  return PRESTAGE_REFS[state?.arch]?.control?.method === "branch";
}

/** Whether this pre-stage reads a guide as an inpaint mask: the bench's matte
 *  over Picture 1, white where the picture is repainted. MiniMax H3 Image's
 *  (`capabilities.control.method` "mask") — nothing to load and no strength,
 *  because the sampler's noise mask is the whole control. */
export function preStageMasks(state) {
  return PRESTAGE_REFS[state?.arch]?.control?.method === "mask";
}

/** The guide the compile lifts off the pictures, or null: a branch's drawing
 *  or a mask. Either way it never reaches the encoder, takes no `Picture N`
 *  and counts against no cap — `compile_image._take_guide`. */
export function preStageLiftedGuide(state) {
  if (!preStageLoadsBranch(state) && !preStageMasks(state)) return null;
  return (state.refs ?? []).find((ref) => ref.role === "guide") ?? null;
}

/** The attached pictures that are pictures to the render: every one, less a
 *  guide the compile lifts off them. */
export function preStageCountedRefs(state) {
  const refs = state?.refs ?? [];
  return preStageLiftedGuide(state) ? refs.filter((ref) => ref.role !== "guide") : refs;
}

/** The bench's tracing ids — `control.TRACINGS`, less "as_shot", which
 *  draws nothing. */
const BENCH_TRACINGS = ["edges", "lines", "blocks", "luma", "blur", "depth", "pose", "matte"];

/** Which tracing a bench file is, off its name, or null. `bench.stem` writes
 *  `<source>-<op>[-<span or mark>]` before the counter, so the op is the last
 *  dash-separated word that is one; a file the bench did not write says none. */
export function tracingOf(path) {
  const base = String(path ?? "").split("/").pop().replace(/\.[^.]+$/, "");
  const words = base.split(/[-_ ]/);
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (BENCH_TRACINGS.includes(words[i])) return words[i];
  }
  return null;
}

/** The guide a loaded branch reads on an image arch, or null. */
export function preStageBranchGuide(state) {
  if (!preStageLoadsBranch(state)) return null;
  return (state.refs ?? []).find((ref) => ref.role === "guide") ?? null;
}

/** Is this render editing its first picture in place?
 *
 *  Only ever true on a family that can, when asked (`edit_first`), with a
 *  picture cited plain to edit — a member's picture is never the one changed —
 *  and no init image, which would be the thing edited instead. Everywhere else
 *  the attached pictures are references beside a new picture on the aspect
 *  pill's canvas, which is what a render with no init already does. */
export function preStageEditsFirst(state) {
  // A mask is drawn over Picture 1, so with one on the still Picture 1 is the
  // picture edited whether or not the switch is — `h3image.still.compile_still`.
  const masked = preStageMasks(state) && preStageLiftedGuide(state);
  if (!preStageEditable(state) || !(state?.edit_first || masked) || state.init) return false;
  return preStagePlainRefs(state).length > 0;
}

/** The resolved image canvas, mirroring compile_image.resolve_canvas on the
 *  arch's own canvas block (`preStageCanvas`) — the shared /16 grid and 2048²
 *  cap on most, MiniMax H3 Image's /32 and 20 MP on that one — with the aspect
 *  taken from the source picture when the caller measured one
 *  (`preStageSource` is which picture that is), then refitted to the encoder
 *  on a family that asks (`PRESTAGE_ENCODER_FIT`). */
export function resolvedPreStage(state, initSize = null) {
  const canvas = preStageCanvas(state?.arch);
  const step16 = canvas.multiple;
  const maxPixels = canvas.max_pixels;
  let ratio = PRESTAGE_ASPECTS.find(([label]) => label === state.aspect)?.[1] ?? 16 / 9;
  let fromImage = false;
  if (initSize?.width && initSize?.height) {
    ratio = initSize.width / initSize.height;
    fromImage = true;
  }
  ratio = Math.min(canvas.max_ratio, Math.max(canvas.min_ratio, ratio));
  const edge = Math.max(canvas.min_short_edge, Math.min(canvas.max_short_edge, Math.round(state.short_edge)));

  let width, height;
  if (ratio >= 1) { width = edge * ratio; height = edge; }
  else { width = edge; height = edge / ratio; }
  if (width * height > maxPixels) {
    const scale = Math.sqrt(maxPixels / (width * height));
    width *= scale;
    height *= scale;
  }
  // The long side is capped too — 2048 is the shared models' per-axis
  // ceiling, and a 3:1 sheet at a big short edge would sail past it inside the
  // area cap.
  if (Math.max(width, height) > canvas.max_long_edge) {
    const scale = canvas.max_long_edge / Math.max(width, height);
    width *= scale;
    height *= scale;
  }
  const snap16 = (v) => Math.max(step16, Math.floor(v / step16 + 0.5) * step16);
  width = snap16(width);
  height = snap16(height);
  while (width * height > maxPixels && Math.max(width, height) > step16) {
    if (width >= height) width -= step16;
    else height -= step16;
  }
  // On a family that fits the canvas to its encoder, a canvas taken off a
  // picture is that encoder's resize of the picture at the canvas's own pixel
  // budget — mirroring qwen21.still.fit_canvas, the budget stepping down
  // until the resize fits the per-axis ceiling the encoder does not know.
  const step = PRESTAGE_ENCODER_FIT[state?.arch];
  if (step && fromImage) {
    let resolution = Math.round(Math.sqrt(width * height) / step) * step;
    for (;;) {
      const fitW = Math.max(step, Math.round(Math.sqrt(resolution * resolution * ratio) / step) * step);
      const fitH = Math.max(step, Math.round(Math.sqrt(resolution * resolution / ratio) / step) * step);
      if (Math.max(fitW, fitH) <= canvas.max_long_edge || resolution <= step) {
        width = fitW;
        height = fitH;
        break;
      }
      resolution -= step;
    }
  }
  // On a family that draws an edit at its picture's own size, floored to its
  // grid — `ideogram46.still.compile_still` — the slider does not reach it.
  const fit = PRESTAGE_EDIT_FIT[state?.arch];
  if (fit && fromImage && !state.init && preStageDrawnInPlace(state)) {
    [width, height] = editFitSize(fit, initSize.width, initSize.height);
  }
  return { width, height, ratio, fromImage };
}

/** Next free ref handle: img-1, img-2, ... — the same identity scheme the video
 *  assets use, so the tag hues carry over. */
export function nextPreStageHandle(state) {
  const taken = new Set(state.refs.map((r) => r.handle));
  for (let n = 1; ; n += 1) {
    const handle = `img-${n}`;
    if (!taken.has(handle)) return handle;
  }
}

/** Which of a fresh pre-stage's weight fields are still empty, for the pill's
 *  warning — clip, vae and whichever DiT the turbo pill selects. */
export function missingPreStageModels(state) {
  const side = state.models[state.arch] ?? {};
  // Per arch, and only the checkpoint route loads the Turbo file: with a LoRA
  // picked the DiT stays RAW (`krea2/still.py`).
  const turbo = state.turbo[state.arch];
  const dit = IMAGE_FAMILY[state.arch]?.capabilities.turbo?.checkpoint && turbo?.on && !turbo.lora
    ? "turbo_model" : "model";
  // The branch only where a guide will load it — `render_image.check`.
  const control = preStageBranchGuide(state) ? ["control"] : [];
  return [dit, "clip", "vae", ...control].filter((field) => !side[field]);
}

/** Which of the eight identity hues (--mmc-tag-0..7) a handle wears, everywhere
 *  it appears — asset bar, prompt chip, mention menu. Derived from the handle
 *  alone so it needs no stored state and survives reloads; handles are stable
 *  across deletions, so img-2 keeps its hue after img-1 is removed. The kind
 *  offset staggers img-1 / vid-1 / aud-1 onto different hues. */
const TAG_OFFSET = { img: 0, vid: 1, aud: 2 };
export function tagIndex(handle) {
  const match = /^([A-Za-z]+)-(\d+)$/.exec(handle || "");
  if (match) return (Number(match[2]) - 1 + (TAG_OFFSET[match[1]] ?? 0)) % 8;
  // A name rather than a file's handle, which is what a cast member wears:
  // `anna` counts nothing, so every one of them used to fall to hue 0 — the
  // shelf's "a cast of five reads as five colours" was one colour five times,
  // and a member's chip mid-prompt matched their card only by accident. Spread
  // over the same eight by the letters themselves: no counter to keep, and a
  // member keeps their colour across a reload and a rename back.
  return hue(String(handle ?? ""));
}

/** A string onto one of the eight hues. FNV-1a, for its spread on short inputs
 *  — `anna` and `anna_2` have to land apart, and a sum of char codes does not
 *  do that. `>>> 0` after each step keeps it in 32 unsigned bits, which is
 *  what makes the answer the same in every browser. */
function hue(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value = (value ^ text.charCodeAt(i)) >>> 0;
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value % 8;
}

/** Next free @handle for a kind: img-1, img-2, ... Stable across deletions.
 *
 *  `kind` may also be "plate", which is not a kind of file but the one thing a
 *  card can hold that is not one: a composite the picker made. It gets a prefix
 *  of its own so it cannot take a number a panel inside it wants — the panels
 *  are the `img-N`s, and the plate is what holds them. */
export function nextHandle(state, kind) {
  const prefix = kind === "plate" ? "plate" : PREFIX[kind];
  const taken = takenHandles(state);
  for (let n = 1; ; n += 1) {
    const handle = `${prefix}-${n}`;
    if (!taken.has(handle)) return handle;
  }
}

// ---- loras ------------------------------------------------------------------

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/**
 * The checkpoints an entry claims. Missing or nonsense means every one of them.
 *
 * Empty on a family that routes between none: a LoRA there claims nothing
 * because there is nothing to claim between, and every reader below treats an
 * empty claim on such a family as "applies to the one set of weights". Which is
 * why the family has to be passed — the old reading, "unrecognised means both",
 * is H3's answer to a question LTX 2.5 does not ask, and it is what put an H3
 * distill on an LTX transformer.
 */
export function loraModes(entry, family = DEFAULT_VIDEO_FAMILY) {
  const all = checkpointsOf(family);
  if (!all.length) return [];
  const claimed = (entry.modes || []).filter((m) => all.includes(m));
  return claimed.length ? claimed : [...all];
}

/** Whether an entry claims everything there is to claim — which is vacuously
 *  true on a family with nothing, and is what keeps `modes` out of its blobs. */
export const claimsBoth = (entry, family = DEFAULT_VIDEO_FAMILY) =>
  loraModes(entry, family).length === checkpointsOf(family).length;

/** The checkpoint the mode implies, before any pin. Null on a family that
 *  routes between none: "which of them" has no answer where there is one. */
export const derivedCheckpoint = (state, family = DEFAULT_VIDEO_FAMILY) => {
  if (!routing(family)) return null;
  const routed = routesOf(family);
  return hasReferences(state) ? routed.reference : routed.plain;
};

/** Which checkpoint this state routes to, and so which LoRAs will apply.
 *  Mirrors `compile._resolve_checkpoint`, null included. */
export function checkpoint(state, family = DEFAULT_VIDEO_FAMILY) {
  if (!routing(family)) return null;
  const pin = state.checkpoint;
  return !pin || pin === "auto" ? derivedCheckpoint(state, family) : pin;
}

/** The same answer as a list, which is the shape `requiredModels` and the LoRA
 *  chips' `targets` want: one checkpoint, or none at all. */
export const checkpointsFor = (state, family = DEFAULT_VIDEO_FAMILY) => {
  const routed = checkpoint(state, family);
  return routed ? [routed] : [];
};

/** Whether the routing is the user's choice rather than the mode's. */
export const checkpointPinned = (state, family = DEFAULT_VIDEO_FAMILY) =>
  canPinCheckpoint(state, family) && state.checkpoint !== "auto";

/** A pin only means anything where there is a choice to make. References are
 *  encoded *for* Ref2VA — no other weights can read the blocks — so the
 *  reference modes have none, and neither has a family with one transformer. */
export const canPinCheckpoint = (state, family = DEFAULT_VIDEO_FAMILY) =>
  routing(family) && derivedCheckpoint(state, family) === routesOf(family).plain;

/** Drop a pin the mode has moved out from under. Attaching a reference turns a
 *  frame generation into a reference one, and compile.py rejects an fl2va pin on
 *  that outright; clearing it here keeps the blob queueable. */
export function normalizeCheckpoint(state, family = DEFAULT_VIDEO_FAMILY) {
  if (!canPinCheckpoint(state, family)) state.checkpoint = "auto";
}

/** The refiner's prose for a state, or "" when there is none in play. Mirrors
 *  `compile.refined_body` — same field, same meaning for `enabled`. */
export function refinedBody(state) {
  const refined = state?.refined;
  if (!refined || refined.enabled === false) return "";
  return (refined.body || "").trim();
}

export const findLora = (state, name) => state.loras.find((l) => l.name === name) || null;

/** Applied to the routed checkpoint on the next queue, in patch order. With
 *  nothing to route between, every enabled entry is applied — there is one set
 *  of weights and they are what a LoRA on this piece patches. Mirrors
 *  `compile.active_loras`. */
export function activeLoras(state, family = DEFAULT_VIDEO_FAMILY) {
  const target = checkpoint(state, family);
  // What the cast this state cites wears, under the state's own — the order
  // `compile.cast_loras` merges them in, so a shot naming the same file wins.
  return mergeLoras(castLoras(state, family), state.loras).filter((entry) =>
    entry.enabled !== false && round2(entry.strength) !== 0
    && (!target || loraModes(entry, family).includes(target)));
}

/** `triggers` seeds from the sidecar's trained words, which is the only moment
 *  the sidecar is consulted — from here on the entry owns its own list, so
 *  dropping a word or adding one of your own are the same edit. */
/** `strength` is the weight a sidecar recorded — A1111's "preferred weight",
 *  Lora Manager's usage tip — which is the number whoever wrote it settled on
 *  after using the file. Absent, out of range or not a number all mean nobody
 *  recorded one, and the slider starts at `turboStrength` — 1.00 for anything
 *  that is not a distill, and the number that distill's author published for the
 *  ones that are, so engaging one from the manager lands where the switch would
 *  have put it. */
export function addLora(state, name, triggers = [], strength = null,
                        family = DEFAULT_VIDEO_FAMILY) {
  if (findLora(state, name)) return null;
  const entry = newLora(name, triggers, strength, family);
  state.loras.push(entry);
  return entry;
}

/** One entry, as the file and its sidecar describe it. */
function newLora(name, triggers, strength, family = DEFAULT_VIDEO_FAMILY) {
  // A file with no sidecar arrives as `strength: null`, and `Number(null)` is 0
  // — a weight, and a legal one, so it has to be ruled out before the cast.
  const preferred = typeof strength === "number" ? strength : NaN;
  return {
    name,
    // The window is a sanity check on what a sidecar claims, not a cap on what
    // a LoRA may be run at: slider LoRAs are trained as a signed axis and are
    // meant to be driven to ten or more, and clipping their author's own
    // suggested weight to 2 was the manager quietly disagreeing with the file.
    strength: Number.isFinite(preferred) && preferred >= -MAX_STRENGTH && preferred <= MAX_STRENGTH
      ? preferred : turboStrength(name),
    enabled: true,
    // The family's routed slots — none, on a family that ships one
    // transformer, where a claim would name a checkpoint nothing routes to.
    modes: [...checkpointsOf(family)], triggers: [...triggers],
  };
}

/**
 * The words compile.py will put in front of the prompt. Mirrors
 * `compile.collect_triggers` — same walk, same case-insensitive dedup — for the
 * same reason canvas.js mirrors canvas.py: the node has to show the composed
 * prompt before anything is queued. compile.py stays authoritative.
 */
export function promptTriggers(state, family = DEFAULT_VIDEO_FAMILY) {
  const out = [];
  const seen = new Set();
  for (const entry of activeLoras(state, family)) {
    for (const raw of entry.triggers || []) {
      const word = String(raw).trim();
      if (!word || seen.has(word.toLowerCase())) continue;
      seen.add(word.toLowerCase());
      out.push(word);
    }
  }
  return out;
}

/**
 * The checkpoints a timeline's segments actually route to, in a fixed order.
 *
 * A global LoRA is patched onto every segment, and the segments need not agree:
 * a reference shot runs on Ref2VA and a text one on FL2VA in the same piece. So
 * "will this LoRA do anything" is a question about a set rather than about one
 * checkpoint, which is what the manager is handed instead of `checkpoint()`.
 *
 * Empty on a family that routes between none — and that empty list is the
 * answer every caller wants: no checkpoint is required of the weights popover,
 * no LoRA is idle for claiming the wrong one, and nothing is asked of a
 * `models` block that has no such slot in it.
 */
export function timelineCheckpoints(timeline) {
  const family = pieceFamily(timeline);
  const routed = new Set(passes(timeline)
    .map((pass) => passCheckpoint(pass.segments, family)));
  return checkpointsOf(family).filter((name) => routed.has(name));
}

/** The one checkpoint a pass runs on. Its shots are merged into a single
 *  request, so a reference in any of them makes the whole pass Ref2VA. */
export function passCheckpoint(segments, family = DEFAULT_VIDEO_FAMILY) {
  // Supplied footage is played rather than sampled, so it routes to no
  // checkpoint at all — and a clip is never merged, so a pass holding one
  // holds nothing else. Answered before `checkpoint()`, which would ask a clip
  // card for the references it has no place to keep.
  if (segments.some(isClip)) return null;
  if (!routing(family)) return null;
  if (segments.length === 1) return checkpoint(segments[0], family);
  const routed = routesOf(family);
  if (segments.some(hasReferences)) return routed.reference;
  const pin = segments.map((s) => s.checkpoint).find((c) => c && c !== "auto");
  return pin || routed.plain;
}

/** What a family calls a payload shape, back to the shape itself — the modes
 *  table read the other way. */
export const modeShape = (piece, named) =>
  Object.entries(modesOf(pieceFamily(piece))).find(([, label]) => label === named)?.[0] ?? null;

/**
 * A payload shape in plain words, for a readout that has no checkpoint to name.
 *
 * The families' own mode labels are their trainings' vocabulary — H3's
 * `FL2VA`, Lightricks' `FL2V` — and on H3 they earn their place, because the
 * badge that shows one is naming which of two checkpoint files the generation
 * routes to and the file is called that. On a family with one transformer
 * there is no second set of weights and nothing to route: the badge is a
 * readout of what this generation *is*, and "FL2V" is a codename for
 * "start → end" that a person has to already know to read.
 *
 * Keyed by the shape rather than by the label, so it is the same six words for
 * every family that ever declares one — the shapes are `grammar.py`'s
 * vocabulary and the labels are each family's.
 */
export const MODE_SHAPE_LABEL = {
  opens_closes: "start → end",
  opens: "from start frame",
  closes: "to end frame",
  text: "from text",
  reference: "from references",
};

/**
 * The mode a pass's merged request will compile to.
 *
 * `mode()` answers it for one segment, and a pass of one is exactly that. Past
 * one the shots are a single generation, so the question is asked of all of
 * them at once — a reference anywhere makes it REF2VA, and the keyframes are
 * the first shot's start and the last shot's end.
 */
export function passMode(segments, piece) {
  if (segments.length === 1) return mode(segments[0], piece);
  const modes = modesOf(pieceFamily(piece));
  if (modes.reference && segments.some(hasReferences)) return modes.reference;
  const head = segments[0] ?? { assets: [] };
  const first = frameAsset(head, "first_frame");
  const last = frameAsset(segments[segments.length - 1] ?? { assets: [] }, "last_frame");
  // The pass's own start frame is the seam's, when it has one — the same rule a
  // lone continuing segment follows, asked of the shot the seam lands on.
  if (continues(head)) return last ? modes.opens_closes : modes.opens;
  if (first && last) return modes.opens_closes;
  if (first) return modes.opens;
  if (last) return modes.closes;
  return modes.text;
}

/**
 * Why this pass could not be generated as one, or null.
 *
 * Mirrors `compile.group_payload`'s refusals so a run merged into one pass says
 * what is wrong with it while the shots are still in front of you, rather than
 * at queue time. compile.py stays authoritative — this only has to catch the
 * structural ones, which are the ones a strip of separate segments routinely
 * has, because separate segments are allowed all of them.
 *
 * Nothing to say about a pass of one: everything below is about shots sharing a
 * generation, and a lone segment shares its with nobody.
 */
/**
 * What is wrong with the strip as a whole, or null — the refusals a queue would
 * meet, said while the cards are still in front of you.
 *
 * Only one so far, and it is the one a piece shot a pass at a time can walk
 * into by clicking: holding the last card that was still in the render leaves
 * nothing for the queue to generate. Said rather than prevented, the way this
 * pack says the others — the strip is still saveable, and putting one card back
 * makes it right again.
 */
export function stripProblem(timeline) {
  if (!timeline.segments.length) return null;
  // A strip where every card plays a take is not a problem — it is the last
  // step of shooting a piece a pass at a time, and what it queues is the piece
  // written out of the film it already has, at no sampling cost at all. What
  // there is nothing to do about is a strip with no film and no generation.
  if (!passes(timeline).some((pass) => passShot(pass) || isKept(pass.segments[0])
                                       || isClip(pass.segments[0]))) {
    return t("Every card is held with nothing to play, so the next render has "
           + "nothing to make. Put one back in the render to shoot it.");
  }
  return seamProblem(timeline);
}

/**
 * A card that continues from film this render will not have. Mirrors
 * `compile._rebase_seam`.
 *
 * A held card with no take is not in the render at all, so the card behind it
 * moves up and inherits from whoever now sits in front of it. That is the one
 * way shooting out of order goes wrong, and it goes wrong quietly: the shot
 * comes back looking fine and is wrong only once the piece is assembled. The
 * queue refuses it, and this is that refusal said while the cards are still in
 * front of you.
 *
 * Which is also the rule for shooting out of order, stated: a card behind a cut
 * shoots whenever you like, and a card behind a seam waits for the one it
 * continues from. Nothing here objects to shooting card 6 before card 4 — only
 * to card 6 claiming to continue from a card that has not been shot.
 */
export function seamProblem(timeline) {
  const runs = passes(timeline);
  // Every card whose frames this render actually has: generated now, spliced
  // from a take, or supplied footage. A whole pass at a time, because a seam
  // reaching into a merged run lands on the pass that produces its frames.
  const here = new Set();
  for (const pass of runs) {
    const head = pass.segments[0];
    if (isHeld(head) && !isKept(head)) continue;
    pass.segments.forEach((_, index) => here.add(pass.start + index));
  }
  for (const pass of runs) {
    const head = pass.segments[0];
    // Nothing in front of the first card, nothing conditioned on a clip, and
    // nothing to say about a card that is not being generated.
    if (!pass.start || isClip(head) || isHeld(head)) continue;
    if (!head.continue && !head.continue_audio) continue;
    const source = continueSource(head, pass.start);
    if (here.has(source - 1)) continue;
    return t("Segment {card} continues from segment {source}, which is not in "
           + "this render — it is locked with nothing to play. Shoot segment "
           + "{source} first, or turn off the seam in front of segment {card} "
           + "to start it on nothing.",
             { card: pass.start + 1, source });
  }
  return null;
}

export function passProblem(timeline, pass) {
  const shots = pass.segments;
  if (shots.length < 2) return null;
  const globalPrompt = (timeline.prompt || "").trim();
  const number = (index) => pass.start + index + 1;

  for (const [index, shot] of shots.entries()) {
    // A refined shot has prose whatever its prompt box holds — the rewrite
    // replaces it at compile time — so an empty box is only empty if nothing
    // was written for it at all.
    const text = (refinedBody(shot) || shot.prompt || "").trim();
    // The global prompt opens the first shot of every pass, so it is that
    // shot's text when the box under it is empty.
    if (!text && !(index === 0 && globalPrompt)) {
      return t("Shot {shot} has no prompt. The shots of a pass are one description "
             + "with cuts in it, so an empty one leaves a cut with nothing on the far side.",
             { shot: number(index) });
    }
    if (frameAsset(shot, "first_frame") && index !== 0) {
      return t("Shot {shot} has a start frame, but this pass opens on shot {first}.",
               { shot: number(index), first: number(0) });
    }
    if (frameAsset(shot, "last_frame") && index !== shots.length - 1) {
      return t("Shot {shot} has an end frame, but this pass ends on shot {last}.",
               { shot: number(index), last: number(shots.length - 1) });
    }
  }

  for (const [key, what] of [["checkpoint", "the checkpoint"], ["soundscape", "the soundscape"],
                             ["music", "the music"]]) {
    const seen = new Set(shots
      .map((shot) => (key === "checkpoint" ? shot.checkpoint : (shot[key] || "").trim()))
      .filter((value) => value && value !== "auto"));
    if (key !== "checkpoint" && (timeline[key] || "").trim()) seen.add((timeline[key] || "").trim());
    if (seen.size > 1) return t("The shots disagree about {what}. One pass has only one.", { what: t(what) });
  }
  return null;
}

/** The global LoRAs that will be patched onto at least one segment. On a
 *  family that routes between nothing, every enabled entry is one — the same
 *  reading `activeLoras` gives. */
export function activeGlobalLoras(timeline) {
  const family = pieceFamily(timeline);
  const targets = timelineCheckpoints(timeline);
  return (timeline.loras ?? []).filter((entry) =>
    entry.enabled !== false && round2(entry.strength) !== 0
    && (!routing(family)
        || loraModes(entry, family).some((mode) => targets.includes(mode))));
}

export function removeLora(state, name) {
  state.loras = state.loras.filter((entry) => entry.name !== name);
}

/**
 * Out of the run without leaving the stack: the chip's mute.
 *
 * `enabled: false` is read everywhere a LoRA is counted — `activeLoras`,
 * `activeGlobalLoras`, the trigger prefix, `compile.merge_loras` — and it is
 * the answer to the only question the ✕ used to be asked: is this file the
 * reason the last render looked like that. Removing it to find out costs the
 * strength you dialled in, the checkpoint you pinned it to and the trigger
 * words you edited; muting it costs nothing and is the same click again to
 * undo. Turbo counts it as switching off, which is what it is — see `turbo.js`.
 */
export function toggleLora(state, name) {
  const entry = findLora(state, name);
  if (entry) entry.enabled = entry.enabled === false;
  return entry;
}

/**
 * Swap the file under one entry, keeping its slot.
 *
 * The slot is what you set up — where it sits in the patch order, which
 * checkpoint it claims, whether it is muted — and the file is what you are
 * trying out, so a swap changes the file and what travels with the file: the
 * new sidecar's trigger words and the weight its author settled on, exactly
 * what adding it fresh would have given you. Strengths do not carry across
 * files: 0.6 on a character LoRA and 0.6 on a distill are not the same number.
 *
 * Swapping to a file already in the stack is not a swap but a removal — the
 * same LoRA cannot be patched twice — so the old slot goes and the entry that
 * was already there is left exactly as it stands.
 */
export function replaceLora(state, name, next, triggers = [], strength = null,
                            family = DEFAULT_VIDEO_FAMILY) {
  const at = state.loras.findIndex((entry) => entry.name === name);
  if (at < 0 || next === name) return null;
  const was = state.loras[at];
  const already = findLora(state, next);
  if (already) {
    state.loras.splice(at, 1);
    return already;
  }
  state.loras[at] = {
    ...newLora(next, triggers, strength, family),
    modes: [...loraModes(was, family)],
    ...(was.enabled === false ? { enabled: false } : {}),
  };
  return state.loras[at];
}

// ---- assets -----------------------------------------------------------------

/** Every @handle in a text, in order of first appearance. Mirrors
 *  compile.HANDLE_RE — the one shape a handle may take. */
export const HANDLE_RE = /@([A-Za-z]+-\d+)/g;

/** The handles the given texts cite, as a Set. */
function citedHandles(texts) {
  const found = new Set();
  for (const text of texts) {
    for (const match of String(text ?? "").matchAll(HANDLE_RE)) found.add(match[1]);
  }
  return found;
}

/** The texts of `state` that compile will substitute, global joins included:
 *  the global prompt rides in front of every segment, and the global audio
 *  fields are inherited by a segment that writes none of its own. `own: true`
 *  drops the global parts — for telling a segment's own citation from one the
 *  global prompt put there. */
function poolTexts(state, { own = false } = {}) {
  const global_ = (own ? null : state.globalTexts) ?? {};
  const texts = [state.prompt ?? "", global_.prompt ?? "",
                 state.soundscape || global_.soundscape || "",
                 state.music || global_.music || ""];
  if (state.refined && state.refined.enabled !== false) {
    texts.push(state.refined.body ?? "");
    for (const text of Object.values(state.refined.sections ?? {})) texts.push(text ?? "");
  }
  return texts;
}

// ---- the cast ---------------------------------------------------------------
//
// Subjects are the piece's, like the pool, and cited the same way. What differs
// is how a citation is recognised: a file's handle is known by its shape, a
// subject's only by having been declared, so `@anna` means nothing in a piece
// where nobody cast Anna and no prose is reinterpreted by the feature existing.
// Mirrors `subjects.py`.

/** What of the files behind a subject is the reference. Mirrors
 *  `subjects.TAKES` — the four an image takes, without the whole-video
 *  relationships, which have no subject in them. */
export const SUBJECT_TAKES = ["person", "object", "scene", "style"];

/**
 * The baseline attributes each `takes` is made of.
 *
 * Casting somebody seeds one feature row per entry, so what the reference
 * carries is a list on the card — four rows for a person — rather than a
 * sentence buried in the compiler. That is what makes "keep everything except
 * their build" a thing you can do: drop the row.
 *
 * It also closes the trap the single sentence had. `retention_analysis` used to
 * name the features somebody typed *or*, where they typed none, the general
 * claim the `takes` word makes — so adding one feature silently narrowed
 * "their face, hair, build and clothing are retained" to "a red leather jacket
 * is retained", and a swap moved the jacket and left the replaced person's build
 * and hair where they were.
 *
 * Mirrors `subjects.ATTRIBUTES`; `tests/test_cast_mirror.py` holds the two
 * copies to the same list.
 */
export const SUBJECT_ATTRIBUTES = {
  person: ["face", "hair", "build", "clothing"],
  object: ["form", "colour", "markings"],
  scene: ["environment", "surfaces", "light"],
  style: ["medium", "palette", "light", "rendering"],
};

/** The seeded rows for `takes`, as the blob stores them. */
export function seedFeatures(takes) {
  return (SUBJECT_ATTRIBUTES[takes] ?? SUBJECT_ATTRIBUTES.person)
    .map((attr) => ({ attr, is: "", instead: "" }));
}

/**
 * A subject with its baseline rows in front, and `seeded` set to say so.
 *
 * The flag is what tells "nobody has itemised this one" from "every row was
 * dropped" — two states with the same empty list and opposite meanings. Without
 * it the compiler hands an emptied card the whole baseline back, which is the
 * one thing dropping the last row must not do.
 *
 * Run on the way in as well as on the way out, so a piece written before the
 * rows existed gets them. What that piece compiles to does not change: the
 * untouched rows compose the same sentence its `takes` word always claimed. What
 * changes is that a feature somebody typed into it now *joins* that sentence
 * instead of replacing it — which is the bug, and the reason this is a repair
 * on load rather than a shape only new cards get.
 */
export function seedSubject(subject) {
  if (subject.seeded) return subject;
  subject.features = [...seedFeatures(subject.takes ?? "person"),
                      ...subjectFeatures(subject)];
  subject.seeded = true;
  return subject;
}

/** The reference guide's fixed relationship markers. Mirrors
 *  `subjects.MARKERS`; they are English output values in every language. */
export const SUBJECT_MARKERS = ["fully_preserved", "partially_preserved",
                                "attribute_transfer", "weak_reference"];

/** A subject's name: letters, digits and underscores, starting with a letter.
 *  No hyphen, which is exactly what tells it from a file's handle. Mirrors
 *  `subjects.HANDLE_RE`. */
export const SUBJECT_HANDLE_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

/** Every file handle a subject claims, in citation order. Mirrors
 *  `subjects.Subject.files` — the clip somebody is replaced *in* is not among
 *  them, because its own content is kept and it keeps its own definition. */
/** The clips a subject stands in for somebody in, always as a list.
 *
 *  One person can occupy the same role in several clips — a medium shot and a
 *  close-up of one scene is the ordinary case — and while this held a single
 *  handle the second clip could only be attached and left undefined. Blobs
 *  written before that carry a bare string, which is read as the one-element
 *  list it always meant; `subjects.parse` does the same on the other side. */
export function replacesOf(subject) {
  const raw = subject?.replaces;
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean);
}

/** The clips and stills a subject's movement comes from, always as a list.
 *  Went from one to many the way `replaces` did, and for the same reason: one
 *  person has several actions — the swing on a clip, the smoking gesture on a
 *  sheet — and a single slot meant hanging the second evicted the first (#72).
 *  A bare string is a blob written before, read as the list it meant. */
export function motionOf(subject) {
  const raw = subject?.motion;
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean);
}

/**
 * What the reference shows about a subject, one phrase per feature.
 *
 * The unit both of the guide's subject sections are made of: section 6's worked
 * example defines "<Subject 3> ... with long blonde hair and a light-pink
 * button-down shirt" and then names those same features again in
 * `retention_analysis`. `instead` is what the target video gives them in place
 * of one, which is section 4.1's `partially_preserved` exactly — "some defined
 * characteristics are changed".
 *
 * A bare string is read as a feature with nothing to say about it, and a row
 * with no text at all is dropped: the editor writes an empty row the moment
 * somebody presses "add a feature". Mirrors `subjects._parse_features`.
 *
 * A seeded row (`attr`, see `SUBJECT_ATTRIBUTES`) survives with nothing typed
 * into it, because the attribute's own name is what it says: an untouched
 * `{ attr: "hair" }` is "hair" in the retention line. Only a row with neither
 * half is the empty one "add a feature" just wrote.
 */
export function subjectFeatures(subject) {
  return (subject?.features ?? [])
    .map((item) => (typeof item === "string"
      ? { is: item.trim(), instead: "" }
      : {
        is: String(item?.is ?? "").trim(),
        instead: String(item?.instead ?? "").trim(),
        ...(item?.attr ? { attr: String(item.attr).trim() } : {}),
        // Written by the card's Refine and not typed over since: shown as a
        // guess, and written afresh by the next press. See `landLooks`.
        ...(item?.guessed === true ? { guessed: true } : {}),
      }))
    .filter((feature) => feature.is || feature.attr);
}

/**
 * Put phrases about how a member looks onto their rows -> how many landed.
 *
 * The one way words from a model reach the rows, whether the card's Refine
 * wrote them (`creator/castdescribe.py`) or Stagehand did (`add_cast`,
 * `change_cast`). A phrase that opens with one of the member's attributes and
 * a colon — "hair: thinning white hair combed back" — fills that row; any
 * other phrase is a row of its own. A row somebody typed into is never
 * written over: a phrase for it is passed by, and one already there in other
 * words is not added twice.
 *
 * `guessed` marks what lands as Refine's, and first takes back what Refine
 * wrote last time and nobody has touched, so a second press is a second
 * attempt rather than a second layer. `replace` is Stagehand's whole list:
 * every row's words go, the attribute rows stay to be filled, and what the
 * target gives them instead stays with its row.
 */
export function landLooks(subject, looks, { guessed = false, replace = false } = {}) {
  seedSubject(subject);
  const attrs = SUBJECT_ATTRIBUTES[subject.takes ?? "person"] ?? SUBJECT_ATTRIBUTES.person;
  let rows = subjectFeatures(subject).map((row) => ({ ...row }));
  if (replace) {
    rows = rows.filter((row) => row.attr).map(({ attr, instead }) => ({ attr, is: "", instead }));
  } else if (guessed) {
    rows = rows.filter((row) => row.attr || !row.guessed)
      .map(({ guessed: was, ...row }) => (was ? { ...row, is: "" } : row));
  }
  const known = new Set(rows.map((row) => row.is.toLowerCase()).filter(Boolean));
  let landed = 0;
  for (const raw of looks ?? []) {
    let phrase = String(raw ?? "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
    const head = /^([A-Za-z][A-Za-z ]{0,20}):\s*(.+)$/.exec(phrase);
    const attr = head && attrs.includes(head[1].trim().toLowerCase()) ? head[1].trim().toLowerCase() : null;
    if (attr) phrase = head[2].trim();
    if (!phrase || known.has(phrase.toLowerCase())) continue;
    const row = attr && rows.find((item) => item.attr === attr);
    if (row && row.is) continue;
    const mark = guessed ? { guessed: true } : {};
    if (row) Object.assign(row, { is: phrase }, mark);
    else rows.push({ is: phrase, instead: "", ...mark });
    known.add(phrase.toLowerCase());
    landed += 1;
  }
  subject.features = rows;
  subject.seeded = true;
  return landed;
}

/** What a member looks like in words, as Stagehand reads it back: the rows
 *  with something in them. Mirrors the phrases `subjects.appearance` joins. */
export function looksOf(subject) {
  return subjectFeatures(subject).filter((row) => row.is || row.instead)
    .map((row) => (row.attr ? `${row.attr}: ` : "") + (row.instead || row.is));
}

/**
 * The relationship marker a subject carries, derived. Mirrors
 * `subjects.Subject.relationship`.
 *
 * Derived from facts the user stated rather than picked off a list they could
 * contradict — which is what the picker was, and it wrote `partially_preserved`
 * over a sentence that said everything was retained. A feature the target video
 * gives them instead is `partially_preserved`; the rest is preserved whole —
 * including a subject who stands in for somebody, whose appearance appears
 * entire. (`attribute_transfer` here was the face-swap bug: its gloss keeps the
 * *target* subject identifiable, so the model kept the person and moved the
 * face. The swap is scoped on the clip's own retention line instead.)
 *
 * `relationship` on the blob still wins. It is the only way to reach
 * `weak_reference`, which nothing here can infer: "only broad similarity in
 * style, category, composition, or atmosphere" is a judgement about the render.
 */
export function subjectMarker(subject) {
  if (SUBJECT_MARKERS.includes(subject?.relationship)) return subject.relationship;
  if (subjectFeatures(subject).some((feature) => feature.instead)) return "partially_preserved";
  return "fully_preserved";
}

/**
 * What each file lends a subject, in the user's words, by handle. "her face,
 * front-lit" on one picture and "the golf swing" on the clip: the words that
 * tell three pictures and a clip apart in the definition the compiler writes
 * ("whose appearance comes from <Picture 1> (her face, front-lit)"). Blank
 * entries are dropped, and so are entries on files the subject no longer
 * claims. Mirrors `subjects._parse_notes`.
 */
export function subjectNotes(subject) {
  const raw = subject?.notes;
  if (!raw || typeof raw !== "object") return {};
  const claimed = new Set(subjectFiles(subject));
  return Object.fromEntries(Object.entries(raw)
    .map(([handle, text]) => [String(handle).trim(), String(text ?? "").trim()])
    .filter(([handle, text]) => handle && text && claimed.has(handle)));
}

export function subjectFiles(subject) {
  const out = [...(subject.from ?? [])];
  for (const extra of [...motionOf(subject), subject.voice]) {
    if (extra && !out.includes(extra)) out.push(extra);
  }
  return out;
}

/** One typed line -> the words a file wakes on: split on commas, trimmed,
 *  lowercased, blanks dropped. Mirrors `subjects.split_triggers`. */
export function splitTriggers(text) {
  return String(text ?? "").split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
}

/**
 * The words each file of a subject waits for, by handle — the line as typed,
 * "smok, cigarette", kept whole so the field shows what was written. A file
 * with an entry is in a shot only while the prose says one of its words; one
 * without is in every shot its owner is in. Blank entries and entries on files
 * the subject no longer claims are dropped. Mirrors `subjects._parse_triggers`.
 */
export function subjectTriggers(subject) {
  const raw = subject?.triggers;
  if (!raw || typeof raw !== "object") return {};
  const claimed = new Set(subjectFiles(subject));
  return Object.fromEntries(Object.entries(raw)
    .map(([handle, text]) => [String(handle).trim(), String(text ?? "").trim()])
    .filter(([handle, text]) => handle && splitTriggers(text).length && claimed.has(handle)));
}

/**
 * What a subject wears and is sent, by family — `subject.wears[family]` is
 * `{send, loras}` (mirrors `subjects.Subject.wears`). A LoRA is one family's
 * weights, so it is filed under the family it was hung for; `send` is that
 * family's answer to what it gets for their looks. Normalised in place, like
 * the stack: the manager and the chip's menu edit the objects they are
 * handed, and a copy would be a slider that moves nothing.
 */
export function subjectWears(subject) {
  const raw = subject?.wears;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  for (const [family, row] of Object.entries(raw)) {
    if (!row || typeof row !== "object") { delete raw[family]; continue; }
    if (!SUBJECT_SENDS.includes(row.send)) delete row.send;
    if (row.loras !== undefined && !Array.isArray(row.loras)) delete row.loras;
    if (Array.isArray(row.loras)) tidyLoraEntries(row.loras);
  }
  return raw;
}

/** What a family may be sent for a member's looks. Absent means decide:
 *  the saved rendition where the picture carries one, the picture otherwise.
 *  Mirrors `subjects.SENDS`. */
export const SUBJECT_SENDS = ["pictures", "saved", "words"];

function tidyLoraEntries(list) {
  for (let at = list.length - 1; at >= 0; at -= 1) {
    const entry = list[at];
    if (!entry || typeof entry.name !== "string" || !entry.name.trim()) { list.splice(at, 1); continue; }
    entry.name = entry.name.trim();
    entry.strength = Number.isFinite(Number(entry.strength)) ? Number(entry.strength) : 1;
    entry.triggers = typeof entry.triggers === "string"
      ? entry.triggers.split(",").map((w) => w.trim()).filter(Boolean)
      : Array.isArray(entry.triggers) ? entry.triggers.map((w) => String(w).trim()).filter(Boolean) : [];
  }
}

/** The subject's row for `family`, made where there is none — what the LoRA
 *  manager is handed as its `state`, so it pushes onto the row's own list. */
export function wearOn(subject, family) {
  family = castFamily(family);
  const wears = subjectWears(subject);
  if (!subject.wears) subject.wears = wears;
  const row = (subject.wears[family] ??= {});
  row.loras ??= [];
  return row;
}

/** Drop the rows that say nothing, and the map when none is left, so a
 *  member who tried a LoRA and took it off is the bytes they were before. */
export function tidyWears(subject) {
  const wears = subjectWears(subject);
  for (const [family, row] of Object.entries(wears)) {
    if (Array.isArray(row.loras) && !row.loras.length) delete row.loras;
    if (!row.send && !row.loras) delete wears[family];
  }
  if (subject.wears && !Object.keys(subject.wears).length) delete subject.wears;
}

/** The LoRAs a subject wears *on this family*, as the live stack entries the
 *  manager edits in place and `compile.merge_loras` reads. */
export function subjectLoras(subject, family = DEFAULT_VIDEO_FAMILY) {
  const row = subjectWears(subject)[castFamily(family)];
  return Array.isArray(row?.loras) ? row.loras : [];
}

/** Every LoRA they wear on any family — for the marks and counts that ask
 *  whether they wear anything at all. */
export function allSubjectLoras(subject) {
  return Object.values(subjectWears(subject)).flatMap((row) => (Array.isArray(row.loras) ? row.loras : []));
}

/** What this family is sent for their looks, or null to decide. */
export const sendFor = (subject, family) => subjectWears(subject)[castFamily(family)]?.send ?? null;

/** The LoRAs the members `state` cites wear, in cast order — what rides into
 *  this shot's stack beside its own. Mirrors `compile.cast_loras`. */
export function castLoras(state, family = DEFAULT_VIDEO_FAMILY) {
  return citedCast(state).flatMap((subject) => subjectLoras(subject, family));
}

/** Two stacks as one, the second's entry winning where both name a file.
 *  Mirrors `compile.merge_loras`. */
export function mergeLoras(first, second) {
  const named = new Set((second ?? []).map((entry) => entry.name));
  return [...(first ?? []).filter((entry) => !named.has(entry.name)), ...(second ?? [])];
}

/**
 * The files of `subject` that wait for a word `texts` do not say. A fact about
 * one shot, not the cast: the same member is built out of a different set of
 * plates in every shot, decided by the prose. Matched as a lowercase substring
 * — "smok" wakes on "smoking" — and a file the prose names outright by handle
 * is awake whatever its words. Mirrors `subjects.asleep`.
 */
export function subjectAsleep(subject, texts) {
  const triggers = subjectTriggers(subject);
  const out = new Set();
  const handles = Object.keys(triggers);
  if (!handles.length) return out;
  const prose = texts.map((t) => String(t ?? "")).join("\n").toLowerCase();
  for (const handle of handles) {
    if (new RegExp(`@${handle.toLowerCase().replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}\\b`).test(prose)) continue;
    if (!splitTriggers(triggers[handle]).some((w) => says(prose, w))) out.add(handle);
  }
  return out;
}

/** Whether `prose` says `word`: at the start of a word, running on as it
 *  likes — "smok" is said by "smoking", "hat" by "hats" and not by "what".
 *  Mirrors `subjects.says`. */
export function says(prose, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}`, "u").test(prose);
}

/**
 * The handles `subject` claims that nobody else in `cast` claims too.
 *
 * What a member takes with them when they leave. Casting somebody attaches
 * their pictures as it goes — `presets.addSubjectToPiece` and the shelf's own
 * `+` both do it — so removing them and leaving the files behind makes the node
 * accumulate pictures nothing points at, and the only way back is to find each
 * one on the asset row and press its own ✕.
 *
 * **The clip they stand in is not one of them.** That file is what this shot
 * *is* — the footage being edited, attached and narrowed to "edit" before
 * anybody was cast into it — and the member is the swap-in, not the source.
 * Taking it away with them deleted the shot along with the casting decision,
 * and the only way back was to attach and re-cut the video again. It stays,
 * with its take, which is exactly what recasting somebody else into it needs.
 * `subjectFiles` has always said the same thing for the same reason.
 *
 * Claims only, deliberately. Whether a *prompt* still writes `@img-2` is a
 * question about the host's own texts, and the host is the one that can answer
 * it — see `handleWritten`. A shelf knows the cast and nothing else.
 */
export function soleClaims(subject, cast) {
  const held = new Set();
  for (const other of cast ?? []) {
    if (other === subject) continue;
    for (const handle of subjectFiles(other)) held.add(handle);
  }
  return subjectFiles(subject).filter((handle) => !held.has(handle));
}

/**
 * Take one handle off a subject wherever it is held — their looks, their
 * actions, their voice, the place they take — and the words attached to it.
 *
 * One rule, because three copies of it had drifted: the shelf's own menu
 * cleared a list-form `motion` and the face's "file removed" sweep did not (it
 * predates #72, when an action became a list), so a removed clip stayed
 * claimed and the member refused to queue over a file that was gone. And the
 * pool's ✕ cleared nothing at all.
 *
 * `role` narrows it to one slot — a file moving between slots is taken off the
 * slot it leaves, not off the member — and the words stay while any slot still
 * holds the handle. The words naming who they stand in for belong to the
 * whole `replaces` slot and go with its last clip. Mirrors nothing on the
 * Python side: a subject that reaches the compiler is already whole.
 */
export function releaseClaim(subject, handle, role = null) {
  const drop = (key) => {
    if (role && role !== key) return;
    if (Array.isArray(subject[key])) {
      const left = subject[key].filter((h) => h !== handle);
      if (left.length) subject[key] = left;
      else delete subject[key];
    } else if (subject[key] === handle) {
      delete subject[key];
    }
  };
  for (const key of ["from", "motion", "voice", "replaces"]) drop(key);
  if (!replacesOf(subject).length) delete subject.replaces_what;
  if (subjectFiles(subject).includes(handle)) return;
  for (const key of ["notes", "triggers"]) {
    if (!subject[key]) continue;
    delete subject[key][handle];
    if (!Object.keys(subject[key]).length) delete subject[key];
  }
}

/**
 * A file left the piece: the cast built out of it is built without it.
 *
 * Only once nothing in the piece holds the handle any more — no pool entry and
 * no shot's row — so a picture taken off one card of a strip stays claimed for
 * the card ahead that still carries it. A member whose whole account was that
 * file keeps the dead claim instead: dropping it would leave a name standing
 * for nothing, which is the one thing `subjects.parse` refuses, and the
 * refusal `subjects.here` writes says what to do about it. Answers whether
 * anybody was changed.
 */
export function releaseFromPiece(piece, handle) {
  const rows = [
    ...(piece.assets ?? []),
    ...(piece.segments ?? []).flatMap((segment) => segment.assets ?? []),
  ];
  if (rows.some((asset) => asset.handle === handle)) return false;
  let changed = false;
  for (const subject of piece.subjects ?? []) {
    const claims = [...subjectFiles(subject), ...replacesOf(subject)];
    if (!claims.includes(handle)) continue;
    const left = claims.filter((h) => h !== handle);
    if (!left.length && !subject.description && !subjectFeatures(subject).length) continue;
    releaseClaim(subject, handle);
    changed = true;
  }
  return changed;
}

/**
 * Whether any of `texts` writes `@handle`.
 *
 * Texts only — no subject expansion. A host asking "may I drop this file now?"
 * has *just* taken somebody out of the cast, and the segment mirrors that
 * `syncTimeline` maintains have not caught up yet; a check that expanded the
 * cast would read the stale copy, find the departing member still citing the
 * file, and keep every one of them.
 */
export function handleWritten(texts, handle) {
  return citedHandles(texts).has(handle);
}

/** Every text in a piece a citation could be written into: the timeline's own
 *  three, and each segment's. */
export function allTexts(timeline) {
  const texts = [timeline.prompt, timeline.soundscape, timeline.music];
  for (const segment of timeline.segments ?? []) {
    texts.push(segment.prompt, segment.soundscape, segment.music);
  }
  return texts;
}

/** A pattern matching `@name` for exactly the subjects in `cast`, or null for
 *  an empty cast. Mirrors `subjects.citation_re`. */
export function subjectCitationRe(cast) {
  const names = (cast ?? []).map((s) => s.handle).filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return names.length ? new RegExp(`@(${names.join("|")})\\b`, "g") : null;
}

/**
 * Every field of a piece or a card a subject's name can be written into. The
 * same three `allTexts` reads — named here because renaming has to *write* them
 * back, and a list of strings cannot be written through.
 */
export const CITING_FIELDS = ["prompt", "soundscape", "music"];

/**
 * Take `@handle` out of everything `hosts` say: their texts and their rewrites.
 * A member's mention leaves its plain word behind (`word`), so the sentence
 * still reads; a file's goes whole. Left written, either refuses the render.
 */
export function uncite(hosts, handle, word = "") {
  const name = String(handle).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`${word ? "" : "[ \\t]*"}@${name}(?![\\w-])`, "g");
  const write = (owner, field) => {
    if (typeof owner?.[field] !== "string") return;
    const text = owner[field].replace(pattern, word);
    if (text !== owner[field]) owner[field] = word ? text : text.replace(/^[ \t]+/, "");
  };
  for (const host of hosts) {
    for (const field of CITING_FIELDS) write(host, field);
    write(host.refined, "body");
    for (const key of Object.keys(host.refined?.sections ?? {})) write(host.refined.sections, key);
  }
}

/**
 * Rewrite `@from` as `@to` everywhere in `hosts`, in place.
 *
 * What recasting somebody is made of. The prose is where a cast member is
 * actually cast — compile reads the citations, not the shelf — so putting
 * somebody else in their place and leaving the sentences writing the departed
 * name is not a swap at all: it is a piece that refuses to queue until every
 * line is edited by hand.
 *
 * Word-bounded on the same terms `subjectCitationRe` is, which is why `@ana`
 * leaves `@ana_2` alone: an underscore is a word character, so the boundary
 * falls after the whole handle rather than in the middle of it.
 *
 * Each host is a piece or a card — anything carrying the three fields above.
 */
export function renameSubjectCitations(hosts, from, to) {
  const name = String(from ?? "").trim();
  const next = String(to ?? "").trim();
  if (!name || !next || name === next) return false;
  const pattern = new RegExp(`@(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, "g");
  let moved = false;
  const write = (owner, field) => {
    const text = owner?.[field];
    if (typeof text !== "string" || !text) return;
    const written = text.replace(pattern, `@${next}`);
    if (written !== text) { owner[field] = written; moved = true; }
  };
  for (const host of hosts ?? []) {
    if (!host) continue;
    for (const field of CITING_FIELDS) write(host, field);
    // The rewrite as well. A refined body is the prompt that is actually
    // queued while it is enabled, and a rename that moved the sentence under it
    // and not the sentence itself would put the departed name back into the
    // one text compile reads.
    const refined = host.refined;
    if (!refined) continue;
    write(refined, "body");
    for (const key of Object.keys(refined.sections ?? {})) write(refined.sections, key);
  }
  return moved;
}

/**
 * The files a `{day|night}` in this card's prose leaves out under `pick`.
 *
 * A handle written inside an alternative the seed passes over is a file the
 * sentence named and the render will not mention — `compile.varied_piece`
 * mutes it for that render, and a cast member passed over is cut with their
 * files. The row and the shelf show the same thing, off the same choice the
 * box lights: what is dimmed in the sentence is dimmed on the chip, and
 * nothing that is greyed is being sent.
 *
 * `pick` is `{seed, card}` as the editor's `varies` names it; null means no
 * node answers for the seed, and then nothing is passed over. The card's own
 * prose chooses on the card, the piece's standing texts as the piece.
 */
export function passedOver(state, pick) {
  const found = new Set();
  if (!pick) return found;
  const own = (text) => resolveVariations(text ?? "", pick.seed, pick.card);
  const piece = (text) => resolveVariations(text ?? "", pick.seed, "piece");
  const global_ = state.globalTexts ?? {};
  const before = poolTexts(state);
  if (!before.some((text) => String(text ?? "").includes("{"))) return found;
  const after = [own(state.prompt), piece(global_.prompt),
                 state.soundscape ? own(state.soundscape) : piece(global_.soundscape),
                 state.music ? own(state.music) : piece(global_.music)];
  if (state.refined && state.refined.enabled !== false) {
    after.push(own(state.refined.body));
    for (const text of Object.values(state.refined.sections ?? {})) after.push(own(text));
  }
  const lost = citedHandles(before);
  for (const handle of citedHandles(after)) lost.delete(handle);
  const cast = state.cast ?? [];
  const named = citedSubjects(before, cast);
  const kept = citedSubjects(after, cast);
  for (const subject of cast) {
    if (!named.has(subject.handle) || kept.has(subject.handle)) continue;
    lost.add(subject.handle);
    for (const handle of subjectFiles(subject)) lost.add(handle);
    for (const handle of replacesOf(subject)) lost.add(handle);
  }
  // A file the chosen text still names — on its own, or through somebody
  // else who is cast — stays in the shot.
  const still = citedHandles(after);
  for (const subject of cast) {
    if (!kept.has(subject.handle)) continue;
    for (const handle of subjectFiles(subject)) still.add(handle);
    for (const handle of replacesOf(subject)) still.add(handle);
  }
  for (const handle of still) lost.delete(handle);
  return lost;
}

/**
 * The files on this card's row that the cast holds back from this shot: what
 * `compile_request` cuts, read off the same prose. A member nobody names
 * takes every picture they alone are built out of with them, and a member who
 * is named leaves behind the plates waiting for a word the sentence does not
 * say — unless the sentence writes the file's own handle, which is the
 * plainest way of asking for it, whoever it belongs to.
 *
 * Chosen under `pick` where the prose holds a `{a|b}`, so a plate named only
 * in the alternative the seed takes wakes and the other stays asleep. Without
 * a `pick` the text is read as typed, both alternatives at once, which is the
 * superset: what the slot counters want, since a plate that *may* wake has to
 * fit.
 *
 * The cast is the piece's — `state.cast` on a segment, `state.subjects` on a
 * lone node. The uncited members' files used to be left out on the grounds
 * that `dropCited` mutes them, but that only ever ran on a mention being
 * deleted: somebody cast and never yet written sat on the row lit, and the
 * card read as Ref2VA, for a render that was going to send nothing (#92).
 */
export function asleepHere(state, pick = null) {
  const cast = state.cast ?? state.subjects ?? [];
  const found = new Set();
  if (!cast.length) return found;
  let texts = poolTexts(state);
  if (pick) {
    const own = (text) => resolveVariations(text ?? "", pick.seed, pick.card);
    const piece = (text) => resolveVariations(text ?? "", pick.seed, "piece");
    const global_ = state.globalTexts ?? {};
    texts = [own(state.prompt), piece(global_.prompt),
             state.soundscape ? own(state.soundscape) : piece(global_.soundscape),
             state.music ? own(state.music) : piece(global_.music)];
    if (state.refined && state.refined.enabled !== false) {
      texts.push(own(state.refined.body));
      for (const text of Object.values(state.refined.sections ?? {})) texts.push(own(text));
    }
  }
  const named = citedSubjects(texts, cast);
  // Sole claims only, as the compiler cuts: a file awake on one member who is
  // cited stays for both — and a file the prose writes by handle stays for
  // everyone.
  const awake = citedHandles(texts);
  for (const subject of cast) {
    for (const handle of subjectFiles(subject)) found.add(handle);
    if (!named.has(subject.handle)) continue;
    const sleeping = subjectAsleep(subject, texts);
    for (const handle of subjectFiles(subject)) {
      if (!sleeping.has(handle)) awake.add(handle);
    }
  }
  for (const handle of awake) found.delete(handle);
  return found;
}

/** The subjects the given texts cite, as a Set of names. */
/** The names `texts` cite out of `cast`, as a Set of handles. Exported for the
 *  `@` menu, which has one sentence and asks whether it writes somebody yet. */
export function citedSubjects(texts, cast) {
  const pattern = subjectCitationRe(cast);
  const found = new Set();
  if (!pattern) return found;
  for (const text of texts) {
    for (const match of String(text ?? "").matchAll(pattern)) found.add(match[1]);
  }
  return found;
}

/** The subjects a segment's text casts into it, in cast order. */
export function citedCast(state) {
  // The piece's cast on a segment, the node's own on a lone shot — the same
  // pair `asleepHere` reads, so the two cannot disagree about who is here.
  const cast = state.cast ?? state.subjects ?? [];
  if (!cast.length) return [];
  const found = citedSubjects(poolTexts(state), cast);
  return cast.filter((subject) => found.has(subject.handle));
}

/** Whether the timeline's own texts cite a subject — "in every segment". */
export function subjectCitedGlobally(timeline, subject) {
  return citedSubjects([timeline.prompt, timeline.soundscape, timeline.music],
                       timeline.subjects ?? []).has(subject.handle);
}

/** Which segments cast a subject, as 1-based card numbers. */
export function subjectCitations(timeline, subject) {
  return timeline.segments
    .map((segment, index) => (citedCast(segment).includes(subject) ? index + 1 : null))
    .filter((n) => n !== null);
}

/** What is wrong with a subject, as one sentence, or "" if nothing is. Mirrors
 *  the refusals in `subjects.parse` and `subjects.check`, so the band can say
 *  it where it is fixable instead of at queue time.
 *
 *  `scope` is anything with `subjects` and `assets` — the piece for the shelf in
 *  the Timeline window, and the shot plus whatever pool rides on it for the one
 *  on the node face. Which files count is a fact about *where* the subject is
 *  being checked: somebody built out of a card's own attachment is fine on that
 *  card and dangling on the next one, and the surface asking is the one that
 *  knows which it is. */
export function subjectProblem(scope, subject) {
  if (!subject.handle) return "this subject has no name yet";
  if (!SUBJECT_HANDLE_RE.test(subject.handle)) {
    return "a name is letters, digits and underscores, starting with a letter — no hyphen";
  }
  const twins = (scope.subjects ?? []).filter((s) => s.handle === subject.handle);
  if (twins.length > 1) return `two subjects are both called @${subject.handle}`;
  const assets = scope.assets ?? [];
  const byHandle = new Map(assets.map((a) => [a.handle, a]));
  if (byHandle.has(subject.handle)) {
    return `@${subject.handle} is also a file's handle — one @ means one thing`;
  }
  const files = subjectFiles(subject);
  // Described in words alone is a subject: in a generation with no references
  // there is no picture to point at, and the description is the whole of what
  // the name can mean. Mirrors the same relaxation in `subjects.parse`.
  // A LoRA with a trigger word counts too: the word is how the prompt names
  // them, and the definition line is bound to it.
  const worded = allSubjectLoras(subject).some((entry) => entry.triggers.length);
  if (!files.length && !replacesOf(subject).length
      && !String(subject.description ?? "").trim()
      && !subjectFeatures(subject).length && !worded) {
    return allSubjectLoras(subject).length
      ? "their LoRA has no trigger word — give it one, or describe them in words"
      : "nothing behind them yet — hang a file on them, or describe them in words";
  }
  const wanted = [...files, ...replacesOf(subject)].filter(Boolean);
  const missing = wanted.filter((h) => !byHandle.has(h));
  if (missing.length) {
    return `built out of ${missing.map((h) => "@" + h).join(", ")}, which is not attached here`;
  }
  // A keyframe is a fact about one moment of the target video, not a reference
  // somebody is made of — `subjects.check` refuses it, so the shelf says so
  // where it can still be undone. Named separately from "not attached": the
  // file is right there, and "missing" would send the user looking for it.
  const keyframe = wanted.map((h) => byHandle.get(h)).find((a) => a.role !== "reference");
  if (keyframe) {
    return `@${keyframe.handle} is this shot's ${keyframe.role === "first_frame" ? "start" : "end"} `
         + "frame — a moment of the video being made, not a reference they are made of";
  }
  return "";
}

/** The pool assets a segment's text cites, in pool order. Mirrors
 *  `compile.cited_pool`: the prompt with the global one joined in front (a
 *  citation there is a citation everywhere), the rewrite standing in for it
 *  with its sections, and the two audio fields with their inheritance — a
 *  citation anywhere in them is what injects the asset into this segment's
 *  generation at queue time. The pool rides on the segment as `state.pool`,
 *  mirrored by `syncTimeline` the way the canvas is; a lone Creator state has
 *  none. */
export function citedPool(state) {
  const pool = state.pool ?? [];
  if (!pool.length) return [];
  const found = citedHandles(poolTexts(state));
  // Casting a subject cites every file behind them, plus the clip they stand in
  // the place of — writing `@anna` is the whole gesture, and it would be a
  // strange one that made you name their photographs beside them. Mirrors the
  // same expansion in `compile.cited_pool`.
  const texts = poolTexts(state);
  for (const subject of citedCast(state)) {
    // Minus the plates whose word the prose does not say — see `subjectAsleep`.
    const sleeping = subjectAsleep(subject, texts);
    for (const handle of subjectFiles(subject)) if (!sleeping.has(handle)) found.add(handle);
    for (const handle of replacesOf(subject)) found.add(handle);
  }
  const own = new Set(state.assets.map((a) => a.handle));
  return pool.filter((asset) => found.has(asset.handle) && !own.has(asset.handle));
}

/** Whether the timeline's own texts cite a pool asset — the "applies to every
 *  segment" state the shelf reports as such. */
export function poolCitedGlobally(timeline, asset) {
  return citedHandles([timeline.prompt, timeline.soundscape, timeline.music])
    .has(asset.handle);
}

/** Which segments cite a pool asset, as 1-based card numbers — the shelf's
 *  "used in segments 2, 4" readout. */
export function poolCitations(timeline, asset) {
  return timeline.segments
    .map((segment, index) => (citedPool(segment).includes(asset) ? index + 1 : null))
    .filter((n) => n !== null);
}

/**
 * Where a pool asset's *file* is attached to a card in its own right — the same
 * picture, under a second handle, doing the same job one level down.
 *
 * The one way the shelf's readout is true and still reads as broken. A piece
 * reference is used by citing `@ref-2` in a card; attaching the file to the
 * card instead gives it a handle of the card's own (`@img-3`) and works
 * perfectly, so the piece copy is left uncited and the shelf says so — and from
 * the outside that is a reference plainly in use being reported as unused.
 *
 * Reported rather than repaired: both are legal, and which one was meant is the
 * user's to say. Matched on filename, which is what "the same reference" means
 * here — the handle is exactly the thing that differs.
 *
 * @returns {{segment: number, handle: string}[]} 1-based card numbers with the
 *   handle the file wears there.
 */
export function poolDoubles(timeline, asset) {
  const out = [];
  timeline.segments.forEach((segment, index) => {
    const own = (segment.assets ?? []).find((entry) => entry.filename === asset.filename);
    if (own) out.push({ segment: index + 1, handle: own.handle });
  });
  return out;
}

/**
 * The cast members a pool file belongs to — nobody, for an ordinary reference.
 *
 * A pool entry is not always something somebody attached to the piece. Growing
 * the strip past one card moves the cast's own pictures into the pool
 * (`promoteCastFiles`), because that is the only scope card 2 can see them
 * from, so a piece with two cards and two members has two pool entries nobody
 * put there — and drawn as ordinary references they read as copies of the
 * shelf right above them, which is what they were reported as.
 *
 * Claims, the same pair the promotion filters on: what a member is built out of
 * and the clips they stand in for.
 */
export function assetOwners(timeline, asset) {
  return (timeline.subjects ?? []).filter((subject) =>
    subjectFiles(subject).includes(asset.handle)
    || replacesOf(subject).includes(asset.handle));
}

/** Next free pool handle: ref-1, ref-2, ... One counter across kinds — the
 *  prefix says "the piece's", not what the file is; the glossary says that. */
export function nextPoolHandle(timeline) {
  const taken = new Set((timeline.assets ?? []).map((a) => a.handle));
  for (let n = 1; ; n += 1) {
    const handle = `ref-${n}`;
    if (!taken.has(handle)) return handle;
  }
}

/**
 * A pool clip's row, made the row of one still taken off it, in place.
 *
 * The pool's handles name no kind — `ref-3` is whatever file sits under it —
 * so the still keeps the clip's handle and every sentence that cites it. What
 * only a clip can carry comes off: the segment and the soundtrack, since a
 * still has neither, and a member's motion or voice claim on it, since a
 * picture is not a way of moving or a voice. A `from` claim stays — a face is
 * a face on a still — and so does the window the frame was chosen under,
 * because it was drawn on the very frame that was saved.
 */
export function stillForClip(timeline, asset, path, crop = null) {
  asset.kind = "image";
  asset.filename = path;
  // A saved video rendition cannot stand in for the newly selected still.
  dropMods(asset);
  delete asset.trim;
  delete asset.track;
  if (crop) asset.crop = crop;
  else delete asset.crop;
  for (const subject of timeline.subjects ?? []) {
    for (const role of ["motion", "voice"]) releaseClaim(subject, asset.handle, role);
  }
}

/** Muted: switched off by hand or by the deletion of its last mention, kept
 *  exactly as it was attached, and out of the run. The same word a LoRA uses,
 *  and the same key compile.py reads. */
export const muted = (asset) => asset.enabled === false;

/** The references this generation actually sends. Muted ones are attached and
 *  drawn — they are the row you put one back from — but they are not references
 *  of this render in any way that counts, so the mode, the limits, the
 *  checkpoint pin and the slot counters all read through here. A plate asleep
 *  on its word is out the same way (`asleepHere`) — that is what lets thirty
 *  of them hang on one member under a nine-picture cap. */
export const references = (state) => {
  const sleeping = asleepHere(state);
  return state.assets.filter((a) => a.role === "reference" && !muted(a) && !sleeping.has(a.handle));
};
export const refImages = (state) => references(state).filter((a) => a.kind === "image");
// The same bucketing compile.py does: a video kept for its soundtrack alone is
// an audio reference, and never a video one.
export const soundOnly = (asset) => asset.kind === "video" && asset.track === "sound";
export const refVideos = (state) => references(state).filter((a) => a.kind === "video" && !soundOnly(a));
export const refAudios = (state) => references(state).filter((a) => a.kind === "audio" || soundOnly(a));
export const frameAsset = (state, role) => state.assets.find((a) => a.role === role) || null;

// ---- how long a reference is, against how long the card is ------------------
//
// Two lengths that never used to meet. A card's is `duration_s`, set on the
// pill; a reference's is its trim, or the file's own as the probe read it. The
// generation has to answer for the difference: `media.load_all` cuts every
// reference video down to the card's frame count, so a 12-second clip on a
// 6-second card loses half of itself, and a standalone audio reference is sent
// whole against a card that is not as long as it is.
//
// Every clip has a length and every clip is cut by it, so the offer is made for
// all of them — how a reference is narrowed does not change what the card does
// with the time it occupies, and a rule that withheld the offer from some takes
// only meant the one file somebody wanted to match could not be matched. A
// cast member's voice is narrowed to "voice" and the clip they stand in for to
// "edit"; both are ordinary references with a length, and both are exactly the
// case this exists for.
//
// The takes below still decide *which* reference the pill volunteers when a
// card carries several: these are the ones the length leads — a signal in time,
// or a whole-clip relationship — against a clip mined for a look, which is a
// moving still and the last one worth matching to.
export const LENGTH_LED = {
  audio: ["full", "copy", "music", "voice", "ambience"],
  video: ["full", "motion", "camera", "edit", "continue"],
};

/** Whether this reference has a length at all — every clip does, no picture
 *  does. Kept as a name because "has a length" is the question three callers
 *  are asking, and `kind !== "image"` is not what any of them mean. */
export const timed = (asset) => asset?.kind === "video" || asset?.kind === "audio";

/** Whether the length is what this reference is mainly about — the tiebreak
 *  when a card carries several. */
export const lengthLed = (asset) =>
  (LENGTH_LED[scopeKind(asset)] ?? []).includes(takes(asset));

/**
 * A reference's own length in seconds, or null while it is not known.
 *
 * The trim decides it where there is one — that range *is* the reference. The
 * whole file's length is not in the blob and never has been: it is a fact about
 * the file, so it comes from the probe route, and `lengthOf` is the caller's
 * cache of those answers.
 */
export function refSeconds(asset, lengthOf) {
  const trim = asset?.trim;
  if (trim && Number.isFinite(trim.start) && Number.isFinite(trim.end) && trim.end > trim.start) {
    return trim.end - trim.start;
  }
  const whole = lengthOf?.(asset?.filename);
  return Number.isFinite(whole) && whole > 0 ? whole : null;
}

/** A card length as the UI says it. Whole seconds plain, as they have always
 *  been read; a matched one to the two decimals `matchSeconds` wrote, because
 *  the whole point of that number is that it is not a whole second. */
export const showSeconds = (seconds) => {
  const value = Number(seconds) || 0;
  return Number.isInteger(value) ? String(value) : round2(value).toFixed(2);
};

/** Every reference this card is generated against whose length means something,
 *  with the length — the card's own and the pool ones its text cites, because
 *  both ride into this one generation. */
export function timedAssets(state) {
  const found = [...references(state), ...citedPool(state)].filter(timed);
  // The guide as well, and it was the one file on the card this list had never
  // held. A guide is not a reference — it is never cited, takes no ordinal and
  // enters no reference plan — but it has a length and the card is cut by it
  // exactly as it is cut by a reference clip, which is the whole of what this
  // list is for. Missing it meant the one file whose length the shot is most
  // bound to was the one length the pill could not offer.
  const drawing = guideAsset(state);
  if (drawing && timed(drawing) && !muted(drawing)) found.push(drawing);
  return found;
}

export function timedRefs(state, lengthOf) {
  const found = [];
  for (const asset of timedAssets(state)) {
    const seconds = refSeconds(asset, lengthOf);
    if (seconds !== null) found.push({ asset, seconds });
  }
  return found;
}

/**
 * How strong a claim a file has on the card's length, for the tiebreak when a
 * card carries several.
 *
 * A guide is the strongest there is. A reference is cut by the card and loses
 * whatever did not fit; a guide is what every frame of the shot is *aimed at*,
 * so a card longer than its drawing is a shot that stops moving with it partway
 * through — `guide.read` holds the last frame for the rest, which is a shot
 * that freezes and goes on rendering. Then a clip the length leads, then
 * anything else that has a length at all.
 */
const lengthClaim = (asset) =>
  (roleOf(asset) === "guide" ? 2 : lengthLed(asset) ? 1 : 0);

/**
 * The offer the duration pill makes, or null when there is nothing to say.
 *
 * The longest file, because that is the one the card is otherwise cutting — but
 * a stronger claim on the length beats a longer one, so a shot carrying a line
 * of dialogue and a forty-second style plate offers the line, and a shot with a
 * drawing on it offers the drawing whatever else is attached. See
 * `lengthClaim`. `duration` is what the pill would write — `matchSeconds`, not
 * a rounded second — and `matched` is whether the card already lands on the same
 * frame count, which is the only sense in which two lengths can agree here.
 */
export function lengthMatch(state, lengthOf, piece) {
  // The grid the offer lands on is the piece's family's: `matchSeconds` answers
  // in the model's own units precisely because whole seconds do not cover the
  // frame grid evenly, and which grid that is differs by family.
  const rules = rulesFor(pieceFamily(piece));
  let longest = null;
  for (const entry of timedRefs(state, lengthOf)) {
    const claim = lengthClaim(entry.asset);
    const held = longest ? lengthClaim(longest.asset) : -1;
    if (claim > held || (claim === held && entry.seconds > longest.seconds)) longest = entry;
  }
  if (!longest) return null;
  const duration = matchSeconds(longest.seconds, rules);
  return {
    asset: longest.asset,
    seconds: longest.seconds,
    duration,
    matched: framesForSeconds(Number(state.duration_s) || 0, rules)
             === framesForSeconds(duration, rules),
  };
}

export function hasReferences(state) {
  // A cited pool reference is a reference of this generation in every way that
  // matters — the mode, the checkpoint, the pin — even though the asset lives
  // on the timeline. Mirrors what compile's injection makes true. So is the
  // storyboard a card is shown, mirrored onto it by `syncCanvas`.
  return references(state).length > 0 || citedPool(state).length > 0
    || Boolean(state.storyboardSheet?.length)
    // A screen's tracker rides in as a reference picture of its own.
    || Boolean(state.screens?.length);
}

/** A timeline segment that starts from the previous segment's last frame. */
export const continues = (state) => state.continue === true;

/** `width` retargeted onto a piece's own feather grid — the nearest run its
 *  video VAE can encode standalone. What `setFamily` does to every seam on a
 *  family switch, and what applying a preset written on another family has to
 *  do to the one it carries: H3's medium 22 reaches LTX 2.5 as 25, where left
 *  alone it would fall off the grid and be silently the classic single frame.
 *  1 stays 1 — the classic seam is on every family's grid. */
export function nearestFeather(width, piece) {
  const n = Number(width);
  if (!Number.isFinite(n) || n <= 1) return 1;
  const grid = featherGridOf(piece);
  return grid.reduce((best, f) => (Math.abs(f - n) < Math.abs(best - n) ? f : best), grid[0]);
}

/** The widths the seams of *this* piece may be. A family's own grid, because
 *  the run a seam inherits has to be one its video VAE can encode standalone —
 *  H3 takes 5 frames where LTX 2.5 would crop the same run to 1 and go on
 *  claiming a feathered seam. See `canvas.feather_grid`. */
export const featherGridOf = (piece) => featherGrid(rulesFor(pieceFamily(piece)));

/** The same grid for a seam that belongs to no piece yet — the shipped starters,
 *  which are family-neutral by design and are retargeted by `nearestFeather`
 *  when one is applied to a card.
 *
 *  A named export rather than `featherGridOf()` with nothing in the brackets,
 *  which is what this was. Omitting the piece and meaning "the default family"
 *  reads identically to omitting it by mistake, and `pieceFamily` cannot tell
 *  them apart — so the one caller that means it says so, and everybody else
 *  gets an error. */
export const DEFAULT_FEATHER_GRID = featherGrid(rulesFor(DEFAULT_VIDEO_FAMILY));

/** Whether this seam also names its boundary frame to the text encoder, on
 *  top of the run it pins for the DiT. Only meaningful on a blended seam and
 *  on a family that presents pictures at all — an unblended seam's boundary
 *  frame *is* the seam and is always named, and a family with one conditioning
 *  channel has nothing to say twice. Mirrors `Compiled.feather_pin`. */
export function featherPin(segment, piece) {
  return segment.feather_pin === true
    && feather(segment, piece) > 1
    && canDo(piece, "seam_pin");
}

/** The seam restore's strengths, as the popover offers them: how far down the
 *  schedule the run a seam inherits is re-noised before the next shot
 *  continues from it. `compile.py` clamps to 0.1..0.9, so a hand-edited blob
 *  can sit between these; the popover shows the nearest. 0 is off. */
export const SEAM_RESTORE_LEVELS = [0, 0.3, 0.45, 0.6];

/** How far the seam re-draws the run it inherits, or 0 for as written. Only on
 *  a seam, and only where the family has the pass (`seam_restore`). */
/** Whether this card's seam is switched out of the keystone — the machine's
 *  setting (`settings.keystone`), carried by every blended seam between two
 *  generated shots unless the card says `keystone: false`. Mirrors the gate in
 *  `core/emit.py`, which also needs the source to have a latent to hand. */
export function keystoneSeam(segment, piece, index) {
  if (!canDo(piece, "keystone") || !segment.continue || isClip(segment)) return false;
  if (!(feather(segment, piece) > 1)) return false;
  const donor = piece.segments?.[Number.isInteger(segment.continue_from)
    ? segment.continue_from : index - 1];
  return Boolean(donor) && !isClip(donor);
}

export function keystoneOff(segment, piece, index) {
  return segment.keystone === false && keystoneSeam(segment, piece, index);
}

export function seamRestore(segment, piece) {
  const value = Number(segment.seam_restore);
  if (!(value > 0) || !segment.continue || !canDo(piece, "seam_restore")) return 0;
  return value;
}

/** Whether this card's fast motion is slowed, re-drawn and put back on the
 *  clock after it renders. Only on a generated shot, and only where the family
 *  has the pass (`motion_fix`). Mirrors `compile.Compiled.motion_fix`. */
export function motionFix(segment, piece) {
  return segment.motion_fix === true && !isClip(segment) && canDo(piece, "motion_fix");
}

/** The seam's width in frames — a valid grid value, or the classic 1. */
export function feather(segment, piece) {
  const grid = featherGridOf(piece);
  return grid.includes(segment.feather) && segment.feather > 1 ? segment.feather : 1;
}

/** The widest feather this segment's duration allows. Mirrors compile: the
 *  overlap is trimmed off after decode, so it must stay under half the clip. */
export function maxFeather(segment, piece) {
  const rules = rulesFor(pieceFamily(piece));
  const frames = framesForSeconds(segment.duration_s, rules);
  return featherGrid(rules).filter((f) => 2 * f <= frames).pop() ?? 1;
}

/** The 1-based number of the segment the seam in front of `index` inherits
 *  from — the previous one unless a valid `continue_from` names an earlier
 *  segment. Meaningless for index 0, which has no seam. */
export function continueSource(segment, index) {
  const from = segment.continue_from;
  return Number.isInteger(from) && from >= 1 && from < index ? from : index;
}

/** Whether the shot at `index` continues from a clip that plays no sound. */
export function silentSource(timeline, index) {
  const segment = timeline.segments[index];
  if (!index || isClip(segment)) return false;
  const source = timeline.segments[continueSource(segment, index) - 1];
  return isClip(source) && (source.has_audio === false || !clipSound(source));
}

/** Rewrite every seam source through `map` (1-based number in the old order ->
 *  the same segment's new number, or null for one that is gone), after a move,
 *  duplicate or remove changed what the numbers point at. `syncTimeline` then
 *  prunes whatever no longer points at an earlier segment. */
export function remapContinueFrom(timeline, map) {
  for (const segment of timeline.segments) {
    // A card's storyboard names cards by the same number, and follows them
    // the same way: a named card that is gone drops off the list.
    if (Array.isArray(segment.storyboard)) {
      segment.storyboard = segment.storyboard.map(map)
        .filter((next) => Number.isInteger(next) && next >= 1);
    }
    if (!Number.isInteger(segment.continue_from)) continue;
    const next = map(segment.continue_from);
    if (Number.isInteger(next) && next >= 1) segment.continue_from = next;
    else delete segment.continue_from;
  }
  // The piece's aspect source names a card by the same number, and follows
  // it the same way. It used to keep its old position through a move, a copy
  // or a removal in front of it, and the canvas silently took the shape of
  // whatever card slid under the number (issue #47).
  const source = timeline.aspect_source;
  if (!source || typeof source !== "object" || !Number.isInteger(source.card) || source.card < 1) return;
  const next = map(source.card);
  if (Number.isInteger(next) && next >= 1) source.card = next;
  else delete timeline.aspect_source;
}

/**
 * Move the card at `from` to `to`, its index once it is out of the strip.
 * -> whether anything moved.
 *
 * Passes are rebuilt by who is in them rather than by the merge flags, which
 * only mean something beside the card they were set beside. A shot leaving its
 * pass generates alone and the rest stay together; a shot put down between two
 * shots of one pass joins it. A clip never joins.
 */
export function moveSegment(timeline, from, to) {
  const segments = timeline.segments;
  if (from === to || !segments[from] || to < 0 || to >= segments.length) return false;
  const was = [...segments];
  const pass = new Map();
  passes(timeline).forEach((run, k) => run.segments.forEach((card) => pass.set(card, k)));
  const [moved] = segments.splice(from, 1);
  segments.splice(to, 0, moved);
  const before = pass.get(segments[to - 1]);
  const after = pass.get(segments[to + 1]);
  const own = pass.get(moved);
  if (before !== own && after !== own) {
    pass.set(moved, before !== undefined && before === after && !isClip(moved) ? before : -1);
  }
  segments.forEach((card, index) => {
    if (index && pass.get(card) === pass.get(segments[index - 1])) card.merge = true;
    else delete card.merge;
  });
  remapContinueFrom(timeline, (n) => segments.indexOf(was[n - 1]) + 1);
  // A clip that can no longer be run into where it now stands is cut to.
  segments.forEach((card, index) => {
    if (!isClip(card)) return;
    if (continues(card) && clipSeamBlocked(timeline, index, "continue")) card.continue = false;
    if (continuesAudio(card) && clipSeamBlocked(timeline, index, "continue_audio")) card.continue_audio = false;
  });
  return true;
}

/** ...and one whose sound carries on from it. Not implied by the above. */
export const continuesAudio = (state) => state.continue_audio === true;

// ---- the storyboard ----------------------------------------------------------
//
// A 3 x 3 sheet of frames from the shots before a card, made in the graph and
// cited as the card's last picture reference (issue #43). Mirrors the
// `storyboard` half of compile.py: `STORYBOARD_MODES`, `_storyboard_cards`,
// `_storyboard_indices` and `storyboard_cells`, in that order.

/** What the piece shows each shot of the shots before it: the shot in front
 *  of it, or every shot before it. Absent is nothing. Mirrors
 *  `compile.STORYBOARD_MODES`. */
export const STORYBOARD_MODES = ["previous", "all"];
/** The sheet's cells — 3 x 3. Mirrors `compile.STORYBOARD_CELLS`. */
export const STORYBOARD_CELLS = 9;
/** How firmly the sheet holds: the retention marker its line in the prompt
 *  carries, strongest first, the first being the default (issue #96). Mirrors
 *  `compile.STORYBOARD_HOLDS`. */
export const STORYBOARD_HOLDS = ["fully_preserved", "partially_preserved", "weak_reference"];

/** The piece's hold, the default where it chose none. */
export function storyboardHold(piece) {
  return STORYBOARD_HOLDS.includes(piece.storyboard_hold) ? piece.storyboard_hold : STORYBOARD_HOLDS[0];
}

/** The piece's setting, or null — and null on a family without the sheet,
 *  whatever the blob says: the compiler reads it as off there too. */
export function storyboardPolicy(piece) {
  if (!canDo(piece, "storyboard")) return null;
  return STORYBOARD_MODES.includes(piece.storyboard) ? piece.storyboard : null;
}

/** A card's own answer: null to take the piece's setting, `[]` for none, or
 *  the 0-based indices of the cards it names, sorted. Only cards before it
 *  count — a number pointing at itself or past it is a leftover. Mirrors
 *  `compile._storyboard_cards`. */
export function storyboardCards(segment, index) {
  const raw = segment.storyboard;
  if (raw === false) return [];
  if (!Array.isArray(raw)) return null;
  const cards = [];
  for (const item of raw) {
    const number = Number(item);
    if (Number.isInteger(number) && number >= 1 && number <= index && !cards.includes(number - 1)) {
      cards.push(number - 1);
    }
  }
  return cards.sort((a, b) => a - b);
}

/** Which cards the card at `index` is shown, as 0-based indices in strip
 *  order — its own list, or what the piece's setting resolves to. Nothing on
 *  the first card, on a clip, or on a shot inside a pass (the pass's head is
 *  the one that is shown it). Mirrors `compile._storyboard_indices`. */
export function storyboardIndices(piece, index) {
  const segment = piece.segments[index];
  if (!index || !segment || isClip(segment) || !canDo(piece, "storyboard")) return [];
  if (passOf(piece, index)?.start !== index) return [];
  const own = storyboardCards(segment, index);
  if (own !== null) return own;
  const policy = storyboardPolicy(piece);
  if (policy === "previous") return [index - 1];
  if (policy === "all") return Array.from({ length: index }, (_, i) => i);
  return [];
}

/** How many of the sheet's cells each source gets, in order: proportional to
 *  how long each plays, by largest remainder, never zero; more sources than
 *  cells keeps the most recent. Mirrors `compile.storyboard_cells`, and
 *  `tests/test_storyboard_mirror.py` holds the two to each other. */
export function storyboardCells(secondsList, cells = STORYBOARD_CELLS) {
  const seconds = secondsList.map((value) => Math.max(0, Number(value) || 0)).slice(-cells);
  if (!seconds.length) return [];
  const count = seconds.length;
  const spare = cells - count;
  const total = seconds.reduce((sum, value) => sum + value, 0);
  if (spare <= 0 || total <= 0) return seconds.map(() => 1);
  const shares = seconds.map((value) => value / total * spare);
  const counts = shares.map((share) => 1 + Math.floor(share));
  const owed = cells - counts.reduce((sum, value) => sum + value, 0);
  const order = shares.map((share, i) => i)
    .sort((a, b) => (shares[b] - Math.floor(shares[b])) - (shares[a] - Math.floor(shares[a])) || a - b);
  for (const i of order.slice(0, owed)) counts[i] += 1;
  return counts;
}

/** How long a pass plays, as its cards add up. */
const passSeconds = (pass) => pass.segments.reduce(
  (sum, segment) => sum + (isClip(segment) ? clipSeconds(segment) : Number(segment.duration_s) || 0), 0);

/** The sheet the card at `index` is shown: `[{ pass, count }]` — the earlier
 *  passes it draws on, in play order, and how many cells each fills. Empty
 *  when it is shown nothing. What the seam chip, the popover's diagram and
 *  the card's badge all draw from, and what `syncCanvas` mirrors onto the
 *  card as `storyboardSheet`. */
export function storyboardSheet(piece, index) {
  const runs = passes(piece);
  const mine = runs.findIndex((pass) => index >= pass.start && index < pass.end);
  const sources = [];
  for (const card of storyboardIndices(piece, index)) {
    const where = runs.findIndex((pass) => card >= pass.start && card < pass.end);
    if (where >= 0 && where < mine && !sources.includes(where)) sources.push(where);
  }
  if (!sources.length) return [];
  const counts = storyboardCells(sources.map((where) => passSeconds(runs[where])));
  return sources.slice(-counts.length).map((where, i) => ({ pass: runs[where], count: counts[i] }));
}

/** What this generation is, in the piece's family's own names.
 *
 *  The vocabulary is the family's — H3 names the payload forms its training
 *  distinguishes (`T2VA`, `REF2VA`), LTX 2.5 names the guides its segment node
 *  builds — so a card read the default family's list said `T2VA` over an LTX
 *  piece, which is the name of something that family has never heard of.
 *
 *  **A family may declare no reference mode**, and LTX 2.5 does not: attaching
 *  a file changes nothing its segment node builds, so a card carrying one still
 *  says what its frames make it. Absent, this falls through to them. Mirrors
 *  `compile._derive_mode`, whose reference arm is H3's checkpoint split. */
export function mode(state, piece) {
  const modes = modesOf(pieceFamily(piece));
  if (modes.reference && hasReferences(state)) return modes.reference;
  const first = frameAsset(state, "first_frame");
  const last = frameAsset(state, "last_frame");
  if (continues(state)) return last ? modes.opens_closes : modes.opens;
  if (first && last) return modes.opens_closes;
  if (first) return modes.opens;
  if (last) return modes.closes;
  return modes.text;
}

/** What each bucket currently holds. A video with its sound on occupies both a
 *  video slot and an audio one, which is the rule compile.py enforces.
 *
 *  `except` leaves one asset out of the count — the sheet the picker was opened
 *  on, whose panels are the selection being edited and would otherwise be
 *  counted twice.
 */
function counts(state, piece = null, except = null) {
  // How an image reference is counted is the family's grammar. On a sheet
  // family the references are the panels of one composite, so the panels are
  // what the cap is about (mirrors `LTX25Grammar.refuse` — a plate counted as
  // one would let a twelve-panel sheet through a nine-panel limit). Everywhere
  // else a sheet is one encoded picture among the others, and counting its
  // panels would charge one H3 reference slot per storyboard cell (mirrors
  // `Grammar.refuse`, which counts attachments).
  const panels = sheetRefs(piece ?? state);
  const images = refImages(state).filter((a) => a !== except)
    .reduce((n, a) => n + (panels ? Math.max(1, a.panels?.length ?? 0) : 1), 0)
    // The storyboard this card is shown is one of its pictures — the compiler
    // refuses a card with no slot left for it, so the count says so first.
    + (state.storyboardSheet?.length ? 1 : 0)
    // And each screen's tracker, for the same reason (`compile_request`).
    + (state.screens?.length ?? 0);
  const videos = refVideos(state).length;
  const audios = refAudios(state).length
    + refVideos(state).filter((v) => v.track === "picture+sound").length;
  return { image: images, video: videos, audio: audios, files: images + videos + audios };
}

/** How many slots a kind has left, for the picker's "n / 9 slots filled".
 *
 *  `piece` is optional and trailing, the way `lengthMatch` takes it: a caller
 *  with the piece in hand gets that family's caps, and one without gets the
 *  default family's. Optional rather than required because half the call sites
 *  are inside a lone Creator node, where the piece *is* the state. */
export function capacity(state, kind, piece = null, except = null) {
  const used = counts(state, piece, except);
  const max = refCaps(piece ?? state)[kind];
  return { used: used[kind], max, filesLeft: refCaps(piece ?? state).files - used.files };
}

/**
 * Why the references as they now stand would not compile, or null. The same
 * limits as `_derive_mode`, checked after a change has been applied, so a switch
 * that would fail at queue time can be handed back while it is still reversible.
 *
 * The zero case gets its own sentence. "At most 0 reference images" is true and
 * useless; what a user switching a piece to a family with no reference grammar
 * needs to hear is that the files have to come off, and why.
 */
export function overflow(state, piece = null) {
  const used = counts(state, piece);
  const caps = refCaps(piece ?? state);
  if (!caps.files) {
    return used.files
      ? t("{family} reads no attached references — an attached file would reach it "
        + "as an ordinal in the prompt with nothing behind it. Detach them, or put "
        + "the piece back on a model that reads them.",
          { family: familyOf(piece ?? state).label })
      : null;
  }
  // A kind this family reads none of gets the zero sentence too, for the reason
  // the whole-family case above does: "at most 0 reference videos" is true and
  // useless. It happens on LTX 2.5, whose grammar is a sheet of stills — nine
  // pictures, no clips, no sound.
  for (const kind of ["video", "audio", "image"]) {
    if (caps[kind] === 0 && used[kind] > 0) {
      return t("{family} reads references as stills only — detach the {kind} "
             + "references, or put the piece on a model that reads them.",
               { family: familyOf(piece ?? state).label, kind: t(kind) });
    }
  }
  // A sheet family carries its image references as ONE composite file, and the
  // compiler refuses loose seconds rather than laying out a sheet nobody saw.
  if (sheetRefs(piece ?? state) && refImages(state).length > 1) {
    return t("{family} reads one reference image — the sheet the picker lays out "
           + "as you choose the files. Combine these into one sheet.",
             { family: familyOf(piece ?? state).label });
  }
  if (used.image > caps.image) return t("At most {max} reference images.", { max: caps.image });
  if (used.video > caps.video) return t("At most {max} reference videos.", { max: caps.video });
  if (used.audio > caps.audio) {
    return t("At most {max} reference audio clips, counting video soundtracks.", { max: caps.audio });
  }
  if (used.files > caps.files) return t("At most {max} reference files in total.", { max: caps.files });
  return null;
}

/** Attached pictures an aspect ratio can be taken from — everything but sound:
 *  frames, reference images, and reference videos not cited for their
 *  soundtrack alone. Mirrors the assets `compile_request` accepts as an
 *  `aspect_source`. */
export const aspectDonors = (state) =>
  state.assets.filter((a) => a.kind === "image"
                             || (a.kind === "video" && a.track !== "sound"));

/**
 * The asset whose own pixels decide the ratio under the current aspect source,
 * or null when the pill's preset rules. Mirrors `compile_request`'s resolution
 * order: an explicit handle names any attached picture (a mirrored pool
 * reference included), "pill" forces the preset, and auto is the rule that
 * always held — the anchor frame, then the pill.
 */
export function aspectSourceAsset(state) {
  const source = state.aspect_source ?? "auto";
  if (source === "pill") return null;
  if (source !== "auto") {
    return aspectDonors(state).find((a) => a.handle === source)
      ?? (state.pool ?? []).find((a) => a.handle === source && a.kind !== "audio"
                                        && !soundOnly(a))
      ?? null;
  }
  return frameAsset(state, "first_frame") || frameAsset(state, "last_frame");
}

/** The resolved geometry and duration shown on the pills. `sourceSize` is the
 *  pixel size of `aspectSourceAsset`'s answer, when the caller has probed it —
 *  the keyframe under the auto rule, any chosen picture otherwise.
 *
 *  `piece` is where the family lives: the frame grid, the rate and the area cap
 *  are the weights' and a card carries none of them. Absent means the default
 *  family, which is what every caller meant before there were two. */
export function resolved(state, sourceSize = null, piece = null) {
  const rules = rulesFor(pieceFamily(piece));
  const frames = framesForSeconds(state.duration_s, rules);
  let ratio = rules.aspects.find(([label]) => label === state.aspect)?.[1] ?? 16 / 9;
  let fromImage = false;
  if (sourceSize && sourceSize.width && sourceSize.height) {
    ratio = sourceSize.width / sourceSize.height;
    fromImage = true;
  }
  const [width, height] = resolveCanvas(ratio, state.short_edge, rules);
  return { frames, seconds: secondsForFrames(frames, rules),
           width, height, ratio, fromImage };
}

/**
 * Why the UI blocks an action, or null. Frames and references share a
 * generation now — the frames ride as pinned guides Ref2VA reads alongside its
 * references, exactly as a seam's inherited frame always has — so what is left
 * here is the one true redundancy: a continuation *is* a start frame, so a
 * segment cannot also name a file for the slot.
 */
export function blockedReason(state, action) {
  if (action === "first_frame" && continues(state)) {
    return t("This segment's start frame is an earlier segment's last frame. Turn continuation off to choose one.");
  }
  if (action === "continue" && frameAsset(state, "first_frame")) {
    return t("Remove this segment's start frame first — continuing would replace it with the source "
           + "segment's last frame.");
  }
  return null;
}

// ---- what an attached picture is *for*, after the fact -----------------------
//
// A file used to be told what it was at the moment it arrived: picked on the
// Start frame pill it was the start frame, picked with Add image it was a
// reference, and that was the end of it. Changing your mind meant taking it
// off and finding it again on the other pill — which spends a handle, so a
// prompt that cited @img-1 comes back citing nothing.
//
// The role is a property of the attachment, not of the picking, so it moves.
// `rerole` is the whole of it; `reroleBlocked` is why it sometimes cannot.

/** The role an asset carries. Written on every attachment this pack makes; the
 *  default is what an older blob's untyped attachment always meant. */
export const roleOf = (asset) => asset?.role ?? "reference";

// Every role an attachment can be switched between on its card. Four rather
// than three: a clip can be a reference the prompt cites *or* the drawing the
// shot is aimed at, and which one it is should be changeable in place, the way
// a picture moves between the two ends of the shot and the reference slot. The
// file, the handle and everything set on it survive the change — that is what
// this row is for. `reroleBlocked` is where each role says which files it can
// take, and images and clips get different halves of this list.
export const ATTACH_ROLES = ["first_frame", "last_frame", "reference", "guide"];

/** What this picture is doing on the card, in the word the chip wears. */
export const roleLabel = (role) =>
  (role === "first_frame" ? t("start")
   : role === "last_frame" ? t("end")
   : role === "guide" ? t("guide")
   : t("reference"));

/** The assets as they would stand with `asset` attached as `role` — clones, for
 *  asking the caps a question without answering it. See `rerole` for why an
 *  occupied slot is a swap. */
function reroled(state, asset, role) {
  const from = roleOf(asset);
  return state.assets.map((a) => {
    if (a === asset) return { ...a, role };
    return role !== "reference" && roleOf(a) === role ? { ...a, role: from } : a;
  });
}

/**
 * Why @handle cannot be attached as `role` instead, or null.
 *
 * Four answers, in the order they are worth hearing: a file that could never be
 * a frame, a picture narrowed or cut and so not a whole frame, a slot the
 * segment's continuation already fills, and a family with no room for another
 * reference. The middle two are fixable in the rows right above the one this
 * refuses in, which is why they are refusals and not silent repairs — a frame
 * is bound whole (`compile._parse_assets` refuses the alternative), and a
 * picture quietly un-cut on promotion is a file changed behind somebody's back.
 */
export function reroleBlocked(state, asset, role, piece = null) {
  if (roleOf(asset) === role) return null;
  // The drawing the shot is aimed at. A picture or a clip — which one is right
  // is the shot's question and not the file's, and `compile._parse_assets` says
  // the same: a clip is what a moving shot wants, a still is what a one-frame
  // generation wants, and the pre-stage makes exactly those. Held for every
  // frame, a still is "aim the whole shot at this one drawing", which is a real
  // thing to ask for.
  //
  // The one refusal left is the weights: on a family with no ControlNet a guide
  // is a file the render silently ignores.
  if (role === "guide") {
    if (!controlOf(pieceFamily(piece ?? state))) {
      return t("{family} has no ControlNet to read a guide with. Put the piece on a model "
             + "that does, or attach it as a reference.",
               { family: familyOf(piece ?? state).label });
    }
    return null;
  }
  if (role === "first_frame" || role === "last_frame") {
    if (asset.kind !== "image") {
      return t("A shot opens and closes on a still. @{handle} is a {kind}, so it can only "
             + "be a reference.", { handle: asset.handle, kind: t(asset.kind) });
    }
    if (isPlate(asset) && asset.panels.length > 1) {
      return t("A sheet is several pictures in one file — there is no single frame in it "
             + "for the shot to open or close on.");
    }
    // A lone panel is how a cut-out picture is carried: the file named on the
    // asset is the cut version, and the panel under it is the photograph it was
    // lifted out of. Said as the cut, because that is what somebody set.
    if (isPlate(asset)) {
      return t("This picture is cut out of its background. A frame is used whole — keep the "
             + "background, and it can be one.");
    }
    if (takes(asset) !== "full") {
      return t("A frame is used whole: the shot opens or closes on the picture itself, so "
             + "there is nothing for it to be read as a part of. Set it back to full first.");
    }
    const why = blockedReason(state, role);
    if (why) return why;
  }
  // Applied and then read back, rather than counted by hand: a promotion into
  // an occupied slot hands that picture the role this one is leaving, and what
  // the caps have to answer is the whole trade. Only a refusal this change
  // *causes* is one — a card already over its family's cap is over it either
  // way, and saying so here would block every move out of the state that fixes
  // it.
  const after = overflow({ ...state, assets: reroled(state, asset, role) }, piece);
  return after && after !== overflow(state, piece) ? after : null;
}

/**
 * Attach @handle as `role` instead, in place — so the handle, the file and
 * everything set on it survive, and a prompt citing it still fits.
 *
 * A slot that was taken is swapped, never emptied: the picture standing there
 * takes the role this one is leaving, because "make this the end frame" is not
 * a request to lose the end frame you had, and the two-frame case is the one
 * this gesture exists for — you attached them the wrong way round.
 *
 * Muting comes off on the way to a frame. A mute is "attached, and out of this
 * run", which a keyframe cannot be — `compile._parse_assets` refuses one — and
 * making a picture the opening of the shot is not an ambiguous way to say you
 * want it in.
 */
export function rerole(state, asset, role) {
  const from = roleOf(asset);
  if (from === role) return;
  if (role !== "reference") {
    const held = state.assets.find((a) => a !== asset && roleOf(a) === role);
    if (held) held.role = from;
    delete asset.enabled;
  }
  // A guide is silent, always. The branch reads a drawing, not a soundtrack, so
  // a clip promoted to guide with its sound on would be holding an audio slot
  // for a track nothing listens to — and on a family with three of them, that
  // is a slot taken off a reference that would have used it. Demoting back
  // leaves it silent rather than guessing: the sound row is right there, and a
  // clip that turns its own audio back on behind your back is worse than one
  // that waits to be asked.
  if (role === "guide" && asset.kind === "video") asset.track = "picture";
  asset.role = role;
}

/**
 * Why the seam in front of a clip cannot be made live, or null.
 *
 * A different question from `blockedReason`, and asked of a different card: a
 * clip is not conditioned on anything, so what this seam does is pin the *end*
 * of the shot behind it. A shot carrying references takes the pin like any
 * other — the frame rides as a pinned guide on Ref2VA — so the only conflict
 * left is a shot that already names its own end frame.
 */
export function clipSeamBlocked(timeline, index, action) {
  const clip = timeline.segments[index];
  const before = index > 0 ? timeline.segments[index - 1] : null;
  const n = index;   // the card behind it, 1-based, which is this card's index

  if (!before || isClip(before)) {
    return t("Two clips play one after the other, with nothing generated between them to run in.");
  }
  if (action === "continue_audio") {
    if (clip.has_audio === false) return t("This clip has no soundtrack to carry back across the cut.");
    if (!clipSound(clip)) {
      return t("This clip is playing silent. Turn its sound on to carry it back across the cut.");
    }
    return null;
  }
  if (frameAsset(before, "last_frame")) {
    return t("Segment {n} has its own end frame. Remove it to end on this clip instead.", { n });
  }
  return null;
}

/** Whether a piece-level aspect source still names a picture the piece holds.
 *  `syncCanvas` prunes what fails this, so a deleted card or a detached asset
 *  cannot leave a source compile would refuse the strip over. */
export function validAspectSource(timeline, source) {
  // Piece level knows two shapes: "pill" (checked by the caller) and the
  // object form — `parseTimeline` normalizes a hand-written bare handle into
  // it before anything gets here.
  if (!source || typeof source !== "object") return false;
  const card = Number(source.card) || 0;
  if (!card) {
    return (timeline.assets ?? []).some((a) => a.handle === source.handle
      && a.kind !== "audio" && !soundOnly(a));
  }
  const segment = timeline.segments[card - 1];
  if (!segment) return false;
  if (isClip(segment)) return !source.handle;
  return aspectDonors(segment).some((a) => a.handle === source.handle);
}

/**
 * Every picture the piece could take its aspect from, for the popover:
 * `{value, card, asset}` per donor — a clip card's footage (`{card}` alone),
 * and every card's frames and visual references — plus the pool's.
 */
export function timelineAspectSources(timeline) {
  const sources = [];
  timeline.segments.forEach((segment, index) => {
    if (isClip(segment)) {
      sources.push({ value: { card: index + 1 }, card: index + 1, asset: segment });
      return;
    }
    for (const asset of aspectDonors(segment)) {
      sources.push({ value: { card: index + 1, handle: asset.handle },
                     card: index + 1, asset });
    }
  });
  for (const asset of timeline.assets ?? []) {
    if (asset.kind === "audio" || soundOnly(asset)) continue;
    sources.push({ value: { handle: asset.handle }, card: null, asset });
  }
  return sources;
}

/**
 * The size whose ratio the timeline's canvas follows, or null when the pill
 * rules. Mirrors `compile._timeline_canvas`: the chosen source when one is
 * named, else segment 1's own anchor, else the first clip. `sizeOf(asset)` is
 * the caller's probe cache — the source's own size, framed here — and may
 * return undefined while a probe is still out; the pill then shows the
 * preset until the answer lands.
 */
export function timelineAspectSize(timeline, sizeOf, { ignoreChoice = false } = {}) {
  const source = ignoreChoice ? undefined : timeline.aspect_source;
  if (source === "pill") return null;
  if (source && typeof source === "object") {
    const card = Number(source.card) || 0;
    if (card && isClip(timeline.segments[card - 1])) {
      return clipSize(timeline.segments[card - 1]);
    }
    const donor = card
      ? aspectDonors(timeline.segments[card - 1] ?? { assets: [] })
          .find((a) => a.handle === source.handle)
      : (timeline.assets ?? []).find((a) => a.handle === source.handle);
    return (donor && framedSize(sizeOf(donor), donor.crop)) || null;
  }
  const head = timeline.segments[0];
  if (head && !isClip(head)) {
    const anchor = frameAsset(head, "first_frame") || frameAsset(head, "last_frame");
    if (anchor) return framedSize(sizeOf(anchor), anchor.crop) || null;
  }
  const clip = timeline.segments.find((s) => isClip(s) && s.width && s.height);
  return clip ? clipSize(clip) : null;
}

/** A clip card's picture size as the strip will read it: the probed size,
 *  framed — the mirror of `compile.clip_spec`'s `source_width`/`height`. */
export function clipSize(clip) {
  if (!clip?.width || !clip?.height) return null;
  return framedSize({ width: clip.width, height: clip.height }, clip.crop);
}

/** The widest blend the segment behind a clip can afford. The overlap is
 *  re-generated at that segment's tail and trimmed off it, so it comes out of
 *  that card's length and not the clip's. */
export function maxClipFeather(timeline, index) {
  const before = index > 0 ? timeline.segments[index - 1] : null;
  if (!before || isClip(before)) return 1;
  return maxFeather(before, timeline);
}
