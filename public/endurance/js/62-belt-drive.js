'use strict';
/* ==== 62-belt-drive.js ==== */
window.__halcyonFile = "62-belt-drive.js";
{ try {
// Note: BELT DRIVE module (C-031, G15.3): the player-side half of the powered middle-lane belts; main thread only.
// Note: C.BELTS (00-namespace.js) is the unit table; the unit machines of 89a-ops-belts.js (H.opsBelts) are the speed source: in the worker mode the host mirrors them at the 4 Hz snapshot and extrapolates row.m.v every frame (96-ops-sim-host, E-020), in the main-thread mode they are the plant itself.
// Note: H.beltDrive.set(n, speed, accel) is an override sample for checks and tools: it wins while it is fresh, is extrapolated by its acceleration for at most 0.5 s (clamped at 0, never reversing) and expires after 1.5 s; the provider is registered on the 08-physics floor-drive channel, which carries the player as eased drift, never as a platform.
(() => {
  const C = H.C, M = H.M, R = C.R_FLOOR, CIRC = C.TAU * R, rows = C.BELTS || [], B = C.BELT, LANE = C.LANE;
  const N = rows.length, v = new Float64Array(N), a = new Float64Array(N), ts = new Float64Array(N).fill(-Infinity);
  // Note: units per half sorted by s0, so the lookup is a short scan; every row carries its own half, extent and direction (no ids or lengths typed here).
  const byHalf = LANE.halves.map((h, i) => rows.filter((r) => r.half === i).sort((p, q) => p.s0 - q.s0));
  const MAX_AGE = 0.5, STALE = 1.5, tg = [0, 0, 0];
  const halfAt = (y) => { let best = 0, bd = Infinity; LANE.halves.forEach((h, i) => { const d = Math.abs(y - h.y); if (d < bd) { bd = d; best = i; } }); return best; };
  const api = {
    rows,
    // Note: unit index (row.n) under (s, y) or -1; s in metres along the ring, y across.
    at(s, y) {
      if (!(Math.abs(y) < LANE.half)) return -1;
      const sw = ((s % CIRC) + CIRC) % CIRC, list = byHalf[halfAt(y)] || [];
      for (let i = 0; i < list.length; i++) if (sw >= list[i].s0 && sw < list[i].s1) return list[i].n;
      return -1;
    },
    // Note: override sample: speed in m/s along the unit's direction (>= 0), accel in m/s2 (negative while braking); stamped with the physics clock.
    set(n, speed, accel) {
      if (!(n >= 0 && n < N)) return;
      v[n] = Math.max(0, Number(speed) || 0); a[n] = Number(accel) || 0; ts[n] = H.phys.simT;
    },
    // Note: current speed of unit n (m/s, >= 0): a fresh override sample advanced by its acceleration for at most MAX_AGE, else the unit machine speed (0 without one).
    speed(n) {
      if (!(n >= 0 && n < N)) return 0;
      const age = Math.max(0, H.phys.simT - ts[n]);
      if (ts[n] !== -Infinity && age <= STALE) return M.clamp(v[n] + a[n] * Math.min(MAX_AGE, age), 0, Math.max(B.speed, v[n]));
      const U = H.opsBelts && H.opsBelts.units ? H.opsBelts.units[n] : null;
      return U && U.m && U.m.v > 0 ? Math.min(U.m.v, U.nominal || B.speed) : 0;
    },
    // Note: the floor-drive provider; flat Ring Deck only (a lift, pit, stair or raised rectangle reports another ground), inside the lane, inside a unit.
    drive(P, groundId, groundRho, out) {
      if (groundId !== 'ring-deck' || Math.abs(groundRho - R) > 0.02) return false;
      const th = Math.atan2(P.pos[2], P.pos[0]), n = api.at(th * R, P.pos[1]);
      if (n < 0) return false;
      const k = rows[n].dir * api.speed(n);
      H.geo.tangent(P.pos, tg);
      out.v[0] = tg[0] * k; out.v[1] = tg[1] * k; out.v[2] = tg[2] * k;
      return true;
    },
  };
  H.beltDrive = api;
  H.addModule({
    name: 'belt-drive',
    order: 62,
    label: 'Laying the belts',
    init() { H.phys.addFloorDrive('belts', api.drive); },
  });
})();
} catch (e) { __halcyonFileError("62-belt-drive.js", e); } }
