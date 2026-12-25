"""MOSS-Audio 4B in ComfyUI: a recording and a question in, words out.

`OpenMOSS-Team/MOSS-Audio-4B-Instruct` (Apache 2.0). Who asks and what for is
`hear.py`. The structure follows its makers' code
(https://github.com/OpenMOSS/MOSS-Audio, `src/modeling_moss_audio.py` and
`src/processing_moss_audio.py`), read beside the `config.json` of the released
checkpoint on 2026-12-24: 5.2 billion parameters, 10.4 GB at 16 bit.

**Most of it is core's.** The language half is a Qwen3-4B, which core has with
generation (`comfy/text_encoders/llama.py`), here with an output layer of its
own where core's ties it to the embeddings. The audio encoder's layers are
Whisper's, name for name (`comfy/audio_encoders/whisper.py`). What is here is
what is between them: the three convolutions that make 12.5 tokens a second of
the mel spectrogram, the encoder's windows of four seconds, the adapters, and a
prompt with the time in it every two seconds.

**DeepStack.** What the encoder has after its layers 8, 16 and 24 is added to
the language model after its first three. Core does the same for Qwen3-VL's
pictures (`deepstack_embeds`), so the marked places are the audio's here.

The weights are an ordinary entry in ComfyUI's model list, so a render can push
them out, as `refine_local.py` explains for the refiner's.
"""

import gc
import math

RATE = 16000
MELS = 128
# Four seconds of mel frames: the encoder never sees across this border.
CHUNK = 400
# Encoder tokens between two times in the prompt, which is two seconds.
MARK_EVERY, MARK_SECONDS = 25, 2
AUDIO, AUDIO_START, AUDIO_END = 151654, 151669, 151670
BEFORE = "<|im_start|>system\nYou are a helpful assistant.<|im_end|>\n<|im_start|>user\n"
AFTER = "\n{}<|im_end|>\n<|im_start|>assistant\n"

# The checkpoint's sizes. `language` overrides core's Qwen3-4B, for the tests.
# A tap is the number of a layer, counted from 0.
SHAPE = {"width": 1280, "heads": 20, "layers": 32, "stem": 480, "taps": (8, 16, 24), "adapter": 8192, "language": {}}


class TooOld(RuntimeError):
    """This ComfyUI does not have the parts the model is made of."""


def tokens_of(frames):
    """How many tokens the convolutions make of so many mel frames."""
    for _ in range(3):
        frames = (frames - 1) // 2 + 1
    return frames


def placeholders(count, digits):
    """The audio's places in the prompt, with the second written in after every
    `MARK_EVERY`. `digits` are the token ids of "0" to "9"."""
    out = []
    for at in range(1, count + 1):
        out.append(AUDIO)
        if at % MARK_EVERY == 0:
            out += [digits[int(digit)] for digit in str(at // MARK_EVERY * MARK_SECONDS)]
    return out


def build(shape, dtype, device, operations):
    """The model without weights. Raises `TooOld`."""
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    try:
        from comfy.audio_encoders.whisper import EncoderLayer
        from comfy.text_encoders.llama import BaseGenerate, Qwen3_4B
    except ImportError as problem:
        raise TooOld("this ComfyUI is too old for the listener: update it") from problem
    if not issubclass(Qwen3_4B, BaseGenerate):
        raise TooOld("this ComfyUI is too old for the listener: update it")
    given = {"dtype": dtype, "device": device}

    class Gated(nn.Module):
        def __init__(self, across, hidden, out):
            super().__init__()
            self.gate_proj = operations.Linear(across, hidden, bias=False, **given)
            self.up_proj = operations.Linear(across, hidden, bias=False, **given)
            self.down_proj = operations.Linear(hidden, out, bias=False, **given)

        def forward(self, x):
            return self.down_proj(F.silu(self.gate_proj(x)) * self.up_proj(x))

    class Encoder(nn.Module):
        def __init__(self):
            super().__init__()
            width, stem = shape["width"], shape["stem"]
            for at, into in enumerate((1, stem, stem), 1):
                setattr(self, f"conv{at}", operations.Conv2d(into, stem, 3, stride=2, padding=1, **given))
            self.stem_proj = operations.Linear(stem * MELS // 8, width, **given)
            self.layers = nn.ModuleList([EncoderLayer(width, shape["heads"], width * 4, operations=operations, **given)
                                         for _ in range(shape["layers"])])
            self.layer_norm = operations.LayerNorm(width, **given)

        def forward(self, mel):
            """`[mels, frames]` -> what the last layer made and what each tap did, `[tokens, width]`."""
            chunks = mel.split(CHUNK, dim=1)
            lengths = [tokens_of(chunk.shape[1]) for chunk in chunks]
            longest = max(chunk.shape[1] for chunk in chunks)
            x = torch.stack([F.pad(chunk, (0, longest - chunk.shape[1])) for chunk in chunks]).unsqueeze(1)
            for conv in (self.conv1, self.conv2, self.conv3):
                x = F.gelu(conv(x))
            x = self.stem_proj(x.permute(0, 3, 1, 2).flatten(2))
            # Each window counts from its own start.
            half = x.shape[2] // 2
            steps = torch.exp(-math.log(10000.0) / (half - 1) * torch.arange(half, device=x.device, dtype=torch.float32))
            turns = torch.arange(x.shape[1], device=x.device, dtype=torch.float32)[:, None] * steps[None]
            x = x + torch.cat([turns.sin(), turns.cos()], dim=1).to(x.dtype)
            here = torch.arange(x.shape[1], device=x.device)[None] < torch.tensor(lengths, device=x.device)[:, None]
            mask = None
            if not bool(here.all()):
                mask = torch.zeros(len(chunks), 1, 1, x.shape[1], dtype=x.dtype, device=x.device)
                mask = mask.masked_fill(~here[:, None, None], torch.finfo(x.dtype).min).expand(-1, 1, x.shape[1], -1)
            taps = []
            for at, layer in enumerate(self.layers):
                x = layer(x, mask)
                if at in shape["taps"]:
                    taps.append(x[here])
            return self.layer_norm(x)[here], taps

    class Listener(nn.Module):
        def __init__(self):
            super().__init__()
            self.text = Qwen3_4B({"lm_head": True, **shape["language"]}, dtype, device, operations)
            wide = self.text.model.config.hidden_size
            self.audio_encoder = Encoder()
            self.audio_adapter = Gated(shape["width"], shape["adapter"], wide)
            self.deepstack_audio_merger_list = nn.ModuleList([Gated(shape["width"], shape["adapter"], wide) for _ in shape["taps"]])

        def embedded(self, ids, mel, dtype):
            """The prompt with the audio in its places -> `(embeds, stack, where)`."""
            ids = torch.tensor([ids], device=mel.device)
            where = ids == AUDIO
            last, taps = self.audio_encoder(mel.to(dtype))
            if int(where.sum()) != last.shape[0]:
                raise ValueError(f"the prompt has {int(where.sum())} places for {last.shape[0]} audio tokens")
            embeds = self.text.model.embed_tokens(ids, out_dtype=dtype).clone()
            embeds[where] = self.audio_adapter(last).to(embeds)
            return embeds, [merge(tap) for merge, tap in zip(self.deepstack_audio_merger_list, taps)], where

    return Listener()


def renamed(sd):
    """The checkpoint's names -> the module's."""
    out = {}
    for name, value in sd.items():
        if name.startswith("lm_head."):
            name = f"text.model.{name}"
        elif name.startswith("language_model."):
            name = f"text.model.{name[len('language_model.'):]}"
        out[name] = value
    return out


def spectrogram(sound):
    """`[samples]` at `RATE` -> `[mels, frames]`: Whisper's, of the length the
    sound has and not of thirty seconds."""
    import comfy.audio
    import torch

    mel = comfy.audio.MelSpectrogram(sample_rate=RATE, n_fft=400, hop_length=160, n_mels=MELS, f_min=0, f_max=8000)(sound.float().cpu()[None])[0, :, :-1]
    mel = mel.clamp(min=1e-10).log10()
    return (torch.maximum(mel, mel.max() - 8.0) + 4.0) / 4.0


def _tokenizer():
    from comfy.text_encoders.z_image import Qwen3Tokenizer

    return Qwen3Tokenizer().tokenizer


def prompt_ids(tokenizer, question, tokens):
    def ids(text):
        return list(tokenizer(text, add_special_tokens=False)["input_ids"])

    digits = [ids(str(digit))[0] for digit in range(10)]
    return [*ids(BEFORE), AUDIO_START, *placeholders(tokens, digits), AUDIO_END, *ids(AFTER.format(question))]


# ---- the one that is held ----------------------------------------------------


_held = {"paths": None, "model": None, "patcher": None, "tokenizer": None}


def load(paths):
    """The model from its files, read once and kept off the GPU between
    questions."""
    paths = tuple(paths)
    if _held["paths"] == paths:
        return _held["model"], _held["patcher"], _held["tokenizer"]
    import comfy.model_management as mm
    import comfy.model_patcher
    import comfy.ops
    import comfy.utils
    import torch

    unload()
    device, rest = mm.text_encoder_device(), mm.text_encoder_offload_device()
    # Before ten gigabytes are read, so that an old ComfyUI is told at once.
    model = build(SHAPE, torch.bfloat16, rest, comfy.ops.manual_cast).eval()
    sd = {}
    for path in paths:
        sd.update(comfy.utils.load_torch_file(path, safe_load=True))
    patcher = getattr(comfy.model_patcher, "CoreModelPatcher", comfy.model_patcher.ModelPatcher)(model, load_device=device, offload_device=rest)
    dynamic = getattr(patcher, "is_dynamic", None)
    model.load_state_dict(renamed(sd), strict=True, assign=bool(dynamic and dynamic()))
    if hasattr(mm, "archive_model_dtypes"):
        mm.archive_model_dtypes(model)
    _held.update(paths=paths, model=model, patcher=patcher, tokenizer=_tokenizer())
    return _held["model"], _held["patcher"], _held["tokenizer"]


def release():
    """Off the GPU, kept in memory: a button's model does not wait there."""
    if _held["patcher"] is not None:
        import comfy.model_management as mm

        mm.unload_model_and_clones(_held["patcher"])


def unload():
    release()
    _held.update(paths=None, model=None, patcher=None, tokenizer=None)
    gc.collect()


def answers(paths, sound, questions, tokens=512):
    """What the model says to each question about one recording. `sound` is
    `[samples]` at `RATE`. Always the likeliest word, so the same recording
    gives the same answer."""
    import comfy.model_management as mm
    import torch
    from comfy.text_encoders.llama import generate_dtype

    model, patcher, tokenizer = load(paths)
    out = []
    with torch.no_grad():
        mm.load_models_gpu([patcher])
        device = patcher.load_device
        dtype = generate_dtype(device)
        mel = spectrogram(sound).to(device)
        count = sum(tokens_of(chunk.shape[1]) for chunk in mel.split(CHUNK, dim=1))
        for question in questions:
            embeds, stack, where = model.embedded(prompt_ids(tokenizer, question, count), mel, dtype)
            said = model.text.generate(embeds, do_sample=False, max_length=tokens, deepstack_embeds=stack, visual_pos_masks=where)
            out.append(tokenizer.decode(said, skip_special_tokens=True).strip())
    return out
