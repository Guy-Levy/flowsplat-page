// Main controller for FlowSplat interactive WebGL2 opening scene.
// Handles progressive binary asset loading, deterministic progress choreography (0..1),
// responsive desktop/mobile framing, pointer parallax, gentle drag orbit, postMessage protocol,
// and graceful non-WebGL fallback.

import {
  BG,
  clamp,
  lerp,
  smooth,
  smoother,
  seg,
  v3,
  makeCamera,
  projectPoint,
  createRenderer,
  uncontractScalar,
} from './renderer.js';
import { computeLayout, createOverlay } from './overlay.js';

const params = new URLSearchParams(location.search);
const FORCE_FALLBACK = params.get('nowebgl') === '1';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const full =
  !FORCE_FALLBACK &&
  (params.get('quality') === 'full' ||
    (params.get('quality') !== 'light' &&
      innerWidth >= 900 &&
      !navigator.connection?.saveData &&
      (navigator.deviceMemory ?? 8) >= 6 &&
      !['slow-2g', '2g', '3g'].includes(navigator.connection?.effectiveType)));
const isLocalHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const ALLOW_REVIEW_PROBE = !FORCE_FALLBACK && full && (isLocalHost || params.get('review') === '1');
let dataPath = full ? './data/full/' : './data/';
const INITIAL_P = params.has('p') ? clamp(parseFloat(params.get('p')) || 0, 0, 1) : 0;

const glCanvas = document.getElementById('gl');
const uiCanvas = document.getElementById('ui');
const reviewUiEl = document.getElementById('review-ui');
const reviewWipeEl = document.getElementById('review-wipe');
const rvHandleEl = document.getElementById('rv-handle');
const rvTagLEl = document.getElementById('rv-tag-l');
const rvTagREl = document.getElementById('rv-tag-r');
const rvModeWipeEl = document.getElementById('rv-mode-wipe');
const rvModeSingleEl = document.getElementById('rv-mode-single');
const rvControlsEl = document.getElementById('rv-controls');
const rvStatusEl = document.getElementById('rv-status');

// ---- Private local review mode state (inactive unless data/review/index.json has entries) ----
const review = {
  active: false,
  variants: [], // { id, label, path, meta, slot, state: 'idle'|'loading'|'compact'|'loading-detail'|'full', detailRequested }
  mode: 'wipe', // 'wipe' | 'single'
  split: 0.5,
  leftIdx: 0,
  rightIdx: 1,
  singleIdx: 0,
  draggingWipe: false,
};

// ---- Progress & interaction state ----
let targetProgress = INITIAL_P;
let renderProgress = INITIAL_P;
let pointer = { x: 0, y: 0, sx: 0, sy: 0, active: false }; // normalized [-1..1]
let orbit = { yaw: 0, pitch: 0, tyaw: 0, tpitch: 0, dragging: false, lastX: 0, lastY: 0 };
let readySent = false;
let firstFrameRendered = false;
let startMs = performance.now();
let loadTimings = { metaMs: 0, cubeMs: 0, readyMs: 0, tier1Ms: 0, tier2Ms: 0 };

// ---- Progressive assets ----
let meta = null;
let renderer = null;
const overlay = createOverlay(uiCanvas);
const photoImgs = [0, 1, 2, 3].map(() => new Image());
let fallbackState = null; // populated only if WebGL2 unavailable

// ---- Prebuilt cube wireframe edges [-S, S]^3 ----
function buildCubeEdges(S) {
  const edges = [];
  for (const a of [0, 1, 2]) {
    for (const u of [-S, S]) {
      for (const v of [-S, S]) {
        const p = [0, 0, 0],
          q = [0, 0, 0];
        p[(a + 1) % 3] = q[(a + 1) % 3] = u;
        p[(a + 2) % 3] = q[(a + 2) % 3] = v;
        p[a] = -S;
        q[a] = S;
        edges.push([p, q]);
      }
    }
  }
  return edges;
}

let cubeEdges = [];

function projectNeighborhood(cam, layout, alpha) {
  const query = meta.clusters?.[0];
  if (!query || alpha < 0.005) return null;
  const project = (xyz) => projectPoint(cam, xyz, layout.W, layout.H);
  const point = project(query.pos);
  if (
    !point ||
    point[1] < layout.H * 0.12 ||
    point[1] > layout.H * 0.78 ||
    point[0] < layout.W * (layout.isMobile ? 0.06 : 0.49) ||
    point[0] > layout.W * 0.96
  )
    return null;
  return { point, alpha, neighbors: query.neighbors.map(project).filter(Boolean) };
}

/** Build a subtle 3D ellipsoid wireframe (3 orthogonal principal rings) around an anchor cluster. */
function appendEllipsoidSegments(out, cluster, alpha, scaleBoost = 1.65, pulse = 1.0) {
  if (alpha <= 0.005) return;
  const pos = cluster.pos;
  const axes = cluster.axes;
  const sc = cluster.scale;
  // Clamp visual radii so microscopic or giant Gaussians both look crisp and readable
  const r = [0, 1, 2].map((k) => clamp(sc[k] * scaleBoost, 0.01, 0.026) * pulse);
  const segs = 16;
  const rings = [
    [0, 1, [0.39, 0.78, 0.94]], // cyan ring
    [1, 2, [0.95, 0.87, 0.54]], // warm gold ring
    [2, 0, [0.85, 0.92, 0.98]], // crisp white-blue ring
  ];
  for (const [ia, ib, col] of rings) {
    const u = v3.mul(axes[ia], r[ia]);
    const w = v3.mul(axes[ib], r[ib]);
    let prev = null;
    for (let s = 0; s <= segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang),
        sa = Math.sin(ang);
      const pt = [
        pos[0] + u[0] * ca + w[0] * sa,
        pos[1] + u[1] * ca + w[1] * sa,
        pos[2] + u[2] * ca + w[2] * sa,
      ];
      if (prev) {
        out.push({
          a: prev,
          b: pt,
          ca: [col[0], col[1], col[2], alpha],
          cb: [col[0], col[1], col[2], alpha],
          w: 1.55,
        });
      }
      prev = pt;
    }
  }
}

function aroundCam(azDeg, elDeg, dist, target = [0, 0, 0]) {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  return {
    target,
    pos: [
      target[0] + Math.sin(a) * Math.cos(e) * dist,
      target[1] - Math.sin(e) * dist,
      target[2] - Math.cos(a) * Math.cos(e) * dist,
    ],
  };
}

function lerpAngleDeg(a, b, t) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

/** Deterministic camera & scene choreography for progress p in [0..1]. */
function evaluateScene(p, time, layout) {
  const isMob = layout.isMobile;
  const W = layout.W;
  const H = layout.H;
  const fovCube = 34;
  const fCube = 1 / Math.tan((fovCube * Math.PI) / 360);
  const fxCube = fCube * (H / W);

  // Exact hero cube distance so at p=0:
  // Desktop: center (70%, 50%), width ~44% of viewport, clear of top 9% & bottom 17%
  // Mobile:  center (50%, 61%), width ~72vw
  const cubeHalfSpan = 3.72;
  const heroDistRaw = (cubeHalfSpan * fxCube) / layout.heroCube.widthFrac;
  const heroDist = isMob ? clamp(heroDistRaw, 24, 46) : Math.max(heroDistRaw, 16.4); // prevents cube corners from colliding with safe band on 16:9

  // Autonomous rotation + pointer parallax at p=0, seamlessly releasing as scroll advances
  const idleW = 1 - seg(p, 0.015, 0.14, smooth);
  const autoAz = 26 + 4 * Math.sin(time * 0.21);
  const flowAz = 26;
  const azBase = lerpAngleDeg(flowAz, autoAz, idleW);
  const ptrScale = 1 - seg(p, 0.06, 0.28, smooth);
  const az = azBase + pointer.sx * 3.2 * ptrScale;
  const el = 16 + Math.sin(time * 0.32) * 0.6 * idleW - pointer.sy * 1.9 * ptrScale;

  // At this angle the cube is 11.2 * H / distance pixels tall.
  const flowDist = isMob ? Math.max(heroDist, (11.2 * H) / layout.cube.h) : heroDist;
  const distOverview = lerp(heroDist, flowDist, seg(p, 0.06, 0.22, smoother));
  const camOverview = {
    ...aroundCam(az, el, distOverview, [0, 0.02, 0.04]),
    fov: fovCube,
  };

  // Camera poses derived from the real patio cameras in meta.json
  const c1 = meta.cameras[1]; // frame_00133 (iconic patio view from film)
  const c5 = meta.cameras[5]; // frame_00122
  const c6 = meta.cameras[6]; // frame_00123
  const spot = meta.spot; // [0.02, 0.235, -0.36] planter corner

  // Close inspection camera for Point Transformer (p = 0.56..0.75)
  const ptArc = 0.48 * seg(p, 0.56, 0.75, smooth);
  const closePos = [lerp(0.64, 0.46, ptArc), lerp(0.28, 0.25, ptArc), lerp(-1.38, -1.24, ptArc)];
  const closeTarget = [lerp(-0.02, -0.08, ptArc), lerp(0.16, 0.14, ptArc), lerp(-0.22, -0.18, ptArc)];
  const camClose = {
    pos: closePos,
    target: closeTarget,
    fov: isMob ? 50 : 42,
  };

  // Hero wide patio view (p = 0.85..1.00): gentle glide toward the sharpest reference view
  const heroGlide = 0.34 * (1 - seg(p, 0.82, 0.995, smoother));
  const cam1Target = v3.add(c1.pos, v3.mul(c1.fwd, 1.7));
  const cam6Target = v3.add(c6.pos, v3.mul(c6.fwd, 1.7));
  const cam5Target = v3.add(c5.pos, v3.mul(c5.fwd, 1.7));
  const wideBasePos = v3.lerp(c1.pos, v3.lerp(c6.pos, c5.pos, 0.45), heroGlide);
  const wideBaseTarget = v3.lerp(cam1Target, v3.lerp(cam6Target, cam5Target, 0.45), heroGlide);

  // Apply gentle user drag orbit in phase 4 (p >= 0.75)
  const orbitActive = seg(p, 0.76, 0.86, smooth);
  const oYaw = orbit.yaw * orbitActive;
  const oPitch = orbit.pitch * orbitActive;
  let widePos = wideBasePos;
  let wideTarget = wideBaseTarget;
  if (Math.abs(oYaw) > 1e-4 || Math.abs(oPitch) > 1e-4) {
    // Orbit around the patio focal point (~1.55m ahead of camera) keeping camera inside observed viewing corridor
    const pivot = wideBaseTarget;
    const rel = v3.sub(wideBasePos, pivot);
    const r = v3.len(rel);
    const curAz = Math.atan2(rel[0], -rel[2]);
    const curEl = Math.asin(clamp(-rel[1] / r, -0.9, 0.9));
    const na = curAz + oYaw;
    const ne = clamp(curEl + oPitch, -0.22, 0.34);
    widePos = [
      pivot[0] + Math.sin(na) * Math.cos(ne) * r,
      pivot[1] - Math.sin(ne) * r,
      pivot[2] - Math.cos(na) * Math.cos(ne) * r,
    ];
  }
  // Pointer parallax with a still resting frame
  if (orbitActive > 0.01) {
    widePos = [
      widePos[0] + pointer.sx * 0.016 * orbitActive,
      widePos[1] - pointer.sy * 0.009 * orbitActive,
      widePos[2],
    ];
  }
  const camWide = {
    pos: widePos,
    target: wideTarget,
    fov: isMob ? 56 : 46,
  };

  // Smoothly blend camera across stages: Overview -> Close Patio -> Full Wide Patio
  const toClose = seg(p, 0.43, 0.57, smoother);
  const toWide = seg(p, 0.75, 0.89, smoother);

  const pos1 = v3.lerp(camOverview.pos, camClose.pos, toClose);
  const tgt1 = v3.lerp(camOverview.target, camClose.target, toClose);
  const fov1 = lerp(camOverview.fov, camClose.fov, toClose);

  const posFinal = v3.lerp(pos1, camWide.pos, toWide);
  const tgtFinal = v3.lerp(tgt1, camWide.target, toWide);
  const fovFinal = lerp(fov1, camWide.fov, toWide);

  // Screen center shift:
  // p=0: heroCube (desktop 70%,50%; mobile 50%,61%)
  // p=0.08..0.75: sceneCenter (desktop 70%,46.5%; mobile: the cube, then the query Gaussian, below the model box)
  // p=0.75..0.85: full frame (50%, 50%)
  const toDiag = seg(p, 0.06, 0.2, smoother);
  const toFull = seg(p, 0.75, 0.85, smoother);
  const sceneY = isMob ? lerp(layout.sceneCenter.y, layout.focusCenter.y, toClose) : layout.sceneCenter.y;
  const sx = lerp(lerp(layout.heroCube.x, layout.sceneCenter.x, toDiag), 0.5, toFull);
  const sy = lerp(lerp(layout.heroCube.y, sceneY, toDiag), 0.5, toFull);
  const shift = [2 * sx - 1, 1 - 2 * sy];

  const cam = makeCamera({ pos: posFinal, target: tgtFinal, fov: fovFinal, near: 0.05, shift });

  // ---- Flow & Splat parameters ----
  const flowU = seg(p, 0.24, 0.46, (v) => v);
  const openAmount = seg(p, 0.4, 0.52, smoother);
  const colorMix = seg(p, 0.36, 0.49, smooth);

  // Seamless handoff: Flow Dots (0..0.58) -> Splats in dot-mode (0.56..0.62) -> Splats morphing (0.62..0.75) -> Full Splats (0.75..1.0)
  const splatsReady = renderer && renderer.getStats().splatsLoaded > 0;
  const handoff = splatsReady ? seg(p, 0.555, 0.595, smooth) : 0;
  const flowDotsAlpha = 1 - handoff;
  const splatsAlpha = handoff;

  // Attribute prediction wave sweeping radially from SPOT across p = 0.615..0.76
  const formWave = lerp(-0.18, 1.24, seg(p, 0.615, 0.76, smoother));
  const waveGlow = seg(p, 0.61, 0.66) * (1 - seg(p, 0.73, 0.78));
  const lod1Alpha = seg(p, 0.635, 0.77, smooth);

  // Cube wireframe alpha: crisp luminous frame at p=0, fades cleanly as space opens out
  const cubeBoxAlpha = (0.34 + 0.08 * seg(p, 0.14, 0.25)) * (1 - seg(p, 0.39, 0.47, smooth));

  // Point Transformer spatial attention highlight alpha (p = 0.57..0.74)
  const attentionAlpha = seg(p, 0.57, 0.615, smooth) * (1 - seg(p, 0.715, 0.755, smooth));

  return {
    cam,
    flowU,
    openAmount,
    colorMix,
    flowDotsAlpha,
    splatsAlpha,
    formWave,
    waveGlow,
    lod1Alpha,
    cubeBoxAlpha,
    attentionAlpha,
    idleW,
    orbitActive,
  };
}

function renderWebGL(p, time, layout) {
  const st = evaluateScene(p, time, layout);
  const { cam } = st;
  const distToTarget = v3.len(v3.sub(cam.pos, cam.target));

  renderer.clear();

  // 1. Flow Dots (p = 0.00..0.59)
  if (st.flowDotsAlpha > 0.002) {
    // Fine, distinct luminous particles with airy volumetric depth (~1.2px desktop, ~0.85px mobile)
    const radiusScale = layout.isMobile ? 0.00062 : 0.00084;
    renderer.drawFlowDots(cam, {
      flowU: st.flowU,
      openAmount: st.openAmount,
      colorMix: st.colorMix,
      alpha: st.flowDotsAlpha,
      baseRadius:
        (radiusScale * distToTarget * Math.tan((cam.fov * Math.PI) / 360)) / Math.tan((17 * Math.PI) / 180),
      leastPx: layout.isMobile ? 0.55 : 0.72,
      mostPx: layout.isMobile ? 1.25 : 1.85,
      glowStrength: 0.92 * (1 - seg(p, 0.34, 0.5, smooth)),
      fogDist: distToTarget + 0.5,
      fogStrength: lerp(0.42, 0.22, seg(p, 0.36, 0.52)),
      time,
      pulsePhase: 0,
    });
  }

  // 2. Transform the samples into the actual anisotropic splats.
  if (st.splatsAlpha > 0.002) {
    const splatOpt = {
      formWave: st.formWave,
      formWidth: 0.22,
      lod1Alpha: st.lod1Alpha,
      dotSizePx: layout.isMobile ? 0.85 : 1.15,
      blurPx: 0.26,
      alpha: st.splatsAlpha,
      waveGlow: st.waveGlow,
    };
    if (!review.active) {
      renderer.drawSplats(cam, splatOpt);
    } else if (review.mode === 'wipe' && review.variants.length >= 2) {
      const slotL = review.variants[review.leftIdx]?.slot || renderer.defaultSlot;
      const slotR = review.variants[review.rightIdx]?.slot || slotL;
      renderer.drawSplats(cam, { ...splatOpt, slot: slotL, scissor: [0, review.split] });
      renderer.drawSplats(cam, { ...splatOpt, slot: slotR, scissor: [review.split, 1] });
    } else {
      const slotS = review.variants[review.singleIdx]?.slot || renderer.defaultSlot;
      renderer.drawSplats(cam, { ...splatOpt, slot: slotS });
    }
  }
  syncReviewWipeOverlay(p);

  // 3. Cube Wireframe (p = 0.00..0.47)
  if (st.cubeBoxAlpha > 0.004) {
    const segs = [];
    for (let i = 0; i < cubeEdges.length; i++) {
      const [a, b] = cubeEdges[i];
      // Subtle cyan-to-gold tint matching the cube's color gradient
      const yMid = ((a[1] + b[1]) * 0.5) / meta.sMax;
      const cA = yMid < 0 ? [0.62, 0.86, 0.96, st.cubeBoxAlpha] : [0.95, 0.9, 0.68, st.cubeBoxAlpha];
      segs.push({ a, b, ca: cA, cb: cA, w: layout.isMobile ? 1.1 : 1.45 });
    }
    renderer.drawLines(cam, segs, false);
  }

  // One prediction is shown in detail. Project the same query and neighbors
  // throughout the camera move, including the transition to the fitted splat.
  const attention = projectNeighborhood(cam, layout, st.attentionAlpha);
  if (attention && p > 0.655) {
    const lines = [];
    const arrival = seg(p, 0.655, 0.694, smooth);
    appendEllipsoidSegments(lines, meta.clusters[0], arrival * st.attentionAlpha * 0.98, 1.65, arrival);
    if (lines.length) renderer.drawLines(cam, lines, true);
  }

  // 5. Synchronized 2D Vector Overlay (4 Photos, Normalizing Flow / Point Transformer Diagrams, Labels)
  overlay.draw({
    p,
    time,
    layout,
    photoImgs,
    attention,
  });

  // Update cursor cue gently when interactive orbit is available (no text UI chrome!)
  const wantGrab = st.orbitActive > 0.5;
  uiCanvas.style.cursor = orbit.dragging ? 'grabbing' : wantGrab ? 'grab' : 'default';
}

// =========================================================================
// Graceful Non-WebGL 2D Fallback Renderer
// =========================================================================
function renderFallback2D(p, time, layout) {
  const ctx = uiCanvas.getContext('2d');
  const W = layout.W,
    H = layout.H;
  // Same cap as handleResize, or the drawing is larger than the canvas on phones
  const dpr = Math.min(window.devicePixelRatio || 1, W < 760 ? 1.75 : 2);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#08090b';
  ctx.fillRect(0, 0, W, H);

  const st = evaluateScene(p, time, layout);
  const { cam } = st;

  // Draw fallback photo patio reconstruction smoothly for p >= 0.62
  const photoReveal = seg(p, 0.62, 0.78, smooth);
  if (photoReveal > 0.01 && photoImgs[1] && photoImgs[1].complete && photoImgs[1].naturalWidth > 0) {
    const img = photoImgs[1];
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight) * (1.06 - 0.04 * seg(p, 0.78, 1.0));
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    const shiftX = lerp(layout.isMobile ? 0 : W * 0.14, 0, seg(p, 0.75, 0.85, smooth)) - orbit.yaw * 160;
    const shiftY = -orbit.pitch * 120;
    ctx.save();
    ctx.globalAlpha = photoReveal;
    ctx.drawImage(img, (W - dw) * 0.5 + shiftX, (H - dh) * 0.5 + shiftY, dw, dh);
    ctx.restore();
  }

  // Draw 2D-projected subset of real Sobol cube/flow points for p < 0.76
  const dotsAlpha = 1 - seg(p, 0.66, 0.76, smooth);
  if (dotsAlpha > 0.01 && fallbackState && fallbackState.pts0) {
    const pts0 = fallbackState.pts0;
    const pts5 = fallbackState.pts5 || pts0;
    const nSub = pts0.length / 3;
    const flowT = st.flowU;
    for (let i = 0; i < nSub; i++) {
      let x = lerp(pts0[3 * i], pts5[3 * i], flowT);
      let y = lerp(pts0[3 * i + 1], pts5[3 * i + 1], flowT);
      let z = lerp(pts0[3 * i + 2], pts5[3 * i + 2], flowT);
      if (st.openAmount > 0) {
        const u = lerp(1, uncontractScalar(x, y, z), st.openAmount);
        x *= u;
        y *= u;
        z *= u;
      }
      const pr = projectPoint(cam, [x, y, z], W, H);
      if (!pr || pr[0] < -10 || pr[0] > W + 10 || pr[1] < -10 || pr[1] > H + 10) continue;
      const u = clamp(0.5 - (0.5 * (0.85 * pts0[3 * i + 1] + 0.35 * pts0[3 * i])) / 2.9);
      const r = Math.round(lerp(88, 242, u));
      const g = Math.round(lerp(178, 222, u));
      const b = Math.round(lerp(235, 138, u));
      ctx.fillStyle = `rgba(${r},${g},${b},${(0.82 * dotsAlpha).toFixed(3)})`;
      ctx.fillRect(pr[0] - 1.2, pr[1] - 1.2, 2.4, 2.4);
    }
  }

  // Draw cube wireframe in 2D
  if (st.cubeBoxAlpha > 0.004) {
    ctx.strokeStyle = `rgba(190,225,245,${st.cubeBoxAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const [a, b] of cubeEdges) {
      const pa = projectPoint(cam, a, W, H);
      const pb = projectPoint(cam, b, W, H);
      if (pa && pb) {
        ctx.moveTo(pa[0], pa[1]);
        ctx.lineTo(pb[0], pb[1]);
      }
    }
    ctx.stroke();
  }

  // Draw the exact same vector overlay on top (without clearing the 2D scene!)
  const attention = projectNeighborhood(cam, layout, st.attentionAlpha);
  // Reuse overlay by rendering into an offscreen buffer or drawing directly on top
  if (!fallbackState.uiBuf) {
    fallbackState.uiBuf = document.createElement('canvas');
    fallbackState.uiOv = createOverlay(fallbackState.uiBuf);
  }
  fallbackState.uiOv.resize(W, H, dpr);
  fallbackState.uiOv.draw({ p, time, layout, photoImgs, attention });
  ctx.drawImage(fallbackState.uiBuf, 0, 0, W, H);
}

// =========================================================================
// Resize, Input, Message Protocol & Main Loop
// =========================================================================
let cssW = window.innerWidth;
let cssH = window.innerHeight;
let layout = computeLayout(cssW, cssH);

function handleResize() {
  cssW = Math.max(1, window.innerWidth);
  cssH = Math.max(1, window.innerHeight);
  const isMobile = cssW < 760;
  const maxDpr = isMobile ? 1.75 : 2.0;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  layout = computeLayout(cssW, cssH);
  if (renderer) renderer.resize(cssW, cssH, dpr);
  overlay.resize(cssW, cssH, dpr);
  scheduleTick();
}

window.addEventListener('resize', handleResize, { passive: true });

// ---- Visibility & Offscreen Suspension (saves GPU/battery when scrolled away or tab hidden) ----
let isOnScreen = true;
let isTabVisible = !document.hidden;
let rafId = 0;
let frameCount = 0;

function isActive() {
  return isOnScreen && isTabVisible;
}

function scheduleTick() {
  if (!rafId && meta && isActive()) {
    rafId = requestAnimationFrame(tick);
  }
}

function stopTick() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

if (typeof IntersectionObserver !== 'undefined') {
  const visObs = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1];
      isOnScreen = entry ? entry.isIntersecting : true;
      if (isActive()) {
        scheduleTick();
        requestDetail();
      } else stopTick();
    },
    { threshold: 0 },
  );
  visObs.observe(document.documentElement);
}

document.addEventListener('visibilitychange', () => {
  isTabVisible = !document.hidden;
  if (isActive()) scheduleTick();
  else stopTick();
});

// Scroll and touch inside the scene also interrupt the parent's play button.
for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
  window.addEventListener(
    type,
    () => {
      if (window.parent !== window) window.parent.postMessage({ type: 'flowsplat:interrupt' }, '*');
    },
    { passive: true },
  );
}
// Parent <-> iframe message protocol
window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  if (d.type === 'flowsplat:progress' && typeof d.progress === 'number' && Number.isFinite(d.progress)) {
    targetProgress = clamp(d.progress, 0, 1);
    if (d.visible !== false) requestDetail();
    scheduleTick();
  }
});

// Pointer hover parallax + gentle drag orbit (active at p >= 0.76)
uiCanvas.addEventListener('pointermove', (e) => {
  if (!reduced.matches) pointer.x = clamp((e.clientX / Math.max(1, cssW)) * 2 - 1, -1, 1);
  if (!reduced.matches) pointer.y = clamp((e.clientY / Math.max(1, cssH)) * 2 - 1, -1, 1);
  pointer.active = true;
  scheduleTick();
  if (orbit.dragging) {
    const dx = (e.clientX - orbit.lastX) / Math.max(240, cssW);
    const dy = (e.clientY - orbit.lastY) / Math.max(240, cssH);
    orbit.lastX = e.clientX;
    orbit.lastY = e.clientY;
    orbit.tyaw = clamp(orbit.tyaw - dx * 1.15, -0.29, 0.29); // ±16.6 deg safe patio arc
    // Up to 4 degrees higher and 8.6 degrees lower. From higher up the four input views no longer cover the scene.
    orbit.tpitch = clamp(orbit.tpitch + dy * 0.72, -0.15, 0.07);
  }
});

uiCanvas.addEventListener('pointerdown', (e) => {
  if (renderProgress < 0.74) return;
  orbit.dragging = true;
  scheduleTick();
  orbit.lastX = e.clientX;
  orbit.lastY = e.clientY;
  try {
    uiCanvas.setPointerCapture(e.pointerId);
  } catch (_) {}
});

const endDrag = () => {
  orbit.dragging = false;
  scheduleTick();
};
uiCanvas.addEventListener('pointerup', endDrag);
uiCanvas.addEventListener('pointercancel', endDrag);
uiCanvas.addEventListener('dblclick', () => {
  orbit.tyaw = 0;
  orbit.tpitch = 0;
  scheduleTick();
});
window.addEventListener('pointerleave', () => {
  pointer.x = 0;
  pointer.y = 0;
  pointer.active = false;
  scheduleTick();
});

// Subtle debug/test API (zero visible UI)
window.__flowsplat = {
  setProgress(v, snap = true) {
    targetProgress = clamp(Number(v) || 0, 0, 1);
    if (snap) renderProgress = targetProgress;
    if (targetProgress >= 0.01) requestDetail();
    scheduleTick();
  },
  setOrbit(yaw, pitch) {
    orbit.yaw = orbit.tyaw = clamp(yaw, -0.29, 0.29);
    orbit.pitch = orbit.tpitch = clamp(pitch, -0.15, 0.07);
    scheduleTick();
  },
  getState() {
    return {
      progress: renderProgress,
      targetProgress,
      webgl: !!renderer,
      readySent,
      active: isActive(),
      rafRunning: rafId !== 0,
      frameCount,
      timings: loadTimings,
      stats: renderer ? renderer.getStats() : null,
      layout: { isMobile: layout.isMobile, W: cssW, H: cssH },
      review: review.active ? getReviewSnapshot() : null,
    };
  },
  getReviewState() {
    return getReviewSnapshot();
  },
  setReviewMode(mode) {
    if (!review.active) return;
    setReviewMode(mode === 'single' ? 'single' : 'wipe');
  },
  setReviewSplit(v) {
    if (!review.active) return;
    review.split = clamp(Number(v) || 0.5, 0.05, 0.95);
    updateReviewUI();
    scheduleTick();
  },
  setReviewVariant(idxOrId) {
    if (!review.active) return;
    const idx = resolveVariantIndex(idxOrId);
    if (idx < 0) return;
    review.mode = 'single';
    review.singleIdx = idx;
    ensureReviewVariant(idx, true);
    updateReviewUI();
    scheduleTick();
  },
  setReviewPair(left, right) {
    if (!review.active) return;
    const li = resolveVariantIndex(left);
    const ri = resolveVariantIndex(right);
    if (li >= 0) review.leftIdx = li;
    if (ri >= 0) review.rightIdx = ri;
    ensureReviewVariant(review.leftIdx, true);
    ensureReviewVariant(review.rightIdx, true);
    updateReviewUI();
    scheduleTick();
  },
};

function tick(now) {
  rafId = 0;
  if (!meta || !isActive()) return;
  frameCount++;

  const time = reduced.matches ? 0 : (now - startMs) * 0.001;
  // Smooth micro-damping for buttery scrubbing while staying crisp & deterministic
  const dp = targetProgress - renderProgress;
  renderProgress = reduced.matches || Math.abs(dp) < 0.0004 ? targetProgress : renderProgress + dp * 0.28;

  // Smooth pointer & orbit damping
  pointer.sx += (pointer.x - pointer.sx) * 0.08;
  pointer.sy += (pointer.y - pointer.sy) * 0.08;
  if (renderProgress < 0.7) {
    orbit.tyaw *= 0.92;
    orbit.tpitch *= 0.92;
  }
  orbit.yaw += (orbit.tyaw - orbit.yaw) * 0.12;
  orbit.pitch += (orbit.tpitch - orbit.pitch) * 0.12;

  if (renderer) {
    renderWebGL(renderProgress, time, layout);
  } else {
    renderFallback2D(renderProgress, time, layout);
  }

  // The final view is still unless the visitor moves the pointer. Do not
  // redraw a million splats each frame while the user reads or pauses.
  if (
    (!reduced.matches && renderProgress < 0.84) ||
    renderProgress !== targetProgress ||
    Math.abs(orbit.yaw - orbit.tyaw) + Math.abs(orbit.pitch - orbit.tpitch) > 0.00004 ||
    Math.abs(pointer.x - pointer.sx) + Math.abs(pointer.y - pointer.sy) > 0.0005
  )
    scheduleTick();

  if (!firstFrameRendered) {
    firstFrameRendered = true;
    loadTimings.readyMs = Math.round(performance.now() - startMs);
    if (!readySent) {
      readySent = true;
      try {
        window.parent.postMessage({ type: 'flowsplat:ready', webgl: !!renderer }, '*');
      } catch (_) {}
    }
  }
}

// =========================================================================
// Progressive 3-Tier Asset Loader (Relative paths for GitHub Pages subpath!)
// =========================================================================
async function fetchBin(relPath) {
  const res = await fetch(relPath);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${relPath}`);
  return res.arrayBuffer();
}

function sampleFallbackPoints(u16, stride = 9, sMax = 2.533333) {
  // Odd stride coprime to 2 preserves uniform Sobol coverage across all 8 octants!
  const total = Math.floor(u16.length / 3);
  const count = Math.ceil(total / stride);
  const out = new Float32Array(count * 3);
  const sc = (2 * sMax) / 65535;
  let j = 0;
  for (let i = 0; i < total; i += stride) {
    out[j++] = u16[3 * i] * sc - sMax;
    out[j++] = u16[3 * i + 1] * sc - sMax;
    out[j++] = u16[3 * i + 2] * sc - sMax;
  }
  return out;
}

let detailRequested = false;
function requestDetail() {
  if (!full || !renderer || !loadTimings.tier2Ms || detailRequested || targetProgress < 0.01 || !isActive())
    return;
  detailRequested = true;
  if (review.active && review.variants[0]) review.variants[0].state = 'loading-detail';
  updateReviewUI();
  fetchBin(dataPath + 'detail.bin')
    .then((bytes) => {
      renderer.uploadLod1(bytes);
      loadTimings.fullMs = Math.round(performance.now() - startMs);
      if (review.active && review.variants[0]) review.variants[0].state = 'full';
      updateReviewUI();
      scheduleTick();
      if (review.active && review.variants.length > 1) {
        ensureReviewVariant(review.rightIdx, true);
        if (review.mode === 'single') ensureReviewVariant(review.singleIdx, true);
      }
    })
    .catch((error) => {
      detailRequested = false;
      console.warn('Using the compact patio', error);
    });
}

// =========================================================================
// Private Local Review Switch & Scissor Wipe (only when data/review/index.json exists)
// =========================================================================
function resolveVariantIndex(idxOrId) {
  if (typeof idxOrId === 'number' && idxOrId >= 0 && idxOrId < review.variants.length) return idxOrId;
  return review.variants.findIndex((v) => v.id === String(idxOrId));
}

function getReviewSnapshot() {
  return {
    active: review.active,
    mode: review.mode,
    split: review.split,
    leftIdx: review.leftIdx,
    rightIdx: review.rightIdx,
    singleIdx: review.singleIdx,
    variants: review.variants.map((v) => ({
      id: v.id,
      label: v.label,
      state: v.state,
      splatsLoaded: v.slot ? v.slot.splatsLoaded : 0,
    })),
  };
}

function setReviewMode(mode) {
  if (mode === 'wipe' && review.variants.length < 2) mode = 'single';
  review.mode = mode;
  if (mode === 'wipe') {
    ensureReviewVariant(review.leftIdx, detailRequested);
    ensureReviewVariant(review.rightIdx, detailRequested);
  } else {
    ensureReviewVariant(review.singleIdx, detailRequested || true);
  }
  updateReviewUI();
  scheduleTick();
}

function syncReviewWipeOverlay(p) {
  if (!reviewWipeEl) return;
  const show = review.active && review.mode === 'wipe' && review.variants.length >= 2 && p >= 0.58;
  reviewWipeEl.hidden = !show;
  if (!show) return;
  const alpha = seg(p, 0.58, 0.64, smooth);
  reviewWipeEl.style.opacity = alpha.toFixed(3);
  reviewWipeEl.style.setProperty('--split', `${(review.split * 100).toFixed(2)}%`);
  const leftV = review.variants[review.leftIdx];
  const rightV = review.variants[review.rightIdx];
  if (rvTagLEl && leftV) {
    rvTagLEl.textContent = leftV.label;
    rvTagLEl.hidden = review.split < 0.14;
  }
  if (rvTagREl && rightV) {
    rvTagREl.textContent = rightV.label;
    rvTagREl.hidden = review.split > 0.88;
    // Drop right tag below the top-right Review panel if wipe approaches it
    const panelLeft = cssW - (reviewUiEl ? reviewUiEl.offsetWidth + 28 : 300);
    rvTagREl.style.top = review.split * cssW + 145 > panelLeft ? '164px' : '88px';
  }
}

function updateReviewUI() {
  if (!review.active || !reviewUiEl) return;
  reviewUiEl.hidden = false;
  if (rvModeWipeEl) {
    rvModeWipeEl.hidden = review.variants.length < 2;
    rvModeWipeEl.classList.toggle('on', review.mode === 'wipe');
  }
  if (rvModeSingleEl) {
    rvModeSingleEl.classList.toggle('on', review.mode === 'single');
  }

  // Loading / split status readout
  if (rvStatusEl) {
    const activeIdxs =
      review.mode === 'wipe' ? [review.leftIdx, review.rightIdx] : [review.singleIdx];
    const pending = activeIdxs.some((i) => {
      const s = review.variants[i]?.state;
      return s && s !== 'full';
    });
    rvStatusEl.textContent = pending
      ? 'Loading…'
      : review.mode === 'wipe'
        ? `${Math.round(review.split * 100)}%`
        : '';
  }

  if (!rvControlsEl) return;
  rvControlsEl.textContent = '';

  if (review.mode === 'wipe' && review.variants.length >= 2) {
    if (review.variants.length > 2) {
      const makeSel = (side, currentIdx, onChange) => {
        const lbl = document.createElement('label');
        lbl.style.display = 'inline-flex';
        lbl.style.alignItems = 'center';
        lbl.style.gap = '4px';
        lbl.textContent = side;
        const sel = document.createElement('select');
        sel.className = 'rv-sel';
        review.variants.forEach((v, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = v.label;
          if (idx === currentIdx) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.onchange = () => onChange(Number(sel.value));
        lbl.appendChild(sel);
        return lbl;
      };
      rvControlsEl.appendChild(
        makeSel('L', review.leftIdx, (idx) => {
          review.leftIdx = idx;
          ensureReviewVariant(idx, true);
          updateReviewUI();
          scheduleTick();
        }),
      );
      rvControlsEl.appendChild(
        makeSel('R', review.rightIdx, (idx) => {
          review.rightIdx = idx;
          ensureReviewVariant(idx, true);
          updateReviewUI();
          scheduleTick();
        }),
      );
    } else {
      // Compact quick-flip pills + swap button for 2 variants
      review.variants.forEach((v, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rv-pill';
        btn.innerHTML = `<kbd>${idx + 1}</kbd>${v.label}`;
        btn.title = `Show ${v.label} alone (key ${idx + 1})`;
        btn.onclick = () => {
          review.mode = 'single';
          review.singleIdx = idx;
          ensureReviewVariant(idx, true);
          updateReviewUI();
          scheduleTick();
        };
        rvControlsEl.appendChild(btn);
      });
    }
  } else {
    review.variants.forEach((v, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rv-pill' + (idx === review.singleIdx ? ' on' : '');
      btn.innerHTML = `<kbd>${idx + 1}</kbd>${v.label}`;
      btn.onclick = () => {
        review.singleIdx = idx;
        ensureReviewVariant(idx, true);
        updateReviewUI();
        scheduleTick();
      };
      rvControlsEl.appendChild(btn);
    });
  }
  syncReviewWipeOverlay(renderProgress);
}

async function ensureReviewVariant(idx, wantDetail) {
  if (!review.active || !renderer) return;
  const v = review.variants[idx];
  if (!v) return;
  if (idx === 0) {
    if (wantDetail) requestDetail();
    return;
  }
  if (v.state === 'idle') {
    v.state = 'loading';
    updateReviewUI();
    try {
      const [vMeta, flowBuf, lod0Buf, lod1Buf] = await Promise.all([
        fetch(v.path + 'meta.json').then((r) => r.json()),
        fetchBin(v.path + 'flow.bin'),
        fetchBin(v.path + 'lod0.bin'),
        fetchBin(v.path + 'lod1.bin'),
      ]);
      v.meta = vMeta;
      v.slot = renderer.createSplatSlot(vMeta);
      const flowU16 = new Uint16Array(flowBuf);
      const state5U16 = flowU16.subarray(4 * vMeta.nFlow * 3);
      v.slot.uploadLod0(lod0Buf, state5U16, false);
      v.slot.uploadLod1(lod1Buf);
      v.state = 'compact';
      updateReviewUI();
      scheduleTick();
      if (v.detailRequested || wantDetail || detailRequested) {
        await loadReviewVariantDetail(v);
      }
    } catch (err) {
      v.state = 'idle';
      console.warn('Failed to load review variant', v.id, err);
      updateReviewUI();
    }
    return;
  }
  if (wantDetail) {
    v.detailRequested = true;
    if (v.state === 'compact') {
      await loadReviewVariantDetail(v);
    }
  }
}

async function loadReviewVariantDetail(v) {
  if (v.state !== 'compact') return;
  v.state = 'loading-detail';
  updateReviewUI();
  try {
    const bytes = await fetchBin(v.path + 'detail.bin');
    v.slot.uploadLod1(bytes);
    v.state = 'full';
    updateReviewUI();
    scheduleTick();
  } catch (err) {
    v.state = 'compact';
    console.warn('Failed to load review detail', v.id, err);
    updateReviewUI();
  }
}

function wireReviewEvents() {
  if (reviewUiEl) {
    reviewUiEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  }
  if (rvModeWipeEl) rvModeWipeEl.onclick = () => setReviewMode('wipe');
  if (rvModeSingleEl) rvModeSingleEl.onclick = () => setReviewMode('single');

  if (rvHandleEl) {
    const moveWipe = (clientX) => {
      review.split = clamp(clientX / Math.max(1, cssW), 0.05, 0.95);
      updateReviewUI();
      scheduleTick();
    };
    rvHandleEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      review.draggingWipe = true;
      rvHandleEl.classList.add('drag');
      try {
        rvHandleEl.setPointerCapture(e.pointerId);
      } catch (_) {}
      moveWipe(e.clientX);
    });
    rvHandleEl.addEventListener('pointermove', (e) => {
      if (!review.draggingWipe) return;
      e.stopPropagation();
      moveWipe(e.clientX);
    });
    const endWipe = (e) => {
      if (!review.draggingWipe) return;
      e.stopPropagation();
      review.draggingWipe = false;
      rvHandleEl.classList.remove('drag');
    };
    rvHandleEl.addEventListener('pointerup', endWipe);
    rvHandleEl.addEventListener('pointercancel', endWipe);
  }

  window.addEventListener('keydown', (e) => {
    if (!review.active || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key >= '1' && e.key <= '9') {
      const idx = Number(e.key) - 1;
      if (idx < review.variants.length) {
        review.mode = 'single';
        review.singleIdx = idx;
        ensureReviewVariant(idx, true);
        updateReviewUI();
        scheduleTick();
      }
    } else if (e.key === 'w' || e.key === 'W') {
      if (review.variants.length >= 2) {
        setReviewMode(review.mode === 'wipe' ? 'single' : 'wipe');
      }
    }
  });
}

async function probeReviewVariants() {
  if (!ALLOW_REVIEW_PROBE) return null;
  try {
    const res = await fetch('./data/review/index.json');
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) return null;
    return list
      .filter((item) => item && typeof item.path === 'string' && item.id)
      .map((item) => ({
        id: String(item.id),
        label: String(item.label || item.id),
        path: item.path.endsWith('/') ? item.path : item.path + '/',
        meta: null,
        slot: null,
        state: 'idle',
        detailRequested: false,
      }));
  } catch (_) {
    return null;
  }
}

async function boot() {
  startMs = performance.now();
  try {
    // Optional local-only review mode: activates only if data/review/index.json has entries.
    const reviewVariants = await probeReviewVariants();
    if (reviewVariants && reviewVariants.length > 0) {
      review.active = true;
      review.variants = reviewVariants;
      review.mode = reviewVariants.length >= 2 ? 'wipe' : 'single';
      review.leftIdx = 0;
      review.rightIdx = Math.min(1, reviewVariants.length - 1);
      review.singleIdx = 0;
      dataPath = reviewVariants[0].path;
      wireReviewEvents();
    }

    // Tier 0: meta.json (7 KB) + cube.bin (240 KB) — instant first paint!
    const [metaRes, cubeBuf] = await Promise.all([
      fetch(dataPath + 'meta.json').then((r) => r.json()),
      fetchBin(dataPath + 'cube.bin'),
    ]);
    meta = metaRes;
    loadTimings.metaMs = Math.round(performance.now() - startMs);
    loadTimings.cubeMs = loadTimings.metaMs;
    cubeEdges = buildCubeEdges(meta.sMax);

    if (!FORCE_FALLBACK) {
      try {
        renderer = createRenderer(glCanvas, meta);
      } catch (err) {
        console.warn('WebGL2 init failed, using 2D fallback:', err);
        renderer = null;
      }
    }

    if (review.active && renderer) {
      review.variants[0].meta = meta;
      review.variants[0].slot = renderer.defaultSlot;
      review.variants[0].state = 'loading';
      updateReviewUI();
    } else if (review.active && !renderer) {
      review.active = false;
    }

    handleResize();

    if (renderer) {
      renderer.uploadCube(cubeBuf);
    } else {
      glCanvas.style.display = 'none';
      fallbackState = { pts0: sampleFallbackPoints(new Uint16Array(cubeBuf), 9, meta.sMax), pts5: null };
    }

    // Start rendering immediately at Tier 0 (respecting visibility/offscreen state)!
    if (isActive()) {
      scheduleTick();
    } else {
      // Ensure ready is signaled even if initially mounted off-screen
      if (!readySent) {
        readySent = true;
        try {
          window.parent.postMessage({ type: 'flowsplat:ready', webgl: !!renderer }, '*');
        } catch (_) {}
      }
    }

    // Tier 1 (background): 4 photos + 5-stage flow trajectories + 40K 1:1 LOD0 splats
    for (let k = 0; k < 4; k++) {
      photoImgs[k].onload = scheduleTick;
      photoImgs[k].decoding = 'async';
      photoImgs[k].src = `./data/photo${k}.jpg`;
    }

    const [flowBuf, lod0Buf] = await Promise.all([
      fetchBin(dataPath + 'flow.bin'),
      fetchBin(dataPath + 'lod0.bin'),
    ]);
    if (renderer) {
      renderer.uploadFlow(flowBuf);
      renderer.uploadLod0(lod0Buf);
    } else if (fallbackState) {
      const flowU16 = new Uint16Array(flowBuf);
      const state5Off = 4 * meta.nFlow * 3;
      fallbackState.pts5 = sampleFallbackPoints(flowU16.subarray(state5Off), 9, meta.sMax);
    }
    scheduleTick();
    loadTimings.tier1Ms = Math.round(performance.now() - startMs);

    // Load a compact patio first. Desktop detail follows once the story starts.
    if (renderer) {
      const lod1Buf = await fetchBin(dataPath + 'lod1.bin');
      renderer.uploadLod1(lod1Buf);
      if (review.active && review.variants[0]) {
        review.variants[0].state = 'compact';
        updateReviewUI();
      }
      scheduleTick();
      loadTimings.tier2Ms = Math.round(performance.now() - startMs);
      requestDetail();
      if (review.active && review.variants.length > 1) {
        ensureReviewVariant(review.rightIdx, false);
      }
    }
  } catch (err) {
    console.error('FlowSplat intro boot error:', err);
    // Still signal ready so parent is never stuck waiting
    if (!readySent) {
      readySent = true;
      try {
        window.parent.postMessage({ type: 'flowsplat:ready', webgl: !!renderer }, '*');
      } catch (_) {}
    }
  }
}

boot();
