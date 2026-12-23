// Synchronized HiDPI 2D vector overlay for FlowSplat interactive intro:
// - 4 real input patio photos (vertical stack on the left, or a row at the top on phones)
// - Normalizing flow & Point transformer architectural diagrams with animated signal pulses
// - One output connecting the model to a projected Gaussian and its neighbors
// - Spare Helvetica Neue in-scene labels only (no website chrome/nav/captions)

import { clamp, lerp, smooth, smoother, seg } from './renderer.js';

const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const CYAN = [99, 190, 232];
const GOLD = [238, 220, 138];
const WHITE = [242, 244, 248];

const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(a, 0, 1).toFixed(4)})`;

/** Compute responsive layout coordinates strictly inside safe band [9%..83%] of viewport.
 *  Desktop layout whenever W/H > 1.2 (including short landscape phones) or (W >= 760 && W/H >= 0.92). */
export function computeLayout(W, H) {
  const aspectWH = W / Math.max(1, H);
  const isMobile = !(aspectWH > 1.2 || (W >= 760 && aspectWH >= 0.92));
  const topSafe = H * 0.095;
  const botSafe = H * 0.825;
  const safeH = Math.max(110, botSafe - topSafe);
  const midY = (topSafe + botSafe) * 0.5;

  if (!isMobile) {
    const aspect = 273 / 512;
    const gap = clamp(safeH * 0.022, 5, 16);
    let photoW = clamp(W * 0.146, 86, 224);
    let photoH = photoW * aspect;
    const maxStackH = safeH * 0.88;
    if (4 * photoH + 3 * gap > maxStackH) {
      photoH = Math.max(24, (maxStackH - 3 * gap) / 4);
      photoW = photoH / aspect;
    }
    const stackH = 4 * photoH + 3 * gap;
    const photoX = clamp(W * 0.04, 16, 68);
    const stackTop = midY - stackH * 0.5;
    const photos = [0, 1, 2, 3].map((k) => ({
      x: photoX,
      y: stackTop + k * (photoH + gap),
      w: photoW,
      h: photoH,
      r: clamp(photoW * 0.055, 4, 11),
    }));

    const photoRight = photoX + photoW;
    const netGap = clamp(W * 0.035, 18, 60);
    const netW = clamp(W * 0.18, 112, 314);
    const netH = Math.min(stackH * 0.83, netW * 1.3, 364);
    const netCX = photoRight + netGap + netW * 0.5;
    const netCY = midY;

    return {
      isMobile: false,
      isCompact: H < 520,
      W,
      H,
      topSafe,
      botSafe,
      midY,
      photos,
      net: { cx: netCX, cy: netCY, w: netW, h: netH },
      sceneCenter: { x: 0.7, y: 0.465 },
      heroCube: { x: 0.7, y: 0.5, widthFrac: 0.44 },
    };
  }

  // Mobile / portrait layout, read from top to bottom: a row of 4 photos, the model box,
  // then the primitives. The page draws its header above and its narration below this band.
  const aspect = 273 / 512;
  const bandTop = (W > 760 ? 78 : 60) + clamp(H * 0.021, 9, 20);
  const bandBot = H - 130 - 2.4 * clamp(W * 0.046, 17, 24);
  const margin = clamp(W * 0.05, 14, 40);
  const gap = clamp(W * 0.016, 5, 12);
  const photoW = Math.min((W - 2 * margin - 3 * gap) / 4, (H * 0.075) / aspect);
  const photoH = photoW * aspect;
  const rowX = (W - 4 * photoW - 3 * gap) / 2;
  const photos = [0, 1, 2, 3].map((k) => ({
    x: rowX + k * (photoW + gap),
    y: bandTop,
    w: photoW,
    h: photoH,
    r: 5,
  }));

  // The box keeps its top edge and grows downward when it becomes the point transformer.
  const netTop = bandTop + photoH + clamp(H * 0.041, 22, 46);
  const netW = clamp(W * 0.74, 236, 400);
  const netH = clamp(H * 0.154, 112, 160);
  const flowH = netH * 0.64;

  // The cube takes the room below the flow box, at most as large as on the opening screen.
  const cubeRoom = bandBot - netTop - flowH;
  const cubeH = Math.max(60, Math.min(W * 0.67, cubeRoom - 44));
  const cubeTop = netTop + flowH + (cubeRoom - cubeH) * 0.52;
  // The query Gaussian sits in the lower part of the room below the transformer box.
  const focusY = lerp(netTop + netH, bandBot, 0.62);

  return {
    isMobile: true,
    W,
    H,
    topSafe,
    botSafe,
    midY,
    bandBot,
    photos,
    net: { cx: W / 2, cy: netTop + netH / 2, w: netW, h: netH, top: netTop, flowH },
    cube: { top: cubeTop, h: cubeH },
    sceneCenter: { x: 0.5, y: (cubeTop + cubeH / 2) / H },
    // The close camera shows the query 8.8% of the height below the centre of the view.
    focusCenter: { y: focusY / H - 0.088 },
    heroCube: { x: 0.5, y: 0.61, widthFrac: 0.72 },
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function evalCubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const u2 = u * u,
    t2 = t * t;
  const a = u2 * u,
    b = 3 * u2 * t,
    c = 3 * u * t2,
    d = t2 * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

/** Draw a glowing animated pulse streak travelling along a cubic Bezier curve. */
function drawBezierPulse(ctx, p0, p1, p2, p3, head, color, alpha, width = 2.0, trailLen = 0.26) {
  if (alpha <= 0.004 || head <= 0 || head >= 1 + trailLen) return;
  const steps = 10;
  ctx.lineCap = 'round';
  for (let i = 0; i < steps; i++) {
    const t0 = clamp(head - trailLen * (1 - i / steps));
    const t1 = clamp(head - trailLen * (1 - (i + 1) / steps));
    if (t1 <= t0 + 0.001) continue;
    const a0 = evalCubic(p0, p1, p2, p3, t0);
    const a1 = evalCubic(p0, p1, p2, p3, t1);
    const frac = (i + 1) / steps;
    const fadeEnds = Math.sin(Math.PI * clamp((t0 + t1) * 0.5));
    const segAlpha = alpha * (frac * frac) * (0.35 + 0.65 * fadeEnds);
    ctx.strokeStyle = rgba(color, segAlpha);
    ctx.lineWidth = width * (0.45 + 0.75 * frac);
    ctx.beginPath();
    ctx.moveTo(a0[0], a0[1]);
    ctx.lineTo(a1[0], a1[1]);
    ctx.stroke();
  }
  if (head > 0.02 && head < 0.98) {
    const pt = evalCubic(p0, p1, p2, p3, head);
    const fadeEnds = Math.sin(Math.PI * head);
    ctx.fillStyle = rgba(WHITE, alpha * 0.95 * fadeEnds);
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], width * 1.15, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function createOverlay(canvas) {
  const ctx = canvas.getContext('2d');
  let W = 1,
    H = 1,
    DPR = 1;

  function resize(cssW, cssH, dpr) {
    W = cssW;
    H = cssH;
    DPR = dpr;
    const pw = Math.max(1, Math.round(cssW * dpr));
    const ph = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
  }

  /**
   * Draw full 2D vector overlay for the current frame.
   * state = { p, time, layout, photoImgs, attention }
   */
  function draw(state) {
    const { p, time, layout, photoImgs, attention } = state;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // 1. Subtle top/bottom atmospheric scrim during full-bleed patio expansion (0.74 -> 1.0)
    //    so parent title/nav (top 9%) and caption/controls (bottom 17%) remain effortlessly legible with zero edge.
    const fullScrim = seg(p, 0.74, 0.85, smooth);
    if (fullScrim > 0.002) {
      const topG = ctx.createLinearGradient(0, 0, 0, H * 0.14);
      topG.addColorStop(0, `rgba(8,9,11,${(0.42 * fullScrim).toFixed(4)})`);
      topG.addColorStop(0.6, `rgba(8,9,11,${(0.14 * fullScrim).toFixed(4)})`);
      topG.addColorStop(1, 'rgba(8,9,11,0)');
      ctx.fillStyle = topG;
      ctx.fillRect(0, 0, W, H * 0.14);

      const botG = ctx.createLinearGradient(0, H * 0.78, 0, H);
      botG.addColorStop(0, 'rgba(8,9,11,0)');
      botG.addColorStop(0.45, `rgba(8,9,11,${(0.24 * fullScrim).toFixed(4)})`);
      botG.addColorStop(1, `rgba(8,9,11,${(0.58 * fullScrim).toFixed(4)})`);
      ctx.fillStyle = botG;
      ctx.fillRect(0, H * 0.78, W, H * 0.22);
    }

    // Overall presence of left photos & diagrams: enter 0.08..0.22, stay through 0.75, exit 0.75..0.83
    const exitFrac = seg(p, 0.75, 0.83, smoother);
    const exitFade = 1 - exitFrac;
    // Desktop slides along x, as its pipeline does; phones slide along y.
    const exitSlide = (layout.isMobile ? -26 : -52) * exitFrac;

    if (p < 0.075 || exitFade <= 0.002) return;

    // Soft atmospheric gradient mask keeping photo stack, diagram & labels completely clear of flying dots (p = 0.42..0.78)
    const zoomVeil = seg(p, 0.41, 0.48, smooth) * exitFade;
    if (zoomVeil > 0.004) {
      if (!layout.isMobile) {
        const veilW = Math.min(W * 0.56, layout.net.cx + layout.net.w * 1.32);
        const vg = ctx.createLinearGradient(0, 0, veilW, 0);
        vg.addColorStop(0, `rgba(8,9,11,${(0.97 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(0.56, `rgba(8,9,11,${(0.92 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(0.8, `rgba(8,9,11,${(0.62 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(1, 'rgba(8,9,11,0)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, veilW, H);
      } else {
        const veilH = layout.net.cy + layout.net.h * 1.05;
        const vg = ctx.createLinearGradient(0, 0, 0, veilH);
        vg.addColorStop(0, `rgba(8,9,11,${(0.97 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(0.72, `rgba(8,9,11,${(0.88 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(0.88, `rgba(8,9,11,${(0.5 * zoomVeil).toFixed(4)})`);
        vg.addColorStop(1, 'rgba(8,9,11,0)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, W, veilH);
      }
    }

    // 2. Four Input Photos (left stack on desktop, top row on phones)
    const photoTaps = [];
    for (let k = 0; k < 4; k++) {
      const enter = seg(p, 0.08 + k * 0.017, 0.155 + k * 0.017, smoother);
      const alpha = enter * exitFade;
      const box = layout.photos[k];
      const x = layout.isMobile ? box.x : box.x - (1 - enter) * 44 + exitSlide;
      const y = layout.isMobile ? box.y - (1 - enter) * 22 + exitSlide : box.y;
      const tap = layout.isMobile
        ? { x: x + box.w * 0.5, y: y + box.h, alpha }
        : { x: x + box.w, y: y + box.h * 0.5, alpha };
      photoTaps.push(tap);
      if (alpha <= 0.004) continue;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Soft ambient dark halo behind card
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      roundRectPath(ctx, x, y, box.w, box.h, box.r);
      ctx.fillStyle = '#101318';
      ctx.fill();
      ctx.shadowColor = 'transparent';

      // Clipped photo image
      ctx.save();
      roundRectPath(ctx, x, y, box.w, box.h, box.r);
      ctx.clip();
      const img = photoImgs[k];
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, x, y, box.w, box.h);
      } else {
        // Subtle placeholder shimmer before JPEG arrives
        const g = ctx.createLinearGradient(x, y, x + box.w, y + box.h);
        g.addColorStop(0, '#161b24');
        g.addColorStop(1, '#202836');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, box.w, box.h);
      }
      ctx.restore();

      // Subtle hairline border + faint conditioning sheen
      roundRectPath(ctx, x, y, box.w, box.h, box.r);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Small luminous output tap node, where the connector leaves
      const tapPulse = 0.9;
      ctx.fillStyle = rgba(CYAN, 0.75 * tapPulse);
      ctx.beginPath();
      ctx.arc(tap.x, tap.y, layout.isMobile ? 2.2 : 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // 3. Diagram Presence: Normalizing Flow (0.11..0.60) vs Point Transformer (0.56..0.82)
    const nfEnter = seg(p, 0.115, 0.195, smooth);
    const morphToPT = seg(p, 0.555, 0.615, smoother);
    const nfAlpha = nfEnter * (1 - morphToPT) * exitFade;
    const ptAlpha = morphToPT * exitFade;

    const net = layout.isMobile
      ? { ...layout.net, top: layout.net.top + exitSlide * 0.75 }
      : {
          cx: layout.net.cx + exitSlide * 0.75,
          cy: layout.net.cy,
          w: layout.net.w,
          h: layout.net.h,
        };

    if (nfAlpha + ptAlpha > 0.003)
      drawModel(ctx, {
        p,
        time,
        layout,
        net,
        photoTaps,
        alpha: nfAlpha + ptAlpha,
        morph: morphToPT,
        attention,
      });
  }
  return { resize, draw };
}

// The four photographs condition one model. Keep this outline in the same place
// as the content changes, so the moving samples are always the main subject.
function modelFrame(ctx, layout, net, photoTaps, transition) {
  const { cx, cy, w, h } = net;
  const mobile = layout.isMobile;
  const left = cx - w / 2;
  const right = cx + w / 2;
  const font = mobile ? clamp(w * 0.06, 15, 21) : Math.min(w * 0.102, h * 0.155, 25);
  const edge = mobile ? 12 : Math.min(16, w * 0.085);
  for (let i = 0; i < 4; i++) {
    const tap = photoTaps[i];
    ctx.beginPath();
    ctx.moveTo(tap.x, tap.y);
    if (mobile) {
      // Down from each photo into the top edge
      const x = cx + (i - 1.5) * w * 0.27;
      const bend = (net.top - tap.y) * 0.55;
      ctx.bezierCurveTo(tap.x, tap.y + bend, x, net.top - bend, x, net.top);
    } else {
      const y = cy + (i - 1.5) * h * 0.205;
      const bend = (left - tap.x) * 0.48;
      ctx.bezierCurveTo(tap.x + bend, tap.y, left - bend, y, left, y);
    }
    ctx.lineWidth = 1.35;
    ctx.strokeStyle = rgba(CYAN, 0.48 * tap.alpha);
    ctx.stroke();
  }
  const fill = ctx.createLinearGradient(left, cy - h / 2, right, cy + h / 2);
  fill.addColorStop(0, '#16242d');
  fill.addColorStop(1, '#0a1016');
  roundRectPath(ctx, left, cy - h / 2, w, h, edge);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(145,211,242,.66)';
  ctx.stroke();

  // On phones each title fades in place, clear of the diagram that appears below it.
  const flowY = mobile ? cy - h * 0.09 : cy - h * (0.06 + 0.27 * transition);
  const transformerY = mobile ? net.top + 8 + font * 0.68 : flowY;
  ctx.font = '500 ' + font + 'px ' + FONT_STACK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = rgba(WHITE, 1 - seg(transition, 0, 0.4));
  ctx.fillText('Normalizing flow', cx, flowY - font * 0.6);
  ctx.fillText('transformer', cx, flowY + font * 0.6);
  ctx.fillStyle = rgba(WHITE, seg(transition, 0.43, 0.94));
  ctx.fillText('Point transformer', cx, transformerY);
}

function drawModel(ctx, { p, time, layout, net, photoTaps, alpha, morph, attention }) {
  const mobile = layout.isMobile;
  const { cx, w } = net;
  const h = (net.h = lerp(mobile ? net.flowH : Math.min(w * 0.68, net.h * 0.83), net.h, morph));
  if (mobile) net.cy = net.top + h / 2;
  const cy = net.cy;
  const right = cx + w / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  modelFrame(ctx, layout, net, photoTaps, morph);
  if (morph < 1) {
    // Five blocks fill in step with the five recorded maps.
    const t = clamp((p - 0.24) / 0.22) * 5;
    const gap = w * 0.026,
      part = (w * 0.62 - gap * 4) / 5;
    for (let i = 0; i < 5; i++) {
      const x = cx - w * 0.31 + i * (gap + part),
        y = cy + h * 0.275;
      roundRectPath(ctx, x, y, part, 3, 1.5);
      ctx.fillStyle = rgba(WHITE, 0.18 * (1 - seg(morph, 0, 0.4)));
      ctx.fill();
      if (t > i) {
        roundRectPath(ctx, x, y, part * clamp(t - i), 3, 1.5);
        ctx.fillStyle = rgba(CYAN, 1 - seg(morph, 0, 0.4));
        ctx.fill();
      }
    }
    // A single fixed line indicates the map's output, with no streaks.
    const start = mobile ? [cx, cy + h / 2] : [right, cy];
    const end = mobile ? [cx, layout.cube.top + layout.cube.h * 0.06] : [layout.W * 0.49, cy];
    const line = ctx.createLinearGradient(...start, ...end);
    line.addColorStop(0, rgba(CYAN, 0.8 * (1 - morph)));
    line.addColorStop(1, rgba(CYAN, 0));
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.lineTo(...end);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = line;
    ctx.stroke();
  }
  if (morph > 0.001)
    drawPointTransformer(ctx, { p, time, layout, net, ptAlpha: seg(morph, 0.45, 1), attention });
  ctx.restore();
}

function drawPointTransformer(ctx, { p, time, layout, net, ptAlpha, attention }) {
  const isMob = layout.isMobile;
  const { cx, cy, w, h } = net;
  // Desktop stacks the diagram above the attributes. The wide phone box puts them side by side.
  const size = isMob ? clamp(w * 0.045, 12, 16) : Math.min(w * 0.083, h * 0.086, 19);
  const bodyTop = isMob ? net.top + 18 + clamp(w * 0.06, 15, 21) : 0;
  const bodyBot = isMob ? net.top + h - 10 : 0;
  const diagramX = isMob ? cx - w * 0.235 : cx;
  const radius = isMob ? (bodyBot - size - 8 - bodyTop) * 0.42 : Math.min(w * 0.255, h * 0.164);
  const center = isMob ? [diagramX, (bodyTop + bodyBot - size - 8) / 2] : [cx, cy - h * 0.063];
  const nodeR = clamp(radius * 0.11, 3.3, 9);
  const tokens = [center];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI * i) / 3 - 0.35;
    tokens.push([center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius]);
  }
  // A single query attends to its neighborhood. No all-to-all network.
  for (let i = 1; i <= 6; i++) {
    const weight = 0.5 + 0.5 * Math.cos(time * 1.7 - (i * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(...center);
    ctx.lineTo(...tokens[i]);
    ctx.lineWidth = 1.3 + weight * 1.8;
    ctx.strokeStyle = rgba(CYAN, (0.25 + weight * 0.65) * ptAlpha);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '500 ' + size + 'px ' + FONT_STACK;
  ctx.fillStyle = rgba(CYAN, ptAlpha);
  ctx.fillText('Spatial attention', diagramX, isMob ? bodyBot - size / 2 : cy + h * 0.17);
  ctx.beginPath();
  if (isMob) {
    ctx.moveTo(cx + w * 0.015, bodyTop + 4);
    ctx.lineTo(cx + w * 0.015, bodyBot);
  } else {
    ctx.moveTo(cx - w * 0.38, cy + h * 0.246);
    ctx.lineTo(cx + w * 0.38, cy + h * 0.246);
  }
  ctx.strokeStyle = rgba(CYAN, 0.28 * ptAlpha);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = '400 ' + size + 'px ' + FONT_STACK;
  ctx.fillStyle = rgba(WHITE, ptAlpha * (0.62 + 0.38 * seg(p, 0.592, 0.636)));
  const listX = isMob ? cx + w * 0.255 : cx;
  const listY = isMob ? (bodyTop + 4 + bodyBot) / 2 : 0;
  ctx.fillText('Scale · Rotation', listX, isMob ? listY - size * 0.8 : cy + h * 0.32);
  ctx.fillText('Color · Opacity', listX, isMob ? listY + size * 0.8 : cy + h * 0.414);

  // A single pulse carries the complete set of attributes to one Gaussian.
  const port = isMob ? [cx, cy + h / 2] : [cx + w / 2, cy];
  if (attention) {
    const { point, neighbors, alpha } = attention;
    const [x, y] = point;
    const [sx, sy] = port;
    const strength = alpha * ptAlpha;
    const p1 = isMob ? [sx, lerp(sy, y, 0.44)] : [lerp(sx, x, 0.44), sy];
    const p2 = isMob ? [x, lerp(sy, y, 0.56)] : [lerp(sx, x, 0.56), y];
    const arrival = seg(p, 0.655, 0.698);
    // True-scale markers at the real Gaussian location, plus a separate uniform
    // magnified loupe inset connected by tangent lines so all 14 neighbors are
    // easy to read while preserving exact relative positions and distances.
    const extent = Math.max(10, ...neighbors.map(([u, v]) => Math.hypot(u - x, v - y)));
    const clusterR = extent + (isMob ? 7 : 8);
    const nbFade = strength * (1 - arrival * 0.34);

    // Subtle local backdrop at the real location so true-scale markers read clearly.
    const haloR = clusterR * 1.2;
    const halo = ctx.createRadialGradient(x, y, 0, x, y, haloR);
    halo.addColorStop(0, rgba([6, 15, 24], 0.28 * nbFade));
    halo.addColorStop(0.75, rgba([6, 15, 24], 0.12 * nbFade));
    halo.addColorStop(1, rgba([6, 15, 24], 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, haloR, 0, Math.PI * 2);
    ctx.fill();

    // Delicate dashed ring framing the real compact neighborhood.
    ctx.save();
    ctx.setLineDash([3, 3.5]);
    ctx.beginPath();
    ctx.arc(x, y, clusterR, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(CYAN, 0.44 * nbFade);
    ctx.stroke();
    ctx.restore();

    // Small true-scale links and markers at each neighbor's actual projected spot.
    const ringR = isMob ? 2.0 : 2.3;
    neighbors.forEach(([u, v], i) => {
      const calm = 0.88 + 0.12 * Math.cos(time * 1.5 - i * 0.45);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(u, v);
      ctx.lineWidth = isMob ? 0.75 : 0.85;
      ctx.strokeStyle = rgba(CYAN, nbFade * 0.42 * calm);
      ctx.stroke();
    });
    neighbors.forEach(([u, v], i) => {
      const calm = 0.88 + 0.12 * Math.cos(time * 1.5 - i * 0.45);
      ctx.beginPath();
      ctx.arc(u, v, ringR + 0.5, 0, Math.PI * 2);
      ctx.fillStyle = rgba([8, 12, 18], nbFade * 0.62);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(u, v, ringR, 0, Math.PI * 2);
      ctx.lineWidth = isMob ? 0.95 : 1.05;
      ctx.strokeStyle = rgba([160, 228, 255], nbFade * 0.92 * calm);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(u, v, isMob ? 0.75 : 0.9, 0, Math.PI * 2);
      ctx.fillStyle = rgba(WHITE, nbFade * 0.82 * calm);
      ctx.fill();
    });

    // Single output curve + gold pulse from model to the real query Gaussian.
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(...p1, ...p2, x, y);
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = rgba(GOLD, 0.64 * strength);
    ctx.stroke();
    drawBezierPulse(ctx, port, p1, p2, point, (p - 0.601) / 0.054, GOLD, strength, 3, 0.26);

    // Highlighted query Gaussian at its real position.
    const qR = (isMob ? 4.0 : 4.8) * (1 - arrival * 0.36);
    ctx.beginPath();
    ctx.arc(x, y, qR + 1.3, 0, Math.PI * 2);
    ctx.fillStyle = rgba([8, 10, 14], 0.72 * strength);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, qR, 0, Math.PI * 2);
    ctx.fillStyle = rgba(GOLD, strength);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, qR * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = rgba(WHITE, 0.9 * strength);
    ctx.fill();

    // ---- Uniformly magnified circular loupe inset ----
    // Placed in open space beside the real cluster, clear of model box,
    // header/review panel, gold curve, and bottom narration.
    const loupeFade = nbFade * (1 - seg(p, 0.715, 0.748, smooth));
    if (loupeFade > 0.02) {
      const loupeR = isMob
        ? clamp(layout.W * 0.132, 44, 54)
        : clamp(Math.min(layout.W * 0.052, layout.H * 0.088), 60, 74);
      let loupeX, loupeY;
      if (isMob) {
        // Right of the real cluster and slightly above it, between the model box and the narration.
        loupeX = clamp(x + clusterR + loupeR + 30, layout.W * 0.66, layout.W - loupeR - 18);
        loupeY = clamp(y - loupeR - 10, net.top + net.h + loupeR + 12, layout.bandBot - loupeR - 26);
      } else {
        const minLeft = net.cx + net.w * 0.5 + loupeR + 32;
        const maxRight = layout.W - loupeR - 24;
        loupeX = clamp(x + clusterR + loupeR + 54, minLeft, maxRight);
        // Keep well below top header (and any top-right review panel) and above narration.
        const minTop = Math.max(layout.topSafe + loupeR + 72, layout.H * 0.24);
        const maxBot = layout.botSafe - loupeR - 42;
        loupeY = clamp(y - loupeR - 58, minTop, maxBot);
      }

      // One uniform scale factor (~2.8-3x desktop, ~1.9-2.2x phone) preserving exact geometry.
      const maxFit = (loupeR - (isMob ? 10 : 12)) / Math.max(extent, 1);
      const mag = Math.min(isMob ? 2.4 : 3.0, Math.max(1.5, maxFit));

      // Exact external tangent lines connecting the small dashed circle to the loupe circle.
      const dxL = loupeX - x;
      const dyL = loupeY - y;
      const distL = Math.hypot(dxL, dyL);
      if (distL > Math.abs(loupeR - clusterR) + 4) {
        const baseA = Math.atan2(dyL, dxL);
        const alphaT = Math.acos(clamp((clusterR - loupeR) / distL, -0.99, 0.99));
        ctx.save();
        ctx.setLineDash([3, 3.5]);
        ctx.lineWidth = 0.95;
        ctx.strokeStyle = rgba(CYAN, 0.36 * loupeFade);
        for (const sgn of [-1, 1]) {
          const phi = baseA + sgn * alphaT;
          const cosP = Math.cos(phi);
          const sinP = Math.sin(phi);
          ctx.beginPath();
          ctx.moveTo(x + clusterR * cosP, y + clusterR * sinP);
          ctx.lineTo(loupeX + loupeR * cosP, loupeY + loupeR * sinP);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Loupe circular dark glass backdrop + subtle vignette.
      ctx.save();
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, loupeR, 0, Math.PI * 2);
      const glass = ctx.createRadialGradient(loupeX, loupeY, 0, loupeX, loupeY, loupeR);
      glass.addColorStop(0, rgba([10, 20, 30], 0.88 * loupeFade));
      glass.addColorStop(0.72, rgba([7, 14, 22], 0.86 * loupeFade));
      glass.addColorStop(1, rgba([5, 10, 16], 0.92 * loupeFade));
      ctx.fillStyle = glass;
      ctx.fill();
      ctx.clip();

      // Subtle inner reference ring showing the magnified real dashed boundary.
      const magBoundaryR = Math.min(clusterR * mag, loupeR - 3);
      ctx.save();
      ctx.setLineDash([2.5, 4]);
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, magBoundaryR, 0, Math.PI * 2);
      ctx.lineWidth = 0.85;
      ctx.strokeStyle = rgba(CYAN, 0.2 * loupeFade);
      ctx.stroke();
      ctx.restore();

      // Magnified links from query to each neighbor (exact uniform scale).
      const lRingR = isMob ? 3.2 : 4.2;
      neighbors.forEach(([u, v], i) => {
        const ix = loupeX + (u - x) * mag;
        const iy = loupeY + (v - y) * mag;
        const calm = 0.86 + 0.14 * Math.cos(time * 1.5 - i * 0.45);
        ctx.beginPath();
        ctx.moveTo(loupeX, loupeY);
        ctx.lineTo(ix, iy);
        ctx.lineWidth = isMob ? 1.0 : 1.15;
        ctx.strokeStyle = rgba(CYAN, loupeFade * 0.52 * calm);
        ctx.stroke();
      });

      // Magnified neighbor rings.
      neighbors.forEach(([u, v], i) => {
        const ix = loupeX + (u - x) * mag;
        const iy = loupeY + (v - y) * mag;
        const calm = 0.86 + 0.14 * Math.cos(time * 1.5 - i * 0.45);
        ctx.beginPath();
        ctx.arc(ix, iy, lRingR + 0.9, 0, Math.PI * 2);
        ctx.fillStyle = rgba([7, 13, 20], loupeFade * 0.85);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ix, iy, lRingR, 0, Math.PI * 2);
        ctx.lineWidth = isMob ? 1.25 : 1.45;
        ctx.strokeStyle = rgba([156, 226, 255], loupeFade * 0.96 * calm);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ix, iy, isMob ? 1.2 : 1.5, 0, Math.PI * 2);
        ctx.fillStyle = rgba(WHITE, loupeFade * 0.9 * calm);
        ctx.fill();
      });

      // Magnified query Gaussian at the center of the loupe.
      const lqR = isMob ? 4.8 : 6.0;
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, lqR + 1.8, 0, Math.PI * 2);
      ctx.fillStyle = rgba([7, 11, 16], 0.85 * loupeFade);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, lqR, 0, Math.PI * 2);
      ctx.fillStyle = rgba(GOLD, loupeFade);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, lqR * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = rgba(WHITE, 0.94 * loupeFade);
      ctx.fill();

      ctx.restore();

      // Crisp circular outer rim around the loupe.
      ctx.beginPath();
      ctx.arc(loupeX, loupeY, loupeR, 0, Math.PI * 2);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = rgba(CYAN, 0.56 * loupeFade);
      ctx.stroke();

      // Compact label belonging to the inset.
      const label = 'Neighboring Gaussians';
      const fontSize = isMob ? 11 : 12.5;
      ctx.font = '500 ' + fontSize + 'px ' + FONT_STACK;
      const padX = isMob ? 8 : 9;
      const pillW = ctx.measureText(label).width + padX * 2;
      const pillH = isMob ? 20 : 23;
      const lx = clamp(loupeX, pillW * 0.5 + 10, layout.W - pillW * 0.5 - 10);
      const ly = loupeY + loupeR + (isMob ? 14 : 16);
      roundRectPath(ctx, lx - pillW * 0.5, ly - pillH * 0.5, pillW, pillH, pillH * 0.5);
      ctx.fillStyle = rgba([8, 13, 19], 0.8 * loupeFade);
      ctx.fill();
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = rgba(CYAN, 0.36 * loupeFade);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rgba([218, 242, 255], Math.min(1, 1.15 * loupeFade));
      ctx.fillText(label, lx, ly + 0.5);
    }
  }
  ctx.beginPath();
  ctx.arc(...port, isMob ? 3.6 : 4.6, 0, Math.PI * 2);
  ctx.fillStyle = rgba([12, 21, 27], ptAlpha);
  ctx.fill();
  ctx.strokeStyle = rgba(GOLD, ptAlpha);
  ctx.lineWidth = 1.7;
  ctx.stroke();

  for (let i = 0; i < tokens.length; i++) {
    const [tx, ty] = tokens[i];
    const isCenter = i === 0;
    const glow = isCenter ? 1.0 : 0.35 + 0.65 * Math.pow(Math.max(0, Math.cos(time * 2.4 - i * 1.05)), 2);
    ctx.fillStyle = `rgba(8,9,11,${ptAlpha.toFixed(4)})`;
    ctx.beginPath();
    ctx.arc(tx, ty, isCenter ? nodeR * 1.18 : nodeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(isCenter ? GOLD : CYAN, (0.62 + 0.38 * glow) * ptAlpha);
    ctx.lineWidth = isCenter ? (isMob ? 1.8 : 2.2) : isMob ? 1.4 : 1.75;
    ctx.stroke();

    ctx.fillStyle = rgba(isCenter ? WHITE : CYAN, 0.9 * glow * ptAlpha);
    ctx.beginPath();
    ctx.arc(tx, ty, (isCenter ? nodeR * 0.52 : nodeR * 0.42) * glow, 0, Math.PI * 2);
    ctx.fill();
  }
}
