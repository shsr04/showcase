'use strict';
/* ==== 61-level-lifts.js ==== */
window.__halcyonFile = "61-level-lifts.js";
{ try {
// Note: LEVEL LIFTS module (C-033): one real car per C.LEVEL_LIFTS row, riding a vertical shaft from the Ring Deck landing (rho R_FLOOR) down to the level landing (rho R_FLOOR + 10.5 m); main thread only.
// Note: the machine is H.opsBind.lift.get('level_<id>') (89-ops-bind: x 0..D, car door m.door, deck landing door m.ring, level landing door m.hub); this module poses the car, draws it and the doors, provides floor/walls/door colliders and turns interactions into control presses.
(() => {
  const C = H.C, geo = H.geo, M = H.M, v3 = H.v3, m4 = H.m4;
  const R = C.R_FLOOR, CIRC = 2 * Math.PI * R, ZR = C.ZONE_RING;
  // Note: cab in its local frame (origin = floor centre, X = +t along the ring, Y = up, Z = -world y): outer half 1.0 m, wall 0.05 m (front 0.1 m), interior height 2.4 m, door opening 1.1 m, front toward -X.
  const CAB = { half: 1.0, wall: 0.05, front: 0.1, h: 2.4, roof: 0.1, doorW: 1.1, doorH: 2.1 };
  const IN_X0 = -CAB.half + CAB.front, IN_X1 = CAB.half - CAB.wall, IN_Z = CAB.half - CAB.wall;
  const LAND_DOOR_W = 1.1, LAND_DOOR_H = 2.1;
  // Note: the matrix helpers below mirror 60-elevators.js; they are copies because the headless route worlds do not load that file (shared home would be 01-math, a later cleanup).
  const ease = (x) => M.smoothstep(0, 1, x);
  const lerpM = (o, a, b, t) => { for (let i = 0; i < 16; i++) o[i] = a[i] + (b[i] - a[i]) * t; return o; };
  const wrapS = (s) => ((s % CIRC) + CIRC) % CIRC;
  const LB = () => (H.opsBind && H.opsBind.lift) || null;
  const liftOf = (k) => { const B = LB(); return B ? B.get(k) : null; };
  const pressBtn = (id) => { const B = LB(); if (B) B.press(id, { by: 'player' }); };
  const called = (q, name) => { const B = H.opsBind, L = liftOf(q.k); return !!(B && L && B.pending.some((p) => p.lift === L.id && p.name === name)); };
  const lp = [0, 0, 0], push = [0, 0, 0];
  function toLocalF(f, p, out) {
    const dx = p[0] - f[12], dy = p[1] - f[13], dz = p[2] - f[14];
    out[0] = dx * f[0] + dy * f[1] + dz * f[2]; out[1] = dx * f[4] + dy * f[5] + dz * f[6]; out[2] = dx * f[8] + dy * f[9] + dz * f[10];
    return out;
  }
  function pushOut(f, x, y, z) {
    if (!x && !y && !z) return null;
    push[0] = x * f[0] + y * f[4] + z * f[8]; push[1] = x * f[1] + y * f[5] + z * f[9]; push[2] = x * f[2] + y * f[6] + z * f[10];
    return push;
  }

  // ---------------------------------------------------------------- car records
  const cars = [];
  function makeCar(row) {
    const sh = H.ring && H.ring.shafts && H.ring.shafts[row.ringKey];
    if (!sh) return null;
    const th = wrapS(sh.sCab) / R;
    const q = {
      row, sh, k: 'level_' + row.id, id: 'platform-level-' + row.id, theta: th, x: 0, v: 0, a: 0, door: 0, deckDoor: 0, levelDoor: 0, at: 'deck', state: 'docked', wasInside: false, boardT: null, lastAt: 'deck',
      evDoor: 'close', evRun: false, evAt: 'deck', rhoF: R,
      frame: m4.create(), prevFrame: m4.create(), rframe: m4.create(), up: [0, 1, 0], vel: [0, 0, 0], floor: [0, 0, 0], prevFloor: [0, 0, 0],
      sDoor: wrapS(sh.sDoor), doorTheta: wrapS(sh.sDoor) / R, inside: false,
    };
    return q;
  }
  function pose(q) {
    geo.cyl(q.theta, q.sh.yc, q.rhoF, q.floor);
    geo.up(q.floor, q.up);
    geo.basis(q.floor, 0, 1, q.frame);
  }
  function snap(q) { q.prevFrame.set(q.frame); v3.copy(q.prevFloor, q.floor); q.rframe.set(q.frame); }
  function carState(q, L, at) {
    const tgt = L.target;
    q.at = at;
    q.state = at !== 'between' && (tgt === 'none' || tgt === at) ? 'docked' : 'riding';
  }
  // Note: reads the machine into the pose; h > 0 also derives the floor velocity for a rider.
  function readMachine(q, h) {
    const L = liftOf(q.k);
    if (!L) { v3.set(q.vel, 0, 0, 0); return; }
    const m = L.m;
    q.x = m.x; q.v = m.v; q.a = m.a; q.door = m.door; q.deckDoor = m.ring; q.levelDoor = m.hub;
    q.rhoF = R + m.x;
    carState(q, L, LB().at(L));
    pose(q);
    if (h > 0) { v3.sub(q.vel, q.floor, q.prevFloor); v3.scale(q.vel, q.vel, 1 / h); }
  }
  function stepAll(h) {
    for (const q of cars) {
      q.prevFrame.set(q.frame); v3.copy(q.prevFloor, q.floor);
      readMachine(q, h);
      // Note: a jump of more than 1 m in one substep is a restore or a test placement, not a ride: no interpolation across it and no floor velocity.
      if (v3.dist(q.floor, q.prevFloor) > 1) { snap(q); v3.set(q.vel, 0, 0, 0); }
    }
  }

  // ---------------------------------------------------------------- physics: floor, cab shell, door colliders
  const gres = { rho: 0, normal: [0, 0, 0], surface: 'metal', platformId: '', attach: false, frame: null, up: null, velocity: null, ceilingRho: 0 };
  function nearCar(p) {
    const th = geo.theta(p);
    for (let i = 0; i < cars.length; i++) {
      const q = cars[i];
      if (Math.abs(M.angleDiff(th, q.theta)) * R < 3.5 && Math.abs(p[1] - q.sh.yc) < 3.5) return q;
    }
    return null;
  }
  // Note: cab floor under p (footprint is the interior plus the door sill); an attached rider is kept on the floor whatever the drift, a walker must be near floor height.
  function carGround(p) {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < R - 1 || rho > R + C.LEVEL_RIDE_D + 3) return null;
    const q = nearCar(p);
    if (!q) return null;
    toLocalF(q.frame, p, lp);
    const riding = H.player.attached === q.id;
    if (lp[0] < -CAB.half - 0.01 || lp[0] > IN_X1 + 0.02 || Math.abs(lp[2]) > IN_Z + 0.02) return null;
    if (!riding && (lp[1] < -0.7 || lp[1] > CAB.h + 0.2)) return null;
    gres.rho = q.rhoF;
    v3.copy(gres.normal, q.up);
    gres.platformId = q.id; gres.attach = q.state === 'riding'; gres.frame = q.frame; gres.up = q.up; gres.velocity = q.vel;
    if (gres.attach) gres.rho -= 0.002;
    // Note: the ceiling holds only inside the shell (the sill in the doorway has none).
    gres.ceilingRho = lp[0] > IN_X0 - 0.05 ? q.rhoF - CAB.h : undefined;
    return gres;
  }
  // Note: circle (radius r) against an axis-aligned box in the cab XZ plane; adds the push-out to (px, pz).
  const _pp = [0, 0];
  function pushBox(lx, lz, x0, x1, z0, z1, r) {
    const cx = lx < x0 ? x0 : lx > x1 ? x1 : lx, cz = lz < z0 ? z0 : lz > z1 ? z1 : lz;
    const dx = lx - cx, dz = lz - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) return false;
    if (d2 > 1e-10) { const d = Math.sqrt(d2), k = (r - d) / d; _pp[0] = dx * k; _pp[1] = dz * k; return true; }
    // Note: centre inside the box: leave by the nearest face.
    const l = lx - x0, rr = x1 - lx, f = lz - z0, b = z1 - lz, mn = Math.min(l, rr, f, b);
    _pp[0] = 0; _pp[1] = 0;
    if (mn === l) _pp[0] = -(l + r); else if (mn === rr) _pp[0] = rr + r; else if (mn === f) _pp[1] = -(f + r); else _pp[1] = b + r;
    return true;
  }
  // Note: cab shell: back and side walls, the front wall with the door opening (closed leaves fill it), floor edge and roof; pushes in cab-local axes.
  function carWalls(p, r) {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < R - 1 || rho > R + C.LEVEL_RIDE_D + 3) return null;
    const q = nearCar(p);
    if (!q) return null;
    toLocalF(q.frame, p, lp);
    const y0 = lp[1], y1 = y0 + H.player.height;
    if (y1 < -0.1 || y0 > CAB.h + CAB.roof) return null;
    if (Math.abs(lp[0]) > 1.6 + r || Math.abs(lp[2]) > 1.6 + r) return null;
    const open = q.door > 0.85 && q.state === 'docked';
    let px = 0, pz = 0;
    const H1 = CAB.half;
    const acc = (x0, x1, z0, z1) => { if (pushBox(lp[0] + px, lp[2] + pz, x0, x1, z0, z1, r)) { px += _pp[0]; pz += _pp[1]; } };
    // Note: walls as boxes; the interior side is reached by the box faces facing inward.
    acc(IN_X1, H1, -H1, H1);
    acc(-H1, H1, -H1, -IN_Z);
    acc(-H1, H1, IN_Z, H1);
    const dz = CAB.doorW / 2;
    acc(-H1, IN_X0, -H1, -dz);
    acc(-H1, IN_X0, dz, H1);
    if (!open) acc(-H1, IN_X0, -dz, dz);
    let py = 0;
    // Note: roof slab above a rider inside the shell.
    if (Math.abs(lp[2]) < IN_Z && lp[0] > IN_X0 - 0.1 && lp[0] < IN_X1 && y1 > CAB.h && y0 < CAB.h + CAB.roof) py = CAB.h - y1;
    return pushOut(q.frame, px, py, pz);
  }
  function carInside(q, p) {
    toLocalF(q.frame, p, lp);
    return lp[0] > IN_X0 - 0.05 && lp[0] < IN_X1 && Math.abs(lp[2]) < IN_Z && lp[1] > -0.6 && lp[1] < CAB.h;
  }
  const doorOpenAt = (q, end) => {
    const frac = end === 'deck' ? q.deckDoor : q.levelDoor, stopX = end === 'deck' ? 0 : C.LEVEL_RIDE_D;
    return frac > 0.85 && Math.abs(q.x - stopX) < 0.25;
  };

  // ---------------------------------------------------------------- meshes
  function mk(cap, fn, MB = H.MeshBuilder) { const mb = new MB(cap); fn(mb); return mb.upload(); }
  const col = (mb, c, rough = 0.5, metal = 0, emis = 0, pat = 0, flags = 0) => mb.setColor(c, rough).setMat(metal, emis, pat, ZR | flags);
  const NE = H.mat.FLAG.NIGHT_EMISSIVE;
  const DS = H.mat.FLAG.DOUBLE_SIDED;
  // Note: landing names of the car panel and the position indicator (upper row first); the labels are written from these.
  const STOPS = ['deck', 'level'];
  // Note: liner colours: warm grey walls with a blue-grey band; emissive stays at the RC-S10 floor of 0.4 (A9) and no higher, 0.45 on near-white blew out to a flat void.
  const LINER_WALL = 0xbdb7a8, LINER_TRIM = 0x7f8d96, LINER_EMIS = 0.4;
  // Note: RC-S10: the cab lights itself (an always-on lamp, a lit liner on the inner faces, matt white instead of brushed metal) because no scene light reaches the shaft; stencil-font labels name the car buttons and the indicator rows.
  function buildCabMesh(MB) {
    return mk(6144, (mb) => {
      const H1 = CAB.half, W = CAB.wall, F = CAB.front, hh = CAB.h, dz = CAB.doorW / 2;
      col(mb, 0x4a5058, 0.5, 0.5, 0, 2);
      mb.box([0, -0.04, 0], [H1, 0.04, H1]);
      col(mb, 0xc9ced3, 0.4, 0.7, 0, 2);
      mb.box([(IN_X1 + H1) / 2, hh / 2, 0], [W / 2, hh / 2, H1]);
      for (const sg of [-1, 1]) mb.box([0, hh / 2, sg * (IN_Z + W / 2)], [H1, hh / 2, W / 2]);
      for (const sg of [-1, 1]) mb.box([-H1 + F / 2, hh / 2, sg * (dz + (H1 - dz) / 2)], [F / 2, hh / 2, (H1 - dz) / 2]);
      mb.box([-H1 + F / 2, (CAB.doorH + hh) / 2, 0], [F / 2, (hh - CAB.doorH) / 2, dz]);
      col(mb, 0x9aa0a6, 0.5, 0.6, 0, 2);
      mb.box([0, hh + CAB.roof / 2, 0], [H1, CAB.roof / 2, H1]);
      // Note: ceiling lamp, handrail on the back wall, wall panel with the two car buttons on the left wall.
      col(mb, 0xfff4e0, 0.3, 0, 1.0, 0);
      mb.box([0, hh - 0.015, 0], [0.55, 0.015, 0.4]);
      col(mb, 0xc9ced3, 0.35, 0.8, 0, 2);
      mb.box([IN_X1 - 0.05, 0.95, 0], [0.025, 0.02, 0.7]);
      for (const sg of [-1, 1]) mb.box([IN_X1 - 0.025, 0.95, sg * 0.7], [0.04, 0.02, 0.02]);
      col(mb, 0x3a3f45, 0.5, 0.6, 0, 2);
      mb.box([-0.5, 1.2, -IN_Z + 0.015], [0.1, 0.22, 0.015]);
      col(mb, 0xd8dde2, 0.35, 0.7, 0, 2);
      for (const y of [1.3, 1.1]) mb.box([-0.5, y, -IN_Z + 0.04], [0.035, 0.035, 0.012]);
      // Note: position indicator housing above the door (inside face), two lamp windows are separate dynamic items.
      col(mb, 0x1b2127, 0.6);
      mb.box([IN_X0 + 0.015, 2.28, 0], [0.015, 0.1, 0.4]);
      // Note: lit liner on the inner faces (0.008 m thick, matt, emissive) and a darker floor.
      const xm = (IN_X0 + IN_X1) / 2, xh = (IN_X1 - IN_X0) / 2, T = 0.004;
      col(mb, LINER_WALL, 0.8, 0.05, LINER_EMIS, 0);
      mb.box([IN_X1 - T, hh / 2, 0], [T, hh / 2, IN_Z]);
      for (const sg of [-1, 1]) mb.box([xm, hh / 2, sg * (IN_Z - T)], [xh, hh / 2, T]);
      for (const sg of [-1, 1]) mb.box([IN_X0 + T, hh / 2, sg * (dz + (IN_Z - dz) / 2)], [T, hh / 2, (IN_Z - dz) / 2]);
      mb.box([IN_X0 + T, (CAB.doorH + hh) / 2, 0], [T, (hh - CAB.doorH) / 2, dz]);
      // Note: darker wainscot band (0.30 .. 0.52 m) and two corner posts break up the flat liner so the cab reads as a room, not a bright void (RC16-stillsjudge-9).
      col(mb, LINER_TRIM, 0.8, 0.05, LINER_EMIS, 0);
      mb.box([IN_X1 - T - 0.006, 0.41, 0], [0.006, 0.11, IN_Z]);
      for (const sg of [-1, 1]) mb.box([xm, 0.41, sg * (IN_Z - T - 0.006)], [xh, 0.11, 0.006]);
      for (const sg of [-1, 1]) mb.box([IN_X1 - 0.03, hh / 2, sg * (IN_Z - 0.03)], [0.03, hh / 2, 0.03]);
      col(mb, 0x6b727a, 0.7, 0.1, 0.18, 0);
      mb.box([xm, T, 0], [xh, T, IN_Z]);
      // Note: car panel labels above the two buttons (upper button = first stop) and indicator row labels right of the lamp windows; light ink, double sided so the winding cannot hide them.
      const K = H.ringKit;
      if (K && K.text) {
        col(mb, 0xf4f6f7, 0.5, 0, 0.7, 0, DS);
        STOPS.forEach((st, i) => {
          K.text(mb, st, m4.fromTranslation(m4.create(), [-0.5, 1.375 - 0.2 * i, -IN_Z + 0.033]), 0.006, 0);
          K.text(mb, st, m4.fromBasis(m4.create(), [0, 0, -1], [0, 1, 0], [1, 0, 0], [IN_X0 + 0.034, 2.34 - 0.12 * i, -0.08], 1), 0.009, -1);
        });
      }
    }, MB);
  }
  const LEAF_METAL = 0.35;
  const leafCache = {};
  const leafFn = (w, h, c0) => (mb) => {
    // Note: matt painted leaf (metal 0.35): a polished leaf (metal 0.85) renders near black in the unlit shaft (RC16-stillsjudge-9).
    col(mb, c0, 0.5, LEAF_METAL, 0, 2);
    mb.box([0, h / 2, 0], [0.02, h / 2, w / 2]);
    col(mb, 0x2a3036, 0.5, 0.6, 0, 2);
    mb.box([0, h - 0.03, 0], [0.025, 0.03, w / 2]);
    mb.box([0, 0.025, 0], [0.025, 0.025, w / 2]);
  };
  function leafMesh(w, h, c0 = 0xd8dbde) {
    const key = w + 'x' + h + 'x' + c0;
    return leafCache[key] || (leafCache[key] = mk(512, leafFn(w, h, c0)));
  }
  const lampMesh = {};
  const lampFn = (c) => (mb) => { col(mb, c, 0.3, 0, 1, 0, NE); mb.box([0, 0, 0], [0.01, 0.04, 0.04]); };
  function lampM(c) { return lampMesh[c] || (lampMesh[c] = mk(64, lampFn(c))); }
  // Note: car door leaves in the cab frame (plane x = -0.95, inside the front wall), landing door leaves in the shaft frame at the deck or level floor (plane u = uDoor, inside the 0.2 m wall).
  function addLeaves(getBase, getAmt, w, h, dx, slide, c0) {
    const mesh = leafMesh(w, h, c0), mL = m4.create(), mR = m4.create(), t = m4.create();
    const at = (out, sg) => { const b = getBase(); if (!b) return null; m4.fromTranslation(t, [dx, 0, sg * (w / 2 + slide * ease(getAmt()))]); return m4.multiply(out, b, t); };
    return [
      H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => at(mL, 1) }),
      H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => at(mR, -1) }),
    ];
  }
  const camNear = (p, r) => { const c = H.camera && H.camera.pos; return !c || v3.distSq(c, p) < r * r; };

  // ---------------------------------------------------------------- call stations (CTL_BUTTON controls of 89-ops-bind; the lamp shows a registered call)
  function stationFrame(q, end, d) {
    const sh = q.sh, rho = end === 'deck' ? R : sh.rhoLevel;
    const p = geo.cyl(wrapS(sh.sP + sh.button.u) / R, sh.yc + (d === undefined ? sh.button.d : d), rho);
    const up = geo.up(p), t = geo.tangent(p), x = v3.negate([0, 0, 0], t), z = v3.cross([0, 0, 0], x, up);
    return m4.fromBasis(m4.create(), x, up, z, p, 1);
  }
  // Note: V-062 landing door kit (frame, floor indicator, lit call button): dims in metres in the landing frame (x out of the wall, y up, z along the wall); the thin frame of 30-ring portal() stays inside it.
  const KIT = { jambZ: 0.685, jambHalf: 0.055, headY: 2.2, headHalfY: 0.1, headHalfZ: 0.74, front: 0.05, winY: 2.14, winZ: 0.24, labelY: 2.235, labelPx: 0.0075, plateHalf: [0.015, 0.15, 0.1] };
  const callLampFn = (mb) => { col(mb, 0xffb347, 0.3, 0, 1, 0, NE); mb.box([0.0455, 0, 0], [0.0015, 0.04, 0.04]); };
  const winLampFn = (mb) => { col(mb, 0x66e08a, 0.3, 0, 1, 0, NE); mb.box([0, 0, 0], [0.0015, 0.02, 0.055]); };
  // Note: call station parts per landing in the landing frame: 'button' = plate, lit ring and button, 'door' = door kit (V-062); each(q, end) runs after each landing (check hook).
  function stationsInto(mb, part, each) {
    const K = H.ringKit;
    for (const q of cars) {
      for (const end of ['deck', 'level']) {
        const y = q.sh.button.h;
        if (part === 'button') {
          mb.pushTransform(stationFrame(q, end));
          mb.setColor(0x3a3f45, 0.5).setMat(0.6, 0, 0, ZR); mb.box([0.015, y, 0], KIT.plateHalf);
          mb.setColor(0xffe7b8, 0.4).setMat(0, 0.5, 0, ZR); mb.box([0.032, y, 0], [0.004, 0.07, 0.07]);
          mb.setColor(0x1c1f22, 0.7).setMat(0, 0, 0, ZR); mb.box([0.036, y, 0], [0.004, 0.05, 0.05]);
          mb.setColor(0xd8dde2, 0.35).setMat(0.7, 0.05, 0, ZR); mb.box([0.047, y, 0], [0.012, 0.03, 0.03]);
          mb.popTransform();
        } else if (part === 'door') {
          mb.pushTransform(stationFrame(q, end, 0));
          mb.setColor(0x8a939b, 0.45).setMat(0.5, 0, 2, ZR);
          for (const sg of [-1, 1]) mb.box([0.03, 1.05, sg * KIT.jambZ], [0.02, 1.05, KIT.jambHalf]);
          mb.box([0.03, KIT.headY, 0], [0.02, KIT.headHalfY, KIT.headHalfZ]);
          // Note: indicator windows (dim until the car is aimed at that stop) in a dark bezel, label above each; DECK on the viewer's left (viewer right = -z).
          for (const sg of [-1, 1]) {
            mb.setColor(0x14181c, 0.6).setMat(0.2, 0, 0, ZR); mb.box([KIT.front - 0.0005, KIT.winY, sg * KIT.winZ], [0.001, 0.035, 0.07]);
            mb.setColor(0x2b2418, 0.4).setMat(0, 0.12, 0, ZR); mb.box([KIT.front + 0.0005, KIT.winY, sg * KIT.winZ], [0.0015, 0.025, 0.06]);
          }
          if (K && K.text) {
            mb.setColor(0xf4f6f7, 0.5).setMat(0, 0.7, 0, ZR | DS);
            STOPS.forEach((st, i) => K.text(mb, st, m4.fromBasis(m4.create(), [0, 0, -1], [0, 1, 0], [1, 0, 0], [KIT.front + 0.002, KIT.labelY, (i === 0 ? 1 : -1) * KIT.winZ], 1), KIT.labelPx, 0));
          }
          mb.popTransform();
        }
        if (each) each(q, end);
      }
    }
    return mb;
  }
  function buildStations() {
    const mb = new H.MeshBuilder(8192);
    stationsInto(mb, 'button'); stationsInto(mb, 'door');
    const lamp = mk(64, callLampFn), win = mk(64, winLampFn);
    for (const q of cars) {
      for (const end of ['deck', 'level']) {
        const F = stationFrame(q, end), y = q.sh.button.h, id = 'transport.level_' + q.row.id + '.landing_' + end + '.call_button';
        const M0 = m4.multiply(m4.create(), F, m4.fromTranslation(m4.create(), [0, y, 0]));
        q.lamps = q.lamps || {};
        q.lamps[end] = H.render.addDynamic({ mesh: lamp, bounds: lamp.bounds, castShadow: false, getModel: () => (called(q, end) && camNear(q.floor, 90) ? M0 : null) });
        const CT = H.ops && H.ops.controls, c = CT && CT.get(id);
        if (c) { c.pos = m4.transformPoint([0, 0, 0], M0, [0.05, 0, 0]); c.normal = m4.transformDir([0, 0, 0], M0, [1, 0, 0]); }
        // Note: floor indicator: the lamp of a stop is green while the car stands at or is aimed at that stop (same rule as the cab indicator).
        const FD = stationFrame(q, end, 0);
        STOPS.forEach((st, i) => {
          const Mw = m4.multiply(m4.create(), FD, m4.fromTranslation(m4.create(), [KIT.front + 0.002, KIT.winY, (i === 0 ? 1 : -1) * KIT.winZ]));
          q.winLamps = q.winLamps || [];
          q.winLamps.push(H.render.addDynamic({ mesh: win, bounds: win.bounds, castShadow: false, getModel: () => { const L = liftOf(q.k); return (q.at === st || (L && L.target === st)) && camNear(q.floor, 60) ? Mw : null; } }));
        });
      }
    }
    H.render.addStatic({ mesh: mb.upload(), castShadow: false });
  }
  // Note: guide rails and a pit buffer in each shaft, drawn as one static mesh (the shaft walls themselves are part of 30-ring's level and deck meshes).
  function shaftMesh(MB) {
    const mb = new MB(8192);
    mb.setColor(0xc9cdd2, 0.35).setMat(0.85, 0, 2, ZR);
    for (const q of cars) {
      const sh = q.sh;
      for (const sg of [-1, 1]) {
        const a = geo.cyl(wrapS(sh.sCab + 0.2) / R, sh.yc + sg * 1.03, R - 0.05), b = geo.cyl(wrapS(sh.sCab + 0.2) / R, sh.yc + sg * 1.03, sh.rhoLevel);
        mb.tube([a, b], 0.03, 6);
      }
      mb.setColor(0xe0b000, 0.5).setMat(0, 0, 0, ZR);
      const p = geo.cyl(wrapS(sh.sCab) / R, sh.yc, sh.rhoLevel - PIT_BUFFER.lift);
      mb.pushTransform(geo.basis(p, 0));
      // Note: the buffer box frame stands `lift` m above the level floor (local up = +y), so the box top in world height is lift + y + h and must stay at or below 0, the cab floor line (the car floor rests on the level floor), never through the cab (RC16-stillsjudge-9, RC17-world-3).
      mb.box([0, PIT_BUFFER.y, 0], [0.4, PIT_BUFFER.h, 0.4]);
      mb.popTransform();
      mb.setColor(0xc9cdd2, 0.35).setMat(0.85, 0, 2, ZR);
    }
    return mb;
  }
  const PIT_BUFFER = { y: -0.14, h: 0.12, lift: 0.02 };
  function buildShaftFittings() { H.render.addStatic({ mesh: shaftMesh(H.MeshBuilder).upload(), castShadow: false }); }

  // ---------------------------------------------------------------- presence sensing and events
  const landingEnd = (q, p) => {
    const rho = Math.hypot(p[0], p[2]), ds = M.angleDiff(geo.theta(p), q.doorTheta) * rho, dy = p[1] - q.sh.yc;
    if (ds > -4.5 && ds < 0.3 && Math.abs(dy) < 2.6) {
      if (rho > R - 3.5 && rho < R + 1.5) return 'deck';
      if (rho > q.sh.rhoLevel - 3.5 && rho < q.sh.rhoLevel + 1.5) return 'level';
    }
    return null;
  };
  // Note: a person standing in the doorway (sill) while the door could close.
  function doorwayBlocked(q, p) {
    toLocalF(q.frame, p, lp);
    return lp[0] > -CAB.half - 0.55 && lp[0] < IN_X0 + 0.25 && Math.abs(lp[2]) < CAB.doorW / 2 + 0.2 && lp[1] > -0.6 && lp[1] < CAB.h;
  }
  function emit(q, state, extra) {
    const near = H.player.attached === q.id || v3.distSq(H.player.pos, q.floor) < 900;
    H.events.emit('elevator', Object.assign({ state, spoke: q.k, speed: Math.abs(q.v), rho: q.rhoF, at: q.at, near }, extra));
  }
  function carEvents(q, m, at) {
    const dcmd = m.cmd.door, run = m.brake < 0.999;
    if (dcmd !== q.evDoor) {
      if (dcmd === 'open' && m.door < 1) emit(q, 'doors-open');
      else if (dcmd === 'close' && m.door > 0) emit(q, 'doors-close');
      q.evDoor = dcmd;
    }
    if (run && !q.evRun) emit(q, 'depart');
    q.evRun = run;
    if (at !== q.evAt) { if (at !== 'between' && q.evAt === 'between') emit(q, 'arrived'); q.evAt = at; }
  }
  function updateCar(q) {
    const L = liftOf(q.k);
    if (!L) return;
    const m = L.m, B = LB(), at = B.at(L), t = H.ops ? H.ops.clock.t : 0, p = H.player.pos;
    const inside = carInside(q, p), docked = q.state === 'docked';
    if (!inside) q.boardT = null; else if (!q.wasInside && docked) q.boardT = t;
    if (q.lastAt !== at && at !== 'between' && inside) q.boardT = null;
    q.wasInside = inside; q.lastAt = at; q.inside = inside;
    const end = inside ? null : landingEnd(q, p);
    B.sense(q.k, { inside, boardT: q.boardT, landing: !!end && end === at, obstructed: !inside && docked && doorwayBlocked(q, p) });
    carEvents(q, m, at);
  }

  // ---------------------------------------------------------------- interactions
  function rideTest() {
    const p = H.player.pos;
    for (const q of cars) {
      if (!carInside(q, p) || q.state !== 'docked') continue;
      const L = liftOf(q.k);
      if (L && L.m.supply === false) return null;
      return { prompt: q.at === 'deck' ? 'Ride to ' + q.row.room : 'Ride to Ring Deck', priority: 3, q };
    }
    return null;
  }
  function callTest(eye, f) {
    const p = H.player.pos;
    for (const q of cars) {
      if (carInside(q, p)) continue;
      const end = landingEnd(q, p);
      if (!end) continue;
      // Note: V-007/V-060: the prompt needs the landing door (1.1 m above the sill) inside the forward cone; without a look direction (probes) the old area rule holds.
      if (eye && f) { const d = geo.cyl(q.doorTheta, q.sh.yc, (end === 'deck' ? R : q.sh.rhoLevel) - 1.1); if (!H.interact.faces(eye, f, d)) continue; }
      if (q.state === 'docked' && q.at === end) return null;
      const L = liftOf(q.k);
      if (L && L.service === 'independent') return { prompt: 'Lift in independent service', priority: 2, q, end };
      if (q.state === 'riding' && L && L.target === end) return null;
      if (called(q, end)) return null;
      return { prompt: 'Call lift', priority: 2, q, end };
    }
    return null;
  }

  // ---------------------------------------------------------------- module
  const api = {
    cars,
    // Note: probe for the routes and checks: pose and door state of lift k (e.g. 'level_core').
    get(k) {
      const q = cars.find((c) => c.k === k || c.row.id === k || c.row.ringKey === k);
      if (!q) return null;
      return { k: q.k, cabRho: q.rhoF, x: q.x, state: q.state, at: q.at, door: q.door, ring: q.deckDoor, hub: q.levelDoor, inside: q.inside, shaft: q.sh, floor: q.floor.slice(), frame: q.frame };
    },
    syncRender() {
      const a = H.phys.alpha;
      for (const q of cars) lerpM(q.rframe, q.prevFrame, q.frame, a);
    },
    // Note: test hook: re-pose every car from its machine without events (after a restore or a direct machine edit).
    // Note: RR-8: wall-plane rectangles of the call stations (plate 0.2 m wide, 0.3 m high) for the wall-label overlap audit: centre, wall normal (out of the wall), horizontal axis along the wall, up axis.
    signage() {
      const out = [];
      for (const q of cars) {
        for (const end of ['deck', 'level']) {
          const F = stationFrame(q, end), y = q.sh.button.h;
          out.push({ kind: 'lift-call-station', lift: q.k, end, control: 'transport.level_' + q.row.id + '.landing_' + end + '.call_button', centre: m4.transformPoint([0, 0, 0], F, [0.03, y, 0]), normal: m4.transformDir([0, 0, 0], F, [1, 0, 0]), along: m4.transformDir([0, 0, 0], F, [0, 0, 1]), up: m4.transformDir([0, 0, 0], F, [0, 1, 0]), w: 2 * KIT.plateHalf[2], h: 2 * KIT.plateHalf[1] });
        }
      }
      return out;
    },
    // Note: test hook: the cab mesh drawn into a recording builder class (materials, boxes, text) without GL.
    buildCabWith(MB) { return buildCabMesh(MB); },
    // Note: test hooks: the door leaf mesh and the shaft fittings (guide rails, pit buffer) drawn into a recording builder class.
    leafWith(MB) { return mk(512, leafFn(CAB.doorW / 2, CAB.doorH, 0xd8dbde), MB); },
    shaftWith(MB) { return shaftMesh(MB); },
    // Note: test hook: the static call station part ('button' | 'door') drawn into a recording builder class, each(q, end) after each landing.
    stationsWith(MB, part, each) { return stationsInto(new MB(8192), part, each); },
    callLampWith(MB) { return mk(64, callLampFn, MB); },
    pitBuffer: PIT_BUFFER,
    poseNow() { for (const q of cars) { readMachine(q, 0); snap(q); const L = liftOf(q.k); if (L) { q.evDoor = L.m.cmd.door; q.evRun = L.m.brake < 0.999; q.evAt = q.at; q.lastAt = q.at; } } },
  };

  H.addModule({
    name: 'level-lifts',
    order: 61,
    label: 'Hanging the level lifts',
    init() {
      const rows = C.LEVEL_LIFTS || [];
      for (const row of rows) {
        const q = makeCar(row);
        if (!q) { H.warn('level-lifts: no shaft for ' + row.ringKey); continue; }
        cars.push(q);
        readMachine(q, 0); snap(q);
        const L = liftOf(q.k);
        if (L) { q.evDoor = L.m.cmd.door; q.evRun = L.m.brake < 0.999; q.evAt = q.at; q.lastAt = q.at; }
      }
      if (!cars.length) return;
      // Note: floor and walls of the cars, and the landing door colliders (a closed door, or an open one with the car away, blocks the opening; deck door: ring deck band, level door: level band).
      H.phys.addGround('level-lift-cars', carGround);
      H.phys.addWall('level-lift-cab-walls', carWalls);
      H.phys.addStepHook('level-lifts', stepAll);
      const cabMesh = buildCabMesh(), lampOn = lampM(0x66e08a), lampDim = lampM(0xff8a3a);
      for (const q of cars) {
        const sh = q.sh;
        H.render.addDynamic({ mesh: cabMesh, bounds: cabMesh.bounds, castShadow: true, getModel: () => (camNear(q.floor, 160) ? q.rframe : null) });
        addLeaves(() => (camNear(q.floor, 160) ? q.rframe : null), () => q.door, CAB.doorW / 2, CAB.doorH, -CAB.half + CAB.front / 2, 0.45, 0xd8dbde);
        // Note: position indicator lamps inside the cab above the door: the upper one for the deck, the lower one for the level; green while the car is at or aimed at that landing.
        const Mi = [m4.create(), m4.create()], tr = [m4.fromTranslation(m4.create(), [IN_X0 + 0.04, 2.34, 0]), m4.fromTranslation(m4.create(), [IN_X0 + 0.04, 2.22, 0])];
        const aimed = (end) => { const L = liftOf(q.k); return q.at === end || (L && L.target === end); };
        for (let i = 0; i < 2; i++) {
          const end = i === 0 ? 'deck' : 'level';
          H.render.addDynamic({ mesh: lampOn, bounds: lampOn.bounds, castShadow: false, getModel: () => (aimed(end) && camNear(q.floor, 60) ? m4.multiply(Mi[i], q.rframe, tr[i]) : null) });
          H.render.addDynamic({ mesh: lampDim, bounds: lampDim.bounds, castShadow: false, getModel: () => (!aimed(end) && camNear(q.floor, 60) ? m4.multiply(Mi[i], q.rframe, tr[i]) : null) });
        }
        // Note: landing door leaves in frames at the floor of each landing, plane u = uDoor.
        for (const end of ['deck', 'level']) {
          const rho = end === 'deck' ? R : sh.rhoLevel, p = geo.cyl(q.doorTheta, sh.yc, rho), Fb = geo.basis(p, 0);
          addLeaves(() => (camNear(p, 90) ? Fb : null), () => (end === 'deck' ? q.deckDoor : q.levelDoor), LAND_DOOR_W / 2, LAND_DOOR_H, 0, LAND_DOOR_W / 2, 0xbfc5ca);
          H.phys.addDoor({ id: 'level-lift-' + q.row.id + '-' + end, zone: 'ring', s: sh.sDoor, y: sh.yc, width: LAND_DOOR_W + 0.1, thickness: 0.12, height: 2.6, axis: 'y', rho0: end === 'deck' ? undefined : sh.rhoLevel, nearRadius: 2, quiet: true,
            isOpen: () => doorOpenAt(q, end) });
        }
      }
      buildShaftFittings();
      H.interact.add({
        id: 'level-lift-ride',
        test: () => rideTest(),
        activate() { const o = rideTest(); if (o) pressBtn('transport.level_' + o.q.row.id + '.cab.button_' + (o.q.at === 'deck' ? 'level' : 'deck')); },
      });
      H.interact.add({
        id: 'level-lift-call',
        test: (eye, f) => callTest(eye, f),
        activate() { const o = callTest(); if (!o) return; pressBtn('transport.level_' + o.q.row.id + '.landing_' + o.end + '.call_button'); emit(o.q, 'called', { from: o.end }); },
      });
    },
    lateInit() { if (cars.length) buildStations(); },
    update() {
      for (const q of cars) updateCar(q);
    },
    preDraw() { api.syncRender(); },
  });
  H.levelLifts = api;
})();
} catch (e) { __halcyonFileError("61-level-lifts.js", e); } }
