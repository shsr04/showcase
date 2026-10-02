#!/usr/bin/env node
'use strict';
// Note: G15.10 / C-031 AC8 / C-022 AC1-AC2 / A54 (route lines): the colored route lines run beside the belts (two 0.22 m slots per side), never on a belt, decals stand outboard and free, hall lines continue inside every facility.
// Note: evidence class Simulation verified + geometric (Node, headless ring, real colliders); no browser. Built-in mutants prove each detector can fail.
const { loadRing } = require('./lib/ring-headless.cjs');
const { World, RADIUS } = require('./lib/walkgrid.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
const mutOk = (name, caught, detail) => ok('mutant caught: ' + name, caught, detail);
const EPS = 1e-6;

// Note: all checks as one function over a loaded ring, so a mutated build runs the very same code and must fail some of them.
function evaluate(H, log) {
  const C = H.C, R = C.R_FLOOR, CIRC = 2 * Math.PI * R, B = C.LANE.bundle, RT = H.routes, K = H.ringKit;
  const res = {};
  const wrapD = (a, b) => ((((a - b) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2;
  const fns = Object.keys(K.ROUTE_COL);
  const slotMax = Math.floor((B.outer - B.inner + B.gap) / (B.slot + B.gap) + 1e-9);
  // ---- bundle table
  res.table = RT.bundle.table.every((t) => t.fns.length >= 1 && t.fns.length <= slotMax && new Set(t.fns).size === t.fns.length) && RT.bundle.table.length > 0 ? null : RT.bundle.table;
  res.order = RT.bundle.table.every((t) => t.fns.every((f, i) => i === 0 || RT.bundle.order.indexOf(t.fns[i - 1]) < RT.bundle.order.indexOf(f))) ? null : 'slot order differs from the fixed function order';
  res.slotY = [];
  for (const t of RT.bundle.table) t.fns.forEach((f, i) => {
    const y = RT.bundle.y(t.seg, t.side, f), want = t.side * (B.inner + i * (B.slot + B.gap) + B.slot / 2);
    if (Math.abs(y - want) > EPS || Math.abs(y) - B.slot / 2 < B.inner - EPS || Math.abs(y) + B.slot / 2 > B.outer + EPS) res.slotY.push({ t, f, y });
  });
  // ---- lines: own side, beside the belt, never over it, colour = function
  const beltEdge = C.LANE.edge[1], pieces = RT.lines.filter((l) => l.kind !== 'hall');
  res.overBelt = []; res.sign = []; res.colour = [];
  for (const l of pieces) {
    const side = Math.sign(l.side);
    let minIn = Infinity, signOk = true;
    for (const [, y] of l.pts) { minIn = Math.min(minIn, Math.abs(y) - l.w / 2); if (Math.sign(y) !== side) signOk = false; }
    if (minIn < beltEdge - EPS) res.overBelt.push({ key: l.key, kind: l.kind, minIn: +minIn.toFixed(3) });
    if (!signOk) res.sign.push({ key: l.key, kind: l.kind });
    if (l.col !== K.ROUTE_COL[l.fn]) res.colour.push({ key: l.key, fn: l.fn });
  }
  res.longY = RT.lines.filter((l) => l.kind === 'long').filter((l) => Math.abs(l.pts[0][1] - RT.bundle.y(l.seg, l.side, l.fn)) > EPS || Math.abs(l.pts[1][1] - l.pts[0][1]) > EPS).map((l) => ({ key: l.key, y: l.pts[0][1] }));
  // Note: both directions share the line: each facility has two long pieces at the same y.
  res.bothWays = [...new Set(RT.lines.filter((l) => l.kind === 'long').map((l) => l.key))].filter((k) => { const ls = RT.lines.filter((l) => l.kind === 'long' && l.key === k); return ls.length < 2 || new Set(ls.map((l) => l.pts[0][1])).size !== 1; });
  res.distinctCols = new Set(fns.map((f) => K.ROUTE_COL[f])).size === fns.length ? null : 'two functions share a colour';
  // ---- chain: long line -> crossing -> hall line share their end points; every facility has a hall line
  const decks = Object.keys(H.ring.deck).filter((k) => K.WING_FUNC[k] && H.ring.wings[k] && H.ring.wings[k].deck);
  const levels = Object.keys(H.ring.levels).filter((k) => k !== 'core' && K.WING_FUNC[k]);
  res.noHall = [...decks, ...levels].filter((k) => { const hl = RT.lines.filter((l) => l.kind === 'hall' && l.key === k), w = H.ring.wings[k]; return !(hl.length >= 2 && w && hl.some((l) => Math.abs(l.pts[0][1] - w.hallY) < EPS && Math.abs(l.pts[1][1] - w.hallY) < EPS)); });
  res.broken = decks.filter((k) => {
    const lg = RT.lines.find((l) => l.kind === 'long' && l.key === k), cr = RT.lines.find((l) => l.kind === 'cross' && l.key === k), hl = RT.lines.find((l) => l.kind === 'hall' && l.key === k);
    if (!lg || !cr || !hl) return true;
    const e = lg.pts[1], c0 = cr.pts[0], c1 = cr.pts[cr.pts.length - 1], h0 = hl.pts[0];
    return Math.abs(e[0] - c0[0]) > EPS || Math.abs(e[1] - c0[1]) > EPS || Math.abs(c1[0] - h0[0]) > EPS || Math.abs(c1[1] - h0[1]) > EPS;
  });
  // ---- decals: outboard, free of obstacles/crossings/each other
  const ds = RT.decals;
  res.failedDecals = ds.filter((d) => d.failed).map((d) => d.key + ' ' + d.text);
  const placed = ds.filter((d) => !d.failed);
  res.decalInside = placed.filter((d) => Math.min(Math.abs(d.y0), Math.abs(d.y1)) < C.LANE.passage + 0.05 - EPS).map((d) => ({ key: d.key, y0: d.y0, y1: d.y1 }));
  res.decalSide = placed.filter((d) => Math.sign(d.y0 + d.y1) !== Math.sign(d.side)).map((d) => d.key);
  const insideObs = (o, s, y) => {
    const ax = wrapD(s, o.s), ay = y - o.y;
    if (o.type === 'circle') return Math.hypot(ax, ay) < o.r;
    const an = o.angle || 0, ca = Math.cos(an), sa = Math.sin(an), lx = ax * ca + ay * sa, ly = -ax * sa + ay * ca;
    return Math.abs(lx) < o.hw && Math.abs(ly) < o.hd;
  };
  const obs = (H.ring.obstacles || []).filter((o) => o.rho0 === undefined && o.tag === 'ring' && Math.abs(o.y) < 16);
  res.onObstacle = [];
  for (const d of placed) {
    const near = obs.filter((o) => Math.abs(wrapD(d.s, o.s)) < 12);
    let hit = null;
    // Note: the pad grown by a 0.1 m clearance (the search keeps 0.15 m), sampled every 0.1 m.
    for (let s = d.s0 - 0.1; s <= d.s1 + 0.1 && !hit; s += 0.1) for (let y = Math.min(d.y0, d.y1) - 0.1; y <= Math.max(d.y0, d.y1) + 0.1 && !hit; y += 0.1) { const o = near.find((q) => insideObs(q, s, y)); if (o) hit = { s: +s.toFixed(1), y: +y.toFixed(1), tag: o.tag }; }
    if (hit) res.onObstacle.push({ key: d.key, text: d.text.slice(0, 30), hit });
  }
  res.onCrossing = placed.filter((d) => RT.crossings.some((c) => Math.abs(wrapD(d.s, c.s)) < 1.4 + (d.s1 - d.s0) / 2 && Math.sign(c.side) === Math.sign(d.side))).map((d) => d.key + ' ' + d.text.slice(0, 24));
  res.overlap = [];
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = placed[i], b = placed[j];
    if (Math.sign(a.side) !== Math.sign(b.side)) continue;
    if (Math.abs(wrapD((a.s0 + a.s1) / 2, (b.s0 + b.s1) / 2)) < ((a.s1 - a.s0) + (b.s1 - b.s0)) / 2 && Math.min(Math.max(a.y0, a.y1), Math.max(b.y0, b.y1)) > Math.max(Math.min(a.y0, a.y1), Math.min(b.y0, b.y1))) res.overlap.push(a.text.slice(0, 24) + ' | ' + b.text.slice(0, 24));
  }
  res.counts = { decals: ds.length, moved: ds.filter((d) => d.moved > 0).length, lines: RT.lines.length, halls: RT.lines.filter((l) => l.kind === 'hall').length };
  return res;
}

(async () => {
  const { H } = await loadRing({});
  const C = H.C, B = C.LANE.bundle, R = C.R_FLOOR;
  const r = evaluate(H);
  ok('H.routes.bundle published (slots, fixed order, table)', !!(H.routes && H.routes.bundle && H.routes.bundle.table && H.routes.bundle.order), H.routes && Object.keys(H.routes));
  ok('bundle slot capacity from C.LANE.bundle is 2 and every (segment, side) holds 1..2 distinct functions', H.routes.bundle.slotMax === 2 && r.table === null, r.table);
  ok('slot order inside a bundle follows the fixed function order', r.order === null, r.order);
  ok('slot centres: y = side * (3.38 + 0.26 * slot + 0.11), inside 3.38-3.86', r.slotY.length === 0, r.slotY.slice(0, 3));
  ok('every longitudinal line lies on its slot (y constant, own side)', r.longY.length === 0, r.longY.slice(0, 3));
  ok('no line piece touches the belt or the amber edge (|y| - w/2 >= 3.2) and none changes side', r.overBelt.length === 0 && r.sign.length === 0, { overBelt: r.overBelt.slice(0, 3), sign: r.sign.slice(0, 3) });
  ok('colour = function for every line, ten distinct colours', r.colour.length === 0 && r.distinctCols === null, { colour: r.colour.slice(0, 3), d: r.distinctCols });
  ok('both directions share the line (two legs per facility on one y)', r.bothWays.length === 0, r.bothWays.slice(0, 3));
  ok('hall line inside every facility (' + r.counts.halls + ' hall pieces), centred on the hall', r.noHall.length === 0, r.noHall);
  ok('long line, crossing and hall line join end to end at every deck entrance', r.broken.length === 0, r.broken);
  ok('decals: none failed the free-footprint search (' + r.counts.decals + ' placed, ' + r.counts.moved + ' moved along the lane)', r.failedDecals.length === 0, r.failedDecals.slice(0, 3));
  ok('decals stand outboard of the bundle (y from 3.95) on the facility side', r.decalInside.length === 0 && r.decalSide.length === 0, { in: r.decalInside.slice(0, 3), side: r.decalSide.slice(0, 3) });
  ok('decal footprints keep 0.1 m clear of every deck obstacle (exact test, 0.1 m grid)', r.onObstacle.length === 0, r.onObstacle.slice(0, 3));
  ok('decal footprints are clear of line crossings and of each other', r.onCrossing.length === 0 && r.overlap.length === 0, { cross: r.onCrossing.slice(0, 3), overlap: r.overlap.slice(0, 3) });

  // ---- real capsule at the gate planes: the lane next to the bundle is walkable, the plate-capsule margin of the slots is the measured one
  H.phys._walls = H.phys._walls || new Map();
  const W = new World(null, H, null, null, null);
  const gates = C.GATE_THETA.map((t) => t * R), margins = [];
  const reach = (gs, sg) => { let y = 0; while (y < 6 && W.free(gs, sg * (y + 0.05), R)) y += 0.05; return y; };
  let laneBad = 0, slotA = 0, slotB = 0;
  for (const gs of gates) for (const sg of [-1, 1]) {
    const yMax = reach(gs, sg), yA = B.inner + B.slot / 2, yB = B.inner + B.slot + B.gap + B.slot / 2;
    margins.push(+yMax.toFixed(2));
    if (!(yMax >= C.LANE.half - 0.1)) laneBad++;
    if (yMax >= yA - EPS) slotA++;
    if (yMax >= yB - EPS) slotB++;
  }
  ok('capsule (r ' + RADIUS + ' + margin) walks the whole lane at every gate plane (reach >= 2.9 m each side)', laneBad === 0, margins);
  const yA = B.inner + B.slot / 2, yB = B.inner + B.slot + B.gap + B.slot / 2;
  // Note: measured limit (E-B2): the capsule (0.35 + 0.07) reaches slot A at every gate plane; slot B (outer) lies 0.05 m beyond the reach, so only the lane next to it is capsule-walkable there; the line is geometry only.
  const total = gates.length * 2, reachMin = Math.min(...margins);
  ok('plate-capsule margin at the gate: reach >= slot A centre ' + yA.toFixed(2) + ' at all ' + total + ' gate sides (' + slotA + '), slot B centre ' + yB.toFixed(2) + ' reached on ' + slotB + ' (reach min ' + reachMin + ' m)', slotA === total && reachMin < C.LANE.passage, margins);
  ok('no slot centre lies beyond the jamb opening (outer edge <= 3.9 - 0.04)', B.outer <= C.LANE.passage - 0.04 + EPS, B);

  // ---- mutants (one extra build carrying four independent source mutants)
  const MUT37 = [
    ['return side * (B.inner + slot * (B.slot + B.gap) + B.slot / 2);\n  }', 'return side * (2.0 + slot * (B.slot + B.gap) + B.slot / 2);\n  }'],
    ['const OUT_Y = 0.05 + C.LANE.passage;', 'const OUT_Y = 0.05;'],
    ["if (rectsHit({ s: r.s, y: r.y, hw: r.hw + RECT_PAD, hd: r.hd + RECT_PAD }, o)) return 'obstacle';", ';'],
    ["if (!w || w.hallY === undefined || !w.hallSegs) return;", 'return;'],
  ];
  const mut = await loadRing({ patch: (f, src) => (f === '37-routes.js' ? MUT37.reduce((t, [a, b]) => { if (!t.includes(a)) throw new Error('mutant anchor missing: ' + a.slice(0, 50)); return t.replace(a, b); }, src) : src) });
  const m = evaluate(mut.H);
  mutOk('slot formula moved onto the belt (line over belt)', m.overBelt.length > 0 || m.slotY.length > 0, { overBelt: m.overBelt.length, slotY: m.slotY.length });
  mutOk('decals placed on the lane instead of outboard (OUT_Y)', m.decalInside.length > 0, m.decalInside.length);
  mutOk('free-footprint search ignores obstacles', m.onObstacle.length > 0 || m.onCrossing.length > 0, { obs: m.onObstacle.length });
  mutOk('hall lines removed', m.noHall.length > 0 && m.broken.length > 0, { noHall: m.noHall.length });

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(2); });
