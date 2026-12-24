"""A second opinion on the words in a clip, from a Whisper that is already here.

Spec: `specs/dataset-bench-spec.md`, §7.1. The listener (`hear.py`) has mostly
been measured on Chinese, and Whisper is good at English words and at nothing
else the bench asks for. So it only checks the words, and only when asked.

**Nothing is downloaded.** Both packages fetch a model by its name the first
time it is used. Here they are only ever given a path: `found` looks for weights
in the one folder each package keeps them in, and without any there is no
Whisper, whatever is installed.

**On the processor.** It is a few seconds of sound, and that way a model that is
loaded for a render stays where it is.
"""

import glob
import importlib.util
import os

# What both packages call a language, for the ones H3 is likely to be trained on.
LANGUAGES = {
    "ar": "Arabic", "bg": "Bulgarian", "cs": "Czech", "da": "Danish", "de": "German", "el": "Greek", "en": "English",
    "es": "Spanish", "fi": "Finnish", "fr": "French", "he": "Hebrew", "hi": "Hindi", "hu": "Hungarian",
    "id": "Indonesian", "it": "Italian", "ja": "Japanese", "ko": "Korean", "ms": "Malay", "nl": "Dutch",
    "no": "Norwegian", "pl": "Polish", "pt": "Portuguese", "ro": "Romanian", "ru": "Russian", "sv": "Swedish",
    "th": "Thai", "tr": "Turkish", "uk": "Ukrainian", "vi": "Vietnamese", "yue": "Cantonese", "zh": "Chinese",
}


def _installed(package):
    return importlib.util.find_spec(package) is not None


def _openai():
    """`[(name, path, bytes)]` of `openai-whisper`'s own cache."""
    root = os.path.join(os.getenv("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache"), "whisper")
    return [(os.path.basename(path)[:-3], path, os.path.getsize(path)) for path in glob.glob(os.path.join(glob.escape(root), "*.pt"))]


def _faster():
    """The same for `faster-whisper`, which keeps its models in Hugging Face's
    cache. One without its tokenizer is passed over: that would be fetched."""
    from huggingface_hub.constants import HF_HUB_CACHE

    out = []
    for path in glob.glob(os.path.join(glob.escape(HF_HUB_CACHE), "models--*whisper*", "snapshots", "*")):
        weights = os.path.join(path, "model.bin")
        if all(os.path.isfile(os.path.join(path, name)) for name in ("model.bin", "config.json", "tokenizer.json")):
            name = os.path.basename(os.path.dirname(os.path.dirname(path))).split("--")[-1]
            out.append((name.removeprefix("faster-whisper-"), path, os.path.getsize(weights)))
    return out


def found():
    """`{package, name, path}` of the Whisper to ask, or None. The largest one,
    and one that knows only English after all that know more."""
    for package, look in (("faster_whisper", _faster), ("whisper", _openai)):
        if not _installed(package):
            continue
        rows = sorted(look(), key=lambda row: (not row[0].endswith(".en"), row[2]))
        if rows:
            return {"package": package, "name": rows[-1][0], "path": rows[-1][1]}
    return None


def _ask(which, samples):
    """-> `(language code, [(start, end, text)])`."""
    if which["package"] == "faster_whisper":
        from faster_whisper import WhisperModel

        rows, info = WhisperModel(which["path"], device="cpu", compute_type="int8").transcribe(samples)
        return info.language, [(row.start, row.end, row.text) for row in rows]
    import whisper

    said = whisper.load_model(which["path"], device="cpu").transcribe(samples, fp16=False)
    return said["language"], [(row["start"], row["end"], row["text"]) for row in said["segments"]]


def words(samples, start, length, ask=_ask):
    """The words in one channel of 16 kHz sound, as `hear.record` has them.
    `start` is where the stretch begins in its source, `length` its seconds.
    Raises `ValueError` where there is no Whisper or it fails."""
    which = found()
    if which is None:
        raise ValueError("there is no Whisper with its weights in ComfyUI's Python")
    try:
        language, rows = ask(which, samples)
    except Exception as problem:  # whatever a package that is not ours raises
        raise ValueError(f"Whisper could not be run: {problem}") from problem
    # Whisper hears in windows of 30 s and may end a line after the sound does.
    return [{"start": round(start + min(first, length), 2), "end": round(start + min(last, length), 2), "text": text.strip(),
             "language": LANGUAGES.get(language, (language or "").upper()), "sure": True}
            for first, last, text in rows if text.strip()]
