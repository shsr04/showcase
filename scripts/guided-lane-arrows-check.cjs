#!/usr/bin/env node
'use strict';
// Note: A58: every arrow in each middle-lane half points the same way (right-hand: y<0 toward +s, y>0 toward -s); shader chevrons and painted stencils must agree.
// Note: evidence class Simulation verified (Node, headless ring); evaluates the generated chevron expression numerically and reads the generated stencil data. No browser.
// Note: a built-in mutant (the pre-Thread-013 expression) proves the detector fails on the old, opposite chevron direction.
const { loadRing } = require('./lib/ring-headless.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
const expectedDir = (y) => (y < 0 ? 1 : -1); // Note: right-hand traffic, matches the painted stencils of the research baseline.

const W = 0.01;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const GL = { ring_bnd: (x, lo, hi, w) => clamp01((x - lo) / w + 0.5) - clamp01((x - hi) / w + 0.5), step: (e, x) => (x < e ? 0 : 1), abs: Math.abs };
// Note: GLSL expression over a (arc coordinate, 30 m period), y (lane y) and w (AA width); evaluated with the helper functions above.
const compile = (expr) => new Function('ring_bnd', 'step', 'abs', 'a', 'y', 'w', 'return ' + expr + ';').bind(null, GL.ring_bnd, GL.step, GL.abs);

// Note: direction a chevron points at lane centre yc: apex at lateral offset 0 versus the arms at +-dy; apex ahead of the arms in +a means it points toward +s.
function chevronDirs(expr, yc) {
  const f = compile(expr), out = [];
  const apexAt = (y) => { let sum = 0, n = 0; for (let a = -15; a <= 15; a += 0.005) if (f(a, y, W) > 0.5) { sum += a; n++; } return n ? sum / n : NaN; };
  const apex = apexAt(yc);
  for (const dy of [-1.0, -0.6, -0.3, 0.3, 0.6, 1.0]) {
    const arm = apexAt(yc + dy);
    out.push({ dy, apex: +apex.toFixed(3), arm: +arm.toFixed(3), dir: Math.sign(apex - arm) });
  }
  return out;
}
const OLD_CHEV = 'ring_bnd(a - abs(y + 1.5) * 0.8, 0.0, 0.45, w) * step(abs(y + 1.5), 1.1) + ring_bnd(-a - abs(y - 1.5) * 0.8, 0.0, 0.45, w) * step(abs(y - 1.5), 1.1)';
const wrongHalves = (expr, halves) => halves.filter((h) => chevronDirs(expr, h.y).some((d) => d.dir !== expectedDir(h.y))).map((h) => h.y);

(async () => {
  const { H } = await loadRing({});
  const lane = H.ring.lane;
  ok('ring publishes lane data (halves, chevron expression, stencils)', !!(lane && lane.halves && lane.chevGlsl && lane.stencils), lane && Object.keys(lane));
  const halves = lane.halves;
  ok('two halves, one per sign of y', halves.length === 2 && halves.some((h) => h.y < 0) && halves.some((h) => h.y > 0), halves);
  ok('table directions follow the right-hand convention', halves.every((h) => h.dir === expectedDir(h.y)), halves);

  // ---- generated shader chevron
  for (const h of halves) {
    const ds = chevronDirs(lane.chevGlsl, h.y);
    ok(`chevron at y=${h.y}: every sample points toward ${expectedDir(h.y) > 0 ? '+s' : '-s'}`, ds.every((d) => d.dir === expectedDir(h.y)), ds);
  }
  // Note: the half selection is exclusive: outside a half the other half's chevron must not appear.
  const f = compile(lane.chevGlsl);
  ok('chevrons exist only inside their own half (|y - yc| < 1.1)', halves.every((h) => { let any = false; for (let a = -15; a <= 15; a += 0.05) if (f(a, h.y + 1.6, W) > 0.5 && Math.sign(h.y + 1.6) === Math.sign(h.y)) any = true; return !any; }), null);

  // ---- generated stencils
  const st = lane.stencils;
  ok('stencils generated in both halves', st.length > 0 && halves.every((h) => st.some((s) => s.y === h.y)), st.length);
  const badSt = st.filter((s) => Math.sign(s.arrowS - s.labelS) !== expectedDir(s.y));
  ok('every stencil arrow follows its label in the travel direction of its half', badSt.length === 0, badSt.slice(0, 3));

  // ---- chevrons and stencils agree per half
  ok('chevron direction equals stencil direction in each half', halves.every((h) => { const cd = chevronDirs(lane.chevGlsl, h.y).map((d) => d.dir), sd = st.filter((s) => s.y === h.y).map((s) => Math.sign(s.arrowS - s.labelS)); return cd.concat(sd).every((d) => d === cd[0]); }), null);

  // ---- mutant: the old chevron expression must be flagged in both halves
  const wrong = wrongHalves(OLD_CHEV, halves);
  ok('detector flags the old (pre-A58) chevron direction in both halves', wrong.length === 2, wrong);

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
