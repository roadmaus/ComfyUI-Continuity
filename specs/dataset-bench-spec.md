# Continuity: the Dataset bench

Status: everything in §15 is built. Phases 2 to 6 still need their
checks by hand (§14); phase 6 is not done until its ten clips have been compared by ear. Written 2026-12-24 on
`claude/fervent-einstein-xlf5nr`, on `main` at `2f10267`.
Mockup: https://claude.ai/artifact/JbdvDZMVBtseEwPKQ34S7A (private to its owner; this
spec stands without it. Where the two differ, this file wins).

A bench for making training sets. The person picks pictures and clips, Stagehand looks at
them and writes every caption, and the two of them tune the captions by talking, by leaving
notes on a board, or by typing. The result is a folder that Fizgig or ai-toolkit trains on,
for a LoRA or a full fine-tune.

Read §2 (decisions), then §15 (build order). The sections between are the reference for each
phase.

---

## 1. Scope

In:

- Sets of pictures, clips and, for H3, voice recordings.
- Three models: **MiniMax H3**, **Krea 2**, **MOSS-Image**.
- Two trainers: **Fizgig**, **ai-toolkit**.
- What a set can teach: people (one or several), a style, an action, or everything (a full
  fine-tune).

Out:

- Training. The bench writes a folder and says what to do with it. It starts nothing.
- Other model families. A model is a table row plus a caption card (§8), so more can follow.
- Scraping, downloading or upscaling source material. (Finding near duplicates was out too, until 2026-12-26: §4.3.)
- Changing the source files. Exports are copies.

## 2. Decisions

1. **One look per file, then text.** The model sees each file once and what it saw is stored
   as facts. Captions are written from the facts. Changing a rule or a trigger word never
   needs another look.
2. **One request per file.** A set is never captioned in one long conversation: files bleed
   into each other and the context fills with pictures. The chat steers; it does not carry
   the set.
3. **Each model has its own caption for each file.** They want different things (§8). All of
   them are written from the same facts.
4. **Krea 2 and MOSS-Image train on pictures only.** Each clip is represented there by one
   still, and that caption describes only the still. Stagehand picks the still; the person
   can pick another.
5. **Always name what is visible, even when it is the same in every file.** Hair, a coat, a
   recurring room: said each time. Fizgig's author found this works better on models that
   read captions with a language model, which all three do. The older rule ("leave out what
   should belong to the trigger") is not used, with one exception: a **style** set never
   names the look, because the trigger stands for it.
6. **Sound is heard by a small audio model**, MOSS-Audio 4B, run inside ComfyUI (§7): words,
   voice, sounds and music. A speech-only model is a fallback for the words.
7. **Notes are for Stagehand.** They are never exported.
8. **The board, the grid and the list are three views of one set.** Same selection, same
   captions, same undo.
9. **Existing parts are reused**: `openPicker`, `openTrim`, `openLoupe`, the bench frame, the
   refiner's model choice, the Stagehand window.
10. **No quiet fallbacks.** A file that could not be read, a clip that was shown as frames, a
    missing listener: each is said in a sentence, on the file it concerns.

## 3. Facts about the trainers and models

What the design depends on. "Checked" means read in the trainer's source or docs
(Fizgig at `3585e84`, its LoRA Isolation at `7711a564`, ai-toolkit at `6eb28f0`).

| | H3 | Krea 2 | MOSS-Image |
|---|---|---|---|
| Trains on | clips, pictures, voices, mixed in one folder | pictures | pictures |
| Train on this file | MiniMax H3 | Krea 2 **Raw** (use the LoRA on Turbo) | MOSS-Image **Base** (use it on SFT) |
| ai-toolkit `arch` | `minimax_h3` | `krea2` | `moss_image` |
| ai-toolkit `name_or_path` | leave out, see below | `krea/Krea-2-Raw` | `OpenMOSS-Team/MOSS-Image-Base` |

ai-toolkit's registry defaults are the *Turbo* and *SFT* files, so `name_or_path` has to be
written for Krea 2 and MOSS. For H3, tell the person to keep the trainer's own default.

**H3 clips** (checked). Fizgig refuses a clip that is off spec and never converts one:
`.mp4`, exactly 24 fps, 5, 22, 39, 56, 73, 90, 107 or 124 frames (17n+5, at most 124, which is
5.17 s), width and height multiples of 32, sound at any rate or no sound track. A name ending in
`_mute` trains without its sound. ai-toolkit trims to 17n+5 by itself. Cost is pixels times
frames: Fizgig's default is 0.25 megapixels.

**H3 voices** (checked). `.wav`, `.mp3`, `.flac` or `.m4a`, lasting exactly 0.917, 1.625, 2.333,
3.042, 3.750, 4.458 or 5.167 s (±25 ms). Those are 22 to 124 frames at 24 fps. Digital silence
is refused.

**A file without a `.txt` silently does not train** in Fizgig (checked).

**Several people** (checked, Fizgig `docs/MULTI_PERSON.md`):

- One folder and one trigger word per person. Fizgig's *LoRA Isolation* takes up to four.
- A caption starts `zwxem, a woman`. Fizgig trains that as `zwxemwoman`; the file on disk
  does not change. The finished LoRA is prompted with the joined word. This is Isolation only:
  without it nothing is joined, and the LoRA is prompted with the plain trigger.
- What is joined is the last word of the class (`a young woman` gives `zwxemwoman`). Fizgig finds the
  class in the captions only if it is one of its own words (`dataset.CLASS_WORDS`); any other is refused,
  or misread as the next such word in the caption, until it is typed on the Subjects card.
- Isolation needs two people or more, and is greyed out for one. Every folder needs one trigger, so files
  with nobody named have no place in it.
- Each person gets 16 side-by-side pictures from their own photos, `FaceCrop_` files first, then photos
  with a face. Fewer photos are used more than once. In a photo it centres on the largest face, which in one of
  two people can be the other one's. The bench crops faces out (a file with `face`), and exports them as `FaceCrop_…`.
- A picture with two of the people goes in either one's folder, with both triggers. A trigger
  never appears in a caption when that person is not in the picture. **Fizgig joins only the trigger of the
  person the folder is of** (`launch.dataset_toml`, `_fuse`), so the other one would train as a bare trigger.
  The export writes that one joined already: `zwxem, a woman and gweltman`.
- Everybody else is described plainly, without a trigger.
- Two people of the same class (two women) need about 1.6 times the epochs.
- On H3, Isolation trains **photos only**. Clips and voices are left out. *More than one
  subject* without Isolation keeps them.
- Isolation is measured on Krea 2. On H3 it learned nothing before Fizgig 9.7.6; since then its author has
  trained two women with it and kept them apart. No results are published for MOSS.

ai-toolkit has no joined words: one dataset entry per folder, triggers written literally.

**Trigger words** (checked for Krea 2's text encoder only): made up, a different first letter
for each, no shared beginning, ending in a consonant. Known good: `dlor`, `gwelt`, `jeskv`,
`knurv`, `vorlk`, `thrisk`, `zwxem`. Avoid real words, names and acronyms, and `qrxt` (starts
with "qr", makes QR codes). H3 has the same tokenizer as Krea 2. For MOSS, send the person to *Check a trigger word* on
Fizgig's Subjects card.

**Several captions per picture** (checked): Fizgig has a tick for it, one caption per line, one
picked at random each step. It works for still-picture training on Krea 2 and MOSS, not on H3.
Unticked, the lines are joined into one caption. Features that need one caption read line 1.
ai-toolkit has nothing equal for a folder of `.txt` files, so this option is Fizgig only.

**Fizgig also trains the sharpest face frame of each H3 clip as a photo**, with the clip's
caption (on by default). The bench does not export stills beside H3 clips.

## 4. The set, on disk

`<user>/continuity/datasets/<id>/`, found the way `routes/library.py` `library_root()` finds
the library. `<id>` is a slug that never changes; the name can.

```
set.json            the document below; written by the browser through the save route
facts/<file>.json   what was seen and heard; written by the server only
masks/<name>.png    the masks, see 4.1
measured.json       the numbers of each file as a picture, see 4.3; written by the server only
```

Two files because they have two writers. The browser holds the document and saves it, debounced;
the server writes facts as each look ends, so a closed tab never loses one.

```jsonc
{
  "v": 1,
  "id": "mara-and-teo",
  "rev": 41,                       // the save route answers 409 when this is not the one on disk
  "name": "Mara and Teo",
  "teaches": "people",             // people | style | action | everything
  "training": "lora",              // lora | full
  "trainer": "fizgig",             // fizgig | ai-toolkit
  "size": "0.25",                  // how large clips are exported: 0.25 | 0.5 (megapixels) | full
  "models": ["h3", "krea2", "moss"],  // which get captions; at least one
  "shown": "h3",                   // the model the views show
  "isolation": {"krea2": true, "moss": true, "h3": false},
  "lengths": {"krea2": "one", "moss": "one"},  // one | two (long, short) | three (long, medium, short)
  "subjects": [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman", "face": "f3"}],
  "frames": [{"id": "g1", "name": "Mara", "subjects": ["s1"], "x": 0, "y": 0, "w": 1190, "h": 900}],
  "rules": {"who": "Trigger, class, hair every time.", "cam": "…"},
  "files": [{
    "id": "f1",
    "file": "clips/000983.mp4",    // the picker's name for it, ` [output]` and all
    "kind": "video",               // image | video | audio
    "trim": {"start": 1.2, "end": 5.66},
    "crop": null,                  // as openPicker gives one
    "mute": false,
    "frame": "g1",                 // or null: on the board, outside every frame
    "x": 30, "y": 70, "w": 340,
    "still": {"at": 2.42, "by": "stagehand"},
    "heard": null,                 // the person's correction of facts.heard, whole
    "approved": false,             // a good example for the others
    "out": false,                  // left out: kept, but not captioned, checked or exported
    "mask": "0123456789abcdef01234567",  // pictures only, or null: the whole picture counts
    "captions": {
      "h3": {"parts": [["who", "{s1} with a short dark bob"], ["does", " strides …"]],
             "by": "stagehand",    // stagehand | hand
             "was": null,          // the parts before the last change, until Keep or Put back
             "from": "a1b2"},      // hash of what it was written from, see §6.4
      "moss": {"parts": [], "shorter": [[["who", "…"]], [["who", "…"]]], "by": "stagehand"}
    }
  }],
  "notes": [{"id": "n1", "x": 850, "y": -190, "text": "Not Mara. Keep her a stranger.",
             "on": {"file": "f1", "area": [0.02, 0.28, 0.24, 0.64]},  // or {"frame"}, or null: the set
             "state": "waiting",   // waiting | done
             "answer": ""}],
  "distinct": [["f1", "f2"]]         // look alike, and all wanted, see 4.3
}
```

- **A caption is a list of `[part, text]`.** Joined with nothing between, the texts are the
  caption. That is what "Read for: Clothes" highlights and what a rule for one part rewrites.
- **`shorter` holds the medium and short captions, each a list of parts like the long one**, so rules,
  *Read for*, `replace_words` and the checks reach them too. The long one is `parts`.
- **`{s1}` stands for a subject.** It renders as `word, a class` the first time in a caption
  (`zwxem, a woman`) and as the word alone after that, or as the word alone where the class is
  empty (a style). Changing a trigger word therefore changes every caption and rewrites none. In
  the editor it is a chip.
- Parts: `look, who, does, wears, where, cam, light, sound, words`. Unknown parts are refused.
- A file's `x` and `y` are measured from the corner of its frame, so dragging a frame changes only the frame.
  Outside every frame they are the board's own. Ids are random, never counted, so that a new file cannot take
  over the facts of a removed one.
- The same clip can be in a set twice with different trims. The id is the file's, not the path's.
- Names and sizes are clamped on save. Too many files, or a caption that is too long, is refused, never cut. A file it cannot
  read is moved to `set.json.bad`.
- Paths go through `media.resolve`, so nothing outside ComfyUI's folders can be named.

### 4.1 Masks

`creator/dataset_masks.py`, `web/creator/datasetedit.js`. Agreed 2026-12-26.

- A mask is an 8-bit grey PNG of the whole source picture, upright, before the crop. White counts fully, black as little as
  the trainer is told (0.1 in both exports). Transparent counts as black. A picture without a mask counts whole.
- The name is a hash of the content. A mask is never overwritten, so undo only puts a name back. Masks nothing names are
  deleted when the set is opened, a week after they were made.
- Pictures only. Fizgig (7711a56) ignores masks for clips and voices, ai-toolkit (0ac1c82) loads them only for pictures.
- Routes: `POST dataset/mask?id=&of=` keeps one and answers its name; `GET dataset/mask?id=&name=&as=paint|shade&crop=` draws
  one for the browser; `POST dataset/matte` is a job that answers what a click is on (SAM 3) or the main subject (BiRefNet) as
  a PNG in ComfyUI's temp folder. The browser combines it with the mask.
- Import: `<name>-masklabel.*` beside `<name>.*`, or the same name in a folder `masks` or `_masks` in place of the picture's
  own folder. A mask more than 2 % off its picture's shape is refused with a sentence, and the picture still comes in.
- Export, Fizgig: `<name>-masklabel.png` beside the picture. A source whose own name ends in `-masklabel` gets another ending.
- Export, ai-toolkit: `_masks/<folder>/<name>.png`, with `mask_path` and `mask_min_value` in the yaml. Once any picture has a
  mask, every other picture and still gets a white one: ai-toolkit gives a file without one no weight in a mixed batch.
- Checks: `mask_lost` stops the export. `mask_blank` warns where under 1 % is white inside the crop, which Fizgig ignores.

- By words: `POST dataset/words {id, files, words, but}` is a job (SAM 3 with its own text encoder) that answers
  `{masks: {file: name}, none, failed}`. Each word is asked for with a count of 20, because core keeps one match otherwise.
  The browser sends 10 pictures at a time, skips a file whose mask changed meanwhile, and joins all of it into one undo step.

### 4.2 Parts of a file, and files left out

`web/creator/datasetsplit.js`, `web/creator/datasetwords.js`, `creator/dataset_shots.py`.

- A panel is the same file with another `crop`, a piece the same file with another `trim`. No file is written. Parts take the
  people, the mask and `mute` of the whole one, and no caption. The whole one gets `out: true` unless it is to train too.
- Panels are found in the browser: bands of one colour across the sheet, else lines where 72 % of a row changes at once,
  then the same within each part. More than 7 such lines are taken for stripes.
- `POST dataset/shots {file, trim}` answers later with `{cuts, rate}`, on the processor. A cut is a step between two frames
  (64 × 36) of at least 16 levels and 3.5 times the median step around it, that the picture does not come back from within 4
  frames. It is given as the moment between the two frames. Fades are not found.
- `out` files are in no caption run, check, example or export (`dataset.training`), and stay in the list, dimmed.
- The trim and cut windows show what H3 trains on: 17n + 5 frames, at most 124.
- Not built yet: a mask for the still that stands for a clip.

### 4.3 Look-alikes and poor pictures

`creator/dataset_sift.py`, `web/creator/datasetsift.js`, `alikeGroups` in `web/creator/datasetdoc.js`. No model.

- `POST dataset/measure {id, files}` answers later with `{failed}`, on the processor. The browser sends 12 files at a time.
  Records go to `measured.json`, with the source's stamp, the trim and the crop they are about.
- `GET dataset/sift?id=` answers `{measured, pairs}`, only for records that are still about their file.
- A record: size, sharpness, the level 95 % of the picture is under, the share of white and the median of the rest, the grid of a
  JPEG, its quality, and a print (32 × 32 brightness, 4 × 4 colour). A clip has the median over 2 frames a second and 3 prints.
- Alike: correlation of the prints of at least 0.92 at the best of 25 small shifts, colour within 10 levels, shape within 1.25.
  Pictures are compared with pictures, clips with clips. Two parts of one source are never a pair; the same part twice is.
- Groups are made in the browser from files that still train. Each member is alike to the one that is proposed to stay: approved
  first, then the larger up to a megapixel, then the sharper. Kept files of a group go into `distinct`.
- Checks `small`, `soft`, `dark`, `burnt`, `blocky`. None stops the export, and none is raised for an approved file. Small is under
  half a megapixel for a picture, under half of `size` for a clip, and not asked of face crops or of clips at `full`.
- Sharpness is what a second blur takes from the edges of the sharpest quarter of the picture. `dataset_look.sharpness` depends on
  what is in the picture and only compares frames of one clip.
- Calibrated on generated pictures from one install and the 1001 pictures of the preset atlas, where one pair passes the
  comparison of prints. Not yet tried on photographs or on camera footage.

Next: crops found automatically and masking all but the named people; then balance, versions, reopening an export, and
Stagehand's tools for these.

## 5. Server modules and routes

New modules in `creator/`, each importable without ComfyUI where it can be (`tests/layout.py`):

| Module | What it is | Model for it |
|---|---|---|
| `dataset.py` | the document: load, save, clean, render a caption, keep facts | `library.py` |
| `dataset_checks.py` | the checks (§11) | |
| `dataset_sift.py` | look-alikes and poor pictures (§4.3) | |
| `dataset_look.py` | one file looked at; the still candidates | `stagehand_review.py`, `castdescribe.py` |
| `dataset_write.py` | one caption written for one model | `castdescribe.py` |
| `dataset_export.py` | the folder, the clips, the config text | `bench.py`, `mux.py` |
| `hear.py` | "what is heard in this file", whoever listens | `lift.py` (`needs`, `missing`) |
| `mossaudio.py` | the listener itself | `refine_local.py` |
| `whisper_check.py` | a second opinion on the words, from a Whisper already on disk | |
| `routes/dataset.py` | the doors | `routes/cast.py`, `routes/library.py` |

In `web/creator/`: `dataset.js` (the window), `datasetdoc.js` (the document and undo), `datasetlist.js`,
`datasetpanel.js` (the file panel), `datasetsetup.js` (the set panel), `datasetrun.js` (a run),
`datasetexport.js` (the export panel),
`datasetchecks.js` (the words for a check).

Prompts are files in `creator/prompts/dataset/`: `look.txt`, `listen.txt`, `write.txt`,
`models/h3.md`, `models/krea2.md`, `models/moss.md`, `teaches/people.md`, `style.md`, `action.md`,
`everything.md`.

Routes, all with `@same_origin` on writes, registered from `__init__.py` like the others:

| Route | Does | Answers |
|---|---|---|
| `GET /continuity/dataset/list` | every set: id, name, counts, a cover | now |
| `GET /continuity/dataset/set?id=` | the document, its facts, the files that are gone or changed, and the checks | now |
| `POST …/save` | the document, with its `rev`; one without an `id` is a new set. Answers the checks again | now; 409 on an old `rev` |
| `POST …/remove` | moves the set to `datasets/.removed/` | now |
| `POST …/look` | one file → facts | job or later |
| `POST …/hear` | one file → `facts.heard` | job |
| `POST …/whisper` | the words of one file as Whisper hears them; nothing is kept | job |
| `POST …/write` | one file, one model → parts | job or later |
| `POST …/stop` | closes the connection of a run's request to a server | now |
| `POST …/plan` | what an export for one model would write, for the set or one file: name, folder, size, frames, and what stands in the way | now |
| `POST …/export` | the folder; refused while a check is a stop | job |
| `GET …/listener` | whether the listener's files are there, where to get them, and which Whisper there is | now |

"Job or later" is `routes/cast.py`'s bargain: a model in ComfyUI is `jobs.submit`, a server's is
`jobs.answer_later`. The browser waits for either with `queue.run`. Listening is always a job, since
that model is always in ComfyUI. Export is a job for the progress bar and Cancel.

The model is the refiner's, as everywhere: the browser sends `refinerRequest()`. No new model
setting.

**The browser drives a run.** It asks for one file at a time, lands each answer, then asks for the
next. Stop is then simple, a render can slip in between two files, and "caption the rest" is the
same run again, passing over files that are done. While a run goes, everything stays editable; a
result for a caption the person changed meanwhile is dropped, and the file says "Kept yours".
With `eject` on, send it only with the last request of a run.

## 6. From a file to a caption

```
look ──► facts.seen ─┐
hear ──► facts.heard ┼─► write (per model) ─► parts ─► compare (per file) ─► checks
notes, rules, examples ┘
```

Listening goes over the whole set first, then the looks, then the writing, then the comparing. With both models in
ComfyUI that swaps weights twice instead of twice a file.

### 6.1 Look

What is shown is what Stagehand is shown today. `stagehand_review._shown` already does it for one
result: a video part where the server plays video (`stagehand.sees_video`), timed frames where it
does not, a picture otherwise. Move it somewhere both can import. Differences here:

- A clip is shown from the start of its trim for 5.17 s at most, the 124 frames H3 trains on. The still
  comes from the same stretch, unless the person picks another moment.
- Pictures go at a long edge of 1536, so text and small faces can be read. Apply the crop.
- After the clip come the **still candidates** (§6.3), numbered.
- In a people set, each subject's `face` picture comes with its name, so a person in a *Together*
  frame can be told apart. A file in one subject's frame says who to expect.
- Notes on the file go in. From phase 5, a note on an area also sends that area as a picture beside the words.

The reply follows a JSON schema (`response_format` on a server; asked for in words in ComfyUI and
read as `castdescribe.read` reads it):

```jsonc
{
  "people": [{"subject": "s1",      // or "" for anybody else
              "looks": "", "hair": "", "wears": "", "does": "",
              "where": "left, in front", "face": "full | profile | turned | hidden",
              "mouth_moves": [[0.4, 1.9]]}],
  "things": [""],                   // what matters that is not a person
  "happens": [{"at": 0.0, "what": ""}],   // clips: in order, one change each
  "cuts": [3.1],                    // clips: a cut inside the trim
  "place": "", "background": "",
  "text": [{"words": "", "on": "", "lettering": ""}],
  "camera": {"framing": "", "angle": "", "move": ""},
  "light": "", "look": "",          // look: medium, palette, finish
  "still": {"pick": 2, "shows": "what is seen in that one still"},
  "unsure": [""]
}
```

`look.txt` asks for what is visible, in plain words. No guesses at jobs, relations, feelings or
story: "a white coat over blue scrubs", not "a doctor". What it cannot tell goes in `unsure` and
flags the file.

Stored with the file's `media.stamp`, trim, crop, the model's name and whether it saw video or
frames. A changed file or trim makes the facts stale; the file says "Look again".

### 6.2 Hear

Only files with a sound track, not muted, and only when `h3` is among the set's models. See §7.
Then code, not the model, matches voices to people: a voice belongs to the person whose
`mouth_moves` overlaps it most. When no one or two people overlap about equally, the file is flagged
and Stagehand asks.

### 6.3 The still

1. Sample the trim at 4 frames a second at a small size. Score each by the variance of its
   Laplacian (numpy, no new dependency).
2. Cut the trim into six equal parts and keep the sharpest frame of each.
3. Show those six in the look request. The model picks the one that best shows the subject's face
   and what is going on, and describes that one still in `still.shows`.
4. If the pick scores below half of the clip's best frame, flag it as blurred.

*Pick another still* shows the six, plus a slider over the trim for any other moment. A new still
needs one more look at that picture only. `still.at` counts from the start of the source file, not of the trim.

The still's caption must not say what cannot be seen in it. "Strides past the windows, talking"
becomes "mid-stride beside the windows, mouth open".

### 6.4 Write

One text-only request per file and model. It is given, in this order: `write.txt`; the model's card
(§8); the card for what the set teaches (§9); the set's rules; the subjects; two or three approved
captions of the same model; this file's facts and what is heard (the person's correction where there
is one); its notes, its frame's and the set's; and, for a rewrite, the caption as it stands and what
was asked.

It answers `{"parts": [{"part": "who", "text": "…"}, …], "shorter": [[{"part": "who", "text": "…"}]]}`, the
shorter ones in the same form. Objects, because servers hold a schema of pairs badly; they are stored as pairs.
The prompt shows the shape of a reply without a worked example: a small model copies an example's clothes and
places into captions. A subject's name that comes back is turned into its token. Code then checks that every part is
known, that the tokens are subjects that are in the file, and that the text reads as one caption (no
doubled spaces or stops). A reply that fails is asked again once with the reason, then said on the
file.

`from` is a hash of what the caption says something about: the model and what the set teaches, the
rules, this file's facts and what is heard, its notes, and the ids of its subjects. Left out on purpose:
the previous caption, the subjects' names, trigger words and classes (they are filled in when the caption
is rendered, §4), and the approved examples (or marking one *Good example* would make the whole set
stale). When the hash no longer matches, the caption is **stale**: shown with a dot, and *Rewrite what
changed* does those files only. A caption written by hand is never rewritten by a run unless the person asks for that file by name.

For large sets (more than 30 files): write 20 varied ones first, stop, and ask the person to look
through them. Those they keep become the examples for the rest.

### 6.5 Compare

After the writing, one request per file holds its captions for all models against the file (`check.txt`), with a verdict
on each part. It compares captions and not facts, because a mistake can also be made in the writing. H3's caption is held
against the clip, a picture model's against the still. The result is kept on the caption as
`checked: {"wrong": {part: what is shown instead}}`; an empty `wrong` means it was compared and fits. A new caption
has no `checked`, and typing over one removes it.

- A run compares the captions of files it looked at, captions that were missing, and captions that were in doubt before
  they were rewritten. A rewrite after a changed rule opens no pictures; *Check the captions* offers those.
- Nothing is looked at or written again because of a doubt. It is marked for the person or Stagehand (§10.2), and
  *Look again* tells the model what was doubted.
- A comparison is no step to undo.

**Corrections** are kept on the caption as `fixed: {parts, trim, crop, still}`. The writer is told them after the facts,
and they carry over to the caption that replaces it while trim, crop and, for a picture model, the still are the same.
They are not part of `from`, so a correction makes nothing stale.

**No thinking** in look, still, head, settle, write and compare: `reasoning=False`, whatever the refiner is set to. It also
keeps the JSON schema, which is not sent when a model thinks. Requests run one at a time, since a local server often
handles only one.

## 7. The listener: MOSS-Audio 4B

`OpenMOSS-Team/MOSS-Audio-4B-Instruct`, Apache 2.0, 5.2B parameters: 10.4 GB at 16 bit
(the checkpoint's index; memory in use is not measured). It hears words, voices, sounds and music, with times. It is only given the
trim, which is seldom more than a few seconds.

**Behind an interface**, so it can be replaced: `hear.listen(filename, trim) -> heard`.

```jsonc
{"words": [{"start": 0.4, "end": 1.9, "text": "…", "language": "English", "sure": true}],
 "voices": [{"start": 0.4, "end": 1.9, "voice": "a woman, low and calm, close to the microphone"}],
 "sounds": [{"start": 0.0, "what": "heels on a hard floor"}],
 "music": "",                       // "" for none
 "by": "moss-audio-4b"}
```

**How to run it.** In-process, through ComfyUI's own parts, not `transformers`' model classes:

- The language half is a Qwen3-4B. ComfyUI has it with generation:
  `comfy/text_encoders/llama.py`, `Qwen3_4B` + `BaseGenerate`. Its `generate` already takes
  `deepstack_embeds` and `visual_pos_masks` and adds one tensor after each of the first layers,
  for Qwen3-VL. That is the same operation MOSS-Audio's DeepStack needs, with the mask marking audio
  tokens. **Check the config against the checkpoint first**: vocabulary size, rope theta, and the output
  layer. Core's 4B config uses the tied embeddings (`lm_head: False`); the sister model's code says
  untied. Read on ComfyUI's master on 2026-12-24; refuse with a sentence on a core too old to have it.
- To write: the audio encoder (log-mel with 128 bands at 16 kHz, three strided convolutions, 32
  Whisper layers with windowed attention, 12.5 tokens a second), the adapter, one small MLP for each
  DeepStack layer (8, 16, 24), and the prompt with a time marker every 2 s.
- **Reference**: ai-toolkit's `toolkit/audio/moss_music/` (MIT), about 1,000 lines for MOSS-Music, a
  sister model. Port from it with its licence notice, as the pack does for other vendored code. Do not
  assume the two checkpoints match key for key; read the released `config.json` and the makers' own
  repository (https://github.com/OpenMOSS/MOSS-Audio) first.
- Load, hold and free as `refine_local.py` does (`load`, `release`, `unload`), through
  `comfy.model_management`, so a render can evict it.
- Files in `models/audio_encoders/moss-audio-4b/`. Missing ones are listed with links, as
  `lift.missing` does. Nothing is downloaded by itself. Add the row to `docs/models.md`.

**Asking it.** Three short questions on one file: the words with times; the voice of each speaker;
the other sounds and the music. Small models answer one thing at a time better than a schema.
Code builds the JSON.

**Whether words are right.** Its makers' word-accuracy tests are mostly Chinese, and nobody on this
project has run it on English. So:

- `sure` is false when a second pass over the same span gives different words.
- *What is heard* in the file panel shows the words with "Are these the right words?".
- Where Whisper is installed in ComfyUI's Python, offer "Check with Whisper" for the words only.

**Without the files** `hear.available()` is false, clips are captioned without sound, and
the file panel has empty fields to type the words into. Everything else must work without it.

### 7.1 Settled while building it

- **The config, checked on 2026-12-24** at `3d06de33`: vocabulary 151,936, rope theta 1,000,000, an output layer of its own
  (`lm_head: True` in core's `Qwen3_4BConfig`). `test_mossaudio.py` holds that the model built here has exactly the
  checkpoint's 5,222,820,736 weights. It was ported from the makers' code, not from ai-toolkit's.
- **Not compared with the makers' code by running both.** The structure was read against theirs and tested at toy widths.
  With the weights it transcribes well (below); a run beside theirs has still not been made.
- **One file, `mossaudio.py`**, not a package: most of the model is core's.
- **Short questions without a form** (2026-12-25, first run with the weights). Asked to write a line for each sentence, the
  model put all of them on one line, made the times up and copied the instruction into its answers. Asked only for the start
  and end time it writes `[1.22]words[2.3]`. The words again without times are the "second pass" of `sure`.
- **Measured on one clean clip**, the first scene of *Tears of Steel*, 24 s, against its subtitles: every line there, one phrase
  of about 70 words wrong ("robotic lobster" for "robotic claws of death"), which the second pass did not catch.
- **A voice is asked about on its own stretch**, a man or a woman for each sentence, then a description for each run of them. Over
  the whole clip the model loses count. A child is not offered: women were then called children.
- **Music is looked for in pieces of 8 s**; over the whole clip a score that comes in late was missed.
- **Sounds have no times and are the weakest answer.** The bench says so under them.
- **Times are in seconds of the source file**, like a still's.
- **What was listened to is kept as `listened`** (stamp, trim, whether there was sound). After a new trim the old words are
  no longer used and the clip is listened to again.
- **A run listens to all its files, then looks, then writes**, and lets the listener go before the first look. A clip whose
  listening fails is captioned without its sound and flagged; a recording is not captioned.
- **A recording of one person is that person's voice.** With several, the bench asks.
- **"Check with Whisper"** (`whisper_check.py`) is offered where `faster-whisper` or `openai-whisper` is installed **and** a
  model of it is already in that package's own cache. These packages download a model when they are given its name, so they
  are only given a path. The largest model is taken, an English-only one last. It runs on the processor. Its words are shown
  beside the listener's and change nothing until the person presses *Use these words*. Not run with real weights yet.

## 8. What each model is told

The body of `creator/prompts/dataset/models/*.md`. These are about captions; the cards under
`prompts/stagehand/skills/` are about prompts. Reuse their wording where they agree.

**Order of parts**, the same in every caption of a set: who, does, wears, where (and who else), cam,
light, then sound (H3) or look (MOSS). An action set leads with `does`. A full fine-tune leads with
`look`.

### H3
- What happens, in the order it happens, one change at a time. Present tense, plain prose.
- The camera move as a sentence, and "static camera" when it does not move.
- Sound: who speaks, how the voice sounds, then the words in quotes. Then the sounds.
- For a picture: the same, without anything that moves or sounds.
- Exact words only. Never a summary of what was said.
- **Fizgig**: plain prose, words as `saying "…"`, which is what Fizgig's own tools append.
- **ai-toolkit**: the three fields, built by code from the parts and `heard`:

```
integrated_multimodal_description: [Shot 1] Live-action. zwxem, a woman with a short dark bob, strides …
She (S1) says in a low, calm voice: <d>[English] We land at six.</d>

overall_soundscape: Heels on a hard floor, office hum.

non_diegetic_music: N/A
```

  Later shots: `[Shot 2] At 00:03.500, the camera cuts to …`. A picture has one `[Shot 1]`, a static
  camera and `N/A` for both sound fields. The guide opens each caption with the kind of picture
  ("Live-action", "2D-animated"…): take it from `look`, and leave it out in a style set. Its camera words
  (push in, pan left, tracking shot, static shot…) go in `models/h3.md`. The whole guide is in ai-toolkit's
  `ui/src/helpers/captionOptions.ts`.

### Krea 2
- One full description of one picture, in plain sentences.
- Name a pose as a whole ("mid-stride"), never limb by limb.
- Text in the picture is quoted exactly.
- No quality tags.

### MOSS-Image
- Long and detailed: medium and look, layout, subject, materials, colours, light, text. Its encoder
  reads up to 4,096 tokens and it was trained on long, medium and short captions.
- Every word of text in the picture, quoted exactly, with what it is on and how it is lettered.
- Lengths: long is all of it, medium is who, does, wears, where; short is one line. Line 1 of the
  file is the length used most, which is long unless the person changes it.

### One file, three captions

A 4.5 s clip in a people set. `{s1}` is `zwxem, a woman`.

- **H3**: *{s1} with a short dark bob strides from left to right, talking into an earpiece and holding
  up a rolled paper, in a dark grey trouser suit, past tall office windows above a city at night;
  another woman, in a cream blouse, crosses behind her. Full-length side view, face in profile, the
  camera tracks with her. Warm light inside, blue dusk outside. She speaks in a low, calm voice, saying
  "We land at six." Heels on a hard floor.*
- **Krea 2**: *{s1} with a short dark bob, mid-stride with a rolled paper raised in one hand and an
  earpiece in her ear, in a dark grey trouser suit, beside tall office windows above a city at night.
  Another woman, in a cream blouse, stands behind her. Full-length side view, face in profile. Warm
  light inside, blue dusk outside.*
- **MOSS**: *{s1} with a short dark bob, mid-stride with a rolled paper raised in one hand and an
  earpiece in her ear. She wears a dark grey wool trouser suit with a single button closed over a
  white collar. Behind her, floor-to-ceiling windows with thin black frames show a city at night, its
  towers lit in yellow squares; another woman, in a cream silk blouse, stands at the left edge, partly
  cut off. Full-length side view at eye level, the figure in the centre, face in profile. Warm ceiling
  light on her shoulder, deep blue dusk outside the glass. A colour photograph with shallow focus and
  fine grain.*

## 9. What the set teaches

| | Trigger | Captions say | Captions leave out |
|---|---|---|---|
| **People** | one for each person, with a class | everything visible, hair and clothes every time | nothing |
| **Style** | one, no class | what is in the picture | how it is made: medium, palette, technique, "in the style of" |
| **Action** | one, no class | the action **in the same words every time**, then everybody and everything around it | nothing |
| **Everything** | none | everything, with the look | nothing |

- **Style on MOSS** needs the strictest check: its captions normally name the look.
- **Action** belongs on H3. A picture model learns only the pose. Say so when Krea 2 or MOSS is shown;
  do not forbid it. The person or Stagehand sets the one wording as the rule for `does`, and a check
  holds every caption to it.
- **Everything** is trained in full, but LoRA and full can be chosen for any of the four.

## 10. Stagehand on this bench

It is the same Stagehand: same window, same history, same personas and memory. What changes is the
document it works on and the tools it has.

### 10.1 The seam

`Talk` (`stagehandwindow.js`) and `Stagehand` (`stagehand.js`) assume a piece: they copy, compare and
write it with `S.serializeTimeline`, `S.parseTimeline`, `S.ensureCardIds` and `S.syncTimeline`. Put those
behind one small object both are handed, with the piece's as the default:

```js
{ text(doc), parse(text), tidy(doc), key(doc), tools, core, groups }
```

`tools()`, `loadedIn`, `indexDoc`, `groupOf` and `answer` read the tool table from it instead of from the
module's constants. The piece's behaviour must not change: do this step alone, with
`tests/test_stagehand*.py` and `tests/browser/test-stagehand-*.cjs` green before and after.

- The conversation belongs to the set, as a piece's belongs to the piece: `talkOf(set)`, `piece` in the
  saved talk is `dataset:<id>`, and the set's newest talk opens with it.
- `screen` is `"dataset"`. Add it to `SCREEN_WORDS` and `SCREEN_NAMES`. The screen's text is short: name,
  what it teaches, the model shown, subjects, counts, what is selected, waiting notes.
- `family` is null here, so no prompt card is added. The server adds `prompts/stagehand/dataset.txt` and the
  shown model's caption card when the turn says `room: "dataset"`.
- `dataset.txt`, in short: you help make a training set; captions are for a model, not for a reader; look
  before you claim; say what you would change and why; ask when a face, a voice or a word is unclear; never
  say a set is good because it is big.

### 10.2 Tools

In a new module `web/creator/datasettools.js`. Same rules as the others: each does one thing, checks it,
and answers with what now stands there.

| Tool | Does | Group |
|---|---|---|
| `see_set` | subjects, rules, frames, counts, checks | reads |
| `read_captions(files?, part?, model?)` | captions, or one part of all of them side by side | reads |
| `look_at_file(file, ask?)` | shows the picture or clip again | reads |
| `review_files(files?)` | up to four files with a picture, their captions and what is in doubt; the next ones in doubt when no files are named | reads |
| `find_files(words)` | files whose facts or captions match | reads |
| `write_captions(files, models?, asked)` | runs §6.4, looking and listening where facts are missing | captions |
| `check_files(files)` | runs §6.5 on captions nobody compared, or that are doubted | captions |
| `fix_captions(fixes, fine?)` | many corrections in one call, each one part of a file's caption for all or some models; `fine` clears a mistaken doubt. 40 files a message | captions |
| `replace_words(find, put, models?)` | the same words everywhere | captions |
| `set_rule(part, text)` | a rule; says how many captions are now stale | set |
| `set_subject(…)`, `set_teaches(…)` | trigger, class, name, face; what the set teaches | set |
| `move_files(files, frame)` | files into another frame | set |
| `pick_still(file, at)` | another still | set |
| `set_heard(file, …)` | corrects words, voice, sounds, music | set |
| `answer_note(note, answer)` | marks a note done | reads |
| `ask_person`, the memory tools, `read_personas` | as they are | |

It cannot add or remove files, export, or change the model. It says so and points at the button.

`write_captions` can take minutes. It lands each caption as it comes, through the bench and not as one
draft at the end, and says a line in the window as it goes ("Looked at 13 files, one at a time",
"Listened to 7 clips", "Wrote 13 captions for H3"). Its answer to the model is a summary with the flagged
files, not the captions.

A change asked for in chat is made for **all** the set's models, since it is about the content. A change
typed by hand is made to the caption it was typed in.

### 10.3 Notes

Waiting notes collect in a bar: "3 notes for Stagehand · Send". Send is a message with each note, what it
is on, and the marked area as a picture. Stagehand changes the captions, then answers each with
`answer_note` in one line; the note turns grey and keeps the answer. A note on a frame or on the set also
goes into every later write for those files. Editing a done note makes it wait again.

### 10.4 Undo

One stack for the bench: files, frames, notes, rules, subjects, captions. A step is an inverse patch per
entity (this file's caption was that), not a copy of the document, so undoing a run does not take back
what the person typed meanwhile. One message, one step. Selecting and panning are not steps.

### 10.5 Settled while building it

- **`dataset.txt` replaces `stagehand.txt`** here instead of following it. The node's prompt speaks of screens, a
  library and films, and none of its tools are on this bench. Persona and memory follow as they do elsewhere.
- **The room object holds more than §10.1 lists**: also the index, the names of the groups, the window's few sentences
  that name the document, and what to do when no bench is open. `PIECE` in `stagehand.js` says what each is for.
- **Tools land their own changes** and wait for the save, because what became stale is the server's to say.
- **Conversations are listed by kind.** A film's are not in the list on this bench, nor the other way round: their
  messages are full of calls to tools that are not there.
- **Retry does not put the set back.** That would take away what the person typed since. Undo takes back the message.
- **A message is one step, with one exception**: where the person has changed the same thing since, what Stagehand does
  to it afterwards is a step of its own.
- **`write_captions` leaves captions written by hand alone** and names them, unless it is called with `by_hand`. It also
  takes "missing", "changed" and "all" in place of ids.
- **A caption put back is the person's** (`by: "hand"`), so that no run brings the change in again.
- **`was` is the caption the person last agreed to**, not the one before the last change. Every run sets it, also one
  started from the bench's own buttons.
- **A run keeps what was typed since it began**, not only since the request for that caption went out.
- `move_files` takes a frame, or who is in the files; the frame is made where there is none. `pick_still` marks the still
  as chosen by hand, so that looking again leaves it.

## 11. Checks

Pure functions in `dataset_checks.py`, run on the server when a set is opened and after every save, shown in the set panel and on the files, and
given to `see_set`. A **stop** blocks export; a **warning** does not.

Stops:
- a file that would be exported has no caption
- a source file is gone
- two subjects share a trigger word, or one is empty in a people set
- H3 and Fizgig: a clip shorter than 5 frames
- H3: a voice shorter than 0.917 s
- Krea 2 or MOSS: a captioned clip with no still chosen
- found when the files are measured, and shown with the checks in the export panel: a source that cannot be read, or
  is under 32 pixels on one side

Warnings:
- a trigger in a caption of a file that person is not in, or missing where they are
- trigger words with the same first letter or beginning, a dictionary-like or known bad word
- a style word in a style set's caption ("watercolour", "3D render", "in the style of")
- an action caption without the rule's exact words
- a still's caption with words for movement over time or for sound
- facts or captions that are stale; a caption flagged `unsure`; a blurred still
- the clip is longer than 5.17 s: only the first 124 frames of the trim are used
- a cut inside a clip
- slow motion or a source under 24 fps, which is said to teach a floaty or stuttering movement
- words that were not sure and not confirmed
- Isolation on for H3 with clips or voices in the set: they will not train
- Isolation on with two people or more: more than four of them, no class or one Fizgig does not know, a person with
  no photos of their own or fewer than 16, shared photos without 16 face crops, files with nobody named
- a clip or voice on Krea 2 or MOSS: what stands for it (a still) or that it is left out (a voice)
- the same place, clothes or background in nearly every file: it will be learned too. Say what to add.

The last one is Stagehand's to judge, from the facts; the others are code.

## 12. The window

Opened by a card in **Tools** on the dashboard (`fullscreen.js`, beside *Game Forge*):

> **Dataset** · Pick pictures and clips, and let Stagehand write the captions to train on

`openDataset({ back })`, in the pattern of `openUpscale` and `openForge`. It does not belong to the piece.
It opens on the last set, or on a page of sets with *New set*. The card needs a drawn plate in
`navigate.js` (`DRAWN`).

Files: `web/creator/dataset.js` (the shell, state, runs), `datasetdoc.js` (the document, every change to it, undo;
no DOM), `datasetboard.js`, `datasetlist.js` (grid and
list), `datasetpanel.js` (file and set panels, export), `datasettools.js`, `styles/dataset.js`. Classes
start `mmc-ds-`; `test_css_owners.py` holds that. Colours are the `--mmc-*` tokens. Every string goes
through `t()`, with ko, ja and zh.

**Header.** Name; undo; *Board / Grid / List*; the model switch, listing the set's models; "13 captioned ·
2 to look at"; *Add files*; *The set*; *Stagehand*; *Export*.

### 12.1 Board
A free canvas in the manner of PureRef: two fingers on a trackpad pan and a pinch zooms, a mouse
wheel zooms at the pointer, space, middle drag or the **Hand (H)** pans, files are
dragged and resized. One transformed layer of DOM elements; thumbnails from `/continuity/thumb` by the
size on screen; clips play on hover. It must stay smooth with 300 files: do not mount those off screen.

- **Select (V)**, with a marquee and shift. **Note (N)**: click where it goes. **Mark an area (A)**: drag on a
  picture, then type. **F** fits everything, or the selection. **Tidy up** packs each frame.
- **Frames** are the subjects. Dropping a file in one says who it is; dragging a frame takes its files
  along. A people set starts with one per person and *Together*. Frames can be added, renamed, resized.
- A file outside every frame is captioned with no trigger. It says so.
- Notes are cards with a line to what they are on. Amber waits, grey is done.
- Selecting one file shows its caption beside it. *Captions* shows all of them below the pictures.
- With several selected: *Rewrite*, *Look again*, *Move to*, *Remove from the set*.

### 12.2 Grid
Same-width tiles with the caption for the shown model, four lines, and the flags. Sort and filter as the
list. For going through pictures quickly.

### 12.3 List
For reading. A thumbnail, and the caption at full reading size, editable in place.

- Filters: all, each frame, just changed, to look at.
- **Read for**: Who, Doing, Wearing, Where, Camera, Light, Sound, Look. Lights that part up in every caption
  and dims the rest, so a missing haircut or a second wording stands out down the page.
- A caption Stagehand changed shows the change, removed and added words marked, with *Keep* and *Put
  back*, and the same for all.
- Up and down move between captions; Ctrl+Enter keeps and goes on.
- Typing in a caption: words stay with the part they are typed in.

### 12.4 File panel
- The file large, `openLoupe` on click, *Trim* with `openTrim`.
- In a people set, **Who is this**: a tick for each subject, and *Somebody new*, which asks for a name and
  adds the subject and its frame. It sets the file's `frame`: the one with exactly the
  ticked subjects, made if there is none (two of three people are not *Together*), or `null` for nobody. The file takes the next free place in that frame, so the board is right when it is
  opened. With several files selected in the list it sets all of them.
- For Krea 2 and MOSS, on a clip: the still that stands for it, and *Pick another still*.
- The caption, and the shorter ones where the set has them, each editable. After a change by hand to the
  long one, *Rewrite the shorter ones* is offered; nothing rewrites them unasked.
- **What is heard**: words with times and speaker, voice, sounds, music. All editable. "Are these the
  right words? *Yes*". A tick for *Train without its sound*.
- **What training reads**: the exact text of the `.txt`, which with Isolation has everybody but the folder's own
  person joined (§3).
- What export will do to the file: "4.46 s, 24 fps, 107 frames, 640 × 384".
- *Good example*: sets `approved`.

### 12.5 Set panel
What it teaches; subjects (name, trigger, class, face); **Every caption says**, one line of rule for each
part; the models; trainer; LoRA or full; Isolation; captions per picture; the checks.

Isolation starts on for Krea 2 and MOSS and off for H3, and says why: on H3 it would leave out the clips.
Captions per picture is there only for Fizgig on Krea 2 (one, two) and MOSS (one, three).

### 12.6 Adding files
`openPicker({ kinds: ["image", "video", "audio", "renders"], kind: "image", bulk: true })`, with no
`capacity`. Two additions to the picker: `held`, a set of paths marked "In this set", and folders as
a whole (Select all is there already). `audio` is offered only when H3 is among the models.

Dropped and pasted files upload as they do on the other benches. New files land beside the frames, the
view moves to them, and a bar offers *Caption the new files*. Nothing is looked at until asked.

### 12.7 Settled while building it

- **Board, Grid and List are in the filter row**, not in the header, which has no room for them. The bench opens on the
  one used last; the list is the first.
- **A file is drawn inside a square** as wide as its `w`. The document does not know how tall a picture is, and this way
  nothing it lays out overlaps.
- **A drag changes the document when the button is released.** Escape during a drag leaves everything as it was.
- **Notes go along** with the file or frame they are on, also when it is moved from the list or by *Tidy up*. A frame that
  is removed takes the notes on it with it: without the frame they would be about the whole set.
- **A note on an area keeps the moment** of the clip it was drawn on (`on.at`). A caption request gets the note with where it
  is in words ("About the upper left part of the picture"); a look also gets the area as a picture.
- **At most four marked areas go with one *Send***, which is what a message carries. The others are named by file.
- **A set of people gets a frame for each person when they are added.** *Together* is made when a file has both, or with
  *Add a frame*. In the other sets there is one frame, and a file dragged stays in it.
- **A framed clip does not play on hover**: the player would show the whole picture.
- **Read for** uses the browser's Highlight API, so the caption being edited stays plain text. Without it the control is not shown.

### 12.8 First run
An empty board says what to do in one line, with *Add files*. After the first files Stagehand asks, with
`ask_person`: what the set should teach, and for people, who is who. It proposes trigger words from the
known good list.

Settled while building it: **it is a button**, *Let Stagehand ask about the set*, in the bar that says the first files were
added. Asking who is who means looking at files, and nothing is looked at until the person says so (§12.6). The button sends
a message; how to ask is a paragraph in `dataset.txt`. The trigger words come from `set_subject`, which takes the next one
of the known good list when none is given. It writes no captions.

## 13. Export

*Export* opens a panel beside the list, like *The set*: model, trainer, size of the clips, what stands in the way, what
will be written, *Write the folder*. What it lists comes from the same code that writes the files (`plan`).

To `output/continuity/datasets/<set>/<model>/`, with `DATASETS = "continuity/datasets"` in
`outputs.py`, and that folder left out of `assets.scan` so the gallery does not fill with copies. (The
mockup says `input/`; Game Forge's projects set the precedent for `output/`.)

```
mara-and-teo/h3/
  mara/000983.mp4        000983.txt
  teo/000774.mp4         000774.txt
  dataset.json           what was exported, from what, when
  ai-toolkit.yaml        ai-toolkit only: the model and datasets blocks
  READ ME.txt            the steps for this trainer
```

- One folder per subject. A picture with two goes in the first one's, with both triggers. A file in no frame
  goes to `others/`. A style, an action or everything is one folder.
- Names come from the source, made safe and unique (`bench.free_name`). `.txt` is UTF-8 with no
  line breaks, except several captions per picture (one per line) and H3's three fields.
- **Pictures**: copied as they are when they are PNG, JPEG or WebP with no crop and no orientation tag;
  otherwise written as PNG.
- **Stills** for Krea 2 and MOSS: `<name>_still.png`, from the full-size source at `still.at`.
- **H3 clips**: through `mux.conform` at 24 fps from the trim's start, the crop applied; frames cut to the
  largest of 17n+5 that fits, at most 124; scaled to the chosen size (0.25 megapixels to start with, 0.5, or as
  is) and never up; centre-cropped to multiples of 32, never stretched. H.264, yuv420p, high quality. Sound cut
  to exactly `frames / 24` seconds, or no track. Muted clips are named `…_mute.mp4` for Fizgig and have
  no track for either.
- **Voices** (H3): WAV, cut to the longest allowed length that fits.
- Written beside the target and swapped in, as Game Forge does; an earlier export moves to `.versions/`.
  Source files are only read. After writing, probe every clip and count the pairs; report what was written.

`ai-toolkit.yaml` holds the parts this bench knows, to paste into a job:

```yaml
model:
  arch: "krea2"
  name_or_path: "krea/Krea-2-Raw"
datasets:
  - folder_path: "/…/mara-and-teo/krea2/mara"
    caption_ext: "txt"
    resolution: [1024]
```

For H3 each dataset has `auto_frame_count: true`, `fps: 24`, `do_audio: true` in place of `resolution`,
and `name_or_path` is left out.

`READ ME.txt` for Fizgig: the base model to pick, the folder for each subject, Isolation or *More than one
subject*, the *Several captions per picture* tick when it was used, *Check a trigger word* for MOSS,
and the word to prompt the finished LoRA with (`zwxemwoman` with Isolation, `zwxem` without).

Settled while building it:

- **Two files in a folder never share a stem**, whatever their extensions: `a.mp4` and `a.png` would both be captioned
  by `a.txt`. The second is `a-2`.
- **A source whose own name ends in `_mute`** gets another ending for Fizgig, which would train it without its sound.
- **A clip is counted after it is written**, and written again at the next shorter legal length when the source held
  fewer frames than its header said.
- **H3's three fields have one `[Shot 1]`.** A caption's prose cannot be divided at a cut by code, so there is no
  `[Shot 2]`; a cut inside a clip stays a warning (§11). The language of a line is the one in what is heard, and
  English where nothing says.
- **A voice that is digital silence** is only found when it is written. The export stops and names the file.
- An export that is cancelled or fails leaves the earlier one as it was.

## 14. Tests

Follow the suites that are there; `pytest` runs all of them in under a minute, so no model runs in one.

| Suite | Holds |
|---|---|
| `test_dataset.py` | load, save, `rev` conflict, a broken file moved aside, caption rendering (first and later mention, a/an, empty class), every check |
| `test_dataset_look.py` | the request that is built, replies read, bad JSON, still candidates on a made clip with one sharp frame |
| `test_dataset_write.py` | the request for each model and kind of set, the retry, staleness: a rule or a note makes a caption stale; a trigger word, a class or a *Good example* does not |
| `test_dataset_export.py` | made clips at 25, 30 and variable rates, portrait, 3 s and 9 s: probe the result for 24 fps, a legal frame count, multiples of 32 and sound length; `_mute`; group pictures; the config text |
| `test_dataset_export_panel.py` | the panel mounted in node: what shuts the button, late answers, Stop |
| `test_hear.py` | the three answers into one record, times shifted by the trim, missing files listed |
| the routes, in `test_dataset.py` | refusals, both ways of answering, stopping |
| `test_mossaudio.py` | the listener's structure at toy widths, and its number of weights |
| `browser/test-dataset-heard.cjs` | *What is heard* typed in, listened to, called right, corrected, listened to again |
| `browser/test-dataset-captions.cjs` | a run over 10 files, stopping, typing during a run, stale captions, stills, shorter captions; a scripted model |
| `browser/test-dataset-stagehand.cjs` | the tools over the real store: a rule as one step back, *Keep* and *Put back*, typing while it writes, a refused group, Stop, the set's conversation; a scripted Stagehand |
| `browser/test-dataset-board.cjs` | who is in a file by where it lies, a marked area as a note, *Send* and its answer, the grid's keys, *Read for*, 300 files panned with the time per frame |
| `browser/test-dataset-bench.cjs` | the list and the panel, undo during a run, export's sheet, with a scripted model as in `test-stagehand-window.cjs` |

Also keep green: `test_js_links`, `test_css_owners`, `test_locales`, and the group check in
`test-stagehand-tools.cjs`.

By hand, before calling a phase done: a real set of about 10 files on a server's model and on one in ComfyUI;
from phase 3, one export opened in Fizgig, and one short training started.

## 15. Build order

Each phase works by itself and is worth a commit. Do not start one before the one above is finished and
tested.

1. **The set and the list.** `dataset.py`, the document routes, the dashboard card, sets page, *Add files*, the
   list and the file panel with *Who is this*, typing captions by hand, undo. Frames are in the document
   from here on; only the board that draws them comes later.
   *Done when* a set of 50 files survives a reload, and two tabs cannot overwrite each other.
2. **Looking and writing.** `dataset_look.py`, `dataset_write.py`, the cards, stills, runs with Stop, the set
   panel, the checks.
   *Done when* 10 mixed files get three captions each in one press, stopping keeps what is done, and a new
   trigger word changes every caption with no request.
3. **Export.** Both trainers, all three models.
   *Done when* Fizgig accepts the H3 folder without a complaint. **From here the bench is useful.**
4. **Stagehand.** The seam alone first, then the tools, `dataset.txt`, the list's changes with *Keep* and *Put
   back*.
   All the tools but `answer_note`, which comes with the notes in phase 5.
   *Done when* "always say her hair colour" changes the rule, rewrites only what it must, and is one undo.
5. **The board and the grid.** Pan, zoom, frames, areas, and notes with their *Send* bar and
   `answer_note` (§10.3).
   *Done when* 300 files pan smoothly and a note on an area reaches the caption.
6. **The listener.** Check the checkpoint, port, *What is heard*, voices to people, voice files.
   *Done when* ten English clips have been compared by ear with what it wrote, and the result is written in this
   file.
7. **Documentation.** `docs/tools.md`, `docs/models.md`, the changelog.

## 16. Not known yet

- **MOSS-Audio on English speech.** Not tested here. Phase 6 starts with ten clips. If the words are poor, keep it
  for voices, sounds and music and take the words from Whisper.
- **Its memory use** and whether 8-bit is good enough: calculated only.
- **Trigger words on MOSS and H3**: the known good list was checked on Krea 2's encoder only.
- **LoRA Isolation on MOSS and H3**: it runs; nobody has published how well.
- **How small a captioning model can be.** The schema in §6.1 is long for a 4B model. If it fails there, split the
  look in two (people, then everything else) for models in ComfyUI.
- **Which three-captions-per-picture split MOSS learns best from.** Three lines with equal weight is a guess.

## 17. Sources

- Fizgig: `docs/MULTI_PERSON.md`, `docs/MINIMAX_H3.md`, `src/fizgig/minimax/clip.py`,
  `src/fizgig/families/description.py`, `src/fizgig/web/captions.py`.
- ai-toolkit: `toolkit/models/registry.py`, `toolkit/dataloader_mixins.py`, `toolkit/config_modules.py`,
  `ui/src/helpers/captionOptions.ts` (the H3 caption prompts), `toolkit/audio/moss_music/`.
- MOSS-Audio: https://github.com/OpenMOSS/MOSS-Audio. Its test results are its makers' own.
- ComfyUI: `comfy/text_encoders/llama.py`, `comfy/text_encoders/qwen3vl.py`.
