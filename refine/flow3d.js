// Lightweight WebGL2 3D point-cloud & latent-cube renderer for FlowSplat local refinement.
// Positions are the recorded ones, in the flow's own box. Points move on straight lines between their recorded
// ends: the per-block positions in between swing about three to four times as far, which is hard to follow.
// Renders shaded anti-aliased 3D discs (instanced quads) + thin anti-aliased cube edges,
// matching the visual language of FlowSplat (#08090b, red/green dots).
// Includes a graceful Canvas2D fallback when WebGL2 is unavailable.

const BG = [8 / 255, 9 / 255, 11 / 255];
const RED = [0.94, 0.22, 0.23];
const GREEN = [0.47, 0.88, 0.50];

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
export const smoother = (v) => { v = clamp(v); return v * v * v * (v * (6 * v - 15) + 10); };
export const seg = (t, a, b, f = smooth) => f(clamp((t - a) / Math.max(b - a, 1e-6)));

const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};

function makeCamera({ pos, target, up = [0, -1, 0], fov = 34, near = 0.04, shift = [0, 0] }) {
  const z = v3.norm(v3.sub(target, pos));
  const x = v3.norm(v3.cross(z, up));
  const y = v3.cross(z, x);
  return { pos, x, y, z, f: 1 / Math.tan(fov * Math.PI / 360), near, shift };
}

function rndHash(i, a) {
  const x = Math.sin(i * 12.9898 + a * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Monotone cubic Hermite camera path (zero overshoot)
function makeCameraPath(keys) {
  const rows = keys.map(({ pos, target, up = [0, -1, 0], fov = 32, shift = [0, 0] }) => {
    const d = v3.sub(pos, target);
    const r = Math.max(v3.len(d), 1e-4);
    return [...target, d[0] / r, d[1] / r, d[2] / r, Math.log(r), ...up, Math.log(Math.tan(fov * Math.PI / 360)), shift[0], shift[1]];
  });
  const ts = keys.map((k) => k.t);
  const n = keys.length;
  const cols = rows[0].length;
  const slopes = Array.from({ length: cols }, (_, c) => {
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((rows[i + 1][c] - rows[i][c]) / (ts[i + 1] - ts[i]));
    return rows.map((_, i) => {
      if (i === 0 || i === n - 1) return 0;
      const a = d[i - 1], b = d[i];
      if (a * b <= 0) return 0;
      const h0 = ts[i] - ts[i - 1], h1 = ts[i + 1] - ts[i];
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      return (w1 + w2) / (w1 / a + w2 / b);
    });
  });
  return (t) => {
    t = clamp(t, ts[0], ts[n - 1]);
    let i = 0;
    while (i < n - 2 && t > ts[i + 1]) i++;
    const h = ts[i + 1] - ts[i];
    const s = (t - ts[i]) / h, s2 = s * s, s3 = s2 * s;
    const v = new Array(cols);
    for (let c = 0; c < cols; c++) {
      v[c] = (2 * s3 - 3 * s2 + 1) * rows[i][c]
        + (s3 - 2 * s2 + s) * h * slopes[c][i]
        + (3 * s2 - 2 * s3) * rows[i + 1][c]
        + (s3 - s2) * h * slopes[c][i + 1];
    }
    const target = [v[0], v[1], v[2]];
    const dir = v3.norm([v[3], v[4], v[5]]);
    const r = Math.exp(v[6]);
    return {
      target,
      pos: v3.add(target, v3.mul(dir, r)),
      up: v3.norm([v[7], v[8], v[9]]),
      fov: (360 / Math.PI) * Math.atan(Math.exp(v[10])),
      shift: [v[11], v[12]],
    };
  };
}

// Fast 2-pass 24-bit radix sort for back-to-front depth ordering
function radixSort(count, keys, ids, keys2, ids2, hist) {
  for (const shift of [0, 12]) {
    hist.fill(0);
    for (let i = 0; i < count; i++) hist[(keys[i] >>> shift) & 4095]++;
    let s = 0;
    for (let i = 0; i < 4096; i++) { const v = hist[i]; hist[i] = s; s += v; }
    for (let i = 0; i < count; i++) {
      const j = hist[(keys[i] >>> shift) & 4095]++;
      keys2[j] = keys[i];
      ids2[j] = ids[i];
    }
    let tk = keys; keys = keys2; keys2 = tk;
    let ti = ids; ids = ids2; ids2 = ti;
  }
  return ids;
}

// Calm animation timetable (seconds): invert -> sample 32x -> map back -> short cross-fade
export const TIMELINE = {
  invStart: 0.35,
  invEnd: 2.85,
  sampleStart: 2.85,
  sampleEnd: 5.35,
  fwdStart: 5.35,
  fwdEnd: 7.85,
  fadeStart: 7.85,
  duration: 8.4,
};

const fetchOk = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}`);
  return res;
};

const cache = new Map();
function cached(url, load) {
  if (!cache.has(url)) {
    const p = load();
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return cache.get(url);
}

export const loadManifest = (id) => cached(`data/${id}.json`, async () => (await fetchOk(`data/${id}.json`)).json());
const loadBuffer = (file) => cached(`data/${file}`, async () => (await fetchOk(`data/${file}`)).arrayBuffer());

function toCube(x, { a }) {
  const m = Math.max(1, Math.abs(x[0]), Math.abs(x[1]), Math.abs(x[2]));
  return v3.mul(x, (1 - (1 - a) / m) / m / a);
}

// 2nd and 98th percentiles per axis, and their middle
function extent(...sets) {
  const lo = [], hi = [];
  for (const axis of [0, 1, 2]) {
    const v = sets.flatMap((s) => Array.from({ length: s.length / 3 }, (_, i) => s[3 * i + axis])).sort((p, q) => p - q);
    lo.push(v[Math.floor(0.02 * (v.length - 1))]);
    hi.push(v[Math.ceil(0.98 * (v.length - 1))]);
  }
  return { lo, hi, mid: v3.mul(v3.add(lo, hi), 0.5), size: v3.sub(hi, lo) };
}

/** The closest camera of a family that keeps the points (2nd to 98th percentile) clear of the edges and the caption. */
function fitCamera(make, sets, aspect) {
  const points = sets.flatMap((s) => {
    const step = Math.max(1, Math.floor(s.length / 3 / 400));
    return Array.from({ length: Math.floor(s.length / 3 / step) }, (_, i) => [...s.subarray(3 * i * step, 3 * i * step + 3)]);
  });
  const { mid } = extent(...sets);
  let found;
  for (let d = 5; d <= 24; d += 0.25) {
    const cam = makeCamera(make(mid, d));
    const xs = [], ys = [];
    for (const p of points) {
      const e = v3.sub(p, cam.pos), z = v3.dot(e, cam.z);
      xs.push((v3.dot(e, cam.x) * cam.f) / z / aspect);
      ys.push((-v3.dot(e, cam.y) * cam.f) / z);
    }
    const range = (v) => {
      v.sort((p, q) => p - q);
      return [v[Math.floor(0.02 * (v.length - 1))], v[Math.ceil(0.98 * (v.length - 1))]];
    };
    const [x0, x1] = range(xs), [y0, y1] = range(ys);
    found = { ...make(mid, d), shift: [-(x0 + x1) / 2, 0.13 - (y0 + y1) / 2] };
    if (x1 - x0 < 1.5 && y1 - y0 < 1.15) break;
  }
  return found;
}

/** Decode a scene's animation points (scripts/pack_refine.py) and frame its cameras. */
export function loadFlow(m) {
  return cached(`decoded/${m.id}`, async () => {
    const buf = await loadBuffer(m.flow.file);
    const { half: S, base: nb } = m;
    const points = (offset, count) => Float32Array.from(new Int16Array(buf, offset, 3 * count), (v) => (v * S) / 32767);
    const basePos = points(m.flow.offsets.base, nb);
    const baseRgb = Float32Array.from(new Uint8Array(buf, m.flow.offsets.rgb, 3 * nb), (v) => v / 255);

    const edges = [];
    for (const a of [0, 1, 2]) {
      for (const u of [-S, S]) {
        for (const v of [-S, S]) {
          const p0 = [0, 0, 0], p1 = [0, 0, 0];
          p0[(a + 1) % 3] = p1[(a + 1) % 3] = u;
          p0[(a + 2) % 3] = p1[(a + 2) % 3] = v;
          p0[a] = -S;
          p1[a] = S;
          edges.push(...p0, ...p1);
        }
      }
    }

    // A camera around `target`: azimuth from straight in front of the scene, elevation, distance
    const around = (target, az, el, dist) => ({
      target,
      pos: v3.add(target, v3.mul([Math.sin(az) * Math.cos(el), -Math.sin(el), -Math.cos(az) * Math.cos(el)], dist)),
      up: [0, -1, 0],
      fov: 30,
      shift: [0, 0.05],
    });
    const eye = toCube(m.camera.c2w.slice(0, 3).map((r) => r[3]), m.contraction);
    const fit = (radius, share) => radius / (Math.tan((15 * Math.PI) / 180) * share);

    const regions = m.regions.map((r) => {
      const selected = points(r.flow.selected, r.selected);
      const selectedSample = points(r.flow.selectedSample, r.selected);
      const newPos = points(r.flow.new, r.drawn);
      const newSample = points(r.flow.newSample, r.drawn);
      const slot = new Int32Array(nb).fill(-1);
      const rows = new Uint16Array(buf, r.flow.rows, r.selected);
      rows.forEach((row, j) => { slot[row] = j; });
      // Doubling at an even rate from 1x to 32x
      const born = Float32Array.from({ length: r.drawn }, (_, k) => Math.log2(1 + (m.level - 1) * (k / r.drawn)) / Math.log2(m.level));
      // The scene view looks along the marking camera's line of sight, far enough out to keep the surroundings.
      const at = extent(selected);
      const [ax, ay, az] = v3.norm(v3.sub(eye, at.mid));
      const azimuth = Math.atan2(ax, -az), elevation = Math.asin(-ay);
      const sceneCam = around(at.mid, azimuth + 0.14, elevation + 0.12, clamp(fit(Math.max(at.size[0], at.size[1]) / 2, 0.5), 2.6, 7));
      // The latent view holds both the region and its base samples, from further round to show their depth.
      const latentCam = (aspect) => fitCamera((target, d) => around(target, 0.6, 0.3, d), [selected, selectedSample], aspect);
      return { rows, slot, selected, selectedSample, new: newPos, newSample, born, sceneCam, latentCam };
    });
    const centre = v3.mul(regions.reduce((s, r) => v3.add(s, r.sceneCam.target), [0, 0, 0]), 1 / regions.length);
    const [ex, ey, ez] = v3.norm(v3.sub(eye, centre));
    const middle = v3.mul(v3.add(centre, extent(basePos).mid), 0.5);
    const overview = around(middle, Math.atan2(ex, -ez) + 0.2, Math.asin(-ey) + 0.16, 9.5);
    return { nb, basePos, baseRgb, edges: new Float32Array(edges), regions, overview, box: S };
  });
}

export class FlowRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.ctx2d = null;
    this.scene = null;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.hist = new Uint32Array(4096);
    this._initGL();
  }

  _initGL() {
    let gl = null;
    try {
      gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    } catch {
      gl = null;
    }
    if (!gl) {
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }
    this.gl = gl;

    const compile = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${src}`);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const a = gl.getActiveUniform(p, i);
        u[a.name] = gl.getUniformLocation(p, a.name);
      }
      return { p, u };
    };

    // Shaded round discs
    this.discProg = compile(`
      uniform vec3 eye, cx, cy, cz;
      uniform vec4 frustum;
      uniform vec2 view, shift, fog;
      uniform float least, most;
      in vec4 at;
      in vec4 ink;
      out vec2 q;
      out vec4 c;
      out float px;
      void main() {
        vec3 e = at.xyz - eye;
        vec3 p = vec3(dot(e, cx), dot(e, cy), dot(e, cz));
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (p.z < frustum.z || ink.a < 0.004 || at.w <= 0.0) return;
        float r = at.w * frustum.y * view.y * 0.5 / p.z;
        float fade = min(1.0, r / least);
        px = clamp(r, least, most);
        vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
        q = corner * (px + 1.0);
        float fogAmt = fog.y * smoothstep(-1.2, 1.4, (p.z - fog.x) / 3.4);
        c = vec4(mix(ink.rgb, vec3(${BG[0].toFixed(4)}, ${BG[1].toFixed(4)}, ${BG[2].toFixed(4)}), fogAmt), ink.a * fade * fade);
        vec2 ndc = vec2(p.x, -p.y) * frustum.xy / p.z + shift;
        gl_Position = vec4(ndc + vec2(q.x, -q.y) / (view * 0.5), 0.0, 1.0);
      }
    `, `
      in vec2 q;
      in vec4 c;
      in float px;
      out vec4 o;
      void main() {
        float d = length(q);
        float a = clamp(px + 0.5 - d, 0.0, 1.0) * c.a;
        if (a < 0.002) discard;
        vec3 rgb = c.rgb * mix(1.0, 0.64, smoothstep(0.32, 1.0, length(q - vec2(-0.28, -0.34) * px) / (1.45 * px)));
        o = vec4(rgb * a, a);
      }
    `);

    // Thin anti-aliased 3D cube wireframe edges
    this.lineProg = compile(`
      uniform vec3 eye, cx, cy, cz;
      uniform vec4 frustum;
      uniform vec2 view, shift;
      uniform float width;
      in vec3 a, b;
      out float off;
      vec3 P(vec3 w) { vec3 e = w - eye; return vec3(dot(e, cx), dot(e, cy), dot(e, cz)); }
      void main() {
        vec3 p = P(a), q = P(b);
        float n = frustum.z;
        if (p.z < n && q.z < n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        if (p.z < n) p = mix(p, q, (n - p.z) / (q.z - p.z));
        else if (q.z < n) q = mix(q, p, (n - q.z) / (p.z - q.z));
        vec2 halfV = view * 0.5;
        vec2 s = p.xy / p.z * frustum.xy * halfV;
        vec2 t = q.xy / q.z * frustum.xy * halfV;
        vec2 dir = normalize(t - s + vec2(1e-6, 0.0));
        float w = width * 0.5 + 1.0;
        float side = float(gl_VertexID >> 1) * 2.0 - 1.0;
        vec2 pt = ((gl_VertexID & 1) == 0 ? s - dir * 0.5 : t + dir * 0.5) + vec2(-dir.y, dir.x) * side * w;
        off = side * w;
        gl_Position = vec4(vec2(pt.x, -pt.y) / halfV + shift, 0.0, 1.0);
      }
    `, `
      uniform vec4 color;
      uniform float width;
      in float off;
      out vec4 o;
      void main() {
        float a = color.a * clamp(width * 0.5 + 0.5 - abs(off), 0.0, 1.0);
        if (a < 0.002) discard;
        o = vec4(color.rgb * a, a);
      }
    `);

    // Buffers for discs
    this.discVao = gl.createVertexArray();
    this.discVbo = gl.createBuffer();
    gl.bindVertexArray(this.discVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.discVbo);
    const locAt = gl.getAttribLocation(this.discProg.p, 'at');
    const locInk = gl.getAttribLocation(this.discProg.p, 'ink');
    gl.enableVertexAttribArray(locAt);
    gl.vertexAttribPointer(locAt, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(locAt, 1);
    gl.enableVertexAttribArray(locInk);
    gl.vertexAttribPointer(locInk, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(locInk, 1);

    // Buffers for cube edges
    this.lineVao = gl.createVertexArray();
    this.lineVbo = gl.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    const locA = gl.getAttribLocation(this.lineProg.p, 'a');
    const locB = gl.getAttribLocation(this.lineProg.p, 'b');
    gl.enableVertexAttribArray(locA);
    gl.vertexAttribPointer(locA, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(locA, 1);
    gl.enableVertexAttribArray(locB);
    gl.vertexAttribPointer(locB, 3, gl.FLOAT, false, 24, 12);
    gl.vertexAttribDivisor(locB, 1);
    gl.bindVertexArray(null);
  }

  setScene(scene) {
    this.scene = scene;
    const n = scene.nb + Math.max(...scene.regions.map((r) => r.born.length));
    if (!this._pos || this._rad.length < n) {
      this._pos = new Float32Array(n * 3);
      this._rad = new Float32Array(n);
      this._col = new Float32Array(n * 4);
      this._depth = new Float32Array(n);
      this._keys = new Uint32Array(n);
      this._ids = new Uint32Array(n);
      this._keys2 = new Uint32Array(n);
      this._ids2 = new Uint32Array(n);
      this._packed = new Float32Array(n * 8);
      this._r1 = Float32Array.from({ length: n }, (_, i) => rndHash(i, 1));
      this._r2 = Float32Array.from({ length: n }, (_, i) => rndHash(i, 2));
    }
    if (this.gl) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.lineVbo);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, scene.edges, this.gl.STATIC_DRAW);
    }
    this.region = this.move = null;
    this.selectedMix = 0;
    this.path = null;
    this.camera = scene.overview;
  }

  /** Show a region (or none) in the scene, moving the camera there over `seconds`. */
  frame(region, seconds) {
    const to = region ? region.sceneCam : this.scene.overview;
    this.region = region;
    this.move = { t: 0, seconds, path: seconds > 0 ? makeCameraPath([{ t: 0, ...this.camera }, { t: seconds, ...to }]) : () => to };
  }

  /** The camera of one run of the animation, starting from wherever it is now. */
  start() {
    const { sceneCam } = this.region;
    const latentCam = this.region.latentCam(this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1));
    const T = TIMELINE;
    this.path = makeCameraPath([
      { t: 0, ...this.camera },
      { t: T.invEnd, ...latentCam },
      { t: T.sampleEnd, ...latentCam },
      { t: T.fwdEnd, ...sceneCam },
      { t: T.duration, ...sceneCam },
    ]);
    this.move = null;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(2, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return [w, h, dpr];
  }

  _applyOrbit(camCfg, yaw, pitch) {
    if (Math.abs(yaw) < 1e-4 && Math.abs(pitch) < 1e-4) return camCfg;
    const target = camCfg.target;
    const rel = v3.sub(camCfg.pos, target);
    const r = v3.len(rel);
    const baseCam = makeCamera(camCfg);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const back = v3.mul(baseCam.z, -1);
    const dir = v3.norm(
      v3.add(
        v3.add(v3.mul(back, cy * cp), v3.mul(baseCam.x, sy * cp)),
        v3.mul(baseCam.y, sp)
      )
    );
    return { ...camCfg, pos: v3.add(target, v3.mul(dir, r)) };
  }

  /** Draw the scene with the current region highlighted (`t` null, `dt` seconds since the last frame), or the
   *  animation at `t` seconds. */
  render(t, dt = 0) {
    const { scene, region } = this;
    if (!scene) return;
    const [W, H, dpr] = this.resize();
    const { nb, basePos, baseRgb } = scene;
    const pos = this._pos, rad = this._rad, col = this._col, r1 = this._r1, r2 = this._r2;
    const T = TIMELINE;
    const playing = t != null;

    if (playing) {
      this.camera = this.path(t);
      this.selectedMix = 1;
    } else {
      if (this.move) {
        this.move.t += dt;
        this.camera = this.move.path(this.move.t);
        if (this.move.t >= this.move.seconds) this.move = null;
      }
      const to = region ? 1 : 0;
      this.selectedMix += clamp(to - this.selectedMix, -dt / 0.3, dt / 0.3);
    }
    // Ease out any drag-orbit as the animation starts
    const orbit = playing ? 1 - seg(t, 0, 0.8) : 1;
    const camCfg = this._applyOrbit(this.camera, this.orbitYaw * orbit, clamp(this.orbitPitch, -0.55, 0.55) * orbit);
    const R = 0.00263 * v3.len(v3.sub(camCfg.pos, camCfg.target));

    // Staggered start, so the points do not move as one block
    const way = (start, end, i) => smoother(((t - start) / (end - start)) * 1.18 - 0.18 * r1[i]);
    const slot = region?.slot;
    const mix = this.selectedMix;
    // Large selections are drawn finer, so the new samples stay visible between them
    const fine = region ? clamp(Math.sqrt(600 / region.rows.length), 0.55, 1) : 1;
    const many = playing ? seg(t, T.sampleStart, T.sampleEnd) : 0;
    for (let i = 0; i < nb; i++) {
      const j = slot ? slot[i] : -1;
      const size = R * (0.85 + 0.3 * r2[i]);
      if (j < 0) {
        for (let c = 0; c < 3; c++) {
          const v = 0.1 + 0.9 * baseRgb[3 * i + c];
          pos[3 * i + c] = basePos[3 * i + c];
          col[4 * i + c] = lerp(v, 0.06 + 0.42 * v, mix);
        }
        col[4 * i + 3] = lerp(0.88, 0.4, mix);
        rad[i] = size;
        continue;
      }
      const e = !playing ? 1 : t < T.fwdStart ? 1 - way(T.invStart, T.invEnd, i) : way(T.fwdStart, T.fwdEnd, i);
      for (let c = 0; c < 3; c++) {
        pos[3 * i + c] = lerp(region.selectedSample[3 * j + c], region.selected[3 * j + c], e);
        col[4 * i + c] = lerp(0.1 + 0.9 * baseRgb[3 * i + c], RED[c], mix);
      }
      col[4 * i + 3] = 0.97;
      rad[i] = size * lerp(lerp(1, 1.5 * fine, mix), 1.15 * fine, many);
    }

    let count = nb;
    if (playing && t >= T.sampleStart) {
      const { born, new: end, newSample } = region;
      const forward = t >= T.fwdStart;
      count += born.length;
      for (let k = 0; k < born.length; k++) {
        const i = nb + k;
        const since = t - T.sampleStart - born[k] * (T.sampleEnd - T.sampleStart);
        if (since <= 0) {
          rad[i] = col[4 * i + 3] = 0;
          continue;
        }
        const pop = clamp(since / 0.28);
        const e = forward ? way(T.fwdStart, T.fwdEnd, i) : 0;
        for (let c = 0; c < 3; c++) {
          pos[3 * i + c] = lerp(newSample[3 * k + c], end[3 * k + c], e);
          col[4 * i + c] = GREEN[c];
        }
        col[4 * i + 3] = 0.92 * pop;
        rad[i] = R * (0.85 + 0.3 * r2[i]) * (0.62 + 0.85 * (1 - pop) * (1 - pop));
      }
    }

    const cam = makeCamera(camCfg);
    if (this.gl) this._renderGL(W, H, dpr, cam, count, 0.25, v3.dot(v3.sub(camCfg.target, cam.pos), cam.z));
    else if (this.ctx2d) this._render2D(W, H, cam, count, 0.25, scene.edges);
  }

  _renderGL(W, H, dpr, cam, count, boxAlpha, aim) {
    const gl = this.gl;
    const pos = this._pos, rad = this._rad, col = this._col;
    const depth = this._depth, keys = this._keys, ids = this._ids, keys2 = this._keys2, ids2 = this._ids2, packed = this._packed;

    const [zx, zy, zz] = cam.z;
    const off = v3.dot(cam.z, cam.pos);
    let lo = Infinity, hi = -Infinity;
    let visible = 0;

    for (let i = 0; i < count; i++) {
      if (col[4 * i + 3] < 0.005 || rad[i] <= 0) { depth[i] = -1e9; continue; }
      const d = pos[3 * i] * zx + pos[3 * i + 1] * zy + pos[3 * i + 2] * zz - off;
      depth[i] = d;
      if (d > cam.near) {
        if (d < lo) lo = d;
        if (d > hi) hi = d;
        visible++;
      }
    }

    gl.viewport(0, 0, W, H);
    gl.clearColor(BG[0], BG[1], BG[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const frustum = [cam.f * H / W, cam.f, cam.near, 400.0];

    // 1. Draw wireframe latent cube behind/with dots
    if (boxAlpha > 0.005) {
      const lp = this.lineProg;
      gl.useProgram(lp.p);
      gl.uniform3fv(lp.u.eye, cam.pos);
      gl.uniform3fv(lp.u.cx, cam.x);
      gl.uniform3fv(lp.u.cy, cam.y);
      gl.uniform3fv(lp.u.cz, cam.z);
      gl.uniform4fv(lp.u.frustum, frustum);
      gl.uniform2f(lp.u.view, W, H);
      gl.uniform2fv(lp.u.shift, cam.shift);
      gl.uniform4f(lp.u.color, 1.0, 1.0, 1.0, boxAlpha);
      gl.uniform1f(lp.u.width, 1.25 * dpr);
      gl.bindVertexArray(this.lineVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 12);
    }

    if (visible === 0) return;

    const range = Math.max(hi - lo, 1e-5);
    const scale = 16777215.0 / range;
    let nVis = 0;
    for (let i = 0; i < count; i++) {
      const d = depth[i];
      if (d > cam.near) {
        keys[nVis] = (hi - d) * scale; // far first
        ids[nVis] = i;
        nVis++;
      }
    }
    const order = radixSort(nVis, keys, ids, keys2, ids2, this.hist);

    for (let j = 0; j < nVis; j++) {
      const i = order[j];
      const o = 8 * j;
      packed[o] = pos[3 * i];
      packed[o + 1] = pos[3 * i + 1];
      packed[o + 2] = pos[3 * i + 2];
      packed[o + 3] = rad[i];
      packed[o + 4] = col[4 * i];
      packed[o + 5] = col[4 * i + 1];
      packed[o + 6] = col[4 * i + 2];
      packed[o + 7] = col[4 * i + 3];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.discVbo);
    gl.bufferData(gl.ARRAY_BUFFER, packed.subarray(0, nVis * 8), gl.DYNAMIC_DRAW);

    const dp = this.discProg;
    gl.useProgram(dp.p);
    gl.uniform3fv(dp.u.eye, cam.pos);
    gl.uniform3fv(dp.u.cx, cam.x);
    gl.uniform3fv(dp.u.cy, cam.y);
    gl.uniform3fv(dp.u.cz, cam.z);
    gl.uniform4fv(dp.u.frustum, frustum);
    gl.uniform2f(dp.u.view, W, H);
    gl.uniform2fv(dp.u.shift, cam.shift);
    gl.uniform2f(dp.u.fog, aim + 0.6, 0.30);
    gl.uniform1f(dp.u.least, 1.0 * dpr);
    gl.uniform1f(dp.u.most, 5.4 * dpr);
    gl.bindVertexArray(this.discVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nVis);
    gl.bindVertexArray(null);
  }

  _render2D(W, H, cam, count, boxAlpha, edges) {
    const ctx = this.ctx2d;
    ctx.fillStyle = '#08090b';
    ctx.fillRect(0, 0, W, H);
    const fx = cam.f * H / W, fy = cam.f;
    const proj = (x, y, z) => {
      const dx = x - cam.pos[0], dy = y - cam.pos[1], dz = z - cam.pos[2];
      const pz = dx * cam.z[0] + dy * cam.z[1] + dz * cam.z[2];
      if (pz < cam.near) return null;
      const px = dx * cam.x[0] + dy * cam.x[1] + dz * cam.x[2];
      const py = dx * cam.y[0] + dy * cam.y[1] + dz * cam.y[2];
      return [
        (0.5 + 0.5 * (px * fx / pz + cam.shift[0])) * W,
        (0.5 - 0.5 * (-py * fy / pz + cam.shift[1])) * H,
        pz,
      ];
    };
    if (boxAlpha > 0.01) {
      ctx.strokeStyle = `rgba(255,255,255,${boxAlpha.toFixed(2)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let e = 0; e < 12; e++) {
        const a = proj(edges[6 * e], edges[6 * e + 1], edges[6 * e + 2]);
        const b = proj(edges[6 * e + 3], edges[6 * e + 4], edges[6 * e + 5]);
        if (a && b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      }
      ctx.stroke();
    }
    const pos = this._pos, rad = this._rad, col = this._col;
    const step = count > 8000 ? 3 : 1;
    for (let i = 0; i < count; i += step) {
      const a = col[4 * i + 3];
      if (a < 0.05 || rad[i] <= 0) continue;
      const p = proj(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      if (!p) continue;
      const r = clamp(rad[i] * fy * H * 0.5 / p[2], 1.0, 5.5);
      ctx.fillStyle = `rgba(${Math.round(col[4 * i] * 255)},${Math.round(col[4 * i + 1] * 255)},${Math.round(col[4 * i + 2] * 255)},${a.toFixed(2)})`;
      ctx.fillRect(p[0] - r * 0.5, p[1] - r * 0.5, r, r);
    }
  }
}
