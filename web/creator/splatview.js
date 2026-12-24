// A gaussian splat on glass: the splat bench's viewer.
//
// three.js draws triangles, and a splat is not made of any. So this is its own
// small WebGL2 renderer, the one every splat viewer is: each gaussian a quad
// facing the camera, sized by its covariance projected to the screen (the EWA
// splatting step: J·W·Σ·Wᵀ·Jᵀ), shaded as a falloff, and blended back to front.
//
// **The sort is the whole cost**, and it is off the main thread. Blending is
// order-dependent, so every time the camera turns the gaussians have to be put
// in depth order again — two million of them for a High scene. A worker does
// it with a 16-bit counting sort (two passes over the array, no comparisons)
// and hands back an index buffer; the page keeps drawing the last order until
// the next arrives, which reads as the splat settling rather than stuttering.
//
// **The data lives in textures.** Centre and covariance in one float texture,
// three texels a gaussian; colour in a byte texture, one. Only the order
// changes per frame, so the only upload a turn costs is the index buffer — a
// quarter of what re-uploading the gaussians would be.
//
// What it reads is the bench's own `.splat` (`creator/splat.py`, `splat_bytes`):
// 32 bytes a gaussian, position and linear scale as float32, colour and
// opacity as bytes, rotation as four bytes w-first. Base colour only: the
// view-dependent part is in the `.ply`, for tools that render it.
//
// The file is in 3DGS's frame, Y down and Z ahead, as every splat is; it is
// turned half a turn about X as it is read, as ComfyUI's own 3D preview does,
// and from there on Y is up. An Object is turned around its middle; a Scene opens where its
// first camera stood, looking the way it looked, and turns around a point
// in front of it.
//
// **A splat being built is two snapshots, and where between them it is.** The
// trainer's gaussians keep their order (`creator/splatlive.py`), so the shader
// is given the last snapshot beside the new one and mixes: `feed` once every
// few seconds, and each gaussian walks from where it was to where it is. One
// that is suddenly far away did not travel, it was moved, and a streak across
// the scene would be a lie about it: it goes out and comes up in its new
// place. That shader reads twice the texels, so it is a program of its own and
// a finished splat never pays for it.

const BYTES = 32;
const TEXTURE_WIDTH = 4096;

const VERTEX = `precision highp float;
precision highp int;
uniform highp sampler2D u_data;
uniform lowp sampler2D u_colour;
uniform mat4 u_view;
uniform mat4 u_proj;
uniform vec2 u_focal;
uniform vec2 u_viewport;
in vec2 a_corner;
in uint a_index;
out vec4 v_colour;
out vec2 v_at;
#ifdef LIVE
uniform highp sampler2D u_was;
uniform lowp sampler2D u_wascolour;
uniform float u_mix;
uniform float u_leap;
uniform float u_tint;
#endif

ivec2 texel(uint i, int width) { return ivec2(int(i) % width, int(i) / width); }

void main() {
  int width = textureSize(u_data, 0).x;
  uint base = a_index * 3u;
  vec3 centre = texelFetch(u_data, texel(base, width), 0).xyz;
  vec4 c1 = texelFetch(u_data, texel(base + 1u, width), 0);
  vec4 c2 = texelFetch(u_data, texel(base + 2u, width), 0);
  int cw = textureSize(u_colour, 0).x;
  vec4 colour = texelFetch(u_colour, texel(a_index, cw), 0);
#ifdef LIVE
  vec3 place = texelFetch(u_was, texel(base, width), 0).xyz;
  vec4 w1 = texelFetch(u_was, texel(base + 1u, width), 0);
  vec4 w2 = texelFetch(u_was, texel(base + 2u, width), 0);
  vec4 before = texelFetch(u_wascolour, texel(a_index, cw), 0);
  if (distance(place, centre) > u_leap) {
    if (u_mix < 0.5) { centre = place; c1 = w1; c2 = w2; colour = before; }
    colour.a *= abs(2.0 * u_mix - 1.0);
  } else {
    // What was not there before is amber for a moment, then takes its colour.
    float fresh = before.a == 0.0 ? u_tint * (1.0 - u_mix) : 0.0;
    centre = mix(place, centre, u_mix);
    c1 = mix(w1, c1, u_mix);
    c2 = mix(w2, c2, u_mix);
    colour = mix(before, colour, u_mix);
    colour.rgb = mix(colour.rgb, vec3(0.94, 0.65, 0.24), fresh);
  }
#endif
  vec4 cam = u_view * vec4(centre, 1.0);
  vec4 clip = u_proj * cam;
  float bound = 1.2 * clip.w;
  if (cam.z > -0.0001 || clip.x < -bound || clip.x > bound || clip.y < -bound || clip.y > bound) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  mat3 sigma = mat3(c1.x, c1.y, c1.z,
                    c1.y, c1.w, c2.x,
                    c1.z, c2.x, c2.y);
  float z = -cam.z;
  // The Jacobian of the projection at this point, for a camera looking down -Z.
  mat3 J = mat3(u_focal.x / z, 0.0, 0.0,
                0.0, u_focal.y / z, 0.0,
                u_focal.x * cam.x / (z * z), u_focal.y * cam.y / (z * z), 0.0);
  mat3 T = J * mat3(u_view);
  mat3 cov = T * sigma * transpose(T);
  // A low-pass of about a pixel, so a gaussian smaller than one still covers one.
  float a = cov[0][0] + 0.3;
  float b = cov[0][1];
  float d = cov[1][1] + 0.3;
  float mid = 0.5 * (a + d);
  float radius = length(vec2(0.5 * (a - d), b));
  float major = mid + radius;
  float minor = max(mid - radius, 0.1);
  vec2 axis = abs(b) > 1e-6 ? normalize(vec2(b, major - a)) : (a >= d ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vec2 one = min(sqrt(2.0 * major), 1024.0) * axis;
  vec2 two = min(sqrt(2.0 * minor), 1024.0) * vec2(axis.y, -axis.x);
  v_colour = colour;
  v_at = a_corner;
  vec2 ndc = clip.xy / clip.w;
  gl_Position = vec4(ndc + (a_corner.x * one + a_corner.y * two) * 2.0 / u_viewport, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec4 v_colour;
in vec2 v_at;
out vec4 fragColour;
void main() {
  float power = -dot(v_at, v_at);
  if (power < -4.0) discard;
  float alpha = exp(power) * v_colour.a;
  if (alpha < 1.0 / 255.0) discard;
  fragColour = vec4(v_colour.rgb * alpha, alpha);
}`;

// The sorter, as source for a Blob worker: no separate file to serve, and
// nothing in it the page has to share.
const SORTER = `
let positions = null, count = 0, keys = null, counts = new Uint32Array(65536), starts = new Uint32Array(65536);
onmessage = (event) => {
  const message = event.data;
  if (message.positions) {
    positions = message.positions; count = positions.length / 3; keys = new Uint16Array(count);
    return;
  }
  if (!positions) return;
  const v = message.view;   // column-major 4x4: camera z = v[2]*x + v[6]*y + v[10]*z + v[14]
  let lo = Infinity, hi = -Infinity;
  const depth = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const z = v[2] * positions[3 * i] + v[6] * positions[3 * i + 1] + v[10] * positions[3 * i + 2] + v[14];
    depth[i] = z;
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  const scale = hi > lo ? 65535 / (hi - lo) : 0;
  counts.fill(0);
  for (let i = 0; i < count; i++) {
    const key = ((depth[i] - lo) * scale) | 0;
    keys[i] = key;
    counts[key]++;
  }
  // Ascending camera z is farthest first: what back-to-front blending wants.
  starts[0] = 0;
  for (let k = 1; k < 65536; k++) starts[k] = starts[k - 1] + counts[k - 1];
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[starts[keys[i]]++] = i;
  postMessage({ order, stamp: message.stamp }, [order.buffer]);
};`;

/** The 4x4 column-major matrices the shader and the sorter read. */
function lookAt(eye, target, up) {
  const f = normalize(sub(target, eye));
  const s = normalize(cross(f, up));
  const u = cross(s, f);
  return new Float32Array([
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -dot(s, eye), -dot(u, eye), dot(f, eye), 1,
  ]);
}

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/**
 * Parse a `.splat` buffer into what the GPU and the sorter hold, stood Y-up.
 * -> `{count, data (Float32Array, 12 floats a gaussian), colour (Uint8Array),
 *      positions (Float32Array)}`. Exported for the suite.
 */
export function parseSplat(buffer) {
  const into = room(buffer);
  into.fill(0, into.count);
  return into;
}

/** The same, a slice a frame: a snapshot lands while the stage is turning, and
 *  a hundred thousand gaussians at once is a turn that stutters. */
async function parseGently(buffer) {
  const into = room(buffer);
  for (let at = 0; at < into.count; at += 16384) {
    into.fill(at, Math.min(into.count, at + 16384));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return into;
}

function room(buffer) {
  const count = Math.floor(buffer.byteLength / BYTES);
  const floats = new Float32Array(buffer, 0, count * (BYTES / 4));
  const bytes = new Uint8Array(buffer, 0, count * BYTES);
  const rows = Math.ceil((count * 3) / TEXTURE_WIDTH);
  const data = new Float32Array(TEXTURE_WIDTH * Math.max(1, rows) * 4);
  const colourRows = Math.ceil(count / TEXTURE_WIDTH);
  const colour = new Uint8Array(TEXTURE_WIDTH * Math.max(1, colourRows) * 4);
  const positions = new Float32Array(count * 3);
  const fill = (from, to) => { for (let i = from; i < to; i++) {
    const x = floats[8 * i], y = floats[8 * i + 1], z = floats[8 * i + 2];
    const sx = floats[8 * i + 3], sy = floats[8 * i + 4], sz = floats[8 * i + 5];
    let w = (bytes[32 * i + 28] - 128) / 128, qx = (bytes[32 * i + 29] - 128) / 128;
    let qy = (bytes[32 * i + 30] - 128) / 128, qz = (bytes[32 * i + 31] - 128) / 128;
    const n = Math.hypot(w, qx, qy, qz) || 1;
    w /= n; qx /= n; qy /= n; qz /= n;
    // R from the quaternion, then Σ = (R S)(R S)ᵀ.
    const r = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - w * qz), 2 * (qx * qz + w * qy),
      2 * (qx * qy + w * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - w * qx),
      2 * (qx * qz - w * qy), 2 * (qy * qz + w * qx), 1 - 2 * (qx * qx + qy * qy),
    ];
    const m = [r[0] * sx, r[1] * sy, r[2] * sz, r[3] * sx, r[4] * sy, r[5] * sz, r[6] * sx, r[7] * sy, r[8] * sz];
    const xx = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    const xy = m[0] * m[3] + m[1] * m[4] + m[2] * m[5];
    const xz = m[0] * m[6] + m[1] * m[7] + m[2] * m[8];
    const yy = m[3] * m[3] + m[4] * m[4] + m[5] * m[5];
    const yz = m[3] * m[6] + m[4] * m[7] + m[5] * m[8];
    const zz = m[6] * m[6] + m[7] * m[7] + m[8] * m[8];
    // Half a turn about X: (x, y, z) -> (x, -y, -z), and Σ's x-cross terms with it.
    data.set([x, -y, -z, 1, xx, -xy, -xz, yy, yz, zz, 0, 0], 12 * i);
    colour.set(bytes.subarray(32 * i + 24, 32 * i + 28), 4 * i);
    positions[3 * i] = x; positions[3 * i + 1] = -y; positions[3 * i + 2] = -z;
  } };
  return { count, data, colour, positions, fill };
}

/**
 * What the next snapshot starts from: the last one as far as it had got, and
 * past its end the new gaussians, in place and not there yet. Exported for the
 * suite. `last` is `{was, now}` or null; -> `{data, colour}`, sized as `next`.
 */
export function startFrom(last, mix, leap, next) {
  const data = next.data.slice(), colour = next.colour.slice();
  const shared = last ? Math.min(last.now.count, next.count) : 0;
  for (let i = shared; i < next.count; i++) colour[4 * i + 3] = 0;
  if (!shared) return { data, colour };
  const { was, now } = last;
  if (mix >= 1) {
    data.set(now.data.subarray(0, 12 * shared));
    colour.set(now.colour.subarray(0, 4 * shared));
    return { data, colour };
  }
  for (let i = 0; i < shared; i++) {
    const d = 12 * i, c = 4 * i;
    const far = Math.hypot(was.data[d] - now.data[d], was.data[d + 1] - now.data[d + 1], was.data[d + 2] - now.data[d + 2]) > leap;
    const k = far ? (mix < 0.5 ? 0 : 1) : mix;
    for (let j = 0; j < 12; j++) data[d + j] = was.data[d + j] + (now.data[d + j] - was.data[d + j]) * k;
    for (let j = 0; j < 4; j++) colour[c + j] = Math.round(was.colour[c + j] + (now.colour[c + j] - was.colour[c + j]) * k);
    if (far) colour[c + 3] = Math.round(colour[c + 3] * Math.abs(2 * mix - 1));
  }
  return { data, colour };
}

/**
 * Where to watch a scene being built from: outside the cameras that took it,
 * looking at what they looked at. All the way round when they went all the way
 * round; otherwise swinging in front of the side they saw, since from behind
 * it is the backs of walls. `cameras` as `creator/splatlive.py` sends them,
 * `ahead` the scene's typical distance from one. Exported for the suite.
 * -> `{target, yaw, pitch, distance, sway}`, `sway` null for a full turn.
 */
export function overlook(cameras, ahead) {
  const middle = (list) => list.slice().sort((p, q) => p - q)[Math.floor(list.length / 2)];
  const looked = cameras.map((c) => [c[0] + c[3] * ahead, c[1] + c[4] * ahead, c[2] + c[5] * ahead]);
  const target = [0, 1, 2].map((axis) => middle(looked.map((p) => p[axis])));
  const away = cameras.map((c) => Math.hypot(c[0] - target[0], c[1] - target[1], c[2] - target[2])).sort((p, q) => p - q);
  const distance = Math.max(ahead, away[Math.floor(away.length * 0.9)]) * 1.75;
  const angles = cameras.map((c) => Math.atan2(c[0] - target[0], c[2] - target[2])).sort((p, q) => p - q);
  let gap = 0, after = 0;
  angles.forEach((angle, i) => {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
    if (next - angle > gap) { gap = next - angle; after = next; }
  });
  const seen = 2 * Math.PI - gap;
  const round = gap < (2 * Math.PI) / 3;
  return { target, distance, pitch: 0.4, yaw: round ? angles[0] : after + seen / 2,
           sway: round ? null : Math.min(0.6, Math.max(0.2, seen / 2)) };
}

/** Where the bulk of a splat is: the median, and how far most of it reaches. */
function bulk(positions, count) {
  const step = Math.max(1, Math.floor(count / 20000));
  const xs = [], ys = [], zs = [];
  for (let i = 0; i < count; i += step) {
    xs.push(positions[3 * i]); ys.push(positions[3 * i + 1]); zs.push(positions[3 * i + 2]);
  }
  const median = (list) => list.slice().sort((p, q) => p - q)[Math.floor(list.length / 2)] ?? 0;
  const centre = [median(xs), median(ys), median(zs)];
  const reach = xs.map((x, k) => Math.hypot(x - centre[0], ys[k] - centre[1], zs[k] - centre[2]))
    .sort((p, q) => p - q);
  return { centre, reach: reach[Math.floor(reach.length * 0.9)] || 1 };
}

export class SplatView {
  constructor(host) {
    this.host = host;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "mmc-sp-canvas";
    host.append(this.canvas);
    const gl = this.canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: true, alpha: true });
    if (!gl) throw new Error("WebGL2 is not available in this browser");
    this.gl = gl;
    this.count = 0;
    this.orbit = { yaw: 0, pitch: 0.2, distance: 3, target: [0, 0, 0] };
    this.home = null;
    this.stamp = 0;
    this.live = null;       // {was, now, at, span, leap, tint} while a build is fed in
    this.turning = null;    // {sway, phase} while the view turns by itself
    this.gliding = null;    // {from, to, at, span} on its way to another view
    this.still = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.build();
    this.worker = new Worker(URL.createObjectURL(new Blob([SORTER], { type: "text/javascript" })));
    this.sorting = false;
    this.worker.onmessage = ({ data }) => {
      this.sorting = false;
      if (data.stamp !== this.loaded) {          // an order for a splat since replaced
        if (this.wantsSort) this.sort();
        return;
      }
      this.order = data.order;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.order, gl.DYNAMIC_DRAW);
      this.sortedFor = this.sortingFor;
      this.draw();
      if (this.wantsSort) this.sort();
    };
    this.bindControls();
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
  }

  build() {
    const gl = this.gl;
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const link = (defines) => {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, `#version 300 es\n${defines}${VERTEX}`));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
      // One vertex array serves both programs, so both read it the same way.
      gl.bindAttribLocation(program, 0, "a_corner");
      gl.bindAttribLocation(program, 1, "a_index");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      const uniforms = Object.fromEntries(["u_data", "u_colour", "u_view", "u_proj", "u_focal", "u_viewport",
        "u_was", "u_wascolour", "u_mix", "u_leap", "u_tint"].map((name) => [name, gl.getUniformLocation(program, name)]));
      return { program, uniforms };
    };
    this.finished = link("");
    this.building = link("#define LIVE\n");
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-2, -2, 2, -2, 2, 2, -2, 2]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    this.dataTexture = gl.createTexture();
    this.colourTexture = gl.createTexture();
    this.wasTexture = gl.createTexture();
    this.wasColourTexture = gl.createTexture();
  }

  upload(texture, internal, type, pixels) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, TEXTURE_WIDTH, pixels.length / 4 / TEXTURE_WIDTH, 0, gl.RGBA, type, pixels);
  }

  /** Fetch and show a `.splat`. `onProgress(fraction)` while it downloads. */
  async load(url, { mode = "object", camera = null, glide = false, onProgress } = {}) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`the splat could not be fetched (${response.status})`);
    const total = Number(response.headers.get("Content-Length")) || 0;
    let buffer;
    if (response.body && total && onProgress) {
      const reader = response.body.getReader();
      const into = new Uint8Array(total);
      let at = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        into.set(value, at);
        at += value.length;
        onProgress(at / total);
      }
      buffer = into.buffer;
    } else {
      buffer = await response.arrayBuffer();
    }
    this.show(parseSplat(buffer), { mode, camera, glide });
  }

  /** `camera` is where a scene's first frame was taken from — `{eye, forward,
   *  distance}`, Y-up, as `creator/splat.py` records it — or null. `glide`
   *  goes there from wherever the build was being watched from. */
  show(parsed, { mode = "object", camera = null, glide = false } = {}) {
    const gl = this.gl;
    this.count = parsed.count;
    this.loaded = ++this.stamp;
    this.live = this.turning = this.gliding = null;
    this.upload(this.dataTexture, gl.RGBA32F, gl.FLOAT, parsed.data);
    this.upload(this.colourTexture, gl.RGBA8, gl.UNSIGNED_BYTE, parsed.colour);
    // An order to draw in until the first sort comes back.
    const identity = new Uint32Array(parsed.count);
    for (let i = 0; i < parsed.count; i++) identity[i] = i;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, identity, gl.DYNAMIC_DRAW);
    this.order = identity;
    this.worker.postMessage({ positions: parsed.positions });
    const { centre, reach } = bulk(parsed.positions, parsed.count);
    this.reach = reach;
    if (mode === "scene" && camera?.eye && camera?.forward) {
      // Where the first frame was taken from, looking the way it looked,
      // turning about a point the scene's typical distance in front of it.
      const forward = normalize(camera.forward);
      const ahead = Math.max(1e-3, Number(camera.distance) || reach);
      const back = scale3(forward, -1);
      this.home = {
        yaw: Math.atan2(back[0], back[2]), pitch: Math.asin(Math.max(-1, Math.min(1, back[1]))),
        distance: ahead, target: add(camera.eye, scale3(forward, ahead)),
      };
    } else if (mode === "scene") {
      const ahead = Math.max(0.1, Math.hypot(...centre));
      this.home = { yaw: 0, pitch: 0, distance: ahead, target: [0, 0, -ahead] };
    } else {
      this.home = { yaw: 0.6, pitch: 0.25, distance: reach * 2.6, target: centre };
    }
    if (glide) this.glide(this.home, 1800);
    else this.reset();
  }

  /**
   * The next snapshot of a build, as bytes. Moves there over `span`
   * milliseconds: how long the one after it is expected to take, so the splat
   * is always on its way somewhere. `tint` lights what is new in amber.
   * `frame` keeps the view on the splat's own bulk, for one nobody has said
   * where to look at.
   */
  async feed(buffer, { span = 1000, tint = true, frame = false } = {}) {
    const loaded = this.stamp;
    const next = await parseGently(buffer);
    // Cleared, disposed of or replaced by a finished splat in the meantime.
    if (loaded !== this.stamp || !this.worker || !next.count) return false;
    const gl = this.gl;
    const { centre, reach } = bulk(next.positions, next.count);
    const leap = reach * 0.12;
    const was = startFrom(this.live, this.mix(), this.live?.leap ?? leap, next);
    this.reach = reach;
    this.live = { was, now: next, at: performance.now(), span: this.still.matches ? 0 : span, leap, tint: tint ? 1 : 0 };
    this.upload(this.wasTexture, gl.RGBA32F, gl.FLOAT, was.data);
    this.upload(this.wasColourTexture, gl.RGBA8, gl.UNSIGNED_BYTE, was.colour);
    this.upload(this.dataTexture, gl.RGBA32F, gl.FLOAT, next.data);
    this.upload(this.colourTexture, gl.RGBA8, gl.UNSIGNED_BYTE, next.colour);
    // The order they were being drawn in, the new ones on the end, until the
    // sorter answers: starting over from none would flash at every snapshot.
    const order = new Uint32Array(next.count);
    let at = 0;
    for (const index of this.count ? this.order : []) if (index < next.count) order[at++] = index;
    for (let i = at; i < next.count; i++) order[i] = i;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
    this.order = order;
    this.worker.postMessage({ positions: next.positions });
    this.count = next.count;
    this.loaded = ++this.stamp;
    if (frame) {
      const first = !this.home;
      // Wider than a finished one opens: half of a build is a cloud with no edge.
      this.home = { yaw: this.orbit.yaw, pitch: 0.25, distance: reach * 3.6, target: centre };
      if (first) this.reset();
      else if (!this.touched) this.glide({ ...this.home, pitch: this.orbit.pitch }, span, true);
    }
    this.changed();
    return true;
  }

  /** How far the splat has got from the last snapshot to this one, 0 to 1. */
  mix() {
    if (!this.live) return 1;
    const { at, span } = this.live;
    return span ? Math.min(1, (performance.now() - at) / span) : 1;
  }

  /** Watch a scene being built from outside its cameras, turning slowly. */
  watch(cameras, ahead) {
    const { sway, ...home } = overlook(cameras, ahead);
    this.reach ??= ahead;
    this.home = home;
    this.reset();
    this.turn(sway);
  }

  /** Turn by itself: all the way round, or `sway` radians either way. */
  turn(sway = null) {
    this.turning = this.still.matches ? null : { sway, phase: 0 };
    this.draw();
  }

  /** Ease to `view`. The yaw takes the short way round, or is left alone. */
  glide(view, span, keepYaw = false) {
    const from = { ...this.orbit, target: [...this.orbit.target] };
    const to = { ...view, target: [...view.target] };
    const turn = to.yaw - from.yaw;
    to.yaw = from.yaw + Math.atan2(Math.sin(turn), Math.cos(turn));
    if (this.still.matches) { this.orbit = keepYaw ? { ...to, yaw: from.yaw } : to; this.changed(); return; }
    this.gliding = { from, to, at: performance.now(), span, keepYaw };
    this.draw();
  }

  /** Move the camera on by the time since the last frame. -> whether it moved. */
  advance() {
    const now = performance.now();
    const passed = Math.min(0.1, (now - (this.stepped ?? now)) / 1000);
    this.stepped = now;
    let moved = false;
    if (this.gliding) {
      const { from, to, at, span, keepYaw } = this.gliding;
      const t = Math.min(1, (now - at) / Math.max(1, span)), e = t * t * (3 - 2 * t);
      const between = (a, b) => a + (b - a) * e;
      this.orbit = { yaw: keepYaw ? this.orbit.yaw : between(from.yaw, to.yaw), pitch: between(from.pitch, to.pitch),
                     distance: between(from.distance, to.distance), target: from.target.map((v, i) => between(v, to.target[i])) };
      if (t >= 1) this.gliding = null;
      moved = true;
    }
    if (this.turning && !this.dragging) {
      const { sway, phase } = this.turning;
      if (sway === null) this.orbit.yaw += 0.11 * passed;
      else {
        const next = phase + (0.11 / sway) * passed;
        this.orbit.yaw += sway * (Math.sin(next) - Math.sin(phase));
        this.turning.phase = next;
      }
      moved = true;
    }
    return moved;
  }

  clear() {
    this.live = this.turning = this.gliding = this.home = null;
    this.touched = false;
    this.count = 0;
    this.loaded = ++this.stamp;
    this.draw();
  }

  reset() {
    if (!this.home) return;
    this.gliding = null;
    this.touched = false;
    this.orbit = { ...this.home, target: [...this.home.target] };
    this.changed();
  }

  // ---- the camera -------------------------------------------------------------

  eye() {
    const { yaw, pitch, distance, target } = this.orbit;
    const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    return add(target, scale3(back, distance));
  }

  matrices() {
    const width = this.canvas.width, height = this.canvas.height;
    const fovy = (50 * Math.PI) / 180;
    const near = Math.max(1e-4, this.orbit.distance * 0.01);
    const far = Math.max(near * 10, (this.orbit.distance + (this.reach ?? 1)) * 200);
    return {
      view: lookAt(this.eye(), this.orbit.target, [0, 1, 0]),
      proj: perspective(fovy, width / Math.max(1, height), near, far),
      focal: height / (2 * Math.tan(fovy / 2)),
    };
  }

  bindControls() {
    const canvas = this.canvas;
    let drag = null;
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      this.gliding = null;
      this.dragging = this.touched = true;
      drag = { x: event.clientX, y: event.clientY, pan: event.button !== 0 || event.shiftKey };
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      drag.x = event.clientX; drag.y = event.clientY;
      if (drag.pan) {
        // Slide the pivot in the camera's own plane, at a rate that keeps the
        // point under the pointer under it.
        const { view } = this.matrices();
        const right = [view[0], view[4], view[8]], up = [view[1], view[5], view[9]];
        const per = (2 * this.orbit.distance * Math.tan((25 * Math.PI) / 180)) / Math.max(1, canvas.clientHeight);
        this.orbit.target = add(this.orbit.target, add(scale3(right, -dx * per), scale3(up, dy * per)));
      } else {
        this.orbit.yaw -= dx * 0.006;
        this.orbit.pitch = Math.max(-1.5, Math.min(1.5, this.orbit.pitch + dy * 0.006));
      }
      this.changed();
    });
    const end = () => { drag = null; this.dragging = false; this.draw(); };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.gliding = null;
      this.touched = true;
      this.orbit.distance = Math.max(1e-3, this.orbit.distance * Math.exp(event.deltaY * 0.0012));
      this.changed();
    }, { passive: false });
    canvas.addEventListener("dblclick", () => this.reset());
  }

  resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(this.host.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.host.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.draw();
  }

  changed() {
    this.draw();
    this.sort();
  }

  sort() {
    if (!this.count) return;
    if (this.sorting) { this.wantsSort = true; return; }
    this.wantsSort = false;
    this.sorting = true;
    const { view } = this.matrices();
    this.sortingFor = view;
    this.worker.postMessage({ view, stamp: this.loaded });
  }

  draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.advance()) this.sort();
      this.paint();
      if (this.turning || this.gliding || this.mix() < 1 || this.over?.busy()) this.draw();
      else this.stepped = null;
    });
  }

  paint() {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const { view, proj, focal } = this.matrices();
    // What the room draws over and under the splat, from the same camera.
    this.over?.paint({ view, eye: this.eye(), distance: this.orbit.distance });
    if (!this.count) return;
    const { program, uniforms } = this.live ? this.building : this.finished;
    gl.useProgram(program);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const texture = (unit, name, held) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, held);
      gl.uniform1i(uniforms[name], unit);
    };
    texture(0, "u_data", this.dataTexture);
    texture(1, "u_colour", this.colourTexture);
    if (this.live) {
      texture(2, "u_was", this.wasTexture);
      texture(3, "u_wascolour", this.wasColourTexture);
      gl.uniform1f(uniforms.u_mix, this.mix());
      gl.uniform1f(uniforms.u_leap, this.live.leap);
      gl.uniform1f(uniforms.u_tint, this.live.tint);
    }
    gl.uniformMatrix4fv(uniforms.u_view, false, view);
    gl.uniformMatrix4fv(uniforms.u_proj, false, proj);
    gl.uniform2f(uniforms.u_focal, focal, focal);
    gl.uniform2f(uniforms.u_viewport, this.canvas.width, this.canvas.height);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.count);
    gl.bindVertexArray(null);
  }

  /** The glass as a PNG blob — for a still of the splat. */
  snapshot() {
    this.paint();
    return new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizer?.disconnect();
    this.worker?.terminate();
    this.worker = null;
    this.over = null;
    const gl = this.gl;
    gl.deleteTexture(this.dataTexture);
    gl.deleteTexture(this.colourTexture);
    gl.deleteTexture(this.wasTexture);
    gl.deleteTexture(this.wasColourTexture);
    gl.deleteBuffer(this.indexBuffer);
    gl.deleteProgram(this.finished.program);
    gl.deleteProgram(this.building.program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }
}
