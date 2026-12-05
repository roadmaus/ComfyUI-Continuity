"""`/continuity/cast/describe`: the cast card's Refine.

What a member is asked about and how the answer is read are
`creator/castdescribe.py`'s, and pure. What is here is the joining: the
refiner's backend and model, the member's pictures opened off disk, and the
queue.

**The refine button's bargain, for the same reasons** (`refine_routes`). The
in-process model is a text encoder on the GPU a render wants, so asking it is
a job on ComfyUI's queue behind whatever is rendering, with Cancel; the remote
backend spends somebody else's GPU, waits for nothing, and answers on the
socket (`jobs.answer_later`) because a slow server outlasts the browser's
fetch. The frontend's `queue.run` waits for either the same way.

**Only the member travels.** The card sends the member as the blob holds them
and the filenames of the pictures behind them; nothing about the piece goes,
because how somebody looks is not a fact about the shot they are in.
"""

import types

from aiohttp import web

from server import PromptServer

from .. import castdescribe, jobs, media, refine_routes
from ..families import refine
from ..guard import same_origin


def _pictures(body, look):
    """The member's pictures, opened and in the backend's form, the first few.

    Through `refine_routes._picture`, so a picture here is oriented and a clip
    gives the still the picker shows, exactly as the refine button reads them.
    A file that will not open is passed over: it is a picture fewer, not a
    reason to refuse the press.
    """
    out = []
    for item in body.get("pictures") or []:
        if not isinstance(item, dict) or not item.get("filename"):
            continue
        asset = types.SimpleNamespace(filename=str(item["filename"]),
                                      kind=str(item.get("kind") or "image"), track=None)
        picture = refine_routes._picture(asset)
        if picture is not None:
            out.append(look(picture))
        if len(out) == castdescribe.MOST_PICTURES:
            break
    return out


def _run(body):
    """One press -> `{"looks": [...]}`."""
    member = body.get("member")
    if not isinstance(member, dict) or not str(member.get("handle") or "").strip():
        raise refine.RefineError("there is no cast member in the request")
    chat, look = refine_routes._backend(body)
    options = {"schema": castdescribe.SCHEMA} if body.get("backend") == "remote" else {}

    def ask(system, message, pictures):
        return chat(body.get("model") or "", system, message, pictures,
                    # Inventing a coat is ideation, but a dozen of them on one
                    # press is noise: the refiner's own dial, leaning warmer
                    # than a rewrite's only where nobody set one.
                    temperature=body.get("temperature", 0.5),
                    seed=body.get("seed", -1),
                    max_tokens=body.get("max_tokens") or castdescribe.REPLY_TOKENS,
                    prefill="", **options)

    return {"looks": castdescribe.describe(member, ask, _pictures(body, look))}


def _run_job(body):
    try:
        return _run(body)
    except (refine.RefineError, media.MediaError) as exc:
        raise jobs.JobError(str(exc)) from exc


jobs.register("cast_describe", _run_job)


@PromptServer.instance.routes.post("/continuity/cast/describe")
@same_origin
async def describe(request):
    """Start describing one member. `{"prompt_id"}` or `{"answer_id"}` at once;
    the looks follow on the socket. A missing model is said now, as a 400."""
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"error": "the request body was not JSON"}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"error": "the request body was not an object"}, status=400)
    remote = body.get("backend") == "remote"
    if not str(body.get("model") or "").strip():
        return web.json_response({"error":
            "No model chosen. Pick one of the server's models in the refiner's settings."
            if remote else
            "No text encoder chosen. Put a Qwen3-VL or Qwen3.5 text encoder in "
            "models/text_encoders and pick it in the refiner's settings."}, status=400)
    if remote:
        answer_id = jobs.answer_later(lambda: _run(body), body.get("client_id"),
                                      (refine.RefineError, media.MediaError))
        return web.json_response({"answer_id": answer_id})
    try:
        prompt_id = await jobs.submit("cast_describe", body, body.get("client_id"))
    except jobs.JobError as exc:
        return web.json_response({"error": str(exc)}, status=500)
    return web.json_response({"prompt_id": prompt_id})
