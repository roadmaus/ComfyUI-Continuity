// The splat room. The image-to-3D tool's shape and tokens (styles/lift.js) under
// its own prefix: a stage you turn the splat on, a drawer beside it, the build
// along the foot. Amber goes where it goes there: the progress, the button that
// builds, and the one card that is waiting on the person (gsplat to install).
//
// No backticks or ${} anywhere in the CSS: the whole sheet is one template literal.
export const css = `
.mmc-sp {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  color: var(--mmc-text); overflow: hidden;
}
.mmc-sp-room {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: minmax(0, 1fr) min(calc(320px * var(--mmc-type)), 38vw);
}

/* --- the stage ---------------------------------------------------------- */
.mmc-sp-stage {
  position: relative; min-width: 0; min-height: 0; overflow: hidden;
  background: var(--mmc-media-bg);
}
.mmc-sp-glass { position: absolute; inset: 0; }
.mmc-sp-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
.mmc-sp-canvas:active { cursor: grabbing; }
/* A build while it runs (splatlive.js): the views and their cameras, on either
   side of the glass, and never in the way of turning it. */
.mmc-sp-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
/* A photograph against the splat from the same place, or an object's picture:
   in the middle while it is all there is, then in the corner. */
.mmc-sp-pair {
  position: absolute; left: 16px; top: 16px; width: clamp(130px, 24%, 230px); margin: 0; z-index: 1;
  transition: left 900ms ease, top 900ms ease, width 900ms ease, transform 900ms ease;
}
.mmc-sp-pair[hidden] { display: none; }
.mmc-sp-pair.lead { left: 50%; top: 42%; width: min(52%, 46vh); transform: translate(-50%, -50%); }
.mmc-sp-pics {
  position: relative; overflow: hidden; border-radius: calc(8px * var(--mmc-round));
  border: 1px solid rgba(255, 255, 255, .18); cursor: ew-resize;
}
.mmc-sp-pair.single .mmc-sp-pics { cursor: default; }
.mmc-sp-pics img { display: block; width: 100%; }
.mmc-sp-pics .mmc-sp-half { position: absolute; inset: 0; height: 100%; clip-path: inset(0 0 0 var(--cut, 50%)); }
.mmc-sp-pics i { position: absolute; top: 0; bottom: 0; left: var(--cut, 50%); width: 1.5px; margin-left: -1px; background: #fff; }
.mmc-sp-pair.single .mmc-sp-half, .mmc-sp-pair.single .mmc-sp-pics i { display: none; }
.mmc-sp-pair figcaption {
  display: flex; justify-content: space-between; margin-top: 5px;
  font-size: calc(11.5px * var(--mmc-type)); color: rgba(255, 255, 255, .72); text-shadow: 0 1px 2px #000;
}
/* How closely it matches, over the bar and in step with it. */
.mmc-sp-curve { height: 30px; margin-bottom: -5px; }
.mmc-sp-curve[hidden] { display: none; }
.mmc-sp-curve svg { display: block; width: 100%; height: 100%; }
.mmc-sp-curve .fill { fill: var(--mmc-accent); opacity: .14; }
.mmc-sp-curve .line { fill: none; stroke: var(--mmc-accent); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
/* What the trainer is seeing, where the viewer could not start. */
.mmc-sp-trainshot {
  position: absolute; left: 50%; top: 45%; transform: translate(-50%, -50%);
  max-width: min(72%, 900px); max-height: 62%; object-fit: contain;
  border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-line);
  image-rendering: auto;
}
.mmc-sp-trainshot[hidden] { display: none; }
.mmc-sp-empty {
  position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  max-width: 44ch; text-align: center; pointer-events: none;
}
.mmc-sp-empty b { font-size: calc(15px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong); }
.mmc-sp-empty span { font-size: calc(12.5px * var(--mmc-type)); line-height: 1.55; color: var(--mmc-dim); }
.mmc-sp-empty[hidden] { display: none; }
.mmc-sp-tools { position: absolute; right: 16px; top: 16px; z-index: 2; display: flex; gap: 6px; }
.mmc-sp-tools[hidden] { display: none; }
.mmc-sp-chip {
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  padding: 5px 11px; border-radius: var(--mmc-pill-r); font-family: inherit;
  font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim);
  border: 1px solid var(--mmc-line); backdrop-filter: blur(8px);
  background: color-mix(in srgb, var(--mmc-bg) 84%, transparent);
}
.mmc-sp-chip:hover { color: var(--mmc-text); border-color: var(--mmc-line-2); }
.mmc-sp-chip:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sp-toast {
  position: absolute; left: 50%; top: 16px; z-index: 4; max-width: calc(100% - 32px);
  transform: translate(-50%, -8px); opacity: 0; pointer-events: none;
  padding: 8px 14px; border-radius: calc(10px * var(--mmc-round)); font-size: calc(12.5px * var(--mmc-type));
  background: var(--mmc-surface-3); border: 1px solid var(--mmc-line-2);
  transition: opacity 160ms ease, transform 160ms ease;
}
.mmc-sp-toast.show { opacity: 1; transform: translate(-50%, 0); }

/* --- the foot ------------------------------------------------------------- */
.mmc-sp-foot {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  display: flex; align-items: flex-end; gap: 14px; padding: 14px 16px 16px;
  background: linear-gradient(transparent, color-mix(in srgb, var(--mmc-media-bg) 92%, transparent) 34%);
  pointer-events: none;
}
.mmc-sp-foot > * { pointer-events: auto; }
.mmc-sp-progress { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; padding-bottom: 6px; }
.mmc-sp-stageline {
  min-height: 1.4em; font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-text);
  font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px rgba(0, 0, 0, .7);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mmc-sp-bar {
  position: relative; height: 3px; border-radius: 2px; overflow: hidden;
  background: color-mix(in srgb, var(--mmc-line) 80%, transparent);
}
.mmc-sp-bar[hidden] { visibility: hidden; display: block; }
.mmc-sp-bar i {
  position: absolute; left: 0; top: 0; bottom: 0; width: calc(var(--p, 0) * 100%);
  background: var(--mmc-accent); transition: width 240ms ease;
}
.mmc-sp-go {
  flex: none; width: calc(170px * var(--mmc-type));
  display: flex; flex-direction: column; justify-content: center; gap: 4px;
}
.mmc-sp-run {
  border: 0; border-radius: calc(12px * var(--mmc-round)); padding: 11px 14px; cursor: pointer; font-family: inherit;
  background: var(--mmc-accent); color: var(--mmc-on-accent);
  font-size: calc(13.5px * var(--mmc-type)); font-weight: 650;
}
.mmc-sp-run:hover:not(:disabled) { filter: brightness(1.06); }
.mmc-sp-run:disabled { opacity: .45; cursor: default; }
.mmc-sp-run.stop { background: var(--mmc-surface-3); color: var(--mmc-strong); font-weight: 600; }
.mmc-sp-run:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sp-note {
  min-height: 1.4em; text-align: center; font-size: calc(11.5px * var(--mmc-type));
  line-height: 1.35; color: var(--mmc-dim); font-variant-numeric: tabular-nums;
}
.mmc-sp-note.bad { color: var(--mmc-bad); }

/* --- the drawer ------------------------------------------------------------ */
.mmc-sp-drawer {
  min-height: 0; display: flex; flex-direction: column;
  border-left: 1px solid var(--mmc-line); background: var(--mmc-bg);
}
.mmc-sp-drawer-body {
  flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain;
  padding: 18px 18px 10px; display: flex; flex-direction: column; gap: 16px;
}
.mmc-sp-field { display: flex; flex-direction: column; gap: 7px; }
.mmc-sp-label { font-size: calc(12.5px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong); }
.mmc-sp-hint { margin: 0; font-size: calc(12px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-dim); }
.mmc-sp-seg {
  display: flex; gap: 2px; padding: 3px; border-radius: calc(10px * var(--mmc-round));
  background: var(--mmc-surface); border: 1px solid var(--mmc-line);
}
.mmc-sp-seg button {
  flex: 1; border: 0; background: none; padding: 6px 8px; border-radius: calc(7px * var(--mmc-round)); cursor: pointer;
  font-family: inherit; font-size: calc(12.5px * var(--mmc-type)); color: var(--mmc-dim); white-space: nowrap;
}
.mmc-sp-seg button:hover:not(:disabled) { color: var(--mmc-text); }
.mmc-sp-seg button[aria-pressed="true"] { background: var(--mmc-surface-3); color: var(--mmc-strong); }
.mmc-sp-seg button:disabled { cursor: default; opacity: .6; }
.mmc-sp-seg button:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: -2px; }

.mmc-sp-sources { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-sp-source {
  position: relative; width: calc(58px * var(--mmc-type)); aspect-ratio: 1; padding: 0; overflow: hidden;
  border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-line-2); background: var(--mmc-surface);
}
.mmc-sp-source img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mmc-sp-source.add {
  border-style: dashed; cursor: pointer; font-family: inherit; color: var(--mmc-dim);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
}
.mmc-sp-source.add b { font-size: calc(18px * var(--mmc-type)); font-weight: 300; line-height: 1; color: var(--mmc-off); }
.mmc-sp-source.add span { font-size: calc(11px * var(--mmc-type)); }
.mmc-sp-source.add:hover:not(:disabled) { border-color: var(--mmc-line-3); color: var(--mmc-text); }
.mmc-sp-source.add:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sp-kind {
  position: absolute; left: 3px; bottom: 3px; width: 18px; height: 18px; border-radius: 5px;
  display: grid; place-items: center; background: rgba(0, 0, 0, .62); color: #fff;
}
.mmc-sp-kind svg { stroke: currentColor; fill: none; stroke-width: 1.8; }
.mmc-sp-x {
  position: absolute; top: 3px; right: 3px; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%;
  display: grid; place-items: center; font-size: 10px; cursor: pointer;
  background: rgba(0, 0, 0, .66); color: #fff; opacity: 0; transition: opacity 120ms ease;
}
.mmc-sp-source:hover .mmc-sp-x, .mmc-sp-x:focus-visible { opacity: 1; }

.mmc-sp-seedrow { display: flex; gap: 6px; }
.mmc-sp-seed {
  flex: 1; min-width: 0; padding: 6px 9px; border-radius: calc(8px * var(--mmc-round));
  border: 1px solid var(--mmc-line); background: var(--mmc-surface); color: var(--mmc-text);
  font-family: inherit; font-size: calc(12.5px * var(--mmc-type)); font-variant-numeric: tabular-nums;
}
.mmc-sp-small {
  padding: 6px 11px; border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-line);
  background: var(--mmc-surface); color: var(--mmc-text); cursor: pointer;
  font-family: inherit; font-size: calc(12px * var(--mmc-type));
}
.mmc-sp-small:hover:not(:disabled) { background: var(--mmc-surface-2); border-color: var(--mmc-line-2); }
.mmc-sp-small:disabled { opacity: .5; cursor: default; }
.mmc-sp-small:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sp-small.wide { width: 100%; }

/* gsplat: where it stands, and the button that fixes it. */
.mmc-sp-card {
  display: flex; flex-direction: column; gap: 9px; padding: 12px;
  border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-surface); border: 1px solid var(--mmc-line);
}
.mmc-sp-card.warn { border-color: color-mix(in srgb, var(--mmc-accent) 45%, var(--mmc-line)); }
.mmc-sp-card.ok { padding: 9px 12px; }
.mmc-sp-cardtitle { font-size: calc(12.5px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong); }
.mmc-sp-card.ok .mmc-sp-cardtitle { font-weight: 500; color: var(--mmc-dim); }
.mmc-sp-install {
  border: 0; border-radius: calc(10px * var(--mmc-round)); padding: 9px 12px; cursor: pointer; font-family: inherit;
  background: var(--mmc-accent); color: var(--mmc-on-accent); font-size: calc(13px * var(--mmc-type)); font-weight: 650;
}
.mmc-sp-install:hover:not(:disabled) { filter: brightness(1.06); }
.mmc-sp-install:disabled { opacity: .45; cursor: default; }
.mmc-sp-install:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sp-busy { display: flex; align-items: flex-start; gap: 9px; font-size: calc(12px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-text); }
.mmc-sp-busy > :first-child { flex: none; }
.mmc-sp-manual { display: flex; flex-direction: column; gap: 7px; }
.mmc-sp-manual summary { cursor: pointer; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-text); }
.mmc-sp-manual[open] summary { margin-bottom: 6px; }
.mmc-sp-command {
  display: block; padding: 8px 9px; border-radius: calc(7px * var(--mmc-round));
  background: var(--mmc-media-bg); border: 1px solid var(--mmc-line); color: var(--mmc-text);
  font-size: calc(11.5px * var(--mmc-type)); line-height: 1.45; overflow-wrap: anywhere; user-select: all;
}
.mmc-sp-links { display: flex; align-items: center; gap: 12px; margin-top: 6px; flex-wrap: wrap; }
.mmc-sp-links a { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-accent); }
.mmc-sp-said {
  margin: 0; max-height: 140px; overflow: auto; padding: 8px 9px; white-space: pre-wrap;
  border-radius: calc(7px * var(--mmc-round)); background: var(--mmc-media-bg);
  font-size: calc(11px * var(--mmc-type)); line-height: 1.4; color: var(--mmc-bad);
}

.mmc-sp-missing { display: flex; flex-direction: column; gap: 6px; padding-left: 10px; border-left: 2px solid var(--mmc-warn); }
.mmc-sp-need { display: flex; gap: 8px; align-items: baseline; justify-content: space-between; }
.mmc-sp-needfile { min-width: 0; overflow-wrap: anywhere; font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sp-need a { flex: none; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-accent); }

.mmc-sp-shelf { display: flex; flex-direction: column; gap: 4px; }
.mmc-sp-shelfrow {
  display: grid; grid-template-columns: 34px minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 9px;
  align-items: center; text-align: left; padding: 5px; border-radius: calc(9px * var(--mmc-round));
  border: 1px solid transparent; background: none; cursor: pointer; font-family: inherit; color: var(--mmc-text);
}
.mmc-sp-shelfrow img, .mmc-sp-shelfrow i {
  grid-row: span 2; width: 34px; height: 34px; border-radius: calc(6px * var(--mmc-round));
  object-fit: cover; background: var(--mmc-surface-2);
}
.mmc-sp-shelfrow:hover:not(:disabled) { background: var(--mmc-surface); }
.mmc-sp-shelfrow[aria-current="true"] { border-color: var(--mmc-line-2); background: var(--mmc-surface); }
.mmc-sp-shelfrow:disabled { opacity: .5; cursor: default; }
.mmc-sp-shelfrow:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 1px; }
.mmc-sp-shelfname { font-size: calc(12.5px * var(--mmc-type)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-sp-shelfsub { font-size: calc(11.5px * var(--mmc-type)); color: var(--mmc-dim); }

/* Where the files went. */
.mmc-sp-out {
  flex: none; display: flex; flex-direction: column; gap: 10px;
  padding: 14px 18px 16px; border-top: 1px solid var(--mmc-line);
}
.mmc-sp-file { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mmc-sp-glyph {
  flex: none; width: 34px; height: 34px; border-radius: calc(9px * var(--mmc-round)); display: grid; place-items: center;
  background: var(--mmc-surface-2); color: var(--mmc-dim);
  font-size: calc(10.5px * var(--mmc-type)); font-weight: 700; letter-spacing: .02em;
}
.mmc-sp-fileword { min-width: 0; flex: 1; }
.mmc-sp-filename {
  font-size: calc(13px * var(--mmc-type)); font-weight: 600; color: var(--mmc-strong);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mmc-sp-filesub { font-size: calc(11.5px * var(--mmc-type)); line-height: 1.35; color: var(--mmc-dim); }
.mmc-sp-icon {
  flex: none; width: 32px; height: 32px; display: grid; place-items: center;
  border-radius: calc(9px * var(--mmc-round)); border: 1px solid var(--mmc-line); background: none; cursor: pointer; color: var(--mmc-dim);
}
.mmc-sp-icon svg { stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linejoin: round; }
.mmc-sp-icon:hover { color: var(--mmc-strong); background: var(--mmc-surface-2); }
.mmc-sp-icon:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }

/* --- narrow ------------------------------------------------------------------ */
@media (max-width: 860px) {
  .mmc-sp-room { grid-template-columns: 1fr; grid-template-rows: minmax(420px, 1fr) auto; overflow: auto; }
  .mmc-sp-drawer { border-left: 0; border-top: 1px solid var(--mmc-line); }
  .mmc-sp-foot { flex-direction: column; align-items: stretch; gap: 8px; }
  .mmc-sp-go { width: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .mmc-sp-bar i, .mmc-sp-toast, .mmc-sp-x, .mmc-sp-pair { transition: none; }
}
`;
