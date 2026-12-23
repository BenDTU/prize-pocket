// A small picture unit with handheld limits: 160x144, 8 background + 8 sprite palettes of
// 15-bit colour, 512 background tiles, 40 sprites, 10 sprites per scanline.
const c15 = h => {
  const n = parseInt(h.slice(1), 16);
  return ((n >> 19) & 31) | (((n >> 11) & 31) << 5) | (((n >> 3) & 31) << 10);
};
const mix15 = (a, b, t) => {
  let o = 0;
  for (let s = 0; s < 15; s += 5) {
    const x = (a >> s) & 31,
      y = (b >> s) & 31;
    o |= Math.round(x + (y - x) * t) << s;
  }
  return o;
};
const V = {
  bgT: Array.from({ length: 512 }, () => new Uint8Array(64)),
  obT: Array.from({ length: 256 }, () => new Uint8Array(64)),
  B: { map: new Uint16Array(1024), at: new Uint8Array(1024) },
  W: { map: new Uint16Array(1024), at: new Uint8Array(1024) },
  bp: new Uint16Array(32),
  op: new Uint16Array(32),
  scx: 0,
  scy: 0,
  wy: 144,
  oam: [],
  hb: null,
  fade: 0,
  maxLine: 0,
  maxOam: 0,
  nT: 1,
  cache: new Map(),
  nO: 0,
};
const lut = new Uint32Array(32768);
let lutFade = null;
function buildLut(f) {
  // f: -1 black .. 0 normal .. 1 white
  const to = f > 0 ? 255 : 0,
    t = Math.abs(f);
  for (let i = 0; i < 32768; i++) {
    const m = s => {
      const v = (((i >> s) & 31) * 255) / 31;
      return Math.round(v + (to - v) * t);
    };
    lut[i] = 0xff000000 | (m(10) << 16) | (m(5) << 8) | m(0);
  }
  lutFade = f;
}
const cv = document.getElementById('lcd'),
  cx = cv.getContext('2d'),
  img = cx.createImageData(160, 144),
  buf = new Uint32Array(img.data.buffer);
const cp = new Uint16Array(32),
  lineIdx = new Uint8Array(160),
  linePri = new Uint8Array(160);
function render() {
  if (lutFade !== V.fade) buildLut(V.fade);
  cp.set(V.bp);
  V.maxOam = Math.max(V.maxOam, V.oam.length);
  const oam = V.oam.slice(0, 40);
  for (let y = 0; y < 144; y++) {
    const reg = { scx: V.scx, scy: V.scy };
    if (V.hb) V.hb(y, cp, reg);
    const win = y >= V.wy,
      L = win ? V.W : V.B,
      sy = win ? y - V.wy : (y + reg.scy) & 255,
      sx0 = win ? 0 : reg.scx | 0;
    const row = (sy >> 3) * 32,
      fy = sy & 7,
      o = y * 160;
    for (let x = 0; x < 160; x++) {
      const sx = (x + sx0) & 255,
        m = row + (sx >> 3),
        a = L.at[m];
      const c = V.bgT[L.map[m]][(a & 64 ? 7 - fy : fy) * 8 + (a & 32 ? 7 - (sx & 7) : sx & 7)];
      lineIdx[x] = c;
      linePri[x] = a & 128;
      buf[o + x] = lut[cp[(a & 7) * 4 + c]];
    }
    let n = 0;
    const on = [];
    for (const s of oam)
      if (y >= s.y && y < s.y + 16) {
        n++;
        if (on.length < 10) on.push(s);
      }
    if (n > V.maxLine) V.maxLine = n;
    for (let i = on.length - 1; i >= 0; i--) {
      // earlier entries draw on top
      const s = on[i],
        r = y - s.y,
        t = V.obT[s.t + (r >> 3)];
      for (let k = 0; k < 8; k++) {
        const x = s.x + k;
        if (x < 0 || x > 159) continue;
        const c = t[(r & 7) * 8 + (s.f ? 7 - k : k)];
        if (c && !(linePri[x] && lineIdx[x])) buf[o + x] = lut[V.op[s.p * 4 + c]];
      }
    }
  }
  cx.putImageData(img, 0, 0);
}
// --- tiles -------------------------------------------------------------
function vreset() {
  V.nT = 1;
  V.cache.clear();
  V.bgT[0].fill(0);
  V.cache.set('0'.repeat(64), 0);
  for (const L of [V.B, V.W]) {
    L.map.fill(0);
    L.at.fill(7);
  }
  V.scx = V.scy = 0;
  V.wy = 144;
  V.hb = null;
  V.oam = [];
}
function tile(px) {
  const k = Array.prototype.join.call(px, '');
  let id = V.cache.get(k);
  if (id === undefined) {
    if (V.nT >= 512) throw Error('out of background tiles');
    id = V.nT++;
    V.bgT[id].set(px);
    V.cache.set(k, id);
  }
  return id;
}
const fixed = n => {
  const s = V.nT;
  V.nT += n;
  for (let i = s; i < V.nT; i++) V.bgT[i].fill(0);
  return s;
};
const put = (L, x, y, id, at = 7) => {
  const i = (y & 31) * 32 + (x & 31);
  L.map[i] = id;
  L.at[i] = at;
};
function glyph(ch, sty) {
  // 0 plain, 1 bold with shadow, 2 dim, 3 inverse
  const k = 'g' + sty + ch;
  let id = V.cache.get(k);
  if (id !== undefined) return id;
  const f = FONT[ch] || FONT['?'],
    p = new Uint8Array(64),
    on = (x, y) => x >= 0 && x < 5 && y >= 0 && y < 7 && (f[x] >> y) & 1;
  const bold = sty === 1;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const a = bold ? on(x, y) || on(x - 1, y) : on(x - 1, y);
      p[y * 8 + x] = a
        ? sty === 2
          ? 2
          : 3
        : bold && (on(x - 1, y - 1) || on(x - 2, y - 1))
          ? 1
          : sty === 3
            ? 2
            : 0;
    }
  id = tile(p);
  V.cache.set(k, id);
  return id;
}
const txt = (L, x, y, s, at = 7, sty = 0) => {
  [...String(s)].forEach((c, i) => put(L, x + i, y, glyph(c, sty), at));
};
const ctr = (L, y, s, at, sty) => txt(L, (20 - s.length) >> 1, y, s, at, sty);
const fillT = (L, x, y, w, h, id = 0, at = 7) => {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(L, x + i, y + j, id, at);
};
function box(L, x, y, w, h, at = 7) {
  const t = (ex, ey) => {
    const p = new Uint8Array(64);
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) {
        const a = ex < 0 ? i : ex > 0 ? 7 - i : 9,
          b = ey < 0 ? j : ey > 0 ? 7 - j : 9,
          d = Math.min(a, b);
        const cut = a + b < 3;
        p[j * 8 + i] = cut ? 1 : d === 0 || a + b === 3 ? 1 : d === 1 ? 3 : d === 2 ? 2 : 0;
      }
    return tile(p);
  };
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      put(L, x + i, y + j, t(i ? (i === w - 1 ? 1 : 0) : -1, j ? (j === h - 1 ? 1 : 0) : -1), at);
}
class Pic {
  // draw freely, then cut into deduplicated tiles with one palette each
  constructor(w, h, pal = 7) {
    this.w = w;
    this.h = h;
    this.W = w * 8;
    this.H = h * 8;
    this.p = new Uint8Array(w * h * 64);
    this.a = new Uint8Array(w * h).fill(pal);
  }
  set(x, y, c) {
    x |= 0;
    y |= 0;
    if (x >= 0 && y >= 0 && x < this.W && y < this.H) this.p[y * this.W + x] = c;
  }
  get(x, y) {
    return this.p[y * this.W + x];
  }
  rect(x, y, w, h, c) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
    return this;
  }
  frame(x, y, w, h, c) {
    this.rect(x, y, w, 1, c)
      .rect(x, y + h - 1, w, 1, c)
      .rect(x, y, 1, h, c)
      .rect(x + w - 1, y, 1, h, c);
    return this;
  }
  disc(x, y, r, c) {
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + r * 0.6) this.set(x + i, y + j, c);
    return this;
  }
  stamp(px, w, x, y, f = c => c) {
    px.forEach((c, i) => c && this.set(x + (i % w), y + ((i / w) | 0), f(c)));
    return this;
  }
  pal(x, y, w, h, a) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.a[(y + j) * this.w + x + i] = a;
    return this;
  }
  text(s, x, y, c, sh = 0) {
    [...s].forEach((ch, n) =>
      (FONT[ch] || FONT[' ']).forEach((b, i) => {
        for (let j = 0; j < 7; j++)
          if ((b >> j) & 1) {
            if (sh) this.set(x + n * 6 + i + 1, y + j + 1, sh);
          }
      }),
    );
    [...s].forEach((ch, n) =>
      (FONT[ch] || FONT[' ']).forEach((b, i) => {
        for (let j = 0; j < 7; j++) if ((b >> j) & 1) this.set(x + n * 6 + i, y + j, c);
      }),
    );
    return this;
  }
  cut(tx, ty) {
    const o = new Uint8Array(64);
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) o[j * 8 + i] = this.p[(ty * 8 + j) * this.W + tx * 8 + i];
    return o;
  }
  to(L, x, y) {
    for (let j = 0; j < this.h; j++)
      for (let i = 0; i < this.w; i++)
        put(L, x + i, y + j, tile(this.cut(i, j)), this.a[j * this.w + i]);
  }
}
// EPX scaling keeps curves smooth when art is shown at double size.
function scale2(px, w) {
  const h = px.length / w,
    o = new Array(w * h * 4),
    g = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : px[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = g(x, y),
        a = g(x, y - 1),
        b = g(x + 1, y),
        c = g(x - 1, y),
        d = g(x, y + 1),
        i = y * 2 * w * 2 + x * 2;
      o[i] = c === a && c !== d && a !== b ? a : p;
      o[i + 1] = a === b && a !== c && b !== d ? b : p;
      o[i + w * 2] = d === c && d !== b && c !== a ? c : p;
      o[i + w * 2 + 1] = b === d && b !== a && d !== c ? d : p;
    }
  return o;
}
// --- palettes and sprites ----------------------------------------------
const setP = (P, i, cols) =>
  cols.forEach((c, k) => {
    if (c) P[i * 4 + k] = typeof c === 'number' ? c : c15(c);
  });
const prizePals = bg => PP.forEach((p, i) => setP(V.bp, i, [bg, ...p]));
PP.forEach((p, i) => setP(V.op, i, ['#000000', ...p]));
setP(V.op, 7, ['#000000', '#282838', '#a0a8b8', '#f8f8f8']);
function upload(px, w, at) {
  // pixels -> 8x16 objects, returns first tile index
  const s = at ?? V.nO;
  if (at === undefined) V.nO += px.length / 64;
  if (V.nO > 256) throw Error('out of sprite tiles');
  const h = px.length / w;
  let n = s;
  for (let r = 0; r < h; r += 16)
    for (let c = 0; c < w; c += 8) {
      for (let j = 0; j < 16; j++)
        for (let i = 0; i < 8; i++) V.obT[n + (j >> 3)][(j & 7) * 8 + i] = px[(r + j) * w + c + i];
      n += 2;
    }
  return s;
}
const S = {};
for (const k in ART) {
  const px = bits(ART[k][1], ART[k][0]);
  S[k] = { t: upload(px, ART[k][0]), n: ART[k][0] / 8 };
}
PRIZES.forEach(p => (p.o = { t: upload(p.px, 16), n: 2 }));
S.big = { t: V.nO, n: 4 };
V.nO += 16;
function spr(s, x, y, p, f = false) {
  for (let i = 0; i < s.n; i++)
    V.oam.push({
      x: Math.round(x) + i * 8,
      y: Math.round(y),
      t: s.t + (f ? s.n - 1 - i : i) * 2,
      p,
      f,
    });
}
function bigSpr(x, y, p) {
  for (let i = 0; i < 8; i++)
    V.oam.push({ x: x + (i % 4) * 8, y: y + (i >> 2) * 16, t: S.big.t + i * 2, p, f: false });
}
const loadBig = id => upload(scale2(PRIZES[id].px, 16), 32, S.big.t);

// --- sound: two pulses, a wave channel and noise -------------------------
const A = { ctx: null, next: 0, step: 0, song: null, music: true, sfx: true };
function audioOn() {
  if (A.ctx) {
    if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
    return;
  }
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  try {
    A.ctx = new C();
  } catch {
    return;
  }
  const c = A.ctx,
    N = 32;
  A.out = c.createGain();
  A.out.gain.value = 0.32;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 9000;
  A.out.connect(lp).connect(c.destination);
  A.mus = c.createGain();
  A.mus.connect(A.out);
  A.fx = c.createGain();
  A.fx.connect(A.out);
  const pulse = d => {
    const re = new Float32Array(N),
      im = new Float32Array(N);
    for (let n = 1; n < N; n++) {
      re[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * d) * Math.cos(n * Math.PI * d);
      im[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * d) ** 2;
    }
    return c.createPeriodicWave(re, im);
  };
  A.w = { 12: pulse(0.125), 25: pulse(0.25), 50: pulse(0.5) };
  const re = new Float32Array(8),
    im = new Float32Array([0, 1, 0.35, 0.12, 0, 0.05, 0, 0]);
  A.w.wave = c.createPeriodicWave(re, im);
  const b = c.createBuffer(1, 32768, 44100),
    d = b.getChannelData(0);
  let r = 0x7fff; // 15-bit shift register
  for (let i = 0; i < d.length; i++) {
    if (i % 3 === 0) {
      const x = (r ^ (r >> 1)) & 1;
      r = (r >> 1) | (x << 14);
    }
    d[i] = r & 1 ? 0.6 : -0.6;
  }
  A.nb = b;
  A.next = c.currentTime + 0.1;
}
const NN = {
  C: 0,
  'C#': 1,
  D: 2,
  'D#': 3,
  E: 4,
  F: 5,
  'F#': 6,
  G: 7,
  'G#': 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};
const hz = n => {
  if (typeof n === 'number') return n;
  const m = /^([A-G][#b]?)(\d)$/.exec(n);
  return 440 * 2 ** ((NN[m[1]] - 9) / 12 + +m[2] - 4);
};
function env(g, t, v, len) {
  // stepped volume, 15 levels
  const n = 6;
  for (let i = 0; i < n; i++)
    g.gain.setValueAtTime(Math.round(v * (1 - (i / n) * 0.8) * 15) / 15, t + (len * i) / n);
  g.gain.setValueAtTime(0, t + len);
}
function tone(bus, w, f, t, len, v, f2) {
  const o = A.ctx.createOscillator(),
    g = A.ctx.createGain();
  o.setPeriodicWave(A.w[w]);
  o.frequency.setValueAtTime(hz(f), t);
  if (f2) o.frequency.linearRampToValueAtTime(hz(f2), t + len);
  env(g, t, v, len);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + len + 0.02);
}
function hiss(bus, t, len, v, rate) {
  const s = A.ctx.createBufferSource(),
    g = A.ctx.createGain();
  s.buffer = A.nb;
  s.loop = true;
  s.playbackRate.value = rate;
  env(g, t, v, len);
  s.connect(g).connect(bus);
  s.start(t);
  s.stop(t + len + 0.02);
}
const CH = {
  C: ['C', 'E', 'G'],
  Am: ['A', 'C', 'E'],
  F: ['F', 'A', 'C'],
  G: ['G', 'B', 'D'],
  Em: ['E', 'G', 'B'],
  Dm: ['D', 'F', 'A'],
  A: ['A', 'C#', 'E'],
  D7: ['D', 'F#', 'C'],
  Gm: ['G', 'Bb', 'D'],
  C7: ['C', 'E', 'Bb'],
  FM: ['F', 'A', 'E'],
};
const SONGS = {
  hub: {
    bpm: 138,
    w: 25,
    ch: 'C Am F G C Em F G',
    bass: [0, -1, 2, -1, 0, -1, 2, 0],
    hat: 'x.s.xxs.',
    lead: `E5 . G5 E5 . C5 D5 E5 . A4 C5 E5 . D5 C5 . F5 . A5 F5 . C5 D5 F5 E5 D5 . B4 G4 . A4 B4 E5 . G5 C6 . G5 E5 G5 B5 . G5 E5 . B4 D5 E5 F5 E5 D5 C5 A4 C5 D5 F5 E5 . D5 . G5 - . .`,
  },
  crane: {
    bpm: 156,
    w: 12,
    ch: 'Dm G C A Dm G C A',
    bass: [0, 0, -1, 0, 2, -1, 0, 1],
    hat: 'xxs.xxsx',
    lead: `D5 F5 A5 . G5 F5 . D5 B4 D5 G5 . F5 D5 . B4 C5 E5 G5 . E5 . C5 E5 C#5 E5 A5 . G5 E5 C#5 . A5 . F5 D5 . F5 A5 . G5 . F5 D5 . B4 D5 . E5 F5 G5 E5 C5 . G4 . A4 C#5 E5 . A5 - . .`,
  },
  market: {
    bpm: 112,
    w: 50,
    ch: 'FM D7 Gm C7 FM D7 Gm C7',
    bass: [0, -1, -1, 2, 0, -1, 2, -1],
    hat: 'x.xs..xs',
    lead: `A4 . C5 . E5 - D5 C5 . A4 . F#4 . A4 C5 . Bb4 . D5 . F5 - E5 D5 . Bb4 . G4 . E4 G4 . A4 C5 . F5 . E5 . C5 D5 . C5 . A4 . F#4 A4 G4 . Bb4 D5 . C5 Bb4 . C5 - - . E4 G4 Bb4 .`,
  },
};
for (const s of Object.values(SONGS)) {
  s.lead = s.lead.split(' ');
  s.ch = s.ch.split(' ');
  if (s.lead.length !== 64) console.warn('song length', s.lead.length);
}
function song(n) {
  if (A.song !== SONGS[n]) {
    A.song = SONGS[n] || null;
    A.step = 0;
    if (A.ctx) A.next = A.ctx.currentTime + 0.08;
  }
}
function music() {
  if (!A.ctx || A.ctx.state !== 'running') return;
  const s = A.song,
    now = A.ctx.currentTime;
  if (!s || !A.music) {
    A.next = now + 0.05;
    return;
  }
  if (A.next < now - 0.3) A.next = now + 0.05;
  while (A.next < now + 0.12) {
    const e = 30 / s.bpm,
      i = A.step % 64,
      t = A.next,
      c = CH[s.ch[i >> 3]],
      k = i & 7,
      n = s.lead[i];
    if (n !== '.' && n !== '-') {
      let l = 1;
      while (s.lead[(i + l) % 64] === '-') l++;
      tone(A.mus, s.w, n, t, e * l * 0.9, 0.3);
    }
    if (k & 1) {
      tone(A.mus, 25, c[1] + 4, t, e * 0.22, 0.13);
      tone(A.mus, 25, c[2] + 4, t + e * 0.25, e * 0.22, 0.13);
      tone(A.mus, 25, c[0] + 5, t + e * 0.5, e * 0.3, 0.13);
    }
    if (s.bass[k] >= 0)
      tone(A.mus, 'wave', c[s.bass[k]] + (NN[c[s.bass[k]]] < 5 ? 3 : 2), t, e * 0.85, 0.6);
    const h = s.hat[k];
    if (h === 'x') hiss(A.mus, t, 0.03, 0.12, 2);
    if (h === 's') hiss(A.mus, t, 0.09, 0.25, 0.8);
    A.step++;
    A.next += e;
  }
}
// Each effect: [wave, note, start, length, volume, slide-to]
const FX = {
  move: [['50', 'E5', 0, 0.04, 0.25]],
  ok: [
    ['50', 'G5', 0, 0.05, 0.35],
    ['50', 'C6', 0.05, 0.09, 0.35],
  ],
  back: [
    ['50', 'G4', 0, 0.05, 0.3],
    ['50', 'D4', 0.05, 0.07, 0.3],
  ],
  no: [
    ['12', 'D3', 0, 0.09, 0.5],
    ['12', 'C#3', 0.1, 0.14, 0.5],
  ],
  coin: [
    ['50', 'B5', 0, 0.06, 0.4],
    ['50', 'E6', 0.06, 0.22, 0.4],
  ],
  drop: [['25', 900, 0, 0.5, 0.25, 300]],
  grab: [
    ['n', 1, 0, 0.06, 0.5],
    ['12', 'C4', 0, 0.05, 0.5],
  ],
  perfect: [
    ['n', 1, 0, 0.06, 0.5],
    ['50', 'E6', 0.04, 0.06, 0.4],
    ['50', 'A6', 0.1, 0.16, 0.4],
  ],
  slip: [
    ['25', 700, 0, 0.3, 0.4, 120],
    ['n', 0.4, 0.28, 0.1, 0.5],
  ],
  thud: [['n', 0.35, 0, 0.12, 0.5]],
  tick: [['12', 'A5', 0, 0.02, 0.2]],
  time: [['50', 'A5', 0, 0.06, 0.35]],
  sell: [
    ['n', 2, 0, 0.04, 0.4],
    ['50', 'E5', 0.03, 0.05, 0.4],
    ['50', 'G5', 0.08, 0.05, 0.4],
    ['50', 'C6', 0.13, 0.05, 0.4],
    ['50', 'G6', 0.18, 0.2, 0.4],
  ],
  news: [
    ['25', 'C5', 0, 0.07, 0.3],
    ['25', 'C5', 0.1, 0.07, 0.3],
    ['25', 'G5', 0.2, 0.15, 0.3],
  ],
  creak: [['12', 180, 0, 0.08, 0.25, 140]],
  win: 'G4 C5 E5 G5 . E5 G5 -'.split(' '),
  epic: 'C5 E5 G5 C6 . G5 C6 E6 . C6 E6 G6 - - -'.split(' '),
  lose: 'E4 D#4 D4 C#4 - -'.split(' '),
};
function sfx(n) {
  if (!A.ctx || !A.sfx || A.ctx.state !== 'running') return;
  const f = FX[n],
    t = A.ctx.currentTime + 0.005;
  if (typeof f[0] === 'string') {
    const e = n === 'lose' ? 0.13 : 0.085;
    f.forEach((x, i) => {
      if (x === '.' || x === '-') return;
      let l = 1;
      while (f[i + l] === '-') l++;
      tone(A.fx, '50', x, t + i * e, e * l * 0.95, 0.4);
      if (n !== 'lose') tone(A.fx, '25', hz(x) * 0.75, t + i * e, e * l * 0.95, 0.2);
    });
    return;
  }
  for (const [w, a, s, l, v, b] of f)
    w === 'n' ? hiss(A.fx, t + s, l, v, a) : tone(A.fx, w, a, t + s, l, v, b);
}
