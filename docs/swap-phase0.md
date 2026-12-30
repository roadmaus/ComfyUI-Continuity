# Measuring the character swap (phase 0)

The bench runs on the author's settings, and none of this is needed to use it. These are
the questions about quality, time and memory that need the weights and a GPU
(`specs/continuity-swap-bench-spec.md`, §3). `tools/swap_phase0.py` gets them from
your ComfyUI. You bring clips and look at the results; it does the rest.

## Before you start

1. Put this branch in `ComfyUI/custom_nodes`, update ComfyUI, and restart it.
2. Have the files the author's page lists: the H3 Ref2VA checkpoint, the text
   encoder and the video VAE, and in `models/loras` both
   `minimax_h3_character_swap_v1.1_ref2va_fro` and
   `minimax_h3_dmd_ref2va_8step_turbo_pruned`.
3. Open the author's `minimax_h3_character_swap_workflow_native_nodes_v1.1.json` in
   ComfyUI and pick your model files in its loaders. Change nothing else. Save it with
   **File > Export (API)**.

## Set it up

Run everything from this repository's folder, with ComfyUI's own Python. If ComfyUI is
not at `http://127.0.0.1:8188`, add `--url`.

```bash
python tools/swap_phase0.py init
```

That writes `phase0/cases.json`. Put the exported workflow beside it as
`native_v1.1_api.json`, put your clips and pictures in ComfyUI's `input` folder, and
fill in the file:

- `clips`: three clips with one person, one continuous shot each. Make at least one
  longer than 6 seconds, or the quick test has no longer run to be held against.
- `two_people`: clips with two people. The spec asks for one with them left and right,
  one with them front and back, and one with both dressed alike. Under `people`, a
  phrase for each: what sets them apart, clothing before pose.
- `details`: who is in the picture, from head to foot, separated by commas. The gender
  first, no article, no full stop.
- `start`: where in the clip to begin, in seconds.

Then check it. This takes seconds and renders nothing:

```bash
python tools/swap_phase0.py check
```

It prints the sampler settings it read from the workflow, anything the author's graph
does that ours does not, and how many renders each question takes.

## Run it

Start with this one. It is two renders, and tells you how long one takes on your card:

```bash
python tools/swap_phase0.py run cost
```

Then the others, in any order:

```bash
python tools/swap_phase0.py run match
```

```bash
python tools/swap_phase0.py run quick
```

```bash
python tools/swap_phase0.py run wording
```

With three clips of each kind that is 9, 9 and 21 renders. Finished renders are kept,
so you can stop with Ctrl+C and run the same command again; a render already on the
queue finishes there. `--limit 3` stops after three new ones. Leave the card alone
during `run cost`, because its memory number counts everything on it.

## Look at it

```bash
python tools/swap_phase0.py report
```

That writes `phase0/report.md`, and a clip and a sheet for every comparison in
`phase0/sheets`. Watch the clips, fill in each **Your call**, and send the report back.
It works on unfinished runs too.

The answers go into §3 of the spec, and into the recipe in `creator/families/h3/swap.py`
where they say to change it.
