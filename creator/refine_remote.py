"""The refiner over a server the user already runs: one OpenAI-compatible client.

`refine_local.py` is the default for a reason it states itself — a second
runtime is VRAM ComfyUI cannot see or reclaim. This module is for the machine
where that argument runs the other way: an LM Studio or Ollama that is already
resident for other work, a box on the LAN with the big model, a hosted API. For
that machine the *in-process* load is the redundant copy, and issue #19 is a
user copy-pasting prompts by hand to route around it.

One client, not one per provider. LM Studio, Ollama (`/v1`), llama.cpp's
server and llama-swap in front of it, vLLM, KoboldCpp, OpenRouter and OpenAI all speak the same
chat-completions dialect, and Anthropic and Gemini publish compatibility
endpoints for it — so "support everything" is a base URL and a model name, and
a provider this file has never heard of works the day it ships that dialect.

**Where the key lives, and where it never goes.** The API key is written once,
through the save route, into its own file in ComfyUI's user directory with
owner-only permissions — not into `continuity.settings.json`, which is a file
people paste into bug reports, and not anywhere the browser can read it back:
the status route answers "a key is set", never the key, not even a masked
suffix. Nothing here rides in `creator_data` either — a workflow `.json` is
handed around, and the blob carries the model's *name* at most, exactly as it
always has for the local backend. (MITRE's names for the traps this is built
around: CWE-522/312 for a key in localStorage, CWE-319 for one on plaintext
HTTP, CWE-532 for one in a log line, CWE-918 for a server that will attach it
to any URL a request names.)

**The key is bound to the URL it was saved with.** ComfyUI's server has no
authentication, so anyone who can reach it could otherwise repoint the base URL
at a host they control and let the next refine deliver the stored key to it.
`configure` therefore drops the key whenever the URL changes without a new key
arriving in the same save — moving the endpoint is a gesture that re-earns the
credential, never one that inherits it. And the models proxy only ever fetches
the *stored* URL: no route here fetches an address a request supplied.

**A key travels only over HTTPS or to loopback.** `http://localhost:1234/v1`
is LM Studio's own default and never leaves the machine; `http://` to anything
else with a key attached is the key on the wire in the clear, and `_headers`
refuses it with the fix in the message rather than sending it and hoping.

**Ejecting.** A server that keeps the refiner's model resident is holding VRAM
the sampler is about to want, which on one machine is the whole difference
between a refine and a slower render. So a press can end by asking the server
to drop the model again: `unload` walks the endpoints that exist for it —
LM Studio's `/api/v1/models/unload`, Ollama's `keep_alive: 0` and llama-swap's
`/api/models/unload/<model>` — and a server with none is left alone, silently, because failing to free memory is not a
reason to fail a rewrite that already succeeded. It is asked only of a server
on this machine or this LAN: a hosted API has nothing to evict, and an unload
POST at a public host would only be the key on a stranger's wire again.

Errors are wrapped before they are raised: no header ever reaches an exception
string, and `_scrub` blots the key out of any text that might have picked it
up, because a traceback in the ComfyUI console is a log line like any other.

Everything below stdlib: `urllib` is the whole transport, so this adds no
dependency. No torch, no ComfyUI at module scope — the pure suite tests the
request building, the URL rules and the key binding without either.
"""

import base64
import io
import json
import os
import socket
import threading
import urllib.error
import urllib.parse
import urllib.request

from .families import refine

# Its own file, not a corner of `continuity.settings.json`: the settings file
# is quoted in bug reports and synced by people who sync their user folder,
# and a credential in it would be one screenshot from public. Owner-only on
# every write; `refiner` is a namespace so a later credential has a home.
FILE = "continuity.credentials.json"

# How long one call may sit on the wire. Connect fails in seconds on its own;
# this is the read side, and a whole-timeline rewrite on a big model genuinely
# runs for minutes with nothing arriving.
TIMEOUT = 600
# The same for `converse`: a model thinking its way through a whole scene.
CONVERSE_TIMEOUT = 1800

# What a fetched error body may contribute to a message shown in the panel.
# Enough to read the provider's complaint, not enough to relay a novel.
ERROR_EXCERPT = 300


class ConfigError(ValueError):
    """A URL or key this module will not store, with the reason."""


class ServerError(refine.RefineError):
    """The server answered with an error status. Carries the pieces `chat`'s
    parameter negotiation reads — the code, and the provider's own complaint —
    while staying the RefineError every caller already handles."""

    def __init__(self, message, code, detail):
        super().__init__(message)
        self.code = code
        self.detail = detail


# ---- the credentials file ----------------------------------------------------


def _path():
    import folder_paths

    return os.path.join(folder_paths.get_user_directory(), FILE)


def _read():
    try:
        with open(_path(), "r", encoding="utf-8") as handle:
            stored = json.load(handle)
    except (OSError, ValueError):
        return {}
    entry = stored.get("refiner")
    return entry if isinstance(entry, dict) else {}


def _write(entry):
    target = _path()
    os.makedirs(os.path.dirname(target), exist_ok=True)
    # Created owner-only from the first byte — `open` then `chmod` is a window
    # in which the default umask decides who read the key. Atomic for the same
    # reason `settings.save` is: a half-written file must not eat the key.
    temporary = f"{target}.tmp"
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump({"refiner": entry}, handle, indent=2)
    os.replace(temporary, target)


def _loopback(host):
    """Traffic to this host never leaves the machine."""
    host = (host or "").lower().strip("[]")
    return (host in ("localhost", "::1")
            or host.startswith("127."))


def _private(host):
    """This host is on this machine or this LAN — the only kind worth ejecting.

    Deliberately coarse: the question is not "is this address safe" (nothing is
    sent that a chat request has not already sent to the same server) but "could
    there be a model here whose memory is mine". A bare name with no dot is a
    LAN hostname the way `lmstudio-box:1234` is one.
    """
    host = (host or "").lower().strip("[]")
    if _loopback(host) or host.endswith(".local") or "." not in host:
        return True
    if host.startswith(("10.", "192.168.", "169.254.")):
        return True
    if host.startswith("172."):
        second = host.split(".")[1] if host.count(".") >= 2 else ""
        return second.isdigit() and 16 <= int(second) <= 31
    return False


def normalize_url(url):
    """A pasted URL -> the base the two endpoints hang off, or ConfigError.

    Tolerant of the obvious paste: a trailing slash, or the full
    `/chat/completions` copied out of a provider's docs. Not tolerant of a
    missing scheme or a scheme that is not HTTP — `file:` here would be a read
    primitive on the server's disk dressed as a setting.
    """
    url = (url or "").strip().rstrip("/")
    if not url:
        return ""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ConfigError(
            "the server URL must start with http:// or https:// — "
            "e.g. http://localhost:1234/v1 for LM Studio"
        )
    for tail in ("/chat/completions", "/completions", "/models"):
        if url.endswith(tail):
            url = url[: -len(tail)]
    return url


def configure(url, key=None):
    """Store the endpoint, holding the key-to-URL binding.

    `key=None` means "no key arrived in this save": kept only while the URL is
    the one it was saved against, dropped the moment the URL moves — see the
    module docstring for what that prevents. An empty string is the explicit
    gesture "forget the key". The key is stripped of whitespace and refused if
    it carries control characters, which is what a paste of the wrong clipboard
    looks like.
    """
    url = normalize_url(url)
    stored = _read()
    if key is None:
        key = stored.get("key", "") if url and url == stored.get("url") else ""
    key = (key or "").strip()
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in key):
        raise ConfigError("the API key contains control characters — check the paste")
    if key and not url:
        raise ConfigError("a key needs a server URL to belong to")
    _write({"url": url, "key": key})
    return status()


def status():
    """What the browser may know: the URL, and *whether* a key is set."""
    stored = _read()
    return {"url": stored.get("url", ""), "key_set": bool(stored.get("key"))}


# ---- the wire ----------------------------------------------------------------


def _scrub(text, key):
    """Blot the key out of text bound for a message or a log."""
    return text.replace(key, "•••") if key else text


def _headers(url, key):
    headers = {"Content-Type": "application/json"}
    if key:
        host = urllib.parse.urlparse(url).hostname
        if urllib.parse.urlparse(url).scheme != "https" and not _loopback(host):
            raise refine.RefineError(
                f"the refiner will not send your API key over plain http to "
                f"{host} — use https, or clear the key for an open local server"
            )
        headers["Authorization"] = f"Bearer {key}"
        # Anthropic's compatibility endpoint takes the Bearer for chat, but its
        # `/models` listing is the native API and wants the native headers — so
        # both ride along, and the one endpoint that cares about each reads its
        # own. The lone provider special case, and it is two header lines.
        if host == "api.anthropic.com":
            headers["x-api-key"] = key
            headers["anthropic-version"] = "2023-06-01"
    return headers


class Held:
    """The connection one request is waiting on, where another thread can close it.

    `urlopen` gives nothing back until the whole reply is in, and a model
    building a scene takes minutes over one: a Stop has to reach the socket
    itself. Closing it is also what stops a server on the LAN generating:
    llama.cpp and LM Studio both give up on a request whose client has gone.

    It keeps the socket, not the connection: once the headers are in, urllib
    takes the socket off the connection (`do_open` sets `h.sock = None` and
    leaves the response reading it). A streamed reply has its headers at once,
    so a Stop that looked at the connection found nothing to close and the
    model wrote on to the end.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._socket = None
        self.closed = False

    def took(self, sock):
        with self._lock:
            self._socket = sock
            # Closed before it was open: a Stop that came in while connecting.
            if self.closed:
                self._shut()

    def close(self):
        with self._lock:
            self.closed = True
            self._shut()

    def _shut(self):
        if self._socket is not None:
            try:
                self._socket.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _opener(held):
    """`urlopen` whose connection `held` gets to keep. Everything else, the
    proxy and the TLS context included, is urllib's own."""
    class Holding:
        def do_open(self, http_class, req, **http_conn_args):
            class Connection(http_class):
                def connect(self):
                    super().connect()
                    held.took(self.sock)
            return super().do_open(Connection, req, **http_conn_args)

    class Plain(Holding, urllib.request.HTTPHandler):
        pass

    class Secure(Holding, urllib.request.HTTPSHandler):
        pass

    return urllib.request.build_opener(Plain, Secure).open


def _request(url, key, payload=None, timeout=TIMEOUT, parse=True, held=None, read=None):
    """One HTTP exchange -> the parsed JSON body, every failure a RefineError.

    The provider's own complaint is worth relaying — "model not found" beats
    "400" — so an error body is excerpted, scrubbed and passed on. Headers are
    never quoted anywhere.

    `parse=False` is for the calls whose answer is the status alone: llama-swap
    acknowledges an unload with a bare `OK`, which as JSON would read as a
    broken reply and turn a call that worked into one that failed.

    `read(response)` reads the body itself, for a reply that arrives in pieces
    (`_streamed`); its failures are said the way a whole body's are.
    """
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(url, data=data, headers=_headers(url, key),
                                     method="POST" if data else "GET")
    try:
        with (_opener(held) if held else urllib.request.urlopen)(request, timeout=timeout) as response:
            if read is not None:
                return read(response)
            return json.load(response) if parse else None
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            body = json.loads(exc.read(4096).decode("utf-8", "replace"))
            error = body.get("error")
            detail = (error.get("message") if isinstance(error, dict) else error) or ""
            # OpenAI names the offending field in `param` and leaves it out of
            # the sentence ("Invalid value: 'none'. Supported values are…"), and
            # `adapt` is deliberately literal about which parameter to shed —
            # so the name is put where the complaint can be read for it.
            param = error.get("param") if isinstance(error, dict) else None
            if param and str(param) not in str(detail):
                detail = f"{detail} (param: {param})"
        except (OSError, ValueError):
            pass
        detail = _scrub(str(detail)[:ERROR_EXCERPT], key)
        raise ServerError(
            f"the server answered {exc.code}" + (f": {detail}" if detail else ""),
            exc.code, detail,
        ) from None
    except urllib.error.URLError as exc:
        raise refine.RefineError(
            f"could not reach {url}: {_scrub(str(exc.reason), key)} — "
            f"is the server running?"
        ) from None
    except (OSError, ValueError) as exc:
        raise refine.RefineError(
            f"the server's reply could not be read: {_scrub(str(exc), key)}"
        ) from None


# Where LM Studio, Ollama and llama.cpp answer by default, and what the room's first run
# knocks on to say "Ollama is running" before anybody has typed an address.
# Loopback only, keyless, and a fixed list: a probe that took a URL from a
# request would be the open relay the module docstring refuses, and one that
# carried the stored key would hand it to whatever answered on that port.
#
# Port 8080 is two servers: llama.cpp's own `llama-server` and llama-swap, the
# proxy that fronts a set of them and swaps the loaded model per request. Both
# list their models at `/v1/models` and neither says which it is in a way worth
# a second request, so the name says both — the room only needs to know that
# something there can do the thinking.
LOCAL_SERVERS = (
    ("LM Studio", "http://localhost:1234/v1"),
    ("Ollama", "http://localhost:11434/v1"),
    ("llama.cpp / llama-swap", "http://localhost:8080/v1"),
)
PROBE_TIMEOUT = 1.5


def list_models(url=None, key=None, timeout=TIMEOUT):
    """The model names the server offers, off its `/models` listing.

    Called with nothing, it lists for the stored endpoint — the only URL the
    routes ever hand it, so no request can point this fetch anywhere. Called
    with an explicit URL by `configure`'s connection test, before anything is
    stored, and by `probe_local` with the loopback defaults.
    """
    if url is None:
        stored = _read()
        url, key = stored.get("url", ""), stored.get("key", "")
    if not url:
        raise refine.RefineError("no refiner server is configured")
    body = _request(f"{url}/models", key, timeout=timeout)
    names = [entry.get("id") for entry in body.get("data") or []
             if isinstance(entry, dict) and entry.get("id")]
    return sorted(names)


def probe_local():
    """Which of `LOCAL_SERVERS` is answering right now: `[{name, url, models}]`.

    A server that is not running is refused on loopback at once, so the whole
    walk costs nothing on a machine with neither; one that hangs is cut at
    `PROBE_TIMEOUT` because this runs while somebody is waiting to be asked
    their first question. Empty listings are reported too — a running LM
    Studio with nothing loaded is still the server to pick.
    """
    up = []
    for name, url in LOCAL_SERVERS:
        try:
            models = list_models(url, "", timeout=PROBE_TIMEOUT)
        except refine.RefineError:
            continue
        up.append({"name": name, "url": url, "models": models})
    return up


# How long LM Studio may keep a JIT-loaded model after an ejecting press, in
# seconds. The unload endpoint below is the real mechanism and covers 0.4 and
# later; this is what 0.3, which has no such endpoint, understands — a TTL that
# has all but expired by the time the reply is read. One second rather than zero
# because zero reads as "no TTL" in more dialects than it reads as "now".
EJECT_TTL = 1

# The ways a local server can be told to drop a model. Each is `(path under the
# server's root, the body it wants)`, both functions of the model name. LM
# Studio 0.4 added `/api/v1`; Ollama has always taken `keep_alive: 0` on its
# native generate endpoint, where an empty request means "just unload".
# llama-swap names the model in the path (`POST /api/models/unload/{model...}`,
# aliases resolved on its side) and ignores the body — but an empty `{}` still
# goes, because a request with no body is a GET to `_request`, and the route is
# POST only. It answers a bare `OK`, hence `parse=False` on every rung: the
# status is the whole answer here. Last, because the other two are the servers
# people more often run, and each rung a server lacks is one 404. Everything
# else — a lone llama.cpp server, vLLM, KoboldCpp — has no such call, answers
# 404 to all three, and is left holding its model.
UNLOADS = (
    (lambda model: "/api/v1/models/unload", lambda model: {"instance_id": model}),
    (lambda model: "/api/generate", lambda model: {"model": model, "keep_alive": 0}),
    (lambda model: "/api/models/unload/" + urllib.parse.quote(model, safe="/"),
     lambda model: {}),
)


def _root(url):
    """`http://host:1234/v1` -> `http://host:1234`.

    The unload endpoints hang off the server itself, not off the OpenAI-shaped
    prefix the chat endpoint lives under.
    """
    parsed = urllib.parse.urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}"


def unload(model):
    """Ask the stored server to drop `model`. -> the path that worked, or "".

    Best effort by contract, not by accident: this runs after a rewrite the
    caller already has in hand, so every failure here — a server that has no
    such endpoint, one that has gone away, one that says no — is swallowed. The
    press succeeded; the memory is a preference.
    """
    stored = _read()
    url, key = stored.get("url", ""), stored.get("key", "")
    model = (model or "").strip()
    if not url or not model:
        return ""
    if not _private(urllib.parse.urlparse(url).hostname):
        return ""  # a hosted API holds nothing of ours to free
    root = _root(url)
    for path, body in UNLOADS:
        try:
            _request(f"{root}{path(model)}", key, body(model), parse=False)
            return path(model)
        except refine.RefineError:
            continue
    return ""


def to_data_url(image, edge=refine.IMAGE_LONG_EDGE):
    """A PIL image -> a `data:` URL, downscaled like `refine_local.to_tensor`.

    JPEG, because the picture is being looked at, not kept: at
    `IMAGE_LONG_EDGE` it is a tenth the bytes of PNG, and every byte is
    base64'd and shipped per call.
    """
    from PIL import Image

    image = image.convert("RGB")
    if max(image.size) > edge:
        image.thumbnail((edge, edge), Image.LANCZOS)
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=90)
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}"


# What `chat` may give up when a server refuses it by name. Hosted reasoning
# models reject sampling controls outright — "`temperature` is deprecated for
# this model", "Unsupported parameter: 'seed'" — and a 400 the user cannot act
# on is the wrong place to stop: the parameters are preferences, the request is
# the prompt. `max_tokens` is the special case with a successor; when the
# complaint names `max_completion_tokens`, it renames instead of dropping, so
# the reply-length budget survives the newer dialect. `ttl` is only ever sent
# by an eject, and only LM Studio knows the word; anything else that bothers to
# complain about it sheds it here and refines anyway. `response_format` is
# only sent with a schema, and a server that cannot constrain to one still
# answers the prompt.
NEGOTIABLE = ("temperature", "seed", "max_tokens", "ttl", "reasoning_effort",
              "response_format", "stream_options")


def adapt(detail, payload):
    """Rewrite `payload` past a 400 naming a parameter. -> what changed, or None.

    Deliberately literal: the named parameter must be one this module sent and
    must appear in the server's own complaint, so an unrelated 400 — a bad
    model name, a malformed message — is never papered over by silently
    resending with less.
    """
    for param in NEGOTIABLE:
        if param not in payload or param not in detail:
            continue
        if param == "max_tokens" and "max_completion_tokens" in detail:
            payload["max_completion_tokens"] = payload.pop("max_tokens")
            return "max_tokens -> max_completion_tokens"
        del payload[param]
        return param
    return None


def messages(system, message, images=()):
    """The two chat turns, images at the head of the user turn.

    The same order `refine.chatml` binds them in, so the glossary's "image N"
    keeps naming the Nth attachment. A plain string when nothing is attached,
    because that is the one shape every server parses.
    """
    if images:
        content = ([{"type": "image_url", "image_url": {"url": url}} for url in images]
                   + [{"type": "text", "text": message}])
    else:
        content = message
    # Without one the turn goes alone: an empty system prompt is still one, and
    # some templates put their own in its place only where there is none.
    return [*([{"role": "system", "content": system}] if system else []),
            {"role": "user", "content": content}]


def _content(body):
    """`choices[0].message.content`, whatever shape the server gave it.

    -> `(content, finish_reason, thought)`. `thought` is whether the message
    carried a reasoning trace beside its content — `reasoning` on Ollama and
    OpenRouter, `reasoning_content` on vLLM and DeepSeek — which is the one
    fact that tells an empty reply from a thinking model apart from an empty
    reply from a broken one.
    """
    try:
        message = body["choices"][0]["message"]
    except (KeyError, IndexError, TypeError):
        raise refine.RefineError(
            f"the server's reply is not a chat completion: {str(body)[:ERROR_EXCERPT]}"
        ) from None
    content = message.get("content")
    if isinstance(content, list):  # some servers return content parts
        content = "".join(part.get("text", "") for part in content
                          if isinstance(part, dict))
    thought = any(str(message.get(key) or "").strip()
                  for key in ("reasoning", "reasoning_content"))
    return content or "", (body.get("choices") or [{}])[0].get("finish_reason"), thought


def chat(model, system, message, images=(), temperature=0.7, seed=-1,
         max_tokens=None, prefill=refine.PREFILL, eject=False, schema=None,
         reasoning=None, held=None):
    """One generation -> the assistant's raw content string.

    The same signature as `refine_local.chat`, which is what lets the routes
    hold one call site per path. Two deliberate differences under it. `images`
    are `data:` URLs, not tensors — `to_data_url` is the counterpart of
    `to_tensor` — and a `message` that is a list of content parts goes as it is,
    for a caller that shows a video or labels its pictures (`dataset_look`). And `prefill` shapes nothing: chat-completions has no slot for
    beginning the assistant's turn, so the JSON shape rides on the system
    prompt alone and on `refine.json_object`'s tolerance for a fenced or
    prefaced object — the models people point this at are large enough that
    the brace trick was carrying the small ones.

    `schema` is a JSON Schema the reply should be an object of. Sent as
    `response_format`, which Ollama, LM Studio, llama.cpp, vLLM and OpenAI
    all constrain decoding to; a server that refuses the word sheds it
    (`adapt`) and the reply rides on the prompt alone, as it does without one.
    The reader downstream is the same either way, so a schema is a help to a
    small model and never something the result depends on.

    `reasoning` is whether the model may think — the refiner setting when not
    given (`refine.reasoning`). On, nothing asks the server to suppress it, the
    budget grows by `refine.REASONING_ALLOWANCE`, and the schema is not sent:
    a grammar-constrained decode on llama.cpp constrains the trace too, and a
    model large enough to reason does not need the help. A server with no
    reasoning parser hands the trace back inside the content, and
    `refine.answer` takes it off.

    `held` is given the connection, so a Stop can close it under the wait.
    """
    think = refine.reasoning(reasoning)
    stored = _read()
    url, key = stored.get("url", ""), stored.get("key", "")
    if not url:
        raise refine.RefineError(
            "no refiner server is configured — set its URL in the refiner's settings")
    max_tokens = refine.reply_tokens(max_tokens) if max_tokens is not None else refine.NUM_PREDICT
    if think:
        max_tokens += refine.REASONING_ALLOWANCE

    payload = {
        "model": model,
        "messages": messages(system, message, images),
        "temperature": max(float(temperature), 0.0),
        "max_tokens": max_tokens,
        "stream": False,
    }
    if int(seed) >= 0:
        payload["seed"] = int(seed)
    if schema and not think:
        payload["response_format"] = {"type": "json_schema",
                                      "json_schema": {"name": "reply", "schema": schema}}
    # Reasoning off. The in-process path prefills an empty `<think>` block for
    # this; chat-completions has no prefill, and a thinking model left to its
    # default spends the whole reply budget on a trace and returns no content
    # at all. `"none"` is the OpenAI spelling Ollama and vLLM honour; a
    # provider that rejects the value 400s and `adapt` sheds it. Not every
    # build listens — Ollama's Qwen3-VL template reasons whatever it is told,
    # and the empty-reply message below is where that is said.
    #
    # With thinking on, the field is left out rather than set: the model's and
    # the server's own default is what the person who picked a reasoning model
    # chose, and a value like "high" is one more thing a server can refuse.
    if not think:
        payload["reasoning_effort"] = "none"
    # Asked for in the same breath as the generation, because LM Studio 0.3 has
    # no unload call and this is the only thing it will hear. Local servers
    # only: `ttl` is a word no hosted provider knows, and the ones that check
    # their parameters would 400 on it — `adapt` sheds it if any of them does.
    if eject and _private(urllib.parse.urlparse(url).hostname):
        payload["ttl"] = EJECT_TTL

    # One try per negotiable parameter, so a server that refuses two sheds
    # both — and a 400 about anything else still surfaces on the first pass.
    try:
        for _ in range(len(NEGOTIABLE) + 1):
            try:
                body = _request(f"{url}/chat/completions", key, payload, held=held)
                break
            except ServerError as exc:
                if exc.code != 400 or not adapt(exc.detail, payload):
                    raise
    finally:
        # In a `finally` because a failed press loaded the model just as surely
        # as a successful one did — a refine that errored on the reply's shape
        # must not be the one that leaves the weights sitting in the sampler's
        # memory.
        if eject:
            unload(model)
    content, finish, thought = _content(body)
    if think:
        content = refine.answer(content)
    if not content.strip():
        if think and (thought or finish == "length"):
            raise refine.RefineError(
                f"'{model}' was still thinking when its {max_tokens} tokens ran "
                f"out and never reached the answer. Raise the reply length in the "
                f"refiner's settings."
            )
        if thought:
            spent = (body.get("usage") or {}).get("completion_tokens")
            raise refine.RefineError(
                f"'{model}' spent its whole reply"
                + (f" of {spent} tokens" if spent else "")
                + " thinking and never reached the answer. This build reasons "
                "even when asked not to: raise the reply length in the refiner's "
                "settings, or pick a model that does not think."
            )
        raise refine.RefineError(
            f"'{model}' returned nothing — a reasoning model may have spent the "
            f"whole budget thinking. Raise the reply length, or pick another model."
        )
    if finish == "length":
        raise refine.RefineError(
            f"'{model}' ran out of room after {max_tokens} tokens and the reply is "
            f"cut off. Raise the reply length in the refiner's settings, or refine "
            f"fewer cards at once."
        )
    return content


def converse(model, conversation, tools, reasoning=None, held=None, heard=None, options=None):
    """One exchange of a conversation with tools -> the server's whole reply.

    For a caller that holds the conversation itself (`stagehand`): the messages
    go as they are, and the model's own defaults stand for the temperature, the
    seed and the length of a reply. Thinking is the one setting that is
    followed, the way `chat` follows it: off asks for no reasoning, on leaves
    the server's default, and a server that refuses the word is asked without.
    `held` is given the connection, so the caller can close it under the wait.
    `options` are more of the request's fields, for a caller that is not in a
    conversation and wants its own temperature or shape (`stagehand_review`);
    a server that refuses one of them is asked without it (`adapt`).

    `heard(kind, text)`, where given, is told what the model writes while it
    writes it: `thinking`, `words`, and `calls` (a tool's name, then its
    arguments as they come). The reply is asked for as a stream for that, and
    put back together into the body a whole reply would have been, so nothing
    after this knows it was streamed.
    """
    stored = _read()
    url, key = stored.get("url", ""), stored.get("key", "")
    if not url:
        raise refine.RefineError(
            "no refiner server is configured — set its URL in the refiner's settings")
    payload = {"model": model, "messages": conversation, "stream": heard is not None}
    if heard is not None:
        # The usage comes in the last piece only when asked for; a server that
        # refuses the word is asked without it (`adapt`).
        payload["stream_options"] = {"include_usage": True}
    # None is a conversation asked for in words alone (`stagehand`'s fenced form).
    if tools is not None:
        payload["tools"] = tools
    if not refine.reasoning(reasoning):
        payload["reasoning_effort"] = "none"
    payload.update(options or {})
    read = (lambda response: _streamed(response, heard)) if heard is not None else None
    for _ in range(3 + len(options or {})):
        try:
            body = _request(f"{url}/chat/completions", key, payload,
                            timeout=CONVERSE_TIMEOUT, held=held, read=read)
            break
        except ServerError as exc:
            if exc.code != 400 or not adapt(exc.detail, payload):
                raise
    _content(body)
    return body


def _streamed(response, heard):
    """A streamed chat completion, told to `heard` as it comes and given back
    whole, as `stream: false` would have given it.

    The pieces are server-sent events, one `data:` line each, ending at
    `[DONE]`. Words and reasoning are appended; a tool call comes in pieces
    under its `index`, the name first and the arguments in fragments. A server
    that ignored `stream` answers with a whole body, which is told at once.
    """
    if "text/event-stream" not in (response.headers.get("Content-Type") or ""):
        body = json.load(response)
        message = ((body.get("choices") or [{}])[0] or {}).get("message") or {}
        for key in ("reasoning_content", "reasoning"):
            if message.get(key):
                heard("thinking", str(message[key]))
        if isinstance(message.get("content"), str) and message["content"]:
            heard("words", message["content"])
        for call in message.get("tool_calls") or []:
            function = call.get("function") or {}
            heard("calls", f"{function.get('name', '')} {function.get('arguments', '')}\n")
        return body
    content, reasoning, reason_key = "", "", None
    calls, finish, extra = {}, None, {}
    for raw in response:
        line = raw.decode("utf-8", "replace").strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        chunk = json.loads(data)
        if chunk.get("error"):
            error = chunk["error"]
            detail = str((error.get("message") if isinstance(error, dict) else error) or "")[:ERROR_EXCERPT]
            raise ServerError(f"the server failed while answering: {detail}", 500, detail)
        for key in ("usage", "timings"):
            if chunk.get(key):
                extra[key] = chunk[key]
        for choice in chunk.get("choices") or []:
            delta = choice.get("delta") or {}
            for key in ("reasoning_content", "reasoning"):
                if isinstance(delta.get(key), str) and delta[key]:
                    reason_key = reason_key or key
                    reasoning += delta[key]
                    heard("thinking", delta[key])
            if isinstance(delta.get("content"), str) and delta["content"]:
                content += delta["content"]
                heard("words", delta["content"])
            for piece in delta.get("tool_calls") or []:
                at = piece.get("index", len(calls))
                call = calls.get(at)
                if call is None:
                    call = calls[at] = {"id": "", "type": "function", "function": {"name": "", "arguments": ""}}
                    if calls and len(calls) > 1:
                        heard("calls", "\n")
                function = piece.get("function") or {}
                if piece.get("id"):
                    call["id"] = piece["id"]
                if function.get("name"):
                    call["function"]["name"] += function["name"]
                    heard("calls", function["name"] + " ")
                arguments = function.get("arguments")
                if arguments:
                    # Some servers send the arguments as an object, whole.
                    arguments = arguments if isinstance(arguments, str) else json.dumps(arguments)
                    call["function"]["arguments"] += arguments
                    heard("calls", arguments)
            if choice.get("finish_reason"):
                finish = choice["finish_reason"]
    message = {"role": "assistant", "content": content}
    if reason_key:
        message[reason_key] = reasoning
    if calls:
        message["tool_calls"] = [{**call, "id": call["id"] or f"call_{at}"}
                                 for at, call in sorted(calls.items())]
    return {"choices": [{"index": 0, "message": message, "finish_reason": finish}], **extra}
