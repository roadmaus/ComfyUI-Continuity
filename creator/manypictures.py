"""More pictures than a core node has sockets for.

How many references a still carries is the user's call, and nothing in the
pack counts them. Core's encoders do, by accident: the number of image inputs
a node was declared with. Those are sockets, not limits of the code behind
them — every one of these executors loops over whatever dict of pictures it is
handed — so past the last socket the pictures travel as a list and the same
executor is called with all of them.

Three pieces:

* `ContinuityPictureList` (`manypicturesnode.py`, with the other node) appends
  one picture to a list. A chain of them is a list of any length, each picture
  still at its own size, which a batch could not hold.
* `ContinuityManyPictures` calls one of the core encoders in `CORE` with the
  list. Core's Qwen edit encoder takes three named arguments rather than a
  dict, so that one alone is written out here (`_qwen_edit`), line for line.
* `emit` is what the families call. While the pictures fit the core node's own
  sockets it emits exactly that node, so an ordinary render's graph, and its
  cache keys, are what they were.
"""

import json
import math

LIST_TYPE = "CONTINUITY_PICTURES"

# Core class -> (how many image sockets it declares, the input name of the
# n-th picture (from 1) on the node, its number written as `{n}`, or as `{i}`
# where core counts from 0). A name with a dot is an autogrow slot.
CORE = {
    "TextEncodeQwenImageEditPlus": (3, "image{n}"),
    "TextEncodeQwenImage21": (16, "images.image_{n}"),
    # Core offers an image_0 too and calls the picture to edit image_1.
    "MiniMaxH3ImageConditioning": (99, "images.image_{n}"),
    "Ideogram46MagicPrompt": (50, "images.image{n}"),
    "TextEncodeMOSSImageEdit": (10, "images.image_{i}"),
}


def slot_name(node, n):
    """The input the `n`-th picture (from 1) takes on core's `node`."""
    return CORE[node][1].format(n=n, i=n - 1)


def emit_list(graph, pictures):
    """A chain of `ContinuityPictureList` over image links -> the list's link."""
    chain = None
    for picture in pictures:
        inputs = {"image": picture}
        if chain is not None:
            inputs["pictures"] = chain
        chain = graph.node("ContinuityPictureList", **inputs).out(0)
    return chain


def emit(graph, node, pictures, **inputs):
    """Core's `node` over `pictures` — itself while they fit its sockets, and
    called with the whole list where they do not. Outputs are core's, in
    core's order, either way."""
    if len(pictures) <= CORE[node][0]:
        slots = {slot_name(node, i + 1): picture for i, picture in enumerate(pictures)}
        return graph.node(node, **inputs, **slots)
    links = {name: inputs.pop(name) for name in ("clip", "vae") if name in inputs}
    return graph.node("ContinuityManyPictures", node=node,
                      values=json.dumps(inputs, sort_keys=True),
                      pictures=emit_list(graph, pictures), **links)


def as_slots(node, pictures):
    """`pictures` keyed the way `node`'s executor reads them.

    Zero-padded: MOSS-Image's executor sorts the names as text, where
    `image_10` would come before `image_2`. The others sort by the number or
    keep the order they are given, and padding changes neither.
    """
    return {f"image_{i:06d}": picture for i, picture in enumerate(pictures, start=1)}


def _qwen_edit(clip, prompt, vae, pictures):
    """Core's `TextEncodeQwenImageEditPlus.execute` for any number of pictures.

    That executor's three images are named arguments, so there is no calling it
    with more. Same sizes, same labels, same template; the fourth picture is
    read exactly as the third was.
    """
    import comfy.utils
    import node_helpers

    template = ("<|im_start|>system\nDescribe the key features of the input image (color, shape, size, texture, objects, background), then explain how the user's text instruction should alter or modify the image. Generate a new image that meets the user's requirements while maintaining consistency with the original input where appropriate.<|im_end|>\n<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n")  # noqa: E501

    def scaled(samples, pixels, step):
        by = math.sqrt(pixels / (samples.shape[3] * samples.shape[2]))
        return comfy.utils.common_upscale(
            samples, round(samples.shape[3] * by / step) * step,
            round(samples.shape[2] * by / step) * step, "area", "disabled").movedim(1, -1)

    seen, latents, labels = [], [], ""
    for i, picture in enumerate(pictures, start=1):
        samples = picture.movedim(-1, 1)
        seen.append(scaled(samples, 384 * 384, 1))
        if vae is not None:
            latents.append(vae.encode(scaled(samples, 1024 * 1024, 8)[:, :, :, :3]))
        labels += f"Picture {i}: <|vision_start|><|image_pad|><|vision_end|>"
    conditioning = clip.encode_from_tokens_scheduled(
        clip.tokenize(labels + prompt, images=seen, llama_template=template))
    if latents:
        conditioning = node_helpers.conditioning_set_values(
            conditioning, {"reference_latents": latents}, append=True)
    return (conditioning,)


def encode(node, values, pictures, clip=None, vae=None):
    """Core's `node` called with every picture -> its outputs, as a tuple."""
    if node not in CORE:
        raise ValueError(f"{node} is not an encoder this pack hands a picture list")
    if node == "TextEncodeQwenImageEditPlus":
        return _qwen_edit(clip, values.get("prompt") or "", vae, pictures)
    import nodes

    links = {name: link for name, link in (("clip", clip), ("vae", vae)) if link is not None}
    out = nodes.NODE_CLASS_MAPPINGS[node].execute(
        **links, **values, images=as_slots(node, pictures))
    return tuple(out.args)
