// Talking to the server: list the input folder, upload into it, build view URLs.

import { api } from "../../../scripts/api.js";
import { run as runJob } from "./queue.js";
import { t } from "./i18n.js";
import { atlasUrl, isAtlasRef } from "./presets/atlasref.js";
import { applyTextScale, applySurfaceLift, applyTheme } from "./styles.js";

/** Every POST to this pack's routes must be one a browser will not send
 *  cross-site without a preflight (`creator/guard.py`): a JSON body says so
 *  by its Content-Type, and a multipart upload — which cannot — says so with
 *  the pack's own header. A bare `{ method: "POST" }` is refused with 415. */
export const JSON_HEADERS = { "Content-Type": "application/json" };
export const FORM_HEADERS = { "X-Continuity-Request": "1" };

const cache = new Map();   // root -> {at, assets, folders}
const CACHE_MS = 4000;

/** The media listing: `root: "input"` (the default) is the upload folder,
 *  `root: "output"` is finished renders — the picker's gallery tab. */
export async function listAssets({ force = false, root = "input" } = {}) {
  const hit = cache.get(root);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.assets;
  const response = await api.fetchApi(`/continuity/assets?root=${encodeURIComponent(root)}`);
  if (!response.ok) throw new Error(t("asset listing failed ({status})", { status: response.status }));
  const body = await response.json();
  const assets = body.assets ?? [];
  cache.set(root, { at: Date.now(), assets, folders: body.folders ?? [],
                    truncated: body.truncated === true });
  return assets;
}

/** Every folder under `root`, as the last listing found them on disk. Read
 *  after listAssets, which is what fetches them; empty before any call.
 *
 *  Separate from the rows because they are separate facts: a folder holding no
 *  media has no row and is still a place, and a listing capped at MAX_ASSETS
 *  still names every folder the files it dropped were in. */
export function listedFolders(root = "input") {
  return cache.get(root)?.folders ?? [];
}

/** Make a folder under a picker root. Returns its root-relative path. */
export async function makeFolder(root, subfolder) {
  const response = await api.fetchApi("/continuity/folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root, subfolder }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || t("could not make the folder ({status})", { status: response.status }));
  }
  invalidate(root);
  return body.folder;
}

/** Remove an empty folder under a picker root. The server refuses a full one. */
/** Open a folder in the file manager of the machine ComfyUI runs on. Resolves
 *  to the folder's path either way; rejects with a message that carries the
 *  path when there is no file manager to open it in (a remote box). */
export async function revealFolder(root, subfolder) {
  const response = await api.fetchApi("/continuity/reveal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root, subfolder }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || t("could not open the folder ({status})", { status: response.status }));
    error.path = body.path ?? "";
    throw error;
  }
  return body.path;
}

export async function removeFolder(root, subfolder) {
  const response = await api.fetchApi("/continuity/folder/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root, subfolder }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || t("could not remove the folder ({status})", { status: response.status }));
  }
  invalidate(root);
}

/** Whether the last listing of `root` hit the server's cap — the folder holds
 *  more files than came back. Read after listAssets; false before any call. */
export function listingTruncated(root = "input") {
  return cache.get(root)?.truncated === true;
}

/** Drop a cached listing. One root by name, or all of them when called bare —
 *  which is what a move or a delete wants, since an annotated filename can name
 *  either folder and the caller does not unpack it to find out. */
export function invalidate(root) {
  if (root) cache.delete(root); else cache.clear();
}

/** Put a row into a cached listing without asking the server for it again.
 *  A no-op when that root has not been listed yet: there is no listing to be
 *  newest in, and the next real one will find the file on disk anyway. */
function remember(root, asset) {
  const hit = cache.get(root);
  if (!hit) return;
  hit.assets = [asset, ...hit.assets.filter((a) => a.path !== asset.path)];
}

/** Move one file into another subfolder of the root it already lives in — the
 *  picker's drag-onto-a-shelf. Resolves to the file's new path, annotated as it
 *  came in, so a moved render is still addressable as a render.
 *
 *  Which root is not a parameter: `filename` carries its own ` [output]` when
 *  it is a gallery path, and the server reads the root off that rather than
 *  trusting a second field that could disagree with it. */
export async function moveAsset(filename, subfolder) {
  const response = await api.fetchApi("/continuity/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, subfolder }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("move failed ({status})", { status: response.status }));
  invalidate();
  return body.path;
}

/** Delete one file, from whichever of the two folders it names. Organize
 *  mode's other action, and the only irreversible one in the picker. */
export async function deleteAsset(filename) {
  const response = await api.fetchApi("/continuity/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("delete failed ({status})", { status: response.status }));
  invalidate();
}

// ---- picker preferences -----------------------------------------------------
//
// Favorites, and where the picker was last left. Stored per ComfyUI user via the
// userdata API, so they follow the user across browsers and are one answer for
// every node and workflow; localStorage is the fallback for frontends without
// it. One object:
//
//   {favorites: [path],
//    places: {"renders:video": {folder, anchor, off, at, seen}, ...},
//    last: {source, types: {source: type}},
//    sidebar: true}
//
// A place is one view of one source, because finished clips and stills are filed
// in different folders and one shared folder would be empty in half the views.
// It is held by a *file* and not a page number: renders land at the front, so
// page three is a different page three after every one of them. `at` is the row
// it stood on, for when that file has been moved or deleted since, and `seen` is
// the newest file that had been looked at. `lastShelf` was one folder per root;
// it is read as the starting folder of that root's views and never written.
//
// Shelves are *not* here, and used to be: `folders` and `renderFolders` held the
// names typed into the picker's "+", and the directory caught up with them the
// first time something was dragged on. Two copies of one fact, and the copy that
// survived was the wrong one — a folder deleted on disk went on being offered
// for as long as the browser remembered its name (#40). The disk is the only
// copy now; both keys are read as nothing and dropped on the next write.
//
// Favorites need no such treatment: they name files, and a gallery path carries
// its ` [output]` annotation, so the two roots cannot collide.

const PREFS_FILE = "continuity.picker.json";
const PREFS_KEY = "continuity-picker-prefs";
// What both were called when the pack was called MiniMax Creator. Read once, on
// a first read that finds nothing, and never written — and the rule stands: a rename does not get to lose somebody's favourites. Delete these one
// release after the rename ships.
const LEGACY_PREFS_FILE = "minimax_creator.picker.json";
const LEGACY_PREFS_KEY = "mmc-picker-prefs";
let prefsCache = null;

const names = (value) => (Array.isArray(value) ? value.filter((p) => typeof p === "string") : []);
const PLACE_KEYS = {
  input: ["inputs:image", "inputs:video", "inputs:audio", "inputs:all"],
  renders: ["renders:video", "renders:image", "renders:all"],
};
const number = (value) => (Number.isFinite(value) ? value : 0);

/** One remembered place, or null for something that is not one. */
function place(raw) {
  if (typeof raw?.folder !== "string") return null;
  return {
    folder: raw.folder,
    anchor: typeof raw.anchor === "string" ? raw.anchor : null,
    off: number(raw.off),
    at: number(raw.at),
    seen: number(raw.seen),
  };
}

function normalizePrefs(raw) {
  const places = {};
  for (const [root, keys] of Object.entries(PLACE_KEYS)) {
    const folder = raw?.lastShelf?.[root];
    if (typeof folder === "string" && folder !== "all") {
      for (const key of keys) places[key] = place({ folder });
    }
  }
  for (const [key, value] of Object.entries(raw?.places ?? {})) {
    const kept = place(value);
    if (kept) places[key] = kept;
  }
  const types = Object.fromEntries(Object.entries(raw?.last?.types ?? {})
    .filter(([, type]) => typeof type === "string"));
  return {
    favorites: names(raw?.favorites),
    // The picker checks a remembered folder is still there before opening on
    // it: a place can be renamed or emptied between sessions.
    places,
    last: typeof raw?.last?.source === "string" ? { source: raw.last.source, types } : null,
    sidebar: raw?.sidebar !== false,
  };
}

export async function loadPickerPrefs() {
  if (prefsCache) return prefsCache;
  let raw = null;
  try {
    for (const file of [PREFS_FILE, LEGACY_PREFS_FILE]) {
      const response = await api.getUserData(file);
      if (response.status === 200) { raw = await response.json(); break; }
    }
  } catch {
    for (const key of [PREFS_KEY, LEGACY_PREFS_KEY]) {
      try { raw = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* fresh */ }
      if (raw) break;
    }
  }
  prefsCache = normalizePrefs(raw);
  return prefsCache;
}

export function savePickerPrefs(prefs) {
  prefsCache = normalizePrefs(prefs);
  const body = JSON.stringify(prefsCache);
  try { localStorage.setItem(PREFS_KEY, body); } catch { /* quota; userdata still tries */ }
  // Fire and forget: a star should feel instant, and losing one write is
  // recoverable in a way a blocked click is not.
  try { api.storeUserData(PREFS_FILE, prefsCache, { stringify: true }); } catch { /* offline */ }
}

/** Forget the stars and the remembered shelves. The folders themselves are on
 *  the disk and are not this function's business — see `listedFolders`. */
export async function clearPickerPrefs() {
  prefsCache = null;
  for (const key of [PREFS_KEY, LEGACY_PREFS_KEY]) {
    try { localStorage.removeItem(key); } catch { /* nothing to remove */ }
  }
  for (const file of [PREFS_FILE, LEGACY_PREFS_FILE]) {
    try { await api.deleteUserData?.(file); } catch { /* already gone, or no API */ }
  }
}

/** What the stars and the remembered shelves amount to, for a page that has to
 *  say what it is about to remove. */
export async function pickerPrefsHeld() {
  const prefs = await loadPickerPrefs();
  // Remembered places are records too: an empty star list must not disable the
  // only control that clears where the picker was left. A view left at the top
  // of everything holds nothing anybody would miss.
  return prefs.favorites.length
    + Object.values(prefs.places).filter((held) => held.folder !== "all" || held.anchor).length
    + (prefs.last ? 1 : 0) + (prefs.sidebar ? 0 : 1);
}

// ---- settings ---------------------------------------------------------------
//
// Not the userdata API the picker prefs above go through, and the difference
// matters: these are read by the save node while a prompt executes, which has no
// request behind it and so no ComfyUI user. `settings.py` owns the one file both
// ends read, and these two routes are the only way in from here.

/** Every setting, with the keys this build does not know about dropped. */
export async function loadSettings() {
  const response = await api.fetchApi("/continuity/settings");
  if (!response.ok) throw new Error(t("settings failed ({status})", { status: response.status }));
  return (await response.json()).settings ?? {};
}

/** Store some settings and resolve to the whole stored object — what the server
 *  actually wrote, which is what the page then shows. */
export async function saveSettings(patch) {
  const response = await api.fetchApi("/continuity/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("settings failed ({status})", { status: response.status }));
  return body.settings ?? {};
}

/** Put every setting back to what this pack ships with -> the whole stored
 *  object, which is what the page then shows. */
export async function resetSettings() {
  const response = await api.fetchApi("/continuity/settings/reset", { method: "POST", headers: JSON_HEADERS });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("settings failed ({status})", { status: response.status }));
  return body.settings ?? {};
}

/** What the reference cache is holding on disk: `{ entries, bytes }`.
 *
 *  Its own route rather than a key in the settings blob, for the reason the
 *  route says: the settings are what this machine was told, and this is what
 *  came of it. */
export async function loadLatentCache() {
  const response = await api.fetchApi("/continuity/latent_cache");
  if (!response.ok) throw new Error(t("cache failed ({status})", { status: response.status }));
  return await response.json();
}

/** Delete every cached reference; resolves to the emptied `{ entries, bytes }`. */
export async function clearLatentCache() {
  const response = await api.fetchApi("/continuity/latent_cache/clear", { method: "POST", headers: JSON_HEADERS });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("cache failed ({status})", { status: response.status }));
  return body;
}

// The settings page re-fetches on every opening — the server is the only copy
// it trusts. The node bodies cannot do that: the sampler row is drawn
// synchronously on every render, and some of what it draws (the shift pills'
// visibility) is a setting. So this holds the last answer the server gave —
// primed once when the first body mounts, kept current by the settings page
// writing every reply through `noteSettings`. Until the first answer lands the
// fallbacks are in force, which are the server's own defaults.
let uiSettings = null;
let uiSettingsPrimed = null;

export function uiSetting(key, fallback) {
  return uiSettings && key in uiSettings ? uiSettings[key] : fallback;
}

/** Whether the file's settings have landed at all — as distinct from a key
 *  they do not hold. A caller that writes a whole block has to wait for the
 *  first and must not wait for the second: see `refine.saveSettings`. */
export const settingsPrimed = () => uiSettings !== null;

/** The settings page's replies come through here, so the cache is never older
 *  than the last thing the page showed.
 *
 *  Three of these settings are not read by anyone: the text scale, the surface
 *  lift and the theme are things the stylesheet needs, not things a body draws.
 *  They are written onto the document here rather than by the page that sets
 *  them, because this is every route the settings take — the first prime, the
 *  page, the shortcut below — and the alternative is three call sites that have
 *  to agree. */
export function noteSettings(settings) {
  uiSettings = settings;
  applyTextScale(settings?.text_scale);
  applySurfaceLift(settings?.surface_lift);
  applyTheme(settings?.theme);
}

/**
 * Write one setting through from somewhere that is not the settings page — the
 * sampler row's lead-in stepper, so far.
 *
 * Painted first and corrected after, the same deal the page has: the cache is
 * noted optimistically so the pill moves under the pointer, and the server's
 * own answer replaces it. A refusal puts the old value back, because a value
 * the server would not store must not be left on a pill looking set.
 *
 * There is one copy of these settings and this is a shortcut into it, not a
 * second store: other open nodes read the new value the next time they redraw.
 */
export async function patchSettings(patch) {
  const previous = uiSettings;
  noteSettings({ ...(uiSettings ?? {}), ...patch });
  try {
    noteSettings(await saveSettings(patch));
    return true;
  } catch {
    uiSettings = previous;
    return false;
  }
}

/** Fetch the settings once, ever; `onReady` fires when the cache holds them —
 *  immediately, after the first caller's fetch has already landed. */
export function primeSettings(onReady) {
  uiSettingsPrimed = uiSettingsPrimed ?? loadSettings().then(noteSettings).catch(() => {});
  if (onReady) uiSettingsPrimed.then(onReady);
}

let modelsAt = 0;
let modelsCache = null;
let modelsInFlight = null;

/**
 * What the weights control can offer: `{files: {field: [name]}, dtypes,
 * preview_override}`.
 *
 * Every node body asks for this the moment it is built, and a graph can hold a
 * dozen of them, so concurrent callers share one request rather than each
 * walking the model folders. Cached longer than the asset listing: models are
 * downloaded occasionally where input files arrive constantly, and the answer is
 * behind a control you have to open before it matters.
 */
export async function listModels({ force = false } = {}) {
  if (!force && modelsCache && Date.now() - modelsAt < 60000) return modelsCache;
  if (!force && modelsInFlight) return modelsInFlight;
  modelsInFlight = (async () => {
    try {
      const response = await api.fetchApi("/continuity/models");
      if (!response.ok) throw new Error(t("model listing failed ({status})", { status: response.status }));
      modelsCache = await response.json();
      modelsAt = Date.now();
      return modelsCache;
    } finally {
      modelsInFlight = null;
    }
  })();
  return modelsInFlight;
}

let vdnAt = 0;
let vdnCache = null;
let vdnInFlight = null;

/** The VDN-H3 stages under models/vdn — directory names, so the model listing
 *  cannot answer this. Cached like it and for the same reason: a stage is
 *  downloaded once, and the answer sits behind a pill you have to open. */
export async function listVdnStages({ force = false } = {}) {
  if (!force && vdnCache && Date.now() - vdnAt < 60000) return vdnCache;
  if (!force && vdnInFlight) return vdnInFlight;
  vdnInFlight = (async () => {
    try {
      const response = await api.fetchApi("/continuity/vdn");
      if (!response.ok) throw new Error(t("VDN stage listing failed ({status})", { status: response.status }));
      vdnCache = (await response.json()).checkpoints || [];
      vdnAt = Date.now();
      return vdnCache;
    } finally {
      vdnInFlight = null;
    }
  })();
  return vdnInFlight;
}

/** Core's /view, pointed at output rather than input — how a finished render is
 *  played back in the node body. Takes a `SavedResult` verbatim, which is what
 *  the `executed` message carries. */
export function outputUrl({ filename, subfolder = "", type = "output" }) {
  return api.apiURL(`/view?${new URLSearchParams({ filename, subfolder, type })}`);
}

/** A forge project's file as a picker path, for `download`: the forge keeps
 *  its projects under output/ (`outputs.FORGE`), so a `project/path` pair is
 *  one more output path. `path` "" is the whole project. */
export function forgePath(project, path = "") {
  return `${["continuity/forge", project, path].filter(Boolean).join("/")} [output]`;
}

/**
 * Save files to the browser's own Downloads folder — the machine the browser
 * is on, which is not always the one ComfyUI writes to (`creator/downloads.py`).
 * `paths` is one picker path or several, files or folders; one file arrives as
 * itself (`name` ignored), anything more as a zip named `name` when given.
 *
 * Always by ticket, even for one file: the POST checks every path resolves, so
 * a file that has gone since it was drawn is a toast here rather than a saved
 * JSON error the browser named `download`. The GET then goes on an anchor, so
 * the browser streams the bytes to disk and the page never holds them.
 */
export async function download(paths, { name } = {}) {
  try {
    const response = await api.fetchApi("/continuity/download", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ paths: [paths].flat(), name }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || t("download failed ({status})", { status: response.status }));
    const anchor = document.createElement("a");
    anchor.href = api.apiURL(`/continuity/download?${new URLSearchParams({ ticket: body.ticket })}`);
    anchor.download = "";
    anchor.click();
  } catch (error) {
    // Reported here rather than at each of the buttons that call this: a
    // download has nowhere of its own to fail into, and every caller would
    // say the same sentence.
    globalThis.app?.extensionManager?.toast?.add({
      severity: "error", summary: t("Download"), detail: String(error.message || error), life: 6000,
    });
  }
}

// Keyed by folder: switching between two folders and back is a normal thing to
// do while hunting for a LoRA, and re-walking a few thousand files for it is not.
const loraCache = new Map();   // folder -> {at, body}

/**
 * One folder of models/loras, each row carrying whatever the sidecars beside it
 * know — CiviMeta, Lora Manager, `.civitai.info`, A1111, or nothing but a
 * preview image. `folder` is a relative path, "" for everything; the reply also
 * carries the folder list, so the manager never has to ask for it separately.
 *
 * `force` is the Rescan button, and it clears the server's caches as well as
 * this one: the server holds a directory listing briefly and a row for as long
 * as nothing beside the file changes, neither of which notices a sidecar edited
 * in place. A button that says "look again" has to reach that far.
 *
 * @returns {Promise<{loras: object[], folders: {path: string, count: number}[],
 *                    folder: string, matched: number, truncated: boolean}>}
 */
/** Every LoRA's name, uncapped, in core's own order. What the turbo pickers
 *  list: names alone are cheap where the listing below is not. */
export async function listLoraNames() {
  const response = await api.fetchApi("/continuity/lora_names");
  if (!response.ok) throw new Error(t("LoRA listing failed ({status})", { status: response.status }));
  return (await response.json()).names ?? [];
}

export async function listLoras({ folder = "", force = false } = {}) {
  const hit = loraCache.get(folder);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.body;
  const query = new URLSearchParams({ folder });
  if (force) query.set("refresh", "1");
  const response = await api.fetchApi(`/continuity/loras?${query}`);
  if (!response.ok) throw new Error(t("LoRA listing failed ({status})", { status: response.status }));
  const body = await response.json();
  if (force) loraCache.clear();
  loraCache.set(folder, { at: Date.now(), body });
  return body;
}

// Keyed by kind and folder, on the same terms as the LoRA cache above.
const weightsCache = new Map();   // kind:folder -> {at, body}

/**
 * One folder of a weights directory other than loras — `kind` is the model
 * folder (`diffusion_models`, `checkpoints`, `text_encoders`, ...) — read by
 * the same sidecar reader, so a checkpoint CiviMeta downloaded has its title,
 * version, base model and preview here exactly as a LoRA does.
 *
 * @returns {Promise<{rows: object[], folders: {path: string, count: number}[],
 *                    folder: string, kind: string, matched: number, truncated: boolean}>}
 */
export async function listWeights({ kind, folder = "", force = false }) {
  const key = `${kind}:${folder}`;
  const hit = weightsCache.get(key);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.body;
  const query = new URLSearchParams({ kind, folder });
  if (force) query.set("refresh", "1");
  const response = await api.fetchApi(`/continuity/weights?${query}`);
  if (!response.ok) throw new Error(t("Model listing failed ({status})", { status: response.status }));
  const body = await response.json();
  if (force) weightsCache.clear();
  weightsCache.set(key, { at: Date.now(), body });
  return body;
}

/** The rows already fetched for one kind, by name, without asking again: what
 *  the weights popover reads its second lines from while it is open. */
export function weightsKnown(kind) {
  const rows = new Map();
  for (const [key, { body }] of weightsCache) {
    if (!key.startsWith(`${kind}:`)) continue;
    for (const row of body.rows ?? []) rows.set(row.name, row);
  }
  return rows;
}

/**
 * The same rows, for an explicit list of names rather than a folder.
 *
 * What the manager's shelves are built on. A folder listing is newest-first and
 * capped at the server's `MAX_LORAS`, which is right for browsing and wrong for
 * a shelf — a favorite in a large folder would be starred and then unreachable.
 * Naming the files bounds the work by the shelf instead.
 *
 * Uncached: a shelf is short, it is read on a tab click rather than on every
 * keystroke, and it is the one listing whose *absences* matter — see `missing`.
 *
 * @returns {Promise<{loras: object[], missing: string[],
 *                    folders: {path: string, count: number}[]}>}
 */
export async function listLorasNamed(names, kind = "loras") {
  if (!names.length) return { loras: [], missing: [], folders: [] };
  const response = await api.fetchApi("/continuity/loras_named", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names, kind }),
  });
  if (!response.ok) throw new Error(t("LoRA listing failed ({status})", { status: response.status }));
  return await response.json();
}

// ---- organizing model files ------------------------------------------------

/**
 * Every file in one model folder, with how often it was rendered with. No cap
 * and no sidecars: `creator/routes/organize.py` says why.
 *
 * @returns {Promise<{files: {name: string, size: number, mtime: number, count: number, last: number}[],
 *                    since: number, reading: {done: number, total: number}|null}>}
 */
export async function listOrganize(kind) {
  const response = await api.fetchApi(`/continuity/organize?${new URLSearchParams({ kind })}`);
  if (!response.ok) throw new Error(t("Model listing failed ({status})", { status: response.status }));
  return await response.json();
}

async function organize(path, kind, names, archived) {
  const response = await api.fetchApi(`/continuity/organize/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, names, archived }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("delete failed ({status})", { status: response.status }));
  return body;
}

/** What deleting these would take: `{files, sidecars, bytes}`. Changes nothing. */
export const planDelete = (kind, names, archived = false) => organize("plan", kind, names, archived);

/** Delete them from disk with their sidecars, or move them into the archive or
 *  (`archived`) back out of it, and drop every listing that is wrong by then.
 *  `what` is "delete" or "archive". -> `{done: [name], sidecars, bytes, failed: [{name, error}]}` */
export async function clearModels(what, kind, names, archived = false) {
  const body = await organize(what, kind, names, archived);
  if (kind === "loras") loraCache.clear();
  weightsCache.clear();
  modelsCache = null;
  return body;
}

// ---- LoRA manager preferences -----------------------------------------------
//
// Favorites, the scope the manager was last left in, and — the part that earns
// its own file — what you last had each LoRA set to. A strength and a set of
// trigger words are arrived at by trying the thing, and until now that work
// lived only on the entry in creator_data: remove the LoRA, or add the same
// file to the next piece, and it started again from the sidecar's guess.
//
// Its own file rather than a branch of the picker prefs above, because both are
// written whole from a snapshot the window took when it opened. Two windows
// open at once — the asset picker and this — and the second to write would
// clobber the first's half of a shared object.
//
// `folder` is the shelf or folder the LoRA grid was left on. `place` is the rest
// of where the window was: the file at the top of each view, the checkpoints
// tab's kind and folder, and whether the folders are kept open beside the grid.
//
// {folder, favorites: [name],
//  place: {kind, folders: {[kind]: folder}, tops: {[view]: name}, sidebar},
//  used: {[name]: {strength, on: [word], custom: [word], modes: {[family]: [id]}, at}}}
//
// `on` is what was in the prompt and `custom` is the vocabulary you have added
// for that file, which is deliberately not the same list: a word you typed and
// then switched off is still a word you typed, and the old model — one flat
// list of the words currently on — could not express it, so it was lost.

const LORA_PREFS_FILE = "continuity.loras.json";
const LORA_PREFS_KEY = "continuity-lora-prefs";
// The same two under the pack's old name. See `LEGACY_PREFS_FILE` above.
const LEGACY_LORA_PREFS_FILE = "minimax_creator.loras.json";
const LEGACY_LORA_PREFS_KEY = "mmc-lora-prefs";
// Where the folder used to live, alone, before any of the rest of this existed.
const LEGACY_FOLDER_KEY = "mmc.loraFolder";

// A working collection is a few hundred files and every one of them is a couple
// of short arrays, so this is kilobytes. The cap is only there so that a machine
// churning through thousands over years does not grow the file without bound;
// the oldest-touched go first, which is also the order you would drop them in.
const MAX_REMEMBERED = 500;

let loraPrefsCache = null;

const words = (value) =>
  (Array.isArray(value) ? value.filter((word) => typeof word === "string" && word.trim()) : []);

function normalizeUsed(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const entries = Object.entries(raw)
    .filter(([name, memo]) => typeof name === "string" && memo && typeof memo === "object")
    .sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))
    .slice(0, MAX_REMEMBERED);
  for (const [name, memo] of entries) {
    const modes = {};
    // Keyed by family: the checkpoint ids are the family's own, so one family's
    // claim means nothing to another and must not be applied to it.
    if (memo.modes && typeof memo.modes === "object") {
      for (const [family, claim] of Object.entries(memo.modes)) {
        const ids = names(claim);
        if (ids.length) modes[family] = ids;
      }
    }
    out[name] = {
      strength: Number.isFinite(memo.strength) ? memo.strength : null,
      // Which of the manager's slider spans this file was last shown on. An
      // index rather than a number of units, so widening the set of spans later
      // does not reinterpret what everybody has already saved.
      scale: Number.isInteger(memo.scale) && memo.scale >= 0 ? memo.scale : null,
      on: words(memo.on),
      custom: words(memo.custom),
      modes,
      at: Number.isFinite(memo.at) ? memo.at : 0,
    };
  }
  return out;
}

/** Which version of each model the manager opens on: a group key (see
 *  `loras.groupKey`) to the filename kept under it. Values are checked against
 *  what is on disk when they are used, so a pin to a deleted file is inert
 *  rather than broken. */
function normalizePinned(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, name] of Object.entries(raw)) {
    if (typeof key === "string" && typeof name === "string" && name) out[key] = name;
  }
  return out;
}

/**
 * What each family always wears: the LoRAs pinned to it from a chip, with the
 * settings the pin was made at. Keyed by family id (`h3`, `krea2`, ...), each
 * entry in the stack's own serialized shape so it can be put back into a
 * stack as it was — strength, trigger words, checkpoint claim, sound damping.
 * A file pins to one family: pinning it elsewhere moves the record.
 */
function normalizeWears(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [family, list] of Object.entries(raw)) {
    if (typeof family !== "string" || !Array.isArray(list)) continue;
    const entries = list.filter((entry) => entry && typeof entry.name === "string" && entry.name)
      .map((entry) => ({ ...entry, name: entry.name, strength: Number(entry.strength) || 0 }));
    if (entries.length) out[family] = entries;
  }
  return out;
}

/** What the guide-LoRA pass was last set to: which role, and the file each
 *  role last ran — so switching the pass on in a new piece is one click, not
 *  a search. Files are checked against the disk when they are used, like the
 *  pins. */
function normalizeGuide(raw) {
  const files = {};
  for (const [key, name] of Object.entries(raw?.files ?? {})) {
    if (typeof key === "string" && typeof name === "string" && name) files[key] = name;
  }
  return { role: typeof raw?.role === "string" ? raw.role : "", files };
}

const texts = (raw) => Object.fromEntries(
  Object.entries(raw && typeof raw === "object" ? raw : {}).filter(([, value]) => typeof value === "string"));

function normalizeLoraPlace(raw) {
  return {
    kind: typeof raw?.kind === "string" ? raw.kind : "",
    folders: texts(raw?.folders),
    tops: texts(raw?.tops),
    sidebar: raw?.sidebar !== false,
  };
}

function normalizeLoraPrefs(raw) {
  return {
    place: normalizeLoraPlace(raw?.place),
    folder: typeof raw?.folder === "string" ? raw.folder : "",
    favorites: names(raw?.favorites),
    used: normalizeUsed(raw?.used),
    pinned: normalizePinned(raw?.pinned),
    wears: normalizeWears(raw?.wears),
    guide: normalizeGuide(raw?.guide),
  };
}

/** The prefs as already loaded, or null before the first `loadLoraPrefs`
 *  resolves. For the faces, which draw synchronously and cannot wait: a chip
 *  row asks this, and kicks the load when it is told nothing yet. */
export const loraPrefsNow = () => loraPrefsCache;

export async function loadLoraPrefs() {
  if (loraPrefsCache) return loraPrefsCache;
  let raw = null;
  try {
    for (const file of [LORA_PREFS_FILE, LEGACY_LORA_PREFS_FILE]) {
      const response = await api.getUserData(file);
      if (response.status === 200) { raw = await response.json(); break; }
    }
  } catch {
    for (const key of [LORA_PREFS_KEY, LEGACY_LORA_PREFS_KEY]) {
      try { raw = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* fresh */ }
      if (raw) break;
    }
  }
  loraPrefsCache = normalizeLoraPrefs(raw);
  // The one thing that was remembered before this file existed. Carried over on
  // the first read so that an update does not read as the manager forgetting
  // where you were, and left where it was — nothing writes it any more.
  if (!raw) {
    try { loraPrefsCache.folder = localStorage.getItem(LEGACY_FOLDER_KEY) || ""; } catch { /* denied */ }
  }
  return loraPrefsCache;
}

export function saveLoraPrefs(prefs) {
  return storeLoraPrefs({ ...prefs, place: loraPlace() });
}

function storeLoraPrefs(prefs) {
  loraPrefsCache = normalizeLoraPrefs(prefs);
  const body = JSON.stringify(loraPrefsCache);
  try { localStorage.setItem(LORA_PREFS_KEY, body); } catch { /* quota; userdata still tries */ }
  // Fire and forget, the same deal the picker's stars have: a star should feel
  // instant, and losing one write is recoverable in a way a blocked click is not.
  try { api.storeUserData(LORA_PREFS_FILE, loraPrefsCache, { stringify: true }); } catch { /* offline */ }
  return loraPrefsCache;
}

/** Where the manager's window was left, and a change to it. Written on its own
 *  because the LoRA grid and the checkpoints pane are open at the same time and
 *  each holds a copy of the rest: `saveLoraPrefs` leaves `place` alone. */
export const loraPlace = () => loraPrefsCache?.place ?? normalizeLoraPlace(null);

export function keepLoraPlace(patch) {
  if (!loraPrefsCache) return;
  storeLoraPrefs({ ...loraPrefsCache, place: { ...loraPrefsCache.place, ...patch } });
}

/** Remember which file was at the top of one view, or that it was at its top. */
export function keepLoraTop(view, name) {
  if (name === undefined) return;
  const { [view]: held, ...rest } = loraPlace().tops;
  if ((held ?? null) === name) return;
  // The view left last goes last, and the oldest fall off the front.
  keepLoraPlace({ tops: Object.fromEntries([...Object.entries(rest), ...(name ? [[view, name]] : [])].slice(-100)) });
}

/** Drop every note on LoRA files that are gone from disk. The stacks in other
 *  pieces are theirs, and say so themselves when a file is missing. */
export function forgetLoraFiles(gone) {
  if (!loraPrefsCache) return null;
  const left = (name) => !gone.includes(name);
  const keep = (map) => Object.fromEntries(Object.entries(map).filter(([, name]) => left(name)));
  const prefs = loraPrefsCache;
  return storeLoraPrefs({
    ...prefs,
    favorites: prefs.favorites.filter(left),
    used: Object.fromEntries(Object.entries(prefs.used).filter(([name]) => left(name))),
    pinned: keep(prefs.pinned),
    wears: Object.fromEntries(Object.entries(prefs.wears)
      .map(([family, list]) => [family, list.filter((entry) => left(entry.name))])),
    guide: { ...prefs.guide, files: keep(prefs.guide.files) },
  });
}

/** Forget the LoRA manager's stars, its pins, and everything it remembers about
 *  how each file was last used. The files are untouched — this is the pack's
 *  notes on them, not the collection. */
export async function clearLoraPrefs() {
  loraPrefsCache = null;
  for (const key of [LORA_PREFS_KEY, LEGACY_LORA_PREFS_KEY, LEGACY_FOLDER_KEY]) {
    try { localStorage.removeItem(key); } catch { /* nothing to remove */ }
  }
  for (const file of [LORA_PREFS_FILE, LEGACY_LORA_PREFS_FILE]) {
    try { await api.deleteUserData?.(file); } catch { /* already gone, or no API */ }
  }
}

/** How many files the manager has notes on: starred, pinned, or used. What the
 *  danger zone counts before offering to forget them. */
export async function loraPrefsHeld() {
  const prefs = await loadLoraPrefs();
  return new Set([...prefs.favorites, ...Object.keys(prefs.used),
                  ...Object.values(prefs.pinned), ...Object.values(prefs.guide.files),
                  ...Object.values(prefs.wears).flat().map((entry) => entry.name)]).size;
}

/** The card's image or clip, from wherever the server found one — a sidecar's
 *  gallery, a `.preview.png` beside the file, or a thumbnail embedded in the
 *  safetensors header. 404s into the card's fallback when there is nothing. */
export function loraPreviewUrl(name, kind = "loras") {
  const params = new URLSearchParams({ name });
  if (kind !== "loras") params.set("kind", kind);
  return api.apiURL(`/continuity/lora_preview?${params}`);
}

const detailCache = new Map();   // kind:name -> {at, detail}

/**
 * Everything the detail sheet shows for one LoRA: the merged sidecar record
 * with its showcase and generation recipes, and the safetensors header either
 * way. Cached briefly — closing and reopening the same sheet is a normal way
 * to read, and nothing in it changes at that cadence.
 */
export async function loraDetail(name, kind = "loras") {
  const key = `${kind}:${name}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.detail;
  const params = new URLSearchParams({ name });
  if (kind !== "loras") params.set("kind", kind);
  const response = await api.fetchApi(`/continuity/lora_detail?${params}`);
  if (!response.ok) throw new Error(t("detail failed ({status})", { status: response.status }));
  const detail = await response.json();
  detailCache.set(key, { at: Date.now(), detail });
  return detail;
}

/** One showcase file by its index in the detail's list; `thumb` asks for the
 *  filmstrip-sized WebP, which falls back to the media file server-side. */
export function loraShowcaseUrl(name, item, { thumb = false, kind = "loras" } = {}) {
  const params = new URLSearchParams({ name, item: String(item) });
  if (thumb) params.set("thumb", "1");
  if (kind !== "loras") params.set("kind", kind);
  return api.apiURL(`/continuity/lora_showcase?${params}`);
}

const PROBES = new Map();   // path -> Promise<{hasAudio, duration, width, height}>

/**
 * What the container header says: `{hasAudio: true|false|null, duration}`, both
 * null when the question could not be answered.
 *
 * `hasAudio` decides whether a reference video is attached with its sound on,
 * and it has to be a server question: `mozHasAudio` is Firefox-only and
 * `audioTracks` is not in Chrome, so there is no portable way to ask the media
 * element. `duration` is the segment editor's fallback for when the browser
 * cannot decode the clip itself. `width`/`height` are the picture's own size,
 * which a clip card stores so the timeline's aspect can come off the footage
 * without the backend opening the file.
 */
export function probe(path) {
  if (!PROBES.has(path)) PROBES.set(path, ask(path));
  return PROBES.get(path);
}

/** Just the soundtrack question, for callers that want nothing else. */
export async function probeAudio(path) {
  return (await probe(path)).hasAudio;
}

async function ask(path) {
  try {
    const response = await api.fetchApi(`/continuity/probe?filename=${encodeURIComponent(path)}`);
    const body = await response.json();
    return {
      hasAudio: typeof body.has_audio === "boolean" ? body.has_audio : null,
      duration: Number.isFinite(body.duration) ? body.duration : null,
      width: Number.isFinite(body.width) ? body.width : null,
      height: Number.isFinite(body.height) ? body.height : null,
      // The route answers 404 for a name that is not under input/ or output/
      // any more. Distinct from an unreadable file, which is still there.
      missing: response.status === 404,
    };
  } catch {
    return { hasAudio: null, duration: null, width: null, height: null, missing: false };
  }
}

/**
 * The workflow a finished render carries inside itself.
 *
 * Both save nodes embed it — the MP4 in its container tags, the PNG in its text
 * chunks — so that a render dropped onto the canvas rebuilds the node that made
 * it. Nothing in the browser can read either, hence the route.
 *
 * Resolves to `{prompt, workflow}`, both parsed and either possibly null. The
 * useful one is `prompt`: it is the API form, whose inputs are keyed by *name*,
 * where `workflow.nodes[].widgets_values` is a positional array that shifts
 * under the node whenever a widget is added. Not cached — this is one request
 * when a render is picked, and it is read for its exact bytes on disk.
 */
export async function renderMeta(path) {
  const response = await api.fetchApi(
    `/continuity/render_meta?filename=${encodeURIComponent(path)}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || t("could not read that render ({status})", { status: response.status }));
  }
  if (body.error) throw new Error(body.error);
  // `producer` is `{node, index}` naming the node that wrote the file, where
  // the file says; `presets.renderSource` reads it.
  return { prompt: body.prompt ?? null, workflow: body.workflow ?? null, producer: body.producer ?? null };
}

/** What a page of renders was made with: `{path: {prompt, producer}|null}`, each
 *  cut to its setup on the server (`creator/setups.py`). At most 100 at a time. */
export async function renderSetups(paths) {
  const response = await api.fetchApi("/continuity/setups", {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ files: paths }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || String(response.status));
  return body.files ?? {};
}

// A framing blob's slack: `picture.js` WHOLE_SLACK — a window this close to the
// whole picture is the whole picture, and the URL carries nothing.
const WHOLE_SLACK = 0.004;

/** Whether a framing blob (`{x, y, w, h, turn, mirror}`) says anything. */
export function isFramed(crop) {
  if (!crop) return false;
  return isWindowed(crop) || Boolean(crop.turn) || Boolean(crop.mirror);
}

/** Whether the blob's window leaves any of the picture out. */
export function isWindowed(crop) {
  if (!crop) return false;
  return (crop.w ?? 1) < 1 - WHOLE_SLACK || (crop.h ?? 1) < 1 - WHOLE_SLACK
    || (crop.x ?? 0) > WHOLE_SLACK || (crop.y ?? 0) > WHOLE_SLACK;
}

/** The thumb route's `crop` parameter for a framing, or null — see
 *  `server_routes._query_crop`. Positional and short on purpose: it is a URL. */
export function cropQuery(crop) {
  if (!isFramed(crop)) return null;
  const four = (v) => Math.round(v * 10000) / 10000;
  const parts = [crop.x ?? 0, crop.y ?? 0, crop.w ?? 1, crop.h ?? 1].map(four);
  if (crop.turn || crop.mirror) parts.push(crop.turn ?? 0);
  if (crop.mirror) parts.push(crop.mirror);
  return parts.join(",");
}

/**
 * Core's /view, the same URL LoadImage previews use.
 *
 * Takes the input-relative path ("3d/foo.png"), not an asset row: only the path
 * survives into creator_data, so a reloaded workflow has nothing else to go on.
 * `crop` is the asset's framing blob, and a framed picture is served framed.
 */
export function viewUrl(path, { preview = false, version = null, crop = null, at = null } = {}) {
  // A cast look's frame is not in the input folder and never was: it is a file
  // this pack ships, served out of WEB_DIRECTORY. Answered here rather than at
  // each of the dozen call sites, for the reason `media.resolve` answers it on
  // the other side — one door in, so a second species of path costs two
  // branches instead of thirty. See `presets/atlasref.js`.
  if (isAtlasRef(path)) return atlasUrl(path);
  // A saved reference (`refmod:<name>`) lives in the model folders and has no
  // pixels to view — only the picture kept beside it, which the thumb route
  // serves. The same one door, for the same reason. See `creator/refmod.py`.
  if (isRefMod(path)) return thumbUrl(path, version);
  // A framed picture is a preview whatever was asked for: core's /view serves
  // the file as it is on disk, and the framing is not on the disk. The thumb
  // route draws the window the render will read (`preview._render_thumb`).
  if (isFramed(crop)) return thumbUrl(path, version, cropQuery(crop), { full: !preview, at });
  // A frame from within a clip (`at`, see `thumbUrl`) is only the thumb route's.
  if (at) return thumbUrl(path, version, null, { full: !preview, at });
  // A gallery path carries ComfyUI's folder annotation ("clip.mp4 [output]").
  // The servers that take a filename parse it themselves; core's /view takes
  // the folder as a parameter instead, so it is split off here.
  const annotated = /^(.*) \[(input|output|temp)\]$/.exec(String(path));
  const clean = annotated ? annotated[1] : String(path);
  const slash = clean.lastIndexOf("/");
  const params = new URLSearchParams({
    filename: slash < 0 ? clean : clean.slice(slash + 1),
    subfolder: slash < 0 ? "" : clean.slice(0, slash),
    type: annotated ? annotated[2] : "input",
  });
  // A preview is this pack's thumb route, not core's `/view?preview=`: core
  // re-encodes without the picture's orientation tag, so a phone photo stored
  // sideways came back sideways in every cell beside a full picture the
  // browser had turned upright. Ours applies the tag and downscales — a picker
  // showing thirty 4000px PNGs at 140px has no use for the originals.
  if (preview) return thumbUrl(path, version);
  return api.apiURL(`/view?${params}`);
}

/** Whether a path names a saved reference rather than a file in input/. The
 *  prefix is `creator/refmod.py`'s `SCHEME`, spelled here because a mod is
 *  told from a picture on every surface that draws one. */
export function isRefMod(path) {
  return String(path ?? "").startsWith("refmod:");
}

/**
 * Keep pictures as saved references. -> `{mods: [row, ...]}`, one picker row
 * per source, in source order. A job on ComfyUI's queue like a tracing: the
 * encode is the H3 VAE over each picture, so it waits its turn behind a render
 * and rides the real progress bar.
 */
export async function makeRefMod(body, options) {
  const answer = await runJob("/continuity/refmod/make", body, options);
  // The mods are new and the listing is a few seconds stale.
  invalidate("refmods");
  return answer;
}

/**
 * Write saved references again in another mode, from the pictures they were
 * made of. -> `{mods: [row, ...]}`. The same queue `makeRefMod` rides; the
 * files keep their names, so nothing that points at them has to move.
 */
export async function remakeRefMod(body, options) {
  const answer = await runJob("/continuity/refmod/remake", body, options);
  invalidate("refmods");
  return answer;
}

/** Where several mods are handed out as one of the sibling pack's bundles. A
 *  plain URL rather than a fetch: it goes on an anchor with `download`, so the
 *  browser saves it under the bundle's name and the page never holds the
 *  bytes. */
export function refmodBundleUrl(paths, name) {
  return api.apiURL(`/continuity/refmod/bundle?mods=${encodeURIComponent(paths.join(","))}`
                    + `&name=${encodeURIComponent(name || "bundle")}`);
}

/** One mod's own file, the same way. */
export function refmodFileUrl(path) {
  return api.apiURL(`/continuity/refmod/file?filename=${encodeURIComponent(path)}`);
}

/** One `.safetensors` in, into `models/refmods/<subfolder>`. -> the picker row.
 *  Refused by sentence when the file is not a mod. */
export async function uploadRefMod(file, subfolder = "") {
  const form = new FormData();
  form.append("file", file);
  if (subfolder) form.append("subfolder", subfolder);
  const response = await api.fetchApi("/continuity/refmod/upload", { method: "POST", headers: FORM_HEADERS, body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("upload failed ({status})", { status: response.status }));
  invalidate("refmods");
  return body;
}

/** The three edits a mod's file takes — a new name or folder, gone, and the
 *  description in its header. Each answers the fresh row, or throws the
 *  server's sentence. */
async function refmodPost(route, payload, fallback) {
  const response = await api.fetchApi(`/continuity/refmod/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t(fallback, { status: response.status }));
  invalidate("refmods");
  return body;
}
export const moveRefMod = (filename, name) => refmodPost("move", { filename, name }, "move failed ({status})");
export const deleteRefMod = (filename) => refmodPost("delete", { filename }, "delete failed ({status})");
export const describeRefMod = (filename, description) =>
  refmodPost("describe", { filename, description }, "could not write the description ({status})");

/**
 * A server-decoded still of one clip.
 *
 * The grid used to hang a <video preload="metadata"> in every cell and let the
 * browser seek for a frame. That is one media download per cell through a
 * six-connection budget, megabytes each to paint 140 px, and it needs the
 * browser to have an H.264 decoder at all — which a distro Chromium often does
 * not. This is a few KB of JPEG instead.
 *
 * `version` is the asset's mtime, which is what makes the URL safe to cache
 * forever: re-uploading the file changes the URL rather than staling the image.
 */
export function thumbUrl(path, version, crop = null, { full = false, at = null } = {}) {
  const params = new URLSearchParams({ filename: path });
  if (version) params.set("v", String(version));
  // The framing, positional — see `crop.cropQuery` and the route's `_query_crop`.
  // `full` keeps the source's size: the subject view clicks on every pixel.
  if (crop) params.set("crop", crop);
  if (full) params.set("full", "1");
  // A clip's frame that far through it, or through `[start, end]` seconds:
  // `{fraction, start, end}`, the route's `_query_at`. How Stagehand reads a
  // clip across its length rather than by the one frame past its leader.
  if (at) params.set("at", [at.fraction, ...(at.start != null || at.end != null ? [at.start ?? "", at.end ?? ""] : [])].join(","));
  return api.apiURL(`/continuity/thumb?${params}`);
}

/**
 * The URL that shows one media file as a still picture, or null for a file that
 * has none.
 *
 * Both kinds come through this pack's thumb route: a clip has to, because an
 * `<img>` pointed at an `.mp4` renders nothing at all, and a picture does so
 * that its orientation tag is honoured — see `viewUrl`. Audio has no picture
 * and gets an icon from whoever is drawing.
 *
 * One implementation, because every grid in this pack asks the same question —
 * the picker's cells, the gallery, the preset library's cards. Takes an asset row
 * as the listing produces it (`{path, kind, mtime}`), which is also the shape
 * anything storing a reference to one should keep it in.
 */
export function stillUrl(asset) {
  if (!asset?.path) return null;
  // A mesh's picture is the cut-out it was lifted from, kept beside it.
  if (asset.kind === "mesh") return asset.lift?.picture ? outputUrl(asset.lift.picture) : null;
  if (asset.kind !== "video" && asset.kind !== "image") return null;
  return viewUrl(asset.path, { preview: true, version: asset.mtime });
}

/**
 * Waveform peaks for the segment editor, normalised to 0..1, or null when there
 * is nothing to draw. Decoded server-side and cached there by mtime.
 */
export async function fetchPeaks(path) {
  try {
    const response = await api.fetchApi(`/continuity/peaks?filename=${encodeURIComponent(path)}`);
    if (!response.ok) return null;
    const body = await response.json();
    return Array.isArray(body.peaks) ? Float32Array.from(body.peaks) : null;
  } catch {
    return null;
  }
}

// Which tab a file belongs on. The listing route asks core's mimetype table the
// same question; a File already carries the browser's answer, and the extension
// covers what it leaves blank (.mkv and .flac come back empty in some
// browsers). Null when neither knows, which is the caller's cue to list the
// folder properly rather than invent a row — though a file core cannot classify
// either is one no listing was going to show.
const EXTENSIONS = {
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "avif"],
  video: ["mp4", "webm", "mkv", "mov", "avi", "m4v", "mpg", "mpeg", "wmv"],
  audio: ["mp3", "wav", "flac", "ogg", "opus", "m4a", "aac", "wma"],
};

export function kindOf(file, name = file.name) {
  const top = (file.type || "").split("/")[0];
  if (top === "image" || top === "video" || top === "audio") return top;
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  for (const [kind, list] of Object.entries(EXTENSIONS)) {
    if (list.includes(extension)) return kind;
  }
  return null;
}

/**
 * Upload into the input folder. Core's /upload/image is what LoadVideo and
 * LoadAudio post to as well, despite the name — there is no separate endpoint.
 *
 * Resolves to a listing row rather than to a name, because the upload response
 * plus the File already say everything a grid cell reads, and the row goes
 * straight into the cached input listing. Walking the folder again to be told
 * what we just put there is what made a two-megabyte upload take minutes on a
 * machine with a large output folder (#4) — and it re-listed *output* too, which
 * an upload into input cannot have changed.
 */
export async function upload(file, subfolder = "") {
  const form = new FormData();
  // By its bare name: a file out of a picked folder is otherwise sent under its
  // path in that folder, and core answers 500 for a folder it has not made.
  form.append("image", file, file.name);
  if (subfolder) form.append("subfolder", subfolder);
  const response = await api.fetchApi("/upload/image", { method: "POST", body: form });
  if (!response.ok) throw new Error(t("upload failed ({status})", { status: response.status }));
  const body = await response.json();
  const name = body.name;
  const into = body.subfolder || "";
  const kind = kindOf(file, name);
  const asset = {
    path: into ? `${into}/${name}` : name,
    name,
    subfolder: into,
    kind,
    size: file.size,
    // Seconds, as the listing route reports it. The server's own mtime will be
    // a shade later; nothing reads this but the newest-first sort.
    mtime: Date.now() / 1000,
  };
  if (kind) remember("input", asset); else invalidate("input");
  return asset;
}

/**
 * One panel of the sheet being edited, cut out, as an object URL the editor's
 * stage can put straight on an <img>. Nothing lands on disk — the PNG comes
 * out of the server's memory (`server_routes.cut_plate_panel`) — which is what
 * makes editing free of the litter building used to leave in `_plates/`.
 *
 * The caller owns the URL and revokes it when the panel's cutout changes or
 * the editor closes; a leaked object URL is a leaked decoded image.
 */
export async function cutPanel(body) {
  const response = await api.fetchApi("/continuity/plate/panel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const answer = await response.json().catch(() => ({}));
    throw new Error(answer.error || t("cutting the panel out failed ({status})",
                                      { status: response.status }));
  }
  return URL.createObjectURL(await response.blob());
}

/**
 * Build the plate for a selection — the accepted sheet, written to disk.
 * See `creator/plate.py`.
 *
 * `panels` is `[{path, cut, rect?, points?}]` in layout order. The answer
 * carries the written file's path and its shape, so the caller can show it and
 * attach it without a second round trip.
 *
 * The listing is nudged rather than invalidated: a plate lands in input/ and
 * the picker is looking at input/, so a full re-list on every rebuild would
 * re-walk the folder for one file it already knows everything about. It is
 * `remember`ed under the shelf plates live on, which is what makes a plate you
 * built an hour ago findable in the grid like any other picture.
 */
export async function buildPlate(body, options) {
  const answer = await runJob("/continuity/plate", body, options);
  const name = answer.path.split("/").pop();
  remember("input", {
    path: answer.path,
    name,
    subfolder: answer.path.slice(0, answer.path.length - name.length - 1),
    kind: "image",
    size: 0,
    mtime: Date.now() / 1000,
  });
  return answer;
}

// ---- the prompt the model actually reads -------------------------------------
//
// The box shows two things: the sentence you typed, and the sectioned prompt the
// compiler builds out of it. The second one comes from the server because it is
// the compiler that builds it — a mirror of `contextir.compose` in here would be
// a second opinion, and it would agree right up until the disagreement was the
// thing worth seeing. `state.js` used to hold such a mirror for the scope band
// and it drifted from `contextir._DEFINE` twice.
//
// One request at a time, and the caller enforces it — see
// `PromptBox.refreshCompiled`. This function used to drop every answer but the
// newest by sequence number, which is the right rule for a racing UI and the
// wrong one here: the panel asks again on every render, so while renders kept
// arriving the newest ask was never the one that had landed and the panel stayed
// empty. Serialising at the caller means there is never a stale answer to drop.

/**
 * Compile `creatorData` and answer with one entry per pass.
 *
 * Never throws and never answers with nothing: a server that is unreachable or
 * a blob that will not compile comes back as `problem` text for the panel to
 * show, because an empty panel says the feature is broken when the truth is
 * that the piece is half-typed.
 *
 * @param {object} creatorData  the node's blob, exactly as it is saved
 * @returns {Promise<{passes: object[], cards?: object, problem?: string}>}
 */
export async function compiledPrompt(creatorData, seed = null) {
  let body;
  try {
    const response = await api.fetchApi("/continuity/compiled_prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The seed the node will queue, so a `{day|night}` in the piece is shown
      // chosen the way the render will choose it. See `compile.varied_piece`.
      body: JSON.stringify({ creator_data: creatorData,
                             ...(seed === null ? {} : { seed }) }),
    });
    body = await response.json().catch(() => ({}));
    if (!response.ok) {
      body = { passes: [], problem: body.error
               || t("could not compile ({status})", { status: response.status }) };
    }
  } catch (problem) {
    // The server being unreachable is not a fact about the prompt, so it is
    // reported as a problem in the panel rather than thrown at the editor.
    body = { passes: [], problem: String(problem?.message || problem) };
  }
  return body;
}

// ---- the tracing bench ------------------------------------------------------

/**
 * What can be traced, and with which dials.
 *
 * The catalogue is the server's (`creator/control.py`), so a tracing added
 * there arrives here with its sliders, its bounds and its prose, and this side
 * learns nothing new.
 *
 * Cached for the session, and `fresh` is the way past it. The tracings
 * themselves are a constant tuple in a module — but which of them are *ready* is
 * a walk of the model folders, and that goes stale the moment a file is copied
 * into one. So the bench holds this listing while it draws and asks again when
 * somebody opens the weights control, which is the one moment the listing is
 * being read rather than displayed.
 */
let tracings = null;

export async function controlTracings({ fresh = false } = {}) {
  if (tracings && !fresh) return tracings;
  const response = await api.fetchApi("/continuity/control/tracings");
  if (!response.ok) throw new Error(t("the tracings could not be read ({status})", { status: response.status }));
  tracings = (await response.json()).tracings ?? [];
  return tracings;
}

/**
 * One frame of a source, traced, as a URL an `<img>` can be pointed at.
 *
 * A URL rather than a fetch, deliberately. This is set as a `src` while a
 * slider is under the pointer, which hands the browser the three things it is
 * already good at — coalescing, aborting the request the last drag started, and
 * serving from cache when a dial comes back to where it was. None of that is
 * free through fetch, and all of it is what makes the picture feel attached to
 * the slider rather than fetched by it.
 */
export function controlPreviewUrl(path, op, params, at = 0) {
  const query = new URLSearchParams({ filename: path, op, at: String(at) });
  for (const [key, value] of Object.entries(params ?? {})) {
    query.set(key, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
  }
  return api.apiURL(`/continuity/control/preview?${query}`);
}

/**
 * Trace the whole file and write it into the input folder.
 *
 * Queued rather than run in the request: pass `{onProgress}` for the fraction,
 * which now rides ComfyUI's own progress channel under the job's prompt id
 * rather than a per-bench channel keyed by a token this invented. Resolves to
 * `{path, kind}`: a file in the input folder, which is the shape
 * the pre-stage and the shot both take a reference in.
 */
export async function controlRun(body, options) {
  const answer = await runJob("/continuity/control/run", body, options);
  // The file is new and the picker's listing is a few seconds stale — without
  // this the guide is missing from the grid it was just written into.
  invalidate("input");
  return answer;
}

// ---- the upscale bench ------------------------------------------------------

/**
 * What can be upscaled with, and with which dials.
 *
 * The same contract as `controlTracings` and for the same reasons — the
 * catalogue is the server's (`creator/upscale.py`), and which backends are
 * *ready* is a walk of the model folders, so it is cached for the session with
 * `fresh` as the way past it.
 */
let backends = null;

export async function upscaleBackends({ fresh = false } = {}) {
  if (backends && !fresh) return backends;
  const response = await api.fetchApi("/continuity/upscale/backends");
  if (!response.ok) throw new Error(t("the upscalers could not be read ({status})", { status: response.status }));
  backends = (await response.json()).backends ?? [];
  return backends;
}

/**
 * One tile of a source, at the size it will come out — as a URL for an `<img>`.
 *
 * A URL rather than a fetch, for the reasons `controlPreviewUrl` is one. What
 * is extra here is `centre`, `side` and `plain`: which part of the picture is
 * being judged, and how much of it, are things you move around, and `plain`
 * asks for the same tile resampled with no model in it, which is the thing
 * worth holding a backend against.
 *
 * `side` is in source pixels and is the bench's own square when it is left out.
 * Both halves of a wipe have to be asked for with the same one — a tile of a
 * different region drawn over another is not a comparison of anything.
 */
export function upscalePreviewUrl(path, op, params,
                                  { at = 0, centre = [0.5, 0.5], plain = false, side = null } = {}) {
  const query = new URLSearchParams({
    filename: path, op, at: String(at),
    cx: String(centre[0]), cy: String(centre[1]),
  });
  if (side) query.set("side", String(Math.round(side)));
  if (plain) query.set("plain", "1");
  for (const [key, value] of Object.entries(params ?? {})) {
    query.set(key, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
  }
  return api.apiURL(`/continuity/upscale/preview?${query}`);
}

/**
 * Upscale the whole file onto the shelf in the output folder.
 *
 * Queued, with `{onProgress}` for the fraction — see `controlRun` above and
 * `web/creator/queue.js`. Resolves to `{path, kind, root}`, where `root` is "output": what comes back
 * is the finished file rather than an ingredient, so it lands beside the renders
 * and not in the input folder.
 */
export async function upscaleRun(body, options) {
  const answer = await runJob("/continuity/upscale/run", body, options);
  // The file is new and the gallery's listing is a few seconds stale.
  invalidate("output");
  return answer;
}

// ---- the swap bench -----------------------------------------------------------

/** What this machine has for a character swap, and how much one holds. See
 *  `creator/routes/swap.py`. */
export async function swapStatus() {
  const response = await api.fetchApi("/continuity/swap");
  if (!response.ok) throw new Error(t("what is installed could not be read ({status})", { status: response.status }));
  return await response.json();
}

/**
 * Queue a picture of a kept cast member, on an image family they wear a LoRA
 * for. The scripts' own door (`creator/routes/render.py`), which lands the member
 * a prompt cites with their files and LoRAs. -> its `prompt_id`.
 */
export async function castStill(name, family) {
  const response = await api.fetchApi("/continuity/render", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      family, still: true, aspect: "3:4", client_id: api.clientId,
      prompt: `Full body photograph of @${name}, head to foot, standing, facing the camera, on a plain grey background.`,
    }),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(answer.problem || t("that job could not be started ({status})", { status: response.status }));
  }
  return answer.prompt_id;
}

/** Queue one swap. -> the route's answer, whose `prompt_id` the caller follows
 *  (`queue.follow`): it is a graph and not a job. */
export async function swapRun(body) {
  const response = await api.fetchApi("/continuity/swap/run", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ ...body, client_id: api.clientId }),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(answer.problem || t("that job could not be started ({status})", { status: response.status }));
  }
  return answer;
}

// ---- image to 3D -------------------------------------------------------------
//
// Not a job in `runJob`'s sense: what goes on the queue is a graph of core's
// own nodes (`creator/lift.py`), so the caller follows it with `queue.follow`
// rather than waiting for one `executed`.

/** Which of the lift's models this machine has: `{role: {file, folder, found, url}}`. */
export async function liftModels() {
  const response = await api.fetchApi("/continuity/lift/models");
  if (!response.ok) throw new Error(t("the model list could not be read ({status})", { status: response.status }));
  return (await response.json()).models ?? {};
}

/**
 * Queue one build. -> `{prompt_id, plan, name}`, or throws the server's
 * sentence — with `missing` on it when the refusal is a model not on disk.
 */
export async function liftRun(body) {
  const response = await api.fetchApi("/continuity/lift/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, client_id: api.clientId }),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(answer.error || t("that job could not be started ({status})", { status: response.status }));
    error.missing = answer.missing ?? null;
    throw error;
  }
  return answer;
}

// ---- the splat bench ---------------------------------------------------------
//
// A queued job like the benches' (`creator/splat.py`), plus the two questions
// asked before anything is pressed: which models are here, and where gsplat
// stands. Installing gsplat is answered off the queue (`jobs.answer_later`).

/** `{models, gsplat, colmap, quality}` — see `routes/splat.py`. */
export async function splatStatus() {
  const response = await api.fetchApi("/continuity/splat/status");
  if (!response.ok) throw new Error(t("the splat bench could not be read ({status})", { status: response.status }));
  return await response.json();
}

/** Every splat on the shelf, newest first. */
export async function splatShelf() {
  const response = await api.fetchApi("/continuity/splat/shelf");
  if (!response.ok) throw new Error(t("the splat shelf could not be read ({status})", { status: response.status }));
  return (await response.json()).splats ?? [];
}

/**
 * Build one splat. Queued, with `{onProgress, onQueued}`; resolves to the
 * job's result (`splat.save`), or throws the server's sentence. What is
 * missing is shown before the press, from `splatStatus`.
 */
export async function splatRun(body, options) {
  const answer = await runJob("/continuity/splat/run", body, options);
  invalidate("output");
  return answer;
}

/** Where a running build's newest `part` is: its "splat", or the "sheet" of its views. */
export function splatLiveUrl(token, part) {
  return api.apiURL(`/continuity/splat/live?${new URLSearchParams({ token, part })}`);
}

/** The newest `part` of a running build, as bytes, or null when there is none:
 *  the build is over, or has none yet. */
export async function splatLive(token, part) {
  const response = await api.fetchApi(`/continuity/splat/live?${new URLSearchParams({ token, part })}`,
                                      { cache: "no-store" });
  return response.ok ? await response.arrayBuffer() : null;
}

/** Install `what`: "gsplat", kernels and all, or "colmap". -> its new status. */
export async function splatInstall(what = "gsplat") {
  return await runJob("/continuity/splat/install", { what });
}

// ---- the DLSS 5 refiner -----------------------------------------------------
//
// Not a bench: the refiner runs inside renders and on the upscale bench. What
// is here is its diagnostic surface — the questions the settings page asks so
// that setting it up needs no issue filed (`creator/routes/neural.py`).

/**
 * What one finished file says about the refiner.
 *
 * `{ours, on, settings, node, index?}`. `ours` is whether the file carries a prompt
 * this pack can put back on the queue — a photo or somebody else's render does
 * not, and the surface that asked has to offer it something else.
 */
export async function neuralOf(path) {
  const response = await api.fetchApi(
    `/continuity/neural/of?filename=${encodeURIComponent(path)}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { ours: false, on: false, settings: null };
  return body;
}

/**
 * Queue this render again with the refiner the other way round.
 * -> `{prompt_id, node, index}` identifying the matching output file.
 *
 * Not a job in `queue.js`'s sense — what goes on the queue is the user's own
 * prompt, not a `ContinuityJob` — so there is no `executed` envelope to wait
 * for here. The caller watches the wire for this prompt and output id; see
 * `loupe.js`, and `creator/neuraltwin.py` for why this costs the save rather
 * than the render.
 */
export async function neuralTwin(path, on, block = null) {
  const client = api.clientId ?? api.initialClientId ?? null;
  const response = await api.fetchApi("/continuity/neural/twin", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: path, on, block, ...(client ? { client_id: client } : {}) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || t("that render could not be queued ({status})",
                                    { status: response.status }));
  }
  // The file it writes is a new take on the shelf the gallery already lists.
  invalidate("output");
  return body;
}

/** Where the refiner stands on this machine: package, weights, the last DLL. */
export async function neuralStatus() {
  const response = await api.fetchApi("/continuity/neural/status");
  if (!response.ok) throw new Error(t("the refiner's status could not be read ({status})", { status: response.status }));
  return response.json();
}

/** Hash a DLL and say whether it is the supported build; the path is remembered. */
export async function neuralCheck(path) {
  const response = await api.fetchApi("/continuity/neural/check", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("the check failed ({status})", { status: response.status }));
  return body;
}

/** Run upstream's extraction over the DLL into models/dlss. -> the status after. */
export async function neuralExtract(path) {
  const response = await api.fetchApi("/continuity/neural/extract", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("the extraction failed ({status})", { status: response.status }));
  return body;
}

// ---- the blockout bench -----------------------------------------------------
//
// No catalogue and no preview URL: the scene lives in the browser and so does
// the renderer, so there is nothing to ask the server until the frames exist.
// What is here is the two halves of the handover — batches of drawn frames
// against a token the bench minted, and the write that turns them into a clip.
// Neither goes through `runJob`: an encode wants no GPU, and a queue item that
// waited behind a render to run libx264 would be waiting for nothing it needs
// (`creator/routes/blockout.py` says the rest).

/**
 * One batch of rendered frames into the server's staging. -> how many it holds.
 *
 * `frames` is `[{index, blob}]`. Multipart, with each part named by its frame
 * index, so batches can land in any order and a retried batch overwrites
 * instead of duplicating.
 */
export async function blockoutFrames(token, frames) {
  const form = new FormData();
  form.append("token", token);
  for (const { index, blob } of frames) {
    form.append(String(index), blob, `${index}.png`);
  }
  const response = await api.fetchApi("/continuity/blockout/frames", { method: "POST", headers: FORM_HEADERS, body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || t("the frames could not be sent ({status})", { status: response.status }));
  return body.held ?? 0;
}

/**
 * Encode the staged frames into the input folder. -> `{path, kind}`.
 *
 * The scene rides along and is written beside the clip as a sidecar, so a
 * saved set can be put back on the bench later.
 */
export async function blockoutWrite(body) {
  const response = await api.fetchApi("/continuity/blockout/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error || t("the clip could not be written ({status})", { status: response.status }));
  // The file is new and the picker's listing is a few seconds stale — without
  // this the guide is missing from the grid it was just written into.
  invalidate("input");
  return answer;
}

/** Remove the derived guides this window has stopped using: `drop` names them,
 *  so nothing another window still needs is ever asked about. Never fails loudly: a guide left behind is disk, and
 *  one swept by mistake is derived again before it is needed. */
export async function blockoutSweep(drop) {
  try {
    const response = await api.fetchApi("/continuity/blockout/sweep", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ drop }),
    });
    return (await response.json().catch(() => ({}))).gone ?? 0;
  } catch {
    return 0;
  }
}

// ---- Game Forge -------------------------------------------------------------

/** A forge route's refusal: the server's sentence, and the code an agent (or
 *  this bench) branches on. See `creator/forge/problems.py`. */
export class ForgeRefusal extends Error {
  constructor(answer, status) {
    super(answer?.problem || answer?.error || t("the forge refused ({status})", { status }));
    this.code = answer?.code ?? `http.${status}`;
    this.answer = answer ?? {};
  }
}

/**
 * Call `/continuity/forge/<route>`. Reads are GETs with a query, everything
 * that writes is a JSON POST — the same table `creator/forge/api.py` serves
 * and the CLI is held against, so the bench can do nothing the CLI cannot.
 */
export async function forgeCall(route, params = {}, { get = false } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null));
  const response = get
    ? await api.fetchApi(`/continuity/forge${route}?${query}`)
    : await api.fetchApi(`/continuity/forge${route}`, {
        method: "POST", headers: JSON_HEADERS, body: JSON.stringify(params),
      });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ForgeRefusal(body, response.status);
  return body;
}

/** A project file as a URL for an `<img>`. `version` busts the cache: a
 *  contact sheet is rewritten under the same name every time it is drawn. */
export function forgeFileUrl(project, path, version = null) {
  const query = new URLSearchParams({ project, path });
  if (version != null) query.set("v", String(version));
  return api.apiURL(`/continuity/forge/file?${query}`);
}

// ---- the Dataset bench ------------------------------------------------------

/** Call `/continuity/dataset/<door>`: a GET with a query, or a POST with a
 *  body. A refusal is an Error with the server's sentence and its `status`;
 *  409 is a set another tab has saved since. */
export async function datasetCall(door, { query = null, body = null } = {}) {
  const url = `/continuity/dataset/${door}${query ? `?${new URLSearchParams(query)}` : ""}`;
  const response = body
    ? await api.fetchApi(url, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) })
    : await api.fetchApi(url, { cache: "no-store" });
  const answer = await response.json().catch(() => null);
  if (response.ok && answer) return answer;
  throw Object.assign(new Error(answer?.error || t("the server refused ({status})", { status: response.status })),
    { status: response.status });
}

/** Where the browser reads a mask of a set: "paint" is white that is as opaque
 *  as the mask is white, "shade" dims what counts less, framed as its picture. */
export function maskUrl(id, name, { as = "paint", crop = null } = {}) {
  const query = new URLSearchParams({ id, name, as, ...(crop ? { crop: JSON.stringify(crop) } : {}) });
  return api.apiURL(`/continuity/dataset/mask?${query}`);
}

/** Keep a mask for the picture `of` in a set -> `{mask}`, the name it goes by,
 *  or null for one that is black all over. */
export async function datasetMask(id, of, picture) {
  const response = await api.fetchApi(`/continuity/dataset/mask?${new URLSearchParams({ id, of })}`,
    { method: "POST", headers: { ...FORM_HEADERS, "Content-Type": "application/octet-stream" }, body: picture });
  const answer = await response.json().catch(() => null);
  if (response.ok && answer) return answer;
  throw new Error(answer?.error || t("the server refused ({status})", { status: response.status }));
}
