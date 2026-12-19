// Stagehand's personas, in the browser: the data half of
// `creator/stagehand_personas.py` and its routes in `routes/stagehand.py`.
//
// A persona is somebody Stagehand works as: a name, a role, a card, a kit of
// its own and what it judges a result by. One of them can be attached, on the
// machine and not in the piece: Stagehand then works as that one in every
// conversation until it is taken off. The Library's Personas page
// (`personatab.js`) makes and changes them, the Stagehand window's chip
// (`stagehandwindow.js`) attaches one, and the agent (`stagehand.js`) asks
// which is attached before each message. Nobody keeps a copy: what is held
// here is what the server last said.

import { api } from "../../../scripts/api.js";
import { JSON_HEADERS } from "./api.js";

const ROUTE = "/continuity/stagehand/personas";
/** The Library's category of them: not one of the library's own, which hold phrases. */
export const PERSONA = "persona";

let held = null, reading = null;
const hearers = new Set();

async function answered(response, what) {
  const body = await response.json().catch(() => ({}));
  if (body.error) throw new Error(body.error);
  if (!response.ok) throw new Error(`${what} (${response.status})`);
  return body;
}

const post = (door, body, what) => api.fetchApi(`${ROUTE}/${door}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) })
  .then((response) => answered(response, what));

function tell() {
  for (const hear of hearers) hear(held);
}

/** Read them again: `{personas, attached}`. */
export async function loadPersonas() {
  held = await answered(await api.fetchApi(ROUTE), "the personas could not be read");
  tell();
  return held;
}

/** Read them once for the page. Never throws; null where they cannot be read. */
export function readPersonas() {
  if (held) return Promise.resolve(held);
  return (reading ??= loadPersonas().catch(() => { reading = null; return null; }));
}

/** What the server last said, or null before the first read. */
export const personas = () => held;

/** Be told whenever they were read again or one was attached. -> stop hearing. */
export function onPersonas(hear) {
  hearers.add(hear);
  return () => hearers.delete(hear);
}

/** The persona attached, or null. Null too before the first read: a message
 *  sent in that moment goes without one. */
export function attachedPersona() {
  return held?.personas.find((persona) => persona.id === held.attached) ?? null;
}

/** Make one (`id` left out), or change the fields given of the one there is. */
export async function savePersona(persona, id = null, agent = false) {
  const body = await post("save", { persona, ...(id ? { id } : {}), ...(agent ? { agent: true } : {}) }, "the persona was not saved");
  await loadPersonas();
  return body.persona;
}

/** Delete one of the person's own, or put a shipped one back as it ships.
 *  -> `{removed, persona}`. */
export async function removePersona(id) {
  const body = await post("remove", { id }, "the persona was not removed");
  await loadPersonas();
  return body;
}

/** Attach one to Stagehand, or none with "". */
export async function attachPersona(id) {
  const body = await post("attach", { id: id ?? "" }, "the persona was not attached");
  if (held) { held = { ...held, attached: body.attached }; tell(); } else await loadPersonas();
  return body.attached;
}

/** A persona in a few lines, for a card or the model: who, and the kit. */
export function personaLine(persona) {
  return [persona.name, persona.role].filter(Boolean).join(", ");
}
