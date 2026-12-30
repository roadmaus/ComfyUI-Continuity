#!/usr/bin/env python3
"""Measure what the character swap still needs, on a machine with the weights.

Phase 0 of `specs/continuity-swap-bench-spec.md` (§3). It drives a running
ComfyUI over HTTP, and renders both the author's own graph and this pack's
guide pass with the same clip, picture, prompt, seed and sampler row, so that
what is compared is the two arrangements and nothing else. `docs/swap-phase0.md`
is how to use it.

    python tools/swap_phase0.py init            write phase0/cases.json to fill in
    python tools/swap_phase0.py check           read the workflow, count the renders
    python tools/swap_phase0.py run cost        memory and time, first: 2 renders
    python tools/swap_phase0.py run match       ours against the author's
    python tools/swap_phase0.py run wording     who gets replaced, by phrase
    python tools/swap_phase0.py run quick       which short test predicts the full run
    python tools/swap_phase0.py report          sheets, clips and report.md

Every render is kept in `phase0/results.json` and not made twice, so a run can
be stopped and started again. Run it with ComfyUI's own Python: `report` needs
its PyAV, numpy and Pillow. Everything else is the standard library.
"""

import argparse
import atexit
import copy
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tests"), os.path.join(ROOT, "skills", "continuity-render")]

import harness  # noqa: E402
import layout  # noqa: E402 — tests' loader, which knows where the family modules live
import render as client  # noqa: E402 — the shipped client: HTTP, upload, history

if __name__ == "__main__":
    # The loader brings the suites' report with it, and nothing here is a test.
    atexit.unregister(harness._report)

pkg = layout.load("canvas", "guidelora", "swap", "h3_declare")
swap, canvas, RULES = pkg.swap, pkg.canvas, pkg.h3_declare.RULES
RECIPE = swap.RECIPES[0]
say, fail = client.say, client.fail

FULL_EDGE = RULES.native_short_edge       # 768
SHORT_EDGE = RULES.min_short_edge         # 384, option B
FRAMES = RULES.trained_min_frames         # 124
QUICK_FRAMES = 39                         # option A, the mockup's
SEEDS = (1001, 2002)

# What a phrase is tried as. Each takes the prompt with the template's own words
# still in it, and the phrase. `everywhere` also changes "the guide subject",
# which the template says twice; `swap.compose` does not do that today.
WORDINGS = {
    "as_is": "{who}",
    "in_guide": "{who} in the guide video",
    "everywhere": "{who}",
}

EXAMPLE = {
    "workflow": "native_v1.1_api.json",
    "clips": [
        {"id": "walk", "clip": "walk.mp4", "start": 0.0, "picture": "anna.png",
         "details": "Female, tall, slender build, oval face, short black hair, red wool coat, blue jeans, white sneakers"},
    ],
    "two_people": [
        {"id": "side_by_side", "clip": "two.mp4", "start": 0.0, "picture": "anna.png",
         "details": "Female, tall, slender build, oval face, short black hair, red wool coat, blue jeans, white sneakers",
         "people": [{"id": "left", "phrase": "the man on the left in the grey coat"},
                    {"id": "right", "phrase": "the woman on the right in the green dress"}]},
    ],
}


# ---- the author's workflow --------------------------------------------------


def link(value):
    return value if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) else None


def upstream(graph, start):
    """Every node `start` depends on, itself included."""
    seen, todo = set(), [start]
    while todo:
        node = todo.pop()
        if node in seen or node not in graph:
            continue
        seen.add(node)
        todo += [value[0] for value in graph[node]["inputs"].values() if link(value)]
    return seen


def literal(graph, value):
    """An input's number or name, through the primitives and switches that hold it."""
    for _ in range(20):
        at = link(value)
        if not at:
            return value
        node = graph.get(at[0], {"class_type": "", "inputs": {}})
        kind, inputs = node["class_type"], node["inputs"]
        if kind.startswith("Primitive") and "value" in inputs:
            value = inputs["value"]
        elif kind == "ComfySwitchNode":
            value = inputs.get("on_true" if literal(graph, inputs.get("switch")) else "on_false")
        else:
            break
    fail(f"the workflow takes a sampler setting from a {kind or 'missing'} node, which this script "
         f"cannot read. Type the number into the sampler instead of the link, and export again.")


def only(found, what):
    if len(found) != 1:
        fail(f"the workflow should have one {what} here and has {len(found)}. Export the author's "
             f"native v1.1 workflow with File > Export (API), second pass and all.")
    return found[0]


class Workflow:
    """The author's native graph, in API format: its first pass, and what it says."""

    def __init__(self, path):
        try:
            with open(path, encoding="utf-8") as handle:
                self.graph = json.load(handle)
        except (OSError, ValueError) as problem:
            fail(f"could not read the workflow {path}: {problem}")
        if not isinstance(self.graph, dict) or "nodes" in self.graph:
            fail(f"{path} is the ordinary workflow file. Open it in ComfyUI, pick your model files "
                 f"in it, and save it with File > Export (API).")
        g = self.graph
        self.r2v = only([i for i, n in g.items() if n["class_type"] == "MiniMaxH3ReferenceToVideo"],
                        "MiniMaxH3ReferenceToVideo node")
        # The first pass is the sampler that starts from the empty latent. The
        # optional second one has another sampler behind it.
        samplers = [i for i, n in g.items() if n["class_type"] in
                    ("KSampler", "SamplerCustom", "SamplerCustomAdvanced")]
        self.sampler = only([i for i in samplers if self.r2v in upstream(g, i)
                             and not (upstream(g, i) - {i}) & set(samplers)], "first-pass sampler")
        behind = upstream(g, self.sampler)
        self.guide = only([i for i in behind if g[i]["class_type"] == "MiniMaxH3AddGuide"
                           and link(g[i]["inputs"].get("image"))], "MiniMaxH3AddGuide with the clip")
        self._read()

    def _read(self):
        g = self.graph
        node, inputs = g[self.sampler], g[self.sampler]["inputs"]
        at = lambda name: g[link(inputs[name])[0]]
        if node["class_type"] == "KSampler":
            model, self.seed_at = inputs["model"], (self.sampler, "seed")
            row = {key: literal(g, inputs[key]) for key in ("steps", "cfg", "sampler_name", "scheduler")}
            denoise = literal(g, inputs.get("denoise", 1.0))
        else:
            sigmas, chosen = at("sigmas"), at("sampler")
            if sigmas["class_type"] != "BasicScheduler" or chosen["class_type"] != "KSamplerSelect":
                fail(f"the workflow samples with {chosen['class_type']} over {sigmas['class_type']}. The guide "
                     f"pass takes a named sampler and scheduler only, so the pair cannot match it as it is. "
                     f"That is a phase 0 answer: write it into §3.")
            if node["class_type"] == "SamplerCustom":
                model, cfg, self.seed_at = inputs["model"], literal(g, inputs["cfg"]), (self.sampler, "noise_seed")
            else:
                guider = at("guider")
                if guider["class_type"] not in ("BasicGuider", "CFGGuider"):
                    fail(f"the workflow guides with {guider['class_type']}, which the guide pass has no "
                         f"equivalent of. That is a phase 0 answer: write it into §3.")
                model = guider["inputs"]["model"]
                # BasicGuider reads the positive alone, which is cfg 1.
                cfg = literal(g, guider["inputs"]["cfg"]) if guider["class_type"] == "CFGGuider" else 1.0
                self.seed_at = (link(inputs["noise"])[0], "noise_seed")
            row = {"steps": literal(g, sigmas["inputs"]["steps"]), "cfg": cfg,
                   "sampler_name": literal(g, chosen["inputs"]["sampler_name"]),
                   "scheduler": literal(g, sigmas["inputs"]["scheduler"])}
            denoise = literal(g, sigmas["inputs"].get("denoise", 1.0))

        # Down the model chain to the checkpoint. The first shift met is the one
        # nearest the sampler, which is the one that counts.
        self.loras, self.others, shift = [], [], None
        while True:
            here = link(model)[0]
            kind, inputs = g[here]["class_type"], g[here]["inputs"]
            if kind == "ComfySwitchNode":
                model = inputs["on_true" if literal(g, inputs["switch"]) else "on_false"]
                continue
            if not link(inputs.get("model")):
                self.checkpoint = here
                break
            if kind in ("LoraLoaderModelOnly", "LoraLoader"):
                self.loras.insert(0, {"name": literal(g, inputs["lora_name"]),
                                      "strength": literal(g, inputs["strength_model"])})
            elif kind == "MiniMaxH3SigmaShift":
                shift = shift or {key: literal(g, inputs[key]) for key in ("shift_video", "shift_audio")}
            else:
                self.others.append(kind)
            model = inputs["model"]
        self.shift_node = shift is not None
        # No shift node leaves the checkpoint on its own, which `guidelora.ROW` names.
        self.row = {**row, **(shift or {key: pkg.guidelora.ROW[key] for key in ("shift_video", "shift_audio")})}
        self.loras = [entry for entry in self.loras if entry["strength"]]
        self.swap = self._lora(RECIPE["match"], "character swap v1.1")
        self.distill = self._lora(RECIPE["distill"], "8-step DMD distill")
        guide, r2v = g[self.guide]["inputs"], g[self.r2v]["inputs"]
        self.notes = []
        if denoise != 1:
            self.notes.append(f"it samples at denoise {denoise}; the guide pass always runs the whole schedule")
        if literal(g, guide.get("frame_idx", 0)) != 0:
            self.notes.append(f"its guide sits at frame {literal(g, guide['frame_idx'])}, not 0")
        if link(guide.get("audio")):
            self.notes.append("it guides the sound with the clip's own; the guide pass does not")
        size = literal(g, r2v.get("ref_image_size", "match"))
        if size != "match":
            self.notes.append(f"it reads the picture at size {size!r}; the guide pass reads it at 'match'")
        if self.others:
            self.notes.append(f"it also patches the model with {', '.join(self.others)}, which ours leaves out")
        if [entry["name"] for entry in self.loras] != [self.distill["name"], self.swap["name"]]:
            self.notes.append("its LoRAs are " + ", then ".join(entry["name"] for entry in self.loras)
                              + "; the pair wears the distill, then the swap, and nothing else")

    def _lora(self, pattern, what):
        found = [entry for entry in self.loras
                 if re.search(pattern, re.split(r"[/\\]", entry["name"])[-1], re.IGNORECASE)]
        if not found:
            fail(f"the workflow's first pass loads no {what} LoRA. It loads: "
                 f"{', '.join(entry['name'] for entry in self.loras) or 'none'}.")
        return found[0]

    def author(self, job, prefix):
        """The author's first pass, on our clip, picture, prompt and seed."""
        g = copy.deepcopy(self.graph)
        r2v, guide = g[self.r2v]["inputs"], g[self.guide]["inputs"]
        g.update({
            "p0-picture": {"class_type": "LoadImage", "inputs": {"image": job["picture"]}},
            "p0-video": {"class_type": "LoadVideo", "inputs": {"file": job["ready"]}},
            "p0-parts": {"class_type": "GetVideoComponents", "inputs": {"video": ["p0-video", 0]}},
            "p0-frames": {"class_type": "ImageFromBatch", "inputs": {
                "image": ["p0-parts", 0], "batch_index": 0, "length": job["frames"]}},
        })
        for key in [key for key in r2v if key.startswith("ref_images.")]:
            del r2v[key]
        r2v.update({"prompt": job["prompt"], "width": job["width"], "height": job["height"],
                    "length": job["frames"], "ref_images.ref_image_0": ["p0-picture", 0]})
        guide["image"] = ["p0-frames", 0]
        if link(guide.get("audio")):
            guide["audio"] = ["p0-parts", 1]
        g[self.seed_at[0]]["inputs"][self.seed_at[1]] = job["seed"]
        g["p0-decode"] = {"class_type": "VAEDecode", "inputs": {
            "samples": [self.sampler, 0], "vae": r2v["vae"]}}
        g["p0-clip"] = {"class_type": "CreateVideo", "inputs": {"images": ["p0-decode", 0], "fps": 24.0}}
        g["p0-save"] = {"class_type": "SaveVideo", "inputs": {
            "video": ["p0-clip", 0], "filename_prefix": prefix, "format": "mp4", "format.codec": "h264"}}
        keep = upstream(g, "p0-save")
        strays = [f"{g[i]['class_type']} ({i})" for i in keep
                  if g[i]["class_type"].startswith("Load") and not i.startswith("p0-")]
        if strays:
            fail(f"the author's first pass reads more than one clip and one picture: {', '.join(strays)}. "
                 f"Unplug the rest in ComfyUI and export again.")
        return {i: g[i] for i in g if i in keep}

    def ours(self, job, prefix):
        """This pack's guide pass, on the same weights, row and seed.

        `swappass.build`'s graph less the preview, written out because the
        weights here are the workflow's and not this machine's picks.
        """
        g, r2v = self.graph, self.graph[self.r2v]["inputs"]
        keep = set().union(*(upstream(g, i) for i in (self.checkpoint, r2v["clip"][0], r2v["vae"][0])))
        out = {i: copy.deepcopy(g[i]) for i in g if i in keep}
        row = self.row
        out["p0-model"] = {"class_type": "MiniMaxH3GuideModel", "inputs": {
            "model": [self.checkpoint, 0], "loras": json.dumps([self.distill, self.swap]), "checkpoint": "ref2va"}}
        model = ["p0-model", 0]
        if self.shift_node:
            out["p0-shift"] = {"class_type": "MiniMaxH3SigmaShift", "inputs": {
                "model": model, "shift_video": row["shift_video"], "shift_audio": row["shift_audio"]}}
            model = ["p0-shift", 0]
        out["p0-source"] = {"class_type": "ContinuitySwapSource", "inputs": {
            "filename": job["ready"], "start": 0.0, "end": job["frames"] / RULES.fps,
            "width": job["width"], "height": job["height"]}}
        out["p0-pass"] = {"class_type": "MiniMaxH3GuidePass", "inputs": {
            "model": model, "clip": r2v["clip"], "vae": r2v["vae"], "reel": ["p0-source", 0],
            "prompt": job["prompt"], "seed": job["seed"], "picture": job["picture"],
            **{key: row[key] for key in ("steps", "cfg", "sampler_name", "scheduler")}}}
        out["p0-save"] = {"class_type": "MiniMaxH3Save", "inputs": {
            "reel": ["p0-pass", 0], "fps": 24.0, "filename_prefix": prefix, "crf": 12, "takes": ""}}
        return out


# ---- the server -------------------------------------------------------------


class Lab:
    """A ComfyUI, and the results so far."""

    def __init__(self, url, folder):
        self.server, self.folder = client.Server(url), folder
        self.path = os.path.join(folder, "results.json")
        self.results = {}
        if os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as handle:
                self.results = json.load(handle)

    def save(self):
        with open(self.path + ".tmp", "w", encoding="utf-8") as handle:
            json.dump(self.results, handle, indent=1)
        os.replace(self.path + ".tmp", self.path)

    def vram(self):
        """(used, total) bytes on the first card: everything on it, not only us."""
        with urllib.request.urlopen(f"{self.server.url}/system_stats", timeout=30) as answer:
            card = json.load(answer)["devices"][0]
        return card["vram_total"] - card["vram_free"], card["vram_total"]

    def queue(self, graph):
        request = urllib.request.Request(
            f"{self.server.url}/prompt", data=json.dumps({"prompt": graph}).encode(),
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=120) as answer:
                return json.load(answer)["prompt_id"]
        except urllib.error.HTTPError as problem:
            said = problem.read().decode("utf-8", "replace")
            try:
                told = json.loads(said)
                lines = [str((told.get("error") or {}).get("message", ""))]
                for node in (told.get("node_errors") or {}).values():
                    lines += [f"  {node.get('class_type')}: {e.get('message')} — {e.get('details')}"
                              for e in node.get("errors") or []]
                said = "\n".join(lines)
            except (ValueError, AttributeError):
                pass
            fail(f"ComfyUI refused the graph: {said}")

    def render(self, graph, poll=2.0):
        """Queue it and wait. -> {"file", "seconds", "peak", "total"}"""
        peak, stop = [0, 0], threading.Event()

        def watch():
            while not stop.is_set():
                try:
                    used, total = self.vram()
                    peak[:] = [max(peak[0], used), total]
                except (OSError, ValueError, LookupError):
                    pass
                stop.wait(0.5)

        watcher = threading.Thread(target=watch, daemon=True)
        watcher.start()
        try:
            entry, _ = client.wait(self.server, self.queue(graph), poll)
        finally:
            stop.set()
            watcher.join(5)
        files = client._outputs(entry)
        if not files:
            fail("the render finished and saved no file.")
        # The server's own stamps, in milliseconds: no queueing, no polling.
        stamps = {kind: data.get("timestamp") for kind, data in entry["status"]["messages"]}
        took = (stamps["execution_success"] - stamps["execution_start"]) / 1000
        return {"file": files[0], "seconds": round(took, 1), "peak": peak[0], "total": peak[1]}

    def free(self):
        """Put every model down, so that the next render is a cold one."""
        request = urllib.request.Request(
            f"{self.server.url}/free", method="POST", headers={"Content-Type": "application/json"},
            data=json.dumps({"unload_models": True, "free_memory": True}).encode())
        urllib.request.urlopen(request, timeout=30).close()
        time.sleep(5)       # the queue's own thread does it, when it next looks


def annotated(file):
    sub = f"{file['subfolder']}/" if file.get("subfolder") else ""
    return f"{sub}{file['filename']} [{file.get('type', 'output')}]"


# ---- the plan ---------------------------------------------------------------


def prompt_for(case, phrase="", wording="as_is"):
    recipe = {**RECIPE, "wording": WORDINGS[wording]}
    if phrase and wording == "everywhere":
        recipe["template"] = recipe["template"].replace("the guide subject", swap._plain(phrase))
    return swap.compose(recipe, case["details"], phrase)


def plan(cases, what):
    """The renders a question needs, in order. `arm` is whose graph."""
    jobs = []

    def add(name, case, frames=FRAMES, edge=FULL_EDGE, seed=SEEDS[0], arm="ours", fresh=False, **words):
        jobs.append({"key": f"{what}/{name}", "case": case, "frames": frames, "edge": edge, "seed": seed,
                     "arm": arm, "fresh": fresh, "prompt": prompt_for(case, **words)})

    clips, pairs = cases["clips"], cases["two_people"]
    if what == "cost":
        add("cold", clips[0], fresh=True)
        add("warm", clips[0], seed=SEEDS[1], fresh=True)
    elif what == "match":
        for case in clips:
            add(f"{case['id']}/author", case, arm="author")
            add(f"{case['id']}/ours", case)
            # The yardstick: how far the author's own graph moves on another seed.
            add(f"{case['id']}/author_other_seed", case, arm="author", seed=SEEDS[1])
    elif what == "wording":
        for case in pairs:
            add(f"{case['id']}/no_phrase", case)
            for person in case["people"]:
                for wording in WORDINGS:
                    add(f"{case['id']}/{person['id']}/{wording}", case, phrase=person["phrase"], wording=wording)
    elif what == "quick":
        for case in clips:
            add(f"{case['id']}/A_39_frames", case, frames=QUICK_FRAMES)
            add(f"{case['id']}/B_384_edge", case, edge=SHORT_EDGE)
            add(f"{case['id']}/full", case, frames=RULES.trained_max_frames)
    return jobs


def ready(lab, case, frames, edge):
    """The clip conformed once, at the canvas and rate both arms sample at, so
    that they read the same pixels. -> (name, width, height, frames)"""
    probe = lab.server.get_json("/continuity/probe", filename=case["clip"])
    if not probe.get("duration") or not probe.get("width"):
        fail(f"{case['clip']} is not a clip in ComfyUI's input folder"
             + (f": {probe['error']}" if probe.get("error") else "."))
    width, height, _, _ = canvas.canvas_from_image(probe["width"], probe["height"], edge, RULES)
    start = float(case.get("start") or 0)
    have = min(int((probe["duration"] - start) * RULES.fps + 0.01), frames)
    # Down to a length H3 generates: core's guide node cuts to it anyway, where
    # our pass pads, and the comparison is not about that.
    count = have - (have - RULES.frame_offset) % RULES.frame_step
    if count < QUICK_FRAMES:
        fail(f"{case['clip']} has only {have} frames after {start:g} s.")
    graph = {"p0-source": {"class_type": "ContinuitySwapSource", "inputs": {
                 "filename": case["clip"], "start": start, "end": start + count / RULES.fps,
                 "width": width, "height": height}},
             "p0-save": {"class_type": "MiniMaxH3Save", "inputs": {
                 "reel": ["p0-source", 0], "fps": 24.0, "crf": 10, "takes": "",
                 "filename_prefix": f"swap-phase0/ready/{case['id']}_{width}x{height}_{count}"}}}
    key = f"ready/{case['id']}/{width}x{height}/{count}"
    made = keep(lab, key, graph)
    return annotated(made["file"]), width, height, count


def keep(lab, key, graph, fresh=False):
    """The result of `graph`, rendered now or before. Two questions that need the
    same render share it; a measured one (`fresh`) is always its own."""
    bare = {i: {**n, "inputs": {k: v for k, v in n["inputs"].items() if k != "filename_prefix"}}
            for i, n in graph.items()}
    mark = hashlib.sha256(json.dumps(bare, sort_keys=True).encode()).hexdigest()
    held = lab.results.get(key)
    if held and held["graph"] == mark:
        return held
    same = None if fresh else next((r for r in lab.results.values() if r["graph"] == mark), None)
    lab.results[key] = {**same, "shared": True} if same else {**lab.render(graph), "graph": mark}
    lab.save()
    return lab.results[key]


def run(lab, flow, cases, what, limit):
    jobs = plan(cases, what)
    if not jobs:
        fail(f"cases.json has nothing for `{what}`.")
    for index, job in enumerate(jobs, 1):
        case = job["case"]
        name, width, height, count = ready(lab, case, job["frames"], job["edge"])
        job.update(ready=name, width=width, height=height, frames=count, picture=case["picture"])
        graph = getattr(flow, job["arm"])(job, f"swap-phase0/{job['key']}")
        before = lab.results.get(job["key"])
        if job["fresh"] and job["key"].endswith("/cold") and not before:
            lab.free()
        say(f"[{index}/{len(jobs)}] {job['key']}: {count} frames at {width}x{height}")
        result = keep(lab, job["key"], graph, job["fresh"])
        result.update(ready=name, width=width, height=height, frames=count, seed=job["seed"], prompt=job["prompt"])
        lab.save()
        if result is not before and not result.get("shared"):
            say(f"    {result['seconds']:.0f} s, {result['peak'] / 2**30:.1f} of {result['total'] / 2**30:.1f} GB in use at most")
            limit -= 1
            if not limit:
                say("stopping at --limit; run the same command to go on.")
                return


# ---- the report -------------------------------------------------------------


def fetch(lab, name):
    """A server file, in `phase0/files`. -> its path here"""
    bare, kind = name.rsplit(" [", 1)
    sub, _, filename = bare.rpartition("/")
    path = os.path.join(lab.folder, "files", *bare.split("/"))
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = lab.server.get("/view", filename=filename, subfolder=sub, type=kind.rstrip("]"))
        with open(path + ".tmp", "wb") as handle:
            handle.write(data)
        os.replace(path + ".tmp", path)
    return path


def frames_of(path, height=288):
    import av

    out = []
    with av.open(path) as container:
        for frame in container.decode(video=0):
            width = round(frame.width * height / frame.height / 2) * 2
            out.append(frame.reformat(width=width, height=height, format="rgb24").to_ndarray())
    return out


def compare(folder, name, rows):
    """`rows` of (label, path) as one picture and one clip, playing in step."""
    import av
    import numpy as np
    from PIL import Image, ImageDraw

    os.makedirs(os.path.join(folder, "sheets"), exist_ok=True)
    stem = os.path.join(folder, "sheets", name.replace("/", "_"))
    clips = [(label, frames_of(path)) for label, path in rows]

    def titled(label, array):
        image = Image.new("RGB", (array.shape[1], array.shape[0] + 16), "black")
        image.paste(Image.fromarray(array), (0, 16))
        ImageDraw.Draw(image).text((4, 2), label, fill="white")
        return np.asarray(image)

    # The moments the shortest one has, so that a column is one moment.
    shortest = min(len(frames) for _, frames in clips)
    at = [round(i * (shortest - 1) / 5) for i in range(6)]
    grid = [np.concatenate([titled(f"{label} · frame {i}", frames[i]) for i in at], axis=1) for label, frames in clips]
    wide = min(row.shape[1] for row in grid)
    Image.fromarray(np.concatenate([row[:, :wide] for row in grid])).save(stem + ".png")

    longest = max(len(frames) for _, frames in clips)
    with av.open(stem + ".mp4", "w") as out:
        stream = out.add_stream("libx264", rate=RULES.fps)
        for i in range(longest):
            picture = np.concatenate([titled(label, frames[min(i, len(frames) - 1)]) for label, frames in clips], axis=1)
            picture = np.ascontiguousarray(picture[:picture.shape[0] // 2 * 2, :picture.shape[1] // 2 * 2])
            if not i:
                context = stream.codec_context
                context.height, context.width, context.pix_fmt = *picture.shape[:2], "yuv420p"
                context.options = {"crf": "16"}
            for packet in stream.encode(av.VideoFrame.from_ndarray(picture, format="rgb24")):
                out.mux(packet)
        for packet in stream.encode():
            out.mux(packet)
    return os.path.relpath(stem, folder).replace(os.sep, "/")


def apart(one, other):
    """The mean difference of two clips' pixels, 0 to 255."""
    import numpy as np

    pairs = list(zip(frames_of(one), frames_of(other)))
    return sum(float(np.abs(a.astype(np.int16) - b).mean()) for a, b in pairs) / len(pairs)


def values(flow):
    lines = [f'"distill_strength": {flow.distill["strength"]!r},', '"row": {']
    lines += [f'    "{key}": {flow.row[key]!r},' for key in pkg.guidelora.ROW]
    return "\n".join([*lines, "},"])


def report(lab, flow, cases):
    done = lab.results
    here = lambda key: key in done
    path = lambda key: fetch(lab, annotated(done[key]["file"]))
    source = lambda key: fetch(lab, done[key]["ready"])
    out = ["# Swap, phase 0", "",
           "Judge the pictures by the clips in `sheets/`, not by the numbers. Fill in every "
           "**Your call**, and send this file back.", "",
           "## Which sampler, scheduler and shifts?", "",
           "Read out of the workflow's first pass:", "", "```python", values(flow), "```", ""]
    if not flow.shift_node:
        out += ["It has no shift node, so the shifts are the checkpoint's own.", ""]
    out += [f"- The author's graph differs from ours: {note}." for note in flow.notes]

    out += [*([""] if flow.notes else []), "## Does our pair match the author's workflow?", ""]
    for case in cases["clips"]:
        author, ours, other = (f"match/{case['id']}/{arm}" for arm in ("author", "ours", "author_other_seed"))
        if not all(map(here, (author, ours, other))):
            out.append(f"- {case['id']}: not finished. `run match`\n")
            continue
        sheet = compare(lab.folder, f"match/{case['id']}", [("source", source(author)), ("author", path(author)),
                        ("ours", path(ours)), ("author, other seed", path(other))])
        out += [f"### {case['id']}", "", f"![]({sheet}.png)", "", f"[Clip]({sheet}.mp4)", "",
                f"- Ours to the author's, same seed: {apart(path(author), path(ours)):.2f}",
                f"- The author's to itself on another seed: {apart(path(author), path(other)):.2f}",
                "- Both are mean pixel differences, 0 to 255. Ours should be well under the second.", "",
                "**Your call** (same / as good but different / worse): ", ""]

    out += ["## Which wording picks one of two people?", ""]
    for case in cases["two_people"]:
        base = f"wording/{case['id']}/no_phrase"
        if here(base):
            sheet = compare(lab.folder, base, [("source", source(base)), ("no phrase", path(base))])
            out += [f"### {case['id']}, no phrase", "", f"![]({sheet}.png)", "", f"[Clip]({sheet}.mp4)", "",
                    "**Your call** (who was replaced): ", ""]
        for person in case["people"]:
            keys = [(wording, f"wording/{case['id']}/{person['id']}/{wording}") for wording in WORDINGS]
            keys = [(wording, key) for wording, key in keys if here(key)]
            if not keys:
                out.append(f"- {case['id']}, {person['id']}: not finished. `run wording`\n")
                continue
            sheet = compare(lab.folder, f"wording/{case['id']}/{person['id']}",
                            [("source", source(keys[0][1])), *((wording, path(key)) for wording, key in keys)])
            out += [f"### {case['id']}: \"{person['phrase']}\"", "", f"![]({sheet}.png)", "", f"[Clip]({sheet}.mp4)",
                    "", "| Wording | In place of the template's words | Your call: right person / wrong one / both / neither |",
                    "|---|---|---|", *(f"| {wording} | `{WORDINGS[wording]}`"
                                       f"{', and for both of “the guide subject”' if wording == 'everywhere' else ''} | |"
                                       for wording, _ in keys), ""]

    out += ["## Which quick test predicts the full run?", ""]
    for case in cases["clips"]:
        a, b, full = (f"quick/{case['id']}/{arm}" for arm in ("A_39_frames", "B_384_edge", "full"))
        if not all(map(here, (a, b, full))):
            out.append(f"- {case['id']}: not finished. `run quick`\n")
            continue
        sheet = compare(lab.folder, f"quick/{case['id']}", [("source", source(full)), ("full", path(full)),
                        ("A: 39 frames", path(a)), ("B: 384 edge", path(b))])
        out += [f"### {case['id']}", "", f"![]({sheet}.png)", "", f"[Clip]({sheet}.mp4)", "",
                *(f"- {label}: {done[key]['frames']} frames at {done[key]['width']}x{done[key]['height']}, "
                  f"{done[key]['seconds']:.0f} s" for label, key in (("Full", full), ("A", a), ("B", b))), "",
                "**Your call** (A / B / unclear, which means B): ", ""]

    out += ["## Memory and time", ""]
    if here("cost/cold") and here("cost/warm"):
        rows = [("cold, models loaded from disk", done["cost/cold"]), ("warm", done["cost/warm"])]
        out += ["| Run | Frames | Size | Time | Card in use at most |", "|---|---|---|---|---|",
                *(f"| {label} | {r['frames']} | {r['width']}x{r['height']} | {r['seconds']:.0f} s | "
                  f"{r['peak'] / 2**30:.1f} of {r['total'] / 2**30:.1f} GB |" for label, r in rows), "",
                "Everything on the card, read twice a second, the desktop included. ComfyUI fills what is "
                "free, so on a bigger card this is more than it needs.", ""]
    else:
        out.append("Not finished. `run cost`")
    target = os.path.join(lab.folder, "report.md")
    with open(target, "w", encoding="utf-8") as handle:
        handle.write("\n".join(out).rstrip() + "\n")
    print(target)


# ---- the commands -----------------------------------------------------------

NODES = ("ContinuitySwapSource", "MiniMaxH3GuideModel", "MiniMaxH3GuidePass", "MiniMaxH3Save",
         "MiniMaxH3ReferenceToVideo", "MiniMaxH3AddGuide", "ImageFromBatch", "SaveVideo")
QUESTIONS = ("cost", "match", "wording", "quick")


def load_cases(folder):
    path = os.path.join(folder, "cases.json")
    try:
        with open(path, encoding="utf-8") as handle:
            cases = json.load(handle)
    except (OSError, ValueError) as problem:
        fail(f"could not read {path}: {problem}. `init` writes one to fill in.")
    cases.setdefault("clips", [])
    cases.setdefault("two_people", [])
    if not cases["clips"]:
        fail("cases.json needs at least one entry under clips.")
    everyone = cases["clips"] + cases["two_people"]
    for case in everyone:
        for key in ("id", "clip", "picture", "details"):
            if not str(case.get(key) or "").strip():
                fail(f"cases.json: {case.get('id') or 'a case'} has no {key}.")
        for name in [case["id"], *(p["id"] for p in case.get("people", []))]:
            if not re.fullmatch(r"\w+", name):
                fail(f"cases.json: the id {name!r} may only have letters, digits and underscores.")
    if len({case["id"] for case in everyone}) != len(everyone):
        fail("cases.json: every id has to be its own.")
    return cases


def check(lab, flow, cases):
    """Everything that can be found out without rendering."""
    missing = [name for name in NODES if name not in lab.server.get_json("/object_info")]
    if missing:
        fail(f"this ComfyUI has no {', '.join(missing)}. Is this branch of the pack installed there, "
             f"ComfyUI up to date, and was it restarted?")
    for case in cases["clips"] + cases["two_people"]:
        for key in ("clip", "picture"):
            if not lab.server.get_json("/continuity/probe", filename=case[key]).get("width"):
                fail(f"{case['id']}: {case[key]} is not in ComfyUI's input folder, or cannot be read.")
    print(values(flow))
    for note in flow.notes:
        print(f"note: {note}")
    for what in QUESTIONS:
        jobs = plan(cases, what)
        left = [job for job in jobs if job["key"] not in lab.results]
        print(f"{what}: {len(jobs)} renders, {len(left)} to go")
    used, total = lab.vram()
    print(f"card: {used / 2**30:.1f} of {total / 2**30:.1f} GB in use now")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("init", "check", "run", "report"))
    parser.add_argument("what", nargs="?", choices=QUESTIONS, help="which question to render for")
    parser.add_argument("--folder", default="phase0", help="where cases.json and the results are (default ./phase0)")
    parser.add_argument("--limit", type=int, default=0, metavar="N", help="stop after N new renders")
    parser.add_argument("--url", default=os.environ.get("COMFY_URL") or client.DEFAULT_URL,
                        help=f"the ComfyUI server (default $COMFY_URL or {client.DEFAULT_URL})")
    args = parser.parse_args()
    if (args.command == "run") != bool(args.what):
        parser.error("run takes one of: " + ", ".join(QUESTIONS))

    if args.command == "init":
        path = os.path.join(args.folder, "cases.json")
        if os.path.exists(path):
            fail(f"{path} is already there.")
        os.makedirs(args.folder, exist_ok=True)
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(EXAMPLE, handle, indent=2, ensure_ascii=False)
        print(path)
        return
    cases = load_cases(args.folder)
    flow = Workflow(os.path.join(args.folder, cases.get("workflow") or ""))
    lab = Lab(args.url, args.folder)
    if args.command == "check":
        check(lab, flow, cases)
    elif args.command == "run":
        run(lab, flow, cases, args.what, args.limit)
    else:
        report(lab, flow, cases)


if __name__ == "__main__":
    main()
