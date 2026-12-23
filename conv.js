// Builds the Game Boy Color data from the browser version.
//
// It loads web/art.js, engine.js and game.js with a stubbed-out browser, runs each scene, and
// captures what ends up on screen: tiles, maps, palettes and the per-scanline colour changes.
// Together with the sprites, font, lookup tables and music, these are written to gen/ as C.
//
// Usage: node conv.js [path to web/]
const fs = require('fs'),
  path = require('path'),
  W = process.argv[2] || path.join(__dirname, 'web'),
  OUT = path.join(__dirname, 'gen');

// --- load the browser game -----------------------------------------------
// Just enough of a browser for the scripts to run. Math.random is seeded so that builds are
// repeatable.
const el = () => ({
  textContent: '',
  getContext: () => ({
    createImageData: () => ({ data: { buffer: new ArrayBuffer(160 * 144 * 4) } }),
    putImageData() {},
  }),
});
globalThis.document = { getElementById: el, createElement: el };
globalThis.matchMedia = () => ({ matches: false });
globalThis.window = globalThis;
globalThis.localStorage = { setItem() {} };
let seed = 7;
Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const src = ['art.js', 'engine.js', 'game.js']
  .map(f => fs.readFileSync(path.join(W, f), 'utf8'))
  .join('\n');
const G = (0, eval)(
  src +
    '\n;({PRIZES,SETS,PRIZE_PALETTES,ART,SPRITES,ppu,SCENES,getState:()=>state,enterScene,glyph,addTile,resetPPU,upscale2x,bits,rgb15,mixColour,UI_COLOURS,SONGS,EFFECTS,noteToHz,CHORDS,baseOf,drawBox,RARITY_STARS,HOW_PAGES,BOOTHS})',
);
const {
    PRIZES,
    SETS,
    PRIZE_PALETTES,
    ART,
    ppu,
    SCENES,
    enterScene,
    glyph,
    upscale2x,
    bits,
    rgb15,
    mixColour,
    SONGS,
    EFFECTS,
    noteToHz,
    CHORDS,
    baseOf,
  } = G,
  state = G.getState();

// --- helpers -------------------------------------------------------------
// 64 pixels -> the hardware's 16-byte tile format (two bit planes)
const planes = px => {
  const o = [];
  for (let y = 0; y < 8; y++) {
    let a = 0,
      b = 0;
    for (let x = 0; x < 8; x++) {
      const c = px[y * 8 + x];
      a |= (c & 1) << (7 - x);
      b |= (c >> 1) << (7 - x);
    }
    o.push(a, b);
  }
  return o;
};

// Cut one 8x8 tile out of a wider image
const sub = (px, w, tx, ty) => {
  const o = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) o.push(px[(ty * 8 + y) * w + tx * 8 + x]);
  return o;
};
const files = {},
  H = ['#ifndef ASSETS_H', '#define ASSETS_H', '#include <gb/gb.h>', '#include <stdint.h>'];

// Add a C array to gen/as_<f>.c and declare it in assets.h
const arr = (f, name, data, type = 'uint8_t') => {
  files[f] ??= [];
  files[f].push(
    `const ${type} ${name}[${data.length}] = {\n${data.map((v, i) => v + (i % 24 === 23 ? ',\n' : ',')).join('')}\n};`,
  );
  H.push(`extern const ${type} ${name}[${data.length}];`);
};

// --- font ----------------------------------------------------------------
resetPPU();
const FT = [],
  key = new Map(),
  addF = id => {
    const k = [...ppu.bgT[id]].join('');
    if (!key.has(k)) key.set(k, FT.length);
    FT.push([...ppu.bgT[id]]);
  };
for (const [s, hi] of [
  [0, 122],
  [2, 122],
  [1, 90],
])
  for (let c = 32; c <= hi; c++) addF(glyph(String.fromCharCode(c), s));
G.drawBox(ppu.B, 0, 0, 3, 3);
for (const i of [0, 1, 2, 32, 34, 64, 65, 66]) addF(ppu.B.map[i]);
arr('font', 'font_tiles', FT.flatMap(planes));
console.log('font tiles', FT.length);

// --- sprites and prize tiles ----------------------------------------------
const obj = [],
  SPR = {};
const up = (px, w, out) => {
  const h = px.length / w;
  for (let r = 0; r < h; r += 16)
    for (let c = 0; c < w; c += 8)
      for (let k = 0; k < 2; k++) out.push(...planes(sub(px, w, c / 8, r / 8 + k)));
};
for (const k in ART) {
  SPR[k] = obj.length / 16;
  H.push(`#define SP_${k.toUpperCase()} ${SPR[k]}`);
  up(bits(ART[k][1], ART[k][0]), ART[k][0], obj);
}
H.push(`#define SP_BIG ${obj.length / 16}`);
arr('obj', 'obj_misc', obj);
console.log('misc sprite tiles', obj.length / 16);
const po = [];
PRIZES.forEach(p => up(p.px, 16, po));
arr('obj', 'obj_prize', po);
arr(
  'prize',
  'prize_bg',
  PRIZES.flatMap(p => [0, 1, 2, 3].flatMap(i => planes(sub(p.px, 16, i & 1, i >> 1)))),
);
arr(
  'big',
  'prize_big',
  PRIZES.flatMap(p => {
    const b = upscale2x(p.px, 16),
      o = [];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) o.push(...planes(sub(b, 32, x, y)));
    return o;
  }),
);

// --- screens -------------------------------------------------------------
const words = a => a.flatMap(v => [v & 255, v >> 8]);

// Run the scanline hook over a frame and encode the changes in the format lcd_isr() reads
// (see src/core.c). At most 8 colours can change per line; extras are moved a line earlier.
function events(force = []) {
  // [first line] then per event: jump offset, scx, scy, colours x (index,lo,hi), next line
  const cp = new Uint16Array(32),
    rows = [];
  cp.set(ppu.bp);
  let prev = null,
    base = null;
  for (let y = 0; y < 144; y++) {
    const r = { scx: 0, scy: 0 };
    if (ppu.hb) ppu.hb(y, cp, r);
    if (y === 0) {
      base = [...cp];
      rows.push({ y, r, ch: [] });
    } else {
      const ch = [];
      for (let i = 0; i < 32; i++) if (cp[i] !== prev[i]) ch.push([i, cp[i]]);
      rows.push({ y, r, ch });
    }
    prev = [...cp];
  }
  for (let y = 143; y > 1; y--)
    while (rows[y].ch.length > 8) {
      const k = rows[y].ch.findIndex(c => c[0] < 28);
      rows[y - 1].ch.push(rows[y].ch.splice(k < 0 ? 0 : k, 1)[0]);
    } // spill hidden palettes a line early
  const ev = rows
      .slice(1)
      .filter((q, i) => q.ch.length || force.includes(q.y) || q.r.scy !== rows[i].r.scy),
    out = [];
  ev.forEach((q, i) => {
    if (i === 0) out.push(q.y - 1);
    out.push((8 - q.ch.length) * 7, q.r.scx & 255, q.r.scy & 255);
    q.ch.forEach(([i, c]) => out.push(0x80 | (i * 2), c & 255, c >> 8));
    out.push(ev[i + 1] ? ev[i + 1].y - 1 : 255);
  });
  if (!out.length) out.push(255);
  return { base, out, scy: rows[0].r.scy };
}
const shared = {}; // art tiles per screen

// Capture the current screen. Font tiles are shared; anything else becomes this screen's art.
function screen(name, { w = 20, h = 18, layer = ppu.B, force = [], art = [], keep = null } = {}) {
  const map = [],
    at = [];
  const id = t => {
    const px = [...ppu.bgT[t]],
      k = px.join('');
    if (key.has(k)) return [key.get(k), 8];
    let i = art.findIndex(a => a.k === k);
    if (i < 0) {
      i = art.length;
      art.push({ k, px });
    }
    return [i, 0];
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * 32 + x,
        [t, b] = id(layer.map[i]);
      map.push(t ^ 128);
      at.push(layer.at[i] | b);
    }
  shared[name] = art;
  if (keep) return { map, at, art };
  const e = events(force);
  arr('scr_' + name, name + '_map', map);
  arr('scr_' + name, name + '_at', at);
  arr('scr_' + name, name + '_pal', words(e.base));
  arr('scr_' + name, name + '_ev', e.out);
  return { map, at, art };
}
const flush = name => {
  const a = shared[name];
  arr(
    'scr_' + name,
    name + '_tiles',
    a.flatMap(t => planes(t.px)),
  );
  H.push(`#define ${name.toUpperCase()}_N ${a.length}`);
  console.log(name, 'art tiles', a.length);
};
const changeScene = (n, ...a) => {
  enterScene(n, a);
};
// Each scene is entered with whatever state shows everything it can draw. Parts that change at
// run time are blanked out here and filled in by the C code.
changeScene('title');
screen('title', { w: 32, force: [112, 128] });
flush('title');
changeScene('how', true);
{
  SCENES.how.page = () => {};
  resetPPU();
  G.drawBox(ppu.B, 0, 0, 20, 18);
}
screen('how');
shared.how.length || shared.how.push({ px: Array(64).fill(0) });
flush('how');
{
  // The arcade is captured several times to get the locked cabinets and shelf stages
  const own = state.own;
  for (let i = 0; i < 30; i++) own[i] = 1;
  changeScene('hub');
  const pals = [0, 1, 2].map(i => [...ppu.bp.slice(i * 4, i * 4 + 4)]);
  const s = screen('hub', { w: 32, h: 14 });
  const patch = x => {
    const m = [],
      a = [];
    const q = screen('hub', { w: 32, h: 14, art: s.art, keep: 1 });
    for (let j = 0; j < 9; j++)
      for (let i = 0; i < 5; i++) {
        m.push(q.map[(j + 3) * 32 + x + i]);
        a.push(q.at[(j + 3) * 32 + x + i]);
      }
    return [m, a];
  };
  own.fill(0);
  changeScene('hub');
  const [lm, la] = patch(7);

  arr('scr_hub', 'hub_lock_map', lm);
  arr('scr_hub', 'hub_lock_at', la);
  const grey = [...ppu.bp.slice(4, 8)];
  const sm = [],
    order = [0, 2, 6, 10, 12, 16, 20, 22, 26];
  for (const n of [0, 3, 6, 9]) {
    own.fill(0);
    order.slice(0, n).forEach(i => (own[i] = 1));
    changeScene('hub');
    sm.push(...patch(19)[0]);
  }
  arr('scr_hub', 'hub_shelf_map', sm);
  arr('scr_hub', 'hub_grey', words(grey));
  flush('hub');
  own.fill(0);
}
for (let m = 0; m < 3; m++) {
  state.pits[m] = Array(10)
    .fill(0)
    .map(() => ({ id: 0, g: 0, tx: 1, ty: 20 }));
  const fl = SCENES.crane.redrawPit;
  changeScene('crane', m);
  for (let i = 7 * 32; i < 14 * 32; i++);
  screen('crane' + m, { h: 14 });
  flush('crane' + m);
  state.pits[m] = [];
}
changeScene('get', 0, 0, 0, false);
{
  const s = screen('win', { h: 11 });
}
flush('win');
arr(
  'home',
  'ray_pal',
  [0, 1, 2, 3, 4, 5, 6].flatMap(p => {
    const c = rgb15(PRIZE_PALETTES[p][1]);
    return words([mixColour(c, 0, 0.35), c, mixColour(c, 32767, 0.35)]);
  }),
);
state.own.fill(0);
state.gold.fill(0);
changeScene('shelf');
for (let i = 0; i < 10; i++);
{
  const P = PRIZES.map(p => p.px);
  PRIZES.forEach(p => (p.px = Array(256).fill(0)));
  changeScene('shelf');
  PRIZES.forEach((p, i) => (p.px = P[i]));
  for (const r of [0, 1])
    for (let x = 0; x < 20; x++) {
      ppu.B.map[r * 32 + x] = 0;
    }
}
screen('shelf', { h: 10 });
flush('shelf');
changeScene('market');
{
  for (let j = 0; j < 5; j++) for (let i = 0; i < 12; i++) ppu.B.map[(2 + j) * 32 + 1 + i] = 0;
  for (let y = 0; y < 18; y++)
    for (let x = 0; x < 20; x++)
      if (y > 7 || y === 0 || (x > 14 && x < 19 && y > 1 && y < 7)) {
        ppu.B.map[y * 32 + x] = 0;
        ppu.B.at[y * 32 + x] = 7;
      }
}
screen('market', { force: [136] });
shared.market.length || shared.market.push({ px: Array(64).fill(0) });
flush('market');
changeScene('end');
for (let y = 0; y < 18; y++)
  for (let x = 0; x < 20; x++) if (y > 4 || y === 2 || y === 4) ppu.B.map[y * 32 + x] = 0;
screen('end');
flush('end');

// Tables
// --- tables --------------------------------------------------------------
arr(
  'home',
  'obj_pal',
  words([
    ...PRIZE_PALETTES.flatMap(p => [0, ...p.map(rgb15)]),
    0,
    rgb15('#282838'),
    rgb15('#a0a8b8'),
    rgb15('#f8f8f8'),
  ]),
);
arr(
  'home',
  'prize_price',
  PRIZES.map(p => Math.round(baseOf(p.id))),
  'uint16_t',
);
arr(
  'home',
  'prize_pal',
  PRIZES.map(p => p.pal),
);
arr(
  'home',
  'prize_rar',
  PRIZES.map(p => p.rar),
);
files.home.push(
  `const char * const prize_name[30] = {${PRIZES.map(p => JSON.stringify(p.name))}};`,
);
H.push('extern const char * const prize_name[30];');
files.desc = [
  `const char prize_desc[60][19] = {${PRIZES.flatMap(p => p.d).map(s => JSON.stringify(s))}};`,
];
H.push('extern const char prize_desc[60][19];');
files.desc.push(
  `const char how_text[36][19] = {${G.HOW_PAGES.flatMap(h => [h[0], ...h.slice(2), '', '', ''].slice(0, 9)).map(s => JSON.stringify(s))}};`,
);
H.push('extern const char how_text[36][19];');
arr(
  'home',
  'exp_tab',
  Array.from({ length: 155 }, (_, i) => Math.round(Math.exp((i * 4 - 282) / 256) * 256)),
  'uint16_t',
);
arr(
  'home',
  'acc_tab',
  Array.from({ length: 144 }, (_, i) => Math.round(118 * (1 - Math.sqrt(i) / 12))),
);
arr(
  'home',
  'slip_tab',
  Array.from({ length: 174 }, (_, i) =>
    Math.round(256 * Math.min(0.97, Math.max(0.08, (i / 174) ** 1.4))),
  ),
);
arr(
  'home',
  'sin_tab',
  Array.from({ length: 64 }, (_, i) => Math.round(Math.sin((i / 32) * Math.PI) * 64)),
  'int8_t',
);

// --- music and effects ----------------------------------------------------
const reg = f => Math.max(0, Math.min(2047, Math.round(2048 - 131072 / f))),
  wreg = f => Math.max(0, Math.round(2048 - 65536 / f)),
  SEMITONES = { C: 0, 'C#': 1, D: 2, E: 4, F: 5, 'F#': 6, G: 7, A: 9, Bb: 10, B: 11 };
const DUTY = { 12: 0x00, 25: 0x40, 50: 0x80 };
Object.entries(SONGS).forEach(([n, s]) => {
  arr(
    'home',
    `sng_${n}_lead`,
    s.lead.map(x => (x === '.' ? 0 : x === '-' ? 1 : reg(noteToHz(x)))),
    'uint16_t',
  );
  arr(
    'home',
    `sng_${n}_arp`,
    s.ch.flatMap(c => [
      reg(noteToHz(CHORDS[c][1] + 4)),
      reg(noteToHz(CHORDS[c][2] + 4)),
      reg(noteToHz(CHORDS[c][0] + 5)),
    ]),
    'uint16_t',
  );
  arr(
    'home',
    `sng_${n}_bass`,
    s.ch.flatMap(c =>
      s.bass.map(k =>
        k < 0 ? 0 : wreg(noteToHz(CHORDS[c][k] + (SEMITONES[CHORDS[c][k]] < 5 ? 3 : 2))),
      ),
    ),
    'uint16_t',
  );
  arr(
    'home',
    `sng_${n}_hat`,
    [...s.hat].map(h => (h === 'x' ? 1 : h === 's' ? 2 : 0)),
  );
  H.push(
    `#define SNG_${n.toUpperCase()}_DUTY ${DUTY[s.w]}`,
    `#define SNG_${n.toUpperCase()}_LEN ${Math.round((30 / s.bpm) * 59.7275 * 16)}`,
  );
});
// Effects: rows of frame, kind (0 end, 1 tone, 2 noise), duty or poly, envelope, register lo, hi, slide per frame.
const fx = [],
  idx = [];
Object.entries(EFFECTS).forEach(([n, f], k) => {
  H.push(`#define FX_${n.toUpperCase()} ${k}`);
  idx.push(fx.length);
  let seq = [];
  if (typeof f[0] === 'string') {
    const e = n === 'lose' ? 0.13 : 0.085;
    f.forEach((x, i) => {
      if (x === '.' || x === '-') return;
      let l = 1;
      while (f[i + l] === '-') l++;
      seq.push(['50', x, i * e, e * l * 0.95, 0.5]);
    });
  } else seq = f;
  seq
    .slice()
    .sort((a, b) => a[2] - b[2])
    .forEach(([w, a, s, l, v, b]) => {
      const vol = Math.min(15, Math.round(v * 24)),
        pace = Math.max(1, Math.min(7, Math.round((l * 64) / vol))),
        fr = Math.round(s * 59.7),
        len = Math.max(1, Math.round(l * 59.7));
      if (w === 'n')
        fx.push(fr, 2, a > 1.5 ? 0x21 : a > 0.8 ? 0x33 : 0x55, (vol << 4) | pace, 0, 0, 0);
      else {
        const r = reg(noteToHz(a)),
          d = b ? Math.max(-127, Math.min(127, Math.round((reg(noteToHz(b)) - r) / len))) : 0;
        fx.push(fr, 1, DUTY[w], (vol << 4) | (b ? 0 : pace), r & 255, r >> 8, d & 255);
        if (b) fx.push(fr + len, 1, DUTY[w], 0x08, 0, 0, 0);
      }
    });
  const last = Math.max(...seq.map(s => s[2] + s[3]));
  fx.push(Math.round(last * 59.7) + 1, 0, 0, 0, 0, 0, 0);
});
arr('home', 'fx_data', fx);
arr('home', 'fx_at', idx, 'uint16_t');
arr(
  'home',
  'wave_ram',
  (() => {
    const s = Array.from({ length: 32 }, (_, i) => {
        const t = (i / 32) * 2 * Math.PI;
        return Math.sin(t) + 0.35 * Math.sin(2 * t) + 0.12 * Math.sin(3 * t);
      }),
      m = Math.max(...s.map(Math.abs));
    const q = s.map(v => Math.round((v / m + 1) * 7.5));
    return Array.from({ length: 16 }, (_, i) => (q[i * 2] << 4) | q[i * 2 + 1]);
  })(),
);

for (const f in files) {
  const bank = f !== 'home';
  if (bank) H.push(`BANKREF_EXTERN(as_${f})`);
  fs.writeFileSync(
    path.join(OUT, `as_${f}.c`),
    (bank ? '#pragma bank 255\n' : '') +
      '#include "assets.h"\n' +
      (bank ? `BANKREF(as_${f})\n` : '') +
      files[f].join('\n') +
      '\n',
  );
}
H.push('#endif');
fs.writeFileSync(path.join(OUT, 'assets.h'), H.join('\n') + '\n');
