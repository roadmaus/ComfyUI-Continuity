// The Library tab (`librarytab.js`): the category strip, the chips saying what
// is on the shot, the cards with a picture of their own shape, and the fields
// of the inspector. The window, its grid, cards and buttons are the preset
// library's (`styles/presets.js`), which comes before this in the cascade.

export const css = `
.mmc-lib-cats { display: flex; flex-wrap: wrap; gap: 4px; padding: 12px 24px 0; }
.mmc-lib-cat {
  display: flex; align-items: center; gap: 7px; height: calc(32px * var(--mmc-type)); padding: 0 13px;
  border: 0; border-radius: calc(9px * var(--mmc-round)); background: none; color: var(--mmc-dim);
  font-size: calc(13.5px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-lib-cat:hover:not(:disabled) { color: var(--mmc-text); background: var(--mmc-surface); }
.mmc-lib-cat[aria-selected="true"] { color: var(--mmc-strong); background: var(--mmc-surface-3); }
.mmc-lib-cat:focus-visible { outline: 1px solid var(--mmc-edge-2); outline-offset: -1px; }
.mmc-lib-cat:disabled { opacity: .5; cursor: default; }
.mmc-lib-newcat { margin-left: auto; }

/* Who made it: nothing for what ships, a ring for one's own, filled for
   Stagehand's, which are the ones to look over. */
.mmc-lib-mark {
  width: 7px; height: 7px; flex: none; border-radius: 50%; box-sizing: border-box;
  border: 1.5px solid var(--mmc-dim);
}
.mmc-lib-mark[data-origin="stagehand"] { border-color: var(--mmc-accent); background: var(--mmc-accent); }

.mmc-lib-worn { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 0 24px 12px; }
.mmc-lib-worn-lead { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); margin-right: 2px; }
.mmc-lib-chip {
  display: inline-flex; align-items: stretch; height: calc(26px * var(--mmc-type)); max-width: 260px; overflow: hidden;
  border: 1px solid var(--mmc-line-2); border-radius: calc(13px * var(--mmc-round)); background: var(--mmc-surface-2);
}
.mmc-lib-chip > button { border: 0; background: none; color: var(--mmc-text); font-family: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer; }
.mmc-lib-chip > button:hover { background: var(--mmc-surface-3); }
.mmc-lib-chip-name { padding: 0 4px 0 11px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-lib-chip-x { padding: 0 9px 0 5px; flex: none; }

/* The cards. Their pictures were framed to a category's own shape, and are
   shown whole in it: cropping an outfit to a band would cut its shoes off. */
.mmc-preset-grid.mmc-lib-grid { grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); }
.mmc-preset-grid.mmc-lib-grid.mmc-lib-wide { grid-template-columns: repeat(auto-fill, minmax(222px, 1fr)); }
.mmc-preset-card[data-entry] { padding: 8px 8px 11px; gap: 9px; }
.mmc-preset-card[data-entry][aria-pressed="true"] { border-color: var(--mmc-accent); }
.mmc-lib-hero {
  position: relative; width: 100%; flex: none; overflow: hidden; aspect-ratio: var(--mmc-lib-ratio, 1 / 1);
  border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-float);
  display: flex; align-items: center; justify-content: center;
}
.mmc-lib-hero > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mmc-lib-none { color: var(--mmc-dim); font-size: calc(11.5px * var(--mmc-type)); }
.mmc-lib-state {
  position: absolute; left: 7px; bottom: 7px; padding: 3px 8px; border-radius: calc(10px * var(--mmc-round));
  background: var(--mmc-bg); color: var(--mmc-text); font-style: normal; font-size: calc(11px * var(--mmc-type));
}
.mmc-lib-state[data-state="failed"] { color: var(--mmc-warn); }
.mmc-lib-on {
  position: absolute; left: 7px; top: 7px; width: 20px; height: 20px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center; font-style: normal;
  background: var(--mmc-accent); color: var(--mmc-bg); font-size: calc(12px * var(--mmc-type));
}
.mmc-lib-name {
  margin: 0; padding: 0 3px; display: flex; align-items: baseline; gap: 6px;
  font-size: calc(13px * var(--mmc-type)); line-height: 1.35; color: var(--mmc-text);
}
.mmc-lib-name > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }

.mmc-preset-insp > .mmc-lib-hero { aspect-ratio: auto; min-height: 120px; }
.mmc-preset-insp > .mmc-lib-hero > img { position: static; height: auto; max-height: 250px; object-fit: contain; }
.mmc-preset-insp > .mmc-preset-apply, .mmc-preset-insp > .mmc-style-cast { flex: none; }
.mmc-lib-prompt { margin: 0; font-size: calc(13px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-text); user-select: text; }
.mmc-lib-why { margin: 0; font-size: calc(12px * var(--mmc-type)); line-height: 1.4; color: var(--mmc-warn); overflow-wrap: anywhere; }
.mmc-lib-field { display: flex; flex-direction: column; gap: 5px; }
.mmc-lib-field > span { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-lib-input {
  width: 100%; box-sizing: border-box; min-height: calc(34px * var(--mmc-type)); padding: 7px 10px;
  border: 1px solid var(--mmc-line); border-radius: calc(9px * var(--mmc-round)); background: var(--mmc-surface);
  color: var(--mmc-text); font-family: inherit; font-size: calc(13px * var(--mmc-type)); line-height: 1.45; outline: none; resize: vertical;
}
.mmc-lib-input:focus { border-color: var(--mmc-line-3); }
.mmc-lib-settings { margin-top: auto; padding-top: 14px; border-top: 1px solid var(--mmc-line); display: flex; flex-direction: column; gap: 12px; }

/* An entry's words in a prompt (PromptBox.pill). Neutral where a citation is
   tinted: that colour says a file or a person is in the shot, and this is
   words. Closed it is one line of the text; open, the words are under the name
   inside the same outline. */
.mmc-lib-pill {
  display: inline-flex; align-items: center; max-width: min(100%, 34em); margin: 1px 2px; box-sizing: border-box;
  border: 1px solid var(--mmc-line-2); border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface-2);
  color: var(--mmc-text); font-size: .9em; line-height: 1.5; vertical-align: middle; white-space: nowrap;
  cursor: grab; user-select: none; touch-action: none;
}
.mmc-lib-pill.lead { cursor: pointer; }
.mmc-lib-pill:hover { border-color: var(--mmc-line-3); }
.mmc-lib-pill.lifted { opacity: .45; cursor: grabbing; }
.mmc-lib-pill-pic { width: 1.5em; height: 1.5em; flex: none; margin-left: 2px; object-fit: cover; border-radius: calc(6px * var(--mmc-round)); }
.mmc-lib-pill-name { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; padding: 0 2px 0 7px; cursor: inherit; }
.mmc-lib-pill-kind { flex: none; color: var(--mmc-dim); font-size: .86em; }
.mmc-lib-pill-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.mmc-lib-pill-swap {
  display: inline-flex; align-items: center; flex: none; align-self: stretch; padding: 0 6px;
  color: var(--mmc-dim); border-radius: calc(7px * var(--mmc-round)); cursor: pointer;
}
.mmc-lib-pill-swap:hover { color: var(--mmc-strong); background: var(--mmc-surface-3); }
.mmc-lib-pill-name:focus-visible, .mmc-lib-pill-swap:focus-visible { outline: 1px solid var(--mmc-blue); outline-offset: -1px; border-radius: calc(7px * var(--mmc-round)); }
.mmc-lib-pill.open { display: flex; flex-wrap: wrap; width: fit-content; max-width: 100%; margin: 4px 0; }
.mmc-lib-pill.open .mmc-lib-pill-name { flex: 1; }
.mmc-lib-pill-words { flex: 1 0 100%; width: 0; box-sizing: border-box; padding: 3px 9px 6px; white-space: normal; color: var(--mmc-text); border-top: 1px solid var(--mmc-line); }
/* Where a dragged one would land. */
.mmc-lib-drop { position: fixed; z-index: 1350; width: 2px; border-radius: 1px; background: var(--mmc-accent); pointer-events: none; }
.mmc-lib-swap-field { box-sizing: border-box; margin-bottom: 2px; }
.mmc-lib-acts { position: sticky; bottom: -6px; margin: 4px -6px -6px; padding: 8px; background: var(--mmc-surface); }
.mmc-lib-act { display: inline-flex; align-items: center; gap: 5px; }

/* A card in Stagehand's chat for an entry it used or wrote. */
.mmc-sh-entry {
  display: flex; align-items: center; gap: 10px; padding: 8px; border: 1px solid var(--mmc-line);
  border-radius: calc(10px * var(--mmc-round)); background: var(--mmc-surface); font-size: calc(12.5px * var(--mmc-type));
}
.mmc-sh-entry > img, .mmc-sh-entry-none { width: 52px; height: 52px; flex: none; object-fit: cover; border-radius: calc(7px * var(--mmc-round)); background: var(--mmc-float); }
.mmc-sh-entry-none[data-state="rendering"] { animation: mmc-sh-entry-wait 1.6s ease-in-out infinite; }
@keyframes mmc-sh-entry-wait { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .mmc-sh-entry-none[data-state="rendering"] { animation: none; } }
.mmc-sh-entry.gone { opacity: .6; }
.mmc-sh-entry-words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mmc-sh-entry-words > b { font-weight: 600; color: var(--mmc-strong); }
.mmc-sh-entry-words > span { color: var(--mmc-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-sh-entry-words > small { color: var(--mmc-dim); font-size: calc(11.5px * var(--mmc-type)); }
`;
