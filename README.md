# Continuity

One node for AI video and stills in ComfyUI. Write a prompt, attach media with
`@`, press Render. Twelve model families, all through ComfyUI core, all local
open weights. The one thing that can talk to the outside is the prompt
refiner, and only if you point it at your own server or provider - LM Studio,
Ollama, or a hosted API with your key.

![The timeline: a film's script on the left, a kept take in the player, and the reel underneath](docs/img/hero.png)

## What it does

### One node, one prompt

Drop the node, type, press Render. Files you attach get an `@` name and you
cite them in the sentence, so the prompt says which picture is the person and
which is the room. The pills under the box are the whole setup: duration,
aspect, resolution, the model, and a sampler row for when you want it.
[The node](docs/the-node.md) walks every control.

![The node in the simple view](docs/img/simple.png)

### References and the cast

A reference contributes what you say it contributes - the person, the place,
the look - and the same face can be saved once and brought back into any
piece by name. Two references cited in one prompt:

![Two references cited in a prompt](docs/img/mentions.png)

### The pre-stage

Video models eat stills: start frames, end frames, references. The pre-stage
is a second card on the same canvas that makes them, with any of the stills
families or H3 itself, and hands the result straight into the shot. One Queue
runs both; an untouched pre-stage doesn't re-render.

![The simple view on the pre-stage step](docs/img/simple-prestage.png)

### Timelines

**Add shot**, under the prompt, makes the piece a film. Every shot is a whole
generation with its own prompt, references, LoRAs and even its own family - a
pre-stage on Krea 2 feeding start frames into shots on LTX 2.5 is one piece.
The timeline is one window for all of it: the script on the left, an inspector
for whatever is selected on the right, and the reel at its real length
underneath. Joins carry picture and sound across the cut, or don't,
independently. Takes are kept, so the next render shoots only what changed.
[Timelines](docs/timeline.md).

![The timeline with a join selected: picture continues, sound carries over, and the blend drawn over the cut on the reel](docs/img/timeline.png)

### Stagehand

Say what the film is and Stagehand builds it on the timeline while you watch:
the film's text, its sound, the shots, and the join in front of each. Ask it
for a 3D scene and it opens the blockout bench on that shot and stages it
there: a set, the cast on it, who walks where, and a camera. It runs on the
model the refiner already uses, it never renders, and everything one message
made it do is one Undo. [Stagehand](docs/timeline.md#stagehand).

![Stagehand in the timeline, having written a film of three shots from one sentence](docs/img/timeline-stagehand.png)

The three together, in a minute and three quarters:

![A film of the timeline, Stagehand and the blockout bench](docs/vid/timeline-blockout-stagehand.webp)

[Download it as an mp4](https://github.com/roadmaus/ComfyUI-Continuity/raw/main/docs/vid/timeline-blockout-stagehand.mp4), sharper and with a pause button.

The film is the real frontend, driven by `tools/ui_harness/film.cjs` with no
ComfyUI behind it. Stagehand's replies in it are a script and the two takes
are stand-in stills, so it shows how the windows work and not what a model
makes.

### Chat

The other way in. A room where you say what you want - *a fox in a snowy wood
at dusk*, then *now a clip of it, she looks up*, then *bluer* - and the
refiner model writes the prompt and renders. Every picture and clip gets a
handle you can cite in the next line, so a still becomes a shot's first frame
by naming it. It is the same node underneath, on the same queue, and
everything lands in the same output folder. [Chat](docs/tools.md#chat).

![The chat room, before the first line](docs/img/chat.png)

### Tools

The wordmark opens a dashboard of tools that work over the piece: presets, a
ControlNet bench, a blockout bench that stages the whole piece in 3D (sets,
blocking and a camera for every shot, rendered along guides it derives), and
an upscale bench, and a splat bench that turns a picture of a thing, or a
clip of a place, into a gaussian splat. [Tools](docs/tools.md).

![The tool dashboard](docs/img/dashboard.png)

![The blockout bench: the kitchen set as a floor plan, the shot camera's frame in the corner, and what the model is given on the right](docs/img/blockout.png)

The style atlas is 941 looks captioned from real clips, applied as a prefix
to the prompt:

![The style atlas](docs/img/style-atlas.png)

## Where it is headed

The name is the goal. A single shot from an open video model is a solved
problem; a piece made of many shots that still looks like one piece is not.
Every continued shot comes out a little brighter and a little harder than the
one it continues, and after a handful of seams the strip has drifted somewhere
you never asked for. Most of the work now goes there: measuring the drift on
real strips rather than guessing, and pushing the number of shots a piece can
hold before it shows.

The other direction is getting the graph out of the way. The chat room,
Stagehand and the blockout bench are all ways of saying what you want without
touching a pill,
and the pre-stage plus the timeline are what let one prompt become a scene.
There is no cloud in any of that, and there won't be: everything renders on
your hardware from weights you downloaded.

## Install

```
cd ComfyUI/custom_nodes
git clone https://github.com/roadmaus/ComfyUI-Continuity
```

That leaves one folder, `ComfyUI-Continuity`, inside `custom_nodes/`. Restart
ComfyUI. Nothing to pip install. (The optional extras are gsplat and COLMAP, for
splats of places; the splat bench offers to install them when you first need them.)

### Already have MiniMax Creator installed

Don't clone. This pack was renamed, and GitHub redirects the old address here,
so a pull in the folder you already have is the whole update:

```
cd ComfyUI/custom_nodes/ComfyUI-MiniMax-Creator
git pull
```

The folder name doesn't matter to ComfyUI, so rename it or leave it. If it came
from the Manager, update it there as usual.

Cloning next to the old folder is what breaks. The node ids stayed the same
through the rename so that old workflows keep loading, so two folders are two
packs registering the same ids, and the result is no node in the search at all,
under either name. If you already have both, delete one and restart. Your
presets, settings, favourites and LoRA memory are in ComfyUI's `user/`
directory, not in the pack folder.

## From a script or a coding agent

The pack ships a command-line client that renders on a running ComfyUI with no
browser. It picks the weights and the turbo settings itself and downloads the
result:

```
python3 skills/continuity-render/render.py families
python3 skills/continuity-render/render.py h3 "a cat stretches on a sunny windowsill"
```

`python3 skills/continuity-render/render.py --help` covers the options, and
[docs/headless.md](docs/headless.md) covers the HTTP API underneath. For
Claude Code, copy `skills/continuity-render` into `~/.claude/skills/` and ask
for a render in plain words.

## Documentation

- [Getting started](docs/getting-started.md)
- [Model downloads](docs/models.md) - every file, and the folder it goes in
- [The node](docs/the-node.md) - prompting, references, the cast, Refine
- [Timelines](docs/timeline.md) - pieces with more than one shot, and Stagehand
- [Model families](docs/families.md) - what each model can do
- [Tools](docs/tools.md) - chat, the blockout bench, ControlNet, upscaling, presets, LoRAs
- [Scripts and agents](docs/headless.md) - rendering from a shell or a coding agent
- [FAQ and troubleshooting](docs/faq.md)
- [Changelog](CHANGELOG.md) - what changed, release by release

## Models

| Family | Makes | Weights |
|---|---|---|
| MiniMax H3 | video with sound | [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) |
| LTX 2.5 | video with sound | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5) |
| MAGI-2 (experimental, non-commercial) | video with sound | through [ComfyUI-MAGI2-Mamad](https://github.com/mamad8c/ComfyUI-MAGI2-Mamad), see [models.md](docs/models.md#magi-2-video-with-sound) |
| Krea 2 | stills | [Comfy-Org/Krea-2](https://huggingface.co/Comfy-Org/Krea-2) |
| Ideogram 4.0 | stills | [Comfy-Org/Ideogram-4](https://huggingface.co/Comfy-Org/Ideogram-4) |
| Ideogram 4.6 | stills, drawn or edited from pictures | [ideogram-ai/Ideogram-4.6-dev-Comfy](https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy) |
| Qwen Image Edit | stills, edited from a picture | [Comfy-Org/Qwen-Image-Edit_ComfyUI](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI) |
| Flux 2 Klein | stills, edited from a picture | [Black Forest Labs](https://huggingface.co/black-forest-labs) |
| Flux 3 Klein | stills, drawn or edited from pictures | [black-forest-labs/flux-3-image-klein](https://huggingface.co/black-forest-labs/flux-3-image-klein) |
| Qwen Image 2.1 | stills, drawn or edited from pictures | [Comfy-Org/Qwen-Image-2.1](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) |
| MOSS-Image | stills, from prose only | [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image) |
| MiniMax H3 Image | stills, drawn, edited or inpainted | [Comfy-Org/MiniMax-H3-Image](https://huggingface.co/Comfy-Org/MiniMax-H3-Image) |
| MiniMax H3 Still | stills from the H3 video model, with every H3 LoRA | [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) |

See [docs/models.md](docs/models.md) for which files you need and where they go.

There is also an optional **neural refiner**: NVIDIA's DLSS 5 neural renderer
as a material pass over finished stills and clips (skin, hair, fabric, contact
shadows), through the open-source [MLX-DLSS](https://github.com/iamwavecut/MLX-DLSS)
port, which travels with the pack. It is not an upscaler and it ships with
nothing of NVIDIA's — the weights are extracted from your own copy of the DLSS
DLL on the settings page. See [docs/tools.md](docs/tools.md#neural-refiner-dlss-5).

## Thanks

This pack is glue. The work underneath it belongs to other people:

- [ComfyUI](https://github.com/comfyanonymous/ComfyUI) by Comfy Org - every family here but MAGI-2 lives in core, this node drives them
- [Lightricks](https://huggingface.co/Lightricks) - LTX 2.5, its IC-LoRAs, the duration head and the two-stage pipeline
- [ComfyUI-MAGI2-Mamad](https://github.com/mamad8c/ComfyUI-MAGI2-Mamad) by mamad8c - the nodes that run MAGI-2 on one card, which that family is built on
- [ComfyUI-Spectrum-MiniMax-H3](https://github.com/xmarre/ComfyUI-Spectrum-MiniMax-H3) by xmarre - an accelerator on the sampler row
- [ComfyUI-MiniMaxH3-FirstBlockCache](https://github.com/duckyshell/ComfyUI-MiniMaxH3-FirstBlockCache) by duckyshell - an accelerator on the sampler row
- [ComfyUI-MiniMaxH3-TeaCache](https://github.com/Icyoung/ComfyUI-MiniMaxH3-TeaCache) by Icyoung - an accelerator on the sampler row
- [ComfyUI-KJNodes](https://github.com/kijai/ComfyUI-KJNodes) by Kijai - the live preview decoder, sage attention, the low vram pill
- [ComfyUI-MultiGPU](https://github.com/roadmaus/ComfyUI-MultiGPU) by pollockjj, in the fork this pack keeps working since the original was archived - the device chip on the weights popover
- [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) by city96 - loads the `.gguf` files the weights popover offers
- [ComfyUI#15416](https://github.com/Comfy-Org/ComfyUI/issues/15416) by matlowai - the fix behind H3 single-frame stills
- [Fizgig](https://github.com/shootthesound/Fizgig) by shootthesound - the Dataset bench's caption instructions, and the way it captions (Apache-2.0)
- [ComfyUI-Fizgig-H3-Still](https://github.com/shootthesound/ComfyUI-Fizgig-H3-Still) by shootthesound - the one-frame latent and the grouped decode MiniMax H3 Still reimplements (MIT)
- [ComfyUI-MiniMaxH3_LatentUpscaler](https://github.com/Tr1dae/ComfyUI-MiniMaxH3_LatentUpscaler) by Tr1dae - pioneered the two-pass upscale our refine pass reimplements
- [Minimax_h3_latent_Upscaler](https://huggingface.co/LBH-123-AI/Minimax_h3_latent_Upscaler) by LBH-123-AI - the trained latent upscaler behind the refine's "trained" road; the network is re-implemented here, the weights are theirs (Apache-2.0)
- [ComfyUI-H3-FaceRefine](https://github.com/Carasibana/ComfyUI-H3-FaceRefine) by Carasibana, and zuanfilm's graph on it - worked out the face pass ours reimplements
- [ComfyUI-MAINodes](https://github.com/matlowai/ComfyUI-MAINodes) by matlowai - the Motion Lab de-rope, whose method and measured dials the motion fix reimplements
- [minimax-h3-style-atlas](https://github.com/hoodtronik/minimax-h3-style-atlas) by hoodtronik, over [minimax_h3_1k](https://huggingface.co/datasets/ostris/minimax_h3_1k) by ostris - the 941 looks on the style tab
- [taehv](https://github.com/madebyollin/taehv) by madebyollin - the tiny decoder behind the live preview
- [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) by ZhengPeng7 - the matte behind every one-click cutout
- [ComfyUI-H3-PowerLoraStack](https://github.com/cicalooo/ComfyUI-H3-PowerLoraStack) by cicalooo - the H3-safe LoRA loader, vendored (Apache-2.0)
- [MLX-DLSS](https://github.com/iamwavecut/MLX-DLSS) by iamwavecut - the DLSS 5 refiner's inference and weight extraction, vendored (Apache-2.0)
- [ComfyUI-VDN-H3](https://github.com/Saganaki22/ComfyUI-VDN-H3) by Saganaki22 - the port behind the VDN-H3 pill, vendored (Apache-2.0)
- [ComfyUI_VNCCS_Utils](https://github.com/AHEKOT/ComfyUI_VNCCS_Utils) by AHEKOT (MIUProject) - Pose Studio's viewer, FBX import and animation behind the forge's pose stage, vendored (MIT); MIUProject also trained the pose LoRAs the stage feeds
- [MakeHuman](http://www.makehumancommunity.org/) - the mannequin Pose Studio poses (CC0)
- [ComfyUI-PlagueKind-Nodes](https://github.com/PlagueKind/ComfyUI-PlagueKind-Nodes) by PlagueKind - SLA sparse attention on the attention pill
- [OpenVDN](https://github.com/OpenVDN/vdn-minimax-h3) - Video Delta Net itself: the hybrid attention, the training and the stages the pill loads
- NVIDIA - the DLSS 5 neural renderer itself. Nothing of theirs ships here; the weights are extracted from your own driver DLL
- [ReDetail](https://github.com/Bambushu/redetail) by Bambushu - the graph and the measurements behind the ReDetail upscale
- [Minimax-H3-ComfyUI](https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI) by Alissonerdx - the guide LoRAs behind the guide pass, and the rig they run in; trained on [ostris](https://github.com/ostris)'s ai-toolkit fork with guide-latent support
- [Raylight](https://github.com/Karmabu/raylight) by Karmabu - H3 across two GPUs
- [Geiru Context Suite](https://github.com/roycho87/geiru_context_suite) by roycho87 - the keystone, the capstone and its late lock, and keystone attention, which the keystone seam setting reimplements
- [ComfyUI-MMH3Tools](https://github.com/ckinpdx/ComfyUI-MMH3Tools) by ckinpdx - Carry Attention, the idea keystone attention grew from
- [ComfyUI-MiniMaxH3-Context-Loop](https://github.com/ethanfel/ComfyUI-MiniMaxH3-Context-Loop) by ethanfel (Lumifel) - the context noise on a carried run
- MiniMax - H3 itself, and the reference guide this pack's prompts are written to
- Krea, Ideogram, Black Forest Labs and the Qwen team - the still families beside H3 and LTX 2.5
- Meta - SAM 3, behind click-to-select cutouts, the faces pass and the Matte tracing
- ByteDance - SeedVR2, the Restore backend on the upscale bench
- Depth Anything 3 and SDPose - the two model-backed tracings, both loaded through core
- alibaba-pai - the MiniMax-H3-Acc-LoRAs whose 32 output heads the accelerator reads
- larryvrh and lightx2v - the H3 distillation LoRAs behind turbo
- CiviMeta - the sidecar format the LoRA cards read

Every node pack on that list is optional: if one is installed, the matching
pills light up, and if it is not, they say what is missing. The models are
optional in the same way — none of them is downloaded for you, and nothing on
this list ships inside the pack except the four vendored libraries it names.

## License

[MIT](LICENSE). ComfyUI itself is GPL-3.0 and this pack imports it; if you
redistribute the two together rather than as a node pack people install
themselves, that combination is what the GPL has an opinion about.
