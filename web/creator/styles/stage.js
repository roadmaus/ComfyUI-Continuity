// The satellite, its stage, and the weights control.
// No backticks or ${} anywhere in the CSS: each chunk is one template literal.
export const css = `
/* --- the satellite and its stage ------------------------------------------ */
/*
 * The picture: the preview while it samples, the finished video after, the error
 * if there was one — and nothing whatsoever before any of that. It floats in a
 * satellite card beside the node (satellite.js), which sets translate+scale from
 * the node's graph position every frame — so inside here one CSS px is one graph
 * unit, and the card's height is the node's. Width comes from the picture: the
 * media keeps its own aspect at full card height, so a portrait render makes a
 * portrait card.
 */
.mmc-satellite {
  position: fixed; left: 0; top: 0; z-index: 100;
  transform-origin: 0 0; display: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  color: var(--mmc-text);
}
.mmc-satellite.showing { display: block; }

.mmc-stage {
  /* The card's own floor matters when there is no media to size it — a failed
     render is a slate of text in an otherwise empty box, see below.

     A column, and it has to say display: the media row below is flex 1, and
     that is what stretches it to the card's height — the height the picture then
     fills. Without it the row is auto-height, the media's height 100% resolves
     against nothing and falls back to the file's own size, and the preview sits
     in the corner at whatever the decoder happened to produce. taeh3 decodes at
     ~480px and hid that for as long as it was the only preview there was;
     latent2rgb decodes the latent itself, which is 30x17 on an LTX canvas. */
  position: relative; height: 100%; min-width: 240px;
  display: flex; flex-direction: column; min-height: 0;
  border-radius: calc(16px * var(--mmc-round)); overflow: hidden;
  background: var(--mmc-media-bg); border: 1px solid var(--mmc-line);
  box-shadow: 0 8px 30px var(--mmc-shadow-soft);
}
/* The same running halo Comfy paints around the executing node: litegraph's
   "running" stroke style is a 3px line centered on a path 6px outside the node,
   covering 4.5–7.5px out. outline-offset 4.5px puts our 3px outline over the
   same band, so node and card keep the same silhouette while it runs — without
   it the card read as shorter than the node for the whole render. The ground,
   not the node's status green: the card is not reporting progress, only holding
   its edge, so this wants the colour behind the card rather than a colour of its
   own. It was a literal black for as long as that ground was black. */
.mmc-stage[data-state="sampling"] { outline: 3px solid var(--mmc-bg); outline-offset: 4.5px; }
/* The card's *width* is the picture's shape at the node's height. Shrink-to-fit
   cannot work it out — a parent's max-content width comes from the image's
   intrinsic width and ignores any cap on its height — so the one fact CSS cannot
   derive is measured off the media by Stage.setAspect and handed back here.
   Without it the card sat at its 240px floor whatever it held and letterboxed
   the picture inside, which is invisible while the preview decodes at roughly
   the render's own shape and glaring the moment it decodes a 30x17 latent. The
   dock states this for itself, on its own terms — this one is the satellite's. */
.mmc-satellite .mmc-stage { aspect-ratio: var(--mmc-media-ar, auto); }
.mmc-stage-media { flex: 1; min-height: 0; display: flex; }

/* --- the slate ------------------------------------------------------------- */
/*
 * The frame with no picture in it. The card keeps the black ground and the
 * rounded edge of a render and the reason is set across it like a title card:
 * a lead line saying which of the two things happened, then one block per
 * fault — where, in the warning colour, and what, in the card's own text.
 * The one place the card holds *reading* rather than a picture, so it takes the
 * width of a comfortable line rather than the picture's shape: on the satellite
 * the height is the node's, and the block sits at its vertical centre the way a
 * slate's line does. Bottom padding clears the readout row overlaid there.
 */
.mmc-stage[data-state="failed"] { width: max-content; max-width: 460px; min-width: 300px; }
.mmc-stage-slate {
  flex: 1; min-height: 0; overflow: auto; pointer-events: auto;
  display: flex; flex-direction: column; justify-content: center; gap: 14px;
  padding: 22px 22px 48px;
  font-size: calc(13px * var(--mmc-type)); line-height: 1.45;
  color: var(--mmc-text); user-select: text; cursor: text;
}
/* A long list scrolls from the top rather than centring off both ends. */
.mmc-stage-slate > :first-child { margin-top: auto; }
.mmc-stage-slate > :last-child { margin-bottom: auto; }
.mmc-stage-slate-lead { font-weight: 600; letter-spacing: .005em; }
.mmc-stage-slate-where {
  color: var(--mmc-warn); font-weight: 500; margin-bottom: 2px;
}
.mmc-stage-slate-what {
  white-space: pre-wrap; overflow-wrap: anywhere;
  color: color-mix(in srgb, var(--mmc-text) 82%, transparent);
}
.mmc-stage-img, .mmc-stage-video {
  height: 100%; width: auto; min-height: 0; object-fit: contain;
  /* Until the media reports its size the card would be a sliver; until it is
     absurdly wide it may be as wide as it likes. Both bounds in graph units. */
  min-width: 240px; max-width: 1200px;
  display: block; background: var(--mmc-media-bg);
}

/* Progress, as a rule along the bottom edge of the picture rather than a bar of
   its own. The step count is already overlaid; a second reading of the same
   number in a different shape would be decoration. */
.mmc-stage-rule {
  position: absolute; left: 0; right: 0; bottom: 0; height: 2px;
  background: var(--mmc-accent);
  transform-origin: left center; transform: scaleX(0);
  opacity: 0; transition: transform .3s linear, opacity .2s ease;
  pointer-events: none;
}
/*
 * Over the picture, not under it: a caption row would be height the picture
 * could have had.
 *
 * **One kind of object across the whole row.** It used to hold two: the Gallery
 * was a pill and everything beside it was bare text on a gradient scrim, so a
 * finished render carried a dark band across its bottom third to make three
 * words legible. Every chip now brings its own small ground, which is what let
 * the scrim go — the picture ends where the picture ends.
 *
 * Two sides, laid out by the row rather than by what happens to be in it: the
 * left says which step, the right is the clock. All of this is a render that is
 * running or has failed; a finished one is further down.
 */
.mmc-stage-readout {
  position: absolute; left: 0; right: 0; bottom: 0;
  display: flex; align-items: flex-end; justify-content: space-between; gap: 10px;
  padding: 10px; pointer-events: none;
  font-size: calc(11px * var(--mmc-type)); font-variant-numeric: tabular-nums;
}
.mmc-stage-readout:empty { display: none; }
/* Wrapping, and upwards: a row of hand-off chips on a narrow portrait render is
   three lines, and they belong above the picture's edge rather than off it. */
.mmc-stage-side {
  display: flex; flex-wrap: wrap-reverse; align-items: flex-end; gap: 6px;
  min-width: 0;
}
.mmc-stage-side.end { justify-content: flex-end; }
.mmc-stage-chip {
  color: var(--mmc-text); border-radius: var(--mmc-pill-r); padding: 3px 9px;
  background: var(--mmc-scrim-2); border: 1px solid var(--mmc-line);
  white-space: nowrap;
}
.mmc-stage-chip.warn {
  color: var(--mmc-warn); border-color: color-mix(in srgb, var(--mmc-warn) 40%, transparent);
  white-space: normal; text-align: left;
}
/* The step count, while there are steps. By class rather than by position: the
   stall and refusal chips follow it in the row and want their own colour. */
.mmc-stage[data-state="sampling"] .mmc-stage-count {
  color: var(--mmc-accent); border-color: color-mix(in srgb, var(--mmc-accent) 35%, transparent);
}
/* Which segment the steps belong to — first in the row, before the count it is
   the context for. */
.mmc-stage-segment { font-weight: 500; }
/* --- a finished render ----------------------------------------------------- */
/* The picture and nothing on it. The tools come up along the top edge while the
   pointer is on the card, or while one of them has the keyboard: the bottom edge
   is the browser's transport on a clip, and the top right corner is the size
   grip or the turner in the fullscreen editor, so the bar stops short of it.
   focus-visible rather than focus-within, or a tool pressed with the mouse would
   hold the bar up after the pointer had left. */
.mmc-stage-bare {
  top: 0; flex-direction: column; align-items: flex-start; justify-content: flex-start;
  gap: 6px; opacity: 0; transition: opacity .15s ease;
}
:is(.mmc-stage, .mmc-fs-review-card):hover > .mmc-stage-bare,
.mmc-stage-bare:has(:focus-visible) { opacity: 1; }
.mmc-stage-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 1px;
  box-sizing: border-box; max-width: 100%; padding: 3px; pointer-events: auto;
  border-radius: calc(12px * var(--mmc-round));
  background: var(--mmc-scrim-3); color: var(--mmc-text);
  font-size: calc(12px * var(--mmc-type));
}
.mmc-stage-actions { max-width: calc(100% - 40px); }
.mmc-stage-uses { margin-top: auto; }
.mmc-stage-tool, .mmc-stage-time, .mmc-stage-use {
  display: inline-flex; align-items: center; justify-content: center;
  height: calc(28px * var(--mmc-type)); padding: 0 calc(9px * var(--mmc-type));
  background: none; border: 0; border-radius: calc(9px * var(--mmc-round));
  color: inherit; font: inherit; font-variant-numeric: tabular-nums;
  white-space: nowrap; cursor: pointer;
}
.mmc-stage-tool { width: calc(30px * var(--mmc-type)); padding: 0; }
.mmc-stage-tool svg {
  fill: none; stroke: currentColor; stroke-width: 1.7;
  stroke-linecap: round; stroke-linejoin: round;
}
.mmc-stage-time[hidden], .mmc-stage-times[hidden] { display: none; }
:is(.mmc-stage-tool, .mmc-stage-time, .mmc-stage-use):hover { background: var(--mmc-wash-2); }
:is(.mmc-stage-tool, .mmc-stage-time, .mmc-stage-use):focus-visible {
  outline: 2px solid var(--mmc-accent); outline-offset: -2px;
}
.mmc-stage-lead { padding: 0 3px 0 9px; color: var(--mmc-dim); }
/* Both clocks, for whoever pressed the one on the bar. */
.mmc-stage-times {
  display: grid; gap: 5px; box-sizing: border-box; max-width: 100%;
  padding: 9px 12px; pointer-events: auto;
  border-radius: calc(12px * var(--mmc-round)); background: var(--mmc-scrim-3);
  font-size: calc(12px * var(--mmc-type));
}
@media (prefers-reduced-motion: reduce) { .mmc-stage-bare { transition: none; } }
/* The labelled clocks, on a live picture. The text-only one a failed render
   keeps is left as it is. */
.mmc-stage-clock:has(.mmc-stage-clock-value) {
  display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px;
  min-width: 0; max-width: 100%; box-sizing: border-box; white-space: normal;
}
.mmc-stage-clock-label { min-width: 0; color: var(--mmc-dim); overflow-wrap: anywhere; }
.mmc-stage-clock-value {
  flex: none; white-space: nowrap; font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* In the breakdown they are lines of it and not pills. */
.mmc-stage-times > .mmc-stage-clock {
  display: flex; flex-wrap: nowrap; justify-content: space-between; gap: 20px;
  padding: 0; border: 0; border-radius: 0; background: none;
}

/* --- the weights control -------------------------------------------------- */
/* A required file nobody has picked. The same warm orange the resolution slider
   uses past 768 and for the same reason: it is a fact about the render, said
   before you queue instead of after. */
.mmc-weights.missing { border-color: color-mix(in srgb, var(--mmc-warn) 45%, transparent); color: var(--mmc-warn); }
.mmc-weights.missing:hover:not(:disabled) { border-color: color-mix(in srgb, var(--mmc-warn) 75%, transparent); }
/* Wider with a device column: "cuda:0" beside a folder-qualified filename needs
   the room, and a popover that ellipsises both tells you neither. */
.mmc-weights-pop { width: 380px; padding: 8px; }
.mmc-weight-row {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 3px 4px; box-sizing: border-box;
}
.mmc-weight-name { flex: none; color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); width: 112px; }
.mmc-weight-file, .mmc-weight-device {
  background: none; border: 0; border-radius: calc(8px * var(--mmc-round)); padding: 5px 8px;
  color: var(--mmc-text); font-family: inherit; font-size: calc(13px * var(--mmc-type));
  text-align: left; cursor: pointer;
}
.mmc-weight-file:hover, .mmc-weight-device:hover { background: var(--mmc-surface-2); }
/* Names run to a folder-qualified minimax/minimaxh3_test_convrot_int8.safetensors.
   The start of the filename names the model and the tail is precision and
   extension, which the whole list shares — so the folder (dim) gives way first
   and the filename is cut at its end. fileFace in dom.js makes the two spans. */
.mmc-weight-file {
  flex: 1; min-width: 0; overflow: hidden; white-space: nowrap;
  text-overflow: ellipsis; display: flex;
}
.mmc-weight-dir, .mmc-weight-base { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.mmc-weight-dir { flex: 0 1000 auto; color: var(--mmc-dim); }
.mmc-weight-base { flex: 0 1 auto; }
.mmc-weight-file.empty { color: var(--mmc-off); }
.mmc-weight-row.missing .mmc-weight-file { color: var(--mmc-warn); }
/* The device this field's weights load on. Quiet at "auto", which is the answer
   on every single-GPU machine and most multi-GPU ones; lit once it is a decision
   somebody made, because which card a thing is on is worth seeing at a glance. */
.mmc-weight-device {
  flex: none; width: 72px; text-align: center; font-size: calc(11px * var(--mmc-type));
  color: var(--mmc-off); border: 1px solid transparent;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.mmc-weight-device.pinned {
  color: var(--mmc-blue); border-color: color-mix(in srgb, var(--mmc-blue) 35%, transparent);
}
/* A standing route, which is a decision rather than a default — and the reason
   the checkpoint below it may be greyed out. */
.mmc-weight-file.forced { color: var(--mmc-accent); }
/* A checkpoint the route has taken out of play. Still listed, so the setting is
   not thrown away, but visibly out of the run — the same treatment an idle LoRA
   gets on the asset row. */
.mmc-weight-row.idle { opacity: .45; }
/* The heading over an upscale backend's files. A hairline and a name, because
   what follows is a second architecture's weights rather than more of the
   piece's own — the rule is the whole of the device, and the note beside it
   says why the rows are there in one clause. */
.mmc-weight-group {
  display: flex; align-items: baseline; gap: 8px;
  margin: 8px 0 2px; padding: 8px 4px 0;
  border-top: 1px solid var(--mmc-line);
}
.mmc-weight-group-name { color: var(--mmc-text); font-size: calc(12px * var(--mmc-type)); }
.mmc-weight-group-note {
  color: var(--mmc-off); font-size: calc(11px * var(--mmc-type));
  min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
/* A route that will be refused: forcing FL2VA on a generation with references.
   Said on the badge rather than at queue time. */
.mmc-mode.bad { color: var(--mmc-warn); border-color: color-mix(in srgb, var(--mmc-warn) 45%, transparent); }
.mmc-mode.bad b, .mmc-mode.bad .mmc-pin { color: inherit; }

`;
