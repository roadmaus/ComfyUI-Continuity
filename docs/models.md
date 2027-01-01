# Model downloads

Nothing is bundled and nothing is fetched at runtime. You put files where
ComfyUI already looks and pick them on the node's **weights** pill. If a render
needs a file it doesn't have, it is refused before the queue starts, and the
message names the field and the folder.

A few notes that apply everywhere:

- Pick **one** weight per slot. The quantizations in a repo (`bf16`,
  `fp8_scaled`, `int8_convrot`, `nvfp4`) are alternatives, not a set. `bf16` is
  the reference, the others trade memory for quality.
- `fp8` only speeds up sampling on cards with hardware fp8 matmul (RTX
  40-series and later). On older cards it still saves memory.
- GGUF files work if [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) is
  installed. Drop the `.gguf` in the same folder and pick it like any other
  file.
- With [ComfyUI-MultiGPU](https://github.com/roadmaus/ComfyUI-MultiGPU)
  installed, each checkpoint, text encoder and VAE row in the weights popover
  gets a device pill, on the video node and the pre-stage alike. Putting the
  text encoder on a second card leaves the first one to the DiT. With nothing
  pinned, everything loads where ComfyUI would put it.
- If a long render dies with a `HostBuffer.read_file_slice` CUDA OOM, start
  ComfyUI with `--disable-dynamic-vram`
  ([ComfyUI#15255](https://github.com/Comfy-Org/ComfyUI/issues/15255)).

All folders below are under `ComfyUI/models/`.

## MiniMax H3 (video with sound)

From [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3):

| Slot | File | Folder |
|---|---|---|
| FL2VA checkpoint | `minimax_h3_fl2va_*.safetensors` | `diffusion_models` |
| Ref2VA checkpoint | `minimax_h3_ref2va_*.safetensors` | `diffusion_models` |
| Text encoder | `qwen3vl_32b_minimax_h3_*.safetensors` | `text_encoders` |
| Video VAE | `minimax_h3_video_vae_fp16.safetensors` | `vae` |
| Audio VAE | `minimax_h3_audio_vae_fp32.safetensors` | `vae` |

You need both checkpoints: H3 routes between them based on what you attach.
The same repo carries the turbo distillation LoRAs under `loras/`; the turbo
switch on the sampler row finds them there.

The pre-stage has two MiniMax choices. **MiniMax H3 Still** draws one frame
with these same files (one checkpoint, the encoder and the video VAE) and
needs nothing else. **MiniMax H3 Image** is a different model: see
[MiniMax H3 Image](#minimax-h3-image-stills-drawn-edited-or-inpainted).

Optional: [`taeh3.safetensors`](https://github.com/madebyollin/taehv/blob/main/safetensors/taeh3.safetensors)
in `vae_approx`, together with
[ComfyUI-KJNodes](https://github.com/kijai/ComfyUI-KJNodes), gives H3 a properly
decoded live preview. Without either, every render still previews in the node:
the pack draws a rougher latent2rgb picture itself, whatever ComfyUI's own
preview setting says.

Optional: a **guide LoRA** for the sampler row's guide pill — a file trained
with the source clip as an aligned guide. Alissonerdx's
[Minimax-H3-ComfyUI](https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI)
carries `minimax_h3_lms_v1.0_r64.safetensors` (a sharpener) and
`minimax_h3_style_transfer_v1.0_r64.safetensors` under `loras/`; both go in
`models/loras` and both were trained against Ref2VA.

<a id="the-swap-bench"></a>
Optional: the **Swap bench** runs on the Ref2VA checkpoint, the text encoder and
the video VAE above. It takes the files of the shot it is opened from. The LoRAs
go in `models/loras`; the turbo is what the swap LoRA's author runs it with, and is
not needed if you swap on your shot's own settings:

| What | File | From |
|---|---|---|
| Character Swap v1.1 | `minimax_h3_character_swap_v1.1_ref2va_fro.safetensors` | [Alissonerdx/Minimax-H3-ComfyUI](https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI) |
| 8-step turbo | `minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors` | [drbaph/MiniMax-H3-Turbo-Lora-ComfyUI](https://huggingface.co/drbaph/MiniMax-H3-Turbo-Lora-ComfyUI), under `experimental/` |

Clicking on somebody also needs a SAM 3 checkpoint in `models/checkpoints`;
without one you type who is meant. No language model is needed. The swap LoRA has a licence of its own, the *BFS Character Swap
License*: films may be commercial, organisations above its revenue threshold
have to credit it, and it may not be offered through a hosted service. Read it
before you use it for work. This pack links to the file and does not ship it.

Optional: a **trained latent upscaler** for the resolution pill's two passes.
LBH-123-AI's
[Minimax_h3_latent_Upscaler](https://huggingface.co/LBH-123-AI/Minimax_h3_latent_Upscaler)
(`minimax_h3_latent_upscaler_3d_fp16.safetensors`, 691 MB) goes in
`models/latent_upscale_models`. Pick it under the node's weights control, then
switch the resolution popover's *drawn up by* to **trained**: the refine pass
draws the first pass up with it instead of bicubic, and holds a face at a
lighter refine (0.30, 3 steps) than bicubic can. Nothing changes without it.

Optional: a **VDN-H3 stage** for the sampler row's VDN pill. A stage is a
directory, not a file, and it goes under `models/vdn/` with its layout intact
(`model_spec.json`, `linear_branch/`, `adapters/`). The bf16 release is
[OpenVDN/vdn-minimax-h3](https://huggingface.co/OpenVDN/vdn-minimax-h3)
(`stage-dmd-step-250/` is the 8-step model, `stage-b-step-2000/` the 50-step
one); the INT8 ConvRot repack of the 8-step stage at
[drbaph/vdn-minimax-h3-int8-convrot-comfyui](https://huggingface.co/drbaph/vdn-minimax-h3-int8-convrot-comfyui)
is half the size with identical output and is the one to take on 24 GB and
below:

```bash
hf download drbaph/vdn-minimax-h3-int8-convrot-comfyui --local-dir ComfyUI/models/vdn/vdn-minimax-h3-int8-convrot-comfyui
```

The directory name is what the pill lists. A stage is branch weights and two
adapters over the H3 checkpoints you already have, not a base of its own, and
the weights are under the MiniMax H3 Community License — read it first.

## LTX 2.5 (video with sound)

From [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5):

| Slot | File | Folder |
|---|---|---|
| Transformer | `ltx-2.5-22b-distilled-transformer-*.safetensors` | `diffusion_models` |
| Text encoder | `gemma4-12b-with-proj-ltx-2.5-*.safetensors` | `text_encoders` |
| Video VAE | `ltx-2.5-video-vae-bf16.safetensors` | `vae` |
| Audio VAE | `ltx-2.5-audio-vae-bf16.safetensors` | `vae` |

Optional files, each unlocking one control:

| Unlocks | File | Folder |
|---|---|---|
| The seconds pill's **auto** | `ltx-2.5-duration-head-bf16.safetensors` | `model_patches` |
| The resolution pill's **two passes** | `ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors` | `latent_upscale_models` |
| **ReDetail** | [LTX-2.5-22b-IC-LoRA-Pixel-Spatial-Upscaler](https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Pixel-Spatial-Upscaler) | `loras` |
| References | [LTX-2.3-22b-IC-LoRA-Ingredients](https://huggingface.co/Lightricks/LTX-2.3-22b-IC-LoRA-Ingredients) | `loras` |

About that last row: citing a reference on LTX 2.5 needs the Ingredients
IC-LoRA, which is what makes a reference sheet mean anything to the
transformer. Lightricks hasn't released a 2.5 Ingredients yet, so use the 2.3
one. Most 2.3 IC-LoRAs load and work on 2.5, and that file is what this pack
was built and tested against. A shot with no references never asks for it.

## MAGI-2 (video with sound)

Experimental, and for non-commercial use only. Read
[what the licence says](families.md#magi-2) first.

Install [ComfyUI-MAGI2-Mamad](https://github.com/mamad8c/ComfyUI-MAGI2-Mamad)
2.9.8 or newer. It needs ComfyUI 0.50, a PyTorch build for CUDA 12.8 or newer and
an NVIDIA driver from 580 on. Its *Load Model* node has a **Download** button that
fetches everything below, 134 GB in all. Continuity never downloads any of it.

| Slot | File | Folder |
|---|---|---|
| MAGI-2 model | `magi2_qtip_15_mix.safetensors` (113 GB) | `diffusion_models` |
| Text encoder | `qwen3.5_27b_w4a8_int.safetensors` (18.3 GB) | `text_encoders` |
| Video VAE | `wan2.2_vae.safetensors` (1.4 GB) | `vae` |
| Sound decoder, no slot | `ear_vae.pyt` (0.6 GB) | `magi2` |

Put the model on your fastest SSD, since weights that don't fit in RAM are read
from it during the render. The sound decoder has no row in the weights popover
because the pack opens it by name, but a render is refused without it.

The model has to be a single safetensors file. Weights split over a folder and
GGUF versions of the model can't be picked. There is no precision row and no
device pin, as the pack decides how the weights are loaded. **RAM limit** on the
sampler row caps what ComfyUI may use in all, and is worth setting if the
computer gets sluggish during a render.

LoRAs go in `loras` as usual.

## Krea 2 (stills)

From [Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2):

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `krea2_raw_*.safetensors` | `diffusion_models` |
| Turbo checkpoint | `krea2_turbo_*.safetensors` | `diffusion_models` |
| Text encoder | `qwen3vl_4b_*.safetensors` | `text_encoders` |
| VAE | `qwen_image_vae.safetensors` | `vae` |

### References: Krea 2 Edit V2

Krea 2 follows an attached picture by itself: its text encoder sees it, which is
enough to edit a scene or carry over a jacket, though details shift. An edit
LoRA keeps closer to the picture. The pack knows the two
[Krea 2 Edit V2](https://huggingface.co/conradlocke/krea2-identity-edit)
LoRAs by name and wires them as they were trained. Pick any other
edit LoRA on the reference adapter pill, and it goes through ComfyUI's own
reference input, in the layout ai-toolkit trains; one trained there with
`kv_cache` on may follow the pictures less well. A checkpoint with `edit` in its
filename goes the same way. In `loras`:

| LoRA | File | What it does |
|---|---|---|
| Identity Edit | `krea2_identity_edit_v2.safetensors` | Puts the person in a photo somewhere new: scene, pose, outfit, light |
| General Edit | `krea2_general_edit_v2.safetensors` | Changes a picture by the instruction: remove, recolour, relight, backgrounds, text |

The `_r128` and `_r64` low-VRAM cuts work the same. Use one per task: the two
together at full strength render noise, so the pre-stage refuses that and
suggests about 0.6 each. The v1 and v1.1 files were trained on an older
reference geometry and are read on that one.

Nothing else to install: the nodes the LoRAs were trained with
([ComfyUI-Krea2Edit](https://github.com/lbouaraba/comfyui-krea2edit), 2.0.0)
are built into the pack.

- **Trained on one or two pictures.** You can attach more, with less certain
  results. The first is the scene and the last the person. The prompt cites them as `image 1` and `image 2`, the way the
  model card writes them.
- **Placement and likeness** sit beside the adapter pill. *Beside* keeps who
  the person is and lets the photo's framing go; *pinned* keeps the layout, for
  edits and face-locked portraits. Likeness is how hard the render holds to the
  picture. Both start at the card's numbers for the LoRA: Identity Edit beside
  at 2 (2.5 with a scene, the scene pinned), General Edit pinned at 4.
- **Edit in place** works with any of them, best with General Edit: click
  the first picture's label and the canvas becomes that picture.
- **Turbo at 8 steps** is the card's fast path for both. Removals need RAW;
  Turbo tends to redraw what it was asked to remove (the card's row is 20 steps at cfg 3).
- **Stay at 2 MP or under** with references attached; the LoRAs were not trained
  past it.

The weights are free for personal and non-commercial use; commercial use
needs a licence from their author. See the model card.

## Ideogram 4.0 (stills)

From [Comfy-Org/Ideogram-4](https://huggingface.co/Comfy-Org/Ideogram-4):

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `ideogram4_*.safetensors` | `diffusion_models` |
| Unconditional checkpoint (optional) | `ideogram4_unconditional_*.safetensors` | `diffusion_models` |
| Text encoder | `qwen3vl_8b_*.safetensors` | `text_encoders` |
| VAE | `flux2-vae.safetensors` | `vae` |

## Ideogram 4.6 (stills, drawn or edited from pictures)

From [ideogram-ai/Ideogram-4.6-dev-Comfy](https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy)
(gated: accept the licence on the page first):

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `ideogram_4.6_bf16.safetensors` or `ideogram_4.6_int8_convrot.safetensors` | `diffusion_models` |
| Text encoder | `qwen3vl_8b_bf16.safetensors` or `qwen3vl_8b_int8_convrot.safetensors` | `text_encoders` |
| VAE | `flux2-vae.safetensors` | `vae` |
| Magic-prompt LoRA (optional) | `qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors` | `loras` |

The text encoder and the VAE are the same files Ideogram 4.0 loads. The
magic-prompt LoRA is only read with the magic prompt switched on. Community
fp8, nf4 and GGUF builds of the checkpoint work in the same slot. The
checkpoint is checked by its header: an Ideogram 4.0 file here is refused,
and so is a 4.6 file in the Ideogram 4.0 slot. Needs ComfyUI v0.48 or newer.

## Qwen Image Edit (stills, edited from a picture)

From [Comfy-Org/Qwen-Image-Edit_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI):

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `qwen_image_edit_2511_*.safetensors` (or `2509`) | `diffusion_models` |
| Text encoder | `qwen_2.5_vl_7b_*.safetensors` | `text_encoders` |
| VAE | `qwen_image_vae.safetensors` | `vae` |

The turbo pill wants a
[Lightning LoRA](https://huggingface.co/lightx2v/Qwen-Image-Edit-2511-Lightning)
in `loras`, matched to the edition of your checkpoint. There is no distilled
checkpoint for this family; the LoRA is the whole speed axis. The VAE is the
same file Krea 2 loads.

## Flux 2 Klein (stills, edited from a picture)

Published by [Black Forest Labs](https://huggingface.co/black-forest-labs) at
two sizes: 4B (Apache 2.0) or 9B (non-commercial).

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `flux-2-klein-base` (4B or 9B) | `diffusion_models` |
| Turbo checkpoint | the 4-step distilled file, same sizes | `diffusion_models` |
| Text encoder | `qwen_3_4b` or `qwen_3_8b`, matched to the checkpoint size | `text_encoders` |
| VAE | `flux2-vae.safetensors` | `vae` |

The VAE is the same file Ideogram loads. The turbo pill swaps in the distilled
checkpoint; there is no turbo LoRA for this family.

## Flux 3 Klein (stills, drawn or edited from pictures)

Published by Black Forest Labs as
[black-forest-labs/flux-3-image-klein](https://huggingface.co/black-forest-labs/flux-3-image-klein)
(gated: accept the license on the page first).

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `model.safetensors` (BF16), or `variants/fp8r/` / `variants/nvfp4/` | `diffusion_models` |
| Text encoder | `qwen3vl_4b` (the same file Krea 2 loads) | `text_encoders` |
| VAE | `flux2-vae.safetensors` | `vae` |

BFL names the checkpoint `model.safetensors`. Rename it to something like
`flux-3-image-klein-bf16.safetensors` so it can be told apart and the picker
finds it. BFL's `text_encoder/` folder and `ae.safetensors` are the stock
Qwen3-VL 4B Instruct and the Flux 2 VAE, so the single-file encoder Krea 2
uses and `flux2-vae.safetensors` work.

## Qwen Image 2.1 (stills, drawn or edited from pictures)

Published by [Comfy-Org/Qwen-Image-2.1](https://huggingface.co/Comfy-Org/Qwen-Image-2.1)
(also on [ModelScope](https://modelscope.cn/models/Comfy-Org/Qwen-Image-2.1)).

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `qwen_image_2.1_bf16.safetensors` or `qwen_image_2.1_int8_convrot.safetensors` | `diffusion_models` |
| Text encoder | `qwen3vl_8b_bf16.safetensors` or `qwen3vl_8b_int8_convrot.safetensors` | `text_encoders` |
| VAE | `qwen_image_2.1_vae_bf16.safetensors` | `vae` |
| ControlNet branch (optional) | [`Qwen-Image-2.1-Fun-Controlnet-Union.safetensors`](https://huggingface.co/alibaba-pai/Qwen-Image-2.1-Fun-Controlnet-Union) | `model_patches` |

The ControlNet branch is about 7 GB and is loaded only when a guide is on the
still. It goes in `model_patches`, not `controlnet`: ComfyUI loads it as a
model patch. Your ComfyUI has to be from late September 2026 or newer to load it.

The text encoder is the same Qwen3-VL 8B file Ideogram 4.0 loads. The VAE is
2.1's own — not the `qwen_image_vae` file Qwen Image Edit and Krea 2 decode
with, which sits one row away in the picker and is refused by name. One
checkpoint draws and edits; the turbo pill takes a Lightning LoRA when one is
published for 2.1, and refuses to engage until then.

## MiniMax H3 Image (stills, drawn, edited or inpainted)

Published by [Comfy-Org/MiniMax-H3-Image](https://huggingface.co/Comfy-Org/MiniMax-H3-Image).
Needs ComfyUI 0.45 or newer.

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `minimax_h3_image_pruned_bf16.safetensors`, `..._int8_convrot` or `..._w4a8` | `diffusion_models` |
| Text encoder | `qwen3vl_32b_minimax_h3_*.safetensors` | `text_encoders` |
| VAE | `minimax_h3_image_vae_fp16.safetensors` | `vae` |

The text encoder is the same file MiniMax H3 video loads, from
[Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3). The VAE is
the image model's own: H3's video VAE will not decode these latents, and is
refused by name if picked. The checkpoints are about 40 GB (bf16), 21 GB
(int8) and 12.5 GB (w4a8).

## MiniMax H3 Still (stills from the video model)

The files MiniMax H3 already uses, from
[Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3).

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `minimax_h3_fl2va_pruned_*.safetensors` (a Ref2VA file also works) | `diffusion_models` |
| Text encoder | `qwen3vl_32b_minimax_h3_*.safetensors` | `text_encoders` |
| VAE | `minimax_h3_video_vae_fp16.safetensors` or `..._int8_convrot` | `vae` |

The VAE is the *video* one. The MiniMax H3 Image VAE and the experimental
single-image VAE are the wrong files here and are refused by name. For turbo,
`minimax_h3_turbo_v4_step600_ema.safetensors` from
[larryvrh/MiniMax-H3-Turbo-Lora](https://huggingface.co/larryvrh/MiniMax-H3-Turbo-Lora)
goes in `loras`; a turbo-merged H3 checkpoint goes in the checkpoint slot and
needs no LoRA.

## MOSS-Image (stills)

Published by [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image).

| Slot | File | Folder |
|---|---|---|
| Checkpoint | `moss_image_sft_bf16.safetensors` or `moss_image_sft_int8_convrot.safetensors` (or the `base` pair) | `diffusion_models` |
| Text encoder | `qwen3.5_9b_int8_convrot.safetensors` or `qwen3.5_9b_w4a8_gptq.safetensors` | `text_encoders` |
| VAE | `flux2-vae.safetensors` | `vae` |

SFT is the fine-tuned model and the one to start with. Base is the model
before fine-tuning, which is better for training LoRAs on. The VAE is the
same file Klein and Ideogram load.

Community repacks of the checkpoint (such as Abiray's INT8 ConvRot) load
fine, and so does their VAE. Some of their text encoders do not: they are
saved without the `model.` key prefix that ComfyUI's loader uses to recognise
Qwen3.5, and they only load through the third-party MOSS-Image plugin. The
pack names the file and refuses it before anything loads; use Comfy-Org's
encoder instead. The 8-step "turbo" and DMD checkpoints need the same plugin's
sampler and are not offered.

## Cutouts and the faces pass

| For | File | Folder |
|---|---|---|
| One-click cutouts | [`birefnet.safetensors`](https://huggingface.co/Comfy-Org/BiRefNet) | `background_removal` |
| Click-to-select cutouts, the faces pass, and the Matte tracing | [`sam3.1_multiplex_fp16.safetensors`](https://huggingface.co/Comfy-Org/sam3.1) | `checkpoints` |

BiRefNet mattes the most prominent subject with no clicks, which is enough for
a picture with one subject in it. SAM 3 is for saying which subject you mean,
and it is also the file the per-frame faces pass and the ControlNet bench's
Matte tracing need.

## The Refine button

Any Qwen3-VL 4B or 8B in `text_encoders`, for example
`qwen3vl_4b_bf16.safetensors`, or any Qwen3.5 (0.8B to 27B) that ComfyUI
loads as a text encoder. If you already have Krea 2 or Ideogram 4.0
installed, you're done: their text encoders are those exact files.

H3's own 32B encoder is not a candidate. It is truncated and has no head to
decode text with, and the picker says so if you choose it.

Or skip the file: Refine can point at any OpenAI-compatible server instead.
See [the-node.md](the-node.md#refine).

## The ControlNet bench

The five arithmetic tracings need nothing. Depth and Pose run a model:

| Tracing | File | Folder |
|---|---|---|
| Depth | any Depth Anything 3 model | `geometry_estimation` |
| Pose | `sdpose_wholebody_fp16.safetensors`, plus any SD 1.5 VAE | `checkpoints`, `vae` |

Matte uses the SAM 3 checkpoint from the cutouts table above.

## The upscale bench

| Backend | File | Folder |
|---|---|---|
| Sharpen | any GAN upscaler spandrel loads (`RealESRGAN_x4plus`, `4x-UltraSharp`, DAT, SwinIR, SPAN) | `upscale_models` |
| Restore | `seedvr2_3b_int8_convrot.safetensors` and `seedvr2_ema_vae_fp16.safetensors` (from Comfy-Org/SeedVR2) | `diffusion_models`, `vae` |
| Refine (DLSS 5) | `dlssnr-small-weights-logical.safetensors` and `dlssnr-weights-logical.safetensors`, extracted on the settings page from your own `nvngx_dlssnr.dll` — see below | `dlss` |

## Image to 3D

The tool says which of these are missing and links each one. The folder is
under `models/`.

| File | Folder | Needed for |
|---|---|---|
| `pixal3d_int8_convrot.safetensors` | `diffusion_models` | Pixal3D from one picture |
| `pixal3d_multiview_int8_convrot.safetensors` | `diffusion_models` | Pixal3D from several views (also used for one picture when it is the only Pixal3D file) |
| `trellis_2_int8_convrot.safetensors` | `diffusion_models` | TRELLIS.2 |
| `trellis_2_shape_vae_bf16.safetensors` | `vae` | every build |
| `trellis_2_texture_vae_bf16.safetensors` | `vae` | a surface other than Shape only |
| `dino_v3_L_naf_fp32.safetensors` | `clip_vision` | every build |
| `moge_2_vitl_normal_fp16.safetensors` | `geometry_estimation` | Pixal3D from one picture (the camera estimate) |
| `birefnet.safetensors` | `background_removal` | Background: Remove it |

All of them are on Comfy-Org's Hugging Face pages (Pixal3D, TRELLIS.2, MoGe
and BiRefNet). See [tools.md](tools.md#image-to-3d).

## The Dataset bench

Writing captions uses the model chosen for [the Refine button](#the-refine-button). To write down what is heard in clips
and recordings, for MiniMax H3 only, the bench needs MOSS-Audio 4B from
[OpenMOSS-Team/MOSS-Audio-4B-Instruct](https://huggingface.co/OpenMOSS-Team/MOSS-Audio-4B-Instruct) (Apache 2.0,
10.4 GB). Make the folder `moss-audio-4b` yourself; the other files on that page are not needed.

| File | Folder |
|---|---|
| `model-00001-of-00003.safetensors` | `audio_encoders/moss-audio-4b` |
| `model-00002-of-00003.safetensors` | `audio_encoders/moss-audio-4b` |
| `model-00003-of-00003.safetensors` | `audio_encoders/moss-audio-4b` |

It needs a recent ComfyUI. Without it everything else works, and you can type in what is heard.

Masking a picture by a click uses the SAM 3 checkpoint from the cutouts table above, and **Main subject** its BiRefNet. The
brush needs neither. See
[tools.md](tools.md#dataset-bench).

## Splats

The tool says which of these are missing and links each one. The folder is
under `models/`. Object uses one model's pair of files; Scene uses only
Depth Anything 3 (nothing when Cameras is set to COLMAP), plus gsplat (see [tools.md](tools.md#splats)).

| File | Folder | Needed for |
|---|---|---|
| `triposplat_fp16.safetensors` | `diffusion_models` | Object, TripoSplat |
| `triposplat_vae_decoder_fp16.safetensors` | `vae` | Object, TripoSplat |
| `idol_fp16.safetensors` | `diffusion_models` | Object, Idol |
| `idol_decoder_fp16.safetensors` | `vae` | Object, Idol |
| `dino_v3_vit_h.safetensors` (or `dino_v3_vit_h_bf16.safetensors`) | `clip_vision` | every Object build |
| `flux2-vae.safetensors` | `vae` | every Object build |
| `birefnet.safetensors` | `background_removal` | Object with Background: Remove it |
| `depth_anything_3_base.safetensors` (or `depth_anything_3_small.safetensors`) | `geometry_estimation` | Scene (only Base and Small can work out camera positions) |

TripoSplat is on VAST-AI's Hugging Face page; Idol, BiRefNet and Depth
Anything 3 are on Comfy-Org's.

## The neural refiner (DLSS 5)

No download. The weights are NVIDIA's, inside `nvngx_dlssnr.dll`, which NVIDIA
ships in [RTX Remix 1.6.1](https://github.com/NVIDIAGameWorks/rtx-remix/releases/tag/remix-1.6.1)
and with games that carry DLSS 5. File version
310.9.16.0 (SHA-256 `2bc19bc0…789f`) carries both models; 310.8.0.0
(`ceb6432f…2650` or `e16bcf15…1fc8e`) only the original. This pack neither hosts nor
bundles that file or anything derived from it: the settings page checks the
DLL you point it at by hash and runs the
[MLX-DLSS](https://github.com/iamwavecut/MLX-DLSS) port's extraction tool on it
locally, writing into `models/dlss/` the small model as
`dlssnr-small-weights-logical.safetensors` and the original as
`dlssnr-weights-logical.safetensors`. The port's
code is carried in the pack, so nothing else is installed. See
[tools.md](tools.md#neural-refiner-dlss-5).
