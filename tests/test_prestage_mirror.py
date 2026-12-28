"""`state.js`'s pre-stage section still agrees with `compile_image.py`.

Same contract as `test_canvas_mirror.py`: the duplication is deliberate — the
pills resolve the image canvas live and the pills' numbers are the presets —
but it is only safe while the two agree. `compile_image.py` is authoritative.

    python3 tests/test_prestage_mirror.py

Skips itself if node is not installed.
"""

import json

import layout

layout.skip_without_node()

MIRROR = layout.js("state.js")

_pkg = layout.load("canvas", "contextir", "compile", "compile_image", "h3image_still",
                   "h3still_still",
                   "krea2_still", "ideogram4_still", "ideogram46_still", "qwenedit_still",
                   "flux2klein_still", "flux3klein_still", "qwen21_still", "moss_still", "registry")
ci = _pkg.compile_image
h3i = _pkg.h3image_still
h3s = _pkg.h3still_still
registry = _pkg.registry
k2 = _pkg.krea2_still
i4 = _pkg.ideogram4_still
i46 = _pkg.ideogram46_still
qe = _pkg.qwenedit_still
kl = _pkg.flux2klein_still
f3 = _pkg.flux3klein_still
q21 = _pkg.qwen21_still
cv = _pkg.canvas
ms = _pkg.moss_still


def _shaped(arch, *files, source=None, **extra):
    return {"arch": arch, "prompt": "p", "aspect": "3:2", "short_edge": 1024,
            "refs": [{"handle": f"img-{n}", **(f if isinstance(f, dict) else {"filename": f})}
                     for n, f in enumerate(files, 1)],
            **({"aspect_source": source} if source else {}), **extra}


ASPECT_BLOBS = [
    _shaped("flux2klein", "sq.png", "tall.png", source="img-2"),
    _shaped("flux2klein", "sq.png", source="img-9"),
    _shaped("flux2klein", "sq.png", "tall.png", source="img-2",
            subjects=[{"handle": "anna", "from": ["img-2"], "takes": "person", "description": "a woman"}]),
    _shaped("flux2klein", {"filename": "sq.png", "crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}}, source="img-1"),
    _shaped("flux2klein", "sq.png", source="pill", edit_first=True),
    _shaped("flux2klein", "sq.png", source="pill"),
    _shaped("minimax", "sq.png", {"filename": "wide.png", "role": "guide"}, source="img-2"),
    _shaped("qwen21", "sq.png", "tall.png", source="img-2"),
    _shaped("ideogram46", "sq.png", "tall.png", source="img-1", edit_first=True),
    _shaped("ideogram46", "sq.png", "tall.png", source="pill", edit_first=True),
    _shaped("ideogram46", "sq.png", "tall.png", source="img-2", edit_first=True),
    _shaped("ideogram46", "sq.png", "tall.png", edit_first=True),
    _shaped("flux2klein", "sq.png", source="pill", init={"filename": "tall.png", "denoise": 0.5}),
]

# Whether a render's weights follow a picture, which decides what a cast member
# is sent as (`registry.refs_followed`).
_lora = lambda name, **extra: {"loras": [{"name": name, "strength": 1, **extra}]}
FOLLOW_BLOBS = [{"arch": arch} for arch in registry.STILL_ARCHES] + [
    {"arch": "krea2", **_lora("krea2_general_edit_v2.safetensors")},
    {"arch": "krea2", **_lora("krea2_general_edit_v2.safetensors", enabled=False)},
    {"arch": "krea2", **_lora("mine.safetensors")},
    {"arch": "krea2", "ref_lora": "mine.safetensors", **_lora("mine.safetensors")},
    {"arch": "krea2", "models": {"krea2": {"model": "Krea2-Edit.safetensors"}}},
    {"arch": "krea2", "models": {"krea2": {"model": "Krea2-Edit.safetensors"}},
     "turbo": {"krea2": {"on": True, "quality": "good"}}},
    {"arch": "krea2", "models": {"krea2": {"model": "Krea2-Edit.safetensors"}},
     "turbo": {"krea2": {"on": True, "quality": "good", "lora": "t.safetensors"}}},
    {"arch": "moss", **_lora("my_edit.safetensors")},
    {"arch": "moss", "ref_format": "ai-toolkit"},
    {"arch": "moss", "models": {"moss": {"model": "moss-edit.safetensors"}}},
]

SCRIPT = """
const FOLLOWS = """ + json.dumps(FOLLOW_BLOBS) + """;
const s = await import(process.argv[1]);
const out = { constants: {}, canvases: {}, ideogram: {}, turbo: s.PRESTAGE_TURBO_STEPS,
              base_rows: s.PRESTAGE_BASE_ROW, refs: s.PRESTAGE_REFS };
for (const name of ["PRESTAGE_CANVAS_MULTIPLE", "PRESTAGE_MIN_EDGE", "PRESTAGE_MAX_EDGE",
                    "PRESTAGE_DEFAULT_EDGE", "PRESTAGE_MAX_PIXELS",
                    "PRESTAGE_DEFAULT_DENOISE", "PRESTAGE_MIN_DENOISE"]) {
  out.constants[name] = s[name];
}
out.ref_formats = ["edits/my_edit.safetensors", "Moss_Image Edit v1.safetensors"].map((name) =>
  s.preStageRefFormat({ arch: "moss", loras: [{ name, strength: 1 }] }));
out.ref_format_picked = s.preStageRefFormat({ arch: "moss", ref_format: "ai-toolkit (kv_cache off)",
  loras: [{ name: "moss-image-edit.safetensors", strength: 1 }] });
out.reads_latents = [{}, { loras: [{ name: "style.safetensors" }] }, { loras: [{ name: "my_edit.safetensors" }] },
                     { loras: [{ name: "my_edit.safetensors", strength: 0 }] }, { ref_format: "ai-toolkit" },
                     { models: { moss: { model: "moss-edit-merged.safetensors" } } }]
  .map((state) => s.preStageReadsLatents({ arch: "moss", ...state }));
out.follows = FOLLOWS.map((state) => s.preStageFollowsRefs(state));
out.edition_guess = ["Qwen-Image-Edit-2511-fp8.safetensors",
                     "qwen_image_edit_2509_Q4_K_M.gguf",
                     "qwen_image_edit_bf16.safetensors",
                     ""].map((name) => s.preStageEditionGuess(name));
out.reads_guides = {
  "krea2": s.preStageReadsGuides({ arch: "krea2" }),
  "ideogram4": s.preStageReadsGuides({ arch: "ideogram4" }),
  "qwenedit-2511": s.preStageReadsGuides({ arch: "qwenedit", edition: "2511" }),
  "qwenedit-2509": s.preStageReadsGuides({ arch: "qwenedit", edition: "2509" }),
  "qwenedit-base": s.preStageReadsGuides({ arch: "qwenedit", edition: "base" }),
  "flux2klein": s.preStageReadsGuides({ arch: "flux2klein" }),
  "qwen21": s.preStageReadsGuides({ arch: "qwen21" }),
};
out.arches = [...s.PRESTAGE_ARCHES];
out.image_arches = [...s.PRESTAGE_IMAGE_ARCHES];
out.presets = s.PRESTAGE_ASPECTS.map(([label]) => label).sort();
for (const [label] of s.PRESTAGE_ASPECTS) {
  for (const edge of [512, 768, 1024, 1536, 2048]) {
    const g = s.resolvedPreStage({ aspect: label, short_edge: edge, init: null, refs: [] });
    out.canvases[label + "@" + edge] = [g.width, g.height];
  }
}
// A canvas taken off a picture, on the family that refits it to its encoder
// and on one that keeps the /16 grid. The sizes are the ones that used to
// disagree with the encoder by a latent row (4:3 phone photos) or overshoot
// the per-axis ceiling (21:9).
out.fitted = {};
for (const arch of ["qwen21", "flux2klein"]) {
  for (const [w, h] of [[3024, 4032], [4032, 3024], [1920, 1080], [2560, 1080], [1000, 3000], [1024, 1024]]) {
    for (const edge of [768, 1024, 1536, 2048]) {
      const g = s.resolvedPreStage({ arch, aspect: "1:1", short_edge: edge, init: null, edit_first: true,
                                     refs: [{ filename: "p.png" }] }, { width: w, height: h });
      out.fitted[arch + ":" + w + "x" + h + "@" + edge] = [g.width, g.height];
    }
  }
}
for (const quality of s.PRESTAGE_IDEOGRAM_QUALITIES) {
  out.ideogram[quality] = s.PRESTAGE_IDEOGRAM_STEPS[quality];
}
// MiniMax H3 Image's own canvas (`compile_image.canvas_of`), its edge held to
// its range on arrival, the old H3 branch's blob lifted the way
// `h3image.still.migrate` lifts it, and the mask lifted off the pictures.
out.h3image = { canvases: {}, edges: {} };
for (const [label] of s.PRESTAGE_ASPECTS) {
  for (const edge of [1536, 2048, 3072, 4096]) {
    const g = s.resolvedPreStage({ arch: "minimax", aspect: label, short_edge: edge, init: null, refs: [] });
    out.h3image.canvases[label + "@" + edge] = [g.width, g.height];
  }
}
for (const edge of [512, 1024, 1536, 4096, 5000]) out.h3image.edges[edge] = s.preStageEdgeFor("minimax", edge);
out.h3image.krea_edges = [1024, 4096].map((edge) => s.preStageEdgeFor("krea2", edge));
const OLD = { arch: "minimax", prompt: "", short_edge: 768, minimax: { frames: 22, latent_index: 1, request: {
  prompt: "@img-1 at dusk", aspect: "9:16", refined: { body: "x" },
  assets: [{ handle: "img-1", filename: "a.png", kind: "image", role: "reference", crop: { x: 0.1 } },
           { handle: "aud-1", filename: "s.wav", kind: "audio" },
           { handle: "img-2", filename: "g.png", kind: "image", role: "guide" }],
  loras: [{ name: "x.safetensors", strength: 0.5 }] } } };
out.h3image.migrated = s.migratePreStage(OLD);
out.h3image.migrated_other = s.migratePreStage({ ...OLD, arch: "krea2", prompt: "keep" });
out.h3image.parsed = (() => {
  const blob = s.parsePreStage(JSON.stringify(OLD));
  return [blob.arch, blob.prompt, blob.refs.map((r) => r.filename), blob.short_edge, "minimax" in blob,
          "minimax" in JSON.parse(s.serializePreStage(blob))];
})();
const masked = { arch: "minimax", init: null, edit_first: false,
  refs: [{ handle: "img-1", filename: "door.png", role: "reference" },
         { handle: "img-2", filename: "m.png", role: "guide" }] };
out.h3image.mask = [s.preStageMasks(masked), s.preStageLoadsBranch(masked),
                    s.preStageCountedRefs(masked).map((r) => r.filename),
                    s.preStageEditsFirst(masked), s.preStageBranchGuide(masked)];

// The turbo pill, per arch — and the reading of a blob written before it went
// per arch, which is the migration `compile_image.turbo_block` also does.
out.turbo_arches = Object.keys(s.PRESTAGE_TURBO).sort();
out.turbo_routes = Object.fromEntries(Object.entries(s.PRESTAGE_TURBO)
  .map(([arch, spec]) => [arch, [spec.checkpoint === true, spec.lora === true]]));
out.turbo_steps = Object.fromEntries(Object.entries(s.PRESTAGE_TURBO)
  .map(([arch, spec]) => [arch, spec.steps]));
out.legacy_turbo = s.parsePreStageTurbo({ on: true, quality: "draft" });
out.turbo_needs_lora = s.parsePreStageTurbo({ ideogram4: { on: true } }).ideogram4.on;
// Which Krea 2 edit LoRA reads the pictures, the dials it defaults, and
// whether the first picture can be the one changed — `still.kind_of`,
// `still.edit_dials`.
const krea = (extra) => ({ arch: "krea2", refs: [{ filename: "a.png" }], loras: [], ...extra });
const identity = { name: "krea2_identity_edit_v2.safetensors", strength: 1 };
const general = { name: "krea2_general_edit_v2_r64.safetensors", strength: 1 };
out.ref_edit = {
  kinds: [s.preStageRefKind(krea({ ref_lora: identity.name, loras: [general, identity] })),
          s.preStageRefKind(krea({ ref_lora: identity.name })),
          s.preStageRefKind(krea({ loras: [general] })),
          s.preStageRefKind(krea({ loras: [{ name: "style.safetensors", strength: 1 }] })),
          s.preStageRefKind({ arch: "qwenedit", refs: [], loras: [general] })],
  dials: {
    identity1: s.preStageRefDials(krea({ loras: [identity] })),
    identity2: s.preStageRefDials(krea({ loras: [identity],
                                         refs: [{ filename: "a.png" }, { filename: "b.png" }] })),
    general1: s.preStageRefDials(krea({ loras: [general] })),
    set: s.preStageRefDials(krea({ loras: [identity], ref_boost: 1.5, ref_place: "aligned" })),
    none: s.preStageRefDials(krea({})),
  },
  editable: [s.preStageEditable(krea({ loras: [general] })),
             s.preStageEditable(krea({ loras: [identity] })),
             s.preStageEditable(krea({})),
             s.preStageEditable({ arch: "qwenedit" })],
  parsed: (() => {
    const blob = s.parsePreStage(JSON.stringify({ arch: "krea2", ref_method: "index",
                                                  ref_boost: 99, ref_place: "bag" }));
    return [blob.ref_method ?? null, blob.ref_boost, blob.ref_place];
  })(),
  kept: (() => {
    const blob = s.parsePreStage(JSON.stringify({ arch: "krea2", ref_boost: 3, ref_place: "beside" }));
    return [blob.ref_boost, blob.ref_place];
  })(),
};
// Where the canvas takes its shape from, per blob: the resolved size, and what
// a commit writes back.
const SIZES = { "wide.png": [1920, 1080], "tall.png": [800, 1200], "sq.png": [1000, 1000] };
out.aspect_from = __ASPECT_BLOBS__.map((raw) => {
  const blob = s.parsePreStage(JSON.stringify(raw));
  const chip = s.preStageSourceChip(blob);
  const [width, height] = chip ? SIZES[chip.filename] : [];
  const g = s.resolvedPreStage(blob, chip ? s.framedSize({ width, height }, chip.crop) : null);
  const saved = s.serializePreStage(blob);
  return { size: [g.width, g.height], saved: JSON.parse(saved).aspect_source ?? null,
           inPlace: s.preStageDrawnInPlace(blob), blob: JSON.parse(saved) };
});
// Ideogram 4.6: the edit canvas is Picture 1's own size floored to /32, and
// the switches round-trip written only off their defaults.
const i46 = (extra) => ({ arch: "ideogram46", aspect: "16:9", short_edge: 1024, init: null,
                          refs: [{ handle: "img-1", filename: "room.png" }], ...extra });
out.i46 = {
  edit: [1000, 750, 8000, 6000, 640, 480].reduce((acc, _, i, a) => i % 2 ? acc : [...acc, (() => {
    const g = s.resolvedPreStage(i46({ edit_first: true }), { width: a[i], height: a[i + 1] });
    return [g.width, g.height];
  })()], []),
  refs_only: (() => {
    // No source: `preStageSource` names none when nothing is edited in place.
    const g = s.resolvedPreStage(i46({}), s.preStageSource(i46({})) ? { width: 1000, height: 750 } : null);
    return [g.width, g.height];
  })(),
  defaults: (() => {
    const blob = JSON.parse(s.serializePreStage(s.parsePreStage(JSON.stringify(i46({})))));
    return ["snapback" in blob, "magic" in blob, "magic_seed" in blob];
  })(),
  set: (() => {
    const state = s.parsePreStage(JSON.stringify(i46({ snapback: false, magic: true, magic_seed: 7 })));
    const blob = JSON.parse(s.serializePreStage(state));
    return [state.snapback, state.magic, blob.snapback, blob.magic, blob.magic_seed];
  })(),
  switches: [s.PRESTAGE_SNAPBACK.ideogram46?.field, s.PRESTAGE_MAGIC.ideogram46?.field,
             s.PRESTAGE_MAGIC.ideogram4],
};
console.log(JSON.stringify(out));
"""

reflected = layout.run(SCRIPT.replace("__ASPECT_BLOBS__", json.dumps(ASPECT_BLOBS)), MIRROR)

from harness import FAILURES, passed


def check(label, got, want):
    if got != want:
        FAILURES.append(f"{label}: state.js says {got!r}, compile_image.py says {want!r}")


PY_CONSTANTS = {
    "PRESTAGE_CANVAS_MULTIPLE": ci.CANVAS_MULTIPLE,
    "PRESTAGE_MIN_EDGE": ci.MIN_SHORT_EDGE,
    "PRESTAGE_MAX_EDGE": ci.MAX_SHORT_EDGE,
    "PRESTAGE_DEFAULT_EDGE": ci.DEFAULT_SHORT_EDGE,
    "PRESTAGE_MAX_PIXELS": ci.MAX_PIXELS,
    "PRESTAGE_DEFAULT_DENOISE": ci.DEFAULT_DENOISE,
    "PRESTAGE_MIN_DENOISE": ci.MIN_DENOISE,
}
for name, value in reflected["constants"].items():
    check(name, value, PY_CONSTANTS[name])

# The pill offers every still family, under its arch — "minimax" being MiniMax
# H3 Image's — and every one of them is an image family `compile_image` owns.
check("arches", reflected["arches"], list(registry.STILL_ARCHES))
check("image arches", reflected["image_arches"], list(registry.STILL_ARCHES))
check("every arch is an image family", sorted(registry.STILL_ARCHES.values()), sorted(ci.ARCHES))

H3I = ci.canvas_of(h3i)
for key, size in reflected["h3image"]["canvases"].items():
    label, edge = key.split("@")
    check("h3image " + key, size, list(ci.resolve_canvas(ci.ASPECT_PRESETS[label], int(edge), H3I)))
check("h3image edge held to its range, out-of-range to its default",
      reflected["h3image"]["edges"],
      {"512": 512, "1024": 1024, "1536": 1536, "4096": 4096, "5000": 2048})
check("...and Krea's to the shared one", reflected["h3image"]["krea_edges"], [1024, 1024])
_OLD = {"arch": "minimax", "prompt": "", "short_edge": 768, "minimax": {"frames": 22, "latent_index": 1, "request": {
    "prompt": "@img-1 at dusk", "aspect": "9:16", "refined": {"body": "x"},
    "assets": [{"handle": "img-1", "filename": "a.png", "kind": "image", "role": "reference", "crop": {"x": 0.1}},
               {"handle": "aud-1", "filename": "s.wav", "kind": "audio"},
               {"handle": "img-2", "filename": "g.png", "kind": "image", "role": "guide"}],
    "loras": [{"name": "x.safetensors", "strength": 0.5}]}}}
check("an old H3 still migrates the same on both sides",
      reflected["h3image"]["migrated"], h3i.migrate(_OLD))
check("...and so does another arch carrying the stale block",
      reflected["h3image"]["migrated_other"], h3i.migrate({**_OLD, "arch": "krea2", "prompt": "keep"}))
check("...and the parsed blob is a MiniMax H3 Image still with no old block left",
      reflected["h3image"]["parsed"], ["minimax", "@img-1 at dusk", ["a.png"], 768, False, False])
check("a matte on MiniMax H3 Image is a mask over Picture 1, not a branch",
      reflected["h3image"]["mask"], [True, False, ["door.png"], True, None])
check("aspect presets", reflected["presets"], sorted(ci.ASPECT_PRESETS))

for key, size in reflected["canvases"].items():
    label, edge = key.split("@")
    check(key, size, list(ci.resolve_canvas(ci.ASPECT_PRESETS[label], int(edge))))

# The Python side is the compile itself, handed the same picture: the canvas
# a picture edited in place gets on each family, with the refit where declared.
for key, size in reflected["fitted"].items():
    arch, rest = key.split(":")
    dims, edge = rest.split("@")
    w, h = (int(v) for v in dims.split("x"))
    family = {"qwen21": q21, "flux2klein": kl}[arch]
    payload = ci.compile_prestage(
        {"arch": arch, "prompt": "a", "aspect": "1:1", "short_edge": int(edge),
         "refs": ["p.png"], "loras": [], "edit_first": True}, family, lambda name: (w, h))
    check(key, size, [payload.width, payload.height])
    if arch == "qwen21":
        check(key + " budget", q21._encoder_size(payload.ref_resolution, w / h),
              (payload.width, payload.height))

for quality, steps in reflected["ideogram"].items():
    check(f"ideogram {quality} steps", steps, i4.IDEOGRAM_QUALITIES[quality]["steps"])

check("turbo steps", reflected["turbo"], k2.TURBO_STEPS)

# The row each arch arrives on. Written by the arch pill and returned to when
# the turbo switch is released, so a family's own widget defaults are what the
# node ends up sampling at — Krea's 52 at cfg 3.5, Qwen's 20 at cfg 4. Ideogram
# is not here: its steps come off the quality preset, which is checked above.
check("the row each arch arrives on", reflected["base_rows"]["krea2"], k2.KREA_RAW)
check("...and Qwen Image Edit's own", reflected["base_rows"]["qwenedit"], qe.QWEN_BASE)
# Klein declares no scheduler at all — the schedule is Flux2Scheduler's — so
# its arrival row is three values, and the arch pill leaves the widget alone.
check("...and Flux 2 Klein's, scheduler-less", reflected["base_rows"]["flux2klein"],
      kl.KLEIN_BASE)
check("...and Qwen Image 2.1's own", reflected["base_rows"]["qwen21"], q21.QWEN21_BASE)

KREA_EDIT = {
    "kinds": [list(pair) for pair in k2.EDIT_KINDS],
    "labels": dict(k2.KIND_LABEL),
    "defaults": {kind: {str(n): dict(row) for n, row in rows.items()}
                 for kind, rows in k2.EDIT_DEFAULTS.items()},
    "placements": list(k2.PLACEMENTS),
    "boost": {"min": k2.BOOST_MIN, "max": k2.BOOST_MAX, "step": k2.BOOST_STEP},
    "fields": {"boost": k2.REF_BOOST_FIELD, "place": k2.REF_PLACE_FIELD},
    "legacy": k2.LEGACY_EDIT_LORA.pattern,
}

# What an attached picture means, per arch: taken everywhere, with the first one
# editable in place. `control` is None on Qwen Image 2.1 here: it declares its
# Fun ControlNet branch only on a core that can load it, and this suite runs
# without one.
def takes(**own):
    return {"methods": [], "defaultMethod": None, "methodField": None, "methodHints": [],
            "needsLora": False, "ignored": False, "editsFirst": True,
            "editFirst": ci.EDIT_FIRST_FIELD, "nativeControl": [], "controlEditions": [],
            "adapter": None, "adapterHints": [], "edit": None,
            "editions": None, "defaultEdition": None, "editionHints": [], "control": None, **own}


check("what a reference is on each arch", reflected["refs"],
      {"krea2": takes(needsLora=True, adapter=k2.REF_LORA_FIELD,
                      adapterHints=list(k2.REF_LORA_HINTS), edit=KREA_EDIT),
       "ideogram4": takes(needsLora=True, ignored=True),
       "ideogram46": takes(),
       "qwenedit": takes(nativeControl=list(qe.NATIVE_CONTROL),
                         controlEditions=list(qe.CONTROL_EDITIONS),
                         editions=list(qe.EDITIONS), defaultEdition=qe.DEFAULT_EDITION,
                         editionHints=[list(pair) for pair in qe.EDITION_HINTS]),
       "flux2klein": takes(), "flux3klein": takes(), "qwen21": takes(), "h3still": takes(),
       "moss": takes(needsLora=True, methods=list(ms.EDIT_FORMATS),
                     defaultMethod=ms.DEFAULT_EDIT_FORMAT, methodField=ms.EDIT_FORMAT_FIELD,
                     methodHints=[list(pair) for pair in ms.EDIT_FORMAT_HINTS]),
       # MiniMax H3 Image, under the pill's frozen "minimax": its guide is a
       # mask, served whatever core is loaded.
       "minimax": takes(control={"method": "mask", "slot": None,
                                 "tracings": list(h3i.CONTROL_TRACINGS),
                                 "kind": "image", "stops": {}})})


class _Payload:
    def __init__(self, name, schedule=None):
        self.schedule, self.loras = schedule or {}, [{"name": name}]


check("the layout a MOSS edit LoRA is read in, off its name", reflected["ref_formats"],
      [ms.edit_format(_Payload(name)) for name in
       ("edits/my_edit.safetensors", "Moss_Image Edit v1.safetensors")])
check("...which are the two that differ", reflected["ref_formats"], ["ai-toolkit", "Moss-Image-Edit"])
check("...and the blob's pick beats the name", reflected["ref_format_picked"],
      ms.edit_format(_Payload("moss-image-edit.safetensors",
                              {ms.EDIT_FORMAT_FIELD: "ai-toolkit (kv_cache off)"})))
check("whether a render's weights follow a picture", reflected["follows"],
      [registry.refs_followed(registry.STILL_ARCHES[b["arch"]], b, ci.active_image_loras(b.get("loras")))
       for b in FOLLOW_BLOBS])
check("whether MOSS's pictures go anywhere but the text encoder", reflected["reads_latents"],
      [ms.reads_latents(_payload, _model) for _payload, _model in (
          (_Payload(""), "moss_image_sft.safetensors"), (_Payload("style.safetensors"), None),
          (_Payload("my_edit.safetensors"), None), (_Payload(""), None),
          (_Payload("", {ms.EDIT_FORMAT_FIELD: "ai-toolkit"}), None),
          (_Payload(""), "moss-edit-merged.safetensors"))])
check("...which only an edit LoRA, a picked layout or an edit checkpoint does", reflected["reads_latents"],
      [False, False, True, False, True, True])
check("...and which edition a filename looks like", reflected["edition_guess"],
      ["2511", "2509", None, None])

# Which slot the tracing bench's file lands in is this answer: a picture on the
# editions with the built-in ControlNet, the init image everywhere else. Both
# halves have to agree, or a depth pass goes to the slot that restyles it.
check("which renders read a guide as one of their pictures",
      reflected["reads_guides"],
      {"krea2": False, "ideogram4": False, "flux2klein": False, "qwen21": False,
       "qwenedit-2511": True, "qwenedit-2509": True, "qwenedit-base": False})

# ---- the turbo pill, per arch ------------------------------------------------
#
# It is one pill and it does not mean one thing: Krea ships the distillation as
# a checkpoint *and* as a LoRA, Ideogram and Qwen Image Edit only as a LoRA.
# Both halves have to agree about which, or the pill offers a route the compiler
# will refuse. MOSS-Image has none: its distillations need a sampler loop core
# does not have (`moss.still.FIELDS`). Flux 3 Klein has none either: its one
# checkpoint is already the distillation, and neither has Ideogram 4.6: it
# already samples 12 steps without CFG.

check("every image arch but MOSS-Image, Flux 3 Klein, Ideogram 4.6 and MiniMax H3 Image "
      "has a turbo pill",
      reflected["turbo_arches"],
      sorted(set(ci.ARCHES) - {"moss", "flux3klein", "ideogram46", "h3image"}))
check("which routes each arch offers",
      reflected["turbo_routes"], {"krea2": [True, True], "ideogram4": [False, True],
                                  "qwenedit": [False, True],
                                  "flux2klein": [True, False],
                                  "qwen21": [False, True],
                                  "h3still": [False, True]})
check("the step ladders are the families' own", reflected["turbo_steps"],
      {"krea2": k2.TURBO_STEPS, "ideogram4": i4.TURBO_STEPS,
       "qwenedit": qe.TURBO_STEPS, "flux2klein": kl.TURBO_STEPS,
       "qwen21": q21.TURBO_STEPS, "h3still": h3s.TURBO_STEPS})
check("a blob from before the split reads as Krea 2's",
      (reflected["legacy_turbo"]["krea2"]["on"],
       reflected["legacy_turbo"]["krea2"]["quality"],
       reflected["legacy_turbo"]["ideogram4"]["on"]),
      (True, "draft", False))
check("...and a LoRA-only arch cannot be on without one",
      reflected["turbo_needs_lora"], False)

# ---- Krea 2's edit LoRA and its dials ------------------------------------------
#
# Both halves read the same filename needles and the same defaults table, or the
# pill shows one likeness and the render samples another.

edit = reflected["ref_edit"]
check("which edit LoRA a stack holds, named or found",
      edit["kinds"], ["identity", None, "general", None, None])
check("...and the same answer the compile gives",
      [k2.kind_of("krea2_identity_edit_v2.safetensors"),
       k2.kind_of("krea2_general_edit_v2_r64.safetensors"), k2.kind_of("style.safetensors")],
      ["identity", "general", None])


def dials(schedule, loras, count):
    got = k2.edit_dials(schedule, loras, count)
    return {"boost": got["boost"], "place": got["place"]}


IDENTITY = [{"name": "krea2_identity_edit_v2.safetensors", "strength": 1.0}]
GENERAL = [{"name": "krea2_general_edit_v2_r64.safetensors", "strength": 1.0}]
check("the dials the pill shows are the ones the render samples",
      {key: edit["dials"][key] for key in ("identity1", "identity2", "general1", "set")},
      {"identity1": dials({}, IDENTITY, 1), "identity2": dials({}, IDENTITY, 2),
       "general1": dials({}, GENERAL, 1),
       "set": dials({"ref_boost": 1.5, "ref_place": "aligned"}, IDENTITY, 1)})
check("...and none without an edit LoRA to default from", edit["dials"]["none"], None)
check("a picture can be changed in place whatever is on the stack",
      edit["editable"], [True, True, True, True])
check("the retired layout field is dropped, and dials off the range are reset",
      edit["parsed"], [None, None, None])
check("...while dials in range are kept", edit["kept"], [3, "beside"])

# ---- citing a reference --------------------------------------------------------
#
# The prompt names a reference by handle and the compile turns it into the words
# the family's model reads it by. On Krea 2 that is the model card's own: the
# grounded encode writes no label in front of an image, and the card calls the
# scene image 1 and the person image 2.


def still(prompt, refs=(), arch="krea2"):
    # Krea 2 refuses references unless an edit LoRA that reads them is in the
    # stack — see `test_prestage_graph.py` — so the citations below carry one.
    adapter = "krea2_identity_edit_v2.safetensors"
    return {"arch": arch, "prompt": prompt, "width": 1024, "height": 1024,
            "refs": [{"handle": h, "filename": f} for h, f in refs], "models": {},
            "loras": [{"name": adapter, "strength": 1.0}] if refs else [],
            **({"ref_lora": adapter} if refs else {})}


REFS = (("ref-1", "plate.png"), ("ref-2", "coat.png"))

check("a citation becomes the card's own words",
      ci.compile_prestage(still("the coat from @ref-2, lit like @ref-1", REFS), k2).prompt,
      "the coat from image 2, lit like image 1")
check("...numbered by slot, not by handle",
      ci.compile_prestage(still("@ref-2", (("ref-2", "a.png"), ("ref-1", "b.png"))), k2).prompt,
      "image 1")
check("the payload still carries filenames in slot order",
      ci.compile_prestage(still("@ref-1 and @ref-2", REFS), k2).refs, ["plate.png", "coat.png"])
check("an uncited reference still rides in as a slot",
      ci.compile_prestage(still("a woman in a red coat", REFS), k2).refs,
      ["plate.png", "coat.png"])
check("ordinary prose is not a citation",
      ci.compile_prestage(still("meet me @ 5 in the courtyard", REFS), k2).prompt,
      "meet me @ 5 in the courtyard")

# A handle naming nothing is an error rather than prose left alone: it means a
# reference was removed and the sentence still points at it.
try:
    ci.compile_prestage(still("lit like @ref-9", REFS), k2)
except ci.CompileError as exc:
    if "@ref-9" not in str(exc):
        FAILURES.append(f"a dangling citation does not name itself: {exc}")
else:
    FAILURES.append("a dangling citation was not refused")

# Ideogram's weights drop a picture; it is cited like anywhere else all the same.
check("a citation on Ideogram is written as its slot",
      "Picture 1" in ci.compile_prestage(still("lit like @ref-1", REFS, arch="ideogram4"), i4).prompt, True)

# ---- where the canvas takes its shape from ------------------------------------

_SIZES = {"wide.png": (1920, 1080), "tall.png": (800, 1200), "sq.png": (1000, 1000)}
for _raw, _js in zip(ASPECT_BLOBS, reflected["aspect_from"]):
    _what = f"{_raw['arch']} {_raw.get('aspect_source')}" + (" edit" if _raw.get("edit_first") else "")
    _family = {"flux2klein": kl, "qwen21": q21, "ideogram46": i46, "minimax": h3i}[_raw["arch"]]
    _still = _family.compile_still(_js["blob"], lambda name: _SIZES[name])
    check(f"{_what}: the readout is the size rendered", _js["size"], [_still.width, _still.height])
_from = reflected["aspect_from"]
check("a named picture, a member's or a cropped one included, sets the shape",
      [r["size"] for r in _from[:4]], [[1024, 1536], [1536, 1024], [1024, 1536], [1024, 2048]])
check("a choice that means nothing any more is not written",
      [r["saved"] for r in _from], ["img-2", None, "img-2", "img-1", "pill", None, None,
                                    "img-2", "img-1", "pill", "img-2", None, "pill"])
check("Ideogram 4.6 draws an edit in place only on its own picture's shape",
      [r["inPlace"] for r in _from[8:12]], [True, False, False, True])
for _raw, _named in (({"aspect_source": "img-9"}, "@img-9"),):
    try:
        ci.compile_prestage({"arch": "flux2klein", "prompt": "p", "refs": [], **_raw}, kl, lambda n: (8, 8))
        check("a source that is not attached is refused", "compiled", _named)
    except ci.CompileError as exc:
        check("a source that is not attached is refused", _named in str(exc), True)

passed(f"state.js mirrors compile_image.py across {len(reflected['canvases'])} canvases")

# ---- Ideogram 4.6 -------------------------------------------------------------
#
# The readout of an edit in place agrees with the compile's canvas, which is
# Picture 1's own size floored to the reference grid, not the slider's.

_i46_sizes = {"a.png": (1000, 750), "b.png": (8000, 6000), "c.png": (640, 480)}
check("an Ideogram 4.6 edit reads out at the size the compile draws it",
      reflected["i46"]["edit"],
      [list(i46.fit_reference(*_i46_sizes[name])) for name in ("a.png", "b.png", "c.png")])
_i46_refs = i46.compile_still({"arch": "ideogram46", "prompt": "p", "aspect": "16:9",
                               "short_edge": 1024, "refs": ["a.png"]},
                              lambda name: _i46_sizes[name])
check("...and pictures that are only references leave the aspect pill's canvas",
      reflected["i46"]["refs_only"], [_i46_refs.width, _i46_refs.height])
check("its switches are written only off their defaults",
      reflected["i46"]["defaults"], [False, False, False])
check("...and read back as written", reflected["i46"]["set"], [False, True, False, True, 7])
check("the switches are the family's declared fields, and 4.0 has no in-graph magic",
      reflected["i46"]["switches"], [i46.SNAPBACK_FIELD, i46.MAGIC_FIELD, None])
