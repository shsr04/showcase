#!/usr/bin/env node
'use strict';
// Note: RC20-rc-1/V-003 (C-023): no two wall() pieces of different materials share a visible face plane (side, top or bottom) over a common area (z-fight), e.g. trim rail and sill, window ledge, lintel.
// Note: evidence class Simulation verified (Node, headless ring; the check instruments wall() pieces and mt() materials in memory, no source change).
// Note: Usage: node scripts/guided-wall-coplanar-check.cjs [--mutate=rc20|flush-mullion|skin-ledge|lintel|v003]   (exit 1 on failure; a mutant must exit 1 with MUTANT-KILLED)
const { loadRing } = require('./lib/ring-headless.cjs');
const { replaceOnce, checkName, killed, survived } = require('./lib/mutate.cjs');

const MUTANT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
// Note: EPS_D = face depth tolerance (m); MIN_OV = least overlap in span and height that shows as a fight (m).
const EPS_D = 0.001, MIN_OV = 0.004;
const INSTR = [
  ['const mt = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => mb.setColor(PAL ? tone(col, emis) : col, rough).setMat(metal, emis, pat, Z | flags);',
    'const mt = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => { globalThis.__WMAT = col + "/" + rough + "/" + metal + "/" + pat; return mb.setColor(PAL ? tone(col, emis) : col, rough).setMat(metal, emis, pat, Z | flags); };'],
  ['      if (q - p < 0.005 || h1 - h0 < 0.005) return;\n      if (dir === \'s\') bxs(',
    '      if (q - p < 0.005 || h1 - h0 < 0.005) return;\n      (globalThis.__WALLP = globalThis.__WALLP || []).push({ dir, c: c + off, p, q, h0, h1, th, base: BASE, m: globalThis.__WMAT });\n      if (dir === \'s\') bxs('],
];
const MUTANTS = {
  // Note: rc20: the RC20-rc-1 state, sill at the trim-rail depth with skin and dado up to the glass.
  rc20: [['P(op.a, op.b, b0 - SILL_H, b0, t / 2 + SILL_PROUD);', 'P(op.a, op.b, b0 - SILL_H, b0, t / 2 + 0.02);'], ['skin(); P(op.a, op.b, hp, b0 - SILL_H); if (!hp) dado(op.a, op.b, b0 - SILL_H);', 'skin(); P(op.a, op.b, hp, b0); if (!hp) dado(op.a, op.b, b0);']],
  // Note: skin-ledge: skin and dado run up to the glass again (three tops in one ledge plane).
  'skin-ledge': [['skin(); P(op.a, op.b, hp, b0 - SILL_H); if (!hp) dado(op.a, op.b, b0 - SILL_H);', 'skin(); P(op.a, op.b, hp, b0); if (!hp) dado(op.a, op.b, b0);']],
  // Note: lintel: the skin above starts at the glass head again, under the head piece.
  lintel: [['hp = b1 + HEAD_H;', 'hp = b1;']],
  // Note: flush-mullion: mullions back at the dado-band depth, so the end mullions fight the neighbouring band.
  // Note: v003: the hall-visible Home Core pieces back in plain white (the V-003 state: block opposite C-09, corridor front, south-east block, transoms).
  v003: [['cwall(mb, -26.15, -25.85, -13, -4, 0, 3, BLUE, 52);', 'cwall(mb, -26.15, -25.85, -13, -4);'], ['cwall(mb, -26, -24, -4.15, -3.85, 0, 3, BLUE, 52);', 'cwall(mb, -26, -24, -4.15, -3.85);'],
    ['cwall(mb, 6, 8.5, -4.15, -3.85, 0, 3, BLUE, 52);', 'cwall(mb, 6, 8.5, -4.15, -3.85);'], ['cwall(mb, 39.85, 40.15, -12, -4, 0, 3, BLUE, 52); cwall(mb, 40, 54, -4.15, -3.85, 0, 3, BLUE, 52);', 'cwall(mb, 39.85, 40.15, -12, -4); cwall(mb, 40, 54, -4.15, -3.85);'],
    ['cwall(mb, 12.5, 16.5, -4.15, -3.85, 2.4, 3, BLUE, 52, false); cwall(mb, 18.5, 40, -4.15, -3.85, 2.4, 3, BLUE, 52, false);', 'cwall(mb, 12.5, 16.5, -4.15, -3.85, 2.4, 3, 0xe9ecee, 44, false); cwall(mb, 18.5, 40, -4.15, -3.85, 2.4, 3, 0xe9ecee, 44, false);']],
  'flush-mullion': [['p + 0.035, b0, b1, t / 2 + MULL_PROUD);', 'p + 0.035, b0, b1, t / 2 + 0.012);']],
};

(async () => {
  if (MUTANT) checkName(MUTANT, Object.keys(MUTANTS));
  let patchErr = null;
  const patch = (f, src) => {
    if (f !== '30-ring.js') return src;
    try {
      let s = INSTR.reduce((t, [a, b]) => replaceOnce(t, a, b, f), src);
      if (MUTANT) s = MUTANTS[MUTANT].reduce((t, [a, b]) => replaceOnce(t, a, b, f), s);
      return s;
    } catch (e) { patchErr = e; return src; }
  };
  const { H, sandbox } = await loadRing({ patch, log: () => {} });
  if (patchErr) throw patchErr;
  const pieces = sandbox.__WALLP || [];
  if (!pieces.length) { console.log('FAIL no wall pieces recorded (instrumentation broken)'); process.exit(1); }
  // Note: bucket by wall line (dir, base, plane c to 1 cm), then compare pieces of different materials with the same face depth.
  const lines = new Map();
  for (const w of pieces) { const k = w.dir + '|' + w.base.toFixed(2) + '|' + Math.round(w.c * 100); if (!lines.has(k)) lines.set(k, []); lines.get(k).push(w); }
  const fights = [];
  for (const list of lines.values()) {
    list.sort((a, b) => a.p - b.p);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].p < list[i].q - MIN_OV; j++) {
      const a = list[i], b = list[j];
      if (a.m === b.m || Math.abs(a.th - b.th) > EPS_D || Math.abs(a.c - b.c) > EPS_D) continue;
      const os = Math.min(a.q, b.q) - Math.max(a.p, b.p), oh = Math.min(a.h1, b.h1) - Math.max(a.h0, b.h0);
      if (os > MIN_OV && oh > MIN_OV) fights.push({ face: 'side', dir: a.dir, c: +a.c.toFixed(2), span: [+Math.max(a.p, b.p).toFixed(2), +Math.min(a.q, b.q).toFixed(2)], h: [+Math.max(a.h0, b.h0).toFixed(3), +Math.min(a.h1, b.h1).toFixed(3)], th: +a.th.toFixed(3), m: [a.m, b.m] });
    }
  }
  // Note: W2: pieces are full-depth boxes, so a top (or bottom) face at the same height as another piece's top (bottom) shares its plane over the common span; floor-level bottoms are hidden and skipped.
  const flats = [];
  // Note: a shared top (bottom) plane is hidden when a third piece at least as deep starts (ends) on it over the whole common span.
  const capped = (list, a, b, k) => { const lo = Math.max(a.p, b.p), hi = Math.min(a.q, b.q), h = a[k], th = Math.max(a.th, b.th); return list.some((c) => c !== a && c !== b && Math.abs((k === 'h1' ? c.h0 : c.h1) - h) < EPS_D && c.th >= th - 1e-6 && c.p <= lo + 1e-6 && c.q >= hi - 1e-6); };
  for (const list of lines.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].p < list[i].q - MIN_OV; j++) {
    const a = list[i], b = list[j];
    if (a.m === b.m || Math.abs(a.c - b.c) > EPS_D || Math.min(a.q, b.q) - Math.max(a.p, b.p) <= MIN_OV) continue;
    for (const k of ['h1', 'h0']) if (Math.abs(a[k] - b[k]) < EPS_D && !(k === 'h0' && a.h0 < 0.01) && !capped(list, a, b, k)) flats.push({ face: k === 'h1' ? 'top' : 'bottom', dir: a.dir, c: +a.c.toFixed(2), span: [+Math.max(a.p, b.p).toFixed(2), +Math.min(a.q, b.q).toFixed(2)], h: +a[k].toFixed(3), th: [+a.th.toFixed(3), +b.th.toFixed(3)], m: [a.m, b.m] });
  }
  fights.push(...flats);
  // Note: W3 (V-003): a Home Core wall piece the hall can see (it reaches the hall line |y| <= HALL_Y + 0.2 and no front piece on that line hides it) carries the hall tile of the end walls.
  const CW = H.ring.coreWallPieces || [], HALL_Y = 4, ref = CW.reduce((a, w) => (w.y0 < 0 && w.y1 > 0 ? w : a), null);
  const minAbsY = (w) => (w.y0 < 0 && w.y1 > 0 ? 0 : Math.min(Math.abs(w.y0), Math.abs(w.y1)));
  const front = CW.filter((w) => w.h0 === 0 && Math.min(Math.abs(w.y0), Math.abs(w.y1)) <= HALL_Y - 0.1 && Math.max(Math.abs(w.y0), Math.abs(w.y1)) >= HALL_Y + 0.1 && w.y1 - w.y0 < 0.5);
  const hidden = (w) => minAbsY(w) >= HALL_Y - 0.01 && front.some((f) => Math.sign(f.y0) === Math.sign(w.y0) && f.u0 <= w.u0 + 1e-6 && f.u1 >= w.u1 - 1e-6);
  const visible = (w) => front.includes(w) || (minAbsY(w) <= HALL_Y + 0.2 && !hidden(w));
  const plain = ref ? CW.filter((w) => visible(w) && (w.col !== ref.col || w.pat !== ref.pat)).map((w) => ({ u: [w.u0, w.u1], y: [w.y0, w.y1], h: [w.h0, w.h1], col: w.col.toString(16), pat: w.pat })) : [{ broken: 'no hall end wall' }];
  if (MUTANT) {
    if (!fights.length && !plain.length) survived(MUTANT);
    killed(MUTANT, 'coplanar ' + fights.length + ' plainHall ' + plain.length);
  }
  console.log('counts ' + JSON.stringify({ pieces: pieces.length, lines: lines.size, coreWalls: CW.length }));
  const side = fights.filter((f) => f.face === 'side');
  console.log((side.length ? 'FAIL' : 'PASS') + ' W1 no coplanar wall faces of different materials' + (side.length ? ' :: ' + side.length + ' ' + JSON.stringify(side.slice(0, 6)) : ''));
  console.log((flats.length ? 'FAIL' : 'PASS') + ' W2 no coplanar top/bottom faces of different materials (ledges, lintels)' + (flats.length ? ' :: ' + flats.length + ' ' + JSON.stringify(flats.slice(0, 6)) : ''));
  console.log((plain.length ? 'FAIL' : 'PASS') + ' W3 every hall-visible Home Core wall carries the hall tile' + (plain.length ? ' :: ' + plain.length + ' ' + JSON.stringify(plain.slice(0, 8)) : ''));
  process.exit(fights.length || plain.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
