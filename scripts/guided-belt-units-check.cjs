#!/usr/bin/env node
'use strict';
// Note: A46/A53 belt units: H.C.BELTS is derived from lane, gate and spoke data and compared with the real ring (pits, deck ground provider, painted lane halves). Node only, no browser.
// Note: mutants evaluate a deliberately edited 00-namespace.js against the same real ring data.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRing, DIR } = require('./lib/ring-headless.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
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
  console.log(failed ? 'FAIL belt-units: ' + failed + ' failure(s)' : 'ALL PASS belt-units');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
