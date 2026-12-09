# Continuity — Ideogram 4.6 Dev as a still family

Spec for adding Ideogram 4.6 Dev (open weights, released 2026-12-09) to the
supported families. Written 2026-12-09 against `main` at `8da273d`, after
reading `families/ideogram4/`, `families/flux3klein/`, `families/qwen21/`,
`families/registry.py`, `docs/families.md` and `docs/models.md`, and core
ComfyUI at `9d1abc0` (`comfy_extras/nodes_ideogram4.py`,
`comfy/ldm/ideogram4/model.py`, `comfy/supported_models.py`,
`comfy/latent_formats.py`).

## 1. Summary

Ideogram 4.6 Dev is the same 9.3B single-stream DiT as Ideogram 4.0, behind
the same Qwen3-VL-8B encoder and the same Flux 2 VAE file, with three
changes that matter here:

1. **It reads reference images.** Several at once, through core's
   `ReferenceLatent` chain, and it edits the first one in place. This
   finally gives Ideogram what 4.0's family refuses today.
2. **It runs without CFG.** 12 steps, one pass per step, and no
   unconditional checkpoint.
3. **It has a schedule and a post-pass of its own.** `Ideogram4Scheduler`
   takes new numbers, and core ships `Ideogram46Snapback` to keep unedited
   pixels from drifting over repeated edits.

Core already supports all of this natively (`Ideogram46` in
`supported_models.py`, plus `Ideogram46MagicPrompt` and `Ideogram46Snapback`
in `nodes_ideogram4.py`). No vendored code and no new custom nodes are
needed.

**Decision: a new family, `ideogram46`, not an edition of `ideogram4`.** The
reasoning matches why Qwen Image 2.1 is not an edition of Qwen Image Edit.
The guider is different (no dual model, no polish tail), the schedule is
different, the reference story is opposite (refused vs. native), and there
is a post-decode pass. Sharing the encoder file and the VAE is a reason to
share helpers, not a package.

## 2. Non-negotiables

- **Nothing silently ignored.** Core's DiT drops references without a word
  when the checkpoint has no `ref_latent_proj` (`model.py:312`, "only
  Ideogram 4.6 reads references"). A 4.0 checkpoint picked into this
  family's slot would render as if no pictures were attached. Refuse it by
  name before queueing (§6.3).
- **Graph from core nodes only**, the way every other family's is. There is
  no official ComfyUI template for 4.6 in `comfyui-workflow-templates`
  0.11.131 / media-image 0.3.160 yet. Build from the core node definitions
  and the upstream `docs/inference.md`. When a template ships, diff it
  against this graph (§10).
- **Don't touch the 4.0 family's behaviour.** Shared code moves into
  helpers. `ideogram4` keeps its presets, its dual guider and its refusal.

## 3. Facts the family is built on

From core (`9d1abc0`) and Ideogram's `docs/inference.md` / model card:

| Thing | Value | Where it comes from |
|---|---|---|
| Model detection | `Ideogram46(Ideogram4)`, `unet_config` adds `ref_in_channels: 512` | `supported_models.py:2042` |
| Latent format | `latent_formats.Ideogram46`: Flux 2's with a per-channel scale/shift | `latent_formats.py:247`. Same VAE *file*, so `VAE_KIND = "flux2"` |
| Text encoder | Qwen3-VL-8B, `CLIPLoader` type `ideogram4` | the same file and type as 4.0 |
| Steps | 12 (preset `V4_6_TURBO_12`) | `inference.md` |
| Schedule | `Ideogram4Scheduler` with `mu=1.25`, `std=2.25`, `alpha=0.25` | `inference.md`; core tooltips say the same |
| Guidance | none: one transformer pass per step | `inference.md`, model card |
| Reference grid | sides on multiples of 32 (8× VAE × 4×4 patch) | `inference.md`; `model.py:_ref_to_tokens` |
| Reference cap | each ≤ 4096×4096 px area, downscaled to fit, never upscaled or cropped | `inference.md` (`max_reference_pixels`) |
| Reference bounds | each side 256–8192 px, aspect ≤ 6:1, else `ValueError` | `inference.md` |
| Token budget | ≤ 20,480 reference tokens per prompt, 1 token = a 32×32 px tile (~21 MP total) | `inference.md` (`max_reference_tokens`) |
| Text budget | ≤ 2,048 text tokens | `inference.md` (`max_text_tokens`) |
| Edit output size | the first reference's size; if it's off the /32 grid, generate at the floor and resize back | `inference.md`; `Ideogram46Snapback` does the resize |
| Citing refs | by position: "image 1", "image 2" | model card examples |
| Snapback | on by default for edits, only when the output equals the first reference's size | `inference.md` |
| Canvas | 256–8192 per side, ≤ 4096×4096 total, aspect ≤ 6:1 | model page |

Files (gated: accept the licence on HF first), from
`ideogram-ai/Ideogram-4.6-dev-Comfy`:

```
models/diffusion_models/ideogram_4.6_bf16.safetensors
models/diffusion_models/ideogram_4.6_int8_convrot.safetensors
models/text_encoders/qwen3vl_8b_bf16.safetensors        (same as 4.0)
models/text_encoders/qwen3vl_8b_int8_convrot.safetensors
models/vae/flux2-vae.safetensors                         (same as 4.0)
models/loras/qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors
```

Community fp8 / nf4 / GGUF builds also exist. The `gguf` flags work the way
they do for 4.0.

## 4. What the user sees

- **Model pill:** "Ideogram 4.6", right after Ideogram 4.0 (`ORDER = 5`).
  Bump any later family's `ORDER` only if they collide. Ties already break
  on id.
- **Pictures:** the same arrangement as Flux 3 Klein / Qwen 2.1. Attached
  pictures are references, and clicking the first one's label switches it
  to *editing*, so the canvas follows Picture 1. The cap is the token
  budget, not a count (§6.2).
- **Sampler row:** 12 steps, cfg 1, sampler (default `euler`, see §10). No
  quality-preset combo, because there is only one official preset. Keep
  the steps widget editable, but the schedule (mu/std/alpha) stays the
  family's, as on 4.0.
- **Snapback pill** on the stage card, shown only when editing in place:
  `on` by default, with `off` for full-image restyles. Upstream warns that
  snapback partly reverts subtle global changes.
- **Magic prompt switch:** see §7.
- **No turbo pill.** It is already the 12-step model. The TurboTime LoRA
  was made for 4.0, so don't pre-wire it. The LoRA stack can still take it
  if someone tries.
- **Init image at partial denoise:** keep it (Krea/Ideogram 4.0 do), via
  `SplitSigmasDenoise`, as on 4.0.

## 5. Package layout

```
creator/families/ideogram46/
  __init__.py     docstring only, no imports (as every family)
  declare.py      ID="ideogram46", LABEL="Ideogram 4.6", ORDER=5,
                  PRODUCES={"still"}, RULES=None, OUTPUT_STEM="Ideogram46",
                  STILL_ARCH="ideogram46", PROMPT_PIPELINE="plain",
                  LORA_STACK="core", DURATION_HEAD=None, ROUTED=()
  manifest.py     widgets, weights, canvas, capabilities, prompt block
  still.py        constants + plan/max_refs/require_support/emit_graph/
                  compile_still/emit_still
  caption.py      edit-caption wrapper (§7.1); reuses ideogram4.magic.tidy
```

Move shared code rather than duplicating it:

- `ideogram4.still.sigmas` gets an `alpha` parameter (default 0.5, so 4.0
  is unchanged). Put it somewhere both can import, e.g.
  `families/ideogram4/schedule.py`, re-exported from `ideogram4.still` so
  existing tests keep passing.
- `ideogram4.magic.tidy` / `canonical` stay where they are, and
  `ideogram46` imports them. The t2i caption schema is the same model's.

## 6. `still.py`

### 6.1 Constants

```
ARCH = "ideogram46"
FIELDS = ("model", "clip", "vae", "magic_lora")   # magic_lora optional
VAE_KIND = "flux2"
CLIP_TYPE = "ideogram4"
TAKES_REFS = True
REFS_NOUN = ("picture", "pictures")
REFS_CITATION = "image {n}"        # check the exact casing against prompting.md (§10)
EDITS_FIRST_REF = True
REF_GRID = 32
REF_MAX_PIXELS = 4096 * 4096
REF_TOKEN_BUDGET = 20480
STEPS = 12; MU = 1.25; STD = 2.25; ALPHA = 0.25
CFG = 1.0; SAMPLER = "euler"
```

### 6.2 References and the budget (`max_refs`)

Use `max_refs(data)` (Flux 3 Klein already has the hook). Here it returns a
count derived from the budget, not a constant:

- Resize each picture the way upstream does: downscale (never upscale) to
  ≤ `REF_MAX_PIXELS`, keep the aspect, and floor both sides to /32. Then
  check 256–8192 per side and ≤ 6:1. Refuse an out-of-bounds picture with a
  message naming the picture and the rule. Don't let core's `ValueError`
  surface mid-render.
- Each picture costs `(w/32)·(h/32)` tokens. Sum them in order. When the
  sum would pass 20,480, refuse with a message that names the budget and
  says how many pictures fit at their current size.
  - Worked numbers for the message and docs: one 4096² picture is 16,384
    tokens. Five 2048² pictures are exactly 20,480.
- **Downscaling past the cap** (to fit more pictures) is a choice, not a
  default. Offer it as a pack-side option only if the bench shows it holds
  up (§10). The default is upstream's behaviour: fit to the per-picture
  cap and refuse past the budget.
- The resize happens in-graph (`ImageScale` to the computed w×h, lanczos),
  so the payload carries the target sizes and the compile does the
  arithmetic without ComfyUI. This mirrors how Qwen 2.1 carries
  `ref_resolution`.

### 6.3 `require_support()` and the checkpoint guard

- Refuse a core that lacks `Ideogram46Snapback` in
  `nodes.NODE_CLASS_MAPPINGS`. That node and the scheduler's `alpha` input
  landed together. Message: "This ComfyUI does not know Ideogram 4.6 yet…
  update and restart."
- **Checkpoint guard:** read the safetensors header of the `model` file
  (the way `vaekind` reads the VAE's) and require a `ref_latent_proj.*` key
  (check the exact prefix against a real file: the Comfy repack may carry
  a `model.diffusion_model.` prefix). If it's missing: "That's an Ideogram
  4.0 checkpoint. It ignores pictures. Pick `ideogram_4.6_*` or switch the
  model pill to Ideogram 4.0." GGUF headers need the same check through
  the GGUF metadata.
  - Do the reverse too: the 4.0 family should refuse a 4.6 checkpoint.
    Otherwise it would run 4.6 under 4.0's schedule and dual-CFG row, and
    the output would be off with nothing on screen saying why.

### 6.4 `emit_graph`

Over the shared prologue's loaders (`render_image.emit`):

```
positive  = CLIPTextEncode(clip, payload.prompt)          # clip WITHOUT the magic LoRA
for each picture i (in order):
    img_i   = ImageScale(picture_i, w_i, h_i, "lanczos", crop="disabled")
    lat_i   = VAEEncode(img_i, vae)
    positive = ReferenceLatent(positive, lat_i)
guider    = CFGGuider(model, positive, ConditioningZeroOut(positive), cfg=1.0)
            # or BasicGuider(model, positive): pick whichever the shared helpers
            # already use for cfg-1 families; at cfg 1 the negative is never evaluated
sigmas    = Ideogram4Scheduler(steps, W, H, mu=1.25, std=2.25, alpha=0.25)
latent    = EmptyFlux2LatentImage(W, H)                    # also when editing in place:
                                                           # the picture arrives as a reference
[denoise < 1 → SplitSigmasDenoise, as on 4.0]
sampled   = SamplerCustomAdvanced(RandomNoise(seed), guider, KSamplerSelect(sampler), sigmas, latent)
image     = VAEDecode(sampled, vae)
[editing in place and snapback on →
    image = Ideogram46Snapback(image, reference=picture_1_original, change_threshold=15,
                               blur=8, feather=60, shade_match=True)]
→ shared tail (save, neural/screens hooks)
```

Notes:

- **Canvas when editing in place:** W×H is Picture 1's original size
  floored to /32. Snapback's reference input gets the *unresized* Picture
  1, because core resizes the /32 render back to the reference size before
  comparing. So the saved file is Picture 1's exact size, which is what
  the stage card should show.
- **Snapback needs a decode-side hook.** Today `render_image.emit_tail`
  takes the sampled latent. Add an optional family hook (e.g.
  `family.post_decode(graph, image, payload)`) that the tail calls between
  decode and save. Default is a no-op, so other families don't change. The
  neural/screens requests must still see the snapped image.
- **No `ModelSamplingAuraFlow`, no `CFGOverride`, no dual guider.** The
  detected `sampling_settings` (shift 1.0) are right, and the shape lives
  entirely in the scheduler.
- **LoRAs:** the core stack on `model`. No uncond slider
  (`"lora": {"uncond": False}` or omitted).
- **Seed:** add `ideogram46` to the edit families whose sampler seed is
  derived from the seed widget *and* the attached pictures ("Editing a
  picture you just rendered", `docs/families.md`).

## 7. Prompting

### 7.1 Without the magic prompt

Like 4.0, the DiT reads JSON captions. Plain prose risks the "blocked by
safety filter" card.

- **No pictures:** reuse 4.0's `format_prompt` (prose → minimal
  `compositional_deconstruction` caption), via import.
- **With pictures:** wrap prose into the *instruction caption* the edit
  path was trained on. Core's magic-prompt node fixes the key order:
  `{"instruction_caption": {"high_level_instruction", "content_change_instructions",
  "content_that_stay_the_same", "style_change_instructions",
  "style_that_stay_the_same"}}`, with list entries of `{"type", "desc"}`.
  The minimal wrapper puts the prose in `high_level_instruction` and one
  `content_change_instructions` entry. **Before writing it, read
  `docs/prompting.md#json-caption-schema` in `ideogram-oss/ideogram4.6`
  for the allowed `type` values and which lists may be empty.** Don't
  invent a `type`.
- A prompt that already starts with `{` and parses as either schema is used
  as written, only reordered (`tidy`, plus an instruction-caption
  equivalent using core's `INSTRUCTION_KEYS`).
- Picture citations: the pack's `@` handles compile to `image N`
  (`REFS_CITATION`).

### 7.2 The magic prompt switch

Core's `Ideogram46MagicPrompt` does the whole job locally: the Qwen3-VL
encoder plus the magic-prompt LoRA, with Ideogram's trained system prompts
for both t2i and edit, and the references read as images. Use it rather
than porting 4.0's vendored `v1.txt` path (`ideogram4/magic.py`), which
has no edit mode.

- In-graph: `LoraLoader` (clip only, strength 1) on the loaded encoder →
  `Ideogram46MagicPrompt(clip_with_lora, prompt, images=…, seed)` →
  caption string → `CLIPTextEncode` on the **un-LoRA'd** clip. Core's
  tooltip is explicit about encoding without the LoRA. Without pictures,
  pass `width`/`height` so the caption is framed for the canvas.
- **The caption must not change on a reseed.** This pack's rule is that a
  retake on a new seed is the same caption. So the magic prompt's `seed`
  is *not* the sampler seed. Derive it from the prompt text + picture
  identities, or let the user pin it. Also surface the generated caption
  (write it into the render's metadata/sidecar, and show it like 4.0's
  chat caption) so it can be copied back into the prompt box and frozen.
- The `magic_lora` weight slot is optional. With the switch on and no file
  picked, refuse by name ("pick
  `qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16`") rather than skipping
  the expansion.
- Chat room: the family declares `"magic": True`. When the switch is on in
  the chat for this family, the chat's action carries the prose and the
  render does the expansion in-graph, unlike 4.0, where the chat's LLM
  writes the caption. That is the one behavioural difference from 4.0's
  magic path. Note it in `tools.md`.

## 8. Manifest

`manifest.py`, modelled on `ideogram4/manifest.py` and
`flux3klein/manifest.py`:

- `widgets`: `steps` (default 12), `cfg` (default 1.0, documented as "no
  CFG; raise only to experiment"), `sampler_name` (default `euler`),
  `snapback` (bool, default on; shown only while editing in place). If
  §10 says the threshold matters, add `snapback_threshold` as an advanced
  slider (0–255, default 15).
- `weights`: `model` (hints `ideogram_4.6`, `ideogram4.6`, `Ideogram-4.6`,
  gguf ok), `clip` (hint `qwen3vl_8b`, gguf ok; help text: "the same file
  Ideogram 4.0 loads"), `vae` (hint `flux2`), `magic_lora` (optional,
  hint `ideogram_4.6_magic_prompt`).
- `canvas`: the shared image constants, clamped to this model: 256–8192
  per side, max pixels 4096², ratio ≤ 6:1, multiple 16 for t2i. The edit
  path overrides to Picture 1's /32 floor as in §6.4.
- `capabilities`: `refine: False, face: False, audio: False, seams: False`,
  `init_image` as 4.0, `lora: {}`, no `turbo`, `snapback: True`.
- `prompt`: `pipeline: "plain"`, `ordinal: "image N"`, `max_refs`:
  serve the budget-derived ceiling the UI can show ("pictures fit by size,
  ~21 MP in all"), `magic: True`.

## 9. Docs and changelog

- `docs/families.md`: add a row to the table ("Ideogram 4.6 | stills |
  several, up to ~21 MP in all; click the first to edit it in place") and
  a section in the house voice: what it is, references by budget, snapback
  and when to turn it off, 12 steps no CFG, magic prompt runs locally,
  licence note (non-commercial weights; commercial use allowed under US$1M
  annual revenue, including affiliates and the client you work for; hosted
  service needs a separate agreement). Add it to the "Editing a picture you
  just rendered" list.
- Change the 4.0 section's "No references" bullet to point at 4.6: "switch
  the model pill to Ideogram 4.6".
- 4.0's `REFS_REFUSAL` names Ideogram 4.6 first among the alternatives.
- `docs/models.md`: a section with the file table from §3 (and the gated-
  repo note).
- `CHANGELOG.md`: an entry in the existing style.
- `locales/ko/nodeDefs.json`: only if any new node-facing strings appear
  (none expected; the family is manifest-driven).

## 10. Bench before merge (things to measure, not assume)

On the dual-3090 box, bf16 or fp8 on one card:

1. **Sampler:** upstream doesn't name a solver. Compare `euler`, `res_2m`
   and `dpmpp_2m` at 12 steps on three prompts (text-heavy poster,
   portrait, product edit). Keep `euler` unless another is clearly cleaner
   (4.0 needed `res_2m` + shift to avoid the refusal card, so check that
   card doesn't appear on 4.6 at the defaults).
2. **Citation casing:** "image 1" vs "Image 1" vs "<image1>" on a
   two-picture combine. Use what `prompting.md` says. If it says nothing,
   go with whatever the bench shows the model follows.
3. **Minimal instruction caption** (§7.1) vs magic-prompt caption on five
   edits. If the minimal one triggers the refusal card or ignores the
   instruction, make the magic switch default-on for edits and say so in
   the docs.
4. **Snapback defaults** on a 10-step multi-turn edit chain (re-attach
   the output each time): drift with snapback on vs off.
5. **Over-budget downscale** (§6.2): do eight pictures squeezed into
   20,480 tokens still work as references? Decides whether the option
   ships.
6. **Wall clock and VRAM** at 2K and 4K, with 0 / 1 / 4 pictures, to put
   real numbers in the docs.
7. When Comfy-Org publishes an official 4.6 template, diff it against
   `emit_graph` and align with it where it differs.

## 11. Tests

Pure suites (no ComfyUI), alongside the existing ones:

- `test_ideogram46_graph.py`: golden graph for t2i, a 2-picture combine,
  and edit-in-place (with and without snapback, with and without the
  magic switch). Assert: no `DualModelGuider`/`CFGOverride`/
  `ModelSamplingAuraFlow`; scheduler gets `alpha=0.25`; the
  `ReferenceLatent` order matches picture order; the magic node's clip is
  the LoRA'd one and the encoder's isn't.
- `test_ideogram46_refs.py`: resize arithmetic (downscale only, /32
  floor, 6:1 and 256–8192 refusals), token sums, budget refusal message,
  the 1000×750 → 992×736 edit canvas.
- `test_ideogram46_guard.py`: header check accepts a fake 4.6 header,
  refuses a 4.0 one (and vice versa for the 4.0 family).
- `test_ideogram46_caption.py`: prose → t2i caption, prose → instruction
  caption, pasted JSON of either schema kept and reordered.
- Magic seed: the same prompt + pictures with a different sampler seed
  gives the same magic seed.
- Extend the existing family-wide suites that enumerate families
  (`test_family_select`, `test_family_leaks`, `test_declared_row`,
  `test_prestage_*`, `test_vaekind`, `test_aspect_grid`,
  `test_headless`, `test_presets`, `test_still_row_switch`): they should
  pick the new family up through the registry walk. Fix any that hard-code
  family lists.
- `ideogram4`'s existing tests must pass unchanged after the `sigmas`
  move.

## 12. Sequencing

1. Shared helpers: `sigmas(alpha=)` move, `post_decode` hook in
   `emit_tail` (no-op default). Tests green.
2. `declare.py` + `manifest.py` + `still.py` t2i path + guard. Golden t2i.
3. References + budget + edit in place + snapback. Goldens.
4. Captions (§7.1), then the magic switch (§7.2) incl. the seed rule.
5. Docs, changelog, 4.0 refusal text.
6. Bench (§10), adjust defaults, record findings in a §12.x subsection
   here like the Director spec does.

## 13. Not in v1

- Masked inpainting. Hosted 4.6's Precise Edit mask lives in systems the
  open release doesn't include. Snapback's optional `mask` input is
  "areas that always keep the edited pixels", not an inpaint mask. Revisit
  if a bench shows mask + snapback is useful with the existing Mask tool.
- A turbo pill (no 4.6 distillation LoRA published yet).
- LoRA training integration (upstream ships a diffusers example in
  `examples/lora_training`).
- Using 4.6 as a refine/edit backend for video families' frames (Picture
  1 = the last frame of a shot). It works through the pre-stage already,
  so it needs no special wiring. Worth a line in the docs.

## 14. Open questions

- Exact `type` values and the optional/required lists in the instruction
  caption (needs `prompting.md`).
- Whether the Comfy repack's state-dict prefix differs from upstream's
  (affects the header guard's key).
- Whether the int8 "convrot" files need anything beyond the stock loader
  (check they load through `UNETLoader`/`CLIPLoader` as-is).
