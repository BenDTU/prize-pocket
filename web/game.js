// The game itself: saved state, market, input and every screen ("scene").
//
// Each scene in SCENES has:
//   enter(...)  build the screen (runs while it is faded out)
//   update()    game logic, once per frame
//   draw()      place sprites
// Times are in frames (about 60 a second); positions are in screen pixels.
//
// The Game Boy Color version in src/ is a hand port of this file: a rule changed here needs the
// same change there.
const random = Math.random,
  randomInt = n => (random() * n) | 0,
  clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  pick = a => a[randomInt(a.length)];
const gauss = () => (random() + random() + random() - 1.5) * 1.63;
const reducedMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
const UI_COLOURS = ['#20183c', '#100820', '#a098e8', '#f8f4e0'];
const say = s => {
  const e = document.getElementById('say');
  if (e.textContent !== s) e.textContent = s;
};
const pad = (s, n) => String(s).padStart(n);

// --- state and saving ----------------------------------------------------
const TICK = 480,
  HIST = 48; // one market tick is about 8 seconds

// A new save. `epoch` goes up each time the save is erased, so an erased game beats an older
// copy with more progress. `mk` is the market: price levels x, set trends tr, history h.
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

// `remote` is the hosted copy of the save, when there is one
let state = fresh(),
  dirty = false,
  remote = null,
  busy = false,
  lastPush = 0;
const KEY = 'prize-pocket-save';

// Is this a usable save, and which of two is newer?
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
  state.rev++;
  state.at = Date.now();
  dirty = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
}

// Load a save, then run the market forward for the time away (at most 60 ticks)
function adopt(s) {
  state = Object.assign(fresh(), JSON.parse(JSON.stringify(s)));
  audio.music = state.music;
  audio.sfx = state.sfx;
  shownCoins = state.coins;
  const n = clamp(((Date.now() - state.at) / 8000) | 0, 0, 60);
  for (let i = 0; i < n; i++) marketTick(); // the market kept moving while you were away
}

// Keep each player's save in their own private document, when the page is hosted with one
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
      if (good(o) && newer(o, state)) {
        adopt(o);
        if (scene !== SCENES.crane) changeScene(scene === SCENES.title ? 'title' : 'hub');
      }
    }
    remote = doc;
    dirty = true;
  } catch {}
}

// Upload changes, at most once every 6 seconds unless `now` is set
async function push(now) {
  if (!remote || busy || !dirty || (!now && Date.now() - lastPush < 6000)) return;
  busy = true;
  dirty = false;
  lastPush = Date.now();
  try {
    await remote.set({ json: JSON.stringify(state), rev: state.rev });
  } catch {
    dirty = true;
  }
  busy = false;
}

// Collection counts
const foundCount = () => state.own.filter((n, i) => n + state.gold[i] > 0).length;
const setFoundCount = s =>
  PRIZES.filter(p => p.set === s && state.own[p.id] + state.gold[p.id] > 0).length;
const isSetOpen = s => foundCount() >= SETS[s].need;
const spareCount = () =>
  state.own.reduce((a, n) => a + Math.max(0, n - 1), 0) +
  state.gold.reduce((a, n) => a + Math.max(0, n - 1), 0);

// --- market ----------------------------------------------------------------
// A price is base * e^x (six times that for gold), where x is a level that wanders around 0
const baseOf = id => {
  const p = PRIZES[id];
  return SETS[p.set].base[p.rar] * (0.92 + ((id * 7) % 5) * 0.04);
};
const price = (id, g) =>
  Math.max(1, Math.round(baseOf(id) * Math.exp(state.mk.x[id]) * (g ? 6 : 1)));
const NEWS = [
  [0, 1, 'FOODIES GO WILD! Snack prices are up'],
  [0, -1, 'EVERYONE IS FULL. Snack prices are down'],
  [1, 1, 'CRITTER CRAZE! Animal plush prices are up'],
  [1, -1, 'PLUSH SHELVES OVERFLOW. Critter prices are down'],
  [2, 1, 'METEOR SHOWER TONIGHT! Space prices are up'],
  [2, -1, 'CLOUDY ALL WEEK. Space prices are down'],
];
let ticker = 'Prices move every few seconds. Watch the chart and sell high!';

// One step of the market, every 8 seconds. There is at most one news event at a time: it pulls a
// set, or a single prize, towards a target for several ticks. Everything else drifts back to
// normal, pushed around by a trend shared within each set and by noise that grows with rarity.
function marketTick() {
  const m = state.mk;
  m.n++;
  if (m.ev && --m.ev.n <= 0) {
    m.ev = null;
    ticker = 'The market has settled down.';
  } else if (!m.ev && random() < 0.11) {
    if (random() < 0.55) {
      const e = pick(NEWS.filter(e => isSetOpen(e[0])));
      m.ev = { set: e[0], k: e[1] > 0 ? 0.75 : -0.6, n: 8 + randomInt(7) };
      ticker = e[2];
    } else {
      const own = PRIZES.filter(p => state.own[p.id] > 0),
        p = own.length && random() < 0.7 ? pick(own) : pick(PRIZES.filter(p => isSetOpen(p.set))),
        up = random() < 0.6;
      m.ev = { id: p.id, k: up ? 1 : -0.7, n: 7 + randomInt(7) };
      ticker = up
        ? `COLLECTORS WANT ${p.name}! Price is climbing`
        : `TOO MANY ${p.name}S AROUND. Price is slipping`;
    }
    if (scene === SCENES.market) playSfx('news');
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

// Sell n copies one at a time, each lowering the price a little. quote() does the same sums
// without keeping the change.
function sell(id, g, n) {
  let sum = 0;
  for (let k = 0; k < n; k++) {
    sum += price(id, g);
    state.mk.x[id] = Math.max(-1.1, state.mk.x[id] - 0.07);
  }
  return sum;
}
const quote = (id, g, n) => {
  const x = state.mk.x[id],
    s = sell(id, g, n);
  state.mk.x[id] = x;
  return s;
};

// --- input -------------------------------------------------------------------
// held: down now. pressed: went down this frame.
const held = {},
  pressed = {},
  heldFrames = {};
const press = k => {
    if (!held[k]) {
      pressed[k] = true;
      heldFrames[k] = 0;
    }
    held[k] = true;
  },
  lift = k => {
    held[k] = false;
  };
const pressedOrRepeating = k =>
  pressed[k] || (held[k] && heldFrames[k] > 18 && heldFrames[k] % 5 === 0);

// --- scenes -------------------------------------------------------------------
const SCENES = {};
let scene = null,
  sceneFrames = 0,
  transition = null,
  shownCoins = 60,
  marketTimer = 0;
function changeScene(name, ...args) {
  if (transition) return;
  transition = { name, args, t: 0 };
}
function enterScene(name, args = []) {
  resetPPU();
  scene = SCENES[name];
  sceneFrames = 0;
  setPalette(ppu.bp, 7, UI_COLOURS);
  scene.enter(...args);
}

// Banded vertical gradient: one colour per scanline
const grad = (a, b, y0, y1) => {
  const A_ = rgb15(a),
    B_ = rgb15(b),
    t = [];
  for (let y = y0; y < y1; y++) t[y] = mixColour(A_, B_, ((((y - y0) / 4) | 0) * 4) / (y1 - y0));
  return t;
};
const zero = (cp, c, n = 8) => {
  for (let i = 0; i < n; i++) cp[i * 4] = c;
};
const money = (L, y, at = 7) => {
  const s = '$' + st_();
  drawText(L, 19 - Math.max(6, s.length), y, pad(s, Math.max(6, s.length)), at);
};
const st_ = () => shownCoins;

// Title: scanline colour bars on the logo, and two counter-scrolling prize belts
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

// The big lettering: font scaled up three times, with a thick outline and drop shadow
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
SCENES.title = {
  enter() {
    playSong('hub');
    setPrizePalettes('#f8a860');
    const sky = grad('#281860', '#f07890', 0, 104),
      a = grad('#f8f060', '#f88020', 12, 40),
      b = grad('#a0f8f0', '#3088f0', 44, 72);
    setPalette(ppu.bp, 7, ['#281860', '#180838', '#f8c020', '#ffffff']);
    const p = new Picture(20, 13);
    for (let i = 0; i < 26; i++) p.set(randomInt(160), randomInt(90), 3);
    logo(p, 'PRIZE', 6, 13);
    logo(p, 'POCKET', 17, 46);
    p.to(ppu.B, 0, 0);
    const bag = [...PRIZES].sort(() => random() - 0.5);
    const row = new Picture(32, 2, 6);
    for (let i = 0; i < 10; i++) {
      const q = bag[i];
      row.stamp(q.px, 16, i * 24 + 8, 0).pal(i * 3 + 1, 0, 2, 2, q.pal);
    }
    row.to(ppu.B, 0, 14);
    const r2 = new Picture(32, 2, 6);
    for (let i = 0; i < 10; i++) {
      const q = bag[i + 10];
      r2.stamp(q.px, 16, i * 24 + 8, 0).pal(i * 3 + 1, 0, 2, 2, q.pal);
    }
    r2.to(ppu.B, 0, 16);
    fillTiles(
      ppu.B,
      0,
      13,
      32,
      1,
      addTile(new Uint8Array(64).map((_, i) => (i < 8 ? 1 : i < 24 ? 2 : i < 32 ? 1 : 0))),
      7,
    );
    this.showcasePrize = pick(PRIZES.filter(p => p.rar > 1));
    const s = () => (reducedMotion ? 0 : sceneFrames / 3);
    ppu.hb = (y, cp, r) => {
      if (y < 104) {
        cp[28] = sky[y];
        if (a[y]) cp[30] = a[y];
        if (b[y]) cp[30] = b[y];
      } else {
        if (y === 104) {
          cp[30] = rgb15('#f8c020');
          cp[29] = rgb15('#602038');
        }
        zero(cp, y < 128 ? rgb15('#f8b878') : rgb15('#f09860'));
        r.scx = y < 112 ? 0 : y < 128 ? s() : (255 - s()) & 255;
      }
    };
    say('Prize Pocket. Press Start.');
  },
  update() {
    if (pressed.start || pressed.a) {
      playSfx('coin');
      changeScene(state.met ? 'hub' : 'how', true);
    }
  },
  draw() {
    const x = 128,
      y = 2 + Math.round(Math.sin(sceneFrames / 40) * 3);
    if (y > 0) for (let i = 0; i < y; i += 16) drawSprite(SPRITES.cable, x + 8, y - 16 - i, 7);
    drawSprite(SPRITES.open, x, y, 7);
    drawSprite(this.showcasePrize.o, x + 4, y + 7, this.showcasePrize.pal);
    if (reducedMotion || sceneFrames % 64 < 44) drawCentred(ppu.B, 11, 'PRESS START', 7, 1);
    else fillTiles(ppu.B, 0, 11, 20, 1);
  },
};

// How to play, also the welcome for a new save.
// Each page is [title, unused number, seven lines of text].
const HOW_PAGES = [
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
SCENES.how = {
  enter(first) {
    this.isFirstVisit = first;
    this.pageIndex = 0;
    setPrizePalettes('#20183c');
    this.page();
  },
  page() {
    const h = HOW_PAGES[this.pageIndex];
    fillTiles(ppu.B, 0, 0, 20, 18);
    drawBox(ppu.B, 0, 0, 20, 18);
    drawCentred(ppu.B, 2, h[0], 7, 1);
    h.slice(2).forEach((l, i) => drawText(ppu.B, 1, 5 + i, l));
    drawCentred(
      ppu.B,
      15,
      this.pageIndex + 1 + '/4  A:NEXT' + (this.isFirstVisit ? '' : ' B:BACK'),
      7,
      2,
    );
    say(h[0] + '. ' + h.slice(2).join(' '));
  },
  update() {
    if ((pressed.b && !this.isFirstVisit) || (pressed.start && this.isFirstVisit)) {
      playSfx('back');
      return this.end();
    }
    if (pressed.a || pressed.right) {
      if (this.pageIndex < 3) {
        this.pageIndex++;
        playSfx('move');
        this.page();
      } else {
        playSfx('ok');
        this.end();
      }
    }
    if (pressed.left && this.pageIndex) {
      this.pageIndex--;
      playSfx('move');
      this.page();
    }
  },
  end() {
    if (this.isFirstVisit) {
      state.met = true;
      save();
    }
    changeScene('hub');
  },
  draw() {
    const q = [
      [0, 13, 21],
      [10, 17, 24],
      [9, 19, 29],
      [4, 15, 26],
    ][this.pageIndex];
    const b = reducedMotion ? 0 : Math.abs(Math.sin(sceneFrames / 16)) * 2;
    [0, 2].forEach((k, i) => drawSprite(PRIZES[q[k]].o, i ? 134 : 10, 13 - b, PRIZES[q[k]].pal));
  },
};

// The arcade: a 256 pixel wide room to walk through, with five booths 48 pixels apart
const BOOTHS = [['SNACK SHACK'], ['CRITTER COVE'], ['COSMIC CLAW'], ['PRIZE SHELF'], ['MARKET']];
let hubX = 26;

// Paint one crane cabinet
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
SCENES.hub = {
  enter() {
    playSong('hub');
    const B = ppu.B;
    SETS.forEach((s, i) =>
      setPalette(
        ppu.bp,
        i,
        isSetOpen(i)
          ? [['#582030', '#103848', '#180c40'][i], ...s.body]
          : ['#201c30', '#100c18', '#484458', '#8c88a0'],
      ),
    );
    setPalette(ppu.bp, 3, ['#50281c', '#28100c', '#c07838', '#ffe8a8']);
    setPalette(ppu.bp, 4, ['#0c3028', '#081810', '#30b868', '#f8f0b0']);
    setPalette(ppu.bp, 5, ['#382060', '#201040', '#583090', '#f8d868']);
    setPalette(ppu.bp, 6, ['#782850', '#481438', '#a83c60', '#f8b050']);
    setPalette(ppu.bp, 7, UI_COLOURS);
    const p = new Picture(32, 14, 5); // wall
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
    const Q = new Picture(32, 9, 5),
      at = [8, 56, 104, 152, 200];
    for (let y = 0; y < 72; y++) for (let x = 0; x < 256; x++) Q.set(x, y, p.get(x, y + 24)); // booths sit in front of the wall
    for (let j = 0; j < 9; j++)
      for (let i = 0; i < 32; i++) Q.a[j * 32 + i] = p.a[(j + 3) * 32 + i];
    for (let i = 0; i < 3; i++) {
      cabinet(Q, at[i], i, !isSetOpen(i));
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
          own = state.own[id] + state.gold[id];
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
    ppu.wy = 112;
    drawBox(ppu.W, 0, 0, 20, 4);
    this.booth = -1;
    this.walk = 0;
    this.facingLeft = false;
    this.optionsOpen = false;
    this.kidX = hubX;
  },
  label() {
    const s = this.booth,
      L = ppu.W;
    fillTiles(L, 1, 1, 18, 2);
    if (s < 0) return;
    drawText(L, 1, 1, BOOTHS[s][0], 7, 0);
    let sub = [
      '',
      '',
      '',
      `${foundCount()}/30 FOUND`,
      spareCount() ? `${spareCount()} TO SELL` : 'NO SPARES YET',
    ][s];
    if (s < 3)
      sub = isSetOpen(s)
        ? `$${SETS[s].cost} A PLAY  ${setFoundCount(s)}/10`
        : `FIND ${SETS[s].need - foundCount()} MORE TO OPEN`;
    drawText(L, 1, 2, sub, 7, 2);
    say(BOOTHS[s][0] + ', ' + sub + '. ' + state.coins + ' coins.');
  },
  update() {
    if (this.optionsOpen) return this.options();
    const d = (held.right ? 1 : 0) - (held.left ? 1 : 0);
    this.walk = d ? this.walk + 1 : 0;
    if (d) {
      this.facingLeft = d < 0;
      this.kidX = clamp(this.kidX + d * 1.7, 4, 224);
    }
    hubX = this.kidX;
    ppu.scx = clamp(Math.round(this.kidX - 72), 0, 88);
    const s = clamp(((this.kidX + 2) / 48) | 0, 0, 4);
    if (s !== this.booth) {
      this.booth = s;
      this.label();
      playSfx('move');
    }
    if (pressed.a || pressed.up) {
      if (s < 3) {
        if (isSetOpen(s)) {
          playSfx('ok');
          changeScene('crane', s);
        } else playSfx('no');
      } else {
        playSfx('ok');
        changeScene(s === 3 ? 'shelf' : 'market');
      }
    }
    if (pressed.start || pressed.select) {
      playSfx('ok');
      this.optionsOpen = true;
      this.option = 0;
      ppu.wy = 40;
      this.menu();
    }
  },
  menu() {
    const L = ppu.W;
    fillTiles(L, 0, 0, 20, 13);
    drawBox(L, 0, 0, 20, 13);
    drawCentred(L, 1, 'OPTIONS', 7, 1);
    [
      'HOW TO PLAY',
      'MUSIC   ' + (state.music ? 'ON' : 'OFF'),
      'SOUND   ' + (state.sfx ? 'ON' : 'OFF'),
      this.sure ? 'ERASE ALL? A:YES' : 'ERASE SAVE',
      'BACK',
    ].forEach((t, i) => {
      drawText(
        L,
        1,
        3 + i * 1,
        (this.option === i ? '>' : ' ') + t.slice(0, 17),
        7,
        this.option === i ? 0 : 2,
      );
    });
    drawText(L, 1, 9, `PLAYS ${state.plays}  WINS ${state.wins}`.slice(0, 18), 7, 2);
    drawText(L, 1, 10, `EARNED $${state.earned}`, 7, 2);
  },
  options() {
    const m = pressedOrRepeating('down') - pressedOrRepeating('up');
    if (m) {
      this.option = (this.option + m + 5) % 5;
      this.sure = false;
      playSfx('move');
      this.menu();
    }
    if (pressed.b || pressed.start || (pressed.a && this.option === 4)) {
      playSfx('back');
      this.optionsOpen = this.sure = false;
      fillTiles(ppu.W, 0, 0, 20, 13);
      drawBox(ppu.W, 0, 0, 20, 4);
      ppu.wy = 112;
      this.label();
      return;
    }
    if (pressed.a) {
      if (this.option === 0) {
        playSfx('ok');
        this.optionsOpen = false;
        return changeScene('how', false);
      }
      if (this.option === 1) {
        audio.music = state.music = !state.music;
        save();
      }
      if (this.option === 2) {
        audio.sfx = state.sfx = !state.sfx;
        save();
      }
      if (this.option === 3) {
        if (this.sure) {
          const m = state.music,
            f = state.sfx;
          state = fresh(state.epoch + 1);
          state.music = m;
          state.sfx = f;
          shownCoins = state.coins;
          for (let i = 0; i < 24; i++) marketTick();
          save();
          this.sure = false;
          playSfx('slip');
          hubX = 26;
          return changeScene('title');
        }
        this.sure = true;
      }
      playSfx('ok');
      this.menu();
    }
  },
  draw() {
    if (this.optionsOpen) return;
    money(ppu.W, 1);
    const s = this.walk ? ((this.walk / 7) & 1 ? SPRITES.walkA : SPRITES.walkB) : SPRITES.kid;
    drawSprite(s, this.kidX - ppu.scx, 93, 0, this.facingLeft && this.walk > 0);
    const bx = this.booth * 48 + 25 - ppu.scx;
    drawSprite(
      SPRITES.down,
      bx,
      17 + (reducedMotion ? 0 : Math.abs(Math.sin(sceneFrames / 14)) * 3),
      1,
    );
  },
};

// --- the crane ------------------------------------------------------------------
// clawX runs across, clawDepth into the cabinet (down the screen), clawHeight above the floor.
// One round goes through the phases
//   idle -> move -> drop -> close -> lift -> carry -> open -> idle, or the prize reveal
// How well the claw holds is decided once, as it closes. A weak grip picks the point of the
// journey home at which the prize will slip.
const CLAW_REST_HEIGHT = 34,
  CHUTE_X = 20,
  CHUTE_DEPTH = 104,
  FLOOR_ROW = 7; // claw rest height, chute x and depth, first floor row
const crane = (SCENES.crane = {
  enter(m) {
    this.machine = m;
    this.floorTile = reserveTiles(140);
    const s = SETS[m];
    playSong('crane');
    this.restock();
    setPrizePalettes(s.floor[1]);
    setPalette(ppu.bp, 7, [s.floor[1], ...s.body]);
    const wall = grad(...s.wall, 16, 56),
      fl = grad(...s.floor, 56, 112),
      ui = UI_COLOURS.map(rgb15),
      mq = [s.body[1], s.body[0], '#f8d848', '#fff8e0'].map(rgb15),
      body = s.body.map(rgb15);
    ppu.hb = (y, cp) => {
      if (y === 0) {
        cp.set(mq, 28);
        if (!reducedMotion && (sceneFrames >> 4) & 1) {
          cp[30] = mq[3];
          cp[31] = mq[2];
        }
        cp.set(mq, 24);
      }
      if (y === 16) {
        cp.set(body, 29);
        cp.set(ppu.bp.subarray(24, 28), 24);
      }
      if (y >= 16 && y < 56) cp[28] = wall[y];
      if (y >= 56 && y < 112) zero(cp, fl[y]);
      if (y === 112) cp.set(ui, 28);
    };
    const t = new Picture(20, 2, 7);
    t.rect(0, 0, 160, 1, 1).rect(0, 15, 160, 1, 1);
    for (let x = 2; x < 160; x += 8) {
      t.rect(x, 2, 3, 2, x & 8 ? 2 : 3).rect(x, 12, 3, 2, x & 8 ? 3 : 2);
    }
    t.to(ppu.B, 0, 0);
    const n = s.name,
      nx = (160 - n.length * 6) >> 1;
    const nm = new Picture(20, 2, 7);
    nm.p.set(t.p);
    nm.rect(nx - 4, 1, n.length * 6 + 7, 14, 1).text(n, nx, 4, 3);
    nm.pal((nx - 4) >> 3, 0, Math.ceil((n.length * 6 + 14) / 8), 2, 6);
    nm.to(ppu.B, 0, 0);
    const w = new Picture(20, 5);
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
    w.to(ppu.B, 0, 2);
    ppu.wy = 112;
    drawBox(ppu.W, 0, 0, 20, 4);
    for (let i = 0; i < 20; i++) ppu.W.at[i] |= 128;
    this.redrawPit();
    this.clawX = CHUTE_X;
    this.clawDepth = CHUTE_DEPTH;
    this.clawHeight = CLAW_REST_HEIGHT;
    this.speedX = this.speedDepth = this.swingOffset = this.swingSpeed = 0;
    this.heldPrize = this.fallingPrize = null;
    this.goIdle();
  },

  // Refill a crane that has fewer than 10 prizes. Rarer prizes are placed away from the chute, at
  // most one epic at a time.
  restock() {
    const pit = state.pits[this.machine];
    if (pit.length >= 10) return false;
    for (let t = 0; pit.length < 16 && t < 900; t++) {
      // Rarity odds: 3.5% epic, 11.5% rare, 28% uncommon, 57% common
      const r = random(),
        rar = r < 0.035 ? 3 : r < 0.15 ? 2 : r < 0.43 ? 1 : 0;
      if (rar === 3 && pit.some(p => PRIZES[p.id].rar === 3)) continue;
      const pool = PRIZES.filter(p => p.set === this.machine && p.rar === rar),
        nu = pool.filter(p => !(state.own[p.id] + state.gold[p.id])),
        id = (nu.length && random() < 0.4 ? pick(nu) : pick(pool)).id;
      const tx = rar > 1 ? 9 + randomInt(9) : 1 + randomInt(17),
        ty = rar > 1 ? FLOOR_ROW + randomInt(4) : FLOOR_ROW + randomInt(6);
      if (
        this.inChuteArea(tx, ty) ||
        pit.some(p => Math.abs(p.tx - tx) < 2 && Math.abs(p.ty - ty) < (t < 400 ? 2 : 1))
      )
        continue;
      pit.push({ id, g: random() < 0.03 ? 1 : 0, tx, ty });
    }
    return true;
  },
  inChuteArea: (tx, ty) => tx < 5 && ty > 9,

  // Resting prizes are background tiles, so they cost no sprites. Nearer rows overlap the ones
  // behind. `pr` marks the chute front as drawing over sprites.
  redrawPit() {
    // resting prizes live in background tiles, nearest in front
    const F = new Picture(20, 7),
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
      // Front lip. It must start on a tile boundary (y 48): only that tile row draws over sprites.
      .rect(8, 48, 26, 8, 2)
      .rect(8, 48, 26, 2, 3)
      .rect(8, 55, 26, 1, 1);
    for (let i = 0; i < 3; i++)
      F.rect(18 - i * 2 + 0, 51 + i, 1, 1, 3).rect(18 + i * 2, 51 + i, 1, 1, 3);
    for (let i = 1; i < 5; i++) pr[6 * 20 + i] = 128;
    for (const q of [...state.pits[this.machine]].sort((a, b) => a.ty - b.ty)) {
      const P = PRIZES[q.id],
        pal = q.g ? 6 : P.pal;
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const X = q.tx + i,
            Y = q.ty - FLOOR_ROW + j,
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
      ppu.bgT[this.floorTile + i].set(F.cut(x, y));
      putTile(ppu.B, x, FLOOR_ROW + y, this.floorTile + i, F.a[i] | pr[i]);
    }
  },

  // Two lines in the bottom panel, also announced to screen readers
  setMessage(a, b = '') {
    const L = ppu.W;
    fillTiles(L, 1, 1, 18, 2);
    drawText(L, 1, 1, a);
    drawText(L, 1, 2, b, 7, 2);
    this.messageTitle = a;
    if (a) say(a + ' ' + b);
  },

  // Wait for the next play. A player with under $10 and nothing to sell is given $30.
  goIdle(note) {
    this.phase = 'idle';
    this.phaseFrames = 0;
    const c = SETS[this.machine].cost;
    if (state.coins >= c) return this.setMessage(note || `$${c} A PLAY`, 'A:PLAY  B:LEAVE');
    if (state.coins < 10 && !spareCount()) {
      state.coins += 30;
      save();
      playSfx('coin');
      return this.setMessage(note || 'ON THE HOUSE', 'HERE IS $30. A:OK');
    }
    this.setMessage(note || 'NEED COINS', spareCount() ? 'SELL YOUR SPARES' : 'TRY A CHEAPER ONE');
  },

  // The nearest prize under the claw, if any is in reach. Depth counts for more than sideways.
  findTarget() {
    let best = null;
    for (const p of state.pits[this.machine]) {
      const d = Math.hypot(
        this.swungX() - (p.tx * 8 + 8),
        (this.clawDepth - (p.ty * 8 + 14)) * 1.15,
      );
      if (d < 12 && (!best || d < best.d)) best = { p, d };
    }
    return best;
  },
  swungX() {
    return this.clawX + this.swingOffset;
  },

  // Damped pendulum: the claw lags behind the cart when `push` accelerates it
  swing(push) {
    this.swingSpeed += -0.022 * this.swingOffset - 0.035 * this.swingSpeed - push;
    this.swingOffset += this.swingSpeed;
  },
  update() {
    this.phaseFrames++;
    const s = this.phase,
      c = SETS[this.machine].cost;
    if (this.fallingPrize) this.updateFalling();

    // Waiting for A (pay and play) or B (leave)
    if (s === 'idle') {
      this.swing(0);
      if (pressed.b) {
        playSfx('back');
        return changeScene('hub');
      }
      if (pressed.a && this.phaseFrames > 8) {
        if (state.coins < c) {
          if (state.coins < 10 && !spareCount()) return this.goIdle();
          return playSfx('no');
        }
        state.coins -= c;
        state.plays++;
        const r = this.restock();
        if (r) this.redrawPit();
        save();
        playSfx('coin');
        this.phase = 'move';
        this.phaseFrames = 0;
        this.timeLeft = 20 * 60;
        this.hoverKey = null;
        this.setMessage(r ? 'RESTOCKED!' : 'GO!', 'A:DROP CLAW');
        this.hasMoved = false;
      }
    } else if (s === 'move') {
      const dx = (held.right ? 1 : 0) - (held.left ? 1 : 0),
        dg = (held.down ? 1 : 0) - (held.up ? 1 : 0),
        ox = this.speedX;
      this.speedX = clamp((this.speedX + dx * 0.09) * (dx ? 1 : 0.8), -0.95, 0.95);
      this.speedDepth = clamp((this.speedDepth + dg * 0.08) * (dg ? 1 : 0.8), -0.75, 0.75);
      const nx = clamp(this.clawX + this.speedX, CHUTE_X - 2, 144),
        ng = clamp(this.clawDepth + this.speedDepth, 68, 110);
      if (nx === this.clawX) this.speedX = 0;
      this.clawX = nx;
      this.clawDepth = ng;
      this.swing((this.speedX - ox) * 0.85);
      if (dx || dg) {
        this.hasMoved = true;
        if (this.phaseFrames % 9 === 0) playSfx('creak');
      }
      this.timeLeft--;

      // Describe the prize under the claw, redrawing only when it changes
      if (this.hasMoved) {
        const q = this.findTarget(),
          k = q ? q.p.id + (q.p.g ? 'g' : '') : '';
        if (k !== this.hoverKey) {
          this.hoverKey = k;
          if (q) {
            const P = PRIZES[q.p.id];
            this.setMessage(
              (q.p.g ? '*' : '') + P.name,
              (q.p.g ? 'GOLD! ' : '') +
                (state.own[P.id] + state.gold[P.id]
                  ? 'HAVE ' + (state.own[P.id] + state.gold[P.id])
                  : 'NEW') +
                '  ' +
                ['LIGHT', 'MEDIUM', 'HEAVY', 'VERY HEAVY'][P.rar],
            );
          } else this.setMessage('', 'A:DROP CLAW');
        }
      }
      drawText(ppu.W, 17, 1, pad(Math.ceil(this.timeLeft / 60), 2), 7, this.timeLeft < 360 ? 1 : 0);
      if (this.timeLeft < 360 && this.timeLeft % 60 === 0) playSfx('time');
      if ((pressed.a && this.phaseFrames > 8) || this.timeLeft <= 0) {
        this.phase = 'drop';
        this.phaseFrames = 0;
        this.speedX = this.speedDepth = 0;
        playSfx('drop');
        this.setMessage('', 'A:GRAB NOW');
      }
    } else if (s === 'drop') {
      this.swing(0);
      this.swingOffset *= 0.985;
      this.clawHeight -= 0.62;
      const q = this.findTarget(),
        stop = q ? 6 : 0;
      const early = pressed.a && this.phaseFrames > 5;

      // Closing just above a prize (8 pixels or less) is a "perfect" grip
      if (this.clawHeight <= stop || early) {
        this.clawHeight = Math.max(this.clawHeight, stop);
        this.earlyBy = early ? this.clawHeight - 6 : 0;
        this.grabTarget = q;
        this.phase = 'close';
        this.phaseFrames = 0;
        this.isPerfectGrab = early && q && this.earlyBy <= 8;
        playSfx(this.isPerfectGrab ? 'perfect' : 'grab');
      }
    } else if (s === 'close') {
      if (this.phaseFrames === 1) {
        const q = this.grabTarget;
        this.heldPrize = null;
        this.slipPoint = 9;
        if (q && this.earlyBy < 17) {
          // Grip from 0 to 1: a base, plus accuracy, plus a timing bonus or penalty, minus weight, plus a
          // bonus for a completed set, plus or minus some luck. Below 0.68 the prize will slip.
          const acc = 1 - q.d / 12,
            P = PRIZES[q.p.id];
          let g =
            0.34 +
            0.46 * acc +
            (this.isPerfectGrab ? 0.2 : this.earlyBy > 8 ? -0.14 : 0) -
            [0, 0.06, 0.13, 0.2][P.rar] +
            (setFoundCount(this.machine) === 10 ? 0.06 : 0) +
            (random() - 0.5) * 0.34;
          this.grip = clamp(g, 0.05, 1);
          if (g < 0.68) this.slipPoint = clamp((Math.max(g, 0) / 0.68) ** 1.4, 0.08, 0.97);
          this.heldPrize = q.p;
          const pit = state.pits[this.machine];
          pit.splice(pit.indexOf(q.p), 1);
          this.redrawPit();
          this.setMessage(
            this.isPerfectGrab ? 'PERFECT GRIP!' : g > 0.75 ? 'GOT IT!' : 'HOLD ON...',
            '',
          );
          this.meter();
        } else this.setMessage(q ? 'TOO EARLY!' : 'MISSED!', '');
        this.prizeWon = false;
      }
      if (this.phaseFrames > 22) {
        this.phase = 'lift';
        this.phaseFrames = 0;
        this.carryDistance = Math.hypot(this.clawX - CHUTE_X, this.clawDepth - CHUTE_DEPTH) || 1;
      }
    } else if (s === 'lift') {
      this.clawHeight += 0.6;
      this.swing(0);
      this.checkSlip(((this.clawHeight - 6) / (CLAW_REST_HEIGHT - 6)) * 0.3);
      if (this.clawHeight >= CLAW_REST_HEIGHT) {
        this.clawHeight = CLAW_REST_HEIGHT;
        this.phase = 'carry';
      }
    } else if (s === 'carry') {
      const ax = CHUTE_X - this.clawX,
        ag = CHUTE_DEPTH - this.clawDepth,
        d = Math.hypot(ax, ag),
        v = 0.95;
      if (d > v) {
        this.clawX += (ax / d) * v;
        this.clawDepth += (ag / d) * v;
        if (this.phaseFrames % 12 === 0) playSfx('creak');
      }
      this.swing(this.phaseFrames < 3 ? 0.5 : 0);
      this.checkSlip(0.3 + 0.7 * (1 - d / this.carryDistance));
      if (d <= v) {
        this.clawX = CHUTE_X;
        this.clawDepth = CHUTE_DEPTH;
        if (Math.abs(this.swingOffset) < 1.5 || this.phaseFrames > 400) {
          this.phase = 'open';
          this.phaseFrames = 0;
          if (this.heldPrize) {
            playSfx('grab');
            this.releasePrize(true);
          }
        }
      }
    } else if (s === 'open') {
      this.swing(0);
      if (this.phaseFrames > 24 && !this.fallingPrize) {
        if (this.prizeWon) {
          const q = this.prizeWon;
          this.phase = 'end';
          return changeScene('get', q.id, q.g, this.machine, this.wonByBounce);
        }
        playSfx('lose');
        this.goIdle(this.dropped ? 'SO CLOSE!' : 'NO LUCK');
        this.dropped = false;
      }
    }
  },
  meter() {
    const n = Math.round(this.grip * 10);
    drawText(ppu.W, 1, 2, 'GRIP ' + '#'.repeat(n) + '-'.repeat(10 - n), 7, 2);
  },

  // `p` is journey progress, 0..1. The prize jitters shortly before it goes.
  checkSlip(p) {
    if (this.heldPrize && p > this.slipPoint) {
      playSfx('slip');
      this.dropped = true;
      this.releasePrize(false);
      this.setMessage('IT SLIPPED!', '');
    } else if (this.heldPrize && this.slipPoint < 1 && !reducedMotion)
      this.jitter = this.slipPoint - p < 0.15 ? (this.phaseFrames >> 1) & 1 : 0;
  },

  // Let go. A prize that slips while over the chute area still wins (the "lucky drop").
  releasePrize(chute) {
    const x = this.swungX();
    this.fallingPrize = {
      q: this.heldPrize,
      x,
      g: this.clawDepth,
      h: this.clawHeight - 6,
      v: 0,
      n: 0,
      in: chute || (Math.abs(x - CHUTE_X) < 15 && this.clawDepth > 92),
      lucky: !chute,
    };
    this.heldPrize = null;
    this.jitter = 0;
  },

  // Gravity, up to two bounces, then settle on a free tile; over the chute it is steered in
  updateFalling() {
    const f = this.fallingPrize;
    f.v += 0.16;
    f.h -= f.v;
    if (f.in) {
      f.x += (CHUTE_X - f.x) * 0.2;
      f.g += (CHUTE_DEPTH - f.g) * 0.2;
      // Stop before the prize drops further than the panel's solid top border can hide
      if (f.h < -9) {
        this.prizeWon = f.q;
        this.wonByBounce = f.lucky;
        this.dropped = false;
        this.fallingPrize = null;
        playSfx('thud');
        this.setMessage(f.lucky ? 'LUCKY DROP!' : 'IN THE CHUTE!', '');
      }
      return;
    }
    if (f.h <= 0) {
      f.h = 0;
      if (f.n++ < 2) {
        f.v = -f.v * 0.4;
        playSfx('thud');
        return;
      }
      let tx = clamp(Math.round(f.x / 8 - 1) + randomInt(3) - 1, 1, 17),
        ty = clamp(Math.round((f.g - 14) / 8), FLOOR_ROW, 12);
      if (this.inChuteArea(tx, ty)) tx = 5;
      const pit = state.pits[this.machine];
      for (let k = 0; k < 9 && pit.some(p => p.tx === tx && p.ty === ty); k++)
        tx = tx < 17 ? tx + 1 : 9;
      f.q.tx = tx;
      f.q.ty = ty;
      pit.push(f.q);
      this.fallingPrize = null;
      this.redrawPit();
      save();
    }
  },
  draw() {
    const x = this.swungX(),
      top = this.clawDepth - 14 - this.clawHeight,
      L = ppu.W;
    if (this.phase === 'idle' || this.phase === 'end') money(L, 1);
    if (this.phase === 'move') {
    }
    const shut =
      (this.phase === 'close' && this.phaseFrames > 6) ||
      this.phase === 'lift' ||
      this.phase === 'carry';
    const cl = shut ? (this.heldPrize ? SPRITES.shut : SPRITES.empty) : SPRITES.open;
    drawSprite(cl, x - 12, top, 7);
    drawSprite(SPRITES.cart, this.clawX - 12, 16, 7);
    for (let y = top - 16; y > 8; y -= 16)
      drawSprite(
        SPRITES.cable,
        x - 4 - (x - this.clawX) * clamp((top - y - 8) / (top - 16), 0, 1),
        Math.max(y, 20),
        7,
      );
    if (this.heldPrize) {
      const P = PRIZES[this.heldPrize.id];
      drawSprite(P.o, x - 8 + (this.jitter || 0), top + 6, this.heldPrize.g ? 6 : P.pal);
    }
    if (this.fallingPrize) {
      const f = this.fallingPrize,
        P = PRIZES[f.q.id];
      drawSprite(P.o, f.x - 8, f.g - 14 - f.h, f.q.g ? 6 : P.pal);
    }
    if (this.phase !== 'idle' && this.phase !== 'end')
      drawSprite(SPRITES.shade, x - 12, this.clawDepth - 11, 7);
  },
});

// --- prize reveal -----------------------------------------------------------------
SCENES.get = {
  enter(id, g, m, lucky) {
    const P = PRIZES[id],
      pal = g ? 6 : P.pal,
      nu = !(state.own[id] + state.gold[id]),
      full = setFoundCount(P.set) === 10,
      n0 = foundCount();
    this.id = id;
    this.machine = m;
    this.paletteIndex = pal;
    loadBig(id);
    (g ? state.gold : state.own)[id]++;
    state.wins++;
    let bonus = nu ? SETS[P.set].cost : 0;
    const setDone = !full && setFoundCount(P.set) === 10;
    if (setDone) bonus += SETS[P.set].cost * 10;
    state.coins += bonus;
    const opened = [1, 2].find(i => n0 < SETS[i].need && foundCount() >= SETS[i].need);
    save();
    this.completesCollection = foundCount() === 30 && !state.done;
    playSong(null);
    playSfx(P.rar > 1 || g || setDone ? 'epic' : 'win');
    const R = new Picture(20, 11, 0);
    for (let y = 0; y < 88; y++)
      for (let x = 0; x < 160; x++) {
        const a = (Math.atan2(y - 48, x - 79.5) / Math.PI) * 9 + 18,
          r = Math.hypot(y - 48, x - 79.5);
        R.set(x, y, r < 24 ? 3 : ((a * 3) | 0) % 3);
      }
    R.to(ppu.B, 0, 0);
    const c = PRIZE_PALETTES[pal],
      r = [mixColour(rgb15(c[1]), 0, 0.35), rgb15(c[1]), mixColour(rgb15(c[1]), 32767, 0.35)];
    this.rayColours = r;
    setPalette(ppu.bp, 0, [r[0], r[1], r[2], '#fffcf0']);
    drawBox(ppu.B, 0, 10, 20, 8);
    drawCentred(ppu.B, 11, (g ? 'GOLD ' : '') + P.name, 7, 1);
    drawCentred(ppu.B, 12, RARITY_STARS[P.rar]);
    drawCentred(ppu.B, 13, P.d[0], 7, 2);
    drawCentred(ppu.B, 14, P.d[1], 7, 2);
    const cnt = (g ? state.gold : state.own)[id],
      l1 = setDone
        ? 'SET COMPLETE! +$' + bonus
        : nu
          ? 'NEW PRIZE! +$' + bonus
          : 'YOU HAVE ' + (state.own[id] + state.gold[id]),
      l2 = opened
        ? SETS[opened].name + ' OPEN!'
        : nu
          ? lucky
            ? 'LUCKY DROP!'
            : 'ON YOUR SHELF'
          : cnt > 1
            ? 'SELLS FOR $' + price(id, g)
            : 'KEEP IT!';
    drawCentred(ppu.B, 15, l1.slice(0, 18));
    drawCentred(ppu.B, 16, l2.slice(0, 18), 7, 2);
    say(`You won ${g ? 'gold ' : ''}${P.name}. ${l1} ${l2}`);
  },
  update() {
    if (sceneFrames > 40 && (pressed.a || pressed.b || pressed.start)) {
      playSfx('ok');
      changeScene(this.completesCollection ? 'end' : 'crane', this.machine);
    }
  },
  draw() {
    const k = reducedMotion ? 0 : sceneFrames >> 3;
    for (let i = 0; i < 3; i++) ppu.bp[i] = this.rayColours[(i + k) % 3];
    const y =
      32 +
      (sceneFrames < 30
        ? -Math.round(Math.abs(Math.cos(sceneFrames / 9.5)) * (30 - sceneFrames))
        : 0);
    drawBigSprite(64, y, this.paletteIndex);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.047 + sceneFrames / 50,
        r = 34 + Math.sin(sceneFrames / 20 + i * 2) * 5;
      drawSprite(SPRITES.spark, 76 + Math.cos(a) * r, 44 + Math.sin(a) * r * 0.8, 6);
    }
  },
};

// --- collection ----------------------------------------------------------------------
SCENES.shelf = {
  enter() {
    playSong('hub');
    this.shelfSet = this.shelfSet || 0;
    this.cursor = this.cursor || 0;
    setPrizePalettes('#c88850');
    setPalette(ppu.bp, 7, ['#c88850', '#482010', '#904820', '#ffe8b8']);
    const ui = UI_COLOURS.map(rgb15),
      hd = ['#902838', '#400c1c', '#f8b050', '#fff4d8'].map(rgb15),
      sh = rgb15('#c88850'),
      wood = ['#c88850', '#482010', '#904820', '#ffe8b8'].map(rgb15);
    ppu.hb = (y, cp, r) => {
      if (y === 0) cp.set(hd, 28);
      r.scy = y < 8 ? 255 : 0;
      if (y === 16) cp.set(wood, 28);
      if (y > 15 && y < 80) zero(cp, (y - 16) % 32 < 5 ? rgb15('#985830') : sh);
      if (y === 80) {
        cp.set(ui, 28);
        zero(cp, ui[0]);
      }
    };
    this.page();
  },
  page() {
    const B = ppu.B;
    fillTiles(B, 0, 0, 20, 2);
    const n = setFoundCount(this.shelfSet);
    drawText(B, 1, 0, '<');
    drawText(B, 18, 0, '>');
    drawCentred(B, 0, SETS[this.shelfSet].name, 7, 1);
    drawCentred(
      B,
      1,
      isSetOpen(this.shelfSet) || n
        ? `${n}/10 ${n === 10 ? 'COMPLETE!' : 'FOUND'}`
        : 'NOT OPEN YET',
    );
    const P = new Picture(20, 8);
    for (let r = 0; r < 2; r++)
      P.rect(0, r * 32 + 24, 160, 8, 2)
        .rect(0, r * 32 + 24, 160, 1, 3)
        .rect(0, r * 32 + 30, 160, 2, 1);
    P.rect(0, 0, 2, 64, 2).rect(158, 0, 2, 64, 2);
    for (let i = 0; i < 10; i++) {
      const q = PRIZES[this.shelfSet * 10 + i],
        own = state.own[q.id] + state.gold[q.id],
        x = (i % 5) * 32 + 8,
        y = ((i / 5) | 0) * 32 + 8;
      P.stamp(q.px, 16, x, y, own ? c => c : () => 2);
      if (own) P.pal(x / 8, y / 8, 2, 2, state.gold[q.id] ? 6 : q.pal);
    }
    if (ppu.nT > 330) {
      ppu.nT = 1;
      ppu.cache.clear();
      ppu.cache.set('0'.repeat(64), 0);
      return this.page();
    }
    P.to(B, 0, 2);
    this.info();
  },
  info() {
    const q = PRIZES[this.shelfSet * 10 + this.cursor],
      B = ppu.B,
      o = state.own[q.id],
      g = state.gold[q.id],
      has = o + g;
    fillTiles(B, 0, 10, 20, 8);
    drawBox(B, 0, 10, 20, 8);
    const P = new Picture(4, 4, has ? (g ? 6 : q.pal) : 7);
    P.stamp(upscale2x(q.px, 16), 32, 0, 0, has ? c => c : () => 1);
    P.to(B, 1, 11);
    drawText(B, 6, 11, has ? q.name : '???', 7, 1);
    drawText(B, 6, 12, RARITY_STARS[q.rar] + ' ' + ['COMMON', 'UNCOMMON', 'RARE', 'EPIC'][q.rar]);
    if (has) {
      drawText(B, 6, 13, `OWN ${o}` + (g ? ` GOLD ${g}` : ''), 7, 2);
      drawText(B, 6, 14, 'WORTH $' + price(q.id), 7, 2);
      drawText(B, 1, 15, q.d[0]);
      drawText(B, 1, 16, q.d[1]);
    } else drawText(B, 1, 15, 'Still in the crane');
    say(has ? `${q.name}, own ${has}` : 'Not found yet');
  },
  update() {
    if (pressed.b || pressed.start) {
      playSfx('back');
      return changeScene('hub');
    }
    const dx = pressedOrRepeating('right') - pressedOrRepeating('left'),
      dy = pressed.down || pressed.up;
    if (dx) {
      let c = (this.cursor % 5) + dx;
      if (c < 0 || c > 4) {
        this.shelfSet = (this.shelfSet + dx + 3) % 3;
        this.cursor = ((this.cursor / 5) | 0) * 5 + (dx > 0 ? 0 : 4);
        playSfx('ok');
        this.page();
      } else {
        this.cursor += dx;
        playSfx('move');
        this.info();
      }
    }
    if (dy) {
      this.cursor = (this.cursor + 5) % 10;
      playSfx('move');
      this.info();
    }
  },
  draw() {
    const x = (this.cursor % 5) * 32 + 5,
      y = 16 + ((this.cursor / 5) | 0) * 32 + 4,
      b = reducedMotion ? 0 : (sceneFrames >> 4) & 1;
    cursor(x - b, y - b, 22 + b * 2, 22 + b * 2);
  },
};

// The four corner brackets around the selected prize
function cursor(x, y, w, h) {
  drawSprite(SPRITES.corner, x, y, 6);
  drawSprite(SPRITES.corner, x + w - 8, y, 6, true);
  drawSprite(SPRITES.under, x, y + h - 16, 6);
  drawSprite(SPRITES.under, x + w - 8, y + h - 16, 6, true);
}

// --- market -----------------------------------------------------------------------------
const market = (SCENES.market = {
  enter() {
    playSong('market');
    setPrizePalettes('#0c2c30');
    setPalette(ppu.bp, 7, ['#0c2c30', '#041418', '#38a078', '#f0f8d0']);
    if (state.mk.h[0].length < 4) for (let i = 0; i < 24; i++) marketTick();
    this.selected = this.selected || 0;
    this.scrollTop = 0;
    this.sellQuantity = 0;
    this.buildListing();
    const bar = ['#e8f0a0', '#a8c070', '#507830', '#0c2c10'].map(rgb15),
      hd = ['#187868', '#063830', '#80d8a0', '#f8fce0'].map(rgb15),
      ui = [0, 1, 2, 3].map(i => ppu.bp[28 + i]);
    ppu.hb = (y, cp, r) => {
      if (y === 0) cp.set(hd, 28);
      if (y < 8) r.scy = 255;
      if (y === 8) cp.set(ui, 28);
      if (y === 136) cp.set(bar, 28);
      if (y >= 136) r.scx = this.tickerScroll & 7;
    };
    drawText(ppu.B, 1, 0, 'MARKET', 7, 1);
    drawBox(ppu.B, 0, 1, 14, 7);
    drawBox(ppu.B, 14, 1, 6, 7);
    this.chartTile = reserveTiles(60);
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 12; i++) putTile(ppu.B, 1 + i, 2 + j, this.chartTile + j * 12 + i);
    this.tickerScroll = 0;
    this.tickerText = '';
    this.drawSellLine();
    this.drawList();
    this.drawDetail();
    this.scrollTicker(true);
  },

  // Everything owned, with those that have spares first
  buildListing() {
    this.listing = [];
    for (const p of PRIZES) {
      if (state.gold[p.id]) this.listing.push({ id: p.id, g: 1 });
      if (state.own[p.id]) this.listing.push({ id: p.id, g: 0 });
    }
    const sp = e => this.copiesOf(e) > 1;
    this.listing.sort((a, b) => sp(b) - sp(a) || a.id - b.id);
    this.selected = clamp(this.selected, 0, Math.max(0, this.listing.length - 1));
  },
  copiesOf: e => (e.g ? state.gold : state.own)[e.id],
  trendArrow(id) {
    const h = state.mk.h[id],
      a = h[Math.max(0, h.length - 5)],
      b = price(id);
    return b > a * 1.03 ? '^' : b < a * 0.97 ? '_' : '=';
  },
  drawList() {
    const B = ppu.B;
    this.scrollTop = clamp(this.scrollTop, this.selected - 6, this.selected);
    fillTiles(B, 0, 8, 20, 8);
    if (!this.listing.length) {
      drawCentred(B, 10, 'NOTHING HERE YET');
      drawCentred(B, 12, 'Win a prize first!', 7, 2);
      return;
    }
    for (let r = 0; r < 7; r++) {
      const e = this.listing[r + this.scrollTop];
      if (!e) break;
      const n = this.copiesOf(e),
        on = r + this.scrollTop === this.selected,
        s = n > 1 ? 0 : 2;
      drawText(
        B,
        0,
        8 + r,
        (on ? '>' : ' ') +
          (e.g ? '*' + PRIZES[e.id].name.slice(0, 10) : PRIZES[e.id].name).padEnd(11),
        7,
        on ? 0 : s,
      );
      if (n > 1) drawText(B, 12, 8 + r, 'x' + Math.min(99, n - 1), 7, s);
      drawText(B, 15, 8 + r, pad(price(e.id, e.g), 4), 7, s);
      putTile(B, 19, 8 + r, glyph(this.trendArrow(e.id), this.trendArrow(e.id) === '^' ? 0 : 2));
    }
  },

  // The chart and facts for the selected prize, drawn pixel by pixel into 60 reserved tiles
  drawDetail() {
    const B = ppu.B,
      e = this.listing[this.selected];
    fillTiles(B, 15, 2, 4, 5);
    for (let i = 0; i < 60; i++) ppu.bgT[this.chartTile + i].fill(0);
    const dot = (x, y, c) => {
      if (x >= 0 && y >= 0 && x < 96 && y < 40)
        ppu.bgT[this.chartTile + (y >> 3) * 12 + (x >> 3)][(y & 7) * 8 + (x & 7)] = c;
    };
    if (!e) return;
    const P = PRIZES[e.id],
      pic = new Picture(2, 2, e.g ? 6 : P.pal);
    pic.stamp(P.px, 16, 0, 0).to(B, 16, 2);
    const pr = price(e.id, e.g),
      h = state.mk.h[e.id],
      b = baseOf(e.id);
    drawText(B, 15, 4, ('$' + pr).padEnd(4));
    const pc = Math.round((Math.exp(state.mk.x[e.id]) - 1) * 100);
    drawText(B, 15, 5, (pc > 0 ? '+' : '') + pc + '%', 7, pc > 0 ? 0 : 2);
    drawText(B, 15, 6, pc > 25 ? 'SELL' : pc < -15 ? 'WAIT' : 'FAIR', 7, 2);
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
  drawSellLine() {
    fillTiles(ppu.B, 0, 15, 20, 1);
    const e = this.listing[this.selected];
    if (this.sellQuantity) {
      const t = quote(e.id, e.g, this.sellQuantity);
      drawText(ppu.B, 0, 15, ` SELL <${this.sellQuantity}> FOR $${t}`.slice(0, 20), 7, 1);
    } else drawText(ppu.B, 0, 16, '');
    this.drawHint();
  },
  drawHint() {
    const e = this.listing[this.selected],
      can = e && this.copiesOf(e) > 1;
    fillTiles(ppu.B, 0, 16, 20, 1);
    drawText(
      ppu.B,
      1,
      16,
      this.sellQuantity ? 'A:SELL  B:CANCEL' : can ? 'A:SELL   B:LEAVE' : 'NO SPARES  B:LEAVE',
      7,
      2,
    );
  },

  // The news line scrolling along the bottom
  scrollTicker(all) {
    if (all || this.tickerSource !== ticker) {
      this.tickerSource = ticker;
      this.tickerText = ' '.repeat(21) + ticker;
      this.tickerOffset = 0;
      this.tickerScroll = 0;
    }
    for (let i = 0; i < 21; i++)
      putTile(
        ppu.B,
        i,
        17,
        glyph(this.tickerText[(i + this.tickerOffset) % this.tickerText.length], 0),
      );
  },
  refresh() {
    this.drawList();
    this.drawDetail();
    this.drawSellLine();
    if (this.tickerSource !== ticker) this.scrollTicker();
  },
  update() {
    if (sceneFrames % 2 === 0) {
      this.tickerScroll++;
      if (this.tickerScroll % 8 === 0) {
        this.tickerOffset++;
        this.scrollTicker();
      }
    }
    const e = this.listing[this.selected];
    if (this.sellQuantity) {
      const mx = this.copiesOf(e) - 1,
        d =
          pressedOrRepeating('right') +
          pressedOrRepeating('up') -
          pressedOrRepeating('left') -
          pressedOrRepeating('down');
      if (d) {
        this.sellQuantity = clamp(this.sellQuantity + d, 1, mx);
        playSfx('move');
        this.drawSellLine();
      }
      if (pressed.b) {
        this.sellQuantity = 0;
        playSfx('back');
        this.drawSellLine();
      }
      if (pressed.a) {
        const n = this.sellQuantity,
          t = sell(e.id, e.g, n);
        (e.g ? state.gold : state.own)[e.id] -= n;
        state.coins += t;
        state.earned += t;
        state.best = Math.max(state.best, t);
        const h = state.mk.h[e.id];
        h[h.length - 1] = price(e.id);
        this.sellQuantity = 0;
        playSfx('sell');
        save();
        ticker = `Sold ${n} ${PRIZES[e.id].name} for $${t}. ${pick(['Pleasure doing business!', 'A fine trade!', 'Come again!'])}`;
        this.refresh();
        this.coinFrames = 24;
        say(ticker);
      }
      return;
    }
    if (pressed.b || pressed.start) {
      playSfx('back');
      return changeScene('hub');
    }
    if (!e) return;
    const m = pressedOrRepeating('down') - pressedOrRepeating('up');
    if (m) {
      this.selected = (this.selected + m + this.listing.length) % this.listing.length;
      playSfx('move');
      this.drawList();
      this.drawDetail();
      this.drawSellLine();
      say(
        `${PRIZES[this.listing[this.selected].id].name}, price ${price(this.listing[this.selected].id, this.listing[this.selected].g)}, ${this.copiesOf(this.listing[this.selected]) - 1} spare`,
      );
    }
    if (pressed.a) {
      if (this.copiesOf(e) > 1) {
        this.sellQuantity = 1;
        playSfx('ok');
        this.drawSellLine();
      } else playSfx('no');
    }
  },
  draw() {
    money(ppu.B, 0);
    if (this.coinFrames > 0) {
      this.coinFrames--;
      for (let i = 0; i < 5; i++)
        drawSprite(
          SPRITES.coin,
          128 + Math.sin(i * 2.3) * (24 - this.coinFrames),
          40 - (24 - this.coinFrames) + i * 5,
          6,
        );
    }
  },
});

// --- all thirty found ----------------------------------------------------------------------
SCENES.end = {
  enter() {
    playSong('hub');
    state.done = true;
    save();
    const sky = grad('#101040', '#e060a0', 0, 144);
    setPalette(ppu.bp, 7, ['#101040', '#080820', '#f8c840', '#ffffff']);
    ppu.hb = (y, cp) => {
      cp[28] = sky[y];
    };
    const p = new Picture(20, 5);
    for (let i = 0; i < 20; i++) p.set(randomInt(160), randomInt(40), 2);
    p.to(ppu.B, 0, 0);
    drawCentred(ppu.B, 2, 'ALL 30 FOUND!', 7, 1);
    drawCentred(ppu.B, 4, 'The shelf is full.');
    drawCentred(ppu.B, 14, `${state.plays} PLAYS  ${state.wins} WINS`, 7, 0);
    drawCentred(ppu.B, 15, `$${state.earned} EARNED`);
    drawCentred(ppu.B, 17, 'A:KEEP PLAYING');
    say('All thirty prizes found. The shelf is full.');
  },
  update() {
    if (sceneFrames > 60 && (pressed.a || pressed.start)) changeScene('hub');
  },
  draw() {
    for (let r = 0; r < 3; r++)
      for (let i = 0; i < 4; i++) {
        const q = PRIZES[(((sceneFrames / 192) | 0) * 4 + r * 10 + i * 3) % 30],
          x = (((r & 1 ? -sceneFrames : sceneFrames) / 2 + i * 48 + 1920) % 192) - 16;
        drawSprite(q.o, x, 44 + r * 22 - Math.abs(Math.sin(sceneFrames / 12 + i)) * 4, q.pal);
      }
  },
};

// --- main loop --------------------------------------------------------------------------------
// One frame: run the fade or the scene's logic, tick the market, then draw
function step() {
  if (transition) {
    const t = transition;
    t.t++;
    if (t.t <= 8) ppu.fade = -t.t / 8;
    if (t.t === 9) {
      enterScene(t.name, t.args);
    }
    if (t.t > 9) ppu.fade = -(1 - (t.t - 9) / 8);
    if (t.t >= 17) {
      ppu.fade = 0;
      transition = null;
    }
  } else scene.update();
  for (const k in held) if (held[k]) heldFrames[k]++;
  for (const k in pressed) pressed[k] = false;
  sceneFrames++;
  if (++marketTimer >= TICK) {
    marketTimer = 0;
    marketTick();
    if (scene === market) {
      market.refresh();
      playSfx('tick');
    }
  }
  if (shownCoins !== state.coins) {
    const d = state.coins - shownCoins;
    shownCoins += Math.sign(d) * Math.max(1, Math.abs(d) >> 3);
  }
  ppu.oam = [];
  scene.draw();
  push();
}
