"""Ideogram 4.6's manifest. The values are `families/ideogram46/still.py`'s and
the shared image-still constants; this module only puts controls behind them.
"""

from ... import compile_image, render_image
from .. import manifest as m
from . import declare, still


def _widgets():
    # Steps stay a widget — 12 is the only official preset, and nothing stops
    # a longer run — but the schedule's shape is the family's, so there is no
    # scheduler pill and no preset combo.
    return [
        m.widget("steps", "stepper", label="steps", group="sampler",
                 default=still.STEPS, min=1, max=200, step=1),
        m.widget("cfg", "slider", label="cfg", group="sampler",
                 default=still.CFG, min=0.0, max=100.0, step=0.1,
                 help="No CFG: one pass a step. Raise only to experiment."),
        m.widget("sampler_name", "combo", label="sampler", group="sampler",
                 default=still.SAMPLER),
    ]


# What the weights popover says about each slot — see krea2's table. `avoid`
# keeps 4.0's checkpoint out of the guess; the compile refuses it by its
# header anyway (`ideogram4/checkpoint.py`).
_UI = {
    "model": {
        "title": "Checkpoint",
        "help": "Ideogram 4.6 Dev — the 9.3B DiT that reads pictures. BF16 or int8; GGUF builds load too.",
        "hints": ["ideogram_4.6", "ideogram4.6", "ideogram-4.6"],
        "avoid": ["magic_prompt"],
    },
    "clip": {
        "title": "Text encoder",
        "help": "Qwen3-VL 8B, loaded as CLIPLoader type 'ideogram4' — the same file Ideogram 4.0 loads.",
        "hints": ["qwen3vl_8b"],
        "avoid": ["magic_prompt"],
    },
    "vae": {
        "title": "VAE",
        "help": "The Flux 2 VAE — the same file Ideogram 4.0 loads.",
        "hints": ["flux2"],
    },
    "magic_lora": {
        "title": "Magic-prompt LoRA",
        "help": "Ideogram's magic prompt, as a LoRA over the text encoder. Only read with the magic prompt on.",
        "hints": ["ideogram_4.6_magic_prompt"],
    },
}


def _weights():
    return [render_image.manifest_weight(name, _UI[name],
                                        gguf=name in ("model", "clip"),
                                        required=name != "magic_lora")
            for name in still.FIELDS]


def manifest():
    return {
        "id": declare.ID,
        "label": declare.LABEL,
        "description": "Ideogram 4.6 Dev — Ideogram 4.0's 9.3B DiT retrained to read pictures and "
                       "to edit the first one in place. 12 steps, no CFG. Non-commercial weights; "
                       "commercial use under US$1M annual revenue.",
        "produces": sorted(declare.PRODUCES),
        "widgets": _widgets(),
        "weights": _weights(),
        # An edit in place is drawn at Picture 1's own size floored to the
        # reference grid, which the slider does not reach — the frontend's
        # readout mirrors `still.fit_reference` off this.
        "canvas": {**compile_image.manifest_canvas(still),
                   "edit_fit": {"grid": still.REF_GRID, "max_pixels": still.REF_MAX_PIXELS}},
        "capabilities": {
            "refine": False, "face": False, "audio": False, "seams": False,
            "init_image": {"default_denoise": compile_image.DEFAULT_DENOISE,
                           "min_denoise": compile_image.MIN_DENOISE},
            # One model: the LoRA manager offers no unconditional slider.
            "lora": {},
            # References as on Flux 3 Klein: native, no adapter, and the first
            # can be the one edited in place. The cap is a token budget the
            # compile works out from the pictures' sizes.
            "refs": {"methods": [], "default_method": None,
                     "needs_lora": False, "edits_first": True,
                     "noun": list(still.REFS_NOUN),
                     "edit_first": compile_image.EDIT_FIRST_FIELD,
                     "budget": {"tokens": still.REF_TOKEN_BUDGET, "grid": still.REF_GRID,
                                "max_pixels": still.REF_MAX_PIXELS}},
            # The pill on an edit in place (`still.SNAPBACK_FIELD`).
            "snapback": {"field": still.SNAPBACK_FIELD, "default": True},
            # The magic prompt runs in the render, so the pre-stage has a
            # switch of its own (`still.MAGIC_FIELD`), not only the chat's.
            "magic": {"field": still.MAGIC_FIELD, "in_graph": True,
                      "weight": "magic_lora"},
        },
        "prompt": {
            "pipeline": "plain",
            "ordinal": "image N",
            "max_refs": still.REFS_LIMIT,
            "max_refs_note": "pictures fit by size, ~21 MP in all",
            "magic": True,
        },
    }
