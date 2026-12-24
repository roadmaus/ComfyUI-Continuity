"""A clip as Stagehand's model is given it.

The browser's messages name a clip by its file and span, never by its bytes;
this makes what is sent. It is encoded again for the reader rather than the
viewer: small, 8 frames a second (a multiple of what the servers sample at), a
keyframe every second because samplers seek by them, no sound track, since the
model is told it hears nothing, and a strip under the picture with the time on
it. The strip gives the model times it can read on any server, and gives the
review a way to tell a clip that was watched from one that was dropped.

A server can take a `video_url` part and show the model nothing, so it is asked
once to read digits off a clip (`probe`). One that cannot, and the model in
ComfyUI, are given frames of the same clip instead (`frames`).
"""

import base64
import io
import os
import tempfile
from fractions import Fraction

from PIL import Image, ImageDraw, ImageFont

MIME = "data:video/mp4;base64,"
RATE = 8
# The long edge up to `SHORT` seconds, and past it. `SECONDS` is the most that
# is sent at once; the rest of a longer file is asked for from a later second.
EDGE, LONG_EDGE = 640, 448
SHORT, SECONDS = 20.0, 60.0
STRIP = 24
FRAMES, FRAME_EDGE = 8, 512
# The digits of the probe clip, half a second each.
DIGITS = "37159264"
# How many encoded clips are held, since a conversation sends one again and again.
HELD = 8
_made = {}


def _counter(picture, seconds):
    """`picture` with the strip under it and the time written on the strip."""
    out = Image.new("RGB", (picture.width, picture.height + STRIP))
    out.paste(picture, (0, 0))
    ImageDraw.Draw(out).text((8, picture.height + 3), f"{seconds:.1f} s", fill="white",
                             font=ImageFont.load_default(16))
    return out


def _write(path, pictures):
    """Pictures of one size -> an H.264 file at `RATE`."""
    import av

    with av.open(path, "w", options={"movflags": "faststart"}) as out:
        stream = None
        for at, picture in enumerate(pictures):
            if stream is None:
                stream = out.add_stream("libx264", rate=RATE)
                stream.width, stream.height, stream.pix_fmt = picture.width, picture.height, "yuv420p"
                stream.options = {"crf": "23", "g": str(RATE), "bf": "0"}
            frame = av.VideoFrame.from_image(picture)
            frame.pts, frame.time_base = at, Fraction(1, RATE)
            out.mux(stream.encode(frame))
        if stream is not None:
            out.mux(stream.encode(None))
    return stream is not None


def _url(pictures):
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "clip.mp4")
        if not _write(path, pictures):
            raise ValueError("that part of the clip has no frames in it")
        with open(path, "rb") as handle:
            return MIME + base64.b64encode(handle.read()).decode("ascii")


def _sized(width, height, edge):
    scale = min(1.0, edge / max(width, height))
    return max(2, round(width * scale / 2) * 2), max(2, round(height * scale / 2) * 2)


def pictures(path, start, end, rate, crop=None):
    """The pictures of `path` between `start` and `end`, `rate` a second, as its
    player shows them -> `(seconds from start, seconds in all, PIL image)`.
    `crop` is the file's framing (`crop.Crop`)."""
    import av

    from . import crop as framing
    from . import media

    with av.open(path) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"
        rotation = media.stream_rotation(container, stream)
        origin = float((stream.start_time or 0) * stream.time_base)
        total = float(stream.duration * stream.time_base) if stream.duration else None
        if total is None and container.duration:
            total = container.duration / av.time_base
        end = min(end or total or start + SECONDS, total or end or start + SECONDS)
        end = min(end, start + SECONDS)
        if start:
            container.seek(int((start + origin) / stream.time_base), stream=stream)
        due = start
        for frame in container.decode(stream):
            at = float(frame.pts * stream.time_base) - origin
            if at >= end:
                break
            if at + 1e-4 < due:
                continue
            picture = framing.pil(Image.fromarray(media.turned(frame.to_ndarray(format="rgb24"), rotation)), crop)
            # A source slower than `rate` holds its frame; a faster one is thinned.
            while due <= at + 1e-4 and due < end:
                yield due - start, end - start, picture
                due += 1.0 / rate


def _read(path, start, end, crop=None):
    """What a clip is encoded from: `pictures`, small, with the time under them."""
    size = held = small = None
    for at, length, picture in pictures(path, start, end, RATE, crop):
        if picture is not held:
            size = size or _sized(picture.width, picture.height, EDGE if length <= SHORT else LONG_EDGE)
            held, small = picture, picture.resize(size, Image.LANCZOS)
        yield _counter(small, at)


def encoded(filename, start=None, end=None, crop=None):
    """The picker's file, as the model is sent it. -> `(data:video URL, seconds)`."""
    from . import media

    path = media.resolve(filename)
    begin = max(0.0, float(start or 0.0))
    stop = float(end) if end and float(end) > begin else None
    key = (path, os.stat(path).st_mtime_ns, begin, stop, crop.key() if crop else None)
    if key not in _made:
        count = 0

        def counted():
            nonlocal count
            for picture in _read(path, begin, stop, crop):
                count += 1
                yield picture

        url = _url(counted())
        while len(_made) >= HELD:
            _made.pop(next(iter(_made)))
        _made[key] = (url, round(count / RATE, 1))
    return _made[key]


def frames(url, count=FRAMES):
    """An encoded clip -> `[(seconds, data:image/jpeg URL)]`, spread over it."""
    import av

    raw = io.BytesIO(base64.b64decode(url.split(",", 1)[1]))
    with av.open(raw) as container:
        pictures = [frame.to_image() for frame in container.decode(video=0)]
    if not pictures:
        return []
    count = min(count, len(pictures))
    out = []
    for k in range(count):
        at = round(k * (len(pictures) - 1) / max(count - 1, 1))
        picture = pictures[at]
        picture.thumbnail((FRAME_EDGE, FRAME_EDGE + STRIP), Image.LANCZOS)
        held = io.BytesIO()
        picture.save(held, "JPEG", quality=88)
        out.append((round(at / RATE, 1),
                    "data:image/jpeg;base64," + base64.b64encode(held.getvalue()).decode("ascii")))
    return out


def parts(url, video):
    """An encoded clip as a request's content parts: the video where the model
    sees one, else frames of it, each after its time."""
    if video:
        return [{"type": "video_url", "video_url": {"url": url}}]
    out = []
    for at, picture in frames(url):
        out += [{"type": "text", "text": f"t = {at:g} s"}, {"type": "image_url", "image_url": {"url": picture}}]
    return out


def probe_url():
    """A clip of large digits, one each half second."""
    def pictures():
        font = ImageFont.load_default(200)
        for digit in DIGITS:
            picture = Image.new("RGB", (320, 320), "black")
            ImageDraw.Draw(picture).text((160, 160), digit, fill="white", font=font, anchor="mm")
            for _ in range(RATE // 2):
                yield picture

    return _url(pictures())


def saw(reply):
    """Whether a reply to the probe read the clip: at least four of its digits,
    in order. A server that shows one frame, or none, cannot."""
    heard = [c for c in str(reply) if c.isdigit()]
    longest = [0] * (len(DIGITS) + 1)
    for digit in heard:
        before = 0
        for at, wanted in enumerate(DIGITS, 1):
            held = longest[at]
            longest[at] = before + 1 if digit == wanted else max(longest[at], longest[at - 1])
            before = held
    return longest[-1] >= 4 and len(heard) <= 2 * len(DIGITS)
