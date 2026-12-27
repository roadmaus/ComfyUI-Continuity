// A training set as the Dataset bench holds it: the document, what may be done
// to it, and how each change is taken back. No DOM and no server, so node can
// run all of it (`tests/test_dataset_mirror.py`).
//
// The shape is `creator/dataset.py`'s and the server has the last word on it:
// `clean` there rebuilds every document that is saved.
//
// **A step back is a patch, not a copy.** `History` records what each touched
// thing was — this file's caption, that frame — and puts back those and
// nothing else. A run that lands forty captions while the person types in
// another one can then be undone without taking their typing with it.
//
// **Typing keeps the parts.** A caption is a list of `[part, text]`, and what
// the editor hands back is one string. `retext` finds what changed and gives
// it to the part it was typed in, so a correction in the middle of the clothes
// is still clothes afterwards.

/** `whole` is a caption as a model writes it, in one piece; the others are the
 *  parts of one that came apart, and of what is heard. */
export const PARTS = ["whole", "look", "who", "does", "wears", "where", "cam", "light", "sound", "words"];

/** What a trigger word is made of, a beginning and an ending (spec, §3). Two LoRAs
 *  with the same word cannot be used together, so every set gets its own.
 *
 *  Every pair was put through the tokenizer of Krea 2 and H3 and falls into pieces
 *  that mean nothing. That is easily lost: "briskv" is read as "brisk" and a "v",
 *  "zwalk" has "walk" in it. Check all pairs again before adding to either. */
const BEGINNINGS = ["bl", "br", "dl", "dr", "fl", "fr", "gl", "gr", "gw", "j", "kn", "kr", "kv", "ml", "mr", "n", "pl", "sn", "tr", "vl", "vr", "zl", "zw"];
const ENDINGS = ["ilv", "olv", "ulv", "irlk", "urlk", "olk", "ulk", "ezk", "izk", "ozk", "uzk"];

const TOKEN = /\{(s[0-9a-z]{1,12})\}/g;

/** Every id in the document is random. A counter would give a new file the id
 *  of a removed one, and with it whatever the server had written down about it. */
function freshId(prefix, rows) {
  const taken = new Set(rows.map((row) => row.id));
  for (;;) {
    const id = prefix + Math.random().toString(36).slice(2, 9).padEnd(7, "0");
    if (!taken.has(id)) return id;
  }
}

/** A new set, not yet saved: the server gives it its id, and the models and
 *  everything set per model, which only `dataset.py` knows. A style or an action has one trigger for everything, so it starts with the
 *  subject and the frame every file goes in. */
export function blank(name, teaches, models) {
  const doc = { v: 1, name, teaches, models, subjects: [], frames: [], rules: {}, asks: {}, files: [], notes: [], distinct: [] };
  if (teaches === "style" || teaches === "action") frameFor(doc, [addSubject(doc, { name, word: freeWord(doc) })]);
  return doc;
}

export const byId = (rows, id) => rows.find((row) => row.id === id) ?? null;

// ---- captions ----------------------------------------------------------------

/** A caption as it is stored, subjects as tokens. */
export const rawText = (parts) => (parts ?? []).map(([, text]) => text).join("");

/** Whether a file has a caption for a model. */
export const captioned = (file, model) => rawText(file.captions[model]?.parts).trim() !== "";

const article = (noun) => (/^(?!uni|use|eu|one)[aeiou]/i.test(noun) ? "an" : "a");

/** What training reads: `dataset.caption_text`, for the screen. */
export function captionText(parts, subjects) {
  const met = new Set();
  const text = rawText(parts);
  return text.replace(TOKEN, (token, id, at) => {
    const subject = byId(subjects, id);
    if (!subject) return token;
    const word = subject.word || subject.name || "";
    if (met.has(id) || !subject.class) return word;
    met.add(id);
    // The caption may go on to say what they are: "zwxem, a young woman in a coat".
    const noun = literal(subject.class.trim().split(/\s+/).at(-1));
    if (new RegExp(`^,\\s+an?\\s+(?:[^\\s,.;:]+\\s+){0,3}${noun}(?![\\p{L}\\p{N}_])`, "iu").test(text.slice(at + token.length))) return word;
    return `${word}, ${article(subject.class)} ${subject.class}`;
  }).trim();
}

/** Who LoRA Isolation has a folder for: `dataset.isolated`. `model` is a row of
 *  the server's table. */
export function isolated(doc, model) {
  if (doc.trainer !== "fizgig" || doc.training !== "lora" || doc.teaches !== "people" || !doc.isolation?.[model.id]) return [];
  const kinds = model.takes.includes("audio") ? ["image"] : ["image", "video"];
  const owners = new Set(doc.files.filter((file) => kinds.includes(file.kind)).map((file) => whoIn(doc, file)[0]));
  const held = doc.subjects.filter((subject) => owners.has(subject.id));
  return held.length > 1 ? held : [];
}

/** What a file's `.txt` will say: the caption, and with LoRA Isolation everybody
 *  but the folder's own person joined to what they are (`dataset.join_others`,
 *  which says why). */
export function trainedText(doc, file, model, parts) {
  let text = captionText(parts, doc.subjects);
  const others = whoIn(doc, file).slice(1);
  for (const subject of others.length ? isolated(doc, model) : []) {
    if (!others.includes(subject.id) || !subject.word || !subject.class) continue;
    const noun = subject.class.trim().split(/\s+/).at(-1).toLowerCase();
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${literal(subject.word)}(?:,?\\s+an?\\s+${literal(noun)})?(?![\\p{L}\\p{N}_])`, "giu"),
      () => subject.word.replace(/\s+/g, "") + noun);
  }
  return text;
}

/** The caption cut where its subjects are: `[{text}|{subject}]`. A token of
 *  nobody in the set stays text, so it can be seen and deleted. */
export function pieces(text, subjects) {
  const out = [];
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    const subject = byId(subjects, match[1]);
    if (!subject) continue;
    if (match.index > at) out.push({ text: text.slice(at, match.index) });
    out.push({ subject });
    at = match.index + match[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The part a caption written from nothing starts in: what leads the captions
 *  of a set like this one (spec, §8). */
export const leadPart = (doc) => ({ action: "does", everything: "look" }[doc.teaches] ?? "who");

/** Where the token or the surrogate pair around `at` begins and ends, or null
 *  when `at` is between two whole things. A cut there would leave half a
 *  subject in each of two parts. */
function within(text, at) {
  for (const match of text.matchAll(TOKEN)) {
    const end = match.index + match[0].length;
    if (match.index < at && at < end) return [match.index, end];
  }
  const high = text.charCodeAt(at - 1), low = text.charCodeAt(at);
  return high >= 0xd800 && high < 0xdc00 && low >= 0xdc00 && low < 0xe000 ? [at - 1, at + 1] : null;
}

/** The parts of a caption after its text was edited to `next`. */
export function retext(parts, next, lead = "who") {
  const old = rawText(parts);
  if (next === old) return parts ?? [];
  if (!old) return next ? [[lead, next]] : [];
  const most = Math.min(old.length, next.length);
  let head = 0;
  while (head < most && old[head] === next[head]) head += 1;
  for (let cut; (cut = within(old, head) ?? within(next, head));) head = cut[0];
  let tail = 0;
  while (tail < most - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  for (let cut; tail > 0;) {
    if ((cut = within(old, old.length - tail))) tail = old.length - cut[1];
    else if ((cut = within(next, next.length - tail))) tail = next.length - cut[1];
    else break;
  }
  const end = old.length - tail;
  const typed = next.slice(head, next.length - tail);
  const out = [];
  let at = 0, given = false;
  for (const [part, text] of parts) {
    const stop = at + text.length;
    let kept = text.slice(0, Math.max(0, head - at));
    // Typed at the join of two parts it goes on with the one before; typed
    // over something, it takes the place of what it replaced.
    if (!given && (head < stop || (head === stop && (end === head || stop === old.length)))) {
      kept += typed;
      given = true;
    }
    kept += text.slice(Math.max(0, Math.min(text.length, end - at)));
    if (kept) out.push([part, kept]);
    at = stop;
  }
  // A part whose words were all deleted leaves the space it stood behind. That
  // is the next one's to keep, or it would go on as a part of nothing.
  for (let n = out.length - 2; n >= 0; n -= 1) {
    if (!out[n][1].trim()) out.splice(n, 2, [out[n + 1][0], out[n][1] + out[n + 1][1]]);
  }
  return out;
}

/** The parts of a file's caption: the long one, or from 1 on a shorter one. */
export const partsOf = (file, model, at = 0) => (at ? file?.captions[model]?.shorter?.[at - 1] : file?.captions[model]?.parts) ?? [];

/** Put a caption typed by hand on a file; an empty one is taken off. `at` is
 *  which of its lengths, the long one first. */
export function typeCaption(doc, fileId, model, text, at = 0) {
  const file = byId(doc.files, fileId);
  const held = file.captions[model];
  const parts = retext(partsOf(file, model, at), text, leadPart(doc));
  const next = { ...held, parts: at ? held?.parts ?? [] : parts, by: "hand" };
  if (at) {
    next.shorter = [...(held?.shorter ?? [])];
    while (next.shorter.length < at) next.shorter.push([]);
    next.shorter[at - 1] = parts;
  }
  // Typed over, a change of Stagehand's is the person's caption now, and what
  // was found or put right in the old words is not about these.
  if (!at) delete next.was;
  delete next.checked;
  delete next.fixed;
  if (!next.shorter?.some((one) => one.length)) delete next.shorter;
  if (next.parts.length || next.shorter) file.captions[model] = next; else delete file.captions[model];
}

// ---- what Stagehand changed --------------------------------------------------
//
// `was` holds a caption's parts as they stood before Stagehand changed it, until
// the person keeps the change or puts it back. A second change before that
// leaves the first `was`: what the person last agreed to is what to go back to.

/** Put a caption Stagehand wrote on a file, remembering what it replaced. */
export function landCaption(doc, fileId, model, caption) {
  const file = byId(doc.files, fileId);
  const held = file.captions[model];
  const was = held?.was ?? held?.parts ?? [];
  const next = { ...caption };
  delete next.was;
  if (rawText(was).trim() && rawText(was) !== rawText(next.parts)) next.was = was;
  file.captions[model] = next;
}

/** The files whose caption for a model has a change nobody has judged. */
export const unjudged = (doc, model) => doc.files.filter((file) => file.captions[model]?.was).map((file) => file.id);

/** Keep what Stagehand changed in these files' captions, or put them back. One
 *  that is put back is the person's from then on: a run that may rewrite
 *  Stagehand's own must not bring the change in again. */
export function judge(doc, fileIds, model, keep) {
  for (const file of doc.files) {
    const caption = file.captions[model];
    if (!caption?.was || !fileIds.includes(file.id)) continue;
    if (!keep) {
      Object.assign(caption, { parts: caption.was, by: "hand" });
      delete caption.checked;
      delete caption.fixed;
    }
    delete caption.was;
  }
}

/** Two captions side by side, for the eye: `[{text, kind}]`, where kind is
 *  "same", "gone" or "new". Compared by words, a subject's token being one. */
export function compared(was, now) {
  const cut = (text) => text.match(/\{s[0-9a-z]{1,12}\}|[\p{L}\p{N}_'’-]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
  const a = cut(was), b = cut(now);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const from = a.slice(head, a.length - tail), to = b.slice(head, b.length - tail);
  const best = Array.from({ length: from.length + 1 }, () => new Uint16Array(to.length + 1));
  for (let i = from.length - 1; i >= 0; i -= 1) for (let j = to.length - 1; j >= 0; j -= 1) {
    best[i][j] = from[i] === to[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  }
  const out = [];
  const say = (kind, text) => {
    if (!text) return;
    if (out.at(-1)?.kind === kind) out.at(-1).text += text; else out.push({ kind, text });
  };
  say("same", a.slice(0, head).join(""));
  // What went and what came between two words that stayed, each in one piece: a
  // new sentence is not shown shuffled into the old one at every space.
  let gone = "", came = "";
  const flush = () => { say("gone", gone); say("new", came); gone = came = ""; };
  let i = 0, j = 0;
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && from[i] === to[j]) {
      const next = i + 1 < from.length && j + 1 < to.length && from[i + 1] === to[j + 1];
      if (/^\s+$/.test(from[i]) && (gone || came) && !next) { gone += from[i]; came += to[j]; } else { flush(); say("same", from[i]); }
      i += 1; j += 1;
    } else if (j >= to.length || (i < from.length && best[i + 1][j] >= best[i][j + 1])) { gone += from[i]; i += 1; }
    else { came += to[j]; j += 1; }
  }
  flush();
  say("same", a.slice(a.length - tail).join(""));
  return out;
}

const literal = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A name written out where its token belongs, turned into the token. */
export function tokened(text, subjects) {
  for (const { id, name } of subjects) {
    if (name) text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${literal(name)}(?![\\p{L}\\p{N}_])`, "gu"), `{${id}}`);
  }
  return text;
}

/** One part of a caption said in other words; "" takes the part out. What
 *  stood around the old words, a comma before or a full stop after, is kept, so
 *  the caption still reads as one. */
export function withPart(parts, part, words) {
  const text = words.replace(/\s+/g, " ").trim();
  const at = parts.findIndex(([name]) => name === part);
  const out = parts.filter(([name], n) => name !== part || n === at).map((row) => [...row]);
  const bare = text.replace(/^[\s,.;:]+|[\s,.;:]+$/g, "");
  if (at >= 0) {
    const old = parts[at][1];
    const lead = /^[\s,.;:]*/.exec(old)[0], end = /[\s,.;:]*$/.exec(old.slice(lead.length))[0];
    if (bare) out[at][1] = lead + bare + (/[!?"”]$/.test(bare) ? end.replace(/[.]/g, "") : end);
    else {
      out.splice(at, 1);
      if (out[at - 1] && /[.!?]/.test(end) && !/[.!?]["”]?\s*$/.test(out[at - 1][1])) out[at - 1][1] = `${out[at - 1][1].replace(/[\s,;:]+$/, "")}${end}`;
      if (at === 0 && out[0]) out[0][1] = out[0][1].replace(/^[\s,.;:]+/, "");
    }
    return out;
  }
  if (!bare) return out;
  const order = PARTS.indexOf(part);
  const after = out.findLastIndex(([name]) => PARTS.indexOf(name) < order) + 1;
  const next = out[after]?.[1] ?? "";
  // The person, what they do, wear and where are one sentence: a part among
  // them goes on with it, and the full stop moves behind the new words.
  const flows = (name) => ["who", "does", "wears", "where"].includes(name);
  if (after && flows(part) && flows(out[after - 1][0])) out[after - 1][1] = out[after - 1][1].replace(/\.\s*$/, "");
  const before = out[after - 1]?.[1] ?? "";
  const apart = !before || /[.!?]["”]?\s*$/.test(before);
  const lead = !before || /\s$/.test(before) ? "" : apart ? " " : ", ";
  const said = apart ? bare.charAt(0).toUpperCase() + bare.slice(1) : bare;
  const goesOn = next && !apart && /^\s*[,;\p{Ll}]/u.test(next);
  out.splice(after, 0, [part, `${lead}${said}${goesOn || /[.!?]["”]?$/.test(bare) ? "" : "."}`]);
  if (next && !/^[\s,.;:!?]/.test(next)) out[after + 1][1] = ` ${next}`;
  return out;
}

// ---- what a comparison found -------------------------------------------------
//
// `checked` is on a caption that was compared with its file, with what is shown
// instead for each part that is wrong. A caption written again is a new one and
// has not been compared. `fixed` holds the parts that were put right after a
// look at the file: the writer is told them when it writes this caption again,
// for as long as the trim, the crop and the still are the same.

/** Say one part of a caption as the file shows it, in every length that has the
 *  part, or in the long one -> whether there was a caption to change. */
export function fixCaption(doc, fileId, model, part, words) {
  const file = byId(doc.files, fileId);
  const held = file.captions[model];
  if (!held) return false;
  const next = structuredClone(held);
  next.parts = withPart(held.parts, part, words);
  if (held.shorter) next.shorter = held.shorter.map((parts) => (parts.some(([name]) => name === part) ? withPart(parts, part, words) : parts));
  const of = { trim: file.trim ?? null, crop: file.crop ?? null, still: file.still?.at ?? null };
  const about = ({ trim, crop, still }) => JSON.stringify([trim, crop, still]);
  const before = held.fixed && about(held.fixed) === about(of) ? held.fixed.parts : {};
  // The whole of one said anew is this caption, and no correction for the next.
  if (part !== "whole") next.fixed = structuredClone({ ...of, parts: { ...before, [part]: words.replace(/\s+/g, " ").trim() } });
  if (next.checked) delete next.checked.wrong[part];
  landCaption(doc, fileId, model, next);
  return true;
}

/** Take back what a comparison doubted in a file: somebody looked, and the
 *  captions are right. */
export function settleDoubts(doc, fileId) {
  for (const caption of Object.values(byId(doc.files, fileId).captions)) if (caption.checked) caption.checked.wrong = {};
}

/** The same words everywhere: `find` replaced by `put` in these files' captions
 *  for these models, the shorter ones too -> `[file id, model]` of each changed.
 *  Whole words, in either case; one that began with a capital keeps it. */
export function replaceWords(doc, fileIds, models, find, put) {
  const wanted = new RegExp(`(?<![\\p{L}\\p{N}_])${literal(find)}(?![\\p{L}\\p{N}_])`, "giu");
  const capital = (text) => /^\p{Lu}/u.test(text);
  const swap = (parts) => parts.map(([part, text]) => [part, text.replace(wanted, (met) =>
    (capital(met) && !capital(find) ? put.charAt(0).toUpperCase() + put.slice(1) : put))]).filter(([, text]) => text);
  const done = [];
  for (const file of doc.files) {
    if (!fileIds.includes(file.id)) continue;
    for (const model of models) {
      const held = file.captions[model];
      if (!held) continue;
      const next = { ...held, parts: swap(held.parts), ...(held.shorter ? { shorter: held.shorter.map(swap) } : {}),
        ...(held.fixed ? { fixed: { ...held.fixed, parts: Object.fromEntries(swap(Object.entries(held.fixed.parts))) } } : {}) };
      if (JSON.stringify([next.parts, next.shorter]) === JSON.stringify([held.parts, held.shorter])) continue;
      landCaption(doc, file.id, model, next);
      done.push([file.id, model]);
    }
  }
  return done;
}

/** The shorter captions a set wants beside the long one, by name. */
export const shorterFor = (doc, model) => ({ two: ["short"], three: ["medium", "short"] }[doc.lengths?.[model]] ?? []);

// ---- who is in a file --------------------------------------------------------

/** A new trigger word to propose, with a first letter nobody in the set has, or
 *  "" when there is none left. */
export function freeWord(doc) {
  const letters = new Set(doc.subjects.map((subject) => subject.word?.[0]?.toLowerCase()));
  const any = (rows) => rows[Math.floor(Math.random() * rows.length)];
  const free = BEGINNINGS.filter((start) => !letters.has(start[0]));
  return free.length ? any(free) + any(ENDINGS) : "";
}

export function addSubject(doc, { name, word = "", class: kind = "", traits = null }) {
  const id = freshId("s", doc.subjects);
  doc.subjects.push({ id, name, word, class: kind, face: null, traits });
  return id;
}

/** Change a subject's name, word or class. The frame that is theirs alone goes
 *  by their name, so it follows unless it has been given one of its own. */
export function changeSubject(doc, id, given) {
  const subject = byId(doc.subjects, id);
  const was = subject.name;
  Object.assign(subject, given);
  for (const frame of doc.frames) {
    if (frame.subjects.length === 1 && frame.subjects[0] === id && frame.name === was) frame.name = subject.name;
  }
}

/** The subjects of the frame a file is in. */
export const whoIn = (doc, file) => byId(doc.frames, file.frame)?.subjects ?? [];

/** Take somebody out of the set. Captions that name them by their chip say
 *  their name instead, so that no sentence loses its subject. */
export function removeSubject(doc, id) {
  const name = byId(doc.subjects, id)?.name ?? "";
  const plain = (parts) => parts.map(([part, text]) => [part, text.replaceAll(`{${id}}`, name)]);
  setWho(doc, doc.files.map((file) => file.id), id, false);
  dropFrames(doc, (frame) => frame.subjects.includes(id));
  doc.subjects = doc.subjects.filter((subject) => subject.id !== id);
  for (const file of doc.files) {
    for (const caption of Object.values(file.captions)) {
      caption.parts = plain(caption.parts);
      if (caption.shorter) caption.shorter = caption.shorter.map(plain);
    }
  }
}

/** Change what the set teaches. A style and an action have one trigger that
 *  every file is under, so the first subject becomes it and the rest go. */
export function setTeaches(doc, teaches) {
  doc.teaches = teaches;
  if (teaches !== "style" && teaches !== "action") return;
  for (const subject of doc.subjects.slice(1)) removeSubject(doc, subject.id);
  const id = doc.subjects[0]?.id ?? addSubject(doc, { name: doc.name, word: freeWord(doc) });
  byId(doc.subjects, id).class = "";
  setWho(doc, doc.files.map((file) => file.id), id, true);
}

const GRID = 370, LEFT = 30, TOP = 70, ACROSS = 3, GAP = 60, FRAME_W = 1190, FRAME_H = 900;

/** The frame with exactly these subjects, made when there is none -> its id,
 *  or null for nobody. Frames stand in a row and grow downwards, and what is in
 *  none of them goes to their left, so nothing ever lands on anything. */
export function frameFor(doc, subjects) {
  const wanted = doc.subjects.map((subject) => subject.id).filter((id) => subjects.includes(id));
  if (!wanted.length) return null;
  const same = doc.frames.find((frame) => frame.subjects.length === wanted.length
    && wanted.every((id) => frame.subjects.includes(id)));
  if (same) return same.id;
  const names = wanted.map((id) => byId(doc.subjects, id).name);
  const id = freshId("g", doc.frames);
  doc.frames.push({ id, name: names.join(" + "), subjects: wanted,
    x: doc.frames.reduce((right, frame) => Math.max(right, frame.x + frame.w + GAP), 0), y: 0, w: FRAME_W, h: FRAME_H });
  return id;
}

/** Where a file is on the board: its own place is measured from its frame. */
export function placeOf(doc, file) {
  const frame = byId(doc.frames, file.frame);
  return { x: file.x + (frame?.x ?? 0), y: file.y + (frame?.y ?? 0) };
}

/** Change where things are, and take the notes on them along. */
function carrying(doc, change) {
  const where = () => new Map([...doc.frames.map((frame) => [frame.id, { x: frame.x, y: frame.y }]), ...doc.files.map((file) => [file.id, placeOf(doc, file)])]);
  const before = where();
  change();
  if (!doc.notes.length) return;
  const after = where();
  for (const note of doc.notes) {
    const id = note.on?.file ?? note.on?.frame, from = before.get(id), to = after.get(id);
    if (from && to) { note.x += to.x - from.x; note.y += to.y - from.y; }
  }
}

/** Give files the next free places of a frame, or of the board outside them. */
function settle(doc, files, frameId) { carrying(doc, () => pack(doc, files, frameId)); }

function pack(doc, files, frameId) {
  const moving = new Set(files.map((file) => file.id));
  const left = frameId ? LEFT : LEFT - GAP - FRAME_W;
  const full = new Set();
  for (const file of doc.files) {
    if (file.frame !== frameId || moving.has(file.id)) continue;
    // A file's height is not known here; as tall as it is wide is the guess.
    const span = (from) => [Math.floor((from + 1) / GRID), Math.floor((from + file.w - 1) / GRID)];
    const [c0, c1] = span(file.x - left), [r0, r1] = span(file.y - TOP);
    for (let row = r0; row <= r1; row += 1) for (let col = c0; col <= c1; col += 1) full.add(`${col},${row}`);
  }
  let place = 0;
  for (const file of files) {
    while (full.has(`${place % ACROSS},${Math.floor(place / ACROSS)}`)) place += 1;
    Object.assign(file, { frame: frameId, x: left + (place % ACROSS) * GRID, y: TOP + Math.floor(place / ACROSS) * GRID });
    place += 1;
  }
  const frame = byId(doc.frames, frameId);
  if (frame) frame.h = Math.max(frame.h, ...files.map((file) => file.y + GRID + LEFT));
}

/** Say that a subject is, or is not, in these files. */
export function setWho(doc, fileIds, subjectId, on) {
  const groups = new Map();
  for (const file of doc.files) {
    if (!fileIds.includes(file.id)) continue;
    const now = whoIn(doc, file);
    if (now.includes(subjectId) === on) continue;
    const frame = frameFor(doc, on ? [...now, subjectId] : now.filter((id) => id !== subjectId));
    groups.set(frame, [...(groups.get(frame) ?? []), file]);
  }
  for (const [frame, files] of groups) settle(doc, files, frame);
}

/** One person's face out of a picture, as a file of the set of its own: the same
 *  file on the disk with another crop -> its id. */
export function addFace(doc, fileId, subjectId, crop) {
  const { file: path, kind, mask } = byId(doc.files, fileId);
  const [id] = addFiles(doc, [{ path, kind, crop, mask, face: true }]);
  setWho(doc, [id], subjectId, true);
  return id;
}

/** Another part of a picture or a clip, as a file of the set of its own: the
 *  same source, the same people and the same mask, without a caption -> its id. */
export function addCrop(doc, fileId, crop) {
  const { file: path, kind, trim, mask, frame } = byId(doc.files, fileId);
  const [id] = addFiles(doc, [{ path, kind, trim, crop, mask }]);
  if (byId(doc.files, id).frame !== frame) moveFiles(doc, [id], frame);
  return id;
}

/** Split a file into parts of it, each a file of its own: `{crop}` for a panel of
 *  a picture, `{trim}` for a piece of a clip -> their ids. The whole one is left
 *  out, unless it is to train beside them. */
export function splitFile(doc, fileId, parts, keep = false) {
  const { file: path, kind, trim, crop, mask, frame, mute } = byId(doc.files, fileId);
  const ids = addFiles(doc, parts.map((part) => ({ path, kind, trim, crop, mask, ...part })));
  for (const id of ids) byId(doc.files, id).mute = mute;
  moveFiles(doc, ids, frame);
  if (!keep) leaveOut(doc, [fileId], true);
  return ids;
}

/** Leave files out of the captions, the checks and the export, or take them in
 *  again. They stay in the set with everything they have. */
export function leaveOut(doc, fileIds, out) {
  for (const file of doc.files) if (fileIds.includes(file.id)) file.out = out;
}

// ---- files that look alike ----------------------------------------------------

/** What of a picture's size is of use: more than a megapixel is not trained on. */
const USED = 1024 * 1024;

/** Files that look alike, together, the one to keep first -> `[[file]]`. `pairs`
 *  are the server's, `numbers(file)` what it measured or null. Every file of a
 *  group is alike to its first one, and not only to a neighbour: a long burst
 *  would otherwise be one group whose ends have nothing to do with each other. */
export function alikeGroups(doc, pairs, numbers) {
  const near = new Map();
  for (const [a, b] of pairs) for (const [one, other] of [[a, b], [b, a]]) near.set(one, (near.get(one) ?? new Set()).add(other));
  // What somebody called good stays, then a clearly larger one, then the sharpest.
  const worth = (file) => {
    const { width, height, sharp } = numbers(file);
    return [Number(file.approved), Math.round(2 * Math.log2(Math.min(width * height, USED))), sharp ?? 0];
  };
  const rows = doc.files.filter((file) => near.has(file.id) && !file.out && numbers(file)).map((file) => ({ file, worth: worth(file) }));
  rows.sort((a, b) => b.worth[0] - a.worth[0] || b.worth[1] - a.worth[1] || b.worth[2] - a.worth[2]);
  const apart = (a, b) => (doc.distinct ?? []).some((group) => group.includes(a) && group.includes(b));
  const taken = new Set(), out = [];
  for (const { file } of rows) {
    if (taken.has(file.id)) continue;
    const others = rows.filter((row) => row.file !== file && !taken.has(row.file.id) && near.get(file.id).has(row.file.id) && !apart(file.id, row.file.id));
    if (!others.length) continue;
    const group = [file, ...others.map((row) => row.file)];
    for (const one of group) taken.add(one.id);
    out.push(group);
  }
  const place = new Map(doc.files.map((file, at) => [file.id, at]));
  const first = (group) => Math.min(...group.map((file) => place.get(file.id)));
  return out.sort((a, b) => first(a) - first(b));
}

/** Say that files that look alike are all wanted. */
export function tellApart(doc, fileIds) { doc.distinct = [...(doc.distinct ?? []), fileIds]; }

/** Put a mask on pictures by its name, or take theirs off with null. */
export function setMask(doc, fileIds, mask) {
  for (const file of doc.files) if (file.kind === "image" && fileIds.includes(file.id)) file.mask = mask;
}

/** Put files into a frame there is, by its id, or outside all of them. */
export function moveFiles(doc, fileIds, frameId) {
  settle(doc, doc.files.filter((file) => fileIds.includes(file.id) && file.frame !== frameId), frameId);
}

// ---- the board ---------------------------------------------------------------

/** Take frames away, and what was noted on them: a note on nothing would be
 *  one on the whole set. */
function dropFrames(doc, which) {
  const gone = new Set(doc.frames.filter(which).map((frame) => frame.id));
  doc.frames = doc.frames.filter((frame) => !gone.has(frame.id));
  doc.notes = doc.notes.filter((note) => !gone.has(note.on?.frame));
}

/** Take one frame away. Its files stay, outside every frame. */
export function removeFrame(doc, id) {
  settle(doc, doc.files.filter((file) => file.frame === id), null);
  dropFrames(doc, (frame) => frame.id === id);
}

/** The frame at a place on the board, the one on top first. */
export const frameAt = (doc, x, y) => doc.frames.findLast((frame) => x >= frame.x && y >= frame.y && x < frame.x + frame.w && y < frame.y + frame.h) ?? null;

/** Files dragged by so much. In a set of people the frame a file's middle is
 *  dropped in says who is in it; in the others there is one frame, which every
 *  file stays in. `size(file)` is how large it is drawn. */
export function dragFiles(doc, fileIds, dx, dy, size = (file) => ({ w: file.w, h: file.w })) {
  carrying(doc, () => {
    for (const file of doc.files) {
      if (!fileIds.includes(file.id)) continue;
      const at = placeOf(doc, file), { w, h } = size(file);
      const x = at.x + dx, y = at.y + dy;
      const frame = doc.teaches === "people" ? frameAt(doc, x + w / 2, y + h / 2) : byId(doc.frames, file.frame);
      file.frame = frame?.id ?? null;
      file.x = frame ? Math.max(0, x - frame.x) : x;
      file.y = frame ? Math.max(0, y - frame.y) : y;
      if (!frame) continue;
      frame.w = Math.max(frame.w, file.x + w + LEFT);
      frame.h = Math.max(frame.h, file.y + h + LEFT);
    }
  });
}

export function dragFrame(doc, id, dx, dy) {
  carrying(doc, () => { const frame = byId(doc.frames, id); frame.x += dx; frame.y += dy; });
}

/** A frame is never smaller than what is in it. */
export function sizeFrame(doc, id, w, h) {
  const held = doc.files.filter((file) => file.frame === id);
  Object.assign(byId(doc.frames, id), {
    w: Math.max(GRID, w, ...held.map((file) => file.x + file.w)), h: Math.max(GRID, h, ...held.map((file) => file.y + file.w)),
  });
}

export function sizeFile(doc, id, w) { byId(doc.files, id).w = Math.min(4000, Math.max(80, w)); }

/** Put everything in rows: the files of each frame, the frames beside one
 *  another, and what is in none of them to their left. */
export function tidy(doc) {
  carrying(doc, () => {
    let right = 0;
    const rows = (files, left, across) => files.forEach((file, at) =>
      Object.assign(file, { w: 340, x: left + (at % across) * GRID, y: TOP + Math.floor(at / across) * GRID }));
    const wide = (n) => Math.max(ACROSS, Math.ceil(Math.sqrt(n * 1.4)));
    for (const frame of doc.frames) {
      const files = doc.files.filter((file) => file.frame === frame.id), across = wide(files.length);
      Object.assign(frame, { x: right, y: 0, w: LEFT + across * GRID + LEFT + 20, h: Math.max(FRAME_H, TOP + Math.ceil(files.length / across) * GRID + LEFT) });
      rows(files, LEFT, across);
      right += frame.w + GAP;
    }
    const outside = doc.files.filter((file) => !file.frame), across = wide(outside.length);
    rows(outside, -GAP - across * GRID, across);
  });
}

// ---- notes -------------------------------------------------------------------

/** `on` is `{file, area?, at?}`, `{frame}` or null for the whole set. */
export function addNote(doc, { x, y, text, on = null }) {
  const id = freshId("n", doc.notes);
  doc.notes.push({ id, x, y, text, on, state: "waiting", answer: "" });
  return id;
}

/** A note that says something else waits again. */
export function changeNote(doc, id, text) {
  const note = byId(doc.notes, id);
  if (note.text !== text) Object.assign(note, { text, state: "waiting", answer: "" });
}

export function answerNote(doc, id, answer) { Object.assign(byId(doc.notes, id), { state: "done", answer }); }

export function removeNote(doc, id) { doc.notes = doc.notes.filter((note) => note.id !== id); }

/** The notes Stagehand has not answered. */
export const waiting = (doc) => doc.notes.filter((note) => note.state === "waiting" && note.text.trim());

// ---- files -------------------------------------------------------------------

/** Put picked files in the set -> their ids. The same file may come twice: two
 *  stretches of one clip are two things to train on. */
export function addFiles(doc, rows) {
  const frame = doc.teaches === "style" || doc.teaches === "action"
    ? frameFor(doc, doc.subjects.map((subject) => subject.id)) : null;
  const added = rows.map((row) => {
    const file = { id: freshId("f", doc.files), file: row.path, kind: row.kind, trim: row.trim ?? null,
      crop: row.crop ?? null, mute: false, frame, x: 0, y: 0, w: 340, still: null, heard: null,
      approved: false, out: false, face: row.face === true, mask: row.mask ?? null, captions: {} };
    doc.files.push(file);
    return file;
  });
  if (added.length) settle(doc, added, frame);
  return added.map((file) => file.id);
}

// ---- captions that came with the files ---------------------------------------

/** What a caption's file is called: a caption goes with the file of its name. */
export const CAPTION_FILE = /\.(txt|caption)$/i;
/** The server keeps no longer one (`dataset.CAPTION_MAX`). */
export const CAPTION_MAX = 12000;

const stem = (path) => path.replace(/\.[^./]+$/, "");
const nameIn = (path) => path.slice(path.lastIndexOf("/") + 1);

/** Which caption goes with which file: `a.txt` or `a.png.txt` in the folder
 *  `a.png` is in -> `{file path: caption path}`. */
export function pairs(files, captions) {
  const by = new Map(captions.map((path) => [stem(path), path]));
  return new Map(files.map((path) => [path, by.get(stem(path)) ?? by.get(path)]).filter(([, caption]) => caption));
}

const MASK_FILE = /-masklabel$/i;
const MASK_FOLDER = /(^|\/)_?masks?\//i;

/** Which pictures are masks of others: `a-masklabel.png` beside `a.jpg`, as
 *  Fizgig and OneTrainer name them, or one of the same name in a folder `masks`,
 *  as ai-toolkit is given them -> `{of: {picture: mask}, alone: [mask]}`. A
 *  picture in such a folder that belongs to no other is a picture. */
export function masksAmong(paths) {
  const of = new Map(), alone = [], by = new Map();
  const beside = (path) => stem(path).replace(MASK_FILE, "");
  const isMask = (path) => MASK_FILE.test(stem(path));
  const plain = (path) => !isMask(path) && !MASK_FOLDER.test(path);
  for (const path of paths.filter(plain)) by.set(stem(path), [...(by.get(stem(path)) ?? []), path]);
  for (const path of paths.filter((one) => !plain(one))) {
    const pictures = isMask(path) ? by.get(beside(path)) ?? by.get(beside(path).replace(MASK_FOLDER, "$1")) : by.get(stem(path).replace(MASK_FOLDER, "$1"));
    for (const picture of pictures ?? []) of.set(picture, path);
    if (!pictures && isMask(path)) alone.push(path);
  }
  return { of, alone };
}

/** The pictures of the set that masks brought in on their own belong to, by name
 *  -> `[file id, mask path]`. */
export function masksInSet(doc, masks) {
  const name = (path) => stem(nameIn(path)).replace(MASK_FILE, "");
  return doc.files.filter((file) => file.kind === "image").flatMap((file) => {
    const own = stem(nameIn(file.file.replace(/ \[(input|output|temp)\]$/, "").replaceAll("\\", "/")));
    const met = masks.filter((path) => name(path) === own);
    return met.length === 1 ? [[file.id, met[0]]] : [];
  });
}

/** The files of the set that captions brought in on their own belong to, by name
 *  -> `[file id, caption path]`. Two captions of one name could be either's. */
export function pairsInSet(doc, captions) {
  const once = captions.filter((path) => captions.filter((other) => stem(nameIn(other)) === stem(nameIn(path))).length === 1);
  return doc.files.flatMap((file) => {
    const name = nameIn(file.file.replace(/ \[(input|output|temp)\]$/, "").replaceAll("\\", "/"));
    const [caption] = pairs([name], once.map(nameIn)).values();
    return caption ? [[file.id, once.find((path) => nameIn(path) === caption)]] : [];
  });
}

/** Give a file the caption that came with it, for each of `models` that has none
 *  -> whether any took it. It is the person's. Lines are lengths of one caption
 *  where the set has several, else one text; H3's own fields stay as they are,
 *  and are H3's only. */
export function importCaption(doc, fileId, models, text) {
  const file = byId(doc.files, fileId);
  const fields = /^\s*integrated_multimodal_description:/.test(text);
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let took = false;
  for (const model of models) {
    if (!lines.length || captioned(file, model) || (fields && model !== "h3")) continue;
    const lengths = 1 + shorterFor(doc, model).length;
    const said = fields ? [text.trim()] : lengths > 1 ? lines.slice(0, lengths) : [lines.join(" ")];
    said.forEach((one, at) => typeCaption(doc, fileId, model, one, at));
    took = true;
  }
  return took;
}

/** Take the captions off these files, every model's, whoever wrote them. A file
 *  without one is no example for the others either. */
export function stripCaptions(doc, fileIds) {
  for (const file of doc.files) if (fileIds.includes(file.id)) Object.assign(file, { captions: {}, approved: false });
}

export function removeFiles(doc, fileIds) {
  const gone = new Set(fileIds);
  doc.files = doc.files.filter((file) => !gone.has(file.id));
  for (const subject of doc.subjects) if (gone.has(subject.face)) subject.face = null;
  doc.notes = doc.notes.filter((note) => !gone.has(note.on?.file));
}

// ---- undo --------------------------------------------------------------------

const LISTS = ["subjects", "frames", "files", "notes"];
/** What is not a step: which model is on screen, and the server's own marks. */
const NOT_A_STEP = new Set(["id", "rev", "v", "shown"]);

/** The document as its separate things, each as text: what a step compares. */
function things(doc) {
  const out = new Map();
  for (const [key, value] of Object.entries(doc)) {
    if (NOT_A_STEP.has(key)) continue;
    if (key === "rules") for (const [part, rule] of Object.entries(value)) out.set(`rules/${part}`, JSON.stringify(rule));
    if (key === "rules") continue;
    if (!LISTS.includes(key)) { out.set(`doc/${key}`, JSON.stringify(value)); continue; }
    out.set(`order/${key}`, JSON.stringify(value.map((row) => row.id)));
    for (const row of value) {
      const { captions, ...rest } = row;
      // A run sets a clip's still while the person may be trimming the clip, so
      // the still is a thing of its own, and only its place is kept in the row.
      if (rest.still) {
        out.set(`stills/${row.id}`, JSON.stringify(rest.still));
        rest.still = null;
      }
      out.set(`${key}/${row.id}`, JSON.stringify(rest));
      for (const [model, caption] of Object.entries(captions ?? {})) {
        out.set(`captions/${row.id}/${model}`, JSON.stringify(caption));
      }
    }
  }
  return out;
}

/** What has to be put back to get from `after` to `before`: `null` is "take
 *  this away". */
function difference(before, after) {
  const patch = new Map();
  for (const [key, text] of before) if (after.get(key) !== text) patch.set(key, text);
  for (const key of after.keys()) if (!before.has(key)) patch.set(key, null);
  return patch;
}

function putBack(doc, patch) {
  const read = (text) => (text === null ? null : JSON.parse(text));
  for (const [key, text] of patch) {
    const [kind, id] = key.split("/");
    if (kind === "doc") doc[id] = read(text);
    else if (kind === "rules") { if (text === null) delete doc.rules[id]; else doc.rules[id] = read(text); }
    else if (LISTS.includes(kind)) {
      const at = doc[kind].findIndex((row) => row.id === id);
      if (text === null) { if (at >= 0) doc[kind].splice(at, 1); continue; }
      const own = kind === "files" ? { still: doc.files[at]?.still ?? null, captions: doc.files[at]?.captions ?? {} } : {};
      const row = { ...read(text), ...own };
      if (at >= 0) doc[kind][at] = row; else doc[kind].push(row);
    }
  }
  // Captions and stills after the files they are on, and the order once everything is there.
  for (const [key, text] of patch) {
    const [kind, id, model] = key.split("/");
    if (kind === "captions") {
      const file = byId(doc.files, id);
      if (!file) continue;
      if (text === null) delete file.captions[model]; else file.captions[model] = read(text);
    }
    if (kind === "stills" && byId(doc.files, id)) byId(doc.files, id).still = read(text);
    if (kind === "order" && text !== null) {
      const place = new Map(read(text).map((one, at) => [one, at]));
      doc[id].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity));
    }
  }
}

const MOST = 200;

export class History {
  constructor() {
    this.back = [];
    this.forth = [];
    this.run = null;
  }

  /** Change the document as one step -> whether anything changed. Steps with
   *  the same `run` after one another are one: a sentence typed is taken back
   *  as a sentence. `rest()` ends a run.
   *
   *  With `join` the step belongs to `run` wherever that is in the stack: what
   *  Stagehand lands over some minutes is one step, whatever was typed in
   *  between. That holds only where the two never touch the same thing, so a
   *  change to something another step has touched since is a step of its own. */
  step(doc, change, run = null, { join = false } = {}) {
    const before = things(doc);
    change(doc);
    const patch = difference(before, things(doc));
    if (!patch.size) return false;
    const mine = join ? this.back.findLastIndex((step) => step.run === run) : -1;
    const into = join ? (this.back.slice(mine + 1).some((step) => [...patch.keys()].some((key) => step.patch.has(key))) ? null : this.back[mine])
      : run !== null && run === this.run ? this.back.at(-1) : null;
    if (into) {
      for (const [key, text] of patch) if (!into.patch.has(key)) into.patch.set(key, text);
    } else {
      this.back.push({ run, patch });
      if (this.back.length > MOST) this.back.shift();
    }
    if (!into || !join) this.run = run;
    this.forth = [];
    return true;
  }

  rest() { this.run = null; }

  undo(doc) { return this.turn(doc, this.back, this.forth); }

  redo(doc) { return this.turn(doc, this.forth, this.back); }

  turn(doc, from, to) {
    this.run = null;
    const step = from.pop();
    if (!step) return false;
    const before = things(doc);
    putBack(doc, step.patch);
    // Under no run: what a run lands after its first half was undone is a step
    // of its own.
    to.push({ run: null, patch: difference(before, things(doc)) });
    return true;
  }
}
