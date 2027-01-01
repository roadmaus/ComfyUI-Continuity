"""MAGI-2's own nodes: what the pack's are fed from.

`ContinuityMAGI2Segment` turns a payload into its prompt, its end pictures and
its sound. `ContinuityMAGI2Reference` opens one reference. Neither builds a
latent or a conditioning: those are the pack's nodes', wired behind these.
"""

import json
import logging

from comfy_api.latest import io

from ... import compile as compiler, crop as framing, media
from . import declare, grammar

SEGMENT_NODE = declare.SEGMENT_NODE
REFERENCE_NODE = declare.REFERENCE_NODE


def _resampled(wave, rate, want):
    """`[1, C, L]` at another rate, through PyAV: newer installs of ComfyUI come
    without torchaudio."""
    import av
    import numpy as np
    import torch

    wave = wave[:, :2]
    layout = "stereo" if wave.shape[1] == 2 else "mono"
    frame = av.AudioFrame.from_ndarray(
        np.ascontiguousarray(wave[0].float().cpu().numpy()), format="fltp", layout=layout)
    frame.sample_rate = rate
    resampler = av.AudioResampler(format="fltp", layout=layout, rate=want)
    out = [*resampler.resample(frame), *resampler.resample(None)]
    return torch.from_numpy(np.concatenate([part.to_ndarray() for part in out], axis=1))[None]


def _sound(blocks):
    """The lane's stretch of this pass as one AUDIO. The blocks touch and start
    at the first frame (`grammar.refuse_payload`); past the last one the model
    makes the sound."""
    import torch

    parts, rate, channels = [], None, 1
    for block in blocks:
        audio = media.load_audio(block["filename"],
                                 trim=(block["in_s"], block["in_s"] + block["seconds"]))
        wave = audio["waveform"][:1]
        if rate is None:
            rate = int(audio["sample_rate"])
        elif rate != int(audio["sample_rate"]):
            wave = _resampled(wave, int(audio["sample_rate"]), rate)
        # A file can end before its block does. Short of the next block that
        # would pull every later sound forward, so it is filled.
        if block is not blocks[-1]:
            want = round(block["seconds"] * rate)
            wave = torch.nn.functional.pad(wave, (0, max(0, want - wave.shape[-1])))[..., :want]
        channels = max(channels, wave.shape[1])
        parts.append(wave)
    parts = [part if part.shape[1] == channels else part[:, :1].expand(-1, channels, -1)
             for part in parts]
    return {"waveform": torch.cat(parts, dim=-1), "sample_rate": rate}


class ContinuityMAGI2Segment(io.ComfyNode):
    """One segment of a MAGI-2 piece. Written into the graph by the loop."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id=SEGMENT_NODE,
            display_name="MAGI-2 Segment",
            category="Continuity/internal",
            description="One segment of a MAGI-2 piece. Written into the graph by the Creator node.",
            is_dev_only=True,
            inputs=[
                io.String.Input("segment_data", multiline=True),
                io.Image.Input("prev_image", optional=True,
                    tooltip="An earlier segment's last frame, when this segment continues from it."),
                io.Audio.Input("prev_audio", optional=True,
                    tooltip="The tail of an earlier segment's soundtrack. Not conditioned on."),
                io.Image.Input("next_image", optional=True,
                    tooltip="The opening frame of the supplied clip this segment runs into."),
                io.Audio.Input("next_audio", optional=True,
                    tooltip="The opening of that clip's soundtrack. Not conditioned on."),
            ],
            # The last three only where the payload has one. The graph wires no
            # other (`render.emit_segment`).
            outputs=[
                io.String.Output(display_name="prompt"),
                io.Image.Output(display_name="first_frame"),
                io.Image.Output(display_name="last_frame"),
                io.Audio.Output(display_name="sound"),
            ],
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    def fingerprint_inputs(cls, segment_data, **kwargs):
        from ... import timeline

        try:
            payload = json.loads(segment_data)
            return (segment_data,
                    timeline.stamps({"segments": [payload.get("request", {})],
                                     "sound": payload.get("sound")}))
        except Exception:  # noqa: BLE001 — `execute` says what is wrong with it
            return (segment_data, ())

    @classmethod
    def execute(cls, segment_data, prev_image=None, prev_audio=None,
                next_image=None, next_audio=None) -> io.NodeOutput:
        from ... import timeline

        payload = json.loads(segment_data)
        progress = payload.get("progress")
        if progress:
            timeline.announce(cls.hidden.unique_id, progress)

        compiled = compiler.compile_segment(
            payload, image_size_lookup=media.image_size, family=declare.ID)

        blocks = payload.get("sound") or []
        if not blocks and (prev_audio is not None or next_audio is not None):
            logging.info(
                "[Continuity] MAGI-2: a sound seam reached this segment and is "
                "not conditioned on — the soundtrack is made fresh with the "
                "picture. Lay a track on the sound lane across the cut to carry it.")

        def end(live, given, asset, pick):
            if live:
                if given is None:
                    raise ValueError(
                        "This segment runs on from its neighbour but no frame "
                        "reached it — the render loop should have wired one.")
                return pick(given)
            return None if asset is None else media.load_image(asset.filename, asset.crop)

        return io.NodeOutput(
            payload.get("prompt_override") or compiled.prompt,
            end(compiled.continues, prev_image, compiled.first_frame, lambda run: run[-1:]),
            end(compiled.ends_on, next_image, compiled.last_frame, lambda run: run[:1]),
            _sound(blocks) if blocks else None)


class ContinuityMAGI2Reference(io.ComfyNode):
    """One reference, opened. Apart from the segment, and given the file alone,
    so that editing a prompt re-encodes no reference."""

    # The most of a clip or a sound the model is made for, and the area it reads
    # a clip at. Larger would only be decoded to be shrunk.
    LONGEST_S = 30.0
    CLIP_PIXELS = 896 * 512

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id=REFERENCE_NODE,
            display_name="MAGI-2 Reference",
            category="Continuity/internal",
            description="One reference of a MAGI-2 segment. Written into the graph by the Creator node.",
            is_dev_only=True,
            inputs=[io.String.Input("reference", multiline=True)],
            outputs=[io.Image.Output(display_name="picture"),
                     io.Audio.Output(display_name="sound")],
        )

    @classmethod
    def fingerprint_inputs(cls, reference):
        try:
            return (reference, media.stamp(json.loads(reference)["filename"]))
        except Exception:  # noqa: BLE001 — `execute` says what is wrong with it
            return (reference, None)

    @classmethod
    def execute(cls, reference) -> io.NodeOutput:
        asked = json.loads(reference)
        name, trim = asked["filename"], asked.get("trim")
        cut = framing.parse(asked["crop"]) if asked.get("crop") else None
        if asked["kind"] == "image":
            return io.NodeOutput(media.load_image(name, cut), None)
        if asked["kind"] == "audio":
            start, end = trim or (0.0, cls.LONGEST_S)
            return io.NodeOutput(None, media.load_audio(
                name, trim=(start, min(end, start + cls.LONGEST_S))))
        width, height = media.image_size(name, cut)
        scale = min(1.0, (cls.CLIP_PIXELS / (width * height)) ** 0.5)
        size = tuple(max(16, round(side * scale / 2) * 2) for side in (width, height))
        return io.NodeOutput(*media.load_video(
            name, want_audio=asked["sound"], trim=tuple(trim) if trim else None,
            max_seconds=cls.LONGEST_S, crop=cut, size=size))


NODES = [ContinuityMAGI2Segment, ContinuityMAGI2Reference]
