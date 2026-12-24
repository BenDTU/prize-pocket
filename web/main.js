// Start-up: keyboard, touch and gamepad input, screen sizing, and the 59.73 Hz clock.
{
  // Keyboard -> handheld buttons
  const KEYS = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    KeyW: 'up',
    KeyS: 'down',
    KeyA: 'left',
    KeyD: 'right',
    KeyX: 'a',
    KeyK: 'a',
    Space: 'a',
    KeyZ: 'b',
    KeyJ: 'b',
    Escape: 'b',
    Backspace: 'b',
    Enter: 'start',
    ShiftRight: 'select',
    ShiftLeft: 'select',
  };

  // On-screen buttons light up when pressed by any input
  const el = {};
  document.querySelectorAll('[data-k]').forEach(b => (el[b.dataset.k] = b));
  const pad_ = document.getElementById('pad'),
    show = (k, on) => {
      if (el[k]) el[k].classList.toggle('on', on);
      else pad_.classList.toggle(k, on);
    };
  const dn = k => {
      press(k);
      show(k, true);
    },
    up = k => {
      lift(k);
      show(k, false);
    };
  addEventListener('keydown', e => {
    const k = KEYS[e.code];
    if (!k || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    audioOn();
    if (!e.repeat) dn(k);
  });
  addEventListener('keyup', e => {
    const k = KEYS[e.code];
    if (k) up(k);
  });
  const all = () => ['up', 'down', 'left', 'right', 'a', 'b', 'start', 'select'].forEach(up);
  addEventListener('blur', all);
  for (const k in el) {
    const b = el[k];
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      try {
        b.setPointerCapture(e.pointerId);
      } catch {}
      audioOn();
      dn(k);
    });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'])
      b.addEventListener(n, () => up(k));
  }

  // The touch d-pad is eight-way: diagonals steer the crane
  const dirs = e => {
    const r = pad_.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width - 0.5,
      y = (e.clientY - r.top) / r.height - 0.5,
      d = Math.hypot(x, y); // eight-way: diagonals steer the crane
    const w = {
      left: x < -0.1 && Math.abs(x) > Math.abs(y) * 0.45,
      right: x > 0.1 && Math.abs(x) > Math.abs(y) * 0.45,
      up: y < -0.1 && Math.abs(y) > Math.abs(x) * 0.45,
      down: y > 0.1 && Math.abs(y) > Math.abs(x) * 0.45,
    };
    for (const k in w) w[k] && d > 0.1 ? held[k] || dn(k) : held[k] && up(k);
  };
  let pid = null;
  pad_.addEventListener('pointerdown', e => {
    e.preventDefault();
    pid = e.pointerId;
    try {
      pad_.setPointerCapture(pid);
    } catch {}
    audioOn();
    dirs(e);
  });
  pad_.addEventListener('pointermove', e => {
    if (e.pointerId === pid) dirs(e);
  });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'])
    pad_.addEventListener(n, () => {
      pid = null;
      ['up', 'down', 'left', 'right'].forEach(up);
    });
  document.addEventListener('contextmenu', e => {
    if (e.target.closest('.shell')) e.preventDefault();
  });
  canvas.addEventListener('pointerdown', () => {
    canvas.focus();
    audioOn();
  });

  // Gamepads are polled once per frame
  let gp = {};
  const gamepad = () => {
    let g;
    try {
      g =
        navigator.getGamepads?.().find?.(Boolean) ??
        [...(navigator.getGamepads?.() || [])].find(Boolean);
    } catch {
      return;
    }
    if (!g) return;
    const b = i => g.buttons[i]?.pressed,
      now = {
        up: b(12) || g.axes[1] < -0.5,
        down: b(13) || g.axes[1] > 0.5,
        left: b(14) || g.axes[0] < -0.5,
        right: b(15) || g.axes[0] > 0.5,
        a: b(0) || b(3),
        b: b(1) || b(2),
        start: b(9),
        select: b(8),
      };
    for (const k in now) if (!!now[k] !== !!gp[k]) now[k] ? dn(k) : up(k);
    gp = now;
  };

  const root = document.documentElement,
    shell = document.querySelector('.shell');

  // Scale by whole device pixels only, so every LCD dot is the same size
  function fit() {
    // whole device pixels only, so every LCD dot is the same size
    const W = innerWidth,
      H = innerHeight,
      r = devicePixelRatio || 1,
      land = W > H * 1.12,
      hint = matchMedia('(pointer:fine)').matches && H > 520 ? 30 : 0;
    const aw = land ? W - 2 * clamp(W * 0.19, 118, 210) - 76 : Math.min(W - 60, 620),
      ah = land ? H - 86 - hint : H - 306 - hint;
    const n = Math.max(1, Math.floor(Math.min(aw / 160, ah / 144) * r)),
      px = n / r;
    shell.classList.toggle('land', land);
    root.style.setProperty('--px', px + 'px');
    canvas.parentElement.classList.toggle('grid', n > 2);
  }
  addEventListener('resize', fit);
  fit();
  {
    // Page background: prize silhouettes, tone on tone
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    g.fillStyle = '#eda920';
    [
      [4, 4, 0],
      [36, 20, 12],
      [68, 4, 22],
      [20, 52, 24],
      [52, 68, 5],
      [76, 44, 13],
    ].forEach(([x, y, i]) =>
      PRIZES[i].px.forEach((v, k) => {
        if (v && v !== 1) g.fillRect(x + (k % 16), y + (k >> 4), 1, 1);
      }),
    );
    try {
      document.body.style.setProperty('--bag', `url(${c.toDataURL()})`);
    } catch {}
  }

  // Load the newest save available, then run game steps at a fixed rate whatever the display does
  function boot(d) {
    let s = null;
    try {
      s = JSON.parse(localStorage.getItem(KEY));
    } catch {}
    if (good(d?.st) && (!s || newer(d.st, s))) s = d.st;
    if (good(s)) adopt(s);
    else for (let i = 0; i < 30; i++) marketTick();
    ticker = 'Prices move every few seconds. Watch the chart and sell high!';
    enterScene('title');
    link();
    let last = performance.now(),
      acc = 0;
    const dt = 1000 / 59.7275;
    const frame = t => {
      acc += Math.min(t - last, 100);
      last = t;
      let n = 0;
      if (acc >= dt) {
        gamepad();
        while (acc >= dt && n++ < 5) {
          step();
          acc -= dt;
        }
        renderFrame();
        updateMusic();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // Pause sound and save when the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      all();
      audio.ctx?.suspend().catch(() => {});
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch {}
      push(true);
    } else audio.ctx?.resume().catch(() => {});
  });
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({ st: state }));
  if (hot?.ready) hot.ready(boot);
  else boot(hot?.data);
}
