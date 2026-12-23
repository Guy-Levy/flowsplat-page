// Real-time core-WebGL2 renderer for FlowSplat interactive intro.
// Zero float-FBO extensions required: works across desktop & mobile WebGL2.

export const BG = [8 / 255, 9 / 255, 11 / 255];

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (v) => {
  v = clamp(v);
  return v * v * (3 - 2 * v);
};
export const smoother = (v) => {
  v = clamp(v);
  return v * v * v * (v * (6 * v - 15) + 10);
};
export const seg = (t, a, b, f = smooth) => f(clamp((t - a) / (b - a)));

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)],
};

/** Build camera basis (OpenCV world: up = [0, -1, 0], +z forward). */
export function makeCamera({
  pos,
  target,
  up = [0, -1, 0],
  fov = 36,
  near = 0.05,
  far = 400,
  shift = [0, 0],
}) {
  const z = v3.norm(v3.sub(target, pos));
  const x = v3.norm(v3.cross(z, up));
  const y = v3.cross(z, x);
  const f = 1 / Math.tan((fov * Math.PI) / 360);
  return { pos, target, x, y, z, f, fov, near, far, shift };
}

/** Project a 3D world point to 2D CSS pixel coordinates (top-left origin), or null if behind camera. */
export function projectPoint(cam, p, cssW, cssH) {
  const ex = p[0] - cam.pos[0];
  const ey = p[1] - cam.pos[1];
  const ez = p[2] - cam.pos[2];
  const pz = ex * cam.z[0] + ey * cam.z[1] + ez * cam.z[2];
  if (pz <= cam.near) return null;
  const px = ex * cam.x[0] + ey * cam.x[1] + ez * cam.x[2];
  const py = ex * cam.y[0] + ey * cam.y[1] + ez * cam.y[2];
  const fx = cam.f * (cssH / cssW);
  const fy = cam.f;
  const ndcX = (px / pz) * fx + cam.shift[0];
  const ndcY = (-py / pz) * fy + cam.shift[1];
  return [(ndcX * 0.5 + 0.5) * cssW, (0.5 - ndcY * 0.5) * cssH, pz];
}

export function uncontractScalar(x, y, z) {
  const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) * 0.375;
  return m <= 0.375 ? 1.0 : (0.625 * 0.375) / (m * (1.0 - m));
}

function radixSort24(count, keys, ids, keys2, ids2, hist) {
  let kA = keys,
    kB = keys2,
    iA = ids,
    iB = ids2;
  for (let shift = 0; shift < 24; shift += 12) {
    hist.fill(0);
    for (let i = 0; i < count; i++) hist[(kA[i] >>> shift) & 4095]++;
    let s = 0;
    for (let i = 0; i < 4096; i++) {
      const v = hist[i];
      hist[i] = s;
      s += v;
    }
    for (let i = 0; i < count; i++) {
      const j = hist[(kA[i] >>> shift) & 4095]++;
      kB[j] = kA[i];
      iB[j] = iA[i];
    }
    let tmp = kA;
    kA = kB;
    kB = tmp;
    tmp = iA;
    iA = iB;
    iB = tmp;
  }
  return iA;
}

export function createRenderer(canvas, meta) {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  function makeProgram(vs, fs, label) {
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(
        s,
        `#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp usampler2D;\nprecision highp usampler2DArray;\n${src}`,
      );
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        throw new Error(`Shader ${label}: ${log}`);
      }
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`Link ${label}: ${gl.getProgramInfoLog(p)}`);
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name.replace('[0]', '')] = {
        loc: gl.getUniformLocation(p, info.name),
        type: info.type,
      };
    }
    return { p, u };
  }

  function bindUniforms(prog, vals) {
    gl.useProgram(prog.p);
    let texUnit = 0;
    for (const [k, v] of Object.entries(vals)) {
      const u = prog.u[k];
      if (!u) continue;
      const t = u.type;
      if (t === gl.SAMPLER_2D || t === gl.UNSIGNED_INT_SAMPLER_2D) {
        gl.activeTexture(gl.TEXTURE0 + texUnit);
        gl.bindTexture(gl.TEXTURE_2D, v);
        gl.uniform1i(u.loc, texUnit++);
      } else if (t === gl.UNSIGNED_INT_SAMPLER_2D_ARRAY) {
        gl.activeTexture(gl.TEXTURE0 + texUnit);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, v);
        gl.uniform1i(u.loc, texUnit++);
      } else if (t === gl.FLOAT) gl.uniform1f(u.loc, v);
      else if (t === gl.INT) gl.uniform1i(u.loc, v);
      else if (t === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v);
      else if (t === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v);
      else if (t === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v);
    }
  }

  // =========================================================================
  // 1. Flow Dots Program (GPU Catmull-Rom across 5 real flow stages + luminous halo)
  // =========================================================================
  const FLOW_TW = 512;
  const nFlow = meta.nFlow;
  const flowH = Math.ceil(nFlow / FLOW_TW);

  const progFlow = makeProgram(
    `
    uniform usampler2DArray flowPos; // (FLOW_TW, flowH, 6) RGBA16UI: xyz quantized + rnd
    uniform sampler2D flowTint;      // (FLOW_TW, flowH) RGBA8: rgb_ref + extra
    uniform vec3 eye, cx, cy, cz;
    uniform vec4 frustum;            // fx, fy, near, far
    uniform vec2 view, shift;        // viewport px, ndc shift
    uniform float sMax, flowU, openAmount, colorMix, alpha, baseRadius, leastPx, mostPx;
    uniform float glowStrength, fogDist, fogStrength, time, pulsePhase;
    uniform int statesLoaded;        // 1 (cube only) or 6 (full flow)
    in uint index;
    out vec2 vQ;
    out vec4 vCol;
    out float vPx;
    out float vGlow;

    vec3 fetchState(ivec2 tc, int k) {
      uvec4 raw = texelFetch(flowPos, ivec3(tc, clamp(k, 0, statesLoaded - 1)), 0);
      return (vec3(raw.xyz) / 65535.0 * 2.0 - 1.0) * sMax;
    }

    vec3 uncontract(vec3 q) {
      const float a = 0.375;
      vec3 y = q * a;
      float m = max(max(abs(y.x), abs(y.y)), abs(y.z));
      return m <= a ? q : y * (1.0 - a) / (m * (1.0 - m));
    }

    vec3 bornRamp(vec3 p0) {
      // Iconic FlowSplat cyan/blue -> aqua -> warm gold gradient from film.js
      float u = clamp(0.5 - 0.5 * (0.85 * p0.y + 0.35 * p0.x) / 2.9, 0.0, 1.0) * 2.999;
      int k = int(floor(u));
      float f = u - float(k);
      vec3 c0 = vec3(0.34, 0.53, 0.96);
      vec3 c1 = vec3(0.32, 0.78, 0.89);
      vec3 c2 = vec3(0.45, 0.89, 0.76);
      vec3 c3 = vec3(0.95, 0.87, 0.54);
      if (k == 0) return mix(c0, c1, f);
      if (k == 1) return mix(c1, c2, f);
      return mix(c2, c3, f);
    }

    void main() {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      if (alpha <= 0.002) return;
      int idx = int(index);
      ivec2 tc = ivec2(idx & 511, idx >> 9);
      uvec4 raw0 = texelFetch(flowPos, ivec3(tc, 0), 0);
      vec3 p0 = (vec3(raw0.xyz) / 65535.0 * 2.0 - 1.0) * sMax;
      float r1 = float(raw0.w & 255u) / 255.0;
      float r2 = float((raw0.w >> 8u) & 255u) / 255.0;

      vec3 w = p0;
      if (statesLoaded > 1 && flowU > 0.0) {
        // Staggered non-linear pacing across 5 flow blocks (matching film.js)
        float p = clamp(flowU * 1.06 - 0.06 * r1, 0.0, 1.0);
        float sm = p * p * (3.0 - 2.0 * p);
        float e = 5.0 * (1.0 - pow(1.0 - mix(p, sm, 0.8), 1.9));
        int k = min(4, int(floor(e)));
        float f = e - float(k);
        float f2 = f * f, f3 = f2 * f;
        vec3 q0 = fetchState(tc, k - 1);
        vec3 q1 = fetchState(tc, k);
        vec3 q2 = fetchState(tc, k + 1);
        vec3 q3 = fetchState(tc, k + 2);
        vec3 m1 = 0.5 * (q2 - q0);
        vec3 m2 = 0.5 * (q3 - q1);
        w = (2.0 * f3 - 3.0 * f2 + 1.0) * q1
          + (f3 - 2.0 * f2 + f) * m1
          + (3.0 * f2 - 2.0 * f3) * q2
          + (f3 - f2) * m2;
      }

      if (openAmount > 0.0) {
        w = mix(w, uncontract(w), openAmount);
      }

      vec3 rel = w - eye;
      vec3 cp = vec3(dot(rel, cx), dot(rel, cy), dot(rel, cz));
      if (cp.z < frustum.z) return;

      float worldR = baseRadius * (0.82 + 0.36 * r2);
      float rPx = worldR * frustum.y * view.y * 0.5 / cp.z;
      float fade = min(1.0, rPx / max(leastPx, 0.5));
      vPx = clamp(rPx, leastPx, mostPx);

      // Subtle living shimmer & conditioning wave across the cube
      vec3 born = bornRamp(p0);
      vec3 tint = texelFetch(flowTint, tc, 0).rgb;
      tint = 0.08 + 0.92 * tint; // lift shadows cleanly against #08090b
      vec3 col = mix(born, tint, colorMix);

      // Conditioning wave ripple sweeping left->right across cube when normalizing flow pulses
      if (pulsePhase > 0.0) {
        float xNorm = (p0.x / sMax) * 0.5 + 0.5;
        float wave = exp(-pow((xNorm - fract(pulsePhase)) * 5.2, 2.0)) * (1.0 - colorMix * 0.7);
        col += vec3(0.24, 0.42, 0.52) * wave * 0.65;
        vPx *= 1.0 + 0.22 * wave;
      }

      // Subtle sparkling depth luminescence for the hero cube
      float breath = 0.94 + 0.06 * sin(time * 1.4 + r1 * 6.2831 + p0.y * 1.3);
      col *= mix(1.0, breath * 1.08, glowStrength);

      // Atmospheric depth fog (front bright, back softly recedes into #08090b)
      float fog = fogStrength * smoothstep(-1.0, 1.0, (cp.z - fogDist) / 4.2);
      col = mix(col, vec3(0.031, 0.035, 0.043), fog);

      vGlow = glowStrength;
      vCol = vec4(col, alpha * fade * fade * 0.96);

      // Expand quad slightly when luminous glow aura is active
      float pad = mix(1.0, 2.2, glowStrength);
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
      vQ = corner * (vPx * pad + 1.0);
      vec2 ndc = vec2(cp.x, -cp.y) * frustum.xy / cp.z + shift;
      gl_Position = vec4(ndc + vec2(vQ.x, -vQ.y) / (view * 0.5), 0.0, 1.0);
    }
    `,
    `
    in vec2 vQ;
    in vec4 vCol;
    in float vPx;
    in float vGlow;
    out vec4 o;
    void main() {
      float d = length(vQ);
      float coreA = clamp(vPx + 0.55 - d, 0.0, 1.0);
      // Soft top-left 3D sphere shading on the crisp dot core
      vec3 lit = vCol.rgb * mix(1.08, 0.72, smoothstep(0.32, 1.0, length(vQ - vec2(-0.28, -0.32) * vPx) / (1.42 * vPx)));
      // Subtle luminous halo around hero cube dots
      float halo = vGlow * 0.28 * exp(-0.5 * pow(d / max(vPx * 1.25, 1.15), 2.0));
      float a = clamp(coreA * vCol.a + halo * vCol.a, 0.0, 1.0);
      if (a < 0.002) discard;
      vec3 rgb = mix(vCol.rgb * 1.18, lit, coreA);
      o = vec4(rgb * a, a);
    }
    `,
    'flowDots',
  );

  // =========================================================================
  // 2. Gaussian Splat Program (Core WebGL2, 10-10-10-2 quat, dot->splat wave)
  // =========================================================================
  const SPLAT_TW = 1024;
  const nTotal = meta.nTotal;
  const splatH = Math.ceil(nTotal / SPLAT_TW);

  const progSplat = makeProgram(
    `
    uniform usampler2D splatA;     // (1024, H) RGBA32UI
    uniform sampler2D splatColor;  // (1024, H) RGBA8
    uniform vec3 eye, cx, cy, cz;
    uniform vec4 frustum;          // fx, fy, near, far
    uniform vec2 view, shift;      // viewport px, ndc shift
    uniform float sMax, logScaleMin, logScaleMax;
    uniform float formWave, formWidth, lod1Alpha, dotSizePx, blurPx, alpha, clipAt, nearFade;
    uniform float waveGlow;        // cyan/gold activation shimmer at attribute-prediction front
    in uint index;
    out vec2 vR;
    out vec4 vC;

    vec3 uncontract(vec3 q) {
      const float a = 0.375;
      vec3 y = q * a;
      float m = max(max(abs(y.x), abs(y.y)), abs(y.z));
      return m <= a ? q : y * (1.0 - a) / (m * (1.0 - m));
    }

    vec4 unpackQuat(uint packed) {
      uint idx = packed & 3u;
      vec3 o = (vec3(
        float((packed >> 2u) & 1023u),
        float((packed >> 12u) & 1023u),
        float((packed >> 22u) & 1023u)
      ) / 1023.0 * 2.0 - 1.0) * 0.7071067811865476;
      float m = sqrt(max(0.0, 1.0 - dot(o, o)));
      if (idx == 0u) return vec4(m, o.x, o.y, o.z);
      if (idx == 1u) return vec4(o.x, m, o.y, o.z);
      if (idx == 2u) return vec4(o.x, o.y, m, o.z);
      return vec4(o.x, o.y, o.z, m);
    }

    void main() {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      if (alpha <= 0.002) return;
      int idx = int(index);
      ivec2 tc = ivec2(idx & 1023, idx >> 10);
      uvec4 raw = texelFetch(splatA, tc, 0);

      // Unpack cube pos -> world pos
      vec3 qPos = vec3(
        float(raw.r & 65535u),
        float((raw.r >> 16u) & 65535u),
        float(raw.g & 65535u)
      ) / 65535.0 * 2.0 - 1.0;
      vec3 wPos = uncontract(qPos * sMax);

      vec3 rel = wPos - eye;
      vec3 cp = vec3(dot(rel, cx), dot(rel, cy), dot(rel, cz));
      if (cp.z < frustum.z) return;

      // Unpack scales, opacity, delay, tier
      vec3 ls = vec3(
        float((raw.g >> 16u) & 255u),
        float((raw.g >> 24u) & 255u),
        float(raw.b & 255u)
      ) / 255.0;
      vec3 sc = exp(mix(vec3(logScaleMin), vec3(logScaleMax), ls));
      float opa = float((raw.b >> 8u) & 255u) / 255.0;
      float delay = float((raw.b >> 16u) & 255u) / 255.0;
      float tier = float((raw.b >> 24u) & 255u); // 0 = lod0, 1 = lod1

      // Radial attribute-prediction morph m in [0..1]
      float m = smoothstep(0.0, 1.0, (formWave - delay) / max(formWidth, 0.02));
      float tierGain = tier > 0.5 ? (lod1Alpha * smoothstep(0.12, 0.72, m)) : 1.0;
      if (tierGain < 0.003) return;

      vec2 f = frustum.xy * view * 0.5;
      vec2 at = vec2(cp.x, cp.y) / cp.z * f;
      vec2 ndc = vec2(at.x, -at.y) / (view * 0.5) + shift;

      // Clip extreme off-screen splats smoothly
      vec2 off = abs(at) / (view * 0.5);
      float edgeFade = 1.0 - m * smoothstep(clipAt - 0.12, clipAt + 0.12, max(off.x, off.y));
      float nearF = smoothstep(frustum.z, frustum.z + nearFade, cp.z);

      // Quaternion -> scaled rotation columns M = [c0, c1, c2]
      vec4 q = unpackQuat(raw.a);
      float qw = q.x, qx = q.y, qy = q.z, qz = q.w;
      vec3 c0 = vec3(1.0 - 2.0 * (qy * qy + qz * qz), 2.0 * (qx * qy + qw * qz), 2.0 * (qx * qz - qw * qy)) * sc.x;
      vec3 c1 = vec3(2.0 * (qx * qy - qw * qz), 1.0 - 2.0 * (qx * qx + qz * qz), 2.0 * (qy * qz + qw * qx)) * sc.y;
      vec3 c2 = vec3(2.0 * (qx * qz + qw * qy), 2.0 * (qy * qz - qw * qx), 1.0 - 2.0 * (qx * qx + qy * qy)) * sc.z;

      // Screen-space Jacobian projection: cov2d = (M^T J)^T (M^T J)
      vec3 jx = (cx - cz * cp.x / cp.z) * f.x / cp.z;
      vec3 jy = (cy - cz * cp.y / cp.z) * f.y / cp.z;
      vec3 mjx = vec3(dot(c0, jx), dot(c1, jx), dot(c2, jx));
      vec3 mjy = vec3(dot(c0, jy), dot(c1, jy), dot(c2, jy));
      vec3 k = vec3(dot(mjx, mjx), dot(mjx, mjy), dot(mjy, mjy));

      // Blend isotropic dot variance -> anisotropic 3D Gaussian covariance
      float nearScale = clamp(2.1 / cp.z, 0.55, 2.2);
      float ds = max(dotSizePx * nearScale, 0.55);
      float m2 = m * m;
      k = k * m2 + vec3(blurPx * m, 0.0, blurPx * m) + vec3(ds * ds, 0.0, ds * ds) * (1.0 - m);

      vec4 colTex = texelFetch(splatColor, tc, 0);
      vec3 rgb = colTex.rgb;

      // Subtle luminous activation pulse right at the Point Transformer morph wavefront
      float front = sin(m * 3.14159265) * waveGlow * (1.0 - tier * 0.55);
      vec3 shimmerCol = mix(vec3(0.38, 0.78, 0.94), vec3(0.95, 0.87, 0.54), colTex.a);
      vec3 dotRgb = 0.08 + 0.92 * rgb;
      vec3 finalRgb = mix(dotRgb, rgb, smoothstep(0.0, 0.7, m)) + shimmerCol * front * 0.55;

      float dotA = 0.88 * smoothstep(0.05, 0.45, opa);
      float a = mix(dotA, opa, m) * alpha * tierGain * edgeFade * nearF;
      if (a < 0.003) return;

      float mid = 0.5 * (k.x + k.z);
      float rad = length(vec2(0.5 * (k.x - k.z), k.y));
      float l1 = mid + rad;
      float l2 = max(mid - rad, 0.06);
      vec2 v1 = rad < 1e-4 * mid
        ? vec2(1.0, 0.0)
        : (k.x >= k.z ? normalize(vec2(l1 - k.z, k.y)) : normalize(vec2(k.y, l1 - k.x)));
      vec2 s = min(sqrt(vec2(l1, l2)), vec2(view.x * 0.55));
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
      vR = corner * 3.0;
      vec2 px = vR.x * s.x * v1 + vR.y * s.y * vec2(-v1.y, v1.x);

      vec2 clipEdge = abs(ndc) * view * 0.5 - vec2(3.0 * s.x);
      if (clipEdge.x > view.x * 0.5 || clipEdge.y > view.y * 0.5) return;

      vC = vec4(finalRgb, a);
      gl_Position = vec4(ndc + vec2(px.x, -px.y) / (view * 0.5), 0.0, 1.0);
    }
    `,
    `
    in vec2 vR;
    in vec4 vC;
    out vec4 o;
    void main() {
      float q = dot(vR, vR);
      if (q > 9.0) discard;
      float a = vC.a * exp(-0.5 * q);
      o = vec4(vC.rgb * a, a);
    }
    `,
    'splat',
  );

  // =========================================================================
  // 3. Anti-aliased 3D Line Segments Program (cube wireframe and ellipsoid)
  // =========================================================================
  const progLine = makeProgram(
    `
    uniform vec3 eye, cx, cy, cz;
    uniform vec4 frustum;
    uniform vec2 view, shift;
    in vec3 aPos, bPos;
    in vec4 aCol, bCol;
    in float widthPx;
    out float vOff, vWidth;
    out vec4 vCol;

    vec3 toCam(vec3 w) {
      vec3 e = w - eye;
      return vec3(dot(e, cx), dot(e, cy), dot(e, cz));
    }

    void main() {
      vec3 p = toCam(aPos);
      vec3 q = toCam(bPos);
      float n = frustum.z;
      if (p.z < n && q.z < n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float tA = 0.0, tB = 1.0;
      if (p.z < n) { tA = (n - p.z) / (q.z - p.z); p = mix(p, q, tA); }
      else if (q.z < n) { tB = (n - q.z) / (p.z - q.z); q = mix(q, p, tB); }

      vec2 halfV = view * 0.5;
      vec2 s = p.xy / p.z * frustum.xy * halfV;
      vec2 t = q.xy / q.z * frustum.xy * halfV;
      vec2 dir = normalize(t - s + vec2(1e-6, 0.0));
      float w = widthPx * 0.5 + 1.0;
      float side = float(gl_VertexID >> 1) * 2.0 - 1.0;
      bool isEnd = (gl_VertexID & 1) == 1;
      vec2 at = (isEnd ? t + dir * 0.5 : s - dir * 0.5) + vec2(-dir.y, dir.x) * side * w;

      vOff = side * w;
      vWidth = widthPx;
      vCol = isEnd ? mix(bCol, aCol, 1.0 - tB) : mix(aCol, bCol, tA);
      gl_Position = vec4(vec2(at.x, -at.y) / halfV + shift, 0.0, 1.0);
    }
    `,
    `
    in float vOff, vWidth;
    in vec4 vCol;
    out vec4 o;
    void main() {
      float a = vCol.a * clamp(vWidth * 0.5 + 0.65 - abs(vOff), 0.0, 1.0);
      if (a < 0.002) discard;
      o = vec4(vCol.rgb * a, a);
    }
    `,
    'line',
  );

  // =========================================================================
  // GPU Textures & VAOs
  // =========================================================================
  // Flow Pos Array Texture: (512, flowH, 6) RGBA16UI
  const texFlowPos = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texFlowPos);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16UI, FLOW_TW, flowH, 6);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // Flow Tint Texture: (512, flowH) RGBA8
  const texFlowTint = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texFlowTint);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, FLOW_TW, flowH);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // Flow Dots VAO
  const flowVao = gl.createVertexArray();
  const flowOrderBuf = gl.createBuffer();
  gl.bindVertexArray(flowVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, flowOrderBuf);
  gl.bufferData(gl.ARRAY_BUFFER, nFlow * 4, gl.DYNAMIC_DRAW);
  const flowIdxLoc = gl.getAttribLocation(progFlow.p, 'index');
  gl.enableVertexAttribArray(flowIdxLoc);
  gl.vertexAttribIPointer(flowIdxLoc, 1, gl.UNSIGNED_INT, 0, 0);
  gl.vertexAttribDivisor(flowIdxLoc, 1);

  const splatIdxLoc = gl.getAttribLocation(progSplat.p, 'index');

  // Lines VAO (15 floats = 60 bytes per segment: aPos(3), bPos(3), aCol(4), bCol(4), widthPx(1))
  const lineVao = gl.createVertexArray();
  const lineBuf = gl.createBuffer();
  gl.bindVertexArray(lineVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
  for (const [name, size, off] of [
    ['aPos', 3, 0],
    ['bPos', 3, 12],
    ['aCol', 4, 24],
    ['bCol', 4, 40],
    ['widthPx', 1, 56],
  ]) {
    const loc = gl.getAttribLocation(progLine.p, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 60, off);
    gl.vertexAttribDivisor(loc, 1);
  }

  gl.bindVertexArray(null);

  // =========================================================================
  // CPU State for Progressive Loading & Fast Radix Sorting
  // =========================================================================
  const sMax = meta.sMax;
  let statesLoaded = 0;

  // CPU float positions for fast depth sorting (no gl.readPixels stalls!)
  // flowStatesCpu[0..5]: Float32Array(3 * nFlow) in cube space
  const flowStatesCpu = new Array(6).fill(null);
  const flowState5U16 = new Uint16Array(3 * nFlow);

  // Pre-allocated sort scratch buffers (shared across splat slots, zero GC churn!)
  const hist = new Uint32Array(4096);
  const fDepth = new Float32Array(nFlow);
  const fKeys = new Uint32Array(nFlow);
  const fKeys2 = new Uint32Array(nFlow);
  const fIds = new Uint32Array(nFlow);
  const fIds2 = new Uint32Array(nFlow);
  let flowLive = 0;
  let lastFlowSig = '';

  const buckets = new Uint32Array(65536);
  let sKeys = new Uint32Array(nTotal);
  let sIds = new Uint32Array(nTotal);
  let sIds2 = new Uint32Array(nTotal);

  function ensureSortScratch(cap) {
    if (sKeys.length < cap) {
      sKeys = new Uint32Array(cap);
      sIds = new Uint32Array(cap);
      sIds2 = new Uint32Array(cap);
    }
  }

  // Deterministic pseudo-random per point (for stagger + size jitter)
  const flowRnd = new Uint16Array(nFlow);
  for (let i = 0; i < nFlow; i++) {
    const h1 = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const h2 = Math.sin(i * 39.3468 + 11.135) * 43758.5453;
    const r1 = Math.floor((h1 - Math.floor(h1)) * 255) & 255;
    const r2 = Math.floor((h2 - Math.floor(h2)) * 255) & 255;
    flowRnd[i] = r1 | (r2 << 8);
  }

  // Reusable GPU/CPU splat set (slot 0 = default set; extra slots created only in review mode)
  const allSlots = [];
  function createSplatSlot(slotMeta) {
    const mNFlow = slotMeta.nFlow;
    const mNTotal = slotMeta.nTotal;
    const mSMax = slotMeta.sMax;
    const mSplatH = Math.ceil(mNTotal / SPLAT_TW);
    ensureSortScratch(mNTotal);

    const texA = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texA);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, SPLAT_TW, mSplatH);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const texC = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texC);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SPLAT_TW, mSplatH);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const vao = gl.createVertexArray();
    const orderBuf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, orderBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mNTotal * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(splatIdxLoc);
    gl.vertexAttribIPointer(splatIdxLoc, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(splatIdxLoc, 1);
    gl.bindVertexArray(null);

    const slot = {
      meta: slotMeta,
      nFlow: mNFlow,
      nTotal: mNTotal,
      sMax: mSMax,
      logScaleMin: slotMeta.logScaleMin,
      logScaleMax: slotMeta.logScaleMax,
      texSplatA: texA,
      texSplatColor: texC,
      splatVao: vao,
      splatOrderBuf: orderBuf,
      splatWorldPos: new Float32Array(3 * mNTotal),
      splatsLoaded: 0,
      splatLive: 0,
      lastSplatSig: '',
      cachedMinNdcX: 1,
      cachedMaxNdcX: -1,
      uploadLod0(buf, state5U16, updateTint = false) {
        const u8 = new Uint8Array(buf);
        const dv = new DataView(buf);
        const rows = Math.ceil(mNFlow / SPLAT_TW);
        const rawA = new Uint32Array(SPLAT_TW * rows * 4);
        const rawC = new Uint8Array(SPLAT_TW * rows * 4);
        const tintData = updateTint ? new Uint8Array(FLOW_TW * flowH * 4) : null;
        const scale = (2.0 * mSMax) / 65535.0;

        for (let i = 0; i < mNFlow; i++) {
          const bOff = i * 12;
          const qx = state5U16[3 * i];
          const qy = state5U16[3 * i + 1];
          const qz = state5U16[3 * i + 2];
          const quat = dv.getUint32(bOff, true);
          const sx = u8[bOff + 4];
          const sy = u8[bOff + 5];
          const sz = u8[bOff + 6];
          const opa = u8[bOff + 7];
          const r = u8[bOff + 8];
          const g = u8[bOff + 9];
          const b = u8[bOff + 10];
          const delay = u8[bOff + 11];

          rawA[4 * i] = qx | (qy << 16);
          rawA[4 * i + 1] = qz | (sx << 16) | (sy << 24);
          rawA[4 * i + 2] = sz | (opa << 8) | (delay << 16) | (0 << 24);
          rawA[4 * i + 3] = quat;

          rawC[4 * i] = r;
          rawC[4 * i + 1] = g;
          rawC[4 * i + 2] = b;
          rawC[4 * i + 3] = (i < flowRnd.length ? flowRnd[i] : i * 131) & 255;

          if (tintData) {
            tintData[4 * i] = r;
            tintData[4 * i + 1] = g;
            tintData[4 * i + 2] = b;
            tintData[4 * i + 3] = 255;
          }

          const cx = qx * scale - mSMax;
          const cy = qy * scale - mSMax;
          const cz = qz * scale - mSMax;
          const u = uncontractScalar(cx, cy, cz);
          slot.splatWorldPos[3 * i] = cx * u;
          slot.splatWorldPos[3 * i + 1] = cy * u;
          slot.splatWorldPos[3 * i + 2] = cz * u;
        }

        if (tintData) {
          gl.bindTexture(gl.TEXTURE_2D, texFlowTint);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FLOW_TW, flowH, gl.RGBA, gl.UNSIGNED_BYTE, tintData);
        }

        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPLAT_TW, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, rawA);

        gl.bindTexture(gl.TEXTURE_2D, texC);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPLAT_TW, rows, gl.RGBA, gl.UNSIGNED_BYTE, rawC);

        slot.splatsLoaded = Math.max(slot.splatsLoaded, mNFlow);
        slot.lastSplatSig = '';
      },
      uploadLod1(buf) {
        const start = slot.splatsLoaded;
        const u8 = new Uint8Array(buf);
        const dv = new DataView(buf);
        const n1 = buf.byteLength / 18;
        const startRow = start / SPLAT_TW;
        const rows = Math.ceil(n1 / SPLAT_TW);
        const rawA = new Uint32Array(SPLAT_TW * rows * 4);
        const rawC = new Uint8Array(SPLAT_TW * rows * 4);
        const scale = (2.0 * mSMax) / 65535.0;

        for (let j = 0; j < n1; j++) {
          const bOff = j * 18;
          const qx = dv.getUint16(bOff, true);
          const qy = dv.getUint16(bOff + 2, true);
          const qz = dv.getUint16(bOff + 4, true);
          const quat = dv.getUint32(bOff + 6, true);
          const sx = u8[bOff + 10];
          const sy = u8[bOff + 11];
          const sz = u8[bOff + 12];
          const opa = u8[bOff + 13];
          const r = u8[bOff + 14];
          const g = u8[bOff + 15];
          const b = u8[bOff + 16];
          const delay = u8[bOff + 17];

          rawA[4 * j] = qx | (qy << 16);
          rawA[4 * j + 1] = qz | (sx << 16) | (sy << 24);
          rawA[4 * j + 2] = sz | (opa << 8) | (delay << 16) | (1 << 24);
          rawA[4 * j + 3] = quat;

          rawC[4 * j] = r;
          rawC[4 * j + 1] = g;
          rawC[4 * j + 2] = b;
          rawC[4 * j + 3] = (j * 131 + 17) & 255;

          const cx = qx * scale - mSMax;
          const cy = qy * scale - mSMax;
          const cz = qz * scale - mSMax;
          const u = uncontractScalar(cx, cy, cz);
          const idx = start + j;
          slot.splatWorldPos[3 * idx] = cx * u;
          slot.splatWorldPos[3 * idx + 1] = cy * u;
          slot.splatWorldPos[3 * idx + 2] = cz * u;
        }

        gl.bindTexture(gl.TEXTURE_2D, texA);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, startRow, SPLAT_TW, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, rawA);

        gl.bindTexture(gl.TEXTURE_2D, texC);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, startRow, SPLAT_TW, rows, gl.RGBA, gl.UNSIGNED_BYTE, rawC);

        slot.splatsLoaded = start + n1;
        slot.lastSplatSig = '';
      },
    };
    allSlots.push(slot);
    return slot;
  }

  const defaultSlot = createSplatSlot(meta);

  /** Upload Tier 0: cube.bin (state 0 positions for nFlow samples). */
  function uploadCube(buf) {
    const u16 = new Uint16Array(buf);
    const texData = new Uint16Array(FLOW_TW * flowH * 4);
    const cpu = new Float32Array(nFlow * 3);
    const scale = (2.0 * sMax) / 65535.0;
    for (let i = 0; i < nFlow; i++) {
      const qx = u16[3 * i];
      const qy = u16[3 * i + 1];
      const qz = u16[3 * i + 2];
      texData[4 * i] = qx;
      texData[4 * i + 1] = qy;
      texData[4 * i + 2] = qz;
      texData[4 * i + 3] = flowRnd[i];
      cpu[3 * i] = qx * scale - sMax;
      cpu[3 * i + 1] = qy * scale - sMax;
      cpu[3 * i + 2] = qz * scale - sMax;
    }
    flowStatesCpu[0] = cpu;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texFlowPos);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      0,
      FLOW_TW,
      flowH,
      1,
      gl.RGBA_INTEGER,
      gl.UNSIGNED_SHORT,
      texData,
    );
    statesLoaded = Math.max(statesLoaded, 1);
    lastFlowSig = '';
  }

  /** Upload Tier 1: flow.bin (states 1..5 for nFlow samples). */
  function uploadFlow(buf) {
    const u16 = new Uint16Array(buf);
    const texData = new Uint16Array(FLOW_TW * flowH * 4);
    const scale = (2.0 * sMax) / 65535.0;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texFlowPos);
    for (let s = 1; s <= 5; s++) {
      const off = (s - 1) * nFlow * 3;
      const cpu = new Float32Array(nFlow * 3);
      for (let i = 0; i < nFlow; i++) {
        const qx = u16[off + 3 * i];
        const qy = u16[off + 3 * i + 1];
        const qz = u16[off + 3 * i + 2];
        texData[4 * i] = qx;
        texData[4 * i + 1] = qy;
        texData[4 * i + 2] = qz;
        texData[4 * i + 3] = flowRnd[i];
        cpu[3 * i] = qx * scale - sMax;
        cpu[3 * i + 1] = qy * scale - sMax;
        cpu[3 * i + 2] = qz * scale - sMax;
        if (s === 5) {
          flowState5U16[3 * i] = qx;
          flowState5U16[3 * i + 1] = qy;
          flowState5U16[3 * i + 2] = qz;
        }
      }
      flowStatesCpu[s] = cpu;
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        s,
        FLOW_TW,
        flowH,
        1,
        gl.RGBA_INTEGER,
        gl.UNSIGNED_SHORT,
        texData,
      );
    }
    statesLoaded = 6;
    lastFlowSig = '';
  }

  /** Upload Tier 1: lod0.bin (attributes for first nFlow splats; uses flow state 5 positions). */
  function uploadLod0(buf) {
    defaultSlot.uploadLod0(buf, flowState5U16, true);
  }

  /** Upload Tier 2: lod1.bin (progressively add opacity-sorted splats). */
  function uploadLod1(buf) {
    defaultSlot.uploadLod1(buf);
  }

  function sortFlow(cam, flowU, openAmount) {
    if (statesLoaded === 0) return;
    const sig = `${Math.round(cam.z[0] * 400)}|${Math.round(cam.z[1] * 400)}|${Math.round(cam.z[2] * 400)}|${Math.round(cam.pos[0] * 100)}|${Math.round(cam.pos[2] * 100)}|${Math.round(flowU * 60)}|${Math.round(openAmount * 40)}|${statesLoaded}`;
    if (sig === lastFlowSig) return;
    lastFlowSig = sig;

    const zx = cam.z[0],
      zy = cam.z[1],
      zz = cam.z[2];
    const off = zx * cam.pos[0] + zy * cam.pos[1] + zz * cam.pos[2];
    const near = cam.near;

    let sA = flowStatesCpu[0],
      sB = flowStatesCpu[0],
      f = 0;
    if (statesLoaded > 1 && flowU > 0) {
      const sm = flowU * flowU * (3 - 2 * flowU);
      const e = 5 * (1 - (1 - lerp(flowU, sm, 0.8)) ** 1.9);
      const k = Math.min(4, Math.floor(e));
      f = e - k;
      sA = flowStatesCpu[k];
      sB = flowStatesCpu[k + 1];
    }

    let lo = Infinity,
      hi = -Infinity;
    let count = 0;
    for (let i = 0; i < nFlow; i++) {
      let x, y, z;
      if (f === 0) {
        x = sA[3 * i];
        y = sA[3 * i + 1];
        z = sA[3 * i + 2];
      } else {
        x = sA[3 * i] + (sB[3 * i] - sA[3 * i]) * f;
        y = sA[3 * i + 1] + (sB[3 * i + 1] - sA[3 * i + 1]) * f;
        z = sA[3 * i + 2] + (sB[3 * i + 2] - sA[3 * i + 2]) * f;
      }
      if (openAmount > 0) {
        const u = 1 + (uncontractScalar(x, y, z) - 1) * openAmount;
        x *= u;
        y *= u;
        z *= u;
      }
      const d = x * zx + y * zy + z * zz - off;
      fDepth[i] = d;
      if (d > near) {
        if (d < lo) lo = d;
        if (d > hi) hi = d;
        count++;
      }
    }
    if (count === 0) {
      flowLive = 0;
      return;
    }
    const scale = 16777215 / Math.max(hi - lo, 1e-5);
    let c = 0;
    for (let i = 0; i < nFlow; i++) {
      const d = fDepth[i];
      if (d > near) {
        fKeys[c] = ((hi - d) * scale) >>> 0; // far first
        fIds[c++] = i;
      }
    }
    const sortedIds = radixSort24(c, fKeys, fIds, fKeys2, fIds2, hist);
    gl.bindBuffer(gl.ARRAY_BUFFER, flowOrderBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedIds.subarray(0, c));
    flowLive = c;
  }

  const depthFloat = new Float32Array(1);
  const depthBits = new Uint32Array(depthFloat.buffer);
  function sortSplats(slot, cam, W, H, maxCount, scissor) {
    const n = Math.min(slot.splatsLoaded, maxCount);
    if (n === 0) {
      slot.splatLive = 0;
      return;
    }
    const camSig = `${Math.round(cam.z[0] * 600)}|${Math.round(cam.z[1] * 600)}|${Math.round(cam.z[2] * 600)}|${Math.round(cam.pos[0] * 200)}|${Math.round(cam.pos[1] * 200)}|${Math.round(cam.pos[2] * 200)}|${Math.round(cam.shift[0] * 200)}|${n}`;
    const margin = 0.38;
    const reqMinNdcX = scissor ? Math.max(-1.38, scissor[0] * 2 - 1 - margin) : -1.38;
    const reqMaxNdcX = scissor ? Math.min(1.38, scissor[1] * 2 - 1 + margin) : 1.38;

    if (slot.lastSplatSig === camSig && slot.cachedMinNdcX <= reqMinNdcX && slot.cachedMaxNdcX >= reqMaxNdcX) {
      return;
    }
    // If only the wipe boundary moved while camera stayed still, widen to full frustum once
    // so subsequent wipe drag frames hit the cache with zero CPU sorting.
    let cullMinNdcX = reqMinNdcX;
    let cullMaxNdcX = reqMaxNdcX;
    if (slot.lastSplatSig === camSig) {
      cullMinNdcX = -1.38;
      cullMaxNdcX = 1.38;
    }
    slot.lastSplatSig = camSig;
    slot.cachedMinNdcX = cullMinNdcX;
    slot.cachedMaxNdcX = cullMaxNdcX;

    const px = cam.pos[0],
      py = cam.pos[1],
      pz = cam.pos[2];
    const xx = cam.x[0],
      xy = cam.x[1],
      xz = cam.x[2];
    const yx = cam.y[0],
      yy = cam.y[1],
      yz = cam.y[2];
    const zx = cam.z[0],
      zy = cam.z[1],
      zz = cam.z[2];
    const near = cam.near;
    const fx = cam.f * (H / W);
    const fy = cam.f;
    const shx = cam.shift[0],
      shy = cam.shift[1];
    const minRatioX = (cullMinNdcX - shx) / fx;
    const maxRatioX = (cullMaxNdcX - shx) / fx;
    const limY = (1.38 + Math.abs(shy)) / fy;
    const posArr = slot.splatWorldPos;

    // Fixed log-depth buckets. Camera-space depth is positive, so its exponent
    // and high mantissa bits give a monotone key with subpixel precision.
    buckets.fill(0);
    let c = 0;
    for (let i = 0; i < n; i++) {
      const ex = posArr[3 * i] - px;
      const ey = posArr[3 * i + 1] - py;
      const ez = posArr[3 * i + 2] - pz;
      const d = ex * zx + ey * zy + ez * zz;
      if (d <= near) continue;
      // Frustum + optional scissor-half cull on CPU
      const vx = ex * xx + ey * xy + ez * xz;
      if (vx < d * minRatioX || vx > d * maxRatioX) continue;
      const vy = ex * yx + ey * yy + ez * yz;
      if (Math.abs(vy) > d * limY) continue;
      depthFloat[0] = d;
      const key = Math.min(65535, Math.max(0, (depthBits[0] >>> 11) - 122 * 4096));
      buckets[key]++;
      sKeys[c] = key;
      sIds[c++] = i;
    }
    let offset = 0;
    for (let k = 65535; k >= 0; k--) {
      const count = buckets[k];
      buckets[k] = offset;
      offset += count;
    }
    for (let j = 0; j < c; j++) sIds2[buckets[sKeys[j]]++] = sIds[j];
    const sortedIds = sIds2;
    gl.bindBuffer(gl.ARRAY_BUFFER, slot.splatOrderBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedIds.subarray(0, c));
    slot.splatLive = c;
  }

  let W = 1,
    H = 1,
    DPR = 1;

  function resize(cssW, cssH, dpr) {
    DPR = dpr;
    W = Math.max(1, Math.round(cssW * dpr));
    H = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
      for (const s of allSlots) s.lastSplatSig = '';
    }
  }

  function clear() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(BG[0], BG[1], BG[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  function camUniforms(cam) {
    return {
      eye: cam.pos,
      cx: cam.x,
      cy: cam.y,
      cz: cam.z,
      frustum: [cam.f * (H / W), cam.f, cam.near, cam.far],
      view: [W, H],
      shift: cam.shift,
    };
  }

  function drawFlowDots(cam, opt) {
    if (statesLoaded === 0 || opt.alpha <= 0.002) return;
    sortFlow(cam, opt.flowU, opt.openAmount);
    if (flowLive === 0) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    bindUniforms(progFlow, {
      ...camUniforms(cam),
      flowPos: texFlowPos,
      flowTint: texFlowTint,
      sMax,
      statesLoaded,
      flowU: opt.flowU,
      openAmount: opt.openAmount,
      colorMix: opt.colorMix,
      alpha: opt.alpha,
      baseRadius: opt.baseRadius,
      leastPx: opt.leastPx * DPR,
      mostPx: opt.mostPx * DPR,
      glowStrength: opt.glowStrength,
      fogDist: opt.fogDist,
      fogStrength: opt.fogStrength,
      time: opt.time,
      pulsePhase: opt.pulsePhase,
    });
    gl.bindVertexArray(flowVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, flowLive);
  }

  function drawSplats(cam, opt) {
    const slot = opt.slot || defaultSlot;
    if (slot.splatsLoaded === 0 || opt.alpha <= 0.002) return;
    const scissor = opt.scissor || null;
    if (scissor) {
      const x0 = Math.max(0, Math.min(W, Math.round(scissor[0] * W)));
      const x1 = Math.max(0, Math.min(W, Math.round(scissor[1] * W)));
      if (x1 <= x0) return;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x0, 0, x1 - x0, H);
    }
    const maxCount = opt.lod1Alpha > 0.004 ? slot.splatsLoaded : Math.min(slot.splatsLoaded, slot.nFlow);
    sortSplats(slot, cam, W, H, maxCount, scissor);
    if (slot.splatLive > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      bindUniforms(progSplat, {
        ...camUniforms(cam),
        splatA: slot.texSplatA,
        splatColor: slot.texSplatColor,
        sMax: slot.sMax,
        logScaleMin: slot.logScaleMin,
        logScaleMax: slot.logScaleMax,
        formWave: opt.formWave,
        formWidth: opt.formWidth,
        lod1Alpha: opt.lod1Alpha,
        dotSizePx: opt.dotSizePx * DPR,
        blurPx: opt.blurPx * Math.max(1.0, DPR * 0.85),
        alpha: opt.alpha,
        clipAt: 1.42,
        nearFade: 0.14,
        waveGlow: opt.waveGlow,
      });
      gl.bindVertexArray(slot.splatVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, slot.splatLive);
    }
    if (scissor) gl.disable(gl.SCISSOR_TEST);
  }

  // Dynamic line vertex staging arrays
  let lineScratch = new Float32Array(2048 * 15);
  function drawLines(cam, segments, additive = false) {
    const count = segments.length;
    if (count === 0) return;
    if (lineScratch.length < count * 15) lineScratch = new Float32Array(count * 15);
    let o = 0;
    for (let i = 0; i < count; i++) {
      const s = segments[i];
      lineScratch[o++] = s.a[0];
      lineScratch[o++] = s.a[1];
      lineScratch[o++] = s.a[2];
      lineScratch[o++] = s.b[0];
      lineScratch[o++] = s.b[1];
      lineScratch[o++] = s.b[2];
      lineScratch[o++] = s.ca[0];
      lineScratch[o++] = s.ca[1];
      lineScratch[o++] = s.ca[2];
      lineScratch[o++] = s.ca[3];
      lineScratch[o++] = s.cb[0];
      lineScratch[o++] = s.cb[1];
      lineScratch[o++] = s.cb[2];
      lineScratch[o++] = s.cb[3];
      lineScratch[o++] = s.w * DPR;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, lineScratch.subarray(0, count * 15), gl.DYNAMIC_DRAW);
    bindUniforms(progLine, camUniforms(cam));
    gl.bindVertexArray(lineVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  return {
    gl,
    resize,
    clear,
    uploadCube,
    uploadFlow,
    uploadLod0,
    uploadLod1,
    createSplatSlot,
    defaultSlot,
    drawFlowDots,
    drawSplats,
    drawLines,
    getStats: () => ({
      statesLoaded,
      splatsLoaded: defaultSlot.splatsLoaded,
      flowLive,
      splatLive: defaultSlot.splatLive,
    }),
  };
}
