# Stagehand everywhere: spec

Status: Phases 1 and 2 done. Phase 3 partly done: the settings tools, the read tools, the render card, the permission chips and presets (see "Phase 3: as built"). The rest of phase 3 is open. Written 2026-12-05 on `claude/wizardly-brown-l5rjw3` at `58ce820a`.
Mock-up: https://claude.ai/artifact/1ShuYQfTgmRgGQkbXT3L3Y (private canvas, 3 boards: Shot tab, Pre-stage tab, Toolbox).

## Goal

1. Stagehand button on the node's Shot and Pre-stage rails (canvas node and fullscreen shell).
2. One floating window: drag, resize, close, minimise, three shapes (Float / Side / Wide).
3. Saved conversations that survive reload, with a history list to reopen them.
4. New tools so Stagehand can use what the node offers: frame (aspect + resolution), model/family, mode, seed, presets, read the compiled prompt, read sampling, contact sheet, give pictures to cast, render card.
5. Per-conversation permission chips that gate tool groups.

Out of scope: Stagehand starting a render by itself. Render is always a card the user presses.

## Current state (facts to build on)

### Files
| File | Role |
|---|---|
| `web/creator/stagehand.js` (2183 lines) | `Stagehand` class: conversation loop, tool tables. `PLACES = { blockout, reel }`; `tools(place)` builds the OpenAI tool list. |
| `web/creator/stagehandwindow.js` (683) | `Talk` (one conversation per piece, `talkOf(timeline)` WeakMap) and `StagehandWindow` (the DOM). |
| `web/creator/styles/stagehand.js` | `.mmc-sh-*` CSS. Window is `position:absolute; inset: 10px 10px 10px -12px` inside the bench's side column. |
| `web/creator/talk.js` | `Transcript`, `failRow`, `failureOf`, `asking`, picture helpers. Shared with the chat room. |
| `web/creator/painter.js` | `painterOf(prestageNode)` -> `{label, maxPictures, edits, aspect, make()}`. `ASPECT_NAMES`, `nearestAspect`. |
| `web/creator/chatstore.js` | Chat room persistence: index file + one file per chat via ComfyUI userdata API, localStorage fallback. Pattern to copy. |
| `creator/stagehand.py` | Server: prompt per place (`PLACES = {"blockout": "system.txt", "reel": "reel.txt"}`), log per session in `user/continuity/stagehand/<session>/` (`log.jsonl` + picture files), `KEPT = 20`. |
| `creator/routes/stagehand.py` | `POST /continuity/stagehand`, `POST /continuity/stagehand/stop`. |
| `creator/prompts/stagehand/{system,reel,fenced}.txt` | System prompts. |
| `tests/test_stagehand.py` | Server tests with a fake model. |

### Tools today: 38 distinct
- Timeline (`REEL_TOOLS`): see_scene, add_cast, change_cast, add_shot, change_shot, move_shot, remove_shot, set_join, open_blockout, write_film_text.
- Bench (`TOOLS`): see_scene, add_objects, move_object, resize_object, describe_object, copy_object, remove_objects, use_set, look_overview, look_from, look_through_camera, add_cast, write_film_text, add_shot, change_shot, remove_shot, move_camera, keep_camera_on, shake_camera, walk.
- Both: look_at, keep_cast, `LORA_TOOLS` (find/read/set/remove_lora), `STYLE_TOOLS` (find/use/remove_style), `PICTURE_TOOLS` (make_image, make_still, put_picture, take_off, change_picture).

### How the window is hosted today
- `Timeline` (timeline.js:55) and `Blockout` (staging.js:346) both: `this.agent = talkOf(this.timeline); this.agent.attach(this, writeNode, place); this.handWindow = new StagehandWindow(this, this.agent)`, and put `handWindow.node` in their side column.
- `Talk.bench` is "the host". Methods `Talk`/`StagehandWindow` call on it:
  - `land(next)` (Reel), `oneStep(held)` (Reel undo), `renderLock()`, `paintAgent()`, `lit(touched)`, `agentSees()`, `handOpened()`, `set()` + `onSet(id)` (bench only), `openBlockoutOn(index)` (timeline only), `painter` (fn), `castFromLibrary(member)`, `pictureSpots()`, `putPicture(place, file, made)`, `modal` (zoom parent), `handWindow`.
- With no host attached, `Talk.land` writes the timeline directly and calls `this.write()`.
- `staging.js:512` toggles `.mmc-st-drawer` from `handWindow.open` (layout depends on the window being in the column).

### The node side
- Node body = `TimelineBody` (timeline.js:335). Holds `this.timeline` (same object `talkOf` keys on), `commit()`, `preStage` controls (has `painter()`), `queueLends()` -> `queue()`, `painter()`. No undo.
- Shot rail: `CreatorEditor.renderRail` in editor.js ~2195. Right-hand `.mmc-rail-group` holds Presets (star), Gallery, Settings.
- Pre-stage rail: `PreStageEditor` in prestage.js ~1221. Right group holds Presets, Gallery.
- Pre-stage node body = `PreStageBody` (prestage.js:2176); `state.peer` is the Creator node id. Piece = `nodeById(peer).mmcBody.timeline`. Pairing is by scan (see creator.js header), never a stored id.
- Fullscreen shell (fullscreen.js) reuses the same bodies, so a rail button shows in both canvas and fullscreen for free.
- Existing pill handlers to reuse (do not reimplement):
  - Family: `familyPill` in models.js (editor.js:2902), `S.setFamily`.
  - Shot aspect/resolution: `CreatorEditor.openAspect/openResolution` (editor.js:3157, 3186) -> `openAspectPopover(anchor, piece, commit)` in pills.js. Find the state mutation they do and call that.
  - Route/mode: `routeOf` / `setRoute` / `S.nextRoute(route, family)` (editor.js:289, 3105).
  - Pre-stage: `PreStageEditor.openAspect/openResolution` (prestage.js:1696, 1734), arch pill.
  - Presets: `presetTarget()` on TimelineBody and PreStageEditor; `P.applyToPiece`.

## Design decisions

1. **One window per conversation, mounted on `document.body`, `position: fixed`.** Not inside a bench column any more. Timeline, bench, Shot rail and Pre-stage rail all toggle the same window. z-index above `.mmc-overlay` so it floats over the timeline modal too.
2. **One `Talk` per piece, as now.** The Pre-stage tab resolves its piece through `peer`. A pre-stage with no paired piece gets its own `Talk` keyed on the pre-stage state object, with only pre-stage tools.
3. **Host is whatever surface is current.** Priority: open bench/timeline modal > node body. Add `NodeHost` (Shot) and `PreStageHost` adapters implementing the host interface above. Places become `"blockout" | "reel" | "shot" | "prestage"`.
4. **Undo per message on the node.** The node has no undo stack. `NodeHost.oneStep(held)` records the held state; the transcript shows an "Undo" door under the last finished message, which restores the held piece through `commit()`. In timeline/bench, Reel undo stays as now.
5. **Window shape + position are machine prefs**, in localStorage key `continuity-stagehand-window` (`{shape, x, y, w, h}`), not in the workflow. Clamp to viewport on open and on resize.
6. **History is server-side, beside the existing log.** The log folder already exists per session with pictures as files. Add `talk.json` there (transcript items, `made`, messages, place, piece key, title, permissions). Raise `KEPT` to 50 and never sweep a pinned one.
7. **Permissions are per conversation**, default: Shot, Frame, Pictures on; Model, LoRAs off; Render "asks". Tool gating happens in `Stagehand` before `run`: a gated tool returns `Error: the person has not allowed <group> in this conversation` (same path as any refused call). The system prompt states which groups are on.
8. **Render is a card, never a call to the queue.** `ask_render` returns immediately with "offered"; the card's Render button calls the host's `queue()` (shot/timeline) or the pre-stage's queue. Render permission "never" removes the tool from the list.
9. **Frame changes are scoped.** `set_frame` with `shot` changes that shot only where the family allows per-shot frames; otherwise it changes the film and says so. Changing the whole film when the user asked about one shot: the tool refuses with a message telling the model to ask first.
10. **Temporary pre-stage changes are restored.** `set_model`/`set_frame` on the pre-stage inside a picture job record the previous value; `restore_prestage` puts it back. The prompt tells the model to restore when the change was only for one job.

## Phase 1: floating window + rail buttons

### Window (stagehandwindow.js, styles/stagehand.js)
- `StagehandWindow` becomes one per `Talk` (`talk.window`), created lazily, appended to `document.body`.
- Header: drag handle (pointer events, `setPointerCapture`), title (conversation title, editable later), model line, buttons: History, New conversation, shape switch (3), Minimise, Close.
- Resize handle bottom-right (Float only). Min 360x420.
- Shapes:
  - Float: free x/y/w/h, default 520x680 near the top right.
  - Side: right edge, full viewport height, width 440 (resizable width only).
  - Wide: bottom band, full width minus 24px margins, height 320 (resizable height only). Transcript left, shelf of made pictures in a right column.
- Minimise: window hidden, a pill fixed bottom-right ("Stagehand · working/waiting"); click restores.
- Close: hides; work goes on (as now). Host buttons show the working dot.
- Escape: closes the @ menu first, then the window if focused inside it. Do not close host modals from the window.
- Remove `inset` positioning; keep the `.mmc-sh-*` inner classes. Update `test_css_owners.py` expectations if classes move.
- Remove `handWindow.node` from timeline.js:85 and staging.js column; fix `.mmc-st-drawer` (staging.js:512) to not depend on the window.

### Hosts
- `Talk.attach(host, write, place)` already exists. Add a stack: `Talk.hosts` with the most recent attached host winning; `detach` pops back to the previous (closing the timeline returns to the node host).
- `NodeHost(timelineBody)` in a new `web/creator/stagehandhosts.js`:
  - `land(next)`: replace timeline contents, `syncStagingWords`, `S.syncTimeline`, `S.releaseEdited`, `body.commit()`.
  - `oneStep(held)`: push to `talk.undo`.
  - `agentSees()`: "The node is open on the Shot tab. Frame W x H. Family X. Mode Y. Shot count N." plus selection if any.
  - `painter()`: `body.preStage?.painter?.()`.
  - `queue()`: `body.queueLends().queue`.
  - `castFromLibrary`, `pictureSpots`, `putPicture`: lift from Reel into shared functions in `stagehandhosts.js` so the node host and Reel share them (check reel.js for their bodies first).
  - `lit(touched)`: add `.mmc-sh-lit` outline for 2 s to the pill / prompt the call touched (map: frame -> aspect+res pills, seconds -> duration pill, text -> prompt box, start/end -> frame pills).
- `PreStageHost(preStageBody)`: same shape; `land` for pre-stage changes writes `prestage_data` via the body's `onCommit`; piece changes go to the paired `NodeHost`.

### Buttons
- editor.js: add a Stagehand button at the end of the right rail group, only for a node body (not a timeline segment editor). Option `stagehand: () => void` passed by `TimelineBody.faceBody()`.
- prestage.js: same, at the end of its right rail group, option passed by `PreStageBody`.
- Button: icon + "Stagehand" label + `.mmc-st-handdot` when working; `aria-pressed` while open.
- Timeline/bench header buttons keep working, now toggling the floating window.

### Server
- `PLACES` gains `"shot": "shot.txt"`, `"prestage": "prestage.txt"`. Write both prompts (plain, short, same structure as `reel.txt`).
- `tools(place)` in stagehand.js gains `shot` and `prestage` tables (Phase 3 fills new tools; Phase 1 uses existing ones: shot = REEL_TOOLS minus add/move/remove_shot + look_at, keep_cast, LORA, STYLE, PICTURE; prestage = add_cast, change_cast, keep_cast, look_at, PICTURE, LORA, STYLE).

### Tests
- `tests/test_stagehand.py`: new places accepted, unknown place refused, prompts load.
- If there is a JS test for `tools(place)` (check `tests/test_js_bodies.py`), add the two places.
- `test_css_owners.py` passes.

### Done when
- Button visible on both rails on canvas and fullscreen; opens one window per piece.
- Window drags, resizes, switches shape, minimises, closes; position survives reload.
- A message from the Shot tab changes the shot through `commit()` and can be undone.
- Opening the timeline while the window is open keeps the same window and conversation.

### Phase 1: as built (differences from the plan above)
- One window open at a time, across all pieces. Opening one closes the other (it keeps working).
- The window node is removed from the DOM when closed, so stale windows are never queried.
- Default Float box: top 110px (clears modal header buttons), height leaves the bottom 200px free (timeline strip).
- Escape listener is in the capture phase: `PromptBox` stops propagation of every key.
- A pre-stage with no paired Shot: the button is disabled with a tooltip. No standalone pre-stage Talk.
- Pre-stage place has no LoRA/style tools (they act on the film, not the pre-stage).
- `stagehandhosts.js` must not import reel.js/timeline.js/staging.js (prestage.js imports it; the cycle leaves `Reel` uninitialised). Frame size comes from `body.frame()`.
- `TimelineBody.open/openBlockout` call `keepNodeUnder(this)` so closing the timeline falls back to the node host.
- Wide shape is a bottom band only; the two-column Wide layout (shelf on the right) is not built.
- `lit()` on the node host is a no-op (planned for Phase 3).
- New strings are English only; no Stagehand string was translated before either.
- Tests: `tests/browser/test-stagehand-window.cjs` (10 checks). Updated `test-blockout-bench.cjs`, `test-stagehand-tools.cjs` (refusal wording), `test_js_bodies.py`, `test_stagehand.py`.
- Pre-existing failures, not from this work: `test-stagehand-tools.cjs` (keep_cast library rows, line ~484) and `tests/test_refmod_library.py` (legends).

## Phase 2: saved conversations + history

### Server (`creator/stagehand.py`, routes)
- `GET /continuity/stagehand/talks` -> `[{session, title, place, piece, updated, cover, pinned}]`, newest first, read from each session folder's `talk.json` (skip folders without one).
- `GET /continuity/stagehand/talk?session=` -> the saved talk; pictures as `/continuity/stagehand/file?session=&name=` URLs.
- `GET /continuity/stagehand/file` serves a file from a session folder (validate session with `SESSION`, name with `[\w.-]+`, no path traversal).
- `POST /continuity/stagehand/keep` body `{session, title, place, piece, items, made, messages, permissions, pinned}`. Data-URL pictures in `items`/`messages` are moved to files (reuse `_readable`), replaced with file refs. Write atomically (tmp + rename).
- `POST /continuity/stagehand/forget` deletes a session folder (refuse while held).
- `KEPT = 50`; `_sweep` skips pinned.
- All routes `same_origin` guarded like the existing ones.

### Browser
- New `web/creator/stagehandstore.js`: `list()`, `load(session)`, `save(talk)` (debounced 1 s, after each finished message and on title change), `forget(session)`.
- Piece key: `${workflowId or 'unsaved'}:${nodeId}` plus a hash of the first shot's card id (`S.ensureCardIds`). Used to decide "this piece" vs "gone".
- Title: first user message, cut at 48 chars on a word boundary; editable by double-click in the header.
- History panel (left column inside the window; overlay in Wide shape): search box, filters All / This piece / place, grouped Today / Earlier, cover thumb from the last made picture.
- Reopen:
  - Same piece present: becomes the piece's current `Talk` (replaces items, messages, made; `session` reused so the log continues).
  - Piece gone: opens read-only (composer disabled with a note), made pictures still placeable onto the current piece via the shelf.
- New conversation saves the current one first.

### Tests
- `tests/test_stagehand.py`: keep -> talks -> talk round trip; data URLs become files; traversal refused; sweep keeps pinned and newest 50.

### Phase 2: as built (differences from the plan above)
- No read-only mode. Any saved conversation can be opened on the current piece; one about another piece gets a note line and continues on this one. Simpler, and the model is re-sent the scene with the next message anyway (`known` is reset).
- Piece key is the first card's `card_id` only (no workflow id).
- Pictures are stored once per content (`pic-<sha1[:20]>.<ext>`) and replaced with `{"$file": name}`; `load` returns URLs in `items` and `data:` URLs in `messages`.
- Extra route `GET /continuity/stagehand/file` (no `same_origin`: an `<img>` cannot send the header; names are validated against `pic-<hex>.<ext>`).
- History is an overlay panel on the left of the window (all shapes), not a side column.
- Saving: after each message ends, after Undo, on rename. Errors are logged to the console only.
- Tests: `test_stagehand.py` (keep/load/sweep), `test_stagehand_route.py` (doors), `test-stagehand-window.cjs` (16 checks).

## Phase 3: new tools + permissions

### Groups
| Group | Tools |
|---|---|
| shot | existing shot/film text tools, add/move/remove/change_shot, set_join, set_mode |
| frame | set_frame |
| model | list_models, set_model |
| pictures | PICTURE_TOOLS, give_picture, contact_sheet |
| loras | LORA_TOOLS, STYLE_TOOLS |
| render | ask_render |
| always on | see_scene, look_at, read_prompt, read_sampling, list_models (read-only), use_preset (gated by shot) |

Each tool entry gets `group: "..."`. `Stagehand.call` checks `talk.permissions[group]`.

### New tools
Every tool calls the same state function the matching pill calls. Read the pill handler first.

- `set_frame({aspect, resolution, shot?, target: "film"|"prestage"})`. Aspect from `ASPECT_NAMES` filtered by the family's allowed list; resolution from the family's list (`manifest`/`widgetsOf`). Answer: old -> new, and the new pixel size.
- `list_models({kind: "video"|"image"})`: installed families/archs with capabilities (refs, edits, turbo, max seconds, aspects). Source: `S.FAMILY_LABEL`, `S.FAMILY_DESCRIPTION`, capability getters in state.js; pre-stage archs from prestage.js.
- `set_model({family?, arch?})`: video family via `S.setFamily`; pre-stage arch via the arch pill's handler. Refuse with the list of what would be lost if refs exceed the new family's caps (`refCaps`).
- `set_mode({shot, start: bool, end: bool})`: route via `setRoute`/`S.nextRoute` semantics; refuse start frame on a continuing join (same rule `make_still` already enforces).
- `read_prompt({shot?})`: compiled text as "What the model reads" shows it. Find that disclosure in editor.js and reuse its source.
- `read_sampling()`: sampler row values from `widgetIO()`; read-only.
- `set_seed({shot?, seed?: int, lock: bool})`: via `pieceSeed`/seed memory (`seedmemory.js`).
- `use_preset({name})` / `save_preset({name})`: through `presetTarget().apply/capture` and presetlib's store.
- `contact_sheet({pictures: [p1..p8]})`: composes made pictures into one image in the browser (canvas, 2-4 columns, labelled), returned to the model as one picture. No render.
- `give_picture({picture, handle})`: same as `change_cast` with `pictures`, available on the Pre-stage place.
- `ask_render({shot?})`: returns "Offered a render card"; transcript draws a card with family, mode, seconds, aspect, resolution and Render / Not yet buttons. Render calls the host's queue. Stagehand never sees the render result unless the user sends a message.
- `restore_prestage()`: puts back pre-stage model/frame changed in this conversation.

### Window
- Permission chips row above the composer. Toggle writes `talk.permissions`, saved with the talk, and adds a one-line note to the next message's window state ("Now allowed: Model.").
- Lit pills on the node for 2 s after a call (Phase 1 `lit`).

### Prompts
- `shot.txt`, `prestage.txt`, `reel.txt`, `system.txt` get one paragraph each: which groups exist, that disallowed tools are refused, that render is only offered, and to restore pre-stage changes made for one job.

### Tests
- JS: each new tool against a fixture piece (pattern: whatever `tests/test_js_bodies.py` / stagehand JS tests use; check first). Gating refuses with the right message.
- Python: prompts load for all four places.

## Docs and release
- `docs/tools.md` Stagehand section and `docs/timeline.md#stagehand`: new places, window, history, permissions, new tools. Update the screenshot later.
- `docs/the-node.md`: the rail button.
- `CHANGELOG.md` under `## Unreleased`: one bold lead + paragraph per phase.
- i18n: every new `t("...")` string added to `web/creator/locales/*.js`.

## Order of work
1. Phase 1, commit. 2. Phase 2, commit. 3. Phase 3 in two commits (read-only tools + gating; then mutating tools + render card). 4. Docs + changelog.
Run the whole test suite with the ComfyUI venv (see CLAUDE.md) before each commit. This Mac cannot render: in-app checks stop at queueing.

## Open questions
- Per-shot aspect: does any family allow it, or is the frame always the piece's? (editor.js `canvasPills` says segments do not own it.) If never, `set_frame` with `shot` is refused on a multi-shot piece and allowed on a one-shot piece. Check before Phase 3.
- Workflow id for the piece key: check what ComfyUI exposes (`app.workflowManager?.activeWorkflow?.path`); fall back to node id only.


### Phase 3: as built
Done:
- `SETTINGS_TOOLS` in `web/creator/stagehand.js`: `read_settings`, `set_frame` (aspect + short_edge, sets `aspect_source = "pill"`, snaps to `rules.multiple`, clamps `sample_edge`), `set_model` (`S.setFamily` + `rememberedWeights` + `adoptWeights`), `set_route` (`models.route`), `set_seed` (per shot `segment.seed`; the node's seed is a widget and stays out).
- In blockout, reel and shot; prestage gets `read_settings` only.
- A paragraph in each place prompt.
- Test: one check in `test-stagehand-tools.cjs`. Fixed the stale keep_cast count there (5 -> 2).
- `READ_TOOLS`: `read_prompt` (server compile via `api.compiledPrompt` with the node's seed; one shot's pass or all; long prompts cut at 6000 chars) and `read_sampling` (the family manifest's sampler/accel/guidance widgets, blob value or default, plus the node's seed). In every place. The seed comes from `Talk.pieceSeed()`: the newest host with a `pieceSeed()` (Reel, `NodeHost`; the bench falls through to the node under it).
- `ask_render` (`RENDER_TOOLS`): no args (whole film only; no per-shot render). Card is a transcript item `{kind: "render", text, state: offered|queued|declined|stale, problem}`. `Talk.answerRender` calls `bench.renderOffered()` (named so because `Reel.render()` draws the window): Reel calls `shoot()`; `NodeHost` syncs staging words, derives guides, then `queueLends().queue()`. `Talk.news` is put in front of the window state on the next message and cleared when it ends. A new offer makes older offered cards stale; `Talk.open` makes them stale too. Not on the pre-stage place.
- `statusOf`/`lineOf` have lines for the settings, read and render tools.
- `PRESET_TOOLS`: `find_presets` (read-only), `use_preset({name, sections?, shot?})`, `save_preset({name})`, both in the film group. Library injectable as Stagehand option `presets` (`PRESETS`: rows = stored + `BUILTIN`, body, save). `draftRow(draft)` stands in for the widget io: the blob's `sampling` block; `WIDGET_ONLY` names (seed) are skipped. Default sections: all `crossable` ones but `strip`.
- `give_picture`: not added. `change_cast` with `pictures` already does it, and the pre-stage place has it.
- `restore_prestage`: not added. No tool changes the pre-stage's model or frame, so there is nothing to restore.
- Permissions: `GROUPS` (film, frame, model, pictures, loras, render) and `READ_ONLY` in stagehand.js; `groupOf`, `groupsOf(place)`. Defaults: all on (the user did not pick; this keeps pre-chip behaviour). Stagehand option `allowed()` -> `{group: false}`; gate in `answer()` after `told(call)`. Refused tools stay listed; render off drops `ask_render` from `tools(place, off)`. `Talk.allowed`, `Talk.allow(group, on)` (adds a line to `news`), `Talk.refusedLine()` in every window state. Saved as `permissions` (server keeps `{group: false}` only). Chips: `.mmc-sh-allows` row first in the composer. Find/read LoRA and style tools are read-only, not gated.
- `list_models` is covered by `read_settings`, which lists the video models; per-family capabilities are not listed.

Not done (open):
- Slot weights per family, `set_mode` beyond the route.
- `contact_sheet`.
- Lighting up the node pill a tool changed (`lit()` is still a no-op).
