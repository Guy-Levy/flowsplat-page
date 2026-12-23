import { FlowRenderer, TIMELINE, clamp, loadFlow, loadManifest, seg } from './flow3d.js';

// Local refinement of real scenes. Everything shown is recorded model output, packed by scripts/pack_refine.py:
// a manifest per scene with its regions, counts and images, and the flow samples for the animation. No count or label
// is written here.
const SCENE_IDS = ['gw', 'temple', 'stout'];

const fmtInt = (n) => n.toLocaleString('en-US');
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const byId = (id) => document.getElementById(id);

const el = {
  root: byId('app'),
  tabs: Array.from(document.querySelectorAll('.scene-tab')),
  btnReset: byId('btn-reset'),

  sceneFrame: byId('scene-frame'),
  sceneImg: byId('scene-img'),
  sceneOverlays: byId('scene-overlays'),
  regionOutlines: byId('region-outlines'),
  regionButtons: byId('region-buttons'),
  sceneStatus: byId('scene-status'),
  sceneHintText: byId('scene-hint-text'),
  btnRefine: byId('btn-refine'),

  flowLayer: byId('flow-layer'),
  flowCanvas: byId('flow-canvas'),
  captionSlots: Array.from(document.querySelectorAll('#flow-caption .caption-slot')),

  compareLayer: byId('compare-layer'),
  beforeImg: byId('before-img'),
  afterImg: byId('after-img'),
  afterCapLevel: byId('after-cap-level'),

  stepItems: Array.from(document.querySelectorAll('.step-item')),

  levelDock: byId('level-dock'),
  levelReadout: byId('level-readout'),
  levelCounts: byId('level-counts'),
  levelSlider: byId('level-slider'),
  levelStops: byId('level-stops'),
  levelHint: byId('level-hint'),

  footnoteText: byId('footnote-text'),
  liveAnnounce: byId('live-announce'),
};

const state = {
  scene: null, // the scene's manifest
  flow: null, // its decoded flow samples
  noFlow: false,
  region: null, // index into scene.regions
  phase: 'idle', // 'idle' | 'selected' | 'animating' | 'refined'
  levelIndex: 0,
  sliderInView: false,
  sliderUsed: false, // for the rest of the visit
  animTime: 0,
  lastTickPerf: performance.now(),
  loadToken: 0,
  captionSlot: 0,
  captionHtml: el.captionSlots[0].innerHTML,
};

const renderer = new FlowRenderer(el.flowCanvas);
const region = () => (state.region == null ? null : state.scene.regions[state.region]);
const image = (name) => `assets/${name}`;

function announce(msg) {
  el.liveAnnounce.textContent = '';
  requestAnimationFrame(() => {
    el.liveAnnounce.textContent = msg;
  });
}

function setCaption(html) {
  if (html === state.captionHtml) return;
  state.captionHtml = html;
  const next = state.captionSlot ^ 1;
  const prev = state.captionSlot;
  state.captionSlot = next;
  el.captionSlots[next].innerHTML = html;
  el.captionSlots[next].classList.add('is-active');
  el.captionSlots[next].removeAttribute('aria-hidden');
  el.captionSlots[prev].classList.remove('is-active');
  el.captionSlots[prev].setAttribute('aria-hidden', 'true');
}

function setSrc(img, src) {
  if (img.getAttribute('src') !== src) img.src = src;
}

function preloadLevels(r) {
  for (const src of Object.values(r.crop.images)) new Image().src = image(src);
}

// ---------------------------------------------------------------- density levels

function updateSliderUI() {
  const { levels } = state.scene;
  const r = region();
  const index = state.levelIndex;
  const lvl = levels[index];
  const unlocked = state.phase === 'refined';

  el.levelDock.classList.toggle('is-locked', !unlocked);
  el.levelSlider.disabled = !unlocked;
  el.levelSlider.value = String(index);
  el.levelSlider.style.setProperty(
    '--p',
    `calc(var(--r) + (100% - 2 * var(--r)) * ${index / (levels.length - 1)})`,
  );
  el.levelHint.style.setProperty('--at', String(index / (levels.length - 1)));
  updateHint();
  el.levelSlider.setAttribute('aria-valuetext', `${lvl}× local density`);
  el.levelReadout.innerHTML = `<b>${lvl}&times;</b> local density`;

  if (state.phase !== 'refined') {
    el.levelCounts.textContent = 'Refine a region to compare density levels';
  } else {
    el.levelCounts.textContent = `${fmtInt(r.counts[lvl])} Gaussians in region · ${state.scene.views} input views`;
  }

  if (r) {
    setSrc(el.beforeImg, image(r.crop.images[1]));
    setSrc(el.afterImg, image(r.crop.images[lvl]));
    el.beforeImg.alt = `${r.label} before refinement (1×)`;
    el.afterImg.alt = `${r.label} at ${lvl}× density`;
  }
  el.afterCapLevel.textContent = `${lvl}× density`;

  el.levelStops.querySelectorAll('.stop-btn').forEach((b, i) => {
    b.disabled = !unlocked;
    b.classList.toggle('is-on', i === index);
  });
}

/** The arrows beside the slider's thumb: while it can be used and is in view, until it has been used once. */
function updateHint() {
  el.levelHint.classList.toggle('on', state.phase === 'refined' && state.sliderInView && !state.sliderUsed);
}

function setLevel(index) {
  if (state.phase !== 'refined') return;
  state.levelIndex = index;
  updateSliderUI();
}

function buildSliderStops() {
  const { levels, label } = state.scene;
  el.levelSlider.max = String(levels.length - 1);
  el.levelSlider.setAttribute('aria-label', `Refinement level for ${label}`);
  el.levelStops.replaceChildren(
    ...levels.map((lvl, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stop-btn';
      btn.textContent = `${lvl}×`;
      btn.style.left = `calc(var(--r) + (100% - 2 * var(--r)) * ${i / (levels.length - 1)})`;
      btn.addEventListener('click', () => setLevel(i));
      return btn;
    }),
  );
}

// ---------------------------------------------------------------- scene and regions

/** Where a region's label goes: under its outline, else inside a wide one, else above it. */
function labelPlace(outline) {
  const xs = outline.map((p) => p[0]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const crossings = outline.flatMap(([x0, y0], i) => {
    const [x1, y1] = outline[(i + 1) % outline.length];
    return (x0 <= x) === (x1 <= x) ? [] : [y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)];
  });
  const top = Math.min(...crossings),
    bottom = Math.max(...crossings);
  if (bottom < 0.88) return { x, y: bottom, place: '' };
  if (Math.max(...xs) - Math.min(...xs) > 0.25) return { x, y: bottom, place: 'is-inside' };
  return { x, y: top, place: 'is-above' };
}

function buildRegions() {
  const { regions } = state.scene;
  el.sceneOverlays.replaceChildren(
    ...regions.map((r) => Object.assign(new Image(), { src: image(r.overlay), alt: '' })),
  );
  el.regionOutlines.replaceChildren(
    ...regions.map((r) => {
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      shape.setAttribute('points', r.outline.map(([x, y]) => `${100 * x},${100 * y}`).join(' '));
      return shape;
    }),
  );
  el.regionButtons.replaceChildren(
    ...regions.map((r, i) => {
      const { x, y, place } = labelPlace(r.outline);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `region-btn ${place}`;
      btn.dataset.region = r.id;
      if (i === 0) btn.id = 'region-hit';
      btn.textContent = r.label;
      btn.style.left = `clamp(42px, ${100 * x}%, 100% - 42px)`;
      btn.style.top = `${100 * y}%`;
      return btn;
    }),
  );
}

/** The region under a pointer: the one it is inside, else the nearest within a finger's radius. */
function regionAt(e) {
  const button = e.target.closest('.region-btn');
  if (button) return [...el.regionButtons.children].indexOf(button);
  const box = el.sceneFrame.getBoundingClientRect();
  const px = e.clientX - box.left,
    py = e.clientY - box.top;
  let best = -1,
    nearest = 22;
  state.scene.regions.forEach((r, i) => {
    const points = r.outline.map(([x, y]) => [x * box.width, y * box.height]);
    let inside = false,
      distance = Infinity;
    points.forEach(([x0, y0], k) => {
      const [x1, y1] = points[(k + 1) % points.length];
      if (y0 > py !== y1 > py && px < x0 + ((x1 - x0) * (py - y0)) / (y1 - y0)) inside = !inside;
      const u = clamp(((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2));
      distance = Math.min(distance, Math.hypot(px - x0 - u * (x1 - x0), py - y0 - u * (y1 - y0)));
    });
    if (inside) distance = 0;
    if (distance < nearest) {
      nearest = distance;
      best = i;
    }
  });
  return best;
}

function hoverRegion(index) {
  if (state.phase === 'animating') index = -1;
  for (const list of [el.regionOutlines.children, el.regionButtons.children]) {
    [...list].forEach((node, i) => node.classList.toggle('is-hover', i === index));
  }
  el.sceneFrame.style.cursor = index >= 0 ? 'pointer' : '';
}

/** Select a region. A second press on the selected one clears it, until it has been refined. */
function selectRegion(index) {
  if (!state.scene || state.phase === 'animating') return;
  const same = index === state.region;
  if (same && state.phase === 'refined') return;
  if (same) return resetStage();
  state.region = index;
  state.phase = 'selected';
  state.levelIndex = state.scene.levels.indexOf(state.scene.level);
  frameRegion();
  updateUI();
  announce(
    `Selected ${region().label}, ${fmtInt(region().selected)} Gaussians. Press Refine ${state.scene.level}×.`,
  );
}

function frameRegion() {
  renderer.orbitYaw = renderer.orbitPitch = 0;
  if (!state.flow) return;
  renderer.frame(
    state.region == null ? null : state.flow.regions[state.region],
    reducedMotionQuery.matches ? 0 : 1.1,
  );
}

async function selectScene(id) {
  const token = ++state.loadToken;
  let scene;
  try {
    scene = await loadManifest(id);
  } catch (err) {
    console.warn(err);
    if (token === state.loadToken) announce('This scene could not be loaded.');
    return;
  }
  if (token !== state.loadToken) return;
  Object.assign(state, { scene, flow: null, noFlow: false, region: null, phase: 'idle' });
  state.levelIndex = scene.levels.indexOf(scene.level);
  el.sceneFrame.style.aspectRatio = String(scene.scene.aspect);
  setSrc(el.sceneImg, image(scene.scene.image));
  el.sceneImg.alt = `${scene.label}, base reconstruction`;
  buildRegions();
  buildSliderStops();
  updateUI();
  announce(`Loaded ${scene.label}. Select a region to begin.`);

  try {
    const flow = await loadFlow(scene);
    if (token !== state.loadToken) return;
    state.flow = flow;
    renderer.setScene(flow);
    frameRegion();
  } catch (err) {
    if (token !== state.loadToken) return;
    console.warn(err);
    state.noFlow = true;
  }
  updateUI();
}

// ---------------------------------------------------------------- the widget's state on screen

function setStepProgress(...values) {
  el.stepItems.forEach((item, idx) => {
    const p = clamp(values[idx]);
    item.querySelector('.step-fill').style.width = `${(p * 100).toFixed(1)}%`;
    item.classList.toggle('is-active', p > 0.001 && p < 0.999);
    item.classList.toggle('is-done', p >= 0.999);
  });
}

function footnote() {
  const { level } = state.scene;
  const r = region();
  if (!r) return 'Each region is refined on its own.';
  const drawn = r.drawn < r.new[level] ? ` The animation draws ${fmtInt(r.drawn)} of the new ones.` : '';
  return `${fmtInt(r.selected)} selected Gaussians become ${fmtInt(r.counts[level])} at ${level}×.${drawn}`;
}

function updateUI() {
  const { scene, phase } = state;
  const r = region();
  const isAnim = phase === 'animating';
  const isRef = phase === 'refined';

  el.root.dataset.phase = phase;
  el.root.dataset.scene = scene.id;
  if (!isAnim) {
    el.compareLayer.style.opacity = '';
    el.flowLayer.style.opacity = '';
  }

  // Topbar: scene thumbnails & persistent Reset
  el.tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.scene === scene.id)));
  el.btnReset.disabled = phase === 'idle';

  // Left pane
  el.sceneStatus.textContent = `${scene.views} input views · ${scene.base / 1024}K base`;
  el.sceneFrame.classList.toggle('is-selected', r != null);
  [...el.regionButtons.children].forEach((btn, i) => {
    const on = i === state.region;
    btn.disabled = isAnim;
    btn.setAttribute('aria-pressed', String(on));
    el.regionOutlines.children[i].classList.toggle('is-on', on);
    el.sceneOverlays.children[i].classList.toggle('is-on', on);
  });
  if (isAnim) hoverRegion(-1);
  el.sceneHintText.textContent = r
    ? `${r.label} · ${fmtInt(r.selected)} Gaussians`
    : scene.regions.length > 1
      ? 'Select a region to refine'
      : 'Select the outlined region';

  // Single persistent primary button: Refine -> Refine 32× -> Skip -> Replay
  const [label, mode, disabled] = {
    idle: ['Refine', 'idle', true],
    selected: [`Refine ${scene.level}×`, 'ready', !state.flow && !state.noFlow],
    animating: ['Skip', 'skip', false],
    refined: ['Replay', 'replay', !state.flow],
  }[phase];
  el.btnRefine.textContent = label;
  el.btnRefine.dataset.mode = mode;
  el.btnRefine.disabled = disabled;

  // Layer visibility
  if (!isAnim) {
    el.flowLayer.classList.toggle('is-hidden', isRef);
    el.compareLayer.classList.toggle('is-on', isRef);
  }
  if (r) el.compareLayer.style.setProperty('--ar', String(r.crop.size[0] / r.crop.size[1]));

  // Caption & step bar for non-animating phases
  if (phase === 'idle') {
    setCaption(
      state.noFlow
        ? '3D preview unavailable · select a region to inspect results'
        : 'Select a region to refine · drag to orbit',
    );
    setStepProgress(0, 0, 0, 0);
  } else if (phase === 'selected') {
    setCaption('Selected <span class="c-red">region points</span> highlighted · ready to refine');
    setStepProgress(1, 0, 0, 0);
  } else if (isRef) {
    setStepProgress(1, 1, 1, 1);
  }

  updateSliderUI();
  el.footnoteText.textContent = footnote();
  reportHeight();
}

// ---------------------------------------------------------------- running the refinement

function startRefine(forceAnimate = false) {
  if (window.innerWidth < 900) {
    el.flowCanvas
      .closest('.pane')
      .scrollIntoView({ block: 'center', behavior: reducedMotionQuery.matches ? 'instant' : 'smooth' });
  }
  preloadLevels(region());
  state.levelIndex = state.scene.levels.indexOf(state.scene.level);
  if (!state.flow || (reducedMotionQuery.matches && !forceAnimate)) {
    finishRefine();
    return;
  }
  state.phase = 'animating';
  state.animTime = 0;
  state.lastTickPerf = performance.now();
  renderer.start();
  el.flowLayer.classList.remove('is-hidden');
  el.compareLayer.classList.remove('is-on');
  updateUI();
  announce(`Refining ${region().label} at ${state.scene.level}× density.`);
}

function finishRefine() {
  state.phase = 'refined';
  renderer.orbitYaw = renderer.orbitPitch = 0;
  if (state.flow) renderer.frame(state.flow.regions[state.region], 0);
  updateUI();
  announce(
    `${region().label} refined at ${state.scene.level}×. Use the slider to compare density levels.`,
  );
}

function resetStage() {
  state.region = null;
  state.phase = 'idle';
  state.levelIndex = state.scene.levels.indexOf(state.scene.level);
  frameRegion();
  updateUI();
  announce('Region selection cleared.');
}

function updateAnimationFrame(t) {
  const T = TIMELINE;

  // Single progress indicator: 4-step bar (step 1 stays complete)
  setStepProgress(1, seg(t, T.invStart, T.invEnd), seg(t, T.sampleStart, T.sampleEnd), seg(t, T.fwdStart, T.fwdEnd));

  // Single quiet caption naming the current stage (cross-fades in place)
  if (t < T.sampleStart) {
    setCaption('Inverting <span class="c-red">selected points</span> to latent space');
  } else if (t < T.fwdStart) {
    setCaption(`<span class="c-green">Sampling ${state.scene.level}×</span> nearby points in latent space`);
  } else {
    setCaption('Mapping <span class="c-red">original</span> and <span class="c-green">new</span> points back to 3D');
  }

  // Simple, short cross-fade from 3D points directly to the before/after comparison
  if (t >= T.duration) {
    finishRefine();
  } else if (t >= T.fadeStart) {
    const fade = seg(t, T.fadeStart, T.duration);
    el.compareLayer.classList.add('is-on');
    el.compareLayer.style.opacity = fade.toFixed(3);
    el.flowLayer.style.opacity = (1 - fade).toFixed(3);
  }
}

// Main loop: draws the point cloud while its layer is visible
function tick(now) {
  if (!onScreen || document.hidden) return;
  raf = requestAnimationFrame(tick);
  const dt = clamp((now - state.lastTickPerf) / 1000, 0, 0.45);
  state.lastTickPerf = now;

  if (state.phase === 'animating') {
    state.animTime += dt;
    if (state.animTime < TIMELINE.duration) renderer.render(state.animTime);
    updateAnimationFrame(state.animTime);
  } else if (state.phase !== 'refined' && state.flow) {
    renderer.render(null, dt);
  }
}

// Pointer drag orbit on the point cloud (when idle / selected)
(() => {
  let last = null;
  el.flowCanvas.addEventListener('pointerdown', (e) => {
    if (state.phase === 'animating') return;
    last = e;
    el.flowCanvas.setPointerCapture(e.pointerId);
  });
  el.flowCanvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    // The side of the scene facing the viewer follows the pointer.
    renderer.orbitYaw -= (e.clientX - last.clientX) * 0.008;
    renderer.orbitPitch = clamp(renderer.orbitPitch - (e.clientY - last.clientY) * 0.006, -0.55, 0.55);
    last = e;
  });
  for (const type of ['pointerup', 'pointercancel']) el.flowCanvas.addEventListener(type, () => (last = null));
})();

// ---------------------------------------------------------------- events

el.tabs.forEach((btn) => btn.addEventListener('click', () => selectScene(btn.dataset.scene)));
el.sceneFrame.addEventListener('click', (e) => {
  const index = state.scene ? regionAt(e) : -1;
  if (index >= 0) selectRegion(index);
});
el.sceneFrame.addEventListener('pointermove', (e) => {
  if (state.scene && e.pointerType === 'mouse') hoverRegion(regionAt(e));
});
el.sceneFrame.addEventListener('pointerleave', () => hoverRegion(-1));
el.btnRefine.addEventListener('click', () => {
  if (state.phase === 'selected') startRefine();
  else if (state.phase === 'animating') finishRefine();
  else if (state.phase === 'refined') startRefine(true);
});
el.btnReset.addEventListener('click', resetStage);
el.levelSlider.addEventListener('input', () => setLevel(Number(el.levelSlider.value)));

const sliderBox = el.levelSlider.closest('.slider-wrap');
for (const type of ['pointerdown', 'keydown', 'input', 'click']) {
  sliderBox.addEventListener(type, (e) => {
    if (state.phase !== 'refined' || e.key === 'Tab' || e.key === 'Shift') return; // passing through is not using it
    state.sliderUsed = true;
    updateHint();
  });
}
new IntersectionObserver(
  ([entry]) => {
    state.sliderInView = entry.intersectionRatio > 0.98;
    updateHint();
  },
  { threshold: [0, 0.99] },
).observe(sliderBox);

// Natural-height iframe protocol: ResizeObserver -> parent postMessage({ type: 'flowsplat:height', height })
let lastPostedHeight = 0;
function reportHeight() {
  const h = Math.ceil(el.root.getBoundingClientRect().height);
  if (h > 0 && h !== lastPostedHeight) {
    lastPostedHeight = h;
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'flowsplat:height', height: h }, '*');
    }
  }
}

new ResizeObserver(reportHeight).observe(el.root);
window.addEventListener('load', reportHeight);
window.addEventListener('resize', reportHeight);

let onScreen = false,
  raf = 0;
function resume() {
  cancelAnimationFrame(raf);
  state.lastTickPerf = performance.now();
  if (onScreen && !document.hidden) raf = requestAnimationFrame(tick);
}
new IntersectionObserver(([entry]) => {
  onScreen = entry.isIntersecting;
  resume();
}).observe(document.documentElement);
document.addEventListener('visibilitychange', resume);
selectScene('gw').then(() => SCENE_IDS.forEach((id) => loadManifest(id).catch(() => {})));
