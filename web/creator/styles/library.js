// The Library tab (`librarytab.js`): the category rail, the bar, the cards, the
// shot beside them and an entry's page. The window and its inspector are the
// preset library's (`styles/presets.js`), which comes before this in the
// cascade; `.mmc-lib-open` is that window while this tab is up, and lays its
// parts out in three columns.

export const css = `
.mmc-lib-rail, .mmc-lib-page { display: none; }

.mmc-modal.mmc-lib-open { width: min(1440px, 100%); height: min(900px, 100%); }
.mmc-lib-open .mmc-preset-frame {
  display: grid; grid-template: auto auto auto minmax(0, 1fr) / 212px minmax(0, 1fr) 312px;
}
.mmc-lib-open .mmc-preset-split { display: contents; }
.mmc-lib-open .mmc-modal-bar { grid-area: 1 / 2; flex-wrap: wrap; gap: 12px; padding: 20px 24px 0; }
.mmc-lib-open .mmc-shelves { grid-area: 2 / 2; padding: 16px 24px; }
.mmc-lib-open .mmc-preset-problem { grid-area: 3 / 2; margin: 0 24px 12px; }
.mmc-lib-open .mmc-preset-grid {
  grid-area: 4 / 2; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; padding: 0 24px 24px;
}
.mmc-lib-open .mmc-preset-insp { grid-area: 1 / 3 / -1; width: auto; padding: 20px; gap: 14px; }
.mmc-lib-open .mmc-lib-rail { grid-area: 1 / 1 / -1; display: flex; }
.mmc-lib-editing .mmc-preset-frame { grid-template-rows: 0 0 auto minmax(0, 1fr); }
.mmc-lib-editing .mmc-modal-bar, .mmc-lib-editing .mmc-shelves, .mmc-lib-editing .mmc-preset-grid, .mmc-lib-editing .mmc-preset-insp { display: none; }
.mmc-lib-editing .mmc-preset-problem { grid-area: 3 / 2 / auto / -1; margin: 20px 28px 0; }
.mmc-lib-editing .mmc-lib-page { grid-area: 4 / 2 / auto / -1; display: flex; }

/* Over a block: what it is. */
.mmc-lib-eyebrow {
  color: var(--mmc-dim); font-size: calc(11px * var(--mmc-type)); letter-spacing: .08em; text-transform: uppercase;
}
.mmc-lib-title { margin: 0; font-size: calc(22px * var(--mmc-type)); font-weight: 600; line-height: 1.2; color: var(--mmc-strong); }

/* ---- the head's one setting ---- */
.mmc-lib-model { margin-left: auto; display: flex; align-items: center; gap: 8px; color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); white-space: nowrap; }
.mmc-lib-model .mmc-lib-input { width: auto; max-width: 240px; min-height: calc(30px * var(--mmc-type)); padding: 3px 8px; font-size: calc(12px * var(--mmc-type)); }
.mmc-lib-open .mmc-close { margin-left: 0; }

/* ---- the rail ---- */
.mmc-lib-rail { flex-direction: column; gap: 2px; padding: 20px 12px; border-right: 1px solid var(--mmc-line); overflow-y: auto; }
.mmc-lib-rail > .mmc-lib-eyebrow { padding: 0 10px 10px; }
.mmc-lib-cats { display: flex; flex-direction: column; gap: 2px; }
.mmc-lib-cat {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: calc(40px * var(--mmc-type)); padding: 0 10px;
  border: 0; border-radius: calc(7px * var(--mmc-round)); background: none; color: var(--mmc-text); text-align: left;
  font-size: calc(13px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-lib-cat:hover { background: var(--mmc-surface); }
.mmc-lib-cat[aria-selected="true"] { color: var(--mmc-strong); background: var(--mmc-surface-2); }
.mmc-lib-cat-name { display: flex; align-items: center; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
.mmc-lib-count { color: var(--mmc-dim); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11px * var(--mmc-type)); }
.mmc-lib-newcat {
  flex: none; margin: 6px 10px 0; height: calc(36px * var(--mmc-type)); border: 1px dashed var(--mmc-line-3); border-radius: calc(7px * var(--mmc-round));
  background: none; color: var(--mmc-text); font-family: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer;
}
.mmc-lib-newcat:hover:not(:disabled) { background: var(--mmc-surface); }
.mmc-lib-newcat:disabled { opacity: .5; cursor: default; }
.mmc-lib-rule { flex: none; height: 1px; margin: 14px 10px; background: var(--mmc-line); }
.mmc-lib-origins { display: flex; flex-direction: column; gap: 8px; padding: 0 10px; }
.mmc-lib-origin { display: flex; align-items: center; gap: 8px; font-size: calc(13px * var(--mmc-type)); }
.mmc-lib-railfield { padding: 0 10px; }
.mmc-lib-cat:focus-visible, .mmc-lib-newcat:focus-visible, .mmc-lib-btn:focus-visible, .mmc-lib-attach:focus-visible, .mmc-lib-ref:focus-visible,
.mmc-lib-plate:focus-visible, .mmc-lib-words:focus-visible, .mmc-lib-crumb:focus-visible, .mmc-lib-seg > button:focus-visible,
.mmc-lib-worn-name:focus-visible, .mmc-lib-worn-x:focus-visible, .mmc-lib-pin:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: -2px; }

/* Who made it. */
.mmc-lib-mark { width: 8px; height: 8px; flex: none; border-radius: 50%; background: var(--mmc-faint); }
.mmc-lib-mark[data-origin="user"] { background: var(--mmc-accent); }
.mmc-lib-mark[data-origin="stagehand"] { background: var(--mmc-tag-4); }

/* ---- the bar ---- */
.mmc-lib-hint { margin-right: auto; color: var(--mmc-dim); font-size: calc(13px * var(--mmc-type)); }
.mmc-lib-edit { display: flex; padding: 5px; margin-left: -6px; border: 0; border-radius: calc(6px * var(--mmc-round)); background: none; color: var(--mmc-dim); cursor: pointer; }
.mmc-lib-edit:hover { color: var(--mmc-strong); background: var(--mmc-surface-2); }
.mmc-lib-open .mmc-search { flex: 0 1 230px; height: calc(36px * var(--mmc-type)); border-radius: calc(8px * var(--mmc-round)); font-size: calc(13px * var(--mmc-type)); }
.mmc-lib-seg { display: flex; align-self: flex-start; padding: 3px; border: 1px solid var(--mmc-line); border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface); }
.mmc-lib-seg > button {
  height: calc(28px * var(--mmc-type)); padding: 0 10px; border: 0; border-radius: calc(6px * var(--mmc-round)); background: none;
  color: var(--mmc-dim); font-family: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer;
}
.mmc-lib-seg > button:hover { color: var(--mmc-text); }
.mmc-lib-seg > button[aria-pressed="true"] { color: var(--mmc-strong); background: var(--mmc-surface-3); }
.mmc-lib-btn {
  height: calc(36px * var(--mmc-type)); padding: 0 14px; border: 1px solid var(--mmc-line-3); border-radius: calc(8px * var(--mmc-round));
  background: none; color: var(--mmc-text); font-family: inherit; font-size: calc(13px * var(--mmc-type)); white-space: nowrap; cursor: pointer;
}
.mmc-lib-btn:hover:not(:disabled) { background: var(--mmc-surface-2); }
.mmc-lib-btn:disabled { opacity: .5; cursor: default; }
.mmc-lib-btn.primary { border-color: transparent; background: var(--mmc-ink); color: var(--mmc-on-ink); font-weight: 500; }
.mmc-lib-btn.primary:hover { background: var(--mmc-text); }
.mmc-lib-btn.danger { color: var(--mmc-warn); border-color: color-mix(in srgb, var(--mmc-warn) 45%, transparent); }
.mmc-lib-btn.danger.armed { color: var(--mmc-strong); background: var(--mmc-bad-solid); border-color: transparent; }

/* The tags wrap here, where there is a whole column for them. */
.mmc-lib-open .mmc-preset-shelf-strip { flex-wrap: wrap; gap: 6px; padding: 0; overflow: visible; }
.mmc-lib-open .mmc-shelf { background: none; border-color: var(--mmc-line-2); color: var(--mmc-text); }
.mmc-lib-open .mmc-shelf:hover { background: var(--mmc-surface-2); }
.mmc-lib-open .mmc-shelf[aria-pressed="true"], .mmc-lib-attach[aria-pressed="true"], .mmc-lib-btn[aria-pressed="true"], .mmc-lib-pin[aria-pressed="true"] {
  color: var(--mmc-accent); background: color-mix(in srgb, var(--mmc-accent) 13%, transparent); border-color: var(--mmc-accent);
}
.mmc-lib-missing { margin-left: auto; display: flex; align-items: center; gap: 6px; height: calc(30px * var(--mmc-type)); padding: 0 6px; border: 0; background: none;
  color: var(--mmc-dim); font-family: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer; }
.mmc-lib-missing:hover { color: var(--mmc-strong); }

/* ---- the cards ---- */
.mmc-lib-card {
  position: relative; display: flex; flex-direction: column; min-width: 0; overflow: hidden;
  border: 1px solid var(--mmc-line); border-radius: calc(10px * var(--mmc-round)); background: var(--mmc-surface);
}
.mmc-lib-card:hover { border-color: var(--mmc-line-2); }
.mmc-lib-card:has(> .mmc-lib-plate[aria-selected="true"]) { border-color: var(--mmc-line-3); background: var(--mmc-surface-2); }
.mmc-lib-plate { position: relative; display: block; height: 170px; padding: 0; border: 0; background: none; cursor: pointer; }
.mmc-lib-plate > .mmc-lib-mark { position: absolute; top: 10px; right: 10px; width: 10px; height: 10px; box-shadow: 0 0 0 2px var(--mmc-scrim); }
.mmc-lib-plate .mmc-lib-hero { height: 100%; }
.mmc-lib-hero { position: relative; width: 100%; overflow: hidden; background: var(--mmc-float); display: flex; align-items: center; justify-content: center; }
.mmc-lib-hero > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
/* Drawn on white, so shown whole on white: filling the plate would cut off an
   outfit's shoes. White in every theme, because the picture is. */
.mmc-lib-hero[data-white] { background: #fff; }
.mmc-lib-hero[data-white] > img { object-fit: contain; }
.mmc-lib-none { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-lib-state {
  position: absolute; left: 8px; bottom: 8px; padding: 3px 8px; border-radius: calc(10px * var(--mmc-round));
  background: var(--mmc-bg); color: var(--mmc-text); font-style: normal; font-size: calc(11px * var(--mmc-type));
}
.mmc-lib-state[data-state="failed"] { color: var(--mmc-warn); }
/* With no picture under it yet, it is said in the middle. */
.mmc-lib-hero[data-empty] > .mmc-lib-state { position: static; padding: 0; background: none; font-size: calc(12px * var(--mmc-type)); }
.mmc-lib-hero[data-empty] > .mmc-lib-state[data-state="rendering"] { color: var(--mmc-dim); }
.mmc-lib-hero[data-empty] > .mmc-lib-state[data-state="rendering"]::before {
  content: ""; display: block; width: 22px; height: 22px; margin: 0 auto 10px; box-sizing: border-box;
  border: 2px solid var(--mmc-line-3); border-top-color: transparent; border-radius: 50%; animation: mmc-lib-turn 1.2s linear infinite;
}
@keyframes mmc-lib-turn { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .mmc-lib-hero[data-empty] > .mmc-lib-state[data-state="rendering"]::before { animation: none; } }
/* The star waits for the pointer, unless it is lit. */
.mmc-lib-card > .mmc-preset-star { right: auto; left: 8px; background: var(--mmc-scrim-3); color: var(--mmc-text); opacity: 0; }
.mmc-lib-card:hover > .mmc-preset-star, .mmc-lib-card > .mmc-preset-star:focus-visible, .mmc-lib-card > .mmc-preset-star[aria-pressed="true"] { opacity: 1; }
.mmc-lib-card > .mmc-preset-star[aria-pressed="true"] { color: var(--mmc-accent); }
.mmc-lib-words {
  flex: 1; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 0; background: none;
  color: var(--mmc-text); font-family: inherit; text-align: left; cursor: pointer;
}
.mmc-lib-words > b {
  font-size: calc(13px * var(--mmc-type)); font-weight: 500; line-height: 1.3; min-height: 2.6em; color: var(--mmc-strong);
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
}
.mmc-lib-words:hover > b { text-decoration: underline; text-underline-offset: 3px; }
.mmc-lib-words > span {
  color: var(--mmc-dim); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11.5px * var(--mmc-type)); line-height: 1.45;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden;
}
.mmc-lib-acts-row { display: flex; gap: 6px; padding: 0 12px 12px; }
.mmc-lib-attach, .mmc-lib-ref {
  height: calc(30px * var(--mmc-type)); border-radius: calc(6px * var(--mmc-round)); font-family: inherit; font-size: calc(12px * var(--mmc-type)); white-space: nowrap; cursor: pointer;
}
.mmc-lib-attach { flex: 1; border: 1px solid transparent; background: var(--mmc-ink); color: var(--mmc-on-ink); font-weight: 500; }
.mmc-lib-ref { padding: 0 10px; border: 1px solid var(--mmc-line-2); background: none; color: var(--mmc-text); }
.mmc-lib-ref:hover:not(:disabled) { background: var(--mmc-surface-3); }
.mmc-lib-ref:disabled { opacity: .45; cursor: default; }

/* ---- the shot ---- */
.mmc-lib-open .mmc-preset-insp > .mmc-lib-eyebrow:not(:first-child) { margin-top: 6px; }
.mmc-lib-shot { display: flex; flex-direction: column; gap: 2px; font-size: calc(13px * var(--mmc-type)); }
.mmc-lib-shot > b { font-weight: 500; color: var(--mmc-strong); }
.mmc-lib-shot > b::first-letter { text-transform: uppercase; }
.mmc-lib-shot > span { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-lib-worn { display: flex; flex-direction: column; gap: 8px; }
.mmc-lib-worn-row {
  display: flex; align-items: center; gap: 10px; padding: 4px 4px 4px 10px; border: 1px solid var(--mmc-line-2);
  border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface);
}
.mmc-lib-worn-kind { width: 70px; flex: none; color: var(--mmc-dim); font-size: calc(10px * var(--mmc-type)); letter-spacing: .06em; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; }
.mmc-lib-worn-name { flex: 1; min-width: 0; padding: 4px 0; border: 0; background: none; color: var(--mmc-text); font-family: inherit; font-size: calc(12.5px * var(--mmc-type)); line-height: 1.35; text-align: left; cursor: pointer; }
.mmc-lib-worn-name:hover { color: var(--mmc-strong); }
.mmc-lib-worn-x { width: 28px; height: 28px; flex: none; border: 0; border-radius: calc(6px * var(--mmc-round)); background: none; color: var(--mmc-dim); font-size: calc(16px * var(--mmc-type)); cursor: pointer; }
.mmc-lib-worn-x:hover { color: var(--mmc-strong); background: var(--mmc-surface-3); }
.mmc-lib-said {
  padding: 12px; border: 1px solid var(--mmc-line); border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11.5px * var(--mmc-type)); line-height: 1.55;
  white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
}
.mmc-lib-open .mmc-preset-insp-hint { margin: 0; }

/* ---- an entry's page ---- */
.mmc-lib-page { flex-direction: column; gap: 24px; padding: 24px 28px 28px; overflow-y: auto; }
.mmc-lib-page-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
.mmc-lib-gap { flex: 1; }
.mmc-lib-crumb { display: flex; align-items: center; gap: 6px; padding: 4px 0; border: 0; background: none; color: var(--mmc-dim); font-family: inherit; font-size: calc(13px * var(--mmc-type)); cursor: pointer; }
.mmc-lib-crumb svg { transform: rotate(90deg); }
.mmc-lib-crumb:hover { color: var(--mmc-strong); }
.mmc-lib-badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: calc(12px * var(--mmc-round));
  background: var(--mmc-surface-2); color: var(--mmc-text); font-size: calc(12px * var(--mmc-type));
}
.mmc-lib-badge[data-origin="stagehand"] { background: color-mix(in srgb, var(--mmc-tag-4) 18%, transparent); color: color-mix(in oklab, var(--mmc-tag-4) 70%, var(--mmc-ink)); }
.mmc-lib-page-body { display: flex; gap: 32px; align-items: flex-start; }
.mmc-lib-page-left { flex: 0 1 380px; min-width: 240px; display: flex; flex-direction: column; gap: 12px; }
.mmc-lib-page-right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 18px; }
.mmc-lib-frame { position: relative; overflow: hidden; border: 1px solid var(--mmc-line); border-radius: calc(12px * var(--mmc-round)); }
.mmc-lib-frame .mmc-lib-hero { aspect-ratio: var(--mmc-lib-ratio, 1 / 1); max-height: 500px; }
.mmc-lib-caption {
  position: absolute; left: 12px; bottom: 12px; padding: 2px 7px; border-radius: calc(6px * var(--mmc-round)); background: var(--mmc-scrim-3); color: var(--mmc-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11px * var(--mmc-type));
}
.mmc-lib-frame .mmc-lib-state { bottom: auto; top: 12px; left: 12px; }
.mmc-lib-page-acts { display: flex; gap: 8px; }
.mmc-lib-page-acts > button { flex: 1; }
.mmc-lib-facts { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-lib-facts > dd { margin: 0; color: var(--mmc-text); }
.mmc-lib-pair { display: flex; flex-wrap: wrap; gap: 18px 24px; }
.mmc-lib-pair:empty { display: none; }
.mmc-lib-pin { height: calc(36px * var(--mmc-type)); padding: 0 12px; border: 1px solid var(--mmc-line-2); border-radius: calc(8px * var(--mmc-round)); background: none; color: var(--mmc-text); font-family: inherit; font-size: calc(13px * var(--mmc-type)); cursor: pointer; }
.mmc-lib-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-lib-tag {
  display: inline-flex; align-items: center; height: calc(30px * var(--mmc-type)); box-sizing: border-box; padding: 0 12px; border-radius: calc(15px * var(--mmc-round));
  background: var(--mmc-surface-2); color: var(--mmc-text); font-size: calc(12.5px * var(--mmc-type));
}
.mmc-lib-tag > button { margin: 0 -6px 0 4px; padding: 0 5px; border: 0; background: none; color: var(--mmc-dim); font: inherit; cursor: pointer; }
.mmc-lib-tag > button:hover { color: var(--mmc-strong); }
.mmc-lib-tag.new { width: 96px; border: 1px dashed var(--mmc-line-3); background: none; font-family: inherit; outline: none; }
.mmc-lib-tag.new:focus { border-color: var(--mmc-accent); }
.mmc-lib-prompt { margin: 0; font-size: calc(13px * var(--mmc-type)); line-height: 1.6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--mmc-text); user-select: text; }
.mmc-lib-why { margin: 0; font-size: calc(12px * var(--mmc-type)); line-height: 1.4; color: var(--mmc-warn); overflow-wrap: anywhere; }
.mmc-lib-field { display: flex; flex-direction: column; gap: 6px; }
.mmc-lib-field > span { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-lib-page .mmc-lib-field > span { font-size: calc(11px * var(--mmc-type)); letter-spacing: .08em; text-transform: uppercase; }
.mmc-lib-field > small { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-lib-input {
  width: 100%; box-sizing: border-box; min-height: calc(34px * var(--mmc-type)); padding: 7px 10px;
  border: 1px solid var(--mmc-line); border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface);
  color: var(--mmc-text); font-family: inherit; font-size: calc(13px * var(--mmc-type)); line-height: 1.45; outline: none; resize: vertical;
}
.mmc-lib-input:focus { border-color: var(--mmc-line-3); }
.mmc-lib-page textarea.mmc-lib-input { padding: 12px; line-height: 1.6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.mmc-lib-settings { margin-top: auto; padding-top: 14px; border-top: 1px solid var(--mmc-line); display: flex; flex-direction: column; gap: 12px; }

/* Narrower, the shot goes under the cards, and the rail lies down over them. */
@media (max-width: 1080px) {
  .mmc-lib-open .mmc-preset-frame { grid-template: auto auto auto minmax(0, 1fr) auto / 176px minmax(0, 1fr); }
  .mmc-lib-open .mmc-preset-insp { grid-area: 5 / 2; max-height: 34vh; border-left: 0; border-top: 1px solid var(--mmc-line); }
  .mmc-lib-page-body { flex-direction: column; align-items: stretch; }
  .mmc-lib-page-left { flex: none; }
}
@media (max-width: 700px) {
  .mmc-lib-open .mmc-preset-frame { grid-template: auto auto auto auto minmax(0, 1fr) auto / minmax(0, 1fr); }
  .mmc-lib-open .mmc-lib-rail { grid-area: 1 / 1; padding: 8px 12px; border-right: 0; border-bottom: 1px solid var(--mmc-line); }
  .mmc-lib-rail > :not(.mmc-lib-cats) { display: none; }
  .mmc-lib-cats { flex-direction: row; overflow-x: auto; }
  .mmc-lib-cat { flex: none; }
  .mmc-lib-cat-name { white-space: nowrap; }
  .mmc-lib-open .mmc-modal-head { gap: 14px; padding: 16px 16px 12px; }
  .mmc-lib-open .mmc-tab { white-space: nowrap; font-size: calc(15px * var(--mmc-type)); }
  .mmc-lib-open .mmc-close { flex: none; }
  .mmc-lib-model > span { display: none; }
  .mmc-lib-model, .mmc-lib-model .mmc-lib-input { min-width: 0; }
  .mmc-lib-open .mmc-modal-bar { grid-area: 2 / 1; }
  .mmc-lib-open .mmc-shelves { grid-area: 3 / 1; }
  .mmc-lib-open .mmc-preset-problem { grid-area: 4 / 1; }
  .mmc-lib-open .mmc-preset-grid, .mmc-lib-editing .mmc-lib-page { grid-area: 5 / 1; }
  .mmc-lib-open .mmc-preset-insp { grid-area: 6 / 1; max-height: 20vh; }
  .mmc-lib-open .mmc-preset-shelf-strip { flex-wrap: nowrap; overflow-x: auto; }
}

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
.mmc-sh-entry.wrote { border-color: color-mix(in srgb, var(--mmc-tag-4) 42%, transparent); background: color-mix(in srgb, var(--mmc-tag-4) 9%, var(--mmc-surface)); }
.mmc-sh-entry-words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mmc-sh-entry-words > small { color: var(--mmc-dim); font-size: calc(11px * var(--mmc-type)); letter-spacing: .04em; text-transform: uppercase; }
.mmc-sh-entry.wrote .mmc-sh-entry-words > small { color: color-mix(in oklab, var(--mmc-tag-4) 70%, var(--mmc-ink)); }
.mmc-sh-entry-words > b { font-weight: 500; color: var(--mmc-strong); }
`;
