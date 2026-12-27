"""A caption written from its file, and what makes one stale.

    python3 tests/test_dataset_write.py

No model and no pictures: `ask` is a list of replies. What is held is what the
model is told for each model and kind of set, how trigger words and what is heard
get into what it answers, and which changes make a caption stale. The checks run on the same
set, since staleness is one of them.
"""

import copy
import json
import re

import layout
from harness import FAILURES, check, passed

pkg = layout.load("prompting", "crop", "dataset", "dataset_instruct", "dataset_look", "dataset_write", "dataset_checks")
dataset, writer, checks, refine = pkg.dataset, pkg.dataset_write, pkg.dataset_checks, pkg.prompting


def file(ident, **more):
    return {"id": ident, "file": f"{ident}.mp4", "kind": "video", "trim": {"start": 1, "end": 5}, "frame": "g1", **more}


def document(**more):
    return dataset.clean({"name": "Mara", "teaches": "people", "trainer": "fizgig",
                          "subjects": [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"},
                                       {"id": "s2", "name": "Teo", "word": "gwelt", "class": "man"}],
                          "frames": [{"id": "g1", "name": "Mara", "subjects": ["s1"]}],
                          "files": [file("f1"), file("f2")], **more})


FACTS = {"v": 2, "of": {"stamp": [1, 1], "trim": {"start": 1.0, "end": 5.0}, "crop": None, "seconds": 8.0, "rate": 24.0}, "cuts": [], "still": {"at": 2.5, "choices": [2.5]}}
instruct = pkg.dataset_instruct


def ask(*replies):
    asks = []

    def one(system, content, schema, tokens):
        asks.append((system, content, schema))
        return replies[min(len(asks), len(replies)) - 1]
    one.asks = asks
    one.told = lambda at=0: asks[at][1][-1]["text"]
    return one


def written_as(reply, held=None, model="krea2", facts=FACTS, **more):
    held = held or doc
    made = writer.write(held, held["files"][0], model, facts, ask(reply), **more)
    return dataset.caption_text(made["parts"], held["subjects"])


doc = document()
f1 = doc["files"][0]
PICTURE = {"type": "image_url", "image_url": {"url": "data:,"}}

# ---- what is asked -----------------------------------------------------------

one = ask("This image shows a woman in a red coat.")
caption = writer.write(doc, f1, "h3", FACTS, one, [PICTURE] * 8, 8)
system, content, schema = one.asks[0]
check("one request, with the file in it and no form to fill in", (len(one.asks), system, content[:8], schema), (1, "", [PICTURE] * 8, None))
check("a clip is said to be one", one.told().startswith("These 8 pictures are frames from one video clip"), True)
one_clip = ask("A woman waits.")
writer.write(doc, f1, "h3", FACTS, one_clip, [PICTURE], "video")
check("a clip that is watched is said to be one, not frames", (one_clip.told().startswith("This is one video clip"), "frames" in one_clip.told()), (True, False))
check("the instruction is Fizgig's, word for word", instruct.TASKS["training"] in one.told(), True)
check("somebody alone is what it begins with, and no name is told", ("The subject is a woman." in one.told(), "Mara" in one.told()), (True, False))
check("it is kept in one piece, behind the token and without a preamble", caption["parts"], [["whole", "{s1}, a woman in a red coat."]])
krea = writer.write(doc, f1, "krea2", FACTS, ask("A woman waits."), [PICTURE])
check("each set and model has a usual way", [instruct.usual(*pair) for pair in (("people", "krea2"), ("people", "moss"), ("style", "moss"), ("action", "h3"), ("everything", "h3"))],
      ["training", "exhaustive", "style", "concept", "everything"])
jump = document(teaches="action", rules={"does": "jumps over a chair."})
check("an action is asked for in its own words", writer.instruction(jump, "h3").startswith("Every image in this set shows jumps over a chair. Write"), True)
own = document(asks={"krea2": {"task": "short"}, "moss": {"text": "Say  what is there."}, "h3": {"task": "poem"}})
check("the person's choice and words are kept, and nothing that is no task", own["asks"], {"krea2": {"task": "short"}, "moss": {"text": "Say what is there."}})
check("and are what is sent", (writer.instruction(own, "krea2") == instruct.TASKS["short"], writer.instruction(own, "moss")), (True, "Say what is there."))
ruled = document(rules={"who": "Hair every time.", "sound": "Rain."}, notes=[{"id": "n1", "text": "At night.", "on": None}])
told = writer.message(ruled, f1, writer.basis(ruled, f1, "h3", FACTS), "Write.")
check("rules and notes go along, but none for what is heard", ("- who: Hair every time." in told, "- At night." in told, "Rain" in told), (True, True, False))
good = copy.deepcopy(doc)
good["files"][1].update(approved=True, captions={"h3": {"parts": [["whole", "{s1}, a woman at a desk. {s1} waits."], ["words", ' saying "Hello."']], "by": "hand"}})
check("a good example goes along without tokens or speech", writer.examples(good, f1, "h3"), ["A woman at a desk. the woman waits."])

# ---- what comes back ---------------------------------------------------------

for label, reply, want in (
        ("a preamble", "In this image, we see a woman waiting.", "zwxem, a woman waiting."), ("a label and quotes", 'Caption: "A woman waits."', "zwxem, a woman waits."),
        ("what she is, said with more", "A young tall woman waits", "zwxem, a young tall woman waits."), ("another word for her", "Someone waits.", "zwxem, a woman, Someone waits."),
        ("her name, which the notes may use", "Mara waits.", "zwxem, a woman waits."), ("braces", "{s2} A woman waits.", "zwxem, a woman, s2 A woman waits.")):
    check(label, written_as(reply), want)
check("a style's trigger word leads", written_as("A boat on a lake.", document(teaches="style", subjects=[{"id": "s1", "name": "Ink", "word": "zwxem"}])), "zwxem, a boat on a lake.")
check("nobody in it, no token", written_as("A dog runs.", document(files=[file("f1", frame=None)])), "A dog runs.")
both = document(frames=[{"id": "g1", "name": "Both", "subjects": ["s1", "s2"]}])
one = ask("A woman and Teo wait.", "Mara stands beside Teo.")
pair = writer.write(both, both["files"][0], "krea2", FACTS, one, [PICTURE])
check("several are told by name", "In it are Mara, a woman and Teo, a man." in one.told(), True)
check("somebody left out is asked for once more", (len(one.asks), "has to name Mara." in one.told(1)), (2, True))
check("and each name is a token", (pair["parts"], dataset.caption_text(pair["parts"], both["subjects"])), ([["whole", "{s1} stands beside {s2}."]], "zwxem, a woman stands beside gwelt, a man."))
one = ask("Two people wait.")
check("left out twice it is kept, and the checks say so", (writer.write(both, both["files"][0], "krea2", FACTS, one)["parts"][0][1], len(one.asks)), ("Two people wait.", 2))
try:
    writer.write(doc, f1, "h3", FACTS, ask(" "))
    FAILURES.append("an empty reply was kept")
except refine.RefineError:
    pass
three = document(lengths={"moss": "three"})
one = ask("A woman waits.")
check("three lengths are three requests", (len(writer.write(three, f1, "moss", FACTS, one)["shorter"]), len(one.asks), instruct.TASKS["short"] in one.told(2)), (2, 3, True))

# ---- a caption changed or corrected ------------------------------------------

standing = {**f1, "captions": {"h3": {"parts": [["whole", "{s1}, a woman in a red coat."], ["sound", " Rain."]], "by": "stagehand"}}}
one = ask("A woman in a blue coat.")
revised = writer.write(doc, standing, "h3", FACTS, one, [PICTURE], revise=True)
check("revising hands the caption over as it reads", 'correct it: "A woman in a red coat."' in one.told(), True)
check("and the answer takes its place", revised["parts"][0][1], "{s1}, a woman in a blue coat.")
one = ask("A woman limps.")
writer.write(doc, standing, "h3", FACTS, one, [PICTURE], asked="say that she limps")
check("a change is asked for in the caption as it stands", ('now: "A woman in a red coat."' in one.told(), "say that she limps" in one.told()), (True, True))
one = ask("A woman limps.")
writer.write(doc, f1, "h3", FACTS, one, [PICTURE], asked="say that she limps")
check("or beside the instruction where there is none", "The person also asks: say that she limps" in one.told(), True)

# ---- what is heard -----------------------------------------------------------

heard = document(files=[file("f1", heard={"words": [{"text": "We land at six."}]}), file("f2", mute=True, heard={"music": "a waltz"})])
check("what is heard is told, unless it is muted", ["heard" in writer.basis(heard, row, "h3", FACTS) for row in heard["files"]], [True, False])
check("and never for a picture model", "heard" in writer.basis(heard, heard["files"][0], "krea2", FACTS), False)
HEARD = lambda **row: {"listened": {"trim": {"start": 1.0, "end": 5.0}}, "heard": {"words": [{"text": "We land at six.", "who": "s1", "start": 1.0, "end": 2.0, **row}],
                                                                                   "voices": [{"voice": "a woman, low and calm", "who": "s1", "start": 1.0, "end": 2.0}], "sounds": [{"what": "Heels on a floor"}], "music": "a waltz"}}
known = {**FACTS, **HEARD(sure=False)}
check("the writer is not told that they are in doubt", "sure" in writer.basis(doc, f1, "h3", known)["heard"]["words"][0], False)
check("a new trim is not what was listened to", "heard" in writer.basis(doc, {**f1, "trim": {"start": 2.0, "end": 5.0}}, "h3", known), False)
one = ask("A woman lands a plane.")
said = writer.write(doc, f1, "h3", known, one, [PICTURE] * 8, 8)
check("it is put behind the caption by code, word for word", dataset.caption_text(said["parts"], doc["subjects"]),
      'zwxem, a woman lands a plane. zwxem speaks, with the voice of a woman, low and calm, saying "We land at six.". Heels on a floor. Music: a waltz.'.replace('six.".', 'six."'))
check("the model is told it, with nobody's token, to see the clip by",
      ('The woman speaks, with the voice of a woman, low and calm, saying "We land at six."' in one.told(), "Heels on a floor." in one.told(), "Do not quote" in one.told(), "{s1}" in one.told()),
      (True, True, True, False))
deaf = [ask("A woman."), ask("A woman."), ask("A woman.")]
writer.write(doc, f1, "h3", FACTS, deaf[0], [PICTURE] * 8, 8)
writer.write(doc, {**f1, "mute": True}, "h3", known, deaf[1], [PICTURE] * 8, 8)
writer.write(doc, f1, "krea2", known, deaf[2], [PICTURE])
check("and nothing where nobody listened, the clip is muted or the model trains on a still", ["is heard in it" in row.told() for row in deaf], [False] * 3)
voice = document(files=[file("f1", kind="audio")])
silent = ask()
spoken = writer.write(voice, voice["files"][0], "h3", {key: known[key] for key in ("listened", "heard")}, silent)
check("a recording needs no model", (silent.asks, dataset.caption_text(spoken["parts"][:2], voice["subjects"])),
      ([], 'zwxem, a woman speaking, with the voice of a woman, low and calm, saying "We land at six."'))

# ---- what makes a caption stale ----------------------------------------------

f1["captions"] = {"h3": caption, "krea2": krea}
stale = lambda model="h3", facts=FACTS, **more: writer.stale({**doc, **more}, {**f1, **more.pop("file", {})}, model, facts)
other = [{**row} for row in doc["subjects"]]
other[0].update(word="vorlk", name="Mara K", **{"class": "engineer"})
check("nothing changed", (stale(), stale("krea2")), (False, False))
check("a new trigger word, name or class", stale(subjects=other), False)
check("a good example", writer.stale({**doc, "files": good["files"]}, {**f1, "approved": True}, "h3", FACTS), False)
check("a rule", stale(rules={"who": "Hair every time."}), True)
check("a rule about sound, which code puts in", (stale(rules={"sound": "Rain."}), stale("krea2", rules={"sound": "Rain."})), (False, False))
check("another way of asking, for its model only", (stale(asks={"h3": {"task": "short"}}), stale("krea2", asks={"h3": {"task": "short"}})), (True, False))
check("a note", stale(notes=[{"on": None, "text": "At night."}]), True)
check("a note on a part of the file says which", pkg.dataset_write._notes({"notes": [{"on": {"file": "f1", "area": [0, 0, 0.3, 0.3]}, "text": "Not Mara."}]}, {"id": "f1", "frame": None}),
      ["About the upper left part of the picture: Not Mara."])
check("who is in it", stale(frames=[{"id": "g1", "subjects": ["s1", "s2"]}]), True)
check("something heard since", stale(facts=known), True)
moved = {**f1, "still": {"at": 4.0, "by": "hand"}}
check("another still, for the picture models only", [writer.stale(doc, moved, model, FACTS) for model in ("h3", "krea2")], [False, True])
check("more lengths wanted", stale("krea2", lengths={"krea2": "two"}), True)
check("one by hand is the person's", writer.stale(doc, {**f1, "captions": {"h3": {**caption, "by": "hand", "from": "x"}}}, "h3", FACTS), False)

# ---- what was put right ------------------------------------------------------

put = dataset.clean({**doc, "files": [{**f1, "captions": {"h3": {**caption, "checked": {"wrong": {"where": "a yard", "mood": "x"}},
                                                               "fixed": {"parts": {"wears": "a red coat", "light": ""}, "trim": f1["trim"], "crop": None, "still": 2.5}}}}]})
right = put["files"][0]
right["captions"]["krea2"] = {**krea, "fixed": right["captions"]["h3"]["fixed"]}
check("what a comparison found is kept, by the parts there are", right["captions"]["h3"]["checked"], {"wrong": {"where": "a yard"}})
one = ask("A woman waits.")
again = writer.write(put, right, "h3", FACTS, one)
check("the writer is told what was put right, and what to leave out", ("- wears: a red coat" in one.told(), "- light: say nothing about it" in one.told()), (True, True))
check("the caption that replaces it carries it on, and has not been compared", (again["fixed"], "checked" in again), (right["captions"]["h3"]["fixed"], False))
check("putting a caption right makes nothing stale", writer.stale(put, right, "h3", FACTS), False)
check("it holds for this trim, crop and still", [bool(writer.corrected({**right, **more}, model, FACTS)) for more, model in (
    ({}, "krea2"), ({"trim": {"start": 2.0, "end": 5.0}}, "h3"), ({"crop": {"x": 0, "y": 0, "w": 0.5, "h": 1}}, "h3"),
    ({"still": {"at": 4.0, "by": "hand"}}, "krea2"), ({"still": {"at": 4.0, "by": "hand"}}, "h3"))], [True, False, False, False, True])

# ---- the checks --------------------------------------------------------------


def found(doc, facts=None, **more):
    return {(row["check"], row.get("model")): row for row in checks.run(doc, facts or {}, **more)}


def written(text, model="krea2", **more):
    return file("f1", captions={model: {"parts": [["who", text]], "by": "hand"}}, **more)


rows = found(doc, {"f1": FACTS})
check("a file without a caption stops the export", (rows["no_caption", "h3"]["files"], rows["no_caption", "h3"]["stop"]), (["f2"], True))
check("a set in order says nothing more than that Isolation has few photos to go by", {name for name, _ in rows}, {"no_caption", "no_photos", "few_photos"})
CASES = {
    "no_word": (document(subjects=[{"id": "s1", "name": "Mara"}]), {}),
    "same_word": (document(subjects=[{"id": "s1", "name": "A", "word": "zwxem"}, {"id": "s2", "name": "B", "word": "Zwxem"}]), {}),
    "near_words": (document(subjects=[{"id": "s1", "name": "A", "word": "zwxem"}, {"id": "s2", "name": "B", "word": "zolk"}]), {}),
    "word_qr": (document(subjects=[{"id": "s1", "name": "A", "word": "qrxt"}]), {}),
    "word_real": (document(subjects=[{"id": "s1", "name": "Marek", "word": "marek"}]), {}),
    "word_shape": (document(subjects=[{"id": "s1", "name": "A", "word": "zora"}]), {}),
    "gone": (doc, {"gone": ["f1"]}),
    "mask_lost": (doc, {"masks": {"f1": "lost"}}),
    "mask_blank": (doc, {"masks": {"f1": "blank"}}),
    "look_again": (doc, {"facts": {"f1": FACTS}, "changed": ["f1"]}),
    "too_short": (document(files=[file("f1", trim={"start": 1, "end": 1.1})]), {}),
    "short_voice": (document(files=[file("f1", kind="audio", trim={"start": 1, "end": 1.5})]), {}),
    "check_words": (doc, {"facts": {"f1": {**FACTS, **HEARD(sure=False)}}}),
    "whose_voice": (doc, {"facts": {"f1": {**FACTS, **HEARD(unclear=True)}}}),
    "no_still": (document(files=[written("{s1} waves")]), {}),
    "too_long": (document(files=[file("f1", trim={"start": 1, "end": 9})]), {}),
    "doubted": (document(files=[file("f1", captions={"h3": {"parts": [["who", "{s1} waves"]], "by": "stagehand", "checked": {"wrong": {"wears": "a red coat"}}}})]), {}),
    "cut": (doc, {"facts": {"f1": {**FACTS, "cuts": [2.0]}}}),
    "slow": (doc, {"facts": {"f1": {**FACTS, "of": {**FACTS["of"], "rate": 15.0}}}}),
    **{name: (document(files=[file("f1", kind="image")]), {"measured": {"f1": {"width": 2000, "height": 2000, "sharp": 0.8, "light": 200, "white": 0, "rest": 120, **poor}}})
       for name, poor in {"small": {"width": 600, "height": 600}, "soft": {"sharp": 0.1}, "dark": {"light": 30}, "burnt": {"white": 0.5, "rest": 230}, "blocky": {"quality": 20}}.items()},
    "isolation": (document(isolation={"h3": True}), {}),
    **{name: (document(models=["krea2"], **more), {}) for name, more in {
        "many_people": {"subjects": [{"id": f"s{n}", "name": str(n), "word": "zwxem", "class": "man"} for n in range(5)]},
        "no_class": {"subjects": [{"id": "s1", "name": "A", "word": "zwxem"}, {"id": "s2", "name": "B", "word": "gwelt", "class": "man"}]},
        "odd_class": {"subjects": [{"id": "s1", "name": "A", "word": "zwxem", "class": "robot"}, {"id": "s2", "name": "B", "word": "gwelt", "class": "man"}]},
        "no_photos": {}, "few_photos": {}, "shared_faces": {"frames": [{"id": "g1", "name": "Both", "subjects": ["s1", "s2"]}]}, "nobody": {"files": [file("f1", frame=None)]}}.items()},
    "stranger": (document(files=[written("{s1} and gwelt")]), {}),
    "not_named": (document(files=[written("A woman waves")]), {}),
    "style_words": (document(teaches="style", files=[written("{s1}, a watercolour of a boat")]), {}),
    "other_words": (document(teaches="action", rules={"does": "Jumps over a chair."}, files=[written("{s1} leaps over a chair")]), {}),
    "moving_words": (document(files=[written("{s1} turns, then leaves")]), {}),
    "stale": (document(rules={"who": "Hair."}, files=[file("f1", captions={"h3": caption})]), {"facts": {"f1": FACTS}}),
    "no_caption": (doc, {}),
}
check("every check has a case here", sorted(CASES), sorted(checks.CHECKS))
for name, (held, given) in CASES.items():
    check(f"the check {name}", name in {row for row, _ in found(held, **given)}, True)
APART = {"many_people", "no_class", "odd_class", "no_photos", "few_photos", "nobody", "isolation"}
check("one person, or no Isolation, is told nothing about it", [APART & {name for name, _ in found(document(models=["krea2"], **more))} for more in (
    {"subjects": [{"id": "s1", "name": "A", "word": "zwxem", "class": "robot"}]}, {"trainer": "ai-toolkit"}, {"isolation": {"krea2": False}})], [set()] * 3)
crops = [file(f"c{n}", kind="image", face=True) for n in range(16)]
both = [{"id": "g1", "name": "Mara", "subjects": ["s1"]}, {"id": "g2", "name": "Both", "subjects": ["s1", "s2"]}]
for count, wanted in ((15, True), (16, False)):
    check(f"with {count} face crops, shared pictures are {'' if wanted else 'not '}a danger", "shared_faces" in {name for name, _ in found(
        document(models=["krea2"], frames=both, files=[*crops[:count], file("f1", kind="image", frame="g2")]))}, wanted)
good_one = copy.deepcopy(CASES["doubted"][0])
good_one["files"][0]["approved"] = True
check("what the person has called good is not in doubt", "doubted" in {row for row, _ in found(good_one)}, False)
check("a full fine-tune asks for no trigger word", "no_word" in {row for row, _ in found(document(teaches="everything", subjects=[{"id": "s1", "name": "A"}]))}, False)
check("what stops an export comes first", [row["stop"] for row in checks.run(doc, {}, ["f1"])][:1], [True])

with open(layout.js("datasetchecks.js"), encoding="utf-8") as handle:
    table = handle.read()
check("the bench has a sentence for each", [name for name in checks.CHECKS if not re.search(rf"^  {name}:", table, re.M)], [])

passed("captions are written from their files, and go stale with what they were asked for")
