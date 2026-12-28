"""`/continuity/render`: a render asked for by a script, with no node on a canvas.

The front door for anything that is not a browser — a shell, a CI job, a coding
agent told "make a clip of a cat on the lab". Before it, such a caller had to
write the Creator's `creator_data` blob by hand, guess filenames for every weight
slot, list all thirteen sampler widgets in ComfyUI's API format and throw the
turbo switch itself; each one reinvented that, differently. `skills/continuity-render/render.py`
is the client (shipped, unlike `tools/`, and inside the Claude Code skill so an agent never has to look for it), and `docs/headless.md` says how to use it.

**Nothing here is a second builder.** The chat room already turns "this prompt,
these pictures, this family" into a validated one-node prompt, over this
machine's remembered weight picks, with the compiler's dry run in front of the
queue — `routes/chat._build`. A request here becomes the same action, ledger
and rail the room sends, over a bare piece of the family asked for, and goes
through that function. What it adds is the one thing the room reads off a
canvas node: the turbo switch (`creator/headless.py`).

`GET` answers what this machine can make: every family, whether its files are
all here, what it would render with, and what `fast` would throw on it. `POST`
queues one render and answers its prompt id; the result lands in output/ like
any render and is reported in `/history/<prompt_id>` under the save node's
`mmc_video` or `mmc_image`.

Request (POST, JSON):

    {"family": "h3", "prompt": "a cat stretches on a windowsill",
     "still": false,                 # a picture rather than a clip (image families)
     "pictures": [{"filename": "cat.png", "as": "start"}],   # input/ names
     "seconds": 6, "aspect": "16:9", "short_edge": 768, "seed": 7,
     "fast": true, "turbo_lora": null, "merged": false, "quality": null,
     "models": {"clip": "..."},      # a slot's file, over this machine's picks
     "devices": {"clip": "cuda:1"},  # where a slot loads, over this machine's pins
     "accel": {"attention": "kitchen"},  # how the card runs it, over this machine's row
     "sampling": {"steps": 8, "cfg": 1},  # a still's sampler row, over the family's and the switch's
     "guide_strength": 0.8,          # how hard a guide pulls (a still's, below)
     "loras": [{"name": "style.safetensors", "strength": 0.8}],  # on the stack, under any turbo LoRA
     "output_prefix": "my-game/hero"}  # where a still lands under output/, over this machine's folder

A picture is cited in the prompt as `@pic-1` (`@clip-1`, `@snd-1` for video and
sound), numbered in the order sent; one that is not cited rides anyway. `as` is
`start`, `end`, `ref` or a reference scope (`style`, `person`, ...); left out,
the first picture opens the shot — the room's rule, `chat.video_piece`.

`loras` are the caller's own, by their name under models/loras, patched as the
node's stack would patch them; the turbo switch adds its distill beside them.
On H3 an entry may say `"modes": ["ref2va"]` to claim one checkpoint, as the
node's LoRA manager does; without it the LoRA rides every pass.

`as: "guide"` is a still's tracing for a family that loads a ControlNet branch
to read one (Qwen Image 2.1): it is not a picture the prompt cites — it takes no
`@pic-N` — and goes onto the blob the way the pre-stage's Guide tool puts it
there, with `guide_strength` as the stop pressed beside it.

`sampling` is a still's own row (steps, cfg, sampler_name, scheduler: what the
family's manifest declares). It is laid over the turbo switch's row as well,
because a number the caller wrote out is the caller's.

`GET` says of each still family what the node was last queued with, as `setup`:
the same keys a `POST` takes, read off the setups the node remembers. A caller
that wants "what I have set up in ComfyUI" sends them back with its prompt.
`GET ?options=1` adds what there is to choose from, for a page of settings.

A clip samples on the machine's half of the row (`settings.accel`: attention,
low VRAM, fast math), the one the node last set, because the node is where a
browser render reads it and there is no node here. The room does not need
this — it renders with the node's own widgets — which is why it was missed:
until it was read here every headless render ran plain attention.
"""

import asyncio
import json
import os

from aiohttp import web

from server import PromptServer

from .. import castlib, chat, headless, jobs, models as core_models, outputs, sampling, server_routes, settings
from ..families import manifest, registry
from ..guard import same_origin
from . import chat as room

# The ledger's word for a file, by extension. The room mints the same three.
KINDS = {**dict.fromkeys((".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"),
                         ("pic", "still")),
         **dict.fromkeys((".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"), ("clip", "clip")),
         **dict.fromkeys((".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac"), ("snd", "sound"))}


# The setups the node was queued with, as `web/creator/setups.js` writes them.
SETUPS = "continuity.setups.json"


def _options(family, available, choices):
    """What a page of settings can offer for one still family."""
    listings = available.get("by_folder") or {}
    turbo = headless.turbo_of(family)
    canvas = family.get("canvas") or {}
    return {
        "models": [{"id": slot["id"], "title": slot.get("title") or slot["id"],
                    "required": slot.get("required") is not False,
                    "files": list(listings.get(slot.get("folder")) or [])}
                   for slot in family.get("weights") or [] if slot.get("loads")],
        "sampling": [{**{key: widget[key] for key in ("id", "type", "label", "default",
                                                      "min", "max", "step") if key in widget},
                      **({"options": choices[widget["id"]]} if widget["id"] in choices
                         else {"options": widget["options"]} if widget.get("options") else {})}
                     for widget in headless.row_of(family)],
        "turbo": turbo and {"checkpoint": bool(turbo.get("checkpoint")),
                            "lora": bool(turbo.get("lora")),
                            "merged": bool(turbo.get("merged")), "steps": turbo["steps"],
                            "default_quality": turbo.get("default_quality"), "row": turbo["row"]},
        "aspects": list(canvas.get("aspects") or []),
        "short_edge": {"min": canvas.get("min_short_edge"), "max": canvas.get("max_short_edge"),
                       "default": canvas.get("default_short_edge")},
    }


def _machine(read=None, options=False):
    """What every family would render with here, and what `fast` would throw.

    `read` reads the asking user's userdata, where the node keeps what it was
    last queued with; `options` adds what a page of settings chooses from.
    """
    catalog = manifest.catalog()
    available = core_models.available()
    stored = settings.load().get("weights") or {}
    names = server_routes._lora_names()
    ran = read(SETUPS) if read else None
    arches = {family: arch for arch, family in registry.STILL_ARCHES.items()}
    choices = _choices() if options else {}
    out = []
    for family, report in zip(catalog["families"],
                              chat.setup_report(catalog, available, stored)):
        turbo = headless.turbo_of(family)
        routed = [slot["id"] for slot in family.get("weights") or [] if slot.get("routed")]
        fast = {"switch": bool(turbo)}
        if turbo:
            fast["checkpoint"] = report["picks"].get(chat.TURBO_SLOT) if turbo.get("checkpoint") else None
            fast["loras"] = ({c: headless.candidates(turbo, names, c) for c in routed}
                             if routed else headless.candidates(turbo, names))
            fast["qualities"] = turbo["steps"]
            fast["default_quality"] = turbo.get("default_quality")
        out.append({"id": report["id"], "label": report["label"],
                    "produces": report["produces"], "ready": not report["missing"],
                    "missing": report["missing"], "picks": report["picks"], "fast": fast})
        if family["id"] in registry.IMAGE_FAMILIES:
            out[-1]["setup"] = headless.last_setup(ran, family, arches.get(family["id"]))
            if options:
                out[-1]["options"] = _options(family, available, choices)
    return {"families": out, **({"loras": list(names)} if options else {})}


def _choices():
    """Core's own lists for the two names on every row."""
    import comfy.samplers

    return {"sampler_name": list(comfy.samplers.KSampler.SAMPLERS),
            "scheduler": list(comfy.samplers.KSampler.SCHEDULERS)}


@PromptServer.instance.routes.get("/continuity/render")
async def describe(request):
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(
        None, _machine, _userdata(request), request.query.get("options") == "1"))


# The cast library's files in a user's userdata, as `web/creator/presets.js`
# writes them: one index, and a body per kept member.
CAST_INDEX = "continuity.presets.json"
CAST_BODY = "continuity.preset.{id}.json"


def _userdata(request):
    """A reader of the asking user's userdata files -> `read(name)`, which
    answers the parsed JSON or None. The library is the page's and is only
    ever read here: a file that is missing or will not parse is an empty
    library, not an error."""
    manager = getattr(PromptServer.instance, "user_manager", None)

    def read(name):
        path = None
        if manager is not None and request is not None:
            try:
                path = manager.get_request_user_filepath(request, name)
            except KeyError:
                path = None
        if not path:
            import folder_paths

            path = os.path.join(folder_paths.get_user_directory(), "default", name)
        try:
            with open(path, encoding="utf-8") as handle:
                return json.load(handle)
        except (OSError, ValueError):
            return None

    return read


def _roster(read):
    """Everybody kept in the cast library, as a script is told them."""
    out = []
    weights, available = settings.load().get("weights") or {}, core_models.available()
    rails = {}
    for family_id in registry.IMAGE_FAMILIES:
        family = manifest.describe(family_id)
        rails[family_id] = room._still_rail(family, room._picked(family, weights, available))
    for row in castlib.roster(read(CAST_INDEX)):
        stored = castlib.member(read(CAST_BODY.format(id=row["id"])))
        if stored is not None:
            out.append({**castlib.summary(row, stored), "stills": _stills(row, stored, rails)})
    return {"cast": out}


def _stills(row, stored, rails):
    """What each image family is given of a kept member (`chat.still_sends`)."""
    landed = {}
    castlib.land({**stored, "handle": str(row["name"]).strip()}, landed)
    members = room._with_piece({"piece": landed})[1]
    return chat.still_sends(members[0], {family: (registry.REFMOD.get(family) or {}).get("space")
                                         for family in registry.IMAGE_FAMILIES},
                            rails) if members else {}


@PromptServer.instance.routes.get("/continuity/cast")
async def cast(request):
    """Who a prompt sent to `/continuity/render` may cite with `@`."""
    loop = asyncio.get_running_loop()
    return web.json_response(await loop.run_in_executor(None, _roster, _userdata(request)))


def _cast(prompt, read):
    """The kept members a prompt cites, landed -> `{"assets", "subjects"}`.

    A name the library does not hold is refused here with the names it does:
    a script cannot open the shelf to see who is kept, and `@ana` rendered as
    a stranger is a render nobody asked for.
    """
    landed = {"assets": [], "subjects": []}
    rows = castlib.roster(read(CAST_INDEX)) if read else []
    for row in castlib.cited(prompt, rows):
        stored = castlib.member(read(CAST_BODY.format(id=row["id"])))
        if stored is None:
            raise headless.HeadlessError(
                f"@{row['name']} is in the cast library, but their card could not be read.")
        castlib.land({**stored, "handle": str(row["name"]).strip()}, landed)
    names = {s["handle"].lower() for s in landed["subjects"]}
    for word in chat.CITE_RE.findall(prompt):
        if "-" not in word and word.lower() not in names:
            kept = ", ".join("@" + str(row["name"]).strip() for row in rows[:20])
            raise headless.HeadlessError(
                f"the prompt cites @{word}, who is not in the cast library on this machine"
                + (f" — it holds {kept}." if kept else ", which is empty."))
    return landed


def _request(body, accel=None, read=None):
    """The body -> `(action, ledger, rail, base, family manifest, still, cast)`.

    `accel` is the machine's remembered rows, by family (`settings.accel`).
    `read` reads the asking user's userdata (`_userdata`): a name the prompt
    cites with `@` is somebody from the cast library, landed on the piece the
    way the node's *From the library* lands them, so their pictures, their
    saved references and what they wear ride with the name.
    """
    family_id = str(body.get("family") or "").strip()
    if family_id not in registry.FAMILIES:
        raise headless.HeadlessError(
            f"family must be one of {', '.join(registry.FAMILIES)}; yours was {family_id!r}.")
    family = manifest.describe(family_id)
    produces = set(family.get("produces") or [])
    still = bool(body.get("still")) if "still" in body else "video" not in produces
    if still and family_id not in registry.IMAGE_FAMILIES:
        raise headless.HeadlessError(
            f"{family['label']} renders clips here; for a picture use one of "
            f"{', '.join(registry.IMAGE_FAMILIES)}.")
    if not still and "video" not in produces:
        raise headless.HeadlessError(f"{family['label']} draws pictures, not clips — send still: true.")

    ledger, cited, counts, guides = [], [], {}, []
    for item in body.get("pictures") or []:
        item = {"filename": item} if isinstance(item, str) else dict(item or {})
        filename = str(item.get("filename") or "").strip()
        if not filename:
            raise headless.HeadlessError("every picture needs a filename in ComfyUI's input folder.")
        # `name.png [output]` is ComfyUI's own annotation; the extension is before it.
        prefix, kind = KINDS.get(os.path.splitext(filename.split(" [")[0])[1].lower(), (None, None))
        if prefix is None:
            raise headless.HeadlessError(f"{filename!r} is not a picture, a clip or a sound.")
        if str(item.get("as") or "").strip() == "guide":
            guides.append(_guide(family, still, prefix, filename))
            continue
        counts[prefix] = counts.get(prefix, 0) + 1
        handle = f"{prefix}-{counts[prefix]}"
        ledger.append({"handle": handle, "kind": kind, "filename": filename})
        role = str(item.get("as") or "").strip()
        cited.append(f"{handle}:{role}" if role else handle)

    raw = {"act": chat.ACT_RENDER, "kind": chat.KIND_STILL if still else chat.KIND_VIDEO,
           "prompt": body.get("prompt"), "from": cited,
           "seconds": body.get("seconds"), "aspect": body.get("aspect")}
    landed = _cast(str(body.get("prompt") or ""), read)
    action = chat.validate(raw, ledger, cast=[s["handle"] for s in landed["subjects"]])

    edge = body.get("short_edge")
    rail = room._rail({("still_family" if still else "video_family"): family_id,
                       **({"short_edge": edge} if edge else {})})
    overrides = {k: v for k, v in (body.get("models") or {}).items() if isinstance(v, str)}
    # Where a slot loads for this render, over the machine's remembered pins —
    # `chat._build` merges the two slot by slot, for a clip and a picture alike.
    devices = {k: v for k, v in (body.get("devices") or {}).items()
               if isinstance(k, str) and isinstance(v, str)}
    if still:
        if body.get("accel"):
            raise headless.HeadlessError(
                "accel is for a video family; a picture family's row has no attention to pick.")
        piece = {"version": 1, "arch": rail["still_arch"], "loras": [], "turbo": {},
                 "models": {rail["still_arch"]: {**overrides,
                                                 **({"devices": devices} if devices else {})}}}
        if body.get("output_prefix"):
            # The blob's own key, which the save node reads over the machine's
            # folder (`outputs.image`). Game Forge sends one so a take's renders
            # land in its project; cleaned here so a bad one is refused before
            # anything is sampled.
            try:
                piece["output_prefix"] = outputs.clean(body["output_prefix"], "")
            except outputs.PrefixError as problem:
                raise headless.HeadlessError(str(problem)) from None
        if guides:
            # `chat.still_piece` writes the cited pictures over the blob and
            # keeps a guide already on it, as a pre-stage node's would be.
            piece["refs"] = guides
            if body.get("guide_strength") is not None:
                piece["guide"] = {"strength": body.get("guide_strength")}
        row = headless.sampling_of(body.get("sampling"), family)
        if row:
            piece["sampling"] = row
    else:
        if body.get("sampling"):
            raise headless.HeadlessError("sampling is a still's row here; a clip takes quality, "
                                         "or fast: false for the family's own row.")
        if body.get("output_prefix"):
            raise headless.HeadlessError("output_prefix is for a still here; a clip lands in "
                                         "this machine's renders folder.")
        try:
            row = {**((accel or {}).get(family_id) or {}),
                   **sampling.machine(body.get("accel") or {})}
        except sampling.SamplingError as problem:
            raise headless.HeadlessError(str(problem)) from None
        piece = {"version": 2, "family": family_id, "loras": [], "turbo": {},
                 "models": {**overrides, **({"devices": devices} if devices else {})},
                 **({"sampling": row} if row else {})}
    piece["loras"] = _loras(body.get("loras"))
    if landed["subjects"] and not still:
        # On the piece, where a clip's compiler reads them. A still has no cast
        # of its own: it is handed them as the room reads them (`still_piece`).
        piece.update(landed)
    cast = room._with_piece({"piece": landed})[1]
    seed = body.get("seed")
    widgets = {"seed": int(seed)} if isinstance(seed, int) and not isinstance(seed, bool) else {}
    return action, ledger, rail, (piece, widgets), family, still, cast


def _loras(raw):
    """The request's `loras` -> stack entries, each a file this machine has.

    Refused by name rather than dropped: a LoRA that is not on the disk is a
    render that quietly lacks what it was asked for, and the caller is a script
    that would never notice. The near names are said, because the usual cause
    is a subfolder left off.
    """
    if raw in (None, []):
        return []
    if not isinstance(raw, list):
        raise headless.HeadlessError('loras must be a list of {"name", "strength"}.')
    names = server_routes._lora_names()
    out = []
    for item in raw:
        item = {"name": item} if isinstance(item, str) else item
        name = str((item or {}).get("name") or "").strip() if isinstance(item, dict) else ""
        if not name:
            raise headless.HeadlessError("every LoRA needs a name under models/loras.")
        if name not in names:
            stem = os.path.splitext(os.path.basename(name))[0].lower()
            near = [n for n in names if stem and stem in n.lower()][:5]
            raise headless.HeadlessError(
                f"{name!r} is not in models/loras on this machine"
                + (f" — did you mean {', '.join(near)}?" if near else "."))
        try:
            strength = float(item.get("strength", 1.0))
        except (TypeError, ValueError):
            raise headless.HeadlessError(f"LoRA {name}: strength must be a number.") from None
        entry = {"name": name, "strength": strength}
        if isinstance(item.get("modes"), list):
            entry["modes"] = [str(m) for m in item["modes"]]
        if isinstance(item.get("triggers"), list):
            entry["triggers"] = [str(word) for word in item["triggers"]]
        if item.get("uncond") is not None:
            entry["uncond"] = item["uncond"]
        out.append(entry)
    return out


def _guide(family, still, prefix, filename):
    """One `as: "guide"` picture -> the pre-stage's guide entry, or a refusal."""
    if not still:
        raise headless.HeadlessError(
            "a guide here is a still's — a clip is aimed through the Creator's "
            "guide, which this route does not drive yet.")
    if (family.get("capabilities", {}).get("control") or {}).get("method") != "branch":
        raise headless.HeadlessError(
            f"{family['label']} loads no ControlNet here, so it has nothing to read a "
            f"guide with (on Qwen Image 2.1 the branch also needs a core that can load "
            f"it).")
    if prefix != "pic":
        raise headless.HeadlessError(f"{filename!r}: a still's guide is one picture.")
    return {"handle": "guide", "filename": filename, "role": "guide"}


def _render(body, read=None):
    """The blocking half: build, throw the switch, build again. -> the answer."""
    machine = settings.load()
    action, ledger, rail, base, family, still, cast = _request(body, machine.get("accel"), read)
    stored = machine.get("weights") or {}
    built = room._build(action, ledger, rail, stored, base, cast=cast)
    if "problem" in built or not body.get("fast", True):
        return {**built, "speed": "native"}

    piece, widgets = base
    names = server_routes._lora_names()
    lora = str(body.get("turbo_lora") or "").strip() or None
    merged = body.get("merged") is True
    if still:
        picks = room._picked(family, stored, core_models.available(),
                             own=piece["models"][piece["arch"]])
        own = dict(piece.get("sampling") or {})
        thrown = headless.throw_still(piece, family, picks, names, lora, body.get("quality"),
                                      merged=merged)
        if thrown is not None and own:
            piece["sampling"] = {**piece["sampling"], **own}
            thrown["steps"] = piece["sampling"]["steps"]
    else:
        # The checkpoints the dry run routed to — which distill each one takes.
        passes = server_routes.compiled_passes(built["piece"])["passes"]
        checkpoints = sorted({p["checkpoint"] for p in passes if not p["clip"]})
        thrown = headless.throw_video(piece, family, checkpoints, names, lora,
                                      body.get("quality"), merged=merged)
    if thrown is None:
        # Nothing to throw: the family has no switch, and its native row is its
        # only row. Said, so nobody reads a long render as a fast one.
        return {**built, "speed": f"native ({family['label']} has no turbo switch)"}
    built = room._build(action, ledger, rail, stored, (piece, widgets), cast=cast)
    return {**built, "speed": {"turbo": thrown}}


@PromptServer.instance.routes.post("/continuity/render")
@same_origin
async def render(request):
    """Queue one render. -> `{prompt_id, speed, piece}`, or `{problem}` (400)."""
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"problem": "the request body was not JSON"}, status=400)
    if not isinstance(body, dict):
        return web.json_response({"problem": "the request body must be a JSON object"}, status=400)

    loop = asyncio.get_running_loop()
    try:
        built = await loop.run_in_executor(None, _render, body, _userdata(request))
    except (headless.HeadlessError, chat.ActionError) as problem:
        return web.json_response({"problem": str(problem)}, status=400)
    except server_routes.COMPILE_FAILURES as problem:
        return web.json_response({"problem": str(problem)}, status=400)
    if "problem" in built:
        return web.json_response({"problem": built["problem"]}, status=400)

    try:
        prompt_id = await jobs.enqueue(built["prompt"], body.get("client_id"))
    except jobs.JobError as problem:
        return web.json_response({"problem": str(problem)}, status=500)
    return web.json_response({"prompt_id": prompt_id, "node": built["node"],
                              "speed": built["speed"], "piece": built["piece"]})
