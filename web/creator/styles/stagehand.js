// Stagehand's window (`stagehandwindow.js`) and its button on the node's rails
// (`stagehandhosts.js`).
//
// The window floats on the page itself (position: fixed), over the node, the
// timeline or the bench, in one of two shapes set by data-shape: float and
// side. Its z-index is set from script, above whatever overlay is open.
// Everything is a class of its own (mmc-sh-*); what the bench shows of the
// agent (the pill on the glass, the dot on its button, the light on what a
// call touched) is mmc-st-* and lives in the bench's own sheet.

export const css = `
.mmc-sh { position: fixed; z-index: 1403; display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box;
  border-radius: calc(14px * var(--mmc-round)); background: var(--mmc-float); border: 1px solid var(--mmc-edge); box-shadow: 0 18px 50px var(--mmc-shadow);
  font-size: calc(13px * var(--mmc-type)); line-height: 1.45; color: var(--mmc-text); }
.mmc-sh[data-shape="side"] { border-radius: 0; border-width: 0 0 0 1px; }
.mmc-sh[hidden] { display: none; }
.mmc-sh-head { display: flex; align-items: center; gap: 4px; padding: 6px 6px 6px 12px; border-bottom: 1px solid var(--mmc-line); }
.mmc-sh-handle { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; align-self: stretch; padding: 4px 0; cursor: grab; user-select: none; touch-action: none; }
.mmc-sh[data-shape="side"] .mmc-sh-handle { cursor: default; }
.mmc-sh-handle:active { cursor: grabbing; }
.mmc-sh-place { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); white-space: nowrap; }
.mmc-sh-shapes { display: flex; padding: 2px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-bg); }
.mmc-sh-icon { flex: none; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: calc(7px * var(--mmc-round));
  background: none; color: var(--mmc-dim); cursor: pointer; }
.mmc-sh-icon:hover { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-icon[aria-pressed="true"] { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mmc-sh-title { font-size: calc(15px * var(--mmc-type)); font-weight: 700; color: var(--mmc-strong); }
.mmc-sh-model { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mmc-sh-down { width: 22px; height: 22px; }
.mmc-sh-down svg { width: 15px; height: 15px; }
/* The pack's icons are bare paths: each owner says how they are drawn. */
.mmc-sh-down svg, .mmc-sh-round svg, .mmc-sh-cardrow svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.mmc-sh-btn { flex: none; height: 28px; padding: 0 10px; border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-edge); background: none; color: var(--mmc-text);
  font: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer; }
.mmc-sh-btn:hover:not(:disabled) { border-color: var(--mmc-dim); color: var(--mmc-strong); }
.mmc-sh-btn:disabled { opacity: .45; cursor: default; }
/* The corner to size it by: both ways when floating, the width when docked. */
.mmc-sh-grip { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none;
  background: linear-gradient(135deg, transparent 55%, var(--mmc-edge) 55%, var(--mmc-edge) 62%, transparent 62%, transparent 75%, var(--mmc-edge) 75%, var(--mmc-edge) 82%, transparent 82%); }
.mmc-sh[data-shape="side"] .mmc-sh-grip { left: 0; right: auto; top: 0; bottom: 0; width: 6px; height: auto; cursor: ew-resize; background: none; }
/* Folded away: a pill in the corner that says whether it is working. */
.mmc-sh-pill { position: fixed; right: 24px; bottom: 24px; z-index: 1403; display: flex; align-items: center; gap: 9px; height: 40px; padding: 0 16px;
  border-radius: 20px; border: 1px solid var(--mmc-edge); background: var(--mmc-float); color: var(--mmc-strong); box-shadow: 0 12px 30px var(--mmc-shadow);
  font: inherit; font-size: calc(13px * var(--mmc-type)); cursor: pointer; }
.mmc-sh-pill[hidden] { display: none; }
.mmc-sh-pill i { width: 7px; height: 7px; border-radius: 50%; background: var(--mmc-dim); }
.mmc-sh-pill.working i { background: var(--mmc-accent); animation: mmc-sh-pulse 1.1s ease-in-out infinite; }
/* The end of the newest turn: ask it again, undo what it did. */
.mmc-sh-turnbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin-top: -4px; }
.mmc-sh-retry { display: inline-flex; align-items: center; gap: 5px; }
/* A render it offered: the person's to press. Pressed or passed, it goes quiet. */
.mmc-sh-render { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: calc(10px * var(--mmc-round));
  border: 1px solid var(--mmc-edge); background: var(--mmc-wash); }
.mmc-sh-render.done { background: none; border-style: dashed; }
.mmc-sh-render-head { font-weight: 700; color: var(--mmc-strong); font-size: calc(13px * var(--mmc-type)); }
.mmc-sh-render-what { color: var(--mmc-text); font-size: calc(12.5px * var(--mmc-type)); }
.mmc-sh-render-problem { color: var(--mmc-bad); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-render-doors { display: flex; gap: 8px; }
.mmc-sh-btn.primary { background: var(--mmc-strong); color: var(--mmc-ground); border-color: var(--mmc-strong); }
.mmc-sh-btn.primary:hover:not(:disabled) { color: var(--mmc-ground); opacity: .9; }
/* Earlier conversations: a panel over the left of the window, under the header. */
.mmc-sh-history { position: absolute; z-index: 5; left: 0; top: 43px; bottom: 0; width: min(280px, 100%); display: flex; flex-direction: column;
  background: var(--mmc-float); border-right: 1px solid var(--mmc-line); box-shadow: 12px 0 30px var(--mmc-shadow); }
.mmc-sh-history[hidden] { display: none; }
.mmc-sh-hhead { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-bottom: 1px solid var(--mmc-line); }
.mmc-sh-search { height: 32px; box-sizing: border-box; padding: 0 10px; border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-edge);
  background: var(--mmc-bg); color: var(--mmc-strong); font: inherit; }
.mmc-sh-chipbtn { align-self: flex-start; height: 24px; padding: 0 10px; border-radius: 12px; border: 1px solid var(--mmc-edge); background: none;
  color: var(--mmc-dim); font: inherit; font-size: calc(12px * var(--mmc-type)); cursor: pointer; }
.mmc-sh-chipbtn[aria-pressed="true"] { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-hlist { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 6px 10px; }
.mmc-sh-group { padding: 10px 6px 4px; color: var(--mmc-dim); font-size: calc(11.5px * var(--mmc-type)); }
.mmc-sh-hrow { display: flex; align-items: center; gap: 2px; border-radius: calc(8px * var(--mmc-round)); }
.mmc-sh-hrow:hover, .mmc-sh-hrow.current { background: var(--mmc-wash); }
.mmc-sh-hopen { flex: 1; min-width: 0; display: flex; align-items: center; gap: 9px; padding: 6px; border: 0; background: none; color: var(--mmc-text);
  font: inherit; text-align: left; cursor: pointer; }
.mmc-sh-hopen:disabled { cursor: default; opacity: .6; }
.mmc-sh-cover { flex: none; width: 34px; height: 34px; border-radius: calc(6px * var(--mmc-round)); object-fit: cover; background: var(--mmc-media-bg); }
.mmc-sh-hwords { display: flex; flex-direction: column; min-width: 0; }
.mmc-sh-htitle { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: calc(13px * var(--mmc-type)); color: var(--mmc-strong); }
.mmc-sh-hmeta { color: var(--mmc-dim); font-size: calc(11.5px * var(--mmc-type)); }
.mmc-sh-forget.asking { width: auto; padding: 0 8px; color: var(--mmc-bad); font: inherit; font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-title[contenteditable="true"] { outline: 1px solid var(--mmc-accent); outline-offset: 2px; border-radius: 3px; cursor: text; }
.mmc-sh-title { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* The button on the node's rail. */
.mmc-sh-tool { position: relative; }
.mmc-sh-tool[aria-pressed="true"] { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-tool .mmc-st-handdot { position: absolute; top: 5px; right: 7px; }

.mmc-sh-log { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 15px; display: flex; flex-direction: column; gap: 10px; }
.mmc-sh-empty, .mmc-sh-quiet { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-quiet { text-align: center; }
.mmc-sh-user { align-self: flex-end; max-width: 88%; padding: 9px 12px; border-radius: calc(12px * var(--mmc-round)) calc(12px * var(--mmc-round)) calc(3px * var(--mmc-round)) calc(12px * var(--mmc-round)); background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-words, .mmc-sh-say { white-space: pre-wrap; overflow-wrap: anywhere; }
/* What was said can be selected and copied, whatever the pack's rule for its
   own controls is; what it reasoned and what a tool answered too. */
.mmc-sh-words, .mmc-sh-say, .mmc-sh-say *, .mmc-sh-live-text, .mmc-sh-answer, .mmc-sh-what { user-select: text; -webkit-user-select: text; cursor: text; }
/* A message with its doors under it: the person's on the right, Stagehand's on the left. */
.mmc-sh-msg { display: flex; flex-direction: column; gap: 3px; min-width: 0; max-width: 92%; align-self: flex-start; align-items: flex-start; }
.mmc-sh-msg.mine { align-self: flex-end; align-items: flex-end; max-width: 88%; }
.mmc-sh-msg > .mmc-sh-user, .mmc-sh-msg > .mmc-sh-say { max-width: 100%; align-self: auto; }
.mmc-sh-acts { display: flex; gap: 2px; opacity: 0; transition: opacity .12s; }
.mmc-sh-msg:hover > .mmc-sh-acts, .mmc-sh-msg:focus-within > .mmc-sh-acts, .mmc-sh-log > .mmc-sh-msg:last-of-type > .mmc-sh-acts { opacity: 1; }
@media (hover: none) { .mmc-sh-acts { opacity: 1; } }
.mmc-sh-act { width: 26px; height: 24px; display: flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: calc(6px * var(--mmc-round));
  background: none; color: var(--mmc-dim); cursor: pointer; }
.mmc-sh-act:hover:not(:disabled) { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-act:disabled { opacity: .35; cursor: default; }
.mmc-sh-act.done { color: var(--mmc-role-voice); }
/* A message of the person's being rewritten, in its own place. */
.mmc-sh-editor { align-self: stretch; display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: calc(12px * var(--mmc-round));
  border: 1px solid var(--mmc-accent); background: var(--mmc-bg); }
.mmc-sh-editor .mmc-sh-files { margin-bottom: 0; }
.mmc-sh-editfield { box-sizing: border-box; width: 100%; min-height: 40px; max-height: 240px; resize: none; padding: 6px 8px; border: 0; background: none;
  color: var(--mmc-strong); font: inherit; line-height: 1.4; outline: none; }
.mmc-sh-editrestore { display: flex; align-items: center; gap: 7px; color: var(--mmc-text); font-size: calc(12px * var(--mmc-type)); cursor: pointer; }
.mmc-sh-editrestore input { margin: 0; accent-color: var(--mmc-accent); }
.mmc-sh-editrow { display: flex; align-items: center; gap: 6px; }
.mmc-sh-editnote { flex: 1; min-width: 0; color: var(--mmc-dim); font-size: calc(11.5px * var(--mmc-type)); }
.mmc-sh-say { align-self: flex-start; max-width: 92%; padding: 9px 12px; border-radius: calc(12px * var(--mmc-round)) calc(12px * var(--mmc-round)) calc(12px * var(--mmc-round)) calc(3px * var(--mmc-round)); background: var(--mmc-surface); color: var(--mmc-strong); }
.mmc-sh-call { font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sh-call summary { display: flex; align-items: baseline; gap: 8px; cursor: pointer; list-style: none; }
.mmc-sh-call summary::-webkit-details-marker { display: none; }
.mmc-sh-call summary i { flex: none; width: 12px; font-style: normal; text-align: center; color: var(--mmc-role-voice); }
.mmc-sh-call.looks summary i { color: var(--mmc-role-motion); }
.mmc-sh-call.refused summary { color: var(--mmc-bad); }
.mmc-sh-call.refused summary i { color: var(--mmc-bad); }
.mmc-sh-call summary:hover span { color: var(--mmc-text); }
.mmc-sh-answer { margin: 6px 0 2px 20px; padding: 7px 9px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-tint); border: 1px solid var(--mmc-line); color: var(--mmc-text);
  font: inherit; font-size: calc(11.5px * var(--mmc-type)); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow: auto; }
.mmc-sh-pics { display: flex; flex-wrap: wrap; gap: 6px; }
.mmc-sh-call .mmc-sh-pics { margin: 6px 0 0 20px; }
.mmc-sh-user .mmc-sh-pics { margin-bottom: 8px; }
.mmc-sh-pic { padding: 0; border: 1px solid var(--mmc-edge); border-radius: calc(8px * var(--mmc-round)); overflow: hidden; background: var(--mmc-media-bg); cursor: zoom-in; line-height: 0; }
.mmc-sh-pic img { display: block; width: 176px; max-width: 100%; height: auto; }
.mmc-sh-user .mmc-sh-pic img { width: 72px; height: 52px; object-fit: cover; }
.mmc-sh-error { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 8px 11px; border-radius: calc(10px * var(--mmc-round)); border: 1px solid var(--mmc-bad); color: var(--mmc-bad);
  overflow-wrap: anywhere; }
.mmc-sh-error.quiet { border-color: var(--mmc-line); color: var(--mmc-dim); }
.mmc-sh-working { display: flex; align-items: center; gap: 8px; color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-working i { width: 7px; height: 7px; border-radius: 50%; background: var(--mmc-accent); animation: mmc-sh-pulse 1.1s ease-in-out infinite; }
@keyframes mmc-sh-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
/* What the model is writing, as it writes it, and what it reasoned, kept after. */
.mmc-sh-live { display: flex; flex-direction: column; gap: 8px; }
.mmc-sh-live .mmc-sh-say { margin: 0; }
.mmc-sh-thought { align-self: stretch; padding: 6px 10px; border-left: 2px solid var(--mmc-line); color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-thought.live { border-left-color: var(--mmc-accent); }
.mmc-sh-thought-head { font-size: calc(11px * var(--mmc-type)); letter-spacing: .02em; color: var(--mmc-dim); }
summary.mmc-sh-thought-head { cursor: pointer; }
.mmc-sh-thought summary:hover { color: var(--mmc-text); }
.mmc-sh-live-text { margin-top: 4px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow-y: auto; line-height: 1.4; }
.mmc-sh-live-calls { margin: 0; padding: 7px 9px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-tint); border: 1px solid var(--mmc-line); color: var(--mmc-text);
  font-size: calc(11.5px * var(--mmc-type)); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow-y: auto; }

/* One message box, with what it carries above the words and its controls under them. */
.mmc-sh-foot { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px 12px; }
.mmc-sh-composer { display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: calc(14px * var(--mmc-round)); border: 1px solid var(--mmc-edge); background: var(--mmc-bg); }
.mmc-sh-composer:focus-within { border-color: var(--mmc-dim); }
/* The node's prompt box, as a message's: three classes, to sit over the box's own sheet. */
.mmc-sh .mmc-prompt.mmc-sh-box { min-width: 0; min-height: 40px; max-height: 160px; overflow-y: auto; box-sizing: border-box; padding: 6px 8px;
  border: 0; background: none; color: var(--mmc-strong); font: inherit; line-height: 1.35; }
.mmc-sh .mmc-prompt.mmc-sh-box.off { opacity: .6; }
.mmc-sh-round, .mmc-sh-send { flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; padding: 0; border-radius: 50%;
  border: 1px solid var(--mmc-edge); background: none; color: var(--mmc-text); font: inherit; cursor: pointer; }
.mmc-sh-round svg { width: 17px; height: 17px; }
.mmc-sh-send { margin-left: auto; border-color: var(--mmc-accent); background: var(--mmc-accent); color: var(--mmc-on-accent); font-size: calc(16px * var(--mmc-type)); font-weight: 700; }
.mmc-sh-send.stop { border-color: var(--mmc-dim); background: none; color: var(--mmc-strong); font-size: calc(11px * var(--mmc-type)); }
.mmc-sh-round:disabled, .mmc-sh-send:disabled { opacity: .45; cursor: default; }
.mmc-sh-quietbtn { min-width: 0; height: 28px; padding: 0 9px; border: 0; border-radius: 14px; background: none; color: var(--mmc-dim);
  font: inherit; font-size: calc(12px * var(--mmc-type)); white-space: nowrap; cursor: pointer; }
.mmc-sh-quietbtn:hover, .mmc-sh-quietbtn[aria-expanded="true"] { background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-modelbtn { flex: 0 1 auto; overflow: hidden; }
.mmc-sh-chips { display: flex; flex-wrap: wrap; gap: 6px; }
/* What it may change here: one chip per group of tools, filled while allowed. */
.mmc-sh-allows { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.mmc-sh-allows[hidden] { display: none; }
.mmc-sh-allow { height: 24px; padding: 0 10px; border-radius: 12px; border: 1px solid var(--mmc-edge); background: none; color: var(--mmc-dim);
  font: inherit; font-size: calc(11.5px * var(--mmc-type)); cursor: pointer; text-decoration: line-through; }
.mmc-sh-allow[aria-pressed="true"] { background: var(--mmc-wash); color: var(--mmc-strong); text-decoration: none; }
/* Who it works as: the button is lit while a persona is attached, and a
   persona's chip is never struck through, since the others are not refused. */
.mmc-sh-personabtn.on { color: var(--mmc-accent); }
.mmc-sh-persona { text-decoration: none; }
.mmc-sh-persona[aria-pressed="true"] { border-color: var(--mmc-accent); color: var(--mmc-accent); }
/* What the persona thought of a result: its words, set apart from a check's findings. */
.mmc-sh-opinion { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border-left: 2px solid var(--mmc-role-voice); }
.mmc-sh-opinion.again { border-left-color: var(--mmc-accent); }
.mmc-sh-review > .mmc-sh-opinion { padding: 6px 0 0; border-left: 0; border-top: 1px solid var(--mmc-line); }
.mmc-sh-opinion blockquote { margin: 0; color: var(--mmc-text); font-style: italic; overflow-wrap: anywhere; }
.mmc-sh-chips[hidden], .mmc-sh-note[hidden] { display: none; }
.mmc-sh-chip { display: flex; align-items: center; gap: 7px; max-width: 100%; padding: 3px 4px; border-radius: calc(8px * var(--mmc-round)); background: var(--mmc-wash); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-chip img { width: 40px; height: 30px; border-radius: calc(4px * var(--mmc-round)); object-fit: cover; }
.mmc-sh-chip span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mmc-sh-chip button { flex: none; width: 24px; height: 24px; border: 0; background: none; color: var(--mmc-dim); cursor: pointer; font: inherit; }
.mmc-sh-note { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
/* What a message carried, large enough to know apart. */
.mmc-sh-files { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; margin-bottom: 8px; }
.mmc-sh-file { position: relative; width: 92px; height: 92px; padding: 0; border: 1px solid var(--mmc-edge); border-radius: calc(9px * var(--mmc-round)); overflow: hidden; background: var(--mmc-media-bg); cursor: zoom-in; }
.mmc-sh-file img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mmc-sh-file span { position: absolute; left: 4px; bottom: 4px; padding: 0 5px; border-radius: 6px; background: var(--mmc-scrim); color: var(--mmc-strong); font-size: calc(11px * var(--mmc-type)); }
/* A picture it made: the picture, then where it can go. */
.mmc-sh-cards { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.mmc-sh-card { margin: 0; border: 1px solid var(--mmc-edge); border-radius: calc(12px * var(--mmc-round)); overflow: hidden; background: var(--mmc-surface); }
.mmc-sh-plate { display: block; width: 100%; padding: 0; border: 0; background: var(--mmc-media-bg); cursor: zoom-in; line-height: 0; }
.mmc-sh-plate img { display: block; width: 100%; max-height: 320px; object-fit: contain; }
.mmc-sh-cardrow { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; padding: 7px 8px; }
.mmc-sh-cardrow b { margin-right: auto; color: var(--mmc-strong); font-size: calc(12.5px * var(--mmc-type)); }
.mmc-sh-cardrow .mmc-sh-icon svg { width: 16px; height: 16px; }
.mmc-sh-what { padding: 0 10px 9px; color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); white-space: pre-wrap; overflow-wrap: anywhere; }
.mmc-sh-what[hidden] { display: none; }
/* A finished run of steps, in one line. */
.mmc-sh-run { color: var(--mmc-dim); font-size: calc(12px * var(--mmc-type)); }
.mmc-sh-run > summary { cursor: pointer; }
.mmc-sh-run > summary:hover { color: var(--mmc-text); }
.mmc-sh-run .mmc-sh-call { margin: 6px 0 0 12px; }
/* A question waiting for the person: the one thing in the log that is theirs to do. */
.mmc-sh-ask { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: calc(12px * var(--mmc-round));
  border: 1px solid var(--mmc-accent); background: var(--mmc-surface); }
.mmc-sh-ask.done { border-color: var(--mmc-line); background: none; }
.mmc-sh-ask-head { color: var(--mmc-accent); font-size: calc(11.5px * var(--mmc-type)); }
.mmc-sh-ask.done .mmc-sh-ask-head { color: var(--mmc-dim); }
.mmc-sh-q { align-self: stretch; display: flex; flex-direction: column; gap: 5px; margin: 0; padding: 0; border: 0; min-width: 0; }
.mmc-sh-q legend { padding: 0 0 6px; color: var(--mmc-strong); font-weight: 600; }
.mmc-sh-option { display: flex; align-items: center; gap: 9px; padding: 7px 10px; border-radius: calc(9px * var(--mmc-round)); border: 1px solid var(--mmc-edge);
  background: none; color: var(--mmc-text); font: inherit; text-align: left; cursor: pointer; }
.mmc-sh-option:hover:not(:disabled) { border-color: var(--mmc-dim); }
.mmc-sh-option[aria-pressed="true"] { border-color: var(--mmc-accent); background: var(--mmc-wash); color: var(--mmc-strong); }
.mmc-sh-option:disabled { cursor: default; }
.mmc-sh-option img { flex: none; width: 56px; height: 40px; object-fit: cover; border-radius: calc(6px * var(--mmc-round)); background: var(--mmc-media-bg); }
.mmc-sh-optwords { display: flex; flex-direction: column; min-width: 0; }
.mmc-sh-optwords b { font-weight: 600; }
.mmc-sh-optwords small { color: var(--mmc-dim); }
.mmc-sh-own { box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: calc(9px * var(--mmc-round)); border: 1px solid var(--mmc-edge); background: var(--mmc-bg); color: var(--mmc-strong); font: inherit; }
/* What a check found, one line a thing. */
.mmc-sh-review { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border-left: 2px solid var(--mmc-bad); }
.mmc-sh-review.passed { border-left-color: var(--mmc-role-voice); }
.mmc-sh-verdict { color: var(--mmc-strong); font-weight: 600; }
.mmc-sh-review ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; font-size: calc(12.5px * var(--mmc-type)); }
.mmc-sh-review li { display: flex; gap: 8px; }
.mmc-sh-review li i { flex: none; width: 12px; font-style: normal; text-align: center; }
.mmc-sh-review li.good i { color: var(--mmc-role-voice); }
.mmc-sh-review li.bad i { color: var(--mmc-bad); }
.mmc-sh-review li.unsure { color: var(--mmc-dim); }
.mmc-sh-link { margin-left: 6px; padding: 0; border: 0; background: none; color: var(--mmc-accent); font: inherit; cursor: pointer; text-decoration: underline; }
.mmc-sh button:focus-visible, .mmc-sh summary:focus-visible, .mmc-sh-own:focus-visible { outline: 2px solid var(--mmc-accent); outline-offset: 2px; }
.mmc-sh-zoom { position: absolute; z-index: 20; inset: 0; display: flex; align-items: center; justify-content: center; padding: 28px; border: 0;
  background: var(--mmc-scrim); backdrop-filter: blur(3px); cursor: zoom-out; }
.mmc-sh-zoom img { max-width: 100%; max-height: 100%; border-radius: calc(10px * var(--mmc-round)); border: 1px solid var(--mmc-edge); box-shadow: 0 18px 50px var(--mmc-shadow); }
@media (prefers-reduced-motion: reduce) { .mmc-sh-working i, .mmc-sh-pill.working i { animation: none; } }
`;
