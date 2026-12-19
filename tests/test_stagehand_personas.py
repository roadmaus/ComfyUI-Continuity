"""Stagehand's personas (`creator/stagehand_personas.py`): the four that ship,
the person's own, which one is attached, and how one reaches the prompt and
has memory of its own (`stagehand.prompt`, `stagehand_memory`).

    python3 tests/test_stagehand_personas.py

No ComfyUI: the file is a temp folder, the families a stand-in, and the model
a function.
"""

import json
import os
import tempfile

import layout
from harness import check, passed

pkg = layout.load("prompting", "refine_remote", "stagehand_skills", "stagehand_personas", "stagehand_memory", "stagehand")
personas, memory, stagehand = pkg.stagehand_personas, pkg.stagehand_memory, pkg.stagehand
memory.known_families = lambda: {"h3": "MiniMax H3", "krea2": "Krea 2"}


def refused(work):
    try:
        work()
    except ValueError as exc:
        return str(exc)
    return "taken"


with tempfile.TemporaryDirectory() as root:
    state = personas.state(root)
    check("four ship", [row["id"] for row in state["personas"]], ["vera", "marcus", "ines", "jun"])
    check("each with a card, a kit of its own and what it judges by",
          all(row["card"] and row["kit"] and row["judges"] and row["judging"] and row["origin"] == "builtin" for row in state["personas"]), True)
    check("every shipped persona fits the limits", [refused(lambda row=row: personas.save(dict(row, name=row["name"] + " 2"), root)) for row in state["personas"]],
          ["taken"] * 4)
    for row in personas.state(root)["personas"][4:]:
        personas.remove(row["id"], root)
    check("none is attached at first", state["attached"], "")

    # One of the person's own.
    made = personas.save({"name": "Odile Brandt", "role": "night photographer", "card": "You shoot after dark.",
                          "kit": "- 28mm lens\n\n• tripod\nISO 3200 film"}, root)
    check("its id is its name, folded", made["id"], "odile-brandt")
    check("a kit given as text is its lines, without their dashes", made["kit"], ["28mm lens", "tripod", "ISO 3200 film"])
    check("it is the person's, and judges unless told not to", (made["origin"], made["judging"], made["edited"]), ("user", True, False))
    check("it is listed after the ones that ship", [row["id"] for row in personas.state(root)["personas"]][-1], "odile-brandt")
    check("no name is refused", refused(lambda: personas.save({"card": "x"}, root)), "the persona has no name")
    check("no card is refused", refused(lambda: personas.save({"name": "Nobody"}, root)), "the persona has no card")
    check("a name taken is refused", refused(lambda: personas.save({"name": "vera", "card": "x"}, root)), 'there is a persona called "vera" already')
    check("a long card is refused", refused(lambda: personas.save({"name": "Long", "card": "x" * 2401}, root)).startswith("the card holds at most 2400"), True)
    check("a kit of too many lines is refused", refused(lambda: personas.save({"name": "Heavy", "card": "x", "kit": ["a"] * 11}, root)).startswith("a kit holds at most 10"), True)
    changed = personas.save({"kit": ["50mm lens"], "judging": False}, root, ident="odile-brandt")
    check("a change gives only what changes", (changed["name"], changed["kit"], changed["judging"], changed["created"]),
          ("Odile Brandt", ["50mm lens"], False, made["created"]))
    check("one made by Stagehand says so", personas.save({"name": "Tomas", "card": "x"}, root, origin="stagehand")["origin"], "stagehand")
    check("an unknown id is refused", refused(lambda: personas.save({"name": "x"}, root, ident="nobody")), 'there is no persona "nobody"')

    # A shipped one, edited and put back.
    edited = personas.save({"kit": ["A phone"]}, root, ident="vera")
    check("an edited shipped persona keeps its id and place", (edited["id"], edited["origin"], edited["edited"], edited["kit"]), ("vera", "builtin", True, ["A phone"]))
    check("and the rest of it", edited["card"].startswith("You photograph people where they are"), True)
    check("it is still first", personas.state(root)["personas"][0]["kit"], ["A phone"])
    back = personas.remove("vera", root)
    check("removing it puts the shipped one back", (back["removed"], back["persona"]["edited"], back["persona"]["kit"][0][:16]), (False, False, "35mm rangefinder"))
    check("one as it ships cannot be deleted", refused(lambda: personas.remove("vera", root)), "a persona that ships cannot be deleted; detach it instead")

    # Attached.
    check("attaching is kept", (personas.attach("odile-brandt", root), personas.state(root)["attached"]), ("odile-brandt", "odile-brandt"))
    check("nobody cannot be attached", refused(lambda: personas.attach("nobody", root)), 'there is no persona "nobody"')
    check("deleting the one attached detaches it", (personas.remove("odile-brandt", root)["removed"], personas.state(root)["attached"]), (True, ""))
    check("and none is attached with an empty id", (personas.attach("jun", root), personas.attach("", root), personas.state(root)["attached"]), ("jun", "", ""))
    check("find gives one, or None", (personas.find("ines", root)["name"], personas.find("nobody", root), personas.find(None, root)), ("Ines", None, None))
    check("known is id to name", personas.known(root)["marcus"], "Marcus")

    with open(os.path.join(root, "personas.json"), "w", encoding="utf-8") as handle:
        handle.write("{ not json")
    check("an unreadable file leaves the ones that ship", len(personas.state(root)["personas"]), 4)
    check("and is moved aside", os.path.exists(os.path.join(root, "personas.json.bad")), True)

# The block that goes into the prompt.
with tempfile.TemporaryDirectory() as root:
    jun = personas.find("jun", root)
    text = personas.block(jun)
    check("it says who Stagehand works as", text.startswith("For this conversation you work as Jun, genre and music-video director."), True)
    check("the card, the kit and what they judge by follow", text.index(jun["card"]) < text.index("Your kit.") < text.index(f"- {jun['kit'][0]}")
          < text.index("What you judge a result by:") < text.index("As Jun, this changes what is said above:"), True)
    check("it writes freely and judges", "You write freely." in text and "You say what you think of a result" in text, True)
    check("and still makes nothing unasked", "only when the person asks for it" in text and "the person decides" in text, True)
    bare = personas.block({"name": "Ana", "role": "", "card": "You draw.", "kit": [], "judges": ""})
    check("no role, kit or judging words: no empty sections", ("you work as Ana." in bare, "Your kit" in bare, "judge a result by:" in bare), (True, False, False))
    judge = personas.judge_system(jun, clip=True, language="German")
    check("the judge's text names them, the clip and the language", (judge.startswith("You are Jun, genre"), "a clip that was made for you" in judge, judge.endswith("Write in German.")), (True, True, True))

    # Memory of its own.
    general = memory.add("Frame is 16:9.", "general", "", root)
    theirs = memory.add("No lens flares on faces.", "persona:jun", "", root)
    other = memory.add("Always overcast.", "persona:vera", "", root)
    check("a persona's scope is kept as given", theirs["scope"], "persona:jun")
    check("a persona there is none of is refused", refused(lambda: memory.add("x", "persona:nobody", "", root)), 'there is no persona "nobody"')
    items = memory.entries(root)
    shown = memory.block(items, None, persona=jun)
    check("its entries follow under its name", shown.endswith(f"As Jun:\n- [{theirs['id']}] No lens flares on faces."), True)
    check("another persona's are left out", "Always overcast." in shown, False)
    check("without a persona none of theirs are in", "As Jun" in memory.block(items, None), False)
    check("the meter counts the heaviest persona", memory.used(items) >= memory.size(items, None, persona=jun), True)
    check("restore takes a persona's entry back", memory.restore(memory.remove(other["id"], root), root)["scope"], "persona:vera")
    check("a deleted persona's memory goes with it", (memory.drop_scope("persona:vera", root), [entry["id"] for entry in memory.entries(root)]),
          (1, [general["id"], theirs["id"]]))

    # The prompt of an exchange.
    asked = []
    SAY = {"choices": [{"message": {"role": "assistant", "content": "yes"}, "finish_reason": "stop"}]}

    def ask(model, messages, tools, **_):
        asked.append(messages[0]["content"])
        return SAY

    said = [{"role": "user", "content": "a pier"}]
    stagehand.turn("per-a", "big", said, [], 0, root=root, ask=ask, persona="jun")
    front = asked[-1]
    check("the persona follows the prompt, and its memory the general one",
          front.index(stagehand.system()) < front.index("you work as Jun") < front.index(memory.LEAD) < front.index("General:") < front.index("As Jun:"), True)
    personas.save({"kit": ["A drone"]}, root, ident="jun")
    stagehand.turn("per-a", "big", said + [SAY["choices"][0]["message"], {"role": "user", "content": "again"}], [], 2, root=root, ask=ask, persona="jun")
    check("an edit counts from the next message", "- A drone" in asked[-1] and "anamorphic lenses" not in asked[-1].split("Your kit.")[1].split("What you judge")[0], True)
    stagehand.turn("per-a", "big", said + [SAY["choices"][0]["message"], {"role": "user", "content": "again"}] * 2, [], 4, root=root, ask=ask)
    check("detached: the prompt and the general memory alone", asked[-1], f"{stagehand.system()}\n\n{memory.block([general], None)}")
    stagehand.turn("per-b", "big", said, [], 0, root=root, ask=ask, persona="nobody")
    check("a persona that is gone is an exchange without one", "you work as" in asked[-1], False)
    with open(os.path.join(root, "per-a", "log.jsonl"), encoding="utf-8") as handle:
        logged = [line for line in map(json.loads, handle) if line["kind"] == "tools"]
    check("the log writes the system text down again when the persona changes", len(logged), 3)

passed("Stagehand works as a persona, with its kit, its judgement and its own memory")
