"""MAGI-2's manifest. Every number here is another module's: the row is
`sampling.py`'s, the slots `models.py`'s, the canvas `declare.RULES`."""

from ... import compile
from .. import manifest as m
from . import declare, grammar, models, pack, refine, sampling


def _widgets():
    d = sampling.DEFAULTS
    return [
        m.widget("steps", "stepper", label="steps", group="sampler",
                 default=d["steps"], min=1, max=10000, step=1,
                 help="16 is what the model is made for. Fewer are faster and lose detail."),
        # The installed node's own list. None without the pack, and no pill then.
        m.widget("quality", "combo", label="quality", group="sampler",
                 default=d["quality"],
                 options=pack.options(pack.FOR_KSAMPLER, "quality") or None,
                 help="How precisely the weights are read. Higher is cleaner and slower, "
                      "because more is read from the disk."),
        m.widget("sampler_name", "combo", label="sampler", group="sampler",
                 default=d["sampler_name"], advanced=True,
                 help="euler is MAGI-2's own. The schedule is fixed to 'simple' and cfg to 1."),
        m.widget("max_ram_gb", "stepper", label="RAM limit", group="sampler",
                 default=d["max_ram_gb"], min=0, max=sampling.MAX_RAM_GB, step=1,
                 off=0, advanced=True,
                 help="RAM ComfyUI may use in all, in GB. 0 is automatic. Set it if the "
                      "computer gets sluggish during a render."),
    ]


_UI = {
    "dit": {
        "title": "MAGI-2 model",
        "help": "The model itself, 113 GB at its smallest. Put it on your fastest SSD: every "
                "step reads from it. One safetensors file; weights split over a folder cannot "
                "be picked here.",
        "hints": ["magi2_qtip", "magi2_1-2-4bit", "magi2_w4a8"],
        "avoid": ["preview", "refiner", "trunk", "experts_"],
    },
    "clip": {
        "title": "Text encoder",
        "help": "Qwen3.5 27B, which reads the prompt. About 18 GB.",
        "hints": ["qwen3.5_27b", "qwen3.5-27b"],
        "avoid": ["mmproj"],
    },
    "vae": {
        "title": "Video VAE",
        "help": "Decodes the picture. The Wan 2.2 VAE, not the Wan 2.1 one. The sound decoder is "
                "a separate file with no row here: ear_vae.pyt, in models/magi2.",
        "hints": ["wan2.2_vae", "wan22_vae"],
    },
}

_TEMPLATE_HELP = {
    "auto": "follows the card: a reference picks REF2V, then a start frame I2V, an end frame "
            "L2V, both FL2V, neither T2V.",
    "REF2V": "references — what each picture, clip or sound is for, then the scene that uses them.",
    "T2V": "text only — the scene is described from nothing.",
    "I2V": "first frame — the description opens on the attached picture and goes on from it.",
    "L2V": "last frame — the description ends just before the attached picture.",
    "FL2V": "first and last frame — the description is the way from one to the other.",
}


def manifest():
    return {
        "id": declare.ID,
        "label": declare.LABEL,
        "description": "MAGI-2 — Sand.ai's 482B audio-video model, run on one card through the "
                       "ComfyUI-MAGI2-Mamad nodes. Experimental, and for non-commercial use only.",
        "produces": sorted(declare.PRODUCES),
        "widgets": _widgets(),
        "weights": [{
            "id": name,
            "folder": slot.folder,
            "label": slot.label,
            # All three are loaded, two of them by the pack.
            "loads": True,
            "routed": slot.routed,
            "audio": slot.audio,
            "required": name in models.REQUIRED,
            "gguf": False,
            "device": False,
            "title": _UI[name]["title"],
            "help": _UI[name]["help"],
            "hints": _UI[name]["hints"],
            "avoid": _UI[name].get("avoid", []),
        } for name, slot in models.SLOTS.items()],
        # One line under the files, with a link.
        "weights_note": {
            "text": "Non-commercial use only, and that includes the videos you make. They may "
                    "not be used to train other models.",
            "link": "MAGI Model Community License",
            "url": pack.LICENCE,
        },
        "modes": dict(grammar.GRAMMAR.modes),
        "reference": {
            "takes": {kind: m.value_list(takes)
                      for kind, takes in compile.TAKES.items()},
            "tracks": m.value_list(compile.TRACKS),
            "default_track": compile.TRACKS[0],
            "sizes": dict(compile.DEFAULT_REF_SIZE),
            "max": {"image": grammar.GRAMMAR.max_images,
                    "video": grammar.GRAMMAR.max_videos,
                    "audio": grammar.GRAMMAR.max_audios,
                    "files": grammar.GRAMMAR.max_files},
        },
        "canvas": m.canvas_block(declare.RULES),
        "capabilities": {
            # The key `/continuity/models` serves `pack.status()` under.
            "requires": declare.ID,
            "audio": {"supplied": True},
            "seams": True,
            "refine": declare.REFINES,
            "face": False,
            "multishot": False,
            # The weights come quantized, and the pack decides how they load.
            "precision": False,
        },
        "prompt": {
            "pipeline": declare.PROMPT_PIPELINE,
            "templates": [{"name": name, "help": _TEMPLATE_HELP[name]}
                          for name in refine.PROMPTING.templates],
        },
    }
