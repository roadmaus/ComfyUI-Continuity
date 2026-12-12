# Stagehand model skills: high-level spec

## Problem

Stagehand writes and rewrites prompts well mechanically, but the prompts it produces for a given model are usually poor. The cause is missing knowledge, not model quality: Stagehand is never told how the target model family wants to be prompted.

## Goal

Give Stagehand short, per-family prompting guidance ("model skills") in two weights:

- **light**: a short card, always in context for the active family. Enough for a detailed natural-language prompt, which covers most requests.
- **heavy**: the complex prompt structure and special cases. Loaded only on demand through a tool.

## Scope of this task

Build the mechanism only: file layout, loading, context injection, and the tool.

**Do not write any prompting guidance.** The content of the skill files is authored by the maintainer after live testing against each model. Create stub files that contain the section headings and nothing else. Do not fill them from your own knowledge of the models, and do not add example prompts anywhere.

## File layout

One folder per model family, two files each:

```
skills/
  h3/
    light.md
    heavy.md
  ideogram/
    light.md
    heavy.md
```

- Folder names use the same family identifiers Continuity already uses internally. Find the existing family registry and reuse its keys; do not introduce a second naming scheme.
- Put the `skills/` folder wherever it fits the existing repo structure best, and say where you put it.
- A family may have only `light.md`, or no skill files at all.

## Light file format

Every `light.md` has the same four sections, in this order:

```
# <Family> (light)
## Form
## Required
## Pitfalls
## Load heavy when
```

- **Form**: prose or tags, length, language.
- **Required**: what every prompt for this family must contain.
- **Pitfalls**: what the model ignores or gets wrong.
- **Load heavy when**: one or two sentences telling Stagehand when the heavy version is worth loading.

`heavy.md` is free-form.

Rule for both files: describe structure and requirements, never include a finished example prompt. Models copy from examples.

## Behaviour

### Automatic injection of the light card

- When Stagehand's context is assembled, append the `light.md` of the currently active family.
- When the active family changes, the injected card changes with it.
- If the active family has no `light.md`, inject nothing. Stagehand then behaves exactly as it does today.

### Tool

```
load_model_skill(family, level)
  family: one of the families that have skill files
  level:  "light" | "heavy"
```

- Returns the content of the requested file as text.
- `light` exists so Stagehand can fetch the card of a family that is not currently active. The active family's card is already in context.
- Unknown family: return an error that lists the available families.
- Requested level missing for that family: say so plainly, and say which level does exist.
- The list of valid families is derived from the folders on disk, not hard-coded.

### Reading from disk

Read skill files from disk at the moment they are needed (on injection and on each tool call), not once at startup. The maintainer will edit these files while testing live, and edits must take effect without restarting ComfyUI.

## Constraints

- Stagehand runs on both local models and API models. The mechanism must work the same for both.
- Local models have small context windows, so the light card must stay cheap. Nothing beyond the one active card is injected automatically.
- No change to how Stagehand works for families without skill files.

## Done when

1. Switching the active family swaps the injected light card.
2. `load_model_skill` returns light and heavy files for any family that has them.
3. Editing a skill file on disk changes what Stagehand sees on the next turn, without a restart.
4. A family with no skill files works exactly as before.
5. Stub files exist for the families Continuity supports, containing headings only.

## Open questions (ask the maintainer, do not decide alone)

- What should happen with local models that do not support tool calls? Without the tool they can never reach the heavy version.
- Should users be able to add or override skill files of their own, outside the pack folder?
- Should the UI show which skill is currently loaded?
