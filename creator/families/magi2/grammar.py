"""How MAGI-2 reads a request, and what it turns down.

Plain prose, with a start frame, an end frame, or references: pictures, clips
and sounds, each called `ref_1`, `ref_2` in the order they are connected.

The compiler cites in H3's notation — `<Picture 2>`, `<Subject 1>` — and that is
kept as an intermediate here, because it is unambiguous. `compose` turns it into
the model's own names, says in front of the description what each reference is
for, and who each cast member is.
"""

import re

from ... import compile as compiler
from .. import grammar

BLEND = (
    "MAGI-2 continues a shot from a single frame, so a seam cannot be blended. "
    "Set the join's blend to off.")
SAVED = (
    "@{handle} is a saved reference (RefMod), which only the model it was saved "
    "for can read. Attach the picture itself for MAGI-2.")
LATE_SOUND = (
    "On MAGI-2 a sound track has to cover a shot from its first frame: the "
    "picture is made to the sound, and only its end may be left open. Start the "
    "track at the cut or before it, or move the cut to where the track starts.")
SOUND_GAP = (
    "Two sound tracks on this shot leave a gap between them, which MAGI-2 cannot "
    "fill. Push them together, or cut the shot between them.")

_LABEL = re.compile(r"<(?:Subject|Picture|Video|Audio) \d+>")
_SPEAKER = re.compile(r"\s*\(S\d+(?:,\s*S\d+)*\)")

# What is taken from a reference, and what is not, by its chip. Said for every
# reference, because what a picture is *for* is the one thing the model cannot
# see in it.
_TAKES = {
    "image": {
        "full": "use what this picture shows",
        "person": "this person. Keep the face, hair, build and clothes, not the "
                  "pose or the background",
        "object": "this object. Keep its form, colour and markings, not its "
                  "surroundings",
        "scene": "this place. Keep the room or landscape and its light, not "
                 "anyone in it",
        "style": "this visual style. Keep the medium, palette and light, not "
                 "what is shown",
        "motion": "this pose only, not who holds it",
    },
    "video": {
        "full": "follow what this clip shows",
        "person": "the person in this clip. Keep the face, hair, build and "
                  "clothes, not what they do",
        "object": "the object in this clip. Keep its form, colour and markings",
        "scene": "the place in this clip. Keep it and its light, not anyone in it",
        "style": "the visual style of this clip, not what is shown",
        "motion": "the movement in this clip, not who makes it",
        "camera": "the camera work of this clip, not what is shown",
        "edit": "this clip itself. Keep it as it is, except for what is "
                "described below",
        "continue": "what came before. The video goes on from the end of it",
    },
    "audio": {
        "full": "follow this sound",
        "voice": "this voice. Keep how it sounds, not what it says",
        "music": "this music",
        "ambience": "this background sound",
        "copy": "this sound, exactly as it is",
    },
}

# A reference shown for a moment at the start is the model's commonest slip.
NOT_SHOWN = ("The video opens directly on the scene described here, never on a "
             "reference picture.")


def reference_assets(ref_images, ref_videos, ref_audios):
    """The references in the order they are connected, which numbers them.

    `render.py` builds the nodes off this and `sections` the names, so `ref_2`
    in the prompt and the second one connected cannot come apart.
    """
    return [*ref_images, *ref_videos, *ref_audios]


def _name(subject):
    """What a member is called in a sentence: `Anna`, or `the loft`."""
    words = re.sub(r"[_-]+", " ", subject.handle).strip()
    if getattr(subject, "takes", "person") == "person":
        return words[:1].upper() + words[1:]
    return f"the {words}"


def _capital(text):
    return text[:1].upper() + text[1:]


def _listed(names):
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


class MAGI2Grammar(grammar.Grammar):
    """MAGI-2's request grammar. See the module docstring."""

    modes = {"reference": "REF2V", "opens_closes": "FL2V", "opens": "I2V",
             "closes": "L2V", "text": "T2V"}

    # What the model is made for, by the pack's documentation. Every one of them
    # makes every step longer, so nobody will want this many.
    max_images = 50
    max_videos = 10
    max_audios = 10
    max_files = 70

    def refuse(self, error, images, videos, audios, any_pictures=False):
        """The counts alone. A sound may stand by itself here: a voice needs no
        picture beside it."""
        for count, most, what in ((len(images), self.max_images, "pictures"),
                                  (len(videos), self.max_videos, "clips"),
                                  (audios, self.max_audios, "sounds")):
            if count > most:
                raise error(f"MAGI-2 takes at most {most} reference {what}, and "
                            f"this shot has {count}")

    def frame_cite(self, role, ordinal):
        return "the last frame" if role == "last_frame" else "the first frame"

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

    def sections(self, *, cast, labels, subject_labels, plan, **rest):
        """`{"magi2": {names, lines, first, pictures}}` for `compose`. Not prose
        a rewrite could carry (`written_sections` is empty): this hook is the one
        place the plan and the cast are both in hand."""
        files = []
        for step in plan:
            if step["asset"] not in files:
                files.append(step["asset"])
        number = {id(asset): f"ref_{n}" for n, asset in enumerate(files, start=1)}
        names = {}
        for step in plan:
            ref = number[id(step["asset"])]
            names[step["label"]] = (f"the sound of {ref}" if step["op"] == "soundtrack"
                                    else ref)

        def cited(handles):
            return [_LABEL.sub(lambda m: names.get(m.group(0), m.group(0)), labels[h])
                    for h in handles if h in labels]

        first, people, owner = {}, [], {}
        for subject in cast:
            label, name = subject_labels[subject.handle], _name(subject)
            names[label] = name
            looks = cited(subject.sources)
            if looks:
                first[label] = f"{name} from {looks[0]}"
            for handle in subject.sources:
                owner.setdefault(handle, name)
            said = str(subject.appearance or "").strip().rstrip(".")
            about = [f"{name} is {said}"] if said else []
            if len(looks) > 1:
                about.append(f"{name} is shown in {_listed(looks)}")
            if subject.motion:
                about.append(f"{name} moves as in {_listed(cited(subject.motion))}")
            if subject.voice:
                about.append(f"{name} speaks with the voice in {cited([subject.voice])[0]}")
            people += [f"{_capital(line)}." for line in about]

        lines = []
        for asset in files:
            kind = "audio" if asset.kind == "audio" or asset.track == "sound" else asset.kind
            takes = _TAKES[kind].get(asset.takes, _TAKES[kind]["full"])
            if asset.handle in owner and asset.takes == "full":
                takes = (f"{owner[asset.handle]}. Keep what they look like, not the "
                         f"pose or the background")
            lines.append(f"{number[id(asset)]}: {takes}.")
        if not lines and not names:
            return {}
        return {"magi2": {"names": names, "first": first, "lines": lines,
                          "people": people,
                          "pictures": any(a.kind == "image" for a in files)}}

    def compose(self, *, body, soundscape, music, sections, first_frame=None, **rest):
        told = (sections or {}).get("magi2") or {}
        names, waiting = told.get("names", {}), dict(told.get("first", {}))

        def named(text):
            return _LABEL.sub(
                lambda m: waiting.pop(m.group(0), None) or names.get(m.group(0), m.group(0)),
                _SPEAKER.sub("", str(text or "")))

        prose = compiler.plain_prompt(named(body), named(soundscape), named(music))
        opening = NOT_SHOWN if told.get("pictures") and first_frame is None else ""
        return "\n\n".join(part for part in (
            "\n".join(told.get("lines", ())), " ".join(told.get("people", ())),
            opening, prose) if part)


GRAMMAR = MAGI2Grammar()


def refuse_payload(payload):
    """Raise for a pass this family cannot make, by the name it goes by.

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
    if request.get("upscale") == "redetail":
        raise compiler.CompileError(
            "ReDetail is not tested on MAGI-2. Set the resolution pill's finish "
            "back to one pass.")
    at = 0
    for block in payload.get("sound") or []:
        if block["at"] > at:
            raise compiler.CompileError(SOUND_GAP if at else LATE_SOUND)
        at = block["at"] + block["frames"]


def refuse_compiled(compiled):
    for asset in (*compiled.ref_images, *compiled.ref_videos, *compiled.ref_audios):
        if asset.mod:
            raise compiler.CompileError(SAVED.format(handle=asset.handle))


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
