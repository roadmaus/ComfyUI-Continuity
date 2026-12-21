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

const BYTES = 32;
const TEXTURE_WIDTH = 4096;

const VERTEX = `#version 300 es
precision highp float;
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

ivec2 texel(uint i, int width) { return ivec2(int(i) % width, int(i) / width); }

void main() {
  int width = textureSize(u_data, 0).x;
  uint base = a_index * 3u;
  vec3 centre = texelFetch(u_data, texel(base, width), 0).xyz;
  vec4 c1 = texelFetch(u_data, texel(base + 1u, width), 0);
  vec4 c2 = texelFetch(u_data, texel(base + 2u, width), 0);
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
  int cw = textureSize(u_colour, 0).x;
  v_colour = texelFetch(u_colour, texel(a_index, cw), 0);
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
  const count = Math.floor(buffer.byteLength / BYTES);
  const floats = new Float32Array(buffer, 0, count * (BYTES / 4));
  const bytes = new Uint8Array(buffer, 0, count * BYTES);
  const rows = Math.ceil((count * 3) / TEXTURE_WIDTH);
  const data = new Float32Array(TEXTURE_WIDTH * Math.max(1, rows) * 4);
  const colourRows = Math.ceil(count / TEXTURE_WIDTH);
  const colour = new Uint8Array(TEXTURE_WIDTH * Math.max(1, colourRows) * 4);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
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
  }
  return { count, data, colour, positions };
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
    this.build();
    this.worker = new Worker(URL.createObjectURL(new Blob([SORTER], { type: "text/javascript" })));
    this.sorting = false;
    this.worker.onmessage = ({ data }) => {
      this.sorting = false;
      if (data.stamp !== this.loaded) return;   // an order for a splat since replaced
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
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    this.program = program;
    this.uniforms = Object.fromEntries(["u_data", "u_colour", "u_view", "u_proj", "u_focal", "u_viewport"]
      .map((name) => [name, gl.getUniformLocation(program, name)]));
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-2, -2, 2, -2, 2, 2, -2, 2]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "a_corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
    const index = gl.getAttribLocation(program, "a_index");
    gl.enableVertexAttribArray(index);
    gl.vertexAttribIPointer(index, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(index, 1);
    gl.bindVertexArray(null);
    this.dataTexture = gl.createTexture();
    this.colourTexture = gl.createTexture();
  }

  /** Fetch and show a `.splat`. `onProgress(fraction)` while it downloads. */
  async load(url, { mode = "object", camera = null, onProgress } = {}) {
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
    this.show(parseSplat(buffer), { mode, camera });
  }

  /** `camera` is where a scene's first frame was taken from — `{eye, forward,
   *  distance}`, Y-up, as `creator/splat.py` records it — or null. */
  show(parsed, { mode = "object", camera = null } = {}) {
    const gl = this.gl;
    this.count = parsed.count;
    this.loaded = ++this.stamp;
    const upload = (texture, format, internal, type, pixels, width) => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, pixels.length / 4 / width, 0, format, type, pixels);
    };
    upload(this.dataTexture, gl.RGBA, gl.RGBA32F, gl.FLOAT, parsed.data, TEXTURE_WIDTH);
    upload(this.colourTexture, gl.RGBA, gl.RGBA8, gl.UNSIGNED_BYTE, parsed.colour, TEXTURE_WIDTH);
    // An order to draw in until the first sort comes back.
    const identity = new Uint32Array(parsed.count);
    for (let i = 0; i < parsed.count; i++) identity[i] = i;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, identity, gl.DYNAMIC_DRAW);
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
    this.reset();
  }

  clear() {
    this.count = 0;
    this.loaded = ++this.stamp;
    this.draw();
  }

  reset() {
    if (!this.home) return;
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
    const end = () => { drag = null; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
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
      this.paint();
    });
  }

  paint() {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.count) return;
    const { view, proj, focal } = this.matrices();
    gl.useProgram(this.program);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.dataTexture);
    gl.uniform1i(this.uniforms.u_data, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.colourTexture);
    gl.uniform1i(this.uniforms.u_colour, 1);
    gl.uniformMatrix4fv(this.uniforms.u_view, false, view);
    gl.uniformMatrix4fv(this.uniforms.u_proj, false, proj);
    gl.uniform2f(this.uniforms.u_focal, focal, focal);
    gl.uniform2f(this.uniforms.u_viewport, this.canvas.width, this.canvas.height);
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
    const gl = this.gl;
    gl.deleteTexture(this.dataTexture);
    gl.deleteTexture(this.colourTexture);
    gl.deleteBuffer(this.indexBuffer);
    gl.deleteProgram(this.program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }
}
