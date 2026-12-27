// Stagehand's tools on the Dataset bench, and the bench as a room of its own
// (`stagehand.js` `PIECE` says what a room is). The spec is
// `specs/dataset-bench-spec.md`, §10.
//
// The rules are the other tools': each does one thing, checks it, and answers
// with what now stands there. Three things differ from a piece.
//
// - **A tool lands its change itself**, through the bench (`datasethand.js`),
//   and waits until the set is saved. What a change made stale is found by the
//   server, off the saved set, and a rule has to answer with it.
// - **A change asked for in words is for every model.** It is about what is in
//   the picture, not about how one model likes it said. What a person types is
//   for the caption they typed it in.
// - **Files are named by their id.** The same clip can be in a set twice, with
//   two trims, so its name does not say which.
//
// Adding and removing files, the models and the export are not here: they are
// the person's, and the model is told to say so.

import { attachedPicture, clipPart, MOST_PICTURES, SHARED_TOOLS, textArg as text } from "./stagehand.js";
import {
  addSubject, answerNote, byId, captioned, captionText, changeSubject, fixCaption, frameFor, freeWord, moveFiles, PARTS, partsOf,
  rawText, replaceWords, setTeaches, settleDoubts, shorterFor, tokened, waiting, whoIn,
} from "./datasetdoc.js";
import { filesWith, says } from "./datasetchecks.js";
import { canCaption, heardIn, missing, outdated, unchecked } from "./datasetrun.js";
import { t } from "./i18n.js";

/** How many files a tool's answer lists, and how many characters of captions. */
const MOST_FILES = 80, MOST_WORDS = 24000;
/** How many files `review_files` shows at once. A request carries six pictures
 *  of the tools' (`stagehand.PICTURES_KEPT`) and drops the oldest three at a
 *  time, so four are all there whatever was looked at before. */
const MOST_REVIEWED = 4;
/** In how many files `fix_captions` words a caption for one message. More is
 *  work for `write_captions`, which gives every file a request of its own. */
const MOST_WORDED = 40;
const TOKEN = /\{(s[0-9a-z]{1,12})\}/g;
const TEACHES = ["people", "style", "action", "everything"];
const LENGTHS = ["long", "medium", "short"];

const str = { type: "string" }, num = { type: "number" };
const strings = { type: "array", items: str };
const partName = { type: "string", enum: PARTS };

// ---- names --------------------------------------------------------------------

const nameOf = (file) => file.file.replace(/ \[(input|output|temp)\]$/, "").split("/").pop();
const KIND = { image: "picture", video: "clip", audio: "recording" };

/** The file an id or a name stands for. */
function fileIn(doc, given) {
  const wanted = String(given ?? "").trim();
  const found = byId(doc.files, wanted);
  if (found) return found;
  const named = doc.files.filter((file) => nameOf(file) === wanted);
  if (named.length === 1) return named[0];
  if (named.length) throw new Error(`"${wanted}" is in the set ${named.length} times: use an id, ${named.map((file) => file.id).join(" or ")}`);
  throw new Error(`there is no file "${wanted}" in the set: use an id as see_set or read_captions gives it`);
}

function filesIn(doc, given) {
  const names = Array.isArray(given) ? given : [given];
  if (!names.length || names.some((name) => !String(name ?? "").trim())) throw new Error("files has to be a list of file ids, or [\"all\"]");
  if (names.includes("all")) return doc.files;
  return [...new Set(names.map((name) => fileIn(doc, name)))];
}

/** The models named, by id or as the bench calls them; all of the set's when
 *  none are. */
function modelsIn(bench, given) {
  const { doc } = bench;
  if (given === undefined || given === null || (Array.isArray(given) && !given.length)) return doc.models;
  return [...new Set((Array.isArray(given) ? given : [given]).map((name) => {
    const wanted = String(name).trim().toLowerCase();
    const found = doc.models.find((id) => id === wanted || bench.model(id).label.toLowerCase() === wanted);
    if (!found) throw new Error(`the set has no captions for "${name}": it has them for ${doc.models.join(", ")}`);
    return found;
  }))];
}

function partIn(given) {
  if (!PARTS.includes(given)) throw new Error(`there is no part "${given}": they are ${PARTS.join(", ")}`);
  return given;
}

function subjectIn(doc, given) {
  const wanted = String(given ?? "").trim().replace(/^\{(.*)\}$/, "$1");
  const found = byId(doc.subjects, wanted) ?? doc.subjects.find((one) => one.name.toLowerCase() === wanted.toLowerCase());
  if (!found) throw new Error(`there is nobody called "${given}" in the set${doc.subjects.length ? `: they are ${doc.subjects.map(subjectWords).join(", ")}` : ""}`);
  return found;
}

const subjectWords = (one) => `{${one.id}} ${one.name}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (files) => files.slice(0, MOST_FILES).map((file) => file.id).join(", ") + (files.length > MOST_FILES ? ` and ${files.length - MOST_FILES} more` : "");

/** Words for a caption: names as tokens, and no token of somebody who is not
 *  in the set. */
function captionWords(doc, words) {
  const out = tokened(words, doc.subjects);
  for (const [token, id] of out.matchAll(TOKEN)) if (!byId(doc.subjects, id)) throw new Error(`${token} is nobody in the set`);
  return out;
}

// ---- saying what is there --------------------------------------------------------

function subjectLine(doc, one) {
  return [`${subjectWords(one)}: trigger word ${one.word || "not chosen yet"}`, doc.teaches === "people" && `class ${one.class || "none"}`,
    one.traits && `always looks like: ${one.traits}`, one.face && `shown by ${one.face}`].filter(Boolean).join(", ");
}

function fileLine(bench, file) {
  const { doc } = bench;
  const who = whoIn(doc, file).map((id) => `{${id}}`).join(" ");
  const without = doc.models.filter((id) => bench.model(id).takes.includes(file.kind) && !captioned(file, id));
  return [`${file.id} ${nameOf(file)}: ${KIND[file.kind]}`, file.trim && `${file.trim.start}-${file.trim.end} s`,
    file.still && `still at ${file.still.at} s`, doc.teaches === "people" && (who || "nobody named"), file.approved && "a good example", file.out && "left out by the person: not captioned, not trained on",
    without.length && `no caption for ${without.join(", ")}`, bench.gone.has(file.id) && "its file is gone"].filter(Boolean).join(", ");
}

function checkLine(bench, row) {
  const files = (row.files ?? []).map((id) => byId(bench.doc.files, id)).filter(Boolean);
  return `${row.stop ? "Stops an export: " : ""}${row.model ? `${bench.model(row.model).label}: ` : ""}${says(row)}${files.length ? ` (${plural(files.length, "file")}: ${files.slice(0, 12).map((file) => file.id).join(", ")}${files.length > 12 ? " …" : ""})` : ""}`;
}

/** What a note is on, in words. */
function noteOn(doc, note) {
  const file = byId(doc.files, note.on?.file), frame = byId(doc.frames, note.on?.frame);
  return file ? `on ${note.on.area ? "a marked part of " : ""}${file.id} ${nameOf(file)}` : frame ? `on everything in "${frame.name}"` : "on the whole set";
}

/** The waiting notes as a message, and the marked parts as its pictures. */
export function notesMessage(doc) {
  const files = [], lines = [];
  for (const note of waiting(doc)) {
    const file = byId(doc.files, note.on?.file);
    let where = noteOn(doc, note);
    if (note.on?.area && file && files.length < MOST_PICTURES) {
      const [x, y, w, h] = note.on.area, held = file.crop ?? { x: 0, y: 0, w: 1, h: 1 };
      // The area is of the framed picture, and a framing of a framing is one too.
      const crop = { ...held, x: held.x + x * held.w, y: held.y + y * held.h, w: Math.max(0.01, w * held.w), h: Math.max(0.01, h * held.h) };
      files.push({ file: file.file, kind: "image", crop, ...(file.kind === "video" ? { at: { fraction: 0, start: note.on.at ?? 0, end: (note.on.at ?? 0) + 1 } } : {}) });
      where += `, picture ${files.length}`;
    }
    lines.push(`- ${note.id}, ${where}: ${note.text.trim()}`);
  }
  return { words: `${t("My notes on the set:")}\n${lines.join("\n")}`, files };
}

const TEACHES_WORDS = { people: "people", style: "a style", action: "an action", everything: "everything, with no trigger word" };

function countLine(bench) {
  const { doc } = bench;
  const kinds = Object.keys(KIND).map((kind) => [doc.files.filter((file) => file.kind === kind).length, KIND[kind]]).filter(([n]) => n);
  return `${plural(doc.files.length, "file")}${kinds.length ? ` (${kinds.map(([n, name]) => plural(n, name)).join(", ")})` : ""}. Captions: ${doc.models.map((id) => {
    const takes = doc.files.filter((file) => bench.model(id).takes.includes(file.kind));
    return `${takes.filter((file) => captioned(file, id)).length} of ${takes.length} for ${bench.model(id).label} (${id})`;
  }).join(", ")}.`;
}

function setText(bench) {
  const { doc } = bench;
  const outside = doc.files.filter((file) => !file.frame);
  const rules = Object.entries(doc.rules);
  return [
    `The set "${doc.name}". It teaches ${TEACHES_WORDS[doc.teaches]}, as ${doc.training === "full" ? "a full fine-tune" : "a LoRA"} trained with ${doc.trainer === "fizgig" ? "Fizgig" : "ai-toolkit"}. The bench shows the captions for ${bench.model().label}.`,
    countLine(bench),
    doc.subjects.length ? `Subjects:\n${doc.subjects.map((one) => `- ${subjectLine(doc, one)}`).join("\n")}` : doc.teaches === "everything" ? "" : "No subjects yet.",
    rules.length ? `Rules:\n${rules.map(([part, rule]) => `- ${part}: ${rule}`).join("\n")}` : "No rules.",
    doc.teaches === "people" ? `Frames (who is in a file):\n${[...doc.frames.map((frame) => `- ${frame.id} "${frame.name}" (${frame.subjects.map((id) => `{${id}}`).join(" ")}): ${plural(doc.files.filter((file) => file.frame === frame.id).length, "file")}`),
      ...(outside.length ? [`- none (nobody named): ${plural(outside.length, "file")}`] : [])].join("\n")}` : "",
    `Files:\n${doc.files.slice(0, MOST_FILES).map((file) => `- ${fileLine(bench, file)}`).join("\n")}${doc.files.length > MOST_FILES ? `\n${doc.files.length - MOST_FILES} more: read_captions and find_files reach them.` : ""}`,
    doc.notes.length ? `Notes:\n${doc.notes.map((note) => `- ${note.id} ${noteOn(doc, note)}: ${note.text}${note.state === "done" ? ` (answered: ${note.answer})` : " (waiting)"}`).join("\n")}` : "",
    bench.checks.length ? `What the checks found:\n${bench.checks.map((row) => `- ${checkLine(bench, row)}`).join("\n")}` : "The checks found nothing.",
  ].filter(Boolean).join("\n\n");
}

/** What is on the person's screen: short, and nothing the model did not ask
 *  for but what "this" and "these" mean. */
export function setScreen(bench) {
  const { doc } = bench;
  if (!doc) return null;
  const chosen = doc.files.filter((file) => bench.chosen.has(file.id));
  return {
    name: "dataset", family: null, pictures: [],
    text: [
      `The person is on the Dataset bench, on the set "${doc.name}", which teaches ${TEACHES_WORDS[doc.teaches]}. It shows the captions for ${bench.model().label}.`,
      doc.subjects.length ? `Subjects: ${doc.subjects.map(subjectWords).join(", ")}.` : "",
      countLine(bench),
      chosen.length ? `Selected: ${chosen.length === 1 ? fileLine(bench, chosen[0]) : `${plural(chosen.length, "file")}, ${listed(chosen)}`}.` : "Nothing is selected.",
      waiting(doc).length ? `${plural(waiting(doc).length, "note")} waiting. The person sends them when they want them done.` : "",
    ].filter(Boolean).join("\n"),
  };
}

/** What a change made stale, and what to do about it. */
function staleWords(bench) {
  const old = outdated(bench);
  if (!old.length) return "No caption has to be written again.";
  return `${plural(old.length, "caption")} in ${plural(new Set(old.map(([id]) => id)).size, "file")} ${old.length === 1 ? "was" : "were"} written from what stood before and ${old.length === 1 ? "is" : "are"} stale now: write_captions with files ["changed"] writes those again and no others. Captions the person wrote by hand are never counted here.`;
}

/** What a caption is marked with when it is read. */
function marks(bench, file, model) {
  const held = file.captions[model];
  return [held.by === "hand" && "by hand", held.by === "stagehand" && filesWith(bench.checks, "stale", model).has(file.id) && "stale",
    held.was && "changed, not kept yet"].filter(Boolean).join(", ");
}

const compact = (value) => JSON.stringify(value, (key, held) => (held === "" || held === null || (Array.isArray(held) && !held.length) ? undefined : held));

/** What was seen and heard in a file, as it is written down. */
function factsText(bench, file) {
  const facts = bench.facts[file.id];
  const heard = heardIn(bench, file);
  const cuts = facts?.cuts?.length ? `Cuts to another shot at ${facts.cuts.map((at) => `${at} s`).join(", ")}.` : "";
  return [cuts,
    heard ? `What is heard${file.heard ? ", as the person corrected it" : ""}: ${compact(heard)}` : ""].filter(Boolean).join("\n");
}

/** The files with a caption that a comparison found wrong, whichever model it
 *  is for, in the set's order. */
const inDoubt = (bench) => { const ids = filesWith(bench.checks, "doubted"); return bench.doc.files.filter((file) => ids.has(file.id)); };

/** What is doubted in a file's captions: a part once, with the models it is
 *  wrong for. */
function doubtLines(bench, file) {
  const rows = new Map();
  for (const model of bench.doc.models) {
    for (const [part, now] of Object.entries(file.captions[model]?.checked?.wrong ?? {})) {
      const row = rows.get(part) ?? { models: [], now: "" };
      row.models.push(model);
      row.now ||= now;
      rows.set(part, row);
    }
  }
  return [...rows].map(([part, { models, now }]) => `${part} (${models.join(", ")}) may be wrong${now ? `, it looks like: ${now}` : ""}.`);
}

/** The files that need a look, each with why. */
function oddOnes(bench, files) {
  const doubted = new Set(inDoubt(bench));
  const odd = files.map((file) => [file, [bench.trouble.get(file.id),
    ...bench.problems(file.id).filter((row) => row.check !== "doubted").map(says), ...(doubted.has(file) ? doubtLines(bench, file) : [])].filter(Boolean)]).filter(([, found]) => found.length);
  return odd.length ? `These need a look:\n${odd.slice(0, 40).map(([file, found]) => `- ${file.id}: ${found.join(" ")}`).join("\n")}${odd.length > 40 ? `\n${odd.length - 40} more.` : ""}` : "";
}

/** The stretch of a clip that is trained on: what is past the first 124 frames
 *  never is (`dataset_look.window`). */
function trained(file) {
  const start = file.trim?.start ?? 0;
  return { start, end: Math.min(file.trim?.end ?? Infinity, start + 124 / 24) };
}

// ---- the tools --------------------------------------------------------------------

const SET_TOOLS = {
  see_set: {
    doc: `Read the set: what it teaches, its subjects with their trigger words, the rules, who is in which files, every file in a line, how many captions there are, and what the checks found.

Returns:
    str: The set.`,
    run: (hand) => setText(hand.bench().desk),
  },

  read_captions: {
    doc: `Read captions as they stand, or one part of all of them side by side: how the hair is said in every file, say, to find the one that says it otherwise. {s1} in a caption stands for a subject, and is filled in with the trigger word when training reads it.

Args:
    files (list[str], optional): File ids. Left out, every file.
    part (str, optional): Only this part: look, who, does, wears, where, cam, light, sound or words.
    model (str, optional): h3, krea2 or moss. Left out, the one the bench shows.

Returns:
    str: The captions, a file to a line.`,
    properties: { files: strings, part: partName, model: str },
    run: (hand, draft, args) => {
      const bench = hand.bench().desk, { doc } = bench;
      const files = args.files === undefined || args.files === null ? doc.files : filesIn(doc, args.files);
      const [model] = args.model ? modelsIn(bench, args.model) : [doc.shown];
      const part = args.part ? partIn(args.part) : null;
      const out = [`Captions for ${bench.model(model).label}${part ? `, the part ${part}` : ""}:`];
      let length = 0, left = 0;
      for (const file of files) {
        if (left) { left += 1; continue; }
        const held = file.captions[model];
        const lengths = [partsOf(file, model), ...shorterFor(doc, model).map((_, at) => partsOf(file, model, at + 1))];
        const said = lengths.map((parts, at) => {
          const words = rawText(part ? parts.filter(([name]) => name === part) : parts).trim();
          return words && (at ? `  ${shorterFor(doc, model)[at - 1]}: ${words}` : words);
        }).filter(Boolean);
        const line = `${file.id}${held ? ` ${marks(bench, file, model) && `(${marks(bench, file, model)})`}`.trimEnd() : ""}: ${!bench.model(model).takes.includes(file.kind) ? "takes no caption" : !held ? "no caption" : said.join("\n") || "says nothing in this part"}`;
        length += line.length;
        if (length > MOST_WORDS) left = 1; else out.push(line);
      }
      if (left) out.push(`${plural(left, "file")} more: ask for them by id.`);
      return out.join("\n");
    },
  },

  look_at_file: {
    doc: `Look at one file of the set again yourself: the picture, or the clip as far as it is trained on. Look before you say what is in a file, or what a caption gets wrong. You are given no sound.

Args:
    file (str): Its id.
    ask (str, optional): What you want to find out, in a few words.

Returns:
    image or video: The file, with what was written down about it.`,
    properties: { file: str, ask: str },
    required: ["file"],
    ready: async (hand, args) => {
      const bench = hand.bench().desk;
      const file = fileIn(bench.doc, args.file);
      if (file.kind === "audio") throw new Error(`${file.id} is a recording: there is nothing to look at. ${factsText(bench, file)}`);
      if (bench.gone.has(file.id)) throw new Error(`the file of ${file.id} is no longer in ComfyUI's folders`);
      let shown;
      if (file.kind === "video") {
        shown = clipPart({ file: file.file, trim: trained(file) }, file.id);
      } else {
        const url = await attachedPicture({ file: file.file, clip: false, crop: file.crop }, true);
        if (!url) throw new Error(`the file of ${file.id} could not be read`);
        shown = { type: "image_url", image_url: { url } };
      }
      return [{ type: "text", text: [`${fileLine(bench, file)}.`, args.ask ? `You wanted to find out: ${text(args, "ask", "", 400)}` : "", factsText(bench, file)].filter(Boolean).join("\n") }, shown];
    },
    run: (hand, draft, args, parts) => parts,
  },

  review_files: {
    doc: `See up to ${MOST_REVIEWED} files at once, each as a small picture with its captions for every model and what a comparison doubted in them. The quick way to go through captions: look at these, put them all right with one fix_captions, then review the next. A clip is four frames in order; look_at_file shows one file larger, or a clip in motion.

Args:
    files (list[str], optional): Up to ${MOST_REVIEWED} file ids. Left out, the next files with a caption that a comparison doubted.

Returns:
    list: For each file its captions, what is doubted, and the picture. Then how many in doubt are left.`,
    properties: { files: strings },
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      await host.save();
      const { doc } = bench;
      const named = Array.isArray(args.files) ? args.files.length > 0 : Boolean(args.files);
      const all = named ? filesIn(doc, args.files) : inDoubt(bench);
      if (!all.length) return "No caption is in doubt.";
      if (named && all.length > MOST_REVIEWED) throw new Error(`${all.length} files are too many to see at once: name up to ${MOST_REVIEWED}, and the next after that`);
      const files = all.slice(0, MOST_REVIEWED), doubted = new Set(inDoubt(bench));
      const shown = await Promise.all(files.map((file) => (file.kind === "audio" || bench.gone.has(file.id) ? null
        : attachedPicture({ file: file.file, clip: file.kind === "video", crop: file.crop, trim: file.kind === "video" ? trained(file) : null }, true))));
      const left = all.length - files.length;
      const parts = [{ type: "text", text: `${plural(files.length, "file")}.${left ? ` ${left} more in doubt: call review_files again when these are done.` : ""}` }];
      for (const [at, file] of files.entries()) {
        const captions = doc.models.filter((model) => captioned(file, model)).map((model) => {
          const noted = marks(bench, file, model);
          return `${model}${noted ? ` (${noted})` : ""}:\n${partsOf(file, model).map(([part, words]) => `  ${part}: ${words.trim()}`).join("\n")}`;
        });
        parts.push({ type: "text", text: [`${fileLine(bench, file)}.`, ...captions, doubted.has(file) ? `In doubt: ${doubtLines(bench, file).join(" ")}` : "",
          shown[at] ? "The file:" : "There is no picture of it."].filter(Boolean).join("\n") });
        if (shown[at]) parts.push({ type: "image_url", image_url: { url: shown[at] } });
      }
      return parts;
    },
    run: (hand, draft, args, parts) => parts,
  },

  find_files: {
    doc: `Find files by what is in them: every file whose captions, name or what is heard in it hold all of these words.

Args:
    words (str): What to look for: "red coat", "Mara street night".

Returns:
    str: The files, each with where the words are.`,
    properties: { words: str },
    required: ["words"],
    run: (hand, draft, args) => {
      const bench = hand.bench().desk, { doc } = bench;
      const words = text(args, "words", undefined, 200).toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) throw new Error("words is empty: say what to look for");
      const rows = doc.files.map((file) => {
        const who = whoIn(doc, file).map((id) => byId(doc.subjects, id)?.name).join(" ");
        const places = [["name", `${nameOf(file)} ${who}`], ...doc.models.map((id) => [`the ${id} caption`, `${captionText(partsOf(file, id), doc.subjects)} ${who}`]),
          ["what is heard", compact(heardIn(bench, file) ?? {})]];
        const all = places.map(([, said]) => said).join(" ").toLowerCase();
        if (!words.every((word) => all.includes(word))) return null;
        return `${fileLine(bench, file)}. In ${places.filter(([, said]) => words.some((word) => said.toLowerCase().includes(word))).map(([place]) => place).join(", ")}.`;
      }).filter(Boolean);
      return rows.length ? `${plural(rows.length, "file")}:\n${rows.slice(0, MOST_FILES).join("\n")}${rows.length > MOST_FILES ? `\n${rows.length - MOST_FILES} more.` : ""}`
        : "No file holds all of these words.";
    },
  },

  write_captions: {
    doc: `Write captions, or write them again, for some files or all. Each is written from what was seen in the file, the set's rules and what a model wants; a file nobody looked at is looked at first, and its new captions are compared with it at the end. What does not fit is marked and named in the answer, for you to go through with review_files. Every file and every caption is a request of its own, so any number can be asked for in one call. It takes a while, and each caption is there as soon as it is written. The person sees every change marked and can put it back. Use it for more than a word or a phrase; fix_captions and replace_words need no writing.

What should hold for the whole set is a rule: make it with set_rule first, then write with files ["changed"]. asked is for a change to these files alone, and is forgotten afterwards.

Args:
    files (list[str]): File ids, or one of these alone: "missing" (every caption there is not), "changed" (every caption that is stale), "all".
    models (list[str], optional): h3, krea2, moss. Left out, every model of the set: leave it out unless the person named a model.
    asked (str, optional): What to change in the captions as they stand: "say that she limps".
    by_hand (bool, optional): Also write over captions the person wrote by hand. Only when they asked for that about these files. Default false.

Returns:
    str: How many were written, and the files that need a look.`,
    properties: { files: strings, models: strings, asked: str, by_hand: { type: "boolean" } },
    required: ["files"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      if (bench.run) throw new Error("captions are being written already: wait until that is done");
      await host.save();
      const { doc } = bench;
      const models = modelsIn(bench, args.models);
      const word = Array.isArray(args.files) && args.files.length === 1 ? args.files[0] : args.files;
      const files = ["missing", "changed"].includes(word) ? null : filesIn(doc, args.files);
      const takes = (file) => canCaption(bench, file);
      const wanted = (word === "missing" ? missing(bench) : word === "changed" ? outdated(bench)
        : files.filter(takes).flatMap((file) => doc.models.filter((id) => bench.model(id).takes.includes(file.kind)).map((id) => [file.id, id])))
        .filter(([, model]) => models.includes(model));
      const mine = ([id, model]) => args.by_hand !== true && captioned(byId(doc.files, id), model) && byId(doc.files, id).captions[model].by === "hand";
      const kept = [...new Set(wanted.filter(mine).map(([id]) => id))];
      // One model after the other, so that a line can be said after each.
      const writes = models.flatMap((model) => wanted.filter((one) => one[1] === model && !mine(one)));
      const out = (files ?? []).filter((file) => !takes(file));
      const beside = [kept.length && `Left as the person wrote them by hand: ${kept.join(", ")}.`,
        out.length && `Not captioned, being files that are gone or recordings nobody has said the words of (set_heard): ${listed(out)}.`].filter(Boolean);
      if (!writes.length) return [word === "changed" ? "No caption is stale." : word === "missing" ? "No caption is missing." : "Nothing was written.", ...beside].join(" ");
      const asked = captionWords(doc, text(args, "asked", "", 2000).trim());
      const run = await host.write(writes, { asked, hand });
      const ids = [...new Set(writes.map(([id]) => id))].map((id) => byId(doc.files, id)).filter(Boolean);
      return [
        `Wrote ${run.wrote} of ${plural(writes.length, "caption")}${run.stopped ? ": it was stopped before the end" : ""}.${bench.error ? ` ${bench.error}` : ""}`,
        ...beside,
        oddOnes(bench, ids),
      ].filter(Boolean).join("\n");
    },
    run: (hand, draft, args, said) => said,
  },

  check_files: {
    doc: `Have files compared with their captions, each by a request that sees that file and nothing else. What does not fit is marked, and no caption is changed: go through those with review_files. Nothing does this by itself: use it when the person doubts captions, or wants them checked.

Args:
    files (list[str]): File ids, or one of these alone: "unchecked" (every file with a caption nobody compared yet), "all".

Returns:
    str: How many were compared, and the files that need a look.`,
    properties: { files: strings },
    required: ["files"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      if (bench.run) throw new Error("captions are being written already: wait until that is done");
      await host.save();
      const { doc } = bench;
      const files = (Array.isArray(args.files) && args.files.length === 1 ? args.files[0] : args.files) === "unchecked" ? unchecked(bench) : filesIn(doc, args.files).map((file) => file.id);
      const usable = files.map((id) => byId(doc.files, id)).filter((file) => file.kind !== "audio" && canCaption(bench, file) && doc.models.some((model) => captioned(file, model))).map((file) => file.id);
      if (!usable.length) return "There is nothing to compare.";
      const run = await host.write([], { hand, check: usable });
      return [
        `Compared ${run.compared} of ${plural(usable.length, "file")}${run.stopped ? ": it was stopped before the end" : ""}.${bench.error ? ` ${bench.error}` : ""}`,
        run.doubted.length || !run.compared ? "" : "Everything fits.",
        oddOnes(bench, usable.map((id) => byId(doc.files, id)).filter(Boolean)),
      ].filter(Boolean).join("\n");
    },
    run: (hand, draft, args, said) => said,
  },

  fix_captions: {
    doc: `Put captions right, as many as you like in one call. Each fix says one part of one file's caption in other words, and the rest stays as it is. Most captions are in one piece, the part whole: give all of it, as it should read. Look at a file before you correct what is in it. For something that is so in every file, use set_rule or replace_words. It cannot write a caption that is not there, and works in ${MOST_WORDED} files for one message.

Args:
    fixes (list, optional): Each an object with:
        file (str): The file's id.
        part (str): whole, sound or words, as read_captions and review_files show them. A caption that came apart has look, who, does, wears, where, cam and light in place of whole.
        text (str): The part's words, without the comma or full stop around them, subjects as their token {s1}. "" takes the part out.
        models (list[str], optional): h3, krea2, moss. Left out, every caption of the file. Name them where the captions should differ: h3 is about a whole clip, krea2 and moss about one still of it.
    fine (list[str], optional): Ids of files you looked at whose captions are right as they stand, though a comparison doubted them.

Returns:
    str: What each caption now reads, and which fixes were refused and why.`,
    properties: {
      fixes: { type: "array", items: { type: "object", properties: { file: str, part: partName, text: str, models: strings }, required: ["file", "part", "text"] } },
      fine: strings,
    },
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk, { doc } = bench;
      const given = args.fixes === undefined || args.fixes === null ? [] : Array.isArray(args.fixes) ? args.fixes : [args.fixes];
      const fine = args.fine === undefined || args.fine === null || (Array.isArray(args.fine) && !args.fine.length) ? [] : filesIn(doc, args.fine);
      if (!given.length && !fine.length) throw new Error("nothing to do: give fixes, or the files that are fine");
      const fixes = [], refused = [];
      // One that cannot be made does not hold up the others.
      for (const [at, one] of given.entries()) {
        try {
          const file = fileIn(doc, one?.file), part = partIn(one.part);
          const named = Array.isArray(one.models) ? one.models.length > 0 : Boolean(one.models);
          let reason = "";
          const models = modelsIn(bench, one.models).filter((model) => {
            const why = !bench.model(model).takes.includes(file.kind) ? `${file.id} is a ${KIND[file.kind]}, which has no caption for ${model}`
              : !captioned(file, model) ? `${file.id} has no caption for ${model} yet: write_captions writes them, for as many files as you name`
              // Said beside the whole, a part would be there twice and once wrong.
              : partsOf(file, model).some(([name]) => name === "whole") && !["whole", "sound", "words"].includes(part) ? `the ${model} caption of ${file.id} is in one piece: give all of it, as it should read, as the part whole, or use replace_words`
              // What is heard has no place in a caption for pictures.
              : ["sound", "words"].includes(part) && !bench.model(model).takes.includes("audio") ? `a caption for ${model} has no part ${part}` : "";
            if (why && named) throw new Error(why);
            reason ||= why;
            return !why;
          });
          if (!models.length) throw new Error(reason);
          const words = captionWords(doc, text(one, "text"));
          if (part === "words" && words.trim() && !/["“”]/.test(words)) throw new Error("what is said goes in quotation marks: saying \"…\"");
          if (!host.worded.has(file.id) && host.worded.size >= MOST_WORDED) throw new Error(`you have worded captions of ${MOST_WORDED} files yourself for this message. For more, call write_captions with the files and what to change in asked, replace_words for the same words everywhere, or set_rule for what should always be so`);
          host.worded.add(file.id);
          fixes.push({ file, part, models, words });
        } catch (problem) {
          refused.push(`Fix ${at + 1}: ${problem.message}`);
        }
      }
      if (!fixes.length && !fine.length) throw new Error(refused.join("\n"));
      host.edit((draft) => {
        for (const { file, part, models, words } of fixes) for (const model of models) fixCaption(draft, file.id, model, part, words);
        for (const file of fine) settleDoubts(draft, file.id);
      });
      await host.save();
      const changed = new Map();
      for (const { file, models } of fixes) changed.set(file.id, new Set([...(changed.get(file.id) ?? []), ...models]));
      const lines = [];
      for (const [id, models] of changed) {
        for (const model of models) {
          const found = bench.checks.filter((row) => row.model === model && row.files?.includes(id) && !["no_caption", "stale", "doubted"].includes(row.check));
          lines.push(`${id} for ${bench.model(model).label} now reads:\n${rawText(partsOf(byId(doc.files, id), model))}${found.length ? `\n${found.map(says).join(" ")}` : ""}`);
        }
      }
      const left = inDoubt(bench).length;
      return [...lines, fine.length ? `Fine as they stand: ${listed(fine)}.` : "", refused.length ? `Not done:\n${refused.join("\n")}` : "",
        left ? `${plural(left, "file")} still in doubt.` : ""].filter(Boolean).join("\n");
    },
    run: (hand, draft, args, said) => said,
  },

  replace_words: {
    doc: `Put the same words in place of others in every caption that has them, the shorter ones too. For one wording that should be the same everywhere. Whole words only, in capitals or not, and only inside one part of a caption.

Args:
    find (str): The words as the captions have them.
    put (str): The words to put there. "" takes them out.
    models (list[str], optional): h3, krea2, moss. Left out, every model of the set.

Returns:
    str: How many captions changed, and in which files.`,
    properties: { find: str, put: str, models: strings },
    required: ["find", "put"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk, { doc } = bench;
      const models = modelsIn(bench, args.models);
      const find = captionWords(doc, text(args, "find", undefined, 300)).trim(), put = captionWords(doc, text(args, "put", undefined, 300)).trim();
      if (!find) throw new Error("find is empty: give the words to look for");
      if (find === put) throw new Error("find and put are the same");
      const done = host.edit((draft) => replaceWords(draft, draft.files.map((file) => file.id), models, find, put));
      if (!done.length) return `No caption has "${find}" as whole words within one part.`;
      await host.save();
      return `Changed ${plural(done.length, "caption")}: ${models.map((model) => [model, done.filter(([, id]) => id === model).map(([id]) => id)]).filter(([, ids]) => ids.length).map(([model, ids]) => `${model}: ${ids.slice(0, MOST_FILES).join(", ")}${ids.length > MOST_FILES ? " …" : ""}`).join("; ")}.`;
    },
    run: (hand, draft, args, said) => said,
  },

  set_rule: {
    doc: `Make a rule for one part of every caption, now and later: "always say her hair colour". A rule is one line in the person's sense, kept with the set. It replaces the rule that part had: keep what still holds of it. For a set that teaches an action, the rule for does is the action itself, in the exact words every caption uses.

Args:
    part (str): look, who, does, wears, where, cam, light, sound or words. Hair and face belong to who. What is heard goes into captions as it is, so sound and words need no rule.
    text (str): The rule. "" removes it.

Returns:
    str: The rule, and how many captions are stale because of it. Then write those again, unless the person only wanted the rule.`,
    properties: { part: partName, text: str },
    required: ["part", "text"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      if (args.part === "whole") throw new Error("a rule is for one part of a caption: who, does, wears, where, cam, light or look");
      const part = partIn(args.part), rule = text(args, "text", undefined, 600).replace(/\s+/g, " ").trim();
      const was = bench.doc.rules[part] ?? "";
      if (rule === was) return rule ? `That is the rule for ${part} already.` : `There is no rule for ${part}.`;
      host.edit((draft) => { if (rule) draft.rules[part] = rule; else delete draft.rules[part]; });
      await host.save();
      return `${rule ? `The rule for ${part} is now: ${rule}` : `The rule for ${part} is gone.`}${was ? ` It was: ${was}` : ""}\n${staleWords(bench)}`;
    },
    run: (hand, draft, args, said) => said,
  },

  set_subject: {
    doc: `Add somebody to the set, or change their name, trigger word, class, face or what they always look like. A new trigger word or class changes what training reads in every caption, and none has to be written again.

A trigger word is made up: letters only, five or so, ending in a consonant, nothing like a real word, each with another first letter. Left out for somebody new, a good one is chosen.

Args:
    subject (str, optional): Whom to change, by token or name. Left out, somebody new is added.
    name (str, optional): What the person calls them. Needed for somebody new.
    word (str, optional): The trigger word.
    class (str, optional): What they are: "woman", "man", "dog".
    face (str, optional): The id of a file that shows them well, by which they are told from the others.
    looks (str, optional): What is so of them in every file, in the words every caption should use: "tanned skin, short black hair, a full dark beard". No clothes and no pose. The captions about them are stale when it changes.

Returns:
    str: The subject as it stands.`,
    properties: { subject: str, name: str, word: str, class: str, face: str, looks: str },
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk, { doc } = bench;
      if (doc.teaches === "everything") throw new Error("a set that teaches everything has no subjects and no trigger word");
      const held = args.subject ? subjectIn(doc, args.subject) : null;
      if (!held && doc.teaches !== "people") throw new Error(`a set that teaches ${TEACHES_WORDS[doc.teaches]} has one trigger word for everything: change ${doc.subjects.map(subjectWords).join("")}`);
      const given = {};
      for (const [key, most] of [["name", 80], ["word", 40], ["class", 40]]) {
        if (args[key] !== undefined && args[key] !== null) given[key] = text(args, key, undefined, most).trim();
      }
      if (args.looks !== undefined && args.looks !== null) given.traits = text(args, "looks", undefined, 600).replace(/\s+/g, " ").trim();
      if (given.traits && doc.teaches !== "people") throw new Error("only people always look like something");
      if (given.word && /\s/.test(given.word)) throw new Error("a trigger word is one word");
      if (given.class && doc.teaches !== "people") throw new Error("only people have a class");
      if (given.name === "" || (!held && !given.name)) throw new Error("a subject needs a name");
      const taken = given.word && doc.subjects.find((one) => one.id !== held?.id && one.word.toLowerCase() === given.word.toLowerCase());
      if (taken) throw new Error(`${taken.name} has the trigger word ${given.word} already`);
      const face = args.face ? fileIn(doc, args.face) : null;
      if (face?.kind === "audio") throw new Error(`${face.id} is a recording and shows nobody`);
      if (held && !Object.keys(given).length && !face) throw new Error("nothing to change: give a name, word, class, face or looks");
      const id = host.edit((draft) => {
        const one = held?.id ?? addSubject(draft, { word: freeWord(draft), ...given });
        if (held) changeSubject(draft, one, given);
        if (face) byId(draft.subjects, one).face = face.id;
        return one;
      });
      await host.save();
      const found = bench.checks.filter((row) => ["no_word", "same_word", "word_qr", "word_real", "word_shape", "near_words"].includes(row.check));
      return `${held ? "" : "Added "}${subjectLine(doc, byId(doc.subjects, id))}.${held ? "" : " They are in no file yet: move_files says in which they are."}${found.length ? `\n${found.map(says).join(" ")}` : ""}${given.traits === undefined || !held ? "" : `\n${staleWords(bench)}`}`;
    },
    run: (hand, draft, args, said) => said,
  },

  set_teaches: {
    doc: `Change what the set teaches. Only when the person says so. "people": one or several, each with a trigger word. "style": how things are made, which the captions then never say. "action": something done, in the same words every time. "everything": a full fine-tune with no trigger word. Going to a style or an action leaves one subject, the first, and takes the others out.

Args:
    teaches (str): people, style, action or everything.

Returns:
    str: What it teaches now, and how many captions are stale because of it.`,
    properties: { teaches: { type: "string", enum: TEACHES } },
    required: ["teaches"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      if (!TEACHES.includes(args.teaches)) throw new Error(`teaches is one of ${TEACHES.join(", ")}`);
      if (bench.doc.teaches === args.teaches) return `The set teaches ${TEACHES_WORDS[args.teaches]} already.`;
      host.edit((draft) => setTeaches(draft, args.teaches));
      await host.save();
      return `The set teaches ${TEACHES_WORDS[args.teaches]} now.${bench.doc.subjects.length && args.teaches !== "everything" ? ` ${bench.doc.subjects.map((one) => subjectLine(bench.doc, one)).join("; ")}.` : ""}\n${staleWords(bench)}`;
    },
    run: (hand, draft, args, said) => said,
  },

  move_files: {
    doc: `Say who is in some files, by putting them in another frame. There is a frame for each person and one for each group of them; a frame that is needed and not there is made. Only in a set that teaches people.

Args:
    files (list[str]): The files' ids.
    frame (str): A frame's id or name; or who is in them, as tokens joined with +, such as "{s1}+{s2}"; or "none" for nobody of the set.

Returns:
    str: Where they are now, and how many captions are stale because of it.`,
    properties: { files: strings, frame: str },
    required: ["files", "frame"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk, { doc } = bench;
      if (doc.teaches !== "people") throw new Error(`in a set that teaches ${TEACHES_WORDS[doc.teaches]} every file is in the same place`);
      const files = filesIn(doc, args.files), wanted = text(args, "frame", undefined, 400).trim();
      const frame = byId(doc.frames, wanted) ?? doc.frames.find((one) => one.name.toLowerCase() === wanted.toLowerCase());
      const who = frame || wanted.toLowerCase() === "none" ? null : wanted.split("+").map((one) => subjectIn(doc, one).id);
      const id = host.edit((draft) => {
        const to = frame?.id ?? (who ? frameFor(draft, who) : null);
        moveFiles(draft, files.map((file) => file.id), to);
        return to;
      });
      await host.save();
      const now = byId(doc.frames, id);
      return `${listed(files)}: ${now ? `in "${now.name}" (${now.subjects.map((one) => `{${one}}`).join(" ")})` : "nobody of the set"} now.\n${staleWords(bench)}`;
    },
    run: (hand, draft, args, said) => said,
  },

  pick_still: {
    doc: `Choose the moment of a clip that stands for it where a model trains on pictures (Krea 2 and MOSS-Image). It is looked at when the captions are written next.

Args:
    file (str): The clip's id.
    at (float): The second, counted from the start of the file and not of its trim.

Returns:
    str: The still, and how many captions are stale because of it.`,
    properties: { file: str, at: num },
    required: ["file", "at"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      const file = fileIn(bench.doc, args.file);
      if (file.kind !== "video") throw new Error(`${file.id} is a ${KIND[file.kind]}: only a clip has a still`);
      if (typeof args.at !== "number" || !Number.isFinite(args.at)) throw new Error("at has to be a number of seconds");
      const start = file.trim?.start ?? 0, end = file.trim?.end ?? bench.facts[file.id]?.of?.seconds ?? Infinity;
      if (args.at < start || args.at >= end) throw new Error(`the clip is used from ${start} to ${end} s, and ${args.at} is outside that`);
      // By hand: a choice that was made, which looking at the clip again leaves alone.
      host.edit((draft) => { byId(draft.files, file.id).still = { at: Math.round(args.at * 1000) / 1000, by: "hand" }; });
      await host.save();
      return `${file.id} is stood for by its still at ${args.at} s now.\n${staleWords(bench)}`;
    },
    run: (hand, draft, args, said) => said,
  },

  set_heard: {
    doc: `Correct what is heard in a clip or a recording: the words, whose voice, the sounds, the music. Only from what the person tells you: you are given no sound yourself. What you leave out stays as it is.

Args:
    file (str): The file's id.
    words (list, optional): Everything that is said, in order, each an object with text (str) and, where known, start and end (seconds), language (str) and who (str: the id of who says it). Replaces the words there were.
    voices (list, optional): Each an object with voice (str: "a woman, low and calm"), start, end and who.
    sounds (list, optional): Each an object with what (str) and start.
    music (str, optional): The music, or "" for none.

Returns:
    str: What is heard now, and how many captions are stale because of it.`,
    properties: { file: str,
      words: { type: "array", items: { type: "object", properties: { text: str, start: num, end: num, language: str, who: str }, required: ["text"] } },
      voices: { type: "array", items: { type: "object", properties: { voice: str, start: num, end: num, who: str }, required: ["voice"] } },
      sounds: { type: "array", items: { type: "object", properties: { what: str, start: num }, required: ["what"] } }, music: str },
    required: ["file"],
    ready: async (hand, args) => {
      const host = hand.bench(), bench = host.desk;
      const file = fileIn(bench.doc, args.file);
      if (file.kind === "image") throw new Error(`${file.id} is a picture: nothing is heard in it`);
      const rows = (key, what, numbers, more = []) => {
        if (args[key] === undefined || args[key] === null) return {};
        if (!Array.isArray(args[key])) throw new Error(`${key} has to be a list`);
        return { [key]: args[key].map((row) => {
          if (typeof row?.[what] !== "string" || !row[what].trim()) throw new Error(`every one of ${key} needs ${what}`);
          return { ...Object.fromEntries(numbers.filter((name) => Number.isFinite(row[name])).map((name) => [name, row[name]])), [what]: row[what].trim(),
            ...Object.fromEntries(more.filter((name) => typeof row[name] === "string" && row[name].trim()).map((name) => [name, row[name].trim()])),
            ...(row.who ? { who: subjectIn(bench.doc, row.who).id } : {}), ...(key === "words" ? { sure: true } : {}) };
        }) };
      };
      const given = { ...rows("words", "text", ["start", "end"], ["language", "who"]), ...rows("voices", "voice", ["start", "end"], ["who"]), ...rows("sounds", "what", ["start"]),
        ...(args.music === undefined || args.music === null ? {} : { music: text(args, "music", "", 600).trim() }) };
      if (!Object.keys(given).length) throw new Error("nothing to correct: give words, voices, sounds or music");
      const heard = { words: [], voices: [], sounds: [], music: "", ...heardIn(bench, file), ...given, by: "hand" };
      host.edit((draft) => { byId(draft.files, file.id).heard = heard; });
      await host.save();
      return `What is heard in ${file.id} now: ${compact(heard)}${file.mute ? "\nThe file is trained without its sound, so captions do not say it." : ""}\n${staleWords(bench)}`;
    },
    run: (hand, draft, args, said) => said,
  },
};

SET_TOOLS.answer_note = {
  doc: `Answer a note the person put on the board, once what it asks is done. The note turns grey and keeps the answer. A note that cannot be done is answered with why.

Args:
    note (str): The note's id.
    answer (str): One short line: what changed, or why nothing did.

Returns:
    str: The notes that still wait.`,
  properties: { note: str, answer: str },
  required: ["note", "answer"],
  ready: async (hand, args) => {
    const host = hand.bench(), { doc } = host.desk;
    const note = byId(doc.notes, String(args.note ?? "").trim());
    if (!note) throw new Error(`there is no note "${args.note}"${doc.notes.length ? `: they are ${doc.notes.map(({ id }) => id).join(", ")}` : ""}`);
    const answer = text(args, "answer", undefined, 400).replace(/\s+/g, " ").trim();
    if (!answer) throw new Error("answer is empty: say in a line what changed");
    host.edit((draft) => answerNote(draft, note.id, answer));
    await host.save();
    const rest = waiting(host.desk.doc);
    return rest.length ? `Answered. Still waiting: ${rest.map(({ id }) => id).join(", ")}.` : "Answered. No note is waiting.";
  },
  run: (hand, draft, args, said) => said,
};

const ASK_DOC = `Ask the person a question with choices and wait for the answer. For what only they know or decide: who somebody is, whose voice it is, what a word should be, what the set should teach. Not to confirm what they just asked for. Almost always one question. Put this call last in your reply: nothing after it runs until they answer. They can always type an answer of their own, so add no option for that.

Args:
    questions (list): 1 to 4 questions, each an object with:
        question (str): One sentence.
        options (list): 2 to 4 choices, each an object with label (str, a few words), detail (str, optional, one line on what choosing it does) and picture (str, optional, the id of a file that shows it).
        several (bool, optional): true when they may choose more than one.

Returns:
    str: What they chose or wrote. An option they choose is them asking for it.`;

const { load_tools, ask_person, read_personas, ...MEMORY } = SHARED_TOOLS;

// ---- what a call is called ----------------------------------------------------------

const filesWords = (given) => {
  const files = Array.isArray(given) ? given : [given];
  return files.length === 1 && ["all", "missing", "changed"].includes(files[0]) ? "" : t("{n} files", { n: files.length });
};

const STATUS = {
  see_set: () => t("reading the training set"),
  read_captions: () => t("reading the captions"),
  look_at_file: () => t("looking at a file"),
  review_files: () => t("going through captions"),
  find_files: () => t("looking for files"),
  write_captions: () => t("writing captions"),
  check_files: () => t("comparing files with their captions"),
  fix_captions: () => t("putting captions right"),
  replace_words: () => t("changing the wording"),
  set_rule: () => t("changing a rule"),
  set_subject: () => t("changing who is in the set"),
  set_teaches: () => t("changing what the set teaches"),
  move_files: () => t("sorting files"),
  pick_still: () => t("choosing a still"),
  set_heard: () => t("correcting what is heard"),
  answer_note: () => t("answering a note"),
};

const LINES = {
  see_set: () => t("Read the training set"),
  read_captions: () => t("Read the captions"),
  look_at_file: (args) => t("Looked at {what}", { what: args.file ?? "" }),
  review_files: () => t("Went through files and their captions"),
  find_files: (args) => t("Looked for files: {words}", { words: args.words ?? "" }),
  write_captions: (args, said) => t("Captions written: {n}.", { n: /^Wrote (\d+)/.exec(said)?.[1] ?? 0 }),
  check_files: (args, said) => t("Files compared: {n}.", { n: /^Compared (\d+)/.exec(said)?.[1] ?? 0 }),
  fix_captions: (args) => t("Put captions right: {n} files", { n: new Set([...[args.fixes ?? []].flat().map((one) => one?.file), ...[args.fine ?? []].flat()]).size }),
  replace_words: (args) => t("“{find}” is “{put}” now", { find: args.find ?? "", put: args.put ?? "" }),
  set_rule: (args) => (args.text ? t("Rule: {text}", { text: args.text }) : t("Took a rule away")),
  set_subject: (args) => t("Changed who is in the set: {name}", { name: args.name ?? args.subject ?? "" }),
  set_teaches: () => t("Changed what the set teaches"),
  move_files: (args) => [t("Said who is in the files"), filesWords(args.files)].filter(Boolean).join(": "),
  pick_still: (args) => t("Chose another still for {file}", { file: args.file ?? "" }),
  set_heard: (args) => t("Corrected what is heard in {file}", { file: args.file ?? "" }),
  answer_note: (args) => t("Answered a note: {text}", { text: args.answer ?? "" }),
};

// ---- the room ------------------------------------------------------------------------

/** A set as text, for comparing: without what is the server's or the screen's. */
const same = (doc) => { const { rev, shown, ...rest } = doc; return JSON.stringify(rest); };

export const SET_KEY = (id) => `dataset:${id}`;

export const SET = {
  room: "dataset",
  place: "the set",
  text: same,
  parse: (words) => JSON.parse(words),
  tidy: () => {},
  key: (doc) => SET_KEY(doc.id),
  family: () => null,
  owns: (key) => String(key ?? "").startsWith("dataset:"),
  // The prompt for the captions on screen goes in front (`creator/stagehand.py`).
  more: (doc) => ({ shown: doc.shown }),
  cast: () => [],
  checks: false,
  // Asking again must not take back what the person typed since: the bench's
  // own Undo takes back what Stagehand did, and nothing else.
  restores: false,
  land: () => { throw new Error("the Dataset bench is closed"); },
  says: {
    fresh: () => t("Start a new conversation. The set is not changed."), here: () => t("This set"),
    empty: () => t("Say what every caption should mention, what is wrong with one, or who somebody is. Stagehand looks at the files, writes the captions again where it has to, and marks every change for you to keep or put back."),
    write: () => t("Say what to change in the captions"), other: () => t("This conversation was about another set. From here it works on this one."),
  },
  seen: (hand, name) => { const file = fileIn(hand.timeline(), name); return { file: file.file, clip: file.kind === "video" }; },
  status: (name, args) => STATUS[name]?.(args ?? {}),
  line: (name, args, said) => LINES[name]?.(args ?? {}, said ?? ""),
  tools: { load_tools, ...SET_TOOLS, ask_person: { ...ask_person, doc: ASK_DOC }, read_personas, ...MEMORY },
  core: ["load_tools", "see_set", "read_captions", "look_at_file", "review_files", "find_files", "write_captions", "check_files", "fix_captions", "replace_words", "set_rule",
    "answer_note", "ask_person", ...Object.keys(MEMORY)],
  index: [
    ["The set", {
      see_set: "read the set: what it teaches, its subjects, rules, files and what the checks found",
      set_rule: "make a rule for one part of every caption",
      set_subject: "add somebody, or change a name, trigger word, class or face",
      set_teaches: "change what the set teaches",
      move_files: "say who is in some files",
    }],
    ["Files", {
      look_at_file: "look at a picture or a clip of the set again",
      review_files: "see a few files at once with their captions and what is in doubt",
      find_files: "find files by what is in them",
      pick_still: "choose the moment that stands for a clip where a model trains on pictures",
      set_heard: "correct the words, voices, sounds or music of a file",
    }],
    ["Captions", {
      read_captions: "read captions, or one part of all of them side by side",
      write_captions: "write captions, or write them again with a change",
      check_files: "have files compared with their captions, and what does not fit marked",
      fix_captions: "put parts of captions right, many at once",
      replace_words: "put the same words in place of others in every caption",
    }],
    ["Other", {
      answer_note: "answer a note the person put on the board",
      ask_person: "ask the person a question with choices and wait",
      read_personas: "read the personas you can be asked to work as, or one in full",
      remember: "save something to remember about the person for later conversations",
      change_memory: "rewrite something remembered, to correct or merge it",
      forget_memory: "remove something remembered",
      load_tools: "load tools from this index",
    }],
  ],
  groups: {
    captions: ["write_captions", "check_files", "fix_captions", "replace_words"],
    set: ["set_rule", "set_subject", "set_teaches", "move_files", "pick_still", "set_heard"],
    memory: Object.keys(MEMORY),
  },
  words: { captions: "changes to the captions", set: "changes to the set", memory: "memory" },
};
