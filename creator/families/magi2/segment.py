"""MAGI-2's segment node: one payload in, its prompt and its opening picture out.

It builds no latent and no conditioning. Both are the pack's nodes', wired
behind this one, so what is left is what only this pack can answer: what the
payload compiles to, and which picture the shot opens on.
"""

import json
import logging

from comfy_api.latest import io

from ... import compile as compiler, media
from . import declare, grammar

SEGMENT_NODE = declare.SEGMENT_NODE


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
            ],
            outputs=[
                io.String.Output(display_name="prompt"),
                io.Image.Output(display_name="first_frame"),
            ],
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    def fingerprint_inputs(cls, segment_data, **kwargs):
        from ... import timeline

        try:
            payload = json.loads(segment_data)
            return (segment_data,
                    timeline.stamps({"segments": [payload.get("request", {})]}))
        except Exception:  # noqa: BLE001 — `execute` says what is wrong with it
            return (segment_data, ())

    @classmethod
    def execute(cls, segment_data, prev_image=None, prev_audio=None) -> io.NodeOutput:
        from ... import timeline

        payload = json.loads(segment_data)
        progress = payload.get("progress")
        if progress:
            timeline.announce(cls.hidden.unique_id, progress)

        grammar.refuse_payload(payload)
        compiled = compiler.compile_segment(
            payload, image_size_lookup=media.image_size, family=declare.ID)

        if prev_audio is not None:
            logging.info(
                "[Continuity] MAGI-2: a sound seam reached this segment and is "
                "not conditioned on — the soundtrack is made fresh with the "
                "picture.")

        opening = None
        if compiled.continues:
            if prev_image is None:
                raise ValueError(
                    "This segment continues from an earlier one but no frame "
                    "reached it — the render loop should have wired one.")
            opening = prev_image[-1:]
        elif compiled.first_frame is not None:
            opening = media.load_image(compiled.first_frame.filename)
        return io.NodeOutput(payload.get("prompt_override") or compiled.prompt, opening)


NODES = [ContinuityMAGI2Segment]
