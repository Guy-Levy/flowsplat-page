(function () {
  'use strict';

  var DATA = window.FLOWSPLAT_RESULTS_DATA;
  if (!DATA) return;

  var SVG_NS = 'http://www.w3.org/2000/svg';

  // Exact family palette from FlowSplat tweet/paper figures
  var COLORS = {
    ours: '#2a78d6',
    pixel: '#eb6834',
    query: '#1baf7a',
    ink: '#1f1e1c',
    muted: '#5c5b57',
    grid: '#e6e5e0',
    band: '#f1f0ec',
    haloOurs: 'rgba(42, 120, 214, 0.18)',
    haloPixel: 'rgba(235, 104, 52, 0.18)',
    haloQuery: 'rgba(27, 175, 122, 0.18)'
  };

  // X domain in log2 space: accommodates ReSplat 2v (14,336) through FlowSplat 1M (1,048,576) and 12v pixel-aligned baselines (1.38M)
  var X_MIN_LOG = Math.log2(10400);
  var X_MAX_LOG = Math.log2(1650000);
  var TRAIN_MIN = 32768;
  var TRAIN_MAX = 262144;

  var X_MAJOR_TICKS = [
    { n: 16384, label: '16K' },
    { n: 65536, label: '66K' },
    { n: 262144, label: '262K' },
    { n: 1048576, label: '1M' }
  ];
  var X_MINOR_TICKS = [32768, 131072, 524288];

  var METRIC_META = {
    psnr: {
      key: 'psnr',
      shortName: 'PSNR',
      yLabelFull: 'Novel-view PSNR (dB)',
      yLabelCompact: 'PSNR (dB)',
      unit: ' dB',
      digits: 2,
      higherBetter: true,
      domains: {
        '2':  { min: 18.55, max: 23.05, ticks: [19, 20, 21, 22, 23] },
        '4':  { min: 21.45, max: 27.25, ticks: [22, 23, 24, 25, 26, 27] },
        '12': { min: 20.00, max: 27.95, ticks: [21, 22, 23, 24, 25, 26, 27] }
      }
    },
    ssim: {
      key: 'ssim',
      shortName: 'SSIM',
      yLabelFull: 'Novel-view SSIM (higher is better)',
      yLabelCompact: 'SSIM (higher is better)',
      unit: '',
      digits: 3,
      higherBetter: true,
      domains: {
        '2':  { min: 0.600, max: 0.772, ticks: [0.62, 0.66, 0.70, 0.74] },
        '4':  { min: 0.685, max: 0.874, ticks: [0.70, 0.74, 0.78, 0.82, 0.86] },
        '12': { min: 0.618, max: 0.902, ticks: [0.65, 0.70, 0.75, 0.80, 0.85, 0.90] }
      }
    },
    lpips: {
      key: 'lpips',
      shortName: 'LPIPS',
      yLabelFull: 'Novel-view LPIPS (lower is better)',
      yLabelCompact: 'LPIPS (lower is better)',
      unit: '',
      digits: 3,
      higherBetter: false,
      domains: {
        '2':  { min: 0.168, max: 0.428, ticks: [0.20, 0.25, 0.30, 0.35, 0.40] },
        '4':  { min: 0.105, max: 0.360, ticks: [0.15, 0.20, 0.25, 0.30, 0.35] },
        '12': { min: 0.095, max: 0.425, ticks: [0.15, 0.20, 0.25, 0.30, 0.35, 0.40] }
      }
    }
  };

  // Curated direct-label placements per (views, metric) to guarantee zero overlap and high typographic polish.
  // dx/dy are in SVG px relative to marker center; anchor is 'start' | 'middle' | 'end'.
  var LABEL_LAYOUT = {
    '4': {
      psnr: {
        ours:       { idx: 3, dx: -10, dy: -16, anchor: 'end' },
        resplat:    { dx: 0,   dy: 20,  anchor: 'middle' },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        idesplat:   { dx: 12,  dy: -1,  anchor: 'start' },
        depthsplat: { dx: 12,  dy: 1,   anchor: 'start' }
      },
      ssim: {
        ours:       { idx: 3, dx: -10, dy: -16, anchor: 'end' },
        resplat:    { dx: -4,  dy: 22,  anchor: 'start' },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        idesplat:   { dx: 12,  dy: -5,  anchor: 'start' },
        depthsplat: { dx: 12,  dy: 6,   anchor: 'start' }
      },
      lpips: {
        ours:       { idx: 3, dx: -10, dy: 24,  anchor: 'end' },
        resplat:    { dx: 10,  dy: -18, anchor: 'start' },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        idesplat:   { dx: 0,   dy: -18, anchor: 'middle', showValue: true },
        depthsplat: { dx: 0,   dy: 19,  anchor: 'middle', showValue: true }
      }
    },
    '2': {
      psnr: {
        ours:       { idx: 3, dx: -10, dy: -15, anchor: 'end' },
        resplat:    { dx: 12,  dy: 0,   anchor: 'start' },
        idesplat:   { dx: -12, dy: -4,  anchor: 'end' },
        depthsplat: { dx: -12, dy: 6,   anchor: 'end' },
        locusgs:    { dx: 12,  dy: -3,  anchor: 'start' },
        tokengs:    { dx: 12,  dy: 2,   anchor: 'start' }
      },
      ssim: {
        ours:       { idx: 3, dx: -10, dy: -15, anchor: 'end' },
        resplat:    { dx: 12,  dy: 0,   anchor: 'start' },
        idesplat:   { dx: -12, dy: -7,  anchor: 'end' },
        depthsplat: { dx: -12, dy: 9,   anchor: 'end' },
        locusgs:    { dx: 12,  dy: -2,  anchor: 'start' },
        tokengs:    { dx: 12,  dy: 2,   anchor: 'start' }
      },
      lpips: {
        ours:       { idx: 3, dx: -10, dy: 24,  anchor: 'end' },
        resplat:    { dx: 12,  dy: -2,  anchor: 'start' },
        locusgs:    { dx: -12, dy: 1,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        idesplat:   { dx: 12,  dy: -9,  anchor: 'start', showValue: true },
        depthsplat: { dx: 12,  dy: 9,   anchor: 'start', showValue: true }
      }
    },
    '12': {
      psnr: {
        ours:       { idx: 3, dx: -10, dy: -16, anchor: 'end' },
        resplat:    { dx: 0,   dy: 20,  anchor: 'middle' },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        depthsplat: { dx: -12, dy: -5,  anchor: 'end' },
        idesplat:   { dx: -12, dy: 6,   anchor: 'end' }
      },
      ssim: {
        ours:       { idx: 3, dx: -10, dy: -16, anchor: 'end' },
        resplat:    { dx: -4,  dy: 25,  anchor: 'start', leader: true },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        depthsplat: { dx: -12, dy: -5,  anchor: 'end' },
        idesplat:   { dx: -12, dy: 6,   anchor: 'end' }
      },
      lpips: {
        ours:       { idx: 2, dx: 6,   dy: -24, anchor: 'start' },
        resplat:    { dx: -4,  dy: 22,  anchor: 'middle', leader: true },
        locusgs:    { dx: -12, dy: 0,   anchor: 'end' },
        tokengs:    { dx: -12, dy: 0,   anchor: 'end' },
        idesplat:   { dx: -12, dy: -3,  anchor: 'end' },
        depthsplat: { dx: -12, dy: 5,   anchor: 'end' }
      }
    }
  };

  var BASELINE_IDS = ['resplat', 'idesplat', 'depthsplat', 'locusgs', 'tokengs'];

  // Application state
  var state = {
    metric: 'psnr',
    views: '4',
    hoverId: null,
    pinnedId: null
  };

  // DOM references
  var shell = document.getElementById('results-shell');
  var stage = document.getElementById('chart-stage');
  var svgWrap = document.getElementById('svg-wrap');
  var svg = document.getElementById('chart-svg');
  var subtitleEl = document.getElementById('chart-subtitle');
  var tooltipEl = document.getElementById('chart-tooltip');
  var mobileReadoutEl = document.getElementById('mobile-readout');
  var metricControl = document.getElementById('metric-control');
  var viewsControl = document.getElementById('views-control');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Layout metrics updated on resize
  var geom = {
    W: 860,
    H: 424,
    padL: 70,
    padR: 24,
    padT: 18,
    padB: 50,
    plotW: 766,
    plotH: 356,
    narrow: false,
    compact: false,
    markerR: 5.5,
    baseSize: 11,
    triR: 7.2,
    fontLabel: 14,
    fontOurs: 18,
    fontTick: 13.5,
    fontAxis: 14.5,
    fontBand: 12.5
  };

  // SVG layers
  var layers = {};
  var oursPathEl = null;
  var oursHitPathEl = null;
  var oursLabelEl = null;
  var oursNodes = [];
  var baseNodes = {};
  var guideLineEl = null;
  var bandRectEl = null;
  var bandTextEl = null;
  var yAxisLabelEl = null;
  var xAxisLabelEl = null;
  var xAxisRuleEl = null;
  var xTicksGroup = null;
  var yGridGroup = null;

  // Animation state
  var anim = {
    rafId: null,
    startTime: 0,
    duration: 420,
    from: null,
    to: null,
    current: null,
    exitingGrid: null
  };

  function el(tag, attrs, parent) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          node.setAttribute(k, String(attrs[k]));
        }
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function formatMetric(metric, val) {
    var m = METRIC_META[metric];
    return val.toFixed(m.digits);
  }

  function formatTickVal(metric, val) {
    if (metric === 'psnr') return String(val);
    return val.toFixed(2);
  }

  function formatExactCount(n) {
    return n.toLocaleString('en-US');
  }

  function computeGeom() {
    var width = Math.max(320, Math.round(svgWrap.getBoundingClientRect().width || 860));
    var narrow = width < 480;
    var compact = width < 640;
    var height = Math.round(Math.max(300, Math.min(448, 232 + width * 0.22)));

    geom.W = width;
    geom.H = height;
    geom.narrow = narrow;
    geom.compact = compact;
    geom.padL = narrow ? 48 : (compact ? 60 : 72);
    geom.padR = narrow ? 12 : (compact ? 18 : 24);
    geom.padT = narrow ? 14 : 18;
    geom.padB = narrow ? 42 : 48;
    geom.plotW = width - geom.padL - geom.padR;
    geom.plotH = height - geom.padT - geom.padB;

    geom.markerR = narrow ? 4.4 : (compact ? 5.0 : 5.5);
    geom.baseSize = narrow ? 9.2 : (compact ? 10.2 : 11.2);
    geom.triR = narrow ? 5.9 : (compact ? 6.6 : 7.3);
    geom.fontLabel = narrow ? 11.5 : (compact ? 13 : 14);
    geom.fontOurs = narrow ? 14.5 : (compact ? 16.5 : 18);
    geom.fontTick = narrow ? 11.5 : (compact ? 12.5 : 13.5);
    geom.fontAxis = narrow ? 12 : (compact ? 13.5 : 14.5);
    geom.fontBand = narrow ? 10.5 : (compact ? 11.5 : 12.5);
  }

  function xScale(n) {
    var t = (Math.log2(n) - X_MIN_LOG) / (X_MAX_LOG - X_MIN_LOG);
    return geom.padL + t * geom.plotW;
  }

  function yScale(val, domain) {
    var t = (val - domain.min) / (domain.max - domain.min);
    return geom.padT + (1 - t) * geom.plotH;
  }

  function trianglePoints(cx, cy, r) {
    // Upward equilateral triangle centered optically around (cx, cy)
    var topY = cy - r * 0.96;
    var botY = cy + r * 0.72;
    var halfW = r * 0.96;
    return (
      cx.toFixed(2) + ',' + topY.toFixed(2) + ' ' +
      (cx + halfW).toFixed(2) + ',' + botY.toFixed(2) + ' ' +
      (cx - halfW).toFixed(2) + ',' + botY.toFixed(2)
    );
  }

  // Approximate text width for clamping direct labels strictly within the plot bounds
  function estimateTextWidth(str, fontSize) {
    return str.length * fontSize * 0.52;
  }

  function computeTargetSnapshot(views, metric) {
    var vd = DATA.views[views];
    var domain = METRIC_META[metric].domains[views];
    var layout = LABEL_LAYOUT[views][metric];
    var dxScale = geom.narrow ? 0.82 : 1;
    var dyScale = geom.narrow ? 0.88 : 1;

    var oursPts = vd.ours.map(function (pt) {
      return {
        id: pt.id,
        n: pt.n,
        x: xScale(pt.n),
        y: yScale(pt[metric], domain),
        raw: pt
      };
    });

    // FlowSplat direct label position
    var ol = layout.ours;
    var anchorPt = oursPts[ol.idx];
    var oursLabel = {
      x: anchorPt.x + ol.dx * dxScale,
      y: anchorPt.y + ol.dy * dyScale,
      anchor: ol.anchor
    };
    // Clamp FlowSplat label inside plot bounds
    var oursW = estimateTextWidth('FlowSplat', geom.fontOurs);
    if (oursLabel.anchor === 'end') {
      oursLabel.x = Math.max(geom.padL + oursW + 4, oursLabel.x);
    } else if (oursLabel.anchor === 'start') {
      oursLabel.x = Math.min(geom.padL + geom.plotW - oursW - 4, oursLabel.x);
    } else if (oursLabel.anchor === 'middle') {
      oursLabel.x = Math.max(geom.padL + oursW / 2 + 4, Math.min(geom.padL + geom.plotW - oursW / 2 - 4, oursLabel.x));
    }
    oursLabel.y = Math.max(geom.padT + geom.fontOurs, Math.min(geom.padT + geom.plotH - 14, oursLabel.y));

    var baseMap = {};
    vd.baselines.forEach(function (b) {
      var bx = xScale(b.n);
      var by = yScale(b[metric], domain);
      var bl = layout[b.id];
      var text = bl.showValue ? (b.name + ' ' + formatMetric(metric, b[metric])) : b.name;
      var lx = bx + bl.dx * dxScale;
      var ly = by + bl.dy * dyScale;
      var anchor = bl.anchor;

      // Keep label strictly within horizontal SVG bounds even at 350px without colliding with its marker
      var tw = estimateTextWidth(text, geom.fontLabel);
      var minLeft = geom.padL + 3;
      var maxRight = geom.W - 3;
      if (anchor === 'start') {
        if (lx + tw > maxRight) {
          lx = Math.max(bx + geom.baseSize / 2 + 4, maxRight - tw);
        }
      } else if (anchor === 'end') {
        if (lx - tw < minLeft) {
          lx = Math.min(bx - geom.baseSize / 2 - 4, minLeft + tw);
        }
      } else {
        if (lx - tw / 2 < minLeft) {
          lx = minLeft + tw / 2;
        } else if (lx + tw / 2 > maxRight) {
          lx = maxRight - tw / 2;
        }
      }

      // Keep vertically clear of top/bottom axis borders
      ly = Math.max(geom.padT + 10, Math.min(geom.padT + geom.plotH - 12, ly));

      baseMap[b.id] = {
        id: b.id,
        x: bx,
        y: by,
        lx: lx,
        ly: ly,
        anchor: anchor,
        text: text,
        leader: !!bl.leader,
        raw: b
      };
    });

    // Collision guard for pairs sharing similar X on tight viewports (e.g. IDESplat / DepthSplat)
    var minGap = geom.fontLabel + 3.5;
    var pairChecks = [
      ['idesplat', 'depthsplat'],
      ['locusgs', 'tokengs']
    ];
    pairChecks.forEach(function (pair) {
      var a = baseMap[pair[0]];
      var b = baseMap[pair[1]];
      if (!a || !b) return;
      if (a.anchor === b.anchor && Math.abs(a.lx - b.lx) < 40) {
        var topItem = a.ly <= b.ly ? a : b;
        var botItem = a.ly <= b.ly ? b : a;
        var gap = botItem.ly - topItem.ly;
        if (gap < minGap) {
          var push = (minGap - gap) / 2;
          topItem.ly -= push;
          botItem.ly += push;
        }
      }
    });

    return {
      views: views,
      metric: metric,
      domain: domain,
      ours: oursPts,
      oursLabel: oursLabel,
      baselines: baseMap
    };
  }

  function initSvg() {
    svg.innerHTML = '';

    layers.band = el('g', { 'class': 'layer-band' }, svg);
    layers.grid = el('g', { 'class': 'layer-grid' }, svg);
    layers.axes = el('g', { 'class': 'layer-axes' }, svg);
    layers.guide = el('g', { 'class': 'layer-guide' }, svg);
    layers.curve = el('g', { 'class': 'layer-curve' }, svg);
    layers.leaders = el('g', { 'class': 'layer-leaders' }, svg);
    layers.markers = el('g', { 'class': 'layer-markers' }, svg);
    layers.labels = el('g', { 'class': 'layer-labels' }, svg);

    // Training range shaded band
    bandRectEl = el('rect', { fill: COLORS.band }, layers.band);
    bandTextEl = el('text', { 'class': 'band-label', 'text-anchor': 'start' }, layers.band);
    bandTextEl.textContent = 'training range';

    // Grid group (crossfaded on domain change)
    yGridGroup = el('g', { 'class': 'y-grid-current' }, layers.grid);

    // Axes
    xAxisRuleEl = el('line', { stroke: COLORS.muted, 'stroke-width': 1 }, layers.axes);
    xTicksGroup = el('g', { 'class': 'x-ticks' }, layers.axes);
    xAxisLabelEl = el('text', { 'class': 'axis-label', 'text-anchor': 'middle' }, layers.axes);
    xAxisLabelEl.textContent = 'Number of Gaussians';
    yAxisLabelEl = el('text', { 'class': 'axis-label', 'text-anchor': 'middle' }, layers.axes);

    // Vertical hover hairline guide
    guideLineEl = el('line', { 'class': 'guide-line' }, layers.guide);

    // FlowSplat polyline
    oursPathEl = el('path', {
      fill: 'none',
      stroke: COLORS.ours,
      'stroke-width': 3,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }, layers.curve);

    oursHitPathEl = el('path', {
      fill: 'none',
      stroke: 'transparent',
      'stroke-width': 18,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      style: 'pointer-events: none'
    }, layers.curve);

    // FlowSplat direct label
    oursLabelEl = el('text', { 'class': 'direct-label-ours' }, layers.labels);
    oursLabelEl.textContent = 'FlowSplat';

    // 7 FlowSplat marker groups
    oursNodes = [];
    var sampleOurs = DATA.views['4'].ours;
    sampleOurs.forEach(function (pt, idx) {
      var g = el('g', {
        'class': 'marker-group marker-ours',
        tabindex: '0',
        role: 'button',
        'data-id': pt.id
      }, layers.markers);

      var hit = el('circle', { r: 14, fill: 'transparent' }, g);
      var halo = el('circle', { 'class': 'marker-halo', r: 11, fill: COLORS.haloOurs }, g);
      var focus = el('circle', { 'class': 'marker-focus', r: 10 }, g);
      var shape = el('circle', {
        'class': 'marker-shape',
        r: geom.markerR,
        fill: COLORS.ours,
        stroke: '#ffffff',
        'stroke-width': 1.8
      }, g);

      bindPointEvents(g, pt.id);
      oursNodes.push({ idx: idx, id: pt.id, g: g, hit: hit, halo: halo, focus: focus, shape: shape });
    });

    // 5 Baseline marker groups + direct labels + optional leader ticks
    baseNodes = {};
    BASELINE_IDS.forEach(function (id) {
      var bInfo = DATA.views['4'].baselines.find(function (x) { return x.id === id; });
      var isPixel = bInfo.family === 'pixel';
      var fill = isPixel ? COLORS.pixel : COLORS.query;
      var haloFill = isPixel ? COLORS.haloPixel : COLORS.haloQuery;

      var leader = el('line', { 'class': 'leader-tick', opacity: 0 }, layers.leaders);

      var g = el('g', {
        'class': 'marker-group marker-base',
        tabindex: '0',
        role: 'button',
        'data-id': id
      }, layers.markers);

      var hit = el('circle', { r: 15, fill: 'transparent' }, g);
      var halo = el('circle', { 'class': 'marker-halo', r: 12, fill: haloFill }, g);
      var focus = el('circle', { 'class': 'marker-focus', r: 11 }, g);
      var shape;
      if (isPixel) {
        shape = el('rect', {
          'class': 'marker-shape',
          rx: 0.8,
          fill: fill,
          stroke: '#ffffff',
          'stroke-width': 1.8
        }, g);
      } else {
        shape = el('polygon', {
          'class': 'marker-shape',
          fill: fill,
          stroke: '#ffffff',
          'stroke-width': 1.8,
          'stroke-linejoin': 'round'
        }, g);
      }

      var label = el('text', {
        'class': 'direct-label',
        'dominant-baseline': 'central',
        'data-id': id
      }, layers.labels);

      bindPointEvents(g, id);
      bindPointEvents(label, id);

      baseNodes[id] = {
        id: id,
        isPixel: isPixel,
        g: g,
        hit: hit,
        halo: halo,
        focus: focus,
        shape: shape,
        label: label,
        leader: leader
      };
    });

    // Clicking empty chart canvas clears pinned selection
    svg.addEventListener('click', function (e) {
      if (!e.target.closest('.marker-group') && !e.target.closest('.direct-label')) {
        if (state.pinnedId) {
          state.pinnedId = null;
          syncActiveDisplay();
        }
      }
    });

    // Pointer move across plot snaps cleanly to nearest point (desktop hover convenience)
    svg.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      if (e.target.closest('.marker-group') || e.target.closest('.direct-label')) return;
      if (!anim.current) return;
      var rect = svg.getBoundingClientRect();
      var mx = ((e.clientX - rect.left) / rect.width) * geom.W;
      var my = ((e.clientY - rect.top) / rect.height) * geom.H;

      // Only snap inside plot bounds
      if (mx < geom.padL - 8 || mx > geom.padL + geom.plotW + 8 || my < geom.padT - 8 || my > geom.padT + geom.plotH + 8) {
        if (state.hoverId !== null) {
          state.hoverId = null;
          syncActiveDisplay();
        }
        return;
      }

      var nearest = findNearestPoint(mx, my, 36);
      if (nearest !== state.hoverId) {
        state.hoverId = nearest;
        syncActiveDisplay();
      }
    });

    svg.addEventListener('pointerleave', function () {
      if (state.hoverId !== null) {
        state.hoverId = null;
        syncActiveDisplay();
      }
    });
  }

  function findNearestPoint(mx, my, maxDist) {
    var snap = anim.current;
    if (!snap) return null;
    var bestId = null;
    var bestD = maxDist;

    // Check baselines first with slight tie preference when markers are close
    BASELINE_IDS.forEach(function (id) {
      var b = snap.baselines[id];
      var d = Math.hypot(b.x - mx, b.y - my);
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    });

    snap.ours.forEach(function (pt) {
      var d = Math.hypot(pt.x - mx, pt.y - my);
      if (d < bestD) {
        bestD = d;
        bestId = pt.id;
      }
    });

    return bestId;
  }

  function getOrderedPointIds() {
    var vd = DATA.views[state.views];
    var all = [];
    vd.ours.forEach(function (p) {
      all.push({ id: p.id, n: p.n, y: p[state.metric] });
    });
    vd.baselines.forEach(function (b) {
      all.push({ id: b.id, n: b.n, y: b[state.metric] });
    });
    all.sort(function (a, b) {
      if (a.n !== b.n) return a.n - b.n;
      return b.y - a.y;
    });
    return all.map(function (x) { return x.id; });
  }

  function bindPointEvents(target, id) {
    target.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'mouse') {
        state.hoverId = id;
        syncActiveDisplay();
      }
    });
    target.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'mouse' && state.hoverId === id) {
        state.hoverId = null;
        syncActiveDisplay();
      }
    });
    target.addEventListener('click', function (e) {
      e.stopPropagation();
      state.pinnedId = (state.pinnedId === id) ? null : id;
      syncActiveDisplay();
    });
    target.addEventListener('focus', function () {
      state.hoverId = id;
      syncActiveDisplay();
    });
    target.addEventListener('blur', function () {
      if (state.hoverId === id) {
        state.hoverId = null;
        syncActiveDisplay();
      }
    });
    target.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        state.pinnedId = (state.pinnedId === id) ? null : id;
        syncActiveDisplay();
      } else if (e.key === 'Escape') {
        state.pinnedId = null;
        state.hoverId = null;
        syncActiveDisplay();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        var order = getOrderedPointIds();
        var i = order.indexOf(id);
        if (i !== -1) {
          var nextIdx = e.key === 'ArrowRight'
            ? (i + 1) % order.length
            : (i - 1 + order.length) % order.length;
          var nextId = order[nextIdx];
          focusPointById(nextId);
        }
      }
    });
  }

  function focusPointById(id) {
    var node = baseNodes[id] ? baseNodes[id].g : null;
    if (!node) {
      var found = oursNodes.find(function (n) { return n.id === id; });
      if (found) node = found.g;
    }
    if (node) node.focus();
  }

  function renderStaticFrame() {
    svg.setAttribute('viewBox', '0 0 ' + geom.W + ' ' + geom.H);
    svg.setAttribute('width', geom.W);
    svg.setAttribute('height', geom.H);

    // Training band
    var bandX1 = xScale(TRAIN_MIN);
    var bandX2 = xScale(TRAIN_MAX);
    bandRectEl.setAttribute('x', bandX1.toFixed(2));
    bandRectEl.setAttribute('y', geom.padT);
    bandRectEl.setAttribute('width', (bandX2 - bandX1).toFixed(2));
    bandRectEl.setAttribute('height', geom.plotH);

    bandTextEl.setAttribute('x', (bandX1 + (geom.narrow ? 5 : 8)).toFixed(2));
    bandTextEl.setAttribute('y', (geom.padT + geom.plotH - (geom.narrow ? 6 : 9)).toFixed(2));
    bandTextEl.setAttribute('font-size', geom.fontBand);

    // Bottom X axis rule
    var axisY = geom.padT + geom.plotH;
    xAxisRuleEl.setAttribute('x1', geom.padL);
    xAxisRuleEl.setAttribute('x2', geom.padL + geom.plotW);
    xAxisRuleEl.setAttribute('y1', axisY);
    xAxisRuleEl.setAttribute('y2', axisY);

    // X ticks
    xTicksGroup.innerHTML = '';
    X_MAJOR_TICKS.forEach(function (tk) {
      var tx = xScale(tk.n);
      el('line', {
        x1: tx.toFixed(2),
        x2: tx.toFixed(2),
        y1: axisY,
        y2: axisY + 6,
        stroke: COLORS.muted,
        'stroke-width': 1
      }, xTicksGroup);
      var lbl = el('text', {
        'class': 'tick-label',
        x: tx.toFixed(2),
        y: axisY + (geom.narrow ? 19 : 21),
        'text-anchor': 'middle',
        'font-size': geom.fontTick
      }, xTicksGroup);
      lbl.textContent = tk.label;
    });
    X_MINOR_TICKS.forEach(function (n) {
      var tx = xScale(n);
      el('line', {
        x1: tx.toFixed(2),
        x2: tx.toFixed(2),
        y1: axisY,
        y2: axisY + 3.5,
        stroke: COLORS.muted,
        'stroke-width': 1
      }, xTicksGroup);
    });

    // Axis titles
    xAxisLabelEl.setAttribute('x', (geom.padL + geom.plotW / 2).toFixed(2));
    xAxisLabelEl.setAttribute('y', (geom.H - (geom.narrow ? 5 : 6)).toFixed(2));
    xAxisLabelEl.setAttribute('font-size', geom.fontAxis);

    var yCenter = geom.padT + geom.plotH / 2;
    var yLabelX = geom.narrow ? 13 : 16;
    yAxisLabelEl.setAttribute('x', yLabelX);
    yAxisLabelEl.setAttribute('y', yCenter.toFixed(2));
    yAxisLabelEl.setAttribute('transform', 'rotate(-90 ' + yLabelX + ' ' + yCenter.toFixed(2) + ')');
    yAxisLabelEl.setAttribute('font-size', geom.fontAxis);

    // Curve stroke width & marker sizes
    oursPathEl.setAttribute('stroke-width', geom.narrow ? 2.6 : 3.1);
    oursLabelEl.setAttribute('font-size', geom.fontOurs);

    oursNodes.forEach(function (node) {
      node.shape.setAttribute('r', geom.markerR);
      node.halo.setAttribute('r', geom.markerR + 5.5);
      node.focus.setAttribute('r', geom.markerR + 4.5);
    });
    BASELINE_IDS.forEach(function (id) {
      var bn = baseNodes[id];
      bn.label.setAttribute('font-size', geom.fontLabel);
      bn.halo.setAttribute('r', geom.narrow ? 10 : 12);
      bn.focus.setAttribute('r', geom.narrow ? 9 : 11);
    });

    // Hover guide vertical bounds
    guideLineEl.setAttribute('y1', geom.padT);
    guideLineEl.setAttribute('y2', axisY);
  }

  function renderYGrid(metric, domain, animateFade) {
    var mMeta = METRIC_META[metric];
    yAxisLabelEl.textContent = geom.narrow ? mMeta.yLabelCompact : mMeta.yLabelFull;

    if (animateFade && !reducedMotion && yGridGroup.childNodes.length > 0) {
      // Clone old grid out and fade it smoothly
      var oldGroup = yGridGroup;
      oldGroup.setAttribute('class', 'y-grid-exiting');
      oldGroup.style.transition = 'opacity 260ms ease';
      oldGroup.style.opacity = '0';
      setTimeout(function () {
        if (oldGroup.parentNode) oldGroup.parentNode.removeChild(oldGroup);
      }, 280);

      yGridGroup = el('g', { 'class': 'y-grid-current', style: 'opacity: 0; transition: opacity 320ms ease;' }, layers.grid);
      requestAnimationFrame(function () {
        yGridGroup.style.opacity = '1';
      });
    } else {
      layers.grid.innerHTML = '';
      yGridGroup = el('g', { 'class': 'y-grid-current' }, layers.grid);
    }

    domain.ticks.forEach(function (tk) {
      var ty = yScale(tk, domain);
      el('line', {
        x1: geom.padL,
        x2: geom.padL + geom.plotW,
        y1: ty.toFixed(2),
        y2: ty.toFixed(2),
        stroke: COLORS.grid,
        'stroke-width': 1
      }, yGridGroup);

      var lbl = el('text', {
        'class': 'tick-label',
        x: (geom.padL - (geom.narrow ? 7 : 10)).toFixed(2),
        y: ty.toFixed(2),
        'text-anchor': 'end',
        'dominant-baseline': 'central',
        'font-size': geom.fontTick
      }, yGridGroup);
      lbl.textContent = formatTickVal(metric, tk);
    });
  }

  function applySnapshot(snap) {
    anim.current = snap;

    // Curve path
    var d = snap.ours.map(function (pt, i) {
      return (i === 0 ? 'M' : 'L') + pt.x.toFixed(2) + ',' + pt.y.toFixed(2);
    }).join(' ');
    oursPathEl.setAttribute('d', d);
    oursHitPathEl.setAttribute('d', d);

    // FlowSplat label
    oursLabelEl.setAttribute('x', snap.oursLabel.x.toFixed(2));
    oursLabelEl.setAttribute('y', snap.oursLabel.y.toFixed(2));
    oursLabelEl.setAttribute('text-anchor', snap.oursLabel.anchor);

    // FlowSplat markers
    snap.ours.forEach(function (pt, idx) {
      var node = oursNodes[idx];
      node.g.setAttribute('transform', 'translate(' + pt.x.toFixed(2) + ',' + pt.y.toFixed(2) + ')');
    });

    // Baselines
    var halfS = geom.baseSize / 2;
    BASELINE_IDS.forEach(function (id) {
      var b = snap.baselines[id];
      var bn = baseNodes[id];
      bn.g.setAttribute('transform', 'translate(' + b.x.toFixed(2) + ',' + b.y.toFixed(2) + ')');

      if (bn.isPixel) {
        bn.shape.setAttribute('x', (-halfS).toFixed(2));
        bn.shape.setAttribute('y', (-halfS).toFixed(2));
        bn.shape.setAttribute('width', geom.baseSize.toFixed(2));
        bn.shape.setAttribute('height', geom.baseSize.toFixed(2));
      } else {
        bn.shape.setAttribute('points', trianglePoints(0, 0, geom.triR));
      }

      bn.label.setAttribute('x', b.lx.toFixed(2));
      bn.label.setAttribute('y', b.ly.toFixed(2));
      bn.label.setAttribute('text-anchor', b.anchor);
      if (bn.label.textContent !== b.text) {
        bn.label.textContent = b.text;
      }

      if (b.leader) {
        var dirY = b.ly > b.y ? 1 : -1;
        bn.leader.setAttribute('x1', b.x.toFixed(2));
        bn.leader.setAttribute('y1', (b.y + dirY * (halfS + 2)).toFixed(2));
        bn.leader.setAttribute('x2', (b.x + (b.lx - b.x) * 0.45).toFixed(2));
        bn.leader.setAttribute('y2', (b.ly - dirY * (geom.fontLabel * 0.62)).toFixed(2));
        bn.leader.setAttribute('opacity', '0.8');
      } else {
        bn.leader.setAttribute('opacity', '0');
      }
    });

    updateActiveGuideAndTooltip();
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function easeOutQuartic(t) {
    return 1 - Math.pow(1 - t, 3.6);
  }

  function interpolateSnapshot(from, to, t) {
    var ours = to.ours.map(function (pt, i) {
      var f = from.ours[i];
      return {
        id: pt.id,
        n: pt.n,
        x: lerp(f.x, pt.x, t),
        y: lerp(f.y, pt.y, t),
        raw: pt.raw
      };
    });

    var oursLabel = {
      x: lerp(from.oursLabel.x, to.oursLabel.x, t),
      y: lerp(from.oursLabel.y, to.oursLabel.y, t),
      anchor: t < 0.5 ? from.oursLabel.anchor : to.oursLabel.anchor
    };

    var baselines = {};
    BASELINE_IDS.forEach(function (id) {
      var f = from.baselines[id];
      var dest = to.baselines[id];
      baselines[id] = {
        id: id,
        x: lerp(f.x, dest.x, t),
        y: lerp(f.y, dest.y, t),
        lx: lerp(f.lx, dest.lx, t),
        ly: lerp(f.ly, dest.ly, t),
        anchor: t < 0.45 ? f.anchor : dest.anchor,
        text: dest.text,
        leader: dest.leader && t > 0.6,
        raw: dest.raw
      };
    });

    return {
      views: to.views,
      metric: to.metric,
      domain: to.domain,
      ours: ours,
      oursLabel: oursLabel,
      baselines: baselines
    };
  }

  function updateAriaLabels() {
    var vd = DATA.views[state.views];
    vd.ours.forEach(function (pt, idx) {
      var node = oursNodes[idx];
      var rangeTxt = pt.inTrainingRange ? 'within training range' : 'outside training range';
      node.g.setAttribute(
        'aria-label',
        'FlowSplat, ' + pt.nLabel + ' Gaussians (' + formatExactCount(pt.n) + ', ' + rangeTxt + '), ' +
        state.views + ' views: PSNR ' + formatMetric('psnr', pt.psnr) + ' dB, SSIM ' +
        formatMetric('ssim', pt.ssim) + ', LPIPS ' + formatMetric('lpips', pt.lpips)
      );
    });
    vd.baselines.forEach(function (b) {
      var bn = baseNodes[b.id];
      bn.g.setAttribute(
        'aria-label',
        b.name + ' (' + b.familyLabel + '), ' + b.nLabel + ' Gaussians (' + formatExactCount(b.n) + '), ' +
        state.views + ' views: PSNR ' + formatMetric('psnr', b.psnr) + ' dB, SSIM ' +
        formatMetric('ssim', b.ssim) + ', LPIPS ' + formatMetric('lpips', b.lpips)
      );
    });
  }

  function transitionToState(animate) {
    subtitleEl.textContent = 'DL3DV, ' + state.views + ' input views';
    var target = computeTargetSnapshot(state.views, state.metric);
    var domainChanged = !anim.current || anim.current.views !== state.views || anim.current.metric !== state.metric;

    renderYGrid(state.metric, target.domain, animate && domainChanged);
    updateAriaLabels();

    if (anim.rafId) {
      cancelAnimationFrame(anim.rafId);
      anim.rafId = null;
    }

    if (!animate || reducedMotion || !anim.current) {
      applySnapshot(target);
      syncActiveDisplay();
      return;
    }

    anim.from = anim.current;
    anim.to = target;
    // Timed from the first frame's own timestamp: inside an embedded frame that clock can
    // be far from performance.now(), which used to throw the points off the plot.
    anim.startTime = null;

    function step(now) {
      if (anim.startTime === null) anim.startTime = now;
      var rawT = Math.max(0, Math.min(1, (now - anim.startTime) / anim.duration));
      var eased = easeOutQuartic(rawT);
      applySnapshot(interpolateSnapshot(anim.from, anim.to, eased));
      if (rawT < 1) {
        anim.rafId = requestAnimationFrame(step);
      } else {
        anim.rafId = null;
        applySnapshot(anim.to);
        syncActiveDisplay();
      }
    }
    anim.rafId = requestAnimationFrame(step);
  }

  function getActiveId() {
    return state.hoverId || state.pinnedId;
  }

  function getPointInfo(id) {
    if (!id) return null;
    var vd = DATA.views[state.views];
    var snap = anim.current;
    if (!snap) return null;

    if (id.indexOf('ours_') === 0) {
      var pt = vd.ours.find(function (x) { return x.id === id; });
      var spt = snap.ours.find(function (x) { return x.id === id; });
      if (!pt || !spt) return null;
      return {
        id: id,
        kind: 'ours',
        name: 'FlowSplat',
        sub: pt.nLabel + ' Gaussians (' + formatExactCount(pt.n) + ')',
        note: pt.inTrainingRange
          ? 'Within training range (33K–262K)'
          : (pt.n < TRAIN_MIN ? 'Below training range (33K–262K)' : 'Beyond training range (33K–262K)'),
        psnr: pt.psnr,
        ssim: pt.ssim,
        lpips: pt.lpips,
        x: spt.x,
        y: spt.y
      };
    }

    var b = vd.baselines.find(function (x) { return x.id === id; });
    var sb = snap.baselines[id];
    if (!b || !sb) return null;
    return {
      id: id,
      kind: b.family,
      name: b.name,
      sub: b.nLabel + ' Gaussians (' + formatExactCount(b.n) + ') · ' + b.familyLabel,
      note: '',
      psnr: b.psnr,
      ssim: b.ssim,
      lpips: b.lpips,
      x: sb.x,
      y: sb.y
    };
  }

  function badgeSvg(kind) {
    if (kind === 'ours') {
      return '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><circle cx="5.5" cy="5.5" r="4.3" fill="' + COLORS.ours + '"/></svg>';
    }
    if (kind === 'pixel') {
      return '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><rect x="1.5" y="1.5" width="8" height="8" rx="0.8" fill="' + COLORS.pixel + '"/></svg>';
    }
    return '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><polygon points="5.5,1.2 10.2,9.8 0.8,9.8" fill="' + COLORS.query + '"/></svg>';
  }

  function syncActiveDisplay() {
    var activeId = getActiveId();

    oursNodes.forEach(function (node) {
      var on = node.id === activeId;
      node.g.classList.toggle('is-active', on);
      if (on && node.g.parentNode && document.activeElement !== node.g) {
        node.g.parentNode.appendChild(node.g);
      }
    });

    BASELINE_IDS.forEach(function (id) {
      var bn = baseNodes[id];
      var on = id === activeId;
      bn.g.classList.toggle('is-active', on);
      bn.label.classList.toggle('is-active', on);
      bn.label.classList.toggle('is-dim', !!(activeId && !on && !activeId.startsWith('ours_')));
      if (on && bn.g.parentNode && document.activeElement !== bn.g) {
        bn.g.parentNode.appendChild(bn.g);
      }
    });

    updateActiveGuideAndTooltip();
  }

  function updateActiveGuideAndTooltip() {
    var activeId = getActiveId();
    var info = getPointInfo(activeId);

    if (!info) {
      guideLineEl.classList.remove('is-visible');
      tooltipEl.hidden = true;
      if (!mobileReadoutEl.hidden) {
        mobileReadoutEl.hidden = true;
        postHeight();
      }
      return;
    }

    guideLineEl.setAttribute('x1', info.x.toFixed(2));
    guideLineEl.setAttribute('x2', info.x.toFixed(2));
    guideLineEl.classList.add('is-visible');

    var metricsHtml =
      '<div class="tt-metric' + (state.metric === 'psnr' ? ' is-current' : '') + '">' +
        '<span class="tt-metric-k">PSNR &uarr;</span>' +
        '<span class="tt-metric-v">' + formatMetric('psnr', info.psnr) + '</span>' +
      '</div>' +
      '<div class="tt-metric' + (state.metric === 'ssim' ? ' is-current' : '') + '">' +
        '<span class="tt-metric-k">SSIM &uarr;</span>' +
        '<span class="tt-metric-v">' + formatMetric('ssim', info.ssim) + '</span>' +
      '</div>' +
      '<div class="tt-metric' + (state.metric === 'lpips' ? ' is-current' : '') + '">' +
        '<span class="tt-metric-k">LPIPS &darr;</span>' +
        '<span class="tt-metric-v">' + formatMetric('lpips', info.lpips) + '</span>' +
      '</div>';

    if (geom.W < 520) {
      // Narrow screens: dock compact readout cleanly below chart so nothing ever covers the plot
      tooltipEl.hidden = true;
      mobileReadoutEl.innerHTML =
        '<div class="mr-top">' +
          '<span class="mr-left">' + badgeSvg(info.kind) + '<span class="mr-name">' + info.name + '</span></span>' +
          '<span class="mr-count">' + info.sub + '</span>' +
        '</div>' +
        '<div class="mr-metrics">' + metricsHtml + '</div>' +
        (info.note ? '<div class="mr-note">' + info.note + '</div>' : '');
      var wasHidden = mobileReadoutEl.hidden;
      mobileReadoutEl.hidden = false;
      if (wasHidden) postHeight();
      return;
    }

    if (!mobileReadoutEl.hidden) {
      mobileReadoutEl.hidden = true;
      postHeight();
    }

    tooltipEl.innerHTML =
      '<div class="tt-head">' +
        '<span class="tt-badge">' + badgeSvg(info.kind) + '</span>' +
        '<span class="tt-name">' + info.name + '</span>' +
      '</div>' +
      '<div class="tt-sub">' + info.sub + '</div>' +
      '<div class="tt-metrics">' + metricsHtml + '</div>' +
      (info.note ? '<div class="tt-note">' + info.note + '</div>' : '');

    tooltipEl.hidden = false;

    // Smart placement inside stage bounds
    var stageRect = stage.getBoundingClientRect();
    var svgRect = svg.getBoundingClientRect();
    var scaleX = svgRect.width / geom.W;
    var scaleY = svgRect.height / geom.H;
    var px = (svgRect.left - stageRect.left) + info.x * scaleX;
    var py = (svgRect.top - stageRect.top) + info.y * scaleY;

    var ttW = tooltipEl.offsetWidth || 232;
    var ttH = tooltipEl.offsetHeight || 110;
    var margin = 14;

    var left = px + margin;
    if (left + ttW > stageRect.width - 6) {
      left = px - ttW - margin;
    }
    left = Math.max(6, Math.min(stageRect.width - ttW - 6, left));

    var top = py - ttH / 2;
    if (top < 24) top = py + margin;
    if (top + ttH > stageRect.height - 6) {
      top = Math.max(24, stageRect.height - ttH - 6);
    }

    tooltipEl.style.left = Math.round(left) + 'px';
    tooltipEl.style.top = Math.round(top) + 'px';
  }

  // Sliding pill thumb for segmented controls
  function positionThumb(container) {
    var thumb = container.querySelector('.seg-thumb');
    var active = container.querySelector('.seg-btn.is-active');
    if (!thumb || !active) return;
    thumb.style.width = active.offsetWidth + 'px';
    thumb.style.transform = 'translateX(' + (active.offsetLeft - 3) + 'px)';
  }

  function initControls() {
    metricControl.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.dataset.metric;
        if (next === state.metric) return;
        state.metric = next;
        metricControl.querySelectorAll('.seg-btn').forEach(function (b) {
          var on = b.dataset.metric === next;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        positionThumb(metricControl);
        transitionToState(true);
      });
    });

    viewsControl.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.dataset.views;
        if (next === state.views) return;
        state.views = next;
        viewsControl.querySelectorAll('.seg-btn').forEach(function (b) {
          var on = b.dataset.views === next;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        positionThumb(viewsControl);
        transitionToState(true);
      });
    });

    // Keyboard arrow support on segmented controls
    [metricControl, viewsControl].forEach(function (ctrl) {
      ctrl.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        var btns = Array.prototype.slice.call(ctrl.querySelectorAll('.seg-btn'));
        var idx = btns.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        var nextIdx = e.key === 'ArrowRight'
          ? (idx + 1) % btns.length
          : (idx - 1 + btns.length) % btns.length;
        btns[nextIdx].focus();
        btns[nextIdx].click();
      });
    });
  }

  // Natural iframe height reporting (no vh feedback loop)
  var lastPostedHeight = -1;
  function postHeight() {
    var h = Math.ceil(shell.getBoundingClientRect().height);
    if (h > 0 && h !== lastPostedHeight) {
      lastPostedHeight = h;
      try {
        window.parent.postMessage({ type: 'flowsplat:height', height: h }, '*');
      } catch (_) {}
    }
  }

  function handleResize() {
    computeGeom();
    renderStaticFrame();
    positionThumb(metricControl);
    positionThumb(viewsControl);
    transitionToState(false);
    postHeight();
  }

  // Bootstrap
  computeGeom();
  initSvg();
  initControls();
  renderStaticFrame();
  positionThumb(metricControl);
  positionThumb(viewsControl);
  transitionToState(false);

  if (typeof ResizeObserver !== 'undefined') {
    var lastW = Math.round(svgWrap.getBoundingClientRect().width);
    var ro = new ResizeObserver(function () {
      var curW = Math.round(svgWrap.getBoundingClientRect().width);
      if (Math.abs(curW - lastW) >= 2) {
        lastW = curW;
        handleResize();
      } else {
        postHeight();
      }
    });
    ro.observe(shell);
  }

  window.addEventListener('resize', handleResize);
  window.addEventListener('load', function () {
    positionThumb(metricControl);
    positionThumb(viewsControl);
    postHeight();
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      positionThumb(metricControl);
      positionThumb(viewsControl);
      postHeight();
    });
  }

  // Initial post after layout settles
  requestAnimationFrame(function () {
    positionThumb(metricControl);
    positionThumb(viewsControl);
    postHeight();
  });
})();
