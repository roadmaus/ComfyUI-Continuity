// The render a person started from Stagehand's card, followed until it lands,
// so that it can be checked. Only that one: a render pressed anywhere else is
// the person's own business.
//
// The card's press is the next press of a video node there is, so the prompt is
// known by that rather than by a node id, which the surfaces do not all hold.

import { api } from "../../../scripts/api.js";
import { watchSubmittedPrompts } from "./queue.js";

const VIDEO_NODES = ["MiniMaxH3Creator", "MiniMaxH3Timeline"];
const EVENTS = ["executed", "execution_success", "execution_error", "execution_interrupted"];
/** How long a press may take to reach the queue: guides are drawn first. */
const PRESS_MS = 10 * 60 * 1000;

const annotated = (saved) => `${saved.subfolder ? `${saved.subfolder}/` : ""}${saved.filename} [output]`;

/**
 * Call `landed({takes, film})` once the next queued video render succeeds:
 * `takes` as `[{segment, file, seconds}]` in the strip's order, `film` the
 * finished file or "". A render that fails or is cancelled calls nothing.
 * Listen before the press. -> a function that stops listening.
 */
export function followRender(landed) {
  let promptId = null, done = false;
  const takes = new Map();
  let film = "";
  const early = [];
  const stop = () => {
    done = true;
    clearTimeout(timer);
    unwatch();
    for (const name of EVENTS) api.removeEventListener(name, hear);
  };
  const read = (output) => {
    for (const take of output?.mmc_takes ?? []) {
      takes.set(take.segment, { segment: take.segment, file: annotated(take), seconds: Number(take.duration_s) || 0 });
    }
    if (output?.mmc_video?.[0]) film = annotated(output.mmc_video[0]);
  };
  const finish = async () => {
    stop();
    // A cached node says nothing but success: the history has the rest.
    try {
      const answer = await api.fetchApi(`/history/${encodeURIComponent(promptId)}`);
      const entry = answer.ok ? (await answer.json())?.[promptId] : null;
      for (const output of Object.values(entry?.outputs ?? {})) read(output);
    } catch { /* what was heard is what there is */ }
    if (takes.size || film) landed({ takes: [...takes.values()].sort((a, b) => a.segment - b.segment), film });
  };
  const handle = (type, detail) => {
    if (type === "executed") read(detail.output);
    else if (type === "execution_success") finish();
    else stop();
  };
  const hear = ({ type, detail }) => {
    if (done || !detail?.prompt_id) return;
    if (promptId === null) early.push([type, detail]);
    else if (String(detail.prompt_id) === promptId) handle(type, detail);
  };
  const unwatch = watchSubmittedPrompts(
    (output) => (Object.values(output ?? {}).some((node) => VIDEO_NODES.includes(node?.class_type)) ? true : null),
    (accepted) => {
      if (done || promptId !== null) return;
      promptId = accepted;
      clearTimeout(timer);
      for (const [type, detail] of early.splice(0)) if (String(detail.prompt_id) === promptId) handle(type, detail);
    });
  for (const name of EVENTS) api.addEventListener(name, hear);
  const timer = setTimeout(stop, PRESS_MS);
  return stop;
}
