"""The picker mounts for every kind of caller, including the ones with no slots.

The picker was written for reference buckets, where every pick is priced against
a maximum — nine images, three videos, twelve files. `options.capacity` answered
that, and `renderFoot` read it while mounting, unconditionally. So a caller with
no buckets to report did not get a modal with a missing readout: it got
`TypeError: this.options.capacity is not a function` out of `mount()`, and from
the user's side the button simply did nothing.

That caller now exists. A track on the sound lane is bounded by the length of the
piece, not by a slot, and inventing a bucket for it so the picker had something
to divide by would have been a control pretending to be a limit.

So both modes are mounted here. The bounded one is the ordinary path and the
unbounded one is the regression: it is easy to reach for `capacity` again while
adding a readout, and the failure is total and silent from Python's side.

    python3 tests/test_picker.py

Skips itself if node is not installed.
"""

import domshim
import layout
from harness import check, passed

layout.skip_without_node()

SCRIPT = domshim.DOM + """
import { openPicker, Picker } from "./web/creator/picker.js";

const find = (cls, node = document.body) => {
  if (node.className && String(node.className).split(" ").includes(cls)) return node;
  for (const kid of node.children ?? []) {
    const hit = find(cls, kid);
    if (hit) return hit;
  }
  return null;
};

const tabs = () => {
  const found = [];
  const walk = (node) => {
    if (node.className && String(node.className).split(" ").includes("mmc-tab")) {
      found.push(node.textContent);
    }
    for (const kid of node.children ?? []) walk(kid);
  };
  walk(document.body);
  return found;
};

function mount(options) {
  document.body.children.length = 0;
  try {
    openPicker(options);
    return { ok: true, slots: find("mmc-slots")?.textContent ?? null, tabs: tabs() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// ...and what the lane does with what comes back. `lay` is `add` without the
// modal, so the placement can be exercised without one: where a second file
// starts, what a trim does to the window, and what happens when the piece runs
// out before the picks do.
async function laid(picks, seconds) {
  const { SoundLane } = await import("./web/creator/soundlane.js");
  const piece = { family: "h3", segments: [{ prompt: "x", duration_s: seconds }] };
  const flashes = [];
  const lane = new SoundLane({
    read: () => piece, onCommit() {}, flash: (m) => flashes.push(m),
  });
  // The probe route does not exist here, so the file lengths are supplied the
  // way the picker's own trim would have.
  for (const pick of picks) lane.lengths.set(pick.path, pick.whole);
  await lane.lay(picks);
  return { sound: piece.sound, flashes };
}

const out = {
  // The sound lane's own call: no capacity, because there are no buckets.
  lane: mount({ kinds: ["audio", "video"], kind: "audio" }),
  // A reference caller, which prices every pick against its buckets.
  bucketed: mount({
    kinds: ["image", "video", "audio"], kind: "image",
    capacity: (kind) => ({ used: kind === "image" ? 2 : 0, max: 9, filesLeft: 10 }),
  }),
  // One pick only — the start/end frame path, which has never read capacity.
  single: mount({ kinds: ["image"], kind: "image", single: true }),
};
// A 12 s piece: two files laid end to end, the second trimmed before it arrived.
out.two = await laid([
  { path: "score.mp3", whole: 5 },
  { path: "vo.wav", whole: 30, trim: { start: 2, end: 6 } },
], 12);
// A 5 s piece and a four-minute album track: cut to what is left rather than
// refused, because that is what dropping one on a short piece means.
out.long = await laid([{ path: "album.flac", whole: 240 }], 5);
// ...and a second file with nowhere to go says so instead of landing at 0.
out.full = await laid([
  { path: "a.wav", whole: 30 },
  { path: "b.wav", whole: 30 },
], 5);

// Organize mode: a shift-click marks the run from the last cell clicked to
// this one, and never unmarks anything.
{
  document.body.children.length = 0;
  const picker = new Picker({ kinds: ["image"], kind: "image" }, () => {});
  picker.mount();
  picker.assets = ["a", "b", "c", "d", "e", "f"].map((n) => (
    { path: `${n}.png`, name: `${n}.png`, kind: "image", subfolder: "", mtime: 1 }));
  picker.setOrganize(true);
  const runs = {};
  const at = (i) => picker.assets[i];
  picker.markRun(at(3));                 // no anchor yet: a plain mark
  runs.noAnchor = [...picker.marked];
  picker.setOrganize(false); picker.setOrganize(true);
  picker.mark(at(1)); picker.markRun(at(4));
  runs.run = [...picker.marked];
  picker.markRun(at(0));                 // chained from the new anchor, additive
  runs.chained = [...picker.marked];
  picker.mark(at(2));                    // a plain click still unmarks one
  runs.unmarkedOne = [...picker.marked];
  picker.markRun(at(5));                 // runs never unmark
  runs.additive = [...picker.marked].sort();
  runs.foot = find("mmc-slots")?.textContent ?? null;
  out.runs = runs;
}

// Picking for real: the same runs, bounded by the slots, and Select all.
{
  const open = (options, names = ["a", "b", "c", "d", "e", "f"]) => {
    document.body.children.length = 0;
    const picker = new Picker({ kinds: ["image", "renders"], kind: "image", ...options }, () => {});
    picker.mount();
    picker.assets = names.map((n) => ({ path: `${n}.png`, name: `${n}.png`, kind: "image",
                                       subfolder: n < "d" ? "one" : "two", mtime: 1 }));
    picker.renderGrid();
    return picker;
  };
  const paths = (picker) => picker.selected.map((a) => a.path[0]).join("");
  const room = (max) => () => ({ used: 0, max, filesLeft: max });
  const picks = {};
  let p = open({ capacity: room(9) });
  p.toggle(p.assets[1]); p.toggleRun(p.assets[4]);
  picks.run = paths(p);
  p.toggleRun(p.assets[0]);
  picks.chained = paths(p);
  picks.noButton = find("mmc-all") === null;
  p = open({ capacity: room(3) });
  p.toggle(p.assets[4]); p.toggleRun(p.assets[0]);
  picks.bounded = paths(p);
  p = open({ single: true });
  p.toggle(p.assets[1]); p.toggleRun(p.assets[4]);
  picks.single = paths(p);
  p = open({ capacity: room(500), bulk: true });
  p.shelf = "one"; p.renderGrid();
  find("mmc-all").listeners.click[0]();
  picks.shelf = paths(p);
  picks.label = find("mmc-all").textContent;
  p.renders = [{ path: "x.png", name: "x", kind: "image", subfolder: "", mtime: 1 },
               { path: "y.mp4", name: "y", kind: "video", subfolder: "", mtime: 1 }];
  p.openView("renders", "image"); p.renderGrid();
  find("mmc-all").listeners.click[0]();
  picks.mixed = paths(p);
  out.picks = picks;
}

// The pre-stage's gallery: every type is there to be looked at, and only a
// picture can be attached. It is opened through the pre-stage itself, so the
// types are the ones it really asks for.
{
  const { PreStageEditor } = await import("./web/creator/prestage.js");
  const view = Picker.prototype.view;
  const mountPicker = Picker.prototype.mount;
  let picker = null;
  const viewed = [];
  Picker.prototype.view = function (asset) { viewed.push(asset.path); };
  Picker.prototype.mount = function () { picker = this; return mountPicker.call(this); };
  document.body.children.length = 0;
  PreStageEditor.prototype.openGallery.call({ pickerAspect: () => null, plateSpec: () => null });
  // The first listing (stubbed empty) has to land before the rows are handed over.
  for (let n = 0; n < 10; n++) await new Promise((done) => setTimeout(done, 0));
  const row = (path, kind) => ({ path, name: path, kind, subfolder: "", mtime: 1 });
  picker.renders = [row("a.png", "image"), row("b.mp4", "video")];
  const opens = [picker.source(), picker.type()];
  picker.openView("renders", "all"); picker.renderGrid();
  const press = (path) => picker.cells.get(path).listeners.click[0]({});
  const still = { types: [picker.types("renders"), picker.types("inputs")], opens };
  press("b.mp4");
  still.clip = [picker.selected.length, [...viewed]];
  press("a.png");
  still.picture = [picker.selected.map((a) => a.path), viewed.length];
  press("a.png");
  picker.openView("renders", "video");
  still.foot = find("mmc-slots").textContent;
  Picker.prototype.view = view;
  Picker.prototype.mount = mountPicker;
  out.still = still;
}

// Where it was left. Three pages of clips and a few stills, in folders of their
// own, with one picker closed and the next opened from another caller.
{
  const { savePickerPrefs } = await import("./web/creator/api.js");
  savePickerPrefs({ favorites: [] });
  const settle = async () => { for (let n = 0; n < 10; n++) await new Promise((done) => setTimeout(done, 0)); };
  const clip = (n) => ({ path: `v/${n}.mp4 [output]`, name: `${n}.mp4`, kind: "video", subfolder: "v", mtime: 1000 + n });
  const still = (n) => ({ path: `s/${n}.png [output]`, name: `${n}.png`, kind: "image", subfolder: "s", mtime: 500 + n });
  const newestFirst = (rows) => rows.sort((a, b) => b.mtime - a.mtime);
  let disk = newestFirst([...Array.from({ length: 600 }, (_, n) => clip(n)), still(1), still(2)]);
  // The listing is stubbed empty, so the disk is handed over the way load does.
  const open = async (options) => {
    document.body.children.length = 0;
    const picker = new Picker(options, () => {});
    picker.mount();
    await settle();
    picker.renders = disk;
    picker.assets = [{ path: "in.png", name: "in.png", kind: "image", subfolder: "", mtime: 5 }];
    picker.openPlace(); picker.renderHead(); picker.renderShelves(); picker.renderGrid(); picker.drawNew();
    return picker;
  };
  const gallery = { kinds: ["renders", "image", "video", "audio"], kind: "renders", viewOnly: true };
  const at = (picker) => [picker.source(), picker.type(), picker.shelf, picker.page];
  const place = {};
  let p = await open(gallery);
  place.first = at(p);
  place.types = [p.types("renders"), p.types("inputs")];
  place.onlyClips = p.visible().every((a) => a.kind === "video");
  p.setShelf("v"); p.setPage(1);
  const held = p.gridRows[0].path;
  p.openView("renders", "image");
  place.stills = [...at(p), p.visible().length];
  p.setShelf("s");
  p.openView("renders", "video");
  place.back = at(p);
  p.close(null);
  // 300 renders later that file is a page further on.
  disk = newestFirst([...Array.from({ length: 300 }, (_, n) => clip(600 + n)), ...disk]);
  p = await open(gallery);
  place.reopened = [...at(p), p.gridRows.some((a) => a.path === held), p.pin?.path === held];
  place.fresh = [p.newButton.hidden, p.newButton.textContent];
  p.newest();
  place.newest = [p.page, p.newButton.hidden];
  p.setPage(2);
  p.close(null);
  // A search is not a place.
  p = await open(gallery);
  p.query = "nothing"; p.renderGrid(); p.close(null);
  p = await open(gallery);
  place.searched = p.page;
  p.close(null);
  // Attaching opens where the gallery was, on what the slot takes.
  p = await open({ kinds: ["image", "video", "audio", "renders"], kind: "image" });
  place.attach = at(p).slice(0, 2); p.close(null);
  p = await open({ kinds: ["image", "video", "audio", "renders"], kind: "image", asked: true });
  place.asked = at(p).slice(0, 3); p.close(null);
  p = await open({ kinds: ["image", "video", "audio", "renders"], kind: "audio", asked: true });
  place.sound = at(p).slice(0, 2); p.close(null);
  p = await open({ kinds: ["image", "renders"], kind: "image", single: true });
  place.stillSlot = [...at(p).slice(0, 2), p.types("renders")]; p.close(null);
  // ...and being made to look elsewhere does not move "last".
  p = await open(gallery);
  place.kept = at(p).slice(0, 2);
  p.foldSide();
  place.folded = [p.side.hidden, p.menuButton.hidden];
  p.close(null);
  p = await open(gallery);
  place.stillFolded = [p.side.hidden, p.menuButton.hidden];
  p.close(null);
  // A folder deleted since is not a place.
  disk = [still(1)];
  p = await open(gallery);
  place.gone = [p.shelf, p.page];
  p.close(null);
  out.place = place;
}
console.log(JSON.stringify(out));
"""

with layout.pack(skip=("atlas",)) as target:
    got = layout.in_pack(SCRIPT, target)

check("a caller with no buckets mounts at all", got["lane"]["ok"], True)
check("...on the source it asked for", got["lane"]["tabs"], ["Inputs"])
# The readout counts rather than prices. "0 / Infinity slots filled" is the
# failure this is guarding against as much as the throw is.
check("...and the readout invites a pick instead of naming a maximum",
      got["lane"]["slots"], "Pick as many as you like")

check("the pre-stage's gallery filters by every type, as the shot's does", got["still"]["types"],
      [["video", "image", "all"], ["image", "video", "audio", "all"]])
check("...and opens on the stills where nothing is remembered", got["still"]["opens"], ["renders", "image"])
check("...a clip pressed there opens and is not picked", got["still"]["clip"], [0, ["b.mp4"]])
check("...a picture is picked", got["still"]["picture"], [["a.png"], 1])
check("...and the clips are not counted against no slots", got["still"]["foot"], "Click a file to view it")

check("a bucketed caller still mounts", got["bucketed"]["ok"], True)
check("...and still prices its picks", got["bucketed"]["slots"], "2 / 9 slots filled")

check("the single-pick caller still mounts", got["single"]["ok"], True)
check("...and still asks for one", got["single"]["slots"], "Pick one")

# ---- organize mode: runs ----------------------------------------------------

runs = got["runs"]
check("a shift-click with nothing clicked before is a plain mark", runs["noAnchor"], ["d.png"])
check("a shift-click marks the run from the last click to this one",
      sorted(runs["run"]), ["b.png", "c.png", "d.png", "e.png"])
check("...and the next shift-click runs from where the last one ended",
      sorted(runs["chained"]), ["a.png", "b.png", "c.png", "d.png", "e.png"])
check("a plain click inside a run unmarks that one file",
      sorted(runs["unmarkedOne"]), ["a.png", "b.png", "d.png", "e.png"])
check("a run never unmarks — it fills the gap and reaches the end",
      runs["additive"], ["a.png", "b.png", "c.png", "d.png", "e.png", "f.png"])
check("the foot counts", runs["foot"], "6 marked")

# ---- picking: runs and Select all --------------------------------------------

picks = got["picks"]
check("a shift-click picks the run", picks["run"], "bcde")
check("...and the next one goes on from there", picks["chained"], "bcdea")
check("a run stops at the slots, from the end it started at", picks["bounded"], "edc")
check("a single pick stays single", picks["single"], "e")
check("Select all is only for who asked for it", picks["noButton"], True)
check("Select all takes the open folder", (picks["shelf"], picks["label"]), ("abc", "Select none"))
check("...and leaves clips out of a set of pictures", picks["mixed"], "x")

# ---- where it was left -------------------------------------------------------

place = got["place"]
check("the gallery opens on the clips, not on everything", place["first"], ["renders", "video", "all", 0])
check("...and nothing but clips is there", place["onlyClips"], True)
check("each source is cut into its own types", place["types"],
      [["video", "image", "all"], ["image", "video", "audio", "all"]])
check("the stills have a place of their own", place["stills"], ["renders", "image", "all", 0, 2])
check("going back lands where the clips were left", place["back"], ["renders", "video", "v", 1])
check("reopened, it is on the page that file is on now", place["reopened"],
      ["renders", "video", "v", 2, True, True])
check("...and says how many landed in front of it", place["fresh"], [False, "300 new — show the newest"])
check("...which is a press away", place["newest"], [0, True])
check("a search is not a place", place["searched"], 2)
check("attaching opens where you last were", place["attach"], ["renders", "video"])
check("a button that names a kind gets it, in the source last used", place["asked"], ["renders", "image", "s"])
check("...or where that kind is", place["sound"], ["inputs", "audio"])
check("a slot for a picture is offered no clips", place["stillSlot"], ["renders", "image", ["image"]])
check("...and leaves the last view alone", place["kept"], ["renders", "video"])
check("the folders fold into a menu", place["folded"], [True, False])
check("...and stay folded", place["stillFolded"], [True, False])
check("a folder that is gone is not opened on", place["gone"], ["all", 0])

# ---- and what the lane does with the picks -----------------------------------

two = got["two"]["sound"]
check("two files land end to end", [b["at_s"] for b in two], [0.0, 5.0])
check("...each keeping its own window into its file",
      [[b["in_s"], b["out_s"]] for b in two], [[0.0, 5.0], [2.0, 6.0]])
check("...and neither complains", got["two"]["flashes"], [])

# The cut is the interesting half: the block is the whole of a 5 s piece taken
# out of a 240 s file, so the out point moved and the in point did not.
#
# 5.167 and not 5: a piece is as long as its passes, and a pass is snapped to
# the family's frame grid — H3's nearest legal count to 5 s is 124 frames, which
# is 5.1667 s. The lane fills the piece it is actually on, not the one the
# duration pill rounds to.
long_ = got["long"]["sound"]
check("a file longer than the piece is cut, not refused", len(long_), 1)
check("...to exactly what the piece runs to",
      [long_[0]["in_s"], long_[0]["out_s"]], [0.0, round(124 / 24, 3)])

check("a file with nowhere to go is not laid", len(got["full"]["sound"]), 1)
check("...and says why", len(got["full"]["flashes"]), 1)
check("...naming the file it could not place",
      "b.wav" in (got["full"]["flashes"][0] or ""), True)

passed("the picker mounts bounded, unbounded and single, and the lane lays what comes back")
