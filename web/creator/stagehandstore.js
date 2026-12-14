// Saved Stagehand conversations: the browser half of `creator/stagehand.py`'s
// keep / talks / talk / mark / forget, and the routes in routes/stagehand.py.
//
// A conversation is saved after each message, into its session's log folder
// on the server, so it survives a reload and shows in the window's history.

import { api } from "../../../scripts/api.js";
import { JSON_HEADERS } from "./api.js";

const ROUTE = "/continuity/stagehand";

async function answer(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `the server answered ${response.status}`);
  return body;
}

const post = (path, body) => api.fetchApi(`${ROUTE}/${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) }).then(answer);

/** Every saved conversation, newest first: `[{session, title, place, piece, updated, pinned, cover}]`. */
export async function listTalks() {
  return (await answer(await api.fetchApi(`${ROUTE}/talks`))).talks ?? [];
}

/** One saved conversation, whole. */
export async function loadTalk(session) {
  return answer(await api.fetchApi(`${ROUTE}/talk?session=${encodeURIComponent(session)}`));
}

export const keepTalk = (session, talk) => post("keep", { session, talk });
export const markTalk = (session, changes) => post("mark", { session, ...changes });
export const deleteTalk = (session) => post("forget", { session });

/** A saved picture's URL, as the page has to ask for it (ComfyUI may serve
 *  its API under a prefix). Anything else is returned as it is. */
export const pictureUrl = (url) => (typeof url === "string" && url.startsWith(`${ROUTE}/file`) ? api.apiURL(url) : url);

/** A title from the first thing the person said: up to 48 characters, cut at
 *  a word. */
export function titleFrom(words) {
  const line = String(words ?? "").trim().split("\n")[0].trim();
  if (line.length <= 48) return line;
  const cut = line.slice(0, 48);
  const space = cut.lastIndexOf(" ");
  return `${(space > 24 ? cut.slice(0, space) : cut).replace(/[,.;:\s]+$/, "")}…`;
}

// ---- memory ------------------------------------------------------------------------
//
// What Stagehand keeps about the person between conversations
// (`creator/stagehand_memory.py`). The panel and the chat's Undo and Edit write
// through these; the model's own tools are in `stagehand.js`.

/** `{enabled, entries, used, cap, families: [{id, label}]}`. */
export async function listMemory() {
  return answer(await api.fetchApi(`${ROUTE}/memory`));
}

export const addMemory = (text, scope) => post("memory/add", { text, scope, session: "" }).then((body) => body.entry);
export const changeMemory = (id, text) => post("memory/change", { id, text }).then((body) => body.entry);
export const forgetMemory = (id) => post("memory/forget", { id }).then((body) => body.entry);
export const restoreMemory = (entry) => post("memory/restore", { entry }).then((body) => body.entry);
export const setMemoryOn = (on) => post("memory/enabled", { on }).then((body) => body.enabled);
