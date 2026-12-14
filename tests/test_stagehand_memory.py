"""Stagehand's memory (`creator/stagehand_memory.py`) and how it reaches the
prompt (`stagehand.prompt`, `_Session.memory`).

    python3 tests/test_stagehand_memory.py

No ComfyUI: the file is a temp folder, the families a stand-in, and the model
a function.
"""

import json
import os
import tempfile

import layout
from harness import check, passed

pkg = layout.load("prompting", "refine_remote", "stagehand_skills", "stagehand_memory", "stagehand")
memory, stagehand = pkg.stagehand_memory, pkg.stagehand
FAMILIES = {"h3": "MiniMax H3", "krea2": "Krea 2", "moss": "MOSS-Image"}
memory.known_families = lambda: dict(FAMILIES)


def refused(work):
    try:
        work()
    except ValueError as exc:
        return str(exc)
    return "taken"


with tempfile.TemporaryDirectory() as root:
    check("no file is empty and on", memory.load(root), {"version": 1, "enabled": True, "entries": []})

    a = memory.add("Frame is 16:9 unless the person says otherwise.", "general", "s-1", root)
    check("an id is m- and six hex", bool(memory._ID.fullmatch(a["id"])), True)
    check("general stays general", a["scope"], "general")
    check("the session is kept", a["session"], "s-1")
    b = memory.add("Wants   film grain\nand muted colour.", "krea2", "", root)
    check("a family id is stored as family:<id>", b["scope"], "family:krea2")
    check("whitespace is folded to one line", b["text"], "Wants film grain and muted colour.")
    check("family:<id> is taken as given", memory.add("Name the pose.", "family:moss", "", root)["scope"], "family:moss")
    check("ids are unique", len({entry["id"] for entry in memory.entries(root)}), 3)

    check("an unknown family is refused, listing the ones there are", refused(lambda: memory.add("x", "sdxl", "", root)),
          'the scope is "general" or a family id (h3, krea2, moss), not "sdxl"')
    check("empty text is refused", refused(lambda: memory.add("   ", "general", "", root)), "the memory has no text")
    check("long text is refused", refused(lambda: memory.add("x" * 301, "general", "", root)).startswith("a memory is one line"), True)
    check("a duplicate in the same scope is refused", refused(lambda: memory.add("frame is 16:9  unless the person says otherwise.", "general", "", root)),
          "that is already in memory")
    dup = memory.add("Frame is 16:9 unless the person says otherwise.", "h3", "", root)
    check("the same words in another scope are taken", dup["scope"], "family:h3")
    memory.remove(dup["id"], root)

    changed = memory.change(a["id"], "Frame is 16:9.", root)
    check("change rewrites the text", (changed["id"], changed["text"], changed["created"]), (a["id"], "Frame is 16:9.", a["created"]))
    check("an unknown id is refused", refused(lambda: memory.change("m-000000", "y", root)), 'there is no memory "m-000000"')

    gone = memory.remove(b["id"], root)
    check("remove returns the entry", gone["text"], "Wants film grain and muted colour.")
    check("and it is gone", [entry["id"] for entry in memory.entries(root)].count(b["id"]), 0)
    back = memory.restore(gone, root)
    check("restore puts it back with its id and dates", (back["id"], back["created"]), (gone["id"], gone["created"]))
    check("restoring twice is refused", refused(lambda: memory.restore(gone, root)), "that memory is already there")

    items = memory.entries(root)
    text = memory.block(items, "krea2")
    check("the block leads with how to read it", text.startswith(memory.LEAD), True)
    check("general entries come first, by id", f"General:\n- [{a['id']}] Frame is 16:9." in text, True)
    check("the family's own follow under its label", f"Krea 2:\n- [{b['id']}] Wants film grain and muted colour." in text, True)
    check("another family's are left out", "Name the pose." in text, False)
    check("no family: general only", "Krea 2" in memory.block(items, None), False)
    check("nothing to say is nothing", memory.block([], "krea2"), "")
    only = [entry for entry in items if entry["scope"] == "family:moss"]
    check("a family alone, without general", memory.block(only, "moss").split("\n\n")[1:], [f"MOSS-Image:\n- [{only[0]['id']}] Name the pose."])

    check("off: nothing is taken into a conversation", (memory.set_enabled(False, root), memory.snapshot(root)), (False, []))
    check("off: saving is refused", refused(lambda: memory.add("z", "general", "", root)), "the person has switched memory off")
    check("off: the entries stay", len(memory.entries(root)), 3)
    memory.set_enabled(True, root)
    check("on again: they are taken", len(memory.snapshot(root)), 3)

    # Full: the cap counts general plus the heaviest family.
    memory.TOKENS_MAX = memory.size(memory.entries(root), "krea2") // 1 + 10
    check("over the cap is refused, saying what to do", refused(lambda: memory.add("y" * 200, "krea2", "", root)).startswith("memory is full"), True)
    check("a small one still fits", memory.add("Short.", "h3", "", root)["scope"], "family:h3")
    memory.TOKENS_MAX = 1500

    path = os.path.join(root, "memory.json")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("{ not json")
    check("an unreadable file reads as empty", memory.entries(root), [])
    check("and is moved aside, not overwritten", os.path.exists(path + ".bad"), True)

# The prompt: after the card, taken once per conversation.
SAY = {"choices": [{"message": {"role": "assistant", "content": "yes"}, "finish_reason": "stop"}]}
asked = []


def ask(model, messages, tools, **_):
    asked.append(messages[0]["content"])
    return SAY


with tempfile.TemporaryDirectory() as root:
    said = [{"role": "user", "content": "a pier"}]
    stagehand.turn("mem-a", "big", said, [], 0, root=root, ask=ask)
    check("no memory: the system text is the prompt alone", asked[-1], stagehand.system())
    entry = memory.add("Frame is 16:9.", "general", "", root)
    stagehand.turn("mem-a", "big", said + [SAY["choices"][0]["message"], {"role": "user", "content": "again"}], [], 2, root=root, ask=ask)
    check("saved mid-conversation: not in this conversation's front", asked[-1], stagehand.system())
    stagehand.turn("mem-b", "big", said, [], 0, root=root, ask=ask)
    check("a new conversation carries it", asked[-1], f"{stagehand.system()}\n\n{memory.block([entry], None)}")
    memory.add("Muted colour.", "krea2", "", root)
    stagehand.turn("mem-c", "big", said, [], 0, root=root, ask=ask, family="krea2")
    front = asked[-1]
    check("the family's entries come with that family", "Krea 2:\n- [" in front, True)
    check("after the card, when the family has one", front.index(memory.LEAD) > len(stagehand.system()) and
          (not pkg.stagehand_skills.card("krea2") or front.index(pkg.stagehand_skills.card("krea2")) < front.index(memory.LEAD)), True)
    memory.remove(entry["id"], root)
    stagehand.turn("mem-c", "big", said + [SAY["choices"][0]["message"], {"role": "user", "content": "again"}], [], 2, root=root, ask=ask, family="krea2")
    check("removed mid-conversation: the front holds still", asked[-1], front)
    with open(os.path.join(root, "mem-c", "log.jsonl"), encoding="utf-8") as handle:
        logged = [json.loads(line) for line in handle if '"tools"' in line]
    check("the log writes down the system text it ran with", logged[0]["system"], front)

passed("Stagehand keeps what it learns about the person, and it reaches the next conversation")
