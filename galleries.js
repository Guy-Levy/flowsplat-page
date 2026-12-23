'use strict';
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const film = document.getElementById('film');
  const makeVideo = () => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.loop = true;
    v.preload = 'auto';
    v.setAttribute('aria-hidden', 'true');
    v.disableRemotePlayback = true;
    return v;
  };

  // Each gallery only requests movie files as the reader reaches it.
  function gallery(id, scenes, order, thumb) {
    const root = document.getElementById(id);
    const $ = (sel) => root.querySelector(sel);
    const stage = $('.stage'),
      thumbs = $('.thumbs'),
      motion = $('.motion');
    const state = { root, $, stage, active: false, paused: reduced, started: false, scene: null };
    const buttons = order.map((n) => {
      const b = document.createElement('button');
      const image = new Image();
      image.alt = scenes[n - 1];
      image.loading = 'lazy';
      image.src = thumb(n);
      b.append(image);
      b.title = image.alt;
      b.onclick = () => select(n, true);
      thumbs.append(b);
      return b;
    });
    function select(n, scroll = false) {
      if (n === state.scene) return;
      state.scene = n;
      $('.scene-name').textContent = scenes[n - 1];
      buttons.forEach((btn, i) => btn.setAttribute('aria-pressed', order[i] === n));
      if (scroll) {
        const active = buttons[order.indexOf(n)];
        thumbs.scrollLeft =
          active.offsetLeft - thumbs.offsetLeft - (thumbs.clientWidth - active.offsetWidth) / 2;
      }
      state.load();
    }
    state.update = () => {
      state.playing = state.active && !state.paused && !document.hidden && !film.open;
      state.playback();
      motion.querySelector('use').setAttribute('href', state.paused ? '#play' : '#pause');
      motion.setAttribute('aria-label', state.paused ? 'Play camera' : 'Pause camera');
    };
    motion.onclick = () => {
      state.paused = !state.paused;
      state.update();
    };
    document.addEventListener('visibilitychange', state.update);
    new MutationObserver(state.update).observe(film, { attributes: true, attributeFilter: ['open'] });
    new IntersectionObserver(
      ([entry]) => {
        state.active = entry.isIntersecting;
        if (state.active && !state.started) {
          state.started = true;
          select(order[0]);
        }
        state.update();
      },
      { rootMargin: '140px' },
    ).observe(stage);
    state.play = (v) => {
      if (state.playing)
        v.play().catch((e) => {
          if (e.name === 'NotAllowedError') {
            state.paused = true;
            state.update();
          }
        });
      else v.pause();
    };
    return state;
  }

  const budget = gallery(
    'budget',
    [
      'Stout’s Shoes',
      'Capitol monument',
      'Colonnade',
      'Plaza topiary',
      'Temple courtyard',
      'Grill showroom',
      'Furniture showroom',
    ],
    [1, 2, 7, 3, 6, 5, 4],
    (n) => 'assets/scenes/s' + n + '_1048576.jpg',
  );
  {
    const { $, stage } = budget;
    const poster = $('.stage-poster'),
      bar = $('.bar'),
      ctl = $('#gal-ctl'),
      hint = $('#gal-hint'),
      slider = $('#budget-count'),
      stops = [...budget.root.querySelectorAll('#steps button')];
    const counts = [16384, 65536, 262144, 524288, 1048576];
    const sceneOrder = [1, 2, 7, 3, 6, 5, 4].map((n) => 's' + n);
    const file = (sc, n, ext) => 'assets/scenes/' + sc + '_' + n + '.' + ext;
    const files = {};
    let scene = null,
      vids = {},
      cur = null,
      turn = 0,
      live = false,
      level = 2,
      lead = 0.12,
      lag = 0.03,
      prefetching = false;
    const SPEED = 1;

    function load(sc, n) {
      const f = file(sc, n, 'mp4');
      if (files[f]) return files[f];
      const o = (files[f] = { part: 0, scene: sc });
      o.done = new Promise((resolve) => {
        const x = new XMLHttpRequest();
        const end = (url) => {
          o.part = 1;
          o.url = url;
          resolve();
          progress();
        };
        o.stop = () => {
          delete files[f];
          x.abort();
          resolve();
        };
        x.open('GET', f);
        x.responseType = 'blob';
        x.onprogress = (e) => {
          if (e.lengthComputable) {
            o.part = e.loaded / e.total;
            progress();
          }
        };
        x.onload = () => end(x.status === 200 ? URL.createObjectURL(x.response) : f);
        x.onerror = () => end(f);
        x.send();
      });
      return o;
    }

    function free(sc) {
      Object.keys(files).forEach((f) => {
        const o = files[f];
        if (!o.url && o.scene !== sc) o.stop();
      });
    }

    function ready(sc, n) {
      const o = files[file(sc, n, 'mp4')];
      return !!(o && o.url);
    }

    function complete(sc) {
      return counts.every((n) => ready(sc, n));
    }

    function loadScene(sc) {
      const first = counts[level];
      return load(sc, first).done.then(() => {
        if (!ready(sc, first)) return;
        return Promise.all(counts.map((n) => load(sc, n).done));
      });
    }

    function progress() {
      if (!scene) return;
      let sum = 0;
      counts.forEach((n) => {
        const o = files[file(scene, n, 'mp4')];
        sum += o ? o.part : 0;
      });
      bar.style.transform = 'scaleX(' + sum / counts.length + ')';
    }

    function video(n) {
      if (vids[n]) return vids[n];
      const v = makeVideo();
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.defaultPlaybackRate = SPEED;
      v.playbackRate = SPEED;
      v.src = ready(scene, n) ? files[file(scene, n, 'mp4')].url : file(scene, n, 'mp4');
      stage.insertBefore(v, bar);
      return (vids[n] = v);
    }

    function when(v, state, event, f) {
      if (v.readyState >= state) f();
      else v.addEventListener(event, f, { once: true });
    }

    function reveal(v) {
      Object.keys(vids).forEach((k) => {
        const el = vids[k];
        el.classList.toggle('on', el === v);
        if (el !== v) el.pause();
      });
      cur = v;
      stage.classList.add('live');
      stage.classList.remove('busy');
      budget.play(v);
      resume(v, 16);
    }

    function resume(v, left) {
      if (cur !== v || complete(scene)) return;
      const b = v.buffered;
      const full = b.length && b.end(b.length - 1) - b.start(0) > v.duration - 0.3;
      if (v.currentSrc.indexOf('blob:') && !full && left) setTimeout(resume, 500, v, left - 1);
      else loadScene(scene);
    }

    function start() {
      live = true;
      stage.classList.remove('wait');
      counts.forEach((n) => {
        if (ready(scene, n)) video(n);
      });
      show();
      if (!prefetching && innerWidth > 760 && !(navigator.connection && navigator.connection.saveData)) {
        prefetching = true;
        (function next(i) {
          if (i === sceneOrder.length) return;
          if (!scene || !complete(scene) || stage.classList.contains('busy')) {
            setTimeout(next, 1000, i);
            return;
          }
          loadScene(sceneOrder[i]).then(() => {
            setTimeout(next, 100, complete(sceneOrder[i]) ? i + 1 : i);
          });
        })(0);
      }
    }

    function show() {
      const id = ++turn,
        n = counts[level];
      if (!scene) return;
      if (!live) {
        poster.src = file(scene, n, 'jpg');
        load(scene, n);
        return;
      }
      const o = files[file(scene, n, 'mp4')];
      if (o && !o.url && !vids[n] && o.part > 0.6) {
        stage.classList.add('busy');
        o.done.then(() => {
          if (id === turn) show();
        });
        return;
      }
      if (!ready(scene, n) && !vids[n]) free(null);
      const v = video(n);
      if (v === cur) {
        stage.classList.remove('busy');
        return;
      }
      stage.classList.add('busy');
      if (v.readyState < 2 && budget.playing) v.play().catch(() => {});
      if (!cur) {
        when(v, 2, 'loadeddata', () => {
          if (id === turn) reveal(v);
        });
        return;
      }
      when(v, 1, 'loadedmetadata', () => join(v, id, 3));
      setTimeout(() => {
        if (id === turn && cur !== v && v.readyState >= 2) reveal(v);
      }, 2500);
    }

    function join(v, id, tries) {
      if (id !== turn || cur === v) return;
      const D = v.duration || 1;
      const t = (cur.currentTime + (cur.paused || !budget.playing ? 0 : lead * SPEED)) % D;
      const t0 = performance.now();
      let took = 0;
      if (v.readyState >= 2) v.pause();
      v.currentTime = t;
      (function wait() {
        if (id !== turn || cur === v) return;
        if (v.seeking || v.readyState < 2) {
          requestAnimationFrame(wait);
          return;
        }
        if (!took) {
          v.pause();
          took = (performance.now() - t0) / 1000;
        }
        if (cur.paused || !budget.playing) {
          reveal(v);
          return;
        }
        let d = v.currentTime - cur.currentTime;
        if (d > D / 2) d -= D;
        else if (d < -D / 2) d += D;
        lead = Math.max(0.06, Math.min(0.5, took * 1.2 + 0.03));
        if (d < -0.1 && tries > 0) {
          join(v, id, tries - 1);
          return;
        }
        if (d > lag) {
          requestAnimationFrame(wait);
          return;
        }
        const at = v.currentTime;
        v.play().catch(() => {});
        (function run() {
          if (id !== turn) {
            if (cur !== v) v.pause();
            return;
          }
          if (v.currentTime === at && !v.paused && !cur.paused && budget.playing) {
            requestAnimationFrame(run);
            return;
          }
          const e = v.currentTime - cur.currentTime;
          if (Math.abs(e) < 0.3) lag = Math.max(0, Math.min(0.3, lag - e * 0.7));
          reveal(v);
        })();
      })();
    }

    function pick(sc) {
      scene = sc;
      live = false;
      turn++;
      Object.keys(vids).forEach((k) => {
        vids[k].pause();
        vids[k].remove();
      });
      vids = {};
      cur = null;
      stage.classList.remove('live', 'busy');
      free(sc);
      stage.classList.add('wait');
      poster.src = file(sc, counts[level], 'jpg');
      const go = () => {
        if (scene === sc && !live) start();
      };
      loadScene(sc).then(go);
      progress();
      setTimeout(go, 5000);
    }

    function syncSlider(i) {
      level = i;
      slider.value = i;
      const frac = i / (stops.length - 1);
      slider.style.setProperty('--p', 'calc(var(--r) + (100% - 2 * var(--r)) * ' + frac + ')');
      slider.setAttribute('aria-valuetext', counts[i].toLocaleString('en-US') + ' Gaussians');
      stops.forEach((b, k) => {
        b.classList.toggle('on', k === i);
        b.setAttribute('aria-pressed', k === i);
      });
      show();
    }

    stops.forEach((b, i) => {
      b.style.left = 'calc(var(--r) + (100% - 2 * var(--r)) * ' + i / (stops.length - 1) + ')';
      b.onclick = () => syncSlider(i);
    });
    slider.oninput = () => syncSlider(+slider.value);

    budget.playback = () => {
      Object.keys(vids).forEach((k) => {
        const el = vids[k];
        if (el === cur) budget.play(el);
        else el.pause();
      });
    };
    budget.load = () => pick('s' + budget.scene);

    syncSlider(level);

    if (ctl && hint) {
      const seen = new IntersectionObserver(
        (es) => {
          if (!es.some((e) => e.isIntersecting)) return;
          seen.disconnect();
          hint.classList.add('on');
        },
        { threshold: 1 },
      );
      seen.observe(ctl);
      const dismissHint = () => {
        seen.disconnect();
        hint.classList.remove('on');
      };
      ['pointerdown', 'keydown', 'input'].forEach((ev) => ctl.addEventListener(ev, dismissHint));
    }
  }
})();

const sceneModes = document.querySelectorAll('#scene-mode button');
const live = document.getElementById('live-gallery');
const viewer = document.getElementById('viewer-frame');
const movies = document.getElementById('budget');
// The 3D slider's hint arrows retire at its first use, while the viewer itself reloads with every visit to its mode.
let sliderUsed = false;
addEventListener('message', (e) => {
  if (e.source === viewer.contentWindow && e.data?.type === 'flowsplat:slider-used') sliderUsed = true;
});
sceneModes.forEach(
  (b, i) =>
    (b.onclick = () => {
      if (b.getAttribute('aria-pressed') === 'true') return;
      sceneModes.forEach((other) => other.setAttribute('aria-pressed', other === b));
      if (i) {
        // Both modes have the same layout, so the frame starts at its final height: down to the thumbnails, plus the
        // 8px it reaches beyond them. It reports its own height from then on.
        const thumbs = movies.querySelector('.thumbs').getBoundingClientRect();
        viewer.style.height = Math.ceil(thumbs.bottom - movies.getBoundingClientRect().top + 8) + 'px';
        live.querySelector('.caption').style.minHeight = movies.querySelector('.caption').offsetHeight + 'px';
      }
      movies.hidden = !!i;
      live.hidden = !i;
      if (i) viewer.src = 'viewer/index.html' + (sliderUsed ? '#slider-used' : '');
      else viewer.removeAttribute('src');
    }),
);
