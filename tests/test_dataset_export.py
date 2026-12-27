"""The folder a training set is exported to, read back.

    <comfy-venv>/bin/python3 tests/test_dataset_export.py

Clips are made on the spot at the rates and shapes people have, exported, and
opened again: 24 frames a second, a legal number of frames, sides a multiple of
32 and sound as long as the picture. The rest is what lies beside them: names
that cannot be mixed up, the captions, and what each trainer is told.

Needs PyAV, Pillow and torch, and skips itself without them.
"""

import base64
import io
import json
import os
import sys
import tempfile
import types
import wave
from fractions import Fraction

import layout
from harness import FAILURES, check, passed, skip

try:
    import av
    import numpy as np
    import torch  # noqa: F401
    from PIL import Image
except ImportError as missing:
    skip(str(missing))

pkg = layout.load("prompting", "crop", "dataset")
media = types.ModuleType("mmcpkg.media")


def rotation(container, stream):
    frame = next(container.decode(stream), None)
    container.seek(0)
    return int(round(float(getattr(frame, "rotation", 0) or 0)))


media.stream_rotation = rotation
media.turned = lambda array, turn: np.rot90(array, k=int(turn / 90) % 4).copy() if turn else array
sys.modules["mmcpkg.media"] = pkg.media = media
layout.load("stagehand_clip", "dataset_look", "dataset_write", "dataset_export")
dataset, export = pkg.dataset, pkg.dataset_export

source, out = tempfile.mkdtemp(prefix="dataset-from-"), tempfile.mkdtemp(prefix="dataset-to-")


def clip(name, seconds, rate=24, size=(320, 180), sound=True, stamps=None, turn=0):
    with av.open(os.path.join(source, name), "w") as made:
        video = made.add_stream("libx264", rate=rate)
        video.width, video.height, video.pix_fmt = *size, "yuv420p"
        video.options = {"preset": "ultrafast"}
        video.codec_context.time_base = Fraction(1, 1000)
        if turn:
            video.set_display_rotation(turn)
        voice = made.add_stream("aac", rate=44100, layout="stereo") if sound else None
        for n, at in enumerate(stamps or [n / rate for n in range(round(seconds * rate))]):
            frame = av.VideoFrame.from_ndarray(np.full((size[1], size[0], 3), n * 7 % 255, np.uint8), format="rgb24").reformat(format="yuv420p")
            frame.pts, frame.time_base = round(at * 1000), Fraction(1, 1000)
            made.mux(video.encode(frame))
        made.mux(video.encode(None))
        if voice:
            tone = np.sin(np.arange(round(seconds * 44100)) / 20).astype(np.float32) * 0.4
            frame = av.AudioFrame.from_ndarray(np.stack([tone, tone]), format="fltp", layout="stereo")
            frame.sample_rate, frame.pts = 44100, 0
            made.mux(voice.encode(frame))
            made.mux(voice.encode(None))


def recording(name, seconds, level=0.4):
    tone = (np.sin(np.arange(round(seconds * 16000)) / 9) * level * 32767).astype("<i2")
    with wave.open(os.path.join(source, name), "wb") as made:
        made.setnchannels(1)
        made.setsampwidth(2)
        made.setframerate(16000)
        made.writeframes(tone.tobytes())


clip("a.mp4", 3, rate=25)
clip("b.mp4", 9, rate=30, size=(180, 320))
clip("c.mp4", 4, stamps=[0, 0.1, 0.15, 0.9, 1.4, 1.45, 2.8, 3.6, 3.96], sound=False)
clip("d_mute.mp4", 2)
clip("tiny.mp4", 0.1)
clip("turned.mp4", 1, turn=90)
Image.new("RGB", (300, 200), "red").save(os.path.join(source, "a.png"))
sideways = Image.new("RGB", (300, 200), "blue")
tag = sideways.getexif()
tag[0x0112] = 6
sideways.save(os.path.join(source, "phone.jpg"), exif=tag)
recording("voice.wav", 4)
recording("silent.wav", 2, 0)
recording("blip.wav", 0.5)


def file(ident, name, kind="video", frame="g1", text="{s1} waves.", **more):
    captions = {model: {"parts": [["who", text]], "by": "hand"} for model in dataset.MODELS}
    return {"id": ident, "file": name, "kind": kind, "frame": frame, "captions": captions, **more}


def document(files, **more):
    return {"id": "mara-and-teo", "rev": 1, **dataset.clean({
        "name": "Mara and Teo", "teaches": "people",
        "subjects": [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"}, {"id": "s2", "name": "Teo", "word": "gwelt", "class": "man"}],
        "frames": [{"id": "g1", "name": "Mara", "subjects": ["s1"]}, {"id": "g2", "name": "Both", "subjects": ["s1", "s2"]},
                   {"id": "g3", "name": "Teo", "subjects": ["s2"]}], "files": files, **more})}


resolve = lambda name: os.path.join(source, name)
look = lambda row: export.measure(resolve(row["file"]), row["kind"])
write = lambda doc, model="h3", facts=None, **more: export.write(doc, facts or {}, model, out, look, resolve, **more)
plan = lambda files, model="h3", **more: export.plan(document(files, **more), {}, model, look)


def read(*parts):
    with open(os.path.join(out, *parts), encoding="utf-8") as handle:
        return handle.read()


def refused(label, work, says):
    try:
        work()
    except ValueError as problem:
        check(label, says in str(problem), True)
        return
    FAILURES.append(f"{label}: was not refused")


# ---- the arithmetic ----------------------------------------------------------

check("legal lengths", [export.legal(n) for n in (4, 5, 21, 22, 107, 123, 124, 900)], [0, 5, 5, 22, 107, 107, 124, 124])
check("a small clip is never scaled up", export.fitted(330, 200, "full"), (320, 192))
check("a large one comes to a quarter of a megapixel", export.fitted(1920, 1080, "0.25"), (672, 384))
check("one under 32 pixels is none", export.fitted(400, 20, "0.25"), (0, 0))

# ---- H3 for Fizgig -----------------------------------------------------------

files = [file("f1", "a.mp4"), file("f2", "b.mp4", trim={"start": 1, "end": 9}, frame="g2", text="{s1} and {s2} talk."),
         file("f3", "c.mp4", frame="g3", text="{s2}  waits.\nThen leaves."), file("f4", "d_mute.mp4"), file("f5", "a.mp4", mute=True),
         file("f6", "a.png", kind="image"), file("f7", "voice.wav", kind="audio", trim={"start": 0.5, "end": 3.5}),
         file("f8", "phone.jpg", kind="image", frame=None, text="A stranger."), file("f9", "turned.mp4"),
         file("fa", "a.png", kind="image", crop={"x": 0, "y": 0, "w": 0.5, "h": 1})]
doc = document(files)
untouched = {name: os.path.getmtime(resolve(name)) for name in os.listdir(source)}
ticks = []
done = write(doc, tell=ticks.append)
check("what was written is counted", (done["files"], done["counts"]), (10, {"picture": 3, "still": 0, "clip": 6, "voice": 1}))
check("and the bar reaches the end", (ticks[0], ticks[-1]), (0.0, 1.0))
home = os.path.join(out, "mara-and-teo", "h3")
listing = lambda folder: sorted(os.listdir(os.path.join(home, folder)))
check("a folder for each person, and one for nobody", sorted(os.listdir(home)), ["READ ME.txt", "dataset.json", "mara", "others", "teo"])
check("no two files in a folder share a caption", listing("mara"), sorted(
    f"{stem}{end}" for stem, ext in (("a", ".mp4"), ("b", ".mp4"), ("d_mute_", ".mp4"), ("a_mute", ".mp4"), ("a-2", ".png"), ("voice", ".wav"),
                                     ("turned", ".mp4"), ("a-3", ".png")) for end in (ext, ".txt")))

rows = {row["file"]: row for row in json.loads(read("mara-and-teo", "h3", "dataset.json"))["files"]}
for name, frames, size, sound in (("mara/a.mp4", 56, (320, 160), True), ("mara/b.mp4", 124, (160, 320), True), ("teo/c.mp4", 90, (320, 160), False),
                                  ("mara/d_mute_.mp4", 39, (320, 160), True), ("mara/a_mute.mp4", 56, (320, 160), False),
                                  ("mara/turned.mp4", 22, (160, 320), True)):
    with av.open(os.path.join(home, name)) as made:
        video = made.streams.video[0]
        check(f"{name}: its rate and size", (video.average_rate, (video.width, video.height), video.codec_context.pix_fmt), (24, size, "yuv420p"))
        check(f"{name}: its frames", sum(1 for _ in made.decode(video)), frames)
        check(f"{name}: is said", rows[name]["frames"], frames)
        check(f"{name}: a sound track", len(made.streams.audio), int(sound))
    if sound:
        with av.open(os.path.join(home, name)) as made:
            track = made.streams.audio[0]
            # The encoder rounds up to whole blocks of 1024 samples.
            check(f"{name}: sound as long as the picture", abs(float(track.duration * track.time_base) - frames / 24) < 0.03, True)
with wave.open(os.path.join(home, "mara", "voice.wav")) as made:
    check("a recording is cut to a legal length, at its own rate", (made.getnframes(), made.getframerate()), (round(56 / 24 * 16000), 16000))
with open(os.path.join(home, "mara", "a-2.png"), "rb") as one, open(resolve("a.png"), "rb") as other:
    check("a picture with nothing to do is copied", one.read() == other.read(), True)
check("one on its side is turned", Image.open(os.path.join(home, "others", "phone.png")).size, (200, 300))
check("a crop is applied", Image.open(os.path.join(home, "mara", "a-3.png")).size, (150, 200))
check("a caption is one line", read("mara-and-teo", "h3", "teo", "c.txt"), "gwelt, a man waits. Then leaves.\n")
check("two people, both words", read("mara-and-teo", "h3", "mara", "b.txt"), "zwxem, a woman and gwelt, a man talk.\n")
steps = read("mara-and-teo", "h3", "READ ME.txt")
check("the steps name the folders and the word to prompt with", ["mara/ is zwxem, woman" in steps, "with: zwxem, gwelt." in steps, "More than one subject" in steps], [True] * 3)

# ---- LoRA Isolation ----------------------------------------------------------

photo = lambda ident, frame, text: file(ident, "a.png", kind="image", frame=frame, text=text)
several = [photo("f1", "g1", "{s1} waves."), photo("f2", "g2", "{s1} and {s2} talk. {s2} laughs at Gwelt, a mango."), photo("f3", "g3", "{s2} waits."),
           photo("f4", None, "A stranger.")]
apart = document(several)
says = lambda doc, at, model="krea2": export.caption(doc, doc["files"][at], model)
steps_of = lambda doc, model="krea2": export.readme(doc, model, export.plan(doc, {}, model, look))
check("Fizgig joins only the folder's own person, so the other one is written joined", says(apart, 1),
      "zwxem, a woman and gweltman talk. gweltman laughs at gweltman, a mango.\n")
check("somebody alone in their folder is left to Fizgig", (says(apart, 0), says(apart, 2)), ("zwxem, a woman waves.\n", "gwelt, a man waits.\n"))
check("a trigger that was typed is joined as well", says(document([*several[:1], photo("f2", "g2", "zwxem, a woman and gwelt, a man."), several[2]]), 1),
      "zwxem, a woman and gweltman.\n")
plain = "zwxem, a woman and gwelt, a man talk. gwelt laughs at Gwelt, a mango.\n"
check("nothing is joined where Isolation is not used", [says(document(several, **more), 1, model) for model, more in (
    ("h3", {}), ("krea2", {"trainer": "ai-toolkit"}), ("krea2", {"training": "full"}), ("krea2", {"isolation": {"krea2": False}}))], [plain] * 4)
check("nor where only one of them has a folder", says(document(several[:2]), 1), plain)
told = steps_of(apart)
check("the steps turn it on, and prompt with the joined words", ["Turn on LoRA Isolation." in told, "with: zwxemwoman, gweltman." in told, "Leave it out" in told, "1.6 times" in told],
      [True, True, True, False])
check("one person is prompted with the plain word", ["with: zwxem." in steps_of(document(several[:1])), "Isolation" in steps_of(document(several[:1]))], [True, False])
kinds = document(several, subjects=[{"id": "s1", "name": "Mara", "word": "zwxem", "class": "young woman"}, {"id": "s2", "name": "Bot", "word": "gwelt", "class": "robot"}])
check("Fizgig joins the last word of what they are, and is told what it cannot read", ["with: zwxemwoman, gweltrobot." in steps_of(kinds), "type what they are: gwelt is robot." in steps_of(kinds)], [True, True])
shared = document([photo("f1", "g1", "{s1} waves."), photo("f2", "g2", "{s1} and {s2} talk.")])
check("somebody without a folder is not left out of the steps", ["Teo (gwelt) has no folder" in steps_of(shared), "cannot be turned on" in steps_of(shared),
      "with: zwxem, gwelt." in steps_of(shared)], [True] * 3)
faced = document([{**photo("f1", "g1", "{s1}."), "face": True}, {**photo("f2", "g1", "{s1}."), "face": True}, {**photo("f3", "g2", "{s1}, {s2}."), "face": True}, photo("f4", "g1", "{s1}.")])
names = lambda doc: [row["name"] for row in export.plan(doc, {}, "krea2", look)]
check("a face crop goes by the name Fizgig looks for, one of two people does not", names(faced), ["FaceCrop_a", "FaceCrop_a-2", "a", "a-2"])
check("and no crop does for ai-toolkit", names({**faced, "trainer": "ai-toolkit"}), ["a", "a-2", "a-3", "a-4"])
check("two of a kind take longer", "1.6 times" in steps_of(document(several, subjects=[{"id": one, "name": one, "word": word, "class": "man"} for one, word in (("s1", "zwxem"), ("s2", "gwelt"))])), True)
check("on H3 the version is said", "9.7.6" in steps_of(document(several, isolation={"h3": True}), "h3"), True)
check("the sources are as they were", {name: os.path.getmtime(resolve(name)) for name in os.listdir(source)}, untouched)

# ---- the pictures models -----------------------------------------------------

stills = document([file("f1", "a.mp4", still={"at": 1.0, "by": "hand"}, captions={"moss": {
    "parts": [["who", "{s1} waves in a yard."]], "shorter": [[["who", "{s1} waves."]], [["who", "{s1}"]]], "by": "hand"}}),
    file("f2", "voice.wav", kind="audio")], lengths={"moss": "three"})
write(stills, "moss")
home = os.path.join(out, "mara-and-teo", "moss")
check("a clip is its still, and a recording is left out", listing("mara"), ["a_still.png", "a_still.txt"])
check("at the clip's own size", Image.open(os.path.join(home, "mara", "a_still.png")).size, (320, 180))
check("three captions are three lines", read("mara-and-teo", "moss", "mara", "a_still.txt"),
      "zwxem, a woman waves in a yard.\nzwxem, a woman waves.\nzwxem, a woman\n")
check("and Fizgig is to be told", "Several captions per picture" in read("mara-and-teo", "moss", "READ ME.txt"), True)
stills["trainer"] = "ai-toolkit"
write(stills, "moss")
check("ai-toolkit gets the long one", read("mara-and-teo", "moss", "mara", "a_still.txt"), "zwxem, a woman waves in a yard.\n")
job = read("mara-and-teo", "moss", "ai-toolkit.yaml")
check("its job names the file to train on", ('name_or_path: "OpenMOSS-Team/MOSS-Image-Base"' in job, json.dumps(os.path.join(os.path.realpath(home), "mara")) in job), (True, True))
check("the export before is kept", os.listdir(os.path.join(out, "mara-and-teo", ".versions", "moss")), ["0001"])

# ---- H3 for ai-toolkit -------------------------------------------------------

spoken = {"parts": [["who", "{s1} strides"], ["cam", ". The camera is static."], ["sound", " She speaks in a low voice,"], ["words", ' saying "We land at six."'],
                    ["sound", " Heels on a hard floor."]], "by": "hand"}
talk = document([file("f1", "a.mp4", captions={"h3": spoken}, heard={"words": [{"text": "We land at six", "language": "French"}], "music": "a waltz"})],
                trainer="ai-toolkit")
say = lambda row=None, facts=None, **more: export.caption({**talk, **more}, {**talk["files"][0], **(row or {})}, "h3", facts)
OWN = "integrated_multimodal_description: [Shot 1] Live-action. {s1} waits.\n\noverall_soundscape: Rain.\n\nnon_diegetic_music: N/A"
for trainer in ("ai-toolkit", "fizgig"):
    own = say({"captions": {"h3": {"parts": [["who", OWN]], "by": "hand"}}}, trainer=trainer)
    check(f"H3's own fields go out as they came in, for {trainer}", (own.count("integrated_multimodal_description:"), own.endswith("waits.\n\noverall_soundscape: Rain.\n\nnon_diegetic_music: N/A\n")), (1, True))
check("the three fields", say(), "integrated_multimodal_description: [Shot 1] Live-action. zwxem, a woman strides. The camera is static. She speaks in a low voice "
      "(S1), saying: <d>[French] We land at six.</d>\n\noverall_soundscape: Heels on a hard floor.\n\nnon_diegetic_music: a waltz\n")
check("the kind of picture comes from the look", "[Shot 1] 2D-animated. " in say(facts={"seen": {"look": "an anime drawing"}}), True)
check("and is left out of a style set", "[Shot 1] zwxem" in say(teaches="style"), True)
silent = say({"mute": True})
check("a clip without its sound says none", ("<d>" in silent, silent.count("N/A")), (False, 2))
still = say({"kind": "image", "captions": {"h3": {"parts": [["who", "{s1} waits"]]}}})
check("a picture holds still", (still.count("N/A"), "waits. The camera is static." in still), (2, True))
write(talk)
check("its job leaves the path to the trainer", ["\n  name_or_path" in read("mara-and-teo", "h3", "ai-toolkit.yaml"), "auto_frame_count: true" in read("mara-and-teo", "h3", "ai-toolkit.yaml")],
      [False, True])

# ---- what a model watches is what is written ---------------------------------


def lights(source):
    with av.open(source) as container:
        stream = container.streams.video[0]
        pictures = [frame.to_ndarray(format="rgb24") for frame in container.decode(stream)]
        return stream.average_rate, pictures[0].shape[:2], np.array([picture.mean() for picture in pictures]), len(container.streams.audio)


row = file("f1", "a.mp4", trim={"start": 0.5, "end": 2.6}, crop={"x": 0, "y": 0, "w": 0.5, "h": 1})
one, shot = document([row]), os.path.join(out, "one.mp4")
planned = export.plan(one, {}, "h3", look)[0]
export._write_one(os.path.join(source, "a.mp4"), shot, planned, one["files"][0])
url = export.watched(one, one["files"][0], os.path.join(source, "a.mp4"))
(rate, size, seen, voices), (rate_out, size_out, written, _) = lights(io.BytesIO(base64.b64decode(url.split(",")[1]))), lights(shot)
check("the same frames, rate and framing, without the sound", (rate, size, len(seen), voices), (rate_out, size_out, len(written), 0))
check("and they are the same moments", bool(np.abs(seen - written).max() < 3), True)
check("one that cannot be exported is not watched", export.watched(one, document([file("f1", "tiny.mp4")])["files"][0], os.path.join(source, "tiny.mp4")), None)

# ---- what cannot be written --------------------------------------------------

problem = lambda *given, **more: plan([file("f1", *given[:1], **more)], *given[1:])[0].get("problem")
check("each is said before anything is written", [
    problem("tiny.mp4"), problem("blip.wav", kind="audio"), problem("a.mp4", "krea2"), problem("nowhere.mp4"),
    problem("a.mp4", trim={"start": 5, "end": 6}), problem("a.png", kind="image")], ["too_short", "short_voice", "no_still", "unreadable", "too_short", None])
one = export.plan(doc, {}, "h3", look, only="fa")
check("one file alone goes by the name it will have", [(row["name"], row["width"]) for row in one], [("a-3", 150)])
before = read("mara-and-teo", "h3", "dataset.json")
refused("silence", lambda: write(document([file("f1", "a.png", kind="image"), file("f2", "silent.wav", kind="audio")])), "silent")
refused("a file with no caption", lambda: write(document([file("f1", "a.png", kind="image", captions={})])), "no caption")


def stop(share):
    if share:
        raise KeyboardInterrupt


try:
    write(doc, tell=stop)
    FAILURES.append("a cancelled export went on")
except KeyboardInterrupt:
    pass
check("what stood there stands", read("mara-and-teo", "h3", "dataset.json"), before)
check("and nothing half-written is left", [name for name in os.listdir(os.path.join(out, "mara-and-teo")) if name.startswith(".staging")], [])

passed("an export is what each trainer takes")
