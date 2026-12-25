"""MOSS-Audio's structure at toy widths, on random weights.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_mossaudio.py

Nothing is heard: what is checked is that every weight the checkpoint names has
a place, that windows do not see one another and padding is not seen at all,
and that the audio reaches the language model both ways. Whether it matches the
released model takes the weights.
"""

import os
import sys

import layout
from harness import check, passed, skip

COMFY = os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI"))
sys.path.insert(0, COMFY)
sys.argv = sys.argv[:1]
try:
    import torch
    import comfy.ops
    import comfy.text_encoders.llama as llama
    from comfy.audio_encoders.whisper import WhisperFeatureExtractor
except Exception as problem:  # noqa: BLE001
    skip(f"needs ComfyUI and torch: {problem}")

moss = layout.load("mossaudio").mossaudio

# ---- the names, at the real sizes and without the memory ----------------------

full = moss.build(moss.SHAPE, torch.bfloat16, "meta", comfy.ops.manual_cast)
check("as many weights as the checkpoint has", sum(one.numel() for one in full.parameters()), 5_222_820_736)
theirs = ["lm_head.weight", "language_model.embed_tokens.weight", "language_model.layers.35.self_attn.q_norm.weight", "language_model.norm.weight",
          "audio_encoder.conv1.weight", "audio_encoder.stem_proj.bias", "audio_encoder.layers.31.self_attn.out_proj.weight", "audio_encoder.layer_norm.bias",
          "audio_adapter.gate_proj.weight", "deepstack_audio_merger_list.2.down_proj.weight"]
check("and they are called the same", [name for name in moss.renamed(dict.fromkeys(theirs)) if name not in full.state_dict()], [])

# ---- at toy widths ------------------------------------------------------------

torch.manual_seed(0)
# Core reads it off the class, while it runs as well. This process ends with it.
llama.Qwen3_4BConfig.head_dim = 16
small = moss.build({"width": 40, "heads": 4, "layers": 6, "stem": 8, "taps": (1, 2, 4), "adapter": 48,
                    "language": {"hidden_size": 64, "intermediate_size": 96, "num_hidden_layers": 4, "num_attention_heads": 4, "num_key_value_heads": 2}},
                   torch.float32, "cpu", comfy.ops.manual_cast).eval()
for weight in small.parameters():
    torch.nn.init.normal_(weight, std=0.05)

with torch.no_grad():
    sound = torch.randn(int(5.17 * moss.RATE)) * 0.1
    mel = moss.spectrogram(sound)
    whole = WhisperFeatureExtractor()(sound[None, None])[0]
    # The last frames see the padding that is not there here.
    check("the spectrogram is Whisper's, without the padding", (mel.shape[1], torch.allclose(mel[:, :-3], whole[:, :mel.shape[1] - 3], atol=1e-4)), (517, True))
    last, taps = small.audio_encoder(mel)
    check("a token for every 80 ms, from the end and from each tap", ([len(last)] + [len(tap) for tap in taps]), [65] * 4)
    first, second = small.audio_encoder(mel[:, :400])[0], small.audio_encoder(mel[:, 400:])[0]
    check("windows do not see one another, nor the padding", torch.allclose(last, torch.cat([first, second]), atol=1e-4), True)
    ids = [1, 2, moss.AUDIO_START, *moss.placeholders(65, list(range(15, 25))), moss.AUDIO_END, 3]
    embeds, stack, where = small.embedded(ids, mel, torch.float32)
    check("the audio is in its places", torch.allclose(embeds[where], small.audio_adapter(last), atol=1e-5), True)
    # Copies: core writes into the embeddings it is given.
    plain = small.text.model.forward(None, embeds=embeds.clone())[0]
    deep = small.text.model.forward(None, embeds=embeds.clone(), deepstack_embeds=stack, visual_pos_masks=where)[0]
    check("and the taps change what is read", torch.allclose(plain, deep, atol=1e-3), False)
    said = small.text.generate(embeds.clone(), do_sample=False, max_length=3, deepstack_embeds=stack, visual_pos_masks=where, execution_dtype=torch.float32)
    check("the first word is its own output layer's", said[0], int(small.text.model.lm_head(deep[:, -1:]).argmax()))
    tokenizer = moss._tokenizer()
    prompt = moss.prompt_ids(tokenizer, "What is said?", 25)
    check("the prompt around it", tokenizer.decode([one for one in prompt if one != moss.AUDIO and one not in (moss.AUDIO_START, moss.AUDIO_END)]),
          moss.BEFORE + "2" + moss.AFTER.format("What is said?"))
    check("digits are one token each", moss.placeholders(25, prompt)[-1:] != [] and tokenizer.decode(prompt[prompt.index(moss.AUDIO_END) - 1:prompt.index(moss.AUDIO_END)]), "2")
try:
    small.embedded(ids[:-6], mel, torch.float32)
    check("a prompt with too few places", "ran", "refused")
except ValueError as problem:
    check("a prompt with too few places", "places for 65" in str(problem), True)

passed("the listener's structure")
