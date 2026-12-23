'use strict';
(() => {
  const $ = (selector) => document.querySelector(selector);
  const intro = $('#intro'),
    stage = $('.pin'),
    frame = $('#intro-frame'),
    cover = $('.cover');
  const mast = $('#mast'),
    toggle = $('.menu'),
    watch = $('#autoplay'),
    film = $('#film');
  const chapters = [...document.querySelectorAll('.chapters button')];
  const lines = [...document.querySelectorAll('.narration p')];
  const links = [...document.querySelectorAll('nav a')];
  const sections = links.map((a) => $(a.hash));
  const allSections = [...document.querySelectorAll('main > section')];
  const firstSection = allSections[1];
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let progress = -1,
    playing = false,
    lastTime = 0;

  // The page owns time. The embedded scene never traps the scroll wheel.
  function sync() {
    frame.contentWindow.postMessage(
      { type: 'flowsplat:progress', progress, visible: stage.getBoundingClientRect().bottom > 0 },
      '*',
    );
  }
  window.addEventListener('message', (e) => {
    if (e.source === frame.contentWindow) {
      if (e.data?.type === 'flowsplat:ready') {
        if (e.data.webgl === false) {
          lines[3].textContent =
            'One of the four patio photographs. Watch the video for the full reconstruction.';
          stage.classList.add('fallback');
        }
        sync();
      }
      if (e.data?.type === 'flowsplat:interrupt') stop();
    }
    if (e.data?.type !== 'flowsplat:height') return;
    for (const embed of document.querySelectorAll('.embed')) {
      if (e.source === embed.contentWindow && Number.isFinite(e.data.height) && e.data.height > 100)
        embed.style.height = Math.min(3800, Math.ceil(e.data.height)) + 'px';
    }
  });
  frame.addEventListener('load', sync);
  const duration = () => intro.offsetHeight - stage.offsetHeight;
  const label = watch.querySelector('span');
  const foot = $('.intro-foot');
  const story = $('.story');
  const maxProgress = 0.999;
  const phase = [0, 0.29, 0.565, 0.815, 1.04];
  function setCurrent(element, active) {
    if (active && !element.hasAttribute('aria-current')) element.setAttribute('aria-current', 'location');
    if (!active) element.removeAttribute('aria-current');
  }
  function updateLabel() {
    const title = playing ? 'Pause intro' : progress >= maxProgress ? 'Replay intro' : 'Play intro';
    if (label.textContent !== title) label.textContent = title;
  }
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let chromeSection = null;
  function refresh() {
    const y = scrollY + mast.offsetHeight + 1;
    const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const index = atEnd ? sections.length - 1 : sections.findLastIndex((el) => el.offsetTop <= y + 1);
    const currentSection = allSections.findLast((el) => el.offsetTop <= y);
    const light = !!currentSection?.classList.contains('light');
    mast.classList.toggle('past', y >= firstSection.offsetTop);
    mast.classList.toggle('pale', light);
    // Phone browsers colour the status bar and the area around their toolbar from the theme colour or, in newer
    // Safari, from the body's background. Both follow the section under the header.
    if (currentSection !== chromeSection) {
      chromeSection = currentSection;
      const own = currentSection && getComputedStyle(currentSection).backgroundColor;
      const colour = own && !/rgba\(.*, 0\)|transparent/.test(own) ? own : '#08090b';
      themeColor.content = colour;
      document.documentElement.style.backgroundColor = document.body.style.backgroundColor = colour;
    }
    mast.classList.toggle('intro-active', y < firstSection.offsetTop && scrollY > 50);
    links.forEach((link, i) => setCurrent(link, i === index));
    const p = clamp(scrollY / duration());
    const exiting = clamp((scrollY - duration()) / 120);
    foot.style.opacity = 1 - exiting;
    foot.style.visibility = exiting === 1 ? 'hidden' : '';
    story.style.visibility = exiting === 1 ? 'hidden' : '';
    if (p === progress) return;
    progress = p;
    intro.style.setProperty('--p', p);
    const fade = clamp(p / 0.078);
    const mobile = matchMedia(
      '(max-width:759px) and (max-aspect-ratio:6/5), (max-aspect-ratio:92/100)',
    ).matches;
    cover.style.transform = 'translateY(' + (mobile ? 0 : -50) + '%) translateY(' + -fade * 24 + 'px)';
    cover.style.opacity = 1 - fade;
    stage.classList.toggle('story-active', fade >= 1);
    story.style.opacity = clamp((p - 0.078) * 30);
    lines.forEach((line, i) => {
      const a = clamp(Math.min(p - phase[i], phase[i + 1] - p) * 36);
      line.style.opacity = a;
      line.style.transform = 'translateY(' + (1 - a) * 8 + 'px)';
      line.setAttribute('aria-hidden', a < 0.5);
      setCurrent(chapters[i], p >= phase[i] && p < phase[i + 1]);
    });
    stage.classList.toggle('orbit', p > 0.86);
    if (p >= maxProgress && playing) stop();
    updateLabel();
    sync();
  }
  function stop() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(playFrame);
    watch.querySelector('use').setAttribute('href', '#play');
    updateLabel();
  }
  function advance(time) {
    if (!playing) return;
    const dt = Math.min(70, time - lastTime);
    lastTime = time;
    // Give the point transformer 11 seconds while slowing the rest to ~38 s total.
    const attributes = goal >= phase[2] && goal < phase[3];
    goal += attributes ? (dt * (phase[3] - phase[2])) / 11000 : dt / 36000;
    window.scrollTo({ top: Math.min(goal, 1) * duration(), behavior: 'instant' });
    if (goal >= 1) stop();
    else playFrame = requestAnimationFrame(advance);
  }
  let playFrame = 0,
    goal = 0;
  watch.addEventListener('click', () => {
    if (playing) {
      stop();
      return;
    }
    const replay = progress >= maxProgress;
    goal = replay ? 0 : progress;
    if (replay) window.scrollTo({ top: 0, behavior: 'instant' });
    lastTime = performance.now();
    playing = true;
    watch.querySelector('use').setAttribute('href', '#pause');
    updateLabel();
    playFrame = requestAnimationFrame(advance);
  });
  for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
    window.addEventListener(
      type,
      (e) => {
        if (playing && !watch.contains(e.target)) stop();
      },
      { passive: true },
    );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  });
  document.querySelectorAll('[data-progress]').forEach((btn) =>
    btn.addEventListener('click', () => {
      stop();
      window.scrollTo({
        top: duration() * Number(btn.dataset.progress),
        behavior: reduced.matches ? 'instant' : 'smooth',
      });
    }),
  );
  function menu(on) {
    mast.classList.toggle('open', on);
    toggle.setAttribute('aria-expanded', on);
  }
  toggle.onclick = () => menu(!mast.classList.contains('open'));
  document.addEventListener('click', (e) => {
    if (!toggle.contains(e.target)) menu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') menu(false);
  });
  document.querySelectorAll('a[href^="#"]').forEach((a) =>
    a.addEventListener('click', (e) => {
      stop();
      if (a.hash === '#intro' || scrollY < duration()) {
        e.preventDefault();
        window.scrollTo({
          top: Math.max(0, $(a.hash).offsetTop - mast.offsetHeight),
          behavior: 'instant',
        });
      }
    }),
  );
  document.querySelectorAll('[data-film]').forEach((btn) =>
    btn.addEventListener('click', () => {
      stop();
      film.showModal();
      film
        .querySelector('video')
        .play()
        .catch(() => {});
    }),
  );
  film.querySelector('video').onended = () => film.close();
  film.querySelector('.dismiss').onclick = () => film.close();
  film.onclick = (e) => {
    if (e.target === film) film.close();
  };
  film.onclose = () => film.querySelector('video').pause();
  $('.copy').onclick = async () => {
    const text = $('#entry'),
      label = $('.copy span');
    try {
      await navigator.clipboard.writeText(text.textContent);
      label.textContent = 'Copied';
    } catch {
      window.getSelection().selectAllChildren(text);
      label.textContent = document.execCommand('copy') ? 'Copied' : 'Text selected';
    }
    setTimeout(() => (label.textContent = 'Copy BibTeX'), 2000);
  };
  window.addEventListener('scroll', refresh, { passive: true });
  window.addEventListener('resize', () => {
    progress = -1;
    refresh();
  });
  new ResizeObserver(refresh).observe(document.body);
  refresh();
})();
