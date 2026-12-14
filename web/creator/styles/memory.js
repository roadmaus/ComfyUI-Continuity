// Stagehand's memory (`stagehandwindow.js`): the row a write leaves in the
// chat, with Undo and Edit, and the Memory panel that slides over the log in
// the place of the earlier conversations, whose frame (mmc-sh-history,
// mmc-sh-hhead, mmc-sh-hlist) it borrows.

export const css = `
.mmc-sh-mem { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; font-size: calc(12px * var(--mmc-type)); color: var(--mmc-dim); }
.mmc-sh-mem > i { font-style: normal; color: var(--mmc-accent); }
.mmc-sh-mem.done { opacity: 0.7; }
.mmc-sh-mem.done .mmc-sh-memwords { text-decoration: line-through; }
.mmc-sh-memline { flex: 1; min-width: 0; }
.mmc-sh-memline b { font-weight: 600; color: var(--mmc-strong); }
.mmc-sh-memwords { color: var(--mmc-strong); overflow-wrap: anywhere; }
.mmc-sh-memmeter { display: block; height: 4px; border-radius: 2px; background: var(--mmc-wash); overflow: hidden; }
.mmc-sh-memmeter > i { display: block; height: 100%; background: var(--mmc-accent); }
.mmc-sh-memrow { display: flex; align-items: baseline; gap: 2px; padding: 6px; border-radius: calc(8px * var(--mmc-round));
  font-size: calc(12.5px * var(--mmc-type)); }
.mmc-sh-memrow:hover { background: var(--mmc-wash); }
.mmc-sh-memrow .mmc-sh-memwords { flex: 1; min-width: 0; }
.mmc-sh-memadd { display: flex; gap: 6px; padding: 10px; border-top: 1px solid var(--mmc-line); }
.mmc-sh-memadd .mmc-sh-search { flex: 1; min-width: 0; }
.mmc-sh-memscope { max-width: 110px; height: 32px; border-radius: calc(8px * var(--mmc-round)); border: 1px solid var(--mmc-edge);
  background: var(--mmc-bg); color: var(--mmc-strong); font: inherit; }
`;
