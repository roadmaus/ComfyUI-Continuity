"""`/continuity/dataset`: the Dataset bench's doors.

The store is `creator/dataset.py`. The status is part of the answer: 404 for a
set that is not there, 409 for a save from a tab that is behind, 400 for a
document that cannot be kept, each with a sentence in `error`.

**Looking and writing read the set off the disk.** The browser saves before it
asks and sends ids, so there is one document and a request a render held up for
ten minutes is still about the set as it is by then. What they answer is not
put into the document here: that has one writer, the browser. Facts are the
server's own, and are on the disk before they are answered.

**None of these requests thinks**, whatever the refiner is set to. Each is a small
question with its answer in front of it, there are hundreds of them in a run, and
a trace on every one is most of the wait. It also costs the schema, which is not
sent to a model that thinks. Stagehand's own conversation follows the setting.

A server's model answers on the socket and one in ComfyUI is a job on its
queue, as everywhere (`jobs.py`). `stop` closes a server's connection; a job is
cancelled the way ComfyUI cancels any prompt.
"""

import asyncio
import base64
import concurrent.futures
import functools
import io
import json
import os
import secrets
import time

from aiohttp import web

from server import PromptServer

from .. import crop as framing
from .. import dataset, dataset_checks, dataset_export, dataset_look, dataset_masks, dataset_shots, dataset_sift, dataset_write, hear, jobs, media, outputs, refine_local, refine_remote, stagehand, whisper_check
from ..families import refine
from ..guard import same_origin

# Cooler than a rewrite: a set wants the same words for the same things.
TEMPERATURE = 0.2

# run id -> the connection its request waits on.
_running = {}


def dataset_root():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), "continuity", "datasets")


def _gone(held):
    """The ids of the files whose source is no longer in ComfyUI's folders."""
    import folder_paths

    return [file["id"] for file in held["files"] if not folder_paths.exists_annotated_filepath(file["file"])]


def _stamp(filename):
    """What a source file is known by. Not its path: a moved install is no
    reason to look at everything again."""
    return list(media.stamp(filename)[1:])


def _changed(held, facts):
    """The ids of the files that are not the ones that were looked at."""
    out = []
    for file in held["files"]:
        known = facts.get(file["id"]) or {}
        of = known.get("of") or known.get("listened")
        try:
            if of and of.get("stamp") != _stamp(file["file"]):
                out.append(file["id"])
        except media.MediaError:
            continue  # gone, and said as that
    return out


def _measured_of(held):
    """What was measured of the files, where it is still about them."""
    records, out = dataset_sift.load(dataset_root(), held["id"]), {}
    for file in held["files"]:
        try:
            if file["id"] in records and dataset_sift.fresh(records[file["id"]], file, _stamp(file["file"])):
                out[file["id"]] = records[file["id"]]
        except media.MediaError:
            continue  # gone, and said as that
    return out


def _state(held):
    """What is only known on this side of a document."""
    root = dataset_root()
    facts, gone = dataset.facts(root, held["id"]), _gone(held)
    changed = _changed(held, facts)
    return {"facts": facts, "gone": gone, "changed": changed, "checks": dataset_checks.run(held, facts, gone, changed, dataset_masks.wrong(root, held), _measured_of(held))}


async def _answer(work, *args):
    """Run the blocking half off the loop, and say a refusal with its status."""
    try:
        return web.json_response(await asyncio.get_running_loop().run_in_executor(None, functools.partial(work, *args)))
    except dataset.Conflict as problem:
        return web.json_response({"error": str(problem)}, status=409)
    except dataset.Missing as problem:
        return web.json_response({"error": str(problem)}, status=404)
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)
    except OSError as problem:
        return web.json_response({"error": f"the set's folder could not be used: {problem}"}, status=500)


async def _body(request):
    try:
        body = await request.json()
    except ValueError:
        body = None
    return body if isinstance(body, dict) else {}


@PromptServer.instance.routes.get("/continuity/dataset/list")
async def every(request):
    """-> `{sets: [{id, name, teaches, shown, files, captioned, cover, changed}], models}`."""
    return await _answer(lambda: {"sets": dataset.listing(dataset_root()), "models": dataset.models()})


@PromptServer.instance.routes.get("/continuity/dataset/set")
async def one(request):
    """`?id=` -> `{set, facts, gone, changed, checks, models}`."""
    def read(ident):
        held = dataset.load(dataset_root(), ident)
        dataset_masks.sweep(dataset_root(), held)
        return {"set": held, **_state(held), "models": dataset.models()}

    return await _answer(read, request.query.get("id", ""))


@PromptServer.instance.routes.post("/continuity/dataset/save")
@same_origin
async def save(request):
    """`{set, masks_from?}` -> `{id, rev, gone, changed, checks}`. A set without an
    id is a new one, and `masks_from` the set it is a copy of."""
    body = await _body(request)

    def keep():
        kept = dataset.save(dataset_root(), body.get("set"), body.get("masks_from"))
        state = _state(dataset.load(dataset_root(), kept["id"]))
        del state["facts"]
        return {**kept, **state}

    return await _answer(keep)


@PromptServer.instance.routes.post("/continuity/dataset/remove")
@same_origin
async def remove(request):
    """`{id}` -> `{id}`. The set moves to `.removed/`; nothing is deleted."""
    body = await _body(request)
    return await _answer(lambda: dataset.remove(dataset_root(), body.get("id")))


# ---- the model ---------------------------------------------------------------


def _tensor(url):
    from PIL import Image

    # At the size it was made for the request, not the refiner's.
    return refine_local.to_tensor(Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))), dataset_look.PICTURE_EDGE)


def _asker(body, held):
    """`ask(system, content, schema, tokens)` for the backend a request names."""
    def budget(tokens):
        # Ours, or the refiner's where that is more: an answer that is cut off
        # tells the person to raise that setting, and raising it has to help.
        return max(tokens, int(body.get("max_tokens") or 0))

    if body.get("backend") == "remote":
        def ask(system, content, schema, tokens):
            return refine_remote.chat(body["model"], system, content, temperature=TEMPERATURE, max_tokens=budget(tokens),
                                      prefill="", schema=schema, eject=body.get("eject") is True, reasoning=False, held=held)
        return ask

    device = str(body.get("device") or "").strip()

    def ask(system, content, schema, tokens):
        words, images = dataset_look.as_turn(content)
        return refine_local.chat(body["model"], system, words, [_tensor(url) for url in images], temperature=TEMPERATURE,
                                 max_tokens=budget(tokens), prefill="", reasoning=False, **({"device": device} if device else {}))
    return ask


def _find(body):
    """The set and the file a request names, as they are on the disk now."""
    held = dataset.load(dataset_root(), body.get("id"))
    file = next((file for file in held["files"] if file["id"] == body.get("file")), None)
    if file is None:
        raise dataset.Missing("the file is no longer in the set")
    return held, file


def _faces(held, subjects, besides, ask):
    """The head of each subject, out of the picture that says who they are, where
    the set names one. One that cannot be opened is left out: the checks say its
    file is gone. Where the head is, is asked once and kept with that file."""
    from PIL import Image, ImageOps

    root = dataset_root()

    def picture(file):
        crop = dataset_look.framing.parse(file["crop"], "the face")
        path = media.resolve(file["file"])
        if file["kind"] == "video":
            at = dataset_write.still_time(file, dataset.facts(root, held["id"]).get(file["id"]))
            return dataset_look.frame_at(path, at if at is not None else dataset_look.window(file)[0], crop)
        with Image.open(path) as opened:
            return dataset_look.framing.pil(ImageOps.exif_transpose(opened), crop).convert("RGB")

    def cut(file, subject):
        whole = picture(file)
        known = dataset.facts(root, held["id"]).get(file["id"]) or {}
        of = [_stamp(file["file"]), file["crop"], file["trim"], (file["still"] or {}).get("at"), subject["class"]]
        found = (known.get("heads") or {}).get(subject["id"])
        if not found or found["of"] != of:
            found = {"of": of, "box": dataset_look.head(whole, subject, ask)}
            dataset.keep_facts(root, held["id"], file["id"], {**known, "heads": {**(known.get("heads") or {}), subject["id"]: found}})
        return dataset_look.headshot(whole, found["box"]) if found["box"] else whole

    out = {}
    for subject in subjects:
        file = next((file for file in held["files"] if file["id"] == subject["face"] and file["id"] != besides), None)
        try:
            if file is not None:
                out[subject["id"]] = cut(file, subject)
        except (media.MediaError, ValueError, OSError):
            continue
    return out


def _look(body, held_open=None):
    """One file looked at, or only its still where the rest of what was seen
    still holds -> `{facts}`, kept already."""
    root = dataset_root()
    held, file = _find(body)
    if file["kind"] == "audio":
        raise ValueError("a recording has nothing to look at")
    ask = _asker(body, held_open)
    who = dataset.who_in(held, file) if held["teaches"] == "people" else []
    subjects = [one for one in held["subjects"] if one["id"] in who]
    path, stamp = media.resolve(file["file"]), _stamp(file["file"])
    before = dataset.facts(root, held["id"]).get(file["id"])
    at = (file["still"] or {}).get("at")
    if body.get("again") is not True and file["kind"] == "video" and at is not None and dataset_look.fresh(before, file, stamp):
        found = dataset_look.look_at_still(file, path, before, at, ask, subjects)
    else:
        video = body.get("backend") == "remote" and file["kind"] == "video" and stagehand.sees_video(
            refine_remote.converse, body["model"], held_open)
        notes = [note for note in held["notes"] if (note["on"] or {}).get("file") == file["id"] and note["text"].strip()]
        found = dataset_look.look(file, path, stamp, ask, subjects, _faces(held, subjects, file["id"], ask), notes, video, body["model"],
                                  dataset_look.doubted(file) if dataset_look.fresh(before, file, stamp) else None)
        # A still chosen by hand stands, and the model's choice was another one.
        chosen = file["still"] and file["still"]["by"] == "hand" and file["still"]["at"]
        start, end = dataset_look.window(file, (found["of"].get("seconds")))
        if chosen and start <= chosen < max(end, (file["trim"] or {}).get("end") or end) and chosen != found["still"]["at"]:
            found = dataset_look.look_at_still(file, path, found, chosen, ask, subjects)
        found.update({key: before[key] for key in ("heard", "listened", "heads") if before and before.get(key)})
        if found.get("heard"):
            found["heard"] = hear.matched(found["heard"], found["seen"], start)
    return {"facts": dataset.keep_facts(root, held["id"], file["id"], found)}


def _check(body, held_open=None):
    """The captions of one file compared with it -> `{checked: {model: {wrong}}}`,
    for the browser to put on them."""
    held, file = _find(body)
    if file["kind"] == "audio":
        raise ValueError("a recording has nothing to look at")
    wanted = body.get("for") if isinstance(body.get("for"), list) else held["models"]
    captions = {model: file["captions"][model]["parts"] for model in held["models"] if model in wanted and dataset.caption_of(file, model)}
    video = body.get("backend") == "remote" and file["kind"] == "video" and stagehand.sees_video(
        refine_remote.converse, body["model"], held_open)
    still = dataset_write.still_time(file, dataset.facts(dataset_root(), held["id"]).get(file["id"]))
    return {"checked": dataset_look.compare(file, media.resolve(file["file"]), captions, _asker(body, held_open), held["subjects"], video, still)}


def _settle(body, held_open=None):
    """What somebody of the set always looks like -> `{traits}`, for the browser
    to put in the document."""
    held = dataset.load(dataset_root(), body.get("id"))
    subject = next((one for one in held["subjects"] if one["id"] == body.get("subject")), None)
    if subject is None:
        raise dataset.Missing("that person is no longer in the set")
    return {"traits": dataset_write.settle(held, subject, dataset.facts(dataset_root(), held["id"]), _asker(body, held_open))}


def _stretch(file):
    """Which seconds of a clip or a recording are listened to."""
    if file["kind"] == "video":
        return dataset_look.window(file)
    return (file["trim"] or {}).get("start") or 0.0, (file["trim"] or {}).get("end")


def _whisper(body):
    """The words of one file as Whisper hears them -> `{words}`. Nothing is kept:
    whose words are right is for the person to say."""
    _, file = _find(body)
    if file["kind"] == "image":
        raise ValueError("there is nothing to hear in a picture")
    return {"words": hear.second(media.resolve(file["file"]), *_stretch(file))}


def _hear(body):
    """One file listened to -> `{facts}`, kept already. With `last` the model is
    let go: what comes next is most likely the one that looks."""
    root = dataset_root()
    held, file = _find(body)
    if file["kind"] == "image":
        raise ValueError("there is nothing to hear in a picture")
    path, stamp = media.resolve(file["file"]), _stamp(file["file"])
    start, end = _stretch(file)
    try:
        heard = hear.listen(path, start, end)
    finally:
        if body.get("last") is True:
            hear.unload()
    found = dict(dataset.facts(root, held["id"]).get(file["id"]) or {})
    found.pop("heard", None)
    found["listened"] = {"stamp": stamp, "trim": file["trim"], "sound": heard is not None}
    if heard is not None:
        found["heard"] = hear.matched(heard, found["seen"] if dataset_look.fresh(found, file, stamp) else None, start)
    return {"facts": dataset.keep_facts(root, held["id"], file["id"], found)}


def _write(body, held_open=None):
    """One caption -> `{caption}`, for the browser to put in the document."""
    held, file = _find(body)
    model = body.get("for")
    if model not in held["models"] or file["kind"] not in dataset.MODEL_TABLE[model]["takes"]:
        raise ValueError("this file has no caption for that model")
    facts = dataset.facts(dataset_root(), held["id"]).get(file["id"])
    stamp = _stamp(file["file"])
    if file["kind"] == "audio":
        if not dataset_look.heard(file, facts, stamp):
            raise ValueError("nothing is known of what is heard in this recording: let it be listened to, or type it in")
    elif not dataset_look.fresh(facts, file, stamp):
        raise ValueError("the file has to be looked at first")
    if file["kind"] == "video" and not dataset_write.takes_sound(model) \
            and dataset_write.still_time(file, facts) != (facts.get("still") or {}).get("at"):
        raise ValueError("the still has to be looked at first")
    asked = " ".join(str(body.get("asked") or "").split())[:2000]
    return {"caption": dataset_write.write(held, file, model, facts, _asker(body, held_open), asked)}


_WORK = {"look": _look, "check": _check, "settle": _settle, "write": _write}


# ---- the masks ---------------------------------------------------------------


@PromptServer.instance.routes.get("/continuity/dataset/mask")
async def mask(request):
    """`?id=&name=&as=paint|shade&crop=` -> a PNG to lay on the picture."""
    asked = request.query

    def draw():
        source = dataset_masks.path(dataset_root(), asked.get("id", ""), asked.get("name", ""))
        crop = framing.parse(json.loads(asked["crop"]), "the mask") if asked.get("crop") else None
        return dataset_masks.drawn(source, asked.get("as", "paint"), crop)

    try:
        made = await asyncio.get_running_loop().run_in_executor(None, draw)
    except (ValueError, OSError) as problem:
        return web.json_response({"error": str(problem)}, status=404)
    # The name is the content, so what it answers never changes.
    return web.Response(body=made, content_type="image/png", headers={"Cache-Control": "private, max-age=31536000, immutable"})


@PromptServer.instance.routes.post("/continuity/dataset/mask")
@same_origin
async def keep_mask(request):
    """`?id=&of=<filename>` and a picture as the body -> `{mask}`, its name, for
    the browser to put in the document. None for one that is black all over."""
    data = await request.read()

    def keep():
        source = {"file": request.query.get("of", ""), "kind": "image"}
        try:
            size = _measure(source)
        except OSError as problem:
            raise ValueError("the picture this mask is for could not be read") from problem
        return {"mask": dataset_masks.keep(dataset_root(), request.query.get("id"), data, (size["width"], size["height"]))}

    return await _answer(keep)


# A picture is searched at no more than this: SAM reads it at 1008, and holds
# one mask for each thing it finds at the size it is given.
SEARCHED = 2048
NO_WORDS = "Finding things by words needs a SAM 3 checkpoint in models/checkpoints. The brush works without one"


def _named(file, words, but, crop=None):
    """What words name in a picture, as a grey picture of it as it is framed."""
    import numpy as np
    import torch
    from PIL import Image, ImageOps

    from .. import plate

    with Image.open(media.resolve(file["file"])) as opened:
        image = framing.pil(ImageOps.exif_transpose(opened), crop).convert("RGB")
    image.thumbnail((SEARCHED, SEARCHED))
    pixels = torch.from_numpy(np.asarray(image, dtype=np.float32) / 255.0).unsqueeze(0)
    return _greyed(plate.matte_named(pixels, words, but))


def _greyed(alpha):
    import numpy as np
    from PIL import Image

    return Image.fromarray(alpha[0].clamp(0.0, 1.0).mul(255.0).round().to("cpu").numpy().astype(np.uint8), "L")


def _asked(body):
    from .. import plate

    words, but = plate.words_of(body.get("words")), plate.words_of(body.get("but"))
    if words and not plate.default_models()["segment"]:
        raise ValueError(NO_WORDS)
    return words, but


def _words(body):
    """Mask pictures by what words name in them -> `{masks: {file: name}, none:
    [file], failed: {file: why}}`. The masks are kept but on no picture yet: the
    browser puts their names in the document, as one step of its undo."""
    held = dataset.load(dataset_root(), body.get("id"))
    wanted = body.get("files") if isinstance(body.get("files"), list) else []
    words, but = _asked(body)
    if not words:
        raise ValueError("say what to look for in the pictures")
    tell, out = jobs.progress(), {"masks": {}, "none": [], "failed": {}}
    files = [file for file in held["files"] if file["id"] in wanted and file["kind"] == "image"]
    for at, file in enumerate(files):
        tell(at / len(files))
        try:
            grey = _named(file, words, but)
        except OSError as problem:
            out["failed"][file["id"]] = str(problem)
            continue
        made = io.BytesIO()
        grey.save(made, "PNG", compress_level=4)
        # Less than half sure of every point of it is not found.
        name = dataset_masks.keep(dataset_root(), held["id"], made.getvalue()) if grey.getextrema()[1] > 127 else None
        if name:
            out["masks"][file["id"]] = name
        else:
            out["none"].append(file["id"])
    tell(1.0)
    return out


@PromptServer.instance.routes.post("/continuity/dataset/words")
@same_origin
async def words(request):
    """`{id, files, words, but}` -> a prompt id, then what `_words` answers."""
    return await _listened("dataset_words", request, "files")


@PromptServer.instance.routes.post("/continuity/dataset/shots")
@same_origin
async def shots(request):
    """`{file, trim}` -> an id, then `{cuts: [seconds], rate}`. On the processor,
    so it does not wait behind a render."""
    body = await _body(request)
    trim = body.get("trim") if isinstance(body.get("trim"), dict) else {}

    def work():
        path = media.resolve(dataset._filename(body.get("file")))
        return dataset_shots.cuts(path, float(trim.get("start") or 0.0), float(trim["end"]) if trim.get("end") else None)

    return web.json_response({"answer_id": jobs.answer_later(work, body.get("client_id"), (ValueError, OSError, IndexError))})


# ---- sorting out ---------------------------------------------------------------


# Files are opened side by side: most of it is decoding, which waits for nobody.
AT_ONCE = 4


def _measure_files(body):
    """Measure pictures and clips -> `{failed: {file: why}}`. The numbers are kept
    here, and the browser asks for them with `sift`."""
    root = dataset_root()
    held = dataset.load(root, body.get("id"))
    wanted = body.get("files") if isinstance(body.get("files"), list) else []
    files = [file for file in held["files"] if file["id"] in wanted and file["kind"] != "audio"]
    done, failed = {}, {}

    def one(file):
        try:
            done[file["id"]] = dataset_sift.measure(file, media.resolve(file["file"]), _stamp(file["file"]))
        except (media.MediaError, ValueError, OSError, ArithmeticError) as problem:
            failed[file["id"]] = str(problem)

    with concurrent.futures.ThreadPoolExecutor(AT_ONCE) as pool:
        list(pool.map(one, files))
    if done:
        dataset_sift.keep(root, held["id"], done)
    return {"failed": failed}


@PromptServer.instance.routes.post("/continuity/dataset/measure")
@same_origin
async def measure(request):
    """`{id, files}` -> an id, then `{failed}`. On the processor, so it does not
    wait behind a render."""
    body = await _body(request)
    return web.json_response({"answer_id": jobs.answer_later(functools.partial(_measure_files, body), body.get("client_id"), (ValueError, OSError))})


@PromptServer.instance.routes.get("/continuity/dataset/sift")
async def sift(request):
    """`?id=` -> `{measured: {file: numbers}, pairs: [[file, file]]}`: what is
    known of the set's files, and which of them look alike."""
    def read(ident):
        held = dataset.load(dataset_root(), ident)
        records = _measured_of(held)
        return {"measured": {name: {key: value for key, value in record.items() if key not in ("of", "print")} for name, record in records.items()},
                "pairs": dataset_sift.alike(held["files"], records)}

    return await _answer(read, request.query.get("id", ""))


def _matte(body):
    """What a click on a picture is on, what `words` name in it, or its main
    subject where neither is given -> `{path}`: a PNG in ComfyUI's temp folder, white and as opaque as
    the thing is there, of the picture as it is framed. The set does not change:
    the browser adds it to the mask, or takes it away."""
    import folder_paths
    from PIL import Image

    from .. import plate

    _, file = _find(body)
    if file["kind"] != "image":
        raise ValueError("only a picture has a mask")
    points = [{"x": min(1.0, max(0.0, float(one["x"]))), "y": min(1.0, max(0.0, float(one["y"]))), "include": True}
              for one in body.get("points") or [] if isinstance(one, dict) and "x" in one and "y" in one]
    named, but = _asked(body)
    have = plate.default_models()
    if points and not have["segment"]:
        raise ValueError("Masking by a click needs a SAM 3 checkpoint in models/checkpoints. The brush works without one")
    if not points and not named and not have["cutout"]:
        raise ValueError("Finding the main subject needs a BiRefNet model in models/background_removal. The brush works without one")
    if named:
        grey = _named(file, named, but, framing.parse(file["crop"], "a file"))
        if grey.getextrema()[1] <= 127:
            raise ValueError(f"nothing in this picture was found for {', '.join(named)}")
    else:
        grey = _greyed(plate.cut_panel({"path": file["file"], "cut": True, "points": points, "crop": file["crop"]}, have)[1])
    grey.thumbnail((2048, 2048))
    made = Image.new("RGBA", grey.size, (255, 255, 255, 0))
    made.putalpha(grey)
    folder = os.path.join(folder_paths.get_temp_directory(), "continuity")
    os.makedirs(folder, exist_ok=True)
    name = f"matte-{secrets.token_hex(8)}.png"
    made.save(os.path.join(folder, name), compress_level=4)
    return {"path": f"continuity/{name} [temp]"}


@PromptServer.instance.routes.post("/continuity/dataset/matte")
@same_origin
async def matte(request):
    """`{id, file, points: [{x, y}], words}` -> a prompt id, then `{path}`."""
    return await _listened("dataset_matte", request)


# ---- the export --------------------------------------------------------------


# (stamp, kind) -> what a source was measured as. The plan is asked for after
# every change to a set, and opening three hundred clips each time would be felt.
_measured = {}


def _measure(file):
    key = (*media.stamp(file["file"]), file["kind"])
    if key not in _measured:
        if len(_measured) > 5000:
            _measured.clear()
        _measured[key] = dataset_export.measure(media.resolve(file["file"]), file["kind"])
    return _measured[key]


def _plan(body):
    held = dataset.load(dataset_root(), body.get("id"))
    facts = dataset.facts(dataset_root(), held["id"])
    return {"rev": held["rev"], "rows": dataset_export.plan(held, facts, body.get("for"), _measure, body.get("file"))}


def _export(body):
    """The folder -> `{path, folder, files, counts}`. What the checks call a stop
    is refused here too: a tab may be older than the set."""
    import folder_paths

    held = dataset.load(dataset_root(), body.get("id"))
    model, state = body.get("for"), _state(held)
    stops = sorted({row["check"].replace("_", " ") for row in state["checks"] if row["stop"] and row.get("model") in (None, model)})
    if stops:
        raise ValueError(f"the set cannot be exported yet: {', '.join(stops)}")
    root = os.path.join(folder_paths.get_output_directory(), *outputs.DATASETS.split("/"))
    done = dataset_export.write(held, state["facts"], model, root, _measure, lambda name: media.resolve(name), jobs.progress(),
                                time.strftime("%Y-%m-%d %H:%M"), lambda name: dataset_masks.path(dataset_root(), held["id"], name))
    return {**done, "folder": f"{outputs.DATASETS}/{done['folder']}"}


def _job(work):
    def run(body):
        try:
            return work(body)
        except (refine.RefineError, ValueError, OSError) as problem:
            raise jobs.JobError(str(problem)) from problem
    return run


jobs.register("dataset_hear", _job(_hear))
jobs.register("dataset_whisper", _job(_whisper))
jobs.register("dataset_export", _job(_export))
jobs.register("dataset_matte", _job(_matte))
jobs.register("dataset_words", _job(_words))
for _kind, _run in _WORK.items():
    jobs.register(f"dataset_{_kind}", _job(_run))


async def _begin(kind, request):
    """Start one request of a run -> its id; the answer follows on the socket."""
    body = await _body(request)
    remote = body.get("backend") == "remote"
    refused = stagehand.refusal("remote" if remote else "local", body.get("model"))
    if refused or not body.get("id") or not body.get("subject" if kind == "settle" else "file"):
        return web.json_response({"error": refused or "expected a set and a file"}, status=400)
    if not remote:
        try:
            return web.json_response({"prompt_id": await jobs.submit(f"dataset_{kind}", body, body.get("client_id"))})
        except jobs.JobError as problem:
            return web.json_response({"error": str(problem)}, status=500)
    run, held = str(body.get("run") or ""), refine_remote.Held()
    _running[run] = held

    def work():
        try:
            return _WORK[kind](body, held)
        except refine.RefineError:
            if held.closed:
                return {"stopped": True}
            raise
        finally:
            if _running.get(run) is held:
                del _running[run]

    return web.json_response({"answer_id": jobs.answer_later(work, body.get("client_id"), (refine.RefineError, ValueError, OSError))})


@PromptServer.instance.routes.post("/continuity/dataset/look")
@same_origin
async def look(request):
    """`{id, file, again, run, backend, model, …}` -> an id, then `{facts}`.
    With `again` the whole file is looked at, else only what is not known."""
    return await _begin("look", request)


@PromptServer.instance.routes.post("/continuity/dataset/check")
@same_origin
async def check(request):
    """`{id, file, for, run, backend, model, …}` -> an id, then `{checked}`, for
    each model in the list `for` what in its caption is not what the file shows."""
    return await _begin("check", request)


@PromptServer.instance.routes.post("/continuity/dataset/settle")
@same_origin
async def settle(request):
    """`{id, subject, run, backend, model, …}` -> an id, then `{traits}`."""
    return await _begin("settle", request)


@PromptServer.instance.routes.get("/continuity/dataset/listener")
async def listener(request):
    """-> `{available, missing: [{file, folder, url}], whisper}`, the last being
    the name of the Whisper that can check the words, or None."""
    def find():
        rows = hear.missing()
        return {"available": not rows, "missing": rows, "whisper": (whisper_check.found() or {}).get("name")}

    return await _answer(find)


async def _listened(kind, request, about="file"):
    """Always a job, whichever model looks and writes: what listens, and what
    finds, is in ComfyUI."""
    body = await _body(request)
    if not body.get("id") or not body.get(about):
        return web.json_response({"error": "expected a set and a file"}, status=400)
    try:
        return web.json_response({"prompt_id": await jobs.submit(kind, body, body.get("client_id"))})
    except jobs.JobError as problem:
        return web.json_response({"error": str(problem)}, status=500)


@PromptServer.instance.routes.post("/continuity/dataset/hear")
@same_origin
async def listen(request):
    """`{id, file, last}` -> a prompt id, then `{facts}`."""
    return await _listened("dataset_hear", request)


@PromptServer.instance.routes.post("/continuity/dataset/whisper")
@same_origin
async def second_opinion(request):
    """`{id, file}` -> a prompt id, then `{words}`."""
    return await _listened("dataset_whisper", request)


@PromptServer.instance.routes.post("/continuity/dataset/write")
@same_origin
async def write(request):
    """`{id, file, for, asked, run, backend, model, …}` -> an id, then
    `{caption}`. `for` is the model it is for, `model` the one that writes."""
    return await _begin("write", request)


@PromptServer.instance.routes.post("/continuity/dataset/stop")
@same_origin
async def stop(request):
    """`{run}` -> `{stopped}`: whether a request of that run was out."""
    held = _running.get(str((await _body(request)).get("run") or ""))
    if held is not None:
        await asyncio.get_running_loop().run_in_executor(None, held.close)
    return web.json_response({"stopped": held is not None})


@PromptServer.instance.routes.post("/continuity/dataset/plan")
@same_origin
async def plan(request):
    """`{id, for, file?}` -> `{rev, rows}`: what an export for a model would
    write, for the whole set or for one file."""
    body = await _body(request)
    return await _answer(_plan, body)


@PromptServer.instance.routes.post("/continuity/dataset/export")
@same_origin
async def export(request):
    """`{id, for}` -> a prompt id, then `{path, folder, files, counts}`."""
    body = await _body(request)
    if not body.get("id") or body.get("for") not in dataset.MODELS:
        return web.json_response({"error": "expected a set and a model"}, status=400)
    try:
        return web.json_response({"prompt_id": await jobs.submit("dataset_export", body, body.get("client_id"))})
    except jobs.JobError as problem:
        return web.json_response({"error": str(problem)}, status=500)
