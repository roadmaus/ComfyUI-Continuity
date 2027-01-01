# Continuity: MAGI-2 as an experimental video family

Spec for trying Sand.ai's MAGI-2 (482B, open weights 2026-12-28) as a third
video family, on a branch. Written 2027-01-01 against `main` at `a76702f`
(3.4.1), after reading `families/base.py`, `families/ltx25/`, `core/emit.py`,
`models.py`, `canvas.py`, `timeline.py`, `mux.py`, `livepreview.py`, and
ComfyUI-MAGI2-Mamad at `0f1e5eb` (2.9.8).

**Branch:** `experiment/magi2-family`, off `main` at `a76702f`. Work on it
directly. Don't merge, bump the version or touch `pyproject.toml`: a pyproject
change on `main` publishes to the registry.

**How to work.** Write the whole of v1 (§5 to §9) in one go, without stopping
for approval. The weights may not be installed yet, so nothing here may wait
for them. Where something can only be settled on the GPU, take the
default this spec gives, mark it `# MAGI2-VERIFY` with a one-line reason, and
go on. §3 is the checklist for when the weights have arrived.

## 1. Decisions

1. **A video family, `magi2`**, labelled "MAGI-2 (experimental)". Not a tool
   and not an upscale backend.
2. **An adapter over somebody else's nodes.** ComfyUI core cannot run these
   weights locally, and SSD streaming is not ours to write. The family emits
   graph nodes from an installed pack, as `raylight.py` and `graph_preview` do.
3. **The pack is ComfyUI-MAGI2-Mamad, 2.9.8 or newer**, and only that one.
   - Its `MAGI2HomeForKSampler` turns the model into a standard `MODEL`,
     `CLIP` and audio `VAE`. Its latent is core's nested AV latent. That is
     what `emit.py`, the preview and `MiniMaxH3Reel` already handle.
   - alisson-anjos/MAGI-2-ComfyUI has published RTX 3090 numbers, but its
     sampler returns its own `MAGI2_SAMPLES` type, so the reel would need a
     second decode path.
   - Mamad's pack loads alisson-anjos' weight files. Changing packs later does
     not mean a new download.
4. **25 fps, fixed, in v1.** MAGI-2 was made for 12.5 and 25. 12.5 is cheaper
   but breaks shared code (§4.2).
5. **v1 is text-to-video and first-frame, with sound.** Everything else is
   refused by name (§8).

## 2. Non-negotiables

- **No file, kernel, table, prompt or code from any MAGI-2 pack or from
  Sand.ai goes into this repo.** Continuity is MIT; those are under the MAGI
  Model Community License. Node ids and input names are the only contact.
- **Nothing silently ignored.** A feature this family lacks raises a sentence
  that names it, before anything is queued.
- **Other families do not change.** Every existing golden graph stays
  byte-identical. Shared-code edits are limited to the ones in §6.
- **No pack, no surprise.** Continuity must load, and every other family must
  render, with the MAGI-2 pack absent, outdated or failing to import.
- **Nothing downloads by itself.** The files total about 134 GB.

## 3. Setup and first run (by hand, alongside the coding)

ComfyUI 0.50 or newer with PyTorch for CUDA 12.8+, NVIDIA
driver 580+. A separate ComfyUI install is safer, since the pack is days old.

**While the code is written**

1. Install the pack and start the download with its own button, to the
   fastest internal NVMe:

   | File | Size | Folder |
   |---|---|---|
   | `magi2_qtip_15_mix.safetensors` | 113 GB | `diffusion_models` |
   | `qwen3.5_27b_w4a8_int.safetensors` | 18.3 GB | `text_encoders` |
   | `wan2.2_vae.safetensors` | 1.4 GB | `vae` |
   | `ear_vae.pyt` | 0.6 GB | `models/magi2` |

2. Run the pack's `tests/card_check.py` with ComfyUI's Python. It needs no
   weights and takes about two minutes. The pack supports RTX 30, but its
   author tested an A40 and not a 3090.

**When the weights are there.** Stop any local language model first; it
competes for both RAM and VRAM.

3. Run the pack's own `magi2_home_ksampler.json` once. If a later render fails
   in Continuity, this says whether the pack or the adapter is at fault.
4. Render T2V and a first-frame shot through Continuity, 5 s at 896×512.
5. Settle every `MAGI2-VERIFY` mark. Known ones:
   - core's `VAEDecode` and `vae_decode_audio` in `MiniMaxH3Reel` accept the
     pack's latent and its `audio_vae`;
   - `ContinuityPreview` draws every step and leaves the result unchanged;
   - `PADDING` is exactly 2 (§4.1), and sound stays in sync;
   - an H3 render directly after a MAGI-2 one does not run out of memory.
6. Note wall clock, seconds per step, peak VRAM and peak RAM for the docs.
   The pack only estimates a 3090, at about 4 minutes for 8 s at 720×512,
   12.5 fps and 8 steps. v1 runs 16 steps at 25 fps, so expect longer.

## 4. Facts the family is built on

| Thing | Value | Source |
|---|---|---|
| Modes | T2V, first frame, references; last frame is experimental | pack docs |
| Canvas | multiples of 16; 896×512 is the sensible default, 1280×720 the ceiling | pack docs |
| Length | up to 30 s in one go; longer shows coloured stains | pack docs |
| Steps | 16, `euler` / `simple`, cfg 1 | pack docs |
| cfg above 1 | doubles the time; the model was made for 1 | pack docs |
| Latent | nested: video `[1,48,L,H/16,W/16]`, sound `[1,64,N]` | `engine/official.py` |
| VAE | Wan 2.2, already `wan22` in `vaekind.py` | both repos |
| Sound | 44.1 kHz, always generated with the picture | `engine/official.py` |
| GPUs per clip | one; a second 3090 does not help | pack FAQ |
| Small sizes | faces break at 640×368 with every weight file but the pack's own | pack docs |
| Seed | same clip only on the same pack version and card type | pack docs |

### 4.1 The frame grid is 4n+3

The latent holds `4L-3` frames, and the pack always adds two near-still frames
at the end for its own decoder to remove. Our reel uses core's decode, so it
must remove them. The delivered count is `4L-5`, which gives the grid
`frame_step=4, frame_offset=3`.

On that grid `MAGI2HomeEmptyLatent(frames=N)` should add exactly two frames at
both rates; off it, more. This is derived from `exact_frames()` and
`clip_frames()` in `engine/layout.py`, and matches the pack's report ("65
frames are computed and 63 delivered"). **It was not executed while writing
this spec.** Make it the first contract test (§9).

### 4.2 Why not 12.5 fps in v1

- `mux.write` does `Fraction(round(float(fps)))`, so 12.5 becomes 12 and
  picture and sound drift apart.
- `canvas.legal_frame_counts` passes `max_seconds * fps` to `range()`, which
  raises on a float.
- `Rules.fps` is an `int` and is mirrored in `web/creator/canvas.js`.

25 doubles the frames of a clip. 12.5 is a later step (§10). Do not round
anything to get around it.

## 5. The package

```
creator/families/magi2/
  __init__.py    docstring only
  declare.py     pure; no ComfyUI
  pack.py        which pack, which version, is it here; imports `nodes` lazily
  models.py      SLOTS
  sampling.py    the row
  grammar.py     plain prose, mode names, refusals
  refine.py      PROMPTING (a video family must have one)
  manifest.py
  segment.py     one small node
  render.py      the Family
creator/prompts/stagehand/skills/magi2/light.md, heavy.md   headings only
```

### 5.1 `declare.py`

```python
ID = "magi2"; LABEL = "MAGI-2 (experimental)"; ORDER = 3   # after LTX 2.5; on a tie, id decides
PRODUCES = frozenset({"video"}); OUTPUT_STEM = "MAGI2"
STILL_ARCH = None; PROMPT_PIPELINE = "plain"; LORA_STACK = "core"
DURATION_HEAD = None; ROUTED = ()
SEGMENT_NODE = "ContinuityMAGI2Segment"
PADDING = 2            # near-still frames the reel drops, see spec 4.1

RULES = canvas.Rules(
    multiple=16, fps=25, fps_fixed=True,
    native_short_edge=512, native_max_pixels=466034,
    min_short_edge=352, max_short_edge=720,
    min_ratio=9/21, max_ratio=21/9,
    aspects={...},                       # LTX 2.5's list, 16:9 first
    frame_step=4, frame_offset=3,
    trained_min_frames=23, trained_max_frames=747,
    min_seconds=1, max_seconds=30,
    feathers=False)                      # new field, see 6.2
```

`466034` is deliberate: 512·512·16/9 rounded up. Run through
`canvas.resolve_canvas`, it gives 896×512 at short edge 512 and exactly
1280×720 at 720. 896·512 as the cap would miss 720p. `trained_*` is the
offered range, not a published training range; say so in the comment.

### 5.2 `pack.py`

- `SOURCE`, `MINIMUM = (2, 9, 8)` and the node ids used:
  `MAGI2HomeLoadModel`, `MAGI2HomeForKSampler`, `MAGI2HomeTextEncode`,
  `MAGI2HomeEmptyLatent`, `MAGI2HomeLoadLoRA`.
- `status()` returns `{"installed", "version", "ok", "reason", "source"}`.
  Read the version from the pack's `pyproject.toml`, located through the
  module of the registered node class. An unreadable version is not a
  refusal; a missing node or input is.
- `check_contract()` verifies that each node is registered and declares the
  inputs we pass. The pack shipped dozens of releases in four days, so this
  check matters more than the version number.
- `defaults(node_id)` is `accel.node_defaults(..., skip=())`, for required
  inputs we don't set. Don't copy the pack's numbers here.
- `missing_sound_file()`: `ear_vae.pyt` is opened by the pack by name and is
  not a slot. Look where the pack looks (`models/magi2`, any `magi2` path in
  `extra_model_paths.yaml`, the `vae` folders), accepting the pack's alternate
  names. Without this check a render fails after sampling.

### 5.3 `models.py`

| Slot | Folder | Loader | Notes |
|---|---|---|---|
| `dit` | `diffusion_models` | built by the family | the MAGI-2 file |
| `clip` | `text_encoders` | none | passed to the pack by name |
| `vae` | `vae` | `VAELoader` | `kind="wan22"` |

`models.Links` cannot build a `MAGI2_HOME_MODEL` plus an audio VAE, so the
family returns its own links object with `.home`, `.vae` and `.audio_vae`.
`dit` and `clip` therefore have `loader=None`, and `check` must name all three
required slots explicitly. Manifest hints for `dit`: `magi2_qtip`,
`magi2_1-2-4bit`, `magi2_w4a8`; avoid `preview`, `refiner`, `trunk`,
`experts_`. No GGUF, no device pins, no dtype control for this family.

Weights split over a folder are not selectable in v1. Document it.

### 5.4 Sampler row

| Widget | Default | Notes |
|---|---|---|
| `steps` | 16 | |
| `quality` | `balanced` | combo; options from the installed node, no copy |
| `sampler_name` | `euler` | advanced |
| `max_ram_gb` | 0 (auto) | advanced; 0 to 512; "RAM ComfyUI may use in all" |

No cfg and no scheduler widget: cfg is 1 and the schedule is `simple`. `seed`
comes from the node, as on LTX.

### 5.5 Graph

Per render, in `emit_loaders`:

```
home      = MAGI2HomeLoadModel(defaults..., experts=<dit>, max_ram_gb=<row>)
vae       = VAELoader(<vae>)
audio_vae = MAGI2HomeForKSampler(defaults..., model=home, text_encoder=<clip>).out(2)
```

Per segment, in `emit_segment`:

```
seg    = ContinuityMAGI2Segment(segment_data, [prev_image])  -> prompt, [first_frame]
model  = home -> MAGI2HomeLoadLoRA per active LoRA, in stack order
bridge = MAGI2HomeForKSampler(defaults..., model=model, text_encoder=<clip>, quality=<row>)
text   = MAGI2HomeTextEncode(text_encoder=<clip>, prompt=seg.prompt)
latent = MAGI2HomeEmptyLatent(defaults..., width, height, fps=25.0, frames=<count>,
                              [first_frame, vae, frame_fit="crop"])
```

Return a small segment-shaped object whose `.out(i)` gives
`(bridge MODEL, text, latent, text)`. Reusing `text` as the negative is right
at cfg 1.

In `emit_sampler`:

```
model   = core.builtin_preview(graph, bridge MODEL, fps=25)
sampled = KSampler(model, seed, steps, cfg=1.0, <sampler>, "simple",
                   positive, negative, latent, denoise=1.0)
```

- Use `builtin_preview` and not `graph_preview`, until KJNodes' override has
  been tried on this latent.
- Don't add any other model patch. The pack runs its fast loop only if nothing
  but `OUTER_SAMPLE` wrappers and its own options are on the model.
- LoRAs go through the pack's node on the home model, and not through
  `lora.apply`. Filter with `compile.active_loras`. Each needs `lora_name` and
  `strength_model`.
- ComfyUI does not run `VALIDATE_INPUTS` on expanded nodes, so the checks in
  `preflight` and `check` are the only early ones.

### 5.6 `segment.py`

The node compiles `segment_data`, announces progress, honours
`prompt_override`, and returns the prompt and, where there is one, the opening
picture: `prev_image[-1:]` on a continued segment, else the attached first
frame through `media.load_image`. It builds no latent and calls no MAGI-2
class. Fingerprint its inputs the way LTX's node does, so a replaced picture
re-runs it. Emit the `first_frame` wire only where the card has one.

### 5.7 Prompting

- Modes: `text` is `T2V`, `opens` is `I2V`.
- `compose` is `compiler.plain_prompt`; `join_shots` writes each shot as its
  own paragraph opening with `Shot N.`, after a line that says how many there
  are. One-card passes carry no shot labels.
- `refine.py` asks for plain prose with the same reply contract as LTX 2.5.
  Write the instructions in our own words, in this order: style and scene with
  age, hair and clothes per person; actions one after another; speech in
  quotation marks with the speaker identified by something visible; camera;
  every sound; music, or "No music." Rules of thumb: one or two actions and
  about 12 spoken words per 5 s; with several people, state how many there are
  and where each stands, in every shot.
- Templates: `auto`, `T2V`, `I2V`.
- Stagehand cards are stubs with headings only, per
  `stagehand-model-skills-spec.md`. The maintainer writes them.

## 6. Changes to shared code

Three, each a no-op for every existing family.

1. **`base.Family.padding_frames(compiled)`, default 0.** In `emit.py`, the
   reel's `tail` becomes the blend's tail (if wider than 1) plus the padding,
   and is emitted only when above 0. `MiniMaxH3Reel` already trims `tail` off
   picture and sound, and `mux._fit` squares the remainder. Magi2 returns 2.
2. **`canvas.Rules.feathers: bool = True`.** When false, `feather_grid`
   returns `(1,)`. Mirror it in `canvas_block`, `canvas.js:rulesFrom` and
   `featherGrid`. Without it the strip would offer 3, 7, 11… as blends, which
   this family cannot do.
3. **Availability in the UI.** Serve `pack.status()` from `models.available()`
   as `magi2`, like `raylight`. Declare `capabilities.requires = "magi2"`, and
   have the model pill leave out a family whose requirement is not met, unless
   the piece already uses it. No family id in `web/creator/` outside
   `manifest.js`. The pill, the chat's video list and Stagehand's model list
   must all use the same filtered list.

A saved MAGI-2 piece opened without the pack keeps its family and its
settings, and refuses at queue time with the install link. It must not fall
back to H3.

## 7. Licence

The code adapter is ours. The weights and the pack are under the MAGI Model
Community License, which restricts what users may do:

- Non-commercial only, including the generated videos. There is no revenue
  threshold, and internal testing for a business counts as commercial.
- Outputs may not be used to train other models. The Dataset bench can export
  clips for LoRA training, so this needs saying.
- No identifiable real people without their consent, including voices.
- Offering the model through a hosted service needs Sand.ai's written licence.

Show this in two places: one line with a link in the weights popover, and a
paragraph in `docs/families.md`. In the README's family list, mark it
"experimental, non-commercial". This is a summary and not legal advice; link
the licence text.

## 8. What v1 refuses

Each raises from `compile`, `preflight` or `grammar.refuse`, naming the
feature and what to do instead.

| Asked for | Answer |
|---|---|
| pack missing, too old, or contract broken | what is wrong, with the link |
| sound file missing | its name and folder |
| last frame, or running into a supplied clip | not in this version |
| references or cast pictures | not in this version; the cast description still works |
| blended seam | use a plain continuation |
| refine, face pass, motion fix, guide, screens | not available on MAGI-2 |
| ReDetail | not tested on MAGI-2 |
| multi-GPU backend | MAGI-2 uses one card |

Hide the matching controls through `capabilities`: `refine`, `face` and
`multishot` off, `audio.supplied` false, no `duration`, `control`, `storyboard`
or `seam_*`. The refusals are for hand-edited and switched pieces.

A carried-over sound seam follows LTX 2.5: log that it is not conditioned on,
and render.

Plain continuation (one inherited frame) and the strip's hard cuts must work.

## 9. Tests

Pure, in the existing harness style. Record the suite's baseline before the
first change and compare against it.

- `test_magi2_frames.py`: every legal count satisfies `n % 4 == 3`; 5 s is 123
  frames; the canvases in §5.1. Python and JS agree.
- `test_magi2_contract.py`: **skipped unless the pack is installed.** Node ids
  and inputs exist; for a spread of legal counts, `MAGI2HomeEmptyLatent` adds
  exactly `PADDING` frames at 25 fps, with and without a first frame.
- `test_magi2_graph.py`: goldens for T2V, first frame, two cards with a
  continuation, and one LoRA. Assert cfg 1, `tail=2` on the reel, one loader
  for the whole strip, and no patch between bridge and sampler but the preview.
- `test_magi2_refusals.py`: every row of §8, raised before a node is emitted.
- `test_magi2_pack.py`: absent, old, unreadable version, missing input. The
  catalog and every other family still load.
- Family-wide suites (`test_families`, `test_family_select`,
  `test_family_switch`, `test_family_leaks`, `test_manifest_mirror`,
  `test_stagehand_skills`, `test_golden_graph`): extend where they list
  families. Existing goldens unchanged.

If the pack is installed where the tests run, run the contract test too. It
needs no weights. By hand, after §3: a two-card continuation, and
cancel mid-step and queue again. The pack keeps weights in RAM between clips,
which is why §3 checks an H3 render straight after.

## 10. Order of work

**v1, in one run, one commit per step, tests green at each:**

1. The three shared changes (§6).
2. `declare`, `pack`, `models`, `sampling`, `grammar`, `refine`, `manifest`,
   and the UI filter. The family shows up and refuses cleanly without the pack.
3. `segment` and `render`: T2V, then first frame, continuation and LoRAs.
4. Remaining tests, docs (`families.md`, `models.md`, README line) and the
   changelog entry.
5. A short report: what was built, where it differs from this spec and why,
   every `MAGI2-VERIFY` mark with its file and line, and test results against
   the baseline.

**Later, not in this run:**

- **Turbo:** `magi2_dmd2_v3_4-6step_WIP_g0042` at 8 steps, strength 0.8,
  `skip_layers="0,1"`, `first_step=5`. It is a work in progress and smooths
  skin and cloth.
- **References:** pictures first, up to 8, through the pack's `Reference` and
  `Encode References` nodes. Cite as `@Image1`, which its text encoder
  converts. Experimental upstream: clips often open on the reference.
- **Last frame:** the padding is no longer 2, so `padding_frames` must read
  the compiled request.
- **Sound lane:** through `guide_audio`.
- **12.5 fps:** fractional rates in `canvas`, `mux` and their mirrors, then
  the refiner (896×512 at 12.5 to 1920×1088 at 25).

Before any release, decide separately whether this belongs in the main pack.
If core ships local MAGI-2 support, replace `pack.py` and the graph in
`render.py`; the rest of the family should survive.

## 11. Settled, so don't ask

- No extra settings switch. Installing the pack is the opt-in.
- v1 is 25 fps, even next to 24 fps families.
- If Stagehand or the chat already filters its model list, reuse that for
  §6.3; otherwise add one shared filter.
- If a hook named here does not match the code, follow the code and say so in
  the report.
