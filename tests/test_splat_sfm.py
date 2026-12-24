"""The COLMAP half of the splat bench: which pictures are compared, how its
answer is stood up, and, where COLMAP is installed, that it finds cameras.

    python3 tests/test_splat_sfm.py

The last part renders a textured room from known cameras, runs `sfm.py` on it
the way the bench does, and holds the answer to the cameras it was drawn from.
It needs pycolmap and Pillow, and is left out without them.
"""

import json
import os
import shutil
import sys
import tempfile
from unittest import mock

import numpy as np

import layout
from harness import check, passed

pack = layout.load("outputs", "sfm", "splat")
sfm, splat = pack.sfm, pack.splat
rng = np.random.default_rng(3)

# ---- which pictures to compare -------------------------------------------------

# Twelve pictures of three things, four of each, dealt out in turn.
things = [rng.integers(0, 255, size=(80, 128)) for _ in range(3)]
descriptors = [np.clip(things[i % 3] + rng.normal(0, 8, size=(80, 128)), 0, 255).astype(np.uint8) for i in range(12)]
signature = sfm.signatures(descriptors, words=16)
found = sfm.pairs(signature, False, neighbours=3)
check("a picture is compared with the others of its thing", found,
      [(i, j) for i in range(12) for j in range(i + 1, 12) if i % 3 == j % 3])
check("frames in order are compared with the next ones too",
      {(0, 1), (0, 2), (10, 11)} <= set(sfm.pairs(signature, True, neighbours=3, following=2)), True)
check("a picture with no corners breaks nothing",
      sfm.signatures([descriptors[0], np.zeros((0, 128), np.uint8)], words=4).shape, (2, 4 * 128))
check("no pictures, no pairs", sfm.pairs(np.zeros((0, 8)), True), [])


# ---- when it stops ----------------------------------------------------------------

crash = """F20261224 14:54:00.1 99 thing.cc:12] Check failed: a == b
*** Check failure stack trace: ***
    @     0x71a0eb10cb82  colmap::Thread::RunFunc()
    @     0x71a12f0ea0e6  execute_native_thread_routine
    @     0x71a13289cb84  (/usr/lib/x86_64-linux-gnu/libc.so.6+0x9cb83)
    @     0x71a132929ecc  (/usr/lib/x86_64-linux-gnu/libc.so.6+0x129ecb)
"""
check("the reason is shown, not the addresses under it", splat._reason(crash), crash.splitlines()[0])
check("a trace with no reason is still something", splat._reason("    @ 0x12 main"), "@ 0x12 main")


# ---- standing the answer up ------------------------------------------------------

def look(eye, at):
    """World-to-camera, OpenCV axes, in a world whose down is +Y."""
    ahead = np.subtract(at, eye) / np.linalg.norm(np.subtract(at, eye))
    right = np.cross([0.0, 1.0, 0.0], ahead)
    right /= np.linalg.norm(right)
    out = np.eye(4)
    out[:3, :3] = np.stack([right, np.cross(ahead, right), ahead])
    out[:3, 3] = -out[:3, :3] @ np.asarray(eye, dtype=float)
    return out


ring = np.stack([look([2 * np.cos(a), 0, 2 * np.sin(a)], [0, 0, 0]) for a in np.linspace(0, 5, 9)])
cloud = rng.normal(size=(50, 3))
turn, _ = np.linalg.qr(rng.normal(size=(3, 3)))
turn *= np.sign(np.linalg.det(turn))
shifted = np.eye(4)
shifted[:3, :3], shifted[:3, 3] = turn, [4, 5, 6]
stood, points = sfm.level(ring @ np.linalg.inv(shifted), cloud @ turn.T + [4, 5, 6], splat.scene_scale)
check("the cameras' down is the splat's down",
      np.round(np.linalg.inv(stood)[:, :3, 1].mean(axis=0), 5).tolist(), [0.0, 1.0, 0.0])
check("the scene measures one", round(splat.scene_scale(stood, points), 5), 1.0)
check("a pose is still a pose", bool(np.allclose(stood[:, :3, :3] @ stood[:, :3, :3].transpose(0, 2, 1), np.eye(3))), True)


def seen(w2c, world):
    camera = world @ w2c[:3, :3].T + w2c[:3, 3]
    return camera[:, :2] / camera[:, 2:]


check("every point is still seen where it was",
      bool(all(np.allclose(seen(a, points), seen(b, cloud)) for a, b in zip(stood, ring))), True)
upside = np.diag([1.0, -1.0, -1.0, 1.0])
check("a world exactly upside down is turned over",
      np.round(np.linalg.inv(sfm.level(ring @ upside, cloud @ upside[:3, :3], splat.scene_scale)[0])[:, :3, 1].mean(axis=0), 5).tolist(),
      [0.0, 1.0, 0.0])

try:
    from PIL import Image
except ImportError:
    Image = None

# ---- photographs, as COLMAP is handed them -----------------------------------------

if Image is not None:
    folder = tempfile.mkdtemp()
    try:
        def photo(name, size, focal=None, orientation=None):
            exif = Image.Exif()
            if orientation:
                exif[0x0112] = orientation
            if focal:
                exif.get_ifd(0x8769)[splat.FOCAL_35MM] = focal
            path = os.path.join(folder, name)
            Image.new("RGB", size, (90, 120, 40)).save(path, exif=exif)
            return path

        paths = [photo("z.jpg", (64, 48), 28), photo("a.jpg", (64, 48), 28), photo("b.jpg", (64, 48), 77),
                 photo("c.jpg", (64, 48), 28, orientation=6), photo("d.jpg", (2000, 1000))]
        out = os.path.join(folder, "work")
        with mock.patch.object(splat, "_interrupted", lambda: None):
            splat._photo_work(paths, out)
        listing = sorted(os.path.join(os.path.basename(root), name).replace("\\", "/")
                         for root, _, names in os.walk(out) for name in names)
        check("one folder a lens, named in the order given", listing,
              ["c000/00000.jpg", "c000/00001.jpg", "c001/00002.jpg", "c002/00003.jpg", "c003/00004.jpg"])
        with Image.open(os.path.join(out, "c002", "00003.jpg")) as turned:
            check("a portrait is stood up and keeps its focal length",
                  (turned.size, turned.getexif().get_ifd(0x8769).get(splat.FOCAL_35MM)), ((48, 64), 28))
        with Image.open(os.path.join(out, "c003", "00004.jpg")) as shrunk:
            check("a large picture is brought down", shrunk.size, (1600, 800))
    finally:
        shutil.rmtree(folder)


# ---- COLMAP itself ------------------------------------------------------------------

def room(w2c, K, size, wall):
    """A picture of three textured walls of a box, by casting a ray a pixel."""
    width, height = size
    xs, ys = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    c2w = np.linalg.inv(w2c)
    rays = np.stack([xs, ys, np.ones_like(xs)], -1) @ np.linalg.inv(K).T @ c2w[:3, :3].T
    eye, out, near = c2w[:3, 3], np.zeros((height, width, 3), np.uint8), np.full((height, width), np.inf)
    for face, (axis, at) in enumerate(((2, 3.0), (0, 3.0), (1, 1.5))):
        with np.errstate(divide="ignore", invalid="ignore"):
            reach = (at - eye[axis]) / rays[..., axis]
        hit = (reach > 0) & (reach < near)
        where = np.delete(eye + rays * np.where(hit, reach, 0)[..., None], axis, axis=-1)
        texel = np.floor((where + 8) * 60).astype(int) % wall.shape[1]
        out[hit] = wall[face][texel[..., 0], texel[..., 1]][hit]
        near[hit] = reach[hit]
    return out


if Image is not None and splat.colmap_status()["state"] == "ready":
    size = (480, 360)
    K = np.array([[420.0, 0, 240], [0, 420.0, 180], [0, 0, 1]])
    small = rng.integers(0, 255, size=(3, 160, 160, 3), dtype=np.uint8)
    wall = [np.asarray(Image.fromarray(face).resize((960, 960), Image.BICUBIC)) for face in small]
    wall = np.stack(wall)
    truth = [look([-1.5 + 0.25 * i, -0.3 * (i % 2), -1.5 + 0.1 * i], [2.0, 0.5, 2.5]) for i in range(8)]
    work = tempfile.mkdtemp()
    lines = []
    try:
        os.makedirs(os.path.join(work, "images", "c000"))
        for index, pose in enumerate(truth):
            Image.fromarray(room(pose, K, size, wall)).save(
                os.path.join(work, "images", "c000", f"{index:05d}.jpg"), quality=97)
        with open(os.path.join(work, "job.json"), "w") as handle:
            json.dump({"features": 2048, "sequence": True}, handle)
        with mock.patch.object(splat, "_interrupted", lambda: None), \
                mock.patch.object(splat, "_say", lambda token, stage, **more: lines.append(stage)):
            splat._photogrammetry(work, "tok", lambda fraction: None)
        with np.load(os.path.join(work, "result.npz")) as answer:
            got = {key: answer[key] for key in answer.files}
        check("every view is placed", got["names"].tolist(), [f"c000/{i:05d}.jpg" for i in range(8)])
        check("the bench is told what it is doing", "features" in lines, True)
        centres = np.linalg.inv(got["w2c"])[:, :3, 3]
        real = np.linalg.inv(np.stack(truth))[:, :3, 3]
        apart = lambda c: np.linalg.norm(c[:, None] - c[None], axis=-1) / np.linalg.norm(c[0] - c[-1])  # noqa: E731
        check("the cameras stand where they stood", float(np.abs(apart(centres) - apart(real)).max()) < 0.02, True)
        check("the lens is found", bool(abs(got["K"][0][0, 0] / got["size"][0][0] - 420 / 480) < 0.03), True)
        check("each frame is there, flattened",
              all(os.path.exists(os.path.join(work, "flat", "images", *name.split("/"))) for name in got["names"]), True)

        # Cancel reaches the child, and the child is gone when it does.
        class Stopped(Exception):
            pass

        def stop():
            raise Stopped

        os.remove(os.path.join(work, "result.npz"))
        children = []
        popen = splat.subprocess.Popen
        with mock.patch.object(splat, "_interrupted", stop), \
                mock.patch.object(splat.subprocess, "Popen", lambda *a, **k: children.append(popen(*a, **k)) or children[0]):
            try:
                splat._photogrammetry(work, None, lambda fraction: None)
            except Stopped:
                check("a cancelled COLMAP is stopped", children[0].poll() is not None, True)
            else:
                check("cancel is heard", False, True)
    finally:
        shutil.rmtree(work)
    passed("COLMAP finds the cameras a room was drawn from")
else:
    print("COLMAP is not installed here: its own part was left out")
    passed("splat photogrammetry planning")
