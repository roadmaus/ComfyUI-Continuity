// Pictures made on the pre-stage for somebody else: Stagehand.
//
// The pre-stage is the node a timeline makes its stills on, with the weights,
// LoRAs, turbo switch and sampler row the person dialled there. Stagehand is
// asked for a picture in words and makes it there the way a hand would: the
// request is written into the pre-stage, which redraws with it, and the node is
// queued as it now stands. The person sees the prompt, the references and the
// cast change on the pre-stage as they see the shot change, and the picture
// lands on the pre-stage's own stage. Stagehand's window holds the pre-stage as
// it was before the message, and its Undo puts it back (`snapshot`,
// `restore`); while Stagehand works the pre-stage waits, as the Shot does
// (`lock`).
//
// What is written is the node's own blob with its writing taken off — the
// same keys Clear takes (`state.clearPreStage`) — and the conversation's put
// on: the words, the cast they name, the pictures to build on, the shape. What
// the node is set to as a machine stays, which is the point of using it rather
// than building a render of its own.
//
// One picture is one prompt on ComfyUI's queue, so Cancel and the progress bar
// are the queue's, and a picture asked for while a render runs waits its turn.

import { api } from "../../../scripts/api.js";
import { family as familyOf, stillFamily } from "./manifest.js";
import { queueNode, watchSubmittedPrompts, cancelPrompt } from "./queue.js";
import * as S from "./state.js";

/** The shapes the pre-stage draws, as `compile_image.ASPECT_PRESETS` has them. */
const ASPECTS = { "16:9": 16 / 9, "21:9": 21 / 9, "3:2": 3 / 2, "4:3": 4 / 3, "5:4": 5 / 4, "1:1": 1,
  "4:5": 4 / 5, "3:4": 3 / 4, "2:3": 2 / 3, "9:16": 9 / 16, "9:21": 9 / 21 };
export const ASPECT_NAMES = Object.keys(ASPECTS);

/** The preset nearest a width and height: a frame for a shot is drawn the
 *  shape of the film, and the film's own sizes need not be a preset's. */
export function nearestAspect(width, height) {
  const ratio = Math.log(width / height);
  return ASPECT_NAMES.reduce((best, name) => (Math.abs(Math.log(ASPECTS[name]) - ratio) < Math.abs(Math.log(ASPECTS[best]) - ratio) ? name : best));
}

/** How long a picture is waited for before it is given up on. A picture is
 *  seconds to a few minutes; this is only so a conversation never hangs on a
 *  prompt the queue lost. */
const WAIT_MS = 20 * 60 * 1000;

/** The file a save node reported, as a picker names a render: the
 *  `[output]` currency the rest of the pack attaches by. */
const outputName = (saved) => `${saved.subfolder ? `${saved.subfolder}/` : ""}${saved.filename} [output]`;

/**
 * What a pre-stage node can be asked for. -> null where there is no node or it
 * has no body yet.
 *
 * `label` is its model's name and `family` its family id; `maxPictures` how many pictures it reads beside
 * the words, 0 on one that reads none; `edits` whether it can change a picture
 * in place; `magic` whether its render rewrites the prompt itself (Ideogram
 * 4.6's magic prompt), null on a model without that switch; `prompt` what its
 * prompt reads now and `refined` the refiner's rewrite of it, or null; `refs` the pictures loaded into
 * it and `subjects` its cast; `loras` the LoRAs on it and `turboLora` the one
 * its turbo switch holds there while it is on, or ""; `picture` the file of the
 * picture it shows, or "". `wear(loras)` puts a changed stack in place of the
 * node's. `make({text, pictures, cast,
 * aspect, edit, signal})` writes the request into the node, renders one
 * picture and resolves the file it saved. `snapshot()` is the node's blob as
 * text and `restore(text)` puts one back; `lock(on)` makes the node wait or
 * frees it; `lit()` leads the eye to its prompt for a moment. `node` is the
 * node itself.
 */
export function painterOf(node) {
  const body = node?.mmcBody;
  if (!body?.state) return null;
  const id = String(node.id);
  const own = () => body.state;
  const reads = () => (S.PRESTAGE_REFS[own().arch]?.reads ? S.preStageMaxRefs(own()) : 0);
  return {
    get label() { return labelOf(own().arch); },
    get family() { return familyIdOf(own().arch); },
    get maxPictures() { return reads(); },
    get edits() { return Boolean(S.PRESTAGE_REFS[own().arch]?.editFirst) && reads() > 0; },
    get magic() { return S.PRESTAGE_MAGIC[own().arch] ? own().magic === true : null; },
    get aspect() { return own().aspect; },
    get prompt() { return own().prompt ?? ""; },
    get refined() { return own().refined ?? null; },
    get refs() { return own().refs ?? []; },
    get subjects() { return own().subjects ?? []; },
    get loras() { return own().loras ?? []; },
    get turboLora() { const turbo = own().turbo?.[own().arch]; return (turbo?.on && turbo.lora) || ""; },
    get picture() { return shownPicture(body.stage?.result); },
    node,
    make: (request) => {
      const blob = blobFor(own(), request);
      write(body, blob);
      return render(id, blob, request.signal);
    },
    wear: (loras) => write(body, S.serializePreStage({ ...own(), loras })),
    snapshot: () => S.serializePreStage(own()),
    restore: (text) => write(body, text),
    lock: (on) => { if (body.root) body.root.inert = Boolean(on); },
    lit: () => lightUp(body),
  };
}

/** Put `blob` into the node as its own and draw it, as Clear and a preset
 *  do: the state in place (the editor and the node hold the same object), the
 *  widget written, the editor mounted again, since its chips read the state
 *  once. */
export function write(body, blob) {
  const next = S.parsePreStage(blob);
  const state = body.state;
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, next);
  body.onCommit?.();
  body.mount?.();
}

/** The file of the still a stage shows, as the pack names files
 *  ("name.png [output]"), or "". A clip is not a picture. */
function shownPicture(result) {
  const saved = result?.saved;
  if (!saved?.filename || !result.isImage) return "";
  return `${saved.subfolder ? `${saved.subfolder}/` : ""}${saved.filename} [${saved.type || "output"}]`;
}

/** The pre-stage's prompt, marked for a moment: Stagehand wrote it. */
function lightUp(body) {
  const box = body.root?.querySelector?.(".mmc-prompt");
  if (!box) return;
  box.classList.add("mmc-st-lit");
  setTimeout(() => box.classList.remove("mmc-st-lit"), 1600);
}

/** The family id a pre-stage arch resolves to ("minimax" is MiniMax H3
 *  Image), or null for one the catalog does not know. */
function familyIdOf(arch) {
  try {
    return stillFamily(arch).id;
  } catch {
    return null;
  }
}

function labelOf(arch) {
  try {
    return familyOf(arch).label;
  } catch {
    return arch;
  }
}

/**
 * The node's blob with the conversation's request on it. Pictures past what
 * the model reads are refused here rather than dropped, so the tool can say so.
 */
export function blobFor(state, { text, pictures = [], cast = [], aspect = null, edit = false }) {
  const blob = S.parsePreStage(S.serializePreStage(state));
  S.clearPreStage(blob);
  blob.prompt = text;
  // The cast the words name goes as the node's own cast does, with their
  // pictures among the refs, so its compile (`compile_image.cast_into_still`)
  // turns @operative into his picture and description.
  const theirs = cast.flatMap((member) => member.pictures.map((asset) => ({ handle: asset.handle, kind: "image", role: "reference",
    filename: asset.filename, ...(asset.crop ? { crop: asset.crop } : {}), ...(asset.panels ? { panels: asset.panels } : {}), ...(asset.mods ? { mods: asset.mods } : {}) })));
  const taken = new Set(theirs.map((ref) => ref.handle));
  let n = 0;
  const free = () => { do n += 1; while (taken.has(`img-${n}`)); return `img-${n}`; };
  blob.refs = [...pictures.map((filename) => ({ handle: free(), kind: "image", role: "reference", filename })), ...theirs];
  blob.subjects = cast.map((member) => member.subject);
  blob.edit_first = Boolean(edit && pictures.length);
  if (aspect && ASPECTS[aspect]) blob.aspect = aspect;
  return S.serializePreStage(blob);
}

/** Queue the node alone on `blob` and wait for its picture. */
function render(id, blob, signal) {
  return new Promise((resolve, reject) => {
    let promptId = null, settled = false;
    const early = new Map();   // what was said before the prompt id was known
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unwatch();
      for (const name of EVENTS) api.removeEventListener(name, hear);
      signal?.removeEventListener("abort", stop);
      fn(value);
    };
    const fail = (why) => finish(reject, why instanceof Error ? why : new Error(why));
    const take = (output) => {
      const saved = output?.mmc_image?.[0];
      if (saved) finish(resolve, outputName(saved));
    };
    const handle = (name, detail) => {
      if (name === "executed" && String(detail.display_node ?? detail.node) === id) take(detail.output);
      else if (name === "execution_error") fail(`the pre-stage could not make it: ${detail.exception_message || "an error"}`);
      else if (name === "execution_interrupted") fail(Object.assign(new Error("Stopped."), { stopped: true }));
      else if (name === "execution_success") fromHistory(promptId).then((output) => (output ? take(output) : fail("the pre-stage finished without a picture")), fail);
    };
    const hear = ({ type, detail }) => {
      if (!detail?.prompt_id) return;
      if (promptId === null) {
        const said = early.get(String(detail.prompt_id)) ?? [];
        said.push([type, detail]);
        early.set(String(detail.prompt_id), said);
        return;
      }
      if (String(detail.prompt_id) === promptId) handle(type, detail);
    };
    const stop = () => {
      if (promptId) cancelPrompt(promptId).catch(() => {});
      fail(Object.assign(new Error("Stopped."), { stopped: true }));
    };
    // Which prompt is ours is known when the queue accepts the one carrying
    // this blob; listening starts before it is sent, as `queue.run` does.
    const unwatch = watchSubmittedPrompts(
      (output) => (output?.[id]?.inputs?.prestage_data === blob ? true : null),
      (accepted) => {
        promptId = accepted;
        for (const [type, detail] of early.get(accepted) ?? []) handle(type, detail);
        early.clear();
      });
    for (const name of EVENTS) api.addEventListener(name, hear);
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => fail("the picture did not come back from the queue"), WAIT_MS);
    if (signal?.aborted) { stop(); return; }
    // A new seed each time: the same words asked twice are two pictures.
    const seed = Math.floor(Math.random() * 2 ** 32);
    // A refusal is said on the api by `queue.js` before the press resolves.
    let refused = "";
    const onRefused = ({ detail }) => {
      if (!(detail?.targets ?? []).includes(id)) return;
      refused = (detail.items ?? []).map((item) => item.what).filter(Boolean).join("; ");
    };
    api.addEventListener("mmc_refused", onRefused);
    queueNode(id, { inputs: { prestage_data: blob, seed } }).then((answer) => {
      api.removeEventListener("mmc_refused", onRefused);
      // The id is handed over while the press is still being answered, so
      // none by now is a press that never reached the queue.
      if (promptId) return;
      fail(refused ? `the pre-stage refused it: ${refused}`
        : answer === false ? "ComfyUI was still sending another render; ask again in a moment"
        : "the pre-stage's render did not reach the queue");
    }, (error) => { api.removeEventListener("mmc_refused", onRefused); fail(error); });
  });
}

const EVENTS = ["executed", "execution_error", "execution_interrupted", "execution_success"];

/** The pre-stage's report out of the history, for a render whose `executed`
 *  went past unheard: a cached one says nothing but success. */
async function fromHistory(promptId) {
  const answer = await api.fetchApi(`/history/${encodeURIComponent(promptId)}`);
  if (!answer.ok) return null;
  const outputs = (await answer.json())?.[promptId]?.outputs ?? {};
  return Object.values(outputs).find((output) => output?.mmc_image?.length) ?? null;
}
