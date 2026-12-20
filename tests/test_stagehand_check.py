"""What Stagehand's questions and checks say (web/creator/stagehandcheck.js).

The words go to the model, so they are held here: how `ask_person`'s arguments
are read, what a check's findings become, and what the person is asked after one
that failed. Needs `node`; skips without it.
"""

import json
import os
import shutil
import subprocess
import sys

from harness import check

if not shutil.which("node"):
    print("skipped: node is not installed")
    sys.exit(0)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODULE = os.path.join(ROOT, "web", "creator", "stagehandcheck.js")


def run(expression):
    script = (f"const c = await import({json.dumps('file://' + MODULE)});\n"
              f"let out; try {{ out = {expression}; }} catch (e) {{ out = {{ error: e.message }}; }}\n"
              "console.log(JSON.stringify(out));")
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
    return json.loads(done.stdout)


read = run('c.readQuestions({ question: "Which light?", options: ["Dawn", "Dusk", "Something else"], multiple: true })')
check("one question without its list, options as words, `multiple`, and no Other of the model's",
      [read[0]["question"], [o["label"] for o in read[0]["options"]], read[0]["several"]],
      ["Which light?", ["Dawn", "Dusk"], True])
check("a question with one option is refused",
      run('c.readQuestions({ questions: [{ question: "Which?", options: ["This"] }] })'),
      {"error": "question 1 needs 2 to 4 options"})
check("the answer in words",
      run('c.answeredText([{ question: "Which?" }, { question: "Why?" }], [{ chosen: ["A", "B"] }, { typed: "no reason" }])'),
      'Which? They chose "A" and "B".\nWhy? They wrote: "no reason".')

found = {"checked": True, "passed": False,
         "asked": [{"what": "a cup", "found": "no", "where": "table"}, {"what": "a hat", "found": "unsure"}],
         "same": [], "faults": [{"what": "six fingers", "obvious": True}, {"what": "soft ear", "obvious": False}]}
check("a failed check, in the model's words",
      run(f'c.checkedText("p1", {json.dumps(found)})'),
      "p1: Asked for and not there: a cup (table). Faults: six fingers. Could not tell: whether a hat; soft ear.")
check("an unchecked thing is not called good",
      run('c.checkedText("p1", { checked: false, why: "cut off" })'),
      "p1 was not checked (cut off). Say so, and do not say whether it is good.")
question = run(f'c.checkQuestion([{{ name: "p1", found: {json.dumps(found)} }}])')
check("the person chooses between the faults, or keeping it",
      [o["label"] for o in question["options"]], ["Missing: a cup", "six fingers", "Keep it as it is"])
check("nothing failed, nothing asked", run('c.checkQuestion([{ name: "p1", found: { checked: true, passed: true } }])'), None)
check("keeping it makes nothing again",
      run(f'c.checkChoice({json.dumps(question)}, {{ chosen: ["Keep it as it is"] }}).fix'), False)
check("a choice is what is to be done",
      run(f'c.checkChoice({json.dumps(question)}, {{ chosen: ["six fingers"] }}).text'),
      'The person saw this and chose: "six fingers". Do that and nothing else.')

# ---- a persona's opinion ---------------------------------------------------------

again = {"name": "Vera", "says": "She is posing.", "again": True, "change": "catch her mid-step, looking away"}
keep = {"name": "Vera", "says": "That is a moment.", "again": False, "change": ""}
check("an opinion is the model's own second look",
      run(f'c.opinionText("p1", {json.dumps(again)})'),
      'What you, as Vera, thought of p1 on a second look: "She is posing." '
      "You would make it again: catch her mid-step, looking away.")
check("one it would keep says so", run(f'c.opinionText("p1", {json.dumps(keep)})').endswith('"That is a moment." You would keep it.'), True)
check("one that failed gives no opinion",
      run('c.opinionText("p1", { name: "Vera", failed: "cut off" })'),
      "You could not look at p1 again as Vera (cut off). Say so, and give no opinion of it.")
check("no opinion is no words", run('c.opinionText("p1", undefined)'), "")
skipped = {"checked": False, "skipped": True, "opinion": again}
proposed = run(f'c.checkQuestion([{{ name: "p1", found: {json.dumps(skipped)} }}])')
check("what the persona would change is put to the person, who can keep it",
      [proposed["question"], [(o["label"], o["detail"]) for o in proposed["options"]]],
      ["Make p1 again?", [("catch her mid-step, looking away", "Vera would change this"), ("Keep it as it is", "")]])
both = run(f'c.checkQuestion([{{ name: "p1", found: {json.dumps({**found, "opinion": again})} }}])')
check("with faults too, the persona's change comes first",
      [both["question"], [o["label"] for o in both["options"]]],
      ["What should be fixed in p1?", ["catch her mid-step, looking away", "Missing: a cup", "six fingers", "Keep it as it is"]])
check("a persona that would keep it asks nothing",
      run(f'c.checkQuestion([{{ name: "p1", found: {json.dumps({"checked": False, "skipped": True, "opinion": keep})} }}])'), None)
check("choosing its change is what is to be done",
      run(f'c.checkChoice({json.dumps(proposed)}, {{ chosen: ["catch her mid-step, looking away"] }}).text'),
      'The person saw this and chose: "catch her mid-step, looking away". Do that and nothing else.')

