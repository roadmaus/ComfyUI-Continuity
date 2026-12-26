"""What Stagehand's model is sent of a clip, whether a server is believed to
see video, and what a check of a made thing concludes.

Runs standalone with no ComfyUI; the clips need PyAV and Pillow, and the suite
skips without them. `media` is stood in for: the files here are the suite's own.
"""

import base64
import io
import json
import os
import sys
import tempfile
import types

try:
    import av
    import numpy as np
    from PIL import Image
except ImportError as missing:
    print(f"skipped: {missing}")
    sys.exit(0)

import layout

pkg = layout.load("prompting", "refine_remote", "stagehand")
media = types.ModuleType("mmcpkg.media")
media.resolve = lambda filename: filename
media.stream_rotation = lambda container, stream: 0
media.turned = lambda array, rotation: array
sys.modules["mmcpkg.media"] = media
pkg.media = media
layout.load("stagehand_review")
stagehand, review, clips, remote = pkg.stagehand, pkg.stagehand_review, pkg.stagehand_clip, pkg.refine_remote


def said(text, finish="stop"):
    return {"choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": finish}]}


def decoded(url):
    with av.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))) as container:
        stream = container.streams.video[0]
        count = sum(1 for _ in container.decode(stream))
        return count, stream.width, stream.height, len(container.streams.audio)


folder = tempfile.mkdtemp()
source = os.path.join(folder, "take.mp4")
with av.open(source, "w") as out:
    video = out.add_stream("libx264", rate=24)
    video.width, video.height, video.pix_fmt = 1280, 720, "yuv420p"
    for n in range(72):
        out.mux(video.encode(av.VideoFrame.from_ndarray(np.full((720, 1280, 3), n * 3, np.uint8), format="rgb24")))
    out.mux(video.encode(None))

# ---- a clip as it is sent ------------------------------------------------------

url, seconds = clips.encoded(source)
assert seconds == 3.0, seconds
assert decoded(url) == (24, 640, 360 + clips.STRIP, 0), decoded(url)
assert clips.encoded(source, 1.0, 2.0)[1] == 1.0
frames = clips.frames(url)
assert len(frames) == clips.FRAMES and frames[0][0] == 0.0 and frames[-1][0] == 2.9, frames

part = {"type": "clip", "clip": {"file": source, "name": "shot 1 take 1"}}
talk = [{"role": "user", "content": [part, {"type": "text", "text": "Swap the man."}]}]
as_video = stagehand.shown(talk, True)[0]["content"]
assert [p["type"] for p in as_video] == ["text", "video_url", "text"] and "shot 1 take 1, 3 s" in as_video[0]["text"]
as_frames = stagehand.shown(talk, False)[0]["content"]
assert sum(p["type"] == "image_url" for p in as_frames) == clips.FRAMES
gone = stagehand.shown([{"role": "user", "content": [{"type": "clip", "clip": {"file": "/no/such.mp4"}}]}], True)
assert "could not be read" in gone[0]["content"][0]["text"]

# Older clips are said in words; the ones since the person last spoke all go.
older = [talk[0], {"role": "user", "content": [part]}, {"role": "user", "content": [part]},
         {"role": "tool", "tool_call_id": "a", "content": [{"type": "text", "text": "Watching."}, part]}]
kept = stagehand.thinned(older)
assert [p["type"] for p in kept[0]["content"]] == ["text", "text"] and "look_at" in kept[0]["content"][0]["text"]
assert kept[1]["content"] == [part] and kept[2]["content"] == [part] and kept[3]["content"][1] == part

# A video in a tool's answer goes in a user turn after it, with its label.
answered = stagehand.shown([older[3]], True)
carried = stagehand.moved(answered, only=("video_url",))
assert carried[0]["content"] == "Watching.\n(shown below)"
assert [p["type"] for p in carried[1]["content"]] == ["text", "text", "video_url"]

# Only the newest two checks are said in full.
checked = [{"role": "tool", "tool_call_id": str(n), "content": f"Made p{n}.\n\n{stagehand.CHECKED}, p{n}: faults."}
           for n in range(3)]
checked[0] = {**checked[0], "content": [{"type": "text", "text": checked[0]["content"]}]}
kept = stagehand.thinned(checked)
assert kept[0]["content"][0]["text"] == f"Made p0.\n\n{stagehand.EARLIER_CHECK}", kept[0]
judged = [{"role": "tool", "tool_call_id": str(n), "content": f"Made p{n}.\n\n{stagehand.JUDGED} Vera. p{n}: posed."} for n in range(3)]
assert stagehand._fewer_checks(judged)[0]["content"] == f"Made p0.\n\n{stagehand.EARLIER_CHECK}", "a persona's older opinions are cut the same way"
assert kept[1] == checked[1] and kept[2] == checked[2]

# ---- whether a server sees video ------------------------------------------------

assert clips.saw("3 7 1 5 9 2 6 4") and clips.saw("The digits are 3, 7, 5, 9, 2.")
assert not clips.saw("3") and not clips.saw("I cannot see a video.") and not clips.saw("0123456789" * 2)
asks = []


def sighted(model, conversation, tools, **_):
    asks.append(conversation)
    return said("37159264")


remote._read = lambda: {"url": "http://one"}
assert stagehand.sees_video(sighted, "m") and stagehand.sees_video(sighted, "m") and len(asks) == 1, "asked once"


def blind(model, conversation, tools, **_):
    raise remote.ServerError("the server answered 400: video is not supported", 400, "video is not supported")


remote._read = lambda: {"url": "http://two"}
assert stagehand.sees_video(blind, "m") is False

# A whole exchange with a clip in it, in the piece and on the Dataset bench,
# whose `shown` names a model and once hid the function that sends a clip.
for n, bench in enumerate(({}, {"room": "dataset", "shown": "h3"})):
    sent = []

    def answers(model, conversation, tools, **_):
        sent.append(conversation)
        return said("Seen.")

    remote._read = lambda: {"url": "http://one"}
    stagehand.turn(f"20261226-12000{n}-abcdef", "m", talk, [], 0, root=os.path.join(folder, "talks"), ask=answers, **bench)
    assert any(p["type"] == "video_url" for p in sent[-1][-1]["content"]), (bench, sent)

# ---- a check ---------------------------------------------------------------------

good = {"asked": [{"what": "an umbrella", "found": "yes", "where": "her hand"}], "same": [], "faults": []}
assert review.verdict(good)
assert not review.verdict({**good, "asked": [{"found": "no"}]})
assert not review.verdict({**good, "same": [{"same": "no"}]})
assert not review.verdict({**good, "faults": [{"obvious": True}]})
assert review.verdict({**good, "asked": [{"found": "unsure"}], "faults": [{"obvious": False}]}), "doubt does not fail"

picture = "data:image/png;base64," + base64.b64encode(b"x").decode()
task = {"result": {"url": picture}, "references": [{"label": "@mara", "url": picture}],
        "request": "give her a red umbrella", "made_from": "Mara in the rain"}
took = []


def checker(*replies):
    def ask(model, conversation, tools, options=None, **_):
        took.append((conversation, options))
        return replies[len(took) - 1]
    return ask


found = review.check(task, ask=checker(said("A woman."), said(json.dumps(good))), model="m")
assert found["checked"] and found["passed"] and found["seen"] == "A woman.", found
first, second = took[0][0], took[1][0]
assert "red umbrella" not in json.dumps(first), "described before it knows what was asked"
assert "red umbrella" in second[-1]["content"][-1]["text"] and second[-1]["content"][0]["text"].startswith("REFERENCE A: @mara")
assert took[1][1]["response_format"]["type"] == "json_schema"

took.clear()
found = review.check(task, ask=checker(said("A woman."), said('{"asked": [', "length")), model="m")
assert found["checked"] is False and "ran out" in found["why"], "cut off is not a pass"
took.clear()
assert review.check(task, ask=checker(said("A woman."), said("Looks great!")), model="m")["checked"] is False

clip_task = {"result": {"clip": {"file": source}}, "request": "a fade"}
took.clear()
found = review.check(clip_task, ask=checker(said("Grey to white. 2.9 s"), said(json.dumps(good))), model="m", video=True)
assert found["checked"] and not found["frames"], found
assert any(p["type"] == "video_url" for p in took[0][0][1]["content"])
took.clear()
found = review.check(clip_task, ask=checker(said("A grey square at 0.0 s.")), model="m", video=True)
assert found["checked"] is False and "watched" in found["why"], "a dropped video is not a pass"

wrote = []


def write(system, turns):
    wrote.append(turns)
    return json.dumps({"seen": "Grey.", **good})


found = review.check(clip_task, write=write, video=False)
assert found["checked"] and found["frames"] and len(wrote[0][0]["images"]) == clips.FRAMES

with tempfile.TemporaryDirectory() as root:
    took.clear()
    review.review("2026-check", "m", task, ask=checker(said("A woman."), said(json.dumps(good))), root=root)
    line = json.loads(open(os.path.join(root, "2026-check", "log.jsonl")).read())
    assert line["kind"] == "review" and line["found"]["passed"]

# ---- a persona's opinion ---------------------------------------------------------

personas = pkg.stagehand_personas
vera = personas.find("vera", tempfile.gettempdir() + "/no-such-folder")
assert vera and vera["name"] == "Vera"
think = {"says": "The light has no source. She is posing.", "again": True, "change": "light her from the shop window only"}
took.clear()
got = review.opinion(task, vera, ask=checker(said(json.dumps(think))), model="m")
assert got == {"name": "Vera", **think}, got
system_text, user = took[0][0][0]["content"], took[0][0][1]["content"]
assert system_text.startswith("You are Vera, documentary photographer.") and "35mm rangefinder" in system_text
assert "What you judge a result by:" in system_text and '"again"' in system_text and "{thing}" not in system_text
assert user[0]["type"] == "image_url" and "red umbrella" in user[-1]["text"] and "Mara in the rain" in user[-1]["text"]
assert len(took[0][0]) == 2, "none of the conversation goes with it"
took.clear()
kept = review.opinion(task, vera, ask=checker(said(json.dumps({"says": "Good.", "again": False, "change": "more grain"}))), model="m")
assert kept["again"] is False and kept["change"] == "", "a change is only kept with again"
took.clear()
assert "failed" in review.opinion(task, vera, ask=checker(said("Lovely!")), model="m"), "no object is no opinion"
wrote.clear()
got = review.opinion(clip_task, vera, write=lambda system, turns: wrote.append((system, turns)) or json.dumps(think), video=False)
assert got["again"] and len(wrote[0][1][0]["images"]) == clips.FRAMES and "a clip" in wrote[0][0]

with tempfile.TemporaryDirectory() as root:
    took.clear()
    found = review.review("2026-judge", "m", {**task, "persona": "vera"},
                          ask=checker(said("A woman."), said(json.dumps(good)), said(json.dumps(think))), root=root)
    assert found["passed"] and found["opinion"]["change"] == think["change"], found
    assert len(took) == 3, "the check's two requests, then the persona's"
    took.clear()
    found = review.review("2026-judge", "m", {**task, "persona": "vera", "faults": False},
                          ask=checker(said(json.dumps(think))), root=root)
    assert found["checked"] is False and found["skipped"] and found["opinion"]["again"], found
    assert len(took) == 1, "with checking off the persona judges alone"
    took.clear()
    found = review.review("2026-judge", "m", {**task, "persona": "nobody", "faults": False},
                          ask=checker(said("A woman."), said(json.dumps(good))), root=root)
    assert found["checked"] and "opinion" not in found, "a persona that is gone leaves the check"
    lines = [json.loads(line) for line in open(os.path.join(root, "2026-judge", "log.jsonl"))]
    assert lines[0]["persona"] == "vera" and "persona" not in lines[2]

print("all stagehand review tests passed")
