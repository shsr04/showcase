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
  const f = new Function('sa', 'bph', 'mod', 'return ' + aExpr + ';');
  const mod = (x, y) => x - y * Math.floor(x / y);
  const step = 0.5;
  let min = Infinity, travel = true;
  for (let sa = 1; sa < 29; sa += 1) { const d = f(sa + step, 0, mod) - f(sa, 0, mod); min = Math.min(min, d); }
  // Note: G15.10 the pattern travels with the belt phase: a(sa + d, bph + d) = a(sa, bph), so a growing phase moves the chevrons toward +s.
  for (const [sa, bph, d] of [[3, 0, 5], [10, 7, 2.5], [20, 22, 9]]) if (Math.abs(f(sa + d, bph + d, mod) - f(sa, bph, mod)) > 1e-9) travel = false;
  return { found: true, aExpr, saExpr, saPos, minGrowth: min, travel };
}
// Note: F-routes-13 the drawn glyph: decode the 5x7 bitmap rows of a glyph from the font table of a ring source (rows are base-32 digits, MSB = left column).
function glyphRows(src, ch) {
  const m = new RegExp("'" + ch + "': '([0-9a-v]{7})'").exec(src);
  return m ? [...m[1]].map((c) => parseInt(c, 32)) : null;
}
const ink = (row) => [0, 1, 2, 3, 4].filter((c) => row & (16 >> c)).length;
// Note: an up arrow has its tip (one pixel, centre column) in row 0, a head widening below it and a one-pixel shaft in the last row; a down arrow is the vertical mirror.
function glyphTipUp(rows) { return !!rows && rows.length === 7 && rows[0] === 4 && ink(rows[1]) > 1 && ink(rows[2]) > ink(rows[0]) && ink(rows[6]) === 1; }
// Note: the character the stencil builder writes at the arrow position (text(mb, 'X', am, ...)); the matrix in arrowDir assumes its tip points up.
const stencilArrowChar = (src) => { const m = /text\(mb, '(.)', am, /.exec(src); return m ? m[1] : null; };
const arrowGlyphOk = (src) => { const ch = stencilArrowChar(src); const up = ch ? glyphRows(src, ch) : null; const dn = glyphRows(src, '↓'); return { ch, up, tipUp: glyphTipUp(up), mirror: !!up && !!dn && up.every((r, i) => r === dn[6 - i]) }; };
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
  ok('chevron arc coordinate travels with the belt phase (a depends on sa - bph)', arc.found && arc.travel, arc);
  const th = 0.7, p0 = H.geo.cyl(th, 0, 100), p1 = H.geo.cyl(th + 1e-4, 0, 100), tg = H.geo.tangent(p0);
  const fwd = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  ok('+s (growing theta) is the cylinder tangent direction used by the plates', H.v3.dot(tg, fwd) > 0, { tg, fwd });
  ok('stencil arrow glyph points along its half (plate matrix up vs +s)', st0(lane).every((x) => x.arrowDir === expectedDir(x.y)), st0(lane).filter((x) => x.arrowDir !== expectedDir(x.y)).slice(0, 3));

  // ---- generated stencils
  const st = lane.stencils;
  ok('stencils generated in both halves', st.length > 0 && halves.every((h) => st.some((s) => s.y === h.y)), st.length);
  const badSt = st.filter((s) => Math.sign(s.arrowS - s.labelS) !== expectedDir(s.y));
  ok('every stencil arrow follows its label in the travel direction of its half', badSt.length === 0, badSt.slice(0, 3));

  // ---- F-routes-13: glyph bitmap and label per half
  const gl = arrowGlyphOk(RING_SRC);
  ok('stencil arrow glyph bitmap has its tip up (the matrix check above assumes it)', gl.ch === '↑' && gl.tipUp && gl.mirror, gl);
  const Cc = H.C, SPL = (2 * Math.PI / 6) * Cc.R_FLOOR, labels = Cc.SPOKE_LABELS;
  const labelWrong = (stencils) => stencils.filter((x) => { const k = Math.floor(x.labelS / SPL), n = labels.length; return x.arrowDir > 0 ? x.label !== 'SPOKE ' + labels[(k + 1) % n] : !x.label.endsWith('SPOKE ' + labels[k % n]); });
  ok('forward half names the spoke ahead, back half the spoke behind (label per half)', st.length > 0 && labelWrong(st).length === 0 && st.some((x) => x.arrowDir > 0) && st.some((x) => x.arrowDir < 0), labelWrong(st).slice(0, 3));

  // ---- chevrons and stencils agree per half
  ok('chevron direction equals stencil direction in each half', halves.every((h) => { const cd = chevronDirs(lane.chevGlsl, h.y).map((d) => d.dir), sd = st.filter((s) => s.y === h.y).map((s) => Math.sign(s.arrowS - s.labelS)); return cd.concat(sd).every((d) => d === cd[0]); }), null);

  // ---- mutant: the old chevron expression must be flagged in both halves
  const wrong = wrongHalves(OLD_CHEV, halves);
  ok('detector flags the old (pre-A58) chevron direction in both halves', wrong.length === 2, wrong);

  // ---- mutants: each weak-check blind spot must be caught
  const mutOk = (name, caught, detail) => ok('mutant caught: ' + name, caught, detail);
  const revA = RING_SRC.replace('float a = mod(sa - bph, 30.0) - 15.0;', 'float a = 15.0 - mod(sa - bph, 30.0);');
  mutOk('reversed shader arc coordinate', revA !== RING_SRC && !(arcGrowth(revA).minGrowth > 0), arcGrowth(revA));
  const negSa = RING_SRC.replace('float sa = thetaOf(wp) * R_FLOOR;\n  float w = max', 'float sa = -thetaOf(wp) * R_FLOOR;\n  float w = max');
  mutOk('negated sa in the lane pattern', negSa !== RING_SRC && !arcGrowth(negSa).saPos, arcGrowth(negSa));
  const wide = lane.chevTerms.map((t) => t.replace('1.1)', '2.4)'));
  mutOk('chevron half bound widened into the other half (the y=-1.5 half too)', wide[0] !== lane.chevTerms[0] && outsideHits(wide, halves).length === 2, outsideHits(wide, halves));
  const flipped = await loadRing({ patch: (f, src) => (f === '00-namespace.js' ? src.replace("{ y: -1.5, dir: 1, plate: 'floor+' }", "{ y: -1.5, dir: 1, plate: 'floor-' }") : src) });
  const fl = flipped.H.ring.lane.stencils;
  mutOk('flipped plate face on the y=-1.5 half', fl.length > 0 && fl.some((x) => x.arrowDir !== expectedDir(x.y)), fl.slice(0, 2));

  // Note: F-routes-13 mutants: glyph bitmap flipped, forward/back label swapped, arrow char switched; each used to pass the check.
  const glyphFlip = RING_SRC.replace("'↑': '4el4444'", "'↑': '4444le4'");
  mutOk('flipped arrow glyph bitmap', glyphFlip !== RING_SRC && !arrowGlyphOk(glyphFlip).tipUp, arrowGlyphOk(glyphFlip));
  const charFlip = RING_SRC.replace("text(mb, '↑', am, ", "text(mb, '↓', am, ");
  mutOk('arrow character switched to the down arrow', charFlip !== RING_SRC && arrowGlyphOk(charFlip).ch !== '↑', arrowGlyphOk(charFlip));
  const swapped = await loadRing({ patch: (f, src) => (f === '30-ring.js' ? src.replace('[[LANE_HALVES[0], fwd], [LANE_HALVES[1], back]]', '[[LANE_HALVES[0], back], [LANE_HALVES[1], fwd]]') : src) });
  mutOk('forward and back labels swapped between the halves', swapped.H.ring.lane.stencils.length > 0 && labelWrong(swapped.H.ring.lane.stencils).length > 0, swapped.H.ring.lane.stencils.slice(0, 2));

  // ---- G15.1/G15.10 (belts 9c): one lane table, lamp dashes inward, shader unit lookup equals C.BELTS, phase travels with the belt
  const LN = Cc.LANE, rows = Cc.BELTS;
  ok('LANE_HALVES is C.LANE.halves (single source for shader, stencils, belts, routes)', halves === LN.halves && !/\{ y: -1\.5, dir:/.test(RING_SRC), null);
  ok('lamp dashes sit at 3.20-3.35 m, inside the route-line bundle (E-037)', Math.abs(lane.lamp[0] - 3.2) < 1e-9 && Math.abs(lane.lamp[1] - 3.35) < 1e-9 && lane.lamp[1] <= LN.bundle.inner && lane.lamp[0] >= LN.edge[1], lane.lamp);
  ok('shader lamp strip uses the published dash bounds, amber edge the lane edge', /float lamp = ring_bnd\(ay, 3\.20, 3\.35, w\)/.test(lane.pattern) && /ring_bnd\(ay, 3\.00, 3\.20, w\)/.test(lane.pattern), lane.pattern.match(/float lamp = [^;]+;/));
  // Note: the generated GLSL lookup is evaluated numerically (bspan, bu, bin lines) and must equal both the JS mirror and the C.BELTS rows.
  const SPK = (2 * Math.PI / 6) * Cc.R_FLOOR, mod = (x, y) => x - y * Math.floor(x / y);
  const glslIdx = (idxSrc) => {
    const body = idxSrc.split('\n').filter((l) => /^\s*(int bspan|int bu|float bin)/.test(l)).join('\n').replace(/\bint (\w+) =/g, 'const $1 =').replace(/\bfloat (\w+) =/g, 'const $1 =').replace(/\bint\(/g, 'Math.trunc(').replace(/\bfloor\(/g, 'Math.floor(').replace(/\bclamp\(/g, 'clampf(');
    const f = new Function('sa', 'ms', 'y', 'RING_SPK', 'step', 'clampf', body + '; return { bu, bin };');
    return (sa, y) => f(sa, mod(sa, SPK), y, SPK, (e, x) => (x < e ? 0 : 1), (v, lo, hi) => Math.min(hi, Math.max(lo, v)));
  };
  const look = glslIdx(lane.idxGlsl);
  const probe = (r) => [r.s0 + 0.01, r.mid, r.s1 - 0.01].map((sv) => [sv, r.y]);
  const wrongJs = [], wrongGl = [];
  for (const r of rows) for (const [sv, yv] of probe(r)) {
    if (lane.unitAt(sv, yv) !== r.n) wrongJs.push({ id: r.id, sv: +sv.toFixed(2), got: lane.unitAt(sv, yv) });
    const g = look(sv, yv); if (g.bu !== r.n || g.bin !== 1) wrongGl.push({ id: r.id, sv: +sv.toFixed(2), got: g });
  }
  ok('C.BELTS: ' + rows.length + ' units, row n is the row index', rows.length > 0 && rows.every((r, i) => r.n === i), rows.length);
  ok('JS unit lookup returns the C.BELTS row at the start, middle and end of every unit', wrongJs.length === 0, wrongJs.slice(0, 3));
  ok('shader unit lookup (generated GLSL, evaluated) returns the C.BELTS row everywhere in every unit', wrongGl.length === 0, wrongGl.slice(0, 3));
  const outside = rows.flatMap((r) => (r.spokeEnd[0] ? [[r.s0 - 1, r.y]] : []).concat(r.spokeEnd[1] ? [[r.s1 + 1, r.y]] : []));
  ok('no unit inside the spoke clearance (lookup -1, shader belt mask 0)', outside.length > 0 && outside.every(([sv, yv]) => lane.unitAt(sv, yv) === -1 && look(sv, yv).bin === 0), outside.slice(0, 3));
  ok('no unit outside |y| < lane half-width', lane.unitAt(rows[1].mid, LN.half + 0.01) === -1 && lane.unitAt(rows[1].mid, -(LN.half + 0.01)) === -1, null);
  // Note: units abut at the gate plane: just before and after a gate the lookup walks from one unit to the next of the same half.
  const abut = rows.filter((r) => !r.spokeEnd[1]).every((r) => { const nx = rows.find((q) => q.span === r.span && q.half === r.half && Math.abs(q.s0 - r.s1) < 1e-6); return nx && lane.unitAt(r.s1 - 0.01, r.y) === r.n && lane.unitAt(r.s1 + 0.01, r.y) === nx.n; });
  ok('units abut at gate planes with no gap in the lookup', abut, null);
  // Note: runtime phase: a unit carrying 8 m/s advances dir * 8 m per second (mod 30), an unpowered or tripped unit stays plain (amount 0) with a frozen phase.
  lane.force = (r) => (r.n === 0 ? { v: 8, on: true } : r.n === 1 ? { v: 8, on: false } : null);
  lane.step(1); const ph1 = lane.phase[0], a1 = lane.amount[0];
  lane.step(1.5);
  ok('belt phase advances by dir * v * dt (mod 30) and the skin is full at speed', Math.abs(ph1 - mod(rows[0].dir * 8, 30)) < 1e-4 && Math.abs(lane.phase[0] - mod(rows[0].dir * 8 * 2.5, 30)) < 1e-4 && a1 === 1, { ph1, a1, p: lane.phase[0], dir: rows[0].dir });
  ok('an unpowered or tripped unit is plain floor: amount 0, phase frozen', lane.amount[1] === 0 && lane.phase[1] === 0 && lane.amount[2] === 0, { amt: [lane.amount[1], lane.amount[2]], ph: lane.phase[1] });
  const opposite = rows.find((r) => r.dir !== rows[0].dir && r.span === 0);
  lane.force = (r) => (r.n === opposite.n ? { v: 8, on: true } : null); lane.step(1);
  ok('the opposite half travels the other way (phase decreases mod 30)', Math.abs(lane.phase[opposite.n] - mod(opposite.dir * 8, 30)) < 1e-4 && opposite.dir !== rows[0].dir, { n: opposite.n, ph: lane.phase[opposite.n] });
  // Note: RC16-stillsjudge-1 long play: the phase accumulates in float64 (a Float32Array accumulator drifts about 0.04 m per hour at 2 m/s and differs per unit, offsetting adjacent slat rows); 1 h at 60 fps, 2.37 m/s.
  const LONGN = rows.length - 1, longDrift = (L) => { L.force = (r) => (r.n === LONGN ? { v: 2.37, on: true } : null); for (let i = 0; i < 216000; i++) L.step(1 / 60); L.force = null; const d = Math.abs(L.phase[LONGN] - mod(rows[LONGN].dir * 2.37 * 3600, 30)); return Math.min(d, 30 - d); };
  const dLong = longDrift(lane);
  ok('belt phase keeps float64 accuracy over 1 h of play (drift < 0.005 m)', dLong < 0.005, dLong);
  lane.force = null;
  const mu = rows.length * 4 + 1; // Note: Frame UBO packs units 4 per vec4: capacity must cover every unit.
  ok('Frame UBO carries one phase and one amount per unit', lane.phase.length >= rows.length && lane.phase.length % 4 === 0 && lane.amount.length === lane.phase.length && mu > 0, lane.phase.length);

  // ---- mutants of the belt visuals
  // Note: one extra build carries four independent source mutants (each assertion looks at its own property): phase sign, on flag, part bounds, lamp dashes, half split.
  const MUT = [
    ['beltAcc[i] + rows[i].dir * v * dt', 'beltAcc[i] - rows[i].dir * v * dt'],
    ['v = st && st.on ? st.v : 0;', 'v = st ? st.v : 0;'],
    ['bounds: span0.slice(1).map((r) => r.s0)', 'bounds: span0.slice(1).map((r) => r.s0 + 2)'],
    ['LAMP_Y = [C.LANE.edge[1], C.LANE.bundle.inner - 0.03]', 'LAMP_Y = [3.35, 3.5]'],
    ['mids: hs.slice(1).map((h, i) => (hs[i].y + h.y) / 2)', 'mids: [1.0]'],
  ];
  const mutated = await loadRing({ patch: (f, src) => (f === '30-ring.js' ? MUT.reduce((t, [a, b]) => { if (!t.includes(a)) throw new Error('mutant anchor missing: ' + a); return t.replace(a, b); }, src) : src) });
  const ML = mutated.H.ring.lane, mg = glslIdx(ML.idxGlsl), nh = ML.units.nh;
  ML.force = (r) => (r.n === 0 ? { v: 8, on: true } : r.n === 1 ? { v: 8, on: false } : null); ML.step(1); const amOnMut = ML.amount[1];
  mutOk('phase sign reversed (belt would slide against its chevrons)', Math.abs(ML.phase[0] - mod(rows[0].dir * 8, 30)) > 1e-3, ML.phase[0]);
  // Note: separate build: only the accumulator type changes, so the sign mutant above cannot fake this catch.
  const f32 = await loadRing({ patch: (f, src) => { const x = 'beltAcc = new Float64Array(4 * BELT_U.nq)'; if (f !== '30-ring.js') return src; if (!src.includes(x)) throw new Error('mutant anchor missing: ' + x); return src.replace(x, 'beltAcc = new Float32Array(4 * BELT_U.nq)'); } });
  const dF32 = longDrift(f32.H.ring.lane);
  mutOk('phase accumulated in float32 (1 h of play drifts the slat rows)', dF32 > 0.005 && dF32 < 1, dF32);
  mutOk('unpowered unit keeps its skin (on flag ignored)', amOnMut > 0, amOnMut);
  const partBad = rows.filter((r) => Math.floor(ML.unitAt(r.s0 + 0.5, r.y) / nh) !== Math.floor(r.n / nh) || Math.floor(mg(r.s0 + 0.5, r.y).bu / nh) !== Math.floor(r.n / nh));
  mutOk('part bound shifted by 2 m (JS and GLSL lookup disagree with C.BELTS)', partBad.length > 0, partBad.length);
  mutOk('lamp dashes left at 3.35-3.5 m (outside the dashes-inward amendment)', Math.abs(ML.lamp[0] - 3.2) > 1e-6, ML.lamp);
  const halfBad = rows.filter((r) => ML.unitAt(r.mid, r.y / 3) % nh !== r.half);
  mutOk('half split moved off the half midpoint (y = 1.0 instead of 0)', halfBad.length > 0 && rows.every((r) => lane.unitAt(r.mid, r.y / 3) % nh === r.half), halfBad.length);
  ok('the unmutated lookup also holds at y = +-0.5 (half split is the midpoint)', rows.every((r) => lane.unitAt(r.mid, r.y / 3) % lane.units.nh === r.half), null);

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(2); });
