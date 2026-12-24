"""Stagehand's model skills (`creator/stagehand_skills.py`): the active family's
light card goes after the system prompt and swaps with the family, a family
without one changes nothing, `load_model_skill` answers from the folders on
disk, and an edit counts from the next exchange.

    python3 tests/test_stagehand_skills.py

No ComfyUI: the skills are read from a temp folder, and the model is a function.
"""

import glob
import os
import re
import tempfile

import layout
from harness import check, passed

pkg = layout.load("prompting", "refine_remote", "stagehand_skills", "stagehand", "crop", "dataset", "dataset_look")
skills, stagehand = pkg.stagehand_skills, pkg.stagehand
SHIPPED = skills.ROOT
HEADINGS = ["## Form", "## Required", "## Pitfalls", "## Load heavy when"]


def write(root, family, level, text):
    os.makedirs(os.path.join(root, family), exist_ok=True)
    with open(os.path.join(root, family, f"{level}.md"), "w", encoding="utf-8") as handle:
        handle.write(text)


def refused(work):
    try:
        work()
    except ValueError as exc:
        return str(exc)
    return "taken"


STUB = "# Stub (light)\n" + "\n".join(HEADINGS) + "\n"

with tempfile.TemporaryDirectory() as root:
    skills.ROOT = root
    write(root, "alpha", "light", "# Alpha (light)\n## Form\nProse.\n")
    write(root, "alpha", "heavy", "# Alpha (heavy)\nThe long form.\n")
    write(root, "beta", "heavy", "# Beta (heavy)\nOnly heavy.\n")
    write(root, "gamma", "light", STUB)      # headings only: not written yet
    write(root, "gamma", "heavy", "# Gamma (heavy)\n")
    os.makedirs(os.path.join(root, "delta"))  # a folder with nothing in it

    check("families come from the folders that hold a written file", skills.families(), ["alpha", "beta"])
    check("a file with only headings counts as missing", skills.read("gamma", "light"), "")
    check("light reads the file", skills.load("alpha", "light"), "# Alpha (light)\n## Form\nProse.")
    check("heavy reads the file", skills.load("alpha", "heavy"), "# Alpha (heavy)\nThe long form.")
    check("an unknown family lists the ones there are", refused(lambda: skills.load("omega", "light")),
          'no skill files for "omega". Families with skills: alpha, beta')
    check("a stub family is unknown too", refused(lambda: skills.load("gamma", "heavy")).startswith('no skill files for "gamma"'), True)
    check("a missing level says which exists", refused(lambda: skills.load("beta", "light")), "beta has no light skill; it has heavy")
    check("a bad level is refused", refused(lambda: skills.load("alpha", "medium")), 'level must be "light" or "heavy", not "medium"')
    check("no path is built from a family that is not a folder", refused(lambda: skills.load("../alpha", "light")).startswith("no skill files"), True)

    card = skills.card("alpha")
    check("the card names the family, holds the file, and points at the tool",
          (card.startswith("The person's model is alpha."), "Prose." in card, card.endswith("and the cards of beta.")), (True, True, True))
    check("no card for a family with only heavy", skills.card("beta"), "")
    check("no card for a stub", skills.card("gamma"), "")
    check("no card for no family", skills.card(None), "")

    # The pre-stage: an image family on screen, the film's video family beside it.
    both = skills.card("alpha", film="omega")
    check("a film family without a card leaves the still card alone", both, card)
    write(root, "epsilon", "light", "# Epsilon (light)\n## Form\nShot texts.\n")
    both = skills.card("alpha", film="epsilon")
    check("both cards go in, the still one first, each saying what it is for",
          (both.index("Prose.") < both.index("Shot texts."), "Use this card for pictures" in both,
           "Use this card for shot texts" in both, both.endswith("heavy version of alpha or epsilon, and the cards of beta.")),
          (True, True, True, True))
    check("the same family twice is one card", skills.card("alpha", film="alpha"), skills.card("alpha"))
    movie = skills.card("gamma", film="epsilon")
    check("a still family without a card still sends the film's",
          ("Shot texts." in movie, "pictures" in movie, movie.endswith("heavy version of epsilon, and the cards of alpha, beta.")), (True, False, True))
    check("the film's card alone where no screen family is known", "Shot texts." in skills.card(None, film="epsilon"), True)
    check("prompt carries both", stagehand.prompt("alpha", film="epsilon"), f"{stagehand.system()}\n\n{both}")
    os.remove(os.path.join(root, "epsilon", "light.md"))
    os.rmdir(os.path.join(root, "epsilon"))

    base = stagehand.system()
    check("the prompt alone with no family", stagehand.prompt(None), base)
    check("the prompt alone for a family with no card", (stagehand.prompt("gamma"), stagehand.prompt("omega")), (base, base))
    check("the card after the prompt for one with a card", stagehand.prompt("alpha"), f"{base}\n\n{card}")

    write(root, "alpha", "light", "# Alpha (light)\n## Form\nTags now.\n")
    check("an edit counts on the next read", "Tags now." in stagehand.prompt("alpha"), True)
    write(root, "gamma", "light", "# Gamma (light)\n## Form\nWritten.\n")
    check("a stub filled in starts to count", ("Written." in stagehand.prompt("gamma"), "gamma" in skills.families()), (True, True))

    # The Dataset bench has a prompt of its own, and the card of the captions it shows.
    here = stagehand.prompt(room="dataset", shown="moss")
    check("the bench's prompt is in place of the node's", (here.startswith(stagehand.room_prompt()), base in here), (True, False))
    check("with the card of the model shown", pkg.dataset_look.prompt("models/moss.md") in here, True)
    check("and none for a model there is not", stagehand.prompt(room="dataset", shown="../h3"), stagehand.room_prompt())

    # Whole exchanges: what the server is sent as the system message.
    systems = []

    def ask(model, messages, tools, **_):
        systems.append(messages[0]["content"])
        return {"choices": [{"message": {"role": "assistant", "content": "yes"}, "finish_reason": "stop"}]}

    said = [{"role": "user", "content": "a street"}]
    with tempfile.TemporaryDirectory() as logs:
        stagehand.turn("2026-sk", "m", said, [], 0, root=logs, ask=ask, family="alpha")
        stagehand.turn("2026-sk", "m", said, [], 1, root=logs, ask=ask, family="beta")
        stagehand.turn("2026-sk", "m", said, [], 1, root=logs, ask=ask)
        check("the active family's card is sent, and swaps with the family",
              ["Tags now." in systems[0], systems[1], systems[2]], [True, base, base])
        write(root, "epsilon", "light", "# Epsilon (light)\n## Form\nShot texts.\n")
        stagehand.turn("2026-sm", "m", said, [], 0, root=logs, ask=ask, family="alpha", film="epsilon")
        check("an exchange on the pre-stage sends the film's card too", ("Tags now." in systems[-1], "Shot texts." in systems[-1]), (True, True))
        os.remove(os.path.join(root, "epsilon", "light.md"))
        os.rmdir(os.path.join(root, "epsilon"))
        written = []
        stagehand.turn("2026-sf", "m", said, [], 0, root=logs, ask=ask, family="alpha", fenced=True,
                       write=lambda system, turns: written.append(system) or '```json\n{"say": "Done."}\n```')
        check("the fenced form carries the card too", "Tags now." in written[0], True)
        import json
        with open(os.path.join(logs, "2026-sk", "log.jsonl"), encoding="utf-8") as handle:
            logged = [json.loads(line) for line in handle if '"kind": "tools"' in line]
        check("the log writes the system text down again when it changes",
              ["Tags now." in entry["system"] for entry in logged], [True, False])

# What the pack ships: a folder for every family in the registry, and every
# light card in the four headings, in order.
declared = sorted(re.search(r'^ID = "([^"]+)"', open(path, encoding="utf-8").read(), re.MULTILINE).group(1)
                  for path in glob.glob(os.path.join(layout.PY_ROOT, "families", "*", "declare.py")))
shipped = sorted(name for name in os.listdir(SHIPPED) if os.path.isdir(os.path.join(SHIPPED, name)))
check("a skill folder for every family, named by its registry id", shipped, declared)
for family in shipped:
    path = os.path.join(SHIPPED, family, "light.md")
    if not os.path.exists(path):
        continue
    with open(path, encoding="utf-8") as handle:
        lines = [line.strip() for line in handle if line.startswith("#")]
    check(f"{family}'s card has the four sections in order",
          (bool(re.fullmatch(r"# .+ \(light\)", lines[0] if lines else "")), [line for line in lines if line.startswith("## ")]),
          (True, HEADINGS))

passed("Stagehand's model skills swap with the family and are read from disk")
