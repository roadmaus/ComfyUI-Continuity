"""A finished render's tools and time, on the stage and on a take under review.

    python3 tests/test_stage_readout.py

Runs the real Stage, timing chips, and Fullscreen review/end methods against
the shared DOM shim. Only the private Fullscreen class is exported in memory;
its full shell constructor is not mounted here. Layout and native video decoding
are not simulated, and neither is the hover that brings the tools up: what is
checked is that nothing but the marked readout is there to be hidden.
"""

import json
import subprocess

import layout
from domshim import DOM
from harness import check, died, passed

layout.skip_without_node()

SCRIPT = r'''
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

let checks = 0;
const eq = (actual, expected, message) => {
  checks++;
  assert.deepEqual(actual, expected, message);
};
const truth = (value, message) => eq(Boolean(value), true, message);
let locale = "en";
globalThis.app = { extensionManager: { setting: { get: () => locale } } };
// Record the target, retaining the shared shim's disconnect/fire behavior.
ResizeObserver.prototype.observe = function (target) { this.target = target; };
NodeClass.prototype.pause = function () { this.paused = true; };
NodeClass.prototype.getAnimations = () => [];
NodeClass.prototype.animate = () => ({ finished: Promise.resolve() });
const fire = (node, type, extra = {}) => {
  const event = {
    target: node, currentTarget: node, stopped: false,
    stopPropagation() { this.stopped = true; }, ...extra,
  };
  for (const fn of node.listeners[type] ?? []) fn(event);
  return event;
};
const { el } = await import("./web/creator/dom.js");
const { t } = await import("./web/creator/i18n.js");
const { Stage, elapsed, timingChips, timesDoor } = await import("./web/creator/stage.js");
const labels = (root) => root.querySelectorAll(".mmc-stage-clock-label").map((n) => n.textContent);
const values = (root) => root.querySelectorAll(".mmc-stage-clock-value").map((n) => n.textContent);
const chipSnapshot = (chips) => chips.map((chip) => ({
  label: chip.querySelector(".mmc-stage-clock-label").textContent,
  value: chip.querySelector(".mmc-stage-clock-value").textContent,
  title: chip.getAttribute("title"),
}));
const clocks = (root) => chipSnapshot(root.querySelectorAll(".mmc-stage-clock"));

// Long jobs retain every hour, including three-digit hours; shorter jobs keep
// the familiar m:ss display. These are elapsed times, never a wall-clock Date.
for (const [ms, expected] of [
  [0, "0:00"], [59000, "0:59"], [3599000, "59:59"],
  [3600000, "1:00:00"], [43384000, "12:03:04"], [360005000, "100:00:05"],
]) eq(elapsed(ms), expected, `elapsed ${ms}`);

const languages = [
  ["en", ["Total, with loading", "This render"]],
  ["ko", ["전체 실행", "렌더 구간"]],
  ["ja", ["総実行時間", "レンダー区間"]],
  ["zh", ["总执行时间", "渲染区间"]],
  ["zh-TW", ["总执行时间", "渲染区间"]],
];
for (const [language, expected] of languages) {
  locale = language;
  const chips = timingChips({ totalMs: 43384000, tookMs: 3600000 });
  eq(chipSnapshot(chips).map((chip) => chip.label), expected, `${language} labels`);
  eq(chipSnapshot(chips).map((chip) => chip.value), ["12:03:04", "1:00:00"], `${language} durations`);
  const missing = timingChips();
  eq(chipSnapshot(missing).map((chip) => chip.value), ["—", "—"], `${language} unknown is not zero`);
  for (const chip of missing) truth(chip.getAttribute("title").includes(
    t("Timing is unavailable for this result.")), `${language} unavailable explanation`);
  truth(timingChips({ totalMs: 1000, totalPending: true })[0].getAttribute("title").includes(
    t("The workflow is still running.")), `${language} pending explanation`);
}
locale = "en";
for (const invalid of [undefined, null, NaN, Infinity, -1, "0"]) {
  eq(chipSnapshot(timingChips({ totalMs: invalid, tookMs: invalid })).map((c) => c.value),
    ["—", "—"], "invalid or absent measurements are unavailable");
}
eq(chipSnapshot(timingChips({ totalMs: 0, tookMs: 0 })).map((c) => c.value),
  ["0:00", "0:00"], "a measured zero is still a valid time");
const explanations = timingChips({ totalMs: 1000, tookMs: 500 });
eq(explanations[0].getAttribute("title"),
  "From workflow execution start to completion, including loading and other nodes; queue waiting is excluded.",
  "total scope includes loading, not queue waiting");
eq(explanations[1].getAttribute("title"),
  "From the first detected sampling progress or preview to the saved result, including decoding, post-processing and saving; not sampling alone.",
  "render window is not described as sampling alone");

// One number on the bar, both clocks behind it, and the open one stays open
// while the numbers under it move.
{
  const times = timesDoor();
  times.paint({ totalMs: 134000, tookMs: 108000 });
  eq([times.door.textContent, times.door.hidden, times.panel.hidden], ["2:14", false, true], "the total, closed");
  fire(times.door, "click");
  eq([times.panel.hidden, times.door.getAttribute("aria-expanded")], [false, "true"], "a press opens both");
  times.paint({ totalMs: 135000, tookMs: 108000 });
  eq([times.door.textContent, times.panel.hidden], ["2:15", false], "a repaint keeps it open");
  fire(times.door, "click");
  eq(times.panel.hidden, true, "and a second press closes it");
  times.paint({ tookMs: 108000 });
  eq(times.door.textContent, "1:48", "the render's own time stands in for an unknown total");
  fire(times.door, "click");
  times.paint({});
  eq([times.door.hidden, times.panel.hidden], [true, true], "nothing measured, nothing drawn");
}

// Mount the real Stage and render a retained result. Its lifecycle/timestamp
// derivation is covered separately; here it must display the result's clocks.
let gallery = 0, restyle = 0, handoffs = 0;
const stage = new Stage({ nodeId: () => 7, onGallery: () => gallery++, onRestyle: () => restyle++,
  resultChips: () => [el("button", { text: "Use frame", onclick: () => handoffs++ })],
});
document.body.append(stage.root);
const result = {
  url: "/view?filename=lighting.mp4", name: "lighting.mp4", isImage: false,
  saved: { filename: "lighting.mp4", type: "output" },
  totalMs: 43384000, tookMs: 3600000, totalPending: false,
};
stage.state = "done";
stage.result = { ...result };
stage.render();
eq(stage.root.dataset.media, "video", "finished stage says which media it holds");
eq(stage.root.children, [stage.media, stage.rule, stage.readout], "the readout is a sibling of media");
const video = stage.media.querySelector("video");
truth(video, "finished stage has one video");
eq(stage.media.querySelectorAll(".mmc-stage-chip").length, 0, "no actions or clocks are inside media");
truth(stage.readout.classList.contains("mmc-stage-bare"), "a finished render's readout waits for the pointer");
eq(stage.readout.querySelectorAll(".mmc-stage-chip").length, 2, "no pills but the two clocks in the closed breakdown");
eq(stage.readout.children.map((n) => n.className),
  ["mmc-stage-bar mmc-stage-actions", "mmc-stage-times", "mmc-stage-bar mmc-stage-uses"], "tools, breakdown, hand-offs");
eq(stage.readout.children[1].hidden, true, "the breakdown starts closed");
eq(stage.readout.querySelectorAll(".mmc-stage-tool").map((n) => n.getAttribute("aria-label")),
  ["Gallery", "Download", "Restyle"], "every glyph is named");
eq(stage.readout.querySelector(".mmc-stage-time").textContent, "12:03:04", "the total is on the bar");
eq(clocks(stage.readout), chipSnapshot(timingChips(result)), "stage uses the shared timing rendering");
for (const attr of ["controls", "loop", "playsinline"]) eq(video.getAttribute(attr), "", `stage native ${attr}`);
eq(video.getAttribute("preload"), "metadata", "stage keeps native metadata preload");
truth(fire(video, "pointerdown").stopped, "scrubbing does not pan the canvas");
fire(video, "mouseenter"); eq(video.muted, false, "stage hover enables sound");
fire(video, "mouseleave"); eq(video.muted, true, "stage leaving mutes sound");
Object.assign(video, { currentTime: 12.75, paused: false });
for (const [language, expected] of languages) {
  locale = language;
  stage.renderReadout();
  eq(labels(stage.readout), expected, `${language} real Stage labels`);
  eq(stage.media.querySelector("video"), video, "clock refresh retains the same video element");
  eq([video.currentTime, video.paused], [12.75, false], "clock refresh preserves playback and seek position");
}
locale = "en";
stage.result.totalMs = null;
stage.result.tookMs = null;
stage.renderReadout();
eq(values(stage.readout), ["—", "—"], "unknown saved result clocks are not reconstructed as zero");
eq(stage.readout.querySelector(".mmc-stage-time").hidden, true, "and an unknown time takes no room on the bar");
for (const button of stage.readout.querySelectorAll("button")) {
  if (button.getAttribute("aria-label") !== "Download") fire(button, "click");
}
eq([gallery, restyle, handoffs], [1, 1, 1], "existing action callbacks remain available");
stage.result = { ...result, isImage: true, url: "/view?filename=lighting.png", name: "lighting.png" };
stage.render();
eq(stage.root.dataset.media, "image", "still media is distinguished from video");
truth(stage.media.querySelector("img"), "still keeps its image element");
truth(stage.readout.classList.contains("mmc-stage-bare"), "a still is as bare as a clip");
stage.state = "sampling";
stage.renderReadout();
eq(stage.readout.classList.contains("mmc-stage-bare"), false, "a running render keeps its readout up");
stage.state = "idle";
stage.render();
eq(stage.root.dataset.media, undefined, "idle state does not retain video styling");
stage.destroy();

// Exercise Fullscreen's actual private review methods without constructing the
// unrelated editor shell. Imports and import.meta.url resolve to the packed
// module; the export exists only in this in-memory source, never production.
const moduleUrl = pathToFileURL(path.join(process.cwd(), "web/creator/fullscreen.js"));
const source = readFileSync(moduleUrl, "utf8")
  .replace("class Fullscreen {", "export class Fullscreen {")
  .replace(/from "(\.[^"]+)"/g, (_, spec) => `from "${new URL(spec, moduleUrl).href}"`)
  .replaceAll("import.meta.url", JSON.stringify(moduleUrl.href));
const { Fullscreen } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
// Deterministic review repaint ticks, independent of a real one-second wait.
let nextTimer = 0;
const reviewTimers = new Map();
globalThis.setInterval = (fn, delay) => {
  const id = ++nextTimer;
  reviewTimers.set(id, { fn, delay });
  return id;
};
globalThis.clearInterval = (id) => reviewTimers.delete(id);
const tickReviews = () => { for (const { fn } of [...reviewTimers.values()]) fn(); };
const shell = Object.create(Fullscreen.prototype);
shell.dock = el("div");
document.body.append(shell.dock);
const tile = el("button");
document.body.append(tile);
shell.review(result, tile);
eq(reviewTimers.size, 0, "a finalized take needs no clock repaint timer");
const reviewCard = shell.reviewCard;
const reviewMedia = shell.reviewing.media;
const reviewReadout = reviewCard.querySelector(".mmc-stage-readout");
eq(reviewCard.dataset.media, "video", "take review uses the same video marker");
// The third child is the corner button that turns the take over to what made it.
eq(reviewCard.children.slice(0, 2), [reviewMedia, reviewReadout], "the review readout is separate from media");
eq(reviewCard.children.slice(2).map((node) => node.className), ["mmc-fs-flip"], "and the turner is all there is beside them");
truth(reviewReadout.classList.contains("mmc-stage-bare"), "a reviewed take is bare until pointed at");
truth(reviewReadout.children[0].children[0].classList.contains("mmc-fs-review-back"), "the way back leads its tools");
eq(reviewReadout.querySelector(".mmc-stage-time").textContent, "12:03:04", "and its own total closes them");
eq(clocks(reviewReadout), chipSnapshot(timingChips(result)), "review displays its result using shared timing chips");
for (const attr of ["autoplay", "controls", "loop", "playsinline"]) {
  eq(reviewMedia.getAttribute(attr), "", `review native ${attr}`);
}
eq(reviewMedia.getAttribute("preload"), "metadata", "review retains metadata preload");
eq(reviewMedia.muted, true, "review starts silent");
fire(reviewMedia, "mouseenter"); eq(reviewMedia.muted, false, "review hover enables sound");
fire(reviewMedia, "mouseleave"); eq(reviewMedia.muted, true, "review leaving mutes sound");
fire(shell.reviewLayer, "click", { target: reviewMedia });
eq(shell.reviewing.media, reviewMedia, "native media clicks do not close the review");
const reviewBack = reviewReadout.querySelector(".mmc-fs-review-back");
fire(reviewBack, "click");
await Promise.resolve();
eq(reviewMedia.paused, true, "closing review stops its video");
eq(shell.reviewing, null, "back action returns to the live stage");
eq(shell.dock.children.length, 0, "closed review layer is removed");

// A historical take without timing renders unknown even when the preceding one was measured.
shell.review(result, tile);
const nextTile = el("button");
document.body.append(nextTile);
shell.review({ url: "/view?filename=studio-lighting.mp4", name: "studio-lighting.mp4" }, nextTile);
eq(values(shell.reviewCard), ["—", "—"], "historical review does not borrow another take's clocks");
shell.review({ ...result }, nextTile);
await Promise.resolve();
eq(shell.reviewing, null, "pressing the current take toggles review off");

for (const [language, expected] of languages) {
  locale = language;
  shell.review(result, tile);
  eq(labels(shell.reviewCard), expected, `${language} real review labels`);
  shell.endReview({ animate: false });
  await Promise.resolve();
}

// A retired result can still be waiting for workflow completion. The Stage
// mutates that same result object; review repaints clocks without rebuilding
// the action group, card, or playing media, then stops after the terminal tick.
locale = "en";
const pendingResult = { ...result, totalMs: 1000, tookMs: 3000, totalPending: true };
shell.review(pendingResult, tile);
eq(reviewTimers.size, 1, "a pending reviewed take gets one repaint timer");
eq([...reviewTimers.values()][0].delay, 1000, "review clocks refresh once per second");
const pendingCard = shell.reviewCard;
const pendingMedia = shell.reviewing.media;
const pendingActions = pendingCard.querySelector(".mmc-stage-actions");
const pendingClocks = pendingCard.querySelector(".mmc-stage-times");
Object.assign(pendingMedia, { currentTime: 6.25, paused: false });
truth(clocks(pendingCard)[0].title.includes("The workflow is still running."), "review explains the pending total");
pendingResult.totalMs = 7000;
tickReviews();
eq(values(pendingCard), ["0:07", "0:03"], "pending tick reads updated timing from the same result");
eq(shell.reviewCard, pendingCard, "clock refresh keeps the review card");
eq(shell.reviewing.media, pendingMedia, "clock refresh keeps the review video");
eq([pendingMedia.currentTime, pendingMedia.paused], [6.25, false], "clock refresh preserves review playback position");
eq(pendingCard.querySelector(".mmc-stage-actions"), pendingActions, "clock refresh leaves action callbacks intact");
eq(pendingCard.querySelector(".mmc-stage-times"), pendingClocks, "clock refresh only replaces clock chips");
eq(reviewTimers.size, 1, "pending tick does not accumulate timers");
pendingResult.totalMs = 9000;
pendingResult.totalPending = false;
tickReviews();
eq(values(pendingCard), ["0:09", "0:03"], "terminal tick paints the final total");
eq(clocks(pendingCard)[0].title.includes("The workflow is still running."), false, "terminal tick removes the pending note");
eq(reviewTimers.size, 0, "terminal repaint stops its timer");
eq([pendingMedia.currentTime, pendingMedia.paused], [6.25, false], "terminal repaint still does not restart video");
shell.endReview({ animate: false });
await Promise.resolve();

const stillPending = { ...result, totalMs: null, totalPending: true };
shell.review(stillPending, tile);
eq(reviewTimers.size, 1, "unknown pending total still has a repaint timer");
eq(values(shell.reviewCard)[0], "—", "unknown pending total stays unavailable until measured");
const oldTimer = [...reviewTimers.keys()][0];
shell.review({ ...stillPending }, nextTile);
eq(reviewTimers.has(oldTimer), false, "switching takes clears the old review timer");
eq(reviewTimers.size, 1, "switching to another pending take leaves only its timer");
shell.endReview({ animate: false });
eq(reviewTimers.size, 0, "closing a pending review clears its timer immediately");
await Promise.resolve();
eq(shell.dock.children.length, 0, "all pending review layers are removed");
console.log(JSON.stringify({ checks }));
'''

with layout.pack(skip=["atlas"]) as target:
    # The DOM plus review scenarios exceed Windows' command-line size limit.
    # stdin runs the same packed modules without passing their source in argv.
    proc = subprocess.run(
        ["node", "--input-type=module"], input=DOM + SCRIPT,
        capture_output=True, text=True, cwd=target, timeout=60,
    )
    if proc.returncode != 0:
        died(f"node failed:\n{proc.stderr}")
    got = json.loads(proc.stdout)

check("the real Stage/review readout checks ran", got["checks"] >= 100, True)
passed("stage and take-review readout structure, clocks, localization and playback preservation passed")
