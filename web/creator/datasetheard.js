// What is heard in a file, in the Dataset bench's file panel: the words with
// their times and whose they are, the voices, the sounds, the music.
//
// The listener writes it down (`creator/hear.py`) and everything in it can be
// corrected. What the person changes is a whole record of its own in the
// document, `file.heard`, which wins over the listener's from then on.
//
// **Without the listener it is a form.** Its files are ten gigabytes that not
// everybody has, so the same fields can be typed into from nothing.

import { el, icon } from "./dom.js";
import { byId, whoIn } from "./datasetdoc.js";
import { heardIn, Run, secondIn, WordCheck } from "./datasetrun.js";
import { t } from "./i18n.js";

const EMPTY = { words: [], voices: [], sounds: [], music: "" };
const KINDS = {
  words: { text: "text", ends: true, name: () => t("Words"), add: () => t("Add words"), hint: () => t("exactly what is said") },
  voices: { text: "voice", ends: true, name: () => t("Voice"), add: () => t("Add a voice"), hint: () => t("a woman, low and calm") },
  sounds: { text: "what", ends: false, name: () => t("Sounds"), add: () => t("Add a sound"), hint: () => t("heels on a hard floor") },
};

/** Words alone: how they are written is not what is compared. */
const bare = (rows) => rows.map((row) => row.text).join(" ").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "");

/** Whisper's words, each said by whoever says the words they fall on. */
function given(words, before) {
  const shared = (one, row) => Math.min(one.end, row.end ?? one.end) - Math.max(one.start, row.start ?? 0);
  return words.map((one) => {
    const [row] = before.filter((held) => shared(one, held) > 0).sort((a, b) => shared(one, b) - shared(one, a));
    return { ...one, ...(row?.who ? { who: row.who } : {}), ...(row?.unclear ? { unclear: true } : {}) };
  });
}

/** The section for one file. `again` draws the panel anew. */
export function heardPart(bench, file, again, state) {
  const held = { ...EMPTY, ...heardIn(bench, file) };
  const any = Object.keys(KINDS).some((kind) => held[kind].length) || held.music;
  const change = (alter, draw = true) => {
    bench.edit((doc) => {
      const target = byId(doc.files, file.id);
      const next = structuredClone({ ...EMPTY, ...heardIn(bench, target) });
      alter(next);
      target.heard = { ...next, by: "hand" };
    });
    if (draw) again();
  };
  // A key typed here is not one of the bench's.
  const quiet = (event) => { if (event.key !== "Escape") event.stopPropagation(); };
  const { doc } = bench;
  // A recording of one person is theirs, whatever is said here.
  const alone = file.kind === "audio" && whoIn(doc, file).length === 1;
  const people = doc.teaches === "people" && !alone ? whoIn(doc, file).map((id) => byId(doc.subjects, id)).filter(Boolean) : [];

  const line = (kind, row, at) => {
    const { text, ends, name, hint } = KINDS[kind];
    const fresh = at === null;
    const put = (value) => {
      const said = value.trim();
      if (fresh) {
        state.adding = null;
        if (said) change((next) => { next[kind].push({ start: file.trim?.start ?? 0, [text]: said, ...(kind === "words" ? { sure: true } : {}) }); }); else again();
      } else if (!said) change((next) => { next[kind].splice(at, 1); });
      else change((next) => { next[kind][at][text] = said; if (kind === "words") next[kind][at].sure = true; }, false);
    };
    const time = (key, label) => el("input", {
      class: "mmc-ds-when", type: "number", min: "0", step: "0.1", value: Number.isFinite(row[key]) ? String(row[key]) : "", "aria-label": label, title: label, onkeydown: quiet,
      onchange: (event) => {
        const value = event.target.value === "" ? NaN : Number(event.target.value);
        change((next) => { if (Number.isFinite(value)) next[kind][at][key] = value; else delete next[kind][at][key]; }, false);
      },
    });
    return el("div", { class: `mmc-ds-heard${row.sure === false ? " unsure" : ""}` }, [
      el("input", {
        type: "text", ...(fresh ? { "data-new": "" } : {}), value: row[text] ?? "", placeholder: hint(), "aria-label": name(), spellcheck: "false",
        onkeydown: (event) => { quiet(event); if (event.key === "Enter") event.target.blur(); },
        onchange: (event) => put(event.target.value),
        ...(fresh ? { onblur: (event) => { if (!event.target.value.trim() && state.adding) { state.adding = null; again(); } } } : {}),
      }),
      fresh ? null : el("div", { class: "mmc-ds-heardmore" }, [
        time("start", t("Starts at, in seconds of the file")), ends ? time("end", t("Ends at, in seconds of the file")) : null,
        ends && people.length ? el("select", {
          "aria-label": t("Who says it"), title: t("Who says it"),
          onchange: (event) => change((next) => { next[kind][at].who = event.target.value; delete next[kind][at].unclear; }, false),
        }, [el("option", { value: "", text: row.unclear ? t("whose voice?") : t("nobody named"), selected: !row.who }),
          ...people.map((one) => el("option", { value: one.id, text: one.name, selected: row.who === one.id }))]) : null,
        el("button", { class: "mmc-ds-edit", title: t("Remove"), "aria-label": t("Remove"), onclick: () => change((next) => { next[kind].splice(at, 1); }) }, [icon("close", 11)]),
      ]),
    ]);
  };

  const listener = bench.listener;
  const known = bench.facts[file.id]?.listened;
  const second = secondIn(bench, file);
  const doubt = held.words.some((row) => row.sure === false);
  const parts = [];
  if (!any && !state.adding) {
    parts.push(el("p", { class: "mmc-ds-help", text: known?.sound === false ? t("There is no sound in this file.")
      : known && listener?.available ? t("Nothing was heard in it.")
        : listener?.available ? t("Not listened to yet. That happens before its caption is written.")
          : t("Type in what is said and heard, so that the caption can say it.") }));
  }
  for (const kind of Object.keys(KINDS)) {
    const rows = held[kind].map((row, at) => line(kind, row, at));
    if (state.adding === kind) rows.push(line(kind, {}, null));
    if (rows.length) parts.push(el("h4", { text: KINDS[kind].name() }), ...rows);
    if (kind === "sounds" && held.sounds.length && held.by !== "hand") {
      parts.push(el("p", { class: "mmc-ds-help", text: t("The listener often guesses at sounds. Compare them with the file.") }));
    }
    if (kind === "words" && held.words.length && heardIn(bench, file)?.by !== "hand") {
      parts.push(el("div", { class: `mmc-ds-ask${doubt ? " unsure" : ""}` }, [
        el("span", { text: t("Are these the right words?") }),
        el("button", { class: "mmc-ds-small", text: t("Yes"), onclick: () => change((next) => { for (const row of next.words) row.sure = true; }) }),
      ]));
    }
    if (kind === "words" && held.words.length && second) {
      const same = bare(second) === bare(held.words);
      parts.push(el("div", { class: "mmc-ds-ask mmc-ds-second" }, [
        el("span", { text: same ? t("Whisper hears the same words.") : !second.length ? t("Whisper hears no words.")
          : t("Whisper hears: “{words}”", { words: second.map((row) => row.text).join(" ") }) }),
        same || !second.length ? null : el("button", { class: "mmc-ds-small", text: t("Use these words"), onclick: () => change((next) => { next.words = given(second, next.words); }) }),
      ].filter(Boolean)));
    }
  }
  if (any || state.adding) {
    parts.push(el("h4", { text: t("Music") }), el("div", { class: "mmc-ds-heard" }, [el("input", {
      type: "text", value: held.music, placeholder: t("none"), "aria-label": t("Music"), spellcheck: "false",
      onkeydown: (event) => { quiet(event); if (event.key === "Enter") event.target.blur(); },
      onchange: (event) => change((next) => { next.music = event.target.value.trim(); }, false),
    })]));
  }
  parts.push(el("div", { class: "mmc-ds-doing" }, [
    ...Object.entries(KINDS).map(([kind, { add }]) => el("button", {
      class: "mmc-ds-small", onclick: () => { state.adding = kind; again(); },
    }, [icon("plus", 12), el("span", { text: add() })])),
    listener?.available && !bench.gone.has(file.id) ? el("button", {
      class: "mmc-ds-small", "data-listens": "", disabled: Boolean(bench.run), title: t("Listen to the file and write down what is heard. What you corrected here is replaced; it can be undone."),
      onclick: () => {
        if (file.heard) bench.edit((held) => { byId(held.files, file.id).heard = null; });
        bench.begin(() => new Run(bench, [], { listen: [file.id] }));
      },
    }, [icon("audio", 13), el("span", { text: known ? t("Listen again") : t("Listen") })]) : null,
    listener?.whisper && held.words.length && !bench.gone.has(file.id) ? el("button", {
      class: "mmc-ds-small", "data-listens": "", disabled: Boolean(bench.run), title: t("Whisper ({name}) listens for the words only. Nothing changes until you say so.", { name: listener.whisper }),
      onclick: () => bench.begin(() => new WordCheck(bench, file.id)),
    }, [icon("audio", 13), el("span", { text: t("Check with Whisper") })]) : null,
  ].filter(Boolean)));
  if (listener && !listener.available) {
    parts.push(el("details", { class: "mmc-ds-help" }, [
      el("summary", { text: t("Let ComfyUI listen instead") }),
      el("p", { text: t("MOSS-Audio 4B hears words, voices, sounds and music. Put these files there, 10.4 GB in all, and open the set again:") }),
      ...listener.missing.map((row) => el("div", { class: "mmc-ds-need" }, [
        el("span", { text: `models/${row.folder}/${row.file}` }), el("a", { href: row.url, target: "_blank", rel: "noopener", text: t("Download") }),
      ])),
    ]));
  }
  return parts;
}
