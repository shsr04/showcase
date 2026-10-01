#!/usr/bin/env node
'use strict';
// Note: hall-table sync (Thread 013): 30-ring.js DECKB/wings vs 83-ops-plant.js zones (HALL_ADD) vs 92-ops-damage.js DECK/PEN.halls must agree, plus RC-1 ray probe on the ECLSS-A hall glazing.
// Note: evidence class Simulation verified (Node, loadShip headless, ~10 s); no browser. Usage: node scripts/guided-hall-sync-check.cjs. Exit 0 = all PASS.
const { loadShip } = require('./lib/ship-headless.cjs');

let failed = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); if (!cond) failed++; };
const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;

(async () => {
  const { H } = await loadShip({});
  const D = H.ops.damage, M = D.penModel, ring = H.ring, R = H.C.R_FLOOR, CIRC = 2 * Math.PI * R;
  const wrapD = (a, b) => { let d = (a - b) % CIRC; if (d > CIRC / 2) d -= CIRC; if (d < -CIRC / 2) d += CIRC; return d; };
  const YF = M.YF, rk = Object.keys(ring.deck);

  // ---- 92 DECK / PEN.halls vs the ring table
  const keys92 = Object.keys(M.DECK);
  ok('92 DECK keys all exist in the ring table', keys92.every((k) => ring.deck[k]), keys92.filter((k) => !ring.deck[k]));
  ok('92 DECK covers 14 deck facilities', keys92.length === 14, keys92.length);
  const bad92 = [];
  for (const k of keys92) {
    const a = M.DECK[k], b = ring.deck[k];
    if (a.side !== b.side || a.ls !== b.ls || !near(a.D, b.D) || !near(a.h, b.h) || !near(wrapD(a.s, b.s), 0, 0.05)) bad92.push([k, a, b]);
  }
  ok('92 DECK (s, side, ls, D, h) equals ring DECKB for every shared facility', bad92.length === 0, bad92);
  ok('PEN.halls equals ring hall [dA, dB] of every deck facility', rk.every((k) => near(ring.deck[k].hall[0], M.PEN.halls[0]) && near(ring.deck[k].hall[1], M.PEN.halls[1])), rk.map((k) => [k, ring.deck[k].hall]));
  ok('ring wings built hall edges (hA, hB) equal PEN.halls', rk.every((k) => !ring.wings[k] || (near(ring.wings[k].hA, M.PEN.halls[0]) && near(ring.wings[k].hB, M.PEN.halls[1]))), rk.map((k) => ring.wings[k] && [k, ring.wings[k].hA, ring.wings[k].hB]));
  const badC = keys92.filter((k) => ring.wings[k] && !near(ring.wings[k].hallH, M.hallCeil(k)));
  ok('92 hall ceiling height equals the ring wing hallH for every facility', badC.length === 0, badC.map((k) => [k, ring.wings[k].hallH, M.hallCeil(k)]));

  // ---- 83 zones vs the ring table
  const zones = H.ops.fire.zones();
  const deckZ = zones.filter((z) => z.kind === 'deck');
  ok('83 has deck zones', deckZ.length >= 7, deckZ.length);
  const bad83 = [];
  for (const z of deckZ) {
    const b = ring.deck[z.key];
    if (!b) { bad83.push([z.key, 'not in ring']); continue; }
    const yIn = b.side * YF, yOut = b.side * (YF + b.D), r = z.rect;
    if (!near(Math.min(yIn, yOut), r.y0) || !near(Math.max(yIn, yOut), r.y1) || !near(wrapD(r.s0, b.s - b.ls), 0, 0.05) || !near(wrapD(r.s1, b.s + b.ls), 0, 0.05)) bad83.push([z.key, r, [b.s, b.ls, b.side, b.D]]);
  }
  ok('83 deck zone rects equal the ring footprint (facade 15.5 m to back wall, s +- ls)', bad83.length === 0, bad83);
  const gal = zones.find((z) => z.key === 'galley'), com = ring.deck.commons;
  ok('83 galley zone starts at the ring hall back wall and ends at the commons back wall', gal && near(Math.abs(gal.rect.y0 < 0 ? gal.rect.y1 : gal.rect.y0), YF + com.hall[1]) && near(Math.max(Math.abs(gal.rect.y0), Math.abs(gal.rect.y1)), YF + com.D), gal && gal.rect);
  const ringRooms = ring.wings.commons.rooms.find((r) => r.label === 'GALLEY');
  ok('83 galley zone s-range equals the ring GALLEY room', ringRooms && gal && near(wrapD(gal.rect.s0, ringRooms.s0), 0, 0.05) && near(wrapD(gal.rect.s1, ringRooms.s1), 0, 0.05), [ringRooms && [ringRooms.s0, ringRooms.s1], gal && gal.rect]);

  // ---- RC-1: the ECLSS-A hall glazing sits on the real hall back wall and a ray across the hall hits it
  const e = ring.deck.eclss, back = e.side * (YF + e.hall[1]);
  const tgt = D.targets().find((x) => x.id === 'glass.window.eclss_hall');
  ok('ECLSS-A hall glazing target exists', !!tgt, null);
  ok('glazing target centre lies on the hall back wall (|y| = 15.5 + hall[1])', tgt && near(tgt.center[1], back, 0.05), tgt && [tgt.center[1], back]);
  const shoot = (d, u) => { const p = D.roomPt('eclss', u, d / e.D, 1.5); const rec = M.trace('hall-probe', [{ pos: p, dir: [0, e.side, 0], v: 3000, m: 0.05, rho: 2700 }]); return rec ? rec.hits.map((h) => h.surf) : []; };
  const hits = shoot(e.hall[0] + 1, 0.3);
  ok('ray across the hall (d = hall[0] + 1 -> +y, h 1.5 m) first strikes the hall glazing target', hits.length > 0 && /^glass\.window\.eclss_hall/.test(hits[0]), hits.slice(0, 4));

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
