"""Where a clip changes from one shot to the next, found by comparing frames.

Spec: `specs/dataset-bench-spec.md`, §4.2. No model: the clip is decoded once at
a very small size and each frame is held against the one before it. A cut is a
step that is large, and much larger than the steps around it, so that a fast pan
is not taken for one. A flash is large twice and leads back to where it came
from, so the frames up to `FLASH` on either side are compared too. Fades and dissolves
have no step, and are not found.

**A cut is given as the moment between its two frames**, not as the time of the
second. A piece ends at it and the next one begins at it, and rounded to a
thousandth the time of a frame can fall on either side of that frame.
"""

SIZE = (64, 36)
# A step in levels of 255, as the mean over the picture, and how many times the
# usual step around it.
STEP, TIMES = 16.0, 3.5
AROUND = 8
FLASH = 4
# Two cuts closer than this leave a piece nobody can train on.
APART = 0.2


def find(frames, times):
    """`frames` is `[n, h, w, 3]` uint8 -> the moments of the cuts, in seconds."""
    import numpy as np

    count = len(frames)
    if count < 2:
        return []
    held = np.asarray(frames, dtype=np.int16)
    step = np.array([np.abs(held[at] - held[at - 1]).mean() for at in range(1, count)])
    out = []
    for at, size in enumerate(step):
        if size < STEP:
            continue
        near = np.concatenate([step[max(0, at - AROUND):at], step[at + 1:at + 1 + AROUND]])
        usual = float(np.median(near)) if len(near) else 0.0
        if size < TIMES * usual:
            continue
        # The step is from frame `at` to `at + 1`. Into a flash, the frame before it
        # soon comes back; out of one, the frame after it was there already.
        # Half a step off, for what has moved in between.
        back = [np.abs(held[at] - held[to]).mean() for to in range(at + 2, min(count, at + 1 + FLASH))]
        been = [np.abs(held[at + 1] - held[to]).mean() for to in range(max(0, at + 1 - FLASH), at)]
        if min([*back, *been], default=size) < size / 2:
            continue
        moment = round((times[at] + times[at + 1]) / 2, 3)
        if not out or moment - out[-1] >= APART:
            out.append(moment)
    return out


def cuts(path, start=0.0, end=None):
    """The cuts in a stretch of a clip -> `{"cuts": [seconds], "rate"}`, in the
    source's seconds."""
    import av
    import numpy as np

    frames, times = [], []
    with av.open(path) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        origin = float((stream.start_time or 0) * stream.time_base)
        if start:
            container.seek(int((start + origin) / stream.time_base), stream=stream)
        for frame in container.decode(stream):
            if frame.pts is None:
                continue
            at = float(frame.pts * stream.time_base) - origin
            if at < start - 1e-4:
                continue
            if end is not None and at >= end:
                break
            frames.append(frame.reformat(width=SIZE[0], height=SIZE[1], format="rgb24").to_ndarray())
            times.append(at)
        rate = float(stream.average_rate or 0)
    return {"cuts": find(np.stack(frames), times) if frames else [], "rate": rate}
