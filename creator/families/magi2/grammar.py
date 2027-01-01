"""How MAGI-2 reads a request, and what this version turns down.

Plain prose, from text or from a first frame. The model reads reference
pictures too; this version emits no nodes for them, so the caps are 0 and
`refuse` says so.

A cast member is words here. The compiler writes `<Subject 1>` where the prompt
says `@anna`, which is H3's own notation, so `compose` puts the name back and
opens with a sentence saying who that is.
"""

import re

from ... import compile as compiler
from .. import grammar

NOT_YET = "not in this version of MAGI-2 support"

REFERENCES = (
    f"Reference pictures, clips and sounds, a cast member's included, are "
    f"{NOT_YET}. Take them off this shot, or switch the piece to MiniMax H3 or "
    f"LTX 2.5. A cast member still works by their description once their "
    f"pictures are off.")
LAST_FRAME = (
    f"Ending on a picture, or running into a clip, is {NOT_YET}. Take the last "
    f"frame off, or make the cut into the clip a hard one.")
BLEND = (
    "MAGI-2 cannot blend a seam: it continues from a single frame. Set the "
    "join's blend to off, which continues from the last frame.")

_LABEL = re.compile(r"<Subject \d+>")
_SPEAKER = re.compile(r"\s*\(S\d+(?:,\s*S\d+)*\)")


def _name(subject):
    """What a member is called in a sentence: `Anna`, or `the loft`."""
    words = re.sub(r"[_-]+", " ", subject.handle).strip()
    if getattr(subject, "takes", "person") == "person":
        return words[:1].upper() + words[1:]
    return f"the {words}"


class MAGI2Grammar(grammar.Grammar):
    """MAGI-2's request grammar. See the module docstring."""

    # All four shapes are named, since the frontend names a card before anything
    # refuses it. `mode` below is what turns two of them down.
    modes = {"opens_closes": "FL2V", "opens": "I2V", "closes": "L2V",
             "text": "T2V"}

    def refuse(self, error, images, videos, audios, any_pictures=False):
        raise error(REFERENCES)

    def mode(self, *, cited, opens, closes):
        if closes:
            raise compiler.CompileError(LAST_FRAME)
        return super().mode(cited=cited, opens=opens, closes=closes)

    def frame_cite(self, role, ordinal):
        return "the first frame"

    def join_shots(self, shots):
        """A paragraph per shot, opening with its number, under a line that says
        how many there are."""
        for position, (_at, text) in enumerate(shots, start=1):
            if not (text or "").strip():
                raise ValueError(
                    f"shot {position} has no prompt — the shots of one pass are "
                    f"described together, so each of them needs words")
        if len(shots) == 1:
            return shots[0][1].strip()
        return "\n\n".join(
            [f"This video has {len(shots)} shots."]
            + [f"Shot {position}. {text.strip()}"
               for position, (_at, text) in enumerate(shots, start=1)])

    def sections(self, *, cast, subject_labels, **rest):
        """`{label: (name, description)}` for `compose`. Not prose: this family
        has no named sections, and this is the one road from the cast to it."""
        return {subject_labels[subject.handle]:
                (_name(subject), str(subject.appearance or "").strip().rstrip("."))
                for subject in cast}

    def compose(self, *, body, soundscape, music, sections, **rest):
        people = sections or {}

        def named(text):
            return _LABEL.sub(lambda m: people.get(m.group(0), (m.group(0),))[0],
                              _SPEAKER.sub("", str(text or "")))

        # Only who this pass mentions: a compiled cast already is.
        who = [f"{name[:1].upper()}{name[1:]} is {said}."
               for name, said in people.values() if said]
        prose = compiler.plain_prompt(named(body), named(soundscape), named(music))
        return "\n\n".join(part for part in (" ".join(who), prose) if part)


GRAMMAR = MAGI2Grammar()


def refuse_payload(payload):
    """Raise for a pass this version does not make, by the name it goes by.

    Off the payload and before it compiles, so the sentence is about the switch
    that is on rather than about whatever the compiler meets first.
    """
    request = payload.get("request") or {}
    if int(payload.get("feather") or 1) > 1 or int(payload.get("ends_feather") or 1) > 1:
        raise compiler.CompileError(BLEND)
    off = "Switch it off, or switch the piece to a model that has it."
    for wanted, name in (
            (request.get("face"), "The face pass"),
            (payload.get("motion_fix"), "The motion fix"),
            (payload.get("seam_restore"), "Restoring detail across a seam"),
            (request.get("screens"), "Screen replacement")):
        if wanted:
            raise compiler.CompileError(f"{name} is not available on MAGI-2. {off}")
    if payload.get("sound"):
        raise compiler.CompileError(
            f"A track on the sound lane is {NOT_YET}: the sound is made with the "
            f"picture. Take the track off this shot.")
    if request.get("upscale") == "redetail":
        raise compiler.CompileError(
            "ReDetail is not tested on MAGI-2. Set the resolution pill's finish "
            "back to one pass.")


def refuse_piece(data):
    """Raise for what a piece switches on beside its shots: a guide, or a guide
    LoRA. A drawing on a card whose switch is off is ignored, as everywhere."""
    from ... import guide

    drawn = any(asset.get("role") == "guide" and asset.get("enabled") is not False
                for segment in compiler.timeline_segments(compiler.as_piece(data))
                for asset in segment.get("assets") or [])
    if drawn and guide.Guide.of(data) is not None:
        raise compiler.CompileError(
            "A ControlNet guide is not available on MAGI-2. Switch the guide "
            "off, or switch the piece to MiniMax H3.")
    if ((data or {}).get("guide_lora") or {}).get("on") is True:
        raise compiler.CompileError(
            "The guide LoRA pass is not available on MAGI-2. Switch it off, or "
            "switch the piece to MiniMax H3.")
