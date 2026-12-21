"""The bench's viewer stands a `.splat` upright.

    python3 tests/test_splat_view.py

A splat is written in 3DGS's frame, Y down. `parseSplat` has to turn it half a
turn about X, positions and covariances both: turning only the points would
leave every gaussian leaning the wrong way.

Skips itself if node is not installed.
"""

import numpy as np

import layout

layout.skip_without_node()

splat = layout.load("outputs", "splat").splat

from harness import check, passed

SCRIPT = """
const { parseSplat } = await import("./web/creator/splatview.js");
const bytes = Uint8Array.from(JSON.parse(process.argv[1]));
const { data, positions } = parseSplat(bytes.buffer);
console.log(JSON.stringify({ data: [...data.slice(0, 12)], positions: [...positions] }));
"""

# Components a byte holds exactly, so the comparison is not about rounding.
w, x, y, z = quat = np.array([0.5, 0.5, -0.5, 0.5]) @ np.diag([1.0, 0.5, 1.0, 0.25])
w, x, y, z = quat / np.linalg.norm(quat)
R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
              [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
              [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])
scale = np.array([0.5, 0.2, 0.05])
turn = np.diag([1.0, -1.0, -1.0])
sigma = turn @ R @ np.diag(scale ** 2) @ R.T @ turn
raw = splat.splat_bytes(np.array([[1.0, 2.0, 3.0]]), scale[None], np.array([[w, x, y, z]]),
                        np.ones((1, 1)), np.zeros((1, 1, 3)))

with layout.pack() as tree:
    got = layout.in_pack(SCRIPT, tree, list(raw))

check("the points turn half about X", got["positions"], [1, -2, -3])
check("the drawn centre is the sorted one", got["data"][:3], [1, -2, -3])
expected = [sigma[0, 0], sigma[0, 1], sigma[0, 2], sigma[1, 1], sigma[1, 2], sigma[2, 2]]
check("the covariance turns with them", bool(np.allclose(got["data"][4:10], expected, atol=5e-3)), True)

passed("splat viewer orientation")
