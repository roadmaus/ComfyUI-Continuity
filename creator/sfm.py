"""Where a pile of photographs was taken from, worked out by COLMAP.

The Splats bench's second way to pose a scene (`splat.py` has the first, Depth
Anything 3). COLMAP finds the same corners in many pictures and solves for the
cameras and the points at once, to a fraction of a pixel. That is what
photogrammetry apps do, and it takes hundreds of views, of any shape and from
any lens, where DA3 has to hold every view in one forward pass. What it needs
in return is a real place: things that agree from frame to frame. A generated
clip often does not, which is why DA3 stays.

**This file is run as a program**, `python sfm.py <work folder>`, by
`splat._photogrammetry`. In a child process because COLMAP is C++ that aborts
on a failed check, and an abort in ComfyUI's own process is ComfyUI gone; and
because a child can be killed, which is what Cancel does.

The work folder is the whole conversation:

- `images/<camera>/<name>.jpg`: the frames, one folder a camera, upright.
- `job.json`: `{"features": n, "sequence": bool}`.
- `progress.json`: `{"stage", "done", "total"}`, rewritten as it goes.
- `result.npz` and `flat/images/`: the answer, and the frames with the lens
  distortion taken out, which is what a pinhole trainer has to be shown.

The arithmetic at the top is plain numpy, so the suite reads it without COLMAP.
"""

import sys

if __name__ == "__main__":
    # Python puts this file's folder first on the path, and the pack's modules
    # are not to be found by a bare name from inside somebody else's library.
    sys.path.pop(0)

import json
import os
import shutil
import sqlite3
import threading

import numpy as np

# Up to here every picture is compared with every other. Past it the pairs are
# chosen, because their number grows with the square: 200 pictures are 19,900
# pairs, most of a CPU's half hour, and nearly all share nothing.
EXHAUSTIVE = 50
# How many of its best lookalikes each picture is compared with, and how many
# of the frames that follow it when they come in order.
NEIGHBOURS, FOLLOWING = 24, 10
# From here the whole scene is adjusted again after it has grown by two fifths
# rather than a tenth: the adjusting is what the time goes on.
HURRY_FROM = 100
WORDS = 64


# ---- which pictures to compare ------------------------------------------------


def signatures(descriptors, words=WORDS, seed=0):
    """One vector a picture, close for pictures of the same thing: VLAD.

    `descriptors` is a list of (n, 128) SIFT arrays. A vocabulary of `words` is
    clustered from a sample of these very pictures, and each picture is the
    sum of how its own descriptors differ from their nearest word. COLMAP's own
    answer to the same question is a vocabulary tree, which is a download.
    """
    rng = np.random.default_rng(seed)
    # Root-SIFT, so a dot product between two descriptors means something.
    ready = []
    for raw in descriptors:
        d = np.asarray(raw, dtype=np.float32).reshape(-1, 128)
        ready.append(np.sqrt(d / np.clip(d.sum(axis=1, keepdims=True), 1e-9, None)))
    sample = [d[rng.choice(len(d), min(len(d), 300), replace=False)] for d in ready if len(d)]
    if not sample:
        return np.zeros((len(ready), words * 128), dtype=np.float32)
    sample = np.concatenate(sample)
    centres = sample[rng.choice(len(sample), min(words, len(sample)), replace=False)].copy()

    def nearest(d):
        return np.argmax(2.0 * d @ centres.T - (centres ** 2).sum(axis=1), axis=1)

    for _ in range(10):
        owner = nearest(sample)
        for word in range(len(centres)):
            mine = sample[owner == word]
            if len(mine):
                centres[word] = mine.mean(axis=0)
    out = np.zeros((len(ready), len(centres), 128), dtype=np.float32)
    for index, d in enumerate(ready):
        if not len(d):
            continue
        owner = nearest(d)
        for word in range(len(centres)):
            mine = d[owner == word]
            if len(mine):
                out[index, word] = (mine - centres[word]).sum(axis=0)
    # Each word counts once however often it repeats: a brick wall is one fact.
    out /= np.clip(np.linalg.norm(out, axis=2, keepdims=True), 1e-9, None)
    out = out.reshape(len(ready), -1)
    return out / np.clip(np.linalg.norm(out, axis=1, keepdims=True), 1e-9, None)


def pairs(signature, sequence, neighbours=NEIGHBOURS, following=FOLLOWING):
    """The (i, j), i < j, worth comparing: every picture with its `neighbours`
    closest lookalikes, and with the `following` after it when the pictures
    are in the order they were taken. The lookalikes are what closes a loop:
    the end of a walk round a statue is matched to its beginning."""
    count = len(signature)
    chosen = set()
    if count > 1:
        alike = signature @ signature.T
        np.fill_diagonal(alike, -np.inf)
        for i, row in enumerate(alike):
            for j in np.argsort(-row)[:min(neighbours, count - 1)]:
                chosen.add((min(i, int(j)), max(i, int(j))))
    if sequence:
        chosen.update((i, j) for i in range(count) for j in range(i + 1, min(count, i + 1 + following)))
    return sorted(chosen)


# ---- the frame the splat is written in ----------------------------------------


def level(w2c, points, size):
    """COLMAP's answer stood upright, centred and brought to one size.

    Structure from motion has no idea which way is up or how big anything is.
    Up is where the cameras' own up points on average, which is right for
    anyone holding a camera roughly level; the frame is the bench's, Y down.
    `size(w2c, points)` measures the scene, and the answer measures 1: the
    trainer's penalty on large gaussians is in scene units.

    -> (world-to-camera (S,4,4), points (N,3))
    """
    c2w = np.linalg.inv(np.asarray(w2c, dtype=np.float64))
    points = np.asarray(points, dtype=np.float64)
    down = c2w[:, :3, 1].mean(axis=0)
    length = np.linalg.norm(down)
    turn = np.eye(3)
    if length > 1e-3:
        down /= length
        target = np.array([0.0, 1.0, 0.0])
        axis, cosine = np.cross(down, target), float(down @ target)
        if cosine < -0.999999:
            turn = np.diag([1.0, -1.0, -1.0])
        else:
            x, y, z = axis
            skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
            turn = np.eye(3) + skew + skew @ skew / (1.0 + cosine)
    middle = c2w[:, :3, 3].mean(axis=0)
    scale = 1.0 / size(w2c, points)
    out = c2w.copy()
    out[:, :3, :3] = turn @ c2w[:, :3, :3]
    out[:, :3, 3] = (c2w[:, :3, 3] - middle) @ turn.T * scale
    return np.linalg.inv(out), (points - middle) @ turn.T * scale


# ---- the program --------------------------------------------------------------


def _tell(work, stage, done=0, total=0):
    path = os.path.join(work, "progress.json")
    try:
        with open(path + ".part", "w", encoding="utf-8") as handle:
            json.dump({"stage": stage, "done": int(done), "total": int(total)}, handle)
        os.replace(path + ".part", path)
    except OSError:
        pass     # Windows, while the bench is reading it; the next one lands


class _Counting:
    """Says how many rows of `table` there are while a COLMAP step fills it:
    the steps themselves say nothing until they are done."""

    def __init__(self, work, stage, table, total):
        self.args = work, stage
        self.query = f"SELECT COUNT(*) FROM {table}"
        self.total = total
        self.over = threading.Event()
        self.thread = threading.Thread(target=self._watch, daemon=True)

    def _watch(self):
        while not self.over.wait(1.0):
            try:
                with sqlite3.connect(os.path.join(self.args[0], "database.db"), timeout=0.2) as db:
                    _tell(*self.args, db.execute(self.query).fetchone()[0], self.total)
                db.close()
            except sqlite3.Error:
                pass

    def __enter__(self):
        _tell(*self.args, 0, self.total)
        self.thread.start()

    def __exit__(self, *_):
        self.over.set()
        self.thread.join()


def solve(work):
    import pycolmap

    pycolmap.logging.minloglevel = 1
    pycolmap.set_random_seed(0)
    with open(os.path.join(work, "job.json"), encoding="utf-8") as handle:
        job = json.load(handle)
    images, database = os.path.join(work, "images"), os.path.join(work, "database.db")
    total = sum(len(files) for _, _, files in os.walk(images))

    extraction = pycolmap.FeatureExtractionOptions()
    extraction.sift.max_num_features = job["features"]
    with _Counting(work, "features", "descriptors", total):
        pycolmap.extract_features(database, images, camera_mode=pycolmap.CameraMode.PER_FOLDER,
                                  extraction_options=extraction)

    if total <= EXHAUSTIVE:
        with _Counting(work, "match", "two_view_geometries", total * (total - 1) // 2):
            pycolmap.match_exhaustive(database)
    else:
        with pycolmap.Database.open(database) as db:
            # In the order they were taken, which their file names carry; the
            # folder in front is only which camera.
            rows = sorted(db.read_all_images(), key=lambda image: os.path.basename(image.name))
            names = [image.name for image in rows]
            signature = signatures([db.read_descriptors(image.image_id).data for image in rows])
        chosen = pairs(signature, job["sequence"])
        listing = os.path.join(work, "pairs.txt")
        with open(listing, "w", encoding="utf-8") as handle:
            handle.writelines(f"{names[i]} {names[j]}\n" for i, j in chosen)
        options = pycolmap.ImportedPairingOptions()
        options.match_list_path = listing
        with _Counting(work, "match", "two_view_geometries", len(chosen)):
            pycolmap.match_image_pairs(database, pairing_options=options)

    model = _map(pycolmap, work, database, images, total)
    if model is None:
        np.savez(os.path.join(work, "result.npz"), names=np.array([], dtype=str), total=total)
        return
    _tell(work, "flatten")
    sparse, flat = os.path.join(work, "sparse"), os.path.join(work, "flat")
    shutil.rmtree(sparse, ignore_errors=True)
    os.makedirs(sparse)
    model.write(sparse)
    pycolmap.undistort_images(flat, sparse, images, jpeg_quality=97)
    _answer(pycolmap.Reconstruction(os.path.join(flat, "sparse")), work, total)


def _map(pycolmap, work, database, images, total):
    """The largest model COLMAP can make of the matches, or None.

    Incremental, not the global mapper that is quicker on paper: on the 128
    photographs of COLMAP's own South Building the global one placed every
    view, reported half a pixel of error, and had the cameras nearly 40 degrees out.
    An answer that is wrong and says it is right cannot be fallen back from.
    """
    folder = os.path.join(work, "models")
    os.makedirs(folder)
    _tell(work, "map", 0, total)
    placed = [2]

    def another():
        placed[0] += 1
        _tell(work, "map", min(placed[0], total), total)

    options = pycolmap.IncrementalPipelineOptions()
    options.min_model_size = 4
    if total >= HURRY_FROM:
        options.ba_global_frames_ratio = options.ba_global_points_ratio = 1.4
    found = pycolmap.incremental_mapping(database, images, folder, options=options,
                                         next_image_callback=another)
    return max(found.values(), key=lambda m: m.num_reg_images(), default=None)


def _answer(model, work, total):
    rows = sorted((model.images[i] for i in model.reg_image_ids()), key=lambda image: os.path.basename(image.name))
    bottom = np.array([[0.0, 0.0, 0.0, 1.0]])
    points = [p for p in model.points3D.values() if p.track.length() >= 3 and p.error <= 2.0]
    np.savez(os.path.join(work, "result.npz"),
             names=np.array([image.name for image in rows]), total=total,
             w2c=np.stack([np.concatenate([image.cam_from_world().matrix(), bottom]) for image in rows]),
             K=np.stack([model.cameras[image.camera_id].calibration_matrix() for image in rows]),
             size=np.array([[model.cameras[i.camera_id].width, model.cameras[i.camera_id].height] for i in rows]),
             points=np.array([p.xyz for p in points], dtype=np.float64).reshape(-1, 3),
             rgb=np.array([p.color for p in points], dtype=np.uint8).reshape(-1, 3),
             error=model.compute_mean_reprojection_error())


if __name__ == "__main__":
    solve(sys.argv[1])
