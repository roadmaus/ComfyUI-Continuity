"""Stand-ins for the MAGI-2 pack's nodes, for suites that run without it.

Ids and input names only, which is all Continuity holds the pack to. What the
real ones do is `test_magi2_contract.py`'s, where the pack is installed.
"""

import os


def _class(name, required, optional=None):
    return type(name, (), {"INPUT_TYPES": classmethod(
        lambda cls: {"required": dict(required), "optional": dict(optional or {})})})


def nodes():
    """-> `{node id: class}`, fresh each time so a suite may break one."""
    number = ("INT", {"default": 7})
    return {
        "MAGI2HomeLoadModel": _class("LoadModel",
            {"experts": (["auto", "a.safetensors"], {"default": "auto"}),
             "trunk": (["auto"],), "ram_gb": number},
            {"max_ram_gb": ("INT", {"default": 0})}),
        "MAGI2HomeForKSampler": _class("ForKSampler",
            {"model": ("MAGI2_HOME_MODEL",), "text_encoder": (["t.safetensors"],),
             "quality": (["fast", "balanced", "best"], {"default": "balanced"}),
             "bits": number},
            {"ref_latents": ("MAGI2_REF_LATENTS",)}),
        "MAGI2HomeTextEncode": _class("TextEncode",
            {"text_encoder": (["t.safetensors"],), "prompt": ("STRING", {})},
            {"references": ("MAGI2_REFERENCES",), "convert": (["auto", "off"], {"default": "auto"})}),
        "MAGI2HomeEmptyLatent": _class("EmptyLatent",
            {"width": number, "height": number, "seconds": number, "fps": number},
            {"first_frame": ("IMAGE",), "last_frame": ("IMAGE",),
             "guide_audio": ("AUDIO",), "vae": ("VAE",), "frame_fit": (["crop"],),
             "frames": number}),
        "MAGI2HomeLoadLoRA": _class("LoadLoRA",
            {"model": ("MAGI2_HOME_MODEL",), "lora_name": ([],),
             "strength_model": ("FLOAT", {"default": 1.0})},
            {"skip_layers": ("STRING", {"default": ""})}),
        "MAGI2HomeReference": _class("Reference", {},
            {"references": ("MAGI2_REFERENCES",), "image": ("IMAGE",), "video": ("VIDEO,IMAGE",),
             "audio": ("AUDIO",), "fps": ("FLOAT", {"default": 12.5})}),
        "MAGI2HomeEncodeReferences": _class("EncodeReferences",
            {"references": ("MAGI2_REFERENCES",), "vae": ("VAE",),
             "video_scale": ("FLOAT", {"default": 1.0}), "image_scale": ("FLOAT", {"default": 1.0})},
            {"pictures_after": ("FLOAT", {"default": 0.1})}),
    }


def sound(models_dir, name="ear_vae.pyt"):
    """Put an empty sound decoder where the pack looks first."""
    path = os.path.join(models_dir, "magi2", name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w").close()
    return path
