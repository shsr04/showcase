'use strict';
/* ==== 37-routes.js ==== */
window.__halcyonFile = "37-routes.js";
{ try {
// Note: ROUTES module (spec F5): continuous functional floor lines with integrated labels. Colour = function (static, never an alarm state); the name and arrow carry the same information.
// Note: data-driven: one line pair per deck facility (spoke lobby to its entrance, both ways), plus the Home Core opening route and the Medical branch. Geometry only, no colliders.
(() => {
  const C = H.C, geo = H.geo, v3 = H.v3, m4 = H.m4;
  const R = C.R_FLOOR, CIRC = C.TAU * R, FR = C.HOME_CORE.floorRho;
  const Z = C.ZONE_RING, YF = 15.5, PLAZA = 21.5;
  const wrapS = (s) => ((s % CIRC) + CIRC) % CIRC;
  const FN_NAME = { ops: 'OPERATIONS', medical: 'MEDICAL', fab: 'FABRICATION', science: 'SCIENCE', garden: 'GARDEN', thermal: 'THERMAL', power: 'POWER', water: 'WATER', stores: 'STORES', comms: 'COMMS' };
  // Note: short facility names for the lane labels; keys are the DECKB keys of 30-ring.js.
  const SHORT = { ops: 'OPERATIONS', commons: 'CREW COMMONS', science: 'SCIENCE WING', observatory: 'OBSERVATORY', growA: 'GROW HALL A', growB: 'GROW HALL B', crops: 'CROP BAYS', aqua: 'AQUAPONICS & STORES', mh1: 'MACHINE HALL 1', mh2: 'MACHINE HALL 2', pwr: 'POWER CONDITIONING', switch: 'SWITCHGEAR', eclss: 'ECLSS-A', water: 'WATER RECOVERY', fab: 'FABRICATION HALL', hull: 'HULL ACCESS' };
  // Note: lane order across the walkway centre (|y| < 3); fixed per function so a line never changes lane between facilities.
  const LANE = { ops: 0, comms: 0.55, thermal: -0.55, power: 1.1, fab: -1.1, stores: 1.65, science: -1.65, garden: 2.2, water: -2.2, medical: 2.65 };
  const LINE_W = 0.24, PAD_H = 1.15, PX = 0.04, YS = 2.0;
  const cream = 0xf4efe2;
  let K = null;
  const buckets = new Map();
  const stats = { lines: 0, labels: 0, quads: 0, legs: [], samples: [] };
  function mbOf(s, base, kind) {
    const key = kind + (base === R ? 'd' : 'l') + Math.floor(wrapS(s) / 80);
    let b = buckets.get(key);
    if (!b) { b = { mb: new H.MeshBuilder(2048), maxDist: kind === 'L' ? 260 : 90 }; buckets.set(key, b); }
    return b.mb;
  }
  const paint = (mb, col, h) => mb.setColor(col, 0.55).setMat(0, h || 0, 0, Z);
  // Note: flat quad on the floor from four (s, y) corners at height h above the floor of radius rho; wound so its normal faces up (toward the axis).
  function flat(mb, pts, rho, h) {
    const P = pts.map(([s, y]) => geo.cyl(wrapS(s) / R, y, rho - h));
    const up = geo.up(P[0]);
    const n = v3.cross([0, 0, 0], [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], [P[3][0] - P[0][0], P[3][1] - P[0][1], P[3][2] - P[0][2]]);
    if (v3.dot(n, up) < 0) P.reverse();
    mb.quad(P[0], P[1], P[2], P[3]);
    stats.quads++;
  }
  // Note: polyline strip of width w; segments are cut every 6 m so the strip follows the ring curvature.
  function strip(pts, base, col, w = LINE_W, h = 0.012) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [s0, y0] = pts[i], [s1, y1] = pts[i + 1], len = Math.hypot(s1 - s0, y1 - y0);
      if (len < 1e-3) continue;
      const nx = -(y1 - y0) / len * (w / 2), ny = (s1 - s0) / len * (w / 2), n = Math.max(1, Math.ceil(len / 6));
      for (let k = 0; k < n; k++) {
        const a = k / n, b = (k + 1) / n, sa = s0 + (s1 - s0) * a, ya = y0 + (y1 - y0) * a, sb = s0 + (s1 - s0) * b, yb = y0 + (y1 - y0) * b;
        const mb = mbOf((sa + sb) / 2, base, 'L');
        paint(mb, col);
        stats.samples.push([sa, ya, base, 0], [(sa + sb) / 2, (ya + yb) / 2, base, 0], [sb, yb, base, 0]);
        flat(mb, [[sa + nx, ya + ny], [sb + nx, yb + ny], [sb - nx, yb - ny], [sa - nx, ya - ny]], base, h);
      }
    }
    stats.lines++;
  }
  // Note: coloured pad with one or two text rows, readable by a walker moving along +s / -s (opt.axis 's', default) or +y / -y (opt.axis 'y'); the first row sits at the far end (text up = walking direction).
  // Note: a '@' in a row text becomes a lateral arrow toward opt.to = [ds, dy] (a world direction on the floor) as seen by that walker.
  function decal(s, y, dir, rows, col, base = R, opt = {}) {
    const ax = opt.axis === 'y', mb = mbOf(s, base, 'D');
    const w = Math.max(...rows.map((r) => K.textW(r.t, r.px || PX))) + 0.5, len = rows.length > 1 ? PAD_H * 1.55 : PAD_H;
    paint(mb, col);
    stats.samples.push([s, y, base, 0]);
    if (ax) flat(mb, [[s - w / 2, y - len / 2], [s + w / 2, y - len / 2], [s + w / 2, y + len / 2], [s - w / 2, y + len / 2]], base, 0.016);
    else flat(mb, [[s - len / 2, y - w / 2], [s + len / 2, y - w / 2], [s + len / 2, y + w / 2], [s - len / 2, y + w / 2]], base, 0.016);
    let off = len / 2 - 0.12;
    rows.forEach((r) => {
      const px = r.px || PX, hgt = px * 7 * YS, sRow = ax ? s : s + dir * (off - hgt / 2), yRow = ax ? y + dir * (off - hgt / 2) : y;
      const M = ax ? plateY(sRow, yRow, dir, base) : K.plateM(sRow, yRow, 0.02, dir > 0 ? 'floor+' : 'floor-', base);
      let t = r.t;
      if (t.indexOf('@') >= 0) {
        const tg = geo.tangent([M[12], M[13], M[14]]), d = opt.to || [1, 0], dv = [tg[0] * d[0], d[1], tg[2] * d[0]];
        t = t.replace('@', v3.dot(dv, [M[0], M[1], M[2]]) > 0 ? '→' : '←');
      }
      paint(mb, cream, 0);
      K.text(mb, t, M, px, 0, YS);
      off -= hgt + 0.12;
    });
    stats.labels++;
  }
  // Note: floor plate whose text-up is +y (dir > 0) or -y (dir < 0): x = up-direction x floor normal, as in plateM.
  function plateY(s, y, dir, base) {
    const p = geo.cyl(wrapS(s) / R, y, base - 0.02), n = geo.up(p), tu = [0, dir > 0 ? 1 : -1, 0], x = v3.cross([0, 0, 0], tu, n);
    return m4.fromBasis(m4.create(), x, tu, n, p, 1);
  }
  // Note: arrow glyph for a lateral direction (toward +y or -y) as seen by a walker reading a floor plate moving along dir.
  function latArrow(dir, toY, s, y, base) {
    const face = dir > 0 ? 'floor+' : 'floor-', M = K.plateM(s, y, 0.02, face, base), xy = M[1];
    return (xy > 0) === (toY > 0) ? '→' : '←';
  }
  const km = (d) => (Math.abs(d) / 1000).toFixed(1);

  // ---------------------------------------------------------------- deck facility legs
  function deckLegs() {
    const wings = H.ring.wings, deck = H.ring.deck;
    for (const key of Object.keys(deck)) {
      const fn = K.WING_FUNC[key], w = wings[key];
      if (!fn || !w || !w.deck) continue;
      const col = K.ROUTE_COL[fn], lane = LANE[fn], sg = w.side || (w.dir > 0 ? 1 : -1), se = w.entryS, k = Math.floor(se / K.SP);
      const name = SHORT[key] || deck[key].label.toUpperCase(), fname = FN_NAME[fn];
      const ends = [{ s: k * K.SP + PLAZA, spoke: C.SPOKE_LABELS[k % 6] }, { s: (k + 1) * K.SP - PLAZA, spoke: C.SPOKE_LABELS[(k + 1) % 6] }];
      for (const [i, e] of ends.entries()) {
        // Note: leg from the lobby plaza edge to the crossing in front of the entrance; the walker's direction toward the facility is +s on the first leg and -s on the second.
        const dirTo = i === 0 ? 1 : -1, dist = Math.abs(se - e.s);
        strip([[e.s, lane], [se, lane]], R, col);
        // Note: crossing from the lane to the entrance facade (through the apron crosswalk).
        if (i === 0) strip([[se, lane], [se, sg * (YF - 0.4)]], R, col);
        const n = Math.max(1, Math.round(dist / 300)), off = Object.keys(LANE).indexOf(fn) * 4;
        // Note: the line stops at the lobby plaza: the lift to the hub garden is the discontinuity, named with its destination (F5).
        decal(e.s + dirTo * (6 + off), lane, -dirTo, [{ t: 'SPOKE ' + e.spoke + ' LIFTS', px: 0.05 }, { t: 'HUB GARDEN ↑ · ' + fname + ' LINE ENDS', px: 0.034 }], col);
        for (let j = 0; j < n; j++) {
          const t = 40 + off + j * 300;
          if (t > dist - 30) break;
          const sp = e.s + dirTo * t, rem = dist - t;
          decal(sp, lane, dirTo, [{ t: fname, px: 0.05 }, { t: name + ' ↑ ' + km(rem) + ' KM', px: 0.034 }], col);
          decal(sp + dirTo * 3.4, lane, -dirTo, [{ t: 'SPOKE ' + e.spoke, px: 0.05 }, { t: 'LIFT · ' + km(t) + ' KM ↑', px: 0.034 }], col);
        }
        // Note: junction decals shortly before the crossing, one per direction, with the lateral arrow computed from the plate face.
        const sj = se - dirTo * 4.2, ar = latArrow(dirTo, sg, sj, lane, R);
        decal(sj, lane, dirTo, [{ t: fname, px: 0.05 }, { t: name + ' ' + ar, px: 0.04 }], col);
        stats.legs.push({ key, fn, from: e.spoke, dist: Math.round(dist) });
      }
    }
  }

  // Note: stair treads: tread k tops out at R + (k + 1) * 0.175 and runs 0.3 m along +s from sP - 9 + 0.3 k; the line follows each tread at lateral position yc.
  function treads(sP, yc, col) {
    const mbS = mbOf(sP, FR, 'L');
    paint(mbS, col);
    for (let k = 0; k < 60; k++) {
      const u0 = -9 + k * 0.3, rho = R + (k + 1) * 0.175;
      stats.samples.push([sP + u0 + 0.15, yc, rho, 1]);
      flat(mbS, [[sP + u0, yc - 0.15], [sP + u0 + 0.3, yc - 0.15], [sP + u0 + 0.3, yc + 0.15], [sP + u0, yc + 0.15]], rho, 0.006);
    }
    stats.lines++;
  }

  // ---------------------------------------------------------------- below-deck level portals: lobby -> lane -> stair head -> treads -> landing -> level entrance
  function portalLegs() {
    const lv = H.ring.levels;
    for (const key of Object.keys(lv)) {
      const L = lv[key], fn = K.WING_FUNC[key];
      if (key === 'core' || !fn) continue;
      const col = K.ROUTE_COL[fn], lane = LANE[fn], sP = L.sP, sg = L.side, k = Math.floor(sP / K.SP), yc = sg * 20;
      const name = (L.plate || L.label).toUpperCase();
      const sx = sP - 14;
      // Note: both lobby legs end at the crossing point 14 m before the stair head, then the line crosses to the stair axis.
      strip([[k * K.SP + PLAZA, lane], [sx, lane]], R, col);
      strip([[(k + 1) * K.SP - PLAZA, lane], [sx, lane]], R, col);
      strip([[sx, lane], [sx, yc], [sP - 9.1, yc]], R, col, 0.3);
      decal(sx - 3, lane, 1, [{ t: name.split(' · ')[0], px: 0.05 }, { t: 'DECK −2 ' + (sg > 0 ? '→' : '←') + ' STAIRS · LIFT', px: 0.034 }], col);
      treads(sP, yc, col);
      // Note: landing and passage to the level entrance (FR floor), then the wing hall line takes over.
      strip([[sP + 9.1, yc], [sP + 10.5, yc], [sP + 10.5, sg * 15.2]], FR, col, 0.3);
      decal(sP + 10.5, sg * 16.2, -1, [{ t: name.split(' · ')[0] + ' ↑', px: 0.04 }], col, FR);
    }
  }

  // ---------------------------------------------------------------- Home Core opening route (F1) and Medical branch
  function homeCore() {
    const U = (u) => K.SPORT + u, red = K.ROUTE_COL.medical, blue = K.ROUTE_COL.ops;
    // Note: hall: cabin C-09 doorway -> hall centre -> portal corridor mouth -> landing (Ops line, dark blue).
    strip([[U(-28), 3.4], [U(-28), 0], [U(10.5), 0], [U(10.5), -16.6], [U(10.5), -20], [U(8.9), -20]], FR, blue, 0.3, 0.012);
    // Note: cabin approach and hall junction: walkers face -y out of C-09, so these pads read along -y; the junction names the exit and the line colour.
    strip([[U(-28), 6.2], [U(-28), 3.4]], FR, blue, 0.3, 0.012);
    decal(U(-28), 5.3, -1, [{ t: 'HALL ↑', px: 0.05 }], blue, FR, { axis: 'y' });
    decal(U(-28), 1.9, -1, [{ t: 'RING DECK @', px: 0.05 }, { t: 'OPERATIONS · DARK BLUE LINE', px: 0.03 }], blue, FR, { axis: 'y', to: [1, 0] });
    decal(U(-14), 0, 1, [{ t: 'RING DECK →', px: 0.05 }, { t: 'STAIRS AND LIFT', px: 0.034 }], blue, FR);
    decal(U(-14), 0, -1, [{ t: 'C-09 · HOME CORE HALL', px: 0.04 }], blue, FR);
    decal(U(10.5), -9, -1, [{ t: 'RING DECK ↑', px: 0.044 }, { t: 'STAIRS · LIFT', px: 0.034 }], blue, FR, { axis: 'y' });
    decal(U(10.5), -12, 1, [{ t: 'HOME CORE HALL ↑', px: 0.034 }], blue, FR, { axis: 'y' });
    // Note: Medical branch keeps the established red line.
    strip([[U(14), 0], [U(52), 0]], FR, red, 0.3, 0.012);
    decal(U(24), 0, 1, [{ t: 'MEDICAL CENTRE ↑', px: 0.05 }], red, FR);
    decal(U(24), 0, -1, [{ t: 'HOME CORE HALL ↑', px: 0.04 }], red, FR);
    treads(K.SPORT, -20, blue);
    // Note: deck exit: from the stair head the Ops line bends to the walkway lane and joins the facility legs; the same bend serves the Medical surface exit.
    const exit = (sx, sgn) => {
      strip([[sx - 9.1, -20 * sgn], [sx - 20, -20 * sgn], [sx - 38, LANE.ops], [sx - 60, LANE.ops]], R, blue, 0.3);
      decal(sx - 22, -20 * sgn, -1, [{ t: 'OPERATIONS ↑', px: 0.05 }, { t: 'SECTOR 1 · SPOKE A', px: 0.034 }], blue);
      decal(sx - 22 + 3.4, -20 * sgn, 1, [{ t: 'STAIRS · HOME CORE', px: 0.04 }], blue);
    };
    exit(K.SPORT, 1);
    // Note: Medical exit: its portal is on side +1 (y = +20); it joins the Ops lane the same way.
    const SM = K.SPORT + 120;
    strip([[SM - 9.1, 20], [SM - 20, 20], [SM - 38, LANE.ops], [SM - 60, LANE.ops]], R, blue, 0.3);
    decal(SM - 22, 20, -1, [{ t: 'OPERATIONS ↑', px: 0.05 }, { t: 'SECTOR 1 · SPOKE A', px: 0.034 }], blue);
    // Note: lift arrival (C-033): the deck door faces -s at u 14.5 of the portal; the line leaves the strip in front of it (u 13.6) sideways to the lane, clear of the pit-end seal.
    strip([[K.SPORT + 13.6, -20], [K.SPORT + 13.6, -15.6], [K.SPORT + 11, LANE.ops], [K.SPORT - 20, LANE.ops]], R, blue, 0.3);
    decal(K.SPORT + 14.4, -12.6, -1, [{ t: 'OPERATIONS ←', px: 0.04 }, { t: 'RING DECK · LIFT EXIT', px: 0.03 }], blue);
  }

  // ---------------------------------------------------------------- sector gates (F3): legend plates that explain the isolation model on both faces of every bulkhead
  // Note: the bulkhead keeps its pedestrian passages (lower) and the stowed membrane cassette in the arch; the plates only name them. They add no collider.
  function gateLegends() {
    const th = C.GATE_THETA || [];
    for (let gi = 0; gi < th.length; gi++) {
      const gs = th[gi] * R, k = Math.floor(C.GATE_CHUNKS[gi] / 16), name = 'GATE ' + C.SPOKE_LABELS[k] + (C.GATE_CHUNKS[gi] % 16 === 4 ? '1' : '2');
      const mb = mbOf(gs, R, 'D');
      for (const sg of [-1, 1]) {
        const face = sg > 0 ? 't+' : 't-', s = gs + sg * 0.41;
        K.sign(mb, s, 0, 4.4, face, 'PEDESTRIAN PASSAGE · ' + name, 0.05, 0xf4f6f7, 0x1b2127, R, K.ROUTE_COL.ops, { depth: 0.04, site: 'gate-legend', mount: 'wall' });
        K.sign(mb, s, 0, 5.45, face, 'EMERGENCY MEMBRANE ABOVE · SEALS THE ARCH', 0.04, 0xf4f6f7, 0x1b2127, R, 0xd8342c, { depth: 0.04, site: 'gate-legend', mount: 'wall' });
      }
    }
  }

  H.addModule({
    name: 'routes',
    order: 31,
    label: 'Marking the routes',
    init() {
      K = H.ringKit;
      if (!K || !H.ring) { H.warn('routes: ring toolkit missing; no floor lines'); return; }
      const t0 = performance.now();
      deckLegs();
      portalLegs();
      homeCore();
      gateLegends();
      for (const b of buckets.values()) H.render.addStatic({ mesh: b.mb.upload(), castShadow: false, maxDist: b.maxDist });
      H.routes = { stats: { lines: stats.lines, labels: stats.labels, quads: stats.quads, buckets: buckets.size, ms: Math.round(performance.now() - t0) }, legs: stats.legs, samples: stats.samples, lane: LANE, colours: K.ROUTE_COL };
    },
  });
})();
} catch (e) { __halcyonFileError("37-routes.js", e); } }
