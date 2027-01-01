"""Which video models are offered, where a family needs somebody else's pack.

A family names the pack in `capabilities.requires` and `/continuity/models`
serves that pack's status under the same name. `models.offeredFamilies` is the
one list the node's pill, the chat, its first run and Stagehand all read.
Checked against a probe family, so it holds whatever this install ships.

    python3 tests/test_offered_families.py

Skips itself if node is not installed.
"""

import copy
import json
import os
import re

import domshim
import layout
from harness import check, passed

layout.skip_without_node()

catalog = json.loads(layout.catalog_json())
# The families here that need nothing. One that does is out of this suite's
# answers either way, since nothing below says its pack is there.
waiting = [f["id"] for f in catalog["families"] if f["capabilities"].get("requires")]
catalog["video_families"] = [f for f in catalog["video_families"] if f not in waiting]
plain = list(catalog["video_families"])
probe = copy.deepcopy(next(f for f in catalog["families"] if f["id"] == "ltx25"))
probe.update(id="probe", label="Probe")
probe["capabilities"]["requires"] = "probe_pack"
probe["canvas"]["feathers"] = False
catalog["families"].append(probe)
catalog["video_families"].append("probe")

API = """
globalThis.__asked = 0;
export const api = {
  apiURL: (u) => u, addEventListener() {}, removeEventListener() {},
  async fetchApi(url) {
    let body = {};
    if (String(url) === "/continuity/models") {
      globalThis.__asked += 1;
      body = { files: {}, folders: {}, dtypes: ["default"], devices: [], ...globalThis.__status };
    } else if (String(url) === "/continuity/settings") body = { settings: {} };
    return { ok: true, status: 200, json: async () => body };
  },
  async getUserData() { return { status: 404, json: async () => null }; },
  async storeUserData() { return { status: 200 }; },
};
"""

SCRIPT = domshim.DOM + """
globalThis.__MMC_FAMILIES = JSON.parse(process.argv[1]);
globalThis.__status = JSON.parse(process.argv[2]);
const M = await import("./web/creator/models.js");
const S = await import("./web/creator/state.js");
const settle = () => new Promise((done) => setTimeout(done, 20));
const out = { before: M.offeredFamilies("h3") };
await settle();
out.asked = globalThis.__asked;
out.after = M.offeredFamilies("h3");
out.none = M.offeredFamilies();
out.inUse = M.offeredFamilies("probe");

// The piece keeps its family, and its settings with it, whatever is offered.
const blob = { version: 2, family: "probe", models: { dit: "x.safetensors" },
               segments: [{ prompt: "one" }] };
const kept = JSON.parse(S.serializeTimeline(S.parseTimeline(JSON.stringify(blob))));
out.kept = [kept.family, kept.models?.dit];

// A card added behind another on a family that blends nothing.
const added = S.continuingSegment(S.parseTimeline(JSON.stringify(blob)));
out.seam = [added.continue, added.continue_audio, added.feather ?? null];
const onLtx = S.continuingSegment({ family: "ltx25" });
out.ltxSeam = onLtx.feather;
console.log(JSON.stringify(out));
"""

with layout.pack(extra_stubs={"api.js": API}, skip=("atlas",)) as target:
    def ask(status, served=catalog):
        return layout.in_pack(SCRIPT, target, served, status)

    missing = ask({"probe_pack": {"ok": False, "reason": "not installed"}})
    ready = ask({"probe_pack": {"ok": True, "reason": ""}})
    silent = ask({})
    unneeded = copy.deepcopy(catalog)
    del unneeded["families"][-1]["capabilities"]["requires"]
    free = ask({}, unneeded)

check("before the listing arrives it is left out", ready["before"], plain)
check("...and asking for the list fetches it", ready["asked"], 1)
check("with its pack ready it is offered", ready["after"], [*plain, "probe"])
check("without the pack it is not", missing["after"], plain)
check("...nor where no piece is in hand", missing["none"], plain)
check("...nor where the server says nothing of it", silent["after"], plain)
check("a piece already on it still lists it", missing["inUse"], [*plain, "probe"])
check("...and keeps its family and files", missing["kept"], ["probe", "x.safetensors"])
check("a family that needs nothing is always offered", free["before"], [*plain, "probe"])
check("...and costs no request", free["asked"], 0)
check("a card added on a family without blends gets the classic seam",
      missing["seam"], [True, True, None])
check("...and LTX's is its medium width", missing["ltxSeam"], 17)

# The lists that offer a model all read the filtered one.
for name in ("chat.js", "chatsetup.js", "stagehand.js", "models.js"):
    with open(layout.js(name), encoding="utf-8") as handle:
        source = handle.read()
    check(f"{name} reads the filtered list", "offeredFamilies(" in source, True)
    check(f"{name} offers the unfiltered one nowhere",
          re.findall(r"options: S?\.?VIDEO_FAMILIES|VIDEO_FAMILIES\.map|S\.VIDEO_FAMILIES, \"model\"",
                     source), [])

passed("a family that needs a pack is offered only where the pack is")
