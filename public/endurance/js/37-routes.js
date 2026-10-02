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
  // Note: E-037 bundle: the route lines leave the belt and run directly beside it, per (segment, side) at most two lines (London Underground style) on the facility's own side; slot order follows FN_ORDER (a fixed function order), so a line never swaps slots.
  const B = C.LANE.bundle, FN_ORDER = Object.keys(FN_NAME), SLOT_MAX = Math.floor((B.outer - B.inner + B.gap) / (B.slot + B.gap) + 1e-9);
  const LINE_W = B.slot, H_LINE = 0.012, H_CROSS = 0.018, H_HALL = 0.03, PAD_H = 1.15, PX = 0.04, YS = 2.0;
  const OUT_Y = 0.05 + C.LANE.passage;
  const segOf = (s) => Math.floor(wrapS(s) / (C.TAU / C.N_SPOKES * R));
  // Note: bundle table: key 'segment|side' -> set of functions present, filled from the same facility registries the legs are drawn from.
  const bundleFns = new Map();
  const bundleAdd = (seg, side, fn) => { const k = seg + '|' + side; if (!bundleFns.has(k)) bundleFns.set(k, new Set()); bundleFns.get(k).add(fn); };
  const bundleOrder = (seg, side) => FN_ORDER.filter((f) => (bundleFns.get(seg + '|' + side) || new Set()).has(f));
  // Note: lateral centre of the line slot of function fn in (segment, side); the slot is the function's rank among the functions present there.
  function bundleY(seg, side, fn) {
    const slot = bundleOrder(seg, side).indexOf(fn);
    if (slot < 0) { H.warn('routes: function ' + fn + ' not in bundle ' + seg + '|' + side); return side * (B.inner + B.slot / 2); }
    return side * (B.inner + slot * (B.slot + B.gap) + B.slot / 2);
  }
  const cream = 0xf4efe2;
  let K = null;
  const buckets = new Map();
  const stats = { lines: 0, labels: 0, quads: 0, legs: [], samples: [], recs: [], decals: [], crossings: [], decalsMoved: 0, decalsFailed: 0 };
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
  // Note: recorded line: stats.recs keeps every bundle/hall line (function, kind, segment, side, slot, centre y, s range, width) for the route-line check.
  function line(rec, pts, base, col, w = LINE_W, h = H_LINE) {
    strip(pts, base, col, w, h);
    stats.recs.push(Object.assign({ pts: pts.map((q) => q.slice()), base, w, h, col }, rec));
  }
  // Note: free-footprint search for outboard decals: real deck obstacles (bucketed by s), gate hatch, spoke plaza, entrance apron, line crossings and decals already placed.
  const BUCKET = 40, RECT_PAD = 0.15;
  let obsBuckets = null, nb = 0;
  const wrapD = (a, b) => ((((a - b) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2;
  function obstacleBuckets() {
    if (obsBuckets) return obsBuckets;
    obsBuckets = new Map(); nb = Math.ceil(CIRC / BUCKET);
    for (const o of (H.ring.obstacles || [])) {
      if (o.rho0 !== undefined || o.tag !== 'ring') continue;
      const an = o.angle || 0, hw = o.type === 'circle' ? o.r : Math.abs(o.hw * Math.cos(an)) + Math.abs(o.hd * Math.sin(an)), hd = o.type === 'circle' ? o.r : Math.abs(o.hw * Math.sin(an)) + Math.abs(o.hd * Math.cos(an));
      if (Math.abs(o.y) - hd > 16 || Math.abs(o.y) + hd < OUT_Y - RECT_PAD) continue;
      const rec = { s: o.s, y: o.y, hw, hd };
      for (let b = Math.floor((o.s - hw) / BUCKET); b <= Math.floor((o.s + hw) / BUCKET); b++) { const k = ((b % nb) + nb) % nb; if (!obsBuckets.has(k)) obsBuckets.set(k, []); obsBuckets.get(k).push(rec); }
    }
    return obsBuckets;
  }
  const rectsHit = (a, b) => Math.abs(wrapD(a.s, b.s)) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hd + b.hd;
  const claimed = [];
  // Note: pad rect = {s, y, hw, hd} (centre, half sizes); blocked by any obstacle, claimed rect, gate hatch band or spoke plaza.
  function padBlocked(r) {
    const bk = obstacleBuckets();
    for (let b = Math.floor((r.s - r.hw) / BUCKET); b <= Math.floor((r.s + r.hw) / BUCKET); b++) {
      const list = bk.get(((b % nb) + nb) % nb);
      if (list) for (const o of list) if (rectsHit({ s: r.s, y: r.y, hw: r.hw + RECT_PAD, hd: r.hd + RECT_PAD }, o)) return 'obstacle';
    }
    for (const c of claimed) if (rectsHit(r, c)) return c.why;
    for (const g of (C.GATE_THETA || [])) if (Math.abs(wrapD(r.s, g * R)) < 5.4 + r.hw) return 'gate hatch';
    const spk = C.TAU / C.N_SPOKES * R, sl = Math.abs(wrapS(r.s) - spk * Math.round(wrapS(r.s) / spk)), dx = Math.max(0, sl - r.hw), dy = Math.max(0, Math.abs(r.y) - r.hd);
    if (Math.hypot(dx, dy) < 24) return 'spoke plaza';
    return null;
  }
  function padSize(rows) {
    const w = Math.max(...rows.map((r) => K.textW(r.t, r.px || PX))) + 0.5, len = rows.length > 1 ? PAD_H * 1.55 : PAD_H;
    return { w, len };
  }
  // Note: decal outboard of the line bundle on the facility's side (y from OUT_Y), text and colour unchanged; s moves along the lane to the nearest free footprint (offsets tried alternately, nearest first, or only the given ones).
  function decalOut(s, side, dir, rows, col, key, fn, offsets) {
    const { w, len } = padSize(rows), yc = side * (OUT_Y + w / 2);
    const offs = offsets || [0].concat(...Array.from({ length: 50 }, (_, i) => [(i + 1) * 1.2, -(i + 1) * 1.2]));
    for (const d of offs) {
      const r = { s: s + d, y: yc, hw: len / 2, hd: w / 2, why: 'decal' };
      if (padBlocked(r)) continue;
      claimed.push(r);
      decal(s + d, yc, dir, rows, col);
      stats.decals.push({ key, fn, side, s: wrapS(s + d), moved: Math.abs(d), s0: wrapS(s + d - len / 2), s1: wrapS(s + d + len / 2), y0: yc - w / 2, y1: yc + w / 2, text: rows.map((q) => q.t).join(' / ') });
      if (d) stats.decalsMoved++;
      return true;
    }
    stats.decalsFailed++; stats.decals.push({ key, fn, side, failed: true, s, text: rows.map((q) => q.t).join(' / ') });
    return false;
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

  // ---------------------------------------------------------------- bundle registry: which functions run beside the belt in which (segment, side)
  const deckFacilities = () => {
    const wings = H.ring.wings, deck = H.ring.deck, out = [];
    for (const key of Object.keys(deck)) {
      const fn = K.WING_FUNC[key], w = wings[key];
      if (!fn || !w || !w.deck) continue;
      const sg = w.side || (w.dir > 0 ? 1 : -1);
      out.push({ key, fn, w, sg, se: w.entryS, k: segOf(w.entryS), label: deck[key].label });
    }
    return out;
  };
  const levelFacilities = () => {
    const lv = H.ring.levels, out = [];
    for (const key of Object.keys(lv)) {
      const L = lv[key], fn = K.WING_FUNC[key];
      if (key === 'core' || !fn) continue;
      out.push({ key, fn, L, sg: L.side, k: segOf(L.sP), w: H.ring.wings[key] });
    }
    return out;
  };
  // Note: Home Core exits (stair head and lift arrival on side -1, Medical exit on side +1) join the Ops line in the bundle of their own side.
  const hcExits = () => [{ s: K.SPORT, side: -1 }, { s: K.SPORT + 120, side: 1 }];
  function registerBundle() {
    for (const f of deckFacilities()) bundleAdd(f.k, f.sg, f.fn);
    for (const f of levelFacilities()) bundleAdd(f.k, f.sg, f.fn);
    for (const e of hcExits()) bundleAdd(segOf(e.s), e.side, 'ops');
  }

  // ---------------------------------------------------------------- deck facility legs
  // Note: lines beside the belt on the facility's own side; the crossing to the entrance starts at the line's slot, so no line ever crosses a belt; hall lines continue inside the facility.
  function hallLine(f, col, base) {
    const w = f.w; if (!w || w.hallY === undefined || !w.hallSegs) return;
    const h = base === R ? H_HALL : H_LINE;
    line({ fn: f.fn, kind: 'hall', key: f.key, seg: f.k, side: f.sg }, [[f.se, f.sg * (base === R ? YF - 0.4 : 15.2)], [f.se, w.hallY]], base, col, B.slot, h);
    for (const [a, b] of w.hallSegs) if (b - a > 4) line({ fn: f.fn, kind: 'hall', key: f.key, seg: f.k, side: f.sg }, [[a + 1, w.hallY], [b - 1, w.hallY]], base, col, B.slot, h);
  }
  function deckLegs(pending) {
    for (const f of deckFacilities()) {
      const { key, fn, sg, se, k, label } = f, col = K.ROUTE_COL[fn], y = bundleY(k, sg, fn);
      const name = SHORT[key] || label.toUpperCase(), fname = FN_NAME[fn];
      const ends = [{ s: k * K.SP + PLAZA, spoke: C.SPOKE_LABELS[k % 6] }, { s: (k + 1) * K.SP - PLAZA, spoke: C.SPOKE_LABELS[(k + 1) % 6] }];
      for (const [i, e] of ends.entries()) {
        // Note: leg from the lobby plaza edge to the crossing in front of the entrance; the walker's direction toward the facility is +s on the first leg and -s on the second.
        const dirTo = i === 0 ? 1 : -1, dist = Math.abs(se - e.s);
        line({ fn, kind: 'long', key, seg: k, side: sg, slot: bundleOrder(k, sg).indexOf(fn), y }, [[e.s, y], [se, y]], R, col);
        // Note: crossing from the line's slot to the entrance facade (through the apron crosswalk); drawn above the longitudinal lines, so a facility farther in never leaves a gap in the outer line.
        if (i === 0) { line({ fn, kind: 'cross', key, seg: k, side: sg, y }, [[se, y], [se, sg * (YF - 0.4)]], R, col, LINE_W, H_CROSS); stats.crossings.push({ key, fn, s: se, side: sg, y0: Math.abs(y), y1: YF - 0.4 }); hallLine(f, col, R); }
        const n = Math.max(1, Math.round(dist / 300)), off = FN_ORDER.indexOf(fn) * 4;
        // Note: the line stops at the lobby plaza: the lift to the hub garden is the discontinuity, named with its destination (F5).
        pending.push({ s: e.s + dirTo * (6 + off), side: sg, dir: -dirTo, rows: [{ t: 'SPOKE ' + e.spoke + ' LIFTS', px: 0.05 }, { t: 'HUB GARDEN ↑ · ' + fname + ' LINE ENDS', px: 0.034 }], col, key, fn });
        for (let j = 0; j < n; j++) {
          const t = 40 + off + j * 300;
          if (t > dist - 30) break;
          const sp = e.s + dirTo * t, rem = dist - t;
          pending.push({ s: sp, side: sg, dir: dirTo, rows: [{ t: fname, px: 0.05 }, { t: name + ' ↑ ' + km(rem) + ' KM', px: 0.034 }], col, key, fn });
          pending.push({ s: sp + dirTo * 3.4, side: sg, dir: -dirTo, rows: [{ t: 'SPOKE ' + e.spoke, px: 0.05 }, { t: 'LIFT · ' + km(t) + ' KM ↑', px: 0.034 }], col, key, fn });
        }
        // Note: junction decals shortly before the crossing, one per direction, with the lateral arrow computed from the plate face; only the approach side is searched.
        const sj = se - dirTo * 4.2, ar = latArrow(dirTo, sg, sj, sg * OUT_Y, R);
        pending.push({ s: sj, side: sg, dir: dirTo, rows: [{ t: fname, px: 0.05 }, { t: name + ' ' + ar, px: 0.04 }], col, key, fn, offsets: Array.from({ length: 12 }, (_, q) => -dirTo * q * 1.2) });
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

  // ---------------------------------------------------------------- below-deck level portals: lobby -> bundle -> stair head -> treads -> landing -> level entrance -> level hall
  function portalLegs(pending) {
    for (const f of levelFacilities()) {
      const { key, fn, L, sg, k } = f, col = K.ROUTE_COL[fn], sP = L.sP, yc = sg * 20, y = bundleY(k, sg, fn);
      const name = (L.plate || L.label).toUpperCase();
      const sx = sP - 14, rec = { fn, key, seg: k, side: sg, slot: bundleOrder(k, sg).indexOf(fn), y };
      // Note: both lobby legs end at the crossing point 14 m before the stair head, then the line crosses from its slot to the stair axis.
      line(Object.assign({ kind: 'long' }, rec), [[k * K.SP + PLAZA, y], [sx, y]], R, col);
      line(Object.assign({ kind: 'long' }, rec), [[(k + 1) * K.SP - PLAZA, y], [sx, y]], R, col);
      line(Object.assign({ kind: 'cross' }, rec), [[sx, y], [sx, yc], [sP - 9.1, yc]], R, col, 0.3, H_CROSS);
      stats.crossings.push({ key, fn, s: sx, side: sg, y0: Math.abs(y), y1: 20 });
      pending.push({ s: sx - 3, side: sg, dir: 1, rows: [{ t: name.split(' · ')[0], px: 0.05 }, { t: 'DECK −2 ' + (sg > 0 ? '→' : '←') + ' STAIRS · LIFT', px: 0.034 }], col, key, fn });
      treads(sP, yc, col);
      // Note: landing and passage to the level entrance (FR floor), then the wing hall line takes over.
      strip([[sP + 9.1, yc], [sP + 10.5, yc], [sP + 10.5, sg * 15.2]], FR, col, 0.3);
      decal(sP + 10.5, sg * 16.2, -1, [{ t: name.split(' · ')[0] + ' ↑', px: 0.04 }], col, FR);
      if (f.w) hallLine({ key, fn, k, sg, se: sP + 10.5, w: f.w }, col, FR);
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
      const yo = bundleY(segOf(sx - 38), -sgn, 'ops');
      line({ fn: 'ops', kind: 'exit', key: 'homecore', seg: segOf(sx - 38), side: -sgn, y: yo }, [[sx - 9.1, -20 * sgn], [sx - 20, -20 * sgn], [sx - 38, yo], [sx - 60, yo]], R, blue, 0.3, H_CROSS);
      decal(sx - 22, -20 * sgn, -1, [{ t: 'OPERATIONS ↑', px: 0.05 }, { t: 'SECTOR 1 · SPOKE A', px: 0.034 }], blue);
      decal(sx - 22 + 3.4, -20 * sgn, 1, [{ t: 'STAIRS · HOME CORE', px: 0.04 }], blue);
    };
    exit(K.SPORT, 1);
    // Note: Medical exit: its portal is on side +1 (y = +20); it joins the Ops lane the same way.
    const SM = K.SPORT + 120;
    const ym = bundleY(segOf(SM - 38), 1, 'ops');
    line({ fn: 'ops', kind: 'exit', key: 'medical-exit', seg: segOf(SM - 38), side: 1, y: ym }, [[SM - 9.1, 20], [SM - 20, 20], [SM - 38, ym], [SM - 60, ym]], R, blue, 0.3, H_CROSS);
    decal(SM - 22, 20, -1, [{ t: 'OPERATIONS ↑', px: 0.05 }, { t: 'SECTOR 1 · SPOKE A', px: 0.034 }], blue);
    // Note: lift arrival (C-033): the deck door faces -s at u 14.5 of the portal; the line leaves the strip in front of it (u 13.6) sideways to the lane, clear of the pit-end seal.
    const yl = bundleY(segOf(K.SPORT), -1, 'ops');
    line({ fn: 'ops', kind: 'exit', key: 'lift-arrival', seg: segOf(K.SPORT), side: -1, y: yl }, [[K.SPORT + 13.6, -20], [K.SPORT + 13.6, -15.6], [K.SPORT + 11, yl], [K.SPORT - 20, yl]], R, blue, 0.3, H_CROSS);
    decal(K.SPORT + 14.4, -12.6, -1, [{ t: 'OPERATIONS ←', px: 0.04 }, { t: 'RING DECK · LIFT EXIT', px: 0.03 }], blue);
  }

  // ---------------------------------------------------------------- sector gates (F3): legend plates that explain the isolation model on both faces of every bulkhead
  // Note: the bulkhead keeps its pedestrian passages (lower) and the stowed membrane cassette in the arch; the plates only name them. They add no collider.
  function gateLegends() {
    const th = C.GATE_THETA || [];
    for (let gi = 0; gi < th.length; gi++) {
      const gs = th[gi] * R, k = Math.floor(C.GATE_CHUNKS[gi] / 16), name = 'GATE ' + C.SPOKE_LABELS[k] + (C.GATE_CHUNKS[gi] % 16 === 4 ? '1' : '2');
      const mb = mbOf(gs, R, 'D');
      // Note: RC17-shots2-1: the lower legend stands above the highest status lamp lens of the gate kit (lens top + 5 cm + half plate height 5.5 px), the membrane legend above it.
      const kit = H.structure.gateKit, lampTop = Math.max(...kit.spans.map((d) => d[2])) + kit.lamp.above + kit.lamp.r, legendY = lampTop + 0.05 + 5.5 * 0.05, memY = legendY + 5.5 * 0.05 + 0.1 + 5.5 * 0.04;
      for (const sg of [-1, 1]) {
        const face = sg > 0 ? 't+' : 't-', s = gs + sg * 0.41;
        K.sign(mb, s, 0, legendY, face, 'PEDESTRIAN PASSAGE · ' + name, 0.05, 0xf4f6f7, 0x1b2127, R, K.ROUTE_COL.ops, { depth: 0.04, site: 'gate-legend', mount: 'wall' });
        K.sign(mb, s, 0, memY, face, 'EMERGENCY MEMBRANE ABOVE · SEALS THE ARCH', 0.04, 0xf4f6f7, 0x1b2127, R, 0xd8342c, { depth: 0.04, site: 'gate-legend', mount: 'wall' });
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
      registerBundle();
      const pending = [];
      deckLegs(pending);
      portalLegs(pending);
      homeCore();
      gateLegends();
      // Note: crossings first (claimed footprints), then decals in registry order search the nearest free footprint outboard of the bundle.
      for (const c of stats.crossings) for (const r of [{ s: c.s, y: Math.sign(c.side) * (c.y0 + c.y1) / 2, hw: 1.4, hd: (c.y1 - c.y0) / 2, why: 'crossing' }]) claimed.push(r);
      for (const q of pending) decalOut(q.s, q.side, q.dir, q.rows, q.col, q.key, q.fn, q.offsets);
      for (const b of buckets.values()) H.render.addStatic({ mesh: b.mb.upload(), castShadow: false, maxDist: b.maxDist });
      const table = [...bundleFns.keys()].map((key) => { const [seg, side] = key.split('|').map(Number); return { seg, side, fns: bundleOrder(seg, side) }; });
      H.routes = {
        stats: { lines: stats.lines, labels: stats.labels, quads: stats.quads, buckets: buckets.size, decals: stats.decals.length, decalsMoved: stats.decalsMoved, decalsFailed: stats.decalsFailed, ms: Math.round(performance.now() - t0) },
        legs: stats.legs, samples: stats.samples, lane: bundleY, colours: K.ROUTE_COL, lines: stats.recs, decals: stats.decals, crossings: stats.crossings,
        bundle: { inner: B.inner, slot: B.slot, gap: B.gap, outer: B.outer, slotMax: SLOT_MAX, outY: OUT_Y, order: FN_ORDER, table, y: bundleY, segOf },
      };
    },
  });
})();
} catch (e) { __halcyonFileError("37-routes.js", e); } }
