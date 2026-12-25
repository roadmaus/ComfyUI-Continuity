// The folders beside a grid: the gallery's, the LoRA manager's, the checkpoint
// browser's. `folderTree` is the list itself. `FolderSide` is the frame the two
// model windows put it in: a sidebar that folds away into a button, where the
// same tree opens over the grid. The gallery keeps a frame of its own, because
// its folders can also be made, removed and dropped on.

import { el, icon } from "./dom.js";
import { t } from "./i18n.js";

/** Under this many pixels of window the sidebar costs more than it gives. */
export const NARROW = 760;

const within = (folder, parent) => folder === parent || folder.startsWith(`${parent}/`);

/**
 * @param {object} options
 * @param {{key: string, label: string, iconName: string, n: number, drops?: boolean}[]} options.shelves
 *        the rows above the folders: everything, and what is not a place. One with
 *        `kids` is a branch of rows like it, one with `act` ({label, iconName, go})
 *        carries a second button, and `{head}` alone is a heading
 * @param {object[]} [options.below]    rows like `shelves`, under the folders
 * @param {string[]} options.folders    every folder, parents included
 * @param {Map<string, number>} options.counts
 * @param {string} options.at           the key of the row that is pressed
 * @param {string} options.here         the folder that is open, "" for none
 * @param {Map<string, boolean>} options.unfolded  branches opened or closed by hand
 * @param {(key: string) => void} options.pick
 * @param {() => void} options.redraw   a branch was opened or closed
 * @param {(line: HTMLElement, key: string) => HTMLElement} [options.dress]
 */
export function folderTree({ shelves, below = [], folders, counts, at, here, unfolded, pick, redraw,
                             dress = (line) => line }) {
  const inside = new Map();
  for (const folder of folders) {
    const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
    if (!inside.has(parent)) inside.set(parent, []);
    inside.get(parent).push(folder);
  }
  const row = ({ key, label, iconName, n, title = key, depth = 0, drops = true, open = null, act = null }) => {
    const line = el("div", { class: "mmc-gal-row" }, [
      // A button beside the folder's own and not inside it: opening the
      // branch and going there are two things.
      open === null ? el("span", { class: "mmc-gal-twist" }) : el("button", {
        class: "mmc-gal-twist", "aria-expanded": open,
        "aria-label": open ? t("Hide the folders inside") : t("Show the folders inside"),
        onclick: () => { unfolded.set(key, !open); redraw(); },
      }, [icon("chevron", 11)]),
      el("button", {
        class: "mmc-gal-folder", "aria-pressed": at === key, title, onclick: () => pick(key),
      }, [
        icon(iconName, 15),
        el("span", { class: "mmc-gal-folder-name", text: label }),
        el("span", { class: "mmc-gal-folder-n", text: n ? String(n) : "" }),
      ]),
      act && el("button", {
        class: "mmc-gal-act", title: act.label, "aria-label": act.label, onclick: act.go,
      }, [icon(act.iconName, 13)]),
    ]);
    line.style.paddingLeft = `${depth * 14}px`;
    return drops ? dress(line, key) : line;
  };

  const rows = [];
  const put = (shelf, depth = 0) => {
    if (shelf.head) { rows.push(el("div", { class: "mmc-gal-head", text: shelf.head })); return; }
    const open = shelf.kids?.length ? (unfolded.get(shelf.key) ?? true) : null;
    rows.push(row({ ...shelf, title: shelf.title ?? shelf.label, depth, open }));
    if (open) for (const kid of shelf.kids) put(kid, depth + 1);
  };
  for (const shelf of shelves) put(shelf);
  // Opened by itself along the way to where you are, and at the first level,
  // which is where the pack's own folders split. Deeper is a press: an output
  // folder dated by day and cut by take has hundreds of leaves.
  const walk = (parent, depth) => {
    for (const folder of inside.get(parent) ?? []) {
      const kids = inside.get(folder)?.length;
      const open = kids ? (unfolded.get(folder) ?? (within(here, folder) || depth === 0)) : null;
      rows.push(row({ key: folder, label: folder.slice(parent ? parent.length + 1 : 0),
                      iconName: "folder", n: counts.get(folder), depth, open }));
      if (open) walk(folder, depth + 1);
    }
  };
  walk("", 0);
  for (const shelf of below) put(shelf);
  return el("div", { class: "mmc-gal-tree" }, rows);
}

/** The server's folder list as `folderTree` takes it. `at` is kept in it with
 *  its parents even when nothing is left there, so a remembered folder that has
 *  been emptied since still says where the window is. */
export function folderList(entries, at) {
  const counts = new Map(entries.map((entry) => [entry.path, entry.count]));
  const parts = at ? at.split("/") : [];
  const way = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  const folders = [...new Set([...counts.keys(), ...way])].filter(Boolean).sort();
  return { folders, counts };
}

/** The name at the top of a scrolled grid, null when it is not scrolled. What a
 *  window is reopened on: a page number means another file once one is added.
 *  Undefined for a grid that is not on screen, which cannot say. */
export function topOf(grid, cards) {
  if (!grid.clientHeight) return undefined;
  if (!(grid.scrollTop > 0)) return null;
  const edge = grid.getBoundingClientRect().top;
  for (const [name, card] of cards) if (card.getBoundingClientRect().bottom > edge + 40) return name;
  return null;
}

/** Every row of `shelves` and `below` that can be gone to, the branches' too. */
const flat = (rows = []) => rows.flatMap((row) => (row.head ? [] : [row, ...flat(row.kids)]));

export class FolderSide {
  /**
   * @param {object} options
   * @param {string} [options.title]            what is said over the list
   * @param {() => boolean} options.open        whether the sidebar is kept open
   * @param {(open: boolean) => void} options.keep  remember that it is, or not
   * @param {(key: string) => void} options.pick
   */
  constructor({ title = "Folders", open, keep, pick }) {
    this.title = title;
    this.isOpen = open;
    this.keep = keep;
    this.pick = pick;
    this.unfolded = new Map();
    this.narrow = false;
    this.menuOpen = false;
    this.held = null;
    this.side = el("nav", { class: "mmc-gal-side", "aria-label": t("Folders"), hidden: true });
    this.label = el("span", {});
    this.button = el("button", {
      class: "mmc-gal-menu", hidden: true, "aria-expanded": false,
      onclick: () => { this.menuOpen = !this.menuOpen; this.dress(); },
    }, [icon("folder", 15), this.label, icon("chevron", 12)]);
  }

  /** What there is to show: `folderTree`'s shelves, folders, counts and at. */
  show(held) {
    this.held = held;
    this.draw();
  }

  /** Watch `node`, whose width decides whether there is room for a sidebar, and
   *  close the menu on a press anywhere else in it. */
  watch(node) {
    const fit = () => {
      const width = node.clientWidth;
      if (!width || (width < NARROW) === this.narrow) return;
      this.narrow = width < NARROW;
      this.draw();
    };
    node.addEventListener("pointerdown", (event) => {
      if (!this.menuOpen || this.side.contains(event.target) || this.button.contains(event.target)) return;
      this.menuOpen = false;
      this.dress();
    });
    if (typeof ResizeObserver === "undefined") return;
    this.resize = new ResizeObserver(fit);
    this.resize.observe(node);
  }

  dispose() { this.resize?.disconnect(); }

  dress() {
    const folded = this.narrow || !this.isOpen();
    this.side.classList.toggle("over", folded);
    this.side.hidden = !this.held || (folded && !this.menuOpen);
    this.button.hidden = !this.held || !folded;
    this.button.setAttribute("aria-expanded", String(this.menuOpen));
    if (!this.held) return;
    const { at, shelves, below } = this.held;
    this.label.textContent = flat([...shelves, ...(below ?? [])]).find((shelf) => shelf.key === at)?.label
      ?? at.split("/").slice(-2).join(" / ");
  }

  draw() {
    this.dress();
    if (!this.held) return;
    const top = this.side.querySelector(".mmc-gal-tree")?.scrollTop ?? 0;
    const fold = this.isOpen() ? t("Fold the folders away") : t("Keep the folders open");
    const { at, shelves, below } = this.held;
    const tree = folderTree({
      ...this.held, here: flat([...shelves, ...(below ?? [])]).some((shelf) => shelf.key === at) ? "" : at,
      unfolded: this.unfolded, redraw: () => this.draw(),
      pick: (key) => { this.menuOpen = false; this.pick(key); this.dress(); },
    });
    this.side.replaceChildren(
      el("div", { class: "mmc-gal-side-head" }, [
        el("span", { text: t(this.title) }),
        this.narrow ? null : el("button", {
          class: "mmc-gal-fold", title: fold, "aria-label": fold,
          onclick: () => { this.menuOpen = false; this.keep(!this.isOpen()); this.draw(); },
        }, [icon("panel", 16)]),
      ]),
      tree,
    );
    tree.scrollTop = top;
  }
}
