// What the swap bench has that the others do not: the outline on the glass, the
// cast on the rail, and the chips' room. The rest is `styles/bench.js`, and the
// chips themselves are Restyle's (`styles/presets.js`).

export const css = `
/* --- the glass ------------------------------------------------------------ */
/* The footage is cropped to the swap's canvas by the few pixels the grid costs,
   as the render crops it, so both halves of the seam line up. */
.mmc-sw-layer { object-fit: cover; }
/* A step of the render: small, so it is enlarged, and whole, whatever its shape. */
.mmc-sw-live { object-fit: contain; }
.mmc-bn-frame:has(> .mmc-sw-live) { cursor: default; }
.mmc-bn-frame.solo.mmc-sw-aim { cursor: crosshair; }
/* The mask's edge, sent as an alpha and coloured here. */
.mmc-sw-line {
  position: absolute; inset: 0; pointer-events: none; background: var(--mmc-accent);
  -webkit-mask: var(--mmc-line-mask) center / 100% 100% no-repeat;
  mask: var(--mmc-line-mask) center / 100% 100% no-repeat;
}
.mmc-sw-dots { position: absolute; inset: 0; pointer-events: none; }
.mmc-sw-dots span {
  position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%;
  background: var(--mmc-accent); box-shadow: 0 0 0 2px var(--mmc-scrim-3);
}
.mmc-sw-dots .not { background: var(--mmc-bad); }

/* --- the rail ------------------------------------------------------------- */
.mmc-sw-who { resize: vertical; min-height: calc(46px * var(--mmc-type)); line-height: 1.45; }
.mmc-sw-hint {
  margin: 0; display: flex; align-items: center; gap: 8px;
  font-size: calc(11.5px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-dim);
}
.mmc-sw-cast { display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(62px * var(--mmc-type)), 1fr)); gap: 8px; }
.mmc-sw-face {
  display: flex; flex-direction: column; align-items: center; gap: 5px; min-width: 0; padding: 5px;
  border: 1px solid transparent; border-radius: calc(9px * var(--mmc-round)); background: none;
  color: var(--mmc-dim); cursor: pointer; font: inherit; font-size: calc(11px * var(--mmc-type));
}
.mmc-sw-face img, .mmc-sw-face svg {
  width: 100%; aspect-ratio: 1; height: auto; box-sizing: border-box; object-fit: cover; object-position: 50% 15%;
  border-radius: calc(6px * var(--mmc-round)); background: var(--mmc-surface-2);
}
.mmc-sw-face svg { padding: 30%; stroke: currentColor; fill: none; stroke-width: 1.6; }
.mmc-sw-face span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-sw-face:hover:not(:disabled) { background: var(--mmc-wash); color: var(--mmc-text); }
.mmc-sw-face.on { border-color: var(--mmc-accent); color: var(--mmc-strong); }
.mmc-sw-face.add svg { background: none; border: 1px dashed var(--mmc-line-2); }
.mmc-sw-face:disabled { opacity: .4; cursor: default; }
.mmc-sw-face:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-sw-shots { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-sw-shots button {
  width: calc(40px * var(--mmc-type)); aspect-ratio: 1; padding: 0; overflow: hidden; cursor: pointer;
  border: 1px solid var(--mmc-line); border-radius: calc(6px * var(--mmc-round)); background: none;
}
.mmc-sw-shots button.on { border-color: var(--mmc-accent); }
.mmc-sw-shots button:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-sw-shots img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mmc-sw-looks .mmc-restyle-chip { max-width: 100%; box-sizing: border-box; }
.mmc-sw-looks .mmc-restyle-chip > span { overflow-wrap: anywhere; }
.mmc-sw-looks .mmc-restyle-x { flex: none; }
.mmc-sw-looks .mmc-restyle-add { width: calc(130px * var(--mmc-type)); }
.mmc-sw-files { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
.mmc-sw-files li { display: flex; flex-direction: column; gap: 2px; font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sw-files a { color: var(--mmc-accent); overflow-wrap: anywhere; }
/* The label over the file: the rail is too narrow for the popover's two columns. */
.mmc-sw-setup { display: flex; flex-direction: column; gap: 6px; }
.mmc-sw .mmc-sw-file { flex-wrap: wrap; gap: 2px 6px; padding: 0; }
.mmc-sw .mmc-sw-file .mmc-weight-name { width: 100%; font-size: calc(11.5px * var(--mmc-type)); }
.mmc-sw .mmc-sw-file .mmc-weight-file { border: 1px solid var(--mmc-line); }
.mmc-sw .mmc-sw-file .mmc-weight-file:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-sw .mmc-bn-rail .mmc-pills { gap: 6px; }
.mmc-sw-more { display: flex; flex-direction: column; }
.mmc-sw-more > summary { cursor: pointer; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sw-more > summary:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 3px; }
.mmc-sw-more > .mmc-bn-dial, .mmc-sw-more > .mmc-bn-list { margin-top: 12px; }
.mmc-sw-seed { display: flex; gap: 6px; }
.mmc-sw-seed .mmc-bn-text { flex: 1; min-width: 0; font-variant-numeric: tabular-nums; }
.mmc-sw-seed button { height: auto; padding: 0 10px; display: flex; align-items: center; }
.mmc-sw-seed svg { stroke: currentColor; fill: none; stroke-width: 1.6; }

/* --- the foot ------------------------------------------------------------- */
.mmc-sw-say { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sw-progress { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
.mmc-sw-progress .mmc-sw-say { color: var(--mmc-text); font-variant-numeric: tabular-nums; }
.mmc-sw-meter { height: 4px; border-radius: 2px; overflow: hidden; background: var(--mmc-surface-2); }
.mmc-sw-meter i { display: block; width: 0; height: 100%; background: var(--mmc-accent); transition: width 200ms ease; }
.mmc-sw-skip {
  background: none; border: 0; padding: 6px 8px; cursor: pointer; white-space: nowrap;
  color: var(--mmc-dim); font: inherit; font-size: calc(12.5px * var(--mmc-type)); text-decoration: underline;
  text-underline-offset: 3px; text-decoration-color: var(--mmc-line-3);
}
.mmc-sw-skip:hover:not(:disabled) { color: var(--mmc-text); }
.mmc-sw-skip:disabled { opacity: .5; cursor: default; }
.mmc-sw-skip:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-sw .mmc-bn-run { display: inline-flex; align-items: center; gap: 9px; }
`;
