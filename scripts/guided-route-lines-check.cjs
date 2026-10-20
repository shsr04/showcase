#!/usr/bin/env node
'use strict';
// Note: G15.10 / C-031 AC8 / C-022 AC1-AC2 / A54 (route lines): the colored route lines run beside the belts (two 0.22 m slots per side), never on a belt, decals stand outboard and free, hall lines continue inside every facility.
// Note: evidence class Simulation verified + geometric (Node, headless ring, real colliders); no browser. Built-in mutants prove each detector can fail.
const { loadRing } = require('./lib/ring-headless.cjs');
const mutate = require('./lib/mutate.cjs');
const { World, RADIUS } = require('./lib/walkgrid.cjs');
const { loadShip } = require('./lib/ship-headless.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
const mutOk = (name, caught, detail) => ok('mutant caught: ' + name, caught, detail);
const EPS = 1e-6, AMBER_DE = 20, OUT_Y_MIN = 3.95;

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
  const beltEdge = C.LANE.edge[1], pieces = RT.lines.filter((l) => l.kind !== 'hall' && l.kind !== 'core');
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
  // Note: V-048: no route colour may read as the safety amber of bollards, nosings and lane edge (CIE Lab distance)
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lab = (h) => {
    const r = lin((h >> 16) & 255), g = lin((h >> 8) & 255), b = lin(h & 255), f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  };
  const dE = (a, b) => { const A = lab(a), Bq = lab(b); return Math.hypot(A[0] - Bq[0], A[1] - Bq[1], A[2] - Bq[2]); };
  res.amber = K.SAFETY_AMBER === undefined ? ['SAFETY_AMBER not exported'] : fns.filter((f) => dE(K.ROUTE_COL[f], K.SAFETY_AMBER) < AMBER_DE).map((f) => f + ' dE ' + dE(K.ROUTE_COL[f], K.SAFETY_AMBER).toFixed(1));
  // Note: V-005: Home Core lines form one tree: exactly one root, every other core line starts on a vertex or segment of another one (the red line starts at the fork)
  const core = RT.lines.filter((l) => l.kind === 'core');
  const onPoly = (pt, o) => { for (let i = 0; i + 1 < o.pts.length; i++) { const [a, b] = [o.pts[i], o.pts[i + 1]], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / L2)) : 0; if (Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy)) < EPS * 100) return true; } return false; };
  res.coreRoots = core.filter((l) => !core.some((o) => o !== l && onPoly(l.pts[0], o))).map((l) => l.key);
  res.coreN = core.length;
  // Note: V-070 / V-015: no dead stubs: a long line ends at a lobby plaza edge or at its crossing start; an exit line ends on a long line of the same function, side and slot
  const SPK = C.TAU / C.N_SPOKES * R;
  res.stubs = [];
  for (const l of RT.lines.filter((q) => q.kind === 'long')) {
    const cr = RT.lines.find((q) => q.kind === 'cross' && q.key === l.key);
    l.pts.forEach((p, i) => { if (i === 1) { if (!cr || Math.abs(wrapD(p[0], cr.pts[0][0])) > EPS) res.stubs.push({ key: l.key, end: +p[0].toFixed(1), why: 'no crossing at end' }); } else if (![21.5, -21.5].some((o) => { const k = Math.round(((p[0] - o) / SPK)); return Math.abs(p[0] - (k * SPK + o)) < EPS; })) res.stubs.push({ key: l.key, end: +p[0].toFixed(1), why: 'start not at a plaza edge' }); });
  }
  for (const l of RT.lines.filter((q) => q.kind === 'exit')) {
    const e = l.pts[l.pts.length - 1], joined = RT.lines.some((q) => q.kind === 'long' && q.fn === l.fn && Math.sign(q.side) === Math.sign(l.side) && Math.abs(q.pts[0][1] - e[1]) < EPS && Math.abs(q.pts[1][1] - e[1]) < EPS && Math.min(q.pts[0][0], q.pts[1][0]) - EPS <= e[0] && e[0] <= Math.max(q.pts[0][0], q.pts[1][0]) + EPS);
    if (!joined) res.stubs.push({ key: l.key, end: +e[0].toFixed(1), why: 'exit line ends on open deck' });
  }
  // Note: V-011: the pad nearest the stair head reads along the walking direction (text-up = line direction) and lies within 6 m of the head
  res.exitPad = [];
  res.exitChecked = 0;
  for (const l of RT.lines.filter((q) => q.kind === 'exit' && q.key !== 'lift-arrival')) {
    const a = l.pts[0], b = l.pts[1], dl = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / dl, uy = (b[1] - a[1]) / dl;
    const on = RT.pads.filter((p) => p.base === l.base && Math.abs(wrapD(p.s, a[0])) < 40 && Math.abs(p.y - a[1]) < 0.5).sort((p, q) => Math.abs(wrapD(p.s, a[0])) - Math.abs(wrapD(q.s, a[0])));
    res.exitChecked++;
    const near = on[0], dot = near ? near.upS * ux + near.upY * uy : -2;
    if (!near || dot < 0.9 || Math.abs(wrapD(near.s, a[0])) > 6) res.exitPad.push({ key: l.key, pad: near && near.text, dot: near && +dot.toFixed(2), dist: near && +Math.abs(wrapD(near.s, a[0])).toFixed(1) });
  }
  // Note: V-039: every crossing carries a cream outline strictly between the longitudinal lines and the crossing, wider by 2 x 4 cm
  const crosses = RT.lines.filter((l) => l.kind === 'cross');
  const outlines = RT.strips.filter((q) => q.col === 0xf4efe2 && q.base === R);
  res.outline = crosses.filter((c) => !outlines.some((o) => o.pts.length === c.pts.length && o.pts.every((q, i) => Math.abs(q[0] - c.pts[i][0]) < EPS && Math.abs(q[1] - c.pts[i][1]) < EPS) && o.w - c.w >= 0.08 - EPS && o.h > c.h - 0.006 - EPS && o.h < c.h && o.h > 0.012)).map((c) => c.key);
  res.outlineCount = [crosses.length, outlines.length];
  // Note: V-014: a decision board stands outboard of each exit bend: OPERATIONS ahead (up arrow), MEDICAL / SPOKE B behind (down arrow), plate faces the walker, clear of the exit line
  const exits = RT.lines.filter((q) => q.kind === 'exit' && (q.key === 'homecore' || q.key === 'medical-exit'));
  res.board = [];
  for (const x of exits) {
    const b = RT.boards.find((q) => q.key === x.key), bendEnd = x.pts[x.pts.length - 2];
    if (!b || b.failed) { res.board.push({ key: x.key, why: 'no board' }); continue; }
    const rows = b.signs.filter((q) => q.to), ops = rows.find((q) => q.to === 'OPERATIONS'), med = rows.find((q) => q.to === 'SPOKE B');
    const reg = H.ring.signs.filter((q) => q.site === 'spoke-board' && Math.abs(wrapD(H.geo.toCyl(q.pos).theta * R, b.s)) < 1);
    const vp = H.geo.cyl((b.s + 6) / R, b.y, R), front = reg.length && reg.every((q) => q.n[0] * (vp[0] - q.pos[0]) + q.n[1] * (vp[1] - q.pos[1]) + q.n[2] * (vp[2] - q.pos[2]) > 0);
    const clear = !x.pts.some((p, i) => { if (i + 1 >= x.pts.length) return false; const q = x.pts[i + 1], m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.25)); for (let k = 0; k <= m; k++) { const sx = p[0] + (q[0] - p[0]) * k / m, sy = p[1] + (q[1] - p[1]) * k / m; if (Math.abs(wrapD(sx, b.s)) < b.hw + 0.3 && Math.abs(sy - b.y) < b.hd + 0.3) return true; } return false; });
    const beyond = wrapD(b.s, bendEnd[0]) < 0 && wrapD(b.s, bendEnd[0]) > -12, outboard = Math.sign(b.y) === Math.sign(x.side) && Math.abs(b.y) - b.hd >= OUT_Y_MIN - EPS;
    if (!ops || ops.glyph !== '↑' || !med || med.glyph !== '↓' || reg.length !== 4 || !front || !clear || !beyond || !outboard) res.board.push({ key: x.key, ops: ops && ops.glyph, med: med && med.glyph, reg: reg.length, front: !!front, clear, beyond, outboard });
  }
  res.boardN = exits.length;
  // Note: V-011: a free-standing OPERATIONS repeat 4.5-10 m past each stair head on the exit axis: two registered plates facing the walker, up arrow, in view (pitch <= 35 deg from a 1.6 m eye at the head), posts clear of the line and of the exit pads
  const gans = RT.gantries || [], exitsG = RT.lines.filter((q) => q.kind === 'exit' && (q.key === 'homecore' || q.key === 'medical-exit'));
  res.gantry = [];
  for (const x of exitsG) {
    const g = gans.find((q) => q.key === x.key), head = x.pts[0];
    if (!g) { res.gantry.push({ key: x.key, why: 'no gantry' }); continue; }
    const reg = H.ring.signs.filter((q) => q.site === 'exit-gantry' && Math.abs(wrapD(H.geo.toCyl(q.pos).theta * R, g.s)) < 1);
    const vp = H.geo.cyl((g.s + 6) / R, g.y, R), front = reg.length && reg.every((q) => q.n[0] * (vp[0] - q.pos[0]) + q.n[1] * (vp[1] - q.pos[1]) + q.n[2] * (vp[2] - q.pos[2]) > 0);
    const ops = g.signs.find((q) => q.to === 'OPERATIONS'), dist = wrapD(head[0], g.s), pitch = ops ? Math.atan2(ops.h - 1.6, dist) * 180 / Math.PI : 99;
    const padHit = RT.pads.some((p) => p.base === R && Math.abs(p.y - g.y) < 0.5 && Math.abs(wrapD(p.s, g.s)) < (p.axis === 's' ? p.len / 2 : p.w / 2) + 0.1);
    const postClear = g.hd - 0.12 > 0.3 + 0.5 && Math.abs(g.y - head[1]) < 0.01;
    if (reg.length !== 2 || !front || !ops || ops.glyph !== '↑' || dist < 4.5 || dist > 10 || pitch > 35 || padHit || !postClear) res.gantry.push({ key: x.key, reg: reg.length, front: !!front, glyph: ops && ops.glyph, dist: +dist.toFixed(1), pitch: +pitch.toFixed(0), padHit, postClear });
  }
  res.gantryN = exitsG.length;
  // Note: V-039: every deck facility has a door-facing pad between lane and entrance: text-up toward the facility, 4.5-13 m from the lane line, within 10 m of the crossing, never failed
  res.doorPad = [];
  const deckKeys = decks;
  for (const k of deckKeys) {
    const c = RT.crossings.find((q) => q.key === k), d = RT.decals.find((q) => q.kind === 'door' && q.key === k), pad = d && !d.failed ? RT.pads.find((p) => p.axis === 'y' && p.text === d.text && Math.abs(wrapD(p.s, d.s)) < 0.01) : null;
    if (!pad || Math.sign(pad.y) !== Math.sign(c.side) || pad.upY * Math.sign(c.side) < 0.9 || Math.abs(pad.y) < 4.5 || Math.abs(pad.y) > 13 || Math.abs(wrapD(pad.s, c.s)) > 10) res.doorPad.push({ key: k, pad: pad && { s: pad.s, y: pad.y, upY: pad.upY } });
  }
  res.doorN = deckKeys.length;
  // Note: V-015/V-070 render cause: the deck floor is plated in rib chords (RIB_DTHETA * R) whose middle bulges sag = c^2 / 8R above the arc; every marking strip on the deck floor must clear it by 8 mm, else the chord hides it in dashes
  const sagIndep = Math.pow(C.RIB_DTHETA * R, 2) / (8 * R);
  res.sag = RT.strips.filter((q) => q.base === R && !(q.hEff >= sagIndep + 0.008 - EPS)).map((q) => ({ h: q.hEff, col: q.col })).slice(0, 3);
  res.sagN = RT.strips.filter((q) => q.base === R).length;
  // Note: FLOOR_SAG class: every other thin floor marking (30-ring.js boxes from the floor, top <= 3 cm) and floor text plate clears the same bulge by 8 mm.
  res.marks = H.ring.floorMarks.filter((q) => !(q[4] >= sagIndep + 0.008 - EPS)).slice(0, 3);
  res.marksN = H.ring.floorMarks.length;
  res.plates = H.ring.floorPlates.filter((q) => !(q[3] >= sagIndep + 0.008 - EPS)).slice(0, 3);
  res.platesN = H.ring.floorPlates.length;
  res.counts = { decals: ds.length, moved: ds.filter((d) => d.moved > 0).length, lines: RT.lines.length, halls: RT.lines.filter((l) => l.kind === 'hall').length };
  return res;
}

// Note: board / gantry / pad footprints against the PLACED belt stations (real 95-ops-controls placement): a station box is hw x 0.14 m (HD of 95-ops-controls), the route furniture rect as recorded; 0.05 m margin.
const STATION_HD = 0.14, FOOT_MARGIN = 0.05;
function stationClash(H, stations) {
  const C = H.C, CIRC = 2 * Math.PI * C.R_FLOOR, RT = H.routes, wrapD = (a, b) => ((((a - b) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2;
  const furn = [].concat(
    RT.boards.filter((b) => !b.failed).map((b) => ({ what: 'board ' + b.key, s: b.s, y: b.y, hw: b.hw, hd: b.hd })),
    (RT.gantries || []).map((g) => ({ what: 'gantry ' + g.key, s: g.s, y: g.y, hw: g.hw, hd: g.hd })),
    RT.decals.filter((d) => !d.failed).map((d) => ({ what: (d.kind || 'lane') + ' decal ' + d.key + ' ' + d.text.slice(0, 20), s: d.s0 + wrapD(d.s1, d.s0) / 2, y: (d.y0 + d.y1) / 2, hw: Math.abs(wrapD(d.s1, d.s0)) / 2, hd: Math.abs(d.y1 - d.y0) / 2 })));
  const out = [];
  for (const st of stations) for (const f of furn) {
    if (Math.sign(st.y) !== Math.sign(f.y)) continue;
    if (Math.abs(wrapD(st.s, f.s)) < st.hw + f.hw + FOOT_MARGIN && Math.abs(st.y - f.y) < STATION_HD + f.hd + FOOT_MARGIN) out.push({ station: st.id, furniture: f.what });
  }
  return out;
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
  ok('V-048 no route colour reads as the safety amber (Lab distance >= ' + AMBER_DE + ' from the bollard/nosing/lane-edge yellow)', r.amber.length === 0, r.amber);
  ok('V-005 Home Core lines form one tree: one root (the cabin approach), the red Medical line starts on the trunk at the fork (' + r.coreN + ' core lines)', r.coreN === 3 && r.coreRoots.length === 1, { roots: r.coreRoots, n: r.coreN });
  ok('V-070/V-015 no dead stubs: long lines end at a plaza edge and their crossing, exit lines end on a long line of their function, side and slot', r.stubs.length === 0, r.stubs.slice(0, 4));
  ok('V-011 the pad nearest each stair head is within 6 m and reads along the walking direction (' + r.exitChecked + ' exits)', r.exitChecked >= 2 && r.exitPad.length === 0, r.exitPad);
  ok('V-039 every crossing has a cream outline strictly between the lines and the crossing, 2 x 4 cm wider (' + r.outlineCount.join(' crossings / ') + ' outlines)', r.outlineCount[0] > 0 && r.outlineCount[0] === r.outlineCount[1] && r.outline.length === 0, r.outline.slice(0, 3));
  ok('V-014 a decision board beside each exit bend (' + r.boardN + '): OPERATIONS up, MEDICAL / SPOKE B down, four registered plates facing the walker, outboard and clear of the exit line', r.boardN === 2 && r.board.length === 0, r.board);

  ok('V-015/V-070 every deck marking strip (' + r.sagN + ') clears the floor-chord bulge (' + (Math.pow(C.RIB_DTHETA * R, 2) / (8 * R) * 1000).toFixed(1) + ' mm) by 8 mm', r.sagN > 100 && r.sag.length === 0, r.sag);
  ok('V-015/V-070 class: every thin floor marking of 30-ring.js (' + r.marksN + ' boxes) and floor text plate (' + r.platesN + ') clears the floor-chord bulge by 8 mm', r.marksN > 50 && r.platesN > 5 && r.marks.length === 0 && r.plates.length === 0, { marks: r.marks, plates: r.plates });
  ok('V-011 an OPERATIONS repeat stands 4.5-10 m past each stair head (' + r.gantryN + '): two registered plates facing the walker, up arrow, pitch <= 35 deg from the head, clear of the exit pads', r.gantryN === 2 && r.gantry.length === 0, r.gantry);
  ok('V-039 every deck facility has a door-facing pad (' + r.doorN + '): text-up toward the entrance, 4.5-13 m from the lane, within 10 m of the crossing', r.doorN >= 10 && r.doorPad.length === 0, r.doorPad.slice(0, 3));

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

  // Note: belt stations as really placed (full ship load): no board, gantry or decal footprint under a station cabinet
  const ship = (await loadShip({ log() {} })).H;
  const stations = ship.ops.panelControls.stations().filter((q) => q.placed && /belt/.test(q.id)).map((q) => ({ id: q.id, s: q.s, y: q.y, hw: q.hw }));
  const clash = stationClash(ship, stations);
  ok('V-015 board / gantry / decal footprints clear of the ' + stations.length + ' placed belt stations (cabinet hw x 0.14 m, 0.05 m margin)', stations.length > 100 && clash.length === 0, clash.slice(0, 4));

  // ---- mutants (one extra build carrying four independent source mutants)
  // Note: V-005/V-011/V-014/V-039/V-070 mutants live in the same build; each one must trip its own detector.
  const MUT37 = [
    ['strip(pts, base, cream, w + 2 * OUTLINE_W, H_OUTLINE);', 'strip(pts, base, cream, w, H_OUTLINE);'],
    ['[[U(10.5), 0], [U(52), 0]], FR, red', '[[U(14), 0], [U(52), 0]], FR, red'],
    ['const EXIT_PAD = 13.2;', 'const EXIT_PAD = 22;'],
    ['      spokeBoards();\n', '\n'],
    ['      exitGantries();\n', '\n'],
    ['      doorPads();\n', '\n'],
    ['const FLOOR_SAG = Math.pow(C.RIB_DTHETA * R, 2) / (8 * R);', 'const FLOOR_SAG = 0;'],
    ['[sx - 38, yo], [sx - 60, yo]]', '[sx - 38, yo], [sx - 60, yo + 0.6]]'],
    ['return side * (B.inner + slot * (B.slot + B.gap) + B.slot / 2);\n  }', 'return side * (2.0 + slot * (B.slot + B.gap) + B.slot / 2);\n  }'],
    ['const OUT_Y = 0.05 + C.LANE.passage;', 'const OUT_Y = 0.05;'],
    ["if (rectsHit({ s: r.s, y: r.y, hw: r.hw + RECT_PAD, hd: r.hd + RECT_PAD }, o)) return 'obstacle';", ';'],
    // Note: G22.4: the shared floor rule also tests obstacles, so this mutant drops its wall test too.
    ["const fb = K.floorBlocked({ s: r.s, y: r.y, hs: r.hw, hy: r.hd }, R);", "const fb = K.floorBlocked({ s: r.s, y: r.y, hs: r.hw, hy: r.hd }, R, { ignore: ['wall'] });"],
    ["if (!w || w.hallY === undefined || !w.hallSegs) return;", 'return;'],
  ];
  const mut = await loadRing({ patch: (f, src) => (f === '37-routes.js' ? MUT37.reduce((t, [a, b]) => mutate.replaceOnce(t, a, b, f), src) : f === '30-ring.js' ? mutate.replaceOnce(mutate.replaceOnce(src, 'power: 0x9bc02a', 'power: 0xf0c020', f), 'const FLOOR_SAG = Math.pow(RIBL, 2) / (8 * R)', 'const FLOOR_SAG = 0', f) : src) });
  const m = evaluate(mut.H);
  mutOk('slot formula moved onto the belt (line over belt)', m.overBelt.length > 0 || m.slotY.length > 0, { overBelt: m.overBelt.length, slotY: m.slotY.length });
  mutOk('decals placed on the lane instead of outboard (OUT_Y)', m.decalInside.length > 0, m.decalInside.length);
  mutOk('free-footprint search ignores obstacles', m.onObstacle.length > 0 || m.onCrossing.length > 0, { obs: m.onObstacle.length });
  mutOk('crossing outline as wide as the crossing (V-039)', m.outline.length > 0, m.outline.length);
  mutOk('red Medical line starts 3.5 m past the fork (V-005)', m.coreRoots.length > 1, m.coreRoots);
  mutOk('exit pad 22 m beyond the stair head (V-011)', m.exitPad.length > 0, m.exitPad.length);
  mutOk('exit repeat gantries not built (V-011)', m.gantry.length > 0, m.gantry.length);
  mutOk('markings at 12 mm, inside the floor chord bulge (V-015/V-070)', m.sag.length > 0, m.sag.length);
  mutOk('30-ring.js floor markings and plates without the chord lift (FLOOR_SAG class)', m.marks.length > 0 && m.plates.length > 0, { marks: m.marks.length, plates: m.plates.length });
  mutOk('door pads not built (V-039)', m.doorPad.length > 0, m.doorPad.length);
  {
    const b0 = ship.routes.boards.find((q) => !q.failed), g0 = ship.routes.gantries[0], d0 = ship.routes.decals.find((q) => !q.failed && q.kind === 'door');
    const onBoard = stationClash(ship, stations.concat([{ id: 'synthetic.board', s: b0.s, y: b0.y, hw: 0.25 }])), onGantry = stationClash(ship, stations.concat([{ id: 'synthetic.gantry', s: g0.s, y: g0.y, hw: 0.25 }])), onPad = stationClash(ship, stations.concat([{ id: 'synthetic.pad', s: d0.s, y: (d0.y0 + d0.y1) / 2, hw: 0.25 }]));
    mutOk('a station standing under a board / a gantry / a door pad (V-015)', onBoard.length > 0 && onGantry.length > 0 && onPad.length > 0, { onBoard: onBoard.length, onGantry: onGantry.length, onPad: onPad.length });
  }
  mutOk('decision boards not built (V-014)', m.board.length > 0, m.board.length);
  mutOk('exit line ends 0.6 m beside its long line (V-070)', m.stubs.length > 0, m.stubs.length);
  mutOk('power route back to the safety-amber yellow (V-048)', m.amber.length > 0, m.amber);
  mutOk('hall lines removed', m.noHall.length > 0 && m.broken.length > 0, { noHall: m.noHall.length });

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(2); });
