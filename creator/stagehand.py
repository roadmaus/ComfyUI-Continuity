"""Stagehand, server side: put the prompt in front, pass an exchange on, and
write it down.

The conversation and its tools live in the browser (`web/creator/stagehand.js`),
where the piece and the renderer are. What is left here is what a browser must
not do: hold the server's key, and keep a log. There is one prompt,
`prompts/stagehand/stagehand.txt`, and it goes in front of every exchange as it
is, wherever the person is talking from: the browser sends one list of tools
from everywhere, and says where the person is in the conversation itself.
After the prompt comes the persona Stagehand works as, when one is attached
(`stagehand_personas`, read each exchange, so an edit of one counts from the
next message), then the light card of the family on the person's screen, when
that family has one (`stagehand_skills`, read from disk each exchange), and
after that what is remembered about the person (`stagehand_memory`), taken
once when the conversation starts so the front holds still.

**Two ways of asking.** A server is asked with native tool calls: the
conversation goes as the browser holds it, with the tools as `tools`. A model
in ComfyUI has no tool calling, and neither has every server, so there is the
fenced form, the chat's own bargain: the tools are written into the system
text, the conversation is written as turns, and the reply is a line of plan and
one JSON object naming the calls, read back here into the message a server
would have sent. The browser cannot tell which way a reply was asked for.

**What is sent is not always what is held.** The browser sends the whole
conversation every time and the log keeps all of it. Of the pictures the tools
made only the newest few go to the model (`thinned`), a server that will not
take a picture in a tool's answer is sent them in a user turn instead
(`moved`), and a model in ComfyUI, which reserves memory for the whole prompt,
is not sent the calls of messages that are over (`turns`, folded).

No ComfyUI at module scope: `tests/test_stagehand.py` runs all of this with a
model that is a function.
"""

import base64
import hashlib
import json
import os
import re
import shutil
import threading
import time

from . import refine_remote, stagehand_clip, stagehand_memory, stagehand_personas, stagehand_skills
from .families import refine

SESSION = re.compile(r"[a-z0-9-]{4,64}")

# How many conversations the log keeps. A session is a folder of pictures.
# A conversation the person pinned is kept on top of these.
KEPT = 50

# How many of the pictures the tools made a request carries, and how many go
# at a time when there are more: in steps, so the front of the conversation
# changes rarely and a server's cache of it keeps holding. A first guess.
PICTURES_KEPT = 6
PICTURES_DROPPED = 3
EARLIER_PICTURE = "(an earlier picture, no longer shown; look_at shows it again)"
# How many of the clips from before the person's last message a request keeps.
# The ones shown since are all sent, so nothing leaves the middle of a message
# and the front of the conversation holds still for the server's cache.
CLIPS_KEPT = 2
# A check's report starts with `CHECKED` (written by `web/creator/stagehand.js`).
CHECKS_KEPT = 2
CHECKED = "Checked by a second viewer"
# What a persona thought of a result, where it looked at it alone, starts so.
JUDGED = "Looked at again by you as"
EARLIER_CHECK = "(it was checked; what was found is no longer shown)"

NO_VIDEO = "This server cannot play video; Stagehand's model is shown frames of a clip instead."
PROBE = "Which digits appear in this video, in order? Answer with the digits only."
# Whether a server's model sees video, by (server, model), once asked.
_SEES = {}

# The reply budget of a model in ComfyUI, which reserves memory for the prompt
# plus this and so cannot be left open: sized for a list of calls. Its
# temperature is the chat's cold default. Neither is measured yet.
FENCED_TOKENS = 4096
FENCED_TEMPERATURE = 0.3

NO_TOOLS = "This server does not call tools; Stagehand is asking in plain JSON instead."

_PROMPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts", "stagehand")
PROMPT = "stagehand.txt"
_PICTURE = re.compile(r"data:image/(png|jpeg|webp);base64,")
_EXTENSIONS = {"png": "png", "jpeg": "jpg", "webp": "webp"}
_read = {}


class Stopped(refine.RefineError):
    """The person pressed Stop under an exchange."""


# The socket event that carries what the model writes while it writes it.
STREAM = "mmc_stagehand_stream"
# How often it is sent at most. A tab redraws on each, so not on every token.
STREAM_EVERY = 0.1


class Heard:
    """What the model writes while it writes it, sent to the tab that asked.

    The person sees the work as it happens: the reasoning, the words, and the
    calls with their arguments as they arrive. A server says reasoning apart
    (`thinking`); a model in ComfyUI and some servers write it into the words
    between `<think>` and `</think>`, and it is taken out of them here, so the
    tab is told the two apart either way. A trace whose opening tag was in the
    prompt shows as words until its closing tag arrives, and moves then.

    Each event carries, for each of `thinking`, `words` and `calls` that
    changed, `[at, text]`: keep the first `at` characters and put `text` after
    them. That is the whole of what changed when one is only appended to, and
    still right when the words move into the reasoning, or start over because
    the exchange is asked again (`again`). At most one event every `every`
    seconds; `done` sends what is left.
    """

    KINDS = ("thinking", "words", "calls")

    def __init__(self, session, send, every=STREAM_EVERY, clock=time.monotonic):
        self.session, self.send, self.every, self.clock = session, send, every, clock
        self._lock = threading.Lock()
        self.reasoned = ""   # reasoning the server said apart
        self.raw = ""        # the words as written, a trace in them and all
        self.calls = ""
        self.told = dict.fromkeys(self.KINDS, "")
        self.last = None

    def __call__(self, kind, text):
        """A piece of `kind` (`thinking`, `words` or `calls`), appended."""
        with self._lock:
            if kind == "thinking":
                self.reasoned += text
            elif kind == "calls":
                self.calls += text
            else:
                self.raw += text
            self._tell()

    def whole(self, text):
        """Everything written so far, in place of what was: a model in ComfyUI
        is decoded whole each time."""
        with self._lock:
            self.raw = text
            self._tell()

    def again(self):
        """The exchange is asked again: what was written goes."""
        with self._lock:
            self.reasoned = self.raw = self.calls = ""
            self._tell(force=True)

    def done(self):
        with self._lock:
            self._tell(force=True)

    def parts(self):
        """-> `{thinking, words, calls}` as the person should read them now."""
        raw, thought = self.raw, ""
        if "</think>" in raw:
            thought, raw = raw.rsplit("</think>", 1)
            thought = thought.replace("<think>", "")
        elif "<think>" in raw:
            raw, thought = raw.split("<think>", 1)
        return {"thinking": (self.reasoned + thought).strip("\n"), "words": raw.lstrip(), "calls": self.calls}

    def _tell(self, force=False):
        now = self.clock()
        if not force and self.last is not None and now - self.last < self.every:
            return
        parts, changed = self.parts(), {}
        for kind in self.KINDS:
            was, now_ = self.told[kind], parts[kind]
            if was == now_:
                continue
            at = 0
            for a, b in zip(was, now_):
                if a != b:
                    break
                at += 1
            changed[kind] = [at, now_[at:]]
        if not changed:
            return
        self.last = now
        self.told = parts
        try:
            self.send({"session": self.session, **changed})
        except Exception:  # noqa: BLE001 — a tab gone away does not end the exchange
            pass


class _Session:
    def __init__(self):
        self.held = None     # the connection of the exchange that is out, if one is
        self.logged = 0      # how many of the browser's messages the log holds
        self.warm = ""       # the model a server still holds for this conversation
        self.fenced = False  # the server refused tools, and is asked in plain JSON
        self.moved = False   # the server refused a picture in a tool's answer
        self.tools = ""      # the names of the tools the log last wrote down
        self.system = ""     # the system text the log last wrote down
        self.frames_said = False  # the person was told a clip goes as frames
        self.memory = None   # the memory entries taken when the conversation started


_SESSIONS = {}
_LOCK = threading.Lock()


def system():
    """The system prompt, read once and held."""
    if "system" not in _read:
        with open(os.path.join(_PROMPTS, PROMPT), "r", encoding="utf-8") as handle:
            _read["system"] = handle.read().strip()
    return _read["system"]


def room_prompt(shown=None):
    """The front of a conversation on the Dataset bench: its own prompt in place
    of the node's, which speaks of screens and tools that are not there, and how
    the model whose captions are on screen wants them. Read from disk each time,
    as the caption writer reads the same cards (`dataset_look.prompt`)."""
    from . import dataset, dataset_look

    with open(os.path.join(_PROMPTS, "dataset.txt"), "r", encoding="utf-8") as handle:
        front = handle.read().strip()
    if shown not in dataset.MODELS:
        return front
    label = dataset.MODEL_TABLE[shown]["label"]
    return f"{front}\n\nThe bench shows the captions for {label}. What whoever writes those is told:\n\n{dataset_look.prompt(f'models/{shown}.md')}"


def prompt(family=None, memory=None, film=None, persona=None, room=None, shown=None):
    """The system text of one exchange: the prompt, then the persona Stagehand
    works as (`stagehand_personas.block`), then the card of the family the
    person is working with, read from disk now (`stagehand_skills`), then what
    is remembered about the person (`stagehand_memory`): the general entries,
    the family's own and the persona's own. A family with no card, no persona
    and no memory add nothing. `film` is the film's video family when the
    screen's is another (the pre-stage): its card goes in beside the still
    family's, for when a picture is to be animated. `persona` is one as
    `stagehand_personas.find` gives it. `room` is "dataset" on the Dataset
    bench, whose own prompt then leads (`room_prompt`); `shown` the model whose
    captions it shows."""
    front = room_prompt(shown) if room == "dataset" else system()
    card = stagehand_skills.card(family, film=film) if family or film else ""
    role = stagehand_personas.block(persona) if persona else ""
    kept = ""
    if memory:
        try:
            kept = stagehand_memory.block(memory, family, persona=persona)
        except Exception:  # the registry could not be read: say it without labels
            kept = stagehand_memory.block(memory, family, {}, persona=persona)
    return "\n\n".join(part for part in (front, role, card, kept) if part)


def fenced_prompt():
    """How the fenced form is asked for, read once and held."""
    if "fenced" not in _read:
        with open(os.path.join(_PROMPTS, "fenced.txt"), "r", encoding="utf-8") as handle:
            _read["fenced"] = handle.read().strip()
    return _read["fenced"]


def log_root():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), "continuity", "stagehand")


def refusal(backend, model):
    """Why this backend and model cannot be asked, in the chat's words, or ""."""
    if backend != "remote":
        if not str(model or "").strip():
            return ("No text encoder chosen. Put a Qwen3-VL or Qwen3.5 text encoder in "
                    "models/text_encoders and pick it in the refiner's settings.")
        return ""
    if not str(model or "").strip():
        return "No model chosen. Pick one of the server's models in the refiner's settings."
    return ""


def _readable(message, folder, stem):
    """A message as the log keeps it: its pictures as files beside it."""
    content = message.get("content")
    if not isinstance(content, list):
        return message
    parts = []
    for at, part in enumerate(content):
        url = (part.get("image_url") or {}).get("url", "")
        kind = _PICTURE.match(url)
        if kind:
            name = f"{stem}-{at}.{_EXTENSIONS[kind.group(1)]}"
            with open(os.path.join(folder, name), "wb") as handle:
                handle.write(base64.b64decode(url[kind.end():]))
            part = {"type": "image", "file": name}
        parts.append(part)
    return {**message, "content": parts}


def _sweep(root):
    """Keep the newest `KEPT` sessions' folders. One with an exchange out stays,
    and so does one the person pinned."""
    def touched(entry):
        times = []
        for name in ("log.jsonl", TALK):
            try:
                times.append(os.stat(os.path.join(entry.path, name)).st_mtime)
            except OSError:
                pass
        return max(times) if times else entry.stat().st_mtime

    with os.scandir(root) as entries:
        folders = sorted((entry for entry in entries if entry.is_dir() and SESSION.fullmatch(entry.name)),
                         key=touched, reverse=True)
    for entry in folders[KEPT:]:
        if _summary(entry.path, entry.name).get("pinned"):
            continue
        with _LOCK:
            if getattr(_SESSIONS.get(entry.name), "held", None) is not None:
                continue
            _SESSIONS.pop(entry.name, None)
        shutil.rmtree(entry.path, ignore_errors=True)


def turn(session, model, messages, tools, seen, backend="remote", eject=False, reasoning=None,
         root=None, ask=None, write=None, fenced=False, heard=None, family=None, film=None, rewound=False,
         persona=None, room=None, shown=None):
    """One exchange -> the reply, as a chat-completions server gives one.

    `ask(model, conversation, tools, reasoning=, held=)` is a server asked with
    tool calls, and `write(system, turns)` a model that can only write: the one
    in ComfyUI, handed in by the route, which is where torch is. With neither
    given the refiner's server is asked. `fenced` asks a server the way a model
    in ComfyUI is asked, for the bench.

    `messages` is the conversation as the browser holds it; the system prompt
    is put in front of it here, every time and nowhere else. `messages[seen:]`
    are new to the log, unless the log knows better: after an exchange that
    failed or was stopped the browser has not heard what was written.

    `eject` asks the server to drop the model when the message is over: on the
    reply that calls no tool, and on any failure. Between the exchanges of one
    message it stays loaded, and `stop` drops it if the message ends there.

    `heard` is a `Heard`, told what a server writes while it writes it. A
    model in ComfyUI is heard through `write`, which the route builds with it.

    `family` is the family on the person's screen; its light card goes after
    the system prompt (`prompt`). `film` is the film's video family, sent when
    it differs from the screen's (the pre-stage); its card goes in too.

    `persona` is the id of the persona attached, or None; it is read now, so
    one edited since the last message is the one that answers.

    `room` is "dataset" for a conversation on the Dataset bench, and `shown` the
    model whose captions are on screen there; both change only what is in front.

    `rewound` says the person edited or retried an earlier message, so the
    browser cut the conversation back to `seen` messages before adding the new
    one. The log is told where, and counts from there again: otherwise it would
    wait for the conversation to grow past where it was before the cut.
    """
    if not SESSION.fullmatch(session):
        raise ValueError("bad session id")
    refused = refusal(backend, model)
    if refused:
        raise refine.RefineError(refused)
    held = refine_remote.Held()
    with _LOCK:
        state = _SESSIONS.setdefault(session, _Session())
        if state.held is not None:
            raise refine.RefineError("Stagehand is still working on this conversation.")
        state.held = held
    over = True
    try:
        if backend != "remote" and write is None:
            raise refine.RefineError("a model in ComfyUI is asked on ComfyUI's queue")
        body = _exchange(state, session, model, messages, tools, seen, backend, reasoning,
                         root or log_root(), ask or refine_remote.converse, held, write, fenced, heard, family, film,
                         rewound, persona, room, shown)
        over = not body["choices"][0]["message"].get("tool_calls")
        return body
    finally:
        if heard is not None:
            heard.done()
        with _LOCK:
            state.held = None
            state.warm = model if eject and not over else ""
        if eject and over:
            refine_remote.unload(model)


def _exchange(state, session, model, messages, tools, seen, backend, reasoning, root, ask, held, write, fenced, heard, family=None, film=None,
              rewound=False, persona=None, room=None, captions=None):
    folder = os.path.join(root, session)
    new = not os.path.isdir(folder)
    os.makedirs(folder, exist_ok=True)
    if new:
        _sweep(root)
    with open(os.path.join(folder, "log.jsonl"), "a", encoding="utf-8") as log:
        def write_log(kind, **entry):
            log.write(json.dumps({"at": time.time(), "kind": kind, **entry}, ensure_ascii=False) + "\n")
            log.flush()

        if rewound:
            write_log("rewound", to=int(seen))
            state.logged = min(state.logged, int(seen))
        start = max(int(seen), state.logged)
        if state.memory is None:
            # Taken once, so the front of the conversation holds still; what
            # is saved meanwhile counts from the next conversation.
            try:
                state.memory = stagehand_memory.snapshot(root)
            except OSError:
                state.memory = []
        front = prompt(family, state.memory, film, stagehand_personas.find(persona, root), room, captions)
        # Again when the tools changed (the render chip takes one out), or the
        # system text did (another family's card, a card edited on disk, or
        # another persona).
        names = ",".join(str((tool.get("function") or {}).get("name", "")) for tool in tools if isinstance(tool, dict))
        if not start or state.tools != names or state.system != front:
            write_log("tools", backend=backend, model=model, system=front, tools=tools)
        state.tools, state.system = names, front
        for at in range(start, len(messages)):
            write_log("message", message=_readable(messages[at], folder, str(at)))
        state.logged = len(messages)
        started = time.time()
        sent = thinned(messages)
        local = backend != "remote"
        note = ""

        listening = {"heard": heard} if heard is not None else {}

        def written(system_text, turns_):
            """A server asked to write, where it is not a model in ComfyUI that is."""
            if heard is not None:
                heard.again()
            if write is not None:
                return write(system_text, turns_)
            return refine_remote._content(ask(model, as_messages(system_text, turns_), None,
                                              reasoning=reasoning, held=held, **listening))[0]

        try:
            body = None
            if any(_parts(message, "clip") for message in sent):
                video = not local and sees_video(ask, model, held)
                sent = shown(sent, video)
                if not video and not local and not state.frames_said:
                    state.frames_said, note = True, NO_VIDEO
            if not (local or fenced or state.fenced):
                try:
                    body = _native(state, ask, model, sent, tools, reasoning, held, heard, front)
                except refine_remote.ServerError as exc:
                    if not _refuses_tools(exc):
                        raise
                    # Said once, and remembered for the conversation.
                    state.fenced, note = True, " ".join(filter(None, [note, NO_TOOLS]))
            if body is None:
                body = _fenced(written, sent, tools, local, front)
        except Exception as exc:
            if held.closed:
                write_log("stopped", seconds=time.time() - started)
                raise Stopped("Stopped.") from None
            write_log("error", error=str(exc), seconds=time.time() - started)
            raise
        choice = body["choices"][0]
        write_log("reply", asked="fenced" if "raw" in body else "tools", reply=choice, usage=body.get("usage"),
                  timings=body.get("timings"), seconds=time.time() - started,
                  **({"raw": body["raw"]} if "raw" in body else {}),
                  **({"pictures": "in a user turn"} if state.moved else {}))
        if held.closed:
            raise Stopped("Stopped.")
        if choice.get("finish_reason") == "length":
            # In the log, and not in the conversation: half a call is no call.
            raise refine.RefineError(
                f"The reply of '{model}' was cut off: it ran into the server's own limit "
                f"on the length of a reply.")
        if note:
            body = {**body, "note": note}
        # The browser puts the reply after what it sent.
        state.logged = len(messages) + 1
    return body


# ---- asking with tool calls ---------------------------------------------------------


def _refuses_tools(exc):
    """Whether a server's refusal is of tool calling itself: a runtime or a
    model without it says so by name."""
    return exc.code in (400, 404, 422, 501) and "tool" in str(exc.detail).lower() and "image" not in str(exc.detail).lower()


def _native(state, ask, model, sent, tools, reasoning, held, heard=None, front=None):
    """The conversation as it is, with the tools as `tools`.

    A server that will not take a picture in a tool's answer refuses the whole
    request. It is asked once more with each picture moved into a user message
    straight after the answers, and the session remembers to send them so.
    """
    # A video in a tool's answer is moved from the start; a picture only once a
    # server has refused one there.
    front = front or system()
    conversation = [{"role": "system", "content": front},
                    *(moved(sent) if state.moved else moved(sent, only=("video_url",)))]
    listening = {"heard": heard} if heard is not None else {}
    try:
        return ask(model, conversation, tools, reasoning=reasoning, held=held, **listening)
    except refine_remote.ServerError as exc:
        pictured = any(message.get("role") == "tool" and isinstance(message.get("content"), list) for message in sent)
        if state.moved or not pictured or exc.code not in (400, 415, 422) or _refuses_tools(exc):
            raise
        first = exc
    if heard is not None:
        heard.again()
    try:
        body = ask(model, [{"role": "system", "content": front}, *moved(sent)], tools,
                   reasoning=reasoning, held=held, **listening)
    except refine_remote.ServerError:
        # Not the pictures, then: the server's first words are the ones to hear.
        raise first from None
    state.moved = True
    return body


def _parts(message, kind):
    content = message.get("content")
    return [part for part in content if part.get("type") == kind] if isinstance(content, list) else []


def _pictures(message):
    return _parts(message, "image_url")


def _words(message):
    content = message.get("content")
    if isinstance(content, list):
        return "\n".join(part.get("text", "") for part in content if part.get("type") == "text")
    return content or ""


def thinned(messages):
    """The conversation with only the newest pictures the tools made.

    An older one is a line of text in what is sent. A person's pictures are the
    brief and are never taken out.
    """
    messages = _fewer_checks(_fewer_clips(messages))
    made = [at for at, message in enumerate(messages) if message.get("role") == "tool" for _ in _pictures(message)]
    over = len(made) - PICTURES_KEPT
    if over <= 0:
        return messages
    drop = min(len(made), -(-over // PICTURES_DROPPED) * PICTURES_DROPPED)
    out, left = [], drop
    for message in messages:
        if left and message.get("role") == "tool" and _pictures(message):
            parts = []
            for part in message["content"]:
                if part.get("type") == "image_url" and left:
                    left -= 1
                    part = {"type": "text", "text": EARLIER_PICTURE}
                parts.append(part)
            message = {**message, "content": parts}
        out.append(message)
    return out


def _fewer_checks(messages):
    """The conversation with what the older checks found cut to a line.

    A check's report ends in what the person chose to have done about it, which
    stops being an instruction once it has been followed. What a persona
    thought of a result (`JUDGED`) is a report of the same kind.
    """
    def marked(text):
        places = [text.find(mark) for mark in (CHECKED, JUDGED)]
        return min((place for place in places if place >= 0), default=-1)

    def cut(text):
        return text[:marked(text)] + EARLIER_CHECK if marked(text) >= 0 else text

    def texts(message):
        content = message.get("content")
        if isinstance(content, str):
            return [content]
        return [part.get("text", "") for part in content or [] if part.get("type") == "text"]

    checked = [at for at, message in enumerate(messages)
               if message.get("role") == "tool" and any(marked(text) >= 0 for text in texts(message))]
    older = set(checked[:-CHECKS_KEPT])
    if not older:
        return messages
    out = []
    for at, message in enumerate(messages):
        if at in older:
            content = message["content"]
            content = cut(content) if isinstance(content, str) else [
                {**part, "text": cut(part["text"])} if part.get("type") == "text" else part for part in content]
            message = {**message, "content": content}
        out.append(message)
    return out


def _fewer_clips(messages):
    """The conversation with the older clips said in words.

    The person's count as much as the tools': a clip is the dearest thing in a
    request. What it was is named, so the model can look again.
    """
    current = max((at for at, message in enumerate(messages) if message.get("role") == "user"), default=0)
    older = sum(len(_parts(message, "clip")) for message in messages[:current + 1])
    drop = older - CLIPS_KEPT
    if drop <= 0:
        return messages
    out = []
    for message in messages:
        if drop and _parts(message, "clip"):
            parts = []
            for part in message["content"]:
                if part.get("type") == "clip" and drop:
                    drop -= 1
                    name = (part.get("clip") or {}).get("name") or "a clip"
                    part = {"type": "text",
                            "text": f"({name}, a clip watched earlier, no longer shown; look_at shows it again)"}
                parts.append(part)
            message = {**message, "content": parts}
        out.append(message)
    return out


def _clip_parts(clip, video):
    """One `clip` part as the model is sent it: the video, or frames of it."""
    name = clip.get("name") or "a clip"
    try:
        url, seconds = stagehand_clip.encoded(clip.get("file"), clip.get("start"), clip.get("end"))
        if video:
            return [{"type": "text", "text": f"{name}, {seconds:g} s, as video without sound:"},
                    *stagehand_clip.parts(url, True)]
        return [{"type": "text", "text": f"{name}, {seconds:g} s, as frames:"}, *stagehand_clip.parts(url, False)]
    except Exception as exc:  # noqa: BLE001 — a file gone is said, not an exchange lost
        return [{"type": "text", "text": f"({name} could not be read: {exc})"}]


def shown(messages, video):
    """Every `clip` part made into what is sent: `video`, or frames."""
    out = []
    for message in messages:
        if _parts(message, "clip"):
            parts = []
            for part in message["content"]:
                parts.extend(_clip_parts(part.get("clip") or {}, video) if part.get("type") == "clip" else [part])
            message = {**message, "content": parts}
        out.append(message)
    return out


def sees_video(ask, model, held=None):
    """Whether this server's model really watches a video, asked once."""
    key = (refine_remote._read().get("url", ""), model)
    if key not in _SEES:
        try:
            body = ask(model, [{"role": "user", "content": [
                {"type": "video_url", "video_url": {"url": stagehand_clip.probe_url()}},
                {"type": "text", "text": PROBE}]}], None, reasoning=False, held=held)
            _SEES[key] = stagehand_clip.saw(refine.THINK_RE.sub("", refine_remote._content(body)[0]))
        except refine_remote.ServerError as exc:
            if not 400 <= exc.code < 500 and exc.code != 501:
                raise
            _SEES[key] = False
    return _SEES[key]


def moved(messages, only=("image_url", "video_url")):
    """What a tool's answer shows, in a user message straight after the answers
    of that reply instead. An answer is moved when it holds one of `only`."""
    out, waiting = [], []

    def flush():
        if waiting:
            what = "clips and pictures" if any(p["type"] == "video_url" for p in waiting) else "pictures"
            out.append({"role": "user", "content": [
                {"type": "text", "text": f"The {what} the tools answered with, in order:"}, *waiting]})
            waiting.clear()

    for message in messages:
        if message.get("role") != "tool":
            flush()
            out.append(message)
            continue
        if any(_parts(message, kind) for kind in only):
            # The first words stay as the answer; the labels after them go with
            # what they name.
            parts = message["content"]
            led = parts[0].get("type") == "text"
            said = parts[0].get("text", "") if led else ""
            waiting.extend(parts[1:] if led else parts)
            follows = "(shown below)" if _parts(message, "video_url") else "(a picture follows)"
            message = {**message, "content": "\n".join(filter(None, [said, follows]))}
        out.append(message)
    flush()
    return out


# ---- asking in plain JSON -----------------------------------------------------------


class Unreadable(ValueError):
    """A fenced reply that names neither calls nor words, with why."""


def fenced_system(tools, front=None):
    """The system text of the fenced form: the prompt, how to reply, and each
    tool's name and docstring as `stagehand.js` writes them. One source for
    both ways of asking."""
    described = "\n\n".join(f"## {tool['function']['name']}\n{tool['function'].get('description', '').strip()}"
                            for tool in tools)
    return f"{front or system()}\n\n{fenced_prompt()}\n\n{described}"


def _as_fence(message):
    """One of the model's own replies, as it would have written it."""
    calls = message.get("tool_calls") or []
    words = _words(message).strip()
    if not calls:
        return "```json\n" + json.dumps({"say": words}, ensure_ascii=False) + "\n```"

    def given(call):
        try:
            return json.loads(call["function"].get("arguments") or "{}")
        except ValueError:
            return {}

    wrote = {"calls": [{"tool": call["function"]["name"], "args": given(call)} for call in calls]}
    return "\n".join(filter(None, [words, "```json\n" + json.dumps(wrote, ensure_ascii=False) + "\n```"]))


def turns(messages, fold=False):
    """The conversation as turns of text: `[{"role", "text", "images"}]`.

    The person's messages, the model's own replies as it would have written
    them, and each tool's answer as a turn of its own with its picture.
    `images` are `data:` URLs, in the order the turn shows them.

    Folded, every message before the current one keeps the person's words and
    the model's closing words and loses the calls between. Nothing the model
    needs goes with them: each message carries the scene as it stands.
    """
    current = max((at for at, message in enumerate(messages) if message.get("role") == "user"), default=0)
    names, out = {}, []
    for at, message in enumerate(messages):
        role = message.get("role")
        images = [part["image_url"]["url"] for part in _pictures(message)]
        videos = [part["video_url"]["url"] for part in _parts(message, "video_url")]
        videos = {"videos": videos} if videos else {}
        if role == "user":
            out.append({"role": "user", "text": _words(message), "images": images, **videos})
        elif role == "assistant":
            for call in message.get("tool_calls") or []:
                names[call.get("id")] = call["function"]["name"]
            if fold and at < current and message.get("tool_calls"):
                continue
            out.append({"role": "assistant", "text": _as_fence(message), "images": []})
        elif role == "tool":
            if fold and at < current:
                continue
            name = names.get(message.get("tool_call_id"), "a tool")
            out.append({"role": "user", "text": f"{name} answered:\n{_words(message)}".rstrip(), "images": images,
                        **videos})
    return out


def as_messages(system_text, turns_):
    """Turns -> what a chat-completions server takes, with no tools in it."""
    out = [{"role": "system", "content": system_text}]
    for turn_ in turns_:
        content = turn_["text"]
        if turn_["images"] or turn_.get("videos"):
            content = [*({"type": "image_url", "image_url": {"url": url}} for url in turn_["images"]),
                       *({"type": "video_url", "video_url": {"url": url}} for url in turn_.get("videos", ())),
                       {"type": "text", "text": turn_["text"]}]
        out.append({"role": turn_["role"], "content": content})
    return out


def _closed(text):
    """An object the model forgot to close, or wrote real line breaks into the
    words of -> the object, or None. Only the missing brackets are put back,
    outside strings, in the order they are owed."""
    start = text.find("{")
    if start < 0:
        return None
    text = re.sub(r"\s*```\s*$", "", text[start:])
    stack, quoted, escaped = [], False, False
    for char in text:
        if quoted:
            escaped = char == "\\" and not escaped
            if char == '"' and not escaped:
                quoted = False
            continue
        if char == '"':
            quoted = True
        elif char in "{[":
            stack.append("}" if char == "{" else "]")
        elif char in "}]":
            if not stack or stack.pop() != char:
                return None
    if quoted:
        return None
    try:
        data = json.loads(text + "".join(reversed(stack)), strict=False)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def read(reply, at=0):
    """A fenced reply -> the message a server would have sent, calls as `tool_calls`.

    Read tolerantly, as the chat reads one: the object is found past a trace,
    a fence and a sentence in front of it, and one left open is closed. A reply
    with no object at all is the model's words. What a call names and is given
    is not judged here: a tool that does not exist or a wrong argument goes to
    the tool, which answers with why, exactly as for a native call. `at` makes
    the calls' ids the conversation's own.
    """
    text = refine.THINK_RE.sub("", reply or "").strip()
    if "{" not in text:
        if not text:
            raise Unreadable("your reply was empty.")
        return {"role": "assistant", "content": text}
    try:
        wrote = refine.json_object(text)
    except refine.RefineError:
        wrote = _closed(text)
    if wrote is None:
        raise Unreadable("the JSON in your reply could not be read.")
    calls = wrote.get("calls")
    if isinstance(calls, list) and calls:
        if not all(isinstance(call, dict) for call in calls):
            raise Unreadable('each entry of "calls" has to be an object with "tool" and "args".')
        plan = text[:text.find("{")].split("```")[0].strip()
        return {"role": "assistant", "content": plan, "tool_calls": [
            {"id": f"f{at}-{k}", "type": "function", "function": {
                "name": str(call.get("tool") or call.get("name") or ""),
                "arguments": json.dumps(call.get("args") if call.get("args") is not None else call.get("arguments", {}),
                                        ensure_ascii=False)}}
            for k, call in enumerate(calls)]}
    if isinstance(wrote.get("say"), str) and wrote["say"].strip():
        return {"role": "assistant", "content": wrote["say"].strip()}
    raise Unreadable('the object has to hold "calls", a list with at least one call, or "say", your words.')


def _fenced(written, messages, tools, fold, front=None):
    """One exchange in the fenced form. A reply that cannot be read is asked
    for once more with the reason; a second ends the message."""
    system_text, asked = fenced_system(tools, front), turns(messages, fold=fold)
    raw = [written(system_text, asked)]
    try:
        message = read(raw[0], len(messages))
    except Unreadable as why:
        again = [*asked, {"role": "assistant", "text": refine.THINK_RE.sub("", raw[0] or "").strip(), "images": []},
                 {"role": "user", "images": [], "text": (
                     f"That cannot be used: {why} Answer again, the same way: one line of what you are "
                     "about to do, then the object in a ``` fence.")}]
        raw.append(written(system_text, again))
        try:
            message = read(raw[1], len(messages))
        except Unreadable as second:
            raise refine.RefineError(
                f"The model's reply could not be read as calls, twice: {second}") from None
    return {"choices": [{"message": message, "finish_reason": "stop"}], "raw": raw}


def stop(session):
    """End what a session has out. -> whether an exchange was.

    An exchange that is out has its connection closed, and `turn` ends as
    `Stopped`. Between two exchanges there is nothing to close, and the model
    the message left on the server is dropped if the settings asked for that.
    """
    with _LOCK:
        state = _SESSIONS.get(session)
        held = state.held if state else None
        warm = state.warm if state else ""
        if state and held is None:
            state.warm = ""
    if held is not None:
        held.close()
        return True
    if warm:
        refine_remote.unload(warm)
    return False


# ---- saved conversations -------------------------------------------------------
#
# The browser holds a conversation; this keeps it so it can be opened again
# after a reload. It is saved as `talk.json` in the session's own log folder.
# Every `data:` picture in it is written once as a file named by its content
# (`pic-<sha1>.png`) and replaced by `{"$file": name}`, so saving after each
# message rewrites the JSON and not the pictures. Loading turns them back:
# into URLs for the transcript, and into `data:` URLs for the model's messages,
# which have to be sent whole.

TALK = "talk.json"
_FILE = re.compile(r"pic-[0-9a-f]{20}\.(png|jpg|webp)")
SUMMARY = ("session", "title", "piece", "updated", "pinned", "cover")


def _filed(value, folder):
    """`value` (any JSON) with each `data:` picture written to a file."""
    if isinstance(value, str):
        kind = _PICTURE.match(value)
        if not kind:
            return value
        raw = base64.b64decode(value[kind.end():])
        name = f"pic-{hashlib.sha1(raw).hexdigest()[:20]}.{_EXTENSIONS[kind.group(1)]}"
        path = os.path.join(folder, name)
        if not os.path.exists(path):
            with open(path + ".part", "wb") as handle:
                handle.write(raw)
            os.replace(path + ".part", path)
        return {"$file": name}
    if isinstance(value, list):
        return [_filed(item, folder) for item in value]
    if isinstance(value, dict):
        return {key: _filed(item, folder) for key, item in value.items()}
    return value


_MIME = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}


def _unfiled(value, folder, session, inline):
    """The other way: a `{"$file"}` -> a `data:` URL (`inline`) or a URL."""
    if isinstance(value, dict):
        if set(value) == {"$file"} and _FILE.fullmatch(str(value["$file"])):
            name = value["$file"]
            if not inline:
                return f"/continuity/stagehand/file?session={session}&name={name}"
            try:
                with open(os.path.join(folder, name), "rb") as handle:
                    raw = handle.read()
            except OSError:
                return ""
            return f"data:{_MIME[name.rsplit('.', 1)[1]]};base64,{base64.b64encode(raw).decode('ascii')}"
        return {key: _unfiled(item, folder, session, inline) for key, item in value.items()}
    if isinstance(value, list):
        return [_unfiled(item, folder, session, inline) for item in value]
    return value


def _write_json(path, value):
    with open(path + ".part", "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False)
    os.replace(path + ".part", path)


def _read_talk(folder):
    try:
        with open(os.path.join(folder, TALK), "r", encoding="utf-8") as handle:
            saved = json.load(handle)
    except (OSError, ValueError):
        return None
    return saved if isinstance(saved, dict) else None


def _summary(folder, session):
    saved = _read_talk(folder)
    if saved is None:
        return {}
    made = saved.get("made") if isinstance(saved.get("made"), list) else []
    cover = next((item.get("file") for item in reversed(made) if isinstance(item, dict) and item.get("file")), "")
    return {"session": session, "title": str(saved.get("title") or ""),
            "piece": str(saved.get("piece") or ""), "updated": saved.get("updated") or 0,
            "pinned": saved.get("pinned") is True, "cover": cover}


def _folder(session, root):
    if not SESSION.fullmatch(str(session)):
        raise ValueError("bad session id")
    return os.path.join(root or log_root(), session)


def keep(session, talk, root=None):
    """Save a conversation as the browser holds it. -> its summary."""
    folder = _folder(session, root)
    if not isinstance(talk, dict) or not isinstance(talk.get("items"), list) or not isinstance(talk.get("messages"), list):
        raise ValueError("a conversation has items and messages")
    new = not os.path.isdir(folder)
    os.makedirs(folder, exist_ok=True)
    if new:
        _sweep(os.path.dirname(folder))
    old = _read_talk(folder) or {}
    saved = {
        "v": 1, "session": session,
        "title": str(talk.get("title") or old.get("title") or "")[:120],
        "piece": str(talk.get("piece") or "")[:200],
        "pinned": talk.get("pinned", old.get("pinned")) is True,
        "updated": time.time(),
        "items": _filed(talk["items"], folder),
        "messages": _filed(talk["messages"], folder),
        "made": talk.get("made") if isinstance(talk.get("made"), list) else [],
        "set": talk.get("set"),
        # The groups of tools the person refused in it, by name; the browser
        # says which groups there are, so only the shape is checked here.
        "permissions": {str(group)[:40]: False for group, on in (talk.get("permissions") or {}).items() if on is False}
        if isinstance(talk.get("permissions"), dict) else {},
        "extra": talk.get("extra") if isinstance(talk.get("extra"), dict) else {},
    }
    _write_json(os.path.join(folder, TALK), saved)
    return _summary(folder, session)


def talks(root=None):
    """Every saved conversation, newest first. -> a list of summaries."""
    root = root or log_root()
    if not os.path.isdir(root):
        return []
    with os.scandir(root) as entries:
        found = [_summary(entry.path, entry.name) for entry in entries if entry.is_dir() and SESSION.fullmatch(entry.name)]
    return sorted((item for item in found if item), key=lambda item: item["updated"], reverse=True)


def load(session, root=None):
    """One saved conversation, its pictures as URLs in the transcript and
    inline in the messages. -> the conversation, or None."""
    folder = _folder(session, root)
    saved = _read_talk(folder)
    if saved is None:
        return None
    return {**saved, "items": _unfiled(saved.get("items", []), folder, session, False),
            "messages": _unfiled(saved.get("messages", []), folder, session, True)}


def mark(session, root=None, **changes):
    """Pin or rename a saved conversation. -> its summary."""
    folder = _folder(session, root)
    saved = _read_talk(folder)
    if saved is None:
        raise ValueError("there is no such conversation")
    if "pinned" in changes:
        saved["pinned"] = changes["pinned"] is True
    if "title" in changes:
        saved["title"] = str(changes["title"] or "")[:120]
    _write_json(os.path.join(folder, TALK), saved)
    return _summary(folder, session)


def forget(session, root=None):
    """Delete a saved conversation and its log. -> whether it was there."""
    folder = _folder(session, root)
    with _LOCK:
        if getattr(_SESSIONS.get(session), "held", None) is not None:
            raise ValueError("Stagehand is still working on this conversation.")
        _SESSIONS.pop(session, None)
    if not os.path.isdir(folder):
        return False
    shutil.rmtree(folder, ignore_errors=True)
    return True


def picture(session, name, root=None):
    """The path of one of a conversation's picture files, or None."""
    if not _FILE.fullmatch(str(name)):
        return None
    path = os.path.join(_folder(session, root), name)
    return path if os.path.isfile(path) else None
