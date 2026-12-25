// The Personas page of the Library tab (personatab.js). A persona's card and
// page are drawn with the Library's own classes (styles/library.js); what is
// here is only what a persona has and an entry has not: a kit in lines in the
// place of a picture, and a list of what it remembers.

export const css = `
/* Cards of words, so all of one width. */
.mmc-preset-grid.mmc-per-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); align-items: stretch; grid-auto-rows: max-content; gap: 14px; }
.mmc-per-grid > .mmc-preset-empty { grid-column: 1 / -1; }
.mmc-per-card { padding-top: 6px; }
.mmc-per-card[data-attached] { border-color: var(--mmc-accent); }
.mmc-per-card > .mmc-lib-mark { position: absolute; top: 12px; right: 12px; width: 10px; height: 10px; }
.mmc-per-card > .mmc-lib-words { flex: none; padding-right: 30px; }
.mmc-per-card > .mmc-lib-words > b { min-height: 0; font-size: calc(15px * var(--mmc-type)); }
.mmc-per-kit { flex: 1; margin: 0; padding: 0 12px 12px 28px; display: flex; flex-direction: column; gap: 4px;
  color: var(--mmc-text); font-size: calc(12px * var(--mmc-type)); line-height: 1.4; }
.mmc-per-kit > li { overflow-wrap: anywhere; }
.mmc-per-kit > li.more { list-style: none; color: var(--mmc-dim); }
.mmc-preset-insp > .mmc-per-kit { flex: none; padding: 0 0 0 16px; }
.mmc-per-memlist { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; font-size: calc(13px * var(--mmc-type)); }
.mmc-per-memlist > li { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px; border-radius: calc(6px * var(--mmc-round)); }
.mmc-per-memlist > li:hover { background: var(--mmc-surface-2); }
.mmc-per-memlist > li > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.mmc-per-memlist > li > button { flex: none; border: 0; background: none; color: var(--mmc-dim); font: inherit; cursor: pointer; }
.mmc-per-memlist > li > button:hover { color: var(--mmc-strong); }
`;
