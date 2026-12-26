// What the Dataset bench says about each of the server's checks.
//
// `creator/dataset_checks.py` finds them and names them; the sentence is here,
// because it is in the person's language. `tests/test_dataset_write.py` holds
// that every check has one.

import { PART_NAMES } from "./datasetsetup.js";
import { t } from "./i18n.js";

const SAYS = {
  no_word: (w) => t("{name} has no trigger word.", w),
  same_word: (w) => t("{one} and {other} have the same trigger word, {word}.", w),
  gone: () => t("The file is no longer in ComfyUI's folders."),
  mask_lost: () => t("Its mask is no longer in the set's folder. Make a new one, or remove it."),
  mask_blank: () => t("Next to nothing of the picture counts under its mask, so Fizgig trains it whole."),
  too_short: () => t("Shorter than 5 frames. Fizgig refuses it."),
  short_voice: () => t("Shorter than 0.92 s, which is the shortest recording that trains."),
  no_still: () => t("No still has been chosen for this clip. Pick one, or let it be looked at."),
  no_caption: () => t("No caption. A file without one does not train."),
  word_qr: (w) => t("{word} starts with “qr”, which tends to make QR codes.", w),
  word_real: (w) => t("{word} is a real word or name, so it means something already.", w),
  word_shape: (w) => t("{word} is not the kind of word that trains well: made up, letters only, ending in a consonant.", w),
  near_words: (w) => t("{one} and {other} start with the same letter and may be mixed up.", w),
  look_again: () => t("The file, its trim or its crop changed since it was looked at."),
  too_long: () => t("Longer than 5.17 s: only the first 124 frames of the trim are used."),
  unsure: () => t("Something could not be told for certain."),
  doubted: () => t("The caption does not fit what the file shows."),
  check_words: () => t("The listener is not sure of some of the words. Compare them with the sound."),
  whose_voice: () => t("It could not be told whose voice this is. Say it under “What is heard”."),
  cut: () => t("There is a cut inside the clip."),
  slow: () => t("Under 24 frames a second, which teaches a stuttering movement."),
  blurred: () => t("The still is blurred. Pick another."),
  isolation: () => t("LoRA Isolation trains photos only on H3: clips and recordings are left out."),
  many_people: (w) => t("LoRA Isolation takes {most} people at most, and there are {n}.", w),
  no_class: (w) => t("It is not said what {name} is. LoRA Isolation needs one word, such as woman or man.", w),
  odd_class: (w) => t("Fizgig does not recognise “{kind}” in captions, so {name} has to be corrected on its Subjects card.", w),
  small: () => t("Small: under half the size it is trained at."),
  soft: () => t("The picture is blurred."),
  dark: () => t("Very dark: next to nothing in it is brighter than a deep shadow."),
  burnt: () => t("Burnt out: much of it is plain white, and the rest is pale."),
  blocky: () => t("Heavily compressed. Training learns the blocks too."),
  no_photos: (w) => t("{name} has no photos of their own, so LoRA Isolation cannot learn them. Crop their face out of the pictures they share.", w),
  shared_faces: (w) => t("{name} shares some pictures, and Fizgig may take the wrong face from them for its side-by-side pictures. Crop the face of {name} until there are {want}. There are {n}.", w),
  few_photos: (w) => t("{name} has {n} photos. LoRA Isolation uses {want} for its side-by-side pictures and repeats them when there are fewer.", w),
  nobody: () => t("Nobody is named in it, so LoRA Isolation has no folder for it."),
  stranger: () => t("The caption names somebody who is not in the file."),
  not_named: () => t("The caption does not name who is in the file."),
  style_words: () => t("The caption names the style. The trigger word should stand for it alone."),
  other_words: () => t("The action is not said in the words of its rule."),
  moving_words: () => t("The caption tells of movement or sound, but one still stands for the clip."),
  stale: () => t("Something this was written from has changed since."),
};

/** About the set, not about any one of its files. */
const OF_THE_SET = new Set(["no_caption", "isolation", "few_photos", "shared_faces"]);

/** The sentence for a row of the server's. */
export const says = (row) => SAYS[row.check]?.(row.with ?? {}) ?? row.check;

/** What a comparison found wrong in a caption, a sentence to a part. */
export const doubts = (caption) => Object.entries(caption?.checked?.wrong ?? {}).map(([part, now]) => (now
  ? t("{part} may be wrong. It looks like: {now}", { part: PART_NAMES[part](), now }) : t("{part} may be wrong.", { part: PART_NAMES[part]() })));

/** What there is to say about one file, for the model on screen. */
export const about = (checks, fileId, model) => checks.filter((row) =>
  !OF_THE_SET.has(row.check) && row.files?.includes(fileId) && (!row.model || row.model === model));

/** The files a check names, for the model on screen or for all of them. */
export const filesWith = (checks, check, model = null) => new Set(checks
  .filter((row) => row.check === check && (!model || !row.model || row.model === model)).flatMap((row) => row.files ?? []));
