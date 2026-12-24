"""`/continuity/stagehand`: one exchange between Stagehand and its model, and
the Stop under it."""

import asyncio
import base64
import io
import json

from aiohttp import web
from server import PromptServer

from .. import (jobs, models as core_models, refine_local, stagehand, stagehand_memory, stagehand_personas, stagehand_review,
                stagehand_skills)
from ..families import refine
from ..guard import same_origin


def _picture(url):
    """A `data:` URL -> the tensor the model in ComfyUI is shown."""
    from PIL import Image

    return refine_local.to_tensor(Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))))


def _heard(session, client_id):
    """What the model writes, told to the tab that asked as it is written."""
    def send(data):
        PromptServer.instance.send_sync(stagehand.STREAM, data, client_id)

    return stagehand.Heard(session, send)


def _writer(body, temperature, heard=None):
    """`write(system, turns)` for the model in ComfyUI.

    The device is followed, and refused in the chat's words when it is gone.
    The seed is new every exchange.
    """
    device = str(body.get("device") or "").strip()
    if device and device not in core_models.device_options():
        raise refine.RefineError(f"the selected local LLM device '{device}' is no longer available")

    def write(system, turns):
        return refine_local.converse(
            body["model"], system, [(turn["role"], turn["text"], len(turn["images"])) for turn in turns],
            [_picture(url) for turn in turns for url in turn["images"]],
            temperature=temperature, seed=-1, max_tokens=stagehand.FENCED_TOKENS,
            **({"heard": heard.whole} if heard else {}), **({"device": device} if device else {}))

    return write


def _family(body):
    """The family on the person's screen, or None. An older page sends none."""
    family = body.get("family")
    return family if isinstance(family, str) and family else None


def _film(body):
    """The film's video family, sent beside an image family on the pre-stage,
    or None."""
    film = body.get("film")
    return film if isinstance(film, str) and film else None


def _persona(body):
    """The id of the persona attached, or None."""
    persona = body.get("persona")
    return persona if isinstance(persona, str) and persona else None


def _room(body):
    """What a turn from the Dataset bench adds, or nothing: the name of the room,
    and the model whose captions it shows."""
    if body.get("room") != "dataset":
        return {}
    shown = body.get("shown")
    return {"room": "dataset", "shown": shown if isinstance(shown, str) else None}


def _local(body):
    """One exchange on the model in ComfyUI. -> the reply, as a server gives one.

    At the chat's cold temperature. What it writes is told to the tab as it is
    written.
    """
    heard = _heard(body["session"], body.get("client_id"))
    write = _writer(body, stagehand.FENCED_TEMPERATURE, heard)
    return stagehand.turn(body["session"], body["model"], body["messages"], body["tools"], int(body["seen"]),
                          backend="local", write=write, heard=heard, family=_family(body), film=_film(body),
                          rewound=body.get("rewound") is True, persona=_persona(body), **_room(body))


def _job(body):
    """`_local` on the queue: it waits behind a render, a render waits behind
    it, the bar is the real one and Cancel reaches it. See `creator/jobs.py`."""
    try:
        return _local(body)
    except (refine.RefineError, ValueError) as problem:
        raise jobs.JobError(str(problem)) from problem


jobs.register("stagehand", _job)


def _review_job(body):
    """A check of something made, on the model in ComfyUI."""
    try:
        return stagehand_review.review(body["session"], body["model"], body["task"], backend="local",
                                       write=_writer(body, stagehand_review.TEMPERATURE))
    except (refine.RefineError, ValueError) as problem:
        raise jobs.JobError(str(problem)) from problem


jobs.register("stagehand_review", _review_job)


@PromptServer.instance.routes.post("/continuity/stagehand/review")
@same_origin
async def review(request):
    """`{session, backend, model, device, task, client_id}` -> an id, and what
    was found on the socket, as a turn's reply comes. See `stagehand_review`."""
    try:
        body = await request.json()
        session, model = str(body["session"]), str(body.get("model") or "")
        backend = "remote" if body.get("backend") == "remote" else "local"
        task = body["task"]
        if not isinstance(task, dict):
            raise TypeError
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    refused = "" if stagehand.SESSION.fullmatch(session) else "bad session id"
    refused = refused or stagehand.refusal(backend, model)
    if refused:
        return web.json_response({"error": refused}, status=400)
    if backend != "remote":
        try:
            prompt_id = await jobs.submit("stagehand_review", {**body, "session": session, "model": model},
                                          body.get("client_id"))
        except jobs.JobError as problem:
            return web.json_response({"error": str(problem)}, status=500)
        return web.json_response({"prompt_id": prompt_id})
    answer_id = jobs.answer_later(
        lambda: stagehand_review.review(session, model, task),
        body.get("client_id"), (refine.RefineError, ValueError))
    return web.json_response({"answer_id": answer_id})


@PromptServer.instance.routes.post("/continuity/stagehand")
@same_origin
async def take_turn(request):
    """`{session, backend, model, device, eject, messages, tools, seen, family, film, persona, rewound, room, shown, client_id}`
    -> an id, and the reply on the socket. `family` is the family on the
    person's screen, whose light card goes in front (`stagehand_skills`);
    `film` the film's video family, whose card goes in beside it on the
    pre-stage; `persona` the id of the persona attached
    (`stagehand_personas`). `room` is "dataset" from the Dataset bench, which
    has a prompt of its own, and `shown` the model whose captions it shows.

    As a chat turn is answered, and for its reasons (`jobs.py`). A server is off
    the queue: `{"answer_id": id}`, and the reply as `mmc_answer`, since a model
    building a set outlasts the frontend's fetch. A model in ComfyUI is GPU
    work and a job on ComfyUI's own queue: `{"prompt_id": id}`, and the same
    reply on `executed`.
    """
    try:
        body = await request.json()
        session, model = str(body["session"]), str(body.get("model") or "")
        backend = "remote" if body.get("backend") == "remote" else "local"
        messages, tools, seen = body["messages"], body["tools"], int(body["seen"])
        if not isinstance(messages, list) or not isinstance(tools, list):
            raise TypeError
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    refused = "" if stagehand.SESSION.fullmatch(session) else "bad session id"
    refused = refused or stagehand.refusal(backend, model)
    if refused:
        return web.json_response({"error": refused}, status=400)
    if backend != "remote":
        try:
            prompt_id = await jobs.submit("stagehand", {**body, "session": session, "model": model},
                                          body.get("client_id"))
        except jobs.JobError as problem:
            return web.json_response({"error": str(problem)}, status=500)
        return web.json_response({"prompt_id": prompt_id})
    heard = _heard(session, body.get("client_id"))
    answer_id = jobs.answer_later(
        lambda: stagehand.turn(session, model, messages, tools, seen, backend=backend,
                               eject=body.get("eject") is True, heard=heard, family=_family(body), film=_film(body),
                               rewound=body.get("rewound") is True, persona=_persona(body), **_room(body)),
        body.get("client_id"), (refine.RefineError, ValueError))
    return web.json_response({"answer_id": answer_id})


@PromptServer.instance.routes.post("/continuity/stagehand/stop")
@same_origin
async def stop(request):
    """`{session}` -> `{"stopped": whether an exchange was out}`.

    For a server: its connection is closed. A job in ComfyUI is cancelled by
    the browser the way ComfyUI's own Cancel cancels it, by its prompt id.
    """
    try:
        session = str((await request.json())["session"])
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    # Off the loop: dropping the model is a call to the server.
    stopped = await asyncio.get_running_loop().run_in_executor(None, stagehand.stop, session)
    return web.json_response({"stopped": stopped})


# ---- saved conversations ---------------------------------------------------------
#
# The browser saves a conversation after each message and lists them in the
# window's history. All file work runs off the event loop.

async def _off_loop(fn, *args, **kwargs):
    return await asyncio.get_running_loop().run_in_executor(None, lambda: fn(*args, **kwargs))


@PromptServer.instance.routes.post("/continuity/stagehand/keep")
@same_origin
async def keep_talk(request):
    """`{session, talk}` -> the saved conversation's summary."""
    try:
        body = await request.json()
        session, talk = str(body["session"]), body["talk"]
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    try:
        return web.json_response(await _off_loop(stagehand.keep, session, talk))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)


@PromptServer.instance.routes.get("/continuity/stagehand/skill")
async def model_skill(request):
    """`?family=&level=` -> `{"text"}`, or `{"error"}` with a sentence for the
    model. What `load_model_skill` answers with; read from disk each call."""
    try:
        text = await _off_loop(stagehand_skills.load, request.query.get("family", ""), request.query.get("level", ""))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=404)
    return web.json_response({"text": text})


@PromptServer.instance.routes.get("/continuity/stagehand/talks")
async def list_talks(request):
    """-> `{"talks": [summary, ...]}`, newest first."""
    return web.json_response({"talks": await _off_loop(stagehand.talks)})


@PromptServer.instance.routes.get("/continuity/stagehand/talk")
async def load_talk(request):
    """`?session=` -> the saved conversation."""
    try:
        talk = await _off_loop(stagehand.load, request.query.get("session", ""))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)
    if talk is None:
        return web.json_response({"error": "there is no such conversation"}, status=404)
    return web.json_response(talk)


@PromptServer.instance.routes.get("/continuity/stagehand/file")
async def talk_picture(request):
    """`?session=&name=` -> one of a saved conversation's pictures."""
    try:
        path = stagehand.picture(request.query.get("session", ""), request.query.get("name", ""))
    except ValueError:
        path = None
    if path is None:
        return web.json_response({"error": "no such picture"}, status=404)
    return web.FileResponse(path, headers={"Cache-Control": "private, max-age=86400"})


@PromptServer.instance.routes.post("/continuity/stagehand/mark")
@same_origin
async def mark_talk(request):
    """`{session, pinned?, title?}` -> the summary, changed."""
    try:
        body = await request.json()
        session = str(body["session"])
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    changes = {key: body[key] for key in ("pinned", "title") if key in body}
    try:
        return web.json_response(await _off_loop(stagehand.mark, session, **changes))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)


@PromptServer.instance.routes.post("/continuity/stagehand/forget")
@same_origin
async def forget_talk(request):
    """`{session}` -> `{"forgotten": whether it was there}`."""
    try:
        session = str((await request.json())["session"])
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    try:
        return web.json_response({"forgotten": await _off_loop(stagehand.forget, session)})
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)


# ---- memory ----------------------------------------------------------------------
#
# What Stagehand keeps about the person between conversations
# (`creator/stagehand_memory.py`). The model's three tools and the window's
# Memory panel both write through these. The file sits beside the log, so the
# root is read at each request.

def _memory_state():
    root = stagehand.log_root()
    data = stagehand_memory.load(root)
    families = stagehand_memory.known_families()
    return {"enabled": data["enabled"], "entries": data["entries"],
            "used": stagehand_memory.used(data["entries"], families), "cap": stagehand_memory.TOKENS_MAX,
            "families": [{"id": ident, "label": label} for ident, label in families.items()],
            "personas": [{"id": ident, "label": name} for ident, name in stagehand_personas.known(root).items()]}


@PromptServer.instance.routes.get("/continuity/stagehand/memory")
async def memory_list(request):
    """-> `{enabled, entries, used, cap, families, personas}`."""
    return web.json_response(await _off_loop(_memory_state))


async def _memory_write(request, keys, work, agent=False):
    """Read `keys` off the body, run `work(*values, root)` off the loop. With
    `agent`, the body's optional `agent: true` (the model asked, refused while
    memory is off) goes to `work` as a keyword."""
    try:
        body = await request.json()
        values = [body[key] for key in keys]
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    extra = {"agent": body.get("agent") is True} if agent else {}
    try:
        return web.json_response(await _off_loop(work, *values, stagehand.log_root(), **extra))
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)


@PromptServer.instance.routes.post("/continuity/stagehand/memory/add")
@same_origin
async def memory_add(request):
    """`{text, scope, session}` -> `{entry}`, or `{error}` with a sentence for the model."""
    return await _memory_write(request, ("text", "scope", "session"),
                               lambda text, scope, session, root: {"entry": stagehand_memory.add(text, scope, session, root)})


@PromptServer.instance.routes.post("/continuity/stagehand/memory/change")
@same_origin
async def memory_change(request):
    """`{id, text}` -> `{entry, was}`: the entry as it is now, and its text before."""
    def work(ident, text, root, agent=False):
        was = next((entry["text"] for entry in stagehand_memory.entries(root) if entry["id"] == ident), "")
        return {"entry": stagehand_memory.change(ident, text, root, agent=agent), "was": was}

    return await _memory_write(request, ("id", "text"), work, agent=True)


@PromptServer.instance.routes.post("/continuity/stagehand/memory/forget")
@same_origin
async def memory_forget(request):
    """`{id}` -> `{entry}`: the one taken out, for Undo."""
    def work(ident, root, agent=False):
        return {"entry": stagehand_memory.remove(ident, root, agent=agent)}

    return await _memory_write(request, ("id",), work, agent=True)


@PromptServer.instance.routes.post("/continuity/stagehand/memory/restore")
@same_origin
async def memory_restore(request):
    """`{entry}` -> `{entry}`: one `forget` took out, back with its own id."""
    return await _memory_write(request, ("entry",), lambda entry, root: {"entry": stagehand_memory.restore(entry, root)})


@PromptServer.instance.routes.post("/continuity/stagehand/memory/enabled")
@same_origin
async def memory_enabled(request):
    """`{on}` -> `{enabled}`."""
    return await _memory_write(request, ("on",), lambda on, root: {"enabled": stagehand_memory.set_enabled(on is True, root)})


# ---- personas --------------------------------------------------------------------
#
# Somebody Stagehand works as (`creator/stagehand_personas.py`). The Library
# tab's Personas page and the window's persona chip both write through these.
# The file sits beside the log, as memory's does.

@PromptServer.instance.routes.get("/continuity/stagehand/personas")
async def persona_list(request):
    """-> `{personas, attached}`."""
    return web.json_response(await _off_loop(lambda: stagehand_personas.state(stagehand.log_root())))


@PromptServer.instance.routes.post("/continuity/stagehand/personas/save")
@same_origin
async def persona_save(request):
    """`{persona, id?, agent?}` -> `{persona}`. Without `id` a new one; with
    it, only the fields given change. `agent`: Stagehand made it."""
    try:
        body = await request.json()
        persona, ident = body["persona"], body.get("id")
    except (json.JSONDecodeError, KeyError, TypeError):
        return web.json_response({"error": "expected a JSON body"}, status=400)
    origin = "stagehand" if body.get("agent") is True else "user"
    try:
        saved = await _off_loop(stagehand_personas.save, persona, stagehand.log_root(),
                                ident if isinstance(ident, str) and ident else None, origin)
    except ValueError as problem:
        return web.json_response({"error": str(problem)}, status=400)
    return web.json_response({"persona": saved})


@PromptServer.instance.routes.post("/continuity/stagehand/personas/remove")
@same_origin
async def persona_remove(request):
    """`{id}` -> `{removed, persona}`: one of the person's own is deleted, and
    its memory with it; an edited shipped one goes back to what ships and
    keeps its memory."""
    def work(ident, root):
        out = stagehand_personas.remove(ident, root)
        if out["removed"]:
            stagehand_memory.drop_scope(f"{stagehand_memory.PERSONA}{ident}", root)
        return out

    return await _memory_write(request, ("id",), work)


@PromptServer.instance.routes.post("/continuity/stagehand/personas/attach")
@same_origin
async def persona_attach(request):
    """`{id}` -> `{attached}`; "" attaches none."""
    return await _memory_write(request, ("id",), lambda ident, root: {"attached": stagehand_personas.attach(ident, root)})
