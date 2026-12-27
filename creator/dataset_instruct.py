"""What a model is asked for when it captions a file: Fizgig's instructions.

The texts and the way they are used come from Fizgig (Peter Neill, Apache-2.0,
https://github.com/shootthesound/Fizgig, `krea2/caption_text.py`, read at
`b1d698e`), whose captions came out better than what this bench made before. One
short instruction goes out with the picture itself and a plain sentence comes
back: no form to fill in, and nobody writing about a picture they cannot see.

**Changed from Fizgig's:** `everything` is ours, for a full fine-tune, whose
captions name the medium. The rest is word for word, and is better left so: the
wording was chosen on training runs. In particular the style instruction is one
line on purpose. Its author found that every rule added to it made the captions
shorter and the training worse.

`web/creator/datasetsetup.js` has the names of these for the menu.
"""

import re

TASKS = {
    "training": (
        'Write one factual training caption for this image as a single sentence, covering these in order: the '
        "subject and what they are doing; the camera viewpoint (e.g. 'viewed from behind', 'side profile', "
        "'close-up') and whether the face is visible; their pose; their clothing; the setting; the lighting. Use "
        'the same order and the same plain phrasing every time. Name the subject with the specific term that is '
        "visually apparent — 'a woman', 'a man', 'a girl', 'a boy' — and not the vague 'a person'. Use 'a person' "
        'only when the image genuinely does not show enough to tell. Begin directly with the subject. Never open '
        "with 'This image shows', 'The image depicts', 'In this image', 'Here we see', 'The photo shows' or any "
        'similar preamble. Name anything prominent a viewer would notice, especially anything unusual about the '
        'angle, the framing, or what is hidden or cropped. State only what is visible — no speculation, no proper '
        'names, no style or quality commentary.'
    ),
    "object": (
        'Write one factual training caption for this image as a single sentence, covering these in order: the main'
        ' subject by its specific plain name, with its shape, colors, materials and any text on it; how it is '
        "placed or what it is doing; the camera viewpoint and framing (e.g. 'close-up', 'from above', 'partly "
        "cropped'); the setting; the lighting. Use the same order and the same plain phrasing every time. Begin "
        "directly with the subject. Never open with 'This image shows', 'The image depicts', 'In this image', "
        "'Here we see', 'The photo shows' or any similar preamble. Name anything prominent a viewer would notice. "
        'State only what is visible — no speculation, no proper names, no style or quality commentary.'
    ),
    "short": (
        'Write one short factual caption for this image — a single clause naming the subject, what they are doing,'
        " and the setting. Name the subject with the specific term that is visually apparent — 'a woman', 'a man',"
        " 'a girl', 'a boy' — and not the vague 'a person'. Use 'a person' only when the image genuinely does not "
        "show enough to tell. Begin directly with the subject. Never open with 'This image shows', 'The image "
        "depicts', 'In this image', 'Here we see', 'The photo shows' or any similar preamble. State only what is "
        'visible. No speculation, no names, no style commentary.'
    ),
    "object_short": (
        'Write one short factual caption for this image — a single clause naming the main subject by its specific '
        'plain name, how it is placed or what it is doing, and the setting. Begin directly with the subject. Never'
        " open with 'This image shows', 'The image depicts', 'In this image', 'Here we see', 'The photo shows' or "
        'any similar preamble. State only what is visible. No speculation, no proper names, no style commentary.'
    ),
    "detailed": (
        'Describe this image in 2-3 factual sentences, starting with the subject: their pose and clothing, the '
        'camera viewpoint, the lighting, and the setting. Name the subject with the specific term that is visually'
        " apparent — 'a woman', 'a man', 'a girl', 'a boy' — and not the vague 'a person'. Use 'a person' only "
        'when the image genuinely does not show enough to tell. Begin directly with the subject. Never open with '
        "'This image shows', 'The image depicts', 'In this image', 'Here we see', 'The photo shows' or any similar"
        ' preamble. State only what is visible — no speculation, no names, no style commentary.'
    ),
    "object_detailed": (
        'Describe this image in 2-3 factual sentences, starting with the main subject by its specific plain name: '
        'its shape, colors and materials, how it is placed, the camera viewpoint, the lighting, and the setting. '
        "Begin directly with the subject. Never open with 'This image shows', 'The image depicts', 'In this "
        "image', 'Here we see', 'The photo shows' or any similar preamble. State only what is visible — no "
        'speculation, no proper names, no style commentary.'
    ),
    "exhaustive": (
        'Write a detailed factual training caption for this image, 2-4 sentences. Cover: the subject and exactly '
        'how much of them is visible (state the camera viewpoint and explicitly whether the face is visible or '
        'hidden), their pose and body position, every visible clothing item with colors, hair style and color, any'
        ' objects they hold or touch, anything partially blocking or cropping the subject, the lighting, and the '
        'background/setting with its main objects. Name the subject with the specific term that is visually '
        "apparent — 'a woman', 'a man', 'a girl', 'a boy' — and not the vague 'a person'. Use 'a person' only when"
        " the image genuinely does not show enough to tell. Begin directly with the subject. Never open with 'This"
        " image shows', 'The image depicts', 'In this image', 'Here we see', 'The photo shows' or any similar "
        'preamble. State only what is visible — no speculation, no names, no style commentary.'
    ),
    "object_exhaustive": (
        'Write a detailed factual training caption for this image, 2-4 sentences. Cover: the main subject by its '
        'specific plain name and exactly how much of it is visible (state the camera viewpoint and whether any '
        'part is cropped or hidden), its shape and proportions, every visible color, material and surface finish, '
        'any text, logos or markings on it, how it is placed or held, anything touching or blocking it, the '
        'lighting and any reflections, and the background/setting with its main objects. Begin directly with the '
        "subject. Never open with 'This image shows', 'The image depicts', 'In this image', 'Here we see', 'The "
        "photo shows' or any similar preamble. State only what is visible — no speculation, no style commentary."
    ),
    "concept": (
        'Every image in this set shows {concept}. Write one factual training caption for this image as a single '
        "sentence. Begin with '{concept}', in exactly those words, and never describe it any other way; then "
        'describe everything else in order: the subject and what it looks like, the setting, the camera viewpoint '
        'and framing, the lighting. Use the same order and the same plain phrasing every time. Never open with '
        "'This image shows', 'The image depicts' or any similar preamble. State only what is visible — no "
        'speculation, no proper names, no style or quality commentary.'
    ),
    "style": (
        'Describe the image with zero references to the image style, just the factual contents of what is '
        'depicted.'
    ),
    "everything": (
        'Write a detailed factual training caption for this image, 2-4 sentences. Begin with the medium and its '
        "look (e.g. 'A colour photograph of', 'A watercolour of'), then cover: the subject and exactly how much of"
        ' it is visible, its pose or how it is placed, clothing, materials and colors, any text quoted exactly, '
        'the camera viewpoint, the lighting, and the background/setting with its main objects. Name the subject '
        "with the specific term that is visually apparent — 'a woman', 'a man', 'a girl', 'a boy' — and not the "
        "vague 'a person'. Use 'a person' only when the image genuinely does not show enough to tell. State only "
        'what is visible — no speculation, no names, no praise.'
    ),
}

REVISE = (
    'Start from this existing caption and correct it: "{caption}". First decide which of its details are false'
    ' for this picture; change those to what the picture shows. Keep every true detail and every name, term or'
    ' style word in the same words. Reply with the corrected caption only.'
)

FRAMES = (
    "These {n} pictures are frames from one video clip, in order from its start to its end. Write one caption for the "
    "whole clip: describe what is in it and how it looks, and what happens over it - the movement, the actions and what "
    "changes. Don't describe the frames one by one."
)

VIDEO = (
    "This is one video clip, without its sound. Watch it from its start to its end and write one caption for the whole "
    "clip: describe what is in it and how it looks, and what happens over it - the movement, the actions and what changes."
)

# Ours. The model sees a clip and does not hear it. Without the last sentences it
# writes the words into its caption, where they would stand twice.
HEARD = (
    "Somebody listened to this clip and wrote down what is heard in it:\n{heard}\nUse it only to understand what is seen: "
    "who is speaking, what they are doing and why. It may be wrong, the sounds above all: where it does not fit what is "
    "shown, go by what is shown. Do not quote the words or describe the voices, sounds or music in the caption. They are added "
    "behind it afterwards."
)

# What a set is captioned with until somebody chooses. MOSS-Image was trained on
# long captions, so it gets the longest.
_USUAL = {"people": "training", "style": "style", "action": "concept", "everything": "everything"}
# A second and third caption for a picture, by its length.
LENGTHS = {"medium": "detailed", "short": "short"}


def usual(teaches, model):
    task = _USUAL[teaches]
    return "exhaustive" if model == "moss" and task == "training" else task


def text(task, own="", concept=""):
    """An instruction as it is sent: the person's own words where they changed it."""
    return (own or TASKS[task]).replace("{concept}", concept.strip().rstrip(".") or "the same action")


# A small model opens with this however it is told not to, and behind a trigger
# word it reads "zwxem, this image shows a woman".
_PREAMBLE = re.compile(
    r"^\s*(?:(?:in|within)\s+th(?:is|e)\s+(?:image|photo|photograph|picture|shot|clip|video)\s*,?\s*|"
    r"th(?:is|e)\s+(?:image|photo|photograph|picture|shot|clip|video)\s+"
    r"(?:shows?|depicts?|features?|captures?|presents?|displays?|is\s+of)\s+|"
    r"here\s+(?:is|we\s+see)\s+|we\s+see\s+|the\s+(?:image|photo)\s+is\s+a\s+|"
    r"(?:the\s+)?(?:corrected\s+|training\s+)?caption\s*:\s*)", re.I)


def tidy(reply):
    """A reply as one line of caption, without a preamble or quotes around it."""
    out = " ".join(str(reply).replace("**", "").split())
    for _ in range(3):
        less = _PREAMBLE.sub("", out, count=1).strip()
        if len(less) > 1 and less[0] in "\"“" and less[-1] in "\"”" and not re.search("[\"“”]", less[1:-1]):
            less = less[1:-1].strip()
        if less == out or not less:
            break
        out = less
    return out[:1].upper() + out[1:]
