# Continuity: the Swap bench

Status: built, and not yet run on a GPU. Written 2026-12-30 against `main` at `55d07cb`.

What changed on the way:

- The sampler row, the shifts and the distill's strength are the author's, read out of their
  Shot Planner workflow (saved with v1.0 of the LoRA; the page says v1.1 runs the same way).
  So nothing in the recipe waits for phase 0, and §3 is now about quality, time and memory.
- That workflow has a second prompt for naming one person. It says who in three places, and
  `swap.compose` does the same. The recipe's `who` and `wording` fields became `target`.
- It also cuts the reference out onto mid grey. The bench does that where a BiRefNet is
  installed, with a switch.
- What goes on the queue is one node, `ContinuitySwap`, that opens into the graph of §5.1. Loaders
  queued by themselves are held against ComfyUI's file lists letter for letter, and refused where
  those spell a name differently (Windows, GGUF).
- No language model is in the way. SAM 3 finds the other people in the frame, so the phrase is
  where the clicked one stands ("the person on the left"), and `/swap/who` is gone. The words
  for the replacement are optional; `/swap/looks` writes them on a press, as a plain line.
- A member without a picture is not refused. The LoRAs they wear on H3 go on the stack after the
  recipe's two, and the template is used with what cites `<Picture 1>` taken out. The LoRA was
  trained with a picture, so how well that works is to be seen. A LoRA for an image model draws
  a picture first.
- It no longer runs on settings nobody sees. The bench opens on the shot's files, turbo LoRA, sampler
  row and size, shows all of them on the rail and lets them be changed for the swap (`swapsetup.js`).
  The recipe's row is what the author's button sets, and what a request without a row gets.
- The quick test is B, the default of §3, until somebody has compared them.

Mockup: https://claude.ai/artifact/4qCkSZ1mWUh7sBD3jQDVEk (private to its owner; this spec
stands without it. Where the two differ, this file wins, and §10 lists where they do).

A bench that puts one of the cast in somebody else's place: a clip goes in, you click who to
replace, pick who takes their place, and the same clip comes back with the same moves and the
new person in it. It runs a published character-swap LoRA for MiniMax H3. Nobody ever types or
sees the LoRA's trigger.

Read §2 (decisions), then §3 (what to measure first), then §11 (build order). The rest is
reference.

---

## 1. Scope

In:

- One clip, one continuous shot, one person replaced. MiniMax H3 Ref2VA only.
- The replacement is a cast member with a picture, or a picture dropped on the bench.
- Clicking the person with SAM3, on one frame.
- A quick test before the full run.
- A **Swap** tool on finished renders that opens the bench with that render in it.

Out, for this version:

- Masks in the render, compositing the original back, tracking anybody through the clip.
- Clips with cuts in them, clips past the model's length, several people in one run.
- Stills, head swap, other families.
- Doing it from a script or from Stagehand.

## 2. Decisions

1. **SAM3 is for choosing, and for nothing else.** It runs on the one frame you clicked, so the
   bench can draw an outline and a vision model can see who was meant. Its mask never reaches the
   render. The LoRA's author uses no masks, and the swap works without one.
2. **The choice travels as words.** What the render is told is a phrase such as "the man on the
   left in the grey coat". The phrase is shown on the bench and can be edited.
3. **The prompt is a recipe with slots.** Each supported LoRA is a row in a table: the author's
   template, how its inputs are fed, its companion files, its sampler row. Another LoRA is another
   row.
4. **Swap reuses the guide pass's machinery, not its block.** The clip is pinned at frame 0 as an
   aligned guide and the picture is `<Picture 1>`, which is what `guidepass.py` already does. It
   is not a `guide_lora` block on a piece, because the source is any file and there may be no
   piece.
5. **The whole picture is generated again.** The background and other people can change a little.
   The bench says so once, in the docs and in a tooltip, not in a warning.
6. **The source's sound is kept.** What H3 makes beside the picture is thrown away, as in the
   guide pass.
7. **Nothing is downloaded or shipped by us.** The LoRA has its own licence (§9). The bench says
   which file is missing, where it goes and links to its page.
8. **The bench is the room the others are**: `styles/bench.js`, the `mmc-bn-` classes, the
   existing theme tokens, `mountTrim`, `openPicker`.

## 3. Measure first (phase 0)

Do this before any interface. Use a script or a hand-built graph on the lab, and write the
results into this section.

| Question | Why it matters |
|---|---|
| Does the existing `MiniMaxH3GuideModel` + `MiniMaxH3GuidePass` pair, given the swap LoRA, its DMD distill and the author's prompt, match the author's native workflow? | If it does, §5 needs one new node. |
| Which sampler, scheduler and shifts? | The model card gives 8 steps but not the rest. Read them out of the v1.1 native workflow JSON. Do not assume `guidelora.ROW` is right. |
| Where the clip has two people, which wording reliably picks one? | The card says to state which subject to replace, and also to leave the template alone. Try replacing only the template's noun phrase for the main subject. Test left and right, front and back, and two people dressed alike. |
| Which quick test predicts the full run? | See below. |
| Peak VRAM and time for 124 frames at 768 short edge on a 24 GB card | For the docs. No number goes in the interface before it is measured. |

**The quick test.** The mockup tests 39 frames. That is far below `RULES.trained_min_frames`
(124), so it may look worse than the full run, or different. Compare on three clips:

- A: 39 frames at full size.
- B: the first 124 frames, or all of them if fewer, at 384 short edge.

Build whichever one better predicts the full run. **B is the default if the result is unclear.**
Neither is a preview of the exact final picture: a different size or length is different noise.
The bench must not promise otherwise.

## 4. What the person does

1. Opens **Swap** from the dashboard, or from a finished render.
2. Drops in a clip or picks one. If it comes from a render, it is already there.
3. Clicks the person. An outline appears, then the phrase.
4. Picks somebody from the cast, or drops a picture.
5. Presses **Test**, and compares with the seam.
6. Presses **Swap the whole clip**.
7. Sends the file on, or leaves it on the shelf.

Steps 3 and 4 work in either order. With one person in the clip, step 3 can be skipped: with no
phrase, the template goes in as the author wrote it and the main subject is replaced.

### 4.1 The rail

- **The clip**: name, size, length, frames. A line when the clip will be resampled or cut
  (§5.2).
- **Replace**: empty, "Click a person in the clip." Then the phrase in an editable text field and
  **Change**, which clears it and brings back the click.
- **With**: the cast as chips, with their portraits, and **+** for a picture. Members without a
  picture are listed, disabled, and say why.
- **What the model is told**: the member's looks as chips, each with ×, an adder, and
  **Write again**. Same behaviour as the chips in Restyle (`presetlib.js`,
  `renderRestyleInspector`).
- **Goes to**: `output/continuity/swapped/`.

The LoRA's strength and the seed sit behind a fold. The recipe is a choice only when more than one
is installed.

### 4.2 The glass

- Before a result: the clip, playable, and clickable when paused. Pressing the picture while it
  plays pauses it; the next press picks.
- A second click adds a point. Alt-click marks "not this". Same meaning as the sheet editor's
  points.
- After a result: the bench's seam, footage left, swapped right, both playing in step.
- Changing the clip, the person, the phrase, a chip or the member marks the result as out of
  date. It stays on the glass, with the `held` look.

### 4.3 The foot

- **Test**, amber, until there is a current test. Then **Swap the whole clip** is amber and
  **Test again** is the second button.
- Swapping without a test stays possible through a quiet link: "Skip the test".
- After the full run: the file's name, and the doors from `upscaleTargets()`, plus **Put it on the
  timeline** where the node has one (`S.clipSegment`, as in `reel.js addClip`) and **Upscale**,
  which opens that bench on the file.

## 5. The render

### 5.1 The graph

Built on the server and queued with `jobs.enqueue`, the way `routes/render.py` queues a script's
render. Not a `jobs.submit` job: this needs the checkpoint, the text encoder and the VAE through
ComfyUI's own loaders.

```
loaders (Ref2VA, clip, vae)
  -> MiniMaxH3GuideModel   [distill, swap LoRA]   (core loader, as today)
  -> the family's patches  (render.patched: shift, accelerators, preview)
ContinuitySwapSource (new) -> reel with one pass
  -> MiniMaxH3GuidePass    [prompt, picture, the recipe's row]
  -> MiniMaxH3Save         [continuity/swapped/<stem>_<member>]
```

Weights come from this machine's remembered picks for H3, as in the chat room
(`routes/chat._build`). Take that lookup from where it is; do not write a second one.

Keep the LoRAs on core's loader. `MiniMaxH3GuideModel` explains why: on int8 checkpoints the
vendored stack made a guide LoRA visibly weaker.

Raylight is refused with the sentence `emit_finish` already uses.

### 5.2 `ContinuitySwapSource`

A dev-only node, in a new `creator/families/h3/swappass.py`. It turns a file into
`[{"pass": spec}]` so the guide pass can read it.

- Reads the trimmed span at 24 fps, upright, with its sound. Reuse `media.load_video`.
- Fits the canvas: the source's aspect, on the /32 grid, within H3's rules. Use the functions in
  `creator/canvas.py`. Crop the few pixels the grid costs, centred. Never stretch.
- Writes through `spill.write`, so the sound rides along in the spec and `spill.rewrite` keeps it.
- Length: `guidelora.padded_frames` already pads up to 17n + 5 and trims back. Nothing to add.
- Fingerprint on the file's stamp, the trim and the canvas.

Limits, said before queueing:

- Over `RULES.trained_max_frames` (362, about 15 s): the trim bar's window stops there.
- Under `RULES.trained_min_frames` (124): allowed, with one line saying H3 was trained on longer
  clips.

### 5.3 The recipe

`creator/families/h3/swap.py`, pure, no torch, in the manner of `guidelora.py`.

```python
RECIPES = [{
    "key": "bfs_v1_1",
    "label": "Character Swap v1.1",
    "match": r"character_swap_v1\.1.*ref2va",
    "source": "Alissonerdx/Minimax-H3-ComfyUI",
    "distill": r"dmd.*ref2va.*8step.*turbo",
    "strength": 1.0,
    "row": {...},            # from phase 0
    "template": "...",       # the author's, copied exactly from the model card
    "who": "...",            # the template's own noun phrase for the main subject
}]
```

- Copy the template from `docs/character-swap.md` in the author's repository **byte for byte**,
  double spaces included. The author asks for it to be used as written. A test pins its hash.
- `{details}` is the only slot. It takes a comma-separated description from head to foot. It
  starts with the gender, with no article before it and no full stop after it.
- With a phrase, `who` is replaced by it, once, by whatever wording phase 0 settled on. Without
  one, the template is untouched.
- `compose(recipe, details, who="")` returns the prompt. Strip line breaks, `<`, `>` and `{}` from
  both values: they are typed by a person or written by a model.

Akatz Labs' V1.5 is the obvious second row. It takes the source as `<Video 1>` rather than as a
guide, so it needs a second way of feeding the clip. Leave room for that in the table (`"feeds":
"guide"`), and do not build it now.

### 5.4 A bug this would trigger

`guidelora.DISTILL_MATCH` is `ref2v.*turbo`, and `pick_distill` takes the first hit. The swap's
own distill, `minimax_h3_dmd_ref2va_8step_turbo_pruned`, matches too, and sorts before
`minimax_h3_ref2v_turbo_4step`. So installing the swap's files would silently change which
distill Sharpen and Restyle run on.

Fix it first: `pick_distill` prefers the 4-step file by name and falls back to today's pattern.
Add a test with both files installed. Swap picks its own distill by the recipe's pattern, falls
back to `pick_distill`, and says so on the bench when it does.

## 6. Choosing the person

Two requests, because the outline should not wait for a language model.

**`POST /continuity/swap/pick`**: `{filename, at, points}`. The frame at `at`, then
`plate._segment_model` and `cutout.matte_points`. Answers with the mask as a PNG, which the bench
draws as an amber outline. A job on the queue (`jobs.submit`), like `/plate/panel`. An empty mask
answers "Nothing there to pick. Click on the person."

**`POST /continuity/swap/who`**: the same body plus the refiner's backend and model. The vision
model gets two pictures: the whole frame with the outline drawn on it, and the person cropped with
some room around. It answers one phrase, by schema.

Rules for the phrase, in `creator/prompts/swap/who.txt`:

- Starts with "the". At most 12 words. No name, no guess at who it is.
- Says what sets this person apart **from the others in the frame**.
- Where somebody else is dressed alike, says where they are: left, right, front, back.
- Describes what stays true through the clip. Clothing before pose.

Follow `castdescribe.py` for the shape (pure module, prompt file, `describe(ask, pictures)`) and
`routes/cast.py` for the two backends. Extract what they share instead of copying it.

When something is missing, the bench still works:

- No SAM3 checkpoint: no click. The field says "Say who to replace" and takes typing.
- No vision model: the outline appears and the phrase is typed.

## 7. The replacement

- **The picture** is the member's first picture. A cast member with several shows them small, and
  another can be chosen. It goes in as `<Picture 1>` through the guide pass's `_reference`.
- **The words** are the member's feature rows. They are already "how somebody looks, one thing to
  a row", and `subjects.appearance` already reads them.
- A member with a picture but no rows: run the cast card's Refine
  (`/continuity/cast/describe`) and show the result as chips. Offer **Keep these with @name**;
  do not write to the member without being asked.
- Striking a chip on the bench changes this swap, not the member.
- A dropped picture has no member. Its words are written the same way and live only on the bench.
- The gender leads. If no row gives it, ask the describer for it in the schema. Never infer it
  from the name. If it stays unknown, use "person".

## 8. Where it shows up

**Dashboard.** One card in Tools, after Upscale: `t("Swap")`, "Put one of your cast in someone
else's place — same clip, same moves". Only where H3 is offered.

**The card's drawing.** A new kind, `swap`, in `navigate.js`: a black frame with three figures
walking in step, the middle one amber. Use `WALK[0]` and `limbs()`, at x = 49, 80 and 111, y = 18,
in a frame at (24, 12) of 112 × 66. At rest the amber figure stands in place. Under the pointer a
grey figure drops out through the floor and the amber one drops in from above, clipped to the
frame. No motion under `prefers-reduced-motion`. Add `"swap"` to `DRAWN`.

**Finished renders.** `Stage` gets `onSwap` beside `onRestyle`, wired in `editor.js` and
`timeline.js`, for clips on any family. It opens the bench with the saved file as `source`. A new
icon in `dom.js`: two people with an arrow between them, in the set's stroke.

**The shelf.** `outputs.SWAPPED = "continuity/swapped"`.

## 9. Files and licences

| File | Goes in | Needed for |
|---|---|---|
| `minimax_h3_character_swap_v1.1_ref2va_fro.safetensors` | `models/loras` | everything |
| `minimax_h3_dmd_ref2va_8step_turbo_pruned` | `models/loras` | everything; other H3 distills are a fallback |
| H3 Ref2VA, text encoder, video VAE | as today | everything |
| A SAM3 checkpoint | `models/checkpoints` | clicking |
| A vision model for the refiner | as today | the phrase and the words |

The swap LoRA has its own licence, the *BFS Character Swap License*. As its page describes it:
commercial films are allowed, larger companies must credit it, and offering it through a hosted
service is not allowed. Read the full text before release. For us it means: link to it, never
bundle or download it, and leave Swap out of any hosted Continuity.

`docs/tools.md` says in one sentence that swapping a real person needs their consent, which the
LoRA's page asks for as well.

## 10. Where the mockup is wrong

- The phrase is plain text there. It is an editable field.
- Test is "1.6 s" with a window on the strip. Phase 0 decides (§3).
- The clip's outline is a drawing. The real one comes from the mask's edge.
- There is no fold for strength and seed, no "Skip the test", and no missing-file state.
- The amber edge on the dashboard card is only there to point at it.

## 11. Build order

0. **Measure** (§3), and fix `pick_distill` (§5.4).
   *Done when* §3 has answers and the author's result is matched on one clip.
1. **The render.** `swap.py`, `swappass.py`, `POST /continuity/swap/run`.
   *Done when* a request with a file, a picture, words and a phrase puts a swapped clip with its
   original sound on the shelf, and Cancel stops it.
2. **The bench**, with typed words and a typed phrase. The card, the seam, the test, the doors.
   *Done when* a swap can be made without touching the graph. **From here it is useful.**
3. **The click.** `/swap/pick`, `/swap/who`, the outline.
   *Done when* clicking either of two people replaces that one, on five clips.
4. **The cast.** Rows as chips, describing a picture, keeping words with a member.
5. **Swap on finished renders**, on both nodes.
6. **Words.** `docs/tools.md`, `docs/models.md` with measured memory, the changelog, the locales.

## 12. Tests

- `test_swap.py`: the template's hash; `compose` with and without a phrase; braces, tags and line
  breaks in the values; the recipe and distill matching, with both distills installed.
- `test_swap_graph.py`: the graph's nodes and order, the LoRA order, the recipe's own row, one
  golden.
- `test_swap_route.py`: missing file, missing LoRA, a member with no picture, a span over 362
  frames, a remote and a local describer, an empty mask.
- `ContinuitySwapSource`: odd sizes, a rotated phone clip, 30 fps, no sound, a trim.
- Browser: the states in §4.3, a result going out of date, no SAM3, no vision model.
- The existing guide-pass goldens do not change.

## 13. Not known yet

- How far the background and other people drift. If it is visible in normal use, putting the
  original back around the person is a later option, and it brings the tracking with it.
- Whether a phrase is enough when two people are dressed alike. Fallback: the same author's LoRA
  that swaps people by colour markers.
- Whether a character sheet works better than a single picture as `<Picture 1>`.
- Whether the author's optional second pass at 1280 × 704 is worth offering.

## 14. Sources

- The LoRA, its guide and its workflows: https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI,
  `docs/character-swap.md`. Read through a summary for this spec, so check file names and wording
  against the page itself.
- The alternative: https://huggingface.co/akatz-ai/MiniMax-H3-Character-Swap-LoRA
- In this repository: `creator/families/h3/guidelora.py`, `guidepass.py`, `render.py`
  (`emit_finish`), `creator/cutout.py`, `creator/plate.py`, `creator/castdescribe.py`,
  `creator/routes/cast.py`, `creator/routes/render.py`, `web/creator/upscale.js`,
  `web/creator/restyle.js`, `web/creator/navigate.js`.
