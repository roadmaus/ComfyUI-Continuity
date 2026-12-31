"""The character swap's graph, and the one node it adds.

The render is the guide pass over a file: the clip pinned at frame 0 as an
aligned guide, the picture as <Picture 1>, generated again from noise, with the
file's own sound kept (`guidepass.py` has all three arguments). What that pass
cannot do is start from a file, because it reads passes off a reel, so
`ContinuitySwapSource` puts one there.

`swap.py` decides which LoRAs, which words and which row.
"""

import json
import re
import uuid
from dataclasses import replace

import av

from comfy_api.latest import io
from comfy_execution.graph_utils import GraphBuilder
from server import PromptServer

from ... import media, outputs, sampling as sampling_mod, spill, usage
from ...core import emit
from ...timeline import REEL_TYPE
from . import declare, guidelora, guidepass, models as slots, render, swap

SOURCE_NODE = "ContinuitySwapSource"
RUN_NODE = "ContinuitySwap"

# Not a number: a queued prompt's node ids are looked up on the canvas, and a
# number is some canvas node's (`jobs.KEY`).
PREFIX = "continuity-swap."

CHECKPOINT = "ref2va"


class ContinuitySwapSource(io.ComfyNode):
    """A file as a reel of one pass, at the canvas and rate H3 generates."""

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id=SOURCE_NODE,
            display_name="Continuity Swap Source",
            category="Continuity/internal",
            description="Reads a clip as a reel, for the character swap. "
                        "Written into the graph by the swap bench.",
            is_dev_only=True,
            inputs=[
                io.String.Input("filename"),
                io.Float.Input("start", default=0.0, min=0.0, max=1e6, step=0.001),
                io.Float.Input("end", default=0.0, min=0.0, max=1e6, step=0.001,
                    tooltip="Where the span stops, in seconds. 0 reads to the end."),
                io.Int.Input("width", default=1344, min=32, max=16384, step=32),
                io.Int.Input("height", default=768, min=32, max=16384, step=32),
            ],
            outputs=[io.Custom(REEL_TYPE).Output(display_name="reel")],
        )

    @classmethod
    def fingerprint_inputs(cls, filename, start, end, width, height):
        try:
            stamp = media.stamp(filename)
        except Exception:  # noqa: BLE001 — a file that is gone is `execute`'s to report
            stamp = None
        return (stamp, start, end, width, height)

    @classmethod
    def execute(cls, filename, start, end, width, height) -> io.NodeOutput:
        with av.open(media.resolve(filename)) as container:
            sound = bool(container.streams.audio)
        longest = declare.RULES.trained_max_frames
        # The route holds the span to the model's length. This is for a header
        # that was a frame out, so that the render does not fail over it.
        most = longest / declare.RULES.fps
        window = (start, min(end, start + most) if end > start else start + most)
        frames, audio = media.load_video(filename, want_audio=sound, trim=window,
                                         size=(width, height))
        return io.NodeOutput([{"pass": spill.write(frames[:longest], audio,
                                                   declare.RULES.fps)}])


def prefix(clip, who, test=False):
    """`continuity/swapped/<clip>_<who>`, as a prefix the save node accepts."""
    def word(text, instead):
        # ComfyUI's own annotation (`x.mp4 [output]`) and the folders go first.
        stem = re.split(r"[/\\]", str(text or "").split(" [")[0])[-1]
        stem = re.sub(r"\.\w{2,5}$", "", stem)
        stem = re.sub(r"[%\s]+", "_", outputs.ILLEGAL.sub("_", stem)).strip("._")
        return stem[:80] or instead

    return outputs.clean(f"{outputs.SWAPPED}/{word(clip, 'clip')}_{word(who, 'swap')}"
                         f"{'_test' if test else ''}", "")


def build(*, recipe, lora, strength, distill, prompt, clip, span, canvas, picture,
          models, accel, seed, filename_prefix, worn=()):
    """The swap's graph -> `{node id: node}`, for `queued` to put on the queue.

    `worn` is what the replacement wears on H3, on top of the recipe's two.
    `models` is H3's `models` block. The recipe's `row` is what the pass samples
    on and `accel` the rest of a sampler row, the accelerators; the route puts
    the shot's in both. `distill` is None for a swap without a speed LoRA.
    """
    missing = swap.pending(recipe)
    if missing:
        raise swap.SwapError(f"{recipe['label']} is waiting for phase 0: "
                             f"{', '.join(missing)} not measured yet.")
    weights = slots.weights_from_blob({"models": models})
    if render.raylight.enabled(weights):
        raise ValueError(render.NO_RAYLIGHT)
    render.core.check(weights, ["clip", "vae", CHECKPOINT], {CHECKPOINT: "The swap"})

    row = recipe["row"]
    base, acceleration = sampling_mod.resolve({"sampling": accel or {}}, {})
    own = replace(base, seed=seed, **row)
    render.accel.plan(acceleration, own.steps)
    request = guidelora.Request(
        on=True, lora=lora, strength=strength, prompt=prompt, checkpoint=CHECKPOINT,
        picture=picture)
    request.entries = [*([{"name": distill["name"], "strength": distill["strength"]}] if distill else []),
                       {"name": request.lora, "strength": request.strength}, *worn]

    graph = GraphBuilder(prefix=PREFIX)
    links = render.core.Links(graph, weights, (CHECKPOINT,), audio=False)
    stacked = graph.node(
        guidepass.MODEL_NODE, model=getattr(links, CHECKPOINT),
        loras=json.dumps(request.entries, sort_keys=True), checkpoint=CHECKPOINT).out(0)
    model = render.patched(graph, stacked, own, acceleration, weights)
    source = graph.node(SOURCE_NODE, filename=clip, start=float(span[0]), end=float(span[1]),
                        width=canvas[0], height=canvas[1]).out(0)
    reel = guidepass.emit(graph, model, links, own, source, request, seed, row=row)
    emit.emit_tail(graph, reel, None, filename_prefix, "", declare.RULES.fps)
    return graph.finalize()


class ContinuitySwap(io.ComfyNode):
    """The whole swap as one node, which hands the queue the graph it was given.

    The loaders have to be inside a node and not on the queue by themselves.
    ComfyUI holds a queued loader's file against its own dropdown, letter for
    letter, and this pack keeps names its own way: with forward slashes on
    Windows too, and GGUF files core does not list. A graph a node expands into
    is not held against anything, which is how every other render here works.
    """

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id=RUN_NODE,
            display_name="Continuity Swap",
            category="Continuity/internal",
            description="One character swap. Queued by the swap bench.",
            is_dev_only=True,
            is_output_node=True,
            enable_expand=True,
            inputs=[io.String.Input("graph", multiline=True, default="{}")],
        )

    @classmethod
    def fingerprint_inputs(cls, graph):
        """Never cached itself. What is inside is, and says what it wrote again."""
        return uuid.uuid4().hex

    @classmethod
    def execute(cls, graph) -> io.NodeOutput:
        nodes = json.loads(graph)
        usage.rendered(nodes)
        # What "Unload Models" sets. ComfyUI reads it once nothing is running, so
        # it holds for a swap that fails or is stopped too. Left loaded, H3 and
        # the clip's guide can take the memory the browser draws with.
        PromptServer.instance.prompt_queue.set_flag("unload_models", True)
        # Waited for, or a render that failed would count as done: `emit.expanded`.
        ends = [[key, 0] for key, node in nodes.items() if node["class_type"] in emit.ENDS]
        return io.NodeOutput(*ends, expand=nodes)


def queued(graph):
    """`build`'s graph as the one-node prompt that goes on the queue."""
    return {PREFIX + "run": {"class_type": RUN_NODE, "inputs": {"graph": json.dumps(graph)}}}


NODES = [ContinuitySwapSource, ContinuitySwap]
