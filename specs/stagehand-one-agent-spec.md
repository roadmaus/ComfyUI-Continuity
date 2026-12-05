# Stagehand as one agent: spec

Status: not started. Written 2026-12-05 on `claude/stagehand-one-agent`, branched from `claude/wizardly-brown-l5rjw3` at `3fcd8dc5`.
Follows `specs/stagehand-everywhere-spec.md` (phases 1–3 of that spec are the starting point).

## Goal

One Stagehand that follows the person through the simple view and can move the screen itself.

1. No places. One system prompt and one tool list, the same wherever the conversation was opened.
2. Every tool works on the piece whether or not its screen is open (they already do; see "Facts").
3. A `show` tool so Stagehand can switch the simple view between Pre-stage, Shot, timeline and blockout.
4. The screen tells Stagehand where the person is, as information, not as a limit.
5. Later (phase 3): Stagehand queues renders itself, using whatever nodes it needs, and the finished render shows in the conversation.

Target models: 27B and up (Qwen 3.x 27B/35B class). Small models are not a target. The Ollama model on this Mac is a smoke test only.

Out of scope:
- The Chat room (`chat.js`, `creator/chat.py`, Director). It will be replaced by Stagehand later, in a separate spec. Nothing here changes it.
- The full (desk) view. It keeps working through the same code but gets no new behaviour.

## Facts this builds on

### What "place" does today
`place` is one of `blockout | reel | shot | prestage`. It decides:
- The system prompt: `creator/stagehand.py` `PLACES` -> `creator/prompts/stagehand/{system,reel,shot,prestage}.txt`. `reel.txt` and `shot.txt` differ only in the first paragraph.
- The tool list: `PLACES` in `web/creator/stagehand.js:2214`.
- The refusal of a tool from another place (`stagehand.js:2575`).
- The `see_scene` format (`Stagehand.scene()`, `stagehand.js:2412`): `sceneText` in the blockout, `filmText` elsewhere.
- The permission chips shown (`groupsOf(place)`).
- The empty-transcript text and the picture-button tooltip in `StagehandWindow.render`.
- `place` in the saved talk (`creator/stagehand.py` `keep`/`load`, `SUMMARY`) and the history row label.
- `place` in the server log (`write_log("tools", place=...)`), re-logged when it changes.

### What tools need from the screen
Nothing, except:
- `open_blockout` -> `hand.cross()` -> `bench.openBlockoutOn()`. Only exists because of places.
- `painter()` (pre-stage image model): comes from the node pair, not the screen.
- `seed()`: the node's seed widget, through `Talk.pieceSeed()`.

The 3D look tools render off-screen with `Raster` from the timeline (`stagehand.js:587`). The film tools edit the draft and land through `Talk.land`, which works with no surface open (`stagehandwindow.js:388`).

### Hosts
`Talk.hosts` is a stack of surfaces (`attach`, `under`, `detach`, `onTop`). The top one is `talk.bench`, and it sets `talk.place`, `talk.write`, `talk.painter`. Surfaces: `Reel` (timeline, `place: "reel"`), `Blockout` (`staging.js`, `"blockout"`), `NodeHost` (`stagehandhosts.js`, one per body per place: `"shot"`, `"prestage"`).
What a surface does besides setting the place, and still needs to do:
- `land(next)`: write the piece and redraw (`Reel.land` also resets refiners and redraws texts).
- `oneStep(held)`: one undo step per message (`Reel` has its own undo stack; `NodeHost` keeps `talk.undo`).
- `renderLock()`, `paintAgent()`, `lit()`, `onSet()`, `handOpened()`.
- `agentSees()`, `pictureSpots()`, `putPicture()`, `castFromLibrary()`, `renderOffered()`, `pieceSeed()`.

### The simple view
`fullscreen.js`. The card shows one step: `"pre"` (pre-stage body) or `"shot"` (the node body). `setStep(step)` -> `turnTo` -> `mount`. None of these touch the conversation, so flipping the step leaves Stagehand on the old place. The timeline opens with `node.mmcBody.open()`, the blockout with `node.mmcBody.openBlockout({shot})`; both call `keepNodeUnder` first.

### Tool clashes
Six names are defined in both `TOOLS` (blockout) and `REEL_TOOLS` (film):

| Tool | Difference | Merge |
|---|---|---|
| `see_scene` | blockout adds the current set's objects | Film text plus a one-line list of sets; full set listing moves to `see_set` |
| `add_cast` | film version adds `pictures` | Film version |
| `write_film_text` | same (`REEL_TOOLS` reuses `TOOLS`) | Keep |
| `add_shot` | blockout puts the shot on the current set; film has `after` and `join` | Film version plus optional `set` (name) |
| `change_shot` | same args, different answer line | Film version |
| `remove_shot` | same (reused) | Keep |

After the merge: 49 distinct tools today, minus `open_blockout`, plus `see_set` and `show` = 50. Tool docs are about 23 KB; with one prompt the request is about 9k tokens before the conversation.

## Phase 1: one agent, no places

### Tools (`web/creator/stagehand.js`)
- Replace `PLACES` with one table `ALL_TOOLS`: `TOOLS` (3D) + `REEL_TOOLS` + `look_at`, `keep_cast`, `LORA_TOOLS`, `STYLE_TOOLS`, `PICTURE_TOOLS`, `SETTINGS_TOOLS`, `READ_TOOLS`, `PRESET_TOOLS`, `RENDER_TOOLS`, with the clashes resolved as in the table above.
- `see_scene`: always `filmText(timeline)` plus `Sets: <name> (shots 1, 3), <name> (no shots)` when the piece has sets. One format.
- New `see_set({name?})`: `sceneText(timeline, set.id)` for the named set or the current one (`hand.setId`). Read-only.
- `add_shot`: add optional `set` (str, the name of an existing set). When given, the new shot gets `segment.set` and an empty `staging`, as the blockout version does. A name that does not exist is refused with the list of sets.
- 3D tools that take a `shot` keep using `S.setOf(draft, segment)`, and fall back to `hand.setIn(draft, true)` as `stagehand.js:2324` does today. Unchanged.
- Delete `open_blockout`, `cross`, `PLACE_WORDS`, the "not a tool of" refusal, and the `place` option of `Stagehand`. A call to an unknown tool still answers `there is no tool <name>`.
- `tools(off)` takes no place. `groupsOf()` takes no place and returns every group.
- `GROUPS.film` loses `open_blockout`.
- `statusOf` / `lineOf` in `stagehandwindow.js`: drop `open_blockout`, add `see_set`, `show` (phase 2).

### Prompt (`creator/prompts/stagehand/`)
- One file, `stagehand.txt`, replacing `system.txt`, `reel.txt`, `shot.txt`, `prestage.txt`. `fenced.txt` stays.
- Sections, in this order:
  1. What Stagehand is: it builds and changes a film with the person, from wherever they are in the node.
  2. The film: text, cast, shots, joins, files on shots (shared text from `reel.txt`/`shot.txt`).
  3. Pictures: made with the pre-stage's image model, only when asked (from `prestage.txt` and the stills design).
  4. Staging in 3D: sets, objects, camera, walks (from `system.txt`). Opens with: stage a shot in 3D only when the person asks for a blockout, a 3D scene or a staged shot. This is the rule `open_blockout`'s doc carries today.
  5. Settings, LoRAs, styles, presets, render card (the paragraphs added in Phase 3 of the earlier spec).
  6. Where the person is: the window state says which screen is open. It is for context only. Every tool works from anywhere.
- Write it fresh from the four files; do not concatenate them. Target length: under 9 KB.

### Server (`creator/stagehand.py`, `creator/routes/stagehand.py`)
- `system()` takes no place and reads `stagehand.txt`.
- `turn(...)` drops `place`. The route ignores a `place` field if an old page sends one (no error).
- Log: `write_log("tools", ...)` once per session, or again when the tool list changes (compare a hash of the names), instead of on a place change.
- Saved talks: `keep` stops writing `place`. `load` and `talks` ignore it in old files. `SUMMARY` drops `place`.

### Browser (`stagehandwindow.js`, `stagehandhosts.js`, `timeline.js`, `staging.js`)
- `Talk`: remove `place`. `attach(bench, write)` / `under(bench, write)` drop the place argument. The host stack stays, but only decides how a change is drawn and undone, not what the agent may do.
- `Talk.fresh()`: no `place`, no `cross`.
- `StagehandWindow`: the header label shows the screen (from the top host's new `screenName()`, e.g. "Timeline"), not a place. The empty text and picture tooltip become one text each.
- History rows: drop the place label.
- `NodeHost`: one per body (`hostFor(body)`), not one per place. `agentSees()` reads which step the shell shows (phase 2 wires this; phase 1 keeps the button's tab).
- Saved conversations from before: `messages` may hold `open_blockout` calls. They are history only and replay as text; no migration needed. Note this in a test.

### Tests
- `tests/test_stagehand.py`: `system()` loads; `turn` without `place` works; an old talk with `place` loads; `keep` no longer writes it; tools re-logged only when the list changes.
- `tests/browser/test-stagehand-tools.cjs`: replace per-place checks (lines ~132, 505, 558, 690–901) with: one tool list, every tool has a docstring and a group or `READ_ONLY`, no duplicate names, `see_scene` / `see_set` answers, `add_shot` with `set`.
- `tests/browser/test-stagehand-window.cjs`, `test-blockout-bench.cjs`, `test-timeline-reel.cjs`: update for `attach` without place.
- `tests/test_js_bodies.py`: update if it lists the tool tables.
- `tools/stagehand_bench.py`: drop `--place`; one prompt.

### Done when
- A conversation opened from any surface sends the same prompt and tools.
- From the Pre-stage tab Stagehand can add a shot; from the Shot tab it can build a set and stage a shot, without opening the bench.
- Old saved conversations open and continue.
- Whole test suite passes with the ComfyUI venv.

## Phase 2: the screen follows (simple view)

### `show` tool
- `show({screen, shot?})`, `screen` one of `pre-stage | shot | timeline | blockout`. `shot` (from 1) only for `blockout` (which shot to open) and `timeline` (which card to open, optional).
- Read-only group: it changes nothing in the piece, so it is not gated by a chip and is not an undo step.
- Runs through a new `Talk.show(screen, shot)` that asks the shell. Answers what is on screen afterwards, or why it could not (no shell open, no pre-stage yet).
- `pre-stage` with no pre-stage on the piece: spawn it the way `fullscreen.setStep("pre")` does, wait for the body (`spawnPreStage`), then flip.
- The prompt says: use `show` when the person asks to go somewhere, or when they should see what was just changed and it is not on screen. Do not flip the screen for every call.
- Outside the shell (canvas node): `timeline` and `blockout` work through the node body; `pre-stage` and `shot` answer that the node is on the canvas and both are on it.

### The shell owns the conversation
- `Fullscreen` gets `stagehand()` -> the piece's `Talk`, and one Stagehand button in its bar (next to the view switch). The rail buttons on the Shot and Pre-stage bodies are hidden in the shell (still shown on the canvas).
- `Talk.screen`: an object the shell lends with `show(screen, shot)`, `current()` -> `{screen, shot}`. Set when the shell opens, cleared when it closes. Without a shell, `NodeHost` lends a reduced one.
- `setStep` and `turnTo` call `talk.changed()` after `mount`, so the header label and the window state follow the card.
- Opening and closing the timeline or bench already attach/detach their hosts. Nothing new there; the place is gone, so attaching no longer changes what the agent can do.

### Window state
`agentSees()` becomes one function on `Talk`, built from `screen.current()` plus the top host's extras:
- `The person is on the pre-stage step.` / `... on the Shot step, showing shot 2.` / `... in the timeline.` / `... in the blockout, on shot 3, set "Pier".`
- Frame, longest shot, painter: as `NodeHost.agentSees()` says today.

### Tests
- Browser test against the shell (pattern: `tests/browser/test-stagehand-window.cjs`): `show` flips the step, opens the timeline and the bench, spawns a pre-stage; window state follows a manual step flip; the shell bar button opens the same `Talk` as the rail button.
- `show` refused outside the shell for `pre-stage`/`shot` on the canvas.

### Done when
- In the simple view, "go to the pre-stage and make a still of @mara" flips the card, then makes the still.
- Flipping the card by hand changes what Stagehand is told, with no button press.

## Phase 3 (later): Stagehand renders, and the result comes back

Rough shape. Gets its own detailed section before work starts.

- A `render` tool next to `ask_render`. With the Render chip on, it queues; with it off, only the card exists.
- It queues what the request needs: the pre-stage for stills, the node for the film or one shot (`queuePart`), with guides drawn first as `NodeHost.renderOffered()` does.
- Uses the existing queue (`queue.js`, `app.queuePrompt` with `queueNodeIds`), so Cancel and the progress bar work. No GPU work from a route handler (CLAUDE.md).
- The transcript gets a render item that follows the prompt id (as `chat.js` cards do: progress, preview frames), then shows the finished clip or still.
- When it lands, Stagehand is told on the next exchange (as `Talk.news` works today) with the file and, for stills, a small picture.
- This Mac cannot render: tests simulate a landed render; real runs happen on the lab.

## Order of work
1. Phase 1: tools and prompt, commit. Server and window, commit.
2. Phase 2: `show` and the shell, commit.
3. Docs (`docs/tools.md#stagehand`, `docs/timeline.md#stagehand`, `docs/the-node.md#stagehand`) and `CHANGELOG.md` under `## Unreleased`.
4. Phase 3 after a separate go.

Run the whole suite with the ComfyUI venv before each commit. Prompt changes get a run on the lab with a 27B+ model (`tools/stagehand_bench.py --url --model`).

## Open questions
- `see_scene` size on a piece with many sets: is one line per set enough, or should it also list the current set's objects as today's blockout version does? Start with one line per set and look at bench runs.
- Should `show` also scroll the Shot step to a card on a multi-shot piece (the strip)? Not needed for phase 2 unless the strip view makes it necessary.
