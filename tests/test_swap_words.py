"""Clicking somebody in a clip, saying where they stand, and describing who comes.

    COMFYUI_PATH=~/ComfyUI <comfy-venv>/bin/python3 tests/test_swap_words.py

The clip is a real file, turned on its side as a phone writes one. SAM 3 and
the vision model are stood in: what is checked is which frame they are shown,
where the click lands on it, and what is made of their answers.

Skips itself with a message if ComfyUI cannot be imported.
"""

import asyncio
import base64
import fractions
import importlib
import io
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKAGE = os.path.basename(ROOT)
COMFY = os.environ.get("COMFYUI_PATH", os.path.expanduser("~/ComfyUI"))
BASE = os.environ.get("COMFYUI_BASE", COMFY)


def _boot():
    sys.path.insert(0, COMFY)
    sys.argv = ["main.py", "--base-directory", BASE]
    import nodes
    import server

    loop = asyncio.new_event_loop()
    try:
        from app.assets.manager import default_asset_manager
        server.PromptServer(loop, default_asset_manager())
    except (ImportError, TypeError):
        server.PromptServer(loop)
    asyncio.set_event_loop(loop)
    loop.run_until_complete(nodes.init_extra_nodes(init_custom_nodes=False))
    sys.path.insert(0, os.path.dirname(ROOT))


try:
    _boot()
except Exception as exc:  # noqa: BLE001
    print(f"skipped: ComfyUI not importable ({type(exc).__name__}: {exc})")
    sys.exit(0)

importlib.import_module(PACKAGE)
route = importlib.import_module(f"{PACKAGE}.creator.routes.swap")
pick, words = route.swappick, route.swapwords

import av  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402

from harness import check, passed  # noqa: E402

passed("a click finds one person on the frame that was clicked and says where they stand, and a plain answer is read")


def refusal(run):
    try:
        run()
    except (ValueError, words.refine.RefineError) as problem:
        return str(problem)
    return ""


# --- the frame ------------------------------------------------------------------

folder = tempfile.mkdtemp()
clip = os.path.join(folder, "walk.mp4")
with av.open(clip, "w") as out:
    stream = out.add_stream("libx264", rate=fractions.Fraction(10))
    stream.width, stream.height, stream.pix_fmt = 320, 160, "yuv420p"
    stream.codec_context.options = {"crf": "1"}
    for n in range(20):
        # Each frame a grey of its own, with a white block near the left.
        a = np.full((160, 320, 3), n * 10, np.uint8)
        a[40:120, 40:80] = 255
        for packet in stream.encode(av.VideoFrame.from_ndarray(a, format="rgb24")):
            out.mux(packet)
    for packet in stream.encode():
        out.mux(packet)
route.media.resolve = lambda name: os.path.join(folder, name)

shade = lambda at: round(np.asarray(pick.frame("walk.mp4", at))[5, 300, 0] / 10)
check("the frame a player shows at that moment, not the next one",
      [shade(at) for at in (0, 0.05, 0.1, 0.55, 1.0, 1.9)], [0, 0, 1, 5, 10, 19])
check("a moment past the end is the last frame", shade(1.99), 19)

# --- the click --------------------------------------------------------------------

seen = []


def segment(model, image, points):
    """SAM 3 for this clip: the white block, if one click is on it and none
    that says "not this" is."""
    seen.append((model, tuple(image.shape), points))
    height, width = image.shape[1:3]
    white = image[0, :, :, 0] > 0.9
    on = [bool(white[int(p["y"] * (height - 1)), int(p["x"] * (width - 1))]) for p in points if p["include"]]
    return (white if any(on) else torch.zeros_like(white)).float()[None]


pick.cutout.matte_points = segment
people = [{"x": 38, "y": 40, "width": 44, "height": 80}]
clicked = {"x": 38, "y": 40, "width": 44, "height": 80}
pick.cutout.boxes_of = lambda model, clip, image, word: people
pick.plate._segment_model = lambda name, words=False: (f"loaded {name}", "clip") if words else f"loaded {name}"
route.plate.default_models = lambda: {"cutout": "", "segment": "sam3.safetensors"}
route.settings.load = lambda: {**route.settings.DEFAULTS, "weights": {}}

ON = {"clip": "walk.mp4", "at": 0.5, "points": [{"x": 0.18, "y": 0.5}]}
answer = route._pick(ON)
line = Image.open(io.BytesIO(base64.b64decode(answer["outline"].split(",")[1])))
alpha = np.asarray(line.getchannel("A"))
check("the outline is the frame's size", line.size, (320, 160))
check("...around them, and not on them", (alpha[80, 38] > 0, alpha[80, 60], alpha[80, 200]), (True, 0, 0))
check("the installed SAM 3 is asked", seen[0][0], "loaded sam3.safetensors")
check("the only one in the frame needs no words", (answer["who"], answer["alone"]), ("", True))
people = [clicked, {"x": 200, "y": 40, "width": 40, "height": 80}]
check("with somebody else there, it is said where they are",
      (lambda a: (a["who"], a["alone"]))(route._pick(ON)), ("the person on the left", False))


def broken(*args):
    raise RuntimeError("no text encoder")


pick.cutout.boxes_of = broken
answer = route._pick(ON)
check("a file that cannot count people still outlines", (bool(answer["outline"]), answer["who"], answer["alone"]), (True, "", False))

# --- where they stand ---------------------------------------------------------------

body = lambda x, tall=200, foot=300, wide=60: (x - wide / 2, foot - tall, x + wide / 2, foot)
row = [body(x) for x in (100, 300, 500, 700, 900)]
place = lambda at, group: words.place(group[at], group, 1000)
check("two", [place(at, row[:2]) for at in (0, 1)], ["the person on the left", "the person on the right"])
check("three", [place(at, row[:3]) for at in range(3)],
      ["the person on the left", "the person in the middle", "the person on the right"])
check("five", [place(at, row) for at in range(5)],
      ["the person on the left", "the second person from the left", "the third person from the left",
       "the second person from the right", "the person on the right"])
check("somebody small in the background is not counted", words.place(row[1], [row[1], body(600, tall=40)], 1000), "")
check("...but the small one can be picked", words.place(body(600, tall=40), [row[1], body(600, tall=40)], 1000),
      "the person on the right")
front, back = body(500, tall=260, foot=340), body(510, tall=150, foot=250)
check("one behind the other", [words.place(who, [front, back], 1000) for who in (front, back)],
      ["the person in front", "the person at the back"])
check("a mask a little off the detector's box is still them", words.place((75, 110, 128, 295), row[:2], 1000), "the person on the left")

check("nobody under the click is a sentence", refusal(lambda: route._pick({**ON, "points": [{"x": 0.9, "y": 0.1}]})), pick.NOTHING)
for bad in ([], None, [{"x": 2, "y": 0}], [{"x": 0.1, "y": 0.1, "include": False}]):
    check(f"points of {bad!r} are refused", "click on" in refusal(lambda: route._pick({**ON, "points": bad})), True)
route.settings.load = lambda: {**route.settings.DEFAULTS, "weights": {"h3": {"sam3": "mine.safetensors"}}}
route._pick(ON)
check("H3's own face detector is used where one is picked", seen[-1][0], "loaded mine.safetensors")

asked, reply = [], {}


def chat(model, system, message, pictures, **options):
    asked.append((model, system, message, pictures, options))
    return reply["text"]


route.refine_routes._backend = lambda body: (chat, lambda picture: picture)

# --- who takes their place ------------------------------------------------------------

Image.new("RGB", (100, 50), "red").save(os.path.join(folder, "anna.png"))
reply["text"] = "<think>hm, a red one</think>Female, tall, red coat.\n"
check("a plain line is read", route._looks({"picture": "anna.png", "model": "vlm"}), {"gender": "female", "looks": ["tall", "red coat"]})
check("no answer is held to a schema", "schema" in asked[-1][4], False)
for shape in ("- Female\n- tall\n- **red coat**", "1. Woman\n2. tall\n3. red coat",
              '```json\n{"gender": "female", "looks": ["tall", "red coat"]}\n```',
              "Description: Female, tall, tall, red coat", '{"gender": "female", "looks": ["tall", "red coat"'):
    reply["text"] = shape
    check(f"so is {shape[:24]!r}", route._looks({"picture": "anna.png"}), {"gender": "female", "looks": ["tall", "red coat"]})
check("the picture goes with it", [p.size for p in asked[-1][3]], [(100, 50)])
route._looks({"picture": "anna.png", "model": "vlm", "crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}})
check("...framed as the member's is", [p.size for p in asked[-1][3]], [(50, 50)])
reply["text"] = "tall, red coat"
check("a gender nobody said is a person", route._looks({"picture": "anna.png"})["gender"], "person")
check("an empty answer is a sentence", "was empty" in refusal(lambda: words.read_looks("<think>x</think> ")), True)
check("a clip in the picture's place is refused", "is not a picture" in refusal(lambda: route._looks({"picture": "walk.mp4"})), True)

# --- the doors --------------------------------------------------------------------------


class Request:
    headers = {"Content-Type": "application/json"}

    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


queued, later = [], []


async def submit(kind, body, client_id=None):
    queued.append((kind, client_id))
    return "job-1"


route.jobs.submit = submit
route.jobs.answer_later = lambda work, client_id=None, expected=(): later.append(client_id) or "answer-1"
loop = asyncio.new_event_loop()
ask = lambda door, body: json.loads(loop.run_until_complete(door(Request(body))).body)
check("a pick is a job", (ask(route.pick, {**ON, "client_id": "tab"}), queued[-1]), ({"prompt_id": "job-1"}, ("swap_pick", "tab")))
check("words from a local model are one too", (ask(route.looks, {"picture": "anna.png", "model": "vlm"}), queued[-1][0]), ({"prompt_id": "job-1"}, "swap_looks"))
check("a remote model answers off the queue", (ask(route.looks, {"picture": "anna.png", "model": "x", "backend": "remote"}), len(queued)),
      ({"answer_id": "answer-1"}, 2))
check("no model is said before anything is queued", "No model chosen" in ask(route.looks, {"picture": "anna.png"})["error"], True)
check("every kind has a runner", [route.jobs.runner(kind) is not None for kind in ("swap_pick", "swap_looks")], [True] * 2)

# --- what is installed -----------------------------------------------------------------

LORA, OWN = "minimax_h3_character_swap_v1.1_ref2va_fro.safetensors", "minimax_h3_dmd_ref2va_8step_turbo_pruned.safetensors"
route.server_routes._lora_names = lambda: [LORA, OWN]
state = json.loads(json.dumps(route._status()))
row = state["recipes"][0]
check("both files are found, and nothing is missing from the recipe",
      (row["installed"], row["distill"]["name"], row["pending"]), (LORA, OWN, []))
check("what one swap holds", (state["min_frames"], state["max_frames"], state["fps"], state["segment"], state["cutout"]),
      (124, 362, 24, True, False))
route.server_routes._lora_names = lambda: []
row = route._status()["recipes"][0]
check("with nothing installed it names the file", (row["installed"], row["needs"], row["distill"]), ("", LORA, None))

# --- on the queue -----------------------------------------------------------------------

check("a queued prompt says when, which the frontend's queue panel requires",
      sorted(route.jobs.stamp("tab")), ["client_id", "create_time"])
check("...also where nobody is listening", (sorted(route.jobs.stamp()), route.jobs.stamp()["create_time"] > 1.6e12), (["create_time"], True))
