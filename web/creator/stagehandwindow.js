// Stagehand's window, and the conversation it shows.
//
// The agent itself is `stagehand.js`: a conversation with the refiner's model
// and the tools it builds a piece with. This file is what a person sees of it.
// A `Talk` is one conversation about one piece. It lives for as long as the
// page does, so closing a window and opening it again finds the conversation
// there, and an agent still working; the node's Shot and Pre-stage, the
// timeline and the bench of one piece show the same one, and the agent has the
// same prompt and tools from each. A `StagehandWindow` is the one floating
// window: header, transcript, composer. Here the surface a change is drawn and
// undone through is called the bench, whichever it is.
//
// How the conversation is asked and drawn is `talk.js`, which the chat room
// shares: a failure that passes is asked again unasked, one that does not has a
// door to ask again without typing, and the transcript is its `Transcript`.
// What is here is what only Stagehand has: a tool's line, and the bench.
//
// The piece is changed the way a hand changes it: each call lands through the
// window's own commit (`Reel.land`) and is drawn before the next is answered,
// editing waits while the agent works, and a whole message is one step back.

import { el, icon, copyText } from "./dom.js";
import { markdown } from "./markdown.js";
import { t } from "./i18n.js";
import { Stagehand, refinerRequest, MOST_PICTURES, madeOf, renderSummary, groupsOf, PIECE } from "./stagehand.js";
import { PromptBox, focusEnd } from "./prompt.js";
import { openChoicePopover } from "./pills.js";
import { viewUrl, upload, download } from "./api.js";
import { api } from "../../../scripts/api.js";
import { EVENT as LIBRARY_EVENT, loadLibrary, previewUrl, writeLibrary } from "./library.js";
import { openPicker } from "./picker.js";
import { openLoupe } from "./loupe.js";
import { findingsOf } from "./stagehandcheck.js";
import { PERSONA, attachedPersona, attachPersona, onPersonas, personas, readPersonas } from "./personas.js";
import { followRender } from "./stagehandrender.js";
import { remoteStatus, openSettings as openRefinerSettings } from "./refine.js";
import { Transcript, failRow, failureOf, againWords, scaled, enlarge, PICTURE_EDGE } from "./talk.js";
import { listTalks, loadTalk, keepTalk, markTalk, deleteTalk, pictureUrl, titleFrom, listMemory, addMemory, changeMemory, forgetMemory, restoreMemory, setMemoryOn } from "./stagehandstore.js";

export { scaled, PICTURE_EDGE };

const TALKS = new WeakMap();

/** Whether memory is switched on, as the server last said. Read when the
 *  first conversation is made and whenever the panel reads the list; until
 *  then it is taken as on, which is the default. */
const memorySwitch = { on: true, read: false };
function readMemorySwitch() {
  memorySwitch.read = true;
  listMemory().then((memory) => { memorySwitch.on = memory.enabled !== false; }, () => {});
}

/** The conversation about this piece: the one there is, or a new one. `room`
 *  says what kind of document it is (`stagehand.js` `PIECE`). */
export function talkOf(timeline, room = PIECE) {
  if (!TALKS.has(timeline)) TALKS.set(timeline, new Talk(timeline, room));
  return TALKS.get(timeline);
}

/** Forget the conversation about this piece, where there is one. */
export function forgetTalk(timeline) {
  TALKS.get(timeline)?.forget();
}

// ---- what a call is called ------------------------------------------------------

const count = (content, word) => (typeof content === "string" ? content : "").split("\n").filter((line) => line.startsWith(word)).length;

/** A LoRA as a line names it: the file, without its folder or extension. */
const loraName = (name) => String(name ?? "").split("/").pop().replace(/\.(safetensors|ckpt|pt|bin)$/i, "");

/** What a LoRA call was about: the pre-stage, a shot, a cast member, or the whole film. */
function loraWhere(args) {
  if (args.prestage === true) return t("the pre-stage");
  if (args.shot !== undefined && args.shot !== null) return t("shot {n}", { n: args.shot });
  if (args.cast) return `@${String(args.cast).replace(/^@/, "")}`;
  return t("the whole film");
}

/** What the agent is doing, for the pill on the glass, read off the call. */
export function statusOf(name, args = {}) {
  const shot = { n: args.shot };
  return ({
    load_tools: () => t("loading tools"),
    see_film: () => t("reading the film"),
    see_shot: () => t("reading shot {n}", shot),
    check: () => t("checking {what}", { what: lookedAt(args) }),
    add_objects: () => t("building the set"),
    move_object: () => t("moving #{id}", args),
    resize_object: () => t("resizing #{id}", args),
    describe_object: () => t("describing #{id}", args),
    copy_object: () => t("copying #{id}", args),
    remove_objects: () => t("taking objects out"),
    use_set: () => t("going to the set {name}", { name: args.name ?? "" }),
    see_set: () => t("reading the set"),
    look_overview: () => t("looking at the set"),
    look_from: () => t("looking at the set"),
    look_through_camera: () => t("looking through the camera of shot {n}", shot),
    look_at: () => t("looking at {what}", { what: lookedAt(args) }),
    put_clip: () => t("putting {name} on {where}", { name: args.clip ?? "", where: t("shot {n}", shot) }),
    ask_person: () => t("waiting for your answer"),
    add_cast: () => t("adding to the cast"),
    change_cast: () => t("describing @{handle}", { handle: args.handle ?? "" }),
    write_film_text: () => t("writing the scene"),
    add_shot: () => t("adding a shot"),
    change_shot: () => t("changing shot {n}", shot),
    move_shot: () => t("moving shot {n}", shot),
    remove_shot: () => t("removing shot {n}", shot),
    set_join: () => t("changing the join before shot {n}", shot),
    move_camera: () => t("placing the camera of shot {n}", shot),
    keep_camera_on: () => t("turning the camera of shot {n}", shot),
    shake_camera: () => t("shaking the camera of shot {n}", shot),
    walk: () => t("moving #{id} through shot {n}", { id: args.id, n: args.shot }),
    find_loras: () => t("looking through the LoRAs"),
    read_lora: () => t("reading about {name}", { name: loraName(args.name) }),
    set_lora: () => t("setting {name}", { name: loraName(args.name) }),
    remove_lora: () => t("taking off {name}", { name: loraName(args.name) }),
    find_in_library: () => t("looking through the library"),
    use_from_library: () => t("adding from the library to {where}", { where: loraWhere(args) }),
    take_from_text: () => t("taking a library entry off {where}", { where: loraWhere(args) }),
    save_to_library: () => t("saving “{title}” to the library", { title: args.title ?? "" }),
    make_category: () => t("making the category “{title}”", { title: args.label ?? "" }),
    draw_library_preview: () => t("queueing a preview"),
    make_picture: () => t("making a picture"),
    put_picture: () => t("putting {name} on {where}", { name: args.picture ?? "", where: stillWhere(args) }),
    take_off: () => t("taking @{handle} off", { handle: String(args.handle ?? "").replace(/^@/, "") }),
    change_picture: () => t("changing {name}", { name: args.picture ?? "" }),
    read_settings: () => t("reading the settings"),
    set_frame: () => t("changing the frame"),
    set_model: () => t("changing the model"),
    set_route: () => t("changing the checkpoint route"),
    set_seed: () => t("setting the seed of shot {n}", shot),
    read_prompt: () => t("reading what the model is given"),
    read_sampling: () => t("reading the sampler row"),
    ask_render: () => t("offering a render"),
    find_presets: () => t("looking through the presets"),
    read_personas: () => t("reading the personas"),
    save_persona: () => t("writing a persona"),
    use_preset: () => t("applying {name}", { name: args.name ?? "" }),
    save_preset: () => t("keeping the film as {name}", { name: args.name ?? "" }),
  }[name] ?? (() => t("working")))();
}

/** Where a still was asked for, in a few words: a shot's start or end, a
 *  shot's reference, or the whole film's. */
function stillWhere(args = {}) {
  const shot = args.shot !== undefined && args.shot !== null;
  if (!shot) return t("the whole film");
  return args.as === "start" ? t("the start of shot {n}", { n: args.shot })
    : args.as === "end" ? t("the end of shot {n}", { n: args.shot }) : t("shot {n}", { n: args.shot });
}

/** The names of the pictures an answer says were made: "p1, p2". */
function madeNames(content) {
  const said = /^Made ((?:p\d+(?:, )?)+)/.exec(typeof content === "string" ? content : "")?.[1] ?? "";
  return said.trim() || t("a picture");
}

/** What `look_at` was asked to look at, in a few words. */
function lookedAt(args = {}) {
  if (args.what) return String(args.what);
  const handle = args.handle ? `@${String(args.handle).replace(/^@/, "")}` : "";
  return [handle, args.shot != null && t("on shot {n}", { n: args.shot })].filter(Boolean).join(" ") || t("an attachment");
}

/** What a call did, as one quiet line in the bench's vocabulary. */
export function lineOf(name, args = {}, content = "", set = "") {
  const shot = { n: args.shot };
  const added = count(content, "Added");
  return ({
    load_tools: () => t("Loaded {names}", { names: (Array.isArray(args.names) ? args.names : [args.names]).filter(Boolean).join(", ") }),
    see_film: () => t("Read the film"),
    see_shot: () => t("Read shot {n}", shot),
    check: () => t("Had {what} checked", { what: lookedAt(args) }),
    add_objects: () => t(added === 1 ? "Added {n} object to the set {set}" : "Added {n} objects to the set {set}", { n: added, set }),
    move_object: () => t("Moved #{id}", args),
    resize_object: () => t("Resized #{id}", args),
    describe_object: () => t("Described #{id}", args),
    copy_object: () => t(added === 1 ? "Copied #{id} once" : "Copied #{id} {n} times", { id: args.id, n: added }),
    remove_objects: () => t((args.ids?.length ?? 0) === 1 ? "Removed {n} object" : "Removed {n} objects", { n: args.ids?.length ?? 0 }),
    use_set: () => t("Went to the set {name}", { name: args.name ?? "" }),
    see_set: () => (args.name ? t("Read the set {name}", { name: args.name }) : t("Read the set {name}", { name: set })),
    look_overview: () => (args.above === true ? t("Looked at the set from above") : t("Looked at the whole set")),
    look_from: () => t("Looked at the set from a point"),
    look_through_camera: () => t("Looked through the camera of shot {n}", shot),
    look_at: () => t("Looked at {what}", { what: lookedAt(args) }),
    put_clip: () => t("Put {name} on {where}", { name: args.clip ?? "", where: t("shot {n}", shot) }),
    ask_person: () => t("Asked you"),
    add_cast: () => t("Added @{handle} to the cast", { handle: args.handle ?? "" }),
    change_cast: () => t("Described @{handle}", { handle: args.handle ?? "" }),
    move_shot: () => t("Moved shot {n} to {to}", { n: args.shot, to: args.to }),
    set_join: () => t("Changed the join before shot {n}", shot),
    write_film_text: () => t("Wrote the film's text"),
    add_shot: () => t("Added a shot, {s} s", { s: args.seconds }),
    change_shot: () => (args.seconds != null && args.text == null ? t("Shot {n} is {s} s now", { n: args.shot, s: args.seconds }) : t("Changed shot {n}", shot)),
    remove_shot: () => t("Removed shot {n}", shot),
    move_camera: () => t("Camera of shot {n}", shot),
    keep_camera_on: () => (args.id === 0 ? t("Camera of shot {n} let go", shot) : t("Camera of shot {n} kept on #{id}", { n: args.shot, id: args.id })),
    shake_camera: () => t("Camera shake of shot {n}: {kind}", { n: args.shot, kind: args.kind ?? "" }),
    walk: () => t("#{id} moves through shot {n}", { id: args.id, n: args.shot }),
    find_loras: () => (args.query ? t("Looked for LoRAs: {query}", { query: args.query }) : t("Looked through the LoRAs")),
    read_lora: () => t("Read about {name}", { name: loraName(args.name) }),
    set_lora: () => t("{name} on {where}", { name: loraName(args.name), where: loraWhere(args) }),
    remove_lora: () => t("Took {name} off {where}", { name: loraName(args.name), where: loraWhere(args) }),
    find_in_library: () => (args.query ? t("Looked in the library: {query}", { query: args.query }) : t("Looked through the library")),
    use_from_library: () => t("Added {name} to {where}", { name: args.id ?? "", where: loraWhere(args) }),
    take_from_text: () => t("Took {name} off {where}", { name: args.id ?? "", where: loraWhere(args) }),
    save_to_library: () => t(String(content).startsWith("Not kept yet") ? "Checking the words of “{title}”" : "Saved “{title}” to the library", { title: args.title ?? "" }),
    make_category: () => t("Made the category “{title}”", { title: args.label ?? "" }),
    draw_library_preview: () => t("Queued the preview of {name}", { name: args.id ?? "" }),
    make_picture: () => t("Made {names}", { names: madeNames(content) }),
    put_picture: () => t("Put {name} on {where}", { name: args.picture ?? "", where: stillWhere(args) }),
    take_off: () => t("Took @{handle} off", { handle: String(args.handle ?? "").replace(/^@/, "") }),
    change_picture: () => t("Made {names} from {name}", { names: madeNames(content), name: args.picture ?? "" }),
    read_settings: () => t("Read the settings"),
    set_frame: () => t("Changed the frame"),
    set_model: () => t("Changed the model to {model}", { model: args.model ?? "" }),
    set_route: () => t("Checkpoint route: {route}", { route: args.route ?? "" }),
    set_seed: () => (args.seed == null ? t("Shot {n} follows the node's seed", shot) : t("Shot {n} has seed {seed}", { n: args.shot, seed: args.seed })),
    read_prompt: () => (args.shot == null ? t("Read what the model is given") : t("Read what the model is given for shot {n}", shot)),
    read_sampling: () => t("Read the sampler row"),
    ask_render: () => t("Offered a render"),
    read_personas: () => t("Read the personas"),
    save_persona: () => t("Saved the persona {name}", { name: args.name ?? args.id ?? "" }),
    find_presets: () => (args.query ? t("Looked for presets: {query}", { query: args.query }) : t("Looked through the presets")),
    use_preset: () => (args.shot == null ? t("Applied {name}", { name: args.name ?? "" }) : t("Applied {name} to shot {n}", { name: args.name ?? "", n: args.shot })),
    save_preset: () => t("Kept the film as {name}", { name: args.name ?? "" }),
  }[name] ?? (() => name))();
}

/** What in the bench a call touched, so the eye can be led there for a moment. */
function touchedBy(name, args = {}, content = "") {
  const text = typeof content === "string" ? content : (content.find?.((part) => part.type === "text")?.text ?? "");
  const ids = [...text.matchAll(/^Added #(\d+)/gm)].map((match) => Number(match[1]));
  if (["move_object", "resize_object", "describe_object"].includes(name)) return { things: [args.id] };
  if (name === "add_objects" || name === "copy_object") return { things: ids };
  if (name === "walk") return { things: [args.id], shot: args.shot };
  if (name === "write_film_text") return { texts: ["look", "sound", "music"].filter((key) => args[key] != null) };
  if (name === "add_shot") return { shot: Number(/^Shot (\d+)/.exec(text)?.[1]) || null };
  if (["change_shot", "set_join", "move_camera", "keep_camera_on", "shake_camera"].includes(name)) return { shot: args.shot };
  if (name === "move_shot") return { shot: args.to };
  if (name === "put_clip") return { shot: args.shot };
  if (["set_lora", "remove_lora"].includes(name) && args.shot != null) return { shot: args.shot };
  if (["use_from_library", "take_from_text"].includes(name)) return args.shot != null ? { shot: args.shot } : { texts: ["look"] };
  return {};
}

/** Words with a reasoning trace written into them taken out: that is drawn as
 *  the thought, apart. */
function withoutTrace(words) {
  const text = String(words ?? "");
  const closed = text.lastIndexOf("</think>");
  return (closed >= 0 ? text.slice(closed + "</think>".length) : text.replace(/<think>[\s\S]*$/, "")).trim();
}

/** The picture or first frame of each thing in a tool's answer, to draw. */
const shownIn = (content) => (typeof content === "string" ? [] : content.map((part) => (
  part.type === "clip" ? viewUrl(part.clip.file, { preview: true }) : part.image_url?.url)).filter(Boolean));

/** A file a message carries, as the transcript draws it. */
const attachmentUrl = (item) => viewUrl(item.file, { preview: true, ...(item.crop ? { crop: item.crop } : {}), at: item.at ?? null });

/** Whether a dropped or pasted file can go with a message. */
const isMedia = (file) => /^(image|video)\//.test(file?.type ?? "");

/** The calls that write a picture's request into the pre-stage. */
const PAINTS = new Set(["make_picture", "change_picture"]);

// ---- one conversation -------------------------------------------------------------

export class Talk {
  constructor(timeline, room = PIECE) {
    this.timeline = timeline;
    this.room = room;
    this.bench = null;       // the window on the piece, while one is open
    this.screen = "";        // what the newest surface is, for the window's header: "shot", "prestage", "timeline", "blockout"
    this.write = null;       // how the node is written when none is
    this.painter = null;     // the pre-stage pictures are made on, as the last bench lent it
    this.items = [];         // the transcript
    this.working = false;
    this.waiting = false;    // working, and the film is the person's: a question or a check
    this.pending = null;     // the question being waited on: {item, resolve}
    this.status = "";
    this.trying = null;      // the further attempt an exchange is on, while it is
    this.live = null;        // what the model is writing now: {thinking, words, calls}
    this.held = null;        // the piece as it stood when the message was sent
    this.draft = "";
    this.files = [];         // attached to the message being written: {file, kind, trim, crop, name}
    this.listeners = new Set();
    this.hosts = [];         // every surface showing this piece, the newest on top
    this.undo = null;        // what the last message replaced, on a host with no undo of its own
    this.preUndo = null;     // the pre-stage as it was before the last message changed it: {painter, text}
    this.win = null;
    this.title = "";         // named by the person, or "" for the first thing they said
    this.pinned = false;
    this.news = "";          // what the person did with a render card, said with their next message
    this.allowed = {};       // the groups the person has refused here, as {group: false}
    // The piece and the pre-stage as each of the person's messages found them,
    // by its item: what editing or retrying that message can put back. Only
    // for this sitting; a conversation opened from the list has none, and
    // going back in it leaves the piece as it is.
    this.before = new WeakMap();
    this.hand = this.fresh();
    if (!memorySwitch.read) readMemorySwitch();
    readPersonas();
  }

  /** Which piece this is, as a saved conversation remembers it. */
  get pieceKey() {
    return this.room.key(this.timeline);
  }

  /** The title shown and saved. */
  get named() {
    return this.title || titleFrom(this.items.find((item) => item.kind === "user")?.text ?? "");
  }

  /** The conversation as the server keeps it. */
  pack() {
    return {
      title: this.title, piece: this.pieceKey, pinned: this.pinned,
      items: this.items.map(({ redraw, ...item }) => item),
      messages: this.hand.messages, made: this.hand.made, set: this.hand.setId, permissions: this.allowed,
      extra: { attached: this.hand.attached, film: this.hand.film },
    };
  }

  /** Save it, if anything was said. Errors are only logged: the conversation
   *  in the page is what matters, and the next message saves it again. */
  save() {
    if (!this.items.some((item) => item.kind === "user")) return Promise.resolve(null);
    const session = this.hand.session;
    const packed = { ...this.pack(), title: this.named };
    this.saving = keepTalk(session, packed).then((summary) => { this.win?.historyChanged(); return summary; },
      (problem) => { console.warn("[continuity] Stagehand: the conversation was not saved:", problem.message); return null; });
    return this.saving;
  }

  /** Continue a saved conversation here, in place of this one, which is
   *  saved first. One about another piece goes on with this piece. */
  async open(session) {
    if (this.working) return;
    await this.save();
    const saved = await loadTalk(session);
    // Its messages are full of tools that are not here.
    if (saved.piece && !this.room.owns(saved.piece)) {
      throw new Error(this.room.owns("") ? t("That conversation is about a training set. Open it on the Dataset bench.") : t("That conversation is about a film. Open it there."));
    }
    const hand = this.fresh();
    Object.assign(hand, { session: saved.session, messages: saved.messages ?? [], made: saved.made ?? [],
      setId: saved.set ?? null, logged: (saved.messages ?? []).length,
      attached: saved.extra?.attached ?? [], film: saved.extra?.film ?? "" });
    this.hand = hand;
    this.items = (saved.items ?? []).map((item) => (Array.isArray(item.pictures) ? { ...item, pictures: item.pictures.map(pictureUrl) } : item));
    // A card offered in an earlier sitting was for the film as it was then.
    for (const item of this.items) if (item.kind === "render" && item.state === "offered") item.state = "stale";
    // Nobody is waiting on a question from an earlier sitting.
    for (const item of this.items) if (item.kind === "question" && item.state === "open") item.state = "expired";
    // A memory row can be undone only while memory still holds what it did.
    if (this.items.some((item) => item.kind === "memory" && item.state === "done")) {
      const now = await listMemory().then((body) => body.entries, () => null);
      for (const item of this.items) {
        if (item.kind !== "memory" || item.state !== "done") continue;
        const there = now?.find((entry) => entry.id === item.entry.id);
        const holds = item.name === "forget_memory" ? !there : there?.text === item.entry.text;
        if (!holds) item.state = "stale";
      }
    }
    this.title = saved.title ?? "";
    this.pinned = saved.pinned === true;
    this.allowed = Object.fromEntries(Object.entries(saved.permissions ?? {}).filter(([, on]) => on === false));
    this.undo = null;
    this.preUndo = null;
    if (saved.piece && saved.piece !== this.pieceKey) {
      this.items.push({ kind: "note", text: this.room.says.other() });
    }
    this.changed();
  }

  rename(title) {
    this.title = String(title ?? "").trim().slice(0, 120);
    this.changed();
    this.save();
  }

  /** The one floating window of this conversation, made when first asked for. */
  get window() {
    this.win ??= new StagehandWindow(this);
    return this.win;
  }

  fresh() {
    return new Stagehand({
      room: this.room,
      bench: () => this.bench,
      timeline: () => this.timeline,
      apply: (next) => this.land(next),
      windowState: () => [this.news, this.refusedLine()].filter(Boolean).join(" "),
      screen: () => this.bench?.agentScreen?.() ?? null,
      checking: () => checkingOn(),
      // Attached on the machine, not to the conversation: whoever is attached
      // when a message is sent answers it.
      persona: () => attachedPersona(),
      // Memory switched off in the panel takes its tools away as its chip does.
      allowed: () => (memorySwitch.on ? this.allowed : { ...this.allowed, memory: false }),
      told: (event) => this.heard(event),
      painter: () => this.painter?.() ?? null,
      seed: () => this.pieceSeed(),
      question: (questions) => this.ask(questions),
    });
  }

  /** Whether an agent is changing the piece, so editing waits. It does not
   *  while a question is open or a render is being checked. */
  get busy() {
    return this.working && !this.waiting;
  }

  /** Give the film back to the person while the agent waits. What it did so
   *  far is a step of its own. */
  pause() {
    if (this.waiting || !this.working) return;
    this.waiting = true;
    this.bench?.oneStep(this.held);
    this.pausedAt = this.room.text(this.timeline);
    this.heldPainter?.lock?.(false);
    this.bench?.renderLock();
  }

  /** Take the film again, from how the person left it. */
  resume() {
    if (!this.waiting) return;
    this.waiting = false;
    const text = this.room.text(this.timeline);
    // Undoing what was done before the wait would take the person's edits too.
    if (text !== this.pausedAt) this.undo = null;
    this.held = { state: structuredClone(this.timeline), text };
    this.heldPainter?.lock?.(true);
    this.bench?.renderLock();
  }

  /** Put questions in the conversation and wait. -> the answers, one each. */
  ask(questions) {
    const item = { kind: "question", questions, state: "open", answers: questions.map(() => ({ chosen: [], typed: "" })) };
    this.items.push(item);
    this.pause();
    this.status = t("waiting for your answer");
    this.bench?.paintAgent();
    return new Promise((resolve) => {
      this.pending = { item, resolve };
      this.win?.restore();
      this.changed();
    });
  }

  /** The person answered the open question. */
  answerQuestion() {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    pending.item.state = "answered";
    pending.item.redraw = true;
    this.resume();
    this.changed();
    pending.resolve(pending.item.answers);
  }

  /** The seed the node will queue, from the newest surface that knows it: the
   *  bench does not, and the node under it does. */
  pieceSeed() {
    for (const { bench } of [...this.hosts].reverse()) {
      if (typeof bench?.pieceSeed === "function") return bench.pieceSeed();
    }
    return null;
  }

  /** A surface showing this piece, on top of the others: changes are drawn
   *  and undone through it from now on. It changes nothing about what the
   *  agent can do, which is the same everywhere. `screen` names it in the
   *  window's header. */
  attach(bench, write, screen = "blockout") {
    this.hosts = this.hosts.filter((host) => host.bench !== bench);
    this.hosts.push({ bench, write, screen });
    this.onTop();
  }

  /** A surface that should be there to fall back to, without taking over from
   *  one that is open over it: the node under its own timeline. */
  under(bench, write, screen) {
    if (this.hosts.some((host) => host.bench === bench)) return;
    this.hosts.unshift({ bench, write, screen });
    this.onTop();
  }

  /** The newest surface is the one the conversation works through. */
  onTop() {
    const top = this.hosts.at(-1);
    this.bench = top?.bench ?? null;
    if (top) {
      this.screen = top.screen;
      this.write = top.write ?? this.write;
      this.painter = top.bench?.painter ?? this.painter;
    }
    this.win?.hostChanged();
    this.changed();
  }

  /** The window was opened or closed: every surface draws its button again. */
  toggled() {
    for (const { bench } of this.hosts) bench.handOpened?.();
    this.changed();
  }

  detach(bench) {
    this.hosts = this.hosts.filter((host) => host.bench !== bench);
    this.onTop();
  }

  changed() {
    for (const listener of this.listeners) listener();
  }

  /** A changed piece, put where the piece is. Through the bench's commit while
   *  a bench is open; with none open, the same things by hand (the room's
   *  `land`), and the node is written. */
  land(next) {
    if (this.bench) { this.bench.land(next); return; }
    this.room.land(this.timeline, next);
    this.write?.();
  }

  /** Forget what was said. The piece is not changed. */
  restart() {
    if (this.working) return;
    this.files = [];
    this.items = [];
    this.undo = null;
    this.preUndo = null;
    this.title = "";
    this.pinned = false;
    this.hand = this.fresh();
    this.changed();
  }

  stop() {
    this.hand.stop();
  }

  /** The piece was emptied: what was said was about a film that is gone, and
   *  the pictures made for it with it. A message being worked on is stopped
   *  first, so nothing more is written into the empty piece, and the
   *  conversation is forgotten once it has ended. */
  forget() {
    if (!this.working) { this.restart(); return; }
    this.forgetting = true;
    this.stop();
  }

  send(words, files = []) {
    if (this.working || !refinerRequest().model) return null;
    // The names the agent will give them, in the order it holds them.
    const next = this.hand.attached.length;
    // `at`: where in the model's messages this one goes, which is where an
    // edit of it cuts the conversation back to.
    const item = { kind: "user", text: words, at: this.hand.messages.length, files: files.map((file, at) => ({ ...file, handle: `a${next + at + 1}` })) };
    const painter = this.painter?.() ?? null;
    this.before.set(item, {
      state: structuredClone(this.timeline), text: this.room.text(this.timeline),
      pre: painter?.snapshot ? { painter, text: painter.snapshot() } : null,
    });
    this.items.push(item);
    return this.run(() => this.hand.send(words, files));
  }

  // ---- going back to an earlier message ----------------------------------------------

  /** Where in the model's messages a message of the person's starts, or -1.
   *  A conversation saved before messages knew their place is read by its
   *  words: each message the model was sent starts with what was typed. */
  messageAt(item) {
    const messages = this.hand.messages;
    if (Number.isInteger(item?.at)) return item.at <= messages.length ? item.at : -1;
    const words = (message) => (typeof message.content === "string" ? message.content
      : message.content?.find?.((part) => part.type === "text")?.text ?? "");
    let from = 0;
    for (const one of this.items) {
      if (one.kind !== "user") continue;
      const found = messages.findIndex((message, at) => at >= from && message.role === "user" && words(message).startsWith(one.text));
      if (found < 0) return -1;
      if (one === item) return found;
      from = found + 1;
    }
    return -1;
  }

  /** Whether this message can be edited or asked again: nothing is being
   *  worked on and its place in the conversation is known. */
  editable(item) {
    return !this.working && item?.kind === "user" && this.items.includes(item) && this.messageAt(item) >= 0;
  }

  /** Whether going back to this message could also put the piece back: it
   *  was sent in this sitting and the piece or the pre-stage changed since. */
  canRestore(item) {
    const back = this.before.get(item);
    if (!back || !this.room.restores) return false;
    return back.text !== this.room.text(this.timeline) || Boolean(back.pre && back.pre.painter.snapshot() !== back.pre.text);
  }

  /** The person's newest message, which Retry sends again. */
  get lastAsked() {
    return this.items.findLast((item) => item.kind === "user") ?? null;
  }

  /**
   * Say `words` in place of an earlier message: that message and everything
   * after it leave the conversation and the model's memory of it, and the new
   * words are sent from there, with the files the message carried. `restore`
   * also puts the piece and the pre-stage back as they were when the message
   * was first sent, as one step the bench can undo.
   */
  rewind(item, words, { restore = false } = {}) {
    const text = String(words ?? "").trim();
    if (!text || !this.editable(item) || !refinerRequest().model) return null;
    const cut = this.messageAt(item);
    const back = restore ? this.before.get(item) : null;
    if (back) {
      const held = { state: structuredClone(this.timeline), text: this.room.text(this.timeline) };
      if (back.text !== held.text) {
        this.land(structuredClone(back.state));
        this.bench?.oneStep(held);
      }
      if (back.pre && back.pre.painter.snapshot() !== back.pre.text) back.pre.painter.restore(back.pre.text);
    }
    this.items = this.items.slice(0, this.items.indexOf(item));
    this.hand.rewind(cut);
    this.undo = null;
    this.preUndo = null;
    // A saved conversation from before attachments were files kept only
    // their pictures, which cannot be sent again.
    const files = (item.files ?? []).map(({ handle, ...file }) => file);
    return this.send(text, files);
  }

  /** Ask the newest message again from where it was asked, with the piece put
   *  back as it was then where that is known. */
  retryLast() {
    const item = this.lastAsked;
    if (!item) return null;
    return this.rewind(item, item.text, { restore: this.canRestore(item) });
  }

  /** Whether the message that ended last can be gone on with: it failed, or
   *  ran into the limit on exchanges, and nothing was said since. */
  get resumable() {
    return !this.working && Boolean(this.items.at(-1)?.again);
  }

  /** Go on with the message that failed, without saying it again. The line
   *  that said it failed goes, and what the model does next follows what it
   *  had done. */
  retry() {
    if (!this.resumable || !refinerRequest().model) return null;
    this.items.pop();
    return this.run(() => this.hand.again());
  }

  /** One stretch of work, however it was started and however it ends. */
  async run(start, { open = false } = {}) {
    this.working = true;
    this.waiting = open;
    this.undo = null;
    this.preUndo = null;
    this.status = "";
    this.trying = null;
    this.live = null;
    this.held = { state: structuredClone(this.timeline), text: this.room.text(this.timeline) };
    // The pre-stage is written as the piece is: held, waiting while it works,
    // and one step back with the rest.
    const painter = this.painter?.() ?? null;
    const preHeld = painter?.snapshot ? { painter, text: painter.snapshot() } : null;
    this.heldPainter = painter;
    if (!open) painter?.lock?.(true);
    // It starts on the set the glass shows.
    const shown = this.bench?.set?.()?.id;
    if (shown) this.hand.setId = shown;
    this.bench?.renderLock();
    this.changed();
    try {
      await start();
    } catch (exc) {
      // What it was writing when it ended stays readable, before why it ended.
      this.keepLive();
      const { kind, text } = failureOf(exc);
      if (kind === "stopped") this.items.push({ kind: "note", text: t("Stopped. What was done stays, as one step to undo.") });
      else if (kind === "limit") this.items.push({ kind: "error", quiet: true, again: true, text: t("Stagehand stopped after {n} exchanges.", { n: exc.limit }) });
      // A conversation that outgrew the model is not helped by asking again.
      else this.items.push({ kind: "error", text, again: kind !== "long", restart: kind === "long" });
    } finally {
      this.live = null;
      // However it ended, the bench is the person's again at once, and what
      // the message did is one step back.
      // A question left unanswered, by a Stop or a failure, is closed.
      if (this.pending) {
        this.pending.item.state = "expired";
        this.pending.item.redraw = true;
        this.pending = null;
      }
      const paused = this.waiting;
      this.working = false;
      this.waiting = false;
      this.heldPainter = null;
      this.status = "";
      this.trying = null;
      const held = paused ? null : this.held;
      this.held = null;
      this.news = "";
      painter?.lock?.(false);
      if (preHeld && preHeld.painter.snapshot() !== preHeld.text) this.preUndo = preHeld;
      if (held) this.bench?.oneStep(held);
      this.bench?.renderLock();
      if (this.forgetting) {
        this.forgetting = false;
        this.items = [];
        this.hand = this.fresh();
      }
      this.changed();
      this.save();
    }
  }

  /** Allow or refuse a group of tools for the rest of this conversation.
   *  The model is told with the next message. */
  allow(group, on) {
    if (on) delete this.allowed[group];
    else this.allowed[group] = false;
    this.news = [this.news, `${on ? "Now allowed" : "No longer allowed"}: ${this.room.words[group]}.`].filter(Boolean).join(" ");
    this.changed();
    this.save();
  }

  /** The groups refused here, said to the model with every message. */
  refusedLine() {
    const off = groupsOf(this.room).filter((group) => this.allowed[group] === false);
    return off.length ? `The person has not allowed these in this conversation, and a call to one is refused: ${off.map((group) => this.room.words[group]).join(", ")}.` : "";
  }

  /** A render card, for the film as it is now. One offered before it is for a
   *  film that has changed since, so it can no longer be pressed. */
  offerRender() {
    for (const item of this.items) {
      if (item.kind === "render" && item.state === "offered") { item.state = "stale"; item.redraw = true; }
    }
    this.items.push({ kind: "render", text: renderSummary(this.timeline), state: "offered" });
  }

  /** The person pressed a card's Render (`go`) or Not yet. Render goes through
   *  the surface on top, which queues the way its own Shoot does; Stagehand is
   *  told on the next message. -> why it could not render, or null. */
  answerRender(item, go) {
    if (this.working || item.state !== "offered") return null;
    if (go) {
      // Listening before the press, so the prompt it queues is not missed.
      const session = this.hand.session;
      const stop = followRender((made) => this.checkRender(made, session));
      const why = this.bench?.renderOffered ? this.bench.renderOffered() : t("This surface cannot render.");
      if (why) { stop(); item.problem = why; item.redraw = true; this.changed(); return why; }
    }
    item.state = go ? "queued" : "declined";
    item.problem = "";
    item.redraw = true;
    this.news = go ? "The person pressed Render on your card: the film is queued as it stood then."
      : "The person said Not yet to your render card.";
    this.changed();
    this.save();
    return null;
  }

  /** A render started from the card has landed: check it, and where the
   *  person wants something changed, let the model change it. Waits for
   *  whatever is being worked on; a conversation left behind is not checked. */
  async checkRender(made, session) {
    if (this.hand.session !== session || !refinerRequest().model || !(checkingOn() || this.hand.judging())) return;
    if (this.working) {
      const wait = () => {
        if (this.working) return;
        this.listeners.delete(wait);
        this.checkRender(made, session);
      };
      this.listeners.add(wait);
      return;
    }
    this.items.push({ kind: "note", text: checkingOn() ? t("The render landed. Checking it.")
      : t("The render landed. {name} is looking at it.", { name: attachedPersona()?.name ?? "" }) });
    this.win?.restore();
    await this.run(async () => {
      const outcome = await this.hand.checkRender(made);
      if (!outcome) return;
      if (!outcome.fix) { this.keptNews = outcome.report; return; }
      this.resume();
      await this.hand.send(outcome.report, [], { own: false });
    }, { open: true });
    // Said with the next message, which `run` would otherwise have cleared.
    if (this.keptNews) this.news = this.keptNews;
    this.keptNews = "";
  }

  /** Put the piece back as it was before the last message, on a surface with
   *  no undo of its own. */
  undoLast() {
    if (this.working || !(this.undo || this.preUndo)) return;
    if (this.undo) {
      const { held, host } = this.undo;
      host.land(held.state);
    }
    if (this.preUndo) this.preUndo.painter.restore(this.preUndo.text);
    this.undo = null;
    this.preUndo = null;
    this.items.push({ kind: "note", text: t("Undone. The piece is as it was before that message.") });
    this.changed();
    this.save();
  }

  /** What was being written, put in the transcript: a message that ended
   *  under it, by a Stop or a failure, keeps what had been written. */
  /** Undo what the model did to memory: take a saved entry out, put a
   *  forgotten one back, give a changed one its old text. The model is told
   *  with the next message, so it does not save it again. */
  async undoMemory(item) {
    if (item.state !== "done") return;
    try {
      if (item.name === "remember") await forgetMemory(item.entry.id);
      else if (item.name === "forget_memory") await restoreMemory(item.entry);
      else await changeMemory(item.entry.id, item.was);
    } catch (problem) {
      item.problem = problem.message;
      item.redraw = true;
      this.changed();
      return;
    }
    item.state = "undone";
    item.problem = "";
    item.redraw = true;
    const said = item.name === "remember" ? `The person undid a memory you saved: "${item.entry.text}". Do not save it again.`
      : item.name === "forget_memory" ? `The person put back a memory you forgot: "${item.entry.text}".`
        : `The person put a memory back as it was: "${item.was}".`;
    this.news = [this.news, said].filter(Boolean).join(" ");
    this.win?.memoryChanged();
    this.changed();
    this.save();
  }

  /** The person rewrote an entry the model saved or changed. */
  async editMemory(item, text) {
    const words = String(text ?? "").trim();
    if (item.state !== "done" || item.name === "forget_memory" || !words || words === item.entry.text) return;
    try {
      item.entry = await changeMemory(item.entry.id, words);
      item.problem = "";
    } catch (problem) {
      item.problem = problem.message;
    }
    item.redraw = true;
    if (!item.problem) {
      this.news = [this.news, `The person changed a memory to: "${item.entry.text}".`].filter(Boolean).join(" ");
      this.win?.memoryChanged();
    }
    this.changed();
    this.save();
  }

  /** The person changed memory in the panel: the model hears it with the next message. */
  memoryNews(words) {
    this.news = [this.news, words].filter(Boolean).join(" ");
  }

  keepLive() {
    const live = this.live;
    this.live = null;
    if (!live) return;
    if (live.thinking.trim()) this.items.push({ kind: "thought", text: live.thinking.trim() });
    const words = withoutTrace(live.words);
    if (words) this.items.push({ kind: "say", text: words });
  }

  heard(event) {
    if (event.kind === "stream") {
      // Drawn on its own, a few times a second: not the whole window.
      this.live = { thinking: event.thinking, words: event.words, calls: event.calls };
      this.win?.paintLive();
      return;
    }
    if (event.kind === "again") {
      // The exchange failed in a way that passes, and is being asked again.
      this.trying = event;
      this.status = t("asking again");
      this.bench?.paintAgent();
      this.changed();
      return;
    }
    this.trying = null;
    if (event.kind === "checking") {
      this.status = t("checking {name}", { name: event.name });
      this.bench?.paintAgent();
      this.changed();
      return;
    }
    if (event.kind === "checked") {
      this.items.push({ kind: "review", name: event.name, file: event.file, found: event.found });
      this.changed();
      return;
    }
    if (event.kind === "painting") {
      // A picture is a render: say how far along the call is, not "working".
      this.status = event.of > 1 ? t("making picture {n} of {of}", { n: event.done + 1, of: event.of }) : t("making a picture");
      this.bench?.paintAgent();
      this.changed();
      return;
    }
    if (event.kind === "call") {
      this.status = this.room.status?.(event.name, event.args) ?? statusOf(event.name, event.args);
      this.bench?.paintAgent();
      return;
    }
    if (event.kind === "note") this.items.push({ kind: "note", text: event.text });
    else if (event.kind === "reply") {
      // What it reasoned, and its words, as text: a line of what it is about
      // to do, or its last. What was heard while it wrote is these now.
      this.live = null;
      const thought = String(event.thinking ?? "").trim();
      if (thought) this.items.push({ kind: "thought", text: thought });
      const words = withoutTrace(event.message.content);
      if (words) this.items.push({ kind: "say", text: words });
    } else if (event.kind === "result") {
      const { content } = event;
      const text = typeof content === "string" ? content : content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
      const set = (this.timeline.sets ?? []).find((item) => item.id === this.hand.setId)?.name ?? "";
      this.items.push({
        kind: "call", id: event.id, refused: event.refused, answer: text,
        line: this.room.line?.(event.name, event.args, text) ?? lineOf(event.name, event.args, text, set),
        looks: event.name.startsWith("look_") && !event.refused,
        pictures: shownIn(content),
      });
      // A picture it made is a card of its own, from the file rather than the
      // copy sent to the model.
      if (!event.refused && PAINTS.has(event.name)) {
        const names = /^Made ((?:p\d+(?:, )?)+)/.exec(text)?.[1]?.match(/p\d+/g) ?? [];
        const made = this.hand.made.filter((one) => names.includes(one.name));
        if (made.length) Object.assign(this.items.at(-1), { pictures: [], made: made.map((one) => ({ ...one })) });
      }
      if (event.name === "ask_render" && !event.refused) this.offerRender();
      // A memory it wrote is a row of its own, with Undo and Edit.
      if (!event.refused && MEMORY_WRITES.has(event.name) && this.hand.memoryDone?.name === event.name) {
        const { name, entry, was } = this.hand.memoryDone;
        this.hand.memoryDone = null;
        this.items.push({ kind: "memory", name, entry, was: was ?? "", state: "done" });
        this.win?.memoryChanged();
      }
      // An entry of the library it used or wrote is a card, with its picture.
      const shelf = this.hand.libraryDone;
      if (!event.refused && shelf?.name === event.name) {
        this.hand.libraryDone = null;
        this.items.push({ kind: "entry", used: event.name === "use_from_library", changed: shelf.changed === true, entry: cardEntry(shelf.entry) });
        this.win?.libraryChanged();
      }
      if (!event.refused && this.bench) {
        // The glass keeps the person's view, except to follow a change of set.
        if (event.name === "use_set") this.bench.onSet?.(this.hand.setId);
        this.bench.lit(touchedBy(event.name, event.args, content));
      }
      // A picture is written on the pre-stage, wherever the person is.
      if (!event.refused && PAINTS.has(event.name)) this.painter?.()?.lit?.();
    } else if (event.kind === "picture") {
      const item = this.items.findLast((entry) => entry.kind === "call" && entry.id === event.id);
      if (item) { item.pictures = [...item.pictures, event.url]; item.redraw = true; }
    }
    this.changed();
  }
}

// ---- the window ---------------------------------------------------------------------

/** What a card keeps of an entry: enough to draw it in a saved conversation. */
const cardEntry = ({ id, title, prompt, category = "", label = "", origin = "builtin", preview = null, render = null, thumb = null, thumbs = null }) =>
  ({ id, title, prompt, category, label, origin, preview, render, thumb: thumb ?? thumbs?.[0] ?? null });

/** The tools that write memory: each write is a row with Undo. */
const MEMORY_WRITES = new Set(["remember", "change_memory", "forget_memory"]);

/** The chips' names and what each covers. */
const ALLOW_NAMES = { film: "Film", frame: "Frame", model: "Model", pictures: "Pictures", loras: "LoRAs", library: "Library", render: "Render", memory: "Memory",
  captions: "Captions", set: "The set" };

/** Whether what Stagehand makes is checked by a second viewer without being
 *  asked: every picture, and a render started from its card. Off unless the
 *  person turns it on; a machine preference, kept the way the window's place is. */
const CHECKING_KEY = "mmc.stagehand.checking";
export function checkingOn() {
  try { return localStorage.getItem(CHECKING_KEY) === "on"; } catch { return false; }
}
function setChecking(on) {
  try { localStorage.setItem(CHECKING_KEY, on ? "on" : "off"); } catch { /* not kept, and that is all */ }
}
const ALLOW_TITLES = {
  captions: "Writing captions and changing them. Reading them is always allowed.",
  set: "The rules, who is in the set and in each file, what it teaches, and the stills.",
  film: "The film's text, cast, shots and sets.",
  frame: "The frame's shape and size.",
  model: "The video model and its checkpoint route.",
  pictures: "Making pictures on the pre-stage and putting them on the film.",
  loras: "Putting LoRAs on or taking them off. Looking through them is always allowed.",
  library: "Adding phrases and styles to your library, and drawing their previews. Looking through it is always allowed.",
  render: "Offering a render card. Only you start a render either way.",
  memory: "Saving, changing and removing what it remembers about you for later conversations.",
};

/** The doors under a message, as 18-unit paths for `glyph`. */
const ACT = {
  copy: "M6.5 6.5h8v8h-8z M11.5 6.5v-3h-8v8h3",
  done: "M3.5 9.5l3.5 3.5 7.5-8",
  failed: "M5 5l8 8M13 5l-8 8",
  edit: "M11.5 3.5l3 3-8 8h-3v-3z M10 5l3 3",
  retry: "M14.5 9a5.5 5.5 0 1 1-1.6-3.9 M13 2.5v3h-3",
};

function glyph(path, size = 18) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({ width: size, height: size, viewBox: "0 0 18 18", fill: "none", stroke: "currentColor",
    "stroke-width": "1.4", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

/** Where the window's shape and place are kept: a preference of this browser,
 *  not part of any workflow. */
const GEOMETRY_KEY = "continuity-stagehand-window";
const SHAPES = ["float", "side"];
const MARGIN = 12;
const TOP = 110;
const STRIP = 200;
const SMALLEST = { w: 360, h: 420 };
/** The window that is open, of whichever piece. */
let openWindow = null;

function storedGeometry() {
  try {
    const kept = JSON.parse(localStorage.getItem(GEOMETRY_KEY) ?? "null");
    if (kept && SHAPES.includes(kept.shape)) return kept;
  } catch { /* nothing kept, or nothing readable: the default */ }
  return { shape: "float" };
}

function storeGeometry(geometry) {
  try { localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry)); } catch { /* not kept, and that is all */ }
}

/** The window's box for a shape, inside the viewport. Float keeps what it was
 *  moved and sized to; Side is pinned to an edge and keeps one size. */
export function placed(geometry, viewport = { w: window.innerWidth, h: window.innerHeight }) {
  const { w: vw, h: vh } = viewport;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  if (geometry.shape === "side") {
    const w = clamp(geometry.sideW ?? 440, SMALLEST.w, vw - MARGIN * 2);
    return { x: vw - w, y: 0, w, h: vh };
  }
  const w = clamp(geometry.w ?? 520, SMALLEST.w, vw - MARGIN * 2);
  // By default below the header row of a timeline or bench, so their own
  // buttons (close, Shoot, this window's) are never under it, and above the
  // strip of shots along their bottom.
  const h = clamp(geometry.h ?? Math.min(640, vh - TOP - STRIP), SMALLEST.h, vh - MARGIN * 2);
  const x = clamp(geometry.x ?? vw - w - 24, MARGIN, vw - w - MARGIN);
  const y = clamp(geometry.y ?? TOP, MARGIN, vh - h - MARGIN);
  return { x, y, w, h };
}

const SHAPE_ICONS = {
  float: "M5 4.5h8v9H5z",
  side: "M11 2.5h4.5v13H11z",
};
const SCREEN_NAMES = { blockout: "Blockout", timeline: "Timeline", shot: "Shot", prestage: "Pre-stage", dataset: "Dataset" };
const SHAPE_NAMES = { float: "Float", side: "Dock to the side" };

export class StagehandWindow {
  /** `talk`: the conversation it shows. One window per conversation, on the
   *  page itself, over whichever surface the piece is open in. */
  constructor(talk) {
    this.talk = talk;
    this.open = false;
    this.minimised = false;
    this.geometry = storedGeometry();
    this.host = null;
    this.restartButton = el("button", { class: "mmc-sh-btn", text: t("New"), title: talk.room.says.fresh(),
      onclick: () => this.talk.restart() });
    this.log = el("div", { class: "mmc-sh-log", role: "log", "aria-label": t("The conversation") });
    // A card's picture or clip gets its height when it loads, after the log was
    // drawn: scroll again, or what is under it (a question) is out of view.
    for (const loaded of ["load", "loadedmetadata"]) {
      this.log.addEventListener(loaded, () => { this.log.scrollTop = this.log.scrollHeight; }, true);
    }
    this.transcript = new Transcript(this.log);
    this.chips = el("div", { class: "mmc-sh-chips", hidden: true });
    this.addButton = el("button", { class: "mmc-sh-round", "aria-label": t("Attach a picture or a clip"),
      title: t("Attach a picture or a clip: from your inputs or your renders"), onclick: () => this.browse() }, [icon("plus")]);
    // What it may do here, behind one control: a chip per group of tools.
    this.allows = el("div", { class: "mmc-sh-allows", role: "group", "aria-label": t("What Stagehand may do here"), hidden: true });
    this.allowButton = el("button", { class: "mmc-sh-quietbtn", "aria-expanded": "false",
      onclick: () => { this.allows.hidden = !this.allows.hidden; this.allowButton.setAttribute("aria-expanded", String(!this.allows.hidden)); } });
    // Who it works as: the persona attached, and a chip per persona to attach
    // another, behind one control as the groups are.
    this.personaStrip = el("div", { class: "mmc-sh-allows mmc-sh-personas", role: "group", "aria-label": t("Who Stagehand works as"), hidden: true });
    this.personaButton = el("button", { class: "mmc-sh-quietbtn mmc-sh-personabtn", "aria-expanded": "false",
      onclick: () => {
        this.personaStrip.hidden = !this.personaStrip.hidden;
        this.personaButton.setAttribute("aria-expanded", String(!this.personaStrip.hidden));
        if (!this.personaStrip.hidden) readPersonas().then(() => this.renderPersona());
      } });
    onPersonas(() => this.renderPersona());
    this.modelName = el("span", { class: "mmc-sh-model" });
    this.changeButton = el("button", { class: "mmc-sh-quietbtn mmc-sh-modelbtn",
      onclick: () => this.openSettings(this.changeButton) }, [this.modelName]);
    // The node's own prompt box, as the chat has it: `@` cites who is in the
    // piece's cast and offers the cast library, and somebody picked from there
    // is cast onto the piece, so the scene the model is told names them.
    this.box = new PromptBox({
      placeholder: talk.room.says.write(),
      getState: () => ({ assets: [] }),
      onInput: (text) => { this.talk.draft = text; this.renderSend(); },
      onSubmit: () => this.send(),
      // A file out of the input folder rides the message, as a picked one does.
      onAttach: (row) => { this.attach([{ file: row.path, kind: row.kind }]); return null; },
      attachBlocked: () => null,
      getCast: () => this.talk.room.cast(this.talk.timeline),
      castFromLibrary: (member) => this.talk.bench?.castFromLibrary?.(member) ?? null,
    });
    this.box.root.classList.add("mmc-sh-box");
    this.box.root.setAttribute("aria-label", t("Message to Stagehand"));
    this.box.root.addEventListener("paste", (event) => {
      const files = [...(event.clipboardData?.files ?? [])].filter(isMedia);
      if (!files.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.take(files);
    }, true);
    // Up in an empty box edits the last message, as in any chat.
    this.box.root.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || this.box.menu) return;
      if (this.box.getValue().trim() || this.talk.files.length) return;
      const last = this.talk.lastAsked;
      if (!last || !this.talk.editable(last)) return;
      event.preventDefault();
      this.startEditing(last);
    });
    this.sendButton = el("button", { class: "mmc-sh-send", onclick: () => this.press() });
    this.note = el("div", { class: "mmc-sh-note", hidden: true });
    this.head = this.buildHead();
    this.node = el("section", {
      class: "mmc-sh", hidden: true, "aria-label": t("Stagehand"),
      ondragover: (event) => { if ([...(event.dataTransfer?.types ?? [])].includes("Files")) event.preventDefault(); },
      ondrop: (event) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter(isMedia);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        this.take(files);
      },
    }, [
      this.head,
      this.history = el("nav", { class: "mmc-sh-history", hidden: true, "aria-label": t("Earlier conversations") }),
      this.memoryPanel = el("nav", { class: "mmc-sh-history mmc-sh-memory", hidden: true, "aria-label": t("What Stagehand remembers") }),
      this.log,
      el("div", { class: "mmc-sh-foot" }, [
        this.personaStrip,
        this.allows,
        el("div", { class: "mmc-sh-composer" }, [
          this.chips,
          this.box.root,
          el("div", { class: "mmc-sh-row" }, [this.addButton, this.personaButton, this.allowButton, this.changeButton, this.sendButton]),
        ]),
        this.note,
      ]),
    ]);
    this.grip = el("span", { class: "mmc-sh-grip", "aria-hidden": "true" });
    this.node.append(this.grip);
    this.pill = el("button", { class: "mmc-sh-pill", hidden: true, onclick: () => this.restore() }, [el("i", {}), this.pillWords = el("span", {})]);
    this.onTalk = () => this.render();
    talk.listeners.add(this.onTalk);
    this.node.addEventListener("pointerdown", () => this.raise(), true);
    // Captured: the message box stops every key it is given, so ComfyUI's
    // shortcuts do not fire while typing, and Escape would never get here.
    this.node.addEventListener("keydown", (event) => {
      // Escape is the @ menu's while it is up, and a picture's while one is
      // enlarged; with an overlay open, the overlay's own handler has it first.
      // A message being edited takes Escape to stop editing.
      if (event.key !== "Escape" || this.mentioning || this.editing || this.node.querySelector(".mmc-sh-zoom")
        || document.querySelector(".mmc-overlay")) return;
      event.stopPropagation();
      this.toggle(false);
    }, true);
    this.dragging(this.headTitle, "move");
    this.dragging(this.grip, "size");
    this.onViewport = () => { if (this.open) this.layout(); };
    window.addEventListener("resize", this.onViewport);
    api.addEventListener(LIBRARY_EVENT, () => this.libraryChanged());
  }

  /** The header: the title to move it by, which opens the earlier
   *  conversations, then new, the shape, minimise and close. */
  buildHead() {
    // The conversation's name; a double click renames it.
    // On the handle, not the words: the drag captures the pointer, so the
    // double click lands on the handle.
    this.titleWords = el("span", { class: "mmc-sh-title", text: t("Stagehand") });
    this.historyButton = el("button", { class: "mmc-sh-icon mmc-sh-down", "aria-label": t("Earlier conversations"), title: t("Earlier conversations"),
      "aria-pressed": "false", onclick: () => this.toggleHistory() }, [icon("chevron")]);
    this.memoryButton = el("button", { class: "mmc-sh-icon", "aria-label": t("Memory"), title: t("What Stagehand remembers about you"),
      "aria-pressed": "false", onclick: () => this.toggleMemory() }, [glyph("M9 2.5l1.6 4.2 4.4.3-3.4 2.8 1.1 4.3L9 11.7l-3.7 2.4 1.1-4.3L3 7l4.4-.3z")]);
    this.headTitle = el("div", { class: "mmc-sh-handle", title: t("Drag to move. Double-click to rename."), ondblclick: () => this.renaming() }, [
      this.titleWords,
      this.historyButton,
      this.screenWords = el("span", { class: "mmc-sh-place" }),
    ]);
    this.shapeButtons = SHAPES.map((shape) => el("button", { class: "mmc-sh-icon", "aria-label": t(SHAPE_NAMES[shape]), title: t(SHAPE_NAMES[shape]),
      onclick: () => this.setShape(shape) }, [glyph(`M2.5 2.5h13v13h-13z ${SHAPE_ICONS[shape]}`)]));
    return el("div", { class: "mmc-sh-head" }, [
      this.headTitle,
      this.memoryButton,
      this.restartButton,
      el("div", { class: "mmc-sh-shapes", role: "group", "aria-label": t("Window shape") }, this.shapeButtons),
      el("button", { class: "mmc-sh-icon", "aria-label": t("Minimise"), title: t("Minimise. It goes on working."), onclick: () => this.minimise() }, [glyph("M4 13.5h10")]),
      el("button", { class: "mmc-sh-icon", "aria-label": t("Close Stagehand"), title: t("Close. It goes on working."), onclick: () => this.toggle(false) }, [glyph("M4.5 4.5l9 9M13.5 4.5l-9 9")]),
    ]);
  }

  /** Move the window by its title, or size it by its corner. Docked, it is
   *  pinned to an edge, so only its width changes. */
  dragging(handle, kind) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest("button") || event.target.isContentEditable) return;
      if (kind === "move" && this.geometry.shape !== "float") return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, box: placed(this.geometry) };
      const move = (moved) => {
        const dx = moved.clientX - start.x, dy = moved.clientY - start.y;
        const { box } = start;
        if (kind === "move") Object.assign(this.geometry, { x: box.x + dx, y: box.y + dy });
        else if (this.geometry.shape === "side") this.geometry.sideW = box.w - dx;
        else Object.assign(this.geometry, { w: box.w + dx, h: box.h + dy });
        this.layout();
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        Object.assign(this.geometry, kind === "move" || this.geometry.shape === "float" ? placed(this.geometry) : {});
        storeGeometry(this.geometry);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  // ---- the conversation's name, and the earlier ones ---------------------------

  /** Rename in place: Enter keeps it, Escape leaves it as it was. */
  renaming() {
    const words = this.titleWords;
    if (words.isContentEditable || this.talk.working) return;
    words.contentEditable = "true";
    words.textContent = this.talk.named;
    words.focus();
    getSelection()?.selectAllChildren(words);
    const done = (keep) => {
      words.contentEditable = "false";
      words.removeEventListener("keydown", key, true);
      words.removeEventListener("blur", blur);
      if (keep) this.talk.rename(words.textContent);
      this.render();
    };
    const key = (event) => {
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); done(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); done(false); }
    };
    const blur = () => done(true);
    words.addEventListener("keydown", key, true);
    words.addEventListener("blur", blur);
  }

  toggleHistory(open = this.history.hidden) {
    if (open && this.memoryPanel && !this.memoryPanel.hidden) this.toggleMemory(false);
    this.history.hidden = !open;
    this.historyButton.setAttribute("aria-pressed", String(open));
    if (open) this.historyChanged();
  }

  /** The list was or may be different: read it again while it shows. */
  historyChanged() {
    if (this.history.hidden) return;
    listTalks().then((talks) => { this.talks = talks; this.renderHistory(); },
      (problem) => { this.talks = null; this.historyProblem = problem.message; this.renderHistory(); });
  }

  renderHistory() {
    this.search ??= el("input", { class: "mmc-sh-search", type: "search", placeholder: t("Search"), "aria-label": t("Search conversations"),
      oninput: () => this.renderHistory() });
    this.onlyHere ??= false;
    const here = el("button", { class: "mmc-sh-chipbtn", "aria-pressed": String(this.onlyHere), text: this.talk.room.says.here(),
      onclick: () => { this.onlyHere = !this.onlyHere; this.renderHistory(); } });
    const query = this.search.value.trim().toLowerCase();
    const current = this.talk.hand.session;
    const all = (this.talks ?? []).filter((item) => this.talk.room.owns(item.piece));
    const shown = all.filter((item) => (!query || item.title.toLowerCase().includes(query))
      && (!this.onlyHere || item.piece === this.talk.pieceKey));
    // Pinned first, then today, then earlier.
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const groups = [
      [t("Pinned"), shown.filter((item) => item.pinned)],
      [t("Today"), shown.filter((item) => !item.pinned && item.updated * 1000 >= today.getTime())],
      [t("Earlier"), shown.filter((item) => !item.pinned && item.updated * 1000 < today.getTime())],
    ].filter(([, items]) => items.length);
    const rows = groups.flatMap(([name, items]) => [el("div", { class: "mmc-sh-group", text: name }),
      ...items.map((item) => this.historyRow(item, item.session === current))]);
    if (this.talks === null) rows.push(el("div", { class: "mmc-sh-quiet", text: t("The list could not be read: {why}", { why: this.historyProblem ?? "" }) }));
    else if (!rows.length) rows.push(el("div", { class: "mmc-sh-quiet", text: all.length ? t("Nothing matches.") : t("No saved conversations yet. Each one is saved after every message.") }));
    const keepFocus = document.activeElement === this.search;
    this.history.replaceChildren(el("div", { class: "mmc-sh-hhead" }, [this.search, here]), el("div", { class: "mmc-sh-hlist" }, rows));
    if (keepFocus) this.search.focus();
  }

  historyRow(item, current) {
    const when = new Date(item.updated * 1000);
    const sameDay = when.toDateString() === new Date().toDateString();
    const time = sameDay ? when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : when.toLocaleDateString([], { day: "numeric", month: "short" });
    const cover = item.cover ? el("img", { class: "mmc-sh-cover", src: viewUrl(item.cover, { preview: true }), alt: "" }) : el("span", { class: "mmc-sh-cover" });
    const remove = el("button", { class: "mmc-sh-icon mmc-sh-forget", "aria-label": t("Delete {name}", { name: item.title || t("this conversation") }), title: t("Delete"),
      disabled: current && this.talk.working ? "" : undefined,
      onclick: (event) => {
        event.stopPropagation();
        // Two presses: the first asks.
        if (!remove.classList.contains("asking")) {
          remove.classList.add("asking");
          remove.textContent = t("Delete?");
          setTimeout(() => remove.isConnected && this.renderHistory(), 3000);
          return;
        }
        deleteTalk(item.session).then(() => {
          if (current) this.talk.restart();
          this.historyChanged();
        }, (problem) => { this.said = problem.message; this.render(); });
      } }, [glyph("M5 5l8 8M13 5l-8 8")]);
    const pin = el("button", { class: "mmc-sh-icon", "aria-pressed": String(item.pinned), "aria-label": item.pinned ? t("Unpin") : t("Pin"),
      title: item.pinned ? t("Unpin") : t("Pin: kept however many come after it"),
      onclick: (event) => {
        event.stopPropagation();
        if (current) this.talk.pinned = !item.pinned;
        markTalk(item.session, { pinned: !item.pinned }).then(() => this.historyChanged(), () => {});
      } }, [glyph("M6.5 2.5h5l-1 4 3 3h-9l3-3z M9 9.5v6")]);
    return el("div", { class: `mmc-sh-hrow${current ? " current" : ""}` }, [
      el("button", { class: "mmc-sh-hopen", disabled: this.talk.working ? "" : undefined, "aria-current": current ? "true" : undefined,
        title: current ? t("This conversation") : t("Go on with this conversation here"),
        onclick: () => { if (!current) this.talk.open(item.session).then(() => this.toggleHistory(false), (problem) => { this.said = problem.message; this.render(); }); } }, [
        cover,
        el("span", { class: "mmc-sh-hwords" }, [
          el("span", { class: "mmc-sh-htitle", text: item.title || t("Untitled") }),
          el("span", { class: "mmc-sh-hmeta", text: time }),
        ]),
      ]),
      pin, remove,
    ]);
  }

  setShape(shape) {
    this.geometry.shape = shape;
    storeGeometry(this.geometry);
    this.layout();
  }

  /** Put the window where its shape says, inside the viewport. */
  layout() {
    const box = placed(this.geometry);
    Object.assign(this.node.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    this.node.dataset.shape = this.geometry.shape;
    this.shapeButtons.forEach((button, at) => button.setAttribute("aria-pressed", String(SHAPES[at] === this.geometry.shape)));
  }

  /** Above the surfaces it works on (the timeline and the blockout, marked
   *  `data-surface`), and under every other overlay: a file picker or a dialog
   *  has to be reachable, whoever opened it. The popovers opened from the
   *  window go over it (`floatAbove`). */
  raise() {
    const open = [...document.querySelectorAll(".mmc-overlay")];
    const dialog = open.findIndex((overlay) => !("surface" in overlay.dataset));
    const z = String(dialog < 0 ? 1400 + open.length * 10 + 3 : 1400 + dialog * 10 - 7);
    this.node.style.zIndex = z;
    this.pill.style.zIndex = z;
  }

  /** The surface it works through changed: an overlay opened or closed. */
  hostChanged() {
    if (this.open) this.raise();
    this.render();
  }

  minimise() {
    this.minimised = true;
    this.node.hidden = true;
    this.pill.hidden = false;
    this.raise();
    this.render();
  }

  restore() {
    if (!this.minimised) return;
    this.minimised = false;
    this.pill.hidden = true;
    this.toggle(true);
  }

  /** Open and on screen, not folded into its pill. */
  get shown() { return this.open && !this.minimised; }

  /** Whether the box's menu is up: Escape is the menu's then, not the window's. */
  get mentioning() { return Boolean(this.box.menu); }

  toggle(open = !this.open || this.minimised) {
    this.open = open;
    this.minimised = false;
    this.pill.hidden = true;
    // One window at a time: the conversation about another piece closes, and
    // goes on working if it was.
    if (open && openWindow && openWindow !== this) openWindow.toggle(false);
    if (open) openWindow = this; else if (openWindow === this) openWindow = null;
    // On the page only while open, so a closed window of another piece is never
    // found in its place.
    if (open && !this.node.isConnected) document.body.append(this.node, this.pill);
    if (!open) { this.node.remove(); this.pill.remove(); }
    this.node.hidden = !open;
    this.talk.toggled();
    // An overlay opened or closed under it (the timeline, a picker) changes how
    // high it has to sit, so while it is open it watches for that.
    this.watch ??= typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.raise());
    if (!open) { this.watch?.disconnect(); return; }
    this.watch?.observe(document.body, { childList: true });
    this.layout();
    this.raise();
    this.render();
    this.box.root.focus();
    // Whose server it is on is the server's to say, once.
    remoteStatus().then((status) => { this.remote = status; this.renderModel(); }, () => {});
  }

  /** Open with a message written and not sent: an empty frame's way here.
   *  The person finishes the sentence, since a picture is a render. A message
   *  being written already is kept, after it. */
  ask(words) {
    this.toggle(true);
    const kept = this.box.getValue().trim();
    const text = kept && !kept.startsWith(words.trim()) ? `${words}${kept}` : words;
    this.box.setValue(text);
    this.talk.draft = text;
    focusEnd(this.box.root);
  }

  openSettings(anchor) {
    openRefinerSettings(anchor, () => this.render(), this.talk.room.family(this.talk.timeline));
  }

  /** The pack's own file picker, over the inputs and the renders. */
  async browse() {
    const room = MOST_PICTURES - this.talk.files.length;
    if (room <= 0) { this.say(t("A message carries up to {n} files.", { n: MOST_PICTURES })); return; }
    const chosen = await openPicker({
      kinds: ["image", "video", "renders"], kind: "image",
      capacity: () => ({ used: this.talk.files.length, max: MOST_PICTURES, filesLeft: room }),
    });
    if (!chosen?.length) return;
    this.attach(chosen.map((asset) => ({ file: asset.path, kind: asset.kind, trim: asset.trim ?? null, crop: asset.crop ?? null })));
  }

  say(words) {
    this.said = words;
    this.render();
  }

  /** Put files on the message being written. */
  attach(files) {
    for (const item of files) {
      if (item.kind !== "image" && item.kind !== "video") { this.said = t("Only a picture or a clip can go with a message."); continue; }
      if (this.talk.files.length >= MOST_PICTURES) { this.said = t("A message carries up to {n} files.", { n: MOST_PICTURES }); break; }
      this.talk.files.push({ ...item, name: item.file.replace(/ \[(input|output|temp)\]$/, "").split("/").pop() });
    }
    this.render();
  }

  /** Files dropped or pasted from outside go into the inputs first, so that
   *  everything a message carries is a file that can be put on the film. */
  async take(files) {
    for (const file of files) {
      try {
        const asset = await upload(file);
        this.attach([{ file: asset.path, kind: asset.kind }]);
      } catch (problem) {
        this.say(t("{name} could not be attached: {why}", { name: file.name || t("That file"), why: problem.message }));
      }
    }
  }

  /** Send, answer the open question in words, or stop. */
  press() {
    if (this.talk.working && !(this.talk.pending && this.box.getValue().trim())) { this.talk.stop(); return; }
    this.send();
  }

  send() {
    const words = this.box.getValue().trim();
    const { pending } = this.talk;
    if (!words || (this.talk.working && !pending) || !refinerRequest().model) return;
    this.talk.draft = "";
    this.said = "";
    this.box.setValue("");
    if (pending) {
      // Typed under a question: the answer to its first, in their own words.
      pending.item.answers[0].typed = words;
      this.talk.answerQuestion();
      return;
    }
    const files = this.talk.files;
    this.talk.files = [];
    this.talk.send(words, files);
  }

  /** Ask for something about a picture in the conversation. */
  request(words) {
    if (this.talk.working) return;
    this.talk.send(words);
  }

  look(file, kind = "image") {
    openLoupe({ source: { path: file, kind } });
  }

  // ---- drawing ---------------------------------------------------------------------

  renderModel() {
    const { backend, model } = refinerRequest();
    let host = "";
    try { host = this.remote?.url ? new URL(this.remote.url).hostname : ""; } catch { /* not a URL: said without */ }
    this.modelName.textContent = model || t("No model selected");
    const where = !model ? "" : backend !== "remote" ? t("in ComfyUI") : host ? t("on {host}", { host }) : t("on your server");
    this.changeButton.title = [model && `${model} ${where}`, t("Stagehand runs on the model the refiner's settings have selected. Designed for larger models, 27B and up.")].filter(Boolean).join(". ");
    return { backend, model };
  }

  render() {
    if (!this.open) return;
    const { backend, model } = this.renderModel();
    const { working } = this.talk;
    this.screenWords.textContent = t(SCREEN_NAMES[this.talk.screen] ?? "");
    if (!this.titleWords.isContentEditable) this.titleWords.textContent = this.talk.named || t("Stagehand");
    // The list's doors close while it works, and open again after.
    if (working !== this.wasWorking && !this.history.hidden && this.talks) this.renderHistory();
    this.wasWorking = working;
    this.pillWords.textContent = working ? `${t("Stagehand")} · ${this.talk.status || t("working")}` : t("Stagehand");
    this.pill.classList.toggle("working", working);
    this.restartButton.disabled = working || !this.talk.items.length;
    this.renderLog();
    this.renderAllows();
    this.renderPersona();
    // The composer: free unless it is working, and shut only by having no
    // model. An open question can be answered by typing.
    const writable = Boolean(model) && (!working || Boolean(this.talk.pending));
    this.box.root.contentEditable = writable ? "true" : "false";
    this.box.root.classList.toggle("off", !writable);
    this.box.root.dataset.placeholder = this.talk.pending ? t("Choose above, or type your own answer")
      : working ? t("Stagehand is working") : this.talk.room.says.write();
    if (this.box.getValue() !== this.talk.draft && document.activeElement !== this.box.root) this.box.setValue(this.talk.draft);
    this.addButton.disabled = working || !model;
    this.renderSend();
    this.chips.hidden = !this.talk.files.length;
    this.chips.replaceChildren(...this.talk.files.map((item, at) => el("span", { class: "mmc-sh-chip" }, [
      el("img", { src: attachmentUrl(item), alt: "" }),
      el("span", { text: item.kind === "video" ? `▶ ${item.trim ? `${(item.trim.end - item.trim.start).toFixed(1)} s · ` : ""}${item.name}` : item.name }),
      el("button", { text: "×", "aria-label": t("Remove {name}", { name: item.name }),
        onclick: () => { this.talk.files.splice(at, 1); this.render(); } }),
    ])));
    const none = model ? "" : backend === "remote"
      ? t("No model chosen. Pick one of the server's models in the refiner's settings.")
      : t("No text encoder chosen. Put a Qwen3-VL or Qwen3.5 text encoder in models/text_encoders and pick it in the refiner's settings.");
    this.note.hidden = !none && !this.said;
    const link = el("button", { class: "mmc-sh-link", text: t("Open the refiner's settings"), onclick: () => this.openSettings(link) });
    this.note.replaceChildren(el("span", { text: this.said || none }), ...(none && !this.said ? [link] : []));
  }

  renderSend() {
    const { working, pending } = this.talk;
    const stop = working && !(pending && this.box.getValue().trim());
    this.sendButton.textContent = stop ? "■" : "↑";
    this.sendButton.classList.toggle("stop", stop);
    const name = stop ? t("Stop") : t("Send");
    this.sendButton.title = name;
    this.sendButton.setAttribute("aria-label", name);
    this.sendButton.disabled = !working && !refinerRequest().model;
  }

  /** The transcript's lines, with a finished run of quiet calls folded into
   *  one: `{kind: "run", calls}`. */
  folded() {
    const { items, working } = this.talk;
    const quiet = (item) => item.kind === "call" && !item.refused && !item.made && !item.pictures?.length;
    const out = [];
    for (let at = 0; at < items.length; ) {
      let end = at;
      while (end < items.length && quiet(items[end])) end += 1;
      // The run still being worked on is shown line by line.
      if (end - at > 1 && !(working && end === items.length)) {
        this.runs ??= new WeakMap();
        if (!this.runs.has(items[at])) this.runs.set(items[at], { kind: "run" });
        out.push(Object.assign(this.runs.get(items[at]), { calls: items.slice(at, end) }));
        at = end;
      } else {
        out.push(items[at]);
        at += 1;
      }
    }
    return out;
  }

  renderLog() {
    const { working, trying } = this.talk;
    // A message being edited that left the conversation (New, another one
    // opened) is not edited any more.
    if (this.editing && !this.talk.items.includes(this.editing)) this.editing = null;
    const items = this.folded();
    const rows = items.map((item, at) => {
      if (item.redraw) { this.transcript.forget(item); item.redraw = false; }
      // A failure's doors are there only while nothing was said after it.
      const live = item.kind === "error" && at === items.length - 1 && !working;
      // A render card's doors wait while it works.
      // A message of the person's has doors that close while it works, and
      // turns into a field while it is edited.
      const key = live ? "live" : item.kind === "render" && item.state === "offered" ? `offer-${working}`
        : item.kind === "run" ? `run-${item.calls.length}`
        : item.kind === "user" ? `${this.editing === item ? "edit" : "said"}-${working}` : "";
      return { of: item, key, draw: () => this.draw(item, live) };
    });
    if (working && this.paintLive(false)) rows.push(this.liveRow);
    if (working && !this.talk.pending) {
      this.workingWords ??= el("span", {});
      this.workingLine ??= el("div", { class: "mmc-sh-working" }, [el("i", {}), this.workingWords]);
      // A picture takes long enough to be worth saying what is being waited for.
      const painting = /^(making|checking) /.test(this.talk.status) ? this.talk.status : "";
      this.workingWords.textContent = trying ? againWords(trying) : painting ? painting.replace(/^./, (first) => first.toUpperCase()) : t("Working");
      this.workingLine.title = trying?.text ?? "";
      rows.push(this.workingLine);
    }
    const bar = !working && this.turnBar(items.at(-1));
    if (bar) rows.push(bar);
    if (!rows.length) {
      this.empty ??= el("div", { class: "mmc-sh-empty" });
      this.empty.textContent = this.talk.room.says.empty();
      rows.push(this.empty);
    }
    // The newest line stays in view.
    this.transcript.show(rows, { follow: "always" });
  }

  /** What the model is writing now, drawn into the one row kept for it: its
   *  reasoning, its words, and the calls it is writing. -> whether there is
   *  anything to show. `follow`: keep the newest line in view, as the log
   *  does when it is drawn. */
  paintLive(follow = true) {
    if (!this.open) return false;
    const live = this.talk.live;
    const shown = Boolean(live && (live.thinking || live.words || live.calls));
    if (!this.liveRow) {
      this.liveThinking = el("div", { class: "mmc-sh-live-text" });
      this.liveThought = el("div", { class: "mmc-sh-thought live" }, [el("div", { class: "mmc-sh-thought-head", text: t("Thinking") }), this.liveThinking]);
      this.liveWords = el("div", { class: "mmc-sh-say mmc-md" });
      this.liveCalls = el("pre", { class: "mmc-sh-live-calls" });
      this.liveRow = el("div", { class: "mmc-sh-live" }, [this.liveThought, this.liveWords, this.liveCalls]);
    }
    if (!shown) {
      if (this.liveRow.isConnected && follow) this.renderLog();
      return false;
    }
    this.liveThinking.textContent = live.thinking;
    this.liveThought.hidden = !live.thinking;
    // Its words, as they come, drawn as markdown already: a list or a table
    // is one while it is written, not a wall of marks until the reply is whole.
    // Read again only when the words changed, since the stream also carries
    // the reasoning and the calls.
    const words = withoutTrace(live.words);
    if (words !== this.liveSaid) {
      this.liveSaid = words;
      this.liveWords.replaceChildren(...markdown(words));
    }
    this.liveWords.hidden = !words;
    this.liveCalls.textContent = live.calls;
    this.liveCalls.hidden = !live.calls;
    // The newest of the reasoning stays in view inside its own box.
    this.liveThinking.scrollTop = this.liveThinking.scrollHeight;
    if (follow) {
      if (!this.liveRow.isConnected) this.renderLog();
      else this.log.scrollTop = this.log.scrollHeight;
    }
    return true;
  }

  /** One line of the transcript. What the agent said is drawn from its
   *  markdown, by hand (markdown.js); nothing it wrote is parsed as HTML. */
  draw(item, live = false) {
    const thumbs = (urls, name) => (urls.length ? [el("div", { class: "mmc-sh-pics" }, urls.map((url) => el("button", {
      class: "mmc-sh-pic", "aria-label": name, title: t("Enlarge"), onclick: () => this.enlarge(url) }, [el("img", { src: url, alt: "" })])))] : []);
    if (item.kind === "user") {
      const files = item.files?.length ? [el("div", { class: "mmc-sh-files" }, item.files.map((file) => el("button", {
        class: "mmc-sh-file", title: `${file.handle} · ${file.name}`, "aria-label": t("Look at {name}", { name: file.name }),
        onclick: () => this.look(file.file, file.kind) }, [
        el("img", { src: attachmentUrl(file), alt: "" }),
        el("span", { text: `${file.kind === "video" ? "▶ " : ""}@${file.handle}` }),
      ])))] : [];
      if (this.editing === item) return this.drawEditor(item, files);
      // A conversation saved before attachments were files kept their pictures.
      const bubble = el("div", { class: "mmc-sh-user" }, [...files, ...thumbs(item.pictures ?? [], t("A picture you sent")), el("div", { class: "mmc-sh-words", text: item.text })]);
      const editable = this.talk.editable(item);
      return el("div", { class: "mmc-sh-msg mine" }, [bubble, this.acts([
        this.copyButton(item.text, t("Copy your message")),
        this.actButton(ACT.edit, t("Edit"), editable ? t("Edit and send again. What came after it is taken out of the conversation.")
          : this.talk.working ? t("Wait until Stagehand is done, or stop it.") : t("This message cannot be edited."),
        () => this.startEditing(item), !editable),
      ])]);
    }
    if (item.kind === "say") {
      return el("div", { class: "mmc-sh-msg theirs" }, [
        el("div", { class: "mmc-sh-say mmc-md" }, markdown(item.text)),
        this.acts([this.copyButton(item.text, t("Copy what Stagehand said"))]),
      ]);
    }
    if (item.kind === "thought") {
      return el("details", { class: "mmc-sh-thought" }, [
        el("summary", { class: "mmc-sh-thought-head", text: t("Thought") }),
        el("div", { class: "mmc-sh-live-text", text: item.text }),
      ]);
    }
    if (item.kind === "note") return el("div", { class: "mmc-sh-quiet", text: item.text });
    if (item.kind === "render") return this.drawRender(item);
    if (item.kind === "question") return this.drawQuestion(item);
    if (item.kind === "review") return this.drawReview(item);
    if (item.kind === "memory") return this.drawMemory(item);
    if (item.kind === "entry") return this.drawEntry(item);
    if (item.kind === "run") {
      return el("details", { class: "mmc-sh-run" }, [
        el("summary", { text: t(item.calls.length === 2 ? "{line}, and {n} more step" : "{line}, and {n} more steps",
          { line: item.calls.at(-1).line, n: item.calls.length - 1 }) }),
        ...item.calls.map((call) => this.draw(call)),
      ]);
    }
    if (item.kind === "error") {
      return failRow({
        text: item.text, cls: `mmc-sh-error${item.quiet ? " quiet" : ""}`, door: "mmc-sh-btn",
        again: live && item.again ? () => this.talk.retry() : null,
        againWords: item.quiet ? t("Go on") : t("Try again"),
        againTitle: t("Goes on from what it had done. Nothing is typed again."),
        restart: item.restart ? () => this.talk.restart() : null,
      });
    }
    const reason = item.refused ? item.answer.replace(/^Error: /, "") : "";
    return el("div", { class: `mmc-sh-call${item.refused ? " refused" : item.looks ? " looks" : ""}` }, [
      el("details", {}, [
        el("summary", {}, [el("i", { "aria-hidden": "true", text: item.refused ? "✕" : item.looks ? "◉" : "✓" }),
          el("span", { text: item.refused ? t("Refused: {line}. {reason}", { line: item.line, reason }) : item.line })]),
        el("pre", { class: "mmc-sh-answer", text: item.answer || t("A picture.") }),
      ]),
      ...(item.made ? [el("div", { class: "mmc-sh-cards" }, item.made.map((made) => this.drawMade(made)))]
        : thumbs(item.pictures, t("What Stagehand looked at"))),
    ]);
  }

  // ---- what can be done with a message ------------------------------------------------

  /** A message's row of small doors, under it: shown on hover and to the
   *  keyboard, and always under the newest. */
  acts(buttons) {
    return el("div", { class: "mmc-sh-acts" }, buttons.filter(Boolean));
  }

  actButton(path, label, title, onclick, disabled = false) {
    return el("button", { class: "mmc-sh-act", "aria-label": label, title, onclick, disabled }, [glyph(path, 15)]);
  }

  /** Copy these words; the door says it did for a moment. */
  copyButton(text, label) {
    const button = this.actButton(ACT.copy, label, label, async () => {
      const done = await copyText(text);
      button.replaceChildren(glyph(done ? ACT.done : ACT.failed, 15));
      button.title = done ? t("Copied") : t("Could not copy");
      button.classList.toggle("done", done);
      clearTimeout(button.timer);
      button.timer = setTimeout(() => { button.replaceChildren(glyph(ACT.copy, 15)); button.title = label; button.classList.remove("done"); }, 1400);
    });
    return button;
  }

  /** What ends the newest turn, once it is over: ask it again, and undo what
   *  it did where the surface has no undo of its own. A failure's line has
   *  doors of its own, so it gets only the undo. -> the row, or null. */
  turnBar(last) {
    const asked = this.talk.lastAsked;
    const retry = asked && last?.kind !== "error" && this.talk.editable(asked);
    const undo = this.talk.undo || this.talk.preUndo;
    if (!retry && !undo) return null;
    this.turnRow ??= el("div", { class: "mmc-sh-turnbar" });
    this.turnRow.replaceChildren(...[
      retry ? el("button", { class: "mmc-sh-quietbtn mmc-sh-retry", title: this.talk.canRestore(asked)
        ? t("Ask your last message again. The piece is put back as it was when you sent it, and Stagehand starts over from there.")
        : t("Ask your last message again. Stagehand's answer is taken out of the conversation and it starts over."),
      onclick: () => this.talk.retryLast() }, [glyph(ACT.retry, 14), el("span", { text: t("Retry") })]) : null,
      undo ? el("button", { class: "mmc-sh-quietbtn", text: t("Undo what it did"),
        title: t("Puts the piece and the pre-stage back as they were before the last message."), onclick: () => this.talk.undoLast() }) : null,
    ].filter(Boolean));
    return this.turnRow;
  }

  /** Turn a message of the person's into a field to rewrite it in. */
  startEditing(item) {
    if (!this.talk.editable(item)) return;
    this.editing = item;
    this.editText = item.text;
    this.editRestore = this.talk.canRestore(item);
    this.render();
    const field = this.log.querySelector(".mmc-sh-editfield");
    if (field) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
      field.scrollIntoView({ block: "nearest" });
    }
  }

  stopEditing() {
    if (!this.editing) return;
    this.editing = null;
    this.render();
    focusEnd(this.box.root);
  }

  /** Send the rewritten message in place of the old one. */
  submitEdit() {
    const item = this.editing;
    const words = String(this.editText ?? "").trim();
    if (!item || !words || this.talk.working) return;
    const restore = this.editRestore && this.talk.canRestore(item);
    this.editing = null;
    if (this.talk.rewind(item, words, { restore }) === null) this.render();
  }

  /** The field a message is rewritten in, with what it carries kept above it. */
  drawEditor(item, files) {
    const { working } = this.talk;
    const send = el("button", { class: "mmc-sh-btn primary", text: t("Send"), onclick: () => this.submitEdit(),
      disabled: working || !refinerRequest().model || !String(this.editText ?? "").trim() });
    const fit = () => { field.style.height = "auto"; field.style.height = `${Math.min(field.scrollHeight, 240)}px`; };
    const field = el("textarea", { class: "mmc-sh-editfield", rows: 1, "aria-label": t("Your message, to edit"),
      oninput: (event) => { this.editText = event.target.value; send.disabled = working || !event.target.value.trim(); fit(); },
      onkeydown: (event) => {
        // The message box's rule: ComfyUI's shortcuts do not fire while typing.
        event.stopPropagation();
        if (event.key === "Escape") { event.preventDefault(); this.stopEditing(); return; }
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); this.submitEdit(); }
      } });
    field.value = this.editText ?? "";
    requestAnimationFrame(fit);
    const restore = this.talk.canRestore(item) ? el("label", { class: "mmc-sh-editrestore" }, [
      el("input", { type: "checkbox", checked: this.editRestore, onchange: (event) => { this.editRestore = event.target.checked; } }),
      el("span", { text: t("Put the piece back as it was when I sent this") }),
    ]) : null;
    return el("div", { class: "mmc-sh-editor" }, [
      ...files,
      field,
      restore,
      el("div", { class: "mmc-sh-editrow" }, [
        el("span", { class: "mmc-sh-editnote", text: t("What came after this message is taken out of the conversation.") }),
        el("button", { class: "mmc-sh-btn", text: t("Cancel"), onclick: () => this.stopEditing() }),
        send,
      ]),
    ]);
  }

  /** A picture it made: where it can go, and what made it. */
  drawMade(made) {
    const button = (words, title, onclick) => el("button", { class: "mmc-sh-btn", text: words, title, onclick });
    const place = (role, words) => button(words, t("Put {name} on the film", { name: made.name }), (event) => this.put(event.currentTarget, made, role));
    const what = el("div", { class: "mmc-sh-what", hidden: true, text: [made.text, made.from?.length && t("Made from {names}", { names: made.from.join(", ") })].filter(Boolean).join("\n") });
    return el("figure", { class: "mmc-sh-card" }, [
      el("button", { class: "mmc-sh-plate", "aria-label": t("Look at {name}", { name: made.name }), onclick: () => this.look(made.file) },
        [el("img", { src: viewUrl(made.file, { preview: true }), alt: made.text })]),
      el("figcaption", { class: "mmc-sh-cardrow" }, [
        el("b", { text: `@${made.name}` }),
        place("first_frame", t("Start")), place("last_frame", t("End")), place("reference", t("Reference")),
        el("button", { class: "mmc-sh-icon", "aria-label": t("Download"), title: t("Download"), onclick: () => download(made.file) }, [icon("download")]),
        button(t("Retake"), t("Ask for another go at it"), () => this.request(t("Retake {name}.", { name: made.name }))),
        button(t("Save this look"), t("Have Stagehand keep its look as a style in the library"),
          () => this.request(t("Save the look of {name} as a style in the library.", { name: made.name }))),
        button(t("What made this"), t("The words it was made from"), () => { what.hidden = !what.hidden; }),
      ]),
      what,
    ]);
  }

  /** Put a made picture where `role` says: straight there where there is one
   *  such place, or from a list of them. */
  put(anchor, made, role) {
    const spots = (this.talk.bench?.pictureSpots?.() ?? []).filter((spot) => spot.place.role === role);
    const place = (spot) => {
      const together = this.talk.hand.made.filter((other) => other.batch === made.batch);
      const why = spot.why ?? this.talk.bench?.putPicture(spot.place, made.file, madeOf(made, together));
      this.say(why || t("{name} is on the film: {where}.", { name: made.name, where: spot.label }));
    };
    if (!spots.length) { this.say(t("There is no such place for a picture on this screen.")); return; }
    if (spots.length === 1) { place(spots[0]); return; }
    openChoicePopover(anchor, { title: t("{name} on the film", { name: made.name }), options: spots,
      label: (spot) => spot.label, sub: (spot) => spot.why ?? null, onPick: place });
  }

  /** A question: its choices, a line of their own, and the press that answers.
   *  One question with one choice is answered by choosing. */
  drawQuestion(item) {
    const open = item.state === "open" && this.talk.pending?.item === item;
    const direct = item.questions.length === 1 && !item.questions[0].several;
    const blocks = item.questions.map((question, at) => {
      const answer = item.answers[at];
      const options = question.options.map((option) => {
        const button = el("button", { class: "mmc-sh-option", "aria-pressed": String(answer.chosen.includes(option.label)), disabled: !open,
          onclick: () => {
            const has = answer.chosen.includes(option.label);
            // Keeping it and fixing something are not both chosen.
            answer.chosen = !question.several ? [option.label] : has ? answer.chosen.filter((label) => label !== option.label)
              : [...(option.keep ? [] : answer.chosen.filter((label) => !question.options.some((other) => other.keep && other.label === label))), option.label];
            if (direct) { this.talk.answerQuestion(); return; }
            item.redraw = true;
            this.render();
          } }, [
          ...(option.file ? [el("img", { src: viewUrl(option.file, { preview: true }), alt: "" })] : []),
          el("span", { class: "mmc-sh-optwords" }, [el("b", { text: option.label }), ...(option.detail ? [el("small", { text: option.detail })] : [])]),
        ]);
        return button;
      });
      const own = el("input", { class: "mmc-sh-own", type: "text", value: answer.typed, placeholder: t("Something else"),
        "aria-label": t("Something else"), disabled: !open,
        oninput: (event) => { answer.typed = event.target.value; },
        onkeydown: (event) => { event.stopPropagation(); if (event.key === "Enter" && event.target.value.trim()) this.talk.answerQuestion(); } });
      return el("fieldset", { class: "mmc-sh-q" }, [el("legend", { text: question.question }), ...options, own]);
    });
    const said = item.state === "expired" ? t("No longer waiting for an answer.") : "";
    return el("div", { class: `mmc-sh-ask${open ? "" : " done"}` }, [
      el("div", { class: "mmc-sh-ask-head", text: t("Stagehand asks") }),
      ...blocks,
      ...(open ? [el("button", { class: "mmc-sh-btn primary", text: t("Answer"), onclick: () => this.talk.answerQuestion() })] : []),
      ...(said ? [el("div", { class: "mmc-sh-quiet", text: said })] : []),
    ]);
  }

  /** What a check found. */
  drawReview(item) {
    const { found, name } = item;
    const opinion = found.opinion ? [this.drawOpinion(name, found.opinion, item.file)] : [];
    // Looked at by the persona alone: nothing was checked, and nothing is said about that.
    if (found.skipped && opinion.length) return opinion[0];
    if (!found.checked) {
      return el("div", { class: "mmc-sh-review" }, [el("div", { class: "mmc-sh-verdict", text: t("{name} was not checked: {why}", { name, why: found.why ?? "" }) }), ...opinion]);
    }
    const { ok, missing, unlike, faults, notes } = findingsOf(found);
    const line = (mark, kind, words, where) => el("li", { class: kind }, [el("i", { "aria-hidden": "true", text: mark }),
      el("span", { text: where ? `${words} (${where})` : words })]);
    return el("div", { class: `mmc-sh-review${found.passed ? " passed" : ""}` }, [
      el("div", { class: "mmc-sh-verdict" }, [el("span", { text: found.passed ? t("{name}: nothing found wrong.", { name }) : t("{name} is not good enough yet.", { name }) }),
        ...(item.file ? [el("button", { class: "mmc-sh-link", text: t("Look"), onclick: () => this.look(item.file, /\.(mp4|webm|mov|mkv)( \[\w+\])?$/i.test(item.file) ? "video" : "image") })] : [])]),
      el("ul", {}, [
        ...missing.map((row) => line("✕", "bad", row.what, row.where)),
        ...unlike.map((row) => line("✕", "bad", row.what)),
        ...faults.map((row) => line("✕", "bad", row.what, row.where)),
        ...ok.map((words) => line("✓", "good", words)),
        ...notes.map((words) => line("?", "unsure", words)),
      ]),
      ...(found.frames ? [el("div", { class: "mmc-sh-quiet", text: t("Judged from frames, not from the video.") })] : []),
      ...opinion,
    ]);
  }

  /** What the persona attached thought of a result, in its own words. */
  drawOpinion(name, opinion, file = "") {
    if (opinion.failed) {
      return el("div", { class: "mmc-sh-opinion" }, [el("div", { class: "mmc-sh-quiet", text: t("{persona} could not look at {name}: {why}", { persona: opinion.name, name, why: opinion.failed }) })]);
    }
    return el("div", { class: `mmc-sh-opinion${opinion.again ? " again" : ""}` }, [
      el("div", { class: "mmc-sh-verdict" }, [el("span", { text: t(opinion.again ? "{persona} would make {name} again" : "{persona} would keep {name}", { persona: opinion.name, name }) }),
        ...(file ? [el("button", { class: "mmc-sh-link", text: t("Look"), onclick: () => this.look(file, /\.(mp4|webm|mov|mkv)( \[\w+\])?$/i.test(file) ? "video" : "image") })] : [])]),
      el("blockquote", { text: opinion.says }),
      ...(opinion.again && opinion.change ? [el("div", { class: "mmc-sh-quiet", text: t("Would change: {change}", { change: opinion.change }) })] : []),
    ]);
  }

  /** A memory the model wrote: what, and Undo and Edit while it still stands. */
  drawMemory(item) {
    const lead = { remember: t("Remembered"), change_memory: t("Changed memory"), forget_memory: t("Forgot") }[item.name];
    const scope = this.scopeLabel(item.entry.scope);
    const words = el("span", { class: "mmc-sh-memwords", text: item.entry.text });
    const doors = [];
    if (item.state === "done") {
      if (item.name !== "forget_memory") {
        doors.push(el("button", { class: "mmc-sh-link", text: t("Edit"), onclick: () => this.editInline(words, item.entry.text, (text) => this.talk.editMemory(item, text)) }));
      }
      doors.push(el("button", { class: "mmc-sh-link", text: t("Undo"), onclick: () => this.talk.undoMemory(item) }));
    }
    const said = { undone: t("Undone."), stale: t("Memory has changed since.") }[item.state];
    return el("div", { class: `mmc-sh-mem${item.state === "done" ? "" : " done"}` }, [
      el("i", { "aria-hidden": "true", text: "✦" }),
      el("span", { class: "mmc-sh-memline" }, [el("b", { text: `${lead}: ` }), words, el("small", { text: ` · ${scope}` })]),
      ...doors,
      ...(said ? [el("span", { class: "mmc-sh-quiet", text: said })] : []),
      ...(item.problem ? [el("div", { class: "mmc-sh-render-problem", text: item.problem })] : []),
    ]);
  }

  /** An entry of the library it used or wrote: what was done with it, its
   *  picture or that one is being drawn, and the way to its page. One it wrote
   *  is tinted, and can be taken out again from here. */
  drawEntry(item) {
    const { entry } = item;
    const state = entry.render?.state;
    const wrote = !item.used && !item.gone;
    const eyebrow = [item.used ? t("Reused") : item.changed ? t("Changed") : t("New entry"), entry.category === "style" ? t("Style") : entry.label && t(entry.label),
      item.gone ? t("No longer in the library") : state === "rendering" ? t("Rendering") : state === "failed" ? t("Preview failed") : ""];
    const picture = entry.thumb ?? previewUrl(entry);
    return el("div", { class: `mmc-sh-entry${item.gone ? " gone" : ""}${wrote ? " wrote" : ""}` }, [
      picture && !item.gone ? el("img", { src: picture, alt: "", onerror: (event) => event.target.remove() })
        : el("i", { class: "mmc-sh-entry-none", "data-state": state ?? null, "aria-hidden": "true" }),
      el("div", { class: "mmc-sh-entry-words", title: entry.prompt }, [
        el("small", { text: eyebrow.filter(Boolean).join(" · "), title: entry.render?.error ?? "" }), el("b", { text: entry.title })]),
      ...(wrote && !item.changed ? [el("button", { class: "mmc-sh-link", text: t("Delete"), title: t("Take it out of the library. The film keeps its words."),
        onclick: () => writeLibrary("entry/remove", { id: entry.id }).then(() => this.libraryChanged(), (problem) => this.say(problem.message)) })] : []),
      // A card of a conversation saved before cards kept their category has none to open.
      ...(!item.gone && entry.category ? [el("button", { class: "mmc-sh-link", text: t("Open"), title: t("Open it in the library"),
        onclick: () => this.openEntry(entry) })] : []),
    ]);
  }

  /** The library at an entry's page. With no node behind it: what is on the
   *  film is the conversation's to change while it is going on. */
  async openEntry({ category, id }) {
    const { openPresetLibrary } = await import("./presetlib.js");
    await openPresetLibrary({ scope: "style", category, entry: id });
    this.libraryChanged();
  }

  /** The library was or may be different: read again what the cards show. */
  libraryChanged() {
    const cards = this.talk.items.filter((item) => item.kind === "entry" && !item.entry.thumb);
    if (!cards.length) return;
    loadLibrary().then(({ entries }) => {
      let changed = false;
      for (const item of cards) {
        const now = entries.find((entry) => entry.id === item.entry.id);
        const was = JSON.stringify([item.entry, item.gone === true]);
        if (now) Object.assign(item, { entry: cardEntry(now), gone: false }); else item.gone = true;
        if (JSON.stringify([item.entry, item.gone === true]) !== was) { item.redraw = true; changed = true; }
      }
      if (changed) this.talk.changed();
    }, () => { /* the cards stay as they were */ });
  }

  /** A family's name for a scope, from the list the panel last read. */
  scopeLabel(scope) {
    if (scope === "general") return t("General");
    if (String(scope).startsWith("persona:")) {
      const who = String(scope).slice("persona:".length);
      return t("As {name}", { name: this.memory?.personas?.find((persona) => persona.id === who)?.label ?? personas()?.personas.find((persona) => persona.id === who)?.name ?? who });
    }
    const id = String(scope).replace(/^family:/, "");
    return this.memory?.families?.find((family) => family.id === id)?.label ?? id;
  }

  /** Turn `words` into a field in place: Enter keeps it, Escape leaves it. */
  editInline(words, text, keep) {
    const field = el("input", { class: "mmc-sh-own", type: "text", value: text, maxlength: "300", "aria-label": t("Edit memory") });
    const done = (save) => {
      field.replaceWith(words);
      if (save && field.value.trim() && field.value.trim() !== text) keep(field.value.trim());
    };
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); done(true); }
      else if (event.key === "Escape") { event.preventDefault(); done(false); }
    });
    field.addEventListener("blur", () => field.isConnected && done(true));
    words.replaceWith(field);
    field.focus();
  }

  // ---- the memory panel ------------------------------------------------------------

  toggleMemory(open = this.memoryPanel.hidden) {
    this.memoryPanel.hidden = !open;
    this.memoryButton.setAttribute("aria-pressed", String(open));
    if (open) { this.toggleHistory(false); this.memoryChanged(); }
  }

  /** Memory was or may be different: read it again while the panel shows. */
  memoryChanged() {
    if (this.memoryPanel.hidden && this.memory) return;
    listMemory().then((memory) => { this.memory = memory; memorySwitch.on = memory.enabled !== false; this.memoryProblem = ""; this.renderMemory(); },
      (problem) => { this.memoryProblem = problem.message; this.renderMemory(); });
  }

  /** Write through the panel, then read the list again; the model hears of it
   *  with the next message. */
  memoryDo(work, news) {
    work().then(() => { if (news) this.talk.memoryNews(news); this.memoryChanged(); },
      (problem) => { this.memoryProblem = problem.message; this.renderMemory(); });
  }

  renderMemory() {
    if (this.memoryPanel.hidden) return;
    const memory = this.memory ?? { enabled: true, entries: [], used: 0, cap: 1, families: [] };
    const on = el("button", { class: "mmc-sh-chipbtn", "aria-pressed": String(memory.enabled), text: memory.enabled ? t("Memory on") : t("Memory off"),
      title: t("Off, Stagehand is told nothing it remembered and cannot save. What is saved stays."),
      onclick: () => this.memoryDo(() => setMemoryOn(!memory.enabled), memory.enabled ? "The person switched memory off." : "The person switched memory on.") });
    const meter = el("span", { class: "mmc-sh-memmeter", title: t("How much of the room for memory is used") }, [
      el("i", { style: { width: `${Math.min(100, Math.round((100 * memory.used) / Math.max(1, memory.cap)))}%` } })]);
    const scopes = [["general", t("General")], ...(memory.personas ?? []).map((persona) => [`persona:${persona.id}`, t("As {name}", { name: persona.label })]),
      ...memory.families.map((family) => [`family:${family.id}`, family.label])];
    const groups = scopes.map(([scope, label]) => [label, memory.entries.filter((entry) => entry.scope === scope)]).filter(([, rows]) => rows.length);
    const rows = groups.flatMap(([label, entries]) => [el("div", { class: "mmc-sh-group", text: label }),
      ...entries.map((entry) => this.memoryRow(entry))]);
    if (this.memoryProblem) rows.push(el("div", { class: "mmc-sh-render-problem", text: this.memoryProblem }));
    if (!memory.entries.length) rows.push(el("div", { class: "mmc-sh-quiet", text: t("Nothing remembered yet. Stagehand saves what you correct and what you say you always want; you can add something here too.") }));
    // Writing one by hand: the words, and where it holds.
    const text = el("input", { class: "mmc-sh-search", type: "text", maxlength: "300", placeholder: t("Something to remember"), "aria-label": t("Something to remember"),
      onkeydown: (event) => { event.stopPropagation(); if (event.key === "Enter") add(); } });
    const where = el("select", { class: "mmc-sh-memscope", "aria-label": t("Where it holds") },
      scopes.map(([scope, label]) => el("option", { value: scope, text: label })));
    const add = () => {
      const words = text.value.trim();
      if (!words) return;
      this.memoryDo(() => addMemory(words, where.value), `The person added a memory: "${words}".`);
    };
    this.memoryPanel.replaceChildren(
      el("div", { class: "mmc-sh-hhead" }, [on, meter]),
      el("div", { class: "mmc-sh-hlist" }, rows),
      el("div", { class: "mmc-sh-memadd" }, [text, where, el("button", { class: "mmc-sh-btn", text: t("Add"), onclick: add })]));
  }

  memoryRow(entry) {
    const words = el("span", { class: "mmc-sh-memwords", text: entry.text });
    return el("div", { class: "mmc-sh-memrow" }, [
      words,
      ...(entry.session ? [el("button", { class: "mmc-sh-link", text: t("From"), title: t("Open the conversation that saved it"),
        disabled: this.talk.working ? "" : undefined,
        onclick: () => this.talk.open(entry.session).then(() => this.toggleMemory(false), (problem) => { this.memoryProblem = problem.message; this.renderMemory(); }) })] : []),
      el("button", { class: "mmc-sh-link", text: t("Edit"),
        onclick: () => this.editInline(words, entry.text, (text) => this.memoryDo(() => changeMemory(entry.id, text), `The person changed a memory to: "${text}".`)) }),
      el("button", { class: "mmc-sh-icon", "aria-label": t("Delete"), title: t("Delete"),
        onclick: () => this.memoryDo(() => forgetMemory(entry.id), `The person removed a memory: "${entry.text}".`) }, [glyph("M5 5l8 8M13 5l-8 8")]),
    ]);
  }

  /** Who it works as: the button names the persona attached, and the strip
   *  has a chip for each, one lit. Pressing the lit one takes it off. The
   *  change counts from the next message, in this conversation and every
   *  other. */
  renderPersona() {
    const now = attachedPersona();
    this.personaButton.textContent = now ? t("As {name}", { name: now.name }) : t("No persona");
    this.personaButton.title = now ? [now.name, now.role].filter(Boolean).join(", ")
      : t("Attach a persona: Stagehand then works as them, with their kit, their taste and their own memory.");
    this.personaButton.classList.toggle("on", Boolean(now));
    if (this.personaStrip.hidden) return;
    const attach = (id) => attachPersona(id).then((attached) => {
      const who = personas()?.personas.find((persona) => persona.id === attached);
      // Only a conversation under way has to be told; a new one starts as them.
      if (this.talk.hand.messages.length) this.talk.memoryNews(who ? `The person attached the persona ${who.name}: you work as them from here.` : "The person took the persona off: you are Stagehand again from here.");
    }, (problem) => this.say(problem.message));
    this.personaStrip.replaceChildren(
      ...(personas()?.personas ?? []).map((persona) => el("button", { class: "mmc-sh-allow mmc-sh-persona", "aria-pressed": String(persona.id === now?.id), "data-persona": persona.id,
        text: persona.name, title: [persona.role, ...persona.kit].filter(Boolean).join("\n"),
        onclick: () => attach(persona.id === now?.id ? "" : persona.id) })),
      el("button", { class: "mmc-sh-link", text: t("Edit personas"), title: t("Open the Library's Personas: make one, or change a card or a kit."),
        onclick: () => this.openEntry({ category: PERSONA, id: now?.id ?? null }) }));
  }

  /** The chips: one per group of tools. Off, its tools are refused for the
   *  rest of the conversation. */
  renderAllows() {
    const { room } = this.talk, groups = groupsOf(room);
    const on = groups.filter((group) => this.talk.allowed[group] !== false).length;
    this.allowButton.textContent = on === groups.length ? t("Can change all") : t("Can change {n} of {of}", { n: on, of: groups.length });
    this.allows.replaceChildren(...groups.map((group) => {
      const allowed = this.talk.allowed[group] !== false;
      return el("button", { class: "mmc-sh-allow", "aria-pressed": String(allowed), "data-group": group,
        text: t(ALLOW_NAMES[group]), title: t(ALLOW_TITLES[group]),
        onclick: () => this.talk.allow(group, !allowed) });
    }), ...(room.checks ? [el("button", { class: "mmc-sh-allow", "aria-pressed": String(checkingOn()), "data-group": "checking",
      text: t("Check its work"), title: t("A second viewer checks every picture it makes, and a render started from its card. Off, it checks only when you ask."),
      onclick: () => { setChecking(!checkingOn()); this.renderAllows(); } })] : []));
  }

  /** A render Stagehand offered: what it would be, and the person's doors. */
  drawRender(item) {
    const offered = item.state === "offered";
    const said = { queued: t("Queued."), declined: t("Not rendered."), stale: t("No longer offered: the film may have changed since.") }[item.state];
    return el("div", { class: `mmc-sh-render${offered ? "" : " done"}` }, [
      el("div", { class: "mmc-sh-render-head", text: t("Render the film?") }),
      el("div", { class: "mmc-sh-render-what", text: item.text }),
      ...(item.problem ? [el("div", { class: "mmc-sh-render-problem", text: item.problem })] : []),
      offered
        ? el("div", { class: "mmc-sh-render-doors" }, [
          el("button", { class: "mmc-sh-btn primary", text: t("Render"), disabled: this.talk.working,
            title: t("Queues the film as it is now, the way Shoot does."), onclick: () => this.talk.answerRender(item, true) }),
          el("button", { class: "mmc-sh-btn", text: t("Not yet"), disabled: this.talk.working, onclick: () => this.talk.answerRender(item, false) }),
        ])
        : el("div", { class: "mmc-sh-quiet", text: said ?? "" }),
    ]);
  }

  enlarge(url) {
    enlarge(url, this.node, "mmc-sh-zoom");
  }
}
