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
                   "prompting", "magi2_grammar", "magi2_pack", "magi2_render", "magi2_refine")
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


CLIP = {"kind": "clip", "filename": "cut.mp4", "duration_s": 4, "width": 1920, "height": 1080}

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
last = run(piece([{"assets": [asset("last_frame")]}]))[0]
both = run(piece([{"assets": [asset("first_frame"), asset("last_frame")]}]))[0]
into = run(piece([{}, {**CLIP, "continue": True}]))[0]
check("a last frame, both, and running into a clip", (last.mode, both.mode, into.mode),
      ("L2V", "FL2V", "L2V"))
check("what each decodes to around its frames",
      [(family.lead_frames(p), family.padding_frames(p)) for p in (plain, first, last, both, into)],
      [(0, 2), (0, 2), (6, 4), (0, 6), (6, 4)])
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

refused("the face pass", piece(face={"on": True}), "face pass", "MAGI-2")
refused("the motion fix", piece([{"motion_fix": True}]), "motion fix")
refused("a guide", piece([{"assets": [asset("guide", "video")]}], guide={"on": True}), "ControlNet guide")
check("a drawing whose switch is off is ignored, as on every family",
      len(run(piece([{"assets": [asset("guide", "video")]}]))), 1)
refused("a guide LoRA", piece(guide_lora={"on": True, "lora": "x"}), "guide LoRA")
refused("ReDetail", piece(upscale="redetail"), "ReDetail", "not tested")


def track(at, seconds):
    return {"filename": "a.wav", "at_s": at, "in_s": 0, "out_s": seconds}


check("a track from the first frame, ending early", len(run(piece(sound=[track(0, 3)]))), 1)
refused("a track that starts late", piece(sound=[track(2, 2)]), "from its first frame")
refused("two tracks with a gap", piece(sound=[track(0, 1), track(3, 1)]), "gap")
refused("a saved reference", piece([{"assets": [asset("reference", filename="refmod:cast/anna")]}]),
        "RefMod", "@ref-1")
refused("too many clips", piece([{"assets": [
    {"handle": f"vid-{n}", "kind": "video", "role": "reference", "filename": "a.mp4"}
    for n in range(1, 12)]}]), "at most 10", "11")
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
cast = [{"handle": "anna", "from": ["ref-1", "ref-2"], "voice": "ref-3",
         "description": "a woman in her thirties"}]
pool = [{"handle": "ref-1", "kind": "image", "role": "reference", "filename": "anna.png"},
        {"handle": "ref-2", "kind": "image", "role": "reference", "filename": "side.png"},
        {"handle": "ref-3", "kind": "audio", "role": "reference", "filename": "voice.wav"}]
shot = {"prompt": "@anna stands in @img-1. @anna waves to the beat of @vid-1.", "assets": [
    {"handle": "img-1", "kind": "image", "role": "reference", "filename": "hall.png", "takes": "scene"},
    {"handle": "vid-1", "kind": "video", "role": "reference", "filename": "dance.mp4", "takes": "motion"}]}
cited = run(piece([shot], subjects=cast, assets=pool))[0]
files = [a.filename for a in _pkg.magi2_grammar.reference_assets(
    cited.ref_images, cited.ref_videos, cited.ref_audios)]
check("references keep their mode", cited.mode, "REF2V")
for name, filename in (("this place", "hall.png"), ("the movement in this clip", "dance.mp4"),
                       ("Anna. Keep what they look like", "anna.png")):
    line = f"ref_{files.index(filename) + 1}: {name}"
    check(f"the prompt says what {filename} is for, by its number", line in cited.prompt, True)
ref = {name: f"ref_{files.index(name) + 1}" for name in files}
check("the cast is named against its files", [line in cited.prompt for line in (
    f"Anna is a woman in her thirties. Anna is shown in {ref['anna.png']} and {ref['side.png']}. "
    f"Anna speaks with the voice in {ref['voice.wav']}.",
    f"Anna from {ref['anna.png']} stands in {ref['hall.png']}. Anna waves to the beat of {ref['dance.mp4']}.",
    _pkg.magi2_grammar.NOT_SHOWN)], [True, True, True])
check("no notation of another model's is left", "<" in cited.prompt, False)
alone = run(piece([{"assets": [asset("reference", "audio", filename="v.wav", takes="voice")]}]))[0]
check("a voice may come alone", ("ref_1: this voice" in alone.prompt,
                                 _pkg.magi2_grammar.NOT_SHOWN in alone.prompt), (True, False))

merged = run(piece([{"prompt": "A door opens."}, {"prompt": "A cat walks in.", "merge": True}]))[0]
check("merged shots are numbered paragraphs", merged.prompt,
      "This video has 2 shots.\n\nShot 1. A door opens.\n\nShot 2. A cat walks in.")
check("a single shot carries no label", plain.prompt, "a red room")
override = _pkg.magi2_refine.PROMPTING
check("the refiner's templates", override.templates,
      ("auto", "REF2V", "T2V", "I2V", "L2V", "FL2V"))
for mode in override.templates[1:]:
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
