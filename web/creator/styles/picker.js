// Picker modal, shelves, organize mode.
// No backticks or ${} anywhere in the CSS: each chunk is one template literal.
export const css = `
/* --- picker modal --------------------------------------------------------- */
.mmc-overlay {
  position: fixed; inset: 0; z-index: 1400; background: var(--mmc-scrim-2);
  display: flex; align-items: center; justify-content: center; padding: 40px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
}
.mmc-modal {
  background: var(--mmc-float); border: 1px solid var(--mmc-line); border-radius: calc(22px * var(--mmc-round));
  width: min(1100px, 100%); height: min(760px, 100%);
  display: flex; flex-direction: column; color: var(--mmc-text); overflow: hidden;
  box-shadow: 0 30px 80px var(--mmc-shadow);
}
.mmc-modal-head {
  display: flex; align-items: center; gap: 22px; padding: 20px 24px 14px;
  border-bottom: 1px solid var(--mmc-line);
}
.mmc-tab {
  background: none; border: 0; padding: 4px 0; color: var(--mmc-dim);
  font-size: calc(17px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-tab[aria-selected="true"] { color: var(--mmc-strong); font-weight: 500; }
.mmc-close {
  margin-left: auto; width: calc(34px * var(--mmc-type)); height: calc(34px * var(--mmc-type)); border-radius: 50%;
  background: var(--mmc-surface-2); border: 0; color: var(--mmc-text); cursor: pointer; font-size: calc(16px * var(--mmc-type));
}
.mmc-modal-bar { display: flex; gap: 12px; padding: 16px 24px; align-items: center; }
.mmc-search {
  flex: 1; height: calc(40px * var(--mmc-type)); border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-surface);
  border: 1px solid var(--mmc-line); color: var(--mmc-text); padding: 0 14px;
  font-size: calc(14px * var(--mmc-type)); font-family: inherit; outline: none;
}
.mmc-upload {
  height: calc(40px * var(--mmc-type)); padding: 0 18px; border-radius: calc(20px * var(--mmc-round)); background: var(--mmc-ink); border: 0;
  color: var(--mmc-on-ink); font-size: calc(14px * var(--mmc-type)); font-weight: 500; font-family: inherit; cursor: pointer;
}
/* padding-bottom clears the floating Add/Cancel bar, which is positioned over
   the grid — without it the last row sits underneath and cannot be clicked. */
.mmc-grid {
  flex: 1; overflow-y: auto; padding: 4px 24px 96px;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 14px;
  align-content: start;
  /* The grid is a flex child with a definite height, and implicit auto rows in
     one get fitted into that height rather than sized to their contents: with
     more rows than fit, every row is squeezed and the cards clip. max-content
     pins each row to the cards in it and lets the grid scroll, which is what
     overflow-y is here for. */
  grid-auto-rows: max-content;
}
/* The lazy-load sentinel takes a full grid row of its own: left in the normal
   flow it would sit beside the last cells and be "visible" from the start. */
.mmc-grid-sentinel { grid-column: 1 / -1; height: 1px; }
/* Page numbers for a folder too large to scroll end to end, and the way back to
   what has landed since. Bottom-left of the pictures, mirroring the foot
   bottom-right. */
.mmc-gal-float { position: absolute; bottom: 34px; left: 24px; display: flex; align-items: center; gap: 10px; }
.mmc-gal-float:empty { display: none; }
.mmc-pager {
  display: flex; align-items: center; gap: 4px; padding: 8px 10px;
  background: var(--mmc-surface); border: 1px solid var(--mmc-line); border-radius: calc(14px * var(--mmc-round));
  box-shadow: 0 12px 32px var(--mmc-shadow-soft);
}
.mmc-gal-new {
  height: calc(40px * var(--mmc-type)); padding: 0 16px; border: 0; border-radius: calc(20px * var(--mmc-round));
  background: var(--mmc-accent); color: var(--mmc-on-accent); box-shadow: 0 12px 32px var(--mmc-shadow-soft);
  font-size: calc(13px * var(--mmc-type)); font-weight: 600; font-family: inherit; white-space: nowrap; cursor: pointer;
}
.mmc-page {
  min-width: calc(28px * var(--mmc-type)); height: calc(28px * var(--mmc-type)); padding: 0 6px; border-radius: calc(8px * var(--mmc-round));
  background: none; border: 0; color: var(--mmc-dim);
  font-size: calc(12px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-page:hover { color: var(--mmc-text); background: var(--mmc-surface-2); }
.mmc-page[aria-current="true"] { background: var(--mmc-surface-3); color: var(--mmc-strong); }
.mmc-page:disabled { opacity: .35; cursor: default; background: none; }
.mmc-page-gap { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); padding: 0 2px; }
/* A cell is its file's own shape, so a frame is judged whole: --mmc-ar is set
   per cell, the line fills out by those shares, and the last line of a day is
   closed by a filler that takes what is left over.
   The media stays out of flow. In flow, thumbnails rendered at their natural
   height and spilled over the lines above and below; whatever the host page does
   to img/video sizing, an absolutely positioned child cannot push its container
   taller. */
.mmc-cell {
  --mmc-row: calc(180px * var(--mmc-type));
  position: relative; display: block; box-sizing: border-box;
  flex: var(--mmc-ar, 1) 1 calc(var(--mmc-ar, 1) * var(--mmc-row)); min-width: 0;
  max-width: calc(var(--mmc-ar, 1) * var(--mmc-row) * 1.6); aspect-ratio: var(--mmc-ar, 1);
  border-radius: calc(12px * var(--mmc-round)); overflow: hidden;
  background: var(--mmc-surface); border: 2px solid transparent; cursor: pointer;
}
.mmc-cell.piece { outline: 1px solid var(--mmc-accent); outline-offset: -1px; }
.mmc-cell.piece[aria-selected="true"], .mmc-cell.piece:focus-visible { outline: none; }
.mmc-cell[aria-selected="true"] { border-color: var(--mmc-strong); }
.mmc-cell:focus-visible { outline: none; border-color: var(--mmc-edge-2); }
.mmc-cell img, .mmc-cell video, .mmc-cell-fallback {
  position: absolute; inset: 0; width: 100%; height: 100%; box-sizing: border-box;
}
.mmc-cell img, .mmc-cell video { object-fit: contain; display: block; }
.mmc-cell-fallback {
  display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px; color: var(--mmc-dim);
  font-size: calc(11px * var(--mmc-type)); padding: 8px; text-align: center; word-break: break-all;
}
.mmc-cell-fallback svg { width: 26px; height: 26px; stroke: currentColor; fill: none; stroke-width: 1.5; }
.mmc-check {
  position: absolute; top: 8px; right: 8px; width: 22px; height: 22px;
  border-radius: 50%; background: var(--mmc-blue); display: none;
  align-items: center; justify-content: center;
}
.mmc-cell[aria-selected="true"] .mmc-check { display: flex; }
.mmc-check::after {
  content: ""; width: 5px; height: 10px; border: solid var(--mmc-strong);
  border-width: 0 2px 2px 0; transform: rotate(45deg) translate(-1px,-1px);
}
/* The segment badge. Invisible until the cell is hovered, focused or selected,
   unless it carries a setting — an untouched grid should look untouched. */
.mmc-cell-trim {
  position: absolute; top: 8px; left: 8px; display: none;
  align-items: center; gap: 5px; max-width: calc(100% - 44px);
  padding: 3px 8px 3px 6px; border-radius: calc(9px * var(--mmc-round)); border: 1px solid var(--mmc-line);
  background: var(--mmc-scrim-3); color: var(--mmc-text);
  font-size: calc(10px * var(--mmc-type)); font-family: inherit; cursor: pointer;
  white-space: nowrap; overflow: hidden;
}
.mmc-cell:hover .mmc-cell-trim,
.mmc-cell:focus-visible .mmc-cell-trim,
.mmc-cell[aria-selected="true"] .mmc-cell-trim,
.mmc-cell-trim.set { display: flex; }
.mmc-cell-trim.set { background: color-mix(in srgb, var(--mmc-blue) 90%, transparent); border-color: transparent; }
.mmc-cell-trim:hover { background: var(--mmc-scrim-3); }
.mmc-cell-trim.set:hover { background: var(--mmc-blue); }
.mmc-cell-trim svg { width: 12px; height: 12px; flex: none; stroke: currentColor; fill: none;
  stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
/* The framing badge: the segment badge's twin, in the same corner on a still
   and one row under it on a clip. The star has the other corner. */
.mmc-cell-trim + .mmc-cell-crop { top: 36px; }

/* --- the picker's own frame ----------------------------------------------- */
/* Larger than the other modals: it is for looking at pictures. */
.mmc-modal.mmc-gal { width: min(1560px, 100%); height: min(1040px, 100%); }
.mmc-gal .mmc-modal-head { flex-wrap: wrap; gap: 10px 14px; padding: 14px 20px; }
.mmc-gal .mmc-close { margin-left: 0; flex: none; }
.mmc-gal [hidden] { display: none; }
.mmc-gal-tabs { display: flex; gap: 18px; padding-right: 4px; }
/* Which type of file: one of a set, so one control. */
.mmc-gal-types {
  display: flex; gap: 2px; padding: 3px; border-radius: calc(13px * var(--mmc-round)); background: var(--mmc-surface-2);
}
.mmc-gal-type {
  height: calc(32px * var(--mmc-type)); padding: 0 14px; border: 0; border-radius: calc(10px * var(--mmc-round));
  background: none; color: var(--mmc-dim); font-size: calc(13px * var(--mmc-type)); font-weight: 500;
  font-family: inherit; white-space: nowrap; cursor: pointer;
}
.mmc-gal-type:hover { color: var(--mmc-text); }
.mmc-gal-type[aria-pressed="true"] { background: var(--mmc-edge); color: var(--mmc-strong); }
.mmc-gal .mmc-search { flex: 1 1 180px; min-width: 0; box-sizing: border-box; }
.mmc-gal .mmc-upload { max-width: 26ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-gal-icon { justify-content: center; width: calc(40px * var(--mmc-type)); padding: 0; flex: none; }
.mmc-gal-icon svg { width: 17px; height: 17px; }
.mmc-gal-menu {
  display: flex; align-items: center; gap: 8px; height: calc(40px * var(--mmc-type)); padding: 0 12px; max-width: 30ch;
  border: 1px solid var(--mmc-line-2); border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-surface-2);
  color: var(--mmc-text); font-size: calc(13px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-gal-menu span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-gal-menu svg { flex: none; }
.mmc-gal-menu svg:first-child { color: var(--mmc-accent); }
.mmc-gal-tabs button:focus-visible, .mmc-gal-type:focus-visible, .mmc-gal-icon:focus-visible,
.mmc-gal-menu:focus-visible, .mmc-gal-folder:focus-visible, .mmc-gal-twist:focus-visible,
.mmc-gal-fold:focus-visible, .mmc-gal-new:focus-visible {
  outline: 2px solid var(--mmc-accent); outline-offset: 1px;
}

.mmc-gal-body { position: relative; flex: 1; min-height: 0; display: flex; }
.mmc-gal-main { position: relative; flex: 1; min-width: 0; display: flex; }

/* The folders, beside the pictures or over them. */
.mmc-gal-side {
  flex: none; width: calc(236px * var(--mmc-type)); box-sizing: border-box; display: flex; flex-direction: column;
  padding: 10px 10px 14px 8px; border-right: 1px solid var(--mmc-line); background: var(--mmc-bg);
}
.mmc-gal-side.over {
  position: absolute; z-index: 4; top: 8px; left: 16px; width: calc(290px * var(--mmc-type)); max-height: calc(100% - 24px);
  border: 1px solid var(--mmc-line-2); border-radius: calc(14px * var(--mmc-round)); background: var(--mmc-surface);
  box-shadow: 0 20px 50px var(--mmc-shadow);
}
.mmc-gal-side-head {
  display: flex; align-items: center; gap: 6px; padding: 0 0 8px 12px;
  color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type));
}
.mmc-gal-side-head > span { margin-right: auto; }
.mmc-gal-side-head .mmc-shelf-input { flex: 1; min-width: 0; width: 0; }
.mmc-gal-fold {
  display: grid; place-items: center; width: calc(30px * var(--mmc-type)); height: calc(30px * var(--mmc-type)); padding: 0;
  border: 0; border-radius: calc(8px * var(--mmc-round)); background: none; color: var(--mmc-dim); cursor: pointer;
}
.mmc-gal-fold:hover { color: var(--mmc-text); background: var(--mmc-surface-3); }
.mmc-gal-tree { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.mmc-gal-side .mmc-shelf-drop { align-self: flex-start; margin: 10px 0 0 12px; }
.mmc-gal-row { display: flex; align-items: center; border-radius: calc(9px * var(--mmc-round)); }
.mmc-gal-twist {
  flex: none; display: grid; place-items: center; width: 18px; height: calc(32px * var(--mmc-type)); padding: 0;
  border: 0; border-radius: calc(6px * var(--mmc-round)); background: none; color: var(--mmc-dim);
}
button.mmc-gal-twist { cursor: pointer; }
button.mmc-gal-twist:hover { color: var(--mmc-strong); }
.mmc-gal-twist svg { transform: rotate(-90deg); }
.mmc-gal-twist[aria-expanded="true"] svg { transform: none; }
.mmc-gal-folder {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: calc(32px * var(--mmc-type)); padding: 0 9px 0 6px;
  border: 0; border-radius: calc(9px * var(--mmc-round)); background: none; color: var(--mmc-text);
  font-size: calc(13px * var(--mmc-type)); font-family: inherit; text-align: left; cursor: pointer;
}
.mmc-gal-folder svg { flex: none; color: var(--mmc-dim); }
.mmc-gal-folder:hover { background: var(--mmc-surface-2); }
.mmc-gal-folder[aria-pressed="true"] {
  background: color-mix(in srgb, var(--mmc-accent) 18%, transparent); color: var(--mmc-strong);
}
.mmc-gal-folder[aria-pressed="true"] svg { color: var(--mmc-accent); }
.mmc-gal-folder-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-gal-folder-n { color: var(--mmc-dim); font-size: calc(11px * var(--mmc-type)); font-variant-numeric: tabular-nums; }
/* A heading between two sets of rows, and a row's second button. */
.mmc-gal-head { padding: 16px 12px 6px; color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-gal-act {
  flex: none; display: grid; place-items: center; width: 26px; height: calc(32px * var(--mmc-type)); padding: 0; opacity: 0;
  border: 0; border-radius: calc(8px * var(--mmc-round)); background: none; color: var(--mmc-dim); cursor: pointer;
}
.mmc-gal-row:hover .mmc-gal-act, .mmc-gal-act:focus-visible { opacity: 1; }
.mmc-gal-act:hover { color: var(--mmc-strong); }
/* A row with cargo over it, and every row while something is riding. */
.mmc-gal.dragging .mmc-gal-folder { outline: 1px dashed var(--mmc-line-2); outline-offset: -1px; }
.mmc-gal-row.drop .mmc-gal-folder { outline: 1px solid var(--mmc-accent); background: var(--mmc-surface-3); }

/* The pictures: lines of whole frames, under the day they landed. */
.mmc-grid.mmc-gal-grid {
  position: relative; display: flex; flex-wrap: wrap; align-items: flex-start; align-content: flex-start;
  gap: 10px; padding: 4px 20px 96px;
}
.mmc-gal-grid > .mmc-empty, .mmc-gal-grid > .mmc-grid-note, .mmc-gal-grid > .mmc-grid-sentinel { flex: 1 0 100%; }
.mmc-gal-day {
  flex: 1 0 100%; margin: 0; padding: 14px 0 2px;
  color: var(--mmc-strong); font-size: calc(13px * var(--mmc-type)); font-weight: 600;
}
.mmc-gal-fill { flex: 999 1 0; min-width: 0; height: 0; }
.mmc-gal-play {
  position: absolute; left: 8px; bottom: 8px; display: grid; place-items: center; width: 24px; height: 24px;
  border-radius: 50%; background: var(--mmc-scrim-3); color: var(--mmc-text); pointer-events: none;
}
.mmc-gal-play svg { fill: currentColor; }
.mmc-gal-dot {
  position: absolute; left: 10px; top: 10px; width: 9px; height: 9px; border-radius: 50%;
  background: var(--mmc-accent); box-shadow: 0 0 0 3px var(--mmc-scrim-2);
}
.mmc-gal-wave { width: 100%; height: 46%; color: var(--mmc-accent); }
/* At rest a cell is only the picture; pointed at, it says its name and where it
   lives. A saved reference has no picture worth guessing by, so it always does. */
.mmc-cell:not(.named) .mmc-cell-name, .mmc-cell:not(.named) .mmc-cell-home { opacity: 0; }
.mmc-cell:hover .mmc-cell-name, .mmc-cell:focus-visible .mmc-cell-name, .mmc-cell:focus-within .mmc-cell-name,
.mmc-cell:hover .mmc-cell-home, .mmc-cell:focus-visible .mmc-cell-home, .mmc-cell:focus-within .mmc-cell-home { opacity: 1; }
.mmc-cell:hover .mmc-gal-play, .mmc-cell:focus-visible .mmc-gal-play, .mmc-cell:focus-within .mmc-gal-play,
.mmc-cell:hover .mmc-gal-dot { display: none; }
@media (max-width: 760px) {
  .mmc-gal .mmc-modal-head { padding: 12px; }
  .mmc-gal-grid .mmc-cell { --mmc-row: calc(130px * var(--mmc-type)); }
}

/* --- shelves -------------------------------------------------------------- */
/* A row of chips, one line whatever it holds, scrolled sideways past that. The
   preset library's; the picker's own folders are the tree above. */
.mmc-shelves { display: flex; gap: 10px; align-items: center; padding: 0 24px 12px; min-width: 0; }
.mmc-shelf {
  display: flex; align-items: center; gap: 6px; height: calc(30px * var(--mmc-type)); padding: 0 12px; flex: none;
  max-width: calc(220px * var(--mmc-type));
  border-radius: calc(15px * var(--mmc-round)); background: var(--mmc-surface-2); border: 1px solid var(--mmc-line);
  color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); font-family: inherit; cursor: pointer;
  transition: background .12s ease, color .12s ease, transform .12s ease;
}
.mmc-shelf-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The strip of what is inside. Fixed height, sideways scroll, and a fade on
   whichever end still has chips past it. */
.mmc-shelf-strip {
  display: flex; align-items: center; gap: 8px; flex: 1 1 0; min-width: 0;
  overflow-x: auto; overflow-y: hidden; padding: 3px 0;
  scroll-behavior: smooth; overscroll-behavior-x: contain;
}
.mmc-shelf-strip.more-r { mask-image: linear-gradient(90deg, #000 calc(100% - 40px), transparent); }
.mmc-shelf-strip.more-l { mask-image: linear-gradient(90deg, transparent, #000 40px); }
.mmc-shelf-strip.more-l.more-r {
  mask-image: linear-gradient(90deg, transparent, #000 40px, #000 calc(100% - 40px), transparent);
}
.mmc-shelf:hover { color: var(--mmc-text); background: var(--mmc-surface-3); }
.mmc-shelf[aria-selected="true"],
.mmc-shelf[aria-pressed="true"] { color: var(--mmc-bg); background: var(--mmc-accent); border-color: var(--mmc-accent); }
.mmc-shelf svg { width: 13px; height: 13px; flex: none; }
.mmc-shelf-n { font-size: calc(10px * var(--mmc-type)); opacity: .7; }
.mmc-shelf-new { font-size: calc(15px * var(--mmc-type)); line-height: 1; }
/* Throwing an empty shelf away. Quiet until it is armed — it sits at the end of
   a row you click along, and a red chip beside the "+" would read as the danger
   being the row rather than the second press. */
.mmc-shelf-drop { color: var(--mmc-dim); }
.mmc-shelf-drop:hover { color: var(--mmc-warn); border-color: var(--mmc-warn); }
.mmc-shelf-drop.armed,
.mmc-shelf-drop.armed:hover {
  color: var(--mmc-strong); background: var(--mmc-bad-solid); border-color: transparent;
}
.mmc-shelf-input {
  height: calc(30px * var(--mmc-type)); width: calc(140px * var(--mmc-type)); border-radius: calc(15px * var(--mmc-round)); background: var(--mmc-surface);
  border: 1px solid var(--mmc-accent); color: var(--mmc-text); padding: 0 12px;
  font-size: calc(12px * var(--mmc-type)); font-family: inherit; outline: none;
}

/* The star. Same quiet-until-hover rule as the segment badge — an untouched
   grid stays untouched — but a set star stays lit. Steps left when the
   selection check needs the corner. */
.mmc-cell-star {
  position: absolute; top: 8px; right: 8px; width: 24px; height: 24px;
  display: none; align-items: center; justify-content: center;
  border: 0; border-radius: 50%; background: var(--mmc-scrim-2);
  color: var(--mmc-text); cursor: pointer; padding: 0;
}
.mmc-cell:hover .mmc-cell-star,
.mmc-cell:focus-visible .mmc-cell-star,
.mmc-cell-star.on { display: flex; }
.mmc-cell-star.on { color: var(--mmc-accent); }
.mmc-cell-star.on svg { fill: currentColor; }
.mmc-cell-star svg { width: 13px; height: 13px; }
.mmc-cell[aria-selected="true"] .mmc-cell-star { right: 36px; }
/* Download, the star's neighbour on the star's terms, one place further in. */
.mmc-cell-save {
  position: absolute; top: 8px; right: 36px; width: 24px; height: 24px;
  display: none; align-items: center; justify-content: center;
  border: 0; border-radius: 50%; background: var(--mmc-scrim-2);
  color: var(--mmc-text); cursor: pointer; padding: 0;
}
.mmc-cell:hover .mmc-cell-save,
.mmc-cell:focus-visible .mmc-cell-save { display: flex; }
.mmc-cell-save svg { width: 13px; height: 13px; }
.mmc-cell[aria-selected="true"] .mmc-cell-save { right: 64px; }
/* What made it: a render's third button, on the same terms. */
.mmc-cell-made {
  position: absolute; top: 8px; right: 64px; width: 24px; height: 24px;
  display: none; align-items: center; justify-content: center;
  border: 0; border-radius: 50%; background: var(--mmc-scrim-2);
  color: var(--mmc-text); cursor: pointer; padding: 0;
}
.mmc-cell:hover .mmc-cell-made,
.mmc-cell:focus-visible .mmc-cell-made { display: flex; }
.mmc-cell-made:hover { color: var(--mmc-accent); }
.mmc-cell-made svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.mmc-cell[aria-selected="true"] .mmc-cell-made { right: 92px; }
/* Where a file lives — worth a caption only on the All shelf, where everything
   is mixed together. Sits above the name gradient. */
.mmc-cell-home {
  position: absolute; left: 6px; bottom: 22px; max-width: calc(100% - 12px);
  padding: 2px 8px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-scrim-2);
  color: var(--mmc-text); font-size: calc(10px * var(--mmc-type)); pointer-events: none;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* What made a render: its files, then its numbers. Nothing at rest, because the
   grid is for looking at pictures. Under the pointer it takes the name's place
   in the strip along the bottom, and the name is in the cell's tooltip. */
.mmc-cell-setup {
  position: absolute; left: 0; right: 0; bottom: 0; display: none;
  flex-direction: column; gap: 1px; padding: 14px 8px 6px; border: 0;
  background: linear-gradient(transparent, var(--mmc-scrim-3) 45%);
  color: var(--mmc-text); font-size: calc(10px * var(--mmc-type)); font-family: inherit;
  line-height: 1.3; text-align: left; cursor: pointer;
}
.mmc-cell:hover .mmc-cell-setup, .mmc-cell:focus-visible .mmc-cell-setup,
.mmc-cell:focus-within .mmc-cell-setup { display: flex; }
.mmc-cell.made:hover .mmc-cell-name, .mmc-cell.made:focus-visible .mmc-cell-name,
.mmc-cell.made:focus-within .mmc-cell-name,
.mmc-cell.made:hover .mmc-cell-home, .mmc-cell.made:focus-visible .mmc-cell-home,
.mmc-cell.made:focus-within .mmc-cell-home { display: none; }
.mmc-cell-setup > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-cell-setup:hover { color: var(--mmc-accent); }
/* The one setup the grid is narrowed to. Lit, because it is hiding files. */
.mmc-only-setup {
  display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 32ch;
  height: calc(40px * var(--mmc-type)); padding: 0 14px; border-radius: calc(20px * var(--mmc-round));
  background: var(--mmc-accent); border: 0; color: var(--mmc-bg);
  font-size: calc(13px * var(--mmc-type)); font-family: inherit; cursor: pointer;
}
.mmc-only-setup[hidden] { display: none; }
.mmc-only-setup span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-only-setup svg { flex: none; stroke: currentColor; fill: none; stroke-width: 2; }

/* A render made of several shots: the button that opens them, and the row of
   the grid they open into. */
.mmc-cell-shots {
  position: absolute; right: 6px; bottom: 6px; display: flex; align-items: center; gap: 5px;
  height: calc(28px * var(--mmc-type)); padding: 0 9px; border: 0; border-radius: calc(9px * var(--mmc-round));
  background: var(--mmc-scrim-3); color: var(--mmc-accent); cursor: pointer;
  font-size: calc(11px * var(--mmc-type)); font-family: inherit; font-weight: 600;
}
.mmc-cell-shots[aria-expanded="true"] { background: var(--mmc-accent); color: var(--mmc-bg); }
.mmc-cell-shots[aria-expanded="true"] svg { transform: rotate(180deg); }
.mmc-cell.piece .mmc-cell-name { padding-right: calc(86px * var(--mmc-type)); }
.mmc-cell.piece .mmc-cell-home { bottom: calc(38px * var(--mmc-type)); }
.mmc-cell.piece .mmc-cell-setup { padding-right: calc(92px * var(--mmc-type)); }
/* Over the setup's strip, which is drawn after it. */
.mmc-cell.piece .mmc-cell-shots { z-index: 1; }
.mmc-shots {
  flex: 1 0 100%; box-sizing: border-box; display: flex; flex-wrap: wrap; gap: 10px; padding: 14px;
  border: 1px solid var(--mmc-accent); border-radius: calc(14px * var(--mmc-round)); background: var(--mmc-surface);
}

/* --- organize mode --------------------------------------------------------- */
/* The bar toggle. Outlined next to the solid Upload button — a mode you enter,
   not an action you fire — and lit like a selected shelf while it is on. */
.mmc-organize, .mmc-reveal {
  display: flex; align-items: center; gap: 7px; height: calc(40px * var(--mmc-type)); padding: 0 16px;
  border-radius: calc(20px * var(--mmc-round)); background: none; border: 1px solid var(--mmc-line);
  color: var(--mmc-dim); font-size: calc(14px * var(--mmc-type)); font-family: inherit; cursor: pointer;
  white-space: nowrap;
}
.mmc-organize:hover, .mmc-reveal:hover { color: var(--mmc-text); background: var(--mmc-surface-2); }
.mmc-organize[aria-pressed="true"] {
  color: var(--mmc-bg); background: var(--mmc-accent); border-color: var(--mmc-accent);
}
.mmc-organize svg, .mmc-reveal svg { width: 14px; height: 14px; flex: none; }
/* Open folder wears the same outline: it is the other door out of this window
   onto the same directory, an action rather than a mode, so it never lights. */
/* Delete reads as danger from the start, and arming it turns it solid: the
   second press is the one that removes files. */
.mmc-del {
  background: none; border: 0; color: var(--mmc-warn); font-size: calc(14px * var(--mmc-type));
  font-family: inherit; cursor: pointer; white-space: nowrap;
}
.mmc-del:hover { color: var(--mmc-warn); }
.mmc-del:disabled { color: var(--mmc-off); cursor: not-allowed; }
.mmc-del.armed {
  height: 36px; padding: 0 14px; border-radius: calc(10px * var(--mmc-round));
  background: var(--mmc-bad-solid); color: var(--mmc-strong);
}
.mmc-del.armed:hover { color: var(--mmc-strong); background: var(--mmc-bad-solid-hover); }
/* The Move to… popover, pinned above the footer it opened from. */
.mmc-move-menu {
  position: absolute; right: 44px; bottom: 100px; z-index: 5;
  display: flex; flex-direction: column; gap: 2px;
  min-width: 210px; max-height: 320px; overflow-y: auto; padding: 8px;
  background: var(--mmc-surface); border: 1px solid var(--mmc-line); border-radius: calc(12px * var(--mmc-round));
  box-shadow: 0 12px 32px var(--mmc-shadow-soft);
}
.mmc-move-opt {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-radius: calc(8px * var(--mmc-round)); background: none; border: 0; color: var(--mmc-text);
  font-size: calc(13px * var(--mmc-type)); font-family: inherit; cursor: pointer; text-align: left;
}
.mmc-move-opt:hover { background: var(--mmc-surface-3); }
.mmc-move-opt svg { width: 13px; height: 13px; flex: none; }
.mmc-move-menu .mmc-shelf-input { margin-top: 6px; width: auto; }


/* --- the sheet editor ------------------------------------------------------
   Its own modal over the picker: the composite exactly as the model will see
   it, the panels in layout order, and the button that takes it — see
   picker.openSheet. */
.mmc-plate-edit {
  width: min(760px, 94vw); max-height: 92vh; overflow: auto;
  display: flex; flex-direction: column; gap: 12px;
  padding: 18px 20px 16px; border-radius: calc(12px * var(--mmc-round));
  background: var(--mmc-surface); border: 1px solid var(--mmc-line-3);
  box-shadow: 0 18px 50px rgba(0, 0, 0, .5);
}
.mmc-plate-title {
  font-size: calc(13px * var(--mmc-type)); color: var(--mmc-strong);
}
.mmc-plate-foot {
  display: flex; align-items: center; justify-content: flex-end; gap: 12px;
}
/* The stage: the canvas the shot generates at, on the family's own backdrop
   (set inline, because only the family knows which grey its panels sit on).
   The aspect ratio and the height cap are inline too — they come off the
   piece's canvas. Panels are absolutely placed children in the same fractions
   the bake reads, so what is arranged here is what the model is handed. */
.mmc-plate-stage-wrap { display: flex; justify-content: center; }
.mmc-plate-stage {
  position: relative; width: 100%; overflow: hidden;
  border: 1px solid var(--mmc-line-3); border-radius: calc(8px * var(--mmc-round));
  touch-action: none;
}
.mmc-plate-stage.clicking .mmc-st-panel { cursor: crosshair; }
.mmc-st-panel {
  position: absolute; cursor: grab; user-select: none;
}
.mmc-st-panel:active { cursor: grabbing; }
.mmc-st-panel.picked { outline: 1px solid var(--mmc-blue); outline-offset: -1px; }
.mmc-st-img {
  width: 100%; height: 100%; object-fit: contain; display: block;
  pointer-events: none;
}
.mmc-st-no {
  position: absolute; top: 2px; left: 3px; padding: 0 4px; border-radius: calc(5px * var(--mmc-round));
  background: var(--mmc-scrim-3); color: var(--mmc-strong);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-size: calc(9.5px * var(--mmc-type)); line-height: 1.5;
  pointer-events: none;
}
/* The resize grip, on the panel's bottom-right corner. Visible on the picked
   panel only: nine of them at once is a stage of thumbtacks. */
.mmc-st-grip {
  position: absolute; right: -5px; bottom: -5px; width: 12px; height: 12px;
  border-radius: calc(3px * var(--mmc-round)); cursor: nwse-resize; display: none;
  background: var(--mmc-blue); border: 1px solid var(--mmc-strong);
}
.mmc-st-panel.picked .mmc-st-grip { display: block; }
/* A SAM click: where it landed on the picture, and which way it counts.
   Centred on the spot; blue keeps, red leaves out. */
.mmc-st-dot {
  position: absolute; width: 11px; height: 11px; padding: 0;
  transform: translate(-50%, -50%); border-radius: 50%; cursor: pointer;
  background: var(--mmc-blue); border: 1.5px solid var(--mmc-strong);
}
.mmc-st-dot.out { background: var(--mmc-bad-solid); }
/* The editor's own tools: click-to-pick, forget clicks, auto-arrange. */
.mmc-plate-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mmc-tool.on { border-color: var(--mmc-blue); color: var(--mmc-strong); }
.mmc-plate-say {
  padding: 0 14px; text-align: center; color: var(--mmc-text);
  font-size: calc(11.5px * var(--mmc-type)); line-height: 1.45;
  text-shadow: 0 1px 3px rgba(0, 0, 0, .8);
}
.mmc-plate-say.bad { color: var(--mmc-bad); }
/* Laying out: a rule that sweeps the bottom edge of the frame. A picture being
   composited is not an indeterminate wait for something elsewhere, it is this
   frame filling in — so the sign of it belongs on the frame. */
.mmc-plate-scan {
  position: absolute; left: 0; right: 0; bottom: 0; height: 2px;
  background: linear-gradient(90deg, transparent, var(--mmc-blue), transparent);
  animation: mmc-plate-sweep 1.1s ease-in-out infinite;
}
@keyframes mmc-plate-sweep {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(100%); }
}
@media (prefers-reduced-motion: reduce) {
  .mmc-plate-scan { animation: none; opacity: .6; }
}
/* What the sheet is, in numbers: panels, the grid they landed in, the canvas it
   was built at. Tabular figures so the line does not shuffle sideways as the
   numbers change under it. */
.mmc-plate-caliper {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums; letter-spacing: .04em;
  font-size: calc(10.5px * var(--mmc-type)); color: var(--mmc-dim);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 1em;
}
.mmc-plate-strip {
  display: flex; align-items: center; gap: 8px; overflow-x: auto; padding-bottom: 4px;
}
.mmc-pl-cell {
  position: relative; flex: none; width: 62px; height: 62px; border-radius: calc(8px * var(--mmc-round));
  overflow: hidden; border: 1px solid var(--mmc-line-2); background: var(--mmc-surface-2);
}
.mmc-pl-cell.cut { border-color: var(--mmc-blue); }
.mmc-pl-cell.picked { outline: 1px solid var(--mmc-blue); outline-offset: 1px; }
.mmc-pl-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
/* Which cell of the sheet this is. The number is the citation — panel 3 in the
   caption is this one — so it is set in the same tabular face the caliper is. */
.mmc-pl-no {
  position: absolute; top: 2px; left: 3px; padding: 0 4px; border-radius: calc(5px * var(--mmc-round));
  background: var(--mmc-scrim-3); color: var(--mmc-strong);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-size: calc(9.5px * var(--mmc-type)); line-height: 1.5;
}
.mmc-pl-cut {
  position: absolute; bottom: 3px; left: 3px; width: 20px; height: 20px;
  display: flex; align-items: center; justify-content: center; padding: 0;
  border: 0; border-radius: calc(6px * var(--mmc-round)); cursor: pointer;
  background: var(--mmc-scrim-3); color: var(--mmc-faint);
}
.mmc-pl-cut svg { width: 12px; height: 12px; }
.mmc-pl-cut:hover { color: var(--mmc-text); }
.mmc-pl-cut.on { background: var(--mmc-blue); color: var(--mmc-strong); }
.mmc-pl-x {
  position: absolute; top: 2px; right: 3px; width: 18px; height: 18px;
  display: flex; align-items: center; justify-content: center; padding: 0;
  border: 0; border-radius: calc(5px * var(--mmc-round)); cursor: pointer;
  background: var(--mmc-scrim-3); color: var(--mmc-faint);
  font-size: calc(10px * var(--mmc-type)); font-family: inherit;
}
.mmc-pl-x:hover { color: var(--mmc-strong); background: var(--mmc-bad-solid); }
/* A panel is dragged to rearrange, and the cursor says so. */
.mmc-pl-cell { cursor: grab; }
/* Paired: this grid cell is a panel of the connected sheet, and the number is
   where it sits — the numbering the sheet editor and the caption share. */
.mmc-cell-held {
  position: absolute; left: 50%; top: 8px; transform: translateX(-50%); padding: 2px 8px; pointer-events: none;
  border-radius: calc(5px * var(--mmc-round)); background: var(--mmc-scrim-2); color: #fff;
  font-size: calc(10.5px * var(--mmc-type)); white-space: nowrap;
}
.mmc-cell-sheet {
  position: absolute; top: 8px; left: 8px; padding: 0 5px; border-radius: calc(5px * var(--mmc-round));
  background: var(--mmc-blue); color: var(--mmc-strong);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-size: calc(9.5px * var(--mmc-type)); line-height: 1.6;
  pointer-events: none;
}

/* The paired badge owns the corner where both appear; the picture editor's
   badge moves down. */
.mmc-cell-sheet ~ .mmc-cell-crop { top: 34px; }
/* A cut cell is showing the cutout itself, contain-fitted — cover would crop
   the subject against a field whose whole point is showing all of it. The
   field's grey is set inline; only the family knows which one. */
.mmc-cell.cutout img { object-fit: contain; }

/* Keep | Drop: what the next click means, said out loud. One of the two is
   always on — this is a reading of the pointer, not a pair of actions — so it
   gets the segmented chrome the ghost style does not have. Worn by the
   picture editor (picture.js), which is where the clicks are made. */
.mmc-subject-pol { display: flex; }
.mmc-subject-pol .mmc-tool {
  padding: 3px 14px; border: 1px solid var(--mmc-line-3); border-radius: 0;
  font-size: calc(12.5px * var(--mmc-type));
}
.mmc-subject-pol .mmc-tool:first-child { border-radius: calc(7px * var(--mmc-round)) 0 0 calc(7px * var(--mmc-round)); }
.mmc-subject-pol .mmc-tool:last-child { border-radius: 0 calc(7px * var(--mmc-round)) calc(7px * var(--mmc-round)) 0; margin-left: -1px; }
.mmc-subject-pol .mmc-tool.on {
  background: var(--mmc-blue); border-color: var(--mmc-blue);
  color: var(--mmc-strong);
}

/* What a panel's toolbar is acting on, named in the strip's own numbering. */
.mmc-plate-which {
  min-width: 58px; color: var(--mmc-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  font-size: calc(10.5px * var(--mmc-type));
}
`;
