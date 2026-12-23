// The model managers' Organize list, and the frame both grids sit in.
// No backticks or ${} anywhere in the CSS: each chunk is one template literal.
export const css = `
/* --- organize ------------------------------------------------------------- */
.mmc-org { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
.mmc-org-note {
  display: flex; align-items: center; gap: 14px; padding: 8px 20px;
  color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type));
}
.mmc-org-note .mmc-gal-type { flex: none; background: var(--mmc-surface-2); }
.mmc-org-note .mmc-gal-type[aria-pressed="true"] { background: var(--mmc-accent); color: var(--mmc-on-accent); }
.mmc-org-note .mmc-gal-type:disabled { opacity: .45; cursor: default; }
/* One set of columns for the head and every row, so they line up without a table. */
.mmc-org-head, .mmc-org-row {
  display: grid; align-items: center; gap: 0 14px;
  grid-template-columns: 18px minmax(0, 1fr) repeat(3, calc(104px * var(--mmc-type))) calc(72px * var(--mmc-type));
}
.mmc-org-head { flex: none; padding: 4px 32px 8px; border-bottom: 1px solid var(--mmc-line); }
.mmc-org-col {
  display: flex; align-items: center; gap: 4px; min-width: 0; padding: 4px 0; border: 0; background: none;
  color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); font-family: inherit; white-space: nowrap; cursor: pointer;
}
.mmc-org-col:hover, .mmc-org-col[aria-pressed="true"] { color: var(--mmc-strong); }
.mmc-org-col i { display: grid; transform: rotate(180deg); }
.mmc-org-col i.down { transform: none; }
.mmc-org-list { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 20px 110px; }
.mmc-org-row {
  width: 100%; box-sizing: border-box; padding: 6px 12px; border: 0; border-radius: calc(10px * var(--mmc-round));
  background: none; color: var(--mmc-text); font-size: calc(13px * var(--mmc-type)); font-family: inherit;
  text-align: left; cursor: pointer; user-select: none; content-visibility: auto; contain-intrinsic-height: auto 56px;
}
.mmc-org-row:hover { background: var(--mmc-surface-2); }
.mmc-org-row[aria-checked="true"] { background: color-mix(in srgb, var(--mmc-accent) 14%, transparent); }
.mmc-org-row:focus-visible, .mmc-org-col:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: -2px; }
.mmc-org-box {
  width: 16px; height: 16px; box-sizing: border-box; border: 1.5px solid var(--mmc-edge-2); border-radius: 5px;
}
.mmc-org-row[aria-checked="true"] .mmc-org-box {
  border-color: var(--mmc-accent); background: var(--mmc-accent); box-shadow: inset 0 0 0 3px var(--mmc-float);
}
.mmc-org-name { display: flex; align-items: center; gap: 12px; min-width: 0; }
.mmc-org-art {
  flex: none; display: grid; place-items: center; width: calc(58px * var(--mmc-type)); height: calc(44px * var(--mmc-type));
  border-radius: calc(7px * var(--mmc-round)); overflow: hidden; background: var(--mmc-surface-2); color: var(--mmc-off);
}
.mmc-org-art img, .mmc-org-art video { width: 100%; height: 100%; object-fit: cover; }
.mmc-org-words { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.mmc-org-words b, .mmc-org-words small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-org-words b { font-weight: 500; }
.mmc-org-words small { color: var(--mmc-dim); font-size: calc(11px * var(--mmc-type)); }
.mmc-org-name em {
  flex: none; display: flex; align-items: center; min-height: 20px; padding: 0 7px; border-radius: 10px;
  background: var(--mmc-surface-3); color: var(--mmc-accent); font-size: calc(11px * var(--mmc-type)); font-style: normal;
}
.mmc-org-used, .mmc-org-last, .mmc-org-added, .mmc-org-size { color: var(--mmc-dim); font-variant-numeric: tabular-nums; }
.mmc-org-row .mmc-org-used { color: var(--mmc-text); }
.mmc-org-size { justify-content: flex-end; text-align: right; }
.mmc-org-tail { min-height: 1px; padding: 0 12px; color: var(--mmc-dim); font-size: calc(13px * var(--mmc-type)); }
.mmc-org-tail:not(:empty) { padding-block: 40px; text-align: center; }
/* Out of room, the date it was added goes first and the last use after it. */
@container (max-width: 760px) {
  .mmc-org-added { display: none; }
  .mmc-org-head, .mmc-org-row { grid-template-columns: 18px minmax(0, 1fr) repeat(2, calc(96px * var(--mmc-type))) calc(68px * var(--mmc-type)); }
}
@container (max-width: 560px) {
  .mmc-org-last { display: none; }
  .mmc-org-head, .mmc-org-row { grid-template-columns: 18px minmax(0, 1fr) calc(88px * var(--mmc-type)) calc(64px * var(--mmc-type)); }
}
`;
