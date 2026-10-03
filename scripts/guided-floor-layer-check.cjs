#!/usr/bin/env node
'use strict';
// Note: RC19-rc-5 / V-033 / V-023 / V-045 (C-022 AC2, C-023): every route line and every floor-layer box (floor pad, hall stripe, threshold) must lie at or above the top of every box that covers it, so the floor paint is the visible surface.
// Note: data = ring box records (bx and split bxs calls, patched recorder) vs route line records (H.routes.lines); headless, no browser; evidence class Simulation verified (geometry).
// Note: usage: node scripts/guided-floor-layer-check.cjs [--json] [--mutate=plinth|skirt-nogap|no-vestibule-kit|vestibule-tiny|__list__]; exit 0 PASS, 1 FAIL (or MUTANT-KILLED), 2 broken, 3 MUTANT-SURVIVED.
const { loadRing } = require('./lib/ring-headless.cjs');
const { replaceOnce, runMutant } = require('./lib/mutate.cjs');

const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['plinth', 'skirt-nogap', 'no-vestibule-kit', 'vestibule-tiny'];
// Note: FLOOR_TOP = highest top of a floor-layer box (paint, pads, stripes); COVER_EPS = how far a cover top may rise above a line before it buries it.
const FLOOR_TOP = 0.05, COVER_EPS = 0.002, STEP = 0.5, PAD_SHARE = 0.5, MIN_BOXES = 2000, MIN_HALL_LINES = 10;

// Note: recorder in bx (every box) and in bxs (split calls only; one-chunk calls go through bx).
const BX_HEAD = 'function bx(mb, s, y, hs, hy, h0, h1, base) {';
const BX_REC = BX_HEAD + '\n    (globalThis.__boxes = globalThis.__boxes || []).push({ s0: s - hs, s1: s + hs, y0: y - hy, y1: y + hy, h0, h1, base: base === undefined ? BASE : base, wing: CUR_WING, lod: globalThis.__lodLvl > 0, n: 1 });';
const BXS_HEAD = 'function bxs(mb, s0, s1, y, hy, h0, h1, base = BASE) {';
const BXS_REC = BXS_HEAD + '\n    if (Math.ceil((s1 - s0) / 8 - 1e-6) > 1) (globalThis.__boxes = globalThis.__boxes || []).push({ s0, s1, y0: y - hy, y1: y + hy, h0, h1, base, wing: CUR_WING, lod: globalThis.__lodLvl > 0, n: 2 });';
// Note: far-LOD shells (lod() levels 1-2) are never drawn up close, so their boxes are tagged and ignored.
const LOD_HEAD = 'function lod(mask, s, fn) {';
const LOD_REC = LOD_HEAD + ' return lod__(mask, s, (m, l) => { globalThis.__lodLvl = l; try { return fn(m, l); } finally { globalThis.__lodLvl = -1; } }); }\n  function lod__(mask, s, fn) {';
// Note: mutant = the Thread 019 plinth: one slab over the whole wing footprint, 0 .. 0.18 m.
const SKIRT_ANCHOR = 'mt(mb, 0x4a5058, 0.7); plinthSkirt(mb, W, U0, U1, ya, yb);';
const OLD_PLINTH = 'mt(mb, 0x4a5058, 0.7); bxs(mb, S(U0) - 0.2, S(U1) + 0.2, (ya + yb) / 2, (yb - ya) / 2 + 0.2, 0, 0.18);';

// Note: raised walkable floors (grounds with h > 0, e.g. the telescope platform) are the visible surface over the pads below them.
const GROUNDS_HEAD = 'const dyn = [], grounds = [], placeAt = {}, wingInfo = {};';
// Note: mutant = a skirt laid across the door openings (a step over the threshold that buries the line into the facility).
const SKIRT_GAPS = 'run(s0, s1, gaps, (p, q) =>', SKIRT_NOGAP = 'run(s0, s1, [], (p, q) =>';
// Note: V-040/V-024: every deck wing gets at least one vestibule directory plate; mutant = the kit switched off.
const VEST_ON = 'if (deck) for (const sg of [-1, 1]) {\n      const du', VEST_OFF = 'if (false) for (const sg of [-1, 1]) {\n      const du';
// Note: legibility floor: a vestibule plate is at least VEST_MIN_H tall (px >= about 0.0136 m); mutant = 8 mm pixels.
const VEST_MIN_H = 0.15, VEST_PX = "'t+', str, Math.min(0.022, px),", VEST_TINY = "'t+', str, 0.008,";
function patch(f, src) {
  if (f !== '30-ring.js') return src;
  if (MUT === 'plinth') src = replaceOnce(src, SKIRT_ANCHOR, OLD_PLINTH, '30-ring.js');
  if (MUT === 'no-vestibule-kit') src = replaceOnce(src, VEST_ON, VEST_OFF, '30-ring.js');
  if (MUT === 'vestibule-tiny') src = replaceOnce(src, VEST_PX, VEST_TINY, '30-ring.js');
  if (MUT === 'skirt-nogap') src = replaceOnce(src, SKIRT_GAPS, SKIRT_NOGAP, '30-ring.js');
  src = replaceOnce(src, BX_HEAD, BX_REC, '30-ring.js');
  src = replaceOnce(src, LOD_HEAD, LOD_REC, '30-ring.js');
  src = replaceOnce(src, GROUNDS_HEAD, GROUNDS_HEAD + ' globalThis.__grounds = grounds;', '30-ring.js');
  return replaceOnce(src, BXS_HEAD, BXS_REC, '30-ring.js');
}

async function evaluate() {
  const { H, sandbox } = await loadRing({ patch, log: (m) => { if (process.env.FLOOR_VERBOSE) console.error('[headless] ' + m); } });
  const R = H.C.R_FLOOR, CIRC = 2 * Math.PI * R;
  const wrapD = (a, b) => ((((a - b) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2;
  const all = sandbox.__boxes || [], boxes = all.filter((b) => !b.lod), lines = (H.routes && H.routes.lines) || [];
  // Warning: a guard that saw nothing proves nothing.
  if (!all.some((b) => b.lod)) throw new Error('no far-LOD box tagged (lod() recorder not effective)');
  if (boxes.length < MIN_BOXES) throw new Error('only ' + boxes.length + ' ring boxes recorded (< ' + MIN_BOXES + ')');
  const hallLines = lines.filter((l) => l.kind === 'hall');
  if (hallLines.length < MIN_HALL_LINES) throw new Error('only ' + hallLines.length + ' hall route lines (< ' + MIN_HALL_LINES + ')');
  // Note: covers = boxes that stand on (or below) the floor layer and rise above it; bucketed by s for speed.
  const covers = boxes.filter((b) => b.h1 > FLOOR_TOP && b.h0 < FLOOR_TOP);
  const BK = 20, buckets = new Map();
  for (const b of covers) for (let k = Math.floor(b.s0 / BK); k <= Math.floor(b.s1 / BK); k++) { const key = ((k % Math.round(CIRC / BK)) + Math.round(CIRC / BK)) % Math.round(CIRC / BK); if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(b); }
  const nb = Math.round(CIRC / BK);
  // Note: the box burying point (s, y) at paint height h on floor radius base, or null.
  const burier = (s, y, h, base) => {
    const k = ((Math.floor(s / BK) % nb) + nb) % nb;
    for (const b of buckets.get(k) || []) {
      if (Math.abs(b.base - base) > 0.01 || b.h0 > h + 1e-4 || b.h1 <= h + COVER_EPS) continue;
      const ds0 = wrapD(s, b.s0), ds1 = wrapD(b.s1, s);
      if (ds0 >= -1e-6 && ds1 >= -1e-6 && y >= b.y0 - 1e-6 && y <= b.y1 + 1e-6) return b;
    }
    return null;
  };
  const tag = (b) => ({ wing: b.wing || '-', s: [+b.s0.toFixed(2), +b.s1.toFixed(2)], y: [+b.y0.toFixed(2), +b.y1.toFixed(2)], h: [+b.h0.toFixed(3), +b.h1.toFixed(3)] });
  // Note: route lines (every kind): every sample along the centre line must be visible
  const lineBad = [];
  let lineSamples = 0;
  for (const l of lines) {
    let n = 0, buried = 0, by = null;
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const [s0, y0] = l.pts[i], [s1, y1] = l.pts[i + 1], len = Math.hypot(s1 - s0, y1 - y0), m = Math.max(1, Math.ceil(len / STEP));
      for (let k = 0; k <= m; k++) { const t = k / m, b = burier(s0 + (s1 - s0) * t, y0 + (y1 - y0) * t, l.h, l.base); n++; if (b) { buried++; by = by || b; } }
    }
    lineSamples += n;
    if (buried) lineBad.push({ key: l.key, kind: l.kind, fn: l.fn, h: l.h, buried, of: n, by: tag(by) });
  }
  // Note: ring floor-layer boxes (pads, stripes, thresholds): at most PAD_SHARE of a 5x3 interior grid may be under a cover (walls and cabinets stand on pad edges)
  // Note: a pad sample counts only where the player can stand (outside every collider): paint under a bed, platform or cabinet is hidden by design.
  const obs = (H.ring.obstacles || []).filter((q) => (q.hMax || 0) > FLOOR_TOP);
  if (!obs.length) throw new Error('no ring obstacles to tell walkable floor from furniture');
  const raised = (sandbox.__grounds || []).filter((g) => g.h > FLOOR_TOP);
  const onRaised = (b, s, y) => raised.some((g) => Math.abs(g.h - b.h1) < 0.01 && wrapD(s, g.s0) >= 0 && wrapD(g.s1, s) >= 0 && y >= g.y0 && y <= g.y1);
  const blocked = (s, y, base) => obs.some((q) => Math.abs((q.rho0 === undefined ? R : q.rho0) - base) < 0.01 && (q.type === 'circle' ? Math.hypot(wrapD(s, q.s), y - q.y) <= q.r : Math.abs(wrapD(s, q.s)) <= q.hw + 1e-6 && Math.abs(y - q.y) <= q.hd + 1e-6));
  const floorBoxes = boxes.filter((b) => b.h0 <= 1e-4 && b.h1 <= FLOOR_TOP && (b.s1 - b.s0) * (b.y1 - b.y0) > 0.05);
  const padBad = [];
  for (const f of floorBoxes) {
    let n = 0, buried = 0, by = null;
    for (const a of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const c of [0.2, 0.5, 0.8]) { n++; const ss = f.s0 + (f.s1 - f.s0) * a, yy = f.y0 + (f.y1 - f.y0) * c, b = burier(ss, yy, f.h1, f.base); if (b && !blocked(ss, yy, f.base) && !onRaised(b, ss, yy)) { buried++; by = by || b; } }
    if (buried / n > PAD_SHARE) padBad.push(Object.assign(tag(f), { buried, of: n, by: tag(by) }));
  }
  const byWing = {};
  for (const p of padBad) byWing[p.wing] = (byWing[p.wing] || 0) + 1;
  const deckWings = (H.ring.canopies || []).map((c) => c.wing), vest = (H.ring.signs || []).filter((x) => x.site === 'vestibule-dir');
  if (deckWings.length < 10) throw new Error('only ' + deckWings.length + ' deck wings (canopies)');
  const vestMissing = deckWings.filter((w) => !vest.some((x) => x.wing === w)).concat(vest.filter((x) => !(x.h >= VEST_MIN_H)).map((x) => x.wing + ': plate ' + (x.h || 0).toFixed(3) + ' m tall'));
  return { vest: vest.length, vestMissing, boxes: boxes.length, covers: covers.length, lines: lines.length, hallLines: hallLines.length, lineSamples, lineBad, floorBoxes: floorBoxes.length, padBad, byWing };
}

function report(r) {
  const out = [];
  out.push('ring boxes ' + r.boxes + ' (covers ' + r.covers + '), route lines ' + r.lines + ' (hall ' + r.hallLines + '), line samples ' + r.lineSamples + ', floor-layer boxes ' + r.floorBoxes);
  out.push((r.lineBad.length ? 'FAIL' : 'PASS') + ' route lines visible (no box top above the paint): ' + r.lineBad.length + ' buried');
  for (const b of r.lineBad.slice(0, 8)) out.push('  ' + b.kind + ' ' + b.key + ' ' + b.fn + ' h ' + b.h + ': ' + b.buried + '/' + b.of + ' samples under ' + JSON.stringify(b.by));
  out.push((r.padBad.length ? 'FAIL' : 'PASS') + ' floor-layer boxes visible (<= ' + PAD_SHARE * 100 + '% under a cover): ' + r.padBad.length + ' buried ' + JSON.stringify(r.byWing));
  for (const b of r.padBad.slice(0, 8)) out.push('  ' + JSON.stringify(b));
  out.push((r.vestMissing.length ? 'FAIL' : 'PASS') + ' vestibule directory plates: ' + r.vest + ', deck wings without one: ' + JSON.stringify(r.vestMissing));
  return out;
}

async function main() {
  if (MUT) return runMutant(MUT, KNOWN, async () => { const r = await evaluate(); return { failed: r.lineBad.length + r.padBad.length + r.vestMissing.length, detail: r.lineBad.length + ' buried lines, ' + r.padBad.length + ' buried floor boxes, ' + r.vestMissing.length + ' deck wings without a vestibule plate' }; });
  const r = await evaluate();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); process.exit(r.lineBad.length + r.padBad.length + r.vestMissing.length ? 1 : 0); }
  for (const l of report(r)) console.log(l);
  const fail = r.lineBad.length + r.padBad.length + r.vestMissing.length > 0;
  console.log(fail ? 'FAIL: floor layer buried' : 'PASS: floor layer is the visible surface');
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('BROKEN: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e)); process.exit(2); });
