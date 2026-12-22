"""The two nodes behind `manypictures` — see that module for why they exist.

Apart from it because the families import the pure half, and the suites that
read a family without ComfyUI have no `comfy_api` to build a node from.
"""

import json

from comfy_api.latest import io

from . import manypictures

Pictures = io.Custom(manypictures.LIST_TYPE)


class ContinuityPictureList(io.ComfyNode):
    """One more picture on the end of a list."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ContinuityPictureList",
            display_name="Continuity Picture List",
            category="Continuity/internal",
            description="Adds a picture to a list of reference pictures. Each keeps its own size.",
            is_dev_only=True,
            inputs=[
                io.Image.Input("image"),
                Pictures.Input("pictures", optional=True,
                               tooltip="The list so far. Left empty, this picture starts one."),
            ],
            outputs=[Pictures.Output(display_name="pictures")],
        )

    @classmethod
    def execute(cls, image, pictures=None) -> io.NodeOutput:
        return io.NodeOutput([*(pictures or []), image])


class ContinuityManyPictures(io.ComfyNode):
    """A core reference encoder, handed more pictures than it has sockets."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ContinuityManyPictures",
            display_name="Continuity Many Pictures",
            category="Continuity/internal",
            description="Runs one of ComfyUI's own reference encoders over a picture list of "
                        "any length.",
            is_dev_only=True,
            inputs=[
                io.Combo.Input("node", options=list(manypictures.CORE)),
                io.String.Input("values", default="{}",
                                tooltip="The encoder's other inputs, as JSON."),
                Pictures.Input("pictures"),
                io.Clip.Input("clip", optional=True),
                io.Vae.Input("vae", optional=True),
            ],
            # Core's own outputs in core's order; the second is empty where the
            # encoder has one.
            outputs=[io.AnyType.Output(display_name="first"),
                     io.AnyType.Output(display_name="second")],
        )

    @classmethod
    def execute(cls, node, values, pictures, clip=None, vae=None) -> io.NodeOutput:
        out = manypictures.encode(node, json.loads(values), pictures, clip=clip, vae=vae)
        return io.NodeOutput(*(out + (None, None))[:2])


NODES = [ContinuityPictureList, ContinuityManyPictures]
