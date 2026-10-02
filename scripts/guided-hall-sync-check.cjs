#!/usr/bin/env node
'use strict';
// Note: hall-table sync (Thread 013): 30-ring.js DECKB/wings vs 83-ops-plant.js zones (HALL_ADD) vs 92-ops-damage.js DECK/PEN.halls must agree, plus RC-1 ray probe on the ECLSS-A hall glazing.
// Note: RR-5/RR-6 add hall-glazing extents, deck-room zone rects and the scripts/lib/route.cjs Ops anchors, each with in-process mutants that must fail the suite (~12 s total).
// Note: evidence class Simulation verified (Node, loadShip headless, ~10 s); no browser. Usage: node scripts/guided-hall-sync-check.cjs. Exit 0 = all PASS.
const { loadShip } = require('./lib/ship-headless.cjs');
const route = require('./lib/route.cjs');

let failed = 0, quiet = false, fails = [];
const ok = (name, cond, detail) => { if (!cond) { fails.push(name); if (!quiet) failed++; } if (!quiet) console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(detail))); };
const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;

(async () => {
  const { H } = await loadShip({});
  const D = H.ops.damage, M = D.penModel, ring = H.ring, R = H.C.R_FLOOR, CIRC = 2 * Math.PI * R;
  const wrapD = (a, b) => { let d = (a - b) % CIRC; if (d > CIRC / 2) d -= CIRC; if (d < -CIRC / 2) d += CIRC; return d; };
  const YF = M.YF, rk = Object.keys(ring.deck);

  // Note: zonesSrc is replaced by the zone mutants below (fire.zones() returns fresh copies, so mutants edit a cloned list).
  let zonesSrc = () => H.ops.fire.zones();
  // Note: routeSrc/doorsSrc are replaced by the route mutants below: stale route constants and a moved ring door.
  const routeReal = () => ({ anchors: route.OPS_ANCHORS, tables: route.tables(H.ringKit.SPORT, 0) });
  let routeSrc = routeReal, doorsSrc = () => ring.doors;
  const suite = () => {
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
    const zones = zonesSrc();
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
    // Note: RR-5 every deck-room (droom) zone has a ring room of the same name and equal s-range and y-range (facade 15.5 m + hall back wall to the building back wall).
    const droomZ = zones.filter((z) => z.kind === 'droom');
    ok('83 has deck-room zones', droomZ.length >= 1, droomZ.length);
    const badD = [];
    for (const z of droomZ) {
      const word = z.label.split(/[ (]/)[0].toUpperCase();
      const hit = Object.keys(ring.wings).flatMap((k) => ring.deck[k] ? (ring.wings[k].rooms || []).filter((r) => r.band === 'b' && r.label.toUpperCase() === word).map((r) => [k, r]) : []);
      if (hit.length !== 1) { badD.push([z.key, 'ring room not found/unique', word, hit.length]); continue; }
      const [k, r] = hit[0], b = ring.deck[k], ys = [YF + b.hall[1], YF + b.D].map((v) => b.side * v);
      if (!near(wrapD(z.rect.s0, r.s0), 0, 0.05) || !near(wrapD(z.rect.s1, r.s1), 0, 0.05) || !near(Math.min(...ys), z.rect.y0) && !near(Math.max(...ys), z.rect.y1) || !near(Math.min(...ys.map(Math.abs)), Math.min(Math.abs(z.rect.y0), Math.abs(z.rect.y1))) || !near(Math.max(...ys.map(Math.abs)), Math.max(Math.abs(z.rect.y0), Math.abs(z.rect.y1)))) badD.push([z.key, z.rect, [r.s0, r.s1, ys]]);
    }
    ok('83 deck-room zone rects equal the ring room (s0..s1, hall back wall .. building back wall)', badD.length === 0, badD);
    const ringRooms = ring.wings.commons.rooms.find((r) => r.label === 'GALLEY');
    ok('83 galley zone s-range equals the ring GALLEY room', ringRooms && gal && near(wrapD(gal.rect.s0, ringRooms.s0), 0, 0.05) && near(wrapD(gal.rect.s1, ringRooms.s1), 0, 0.05), [ringRooms && [ringRooms.s0, ringRooms.s1], gal && gal.rect]);
  
    const e0 = ring.deck.eclss;
    // ---- RC-1: the ECLSS-A hall glazing sits on the real hall back wall and a ray across the hall hits it
    const e = ring.deck.eclss, back = e.side * (YF + e.hall[1]);
    const tgt = D.targets().find((x) => x.id === 'glass.window.eclss_hall');
    ok('ECLSS-A hall glazing target exists', !!tgt, null);
    ok('glazing target centre lies on the hall back wall (|y| = 15.5 + hall[1])', tgt && near(tgt.center[1], back, 0.05), tgt && [tgt.center[1], back]);
    // Note: RR-5 glazing extents: the 92 hall glass (start s, length, door gap, height band, back-wall distance) equals the ring back-band room glass (u0+0.7 .. u1-0.7, top hc-0.15, hc = the wing hallway-glass height).
    const wg = ring.wings.eclss, rb = wg.rooms.filter((r) => r.band === 'b'), HG = M.HALL_GLASS && M.HALL_GLASS.eclss, arc = M.GEO && M.GEO['glass.window.eclss_hall'] && M.GEO['glass.window.eclss_hall'].arc;
    ok('eclss has exactly one back-band room and 92 publishes HALL_GLASS', rb.length === 1 && !!HG && !!arc, [rb.length, !!HG, !!arc]);
    if (rb.length === 1 && HG && arc) {
      const r = rb[0];
      ok('glazing start s equals the ring room start + 0.7 m end margin', near(wrapD(arc.s0, r.s0 + 0.7), 0, 0.05), [arc.s0, r.s0 + 0.7]);
      ok('glazing length equals the ring room length - 1.4 m', near(arc.lu, r.s1 - r.s0 - 1.4, 0.05), [arc.lu, r.s1 - r.s0 - 1.4]);
      const gapMid = arc.skip && arc.skip[0] ? arc.s0 + (arc.skip[0][0] + arc.skip[0][1]) / 2 : NaN;
      ok('glazing door gap is centred on the ring room door', near(wrapD(gapMid, r.door), 0, 0.05), [gapMid, r.door]);
      ok('glazing top (92 HALL_GLASS.h1 and target h0 + lv) equals the ring hall glass top (hc - 0.15)', near(HG.h1, wg.hc - 0.15, 0.01) && near(arc.h0 + arc.lv, wg.hc - 0.15, 0.01), [HG.h1, arc.h0 + arc.lv, wg.hc - 0.15]);
      ok('glazing bottom (HALL_GLASS.h0 and target h0) agree', near(HG.h0, arc.h0, 0.001), [HG.h0, arc.h0]);
      ok('HALL_GLASS wall distance equals the hall back wall', near(HG.d, e0.hall[1]), [HG.d, e0.hall[1]]);
    }
    // ---- RR-6 / M-6: the Ops route anchors of scripts/lib/route.cjs against the real ring (hall centre, hall back wall, ring-door-11, entry s)
  const rv = routeSrc(), wo = ring.wings.ops, bo = ring.deck.ops, door11 = (doorsSrc() || []).find((d) => d.id === 'ring-door-11');
  const tb = rv.tables, one = (arr) => arr[0];
  ok('ring publishes ring-door-11 on the Ops hall back wall', !!door11 && near(door11.y, YF + bo.hall[1]) && near(door11.s, bo.s), door11);
  ok('route OPS_ANCHORS.hallY equals the ring Ops hall centre', near(rv.anchors.hallY, wo.hallY) && near(rv.anchors.hallY, YF + (bo.hall[0] + bo.hall[1]) / 2), [rv.anchors.hallY, wo.hallY]);
  ok('route OPS_ANCHORS.doorY equals the y of ring-door-11', !!door11 && near(rv.anchors.doorY, door11.y), [rv.anchors.doorY, door11 && door11.y]);
  ok('route opsHall rows sit on the hall centre, from the hall entry s up to before the room door', tb.opsHall.every((p) => near(p.y, wo.hallY)) && near(tb.opsHall[0].s, wo.entryS, 0.5) && tb.opsHall[1].s > wo.entryS && tb.opsHall[1].s < bo.s, [tb.opsHall, wo.entryS]);
  ok('route opsRoom row lies just inside ring-door-11 (same s, 0.5..3 m past the wall)', !!door11 && near(one(tb.opsRoom).s, door11.s, 0.5) && one(tb.opsRoom).y - door11.y > 0.5 && one(tb.opsRoom).y - door11.y < 3, [tb.opsRoom, door11 && door11.y]);
  ok('route opsDoor is outside the facade and opsInside inside it, both at the hall entry s', one(tb.opsDoor).y < YF && one(tb.opsInside).y > YF && one(tb.opsInside).y < YF + bo.hall[0] && near(one(tb.opsDoor).s, wo.entryS, 0.5) && near(one(tb.opsInside).s, wo.entryS, 0.5), [tb.opsDoor, tb.opsInside, wo.entryS]);
  const shoot = (d, u) => { const p = D.roomPt('eclss', u, d / e.D, 1.5); const rec = M.trace('hall-probe', [{ pos: p, dir: [0, e.side, 0], v: 3000, m: 0.05, rho: 2700 }]); return rec ? rec.hits.map((h) => h.surf) : []; };
    const hits = shoot(e.hall[0] + 1, 0.3);
    ok('ray across the hall (d = hall[0] + 1 -> +y, h 1.5 m) first strikes the hall glazing target', hits.length > 0 && /^glass\.window\.eclss_hall/.test(hits[0]), hits.slice(0, 4));
  
    };
  suite();
  // ---- mutants: in-process edits of the loaded tables; every one must make the suite fail (RR-5), then the table is restored
  const M2 = M, arc0 = M.GEO['glass.window.eclss_hall'].arc, HG0 = M2.HALL_GLASS.eclss;
  const cloneZones = (edit) => () => { const zz = JSON.parse(JSON.stringify(H.ops.fire.zones())); edit(zz); return zz; };
  const mutants = [
    ['glazing height h1 + 1 m (HALL_GLASS)', () => { HG0.h1 += 1; return () => { HG0.h1 -= 1; }; }],
    ['glazing height of the target geometry + 1 m', () => { arc0.lv += 1; return () => { arc0.lv -= 1; }; }],
    ['glazing start s + 5 m', () => { arc0.s0 += 5; return () => { arc0.s0 -= 5; }; }],
    ['glazing length - 3 m', () => { arc0.lu -= 3; return () => { arc0.lu += 3; }; }],
    ['deck-room zone back wall + 1 m', () => { zonesSrc = cloneZones((zz) => { const z = zz.find((x) => x.kind === 'droom'); if (z.rect.y0 < 0) z.rect.y0 -= 1; else z.rect.y1 += 1; }); return () => { zonesSrc = () => H.ops.fire.zones(); }; }],
    ['deck-room zone start s + 1 m', () => { zonesSrc = cloneZones((zz) => { zz.find((x) => x.kind === 'droom').rect.s0 += 1; }); return () => { zonesSrc = () => H.ops.fire.zones(); }; }],
    ['deck zone rect depth - 1 m', () => { zonesSrc = cloneZones((zz) => { const z = zz.find((x) => x.kind === 'deck'); if (z.rect.y1 > 0) z.rect.y1 -= 1; else z.rect.y0 += 1; }); return () => { zonesSrc = () => H.ops.fire.zones(); }; }],
    ['route hallY stale after a hall shift of 2.5 m', () => { routeSrc = () => { const r = routeReal(); return { anchors: Object.assign({}, r.anchors, { hallY: r.anchors.hallY - 2.5 }), tables: r.tables }; }; return () => { routeSrc = routeReal; }; }],
    ['route opsRoom row stale (door y - 2.5 m)', () => { routeSrc = () => { const r = routeReal(); r.tables.opsRoom = r.tables.opsRoom.map((p) => Object.assign({}, p, { y: p.y - 2.5 })); return r; }; return () => { routeSrc = routeReal; }; }],
    ['route opsHall rows off the hall centre by 2.5 m', () => { routeSrc = () => { const r = routeReal(); r.tables.opsHall = r.tables.opsHall.map((p) => Object.assign({}, p, { y: p.y + 2.5 })); return r; }; return () => { routeSrc = routeReal; }; }],
    ['ring door moved 1 m (anchors now stale)', () => { doorsSrc = () => ring.doors.map((d) => (d.id === 'ring-door-11' ? Object.assign({}, d, { y: d.y + 1 }) : d)); return () => { doorsSrc = () => ring.doors; }; }],
  ];
  for (const [name, apply] of mutants) {
    const undo = apply(); fails = []; quiet = true;
    try { suite(); } finally { quiet = false; undo(); }
    ok('mutant caught: ' + name, fails.length > 0, 'suite stayed green');
  }
  fails = []; quiet = true; suite(); quiet = false;
  ok('tables restored after the mutants (suite green again)', fails.length === 0, fails);

  console.log(failed ? 'FAIL: ' + failed : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
