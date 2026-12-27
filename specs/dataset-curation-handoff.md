# Dataset curation: handoff

Written 2026-12-26. Branch `dataset-lora-isolation`, local only (no upstream). Read `CLAUDE.md` first, then
`specs/dataset-bench-spec.md` §4.1 (masks) and §4.2 (parts of a file, files left out). This file has the state of
the work and what is not in the spec.

## Goal

Turn the Dataset bench into a curation tool. The work was agreed as four steps after a mockup:

| Step | Contents | State |
|---|---|---|
| 1 | Masks from import to export, crop of a file already in the set | committed, `bed76aef` |
| 2 | Masks from words, split a sheet, cut a clip, shot changes, leave out, trim keys and H3 lengths | committed, `4b71f986`, one item open |
| 3 | Near duplicates, quality, automatic crops, only the named people | first two committed; the other two not started |
| 4 | Balance, versions of a set, reopening an export, Stagehand's tools for all of this | not started |

Open from step 2: a mask for the still that stands for a clip (Krea 2 and MOSS-Image train on it). `_file` in
`creator/dataset.py` keeps `mask` for pictures only, and so do the masking view and the export. The mask has to be
dropped or marked when the still moves to another moment.

## Not verified

None of this has run with real models. The development Mac has no SAM 3 or BiRefNet and cannot render.

- **Clicks, Main subject and Mask by words.** Tests use stand-ins for the models. To check on a machine with a SAM 3
  checkpoint in `models/checkpoints` and a BiRefNet in `models/background_removal`:
  1. Click a person, then try Main subject. Look at the outline and the time a click takes.
  2. Mask by words with "person" on a group photo. Everybody has to be masked. `cutout.matte_words` asks for
     `person:20`, because core's text path keeps one match otherwise.
  3. "person" with "glasses" under "But not".
- **Exports.** Both mask formats were matched to the trainers' source (Fizgig `7711a56`, ai-toolkit `0ac1c82`). No export
  with masks has been opened in either program.
- **The socket path of `dataset/words` and `dataset/shots`.** The browser checks answer these two directly.
- **Thresholds.** Shot changes (`creator/dataset_shots.py`) and panels (`panelsIn` in `web/creator/datasetsplit.js`) were
  tuned on generated clips and sheets only. Try real footage and real contact sheets before trusting them.
- **Look-alikes and faults.** Thresholds in `creator/dataset_sift.py` were set on generated pictures. Run **Sort out** on a real set:
  are photo bursts found, are soft but good photos flagged as blurred, are clips of one person in one place taken for the same?
- **Captions.** Since 2026-12-27 they are written the way Fizgig's captioner does it (`dataset-bench-spec.md` §6). No real
  captioning model has been run on it. Caption one set in both programs with the same model and compare.
- **Translations.** The ja, ko and zh texts of all steps were machine-written and not reviewed.

## Where things are

| File | What |
|---|---|
| `creator/dataset_masks.py` | mask store, checks, drawing, weekly sweep |
| `creator/dataset_shots.py` | shot changes |
| `creator/dataset.py` | `mask` and `out` per file, `training()` = the set without left-out files |
| `creator/plate.py`, `creator/cutout.py` | SAM 3 and BiRefNet: `matte_named`, `words_of`, `matte_words` |
| `creator/routes/dataset.py` | doors `mask`, `matte`, `words`, `shots` |
| `web/creator/datasetedit.js` | masking view, and `framing()`, which mirrors `creator/crop.py` |
| `web/creator/datasetsplit.js` | split and cut windows, `trainedOf()`, which mirrors `dataset_export.legal` |
| `web/creator/datasetwords.js` | Mask by words, a run like those in `datasetrun.js` |
| `creator/dataset_sift.py`, `web/creator/datasetsift.js` | look-alikes, faults, the order of the list (spec §4.3) |
| `web/creator/datasetdoc.js` | document changes: `setMask`, `addCrop`, `splitFile`, `leaveOut`, `alikeGroups`, `tellApart` |
| `web/creator/trim.js` | keys and the `trains` option. Shared by every trim window, not only the bench |

## Rules to keep

- The browser is the only writer of the document. Jobs return names or numbers, and the browser puts them in as one step of
  the set's undo. Work in batches joins its steps by a run id (`history.step(..., { join: true })`).
- Source files are never changed. A crop, a trim or a mask is stored beside them.
- Anything that reads the set for captions, checks, examples or export has to skip `out` files: `dataset.training` on the
  server, `canCaption` and `leftOut` in the browser.
- GPU work goes through `jobs.py`. Work on the processor that takes long answers with `jobs.answer_later`.
- Every new English sentence goes into `web/creator/locales/ja.js`, `ko.js` and `zh.js`.

## Tests

- `~/Documents/ComfyUI/.venv/bin/python3 -m pytest`. Last full run on step 2: all passed, about 45 s of the 60 s budget.
  After that only the class of the Leave out button changed, and the dataset, css, js and locale suites passed again.
- Suites for this work: `test_dataset_masks.py`, `test_dataset_parts.py`, and additions in `test_dataset.py`,
  `test_dataset_mirror.py`, `test_dataset_write.py`, `test_dataset_export_panel.py`.
- Browser checks: `tests/browser/test-dataset-*.cjs`, eight scripts, all passing. They need Playwright outside the repo and
  `PLAYWRIGHT_MODULE` set, see `tests/browser/README.md`. `BROWSER_EXECUTABLE_PATH` picks a browser that is already
  installed, and `SHOTS=<folder>` saves screenshots. They can run side by side.

## Step 3

The four items were agreed. How to build them was only sketched, so treat this as a proposal.

1. **Near duplicates.** Built, spec §4.3.
2. **Quality.** Built, spec §4.3.
3. **Automatic crops.** Suggestions for face, upper body, whole person, and borders to trim, each accepted or skipped. Border
   trimming needs no model.
4. **Only the named people.** Mask everybody in a picture who is not named in it. SAM 3 finds people but does not know who
   they are, so begin with a click on the right person.

Trimming borders (in 3) can be built and tested here. The rest of 3 and all of 4 depend on the SAM 3 checks above.
