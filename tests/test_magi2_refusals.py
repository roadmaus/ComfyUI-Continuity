"""What MAGI-2 turns down, by name, before a node is emitted; and what it takes.

    python3 tests/test_magi2_refusals.py
"""

import os
import sys
import tempfile
import types

import layout
import magi2_fakes
from harness import FAILURES, check, passed

_pkg = layout.load("canvas", "accel", "compile", "models", "registry", "grammar",
                   "prompting", "magi2_pack", "magi2_render", "magi2_refine")
compiler = _pkg.compile
family = _pkg.magi2_render.FAMILY

work = tempfile.TemporaryDirectory()
nodes = types.ModuleType("nodes")
nodes.NODE_CLASS_MAPPINGS = magi2_fakes.nodes()
paths = types.ModuleType("folder_paths")
paths.models_dir = work.name
paths.folder_names_and_paths = {}
paths.get_full_path = lambda folder, name: None
sys.modules.update(nodes=nodes, folder_paths=paths)
sound_file = magi2_fakes.sound(work.name)

MODELS = {"dit": "magi2_qtip.safetensors", "clip": "qwen.safetensors",
          "vae": "wan2.2_vae.safetensors"}


def piece(segments=({},), **fields):
    return {"version": 2, "family": "magi2", "models": dict(MODELS), **fields,
            "segments": [{"prompt": "a red room", "duration_s": 5, **s} for s in segments]}


def run(data):
    """What `core/emit.py` asks before its first node -> the compiled passes."""
    sampling, acceleration = family.resolve_sampling(data, {"seed": 1})
    family.run_context(data)
    weights = family.weights_from_blob(data)
    payloads = compiler.timeline_payloads(data, image_size_lookup=lambda name: (1920, 1080))
    family.preflight(sampling, acceleration, weights)
    out = [family.compile(payload, lambda name: (1920, 1080))
           for payload in payloads if "clip" not in payload]
    family.check(weights, family.routes(out, []))
    return out


def refused(label, data, *fragments):
    try:
        run(data)
    except ValueError as exc:
        for fragment in fragments:
            if fragment not in str(exc):
                FAILURES.append(f"{label}: {str(exc)!r} does not say {fragment!r}")
        return
    FAILURES.append(f"{label}: accepted")


def asset(role, kind="image", **more):
    return {"handle": f"{role[:3]}-1", "kind": kind, "role": role,
            "filename": "a.png", **more}


CLIP = {"kind": "clip", "filename": "cut.mp4", "width": 1920, "height": 1080}

# ---- what it takes -----------------------------------------------------------

plain = run(piece())[0]
check("text to video", (plain.mode, plain.frames, plain.width, plain.height),
      ("T2V", 123, 896, 512))
first = run(piece([{"assets": [asset("first_frame")]}]))[0]
check("a first frame", first.mode, "I2V")
strip = run(piece([{}, {"continue": True, "continue_audio": True}, {}]))
check("a continuation and a hard cut",
      [(p.mode, p.continues) for p in strip],
      [("T2V", False), ("I2V", True), ("T2V", False)])
check("every pass drops the padding", family.padding_frames(plain), 2)
check("footage beside a hard cut", len(run(piece([{}, CLIP]))), 1)

# ---- one pass, whatever the slider says ----------------------------------------

big = run(piece(short_edge=720))[0]
check("720p renders in one pass on the default finish",
      (big.width, big.height, big.refine), (1280, 720, None))
check("...and on a strip", [(p.width, p.refine) for p in
                            run(piece([{}, {}], short_edge=720, sample_edge=480))],
      [(1280, None), (1280, None)])
h3 = compiler.compile_single({"version": 2, "short_edge": 1152,
                              "segments": [{"prompt": "x", "duration_s": 5}]})
check("H3 still refines past its native edge", h3.refine is not None, True)

# ---- what it turns down ----------------------------------------------------------

refused("a last frame", piece([{"assets": [asset("last_frame")]}]), "last frame", "not in this version")
refused("both frames", piece([{"assets": [asset("first_frame"), asset("last_frame")]}]), "last frame")
refused("running into a clip", piece([{}, {**CLIP, "continue": True}]), "into a clip", "hard one")
for kind in ("image", "video", "audio"):
    refused(f"a reference {kind}", piece([{"assets": [asset("reference", kind)]}]),
            "Reference pictures", "not in this version")
cast = [{"handle": "anna", "from": ["ref-1"], "description": "a woman in her thirties"}]
refused("a cast picture",
        piece([{"prompt": "@anna waits"}], subjects=cast,
              assets=[{"handle": "ref-1", "kind": "image", "role": "reference", "filename": "a.png"}]),
        "cast member", "description")
refused("the face pass", piece(face={"on": True}), "face pass", "MAGI-2")
refused("the motion fix", piece([{"motion_fix": True}]), "motion fix")
refused("a guide", piece([{"assets": [asset("guide", "video")]}], guide={"on": True}), "ControlNet guide")
check("a drawing whose switch is off is ignored, as on every family",
      len(run(piece([{"assets": [asset("guide", "video")]}]))), 1)
refused("a guide LoRA", piece(guide_lora={"on": True, "lora": "x"}), "guide LoRA")
refused("ReDetail", piece(upscale="redetail"), "ReDetail", "not tested")
refused("a sound track", piece(sound=[{"filename": "a.wav", "at_s": 0, "in_s": 0, "out_s": 3}]),
        "sound lane")
refused("several GPUs", piece(models={**MODELS, "backend": "raylight"}), "one card")
refused("a GGUF model", piece(models={**MODELS, "dit": "magi2.gguf"}), "GGUF")
for slot, label in (("dit", "magi-2 model"), ("clip", "text encoder"), ("vae", "video vae")):
    refused(f"no {slot}", piece(models={**MODELS, slot: ""}), label)
refused("a quality the pack has not got", piece(sampling={"quality": "ultra"}), "ultra", "balanced")
refused("a RAM limit out of range", piece(sampling={"max_ram_gb": 900}), "max_ram_gb")


def payload_refused(label, payload, *fragments):
    try:
        family.compile({"request": {"prompt": "x"}, **payload}, None)
    except compiler.CompileError as exc:
        for fragment in fragments:
            if fragment not in str(exc):
                FAILURES.append(f"{label}: {str(exc)!r} does not say {fragment!r}")
        return
    FAILURES.append(f"{label}: accepted")


# Widths no timeline of this family writes any more, so off the payload.
payload_refused("a blended seam", {"continue": True, "feather": 7}, "blend", "single frame")
payload_refused("a blend into a clip", {"ends_on": True, "ends_feather": 7}, "blend")
payload_refused("a restored seam", {"continue": True, "seam_restore": 0.3}, "seam")
payload_refused("screens", {"request": {"prompt": "x", "screens": [{}]}}, "Screen replacement")

os.remove(sound_file)
refused("no sound decoder", piece(), "ear_vae.pyt", os.path.join(work.name, "magi2"))
magi2_fakes.sound(work.name)
nodes.NODE_CLASS_MAPPINGS = {}
refused("no pack", piece(), _pkg.magi2_pack.SOURCE, "not installed")
check("...and the piece is still MAGI-2's", compiler.piece_family(piece()), "magi2")
nodes.NODE_CLASS_MAPPINGS = magi2_fakes.nodes()

# ---- the prose ---------------------------------------------------------------------

words = [{"handle": "anna", "description": "a woman in her thirties, short grey hair"}]
said = run(piece([{"prompt": 'In the hall (S@anna) says, "Come in." @anna smiles.'}],
                 subjects=words, music="No music."))[0].prompt
check("a cast member is their description, and then their name", said,
      "Anna is a woman in her thirties, short grey hair.\n\n"
      'In the hall Anna says, "Come in." Anna smiles. No music.')
merged = run(piece([{"prompt": "A door opens."}, {"prompt": "A cat walks in.", "merge": True}]))[0]
check("merged shots are numbered paragraphs", merged.prompt,
      "This video has 2 shots.\n\nShot 1. A door opens.\n\nShot 2. A cat walks in.")
check("a single shot carries no label", plain.prompt, "a red room")
override = _pkg.magi2_refine.PROMPTING
check("the refiner's templates", override.templates, ("auto", "T2V", "I2V"))
for mode in ("T2V", "I2V"):
    written = override.system_prompt(mode, shape=override.reply_shape(mode, 2, shown=("img-1",)))
    check(f"{mode}'s instructions name no other model",
          [name for name in ("LTX", "H3", "Lightricks", "MiniMax") if name in written], [])
asked = override.user_message([{"text": "a cat", "mode": "T2V"}, {"text": "a dog", "mode": "I2V"}],
                              mode="T2V", cast=())
check("a card of another mode says so", "first frame" in asked, True)
check("the reply reads back", override.parse_reply(
    '{"shots": [{"body": "A cat."}], "overall_soundscape": "Purring.", "non_diegetic_music": "No music."}',
    "T2V", 1)["shots"], ["A cat."])

passed("MAGI-2 refuses by name what it does not do")
