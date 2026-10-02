#!/usr/bin/env node
'use strict';
// Note: A58: every arrow in each middle-lane half points the same way (right-hand: y<0 toward +s, y>0 toward -s); shader chevrons and painted stencils must agree.
// Note: evidence class Simulation verified (Node, headless ring); evaluates the generated chevron expression numerically and reads the generated stencil data. No browser.
// Note: built-in mutants prove each detector can fail: old chevron expression, reversed shader arc, flipped plate face, widened half bound.
const fs = require('node:fs');
const path = require('node:path');
const { loadRing, DIR } = require('./lib/ring-headless.cjs');
const RING_SRC = fs.readFileSync(path.join(DIR, '30-ring.js'), 'utf8');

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
// Note: RR-2 the shader line that defines the arc coordinate `a`: it must grow with the arc s (a = mod(sa, 30) - 15 and sa = theta * R, theta growing with +s).
function arcGrowth(src) {
  const iChev = src.indexOf('float chev = ${CHEV_GLSL}');
  const iA = src.lastIndexOf('float a = ', iChev);
  if (iChev < 0 || iA < 0) return { found: false };
  const aExpr = /float a = ([^;]+);/.exec(src.slice(iA))[1];
  const iSa = src.lastIndexOf('float sa = ', iA);
  const saExpr = /float sa = ([^;]+);/.exec(src.slice(iSa))[1];
  // Note: sa must be thetaOf(wp) * R_FLOOR (theta grows with +s, see growth of the cylinder tangent below); a is then evaluated numerically.
  const saPos = /^thetaOf\(wp\) \* R_FLOOR$/.test(saExpr.trim());
  const f = new Function('sa', 'mod', 'return ' + aExpr + ';');
  const mod = (x, y) => x - y * Math.floor(x / y);
  const step = 0.5;
  let min = Infinity;
  for (let sa = 1; sa < 29; sa += 1) { const d = f(sa + step, mod) - f(sa, mod); min = Math.min(min, d); }
  return { found: true, aExpr, saExpr, saPos, minGrowth: min };
}
const OLD_CHEV = 'ring_bnd(a - abs(y + 1.5) * 0.8, 0.0, 0.45, w) * step(abs(y + 1.5), 1.1) + ring_bnd(-a - abs(y - 1.5) * 0.8, 0.0, 0.45, w) * step(abs(y - 1.5), 1.1)';
const wrongHalves = (expr, halves) => halves.filter((h) => chevronDirs(expr, h.y).some((d) => d.dir !== expectedDir(h.y))).map((h) => h.y);

(async () => {
  const { H } = await loadRing({});
  const lane = H.ring.lane;
  ok('ring publishes lane data (halves, chevron expression, stencils)', !!(lane && lane.halves && lane.chevGlsl && lane.stencils), lane && Object.keys(lane));
  const halves = lane.halves;
  const st0 = (l) => l.stencils;
  ok('two halves, one per sign of y', halves.length === 2 && halves.some((h) => h.y < 0) && halves.some((h) => h.y > 0), halves);
  ok('table directions follow the right-hand convention', halves.every((h) => h.dir === expectedDir(h.y)), halves);

  // ---- generated shader chevron
  for (const h of halves) {
    const ds = chevronDirs(lane.chevGlsl, h.y);
    ok(`chevron at y=${h.y}: every sample points toward ${expectedDir(h.y) > 0 ? '+s' : '-s'}`, ds.every((d) => d.dir === expectedDir(h.y)), ds);
  }
  // Note: M-5 the half selection is exclusive: each half's own term must produce no chevron anywhere in the other half's range (centre +-1.1), sampled densely.
  ok('lane publishes one chevron term per half', Array.isArray(lane.chevTerms) && lane.chevTerms.length === halves.length, lane.chevTerms);
  const outsideHits = (terms, hs) => hs.flatMap((h, i) => hs.filter((o) => o !== h).map((o) => {
    const f = compile(terms[i]); let n = 0;
    for (let y = o.y - 1.1; y <= o.y + 1.1; y += 0.05) for (let a = -15; a <= 15; a += 0.1) if (f(a, y, W) > 0.5) n++;
    return { half: h.y, inOther: o.y, hits: n };
  })).filter((r) => r.hits > 0);
  ok('chevrons exist only inside their own half (zero hits across the other half)', outsideHits(lane.chevTerms, halves).length === 0, outsideHits(lane.chevTerms, halves));
  ok('the published terms joined are the shader expression', lane.chevTerms.every((t) => lane.chevGlsl.includes(t)), null);

  // ---- RR-2: the shader arc coordinate and the plate faces
  const arc = arcGrowth(RING_SRC);
  ok('shader arc coordinate a grows with s (a = ' + (arc.aExpr || '?') + ')', arc.found && arc.saPos && arc.minGrowth > 0, arc);
  const th = 0.7, p0 = H.geo.cyl(th, 0, 100), p1 = H.geo.cyl(th + 1e-4, 0, 100), tg = H.geo.tangent(p0);
  const fwd = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  ok('+s (growing theta) is the cylinder tangent direction used by the plates', H.v3.dot(tg, fwd) > 0, { tg, fwd });
  ok('stencil arrow glyph points along its half (plate matrix up vs +s)', st0(lane).every((x) => x.arrowDir === expectedDir(x.y)), st0(lane).filter((x) => x.arrowDir !== expectedDir(x.y)).slice(0, 3));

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

  // ---- mutants: each weak-check blind spot must be caught
  const mutOk = (name, caught, detail) => ok('mutant caught: ' + name, caught, detail);
  const revA = RING_SRC.replace('float a = mod(sa, 30.0) - 15.0;', 'float a = 15.0 - mod(sa, 30.0);');
  mutOk('reversed shader arc coordinate', revA !== RING_SRC && !(arcGrowth(revA).minGrowth > 0), arcGrowth(revA));
  const negSa = RING_SRC.replace('float sa = thetaOf(wp) * R_FLOOR;\n  float w = max', 'float sa = -thetaOf(wp) * R_FLOOR;\n  float w = max');
  mutOk('negated sa in the lane pattern', negSa !== RING_SRC && !arcGrowth(negSa).saPos, arcGrowth(negSa));
  const wide = lane.chevTerms.map((t) => t.replace('1.1)', '2.4)'));
  mutOk('chevron half bound widened into the other half (the y=-1.5 half too)', wide[0] !== lane.chevTerms[0] && outsideHits(wide, halves).length === 2, outsideHits(wide, halves));
  const flipped = await loadRing({ patch: (f, src) => (f === '30-ring.js' ? src.replace("{ y: -1.5, dir: 1, plate: 'floor+' }", "{ y: -1.5, dir: 1, plate: 'floor-' }") : src) });
  const fl = flipped.H.ring.lane.stencils;
  mutOk('flipped plate face on the y=-1.5 half', fl.length > 0 && fl.some((x) => x.arrowDir !== expectedDir(x.y)), fl.slice(0, 2));

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
