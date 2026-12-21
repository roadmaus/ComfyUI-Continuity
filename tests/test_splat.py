"""The splat bench's planning and arithmetic: what `splat.spec` accepts, the
gsplat status and install line, the writers, and the scene geometry.

    python3 tests/test_splat.py

Pure Python and numpy — everything here is import-light so it can be read
without ComfyUI, torch or gsplat. What needs a GPU (TripoSplat, DA3, the
trainer) is not exercised here; what decides *what* they are handed is.
"""

import math
import struct

import numpy as np

import layout
from harness import FAILURES, check, passed

splat = layout.load("outputs", "splat").splat


def refused(label, body, fragment):
    try:
        splat.spec(body)
    except splat.SplatError as exc:
        if fragment not in str(exc):
            FAILURES.append(f"{label}: {str(exc)!r} does not say {fragment!r}")
    else:
        FAILURES.append(f"{label}: accepted")


# ---- what a request may say -------------------------------------------------------

refused("no sources", {}, "add a picture")
refused("empty sources", {"sources": []}, "add a picture")
refused("a bad mode", {"sources": ["a.png"], "mode": "hologram"}, "mode")
refused("a bad quality", {"sources": ["a.png"], "quality": "ultra"}, "quality")
refused("an object from two pictures", {"sources": ["a.png", "b.png"]}, "one picture")
refused("an object from a clip", {"sources": ["a.mp4"], "kinds": ["video"]}, "one picture")
refused("a scene from three pictures", {"mode": "scene", "sources": ["a", "b", "c"]}, "at least 4")
refused("a scene from a clip and a picture",
        {"mode": "scene", "sources": ["a.mp4", "b.png"], "kinds": ["video", "image"]}, "not both")
refused("kinds that do not line up",
        {"mode": "scene", "sources": ["a.mp4"], "kinds": ["video", "image"]}, "kind")
refused("a backwards trim",
        {"mode": "scene", "sources": ["a.mp4"], "kinds": ["video"], "trim": {"start": 4, "end": 2}}, "end after")

settings = splat.spec({"sources": ["shelf/My Teapot (2).png [output]"], "gaussians": 5})
check("object is the default", settings["mode"], "object")
check("TripoSplat is the default model", settings["model"], "triposplat")
check("gaussians are clamped to the floor", settings["gaussians"], splat.GAUSSIANS_MIN)
check("the name is the file's, cleaned", settings["name"], "My_Teapot_2")
check("a bad token is dropped", splat.spec({"sources": ["a.png"], "token": "<x>"})["token"], "")
check("a good token is kept", splat.spec({"sources": ["a.png"], "token": "abc_1-2"})["token"], "abc_1-2")
check("a single source may be a string", splat.spec({"sources": "a.png"})["sources"], ["a.png"])

clip = splat.spec({"mode": "scene", "sources": ["walk.mp4"], "kinds": ["video"],
                   "trim": {"start": 1, "end": 9}})
check("a scene from one clip", (clip["mode"], clip["trim"]), ("scene", [1.0, 9.0]))
photos = splat.spec({"mode": "scene", "sources": [f"p{i}.jpg" for i in range(6)]})
check("a scene from six pictures", len(photos["sources"]), 6)

# ---- which models a request needs --------------------------------------------------

check("object with the cut-out", splat.needs(settings),
      ["triposplat", "triposplat_decoder", "dino", "flux2_vae", "cutout"])
check("idol, background kept", splat.needs(dict(settings, model="idol", background="keep")),
      ["idol", "idol_decoder", "dino", "flux2_vae"])
check("a scene needs DA3 alone", splat.needs(clip), ["da3"])
for role in splat.needs(settings) + splat.needs(clip):
    check(f"{role} is a known model", role in splat.MODELS, True)
check("DA3 asks for a variant that can pose", splat.MODELS["da3"][1][0], "depth_anything_3_base.safetensors")
models = {role: {"file": names[0], "folder": folder, "found": role != "cutout", "url": url}
          for role, (folder, names, url) in splat.MODELS.items()}
check("missing names the absent file", [m["role"] for m in splat.missing(settings, models)], ["cutout"])

# ---- gsplat: the install line ---------------------------------------------------------

command = splat.install_command("2.7.1+cu128", python="/opt/comfy/python")
check("pip runs in ComfyUI's own interpreter", command[:4], ["/opt/comfy/python", "-m", "pip", "install"])
check("gsplat is bounded", splat.GSPLAT_REQUIREMENT in command, True)
check("the installed torch is pinned exactly", command[-1], "torch==2.7.1+cu128")
check("no torch, no pin", splat.install_command(None, python="py")[-1], splat.GSPLAT_REQUIREMENT)
line = splat.shell_line(["C:/Program Files/py.exe", "-m", "pip", "install", "gsplat>=1.5,<2", "torch==2.7.1"])
check("a pasteable line quotes what a shell would split",
      line, '"C:/Program Files/py.exe" -m pip install "gsplat>=1.5,<2" "torch==2.7.1"')

state = splat.status()
check("the status always says a state", state["state"] in
      ("ready", "build", "missing", "no_toolkit", "unsupported", "busy"), True)
check("the status always carries the manual line", "pip install" in state["command"], True)

# ---- turning a scene Y-up -------------------------------------------------------------


def sh_basis(d):
    """The real SH basis gsplat evaluates, degrees 1-3, at unit directions (M,3)."""
    x, y, z = d[:, 0], d[:, 1], d[:, 2]
    xx, yy, zz = x * x, y * y, z * z
    return np.stack([
        -y, z, -x,
        x * y, y * z, 2 * zz - xx - yy, x * z, xx - yy,
        y * (3 * xx - yy), x * y * z, y * (4 * zz - xx - yy), z * (2 * zz - 3 * xx - 3 * yy),
        x * (4 * zz - xx - yy), z * (xx - yy), x * (xx - 3 * yy),
    ], axis=1)


rng = np.random.default_rng(7)
dirs = rng.normal(size=(64, 3))
dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
coeffs = rng.normal(size=(1, 16, 3)).astype(np.float32)
quat = rng.normal(size=(1, 4)).astype(np.float32)
quat /= np.linalg.norm(quat)
pos = np.array([[1.0, 2.0, 3.0]], dtype=np.float32)
turned_pos, turned_quat, turned_sh = splat.to_y_up(pos, quat, coeffs)
check("positions turn half about X", turned_pos.tolist(), [[1.0, -2.0, -3.0]])
# The colour a turned splat shows looking along the turned direction is the
# colour the original showed along the original one.
before = sh_basis(dirs) @ coeffs[0, 1:, :]
after = sh_basis(dirs * np.array([1.0, -1.0, -1.0])) @ turned_sh[0, 1:, :]
check("view-dependent colour turns with the world", bool(np.allclose(before, after, atol=1e-5)), True)
check("the DC term does not change", bool(np.allclose(turned_sh[0, 0], coeffs[0, 0])), True)
check("the inputs are left alone", float(coeffs[0, 1, 0]) == float(turned_sh[0, 1, 0]) * -1, True)


def rotation(q):
    w, x, y, z = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
                     [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                     [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


flip = np.diag([1.0, -1.0, -1.0])
check("orientations turn with the world",
      bool(np.allclose(rotation(turned_quat[0]), flip @ rotation(quat[0]), atol=1e-5)), True)

# ---- the writers ---------------------------------------------------------------------

n = 5
gaussians = (rng.normal(size=(n, 3)).astype(np.float32),
             np.full((n, 3), 0.02, dtype=np.float32) * np.arange(1, n + 1, dtype=np.float32)[:, None],
             np.tile(np.array([[1.0, 0.0, 0.0, 0.0]], dtype=np.float32), (n, 1)),
             np.linspace(0.2, 1.0, n, dtype=np.float32).reshape(n, 1),
             rng.normal(size=(n, 16, 3)).astype(np.float32))
ply = splat.ply_bytes(*gaussians)
header, _, body = ply.partition(b"end_header\n")
check("ply says how many", b"element vertex 5" in header, True)
props = header.count(b"property float")
check("ply carries full SH: 62 floats a gaussian", props, 62)
check("the body is exactly that long", len(body), n * props * 4)
row = np.frombuffer(body, dtype="<f4").reshape(n, props)
check("x round-trips", float(row[2, 0]), float(gaussians[0][2, 0]))
check("opacity is stored as a logit", round(float(1 / (1 + math.exp(-row[0, 54]))), 5), 0.2)
check("scale is stored as a log", round(float(math.exp(row[1, 55])), 5), 0.04)
check("f_rest is channel-major", float(row[0, 9]), float(gaussians[4][0, 1, 0]))
check("f_rest second channel follows the first's 15", float(row[0, 24]), float(gaussians[4][0, 1, 1]))

raw = splat.splat_bytes(*gaussians)
check(".splat is 32 bytes a gaussian", len(raw), 32 * n)
first = struct.unpack_from("<3f3f4B4B", raw, 0)
check(".splat puts the largest, most opaque first", round(first[3], 5), 0.1)
check(".splat alpha is a byte", first[9], 255)
check(".splat rotation is w first, biased", first[10:14], (255, 128, 128, 128))

try:
    splat.ply_bytes(np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 4)), np.zeros((0, 1)), np.zeros((0, 1, 3)))
except splat.SplatError:
    pass
else:
    FAILURES.append("an empty splat was written")

# ---- choosing frames -----------------------------------------------------------------

check("one per stretch, the sharpest", splat.pick([1, 9, 2, 3, 8, 1, 0, 0, 7], 3), [1, 4, 8])
check("never more than there are", splat.pick([1, 2], 5), [0, 1])
check("nothing from nothing", splat.pick([], 4), [])
flat = np.full((32, 32), 0.5, dtype=np.float32)
edges = flat.copy()
edges[:, 16:] = 1.0
check("an edge is sharper than a wall", splat.sharpness(edges) > splat.sharpness(flat), True)

# ---- the scene's geometry ------------------------------------------------------------

K = np.array([[500.0, 0, 320], [0, 500.0, 240], [0, 0, 1]])
half = splat.scaled_intrinsics(K, (640, 480), (320, 240))
check("intrinsics follow the size", half[[0, 1, 0, 1], [0, 1, 2, 2]].tolist(), [250.0, 250.0, 160.0, 120.0])
check("train size never grows", splat.train_size(640, 360, 1080), (640, 360))
check("train size shrinks to the long edge, even", splat.train_size(1921, 1081, 1080), (1080, 608))

# Two cameras a metre apart along X, both looking down +Z, seeing a wall at 4 m.
views, h, w = 2, 6, 8
depth = np.full((views, h, w), 4.0, dtype=np.float32)
confidence = np.ones_like(depth)
confidence[:, 0, :] = 0.0       # the top row is not trusted
w2c = np.tile(np.eye(4, dtype=np.float32), (views, 1, 1))
w2c[1, 0, 3] = -1.0             # camera 1 stands at x = +1
Ks = np.tile(np.array([[4.0, 0, 4], [0, 4.0, 3], [0, 0, 1]], dtype=np.float32), (views, 1, 1))
colours = np.zeros((views, h, w, 3), dtype=np.uint8)
colours[1] = 255
points, rgb, footprint = splat.seed_points(depth, confidence, w2c, Ks, colours, budget=1000,
                                           rng=np.random.default_rng(0), keep=0.8)
check("every point lands on the wall", bool(np.allclose(points[:, 2], 4.0)), True)
check("the untrusted row is dropped", len(points), views * (h - 1) * w)
check("camera 1's points are a metre over",
      round(float(points[rgb[:, 0] > 0.5][:, 0].mean() - points[rgb[:, 0] < 0.5][:, 0].mean()), 4), 1.0)
check("a point is as wide as its pixel", round(float(footprint[0]), 4), 1.0)
few, _, wide = splat.seed_points(depth, confidence, w2c, Ks, colours, budget=10,
                                 rng=np.random.default_rng(0), keep=0.8)
check("a sampled-down seed is budgeted", len(few), 10)
check("a sampled-down seed starts wider", float(wide[0]) > 1.0, True)
check("scene scale is the cameras' spread, floored by depth",
      round(splat.scene_scale(w2c, points), 3), round(float(np.median(np.linalg.norm(points - [0.5, 0, 0], axis=1))) * 0.5, 3))

passed("splat bench planning and arithmetic")
