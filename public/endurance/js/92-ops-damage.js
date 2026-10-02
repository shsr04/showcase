'use strict';
/* ==== 92-ops-damage.js ==== */
window.__halcyonFile = "92-ops-damage.js";
{ try {
// Note: DMG-SIM: mechanical damage model (glass plies, hull, pipes, pressure vessels, machinery) feeding atmosphere, inventories, capabilities, instruments and the rendering views (H.ops.damage, H.ops.world.damage/glass/leaks/debris).
(() => {
  if (!H.ops) { H.error('92-ops-damage: H.ops core missing'); return; }
  const O = H.ops, C = H.C;
  const TAU = Math.PI * 2, D2R = Math.PI / 180;
  const DTH = C.CHUNK_DTHETA;
  const A0 = Math.acos(20 / C.TUBE_R); // Note: vault arc half-angle from the apex (deck edge at d = −20 m).
  const RT = C.TUBE_R;

  // ================================================================ materials (documented assumptions, STRUCTURE-DAMAGE §1–§2)
  // Note: glazing stack per research structure F2 / operations §1: debris ply, vented Whipple gap, two laminated pressure plies (each rated for the full load), scratch ply.
  // Note: energies are single-fragment thresholds (J): crackJ starts a crack, perfJ perforates; blunt* apply to low-velocity loads from inside.
  const PLY = {
    debris: { name: 'debris ply', pressure: false, crackJ: 2e3, perfJ: 1e4, bluntCrackJ: 400, bluntPerfJ: 3e3, blastKPa: 60, th: { alpha: 4e-6, E: 70e9, nu: 0.22, strength: 40e6, absorb: 0.08, t: 0.02, rho: 2500, c: 800 } },
    pressure: { name: 'pressure ply', pressure: true, crackJ: 1.5e4, perfJ: 1.5e5, bluntCrackJ: 2e4, bluntPerfJ: 2e5, blastKPa: 400, th: { alpha: 70e-6, E: 3.2e9, nu: 0.35, strength: 25e6, absorb: 0.3, t: 0.02, rho: 1190, c: 1470 } },
    scratch: { name: 'scratch ply', pressure: false, crackJ: 200, perfJ: 2e3, bluntCrackJ: 300, bluntPerfJ: 2.5e3, blastKPa: 30, th: { alpha: 70e-6, E: 3.2e9, nu: 0.35, strength: 40e6, absorb: 0.05, t: 0.01, rho: 1190, c: 1470 } },
    window: { name: 'laminated window ply', pressure: false, crackJ: 60, perfJ: 400, bluntCrackJ: 150, bluntPerfJ: 900, blastKPa: 5, th: { alpha: 9e-6, E: 70e9, nu: 0.22, strength: 45e6, absorb: 0.1, t: 0.006, rho: 2500, c: 800 } },
    tempered: { name: 'toughened window pane', pressure: false, crackJ: 150, perfJ: 150, bluntCrackJ: 600, bluntPerfJ: 600, blastKPa: 18, tempered: true, th: { alpha: 9e-6, E: 70e9, nu: 0.22, strength: 120e6, absorb: 0.1, t: 0.01, rho: 2500, c: 800 } },
    floor: { name: 'walk-on floor ply', pressure: false, crackJ: 300, perfJ: 2500, bluntCrackJ: 800, bluntPerfJ: 5e3, blastKPa: 40, th: { alpha: 9e-6, E: 70e9, nu: 0.22, strength: 70e6, absorb: 0.1, t: 0.012, rho: 2500, c: 800 } },
  };
  const STACK = {
    vault: ['debris', 'pressure', 'pressure', 'scratch'],
    window: ['window', 'window'],
    tempered: ['tempered'],
    floor: ['floor', 'floor', 'floor'],
  };
  // Note: laminated pressure ply fracture mechanics: design stress σ = β·ΔP·b²/t² (β 0.33, b 2.0 m, t 0.13 m → 6.9 MPa at 88 kPa); K = 1.12·σ·√(πa); subcritical growth da/dt = V0·(K/KIC)^N.
  const GL = { beta: 0.33, b: 2.0, t: 0.13, KIC: 2.5e6, V0: 1e-5, N: 10, aFail: 1.0, cycleDa: 2e-4, tearS: 1800, tearRefKPa: 50, capLeak: 2e-6, patchLeak: 1e-6, crackNet: 1e-3 };
  const PLY_ST = ['intact', 'chipped', 'cracked', 'punctured', 'shattered'];
  const LEVEL = { intact: 0, scratched: 0.1, dented: 0.3, cracked: 0.4, jammed: 0.5, seized: 0.6, punctured: 0.8, ruptured: 0.9, shattered: 1, burst: 1, destroyed: 1 };
  const WORSE = (a, b) => ((LEVEL[a] || 0) >= (LEVEL[b] || 0) ? a : b);
  const RHO_AL = 2700;
  const INTERIOR_HARD_J = 5e3;
  const FRAG_HARM_J = 80; // Note: 79 J (58 ft·lbf) is the classic hazardous-fragment criterion.

  // ================================================================ geometry
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const fin = (x, d) => (Number.isFinite(x) ? x : d);
  const wrapPi = (a) => { a = ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; return a; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const r3 = (p) => p.map((x) => Math.round(x * 1000) / 1000);
  function erf(x) {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  const phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2));
  const gaussMass = (lo, hi, s) => phi(hi / s) - phi(lo / s);
  // Note: tube point by ring angle th and tube angle a from the vault apex (d = −R cos a, y = R sin a); normal points out of the pressure volume.
  function tubePt(th, a) { const d = -RT * Math.cos(a), y = RT * Math.sin(a), rho = C.R_TUBE + d; return [rho * Math.cos(th), y, rho * Math.sin(th)]; }
  function tubeN(th, a) { return [-Math.cos(a) * Math.cos(th), Math.sin(a), -Math.cos(a) * Math.sin(th)]; }
  // Note: deck point by arc s (m at R_FLOOR), axial y and height above the deck.
  function deckPt(s, y, h) { const th = s / C.R_FLOOR, rho = C.R_FLOOR - (h || 0); return [rho * Math.cos(th), y, rho * Math.sin(th)]; }
  // Note: FLIGHT footprint → tube angle from the apex; footprint d defaults to the lower hull (FLIGHT's convention).
  function footAlpha(fp) { const y = fp.pos[1], d = Number.isFinite(fp.d) ? fp.d : Math.sqrt(Math.max(0, RT * RT - y * y)); return Math.atan2(y, -d); }
  // Note: facility table mirrored from 30-ring.js DECKB (static layout; headless runs have no H.ring): s arc position, side ±1, facade |y| 15.5, depth D, height h.
  const segMid = (k) => (16 * k + 8) * DTH * C.R_FLOOR;
  // Note: A30 hall widening mirrored from 30-ring.js (hall 5.5..10.5 m, back depth +2.5 m).
  const DECK = {
    ops: { s: 122, side: 1, ls: 36, D: 20.5, h: 8.4, entry: -20, label: 'Operations Centre' },
    commons: { s: segMid(0) - 135, side: -1, ls: 60, D: 21.5, h: 4.8, entry: 0, label: 'Crew Commons' },
    science: { s: segMid(1) - 130, side: 1, ls: 64, D: 21.5, h: 4.8, entry: 0, label: 'Science Wing' },
    observatory: { s: segMid(1) - 20, side: -1, ls: 22, D: 28.5, h: 7.6, entry: -12, label: 'Observatory' },
    crops: { s: segMid(2) + 20, side: 1, ls: 62, D: 21.5, h: 6.2, entry: 0, label: 'Crop Bays' },
    aqua: { s: segMid(2) + 20, side: -1, ls: 50, D: 21.5, h: 5.4, label: 'Aquaponics & Stores' },
    mh1: { s: segMid(3) - 150, side: 1, ls: 34, D: 21.5, h: 11, label: 'Machine Hall 1' },
    mh2: { s: segMid(3) - 70, side: 1, ls: 34, D: 21.5, h: 11, label: 'Machine Hall 2' },
    pwr: { s: segMid(3) - 120, side: -1, ls: 24, D: 21.5, h: 13, label: 'Power Conditioning' },
    switch: { s: segMid(3) - 50, side: -1, ls: 30, D: 21.5, h: 8, label: 'Switchgear & Storage' },
    eclss: { s: segMid(4) - 95, side: 1, ls: 62, D: 21.5, h: 12, label: 'ECLSS-A · Air Revitalization' },
    water: { s: segMid(4) - 100, side: -1, ls: 52, D: 21.5, h: 11, label: 'Water Recovery' },
    fab: { s: segMid(5) - 120, side: 1, ls: 56, D: 21.5, h: 10, label: 'Fabrication Hall' },
    hull: { s: segMid(5) + 30, side: -1, ls: 20, D: 21.5, h: 6.5, label: 'Hull Access' },
  };
  const YF = 15.5;
  // Note: deck-wing hall walls (depth from the facade); single source for the glazing target and the PENETRATE boxes, mirrors the ring wing default hall.
  const HALLS = [5.5, 10.5];
  // Note: point inside a deck building (centre s, half-length ls as in 30-ring wing()): u along the building (−0.5..0.5 of its length 2·ls), w across its depth (0 facade … 1 back wall), height h.
  function roomPt(key, u, w, h) { const b = DECK[key]; return deckPt(b.s + (u || 0) * 2 * b.ls, b.side * (YF + (w === undefined ? 0.5 : w) * b.D), h === undefined ? 1.5 : h); }
  // Note: equipment registers rooms by label only; fragments reach it at a stable spot of its room footprint (assumption logged).
  const ROOM_KEY = {};
  for (const [k, b] of Object.entries(DECK)) ROOM_KEY[b.label] = k;
  function equipPos(id) {
    const own = TG.get(id);
    if (own && own.pos) return own.pos;
    const gm = /^bnd\.gate_([a-f][12])_door_(\d)$/.exec(id);
    if (gm) return deckPt(C.GATE_THETA[C.GATE_TAGS.indexOf(gm[1])] * C.R_FLOOR, [-45, 0, 45][+gm[2]], 1.2);
    const e = O.equip.get(id);
    if (!e) return null;
    const L = e.location || {};
    if (Array.isArray(L.pos)) return L.pos;
    for (const lab of [L.room, L.area]) {
      if (!lab) continue;
      const base = String(lab).split(' · rack')[0];
      const key = ROOM_KEY[base] || Object.entries(ROOM_KEY).find(([label]) => String(lab).startsWith(label));
      if (key) { const h = hash01(id); return roomPt(typeof key === 'string' ? key : key[1], -0.42 + 0.84 * h[0], 0.12 + 0.76 * h[1], 1.2); }
    }
    return null;
  }
  // Note: equipment registered by room only is placed at a fixed pseudo-random spot of its room footprint (stable per id, no RNG draw).
  function hash01(id) { let a = 2166136261, b = 5381; for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); a = Math.imul(a ^ c, 16777619) >>> 0; b = (Math.imul(b, 33) + c) >>> 0; } return [a / 4294967296, b / 4294967296]; }
  const compAt = (p) => { try { return O.atmo && O.atmo.compartmentAt ? O.atmo.compartmentAt(p) : null; } catch (e) { return null; } };
  const trueKPa = (cid) => { try { return cid && O.plant && O.plant.cP ? fin(O.plant.cP(cid), 0) : 0; } catch (e) { return 0; } };
  const compT = (cid) => { try { const s = O.plant && O.plant.S && O.plant.S.comp[cid]; return s ? s.T : 293; } catch (e) { return 293; } };

  // ================================================================ target registry
  // Note: TG id → static target {id, cls, label, pane?, geo?, pos?, comp, zone, sector, monitor, ...}; dynamic state lives sparsely in S.t[id].
  const TG = new Map();
  const ALIAS = {};
  const GEO = {};
  // Note: vault chunk c spans th ∈ [(c−0.5)Δ, (c+0.5)Δ] (chunk centre at cΔ); VAL-GLASS: cells 54 along × 60 across ≈ 2.0 × 2.2 m, the muntin grid 20-structure draws (6 × 3 per rib bay × panel).
  function vaultGeo(c) {
    const th0 = (c - 0.5) * DTH, nS = 54, nV = 60, dth = DTH / nS, da = (2 * A0) / nV;
    return {
      kind: 'vault', th0, th1: th0 + DTH, nS, nV, dth, da, cellArea: 1655 * dth * RT * da, cs: [1655 * dth, RT * da], axis(k) { const th = th0 + (Math.floor(k / 100) + 0.5) * dth; return [-Math.sin(th), 0, Math.cos(th)]; },
      center(k) { const i = Math.floor(k / 100), j = k % 100; const th = th0 + (i + 0.5) * dth, a = -A0 + (j + 0.5) * da; return { pos: tubePt(th, a), normal: tubeN(th, a), th, a }; },
      keyAt(th, a) { const i = Math.floor(wrapPi(th - th0 - Math.PI) + Math.PI) >= 0 ? Math.floor((((th - th0) % TAU) + TAU) % TAU / dth) : -1; const j = Math.floor((a + A0) / da); return i >= 0 && i < nS && j >= 0 && j < nV ? i * 100 + j : null; },
      // Note: FLIGHT's metric: along-ring distance at R_OUTER, across-tube arc at TUBE_R.
      cellsIn(fp, sig, fn) {
        const thf = fp.pos[0] * D2R, af = footAlpha(fp);
        for (let i = 0; i < nS; i++) {
          const s0 = C.R_OUTER * wrapPi(th0 + i * dth - thf), s1 = s0 + C.R_OUTER * dth;
          if (s1 < -4 * sig || s0 > 4 * sig) continue;
          const ms = gaussMass(s0, s1, sig);
          if (ms < 1e-6) continue;
          for (let j = 0; j < nV; j++) {
            const u0 = RT * wrapPi(-A0 + j * da - af), u1 = u0 + RT * da;
            if (u1 < -4 * sig || u0 > 4 * sig) continue;
            fn(i * 100 + j, ms * gaussMass(u0, u1, sig));
          }
        }
      },
      intercept(fp, sig) { const thf = fp.pos[0] * D2R, af = footAlpha(fp); const s0 = C.R_OUTER * wrapPi(th0 - thf); const c0 = RT * wrapPi(0 - af); return gaussMass(s0, s0 + C.R_OUTER * DTH, sig) * gaussMass(c0 - RT * A0, c0 + RT * A0, sig); },
      near(p, r, fn) { const th = Math.atan2(p[2], p[0]); const i0 = Math.floor((((th - th0) % TAU) + TAU) % TAU / dth); if (i0 > nS + 20 && i0 < TAU / dth - 20) return; for (let i = 0; i < nS; i++) for (let j = 0; j < nV; j++) { const k = i * 100 + j; const q = this.center(k).pos; const dd = dist(p, q); if (dd <= r) fn(k, dd); } },
    };
  }
  // Note: lower hull of sector k (opaque, tube angle a ∈ [A0, 2π − A0]); panels 2 × 2 m.
  function hullGeo(k) {
    const th0 = k * TAU / 6, span = TAU / 6, nS = Math.round(span * 1730 / 2), dth = span / nS, half = Math.PI - A0, nV = Math.round((2 * half * RT) / 2), da = (2 * half) / nV;
    return {
      kind: 'hull', th0, th1: th0 + span, nS, nV, dth, da, cellArea: 1730 * dth * RT * da, cs: [1730 * dth, RT * da], axis(key) { const th = th0 + (Math.floor(key / 1000) + 0.5) * dth; return [-Math.sin(th), 0, Math.cos(th)]; },
      center(key) { const i = Math.floor(key / 1000), j = key % 1000; const th = th0 + (i + 0.5) * dth, a = A0 + (j + 0.5) * da; return { pos: tubePt(th, a), normal: tubeN(th, a), th, a }; },
      cellsIn(fp, sig, fn) {
        const thf = th0 + span / 2 + wrapPi(fp.pos[0] * D2R - th0 - span / 2), af = footAlpha(fp); // Note: VAL-DEBRIS: footprint angle taken nearest this sector (the 0°/360° seam).
        const i0 = Math.floor((thf - th0) / dth), di = Math.ceil((4 * sig) / (C.R_OUTER * dth)) + 1;
        for (let i = Math.max(0, i0 - di); i <= Math.min(nS - 1, i0 + di); i++) {
          const s0 = C.R_OUTER * (th0 + i * dth - thf), s1 = s0 + C.R_OUTER * dth;
          const ms = gaussMass(s0, s1, sig);
          if (ms < 1e-6) continue;
          for (let j = 0; j < nV; j++) {
            const u0 = RT * wrapPi(A0 + j * da - af), u1 = u0 + RT * da;
            if (u1 < -4 * sig || u0 > 4 * sig) continue;
            fn(i * 1000 + j, ms * gaussMass(u0, u1, sig));
          }
        }
      },
      intercept(fp, sig) { const thf = th0 + span / 2 + wrapPi(fp.pos[0] * D2R - th0 - span / 2), af = footAlpha(fp); const s0 = C.R_OUTER * (th0 - thf); const c0 = RT * wrapPi(Math.PI - af); return gaussMass(s0, s0 + C.R_OUTER * span, sig) * gaussMass(c0 - RT * half, c0 + RT * half, sig); },
    };
  }
  // Note: flat panel geometry (facades, cab floors): origin o, unit axes eu/ev (m), n normal, cells cu × cv.
  function flatGeo(o, eu, ev, n, lu, lv, cu, cv, skipU) {
    const nU = Math.max(1, Math.round(lu / cu)), nV = Math.max(1, Math.round(lv / cv));
    const skip = (i) => !!skipU && skipU.some(([a, b]) => (i + 1) * (lu / nU) > a && i * (lu / nU) < b);
    return {
      kind: 'flat', nU, nV, cellArea: (lu / nU) * (lv / nV), cs: [lu / nU, lv / nV], axis: () => eu,
      center(k) { const i = Math.floor(k / 100), j = k % 100; const u = (i + 0.5) * (lu / nU), v = (j + 0.5) * (lv / nV); return { pos: [o[0] + eu[0] * u + ev[0] * v, o[1] + eu[1] * u + ev[1] * v, o[2] + eu[2] * u + ev[2] * v], normal: n }; },
      near(p, r, fn) { for (let i = 0; i < nU; i++) { if (skip(i)) continue; for (let j = 0; j < nV; j++) { const k = i * 100 + j; const dd = dist(p, this.center(k).pos); if (dd <= r) fn(k, dd); } } },
    };
  }
  // Note: PENETRATE: glazing band following the deck curvature (arc s0…s0+lu at axial y, heights h0…h0+lv, one row of cells ≈ cu wide), normal n.
  function arcGeo(s0, y, h0, n, lu, lv, cu, skipU) {
    const nU = Math.max(1, Math.round(lu / cu)), du = lu / nU;
    const skip = (i) => !!skipU && skipU.some(([a, b]) => (i + 1) * du > a && i * du < b);
    return {
      kind: 'flat', nU, nV: 1, cellArea: du * lv, cs: [du, lv], arc: { s0, h0, lu, lv, skip: skipU },
      axis(k) { const th = (s0 + (Math.floor(k / 100) + 0.5) * du) / C.R_FLOOR; return [-Math.sin(th), 0, Math.cos(th)]; },
      center(k) { return { pos: deckPt(s0 + (Math.floor(k / 100) + 0.5) * du, y, h0 + lv / 2), normal: n }; },
      near(p, r, fn) { for (let i = 0; i < nU; i++) { if (skip(i)) continue; const k = i * 100, dd = dist(p, this.center(k).pos); if (dd <= r) fn(k, dd); } },
    };
  }
  // Note: garden polar cap (sphere r 356 m beyond |y| 250): rings of 2 m, azimuth cells ≈ 2.2 m.
  function capGeo(sign) {
    const R = 356, pmax = Math.acos(C.POLAR_CAP_Y / R), nR = Math.round((R * pmax) / 2), dp = pmax / nR;
    const nAz = (j) => Math.max(1, Math.round((TAU * R * Math.sin((j + 0.5) * dp)) / 2.2));
    return {
      kind: 'cap', R, nR, cellArea: 4.4, cs: [2.2, 2],
      center(k) { const j = Math.floor(k / 10000), i = k % 10000; const p = (j + 0.5) * dp, b = ((i + 0.5) / nAz(j)) * TAU; const nrm = [Math.sin(p) * Math.cos(b), sign * Math.cos(p), Math.sin(p) * Math.sin(b)]; return { pos: nrm.map((x) => x * R), normal: nrm }; },
      // Note: PENETRATE: azimuth tangent as the cell axis, radial projection and FLIGHT's 3-D footprint (the Gaussian share inside the cap rim).
      axis(k) { const j = Math.floor(k / 10000), b = (((k % 10000) + 0.5) / nAz(j)) * TAU; return [-Math.sin(b), 0, Math.cos(b)]; },
      proj(p) { const l = Math.hypot(p[0], p[1], p[2]) || 1; return p.map((x) => (x * R) / l); },
      cellsIn(fp, sig, fn) { cells3In(this, fp, sig, fn); },
      intercept(fp, sig) { const p = fp && fp.p3; if (!p) return 0; const l = Math.hypot(p[0], p[1], p[2]) || 1; if (Math.abs(l - C.SPHERE_OUTER) > 8 + 3 * sig) return 0; return phi(((pmax - Math.acos(clamp((sign * p[1]) / l, -1, 1))) * R) / sig); },
      near(p, r, fn) { const d0 = Math.hypot(p[0], p[1], p[2]); if (Math.abs(d0 - R) > r || p[1] * sign < 0) return; const pp = Math.acos(clamp((p[1] * sign) / d0, -1, 1)), b = Math.atan2(p[2], p[0]); const j0 = Math.floor(pp / dp), dj = Math.ceil(r / (R * dp)) + 1; for (let j = Math.max(0, j0 - dj); j <= Math.min(nR - 1, j0 + dj); j++) { const n = nAz(j); const i0 = Math.floor(((((b / TAU) % 1) + 1) % 1) * n), di = Math.min(n, Math.ceil(r / Math.max(0.5, R * Math.sin((j + 0.5) * dp) * (TAU / n))) + 1); const all = 2 * di + 1 >= n; for (let q = all ? 0 : -di; all ? q < n : q <= di; q++) { const i = all ? q : ((i0 + q) % n + n) % n; const k = j * 10000 + i; const dd = dist(p, this.center(k).pos); if (dd <= r) fn(k, dd); } } },
    };
  }
  // Note: spoke glass tube (radius 14 m) from the sphere (ρ 360) to the vault (ρ 1640); cells 2.2 m along × 2.2 m around.
  function spokeGeo(k) {
    const th = C.SPOKE_THETA[k], R = C.SPOKE_R, L0 = C.SPHERE_OUTER, L1 = C.CEIL_RHO, nL = Math.round((L1 - L0) / 2.2), nC = Math.round((TAU * R) / 2.2);
    const ax = [Math.cos(th), 0, Math.sin(th)], tn = [-Math.sin(th), 0, Math.cos(th)];
    return {
      kind: 'spoke', cellArea: ((L1 - L0) / nL) * ((TAU * R) / nC), cs: [(L1 - L0) / nL, (TAU * R) / nC], axis: () => ax,
      center(key) { const i = Math.floor(key / 100), j = key % 100; const rho = L0 + (i + 0.5) * ((L1 - L0) / nL), g = ((j + 0.5) / nC) * TAU; const nrm = [tn[0] * Math.sin(g), Math.cos(g), tn[2] * Math.sin(g)]; return { pos: [ax[0] * rho + nrm[0] * R, nrm[1] * R, ax[2] * rho + nrm[2] * R], normal: nrm }; },
      near(p, r, fn) { const rho = p[0] * ax[0] + p[2] * ax[2]; const i0 = Math.floor((rho - L0) / ((L1 - L0) / nL)); if (i0 < -10 || i0 > nL + 10) return; const di = Math.ceil(r / 2.2) + 1; for (let i = Math.max(0, i0 - di); i <= Math.min(nL - 1, i0 + di); i++) for (let j = 0; j < nC; j++) { const key = i * 100 + j; const dd = dist(p, this.center(key).pos); if (dd <= r) fn(key, dd); } },
      // Note: PENETRATE: FLIGHT's 3-D footprint on this tube (p3 projected radially onto r 14): Gaussian mass per cell and on the whole tube.
      proj(p) { const al = p[0] * ax[0] + p[2] * ax[2], q = [p[0] - ax[0] * al, p[1], p[2] - ax[2] * al], l = Math.hypot(q[0], q[1], q[2]) || 1; return [ax[0] * al + (q[0] * R) / l, (q[1] * R) / l, ax[2] * al + (q[2] * R) / l]; },
      cellsIn(fp, sig, fn) { cells3In(this, fp, sig, fn); },
      intercept(fp, sig) { const p = fp && fp.p3; if (!p) return 0; const al = p[0] * ax[0] + p[2] * ax[2], lat = Math.hypot(p[0] - ax[0] * al, p[1], p[2] - ax[2] * al); if (Math.abs(lat - R) > 3 + 3 * sig) return 0; return phi((al - L0) / sig) * phi((L1 - al) / sig); },
    };
  }
  // Note: PENETRATE: Gaussian footprint (centre p3 on the surface, σ) over the cells of a 3-D geometry; each nearby cell by its own axes (axis(k) along, normal × axis across).
  function cells3In(geo, fp, sig, fn) {
    if (!fp || !Array.isArray(fp.p3)) return;
    const p = geo.proj ? geo.proj(fp.p3) : fp.p3, a = geo.cs[0] / 2, b = geo.cs[1] / 2;
    geo.near(p, 4 * sig + Math.hypot(a, b), (k) => {
      const c = geo.center(k), u = geo.axis(k), n = c.normal, w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const d = [c.pos[0] - p[0], c.pos[1] - p[1], c.pos[2] - p[2]], su = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], sw = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
      const m = gaussMass(su - a, su + a, sig) * gaussMass(sw - b, sw + b, sig);
      if (m > 1e-6) fn(k, m);
    });
  }
  // Note: PENETRATE: sphere band (centre ctr, pole axis U, reference E1 ⟂ U, radius R, polar angle q0…q1 from U) in rings of `cell` m, azimuth cells ≈ `cell` m; key j·10000 + i.
  function bandGeo(kind, ctr, U, E1, R, q0, q1, cell) {
    const E2 = [U[1] * E1[2] - U[2] * E1[1], U[2] * E1[0] - U[0] * E1[2], U[0] * E1[1] - U[1] * E1[0]];
    const nR = Math.max(1, Math.round((R * (q1 - q0)) / cell)), dq = (q1 - q0) / nR;
    const nAz = (j) => Math.max(1, Math.round((TAU * R * Math.sin(q0 + (j + 0.5) * dq)) / cell));
    const dirOf = (q, b) => { const s = Math.sin(q), cb = Math.cos(b), sb = Math.sin(b); return [U[0] * Math.cos(q) + (E1[0] * cb + E2[0] * sb) * s, U[1] * Math.cos(q) + (E1[1] * cb + E2[1] * sb) * s, U[2] * Math.cos(q) + (E1[2] * cb + E2[2] * sb) * s]; };
    const polar = (p) => { const d = [p[0] - ctr[0], p[1] - ctr[1], p[2] - ctr[2]], l = Math.hypot(d[0], d[1], d[2]) || 1; return { l, q: Math.acos(clamp((d[0] * U[0] + d[1] * U[1] + d[2] * U[2]) / l, -1, 1)), b: Math.atan2(d[0] * E2[0] + d[1] * E2[1] + d[2] * E2[2], d[0] * E1[0] + d[1] * E1[1] + d[2] * E1[2]) }; };
    return {
      kind, R, ctr, nR, cellArea: cell * cell, cs: [cell, cell],
      center(k) { const j = Math.floor(k / 10000), i = k % 10000, q = q0 + (j + 0.5) * dq, b = ((i + 0.5) / nAz(j)) * TAU, n = dirOf(q, b); return { pos: [ctr[0] + n[0] * R, ctr[1] + n[1] * R, ctr[2] + n[2] * R], normal: n, q, b }; },
      axis(k) { const j = Math.floor(k / 10000), b = (((k % 10000) + 0.5) / nAz(j)) * TAU; return [-E1[0] * Math.sin(b) + E2[0] * Math.cos(b), -E1[1] * Math.sin(b) + E2[1] * Math.cos(b), -E1[2] * Math.sin(b) + E2[2] * Math.cos(b)]; },
      near(p, r, fn) {
        const P = polar(p);
        if (Math.abs(P.l - R) > r) return;
        const j0 = Math.floor((P.q - q0) / dq), dj = Math.ceil(r / (R * dq)) + 1;
        for (let j = Math.max(0, j0 - dj); j <= Math.min(nR - 1, j0 + dj); j++) {
          const n = nAz(j), i0 = Math.floor(((((P.b / TAU) % 1) + 1) % 1) * n), di = Math.ceil(r / Math.max(0.5, (R * Math.sin(q0 + (j + 0.5) * dq) * TAU) / n)) + 1;
          const all = 2 * di + 1 >= n;
          for (let s = all ? 0 : -di; all ? s < n : s <= di; s++) { const i = all ? s : ((i0 + s) % n + n) % n, k = j * 10000 + i, dd = dist(p, this.center(k).pos); if (dd <= r) fn(k, dd); }
        }
      },
      proj(p) { const d = [p[0] - ctr[0], p[1] - ctr[1], p[2] - ctr[2]], l = Math.hypot(d[0], d[1], d[2]) || 1; return [ctr[0] + (d[0] * R) / l, ctr[1] + (d[1] * R) / l, ctr[2] + (d[2] * R) / l]; },
      polar,
      cellsIn(fp, sig, fn) { cells3In(this, fp, sig, fn); },
      intercept(fp, sig) { const p = fp && fp.p3; if (!p) return 0; const P = polar(p); if (Math.abs(P.l - R) > 3 + 3 * sig) return 0; return phi(((P.q - q0) * R) / sig) * phi(((q1 - P.q) * R) / sig); },
    };
  }
  // Note: PENETRATE: central lift shaft glazing (60-elevators: glass tube r CLIFT_R along the chord, s ∈ ±[NODE_S, SHAFT_END]); cells ≈ 2 m along × 2 m around, key i·100 + j (i over both halves).
  function cliftGeo() {
    const R = C.CLIFT_R, NS = Math.sqrt(C.CLIFT_NODE_R ** 2 - R * R), SE = C.CLIFT_HALF - 3.9, nL = Math.round((SE - NS) / 2), ds = (SE - NS) / nL, nC = Math.round((TAU * R) / 2);
    const M = C.CLIFT_MID, U = C.CLIFT_DIR, SD = [-U[2], 0, U[0]];
    const sOf = (i) => (i < nL ? -SE + (i + 0.5) * ds : NS + (i - nL + 0.5) * ds);
    return {
      kind: 'clift', R, NS, SE, cellArea: ds * ((TAU * R) / nC), cs: [ds, (TAU * R) / nC], axis: () => U,
      center(k) { const i = Math.floor(k / 100), j = k % 100, s = sOf(i), g = ((j + 0.5) / nC) * TAU, n = [SD[0] * Math.cos(g), Math.sin(g), SD[2] * Math.cos(g)]; return { pos: [M[0] + U[0] * s + n[0] * R, n[1] * R, M[2] + U[2] * s + n[2] * R], normal: n }; },
      near(p, r, fn) {
        const s = (p[0] - M[0]) * U[0] + (p[2] - M[2]) * U[2], lat = Math.hypot(p[0] - M[0] - U[0] * s, p[1], p[2] - M[2] - U[2] * s);
        if (Math.abs(lat - R) > r || Math.abs(s) < NS - r || Math.abs(s) > SE + r) return;
        const i0 = s < 0 ? Math.floor((s + SE) / ds) : nL + Math.floor((s - NS) / ds), di = Math.ceil(r / ds) + 1;
        for (let i = Math.max(s < 0 ? 0 : nL, i0 - di); i <= Math.min(s < 0 ? nL - 1 : 2 * nL - 1, i0 + di); i++) for (let j = 0; j < nC; j++) { const k = i * 100 + j, dd = dist(p, this.center(k).pos); if (dd <= r) fn(k, dd); }
      },
    };
  }

  function addTarget(t) {
    const d = Object.assign({ cls: 'structure', pressure: false, sector: null, monitor: null, zone: null }, t);
    TG.set(d.id, d);
    return d;
  }
  // Note: structural damage targets FLIGHT's engine can hit are plain entities (family 'structure') with location.exposure and a damage endpoint.
  function exposedEntity(d, zone, ex) {
    const obj = { id: d.id, label: d.label, location: { area: d.area || 'Exterior', room: d.label, exposure: zone }, exposure: ex, damage: (sev, hit) => endpoint(d.id, sev, hit) };
    O.entity.add(d.id, 'structure', ['STRUCTURE'], obj);
    return obj;
  }
  const L6 = ['a', 'b', 'c', 'd', 'e', 'f'];
  function registerTargets() {
    for (let c = 0; c < C.N_CHUNKS; c++) {
      const id = 'glass.vault.c' + String(c).padStart(2, '0'), k = Math.floor(c / 16);
      const geo = vaultGeo(c);
      GEO[id] = geo;
      const inside = deckPt(c * DTH * C.R_FLOOR, 0, 10);
      const d = addTarget({ id, cls: 'glass', label: 'Vault glazing · chunk ' + c, pane: 'vault', stack: STACK.vault, geo, pressure: true, sector: k, group: 'glass.vault.s' + (k + 1), monitor: 'structure.monitor_s' + (k + 1), zone: 'ext.ring.s' + (k + 1), compFn: () => compAt(inside), pos: tubePt(c * DTH, 0) });
      // Note: VAL-GLASS: hardJ 10 J so single sub-kJ grains reach the ply model (FLIGHT drops hits below 1 % of hardJ); the stack response is per fragment.
      exposedEntity(d, 'ext.ring.s' + (k + 1), { pos: [c * DTH / D2R, 0], d: -RT, area: 14270, shield: 0, vuln: 1, hardJ: 10, intercept: (ev) => interceptFor(d, ev) });
    }
    for (let k = 0; k < 6; k++) {
      const id = 'hull.ring.s' + (k + 1), geo = hullGeo(k);
      GEO[id] = geo;
      const d = addTarget({ id, cls: 'hull', label: 'Lower hull · sector ' + (k + 1), geo, pressure: true, sector: k, monitor: 'structure.monitor_s' + (k + 1), zone: 'ext.ring.s' + (k + 1), compFn: () => hullComp(k), pos: tubePt((k * 60 + 30) * D2R, Math.PI) });
      exposedEntity(d, 'ext.ring.s' + (k + 1), { pos: [k * 60 + 30, 0], d: RT, area: 2e5, shield: 0, vuln: 1, hardJ: 100, intercept: (ev) => interceptFor(d, ev) }); // Note: VAL-HULL: hardJ 100 J so FLIGHT's 1 % severity cut passes every fragment the hull model can record.
    }
    // Note: garden caps: double cap with a monitored interspace (research structure F13) modelled as the same four-ply stack; a failed cell vents the garden only when both pressure plies fail.
    for (const [sgn, nm] of [[1, 'pos'], [-1, 'neg']]) {
      const id = 'glass.cap.' + nm, geo = capGeo(sgn);
      GEO[id] = geo;
      addTarget({ id, cls: 'glass', label: 'Garden polar cap ' + (sgn > 0 ? '+Y' : '−Y'), pane: 'cap', stack: STACK.vault, geo, pressure: true, sector: 'garden', group: id, monitor: 'structure.monitor_garden', zone: 'ext.hub', compFn: () => 'atm.garden', pos: [0, sgn * 330, 0] });
    }
    // Note: PENETRATE: hub sphere shell (r 360 m, |y| ≤ 250) in 2 × 2 m panels; the garden is behind it (compartment atm.garden), FLIGHT strikes it by geometry (zone ext.hub).
    {
      const qa = Math.acos(C.POLAR_CAP_Y / C.SPHERE_OUTER), geo = bandGeo('hub', [0, 0, 0], [0, 1, 0], [1, 0, 0], C.SPHERE_OUTER, qa, Math.PI - qa, 2);
      GEO['hull.hub'] = geo;
      const d = addTarget({ id: 'hull.hub', cls: 'hull', label: 'Hub sphere shell', geo, wall: HUBW, pressure: true, sector: 'garden', monitor: 'structure.monitor_garden', zone: 'ext.hub', compFn: () => 'atm.garden', pos: [C.SPHERE_OUTER, 0, 0] });
      exposedEntity(d, 'ext.hub', { area: 1.13e6, shield: 0, vuln: 1, hardJ: 100, intercept: (ev) => interceptFor(d, ev) });
    }
    // Note: PENETRATE: central lift shaft and node glazing (60-elevators: glass tube r 6 along the chord, node sphere r 10 with the shaft openings), laminated like the facade windows (assumption).
    {
      const geoS = cliftGeo(), U = C.CLIFT_DIR, geoN = bandGeo('node', C.CLIFT_MID.slice(), U, [0, 1, 0], C.CLIFT_NODE_R - 0.03, Math.asin(C.CLIFT_R / C.CLIFT_NODE_R), Math.PI - Math.asin(C.CLIFT_R / C.CLIFT_NODE_R), 2);
      GEO['glass.clift.shaft'] = geoS; GEO['glass.clift.node'] = geoN;
      addTarget({ id: 'glass.clift.shaft', cls: 'glass', label: 'Central lift shaft glazing', pane: 'shaft', stack: STACK.window, geo: geoS, pressure: false, sector: 'garden', compFn: () => 'atm.garden', pos: C.CLIFT_MID.slice() });
      addTarget({ id: 'glass.clift.node', cls: 'glass', label: 'Central lift node glazing', pane: 'node', stack: STACK.window, geo: geoN, pressure: false, sector: 'garden', compFn: () => 'atm.garden', pos: C.CLIFT_MID.slice() });
    }
    for (let k = 0; k < 6; k++) {
      const id = 'glass.spoke.' + L6[k], geo = spokeGeo(k);
      GEO[id] = geo;
      addTarget({ id, cls: 'glass', label: 'Spoke ' + C.SPOKE_LABELS[k] + ' glazing', pane: 'spoke', stack: STACK.vault, geo, pressure: true, sector: 'spokes', group: id, monitor: 'structure.monitor_spokes', zone: 'ext.spoke.' + L6[k], compFn: () => 'atm.spoke_' + L6[k], pos: [Math.cos(C.SPOKE_THETA[k]) * 1000, 0, Math.sin(C.SPOKE_THETA[k]) * 1000] });
    }
    // Note: building facades facing the walkway (pressure-rated modules, equalised in normal operation): laminated, the mess windows toughened.
    const WIN = [['ops', 'window', 'Operations Centre glass front'], ['science', 'window', 'Science Wing lab fronts'], ['crops', 'window', 'Crop Bays glass fronts'], ['commons', 'tempered', 'Crew Commons mess windows'], ['observatory', 'window', 'Observatory bay glazing']];
    for (const [key, kind, label] of WIN) {
      const b = DECK[key], id = 'glass.window.' + key;
      // Note: ground-floor window band (sill 0.95 m, head 2.3 m as 30-ring wall()) along the facade, entrance ±2.5 m left out; window piers are not mirrored (logged).
      const s0 = b.s - b.ls, y = b.side * YF;
      const o = deckPt(s0, y, 0.95), th0 = s0 / C.R_FLOOR;
      const eu = [-Math.sin(th0), 0, Math.cos(th0)], ev = [-Math.cos(th0), 0, -Math.sin(th0)];
      const geo = flatGeo(o, eu, ev, [0, -b.side, 0], 2 * b.ls, 1.35, 2, 1.35, [[b.ls + (b.entry || 0) - 2.5, b.ls + (b.entry || 0) + 2.5]]);
      geo.arc = { s0, h0: 0.95, lu: 2 * b.ls, lv: 1.35, skip: [[b.ls + (b.entry || 0) - 2.5, b.ls + (b.entry || 0) + 2.5]] }; // Note: PENETRATE: arc parameters of the band (cell lookup by ring coordinates).
      GEO[id] = geo;
      addTarget({ id, cls: 'glass', label, pane: kind, stack: STACK[kind], geo, pressure: false, sector: Math.floor(b.s / (TAU * C.R_FLOOR / 6)), room: b.label, compFn: () => compAt(deckPt(b.s, 0, 1)), pos: deckPt(b.s, y, 1.6) });
    }
    // Note: PENETRATE: ECLSS-A hallway glazing of the Air Revitalization hall (30-ring: laminated run 0.12…3.15 m along the hall back wall HALLS[1] behind the facade, door at u −40 m, 0.7 m end margins).
    {
      const b = DECK.eclss, s0 = b.s - b.ls + 0.7, y = b.side * (YF + HALLS[1]), lu = 2 * b.ls - 1.4, door = b.ls - 0.7 - 40;
      const geo = arcGeo(s0, y, 0.12, [0, -b.side, 0], lu, 3.03, 2, [[door - 1.8, door + 1.8]]);
      GEO['glass.window.eclss_hall'] = geo;
      addTarget({ id: 'glass.window.eclss_hall', cls: 'glass', label: 'ECLSS-A hall glazing (hallway)', pane: 'window', stack: STACK.window, geo, pressure: false, sector: Math.floor(b.s / (TAU * C.R_FLOOR / 6)), room: b.label, compFn: () => compAt(roomPt('eclss', 0, 0.35, 1)), pos: deckPt(b.s, y, 1.6) });
    }
    // Note: lift cab floors (laminated walk-on glass, 3 × 12 mm); anchored at the spoke lobby, rows carry `anchor` so renderers follow the moving cab.
    for (let k = 0; k <= 6; k++) {
      const x = k < 6 ? L6[k] : 'central', id = 'glass.cab.' + x;
      const th = k < 6 ? C.SPOKE_THETA[k] : C.CLIFT_END_THETA[0];
      const ctr = k < 6 ? [(C.R_FLOOR - 0.05) * Math.cos(th), 0, (C.R_FLOOR - 0.05) * Math.sin(th)] : [C.GARDEN_RHO0 * Math.cos(th), 0, C.GARDEN_RHO0 * Math.sin(th)];
      const eu = [-Math.sin(th), 0, Math.cos(th)], ev = [0, 1, 0];
      const o = [ctr[0] - eu[0] * 3 - ev[0] * 3, ctr[1] - 3, ctr[2] - eu[2] * 3];
      const geo = flatGeo(o, eu, ev, [-Math.cos(th), 0, -Math.sin(th)], 6, 6, 1, 1);
      GEO[id] = geo;
      addTarget({ id, cls: 'glass', label: 'Lift cab ' + x.toUpperCase() + ' floor glass', pane: 'floor', stack: STACK.floor, geo, pressure: false, sector: 'spokes', anchor: 'lift.cab_' + x, compFn: () => (k < 6 ? 'atm.spoke_' + x : 'atm.garden'), pos: ctr });
      ALIAS['lift.cab_' + x] = id;
    }
    for (const [id, p] of Object.entries(PIPES)) addTarget({ id, cls: 'pipe', label: p.label, pos: p.pos, sector: p.sector, room: p.room, monitor: 'structure.monitor_s' + (typeof p.sector === 'number' ? p.sector + 1 : 1), compFn: () => compAt(p.pos) });
    for (const [id, v] of Object.entries(VESSELS)) addTarget({ id, cls: 'vessel', label: v.label, pos: v.pos, sector: v.sector, room: v.room, compFn: () => v.comp || compAt(v.pos) });
  }
  function interceptFor(d, ev) {
    const fp = ev.footprint;
    const geo = GEO[d.id];
    if (!fp || !fp.pos) return 0;
    const sig = Math.max(0.5, fp.radiusM || 6);
    return fin(ev.fragments, 1) * geo.intercept(fp, sig);
  }
  // Note: VAL-DEBRIS: cell containing the footprint centre (most probable cell of a 5 cm spot), null when the centre is off this target.
  function centreCellOf(geo, fp) { let k0 = null, m0 = 0.25; geo.cellsIn(fp, 0.05, (k, m) => { if (m > m0) { m0 = m; k0 = k; } }); return k0; }

  // ================================================================ pipes and vessels (static tables)
  // Note: pipe segments: medium, inventory drawn from, pressure (kPa), bore and wall (mm), segment volume between isolation valves (L), position and floor sump (low point).
  const PIPES = {
    'pipe.water.potable_s5': { label: 'Potable water main · Water Recovery', medium: 'water', inv: { kind: 'tank', id: 'water.potable' }, pKPa: 400, dMm: 80, wallMm: 4, segL: 900, sector: 4, room: 'Water Recovery', host: 'ctl.water', bus: 's5', cap: 'water', pos: roomPt('water', 0.2, 0.3, 3.2), sump: roomPt('water', 0.2, 0.3, 0.02) },
    'pipe.water.grey_s1': { label: 'Grey water return · Crew Commons', medium: 'water', inv: { kind: 'tank', id: 'water.grey' }, pKPa: 150, dMm: 100, wallMm: 4, segL: 1200, sector: 0, room: 'Crew Commons', host: 'ctl.water', bus: 's1', cap: 'water', pos: roomPt('commons', -0.3, 0.8, 2.6), sump: roomPt('commons', -0.3, 0.8, 0.02) },
    'pipe.water.reserve_s3': { label: 'Reserve water transfer line · sector 3', medium: 'water', inv: { kind: 'tank', id: 'water.reserve' }, pKPa: 350, dMm: 100, wallMm: 5, segL: 1500, sector: 2, room: 'Aquaponics & Stores', host: 'ctl.water', bus: 's3', cap: 'water', pos: roomPt('aqua', 0.35, 0.9, 3), sump: roomPt('aqua', 0.35, 0.9, 0.02) },
    'pipe.water.garden_main': { label: 'Garden irrigation main (reservoir ring)', medium: 'water', inv: { kind: 'tank', id: 'water.reservoir' }, pKPa: 300, dMm: 150, wallMm: 5, segL: 4000, sector: 'garden', room: 'Hub Garden', host: 'ctl.water', bus: 'garden', cap: 'water', pos: [C.GARDEN_RHO0 - 0.5, 18, 0], sump: [C.GARDEN_RHO0, 18, 0] },
    'pipe.thermal.loop_a': { label: 'Loop A supply header · Machine Hall 1', medium: 'coolant', inv: { kind: 'loop', id: 'a' }, pKPa: 350, dMm: 250, wallMm: 8, segL: 3000, sector: 3, room: 'Machine Hall 1', host: 'ctl.thermal', bus: 's4', cap: 'thermal', pos: roomPt('mh1', -0.3, 0.7, 4), sump: roomPt('mh1', -0.3, 0.7, 0.02) },
    'pipe.thermal.loop_b': { label: 'Loop B supply header · Machine Hall 1', medium: 'coolant', inv: { kind: 'loop', id: 'b' }, pKPa: 350, dMm: 40, wallMm: 3, segL: 60, sector: 3, room: 'Machine Hall 1', host: 'ctl.thermal', bus: 's4', cap: 'thermal', pos: roomPt('mh1', -0.1, 0.7, 3.5), sump: roomPt('mh1', -0.1, 0.7, 0.02) },
    'pipe.thermal.loop_c': { label: 'Loop C supply header · Machine Hall 1', medium: 'coolant', inv: { kind: 'loop', id: 'c' }, pKPa: 350, dMm: 200, wallMm: 7, segL: 2200, sector: 3, room: 'Machine Hall 1', host: 'ctl.thermal', bus: 's4', cap: 'thermal', pos: roomPt('mh1', 0.1, 0.7, 4), sump: roomPt('mh1', 0.1, 0.7, 0.02) },
    'pipe.thermal.loop_d': { label: 'Loop D supply header · Machine Hall 1', medium: 'coolant', inv: { kind: 'loop', id: 'd' }, pKPa: 350, dMm: 180, wallMm: 7, segL: 1800, sector: 3, room: 'Machine Hall 1', host: 'ctl.thermal', bus: 's4', cap: 'thermal', pos: roomPt('mh1', 0.3, 0.7, 4), sump: roomPt('mh1', 0.3, 0.7, 0.02) },
    'pipe.lox.feed_s5': { label: 'LOX feed line (store → O2 vaporiser)', medium: 'lox', inv: { kind: 'store', id: 'lss.o2_store' }, pKPa: 300, dMm: 25, wallMm: 2, segL: 40, sector: 4, room: 'ECLSS-A · Air Revitalization', host: 'ctl.lifesupport', bus: 's5', cap: 'lifesupport', cryo: true, pos: roomPt('eclss', 0.3, 0.8, 2.5), sump: roomPt('eclss', 0.3, 0.8, 0.02) },
    'pipe.ln2.feed_s5': { label: 'LN2 feed line (store → N2 vaporiser)', medium: 'ln2', inv: { kind: 'store', id: 'lss.n2_store' }, pKPa: 300, dMm: 25, wallMm: 2, segL: 40, sector: 4, room: 'ECLSS-A · Air Revitalization', host: 'ctl.lifesupport', bus: 's5', cap: 'lifesupport', cryo: true, pos: roomPt('eclss', 0.34, 0.8, 2.5), sump: roomPt('eclss', 0.34, 0.8, 0.02) }, // Note: VAL-FLUIDS: u 0.34 lies in the aisle between scrubbers 4 and 5 (u 0.4 was inside scrubber 5's housing in 30-ring).
  };
  const MEDIUM = { water: { rho: 1000, gas: null }, coolant: { rho: 1050, gas: null }, lox: { rho: 1141, gas: 'o2', M: 0.032 }, ln2: { rho: 807, gas: 'n2', M: 0.028 }, nh3: { rho: 682, gas: 'nh3', M: 0.017 } };
  // Note: saturation fits ln P(kPa) = A − B/T through two tabulated points each; above Tc a full vessel's isochore is taken as P = Pc·(T/Tc)^8 (crude, logged).
  const FLUID = {
    o2: { A: 13.925, B: 839.5, Tc: 154.6, Pc: 5043, Tb: 90.2, rhoL: 1141, cL: 1700, hfg: 213e3, g: 1.4, M: 0.032, medium: 'lox' },
    n2: { A: 13.644, B: 698.6, Tc: 126.2, Pc: 3396, Tb: 77.4, rhoL: 807, cL: 2040, hfg: 199e3, g: 1.4, M: 0.028, medium: 'ln2' },
    co2: { A: 15.373, B: 1970, Tc: 304.1, Pc: 7377, Tb: 216.6, rhoL: 1030, Tr: 253, cL: 2000, hfg: 280e3, g: 1.3, M: 0.044, medium: 'co2' },
    h2: { A: 10.99, B: 129.8, Tc: 33.2, Pc: 1297, Tb: 20.3, rhoL: 71, cL: 9700, hfg: 446e3, g: 1.41, M: 0.002, medium: 'lh2' },
  };
  const psat = (F, T) => (T < F.Tc ? Math.exp(F.A - F.B / T) : F.Pc * Math.pow(T / F.Tc, 8));
  const tsat = (F, P) => (P < F.Pc ? F.B / (F.A - Math.log(P)) : F.Tc * Math.pow(P / F.Pc, 1 / 8));
  // Note: saturated liquid density by Guggenheim's fit ρ/ρc = 1 + 0.75(1−Tr) + 1.75(1−Tr)^⅓, scaled to the tabulated density at the normal boiling point (LOX 973 kg/m³ at 120 K, NIST 973).
  const gug = (F, T) => { const x = Math.max(0, 1 - T / F.Tc); return 1 + 0.75 * x + 1.75 * Math.cbrt(x); };
  // Note: Tr = temperature of the tabulated rhoL when it is not the boiling point (CO2: 1030 kg/m³ at 253 K).
  const rhoLiq = (F, T) => (F.rhoL * gug(F, T)) / gug(F, F.Tr || F.Tb);
  // Note: latent heat by the Watson correlation hfg(T) = hfg(Tb)·((Tc−T)/(Tc−Tb))^0.38 (LOX 169 kJ/kg at 120 K, NIST 170).
  const hfgAt = (F, T) => F.hfg * Math.pow(Math.max(0.02, F.Tc - T) / (F.Tc - F.Tb), 0.38);
  // Note: a liquid-full vessel (no ullage left) rises by the effective bulk modulus of liquid plus shell compliance, ~0.15 GPa, i.e. ~2 MPa per kelvin for LOX (trapped-liquid rupture, CGA P-12).
  const KH_KPA = 1.5e5;
  const liqFrac = (v, r) => (r.fill * FLUID[v.fluid].rhoL) / rhoLiq(FLUID[v.fluid], r.T);
  const vesPress = (v, r) => psat(FLUID[v.fluid], r.T) + KH_KPA * Math.max(0, liqFrac(v, r) - 1);
  // Note: vessels: volume m³, fill, hold temperature T0 (cryocooler/refrigeration), MAWP and relief set (kPa), burst = MAWP × safety factor, shell mass, heat leak and cooler capacity (W).
  const VESSELS = {
    'vessel.lss.lox_day': { label: 'LOX day tank (O2 makeup vaporiser feed)', fluid: 'o2', V: 2, fill: 0.8, T0: 93, mawp: 1000, relief: [1000], burst: 4000, shellKg: 600, leakW: 40, coolW: 150, coolKW: 1.5, bus: 's5', circuit: 'eclss', vent: 'room', sector: 4, room: 'ECLSS-A · Air Revitalization', host: 'ctl.lifesupport', pos: roomPt('eclss', 0.35, 0.6, 1.6), area: 9 },
    'vessel.lss.ln2_day': { label: 'LN2 day tank (N2 makeup vaporiser feed)', fluid: 'n2', V: 2, fill: 0.8, T0: 80, mawp: 1000, relief: [1000], burst: 4000, shellKg: 600, leakW: 40, coolW: 150, coolKW: 1.5, bus: 's5', circuit: 'eclss', vent: 'room', sector: 4, room: 'ECLSS-A · Air Revitalization', host: 'ctl.lifesupport', pos: roomPt('eclss', 0.42, 0.6, 1.6), area: 9 },
    'vessel.lss.co2_bank': { label: 'Carbon bank liquid CO2 module', fluid: 'co2', V: 4, fill: 0.7, T0: 253, mawp: 2600, relief: [2600], burst: 9100, shellKg: 2200, leakW: 120, coolW: 400, coolKW: 2, bus: 's5', circuit: 'eclss', vent: 'room', sector: 4, room: 'ECLSS-A · Air Revitalization', host: 'ctl.lifesupport', pos: roomPt('eclss', 0.2, 0.7, 1.8), area: 14 },
    'vessel.flight.lox_t1': { label: 'Propulsion LOX tank module 1 (spindle tank farm)', fluid: 'o2', V: 400, fill: 0.8, T0: 92, mawp: 350, relief: [350, 350], burst: 700, shellKg: 18000, leakW: 2000, coolW: 20000, coolKW: 0.1, bus: 's4', circuit: 'propulsion', vent: 'overboard', sector: 'spindle', room: 'Tank farm', host: 'ctl.flight', comp: 'atm.spindle', pos: [0, -420, 0], area: 300 },
    'vessel.flight.lh2_t1': { label: 'Propulsion LH2 tank module 1 (spindle tank farm)', fluid: 'h2', V: 1000, fill: 0.8, T0: 20.5, mawp: 250, relief: [250, 250], burst: 500, shellKg: 25000, leakW: 3000, coolW: 30000, coolKW: 0.1, bus: 's4', circuit: 'propulsion', vent: 'overboard', sector: 'spindle', room: 'Tank farm', host: 'ctl.flight', comp: 'atm.spindle', pos: [0, -460, 0], area: 550 },
  };
  const ICE_S = 4 * 3600; // Note: a lifting cryogenic relief with its vent-stack heater unpowered ices shut after ~4 h (moisture freezing on the seat).

  // ================================================================ state (sparse; persisted)
  const fresh = () => ({ v: 1, t: {}, ves: {}, pipe: {}, pools: [], debris: [], gantry: {}, mon: {}, dry: {}, latch: {}, own: {}, seq: 0, log: [], applied: {}, pdbg: null, heat: {}, ecl: null, pen: [] });
  let S = fresh();
  let ver = 0;
  const touch = () => { ver++; };
  const now = () => O.clock.t;
  function trec(id) { return S.t[id] || (S.t[id] = { cells: {}, marks: [], state: 'intact', t: now() }); }
  function raise(key, code, device, detail) {
    if (S.latch[key]) return null;
    S.latch[key] = now();
    return O.diag.raise({ code, device, detail });
  }
  function logEv(e) { S.log.push(Object.assign({ t: now() }, e)); if (S.log.length > 120) S.log.shift(); }
  // Note: the hit being applied (energy, direction) travels with every event it causes; renderers spray once per event, never on restore.
  let CUR = null;
  function kindOf(id) {
    const base = String(id).split(':')[0], t = TG.get(base);
    if (t) return t.cls === 'vessel' ? 'tank' : t.cls;
    if (/^bnd\./.test(base)) return 'door';
    if (/radiator/.test(base)) return 'radiator';
    if (/^(mod\.|comms\.service_connection)/.test(base)) return 'module';
    if (/cable|conduit/.test(base)) return 'conduit';
    return 'equipment';
  }
  function emit(id, prev, state, mech, pos, extra) {
    if (prev === state) return;
    touch();
    logEv({ id, prev, state, mech });
    const ctx = CUR ? { energyJ: CUR.energyJ, dir: Array.isArray(CUR.dir) ? CUR.dir : null, source: CUR.source || null } : {};
    H.events.emit('ops-damage', Object.assign({ id, prev, state, mechanism: mech, pos: pos ? r3(pos) : null, t: now(), kind: kindOf(id), fragments: 0 }, ctx, extra || {}));
  }
  // Note: cell events only for states a person can see from the deck (cracked and worse, or a repair); chips and bumper pits roll up into the target event.
  const cellEventWorth = (prev, st) => (LEVEL[st] || 0) >= LEVEL.cracked || (LEVEL[prev] || 0) > (LEVEL[st] || 0) || /·/.test(st);

  // ================================================================ plant hooks (HAZ-SIM API when present, logged fallbacks otherwise)
  const PS = () => (O.plant && O.plant.S) || null;
  // Note: breach area (m²) contributed by one source on a compartment; `set` semantics so repairs remove exactly their share.
  function breachSet(cid, src, area) {
    if (!cid) return;
    const prev = S.applied[src] || null;
    const a = Math.max(0, area || 0);
    if (prev && prev.cid === cid && Math.abs(prev.a - a) < 1e-12) return;
    if (O.atmo && typeof O.atmo.breach === 'function') { try { O.atmo.breach(cid, a, src); } catch (e) { H.error('damage: atmo.breach', e); } }
    else {
      // HACK: until PLANT offers atmo.breach, adjust the compartment's breach area directly by the delta of this source.
      const P = PS();
      if (P && prev && P.comp[prev.cid]) P.comp[prev.cid].breach = Math.max(0, P.comp[prev.cid].breach - prev.a);
      if (P && P.comp[cid]) P.comp[cid].breach += a;
    }
    if (a > 0) S.applied[src] = { cid, a }; else delete S.applied[src];
  }
  const MOL = { o2: 0.032, n2: 0.028, co2: 0.044, h2o: 0.018, nh3: 0.017, h2: 0.002 };
  function inject(cid, gas, kg) {
    if (!cid || !(kg > 0)) return;
    const mol = kg / (MOL[gas] || 0.029);
    if (O.atmo && typeof O.atmo.inject === 'function') { try { O.atmo.inject(cid, { [gas + 'Mol']: mol }); } catch (e) { H.error('damage: atmo.inject', e); } return; }
    // HACK: until PLANT offers atmo.inject, add O2/N2/CO2/H2O moles to the compartment inventory directly (index order N2, O2, CO2, H2O).
    const P = PS(), s = P && P.comp[cid];
    const idx = { n2: 0, o2: 1, co2: 2, h2o: 3 }[gas];
    if (s && idx !== undefined) s.n[idx] += mol;
  }
  function drainInv(inv, kg) {
    if (!(kg > 0)) return 0;
    const P = PS();
    if (inv.kind === 'tank') {
      if (O.water && typeof O.water.drain === 'function') { try { return fin(O.water.drain(inv.id, kg, 'damage'), 0); } catch (e) { return 0; } }
      // HACK: until PLANT offers water.drain, take the mass from the tank level (1 L ≈ 1 kg).
      const t = P && P.water && P.water.tanks[inv.id];
      if (!t) return 0;
      const m = Math.min(kg, t.L); t.L -= m; return m;
    }
    if (inv.kind === 'loop') {
      if (O.thermal && typeof O.thermal.drain === 'function') { try { return fin(O.thermal.drain(inv.id, kg, 'damage'), 0); } catch (e) { return 0; } }
      // HACK: until PLANT offers thermal.drain, take the coolant from the loop inventory directly.
      const L = P && P.thermal && P.thermal[inv.id];
      if (!L) return 0;
      const m = Math.min(kg, L.coolant); L.coolant -= m; return m;
    }
    if (inv.kind === 'store') {
      const st = P && P.stores2 && P.stores2[inv.id];
      if (!st) return 0;
      // HACK: store inventories have no drain API; the leaked mass leaves the store record directly.
      const m = Math.min(kg, st.kg); st.kg -= m; return m;
    }
    return 0;
  }
  function invLeft(inv) {
    const P = PS();
    if (!P) return 1e9;
    if (inv.kind === 'tank') return P.water && P.water.tanks[inv.id] ? P.water.tanks[inv.id].L : 0;
    if (inv.kind === 'loop') return P.thermal && P.thermal[inv.id] ? P.thermal[inv.id].coolant : 0;
    if (inv.kind === 'store') return P.stores2 && P.stores2[inv.id] ? P.stores2[inv.id].kg : 0;
    return 0;
  }
  function playerPos() { if (S.pdbg) return S.pdbg; const P = H.player; return P && Array.isArray(P.pos) ? P.pos : null; }
  function injure(pts, cause, kind) {
    if (!(pts > 0.05) || O.run.status !== 'active') return 0;
    if (O.player && typeof O.player.injure === 'function') { try { O.player.injure(pts, cause, kind); } catch (e) { H.error('damage: player.injure', e); } return pts; }
    // HACK: until PLANT offers player.injure, reduce health directly and end the run on death with the modelled cause.
    const P = PS();
    if (!P || !P.player || !P.player.alive) return 0;
    const pl = P.player;
    pl.health = Math.max(0, pl.health - pts);
    pl.lastHazard = kind; pl.effects = (pl.effects || []).concat([kind]);
    if (pl.health <= 0) { pl.alive = false; pl.diedAt = now(); pl.cause = cause; O.run.end('death', cause); }
    pl.okHealth = pl.health;
    return pts;
  }
  // Note: other owners' equipment: their own damage endpoint decides (mechanical loads arrive as 'impact' with the cause attached until owners accept the new names).
  const OWNER_MECH = { blunt: 'impact', 'burst-fragment': 'impact', overpressure: 'impact', hypervelocity: 'impact', 'pipe-rupture': 'impact', jam: 'impact', cryo: 'heat', 'thermal-shock': 'heat', fire: 'heat', heat: 'heat', shatter: 'impact', seize: 'seize' };
  function hardOf(id, e) {
    try { const x = O.flight && O.flight.exposure ? O.flight.exposure.get(id) : null; if (x && x.hardJ && x.zones && !/^ext\./.test(String(x.zones[0])) === false) return Math.min(x.hardJ, INTERIOR_HARD_J * 4); } catch (err) { /* Note: no FLIGHT exposure record. */ }
    return (e && e.exposure && e.exposure.hardJ) || INTERIOR_HARD_J;
  }
  // Note: rigid-plastic plate dent (Jones, Structural Impact §4.4, clamped plate, central load): E = Pc·(W + W³/(3H²)), Pc = π·σ0·H²/2; skins 4 mm steel, σ0 275 MPa.
  const SKIN = { H: 0.004, sy: 275e6 }, DENT_VIS = 0.001;
  // Note: machinery with a crushable bumper (robots) puts half its energy into the struck panel over a 0.45 m contact; rigid fragments all of it over 0.1 m.
  function dentOf(E, info) {
    const mach = !!(info && info.machinery), share = mach ? 0.5 : 1, contact = fin(info && info.contactM, mach ? 0.45 : 0.1);
    const H2 = SKIN.H * SKIN.H, x = (E * share) / ((Math.PI * SKIN.sy * H2) / 2);
    let W = Math.min(x, Math.cbrt(3 * H2 * x));
    for (let i = 0; i < 30; i++) W -= (W + (W * W * W) / (3 * H2) - x) / (1 + (W * W) / H2);
    W = Math.max(0, W);
    // Note: the dent slope beyond the contact is about 15°, so the rim lies 3.7·W outside it; a leaf panel between frame members limits it to 1.2 m.
    return { depth: W, dia: Math.min(1.2, contact + 7.5 * W) };
  }
  // Note: gate door spans as 20-structure DOOR_SPANS (centre y, half width, height); a contact point is kept on the leaf face.
  const LEAF_SPAN = [[-45, 2.7, 3.2], [0, 3.9, 3.8], [45, 2.7, 3.2]];
  // Note: leaf mark normal faces the struck side (from the contact point or against the travel direction); the far face shows the bulge.
  function leafN(gth, info) {
    const tn = [-Math.sin(gth), 0, Math.cos(gth)];
    let sg = 1;
    if (info && Array.isArray(info.pos)) sg = info.pos[0] * tn[0] + info.pos[2] * tn[2] >= 0 ? 1 : -1;
    else if (info && Array.isArray(info.dir)) sg = info.dir[0] * tn[0] + info.dir[2] * tn[2] > 0 ? -1 : 1;
    return [tn[0] * sg, 0, tn[2] * sg];
  }
  function leafPt(gm, p) {
    const sp = LEAF_SPAN[+gm[2]] || LEAF_SPAN[1], gth = C.GATE_THETA[C.GATE_TAGS.indexOf(gm[1])];
    const h = clamp(C.R_FLOOR - Math.hypot(p[0], p[2]), 0.05, sp[2] - 0.05), y = clamp(p[1], sp[0] - sp[1] + 0.05, sp[0] + sp[1] - 0.05);
    return deckPt(gth * C.R_FLOOR, y, h);
  }
  function ownerDamage(id, energyJ, mech, info) {
    const ent = O.entity.get(id);
    const obj = ent && ent.obj;
    const fn = obj && obj.impl && typeof obj.impl.damage === 'function' ? obj.impl.damage.bind(obj.impl) : obj && typeof obj.damage === 'function' ? obj.damage.bind(obj) : null;
    if (!fn) return null;
    // Note: a jam (debris in a track, bent frame) without an energy figure is a moderate mechanical fault (0.6).
    const sev = info && Number.isFinite(info.severity) ? info.severity : mech === 'jam' && !(energyJ > 0) ? 0.6 : fin(energyJ, 0) / hardOf(id, obj);
    if (sev < 0.01) return null;
    const call = (m) => { const hit = Object.assign({}, info || {}, { mechanism: m, cause: mech, kind: mech, severity: sev, energyJ, hits: 1, t: now() }); try { return fn(Object.assign(new Number(sev), hit), hit); } catch (e) { H.error('damage: owner endpoint ' + id, e); return null; } };
    let r = call(OWNER_MECH[mech] || mech);
    if ((r === null || r === undefined) && mech === 'seize') r = call('impact');
    let eff = typeof r === 'string' ? r : r && r.effect ? r.effect : null;
    // Note: a shadow record keeps what the renderer and stateOf can show for owner equipment; a mechanical strike without functional effect still leaves a surface dent.
    if (eff === 'no effect') eff = null;
    const gm = /^bnd\.gate_([a-f][12])_door_(\d)$/.exec(id), gth = gm ? C.GATE_THETA[C.GATE_TAGS.indexOf(gm[1])] : 0;
    const pos = gm && info && Array.isArray(info.pos) ? leafPt(gm, info.pos) : equipPos(id);
    const mechHit = /blunt|fragment|overpressure|hypervelocity|shatter/.test(mech);
    const dent = energyJ > 0 && (mechHit || mech === 'jam') ? dentOf(energyJ, info) : null;
    const cosmetic = !eff && pos && mechHit && (dent ? dent.depth >= DENT_VIS : sev >= 0.1);
    if (cosmetic) eff = 'surface dent ' + Math.round(dent ? dent.depth * 1000 : 0) + ' mm, no functional effect';
    if (eff) {
      const o = S.own[id] || (S.own[id] = { state: 'intact', marks: [] });
      const prev = o.state;
      const jam = mech === 'jam' || /jammed/.test(eff);
      o.state = WORSE(o.state, jam ? 'jammed' : mech === 'seize' || /seized/.test(eff) ? 'seized' : (!cosmetic && ((r && r.destroyed) || /destroyed/.test(eff) || sev >= 1)) ? 'destroyed' : dent ? (dent.depth >= DENT_VIS * 5 ? 'dented' : 'scratched') : sev > 0.3 ? 'dented' : 'scratched');
      // Note: jam cause and leaf bow for the renderer: debris in the track leaves the leaf straight, an impact bows it by the plastic deflection.
      if (jam) o.jam = { cause: mechHit ? 'impact' : 'debris', bowM: +Math.max(fin(o.jam && o.jam.bowM, 0), mechHit && dent ? dent.depth : 0).toFixed(3), t: now() };
      const heat = /heat|cryo|fire|thermal/.test(mech);
      if (pos && o.marks.length < 12 && (heat || mechHit)) o.marks.push(Object.assign({ pos: r3(pos), normal: gm ? r3(leafN(gth, info)) : [0, 0, 0], kind: heat ? 'scorch' : 'dent', size: dent && !heat ? +dent.dia.toFixed(3) : clamp(0.1 + 0.3 * Math.min(1, sev), 0.1, 1), t: now() }, dent && !heat ? { depth: +dent.depth.toFixed(4), energyJ: Math.round(energyJ) } : {}));
      emit(id, prev, o.state, mech, pos, { owner: true, effect: eff });
      touch();
    }
    return eff;
  }

  // ================================================================ glass model
  function plyDefs(t) { return t.stack.map((k) => PLY[k]); }
  function newCell(t, k) { return { k, p: t.stack.map(() => 0), a: t.stack.map(() => 0), hole: 0, t: now(), cum: t.stack.map(() => 0) }; }
  function cellState(t, c) {
    if (c.blown) return 'shattered';
    const pl = plyDefs(t);
    const P = t.pressure ? pl.map((d, i) => (d.pressure ? i : -1)).filter((i) => i >= 0) : pl.map((d, i) => i);
    if (P.every((i) => c.p[i] >= 4)) return 'shattered';
    if (P.every((i) => c.p[i] >= 3)) return 'punctured';
    if (c.p.some((x) => x >= 2)) return 'cracked';
    if (c.p.some((x) => x >= 1)) return 'scratched';
    return 'intact';
  }
  function cellBreach(t, c) {
    if (!t.pressure) return 0;
    if (c.blown) return c.cap ? GL.capLeak : t.geo.cellArea;
    if (c.cap) return 0;
    const st = cellState(t, c);
    if (st === 'shattered') return c.patch ? GL.patchLeak : Math.max(GL.crackNet, Math.PI * (c.hole / 2) ** 2);
    if (st === 'punctured') return c.patch ? GL.patchLeak : Math.PI * (c.hole / 2) ** 2;
    return 0;
  }
  const projDia = (e, v) => { const m = (2 * e) / (v * v); return Math.cbrt((6 * m) / (Math.PI * RHO_AL)); };
  // Note: VAL-GLASS: glass plies by the Cour-Palais window pit depth P = 0.53·ρp^0.5·d^1.06·(V cosθ)^(2/3) (cm, g/cm³, km/s; NASA TP-2003-210788), front spall crater ≈ 10·P, failure by t/P (Christiansen: 3.0 rear spall onset, 2.2 detached spall, 1.8 perforation).
  // Note: VAL-GLASS: pressure plies behind the vented gap by the Christiansen Whipple BLE (debris ply = bumper 1.63 cm Al-eq., 13 cm acrylic core = 5.73 cm Al-eq. at 10 ksi, standoff 20 cm); the second pressure ply sees (R − 1)/0.6.
  const HVG = { crK: 10, kInc: 3.0, kDet: 2.2, kPerf: 1.8, S: 20, tW: 5.73, rhoB: 2.2, sigKsi: 10, tB: 1.63, blastF: 0.05, imps: 8 };
  const HV_TCM = { debris: 2.0, scratch: 1.0, window: 0.6, tempered: 1.0, floor: 1.2, pressure: 13 };
  // Note: VAL-GLASS: interlayer membrane of a fully fractured laminate: σ = ΔP·(b/8s)/t_i (sag s = 0.1 b, four 1.52 mm PVB layers), creep rupture after τ·(σu/σ)^n (τ 60 s, σu 25 MPa, n 8), hole edges ×(1 + 2·hole/b).
  const TEAR = { tInt: 6.1e-3, sigU: 25e6, tau: 60, n: 8, sag: 0.1 };
  function hvDcrit(rho, vn, cosT) {
    // Note: Christiansen regimes in V: shatter above 7/cos^(1/3)θ, ballistic below 3/cos^(1/2)θ, linear in between.
    const c = Math.max(0.05, cosT), V = vn / c;
    const hi = (v) => 3.918 * Math.pow(HVG.tW, 2 / 3) * Math.pow(rho, -1 / 3) * Math.pow(HVG.rhoB, -1 / 9) * Math.pow(v * c, -2 / 3) * Math.pow(HVG.S, 1 / 3) * Math.pow(HVG.sigKsi / 70, 1 / 3);
    const lo = (v) => Math.pow((HVG.tW * Math.sqrt(HVG.sigKsi / 40) + HVG.tB) / (0.6 * Math.pow(c, 5 / 3) * Math.sqrt(rho) * Math.pow(v, 2 / 3)), 18 / 19);
    const vH = 7 / Math.cbrt(c), vL = 3 / Math.sqrt(c);
    if (V >= vH) return hi(V);
    if (V <= vL) return lo(V);
    return lo(vL) + ((hi(vH) - lo(vL)) * (V - vL)) / (vH - vL);
  }
  // Note: VAL-GLASS: one hypervelocity fragment (energy E J, speed v m/s, density rho g/cm³, obliquity cosT) at world point p of cell c; plies outside → in; records crater, per-ply crack radius and hole area, and the impact for renderers.
  function hvFrag(t, c, E, v, rho, cosT, p) {
    const pl = plyDefs(t), side = Math.sqrt(t.geo.cellArea);
    if (!c.ha) c.ha = t.stack.map(() => 0);
    if (!c.imp) c.imp = [];
    const m = (2 * E) / (v * v), dM = Math.cbrt((6 * m) / (Math.PI * rho * 1000)), dCm = dM * 100;
    const vn = Math.max(0.5, (v / 1000) * cosT);
    let P = 0.53 * Math.sqrt(rho) * Math.pow(dCm, 1.06) * Math.pow(vn, 2 / 3);
    const imp = { p: r3(p), cr: 0, h: 0, k: 0, E: Math.round(E), d: +dM.toFixed(4) };
    // Note: PENETRATE: plug mass punched out of the plies and the first-ply ratios (P0, R0) give the residual behind the stack; nothing below depends on them.
    const P0 = P;
    let plug = 0, R0 = 0;
    const crack = (i, a) => { if (pl[i].tempered) { c.p[i] = 4; return; } c.p[i] = Math.max(c.p[i], 2); c.a[i] = Math.min(GL.aFail, Math.max(c.a[i], a)); if (c.a[i] >= GL.aFail) c.p[i] = 4; };
    const perf = (i, hole, a) => { if (pl[i].tempered) c.p[i] = 4; else { c.p[i] = Math.max(c.p[i], 3); c.a[i] = Math.min(GL.aFail, Math.max(c.a[i], a)); if (c.a[i] >= GL.aFail) c.p[i] = 4; } c.ha[i] += (Math.PI / 4) * hole * hole; plug += (Math.PI / 4) * hole * hole * ((HV_TCM[t.stack[i]] || 1) / 100) * PLY[t.stack[i]].th.rho; };
    let R = -1, hole = 0, through = false, spallIn = false, lastPerf = false, spallNext = false;
    for (let i = 0; i < pl.length; i++) {
      const d = pl[i], kind = t.stack[i];
      imp.k = i;
      if (R >= 0 && d.pressure) {
        // Note: debris cloud on a pressure ply: R < 0.15 dust, < 0.35 pitted skin, < 1 cracked within the ~0.28 m cloud spot (rear spall ≥ 0.7 chips the next ply), ≥ 1 perforated with radial cracks ~1.5–5 hole diameters.
        if (R < 0.15) break;
        if (R < 0.35) { if (c.p[i] < 1) c.p[i] = 1; break; }
        lastPerf = false; spallNext = false;
        if (R < 1) { crack(i, clamp(0.05 + 0.1 * R, 0.05, 0.15)); if (R < 0.7) break; R = 0.25; spallNext = true; continue; }
        hole = clamp(dM * clamp(0.8 + 0.4 * R, 1.2, 2.5), 0.005, side);
        perf(i, hole, hole * (1.5 + 0.5 * (R - 1)) + 0.05);
        R = (R - 1) / 0.6;
        lastPerf = true;
        continue;
      }
      if (R >= 0) {
        // Note: the scratch ply behind a loaded pressure ply catches its rear spall; it is holed only when the pressure ply behind it was perforated.
        if (lastPerf) { perf(i, hole, hole / 2 + 0.2); through = true; spallIn = true; }
        else if (spallNext) crack(i, 0.1);
        break;
      }
      const tc = HV_TCM[kind] || 1, q = tc / Math.max(1e-6, P), cr = Math.min(side, (HVG.crK * P) / 100);
      if (i === 0) imp.cr = +cr.toFixed(4);
      if (q >= HVG.kInc) { if (c.p[i] < 1) c.p[i] = 1; c.cum[i] += (Math.PI / 4) * cr * cr; break; }
      if (q >= HVG.kDet) { crack(i, 1.5 * cr); break; }
      if (q >= HVG.kPerf) { crack(i, 2.5 * cr); break; }
      hole = clamp(dM * (0.45 * vn * Math.pow(Math.min(1, tc / dCm), 2 / 3) + 0.9), 0.003, side);
      // Note: a punched ply's front spall is bounded by its thickness (≤ 10 t) or twice the hole (Maiden hole D/d = 0.45·V·(t/d)^(2/3) + 0.9).
      const crP = Math.min(cr, Math.max(0.1 * tc, 2 * hole));
      if (i === 0) imp.cr = +crP.toFixed(4);
      perf(i, hole, Math.max(3 * crP, hole));
      P = Math.max(0, P - tc / HVG.kPerf);
      if (kind === 'debris' && i < pl.length - 1) { R = dCm / hvDcrit(rho, vn, cosT); R0 = R; }
      else if (i === pl.length - 1) { through = true; spallIn = true; }
      else if (P <= 0) break;
    }
    if (through) imp.h = +hole.toFixed(4);
    c.imp.push(imp);
    c.imp.sort((x, y) => y.E - x.E);
    if (c.imp.length > HVG.imps) c.imp.length = HVG.imps;
    // Note: the leak path is the smallest total hole area over the pressure plies (offset holes vent through the inter-ply gap).
    const Pi = pl.map((x, i) => (x.pressure || !t.pressure ? i : -1)).filter((i) => i >= 0);
    const aMin = Math.min(...Pi.map((i) => (c.p[i] >= 3 ? c.ha[i] : 0)));
    if (aMin > 0) c.hole = 2 * Math.sqrt(aMin / Math.PI);
    return { through, spallIn, hole, dM, E, plugKg: plug, R0, P0 };
  }
  // Note: VAL-GLASS: a point inside vault cell k (stable per event and fragment, no RNG draw); other geometries use the cell centre.
  function pointInCell(t, k, key) {
    const g = t.geo;
    if (g.kind !== 'vault') return g.center(k).pos;
    const [u, w] = hash01(key), ctr = g.center(k);
    return tubePt(ctr.th + (u - 0.5) * 0.8 * g.dth, ctr.a + (w - 0.5) * 0.8 * g.da);
  }
  // Note: VAL-GLASS: rear spall and scratch-ply fragments fall to the deck under the cell; a body released at rest in the spin frame lands anti-spinward by R·(L/r0 − atan(L/r0)), L = √(R² − r0²).
  function spallToDeck(t, k, p, size) {
    const r0 = Math.hypot(p[0], p[2]), R = C.R_FLOOR;
    if (!(r0 < R) || t.anchor) return;
    const L = Math.sqrt(R * R - r0 * r0), dth = L / r0 - Math.atan(L / r0), th = Math.atan2(p[2], p[0]) + dth;
    addDebris([R * Math.cos(th), clamp(p[1], -48, 48), R * Math.sin(th)], clamp(size, 0.08, 0.6), 'glass-shard', t.id + ':' + k, null);
  }
  // Note: one load on one cell: hypervelocity from outside (ply 0 first), blunt/fragment/blast from inside (last ply first); returns the energy that passed through every ply.
  function loadCell(t, c, e, mode, v) {
    const pl = plyDefs(t);
    const order = mode === 'hv' ? pl.map((d, i) => i) : pl.map((d, i) => pl.length - 1 - i);
    let r = e;
    for (const i of order) {
      if (r <= 0) break;
      const d = pl[i];
      const cJ = mode === 'hv' ? d.crackJ : d.bluntCrackJ, pJ = mode === 'hv' ? d.perfJ : d.bluntPerfJ;
      if (c.p[i] >= 4) continue;
      if (r >= pJ) {
        const hole = mode === 'hv' ? Math.max(0.01, 3 * projDia(r, v || 1e4)) : Math.min(0.6, 0.05 + 0.15 * Math.cbrt(r / pJ));
        if (d.tempered) c.p[i] = 4;
        else { c.p[i] = Math.max(c.p[i], 3); c.a[i] = Math.max(c.a[i], 1.5 * hole); }
        if (d.pressure || !t.pressure) c.hole = c.hole ? Math.min(c.hole, hole) : hole;
        r -= pJ;
        continue;
      }
      if (r >= cJ) {
        if (d.tempered) c.p[i] = 4;
        else { c.p[i] = Math.max(c.p[i], 2); c.a[i] = Math.max(c.a[i], clamp(0.025 * Math.cbrt(r / cJ), 0.02, 0.15)); }
        r = 0; break;
      }
      if (r >= 0.02 * cJ) {
        c.cum[i] += r;
        if (c.p[i] < 1) c.p[i] = 1;
        if (c.cum[i] >= cJ && c.p[i] < 2) { if (d.tempered) c.p[i] = 4; else { c.p[i] = 2; c.a[i] = Math.max(c.a[i], 0.02); } }
      }
      r = 0;
    }
    return Math.max(0, r);
  }
  // Note: applies a list of loads to cells and reports state changes, breaches, detections and shattering consequences.
  function commitCells(t, changed, mech) {
    const rec = trec(t.id);
    const prevT = rec.state;
    let breach = 0;
    for (const [k, prev] of changed) {
      const c = rec.cells[k];
      const st = cellState(t, c);
      c.tl = now();
      const ctr = t.geo.center(k);
      if (st !== prev) {
        if (cellEventWorth(prev, st)) emit(t.id + ':' + k, prev, st, mech, ctr.pos, { target: t.id });
        if (st === 'shattered' && !t.pressure) shatterConsequences(t, k, ctr);
      }
    }
    for (const [k, c] of Object.entries(rec.cells)) breach += cellBreach(t, c);
    updateTarget(t, rec, breach, mech, changed.length);
    return prevT !== rec.state;
  }
  function updateTarget(t, rec, breach, mech, nCells) {
    let worst = 'intact';
    for (const c of Object.values(rec.cells)) worst = WORSE(worst, cellState(t, c));
    for (const c of Object.values(rec.hcells || {})) worst = WORSE(worst, hullCellState(c));
    const prev = rec.state;
    rec.state = worst;
    rec.breach = breach;
    if (t.pressure) syncBreaches(t, rec);
    if (prev !== worst) emit(t.id, prev, worst, mech, t.pos, { cells: nCells || 0 });
    touch();
  }
  // Note: breaches are attached per cell to the compartment behind that cell.
  function syncBreaches(t, rec) {
    const cellsObj = t.cls === 'hull' ? rec.hcells || {} : rec.cells;
    for (const [k, c] of Object.entries(cellsObj)) {
      const a = t.cls === 'hull' ? hullBreach(c) : cellBreach(t, c);
      const src = t.id + ':' + k;
      if (a <= 0 && !S.applied[src]) continue;
      const cid = c.cid || (c.cid = t.compFn(t.geo.center(+k).pos));
      breachSet(cid, src, a);
    }
  }
  function hitGlassHV(t, hit) {
    const fp = hit.footprint;
    const rec = trec(t.id);
    const v = fin(hit.velocityKms, 10) * 1000;
    const N = fin(hit.fragments, 1), perJ = fin(hit.perJ, fin(hit.energyJ, 0) / Math.max(1, fin(hit.hits, 1)));
    const total = fin(hit.totalJ, perJ * N);
    // Note: clouds (> 50 fragments) carry no intact parent: the largest fragment is capped at 20 × mean and 10 % of the total.
    const mL = hit.largestMm ? (Math.PI / 6) * RHO_AL * Math.pow(hit.largestMm / 1000, 3) : 0;
    const eBig = N > 50 ? Math.min(20 * perJ, 0.1 * total) : Math.min(mL ? 0.5 * mL * v * v : perJ, 0.5 * total);
    // Note: VAL-GLASS: fragment density (FLIGHT's densityKgM3, else Al) and travel direction for the obliquity at each cell.
    const rho = fin(hit.densityKgM3, fin(hit.densityGcc, 2.7) * 1000) / 1000;
    const dir = Array.isArray(hit.dir) ? hit.dir : fp && Array.isArray(fp.dir) ? fp.dir : null;
    const evKey = String(hit.event || hit.t || now());
    const changed = [], outs = [];
    const touchCell = (k) => { if (!rec.cells[k]) rec.cells[k] = newCell(t, k); const c = rec.cells[k]; if (!changed.some((x) => x[0] === k)) changed.push([k, cellState(t, c)]); return c; };
    const shoot = (k, E, p) => {
      if (!(E > 0)) return;
      const n = t.geo.center(k).normal;
      const cs = dir ? -(dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]) / (Math.hypot(dir[0], dir[1], dir[2]) || 1) : 1;
      if (cs < 0.02) return;
      outs.push([k, hvFrag(t, touchCell(k), E, v, rho, Math.min(1, cs), p), p]);
    };
    let centreKey = null, best = 0;
    if (fp && fp.pos) {
      const sig = Math.max(0.5, fp.radiusM || 6);
      // Note: PENETRATE: caps and spoke tubes take FLIGHT's 3-D footprint point (projected onto the glazing), the vault its tube coordinates.
      const fpPt = Array.isArray(fp.p3) ? (t.geo.proj ? t.geo.proj(fp.p3) : fp.p3.slice()) : tubePt(fp.pos[0] * D2R, footAlpha(fp));
      // Note: VAL-DEBRIS: FLIGHT's partition names the largest body (primaryJ, at the footprint centre); the eBig estimate is the fallback for callers without it.
      if (Number.isFinite(hit.primaryJ)) { const k0 = hit.primaryJ > 0 ? centreCellOf(t.geo, fp) : null; if (k0 !== null) { centreKey = k0; best = 1; shoot(k0, hit.primaryJ, fpPt); } }
      const alloc = allocate(t.geo, fp, sig, N);
      for (const [k, n, lam] of alloc) {
        if (lam > best) { best = lam; centreKey = k; }
        for (let q = 0; q < n; q++) shoot(k, perJ, pointInCell(t, k, evKey + ':' + k + ':' + q));
      }
      if (!Number.isFinite(hit.primaryJ) && centreKey !== null && best > 0.05 && eBig > perJ) shoot(centreKey, eBig, fpPt);
    }
    if (!changed.length) return 'no cell received a fragment';
    commitCells(t, changed, 'hypervelocity');
    // Note: VAL-GLASS: a perforating fragment's cloud enters the room: rear spall falls to the deck; about 5 % of its energy drives an air blast on the neighbouring cells (assumption).
    for (const [k, r, p] of outs) {
      if (r.spallIn) spallToDeck(t, k, p, 3 * r.hole);
      const W = (HVG.blastF * r.E) / 4.184e6;
      if (r.through && W > 1e-3) { const n = t.geo.center(k).normal; blastGlass(t, [p[0] - n[0], p[1] - n[1], p[2] - n[2]], W); }
    }
    monitorImpact(t, hit, centreKey !== null ? t.geo.center(centreKey).pos : t.pos, fin(hit.energyJ, 0));
    penFromGlass(t, outs, v, rho, dir, hit.event);
    return summary(t);
  }
  // Note: VAL-GLASS: one hypervelocity fragment at a world point (no footprint: caps, spokes, direct calls) on the nearest cell.
  function hitGlassHVAt(t, hit) {
    let bk = null, bd = 1e9;
    t.geo.near(hit.pos, 3, (k, d) => { if (d < bd) { bd = d; bk = k; } });
    if (bk === null) return 'no glass cell at the impact point';
    const rec = trec(t.id);
    if (!rec.cells[bk]) rec.cells[bk] = newCell(t, bk);
    const c = rec.cells[bk], prev = cellState(t, c), n = t.geo.center(bk).normal, dir = Array.isArray(hit.dir) ? hit.dir : null;
    const cs = dir ? -(dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]) / (Math.hypot(dir[0], dir[1], dir[2]) || 1) : 1;
    if (cs < 0.02) return 'grazing: no impact on the glass face';
    const r = hvFrag(t, c, fin(hit.energyJ, 0), fin(hit.velocityKms, 10) * 1000, fin(hit.densityKgM3, fin(hit.densityGcc, 2.7) * 1000) / 1000, Math.min(1, cs), hit.pos);
    commitCells(t, [[bk, prev]], 'hypervelocity');
    if (r.spallIn) spallToDeck(t, bk, hit.pos, 3 * r.hole);
    const W = (HVG.blastF * r.E) / 4.184e6;
    if (r.through && W > 1e-3) blastGlass(t, [hit.pos[0] - n[0], hit.pos[1] - n[1], hit.pos[2] - n[2]], W);
    monitorImpact(t, hit, hit.pos, fin(hit.energyJ, 0));
    penFromGlass(t, [[bk, r, hit.pos]], fin(hit.velocityKms, 10) * 1000, fin(hit.densityKgM3, fin(hit.densityGcc, 2.7) * 1000) / 1000, dir, hit.event);
    return summary(t);
  }
  // Note: whole fragments to cells: the expected count on the target (rounded) is shared by largest remainder, so a single fragment lands in its most likely cell (deterministic, no RNG).
  function allocate(geo, fp, sig, N) {
    const rows = [];
    let tot = 0;
    geo.cellsIn(fp, sig, (k, m) => { const lam = N * m; if (lam > 1e-4) { rows.push([k, Math.floor(lam), lam]); tot += lam; } });
    let left = Math.round(tot) - rows.reduce((a, r) => a + r[1], 0);
    if (left > 0) {
      const ord = rows.map((r, i) => [r[2] - r[1], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
      for (let q = 0; q < ord.length && left > 0; q++, left--) rows[ord[q][1]][1]++;
    }
    for (const r of rows) r[1] = Math.min(200, r[1]);
    return rows;
  }
  function summary(t) {
    const rec = S.t[t.id];
    if (!rec) return t.id + ' intact';
    const n = { cracked: 0, punctured: 0, shattered: 0, scratched: 0 };
    if (t.cls === 'hull') for (const c of Object.values(rec.hcells || {})) { const s = hullCellState(c); n[s === 'dented' ? 'cracked' : s] = (n[s === 'dented' ? 'cracked' : s] || 0) + 1; }
    else for (const c of Object.values(rec.cells)) { const s = cellState(t, c); if (n[s] !== undefined) n[s]++; }
    const parts = [];
    if (t.cls === 'hull') { if (n.scratched) parts.push(n.scratched + ' bumper perforations'); if (n.cracked) parts.push(n.cracked + ' pressure-wall dents'); if (n.punctured) parts.push(n.punctured + ' pressure-wall holes'); }
    else { if (n.scratched) parts.push(n.scratched + ' chipped cells'); if (n.cracked) parts.push(n.cracked + ' cracked cells'); if (n.punctured) parts.push(n.punctured + ' punctured cells'); if (n.shattered) parts.push(n.shattered + ' shattered cells'); }
    const b = rec.breach || 0;
    return t.label + ': ' + (parts.join(', ') || 'no damage') + (t.pressure ? (b > 0 ? ' · leak area ' + (b * 1e4).toFixed(1) + ' cm²' : ' · no pressure breach') : '');
  }
  // Note: blunt load on a window/floor pane: toughened glass holds without a mark or dices (EN 12150), annealed laminated plies run radial cracks until the plate bending stress drops below strength, reaching 1 − √(Ecrack/E) of the pane half-size (EN 12600 breakage patterns).
  function bluntPane(t, c, e, pos) {
    const half = t.geo.cs ? Math.min(t.geo.cs[0], t.geo.cs[1]) / 2 : 1;
    plyDefs(t).forEach((d, i) => {
      if (d.tempered) { if (c.p[i] === 1) c.p[i] = 0; return; }
      if (c.p[i] >= 2 && c.p[i] <= 3) c.a[i] = Math.max(c.a[i], half * (1 - Math.sqrt(d.bluntCrackJ / Math.max(e, d.bluntCrackJ))));
    });
    if (Array.isArray(pos) && !c.ip) c.ip = r3(pos);
  }
  // Note: low-velocity loads on a glass target: the cell at pos (or nearest) and neighbours within the loaded radius.
  function hitGlassLocal(t, e, pos, mech, radius) {
    const rec = trec(t.id);
    const changed = [];
    const p = pos || t.pos;
    let bestK = null, bestD = 1e9;
    const cand = [];
    if (t.geo.near) t.geo.near(p, Math.max(radius || 0, 3), (k, d) => { cand.push([k, d]); if (d < bestD) { bestD = d; bestK = k; } });
    if (bestK === null) return null;
    const list = radius ? cand.filter((x) => x[1] <= radius) : [[bestK, bestD]];
    for (const [k] of list) {
      if (!rec.cells[k]) rec.cells[k] = newCell(t, k);
      const c = rec.cells[k];
      changed.push([k, cellState(t, c)]);
      loadCell(t, c, e / list.length, 'blunt', 0);
      if (!t.pressure) bluntPane(t, c, e / list.length, list.length === 1 ? pos : null);
    }
    commitCells(t, changed, mech);
    monitorImpact(t, { mechanism: mech }, t.geo.center(bestK).pos, e);
    return summary(t);
  }
  // Note: blast on a glass target: every cell within the radius where the face-on overpressure exceeds a ply's rating cracks that ply (from inside).
  // Note: blastKPa: laminated annealed 6 mm cracks near 5 kPa (Clancey 1972: 4.8 kPa shatters most windows), toughened 10 mm ~4× annealed (ASTM E1300) ≈ 18 kPa.
  function blastGlass(t, origin, W) {
    const rec = trec(t.id);
    const changed = [];
    if (!t.geo.near) return;
    const rMax = blastRange(W, 2);
    t.geo.near(origin, rMax, (k, d) => {
      // Note: face-on reflection doubles a weak shock (Cr → 2 at normal incidence, UFC 3-340-02 Fig. 2-193), grazing incidence stays side-on.
      const g = t.geo.center(k), n = g && g.normal, cz = n && d > 0 ? Math.abs((n[0] * (origin[0] - g.pos[0]) + n[1] * (origin[1] - g.pos[1]) + n[2] * (origin[2] - g.pos[2])) / (Math.hypot(n[0], n[1], n[2]) * Math.max(1e-6, dist(origin, g.pos)))) : 0;
      const p = overpressure(d, W) * (1 + cz);
      const pl = plyDefs(t);
      // Note: VAL-GLASS: in a pressure stack the inner scratch ply lies on the pressure ply behind it, so from inside it fails only with that ply.
      const kOf = (q) => (t.pressure && !pl[q].pressure && q === pl.length - 1 && q > 0 && pl[q - 1].pressure ? pl[q - 1].blastKPa : pl[q].blastKPa);
      if (p < kOf(pl.length - 1)) return;
      if (!rec.cells[k]) rec.cells[k] = newCell(t, k);
      const c = rec.cells[k];
      changed.push([k, cellState(t, c)]);
      for (let q = pl.length - 1; q >= 0; q--) {
        const x = pl[q], kq = kOf(q);
        if (p >= kq * 2.5) { if (x.tempered) c.p[q] = 4; else { c.p[q] = Math.max(c.p[q], 4); } }
        else if (p >= kq) { if (x.tempered) c.p[q] = 4; else { c.p[q] = Math.max(c.p[q], 2); c.a[q] = Math.max(c.a[q], 0.1); } }
        else break;
      }
    });
    if (changed.length) commitCells(t, changed, 'overpressure');
  }
  // Note: VAL-THERMAL: ply thermal data beyond PLY.th: thickness t (m), conductivity k, solar / fire-IR absorptance, surface loss h (W/m²K; vacuum faces radiate only, 4εσT³), polymer crazing limit (degC).
  // Note: debris pane (aluminosilicate) sees space and the vented gap: 5.0 + 4.5 W/m²K; acrylic pressure plies absorb the NIR bands (the second ply sees them depleted); cabin panes 12 W/m²K; glass is opaque to fire IR beyond 2.7 µm.
  const TH = {
    debris: { t: 0.02, k: 1.3, absS: 0.06, absIR: 0.8, h: 9.5 },
    pressure: { t: 0.13, k: 0.19, absS: 0.22, absIR: 0.95, h: 4.5, crazeC: 95 },
    scratch: { t: 0.01, k: 0.19, absS: 0.05, absIR: 0.95, h: 13, crazeC: 95 },
    window: { t: 0.006, k: 1.0, absS: 0.1, absIR: 0.8, h: 12 },
    tempered: { t: 0.01, k: 1.0, absS: 0.1, absIR: 0.8, h: 12 },
    floor: { t: 0.012, k: 1.0, absS: 0.1, absIR: 0.8, h: 12 },
  };
  const TH_T0 = 20; // Note: glazing temperature before the exposure (degC).
  // Note: scaled complementary error function exp(x²)·erfc(x) (Abramowitz–Stegun 7.1.26, stable for large x).
  const erfcx = (x) => { const u = 1 / (1 + 0.3275911 * x); return ((((1.061405429 * u - 1.453152027) * u + 1.421413741) * u - 0.284496736) * u + 0.254829592) * u; };
  // Note: surface temperature rise (K) per absorbed W/m² after e s: thin plies lumped (Bi < 0.2), thick polymer plies as a semi-infinite solid with surface loss h: (1 − e^(β²)·erfc β)/h, β = h·√e/√(kρc).
  function plyRise(kind, e) {
    const d = PLY[kind].th, x = TH[kind] || { t: d.t, k: 1, h: 12 };
    if (!(e > 0)) return 0;
    if (x.crazeC && x.t >= 0.05) return (1 - erfcx((x.h * Math.sqrt(e)) / Math.sqrt(x.k * d.rho * d.c))) / x.h;
    return (1 - Math.exp(-e / ((d.rho * d.c * x.t) / x.h))) / x.h;
  }
  // Note: absorbed fraction of the incident flux per ply, walking in from the exposed face (4 % reflection per ply; NIR bands depleted after the first polymer ply).
  function plyAbsorb(stack, spectrum, fromInside) {
    const out = stack.map(() => 0);
    const order = stack.map((k, i) => i);
    if (fromInside) order.reverse();
    let left = 1, band = 1;
    for (const i of order) {
      const x = TH[stack[i]] || { absS: PLY[stack[i]].th.absorb, absIR: 0.8 };
      const a = spectrum === 'ir' ? x.absIR : x.absS * (x.crazeC ? band : 1);
      out[i] = left * a;
      left *= Math.max(0, 1 - a - 0.04);
      if (x.crazeC) band *= 0.35;
    }
    return out;
  }
  // Note: one ply at temperature rise dT (negative = chilled): polymer plies craze above their service limit (ASME PVHO-1 limits acrylic windows to 66 degC; HDT ≈ 95 degC); glass cracks when E·α·ΔT (hot centre vs frame-shaded edge; quenched surface /(1 − ν)) exceeds its edge strength.
  function plyThermal(t, c, i, dT, mech) {
    const kind = t.stack[i], d = PLY[kind].th, x = TH[kind] || {};
    const side = t.geo && t.geo.cs ? Math.max(t.geo.cs[0], t.geo.cs[1]) : 2;
    if (x.crazeC) {
      const T = TH_T0 + dT;
      const m0 = c.th && c.th[i];
      // Note: a crazed ply keeps its peak temperature (the crazing deepens while it heats).
      if (m0 && m0.m === 'craze' && T > m0.T + 0.5) { m0.T = Math.round(T); m0.s = +clamp((T - x.crazeC) / 50, 0.1, 1).toFixed(2); }
      if (T < x.crazeC || c.p[i] >= 2) return false;
      c.p[i] = 2; c.a[i] = Math.max(c.a[i], 0.004);
      (c.th || (c.th = {}))[i] = { m: 'craze', T: Math.round(T), s: +clamp((T - x.crazeC) / 50, 0.1, 1).toFixed(2) };
      return true;
    }
    const sig = mech === 'cryo' ? (d.E * d.alpha * Math.abs(dT)) / (1 - d.nu) : d.E * d.alpha * Math.abs(dT);
    if (sig < d.strength || c.p[i] >= 2) return false;
    const ratio = sig / d.strength;
    if (PLY[kind].tempered) c.p[i] = 4;
    else { c.p[i] = 2; c.a[i] = Math.max(c.a[i], clamp(0.2 * side * ratio, 0.05, side * 0.7)); }
    (c.th || (c.th = {}))[i] = { m: mech === 'cryo' ? 'cold' : 'hot', T: Math.round(TH_T0 + dT), s: +clamp((ratio - 1) * 2, 0.1, 1).toFixed(2) };
    return true;
  }
  // Note: thermal load at one position (fire radiation, spills, generic heat): flux (W/m²) for dur s, or a chill of `flux` K for cryo; Gaussian falloff over radius.
  function thermalGlass(t, flux, dur, pos, radius, mech, spectrum) {
    const rec = trec(t.id);
    const changed = [];
    const fromInside = !t.pressure || mech === 'cryo' || spectrum === 'ir';
    const ab = plyAbsorb(t.stack, spectrum || 'solar', fromInside);
    const rise = t.stack.map((k) => plyRise(k, dur));
    const apply = (k, share) => {
      const c0 = rec.cells[k] || newCell(t, k);
      const snap = cellState(t, c0);
      let any = false;
      const order = fromInside ? t.stack.map((x, i) => t.stack.length - 1 - i) : t.stack.map((x, i) => i);
      let chill = flux * share;
      for (const i of order) {
        const dT = mech === 'cryo' ? -chill : flux * share * ab[i] * rise[i];
        if (plyThermal(t, c0, i, dT, mech)) any = true;
        chill *= 0.3;
      }
      if (any) { rec.cells[k] = c0; changed.push([k, snap]); }
    };
    if (t.geo.cellsIn && !pos) return null;
    if (t.geo.near) t.geo.near(pos, radius, (k, d) => apply(k, Math.exp(-(d * d) / (2 * Math.max(1, radius / 2) ** 2))));
    if (changed.length) { commitCells(t, changed, mech === 'cryo' ? 'cryo' : 'thermal-shock'); return summary(t); }
    if (!Object.keys(rec.cells).length) delete S.t[t.id];
    return null;
  }
  // Note: fire radiation on a pane, integrated in time per cell (lumped ply temperatures with cooling), q = 0.35·HRR/(4πr²) at each cell centre.
  function thermalGlassFire(t, fpos, hrrKW, dt) {
    if (!t.geo.near) return null;
    const rec = trec(t.id);
    const changed = [];
    const ab = plyAbsorb(t.stack, 'ir', true);
    t.geo.near(fpos, 8, (k, dd) => {
      const q = (0.35 * hrrKW * 1000) / (4 * Math.PI * Math.max(0.5, dd) ** 2);
      const key = t.id + ':' + k;
      const h = S.heat[key] || (S.heat[key] = { T: t.stack.map(() => 0), t: now() });
      const c0 = rec.cells[k] || newCell(t, k);
      const snap = cellState(t, c0);
      let any = false;
      t.stack.forEach((kind, i) => {
        const d = PLY[kind].th, x = TH[kind] || { t: d.t, h: 12 };
        const C = d.rho * d.c * x.t;
        // Note: cooling since the last update, then this step's absorbed flux.
        h.T[i] *= Math.exp(-Math.max(0, now() - h.t - dt) * x.h / C);
        h.T[i] += ((q * ab[i] - x.h * h.T[i]) * dt) / C;
        if (plyThermal(t, c0, i, h.T[i], 'thermal-shock')) any = true;
      });
      h.t = now();
      if (any) { rec.cells[k] = c0; changed.push([k, snap]); }
    });
    if (changed.length) { commitCells(t, changed, 'thermal-shock'); return summary(t); }
    if (!Object.keys(rec.cells).length) delete S.t[t.id];
    return null;
  }
  // Note: FLIGHT thermal exposure (mispointed mirror facet) on vault glass: Gaussian spot, peak flux fluxWm2; FLIGHT calls during the exposure with elapsedS, so plies fail when their temperature gets there (linear response: ΔT = relative flux × peak × rise(elapsed)).
  function thermalGlassSpot(t, hit) {
    const fp = hit.footprint;
    if (!fp || !fp.pos || !t.geo.cellsIn) return null;
    const rec = trec(t.id);
    const changed = [];
    const sig = Math.max(1, fp.radiusM || 20);
    const dur = fin(hit.durationS, 1200), flux = fin(hit.fluxWm2, 4000), e = clamp(fin(hit.elapsedS, dur), 0, dur);
    const ab = plyAbsorb(t.stack, 'solar', false);
    const rise = t.stack.map((k) => plyRise(k, e));
    const peak = ab.map((a, i) => flux * a * rise[i]);
    let hot = 0;
    t.geo.cellsIn(fp, sig, (k, m) => {
      const share = Math.min(1, (m * TAU * sig * sig) / t.geo.cellArea);
      if (share < 0.02) return;
      hot = Math.max(hot, share * Math.max(...peak));
      const c = rec.cells[k] || newCell(t, k);
      const snap = cellState(t, c);
      let any = false;
      t.stack.forEach((kind, i) => { if (plyThermal(t, c, i, share * peak[i], 'heat')) any = true; });
      if (any) { rec.cells[k] = c; changed.push([k, snap]); }
    });
    if (!changed.length) { if (!Object.keys(rec.cells).length) { delete S.t[t.id]; return 'thermal load within ply ratings (peak rise ' + Math.round(hot) + ' K)'; } return summary(t) + ' (peak rise ' + Math.round(hot) + ' K)'; }
    commitCells(t, changed, changed.every(([k]) => Object.values(rec.cells[k].th || {}).every((m) => m.m === 'craze')) ? 'thermal-craze' : 'thermal-shock');
    return summary(t);
  }
  // Note: a non-pressure pane that shatters drops shards (toughened: dice across the floor; laminated: retained, a few pieces) and cuts a person nearby.
  function shatterConsequences(t, k, ctr) {
    const temp = plyDefs(t).some((d) => d.tempered);
    const pos = ctr.pos;
    const up = t.anchor ? null : [-pos[0] / Math.hypot(pos[0], pos[2]), 0, -pos[2] / Math.hypot(pos[0], pos[2])];
    const floorAt = (off) => { const p = [pos[0] + ctr.normal[0] * off, pos[1] + ctr.normal[1] * off, pos[2] + ctr.normal[2] * off]; if (!up) return p; const rho = Math.hypot(p[0], p[2]); const f = C.R_FLOOR / rho; return [p[0] * f, p[1], p[2] * f]; };
    const n = temp ? 3 : 1;
    for (let q = 0; q < n; q++) addDebris(floorAt(0.5 + q * 1.2), temp ? 0.6 : 0.3, temp ? 'glass-dice' : 'glass-shard', t.id + ':' + k, t.anchor);
    const pp = playerPos();
    if (pp) {
      const r = dist(pp, pos), R = temp ? 5 : 2.5;
      if (r < R) injure(14 * (1 - r / R) * (temp ? 1 : 0.5), 'cut by shattering glass · ' + t.label, 'cut');
    }
    raise('shatter:' + t.id + ':' + k, 'E-GLS-1205', t.group || t.id, t.label + ' cell ' + k + ' shattered' + (temp ? ' (toughened pane: fragments on the floor)' : ' (laminated: retained in the interlayer)'));
  }
  function addDebris(pos, size, kind, src, anchor) {
    S.debris.push({ id: 'deb.' + (++S.seq), pos: r3(pos), size, kind, src, anchor: anchor || null, comp: compAt(pos), t: now() });
    if (S.debris.length > 400) S.debris.shift();
    touch();
    jamDoorsNear(pos, size, src);
  }
  // Note: gate pedestrian leaves at chunks 16k+4 / 16k+12, leaves at y −45 / 0 / +45; debris in a leaf track jams the leaf (drive stalls on closing).
  function jamDoorsNear(pos, size, src) {
    const th = Math.atan2(pos[2], pos[0]);
    for (let g = 0; g < C.GATE_THETA.length; g++) {
      const gth = C.GATE_THETA[g];
      const ds = Math.abs(wrapPi(th - gth)) * C.R_FLOOR;
      // Note: only debris lying in the leaf path jams it: within the 0.8 m leaf pocket of the gate plane and inside the door span.
      if (ds > 0.4 + size / 2) continue;
      for (let di = 0; di < 3; di++) {
        const y = LEAF_SPAN[di][0];
        if (Math.abs(pos[1] - y) > LEAF_SPAN[di][1] + size / 2) continue;
        const id = `bnd.gate_${H.C.GATE_TAGS[g]}_door_${di}`;
        if (O.equip.get(id)) ownerDamage(id, 0, 'jam', { severity: 0.6, detail: 'debris in the leaf track (' + src + ')' });
      }
    }
  }

  // ================================================================ hull model
  // Note: VAL-HULL: stuffed Whipple (2 mm Al bumper + Nextel/Kevlar, 26 kg/m² total, research structure F4) at a 30 cm standoff (F2 upper gap) over the 28 mm 2219-T87 pressure shell (research 1.9); units cm, g/cm³, km/s, ksi as in NASA TM-2009-214785.
  const HW = { tb: 0.2, mb: 2.6, S: 30, tw: 2.8, rhoW: 2.84, ksi: 57, bhn: 95, cAl: 5.1, KIC: 36e6, E: 72e9, sigY: 393e6, tM: 0.028, maxImp: 24 };
  // Note: PENETRATE: hub sphere shell = the same stuffed-Whipple cover (assumption) over the 8.9 cm aluminium membrane of research structure F13 (p·r/2t at 200 MPa).
  const HUBW = Object.assign({}, HW, { tw: 8.9, tM: 0.089 });
  // Note: VAL-HULL: critical diameter (cm) for rear-wall detached spall, Christiansen stuffed-Whipple ballistic limit equations (low ≤ 2.6/√cosθ, high ≥ 6.5/cosθ^0.75 km/s, linear between, θ capped at 65°).
  function hullDc(rho, V, cs, W = HW) {
    const c = Math.max(Math.cos(65 * D2R), cs);
    const lo = (u) => 2.2 * Math.pow((W.tw * Math.sqrt(W.ksi / 40) + 0.37 * W.mb) / (Math.pow(c, 4 / 3) * Math.sqrt(rho) * Math.pow(u, 2 / 3)), 18 / 19);
    const hi = (u) => 0.6 * Math.cbrt(W.tw * W.rhoW) * Math.pow(rho, -1 / 3) * Math.pow(u, -1 / 3) * Math.pow(c, -1 / 3) * Math.pow(W.S, 2 / 3) * Math.pow(W.ksi / 40, 1 / 6);
    const vL = 2.6 / Math.sqrt(c), vH = 6.5 / Math.pow(c, 0.75);
    return V <= vL ? lo(V) : V >= vH ? hi(V) : lo(vL) + ((hi(vH) - lo(vL)) * (V - vL)) / (vH - vL);
  }
  // Note: VAL-HULL: bumper crater depth P∞ = 5.24 d^(19/18) BHN^−¼ (ρp/ρt)^½ (Vn/c)^⅔ (Cour-Palais), perforated when t ≤ 1.8 P∞; hole D/d = 3.4 (t/d)^⅓ V^⅓ (1 − 0.0308 ρt/ρp) (Hill), crater diameter ≈ 2 P∞.
  function bumperHole(d, rho, V, c) {
    const P = 5.24 * Math.pow(d, 19 / 18) * Math.pow(HW.bhn, -0.25) * Math.sqrt(rho / 2.7) * Math.pow((V * c) / HW.cAl, 2 / 3);
    if (HW.tb > 1.8 * P) return { perf: false, D: 2 * P };
    return { perf: true, D: d * 3.4 * Math.cbrt(Math.min(1, HW.tb / d)) * Math.cbrt(V) * Math.max(0.5, 1 - (0.0308 * 2.7) / rho) };
  }
  // Note: rear-wall ratio r = d/d_c: pitting ≥ 0.5, bulge (incipient spall) ≥ 0.90, detached spall ≥ 1.0, perforation ≥ 1.07 (monolithic 3 : 2.2 : 1.8 thickness ratios through d ∝ t_w^⅓).
  function hullCellState(c) { return c.w >= 2 ? 'punctured' : c.w >= 1 ? 'dented' : c.b >= 1 ? 'scratched' : 'intact'; }
  function hullHoleArea(c) { if (!(c.w >= 2)) return 0; let a = 0; if (c.imp && c.imp.length) for (const p of c.imp) a += Math.PI * ((p.D || 0) / 2) ** 2; else a = Math.PI * (c.hole / 2) ** 2; return a + (c.slit || 0); }
  const hullBreach = (c) => (c.w >= 2 && !c.patch ? hullHoleArea(c) : 0);
  // Note: VAL-HULL: one fragment (energy e J, speed v m/s, density rho kg/m³, incidence cosine cs) at tube point (th, a): bumper hole, rear-wall damage and perforation hole; returns the impact record.
  function loadHull(c, e, v, rho, cs, th, a, W = HW) {
    if (!(e > 0) || !(v > 0)) return null;
    const V = v / 1000, rg = rho / 1000;
    const d = 100 * Math.cbrt((6 * ((2 * e) / (v * v))) / (Math.PI * rho));
    const bh = bumperHole(d, rg, V, cs);
    // Note: craters under 1 mm leave no visible or structural trace.
    if (bh.D < 0.1) return null;
    const dc = hullDc(rg, V, cs, W), r = d / dc;
    const imp = { th: +th.toFixed(7), a: +a.toFixed(6), db: +(bh.D / 100).toFixed(4), bp: bh.perf ? 1 : 0, dMm: +(d * 10).toFixed(1), r: +r.toFixed(3), D: 0 };
    c.b = Math.max(c.b, bh.perf ? 2 : 1);
    if (r >= 0.5) imp.rw = 1;
    if (r >= 0.9) c.w = Math.max(c.w, 1);
    if (r >= 1) { imp.sp = 1; c.spall = 1; }
    if (r >= 1.07) {
      // Note: perforation hole: grows from 0.25·d_p at the limit toward the debris-cloud footprint (bumper hole + 2·S·tan 14°, cloud spread ≈ 0.25 V); a body the bumper cannot break up (areal density ratio m_b/ρp·d < 0.15, or below the shatter speed) punches its own Hill hole.
      const dp = 1.07 * dc, rp = r / 1.07;
      const Dfrag = Math.min(bh.D + 2 * W.S * 0.25, dp * (0.25 + 2 * (rp - 1)));
      const x = W.mb / (rg * d), fI = V < 2.6 ? 1 : clamp((0.15 - x) / 0.1, 0, 1);
      // Note: an intact body plugs a hole ≈ d at the shatter speed and Hill's thin-plate hole in the hypervelocity regime (linear between 2.6 and 6.5 km/s).
      const Dh = d * 3.4 * Math.cbrt(Math.min(1, W.tw / d)) * Math.cbrt(Math.max(3, V)) * Math.max(0.5, 1 - (0.0308 * W.rhoW) / rg);
      const Dint = d + Math.max(0, Dh - d) * clamp((V - 2.6) / 3.9, 0, 1);
      imp.D = +(Math.max(Dfrag, fI * Dint) / 100).toFixed(4);
      c.w = 2; c.hole = Math.max(c.hole || 0, imp.D);
    }
    const L = c.imp || (c.imp = []);
    L.push(imp);
    if (L.length > HW.maxImp) { L.sort((p, q) => q.D - p.D || q.r - p.r); L.length = HW.maxImp; }
    return imp;
  }
  // Note: VAL-HULL: a perforated shell at hoop stress σ = ΔP·a/t fails unstably when K = σ√(π·c0) ≥ K_IC (2219-T87 36 MPa√m, MMPDS), flaw c0 = hole radius + radial cracks 0.2·D; the crack runs along the ring (normal to the hoop stress) to the panel frames (2 m, assumed crack arrest) and opens by the bulged elastic COD area 2π·M·σ·c²/E (Folias M).
  function hullFracture(t, c) {
    if (!(c.w >= 2) || c.crack || !(c.hole > 0)) return false;
    const cid = c.cid || (c.cid = t.compFn(t.geo.center(c.k).pos));
    // Note: PENETRATE: the hub sphere carries σ = ΔP·R/(2t) with the spherical-shell bulging factor √(1 + 1.61·c²/(R·t)) (Folias 1965).
    const W = t.wall || HW, hub = t.geo.kind === 'hub', Rs = hub ? t.geo.R : RT;
    const sig = (trueKPa(cid) * 1000 * Rs) / (W.tM * (hub ? 2 : 1));
    if (sig * Math.sqrt(Math.PI * 0.7 * c.hole) < W.KIC) return false;
    const cc = t.geo.cs[0] / 2, M = Math.sqrt(1 + ((hub ? 1.61 : 1.255) * cc * cc) / (Rs * W.tM));
    c.crack = +(2 * cc).toFixed(2);
    c.sig = Math.round(sig / 1e6);
    // Note: past net-section yield (M·σ ≥ σy) the flaps fold out; half the panel is then taken as open (assumption).
    c.slit = +((M * sig >= HW.sigY ? 0.5 * t.geo.cellArea : (2 * Math.PI * M * sig * cc * cc) / HW.E)).toFixed(5);
    return true;
  }
  // Note: VAL-HULL: impact scatter uses a stream seeded from the hit (event, target, time), so the global ops RNG sequence is untouched and positions persist in the cell records.
  function spotRng(key) { let a = hash01(String(key))[0] * 4294967296 >>> 0; return { next() { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } }; }
  let SPOT = null;
  // Note: impact-spot seeds use the ship-clock second (world t + RUN_EPOCH_SHIFT_S, E-005) so the shifted epoch draws the same craters.
  const spotT = () => now() + C.RUN_EPOCH_SHIFT_S;
  // Note: VAL-HULL: impact point inside hull cell k from the footprint Gaussian (truncated to the cell), in tube coordinates.
  function hullSpot(geo, k, thf, af, sig) {
    const R = SPOT || (SPOT = spotRng('hull'));
    const i = Math.floor(k / 1000), j = k % 1000;
    const s0 = C.R_OUTER * (geo.th0 + i * geo.dth - thf), s1 = s0 + C.R_OUTER * geo.dth;
    const u0 = RT * wrapPi(A0 + j * geo.da - af), u1 = u0 + RT * geo.da;
    const g = () => { const u = Math.max(1e-9, R.next()), w = R.next(); return sig * Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * w); };
    let s = null, q = null;
    for (let n = 0; n < 12 && s === null; n++) { const x = g(); if (x >= s0 && x <= s1) s = x; }
    for (let n = 0; n < 12 && q === null; n++) { const x = g(); if (x >= u0 && x <= u1) q = x; }
    if (s === null) s = s0 + (s1 - s0) * R.next();
    if (q === null) q = u0 + (u1 - u0) * R.next();
    return [thf + s / C.R_OUTER, af + q / RT];
  }
  function hitHullHV(t, hit) {
    const fp = hit.footprint;
    const rec = trec(t.id);
    rec.hcells = rec.hcells || {};
    const v = fin(hit.velocityKms, 10) * 1000;
    const rho = fin(hit.densityKgM3, fin(hit.densityGcc, 2.8) * 1000);
    const N = fin(hit.fragments, 1), perJ = fin(hit.perJ, fin(hit.energyJ, 0) / Math.max(1, fin(hit.hits, 1)));
    const total = fin(hit.totalJ, perJ * N);
    const mL = hit.largestMm ? (Math.PI / 6) * rho * Math.pow(hit.largestMm / 1000, 3) : 0;
    const eBig = N > 50 ? Math.min(20 * perJ, 0.1 * total) : Math.min(mL ? 0.5 * mL * v * v : perJ, 0.5 * total);
    const changed = [];
    let centre = null, best = 0;
    if (!fp || !fp.pos) return 'no footprint';
    const sig = Math.max(0.5, fp.radiusM || 6);
    const thf = fp.pos[0] * D2R, af = footAlpha(fp);
    // Note: VAL-HULL: incidence from FLIGHT's travel direction against the outward hull normal (normal incidence without a direction).
    const nO = tubeN(thf, af), u = Array.isArray(hit.dir) && hit.dir.length === 3 ? hit.dir : null;
    const cs = u ? clamp(-(u[0] * nO[0] + u[1] * nO[1] + u[2] * nO[2]) / (Math.hypot(u[0], u[1], u[2]) || 1), 0.05, 1) : 1;
    const cell = (k) => { if (!rec.hcells[k]) rec.hcells[k] = { k, b: 0, w: 0, hole: 0, t: now() }; const c = rec.hcells[k]; if (!changed.some((x) => x[0] === k)) changed.push([k, hullCellState(c)]); return c; };
    const imps = [];
    SPOT = spotRng((hit.event || '') + ':' + t.id + ':' + spotT() + ':' + fp.pos.join(','));
    for (const [k, n, lam] of allocate(t.geo, fp, sig, N)) {
      if (lam > best) { best = lam; centre = k; }
      if (n <= 0) continue;
      const c = cell(k);
      for (let q = 0; q < n; q++) { const [th, a] = hullSpot(t.geo, k, thf, af, sig); const im = loadHull(c, perJ, v, rho, cs, th, a); if (im) imps.push(im); }
    }
    // Note: VAL-DEBRIS: largest body from FLIGHT's partition (primaryJ) at the footprint centre; eBig only for callers without it.
    if (Number.isFinite(hit.primaryJ)) { const k0 = hit.primaryJ > 0 ? centreCellOf(t.geo, fp) : null; if (k0 !== null) { centre = k0; const im = loadHull(cell(k0), hit.primaryJ, v, rho, cs, thf, af); if (im) imps.push(im); } }
    else if (centre !== null && best > 0.05 && eBig > perJ) { const k0 = centreCellOf(t.geo, fp); const kk = k0 !== null ? k0 : centre; const [th, a] = k0 !== null ? [thf, af] : hullSpot(t.geo, kk, thf, af, sig); const im = loadHull(cell(kk), eBig, v, rho, cs, th, a); if (im) imps.push(im); }
    for (const [k, prev] of changed) {
      const c = rec.hcells[k]; hullFracture(t, c);
      const st = hullCellState(c); c.tl = now();
      const big = (c.imp || []).reduce((m, p) => (p.D > m.D || (p.D === m.D && p.r > m.r) ? p : m), { D: 0, r: 0, th: t.geo.center(k).th, a: t.geo.center(k).a });
      if (st !== prev && cellEventWorth(prev, st)) emit(t.id + ':' + k, prev, st, 'hypervelocity', tubePt(big.th, big.a), { target: t.id });
      if (st === 'punctured') raise('hullperf:' + t.id + ':' + k, 'E-STR-1102', t.monitor, t.label + ' panel ' + k + ': pressure wall perforated, hole ' + Math.round(c.hole * 1000) + ' mm' + (c.crack ? ', crack ' + c.crack + ' m to the frames (hoop stress ' + c.sig + ' MPa)' : ''));
      else if (c.spall && monPowered(t.monitor)) raise('hullspall:' + t.id + ':' + k, 'E-STR-1101', t.monitor, t.label + ' panel ' + k + ': inner face spalled behind the bumper, no leak');
    }
    // Note: VAL-HULL: detached spall throws inner-face fragments into the space behind the panel (a person within 3 m is cut).
    const pp = playerPos();
    if (pp) for (const im of imps) if (im.sp) { const q = tubePt(im.th, im.a), rr = dist(pp, q); if (rr < 3) injure(20 * (1 - rr / 3), 'spall fragments from the hull wall · ' + t.label, 'cut'); }
    let breach = 0;
    for (const c of Object.values(rec.hcells)) breach += hullBreach(c);
    updateTarget(t, rec, breach, 'hypervelocity', changed.length);
    monitorImpact(t, hit, centre !== null ? t.geo.center(centre).pos : t.pos, fin(hit.energyJ, 0));
    penFromHull(t, imps, v, rho, cs, u, hit.event);
    return summary(t);
  }
  // Note: PENETRATE: hub sphere shell struck by FLIGHT's 3-D footprint (p3, σ): cells by cells3In, each fragment at a seeded point of its cell, the ring-hull BLE with the hub wall (HUBW); perforations vent the garden and fly on through penFromHull.
  function hitHubHV(t, hit) {
    const fp = hit.footprint, g = t.geo, W = t.wall || HW;
    if (!fp || !Array.isArray(fp.p3)) return 'no footprint';
    const rec = trec(t.id);
    rec.hcells = rec.hcells || {};
    const v = fin(hit.velocityKms, 10) * 1000, rho = fin(hit.densityKgM3, fin(hit.densityGcc, 2.8) * 1000);
    const N = fin(hit.fragments, 1), perJ = fin(hit.perJ, fin(hit.energyJ, 0) / Math.max(1, fin(hit.hits, 1))), total = fin(hit.totalJ, perJ * N);
    const mL = hit.largestMm ? (Math.PI / 6) * rho * Math.pow(hit.largestMm / 1000, 3) : 0;
    const eBig = N > 50 ? Math.min(20 * perJ, 0.1 * total) : Math.min(mL ? 0.5 * mL * v * v : perJ, 0.5 * total);
    const sig = Math.max(0.5, fp.radiusM || 6), p0 = g.proj(fp.p3), nOf = (p) => unit([p[0] - g.ctr[0], p[1] - g.ctr[1], p[2] - g.ctr[2]]);
    const u = Array.isArray(hit.dir) && hit.dir.length === 3 ? hit.dir : null, n0 = nOf(p0);
    const cs = u ? clamp(-dot3(u, n0) / (Math.hypot(u[0], u[1], u[2]) || 1), 0.05, 1) : 1;
    const changed = [], imps = [];
    const cell = (k) => { if (!rec.hcells[k]) rec.hcells[k] = { k, b: 0, w: 0, hole: 0, t: now() }; const c = rec.hcells[k]; if (!changed.some((x) => x[0] === k)) changed.push([k, hullCellState(c)]); return c; };
    const R = spotRng((hit.event || '') + ':' + t.id + ':' + spotT() + ':' + r3(p0).join(','));
    const spot = (k) => { const c = g.center(k), a = g.axis(k), n = c.normal, w = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], x = (R.next() - 0.5) * 0.9 * g.cs[0], y = (R.next() - 0.5) * 0.9 * g.cs[1]; return g.proj([c.pos[0] + a[0] * x + w[0] * y, c.pos[1] + a[1] * x + w[1] * y, c.pos[2] + a[2] * x + w[2] * y]); };
    const load = (k, e, p) => { const im = loadHull(cell(k), e, v, rho, cs, 0, 0, W); if (im) { im.p = r3(p); im.n = r3(nOf(p)); imps.push(im); } };
    let centre = null, best = 0;
    for (const [k, n, lam] of allocate(g, fp, sig, N)) {
      if (lam > best) { best = lam; centre = k; }
      for (let q = 0; q < n; q++) load(k, perJ, spot(k));
    }
    if (Number.isFinite(hit.primaryJ)) { const k0 = hit.primaryJ > 0 ? centreCellOf(g, fp) : null; if (k0 !== null) { centre = k0; load(k0, hit.primaryJ, p0); } }
    else if (centre !== null && best > 0.05 && eBig > perJ) load(centre, eBig, p0);
    if (!changed.length) return 'no panel received a fragment';
    for (const [k, prev] of changed) {
      const c = rec.hcells[k]; hullFracture(t, c);
      const st = hullCellState(c); c.tl = now();
      const big = (c.imp || []).reduce((m, x) => (x.D > m.D || (x.D === m.D && x.r > m.r) ? x : m), { D: 0, r: 0, p: g.center(k).pos });
      if (st !== prev && cellEventWorth(prev, st)) emit(t.id + ':' + k, prev, st, 'hypervelocity', big.p, { target: t.id });
      if (st === 'punctured') raise('hullperf:' + t.id + ':' + k, 'E-STR-1102', t.monitor, t.label + ' panel ' + k + ': pressure wall perforated, hole ' + Math.round(c.hole * 1000) + ' mm' + (c.crack ? ', crack ' + c.crack + ' m to the frames (membrane stress ' + c.sig + ' MPa)' : ''));
      else if (c.spall && monPowered(t.monitor)) raise('hullspall:' + t.id + ':' + k, 'E-STR-1101', t.monitor, t.label + ' panel ' + k + ': inner face spalled behind the bumper, no leak');
    }
    let breach = 0;
    for (const c of Object.values(rec.hcells)) breach += hullBreach(c);
    updateTarget(t, rec, breach, 'hypervelocity', changed.length);
    monitorImpact(t, hit, centre !== null ? g.center(centre).pos : p0, fin(hit.energyJ, 0));
    penFromHull(t, imps, v, rho, cs, u, hit.event);
    return summary(t);
  }
  // Note: VAL-HULL: the lower hull borders the sector's below-deck utility space (ring compartment); compartmentAt is by ring angle only and put Home Core / lobbies (deck-level volumes) behind it.
  function hullComp(k) { const id = 'atm.ring.s' + (k + 1); try { if (O.plant && O.plant.S && O.plant.S.comp && O.plant.S.comp[id]) return id; } catch (e) { /* Note: fall back to the angle lookup. */ } return compAt(deckPt((k * 60 + 30) * D2R * C.R_FLOOR, 0, -5)); }
  // Note: VAL-HULL: leak jet origin of a hull cell: its largest perforation.
  function hullLeakPt(t, k) {
    const c = S.t[t.id] && S.t[t.id].hcells && S.t[t.id].hcells[k];
    const p = c && c.imp ? c.imp.reduce((m, x) => (x.D > (m ? m.D : 0) ? x : m), null) : null;
    return p ? { pos: p.p || tubePt(p.th, p.a), normal: p.n || tubeN(p.th, p.a) } : t.geo.center(k);
  }

  // ================================================================ penetration (PENETRATE): what flies on after a perforation
  // Note: PENETRATE: residual by Recht–Ipson (J. Appl. Mech. 30, 1963) v_r = m/(m + m_plug)·√(v² − v_bl²); fragments by the Mott/Grady exponential law; flight in the rotating frame with quadratic air drag; every surface met goes through its own damage model.
  // Note: PENETRATE assumptions: deck = 12 mm structural steel plate over the utility space, building walls/roofs = the 4 mm steel skins of SKIN, props (lamp masts, housings) = 4 mm steel; glass/acrylic plugs break into ~5 mm grains.
  const PEN = {
    tanShat: Math.tan(14 * D2R), tanInt: Math.tan(3 * D2R), phiShat: 0.2, K: 12, grain: 0.005, meltKms: 5.6,
    deck: { t: 0.012, bhn: 150, rho: 7.85, c: 5.9, sy: 275e6, E: 200e9, nu: 0.3, label: 'deck plate' },
    skin: { t: SKIN.H, bhn: 150, rho: 7.85, c: 5.9, sy: SKIN.sy, E: 200e9, nu: 0.3, label: 'steel skin' },
    shell: { t: HW.tM, bhn: HW.bhn, rho: HW.rhoW, c: HW.cAl, sy: HW.sigY, E: HW.E, nu: 0.33, label: 'hull pressure wall' },
    ceil: { t: 0.001, bhn: 60, rho: 2.7, c: 5.1, sy: 100e6, E: 70e9, nu: 0.33, label: 'suspended ceiling panel' },
    step: 0.5, tMax: 20, vRest: 4, packets: 160, keep: 40, pts: 24, hits: 96, seeds: 24, halls: HALLS,
  };
  // Note: ECLSS-A hallway glazing (30-ring deckWing hall [5.5, 10.5] m, back-band room glass 0.12…3.15 m, door at u −40 ± 1.5 m).
  const HALL_GLASS = { eclss: { id: 'glass.window.eclss_hall', d: HALLS[1], h0: 0.12, h1: 3.15 } };
  let PEN_Q = null, PEN_REC = null;
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sphD = (m, rho) => Math.cbrt((6 * m) / (Math.PI * rho));
  // Note: Christiansen velocity regimes on the normal component: intact below 3/√cosθ km/s, fully shattered above 7/∛cosθ, linear between; returns the intact share.
  function penIntact(Vkms, cs) { const c = Math.max(0.05, cs), vL = 3 / Math.sqrt(c), vH = 7 / Math.cbrt(c); return clamp((vH - Vkms) / (vH - vL), 0, 1); }
  // Note: projectile fragments: largest diameter φ·d (φ 1 intact … 0.2 shattered, Piekutowski NASA CR-4707 at 6.7 km/s); Mott/Grady N(>m) = N0·e^(−m/μ), rank i has μ·ln(N0/i), so N0/ln N0 = m/m_L.
  function penSplit(m, phi) {
    if (phi >= 0.999) return { pieces: [m], rest: 0, nRest: 0 };
    const X = 1 / (phi * phi * phi);
    let N = X * Math.log(X);
    for (let i = 0; i < 30; i++) N = X * Math.log(Math.max(3, N));
    const mu = m / N, pieces = [];
    for (let i = 1; i <= Math.min(PEN.K, Math.floor(N)); i++) pieces.push(mu * Math.log(N / i));
    const s = pieces.reduce((a, b) => a + b, 0);
    return { pieces, rest: Math.max(0, m - s), nRest: Math.max(1, Math.round(N - pieces.length)) };
  }
  // Note: monolithic plate (t m, BHN, ρ g/cm³, sound speed c km/s, yield σy): Cour-Palais crater depth P∞ = 5.24·d^(19/18)·BHN^−¼·(ρp/ρt)^½·(Vn/c)^⅔ (cm), crater diameter 2·P∞, perforated for t ≤ 1.8·P∞ (spall 2.2, bulge 3), used from 1 km/s; v_bl follows from P∞ ∝ V^⅔.
  // Note: below 1 km/s on the normal energy: a compact piece opens the hole by ductile expansion, work (π/4)·d²·t·k·(1 + ln(G/k)), k = σy/√3 (Hill 1950 cylindrical cavity; Børvik et al. 2002, 12 mm Weldox 460E, 20 mm hemispherical nose: ≈ 300 m/s measured, 260 m/s by this work); a flat plate piece shears a plug, π/2·d·t²·k (Recht & Ipson 1963); no perforation leaves the Jones rigid-plastic dent (as dentOf).
  function penPlate(M, m, d, rhoP, v, cs, plate) {
    const V = v / 1000, c = Math.max(0.05, cs), dc = d * 100, rg = rhoP / 1000, tc = M.t * 100;
    if (V >= 1) {
      const P = 5.24 * Math.pow(dc, 19 / 18) * Math.pow(M.bhn, -0.25) * Math.sqrt(rg / M.rho) * Math.pow((V * c) / M.c, 2 / 3);
      if (tc <= 1.8 * P) {
        // Note: hole ≈ d when plugging, Hill's thin-plate hole d·3.4·(t/d)^⅓·V^⅓·(1 − 0.0308·ρt/ρp) in the hypervelocity regime (linear 2.6…6.5 km/s, as loadHull).
        const Dh = dc * 3.4 * Math.cbrt(Math.min(1, tc / dc)) * Math.cbrt(V) * Math.max(0.5, 1 - (0.0308 * M.rho) / rg);
        const D = (dc + Math.max(0, Dh - dc) * clamp((V - 2.6) / 3.9, 0, 1)) / 100;
        return { perf: true, D, vbl: v * Math.pow(tc / (1.8 * P), 1.5), plugKg: (Math.PI / 4) * D * D * M.t * M.rho * 1000, crater: (2 * P) / 100, depth: M.t, P: P / 100 };
      }
      return { perf: false, crater: (2 * P) / 100, depth: P / 100, P: P / 100, spall: tc <= 2.2 * P, bulge: tc <= 3 * P };
    }
    const k = M.sy / Math.sqrt(3), Epl = plate ? (Math.PI / 2) * d * M.t * M.t * k : (Math.PI / 4) * d * d * M.t * k * (1 + Math.log(M.E / (2 * (1 + M.nu)) / k)), En = 0.5 * m * (v * c) ** 2;
    if (En > Epl) return { perf: true, D: d, vbl: Math.sqrt((2 * Epl) / m) / c, plugKg: (Math.PI / 4) * d * d * M.t * M.rho * 1000, crater: 0, depth: M.t, plugJ: Epl };
    const H2 = M.t * M.t, x = En / ((Math.PI * M.sy * H2) / 2);
    let W = Math.min(x, Math.cbrt(3 * H2 * x));
    for (let i = 0; i < 30; i++) W -= (W + (W * W * W) / (3 * H2) - x) / (1 + (W * W) / H2);
    W = Math.max(0, W);
    return { perf: false, crater: 0, dent: W, dia: Math.min(1.2, d + 7.5 * W), plugJ: Epl };
  }
  // Note: sphere drag: Cd 0.47 subsonic, 0.92 above Mach 1.2 (Bailey & Hiatt 1972), linear between; a tumbling plate 1.17.
  const penCd = (v, plate) => (plate ? 1.17 : v < 0.8 * 343 ? 0.47 : v > 1.2 * 343 ? 0.92 : 0.47 + (0.45 * (v / 343 - 0.8)) / 0.4);
  // Note: residual packets behind a perforation: momentum shared with the plug (Recht–Ipson), projectile split by regime, glass/acrylic plugs as 5 mm grains, metal plugs as one disc; directions inside the debris-cloud cone (tan 14° shattered, 3° intact; seeded stream per perforation).
  function penResidual(pk, o, pos, dir, v, cs, key) {
    const a = pk.m / (pk.m + o.plugKg), vr = a * Math.sqrt(Math.max(0, v * v - o.vbl * o.vbl));
    if (!(vr > 1) || pk.gen >= 8) return [];
    const fI = penIntact(v / 1000, cs), tanS = PEN.tanInt + (PEN.tanShat - PEN.tanInt) * (1 - fI);
    const R = spotRng(key), out = [];
    const jit = (sg) => {
      const e1 = unit(Math.abs(dir[1]) < 0.9 ? [dir[2], 0, -dir[0]] : [1, 0, 0]), e2 = [dir[1] * e1[2] - dir[2] * e1[1], dir[2] * e1[0] - dir[0] * e1[2], dir[0] * e1[1] - dir[1] * e1[0]];
      const g = Math.sqrt(-2 * Math.log(Math.max(1e-9, R.next()))) * sg, b = TAU * R.next(), tg = Math.tan(Math.min(1.2, g));
      return unit([dir[0] + (e1[0] * Math.cos(b) + e2[0] * Math.sin(b)) * tg, dir[1] + (e1[1] * Math.cos(b) + e2[1] * Math.sin(b)) * tg, dir[2] + (e1[2] * Math.cos(b) + e2[2] * Math.sin(b)) * tg]);
    };
    const base = { pos: pos.slice(), gen: pk.gen + 1, L: 0, skip: false, src: pk.src, root: pk.root, hot: v * cs >= PEN.meltKms * 1000 || !!pk.hot };
    const mk = (n, m, rho, d, u, extra) => out.push(Object.assign({}, base, { n, m, rho, d, vel: u.map((x) => x * vr), tanS: n > 1 ? tanS : 0 }, extra || {}));
    if (pk.n > 1) {
      // Note: a spray keeps its grain count; each grain carries its share of the plug at v_r.
      const m1 = pk.m + o.plugKg, rhoE = m1 / (pk.m / pk.rho + o.plugKg / (o.plugRho * 1000));
      mk(pk.n, m1, rhoE, sphD(m1, rhoE), dir);
      return out;
    }
    const sp = penSplit(pk.m, pk.plate ? 1 : PEN.phiShat + (1 - PEN.phiShat) * fI);
    const sg = Math.atan(tanS) / 2;
    for (const m of sp.pieces) mk(1, m, pk.rho, pk.plate && sp.pieces.length === 1 ? pk.d : sphD(m, pk.rho), sp.pieces.length > 1 ? jit(sg) : dir, pk.plate && sp.pieces.length === 1 ? { plate: true, A: pk.A } : null);
    if (sp.rest > 0) mk(sp.nRest, sp.rest / sp.nRest, pk.rho, sphD(sp.rest / sp.nRest, pk.rho), dir);
    if (o.plugKg > 0) {
      if (o.glass) { const mg = (Math.PI / 6) * o.plugRho * 1000 * PEN.grain ** 3, n = Math.max(1, Math.round(o.plugKg / mg)); mk(n, o.plugKg / n, o.plugRho * 1000, sphD(o.plugKg / n, o.plugRho * 1000), dir, { tanS: Math.max(tanS, PEN.tanShat) }); }
      else mk(1, o.plugKg, o.plugRho * 1000, sphD(o.plugKg, o.plugRho * 1000), sp.pieces.length > 1 ? jit(sg) : dir);
    }
    return out;
  }
  // Note: harm from one fragment strike and from a blast pulse (the burst() person numbers: 79 J hazardous-fragment criterion; Bowen/Baker lethality).
  function fragHarm(e) { return Math.min(100, e >= FRAG_HARM_J ? 30 + 50 * Math.log10(e / FRAG_HARM_J) : 20 * (e / FRAG_HARM_J)); }
  function blastHarm(kpa) { return kpa >= 400 ? 100 : kpa >= 250 ? 60 + ((kpa - 250) / 150) * 40 : kpa >= 100 ? 30 + ((kpa - 100) / 150) * 30 : kpa >= 35 ? 5 + ((kpa - 35) / 65) * 25 : kpa > 15 ? ((kpa - 15) / 20) * 5 : 0; }
  // Note: deck buildings as boxes (DECK table: arc centre, facade |y| 15.5, depth D, height h) with the hallway walls at depth 5.5 and 10.5 m (30-ring deckWing default hall); suspended ceilings (1 mm Al panels, assumed) at 3.3 m over the front rooms and hallway, 0.7 m below the roof over the back halls (30-ring hc and room heights).
  // Note: hall ceiling height as 30-ring wing(): two-storey Operations keeps the 3.3 m slab, the others 4.2 m or 0.65 m under the roof; guided-hall-sync-check compares it with H.ring.wings.
  const hallCeil = (key, b) => (key === 'ops' ? 3.3 : Math.min(4.2, b.h - 0.65));
  let BLD = null;
  function buildings() {
    if (BLD) return BLD;
    BLD = Object.entries(DECK).map(([key, b]) => {
      const yF = b.side * YF, yB = b.side * (YF + b.D);
      const yH = b.side * (YF + PEN.halls[1]);
      const yA = b.side * (YF + PEN.halls[0]);
      return { key, b, th: b.s / C.R_FLOOR, ya: Math.min(yF, yB), yb: Math.max(yF, yB), ceils: [{ h: 3.3, y0: Math.min(yF, yA), y1: Math.max(yF, yA) }, { h: hallCeil(key, b), y0: Math.min(yA, yH), y1: Math.max(yA, yH) }, { h: b.h - 0.7, y0: Math.min(yH, yB), y1: Math.max(yH, yB) }], walls: [0, PEN.halls[0], PEN.halls[1], b.D].map((d) => ({ d, y: b.side * (YF + d) })), win: TG.has('glass.window.' + key) ? 'glass.window.' + key : null };
    });
    return BLD;
  }
  const penLoc = (p) => { const rho = Math.hypot(p[0], p[2]); return { rho, th: Math.atan2(p[2], p[0]), y: p[1], h: C.R_FLOOR - rho }; };
  const tubeSdfP = (p) => Math.hypot(Math.hypot(p[0], p[2]) - C.R_TUBE, p[1]) - RT;
  // Note: glazing cell of a target at p (nearest centre within half a cell diagonal; null where the target has no pane, e.g. the entrance).
  function paneAt(t, p) {
    const g = t.geo, A = g.arc;
    if (A) {
      const q = penLoc(p), u = wrapPi(q.th - A.s0 / C.R_FLOOR) * C.R_FLOOR, du = A.lu / g.nU, i = Math.floor(u / du), j = Math.floor(((q.h - A.h0) / A.lv) * (g.nV || 1));
      if (i < 0 || i >= g.nU || j < 0 || j >= (g.nV || 1) || (A.skip && A.skip.some(([a, b]) => (i + 1) * du > a && i * du < b))) return null;
      return i * 100 + j;
    }
    const r = g.cs ? Math.hypot(g.cs[0], g.cs[1]) / 2 + 0.05 : 1.6;
    let bk = null, bd = r; g.near(p, r, (k, d) => { if (d < bd) { bd = d; bk = k; } }); return bk;
  }
  // Note: first structural surface on the segment p0→p1: deck (top/underside), vault glass or hull from inside, building walls/roofs (windows where a glass target has a pane), props of the rendered world (browser only).
  function penSurface(p0, p1, blds, probe) {
    const q0 = penLoc(p0), q1 = penLoc(p1);
    let best = null;
    const take = (u, o) => { if (u > 1e-7 && u <= 1 && (!best || u < best.u)) best = Object.assign({ u }, o); };
    const at = (u) => [p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u, p0[2] + (p1[2] - p0[2]) * u];
    if ((q0.h > 0) !== (q1.h > 0)) { const u = q0.h / (q0.h - q1.h), y = p0[1] + (p1[1] - p0[1]) * u; if (Math.abs(y) <= C.DECK_HALF_W) take(u, { kind: q0.h > 0 ? 'deck' : 'deckU' }); }
    const s0 = tubeSdfP(p0), s1 = tubeSdfP(p1);
    // Note: PENETRATE: at a spoke mouth (lateral < SPOKE_R from its axis) the vault opens into the spoke tube; the body flies on into it.
    if (s0 < 0 && s1 >= 0) { const u = s0 / (s0 - s1), q = at(u); if (!(spokeOf(q).lat < C.SPOKE_R && Math.hypot(q[0], q[2]) < C.R_TUBE)) take(u, { kind: penLoc(q).h > 0 ? 'vault' : 'hullIn' }); }
    const dth = wrapPi(q1.th - q0.th);
    for (const B of blds) {
      const b = B.b, ds0 = wrapPi(q0.th - B.th) * C.R_FLOOR, ds1 = ds0 + dth * C.R_FLOOR;
      if (Math.min(ds0, ds1) > b.ls + 1 || Math.max(ds0, ds1) < -b.ls - 1) continue;
      const lerp = (u) => ({ s: ds0 + (ds1 - ds0) * u, y: q0.y + (q1.y - q0.y) * u, h: q0.h + (q1.h - q0.h) * u });
      for (const w of B.walls) {
        const f0 = q0.y - w.y, f1 = q1.y - w.y;
        if ((f0 > 0) === (f1 > 0)) continue;
        const u = f0 / (f0 - f1), L = lerp(u);
        if (Math.abs(L.s) > b.ls || L.h < 0 || L.h > (w.d === 0 || w.d === b.D ? b.h : b.h - 0.3)) continue;
        let win = null;
        const hg = HALL_GLASS[B.key];
        if (w.d === 0 && B.win && L.h >= 0.95 && L.h <= 2.3) win = B.win;
        else if (hg && w.d === hg.d && L.h >= hg.h0 && L.h <= hg.h1 && TG.has(hg.id)) win = hg.id;
        take(u, { kind: win ? 'window' : 'wall', id: win, bld: B.key, n: [0, f0 > 0 ? 1 : -1, 0], wd: w.d });
      }
      for (const e of [-b.ls, b.ls]) {
        const f0 = ds0 - e, f1 = ds1 - e;
        if ((f0 > 0) === (f1 > 0)) continue;
        const u = f0 / (f0 - f1), L = lerp(u);
        if (L.y < B.ya || L.y > B.yb || L.h < 0 || L.h > b.h) continue;
        const th = q0.th + dth * u, sg = f0 > 0 ? 1 : -1;
        take(u, { kind: 'wall', bld: B.key, n: [-Math.sin(th) * sg, 0, Math.cos(th) * sg], wd: -1 });
      }
      for (const cl of B.ceils) {
        const f0 = q0.h - cl.h, f1 = q1.h - cl.h;
        if ((f0 > 0) === (f1 > 0)) continue;
        const u = f0 / (f0 - f1), L = lerp(u);
        if (Math.abs(L.s) <= b.ls && L.y >= cl.y0 && L.y <= cl.y1) { const th = q0.th + dth * u, sg = f0 > 0 ? 1 : -1; take(u, { kind: 'ceiling', bld: B.key, n: [-Math.cos(th) * sg, 0, -Math.sin(th) * sg] }); }
      }
      {
        const f0 = q0.h - b.h, f1 = q1.h - b.h;
        if ((f0 > 0) !== (f1 > 0)) {
          const u = f0 / (f0 - f1), L = lerp(u);
          if (Math.abs(L.s) <= b.ls && L.y >= B.ya && L.y <= B.yb) { const th = q0.th + dth * u, sg = f0 > 0 ? 1 : -1; take(u, { kind: 'roof', bld: B.key, n: [-Math.cos(th) * sg, 0, -Math.sin(th) * sg] }); }
        }
      }
    }
    // Note: browser only: props with collision shapes (lamp masts, tanks, equipment housings; thin wall boxes are left to the building model) at the segment end, refined by bisection.
    if (probe && H.phys && typeof H.phys.obstaclesNear === 'function') {
      const inside = (p, it) => { const q = penLoc(p); if (Number.isFinite(it.rho0) || !(q.h >= 0 && q.h <= it.hMax)) return false; const ax = wrapPi(q.th - (it.theta !== undefined ? it.theta : it.s / C.R_FLOOR)) * C.R_FLOOR, ay = q.y - it.y; if (it.type === 'box') { const ca = it.ca !== undefined ? it.ca : Math.cos(it.angle || 0), sa = it.sa !== undefined ? it.sa : Math.sin(it.angle || 0), lx = ax * ca + ay * sa, ly = -ax * sa + ay * ca; return Math.abs(lx) <= it.hw && Math.abs(ly) <= it.hd; } return Math.hypot(ax, ay) <= it.r; };
      let list = [];
      try { list = H.phys.obstaclesNear('ring', q1.th * C.R_FLOOR, q1.y, 1.5).filter((it) => it.tag !== 'ops-dmgfx' && (it.type !== 'box' || Math.min(it.hw, it.hd) > 0.25)); } catch (e) { list = []; }
      for (const it of list) {
        if (!inside(p1, it) || inside(p0, it)) continue;
        let lo = 0, hi = 1;
        for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (inside(at(m), it)) hi = m; else lo = m; }
        const pp = at(hi), q = penLoc(pp), ax = wrapPi(q.th - (it.theta !== undefined ? it.theta : it.s / C.R_FLOOR)) * C.R_FLOOR, ay = q.y - it.y, l = Math.hypot(ax, ay) || 1;
        take(hi, { kind: 'prop', n: it.type === 'box' ? unit([p0[0] - pp[0], p0[1] - pp[1], p0[2] - pp[2]]) : unit([(-Math.sin(q.th) * ax) / l, ay / l, (Math.cos(q.th) * ax) / l]), prop: it.type + ':' + (it.tag || '') });
      }
    }
    if (!best) return null;
    best.pos = at(best.u);
    if (!best.n) {
      const q = penLoc(best.pos);
      if (best.kind === 'deck') best.n = [-Math.cos(q.th), 0, -Math.sin(q.th)];
      else if (best.kind === 'deckU') best.n = [Math.cos(q.th), 0, Math.sin(q.th)];
      else { const d = q.rho - C.R_TUBE, l = Math.hypot(d, q.y) || 1; best.n = [(-Math.cos(q.th) * d) / l, -q.y / l, (-Math.sin(q.th) * d) / l]; }
    }
    return best;
  }
  // ---------------------------------------------------------------- PENETRATE: hub garden, spokes and central lift (existing geometry only)
  // Note: garden loam ρ 1500 kg/m³, Poncelet resistance R = A·(σ0 + ρ·v²) with σ0 1.5 MPa (cavity-expansion form, Forrestal & Luk 1992); trunks as wood ρ 600, σ0 20 MPa; water ρ 1000 with a cavity-running sphere Cd 0.3 (May 1975); all assumptions.
  // Note: craters by Holsapple π-scaling (Annu. Rev. Earth Planet. Sci. 21, 1993): dry soil K1 0.24, μ 0.41, Ȳ 0.18 MPa; water K1 0.98, μ 0.55, Ȳ 0; Kr 1.1; ejecta v(x) = 0.55·√(gR)·(x/R)^(−1/μ) (Housen & Holsapple 2011).
  const HUBP = { rho: 1500, s0: 1.5e6, woodRho: 600, woodS0: 2e7, wRho: 1000, wCd: 0.3, K1: 0.24, mu: 0.41, Y: 0.18e6, Kr: 1.1, wK1: 0.98, wMu: 0.55, well: C.CAB_R + 0.3, capR: 356 };
  const HUBM = { t: HUBW.tM, bhn: HW.bhn, rho: HW.rhoW, c: HW.cAl, sy: HW.sigY, E: HW.E, nu: 0.33, label: 'hub pressure membrane' };
  // Note: headless mirror of 50-garden terrainH (altitude above GARDEN_RHO0): sphere shell and fbmCyl hills in the valley, river bed 0.9 m below the 2 m water line within riverW/2 of riverY, terrace treads TH[i], the 190…202 m tread and the plateau; pads, stairs, streams and the wetland only in the browser (H.garden).
  const GTER = (() => {
    const R0 = C.GARDEN_RHO0, RS = C.SPHERE_INNER, sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, lerp = (a, b, t) => a + (b - a) * t;
    const shell = (y) => Math.sqrt(Math.max(0, RS * RS - y * y)), TB = [120, 130, 140, 150, 160, 170, 180, 190], TH = TB.map((b, i) => R0 - shell(i < 7 ? TB[i + 1] : 205) + 2), PLAT = R0 - shell(250) + 1, HW2 = 2.0;
    const ad = (a, b) => wrapPi(a - b), BENDS = [100 * D2R, 250 * D2R, 330 * D2R];
    const bendK = (th) => { let k = 0; for (const b of BENDS) { const d = ad(th, b) / 0.06; k += Math.exp(-d * d); } return k; };
    const riverY = (th) => 45 * Math.cos(6 * th) + 8 * Math.sin(13 * th + 1.1), riverW = (th) => 13 + 3 * Math.sin(5 * th + 0.7) + 5 * bendK(th);
    function mirror(th, y) {
      const ay = Math.abs(y);
      let h, water = NaN, surf = 'soil';
      if (ay < 120) {
        h = RS - shell(y) + (H.noise ? 1.8 * (H.noise.fbmCyl(th, y, R0, 0.011, 3) + 0.2) * sm(118, 98, ay) : 0);
        const yr = riverY(th), w = riverW(th), dR = Math.abs(y - yr) - w / 2;
        if (dR < 26) h = lerp(h, Math.max(h, HW2 + 0.7), sm(26, 5, dR));
        if (dR < 0) { const q = Math.abs(y - yr) / (w / 2); h = HW2 - 0.1 - 0.8 * (1 - q * q); water = HW2; surf = 'water'; }
        else { const bw = Math.max(3.5, (h - HW2) * 1.3); if (dR < bw) h = lerp(HW2 - 0.1, h, sm(0, bw, dR)); }
      } else if (ay >= 190) { h = ay < 202 ? TH[7] : ay < 203.4 ? lerp(TH[7], PLAT, sm(202, 203.4, ay)) : PLAT; if (ay >= 202) surf = 'stone'; }
      else { const i = Math.floor((ay - 120) / 10), u = ay - TB[i]; h = TH[i]; if (u > 9.2) { h = lerp(TH[i], TH[i + 1], sm(9.2, 10, u)); surf = 'stone'; } }
      return { h, water, surf };
    }
    return { mirror, R0 };
  })();
  const GINFO = { water: NaN, surf: 'grass' };
  // Note: ground under (θ, y): ρ of the ground and of a water surface (NaN where dry), from H.garden.terrainH when the garden is loaded.
  function groundAt(th, y) {
    const G = H.garden;
    if (G && typeof G.terrainH === 'function') { const h = G.terrainH(th, y, GINFO); return { rho: GTER.R0 - h, wRho: Number.isNaN(GINFO.water) ? NaN : GTER.R0 - GINFO.water, surf: GINFO.surf }; }
    const m = GTER.mirror(th, y);
    return { rho: GTER.R0 - m.h, wRho: Number.isNaN(m.water) ? NaN : GTER.R0 - m.water, surf: m.surf };
  }
  const shellRho = (y) => Math.sqrt(Math.max(0, C.SPHERE_INNER * C.SPHERE_INNER - y * y));
  // Note: nearest spoke of p: index, distance along its axis, lateral distance from it.
  function spokeOf(p) { let th = Math.atan2(p[2], p[0]); if (th < 0) th += TAU; const k = Math.round(th / (Math.PI / 3)) % 6, a = [Math.cos(C.SPOKE_THETA[k]), 0, Math.sin(C.SPOKE_THETA[k])], s = p[0] * a[0] + p[2] * a[2]; return { k, s, lat: Math.hypot(p[0] - a[0] * s, p[1], p[2] - a[2] * s), a }; }
  // Note: the kiosk cab wells (r CAB_R + 0.3, 60-elevators KIOSK_R) are open from the kiosk floor down through the hub into each spoke.
  const inWell = (p) => { const q = spokeOf(p); return q.s > 300 && q.lat < HUBP.well; };
  // Note: signed ground function F = ρ − ρ_ground (> 0 in the soil) and the water function (> 0 below the water surface), inside the garden sphere only.
  function gField(p) {
    const rho = Math.hypot(p[0], p[2]), r = Math.hypot(rho, p[1]);
    if (r >= C.SPHERE_INNER || Math.abs(p[1]) >= C.POLAR_CAP_Y || rho < shellRho(p[1]) - 45 || inWell(p)) return null;
    const g = groundAt(Math.atan2(p[2], p[0]), p[1]);
    return { f: rho - g.rho, w: Number.isFinite(g.wRho) ? rho - g.wRho : -1, g };
  }
  // Note: ground normal toward the air from the gradient of F (finite differences over 0.3 m).
  function groundN(p) {
    const e = 0.3, rho = Math.hypot(p[0], p[2]) || 1, th = Math.atan2(p[2], p[0]), er = [p[0] / rho, 0, p[2] / rho], et = [-Math.sin(th), 0, Math.cos(th)];
    const g0 = groundAt(th, p[1]).rho, gT = groundAt(th + e / rho, p[1]).rho, gY = groundAt(th, p[1] + e).rho;
    const dT = (gT - g0) / e, dY = (gY - g0) / e;
    return unit([-(er[0] - et[0] * dT), dY, -(er[2] - et[2] * dT)]);
  }
  // Note: central lift: chord coordinate s and lateral distance of p (60-elevators chord p(s) = CLIFT_MID + s·CLIFT_DIR).
  function cliftOf(p) { const M = C.CLIFT_MID, U = C.CLIFT_DIR, s = (p[0] - M[0]) * U[0] + (p[2] - M[2]) * U[2]; return { s, lat: Math.hypot(p[0] - M[0] - U[0] * s, p[1], p[2] - M[2] - U[2] * s), node: Math.hypot(p[0] - M[0], p[1], p[2] - M[2]) }; }
  // Note: first surface on p0→p1 inside the hub (garden sphere, its shell interspace, spokes): ground and water from above, soil from below, hub membrane / caps / cap ring and spoke glazing from inside, central lift shaft and node glazing both ways, garden obstacles (trees, kiosks, bridges, domes, props; browser only).
  function penSurfaceHub(p0, p1, probe) {
    let best = null;
    const take = (u, o) => { if (u > 1e-7 && u <= 1 && (!best || u < best.u)) best = Object.assign({ u }, o); };
    const at = (u) => [p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u, p0[2] + (p1[2] - p0[2]) * u];
    const bis = (fn, lo, hi) => { for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (fn(at(m)) > 0) hi = m; else lo = m; } return hi; };
    const r0 = Math.hypot(p0[0], p0[1], p0[2]), r1 = Math.hypot(p1[0], p1[1], p1[2]);
    const g0 = gField(p0), g1 = gField(p1);
    if (g0 && g1) {
      if (g0.w <= 0 && g1.w > 0 && g1.f < 0) take(bis((q) => { const g = gField(q); return g ? g.w : -1; }, 0, 1), { kind: 'water' });
      if (g0.f <= 0 && g1.f > 0) take(bis((q) => { const g = gField(q); return g ? g.f : -1; }, 0, 1), { kind: 'ground' });
    }
    // Note: the soil rests on the sphere's inner surface (SPHERE_INNER); a body coming up through it meets the soil from below.
    const sIn = C.SPHERE_INNER;
    if (r0 >= sIn && r1 < sIn) { const u = (r0 - sIn) / (r0 - r1), q = at(u); if (Math.abs(q[1]) < C.POLAR_CAP_Y && !inWell(q)) take(u, { kind: 'soilIn' }); }
    const sp0 = spokeOf(p0), sp1 = spokeOf(p1), inSpoke = (q) => q.lat < C.SPOKE_R && q.s >= C.SPHERE_OUTER - 2 && q.s <= C.CEIL_RHO + 1;
    const RO = C.SPHERE_OUTER;
    if (r0 < RO && r1 >= RO) { const u = (RO - r0) / (r1 - r0), q = at(u), qs = spokeOf(q); if (Math.abs(q[1]) <= C.POLAR_CAP_Y && !(qs.lat < C.SPOKE_R)) take(u, { kind: 'hubIn', n: unit(q).map((x) => -x) }); }
    const RC = HUBP.capR;
    if (r0 < RC && r1 >= RC) { const u = (RC - r0) / (r1 - r0), q = at(u); if (Math.abs(q[1]) >= C.POLAR_CAP_Y) take(u, { kind: 'cap', id: q[1] > 0 ? 'glass.cap.pos' : 'glass.cap.neg', n: unit(q).map((x) => -x) }); }
    for (const sg of [1, -1]) {
      const y = sg * C.POLAR_CAP_Y, f0 = sg * (p0[1] - y), f1 = sg * (p1[1] - y);
      if (!(f0 > 0 && f1 <= 0)) continue;
      const u = f0 / (f0 - f1), q = at(u), rho = Math.hypot(q[0], q[2]);
      if (rho >= shellRho(C.POLAR_CAP_Y) && rho <= Math.sqrt(RC * RC - C.POLAR_CAP_Y ** 2)) take(u, { kind: 'capRing', n: [0, sg, 0] });
    }
    if (sp0.k === sp1.k && sp0.lat < C.SPOKE_R && sp1.lat >= C.SPOKE_R) {
      const u = (C.SPOKE_R - sp0.lat) / (sp1.lat - sp0.lat), q = at(u), qs = spokeOf(q);
      if (qs.s >= C.SPHERE_OUTER && qs.s <= C.CEIL_RHO) take(u, { kind: 'spokeIn', id: 'glass.spoke.' + L6[qs.k], n: unit([qs.a[0] * qs.s - q[0], -q[1], qs.a[2] * qs.s - q[2]]) });
    }
    // Note: central lift shaft (r CLIFT_R, NODE_S ≤ |s| ≤ SHAFT_END) and node sphere (r CLIFT_NODE_R − 0.03) glazing, struck from either side.
    const c0 = cliftOf(p0), c1 = cliftOf(p1), gS = GEO['glass.clift.shaft'];
    if (gS && (c0.lat < C.CLIFT_R) !== (c1.lat < C.CLIFT_R)) { const u = (C.CLIFT_R - c0.lat) / (c1.lat - c0.lat), q = at(u), cq = cliftOf(q); if (Math.abs(cq.s) >= gS.NS && Math.abs(cq.s) <= gS.SE) take(u, { kind: 'clift', id: 'glass.clift.shaft', out: c0.lat < C.CLIFT_R }); }
    const RN = C.CLIFT_NODE_R - 0.03;
    if ((c0.node < RN) !== (c1.node < RN)) { const u = (RN - c0.node) / (c1.node - c0.node), q = at(u); if (cliftOf(q).lat > C.CLIFT_R) take(u, { kind: 'clift', id: 'glass.clift.node', out: c0.node < RN }); }
    // Note: browser only: garden obstacles with collision shapes (trunks tagged 'trees', kiosk posts, bridge rails, domes, sheds, lanterns, masts), height above the local ground up to hMax.
    if (probe && H.phys && typeof H.phys.obstaclesNear === 'function' && r1 < C.SPHERE_INNER) {
      const R0 = C.GARDEN_RHO0, loc = (p) => { let th = Math.atan2(p[2], p[0]); if (th < 0) th += TAU; return { th, s: th * R0, y: p[1], rho: Math.hypot(p[0], p[2]) }; };
      const inside = (p, it) => { const q = loc(p), g = groundAt(q.th, q.y), hg = g.rho - q.rho; if (!(hg >= -0.05 && hg <= it.hMax)) return false; const ax = wrapPi((q.s - it.s) / R0) * R0, ay = q.y - it.y; if (it.type === 'box') { const ca = Math.cos(it.angle || 0), sa = Math.sin(it.angle || 0), lx = ax * ca + ay * sa, ly = -ax * sa + ay * ca; return Math.abs(lx) <= it.hw && Math.abs(ly) <= it.hd; } return Math.hypot(ax, ay) <= it.r; };
      const q1 = loc(p1);
      let list = [];
      try { list = H.phys.obstaclesNear('garden', q1.s, q1.y, 1.5).filter((it) => it.tag !== 'ops-dmgfx'); } catch (e) { list = []; }
      for (const it of list) {
        if (!inside(p1, it) || inside(p0, it)) continue;
        let lo = 0, hi = 1;
        for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (inside(at(m), it)) hi = m; else lo = m; }
        const pp = at(hi), q = loc(pp), ax = wrapPi((q.s - it.s) / R0) * R0, ay = q.y - it.y, l = Math.hypot(ax, ay) || 1;
        const n = it.type === 'box' ? unit([p0[0] - pp[0], p0[1] - pp[1], p0[2] - pp[2]]) : unit([(-Math.sin(q.th) * ax) / l, ay / l, (Math.cos(q.th) * ax) / l]);
        take(hi, { kind: it.tag === 'trees' ? 'tree' : 'gprop', n, prop: it.type + ':' + (it.tag || ''), it, inside });
      }
    }
    // Note: a body outside every volume (past the hub shell, outside the spokes) has left the station.
    if (!best && r1 > C.SPHERE_OUTER + 1 && !inSpoke(sp1) && Math.hypot(p1[0], p1[2]) < C.CEIL_RHO - 1) take(1, { kind: 'exit' });
    if (!best) return null;
    best.pos = at(best.u);
    if (!best.n) best.n = best.kind === 'ground' || best.kind === 'water' ? (best.kind === 'water' ? unit([-best.pos[0], 0, -best.pos[2]]) : groundN(best.pos)) : unit([-best.pos[0], 0, -best.pos[2]]);
    return best;
  }
  // Note: Poncelet flight through a resisting medium over length x: v² = (v0² + σ0/ρ)·e^(−2ρAx/m) − σ0/ρ (0 when it stops), stopping length X = m/(2ρA)·ln(1 + ρv0²/σ0).
  function poncelet(m, A, v0, rhoM, s0, x) { const k = (2 * rhoM * A) / m, c = s0 / rhoM, v2 = (v0 * v0 + c) * Math.exp(-k * x) - c; return { v: v2 > 0 ? Math.sqrt(v2) : 0, X: Math.log(1 + (v0 * v0) / c) / k }; }
  function craterPi(m, d, U, rhoT, g, K1, mu, Y, Kr) { const a = d / 2, p2 = (g * a) / (U * U), p3 = Y / (rhoT * U * U), piV = K1 * Math.pow(p2 + Math.pow(p3, (2 + mu) / 2), (-3 * mu) / (2 + mu)), V = (piV * m) / rhoT, R = Kr * Math.cbrt(V); return { V, R, D: 2 * R, depth: R / 2 }; }
  // Note: path length along dir from p (inside the soil) to the ground surface, or to the sphere's inner surface (down), whichever the line meets; null beyond 60 m.
  function soilRun(p, dir, toSurface) {
    const at = (t) => [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];
    if (!toSurface) { const b = dot3(p, dir), c = dot3(p, p) - C.SPHERE_INNER ** 2, D = b * b - c; return D > 0 ? -b + Math.sqrt(D) : null; }
    let lo = 0, hi = null;
    for (let t = 0.5; t <= 60; t += 0.5) { const g = gField(at(t)); if (!g || g.f < 0) { hi = t; break; } lo = t; }
    if (hi === null) return null;
    for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2, g = gField(at(m)); if (g && g.f >= 0) lo = m; else hi = m; }
    return hi;
  }
  // Note: hub membrane perforated from inside: a hole in the struck panel of hull.hub (leak and fracture checks as for the ring hull).
  function hubInside(pos, D, dMm, rec) {
    const t = TG.get('hull.hub');
    if (!t) return;
    let key = null, bd = 1e9;
    t.geo.near(t.geo.proj(pos), 3, (k, d) => { if (d < bd) { bd = d; key = k; } });
    if (key === null) return;
    const tr = trec(t.id); tr.hcells = tr.hcells || {};
    const c = tr.hcells[key] || (tr.hcells[key] = { k: key, b: 0, w: 0, hole: 0, t: now() }), prev = hullCellState(c);
    (c.imp || (c.imp = [])).push({ th: 0, a: 0, p: r3(t.geo.proj(pos)), n: r3(unit(pos)), db: +D.toFixed(4), bp: 1, dMm: +dMm.toFixed(1), r: 0, D: +D.toFixed(4), rw: 1, sp: 1, inside: 1 });
    c.b = 2; c.w = 2; c.hole = Math.max(c.hole || 0, D); c.tl = now();
    hullFracture(t, c);
    if (prev !== 'punctured') emit(t.id + ':' + key, prev, 'punctured', 'hypervelocity', pos, { target: t.id });
    raise('hullperf:' + t.id + ':' + key, 'E-STR-1102', t.monitor, t.label + ' panel ' + key + ': pressure wall perforated from inside by a fragment, hole ' + Math.round(D * 1000) + ' mm');
    let breach = 0; for (const x of Object.values(tr.hcells)) breach += hullBreach(x);
    updateTarget(t, tr, breach, 'hypervelocity', 1);
    penHitRec(rec, { pos, surf: t.id + ':' + key, kind: 'hull', v: 0, E: 0, n: 1, perf: true, eff: 'hub membrane holed ' + Math.round(D * 1000) + ' mm' });
  }
  // Note: bodies a packet can strike (spheres: owner equipment, pipes, vessels, service robots; the person as a 1.8 m capsule), gathered once per run near its origin.
  function penBodies(origin) {
    const out = [];
    const near = (p) => Array.isArray(p) && dist(p, origin) < 260;
    for (const e of O.equip.list()) { if (TG.has(e.id)) continue; const p = equipPos(e.id); if (near(p)) out.push({ kind: 'equip', id: e.id, pos: p, r: Math.sqrt(1.5 / Math.PI), A: 1.5 }); }
    for (const t of TG.values()) { if ((t.cls === 'pipe' || t.cls === 'vessel') && near(t.pos) && t.sector !== 'spindle' && t.sector !== 'garden') { const A = t.cls === 'vessel' ? VESSELS[t.id].area / 4 : 1; out.push({ kind: t.cls, id: t.id, pos: t.pos, r: Math.sqrt(A / Math.PI), A }); } }
    try { const L = O.bind && O.bind.robots && O.bind.robots.list; if (Array.isArray(L)) for (const it of L) if (it && it.id && Array.isArray(it.pos) && Math.abs(Math.hypot(it.pos[0], it.pos[2]) - C.R_FLOOR) < 1 && near(it.pos)) { const q = penLoc(it.pos); out.push({ kind: 'equip', id: it.id, pos: deckPt(q.th * C.R_FLOOR, q.y, 0.6), r: 0.6, A: 1.1 }); } } catch (e) { /* Note: no robot view headless. */ }
    const pp = playerPos();
    // Note: PENETRATE: off the ring deck (garden, spokes) the capsule stands on the player's feet along the local up (toward the spin axis).
    if (pp && near(pp)) { const q = penLoc(pp); if (Math.hypot(pp[0], pp[2]) > C.CEIL_RHO) out.push({ kind: 'player', id: 'player', feet: deckPt(q.th * C.R_FLOOR, q.y, 0), top: deckPt(q.th * C.R_FLOOR, q.y, 1.8), pos: deckPt(q.th * C.R_FLOOR, q.y, 1.0), r: 0.3, A: 0.7 }); else { const up = unit([-pp[0], 0, -pp[2]]), at = (h) => [pp[0] + up[0] * h, pp[1], pp[2] + up[2] * h]; out.push({ kind: 'player', id: 'player', feet: at(0), top: at(1.8), pos: at(1.0), r: 0.3, A: 0.7 }); } }
    // Note: PENETRATE: lift cars (60-elevators/89 machines) as spheres of r CAB_R at the car centre: spoke cars on their axis at ρ = R_FLOOR − x − CAB_H/2, the central car on the chord at s = x − s_dock; a strike goes to the lift's owner model.
    try {
      const LB = H.opsBind && H.opsBind.lift;
      if (LB && typeof LB.get === 'function') for (const k of [0, 1, 2, 3, 4, 5, 'central']) {
        const L = LB.get(k); if (!L || !L.m || !Number.isFinite(L.m.x)) continue;
        let c;
        if (k === 'central') { const sd = Math.sqrt((C.GARDEN_RHO0 - 0.025 - C.CAB_H / 2) ** 2 - C.CLIFT_OFFSET ** 2), s = L.m.x - sd; c = [C.CLIFT_MID[0] + C.CLIFT_DIR[0] * s, 0, C.CLIFT_MID[2] + C.CLIFT_DIR[2] * s]; }
        else { const rho = C.R_FLOOR - L.m.x - C.CAB_H / 2; c = [rho * Math.cos(C.SPOKE_THETA[k]), 0, rho * Math.sin(C.SPOKE_THETA[k])]; }
        if (near(c)) out.push({ kind: 'car', id: L.id, pos: c, r: C.CAB_R, A: Math.PI * C.CAB_R * C.CAB_R });
      }
    } catch (e) { /* Note: no lift plant loaded. */ }
    return out;
  }
  // Note: closest approach of segment a0→a1 to a body (point, or the person's axis segment): parameter u on a and distance.
  function penClosest(a0, a1, b) {
    const d = [a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]], dd = dot3(d, d) || 1e-12;
    const w0 = [b.pos[0] - a0[0], b.pos[1] - a0[1], b.pos[2] - a0[2]], raw = dot3(w0, d) / dd;
    if (!b.feet) { const u = clamp(raw, 0, 1); return { u, raw, d: dist(b.pos, [a0[0] + d[0] * u, a0[1] + d[1] * u, a0[2] + d[2] * u]) }; }
    const e = [b.top[0] - b.feet[0], b.top[1] - b.feet[1], b.top[2] - b.feet[2]], r = [a0[0] - b.feet[0], a0[1] - b.feet[1], a0[2] - b.feet[2]];
    const ee = dot3(e, e), de = dot3(d, e), dr = dot3(d, r), er = dot3(e, r), den = dd * ee - de * de;
    let u = den > 1e-12 ? clamp((de * er - dr * ee) / den, 0, 1) : 0, w = clamp((er + de * u) / ee, 0, 1);
    u = clamp((de * w - dr) / dd, 0, 1); w = clamp((er + de * u) / ee, 0, 1);
    const p = [a0[0] + d[0] * u, a0[1] + d[1] * u, a0[2] + d[2] * u], q = [b.feet[0] + e[0] * w, b.feet[1] + e[1] * w, b.feet[2] + e[2] * w];
    return { u, raw, d: dist(p, q) };
  }
  const penMech = (v) => (v >= 1000 ? 'hypervelocity' : 'burst-fragment');
  // Note: one body strike by e J (a piece, or the expected share of a spray): owner models decide the effect; the person takes the fragment-harm criterion.
  function penBody(rec, b, e, pk, v, pos, dir, lam) {
    const mech = penMech(v), what = 'fragment of ' + rec.label;
    let eff = null;
    if (b.kind === 'player') {
      // Note: spray grains injure only above the skin-perforation energy density ~0.1 J/mm² (Sperrazza & Kokinakis 1968); a single piece by the burst() criterion (≥ 10 J).
      const e1 = lam ? e / Math.max(1e-9, lam) : e, skinOk = !lam || e1 / ((Math.PI / 4) * (pk.d * 1000) ** 2) >= 0.1;
      const h = !skinOk ? 0 : lam ? Math.min(100, lam * fragHarm(e1)) : fragHarm(e);
      if (e >= 10 && h > 0.05) { injure(h, (pk.m < 0.05 ? 'fragments' : 'a fragment') + ' from the perforation of ' + rec.label, pk.m < 0.05 ? 'cut' : 'blunt'); eff = Math.round(h * 10) / 10 + ' health points'; }
    } else if (b.kind === 'pipe') eff = hitPipe(b.id, e, mech, { pos, dir });
    else if (b.kind === 'vessel') eff = hitVessel(b.id, e, mech, { pos, dir });
    else if (MON[b.id] !== undefined || /^structure\.gantry_s\d$/.test(b.id)) { const r = ownEquipDamage(b.id, e, mech, {}); eff = r.effects.join('; ') || null; }
    else if (b.kind === 'car') eff = ownerDamage(b.id, e, mech, { pos, dir, contactM: pk.d, detail: what + ' (lift car)' }) || 'lift car struck';
    else eff = ownerDamage(b.id, e, mech, { pos, dir, contactM: pk.d, detail: what });
    penHitRec(rec, { pos, surf: b.id, kind: b.kind, E: e, v, n: lam || 1, eff: eff || null });
  }
  function penHitRec(rec, h) {
    if (rec.hits.length >= PEN.hits) { rec.lost++; return; }
    rec.hits.push(Object.assign({ pos: r3(h.pos) }, h, { pos: r3(h.pos), n: +(+h.n || 1).toFixed(2), E: Math.round(h.E || 0), v: Math.round(h.v || 0) }));
  }
  // Note: HV fragment on glass struck from the hall side: plies inside → out as monolithic layers (no Whipple gap in front), Cour-Palais pit and Christiansen t/P per ply (as hvFrag's ply branch).
  function hvFragIn(t, c, E, v, rho, cosT, p) {
    const pl = plyDefs(t), side = Math.sqrt(t.geo.cellArea);
    if (!c.ha) c.ha = t.stack.map(() => 0);
    if (!c.imp) c.imp = [];
    const m = (2 * E) / (v * v), dM = Math.cbrt((6 * m) / (Math.PI * rho * 1000)), dCm = dM * 100, vn = Math.max(0.5, (v / 1000) * cosT);
    let P = 0.53 * Math.sqrt(rho) * Math.pow(dCm, 1.06) * Math.pow(vn, 2 / 3);
    const P0 = P, imp = { p: r3(p), cr: 0, h: 0, k: 0, E: Math.round(E), d: +dM.toFixed(4) };
    let through = true, hole = 0, plug = 0, sumT = 0;
    for (let i = pl.length - 1; i >= 0; i--) {
      const kind = t.stack[i], tc = HV_TCM[kind] || 1, cr = Math.min(side, (HVG.crK * P) / 100), q = tc / Math.max(1e-6, P);
      sumT += tc; imp.k = i;
      if (i === pl.length - 1) imp.cr = +cr.toFixed(4);
      const crack = (a) => { if (pl[i].tempered) { c.p[i] = 4; return; } c.p[i] = Math.max(c.p[i], 2); c.a[i] = Math.min(GL.aFail, Math.max(c.a[i], a)); if (c.a[i] >= GL.aFail) c.p[i] = 4; };
      if (q >= HVG.kInc) { if (c.p[i] < 1) c.p[i] = 1; through = false; break; }
      if (q >= HVG.kDet) { crack(1.5 * cr); through = false; break; }
      if (q >= HVG.kPerf) { crack(2.5 * cr); through = false; break; }
      hole = clamp(dM * (0.45 * vn * Math.pow(Math.min(1, tc / dCm), 2 / 3) + 0.9), 0.003, side);
      if (pl[i].tempered) c.p[i] = 4; else { c.p[i] = Math.max(c.p[i], 3); crack(Math.max(3 * Math.min(cr, Math.max(0.1 * tc, 2 * hole)), hole)); c.p[i] = Math.max(c.p[i], 3); }
      c.ha[i] += (Math.PI / 4) * hole * hole;
      plug += (Math.PI / 4) * hole * hole * (tc / 100) * PLY[kind].th.rho;
      P = Math.max(0, P - tc / HVG.kPerf);
    }
    if (through) imp.h = +hole.toFixed(4);
    c.imp.push(imp); c.imp.sort((x, y) => y.E - x.E); if (c.imp.length > HVG.imps) c.imp.length = HVG.imps;
    const Pi = pl.map((x, i) => (x.pressure || !t.pressure ? i : -1)).filter((i) => i >= 0);
    const aMin = Math.min(...Pi.map((i) => (c.p[i] >= 3 ? c.ha[i] : 0)));
    if (aMin > 0) c.hole = 2 * Math.sqrt(aMin / Math.PI);
    return { through, hole, dM, E, plugKg: plug, vbl: through ? v * Math.pow(sumT / (HVG.kPerf * P0), 1.5) : v };
  }
  // Note: a packet on a glazing cell: fragments ≥ 1 km/s by the per-ply HV model (hvFrag outside-in, hvFragIn from the hall side), slower ones by the blunt ply energies (loadCell); returns the perforation outcome.
  function penGlass(t, pos, pk, v, cs, fromInside, rec) {
    const k = t.geo.cellsIn && !t.geo.near ? null : paneAt(t, pos);
    if (k === null) return null;
    const trc = trec(t.id);
    if (!trc.cells[k]) trc.cells[k] = newCell(t, k);
    const c = trc.cells[k], prev = cellState(t, c), e1 = 0.5 * pk.m * v * v;
    let o;
    const nRep = Math.min(pk.n, 6);
    if (v >= 1000) {
      let r = null;
      for (let q = 0; q < nRep; q++) r = fromInside ? hvFragIn(t, c, e1, v, pk.rho / 1000, cs, pos) : hvFrag(t, c, e1, v, pk.rho / 1000, cs, pos);
      const tc = t.stack.reduce((a, kd) => a + (HV_TCM[kd] || 1), 0);
      const vbl = fromInside ? r.vbl : r.through && r.P0 > 0 ? v * Math.pow(tc / (HVG.kPerf * r.P0), 1.5) : v;
      o = { perf: !!r.through, vbl: Math.min(v, vbl), plugKg: r.plugKg || 0, D: r.hole };
    } else {
      const eAll = e1 * pk.n, left = loadCell(t, c, eAll, 'blunt', v);
      if (!t.pressure) bluntPane(t, c, eAll, pos);
      const hole = c.hole || 0.05, tSum = t.stack.reduce((a, kd) => a + (HV_TCM[kd] || 1) / 100, 0), rhoG = t.pressure ? 1190 : 2500;
      o = { perf: left > 0, vbl: left > 0 ? Math.sqrt(Math.max(0, v * v - (2 * left) / (pk.m * pk.n))) : v, plugKg: left > 0 ? ((Math.PI / 4) * hole * hole * tSum * rhoG) / pk.n : 0, D: hole };
    }
    commitCells(t, [[k, prev]], penMech(v));
    monitorImpact(t, { mechanism: penMech(v) }, pos, e1 * pk.n);
    penHitRec(rec, { pos, surf: t.id + ':' + k, kind: 'glass', E: e1 * pk.n, v, n: pk.n, perf: o.perf, eff: summary(t) });
    return Object.assign(o, { glass: true, plugRho: t.pressure ? 1.19 : 2.5 });
  }
  // Note: a perforation of the lower hull from inside: the rear-wall hole enters the hull record as an impact (bumper holed from behind), so the leak and fracture checks see it.
  function hullInside(pos, D, dMm, rec) {
    const q = penLoc(pos), th = ((q.th % TAU) + TAU) % TAU, k = Math.floor(th / (TAU / 6)) % 6, t = TG.get('hull.ring.s' + (k + 1));
    if (!t) return;
    const g = t.geo, a = Math.atan2(q.y, -(q.rho - C.R_TUBE));
    const i = clamp(Math.floor((th - g.th0) / g.dth), 0, g.nS - 1), j = clamp(Math.floor((((a % TAU) + TAU) % TAU - A0) / g.da), 0, g.nV - 1), key = i * 1000 + j;
    const tr = trec(t.id); tr.hcells = tr.hcells || {};
    const c = tr.hcells[key] || (tr.hcells[key] = { k: key, b: 0, w: 0, hole: 0, t: now() }), prev = hullCellState(c);
    (c.imp || (c.imp = [])).push({ th: +th.toFixed(7), a: +(((a % TAU) + TAU) % TAU).toFixed(6), db: +D.toFixed(4), bp: 1, dMm: +dMm.toFixed(1), r: 0, D: +D.toFixed(4), rw: 1, sp: 1, inside: 1 });
    c.b = 2; c.w = 2; c.hole = Math.max(c.hole || 0, D); c.tl = now();
    hullFracture(t, c);
    if (prev !== 'punctured') emit(t.id + ':' + key, prev, 'punctured', 'hypervelocity', pos, { target: t.id });
    raise('hullperf:' + t.id + ':' + key, 'E-STR-1102', t.monitor, t.label + ' panel ' + key + ': pressure wall perforated from inside by a fragment, hole ' + Math.round(D * 1000) + ' mm');
    let breach = 0; for (const x of Object.values(tr.hcells)) breach += hullBreach(x);
    updateTarget(t, tr, breach, 'hypervelocity', 1);
    penHitRec(rec, { pos, surf: t.id + ':' + key, kind: 'hull', v: 0, E: 0, n: 1, perf: true, eff: 'pressure wall holed ' + Math.round(D * 1000) + ' mm' });
  }
  // Note: flight of one packet in the rotating frame, a = Ω²(x, 0, z) − 2Ω×v − ½ρ·Cd·A·|v|·v/m, until a surface stops it, it comes to rest on the deck, or its energy is spent.
  function penTrace(pk, rec, bodies, queue) {
    let p = pk.pos.slice(), v = pk.vel.slice(), t = 0, L = pk.L || 0, bounces = 0;
    const W = C.OMEGA, w2 = W * W, blds = buildings().filter((B) => Math.abs(wrapPi(B.th - Math.atan2(p[2], p[0]))) * C.R_FLOOR < 400);
    let air = airRho(compAt(p));
    const A = pk.A || (Math.PI / 4) * pk.d * pk.d;
    // Note: PENETRATE: below the ring vault (ρ < CEIL_RHO) the hub surfaces apply (garden sphere, its shell, spokes, central lift).
    const hubReg = (q) => Math.hypot(q[0], q[2]) < C.CEIL_RHO - 0.5;
    let inHub = hubReg(p);
    const path = [r3(p)], seen = new Set();
    let lastPt = 0, n = pk.n, steps = 0;
    const v0 = Math.hypot(v[0], v[1], v[2]);
    const end = (why) => { path.push(r3(p)); if (rec.paths.length < 48) rec.paths.push({ root: pk.root, pts: path.length > PEN.pts ? path.filter((x, i) => i % Math.ceil(path.length / PEN.pts) === 0 || i === path.length - 1) : path, v0: Math.round(v0), n: Math.round(n), m: +pk.m.toPrecision(3), hot: !!pk.hot, gen: pk.gen, end: why, L: +L.toFixed(1), tf: +t.toFixed(3) }); return why; };
    while (steps++ < 6000) {
      const sp = Math.hypot(v[0], v[1], v[2]);
      // Note: grains and sprays are spent once below 0.5 J; a piece of ≥ 5 g keeps falling in spin gravity until it lands and rests.
      if ((n > 1.5 || pk.m < 0.005) && (!(sp > 0.05) || 0.5 * pk.m * sp * sp * n < 0.5)) return end('spent');
      if (t > PEN.tMax) return end('time');
      const dt = Math.min(0.05, PEN.step / sp);
      const k = (0.5 * air * penCd(sp, pk.plate) * A) / pk.m;
      v[0] += (w2 * p[0] - 2 * W * v[2]) * dt; v[2] += (w2 * p[2] + 2 * W * v[0]) * dt;
      const f = 1 / (1 + k * sp * dt); v[0] *= f; v[1] *= f; v[2] *= f;
      const p1 = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + v[2] * dt];
      const probe = (steps & 3) === 0 || sp < 60;
      if (hubReg(p) !== inHub) { inHub = !inHub; air = airRho(compAt(p)); }
      const hit = inHub ? penSurfaceHub(p, p1, probe) : penSurface(p, p1, blds, probe);
      const uMax = hit ? hit.u : 1, spd = Math.hypot(v[0], v[1], v[2]), dir = unit(v);
      // Note: bodies on the way: a piece strikes one only when its line passes within the body radius; a spray deposits its expected share n·A/(2πσ²)·e^(−ρ²/2σ²), σ = L·tanθ/2.
      if (!pk.skip) for (const b of bodies) {
        if (seen.has(b.id)) continue;
        const cl = penClosest(p, p1, b);
        const sg = Math.max(0.02, ((L + PEN.step) * (pk.tanS || 0)) / 2);
        if (n <= 1.5) {
          if (cl.u > uMax || cl.d > b.r) continue;
          seen.add(b.id);
          const e = 0.5 * pk.m * spd * spd, pp = [p[0] + (p1[0] - p[0]) * cl.u, p[1] + (p1[1] - p[1]) * cl.u, p[2] + (p1[2] - p[2]) * cl.u];
          penBody(rec, b, e, pk, spd, pp, dir, 0);
          p = pp; L += dist(path[path.length - 1], p);
          return end('struck ' + b.kind);
        }
        if (cl.raw < 0 || cl.raw > uMax || cl.d > b.r + 4 * sg) continue;
        const lam = Math.min(n, n * Math.min(1, b.A / (TAU * sg * sg)) * Math.exp(-(cl.d * cl.d) / (2 * sg * sg)));
        if (lam < 1e-3) continue;
        seen.add(b.id);
        penBody(rec, b, lam * 0.5 * pk.m * spd * spd, pk, spd, b.pos, dir, lam);
        n -= lam;
      }
      if (!hit) { L += dist(p, p1); p = p1; t += dt; if (L - lastPt > 2) { path.push(r3(p)); lastPt = L; } continue; }
      p = hit.pos; L += PEN.step * hit.u; t += dt * hit.u;
      path.push(r3(p));
      const cs = Math.abs(dot3(dir, hit.n));
      const e1 = 0.5 * pk.m * spd * spd, sprayR = n > 1.5 ? Math.max(0.05, L * (pk.tanS || 0)) : 0;
      CUR = { energyJ: e1 * n, dir, source: 'fragment · ' + rec.id };
      if (hit.kind === 'window' && paneAt(TG.get(hit.id), p) === null) hit.kind = 'wall';
      if (hit.kind === 'exit') { penHitRec(rec, { pos: p, surf: 'exterior', kind: 'exit', E: 0, v: spd, n }); return end('left the station'); }
      // Note: PENETRATE: cap glazing and spoke glazing from inside (plies inside → out), central lift glazing from either side.
      if (hit.kind === 'cap' || hit.kind === 'spokeIn' || hit.kind === 'clift') {
        const tg = TG.get(hit.id);
        const o = tg ? penGlass(tg, p, Object.assign({}, pk, { n }), spd, Math.max(0.05, cs), hit.kind !== 'clift' || !!hit.out, rec) : null;
        if (!o || !o.perf) return end('stopped');
        if (hit.kind !== 'clift') { penHitRec(rec, { pos: p, surf: hit.id, kind: 'exit', E: 0, v: spd, n }); return end('left the station'); }
        const q = penResidual(Object.assign({}, pk, { n }), o, [p[0] + dir[0] * 0.05, p[1] + dir[1] * 0.05, p[2] + dir[2] * 0.05], dir, spd, Math.max(0.05, cs), rec.id + ':' + rec.hits.length);
        for (const x of q) { x.L = L; queue.push(x); }
        return end('perforated ' + hit.id);
      }
      const gSpin = C.OMEGA * C.OMEGA * Math.hypot(p[0], p[2]), Ap = (Math.PI / 4) * pk.d * pk.d, atD = (x) => [p[0] + dir[0] * x, p[1] + dir[1] * x, p[2] + dir[2] * x];
      // Note: PENETRATE: water entry: splash from the gravity-regime water crater (per grain, Holsapple π-scaling), then cavity-running drag v = v0·e^(−ρw·Cd·A·x/2m) down to the bed.
      if (hit.kind === 'water') {
        let x = null;
        for (let t2 = 0.1; t2 <= 8; t2 += 0.1) { const g = gField(atD(t2)); if (!g || g.f >= 0) { x = t2; break; } }
        if (x !== null) { let lo = Math.max(0, x - 0.1), hi = x; for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2, g = gField(atD(m)); if (!g || g.f >= 0) hi = m; else lo = m; } x = lo; }
        const vb = x === null ? 0 : spd * Math.exp(-(HUBP.wRho * HUBP.wCd * Ap * x) / (2 * pk.m));
        // Note: in shallow water the displaced volume is capped by the water column over the crater, V ≤ π·R²·h (h = depth along the normal; assumption).
        const cr = craterPi(pk.m, pk.d, Math.max(1, spd * cs), HUBP.wRho, gSpin, HUBP.wK1, HUBP.wMu, 0, HUBP.Kr), hW = x === null ? 8 : x * Math.max(0.05, cs);
        cr.V = Math.min(cr.V, Math.PI * cr.R * cr.R * hW);
        penHitRec(rec, { pos: p, nrm: r3(hit.n), surf: 'water', kind: 'water', E: e1 * n, v: spd, n, comp: compAt(p), splash: { kg: +(HUBP.wRho * cr.V * n).toPrecision(3), R: +cr.R.toFixed(3), vRim: +(0.55 * Math.sqrt(gSpin * cr.R)).toFixed(3), mu: HUBP.wMu, depth: x === null ? null : +x.toFixed(2), vBed: Math.round(vb) } });
        if (!(vb > 1)) return end('stopped in water');
        t += x / Math.max(1, (spd + vb) / 2); L += x;
        p = atD(Math.max(0, x - 0.01));
        for (let i = 0; i < 3; i++) v[i] = dir[i] * vb;
        path.push(r3(p));
        continue;
      }
      // Note: PENETRATE: garden ground: Poncelet travel through the soil cover (down to the sphere's inner surface, or up from it to the ground); a body that stops leaves a crater (≥ 1 km/s: π-scaling) or its penetration pit.
      if (hit.kind === 'ground' || hit.kind === 'soilIn') {
        const below = hit.kind === 'soilIn', Lr = soilRun(p, dir, below), pon = poncelet(pk.m, Ap, spd, HUBP.rho, HUBP.s0, Lr === null ? 1e9 : Lr), thr = Lr !== null && pon.v > 1 && pon.X > Lr;
        if (below && !thr) { penHitRec(rec, { pos: p, surf: 'soil', kind: 'soil', E: e1 * n, v: spd, n, perf: false }); return end('buried'); }
        if (thr) {
          const q = atD(Lr), gp = below ? q : p, gn = below ? groundN(q) : hit.n;
          penHitRec(rec, { pos: gp, nrm: r3(gn), surf: 'ground', kind: 'ground', E: e1 * n, v: below ? Math.round(pon.v) : spd, n, perf: true, mk: 'pit', mat: 'soil', size: +Math.max(2 * pk.d, 0.01).toFixed(4), depth: +Lr.toFixed(3), field: +sprayR.toFixed(3), comp: compAt([gp[0] + gn[0] * 0.3, gp[1] + gn[1] * 0.3, gp[2] + gn[2] * 0.3]) });
          t += Lr / Math.max(1, (spd + pon.v) / 2); L += Lr;
          p = atD(Lr + 0.02);
          for (let i = 0; i < 3; i++) v[i] = dir[i] * pon.v;
          path.push(r3(p));
          continue;
        }
        const cr = spd >= 1000 ? craterPi(pk.m, pk.d, spd * cs, HUBP.rho, gSpin, HUBP.K1, HUBP.mu, HUBP.Y, HUBP.Kr) : null;
        const size = cr ? cr.D : Math.max(1.5 * pk.d, 0.005), depth = cr ? cr.depth : Math.min(pon.X * cs, 30);
        penHitRec(rec, { pos: p, nrm: r3(hit.n), surf: 'ground', kind: 'ground', E: e1 * n, v: spd, n, perf: false, mk: size > 5e-4 ? 'pit' : null, mat: 'soil', size: +size.toFixed(4), depth: +depth.toFixed(4), field: +sprayR.toFixed(3), comp: compAt([p[0] + hit.n[0] * 0.3, p[1] + hit.n[1] * 0.3, p[2] + hit.n[2] * 0.3]) });
        if (n <= 1.5 && pk.m >= 0.005 && pk.frag === undefined && pon.X < 2 * pk.d) { addDebris(p, clamp(Math.cbrt(pk.m / 7800) * 1.6, 0.05, 2.5), 'metal-fragment', rec.src); rec.rest.push(r3(p)); }
        return end('embedded');
      }
      // Note: PENETRATE: tree trunk: Poncelet through the wood along the chord inside the trunk collider; through → flies on with the exit speed.
      if (hit.kind === 'tree') {
        const inT = (x) => hit.inside(atD(x), hit.it);
        let lo = 0.001, hi = 2 * (hit.it.r || 0.5) + 0.2;
        if (!inT(hi)) for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (inT(m)) lo = m; else hi = m; }
        const chord = hi, pon = poncelet(pk.m, Ap, spd, HUBP.woodRho, HUBP.woodS0, chord), thr = pon.X > chord && pon.v > 1;
        penHitRec(rec, { pos: p, nrm: r3(hit.n), surf: 'tree:' + hit.prop, kind: 'tree', E: e1 * n, v: spd, n, perf: thr, mk: 'pit', mat: 'wood', size: +Math.max(pk.d, 0.005).toFixed(4), depth: +(thr ? chord : Math.min(chord, pon.X)).toFixed(4), field: +sprayR.toFixed(3), comp: compAt(p) });
        if (!thr) return end('stopped');
        t += chord / Math.max(1, (spd + pon.v) / 2); L += chord;
        p = atD(chord + 0.02);
        for (let i = 0; i < 3; i++) v[i] = dir[i] * pon.v;
        path.push(r3(p));
        continue;
      }
      if (hit.kind === 'vault' || hit.kind === 'window') {
        const tid = hit.kind === 'window' ? hit.id : 'glass.vault.c' + String(Math.round((((Math.atan2(p[2], p[0]) % TAU) + TAU) % TAU) / DTH) % C.N_CHUNKS).padStart(2, '0');
        const tg = TG.get(tid);
        const o = tg ? penGlass(tg, p, Object.assign({}, pk, { n }), spd, Math.max(0.05, cs), hit.kind === 'vault', rec) : null;
        if (!o || !o.perf) return end('stopped');
        if (hit.kind === 'vault') { penHitRec(rec, { pos: p, surf: tid, kind: 'exit', E: 0, v: spd, n }); return end('left the station'); }
        const q = penResidual(Object.assign({}, pk, { n }), o, [p[0] + dir[0] * 0.05, p[1] + dir[1] * 0.05, p[2] + dir[2] * 0.05], dir, spd, Math.max(0.05, cs), rec.id + ':' + rec.hits.length);
        for (const x of q) { x.L = L; queue.push(x); }
        return end('perforated ' + tid);
      }
      const M = hit.kind === 'deck' || hit.kind === 'deckU' ? PEN.deck : hit.kind === 'hullIn' ? PEN.shell : hit.kind === 'hubIn' || hit.kind === 'capRing' ? HUBM : hit.kind === 'ceiling' ? PEN.ceil : PEN.skin;
      const o = penPlate(M, pk.m, pk.d, pk.rho, spd, cs, !!pk.plate);
      const surf = hit.kind === 'deck' || hit.kind === 'deckU' ? 'deck' : hit.kind === 'hullIn' ? 'hull' : hit.kind === 'hubIn' ? 'hull.hub' : hit.kind === 'capRing' ? 'cap ring' : hit.kind === 'prop' || hit.kind === 'gprop' ? 'prop:' + hit.prop : hit.kind + ':' + hit.bld;
      const mk = o.perf ? 'hole' : o.crater > 5e-4 ? 'pit' : o.dent >= DENT_VIS ? 'dent' : null;
      if (mk || o.perf) penHitRec(rec, { pos: p, nrm: r3(hit.n), surf, kind: hit.kind, E: e1 * n, v: spd, n, perf: !!o.perf, mk: hit.kind === 'hullIn' || hit.kind === 'hubIn' ? null : mk, size: +(o.perf ? o.D : o.crater > 0 ? o.crater : o.dia || 0).toFixed(4), depth: +(o.perf ? M.t : o.crater > 0 ? o.depth : o.dent || 0).toFixed(4), field: +sprayR.toFixed(3), comp: hit.kind === 'hullIn' || hit.kind === 'deckU' || hit.kind === 'hubIn' || hit.kind === 'capRing' ? null : compAt([p[0] + hit.n[0] * 0.3, p[1] + hit.n[1] * 0.3, p[2] + hit.n[2] * 0.3]) });
      if (o.perf) {
        if (hit.kind === 'hullIn') { hullInside(p, o.D, pk.d * 1000, rec); return end('left the station'); }
        if (hit.kind === 'hubIn') { hubInside(p, o.D, pk.d * 1000, rec); return end('left the station'); }
        if (hit.kind === 'capRing') return end('left the station');
        const q = penResidual(Object.assign({}, pk, { n }), Object.assign({ plugRho: M.rho, glass: false }, o), [p[0] + dir[0] * (M.t + 0.02), p[1] + dir[1] * (M.t + 0.02), p[2] + dir[2] * (M.t + 0.02)], dir, spd, Math.max(0.05, cs), rec.id + ':' + rec.hits.length);
        for (const x of q) { x.L = L; queue.push(x); }
        return end('perforated ' + surf);
      }
      if (spd >= 1000 || n > 1.5) return end('stopped');
      // Note: a slow piece that does not perforate rebounds: restitution e = (v_Y/v_n)^¼ of elastic-plastic impact (Johnson, Contact Mechanics §11.5; v_Y ≈ 0.3 m/s for metals), tangential × 0.7; on the deck it comes to rest once slower than 4 m/s.
      const vn = dot3(v, hit.n), eR = clamp(Math.pow(0.3 / Math.max(0.3, Math.abs(vn)), 0.25), 0.05, 0.8);
      for (let i = 0; i < 3; i++) v[i] = (v[i] - vn * hit.n[i]) * 0.7 - vn * hit.n[i] * eR;
      p = [p[0] + hit.n[0] * 0.02, p[1] + hit.n[1] * 0.02, p[2] + hit.n[2] * 0.02];
      if (++bounces > 40 || (hit.kind === 'deck' && Math.hypot(v[0], v[1], v[2]) < PEN.vRest)) {
        if (hit.kind === 'deck' && pk.m >= 0.005 && pk.frag === undefined) { const q = penLoc(p); addDebris(deckPt(q.th * C.R_FLOOR, clamp(q.y, -C.DECK_HALF_W, C.DECK_HALF_W), 0.05), clamp(Math.cbrt(pk.m / 7800) * 1.6, 0.05, 2.5), 'metal-fragment', rec.src); rec.rest.push(r3(p)); }
        return end('at rest');
      }
    }
    return end('steps');
  }
  // Note: one perforation (or a burst piece leaving its room) starts a record; its residual packets and everything they perforate in turn are traced within the same record.
  function penRun(src, seeds, label, extra) {
    if (!seeds.length) return null;
    if (PEN_Q) {
      // Note: a perforation caused while a run is tracing joins that run's queue.
      seeds.forEach((s, i) => { if (s.pk) PEN_Q.push(s.pk); else for (const x of penResidual({ n: 1, m: s.m, rho: s.rho, d: s.d, gen: 0, src, root: -1 }, s, s.pos, s.dir, s.v, s.cs, PEN_REC.id + ':n' + PEN_REC.hits.length + ':' + i)) PEN_Q.push(x); });
      return PEN_REC;
    }
    const s0 = seeds[0];
    const rec = Object.assign({ id: 'pen.' + (++S.seq), t: now(), src, label, pos: r3(s0.pos), dir: r3(s0.dir), v: Math.round(s0.v), E: Math.round(seeds.reduce((a, s) => a + 0.5 * s.m * s.v * s.v, 0)), hits: [], paths: [], rest: [], lost: 0, packets: 0 }, extra || {});
    const queue = [];
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i];
      if (s.pk) { queue.push(Object.assign(s.pk, { root: i })); continue; }
      const pk = { n: 1, m: s.m, rho: s.rho, d: s.d, gen: 0, src, hot: false, root: i };
      for (const x of penResidual(pk, s, s.pos, s.dir, s.v, s.cs, rec.id + ':s' + i)) queue.push(x);
    }
    rec.seeds = seeds.slice(0, 4).map((x) => ({ m: +(+x.m).toPrecision(4), v: Math.round(x.v), vbl: Math.round(fin(x.vbl, 0)), plugKg: +fin(x.plugKg, 0).toPrecision(4), cs: +fin(x.cs, 1).toFixed(3) }));
    rec.Er = Math.round(queue.reduce((a, q) => a + 0.5 * q.m * q.n * dot3(q.vel, q.vel), 0));
    rec.M = +queue.reduce((a, q) => a + q.m * q.n, 0).toPrecision(4);
    rec.vr = queue.length ? Math.round(Math.hypot(...queue[0].vel)) : 0;
    rec.hot = queue.some((q) => q.hot);
    if (!queue.length) return null;
    const outer = CUR;
    PEN_Q = queue; PEN_REC = rec;
    try {
      const bodies = penBodies(s0.pos);
      while (queue.length && rec.packets < PEN.packets) { const pk = queue.shift(); rec.packets++; penTrace(pk, rec, bodies, queue); }
      rec.untraced = queue.length;
    } finally { PEN_Q = null; PEN_REC = null; CUR = outer; }
    S.pen.push(rec);
    if (S.pen.length > PEN.keep) S.pen.shift();
    const nImp = rec.hits.filter((h) => h.mk || h.kind === 'glass' || h.kind === 'equip' || h.kind === 'player').length, holes = rec.hits.filter((h) => h.perf).length;
    const hubRec = Math.hypot(rec.pos[0], rec.pos[2]) < C.CEIL_RHO - 0.5, sec = secOfPos(rec.pos), mid = hubRec ? (H.zone && H.zone.at(rec.pos) === 'spoke' ? 'structure.monitor_spokes' : 'structure.monitor_garden') : sec !== null ? 'structure.monitor_s' + (sec + 1) : null;
    if (nImp && mid && monPowered(mid)) O.diag.raise({ code: 'E-STR-1105', device: mid, detail: 'secondary impacts after the perforation of ' + label + ': ' + nImp + ' strikes' + (holes ? ', ' + holes + ' perforated surfaces' : '') + ' · residual ' + O.fmtNum(rec.Er / 1000) + ' kJ at ' + rec.vr + ' m/s' });
    emit(rec.id, 'intact', 'penetrated', penMech(rec.v), rec.pos, { pen: penView(rec), energyJ: rec.Er, dir: rec.dir, source: src });
    ACTIVE = true; touch();
    return rec;
  }
  function penView(rec) { return { id: rec.id, src: rec.src, label: rec.label, seeds: rec.seeds || [], pos: rec.pos, dir: rec.dir, v: rec.v, vr: rec.vr, E: rec.E, Er: rec.Er, M: rec.M, hot: rec.hot, paths: rec.paths.map((x) => Object.assign({}, x, { pts: x.pts.map((q) => q.slice()) })), hits: rec.hits.map((h) => Object.assign({}, h)), rest: rec.rest.slice(), t: rec.t }; }
  // Note: glass hook: every fragment that came through a vault stack flies on into the hall; ~5 % of its energy was the air blast (HVG.blastF), which also reaches the person.
  function penFromGlass(t, outs, v, rho, dir, cause) {
    if (!(t.pane === 'vault' || t.pane === 'cap' || t.pane === 'spoke') || !outs.length) return null;
    const thr = outs.filter((o) => o[1].through && o[1].E > 0).sort((a, b) => b[1].E - a[1].E).slice(0, PEN.seeds);
    if (!thr.length) return null;
    const seeds = thr.map(([k, r, p]) => {
      const n = t.geo.center(k).normal, u = dir ? unit(dir) : n.map((x) => -x), cs = Math.max(0.05, -dot3(u, n));
      const vbl = r.R0 > 0 ? v * Math.pow(Math.max(1, r.R0 / 1.6), -1.5) : v * 0.99;
      return { pos: [p[0] - n[0] * 0.6, p[1] - n[1] * 0.6, p[2] - n[2] * 0.6], dir: u, v, m: (2 * r.E) / (v * v), rho: rho * 1000, d: r.dM, cs, vbl, plugKg: r.plugKg || 0, plugRho: 1.19, glass: true };
    });
    const rec = penRun(t.id, seeds, t.label, { cause: cause || null });
    const pp = playerPos();
    if (rec && pp) {
      const W = thr.reduce((a, o) => a + (HVG.blastF * o[1].E) / 4.184e6, 0), kpa = overpressure(Math.max(0.5, dist(pp, thr[0][2])), W), h = blastHarm(kpa);
      if (h > 0.05) { injure(h, 'blast from the perforation of ' + t.label, 'blast'); penHitRec(rec, { pos: pp, surf: 'player', kind: 'blast', E: 0, v: 0, n: 1, eff: Math.round(h * 10) / 10 + ' health points at ' + O.fmtNum(kpa) + ' kPa' }); }
    }
    return rec;
  }
  // Note: hull hook: a rear-wall perforation lets the debris cloud into the utility space behind; v_bl from the stuffed-Whipple BLE (d_c ∝ V^−⅓ shattered, ∝ V^−⅔ ballistic), plug = shield + wall discs.
  function penFromHull(t, imps, v, rho, cs, u, cause) {
    const perf = imps.filter((im) => im.D > 0).sort((a, b) => b.dMm - a.dMm).slice(0, PEN.seeds);
    if (!perf.length) return null;
    const V = v / 1000, fI = penIntact(V, cs), ex = 1.58 + (3 - 1.58) * (1 - fI);
    const seeds = perf.map((im) => {
      const n = im.n || tubeN(im.th, im.a), p = im.p || tubePt(im.th, im.a), d = im.dMm / 1000, dd = u ? unit(u) : n.map((x) => -x), W = t.wall || HW, off = W.S / 100 + W.tM + 0.05;
      return { pos: [p[0] - n[0] * off, p[1] - n[1] * off, p[2] - n[2] * off], dir: dd, v, m: rho * (Math.PI / 6) * d * d * d, rho, d, cs, vbl: v * Math.pow(Math.max(1, im.r / 1.07), -ex), plugKg: (Math.PI / 4) * (im.db * im.db * W.mb * 10 + im.D * im.D * W.tM * W.rhoW * 1000), plugRho: W.rhoW, glass: false };
    });
    return penRun(t.id, seeds, t.label, { cause: cause || null });
  }
  // Note: burst hook: each piece is followed from the vessel; strikes inside its room stay with burst()'s geometric hits, so bodies count only after the piece crossed a wall or glazing.
  function penBurst(id, v, frags) {
    if (v.sector === 'spindle') return;
    const seeds = [];
    for (let i = 0; i < frags.length; i++) {
      const f = frags[i];
      const plate = f.shell, d = plate ? f.size : sphD(f.kg, 7900);
      seeds.push({ pos: v.pos, dir: f.dir, v: f.v, m: f.kg, pk: { n: 1, m: f.kg, rho: 7900, d, A: plate ? 0.5 * f.size * f.size : undefined, plate, pos: v.pos.slice(), vel: f.dir.map((x) => x * f.v), gen: 0, L: 0, skip: true, src: id, frag: i } });
    }
    const rec = penRun(id, seeds, VESSELS[id].label, { burst: true });
    if (!rec) return;
    // Note: a piece that perforated its room's wall or glazing rests where its traced continuation ended (its descendants leave their own debris).
    for (let i = 0; i < frags.length; i++) if (rec.paths.some((x) => x.root === i && x.gen === 0 && /^perforated/.test(x.end))) { frags[i].through = true; frags[i].pen = rec.id; }
  }
  function penRows() {
    const rows = [];
    for (const rec of S.pen) for (let i = 0; i < rec.hits.length; i++) {
      const h = rec.hits[i];
      if (!h.mk || !h.nrm) continue;
      const field = h.n > 1.5 && h.field > 0;
      // Note: a spray field is published in rows of at most 64 craters (up to 16 rows) over a disc of 3σ (σ = field/2); the renderer scatters each row's craters with the spray's Gaussian.
      const nAll = field ? Math.round(h.n) : 1, nRows = field ? Math.min(16, Math.ceil(nAll / 64)) : 1;
      for (let q = 0; q < nRows; q++) rows.push({ id: rec.id + ':' + i + (q ? '.' + q : ''), target: h.surf, kind: field ? 'pit' : h.mk, thru: field && h.mk === 'hole', hv: h.v >= PEN.meltKms * 1000, pos: h.pos, normal: h.nrm, size: +(field ? Math.max(3 * h.field, h.size) : h.size).toFixed(4), depth: h.depth, craters: field ? Math.min(64, nAll - q * 64) : 1, craterD: h.size, mat: h.mat || null, state: h.mk === 'hole' ? 'punctured' : 'dented', comp: h.comp || null, t: rec.t, pen: rec.id });
    }
    return rows;
  }

  // ================================================================ pipes
  function pipeRec(id) { return S.pipe[id] || (S.pipe[id] = { hole: 0, state: 'intact', isolated: false, auto: true, valve: 'ok', leaked: 0, trapped: PIPES[id].segL, freezeS: 0, heatS: 0, t: now(), rate: 0, patched: false }); }
  function pipeState(r) { return r.state; }
  function hitPipe(id, e, mech, info) {
    const p = PIPES[id], r = pipeRec(id);
    const w = p.wallMm / 4, D = p.dMm / 80;
    const dentJ = 300 * w * w, crackJ = 2500 * w * w * Math.sqrt(D), rupJ = 1.5e4 * w * w * D;
    const prev = r.state;
    const area = (Math.PI * (p.dMm / 1000) ** 2) / 4;
    if (mech === 'jam') { r.valve = 'seized'; touch(); return id + ': isolation valve seized'; }
    if (mech === 'overpressure') { const kpa = fin(info && info.kPa, 0); if (kpa >= 300) e = rupJ; else if (kpa >= 120) e = crackJ; else if (kpa >= 40) e = dentJ; else e = 0; }
    if (mech === 'cryo') { r.freezeS += fin(info && info.dt, 1); if (p.medium === 'water' || p.medium === 'coolant') { if (r.freezeS >= 1200) e = rupJ; else e = 0; } else e = 0; }
    if (mech === 'fire' || mech === 'heat') { r.heatS += fin(info && info.dt, 1) * (fin(info && info.qKW, 0) >= 20 ? 1 : 0); e = r.heatS >= 600 ? crackJ : 0; }
    r.detAt = 0;
    if (e >= rupJ) { r.hole = Math.max(r.hole, area * (mech === 'overpressure' || mech === 'cryo' ? 1 : 0.5)); r.state = 'ruptured'; }
    else if (e >= crackJ) { r.hole = Math.max(r.hole, Math.min(area * 0.1, 2e-5 * (e / crackJ))); r.state = WORSE(r.state, 'cracked'); }
    else if (e >= dentJ) r.state = WORSE(r.state, 'dented');
    else return null;
    r.patched = false;
    r.t = now();
    // Note: jet direction of a new opening (around the pipe circumference) drawn once from the ops RNG.
    if (r.hole > 0 && !r.dir) { const g = O.rng.next() * TAU, up = p.pos ? [-p.pos[0] / Math.hypot(p.pos[0], p.pos[2]), 0, -p.pos[2] / Math.hypot(p.pos[0], p.pos[2])] : [0, 1, 0]; r.dir = r3([up[0] * Math.cos(g), Math.sin(g), up[2] * Math.cos(g)]); }
    if (prev !== r.state) emit(id, prev, r.state, mech, p.pos);
    touch();
    return p.label + ': ' + r.state + (r.hole ? ' · leak area ' + (r.hole * 1e4).toFixed(2) + ' cm²' : '');
  }
  // Note: liquid leak mdot = Cd·A·√(2ρΔP) (Cd 0.62), fed from the inventory while the segment is open, from the trapped segment volume once isolated.
  function stepPipe(id, dt) {
    const p = PIPES[id], r = S.pipe[id];
    if (!r || !(r.hole > 0) || r.patched) { if (r) r.rate = 0; return false; }
    const M = MEDIUM[p.medium];
    const host = O.equip.alive(p.host);
    let dP = p.pKPa * 1000;
    const left = r.isolated ? r.trapped : invLeft(p.inv);
    if (left <= 0) { r.rate = 0; return false; }
    if (r.isolated) dP = Math.min(dP, 50e3);
    let kg = 0.62 * r.hole * Math.sqrt(2 * M.rho * dP) * dt;
    if (r.isolated) { kg = Math.min(kg, r.trapped * (M.rho / 1000)); r.trapped -= kg / (M.rho / 1000); }
    else kg = drainInv(p.inv, kg);
    r.rate = kg / dt;
    r.leaked += kg;
    const cid = compAt(p.pos);
    // Note: VAL-FLUIDS: the jet (exit speed, drag, landing) is re-traced whenever the driving pressure changes; the pool forms where the jet lands.
    if (!r.jet || Math.abs(r.jet.dP - dP) > 1) r.jet = jetPath(p, r, dP);
    if (M.gas) {
      // Note: VAL-FLUIDS: a saturated cryogen flashes to x = cL·(Tsat(P) − Tb)/hfg at the orifice (vapour at once); the liquid rest lands and boils as a pool.
      const F = FLUID[M.gas], x = clamp((F.cL * (tsat(F, p.pKPa + 101) - F.Tb)) / F.hfg, 0, 1);
      inject(cid, M.gas, kg * x);
      fogAdd(id, r.jet.land, kg * x, F, cid);
      addPool(r.jet.land, (kg * (1 - x)) / (F.rhoL / 1000), p.medium, id);
      frostNear(r.jet.land, id, kg, p.pos);
    } else addPool(r.jet.land, kg / (M.rho / 1000), p.medium, id);
    // Note: flow balance: the host controller sees supply minus delivery above 0.05 L/s; the automatic response closes the segment valves when they have supply.
    const lps = (r.rate / M.rho) * 1000;
    if (lps > 0.05 && host) {
      raise('pipeleak:' + id + ':' + Math.floor(r.t), 'E-LEK-1301', id, p.label + ': flow imbalance ' + O.fmtNum(lps) + ' L/s (leak)');
      // Note: VAL-FLUIDS: flow-balance detection time grows as the leak shrinks (≈ 5 s at ≥ 2 L/s, 5 s·2/q below; mass-balance leak detection, API RP 1130), then a 10 s valve stroke.
      if (!r.detAt) r.detAt = now();
      if (r.auto && !r.isolated && now() - r.detAt >= Math.min(600, 5 * Math.max(1, 2 / lps)) + 10) {
        const pw = pipePowered(id);
        if (r.valve === 'ok' && pw) { r.isolated = true; r.trapped = Math.min(r.trapped, p.segL); raise('pipeiso:' + id + ':' + Math.floor(r.t), 'E-LEK-1302', id, p.label + ': segment isolated automatically on leak detection'); touch(); }
        else raise('pipevlv:' + id + ':' + Math.floor(r.t), 'E-LEK-1308', id, p.label + ': isolation valves did not close (' + (r.valve !== 'ok' ? 'valve seized' : 'no supply') + ')');
      }
    }
    if (p.cryo && kg > 0) raise('cryo:' + id + ':' + Math.floor(r.t), 'E-LEK-1303', id, p.label + ': cryogenic release (' + p.medium.toUpperCase() + ')');
    return true;
  }
  const PPW = {};
  function pipePowered(id) { const h = PPW[id]; try { return h ? !!h.powered() : true; } catch (e) { return false; } }
  // ---------------------------------------------------------------- VAL-FLUIDS: jets, pools, drains, cold fog
  // Note: Cv 0.97 / Cc 0.64 sharp-edged orifice; drop drag Cd 0.47; minimum pool depth 5 mm on a smooth floor (TNO Yellow Book ch. 3); EN 1253 DN100 gully 1.4 L/s at 20 mm head, one per 100 m² of plant-room floor; loam infiltration 13 mm/h (USDA).
  const JET = { Cv: 0.97, Cc: 0.64, cdDrag: 0.47, hMin: 0.005, drainLps: 1.4, drainM2: 100, soilMmH: 13, fogTau: 90, fogHMin: 0.3 };
  const LRING = TAU * C.R_FLOOR;
  // Note: deck building containing p (local ds along the ring from its centre, w across its depth 0 facade … 1 back wall, height h above the floor).
  function deckOf(pos) {
    const rho = Math.hypot(pos[0], pos[2]);
    if (!(rho > C.R_FLOOR - 40) || rho > C.R_FLOOR + 1) return null;
    const s0 = (((Math.atan2(pos[2], pos[0]) % TAU) + TAU) % TAU) * C.R_FLOOR;
    for (const key of Object.keys(DECK)) {
      const b = DECK[key];
      const ds = ((((s0 - b.s + LRING / 2) % LRING) + LRING) % LRING) - LRING / 2, w = (b.side * pos[1] - YF) / b.D;
      if (Math.abs(ds) <= b.ls + 0.05 && w >= -0.02 && w <= 1.02) return { key, b, ds, w, h: C.R_FLOOR - rho, band: bandOf(b, w) };
    }
    return null;
  }
  // Note: interior bands mirrored from 30-ring deckWing(): front rooms 0–5.5 m and hallway 5.5–8 m under a 3.3 m ceiling, back hall 8 m–D under b.h − 0.6 m (room partitions along the ring are not mirrored).
  function bandOf(b, w) { const d = clamp(w, 0, 1) * b.D; return d < 5.5 ? { w0: 0, w1: 5.5 / b.D, hc: 3.3 } : d < 8 ? { w0: 5.5 / b.D, w1: 8 / b.D, hc: 3.3 } : { w0: 8 / b.D, w1: 1, hc: Math.max(3.3, b.h - 0.6) }; }
  const deckAt = (b, ds, w, h) => deckPt(b.s + ds, b.side * (YF + w * b.D), h);
  // Note: air density of the compartment (drag on the jet vanishes in a vented room); 1.05 kg/m³ when no compartment is known.
  function airRho(cid) { if (!cid) return 1.05; const P = trueKPa(cid); return Math.max(1e-4, (P * 1000) / (287 * compT(cid))); }
  // Note: jet path in the rotating frame (a = Ω²ρ − 2Ω×v, Ω = +ω·ŷ as in 08-physics, quadratic drop drag k|v|v, k = 0.75·Cd·ρair/(ρl·d), d = half the vena-contracta diameter) until it meets the floor, a wall or the ceiling of its building.
  function jetPath(p, r, dP) {
    const M = MEDIUM[p.medium], om = C.OMEGA;
    const v0 = JET.Cv * Math.sqrt((2 * Math.max(0, dP)) / M.rho);
    const dj = Math.sqrt((4 * JET.Cc * r.hole) / Math.PI), dEff = clamp(0.5 * dj, 5e-4, 0.03);
    const kq = (0.75 * JET.cdDrag * airRho(compAt(p.pos))) / (M.rho * dEff);
    const garden = p.sector === 'garden', floorRho = garden ? C.GARDEN_RHO0 : C.R_FLOOR;
    const home = garden ? null : deckOf(p.pos);
    const d = r.dir || [0, -1, 0];
    let x = p.pos[0], y = p.pos[1], z = p.pos[2], vx = d[0] * v0, vy = d[1] * v0, vz = d[2] * v0, t = 0, hit = 'floor', loc = home;
    const h = 0.004;
    for (; t < 10; t += h) {
      const sp = Math.hypot(vx, vy, vz);
      vx += (om * om * x - 2 * om * vz - kq * sp * vx) * h; vy += -kq * sp * vy * h; vz += (om * om * z + 2 * om * vx - kq * sp * vz) * h;
      x += vx * h; y += vy * h; z += vz * h;
      if (Math.hypot(x, z) >= floorRho) break;
      if (home) {
        const b = home.b, rr = Math.hypot(x, z), s0 = (((Math.atan2(z, x) % TAU) + TAU) % TAU) * C.R_FLOOR;
        const ds = ((((s0 - b.s + LRING / 2) % LRING) + LRING) % LRING) - LRING / 2, w = (b.side * y - YF) / b.D, hh = C.R_FLOOR - rr;
        loc = { b, ds, w, h: hh };
        const bd = home.band;
        if (hh > bd.hc - 0.05) { hit = 'ceiling'; break; }
        if (Math.abs(ds) > b.ls - 0.1 || w < bd.w0 + 0.005 || w > bd.w1 - 0.005) { hit = 'wall'; break; }
      }
    }
    const hitPos = r3([x, y, z]);
    let land;
    // Note: drip = where water running off a wall/ceiling hit falls from (0.3 m clear of the surfaces).
    let drip = null;
    if (home && loc) {
      const bd = home.band, m = 0.3 / loc.b.D, dsC = clamp(loc.ds, -loc.b.ls + 0.3, loc.b.ls - 0.3), wC = clamp(loc.w, bd.w0 + m, bd.w1 - m);
      land = r3(deckAt(loc.b, clamp(loc.ds, -loc.b.ls + 0.2, loc.b.ls - 0.2), clamp(loc.w, bd.w0 + 0.01, bd.w1 - 0.01), 0.02));
      if (hit !== 'floor') drip = r3(deckAt(loc.b, dsC, wC, clamp(loc.h, 0.3, bd.hc - 0.15)));
    }
    else { const f = (floorRho - 0.02) / (Math.hypot(x, z) || 1); land = r3([x * f, y, z * f]); }
    return { dP, v0: +v0.toFixed(2), kq: +kq.toFixed(4), dEff: +dEff.toFixed(4), tHit: +t.toFixed(3), hit, hitPos, land, drip, spread: r.state === 'ruptured' ? 0.3 : 0.06 };
  }
  function addPool(pos, L, medium, src) {
    if (!(L > 0)) return;
    let pool = S.pools.find((q) => q.src === src);
    if (!pool) { pool = { id: 'pool.' + (++S.seq), pos: r3(pos), L: 0, medium, src, comp: compAt(pos), sump: 0, t: now(), A: 0 }; S.pools.push(pool); }
    pool.L += L;
    if (!(pool.A > 0)) pool.A = Math.min(1, pool.L / 1000 / JET.hMin);
    touch();
  }
  // Note: VAL-FLUIDS: liquid pools spread as a gravity current dR/dt = √(2gh) until 5 mm deep, bounded by the building walls; deck floor drains return water to the grey-water tank (coolant to the containment sump); garden soil absorbs it.
  function poolRoom(q) { if (q.room === undefined) { const k = deckOf(q.pos); q.room = k ? k.key : null; } return q.room ? DECK[q.room] : null; }
  // Note: floor area of the interior band holding q (building length 2·ls × band depth).
  function bandArea(q) { const b = poolRoom(q); if (!b) return 4e4; const k = deckOf(q.pos); return k ? 2 * b.ls * (k.band.w1 - k.band.w0) * b.D : 2 * b.ls * b.D; }
  function spreadPools(dt) {
    let any = false;
    for (const q of S.pools) {
      if (!(q.L > 0) || Object.values(FLUID).some((f) => f.medium === q.medium)) continue;
      any = true;
      if (!(q.A > 0)) q.A = Math.min(1, q.L / 1000 / JET.hMin);
      const b = poolRoom(q), Amax = bandArea(q), V = q.L / 1000, rho = Math.hypot(q.pos[0], q.pos[2]), g = C.OMEGA * C.OMEGA * rho;
      const h = V / q.A, R = Math.sqrt(q.A / Math.PI);
      if (h > JET.hMin) q.A = Math.min(Amax, q.A + 2 * Math.PI * R * Math.sqrt(2 * g * h) * dt, V / JET.hMin);
      else q.A = Math.max(Math.min(q.A, V / (0.5 * JET.hMin)), 0.01);
      const hNow = V / q.A;
      let out = 0;
      if (q.medium === 'water' || q.medium === 'coolant') {
        if (b) out = JET.drainLps * (q.A / JET.drainM2) * Math.sqrt(Math.min(1, hNow / 0.02)) * dt;
        else if (/garden/.test(String(q.comp || '')) || q.src === 'pipe.water.garden_main') out = ((JET.soilMmH / 3600) * q.A) * dt;
      }
      out = Math.min(out, q.L);
      if (out > 0) {
        q.L -= out; q.drained = fin(q.drained, 0) + out;
        let back = 0;
        if (q.medium === 'water' && O.water && typeof O.water.returnTo === 'function') { try { back = fin(O.water.returnTo(b ? 'water.grey' : 'soil', out, 'damage'), 0); } catch (e) { back = 0; } }
        q.sump += out - back;
      }
      touch();
    }
    return any;
  }
  // Note: VAL-FLUIDS: pool footprint for the views: circle, or an ellipse along the building where the walls stop it (centre moved inside the walls).
  function poolShape(q) {
    const A = Math.max(0.01, fin(q.A, q.L / 10)), R = Math.sqrt(A / Math.PI);
    const b = poolRoom(q);
    if (!b) return { pos: q.pos, a: R, c: R, axis: null };
    const k = deckOf(q.pos);
    if (!k) return { pos: q.pos, a: R, c: R, axis: null };
    const bd = k.band, hw = ((bd.w1 - bd.w0) * b.D) / 2;
    const c = Math.min(R, hw), a = Math.min(A / (Math.PI * c), b.ls);
    const w = clamp(k.w, bd.w0 + c / b.D, bd.w1 - c / b.D), ds = clamp(k.ds, -b.ls + a, b.ls - a);
    const th = (b.s + ds) / C.R_FLOOR;
    return { pos: r3(deckAt(b, ds, w, 0.02)), a, c, axis: r3([-Math.sin(th), 0, Math.cos(th)]) };
  }
  // Note: VAL-FLUIDS: cold vapour fogs the humid cabin air until mixed above its dew point: air/cryogen mass ratio cp,g·(Td − Tb)/(cp,a·(Ta − Td)), 0.6 for the latent heat released; the fog slumps as a gravity current (0.7·√(g′h), g′ = g·(Ta − Td)/Ta) and clears with τ 90 s.
  const CPG = { o2: 920, n2: 1040, co2: 850, h2: 14300 };
  function fogAdd(src, pos, kg, F, cid) {
    if (!(kg > 0)) return;
    const P = O.plant && O.plant.pp ? fin(O.plant.pp(cid, 3), 1.2) : 1.2, Ta = compT(cid);
    const lp = Math.log(Math.max(1e-3, P) / 0.61094), Td = 273.15 + (243.04 * lp) / (17.625 - lp);
    if (!(Ta - Td > 0.5)) return;
    const gas = Object.keys(FLUID).find((k) => FLUID[k] === F);
    const ratio = (0.6 * (CPG[gas] || 1000) * Math.max(0, Td - F.Tb)) / (1005 * (Ta - Td));
    S.fogs = S.fogs || {};
    const f = S.fogs[src] || (S.fogs[src] = { pos: r3(pos), V: 0, A: 1, cid, t: now(), dT: Ta - Td, Ta });
    f.V += (kg * (1 + ratio)) / 1.2; f.tl = now(); f.dT = Ta - Td; f.Ta = Ta;
  }
  function stepFog(dt) {
    let any = false;
    // Note: boiling cryogenic pools feed the fog of their source.
    for (const q of S.pools) if (q.L > 0 && q.rate > 0) { const F = Object.values(FLUID).find((x) => x.medium === q.medium); if (F) fogAdd(q.src, q.pos, q.rate * dt, F, q.comp); }
    if (!S.fogs) return false;
    for (const [k, f] of Object.entries(S.fogs)) {
      any = true;
      f.V *= Math.exp(-dt / JET.fogTau);
      if (f.V < 0.5) { delete S.fogs[k]; touch(); continue; }
      const Amax = bandArea(f), g = C.OMEGA * C.OMEGA * Math.hypot(f.pos[0], f.pos[2]);
      const h = f.V / f.A, R = Math.sqrt(f.A / Math.PI);
      if (h > JET.fogHMin) f.A = Math.min(Amax, f.A + 2 * Math.PI * R * 0.7 * Math.sqrt((g * f.dT * h) / f.Ta) * dt);
      else f.A = Math.max(1, f.V / JET.fogHMin);
      touch();
    }
    return any;
  }
  // Note: VAL-FLUIDS: frost rime where the cryogen lands (floor, grows with the boiling pool) and on the leaking line itself (along the pipe, √t); it thaws ~20 min after the cold stops.
  function frostNear(pos, src, kg, pipePos) {
    const o = S.own['frost:' + src] || (S.own['frost:' + src] = { state: 'frost', marks: [{ pos: r3(pos), normal: [0, 0, 0], kind: 'frost', size: 0.3, t: now() }], frost: true });
    o.marks[0].size = Math.max(o.marks[0].size, clamp(0.3 + Math.sqrt(fin(o.kg, 0) + kg) * 0.02, 0.3, 6));
    o.kg = fin(o.kg, 0) + kg;
    o.tl = now();
    if (pipePos) {
      const rho = Math.hypot(pipePos[0], pipePos[2]) || 1, th = Math.atan2(pipePos[2], pipePos[0]);
      if (!o.marks[1]) o.marks[1] = { pos: r3(pipePos), normal: r3([-pipePos[0] / rho, 0, -pipePos[2] / rho]), axis: r3([-Math.sin(th), 0, Math.cos(th)]), kind: 'frost', size: 0.3, t: now() };
      o.marks[1].size = +clamp(0.3 + 0.08 * Math.sqrt(Math.max(0, now() - o.marks[1].t)), 0.3, 2.5).toFixed(2);
    }
    touch();
  }
  function stepFrost(dt) {
    let any = false;
    for (const [k, o] of Object.entries(S.own)) {
      if (!o.frost || !o.marks) continue;
      const cold = S.pools.some((q) => q.src === k.slice(6) && q.L > 0);
      if (cold) { o.tl = now(); any = true; continue; }
      const age = now() - fin(o.tl, now());
      if (age < 60) { any = true; continue; }
      o.thaw = clamp((age - 60) / 1200, 0, 1);
      if (!o.size0) o.size0 = o.marks.map((m) => m.size);
      o.marks.forEach((m, i) => { m.size = +Math.max(0.05, o.size0[i] * (1 - o.thaw)).toFixed(2); });
      if (o.thaw >= 1) { delete S.own[k]; touch(); continue; }
      any = true;
      touch();
    }
    return any;
  }
  function stepFluids(dt) { let a = spreadPools(dt); if (stepFog(dt)) a = true; if (stepFrost(dt)) a = true; return a; }
  // Note: pipe geometry for the views (run along the ring through the model position).
  function pipeGeo(id) { const p = PIPES[id]; if (!p) return null; const th = Math.atan2(p.pos[2], p.pos[0]); return { pos: p.pos, axis: r3([-Math.sin(th), 0, Math.cos(th)]), dMm: p.dMm, lenM: 8 }; }

  // ================================================================ vessels
  function vesRec(id) {
    const v = VESSELS[id];
    return S.ves[id] || (S.ves[id] = { T: v.T0, fill: v.fill, relief: v.relief.map(() => 'ok'), ice: 0, vent: false, state: 'intact', lift: false, vented: 0, burst: false, extHeat: {}, t: now(), shell: 1 });
  }
  const VPW = {};
  const vesPowered = (id) => { const h = VPW[id]; try { return h ? !!h.powered() : true; } catch (e) { return false; } };
  function vesP(id) { const v = VESSELS[id], r = S.ves[id]; return r ? (r.burst ? 0 : vesPress(v, r)) : psat(FLUID[v.fluid], v.T0); }
  // Note: one second of vessel physics: heat leak + fire/external heat − cooler, saturation pressure, relief lift (vent), icing, manual vent, burst.
  function stepVessel(id, dt) {
    const v = VESSELS[id], F = FLUID[v.fluid];
    const r = S.ves[id];
    const pw = vesPowered(id);
    const ext = Object.values((r && r.extHeat) || {}).reduce((a, b) => a + b, 0);
    const coolOn = pw && (!r || r.shell > 0.5);
    if (!r && coolOn && ext <= 0) return false;
    const rr = vesRec(id);
    if (rr.burst) return false;
    const mL = Math.max(1, rr.fill * v.V * F.rhoL);
    const Q = v.leakW + ext * 1000 - (coolOn ? v.coolW : 0);
    rr.T = Math.max(coolOn ? Math.min(rr.T, v.T0) : 0, rr.T + (Q * dt) / (mL * F.cL));
    if (coolOn && rr.T < v.T0 && ext <= 0) rr.T = v.T0;
    if (!coolOn || ext > 0 || rr.T > v.T0 + 1e-6) rr.T = Math.max(rr.T, Math.min(rr.T, rr.T));
    let P = vesPress(v, rr);
    // Note: relief valves lift at their set pressure and vent the boil-off; any working valve relieves.
    const okRelief = v.relief.findIndex((set, i) => rr.relief[i] === 'ok');
    const wasLift = rr.lift;
    const vented0 = rr.vented;
    rr.lift = false;
    const ventTo = (setKPa) => {
      const Tset = tsat(F, setKPa);
      if (rr.T <= Tset) return 0;
      const m = Math.min(mL * 0.5, (mL * F.cL * (rr.T - Tset)) / hfgAt(F, Tset));
      rr.T = Tset;
      rr.fill = Math.max(0, rr.fill - m / (v.V * F.rhoL));
      rr.vented += m;
      if (v.vent === 'room') inject(v.comp || compAt(v.pos), F.medium === 'lox' ? 'o2' : F.medium === 'ln2' ? 'n2' : F.medium === 'co2' ? 'co2' : 'h2', m);
      return m;
    };
    if (okRelief >= 0 && P > v.relief[okRelief]) {
      // Note: a liquid-full vessel relieves liquid (it flashes in the vent line) until the ullage reopens.
      const lf = liqFrac(v, rr);
      if (lf > 1) { const m = (rr.fill - rr.fill / lf) * v.V * F.rhoL; rr.fill /= lf; rr.vented += m; if (v.vent === 'room') inject(v.comp || compAt(v.pos), F.medium === 'lox' ? 'o2' : F.medium === 'ln2' ? 'n2' : F.medium === 'co2' ? 'co2' : 'h2', m); }
      ventTo(v.relief[okRelief]);
      rr.lift = true;
      if (!wasLift) raise('lift:' + id + ':' + Math.floor(now() / 3600), 'E-LEK-1304', id, v.label + ': relief valve lifting at ' + v.relief[okRelief] + ' kPa (boil-off venting ' + (v.vent === 'room' ? 'into the room' : 'overboard') + ')');
      // Note: cryogenic vent stacks ice shut while lifting without their heater supply.
      if (!pw && F.Tb < 200) { rr.ice += dt; if (rr.ice >= ICE_S) { rr.relief[okRelief] = 'iced'; rr.ice = 0; raise('ice:' + id + ':' + okRelief, 'E-LEK-1305', id, v.label + ': relief valve ' + (okRelief + 1) + ' stopped relieving (vent stack iced; heater unpowered)'); } }
    }
    if (rr.vent && pw) { if (ventTo(Math.max(150, psat(F, F.Tb) * 1.2)) > 0) rr.lift = true; }
    rr.ventRate = (rr.vented - vented0) / dt;
    P = vesPress(v, rr);
    if (P > v.mawp * 1.05) raise('mawp:' + id + ':' + Math.floor(now() / 1800), 'E-LEK-1305', id, v.label + ': pressure ' + Math.round(P) + ' kPa above MAWP ' + v.mawp + ' kPa (relief ' + rr.relief.join('/') + ')');
    if (P >= v.burst * rr.shell) { burst(id, P); return false; }
    if (rr.lift !== wasLift) touch();
    // Note: stays active while not at its held state.
    return !(coolOn && ext <= 0 && rr.T <= v.T0 + 1e-6 && !rr.vent);
  }
  // Note: blast: TNT-equivalent W = E/4.184 MJ; side-on overpressure by the Kinney–Graham fit.
  function overpressure(r, W) {
    if (!(W > 0)) return 0;
    const Z = Math.max(0.05, r) / Math.cbrt(W);
    const a = 1 + (Z / 4.5) ** 2, b = Math.sqrt((1 + (Z / 0.048) ** 2) * (1 + (Z / 0.32) ** 2) * (1 + (Z / 1.35) ** 2));
    return (101.3 * 808 * a) / b;
  }
  function blastRange(W, kPa) { let r = 0.5; while (r < 2000 && overpressure(r, W) > kPa) r *= 1.2; return r; }
  // Note: fragment flight from a deck vessel: straight line to the first wall or ceiling of its room (floor strikes ricochet), then drops there; returns rest point and path length.
  function fragPath(v, dirL) {
    const b = DECK[ROOM_KEY[v.room]];
    const th0 = Math.atan2(v.pos[2], v.pos[0]), s0 = th0 * C.R_FLOOR, y0 = v.pos[1], h0 = C.R_FLOOR - Math.hypot(v.pos[0], v.pos[2]);
    let [ds, dy, dh] = dirL;
    if (dh < 0) dh = -dh * 0.3; // Note: floor strike: the piece skips off the deck and keeps most of its horizontal path.
    const hz = Math.hypot(ds, dy) || 1e-6;
    let L = 40;
    if (b) {
      const sc = wrapPi(b.s / C.R_FLOOR - th0) * C.R_FLOOR + s0, y1 = b.side * YF, y2 = b.side * (YF + b.D);
      const lim = (p, d, lo, hi) => (d > 1e-9 ? (hi - p) / d : d < -1e-9 ? (lo - p) / d : 1e9);
      L = Math.min(lim(s0, ds / hz, sc - b.ls, sc + b.ls), lim(y0, dy / hz, Math.min(y1, y2), Math.max(y1, y2)), dh > 1e-6 ? ((b.h - h0) / dh) * hz : 1e9);
      L = Math.max(0.5, L - 0.4);
    }
    // Note: with the world's collision walls loaded (browser), the piece stops at the first wall box it meets, so it rests where the rendered walls are.
    const ph = H.phys && typeof H.phys.obstaclesNear === 'function' ? H.phys : null;
    if (ph && v.sector !== 'spindle') {
      for (let x = 0.5; x < L; x += 0.5) {
        const sx = s0 + (ds / hz) * x, yx = y0 + (dy / hz) * x, hx = Math.min(b ? b.h : 12, h0 + (dh / hz) * x), th = sx / C.R_FLOOR;
        let hit = false;
        for (const it of ph.obstaclesNear('ring', sx, yx, 0.3)) {
          if (it.tag === 'ops-dmgfx' || !(it.hMax > hx - (Number.isFinite(it.rho0) ? C.R_FLOOR - it.rho0 : 0))) continue;
          const ax = wrapPi(th - (it.theta !== undefined ? it.theta : it.s / C.R_FLOOR)) * C.R_FLOOR, ay = yx - it.y;
          if (it.type === 'box') { const lx = ax * it.ca + ay * it.sa, ly = -ax * it.sa + ay * it.ca; hit = Math.abs(lx) <= it.hw && Math.abs(ly) <= it.hd; } else hit = Math.hypot(ax, ay) <= it.r;
          if (hit) break;
        }
        if (hit) { L = Math.max(0.5, x - 0.5); break; }
      }
    }
    const s = s0 + (ds / hz) * L, y = y0 + (dy / hz) * L;
    return { rest: v.sector === 'spindle' ? [v.pos[0] + (ds / hz) * L, v.pos[1] + dh * L, v.pos[2] + (dy / hz) * L] : deckPt(s, y, 0.05), L };
  }
  function burst(id, P) {
    const v = VESSELS[id], F = FLUID[v.fluid], r = vesRec(id);
    const mL = r.fill * v.V * F.rhoL, T1 = r.T, lf = liqFrac(v, r);
    // Note: expansion energy (CCPS 2010 §7, Prugh 1991): isentropic flash work of the superheated liquid w = cL(T1−Tb) − x·(hfg − P0·Δv), x = cL·ln(T1/Tb)·Tb/hfg, plus Brode's (P−P0)V/(γ−1) on the vapour ullage.
    const xIs = clamp((F.cL * Math.log(Math.max(1, T1 / F.Tb)) * F.Tb) / F.hfg, 0, 1);
    const ufg = F.hfg - 101325 * ((8.314 * F.Tb) / (101325 * F.M) - 1 / F.rhoL);
    const w = Math.max(0, F.cL * (T1 - F.Tb) - xIs * ufg);
    const Vull = Math.max(0, v.V * (1 - lf));
    const E = mL * w + ((P - 101.3) * 1000 * Vull) / (F.g - 1);
    // Note: TNT equivalence with half the expansion energy to the blast and ×2 surface-burst reflection (CCPS 2010), i.e. W = E / 4.184 MJ.
    const W = E / 4.184e6;
    // Note: adiabatic flash x = cL(T1−Tb)/hfg; about twice the flash mass stays airborne as spray, the rest rains out as a boiling pool (CCPS rainout rule).
    const xFl = clamp((F.cL * Math.max(0, T1 - F.Tb)) / F.hfg, 0, 1), airKg = mL * Math.min(1, 2 * xFl), poolKg = mL - airKg;
    // Note: ductile (austenitic) cryogenic vessels tear into 2–4 shell pieces plus a few fittings (Holden & Reeves 1985; CCPS 2010 §6); 20–40 % of E becomes fragment kinetic energy (Baker et al. 1983), one speed for all pieces.
    const rnd = () => O.rng.next();
    const nMaj = 2 + Math.floor(3 * rnd()), nFit = 3 + Math.floor(4 * rnd()), fKE = 0.2 + 0.2 * rnd();
    const v0 = Math.min(400, Math.sqrt((2 * fKE * E) / v.shellKg));
    const wts = Array.from({ length: nMaj }, () => 0.4 + rnd()), wsum = wts.reduce((a, b) => a + b, 0);
    const th0 = Math.atan2(v.pos[2], v.pos[0]), Tg = [-Math.sin(th0), 0, Math.cos(th0)], Up = [-Math.cos(th0), 0, -Math.sin(th0)];
    const frags = [];
    for (let i = 0; i < nMaj + nFit; i++) {
      const kg = i < nMaj ? (0.9 * v.shellKg * wts[i]) / wsum : (0.1 * v.shellKg) / nFit;
      const u = 2 * rnd() - 1, ph = rnd() * TAU, c = Math.sqrt(1 - u * u);
      const dl = [c * Math.cos(ph), c * Math.sin(ph), u];
      const fp = v.sector === 'spindle' ? { rest: [v.pos[0] + dl[0] * 40, v.pos[1] + dl[2] * 40, v.pos[2] + dl[1] * 40], L: 40 } : fragPath(v, dl);
      const dw = v.sector === 'spindle' ? [dl[0], dl[2], dl[1]] : [0, 1, 2].map((k) => dl[0] * Tg[k] + dl[1] * (k === 1 ? 1 : 0) + Math.abs(dl[2]) * (dl[2] < 0 ? 0.3 : 1) * Up[k]);
      const dn = Math.hypot(dw[0], dw[1], dw[2]) || 1;
      // Note: a shell piece is a 6 mm plate (extent √(m/(ρt))); fittings are compact.
      const size = i < nMaj ? clamp(Math.sqrt(kg / (7900 * 0.006)), 0.3, 2.5) : clamp(Math.cbrt(kg / 7800) * 1.6, 0.1, 0.5);
      frags.push({ kg: +kg.toFixed(1), v: +v0.toFixed(1), dir: r3(dw.map((x) => x / dn)), rest: r3(fp.rest), L: +fp.L.toFixed(1), size: +size.toFixed(2), shell: i < nMaj });
    }
    const nF = frags.length;
    // Note: drag length ~100 m for a tumbling plate; kinetic energy left after d metres.
    const eFrag = (f, d) => 0.5 * f.kg * (f.v * Math.exp(-d / 100)) ** 2;
    // Note: fragment strikes are geometric: a piece hits what lies within its path's angular radius √(A/π)/d before it stops.
    const hitsOn = (p, A) => {
      const d = Math.max(0.5, dist(p, v.pos)), u = [(p[0] - v.pos[0]) / d, (p[1] - v.pos[1]) / d, (p[2] - v.pos[2]) / d], a = Math.atan(Math.sqrt(A / Math.PI) / d);
      let e = 0, n = 0;
      for (const f of frags) { if (f.L + 1 < d) continue; const cz = f.dir[0] * u[0] + f.dir[1] * u[1] + f.dir[2] * u[2]; if (Math.acos(clamp(cz, -1, 1)) <= a) { e += eFrag(f, d); n++; } }
      return { e, n, d };
    };
    r.burst = true; r.state = 'burst'; r.fill = 0; r.relief = r.relief.map(() => 'destroyed');
    const cid = v.comp || compAt(v.pos);
    const gas = F.medium === 'lox' ? 'o2' : F.medium === 'ln2' ? 'n2' : F.medium === 'co2' ? 'co2' : 'h2';
    const floorPt = v.sector === 'spindle' ? v.pos : deckPt(Math.atan2(v.pos[2], v.pos[0]) * C.R_FLOOR, v.pos[1], 0.02);
    if (v.vent === 'room') { inject(cid, gas, airKg); if (poolKg > 1) addPool(floorPt, poolKg / (F.rhoL / 1000), F.medium, id); frostNear(floorPt, id, mL); }
    emit(id, 'intact', 'burst', 'overpressure', v.pos, { energyJ: E, tntKg: W, fragments: nF, frags, fragV: v0, airKg: Math.round(airKg), poolKg: Math.round(poolKg), medium: F.medium });
    O.diag.raise({ code: 'E-LEK-1306', device: id, detail: v.label + ' ruptured at ' + Math.round(P) + ' kPa' + (lf > 0.999 ? ' (liquid-full)' : '') + ': expansion energy ' + O.fmtNum(E / 1e6) + ' MJ (' + O.fmtNum(W) + ' kg TNT eq.), ' + nMaj + ' shell pieces and ' + nFit + ' fittings at about ' + Math.round(v0) + ' m/s' });
    const effects = [];
    const rMax = Math.max(60, blastRange(W, 5));
    // Note: my targets with positions: vessels, pipes, windows; glass cells by blast.
    for (const t of TG.values()) {
      if (t.id === id || !t.pos) continue;
      if (t.cls === 'glass') { if (t.geo.near && (dist(t.pos, v.pos) < rMax + 80)) blastGlass(t, v.pos, W); continue; }
      const d = dist(t.pos, v.pos);
      if (d > rMax) continue;
      const h = hitsOn(t.pos, t.cls === 'vessel' ? VESSELS[t.id].area / 4 : 1);
      if (t.cls === 'pipe') { const eff = (h.n ? hitPipe(t.id, h.e, 'burst-fragment') : null) || hitPipe(t.id, 0, 'overpressure', { kPa: overpressure(d, W) }); if (eff) effects.push(eff); }
      if (t.cls === 'vessel' && h.n) { const eff = hitVessel(t.id, h.e, 'burst-fragment'); if (eff) effects.push(eff); }
    }
    // Note: owner equipment by room anchor.
    for (const e of O.equip.list()) {
      if (TG.has(e.id)) continue;
      const p = equipPos(e.id);
      if (!p) continue;
      const d = Math.max(3, dist(p, v.pos));
      if (d > rMax) continue;
      const h = hitsOn(p, 1.5), kpa = overpressure(d, W);
      const E1 = h.e + (kpa > 20 ? (kpa / 200) * INTERIOR_HARD_J : 0);
      if (E1 <= 0) continue;
      const eff = ownerDamage(e.id, E1, h.n ? 'burst-fragment' : 'overpressure', { detail: 'rupture of ' + id });
      if (eff) effects.push(e.id + ': ' + eff);
    }
    // Note: gate leaves within range deform (jam) above ~50 kPa or on fragment strikes.
    for (let g = 0; g < C.GATE_THETA.length; g++) for (let di = 0; di < 3; di++) {
      const gp = deckPt(C.GATE_THETA[g] * C.R_FLOOR, [-45, 0, 45][di], 2);
      const d = dist(gp, v.pos);
      if (d > rMax) continue;
      const kpa = overpressure(d, W), h = hitsOn(gp, 12);
      const E1 = h.e + (kpa > 50 ? 5e3 * (kpa / 50) : 0);
      const bid = `bnd.gate_${H.C.GATE_TAGS[g]}_door_${di}`;
      if (E1 > 0 && O.equip.get(bid)) { const eff = ownerDamage(bid, E1, 'burst-fragment', { severity: Math.min(1.5, E1 / 5e3) }); if (eff) effects.push(bid + ': ' + eff); }
    }
    // Note: PENETRATE: pieces are followed to their room's walls and glazing; one that perforates flies on and its continuation leaves the debris.
    penBurst(id, v, frags);
    // Note: every piece comes to rest where its path ended (room wall or ceiling drop point).
    for (const f of frags) if (!f.through) addDebris(f.rest, f.size, f.shell ? 'metal-shell' : 'metal-fragment', id);
    // Note: a physical (non-combustion) burst leaves no soot: the torn stub, and frost where the liquid rained out.
    (trec(id).marks).push({ pos: r3(v.pos), normal: [0, 0, 0], kind: 'hole', size: Math.cbrt(v.V), t: now() });
    trec(id).state = 'burst';
    // Note: the person: blast overpressure at their distance plus any fragment whose path crosses their 0.7 m² silhouette.
    const pp = playerPos();
    if (pp) {
      const h = hitsOn(pp, 0.7), kpa = overpressure(h.d, W);
      let harm = 0;
      if (h.n && h.e >= 10) harm += fragHarm(h.e);
      // Note: VAL-INTEGRATOR: primary blast by Bowen/Baker (long-duration pulse, conservative in a room): eardrum rupture 35 kPa (50 % at ~100), lung damage from ~100, lethality 1 % at ~250, 50 % at ~350, ~99 % at 450 kPa.
      if (kpa > 15) harm += blastHarm(kpa);
      if (harm > 0) { injure(Math.min(100, harm), 'blunt trauma from the rupture of ' + v.label, 'blunt'); effects.push('person at ' + Math.round(h.d) + ' m: ' + Math.round(Math.min(100, harm)) + ' health points (' + O.fmtNum(kpa) + ' kPa, ' + h.n + ' fragment hits of ' + O.fmtNum(h.e) + ' J)'); }
    }
    monitorBlast(v, W);
    ACTIVE = true;
    touch();
    return effects;
  }
  function hitVessel(id, e, mech, info) {
    const v = VESSELS[id], r = vesRec(id);
    if (r.burst) return null;
    const prev = r.state;
    if (mech === 'jam') { const i = r.relief.findIndex((x) => x === 'ok'); if (i >= 0) r.relief[i] = 'seized'; r.state = WORSE(r.state, 'jammed'); emit(id, prev, r.state, mech, v.pos); touch(); return v.label + ': relief valve ' + (i + 1) + ' seized'; }
    if (mech === 'heat' || mech === 'fire') { return null; }
    // Note: fragment/blunt loads: ≥ 2 kJ bends the relief valve (seized), ≥ 30 kJ dents the vacuum jacket (insulation lost: heat leak ×20), ≥ 400 kJ perforates the inner vessel (leak).
    if (e >= 2e3) { const i = r.relief.findIndex((x) => x === 'ok'); if (i >= 0 && e < 3e4) r.relief[i] = 'seized'; r.state = WORSE(r.state, 'dented'); }
    if (e >= 3e4) { r.jacket = true; r.shell = Math.min(r.shell, 0.8); r.extHeat.jacket = (v.leakW * 19) / 1000; }
    if (e >= 4e5) { r.shell = 0.5; r.state = 'punctured'; }
    if (prev === r.state && e < 2e3) return null;
    emit(id, prev, r.state, mech, v.pos);
    touch();
    return v.label + ': ' + r.state + ' (relief ' + r.relief.join('/') + ')';
  }

  // ================================================================ apply (public entry)
  // Note: hit = {mechanism, energyJ, pos, dir, source, t, …}; FLIGHT's (severity, hit) form arrives through the entity endpoints.
  function endpoint(id, sev, hit) {
    const h = Object.assign({}, hit || (sev && typeof sev === 'object' ? sev : {}));
    const mech = h.kind === 'thermal' || h.mechanism === 'heat' ? 'heat' : h.kind === 'debris' ? 'hypervelocity' : h.mechanism === 'dose' ? 'dose' : h.mechanism || 'hypervelocity';
    h.mechanism = mech;
    if (!Number.isFinite(h.energyJ)) h.energyJ = +sev * 1e4;
    const r = apply(id, h);
    return { effect: r.effects.join('; ') || null, destroyed: r.state === 'destroyed' || r.state === 'shattered' || r.state === 'burst' };
  }
  function apply(targetId, hit) {
    const outer = CUR;
    CUR = hit || {};
    try { return applyIn(targetId, hit || {}); } finally { CUR = outer; }
  }
  // Note: lift buffer strike: oil buffers absorb up to their rating (EN 81-20 sizing, taken as 60 kJ per cab); 30 % of the excess reaches the floor glass through the cab frame.
  const CAB_BUFFER_J = 6e4;
  function applyIn(targetId, hit) {
    let id = ALIAS[targetId] || targetId;
    const mech = hit.mechanism || 'blunt';
    let e = fin(hit.energyJ, 0);
    const effects = [];
    let eff = null;
    if (/^lift\.cab_/.test(targetId) && mech === 'blunt') {
      const ex = Math.max(0, e - CAB_BUFFER_J);
      const o = S.own[targetId] || (S.own[targetId] = { state: 'intact', marks: [] });
      const prev = o.state;
      if (e > 0.3 * CAB_BUFFER_J) o.state = WORSE(o.state, ex > 0 ? 'dented' : 'scratched');
      emit(targetId, prev, o.state, mech, TG.get(id) && TG.get(id).pos, { anchor: targetId });
      effects.push(targetId + ': buffer strike ' + O.fmtNum(e / 1000) + ' kJ' + (ex > 0 ? ', ' + O.fmtNum(ex / 1000) + ' kJ beyond the buffer rating' : ' within the buffer rating'));
      if (!(ex > 0)) return { state: stateOf(targetId).state, effects };
      e = 0.3 * ex;
      hit = Object.assign({}, hit, { energyJ: e, radiusM: 4 });
    }
    const t = TG.get(id);
    if (mech === 'blunt' && hit.machinery) {
      const sec = t && typeof t.sector === 'number' ? t.sector : secOfPos(hit.pos || equipPos(id));
      const mid = sec !== null ? 'structure.monitor_s' + (sec + 1) : null;
      if (mid && monPowered(mid) && e >= 50) O.diag.raise({ code: 'E-STR-1104', device: mid, detail: (hit.source || 'machinery') + ' struck ' + ((t && t.label) || id) + ' · ' + O.fmtNum(e / 1000) + ' kJ' });
    }
    if (!t && (MON[id] !== undefined || /^structure\.gantry_s\d$/.test(id))) return ownEquipDamage(id, e, mech, hit);
    if (!t && /^glass\.vault\.s\d$/.test(id)) return { state: stateOf(id).state, effects: ['glazing group ' + id + ': damage lands on its chunks (glass.vault.cNN)'] };
    if (!t) {
      eff = ownerDamage(id, e, mech, hit);
      if (eff) effects.push(eff);
      return { state: stateOf(id).state, effects };
    }
    if (mech === 'dose') return { state: stateOf(id).state, effects };
    if (t.cls === 'glass') {
      if (mech === 'hypervelocity' && hit.footprint && t.geo.cellsIn) eff = hitGlassHV(t, hit);
      else if (mech === 'hypervelocity' && hit.pos && t.geo.near) eff = hitGlassHVAt(t, hit);
      else if (mech === 'heat' && hit.footprint && t.geo.cellsIn) eff = thermalGlassSpot(t, hit);
      else if (mech === 'thermal-shock' || mech === 'fire' || mech === 'heat') eff = thermalGlass(t, fin(hit.fluxWm2, fin(hit.qKW, 0) * 1000), fin(hit.durationS, 600), hit.pos || t.pos, fin(hit.radiusM, 2), 'thermal-shock', mech === 'fire' ? 'ir' : hit.spectrum);
      else if (mech === 'cryo') eff = thermalGlass(t, fin(hit.deltaT, 180), 60, hit.pos || t.pos, fin(hit.radiusM, 1.5), 'cryo');
      else if (mech === 'overpressure') { blastGlass(t, hit.pos || t.pos, fin(hit.tntKg, e / 4.184e6)); eff = summary(t); }
      else eff = hitGlassLocal(t, e, hit.pos, mech, hit.radiusM);
    } else if (t.cls === 'hull') {
      if (mech === 'hypervelocity' && hit.footprint) eff = t.geo.kind === 'hub' ? hitHubHV(t, hit) : hitHullHV(t, hit);
      else if (mech === 'heat') eff = 'hull skin heated, no structural effect';
    } else if (t.cls === 'pipe') eff = hitPipe(id, e, mech, hit);
    else if (t.cls === 'vessel') {
      if (mech === 'heat' || mech === 'fire') { heatInput(id, hit.source || 'external', fin(hit.qKW, 0)); eff = 'heat input ' + O.fmtNum(fin(hit.qKW, 0)) + ' kW'; }
      else eff = hitVessel(id, e, mech, hit);
    }
    if (eff) effects.push(eff);
    ACTIVE = true;
    return { state: stateOf(id).state, effects };
  }
  // Note: my own instruments and gantries: condition falls by energy over a 5 kJ interior hardness (heat and fire at a third); below 30 % they stop working.
  function ownEquipDamage(id, e, mech, hit) {
    const sev = Number.isFinite(hit.severity) ? hit.severity : e / INTERIOR_HARD_J * (/heat|fire|cryo/.test(mech) ? 0.33 : 1);
    if (!(sev >= 0.01) || mech === 'dose') return { state: stateOf(id).state, effects: [] };
    const o = S.own[id] || (S.own[id] = { state: 'intact', marks: [], cond: 1 });
    const prev = o.state;
    o.cond = clamp(fin(o.cond, 1) - sev, 0, 1);
    if (/^structure\.gantry_s/.test(id)) ganRec(id).cond = Math.min(ganRec(id).cond, o.cond);
    o.state = WORSE(o.state, o.cond <= 0.3 ? 'destroyed' : sev > 0.3 ? 'dented' : 'scratched');
    emit(id, prev, o.state, mech, equipPos(id), { owner: true });
    touch();
    return { state: o.state, effects: [id + ' condition ' + Math.round(o.cond * 100) + ' %' + (o.cond <= 0.3 ? ' (out of service)' : '')] };
  }
  function secOfPos(p) { if (!Array.isArray(p)) return null; let th = Math.atan2(p[2], p[0]); if (th < 0) th += TAU; return Math.floor(th / (TAU / 6)) % 6; }
  function heatInput(id, src, kW) {
    const tid = ALIAS[id] || id;
    if (!VESSELS[tid]) return false;
    const r = vesRec(tid);
    if (kW > 0) r.extHeat[src] = kW; else delete r.extHeat[src];
    ACTIVE = true;
    touch();
    return true;
  }

  // ================================================================ state queries
  function marksOf(id) {
    const t = TG.get(id), rec = S.t[id];
    const out = [];
    if (rec && t && t.cls === 'glass') for (const c of Object.values(rec.cells)) out.push(...cellMarks(t, c));
    if (rec && t && t.cls === 'hull') for (const c of Object.values(rec.hcells || {})) out.push(...hullMarks(t, c));
    if (rec) out.push(...rec.marks);
    if (S.own[id]) out.push(...S.own[id].marks);
    return out.slice(0, 400);
  }
  // Note: renderers take normals toward the viewer: interior side for pressure glazing (seen from inside), outward for the hull.
  function viewN(t, n) { return r3(t.cls === 'glass' && t.pressure ? n.map((x) => -x) : n); }
  function cellMarks(t, c) {
    const ctr = t.geo.center(c.k);
    const st = cellState(t, c);
    const kind = c.blown || st === 'punctured' ? 'hole' : 'crack';
    const size = c.blown ? Math.sqrt(t.geo.cellArea) : st === 'punctured' ? c.hole : Math.max(0.03, ...c.a.map((x) => 2 * x), ...(c.imp || []).map((x) => x.cr));
    return [{ pos: r3(c.ip || ctr.pos), normal: viewN(t, ctr.normal), kind, size: +size.toFixed(3), t: c.t, cell: t.id + ':' + c.k }];
  }
  // Note: VAL-HULL: exterior marks per recorded impact at its own point: bumper hole (kind hole, bumper hole diameter) or bumper crater (pit); `rear` is the pressure-wall hole behind it.
  function hullMarks(t, c) {
    if (c.imp && c.imp.length) return c.imp.map((p) => ({ pos: r3(p.p || tubePt(p.th, p.a)), normal: r3(p.n || tubeN(p.th, p.a)), kind: p.bp ? 'hole' : 'pit', size: p.db, rear: p.D || 0, spall: !!p.sp, t: c.t, cell: t.id + ':' + c.k }));
    const ctr = t.geo.center(c.k);
    const st = hullCellState(c);
    return [{ pos: r3(ctr.pos), normal: r3(ctr.normal), kind: st === 'punctured' ? 'hole' : st === 'dented' ? 'dent' : 'hole', size: st === 'punctured' ? c.hole : st === 'dented' ? 0.35 : 0.08, t: c.t, cell: t.id + ':' + c.k }];
  }
  function stateOf(id0) {
    const id = ALIAS[id0] || id0;
    const m = /^(.+):(\d+)$/.exec(id);
    if (m && TG.has(m[1])) {
      const t = TG.get(m[1]), rec = S.t[m[1]];
      const k = +m[2];
      const g = cellGeo(t, k);
      if (t.cls === 'hull') { const c = rec && rec.hcells && rec.hcells[k]; const st = c ? hullCellState(c) : 'intact'; return Object.assign(g, { state: st, level: LEVEL[st] || 0, marks: c ? hullMarks(t, c) : [], breachM2: c ? hullBreach(c) : 0 }); }
      const c = rec && rec.cells[k];
      if (!c) return Object.assign(g, { state: 'intact', level: 0, marks: [], breachM2: 0, plies: t.stack.map(() => 'intact') });
      const st = cellState(t, c);
      return Object.assign(g, { state: st, level: LEVEL[st] || 0, marks: cellMarks(t, c), breachM2: cellBreach(t, c), plies: c.p.map((x) => PLY_ST[x]), cracks: c.a.slice(), capped: !!c.cap, patched: !!c.patch, blown: !!c.blown, open: cellOpen(t, c), thermal: c.th || null, holeM: +(c.hole || 0).toFixed(4), impacts: (c.imp || []).map((x) => ({ pos: x.p, crater: x.cr, hole: x.h, ply: x.k, dM: x.d, energyJ: x.E })) });
    }
    const t = TG.get(id);
    if (t && t.cls === 'pipe') { const r = S.pipe[id]; const st = r ? r.state : 'intact'; return { state: st, level: LEVEL[st] || 0, marks: pipeMarks(id), breachM2: 0, leakKgS: r ? r.rate : 0, isolated: !!(r && r.isolated) }; }
    if (t && t.cls === 'vessel') { const r = S.ves[id]; const st = r ? r.state : 'intact'; return { state: st, level: LEVEL[st] || 0, marks: marksOf(id), breachM2: 0, pressureKPa: vesP(id), relief: r ? r.relief.slice() : VESSELS[id].relief.map(() => 'ok') }; }
    if (t) { const rec = S.t[id]; const st = rec ? rec.state : 'intact'; return { state: st, level: LEVEL[st] || 0, marks: marksOf(id), breachM2: rec ? rec.breach || 0 : 0 }; }
    const o = S.own[id];
    return { state: o ? o.state : 'intact', level: o ? LEVEL[o.state] || 0 : 0, marks: o ? o.marks.slice() : [], breachM2: 0, jam: o && o.jam ? Object.assign({}, o.jam) : null };
  }
  // Note: geometry of one cell for renderers: centre, normal (out of the pressure volume for pressure boundaries), size [along, across] m and along-axis.
  function cellGeo(t, k) {
    const ctr = t.geo.center(k);
    const g = { id: t.id + ':' + k, target: t.id, kind: t.cls === 'hull' ? 'hull' : 'glass', pos: r3(ctr.pos), normal: viewN(t, ctr.normal), size: t.geo.cs ? t.geo.cs.map((x) => +x.toFixed(3)) : [2, 2], axis: t.geo.axis ? r3(t.geo.axis(k)) : null, area: t.zone || null, anchor: t.anchor || null };
    if (t.cls === 'glass') g.plyCount = t.stack.length;
    return g;
  }
  // Note: a cell is open to the room only when it blew out or a non-pressure pane lost every ply; a fully fractured laminate stays in its frame.
  function cellOpen(t, c) { return !!c.blown || (!t.pressure && c.p.every((x) => x >= 4)); }
  function pipeMarks(id) {
    const r = S.pipe[id], p = PIPES[id];
    if (!r || r.state === 'intact') return [];
    return [{ pos: r3(p.pos), normal: [0, 0, 0], kind: r.state === 'dented' ? 'dent' : 'hole', size: r.hole ? Math.max(0.01, 2 * Math.sqrt(r.hole / Math.PI)) : 0.05, t: r.t }];
  }
  function list(filter) {
    const f = filter || {};
    const out = [];
    const push = (id, cls, st) => { if (st.state === 'intact') return; if (f.cls && f.cls !== cls) return; if (f.state && f.state !== st.state) return; out.push({ id, cls, state: st.state, level: st.level, breachM2: st.breachM2 || 0 }); };
    for (const id of Object.keys(S.t)) { const t = TG.get(id); if (t) push(id, t.cls, stateOf(id)); }
    for (const id of Object.keys(S.pipe)) push(id, 'pipe', stateOf(id));
    for (const id of Object.keys(S.ves)) push(id, 'vessel', stateOf(id));
    for (const id of Object.keys(S.own)) if (!/^frost:/.test(id)) push(id, 'owner', stateOf(id));
    if (f.comp) return out.filter((r) => { const t = TG.get(r.id); return t && t.compFn && t.compFn() === f.comp; });
    return out;
  }

  // ================================================================ monitoring (STR_MON) and alarms
  const MON = {};
  const monPowered = (id) => { if (S.own[id] && S.own[id].cond <= 0.3) return false; const h = MON[id]; try { return h ? !!h.powered() : true; } catch (e) { return false; } };
  function monRec(id) { return S.mon[id] || (S.mon[id] = { impacts: [], last: null, cracks: 0, leaks: 0, leakArea: 0, worst: null }); }
  // Note: acoustic impact network (DIDS-like): registers impacts ≥ 50 J on its glazing and hull after the fact, located to about ±2 m.
  function monitorImpact(t, hit, pos, e) {
    const mid = t.monitor;
    if (!mid || !monPowered(mid) || e < 50) return;
    const m = monRec(mid);
    m.impacts.push(Math.round(now()));
    if (m.impacts.length > 200) m.impacts.shift();
    m.last = { t: now(), where: t.label, pos: pos ? r3(pos) : null, energyJ: Math.round(e) };
    O.diag.raise({ code: 'E-STR-1101', device: mid, detail: 'impact on ' + t.label + (pos ? ' near ' + r3(pos).map((x) => Math.round(x)).join(', ') : '') + ' · acoustic energy estimate ' + O.fmtNum(e / 1000) + ' kJ' + (hit.mechanism && hit.mechanism !== 'hypervelocity' ? ' (' + hit.mechanism + ')' : '') });
  }
  function monitorBlast(v, W) {
    const mid = typeof v.sector === 'number' ? 'structure.monitor_s' + (v.sector + 1) : null;
    if (!mid || !monPowered(mid)) return;
    O.diag.raise({ code: 'E-STR-1103', device: mid, detail: 'blast overpressure registered near ' + v.label + ' (≈ ' + O.fmtNum(W) + ' kg TNT equivalent)' });
  }
  // Note: crack detection (acoustic emission) sees pressure-ply cracks ≥ 20 mm; ultrasonic leak microphones see leaks ≥ 0.5 cm²; both scan continuously while powered.
  function scanMonitors() {
    const agg = {};
    for (const [id, rec] of Object.entries(S.t)) {
      const t = TG.get(id);
      if (!t || !t.monitor) continue;
      const a = agg[t.monitor] || (agg[t.monitor] = { cracks: 0, leaks: 0, area: 0, worst: null, wl: 0 });
      if (t.cls === 'glass') for (const c of Object.values(rec.cells)) {
        const pl = plyDefs(t);
        const pc = pl.some((d, i) => d.pressure && c.p[i] >= 2 && c.a[i] >= 0.02);
        const b = cellBreach(t, c);
        if (!monPowered(t.monitor)) continue;
        if (pc && !c.cap) { a.cracks++; if (!c.det) { c.det = 1; c.a0 = Math.max(...c.a); O.diag.raise({ code: 'E-GLS-1201', device: t.group || t.id, detail: t.label + ' cell ' + c.k + ': pressure-ply crack ' + Math.round(Math.max(...c.a) * 2000) + ' mm detected' }); } else if (Math.max(...c.a) >= 2 * (c.a0 || 0.02) && !c.cap) { c.a0 = Math.max(...c.a); O.diag.raise({ code: 'E-GLS-1202', device: t.group || t.id, detail: t.label + ' cell ' + c.k + ': crack grew to ' + Math.round(c.a0 * 2000) + ' mm' }); } }
        if (b >= 5e-5) { a.leaks++; a.area += b; if (!c.lk) { c.lk = 1; O.diag.raise({ code: 'E-GLS-1203', device: t.group || t.id, detail: t.label + ' cell ' + c.k + ': leak detected, estimated ' + (b * 1e4).toFixed(1) + ' cm²' }); } }
        const lv = LEVEL[cellState(t, c)] || 0;
        if (lv > a.wl) { a.wl = lv; a.worst = t.id + ':' + c.k; }
      }
      if (t.cls === 'hull' && monPowered(t.monitor)) for (const c of Object.values(rec.hcells || {})) { const b = hullBreach(c); if (b >= 5e-5) { a.leaks++; a.area += b; } }
    }
    for (const mid of Object.keys(MON)) {
      if (!monPowered(mid)) continue;
      const a = agg[mid] || { cracks: 0, leaks: 0, area: 0, worst: null };
      if (!S.mon[mid] && !a.cracks && !a.leaks) continue;
      const m = monRec(mid);
      m.cracks = a.cracks; m.leaks = a.leaks; m.leakArea = a.area; m.worst = a.worst;
    }
  }
  function alarms() {
    const out = [];
    for (const [mid, m] of Object.entries(S.mon)) {
      if (!monPowered(mid)) continue;
      if (m.cracks > 0) out.push({ code: 'STRUCT', cls: 'caution', where: mid, src: mid + '.crack_alarms', since: null, count: m.cracks });
      if (m.leaks > 0) out.push({ code: 'LEAK', cls: 'caution', where: mid, src: mid + '.open_leaks', since: null, count: m.leaks });
    }
    for (const [id, r] of Object.entries(S.pipe)) if (r.rate > 0 && (r.rate / MEDIUM[PIPES[id].medium].rho) * 1000 > 0.05 && O.equip.alive(PIPES[id].host)) out.push({ code: 'LEAK', cls: 'caution', where: id, src: id + '.leak_rate', since: r.t });
    for (const id of Object.keys(S.ves)) { const P = vesP(id); if (vesPowered(id) && P > VESSELS[id].mawp * 0.95) out.push({ code: 'VESSEL', cls: 'warning', where: id, src: id + '.pressure', since: null }); }
    return out;
  }

  // ================================================================ tick: crack growth, blowout, leaks, vessels, pools, pumps, gantries, fire heat
  let ACTIVE = false;
  function designStress(dpKPa) { return (GL.beta * dpKPa * 1000 * GL.b * GL.b) / (GL.t * GL.t); }
  function stepGlass(dt, cycle) {
    let any = false;
    for (const [id, rec] of Object.entries(S.t)) {
      const t = TG.get(id);
      if (!t || t.cls !== 'glass' || !t.pressure) continue;
      const pl = plyDefs(t);
      const P = pl.map((d, i) => (d.pressure ? i : -1)).filter((i) => i >= 0);
      const changed = [];
      for (const c of Object.values(rec.cells)) {
        if (c.cap || c.blown) continue;
        const growing = P.some((i) => c.p[i] === 2 || c.p[i] === 3);
        const allShat = P.every((i) => c.p[i] >= 4);
        if (!growing && !allShat) continue;
        any = true;
        const cid = c.cid || (c.cid = t.compFn(t.geo.center(c.k).pos));
        const dp = Math.max(0, trueKPa(cid));
        const prevSt = cellState(t, c);
        if (growing && dp > 0.5) {
          const k = P.map((i) => (c.p[i] >= 4 ? 0 : c.p[i] >= 2 ? Math.max(0.2, 1 - c.a[i] / 0.5) : 1));
          const sk = k.reduce((a, b) => a + b, 0);
          const sFull = designStress(dp);
          P.forEach((i, n) => {
            if (!(c.p[i] === 2 || c.p[i] === 3)) return;
            const sig = sk > 0 ? (sFull * k[n]) / sk : sFull;
            const K = 1.12 * sig * Math.sqrt(Math.PI * c.a[i]);
            const ratio = K / GL.KIC;
            if (ratio >= 1) { c.p[i] = 4; return; }
            c.a[i] += GL.V0 * Math.pow(ratio, GL.N) * dt + (cycle ? GL.cycleDa * ratio * ratio : 0);
            if (c.a[i] >= GL.aFail) c.p[i] = 4;
          });
        }
        // Note: a fully fractured laminate holds briefly on its interlayer, then tears out (blowout) under the pressure load.
        if (P.every((i) => c.p[i] >= 4) && dp > 0.5) {
          // Note: VAL-GLASS: interlayer creep rupture (TEAR); a hole in the laminate concentrates the membrane stress at its edge.
          const span = t.geo.cs ? Math.min(t.geo.cs[0], t.geo.cs[1]) : 2;
          const sig = (dp * 1000 * (span / (8 * TEAR.sag))) / TEAR.tInt * (1 + (2 * (c.hole || 0)) / span);
          c.tr = fin(c.tr, 0) + (dt / TEAR.tau) * Math.pow(sig / TEAR.sigU, TEAR.n);
          if (c.tr >= 1) {
            c.blown = 1;
            O.diag.raise({ code: 'E-GLS-1204', device: t.group || t.id, detail: t.label + ' cell ' + c.k + ': interlayer tore out, cell open (' + t.geo.cellArea.toFixed(1) + ' m²)' });
            emit(t.id + ':' + c.k, 'fractured', 'shattered', 'pressure-load', t.geo.center(c.k).pos, { target: t.id, open: true, tearOut: true, areaM2: +t.geo.cellArea.toFixed(2), kPa: +dp.toFixed(1) });
          }
        }
        const st = cellState(t, c);
        if (st !== prevSt || c.blown) changed.push([c.k, prevSt]);
      }
      if (changed.length) commitCells(t, changed, 'pressure-load');
    }
    return any;
  }
  function stepPools(dt) {
    let any = false;
    for (let i = S.pools.length - 1; i >= 0; i--) {
      const q = S.pools[i];
      if (q.L <= 0) continue;
      any = true;
      const CF = Object.values(FLUID).find((f) => f.medium === q.medium);
      if (CF) {
        // Note: cryogenic pool in film boiling on the warm deck: ~5 mm deep, flux 60 kW/m²·√(30 s/(t+30 s)) as the floor chills (semi-infinite conduction; Briscoe & Shaw 1980 measured 50–100 kW/m² at first).
        const area = Math.min(Math.PI * 225, q.L / 5), age = Math.max(0, now() - q.t);
        const kg = Math.min((q.L * CF.rhoL) / 1000, (60e3 * Math.sqrt(30 / (age + 30)) * area * dt) / CF.hfg);
        q.L -= kg / (CF.rhoL / 1000); q.rate = kg / dt;
        inject(q.comp, CF.medium === 'lox' ? 'o2' : CF.medium === 'ln2' ? 'n2' : CF.medium === 'co2' ? 'co2' : 'h2', kg);
        const fr = S.own['frost:' + q.src];
        if (fr && fr.marks[0]) fr.marks[0].size = Math.max(fr.marks[0].size, +Math.min(15, Math.sqrt(area / Math.PI) + 0.5).toFixed(2));
        if (q.L < 0.5) { q.L = 0; q.rate = 0; }
        touch();
        continue;
      }
      const area = fin(q.A, q.L / 10);
      const ev = Math.min(q.L, (0.2 / 3600) * area * dt);
      q.L -= ev;
      if (q.medium === 'water') inject(q.comp, 'h2o', ev);
      if (q.L < 0.5) { q.L = 0; touch(); }
    }
    return any;
  }
  // Note: pump dry run: loop coolant below 30 % of its fill with the pump turning → mechanical seal and bearing failure after 10 min.
  function stepPumps(dt) {
    let any = false;
    const P = PS();
    if (!P || !O.plant || !O.plant.LOOPS) return false;
    for (const [id, r] of Object.entries(S.pipe)) {
      const p = PIPES[id];
      if (p.inv.kind !== 'loop' || !(r.leaked > 0)) continue;
      any = true;
      const k = p.inv.id, L = P.thermal[k], nominal = O.plant.LOOPS[k].mass;
      const pid = 'thermal.pump_' + k;
      const turning = O.world && typeof O.world.machinery === 'function' ? fin(O.world.machinery(pid), 0) > 0.05 : true;
      if (L && L.coolant < 0.3 * nominal && turning) {
        S.dry[pid] = fin(S.dry[pid], 0) + dt;
        if (S.dry[pid] >= 600 && !S.dry[pid + ':seized']) {
          S.dry[pid + ':seized'] = 1;
          raise('dry:' + pid, 'E-LEK-1307', id, 'loop ' + k.toUpperCase() + ' inventory ' + Math.round(L.coolant) + ' kg below the pump minimum (' + Math.round(0.3 * nominal) + ' kg) for 10 min');
          ownerDamage(pid, 0, 'seize', { severity: 1, detail: 'dry run' });
        }
      }
    }
    return any;
  }
  // Note: fire heat from HAZ-SIM's fire rows: radiant flux q = 0.35·HRR/(4πr²) on vessels (vacuum jacket ×0.1), windows and pipes within 30 m.
  let fireRows = null;
  function readFires() {
    let rows = null;
    try { if (O.fire && typeof O.fire.list === 'function') rows = O.fire.list(); } catch (e) { rows = null; }
    if (!rows || !rows.length) try { if (O.world && typeof O.world.fireAt === 'function') rows = O.world.fireAt(null); } catch (e) { rows = null; }
    if (rows && !Array.isArray(rows)) rows = [rows];
    return (rows || []).filter((f) => f && Array.isArray(f.pos) && f.stage !== 'out' && fin(f.hrrKW, fin(f.heatKW, 0)) > 0);
  }
  function stepFires(dt) {
    fireRows = readFires();
    const seen = new Set();
    for (const f of fireRows) {
      const hrr = fin(f.hrrKW, fin(f.heatKW, 0));
      for (const t of TG.values()) {
        if (!t.pos || t.cls === 'hull' || (t.cls === 'glass' && t.pressure)) continue;
        const d = Math.max(1, dist(t.pos, f.pos));
        // Note: VAL-THERMAL: long facades are tested per cell (their centre can be far from a fire at one end).
        if (d > 30 && !(t.cls === 'glass' && t.geo.near)) continue;
        const q = (0.35 * hrr) / (4 * Math.PI * d * d);
        if (t.cls === 'vessel') { const v = VESSELS[t.id]; heatInput(t.id, 'fire:' + (f.id || 'x'), q * v.area * 0.5 * 0.1); seen.add(t.id + '|fire:' + (f.id || 'x')); }
        else if (t.cls === 'pipe') hitPipe(t.id, 0, 'fire', { dt, qKW: q });
        else if (t.cls === 'glass') thermalGlassFire(t, f.pos, hrr, dt);
      }
    }
    // Note: fire heat stops when the fire row is gone.
    for (const [id, r] of Object.entries(S.ves)) for (const src of Object.keys(r.extHeat)) if (/^fire:/.test(src) && !seen.has(id + '|' + src)) delete r.extHeat[src];
  }
  // Note: cryogenic releases chill what lies within 2 m: glass thermal shock, water/coolant lines freeze and rupture.
  function stepCryo(dt) {
    for (const [id, r] of Object.entries(S.pipe)) {
      const p = PIPES[id];
      if (!p.cryo || !(r.rate > 0)) continue;
      for (const t of TG.values()) {
        if (t.id === id || !t.pos) continue;
        const d = dist(t.pos, p.pos);
        if (d > 2.5) continue;
        if (t.cls === 'pipe') hitPipe(t.id, 0, 'cryo', { dt });
        else if (t.cls === 'glass' && t.geo.near) thermalGlass(t, 180, 60, p.pos, 1.5, 'cryo');
      }
    }
  }
  function tick(dt) {
    const T = O.clock.tick;
    // Note: vessels are checked every 5 s even when nothing is damaged (loss of cooler supply is a physical cause); everything else only while active.
    if (T % 20 === 7) {
      let v = false;
      for (const id of Object.keys(VESSELS)) if (stepVessel(id, 5)) v = true;
      if (v) ACTIVE = true;
      if ((O.fire && typeof O.fire.list === 'function') || (O.world && typeof O.world.fireAt === 'function')) stepFires(5);
    }
    if (!ACTIVE) return;
    if (T % 4 === 1) {
      let any = false;
      for (const id of Object.keys(S.pipe)) if (stepPipe(id, 1)) any = true;
      if (stepPools(1)) any = true;
      if (stepFluids(1)) any = true;
      stepCryo(1);
      if (stepGantries(1)) any = true;
      if (S.debris.length || Object.keys(S.t).length || Object.keys(S.ves).length) any = any || false;
      ACTIVE = any || hasGlassWork() || Object.values(S.ves).some((r) => !r.burst && (r.lift || r.vent || Object.keys(r.extHeat).length));
    }
    if (T % 20 === 3) {
      let cycle = false;
      try { const fs = O.flight && O.flight.state ? O.flight.state() : null; const ecl = fs ? !!fs.inEclipse : null; if (ecl !== null && S.ecl !== null && ecl !== S.ecl) cycle = true; S.ecl = ecl; } catch (e) { /* Note: no flight state headless without FLIGHT. */ }
      if (stepGlass(5, cycle)) ACTIVE = true;
      if (stepPumps(5)) ACTIVE = true;
      scanMonitors();
    }
  }
  function hasGlassWork() {
    for (const [id, rec] of Object.entries(S.t)) {
      const t = TG.get(id);
      if (!t || t.cls !== 'glass' || !t.pressure) continue;
      for (const c of Object.values(rec.cells)) if (!c.cap && !c.blown && c.p.some((x, i) => PLY[t.stack[i]].pressure && x >= 2)) return true;
    }
    return false;
  }

  // ================================================================ repair: vault gantries (GLS_SVC), patch kits, pipe isolation
  // Note: one gantry per sector rides the outer mullion rails (research operations §9, structure F14): 0.5 m/s, 20 min per clamped cap, 6 h per cell swap; 12 caps and 2 spare cells in its garage store.
  const GANTRY = { speed: 0.5, capS: 1200, replS: 6 * 3600, caps: 12, spares: 2, kW: 8 };
  const GPW = {};
  function ganRec(id) { const k = +id.slice(-1) - 1; return S.gantry[id] || (S.gantry[id] = { th: (k * 60 + 2) * D2R, queue: [], job: null, caps: GANTRY.caps, spares: GANTRY.spares, cond: 1 }); }
  const ganPowered = (id) => { const h = GPW[id]; try { return h ? !!h.powered() : true; } catch (e) { return false; } };
  function sectorCells(k, pred) {
    const out = [];
    for (let c = 16 * k; c < 16 * k + 16; c++) {
      const id = 'glass.vault.c' + String(c).padStart(2, '0'), rec = S.t[id], t = TG.get(id);
      if (!rec) continue;
      for (const cell of Object.values(rec.cells)) if (pred(t, cell)) out.push({ t, c: cell, th: t.geo.center(cell.k).th });
    }
    return out;
  }
  const needsCap = (t, c) => !c.cap && (cellBreach(t, c) > 0 || plyDefs(t).some((d, i) => d.pressure && c.p[i] >= 2));
  function ganCall(id, member, args, o) {
    const k = +id.slice(-1) - 1, g = ganRec(id);
    const pane = args && (args.pane && args.pane.id ? args.pane.id : args.pane);
    if (pane !== 'glass.vault.s' + (k + 1)) { O.op.update(o, { status: 'rejected', error: { code: 'E-GLS-1206', detail: id + ' rides the sector ' + (k + 1) + ' vault rails only; ' + pane + ' is out of reach' } }); O.diag.raise({ code: 'E-GLS-1206', device: id, detail: String(pane) + ' is out of reach of ' + id }); return; }
    if (member === 'cap_cells') {
      if (g.caps <= 0) { O.op.update(o, { status: 'rejected', error: { code: 'E-GLS-1207', detail: 'cap magazine empty' } }); return; }
      g.queue.push({ op: o.id, kind: 'cap' });
      O.op.update(o, { status: 'accepted', note: 'accepted · capping failed cells of ' + pane + (g.job ? ' · queued behind ' + g.job.op : '') });
    } else if (member === 'replace_cell') {
      if (g.spares <= 0) { O.op.update(o, { status: 'rejected', error: { code: 'E-GLS-1207', detail: 'no spare glazing cell in the sector ' + (k + 1) + ' garage store' } }); O.diag.raise({ code: 'E-GLS-1207', device: id, detail: 'no spare glazing cell for sector ' + (k + 1) }); return; }
      g.queue.push({ op: o.id, kind: 'replace' });
      O.op.update(o, { status: 'accepted', note: 'accepted · replacing the worst failed cell of ' + pane });
    }
    o.keep = true;
    ACTIVE = true;
  }
  function stepGantries(dt) {
    let any = false;
    for (const id of Object.keys(S.gantry)) {
      const g = S.gantry[id], k = +id.slice(-1) - 1;
      if (!g.job && g.queue.length) {
        const q = g.queue.shift();
        const o = O.op.get(q.op);
        if (o && !O.op.finished(o)) {
          const cells = q.kind === 'cap' ? sectorCells(k, needsCap) : sectorCells(k, (t, c) => cellState(t, c) !== 'intact' && cellState(t, c) !== 'scratched').sort((a, b) => (LEVEL[cellState(b.t, b.c)] || 0) - (LEVEL[cellState(a.t, a.c)] || 0)).slice(0, 1);
          if (!cells.length) { O.op.update(o, { status: 'done', result: { cells: 0 }, note: 'no failed cells found in sector ' + (k + 1) }); continue; }
          cells.sort((a, b) => Math.abs(a.th - g.th) - Math.abs(b.th - g.th));
          g.job = { op: q.op, kind: q.kind, cells: cells.map((x) => x.t.id + ':' + x.c.k), i: 0, phase: 'travel', work: 0, done: 0 };
          O.op.update(o, { status: 'running', note: 'started · ' + cells.length + ' cell(s) · ' + cells.map((x) => x.t.id.slice(-3) + ':' + x.c.k).join(', ') });
        }
      }
      if (!g.job) continue;
      any = true;
      const j = g.job, o = O.op.get(j.op);
      if (!o || O.op.finished(o)) { g.job = null; continue; }
      if (!ganPowered(id) || g.cond < 0.3) { if (!j.stall) { j.stall = true; O.op.update(o, { note: id + ' stopped: ' + (g.cond < 0.3 ? 'damaged' : 'no supply') }); } continue; }
      if (j.stall) { j.stall = false; O.op.update(o, { note: id + ' supply back · continuing' }); }
      const cellId = j.cells[j.i];
      const [tid, ks] = cellId.split(':');
      const t = TG.get(tid), rec = S.t[tid], c = rec && rec.cells[+ks];
      if (!c) { j.i++; }
      else if (j.phase === 'travel') {
        const tgt = t.geo.center(c.k).th;
        const d = wrapPi(tgt - g.th) * 1655;
        const step = GANTRY.speed * dt;
        if (Math.abs(d) <= step) { g.th = tgt; j.phase = 'work'; j.work = 0; O.op.update(o, { note: 'at ' + cellId + ' · ' + (j.kind === 'cap' ? 'clamping external cap' : 'removing the failed cell') }); }
        else g.th += (Math.sign(d) * step) / 1655;
      } else {
        j.work += dt;
        const need = j.kind === 'cap' ? GANTRY.capS : GANTRY.replS;
        o.progress = Math.min(0.99, (j.i + j.work / need) / j.cells.length);
        if (j.work >= need) {
          const prev = cellState(t, c);
          if (j.kind === 'cap') { c.cap = 1; g.caps--; j.done++; emit(cellId, prev + '', prev + '·capped', 'repair', t.geo.center(c.k).pos, { target: tid, repair: 'cap' }); }
          else { if (c.cap) g.caps = Math.min(GANTRY.caps, g.caps + 1); delete rec.cells[c.k]; g.spares--; j.done++; emit(cellId, prev, 'intact', 'repair', t.geo.center(c.k).pos, { target: tid, repair: 'replace' }); }
          let breach = 0;
          for (const cc of Object.values(rec.cells)) breach += cellBreach(t, cc);
          if (j.kind !== 'cap') breachSet(c.cid || t.compFn(t.geo.center(c.k).pos), cellId, 0);
          updateTarget(t, rec, breach, 'repair');
          if (!Object.keys(rec.cells).length) delete S.t[tid];
          j.i++; j.phase = 'travel';
          if (j.kind === 'cap' && g.caps <= 0 && j.i < j.cells.length) { O.op.update(o, { status: 'failed', error: { code: 'E-GLS-1207', detail: 'cap magazine empty after ' + j.done + ' caps' } }); g.job = null; continue; }
        }
      }
      if (g.job && j.i >= j.cells.length) { O.op.update(o, { status: 'done', result: { cells: j.done }, note: (j.kind === 'cap' ? j.done + ' cell(s) capped' : 'cell replaced') + ' · gantry at chunk ' + Math.round(g.th / DTH) }); g.job = null; }
    }
    return any;
  }
  // Note: patch kit from a safety station: an interior patch seals a hole ≤ 150 mm on a reachable surface (≤ 2.5 m above the deck); pipe clamps close pipe cracks ≤ 5 cm².
  function patch(id0, opts) {
    const id = ALIAS[id0] || id0;
    const m = /^(.+):(\d+)$/.exec(id);
    const by = (opts && opts.by) || 'player';
    // Note: a person patches with a kit carried from a safety station (H.ops.player carry item 'patch_kit'); the kit is used up on success.
    const P = PS(), carry = P && P.player ? P.player.carry || null : null;
    const useKit = () => { if (by !== 'player') return true; if (!carry || !(carry.patch_kit > 0)) return false; carry.patch_kit--; return true; };
    const kitOk = () => by !== 'player' || !!(carry && carry.patch_kit > 0);
    if (m && TG.has(m[1])) {
      const t = TG.get(m[1]), rec = S.t[m[1]], c = rec && rec.cells[+m[2]];
      if (!c) return { ok: false, reason: 'cell intact' };
      if (!t.pressure) return { ok: false, reason: 'not a pressure boundary' };
      if (c.blown) return { ok: false, reason: 'cell open (' + t.geo.cellArea.toFixed(1) + ' m²): only an external cap can close it' };
      if (c.hole > 0.15) return { ok: false, reason: 'hole ' + Math.round(c.hole * 1000) + ' mm exceeds the 150 mm patch' };
      const ctr = t.geo.center(c.k);
      const hDeck = C.R_FLOOR - Math.hypot(ctr.pos[0], ctr.pos[2]);
      if (t.pane === 'vault' && hDeck > 2.5) return { ok: false, reason: 'cell ' + hDeck.toFixed(1) + ' m above the deck: out of reach' };
      if (t.pane !== 'vault') return { ok: false, reason: 'no interior access to ' + t.label };
      if (opts && opts.pos && dist(opts.pos, ctr.pos) > 3) return { ok: false, reason: 'too far from the cell' };
      if (!kitOk() || !useKit()) return { ok: false, reason: 'no patch kit carried (safety station)' };
      c.patch = 1;
      let breach = 0;
      for (const cc of Object.values(rec.cells)) breach += cellBreach(t, cc);
      updateTarget(t, rec, breach, 'repair');
      emit(id, 'punctured', 'punctured·patched', 'repair', ctr.pos, { target: t.id, repair: 'patch', by });
      return { ok: true };
    }
    if (PIPES[id]) {
      const r = S.pipe[id];
      if (!r || !(r.hole > 0)) return { ok: false, reason: 'no leak' };
      if (r.hole > 5e-4) return { ok: false, reason: 'rupture too large for a clamp' };
      if (opts && opts.pos && dist(opts.pos, PIPES[id].pos) > 3) return { ok: false, reason: 'too far from the pipe' };
      if (!kitOk() || !useKit()) return { ok: false, reason: 'no patch kit carried (safety station)' };
      r.patched = true; r.rate = 0; touch();
      emit(id, r.state, r.state + '·clamped', 'repair', PIPES[id].pos, { repair: 'clamp', by });
      return { ok: true };
    }
    return { ok: false, reason: 'no patch procedure for ' + id };
  }
  function clearDebris(pos, radius) {
    const before = S.debris.length;
    S.debris = S.debris.filter((d) => dist(d.pos, pos) > (radius || 1.5));
    if (S.debris.length !== before) touch();
    return before - S.debris.length;
  }

  // ================================================================ world views for renderers (DMG-FX)
  // Note: area = compartment/zone/target id, a position (60 m) or {pos, r|radius}.
  function inArea(row, area) {
    if (!area) return true;
    if (typeof area === 'string') return row.comp === area || row.comp === 'atm.' + area || row.zone === area || row.target === area || String(row.id).startsWith(area);
    if (Array.isArray(area)) return !!row.pos && dist(row.pos, area) <= 60;
    if (area.pos) return !!row.pos && dist(row.pos, area.pos) <= fin(area.r, fin(area.radius, 60));
    return true;
  }
  // Note: target rows for renderers; multi-cell targets (every glazing, the hull) carry `center` instead of `pos` and are drawn per cell (stateOf(cellId) has the cell geometry).
  function targetRows() {
    const out = [];
    for (const t of TG.values()) {
      const st = stateOf(t.id);
      const row = { id: t.id, cls: t.cls, kind: kindOf(t.id), label: t.label, zone: t.zone, area: t.zone || (typeof t.sector === 'number' ? 'ring.s' + (t.sector + 1) : t.sector), sector: t.sector, state: st.state, level: st.level, anchor: t.anchor || null };
      if (t.geo) { row.cells = true; row.center = t.pos ? r3(t.pos) : null; row.cellSize = t.geo.cs ? t.geo.cs.map((x) => +x.toFixed(3)) : null; if (t.cls === 'glass') { row.plies = t.stack.length; row.pressure = !!t.pressure; } }
      else if (t.cls === 'pipe') Object.assign(row, { pos: r3(t.pos), normal: [0, 0, 0], r: PIPES[t.id].dMm / 2000, medium: PIPES[t.id].medium });
      else if (t.cls === 'vessel') { const v = VESSELS[t.id]; Object.assign(row, { pos: r3(v.pos), normal: [0, 0, 0], r: +Math.cbrt((3 * v.V) / (4 * Math.PI)).toFixed(2), medium: FLUID[v.fluid].medium }); }
      out.push(row);
    }
    return out;
  }
  let cacheVer = -1, cacheRows = [];
  function damageRows() {
    if (cacheVer === ver) return cacheRows;
    const rows = [];
    for (const [id, rec] of Object.entries(S.t)) {
      const t = TG.get(id);
      if (!t) continue;
      if (t.cls === 'glass') for (const c of Object.values(rec.cells)) { const mk = cellMarks(t, c)[0]; rows.push({ id: t.id + ':' + c.k, target: t.id, kind: mk.kind, pos: mk.pos, normal: mk.normal, size: mk.size, state: cellState(t, c), comp: c.cid || null, anchor: t.anchor || null, capped: !!c.cap, patched: !!c.patch }); }
      if (t.cls === 'hull') for (const c of Object.values(rec.hcells || {})) for (const mk of hullMarks(t, c)) rows.push({ id: t.id + ':' + c.k, target: t.id, kind: mk.kind, pos: mk.pos, normal: mk.normal, size: mk.size, rear: mk.rear || 0, state: hullCellState(c), comp: 'ext', t: mk.t });
      for (const mk of rec.marks) rows.push({ id, target: id, kind: mk.kind, pos: mk.pos, normal: mk.normal, size: mk.size, state: rec.state, comp: t.compFn ? t.compFn() : null });
    }
    for (const id of Object.keys(S.pipe)) for (const mk of pipeMarks(id)) rows.push({ id, target: id, kind: mk.kind, pos: mk.pos, normal: mk.normal, size: mk.size, state: S.pipe[id].state, comp: compAt(mk.pos) });
    for (const [id, o] of Object.entries(S.own)) for (const mk of o.marks) rows.push({ id, target: id.replace(/^frost:/, ''), kind: mk.kind, pos: mk.pos, normal: mk.normal, size: mk.size, state: o.state, comp: o.comp || (o.comp = compAtSafe(mk.pos)), axis: mk.axis, aspect: mk.axis ? +Math.max(1, mk.size / 0.35).toFixed(2) : undefined });
    // Note: VAL-FLUIDS: liquid pools publish their spread footprint (size = √(a·c), aspect a/c along `axis`); boiling cryogenic pools keep their 5 mm film area.
    for (const q of S.pools) if (q.L > 0) {
      const cryo = Object.values(FLUID).some((f) => f.medium === q.medium), sh = cryo ? null : poolShape(q);
      const rad = sh ? Math.sqrt(sh.a * sh.c) : Math.sqrt(Math.min(Math.PI * 225, q.L / 5) / Math.PI);
      rows.push({ id: q.id, target: q.src, kind: 'spill', pos: sh ? sh.pos : q.pos, normal: [0, 0, 0], size: +rad.toFixed(2), aspect: sh ? +(sh.a / sh.c).toFixed(3) : 1, axis: sh ? sh.axis : undefined, state: q.medium, comp: q.comp, volumeL: Math.round(q.L), depthMm: +((q.L / Math.max(0.01, sh ? fin(q.A, 1) : Math.min(Math.PI * 225, q.L / 5))) ).toFixed(1) });
    }
    // Note: PENETRATE: craters, holes and dents where residual fragments struck surfaces without a damage model of their own (deck, building skins, props).
    for (const r of penRows()) rows.push(r);
    const seen = {};
    for (const r of rows) { const b = r.id + ':' + r.kind; seen[b] = (seen[b] || 0) + 1; r.key = seen[b] > 1 ? b + ':' + seen[b] : b; if (!r.zone) r.zone = r.comp === 'ext' ? 'ext.ring.s' + (secOfPos(r.pos) + 1) : typeof r.comp === 'string' ? r.comp.replace(/^atm\./, '') : null; }
    cacheRows = rows; cacheVer = ver;
    return rows;
  }
  function compAtSafe(p) { const z = H.zone && H.zone.at ? H.zone.at(p) : 'ring'; return z === 'exterior' ? 'ext' : compAt(p); }
  function leakRows() {
    const rows = [];
    for (const [src, a] of Object.entries(S.applied)) {
      if (!(a.a > 0)) continue;
      const m = /^(.+):(\d+)$/.exec(src), t = m && TG.get(m[1]);
      if (!t) continue;
      const ctr = t.cls === 'hull' ? hullLeakPt(t, +m[2]) : t.geo.center(+m[2]);
      const P = trueKPa(a.cid) * 1000, T = compT(a.cid);
      rows.push({ id: src, key: src, pos: r3(ctr.pos), dir: r3(ctr.normal), medium: 'air', rate: +(0.8 * 0.0404 * a.a * P / Math.sqrt(T)).toFixed(4), open: a.a, comp: a.cid });
    }
    // Note: VAL-FLUIDS: pipe jets carry exit speed v (m/s), drop drag kq (1/m, a = −kq·|v|·v), spread (rad), time to the first surface tHit, what it hits (floor|wall|ceiling) and where.
    for (const [id, r] of Object.entries(S.pipe)) if (r.rate > 0) { const p = PIPES[id], j = r.jet || {}; rows.push({ id, key: id, pos: r3(p.pos), dir: r.dir || [0, -1, 0], medium: p.medium, rate: +r.rate.toFixed(4), open: r.hole, comp: compAt(p.pos), v: j.v0, kq: j.kq, spread: j.spread, tHit: j.tHit, hit: j.hit, hitPos: j.hitPos, land: j.land, drip: j.drip, liquid: true }); }
    // Note: VAL-FLUIDS: cold-vapour fog layers (volume m³, footprint a × c along `axis`, depth h).
    if (S.fogs) for (const [k, f] of Object.entries(S.fogs)) { const sh = poolShape({ pos: f.pos, A: f.A, L: 0, room: f.room }); rows.push({ id: 'fog:' + k, key: 'fog:' + k, pos: sh.pos, medium: 'fog', fog: true, rate: 0, volumeM3: +f.V.toFixed(1), a: +sh.a.toFixed(2), c: +sh.c.toFixed(2), h: +(f.V / f.A).toFixed(2), axis: sh.axis, comp: f.cid }); }
    // Note: boiling cryogenic pools rise as a cold vapour plume from the floor.
    for (const q of S.pools) if (q.L > 0 && q.rate > 0) { const rho = Math.hypot(q.pos[0], q.pos[2]) || 1; rows.push({ id: q.id, key: q.id, pos: q.pos, dir: r3([-q.pos[0] / rho, 0, -q.pos[2] / rho]), medium: q.medium, rate: +q.rate.toFixed(4), venting: true, pool: true, size: +Math.sqrt(Math.min(Math.PI * 225, q.L / 5) / Math.PI).toFixed(2), comp: q.comp }); }
    for (const [id, r] of Object.entries(S.ves)) if (r.lift && r.ventRate > 0) { const v = VESSELS[id]; const up = v.sector === 'spindle' ? [0, Math.sign(v.pos[1]) || 1, 0] : r3([-v.pos[0] / Math.hypot(v.pos[0], v.pos[2]), 0, -v.pos[2] / Math.hypot(v.pos[0], v.pos[2])]); rows.push({ id, key: id, pos: r3(v.pos), dir: up, medium: FLUID[v.fluid].medium, rate: +r.ventRate.toFixed(4), venting: true, comp: v.comp || compAt(v.pos) }); }
    // Note: coolant venting from punctured radiators (PLANT state) until the excess-flow fuses isolate the sections.
    const P = PS();
    // Note: VAL-HULL: the vent leaves the first puncture on the rendered fin, normal to its face.
    if (P && P.radiators) for (const [rid, rr] of Object.entries(P.radiators)) if (rr.leak > 0) { const ex = O.flight && O.flight.exposure ? O.flight.exposure.get(rid) : null; if (ex && ex.pos) { const mk = S.own[rid] && S.own[rid].marks.find((m) => m.kind === 'hole'); const rf = radFin(ex); if (mk && rf) { rows.push({ id: rid, key: rid, pos: mk.pos, dir: r3(rf.t), medium: 'coolant', rate: +rr.leak.toFixed(4), comp: 'ext' }); continue; } const th = ex.pos[0] * D2R, y = ex.pos[1], d = Number.isFinite(ex.d) ? ex.d : Math.sqrt(Math.max(0, RT * RT - y * y)); const a = Math.atan2(y, -d); rows.push({ id: rid, key: rid, pos: r3(tubePt(th, a)), dir: r3(tubeN(th, a)), medium: 'coolant', rate: +rr.leak.toFixed(4), comp: 'ext' }); } }
    return rows;
  }
  // Note: debris rows: kind glass|metal, largest extent, pile height and piece count (settled; positions fixed at creation).
  function debrisRows() {
    return S.debris.map((d) => {
      const glass = /^glass/.test(d.kind);
      return { id: d.id, key: d.id, pos: d.pos, size: d.size, kind: glass ? 'glass' : /metal/.test(d.kind) ? 'metal' : d.kind, form: d.kind, h: glass ? 0.03 : +(d.size * 0.45).toFixed(3), n: glass ? Math.max(1, Math.round(d.size * d.size * 30)) : 1, src: d.src, anchor: d.anchor, comp: d.comp, t: d.t };
    });
  }
  function glassView(id0) {
    const id = ALIAS[id0] || id0;
    const m = /^(.+):(\d+)$/.exec(id);
    if (m) { const st = stateOf(id); return { state: st.state, open: !!st.open, cracks: st.marks.map((x) => ({ pos: x.pos, size: x.size })), plies: st.plies || [], pos: st.pos, normal: st.normal, size: st.size, thermal: st.thermal || null, plyCracks: Array.isArray(st.cracks) ? st.cracks : [], impacts: st.impacts || [], axis: st.axis || null, holeM: st.holeM || 0, blown: !!st.blown, capped: !!st.capped, patched: !!st.patched }; }
    const t = TG.get(id);
    const chunks = t && t.cls === 'glass' ? [id] : /^glass\.vault\.s(\d)$/.test(id) ? Array.from({ length: 16 }, (_, i) => 'glass.vault.c' + String(16 * (+id.slice(-1) - 1) + i).padStart(2, '0')) : [];
    let state = 'intact';
    const cracks = [];
    const plies = [];
    for (const cid of chunks) {
      const tt = TG.get(cid), rec = S.t[cid];
      if (!rec) continue;
      for (const c of Object.values(rec.cells)) { state = WORSE(state, cellState(tt, c)); cracks.push(...cellMarks(tt, c).map((x) => ({ pos: x.pos, size: x.size, cell: x.cell, kind: x.kind }))); c.p.forEach((x, i) => { plies[i] = PLY_ST[Math.max(PLY_ST.indexOf(plies[i] || 'intact'), x)]; }); }
    }
    const stack = t ? t.stack : STACK.vault;
    return { state, cracks, plies: stack.map((k, i) => plies[i] || 'intact') };
  }

  // ================================================================ owner marks from FLIGHT events (opening incident hit site)
  // Note: VAL-HULL: rendered radiator fin nearest a FLIGHT exposure position (20-structure buildHullDetail: every 4th rib outside spoke chunks, tube angle ±0.95 rad, centre 3.3 m off the hull, 6 × 9 m, faces the ring tangent).
  function radFin(ex) {
    const RIB = TAU / C.N_RIBS, th0 = ex.pos[0] * D2R, ph = ex.pos[1] < 0 ? -0.95 : 0.95;
    let th = null;
    for (let r = Math.floor(th0 / RIB) - 12; r <= Math.floor(th0 / RIB) + 12; r++) { if (((r % 4) + 4) % 4) continue; const x = (r + 0.5) * RIB, i = Math.floor(x / DTH + 0.5); if (((i % 16) + 16) % 16 === 0) continue; if (th === null || Math.abs(x - th0) < Math.abs(th - th0)) th = x; }
    if (th === null) return null;
    const rr = RT + 3.3, rho = C.R_TUBE + rr * Math.cos(ph);
    return { pos: [rho * Math.cos(th), rr * Math.sin(ph), rho * Math.sin(th)], t: [-Math.sin(th), 0, Math.cos(th)], n: [Math.cos(th) * Math.cos(ph), Math.sin(ph), Math.sin(th) * Math.cos(ph)], b: [-Math.cos(th) * Math.sin(ph), Math.cos(ph), -Math.sin(th) * Math.sin(ph)], th };
  }
  function onFlightEvent(ev) {
    if (!ev || ev.kind !== 'debris' || !Array.isArray(ev.damage)) return;
    let n = 0;
    for (const d of ev.damage) {
      if (TG.has(d.id) || d.kind === 'transient' || d.mechanism === 'short' || d.mechanism === 'brownout') continue;
      let ex = null;
      try { ex = O.flight && O.flight.exposure ? O.flight.exposure.get(d.id) : null; } catch (e) { ex = null; }
      if (!ex || !ex.pos) continue;
      const th = ex.pos[0] * D2R, y = ex.pos[1], dd = Number.isFinite(ex.d) ? ex.d : Math.sqrt(Math.max(0, RT * RT - y * y));
      const a = Math.atan2(y, -dd);
      const o = S.own[d.id] || (S.own[d.id] = { state: 'intact', marks: [] });
      const prev = o.state;
      const sev = fin(d.severity, 0);
      o.state = WORSE(o.state, d.destroyed || sev >= 1 ? 'destroyed' : d.mechanism === 'puncture' ? 'punctured' : sev > 0.3 ? 'dented' : 'scratched');
      o.comp = 'ext';
      const nm = clamp(Math.round(fin(d.hits, 1)), 1, 6);
      // Note: VAL-HULL: radiator punctures sit on the rendered fin (not on bare hull at the exposure point), each a Hill hole through its 1 mm face sheet.
      const rf = /^thermal\.radiator_/.test(d.id) ? radFin(ex) : null;
      if (rf) {
        const nr = clamp(Math.round(fin(d.hits, 1)), 1, 12), V = 10, e1 = fin(d.energyJ, 0) / Math.max(1, fin(d.hits, 1));
        const dp = 100 * Math.cbrt((6 * ((2 * e1) / (V * V * 1e6))) / (Math.PI * 2800)), Dh = dp > 0 ? (dp * 3.4 * Math.cbrt(Math.min(1, 0.1 / dp)) * Math.cbrt(V)) / 100 : 0.02;
        const R = spotRng(ev.id + ':' + d.id);
        for (let q = 0; q < nr && o.marks.length < 16; q++) {
          const u = (R.next() - 0.5) * 5, w = (R.next() - 0.5) * 8;
          o.marks.push({ pos: r3(rf.pos.map((x, i) => x + rf.t[i] * 0.125 + rf.n[i] * u + rf.b[i] * w)), normal: r3(rf.t), kind: 'hole', size: +clamp(Dh, 0.005, 0.2).toFixed(3), t: now() });
        }
        n++;
        emit(d.id, prev, o.state, 'hypervelocity', rf.pos, { owner: true, event: ev.id, energyJ: fin(d.energyJ, 0), fragments: nr });
        continue;
      }
      for (let q = 0; q < nm && o.marks.length < 16; q++) {
        const da = ((q * 0.37) % 1 - 0.5) * 0.02, dt = ((q * 0.61) % 1 - 0.5) * 0.0008;
        o.marks.push({ pos: r3(tubePt(th + dt, a + da)), normal: r3(tubeN(th + dt, a + da)), kind: sev >= 1 || d.mechanism === 'puncture' ? 'hole' : 'scorch', size: +(0.05 + 0.1 * Math.min(3, sev)).toFixed(3), t: now() });
      }
      n++;
      emit(d.id, prev, o.state, 'hypervelocity', tubePt(th, a), { owner: true, event: ev.id, energyJ: fin(d.energyJ, 0), fragments: nm });
    }
    if (n) touch();
  }

  // ================================================================ catalogue, diagnostics, manuals
  const REF = 'STRUCTURE-DAMAGE';
  function defineDiag() {
    const D = (code, title, reporter, semantics, causes, sec) => O.diag.define({ code, owner: 'damage', title, reporter, semantics, causes, refs: [REF + ' §' + sec], manual: REF });
    D('E-STR-1101', 'impact registered', 'structural monitor (acoustic impact network)', 'The acoustic network registered an impact on this zone’s glazing or hull and located it to about ±2 m. It reports that something struck, not what failed.', ['micrometeoroid or debris impact', 'fragment strike', 'moving machinery striking structure'], 3);
    D('E-STR-1102', 'hull pressure wall perforated', 'structural monitor (leak microphones)', 'A lower-hull panel leaks through its pressure wall.', ['hypervelocity impact through the bumper'], 3);
    D('E-STR-1103', 'blast overpressure registered', 'structural monitor', 'A pressure pulse from an explosion or vessel rupture was registered inside the zone.', ['pressure vessel rupture'], 5);
    D('E-STR-1105', 'secondary impacts after a perforation', 'structural monitor (acoustic impact network)', 'Fragments that came through a perforated wall or pane struck the deck, buildings or equipment inside the zone.', ['hypervelocity perforation of glazing or hull', 'vessel fragment through a wall or window'], 3);
    D('E-STR-1104', 'structure struck by machinery', 'structural monitor', 'A low-velocity impact from moving machinery was registered.', ['robot collision', 'lift buffer strike'], 3);
    D('E-GLS-1201', 'pressure-ply crack detected', 'glazing crack detection (acoustic emission)', 'A crack of 20 mm or more exists in a pressure ply of this glazing group. The other pressure ply still holds unless reported otherwise.', ['impact', 'thermal shock', 'crack growth under pressure load'], 4);
    D('E-GLS-1202', 'crack growing', 'glazing crack detection', 'A detected pressure-ply crack has doubled in length since its last report.', ['sustained pressure load on a cracked ply', 'thermal cycling'], 4);
    D('E-GLS-1203', 'glazing leak detected', 'ultrasonic leak microphones', 'Air is escaping through a glazing cell (estimated area given).', ['cell punctured through both pressure plies', 'fractured laminate'], 4);
    D('E-GLS-1204', 'glazing cell blowout', 'glazing crack detection', 'The interlayer of a fully fractured cell tore out; the whole cell is open to space.', ['both pressure plies fractured under load'], 4);
    D('E-GLS-1205', 'glass shattered', 'building / cab glazing', 'A non-pressure pane shattered. Toughened panes leave fragments on the floor.', ['impact', 'blast', 'thermal shock'], 2);
    D('E-GLS-1206', 'gantry cannot reach', 'vault gantry', 'The requested glazing group is outside this gantry’s rails, or the gantry stopped.', ['wrong sector', 'no supply', 'gantry damaged'], 6);
    D('E-GLS-1207', 'no cap or spare cell', 'vault gantry', 'The gantry magazine has no caps left or the garage store has no spare cell.', ['stock used up'], 6);
    D('E-LEK-1301', 'pipe leak (flow imbalance)', 'pipe segment flow balance', 'Supply into the segment exceeds delivery out of it by more than 0.05 L/s.', ['pipe cracked or ruptured'], 4);
    D('E-LEK-1302', 'segment isolated', 'pipe segment controller', 'The segment isolation valves closed automatically on leak detection; the trapped volume still drains.', ['leak detected'], 4);
    D('E-LEK-1303', 'cryogenic release', 'pipe segment / vessel instrumentation', 'Cryogenic liquid is escaping; frost and local oxygen or nitrogen enrichment follow.', ['cryogenic line or vessel damaged'], 5);
    D('E-LEK-1304', 'relief valve lifting', 'vessel instrumentation', 'The vessel is relieving boil-off through its relief valve.', ['loss of cooling', 'external heat', 'normal boil-off above set pressure'], 5);
    D('E-LEK-1305', 'vessel above MAWP', 'vessel instrumentation', 'Vessel pressure exceeds its maximum allowable working pressure; the relief is not relieving.', ['relief valve seized or iced', 'external heat'], 5);
    D('E-LEK-1306', 'vessel rupture', 'vessel instrumentation / structural monitor', 'The pressure vessel failed; blast and fragments affect the surroundings.', ['overpressure with failed relief', 'impact'], 5);
    D('E-LEK-1307', 'loop inventory below pump minimum', 'pipe segment controller', 'A pump is turning with too little coolant; dry running destroys its seals and bearings.', ['coolant leak'], 4);
    D('E-LEK-1308', 'isolation valve did not close', 'pipe segment controller', 'The automatic isolation was commanded but the valves did not close.', ['valve seized', 'valve supply lost'], 4);
  }
  const obs = (type, unit, doc, x) => Object.assign({ kind: 'obs', type, unit, doc }, x || {});
  const op = (params, result, doc, x) => Object.assign({ kind: 'op', params, result, doc }, x || {});
  function defineCatalogue() {
    O.types.define('GLS_CAP', { title: 'Glazing cap job', doc: 'Operation handle of a vault gantry capping job.', owner: 'damage' });
    O.types.define('GLS_REPLACE', { title: 'Glazing cell replacement', doc: 'Operation handle of a vault gantry cell replacement.', owner: 'damage' });
    O.types.define('ISOLATION', { title: 'Isolation', doc: 'Operation handle of an isolation or restore.', owner: 'damage' });
    O.types.define('VENT', { title: 'Vent', doc: 'Operation handle of a manual vessel vent.', owner: 'damage' });
    O.catalog.define({ code: 'STR_MON', version: 1, title: 'Structural monitoring interface', manual: 'IF-STR-MON-001', manualRev: 1, doc: 'Zone structural monitor: acoustic impact network, glazing crack detection and ultrasonic leak microphones.', members: {
      impacts: obs('INT', null, 'Impacts registered in the last 24 h.'), last_impact: obs('TEXT', null, 'Time, place and energy estimate of the last registered impact.'),
      crack_alarms: obs('INT', null, 'Glazing cells with a detected pressure-ply crack (capped cells excluded).'), open_leaks: obs('INT', null, 'Leaks currently detected (glazing cells and hull panels).'),
      leak_area: obs('NUM', 'cm2', 'Estimated total detected leak area.'), worst_cell: obs('TEXT', null, 'Cell id of the worst detected damage.'), status: obs('ENUM', null, 'normal or unpowered.', { values: ['normal', 'unpowered'] }),
    } });
    O.catalog.define({ code: 'GLS_PANE', version: 1, title: 'Glazing group interface', manual: 'IF-GLS-PANE-001', manualRev: 1, doc: 'A glazing group (sector vault, garden cap, spoke tube) as seen by its structural monitor.', members: {
      state: obs('ENUM', null, 'Worst detected cell state.', { values: ['intact', 'scratched', 'cracked', 'punctured', 'shattered'] }), cracked_cells: obs('INT', null, 'Cells with a detected pressure-ply crack.'),
      breached_cells: obs('INT', null, 'Cells leaking (detected).'), capped_cells: obs('INT', null, 'Cells under an external cap.'), leak_area: obs('NUM', 'cm2', 'Detected leak area of the group.'),
      max_crack: obs('LENGTH', 'mm', 'Longest detected pressure-ply crack.'), worst_cell: obs('TEXT', null, 'Cell id of the worst detected damage.'),
    } });
    O.catalog.define({ code: 'GLS_SVC', version: 1, title: 'Vault gantry interface', manual: 'IF-GLS-SVC-001', manualRev: 1, doc: 'Sector vault gantry on the outer mullion rails: clamps external caps over failed cells and swaps cells from the garage store.', members: {
      cap_cells: op({ pane: { type: 'GLS_PANE', required: true, doc: 'Sector vault glazing group this gantry serves (glass.vault.s<k>).' } }, 'OP<GLS_CAP>', 'Cap every leaking or pressure-cracked cell of the group, nearest first.', { cap: 'robotics', completion: 'done when every such cell carries a cap; failed when the magazine runs out', errors: ['E-GLS-1206', 'E-GLS-1207'], refs: [REF + ' §6'] }),
      replace_cell: op({ pane: { type: 'GLS_PANE', required: true, doc: 'Sector vault glazing group.' } }, 'OP<GLS_REPLACE>', 'Replace the worst failed cell with a spare from the garage store (6 h).', { cap: 'robotics', completion: 'done when the new cell is installed', errors: ['E-GLS-1206', 'E-GLS-1207'], refs: [REF + ' §6'] }),
      state: obs('ENUM', null, 'idle, travelling, working, stopped.', { values: ['idle', 'travelling', 'working', 'stopped'] }), position: obs('TEXT', null, 'Chunk the gantry stands at.'),
      caps: obs('INT', null, 'Caps left in the magazine.'), spares: obs('INT', null, 'Spare cells in the garage store.'), job: obs('TEXT', null, 'Current operation id.'),
    } });
    O.catalog.define({ code: 'VSL_MON', version: 1, title: 'Pressure vessel interface', manual: 'IF-VSL-MON-001', manualRev: 1, doc: 'Cryogenic or liquefied-gas vessel instrumentation with a remotely operated vent valve (separate from the mechanical relief).', members: {
      pressure: obs('PRESSURE', 'kPa', 'Ullage pressure.'), temperature: obs('TEMPERATURE', 'degC', 'Liquid temperature.'), fill: obs('FRACTION', '%', 'Liquid fill.'),
      relief_state: obs('ENUM', null, 'closed, lifting or failed (every relief valve seized or iced).', { values: ['closed', 'lifting', 'failed'] }),
      mawp: obs('PRESSURE', 'kPa', 'Maximum allowable working pressure.'), alarm_pressure: obs('PRESSURE', 'kPa', 'Warning threshold (95 % MAWP).'), cooling: obs('BOOL', null, 'Cryocooler or refrigeration running.'),
      vent: op({}, 'OP<VENT>', 'Open the remote vent valve and blow the vessel down towards atmospheric boiling pressure.', { cap: ['lifesupport', 'flight'], completion: 'done when the vent valve reports open; the vessel keeps venting until close_vent', errors: ['E-LEK-1305'], refs: [REF + ' §5'] }),
      close_vent: op({}, 'OP<VENT>', 'Close the remote vent valve.', { cap: ['lifesupport', 'flight'], completion: 'done when closed', refs: [REF + ' §5'] }),
    } });
    O.catalog.define({ code: 'PIPE_SEG', version: 1, title: 'Pipe segment interface', manual: 'IF-PIPE-SEG-001', manualRev: 1, doc: 'Pipe segment between two motorised isolation valves with a flow-balance leak monitor.', members: {
      pressure: obs('PRESSURE', 'kPa', 'Line pressure.'), leak_rate: obs('FLOW', 'L/s', 'Flow imbalance (supply minus delivery).'), isolated: obs('BOOL', null, 'Isolation valves closed.'),
      leaked: obs('VOLUME', 'L', 'Volume lost from this segment since the last leak began.'),
      auto_isolate: { kind: 'setting', type: 'BOOL', doc: 'Close the valves automatically on leak detection.', cap: ['water', 'thermal', 'lifesupport'], default: true },
      isolate: op({}, 'OP<ISOLATION>', 'Close both isolation valves.', { cap: ['water', 'thermal', 'lifesupport'], completion: 'done when both valves report closed; failed when a valve does not move', errors: ['E-LEK-1308'], refs: [REF + ' §4'] }),
      restore: op({}, 'OP<ISOLATION>', 'Open both isolation valves (a remaining leak resumes).', { cap: ['water', 'thermal', 'lifesupport'], completion: 'done when open', errors: ['E-LEK-1308'], refs: [REF + ' §4'] }),
    } });
  }
  function S_(n, h, body, mono) { return mono ? { n: String(n), h: '§' + n + '  ' + h, body, mono: true } : { n: String(n), h: '§' + n + '  ' + h, body }; }
  function defineDocs() {
    O.docs.add({ id: REF, rev: 1, title: 'Structure damage, glazing and pressure systems', kind: 'service', terminal: 'doc.lifesupport', covers: { interfaces: ['STR_MON@1', 'GLS_PANE@1', 'VSL_MON@1', 'PIPE_SEG@1', 'GLS_SVC@1'], errors: O.diag.defs().filter((d) => d.owner === 'damage').map((d) => d.code) }, sections: [
      S_(1, 'Glazing and hull', 'Vault, spoke and cap glazing is built from 2.0 × 2.2 m laminated cells in titanium muntins. Each cell stacks, outside to inside: a replaceable debris ply (2 cm), a vented 10–30 cm gap that spreads impact debris, two laminated pressure plies (13 cm) each rated for the full cabin load, and a scratch ply. A cell leaks only when both pressure plies fail. The opaque lower hull carries a stuffed bumper over a 28 mm aluminium pressure shell.\n\nDesign values: pressure-ply design stress 6.9 MPa at 88 kPa; debris ply stops single fragments up to about 10 kJ, the complete stack about 310 kJ; hull bumper 3 kJ, pressure-wall dent 20 kJ, perforation 600 kJ.'),
      S_(2, 'Damage mechanisms', 'Hypervelocity impact (meteoroids, debris): craters and cracks from the outside inwards; perforation holes about three projectile diameters.\nBlunt impact (machinery, fragments): loads from inside; toughened panes shatter into small pieces, laminated panes stay in their frames.\nThermal shock: a heated or chilled spot cracks a ply when E·α·ΔT/(1−ν) exceeds its strength (concentrated mirror light, fire, cryogenic spill).\nOverpressure: blast from a vessel rupture cracks plies above their rating and deforms doors.\nCrack growth: a cracked pressure ply carries part of the pressure load and its crack grows (faster once the partner ply cracks). A fully fractured cell holds on its interlayer for minutes before tearing out as a 4.4 m² opening.\nPipe rupture: impact, blast, freezing (cryogenic spill) or fire exposure of joints. Vessels burst only when every relief path fails.\nMoving machinery: a service robot whose obstacle sensors were damaged does not see that a leaf or door stayed shut and strikes it (250 kg at the 3 m/s approach speed, about 1.1 kJ); a lift that runs onto its buffers beyond their rating (60 kJ) passes part of the excess into the cab frame and the floor glass.\nDebris or a bent frame in a leaf track jams the leaf: it stalls on every command and stays where it is.'),
      S_(3, 'Monitoring', 'Each zone has a structural monitor (STR_MON): an acoustic impact network registers impacts after the fact (≥ 50 J, ±2 m), acoustic-emission crack detection reports pressure-ply cracks of 20 mm and more, ultrasonic leak microphones report leaks of 0.5 cm² and more. A monitor without supply reports nothing new; impacts during the outage are not recorded. Debris-ply chips are found only by inspection.'),
      S_(4, 'Leak response', 'Glazing: a single cracked pressure ply is a caution — the partner ply holds the load. Cap the cell with the sector vault gantry (GLS_SVC.cap_cells) before the crack grows or the second ply cracks. A leaking cell within reach of the deck (side glass up to 2.5 m) takes an interior patch kit from a safety station (holes ≤ 150 mm). Blown-out cells can only be capped.\nPipes (PIPE_SEG): the segment controller closes both isolation valves on a flow imbalance (5 s balance window, 10 s valve stroke) when auto_isolate is set and the valves have supply; the trapped volume still drains to the room floor and the utility-level sump. isolate / restore by hand. Small cracks (≤ 5 cm²) take a pipe clamp from a patch kit.\nCoolant loops: a pump running with less than 30 % of its fill seizes within about 10 min.'),
      S_(5, 'Pressure vessels', 'Cryogenic day tanks (LOX, LN2), the liquid CO2 bank and the propulsion tank modules are held cold by cryocoolers or refrigeration. Without cooling they warm and their pressure follows the liquid’s saturation pressure; the relief valve then vents boil-off (into the room for the ECLSS tanks — local oxygen enrichment near LOX vents — overboard for propulsion). A cryogenic relief that lifts for hours with its vent-stack heater unpowered ices shut. A vessel whose reliefs have all failed keeps rising to its burst pressure (4 × MAWP for the day tanks). VSL_MON.vent opens the remote vent valve, which bypasses a failed relief while its supply lasts.\nRupture: blast (TNT equivalence from the expansion energy) and 8–40 shell fragments; toughened glass breaks above ~9 kPa, doors deform above ~50 kPa; a person within tens of metres is at risk from fragments.'),
      S_(6, 'Repair limits', 'Each sector gantry carries 12 caps and its garage store holds 2 spare cells; replacement takes 6 h. There is no fabrication job for glazing cells, so further replacement is not possible until stock is added. Garden caps, spoke glazing and hull perforations have no robotic repair in this installation. Seized pumps, bent relief valves and burst vessels need parts the stores do not hold. Jammed leaves need hands-on work in the track (no robotic repair). Service robots with failed obstacle sensors keep working but strike what they cannot see. Restoring a configuration never repairs hardware.'),
      Object.assign(S_(7, 'Error codes', ''), { errors: O.diag.defs().filter((d) => d.owner === 'damage').map((d) => d.code).sort() }),
    ] });
    const damageManual = O.docs.get(REF);
    if (damageManual) for (const s of damageManual.sections) if (!s.mono) s.body = String(s.body).split('\n').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
    const type = (m) => (m.type || m.dim || '—') + (m.unit ? ' [' + m.unit + ']' : '') + ((m.values || m.enum) && (m.values || m.enum).length ? ' {' + (m.values || m.enum).join(' | ') + '}' : '');
    const oneLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    const memberSheet = (decl) => {
      const methods = [], events = [], observations = [], settings = [], others = [];
      for (const [name, m] of Object.entries(decl.members || {})) {
        if (m.kind === 'op') {
          methods.push(name, oneLine(m.doc) || 'No operation description is registered.');
          const params = Object.entries(m.params || {});
          for (const [pname, p] of params) {
            const extra = p.required === false || p.optional ? ' (optional' + (p.default !== undefined ? '; default ' + p.default : '') + ')' : p.default !== undefined ? ' (default ' + p.default + ')' : '';
            methods.push('  PARAM ' + pname + ' : ' + type(p) + ' · ' + (oneLine(p.doc) || 'No parameter description is registered.') + extra);
          }
          methods.push('  RETURN : ' + (m.result || '—') + ' · ' + (oneLine(m.completion) || 'Operation status is reported by its handle.'));
        } else {
          const line = String(m.kind || 'member').toUpperCase() + ' ' + name + ' · ' + type(m) + ' · ' + oneLine(m.doc);
          if (m.kind === 'event') events.push(line);
          else if (m.kind === 'obs') observations.push(line);
          else if (m.kind === 'setting') settings.push(line);
          else others.push(line);
        }
      }
      const out = [];
      if (methods.length) out.push('METHODS', ...methods);
      if (events.length) out.push('EVENTS', ...events);
      if (observations.length) out.push('OBSERVATIONS', ...observations);
      if (settings.length) out.push('SETTINGS', ...settings);
      if (others.length) out.push('OTHER MEMBERS', ...others);
      return out.join('\n');
    };
    const ifDoc = (code, terminal, lines) => {
      const decl = O.catalog.get(code, 1);
      const errors = Object.values(decl.members || {}).flatMap((m) => m.errors || []);
      const noteIsExample = /(?:^|\n)\s*\d{3}\s+(?:LET|READ|WAIT|SET|RUN)\b/.test(lines);
      return O.docs.add({
        id: 'IF-' + code.replace(/_/g, '-') + '-001', rev: 1, title: code + ' v1 · ' + decl.title, kind: 'interface', terminal,
        covers: { interfaces: [code + '@1'], errors },
        sections: [
          S_(1, 'Overview', decl.doc),
          S_(2, 'Methods and members', memberSheet(decl), true),
          Object.assign(S_(3, 'Error codes', ''), { errors }),
          S_(4, 'Notes', lines, noteIsExample),
        ],
      });
    };
    ifDoc('STR_MON', 'doc.lifesupport', 'Zones: structure.monitor_s1 … s6 (ring sectors), structure.monitor_garden (caps), structure.monitor_spokes. See ' + REF + ' §3.');
    ifDoc('GLS_PANE', 'doc.lifesupport', 'Groups: glass.vault.s1 … s5, glass.cap.pos / neg, glass.spoke.a … f. Readings come through the zone monitor; with the monitor unpowered they go stale.');
    ifDoc('GLS_SVC', 'doc.robotics', 'Gantries structure.gantry_s1 … s5, one per sector (chunks 16k … 16k+15). Example procedure:\n\nPROCEDURE cap_s4_cells\n\nSETTINGS\n  gantry : GLS_SVC  = structure.gantry_s4\n  pane   : GLS_PANE = glass.vault.s4\n\nSTEPS\n  010  gantry.cap_cells\n         pane = pane\n         RESULT job\n\n  020  WAIT job.done\n         TIMEOUT 3 h\nEND');
    ifDoc('VSL_MON', 'doc.lifesupport', 'Vessels: vessel.lss.lox_day, vessel.lss.ln2_day, vessel.lss.co2_bank (ECLSS-A); vessel.flight.lox_t1, vessel.flight.lh2_t1 (spindle tank farm, Flight Director). See ' + REF + ' §5.');
    ifDoc('PIPE_SEG', 'doc.water', 'Segments: ' + Object.keys(PIPES).join(', ') + '. See ' + REF + ' §4.');
  }

  // ================================================================ equipment registration
  function wrapVal(m, v) { if (v === null || v === undefined) return null; if (m && O.DIMS[m.type] && typeof v === 'number') return O.qty(m.type, v, m.unit || O.DIMS[m.type].base); return v; }
  const lastS = {};
  function addEquip(id, d) {
    const code = d.code;
    const impl = {
      alive: () => { try { return d.alive ? !!d.alive() : true; } catch (e) { return false; } },
      read(field) {
        const m = O.catalog.member(code, 1, field);
        const fn = (d.obs || {})[field] || ((d.settings || {})[field] && d.settings[field].get);
        if (!fn) return null;
        const k = id + '.' + field;
        const ok = d.sensorAlive ? d.sensorAlive() : impl.alive();
        if (!ok) { const l = lastS[k]; return l ? Object.assign({}, l, { quality: 'stale' }) : O.sample(null, id, 'none', -Infinity); }
        const s = O.sample(wrapVal(m, fn()), id, 'good');
        lastS[k] = s;
        return s;
      },
      set(name, value, o) { const st = (d.settings || {})[name]; if (!st) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' has no endpoint' } }); return; } st.set(value === true || value === 'true' || value === 'TRUE' || value === 1); O.op.update(o, { status: 'done', result: value, note: 'accepted by ' + id }); },
      call(member, args, o, ctx) { const fn = (d.calls || {})[member]; if (!fn) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint ' + member } }); return; } fn(args || {}, o, ctx); },
      damage: (sev, hit) => endpoint(id, sev, hit),
      inspect: d.inspect,
    };
    O.equip.add({ id, label: d.label, kind: d.kind || 'device', location: { area: d.area || d.room || null, room: d.room || null, sector: d.sector, exposure: d.exposure || [] }, exposure: d.exposureInfo, interfaces: [{ code, version: 1 }], groups: d.groups || [], subsystem: d.subsystem, host: d.host, docTerminal: d.docTerminal, impl, state: {} });
    for (const n of [].concat(d.net || [])) if (n) O.net.edge({ a: id, b: n });
    return impl;
  }
  const attach = (id, bus, kW, circuit, prio) => { try { return O.power && O.power.attach ? O.power.attach(id, { bus, kW, circuit, priority: prio || 2 }) : null; } catch (e) { return null; } };
  function netOf(sector) { return typeof sector === 'number' ? 'net.sector.' + (sector + 1) : sector === 'garden' ? 'net.garden' : sector === 'spokes' ? 'net.spoke.A' : sector === 'spindle' ? 'net.core' : null; }
  function registerEquipment() {
    const monZones = [0, 1, 2, 3, 4, 5].map((k) => ['structure.monitor_s' + (k + 1), k, 's' + (k + 1), 'Structural monitor · sector ' + (k + 1)]).concat([['structure.monitor_garden', 'garden', 'garden', 'Structural monitor · garden caps'], ['structure.monitor_spokes', 'spokes', 'spokes', 'Structural monitor · spokes']]);
    for (const [id, sector, bus, label] of monZones) {
      MON[id] = attach(id, bus, 0.3, 'aux', 2);
      addEquip(id, { code: 'STR_MON', label, sector, room: label, subsystem: 'lifesupport', host: 'ctl.lifesupport', docTerminal: 'doc.lifesupport', groups: ['structure.monitors'], net: netOf(sector), alive: () => monPowered(id),
        obs: { impacts: () => (S.mon[id] ? S.mon[id].impacts.filter((t) => now() - t <= 86400).length : 0), last_impact: () => (S.mon[id] && S.mon[id].last ? O.clock.fmt(S.mon[id].last.t) + ' · ' + S.mon[id].last.where + ' · ' + O.fmtNum(S.mon[id].last.energyJ / 1000) + ' kJ' : 'none'), crack_alarms: () => (S.mon[id] ? S.mon[id].cracks : 0), open_leaks: () => (S.mon[id] ? S.mon[id].leaks : 0), leak_area: () => (S.mon[id] ? +(S.mon[id].leakArea * 1e4).toFixed(2) : 0), worst_cell: () => (S.mon[id] && S.mon[id].worst) || 'none', status: () => (monPowered(id) ? 'normal' : 'unpowered') } });
    }
    const groupStats = (chunks) => {
      const r = { cracked: 0, breached: 0, capped: 0, area: 0, maxA: 0, worst: null, wl: 0, state: 'intact' };
      for (const cid of chunks) {
        const t = TG.get(cid), rec = S.t[cid];
        if (!rec) continue;
        for (const c of Object.values(rec.cells)) {
          if (c.cap) r.capped++;
          if (c.det && !c.cap) { r.cracked++; r.maxA = Math.max(r.maxA, ...c.a); }
          if (c.lk && !c.cap) { r.breached++; r.area += cellBreach(t, c); }
          if (c.det || c.lk) { const st = cellState(t, c); r.state = WORSE(r.state, st); if ((LEVEL[st] || 0) > r.wl) { r.wl = LEVEL[st]; r.worst = cid + ':' + c.k; } }
        }
      }
      return r;
    };
    const groups = [];
    for (let k = 0; k < 6; k++) groups.push(['glass.vault.s' + (k + 1), k, 'Vault glazing · sector ' + (k + 1), Array.from({ length: 16 }, (_, i) => 'glass.vault.c' + String(16 * k + i).padStart(2, '0')), 'structure.monitor_s' + (k + 1)]);
    for (const nm of ['pos', 'neg']) groups.push(['glass.cap.' + nm, 'garden', TG.get('glass.cap.' + nm).label, ['glass.cap.' + nm], 'structure.monitor_garden']);
    for (let k = 0; k < 6; k++) groups.push(['glass.spoke.' + L6[k], 'spokes', TG.get('glass.spoke.' + L6[k]).label, ['glass.spoke.' + L6[k]], 'structure.monitor_spokes']);
    for (const [id, sector, label, chunks, mon] of groups) {
      const tg = TG.get(id);
      // Note: PENETRATE: caps and spoke tubes are struck by FLIGHT's geometry (3-D footprint intercept); vault groups keep their chunk targets.
      const ext3 = tg && (tg.pane === 'cap' || tg.pane === 'spoke') && tg.geo.intercept;
      addEquip(id, { code: 'GLS_PANE', label, sector, room: label, subsystem: 'lifesupport', host: 'ctl.lifesupport', docTerminal: 'doc.lifesupport', groups: ['structure.glazing'], net: mon, alive: () => true, sensorAlive: () => monPowered(mon),
        exposure: ext3 ? [tg.zone] : [], exposureInfo: ext3 ? { area: tg.pane === 'cap' ? 2.5e5 : 1.1e5, shield: 0, vuln: 1, hardJ: 10, intercept: (ev) => interceptFor(tg, ev) } : undefined,
        obs: { state: () => groupStats(chunks).state, cracked_cells: () => groupStats(chunks).cracked, breached_cells: () => groupStats(chunks).breached, capped_cells: () => groupStats(chunks).capped, leak_area: () => +(groupStats(chunks).area * 1e4).toFixed(2), max_crack: () => Math.round(groupStats(chunks).maxA * 2000), worst_cell: () => groupStats(chunks).worst || 'none' } });
    }
    for (let k = 0; k < 6; k++) {
      const id = 'structure.gantry_s' + (k + 1);
      GPW[id] = attach(id, 's' + (k + 1), GANTRY.kW, 'aux', 3);
      addEquip(id, { code: 'GLS_SVC', label: 'Vault gantry · sector ' + (k + 1), kind: 'robot', sector: k, room: 'Vault rails · sector ' + (k + 1), subsystem: 'robotics', host: 'ctl.robotics', docTerminal: 'doc.robotics', groups: ['structure.gantries'], net: 'net.sector.' + (k + 1), alive: () => ganPowered(id) && ganRec(id).cond > 0.3,
        obs: { state: () => { const g = S.gantry[id]; return !g || !g.job ? 'idle' : g.job.stall ? 'stopped' : g.job.phase === 'travel' ? 'travelling' : 'working'; }, position: () => 'chunk ' + Math.round(ganRec(id).th / DTH), caps: () => ganRec(id).caps, spares: () => ganRec(id).spares, job: () => (S.gantry[id] && S.gantry[id].job ? S.gantry[id].job.op : 'none') },
        calls: { cap_cells: (a, o) => ganCall(id, 'cap_cells', a, o), replace_cell: (a, o) => ganCall(id, 'replace_cell', a, o) } });
    }
    for (const [id, v] of Object.entries(VESSELS)) {
      VPW[id] = attach(id, v.bus, v.coolKW, v.circuit, 2);
      addEquip(id, { code: 'VSL_MON', label: v.label, kind: 'vessel', sector: v.sector, room: v.room, subsystem: v.host === 'ctl.flight' ? 'flight' : 'lifesupport', host: v.host, docTerminal: 'doc.lifesupport', groups: ['structure.vessels'], net: netOf(v.sector === 'spindle' ? 3 : v.sector), alive: () => vesPowered(id) && !(S.ves[id] && S.ves[id].burst),
        obs: { pressure: () => vesP(id), temperature: () => (S.ves[id] ? S.ves[id].T : v.T0) - 273.15, fill: () => 100 * (S.ves[id] ? S.ves[id].fill : v.fill), relief_state: () => { const r = S.ves[id]; if (!r) return 'closed'; if (r.relief.every((x) => x !== 'ok')) return 'failed'; return r.lift ? 'lifting' : 'closed'; }, mawp: () => v.mawp, alarm_pressure: () => 0.95 * v.mawp, cooling: () => vesPowered(id) },
        calls: { vent: (a, o) => { const r = vesRec(id); if (!vesPowered(id)) { O.op.update(o, { status: 'failed', error: { code: 'E-LEK-1305', detail: 'vent valve has no supply' } }); return; } r.vent = true; ACTIVE = true; touch(); O.op.update(o, { status: 'done', note: 'vent valve open' }); }, close_vent: (a, o) => { const r = vesRec(id); r.vent = false; touch(); O.op.update(o, { status: 'done', note: 'vent valve closed' }); } } });
    }
    for (const [id, p] of Object.entries(PIPES)) {
      PPW[id] = attach(id, p.bus, 0.05, 'aux', 2);
      addEquip(id, { code: 'PIPE_SEG', label: p.label, kind: 'pipe', sector: p.sector, room: p.room, subsystem: p.cap === 'thermal' ? 'thermal' : p.cap === 'water' ? 'water' : 'lifesupport', host: p.host, docTerminal: 'doc.water', groups: ['structure.pipes'], net: netOf(p.sector), alive: () => pipePowered(id),
        obs: { pressure: () => (S.pipe[id] && S.pipe[id].isolated ? 0 : invLeft(p.inv) > 0 ? p.pKPa : 0), leak_rate: () => (S.pipe[id] ? (S.pipe[id].rate / MEDIUM[p.medium].rho) * 1000 : 0), isolated: () => !!(S.pipe[id] && S.pipe[id].isolated), leaked: () => (S.pipe[id] ? S.pipe[id].leaked / (MEDIUM[p.medium].rho / 1000) : 0) },
        settings: { auto_isolate: { get: () => (S.pipe[id] ? S.pipe[id].auto : true), set: (v) => { pipeRec(id).auto = !!v; touch(); } } },
        calls: {
          isolate: (a, o) => { const r = pipeRec(id); if (r.valve !== 'ok' || !pipePowered(id)) { O.op.update(o, { status: 'failed', error: { code: 'E-LEK-1308', detail: r.valve !== 'ok' ? 'valve seized' : 'valve supply lost' } }); return; } r.isolated = true; r.trapped = Math.min(r.trapped, p.segL); touch(); ACTIVE = true; O.op.update(o, { status: 'done', note: 'both valves closed' }); },
          restore: (a, o) => { const r = pipeRec(id); if (r.valve !== 'ok' || !pipePowered(id)) { O.op.update(o, { status: 'failed', error: { code: 'E-LEK-1308', detail: r.valve !== 'ok' ? 'valve seized' : 'valve supply lost' } }); return; } r.isolated = false; r.trapped = p.segL; r.detAt = 0; touch(); ACTIVE = true; O.op.update(o, { status: 'done', note: 'both valves open' + (r.hole > 0 && !r.patched ? ' · leak resumes' : '') }); },
        } });
    }
  }

  // ================================================================ module
  const api = {
    apply, stateOf, list, targets: targetRows,
    patch, clearDebris, heatInput, alarms, summary: (id) => (TG.get(id) ? summary(TG.get(id)) : null),
    log: () => S.log.slice(), materials: { PLY, GL, HULL: HW, GANTRY },
    // Note: test/dev facilities: pin the person's position for hazard checks (null = follow H.player.pos).
    debugPlayerPos(p) { S.pdbg = Array.isArray(p) ? p.slice() : null; },
    // Note: dev facility (relief-failure hook): debugVessel(id, {relief: 'seized'|'iced'|'ok', T: kelvin, fill}) sets a vessel's valves/temperature; the vessel physics then runs from that state (burst follows at the next 5 s step if above its rating).
    debugVessel(id, o = {}) {
      const v = VESSELS[id]; if (!v) return null;
      const r = vesRec(id); if (r.burst) return this.stateOf(id);
      if (o.relief) r.relief = r.relief.map(() => String(o.relief));
      if (Number.isFinite(o.T)) r.T = o.T;
      if (Number.isFinite(o.fill)) r.fill = clamp(o.fill, 0, 1);
      ACTIVE = true; touch();
      return { T: r.T, pressureKPa: vesP(id), liquidFrac: +liqFrac(v, r).toFixed(3), relief: r.relief.slice(), burstKPa: v.burst * r.shell };
    },
    pipes: () => Object.keys(PIPES), vessels: () => Object.keys(VESSELS), pipeGeo, pipeState: (id) => S.pipe[id] || null, jetPath: (id) => (S.pipe[id] && S.pipe[id].jet) || null,
    geo: (id) => GEO[ALIAS[id] || id] || null, tubePt, deckPt, roomPt, overpressure,
    // Note: PENETRATE: residual-path records and the plate/residual relations for tests.
    pen: (area) => S.pen.filter((r) => inArea(r, area)).map(penView), penModel: { PEN, DECK, YF, HALL_GLASS, GEO, hallCeil: (key) => hallCeil(key, DECK[key]), HUBP, HUBM, plate: penPlate, split: penSplit, intact: penIntact, residual: (m, v, vbl, plugKg) => (m / (m + plugKg)) * Math.sqrt(Math.max(0, v * v - vbl * vbl)), ground: groundAt, poncelet, crater: craterPi, surfHub: penSurfaceHub, trace: (label, pieces) => penRun('debug', pieces.map((q) => ({ pos: q.pos, dir: unit(q.dir), v: q.v, m: q.m, pk: { n: q.n || 1, m: q.m, rho: q.rho || 2700, d: q.d || sphD(q.m, q.rho || 2700), pos: q.pos.slice(), vel: unit(q.dir).map((x) => x * q.v), gen: 1, L: 0, src: 'debug', frag: 0 } })), label) }, // Note: PENETRATE: trace() follows given pieces from a point (tests only).
    get S() { return S; },
  };
  O.damage = api;
  H.addModule({
    name: 'ops-damage',
    order: 99.2,
    headless: true,
    label: 'Starting structural monitoring',
    init() {
      registerTargets();
      defineDiag();
      defineCatalogue();
      registerEquipment();
      defineDocs();
      O.world = O.world || {};
      Object.assign(O.world, {
        damage: (area) => damageRows().filter((r) => inArea(r, area)),
        glass: (paneId) => glassView(paneId),
        leaks: (area) => leakRows().filter((r) => inArea(r, area)),
        debris: (area) => debrisRows().filter((r) => inArea(r, area)),
        pen: (area) => S.pen.filter((r) => inArea(r, area)).map(penView),
      });
      O.onTick('environment', tick, 60, 'damage');
      if (O.native && typeof O.native.declare === 'function') O.native.declare('environment:damage', 'physics', 'Structure, glazing, pipe, vessel and penetration damage integration (cracks, leaks, pools, residual flight); no station decisions.', 'damage');
      H.events.on('ops-event', onFlightEvent);
      O.persist.register('damage', {
        save: () => JSON.parse(JSON.stringify(S)),
        load(d) {
          if (!d || d.v !== 1) throw new Error('damage save version ' + (d && d.v) + ' unsupported');
          S = Object.assign(fresh(), JSON.parse(JSON.stringify(d)));
          ACTIVE = true; touch();
        },
      });
    },
    lateInit() {
      // Note: the world views may have been replaced by a later owner; re-attach ours.
      if (O.world && !O.world.pen) O.world.pen = (area) => S.pen.filter((r) => inArea(r, area)).map(penView);
      if (O.world && !O.world.glass) Object.assign(O.world, { damage: (area) => damageRows().filter((r) => inArea(r, area)), glass: glassView, leaks: (area) => leakRows().filter((r) => inArea(r, area)), debris: (area) => debrisRows().filter((r) => inArea(r, area)) });
    },
  });
})();
} catch (e) { __halcyonFileError("92-ops-damage.js", e); } }
