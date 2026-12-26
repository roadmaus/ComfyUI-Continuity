"""A caption written from facts, and what makes one stale.

    python3 tests/test_dataset_write.py

No model and no pictures: `ask` is a list of replies. What is held is what the
model is told for each model and kind of set, that a reply it got wrong is
asked for once more with the reason, that what it gets wrong about spaces is
put right, and which changes make a caption stale. The checks run on the same
set, since staleness is one of them.
"""

import copy
import json
import re

import layout
from harness import FAILURES, check, passed

pkg = layout.load("prompting", "crop", "dataset", "dataset_look", "dataset_write", "dataset_checks")
dataset, writer, checks, refine = pkg.dataset, pkg.dataset_write, pkg.dataset_checks, pkg.prompting


def file(ident, **more):
    return {"id": ident, "file": f"{ident}.mp4", "kind": "video", "trim": {"start": 1, "end": 5}, "frame": "g1", **more}


def document(**more):
    return dataset.clean({"name": "Mara", "teaches": "people", "trainer": "fizgig",
                          "subjects": [{"id": "s1", "name": "Mara", "word": "zwxem", "class": "woman"},
                                       {"id": "s2", "name": "Teo", "word": "gwelt", "class": "man"}],
                          "frames": [{"id": "g1", "name": "Mara", "subjects": ["s1"]}],
                          "files": [file("f1"), file("f2")], **more})


SEEN = {"people": [{"subject": "s1", "looks": "", "hair": "a short dark bob", "wears": "a grey suit", "does": "strides left to right",
                    "where": "centre", "face": "profile", "mouth_moves": [[0.4, 1.9]]}],
        "things": [], "happens": [{"at": 0.5, "what": "she raises a paper"}], "cuts": [], "place": "an office", "background": "windows",
        "text": [], "camera": {"framing": "full length", "angle": "side view", "move": "tracks with her"}, "light": "warm",
        "look": "colour photograph", "unsure": []}
FACTS = {"seen": SEEN, "of": {"trim": {"start": 1.0, "end": 5.0}, "crop": None, "seconds": 8.0, "rate": 24.0},
         "still": {"at": 2.5, "shows": "Mid-stride beside a window.", "blurred": False}}


def reply(*parts, **more):
    return json.dumps({"parts": [{"part": part, "text": text} for part, text in parts], **more})


GOOD = reply(("who", "{s1} with a short dark bob "), ("does", ", mid-stride ,"), ("where", "beside a  window.."), ("light", ". Warm light. "))


def ask(*replies):
    asks = []

    def one(system, content, schema, tokens):
        asks.append((system, content[0]["text"], schema))
        return replies[len(asks) - 1]
    one.asks = asks
    return one


doc = document()
f1 = doc["files"][0]

# ---- what each model is told -------------------------------------------------

one = ask(GOOD)
caption = writer.write(doc, f1, "h3", FACTS, one)
system, told, schema = one.asks[0]
check("spaces and stops are put right", "".join(text for _, text in caption["parts"]), "{s1} with a short dark bob, mid-stride, beside a window. Warm light.")
check("H3 is told what happens and what the camera does", ("she raises a paper" in told, "tracks with her" in told), (True, True))
check("who is in it goes by token, and no name is told", ("In it: {s1}, a woman." in told, "Mara" in told), (True, False))
noted = document(notes=[{"id": "n1", "text": "Mara is left-handed.", "on": None}])
check("unless somebody uses it", "Mara means {s1}." in writer.message(noted, f1, writer.basis(noted, f1, "h3", FACTS)), True)
check("the prompt is the model's and the set's", ("MiniMax H3" in system, "teaches the model people" in system), (True, True))
one = ask(GOOD)
krea = writer.write(doc, f1, "krea2", FACTS, one)
told, schema = one.asks[0][1:]
check("a picture model is told of the still alone", ("Mid-stride beside a window." in told, "raises a paper" in told, "tracks" in told, "left to right" in told),
      (True, False, False, False))
check("and has no part for sound", "sound" in json.dumps(schema), False)
one = ask(reply(("who", "{s1} waves.")))
writer.write(document(teaches="style"), f1, "moss", FACTS, one)
check("a style set is not told how it is made", "colour photograph" in one.asks[0][1], False)
three = document(lengths={"moss": "three"})
one = ask(reply(("who", "{s1} waves."), shorter=[[{"part": "who", "text": "{s1} waves"}]] * 2))
check("three lengths are three captions", len(writer.write(three, f1, "moss", FACTS, one)["shorter"]), 2)
heard = document(files=[file("f1", heard={"words": [{"text": "We land at six."}]}), file("f2", mute=True, heard={"music": "a waltz"})])
check("what is heard is told, unless it is muted", ["heard" in writer.basis(heard, row, "h3", FACTS) for row in heard["files"]], [True, False])
HEARD = lambda **row: {"listened": {"trim": {"start": 1.0, "end": 5.0}}, "heard": {"words": [{"text": "We land at six.", "who": "s1", **row}], "voices": []}}
known = {**FACTS, **HEARD(sure=False)}
check("the writer is told whose words they are, and not that they are in doubt", writer.basis(doc, f1, "h3", known)["heard"]["words"], [{"text": "We land at six.", "who": "{s1}"}])
check("a new trim is not what was listened to", "heard" in writer.basis(doc, {**f1, "trim": {"start": 2.0, "end": 5.0}}, "h3", known), False)
voice = document(files=[file("f1", kind="audio")])
one = ask(reply(("sound", "{s1} says in a low voice"), ("words", ", saying \"We land at six.\"")))
spoken = writer.write(voice, voice["files"][0], "h3", {key: known[key] for key in ("listened", "heard")}, one)
check("a recording is written from what is heard alone", ("WHAT IS SEEN" in one.asks[0][1], "spoken by: {s1}" in one.asks[0][1], [part for part, _ in spoken["parts"]]),
      (False, True, ["sound", "words"]))
good = copy.deepcopy(doc)
good["files"][1].update(approved=True, captions={"h3": {"parts": [["who", "{s1} at a desk"]], "by": "hand"}})
check("a good example goes along", "{s1} at a desk" in writer.message(good, f1, writer.basis(good, f1, "h3", FACTS)), True)

# ---- what somebody always looks like -----------------------------------------

plain = writer.basis(doc, f1, "h3", FACTS)
check("nothing settled is nothing in what a caption hangs on", "traits" in plain, False)
settled = copy.deepcopy(doc)
settled["subjects"][0]["traits"], settled["subjects"][1]["traits"] = "pale skin, short dark hair", "tanned skin"
held = writer.basis(settled, f1, "h3", FACTS)
check("only those in the file", held["traits"], {"s1": "pale skin, short dark hair"})
check("the writer is told, by token", "What {s1} always looks like, as far as it can be seen here: pale skin, short dark hair." in writer.message(settled, f1, held), True)
check("a caption from before it was settled is stale", writer.fingerprint(held) == writer.fingerprint(plain), False)
crowd = document(files=[file(f"c{at}") for at in range(100)])
many = {f"c{at}": {"seen": {"people": [{"subject": "s1", "looks": f"look {at}", "hair": ""}, {"subject": "", "looks": "a stranger"}]}} for at in range(100)}
rows = writer.described(crowd, many, "s1")
check("a large set is told of in part, spread over it, and of nobody else", (len(rows), rows[0], rows[-1]), (40, "look 0", "look 97"))
one = ask(json.dumps({"age": "", "skin": "pale skin.", "hair": " short dark hair"}))
check("it is one line of what was agreed on", writer.settle(crowd, crowd["subjects"][0], many, one), "pale skin, short dark hair")
try:
    writer.settle(doc, doc["subjects"][0], {"f1": FACTS}, ask())
    FAILURES.append("one file was enough to settle somebody's looks")
except ValueError:
    pass
check("none, an empty one and one there is are three things", [one["traits"] for one in dataset.clean({"subjects": [{"id": "s1"}, {"id": "s2", "traits": ""}, {"id": "s3", "traits": "pale  skin"}]})["subjects"]],
      [None, "", "pale skin"])

# ---- a reply that is wrong ---------------------------------------------------

for label, bad, reason in (
        ("the dots of the shape", reply(("who", "{s1} with ...")), "were copied"), ("no token", reply(("who", "A woman waves")), "does not use the token {s1}"),
        ("a stranger's token", reply(("who", "{s1} and {s2}")), "not in this file: {s2}"), ("an unknown part", reply(("mood", "{s1} sad")), "no part called"),
        ("prose", "She waves.", "JSON")):
    one = ask(bad, GOOD)
    check(f"{label} is asked for once more", writer.write(doc, f1, "h3", FACTS, one)["by"], "stagehand")
    check(f"{label}: with the reason", reason in one.asks[1][1], True)
try:
    writer.write(doc, f1, "h3", FACTS, ask("no", "no"))
    FAILURES.append("two bad replies were kept")
except refine.RefineError:
    pass
named = writer.write(doc, f1, "h3", FACTS, ask(reply(("who", "Mara with a bob"), ("cam", "side view"), ("light", "Warm light"))))
check("a name becomes its token, and what stands apart is set apart", dataset.caption_text(named["parts"], []), "{s1} with a bob, side view. Warm light.")
made_up = writer.write(doc, f1, "h3", FACTS, ask(reply(("who", "{s1} waves."), ("words", 'saying "Hello."'))))
check("words nobody heard are left out", made_up["parts"], [["who", "{s1} waves."]])

# ---- what makes a caption stale ----------------------------------------------

f1["captions"] = {"h3": caption, "krea2": krea}
stale = lambda model="h3", facts=FACTS, **more: writer.stale({**doc, **more}, {**f1, **more.pop("file", {})}, model, facts)
other = [{**row} for row in doc["subjects"]]
other[0].update(word="vorlk", name="Mara K", **{"class": "engineer"})
check("nothing changed", (stale(), stale("krea2")), (False, False))
check("a new trigger word, name or class", stale(subjects=other), False)
check("a good example", writer.stale({**doc, "files": good["files"]}, {**f1, "approved": True}, "h3", FACTS), False)
check("a rule", stale(rules={"who": "Hair every time."}), True)
check("a rule about sound, for a picture model", (stale(rules={"sound": "Rain."}), stale("krea2", rules={"sound": "Rain."})), (True, False))
check("a note", stale(notes=[{"on": None, "text": "At night."}]), True)
check("a note on a part of the file says which", pkg.dataset_write._notes({"notes": [{"on": {"file": "f1", "area": [0, 0, 0.3, 0.3]}, "text": "Not Mara."}]}, {"id": "f1", "frame": None}),
      ["About the upper left part of the picture: Not Mara."])
check("who is in it", stale(frames=[{"id": "g1", "subjects": ["s1", "s2"]}]), True)
check("other facts", stale(facts={**FACTS, "seen": {**SEEN, "light": "blue"}}), True)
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
one = ask(GOOD)
again = writer.write(put, right, "h3", FACTS, one)
check("the writer is told what was put right, after the facts", one.asks[0][1].index("wears: a red coat") > one.asks[0][1].index("a grey suit"), True)
check("and what to leave out", "- light: nothing is said about it" in one.asks[0][1], True)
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
    "unsure": (doc, {"facts": {"f1": {**FACTS, "seen": {**SEEN, "unsure": ["which is Mara"]}}}}),
    "doubted": (document(files=[file("f1", captions={"h3": {"parts": [["who", "{s1} waves"]], "by": "stagehand", "checked": {"wrong": {"wears": "a red coat"}}}})]), {}),
    "cut": (doc, {"facts": {"f1": {**FACTS, "seen": {**SEEN, "cuts": [2.0]}}}}),
    "slow": (doc, {"facts": {"f1": {**FACTS, "of": {**FACTS["of"], "rate": 15.0}}}}),
    "blurred": (doc, {"facts": {"f1": {**FACTS, "still": {**FACTS["still"], "blurred": True}}}}),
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
seen_to = document(files=[written("{s1} waves", approved=True)])
check("what the person has called good is not in doubt", "unsure" in {row for row, _ in found(seen_to, CASES["unsure"][1]["facts"])}, False)
good_one = copy.deepcopy(CASES["doubted"][0])
good_one["files"][0]["approved"] = True
check("nor is what a comparison doubted", "doubted" in {row for row, _ in found(good_one)}, False)
check("a full fine-tune asks for no trigger word", "no_word" in {row for row, _ in found(document(teaches="everything", subjects=[{"id": "s1", "name": "A"}]))}, False)
check("what stops an export comes first", [row["stop"] for row in checks.run(doc, {}, ["f1"])][:1], [True])

with open(layout.js("datasetchecks.js"), encoding="utf-8") as handle:
    table = handle.read()
check("the bench has a sentence for each", [name for name in checks.CHECKS if not re.search(rf"^  {name}:", table, re.M)], [])

passed("captions are written from the facts, and go stale with them")
