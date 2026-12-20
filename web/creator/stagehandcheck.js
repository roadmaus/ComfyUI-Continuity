// What Stagehand's questions and checks say, to its model and to the person.
//
// Two things stop a message and put a choice in front of somebody: the model's
// own `ask_person`, and the app's question after a check found something wrong
// (`creator/stagehand_review.py`). The second is asked here, by the app, rather
// than left to the model: told to ask, a model will sometimes retake or praise
// its work anyway. Everything in this file is words in and words out, with
// nothing imported, so it can be read by a test under node.

const MOST_QUESTIONS = 4, MOST_OPTIONS = 4;
/** An option a model adds for what the card always has. */
const OTHER = /^(other|something else|none of (these|the above))\b/i;

const clip = (words, most) => {
  const text = String(words ?? "").replace(/\s+/g, " ").trim();
  return text.length > most ? `${text.slice(0, most - 1)}…` : text;
};

/** `ask_person`'s arguments as the card draws them, read tolerantly: one
 *  question given without its list, options given as plain words, `multiple`
 *  for `several`. Throws the sentence the model is answered with. */
export function readQuestions(args) {
  let given = args?.questions ?? (args?.question !== undefined ? [args] : null);
  if (given && !Array.isArray(given)) given = [given];
  if (!given?.length) throw new Error("questions is missing: give at least one question with its options");
  return given.slice(0, MOST_QUESTIONS).map((one, at) => {
    const question = clip(typeof one === "string" ? one : one?.question, 300);
    if (!question) throw new Error(`question ${at + 1} has no words`);
    const options = (Array.isArray(one?.options) ? one.options : []).map((option) => (typeof option === "string" ? { label: option } : option))
      .map((option) => ({ label: clip(option?.label, 80), detail: clip(option?.detail ?? option?.description, 200), picture: String(option?.picture ?? "").trim() }))
      .filter((option) => option.label && !OTHER.test(option.label))
      .slice(0, MOST_OPTIONS);
    if (options.length < 2) throw new Error(`question ${at + 1} needs 2 to ${MOST_OPTIONS} options`);
    return { question, options, several: [one.several, one.multiple, one.multi, one.multiSelect].some((flag) => flag === true) };
  });
}

/** One question's answer in words: what was chosen, and anything typed. */
export function answerWords({ chosen = [], typed = "" }) {
  const picked = chosen.map((label) => `"${label}"`).join(" and ");
  const own = String(typed).trim();
  return [picked, own && `${picked ? "and wrote" : "wrote"}: "${own}"`].filter(Boolean).join(" ") || "nothing";
}

/** What `ask_person` is answered with. */
export function answeredText(questions, answers) {
  const lines = questions.map((one, at) => {
    const answer = answers[at] ?? {};
    return `${one.question} They ${answer.chosen?.length ? "chose " : ""}${answerWords(answer)}.`;
  });
  return lines.join("\n");
}

// ---- a check --------------------------------------------------------------------

const at = (where) => (where ? ` (${clip(where, 80)})` : "");

/** What a check found, sorted: what fails it, and what could not be told. */
export function findingsOf(found) {
  const asked = found?.asked ?? [], same = found?.same ?? [], faults = found?.faults ?? [];
  return {
    ok: asked.filter((row) => row.found === "yes").map((row) => clip(row.what, 120)),
    missing: asked.filter((row) => row.found === "no" || row.found === "wrong").map((row) => ({ what: clip(row.what, 120), where: row.where, wrong: row.found === "wrong" })),
    unlike: same.filter((row) => row.same === "no").map((row) => ({ what: clip(row.difference || `not the same as reference ${row.reference}`, 160) })),
    faults: faults.filter((row) => row.obvious === true).map((row) => ({ what: clip(row.what, 160), where: row.where })),
    notes: [...asked.filter((row) => row.found === "unsure").map((row) => `whether ${clip(row.what, 120)}`),
      ...faults.filter((row) => row.obvious !== true).map((row) => clip(row.what, 120))],
  };
}

/** The things wrong, each a few words: what the person chooses between. */
export function problemsOf(found) {
  const { missing, unlike, faults } = findingsOf(found);
  return [...missing.map((row) => `${row.wrong ? "Wrong" : "Missing"}: ${row.what}`),
    ...unlike.map((row) => row.what), ...faults.map((row) => row.what)];
}

/** One check in the model's words, `name` being what was checked. */
export function checkedText(name, found) {
  if (!found?.checked) return `${name} was not checked (${clip(found?.why || "no answer", 200)}). Say so, and do not say whether it is good.`;
  if (found.passed) return `${name}: everything asked for is there, no faults found.`;
  const { missing, unlike, faults, notes } = findingsOf(found);
  return [`${name}:`,
    missing.length && `Asked for and not there: ${missing.map((row) => `${row.what}${at(row.where)}`).join("; ")}.`,
    unlike.length && `Not like the reference: ${unlike.map((row) => row.what).join("; ")}.`,
    faults.length && `Faults: ${faults.map((row) => `${row.what}${at(row.where)}`).join("; ")}.`,
    notes.length && `Could not tell: ${notes.join("; ")}.`].filter(Boolean).join(" ");
}

// ---- a persona's opinion ----------------------------------------------------------
//
// With a persona attached (`creator/stagehand_personas.py`), each result is
// also looked at by the persona, in a request of its own
// (`stagehand_review.opinion`): `found.opinion` is `{name, says, again, change}`
// or `{name, failed}`. The model is that persona, so the words are its own
// second look; and a change it would make is put to the person, as a fault is.

/** One opinion in the model's words, `name` being what was looked at, or "". */
export function opinionText(name, opinion) {
  if (!opinion) return "";
  if (opinion.failed) return `You could not look at ${name} again as ${opinion.name} (${clip(opinion.failed, 200)}). Say so, and give no opinion of it.`;
  return `What you, as ${opinion.name}, thought of ${name} on a second look: "${opinion.says}" `
    + (opinion.again ? `You would make it again${opinion.change ? `: ${opinion.change}` : ""}.` : "You would keep it.");
}

/** What a persona would change, each a few words: the first choices of the question. */
const proposalsOf = (results, many) => results.filter(({ found }) => found?.opinion?.again && found.opinion.change)
  .map(({ name, found }) => ({ label: clip(many ? `${name}: ${found.opinion.change}` : found.opinion.change, 80), by: found.opinion.name }));

export const KEEP = "Keep it as it is";

/** The question after a check that failed or a persona that would make
 *  something again, or null where neither. `results` is `[{name, found}]`; `say(label)` puts the app's own labels in
 *  the person's language. */
export function checkQuestion(results, say = (words) => words) {
  const wrong = ({ found }) => (found?.checked && !found.passed) || Boolean(found?.opinion?.again && found.opinion.change);
  const failed = results.filter(wrong);
  if (!failed.length) return null;
  const many = failed.length > 1;
  // What the persona would change comes first: it is one line each, and the
  // faults of a picture can be many.
  const proposals = proposalsOf(failed, many);
  const problems = failed.filter(({ found }) => found.checked && !found.passed)
    .flatMap(({ name, found }) => problemsOf(found).map((what) => (many ? `${name}: ${what}` : what)));
  const options = [...proposals.map(({ label, by }) => ({ label, detail: say("{name} would change this").replace("{name}", by), picture: "" })),
    ...problems.map((what) => ({ label: clip(what, 80), detail: "", picture: "" }))].slice(0, MOST_OPTIONS - 1);
  options.push({ label: say(KEEP), detail: "", picture: "", keep: true });
  return {
    question: say(problems.length ? "What should be fixed in {name}?" : "Make {name} again?").replace("{name}", failed.map(({ name }) => name).join(", ")),
    options, several: true,
  };
}

/** What the person did with that question, for the model. -> `{fix, text}`;
 *  `fix` is false where nothing is to be made again. */
export function checkChoice(question, answer = {}) {
  const keep = question.options.find((option) => option.keep)?.label;
  const chosen = (answer.chosen ?? []).filter((label) => label !== keep);
  const typed = String(answer.typed ?? "").trim();
  if (!chosen.length && !typed) return { fix: false, text: "The person saw this and chose to keep it. Do not make it again." };
  return { fix: true, text: `The person saw this and chose: ${answerWords({ chosen, typed })}. Do that and nothing else.` };
}
