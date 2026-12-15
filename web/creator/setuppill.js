// The two controls `setups.js` puts on the sampler row: the numbers this setup
// was last run at, where they are not the ones on the row, and the list of
// setups run lately.

import { el, icon, dismissable, placeNear } from "./dom.js";
import { t } from "./i18n.js";
import { familyLabel, filesLine, forgetSetup, loadSetups, numbersLine, offerFor, rowWords,
         setups, starSetup, takeOffer } from "./setups.js";

// How many changed fields the pill names before it counts the rest. The whole
// list is in its tooltip.
const NAMED = 3;

const SAYS = {
  last: { lead: "last here", title: "This checkpoint and these LoRAs were last rendered at {row}. "
    + "Click to put that back on the row." },
  near: { lead: "other LoRAs", title: "These LoRAs have not been rendered on this checkpoint yet. With "
    + "other LoRAs it last ran at {row}. Click to put that on the row." },
  undo: { lead: "undo", title: "Back to what the row held before: {row}." },
};

/**
 * @param {object|null} target  the node's preset target; one with no `setup`
 *   (a card of a strip, a chat) draws nothing
 * @param {() => void} redraw
 */
export function setupPills(target, redraw) {
  const host = target?.setup?.();
  if (!host) return [];
  // The row is drawn before the file is read, so it is drawn again after.
  if (!setups()) loadSetups().then(redraw);

  const pills = [];
  const offer = offerFor(host);
  if (offer) {
    const words = rowWords(offer.row, host.setup());
    const more = words.length - NAMED;
    const shown = more > 0 ? [...words.slice(0, NAMED), `+${more}`] : words;
    pills.push(el("button", {
      class: "mmc-pill mmc-setup-offer",
      title: t(SAYS[offer.kind].title, { row: words.join(" · ") }),
      onclick: () => { takeOffer(host, offer); redraw(); },
    }, [icon("rewind", 15), el("span", { class: "mmc-setup-lead", text: t(SAYS[offer.kind].lead) }),
        el("span", { text: shown.join(" · ") })]));
  }
  pills.push(el("button", {
    class: "mmc-pill mmc-setup-recent",
    title: t("Recent setups: the checkpoints and LoRAs you rendered with, at the settings they ran at"),
    onclick: (event) => openRecent(event.currentTarget, host),
    // The word as well as the clock: the fullscreen's simple view draws pills
    // without their icons, and an icon alone was an empty circle there.
  }, [icon("clock", 16), el("span", { text: t("setups") })]));
  return pills;
}

function openRecent(anchor, host) {
  const { family } = host.setup();
  const list = el("div", { class: "mmc-setup-list" });
  const pop = el("div", { class: "mmc-pop mmc-pop-scroll mmc-setup-pop", "data-capture-wheel": "true" }, [
    el("div", { class: "mmc-pop-title", text: `${t("Recent setups")} · ${familyLabel({ scope: host.scope, family })}` }), list,
  ]);
  let close = () => {};
  const draw = () => {
    const now = host.setup().key;
    // Only the family the node is on: another's checkpoints are no use here. And
    // a still's setups on a still and a clip's on a clip, as some families do both.
    const rows = (setups() ?? []).filter((row) => row.scope === host.scope && row.family === family);
    rows.sort((a, b) => Number(Boolean(b.star)) - Number(Boolean(a.star)));
    list.replaceChildren(...(rows.length ? rows.map((row) => el("div", {
      class: `mmc-setup-row${row.key === now ? " on" : ""}`,
    }, [
      el("button", {
        class: "mmc-setup-use",
        title: t("Put this checkpoint, these LoRAs and these settings on the node. Your prompt, "
               + "references, canvas and seed stay.") + `\n\n${filesLine(row)}`,
        onclick: () => { close(); host.use(row.body); },
      }, [
        el("span", { class: "mmc-setup-files", text: filesLine(row) }),
        el("span", { class: "mmc-opt-sub", text: numbersLine(row) }),
      ]),
      el("button", {
        class: `mmc-setup-mark${row.star ? " on" : ""}`, "aria-pressed": String(Boolean(row.star)),
        title: row.star ? t("Unstar") : t("Star: keeps it at the top, and on the list"),
        onclick: () => starSetup(row.key, !row.star).then(draw),
      }, [icon("star", 14)]),
      el("button", {
        class: "mmc-setup-mark", title: t("Take it off the list"),
        onclick: () => forgetSetup(row.key).then(draw),
      }, [icon("close", 12)]),
    ])) : [el("div", { class: "mmc-pop-none",
                       text: t("Nothing yet. Every setup you render with is kept here.") })]));
  };
  draw();
  document.body.appendChild(pop);
  placeNear(pop, anchor);
  close = dismissable(pop);
  loadSetups().then(draw);
}
