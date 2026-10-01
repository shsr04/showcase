'use strict';
/* ==== 50-garden.js ==== */
window.__halcyonFile = "50-garden.js";
{ try {
// Note: GARDEN module: terrain (valley, terraces, cliffs, plateau), river loop with wetland, streams and falls, kiosks, central-lift plazas,
// Note: fountains, bridges, specimen domes, garden cycles, props, planting, life particles, physics, places and labels.
(() => {
  const C = H.C, geo = H.geo, M = H.M, v3 = H.v3, m4 = H.m4;
  const Z = C.ZONE_GARDEN, DEG = C.DEG, TAU = C.TAU, PI = Math.PI;
  const R0 = C.GARDEN_RHO0, RS = C.SPHERE_INNER;
  const FL = H.mat.FLAG;
  const PAT = 80;
  const NIGHT = Z | FL.NIGHT_EMISSIVE;
  const ad = M.angleDiff, wrapT = M.wrapAngle, sm = M.smoothstep, lerp = M.lerp;
  const shell = (y) => Math.sqrt(Math.max(0, RS * RS - y * y));

  // ---------------------------------------------------------------- layout
  const BENDS = [100 * DEG, 250 * DEG, 330 * DEG];
  const KOI = BENDS[0], WETLAND = BENDS[1];
  const H_W = 2.0, WATER_RHO = R0 - H_W;
  const riverY = (th) => 45 * Math.cos(6 * th) + 8 * Math.sin(13 * th + 1.1);
  const riverDY = (th) => -270 * Math.sin(6 * th) + 104 * Math.cos(13 * th + 1.1);
  const bendK = (th) => { let k = 0; for (let i = 0; i < 3; i++) { const d = ad(th, BENDS[i]) / 0.06; k += Math.exp(-d * d); } return k; };
  const riverW = (th) => 13 + 3 * Math.sin(5 * th + 0.7) + 5 * bendK(th);

  const TB = [120, 130, 140, 150, 160, 170, 180, 190];
  const TH = TB.map((b, i) => R0 - shell(i < 7 ? TB[i + 1] : 205) + 2);
  const TRHO = TH.map((h) => R0 - h);
  const PLAT = R0 - shell(250) + 1;
  const faceY = (th) => M.clamp(202 + 1.6 * H.noise.fbmCyl(th, 0, R0, 0.015, 2), 200.6, 203.5);

  const STREAMS = [[12, 1], [132, 1], [252, 1], [42, -1], [162, -1], [282, -1]].map(([d, s]) => ({ th: d * DEG, sgn: s }));
  const FOUNTAIN = { th: 0, y: 28 };
  const DOMES = [{ th: 150 * DEG, y: 62 }, { th: 295 * DEG, y: -64 }, { th: 20 * DEG, y: 78 }];
  const GROVE = { th: 200 * DEG, y: 155, t: 3 };
  const ALLOT = { th: 75 * DEG, y: -145, t: 2 };
  const COMPOST = { th: 75 * DEG + 57 / TRHO[2], y: -145 };
  const COOP = { th: 165 * DEG, y: 135, t: 1 };
  const FAN_GRILLES = [];
  const HIVES = { th: 305 * DEG, y: 95 };
  const BAMBOO = { th0: 172 * DEG, th1: 188 * DEG, y0: -100, y1: -62 };
  const PALMS = { th: 330 * DEG };
  const CLIFT = C.CLIFT_END_THETA;

  const PADS = [];
  for (let k = 0; k < 6; k++) PADS.push({ th: C.SPOKE_THETA[k], y: 0, r: 20, b: 12, h: 0, kind: 'kiosk' });
  for (const th of CLIFT) PADS.push({ th, y: 0, r: 16, b: 10, h: 0, kind: 'clift' });

  // Note: features on terrace treads keep stairs away and switch the tread to lawn.
  const TREAD_FEATS = [
    { th: GROVE.th, y: GROVE.y, half: 22 }, { th: ALLOT.th, y: ALLOT.y, half: 62 }, { th: COOP.th, y: COOP.y, half: 16 },
  ];
  const LAWN_FEATS = [TREAD_FEATS[0], TREAD_FEATS[2]];

  // ---------------------------------------------------------------- stairs
  const STAIR_W = 1.5;
  const stairN = TH.slice(0, 7).map((h, i) => Math.round((TAU * TRHO[i]) / 50));
  const stairSkip = new Set();
  const stairTheta = (i, j) => ((j + (i & 1) * 0.5) * TAU) / stairN[i];
  function stairIndex(i, th) {
    const n = stairN[i];
    const j = Math.round((wrapT(th) * n) / TAU - (i & 1) * 0.5);
    return ((j % n) + n) % n;
  }
  function stairDist(i, th, sgn) {
    const j = stairIndex(i, th);
    if (stairSkip.has((sgn > 0 ? 0 : 50000) + i * 1000 + j)) return 1e9;
    return Math.abs(ad(th, stairTheta(i, j))) * TRHO[i];
  }
  for (const sgn of [1, -1]) for (let i = 0; i < 7; i++) for (let j = 0; j < stairN[i]; j++) {
    const th = stairTheta(i, j), ym = sgn * (TB[i] + 5);
    let skip = STREAMS.some((s) => s.sgn === sgn && Math.abs(ad(th, s.th)) * TRHO[i] < 12);
    for (const f of TREAD_FEATS) if (Math.sign(f.y) === sgn && Math.abs(Math.abs(f.y) - Math.abs(ym)) < 16 && Math.abs(ad(th, f.th)) * TRHO[i] < f.half + 6) skip = true;
    if (skip) stairSkip.add((sgn > 0 ? 0 : 50000) + i * 1000 + j);
  }

  // ---------------------------------------------------------------- paths and tread kinds
  function pathD(th, y) {
    const ay = Math.abs(y);
    let d = ay - 1.7;
    if (ay < 120) {
      const m = (((th + PI / 6) % (PI / 3)) + PI / 3) % (PI / 3) - PI / 6;
      if (y < 0 && y > -118) d = Math.min(d, Math.abs(m) * R0 - 1.3);
      const m2 = ((th % (PI / 3)) + PI / 3) % (PI / 3) - PI / 6;
      if (y > 0 && y < 118) d = Math.min(d, Math.abs(m2) * R0 - 1.3);
      d = Math.min(d, Math.abs(y - (riverY(th) + 0.5 * riverW(th) + 6.5)) - 1.3);
    }
    return d;
  }
  function ghash(i, b, s) {
    let h = (Math.imul(i, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(s + 1, 83492791)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }
  // Note: true when a tread block is planted with crop rows (the terrain shader uses the same hash).
  function cropTread(i, th, y) {
    for (const f of LAWN_FEATS) if (Math.sign(f.y) === Math.sign(y) && Math.abs(Math.abs(f.y) - Math.abs(y)) < 6 && Math.abs(ad(th, f.th)) * TRHO[i] < f.half) return false;
    const b = Math.floor((wrapT(th) * TRHO[i]) / 40);
    return ghash(i, b, y < 0 ? -1 : 1) % 10 < 6;
  }

  // ---------------------------------------------------------------- terrain height (altitude above GARDEN_RHO0)
  const hills = (th, y) => 1.8 * (H.noise.fbmCyl(th, y, R0, 0.011, 3) + 0.2);
  const INFO = { water: NaN, surf: 'grass' };
  function terrainH(th, y, info) {
    const ay = Math.abs(y), sgn = y < 0 ? -1 : 1;
    let h, surf = 'grass', water = NaN;
    const yr = riverY(th), w = riverW(th), dR = Math.abs(y - yr) - w / 2;
    if (ay < 120) {
      h = RS - shell(y) + hills(th, y) * sm(118, 98, ay);
      if (dR < 26) h = lerp(h, Math.max(h, H_W + 0.7), sm(26, 5, dR));
      for (let i = 0; i < PADS.length; i++) {
        const p = PADS[i], lim = p.r + p.b, dy = y - p.y;
        if (dy > lim || dy < -lim) continue;
        const ds = ad(th, p.th) * R0;
        if (ds > lim || ds < -lim) continue;
        const d = Math.sqrt(ds * ds + dy * dy);
        if (d < lim) { h = lerp(h, p.h, sm(lim, p.r, d)); if (d < p.r) surf = 'stone'; }
      }
      const wd = Math.abs(ad(th, WETLAND)) * R0;
      if (wd < 34) {
        const y0 = yr - w / 2;
        if (y < y0 + 1 && y > y0 - 18) {
          const k = sm(34, 24, wd) * sm(y0 - 18, y0 - 12, y);
          if (k > 0) { h = lerp(h, H_W - 0.25, k); if (h < H_W) water = H_W; }
        }
      }
      if (dR < 0) {
        const q = Math.abs(y - yr) / (w / 2);
        let bed = H_W - 0.1 - 0.8 * (1 - q * q);
        const bk = bendK(th);
        if (bk > 0.02 && y < yr && Math.abs(ad(th, WETLAND)) > 0.1) bed = lerp(bed, H_W + 0.12, Math.min(1, bk) * sm(0.3, 0.8, q));
        h = bed;
        water = H_W;
      } else {
        const bw = Math.max(3.5, (h - H_W) * 1.3);
        if (dR < bw) h = lerp(H_W - 0.1, h, sm(0, bw, dR));
      }
      if (surf === 'grass' && info && pathD(th, y) < 0) surf = 'soil';
    } else if (ay >= 190) {
      const fy = faceY(th);
      if (ay < fy) { h = TH[7]; surf = 'soil'; }
      else if (ay < fy + 1.4) { h = lerp(TH[7], PLAT, sm(fy, fy + 1.4, ay)); surf = 'stone'; }
      else { h = PLAT + 1.4 * Math.abs(H.noise.fbmCyl(th, y, R0, 0.03, 2)) * sm(249, 246, ay); surf = 'stone'; }
    } else {
      const i = Math.floor((ay - 120) / 10), u = ay - TB[i];
      h = TH[i]; surf = 'soil';
      if (u > 9.2) { h = lerp(TH[i], TH[i + 1], sm(9.2, 10, u)); surf = 'stone'; }
      if (u > 1.2 && stairDist(i, th, sgn) < STAIR_W) { h = lerp(TH[i], TH[i + 1], Math.min(1, (u - 1.2) / 8.8)); surf = 'stone'; }
    }
    if (ay > 8 && ay < 247 && Number.isNaN(water)) {
      for (let k = 0; k < STREAMS.length; k++) {
        const s = STREAMS[k];
        if (s.sgn !== sgn) continue;
        const ds = Math.abs(ad(th, s.th)) * (R0 - h);
        if (ds > 2.4 || sgn * (y - yr) < w / 2 - 1.5) continue;
        if (ds < 1.6) { water = h - 0.4; surf = 'water'; }
        h -= 0.75 * (1 - sm(0.9, 2.4, ds));
        break;
      }
    }
    if (info) { info.water = water; info.surf = surf; }
    return h;
  }
  const groundRho = (th, y) => R0 - terrainH(th, y);
  const onGround = (th, y, lift = 0, out) => geo.cyl(th, y, R0 - terrainH(th, y) - lift, out);
  const frameAt = (th, y, yaw = 0, lift = 0, scale = 1) => geo.basis(onGround(th, y, lift), yaw, scale);

  // Note: pads whose height follows the surrounding terrain (fountain plaza and dome floors).
  { const h = terrainH(FOUNTAIN.th, FOUNTAIN.y); PADS.push({ th: FOUNTAIN.th, y: FOUNTAIN.y, r: 11, b: 5, h, kind: 'fountain' }); }
  for (const d of DOMES) { const h = terrainH(d.th, d.y); d.h = h; PADS.push({ th: d.th, y: d.y, r: 12, b: 8, h, kind: 'dome' }); }
  FOUNTAIN.h = PADS[PADS.length - 4].h;

  // Note: kiosk cab well (shared with 60-elevators): opening r = CAB_R + 0.3 plus rail slots at lathe angle +-pi/2 (world +-Y) out to slotR.
  const KWELL = { r: C.CAB_R + 0.3, slotR: 5.8, slotA: 0.16 };
  const kioskWell = (s, y) => { const r = Math.hypot(s, y); return r < KWELL.r + 0.15 || (r < KWELL.slotR + 0.15 && Math.atan2(Math.abs(s), Math.abs(y)) < KWELL.slotA + 0.03); };
  // Note: refuge stair openings (s along +t around the kiosk, y); terrain cells over them are dropped.
  const REFUGES = C.SPOKE_THETA.map((th) => ({ th: th - 4 / R0, y: -14, hs: 1.3, hy: 3 }));

  // ---------------------------------------------------------------- bridges, stepping stones, footbridges
  const BRIDGES = [];
  {
    const dR0 = (th) => Math.abs(riverY(th)) - riverW(th) / 2;
    let prev = riverY(0);
    for (let i = 1; i <= 6000; i++) {
      const th = (i / 6000) * TAU, cur = riverY(th);
      if ((prev < 0) !== (cur < 0)) {
        let a = th - TAU / 6000, b = th;
        for (let k = 0; k < 30; k++) { const m = (a + b) / 2; if ((riverY(a) < 0) === (riverY(m) < 0)) a = m; else b = m; }
        const c = (a + b) / 2;
        let t0 = c, t1 = c;
        while (dR0(t0) < 4.2) t0 -= 0.2 / R0;
        while (dR0(t1) < 4.2) t1 += 0.2 / R0;
        BRIDGES.push({ th0: t0, dth: t1 - t0, hA: terrainH(t0, 0), hB: terrainH(t1, 0), arch: 1.3 });
      }
      prev = cur;
    }
  }
  const deckH = (b, u) => lerp(b.hA, b.hB, u) + b.arch * Math.sin(PI * u);
  const STONES = [];
  for (const bth of [BENDS[0], BENDS[2]]) {
    const yr = riverY(bth), w = riverW(bth);
    for (let y = yr - w / 2 + 0.3, k = 0; y < yr + w / 2 - 0.2; y += 1.05, k++) STONES.push({ th: bth + (H.hash(k + 17) - 0.5) * 0.9 / R0, y, r: 0.48, top: H_W + 0.2 });
  }
  const FOOTB = [];
  for (const s of STREAMS) {
    if (s.sgn < 0) continue;
    const yp = riverY(s.th) + 0.5 * riverW(s.th) + 6.5;
    FOOTB.push({ th: s.th, y: yp, h: Math.max(terrainH(s.th + 3.2 / R0, yp), terrainH(s.th - 3.2 / R0, yp)) + 0.18 });
  }
  // Note: boardwalks where the central path runs into water beside a bridge (the wetland bend): flat deck 0.2 m above the water, a 5 m ramp onto dry ground, the bridge end raised to match.
  const BOARDW = [];
  {
    const wetAt = (th, y) => { const h = terrainH(th, y, INFO); return !Number.isNaN(INFO.water) && INFO.water > h + 0.01 ? INFO.water : NaN; };
    for (const b of BRIDGES) for (const end of [0, 1]) {
      const dir = end ? 1 : -1, t0 = b.th0 + (end ? b.dth : 0);
      let last = -1, wl = -Infinity;
      for (let d = 0.2; d < 45; d += 0.2) {
        let wet = false;
        for (const y of [-1.4, 0, 1.4]) { const w = wetAt(t0 + (dir * d) / R0, y); if (!Number.isNaN(w)) { wet = true; wl = Math.max(wl, w); } }
        if (wet) last = d; else if (d - last > 1.2 && last > 0) break; else if (last < 0 && d > 1.2) break;
      }
      if (last < 0) continue;
      const hw = wl + 0.2, L = last + 1.0, RAMP = 5.0, tFar = t0 + (dir * (L + RAMP)) / R0;
      BOARDW.push({ t0, dir, L, RAMP, hw, tFar, hFar: terrainH(tFar, 0) });
      if (end) b.hB = Math.max(b.hB, hw); else b.hA = Math.max(b.hA, hw);
    }
  }
  const bwH = (w, d) => (d <= w.L ? w.hw : lerp(w.hw, w.hFar, sm(0, 1, (d - w.L) / w.RAMP)));
  const OVR = { h: 0, surf: 'stone' };
  function overlay(th, y) {
    if (y < 1.45 && y > -1.45) for (const w of BOARDW) {
      const d = ad(th, w.t0) * R0 * w.dir;
      if (d >= 0 && d <= w.L + w.RAMP) { OVR.h = bwH(w, d); OVR.surf = 'wood'; return OVR; }
    }
    if (y < 1.7 && y > -1.7) for (const b of BRIDGES) {
      const u = ad(th, b.th0) / b.dth;
      if (u >= 0 && u <= 1) { OVR.h = deckH(b, u); OVR.surf = 'stone'; return OVR; }
    }
    for (const f of FOOTB) if (Math.abs(y - f.y) < 1.4 && Math.abs(ad(th, f.th)) * R0 < 2.7) { OVR.h = f.h; OVR.surf = 'wood'; return OVR; }
    for (const s of STONES) {
      const ds = ad(th, s.th) * R0, dy = y - s.y;
      if (ds * ds + dy * dy < s.r * s.r) { OVR.h = s.top; OVR.surf = 'stone'; return OVR; }
    }
    return null;
  }

  // ---------------------------------------------------------------- misting masts (X43): scheduled irrigation mist over the valley meadows
  const MASTS = [];
  const IRR = { radius: 11 };
  // Note: spray gain and ground wetness follow the ship's misting schedule (H.env.rain / H.env.wet from 05-time), so sound, masts, drizzle and sheen agree.
  // Note: with the water plant present, each mast's spray is its actual misting output (H.ops.world.misting(i)); H.env.rain/wet then carry the plant's mean output (89-ops-bind), not the schedule.
  const plantMist = () => { const W = H.ops && H.ops.world; return W && typeof W.misting === 'function' ? W : null; };
  function mastOutput(i) {
    const W = plantMist();
    if (!W) return null;
    try { const v = W.misting(i); return Number.isFinite(v) ? M.saturate(v) : null; } catch (e) { return null; }
  }
  function irrigation(m, h, out) {
    const e = H.env, W = plantMist();
    const mv = m && W ? mastOutput(MASTS.indexOf(m)) : null;
    out.gain = mv !== null ? mv : M.saturate(e.rain || 0);
    out.wet = W ? M.saturate(e.wet || 0) : M.saturate(Math.max(e.wet || 0, e.rainForce == null ? wetAt(h) : 0));
    return out;
  }
  // Note: wetness implied by the schedule history (same wet/dry constants as 05-time), so a clock jump right after a misting run still finds wet paths.
  function wetAt(h) {
    const S = H.env.rainSchedule || [];
    let w = 0;
    for (const s of S) {
      const a = s[0], b = s[1] < s[0] ? s[1] + 24 : s[1], k = s[2] === undefined ? 1 : s[2];
      for (let d = 0; d < 2; d++) {
        const hh = h + 24 * d;
        if (hh < a) continue;
        const peak = Math.min(1, 0.4 + k) * (1 - Math.exp(-Math.max(0, Math.min(hh, b) - a) / 0.1));
        w = Math.max(w, hh <= b ? peak : peak * Math.exp(-(hh - b) / 1.2));
      }
    }
    return w;
  }
  for (let k = 0; k < 6; k++) for (const sg of [1, -1]) {
    let best = null;
    for (const [ds, dy] of [[34, 6], [34, 8], [42, 6], [42, 9], [26, 7], [50, 8]]) {
      const th = wrapT(C.SPOKE_THETA[k] + (sg * ds) / R0), y = -sg * dy;
      if (clearAt(th, y, 2.2) && Math.abs(hills(th, y)) < 3) { best = { th, y }; break; }
    }
    if (best) MASTS.push({ th: best.th, y: best.y, k, gain: 0, wet: 0, handle: null });
  }

  // ---------------------------------------------------------------- terrain shading (pattern 80) and night lights
  const f6 = (x) => x.toFixed(6);
  const PADS_GLSL = () => PADS.map((p) => `vec4(${f6(p.th)}, ${f6(p.y)}, ${f6(p.r)}, 0.0)`).join(', ');
  const riverGLSL = `
float garden_ad(float a, float b) { return mod(a - b + PI, TAU) - PI; }
float garden_riverY(float th) { return 45.0 * cos(6.0 * th) + 8.0 * sin(13.0 * th + 1.1); }
float garden_riverW(float th) {
  float k = 0.0;
  float d = garden_ad(th, ${f6(BENDS[0])}) / 0.06; k += exp(-d * d);
  d = garden_ad(th, ${f6(BENDS[1])}) / 0.06; k += exp(-d * d);
  d = garden_ad(th, ${f6(BENDS[2])}) / 0.06; k += exp(-d * d);
  return 13.0 + 3.0 * sin(5.0 * th + 0.7) + 5.0 * k;
}`;
  H.mat.addPattern(PAT, `
  float th = thetaOf(wp), y = wp.y, ay = abs(y);
  float rho = length(wp.xz), h = GARDEN_RHO0 - rho;
  vec2 p = vec2(th * GARDEN_RHO0, y);
  float up1 = dot(n, up);
  // Note: derivative-based fades are computed here, outside every branch and loop (FXC flattens branches that contain them).
  vec2 uvP = surfUV(wp, n, 1.0);
  uvP.x += 0.5 * floor(uvP.y);
  float fadeP = patternFade(uvP);
  vec2 uvR = surfUV(wp, n, 0.6) * vec2(0.5, 1.0);
  uvR.x += 0.5 * floor(uvR.y);
  float fadeR = patternFade(uvR);
  float n1 = fbm2(p * 0.035, 3), n2 = vnoise2(p * 0.8), n3 = vnoise2(p * 3.1);
  vec3 col = mix(vec3(0.07, 0.16, 0.03), vec3(0.17, 0.25, 0.05), saturate(0.5 + 0.7 * n1)) * (0.82 + 0.32 * n2);
  float rough = 0.93, paved = 0.0;
  float fl = step(0.8, vnoise2(p * 2.1 + 17.0)) * smoothstep(0.1, 0.45, n1) * step(ay, 118.0);
  col = mix(col, mix(vec3(0.75, 0.62, 0.12), vec3(0.62, 0.2, 0.42), step(0.5, vnoise2(p * 0.21))), fl * 0.5);
  if (ay < 120.0) {
    float yr = garden_riverY(th), w = garden_riverW(th), dR = abs(y - yr) - 0.5 * w;
    float pk = 1.0 - smoothstep(-0.2, 0.2, garden_pathD(th, y) + 0.18 * (n3 - 0.5));
    col = mix(col, vec3(0.40, 0.32, 0.22) * (0.85 + 0.25 * n2), pk);
    paved = pk;
    // Note: the loop only finds the (last) pad under the point; paving is shaded once afterwards.
    float pdd = -1.0, prad = 0.0;
    for (int i = LOOP_ZERO; i < ${PADS.length}; i++) {
      vec4 pd = G_PADS[i];
      float dd = length(vec2(garden_ad(th, pd.x) * GARDEN_RHO0, y - pd.y));
      if (dd < pd.z) { pdd = dd; prad = pd.z; }
    }
    if (pdd >= 0.0) {
      vec2 f = abs(fract(uvP) - 0.5);
      float joint = smoothstep(0.46, 0.5, max(f.x, f.y)) * fadeP;
      float ring = smoothstep(prad - 0.7, prad - 0.35, pdd);
      col = mix(vec3(0.60, 0.58, 0.53) * (0.9 + 0.15 * n3), vec3(0.30, 0.29, 0.27), max(joint * 0.7, ring * 0.6));
      rough = 0.72;
      paved = 1.0;
    }
    if (dR < 3.5) { float wet = 1.0 - smoothstep(-0.5, 3.5, dR); col = mix(col, vec3(0.16, 0.13, 0.09), wet * 0.8); rough = mix(rough, 0.45, wet); }
    bool wetZone = dR < 0.3 || (abs(garden_ad(th, ${f6(WETLAND)})) * GARDEN_RHO0 < 34.0 && y < yr && y > yr - 0.5 * w - 18.0);
    if (wetZone && h < ${f6(H_W)} + 0.05) {
      // Note: fine mixed gravel and silt (soft multi-scale noise; a hard step read as camouflage), gentle caustics only under real depth.
      float gv = vnoise2(p * 11.0) * 0.55 + vnoise2(p * 29.0) * 0.3 + vnoise2(p * 2.3) * 0.15;
      vec3 g = mix(vec3(0.24, 0.22, 0.19), vec3(0.38, 0.35, 0.30), smoothstep(0.3, 0.75, gv)) * (0.88 + 0.24 * n3);
      col = mix(col, g, smoothstep(${f6(H_W)} + 0.05, ${f6(H_W)} - 0.15, h));
      float c = caustics(p * 1.6, timeSec());
      col *= 1.0 + c * 0.4 * interiorDaylight() * smoothstep(${f6(H_W)} - 0.1, ${f6(H_W)} - 0.5, h);
    }
  } else if (h > G_PLAT - 0.3) {
    col = mix(vec3(0.26, 0.25, 0.22), vec3(0.38, 0.36, 0.31), n2) * (0.85 + 0.3 * n3);
    col = mix(col, vec3(0.1, 0.17, 0.05) * (0.8 + 0.4 * n2), smoothstep(0.75, 0.95, up1) * smoothstep(-0.2, 0.3, n1));
  } else if (ay < 206.0) {
    int ti = clamp(int((ay - 120.0) / 10.0), 0, 7);
    float trho = GARDEN_RHO0 - G_TH[ti];
    int blk = int(floor(mod(th, TAU) * trho / 40.0));
    bool crops = (garden_hash(ti, blk, y < 0.0 ? -1 : 1) % 10u) < 6u;
    for (int i = LOOP_ZERO; i < 2; i++) { vec3 lf = G_LAWN[i]; if (sign(lf.y) == sign(y) && abs(abs(lf.y) - ay) < 6.0 && abs(garden_ad(th, lf.x)) * trho < lf.z) crops = false; }
    if (crops && ti < 7) {
      float row = smoothstep(0.25, 0.5, abs(fract(ay * 0.5) - 0.5));
      col = mix(vec3(0.24, 0.16, 0.09) * (0.85 + 0.3 * n3), col * 1.1, row * 0.8);
    }
  }
  float steep = 1.0 - smoothstep(0.6, 0.8, up1);
  if (steep > 0.0) {
    float strata = fbm2(vec2(p.x * 0.05, rho * 0.9 + 3.0 * n1), 3);
    vec3 rock = mix(vec3(0.24, 0.22, 0.20), vec3(0.42, 0.38, 0.32), saturate(0.5 + 0.8 * strata)) * (0.75 + 0.35 * n3);
    rock = mix(rock, vec3(0.12, 0.2, 0.07), smoothstep(0.35, 0.7, vnoise2(vec2(p.x * 0.3, rho * 0.4))) * 0.55);
    if (ay > 119.0 && ay < 200.0) {
      vec2 f = abs(fract(uvR) - 0.5);
      float jn = smoothstep(0.38, 0.5, max(f.x * 1.0, f.y)) * fadeR;
      rock = mix(vec3(0.40, 0.37, 0.32) * (0.8 + 0.35 * vnoise2(floor(uvR) * 0.7)), vec3(0.2, 0.19, 0.17), jn * 0.8);
      rock = mix(rock, vec3(0.12, 0.18, 0.07), smoothstep(0.55, 0.8, vnoise2(p * 0.4)) * 0.4);
    }
    col = mix(col, rock, steep);
    rough = mix(rough, 0.85, steep);
  }
  for (int i = LOOP_ZERO; i < 6; i++) {
    vec2 st = G_STREAMS[i];
    if (st.y * y > 8.0 && abs(garden_ad(th, st.x)) * rho < 1.7) col = mix(vec3(0.34, 0.32, 0.28), vec3(0.2, 0.19, 0.17), step(0.5, vnoise2(p * 5.0)));
  }
  // Note: misting wetness (X43, uGardenWx.x) and dawn dew (X41, .y): darker, glossier ground; paths and paving shine most.
  float wv = max(uGardenWx.x * (1.0 - 0.5 * steep), uGardenWx.y * 0.55 * (1.0 - steep));
  float pud = paved * smoothstep(0.35, 0.75, n2 * 0.6 + n3 * 0.4);
  s.albedo = col * (1.0 - wv * mix(0.15, 0.42, paved));
  s.rough = mix(rough, mix(0.66, mix(0.3, 0.08, pud), paved), wv);
  s.metal = 0.0;
`, `#include CAUSTICS
const vec4 G_PADS[${PADS.length}] = vec4[${PADS.length}](${PADS_GLSL()});
const float G_TH[8] = float[8](${TH.map(f6).join(', ')});
const float G_PLAT = ${f6(PLAT)};
const vec3 G_LAWN[2] = vec3[2](${LAWN_FEATS.map((f) => `vec3(${f6(f.th)}, ${f6(f.y)}, ${f6(f.half)})`).join(', ')});
const vec2 G_STREAMS[6] = vec2[6](${STREAMS.map((s) => `vec2(${f6(s.th)}, ${s.sgn.toFixed(1)})`).join(', ')});
${riverGLSL}
// Note: set per draw by the terrain item (garden updateClimate); 0 in any other program that never sets it.
uniform vec2 uGardenWx;
uint garden_hash(int i, int b, int s) {
  uint h = (uint(i) * 73856093u) ^ (uint(b) * 19349663u) ^ (uint(s + 1) * 83492791u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
float garden_pathD(float th, float y) {
  float ay = abs(y);
  float d = ay - 1.7;
  if (ay < 120.0) {
    float m = mod(th + PI / 6.0, PI / 3.0) - PI / 6.0;
    if (y < 0.0 && y > -118.0) d = min(d, abs(m) * GARDEN_RHO0 - 1.3);
    float m2 = mod(th, PI / 3.0) - PI / 6.0;
    if (y > 0.0 && y < 118.0) d = min(d, abs(m2) * GARDEN_RHO0 - 1.3);
    d = min(d, abs(y - (garden_riverY(th) + 0.5 * garden_riverW(th) + 6.5)) - 1.3);
  }
  return d;
}`);

  const NPL = Math.round((TAU * R0) / 12), NPR = Math.round((TAU * R0) / 14);
  H.mat.addLight('gardenLanterns', `
  if (zone != ZONE_GARDEN) return vec3(0.0);
  float ll = lampLevel(wp);
  if (ll < 0.01) return vec3(0.0);
  float rho = length(wp.xz);
  float hh = GARDEN_RHO0 - rho;
  float ay = abs(wp.y);
  if (ay > 124.0 || hh > 16.0) return vec3(0.0);
  float th = thetaOf(wp);
  float hz = max(hh - 4.5, 0.0);
  float P = TAU / ${NPL}.0;
  float ds = (mod(th, P) - 0.5 * P) * rho;
  float dy = ay - 2.3;
  float acc = 1.4 / (1.0 + (ds * ds + dy * dy + hz * hz) * 0.7);
  float m = (mod(th + PI / 6.0, PI / 3.0) - PI / 6.0) * rho;
  acc += 5.0 / (1.0 + (m * m + wp.y * wp.y + hz * hz) * 0.06);
  float k = 0.0, d;
  d = mod(th - ${f6(BENDS[0])} + PI, TAU) - PI; d /= 0.06; k += exp(-d * d);
  d = mod(th - ${f6(BENDS[1])} + PI, TAU) - PI; d /= 0.06; k += exp(-d * d);
  d = mod(th - ${f6(BENDS[2])} + PI, TAU) - PI; d /= 0.06; k += exp(-d * d);
  float yp = 45.0 * cos(6.0 * th) + 8.0 * sin(13.0 * th + 1.1) + 0.5 * (13.0 + 3.0 * sin(5.0 * th + 0.7) + 5.0 * k) + 8.1;
  float P2 = TAU / ${NPR}.0;
  float ds2 = (mod(th, P2) - 0.5 * P2) * rho;
  float dy2 = wp.y - yp;
  acc += 1.4 / (1.0 + (ds2 * ds2 + dy2 * dy2 + hz * hz) * 0.7);
  float nd = 0.3 + 0.7 * max(dot(n, upAt(wp)), 0.0);
  return lampColor() * ll * acc * nd * 0.8;
`);

  // ---------------------------------------------------------------- mesh helpers
  const NSEC = 24;
  const secs = new Array(NSEC).fill(null);
  const smb = (th) => { const i = Math.floor((wrapT(th) / TAU) * NSEC) % NSEC; return secs[i] || (secs[i] = new H.MeshBuilder(16384)); };
  function flushSecs() { for (let i = 0; i < NSEC; i++) if (secs[i] && secs[i].indexCount) { H.render.addStatic({ mesh: secs[i].upload(), castShadow: true }); secs[i] = null; } }
  const T = (x, y, z) => m4.fromTranslation(m4.create(), [x, y, z]);
  const S3 = (x, y, z) => m4.fromScale(m4.create(), x, y, z);
  const RY = (a) => m4.fromRotY(m4.create(), a);
  const obstacles = [];
  // Note: every sign/panel/plaque with its mount (item 3 sweep; read by tests/r3-garden-signs.js).
  const SIGNS = [];
  const sOf = (th) => wrapT(th) * R0;
  const circleObs = (th, y, r, hMax, tag = 'garden') => obstacles.push({ type: 'circle', s: sOf(th), y, r, hMax, tag });

  // Note: X28 garden seats: the bench front is local -Z of its placement frame, the seat board at 0.46 m.
  function benchSeat(Mf) {
    if (!H.seats) return;
    const Y = v3.normalize([0, 0, 0], [-Mf[8], -Mf[9], -Mf[10]]);
    H.seats.add({ pos: [Mf[12], Mf[13], Mf[14]], Y, h: 0.46, w: 0.7, front: 0.7, label: 'Sit' });
  }
  // Note: bench footprint (1.6 x 0.6 m incl. legs and backrest), long side along s, or along y when across.
  const benchObs = (th, y, across) => obstacles.push({ type: 'box', s: sOf(th), y, hw: across ? 0.32 : 0.82, hd: across ? 0.82 : 0.32, hMax: 0.9, tag: 'garden' });
  function bench(mb) {
    mb.setColor(0x8a6440, 0.7).setMat(0, 0, 4, Z);
    for (let k = 0; k < 4; k++) mb.box([0, 0.46, -0.2 + k * 0.12], [0.9, 0.025, 0.05]);
    for (let k = 0; k < 3; k++) mb.box([0, 0.62 + k * 0.13, 0.28], [0.9, 0.05, 0.02]);
    mb.setColor(0x33373b, 0.45).setMat(0.8, 0, 2, Z);
    for (const x of [-0.75, 0.75]) { mb.box([x, 0.22, -0.02], [0.04, 0.22, 0.25]); mb.box([x, 0.66, 0.29], [0.035, 0.24, 0.03]); }
  }
  function stoneLantern(mb) {
    mb.setColor(0x9a968c, 0.85).setMat(0, 0, 0, Z);
    mb.cylinder(0.35, 0.18, 6);
    mb.cylinder(0.12, 0.8, 6, { y0: 0.18 });
    mb.box([0, 1.02, 0], [0.3, 0.05, 0.3]);
    mb.box([0, 1.43, 0], [0.3, 0.05, 0.3]);
    mb.cone(0.5, 0.35, 4, { y0: 1.46, phi0: PI / 4 });
    mb.sphere(0.07, 6, 4, { center: [0, 1.86, 0] });
    mb.setColor(0xffc27a, 0.6).setMat(0, 0.55, 0, NIGHT);
    mb.box([0, 1.23, 0], [0.2, 0.16, 0.2]);
    mb.setColor(0x9a968c, 0.85).setMat(0, 0, 0, Z);
    for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]]) mb.box([x, 1.23, z], [0.05, 0.17, 0.05]);
  }
  function bollard(mb) {
    mb.setColor(0x3a3e42, 0.5).setMat(0.7, 0, 2, Z);
    mb.cylinder(0.07, 0.62, 6);
    mb.setColor(0xfff0d0, 0.5).setMat(0, 0.5, 0, NIGHT);
    mb.cylinder(0.075, 0.1, 6, { y0: 0.62 });
    mb.setColor(0x3a3e42, 0.5).setMat(0.7, 0, 2, Z);
    mb.cylinder(0.1, 0.03, 6, { y0: 0.72 });
  }
  function boulder(mb, r, seed) {
    mb.setColor(0x7c776d, 0.9).setMat(0, 0, 0, Z);
    mb.pushTransform(RY(seed * TAU));
    mb.pushTransform(S3(1, 0.62 + 0.2 * H.hash(seed * 7 + 1), 0.75 + 0.25 * H.hash(seed * 3 + 2)));
    const v0 = mb.vertexCount;
    mb.sphere(r, 7, 5, { center: [0, 0.25 * r, 0] });
    mb.recolor(v0, (x, y, z, nx, ny, nz, o) => { const k = 0.85 + 0.25 * H.hash3(Math.round(x * 3), Math.round(y * 3), Math.round(z * 3)); o[0] *= k; o[1] *= k; o[2] *= k; });
    mb.popTransform(); mb.popTransform();
  }
  // Note: engraved inscription on a flat bronze plate (lines of dark recessed 'text' at y above a plate of half size hx x hz, lines along x).
  function engrave(mb, y, hx, hz, lines = 3) {
    mb.setColor(0x3a2c1a, 0.6).setMat(0.4, 0, 0, Z);
    for (let k = 0; k < lines; k++) {
      const z = -hz * 0.6 + (k * 1.2 * hz) / Math.max(1, lines - 1), w = (k === 0 ? 0.8 : 0.62 - 0.12 * (k % 2)) * hx;
      mb.box([0, y, z], [w, 0.002, hz * 0.07]);
    }
  }
  function plaque(mb) {
    mb.setColor(0x44484c, 0.5).setMat(0.7, 0, 2, Z);
    mb.box([0, 0.35, 0], [0.025, 0.35, 0.025]);
    mb.setColor(0x9a7a4a, 0.35).setMat(0.9, 0, 0, Z);
    mb.box([0, 0.72, -0.03], [0.16, 0.012, 0.1]);
    mb.pushTransform(T(0, 0, -0.03)); engrave(mb, 0.733, 0.16, 0.1, 3); mb.popTransform();
  }
  function sensorPost(mb) {
    mb.setColor(0xe8ebee, 0.4).setMat(0.2, 0, 0, Z);
    mb.cylinder(0.035, 1.1, 6);
    mb.box([0, 1.15, 0], [0.08, 0.07, 0.05]);
    mb.setColor(0x40ff90, 0.3).setMat(0, 0.4, 0, Z);
    mb.box([0.081, 1.18, 0], [0.004, 0.012, 0.012]);
    mb.setColor(0x2f6fd0, 0.4).setMat(0.3, 0, 0, Z);
    mb.box([0, 0.05, 0], [0.12, 0.05, 0.12]);
  }
  function valve(mb) {
    mb.setColor(0x2a62a8, 0.45).setMat(0.5, 0, 0, Z);
    mb.cylinder(0.08, 0.5, 8);
    mb.box([0, 0.35, 0], [0.2, 0.06, 0.06]);
    mb.setColor(0xd2402a, 0.5).setMat(0.4, 0, 0, Z);
    mb.cylinder(0.14, 0.03, 10, { y0: 0.52 });
  }

  // ---------------------------------------------------------------- terrain mesh
  function buildTerrain(ctx) {
    const NT = H.Q.terrainRes.theta;
    const dT = TAU / NT, spacing = dT * R0;
    const dyV = Math.max(1.1, spacing * 0.6);
    const pos = [];
    for (let y = 0; y < 120 - 1e-6; y += 120 / Math.ceil(120 / dyV)) pos.push(y);
    for (let i = 0; i < 7; i++) { const b = TB[i]; pos.push(b, b + 3.07, b + 6.13, b + 9.2); }
    pos.push(190, 193, 196, 198.5);
    for (let y = 199.6; y < 205; y += 0.36) pos.push(y);
    for (let y = 205; y <= 250.01; y += 3) pos.push(Math.min(y, 250));
    const Ys = [...pos.filter((y) => y > 0).map((y) => -y).reverse(), ...pos];
    const NY = Ys.length;
    const alt = new Float32Array(NT * NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NT; i++) alt[j * NT + i] = terrainH(i * dT, Ys[j]);
    const P = (i, j, o) => geo.cyl(((i % NT) + NT) % NT * dT, Ys[j], R0 - alt[j * NT + (((i % NT) + NT) % NT)], o);
    const a = [0, 0, 0], b = [0, 0, 0], du = [0, 0, 0], dv = [0, 0, 0], nn = [0, 0, 0], p = [0, 0, 0];
    let jv0 = Ys.findIndex((y) => y >= -120), jv1 = Ys.findIndex((y) => y >= 120);
    const ranges = [[0, jv0], [jv0, jv1], [jv1, NY - 1]];
    const refugeCell = (th0, th1, y0, y1) => REFUGES.some((r) => {
      const tc = (th0 + th1) / 2, hw = ((th1 - th0) / 2) * R0;
      return Math.abs(ad(tc, r.th)) * R0 < hw + r.hs && Math.abs((y0 + y1) / 2 - r.y) < (y1 - y0) / 2 + r.hy;
    });
    // Note: cells touching a kiosk cab well are re-meshed in ~0.3 m sub-quads that skip the opening, so the cab never passes through terrain.
    const cq = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], sq = [0, 0, 0], sn = [0, 0, 0];
    function kioskWellCell(mb, i, j) {
      const th0 = i * dT, th1 = (i + 1) * dT, y0 = Ys[j], y1 = Ys[j + 1];
      const k = Math.round(wrapT((th0 + th1) / 2) / (PI / 3)) % 6, thk = C.SPOKE_THETA[k];
      const s0 = ad(th0, thk) * R0, s1 = s0 + dT * R0;
      if (s1 < -KWELL.slotR - 0.5 || s0 > KWELL.slotR + 0.5 || y1 < -KWELL.slotR - 0.5 || y0 > KWELL.slotR + 0.5) return false;
      P(i, j, cq[0]); P(i + 1, j, cq[1]); P(i + 1, j + 1, cq[2]); P(i, j + 1, cq[3]);
      const ns = Math.max(1, Math.ceil((s1 - s0) / 0.3)), ny = Math.max(1, Math.ceil((y1 - y0) / 0.3)), base = mb.vertexCount;
      for (let b = 0; b <= ny; b++) for (let a = 0; a <= ns; a++) {
        const u = a / ns, v = b / ny;
        for (let c = 0; c < 3; c++) sq[c] = (cq[0][c] * (1 - u) + cq[1][c] * u) * (1 - v) + (cq[3][c] * (1 - u) + cq[2][c] * u) * v;
        geo.up(sq, sn);
        mb.pushVertex(sq[0], sq[1], sq[2], sn[0], sn[1], sn[2]);
      }
      const inWell = (a, b) => kioskWell(s0 + (s1 - s0) * (a / ns), y0 + (y1 - y0) * (b / ny));
      for (let b = 0; b < ny; b++) for (let a = 0; a < ns; a++) {
        if (inWell(a, b) || inWell(a + 1, b) || inWell(a, b + 1) || inWell(a + 1, b + 1)) continue;
        const q = base + b * (ns + 1) + a, W2 = ns + 1;
        mb.pushTri(q, q + 1, q + W2 + 1).pushTri(q, q + W2 + 1, q + W2);
      }
      return true;
    }
    const SECT = 32, per = NT / SECT;
    for (let sct = 0; sct < SECT; sct++) {
      for (const [j0, j1] of ranges) {
        const mb = new H.MeshBuilder((per + 1) * (j1 - j0 + 1));
        mb.setColor(0x4f7f36, 0.92).setMat(0, 0, PAT, Z);
        const i0 = sct * per, W = per + 1;
        for (let j = j0; j <= j1; j++) for (let ii = 0; ii < W; ii++) {
          const i = i0 + ii;
          P(i, j, p);
          P(i + 1, j, a); P(i - 1, j, b); v3.sub(du, a, b);
          P(i, Math.min(NY - 1, j + 1), a); P(i, Math.max(0, j - 1), b); v3.sub(dv, a, b);
          v3.cross(nn, du, dv); v3.normalize(nn, nn);
          mb.pushVertex(p[0], p[1], p[2], nn[0], nn[1], nn[2]);
        }
        for (let j = j0; j < j1; j++) for (let ii = 0; ii < per; ii++) {
          const i = i0 + ii;
          if (Math.abs(Ys[j]) < 25 && refugeCell(i * dT, (i + 1) * dT, Ys[j], Ys[j + 1])) continue;
          if ((Math.abs(Ys[j]) < 8 || Math.abs(Ys[j + 1]) < 8) && kioskWellCell(mb, i, j)) continue;
          const q = (j - j0) * W + ii;
          mb.pushTri(q, q + 1, q + W + 1).pushTri(q, q + W + 1, q + W);
        }
        H.render.addStatic({ mesh: mb.upload(), castShadow: true, uniforms: setWx });
      }
    }
    return { dyV, NY };
  }

  // ---------------------------------------------------------------- water
  function buildWater() {
    const SEG = 48, NA = 6;
    const per = Math.ceil((TAU * R0) / 2.5 / SEG);
    for (let sg = 0; sg < SEG; sg++) {
      const P = [], F = [], D = [];
      const vtx = (th, v) => {
        const yr = riverY(th), w = riverW(th);
        const y = yr + (v - 0.5) * (w + 2.4);
        const q = geo.cyl(th, y, WATER_RHO);
        const dir = riverDY(th) / R0, len = Math.hypot(1, dir);
        const sp = 0.7 - 0.4 * Math.min(1, bendK(th));
        return { q, fs: sp / len, fy: (sp * dir) / len, d: Math.max(0, H_W - terrainH(th, y)) };
      };
      const grid = [];
      for (let i = 0; i <= per; i++) { const th = ((sg * per + i) / (SEG * per)) * TAU; const row = []; for (let k = 0; k <= NA; k++) row.push(vtx(th, k / NA)); grid.push(row); }
      const push = (e) => { P.push(e.q[0], e.q[1], e.q[2]); F.push(e.fs, e.fy); D.push(e.d); };
      for (let i = 0; i < per; i++) for (let k = 0; k < NA; k++) {
        const a = grid[i][k], b = grid[i + 1][k], c = grid[i + 1][k + 1], d = grid[i][k + 1];
        push(a); push(b); push(c); push(a); push(c); push(d);
      }
      H.water.addSurface({ positions: new Float32Array(P), flow: new Float32Array(F), depth: new Float32Array(D), kind: 'river', zone: Z, src: { river: true } });
    }
    // Note: reed-bed wetland (shallow still water south of the river bend).
    {
      const P = [], D = [];
      const NU = 24, NV = 8;
      const g = [];
      for (let i = 0; i <= NU; i++) {
        const th = WETLAND + ((i / NU - 0.5) * 70) / R0, y0 = riverY(th) - riverW(th) / 2;
        const row = [];
        for (let k = 0; k <= NV; k++) { const y = y0 - 18 + (k / NV) * 19; row.push({ q: geo.cyl(th, y, WATER_RHO - 0.01), d: Math.max(0, H_W - terrainH(th, y)) }); }
        g.push(row);
      }
      const push = (e) => { P.push(e.q[0], e.q[1], e.q[2]); D.push(e.d); };
      for (let i = 0; i < NU; i++) for (let k = 0; k < NV; k++) { push(g[i][k]); push(g[i + 1][k]); push(g[i + 1][k + 1]); push(g[i][k]); push(g[i + 1][k + 1]); push(g[i][k + 1]); }
      H.water.addSurface({ positions: new Float32Array(P), depth: new Float32Array(D), flow: new Float32Array((P.length / 3) * 2), kind: 'wetland', zone: Z });
    }
    // Note: tributary streams from the dew-gutter springs, down the plateau, the big fall, the terraces and the valley.
    for (const s of STREAMS) {
      const sk = STREAMS.indexOf(s);
      const yEnd = riverY(s.th) + s.sgn * (riverW(s.th) / 2 - 1);
      const ys = [];
      for (let y = Math.abs(yEnd); y < 246; y += 1.2) ys.push(y);
      for (const b of TB) ys.push(b - 0.8, b - 0.05);
      ys.sort((a, b) => a - b);
      // Note: FIX-F5: three surfaces per stream (plateau, terraces, valley run), each driven by its reaches' actual flow.
      const PT = [[], [], []], FT = [[], [], []], DT = [[], [], []], rhoOfPt = (q) => Math.hypot(q[0], q[2]);
      const row = (ay) => {
        const y = s.sgn * ay;
        terrainH(s.th, y, INFO);
        const wa = Number.isNaN(INFO.water) ? terrainH(s.th, y) + 0.3 : INFO.water;
        const rr = R0 - wa;
        const sp = ay > 205 ? 0.8 : ay > 120 ? 1.1 : 1.5;
        return [-1.5, 0, 1.5].map((o) => ({ q: geo.cyl(s.th + o / rr, y, rr), fy: -s.sgn * sp }));
      };
      let prev = row(ys[0]);
      for (let k = 1; k < ys.length; k++) {
        if (ys[k] - ys[k - 1] < 0.02) continue;
        const cur = row(ys[k]);
        const ym = (ys[k] + ys[k - 1]) / 2, pt = ym > 205 ? 0 : ym > 120 ? 1 : 2, P = PT[pt], F = FT[pt], D = DT[pt];
        // Note: FIX-F5: no still-water film on the cliff face or the terrace risers (steeper than 1:1); the fall sheets carry the water there.
        if (Math.abs(rhoOfPt(cur[1].q) - rhoOfPt(prev[1].q)) > ys[k] - ys[k - 1]) { prev = cur; continue; }
        for (let c = 0; c < 2; c++) {
          const quad = s.sgn > 0 ? [prev[c], prev[c + 1], cur[c + 1], prev[c], cur[c + 1], cur[c]] : [prev[c], cur[c + 1], prev[c + 1], prev[c], cur[c], cur[c + 1]];
          for (const e of quad) { P.push(e.q[0], e.q[1], e.q[2]); F.push(0, e.fy); D.push(0.35); }
        }
        prev = cur;
      }
      for (let pt = 0; pt < 3; pt++) if (PT[pt].length) H.water.addSurface({ positions: new Float32Array(PT[pt]), flow: new Float32Array(FT[pt]), depth: new Float32Array(DT[pt]), kind: 'river', zone: Z, src: { stream: sk, part: pt } });
      const fr = geo.frameAt(s.th);
      const fy = faceY(s.th);
      const topAlt = PLAT + 0.1;
      const top = geo.cyl(s.th, s.sgn * (fy + 1.5), R0 - topAlt);
      const em = H.emitters.add({ type: 'waterfall', pos: top, radius: 110, gain: 1 });
      H.water.addFall({ top, across: fr.t, width: 7, drop: topAlt - TH[7] + 0.2, flow: 1.4, zone: Z, src: { stream: sk, fall: 8 }, em, emitter: false });
      s.fallTop = top; s.fallAlt = topAlt;
      for (let i = 1; i < 8; i++) {
        const t2 = geo.cyl(s.th, s.sgn * TB[i], R0 - (TH[i] - 0.4));
        H.water.addFall({ top: t2, across: fr.t, width: 2.4, drop: TH[i] - TH[i - 1], flow: 0.6, zone: Z, src: { stream: sk, fall: i } });
      }
    }
  }

  // ---------------------------------------------------------------- kiosks
  function buildKiosks() {
    const RK = 7.2, DOOR = 0.56;
    for (let k = 0; k < 6; k++) {
      const th = C.SPOKE_THETA[k];
      const base = geo.cyl(th, 0, R0);
      const B = geo.basis(base, 0);
      const mb = smb(th);
      mb.pushTransform(B);
      mb.setColor(0xd6d3cc, 0.6).setMat(0, 0, 1, Z);
      // Note: floor with the cab opening and two rail slots (KWELL) on lathe angles +-pi/2.
      mb.lathe([[RK + 0.25, 0.0], [RK + 0.25, 0.05], [KWELL.slotR, 0.05]], 40);
      for (const a0 of [-PI / 2, PI / 2]) {
        const arc = { phi0: a0 + KWELL.slotA, phiLen: PI - 2 * KWELL.slotA };
        mb.setColor(0xd6d3cc, 0.6).setMat(0, 0, 1, Z);
        mb.lathe([[KWELL.slotR, 0.05], [KWELL.r + 0.3, 0.05]], 20, arc);
        mb.setColor(0xf2b42a, 0.5).setMat(0, 0, 0, Z);
        mb.lathe([[KWELL.r + 0.3, 0.05], [KWELL.r, 0.05], [KWELL.r, -0.6]], 20, arc);
      }
      mb.setColor(0xd9dcdf, 0.3).setMat(0.85, 0, 2, Z);
      for (let a = 0; a < 10; a++) {
        const ang = DOOR + (a / 9) * (TAU - 2 * DOOR);
        mb.box([Math.cos(ang) * RK, 1.95, -Math.sin(ang) * RK], [0.09, 1.95, 0.09]);
      }
      mb.box([RK * Math.cos(DOOR) + 0.1, 3.75, 0], [0.12, 0.12, RK * Math.sin(DOOR)]);
      mb.setColor(0xf2f0ea, 0.4).setMat(0.1, 0, 3, Z);
      mb.cylinder(RK + 0.6, 0.28, 40, { y0: 3.9 });
      mb.cylinder(RK * 0.55, 0.25, 32, { y0: 4.18, rTop: RK * 0.45 });
      mb.setColor(0xfff2dc, 0.5).setMat(0, 0.5, 0, NIGHT);
      mb.lathe([[RK - 0.4, 3.88], [RK - 0.9, 3.88]], 40, { flip: true });
      // Note: refuge stair entrance (stone steps down toward -Y to a closed shelter door).
      mb.pushTransform(T(-4, 0, 14));
      mb.setColor(0xb2ada3, 0.85).setMat(0, 0, 5, Z);
      for (const x of [-1.5, 1.5]) mb.box([x, 0.2, 0], [0.2, 0.6, 3.2]);
      mb.box([0, 0.2, 3.1], [1.7, 0.6, 0.2]);
      for (let st = 0; st < 10; st++) mb.box([0, -0.15 - st * 0.3, -2.7 + st * 0.6], [1.3, 0.15, 0.3]);
      mb.setColor(0x9aa0a6, 0.6).setMat(0, 0, 5, Z);
      for (const x of [-1.31, 1.31]) mb.box([x, -1.6, 0], [0.01, 1.6, 3.0]);
      // Note: end wall below ground round the shelter door (no gap to the void), jambs and lintel, a door lamp.
      mb.setColor(0x9aa0a6, 0.6).setMat(0, 0, 5, Z);
      mb.box([0, -1.8, 3.08], [1.31, 1.4, 0.07]);
      mb.setColor(0x4b5157, 0.4).setMat(0.7, 0, 2, Z);
      mb.box([0, -2.1, 2.98], [0.9, 1.1, 0.03]);
      mb.setColor(0x3a3e42, 0.4).setMat(0.8, 0, 2, Z);
      for (const x of [-0.97, 0.97]) mb.box([x, -2.05, 2.97], [0.07, 1.15, 0.05]);
      mb.box([0, -0.93, 2.97], [1.04, 0.07, 0.05]);
      mb.setColor(0xff7a1a, 0.4).setMat(0, 0.35, 0, Z);
      mb.box([0, -0.7, 2.99], [0.7, 0.1, 0.02]);
      mb.setColor(0xfff2dc, 0.4).setMat(0, 0.6, 0, NIGHT);
      mb.box([0, -0.5, 2.95], [0.25, 0.04, 0.06]);
      mb.setColor(0x3a3e42, 0.4).setMat(0.8, 0, 2, Z);
      mb.box([0, 0.95, -3.1], [1.4, 0.03, 0.03]);
      for (const x of [-1.3, 0, 1.3]) mb.box([x, 0.5, -3.1], [0.03, 0.45, 0.03]);
      mb.popTransform();
      // Note: collar paving over the dropped terrain cells around the refuge opening.
      mb.setColor(0xc9c4ba, 0.75).setMat(0, 0, 1, Z);
      const ext = [-4 - 7.5, -4 + 7.5, 14 - 7.0, 14 + 6.4], opn = [-4 - 1.3, -4 + 1.3, 11, 17];
      const flat = (x0, x1, z0, z1) => mb.quad([x0, 0.035, z1], [x1, 0.035, z1], [x1, 0.035, z0], [x0, 0.035, z0]);
      flat(ext[0], ext[1], ext[2], opn[2]); flat(ext[0], ext[1], opn[3], ext[3]);
      flat(ext[0], opn[0], opn[2], opn[3]); flat(opn[1], ext[1], opn[2], opn[3]);
      // Note: status pylon beside the door, with a dark bezel round the panel.
      mb.setColor(0xe9ecee, 0.4).setMat(0.2, 0, 3, Z);
      mb.box([9.4, 1.1, -3.4], [0.12, 1.1, 0.5]);
      mb.setColor(0x2a2e33, 0.5).setMat(0.3, 0, 0, Z);
      mb.box([9.524, 1.5, -3.4], [0.004, 0.3, 0.47]);
      mb.popTransform();
      const g = new H.MeshBuilder(512);
      g.pushTransform(B);
      g.cylinder(RK, 3.9, 40, { capTop: false, capBottom: false, phi0: DOOR, phiLen: TAU - 2 * DOOR });
      g.popTransform();
      const ga = g.toArrays();
      H.glass.add({ positions: ga.positions, normals: ga.normals, bounds: ga.bounds, opacity: 0.08, zone: Z });
      for (let a = 0; a < 40; a++) {
        const ang = DOOR + (a / 39) * (TAU - 2 * DOOR);
        obstacles.push({ type: 'circle', s: sOf(th) + Math.cos(ang) * RK, y: Math.sin(ang) * RK, r: 0.3, hMax: 3.9, tag: 'kiosk' });
      }
      obstacles.push({ type: 'box', s: sOf(th) - 4, y: -14, hw: 1.7, hd: 3.3, angle: 0, hMax: 1.2, tag: 'refuge' });
      obstacles.push({ type: 'circle', s: sOf(th) + 9.4, y: 3.4, r: 0.5, hMax: 2.2, tag: 'pylon' });
      const L = C.SPOKE_LABELS[k];
      const pn = H.panel.create(320, 200, (c2, w, h) => H.panel.drawStatus(c2, w, h, { title: 'Kiosk ' + L + ' · Garden', where: 'garden' }));
      const fr = geo.frameAt(th);
      // Note: placed through the kiosk basis (the pylon face is the plane x = 9.52 of B); an arc offset at a smaller rho buried it inside the pylon.
      const pp = m4.transformPoint([0, 0, 0], B, [9.531, 1.5, -3.4]);
      H.panel.place(pn, { pos: pp, normal: fr.t, up: fr.up, width: 0.9, zone: Z });
      SIGNS.push({ site: 'kiosk-pylon', label: 'Kiosk ' + L, pos: pp, normal: fr.t.slice(), w: 0.9, h: 0.5625, mount: 'wall' });
      if (k > 0) {
        const fb = geo.basis(geo.cyl(th, 13, R0), 0);
        mb.pushTransform(fb);
        mb.setColor(0xcfc9bd, 0.7).setMat(0, 0, 5, Z);
        mb.lathe([[1.9, 0], [1.9, 0.55], [1.65, 0.55], [1.65, 0.12], [0.3, 0.12]], 24);
        mb.cylinder(0.35, 0.9, 12);
        mb.popTransform();
        const w = new H.MeshBuilder(128);
        w.pushTransform(fb); w.lathe([[1.66, 0.45], [0.36, 0.45]], 24); w.popTransform();
        const wa = w.toArrays();
        H.water.addSurface({ positions: wa.positions, kind: 'pool', zone: Z, bounds: wa.bounds });
        H.water.addFountain({ base: geo.cyl(th, 13, R0 - 0.9), kind: 'small', scale: 0.6, zone: Z });
        H.emitters.add({ type: 'fountain', pos: geo.cyl(th, 13, R0), radius: 25, gain: 0.5 });
        circleObs(th, 13, 1.9, 0.55);
      }
    }
  }

  // ---------------------------------------------------------------- great fountain
  function buildFountain() {
    const { th, y, h } = FOUNTAIN;
    const base = geo.cyl(th, y, R0 - h);
    const B = geo.basis(base, 0);
    const mb = smb(th);
    mb.pushTransform(B);
    mb.setColor(0xddd5c4, 0.55).setMat(0, 0, 5, Z);
    mb.lathe([[9.0, -0.1], [9.0, 0.6], [9.2, 0.7], [8.4, 0.7], [8.4, 0.05], [0.3, 0.05]], 64);
    mb.setColor(0x3e4a48, 0.6).setMat(0, 0, 0, Z);
    mb.lathe([[8.39, 0.06], [0.3, 0.06]], 48);
    mb.setColor(0xddd5c4, 0.5).setMat(0, 0, 5, Z);
    mb.cylinder(1.5, 0.9, 24);
    mb.cylinder(0.9, 0.6, 24, { y0: 0.9, rTop: 0.7 });
    mb.lathe([[0.7, 1.5], [2.4, 1.75], [2.4, 1.9], [0.5, 1.9]], 32);
    mb.popTransform();
    for (let a = 0; a < 4; a++) {
      const ang = PI / 4 + (a * PI) / 2;
      const lt = th + (Math.cos(ang) * 10.4) / R0, ly = y + Math.sin(ang) * 10.4;
      mb.pushTransform(frameAt(lt, ly)); stoneLantern(mb); mb.popTransform();
      circleObs(lt, ly, 0.4, 1.9);
      const bt = th + (Math.cos(ang + PI / 4) * 10.8) / R0, by = y + Math.sin(ang + PI / 4) * 10.8;
      { const Mf = frameAt(bt, by, ang + PI / 4 + PI / 2); mb.pushTransform(Mf); bench(mb); mb.popTransform(); benchSeat(Mf); }
      benchObs(bt, by, a % 2 === 1);
    }
    const w = new H.MeshBuilder(256);
    w.pushTransform(B); w.lathe([[8.4, 0.5], [1.55, 0.5]], 48); w.popTransform();
    const wa = w.toArrays();
    H.water.addSurface({ positions: wa.positions, kind: 'pool', zone: Z, bounds: wa.bounds, depth: new Float32Array(wa.positions.length / 3).fill(0.45) });
    H.water.addFountain({ base: geo.cyl(th, y, R0 - h - 1.9), kind: 'great', scale: 1, zone: Z });
    H.emitters.add({ type: 'fountain', pos: base, radius: 70, gain: 1 });
    circleObs(th, y, 9.1, 0.7, 'fountain');
  }

  // ---------------------------------------------------------------- bridges and river props
  function buildBridges() {
    for (const b of BRIDGES) {
      const mb = smb(b.th0);
      const N = Math.max(12, Math.round(b.dth * R0 / 1.2));
      const P = (u, y, dh) => geo.cyl(b.th0 + u * b.dth, y, R0 - deckH(b, u) - dh);
      mb.setColor(0xc4b9a6, 0.8).setMat(0, 0, 1, Z);
      mb.surface(N, 2, (u, v, o) => { const q = P(u, -1.6 + v * 3.2, 0.02); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; });
      mb.setColor(0xa89c88, 0.85).setMat(0, 0, 5, Z);
      mb.surface(N, 1, (u, v, o) => { const q = P(u, 1.6, 0.02 - 0.7 * v - 0.3 * Math.sin(PI * u) * v); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; });
      mb.surface(N, 1, (u, v, o) => { const q = P(u, -1.6, 0.02 - 0.7 * v - 0.3 * Math.sin(PI * u) * v); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; }, { flip: true });
      mb.surface(N, 2, (u, v, o) => { const q = P(u, -1.6 + v * 3.2, -0.68 - 0.3 * Math.sin(PI * u)); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; }, { flip: true });
      mb.setColor(0x5a4430, 0.7).setMat(0, 0, 4, Z);
      for (const ys of [-1.5, 1.5]) {
        const pts = [];
        for (let i = 0; i <= N; i++) pts.push(P(i / N, ys, 1.0));
        mb.tube(pts, 0.05, 6);
        for (let i = 0; i <= N; i += 2) {
          const u = i / N;
          mb.pushTransform(geo.basis(P(u, ys, 0), 0)); mb.box([0, 0.5, 0], [0.05, 0.5, 0.05]); mb.popTransform();
          obstacles.push({ type: 'circle', s: sOf(b.th0 + u * b.dth), y: ys, r: 0.14, hMax: 1.1, tag: 'bridge' });
        }
      }
      // Note: X28 bridge edges: sit on the deck edge at mid-span, back against the rail posts, legs over the edge, facing the water.
      if (H.seats) for (const ys of [-1.62, 1.62]) {
        const q = P(0.5, ys, 0.02);
        H.seats.add({ pos: q, Y: [0, Math.sign(ys), 0], h: 0.02, w: 1.0, front: -0.6, any: true, label: 'Sit' });
      }
      for (const u of [0, 1]) {
        const lt = b.th0 + u * b.dth + (u ? 1.2 : -1.2) / R0;
        mb.pushTransform(frameAt(lt, 2.6)); stoneLantern(mb); mb.popTransform();
        circleObs(lt, 2.6, 0.4, 1.9);
      }
    }
    for (const w of BOARDW) {
      const mb = smb(w.t0), N = Math.max(8, Math.round((w.L + w.RAMP) / 0.6));
      const P = (d, y, dh) => geo.cyl(w.t0 + (w.dir * d) / R0, y, R0 - bwH(w, d) - dh);
      const D = (u) => u * (w.L + w.RAMP);
      mb.setColor(0x7a5a3a, 0.75).setMat(0, 0, 4, Z);
      mb.surface(N, 2, (u, v, o) => { const q = P(D(u), -1.45 + v * 2.9, 0.0); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; }, { flip: w.dir < 0 });
      mb.setColor(0x5a4430, 0.8).setMat(0, 0, 4, Z);
      for (const ys of [-1.45, 1.45]) {
        mb.surface(N, 1, (u, v, o) => { const q = P(D(u), ys, -0.55 * v); o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; }, { flip: (ys > 0) !== (w.dir > 0) });
        const pts = [];
        for (let i = 0; i <= N; i++) pts.push(P(D(i / N), ys * 0.97, 0.95));
        mb.tube(pts, 0.04, 6);
        for (let d = 0.3; d <= w.L + w.RAMP; d += 2.0) {
          mb.pushTransform(geo.basis(P(d, ys * 0.97, 0), 0)); mb.box([0, 0.2, 0], [0.05, 0.75, 0.05]); mb.popTransform();
          obstacles.push({ type: 'circle', s: sOf(w.t0 + (w.dir * d) / R0), y: ys * 0.97, r: 0.1, hMax: 1.0, tag: 'bridge' });
        }
      }
    }
    for (const s of STONES) {
      const mb = smb(s.th);
      mb.pushTransform(geo.basis(geo.cyl(s.th, s.y, R0 - s.top), H.hash(Math.round(s.y * 10)) * TAU));
      mb.setColor(0x8f8a80, 0.85).setMat(0, 0, 0, Z);
      mb.cylinder(s.r + 0.06, 0.7, 7, { y0: -0.7, rTop: s.r });
      mb.popTransform();
    }
    for (const f of FOOTB) {
      const mb = smb(f.th);
      mb.pushTransform(geo.basis(geo.cyl(f.th, f.y, R0 - f.h), 0));
      mb.setColor(0x7a5a3a, 0.75).setMat(0, 0, 4, Z);
      mb.box([0, -0.08, 0], [2.7, 0.08, 1.4]);
      mb.setColor(0x5a4430, 0.7).setMat(0, 0, 4, Z);
      for (const z of [-1.35, 1.35]) { mb.box([0, 0.9, z], [2.7, 0.04, 0.04]); for (const x of [-2.6, 0, 2.6]) mb.box([x, 0.45, z], [0.05, 0.45, 0.05]); }
      mb.popTransform();
    }
  }

  // ---------------------------------------------------------------- terraces: stairs, fans, gutters, springs
  function buildTerraceProps() {
    for (const sgn of [1, -1]) for (let i = 0; i < 7; i++) for (let j = 0; j < stairN[i]; j++) {
      if (stairSkip.has((sgn > 0 ? 0 : 50000) + i * 1000 + j)) continue;
      const th = stairTheta(i, j), mb = smb(th);
      const rise = TH[i + 1] - TH[i], n = Math.ceil(rise / 0.28), run = 8.8 / n, hs = rise / n;
      const rr = TRHO[i];
      mb.setColor(0xb8b2a6, 0.85).setMat(0, 0, 5, Z);
      for (let k = 0; k < n; k++) {
        const ay = TB[i] + 1.2 + (k + 0.5) * run;
        const top = TH[i] + (k + 1) * hs;
        mb.pushTransform(geo.basis(geo.cyl(th, sgn * ay, R0 - top), sgn > 0 ? PI / 2 : -PI / 2));
        mb.box([0, -((k + 1) * hs) / 2, 0], [run / 2, ((k + 1) * hs) / 2, STAIR_W + 0.05]);
        mb.popTransform();
      }
      mb.setColor(0x3a3e42, 0.45).setMat(0.8, 0, 2, Z);
      for (const side of [-1, 1]) {
        const pts = [];
        for (let k = 0; k <= 4; k++) { const ay = TB[i] + 1.2 + (k / 4) * 8.8; pts.push(geo.cyl(th + (side * (STAIR_W + 0.1)) / rr, sgn * ay, R0 - (TH[i] + (k / 4) * rise) - 1.0)); }
        mb.tube(pts, 0.035, 5);
      }
    }
    // Note: circulation fans (louvred grilles) set into the retaining walls.
    for (const sgn of [1, -1]) for (let i = 0; i < 7; i++) for (let q = 0; q < 3; q++) {
      const th = ((q + 0.33 + i * 0.17) / 3) * TAU + (sgn > 0 ? 0 : 0.4);
      if (stairDist(i, th, sgn) < 6 || STREAMS.some((s) => Math.abs(ad(th, s.th)) * TRHO[i] < 8)) continue;
      const mb = smb(th), rise = TH[i + 1] - TH[i];
      const q0 = geo.cyl(th, sgn * (TB[i + 1] - 0.85), TRHO[i] - rise * 0.45);
      FAN_GRILLES.push({ pos: geo.cyl(th, sgn * (TB[i + 1] - 1.2), TRHO[i] - rise * 0.45), dir: [0, -sgn, 0] });
      mb.pushTransform(geo.basis(q0, sgn > 0 ? -PI / 2 : PI / 2));
      mb.setColor(0x4a5056, 0.45).setMat(0.8, 0, 2, Z);
      mb.box([0, 0, 0], [0.12, 1.1, 1.6]);
      mb.setColor(0x23272b, 0.5).setMat(0.6, 0, 0, Z);
      for (let k = 0; k < 6; k++) mb.box([0.12, -0.8 + k * 0.32, 0], [0.04, 0.06, 1.45]);
      mb.popTransform();
    }
    // Note: dew gutters along both cap rims and spring basins feeding the streams.
    for (const sgn of [1, -1]) {
      const ay = 248.4, pts = [];
      for (let k = 0; k < 240; k++) pts.push(geo.cyl((k / 240) * TAU, sgn * ay, R0 - PLAT - 0.45));
      const g = new H.MeshBuilder(4096);
      g.setColor(0xc8cdd2, 0.35).setMat(0.85, 0, 2, Z);
      g.tube(pts, 0.5, 8, { closed: true });
      H.render.addStatic({ mesh: g.upload(), castShadow: false });
    }
    for (const s of STREAMS) {
      const mb = smb(s.th);
      mb.pushTransform(frameAt(s.th, s.sgn * 245.5));
      mb.setColor(0x8f8a80, 0.85).setMat(0, 0, 5, Z);
      mb.lathe([[2.2, -0.3], [2.2, 0.5], [1.8, 0.5], [1.8, 0.0]], 16);
      mb.setColor(0xc8cdd2, 0.35).setMat(0.85, 0, 2, Z);
      mb.box([0, 1.2, s.sgn * -2.6], [0.12, 1.2, 0.12]);
      mb.popTransform();
    }
  }

  // ---------------------------------------------------------------- specimen domes
  function buildDomes() {
    DOMES.forEach((dm, di) => {
      const base = geo.cyl(dm.th, dm.y, R0 - dm.h);
      const B = geo.basis(base, 0);
      const mb = smb(dm.th);
      mb.pushTransform(B);
      mb.setColor(0x2e2433, 0.95).setMat(0, 0, 0, Z);
      mb.lathe([[7.9, 0.04], [0.1, 0.04]], 32);
      mb.setColor(0xe9ecee, 0.4).setMat(0.2, 0, 3, Z);
      mb.lathe([[8.4, 0], [8.4, 0.5], [7.9, 0.5], [7.9, 0.04]], 40);
      for (let a = 0; a < 8; a++) {
        const pts = [];
        for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (PI / 2), ang = (a / 8) * TAU; pts.push([Math.sin(ph) * 8.05 * Math.cos(ang), 0.5 + Math.cos(ph) * 8.05, -Math.sin(ph) * 8.05 * Math.sin(ang)]); }
        mb.tube(pts, 0.07, 5);
      }
      mb.box([9.5, 1.4, 0], [1.7, 1.4, 1.5]);
      mb.setColor(0x5a6168, 0.4).setMat(0.6, 0, 2, Z);
      mb.box([11.21, 1.1, 0], [0.02, 1.1, 0.6]);
      mb.setColor(0xff7a1a, 0.4).setMat(0, 0.3, 0, Z);
      mb.box([11.22, 2.35, 0], [0.01, 0.06, 0.8]);
      mb.setColor(0xb9bec4, 0.4).setMat(0.7, 0, 2, Z);
      mb.pushTransform(T(9.4, 2.8, 0.8)); mb.cylinder(0.55, 4.2, 12); mb.cylinder(0.75, 0.3, 12, { y0: 4.2 }); mb.popTransform();
      // Note: dedication plaque on its post beside the airlock (was a bare post), plate facing the approach.
      mb.pushTransform(T(12.0, 0, 1.9)); mb.pushTransform(RY(PI / 2)); plaque(mb); mb.popTransform(); mb.popTransform();
      mb.setColor(0x2a2e33, 0.5).setMat(0.3, 0, 0, Z);
      mb.box([11.206, 1.6, -1.05], [0.006, 0.27, 0.42]);
      for (let k = 0; k < 4; k++) {
        const ang = k * 1.6 + 0.4, r = 4.8, px = Math.cos(ang) * r, pz = -Math.sin(ang) * r;
        mb.pushTransform(T(px, 0, pz)); plaque(mb); mb.popTransform();
        SIGNS.push({ site: 'dome-plant-plaque', label: 'Dome ' + (di + 1) + ' plant ' + (k + 1), pos: m4.transformPoint([0, 0, 0], B, [px, 0.73, pz - 0.03]), normal: geo.up(m4.transformPoint([0, 0, 0], B, [px, 0, pz])), w: 0.32, h: 0.2, mount: 'post' });
      }
      mb.popTransform();
      const g = new H.MeshBuilder(1024);
      g.pushTransform(B); g.pushTransform(T(0, 0.5, 0)); g.sphere(8, 28, 9, { phiLen: PI / 2 }); g.popTransform(); g.popTransform();
      const a = g.toArrays();
      H.glass.add({ positions: a.positions, normals: a.normals, bounds: a.bounds, tint: [0.78, 0.95, 0.86], opacity: 0.1, zone: Z });
      circleObs(dm.th, dm.y, 8.4, 9, 'dome');
      obstacles.push({ type: 'box', s: sOf(dm.th) + 9.6, y: 0 + dm.y, hw: 1.8, hd: 1.6, angle: 0, hMax: 3, tag: 'dome' });
      obstacles.push({ type: 'circle', s: sOf(dm.th) + 12.0, y: dm.y - 1.9, r: 0.15, hMax: 0.8, tag: 'dome' });
      const fr = geo.frameAt(dm.th);
      const pn = H.panel.create(256, 160, (c2, w, h, S) => {
        c2.fillStyle = S.bg; c2.fillRect(0, 0, w, h);
        c2.fillStyle = S.accent; c2.fillRect(8, 8, 5, h - 16);
        c2.fillStyle = S.ink; c2.font = `300 22px ${S.sans}`; c2.fillText('SPECIMEN DOME ' + (di + 1), 24, 36);
        c2.fillStyle = S.dim; c2.font = `500 13px ${S.sans}`;
        c2.fillText('CALLIOPE-3 FLORA · SEALED', 24, 66);
        c2.fillText('NEGATIVE PRESSURE', 24, 92);
        c2.fillStyle = S.ink; c2.font = `400 18px ${S.mono}`; c2.fillText((-25 - 3 * Math.sin(H.time.real * 0.05 + di)).toFixed(1) + ' Pa', 24, 118);
        c2.fillStyle = S.dim; c2.font = `500 12px ${S.sans}`; c2.fillText('HEPA H14 · AIRLOCK ONLY', 24, 146);
      });
      // Note: panel centred on the airlock wall beside the door (z -1.45..-0.65), inside the bezel.
      const dpp = m4.transformPoint([0, 0, 0], B, [11.215, 1.6, -1.05]);
      H.panel.place(pn, { pos: dpp, normal: fr.t, up: fr.up, width: 0.8, zone: Z });
      SIGNS.push({ site: 'dome-panel', label: 'Dome ' + (di + 1), pos: dpp, normal: fr.t.slice(), w: 0.8, h: 0.5, mount: 'wall' });
      SIGNS.push({ site: 'dome-plaque', label: 'Dome ' + (di + 1) + ' dedication', pos: m4.transformPoint([0, 0, 0], B, [12.0, 0.73, 1.9]), normal: fr.up.slice(), w: 0.32, h: 0.2, mount: 'post' });
      const pts = (n, r0, r1, off) => { const o = []; for (let k = 0; k < n; k++) { const ang = off + k * 2.39996, r = r0 + (r1 - r0) * ((k + 0.5) / n); o.push(geo.cyl(dm.th + (Math.cos(ang) * r) / R0, dm.y + Math.sin(ang) * r, R0 - dm.h - 0.04)); } return o; };
      H.veg.addMany('lanterntree', pts(2, 1.5, 3.5, di), { zone: Z, scale: 0.55 });
      H.veg.addMany('corkscrew', pts(3, 3, 6, di + 1), { zone: Z, scale: 0.5 });
      H.veg.addMany('mushroom', pts(4, 2, 6.3, di + 2), { zone: Z, scale: 0.7 });
      H.veg.addMany('crystalfern', pts(8, 1, 6.5, di + 3), { zone: Z, scale: 0.8 });
    });
  }

  // ---------------------------------------------------------------- garden cycles
  function buildCycles() {
    // Note: memorial grove on a terrace tread: ring of trees, plinth, plaques, lanterns, bench.
    {
      const { th, y } = GROVE, rr = TRHO[GROVE.t], hh = TH[GROVE.t];
      const mb = smb(th);
      const trees = [];
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * TAU + 0.31;
        // Note: the bench stands in a gap of the tree ring (a tree used to grow through it).
        if (Math.abs(Math.cos(a) * 13) < 2.5 && Math.sin(a) * Math.sign(y) < 0) continue;
        const tt = th + (Math.cos(a) * 13) / rr, ty = y + Math.sin(a) * 3.4; trees.push(geo.cyl(tt, ty, rr)); circleObs(tt, ty, 0.4, 6);
      }
      H.veg.addMany('cherry', trees.filter((t, i) => i % 2 === 0), { zone: Z, scale: 0.6 });
      H.veg.addMany('birch', trees.filter((t, i) => i % 2 === 1), { zone: Z, scale: 0.6 });
      mb.pushTransform(geo.basis(geo.cyl(th, y, rr), 0));
      mb.setColor(0xb9b3a8, 0.8).setMat(0, 0, 5, Z);
      mb.box([0, 0.55, 0], [0.9, 0.55, 0.45]);
      mb.setColor(0x8a7048, 0.35).setMat(0.9, 0, 0, Z);
      mb.box([0, 0.72, -0.46], [0.6, 0.3, 0.01]);
      mb.setColor(0x3a2c1a, 0.6).setMat(0.4, 0, 0, Z);
      for (let k = 0; k < 5; k++) mb.box([0, 0.92 - k * 0.09, -0.472], [(k ? 0.42 - 0.08 * (k % 2) : 0.5), k ? 0.012 : 0.022, 0.003]);
      mb.popTransform();
      { const bs = geo.basis(geo.cyl(th, y, rr), 0); SIGNS.push({ site: 'memorial-plinth', label: 'Memorial plinth', pos: m4.transformPoint([0, 0, 0], bs, [0, 0.72, -0.47]), normal: m4.transformDir([0, 0, 0], bs, [0, 0, -1]), w: 1.2, h: 0.6, mount: 'wall' }); }
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + 0.2;
        mb.pushTransform(geo.basis(geo.cyl(th + (Math.cos(a) * 6) / rr, y + Math.sin(a) * 1.8, rr), a + PI / 2));
        mb.setColor(0x9a968c, 0.85).setMat(0, 0, 0, Z);
        mb.box([0, 0.12, 0], [0.3, 0.12, 0.2]);
        mb.setColor(0x8a7048, 0.35).setMat(0.9, 0, 0, Z);
        mb.box([0, 0.25, 0], [0.22, 0.012, 0.14]);
        engrave(mb, 0.263, 0.22, 0.14, 3);
        mb.popTransform();
        const sp = geo.cyl(th + (Math.cos(a) * 6) / rr, y + Math.sin(a) * 1.8, rr - 0.25);
        SIGNS.push({ site: 'memorial-stone', label: 'Memorial stone ' + (k + 1), pos: sp, normal: geo.up(sp), w: 0.44, h: 0.28, mount: 'stone' });
      }
      for (const sx of [-1, 1]) { const lt = th + (sx * 17) / rr, ly = y + 3.2 * Math.sign(y); mb.pushTransform(geo.basis(geo.cyl(lt, ly, rr), 0)); stoneLantern(mb); mb.popTransform(); circleObs(lt, ly, 0.4, 1.9); }
      { const Mf = geo.basis(geo.cyl(th, y - 3.8 * Math.sign(y), rr), Math.sign(y) > 0 ? 0 : PI); mb.pushTransform(Mf); bench(mb); mb.popTransform(); benchSeat(Mf); benchObs(th, y - 3.8 * Math.sign(y), false); }
      circleObs(th, y, 1.0, 1.1);
      void hh;
    }
    // Note: allotments (plots with timber edging, varied crops), sheds, water butts and the compost yard.
    {
      const { th, y } = ALLOT, rr = TRHO[ALLOT.t];
      const kinds = ['crops', 'flowers', 'succulent', 'crops', 'shrub', 'crops'];
      for (let pi = -5; pi <= 5; pi++) for (const py of [-2.2, 2.2]) {
        const pt = th + (pi * 7) / rr, cy = y + py;
        const mb = smb(pt);
        mb.pushTransform(geo.basis(geo.cyl(pt, cy, rr), 0));
        mb.setColor(0x7a5a3a, 0.8).setMat(0, 0, 4, Z);
        mb.box([0, 0.1, 1.7], [3.1, 0.1, 0.06]); mb.box([0, 0.1, -1.7], [3.1, 0.1, 0.06]);
        mb.box([3.1, 0.1, 0], [0.06, 0.1, 1.7]); mb.box([-3.1, 0.1, 0], [0.06, 0.1, 1.7]);
        mb.popTransform();
        const sp = kinds[((pi + 5) * 2 + (py > 0 ? 1 : 0)) % kinds.length];
        const list = [];
        for (let a = -2; a <= 2; a++) for (let b = -1; b <= 1; b++) list.push(geo.cyl(pt + (a * 1.2) / rr, cy + b * 1.0, rr));
        H.veg.addMany(sp, list, { zone: Z, scale: sp === 'crops' ? 0.9 : 0.7 });
      }
      for (const sx of [-1, 1]) {
        const st = th + (sx * 43) / rr, mb = smb(st);
        mb.pushTransform(geo.basis(geo.cyl(st, y, rr), 0));
        mb.setColor(0x6f8a6a, 0.8).setMat(0, 0, 4, Z);
        mb.box([0, 1.1, 0], [1.4, 1.1, 1.1]);
        mb.setColor(0x4a4038, 0.8).setMat(0, 0, 0, Z);
        mb.quad([-1.6, 2.2, 1.3], [1.6, 2.2, 1.3], [1.6, 2.8, 0], [-1.6, 2.8, 0]);
        mb.quad([1.6, 2.2, -1.3], [-1.6, 2.2, -1.3], [-1.6, 2.8, 0], [1.6, 2.8, 0]);
        mb.setColor(0x3b3026, 0.8).setMat(0, 0, 0, Z);
        mb.box([1.41, 0.95, 0], [0.02, 0.95, 0.45]);
        mb.setColor(0x2a5f8a, 0.5).setMat(0.2, 0, 0, Z);
        mb.pushTransform(T(1.9, 0, 0.8)); mb.cylinder(0.4, 1.0, 12); mb.popTransform();
        mb.popTransform();
        obstacles.push({ type: 'box', s: sOf(st), y, hw: 1.5, hd: 1.2, angle: 0, hMax: 2.5, tag: 'shed' });
        COVERS.push({ p: geo.cyl(st, y, rr), r: 2.0 });
      }
      const ct = COMPOST.th, mb = smb(ct);
      for (let k = -1; k <= 1; k++) {
        const bt = ct + (k * 2.3) / rr;
        mb.pushTransform(geo.basis(geo.cyl(bt, COMPOST.y + 2.5, rr), 0));
        mb.setColor(0x5a4430, 0.85).setMat(0, 0, 4, Z);
        for (let s = 0; s < 4; s++) { mb.box([0, 0.15 + s * 0.28, 1.0], [1.0, 0.1, 0.04]); mb.box([1.0, 0.15 + s * 0.28, 0], [0.04, 0.1, 1.0]); mb.box([-1.0, 0.15 + s * 0.28, 0], [0.04, 0.1, 1.0]); }
        mb.setColor(0x3a2a1a, 0.95).setMat(0, 0, 0, Z);
        mb.box([0, 0.35 + 0.1 * k, 0], [0.95, 0.35 + 0.1 * k, 0.95]);
        mb.popTransform();
        obstacles.push({ type: 'box', s: sOf(bt), y: COMPOST.y + 2.5, hw: 1.05, hd: 1.05, angle: 0, hMax: 1.2, tag: 'compost' });
      }
    }
    // Note: hen coop on a terrace: house on legs, ramp, fenced run (hens are animated dynamics).
    {
      const { th, y } = COOP, rr = TRHO[COOP.t];
      const mb = smb(th);
      mb.pushTransform(geo.basis(geo.cyl(th, y, rr), 0));
      mb.setColor(0xb04a32, 0.8).setMat(0, 0, 4, Z);
      mb.box([-3.5, 1.2, 0], [1.2, 0.6, 0.9]);
      mb.setColor(0x3e3a36, 0.8).setMat(0, 0, 0, Z);
      mb.quad([-4.9, 1.8, 1.1], [-2.1, 1.8, 1.1], [-2.1, 2.3, 0], [-4.9, 2.3, 0]);
      mb.quad([-2.1, 1.8, -1.1], [-4.9, 1.8, -1.1], [-4.9, 2.3, 0], [-2.1, 2.3, 0]);
      mb.setColor(0x6a5038, 0.8).setMat(0, 0, 4, Z);
      for (const [x, z] of [[-4.5, -0.8], [-2.5, -0.8], [-2.5, 0.8], [-4.5, 0.8]]) mb.box([x, 0.3, z], [0.06, 0.3, 0.06]);
      mb.pushTransform(T(-1.6, 0.3, 0)); mb.pushTransform(m4.fromAxisAngle(m4.create(), [0, 0, 1], 0.55)); mb.box([0, 0, 0], [0.8, 0.03, 0.3]); mb.popTransform(); mb.popTransform();
      mb.setColor(0x8a8e90, 0.5).setMat(0.6, 0, 2, Z);
      const fx = 5.5, fz = 3.4;
      for (let k = 0; k <= 12; k++) { const x = -fx + (k / 12) * 2 * fx; mb.box([x, 0.55, fz], [0.04, 0.55, 0.04]); mb.box([x, 0.55, -fz], [0.04, 0.55, 0.04]); }
      for (let k = 0; k <= 6; k++) { const z = -fz + (k / 6) * 2 * fz; mb.box([fx, 0.55, z], [0.04, 0.55, 0.04]); mb.box([-fx, 0.55, z], [0.04, 0.55, 0.04]); }
      for (const hgt of [0.35, 1.05]) { mb.box([0, hgt, fz], [fx, 0.015, 0.015]); mb.box([0, hgt, -fz], [fx, 0.015, 0.015]); mb.box([fx, hgt, 0], [0.015, 0.015, fz]); mb.box([-fx, hgt, 0], [0.015, 0.015, fz]); }
      mb.popTransform();
      const s0 = sOf(th);
      obstacles.push({ type: 'box', s: s0, y: y + fz, hw: fx, hd: 0.1, angle: 0, hMax: 1.1, tag: 'coop' });
      obstacles.push({ type: 'box', s: s0, y: y - fz, hw: fx, hd: 0.1, angle: 0, hMax: 1.1, tag: 'coop' });
      obstacles.push({ type: 'box', s: s0 + fx, y, hw: 0.1, hd: fz, angle: 0, hMax: 1.1, tag: 'coop' });
      obstacles.push({ type: 'box', s: s0 - fx, y, hw: 0.1, hd: fz, angle: 0, hMax: 1.1, tag: 'coop' });
    }
    // Note: apiary in a flower meadow: hives on stands and insect hotels.
    {
      const { th, y } = HIVES;
      const mb = smb(th);
      const cols = [0xf2efe6, 0xe8d9a8, 0xcfe0d8, 0xf0d2c0];
      for (let k = 0; k < 4; k++) {
        const ht = th + ((k - 1.5) * 2.2) / R0;
        mb.pushTransform(frameAt(ht, y, 0));
        mb.setColor(0x5a4430, 0.8).setMat(0, 0, 4, Z);
        mb.box([0, 0.2, 0], [0.35, 0.2, 0.3]);
        mb.setColor(cols[k], 0.7).setMat(0, 0, 0, Z);
        mb.box([0, 0.62, 0], [0.3, 0.22, 0.26]); mb.box([0, 1.02, 0], [0.3, 0.17, 0.26]);
        mb.setColor(0x6a6e72, 0.5).setMat(0.6, 0, 2, Z);
        mb.box([0, 1.24, 0], [0.34, 0.04, 0.3]);
        mb.popTransform();
        circleObs(ht, y, 0.4, 1.3);
      }
      for (const off of [-7, 7]) {
        const it = th + off / R0;
        mb.pushTransform(frameAt(it, y + 3, 0));
        mb.setColor(0x7a5a3a, 0.8).setMat(0, 0, 4, Z);
        mb.box([0, 0.5, 0], [0.05, 0.5, 0.05]);
        mb.box([0, 1.4, 0], [0.6, 0.45, 0.2]);
        mb.setColor(0x3a2a1c, 0.95).setMat(0, 0, 0, Z);
        mb.box([0, 1.4, -0.21], [0.52, 0.38, 0.01]);
        mb.setColor(0x4a4038, 0.8).setMat(0, 0, 0, Z);
        mb.box([0, 1.9, 0], [0.7, 0.05, 0.28]);
        mb.popTransform();
        circleObs(it, y + 3, 0.6, 1.9);
      }
    }
  }

  // ---------------------------------------------------------------- scattered props along paths and meadows
  function buildProps(rng) {
    for (let j = 0; j < NPL; j++) {
      const th = ((j + 0.5) / NPL) * TAU;
      if (BRIDGES.some((b) => { const u = ad(th, b.th0) / b.dth; return u > -0.05 && u < 1.05; })) continue;
      for (const y of [-2.3, 2.3]) {
        if (PADS.some((p) => Math.hypot(ad(th, p.th) * R0, y - p.y) < 8.5)) continue;
        const mb = smb(th);
        mb.pushTransform(frameAt(th, y)); bollard(mb); mb.popTransform();
        circleObs(th, y, 0.12, 0.75);
      }
    }
    for (let j = 0; j < NPR; j++) {
      const th = ((j + 0.5) / NPR) * TAU;
      const y = riverY(th) + 0.5 * riverW(th) + 8.1;
      // Note: skip river-path bollards that land on the central path near a bridge (polish2 hotfix).
      if (Math.abs(y) < 2.3 || STREAMS.some((s) => Math.abs(ad(th, s.th)) * R0 < 3.5)) continue;
      const mb = smb(th);
      mb.pushTransform(frameAt(th, y)); bollard(mb); mb.popTransform();
      circleObs(th, y, 0.12, 0.75);
    }
    for (let j = 0; j < 36; j++) {
      const th = ((j + 0.27) / 36) * TAU;
      if (BRIDGES.some((b) => { const u = ad(th, b.th0) / b.dth; return u > -0.2 && u < 1.2; }) || PADS.some((p) => Math.abs(ad(th, p.th)) * R0 < 34)) continue;
      const y = j % 2 ? 3.4 : -3.4;
      const mb = smb(th);
      { const Mf = frameAt(th, y, y > 0 ? PI : 0); mb.pushTransform(Mf); bench(mb); mb.popTransform(); benchSeat(Mf); }
      benchObs(th, y, false);
    }
    for (let k = 0; k < 110; k++) {
      const th = rng.next() * TAU, y = rng.range(-110, 110);
      if (!clearAt(th, y, 3)) continue;
      const mb = smb(th), r = rng.range(0.5, 1.6);
      mb.pushTransform(frameAt(th, y, 0, -0.15 * r)); boulder(mb, r, k); mb.popTransform();
      circleObs(th, y, r * 0.8, r * 0.9);
    }
    for (let k = 0; k < 60; k++) {
      const th = rng.next() * TAU, y = rng.sign() * rng.range(8, 115);
      if (!clearAt(th, y, 1.5)) continue;
      const mb = smb(th);
      mb.pushTransform(frameAt(th, y, rng.next() * TAU)); sensorPost(mb); mb.popTransform();
      circleObs(th, y, 0.1, 1.2);
    }
    for (const s of STREAMS) for (let k = 0; k < 5; k++) {
      const ay = [60, 125, 145, 165, 185][k];
      if (s.sgn * (s.sgn * ay - riverY(s.th)) < riverW(s.th) / 2 + 6) continue;
      const th = s.th + 3.2 / (R0 - terrainH(s.th, s.sgn * ay)), y = s.sgn * (ay + 2);
      const mb = smb(th);
      mb.pushTransform(frameAt(th, y)); valve(mb); mb.popTransform();
    }
  }

  // ---------------------------------------------------------------- misting masts (X43), cap dew (X41), river current (X40)
  const MAST_H = 3.3;
  function buildMasts() {
    for (const m of MASTS) {
      const mb = smb(m.th);
      mb.pushTransform(frameAt(m.th, m.y, H.hash(Math.round(m.y * 7)) * TAU, -0.02));
      mb.setColor(0xb4aea4, 0.85).setMat(0, 0, 5, Z);
      mb.cylinder(0.26, 0.1, 10, { y0: -0.06 });
      mb.setColor(0xb9bfc5, 0.35).setMat(0.8, 0, 2, Z);
      mb.cylinder(0.045, MAST_H - 0.04, 8, { y0: 0.04 });
      mb.cylinder(0.075, 0.12, 10, { y0: 0.04 });
      // Note: misting head: hub, drip ring and six nozzles.
      mb.cylinder(0.08, 0.16, 10, { y0: MAST_H - 0.06 });
      mb.cylinder(0.2, 0.025, 16, { y0: MAST_H + 0.1 });
      mb.setColor(0x2f3438, 0.5).setMat(0.4, 0, 0, Z);
      for (let a = 0; a < 6; a++) { const an = (a / 6) * TAU; mb.box([Math.cos(an) * 0.19, MAST_H + 0.09, Math.sin(an) * 0.19], [0.018, 0.022, 0.018]); }
      // Note: valve box on the footing with the feed pipe into the ground and a green status lamp.
      mb.setColor(0x4d6358, 0.7).setMat(0.1, 0, 0, Z);
      mb.box([0.2, 0.17, 0], [0.09, 0.13, 0.11]);
      mb.setColor(0x2a62a8, 0.45).setMat(0.4, 0, 0, Z);
      mb.box([0.2, 0.02, 0], [0.025, 0.06, 0.025]);
      mb.setColor(0x40ff90, 0.3).setMat(0, 0.4, 0, Z);
      mb.box([0.291, 0.25, 0], [0.003, 0.012, 0.012]);
      mb.popTransform();
      circleObs(m.th, m.y, 0.3, MAST_H + 0.2, 'mast');
      m.pos = onGround(m.th, m.y);
      const head = onGround(m.th, m.y, MAST_H + 0.12);
      if (typeof H.water.addSprinkler === 'function') m.handle = H.water.addSprinkler({ head, radius: IRR.radius - 1.5, zone: Z, seed: MASTS.indexOf(m) + 1 });
    }
  }
  // Note: condensation layer just inside both cap glasses; it only draws while dew is forming (H.post.mist.dew).
  const capDew = [];
  function buildCapDew() {
    const R = C.SPHERE_OUTER - 0.08, pa = Math.acos((C.POLAR_CAP_Y - 2) / C.SPHERE_OUTER), NA = 96, NV = 12;
    for (const sg of [1, -1]) {
      const pos = [], uv = [];
      const pt = (a, j) => { const pol = pa * (1 - j / NV), r = R * Math.sin(pol); return [Math.cos(a) * r, R * Math.cos(pol) * sg, Math.sin(a) * r]; };
      const tuv = (a, j) => { const pol = pa * (1 - j / NV); return [(a * R * Math.max(Math.sin(pol), 0.02)) / 0.45, 0.3 + 0.4 * (j / NV)]; };
      for (let j = 0; j < NV; j++) for (let q = 0; q < NA; q++) {
        const a0 = (q / NA) * TAU, a1 = ((q + 1) / NA) * TAU;
        const P4 = [pt(a0, j), pt(a1, j), pt(a1, j + 1), pt(a0, j + 1)], U4 = [tuv(a0, j), tuv(a1, j), tuv(a1, j + 1), tuv(a0, j + 1)];
        for (const k of j + 1 < NV ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) { pos.push(...P4[k]); uv.push(...U4[k]); }
      }
      const it = H.glass.add({ positions: new Float32Array(pos), frameUV: new Float32Array(uv), tint: [0.93, 0.96, 0.98], opacity: 0, zone: Z, grid: { line: 0.05, radius: 0 }, aqua: false, outward: true });
      if (it) { it.visible = false; capDew.push(it); }
    }
  }
  // Note: roofed or glazed ground discs where no drizzle falls (kiosks, central-lift stations, domes with airlocks, sheds).
  const COVERS = [];
  function coverList() {
    for (const th of C.SPOKE_THETA) COVERS.push({ p: geo.cyl(th, 0, R0), r: 8.0 });
    for (const th of CLIFT) COVERS.push({ p: geo.cyl(th, 0, R0), r: 8.6 });
    for (const d of DOMES) { COVERS.push({ p: geo.cyl(d.th, d.y, R0 - d.h), r: 8.7 }); COVERS.push({ p: geo.cyl(d.th + 9.8 / R0, d.y, R0 - d.h), r: 2.4 }); }
    for (const c of COVERS) c.d = 0;
  }
  const IRS = { gain: 0, wet: 0 };
  const climate = { rain: 0, wet: 0, dew: 0, fog: 0, drizzle: 0 };
  let drizzle = null;
  const DRIZZLE_K = 0.85;
  function setWx(p) { p.set2f('uGardenWx', climate.wet, climate.dew); }
  // Note: per frame: masts, drizzle and ground sheen from the ship's misting schedule, cap condensation from the dawn climate.
  function updateClimate() {
    const cp = H.camera.pos, camIn = H.camera.zoneId === Z;
    irrigation(null, H.time.shipHour || 0, IRS);
    const W = plantMist();
    for (let i = 0; i < MASTS.length; i++) {
      const m = MASTS[i], mv = W && H.env.rainForce == null ? mastOutput(i) : null;
      m.gain = mv !== null ? mv : IRS.gain; m.wet = IRS.wet;
      if (m.handle) m.handle.gain = m.gain;
    }
    climate.rain = camIn ? IRS.gain : 0;
    climate.wet = IRS.wet;
    const pm = H.post && H.post.mist;
    climate.dew = pm ? pm.dew : 0;
    climate.fog = pm ? pm.fog : 0;
    for (const it of capDew) { it.opacity = 0.11 * climate.dew; it.visible = climate.dew > 0.02; }
    climate.drizzle = camIn ? IRS.gain * DRIZZLE_K : 0;
    if (!drizzle) return;
    drizzle.gain = climate.drizzle;
    if (!(climate.drizzle > 0)) return;
    let th = Math.atan2(cp[2], cp[0]);
    if (th < 0) th += TAU;
    const h = terrainH(th, cp[1], INFO), hw = Number.isNaN(INFO.water) ? h : Math.max(h, INFO.water);
    const camRho = Math.hypot(cp[0], cp[2]);
    // Note: drops land 0.4 m below the ground under the camera (depth hides them at contact) and start 2.5-9.5 m above it, and at least 1 m above the eye (bridges, roofs).
    drizzle.rhoLand = R0 - hw + 0.4;
    drizzle.rhoTop = Math.min(R0 - hw - 2.5, camRho - 1);
    drizzle.span = 7;
    for (const c of COVERS) c.d = (c.p[0] - cp[0]) ** 2 + (c.p[1] - cp[1]) ** 2 + (c.p[2] - cp[2]) ** 2;
    const cv = drizzle.covers;
    cv.fill(0);
    for (let k = 0; k < 4; k++) {
      let best = null;
      for (const c of COVERS) if (c.d >= 0 && (!best || c.d < best.d)) best = c;
      if (!best) break;
      cv[k * 4] = best.p[0]; cv[k * 4 + 1] = best.p[1]; cv[k * 4 + 2] = best.p[2]; cv[k * 4 + 3] = best.r;
      best.d = -1;
    }
  }
  // Note: FIX-F5: water sounds and the wading current follow the plant flows through H.water.flowK (1 without the plant model).
  const FLOW_EM = [], RIVER_SRC = { river: true }, STREAM_SRC = STREAMS.map((s, k) => [0, 1, 2].map((part) => ({ stream: k, part })));
  const flowK = (src) => (H.water && typeof H.water.flowK === 'function' ? H.water.flowK(src) : 1);
  function updateFlowSounds() {
    for (let i = 0; i < FLOW_EM.length; i++) { const e = FLOW_EM[i]; e.em.gain = e.g0 * Math.pow(Math.min(1.5, flowK(e.src)), e.exp); }
  }
  // Note: surface flow (m/s along +t and +Y) of the river and the streams at (th, y); zero elsewhere (same field as the water surfaces).
  function flowAt(th, y, out) {
    out[0] = 0; out[1] = 0;
    const yr = riverY(th), w = riverW(th);
    if (Math.abs(y - yr) < w / 2 + 1.2) {
      if (Math.abs(ad(th, WETLAND)) * R0 < 34 && y < yr - w / 2 + 1) return out;
      const dir = riverDY(th) / R0, len = Math.hypot(1, dir), sp = (0.7 - 0.4 * Math.min(1, bendK(th))) * flowK(RIVER_SRC);
      out[0] = sp / len; out[1] = (sp * dir) / len;
      return out;
    }
    const ay = Math.abs(y);
    for (const st of STREAMS) {
      if (st.sgn * y <= 0 || Math.abs(ad(th, st.th)) * (R0 - 40) > 1.8 || st.sgn * (y - yr) < w / 2 - 1.5) continue;
      const pt = ay > 205 ? 0 : ay > 120 ? 1 : 2;
      out[1] = -st.sgn * [0.8, 1.1, 1.5][pt] * flowK(STREAM_SRC[STREAMS.indexOf(st)][pt]);
      return out;
    }
    return out;
  }
  // Note: wading: the current carries the feet downstream (step hook, no core change); it fades out in shallow water so it never pushes the player up a bank.
  const FLW = [0, 0], cT = [0, 0, 0], cQ = [0, 0, 0];
  function currentHook(DT) {
    const P = H.player;
    if (!P.inWater || !P.grounded || P.attached !== null || P.zone !== 'garden') return;
    const p = P.pos, y = p[1];
    let th = Math.atan2(p[2], p[0]);
    if (th < 0) th += TAU;
    flowAt(th, y, FLW);
    const k = 0.8 * sm(0.12, 0.75, P.waterDepth);
    if (k <= 0 || (FLW[0] === 0 && FLW[1] === 0)) return;
    geo.tangent(p, cT);
    cQ[0] = p[0] + cT[0] * FLW[0] * k * DT; cQ[1] = y + FLW[1] * k * DT; cQ[2] = p[2] + cT[2] * FLW[0] * k * DT;
    const g = provider(cQ);
    if (!g || g.waterRho === undefined || g.rho - g.waterRho < 0.1 || g.rho < Math.hypot(p[0], p[2]) - 0.08) return;
    const kr = Math.hypot(p[0], p[2]) / Math.hypot(cQ[0], cQ[2]);
    p[0] = cQ[0] * kr; p[1] = cQ[1]; p[2] = cQ[2] * kr;
  }

  // ---------------------------------------------------------------- planting
  function clearAt(th, y, m) {
    const ay = Math.abs(y);
    if (ay >= 247) return false;
    const yr = riverY(th), w = riverW(th);
    if (ay < 120) {
      if (Math.abs(y - yr) - w / 2 < m) return false;
      if (pathD(th, y) < m) return false;
      for (const p of PADS) if (Math.hypot(ad(th, p.th) * R0, y - p.y) < p.r + m + (p.kind === 'clift' ? 8 : p.kind === 'dome' ? 11 : 0)) return false;
      if (Math.abs(ad(th, WETLAND)) * R0 < 36 && y < yr && y > yr - w / 2 - 19) return false;
      if (Math.hypot(ad(th, HIVES.th) * R0, y - HIVES.y) < 9 + m) return false;
      for (const b of BRIDGES) { const u = ad(th, b.th0) / b.dth; if (u > -0.1 && u < 1.1 && ay < 3 + m) return false; }
      if (th > BAMBOO.th0 && th < BAMBOO.th1 && y > BAMBOO.y0 && y < BAMBOO.y1) return false;
    } else if (ay < 205) {
      const i = Math.min(7, Math.floor((ay - 120) / 10)), u = ay - TB[i];
      if (i < 7 && (u > 9.0 || u < 0.6)) return false;
      if (i < 7 && stairDist(i, th, Math.sign(y)) < STAIR_W + m) return false;
      for (const f of TREAD_FEATS) if (Math.sign(f.y) === Math.sign(y) && Math.abs(f.y - y) < 7 && Math.abs(ad(th, f.th)) * TRHO[i] < f.half + 2) return false;
      if (Math.hypot(ad(th, COMPOST.th) * TRHO[2], y - COMPOST.y) < 6) return false;
    }
    for (const s of STREAMS) if (s.sgn * y > 0 && Math.abs(ad(th, s.th)) * (R0 - 60) < 2.6 + m && s.sgn * (y - yr) > w / 2 - 2) return false;
    for (const q of MASTS) if (Math.hypot(ad(th, q.th) * R0, y - q.y) < 1.0 + m) return false;
    return true;
  }

  function planting(rng) {
    const lists = {};
    const add = (sp, th, y, lift = 0) => { (lists[sp] || (lists[sp] = [])).push(geo.cyl(th, y, R0 - terrainH(th, y) - lift)); };
    const tree = (sp, th, y, obs = true) => { add(sp, th, y); if (obs) circleObs(th, y, H.veg.info(sp).trunkRadius + 0.12, 6, 'trees'); };
    const Q = H.Q.name === 'low' ? 0.7 : 1;
    const groveN = (th, y) => H.noise.fbmCyl(th, y, R0, 0.006, 2);
    const spN = (th, y) => H.noise.fbmCyl(th + 1.7, y, R0, 0.004, 2);
    // Note: valley groves and meadow trees.
    for (let i = 0; i < 8000 * Q; i++) {
      const th = rng.next() * TAU, y = rng.range(-116, 116);
      if (!clearAt(th, y, 2.5)) continue;
      const g = groveN(th, y);
      if (g < -0.15 && !rng.chance(0.1)) continue;
      const yr = riverY(th), dR = Math.abs(y - yr) - riverW(th) / 2;
      let sp;
      if (dR < 11 && rng.chance(0.55)) sp = rng.chance(0.75) ? 'willow' : 'birch';
      else if (Math.abs(ad(th, PALMS.th)) * R0 < 45 && y > yr && y < yr + 40) sp = 'palm';
      else {
        const v = spN(th, y);
        sp = v < -0.25 ? 'birch' : v < 0 ? 'oak' : v < 0.2 ? 'maple' : v < 0.4 ? 'cherry' : 'pine';
        if (rng.chance(0.12)) sp = rng.pick(['oak', 'maple', 'birch', 'cherry']);
      }
      tree(sp, th, y);
    }
    for (let i = 0; i < 420; i++) {
      const th = rng.range(BAMBOO.th0, BAMBOO.th1), y = rng.range(BAMBOO.y0, BAMBOO.y1);
      if (pathD(th, y) < 1.5 || Math.abs(y - riverY(th)) < riverW(th) / 2 + 2) continue;
      add('bamboo', th, y);
      if (i % 3 === 0) circleObs(th, y, 0.25, 6, 'trees');
    }
    // Note: undergrowth, meadow flowers and path hedges.
    for (let i = 0; i < 9000 * Q; i++) {
      const th = rng.next() * TAU, y = rng.range(-118, 118);
      if (!clearAt(th, y, 0.8)) continue;
      const g = groveN(th, y);
      const sp = g > 0 ? rng.pick(['fern', 'shrub', 'fern', 'flowers']) : rng.pick(['flowers', 'flowers', 'grass', 'shrub', 'flowers', 'grass']);
      add(sp, th, y);
    }
    for (let i = 0; i < 260; i++) {
      const th = HIVES.th + rng.range(-30, 30) / R0, y = HIVES.y + rng.range(-14, 14);
      if (Math.hypot(ad(th, HIVES.th) * R0, y - HIVES.y) < 5 || pathD(th, y) < 0.8) continue;
      add('flowers', th, y);
    }
    for (let j = 0; j < 900; j++) {
      const th = rng.next() * TAU, side = rng.sign();
      const y = side * rng.range(3.2, 3.6);
      if (!PADS.every((p) => Math.hypot(ad(th, p.th) * R0, y - p.y) > p.r + 4) || BRIDGES.some((b) => { const u = ad(th, b.th0) / b.dth; return u > -0.3 && u < 1.3; })) continue;
      if (H.noise.fbmCyl(th, 0, R0, 0.02, 1) < 0.1) continue;
      add('hedge', th, y);
    }
    // Note: riverbanks: reeds, ferns, lilypads in the slow bends, the wetland reed bed.
    for (let i = 0; i < 2600 * Q; i++) {
      const th = rng.next() * TAU, yr = riverY(th), w = riverW(th);
      const side = rng.sign(), y = yr + side * (w / 2 + rng.range(-1.3, 0.9));
      if (pathD(th, y) < 0.5 || Math.abs(y) < 2.5) continue;
      if (STREAMS.some((s) => Math.abs(ad(th, s.th)) * R0 < 3)) continue;
      add('reeds', th, y);
    }
    for (let i = 0; i < 1400 * Q; i++) {
      const th = rng.next() * TAU, yr = riverY(th), w = riverW(th);
      const y = yr + rng.sign() * (w / 2 + rng.range(1.5, 7));
      if (!clearAt(th, y, 0.4)) continue;
      add(rng.chance(0.6) ? 'fern' : 'flowers', th, y);
    }
    for (const b of [BENDS[0], BENDS[2]]) for (let i = 0; i < 90; i++) {
      const th = b + rng.range(-28, 28) / R0, yr = riverY(th), w = riverW(th);
      const y = yr + rng.range(0.05, 0.42) * w;
      (lists.lilypad || (lists.lilypad = [])).push(geo.cyl(th, y, WATER_RHO - 0.02));
    }
    for (let i = 0; i < 1100 * Q; i++) {
      const th = WETLAND + rng.range(-34, 34) / R0, yr = riverY(th), w = riverW(th);
      const y = yr - w / 2 - rng.range(-1, 18);
      if (rng.chance(0.25) && Math.abs(ad(th, WETLAND)) * R0 < 26) continue;
      if (Math.abs(y) < 2.4) continue;
      add('reeds', th, y);
    }
    // Note: terraces: crop rows, orchards, cypress rows, succulent beds, shrubs.
    for (const sgn of [1, -1]) for (let i = 0; i < 8; i++) {
      const rr = TRHO[i], nb = Math.floor((TAU * rr) / 40);
      for (let b = 0; b < nb; b++) {
        const th0 = (b * 40) / rr, thm = ((b + 0.5) * 40) / rr;
        const ym = sgn * (TB[i] + 5);
        if (!clearAt(thm, ym, 0)) continue;
        if (i < 7 && cropTread(i, thm, ym)) {
          const kind = rng.pick(['crops', 'crops', 'crops', 'succulent', 'flowers']);
          for (let r = 0; r < 4; r++) for (let q = 0; q < 16; q++) {
            const th = th0 + ((q + 0.5) * 2.5) / rr, y = sgn * (TB[i] + 1.8 + r * 2);
            if (clearAt(th, y, 0.2)) add(kind, th, y);
          }
        } else {
          const style = ghash(i, b, sgn + 7) % 4;
          if (style === 0) for (let q = 0; q < 6; q++) { const th = th0 + ((q + 0.5) * 6.6) / rr, y = sgn * (TB[i] + (i === 7 ? 6 : 7.8)); if (clearAt(th, y, 0.5)) tree('cypress', th, y); }
          else if (style === 1) for (let q = 0; q < 4; q++) { const th = th0 + ((q + 0.5) * 10) / rr, y = sgn * (TB[i] + 4.5); if (clearAt(th, y, 1)) tree(rng.chance(0.6) ? 'cherry' : 'maple', th, y); }
          else if (style === 2) for (let q = 0; q < 20; q++) { const th = th0 + rng.next() * 40 / rr, y = sgn * (TB[i] + rng.range(1.2, 8.5)); if (clearAt(th, y, 0.3)) add('succulent', th, y); }
          else for (let q = 0; q < 10; q++) { const th = th0 + rng.next() * 40 / rr, y = sgn * (TB[i] + rng.range(1.2, 8.5)); if (clearAt(th, y, 0.3)) add(rng.pick(['shrub', 'flowers', 'fern']), th, y); }
        }
      }
    }
    // Note: cliff foot treeferns and vines, vines along the plateau lip, plateau pines and scrub.
    for (let i = 0; i < 1300 * Q; i++) {
      const th = rng.next() * TAU, sgn = rng.sign(), fy = faceY(th);
      const r = rng.next();
      if (r < 0.45) { const y = sgn * (fy - rng.range(0.3, 1.0)); add('vine', th, y); }
      else if (r < 0.7) { const y = sgn * (fy + 1.4 + rng.range(0.2, 1.5)); add('vine', th, y); }
      else if (r < 0.85) { const y = sgn * rng.range(192, fy - 2); if (clearAt(th, y, 0.5)) add('treefern', th, y); }
      else { const y = sgn * (fy - rng.range(2, 8)); if (clearAt(th, y, 0.3)) add('fern', th, y); }
    }
    for (let i = 0; i < 1800 * Q; i++) {
      const th = rng.next() * TAU, sgn = rng.sign(), fy = faceY(th);
      const y = sgn * rng.range(fy + 3, 246);
      if (STREAMS.some((s) => s.sgn === sgn && Math.abs(ad(th, s.th)) * 250 < 4)) continue;
      add(rng.pick(['pine', 'shrub', 'shrub', 'fern', 'pine', 'treefern']), th, y);
    }
    for (const sp of Object.keys(lists)) H.veg.addMany(sp, lists[sp], { zone: Z });
    const n = Object.values(lists).reduce((a, l) => a + l.length, 0);
    return n;
  }

  // ---------------------------------------------------------------- life particles (fireflies, pollen, bees)
  const PVS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
uniform float uPx;
// Warning: no shadow-map fetch in this vertex shader (ANGLE D3D11 draw-time recompiles stall every frame); the motes' shadow tap is in the fragment shader.
out vec3 vCol;
out float vA;
flat out int vKind;
flat out vec3 vRel;
void main() {
  float t = timeSec();
  float sd = aNormal.x;
  int kind = int(aNormal.y + 0.5);
  vec3 wp = aPos;
  vec3 col = vec3(0.0);
  float a = 0.0, size = 0.05;
  if (kind == 1) {
    vec3 rel = aPos + vec3(t * 0.21 + 2.5 * sin(t * 0.07 + sd * 30.0), 1.5 * sin(t * 0.05 + sd * 11.0), 2.5 * cos(t * 0.06 + sd * 7.0));
    rel = mod(rel - uCamPos.xyz, 36.0) - 18.0;
    wp = uCamPos.xyz + rel;
    float d = length(rel);
    a = interiorDaylight() * smoothstep(18.0, 6.0, d) * smoothstep(0.4, 1.5, d);
    col = vec3(1.0, 0.93, 0.75) * (luminance(zoneLightColor(ZONE_GARDEN)) * 0.06 + 0.03);
    size = 0.03;
  } else if (kind == 3) {
    // Note: dust motes (X47) in a 7 m box round the camera, glinting toward the light; the fragment shader keeps only those in direct zone light.
    vec3 rel = aPos * 7.0 + vec3(sin(t * 0.13 + sd * 20.0), sin(t * 0.09 + sd * 13.0), cos(t * 0.11 + sd * 7.0)) * 0.35 + vec3(t * 0.04, t * 0.012, t * 0.03);
    rel = mod(rel - uCamPos.xyz, 7.0) - 3.5;
    wp = uCamPos.xyz + rel;
    float d = length(rel);
    float fwd = pow(max(dot(rel / max(d, 1e-3), uLightDir.xyz), 0.0), 5.0);
    float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * (1.3 + sd * 2.7) + sd * 50.0), 6.0);
    a = interiorDaylight() * smoothstep(3.5, 2.2, d) * smoothstep(0.25, 0.7, d);
    col = uLightColor.rgb * (0.06 + 1.6 * fwd) * tw;
    size = 0.02;
  } else {
    vec3 up = upAt(aPos), tg = tangentAt(aPos);
    if (kind == 0) {
      wp = aPos + tg * (1.8 * sin(t * 0.31 + sd * 40.0)) + vec3(0.0, 1.6 * sin(t * 0.27 + sd * 23.0), 0.0) + up * (0.5 * sin(t * 0.45 + sd * 9.0));
      float blink = pow(0.5 + 0.5 * sin(t * (1.1 + sd) + sd * 60.0), 5.0);
      a = artificialLevel() * (0.15 + blink) * smoothstep(160.0, 40.0, length(wp - uCamPos.xyz));
      col = vec3(1.6, 2.6, 0.5);
      size = 0.07;
    } else {
      float ang = t * (1.6 + sd * 1.3) + sd * 50.0;
      float r = 0.6 + 1.4 * fract(sd * 7.3);
      wp = aPos + tg * (cos(ang) * r) + vec3(0.0, sin(ang * 1.3) * r, 0.0) + up * (0.6 + 0.4 * sin(ang * 2.1));
      a = interiorDaylight() * smoothstep(25.0, 8.0, length(wp - uCamPos.xyz));
      col = vec3(0.06, 0.045, 0.01);
      size = 0.03;
    }
  }
  if (kind == 3 ? camZone() != ZONE_GARDEN && camZone() != ZONE_RING : camZone() != ZONE_GARDEN) a = 0.0;
  vec3 rc = wp - uCamPos.xyz;
  float dist = max(length(rc), 0.1);
  gl_Position = a > 0.003 ? toClip(rc) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = a > 0.003 ? clamp(size * uPx / dist, 1.0, 14.0) : 0.0;
  vCol = col; vA = a; vKind = kind; vRel = rc;
}`;
  const PFS = `
#include DEPTH_FS
uniform sampler2DShadow uShadowMap0;
in vec3 vCol;
in float vA;
flat in int vKind;
flat in vec3 vRel;
out vec4 outColor;
// Note: one cascade-0 tap per mote (motes stay within 3.5 m); without shadow maps motes show only in the open garden.
float garden_moteSun() {
  if (uShadowParams.w < 0.5) return camZone() == ZONE_GARDEN ? 0.5 : 0.0;
  vec3 sc = (uShadowMat0 * vec4(vRel + uLightDir.xyz * 0.05, 1.0)).xyz;
  return sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0 ? textureLod(uShadowMap0, sc, 0.0) : 1.0;
}
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float f = exp(-r2 * 3.0) * vA;
  if (vKind == 3) { f *= garden_moteSun(); if (f < 0.002) discard; }
  outColor = vKind == 2 ? vec4(vCol * f, f) : vec4(vCol * f, 0.0);
  writeDepth();
}`;
  let pProg = null, pVao = null, pCount = 0, moteStart = 0;
  function buildParticles(rng) {
    const q = H.Q.particles;
    const data = [];
    const put = (p, sd, kind) => data.push(p[0], p[1], p[2], sd, kind, 0);
    for (let i = 0; i < 3000 * q; i++) {
      const th = rng.next() * TAU;
      let y;
      if (rng.chance(0.6)) { const yr = riverY(th), w = riverW(th); y = yr + rng.sign() * (w / 2 + rng.range(-2, 9)); }
      else y = rng.range(-110, 110);
      const h = Math.max(terrainH(th, y), H_W);
      put(geo.cyl(th, y, R0 - h - rng.range(0.4, 2.2)), rng.next(), 0);
    }
    for (let i = 0; i < 700 * q; i++) put([rng.next() * 36, rng.next() * 36, rng.next() * 36], rng.next(), 1);
    for (let i = 0; i < 70; i++) { const th = HIVES.th + rng.range(-12, 12) / R0, y = HIVES.y + rng.range(-8, 8); put(onGround(th, y), rng.next(), 2); }
    moteStart = data.length / 6;
    const mr = H.rng('garden-motes');
    for (let i = 0; i < Math.round(3000 * Math.max(q, 0.4)); i++) put([mr.next(), mr.next(), mr.next()], mr.next(), 3);
    pCount = data.length / 6;
    const gl = H.gl.ctx;
    const vbo = H.gl.buffer(new Float32Array(data));
    pVao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 24, 0);
      g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 3, g.FLOAT, false, 24, 12);
    });
    pProg = H.gl.program('garden-life', PVS, PFS);
    void gl;
  }

  // ---------------------------------------------------------------- animated hens and care robots
  const dyn = [];
  function buildDynamics() {
    const hen = new H.MeshBuilder(512);
    hen.setColor(0xb8743a, 0.85).setMat(0, 0, 0, Z);
    hen.pushTransform(S3(1.25, 0.9, 0.85)); hen.sphere(0.16, 10, 7, { center: [0, 0.3, 0] }); hen.popTransform();
    hen.sphere(0.08, 8, 6, { center: [0.2, 0.46, 0] });
    hen.setColor(0xc8281e, 0.7).setMat(0, 0, 0, Z);
    hen.box([0.2, 0.55, 0], [0.04, 0.03, 0.012]);
    hen.setColor(0xe8b030, 0.6).setMat(0, 0, 0, Z);
    hen.pushTransform(T(0.27, 0.45, 0)); hen.pushTransform(m4.fromAxisAngle(m4.create(), [0, 0, 1], -PI / 2)); hen.cone(0.025, 0.06, 5); hen.popTransform(); hen.popTransform();
    hen.box([0, 0.08, 0.05], [0.012, 0.08, 0.012]); hen.box([0, 0.08, -0.05], [0.012, 0.08, 0.012]);
    hen.setColor(0x5a3a20, 0.8).setMat(0, 0, 0, Z);
    hen.box([-0.22, 0.38, 0], [0.06, 0.1, 0.03]);
    const henMesh = hen.upload();
    const rr = TRHO[COOP.t];
    for (let i = 0; i < 6; i++) {
      const m = m4.create(), mb = m4.create(), mr = m4.create(), p = [0, 0, 0];
      dyn.push(H.render.addDynamic({
        mesh: henMesh, castShadow: true,
        getModel: () => {
          const t = H.time.real, f1 = 0.11 * (1 + 0.3 * i), f2 = 0.09 * (1 + 0.2 * i);
          const x = 3.2 * Math.sin(t * f1 + i * 2.1), z = 2.2 * Math.sin(t * f2 + i * 4.3);
          const vx = 3.2 * f1 * Math.cos(t * f1 + i * 2.1), vz = 2.2 * f2 * Math.cos(t * f2 + i * 4.3);
          geo.cyl(COOP.th + x / rr, COOP.y + z, rr, p);
          geo.basis(p, Math.atan2(vz, vx), 1, mb);
          const peck = Math.pow(Math.max(0, Math.sin(t * 2.3 + i * 1.7)), 6) * 0.7;
          m4.fromAxisAngle(mr, [0, 0, 1], -peck);
          return m4.multiply(m, mb, mr);
        },
      }));
    }
    const bot = new H.MeshBuilder(1024);
    bot.setColor(0xf0f2f3, 0.4).setMat(0.1, 0, 3, Z);
    bot.box([0, 0.38, 0], [0.45, 0.16, 0.3]);
    bot.setColor(0xff7a1a, 0.5).setMat(0, 0, 0, Z);
    bot.box([0, 0.38, 0], [0.46, 0.03, 0.31]);
    bot.setColor(0x24282c, 0.7).setMat(0, 0, 0, Z);
    for (const [x, z] of [[-0.32, 0.32], [0.32, 0.32], [-0.32, -0.32], [0.32, -0.32]]) { bot.pushTransform(T(x, 0.16, z)); bot.pushTransform(m4.fromAxisAngle(m4.create(), [1, 0, 0], PI / 2)); bot.cylinder(0.16, 0.08, 10, { y0: -0.04 }); bot.popTransform(); bot.popTransform(); }
    bot.setColor(0xc8cdd2, 0.4).setMat(0.8, 0, 2, Z);
    bot.box([-0.25, 0.8, 0], [0.025, 0.3, 0.025]);
    bot.box([0.35, 0.62, 0], [0.18, 0.02, 0.02]);
    bot.setColor(0x5ab0ff, 0.4).setMat(0, 0.6, 0, Z);
    bot.box([-0.25, 1.12, 0], [0.05, 0.03, 0.05]);
    const botMesh = bot.upload();
    const routes = [[1, 30 * DEG, 0], [-1, 150 * DEG, 0], [1, 230 * DEG, 4], [-1, 330 * DEG, 4]];
    routes.forEach(([sgn, th0, ti], i) => {
      const m = m4.create(), p = [0, 0, 0], rrr = TRHO[ti], y = sgn * (TB[ti] + 0.8);
      dyn.push(H.render.addDynamic({
        mesh: botMesh, castShadow: true,
        getModel: () => {
          const t = H.time.real, w = 0.4 / 45, ph = t * w + i * 1.3;
          const s = 45 * Math.sin(ph), v = Math.cos(ph);
          geo.cyl(th0 + s / rrr, y, rrr, p);
          return geo.basis(p, v >= 0 ? 0 : PI, 1, m);
        },
      }));
    });
  }

  // ---------------------------------------------------------------- physics provider
  const gRes = { rho: 0, normal: [0, 0, 0], surface: 'grass', waterRho: undefined };
  const up_ = [0, 0, 0], t_ = [0, 0, 0];
  const HOLE2 = (C.CAB_R + 0.3) * (C.CAB_R + 0.3);
  function provider(p) {
    const rho = Math.hypot(p[0], p[2]), y = p[1];
    if (rho > RS || y > 250 || y < -250) return null;
    let th = Math.atan2(p[2], p[0]);
    if (th < 0) th += TAU;
    if (y * y < HOLE2) {
      const m = (((th + PI / 6) % (PI / 3)) + PI / 3) % (PI / 3) - PI / 6;
      const ds = m * R0;
      if (ds * ds + y * y < HOLE2) return null;
    }
    geo.up(p, up_);
    geo.tangent(p, t_);
    const o = overlay(th, y);
    if (o) {
      gRes.rho = R0 - o.h; gRes.surface = o.surf; gRes.waterRho = undefined;
      v3.copy(gRes.normal, up_);
      return gRes;
    }
    const h = terrainH(th, y, INFO);
    gRes.surface = INFO.surf;
    gRes.waterRho = !Number.isNaN(INFO.water) && INFO.water > h ? R0 - INFO.water : undefined;
    if (gRes.waterRho !== undefined) gRes.surface = 'water';
    else if (gRes.surface === 'water') gRes.surface = 'soil';
    const e = 0.3, rr = R0 - h;
    const hT = terrainH(th + e / rr, y), hY = terrainH(th, y + e);
    const gt = (hT - h) / e, gy = (hY - h) / e;
    const n = gRes.normal;
    n[0] = up_[0] - t_[0] * gt; n[1] = -gy; n[2] = up_[2] - t_[2] * gt;
    v3.normalize(n, n);
    gRes.rho = rr;
    return gRes;
  }

  // ---------------------------------------------------------------- labels
  function areaAt(th, y) {
    const ay = Math.abs(y);
    for (const p of PADS) {
      if (Math.hypot(ad(th, p.th) * R0, y - p.y) < p.r + 3) {
        if (p.kind === 'kiosk') return 'Kiosk ' + C.SPOKE_LABELS[Math.round(p.th / (PI / 3)) % 6];
        if (p.kind === 'clift') return 'Central Lift Station';
        if (p.kind === 'fountain') return 'Great Fountain';
        return 'Specimen Domes';
      }
    }
    if (Math.abs(ad(th, GROVE.th)) * TRHO[3] < 25 && Math.abs(y - GROVE.y) < 8) return 'Memorial Grove';
    if (Math.abs(ad(th, ALLOT.th)) * TRHO[2] < 55 && Math.abs(y - ALLOT.y) < 8) return 'Allotments';
    if (Math.abs(ad(th, COOP.th)) * TRHO[1] < 12 && Math.abs(y - COOP.y) < 8) return 'Hen Coop';
    if (Math.hypot(ad(th, HIVES.th) * R0, y - HIVES.y) < 20) return 'Apiary';
    if (ay >= 200) return 'Cliffs';
    if (ay >= 120) return 'Terraces';
    if (Math.abs(ad(th, WETLAND)) * R0 < 40 && y < riverY(th)) return 'Wetland';
    if (Math.abs(y - riverY(th)) < riverW(th) / 2 + 4) return 'River';
    if (th > BAMBOO.th0 && th < BAMBOO.th1 && y > BAMBOO.y0 && y < BAMBOO.y1) return 'Bamboo Grove';
    return H.noise.fbmCyl(th, y, R0, 0.006, 2) > -0.05 ? 'Groves' : 'Meadows';
  }

  // ---------------------------------------------------------------- places
  function addPlaces() {
    const lookAt = (from, to) => v3.normalize([0, 0, 0], v3.sub([0, 0, 0], to, from));
    const eye = (q) => v3.addScaled([0, 0, 0], q, geo.up(q), C.EYE_HEIGHT);
    for (let k = 0; k < 6; k++) {
      const th = C.SPOKE_THETA[k] + 9.5 / R0;
      H.places.add({ id: 'garden-' + C.SPOKE_LABELS[k], label: 'Garden · Kiosk ' + C.SPOKE_LABELS[k], pos: geo.cyl(th, 0, R0), look: geo.frameAt(th).t, zone: 'garden' });
    }
    {
      const th = FOUNTAIN.th - 20 / R0, y = FOUNTAIN.y - 6;
      const pos = onGround(th, y), tgt = geo.cyl(FOUNTAIN.th, FOUNTAIN.y, R0 - FOUNTAIN.h - 6);
      H.places.add({ id: 'great-fountain', label: 'The Great Fountain', pos, look: lookAt(eye(pos), tgt), zone: 'garden' });
    }
    {
      const s = STREAMS[0], rr = TRHO[7];
      const th = s.th - 34 / rr, y = 193;
      const pos = geo.cyl(th, y, rr), tgt = geo.cyl(s.th, 203, R0 - (TH[7] + PLAT) / 2);
      H.places.add({ id: 'waterfall', label: 'Waterfall Cliffs', pos, look: lookAt(eye(pos), tgt), zone: 'garden' });
    }
    {
      const th = 75 * DEG, y = 125, pos = geo.cyl(th, y, TRHO[0]), f = geo.frameAt(th);
      const look = v3.normalize([0, 0, 0], [f.t[0] + f.up[0] * 0.3, 0.55, f.t[2] + f.up[2] * 0.3]);
      H.places.add({ id: 'terraces', label: 'Terraces', pos, look, zone: 'garden' });
    }
    {
      const ca = CLIFT[0] - 13 / R0, cl = geo.frameAt(ca);
      H.places.add({ id: 'central-lift', label: 'Central lift · station A', pos: geo.cyl(ca, 0, R0), look: v3.normalize([0, 0, 0], v3.addScaled([0, 0, 0], cl.t, cl.up, 0.35)), zone: 'garden' });
    }
    {
      const d0 = DOMES[0], th = d0.th + 22 / R0, y = d0.y - 6;
      const pos = onGround(th, y);
      H.places.add({ id: 'specimen-domes', label: 'Specimen domes', pos, look: lookAt(eye(pos), geo.cyl(d0.th, d0.y, R0 - d0.h - 3)), zone: 'garden' });
    }
    {
      const rr = TRHO[GROVE.t], th = GROVE.th - 30 / rr, f = geo.frameAt(th);
      H.places.add({ id: 'memorial-grove', label: 'Memorial grove', pos: geo.cyl(th, GROVE.y - 2, rr), look: v3.normalize([0, 0, 0], v3.addScaled([0, 0, 0], f.t, f.up, 0.08)), zone: 'garden' });
    }
    {
      const th = WETLAND + 6 / R0, y = riverY(th) - riverW(th) / 2 - 22;
      const pos = onGround(th, y), tgt = geo.cyl(WETLAND, riverY(WETLAND) - riverW(WETLAND) / 2 - 6, WATER_RHO - 1);
      H.places.add({ id: 'wetland', label: 'Reed-bed wetland', pos, look: lookAt(eye(pos), tgt), zone: 'garden' });
    }
    {
      const rr = TRHO[ALLOT.t], th = ALLOT.th - 39 / rr, f = geo.frameAt(th);
      H.places.add({ id: 'allotments', label: 'Allotments', pos: geo.cyl(th, ALLOT.y + 3.6, rr), look: v3.normalize([0, 0, 0], v3.addScaled([0, 0, 0], f.t, f.up, -0.22)), zone: 'garden' });
    }
  }

  H.addModule({
    name: 'garden',
    order: 50,
    label: 'Watering the garden',
    transparentOrder: 22,
    async init(ctx) {
      const rng = H.rng('garden');
      buildTerrain(ctx);
      ctx.progress(0.35, 'Watering the garden');
      buildWater();
      buildKiosks();
      buildFountain();
      buildBridges();
      buildTerraceProps();
      buildDomes();
      buildCycles();
      buildProps(rng);
      buildMasts();
      flushSecs();
      buildCapDew();
      coverList();
      if (typeof H.water.addDrizzle === 'function') drizzle = H.water.addDrizzle({ zone: Z });
      ctx.progress(0.6, 'Planting the garden');
      planting(rng);
      H.veg.setGrassField('garden', {
        density: (th, y) => {
          const ay = Math.abs(y);
          // Note: no tufts on retaining walls and the cliff face (steep terrain across the terrace steps).
          if (ay >= 115 && Math.abs(terrainH(th, y + 0.3) - terrainH(th, y - 0.3)) > 0.35) return 0;
          if (ay >= 120) return ay > 205 ? 0.35 : 0.5;
          if (!clearAt(th, y, 0.3)) return 0;
          return H.noise.fbmCyl(th, y, R0, 0.006, 2) > 0.1 ? 0.5 : 1;
        },
        groundRho,
      });
      if (typeof H.veg.setBreeze === 'function') H.veg.setBreeze('garden', { yaw: -PI / 2, strength: 0.5 });
      if (typeof H.veg.addBreezeSource === 'function') for (const g of FAN_GRILLES.slice(0, 8)) H.veg.addBreezeSource({ pos: g.pos, dir: g.dir, radius: 12, strength: 0.8 });
      for (const g of FAN_GRILLES) H.emitters.add({ type: 'fan', pos: g.pos, radius: 12, gain: 0.35 });
      H.emitters.add({ type: 'bees', pos: onGround(HIVES.th, HIVES.y, 1.0), radius: 15, gain: 0.6 });
      H.emitters.add({ type: 'hens', pos: geo.cyl(COOP.th, COOP.y, TRHO[COOP.t] - 0.5), radius: 15, gain: 0.5 });
      if (typeof H.water.addFish === 'function') {
        const yr = riverY(KOI);
        // Note: center on the water surface, shallow and kept to the deep channel of the bend (the bed is 0.9 m deep mid-channel, 0.55 m at 5 m out).
        H.water.addFish({ center: geo.cyl(KOI, yr + 1, WATER_RHO), radius: 4.5, depth: 0.3, count: 14, kind: 'koi', zone: Z });
      }
      buildParticles(rng);
      buildDynamics();
      H.phys.addObstacles('garden', obstacles);
      H.phys.removeGround('garden-default');
      H.phys.addGround('garden', provider);
      if (typeof H.phys.addStepHook === 'function') H.phys.addStepHook('garden-current', currentHook);
      for (let i = 0; i < 16; i++) {
        const th = (i / 16) * TAU, y = riverY(th);
        FLOW_EM.push({ em: H.emitters.add({ type: 'water', pos: geo.cyl(th, y, WATER_RHO), radius: 45, gain: 0.6 }), g0: 0.6, src: { river: true }, exp: 1.5 });
      }
      // Note: FIX-F5: each spring basin gurgles with its own outflow.
      for (const st of STREAMS) FLOW_EM.push({ em: H.emitters.add({ type: 'water', pos: onGround(st.th, st.sgn * 245.5, 0.4), radius: 18, gain: 0.45 }), g0: 0.45, src: { spring: true, stream: STREAMS.indexOf(st) }, exp: 0.5 });
      for (let i = 0; i < 10; i++) {
        const th = (i / 10) * TAU + 0.2, y = (i % 2 ? 1 : -1) * 80;
        H.emitters.add({ type: 'leaves', pos: onGround(th, y, 6), radius: 60, gain: 0.5 });
      }
      for (const sgn of [1, -1]) for (let i = 0; i < 3; i++) H.emitters.add({ type: 'wind', pos: geo.cyl((i / 3) * TAU + 0.5, sgn * 160, TRHO[4]), radius: 40, gain: 0.3 });
      H.zone.addLabeler((p, zone) => {
        if (zone !== 'garden') return null;
        const rho = Math.hypot(p[0], p[2]);
        const g = (rho * C.OMEGA * C.OMEGA) / C.G0;
        return 'Hub Garden · ' + areaAt(geo.theta(p), p[1]) + ' · ' + g.toFixed(1) + ' g';
      });
      addPlaces();
    },
    update() { updateClimate(); updateFlowSounds(); },
    drawTransparent(f) {
      // Note: the garden draws all life particles; in the ring only the dust motes (the tail of the buffer) are drawn.
      if (!pProg || !pCount || (f.zone !== 'garden' && f.zone !== 'ring')) return;
      const first = f.zone === 'garden' ? 0 : moteStart, n = pCount - first;
      if (n <= 0) return;
      const gl = H.gl.ctx;
      pProg.use();
      pProg.set1f('uPx', f.height / (2 * Math.tan(H.camera.fovY / 2)));
      gl.bindVertexArray(pVao);
      gl.drawArrays(gl.POINTS, first, n);
      gl.bindVertexArray(null);
      H.render.countDraw(n, 1);
    },
  });
  // Note: shared read-only helpers for other modules and tests (climate: rain at the camera 0..1, dew, fog; MASTS with live gain/wet; signs: sign/panel mounts).
  H.garden = { BOARDW, terrainH, groundRho, riverY, riverW, WATER_RHO, PADS, STREAMS, BRIDGES, TH, TB, PLAT, faceY, flowAt, MASTS, IRR, irrigation, climate, signs: SIGNS, covers: COVERS, get drizzle() { return drizzle; } };
})();
} catch (e) { __halcyonFileError("50-garden.js", e); } }
