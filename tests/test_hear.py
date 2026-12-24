"""What is heard in a file of a training set: the answers made into a record,
whose voice it is, the stretch that is listened to, and which files are missing.

    python3 tests/test_hear.py

No model: `answers` here is a function. The sound is made on the spot, and that
part skips without PyAV and torch.
"""

import os
import sys
import tempfile
import types

import layout
from harness import check, passed

pkg = layout.load("prompting", "refine_remote", "crop", "dataset", "dataset_look", "mossaudio", "whisper_check", "hear")
hear, moss = pkg.hear, pkg.mossaudio

# ---- the answers -------------------------------------------------------------

asked = hear.questions()
check("the questions", list(asked), ["words", "check", "voices", "sounds", "music"])
said = {"words": '0.4 - 1.9 [English]: We land at six.\n[2.0s - 2.6s] (french): "Bien sûr."\n- 0:03 to 0:04: Nobody move', "check": "We land at six! Bien sur. Nobody move.",
        "voices": "0.4 - 1.9: a woman, low and calm.\n2.0-2.6: a man", "sounds": "0.0: heels on a hard floor.\n1.2 - 1.5: a door", "music": "None."}
found = hear.record(said, 10.0, 5.0)
check("words with times, shifted by the trim", [(row["start"], row["end"], row["text"], row["language"]) for row in found["words"]],
      [(10.4, 11.9, "We land at six.", "English"), (12.0, 12.6, "Bien sûr.", "French"), (13.0, 14.0, "Nobody move", "")])
check("a sentence the second pass did not hear is not sure", [row["sure"] for row in found["words"]], [True, False, True])
check("voices", [(row["start"], row["voice"]) for row in found["voices"]], [(10.4, "a woman, low and calm"), (12.0, "a man")])
check("sounds and music", (found["sounds"], found["music"]), ([{"start": 10.0, "what": "heels on a hard floor"}, {"start": 11.2, "what": "a door"}], ""))
bare = hear.record({"words": "We land at six.", "check": "we land at six", "voices": "none", "sounds": "None", "music": "A slow waltz."}, 2.0, 3.0)
check("a line without a time is about the whole of it", bare["words"], [{"start": 2.0, "end": 5.0, "text": "We land at six.", "language": "", "sure": True}])
check("a time past the end is the end", hear.record({"words": "1 - 99: Go", "check": "go"}, 0.0, 3.0)["words"][0]["end"], 3.0)
check("3 men is not a time", hear.record({"words": "3 men walk in", "check": ""}, 0.0, 3.0)["words"][0]["text"], "3 men walk in")
none = hear.record({"words": "None", "voices": "0 - 1: a woman", "sounds": "none", "music": "There is no music in this audio."}, 0.0, 1.0)
check("nothing heard", (none["words"], none["voices"], none["sounds"], none["music"]), ([], [], [], ""))

# ---- whose voice -------------------------------------------------------------


def whose(*people, start=10.0):
    seen = {"people": [{"subject": subject, "mouth_moves": spans} for subject, spans in people]}
    return [(row["who"], row.get("unclear", False)) for row in hear.matched(found, seen, start)["voices"]]


check("the one whose mouth moves", whose(("s1", [[0.4, 1.8]]), ("s2", [[2.0, 2.6]])), [("s1", False), ("s2", False)])
check("two alike, or nobody", whose(("s1", [[0.4, 1.8]]), ("s2", [[0.5, 1.8]])), [("", True), ("", True)])
check("a stranger speaks", whose(("s1", []), ("", [[0.0, 3.0]])), [("", False), ("", False)])
check("nobody has a name, nothing to ask", whose(("", [])), [("", False), ("", False)])

# ---- the stretch, and the files ----------------------------------------------

folders = types.ModuleType("folder_paths")
folders.get_full_path = lambda folder, name: "/models/" + name if name.endswith("1-of-00003.safetensors") else None
sys.modules["folder_paths"] = folders
check("what is missing, with a link", [(row["file"], row["folder"], row["url"].startswith("https://huggingface.co/OpenMOSS-Team/")) for row in hear.missing()],
      [(f"moss-audio-4b/model-0000{n}-of-00003.safetensors", "audio_encoders", True) for n in (2, 3)])
check("so it cannot listen", hear.available(), False)

try:
    import av
    import numpy as np
    import torch  # noqa: F401
except ImportError as missing:
    print(f"skipped the sound: {missing}")
else:
    path = os.path.join(tempfile.mkdtemp(prefix="hear-"), "a.wav")
    rate = 44100
    # Silence, then from 2 s on a tone.
    tone = (np.sin(np.arange(6 * rate) * 0.06) * 12000 * (np.arange(6 * rate) >= 2 * rate)).astype(np.int16)
    with av.open(path, "w") as out:
        stream = out.add_stream("pcm_s16le", rate=rate, layout="mono")
        frame = av.AudioFrame.from_ndarray(tone[None], format="s16", layout="mono")
        frame.sample_rate = rate
        out.mux(stream.encode(frame))
        out.mux(stream.encode(None))
    heard = []

    def answers(sound, questions):
        heard.append(sound)
        return ["0.5 - 1: Go", "Go", "0.5 - 1: a man", "none", "none"]

    row = hear.listen(path, 1.5, 4.0, answers)
    loud = heard[0].abs() > 0.05
    check("the trim is what is listened to", (len(heard[0]), abs(int(loud.nonzero()[0]) - 8000) < 80), (40000, True))
    check("and times are the source's", (row["words"][0]["start"], row["words"][0]["sure"]), (2.0, True))
    check("silence is asked nothing", (hear.listen(path, 0.0, 1.5, answers)["words"], len(heard)), ([], 1))
    whisper = pkg.whisper_check
    looked_up = whisper.found
    whisper.found = lambda: {"package": "whisper", "name": "small", "path": "/small.pt"}
    given = []

    def second(which, samples):
        given.append((which["name"], samples.dtype.name, len(samples)))
        return "en", [(0.5, 1.0, " Go."), (2.0, 30.0, " Now."), (3.0, 3.0, " ")]

    check("Whisper's words, in the source's seconds and no longer than the sound", hear.second(path, 1.5, 4.0, second),
          [{"start": 2.0, "end": 2.5, "text": "Go.", "language": "English", "sure": True},
           {"start": 3.5, "end": 4.0, "text": "Now.", "language": "English", "sure": True}])
    check("it is given the same stretch", given, [("small", "float32", 40000)])
    check("and silence is not", (hear.second(path, 0.0, 1.5, second), len(given)), ([], 1))

    def broken(which, samples):
        raise RuntimeError("bad weights")

    try:
        hear.second(path, 1.5, 4.0, broken)
        check("a Whisper that fails is said", "ran", "refused")
    except ValueError as problem:
        check("a Whisper that fails is said", "bad weights" in str(problem), True)
    whisper.found = looked_up
    try:
        hear.listen(path, 0.0, 1.5)
        check("no files, no listening", "ran", "refused")
    except ValueError as problem:
        check("no files, no listening", "model-00002" in str(problem), True)

# ---- which Whisper -----------------------------------------------------------

whisper = pkg.whisper_check
cache = tempfile.mkdtemp(prefix="whisper-")
os.environ["XDG_CACHE_HOME"] = cache
hub = types.ModuleType("huggingface_hub.constants")
hub.HF_HUB_CACHE = os.path.join(cache, "hub")
sys.modules.update({"huggingface_hub": types.ModuleType("huggingface_hub"), "huggingface_hub.constants": hub})


def put(name, size):
    path = os.path.join(cache, *name.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as out:
        out.write(b"0" * size)


here = {"whisper", "faster_whisper"}
whisper._installed = lambda package: package in here
check("installed, but without weights: none, and nothing is fetched", whisper.found(), None)
put("whisper/small.pt", 20)
put("whisper/base.pt", 10)
put("whisper/medium.en.pt", 30)
check("the largest that knows more than English", whisper.found()["name"], "small")
snapshot = "hub/models--Systran--faster-whisper-large-v3/snapshots/abc/"
put(snapshot + "model.bin", 5)
put(snapshot + "config.json", 1)
check("one whose tokenizer would be fetched is passed over", whisper.found()["package"], "whisper")
put(snapshot + "tokenizer.json", 1)
check("with it, it is asked by its folder", (whisper.found()["name"], whisper.found()["path"]), ("large-v3", os.path.join(cache, *snapshot.strip("/").split("/"))))
here.clear()
check("weights without a package are no use", whisper.found(), None)

# ---- the prompt --------------------------------------------------------------

check("tokens of a window, and of a short one", [moss.tokens_of(frames) for frames in (400, 92, 1)], [50, 12, 1])
check("the time stands after every two seconds", moss.placeholders(52, list(range(10))),
      [moss.AUDIO] * 25 + [2] + [moss.AUDIO] * 25 + [4] + [moss.AUDIO] * 2)
check("the tenth second is two digits", moss.placeholders(125, list(range(10)))[-2:], [1, 0])

passed("what is heard")
