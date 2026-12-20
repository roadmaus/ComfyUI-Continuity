"""A second look at what was made, by a viewer that did not make it.

Asked at the end of its own work, the model says it went well. So the check is
a request of its own, with its own prompt and none of the conversation: first
the result alone, described before the viewer knows what was wanted, then the
references and the person's words, and a list of fields to fill in. The verdict
is worked out here (`verdict`) and never asked for, because a model will list
faults and then write "pass".

What cannot be checked is said to be unchecked and is never a pass: a reply
cut off or unreadable, and a clip whose description does not end near the
clip's own length, which is what a server that dropped the video produces.

**A persona's opinion is another request again** (`opinion`). The check above
leaves taste out on purpose; a persona attached to Stagehand
(`stagehand_personas`) is there for its taste, and looks at the result as its
own work: the persona's card, the result and what it was made from, without
the conversation, so that it is not the one who just made it that is asked.
It says what it thinks and whether it would make it again; the person decides.
"""

import json
import os
import re
import time

from . import refine_remote, stagehand, stagehand_clip, stagehand_personas
from .families import refine

MOST_ASKED, MOST_SAME, MOST_FAULTS, MOST_REFERENCES = 8, 4, 6, 4
TEMPERATURE = 0.2
DESCRIBE_TOKENS, CHECK_TOKENS = 320, 800
# A persona's opinion is prose in a voice, so warmer, and short.
OPINION_TEMPERATURE, OPINION_TOKENS = 0.5, 500
SAYS_MAX, CHANGE_MAX = 900, 160

CLIP = ("You are shown a few frames a second of the clip, without sound. Do not judge sound, speech, lip "
        "movement, flicker or smoothness. The strip under the picture with a time counter was added for you "
        "and is not part of the clip.")
DESCRIBE = ("Describe it for somebody who cannot see it: who and what is in it, where each is, what they wear "
            "and hold, the light, the framing, any writing. 4 to 8 sentences. Only what is visible, no opinion.")
DESCRIBE_CLIP = ("Describe it for somebody who cannot see it: who and what is in it, where each is, what they wear "
                 "and hold, the light, the framing, any writing, and what happens, in order, with the counter's "
                 "time. 4 to 8 sentences. Only what is visible, no opinion. End with the last time the counter shows.")
FILL = """Fill in:
asked: each visible thing asked for, one entry each. Skip words that cannot be checked by looking (cinematic, high quality).{unchanged}
same: for each reference, whether the result shows the same person, thing or frame.
faults: bodies (faces, hands, limbs that are fused, extra, missing or bent wrong), objects that melt or merge, writing or marks nobody asked for.{motion} obvious is true when a viewer would notice it at normal size without looking for it.
Answer with one JSON object holding {fields}."""
UNCHANGED = ' The picture was changed from REFERENCE A: add one entry "everything else unchanged".'
MOTION = (" Also somebody or something that turns into another, clothes or hair that change, things that appear "
          "or vanish without cause, motion that freezes or runs backwards, a cut nobody asked for.")

_FOUND = ["yes", "no", "wrong", "unsure"]
_SAME = ["yes", "no", "unsure"]


def _object(properties):
    return {"type": "object", "properties": properties, "required": list(properties)}


def _array(properties, most):
    return {"type": "array", "maxItems": most, "items": _object(properties)}


_STR = {"type": "string"}


def schema(seen=False):
    """The reply's shape; `seen` puts the description in it, first, for a model
    that is asked once."""
    fields = {"seen": _STR} if seen else {}
    return _object({**fields,
                    "asked": _array({"what": _STR, "found": {"type": "string", "enum": _FOUND}, "where": _STR},
                                    MOST_ASKED),
                    "same": _array({"reference": _STR, "same": {"type": "string", "enum": _SAME},
                                    "difference": _STR}, MOST_SAME),
                    "faults": _array({"what": _STR, "where": _STR, "obvious": {"type": "boolean"}}, MOST_FAULTS)})


def system(clip, language=""):
    with open(os.path.join(stagehand._PROMPTS, "review.txt"), "r", encoding="utf-8") as handle:
        text = handle.read().strip()
    if clip:
        text += "\n\n" + CLIP
    if language and language.lower() not in ("en", "english"):
        text += f"\n\nWrite in {language}. The values yes, no, wrong and unsure stay as they are."
    return text


def _letter(at):
    return "ABCDEFGH"[at]


def _picture(url):
    return {"type": "image_url", "image_url": {"url": url}}


def _references(references):
    out = []
    for at, reference in enumerate(references[:MOST_REFERENCES]):
        out.append({"type": "text",
                    "text": f"REFERENCE {_letter(at)}: {reference.get('label') or 'a reference'}. This is not the result."})
        out.append(_picture(reference["url"]))
    return out


def _wanted(task, fields):
    """The person's words, the text the result was made from, and what to fill in."""
    lines = []
    asked = str(task.get("request") or "").strip()
    made_from = str(task.get("made_from") or "").strip()
    if asked:
        lines.append(f'What the person wrote: "{asked}"')
    if made_from:
        lines.append(f'The text it was made from: "{made_from}"')
    if asked and made_from:
        lines.append("Where the two differ, the person's words count.")
    lines.append("")
    lines.append(FILL.format(unchanged=UNCHANGED if task.get("change") else "",
                             motion=MOTION if task.get("clip") else "", fields=fields))
    return "\n".join(lines).strip()


def verdict(found):
    """Whether what was found fails the result: something asked for missing or
    wrong, a reference not matched, or a fault a viewer would notice."""
    return not (any(row.get("found") in ("no", "wrong") for row in found.get("asked") or [])
                or any(row.get("same") == "no" for row in found.get("same") or [])
                or any(row.get("obvious") is True for row in found.get("faults") or []))


def read(reply):
    """The reply's object, its rows cleaned. Raises `ValueError` where there is none."""
    try:
        data = refine.json_object(refine.THINK_RE.sub("", reply or ""))
    except refine.RefineError as exc:
        raise ValueError(str(exc)) from None
    if not isinstance(data, dict) or not any(isinstance(data.get(key), list) for key in ("asked", "same", "faults")):
        raise ValueError("the reply holds none of the fields")

    def rows(key, most):
        return [row for row in (data.get(key) or []) if isinstance(row, dict)][:most]

    return {"seen": str(data.get("seen") or ""), "asked": rows("asked", MOST_ASKED),
            "same": rows("same", MOST_SAME), "faults": rows("faults", MOST_FAULTS)}


def _counted(description, seconds):
    """Whether a description of a clip ends near the clip's own end."""
    times = re.findall(r"\d+(?:[.,]\d+)?", description)
    return bool(times) and abs(float(times[-1].replace(",", ".")) - seconds) <= 1.5


def _unchecked(why):
    return {"checked": False, "why": why}


def _shown(task, ask=None, write=None, model="", held=None, video=None):
    """The result as the model is shown it -> `(media, clip, seconds, video)`.
    Raises what `check` and `opinion` say as "not checked"."""
    result = task.get("result") or {}
    clip = result.get("clip")
    seconds, media = 0.0, []
    if clip:
        url, seconds = stagehand_clip.encoded(clip.get("file"), clip.get("start"), clip.get("end"))
        if video is None:
            video = write is None and stagehand.sees_video(ask or refine_remote.converse, model, held)
        if video:
            media = [{"type": "video_url", "video_url": {"url": url}}]
        else:
            for at, picture in stagehand_clip.frames(url):
                media.extend([{"type": "text", "text": f"t = {at:g} s"}, _picture(picture)])
    else:
        media = [_picture(result["url"])]
    return media, bool(clip), seconds, bool(video)


def check(task, ask=None, write=None, model="", held=None, video=None, shown=None):
    """One result checked. -> `{checked, passed, asked, same, faults, seen}`, or
    `{checked: False, why}`.

    `task` is what the browser sends: `result`, which is `{"url": data:image}`
    or `{"clip": {file, start, end, name}}`; `references`, `[{label, url}]`;
    `request`, `made_from`, `change` and `language`. A server is asked twice
    through `ask`; the model in ComfyUI once, through `write(system, turns)`.
    `shown` is what `_shown` gave, where the caller has it already.
    """
    references = [r for r in task.get("references") or [] if isinstance(r, dict) and r.get("url")]
    try:
        media, clip, seconds, video = shown or _shown(task, ask, write, model, held, video)
    except refine_remote.ServerError as exc:
        return _unchecked(str(exc))
    except Exception as exc:  # noqa: BLE001 — a file that cannot be read is said
        return _unchecked(f"it could not be read: {exc}")
    task = {**task, "clip": clip}

    prompt = system(clip, str(task.get("language") or ""))
    label = {"type": "text", "text": "The result:"}
    try:
        if write is not None:
            found = read(_once(task, write, prompt, media, references))
        else:
            found = _twice(task, ask or refine_remote.converse, model, held, prompt,
                           [label, *media], references, seconds if video else 0.0)
    except ValueError as exc:
        return _unchecked(str(exc))
    except refine.RefineError as exc:
        if held is not None and held.closed:
            raise stagehand.Stopped("Stopped.") from None
        return _unchecked(str(exc))
    return {"checked": True, "passed": verdict(found), "frames": clip and not video, **found}


# ---- a persona's opinion ----------------------------------------------------------

OPINION_SCHEMA = _object({"says": _STR, "again": {"type": "boolean"}, "change": _STR})


def _made_for(task):
    """What the result was made from, said to the persona that wrote it."""
    lines = []
    asked = str(task.get("request") or "").strip()
    made_from = str(task.get("made_from") or "").strip()
    if asked:
        lines.append(f'What the person asked for: "{asked}"')
    if made_from:
        lines.append(f'The words it was made from: "{made_from}"')
    lines.append("What do you think of it? Answer with the JSON object.")
    return "\n".join(lines)


def read_opinion(reply):
    """The reply's object -> `{says, again, change}`. Raises `ValueError`
    where it says nothing. A change is only kept with `again`."""
    try:
        data = refine.json_object(refine.THINK_RE.sub("", reply or ""))
    except refine.RefineError as exc:
        raise ValueError(str(exc)) from None
    says = " ".join(str((data or {}).get("says") or "").split()) if isinstance(data, dict) else ""
    if not says:
        raise ValueError("the reply holds no opinion")
    again = data.get("again") is True
    change = " ".join(str(data.get("change") or "").split())[:CHANGE_MAX] if again else ""
    return {"says": says[:SAYS_MAX], "again": again, "change": change}


def opinion(task, persona, ask=None, write=None, model="", held=None, video=None, shown=None):
    """What a persona thinks of one result. -> `{name, says, again, change}`,
    or `{name, failed: why}`. `persona` is one as `stagehand_personas.find`
    gives it; `task` and the rest as for `check`."""
    name = persona["name"]
    try:
        media, clip, _seconds, _video = shown or _shown(task, ask, write, model, held, video)
    except Exception as exc:  # noqa: BLE001
        return {"name": name, "failed": f"it could not be read: {exc}"}
    prompt = stagehand_personas.judge_system(persona, clip, str(task.get("language") or ""))
    words = _made_for(task)
    try:
        if write is not None:
            images = [part["image_url"]["url"] for part in media if part["type"] == "image_url"]
            times = [part["text"] for part in media if part["type"] == "text"]
            lead = (f"The {len(images)} pictures are frames of the clip at {', '.join(t[4:] for t in times)}.\n" if times else "")
            reply = write(prompt, [{"role": "user", "text": lead + words, "images": images}])
        else:
            options = {"temperature": OPINION_TEMPERATURE, "max_tokens": OPINION_TOKENS,
                       "response_format": {"type": "json_schema", "json_schema": {"name": "opinion", "schema": OPINION_SCHEMA}}}
            body = (ask or refine_remote.converse)(model, [
                {"role": "system", "content": prompt},
                {"role": "user", "content": [*media, {"type": "text", "text": words}]}], None,
                reasoning=False, held=held, options=options)
            reply = refine_remote._content(body)[0]
        return {"name": name, **read_opinion(reply)}
    except ValueError as exc:
        return {"name": name, "failed": str(exc)}
    except refine.RefineError as exc:
        if held is not None and held.closed:
            raise stagehand.Stopped("Stopped.") from None
        return {"name": name, "failed": str(exc)}


def _twice(task, ask, model, held, prompt, media, references, seconds):
    describe = DESCRIBE_CLIP if task["clip"] else DESCRIBE
    first = [{"role": "system", "content": prompt},
             {"role": "user", "content": [*media, {"type": "text", "text": describe}]}]
    options = {"temperature": TEMPERATURE, "max_tokens": DESCRIBE_TOKENS}
    body = ask(model, first, None, reasoning=False, held=held, options=options)
    seen = refine.THINK_RE.sub("", refine_remote._content(body)[0] or "").strip()
    if not seen:
        raise ValueError("the model described nothing")
    if seconds and not _counted(seen, seconds):
        raise ValueError("the model does not seem to have watched the whole clip")
    wanted = _wanted(task, '"asked", "same" and "faults"')
    again = [*first, {"role": "assistant", "content": seen},
             {"role": "user", "content": [
                 *_references(references),
                 {"type": "text", "text": "The result is the first thing shown in this conversation, "
                                          f"the one you described.\n\n{wanted}"}]}]
    options = {"temperature": TEMPERATURE, "max_tokens": CHECK_TOKENS,
               "response_format": {"type": "json_schema", "json_schema": {"name": "check", "schema": schema()}}}
    body = ask(model, again, None, reasoning=False, held=held, options=options)
    if body["choices"][0].get("finish_reason") == "length":
        raise ValueError("the check ran out of room before it was finished")
    return {**read(refine_remote._content(body)[0]), "seen": seen}


def _once(task, write, prompt, media, references):
    """The model in ComfyUI: one turn, the pictures in the order the text names
    them, and the description as the reply's first field."""
    images = [part["image_url"]["url"] for part in media if part["type"] == "image_url"]
    times = [part["text"] for part in media if part["type"] == "text"]
    lines = [f"The first {len(images)} picture{'s are' if len(images) != 1 else ' is'} the result."
             + (f" They are frames of a clip at {', '.join(t[4:] for t in times)}." if times else "")]
    for at, reference in enumerate(references[:MOST_REFERENCES]):
        images.append(reference["url"])
        lines.append(f"Picture {len(images)} is REFERENCE {_letter(at)}: "
                     f"{reference.get('label') or 'a reference'}. It is not the result.")
    lines.append("")
    lines.append(_wanted(task, '"seen" (what the result shows, described first), "asked", "same" and "faults"'))
    return write(prompt, [{"role": "user", "text": "\n".join(lines), "images": images}])


def review(session, model, task, backend="remote", ask=None, write=None, root=None):
    """`check` as one of a conversation's exchanges: Stop reaches it, and what
    was asked and answered is in the conversation's log.

    `task["persona"]` is the id of the persona attached, whose opinion is
    asked for too and comes back as `opinion`. `task["faults"]` false leaves
    the check itself out (`{checked: False, skipped: True}`): the person has
    not switched checking on, and the persona judges alone.
    """
    held = refine_remote.Held()
    with stagehand._LOCK:
        state = stagehand._SESSIONS.setdefault(session, stagehand._Session())
        if state.held is not None:
            raise refine.RefineError("Stagehand is still working on this conversation.")
        state.held = held
    started = time.time()
    root = root or stagehand.log_root()
    local = backend != "remote"
    persona = stagehand_personas.find(task.get("persona"), root)
    faults = task.get("faults") is not False or persona is None
    try:
        shown = None
        if persona is not None and faults:
            # Read once for both. One that cannot be read is said by each.
            try:
                shown = _shown(task, ask, write if local else None, model, held, False if local else None)
            except Exception:  # noqa: BLE001
                shown = None
        found = {"checked": False, "skipped": True}
        if faults:
            found = check(task, ask=ask, write=write if local else None, model=model, held=held,
                          video=False if local else None, shown=shown)
        if persona is not None:
            found = {**found, "opinion": opinion(task, persona, ask=ask, write=write if local else None, model=model,
                                                 held=held, video=False if local else None, shown=shown)}
        if held.closed:
            raise stagehand.Stopped("Stopped.")
    finally:
        with stagehand._LOCK:
            state.held = None
    folder = os.path.join(root, session)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, "log.jsonl"), "a", encoding="utf-8") as log:
        log.write(json.dumps({"at": time.time(), "kind": "review", "seconds": time.time() - started,
                              "request": task.get("request"), "made_from": task.get("made_from"),
                              **({"persona": persona["id"]} if persona else {}),
                              "found": found}, ensure_ascii=False) + "\n")
    return found
