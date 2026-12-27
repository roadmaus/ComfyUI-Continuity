// The Dataset bench's room.
//
// It borrows the benches' bar and overlay (styles/bench.js) and, for the board's
// tools, the groups that float over the Blockout's stage (styles/blockout.js).
// The bench is a page of writing with pictures beside it, so the captions are
// the largest text in the room and everything around them is quiet. The amber
// marks the file that is selected and the subjects' chips, which are the one
// thing in a caption that is not plain words.

export const css = `
.mmc-ds [hidden] { display: none !important; }
.mmc-ds button:focus-visible, .mmc-ds input:focus-visible, .mmc-ds-pop input:focus-visible, .mmc-ds-pop textarea:focus-visible {
  outline: 2px solid var(--mmc-accent); outline-offset: 1px;
}
.mmc-ds .bad { color: var(--mmc-bad); }

/* --- the bar --------------------------------------------------------------- */
.mmc-ds-crumb {
  border: 0; background: none; cursor: pointer; padding: 4px 6px; margin: 0 -6px; font-family: inherit;
  border-radius: calc(8px * var(--mmc-round)); font-size: calc(13px * var(--mmc-type)); color: var(--mmc-dim);
}
.mmc-ds-crumb:hover { background: var(--mmc-surface); color: var(--mmc-text); }
.mmc-ds-name {
  field-sizing: content; min-width: 8ch; max-width: 34ch; padding: 4px 8px; margin-left: -4px; box-sizing: border-box; font-family: inherit;
  border: 1px solid transparent; border-radius: calc(8px * var(--mmc-round)); background: none;
  font-size: calc(13px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong);
}
.mmc-ds-name:hover { background: var(--mmc-surface); }
.mmc-ds-name:focus { background: var(--mmc-surface); border-color: var(--mmc-line-2); }
.mmc-ds-tool, .mmc-ds-edit {
  display: flex; padding: 6px; border: 0; background: none; cursor: pointer;
  border-radius: calc(8px * var(--mmc-round)); color: var(--mmc-dim);
}
.mmc-ds-tool:hover:not(:disabled), .mmc-ds-edit:hover { background: var(--mmc-surface); color: var(--mmc-text); }
.mmc-ds-tool:disabled { opacity: .35; cursor: default; }
.mmc-ds svg, .mmc-ds-pop svg { flex: none; }
.mmc-ds-tool svg, .mmc-ds-edit svg, .mmc-ds-small svg, .mmc-ds-noface svg, .mmc-ds-chip svg {
  stroke: currentColor; fill: none; stroke-width: 1.6;
}
.mmc-ds-models { display: flex; gap: 2px; padding: 3px; border-radius: calc(11px * var(--mmc-round)); background: var(--mmc-surface); }
.mmc-ds-model {
  padding: 5px 12px; border: 0; background: none; cursor: pointer; white-space: nowrap; font-family: inherit;
  border-radius: calc(8px * var(--mmc-round)); font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim);
}
.mmc-ds-model:hover { color: var(--mmc-text); }
.mmc-ds-model[aria-pressed="true"] { background: var(--mmc-surface-3); color: var(--mmc-strong); font-weight: 600; }
.mmc-ds-done {
  white-space: nowrap; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); font-variant-numeric: tabular-nums;
}
.mmc-ds-small {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px; cursor: pointer; white-space: nowrap;
  border: 1px solid var(--mmc-line-2); border-radius: calc(9px * var(--mmc-round)); background: none;
  font-family: inherit; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-text);
}
.mmc-ds-small:hover:not(:disabled) { background: var(--mmc-surface); }
.mmc-ds-small:disabled { opacity: .5; cursor: default; }

.mmc-ds-say {
  flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 9px 18px;
  border-bottom: 1px solid var(--mmc-line); font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim);
}
.mmc-ds-say:empty { display: none; }

/* --- the open set ------------------------------------------------------------ */
.mmc-ds-room { flex: 1; min-height: 0; display: flex; }
.mmc-ds-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mmc-ds-filters { flex: none; display: flex; flex-wrap: wrap; gap: 6px; padding: 14px 24px 10px; }
.mmc-ds-filter {
  display: flex; gap: 7px; padding: 5px 11px; cursor: pointer; border: 1px solid var(--mmc-line);
  border-radius: calc(14px * var(--mmc-round)); background: none; font-family: inherit;
  font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim);
}
.mmc-ds-filter b { font-weight: 500; color: var(--mmc-off); font-variant-numeric: tabular-nums; }
.mmc-ds-filter:hover { border-color: var(--mmc-line-2); color: var(--mmc-text); }
.mmc-ds-filter[aria-pressed="true"] { background: var(--mmc-wash-2); border-color: var(--mmc-line-3); color: var(--mmc-strong); }
.mmc-ds-list { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0 12px 40px; position: relative; }
.mmc-ds-row {
  display: flex; gap: 18px; padding: 16px 12px; border-left: 2px solid transparent; outline: none;
  border-bottom: 1px solid var(--mmc-line); content-visibility: auto; contain-intrinsic-size: auto 150px;
}
.mmc-ds-row.on { border-left-color: var(--mmc-accent); background: var(--mmc-wash); }
.mmc-ds-thumb {
  position: relative; flex: none; width: calc(150px * var(--mmc-type)); height: calc(112px * var(--mmc-type));
  overflow: hidden; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-media-bg);
}
.mmc-ds-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
/* What a mask leaves out is dimmed: the shade has the framed picture's own shape,
   so it lands on it however the picture is fitted. */
.mmc-ds-thumb .mmc-ds-shade, .mmc-ds-big .mmc-ds-shade { position: absolute; inset: 0; pointer-events: none; }
.mmc-ds-hasmask {
  position: absolute; right: 6px; bottom: 6px; padding: 1px 7px; border-radius: calc(8px * var(--mmc-round));
  background: var(--mmc-scrim-2); color: #fff; font-size: calc(10.5px * var(--mmc-type));
}
.mmc-ds-noface { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--mmc-off); }
.mmc-ds-play {
  position: absolute; left: 7px; bottom: 7px; display: flex; padding: 4px; border-radius: 50%;
  background: var(--mmc-scrim-2); color: #fff;
}
.mmc-ds-play svg { fill: currentColor; stroke: none; }
.mmc-ds-words { flex: 1; min-width: 0; max-width: 78ch; display: flex; flex-direction: column; gap: 6px; }
.mmc-ds-meta { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-off); }
.mmc-ds-file { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; color: var(--mmc-dim); }
.mmc-ds-text {
  flex: 1; min-height: 1.6em; padding: 6px 8px; margin: 0 -8px; outline: none; white-space: pre-wrap; overflow-wrap: anywhere;
  border: 1px solid transparent; border-radius: calc(8px * var(--mmc-round));
  font-size: calc(15px * var(--mmc-type)); line-height: 1.6; color: var(--mmc-text); cursor: text;
}
.mmc-ds-text:hover { border-color: var(--mmc-line); }
.mmc-ds-text:focus { border-color: var(--mmc-line-3); background: var(--mmc-surface); color: var(--mmc-strong); }
.mmc-ds-text.empty::before { content: attr(data-hint); color: var(--mmc-off); float: left; height: 0; pointer-events: none; }
.mmc-ds-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 0 7px; border: 0; font-family: inherit;
  border-radius: calc(6px * var(--mmc-round)); background: var(--mmc-tint); color: var(--mmc-accent);
  font-size: .93em; line-height: 1.5; user-select: all;
}
.mmc-ds-none, .mmc-ds-out, .mmc-ds-help { margin: 0; font-size: calc(12.5px * var(--mmc-type)); line-height: 1.55; color: var(--mmc-dim); }
.mmc-ds-list .mmc-ds-none { padding: 24px 12px; }
.mmc-ds-bad { margin: 0; font-size: calc(12.5px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-bad); }

/* What Stagehand changed in a caption, until it is kept or put back. */
.mmc-ds-change { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.mmc-ds-change p {
  flex: 1 1 100%; margin: 0; padding-left: 10px; border-left: 2px solid var(--mmc-line-2); overflow-wrap: anywhere;
  font-size: calc(13px * var(--mmc-type)); line-height: 1.55; color: var(--mmc-dim);
}
.mmc-ds-change del { color: var(--mmc-bad); text-decoration: line-through; }
.mmc-ds-change ins { color: var(--mmc-strong); background: var(--mmc-wash-2); text-decoration: none; border-radius: calc(3px * var(--mmc-round)); }
.mmc-ds-all { margin-left: 2px; border-radius: calc(14px * var(--mmc-round)); }
.mmc-ds-hand { position: relative; }
.mmc-ds-hand[aria-pressed="true"] { background: var(--mmc-wash-2); border-color: var(--mmc-line-3); }

/* What there is to say about a file: amber, one line, under its caption. */
.mmc-ds-flag { margin: 0; font-size: calc(12px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-accent); overflow-wrap: anywhere; }
.mmc-ds-flag:empty { display: none; }
.mmc-ds-flag.busy, .mmc-ds-busy { color: var(--mmc-dim); animation: mmc-ds-breathe 1.8s ease-in-out infinite; }
@keyframes mmc-ds-breathe { 50% { opacity: .55; } }
@media (prefers-reduced-motion: reduce) { .mmc-ds-flag.busy, .mmc-ds-busy { animation: none; } }

/* Reading for one thing: it stands out, and where it is missing a caption is all dim. */
.mmc-ds-top { flex: none; display: flex; align-items: flex-start; }
.mmc-ds-top .mmc-ds-filters { flex: 1; min-width: 0; }
.mmc-ds-top > select {
  margin: 14px 12px 0 0; padding: 5px 9px; border: 1px solid var(--mmc-line); border-radius: calc(14px * var(--mmc-round));
  background: var(--mmc-surface); color: var(--mmc-dim); font: inherit; font-size: calc(12px * var(--mmc-type));
}
.reading .mmc-ds-text, .reading .mmc-ds-text:focus, .reading .mmc-ds-said { color: var(--mmc-off); }
.reading .mmc-ds-chip:not(.lit) { opacity: .45; }
::highlight(mmc-ds-part) { color: var(--mmc-strong); background-color: var(--mmc-wash-2); }
.mmc-ds-noted { display: inline-flex; align-items: center; gap: 6px; padding-left: 8px; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-accent); }

/* --- the grid ------------------------------------------------------------------ */
.mmc-ds-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(190px * var(--mmc-type)), 1fr)); align-content: start; gap: 10px; padding: 4px 24px 40px;
}
.mmc-ds-cell {
  display: flex; flex-direction: column; gap: 7px; padding: 7px; min-width: 0; cursor: pointer; outline: none;
  border: 1px solid transparent; border-radius: calc(10px * var(--mmc-round)); content-visibility: auto; contain-intrinsic-size: auto 240px;
}
.mmc-ds-cell:hover { background: var(--mmc-wash); }
.mmc-ds-cell.on { border-color: var(--mmc-accent); background: var(--mmc-wash); }
.mmc-ds-cell .mmc-ds-thumb { width: 100%; height: calc(135px * var(--mmc-type)); }
.mmc-ds-said {
  margin: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; overflow-wrap: anywhere;
  font-size: calc(12.5px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-text);
}
.mmc-ds-cell.news .mmc-ds-said { padding-left: 8px; border-left: 2px solid var(--mmc-accent); }
.mmc-ds-cell .mmc-ds-flag { font-size: calc(11.5px * var(--mmc-type)); }

/* --- masking a picture ------------------------------------------------------------ */
.mmc-ds-shader { align-items: center; margin: 14px 10px 0 0; }
.mmc-ds-shader svg { width: 13px; height: 13px; }
.mmc-ds-desk { flex: 1; min-width: 0; min-height: 0; display: flex; }
.mmc-ds-stage {
  position: relative; flex: 1; min-height: 0; margin: 14px 14px 0; overflow: hidden; touch-action: none; cursor: crosshair;
  border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-media-bg);
}
.mmc-ds-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.mmc-ds-ring {
  position: absolute; box-sizing: border-box; border: 1.5px solid #fff; border-radius: 50%; pointer-events: none; mix-blend-mode: difference;
}
.mmc-ds-film { flex: none; display: flex; gap: 6px; padding: 10px 14px 14px; overflow-x: auto; overscroll-behavior: contain; }
.mmc-ds-shot {
  position: relative; flex: none; width: calc(76px * var(--mmc-type)); height: calc(56px * var(--mmc-type)); padding: 0; overflow: hidden; cursor: pointer;
  border: 2px solid transparent; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-media-bg);
}
.mmc-ds-shot img { width: 100%; height: 100%; object-fit: contain; display: block; }
.mmc-ds-shot[aria-selected="true"] { border-color: var(--mmc-accent); }
.mmc-ds-shot.masked::after {
  content: ""; position: absolute; top: 5px; right: 5px; width: 8px; height: 8px; border-radius: 50%; background: var(--mmc-accent); box-shadow: 0 0 0 1.5px rgba(0, 0, 0, .5);
}
.mmc-ds-desk .mmc-ds-models { align-self: flex-start; flex-wrap: wrap; }
.mmc-ds-desk .mmc-ds-model { display: flex; align-items: center; gap: 6px; }
.mmc-ds-desk .mmc-ds-model svg { width: 13px; height: 13px; }

/* --- the board ------------------------------------------------------------------- */
.mmc-ds-looks { margin: 11px 24px 0 0; }
.mmc-ds-looks .mmc-ds-model { padding: 4px 11px; font-size: calc(12px * var(--mmc-type)); }
.mmc-ds-boardroom { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; padding: 4px 24px 14px; }
/* Inset and round like the Blockout's stage, on the ground and the dots of the
   Simple view's desk (styles/fullscreen.js). The board spaces and moves the dots. */
.mmc-ds-board {
  flex: 1; min-height: 0; position: relative; overflow: hidden; outline: none; touch-action: none; user-select: none;
  border-radius: calc(14px * var(--mmc-round)); background-color: color-mix(in oklab, var(--mmc-bg) 88%, black); --mmc-ds-unit: 1;
  background-image: radial-gradient(circle, var(--mmc-line-2) 1px, transparent 1.4px);
}
.mmc-ds-hint { flex: none; margin: 0; text-align: right; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-faint); }
.mmc-ds-board[data-tool="note"], .mmc-ds-board[data-tool="area"], .mmc-ds-board[data-tool] .mmc-ds-tile { cursor: default; }
.mmc-ds-board[data-tool="note"] *, .mmc-ds-board[data-tool="area"] .mmc-ds-tile { cursor: crosshair; }
.mmc-ds-board.hand, .mmc-ds-board.hand *, .mmc-ds-board[data-tool="hand"], .mmc-ds-board[data-tool="hand"] :not(button, button *) { cursor: grab; }
.mmc-ds-board.held, .mmc-ds-board.held *, .mmc-ds-board[data-tool="hand"].held :not(button, button *) { cursor: grabbing; }
.mmc-ds-layer { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
.mmc-ds-frame {
  position: absolute; box-sizing: border-box; background: var(--mmc-wash); border: calc(1px * var(--mmc-ds-unit)) solid var(--mmc-line-2);
  border-radius: min(calc(12px * var(--mmc-round) * var(--mmc-ds-unit)), 48px);
}
.mmc-ds-frame.into { border-color: var(--mmc-accent); background: var(--mmc-tint); }
.mmc-ds-frame > header {
  position: absolute; left: 0; top: 0; display: flex; align-items: center; gap: 9px; padding: 8px 14px; cursor: move; white-space: nowrap;
  transform: scale(var(--mmc-ds-unit)); transform-origin: 0 100%; translate: 0 -100%;
  font-size: calc(13px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong);
}
.mmc-ds-frame small { font-weight: 400; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-size {
  position: absolute; right: 0; bottom: 0; width: 14px; height: 14px; transform: scale(var(--mmc-ds-unit)); transform-origin: 100% 100%;
  cursor: nwse-resize; border-right: 2px solid var(--mmc-line-3); border-bottom: 2px solid var(--mmc-line-3); border-radius: 0 0 calc(12px * var(--mmc-round)) 0;
}
.mmc-ds-tile { position: absolute; }
.mmc-ds-tile .mmc-ds-size { display: none; border-color: var(--mmc-accent); }
.mmc-ds-tile.on .mmc-ds-size, .mmc-ds-tile:hover .mmc-ds-size { display: block; }
.mmc-ds-board.far .mmc-ds-tile .mmc-ds-size, .mmc-ds-board.far .mmc-ds-loose { display: none; }
.mmc-ds-tile.dim { opacity: .22; }
.mmc-ds-tile.moving { z-index: 2; opacity: .85; }
.mmc-ds-pic { position: absolute; inset: 0; overflow: hidden; border-radius: min(calc(8px * var(--mmc-round) * var(--mmc-ds-unit)), 24px); background: var(--mmc-media-bg); }
.mmc-ds-pic img, .mmc-ds-pic video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; }
.mmc-ds-pic video { opacity: 0; }
.mmc-ds-pic video.on { opacity: 1; }
.mmc-ds-tile.on .mmc-ds-pic { outline: calc(2px * var(--mmc-ds-unit)) solid var(--mmc-accent); outline-offset: calc(2px * var(--mmc-ds-unit)); }
.mmc-ds-tile.busy .mmc-ds-pic { animation: mmc-ds-breathe 1.8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .mmc-ds-tile.busy .mmc-ds-pic { animation: none; } }
.mmc-ds-mark {
  position: absolute; right: 7px; top: 7px; width: 10px; height: 10px; border-radius: 50%; background: var(--mmc-accent);
  transform: scale(var(--mmc-ds-unit)); transform-origin: 100% 0; box-shadow: 0 0 0 2px var(--mmc-scrim-2);
}
.mmc-ds-mark.news { background: var(--mmc-strong); }
.mmc-ds-loose {
  position: absolute; left: 6px; top: 6px; padding: 2px 7px; border-radius: calc(6px * var(--mmc-round)); background: var(--mmc-scrim-3); color: var(--mmc-text);
  font-size: calc(11px * var(--mmc-type)); scale: clamp(1, calc(var(--mmc-ds-unit) * .9), 3); transform-origin: 0 0;
}
.mmc-ds-under {
  position: absolute; left: 0; right: 0; top: 100%; margin: 0; padding: 5px 2px; box-sizing: border-box; overflow: hidden; overflow-wrap: anywhere;
  font-size: calc(11.5px * var(--mmc-type)); line-height: 1.4; color: var(--mmc-text); pointer-events: none;
}
.mmc-ds-under.empty { color: var(--mmc-off); }
.mmc-ds-tile.tight .mmc-ds-under { top: auto; bottom: 0; padding: 5px 8px; background: var(--mmc-scrim-3); color: var(--mmc-text); border-radius: 0 0 6px 6px; }
.mmc-ds-area {
  position: absolute; box-sizing: border-box; pointer-events: none; border: calc(2px * var(--mmc-ds-unit)) solid var(--mmc-accent); border-radius: 4px;
}
.mmc-ds-area.done { border-color: var(--mmc-off); }
.mmc-ds-lines { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; }
.mmc-ds-lines line { stroke: var(--mmc-accent); stroke-width: calc(1.5px * var(--mmc-ds-unit)); }
.mmc-ds-lines line.done { stroke: var(--mmc-off); }
.mmc-ds-note {
  position: absolute; width: 230px; box-sizing: border-box; padding: 0 10px 10px; cursor: move; border-radius: calc(10px * var(--mmc-round)); scale: var(--mmc-ds-card, 1); transform-origin: 0 0;
  background: var(--mmc-surface-3); border: 1px solid var(--mmc-accent); border-top-width: 4px; box-shadow: 0 4px 14px var(--mmc-scrim);
}
.mmc-ds-note.done { border-color: var(--mmc-off); }
.mmc-ds-note > header { display: flex; justify-content: flex-end; height: 20px; margin-right: -6px; }
.mmc-ds-note > header button { padding: 4px; }
.mmc-ds-note textarea {
  display: block; width: 100%; box-sizing: border-box; padding: 0; border: 0; outline: none; background: none; resize: none; field-sizing: content; min-height: 1.5em;
  font: inherit; font-size: calc(13px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-strong); user-select: text;
}
.mmc-ds-note.done textarea { color: var(--mmc-dim); }
.mmc-ds-note p { margin: 8px 0 0; padding-top: 8px; border-top: 1px solid var(--mmc-line-2); font-size: calc(12.5px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-text); }
.mmc-ds-marquee { position: absolute; border: 1px solid var(--mmc-accent); background: var(--mmc-tint); pointer-events: none; }
.mmc-ds-tools .mmc-bo-switch { align-items: center; cursor: default; }
.mmc-ds-tools .mmc-bo-seg { display: inline-flex; align-items: center; }
.mmc-ds-tools .mmc-bo-seg svg { stroke: currentColor; fill: none; stroke-width: 1.6; }
/* On the groups' own dark, which does not follow the palette. */
.mmc-ds-percent { min-width: 4.5ch; text-align: center; font-size: calc(11.5px * var(--mmc-type)); color: #f0ede7; font-variant-numeric: tabular-nums; }

/* --- the selected file --------------------------------------------------------- */
.mmc-ds-panel {
  flex: none; width: min(calc(350px * var(--mmc-type)), 38vw); box-sizing: border-box; padding: 18px;
  display: flex; flex-direction: column; gap: 16px; overflow: auto; overscroll-behavior: contain;
  border-left: 1px solid var(--mmc-line);
}
.mmc-ds-panel > * { flex: none; }
.mmc-ds-big {
  position: relative; display: flex; align-items: center; justify-content: center; width: 100%; height: calc(230px * var(--mmc-type)); padding: 0;
  overflow: hidden; border: 1px solid var(--mmc-line); border-radius: calc(12px * var(--mmc-round));
  background: var(--mmc-media-bg); cursor: zoom-in;
}
.mmc-ds-big:disabled { cursor: default; }
.mmc-ds-big img { width: 100%; height: 100%; object-fit: contain; display: block; }
.mmc-ds-audio { width: 100%; }
.mmc-ds-fileline { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: calc(12.5px * var(--mmc-type)); }
.mmc-ds-part { display: flex; flex-direction: column; gap: 8px; }
.mmc-ds-part h3 { margin: 0; font-size: calc(12px * var(--mmc-type)); font-weight: 600; color: var(--mmc-dim); }
.mmc-ds-part h4 { margin: 4px 0 -2px; font-size: calc(11.5px * var(--mmc-type)); font-weight: 500; color: var(--mmc-dim); }
.mmc-ds-part > .mmc-ds-small { align-self: flex-start; }
.mmc-ds-heard { display: flex; flex-direction: column; gap: 5px; }
.mmc-ds-heard input, .mmc-ds-heard select {
  min-width: 0; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--mmc-line-2); border-radius: calc(7px * var(--mmc-round));
  background: var(--mmc-wash); color: var(--mmc-strong); font: inherit; font-size: calc(12.5px * var(--mmc-type));
}
.mmc-ds-heard.unsure > input { border-color: var(--mmc-accent); }
.mmc-ds-heardmore { display: flex; align-items: center; gap: 5px; }
.mmc-ds-heardmore select { flex: 1; }
.mmc-ds-heardmore .mmc-ds-edit { margin-left: auto; }
.mmc-ds-heard .mmc-ds-when { width: calc(58px * var(--mmc-type)); padding: 4px 6px; font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); font-variant-numeric: tabular-nums; }
.mmc-ds-ask { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-ask.unsure { color: var(--mmc-accent); }
.mmc-ds-help summary { cursor: pointer; }
.mmc-ds-help p { margin: 6px 0; }
.mmc-ds-need { display: flex; justify-content: space-between; gap: 10px; margin-top: 4px; overflow-wrap: anywhere; }
.mmc-ds-need span { min-width: 0; }
.mmc-ds-need a { flex: none; color: var(--mmc-accent); }
.mmc-ds-found { display: flex; flex-direction: column; gap: 6px; }
.mmc-ds-doing { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-ds-panel .mmc-ds-text { margin: 0; border-color: var(--mmc-line-2); min-height: 6em; font-size: calc(13.5px * var(--mmc-type)); }
.mmc-ds-person { display: flex; align-items: center; gap: 8px; }
.mmc-ds-person .mmc-ds-tick { flex: 1; min-width: 0; }
.mmc-ds-word { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-tick { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: calc(13px * var(--mmc-type)); }
.mmc-ds-tick input { accent-color: var(--mmc-accent); margin: 0; }
.mmc-ds-names { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-ds-names .mmc-ds-chip { cursor: pointer; padding: 3px 9px; font-size: calc(12px * var(--mmc-type)); }
.mmc-ds-reads {
  margin: 0; padding: 10px 12px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface); overflow-wrap: anywhere;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: calc(11.5px * var(--mmc-type)); line-height: 1.6;
}
.mmc-ds-reads.empty { font-family: inherit; color: var(--mmc-dim); }
.mmc-ds-count { margin: 0; font-size: calc(14px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong); }
.mmc-ds-remove, .mmc-ds-outs { align-self: flex-start; color: var(--mmc-dim); }

.mmc-ds-pop { width: min(300px, 92vw); box-sizing: border-box; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.mmc-ds-field { display: flex; flex-direction: column; gap: 4px; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-field input, .mmc-ds-field textarea {
  padding: 7px 9px; border: 1px solid var(--mmc-line-2); border-radius: calc(7px * var(--mmc-round));
  background: var(--mmc-wash); color: var(--mmc-strong); font: inherit; font-size: calc(13px * var(--mmc-type));
}
.mmc-ds-field textarea { resize: none; field-sizing: content; min-height: 4.2em; max-height: 14em; line-height: 1.45; }
.mmc-ds-stills { width: min(420px, 92vw); }
.mmc-ds-choices { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.mmc-ds-choice {
  padding: 0; border: 2px solid transparent; border-radius: calc(8px * var(--mmc-round)); background: none; cursor: pointer; overflow: hidden;
}
.mmc-ds-choice:hover { border-color: var(--mmc-line-3); }
.mmc-ds-choice[aria-pressed="true"] { border-color: var(--mmc-accent); }
.mmc-ds-moment { aspect-ratio: 16 / 9; background: var(--mmc-media-bg); display: flex; align-items: center; justify-content: center; }
.mmc-ds-moment img { width: 100%; height: 100%; object-fit: contain; display: block; }
.mmc-ds-scrub { display: flex; align-items: center; gap: 10px; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); font-variant-numeric: tabular-nums; }
.mmc-ds-scrub input { flex: 1; min-width: 0; accent-color: var(--mmc-accent); }

/* --- the set -------------------------------------------------------------------- */
.mmc-ds-setup { gap: 22px; }
.mmc-ds-setup textarea, .mmc-ds-setup select {
  padding: 7px 9px; border: 1px solid var(--mmc-line-2); border-radius: calc(7px * var(--mmc-round)); box-sizing: border-box; width: 100%;
  background: var(--mmc-surface); color: var(--mmc-strong); font: inherit; font-size: calc(13px * var(--mmc-type));
}
.mmc-ds-setup textarea { resize: none; field-sizing: content; min-height: 2.4em; line-height: 1.45; }
.mmc-ds-setup textarea:focus-visible, .mmc-ds-setup select:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-ds-rule { display: grid; grid-template-columns: calc(68px * var(--mmc-type)) 1fr; gap: 8px; align-items: start; font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-asks { width: 100%; resize: vertical; }
.mmc-ds-rule > span { padding-top: 8px; }
.mmc-ds-subject { display: flex; align-items: center; gap: 10px; }
.mmc-ds-subject > div { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--mmc-type)); }
.mmc-ds-face {
  flex: none; width: 38px; height: 38px; padding: 0; overflow: hidden; cursor: pointer; border: 1px solid var(--mmc-line-2);
  border-radius: 50%; background: var(--mmc-media-bg); color: var(--mmc-off);
}
.mmc-ds-face:hover:not(:disabled) { border-color: var(--mmc-accent); }
.mmc-ds-face:disabled { cursor: default; }
.mmc-ds-face img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mmc-ds-check { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; font-size: calc(12.5px * var(--mmc-type)); line-height: 1.5; color: var(--mmc-text); }
.mmc-ds-check.stop { color: var(--mmc-bad); }
.mmc-ds-check button { padding: 0; border: 0; background: none; cursor: pointer; font: inherit; color: var(--mmc-dim); text-decoration: underline; }
.mmc-ds-folder { display: flex; justify-content: space-between; gap: 10px; font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-bar { width: 100%; height: 6px; accent-color: var(--mmc-accent); }
.mmc-ds-part > .mmc-add { align-self: flex-start; }
.mmc-ds-jobs { display: flex; gap: 8px; }
.mmc-ds-jobs:empty { display: none; }
.mmc-ds .mmc-ds-go { white-space: nowrap; height: calc(32px * var(--mmc-type)); padding: 0 13px; font-size: calc(13px * var(--mmc-type)); }
/* The room's main button is the amber one, as on the timeline. */
.mmc-ds .mmc-add, .mmc-ds-pop .mmc-add { background: var(--mmc-accent); color: var(--mmc-on-accent); font-weight: 650; }
.mmc-ds-small[aria-pressed="true"] { background: var(--mmc-surface-3); color: var(--mmc-strong); }
.mmc-ds-popfoot { display: flex; justify-content: flex-end; }

/* --- nothing in it yet, and the page of sets -------------------------------------- */
.mmc-ds-start { margin: auto; padding: 24px; display: flex; flex-direction: column; align-items: center; gap: 16px; text-align: center; }
.mmc-ds-start p { margin: 0; max-width: 46ch; line-height: 1.6; }
.mmc-ds-sets { flex: 1; min-width: 0; overflow: auto; padding: 32px; display: flex; gap: 44px; align-items: flex-start; box-sizing: border-box; }
.mmc-ds-sets h2 { margin: 0; font-size: calc(15px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong); }
.mmc-ds-new { flex: none; width: min(calc(290px * var(--mmc-type)), 100%); display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
.mmc-ds-teaches { display: flex; flex-direction: column; gap: 10px; }
.mmc-ds-for h3 { margin: 0; font-size: calc(12px * var(--mmc-type)); font-weight: 500; color: var(--mmc-dim); }
.mmc-ds-teach { display: flex; align-items: flex-start; gap: 9px; cursor: pointer; font-size: calc(13px * var(--mmc-type)); }
.mmc-ds-teach input { accent-color: var(--mmc-accent); margin: 2px 0 0; }
.mmc-ds-teach span { display: flex; flex-direction: column; gap: 2px; }
.mmc-ds-teach b { font-weight: 500; }
.mmc-ds-teach small { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-shelf { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.mmc-ds-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(200px * var(--mmc-type)), 1fr)); gap: 18px; }
.mmc-ds-card { position: relative; min-width: 0; }
.mmc-ds-cardopen {
  width: 100%; padding: 0; border: 0; background: none; cursor: pointer; text-align: left; font-family: inherit;
  display: flex; flex-direction: column; gap: 5px; color: var(--mmc-text); font-size: calc(13.5px * var(--mmc-type));
}
.mmc-ds-cardopen:disabled { cursor: default; }
.mmc-ds-cardopen b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.mmc-ds-cardopen small { font-size: calc(12px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-dim); overflow-wrap: anywhere; }
.mmc-ds-cover {
  width: 100%; aspect-ratio: 4 / 3; overflow: hidden; margin-bottom: 4px; border: 1px solid var(--mmc-line);
  box-sizing: border-box; border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-media-bg);
}
.mmc-ds-cardopen:hover:not(:disabled) .mmc-ds-cover { border-color: var(--mmc-line-3); }
.mmc-ds-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.mmc-ds-carddrop { position: absolute; top: 9px; right: 9px; background: var(--mmc-float); opacity: 0; }
.mmc-ds-card:hover .mmc-ds-carddrop, .mmc-ds-carddrop:focus-visible, .mmc-ds-carddrop[data-sure] { opacity: 1; }

/* --- files that are left out ------------------------------------------------------ */
.mmc-ds-isout {
  position: absolute; left: 6px; top: 6px; padding: 1px 7px; border-radius: calc(8px * var(--mmc-round));
  background: var(--mmc-scrim-2); color: #fff; font-size: calc(10.5px * var(--mmc-type));
}
.mmc-ds-row.out .mmc-ds-thumb img, .mmc-ds-cell.out .mmc-ds-thumb img, .mmc-ds-tile.out img { opacity: .3; filter: grayscale(1); }

/* --- splitting a sheet, cutting a clip, masking by words -------------------------- */
.mmc-ds-worder, .mmc-ds-sifter { align-self: flex-start; margin: 14px 10px 0 0; }
.mmc-ds-byword { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-ds-byword input {
  flex: 1 1 100%; min-width: 0; box-sizing: border-box; padding: 6px 9px; border: 1px solid var(--mmc-line); border-radius: calc(8px * var(--mmc-round));
  background: var(--mmc-surface); color: var(--mmc-text); font: inherit; font-size: calc(12.5px * var(--mmc-type));
}
.mmc-ds-split {
  width: min(1000px, 100%); max-height: 100%; box-sizing: border-box; padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; overflow: auto;
  border: 1px solid var(--mmc-line-2); border-radius: calc(14px * var(--mmc-round)); background: var(--mmc-surface); color: var(--mmc-text);
}
.mmc-ds-splithead, .mmc-ds-splitfoot { display: flex; align-items: center; gap: 12px; }
.mmc-ds-splithead .mmc-close { margin-left: auto; }
.mmc-ds-splitfoot .mmc-ds-tick { margin-right: auto; }
.mmc-ds-splitfoot .mmc-add { background: var(--mmc-accent); color: var(--mmc-on-accent); font-weight: 650; }
.mmc-ds-gridof { display: inline-flex; align-items: center; gap: 6px; }
.mmc-ds-gridof input {
  width: 52px; padding: 5px 7px; border: 1px solid var(--mmc-line); border-radius: calc(8px * var(--mmc-round));
  background: var(--mmc-surface-3); color: var(--mmc-text); font: inherit; font-size: calc(12.5px * var(--mmc-type));
}
.mmc-ds-sheet { flex: 0 1 auto; display: flex; justify-content: center; padding: 6px; border-radius: calc(10px * var(--mmc-round)); background: var(--mmc-media-bg); }
.mmc-ds-sheetin { position: relative; line-height: 0; }
.mmc-ds-sheetin canvas { max-width: 100%; max-height: 58vh; }
.mmc-ds-panes { position: absolute; inset: 0; }
.mmc-ds-pane {
  position: absolute; box-sizing: border-box; padding: 0; border: 2px solid var(--mmc-accent); background: none; cursor: pointer; font: inherit; line-height: 1;
}
.mmc-ds-pane:focus-visible { outline: 2px solid var(--mmc-strong); outline-offset: -4px; }
.mmc-ds-pane.off { border-color: var(--mmc-line-3); background: rgba(0, 0, 0, .68); }
.mmc-ds-pane b { position: absolute; left: 6px; top: 6px; padding: 3px 7px; border-radius: 9px; background: var(--mmc-accent); color: var(--mmc-on-accent); font-size: calc(11px * var(--mmc-type)); }
.mmc-ds-pane.off b { background: var(--mmc-scrim-2); color: #fff; }
.mmc-ds-side { position: absolute; touch-action: none; }
.mmc-ds-side.left, .mmc-ds-side.right { top: 0; bottom: 0; width: 10px; cursor: ew-resize; }
.mmc-ds-side.top, .mmc-ds-side.bottom { left: 0; right: 0; height: 10px; cursor: ns-resize; }
.mmc-ds-side.left { left: -5px; } .mmc-ds-side.right { right: -5px; }
.mmc-ds-side.top { top: -5px; } .mmc-ds-side.bottom { bottom: -5px; }
.mmc-ds-cutstage { display: flex; justify-content: center; border-radius: calc(10px * var(--mmc-round)); background: var(--mmc-media-bg); }
.mmc-ds-cutstage canvas { max-width: 100%; max-height: 44vh; min-height: 120px; }
.mmc-ds-cutline { display: flex; align-items: center; gap: 10px; }
.mmc-ds-cutbar { position: relative; flex: 1; height: 38px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-surface-3); cursor: pointer; touch-action: none; }
.mmc-ds-cutbar span { position: absolute; top: 0; bottom: 0; overflow: hidden; pointer-events: none; }
.mmc-ds-cutbar span:nth-child(odd) { background: var(--mmc-wash-2); }
.mmc-ds-cutbar span.off { background: repeating-linear-gradient(45deg, transparent 0 5px, var(--mmc-line) 5px 7px); }
.mmc-ds-cutbar b { position: absolute; left: 7px; top: 5px; font-weight: 500; color: var(--mmc-dim); font-size: calc(11px * var(--mmc-type)); }
.mmc-ds-cutmark { position: absolute; top: -3px; bottom: -3px; width: 12px; margin-left: -6px; padding: 0; border: 0; background: linear-gradient(var(--mmc-accent), var(--mmc-accent)) center / 3px 100% no-repeat; cursor: ew-resize; touch-action: none; }
.mmc-ds-cuthead { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--mmc-strong); pointer-events: none; }
.mmc-ds-cuts { display: flex; flex-direction: column; gap: 4px; max-height: 22vh; overflow: auto; flex: none; }
.mmc-ds-cutrow { display: flex; align-items: center; gap: 10px; }
.mmc-ds-cutrow .mmc-ds-tick { min-width: 44px; }

/* --- files that look alike --------------------------------------------------------- */
.mmc-ds-alike { width: min(1500px, 100%); }
.mmc-ds-alike [hidden] { display: none; }
.mmc-ds-twins { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 12px; }
.mmc-ds-twin {
  display: flex; flex-direction: column; gap: 5px; min-width: 0; padding: 8px; text-align: left; cursor: pointer; font-family: inherit;
  border: 2px solid var(--mmc-accent); border-radius: calc(12px * var(--mmc-round)); background: none; color: var(--mmc-text);
  font-size: calc(12.5px * var(--mmc-type));
}
.mmc-ds-twin.out { border-color: var(--mmc-line); }
.mmc-ds-twin b { color: var(--mmc-strong); white-space: pre; }
.mmc-ds-twin.out b { color: var(--mmc-dim); font-weight: 500; }
.mmc-ds-twin small { font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-ds-twinpic { position: relative; height: min(52vh, 460px); overflow: hidden; border-radius: calc(7px * var(--mmc-round)); background: var(--mmc-media-bg); }
.mmc-ds-twinpic img { width: 100%; height: 100%; object-fit: contain; display: block; }
.mmc-ds-twin.out img { opacity: .45; }

@media (hover: none) { .mmc-ds-carddrop { opacity: 1; } }
/* The bar is full once there is something to rewrite. How many are captioned is
   in the filters too, so it goes first; then the bar takes a second line. */
@media (max-width: 1500px) { .mmc-ds-done { display: none; } }
@media (max-width: 1400px) { .mmc-ds > .mmc-bn-bar { flex-wrap: wrap; height: auto; row-gap: 6px; } }
@media (max-width: 900px) {
  .mmc-ds-sets { flex-direction: column; align-items: stretch; }
  .mmc-ds-thumb { width: 96px; height: 72px; }
  .mmc-ds-desk { flex-direction: column; }
  .mmc-ds-desk .mmc-ds-panel { width: 100%; max-height: 42%; border-left: 0; border-top: 1px solid var(--mmc-line); }
}
`;
