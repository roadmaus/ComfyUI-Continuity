// The checkpoint browser: the LoRA manager's Checkpoints tab and the window a
// weights field opens. Cards and grid are the LoRA manager's own classes; what
// is here is the pane's frame and the lines a checkpoint card adds.
// No backticks or ${} anywhere in the CSS: each chunk is one template literal.
export const css = `
/* --- checkpoint browser ---------------------------------------------------- */
/* A flex column that takes the modal's remaining height, so the grid inside
   scrolls the way the LoRA grid does as a direct child of the modal. */
/* Not plain mmc-weights: that is the weights pill, and this panel's column and
   its flex stretched the pill across the sampler row. */
.mmc-weights-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* The filename under the Civitai title: folder dim and first to give way, the
   file cut at its end — the same two spans the weights rows use. */
.mmc-weights-file {
  display: flex; min-width: 0; white-space: nowrap;
  font-size: calc(11px * var(--mmc-type)); color: var(--mmc-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.mmc-weights-facts { font-size: calc(11px * var(--mmc-type)); color: var(--mmc-off); }
.mmc-weights-use {
  margin-top: 6px; align-self: flex-start; padding: 4px 12px;
  border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-line);
  background: none; color: var(--mmc-text); font-family: inherit;
  font-size: calc(12px * var(--mmc-type)); cursor: pointer;
}
.mmc-weights-use:hover { background: var(--mmc-surface-2); }
.mmc-weights-use.on { color: var(--mmc-blue); border-color: transparent; cursor: default; }
.mmc-weights-use.on:hover { background: none; }
/* The detail sheet's "Use as ..." when it was opened from a weights field:
   the first thing in the info pane, left of the close button's corner. */
.mmc-sheet-use { align-self: flex-start; margin: 0; }
/* The popover row's details button: quiet until the row is hovered, so a list
   of files still reads as a list of files. */
.mmc-opt-info {
  flex: none; margin-left: auto; margin-right: 6px; width: 22px; height: 22px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 50%; border: 0; background: none; color: var(--mmc-off);
  font-family: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer; opacity: 0;
}
.mmc-opt:hover .mmc-opt-info, .mmc-opt[data-cursor="true"] .mmc-opt-info { opacity: 1; }
.mmc-opt-info:hover { color: var(--mmc-text); background: var(--mmc-surface-2); }
`;
