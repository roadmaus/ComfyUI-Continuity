// Stagehand on the node itself: the Shot tab and the Pre-stage tab.
//
// The timeline and the blockout bench are hosts of a conversation (see `Talk`
// in stagehandwindow.js). This module makes the node body one too, so the
// floating window can work on a piece without either of them open.
//
// - `NodeHost` wraps a `TimelineBody`. Its `screen` is "shot" or "prestage":
//   which tab the person is on, said to the agent and shown in the window's
//   header. The agent's prompt and tools are the same either way.
// - The node has no undo stack, so a message's changes are kept on the talk
//   (`talk.undo`) and the window offers one "Undo what it did" button.
// - What a call touched is lit for a moment, as the timeline lights it: the
//   prompt of a lone shot, or the film's text and the shot's block on the
//   strip. A picture lights the pre-stage's prompt (`painter.lit`).
// - `stagehandTool` is the rail button. It follows the talk to show the
//   working dot and whether the window is open.
//
// Do not import reel.js, timeline.js or staging.js here: prestage.js imports
// this module, and that cycle leaves `Reel` uninitialised when staging.js
// evaluates. The frame comes from the body's own `frame()` instead.

import { el, icon } from "./dom.js";
import { t } from "./i18n.js";
import * as S from "./state.js";
import * as P from "./presets.js";
import { syncStagingWords, guidesWanted, deriveGuides } from "./blockout.js";
import { rulesFor } from "./canvas.js";
import { talkOf } from "./stagehandwindow.js";

export class NodeHost {
  /** `body`: the piece's `TimelineBody`. `screen`: "shot" or "prestage". */
  constructor(body, screen) {
    this.body = body;
    this.screen = screen;
    this.painter = () => body.preStage?.painter?.() ?? null;
  }

  get timeline() { return this.body.timeline; }
  get talk() { return talkOf(this.body.timeline); }
  get locked() { return Boolean(this.talk.working); }

  /** A changed piece in place of this one, written the way an edit is. */
  land(next) {
    const timeline = this.timeline;
    for (const key of Object.keys(timeline)) delete timeline[key];
    Object.assign(timeline, structuredClone(next));
    syncStagingWords(timeline);
    S.syncTimeline(timeline);
    S.releaseEdited(timeline);
    this.body.commit();
  }

  /** The end of a message: keep what it replaced, for the window's Undo. */
  oneStep(held) {
    if (held && held.text !== S.serializeTimeline(this.timeline)) this.talk.undo = { held, host: this };
  }

  /** Editing the node waits while it works, as the timeline's does. */
  renderLock() {
    if (this.body.root) this.body.root.inert = this.locked;
  }

  /** Stagehand's render card, pressed: queue the node as the timeline's
   *  Shoot does, with the guides of staged shots drawn first.
   *  -> why it could not, or null. */
  renderOffered() {
    if (this.locked) return t("Stagehand is working. Stop it to change the film.");
    if (this.body.nodeId?.() == null) return t("This node is not on the canvas, so it cannot be queued.");
    const { queue } = this.body.queueLends();
    if (syncStagingWords(this.timeline)) this.body.commit();
    if (!guidesWanted(this.timeline).length) { queue(); return null; }
    deriveGuides(this.timeline, {}).then((changed) => {
      if (changed) this.body.commit();
      queue();
    }, (error) => {
      this.talk.items.push({ kind: "error", text: t("The guide could not be drawn: {why}", { why: String(error?.message || error) }) });
      this.talk.changed();
    });
    return null;
  }

  /** The number on the node's seed widget. */
  pieceSeed() {
    return this.body.pieceSeed?.() ?? null;
  }

  paintAgent() {}

  /** Lead the eye to what a call touched, for a moment, as the timeline
   *  does: a lone shot's prompt, or on the strip the film's text and the
   *  shot's block. The view is not moved. */
  lit({ texts = [], shot = null } = {}) {
    const root = this.body.root;
    if (!root?.querySelector || (!texts.length && !shot)) return;
    const strip = root.querySelector(".mmc-tl-lane");
    const nodes = strip
      ? [texts.length ? root.querySelector(".mmc-tl-summary-prompt") : null, shot ? root.querySelectorAll(".mmc-tl-tick")[shot - 1] : null]
      : [root.querySelector(".mmc-prompt")];
    for (const node of nodes.filter(Boolean)) {
      node.classList.add("mmc-st-lit");
      setTimeout(() => node.classList.remove("mmc-st-lit"), 1600);
    }
  }

  agentSees() {
    const timeline = this.timeline;
    const { width, height } = this.body.frame?.() ?? {};
    const shots = timeline.segments.length;
    const where = this.screen === "prestage"
      ? "The person is on the pre-stage, the image node beside the film."
      : `The node is open on its Shot tab, showing ${shots === 1 ? "the film's only shot" : `the strip of ${shots} shots`}.`;
    const painter = this.painter();
    const preWords = this.screen === "prestage" ? String(painter?.prompt ?? "").trim() : "";
    return [
      where,
      preWords ? `The pre-stage's prompt reads: "${preWords.length > 400 ? `${preWords.slice(0, 400)}…` : preWords}".` : "",
      `${width && height ? `The film's frame is ${width} by ${height}. ` : ""}The longest shot this film's model renders is ${rulesFor(S.pieceFamily(timeline)).maxSeconds} s.`,
      painter ? `The pre-stage makes pictures with ${painter.label}, ${painter.aspect || "its own shape"}.` : "There is no pre-stage beside this film, so no picture can be made.",
    ].filter(Boolean).join(" ");
  }

  castFromLibrary(member) {
    const subject = P.addSubjectToPiece(member, this.timeline);
    if (!subject) return null;
    this.body.commit();
    return subject.handle;
  }

  /** Where a made picture can go from the window: the shot's start, end and
   *  references when the node shows one shot, and the film's references. */
  pictureSpots() {
    const timeline = this.timeline;
    const spots = [];
    if (timeline.segments.length === 1 && !S.isClip(timeline.segments[0])) {
      spots.push({ label: t("Start frame of shot {n}", { n: 1 }), place: { index: 0, role: "first_frame" } },
        { label: t("End frame of shot {n}", { n: 1 }), place: { index: 0, role: "last_frame" } },
        { label: t("Reference of shot {n}", { n: 1 }), place: { index: 0, role: "reference" } });
    }
    spots.push({ label: t("Reference of the whole film"), place: { index: null, role: "reference" } });
    return spots.map((spot) => ({ ...spot, why: this.cannotPlace(spot.place) }));
  }

  cannotPlace(place) {
    if (this.locked) return t("Stagehand is working. Stop it to change the film.");
    const draft = S.parseTimeline(S.serializeTimeline(this.timeline));
    S.syncTimeline(draft);
    try {
      S.placePicture(draft, place, "(a picture)");
      return null;
    } catch (exc) {
      return String(exc.message ?? exc);
    }
  }

  putPicture(place, filename, made = null) {
    const why = this.cannotPlace(place);
    if (why) return why;
    S.placePicture(this.timeline, place, filename, made);
    this.body.commit();
    return null;
  }
}

/** The node body's host for `screen`, made once and kept on the body. */
export function hostFor(body, screen) {
  body.stagehandHosts ??= {};
  return (body.stagehandHosts[screen] ??= new NodeHost(body, screen));
}

/** The node under a timeline or bench opened over it: what the conversation
 *  falls back to when that closes. */
export function keepNodeUnder(body) {
  talkOf(body.timeline).under(hostFor(body, "shot"), () => body.commit(), "shot");
}

export function toggleStagehand(body, screen) {
  const host = hostFor(body, screen);
  const talk = talkOf(body.timeline);
  const window_ = talk.window;
  // Pressed while it shows another tab: move it here rather than close it.
  if (window_.shown && talk.bench === host) { window_.toggle(false); return; }
  talk.attach(host, () => body.commit(), screen);
  window_.toggle(true);
}

/**
 * The rail button. `body()` is the piece's `TimelineBody`, or null when there
 * is none (a pre-stage with no Shot beside it): then the button says so and
 * does nothing.
 */
export function stagehandTool(body, screen) {
  const dot = el("i", { class: "mmc-st-handdot", hidden: true });
  const button = el("button", {
    class: "mmc-tool mmc-sh-tool",
    "aria-pressed": "false",
    title: t("Talk to Stagehand: it builds and changes the film with you. It runs on the model the refiner has selected."),
    onclick: () => {
      const piece = body();
      if (piece) toggleStagehand(piece, screen);
    },
  }, [el("span", { class: "mmc-tool-icon" }, [icon("wand")]), el("span", { text: t("Stagehand") }), dot]);
  const piece = body();
  if (!piece) {
    button.disabled = true;
    button.title = t("Stagehand works on a film. Open this pre-stage from a Shot to use it here.");
    return button;
  }
  const talk = talkOf(piece.timeline);
  const paint = () => {
    if (!button.isConnected && button.dataset.seen) { talk.listeners.delete(paint); return; }
    if (button.isConnected) button.dataset.seen = "1";
    dot.hidden = !talk.working;
    button.setAttribute("aria-pressed", String(Boolean(talk.win?.shown && talk.bench === piece.stagehandHosts?.[screen])));
  };
  talk.listeners.add(paint);
  paint();
  return button;
}
