const rnd = Math.random,
  ri = n => (rnd() * n) | 0,
  clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  pick = a => a[ri(a.length)];
const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 1.63;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const UI = ['#20183c', '#100820', '#a098e8', '#f8f4e0'];
const say = s => {
  const e = document.getElementById('say');
  if (e.textContent !== s) e.textContent = s;
};
const pad = (s, n) => String(s).padStart(n);

// --- state and saving ----------------------------------------------------
const TICK = 480,
  HIST = 48; // one market tick is about 8 seconds
const fresh = (epoch = 0) => ({
  v: 1,
  epoch,
  rev: 0,
  coins: 60,
  own: Array(30).fill(0),
  gold: Array(30).fill(0),
  pits: [[], [], []],
  mk: {
    x: Array.from({ length: 30 }, () => gauss() * 0.25),
    tr: [0, 0, 0],
    h: Array.from({ length: 30 }, () => []),
    ev: null,
    n: 0,
  },
  plays: 0,
  wins: 0,
  earned: 0,
  best: 0,
  music: true,
  sfx: true,
  met: false,
  done: false,
  at: Date.now(),
});
let st = fresh(),
  dirty = false,
  remote = null,
  busy = false,
  lastPush = 0;
const KEY = 'prize-pocket-save';
const good = s =>
  s &&
  s.v === 1 &&
  Array.isArray(s.own) &&
  s.own.length === 30 &&
  Array.isArray(s.gold) &&
  s.mk &&
  Array.isArray(s.mk.x) &&
  Number.isFinite(s.coins);
const newer = (a, b) => a.epoch > b.epoch || (a.epoch === b.epoch && a.rev > b.rev);
function save() {
  st.rev++;
  st.at = Date.now();
  dirty = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(st));
  } catch {}
}
function adopt(s) {
  st = Object.assign(fresh(), JSON.parse(JSON.stringify(s)));
  A.music = st.music;
  A.sfx = st.sfx;
  shown = st.coins;
  const n = clamp(((Date.now() - st.at) / 8000) | 0, 0, 60);
  for (let i = 0; i < n; i++) mkTick(); // the market kept moving while you were away
}
async function link() {
  // keeps each player's save in their own private document, when the page is hosted with one
  try {
    if (!window.claude?.use) return;
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db || !user) return;
    const id = await user.id();
    if (!id) return;
    const doc = db.doc('data/users/' + id + '/save'),
      snap = await doc.get();
    if (snap.metadata?.fromCache && !snap.exists) return;
    if (snap.exists) {
      const s = snap.data();
      let o = null;
      try {
        o = JSON.parse(s.json);
      } catch {}
      if (good(o) && newer(o, st)) {
        adopt(o);
        if (scene !== SC.crane) go(scene === SC.title ? 'title' : 'hub');
      }
    }
    remote = doc;
    dirty = true;
  } catch {}
}
async function push(now) {
  if (!remote || busy || !dirty || (!now && Date.now() - lastPush < 6000)) return;
  busy = true;
  dirty = false;
  lastPush = Date.now();
  try {
    await remote.set({ json: JSON.stringify(st), rev: st.rev });
  } catch {
    dirty = true;
  }
  busy = false;
}
const uniq = () => st.own.filter((n, i) => n + st.gold[i] > 0).length;
const setN = s => PRIZES.filter(p => p.set === s && st.own[p.id] + st.gold[p.id] > 0).length;
const open = s => uniq() >= SETS[s].need;
const spare = () =>
  st.own.reduce((a, n) => a + Math.max(0, n - 1), 0) +
  st.gold.reduce((a, n) => a + Math.max(0, n - 1), 0);

// --- market ----------------------------------------------------------------
const baseOf = id => {
  const p = PRIZES[id];
  return SETS[p.set].base[p.rar] * (0.92 + ((id * 7) % 5) * 0.04);
};
const price = (id, g) => Math.max(1, Math.round(baseOf(id) * Math.exp(st.mk.x[id]) * (g ? 6 : 1)));
const NEWS = [
  [0, 1, 'FOODIES GO WILD! Snack prices are up'],
  [0, -1, 'EVERYONE IS FULL. Snack prices are down'],
  [1, 1, 'CRITTER CRAZE! Animal plush prices are up'],
  [1, -1, 'PLUSH SHELVES OVERFLOW. Critter prices are down'],
  [2, 1, 'METEOR SHOWER TONIGHT! Space prices are up'],
  [2, -1, 'CLOUDY ALL WEEK. Space prices are down'],
];
let ticker = 'Prices move every few seconds. Watch the chart and sell high!';
function mkTick() {
  const m = st.mk;
  m.n++;
  if (m.ev && --m.ev.n <= 0) {
    m.ev = null;
    ticker = 'The market has settled down.';
  } else if (!m.ev && rnd() < 0.11) {
    if (rnd() < 0.55) {
      const e = pick(NEWS.filter(e => open(e[0])));
      m.ev = { set: e[0], k: e[1] > 0 ? 0.75 : -0.6, n: 8 + ri(7) };
      ticker = e[2];
    } else {
      const own = PRIZES.filter(p => st.own[p.id] > 0),
        p = own.length && rnd() < 0.7 ? pick(own) : pick(PRIZES.filter(p => open(p.set))),
        up = rnd() < 0.6;
      m.ev = { id: p.id, k: up ? 1 : -0.7, n: 7 + ri(7) };
      ticker = up
        ? `COLLECTORS WANT ${p.name}! Price is climbing`
        : `TOO MANY ${p.name}S AROUND. Price is slipping`;
    }
    if (scene === SC.market) sfx('news');
  }
  for (let s = 0; s < 3; s++) m.tr[s] = m.tr[s] * 0.88 + gauss() * 0.018;
  PRIZES.forEach(p => {
    const i = p.id,
      hit = m.ev && (m.ev.id === i || m.ev.set === p.set);
    m.x[i] = clamp(
      hit
        ? m.x[i] + (m.ev.k - m.x[i]) * 0.16 + gauss() * 0.06
        : m.x[i] * 0.94 + m.tr[p.set] + gauss() * (0.055 + p.rar * 0.012),
      -1.1,
      1.3,
    );
    const h = m.h[i];
    h.push(price(i));
    if (h.length > HIST) h.shift();
  });
}
function sell(id, g, n) {
  let sum = 0;
  for (let k = 0; k < n; k++) {
    sum += price(id, g);
    st.mk.x[id] = Math.max(-1.1, st.mk.x[id] - 0.07);
  }
  return sum;
}
const quote = (id, g, n) => {
  const x = st.mk.x[id],
    s = sell(id, g, n);
  st.mk.x[id] = x;
  return s;
};

// --- input -------------------------------------------------------------------
const held = {},
  hit = {},
  rep = {};
const press = k => {
    if (!held[k]) {
      hit[k] = true;
      rep[k] = 0;
    }
    held[k] = true;
  },
  lift = k => {
    held[k] = false;
  };
const again = k => hit[k] || (held[k] && rep[k] > 18 && rep[k] % 5 === 0);

// --- scenes -------------------------------------------------------------------
const SC = {};
let scene = null,
  T = 0,
  trans = null,
  shown = 60,
  mkT = 0;
function go(name, ...args) {
  if (trans) return;
  trans = { name, args, t: 0 };
}
function enter(name, args = []) {
  vreset();
  scene = SC[name];
  T = 0;
  setP(V.bp, 7, UI);
  scene.enter(...args);
}
const grad = (a, b, y0, y1) => {
  const A_ = c15(a),
    B_ = c15(b),
    t = [];
  for (let y = y0; y < y1; y++) t[y] = mix15(A_, B_, ((((y - y0) / 4) | 0) * 4) / (y1 - y0));
  return t;
};
const zero = (cp, c, n = 8) => {
  for (let i = 0; i < n; i++) cp[i * 4] = c;
};
const money = (L, y, at = 7) => {
  const s = '$' + st_();
  txt(L, 19 - Math.max(6, s.length), y, pad(s, Math.max(6, s.length)), at);
};
const st_ = () => shown;

// Title: hblank colour bars on the logo, two counter-scrolling prize belts.
function scale3(b, w, h) {
  const g = (x, y) => x >= 0 && y >= 0 && x < w && y < h && b[y * w + x],
    o = [];
  for (let y = 0; y < h * 3; y++)
    for (let x = 0; x < w * 3; x++) {
      const X = (x / 3) | 0,
        Y = (y / 3) | 0,
        dx = (x % 3) - 1,
        dy = (y % 3) - 1,
        p = g(X, Y);
      let v = p;
      if (dx && dy) {
        const a = g(X + dx, Y),
          c = g(X, Y + dy);
        if (a && c && !g(X - dx, Y) && !g(X, Y - dy)) v = 1;
        if (p && !a && !c && g(X - dx, Y) && g(X, Y - dy)) v = 0;
      }
      o.push(v ? 1 : 0);
    }
  return o;
}
function logo(pic, s, x, y) {
  const w = s.length * 7 + 1,
    b = Array(w * 7).fill(0);
  [...s].forEach((c, n) =>
    FONT[c].forEach((bits, i) => {
      for (let j = 0; j < 7; j++)
        if ((bits >> j) & 1) {
          b[j * w + n * 7 + i] = 1;
          b[j * w + n * 7 + i + 1] = 1;
        }
    }),
  );
  const o = scale3(b, w, 7),
    W = w * 3,
    on = (i, j) => i >= 0 && j >= 0 && i < W && j < 21 && o[j * W + i];
  for (let j = -2; j < 26; j++)
    for (let i = -2; i < W + 3; i++) {
      let c = 0;
      for (let a = -2; a <= 2 && !c; a++)
        for (let d = -2; d <= 2; d++)
          if (Math.abs(a) + Math.abs(d) < 4 && (on(i + a, j + d) || on(i + a, j + d - 3))) {
            c = 1;
            break;
          }
      if (on(i, j)) c = !on(i, j - 1) || !on(i, j - 2) || !on(i - 1, j) ? 3 : 2;
      if (c) pic.set(x + i, y + j, c);
    }
}
SC.title = {
  enter() {
    song('hub');
    prizePals('#f8a860');
    const sky = grad('#281860', '#f07890', 0, 104),
      a = grad('#f8f060', '#f88020', 12, 40),
      b = grad('#a0f8f0', '#3088f0', 44, 72);
    setP(V.bp, 7, ['#281860', '#180838', '#f8c020', '#ffffff']);
    const p = new Pic(20, 13);
    for (let i = 0; i < 26; i++) p.set(ri(160), ri(90), 3);
    logo(p, 'PRIZE', 6, 13);
    logo(p, 'POCKET', 17, 46);
    p.to(V.B, 0, 0);
    const bag = [...PRIZES].sort(() => rnd() - 0.5);
    const row = new Pic(32, 2, 6);
    for (let i = 0; i < 10; i++) {
      const q = bag[i];
      row.stamp(q.px, 16, i * 24 + 8, 0).pal(i * 3 + 1, 0, 2, 2, q.pal);
    }
    row.to(V.B, 0, 14);
    const r2 = new Pic(32, 2, 6);
    for (let i = 0; i < 10; i++) {
      const q = bag[i + 10];
      r2.stamp(q.px, 16, i * 24 + 8, 0).pal(i * 3 + 1, 0, 2, 2, q.pal);
    }
    r2.to(V.B, 0, 16);
    fillT(
      V.B,
      0,
      13,
      32,
      1,
      tile(new Uint8Array(64).map((_, i) => (i < 8 ? 1 : i < 24 ? 2 : i < 32 ? 1 : 0))),
      7,
    );
    this.q = pick(PRIZES.filter(p => p.rar > 1));
    const s = () => (calm ? 0 : T / 3);
    V.hb = (y, cp, r) => {
      if (y < 104) {
        cp[28] = sky[y];
        if (a[y]) cp[30] = a[y];
        if (b[y]) cp[30] = b[y];
      } else {
        if (y === 104) {
          cp[30] = c15('#f8c020');
          cp[29] = c15('#602038');
        }
        zero(cp, y < 128 ? c15('#f8b878') : c15('#f09860'));
        r.scx = y < 112 ? 0 : y < 128 ? s() : (255 - s()) & 255;
      }
    };
    say('Prize Pocket. Press Start.');
  },
  update() {
    if (hit.start || hit.a) {
      sfx('coin');
      go(st.met ? 'hub' : 'how', true);
    }
  },
  draw() {
    const x = 128,
      y = 2 + Math.round(Math.sin(T / 40) * 3);
    if (y > 0) for (let i = 0; i < y; i += 16) spr(S.cable, x + 8, y - 16 - i, 7);
    spr(S.open, x, y, 7);
    spr(this.q.o, x + 4, y + 7, this.q.pal);
    if (calm || T % 64 < 44) ctr(V.B, 11, 'PRESS START', 7, 1);
    else fillT(V.B, 0, 11, 20, 1);
  },
};

// How to play, also the welcome for a new save.
const HOW = [
  [
    'WELCOME!',
    0,
    'Win prizes with',
    'the claw and fill',
    'your collection.',
    '',
    'Sell duplicates at',
    'the market to pay',
    'for more plays.',
  ],
  [
    'THE CLAW',
    1,
    'Steer over a prize',
    'and press A. Watch',
    'the shadow!',
    '',
    'Press A again just',
    'before it touches',
    'for a tight grip.',
  ],
  [
    'TOUGH ONES',
    2,
    'Rare prizes are',
    'heavy and may slip',
    'on the way back.',
    '',
    'A dropped prize',
    'lands closer to',
    'the chute.',
  ],
  [
    'MARKET',
    0,
    'Prices never sit',
    'still. Watch the',
    'news and charts.',
    '',
    'Selling a lot at',
    'once pushes the',
    'price down.',
  ],
];
SC.how = {
  enter(first) {
    this.first = first;
    this.p = 0;
    prizePals('#20183c');
    this.page();
  },
  page() {
    const h = HOW[this.p];
    fillT(V.B, 0, 0, 20, 18);
    box(V.B, 0, 0, 20, 18);
    ctr(V.B, 2, h[0], 7, 1);
    h.slice(2).forEach((l, i) => txt(V.B, 1, 5 + i, l));
    ctr(V.B, 15, this.p + 1 + '/4  A:NEXT' + (this.first ? '' : ' B:BACK'), 7, 2);
    say(h[0] + '. ' + h.slice(2).join(' '));
  },
  update() {
    if ((hit.b && !this.first) || (hit.start && this.first)) {
      sfx('back');
      return this.end();
    }
    if (hit.a || hit.right) {
      if (this.p < 3) {
        this.p++;
        sfx('move');
        this.page();
      } else {
        sfx('ok');
        this.end();
      }
    }
    if (hit.left && this.p) {
      this.p--;
      sfx('move');
      this.page();
    }
  },
  end() {
    if (this.first) {
      st.met = true;
      save();
    }
    go('hub');
  },
  draw() {
    const q = [
      [0, 13, 21],
      [10, 17, 24],
      [9, 19, 29],
      [4, 15, 26],
    ][this.p];
    const b = calm ? 0 : Math.abs(Math.sin(T / 16)) * 2;
    [0, 2].forEach((k, i) => spr(PRIZES[q[k]].o, i ? 134 : 10, 13 - b, PRIZES[q[k]].pal));
  },
};

// The arcade: a 256 pixel wide room to walk through.
const BOOTH = [['SNACK SHACK'], ['CRITTER COVE'], ['COSMIC CLAW'], ['PRIZE SHELF'], ['MARKET']];
let hubX = 26;
function cabinet(p, x, s, lock) {
  p.rect(x, 0, 40, 72, 1)
    .rect(x + 1, 1, 38, 14, 2)
    .rect(x + 3, 3, 34, 10, 3)
    .rect(x + 1, 16, 38, 34, 0);
  const t = ['SNACK', 'CRITR', 'SPACE'][s];
  p.text(lock ? 'LOCK' : t, x + (lock ? 9 : 6), 5, 1);
  if (lock) {
    p.rect(x + 12, 30, 16, 13, 2)
      .frame(x + 12, 30, 16, 13, 3)
      .frame(x + 15, 22, 10, 9, 3)
      .rect(x + 19, 34, 2, 5, 3);
  } else {
    p.rect(x + 2, 16, 36, 1, 2)
      .rect(x + 24, 17, 1, 8, 3)
      .rect(x + 20, 25, 9, 2, 3)
      .rect(x + 19, 27, 2, 4, 3)
      .rect(x + 28, 27, 2, 4, 3);
    [
      [4, 44, 4],
      [13, 45, 4],
      [21, 43, 5],
      [31, 45, 4],
      [8, 38, 4],
      [27, 39, 3],
    ].forEach(([a, b, r], i) => {
      p.disc(x + a + 1, b, r, 1).disc(x + a + 1, b, r - 1, i % 2 ? 2 : 3);
      p.set(x + a, b, 1);
      p.set(x + a + 3, b, 1);
    });
    for (let i = 0; i < 12; i++) (p.set(x + 4 + i, 34 - i, 3), p.set(x + 5 + i, 34 - i, 3));
    p.rect(x, 16, 1, 34, 1)
      .rect(x + 39, 16, 1, 34, 1)
      .rect(x + 1, 48, 38, 2, 1);
  }
  p.rect(x + 1, 50, 38, 7, 3)
    .rect(x + 1, 55, 38, 2, 2)
    .rect(x + 9, 48, 2, 5, 1)
    .rect(x + 8, 46, 4, 3, 2)
    .rect(x + 24, 51, 3, 3, 1)
    .rect(x + 30, 51, 3, 3, 1);
  p.rect(x + 1, 58, 38, 13, 2)
    .rect(x + 5, 60, 13, 10, 1)
    .rect(x + 6, 61, 11, 7, 0)
    .rect(x + 26, 60, 8, 9, 1)
    .rect(x + 29, 62, 2, 5, 3)
    .rect(x + 1, 58, 1, 13, 3);
}
SC.hub = {
  enter() {
    song('hub');
    const B = V.B;
    SETS.forEach((s, i) =>
      setP(
        V.bp,
        i,
        open(i)
          ? [['#582030', '#103848', '#180c40'][i], ...s.body]
          : ['#201c30', '#100c18', '#484458', '#8c88a0'],
      ),
    );
    setP(V.bp, 3, ['#50281c', '#28100c', '#c07838', '#ffe8a8']);
    setP(V.bp, 4, ['#0c3028', '#081810', '#30b868', '#f8f0b0']);
    setP(V.bp, 5, ['#382060', '#201040', '#583090', '#f8d868']);
    setP(V.bp, 6, ['#782850', '#481438', '#a83c60', '#f8b050']);
    setP(V.bp, 7, UI);
    const p = new Pic(32, 14, 5); // wall
    for (let x = 0; x < 256; x += 16)
      for (let y = 0; y < 88; y += 16) {
        p.rect(x + 7, y + 6, 2, 4, 2).rect(x + 6, y + 7, 4, 2, 2);
      }
    for (let x = 0; x < 256; x += 8) p.rect(x, 5, 8, 1, 1).disc(x + 3, 8, 1, 3);
    p.rect(0, 84, 256, 4, 1).rect(0, 84, 256, 1, 2).pal(0, 11, 32, 3, 6);
    for (let y = 88; y < 112; y++)
      for (let x = 0; x < 256; x++) {
        const k = ((x + y) & 15) === 0 || ((x - y) & 15) === 0;
        if (k) p.set(x, y, 2);
        if ((x & 15) === 4 && (y & 7) === 4) p.set(x, y, 3);
      }
    p.rect(0, 88, 256, 1, 1);
    const Q = new Pic(32, 9, 5),
      at = [8, 56, 104, 152, 200];
    for (let y = 0; y < 72; y++) for (let x = 0; x < 256; x++) Q.set(x, y, p.get(x, y + 24)); // booths sit in front of the wall
    for (let j = 0; j < 9; j++)
      for (let i = 0; i < 32; i++) Q.a[j * 32 + i] = p.a[(j + 3) * 32 + i];
    for (let i = 0; i < 3; i++) {
      cabinet(Q, at[i], i, !open(i));
      Q.pal(at[i] / 8, 0, 5, 9, i);
    }
    let x = at[3];
    Q.rect(x, 0, 40, 72, 1)
      .rect(x + 1, 1, 38, 13, 2)
      .rect(x + 3, 3, 34, 9, 1)
      .text('SHELF', x + 5, 4, 3)
      .pal(x / 8, 0, 5, 9, 3);
    for (let r = 0; r < 3; r++) {
      const y = 15 + r * 18;
      Q.rect(x + 2, y, 36, 15, 0)
        .rect(x + 1, y + 15, 38, 3, 2)
        .rect(x + 1, y + 15, 38, 1, 3);
      for (let i = 0; i < 3; i++) {
        const id = [0, 10, 20][r] + [0, 2, 6][i],
          own = st.own[id] + st.gold[id];
        if (own)
          Q.disc(x + 8 + i * 12, y + 10, 4, 1)
            .disc(x + 8 + i * 12, y + 10, 3, i % 2 ? 2 : 3)
            .rect(x + 6 + i * 12, y + 9, 1, 2, 1)
            .rect(x + 10 + i * 12, y + 9, 1, 2, 1);
        else Q.rect(x + 6 + i * 12, y + 11, 5, 4, 1);
      }
    }
    x = at[4];
    Q.pal(x / 8, 0, 5, 9, 4);
    Q.rect(x, 0, 40, 72, 1);
    for (let i = 0; i < 5; i++) {
      Q.rect(x + i * 8, 0, 8, 12, i % 2 ? 3 : 2);
      Q.disc(x + i * 8 + 3, 12, 3, i % 2 ? 3 : 2).rect(x + i * 8 + 4, 12, 3, 4, i % 2 ? 3 : 2);
    }
    Q.rect(x + 3, 18, 34, 26, 0).frame(x + 3, 18, 34, 26, 3);
    let v = 34;
    for (let i = 0; i < 30; i++) {
      v = clamp(v + [-2, 1, -1, 2, -1, -1, 1][(i * 3) % 7], 22, 40);
      Q.rect(x + 5 + i, v, 1, 2, 2);
    }
    Q.rect(x + 1, 48, 38, 5, 3).rect(x + 1, 53, 38, 18, 2);
    for (let i = 0; i < 5; i++) Q.rect(x + 4 + i * 8, 56, 1, 13, 1);
    Q.text('$', x + 17, 58, 3, 1);
    p.to(B, 0, 0);
    Q.to(B, 0, 3);
    V.wy = 112;
    box(V.W, 0, 0, 20, 4);
    this.sel = -1;
    this.walk = 0;
    this.f = false;
    this.opt = false;
    this.x = hubX;
  },
  label() {
    const s = this.sel,
      L = V.W;
    fillT(L, 1, 1, 18, 2);
    if (s < 0) return;
    txt(L, 1, 1, BOOTH[s][0], 7, 0);
    let sub = ['', '', '', `${uniq()}/30 FOUND`, spare() ? `${spare()} TO SELL` : 'NO SPARES YET'][
      s
    ];
    if (s < 3)
      sub = open(s)
        ? `$${SETS[s].cost} A PLAY  ${setN(s)}/10`
        : `FIND ${SETS[s].need - uniq()} MORE TO OPEN`;
    txt(L, 1, 2, sub, 7, 2);
    say(BOOTH[s][0] + ', ' + sub + '. ' + st.coins + ' coins.');
  },
  update() {
    if (this.opt) return this.options();
    const d = (held.right ? 1 : 0) - (held.left ? 1 : 0);
    this.walk = d ? this.walk + 1 : 0;
    if (d) {
      this.f = d < 0;
      this.x = clamp(this.x + d * 1.7, 4, 224);
    }
    hubX = this.x;
    V.scx = clamp(Math.round(this.x - 72), 0, 88);
    const s = clamp(((this.x + 2) / 48) | 0, 0, 4);
    if (s !== this.sel) {
      this.sel = s;
      this.label();
      sfx('move');
    }
    if (hit.a || hit.up) {
      if (s < 3) {
        if (open(s)) {
          sfx('ok');
          go('crane', s);
        } else sfx('no');
      } else {
        sfx('ok');
        go(s === 3 ? 'shelf' : 'market');
      }
    }
    if (hit.start || hit.select) {
      sfx('ok');
      this.opt = true;
      this.o = 0;
      V.wy = 40;
      this.menu();
    }
  },
  menu() {
    const L = V.W;
    fillT(L, 0, 0, 20, 13);
    box(L, 0, 0, 20, 13);
    ctr(L, 1, 'OPTIONS', 7, 1);
    [
      'HOW TO PLAY',
      'MUSIC   ' + (st.music ? 'ON' : 'OFF'),
      'SOUND   ' + (st.sfx ? 'ON' : 'OFF'),
      this.sure ? 'ERASE ALL? A:YES' : 'ERASE SAVE',
      'BACK',
    ].forEach((t, i) => {
      txt(L, 1, 3 + i * 1, (this.o === i ? '>' : ' ') + t.slice(0, 17), 7, this.o === i ? 0 : 2);
    });
    txt(L, 1, 9, `PLAYS ${st.plays}  WINS ${st.wins}`.slice(0, 18), 7, 2);
    txt(L, 1, 10, `EARNED $${st.earned}`, 7, 2);
  },
  options() {
    const m = again('down') - again('up');
    if (m) {
      this.o = (this.o + m + 5) % 5;
      this.sure = false;
      sfx('move');
      this.menu();
    }
    if (hit.b || hit.start || (hit.a && this.o === 4)) {
      sfx('back');
      this.opt = this.sure = false;
      fillT(V.W, 0, 0, 20, 13);
      box(V.W, 0, 0, 20, 4);
      V.wy = 112;
      this.label();
      return;
    }
    if (hit.a) {
      if (this.o === 0) {
        sfx('ok');
        this.opt = false;
        return go('how', false);
      }
      if (this.o === 1) {
        A.music = st.music = !st.music;
        save();
      }
      if (this.o === 2) {
        A.sfx = st.sfx = !st.sfx;
        save();
      }
      if (this.o === 3) {
        if (this.sure) {
          const m = st.music,
            f = st.sfx;
          st = fresh(st.epoch + 1);
          st.music = m;
          st.sfx = f;
          shown = st.coins;
          for (let i = 0; i < 24; i++) mkTick();
          save();
          this.sure = false;
          sfx('slip');
          hubX = 26;
          return go('title');
        }
        this.sure = true;
      }
      sfx('ok');
      this.menu();
    }
  },
  draw() {
    if (this.opt) return;
    money(V.W, 1);
    const s = this.walk ? ((this.walk / 7) & 1 ? S.walkA : S.walkB) : S.kid;
    spr(s, this.x - V.scx, 93, 0, this.f && this.walk > 0);
    const bx = this.sel * 48 + 25 - V.scx;
    spr(S.down, bx, 17 + (calm ? 0 : Math.abs(Math.sin(T / 14)) * 3), 1);
  },
};

// --- the crane ------------------------------------------------------------------
const TOP = 34,
  HX = 20,
  HG = 104,
  FL = 7; // claw rest height, chute x and depth, first floor row
const CR = (SC.crane = {
  enter(m) {
    this.m = m;
    this.ft = fixed(140);
    const s = SETS[m];
    song('crane');
    this.restock();
    prizePals(s.floor[1]);
    setP(V.bp, 7, [s.floor[1], ...s.body]);
    const wall = grad(...s.wall, 16, 56),
      fl = grad(...s.floor, 56, 112),
      ui = UI.map(c15),
      mq = [s.body[1], s.body[0], '#f8d848', '#fff8e0'].map(c15),
      body = s.body.map(c15);
    V.hb = (y, cp) => {
      if (y === 0) {
        cp.set(mq, 28);
        if (!calm && (T >> 4) & 1) {
          cp[30] = mq[3];
          cp[31] = mq[2];
        }
        cp.set(mq, 24);
      }
      if (y === 16) {
        cp.set(body, 29);
        cp.set(V.bp.subarray(24, 28), 24);
      }
      if (y >= 16 && y < 56) cp[28] = wall[y];
      if (y >= 56 && y < 112) zero(cp, fl[y]);
      if (y === 112) cp.set(ui, 28);
    };
    const t = new Pic(20, 2, 7);
    t.rect(0, 0, 160, 1, 1).rect(0, 15, 160, 1, 1);
    for (let x = 2; x < 160; x += 8) {
      t.rect(x, 2, 3, 2, x & 8 ? 2 : 3).rect(x, 12, 3, 2, x & 8 ? 3 : 2);
    }
    t.to(V.B, 0, 0);
    const n = s.name,
      nx = (160 - n.length * 6) >> 1;
    const nm = new Pic(20, 2, 7);
    nm.p.set(t.p);
    nm.rect(nx - 4, 1, n.length * 6 + 7, 14, 1).text(n, nx, 4, 3);
    nm.pal((nx - 4) >> 3, 0, Math.ceil((n.length * 6 + 14) / 8), 2, 6);
    nm.to(V.B, 0, 0);
    const w = new Pic(20, 5);
    for (let i = 0; i < 160; i++)
      for (let j = 0; j < 40; j++) {
        if (m === 0 && j < 9) {
          const k = (i >> 4) & 1,
            e = Math.hypot((i & 15) - 7.5, (j - 1) * 1.1) < 8;
          if (e) w.set(i, j, k ? 2 : 3);
        }
        if (m === 1) {
          const a = Math.round(26 + Math.sin((i / 160) * Math.PI * 10) * 3);
          if (j > a) w.set(i, j, 2);
          if (j === a || j === a + 5) w.set(i, j, 3);
        }
      }
    if (m === 2) {
      for (let i = 0; i < 34; i++) w.set(8 + ((i * 37) % 144), (i * 23) % 36, i % 3 ? 2 : 3);
      w.disc(122, 16, 9, 2).disc(119, 14, 6, 3).disc(125, 19, 2, 1);
    }
    if (m === 0) [44, 80, 116].forEach(x => w.disc(x, 24, 5, 3).disc(x, 24, 2, 2));
    if (m === 1)
      [
        [36, 12],
        [70, 7],
        [112, 14],
      ].forEach(([x, y]) =>
        w
          .disc(x, y, 4, 3)
          .disc(x + 6, y + 1, 3, 3)
          .disc(x - 6, y + 1, 3, 3),
      );
    w.rect(0, 38, 160, 1, 2)
      .rect(0, 39, 160, 1, 1)
      .rect(0, 0, 8, 40, 2)
      .rect(152, 0, 8, 40, 2)
      .rect(1, 0, 2, 40, 3)
      .rect(7, 0, 1, 40, 1)
      .rect(152, 0, 1, 40, 1)
      .rect(154, 0, 2, 40, 3);
    w.to(V.B, 0, 2);
    V.wy = 112;
    box(V.W, 0, 0, 20, 4);
    for (let i = 0; i < 20; i++) V.W.at[i] |= 128;
    this.floor();
    this.x = HX;
    this.g = HG;
    this.h = TOP;
    this.vx = this.vg = this.sw = this.sv = 0;
    this.hold = this.fall = null;
    this.idle();
  },
  restock() {
    const pit = st.pits[this.m];
    if (pit.length >= 10) return false;
    for (let t = 0; pit.length < 16 && t < 900; t++) {
      const r = rnd(),
        rar = r < 0.035 ? 3 : r < 0.15 ? 2 : r < 0.43 ? 1 : 0;
      if (rar === 3 && pit.some(p => PRIZES[p.id].rar === 3)) continue;
      const pool = PRIZES.filter(p => p.set === this.m && p.rar === rar),
        nu = pool.filter(p => !(st.own[p.id] + st.gold[p.id])),
        id = (nu.length && rnd() < 0.4 ? pick(nu) : pick(pool)).id;
      const tx = rar > 1 ? 9 + ri(9) : 1 + ri(17),
        ty = rar > 1 ? FL + ri(4) : FL + ri(6);
      if (
        this.bad(tx, ty) ||
        pit.some(p => Math.abs(p.tx - tx) < 2 && Math.abs(p.ty - ty) < (t < 400 ? 2 : 1))
      )
        continue;
      pit.push({ id, g: rnd() < 0.03 ? 1 : 0, tx, ty });
    }
    return true;
  },
  bad: (tx, ty) => tx < 5 && ty > 9,
  floor() {
    // resting prizes live in background tiles, nearest in front
    const F = new Pic(20, 7),
      pr = new Uint8Array(140);
    for (let y = 0; y < 56; y += 8)
      for (let x = 8 + (y & 8 ? 8 : 0); x < 152; x += 16) F.rect(x + 3, y + 3, 2, 1, 3);
    F.rect(0, 0, 8, 56, 2)
      .rect(152, 0, 8, 56, 2)
      .rect(1, 0, 2, 56, 3)
      .rect(7, 0, 1, 56, 1)
      .rect(152, 0, 1, 56, 1)
      .rect(154, 0, 2, 56, 3);
    F.rect(8, 30, 26, 26, 1)
      .rect(8, 30, 26, 2, 3)
      .rect(32, 30, 2, 26, 3)
      .rect(33, 30, 1, 26, 1)
      .rect(8, 46, 26, 10, 2)
      .rect(8, 46, 26, 2, 3)
      .rect(8, 55, 26, 1, 1);
    for (let i = 0; i < 3; i++)
      F.rect(18 - i * 2 + 0, 50 + i, 1, 1, 3).rect(18 + i * 2, 50 + i, 1, 1, 3);
    for (let i = 1; i < 5; i++) pr[6 * 20 + i] = 128;
    for (const q of [...st.pits[this.m]].sort((a, b) => a.ty - b.ty)) {
      const P = PRIZES[q.id],
        pal = q.g ? 6 : P.pal;
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const X = q.tx + i,
            Y = q.ty - FL + j,
            k = Y * 20 + X;
          if (Y > 6) continue;
          let any = 0;
          for (let n = 0; n < 64; n++) any |= P.px[(j * 8 + (n >> 3)) * 16 + i * 8 + (n & 7)];
          if (!any) continue;
          const keep = F.a[k] === pal;
          for (let n = 0; n < 64; n++) {
            const c = P.px[(j * 8 + (n >> 3)) * 16 + i * 8 + (n & 7)];
            if (c || !keep) F.set(X * 8 + (n & 7), Y * 8 + (n >> 3), c);
          }
          F.a[k] = pal;
        }
    }
    for (let i = 0; i < 140; i++) {
      const x = i % 20,
        y = (i / 20) | 0;
      V.bgT[this.ft + i].set(F.cut(x, y));
      put(V.B, x, FL + y, this.ft + i, F.a[i] | pr[i]);
    }
  },
  msg(a, b = '') {
    const L = V.W;
    fillT(L, 1, 1, 18, 2);
    txt(L, 1, 1, a);
    txt(L, 1, 2, b, 7, 2);
    this.a = a;
    if (a) say(a + ' ' + b);
  },
  idle(note) {
    this.s = 'idle';
    this.t = 0;
    const c = SETS[this.m].cost;
    if (st.coins >= c) return this.msg(note || `$${c} A PLAY`, 'A:PLAY  B:LEAVE');
    if (st.coins < 10 && !spare()) {
      st.coins += 30;
      save();
      sfx('coin');
      return this.msg(note || 'ON THE HOUSE', 'HERE IS $30. A:OK');
    }
    this.msg(note || 'NEED COINS', spare() ? 'SELL YOUR SPARES' : 'TRY A CHEAPER ONE');
  },
  target() {
    let best = null;
    for (const p of st.pits[this.m]) {
      const d = Math.hypot(this.cx() - (p.tx * 8 + 8), (this.g - (p.ty * 8 + 14)) * 1.15);
      if (d < 12 && (!best || d < best.d)) best = { p, d };
    }
    return best;
  },
  cx() {
    return this.x + this.sw;
  },
  swing(push) {
    this.sv += -0.022 * this.sw - 0.035 * this.sv - push;
    this.sw += this.sv;
  },
  update() {
    this.t++;
    const s = this.s,
      c = SETS[this.m].cost;
    if (this.fall) this.drop();
    if (s === 'idle') {
      this.swing(0);
      if (hit.b) {
        sfx('back');
        return go('hub');
      }
      if (hit.a && this.t > 8) {
        if (st.coins < c) {
          if (st.coins < 10 && !spare()) return this.idle();
          return sfx('no');
        }
        st.coins -= c;
        st.plays++;
        const r = this.restock();
        if (r) this.floor();
        save();
        sfx('coin');
        this.s = 'move';
        this.t = 0;
        this.time = 20 * 60;
        this.name = null;
        this.msg(r ? 'RESTOCKED!' : 'GO!', 'A:DROP CLAW');
        this.moved = false;
      }
    } else if (s === 'move') {
      const dx = (held.right ? 1 : 0) - (held.left ? 1 : 0),
        dg = (held.down ? 1 : 0) - (held.up ? 1 : 0),
        ox = this.vx;
      this.vx = clamp((this.vx + dx * 0.09) * (dx ? 1 : 0.8), -0.95, 0.95);
      this.vg = clamp((this.vg + dg * 0.08) * (dg ? 1 : 0.8), -0.75, 0.75);
      const nx = clamp(this.x + this.vx, HX - 2, 144),
        ng = clamp(this.g + this.vg, 68, 110);
      if (nx === this.x) this.vx = 0;
      this.x = nx;
      this.g = ng;
      this.swing((this.vx - ox) * 0.85);
      if (dx || dg) {
        this.moved = true;
        if (this.t % 9 === 0) sfx('creak');
      }
      this.time--;
      if (this.moved) {
        const q = this.target(),
          k = q ? q.p.id + (q.p.g ? 'g' : '') : '';
        if (k !== this.name) {
          this.name = k;
          if (q) {
            const P = PRIZES[q.p.id];
            this.msg(
              (q.p.g ? '*' : '') + P.name,
              (q.p.g ? 'GOLD! ' : '') +
                (st.own[P.id] + st.gold[P.id] ? 'HAVE ' + (st.own[P.id] + st.gold[P.id]) : 'NEW') +
                '  ' +
                ['LIGHT', 'MEDIUM', 'HEAVY', 'VERY HEAVY'][P.rar],
            );
          } else this.msg('', 'A:DROP CLAW');
        }
      }
      txt(V.W, 17, 1, pad(Math.ceil(this.time / 60), 2), 7, this.time < 360 ? 1 : 0);
      if (this.time < 360 && this.time % 60 === 0) sfx('time');
      if ((hit.a && this.t > 8) || this.time <= 0) {
        this.s = 'drop';
        this.t = 0;
        this.vx = this.vg = 0;
        sfx('drop');
        this.msg('', 'A:GRAB NOW');
      }
    } else if (s === 'drop') {
      this.swing(0);
      this.sw *= 0.985;
      this.h -= 0.62;
      const q = this.target(),
        stop = q ? 6 : 0;
      const early = hit.a && this.t > 5;
      if (this.h <= stop || early) {
        this.h = Math.max(this.h, stop);
        this.over = early ? this.h - 6 : 0;
        this.q = q;
        this.s = 'close';
        this.t = 0;
        this.perfect = early && q && this.over <= 8;
        sfx(this.perfect ? 'perfect' : 'grab');
      }
    } else if (s === 'close') {
      if (this.t === 1) {
        const q = this.q;
        this.hold = null;
        this.slipAt = 9;
        if (q && this.over < 17) {
          const acc = 1 - q.d / 12,
            P = PRIZES[q.p.id];
          let g =
            0.34 +
            0.46 * acc +
            (this.perfect ? 0.2 : this.over > 8 ? -0.14 : 0) -
            [0, 0.06, 0.13, 0.2][P.rar] +
            (setN(this.m) === 10 ? 0.06 : 0) +
            (rnd() - 0.5) * 0.34;
          this.grip = clamp(g, 0.05, 1);
          if (g < 0.68) this.slipAt = clamp((Math.max(g, 0) / 0.68) ** 1.4, 0.08, 0.97);
          this.hold = q.p;
          const pit = st.pits[this.m];
          pit.splice(pit.indexOf(q.p), 1);
          this.floor();
          this.msg(this.perfect ? 'PERFECT GRIP!' : g > 0.75 ? 'GOT IT!' : 'HOLD ON...', '');
          this.meter();
        } else this.msg(q ? 'TOO EARLY!' : 'MISSED!', '');
        this.won = false;
      }
      if (this.t > 22) {
        this.s = 'lift';
        this.t = 0;
        this.d0 = Math.hypot(this.x - HX, this.g - HG) || 1;
      }
    } else if (s === 'lift') {
      this.h += 0.6;
      this.swing(0);
      this.slip(((this.h - 6) / (TOP - 6)) * 0.3);
      if (this.h >= TOP) {
        this.h = TOP;
        this.s = 'carry';
      }
    } else if (s === 'carry') {
      const ax = HX - this.x,
        ag = HG - this.g,
        d = Math.hypot(ax, ag),
        v = 0.95;
      if (d > v) {
        this.x += (ax / d) * v;
        this.g += (ag / d) * v;
        if (this.t % 12 === 0) sfx('creak');
      }
      this.swing(this.t < 3 ? 0.5 : 0);
      this.slip(0.3 + 0.7 * (1 - d / this.d0));
      if (d <= v) {
        this.x = HX;
        this.g = HG;
        if (Math.abs(this.sw) < 1.5 || this.t > 400) {
          this.s = 'open';
          this.t = 0;
          if (this.hold) {
            sfx('grab');
            this.let_(true);
          }
        }
      }
    } else if (s === 'open') {
      this.swing(0);
      if (this.t > 24 && !this.fall) {
        if (this.won) {
          const q = this.won;
          this.s = 'end';
          return go('get', q.id, q.g, this.m, this.lucky);
        }
        sfx('lose');
        this.idle(this.dropped ? 'SO CLOSE!' : 'NO LUCK');
        this.dropped = false;
      }
    }
  },
  meter() {
    const n = Math.round(this.grip * 10);
    txt(V.W, 1, 2, 'GRIP ' + '#'.repeat(n) + '-'.repeat(10 - n), 7, 2);
  },
  slip(p) {
    if (this.hold && p > this.slipAt) {
      sfx('slip');
      this.dropped = true;
      this.let_(false);
      this.msg('IT SLIPPED!', '');
    } else if (this.hold && this.slipAt < 1 && !calm)
      this.jit = this.slipAt - p < 0.15 ? (this.t >> 1) & 1 : 0;
  },
  let_(chute) {
    const x = this.cx();
    this.fall = {
      q: this.hold,
      x,
      g: this.g,
      h: this.h - 6,
      v: 0,
      n: 0,
      in: chute || (Math.abs(x - HX) < 15 && this.g > 92),
      lucky: !chute,
    };
    this.hold = null;
    this.jit = 0;
  },
  drop() {
    const f = this.fall;
    f.v += 0.16;
    f.h -= f.v;
    if (f.in) {
      f.x += (HX - f.x) * 0.2;
      f.g += (HG - f.g) * 0.2;
      if (f.h < -14) {
        this.won = f.q;
        this.lucky = f.lucky;
        this.dropped = false;
        this.fall = null;
        sfx('thud');
        this.msg(f.lucky ? 'LUCKY DROP!' : 'IN THE CHUTE!', '');
      }
      return;
    }
    if (f.h <= 0) {
      f.h = 0;
      if (f.n++ < 2) {
        f.v = -f.v * 0.4;
        sfx('thud');
        return;
      }
      let tx = clamp(Math.round(f.x / 8 - 1) + ri(3) - 1, 1, 17),
        ty = clamp(Math.round((f.g - 14) / 8), FL, 12);
      if (this.bad(tx, ty)) tx = 5;
      const pit = st.pits[this.m];
      for (let k = 0; k < 9 && pit.some(p => p.tx === tx && p.ty === ty); k++)
        tx = tx < 17 ? tx + 1 : 9;
      f.q.tx = tx;
      f.q.ty = ty;
      pit.push(f.q);
      this.fall = null;
      this.floor();
      save();
    }
  },
  draw() {
    const x = this.cx(),
      top = this.g - 14 - this.h,
      L = V.W;
    if (this.s === 'idle' || this.s === 'end') money(L, 1);
    if (this.s === 'move') {
    }
    const shut = (this.s === 'close' && this.t > 6) || this.s === 'lift' || this.s === 'carry';
    const cl = shut ? (this.hold ? S.shut : S.empty) : S.open;
    spr(cl, x - 12, top, 7);
    spr(S.cart, this.x - 12, 16, 7);
    for (let y = top - 16; y > 8; y -= 16)
      spr(
        S.cable,
        x - 4 - (x - this.x) * clamp((top - y - 8) / (top - 16), 0, 1),
        Math.max(y, 20),
        7,
      );
    if (this.hold) {
      const P = PRIZES[this.hold.id];
      spr(P.o, x - 8 + (this.jit || 0), top + 6, this.hold.g ? 6 : P.pal);
    }
    if (this.fall) {
      const f = this.fall,
        P = PRIZES[f.q.id];
      spr(P.o, f.x - 8, f.g - 14 - f.h, f.q.g ? 6 : P.pal);
    }
    if (this.s !== 'idle' && this.s !== 'end') spr(S.shade, x - 12, this.g - 11, 7);
  },
});

// --- prize reveal -----------------------------------------------------------------
SC.get = {
  enter(id, g, m, lucky) {
    const P = PRIZES[id],
      pal = g ? 6 : P.pal,
      nu = !(st.own[id] + st.gold[id]),
      full = setN(P.set) === 10,
      n0 = uniq();
    this.id = id;
    this.m = m;
    this.pal = pal;
    loadBig(id);
    (g ? st.gold : st.own)[id]++;
    st.wins++;
    let bonus = nu ? SETS[P.set].cost : 0;
    const setDone = !full && setN(P.set) === 10;
    if (setDone) bonus += SETS[P.set].cost * 10;
    st.coins += bonus;
    const opened = [1, 2].find(i => n0 < SETS[i].need && uniq() >= SETS[i].need);
    save();
    this.end = uniq() === 30 && !st.done;
    song(null);
    sfx(P.rar > 1 || g || setDone ? 'epic' : 'win');
    const R = new Pic(20, 11, 0);
    for (let y = 0; y < 88; y++)
      for (let x = 0; x < 160; x++) {
        const a = (Math.atan2(y - 48, x - 79.5) / Math.PI) * 9 + 18,
          r = Math.hypot(y - 48, x - 79.5);
        R.set(x, y, r < 24 ? 3 : ((a * 3) | 0) % 3);
      }
    R.to(V.B, 0, 0);
    const c = PP[pal],
      r = [mix15(c15(c[1]), 0, 0.35), c15(c[1]), mix15(c15(c[1]), 32767, 0.35)];
    this.r = r;
    setP(V.bp, 0, [r[0], r[1], r[2], '#fffcf0']);
    box(V.B, 0, 10, 20, 8);
    ctr(V.B, 11, (g ? 'GOLD ' : '') + P.name, 7, 1);
    ctr(V.B, 12, RAR[P.rar]);
    ctr(V.B, 13, P.d[0], 7, 2);
    ctr(V.B, 14, P.d[1], 7, 2);
    const cnt = (g ? st.gold : st.own)[id],
      l1 = setDone
        ? 'SET COMPLETE! +$' + bonus
        : nu
          ? 'NEW PRIZE! +$' + bonus
          : 'YOU HAVE ' + (st.own[id] + st.gold[id]),
      l2 = opened
        ? SETS[opened].name + ' OPEN!'
        : nu
          ? lucky
            ? 'LUCKY DROP!'
            : 'ON YOUR SHELF'
          : cnt > 1
            ? 'SELLS FOR $' + price(id, g)
            : 'KEEP IT!';
    ctr(V.B, 15, l1.slice(0, 18));
    ctr(V.B, 16, l2.slice(0, 18), 7, 2);
    say(`You won ${g ? 'gold ' : ''}${P.name}. ${l1} ${l2}`);
  },
  update() {
    if (T > 40 && (hit.a || hit.b || hit.start)) {
      sfx('ok');
      go(this.end ? 'end' : 'crane', this.m);
    }
  },
  draw() {
    const k = calm ? 0 : T >> 3;
    for (let i = 0; i < 3; i++) V.bp[i] = this.r[(i + k) % 3];
    const y = 32 + (T < 30 ? -Math.round(Math.abs(Math.cos(T / 9.5)) * (30 - T)) : 0);
    bigSpr(64, y, this.pal);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047 + T / 50,
        r = 34 + Math.sin(T / 20 + i * 2) * 5;
      spr(S.spark, 76 + Math.cos(a) * r, 44 + Math.sin(a) * r * 0.8, 6);
    }
  },
};

// --- collection ----------------------------------------------------------------------
SC.shelf = {
  enter() {
    song('hub');
    this.set = this.set || 0;
    this.i = this.i || 0;
    prizePals('#c88850');
    setP(V.bp, 7, ['#c88850', '#482010', '#904820', '#ffe8b8']);
    const ui = UI.map(c15),
      hd = ['#902838', '#400c1c', '#f8b050', '#fff4d8'].map(c15),
      sh = c15('#c88850'),
      wood = ['#c88850', '#482010', '#904820', '#ffe8b8'].map(c15);
    V.hb = (y, cp, r) => {
      if (y === 0) cp.set(hd, 28);
      r.scy = y < 8 ? 255 : 0;
      if (y === 16) cp.set(wood, 28);
      if (y > 15 && y < 80) zero(cp, (y - 16) % 32 < 5 ? c15('#985830') : sh);
      if (y === 80) {
        cp.set(ui, 28);
        zero(cp, ui[0]);
      }
    };
    this.page();
  },
  page() {
    const B = V.B;
    fillT(B, 0, 0, 20, 2);
    const n = setN(this.set);
    txt(B, 1, 0, '<');
    txt(B, 18, 0, '>');
    ctr(B, 0, SETS[this.set].name, 7, 1);
    ctr(B, 1, open(this.set) || n ? `${n}/10 ${n === 10 ? 'COMPLETE!' : 'FOUND'}` : 'NOT OPEN YET');
    const P = new Pic(20, 8);
    for (let r = 0; r < 2; r++)
      P.rect(0, r * 32 + 24, 160, 8, 2)
        .rect(0, r * 32 + 24, 160, 1, 3)
        .rect(0, r * 32 + 30, 160, 2, 1);
    P.rect(0, 0, 2, 64, 2).rect(158, 0, 2, 64, 2);
    for (let i = 0; i < 10; i++) {
      const q = PRIZES[this.set * 10 + i],
        own = st.own[q.id] + st.gold[q.id],
        x = (i % 5) * 32 + 8,
        y = ((i / 5) | 0) * 32 + 8;
      P.stamp(q.px, 16, x, y, own ? c => c : () => 2);
      if (own) P.pal(x / 8, y / 8, 2, 2, st.gold[q.id] ? 6 : q.pal);
    }
    if (V.nT > 330) {
      V.nT = 1;
      V.cache.clear();
      V.cache.set('0'.repeat(64), 0);
      return this.page();
    }
    P.to(B, 0, 2);
    this.info();
  },
  info() {
    const q = PRIZES[this.set * 10 + this.i],
      B = V.B,
      o = st.own[q.id],
      g = st.gold[q.id],
      has = o + g;
    fillT(B, 0, 10, 20, 8);
    box(B, 0, 10, 20, 8);
    const P = new Pic(4, 4, has ? (g ? 6 : q.pal) : 7);
    P.stamp(scale2(q.px, 16), 32, 0, 0, has ? c => c : () => 1);
    P.to(B, 1, 11);
    txt(B, 6, 11, has ? q.name : '???', 7, 1);
    txt(B, 6, 12, RAR[q.rar] + ' ' + ['COMMON', 'UNCOMMON', 'RARE', 'EPIC'][q.rar]);
    if (has) {
      txt(B, 6, 13, `OWN ${o}` + (g ? ` GOLD ${g}` : ''), 7, 2);
      txt(B, 6, 14, 'WORTH $' + price(q.id), 7, 2);
      txt(B, 1, 15, q.d[0]);
      txt(B, 1, 16, q.d[1]);
    } else txt(B, 1, 15, 'Still in the crane');
    say(has ? `${q.name}, own ${has}` : 'Not found yet');
  },
  update() {
    if (hit.b || hit.start) {
      sfx('back');
      return go('hub');
    }
    const dx = again('right') - again('left'),
      dy = hit.down || hit.up;
    if (dx) {
      let c = (this.i % 5) + dx;
      if (c < 0 || c > 4) {
        this.set = (this.set + dx + 3) % 3;
        this.i = ((this.i / 5) | 0) * 5 + (dx > 0 ? 0 : 4);
        sfx('ok');
        this.page();
      } else {
        this.i += dx;
        sfx('move');
        this.info();
      }
    }
    if (dy) {
      this.i = (this.i + 5) % 10;
      sfx('move');
      this.info();
    }
  },
  draw() {
    const x = (this.i % 5) * 32 + 5,
      y = 16 + ((this.i / 5) | 0) * 32 + 4,
      b = calm ? 0 : (T >> 4) & 1;
    cursor(x - b, y - b, 22 + b * 2, 22 + b * 2);
  },
};
function cursor(x, y, w, h) {
  spr(S.corner, x, y, 6);
  spr(S.corner, x + w - 8, y, 6, true);
  spr(S.under, x, y + h - 16, 6);
  spr(S.under, x + w - 8, y + h - 16, 6, true);
}

// --- market -----------------------------------------------------------------------------
const MK = (SC.market = {
  enter() {
    song('market');
    prizePals('#0c2c30');
    setP(V.bp, 7, ['#0c2c30', '#041418', '#38a078', '#f0f8d0']);
    if (st.mk.h[0].length < 4) for (let i = 0; i < 24; i++) mkTick();
    this.sel = this.sel || 0;
    this.off = 0;
    this.qty = 0;
    this.sort();
    const bar = ['#e8f0a0', '#a8c070', '#507830', '#0c2c10'].map(c15),
      hd = ['#187868', '#063830', '#80d8a0', '#f8fce0'].map(c15),
      ui = [0, 1, 2, 3].map(i => V.bp[28 + i]);
    V.hb = (y, cp, r) => {
      if (y === 0) cp.set(hd, 28);
      if (y < 8) r.scy = 255;
      if (y === 8) cp.set(ui, 28);
      if (y === 136) cp.set(bar, 28);
      if (y >= 136) r.scx = this.sx & 7;
    };
    txt(V.B, 1, 0, 'MARKET', 7, 1);
    box(V.B, 0, 1, 14, 7);
    box(V.B, 14, 1, 6, 7);
    this.ch = fixed(60);
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 12; i++) put(V.B, 1 + i, 2 + j, this.ch + j * 12 + i);
    this.sx = 0;
    this.str = '';
    this.tick();
    this.list();
    this.show();
    this.news(true);
  },
  sort() {
    this.L = [];
    for (const p of PRIZES) {
      if (st.gold[p.id]) this.L.push({ id: p.id, g: 1 });
      if (st.own[p.id]) this.L.push({ id: p.id, g: 0 });
    }
    const sp = e => this.n(e) > 1;
    this.L.sort((a, b) => sp(b) - sp(a) || a.id - b.id);
    this.sel = clamp(this.sel, 0, Math.max(0, this.L.length - 1));
  },
  n: e => (e.g ? st.gold : st.own)[e.id],
  dir(id) {
    const h = st.mk.h[id],
      a = h[Math.max(0, h.length - 5)],
      b = price(id);
    return b > a * 1.03 ? '^' : b < a * 0.97 ? '_' : '=';
  },
  list() {
    const B = V.B;
    this.off = clamp(this.off, this.sel - 6, this.sel);
    fillT(B, 0, 8, 20, 8);
    if (!this.L.length) {
      ctr(B, 10, 'NOTHING HERE YET');
      ctr(B, 12, 'Win a prize first!', 7, 2);
      return;
    }
    for (let r = 0; r < 7; r++) {
      const e = this.L[r + this.off];
      if (!e) break;
      const n = this.n(e),
        on = r + this.off === this.sel,
        s = n > 1 ? 0 : 2;
      txt(
        B,
        0,
        8 + r,
        (on ? '>' : ' ') +
          (e.g ? '*' + PRIZES[e.id].name.slice(0, 10) : PRIZES[e.id].name).padEnd(11),
        7,
        on ? 0 : s,
      );
      if (n > 1) txt(B, 12, 8 + r, 'x' + Math.min(99, n - 1), 7, s);
      txt(B, 15, 8 + r, pad(price(e.id, e.g), 4), 7, s);
      put(B, 19, 8 + r, glyph(this.dir(e.id), this.dir(e.id) === '^' ? 0 : 2));
    }
  },
  show() {
    const B = V.B,
      e = this.L[this.sel];
    fillT(B, 15, 2, 4, 5);
    for (let i = 0; i < 60; i++) V.bgT[this.ch + i].fill(0);
    const dot = (x, y, c) => {
      if (x >= 0 && y >= 0 && x < 96 && y < 40)
        V.bgT[this.ch + (y >> 3) * 12 + (x >> 3)][(y & 7) * 8 + (x & 7)] = c;
    };
    if (!e) return;
    const P = PRIZES[e.id],
      pic = new Pic(2, 2, e.g ? 6 : P.pal);
    pic.stamp(P.px, 16, 0, 0).to(B, 16, 2);
    const pr = price(e.id, e.g),
      h = st.mk.h[e.id],
      b = baseOf(e.id);
    txt(B, 15, 4, ('$' + pr).padEnd(4));
    const pc = Math.round((Math.exp(st.mk.x[e.id]) - 1) * 100);
    txt(B, 15, 5, (pc > 0 ? '+' : '') + pc + '%', 7, pc > 0 ? 0 : 2);
    txt(B, 15, 6, pc > 25 ? 'SELL' : pc < -15 ? 'WAIT' : 'FAIR', 7, 2);
    const lo = Math.min(b * 0.75, ...h),
      hi = Math.max(b * 1.3, ...h),
      Y = v => Math.round(37 - ((v - lo) / (hi - lo)) * 34),
      mid = Y(b);
    let py = null;
    for (let i = 0; i < h.length; i++) {
      const x = 95 - (h.length - 1 - i) * 2,
        y = Y(h[i]);
      for (let k = y + 1; k < 40; k++) if (((k + x) & 1) === 0) dot(x, k, 2);
      dot(x - 1, y, 3);
      if (py !== null) for (let k = Math.min(y, py); k <= Math.max(y, py); k++) dot(x - 1, k, 3);
      dot(x, y, 3);
      dot(x, y + 1, 1);
      py = y;
    }
    for (let x = 0; x < 96; x += 4) dot(x, mid, 3);
  },
  tick() {
    fillT(V.B, 0, 15, 20, 1);
    const e = this.L[this.sel];
    if (this.qty) {
      const t = quote(e.id, e.g, this.qty);
      txt(V.B, 0, 15, ` SELL <${this.qty}> FOR $${t}`.slice(0, 20), 7, 1);
    } else txt(V.B, 0, 16, '');
    this.hint();
  },
  hint() {
    const e = this.L[this.sel],
      can = e && this.n(e) > 1;
    fillT(V.B, 0, 16, 20, 1);
    txt(
      V.B,
      1,
      16,
      this.qty ? 'A:SELL  B:CANCEL' : can ? 'A:SELL   B:LEAVE' : 'NO SPARES  B:LEAVE',
      7,
      2,
    );
  },
  news(all) {
    if (all || this.now !== ticker) {
      this.now = ticker;
      this.str = ' '.repeat(21) + ticker;
      this.k = 0;
      this.sx = 0;
    }
    for (let i = 0; i < 21; i++)
      put(V.B, i, 17, glyph(this.str[(i + this.k) % this.str.length], 0));
  },
  market() {
    this.list();
    this.show();
    this.tick();
    if (this.now !== ticker) this.news();
  },
  update() {
    if (T % 2 === 0) {
      this.sx++;
      if (this.sx % 8 === 0) {
        this.k++;
        this.news();
      }
    }
    const e = this.L[this.sel];
    if (this.qty) {
      const mx = this.n(e) - 1,
        d = again('right') + again('up') - again('left') - again('down');
      if (d) {
        this.qty = clamp(this.qty + d, 1, mx);
        sfx('move');
        this.tick();
      }
      if (hit.b) {
        this.qty = 0;
        sfx('back');
        this.tick();
      }
      if (hit.a) {
        const n = this.qty,
          t = sell(e.id, e.g, n);
        (e.g ? st.gold : st.own)[e.id] -= n;
        st.coins += t;
        st.earned += t;
        st.best = Math.max(st.best, t);
        const h = st.mk.h[e.id];
        h[h.length - 1] = price(e.id);
        this.qty = 0;
        sfx('sell');
        save();
        ticker = `Sold ${n} ${PRIZES[e.id].name} for $${t}. ${pick(['Pleasure doing business!', 'A fine trade!', 'Come again!'])}`;
        this.market();
        this.burst = 24;
        say(ticker);
      }
      return;
    }
    if (hit.b || hit.start) {
      sfx('back');
      return go('hub');
    }
    if (!e) return;
    const m = again('down') - again('up');
    if (m) {
      this.sel = (this.sel + m + this.L.length) % this.L.length;
      sfx('move');
      this.list();
      this.show();
      this.tick();
      say(
        `${PRIZES[this.L[this.sel].id].name}, price ${price(this.L[this.sel].id, this.L[this.sel].g)}, ${this.n(this.L[this.sel]) - 1} spare`,
      );
    }
    if (hit.a) {
      if (this.n(e) > 1) {
        this.qty = 1;
        sfx('ok');
        this.tick();
      } else sfx('no');
    }
  },
  draw() {
    money(V.B, 0);
    if (this.burst > 0) {
      this.burst--;
      for (let i = 0; i < 5; i++)
        spr(S.coin, 128 + Math.sin(i * 2.3) * (24 - this.burst), 40 - (24 - this.burst) + i * 5, 6);
    }
  },
});

// --- all thirty found ----------------------------------------------------------------------
SC.end = {
  enter() {
    song('hub');
    st.done = true;
    save();
    const sky = grad('#101040', '#e060a0', 0, 144);
    setP(V.bp, 7, ['#101040', '#080820', '#f8c840', '#ffffff']);
    V.hb = (y, cp) => {
      cp[28] = sky[y];
    };
    const p = new Pic(20, 5);
    for (let i = 0; i < 20; i++) p.set(ri(160), ri(40), 2);
    p.to(V.B, 0, 0);
    ctr(V.B, 2, 'ALL 30 FOUND!', 7, 1);
    ctr(V.B, 4, 'The shelf is full.');
    ctr(V.B, 14, `${st.plays} PLAYS  ${st.wins} WINS`, 7, 0);
    ctr(V.B, 15, `$${st.earned} EARNED`);
    ctr(V.B, 17, 'A:KEEP PLAYING');
    say('All thirty prizes found. The shelf is full.');
  },
  update() {
    if (T > 60 && (hit.a || hit.start)) go('hub');
  },
  draw() {
    for (let r = 0; r < 3; r++)
      for (let i = 0; i < 4; i++) {
        const q = PRIZES[(((T / 192) | 0) * 4 + r * 10 + i * 3) % 30],
          x = (((r & 1 ? -T : T) / 2 + i * 48 + 1920) % 192) - 16;
        spr(q.o, x, 44 + r * 22 - Math.abs(Math.sin(T / 12 + i)) * 4, q.pal);
      }
  },
};

// --- main loop --------------------------------------------------------------------------------
function step() {
  if (trans) {
    const t = trans;
    t.t++;
    if (t.t <= 8) V.fade = -t.t / 8;
    if (t.t === 9) {
      enter(t.name, t.args);
    }
    if (t.t > 9) V.fade = -(1 - (t.t - 9) / 8);
    if (t.t >= 17) {
      V.fade = 0;
      trans = null;
    }
  } else scene.update();
  for (const k in held) if (held[k]) rep[k]++;
  for (const k in hit) hit[k] = false;
  T++;
  if (++mkT >= TICK) {
    mkT = 0;
    mkTick();
    if (scene === MK) {
      MK.market();
      sfx('tick');
    }
  }
  if (shown !== st.coins) {
    const d = st.coins - shown;
    shown += Math.sign(d) * Math.max(1, Math.abs(d) >> 3);
  }
  V.oam = [];
  scene.draw();
  push();
}
