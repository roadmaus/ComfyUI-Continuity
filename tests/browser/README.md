# Isolated browser regression checks

These scripts read this checkout's production JavaScript methods and CSS and run
them in a fresh, headless Playwright browser context. They are optional developer
checks: **ComfyUI does not gain a Playwright/runtime dependency**.

## Run

Use a recent Node.js version. If `playwright` is already resolvable, install its
Chromium browser with `npx playwright install chromium`, then run the scripts
below from the repository root. Script paths are resolved relative to the script,
not the current working directory.

Alternatively, this PowerShell example keeps all test dependencies outside the
checkout, in a new temporary directory:

```powershell
$browserTestDeps = Join-Path ([IO.Path]::GetTempPath()) ('continuity-browser-tests-' + [guid]::NewGuid().ToString('N'))
npm install --prefix $browserTestDeps --no-package-lock --no-save playwright
$env:PLAYWRIGHT_MODULE = Join-Path $browserTestDeps 'node_modules/playwright'
node (Join-Path $env:PLAYWRIGHT_MODULE 'cli.js') install chromium

node tests/browser/test-style-scroll.cjs
node tests/browser/test-reference-preview.cjs
node tests/browser/test-timeline-reel.cjs
node tests/browser/test-blockout-bench.cjs
node tests/browser/test-stagehand-tools.cjs
node tests/browser/test-talk.cjs
node tests/browser/test-stagehand-window.cjs
node tests/browser/test-library-pills.cjs
node tests/browser/test-library-window.cjs
node tests/browser/test-dataset-bench.cjs
node tests/browser/test-dataset-captions.cjs
node tests/browser/test-dataset-stagehand.cjs
node tests/browser/test-dataset-board.cjs
node tests/browser/test-dataset-heard.cjs
node tests/browser/test-dataset-masks.cjs
node tests/browser/test-dataset-parts.cjs
node tests/browser/test-dataset-sift.cjs
node tests/browser/test-swap-bench.cjs
```

On other operating systems, the same scripts work with the equivalent environment
variables. `PLAYWRIGHT_MODULE` is optional and can name any installed Playwright
module directory. `BROWSER_EXECUTABLE_PATH` optionally selects an existing
Chromium-based browser executable instead of Playwright's bundled Chromium.

The style-strip suite normally runs 12 checks against the current checkout. Set
`CONTINUITY_BASELINE_DIR` to an older, unmodified checkout to add three comparisons
that reproduce the previous vertical-wheel behavior. No baseline copy is bundled.

Every suite exits nonzero on failure and prints its results to stdout. Network
requests are blocked and counted; successful runs require zero requests. The
scripts do not launch ComfyUI, touch a user browser profile, or modify project data.

## Coverage and limits

- **Library pills:** the real prompt box, menu and CSS with the shipped library
  behind a stubbed route that answers, refuses or never answers. Inserting,
  opening, dragging, swapping, copying and deleting a pill. Set `SHOTS` to a
  folder to keep screenshots.
- **Preset window:** its other tabs, over a small index kept in the page. The
  sidebar, the shape of the cards, filing a preset, reopening where it was left,
  the cast and its saved references, and a narrow window.
- **Library window:** the real preset window on its Library tab, over a small
  library kept in the page. The categories and their counts, picking a card,
  putting it on and taking it off, the tags, reopening where it was left,
  personas, picking a look for a restyle, an entry's page (saving, a refusal, tags, deleting, duplicating, a draft), the
  atlas's cards, the window opened with no node behind it, the other tabs, and
  narrow windows. Set `SHOTS` to a folder to keep screenshots.
- **Dataset bench:** the real bench over the real store (`creator/dataset.py` in a
  `python3` process on a temporary folder). Making a set, dropping and picking
  files, naming people, typing captions with chips in them, undo and redo, fifty
  files over a reload, two tabs on one set, a save that fails, and closing with a
  change still unsaved. Set `SHOTS` to a folder to keep screenshots.
- **Swap bench:** the real bench over scripted answers and a clip recorded in the
  page. Clicking somebody, the cast's words and pictures, the test, the seam, a
  result going out of date, the whole clip and its doors, Stop, and what is said
  when SAM 3, a model or a LoRA is missing. Set `SHOTS` to a folder to keep
  screenshots.
- **Dataset captions:** the same bench and store with a scripted model behind the
  real caption writer and checks. Ten files captioned for three models in one
  press, stale captions, typing during a run, stopping and going on, stills, and
  shorter captions.
- **Dataset Stagehand:** Stagehand's window and tools on the same bench, with
  its replies scripted. A rule and the captions it makes stale as one step back,
  keeping and putting back, typing while it writes, a refused group, Stop, and
  the conversation coming back with the set. 
- **Dataset board:** dragging files into frames, a note on a marked part of a
  picture, Send and its answer, the grid's keys, and 300 files under a moving
  window, with the time per frame printed. All four share `dataset-pages.cjs`.
- **Style strip:** actual category methods, DOM helpers, atlas categories and CSS;
  wheel directions/units/modifiers, scroll limits, keyboard navigation, focus,
  filtering, listener stability, RTL and grid-scroll isolation. Catalogue loading
  and card rendering are local fixtures.
- **Reference preview:** actual viewer module, relevant DOM helpers, editor
  reference-chip callbacks and CSS. The browser records a tiny local WebM to check
  playback, unloading, navigation, fullscreen/Escape, focus, narrow layouts and
  read-only state. API URL resolution and model-state helpers are adapters; this
  does not establish support for every user video codec.
- **Timeline reel:** the real `timeline.js`, `state.js` and CSS loaded as ES
  modules, with ComfyUI's `api`/`app` stubbed and the family catalog dumped by
  `tests/layout.py` (so this one needs `python3`). Checks cover the one-surface
  layout, the piece inspector, kept takes and what an edit or a reshoot
  releases, Shoot, Enter/Backspace in the script, cutting and blocked joins,
  the cast and reference inspectors, and dragging a shot's length. Thumbnail
  and take requests are answered empty by the stub and counted as `media`.

- **Blockout bench:** the real `staging.js`, `reel.js`, `blockout.js`,
  `state.js` and CSS, with the same stubs as the reel's, on a piece of two sets
  and three shots. Checks cover the three columns, the header, the glass's
  Stage and Guide, a shot's guide on its card, scrubbing, the staging rows,
  Shoot deriving and attaching a guide (the frame and write routes are answered
  locally), starting a set, the handles and what each edit releases, the lens,
  the adds, joins and lining them up, Enter, the one-shot mode and its doors,
  reading an old saved scene, Copy and the sweep on close; and, handled by
  hand, the plan and the monitor, the badge, the sheet of stops (retiming a
  stop, adding one, stepping between them), Draw path, what the model is given
  with whose words it sends, and the labelled pass. Stagehand's window is checked
  here too, with a model that is a script answered one exchange at a time: it
  opens and closes over the inspector, its header names the refiner's model on
  either backend and Change opens the refiner's settings, the composer is shut
  with no model selected, each call lands on the stage, in the script and on
  the strip before the next is asked, editing waits while it works and is free
  the moment it is done or stopped, a message is one step back, a picture
  attached goes out scaled with the message, and a bench closed and opened
  again finds the conversation still working. `SHOT=path.png` writes
  screenshots at 2×.

- **Stagehand's tools:** the real `stagehand.js` with the same stubs, and a
  model that is a script: each exchange is answered here with the next calls
  on a list. Every tool is called for an answer and for a refusal, and the
  piece that results is read back. Also covered: one picture for the changes
  of a reply, a shot's length against its own family (one family's longest
  shot is shortened in the catalog for this), the kept take in the scene's
  lines, what a message carries and sends, a change of model between messages,
  Stop under an exchange and between two calls, a server's failure, and the
  limit on exchanges. The server half has its own suite,
  `tests/test_stagehand.py`; `tools/stagehand_bench.py --fake` runs the two
  together.

- **What the conversations share:** the real `talk.js` alone. Reading a failure
  for its kind, asking again up to three times and saying so, a Stop ending
  the wait between attempts, the transcript keeping rows, the caret and the
  newest line, and a failure's line with the doors it was given. How Stagehand
  uses it is in the two suites above (a failure asked again, **Try again**
  going on without the message being said twice); how the chat room does is in
  `tests/test_chat_lifecycle.py`.

These are isolated browser regression tests, **not end-to-end ComfyUI tests or
GPU/rendering validation**. Source extraction is intentionally explicit: if a
production method's structure changes, update the corresponding fixture rather
than silently testing a stale copy.
