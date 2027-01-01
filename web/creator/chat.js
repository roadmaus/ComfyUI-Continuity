// The chat room: ask for a picture or a shot, then ask for changes.
//
// The other tools in this pack are benches — a subject on the glass and dials
// around it. This one is a conversation, because what it replaces is not a
// dial: it is the whole business of opening the right node, filling the right
// rows and knowing which family reads which file before you can find out
// whether the idea was any good. Here the refiner model does that part, and
// what you do is talk.
//
// **The server does the thinking and this draws it.** `creator/chat.py` owns
// the action the model may answer with, the machine card, the ledger line and
// the two blob patches; `routes/chat.py` joins them to the disk and the queue.
// So this module has exactly three jobs: keep the conversation, show what came
// back, and hold the few choices that are the room's own — the shape and the
// two sizes, in the composer's foot and behind the gear. Everything else a
// render is made with is the nodes' under the room (`chatnode.js`): the
// family, the files, the stack, the turbo switch, the sampler row, the seed.
// A chat render is those nodes asked for this prompt in this shape, and the
// gear draws their own rows over their own blobs. This module has no opinion
// about families, weights or durations, and it must not grow one.
//
// **The state is the page's, not the room's — and the conversation is a
// file.** Leaving the room keeps the conversation; so does reloading, since
// every change is written to the shelf (`chatstore.js`) and the sidebar is
// the way back to it and to every one before it. The live state lives in
// `state` below rather than on the class, and a render in flight is watched
// by a module-level listener that outlives the overlay — a shot queued behind
// somebody else's render must still land in the ledger if you stepped out to
// the editor while it sampled, and in the *right* ledger if you opened another
// chat meanwhile: a card remembers the conversation it was queued from.
//
// **The turn and the render are two different waits.** A turn is one of this
// pack's own jobs and goes through `queue.run`, which resolves with the object
// whichever backend produced it. A render is an ordinary render — its
// `executed` is a save node's, not a `ContinuityJob`'s — so the card listens to
// the queue itself, exactly as `stage.js` does for the node on the canvas, and
// shows the real progress and the real preview frames rather than a spinner.

import { el, icon, mark, spinner, dragsFiles, mountOverlay, keepScroll, placeNear, dismissable,
         copyDoor } from "./dom.js";
import { openChoicePopover, openAspectPopover, edgeSlider, aspectGlyph } from "./pills.js";
import { seedPill, seedMarkBits } from "./sampling.js";
import { rulesFor, resolveCanvas } from "./canvas.js";
import { resolvedPreStage, preStageCanvas, preStageEdgeFor, PRESTAGE_DEFAULT_EDGE } from "./state.js";
import { openPicker } from "./picker.js";
import { loadLoraPrefs, outputUrl, upload, uiSetting, patchSettings, primeSettings,
         viewUrl, download } from "./api.js";
import { settings as refinerSettings, chosenModel, listSkills } from "./refine.js";
import { openThinker, thinkerName } from "./chatmodel.js";
import { openWeightsPopover, adoptWeights, offeredFamilies, rememberedWeights } from "./models.js";
import { PreStageRow } from "./prestage.js";
import { FAMILIES, STILL_ARCHES, DEFAULT_VIDEO_FAMILY, DEFAULT_STILL_ARCH, DEFAULT_EDIT_FAMILY,
         videoFamily, stillFamily } from "./manifest.js";
import { run, watch as watchQueue, promptQueueState, cancelPrompt } from "./queue.js";
import { openLoupe } from "./loupe.js";
import { FirstRun, freshSetup, scanMachine } from "./chatsetup.js";
import { Sync, PICTURE_ARCHES, EDIT_ARCHES } from "./chatnode.js";
import { pinsFor, setPinEnabled, watchPins, loraBase } from "./loras.js";
import * as S from "./state.js";
import { castIntoPiece } from "./presets.js";
import { styleCastMember } from "./presetlib.js";
import { PromptBox } from "./prompt.js";
import { listChats, loadChat, saveChat, renameChat, deleteChat, newId, pack, groupByDay,
         coverOf } from "./chatstore.js";
import * as D from "./director.js";
import { t } from "./i18n.js";
import { markdown } from "./markdown.js";
import { Transcript, asking, failRow, againWords } from "./talk.js";
import { api } from "../../../scripts/api.js";

/** Where a pasted or dropped file lands. Its own shelf under the input folder,
 *  so a picture brought into a conversation is findable afterwards as one. */
const UPLOADS = "continuity/chat";

/** The rail's choices, per machine: the shape, the two sizes, the verbosity
 *  dial and a skill. Properties of this install rather than of any piece,
 *  so they go where the pack's other per-machine answers go. */
const SETTING = "chat";

/** How many exchanges ride with a turn. `chat.MAX_EXCHANGES` trims again on the
 *  server; this keeps the request from carrying an hour of conversation to be
 *  thrown away at the far end. */
const EXCHANGES = 5;

/** The queue events a render card listens to. `stage.js`'s list, minus the ones
 *  that are about a node on the canvas: this card knows its prompt id, so it
 *  needs no `execution_start` to claim a run and no `mmc_segment` to say which
 *  card of a strip is encoding.
 *
 *  `mmc_refused` is not here, and deliberately: `queue.js` dispatches it for
 *  prompts *this tab* sent through `api.queuePrompt`, and a chat render is put
 *  on the queue by the server (`jobs.enqueue`). A refusal on the way there
 *  comes back as the route's own `{error}` or `{problem}` and is already a
 *  bubble by the time a card exists. */
const CARD_EVENTS = ["progress_state", "b_preview_with_metadata", "b_preview",
                     "kj_preview_override", "mmc_preview", "executed", "execution_error",
                     "execution_interrupted"];

/** Whether the sidebar is open, per browser. A choice about the window
 *  rather than the machine, so it is not in the settings file. */
const SIDE_KEY = "continuity-chat-side";

/** How long after the last change the conversation is written. The queue
 *  repaints on every step of a render; the file only changes when the
 *  transcript does, and `pack` drops the steps, so a save that compares
 *  before writing costs a `stringify` per tick and a write per turn. */
const SAVE_AFTER = 600;

/** What runs an approved plan when said in the composer instead of pressed. */
const RUN_WORDS = /^(?:\/run|run it|run|go)[.!]?$/i;

/**
 * The conversation, for the life of the page.
 *
 * `messages` is both halves at once: it is what the screen draws *and* what
 * `chat.context` reads on the server, which is why an assistant turn carries
 * its action rather than a description of it. The card hanging off one is the
 * screen's alone and is stripped on the way out — see `forServer`.
 */
const state = {
  messages: [],
  ledger: [],
  // The clips joined so far: the piece's segments as the last strip render
  // built them, each held on its take and wearing its ledger handle under
  // `chat_handle`. A clip rendered without "after" starts a new strip.
  strip: [],
  // Next handle per kind. Handles are never reused: `pic-2` means one picture
  // for the life of the page even after it scrolls out of the ledger block.
  counts: { pic: 0, clip: 0, snd: 0 },
  turn: 0,
  // Where the conversation was taken back and said again — see "versions"
  // below. Each is `{index, versions, at}`: the place in `messages` it split
  // at, every continuation from there, and which one is on screen (its slot
  // holds null; the live one is `messages` itself).
  forks: [],
  // The chat's own piece: who is cast here and the files they are built
  // from. Everything else a render needs — the family, the row, the stack —
  // is assembled from the rail and the LoRA pins when it is asked for, so
  // nothing on the canvas is ever in a chat render. See `renderBase`.
  piece: { subjects: [], assets: [] },
  rail: null,
  railTouched: false,
  busy: false,
  // The composer's Plan switch: the next message is a brief for a whole
  // piece rather than a turn (`director.js`). The page's, not the chat's —
  // it says how the next message is sent, not what the conversation is.
  planning: false,
  // How far into its reply a queued turn is, as the refine button's token
  // counter. On the state rather than on the room for the same reason
  // everything else here is: the turn outlives the overlay.
  tokens: null,
  // The further attempt a turn is on, while a failure that passes is being
  // asked again (`askModel`): `{attempt, of, text}`.
  trying: null,
  error: null,
  // The first run, while it is being answered — see `chatsetup.js`. Null once
  // the card is in the transcript; the scan it was answered against is kept
  // apart so a "change" on the card re-asks one question without a second
  // walk of the model folders.
  setup: null,
  scan: null,
  // The conversation on the shelf this one is: `{id, title, created}`, or null
  // until the first message gives it a reason to exist. The title is the
  // index's; the room shows it in the bar and the sidebar edits it.
  chat: null,
  // Every saved conversation, as the index lists them, newest first — and
  // whether that list has been read yet, so an empty sidebar can say "nothing
  // saved" rather than "loading" forever.
  index: [],
  indexRead: false,
  side: null,
  // Which row is being renamed or asked about deleting, if any.
  editing: null,
  confirming: null,
};

/** The conversation as one object — what a card in flight keeps hold of, so
 *  a render that lands after you opened another chat is filed under the chat
 *  that asked for it. The arrays are the live ones, not copies: `newChat` and
 *  `openSaved` replace them on `state` rather than emptying them, so a home
 *  taken here stays whole. */
const home = () => {
  // The first render can start before autosave. Its home must share the id
  // later deleted from the shelf, rather than inventing a new chat on landing.
  if (!state.chat && state.messages.some((message) => !message.local && message.role === "user")) {
    state.chat = { id: newId(), title: "", created: Date.now() };
  }
  return { messages: state.messages, ledger: state.ledger, strip: state.strip,
           counts: state.counts, chat: state.chat, piece: state.piece, turn: state.turn,
           forks: state.forks };
};

/** Whether the sidebar starts open: what was chosen last, else the width. */
function sideOpen() {
  if (state.side !== null) return state.side;
  try {
    const stored = localStorage.getItem(SIDE_KEY);
    if (stored !== null) return (state.side = stored === "1");
  } catch { /* denied */ }
  return (state.side = window.innerWidth >= 1100);
}

function setSide(on) {
  state.side = Boolean(on);
  try { localStorage.setItem(SIDE_KEY, on ? "1" : "0"); } catch { /* denied */ }
  open?.paintSide();
  open?.sheet.classList.toggle("mmc-ch-sideopen", state.side);
}

/** The room, or null. One at a time: it is the room. */
let open = null;

/**
 * Repaint whatever is on screen, if anything is.
 *
 * Everything that changes the conversation goes through this rather than
 * through the instance that started it, because the two need not be the same:
 * the render watchers outlive the overlay — a card that finished while you were
 * in the editor has to be there when you come back, and its ledger entry has to
 * be in the ledger — and a turn asked for in one room can land in the next.
 */
const notify = () => { open?.paint(); scheduleSave(); };

// ---- the shelf --------------------------------------------------------------

let saveTimer = null;
let lastWritten = "";

/** Write the conversation soon, if it changed. See `SAVE_AFTER`. */
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveNow().catch(report); }, SAVE_AFTER);
}

/** The conversation onto the shelf, now. A chat with nothing said in it is
 *  not a chat and writes nothing; the first message makes it one. */
async function saveNow(where = home()) {
  const said = where.messages.some((message) => !message.local && message.role === "user");
  if (!said) return;
  const current = where.messages === state.messages;
  const body = JSON.stringify(pack(where));
  if (current && body === lastWritten) return;
  if (!where.chat) {
    where.chat = { id: newId(), title: "", created: Date.now() };
    if (where.messages === state.messages) state.chat = where.chat;
  }
  const line = await saveChat(where.chat, where);
  if (!line) return; // Its render finished after the conversation was deleted.
  where.chat.title = line.title;
  if (current) lastWritten = body;
  state.index = [line, ...state.index.filter((entry) => entry.id !== line.id)];
  open?.paintSide();
  open?.paintBar();
}

function report(error) {
  state.error = String(error?.message || error);
  open?.paint();
}

/** The index, read once per page and again after anything that changes it. */
async function readIndex() {
  try {
    state.index = await listChats();
  } catch (error) {
    report(error);
  }
  state.indexRead = true;
  open?.paintSide();
}

/** Start over: the current conversation is on the shelf already (or was
 *  nothing), and the room opens on the question. */
function newChat() {
  if (state.busy) return;
  clearTimeout(saveTimer);
  saveNow().catch(report);
  reset();
  open?.paint();
  open?.box.root.focus();
}

/** The room on the question again, writing nothing. */
function reset() {
  clearTimeout(saveTimer);
  state.messages = [];
  state.ledger = [];
  state.strip = [];
  state.counts = { pic: 0, clip: 0, snd: 0 };
  state.turn = 0;
  state.forks = [];
  state.piece = { subjects: [], assets: [] };
  state.chat = null;
  open?.dropRevision();
  state.error = null;
  state.editing = null;
  state.confirming = null;
  lastWritten = "";
}

/**
 * Open a conversation from the shelf.
 *
 * The one now open is written first, so nothing said in it is lost to the
 * switch. A card that was mid-render when the chat was last left is settled
 * against the queue's history: finished, it lands as it would have; still
 * running, it is watched again; gone, it says so.
 */
async function openSaved(id) {
  if (state.busy || state.chat?.id === id) return;
  clearTimeout(saveTimer);
  await saveNow().catch(report);
  let body;
  try {
    body = await loadChat(id);
  } catch (error) {
    return report(error);
  }
  const line = state.index.find((entry) => entry.id === id);
  if (!body) {
    state.error = t("That chat is no longer on the shelf.");
    state.index = state.index.filter((entry) => entry.id !== id);
    return open?.paint();
  }
  state.messages = body.messages;
  state.ledger = body.ledger;
  state.strip = body.strip;
  state.counts = body.counts;
  state.turn = body.turn;
  state.forks = body.forks;
  state.piece = body.piece ?? { subjects: [], assets: [] };
  open?.dropRevision();
  state.chat = { id, title: line?.title ?? "", created: line?.created ?? Date.now() };
  state.error = null;
  state.editing = null;
  state.confirming = null;
  lastWritten = JSON.stringify(pack(home()));
  for (const message of state.messages) {
    // A run's clips are the run's to say: after a restart the queue's history
    // is empty, and a clip the run landed would be called lost here.
    if (message.card?.state === "left" && !message.card.run) settle(message.card, home());
  }
  catchUp();
  if (open) {
    open.paint();
    open.log.scrollTop = open.log.scrollHeight;
    open.box.root.focus();
  }
}

/** A card that was left mid-render, against what the queue remembers. */
async function settle(card, where, removed = false) {
  if (["done", "failed"].includes(card.state)) return;
  card.home = where;
  card.state = "queued";
  card.progress = 0;
  if (!card.promptId) return fail(card, t("The render was lost when the room was closed."));
  card.stop?.();
  watchRender(card);
  let record = null;
  try {
    const response = await api.fetchApi(`/history/${card.promptId}`);
    record = response.ok ? (await response.json())?.[card.promptId] ?? null : null;
  } catch { record = null; }
  if (["done", "failed"].includes(card.state)) return;
  if (!record) {
    if (removed) {
      card.stop?.();
      return fail(card, t("cancelled"));
    }
    try {
      const status = await promptQueueState(card.promptId);
      if (!["done", "failed"].includes(card.state) && status) card.state = status;
    } catch { /* Keep watching when the queue cannot be read. */ }
    return notify();
  }
  card.stop?.();
  const status = record.status?.status_str;
  const output = Object.values(record.outputs ?? {}).find((node) => node.mmc_video || node.mmc_image);
  if (output) {
    card.takes = Object.values(record.outputs ?? {}).flatMap((node) => node.mmc_takes ?? []);
    card.isClip = Boolean(output.mmc_video);
    card.saved = (output.mmc_video ?? output.mmc_image)[0];
    card.state = "done";
    card.progress = 1;
    if (!card.entry) land(card);
    return notify();
  }
  const why = record.status?.messages?.find((m) => m[0] === "execution_error")?.[1]?.exception_message;
  return fail(card, status === "error" ? (why || t("the render failed")) : t("cancelled"));
}

function fail(card, message) {
  card.state = "failed";
  card.error = message;
  prepFailed(card);
  notify();
}

// ---- the rail ---------------------------------------------------------------

/** The three answers to "whose is this?" on the *Makes with* sheet, and
 *  what each means — `chatnode.Sync.source` says which applies. */
const SOURCE_WORD = { node: "node", machine: "this machine", chat: "this chat", defaults: "defaults" };
const SOURCE_HELP = {
  node: "The node under this chat. Change it there and the chat changes with it.",
  machine: "This ComfyUI's files, as the node picks them. One memory, shared.",
  chat: "Set here, kept for chats only. The node can be set differently.",
  defaults: "Nothing to follow, so the family's own defaults.",
};

/** What the room keeps of its own. Everything a render is otherwise made with
 *  is the nodes' — see `chatnode.js` — unless a side is pinned, in which case
 *  the copy is here too. */
function defaultRail() {
  return {
    aspect: "",
    // What makes a clip and what draws a picture. The room's own two choices,
    // not the nodes': a chat renders from its own piece.
    video_family: DEFAULT_VIDEO_FAMILY,
    still_arch: DEFAULT_STILL_ARCH,
    // Which image model changes a picture the one above cannot read — a
    // cited picture on Krea 2 or Ideogram goes here instead. "" is whichever
    // edit family this disk is complete for, which the server picks
    // (`routes/chat.machine`); the *Edits* pill sets one by hand.
    edit_arch: "",
    // The seed is the room's, not the node's: a conversation rolls or keeps
    // its own number, drawn as the simple view's die-and-mark pill. `fixed`
    // keeps it so "again, bluer" is the same noise with a different prompt;
    // `random` rolls a new one after every render.
    seed: Math.floor(Math.random() * 0xffffffff),
    seed_policy: "fixed",
    // A side's pinned row, as a blank blob of the room's family with the
    // row and the turbo switch on it — empty while the side follows the
    // node's row. See `chatnode.Sync.pin`.
    pinned_still: "",
    pinned_video: "",
    // One short edge per kind, because they are not one number: a still is
    // drawn past 1024 on every family that draws one, and a clip at the video
    // family's trained edge. Each is the family's own default until touched.
    still_edge: PRESTAGE_DEFAULT_EDGE,
    video_edge: 0,
    // How much the model may add to a prompt beyond what was said, 0 to 1.
    // 0 is the room's prompting as tuned; up from there the server appends
    // one of its fixed blocks. Read on the turn, never on the render: the
    // model's prompt is the render's prompt, and nothing rewrites it between.
    verbosity: 0,
    // How long a reply may run, in tokens — a plan line and one object, so
    // far below the refiner's rewrite budget. Mirrors `chat.REPLY_TOKENS`.
    reply_tokens: 1024,
    // How many model calls Director plans a piece in: "small", one decision
    // a call, which holds on every model; or "large", two calls, for a model
    // that can carry a whole brief at once (`director_calls.STEPS`).
    plan_steps: "small",
    // A file under the node's skills/ folder, appended to the room's own
    // prompting. Only ever appended — the room's reply contract is what turns
    // an answer into a render, so replacing it would leave nothing to queue.
    skill: "",
    // Whether a still on a family that reads a structured caption (Ideogram
    // 4.0) has that family's own magic prompt write it from the model's
    // prose — a second generation on the turn (`routes/chat._magic`) — and
    // whether that caption keeps the element boxes upstream drops.
    magic: false,
    magic_bboxes: false,
  };
}

/** The rail, loaded once from the settings and held for the page. */
function rail() {
  if (!state.rail) {
    const saved = uiSetting(SETTING, {}) ?? {};
    state.rail = { ...defaultRail(), ...saved };
    // A rail saved before the edge was split carried one number for both
    // kinds. It was the clip's — the still's default is its family's own.
    if (saved.short_edge && !saved.video_edge) state.rail.video_edge = saved.short_edge;
  }
  return state.rail;
}

function setRail(patch) {
  state.rail = { ...rail(), ...patch };
  state.railTouched = true;
  patchSettings({ [SETTING]: state.rail });
  notify();
}

/** The clip's short edge: the rail's, or the room's video family's trained
 *  edge while nobody has moved it. */
const clipEdge = (sync) => Number(rail().video_edge) || rulesFor(sync.videoFamily()).nativeShortEdge;

/** The rail as a render reads it, the clip's edge resolved. */
const railFor = (sync) => ({ ...rail(), video_edge: clipEdge(sync) });

// ---- the ledger -------------------------------------------------------------

/** What a file's handle looks like, by what kind of file it is. The prefixes
 *  are `chat._media_kind`'s and the server reads them back the same way.
 *  Not the node's `img`/`vid`/`aud`: a one-shot piece keeps its references
 *  on the shot's row under those, cast members' pictures included
 *  (`state.collapsePool`), and the row and the room's ledger meet in the
 *  model's context — so the room's handles are a namespace of their own. */
const PREFIX = { image: "pic", video: "clip", audio: "snd" };

function nextHandle(media, where = home()) {
  const prefix = PREFIX[media] ?? PREFIX.image;
  where.counts[prefix] = (where.counts[prefix] ?? 0) + 1;
  return `${prefix}-${where.counts[prefix]}`;
}

/** A handle taken off the counter earlier (a Director run reserves its clips'
 *  when Run is pressed), with the counter made sure to be past it — a chat
 *  catching up in another browser never saw the reservation. */
function reserved(handle, where) {
  const [prefix, number] = String(handle).split("-");
  where.counts[prefix] = Math.max(where.counts[prefix] ?? 0, Number(number) || 0);
  return handle;
}

/**
 * Add one made or uploaded thing to the ledger. -> its entry.
 *
 * The shape is `chat.ledger_line`'s: a handle, what kind of thing it is, its
 * shape, which turn it happened on, the file behind it and the words that
 * describe it. Nothing else travels — pixels never enter the model's context,
 * which is what makes the handle the load-bearing part.
 */
function remember({ media, kind, aspect, filename, text, turn = state.turn, handle = null }, where = home()) {
  const entry = { handle: handle ? reserved(handle, where) : nextHandle(media, where), kind, aspect: aspect || "",
                  turn, filename, text: text || "" };
  where.ledger.push(entry);
  return entry;
}

// ---- versions -----------------------------------------------------------------
//
// Taking a message back and saying it again, or asking for a reply again, used
// to cut the conversation there: everything after went, the ledger lines and
// the strip with it, and the renders were left in the output folder with
// nothing pointing at them. Now the cut is kept. What followed becomes one
// version of the conversation from that point, the new answer another, and
// the transcript shows one at a time with a way to step between them (the
// row under the message that changed — see `Room.versionsRow`).
//
// Only the version on screen is the conversation: it is what `forServer`
// sends and what the ledger offers, so a picture made in a version you
// stepped away from is never cited by the model. A version takes with it the
// ledger lines made on its turns, the strip as it left it, its turn counter
// and the splits further down it; handles are never reused, so putting one
// back can collide with nothing.
//
// Everything here works on the live arrays in place. A render in flight holds
// on to them (`home`) and files its picture into them when it lands; a
// replaced array would take the picture somewhere nobody draws. A split above
// a render in flight is refused (`Room.cuttable`), so a render never lands in
// a version that is not on screen.

/** The first turn a stretch of the transcript was said on, or null. */
function firstTurn(messages) {
  const turns = messages.map((message) => message.turn ?? message.card?.turn).filter(Boolean);
  return turns.length ? Math.min(...turns) : null;
}

/** Keep only what `keep` passes, in the same array. */
function keepIn(list, keep) {
  const kept = list.filter(keep);
  list.splice(0, list.length, ...kept);
}

/** Lift the conversation from `index` on off the live state, with what was
 *  made in it. -> the version, ready to be kept or put back. */
function takeTail(index) {
  const messages = state.messages.splice(index);
  const forks = state.forks.filter((fork) => fork.index > index);
  keepIn(state.forks, (fork) => fork.index <= index);
  const version = { messages, ledger: [], strip: [...state.strip], turn: state.turn, forks };
  const first = firstTurn(messages);
  if (first !== null) {
    version.ledger = state.ledger.filter((entry) => entry.turn >= first);
    keepIn(state.ledger, (entry) => entry.turn < first);
    const kept = new Set(state.ledger.map((entry) => entry.handle));
    keepIn(state.strip, (segment) => kept.has(segment.chat_handle));
    state.turn = first - 1;
  }
  return version;
}

/** Put a kept version back on the end of the live state. */
function putTail(version) {
  state.messages.push(...version.messages);
  // By handle: an edit re-attaches a message's files under the handles they
  // had, so the same line can be on both sides of a switch.
  const have = new Set(state.ledger.map((entry) => entry.handle));
  state.ledger.push(...version.ledger.filter((entry) => !have.has(entry.handle)));
  state.strip.splice(0, state.strip.length, ...version.strip);
  state.turn = version.turn;
  state.forks.push(...version.forks);
}

/** Keep everything from `index` on as a version, and leave the place empty
 *  for the next one. Nothing to keep past the end, so nothing happens there. */
function branch(index) {
  if (index >= state.messages.length) return;
  let fork = state.forks.find((entry) => entry.index === index);
  if (!fork) {
    fork = { index, versions: [null], at: 0 };
    state.forks.push(fork);
  }
  fork.versions[fork.at] = takeTail(index);
  fork.versions.push(null);
  fork.at = fork.versions.length - 1;
}

/** Show version `to` of a split. The one on screen is kept in its place —
 *  unless it is empty (an ask that failed, a message never sent), which is
 *  not a version of anything and is dropped. */
function switchTo(fork, to) {
  const live = takeTail(fork.index);
  if (live.messages.length) {
    fork.versions[fork.at] = live;
  } else {
    fork.versions.splice(fork.at, 1);
    if (to > fork.at) to -= 1;
  }
  putTail(fork.versions[to]);
  fork.versions[to] = null;
  fork.at = to;
  if (fork.versions.length < 2) keepIn(state.forks, (entry) => entry !== fork);
  // A version kept while one of its renders was mid-flight on a reload comes
  // back the way a reopened chat does: asked about against the queue.
  for (const message of state.messages.slice(fork.index)) {
    if (message.card?.state === "left") settle(message.card, home());
  }
}

/** The plan the server answered, with the render records the plan has now:
 *  renders land while a request is away, so the records are the ones on
 *  `now`, less any the server took off what was `sent` (an entity recast as
 *  somebody cited loses its sheet; a replan drops the old shots' clips). */
function withLanded(now, sent, answered) {
  const renders = { ...(now.renders ?? {}) };
  for (const id of Object.keys(sent.renders ?? {})) if (!(id in (answered.renders ?? {}))) delete renders[id];
  return { ...answered, renders };
}

/** The room's one line after a plan turn: what moved, said in the card's
 *  own words — beats and shots by their number on the card as it was. */
function turnWords(result, sent) {
  if (result.act === "say") return result.say || "";
  const doc = result.plan;
  if (result.act === "replan") {
    return t("Planned again: “{title}”, {seconds} seconds in {count} shots.",
             { title: doc.title, seconds: doc.seconds, count: doc.shots.length });
  }
  const row = result.row ?? "";
  const entity = doc.entities.find((e) => e.id === row);
  if (result.recast && entity) {
    return t("@{name} is now played by @{cast}, as they are in the cast.", { name: entity.name, cast: result.recast });
  }
  if (entity) return t("Changed @{name}.", { name: entity.name });
  const beat = sent.beats.findIndex((b) => b.id === row);
  if (beat >= 0) return t("Changed beat {n}.", { n: beat + 1 });
  const was = sent.shots.findIndex((s) => s.id === row) + 1;
  const now = doc.shots.findIndex((s) => s.id === row) + 1;
  if (result.act === "add") return t("Added shot {n}.", { n: now });
  if (result.act === "move") {
    return was === now ? t("Shot {n} stays where it is.", { n: now })
                       : t("Shot {was} is now shot {now}.", { was, now });
  }
  if (result.act === "remove") {
    const gone = sent.beats.findIndex((b) => b.id === row) + 1;
    if (gone) return t("Removed beat {n} and its shots.", { n: gone });
    const beats = sent.beats.length - doc.beats.length;
    return beats ? t("Removed shot {n}, and its beat with it.", { n: was }) : t("Removed shot {n}.", { n: was });
  }
  if (was) return t("Changed shot {n}.", { n: was });
  return t("Changed the title, length or look.");
}

/** The message holding the chat's plan, or null. A chat holds one live plan:
 *  the newest. A card whose plan a later brief replaced is drawn as a record
 *  and cannot be changed (`director.js`). */
function livePlan(messages = state.messages) {
  // A plan the room made unasked and the person turned down for one clip
  // stays in the transcript as a record, and is nobody's plan.
  return messages.findLast((message) => message.plan?.doc && !message.plan.dropped) ?? null;
}

/** Every message the chat holds: the transcript on screen, and every
 *  version of it the person stepped away from (`branch`). */
function everyMessage() {
  const out = [...state.messages];
  const walk = (forks) => {
    for (const fork of forks ?? []) {
      for (const version of fork.versions ?? []) {
        if (!version) continue;
        out.push(...(version.messages ?? []));
        walk(version.forks);
      }
    }
  };
  walk(state.forks);
  return out;
}

/** Whether a cast member was made by approving a Director sheet: its picture
 *  is one a prep card in the chat landed. Derived by scan rather than marked
 *  on the subject, so a member cast before this check existed reads true. */
function castFromSheet(subject, piece) {
  const handles = new Set(subject.from ?? []);
  const files = new Set((piece.assets ?? [])
    .filter((asset) => handles.has(asset.handle)).map((asset) => asset.filename).filter(Boolean));
  if (!files.size) return false;
  return everyMessage().some((message) => message.card?.prep && files.has(message.card.entry?.filename));
}

/** The last thing a stretch of the transcript made that has a picture. */
function lastPicture(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const entry = messages[i]?.card?.entry;
    if (entry?.filename && !entry.handle.startsWith(PREFIX.audio)) return entry;
  }
  return null;
}

// ---- talking to the server --------------------------------------------------

/** A user turn as the model reads it: the words, and the handles of whatever
 *  went with them. The thumbnail is the screen's; the model only ever has the
 *  ledger line, and without this it would not know that "this coat" and the
 *  `img-2` that appeared on the same turn are one thing. */
function withAttached(message) {
  const handles = (message.attached ?? []).map((entry) => `@${entry.handle}`);
  if (!handles.length) return message.text;
  return `${message.text}\n(attached: ${handles.join(", ")})`;
}

/** The conversation as the server reads it: the last few exchanges, and nothing
 *  the screen hung onto them. */
function forServer() {
  const trimmed = [];
  let exchanges = 0;
  for (let at = state.messages.length - 1; at >= 0; at -= 1) {
    const message = state.messages[at];
    // The first run's bubbles are the room's own and say nothing the model
    // should read — the machine card already tells it what is set up.
    if (message.local) continue;
    // A brief and its plan are Director's, and the turn model never reads
    // them: a brief is not a request for one render, and answering one as
    // if it were is what the plan exists to avoid.
    if (message.brief || message.plan || message.planAsk || message.planTurn || message.planReply) continue;
    if (message.role === "user") {
      exchanges += 1;
      if (exchanges > EXCHANGES) break;
    }
    trimmed.unshift(message.role === "user"
      ? { role: "user", text: withAttached(message) }
      : { role: "assistant", say: message.say ?? "",
          ...(message.action ? { action: message.action } : {}),
          // Which handle the render became, so "it" on the next line has a
          // name; a render that failed or was refused says nothing was made.
          ...(message.card?.entry ? { made: message.card.entry.handle } : {}),
          ...(message.action && !message.card?.entry && (message.bad || message.card?.state === "failed")
            ? { failed: true } : {}) });
  }
  return trimmed;
}

/** The block `chat/turn` takes as `settings`: the refiner's half of the request,
 *  assembled the way `refine.refine` assembles it, plus the room's own two
 *  families. One object, because the server reads the families off the same
 *  block it reads the backend off — see `routes/chat._rail`. */
function requestBlock(sync) {
  const current = refinerSettings();
  const bar = rail();
  return {
    backend: current.backend === "remote" ? "remote" : "local",
    model: chosenModel(current),
    device: current.chatDevice || "",
    temperature: current.temperature,
    seed: current.seed,
    max_tokens: current.maxTokens,
    eject: current.backend === "remote" && current.eject === true,
    skill: bar.skill || "",
    // Always appended. The room offers no replace, so it says so rather than
    // letting a package's own declared mode decide and be refused.
    skill_mode: bar.skill ? "add" : "",
    verbosity: Number(bar.verbosity) || 0,
    reply_tokens: Number(bar.reply_tokens) || 1024,
    plan_steps: bar.plan_steps === "large" ? "large" : "small",
    magic: bar.magic === true,
    magic_bboxes: bar.magic_bboxes === true,
    // The pill's shape: what a magic caption places its elements on where the
    // model named none (`chat.still_aspect`). Unsent, every caption was laid
    // out on the image families' default whatever the pill said.
    aspect: bar.aspect || "",
    ...sync.families(),
  };
}

/**
 * Ask the model. The door every turn of the room goes through, and the one
 * Stagehand's exchanges go through (`talk.asking`): a failure that passes by
 * itself is asked again before anybody is told, and the thinking row says so
 * meanwhile. Only for a call that decides and does nothing: a turn, a plan, a
 * plan turn. A render is queued once, by its own door.
 */
async function askModel(route, body) {
  try {
    return await asking(() => run(route, body, {
      // The token counter the refine button already shows. Only the queued
      // backend reports one: a remote call answers off the queue and ticks
      // nothing, so its absence is the honest state rather than a bar at zero.
      onProgress: (_fraction, value, max) => {
        state.tokens = { value, max };
        notify();
      },
    }), {
      onAgain: (trying) => {
        state.trying = trying;
        state.tokens = null;
        notify();
      },
    });
  } finally {
    state.trying = null;
    state.tokens = null;
  }
}

/** An aspect label as CSS: "4:3" -> "4 / 3", and the room's default where the
 *  label is not one. */
function aspectOf(label) {
  const match = /^(\d+(?:\.\d+)?)\s*[:x\/]\s*(\d+(?:\.\d+)?)$/.exec(String(label ?? ""));
  return match ? `${match[1]} / ${match[2]}` : "16 / 9";
}

// ---- watching one render ----------------------------------------------------

/**
 * Follow one queued render until it lands, updating `card` in place.
 *
 * Module-level rather than on the room, because the render outlives the
 * overlay: leaving for the editor while a six-second shot samples must not cost
 * the ledger entry. The listeners come off the moment the card settles, so a
 * conversation of twenty renders is not twenty live handlers.
 */
function watchRender(card) {
  const handle = (type, detail) => {
    if (!detail) return;
    switch (type) {
      case "progress_state": {
        if (detail.prompt_id !== card.promptId) return;
        let best = null;
        for (const entry of Object.values(detail.nodes ?? {})) {
          if (entry.state !== "running") continue;
          if (!best || (entry.max ?? 0) > (best.max ?? 0)) best = entry;
        }
        if (!best?.max) return;
        card.startedAt ??= Date.now();
        card.state = "running";
        card.progress = Math.max(0, Math.min(1, (best.value ?? 0) / best.max));
        return notify();
      }
      case "b_preview_with_metadata":
        // Core's own previewer. No prompt id on it, so it is trusted on the
        // same terms `stage.js` trusts the bare frame: the queue runs one thing
        // at a time, and while this card is the one sampling every frame on the
        // wire is this card's.
        if (card.state !== "running") return;
        card.metaFrameAt = Date.now();
        return frame(card, detail.blob);
      case "b_preview": {
        if (card.state !== "running") return;
        // Stands down while the variant that carries a node id is flowing —
        // the same picture, named.
        if (card.metaFrameAt && Date.now() - card.metaFrameAt < 2000) return;
        return frame(card, detail instanceof Blob ? detail : detail.blob);
      }
      case "kj_preview_override":
      // This pack's stand-in for it when KJNodes is not installed
      // (`livepreview.py`) — the same payload under its own name.
      case "mmc_preview": {
        // The pack's own previewer — `models.graph_preview` patches it onto
        // every render of ours and suppresses core's, so on a stock install
        // (previews off) this is the only frame that ever arrives. The queue
        // runs one thing at a time, so the running card is the one it belongs
        // to — and that is the whole of the test. The frame does name the
        // emitting node, but that name is whichever node first built the
        // previewer, not the one sampling now: ComfyUI caches a V3 node's
        // output by its inputs alone (stage.js has the why), so the same
        // weights last previewed under the pre-stage's id go on answering
        // under it here, and a card that checked the name sat blank.
        if (card.state !== "running") return;
        if (Number.isFinite(detail.total) && detail.total > 0) {
          card.progress = Math.max(0, Math.min(1, (detail.step ?? 0) / detail.total));
        }
        if (!detail.image) return notify();
        release(card);
        card.frameUrl = `data:${detail.mime || "image/jpeg"};base64,${detail.image}`;
        // With NVENC the pack encodes the step clip as video/mp4, which an
        // <img> renders as a black box.
        card.frameIsClip = (detail.mime || "").startsWith("video/");
        return notify();
      }
      case "executed": {
        if (detail.prompt_id !== card.promptId) return;
        // The takes land before the reel does — each pass is written the
        // moment it exists (`ContinuityTake`) — and the strip's line for
        // this shot is its take, not the joined piece.
        if (detail.output?.mmc_takes) card.takes = [...(card.takes ?? []), ...detail.output.mmc_takes];
        const saved = detail.output?.mmc_video?.[0] ?? detail.output?.mmc_image?.[0];
        if (!saved) return;
        card.isClip = Boolean(detail.output?.mmc_video);
        card.saved = saved;
        card.state = "done";
        card.progress = 1;
        // How long the sampler had it: from the first step reported to the
        // file, which is the number anybody comparing two renders wants,
        // rather than from the press, which counts the queue in front.
        card.landedAt = Date.now();
        if (card.startedAt) card.took = card.landedAt - card.startedAt;
        release(card);
        land(card);
        return stop();
      }
      case "execution_error":
        if (detail.prompt_id !== card.promptId) return;
        return fail(detail.exception_message || t("the render failed"));
      case "execution_interrupted":
        if (detail.prompt_id !== card.promptId) return;
        return fail(t("cancelled"));
      default:
    }
  };

  const fail = (message) => {
    card.state = "failed";
    card.error = message;
    release(card);
    stop();
    prepFailed(card);
    notify();
  };

  const listeners = CARD_EVENTS.map((name) => {
    const on = (event) => handle(name, event.detail);
    api.addEventListener(name, on);
    return () => api.removeEventListener(name, on);
  });
  const stop = () => { for (const off of listeners) off(); };
  card.stop = stop;
}

/** The last sampled frame, as something an `<img>` can show. The object URL of
 *  the frame before it is revoked here — one per step of a render otherwise
 *  leaks a blob per step for the life of the page. */
function frame(card, blob) {
  if (!blob) return;
  release(card);
  card.frameUrl = URL.createObjectURL(blob);
  notify();
}

function release(card) {
  if (card.frameUrl?.startsWith("blob:")) URL.revokeObjectURL(card.frameUrl);
  card.frameUrl = null;
  card.frameIsClip = false;
}

/**
 * A finished render becomes a line in the ledger.
 *
 * The filename is the gallery's annotated form — `"sub/name.png [output]"` —
 * which is what `media.resolve` reads on the way back in, so the next turn can
 * cite this render as a reference and the compiler finds the file.
 */
function land(card) {
  const saved = card.saved;
  const path = saved.subfolder ? `${saved.subfolder}/${saved.filename}` : saved.filename;
  // Into the conversation that asked for it, which is not always the one
  // open: see `home`. The turn is the card's own, kept on it when it was
  // queued, so a chat reopened later still numbers the render on the turn
  // that made it.
  const where = card.home ?? home();
  // A clip is a shot on the strip. The piece the server built has the kept
  // shots in front and this one last; its take is the file the ledger cites
  // and the next shot continues from, and the joined piece is what the card
  // plays. A shot with no take reported keeps the joined file, and the next
  // "after" it is refused by name rather than continued from the wrong tail.
  const segments = card.isClip ? (card.piece?.segments ?? []) : [];
  const last = segments.length - 1;
  const take = card.isClip
    ? (card.takes ?? []).find((report) => Number(report.segment) === last + 1) : null;
  const shot = take ? `${[take.subfolder, take.filename].filter(Boolean).join("/")} [output]` : null;
  card.entry = remember({
    media: card.isClip ? "video" : "image",
    kind: card.isClip ? "clip" : "still",
    aspect: card.action.aspect || card.piece?.aspect || rail().aspect,
    filename: shot ?? `${path} [${saved.type ?? "output"}]`,
    text: card.action.prompt,
    turn: card.turn ?? state.turn,
    handle: card.run?.handle ?? null,
  }, where);
  if (card.isClip && last >= 0) {
    // A shot in front of this one that landed after the piece was built (the
    // shots of a Director chain land one after another off one piece) is on
    // the strip with its take already, and that card is the one kept.
    const have = new Map(where.strip.filter((held) => held.chat_handle && held.take)
                                    .map((held) => [held.chat_handle, held]));
    const front = segments.map((segment) => have.get(segment.chat_handle) ?? segment);
    where.strip.length = 0;
    where.strip.push(...front.map((segment, index) => index !== last ? segment : {
      ...segment, chat_handle: card.entry.handle,
      ...(take ? { hold: true, take: {
        filename: shot, duration_s: Number(take.duration_s) || 0,
        ...(take.width && take.height ? { width: Number(take.width), height: Number(take.height) } : {}),
        has_audio: take.has_audio !== false,
      } } : {}),
    }));
  }
  filePrep(card, where);
  if (where.messages !== state.messages) saveNow(where).catch(report);
  notify();
}

// ---- Director's prep renders ----------------------------------------------------
//
// A sheet or an opening frame the plan needs is an ordinary render with a
// card in the transcript (`Room.prepRow`). What makes it the plan's is
// `card.prep`: the row it renders, the fingerprint `director/action` answered
// for it, and a ticket naming this render among the row's renders. Landing or
// failing, it is written onto the plan from here, at module level, for the
// same reason `land` is: a sheet that finishes while the room is closed is
// still the plan's, in the conversation it was asked for in. The ticket keeps
// a redo honest — a render the person has since asked for again lands as a
// picture in the ledger, but the plan waits for the newer one.

/** What ties a card to its plan row: `card.prep` for a prep render, the
 *  same three fields under `card.run` for a clip the run made. */
const jobOf = (card) => card?.prep ?? card?.run ?? null;

/** The message holding the plan a prep or run card renders for, or null
 *  when the plan was replaced or no longer has the row. */
function planFor(card, where = card.home ?? home()) {
  const job = jobOf(card);
  if (!job) return null;
  const message = livePlan(where.messages);
  if (!message) return null;
  // Row ids are minted per plan, so a later plan has an `s1` too: a run's
  // card files only on the plan it was run from.
  if (job.brief !== undefined && job.brief !== message.plan.doc.brief) return null;
  try {
    return D.rows(message.plan.doc).some((row) => row.id === job.row) ? message : null;
  } catch {
    return null;
  }
}

/** Whether `card` is the render its row is waiting on. */
function current(card, message) {
  const job = jobOf(card);
  return message.plan.doc.renders?.[job.row]?.ticket === job.ticket;
}

function filePrep(card, where) {
  const message = planFor(card, where);
  if (!message || !card.entry || !current(card, message)) return;
  const job = jobOf(card);
  message.plan.doc = D.land(message.plan.doc, job.row, card.entry.handle, job.mark);
}

function prepFailed(card) {
  const message = planFor(card);
  if (!message || !current(card, message)) return;
  const job = jobOf(card);
  message.plan.doc = D.fail(message.plan.doc, job.row, card.error || t("the render failed"));
}

/** A prep or run card's row and its state now, or null for any other card. */
function prepState(card) {
  const message = planFor(card);
  if (!message) return null;
  const job = jobOf(card);
  try {
    return { message, row: job.row, current: current(card, message),
             state: D.stateOf(message.plan.doc, job.row) };
  } catch {
    return null;
  }
}

// ---- Director's run ------------------------------------------------------------------
//
// The server drives a run (`routes/director.py`): it puts each clip on the
// queue as the one before lands, keeps what happened in the chat's run file,
// and says each step on the socket as `mmc_director`. What the room does
// with that is what it does with a render it queued itself — a message and a
// card per clip, the clip landed into the ledger and the strip by `land`,
// filed on the plan by `filePrep` — so after the run "make shot 3 darker" is
// an ordinary turn about an ordinary clip. Two things differ. The handle was
// reserved when Run was pressed (`Room.runPlan`) and comes with the step.
// And the card lands on the run's word rather than on `executed`, which goes
// only to the tab that queued the prompt, and that tab may be closed. A chat
// opened later asks `director/status` and lands what it missed (`catchUp`).

/** The card already in the transcript for a run step, or null. */
function runCardFor(step) {
  // By its row as well as its prompt: clips that carry straight on are one
  // render (`director_run`), so several steps share a prompt id.
  return state.messages.find((message) => message.card?.run?.ticket === step.prompt_id
                                          && message.card.run.row === step.row)?.card ?? null;
}

/** A run step's message and card, hung on the end of the conversation as the
 *  room would hang a clip it queued, and its row marked rendering on the
 *  plan it was run from. */
function runCard(step, brief) {
  const planMessage = livePlan();
  const doc = planMessage?.plan?.doc;
  const words = doc && doc.brief === brief ? D.runWords(doc, step.row) : { say: "", tag: t("Plan") };
  state.turn += 1;
  const card = {
    action: step.action, state: "queued", progress: 0, home: home(), turn: state.turn,
    shape: rail().aspect, promptId: step.prompt_id, piece: step.piece ?? null, seed: step.seed ?? null,
    run: { row: step.row, mark: step.mark, ticket: step.prompt_id, handle: step.handle, brief },
  };
  state.messages.push({ role: "assistant", say: words.say, action: step.action, card,
                        runRow: { row: step.row, tag: words.tag } });
  if (planFor(card)) {
    planMessage.plan.doc = D.note(D.start(doc, step.row, step.mark), step.row, { ticket: step.prompt_id });
  }
  return card;
}

/** One step of the run, on its card: queued (watched for progress and
 *  previews), landed, or failed. A step that failed before it was queued
 *  has no card; the plan card says why. */
function runStep(kind, step, brief) {
  if (!step?.prompt_id) return;
  const card = runCardFor(step) ?? runCard(step, brief);
  if (["done", "failed"].includes(card.state)) return;
  if (kind === "queued") {
    if (card.state === "left") card.state = "queued";
    if (!card.stop) watchRender(card);
    return;
  }
  card.stop?.();
  card.stop = null;
  release(card);
  if (kind !== "landed") return fail(card, step.error || t("the render failed"));
  card.saved = step.saved;
  card.takes = step.takes ?? [];
  card.isClip = step.clip !== false;
  card.piece = step.piece ?? card.piece;
  card.state = "done";
  card.progress = 1;
  card.landedAt = Date.now();
  if (card.startedAt) card.took = card.landedAt - card.startedAt;
  if (!card.entry) land(card);
}

/** The room's one line when a run finishes. */
function finished(planMessage) {
  const doc = planMessage?.plan?.doc;
  if (!doc) return;
  state.messages.push({
    role: "assistant", runDone: true,
    say: t("“{title}” is finished: {seconds} seconds in {count} shots. The last clip plays the whole piece.",
           { title: doc.title, seconds: doc.seconds, count: doc.shots.length }),
  });
}

/** The run as the plan card shows it: everything but the steps. */
function runSummary(run) {
  if (!run) return null;
  const { steps: _steps, ...rest } = run;
  return rest;
}

/** What the server said about a run, as it happened. */
function onRunEvent(detail) {
  if (!detail?.chat || detail.chat !== state.chat?.id) return;
  const planMessage = livePlan();
  const before = planMessage?.plan?.run?.state;
  if (planMessage?.plan && detail.run?.brief === planMessage.plan.doc.brief) {
    planMessage.plan.run = runSummary(detail.run);
  }
  if (["queued", "landed", "failed"].includes(detail.kind)) runStep(detail.kind, detail.step, detail.run?.brief);
  if (detail.kind === "state" && before === "running" && detail.run?.state === "done") finished(planMessage);
  notify();
}

let following = false;

/** Listen for runs, once for the page: a clip lands whether or not the room
 *  is open, as any render does. */
function followRuns() {
  if (following) return;
  following = true;
  api.addEventListener("mmc_director", (event) => onRunEvent(event.detail));
}

/**
 * Land what the chat's run did while the room was not looking.
 *
 * The run file has every step with what it landed as, so a clip that
 * finished while the tab was closed lands now, in order, as it would have.
 * Asking also makes this tab the one the next clip's progress goes to. A
 * run card the run no longer knows (its file was replaced) is settled
 * against the queue's history like any other card.
 */
async function catchUp() {
  const id = state.chat?.id;
  if (!id) return;
  let result = null;
  try {
    const response = await api.fetchApi(`/continuity/director/status?chat=${encodeURIComponent(id)}`
                                        + `&client_id=${encodeURIComponent(api.clientId ?? "")}`);
    result = response.ok ? (await response.json()).result ?? null : null;
  } catch { result = null; }
  if (state.chat?.id !== id) return;
  const planMessage = livePlan();
  if (result && planMessage?.plan && result.brief === planMessage.plan.doc.brief) {
    planMessage.plan.run = runSummary(result);
  }
  const steps = result?.steps ?? [];
  let landedNow = false;
  for (const step of steps) {
    if (!step.prompt_id) continue;
    const card = runCardFor(step);
    if (card && ["done", "failed"].includes(card.state)) continue;
    const kind = step.state === "landed" ? "landed" : ["queued", "building"].includes(step.state) ? "queued" : "failed";
    landedNow ||= kind === "landed";
    runStep(kind, step, result.brief);
  }
  const known = new Set(steps.map((step) => step.prompt_id));
  for (const message of state.messages) {
    if (message.card?.run && message.card.state === "left" && !known.has(message.card.promptId)) settle(message.card, home());
  }
  if (landedNow && result?.state === "done" && !state.messages.at(-1)?.runDone) finished(planMessage);
  notify();
}

/**
 * A seed mark whose cells can be changed one by one: twenty-five elements
 * rather than one SVG, so a cell that stays lit between two marks stays and
 * the rest fade. `step` moves to the next mark off `seedMarkBits`' own walk.
 */
function seedMarkCells() {
  const node = el("span", { class: "mmc-ch-mark", "aria-hidden": "true" });
  const cells = Array.from({ length: 25 }, () => node.appendChild(el("i")));
  let seed = (Date.now() >>> 0) || 1;
  const step = () => {
    const { bits, next } = seedMarkBits(seed);
    seed = next;
    const lit = new Array(25).fill(false);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) if (bits[r * 3 + c]) {
      lit[r * 5 + c] = true;
      lit[r * 5 + (4 - c)] = true;
    }
    cells.forEach((cell, i) => cell.classList.toggle("on", lit[i]));
  };
  step();
  return { node, step };
}

/** A duration as the slate says it: seconds under a minute, else minutes
 *  and seconds — "18 s", "1 m 42 s". */
function took(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  return total < 60 ? t("{n} s", { n: total })
    : t("{m} m {s} s", { m: Math.floor(total / 60), s: total % 60 });
}

/**
 * The pinned LoRAs of one family, under the model popover that chose it.
 *
 * A pin goes on every chat render made on its family, and the room has no
 * stack of its own to show it on — so without this a pin muted on a node
 * was invisible here, and one wanted off for a single chat meant a trip to
 * the canvas. One row per pin, the name its mute, the same switch the chip
 * on every node face is: a mute here is the pin's, and every stack wearing
 * it follows (`loras.setPinEnabled`). The popover stays up while it is
 * flipped; `onChange` repaints whatever counts them. Null where the family
 * wears none.
 */
function pinSection(family, onChange) {
  if (!pinsFor(family).length) return null;
  return () => {
    const section = el("div", { class: "mmc-twopass mmc-ch-pins" });
    const draw = () => {
      const pins = pinsFor(family);
      section.replaceChildren(
        el("div", { class: "mmc-pop-title mmc-ch-pins-title", text: t("Pinned LoRAs") }),
        ...pins.map((pin) => el("button", {
          class: `mmc-opt mmc-ch-pin${pin.enabled ? "" : " off"}`,
          role: "switch",
          "aria-checked": pin.enabled,
          title: pin.enabled
            ? t("{name} — on every render on this model. Click to mute it.", { name: loraBase(pin) })
            : t("{name} is muted — pinned, and out of every render on this model. Click to bring it back.",
                { name: loraBase(pin) }),
          onclick: (event) => {
            event.stopPropagation();
            setPinEnabled(pin.name, family, !pin.enabled);
            draw();
            onChange?.();
          },
        }, [
          el("span", { class: "mmc-opt-label mmc-opt-col" }, [
            el("span", { text: loraBase(pin) }),
            el("span", { class: "mmc-opt-sub", text: pin.enabled
              ? t("strength {s}", { s: Number(pin.strength ?? 1).toFixed(2) })
              : t("muted") }),
          ]),
          el("span", { class: "mmc-ch-switch" }),
        ])),
      );
    };
    draw();
    return section;
  };
}

/** What a model pill says about its family's pins: "2 LoRAs", "1/2 LoRAs"
 *  where some are muted, nothing where there are none. */
function pinCount(family) {
  const pins = pinsFor(family);
  if (!pins.length) return null;
  const on = pins.filter((pin) => pin.enabled).length;
  const text = on === pins.length
    ? (on === 1 ? t("1 LoRA") : t("{n} LoRAs", { n: on }))
    : t("{on}/{n} LoRAs", { on, n: pins.length });
  return el("span", { class: `mmc-ch-pincount${on ? "" : " off"}`, text });
}

/**
 * The blob a chat render is built over, and the node's widget values beside it.
 *
 * The chat's piece and nothing of the canvas: a blank blob of the room's
 * family, the chat's cast and their files, the family's pinned LoRAs, and the
 * sampler row and turbo switch `Sync` says the room samples on — the node's
 * while following, the room's own while pinned, the family's defaults
 * otherwise. The server writes the prompt, the citations and the shape over
 * it (`chat.video_piece`, `chat.still_piece`) and fills the weights from what
 * this machine picked.
 *
 * `arch` is the image arch the turn said a still is drawn on (`action.arch`,
 * stamped by `routes/chat._run`): the room's own, or its edit arch for a
 * picture the room's image model cannot read. The server reads the family
 * off the base that comes back, so the base has to be built for that arch
 * here — the decision is the server's, and this only carries it. An action
 * that names none (a chat saved before the field) is the room's own arch.
 */
function renderBase(sync, kind, arch = null) {
  const row = sync.row(kind, kind === "still" && PICTURE_ARCHES.includes(arch) ? arch : undefined);
  const worn = (family) => {
    const held = new Set(row.loras.map((entry) => entry.name));
    return [...pinsFor(family).filter((entry) => !held.has(entry.name)), ...row.loras];
  };
  if (kind === "still") {
    const drawn = PICTURE_ARCHES.includes(arch) ? arch : sync.stillArch();
    const blob = { ...S.emptyPreStage(), arch: drawn, loras: worn(STILL_ARCHES[drawn]), sampling: row.sampling };
    if (row.turbo) blob.turbo = { ...blob.turbo, [drawn]: { ...row.turbo } };
    return { piece: JSON.parse(S.serializePreStage(blob)), widgets: row.widgets };
  }
  const family = sync.videoFamily();
  const blob = { ...S.emptyTimeline(), family,
                 subjects: state.piece.subjects ?? [], assets: state.piece.assets ?? [],
                 loras: worn(family), sampling: row.sampling,
                 ...(row.turbo ? { turbo: { ...row.turbo } } : {}) };
  // The serializer leaves the default family unwritten and the server reads
  // the same default back; said outright so the two ends never have to agree
  // on what "unwritten" means.
  return { piece: { ...JSON.parse(S.serializeTimeline(blob)), family }, widgets: row.widgets };
}

/** The ledger as the box's "attached" list: what `@` offers first. */
function ledgerAssets() {
  const media = { still: "image", clip: "video", sound: "audio" };
  return state.ledger.map((entry) => ({
    handle: entry.handle, filename: entry.filename, kind: media[entry.kind] ?? "image",
  }));
}

/** The strip as the model is told it: each shot's handle and length. */
function stripSummary() {
  return state.strip.filter((segment) => segment.chat_handle).map((segment) => ({
    handle: segment.chat_handle, seconds: Number(segment.take?.duration_s ?? segment.duration_s) || 0,
  }));
}

// ---- the room ---------------------------------------------------------------

/**
 * Open the room.
 *
 * @param {object} [options]
 * @param {Function} [options.back]  where the wordmark goes, as every bench's
 *   does: called after the room closes. Absent means the wordmark is not a door.
 * @param {Function} options.node  the piece's node under the room;
 *   `options.preStage` the pre-stage beside it or null, `options.spawnPreStage`
 *   puts one there — see `chatnode.Sides`.
 * @returns {Promise<void>}  resolves when the room is closed
 */
export function openChat(options = {}) {
  open?.close();
  return new Promise((resolve) => {
    open = new Room(options, resolve);
    open.mount();
  });
}

class Room {
  constructor(options, resolve) {
    this.resolve = resolve;
    this.back = options.back ?? null;
    this.sync = new Sync({ ...options, rail, setRail });
    this.queue = { remaining: 0, running: false };
    this.skills = [];
    // Files picked or pasted but not yet sent. They ride the next message the
    // way an attachment does on any chat surface: shown in the composer, gone
    // from it on Enter, and in the transcript under the words they went with.
    this.pending = [];
    // The index of the message being edited, while it is — see `edit`.
    this.revising = null;
    this.firstRun = new FirstRun({
      setup: () => state.setup,
      rail, setRail, sides: this.sync,
      said: (key, ask, answer) => this.setupSaid(ask, answer),
      finish: () => this.finishSetup(),
      repaint: () => this.paint(),
      openEdge: (anchor, kind, onChange) => this.openEdge(anchor, kind, onChange),
      familyLabel: (id) => FAMILIES.find((entry) => entry.id === id)?.label ?? id,
    });
  }

  mount() {
    this.log = keepScroll(el("div", { class: "mmc-ch-log" }));
    // The node's own prompt box, over the room's things: `@` cites what the
    // conversation has made or attached and who is in its cast, `/` brings
    // in a look, somebody from the cast library or a file. A member cast here
    // lands on the chat's own piece, and the model reads the name back as the
    // citation it is. A file's chip is a control: pressing it says what the
    // file is for — a start frame, an end frame, its look.
    this.box = new PromptBox({
      placeholder: t("Ask for a picture or a shot…"),
      getState: () => ({ assets: ledgerAssets() }),
      onInput: () => this.paintSend(),
      onSubmit: () => this.send(),
      // A file out of the input folder, named in the `@` menu: staged as the
      // paperclip stages one, with its handle minted now so the chip resolves.
      onAttach: (row) => this.stage(row)?.entry?.handle ?? null,
      attachBlocked: () => null,
      getPool: () => [],
      getCast: () => state.piece.subjects ?? [],
      castFromLibrary: (member) => this.castOntoPiece(member),
      castStyle: (row) => this.castOntoPiece(styleCastMember(row, 0)),
      castVoice: (member) => this.castOntoPiece(member),
      onRefChip: (handle, chip) => this.scopeMenu(handle, chip),
      onBrowse: () => this.browse(),
    });
    this.box.root.classList.add("mmc-ch-box");
    this.box.root.addEventListener("paste", (event) => this.pasted(event), true);
    this.attachButton = el("button", {
      class: "mmc-ch-tool", title: t("Add a picture, a clip or a sound"),
      onclick: () => this.browse(),
    }, [icon("plus", 18)]);
    // Director's switch. A brief is a message like any other, so it is said
    // in the same box; what changes is what the room does with it.
    this.planButton = el("button", {
      class: "mmc-ch-tool mmc-ch-plan",
      title: t("Plan a whole piece: your next message is a brief, and the answer is a plan you can change before anything renders."),
      "aria-pressed": false,
      onclick: () => {
        state.planning = !state.planning;
        this.replacing = false;
        this.paintComposer();
        this.box.root.focus();
      },
    }, [icon("clapperboard", 16), el("span", { text: t("Plan") })]);
    this.sendButton = el("button", {
      class: "mmc-ch-send", title: t("Send"),
      onclick: () => this.send(),
    }, [icon("arrowUp", 18)]);
    this.chips = el("div", { class: "mmc-ch-chips" });
    this.pills = el("div", { class: "mmc-ch-pills" });
    // Shown while a message is being edited: what sending will do, and the
    // way out that changes nothing.
    this.revisingBar = el("div", { class: "mmc-ch-revising", hidden: true }, [
      el("span", { text: t("Editing your message. Sending keeps the old version as well.") }),
      el("button", { class: "mmc-ch-door", text: t("Cancel"), onclick: () => this.cancelRevision() }),
    ]);
    // Built once and never rebuilt. A repaint that replaced the box would take
    // the caret out of it, and the queue's `status` arrives on every step of
    // every render — which is to say, in the middle of every sentence anybody
    // types while something is sampling. The pills and chips inside it are
    // hosts that repaint on their own.
    // Shown when a brief is about to replace the chat's plan: a chat holds
    // one, and replacing it is a thing to have said yes to.
    this.replacing = false;
    this.replacingText = el("span");
    this.replacingBar = el("div", { class: "mmc-ch-revising", hidden: true }, [
      this.replacingText,
      el("button", { class: "mmc-ch-door", text: t("Replace it"), onclick: () => this.send(true) }),
      el("button", { class: "mmc-ch-door", text: t("Cancel"),
                     onclick: () => { this.replacing = false; this.paintComposer(); } }),
    ]);
    this.composer = el("div", { class: "mmc-ch-compose" }, [
      this.revisingBar,
      this.replacingBar,
      this.chips,
      this.box.root,
      el("div", { class: "mmc-ch-foot" }, [
        this.attachButton, this.planButton, this.pills, el("span", { class: "mmc-bn-gap" }), this.sendButton,
      ]),
    ]);
    this.talk = el("div", { class: "mmc-ch-talk" }, [
      this.log,
      el("div", { class: "mmc-ch-dock" }, [this.composer]),
    ]);
    this.modelHost = el("span", { class: "mmc-ch-model" });
    this.makesHost = el("span", { class: "mmc-ch-model" });
    this.titleHost = el("span", { class: "mmc-ch-title" });
    // The shelf: every conversation, and the way to a new one. Painted on its
    // own — the list changes when a chat is saved, renamed or deleted, not on
    // every step of a render.
    this.sideList = keepScroll(el("div", { class: "mmc-ch-sidelist" }));
    this.side = el("aside", { class: "mmc-ch-side" }, [
      el("div", { class: "mmc-ch-sidehead" }, [
        el("button", {
          class: "mmc-ch-new", title: t("Start a new chat"),
          onclick: () => { newChat(); if (this.narrow()) setSide(false); },
        }, [icon("plus", 16), el("span", { text: t("New chat") })]),
      ]),
      this.sideList,
    ]);
    // Under the drawer on a narrow window, so a press outside it closes it.
    this.scrim = el("div", { class: "mmc-ch-scrim", onclick: () => setSide(false) });

    this.sheet = el("div", { class: `mmc-bn${sideOpen() ? " mmc-ch-sideopen" : ""}` }, [
      el("div", { class: "mmc-bn-bar" }, [
        // The wordmark is the door, exactly as it is on every bench: the same
        // mark in the same corner, and somewhere that reads as the way out has
        // to be the way out.
        this.back
          ? el("button", {
              class: "mmc-bn-home", title: t("Back to the tools"),
              onclick: () => { this.close(); this.back(); },
            }, [
              el("span", { class: "mmc-bn-logo" }, [mark(20)]),
              el("span", { text: "Continuity" }),
              el("span", { class: "mmc-bn-caret" }, [icon("chevron", 12)]),
            ])
          : el("span", { class: "mmc-bn-mark" }, [
              el("span", { class: "mmc-bn-logo" }, [mark(20)]),
              el("span", { class: "mmc-bn-word", text: "Continuity" }),
            ]),
        el("span", { class: "mmc-bn-slash", text: "/" }),
        el("span", { class: "mmc-bn-here", text: t("Chat") }),
        this.titleHost,
        el("button", {
          class: "mmc-ch-sidetoggle", title: t("Your chats"),
          "aria-pressed": sideOpen(),
          onclick: (event) => {
            setSide(!state.side);
            event.currentTarget.setAttribute("aria-pressed", state.side);
          },
        }, [icon("panel", 17)]),
        el("span", { class: "mmc-bn-gap" }),
        // Two pills, each named for the question it answers. *Thinks with* is
        // the model that writes the prompt and how it writes; *Makes with* is
        // the files and the sampler rows a render is made with, and whose
        // they are. The composer holds only what changes from one message to
        // the next: the families, the shape, the seed.
        this.modelHost,
        this.makesHost,
        el("button", {
          class: "mmc-close", text: "✕", title: t("Close the room"),
          onclick: () => this.close(),
        }),
      ]),
      el("div", { class: "mmc-bn-room mmc-ch-room" }, [this.side, this.scrim, this.talk]),
    ]);

    this.overlay = el("div", {
      class: "mmc-overlay mmc-bn-over mmc-ch-over",
      // A file dropped anywhere in the room joins the next message — the
      // gesture is "here, look at this", and asking somebody to aim it at a
      // well in the corner is asking them to find the target first.
      ondragover: (event) => {
        if (!dragsFiles(event)) return;
        event.preventDefault();
        this.overlay.classList.add("dropping");
      },
      ondragleave: (event) => {
        if (event.target === this.overlay) this.overlay.classList.remove("dropping");
      },
      ondrop: (event) => {
        if (!dragsFiles(event)) return;
        event.preventDefault();
        this.overlay.classList.remove("dropping");
        for (const file of event.dataTransfer?.files ?? []) this.attach(file);
      },
    }, [this.sheet]);

    this.unmount = mountOverlay(this.overlay, () => this.close());
    // What else has the GPU. A local chat waits behind a render and a render
    // waits behind whatever the canvas queued first; the room says so rather
    // than spinning (§8).
    this.unwatchQueue = watchQueue((queue) => {
      const moved = queue.remaining !== this.queue.remaining
                 || queue.running !== this.queue.running;
      this.queue = queue;
      // Only the transcript, and only when the answer changed. `status` fires on
      // every step of every render; a composer rebuilt that often would close a
      // popover under the pointer once a second.
      if (moved && this.overlay.isConnected) this.paintLog();
    });
    // The rail's choices and the remembered weights both come off the settings
    // file, and the room can be opened before anything else on the page has
    // asked for it. So the rail is re-read once the file lands — unless
    // something on it has been changed since, because a choice made in the
    // first second of a room is still a choice.
    primeSettings(() => {
      if (!this.overlay.isConnected) return;
      if (!state.railTouched) state.rail = null;
      // A machine nobody has answered the three questions on gets them now,
      // as the room's own first messages — unless a conversation is already
      // under way, which a room reopened mid-page is.
      if (!rail().setup && !state.setup && !state.messages.length) this.startSetup();
      this.paint();
    });
    listSkills().then((entries) => {
      this.skills = entries;
      if (this.overlay.isConnected) this.paint();
    });
    if (!state.indexRead) readIndex();
    followRuns();
    catchUp();
    // The family's pins go on every chat render; warm the store so the first
    // render wears them too.
    loadLoraPrefs().then(() => this.pinsMoved()).catch(() => {});
    // A pin muted on a node, or here, is said on the model pills at once.
    watchPins(this, "pinsMoved");

    this.paint();
    this.box.root.focus();
  }

  /** Whether the sidebar is a drawer over the transcript rather than beside
   *  it — the stylesheet's own breakpoint, read back. */
  narrow() {
    return window.innerWidth < 960;
  }

  close() {
    if (open === this) open = null;
    this.stopThinking();
    this.unfollow?.();
    this.unwatchQueue?.();
    this.unfollow?.();
    this.unmount?.();
    this.resolve?.();
  }

  // ---- painting --------------------------------------------------------------

  paint() {
    this.paintLog();
    this.paintComposer();
    this.paintBar();
    this.paintSide();
  }

  // ---- the shelf ---------------------------------------------------------------

  /** The sidebar: a new chat, then every saved one under its day. */
  paintSide() {
    const rows = [];
    if (!state.index.length) {
      rows.push(el("p", { class: "mmc-ch-sidenote",
        text: state.indexRead ? t("Nothing saved yet. Your first message starts a chat.") : "" }));
    }
    for (const [heading, entries] of groupByDay(state.index)) {
      rows.push(el("div", { class: "mmc-ch-day", text: t(heading) }));
      for (const entry of entries) rows.push(this.sideRow(entry));
    }
    this.sideList.replaceChildren(...rows);
  }

  /** One conversation: its title, and the last thing it made. Hovering shows
   *  the two things you can do to it; the row itself opens it. */
  sideRow(entry) {
    const current = state.chat?.id === entry.id;
    if (state.editing === entry.id) return this.renameRow(entry);
    if (state.confirming === entry.id) return this.confirmRow(entry);
    const cover = entry.cover
      ? el("span", { class: "mmc-ch-cover" }, [
          el("img", { src: viewUrl(entry.cover, { preview: true }), alt: "",
                      loading: "lazy", draggable: false }),
          entry.coverKind === "clip" ? el("span", { class: "mmc-ch-coverclip" }, [icon("play", 10)]) : null,
        ].filter(Boolean))
      : el("span", { class: "mmc-ch-cover mmc-ch-nocover" });
    const busy = state.busy && !current;
    return el("div", { class: `mmc-ch-siderow${current ? " on" : ""}`, "data-id": entry.id }, [
      el("button", {
        class: "mmc-ch-sideopenbtn", disabled: busy || undefined,
        title: busy ? t("Wait for the reply before switching chats.")
             : entry.renders ? t("{count} renders", { count: entry.renders }) : entry.title,
        onclick: () => { openSaved(entry.id); if (this.narrow()) setSide(false); },
      }, [
        el("span", { class: "mmc-ch-sidetitle", text: entry.title || t("New chat") }),
        cover,
      ]),
      el("span", { class: "mmc-ch-sideacts" }, [
        el("button", {
          class: "mmc-ch-sideact", title: t("Rename"),
          onclick: (event) => { event.stopPropagation(); state.confirming = null;
                                state.editing = entry.id; this.paintSide(); },
        }, [icon("pen", 14)]),
        el("button", {
          class: "mmc-ch-sideact", title: t("Delete"),
          onclick: (event) => { event.stopPropagation(); state.editing = null;
                                state.confirming = entry.id; this.paintSide(); },
        }, [icon("trash", 14)]),
      ]),
    ]);
  }

  /** The title as a box. Enter keeps it, Escape does not, leaving does. */
  renameRow(entry) {
    const box = el("input", {
      class: "mmc-ch-sidebox", type: "text", value: entry.title, spellcheck: "false",
      onkeydown: (event) => {
        if (event.key === "Enter") { event.preventDefault(); commit(); }
        if (event.key === "Escape") { event.preventDefault(); cancel(); }
      },
      onblur: () => commit(),
    });
    let done = false;
    const cancel = () => { if (done) return; done = true; state.editing = null; this.paintSide(); };
    const commit = async () => {
      if (done) return;
      done = true;
      state.editing = null;
      const title = box.value.replace(/\s+/g, " ").trim();
      if (!title || title === entry.title) return this.paintSide();
      try {
        const line = await renameChat(entry.id, title);
        if (line) {
          entry.title = line.title;
          if (state.chat?.id === entry.id) state.chat.title = line.title;
        }
      } catch (error) {
        report(error);
      }
      this.paintSide();
      this.paintBar();
    };
    const row = el("div", { class: "mmc-ch-siderow mmc-ch-renaming" }, [box]);
    queueMicrotask(() => { box.focus(); box.select(); });
    return row;
  }

  /** The question in the row's own place, with the two answers. The renders
   *  are not touched: they are files in the output folder and this is a
   *  conversation about them. */
  confirmRow(entry) {
    const back = () => { state.confirming = null; this.paintSide(); };
    return el("div", { class: "mmc-ch-siderow mmc-ch-confirming" }, [
      el("span", { class: "mmc-ch-sidetitle", text: t("Delete this chat?"),
                   title: t("Its renders stay in the output folder.") }),
      el("span", { class: "mmc-ch-sideacts on" }, [
        el("button", {
          class: "mmc-ch-sideact mmc-ch-sidedel", text: t("Delete"),
          onclick: async () => {
            state.confirming = null;
            try {
              await deleteChat(entry.id);
            } catch (error) {
              return report(error);
            }
            state.index = state.index.filter((other) => other.id !== entry.id);
            if (state.chat?.id === entry.id) {
              // The one open: the room starts over without writing, or the
              // next autosave would put the line straight back.
              reset();
              return this.paint();
            }
            this.paintSide();
          },
        }),
        el("button", { class: "mmc-ch-sideact mmc-ch-sidekeep", text: t("Keep"), onclick: back }),
      ]),
    ]);
  }

  /** The transcript, drawn from the conversation.
   *
   *  The list is rebuilt — a render card changes as it runs, and a card patched
   *  in place while the list is also being appended to is two ways of writing
   *  the same DOM — but each message's rows are kept between paints unless
   *  what they show has changed (`rowKey`). Rebuilding every row on every
   *  step of a render meant every finished picture was a fresh <img> loading
   *  from nothing once a second: the transcript shrank, the scroll clamped,
   *  and the room jumped to the last render on each tick. The scroll is
   *  otherwise kept by `keepScroll`, and pinned to the bottom only when it
   *  was already there. */
  paintLog() {
    // The lines are the room's; keeping the ones that did not change, the
    // caret and the newest line in view is `talk.Transcript`, as it is for
    // Stagehand's window.
    this.transcript ??= new Transcript(this.log);
    const flight = this.lastInFlight();
    const drawn = this.transcript.settle(state.messages.map((message, index) => (
      { of: message, key: this.rowKey(message, index, flight), draw: () => this.messageRows(message, index, flight) })));
    const rows = [];
    if (!state.messages.length && !state.setup) rows.push(this.emptyRoom());
    rows.push(...drawn.flat());
    // Dimmed from the message being edited on: still the conversation until
    // the edit is sent. Toggled on every paint, since the rows are kept.
    drawn.forEach((nodes, index) => {
      for (const node of nodes) node.classList.toggle("mmc-ch-revised", this.revising !== null && index >= this.revising);
    });
    // Each split's row goes under the message that changed; one whose version
    // on screen is still empty — asked again and not answered — goes last.
    for (const fork of [...state.forks].sort((a, b) => b.index - a.index)) {
      const message = state.messages[fork.index];
      const row = this.versionsRow(fork, message?.role ?? "assistant", flight);
      if (!message) { rows.push(row); continue; }
      const after = rows.lastIndexOf(drawn[fork.index]?.at(-1));
      if (after < 0) rows.push(row);
      else rows.splice(after + 1, 0, row);
    }
    if (state.setup) rows.push(this.firstRun.render());
    if (state.busy) rows.push(this.thinkingRow());
    else this.stopThinking();
    if (state.error) {
      // The turn failed before there was a reply: the last message is the
      // person's, and asking again is asking it again.
      const last = state.messages.length - 1;
      const askable = last >= 0 && state.messages[last].role === "user" && !state.messages[last].local;
      rows.push(el("div", { class: "mmc-ch-msg mmc-ch-bot mmc-ch-bad" }, [failRow({
        text: state.error, cls: "mmc-ch-fail", words: "mmc-ch-said", door: "mmc-ch-door",
        again: askable ? () => this.again(last + 1) : null,
        againWords: t("Ask again"), againTitle: t("Send the same message again."),
      })]));
    }
    // A field being typed into on a plan card survives the repaint, and the
    // queue repaints on every step of every render: `put` keeps the caret.
    this.transcript.put(rows);
  }

  /** One message as its rows: what was said, and whatever hangs off it. */
  messageRows(message, index, flight) {
    const nodes = [];
    if (message.role === "user") {
      nodes.push(el("div", { class: "mmc-ch-msg mmc-ch-user" }, [
        el("div", { class: "mmc-ch-turn" }, [
          message.attached?.length
            ? el("div", { class: "mmc-ch-thumbs" }, message.attached.map((entry) => this.thumb(entry)))
            : null,
          message.brief
            ? el("span", { class: "mmc-ch-briefmark", title: t("Sent as a brief for a planned piece.") },
                 [icon("clapperboard", 12), el("span", { text: t("Plan") })])
            : null,
          message.text ? el("div", { class: "mmc-ch-said", text: message.text }) : null,
        ].filter(Boolean)),
        message.local ? null : this.acts([
          ["pen", t("Edit and send again"), () => this.edit(index)],
        ], index, flight),
      ].filter(Boolean)));
    } else {
      if (message.say) {
        nodes.push(el("div", { class: `mmc-ch-msg mmc-ch-bot${message.bad ? " mmc-ch-bad" : ""}` }, [
          // The model's words are drawn from their markdown; a failure is the
          // server's words and stays as they were written.
          message.bad
            ? el("div", { class: "mmc-ch-said", text: message.say })
            : el("div", { class: "mmc-ch-said mmc-md" }, markdown(message.say)),
          message.local ? null : this.acts([
            // A reply that refused its own render is asked to render again,
            // not to think again: the model's answer stood, the machine did not.
            ...(message.bad && message.action
              ? [["rewind", t("Try the render again"), () => this.retry(message)]] : []),
            ["turnLeft", t("Ask again from here"), () => this.again(index)],
          ], index, flight),
        ].filter(Boolean)));
      }
      if (message.offer && !livePlan()) {
        const ceiling = message.offer.ceiling;
        const why = {
          long: t("Past about 15 seconds one clip drifts. Planned as a piece, it is shots chained on the strip."),
          ceiling: t("The video model renders at most {seconds} seconds in one clip, so this one stops there. Planned as a piece, it runs the whole length.",
                     { seconds: ceiling ?? "" }),
          shots: t("You named several shots, and this is one clip. Planned as a piece, each is a shot of its own."),
        }[message.offer.why];
        nodes.push(el("div", { class: "mmc-ch-oneclip" }, [
          el("button", { class: "mmc-ch-door", text: t("Plan it as a piece"),
                         disabled: state.busy || undefined, title: why ?? null,
                         onclick: () => this.planOffered(message) }),
        ]));
      }
      if (message.plan?.held && message === livePlan()) {
        nodes.push(el("div", { class: "mmc-ch-oneclip" }, [
          el("button", { class: "mmc-ch-door", text: t("Render it as one clip"),
                         disabled: state.busy || undefined,
                         title: t("Turn the plan down and render what you asked for as a single clip. Past about 15 seconds one clip drifts more than chained shots."),
                         onclick: () => this.oneClip(message) }),
        ]));
      }
      if (message.card) nodes.push(this.renderCard(message.card, message));
      if (message.plan?.doc) nodes.push(this.planCardFor(message));
    }
    return nodes;
  }

  /**
   * The versions of the conversation from one split: the arrows, the count,
   * and a strip of what each version made, so "the snowy one" is found by
   * its picture rather than by stepping through. A version that made no
   * picture shows its number. Hovering one says what it asked.
   *
   * Kept between paints by what it shows, like a message's rows: the strip is
   * images, and rebuilding them on every step of a render reloads them.
   */
  versionsRow(fork, role, flight) {
    const can = this.cuttable(fork.index, flight);
    const takes = fork.versions.map((version) => {
      const messages = version ? version.messages : state.messages.slice(fork.index);
      const first = messages[0];
      return { picture: lastPicture(messages),
               said: (first?.role === "user" ? first.text : first?.say) ?? "" };
    });
    const key = JSON.stringify([fork.at, can, takes.map((take) => [take.picture?.filename, take.said])]);
    this.forkRows ??= new WeakMap();
    const kept = this.forkRows.get(fork);
    if (kept?.key === key) return kept.node;
    const count = fork.versions.length;
    const step = (delta, title) => el("button", {
      class: `mmc-ch-vstep${delta < 0 ? " back" : ""}`, title,
      disabled: can && fork.at + delta >= 0 && fork.at + delta < count ? null : true,
      onclick: () => this.switchVersion(fork, fork.at + delta),
    }, [icon("chevron", 13)]);
    const node = el("div", { class: `mmc-ch-msg mmc-ch-versions${role === "user" ? " mmc-ch-user" : ""}` }, [
      el("div", { class: "mmc-ch-vbar" }, [
        step(-1, t("The version before")),
        el("span", { class: "mmc-ch-vcount", text: t("{at} / {count}", { at: fork.at + 1, count }) }),
        step(1, t("The version after")),
        el("span", { class: "mmc-ch-vtakes" }, takes.map((take, index) => el("button", {
          class: `mmc-ch-vtake${index === fork.at ? " on" : ""}${take.picture ? "" : " words"}`,
          title: t("Version {n}", { n: index + 1 }) + (take.said ? ` — ${take.said}` : ""),
          disabled: can ? null : true,
          onclick: () => this.switchVersion(fork, index),
        }, [take.picture
          ? el("img", { src: viewUrl(take.picture.filename, { preview: true }), alt: "",
                        loading: "lazy", draggable: false })
          : el("span", { text: String(index + 1) })]))),
      ]),
    ]);
    this.forkRows.set(fork, { key, node });
    return node;
  }

  /** The verbs under a message, shown under the pointer. Disabled rather
   *  than hidden while the transcript cannot be cut there — a verb that
   *  comes and goes is one you cannot find. */
  acts(verbs, index, flight) {
    const can = this.cuttable(index, flight);
    return el("div", { class: "mmc-ch-acts" }, verbs.map(([glyph, title, run]) => el("button", {
      class: "mmc-ch-act", title, disabled: can ? null : true, onclick: run,
    }, [icon(glyph, 14)])));
  }

  /** Everything a message's rows show, as one string: equal means the rows
   *  standing are still right. A user turn changes only in whether it can be
   *  taken back; an assistant turn with its line and with every step of its card. */
  rowKey(message, index, flight) {
    const can = this.cuttable(index, flight);
    if (message.role === "user") return `user:${can}`;
    const card = message.card;
    return JSON.stringify([
      message.say, message.bad, message.action?.kind, can,
      message.plan && [message.plan, message === livePlan(), state.busy],
      jobOf(card) && (() => { const now = prepState(card); return now && [now.state, now.current]; })(),
      card && [card.state, card.progress, card.frameUrl, card.frameIsClip,
               card.saved, card.error, card.entry?.handle, card.isClip,
               card.state === "queued" ? this.queue.remaining : 0],
    ]);
  }

  /** What an empty room says: a question, and three answers you can take as
   *  they are. Each is a first message on its own — a picture, a clip, a
   *  picture with a shape named — not steps of one conversation: a line like
   *  "now a clip of it" is nonsense as an opener. */
  emptyRoom() {
    return el("div", { class: "mmc-ch-empty" }, [
      el("h2", { text: t("What shall we make?") }),
      el("p", { text: t("Ask for a picture or a shot. Then ask for changes.") }),
      this.tries(),
    ]);
  }

  /** The three first messages, as buttons. */
  tries() {
    const tries = [
      t("a fox in a snowy wood at dusk"),
      t("a clip of rain on a café window at night, a tram passing behind"),
      t("a portrait of an old lighthouse keeper, film still, 4:3"),
    ];
    return el("div", { class: "mmc-ch-tries" }, tries.map((line) => el("button", {
      class: "mmc-ch-try", text: line,
      onclick: () => { this.box.setValue(line); this.box.root.focus(); },
    })));
  }

  // ---- the first run -------------------------------------------------------------

  /** Ask the three questions, from the top. `again` is the gear's "Set up
   *  again": the same run over a room that was already set up, with a fresh
   *  look at the disk. */
  startSetup(again = false) {
    if (again) setRail({ setup: false });
    state.setup = freshSetup();
    state.scan = null;
    this.lookAtMachine();
    this.paint();
  }

  /** The scan lands into whichever run is open when it arrives — the room
   *  may have been closed and reopened while the folders were walked. */
  async lookAtMachine() {
    try {
      state.scan = await scanMachine();
      if (state.setup) state.setup.scan = state.scan;
    } catch (error) {
      if (state.setup) state.setup.scanError = String(error.message || error);
    }
    notify();
  }

  /** One question and its answer, as two bubbles of the room's own. */
  setupSaid(ask, answer) {
    state.messages.push({ role: "assistant", say: ask, local: true });
    state.messages.push({ role: "user", text: answer, local: true });
  }

  /** The run is over: the rail says so, and the room opens as it always
   *  does — the question, the three tries, the composer. The exchange is not
   *  kept: it was the room's, not the conversation's, and what was decided is
   *  on the pills and behind the gear, where it can be changed. "Set up again"
   *  in the gear asks the three questions afresh. */
  finishSetup() {
    setRail({ setup: true });
    state.setup = null;
    state.messages = state.messages.filter((message) => !message.local);
    this.paint();
    this.box.root.focus();
  }


  /** What the room is waiting for, said honestly. A local turn is a model on
   *  the same card the renders want, so "thinking" is a lie while it is third
   *  in a queue. The count is the tokens written so far and nothing else: the
   *  budget beside it was a limit dressed as a progress bar. */
  thinking() {
    if (state.trying && !state.tokens?.value) return againWords(state.trying);
    if (state.tokens?.value) {
      return t("Writing · {count} tokens", { count: state.tokens.value.toLocaleString() });
    }
    const ahead = Math.max(0, this.queue.remaining - 1);
    if (ahead > 0) return t("Waiting — {count} ahead on the queue", { count: ahead });
    return t("Thinking…");
  }

  /**
   * The line that stands while the model writes: the seed mark, walking.
   *
   * The ring said "busy" and nothing about whose. This is the seed pill's own
   * fingerprint — the same fifteen bits off the same xorshift — stepping
   * through the seeds it could be, each mark the next state after the last so
   * the cells drift rather than jump; in the accent, because it is the one
   * live thing on the surface. One row for the whole wait, its words updated
   * in place: a new row per token tick would restart every cell's fade.
   */
  thinkingRow() {
    if (!this.thinkingEl) {
      const mark = seedMarkCells();
      this.thinkingEl = el("div", { class: "mmc-ch-msg mmc-ch-bot" },
        [el("div", { class: "mmc-ch-said mmc-ch-thinking" },
            [mark.node, this.thinkingText = el("span")])]);
      // A person who asked for no motion gets one mark, standing.
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        this.thinkingTimer = setInterval(mark.step, 640);
      }
    }
    // The count in bold, the words around it quiet: the number is the one
    // thing on the line that moves. Split on a marker so the translated
    // sentence keeps its own word order.
    if (state.tokens?.value) {
      const [before, after] = t("Writing · {count} tokens", { count: "\u0000" }).split("\u0000");
      this.thinkingText.replaceChildren(before,
        el("b", { class: "mmc-ch-count", text: state.tokens.value.toLocaleString() }), after ?? "");
    } else {
      this.thinkingText.textContent = this.thinking();
    }
    return this.thinkingEl;
  }

  stopThinking() {
    clearInterval(this.thinkingTimer);
    this.thinkingTimer = null;
    this.thinkingEl = null;
  }

  /**
   * One render, from the moment it is queued to the file it becomes.
   *
   * The card is a plate over a row of doors. The plate turns: its front is the
   * picture, its back is the slate — the words the render was made from and
   * what made it — and the doors under it stay put on both sides, so a still
   * can be sent on while its prompt is being read. Only the plate turns, and
   * it turns inside the picture's own box, so a tall render and a wide one
   * each have a back the size of their front.
   */
  renderCard(card, message) {
    // The box has the render's shape before there is a render: the picture
    // arrives into the space it was always going to take, and a step frame of
    // another shape does not push the conversation about.
    const shape = { aspectRatio: aspectOf(card.action?.aspect ?? rail().aspect) };
    let media;
    if (card.state === "done" && card.saved) {
      const url = outputUrl(card.saved);
      media = card.isClip
        ? el("video", { class: "mmc-ch-shot", src: url, controls: true,
                        loop: true, playsinline: true, preload: "metadata" })
        : el("img", { class: "mmc-ch-shot", src: url, alt: "", draggable: false });
      // Two presses open the loupe, the gesture every finished picture in the
      // pack answers to. The source is the annotated path the loupe reads.
      media.title = t("Double-click to look closer.");
      media.ondblclick = (event) => {
        event.preventDefault();
        openLoupe({ source: this.sourceOf(card) });
      };
    } else if (card.frameUrl && card.frameIsClip) {
      media = el("video", { class: "mmc-ch-shot", src: card.frameUrl, autoplay: true,
                            loop: true, playsinline: true, preload: "metadata", style: shape });
      media.muted = true;
    } else if (card.frameUrl) {
      // One <img> for the life of the render, its src moved per step: a new
      // element per frame is a box with nothing in it until the frame decodes.
      card.frameEl ??= el("img", { class: "mmc-ch-shot", alt: "", draggable: false, style: shape });
      if (card.frameEl.src !== card.frameUrl) card.frameEl.src = card.frameUrl;
      media = card.frameEl;
    } else {
      media = el("div", { class: "mmc-ch-shot mmc-ch-blank", style: shape }, [spinner()]);
    }

    const body = [this.plate(card, media)];
    const note = card.state === "failed" ? card.error
      : card.state === "done" ? null
      : card.state === "running" ? t("Rendering…")
      : card.state === "starting" ? t("Starting…")
      : this.queue.remaining > 1
        ? t("Queued — {count} ahead", { count: this.queue.remaining - 1 })
        : t("Queued");
    if (note) body.push(el("div", { class: `mmc-ch-note${card.state === "failed" ? " mmc-ch-bad" : ""}`,
                                    text: note }));
    if (card.state === "running" || card.state === "queued") {
      body.push(el("div", { class: "mmc-ch-bar" },
                   [el("span", { class: "mmc-ch-fill",
                                 style: { width: `${Math.round((card.progress ?? 0) * 100)}%` } })]));
    }
    if (card.state === "failed") {
      body.push(el("div", { class: "mmc-ch-doors" }, [
        el("span", { class: "mmc-bn-gap" }),
        el("button", {
          class: "mmc-ch-door", text: t("Try again"),
          title: t("The same request again, on the nodes as they are set now."),
          disabled: state.busy || null,
          onclick: () => this.retry(message),
        }),
      ]));
    }
    if (card.state === "running" || card.state === "queued") {
      // The one door out of a render that has not landed. Queued, the job
      // comes off the queue untouched; running, the sampler is interrupted —
      // the same call the shell's Cancel makes.
      body.push(el("div", { class: "mmc-ch-doors" }, [
        el("span", { class: "mmc-bn-gap" }),
        el("button", {
          class: "mmc-ch-door mmc-ch-cancel", text: t("Cancel"),
          title: card.state === "queued"
            ? t("Take this render off the queue.")
            : t("Stop this render where it is."),
          onclick: () => this.cancel(card),
        }),
      ]));
    }
    if (card.entry && card.isClip && (card.piece?.segments?.length ?? 0) > 1) {
      body.push(el("div", { class: "mmc-ch-note", text: t("Shot {n} of the strip — the clip plays all {n}.", {
        n: card.piece.segments.length }) }));
    }
    if (card.entry) {
  
      const send = (role, label, title) => el("button", {
        class: "mmc-ch-door mmc-ch-sendon", text: t(label),
        title: t(title),
        onclick: () => this.sendOn(card, role),
      });
      body.push(el("div", { class: "mmc-ch-doors" }, [
        el("button", {
          class: "mmc-ch-handle", text: `@${card.entry.handle}`,
          title: t("Cite this in what you say next."),
          onclick: () => this.cite(card.entry),
        }),
        el("span", { class: "mmc-bn-gap" }),
        // A still goes into the next message as a chip that says what it is
        // for — `@pic-2:start` — which is the one way anything reaches a chat
        // render. A clip has no frame to be, so it has only its handle.
        ...(card.isClip ? [] : [
          send("start", "→ start", "Cite this still as the next clip's start frame"),
          send("end", "→ end", "Cite this still as the next clip's end frame"),
          send("ref", "→ ref", "Cite this still as a reference"),
        ]),
        // The render to this machine's Downloads, which is the only way it
        // reaches a laptop driving a box through a tunnel. Under the path
        // the loupe reads, so the file is the one on screen.
        card.saved && el("button", {
          class: "mmc-ch-door mmc-ch-save", title: t("Download this render."),
          onclick: () => download(this.sourceOf(card).path),
        }, [icon("download", 14)]),
        card.prep ? null : el("button", {
          class: "mmc-ch-door", text: t("Retake"),
          title: t("The same request again, on a new seed."),
          onclick: () => this.retake(card),
        }),
      ].filter(Boolean)));
    }
    const prep = this.prepDoors(card, message);
    if (prep) body.push(prep);
    return el("div", { class: "mmc-ch-msg mmc-ch-bot" },
                 [el("div", { class: "mmc-ch-card" }, body)]);
  }

  /**
   * What a prep render's card adds: the plan row it belongs to, and the two
   * things the person does with it — Approve, or Redo on a new seed. Only on
   * the render its row is waiting on; an earlier take, or one whose plan has
   * gone, is an ordinary picture with a note saying so.
   */
  prepDoors(card, message) {
    if (card.run) {
      // A clip the run made: its row, and whether the plan has moved on
      // since. It is redone by running again, not from here.
      const now = card.state === "done" ? prepState(card) : null;
      return el("div", { class: "mmc-ch-doors" }, [
        el("span", { class: "mmc-dr-for", text: message.runRow?.tag || t("Plan") }),
        now?.current && now.state === "stale"
          ? el("span", { class: "mmc-ch-note", text: t("Out of date: the plan changed since. Run renders it again.") })
          : null,
      ].filter(Boolean));
    }
    if (!card.prep || card.state !== "done") return null;
    const now = prepState(card);
    const tag = el("span", { class: "mmc-dr-for", text: message.prep?.tag || t("Plan") });
    if (!now) {
      return el("div", { class: "mmc-ch-doors" }, [
        tag, el("span", { class: "mmc-ch-note", text: t("Its plan has been replaced.") })]);
    }
    if (!now.current) {
      return el("div", { class: "mmc-ch-doors" }, [
        tag, el("span", { class: "mmc-ch-note", text: t("An earlier take; the plan uses a newer one.") })]);
    }
    const redo = el("button", {
      class: "mmc-ch-door", text: t("Redo"),
      title: t("Make it again on a new seed. The new picture needs approving."),
      disabled: state.busy || now.message.plan.making ? true : null,
      onclick: () => this.redoPrep(message),
    });
    const word = { approved: t("Approved"), stale: t("Out of date: the plan changed since.") }[now.state];
    return el("div", { class: "mmc-ch-doors" }, [
      tag,
      el("span", { class: "mmc-bn-gap" }),
      word ? el("span", { class: `mmc-dr-verdict ${now.state}`, text: word }) : null,
      redo,
      now.state === "pending"
        ? el("button", {
            class: "mmc-ch-door mmc-dr-approve", text: t("Approve"),
            title: t("Use this picture in the piece."),
            onclick: () => this.approvePrep(message),
          })
        : null,
    ].filter(Boolean));
  }

  /** The turning part of a card: the picture on the front, the slate on the
   *  back, and the one button that turns it. Which side is up is the card's
   *  own memory, so a repaint mid-render does not turn it back. */
  plate(card, media) {
    const turned = Boolean(card.turned);
    const plate = el("div", { class: `mmc-ch-plate${turned ? " turned" : ""}` }, [
      el("div", { class: "mmc-ch-face mmc-ch-front" }, [media]),
      el("div", { class: "mmc-ch-face mmc-ch-back" }, [this.slate(card, media)]),
    ]);
    const button = el("button", {
      class: "mmc-ch-flip", "aria-pressed": String(turned),
      title: turned ? t("Back to the picture") : t("What made this"),
      onclick: () => {
        card.turned = !card.turned;
        plate.classList.toggle("turned", card.turned);
        // A moment of light across the plate while it turns, taken off once
        // the turn is over so the resting card carries no sheen.
        plate.classList.add("turning");
        setTimeout(() => plate.classList.remove("turning"), 520);
        button.setAttribute("aria-pressed", String(card.turned));
        button.title = card.turned ? t("Back to the picture") : t("What made this");
        button.replaceChildren(icon(card.turned ? "image" : "flip", 15));
      },
    }, [icon(turned ? "image" : "flip", 15)]);
    plate.append(button);
    return plate;
  }

  /**
   * The back of a card: what was written on the back of a print.
   *
   * The words first and largest — the prompt the model wrote, which is what
   * the sampler read. Where the magic prompt wrote a caption from them, the
   * caption is what the sampler read, and it follows the words folded, laid
   * out to be read rather than minified. Then the facts, in the pack's
   * readout mono: what made it, how long it took, its length, its size, its
   * seed, what it opened from and when it landed. The size is the file's
   * own, read off the picture when it decodes rather than off any number the
   * request carried.
   */
  slate(card, media) {
    let caption = null;
    if (card.action?.caption) {
      let shown = card.action.caption;
      try { shown = JSON.stringify(JSON.parse(shown), null, 2); } catch { /* shown as sent */ }
      caption = el("details", { class: "mmc-ch-caption" }, [
        el("summary", { text: t("Caption") }),
        el("pre", { text: shown }),
      ]);
    }
    const prompt = el("div", { class: "mmc-ch-prompt" }, [
      el("p", { text: card.action?.prompt || "" }),
      ...(caption ? [caption] : []),
      // The words, and the caption written from them, each on its own button.
      ...(card.action?.prompt || card.action?.caption ? [el("div", { class: "mmc-copy-row" }, [
        ...(card.action?.prompt ? [copyDoor(t("Copy prompt"), card.action.prompt)] : []),
        ...(card.action?.caption ? [copyDoor(t("Copy caption"), card.action.caption)] : []),
      ])] : []),
    ]);
    const facts = [];
    const fact = (key, value, cls) => {
      const dd = el("dd", { class: cls || null, text: value });
      facts.push(el("dt", { text: key }), dd);
      return dd;
    };
    // Off the piece the server built, which a card that is still starting
    // does not have yet — and `stillFamily` throws on an arch it does not
    // know, which an absent one is.
    const still = !card.isClip && card.action?.kind === "still";
    const family = !card.piece ? null
      : still ? (STILL_ARCHES[card.piece.arch] ? stillFamily(card.piece.arch).label : null)
      : videoFamily(card.piece.family).label;
    if (family) fact(t("made with"), family);
    if (card.state === "done" && card.took != null) fact(t("took"), took(card.took), "mmc-ch-took");
    else if (card.state === "running" && card.startedAt) {
      fact(t("running"), t("{time} · {percent}%", { time: took(Date.now() - card.startedAt),
                                                     percent: Math.round((card.progress ?? 0) * 100) }),
           "mmc-ch-took");
    }
    if (card.isClip || card.action?.kind === "video") {
      const take = card.takes?.at(-1);
      const seconds = Number(take?.duration_s) || Number(card.action?.seconds) || null;
      if (seconds) fact(t("length"), t("{n} s", { n: seconds }));
    }
    const size = fact(t("size"), "—");
    const measure = () => {
      const w = media.naturalWidth || media.videoWidth, h = media.naturalHeight || media.videoHeight;
      if (w && h) size.textContent = `${w} × ${h} · ${card.action?.aspect ?? card.piece?.aspect ?? ""}`.replace(/ · $/, "");
    };
    measure();
    if (media.tagName === "IMG") media.addEventListener("load", measure, { once: true });
    else if (media.tagName === "VIDEO") media.addEventListener("loadedmetadata", measure, { once: true });
    if (card.seed != null) fact(t("seed"), String(card.seed));
    const assets = card.isClip || card.action?.kind !== "still"
      ? card.piece?.segments?.at(-1)?.assets ?? []
      : (card.piece?.refs ?? []).map((ref) => ({ ...ref, role: "reference" }));
    const roles = { first_frame: t("start frame"), last_frame: t("end frame"), reference: t("reference") };
    for (const asset of assets) {
      if (asset?.handle) fact(t("from"), `@${asset.handle} · ${roles[asset.role] ?? asset.role}`);
    }
    if (card.landedAt) fact(t("landed"), new Date(card.landedAt).toLocaleString(undefined, {
      hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }));
    return el("div", { class: "mmc-ch-slate" }, [prompt, el("dl", { class: "mmc-ch-facts" }, facts)]);
  }

  /** A finished card's file, in the shape the loupe and the piece take it —
   *  the annotated path the gallery uses, so nothing is copied. */
  sourceOf(card) {
    const saved = card.saved;
    const folder = saved.subfolder ? `${saved.subfolder}/` : "";
    return { path: `${folder}${saved.filename} [${saved.type || "output"}]`,
             kind: card.isClip ? "video" : "image" };
  }

  /** One attached thing in a message: the picture, and the handle the model
   *  knows it by. Pressing it cites it — the same door the render card has. */
  thumb(entry) {
    const shown = entry.handle.startsWith(PREFIX.audio) ? null : entry.filename;
    return el("button", {
      class: "mmc-ch-thumb", title: `@${entry.handle} · ${entry.text}`,
      onclick: () => this.cite(entry),
    }, [
      shown
        ? el("img", { src: viewUrl(shown, { preview: true }), alt: "",
                      loading: "lazy", draggable: false })
        : el("span", { class: "mmc-ch-sound" }, [icon("audio", 18)]),
      el("span", { class: "mmc-ch-tag", text: `@${entry.handle}` }),
    ]);
  }


  /** The composer's changing parts: whether it can be used, what is waiting
   *  to go with the next message, and the three choices a message is made
   *  against. */
  paintComposer() {
    // Closed while the first run is being answered: a message sent before the
    // room has a model to think with is a message answered with a refusal.
    const asking = Boolean(state.setup);
    this.revisingBar.hidden = this.revising === null;
    this.box.root.contentEditable = state.busy || asking ? "false" : "true";
    this.box.root.classList.toggle("mmc-ch-off", state.busy || asking);
    this.box.root.dataset.placeholder = asking ? t("Answer above first")
      : state.planning ? t("Describe the piece: what happens, how long, the mood…")
      : livePlan() ? t("Say what to change in the plan, or ask about it…")
      : t("Ask for a picture or a shot…");
    this.planButton.setAttribute("aria-pressed", String(state.planning));
    this.planButton.disabled = asking;
    this.replacingBar.hidden = !this.replacing;
    if (this.replacing) {
      this.replacingText.textContent = t("This chat already has a plan, “{title}”. A new brief replaces it.",
                                         { title: livePlan()?.plan.doc.title ?? "" });
    }
    this.paintSend();
    this.chips.hidden = !this.pending.length;
    this.chips.replaceChildren(...this.pending.map((asset) => this.chip(asset)));
    if (asking) {
      const answered = Object.keys(state.setup.answers).length;
      this.pills.replaceChildren(el("span", { class: "mmc-ch-setupnote",
        text: t("Setting up · {n} of {all}", { n: answered, all: 3 }) }));
      return;
    }
    this.paintPills();
  }

  /** A file waiting in the composer: its picture, the handle it already has
   *  — minted when it was staged, so the sentence can cite it — and a way to
   *  change your mind, which takes the handle back out of the ledger. */
  chip(asset) {
    const shown = asset.kind === "audio" ? null : asset.path;
    return el("div", { class: "mmc-ch-chip", title: `@${asset.entry.handle} · ${asset.name || asset.path}` }, [
      shown
        ? el("img", { src: viewUrl(shown, { preview: true }), alt: "", draggable: false })
        : el("span", { class: "mmc-ch-sound" }, [icon("audio", 18)]),
      el("button", {
        class: "mmc-ch-unchip", title: t("Remove"),
        onclick: () => this.unstage(asset),
      }, [icon("close", 11)]),
    ]);
  }

  /** Whether there is anything to send. */
  paintSend() {
    const asking = Boolean(state.setup);
    this.sendButton.disabled = state.busy || asking
      || (!this.box.getValue().trim() && !this.pending.length);
  }

  /**
   * Somebody — or a look, or a voice — cast onto the piece from the box's
   * menus. Onto the shelf rather than the shot's row, whatever shape the
   * piece is in: the room's render replaces the row with the conversation's
   * card, and the row's own handles are the ledger's to mint. The piece is
   * committed — written to the node, or saved as the room's copy — so the
   * member is there for the render and there on the node's own shelf.
   */
  castOntoPiece(member) {
    const subject = castIntoPiece(member, state.piece, { pool: true });
    if (!subject) return null;
    notify();
    return subject.handle;
  }

  // ---- the choices ------------------------------------------------------------

  /** The bar's two changing things: which chat this is, and the model's name. */
  paintBar() {
    const title = state.chat?.title || "";
    this.titleHost.replaceChildren(...(title ? [
      el("span", { class: "mmc-bn-slash", text: "/" }),
      el("button", {
        class: "mmc-ch-titlebtn", text: title, title: t("Rename this chat"),
        onclick: () => { state.confirming = null; state.editing = state.chat.id;
                         if (!state.side) setSide(true); this.paintSide(); },
      }),
    ] : []));
    const current = refinerSettings();
    const local = current.backend !== "remote";
    const model = chosenModel(current);
    this.modelHost.replaceChildren(el("button", {
      class: "mmc-ch-modelpill",
      title: model
        ? (local
            ? t("{model}, inside ComfyUI. Turns what you say into a prompt.", { model })
            : t("{model}, on your server. Turns what you say into a prompt.", { model }))
        : t("No model chosen yet. Nothing can turn what you say into a prompt until one is."),
      onclick: (event) => openThinker(event.currentTarget, {
        rail, setRail, skills: () => this.skills, onChange: () => this.paint(),
      }),
    }, [
      icon("brain", 15),
      el("span", { class: "mmc-ch-pillkey", text: t("Thinks with") }),
      el("span", { class: `mmc-ch-modelname${model ? "" : " mmc-ch-pill-off"}`,
                   text: model ? thinkerName(current) : t("choose a model") }),
      icon("chevron", 12),
    ]));
    // What the render is made with, said by whose it is: the node's, or a
    // count of the rows this chat keeps for itself. The one word that was
    // invisible before — a chat quietly on rows of its own while the node
    // was being tuned — is on the bar.
    const own = this.sync.ownCount();
    this.makesHost.replaceChildren(el("button", {
      class: "mmc-ch-modelpill",
      title: t("The files and the sampler rows a render is made with, and whose each one is."),
      onclick: (event) => this.openMakes(event.currentTarget),
    }, [
      icon("gear", 15),
      el("span", { class: "mmc-ch-pillkey", text: t("Makes with") }),
      el("span", { class: "mmc-ch-modelname", text: own
        ? (own === 1 ? t("1 row of its own") : t("{n} rows of its own", { n: own }))
        : t("the node's rows") }),
      icon("chevron", 12),
    ]));
  }

  /** A pin's record changed — here or on a node: the pills count them. */
  pinsMoved() {
    if (this.overlay?.isConnected) this.paintPills();
  }

  /** What a message is made against, in the composer's foot: which model
   *  draws a picture, which changes one where that model cannot, which makes
   *  a clip, and the shape — all the room's own. Size and the sampler rows
   *  are behind the gear: they are set once and left. */
  paintPills() {
    const bar = rail();
    const rules = rulesFor(this.sync.videoFamily());
    const label = bar.aspect || rules.aspects[0]?.[0] || "";
    const ratio = rules.aspects.find(([name]) => name === label)?.[1] ?? 16 / 9;
    const arch = this.sync.stillArch();
    const edit = this.sync.editArch();
    const family = this.sync.videoFamily();
    const repaint = () => this.paintPills();
    this.pills.replaceChildren(...[
      el("button", {
        class: "mmc-ch-pill", title: t("Which model draws a picture."),
        onclick: (event) => openChoicePopover(event.currentTarget, {
          title: t("Image model"),
          options: PICTURE_ARCHES, value: arch,
          label: (which) => t(S.PRESTAGE_ARCH_LABEL[which]),
          onPick: (which) => this.sync.moveStill(which),
          extra: pinSection(STILL_ARCHES[arch], repaint),
        }),
      }, [icon("image", 14), el("span", { text: t(S.PRESTAGE_ARCH_LABEL[arch]) }),
          pinCount(STILL_ARCHES[arch])].filter(Boolean)),
      // Only where the image model reads a cited picture through an edit LoRA
      // or an edit checkpoint: one whose own weights edit has nothing to hand
      // off, and the pill would be a choice about nothing. Picking the image
      // model itself keeps its pictures on it. "" is the pack's default edit
      // family where the disk is complete for it, else whichever is, else the
      // image model — decided on the server per turn (`chat.pick_edit_family`),
      // and said here by name.
      S.PRESTAGE_REFS[arch]?.needsLora && el("button", {
        class: "mmc-ch-pill",
        title: t("Which model changes a picture you cite. The image model does it with an edit LoRA or an edit checkpoint; pick it here to keep the picture on it."),
        onclick: (event) => openChoicePopover(event.currentTarget, {
          title: t("Edits with"),
          options: ["", ...EDIT_ARCHES], value: edit,
          label: (which) => (which ? t(S.PRESTAGE_ARCH_LABEL[which])
            : t("Auto: {family} if ready",
                { family: t(FAMILIES.find((entry) => entry.id === DEFAULT_EDIT_FAMILY)?.label ?? DEFAULT_EDIT_FAMILY) })),
          onPick: (which) => setRail({ edit_arch: which }),
          // The auto edit family is the server's pick, per turn: there is no
          // one family's pins to show until one is chosen.
          extra: edit ? pinSection(STILL_ARCHES[edit], repaint) : null,
        }),
      }, [icon("pen", 14), el("span", { text: edit ? t(S.PRESTAGE_ARCH_LABEL[edit]) : t("Edits: auto") }),
          edit ? pinCount(STILL_ARCHES[edit]) : null].filter(Boolean)),
      el("button", {
        class: "mmc-ch-pill", title: t("Which model makes a clip."),
        onclick: (event) => openChoicePopover(event.currentTarget, {
          title: t("Video model"),
          options: offeredFamilies(family), value: family,
          label: (which) => t(S.FAMILY_LABEL[which] ?? which),
          onPick: (which) => this.sync.moveVideo(which),
          extra: pinSection(family, repaint),
        }),
      }, [icon("video", 14), el("span", { text: t(S.FAMILY_LABEL[family] ?? family) }),
          pinCount(family)].filter(Boolean)),
      el("button", {
        class: "mmc-ch-pill", title: t("Aspect Ratio"),
        onclick: (event) => {
          // The popover writes onto a piece; this is the rail's field wearing
          // a piece's names, read back when it commits. Every family here
          // offers the same shapes, so the video family's list serves.
          const target = { family: this.sync.videoFamily(), aspect: label };
          openAspectPopover(event.currentTarget, target, () => setRail({ aspect: target.aspect }));
        },
      }, [aspectGlyph(ratio, 14), el("span", { text: label })]),
      // The simple view's pill over the rail's two fields. `widgets.seed` is
      // only asked whether it exists; nothing was queued through a widget, so
      // there is no last seed to offer and the ghost never draws.
      ...seedPill({
        widgets: { seed: true },
        value: (name, fallback) => {
          if (name === "seed") return Number(bar.seed) || 0;
          if (name === "control_after_generate") return bar.seed_policy === "random" ? "randomize" : "fixed";
          return fallback;
        },
        set: (name, value) => {
          if (name === "seed") setRail({ seed: value });
          else if (name === "control_after_generate") setRail({ seed_policy: value === "fixed" ? "fixed" : "random" });
        },
      }),
    ].filter(Boolean));
  }

  /**
   * The short-edge slider for one kind — the pack's own control, alone.
   *
   * Two of these, because a picture and a clip are drawn on different canvases
   * with different ceilings: the still's is the pre-stage's for the room's
   * still arch (most image families share one block; MiniMax H3 Image runs at
   * 4-20 MP), the clip's is the video family's. The node's
   * resolution popover carries a second section — two passes, a finishing
   * backend — that the room's blob does not send, so it is not offered here.
   */
  openEdge(anchor, kind, onChange) {
    const bar = rail();
    const label = bar.aspect || "16:9";
    const still = kind === "still";
    const rules = still ? null : rulesFor(this.sync.videoFamily());
    const ratio = still ? null : (rules.aspects.find(([name]) => name === label)?.[1] ?? 16 / 9);
    const arch = still ? this.sync.stillArch() : null;
    const canvas = still ? preStageCanvas(arch) : null;
    const mark = still ? canvas.default_short_edge : rules.nativeShortEdge;
    const target = { short_edge: still ? preStageEdgeFor(arch, Number(bar.still_edge) || mark) : clipEdge(this.sync) };
    const size = () => {
      if (still) {
        const { width, height } = resolvedPreStage({ arch, aspect: label, short_edge: target.short_edge });
        return [width, height];
      }
      return resolveCanvas(ratio, target.short_edge, rules);
    };
    const body = edgeSlider({
      min: still ? canvas.min_short_edge : rules.minShortEdge,
      max: still ? canvas.max_short_edge : rules.maxShortEdge,
      step: still ? canvas.multiple : rules.multiple,
      value: target.short_edge, mark, markLabel: still ? "default" : "native",
      apply: (edge) => { target.short_edge = edge; },
      describe: () => {
        const [width, height] = size();
        const over = !still && target.short_edge > mark;
        return {
          size: `${width} × ${height}`,
          warn: over,
          note: still
            ? (target.short_edge === mark
                ? t("The image families' default. Higher is slower and sharper.")
                : t("Short edge of the picture. Higher is slower and sharper."))
            : over
              ? t("Above the trained {edge} px short edge — off-distribution, not just slower.",
                  { edge: mark })
              : target.short_edge === mark
                ? t("Native. What the open weights were trained at.")
                : t("{ratio}× smaller short edge than native — faster, softer.",
                    { ratio: (mark / target.short_edge).toFixed(1) }),
        };
      },
      commit: () => onChange(target.short_edge),
    });
    const pop = el("div", { class: "mmc-pop mmc-slider" }, [body]);
    document.body.appendChild(pop);
    placeNear(pop, anchor);
    dismissable(pop);
  }

  /**
   * The *Makes with* sheet: what a render is made with, and whose each
   * setting is.
   *
   * Two sections, one per kind — the family the composer's pill chose, and
   * under it the files it loads and the row it samples on — each line with a
   * badge saying whose it is (`chatnode.js` says the three words). The files
   * are this machine's: the same `settings.weights` block the node reads,
   * changed through the node's own weights popover, so a machine set up once
   * is set up for its chats and there is no second place to set it. The row
   * is the node's until the chat takes one of its own, and a row of the
   * chat's own is drawn here with the node's own pills. Redrawn in place on
   * every change, and whenever either node redraws.
   */
  openMakes(anchor) {
    const pop = el("div", { class: "mmc-pop mmc-ch-makes" });
    const draw = () => {
      const bar = rail();
      const change = (patch) => { setRail(patch); draw(); };
      const sizePill = (kind) => el("button", {
        class: "mmc-pill mmc-ch-value",
        title: kind === "still" ? t("The short edge a picture is drawn at.") : t("The short edge a clip is sampled at."),
        onclick: (event) => this.openEdge(event.currentTarget, kind,
                                          (edge) => change({ [`${kind}_edge`]: edge })),
      }, [icon("res", 16), el("span", { text: `${kind === "still" ? bar.still_edge : clipEdge(this.sync)}p` })]);
      const badge = (source) => el("span", {
        class: `mmc-ch-src mmc-ch-src-${source}`, text: t(SOURCE_WORD[source]), title: t(SOURCE_HELP[source]),
      });
      const act = (text, title, onclick) => el("button", { class: "mmc-ch-do", text, title, onclick });
      // The badge leads the value, so the eye finds whose it is at the same
      // place on every line before it reads what it is; the line's one
      // action sits at the right end of that first row. A row of the chat's
      // own — the node's pills — takes the whole width under them.
      const line = (label, value, source, action = null, under = null) => el("div", { class: "mmc-ch-line" }, [
        el("span", { class: "mmc-ch-k", text: label }),
        el("span", { class: "mmc-ch-v" }, [
          badge(source),
          ...(typeof value === "string" ? [el("span", { class: "mmc-ch-sum", text: value })] : []),
          ...(action ? [action] : []),
          ...(typeof value === "string" ? [] : [value]),
          ...(under ? [el("span", { class: "mmc-ch-under", text: under })] : []),
        ]),
      ]);

      const side = (kind) => {
        const still = kind === "still";
        const familyId = still ? STILL_ARCHES[this.sync.stillArch()] : this.sync.videoFamily();
        const familyLabel = still
          ? t(S.PRESTAGE_ARCH_LABEL[this.sync.stillArch()]) : t(S.FAMILY_LABEL[familyId] ?? familyId);
        const files = this.filesOf(kind);
        const source = this.sync.source(kind);
        const own = source === "chat";
        const rowEl = own ? (still ? this.sync.pictureRow(draw) : this.sync.clipRow(draw)) : null;
        return [
          el("div", { class: "mmc-ch-gearhead" }, [
            el("span", { class: "mmc-ch-gearkind", text: still ? t("Pictures") : t("Clips") }),
            el("span", { class: "mmc-ch-gearfamily", text: familyLabel }),
            el("span", { class: "mmc-bn-gap" }), sizePill(kind),
          ]),
          line(t("Files"), files.text, "machine",
               act(t("Change"), t("The same weights popover the node has, over the same memory."),
                   (event) => this.openFiles(kind, event.currentTarget, draw)),
               files.missing),
          line(t("Samples"), own ? rowEl : this.sync.summary(kind), source,
               own
                 ? act(t("Follow the node again"),
                       t("Drop this chat's own row. The node's row, or the family's defaults, samples again."),
                       () => { this.sync.follow(kind); draw(); this.paintBar(); })
                 : act(t("Set for chats"),
                       t("Give chats a row of their own, started from this one. The node keeps its row and can be set differently."),
                       () => { this.sync.takeOwn(kind); draw(); this.paintBar(); }),
               own ? t("Speed-ups stay the node's: they are about this machine, not this chat.")
                   : this.sync.reason(kind)),
        ];
      };

      pop.replaceChildren(
        ...side("still"),
        el("div", { class: "mmc-ch-rule" }),
        ...side("video"),
        el("div", { class: "mmc-ch-rule" }),
        el("div", { class: "mmc-ch-legend" }, [
          el("span", {}, [badge("node"), el("span", { text: " " + t("the node under this chat; moves when it moves") })]),
          el("span", {}, [badge("machine"), el("span", { text: " " + t("files on this ComfyUI; the node loads the same") })]),
          el("span", {}, [badge("chat"), el("span", { text: " " + t("set here, for chats only") })]),
        ]),
        el("div", { class: "mmc-ch-line mmc-ch-line-foot" }, [
          el("span", { class: "mmc-ch-k", text: t("First run") }),
          el("span", { class: "mmc-ch-v" }, [act(t("Set up again"),
            t("Ask the three questions the room opened with again, with a fresh look at what is on this disk."),
            () => { pop.close(); this.startSetup(true); })]),
        ]),
      );
    };
    draw();
    document.body.appendChild(pop);
    placeNear(pop, anchor, { above: false });
    // A node redrawing is a row that may have moved under the pointer — a
    // switch thrown from a pill the editor owns, an arch swapped.
    const unwatch = this.sync.watch(() => { if (pop.isConnected) draw(); });
    pop.close = dismissable(pop, unwatch);
  }

  /**
   * The files a side's family loads, as this machine remembers them ->
   * `{text, missing}`: how many of its slots are picked, and which required
   * ones are not. Read off the same memory the node fills its empty rows
   * from (`models.adoptWeights`, `settings.weights`), so what the sheet says
   * is what a render would load.
   */
  filesOf(kind) {
    if (kind === "still") {
      const state = this.stillWeightsState();
      const arch = state.arch;
      const fields = S.PRESTAGE_FIELDS[arch];
      const picked = fields.filter((field) => state.models[arch][field]).length;
      const missing = S.missingPreStageModels(state).map((field) => t(S.PRESTAGE_FIELD_LABEL[field]));
      return {
        text: t("{picked} of {total} picked", { picked, total: fields.length }),
        missing: missing.length ? t("Missing: {files}. The render is refused without them.", { files: missing.join(", ") }) : null,
      };
    }
    const piece = this.clipWeightsPiece();
    const family = S.pieceFamily(piece);
    const fields = S.modelFields(family);
    const label_ = S.modelLabels(family);
    const picked = fields.filter((field) => piece.models[field]).length;
    const routed = S.routedCheckpoints(piece.models, S.timelineCheckpoints(piece));
    const missing = S.missingModels(piece.models, S.requiredModels(routed, false, family), family)
      .map((field) => t(label_[field]));
    return {
      text: t("{picked} of {total} picked", { picked, total: fields.length }),
      missing: missing.length ? t("Missing: {files}. The render is refused without them.", { files: missing.join(", ") }) : null,
    };
  }

  /** A blank pre-stage on the chat's image arch, its files filled from this
   *  machine's memory — what the node's own weights popover edits. */
  stillWeightsState() {
    const state = S.emptyPreStage();
    state.arch = this.sync.stillArch();
    const remembered = rememberedWeights();
    S.adoptRememberedPreStage(state.models, remembered);
    // The pins too: this state *is* the machine's memory, and a pick in the
    // popover writes the side back whole (`rememberStillWeights`), so a side
    // read without them would forget them on the next pick.
    state.models[state.arch].devices = S.parsePreStageDevices(
      remembered?.[S.preStageFamilyId(state.arch)]?.devices, state.arch);
    return state;
  }

  /** A blank piece on the chat's video family, its files filled the way a
   *  fresh node's are. */
  clipWeightsPiece() {
    const piece = { ...S.emptyTimeline(), family: this.sync.videoFamily() };
    adoptWeights(piece);
    // The machine's pins, for `stillWeightsState`'s reason: a pick here writes
    // the block back whole, and `adoptWeights` fills files only.
    const family = S.pieceFamily(piece);
    piece.models.devices = S.parseModels(rememberedWeights()?.[family] ?? {}, family).devices;
    return piece;
  }

  /** The node's own weights popover, over this machine's memory. Every pick
   *  in it is remembered for the family (`rememberWeights`,
   *  `rememberStillWeights`), which is exactly what the chat renders from —
   *  and what the next node on that family starts from. */
  openFiles(kind, anchor, redraw) {
    if (kind === "still") {
      const state = this.stillWeightsState();
      const io = { value: (name, fallback) => fallback, set: () => {} };
      new PreStageRow({ state, widgetIO: () => io, commit: redraw }).openWeights(anchor);
      return;
    }
    const piece = this.clipWeightsPiece();
    openWeightsPopover(anchor, {
      piece, models: piece.models, checkpoints: S.timelineCheckpoints(piece),
      onChange: redraw, face: false,
    });
  }

  /** Put a handle in the box. Citing is how an edit is asked for, and the
   *  handle on a thumbnail is what there is to press. */
  cite(entry) {
    this.box.root.focus();
    this.box.insertChip(entry.handle);
  }

  // ---- the turn ---------------------------------------------------------------

  /**
   * Send what is in the composer: the words, and whatever was attached.
   *
   * The attachments become ledger lines first, on this turn, and the message
   * that goes to the server names them — the model has to know that "this
   * coat" and `img-2` are the same thing, and it cannot see the thumbnail. A
   * message of attachments alone is remembered and shown but asks nothing:
   * a file that now exists is a thing to talk about on the next turn, not a
   * turn.
   */
  async send(replace = false) {
    const text = this.box.getValue().trim();
    if ((!text && !this.pending.length) || state.busy || state.setup) return;
    // A brief, when the Plan switch is on — or when the room just asked the
    // brief's questions, since the answer is the brief's and nothing else.
    const asked = state.messages.at(-1)?.planAsk;
    const brief = Boolean(text) && (state.planning || Boolean(asked));
    // "run it", "go" or /run while the plan is ready is the Run button
    // (§5.5), said rather than pressed. Nothing goes to the model.
    if (!brief && !this.pending.length && RUN_WORDS.test(text) && livePlan()) {
      const planMessage = livePlan();
      if (D.canRun(planMessage.plan.doc) && D.runSteps(planMessage.plan.doc).length) {
        this.box.setValue("");
        return this.runPlan(planMessage);
      }
    }
    // While the chat holds a plan, what is said is said about it (§5.4 of
    // the spec): a plan turn, which edits a row, plans again, or answers.
    const planTurn = Boolean(text) && !brief && Boolean(livePlan());
    if (brief && !asked && !replace && this.revising === null && livePlan()) {
      this.replacing = true;
      return this.paintComposer();
    }
    this.replacing = false;
    // An edit is sent as a new version from where the edited message stood.
    if (this.revising !== null) {
      const at = this.revising;
      this.revising = null;
      if (!this.cuttable(at)) return this.paint();
      branch(at);
    }
    this.box.setValue("");
    state.turn += 1;
    state.error = null;
    // The attachments were remembered when they were staged, under the turn
    // this message was going to be; they are that turn's now, and the words
    // they went with are their description where they had none of their own.
    const attached = this.pending.map((asset) => {
      const entry = asset.entry;
      entry.turn = state.turn;
      if (!entry.text || entry.text === (asset.name || asset.path)) entry.text = text || entry.text;
      if (!state.ledger.includes(entry)) state.ledger.push(entry);
      return entry;
    });
    this.pending = [];
    state.messages.push({ role: "user", text, attached, turn: state.turn,
                          ...(brief ? { brief: true } : {}), ...(planTurn ? { planTurn: true } : {}) });
    if (!text) return this.paint();
    await this.ask();
  }

  /** Ask the model about the conversation as it stands, and hang its answer
   *  — and the render it asked for — on the end of it. */
  async ask() {
    const last = state.messages.at(-1);
    if (last?.role === "user" && last.brief) return this.askPlan(last);
    if (last?.role === "user" && last.planTurn && livePlan()) return this.askPlanTurn(last);
    state.busy = true;
    state.error = null;
    this.paint();

    let turn;
    try {
      turn = await askModel("/continuity/chat/turn", {
        messages: forServer(),
        ledger: state.ledger,
        strip: stripSummary(),
        // The chat's own piece, for its cast: the names the person can write
        // with the `@` menu, which the model has to be told and the validator
        // has to accept (`chat.cast_entries`).
        piece: state.piece,
        settings: requestBlock(this.sync),
      });
    } catch (error) {
      state.tokens = null;
      state.busy = false;
      state.error = String(error.message || error);
      return notify();
    }
    state.tokens = null;
    state.busy = false;

    // Longer than one shot holds well, longer than the family renders, or
    // several shots named (`director.wants_plan`): the clip still renders as
    // asked — with the Plan switch off this is the refiner, and it does not
    // start a project by itself — and the answer carries a door to plan the
    // same message as a piece instead.
    const message = { role: "assistant", say: turn.say || "",
                      ...(turn.plan && last?.role === "user"
                        ? { offer: { why: turn.plan, ceiling: turn.ceiling ?? null } } : {}) };
    state.messages.push(message);
    notify();
    if (turn.action) await this.queueRender(turn.action, message);
    notify();
  }

  // ---- planning a piece ------------------------------------------------------------

  /**
   * Plan the brief `message` holds, and hang the plan — or the brief call's
   * questions — on the end of the conversation.
   *
   * One request, however many model calls the plan takes: the server runs the
   * brief, basics, beats, entities and every beat's shots inside one job
   * (`routes/director.py`) and answers the way a turn does, so the wait is the
   * same thinking row with the same token count. A brief that answers the
   * room's questions is sent beside the brief it answers, and is planned
   * without asking again.
   */
  async askPlan(message) {
    state.busy = true;
    state.error = null;
    this.paint();
    const at = state.messages.indexOf(message);
    const asked = state.messages[at - 1]?.planAsk;
    let result;
    try {
      result = await askModel("/continuity/director/plan", {
        brief: asked ? asked.brief : withAttached(message),
        ...(asked ? { answer: withAttached(message) } : {}),
        ledger: state.ledger,
        piece: state.piece,
        settings: requestBlock(this.sync),
      });
    } catch (error) {
      state.tokens = null;
      state.busy = false;
      state.error = String(error.message || error);
      return notify();
    }
    state.tokens = null;
    state.busy = false;
    if (!result.plan) {
      state.messages.push({ role: "assistant", say: (result.questions ?? []).join("\n"),
                            planAsk: { brief: result.brief } });
      return notify();
    }
    const doc = result.plan;
    state.messages.push({
      role: "assistant",
      say: t("A plan for “{title}”: {seconds} seconds in {count} shots. Press anything on it to change it.",
             { title: doc.title, seconds: doc.seconds, count: doc.shots.length }),
      plan: { doc, warnings: result.warnings ?? [] },
    });
    notify();
  }

  /**
   * "Plan it as a piece": the message the offer answered is sent again as a
   * brief, and its plan lands at the end of the chat. The clip the turn
   * rendered stays where it is. The offer goes once taken.
   */
  async planOffered(answer) {
    if (state.busy) return;
    const at = state.messages.indexOf(answer);
    const asked = state.messages.slice(0, at).findLast((message) => message.role === "user");
    if (!asked?.text) return;
    delete answer.offer;
    state.turn += 1;
    const brief = { role: "user", text: asked.text, attached: asked.attached ?? [], turn: state.turn,
                    brief: true };
    state.messages.push(brief);
    notify();
    await this.askPlan(brief);
  }

  /**
   * "Render it as one clip": the plan the room made unasked is turned down,
   * and the clip the turn asked for is rendered as the turn would have. The
   * plan stays on screen as a record but is no longer the chat's, so what is
   * said next is an ordinary turn again.
   */
  async oneClip(planMessage) {
    const plan = planMessage.plan;
    const action = plan?.held;
    if (!action || state.busy) return;
    delete plan.held;
    plan.dropped = true;
    state.turn += 1;
    const message = { role: "assistant", say: t("As one clip, then.") };
    state.messages.push(message);
    notify();
    await this.queueRender(action, message);
    notify();
  }

  /** One row of the plan changed on its card. The server holds the change to
   *  the rules a model's reply is held to (`director.edit`) and answers the
   *  plan, or the sentence it refused it in, which the card shows. */
  async editPlan(message, row, fields) {
    const plan = message.plan;
    if (!plan || plan.pending) return;
    plan.pending = true;
    plan.error = null;
    notify();
    const sent = plan.doc;
    try {
      const result = await run("/continuity/director/edit", { plan: sent, row, fields });
      plan.doc = withLanded(plan.doc, sent, result.plan);
    } catch (error) {
      plan.error = String(error.message || error);
    }
    plan.pending = false;
    notify();
  }

  /** A shot added, taken out or moved from the card's own buttons
   *  (`director/arrange`): the server's rules, the card's words. */
  async arrangePlan(message, op, fields) {
    const plan = message.plan;
    if (!plan || plan.pending) return;
    plan.pending = true;
    plan.error = null;
    notify();
    const sent = plan.doc;
    try {
      const result = await run("/continuity/director/arrange", { plan: sent, op, ...fields });
      plan.doc = withLanded(plan.doc, sent, result.plan);
    } catch (error) {
      plan.error = String(error.message || error);
    }
    plan.pending = false;
    notify();
  }

  /**
   * What the person said while a plan is open, about the plan.
   *
   * The server decides what it asks — one row changed, the piece planned
   * again, or a question — and answers the changed plan, or the answer
   * (`routes/director.py`, `director/turn`). The plan is changed where it
   * stands, on its card; the room says in one line what moved. A change to a
   * picture already made comes back as an action for the edit path, queued
   * here as a prep render of that row: a new candidate to approve again.
   */
  async askPlanTurn(message) {
    const planMessage = livePlan();
    const plan = planMessage.plan;
    state.busy = true;
    state.error = null;
    plan.error = null;
    this.paint();
    const sent = plan.doc;
    let result;
    try {
      result = await askModel("/continuity/director/turn", {
        plan: sent,
        text: withAttached(message),
        ledger: state.ledger,
        piece: state.piece,
        settings: requestBlock(this.sync),
      });
    } catch (error) {
      state.tokens = null;
      state.busy = false;
      state.error = String(error.message || error);
      return notify();
    }
    state.tokens = null;
    state.busy = false;
    if (result.plan) {
      plan.doc = withLanded(plan.doc, sent, result.plan);
      const warnings = result.warnings ?? [];
      plan.warnings = result.act === "replan" ? warnings : [...(plan.warnings ?? []), ...warnings];
    }
    state.messages.push({ role: "assistant", say: turnWords(result, sent), planReply: true });
    notify();
    if (result.render) await this.prepRow(planMessage, result.render.row, { answer: result.render });
    notify();
  }

  planCardFor(message) {
    return D.planCard(message.plan, {
      live: message === livePlan(),
      busy: state.busy,
      edit: (row, fields) => this.editPlan(message, row, fields),
      arrange: (op, fields) => this.arrangePlan(message, op, fields),
      make: () => this.makePieces(message),
      run: () => this.runPlan(message),
      stop: () => this.stopRun(message),
      picture: (handle) => {
        const entry = state.ledger.find((line) => line.handle === handle);
        return entry?.filename ? viewUrl(entry.filename, { preview: true }) : null;
      },
      family: (id) => (id ? t(FAMILIES.find((entry) => entry.id === id)?.label ?? id) : ""),
    });
  }

  // ---- prep: what the plan needs, made for approval ---------------------------------

  /**
   * *Make the missing pieces*: every prep row that is ready, one render each.
   *
   * Ready is `director.prep_steps`: not made, failed or gone stale, with
   * everything it cites approved — so the first press makes the sheets, and
   * the opening frames wait for a second, after the faces they cite have been
   * looked at. Queued one after another, each with its own card.
   */
  async makePieces(planMessage) {
    const plan = planMessage.plan;
    if (plan.making || state.busy) return;
    plan.making = true;
    plan.error = null;
    notify();
    try {
      for (const row of D.prepSteps(plan.doc)) {
        if (!(await this.prepRow(planMessage, row))) break;
      }
    } finally {
      plan.making = false;
      notify();
    }
  }

  /**
   * One prep row, rendered: the server answers the chat action the row
   * becomes and the fingerprint it lands under (`director/action`), the row
   * is marked rendering, and the action is queued as any turn's is, as a
   * message of its own. -> whether it was queued.
   *
   * A still is stamped against the rail as it is now (`over.again`), which
   * is what puts the room's still family on it: the plan never picks one.
   */
  async prepRow(planMessage, row, { seed, answer } = {}) {
    const plan = planMessage.plan;
    // A plan turn that changed a picture already made hands its action in:
    // the edit path's, citing the old picture (`director.change_action`).
    if (!answer) {
      try {
        answer = await run("/continuity/director/action", { plan: plan.doc, row });
      } catch (error) {
        plan.error = String(error.message || error);
        notify();
        return false;
      }
    }
    const ticket = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    plan.doc = D.note(D.start(plan.doc, row, answer.mark), row, { ticket });
    const words = D.prepWords(plan.doc, row);
    state.turn += 1;
    const message = { role: "assistant", say: words.say, prep: { row, tag: words.tag } };
    state.messages.push(message);
    notify();
    await this.queueRender(answer.action, message, {
      again: answer.action.kind === "still",
      prep: { row, mark: answer.mark, ticket },
      ...(seed !== undefined ? { seed } : {}),
    });
    notify();
    return true;
  }

  /** The prep render on `message`, made again on a new seed, as a new card. */
  async redoPrep(message) {
    const planMessage = planFor(message.card ?? { prep: message.prep });
    if (!planMessage || state.busy) return;
    planMessage.plan.error = null;
    await this.prepRow(planMessage, message.prep.row, { seed: Math.floor(Math.random() * 0xffffffff) });
  }

  /**
   * The person approves a prep render.
   *
   * A place or a thing needs nothing more: its shots cite its picture by
   * handle (`director._resolve`). A person becomes a member of the chat's
   * cast under the entity's name, with the sheet as their picture, which is
   * how every shot that names them cites them. A member of that name the
   * plan did not cast is somebody else's, and is not overwritten: the
   * person is told to rename one or cite the other. One the plan cast
   * itself, from an earlier take of the sheet, is replaced.
   */
  approvePrep(message) {
    const card = message.card;
    const planMessage = planFor(card);
    if (!planMessage || !card?.entry) return;
    const plan = planMessage.plan;
    let doc = plan.doc;
    try {
      const row = D.rows(doc).find((r) => r.id === card.prep.row);
      const entity = row?.kind === "sheet" ? doc.entities.find((e) => e.id === row.entity) : null;
      if (entity?.kind === "person") {
        const refused = this.castSheet(entity, card.entry, doc.renders?.[row.id]?.cast);
        if (refused) {
          plan.error = refused;
          return notify();
        }
        doc = D.note(doc, row.id, { cast: entity.name });
      }
      plan.doc = D.approve(doc, card.prep.row);
      plan.error = null;
    } catch (error) {
      plan.error = String(error.message || error);
    }
    notify();
  }

  /** `entity`'s approved sheet onto the chat's piece as a cast member. ->
   *  the sentence that refused it, or null. `ours` is the name the plan last
   *  cast this entity as. */
  castSheet(entity, entry, ours) {
    const piece = state.piece;
    piece.subjects ??= [];
    const taken = piece.subjects.find((subject) => subject.handle === entity.name);
    // A member Director cast from a sheet — this plan's earlier take, a plan
    // this one replaced, or the version of the brief the person stepped away
    // from — is the plan's own, and the newer sheet takes its place. Only
    // somebody cast another way is somebody else's.
    if (taken && ours !== entity.name && !castFromSheet(taken, piece)) {
      return t("@{name} is already somebody in this chat's cast. Rename them on the plan, or cite @{name} to use them as they are.",
               { name: entity.name });
    }
    if (taken) {
      // The earlier take, and the picture only it was built from.
      piece.subjects = piece.subjects.filter((subject) => subject !== taken);
      const still = new Set(piece.subjects.flatMap((subject) => subject.from ?? []));
      piece.assets = (piece.assets ?? []).filter((asset) =>
        !(taken.from ?? []).includes(asset.handle) || still.has(asset.handle));
    }
    const subject = castIntoPiece({
      handle: entity.name, takes: "person", description: entity.description,
      files: [{ filename: entry.filename, kind: "image", slot: "from" }],
    }, piece, { pool: true });
    if (subject?.handle === entity.name) return null;
    if (subject) piece.subjects = piece.subjects.filter((other) => other !== subject);
    return t("@{name} could not be added to the cast.", { name: entity.name });
  }

  // ---- the run ---------------------------------------------------------------------

  /**
   * Run the plan: every clip not yet rendered, one after another, on the
   * server (`director/run`), which carries on with the tab closed.
   *
   * The room hands over what a clip is built from, as it would for a clip
   * it queued: the plan, the ledger, the strip, the chat's piece, the rail
   * and the base. And it reserves a handle per clip off its own counter,
   * so the clips the run makes are numbered in the chat's sequence and
   * nothing the room makes meanwhile can take their numbers. The server
   * rehearses the whole piece before queueing anything, and a clip that
   * would not render is refused here, in its words, on the plan card.
   */
  async runPlan(planMessage) {
    const plan = planMessage.plan;
    if (plan.starting || plan.run?.state === "running" || state.busy) return;
    const todo = D.runSteps(plan.doc);
    if (!D.canRun(plan.doc) || !todo.length) return;
    const where = home();
    plan.starting = true;
    plan.error = null;
    notify();
    const handles = D.runHandles(plan.doc).map((step) => nextHandle(step.media, where));
    const bar = railFor(this.sync);
    const base = renderBase(this.sync, "video");
    base.widgets.seed = Number(bar.seed) || 0;
    try {
      // The chat must be on the shelf before its clips can land into it
      // from a later visit: the run file names it.
      await saveNow(where);
      const result = await run("/continuity/director/run", {
        chat: where.chat.id, plan: plan.doc, ledger: state.ledger, strip: state.strip,
        piece: state.piece, rail: bar, base, handles,
      });
      plan.run = runSummary(result);
    } catch (error) {
      plan.error = String(error.message || error);
    } finally {
      plan.starting = false;
      notify();
    }
  }

  /** Stop the run: the clip on the queue is taken off it or interrupted, and
   *  what landed stays. Run carries on from there. */
  async stopRun(planMessage) {
    const plan = planMessage.plan;
    if (!state.chat?.id) return;
    plan.stopping = true;
    notify();
    try {
      const result = await run("/continuity/director/stop", { chat: state.chat.id });
      if (result) plan.run = { ...runSummary(result), stopping: true };
    } catch (error) {
      plan.error = String(error.message || error);
    } finally {
      plan.stopping = false;
      notify();
    }
  }

  // ---- going back ----------------------------------------------------------------
  //
  // A conversation is not all or nothing. A message can be taken back and
  // said differently, a reply can be asked for again, a render that failed
  // can be tried again — each from where it happened. What came after is not
  // dropped but kept as a version (see "versions" above): it was an answer to
  // what is being changed, so it leaves the conversation the model reads, and
  // stays a step away on screen.

  /** Whether the transcript can be cut at `index`: not while the model is
   *  writing, and not above a render still in flight. `flight` is
   *  `lastInFlight()`, passed in by a paint that asks for every row. */
  cuttable(index, flight = this.lastInFlight()) {
    if (state.busy) return false;
    return index > flight;
  }

  /** The index of the last message whose render is still on the queue, or -1. */
  lastInFlight() {
    return state.messages.findLastIndex((message) =>
      message.card && !["done", "failed"].includes(message.card.state));
  }

  /** Take a message back into the composer, with what went with it. Nothing
   *  is cut yet: the message and what followed it are dimmed until it is
   *  sent, which keeps them as a version and starts a new one (`branch`), or
   *  until Cancel, which leaves the conversation as it was. */
  edit(index) {
    if (!this.cuttable(index)) return;
    const message = state.messages[index];
    this.revising = index;
    // The attachments come back under the handles they had — the sentence
    // cites them by those, and they are still in the ledger until the send
    // cuts. Copies, because sending stamps its turn and words onto an entry,
    // and the originals belong to the version being kept.
    const media = Object.fromEntries(Object.entries(PREFIX).map(([kind, prefix]) => [prefix, kind]));
    this.pending = (message.attached ?? []).map((entry) => ({
      path: entry.filename, name: entry.filename.split("/").pop(),
      kind: media[entry.handle.split("-")[0]] ?? "image", entry: { ...entry },
    }));
    this.box.setValue(message.text ?? "");
    // A brief taken back is sent as a brief again unless the switch is
    // turned off.
    state.planning = Boolean(message.brief);
    this.paint();
    this.box.root.focus();
  }

  /** Leave an edit without sending it: the composer empties and the
   *  conversation is as it was. */
  cancelRevision() {
    if (this.revising === null) return;
    this.dropRevision();
    this.box.setValue("");
    this.paint();
  }

  /** Forget an edit in progress, writing nothing — the conversation under it
   *  changed (another chat opened, a version switched). */
  dropRevision() {
    if (this.revising === null) return;
    this.revising = null;
    this.pending = [];
  }

  /** Ask again from the reply at `index`: it and what followed it are kept
   *  as a version, and the model answers the same message afresh. */
  async again(index) {
    if (!this.cuttable(index)) return;
    this.dropRevision();
    branch(index);
    state.error = null;
    await this.ask();
  }

  /** Show another version of the conversation from a split. */
  switchVersion(fork, to) {
    if (to < 0 || to >= fork.versions.length || to === fork.at) return;
    if (!this.cuttable(fork.index)) return;
    this.dropRevision();
    switchTo(fork, to);
    state.error = null;
    notify();
  }

  /** The same action on the same reply, after a render that failed. A prep
   *  render is asked for again through its row, which answers its action
   *  afresh: what it cites may have changed since. */
  async retry(message) {
    if (message.prep) return this.redoPrep(message);
    // A run's clip is made again by running again, which carries on from the
    // first clip not yet rendered — this one.
    if (message.runRow) {
      const planMessage = livePlan();
      return planMessage ? this.runPlan(planMessage) : undefined;
    }
    if (state.busy || !message.action) return;
    message.bad = false;
    if (message.said !== undefined) message.say = message.said;
    await this.queueRender(message.action, message, { again: true, shape: message.shape });
    notify();
  }

  /**
   * Queue one render and hang a card off the turn that asked for it.
   *
   * Through `run`, the same door the turn goes through, so a `{result}` and
   * a `{problem}` are read the one way. The card exists from the first
   * moment, so the wait for the queue has somewhere to show.
   *
   * The render is the chat's own piece asked for this — see `renderBase` —
   * and the seed is the room's own: kept, or rolled on after the render the
   * way the frontend's control rolls a widget after a queue.
   *
   * `{problem}` is the assistant's line verbatim — a duration off the frame
   * grid, a checkpoint nobody picked — and is a bubble rather than an error: the model asked for something the
   * machine cannot do, which is a thing to say back, not a failure of the room.
   *
   * `over.again` is a render asked for again — Retake, Try again. A still's
   * action carries the image model the turn stamped on it, and the pills may
   * have moved since, so it is stamped again for the rail as it is now
   * (`routes/chat._stamp`) before the base is built for it. A clip needs
   * nothing: its base reads the video family off the rail here.
   *
   * The shape follows the pill the same way, but only where the pill moved:
   * `over.shape` is the rail's aspect when the replayed take was made. An
   * "aspect" the model wrote because it was asked for portrait stays on a
   * retake under an unmoved pill; a moved pill is the newer word, so the
   * action's aspect goes, and with it a caption laid out on the old shape.
   */
  async queueRender(action, message, over = {}) {
    const bar = railFor(this.sync);
    const kind = action.kind === "still" ? "still" : "video";
    if (over.shape !== undefined && over.shape !== bar.aspect) {
      const { caption: _laidOut, ...rest } = action;
      action = { ...rest, aspect: null };
    }
    message.action = action;
    message.shape = bar.aspect;
    const card = { action, state: "starting", progress: 0, home: home(), turn: state.turn,
                   shape: bar.aspect, ...(over.prep ? { prep: over.prep } : {}) };
    message.card = card;
    notify();

    // The refusal goes under the model's own line, which is kept apart so a
    // second try does not stack a second refusal under the first. A prep
    // render refused before it queued is a failed row on the plan, as one
    // that failed on the queue is.
    const said = (line) => {
      if (card.prep) {
        card.error = line;
        prepFailed(card);
      }
      message.card = null;
      message.said ??= message.say;
      message.say = [message.said, line].filter(Boolean).join("\n\n");
      message.bad = true;
    };
    let answer;
    if (over.again && kind === "still") {
      try {
        answer = await run("/continuity/chat/again", {
          action, ledger: state.ledger, strip: stripSummary(), piece: state.piece,
          settings: requestBlock(this.sync),
        });
      } catch (error) {
        return said(String(error.message || error));
      }
      action = answer.action;
      message.action = card.action = action;
    }
    const base = renderBase(this.sync, kind, action.arch);
    base.widgets.seed = over.seed ?? (Number(bar.seed) || 0);
    card.seed = base.widgets.seed;
    try {
      answer = await run("/continuity/chat/render", {
        action, ledger: state.ledger, strip: state.strip, rail: bar, base,
        piece: state.piece,
      });
    } catch (error) {
      return said(String(error.message || error));
    }
    if (!answer || answer.problem) return said(answer?.problem || t("the server queued nothing"));
    if (over.seed === undefined && bar.seed_policy === "random") {
      setRail({ seed: Math.floor(Math.random() * 0xffffffff) });
    }
    card.promptId = answer.prompt_id;
    card.piece = answer.piece;
    card.state = "queued";
    watchRender(card);
  }

  /** The same request again, on a new seed. A turn of its own, so the model
   *  reads it as one more thing it made and "bluer" after it is a delta on the
   *  take you were looking at. The rail's seed is not moved: a retake is a
   *  different roll of this request, not a change of what the room samples on. */
  async retake(card) {
    const message = { role: "assistant", say: t("Another take, on a new seed.") };
    state.turn += 1;
    state.messages.push(message);
    notify();
    await this.queueRender(card.action, message,
                           { again: true, shape: card.shape,
                             seed: Math.floor(Math.random() * 0xffffffff) });
    notify();
  }

  /**
   * A finished still, into the composer as what the next clip is to make of
   * it: `@pic-2:start`, `@pic-2:end`, or a plain reference.
   *
   * A chip and nothing else. The message is the only road into a chat
   * render, so a door that wrote onto a node behind the room would be a
   * door onto nothing; this one puts the citation where the person can see
   * it, change it (press the chip) or delete it before sending.
   */
  sendOn(card, role) {
    if (!card.entry) return;
    this.box.root.focus();
    this.box.insertChip(card.entry.handle, role);
  }

  /** What a cited file is for, asked on its chip: the roles a clip gives a
   *  picture, then the scopes the reference card offers. The server's
   *  `chat.scopes_for` is the same list, and refuses anything else by name. */
  scopeMenu(handle, chip) {
    const media = { pic: "image", clip: "video", snd: "audio" }[handle.split("-")[0]] ?? "image";
    const options = media === "image"
      ? ["", "start", "end", "ref", "style", "person", "object", "scene", "action"]
      : media === "video"
        ? ["", "ref", "camera", "continue", "style", "person", "object", "scene", "action"]
        : ["", "voice", "music", "ambience", "copy"];
    const label = (scope) => ({
      "": t("the whole thing"), start: t("start frame"), end: t("end frame"), ref: t("a reference"),
      style: t("its look"), person: t("who is in it"), object: t("a thing in it"), scene: t("where it is"),
      action: t("the action"), camera: t("the camera move"), continue: t("carry on from it"),
      voice: t("the voice"), music: t("the music"), ambience: t("the room tone"), copy: t("the sound itself"),
    })[scope] ?? scope;
    openChoicePopover(chip, {
      title: t("@{handle} is for", { handle }),
      options, value: chip.dataset.scope ?? "", label,
      onPick: (scope) => this.box.setScope(chip, scope || null),
    });
  }

  /** A render that has not landed, stopped. Queued, the job comes off the
   *  queue and the card says so; running, the sampler is interrupted and the
   *  queue's own event fails the card — see `watchRender`. */
  async cancel(card) {
    if (!card.promptId || !["queued", "running"].includes(card.state) || card.cancelling) return;
    card.cancelling = true;
    try {
      const status = await cancelPrompt(card.promptId);
      if (["done", "failed"].includes(card.state)) return;
      if (status === "running") {
        card.state = "running";
        // The interrupt request is not its confirmation. Keep the result and
        // interruption listeners until the server settles this exact prompt.
        return notify();
      }
      await settle(card, card.home ?? home(), status === "removed");
    } catch (error) {
      report(error);
    } finally {
      card.cancelling = false;
    }
  }

  // ---- attachments -------------------------------------------------------------

  /** The plus. The pack's own picker — the input folder by kind, the renders,
   *  its upload button — rather than the browser's file dialog: a picture that
   *  was already brought in for the node, or rendered by it, is a picture
   *  already here, and the picker is where everything else in this pack finds
   *  those. */
  async browse() {
    const chosen = await openPicker({
      kinds: ["image", "video", "audio", "renders"], kind: "image",
    });
    if (!chosen?.length) return;
    for (const asset of chosen) this.stage(asset);
    this.box.root.focus();
  }

  pasted(event) {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    for (const file of files) this.attach(file);
  }

  /** A pasted or dropped file: uploaded to the room's own shelf, then staged
   *  like anything the picker chose. */
  async attach(file) {
    try {
      this.stage(await upload(file, UPLOADS));
    } catch (error) {
      state.error = String(error.message || error);
      notify();
    }
  }

  /**
   * Into the composer, and into the ledger under the turn the next message
   * will be — its handle is minted now so the sentence can cite it, and the
   * `@` menu lists it with everything else that is here. -> the staged
   * asset, or the one already waiting under that path.
   */
  stage(asset) {
    const waiting = this.pending.find((other) => other.path === asset.path);
    if (waiting) return waiting;
    const staged = { ...asset, entry: remember({
      media: asset.kind || "image",
      kind: asset.kind === "video" ? "clip" : asset.kind === "audio" ? "sound" : "still",
      filename: asset.path,
      text: asset.name || asset.path,
      turn: state.turn + 1,
    }) };
    this.pending.push(staged);
    this.paintComposer();
    return staged;
  }

  /** Out of the composer and out of the ledger: a handle nobody sent is a
   *  handle nobody made. The chip in the sentence, if any, is left to the
   *  person — it reads as text once the handle is gone. */
  unstage(asset) {
    this.pending = this.pending.filter((other) => other !== asset);
    state.ledger = state.ledger.filter((entry) => entry !== asset.entry);
    this.paintComposer();
    this.box.refresh?.();
  }
}
