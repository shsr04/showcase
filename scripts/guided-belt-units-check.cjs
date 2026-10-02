#!/usr/bin/env node
'use strict';
// Note: A46/A53 belt units: H.C.BELTS is derived from lane, gate and spoke data and compared with the real ring (pits, deck ground provider, painted lane halves). Node only, no browser.
// Note: mutants evaluate a deliberately edited 00-namespace.js against the same real ring data.
// Note: RC16-shaders-5 sweep: real obstacle hash and door boxes over all 36 units (0.2 m cells, |y| <= 3) and the 24 spoke-end exit runs (v^2/(2*18)); flag --mutate=inject (a prop in one unit and one exit run) | inject-unit | inject-exit | weak (1.0 m cells, 1.5 m band) must exit 1.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRing, DIR } = require('./lib/ring-headless.cjs');
const mutate = require('./lib/mutate.cjs');
// Note: --mutate=NAME is read once here; an unknown name exits 2 before any work.
const MUT = (process.argv.find((a) => a.startsWith('--mutate=')) || '').slice(9);
const KNOWN = ['inject', 'inject-unit', 'inject-exit', 'weak'];
if (MUT && !KNOWN.includes(MUT)) mutate.unknown(MUT, KNOWN);

let failed = 0, firstFailure = '';
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) { failed++; if (!firstFailure) firstFailure = name + ' :: ' + JSON.stringify(detail); } };
const NS_SRC = fs.readFileSync(path.join(DIR, '00-namespace.js'), 'utf8');

// Note: loads only the namespace (constants) in a small sandbox; patch(src) makes a mutant.
function loadC(patch) {
  const sb = { console, Math, Object, Number, Array, JSON, Symbol, Map, Set, Date, URLSearchParams, performance, location: { search: '' }, navigator: { userAgent: 'n' }, addEventListener() {}, __halcyonFileError(f, e) { throw e; } };
  sb.window = sb; sb.H = {}; vm.createContext(sb);
  vm.runInContext(patch ? patch(NS_SRC) : NS_SRC, sb, { filename: '00-namespace.js' });
  return sb.H.C;
}

// Note: independent re-derivation from constants only; this is what "derived, never typed" is compared with.
function expected(C) {
  const R = C.R_FLOOR, B = C.BELT, out = [];
  const clear = C.LANE.spokeClear + B.speed * B.speed / (2 * B.exitFriction) + B.exitMargin;
  const pitch = 2 * Math.PI * R / C.N_SPOKES;
  for (let k = 0; k < C.N_SPOKES; k++) {
    const g1 = C.GATE_THETA[2 * k] * R, g2 = C.GATE_THETA[2 * k + 1] * R;
    for (const [s0, s1] of [[k * pitch + clear, g1], [g1, g2], [g2, (k + 1) * pitch - clear]]) out.push([s0, s1]);
  }
  return out; // Note: per half the same three runs per span, in order.
}

function evaluate(label, C, real) {
  const out = [];
  const bad = (name, cond, detail) => out.push([label + ': ' + name, cond, detail]);
  const rows = C.BELTS, B = C.BELT;
  bad('36 units, 18 per direction', rows.length === 36 && rows.filter((r) => r.dir > 0).length === 18 && rows.filter((r) => r.dir < 0).length === 18, { n: rows.length });
  bad('ids unique and carry the transport prefix', new Set(rows.map((r) => r.id)).size === rows.length && rows.every((r) => r.id.startsWith('transport.belt_')), {});
  // Note: every row equals the independent derivation (a hand-placed literal length or a row added without data fails here).
  const exp = expected(C);
  const mism = [];
  rows.forEach((r) => {
    const e = exp[r.span * 3 + ['lobby_a', 'sector', 'lobby_b'].indexOf(r.part)];
    if (!e || Math.abs(r.s0 - e[0]) > 1e-6 || Math.abs(r.s1 - e[1]) > 1e-6 || Math.abs(r.len - (r.s1 - r.s0)) > 1e-6) mism.push(r.id);
  });
  bad('rows equal the derivation from constants', mism.length === 0, mism.slice(0, 4));
  const sector = rows.find((r) => r.part === 'sector'), lobby = rows.find((r) => r.part === 'lobby_a');
  bad('sector 877.0 m, lobby half 425.7 m (asserted derived values, not prose)', Math.abs(sector.len - 877.03) < 0.01 && Math.abs(lobby.len - 425.74) < 0.01, { sector: sector.len, lobby: lobby.len });
  // Note: units of one half abut at gate planes and cover the span between spoke clearances.
  let abut = true, detail = null;
  for (let k = 0; k < C.N_SPOKES; k++) for (let h = 0; h < 2; h++) {
    const u = ['lobby_a', 'sector', 'lobby_b'].map((p) => rows.find((r) => r.span === k && r.half === h && r.part === p));
    if (u.some((x) => !x)) { abut = false; detail = { k, h }; continue; }
    if (Math.abs(u[0].s1 - u[1].s0) > 1e-6 || Math.abs(u[1].s1 - u[2].s0) > 1e-6) { abut = false; detail = { k, h, g: [u[0].s1, u[1].s0, u[1].s1, u[2].s0] }; }
    // Note: abutment planes are the real gate planes.
    if (Math.abs(u[0].s1 - C.GATE_THETA[2 * k] * C.R_FLOOR) > 1e-6 || Math.abs(u[1].s1 - C.GATE_THETA[2 * k + 1] * C.R_FLOOR) > 1e-6) { abut = false; detail = { k, h, plane: true }; }
  }
  bad('units abut at the gate planes', abut, detail);
  // Note: exit margin applies at spoke ends only: distance from the spoke centre >= obstacle half size + v^2/(2*18) + margin.
  const minClear = C.LANE.spokeClear + B.speed * B.speed / (2 * B.exitFriction) + 1.0 - 1e-6;
  const pitch = 2 * Math.PI * C.R_FLOOR / C.N_SPOKES;
  const clears = [];
  rows.forEach((r) => { if (r.part === 'lobby_a') clears.push(r.s0 - r.span * pitch); if (r.part === 'lobby_b') clears.push((r.span + 1) * pitch - r.s1); });
  bad('spoke-end exit margin >= obstacle + v^2/(2*18) + 1.0 m', clears.length === 24 && clears.every((c) => c >= minClear), { min: Math.min(...clears), need: minClear });
  // Note: real pits and stairs: no unit may overlap a hole inside |y| < 3.0.
  const CIRC = 2 * Math.PI * C.R_FLOOR;
  const holes = real.pits.concat(real.stairs || []).filter((q) => q.y0 < C.LANE.half && q.y1 > -C.LANE.half);
  const over = [];
  for (const r of rows) for (const q of holes) for (const sh of [0, CIRC, -CIRC]) {
    if (r.s0 < q.s1 + sh && r.s1 > q.s0 + sh) over.push(r.id + '~' + q.s0.toFixed(0));
  }
  bad('no unit overlaps a pit, deck hole or stair', over.length === 0 && holes.length >= 6, { over: over.slice(0, 4), holes: holes.length });
  // Note: ground truth: the real deck provider is the flat deck along every unit (sampled each metre at both half centres and edges).
  let nonDeck = 0, samples = 0, first = null;
  const R = C.R_FLOOR;
  for (const r of rows) for (const yy of [r.y, r.y < 0 ? -2.9 : 2.9]) for (let s = r.s0 + 0.5; s < r.s1; s += 1.0) {
    const t = ((s % CIRC) + CIRC) % CIRC / R;
    const g = real.ground([R * Math.cos(t), yy, R * Math.sin(t)]);
    samples++;
    if (!g || g.id !== 'ring-deck' || Math.abs(g.rho - R) > 0.02) { nonDeck++; if (!first) first = { id: r.id, s: +s.toFixed(1), y: yy, g: g && { id: g.id, rho: g.rho } }; }
  }
  bad('real deck provider is plain deck along every unit', nonDeck === 0 && samples > 20000, { nonDeck, samples, first });
  // Note: direction per half equals the painted stencil and chevron data of the ring.
  const halves = real.halves;
  bad('direction per half equals the painted lane halves', rows.every((r) => halves[r.half] && r.dir === halves[r.half].dir && r.y === halves[r.half].y) && C.LANE.halves.every((h, i) => h.dir === halves[i].dir && h.plate === halves[i].plate), { lane: C.LANE.halves, ring: halves });
  bad('right-hand traffic: y<0 carries +s', rows.every((r) => (r.y < 0) === (r.dir > 0)), {});
  bad('belts lie inside the painted lane', rows.every((r) => Math.abs(r.y) + 1.5 <= C.LANE.half + 1e-9), {});
  bad('power: 6 units per bus on 6 buses, kW from data', (() => { const m = {}; rows.forEach((r) => { m[r.bus] = (m[r.bus] || 0) + 1; }); return Object.keys(m).length === 6 && Object.values(m).every((n) => n === 6); })(), {});
  bad('gate links: every unit between gates names them, spoke ends none', rows.every((r) => (r.part === 'sector' ? r.gateDown && r.gateUp : (r.gateDown === null) !== (r.gateUp === null))), {});
  return out;
}

function mutants(real) {
  return [
    ['literal length (sector hand-placed 869 m)', (s) => s.replace(/s1 = pi === 2 \? sP\[1\] - clear : g\[pt\.gate\[1\]\]/, 's1 = pi === 2 ? sP[1] - clear : (pi === 1 ? s0 + 869 : g[pt.gate[1]])'), 'rows equal the derivation from constants'],
    ['unit over a pit (no spoke clearance)', (s) => s.replace('const clear = C.LANE.spokeClear + (B.speed * B.speed) / (2 * B.exitFriction) + B.exitMargin;', 'const clear = 4;'), 'no unit overlaps a pit, deck hole or stair'],
    ['exit margin zero', (s) => s.replace('const clear = C.LANE.spokeClear + (B.speed * B.speed) / (2 * B.exitFriction) + B.exitMargin;', 'const clear = C.LANE.spokeClear;'), 'spoke-end exit margin >= obstacle + v^2/(2*18) + 1.0 m'],
    ['one half reversed', (s) => s.replace("{ y: -1.5, dir: 1, plate: 'floor+' }, { y: 1.5, dir: -1, plate: 'floor-' }", "{ y: -1.5, dir: -1, plate: 'floor+' }, { y: 1.5, dir: 1, plate: 'floor-' }"), 'direction per half equals the painted lane halves'],
    ['row added without a data change', (s) => s.replace('    return rows;\n  })();', "    rows.push(Object.assign({}, rows[0], { id: 'transport.belt_extra', n: rows.length }));\n    return rows;\n  })();"), '36 units, 18 per direction'],
  ];
}

// ---- RC16-shaders-5: real obstacle/door sweep of the belt band (grid cells, node only)
// Note: capsule radius 0.35 + margin 0.07 as lib/walkgrid.cjs; the lane is on the deck (rho = R_FLOOR).
const CAPSULE = 0.35 + 0.07;
// Note: sweep parameters; the guard assertion pins them so a coarser grid or a narrower band cannot pass silently.
const STRICT = { cell: 0.2, band: 3.0 };
const SPRINT = 14; // Note: 08-physics sprint speed; belt 8 + sprint 14 = the 22 m/s a carried sprinter reaches.

// Note: candidate set = every ring obstacle of the real hash plus every ring door box; gate leaves are excluded unless includeGates (the control).
function candidates(H, includeGates) {
  const R = H.C.R_FLOOR, circ = 2 * Math.PI * R, out = [];
  const add = (c) => { const base = c.rho0 === undefined ? R : c.rho0; if (c.hMax >= H.C.STEP_UP && R <= base + 1.0 && R > base - c.hMax) out.push(c); };
  const hs = H.phys.hashes.ring;
  for (const it of hs.items) add({ kind: 'obstacle', id: it.tag || 'untagged', type: it.type, s: it.s, y: it.y, r: it.r, hw: it.hw, hd: it.hd, ca: it.ca, sa: it.sa, ext: it.ext, hMax: it.hMax, rho0: it.rho0 });
  for (const d of H.phys.doors) {
    if (d.zone !== 'ring' || (!includeGates && /^structure-gate-\d+-/.test(d.id))) continue;
    add({ kind: 'door', id: d.id, type: 'box', s: ((d.s % circ) + circ) % circ, y: d.y, hw: d.hw, hd: d.hd, ca: 1, sa: 0, ext: Math.hypot(d.hw, d.hd), hMax: d.height, rho0: d.rho0 });
  }
  return out;
}

// Note: sweeps cells s = sA + i*cell (0..len), y = -band + j*cell over one run; returns one hit per blocking candidate (first cell and cell count).
function sweepRun(cands, circ, sA, len, p, label) {
  const hits = [], nY = Math.floor(2 * p.band / p.cell + 1e-9);
  for (const c of cands) {
    const reach = c.ext + CAPSULE;
    if (Math.abs(c.y) - reach > p.band) continue;
    let d = (c.s - sA) % circ; if (d > circ / 2) d -= circ; if (d < -circ / 2) d += circ;
    if (d < -reach || d > len + reach) continue;
    const i0 = Math.max(0, Math.ceil((d - reach) / p.cell)), i1 = Math.min(Math.floor(len / p.cell + 1e-9), Math.floor((d + reach) / p.cell));
    let n = 0, first = null;
    for (let i = i0; i <= i1; i++) for (let j = 0; j <= nY; j++) {
      const ax = i * p.cell - d, ay = -p.band + j * p.cell - c.y;
      let blocked;
      if (c.type === 'circle') blocked = Math.hypot(ax, ay) < c.r + CAPSULE;
      else { const lx = ax * c.ca + ay * c.sa, ly = -ax * c.sa + ay * c.ca; blocked = Math.hypot(lx - Math.max(-c.hw, Math.min(c.hw, lx)), ly - Math.max(-c.hd, Math.min(c.hd, ly))) < CAPSULE; }
      if (blocked) { n++; if (!first) first = { s: +(sA + i * p.cell).toFixed(2), y: +(-p.band + j * p.cell).toFixed(2) }; }
    }
    if (n) hits.push({ run: label, kind: c.kind, id: c.id, at: c.s.toFixed(1) + ',' + c.y.toFixed(2), cells: n, first });
  }
  return hits;
}

// Note: exit-run regions: outward from each spoke end of each unit, length v^2/(2*exitFriction) (lobby_a leaves toward -s, lobby_b toward +s); the 1.0 m margin of the derivation pays for the capsule radius and the prop depth.
function exitRuns(C, v) {
  const run = v * v / (2 * C.BELT.exitFriction), out = [];
  for (const r of C.BELTS) {
    if (r.spokeEnd[0]) out.push({ label: r.id + ' exit', sA: r.s0 - run, len: run });
    if (r.spokeEnd[1]) out.push({ label: r.id + ' exit', sA: r.s1, len: run });
  }
  return out;
}

function sweepUnits(H, C, cands, p) {
  const circ = 2 * Math.PI * C.R_FLOOR, hits = [];
  for (const r of C.BELTS) hits.push(...sweepRun(cands, circ, r.s0, r.len, p, r.id));
  return hits;
}
function sweepExits(H, C, cands, p, v) {
  const circ = 2 * Math.PI * C.R_FLOOR, runs = exitRuns(C, v), hits = [];
  for (const e of runs) hits.push(...sweepRun(cands, circ, e.sA, e.len, p, e.label));
  return { hits, runs: runs.length };
}
const fmt = (hs) => hs.slice(0, 5).map((h) => h.run + ' <- ' + h.kind + ' ' + h.id + ' @s,y=' + h.at + ' (' + h.cells + ' cells, first ' + JSON.stringify(h.first) + ')');

(async () => {
  const r = await loadRing({});
  const H = r.H;
  const real = { pits: H.ring.walk.pits, stairs: H.ring.walk.stairs, halves: H.ring.lane.halves, ground: (p) => H.phys.groundBelow(p) };
  for (const [n, c, d] of evaluate('real', loadC(), real)) ok(n, c, d);
  for (const [name, patch, expectFail] of mutants(real)) {
    let C;
    try { C = loadC(patch); } catch (e) { ok('mutant "' + name + '" loads', false, String(e)); continue; }
    const same = loadC(patch).BELTS.length === 36 && JSON.stringify(loadC(patch).BELTS) === JSON.stringify(loadC().BELTS);
    const res = evaluate('mutant', C, real);
    const caught = res.filter((x) => !x[1]).map((x) => x[0].replace('mutant: ', ''));
    ok('mutant "' + name + '" is caught by "' + expectFail + '"', !same && caught.includes(expectFail), { caught });
  }

  // ---- RC16-shaders-5: obstacle and door sweep of the belt band over all 36 units and all 24 spoke-end exit runs
  const Hc = H.C;
  const SW = MUT === 'weak' ? { cell: 1.0, band: 1.5 } : STRICT;
  const circ = 2 * Math.PI * Hc.R_FLOOR, ring = H.phys.hashes.ring;
  const inject = (o) => ring.add(Object.assign({ type: 'circle', r: 0.3, hMax: 1.2, tag: 'sweep-mutant' }, o));
  const unit = Hc.BELTS.find((x) => x.part === 'sector' && x.span === 2 && x.half === 0), endU = Hc.BELTS.find((x) => x.part === 'lobby_b' && x.span === 3 && x.half === 1);
  // Note: mutants inject a real prop into the live hash; the next sweeps must catch it with exit 1.
  if (MUT === 'inject-unit' || MUT === 'inject') inject({ s: unit.s0 + 123.4, y: 1.0 });
  if (MUT === 'inject-exit' || MUT === 'inject') inject({ s: endU.s1 + 1.0, y: -1.5 });
  const cands = candidates(H, false);
  ok('sweep guard: cell <= 0.2 m and band covers the painted lane |y| <= ' + Hc.LANE.half, SW.cell <= 0.2 + 1e-9 && SW.band >= Hc.LANE.half - 1e-9, { cell: SW.cell, band: SW.band });
  const inBand = cands.filter((c) => Math.abs(c.y) - c.ext - CAPSULE < SW.band).length;
  ok('sweep candidates: real hash and ring doors loaded (' + cands.length + ' blocking at deck height, ' + inBand + ' near the band, gate leaves excluded)', cands.length > 1000 && !cands.some((c) => /^structure-gate-/.test(c.id)), { n: cands.length });
  const cells = Hc.BELTS.reduce((a, r) => a + Math.floor(r.len / SW.cell + 1) * Math.floor(2 * SW.band / SW.cell + 1), 0);
  const uh = sweepUnits(H, Hc, cands, SW);
  ok('no obstacle or door box blocks a ' + SW.cell + ' m cell of |y| <= ' + SW.band + ' on any of the 36 units (' + cells + ' cells)', uh.length === 0 && cells > 1e5, fmt(uh));
  const eb = sweepExits(H, Hc, cands, SW, Hc.BELT.speed), es = sweepExits(H, Hc, cands, SW, Hc.BELT.speed + SPRINT);
  ok('no obstacle or door box in the 24 spoke-end exit runs at belt speed (v^2/(2*' + Hc.BELT.exitFriction + ') = ' + (Hc.BELT.speed ** 2 / (2 * Hc.BELT.exitFriction)).toFixed(2) + ' m beyond each end, capsule 0.42 m)', eb.runs === 24 && eb.hits.length === 0, fmt(eb.hits));
  // Note: information only, worst case upper bound: the whole 22 m/s is treated as carried drift (the floor drive carries only the 8 m/s belt part with exit friction 18 m/s2; the sprint 14 m/s is the player's own control); no assertion.
  console.log('INFO worst-case upper bound, not a belt defect: all of belt + sprint (' + (Hc.BELT.speed + SPRINT) + ' m/s) coasting under exit friction would reach ' + ((Hc.BELT.speed + SPRINT) ** 2 / (2 * Hc.BELT.exitFriction)).toFixed(1) + ' m: ' + es.hits.length + ' prop(s) in ' + new Set(es.hits.map((h) => h.run)).size + ' of ' + es.runs + ' runs; the carried belt part alone stops within ' + (Hc.BELT.speed ** 2 / (2 * Hc.BELT.exitFriction)).toFixed(1) + ' m (asserted above); not asserted here');
  // Note: self-tests use the strict parameters and the live hash; props are removed again in finally.
  try {
    const gc = candidates(H, true), gh = sweepUnits(H, Hc, gc, STRICT);
    ok('control: the sweep sees the gate leaf boxes that the real sweep excludes (' + new Set(gh.map((h) => h.id)).size + ' leaf doors hit)', new Set(gh.map((h) => h.id)).size >= 12, { n: gh.length });
    const mine = (h) => h.filter((x) => x.id === 'sweep-self');
    const probe = (o, fn) => { ring.add(Object.assign({ type: 'circle', r: 0.3, hMax: 1.2, tag: 'sweep-self' }, o)); try { return fn(candidates(H, false)); } finally { H.phys.removeObstacles('ring', 'sweep-self'); } };
    const u2 = Hc.BELTS.find((x) => x.part === 'sector' && x.span === 4 && x.half === 1), e2 = Hc.BELTS.find((x) => x.part === 'lobby_a' && x.span === 1 && x.half === 0);
    ok('self-test: a prop inside a sector unit is found in both halves, at its coordinates', probe({ s: u2.s0 + 200.1, y: 2.2 }, (c) => { const h = mine(sweepUnits(H, Hc, c, STRICT)); return h.length === 2 && h.every((x) => x.run.startsWith('transport.belt_s5_sector_') && Math.abs(x.first.s - (u2.s0 + 200.1)) < 1); }), {});
    ok('self-test: a prop in an exit run (beyond the unit end, belt speed) is found', probe({ s: e2.s0 - 1.2, y: 1.5 }, (c) => mine(sweepExits(H, Hc, c, STRICT, Hc.BELT.speed).hits).length > 0), {});
    ok('self-test: a prop in a sprint-only exit run position (6 m beyond the end) is found at 22 m/s and not at 8 m/s', probe({ s: e2.s0 - 6, y: 1.5 }, (c) => mine(sweepExits(H, Hc, c, STRICT, Hc.BELT.speed + SPRINT).hits).length > 0 && mine(sweepExits(H, Hc, c, STRICT, Hc.BELT.speed).hits).length === 0), {});
    ok('self-test: a thin pole (r 0.03) between the cells of a 1.0 m grid is found by the strict grid and missed by a 1.0 m grid', probe({ s: u2.s0 + 100.5, y: 0.5, r: 0.03 }, (c) => mine(sweepUnits(H, Hc, c, STRICT)).length > 0 && mine(sweepUnits(H, Hc, c, { cell: 1.0, band: 3.0 })).length === 0), {});
    ok('self-test: a prop at |y| = 2.8 is found with the full band and missed with a 1.5 m band', probe({ s: u2.s0 + 50, y: 2.8, r: 0.2 }, (c) => mine(sweepUnits(H, Hc, c, STRICT)).length > 0 && mine(sweepUnits(H, Hc, c, { cell: 0.2, band: 1.5 })).length === 0), {});
    ok('self-test: a prop on another level (rho0 above the deck) does not block', probe({ s: u2.s0 + 60, y: 0, rho0: Hc.R_FLOOR + 10.5, hMax: 3.2 }, (c) => mine(sweepUnits(H, Hc, c, STRICT)).length === 0), {});
    ok('self-test: removing the probe props restores a clean sweep', mine(sweepUnits(H, Hc, candidates(H, false), STRICT)).length === 0 && !candidates(H, false).some((c) => c.id === 'sweep-self'), {});
  } catch (e) { if (MUT) mutate.broken(MUT, e); ok('sweep self-tests ran', false, String(e && e.stack || e)); }
  console.log(failed ? 'FAIL belt-units: ' + failed + ' failure(s)' : 'ALL PASS belt-units');
  if (MUT) { if (failed) mutate.killed(MUT, firstFailure); mutate.survived(MUT, 'all checks passed'); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); if (MUT) mutate.broken(MUT, e); process.exit(2); });
