'use strict';
/* ==== 30-ring.js ==== */
window.__halcyonFile = "30-ring.js";
{ try {
// Note: RING module: working-ship deck (shader-painted surface, signage, utility dressing), spoke lobbies, enclosed pressure-rated deck buildings,
// Note: shielded below-deck levels (home core, medical, containment, Haven D, spares vault) with descent portals, doors, lamps, grounds, places and labels.
(() => {
  const C = H.C, geo = H.geo, v3 = H.v3, m4 = H.m4, TAU = C.TAU;
  const R = C.R_FLOOR, D = C.CHUNK_DTHETA, RIB = C.RIB_DTHETA, CL = D * R, SP = (TAU / 6) * R, RIBL = RIB * R, CIRC = TAU * R;
  const Z = C.ZONE_RING, NE = H.mat.FLAG.NIGHT_EMISSIVE, DS = H.mat.FLAG.DOUBLE_SIDED;
  const HC = C.HOME_CORE, FR = HC.floorRho, CR = HC.ceilingRho, SPORT = HC.portal.theta * R;
  const wrapS = (s) => ((s % CIRC) + CIRC) % CIRC;
  const segMid = (k) => (16 * k + 8) * CL;
  const f4 = (x) => x.toFixed(4);

  // ------------------------------------------------------------------ facility layout (drives geometry, interior lighting, labels and places)
  // Note: deck buildings stand on service lanes set back from the walkway: facade at |y| = YF facing the walkway, depth D away from it.
  const YF = 15.5;
  // Note: A58 right-hand traffic in the 6 m middle lane: the y<0 half carries +s, the y>0 half carries -s; shader chevrons and painted stencils both derive from this table.
  const LANE_HALVES = C.LANE.halves;
  // Note: lane cross-section from C.LANE: belt half-width, amber edge, lamp dashes shifted 0.15 m inward (E-037) so they end just inside the route-line bundle.
  const LANE_HW = C.LANE.half, LANE_EDGE = C.LANE.edge, LAMP_Y = [C.LANE.edge[1], C.LANE.bundle.inner - 0.03];
  // Note: belt unit index in the shader = ((span * NP + part) * NH + half), the row order of C.BELTS; part bounds are the span-0 free-run starts (units are identical modulo the spoke pitch).
  const BELT_U = (() => {
    const rows = C.BELTS, span0 = rows.filter((r) => r.span === 0 && r.half === 0), hs = LANE_HALVES;
    return {
      n: rows.length, nq: Math.ceil(rows.length / 4), np: span0.length, nh: hs.length, spans: C.N_SPOKES,
      bounds: span0.slice(1).map((r) => r.s0), lo: span0[0].s0, hi: span0[span0.length - 1].s1,
      mids: hs.slice(1).map((h, i) => (hs[i].y + h.y) / 2),
    };
  })();
  // Note: JS mirror of the shader unit lookup (arc s, lateral y) -> index into C.BELTS or -1 outside every unit; checks compare it with the rows.
  const beltIndexAt = (s, y) => {
    if (Math.abs(y) >= LANE_HW) return -1;
    const w = wrapS(s), span = Math.floor(w / SP), ms = w - span * SP;
    if (ms < BELT_U.lo || ms > BELT_U.hi) return -1;
    let part = 0, half = 0;
    for (const b of BELT_U.bounds) if (ms >= b) part++;
    for (const m of BELT_U.mids) if (y >= m) half++;
    return (span * BELT_U.np + part) * BELT_U.nh + half;
  };
  // Note: constant-index select over the packed vec4 slots (bu >> 2), generated from BELT_U.nq; a runtime uniform-array index is an ANGLE/D3D11 rule violation (RC16-shaders-1).
  const beltSel = (arr) => Array.from({ length: BELT_U.nq }, (_, k) => (k === BELT_U.nq - 1 ? `${arr}[${k}]` : `bu < ${4 * k + 4} ? ${arr}[${k}] : `)).join('');
  // Note: the same lookup as GLSL, unrolled (no loops, ANGLE D3D11); ms is the arc modulo the spoke pitch, bu clamps to a valid slot.
  const BELT_IDX_GLSL = `int bspan = int(floor(sa / RING_SPK));
  int bu = clamp((bspan * ${BELT_U.np} + int(${BELT_U.bounds.map((b) => `step(${b.toFixed(4)}, ms)`).join(' + ') || '0.0'})) * ${BELT_U.nh} + int(${BELT_U.mids.map((m) => `step(${m.toFixed(4)}, y)`).join(' + ') || '0.0'}), 0, ${BELT_U.n - 1});
  float bin = step(${BELT_U.lo.toFixed(4)}, ms) * step(ms, ${BELT_U.hi.toFixed(4)});
  float bph = ring_pick(${beltSel('uBeltPh')}, bu & 3);
  float bam = ring_pick(${beltSel('uBeltAmt')}, bu & 3) * bin;`;
  // Note: slat-fade:begin
  // Note: slat temporal AA (RC17-belts-slats-1): the slat phase advances |relative speed| * dt / 0.5 m periods per frame; fade 1 = full slats up to 0.25 period per frame, 0 = plain mean shade from 0.5 (smoothstep between).
  const SLAT_PERIOD = 0.5, SLAT_FADE_LO = 0.25, SLAT_FADE_HI = 0.5;
  const slatFade = (vRel, dt) => {
    const a = Math.abs(vRel) * dt / SLAT_PERIOD;
    // Note: a NaN speed or dt gives the full slat (fade 1), never a NaN colour.
    if (!(a >= 0)) return 1;
    const k = Math.min(1, Math.max(0, (a - SLAT_FADE_LO) / (SLAT_FADE_HI - SLAT_FADE_LO)));
    return 1 - k * k * (3 - 2 * k);
  };
  // Note: the shader blends the slat lines to their means 0.1 and 0.04 (2 * half-width / period) by bfd instead of strobing; per-unit fade read with the same unrolled constant-index select as bph/bam (uBeltFd, packed 4 per vec4); no runtime uniform index (ANGLE/D3D11).
  const FADE_GLSL = `float bfd = ring_pick(${beltSel('uBeltFd')}, bu & 3);`;
  // Note: slat-fade:end
  // Note: a chevron's apex lies ahead in the travel direction; a is the 30 m periodic arc coordinate, so the apex sits at larger a for dir +1.
  const CHEV_TERMS = LANE_HALVES.map((h) => `ring_bnd(${(-h.dir).toFixed(1)} * a - abs(y - (${h.y.toFixed(1)})) * 0.8, 0.0, 0.45, w) * step(abs(y - (${h.y.toFixed(1)})), 1.1)`);
  const CHEV_GLSL = CHEV_TERMS.join('\n             + ');
  const LANE_STENCILS = [];
  const DECKB = {
    ops: { s: 122, side: 1, ls: 36, D: 18, h: 8.4, label: 'Operations Centre' },
    commons: { s: segMid(0) - 135, side: -1, ls: 60, D: 19, h: 5.0, label: 'Crew Commons' },
    science: { s: segMid(1) - 130, side: 1, ls: 64, D: 19, h: 5.0, label: 'Science Wing' },
    observatory: { s: segMid(1) - 20, side: -1, ls: 22, D: 26, h: 7.6, label: 'Observatory' },
    growA: { s: segMid(2) - 150, side: 1, ls: 45, D: 19, h: 5.6, label: 'Grow Hall A' },
    growB: { s: segMid(2) - 150, side: -1, ls: 45, D: 19, h: 5.6, label: 'Grow Hall B' },
    crops: { s: segMid(2) + 20, side: 1, ls: 62, D: 19, h: 6.2, label: 'Crop Bays' },
    aqua: { s: segMid(2) + 20, side: -1, ls: 50, D: 19, h: 5.4, label: 'Aquaponics & Stores' },
    mh1: { s: segMid(3) - 150, side: 1, ls: 34, D: 19, h: 11, label: 'Machine Hall 1' },
    mh2: { s: segMid(3) - 70, side: 1, ls: 34, D: 19, h: 11, label: 'Machine Hall 2' },
    pwr: { s: segMid(3) - 120, side: -1, ls: 24, D: 19, h: 13, label: 'Power Conditioning' },
    switch: { s: segMid(3) - 50, side: -1, ls: 30, D: 19, h: 8, label: 'Switchgear & Storage' },
    eclss: { s: segMid(4) - 95, side: 1, ls: 62, D: 19, h: 12, label: 'ECLSS-A · Air Revitalization' },
    water: { s: segMid(4) - 100, side: -1, ls: 52, D: 19, h: 11, label: 'Water Recovery' },
    fab: { s: segMid(5) - 120, side: 1, ls: 56, D: 19, h: 10, label: 'Fabrication Hall' },
    hull: { s: segMid(5) + 30, side: -1, ls: 20, D: 19, h: 6.5, label: 'Hull Access' },
  };
  // Note: below-deck levels share the home-core depth (floor R_FLOOR + 10.5, 3 m ceiling); u is measured from each level's portal.
  const LEVELS = {
    core: { sP: SPORT, side: -1, u0: -66, u1: 54, label: 'Home Core · Haven A' },
    medical: { sP: SPORT + 120, side: 1, u0: -66, u1: 66, label: 'Home Core · Medical Centre', plate: 'Medical Centre' },
    containment: { sP: segMid(1) + 70, side: 1, u0: -60, u1: 80, label: 'Containment Suite · Deck −2', plate: 'Containment Suite' },
    havenD: { sP: segMid(3) + 70, side: 1, u0: -60, u1: 70, label: 'Haven D · Alt Ops', plate: 'Haven D · Alt Ops' },
    spares: { sP: segMid(5) + 50, side: 1, u0: -50, u1: 60, label: 'Spares Vault · Deck −2', plate: 'Spares Vault' },
  };
  // Note: A30 spacious circulation: every deck hall is HALL_W wide (was 2.5 m); the back depth grows by the same amount, so back rooms keep their size and facades stay at |y| 15.5.
  const HALL_W = 5, HALL_A = 5.5;
  for (const b of Object.values(DECKB)) { b.hall = [HALL_A, HALL_A + HALL_W]; b.D += HALL_W - 2.5; }
  const PWR = DECKB.pwr.s, PWR_Y = -(YF + DECKB.pwr.hall[1] + 5.7);
  // ------------------------------------------------------------------ patterns (ring range 40-63)
  const RING_GLSL = `
const float RING_SPK = ${f4(SP)};
const float RING_CL = ${f4(CL)};
const float RING_RIB = ${f4(RIBL)};
float ring_bnd(float x, float a, float b, float w) { return saturate((x - a) / w + 0.5) - saturate((x - b) / w + 0.5); }
float ring_line(float x, float period, float hw, float w) { float d = abs(fract(x / period + 0.5) - 0.5) * period; return saturate((hw - d) / w + 0.5) * saturate(1.0 - w / period * 3.0); }
float ring_grate(vec2 q, float w) {
  float k = saturate(1.0 - w * 12.0);
  float bars = max(ring_line(q.y, 0.06, 0.008, w), ring_line(q.x, 0.3, 0.012, w));
  return mix(0.45, bars, k);
}
vec2 ring_uv(vec3 wp, vec3 n) {
  float rho = length(wp.xz);
  vec3 up = upAt(wp);
  float au = abs(dot(n, up)), ay = abs(n.y), at = abs(dot(n, tangentAt(wp)));
  float sa = thetaOf(wp) * R_FLOOR;
  if (au >= ay && au >= at) return vec2(sa, wp.y);
  if (ay >= at) return vec2(sa, -rho);
  return vec2(wp.y, -rho);
}
float ring_pick(vec4 q, int c) { return c == 0 ? q.x : c == 1 ? q.y : c == 2 ? q.z : q.w; }
float ring_hatch(vec2 q, float w) { float d = abs(fract((q.x + q.y) / 0.9) - 0.5) - 0.25; return mix(0.5, saturate(d / max(w, 1e-3) + 0.5), saturate(1.0 - w * 3.0)); }
`;
  const LANE_PATTERN = `
  float y = wp.y, ay = abs(y);
  float sa = thetaOf(wp) * R_FLOOR;
  float w = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  float sl = sa - RING_SPK * floor(sa / RING_SPK + 0.5);
  float ms = mod(sa, RING_SPK);
  float dg = min(abs(ms - 4.0 * RING_CL), abs(ms - 12.0 * RING_CL));
  float bd = abs(mod(sa, RING_CL) - 0.5 * RING_CL);
  float mr = abs(mod(sa + 0.5 * RING_RIB, RING_RIB) - 0.5 * RING_RIB);
  vec3 col = vec3(0.66, 0.68, 0.70);
  float rough = 0.55, metal = 0.0;
  vec2 cell = floor(vec2(sa, y) * 0.5);
  float kp = saturate(1.0 - w * 4.0);
  col *= 1.0 + (hash12(cell) - 0.5) * 0.07 * kp;
  float seam = max(ring_line(sa, 2.0, 0.01, w), ring_line(y, 2.0, 0.01, w));
  col *= 1.0 - 0.4 * seam;
  col *= 0.94 + 0.06 * vnoise2(vec2(sa, y) * 0.35);
  float tr = max(ring_bnd(ay, 11.4, 12.6, w), ring_bnd(ay, 35.4, 36.6, w));
  float gw = ring_bnd(ay, 42.2, 48.5, w);
  float gr = max(tr, gw);
  vec3 grc = mix(vec3(0.015), vec3(0.30, 0.31, 0.33), ring_grate(vec2(sa, y), w));
  col = mix(col, grc, gr); metal = mix(metal, 0.55, gr); rough = mix(rough, 0.6, gr);
  col = mix(col, vec3(0.80, 0.52, 0.02), ring_bnd(ay, 41.9, 42.2, w) + ring_bnd(ay, 48.5, 48.8, w));
  float cx = ring_bnd(bd, -1.0, 1.1, w) * ring_bnd(ay, 3.2, 41.9, w);
  vec3 rub = vec3(0.075, 0.08, 0.085) * (0.9 + 0.2 * ring_line(y, 0.12, 0.03, w));
  col = mix(col, rub, cx); rough = mix(rough, 0.85, cx);
  col = mix(col, vec3(0.80, 0.52, 0.02), ring_bnd(bd, 1.1, 1.25, w) * ring_bnd(ay, 3.2, 41.9, w));
  ${BELT_IDX_GLSL}
  float ww = ring_bnd(ay, -1.0, ${LANE_HW.toFixed(1)}, w);
  vec3 wcol = vec3(0.19, 0.205, 0.22) * (0.92 + 0.08 * ring_line(y, 0.1, 0.02, w));
  wcol *= 1.0 - 0.35 * ring_line(sa, 1.5, 0.008, w);
  wcol *= 0.9 + 0.1 * smoothstep(0.4, 1.6, abs(abs(y) - 1.5) + vnoise2(vec2(sa * 0.2, y * 2.0)) * 0.6);
  col = mix(col, wcol, ww); rough = mix(rough, 0.75, ww);
  ${FADE_GLSL}
  float bgv = mix(0.1, ring_line(sa - bph, 0.5, 0.025, w), bfd), bhl = mix(0.04, ring_line(sa - bph + 0.12, 0.5, 0.01, w), bfd);
  vec3 bcol = vec3(0.105, 0.11, 0.12) * (1.0 - 0.55 * bgv) + vec3(0.09) * bhl;
  float bsk = bam * ww;
  col = mix(col, bcol, bsk); rough = mix(rough, 0.45, bsk); metal = mix(metal, 0.35, bsk);
  float a = mod(sa - bph, 30.0) - 15.0;
  float chev = ${CHEV_GLSL};
  chev *= step(8.0, dg) * (0.75 + 0.25 * vnoise2(vec2(sa, y) * 3.0));
  col = mix(col, vec3(0.62, 0.62, 0.58), saturate(chev) * ww);
  col = mix(col, vec3(0.80, 0.52, 0.02), ring_bnd(ay, ${LANE_EDGE[0].toFixed(2)}, ${LANE_EDGE[1].toFixed(2)}, w));
  float lamp = ring_bnd(ay, ${LAMP_Y[0].toFixed(2)}, ${LAMP_Y[1].toFixed(2)}, w) * ring_bnd(mr, -1.0, 0.6, w);
  col = mix(col, vec3(0.85), lamp);
  vec3 em = lampColor() * lampLevel(wp) * 7.0 * lamp;
  float hz = ring_bnd(dg, 4.0, 5.2, w) * step(ay, 48.5);
  col = mix(col, mix(vec3(0.012), vec3(0.80, 0.52, 0.02), ring_hatch(vec2(sa, y), w)), hz);
  float rT = length(vec2(sl, y));
  float pl = saturate((20.3 - rT) / w + 0.5);
  float ang = atan(y, sl);
  vec3 pcol = vec3(0.70, 0.71, 0.72) * (1.0 - 0.35 * max(ring_line(rT, 2.5, 0.012, w), ring_line(ang * rT, 3.0, 0.012, w) * step(8.5, rT)));
  pcol *= 0.95 + 0.05 * vnoise2(vec2(sl, y) * 0.4);
  pcol = mix(pcol, vec3(0.12, 0.13, 0.14), ring_bnd(rT, 20.0, 20.4, w));
  pcol = mix(pcol, vec3(0.80, 0.52, 0.02), ring_bnd(rT, 9.6, 9.85, w));
  pcol = mix(pcol, mix(vec3(0.012), vec3(0.80, 0.52, 0.02), ring_hatch(vec2(sl, y), w)), ring_bnd(rT, 7.0, 8.3, w));
  float pa = ring_bnd(-(sl - 11.0) - abs(y) * 0.8, 0.0, 0.5, w) * step(abs(y), 1.2) + ring_bnd(-(sl - 14.0) - abs(y) * 0.8, 0.0, 0.5, w) * step(abs(y), 1.2);
  pcol = mix(pcol, vec3(0.62, 0.62, 0.58), saturate(pa));
  col = mix(col, pcol, pl); rough = mix(rough, 0.5, pl); metal = mix(metal, 0.0, pl);
  float bpl = bsk * pl;
  col = mix(col, bcol, bpl); rough = mix(rough, 0.45, bpl); metal = mix(metal, 0.35, bpl);
  s.albedo = col; s.rough = rough; s.metal = metal;
  s.emissive += em;
`;
  H.mat.addPattern(40, LANE_PATTERN, RING_GLSL);
  // Note: 41 hazard hatch, 42 grating, 43 rubber, 44 module panels, 45 screen, 46 grow LEDs, 47 bubbling water,
  // Note: 48 pulse rings, 49 status LEDs, 50 beacon blink, 51 melt flicker, 52 water-tank wall panels.
  H.mat.addPattern(41, `
  vec2 uv = (ring_uv(wp, n) / 1.0);
  float w = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  s.albedo = mix(vec3(0.012), vec3(0.80, 0.52, 0.02), ring_hatch(uv * 0.6, w));
`);
  H.mat.addPattern(42, `
  vec2 uv = (ring_uv(wp, n) / 1.0);
  float w = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  s.albedo *= mix(0.05, 1.0, ring_grate(uv, w));
`);
  H.mat.addPattern(43, `
  vec2 uv = (ring_uv(wp, n) / 0.08);
  float k = patternFade(uv);
  s.albedo *= 1.0 - 0.3 * k * step(0.5, fract(uv.y));
`);
  H.mat.addPattern(44, `
  vec2 uv = (ring_uv(wp, n) / 1.0) * vec2(1.0 / 1.2, 1.0 / 2.4);
  float k = patternFade(uv);
  vec2 f = fract(uv);
  float e = min(min(f.x, 1.0 - f.x) * 1.2, min(f.y, 1.0 - f.y) * 2.4);
  float seam = (1.0 - smoothstep(0.006, 0.02, e)) * k;
  float hgt = R_FLOOR - length(wp.xz);
  s.albedo *= (1.0 - seam * 0.35) * (0.97 + 0.03 * hash12(floor(uv))) * mix(0.82, 1.0, smoothstep(0.0, 0.5, abs(hgt)));
`);
  H.mat.addPattern(45, `
  vec2 uv = (ring_uv(wp, n) / 0.06);
  float k = patternFade(uv);
  float row = floor(uv.y);
  float len = hash11(row + floor(timeSec() * 0.25 + hash11(row) * 4.0)) * 14.0;
  float bar = step(fract(uv.x / 16.0) * 16.0, len) * step(0.25, fract(uv.y));
  float frame = step(0.92, hash11(row * 3.1)) * 0.6;
  s.emissive *= mix(0.55, 0.25 + 0.9 * max(bar, frame), k);
  s.albedo = vec3(0.02);
  s.rough = 0.15;
`);
  H.mat.addPattern(46, `
  vec2 uv = (ring_uv(wp, n) / 0.05);
  float k = patternFade(uv);
  vec2 f = fract(uv) - 0.5;
  float dotm = mix(0.6, 1.0 - smoothstep(0.2, 0.35, length(f)), k);
  float wht = step(0.72, hash12(floor(uv)));
  vec3 led = mix(vec3(1.0, 0.18, 0.75), vec3(1.0, 0.9, 1.0), mix(0.28, wht, k));
  s.emissive = led * mat.y * 10.0 * dotm * (0.75 + 0.5 * artificialLevel()) * areaLight(wp);
`);
  H.mat.addPattern(47, `
  float hgt = R_FLOOR - length(wp.xz);
  float sx = thetaOf(wp) * R_FLOOR;
  vec3 q = vec3(sx * 2.5, wp.y * 2.5, (hgt - timeSec() * 0.9) * 2.5);
  vec3 c = floor(q), f = fract(q) - 0.5;
  float h = hash13(c);
  vec3 o = (hash33(c) - 0.5) * 0.5;
  float b = step(0.78, h) * (1.0 - smoothstep(0.12, 0.2, length(f - o)));
  float sh = 0.8 + 0.2 * sin(hgt * 3.0 + timeSec() * 2.0 + sx);
  s.albedo = mix(s.albedo, vec3(0.85, 0.95, 1.0), b);
  s.emissive = s.albedo * (0.35 * sh + b * 1.2) * mat.y * 10.0;
`);
  H.mat.addPattern(48, `
  float hgt = R_FLOOR - length(wp.xz);
  s.emissive *= 0.35 + 0.65 * pow(0.5 + 0.5 * sin(timeSec() * 1.2 - hgt * 0.35), 2.0);
`);
  H.mat.addPattern(49, `
  vec2 uv = (ring_uv(wp, n) / 0.09);
  float k = patternFade(uv);
  vec2 c = floor(uv), f = fract(uv) - 0.5;
  float h = hash12(c);
  float on = step(0.72, h) * step(0.3, fract(timeSec() * (0.3 + h * 1.7) + h * 7.0));
  vec3 lc = h > 0.93 ? vec3(1.0, 0.35, 0.05) : (h > 0.85 ? vec3(1.0, 0.7, 0.1) : vec3(0.2, 1.0, 0.35));
  s.emissive += lc * 5.0 * on * (1.0 - smoothstep(0.1, 0.22, length(f))) * k;
`);
  H.mat.addPattern(50, `
  s.emissive *= smoothstep(0.1, 0.0, abs(fract(timeSec() * 0.75) - 0.2)) * 1.3 + 0.08;
`);
  H.mat.addPattern(51, `
  float t = timeSec();
  s.emissive *= 0.6 + 0.4 * vnoise2(vec2(t * 18.0, wp.y * 3.0)) + 0.3 * step(0.93, hash11(floor(t * 12.0)));
`);
  H.mat.addPattern(52, `
  vec2 uv = (ring_uv(wp, n) / 1.0) * vec2(1.0 / 1.4, 1.0 / 1.0);
  float k = patternFade(uv);
  vec2 f = abs(fract(uv) - 0.5) - vec2(0.38, 0.34);
  float inside = 1.0 - smoothstep(-0.02, 0.0, length(max(f, 0.0)) + min(max(f.x, f.y), 0.0) - 0.06);
  float rip = vnoise2(uv * vec2(6.0, 3.0) + vec2(0.0, timeSec() * 0.15));
  // Note: V-061: ripple kept to +-6 % so the blue panels read as flat enamel, not cloudy water.
  vec3 water = vec3(0.07, 0.24, 0.42) * (0.94 + 0.12 * rip);
  s.albedo = mix(s.albedo, water, inside * k);
  s.rough = mix(s.rough, 0.3, inside * k);
  s.emissive += vec3(0.02, 0.09, 0.16) * inside * k * (0.85 + 0.3 * rip);
`);

  // ------------------------------------------------------------------ lamp pools (masts, walkway lights, building interiors, grow rooms, power core, lower levels)
  // Note: deck-building boxes as a constant table walked by a real loop (small and cheap to compile); shared by ringLamps and the 'ring' interior mask.
  const DB = Object.values(DECKB);
  // Note: descent-portal pits (open to the vault above the stairs): u -9..12.5 from each portal at |y| 17..23.
  const PITS = Object.values(LEVELS).map((L) => [L.sP - 9, L.sP + 12.5, Math.min(L.side * 17, L.side * 23), Math.max(L.side * 17, L.side * 23)]);
  const RING_BOXES = `
const vec4 RING_PIT[${PITS.length}] = vec4[${PITS.length}](${PITS.map((q) => `vec4(${q.map(f4).join(', ')})`).join(', ')});
bool ring_inPit(float s, float y) {
  bool r = false;
  for (int i = LOOP_ZERO; i < ${PITS.length}; i++) { vec4 b = RING_PIT[i]; if (s > b.x && s < b.y && y > b.z && y < b.w) r = true; }
  return r;
}
const vec4 RING_BOX[${DB.length}] = vec4[${DB.length}](${DB.map((b) => { const ya = b.side * YF, yb = b.side * (YF + b.D); return `vec4(${f4(b.s - b.ls)}, ${f4(b.s + b.ls)}, ${f4(Math.min(ya, yb))}, ${f4(Math.max(ya, yb))})`; }).join(', ')});
const float RING_BOXH[${DB.length}] = float[${DB.length}](${DB.map((b) => f4(b.h - 0.3)).join(', ')});
bool ring_inBuilding(float s, float y, float hgt) {
  bool r = false;
  for (int i = LOOP_ZERO; i < ${DB.length}; i++) { vec4 b = RING_BOX[i]; if (s > b.x && s < b.y && y > b.z && y < b.w && hgt < RING_BOXH[i]) r = true; }
  return r;
}`;
  const gA = DECKB.growA, gC = DECKB.crops;
  H.mat.addLight('ringLamps', `
  if (zone != ZONE_RING) return vec3(0.0);
  float rho = length(wp.xz);
  vec3 up = upAt(wp);
  float nu = saturate(dot(n, up));
  float th = thetaOf(wp);
  float ay = abs(wp.y);
  // Note: every luminaire below takes the supply factor of its own area (sector, Home Core, crop bays), never the viewer's.
  float ak = areaLight(wp);
  if (rho > R_FLOOR + 4.0) {
    if (rho < ${f4(FR + 1)} && ay < 24.0) return vec3(0.95, 0.92, 0.86) * (0.5 + 0.9 * nu) * (0.8 + 0.2 * saturate(1.0 - abs(wp.y) / 15.0)) * ak;
    return vec3(0.0);
  }
  float hgt = R_FLOOR - rho;
  float s = th * ${f4(R)};
  vec3 acc = vec3(0.0);
  if (hgt < -0.2) {
    float sk = s - ${f4(SP)} * floor(s / ${f4(SP)} + 0.5);
    if (sk * sk + wp.y * wp.y < 25.0) return vec3(0.95, 0.92, 0.84) * (0.3 + 0.5 * nu) * ak;
  }
  bool inside = ay > 15.4 && ay < 41.6 && hgt < 13.0 && ring_inBuilding(s, wp.y, hgt);
  if (inside) {
    acc += vec3(0.95, 0.93, 0.88) * (0.42 + 0.8 * nu) * ak;
    if (ay > 23.4 && ay < 34.6 && hgt < 6.0 && ((s > ${f4(gA.s - gA.ls)} && s < ${f4(gA.s + gA.ls)}) || (wp.y > 0.0 && s > ${f4(gC.s - gC.ls)} && s < ${f4(gC.s + gC.ls)})))
      acc += vec3(1.0, 0.25, 0.8) * (0.35 + 1.1 * artificialLevel()) * (0.5 + 0.5 * nu) * cropLight();
    float up2 = s - ${f4(PWR)};
    if (abs(up2) < 24.0 && wp.y < -23.4) {
      float d2 = up2 * up2 + (wp.y - ${f4(PWR_Y)}) * (wp.y - ${f4(PWR_Y)});
      acc += vec3(0.35, 0.8, 1.0) * (0.6 + 0.4 * sin(timeSec() * 1.2)) * 30.0 / (d2 + 30.0) * (0.3 + 0.7 * artificialLevel()) * ak;
    }
    return acc;
  }
  float ll = uLamp.w * ak;
  if (ll > 0.005 && hgt < 30.0) {
    float cell = ${f4(RIBL * 4)};
    float ds = abs(mod(s + 0.5 * cell, cell) - 0.5 * cell);
    float dy = abs(ay - 18.0);
    float dh = 6.0 - hgt;
    float r2 = ds * ds + dy * dy + dh * dh;
    acc += lampColor() * ll * 90.0 * (0.35 + 0.65 * nu) / (r2 + 8.0);
    float dr = abs(mod(s + 0.5 * ${f4(RIBL)}, ${f4(RIBL)}) - 0.5 * ${f4(RIBL)});
    float dy2 = abs(ay - 3.45);
    acc += lampColor() * ll * 2.5 * (0.4 + 0.6 * nu) / (dr * dr + dy2 * dy2 + hgt * hgt + 0.6);
  }
  return acc;
`);
  // Note: enclosed spaces get no mirror daylight: deck-building boxes (inside the wall centre lines, below the roof slab) and everything below the deck.
  H.mat.addInterior('ring', `
  float m = 0.0;
  if (zone == ZONE_RING) {
    float rho = length(wp.xz);
    float ay = abs(wp.y);
    m = smoothstep(R_FLOOR + 0.3, R_FLOOR + 2.5, rho);
    float hgt = R_FLOOR - rho;
    if (m > 0.0 && ay > 16.9 && ay < 23.1 && ring_inPit(thetaOf(wp) * ${f4(R)}, wp.y)) m = 0.55 * smoothstep(R_FLOOR + 0.3, R_FLOOR + 10.5, rho);
    if (ay > 15.4 && ay < 41.6 && hgt > -0.5 && hgt < 13.0 && ring_inBuilding(thetaOf(wp) * ${f4(R)}, wp.y, hgt)) m = 1.0;
  }
  return m;
`, RING_BOXES);
  // ------------------------------------------------------------------ 5x7 stencil font (rows as base-32 digits, MSB = left column)
  const GL = {
    A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'sihhhis', E: 'vgguggv', F: 'vgguggg', G: 'ehgnhhf', H: 'hhhvhhh', I: 'e44444e',
    J: '72222ic', K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hhpljhh', O: 'ehhhhhe', P: 'uhhuggg', Q: 'ehhhlid', R: 'uhhukih',
    S: 'fgge11u', T: 'v444444', U: 'hhhhhhe', V: 'hhhhha4', W: 'hhhllla', X: 'hha4ahh', Y: 'hha4444', Z: 'v1248gv',
    0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he', 6: '68guhhe', 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c',
    ' ': '0000000', '-': '000v000', '.': '00000cc', '·': '000cc00', '→': '042v240', '←': '048v840', '↑': '4el4444', '↓': '4444le4',
    '/': '11248gg', ':': '0cc0cc0', 'Δ': '04aahhv', '%': 'op248j3', '&': 'cik8lid', '+': '044v440',
    '(': '2488842', ')': '8422248', '±': '44v440v',
  };
  const GLYPH = {};
  for (const k in GL) GLYPH[k] = [...GL[k]].map((c) => parseInt(c, 32));
  // Note: en dash and minus sign share the hyphen bar (already full cell width).
  GLYPH['–'] = GLYPH['-']; GLYPH['−'] = GLYPH['-']; GLYPH['°'] = [...'ciic000'].map((c) => parseInt(c, 32));
  const textW = (str, px) => (str.length * 6 - 1) * px;
  // Note: registry of characters text() could not draw (char -> { n: count, sample: first string }); guided-label-glyph-check fails on any entry.
  const glyphMisses = {};
  // Note: writes str as merged pixel-run quads in the plane of matrix M (local X right, Y up, +Z toward the reader), centred at the origin.
  function text(mb, str, M, px, align = 0, ys = 1) {
    str = str.toUpperCase();
    for (const ch of str) if (!GLYPH[ch]) { const m = glyphMisses[ch] || (glyphMisses[ch] = { n: 0, sample: str }); m.n++; }
    const w = textW(str, px), x0 = align === 0 ? -w / 2 : align < 0 ? 0 : -w;
    floorTextRec(str, M, w, 7 * px * ys, align);
    mb.pushTransform(M);
    for (let i = 0; i < str.length; i++) {
      const g = GLYPH[str[i]] || GLYPH[' '];
      for (let r = 0; r < 7; r++) {
        const bits = g[r];
        let c = 0;
        while (c < 5) {
          if (!(bits & (16 >> c))) { c++; continue; }
          let e = c;
          while (e + 1 < 5 && (bits & (16 >> (e + 1)))) e++;
          const xa = x0 + (i * 6 + c) * px, xb = x0 + (i * 6 + e + 1) * px, yb = (3.5 - r - 1) * px * ys, ya = (3.5 - r) * px * ys;
          mb.quad([xa, yb, 0], [xb, yb, 0], [xb, ya, 0], [xa, ya, 0]);
          c = e + 1;
        }
      }
    }
    mb.popTransform();
    return mb;
  }

  // ------------------------------------------------------------------ toolkit
  // Note: BASE is the floor radius new geometry stands on (R on the deck, FR while building a lower level).
  let BASE = R;
  // Note: local frame on the floor at arc position s (m) and y: X = +t (yaw 0), Y = up, Z = -Y; h lifts it off the floor.
  const F = (s, y, h = 0, yaw = 0, base = BASE) => geo.basis(geo.cyl(wrapS(s) / R, y, base - h), yaw);
  // ------------------------------------------------------------------ sector palettes (F5): warm engineered materials, one palette per ring sector
  // Note: ramp = surface colours at luminance 0.15 / 0.35 / 0.65 / 0.92; mt() recolours neutral (grey/white) surfaces along the active ramp, saturated accents stay.
  const SECTOR_PAL = [
    { name: 'NAVY / SLATE', ramp: [0x1f2733, 0x46546a, 0x8a95a6, 0xd3d6da], dado: 0x2c3a55, trim: 0x1d2c4a, floor: 0x6b7484, hall: 0x59627a, ceil: 0xd9d4ca, accent: 0x4a6fb0 },
    { name: 'VIOLET / PEARL', ramp: [0x2a2433, 0x5a4d70, 0xa397b5, 0xe9e4ea], dado: 0x5b4a7c, trim: 0x40325c, floor: 0xa59db4, hall: 0x8f86a2, ceil: 0xefeaee, accent: 0x8e6fc4 },
    { name: 'GREEN / SAND', ramp: [0x25301f, 0x57683f, 0xb2a67f, 0xe3dabb], dado: 0x4f6b3e, trim: 0x3b5230, floor: 0xb9ad88, hall: 0xa59a74, ceil: 0xeee6cc, accent: 0x6aa04a },
    { name: 'GRAPHITE / COPPER', ramp: [0x1c1d1f, 0x45474b, 0x8c8780, 0xc9c3ba], dado: 0x35373a, trim: 0xa8602f, floor: 0x5a5c60, hall: 0x4a4c50, ceil: 0xcdc4b6, accent: 0xc0713a },
    { name: 'TEAL / STONE', ramp: [0x1c2a2a, 0x365e5b, 0x9aa39a, 0xdcd9cc], dado: 0x2d6a67, trim: 0x23504e, floor: 0xa6a597, hall: 0x908f81, ceil: 0xe6e3d6, accent: 0x3fa6a0 },
    { name: 'UMBER / STEEL', ramp: [0x241c15, 0x5c4635, 0x9f9484, 0xd1c8b8], dado: 0x6a4a33, trim: 0x4a3322, floor: 0x7c746b, hall: 0x665f57, ceil: 0xdad2c4, accent: 0xb07a4a },
  ];
  const palOfS = (s) => SECTOR_PAL[Math.floor(wrapS(s) / SP) % 6];
  const PAL_KEEP = new Set(SECTOR_PAL.flatMap((p) => [p.dado, p.trim, p.floor, p.hall, p.ceil, p.accent, ...p.ramp]));
  const WARM_LIGHT = 0xffe9c8;
  // Note: functional floor-route colours (F5 second layer); independent of the sector palette and of any alarm state.
  // Note: V-048: the safety amber of bollards, nosings and the lane edge; no route colour may read as this hue (route-lines check, Lab distance).
  const SAFETY_AMBER = 0xe0b000;
  const ROUTE_COL = { medical: 0xc0282a, ops: 0x1f3f9a, fab: 0x6b4423, science: 0x7a4fc0, garden: 0x2e8a4a, thermal: 0xf08a1a, power: 0x9bc02a, water: 0x1f9a96, stores: 0xc58f2a, comms: 0x16a6c9 };
  const WING_FUNC = { ops: 'ops', commons: 'ops', science: 'science', observatory: 'science', growA: 'garden', growB: 'garden', crops: 'garden', aqua: 'garden', mh1: 'thermal', mh2: 'thermal', pwr: 'power', switch: 'power', eclss: 'water', water: 'water', fab: 'fab', hull: 'fab', spares: 'stores', havenD: 'ops', medical: 'medical', containment: 'medical', core: 'ops' };
  let PAL = null;
  const mix3 = (a, b, k) => { const r = (a >> 16 & 255) * (1 - k) + (b >> 16 & 255) * k, g = (a >> 8 & 255) * (1 - k) + (b >> 8 & 255) * k, bl = (a & 255) * (1 - k) + (b & 255) * k; return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl); };
  // Note: neutral = low saturation; emissive white becomes warm light; coloured paint (orange, green, red) keeps its hue.
  function tone(col, emis) {
    if (PAL_KEEP.has(col)) return col;
    const r = col >> 16 & 255, g = col >> 8 & 255, b = col & 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (emis > 0.2) return mn > 225 ? WARM_LIGHT : col;
    if ((mx - mn) / 255 > 0.13) return col;
    const l = (r * 0.3 + g * 0.59 + b * 0.11) / 255, K = [0.15, 0.35, 0.65, 0.92], q = PAL.ramp;
    if (l <= K[0]) return q[0];
    for (let i = 1; i < 4; i++) if (l <= K[i]) return mix3(q[i - 1], q[i], (l - K[i - 1]) / (K[i] - K[i - 1]));
    return mix3(q[3], 0xffffff, Math.min(0.5, (l - K[3]) * 2));
  }
  const mt = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => mb.setColor(PAL ? tone(col, emis) : col, rough).setMat(metal, emis, pat, Z | flags);
  // Note: raw variant for signs and paint that must keep their exact colours.
  const mtRaw = (mb, col, rough = 0.55, metal = 0, emis = 0, pat = 0, flags = 0) => mb.setColor(col, rough).setMat(metal, emis, pat, Z | flags);
  // Note: V-015/V-070 class: the deck floor is plated in rib chords whose middle bulges FLOOR_SAG above the arc; every thin floor marking (box from the floor, top <= FLOOR_MARK_MAX) and floor text plate is lifted by it, else the chord hides it in dashes.
  const FLOOR_SAG = Math.pow(RIBL, 2) / (8 * R), FLOOR_MARK_MAX = 0.03, FLOOR_CLEAR = 0.008, floorMarks = [], floorPlates = [];
  // Note: G22.4 one placement rule for every floor text and decal pad: each claims a rect {s, y, hs, hy, base}; floorBlocked tests a new rect against claimed rects, door thresholds and floor obstacles of the same floor.
  const floorTexts = [], floorPads = [], floorSeen = new Set(), FLOOR_GAP = 0.05, DOOR_DEPTH = 0.45, FB = 20;
  const fbIdx = new Map(), fbDone = { t: 0, p: 0, d: 0, o: 0 };
  const sameFloor = (a, b) => Math.abs(a - b) < 0.5;
  // Note: bucket keys of the s-range [s - hs, s + hs]; CIRC is no multiple of FB, so a range across s = 0 is split at the seam instead of wrapping bucket numbers.
  function fbKeys(s, hs) {
    const out = new Set(), s0 = wrapS(s), lo = s0 - hs, hi = s0 + hs;
    const add = (a, b) => { for (let k = Math.floor(Math.max(0, a) / FB); k <= Math.floor(Math.min(CIRC - 1e-9, b) / FB); k++) out.add(k); };
    add(lo, hi); if (lo < 0) add(lo + CIRC, CIRC); if (hi >= CIRC) add(0, hi - CIRC);
    return out;
  }
  function fbAdd(kind, r) { for (const k of fbKeys(r.s, r.hs)) { if (!fbIdx.has(k)) fbIdx.set(k, []); fbIdx.get(k).push([kind, r]); } }
  // Note: obstacle and door rects in floor coordinates (axis-aligned bound of a rotated box; door: opening width plus a threshold band each side of the wall plane).
  const obRect = (o) => { const an = o.angle || 0, c = o.type === 'circle'; return { s: o.s, y: o.y, hs: c ? o.r : Math.abs(o.hw * Math.cos(an)) + Math.abs(o.hd * Math.sin(an)), hy: c ? o.r : Math.abs(o.hw * Math.sin(an)) + Math.abs(o.hd * Math.cos(an)), base: o.rho0 === undefined ? R : o.rho0, hMax: o.hMax, tag: o.tag }; };
  const doorRect = (d) => (d.axis === 's' ? { s: d.s, y: d.y, hs: d.w / 2 + 0.1, hy: DOOR_DEPTH, base: d.base, id: d.id } : { s: d.s, y: d.y, hs: DOOR_DEPTH, hy: d.w / 2 + 0.1, base: d.base, id: d.id });
  function fbSync() {
    for (; fbDone.t < floorTexts.length; fbDone.t++) fbAdd('text', floorTexts[fbDone.t]);
    for (; fbDone.p < floorPads.length; fbDone.p++) fbAdd('pad', floorPads[fbDone.p]);
    for (; fbDone.d < doorList.length; fbDone.d++) fbAdd('door', doorRect(doorList[fbDone.d]));
    for (; fbDone.o < obstacles.length; fbDone.o++) fbAdd('wall', obRect(obstacles[fbDone.o]));
  }
  const fbHit = (a, b, g) => Math.abs(((((a.s - b.s) % CIRC) + CIRC + CIRC / 2) % CIRC) - CIRC / 2) < a.hs + b.hs + g && Math.abs(a.y - b.y) < a.hy + b.hy + g;
  // Note: returns the first blocker ('text', 'pad', 'door' or 'wall') of rect r on floor base, or null; opt.ignore skips kinds (e.g. a crossing line pad).
  function floorBlocked(r, base = BASE, opt = {}) {
    fbSync();
    for (const b of fbKeys(r.s, r.hs + 1)) {
      for (const [kind, o] of (fbIdx.get(b) || [])) {
        if (o === r || !sameFloor(o.base, base) || (opt.ignore && opt.ignore.includes(kind))) continue;
        if (kind === 'wall' && o.tag !== 'ring' && o.tag !== 'lower') continue;
        if (fbHit(r, o, kind === 'text' || kind === 'pad' ? FLOOR_GAP : 0)) return kind;
      }
    }
    return null;
  }
  // Note: claims a decal pad rect; returns the record (checks read H.ring.floorPads).
  function claimFloor(r, base = BASE, info = {}) { const rec = Object.assign({ s: wrapS(r.s), y: r.y, hs: r.hs, hy: r.hy, base }, info); floorPads.push(rec); return rec; }
  // Note: nearest free spot for rect r along axis ('s' or 'y') at the given offsets (nearest first); null when every spot is blocked.
  function floorPlace(r, base = BASE, axis = 's', offsets = null, opt = {}) {
    const offs = offsets || [0].concat(...Array.from({ length: 20 }, (_, i) => [(i + 1) * 0.6, -(i + 1) * 0.6]));
    for (const d of offs) {
      const q = Object.assign({}, r, axis === 'y' ? { y: r.y + d } : { s: r.s + d });
      if (!floorBlocked(q, base, opt)) return { s: q.s, y: q.y, d };
    }
    return null;
  }
  // Note: text() registers its rect when the plate faces the floor (reading-axis extents from the plate matrix); duplicates of one LOD pass are skipped.
  function floorTextRec(str, M, w, hgt, align) {
    const p = [M[12], M[13], M[14]], up = geo.up(p);
    if (M[8] * up[0] + M[9] * up[1] + M[10] * up[2] < 0.9) return;
    const c = geo.toCyl(p), tg = geo.tangent(p), xs = M[0] * tg[0] + M[1] * tg[1] + M[2] * tg[2], ys = M[4] * tg[0] + M[5] * tg[1] + M[6] * tg[2];
    const xc = align === 0 ? 0 : align < 0 ? w / 2 : -w / 2, s = wrapS(c.theta * R + xs * xc), y = c.y + M[1] * xc;
    const key = str + '|' + Math.round(s * 100) + '|' + Math.round(y * 100) + '|' + Math.round(c.rho * 10);
    if (floorSeen.has(key)) return;
    floorSeen.add(key);
    floorTexts.push({ str, s, y, hs: Math.abs(xs) * w / 2 + Math.abs(ys) * hgt / 2, hy: Math.abs(M[1]) * w / 2 + Math.abs(M[5]) * hgt / 2, base: c.rho + 0.05, owner: floorOwner });
  }
  let floorOwner = null;
  const setFloorOwner = (o) => { floorOwner = o; };
  function markTop(s, y, h0, h1, base) {
    if (!(h0 < 0.001 && h1 <= FLOOR_MARK_MAX)) return h1;
    const top = FLOOR_SAG + Math.max(h1, FLOOR_CLEAR);
    floorMarks.push([s, y, h0, h1, top, base === undefined ? BASE : base]);
    return top;
  }
  function bx(mb, s, y, hs, hy, h0, h1, base) {
    h1 = markTop(s, y, h0, h1, base);
    mb.pushTransform(F(s, y, 0, 0, base));
    mb.box([0, (h0 + h1) / 2, 0], [hs, (h1 - h0) / 2, hy]);
    mb.popTransform();
    return mb;
  }
  function cy(mb, s, y, r, h0, h1, seg = 12, base, o) {
    mb.pushTransform(F(s, y, h0, 0, base));
    mb.cylinder(r, h1 - h0, seg, o);
    mb.popTransform();
    return mb;
  }
  const RZ = m4.fromAxisAngle(m4.create(), [0, 0, 1], -Math.PI / 2), RX = m4.fromAxisAngle(m4.create(), [1, 0, 0], Math.PI / 2);
  // Note: horizontal cylinder centred at (s, y, h), axis along the ring ('s') or across it ('y').
  function hc(mb, s, y, h, r, len, axis = 's', seg = 10, base) {
    mb.pushTransform(F(s, y, h, 0, base));
    mb.pushTransform(axis === 's' ? RZ : RX);
    mb.cylinder(r, len, seg, { y0: -len / 2 });
    mb.popTransform(); mb.popTransform();
    return mb;
  }
  // Note: two saddle supports from the floor up under a horizontal cylinder (hc), so tanks and drums stand instead of hovering.
  function saddles(mb, s, y, h, r, len, axis = 's', base) {
    mt(mb, 0x4a5058, 0.5, 0.6, 0, 2);
    const top = h - r * 0.75, hw = Math.min(0.12 + r * 0.1, 0.3), d = r * 0.8;
    for (const e of [-0.32, 0.32]) {
      if (axis === 's') bx(mb, s + e * len, y, hw, d, 0, top, base); else bx(mb, s, y + e * len, d, hw, 0, top, base);
    }
  }
  // Note: V-044: rod positions of a room; under a beamed ceiling (over 3.2 m, see ceil()) the rods stand on the beams (room s0 + 3 + 6k), else they are spaced evenly on the slab.
  function beamGrid(rm, top) {
    const out = [];
    if (top > 3.2 && !rm.dim) { for (let s = rm.s0 + 3; s < rm.s1 - 1; s += 6) out.push(s); return out; }
    const s0 = rm.s0 + 1, s1 = rm.s1 - 1, n = Math.max(1, Math.round((s1 - s0) / 6));
    for (let k = 0; k <= n; k++) out.push(s0 + ((s1 - s0) * k) / n);
    return out;
  }
  // Note: hanger rods from the ceiling (height top) down to an overhead pipe run, one per ceiling beam (about every 6 m); the top end sits inside the beam.
  function hangers(mb, rm, y, h, top, base) {
    mt(mb, 0x6a7178, 0.5, 0.7, 0, 2);
    const ss = beamGrid(rm, top);
    for (const s of ss) bx(mb, s, y, 0.015, 0.015, h, top, base);
  }
  // Note: text plate facing world +Y ('y+') or -Y ('y-') at (s, y, h), or facing +t / -t ('t+' / 't-'), or lying on the floor.
  function plateM(s, y, h, face, base = BASE) {
    if (face === 'floor+' || face === 'floor-') { const eff = FLOOR_SAG + Math.max(h, FLOOR_CLEAR); floorPlates.push([s, y, h, eff, base]); h = eff; }
    const p = geo.cyl(wrapS(s) / R, y, base - h), up = geo.up(p), t = geo.tangent(p);
    const n = face === 'y+' ? [0, 1, 0] : face === 'y-' ? [0, -1, 0] : face === 't+' ? t : face === 't-' ? v3.negate([0, 0, 0], t) : up;
    const tu = face === 'floor+' ? t : face === 'floor-' ? v3.negate([0, 0, 0], t) : up;
    const x = v3.cross([0, 0, 0], tu, n);
    return m4.fromBasis(m4.create(), x, tu, n, p, 1);
  }
  // Note: debug list of every sign and panel (tests/r3-ring-signs.js renders a gallery from it): {site, label, pos, n, up, w, h, mount}.
  const signList = [], canopyList = [];
  // Note: entrance canopy box (m): projects out from the facade, between z0 and top above the floor; the name board stands on its front edge (board = stand-off, lift = gap above the canopy).
  const CANOPY = { out: 2.2, z0: 3.1, top: 3.35, board: 0.07, lift: 0.1 };
  // Note: wing = key of the wing being built (empty outside wings), base = ring radius of the floor the plate stands on; both feed the wall-label audit.
  let CUR_WING = '';
  // Note: G18: ceiling height of the room whose fill is being built (0 outside fills); wall plates are kept below it.
  let CUR_CEIL = 0;
  function regSign(site, label, M, w, hh, mount, route, base, em) { signList.push({ site, label, pos: [M[12], M[13], M[14]], n: [M[8], M[9], M[10]], up: [M[4], M[5], M[6]], w, h: hh, mount, route: route || null, wing: CUR_WING, base: base === undefined ? BASE : base, em: em === undefined ? null : em }); }
  // Note: route anchors on the deck plane; Operations is the entry door of DECKB.ops (facade entry offset -20), Spoke B is the next spoke lobby.
  const ROUTE_OPS = { name: 'OPERATIONS', s: DECKB.ops.s - 20, y: DECKB.ops.side * YF };
  const ROUTE_SPOKE_B = { name: 'SPOKE B', s: SP, y: 0 };
  const wrapArc = (d) => ((((d + CIRC / 2) % CIRC) + CIRC) % CIRC) - CIRC / 2;
  // Note: arrow glyph for a plate read from its front: the plate basis (right = up x normal, forward = -normal) is compared with the direction from the viewer to the anchor along the ring.
  function signArrow(face, s, y, h, base, anchor, viewer) {
    const M = plateM(s, y, h, face, base), x = [M[0], M[1], M[2]], n = [M[8], M[9], M[10]], t = geo.tangent([M[12], M[13], M[14]]);
    const v = viewer || { s, y }, ds = wrapArc(anchor.s - v.s), dy = anchor.y - v.y;
    const d = [t[0] * ds, dy + t[1] * ds, t[2] * ds];
    const fwd = -v3.dot(d, n), rgt = v3.dot(d, x), ang = (Math.atan2(rgt, fwd) * 180) / Math.PI;
    return Math.abs(ang) <= 40 ? '↑' : Math.abs(ang) >= 140 ? '↓' : ang > 0 ? '→' : '←';
  }
  const withArrow = (glyph, label) => (glyph === '←' || glyph === '↑' ? glyph + ' ' + label : label + ' ' + glyph);
  // Note: ceiling-hung blade on a below-deck level: plate centre 2.42 m, rods to the 3.0 m ceiling; y faces run along s, t faces run along y; the arrow is computed from the plate face and the anchor.
  function hangBlade(mb, s, y, face, label, anchor, viewer, base, pxOverride) {
    const hC = 2.42, px = pxOverride || 0.045, glyph = signArrow(face, s, y, hC, base, anchor, viewer);
    const route = [{ to: label, anchor, viewer, glyph }];
    const w = sign(mb, s, y, hC, face, withArrow(glyph, label), px, 0xf4f6f7, 0x1b2127, base, 0xc0282a, { depth: 0.05, site: 'core-exit', mount: 'hang', route });
    mt(mb, 0x6a7178, 0.4, 0.7, 0, 2);
    const alongS = face === 'y+' || face === 'y-';
    for (const e of [-1, 1]) { const rs = s + (alongS ? e * (w / 2 - 0.25) : 0), ry = y + (alongS ? 0 : e * (w / 2 - 0.25)); cy(mb, rs, ry, 0.015, hC + px * 5.5, 3.0, 6, base); supportAdd({ owner: 'hang:' + label, s: rs, y: ry, base, h0: hC + px * 5.5, h1: 3.0, hw: 0.015, kind: 'rod' }); }
    return w;
  }
  // Note: stairs plate on the landing wall, 3 cm proud of the shaft wall face; face y+ for the side -1 portal, y- for side +1.
  function landingPlate(mb, sP, side, base) {
    const face = side < 0 ? 'y+' : 'y-', y = side * 23.12, s = sP + 10.8, anchor = { s: sP - 9, y: side * 20 }, viewer = { s: sP + 10.5, y: side * 17 };
    const glyph = signArrow(face, s, y, 2.2, base, anchor, viewer);
    sign(mb, s, y, 2.2, face, withArrow(glyph, 'RING DECK STAIRS'), 0.032, 0xf4f6f7, 0x1b2127, base, 0xc0282a, { depth: 0.05, site: 'core-exit', mount: 'wall', fixed: true, route: [{ to: 'RING DECK STAIRS', anchor, viewer, glyph }] });
  }
  // Note: G18/A59 placement rule for wall plates: nominal spot, then smaller type, then lifted/lowered, then shifted along the wall; the first rectangle that clears every registered label/panel and every triangle already built into its own builder wins. No per-label data.
  const WALL_FIT = { scales: [1, 0.9, 0.8], lifts: [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3], shifts: [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45], z0: 0.02, depth: 0.5, inset: 0.02, area: 0.003 };
  // Note: E-032 sight-line rule (o.sight): eyes 1.65 m above the floor, 1.5 to 20 m out from the plate and 1.5 m (from 20 m also 4 and 8 m) to either side; a spot passes when one eye sees 3 of 5 sample points, the wall-label audit's far-eye model.
  const SIGHT_FIT = { d: [1.5, 3, 5, 8, 12, 20], lat: [0, -1.5, 1.5], latWide: [0, -1.5, 1.5, -4, 4, -8, 8], eyeH: 1.65, seen: 3, stop: 0.04, lifts: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, -0.1, -0.2, -0.3], shiftStep: 0.3, shiftMax: 3, liftCost: 2 };
  // Note: wider candidates tried only when no WALL_FIT spot is seen: cheapest first, a lift costing liftCost times a shift of the same length.
  const SIGHT_CANDS = (() => {
    const S = SIGHT_FIT, out = [];
    for (const sc of WALL_FIT.scales) for (const du of S.lifts) for (let k = -S.shiftMax / S.shiftStep; k <= S.shiftMax / S.shiftStep; k++) out.push({ sc, du, dr: +(k * S.shiftStep).toFixed(3) });
    return out.sort((a, b) => Math.abs(a.dr) + S.liftCost * Math.abs(a.du) - Math.abs(b.dr) - S.liftCost * Math.abs(b.du) || b.sc - a.sc);
  })();
  // Note: does the segment p->q (local frame r, u, n) cross triangle t ({a, e1, e2}) at least SIGHT_FIT.stop in front of the wall plane?
  function segHits(p, q, t) {
    const d0 = q[0] - p[0], d1 = q[1] - p[1], d2 = q[2] - p[2], A = t.a, e1 = t.e1, e2 = t.e2;
    const h0 = d1 * e2[2] - d2 * e2[1], h1 = d2 * e2[0] - d0 * e2[2], h2 = d0 * e2[1] - d1 * e2[0], det = e1[0] * h0 + e1[1] * h1 + e1[2] * h2;
    if (Math.abs(det) < 1e-9) return false;
    const s0 = p[0] - A[0], s1 = p[1] - A[1], s2 = p[2] - A[2], uu = (s0 * h0 + s1 * h1 + s2 * h2) / det;
    if (uu < 0 || uu > 1) return false;
    const q0 = s1 * e1[2] - s2 * e1[1], q1 = s2 * e1[0] - s0 * e1[2], q2 = s0 * e1[1] - s1 * e1[0], vv = (d0 * q0 + d1 * q1 + d2 * q2) / det;
    if (vv < 0 || uu + vv > 1) return false;
    const tt = (e2[0] * q0 + e2[1] * q1 + e2[2] * q2) / det;
    return tt > 0.001 && tt < 1 && p[2] + d2 * tt >= SIGHT_FIT.stop;
  }
  // Note: most samples one eye sees of the plate hw x hh centred at (dr, du) of the nominal frame; T = local triangles with boxes, sg = {eyeU, span, depth}; eyes outside the room box are skipped (its walls hide them).
  function sightSeen(T, dr, du, hw, hh, sg) {
    const S = SIGHT_FIT, eyeU = sg.eyeU, smp = [[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].map(([a, b]) => [dr + a * hw, du + b * hh, 0.03]);
    let best = 0;
    for (const d of S.d) for (const lat of d >= 20 ? S.latWide : S.lat) {
      if (d > sg.depth - 0.3 || dr + lat < sg.span[0] || dr + lat > sg.span[1]) continue;
      const e = [dr + lat, eyeU, d], lo = [Math.min(e[0], dr - hw), Math.min(eyeU, du - hh)], hi = [Math.max(e[0], dr + hw), Math.max(eyeU, du + hh)];
      const C = T.filter((t) => t.lo[0] <= hi[0] && t.hi[0] >= lo[0] && t.lo[1] <= hi[1] && t.hi[1] >= lo[1] && t.lo[2] <= d && t.hi[2] >= S.stop);
      let vis = 0;
      for (const q of smp) if (!C.some((t) => segHits(e, q, t))) vis++;
      if (vis > best) best = vis;
      if (best >= S.seen) break;
    }
    return best;
  }
  // Note: clipped area of the builder triangles listed in tris (local frame r, u, n at c) inside the rectangle hw x hh in front of the plate (z from z0 to depth).
  function wallGeomArea(tris, c, r, u, n, hw, hh) {
    const W = WALL_FIT, cut = (poly, ax, lim, below) => {
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length], pi = below ? p[ax] <= lim : p[ax] >= lim, qi = below ? q[ax] <= lim : q[ax] >= lim;
        if (pi) out.push(p);
        if (pi !== qi) { const t = (lim - p[ax]) / (q[ax] - p[ax]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
      }
      return out;
    };
    let area = 0;
    for (const T of tris) {
      let p = T.map((v) => { const d0 = v[0] - c[0], d1 = v[1] - c[1], d2 = v[2] - c[2]; return [d0 * r[0] + d1 * r[1] + d2 * r[2], d0 * u[0] + d1 * u[1] + d2 * u[2], d0 * n[0] + d1 * n[1] + d2 * n[2]]; });
      p = cut(p, 2, W.z0, false); if (p.length < 3) continue;
      p = cut(p, 2, W.depth, true); if (p.length < 3) continue;
      p = cut(p, 0, hw - W.inset, true); if (p.length < 3) continue;
      p = cut(p, 0, -(hw - W.inset), false); if (p.length < 3) continue;
      p = cut(p, 1, hh - W.inset, true); if (p.length < 3) continue;
      p = cut(p, 1, -(hh - W.inset), false); if (p.length < 3) continue;
      let a = 0; for (let i = 0; i < p.length; i++) { const e = p[i], f = p[(i + 1) % p.length]; a += e[0] * f[1] - f[0] * e[1]; }
      area += Math.abs(a) / 2;
    }
    return area;
  }
  // Note: returns {px, M} for the first clear candidate, or null when none of the candidates clears (the plate then keeps its nominal spot and is flagged); sight = {eyeU, span, depth} adds the sight-line rule (unseen: true when only an unseen spot clears).
  const kitTriCache = new WeakMap();
  function wallSpot(mb, M0, str, px0, headroom, sight) {
    const W = WALL_FIT, S = SIGHT_FIT, c0 = [M0[12], M0[13], M0[14]], r = [M0[0], M0[1], M0[2]], u = [M0[4], M0[5], M0[6]], n = [M0[8], M0[9], M0[10]];
    const w0 = textW(str, px0) + px0 * 6, reach = sight ? Math.min(w0 / 2 + 0.6 + S.shiftMax, Math.max(-sight.span[0], sight.span[1]) + 0.1) : w0 / 2 + 0.6, uUp = 0.6 + (sight ? Math.max(...S.lifts) : 0), uDn = 0.6 - (sight ? Math.min(...S.lifts) : 0);
    const regs = [];
    for (const g of signList) if (Math.hypot(g.pos[0] - c0[0], g.pos[1] - c0[1], g.pos[2] - c0[2]) < reach + uUp - 0.6 + g.w / 2 + g.h / 2 + 0.6) regs.push({ c: g.pos, r: v3.cross([0, 0, 0], g.up, g.n), u: g.up, n: g.n, hw: g.w / 2, hh: g.h / 2 });
    // Note: builder triangles whose box meets the region any candidate can cover; with sight also the room in front of the plate between eye height and the highest candidate.
    const box = (r0, r1, u0, u1, z1) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const rr of [r0, r1]) for (const uu of [u0, u1]) for (const z of [0, z1]) for (let a = 0; a < 3; a++) { const q = c0[a] + r[a] * rr + u[a] * uu + n[a] * z; if (q < lo[a]) lo[a] = q; if (q > hi[a]) hi[a] = q; }
      return { lo, hi };
    };
    // Note: L2 = the room box in the plate frame (wall span, eye height to the highest candidate, wall to the far wall); B2 its world box.
    const L2 = sight ? { lo: [sight.span[0] - 0.2, Math.min(sight.eyeU, -uDn) - 0.1, 0], hi: [sight.span[1] + 0.2, uUp, sight.depth] } : null;
    const B1 = box(-reach, reach, -uDn, uUp, W.depth), B2 = sight ? box(L2.lo[0], L2.hi[0], L2.lo[1], L2.hi[1], L2.hi[2]) : null;
    const tris = [], T2 = [];
    const meets = (B, t0, t1, t2, k) => !(Math.min(t0[k], t1[k], t2[k]) > B.hi[k] || Math.max(t0[k], t1[k], t2[k]) < B.lo[k]);
    const loc = (v) => { const d0 = v[0] - c0[0], d1 = v[1] - c0[1], d2 = v[2] - c0[2]; return [d0 * r[0] + d1 * r[1] + d2 * r[2], d0 * u[0] + d1 * u[1] + d2 * u[2], d0 * n[0] + d1 * n[1] + d2 * n[2]]; };
    const take = (t0, t1, t2) => {
      if (meets(B1, t0, t1, t2, 0) && meets(B1, t0, t1, t2, 1) && meets(B1, t0, t1, t2, 2)) tris.push([t0, t1, t2]);
      if (B2 && meets(B2, t0, t1, t2, 0) && meets(B2, t0, t1, t2, 1) && meets(B2, t0, t1, t2, 2)) {
        const a = loc(t0), b = loc(t1), d = loc(t2);
        for (let k = 0; k < 3; k++) if (Math.min(a[k], b[k], d[k]) > L2.hi[k] || Math.max(a[k], b[k], d[k]) < L2.lo[k]) return;
        T2.push({ a, e1: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2: [d[0] - a[0], d[1] - a[1], d[2] - a[2]], lo: [0, 1, 2].map((k) => Math.min(a[k], b[k], d[k])), hi: [0, 1, 2].map((k) => Math.max(a[k], b[k], d[k])) });
      }
    };
    // Note: G18: the plate's own builder plus every kit builder (merged props) and every pending instanced kit frame near the plate count as built geometry.
    const U = B2 ? { lo: B1.lo.map((x, k) => Math.min(x, B2.lo[k])), hi: B1.hi.map((x, k) => Math.max(x, B2.hi[k])) } : B1;
    const scan = (m4b) => {
      const f = m4b.f32, ix = m4b.idx;
      if (f && ix) for (let i = 0; i < m4b.ni; i += 3) {
        const a = ix[i] * 8, b = ix[i + 1] * 8, d = ix[i + 2] * 8;
        let out = false;
        for (let k = 0; k < 3 && !out; k++) { const x = f[a + k], y = f[b + k], z = f[d + k]; if (Math.min(x, y, z) > U.hi[k] || Math.max(x, y, z) < U.lo[k]) out = true; }
        if (!out) take([f[a], f[a + 1], f[a + 2]], [f[b], f[b + 1], f[b + 2]], [f[d], f[d + 1], f[d + 2]]);
      }
    };
    scan(mb);
    for (const kb of kitMBs.values()) if (kb !== mb) scan(kb);
    if (KIT) for (const b of kitInst.values()) for (const fr of b.frames) {
      if (Math.hypot(fr.pos[0] - c0[0], fr.pos[1] - c0[1], fr.pos[2] - c0[2]) > reach + 3 && !(L2 && (() => { const q = loc(fr.pos); return [0, 1, 2].every((k) => q[k] > L2.lo[k] - 3 && q[k] < L2.hi[k] + 3); })())) continue;
      let T = kitTriCache.get(fr);
      if (!T) {
        T = [];
        const sb = new H.MeshBuilder(256);
        try { H.props.add(b.kind, sb, fr, Object.assign({}, b.opts, { area: undefined })); } catch (e) { /* Note: a prop that cannot be built here is simply not an obstacle. */ }
        for (let i = 0; i < sb.ni; i += 3) { const a0 = sb.idx[i] * 8, b0 = sb.idx[i + 1] * 8, d0 = sb.idx[i + 2] * 8, f = sb.f32; T.push([[f[a0], f[a0 + 1], f[a0 + 2]], [f[b0], f[b0 + 1], f[b0 + 2]], [f[d0], f[d0 + 1], f[d0 + 2]]]); }
        kitTriCache.set(fr, T);
      }
      for (const t of T) take(t[0], t[1], t[2]);
    }
    const clear = (sc, du, dr) => {
      const px = px0 * sc, w = textW(str, px) + px * 6, hh = px * 11, c = [0, 1, 2].map((a) => c0[a] + r[a] * dr + u[a] * du);
      if (du + hh / 2 > headroom) return null;
      if (sight && sight.span && (dr - w / 2 < sight.span[0] || dr + w / 2 > sight.span[1])) return null;
      const R = { c, r, u, n, hw: w / 2, hh: hh / 2 };
      if (regs.some((g) => plateClash(R, g, 0.02))) return null;
      if (tris.length && wallGeomArea(tris, c, r, u, n, w / 2, hh / 2) >= W.area) return null;
      const M = new Float32Array(M0); M[12] = c[0]; M[13] = c[1]; M[14] = c[2];
      return { px, M, hw: w / 2, hh: hh / 2 };
    };
    const seen = (f, du, dr) => sightSeen(T2, dr, du, f.hw, f.hh, sight) >= S.seen;
    let unseen = null;
    for (const sc of W.scales) for (const du of W.lifts) for (const dr of W.shifts) {
      const f = clear(sc, du, dr);
      if (!f) continue;
      if (!sight || seen(f, du, dr)) return { px: f.px, M: f.M };
      if (!unseen) unseen = f;
    }
    if (sight) for (const k of SIGHT_CANDS) { const f = clear(k.sc, k.du, k.dr); if (f && seen(f, k.du, k.dr)) return { px: f.px, M: f.M }; }
    return unseen ? { px: unseen.px, M: unseen.M, unseen: true } : null;
  }
  // Note: o.depth = board depth behind the face (0.13 bridges the usual 2-6 cm stand-off into the wall; free-standing plates pass 0.05), o.site labels the gallery; o.fixed keeps the nominal spot.
  // Note: V-038: the text starts 1.5 px right of the accent bar's centre line so the bar (1.2 px wide) never touches the first letter.
  const ACCENT_TEXT_GAP = 1.5;
  function sign(mb, s, y, h, face, str, px, board = 0xf4f6f7, ink = 0x1b2127, base, accent, o = {}) {
    const dz = o.depth || 0.13, mount = o.mount || (dz > 0.1 ? 'wall' : 'free');
    // Note: G18: a wall plate in a room fill never reaches into the ceiling slab (top at most 8 cm below the ceiling).
    const ceil = o.ceil || CUR_CEIL, headroom = mount === 'wall' && ceil ? ceil - 0.08 - h : Infinity;
    if (headroom < px * 5.5) h = ceil - 0.08 - px * 5.5;
    let M = plateM(s, y, h, face, base), blocked = false, unseen = false;
    // Note: o.sight = [s0, s1, depth] (the room's wall span and depth) asks for the sight-line rule; the span becomes a shift range in the plate frame.
    let sight = null;
    if (o.sight) { const M1 = plateM(s + 1, y, h, face, base), k = (M1[12] - M[12]) * M[0] + (M1[13] - M[13]) * M[1] + (M1[14] - M[14]) * M[2], a = (o.sight[0] - s) * k, b = (o.sight[1] - s) * k; sight = { eyeU: SIGHT_FIT.eyeH - h, span: [Math.min(a, b) + 0.15, Math.max(a, b) - 0.15], depth: o.sight[2] }; }
    if (mount === 'wall' && !o.fixed) { const sp = wallSpot(mb, M, str.toUpperCase(), px, mount === 'wall' && ceil ? ceil - 0.08 - h : Infinity, sight); if (sp) { M = sp.M; px = sp.px; unseen = !!sp.unseen; } else blocked = true; }
    const w = textW(str.toUpperCase(), px) + px * 6, hh = px * 11;
    mb.pushTransform(M);
    mtRaw(mb, board, 0.5, 0, 0, 0);
    mb.box([0, 0, -0.005 - dz / 2], [w / 2, hh / 2, dz / 2]);
    if (accent) { mtRaw(mb, accent, 0.5); mb.box([-w / 2 + px, 0, 0.001], [px * 0.6, hh / 2 - px, 0.004]); }
    mb.popTransform();
    mtRaw(mb, ink, 0.6);
    const M2 = m4.multiply(m4.create(), M, m4.fromTranslation(m4.create(), [accent ? px * ACCENT_TEXT_GAP : 0, 0, 0.006]));
    text(mb, str, M2, px);
    regSign(o.site || 'sign', str, M, w, hh, mount, o.route, base, px);
    if (blocked) signList[signList.length - 1].blocked = true;
    if (unseen) signList[signList.length - 1].unseen = true;
    return w;
  }
  // Note: role plates for service groups (F4), drawn in ring coordinates; n = [along t, along y] is the direction the operator stands in.
  const faceOfN = (n) => (Math.abs(n[1]) > 0.5 ? (n[1] > 0 ? 'y+' : 'y-') : n[0] > 0 ? 't+' : 't-');
  const SUB_FN = { thermal: 'thermal', power: 'power', lighting: 'power', robotics: 'fab', fabrication: 'fab', docking: 'fab', comms: 'comms', science: 'science', garden: 'garden', water: 'water', lifesupport: 'water', radiation: 'water', flight: 'ops', computers: 'ops', transport: 'ops' };
  const ROLE_TITLE = { prog: 'PROGRAMS', doc: 'MANUALS', ops: 'OPERATIONS', altops: 'ALT OPS', stores: 'STORES', info: 'RECORDS' };
  // Note: V-034/V-022 sight rule: a role plate is read from its operator stand and from the room door at eye height EYE_H; its image there keeps SIGHT_GAP rad clear of other role plates and wall displays within SIGHT_RANGE m.
  const EYE_H = 1.65, SIGHT_GAP = 0.012, SIGHT_RANGE = 9, SIGHT_SITE = /^(console-role|station-role|ops-wall)$|panel$/;
  // Note: posts that carry role plates: {owner, s, y, base, h0, h1} (heights above the floor); the plate checks read them through H.ring.platePosts.
  const postList = [];
  // Note: display top of a console post and cabinet top of an equipment panel (heights above the floor; the cabinets are built in 87-ops-ui buildProps).
  const DISPLAY_TOP = 1.7, PANEL_TOP = 1.9;
  // Note: G22.6: every support that carries a non-wall sign (post, rod, board, beam, fascia) is registered {owner, s, y, base, h0, h1, hw, hd?, kind}; guided-sign-mount-check reads H.ring.platePosts. SUPPORT_HW is the visible half-thickness of a post.
  const SUPPORT_HW = 0.02;
  // Note: G22.6: a post behind a sign board of depth dz stands with its front face on the board back (board front 5 mm behind the plate origin), never through the board.
  const POST_BEHIND = (dz) => 0.005 + dz + SUPPORT_HW;
  const supportAdd = (rec) => { postList.push(Object.assign({ hw: SUPPORT_HW, kind: 'post' }, rec, { s: wrapS(rec.s) })); };
  // Note: support given in a plate frame M (local x across, z toward the reader), for boards built under pushTransform.
  function supportLocal(owner, M, lx, lz, h0, h1, base, hw, kind) { const c = geo.toCyl([M[12] + M[0] * lx + M[8] * lz, M[13] + M[1] * lx + M[9] * lz, M[14] + M[2] * lx + M[10] * lz]); supportAdd({ owner, s: c.theta * R, y: c.y, base, h0, h1, hw, kind }); }
  // Note: G22.6 mounting frame behind a plate stack (lines lo..hi above the floor, widest plate w): a dark board with a FRAME_M border, so the lines read as one mounted sign; registered as a 'frame' support.
  const FRAME_M = 0.025;
  // Note: z / hd = frame centre depth behind the plate face and half depth (default inside a 3 cm board; boards on rear posts pass a deeper frame that reaches the posts).
  function stackFrame(mb, owner, s, y, face, base, w, lo, hi, z = -0.02, hd = 0.012) {
    const M = plateM(s, y, (lo + hi) / 2, face, base);
    mt(mb, 0x3d4247, 0.45, 0.6, 0, 2);
    mb.pushTransform(M); mb.box([0, 0, z], [w / 2 + FRAME_M, (hi - lo) / 2 + FRAME_M, hd]); mb.popTransform();
    supportAdd({ owner, s, y, base, h0: lo - FRAME_M, h1: hi + FRAME_M, hw: w / 2 + FRAME_M, kind: 'frame' });
  }
  // Note: draws a 4 cm plate post from h0 to h1 above the floor and registers it.
  function platePost(mb, owner, s, y, h0, h1, base) { mt(mb, 0x3d4247, 0.45, 0.6, 0, 2); bx(mb, s, y, SUPPORT_HW, SUPPORT_HW, h0, h1, base); supportAdd({ owner, s, y, base, h0, h1 }); }
  // Note: the stand eyes of operators whose role plates stand within 4 m (a neighbour reads the new plate from there too).
  function nearEyes(s, y, base) {
    const p = geo.cyl(wrapS(s) / R, y, base - 2), out = [];
    for (const g of signList) if (g.eye && !out.includes(g.eye) && Math.hypot(g.pos[0] - p[0], g.pos[1] - p[1], g.pos[2] - p[2]) < 4) out.push(g.eye);
    return out;
  }
  const eyeAt = (s, y, base) => geo.cyl(wrapS(s) / R, y, base - EYE_H);
  // Note: eye 1.4 m inside the doorway of the main-deck room that contains (s, y), or null (same room frame as the station placement in 95-ops-controls).
  function doorEye(s, y, base) {
    if (Math.abs(base - R) > 1 || !H.ring || !H.ring.wings) return null;
    for (const w of Object.values(H.ring.wings)) for (const r of w.rooms || []) {
      if (r.door === null || r.door === undefined) continue;
      const yH = r.y1 - 1.5 * r.inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), ds = wrapArc(s - r.s0), dy = (y - yH) * r.inw;
      if (ds < 0 || ds > wrapArc(r.s1 - r.s0) || dy < 0 || dy > depth) continue;
      return eyeAt(r.door, yH + r.inw * 1.4, base);
    }
    return null;
  }
  // Note: perspective test of plate rectangles A and B (plateRect form) seen from eye E: true when both face E and their images come closer than gap rad.
  function sightClash(A, B, E, gap) {
    const toA = v3.sub([0, 0, 0], A.c, E), toB = v3.sub([0, 0, 0], B.c, E), dA = Math.hypot(toA[0], toA[1], toA[2]);
    if (dA > SIGHT_RANGE || dA < 0.3 || Math.hypot(toB[0], toB[1], toB[2]) > SIGHT_RANGE || v3.dot(toA, A.n) >= 0 || v3.dot(toB, B.n) >= 0) return false;
    const f = v3.scale([0, 0, 0], toA, 1 / dA), a = v3.normalize([0, 0, 0], v3.cross([0, 0, 0], A.u, f)), b = v3.cross([0, 0, 0], f, a);
    const img = (P) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const x = [0, 1, 2].map((k) => P.c[k] + P.r[k] * P.hw * i + P.u[k] * P.hh * j - E[k]), z = v3.dot(x, f);
      return z > 0.05 ? [v3.dot(x, a) / z, v3.dot(x, b) / z] : null;
    });
    const pa = img(A), pb = img(B);
    if (pa.includes(null) || pb.includes(null)) return false;
    for (const poly of [pa, pb]) for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4], ax = [q[1] - p[1], p[0] - q[0]], l = Math.hypot(ax[0], ax[1]) || 1;
      const span = (P) => { let lo = Infinity, hi = -Infinity; for (const v of P) { const t = (v[0] * ax[0] + v[1] * ax[1]) / l; if (t < lo) lo = t; if (t > hi) hi = t; } return [lo, hi]; };
      const sa = span(pa), sb = span(pb);
      if (Math.min(sa[1], sb[1]) - Math.max(sa[0], sb[0]) <= -gap) return false;
    }
    return true;
  }
  // Note: title (PROGRAMS / MANUALS / ...) over the machinery name on top of the display post; same names as the terminal roster label; an equipment panel gets a station header on its cabinet (V-047).
  function consolePlate(mb, c, base, t) {
    if (t.role === 'panel') return stationPlate(mb, { id: t.id, label: t.label, s: c.s, y: c.y, n: c.n, base, hw: 0.38, controls: [{ sub: String(t.device || '').split('.')[0] }] }, PANEL_TOP);
    const title = ROLE_TITLE[t.role];
    if (!title) return;
    const lab = String(t.label || '');
    let sub = (t.role === 'stores' || t.role === 'info' ? (lab.split(' · ')[1] || lab) : lab).replace(/\s*(programming|documentation)\s+terminal.*$/i, '').replace(/\s*(console|terminal)(\s·.*)?$/i, '').toUpperCase();
    const col = ROUTE_COL[SUB_FN[t.subsystem] || 'ops'], face = faceOfN(c.n), s = c.s - c.n[0] * 0.27, y = c.y - c.n[1] * 0.27;
    const M0 = plateM(s, y, 2.12, face, base), n0 = [M0[8], M0[9], M0[10]];
    // Note: V-034: a machinery name already shown on a neighbouring console post (same facing, within 3.5 m) is not repeated; that plate names it for both.
    if (sub && signList.some((g) => g.site === 'console-role' && g.label === sub && v3.dot(g.n, n0) > 0.7 && Math.hypot(g.pos[0] - M0[12], g.pos[1] - M0[13], g.pos[2] - M0[14]) < 3.5)) sub = '';
    const eyes = [eyeAt(c.s + c.n[0] * 1.15, c.y + c.n[1] * 1.15, base), doorEye(c.s, c.y, base)].filter(Boolean), upto = signList.length;
    // Note: RC-S2: the plates shrink (title to 0.02, machinery name to 0.013) when a neighbouring plate already stands in the way.
    const pxT = fitPx(face, s, y, 2.42, base, title, 0.032, 0.02, eyes), pxS = sub ? fitPx(face, s, y, 2.12, base, sub, Math.min(0.022, 1.7 / (sub.length * 6)), 0.013, eyes) : 0;
    const tag = (desk) => Object.assign(signList[signList.length - 1], { owner: t.id, eye: eyes[0], desk });
    if (!plateHits(face, s, y, 2.42, base, title, pxT, upto, eyes) && !(sub && plateHits(face, s, y, 2.12, base, sub, pxS, upto, eyes))) {
      let maxW = sign(mb, s, y, 2.42, face, title, pxT, 0xf4f6f7, 0x1b2127, base, col, { depth: 0.04, site: 'console-role', mount: 'post' }); tag(false);
      if (sub) { maxW = Math.max(maxW, sign(mb, s, y, 2.12, face, sub, pxS, 0xf4f6f7, 0x1b2127, base, col, { depth: 0.04, site: 'console-role', mount: 'post' })); tag(false); }
      // Note: V-052/G22.6: one post from the display top through the whole stack to the top of the title plate, so every plate is carried.
      const h1 = 2.42 + 5.5 * pxT - 0.01, ps = s - c.n[0] * POST_BEHIND(0.04), py = y - c.n[1] * POST_BEHIND(0.04);
      platePost(mb, t.id, ps, py, DISPLAY_TOP, h1 + 0.01, base);
      stackFrame(mb, t.id, s, y, face, base, maxW, sub ? 2.12 - 5.5 * pxS : 2.42 - 5.5 * pxT, h1 + 0.01, -0.051, 0.006);
      return;
    }
    // Note: V-022: post plates that would still cover a display or plate behind them from the stand or the door move onto the desk front, below the sight line.
    const fs = c.s + c.n[0] * 0.373, fy = c.y + c.n[1] * 0.373, fit = (str, px) => Math.min(px, 1.2 / (str.length * 6 + 5));
    sign(mb, fs, fy, sub ? 0.6 : 0.5, face, title, fit(title, 0.016), 0xf4f6f7, 0x1b2127, base, col, { depth: 0.008, site: 'console-role', mount: 'post' }); tag(true);
    if (sub) { sign(mb, fs, fy, 0.42, face, sub, fit(sub, 0.012), 0xf4f6f7, 0x1b2127, base, col, { depth: 0.008, site: 'console-role', mount: 'post' }); tag(true); }
  }
  // Note: do two plates facing the same way within 1 m depth overlap (SAT in the plane of A, gap = clearance)? A, B = {c, r, u, n, hw, hh}.
  function plateClash(A, B, gap) {
    if (v3.dot(A.n, B.n) < 0.7) return false;
    const d = v3.sub([0, 0, 0], B.c, A.c);
    if (Math.abs(v3.dot(d, A.n)) > 1.0 || Math.hypot(d[0], d[1], d[2]) > A.hw + A.hh + B.hw + B.hh + gap) return false;
    const pr = (v) => [v3.dot(v, A.r), v3.dot(v, A.u)], bR = pr(B.r), bU = pr(B.u), bc = pr(d);
    const nrm = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
    for (const ax of [[1, 0], [0, 1], nrm(bR), nrm(bU)]) {
      const ext = (r, u, hw, hh) => hw * Math.abs(ax[0] * r[0] + ax[1] * r[1]) + hh * Math.abs(ax[0] * u[0] + ax[1] * u[1]);
      if (ext([1, 0], [0, 1], A.hw, A.hh) + ext(bR, bU, B.hw, B.hh) + gap - Math.abs(bc[0] * ax[0] + bc[1] * ax[1]) <= 0) return false;
    }
    return true;
  }
  const plateRect = (M, w, hh) => ({ c: [M[12], M[13], M[14]], r: [M[0], M[1], M[2]], u: [M[4], M[5], M[6]], n: [M[8], M[9], M[10]], hw: w / 2, hh: hh / 2 });
  // Note: G18: first registered wall label, display or panel (on the floor of radius base, +-1.5 m) whose rectangle, or the 0.6 m in front of it, is cut by the world points `pts` (corners of a cabinet or console volume); station and console role plates, free and hanging signs do not count. Returns its label or null.
  function wallLabelCut(pts, base) {
    for (const g of signList) {
      if (g.site === 'station-role' || g.site === 'console-role' || g.mount === 'free' || g.mount === 'hang' || Math.abs((g.base === undefined ? R : g.base) - base) > 1.5) continue;
      const gr = v3.cross([0, 0, 0], g.up, g.n);
      let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const p of pts) { const d = [p[0] - g.pos[0], p[1] - g.pos[1], p[2] - g.pos[2]], l = [v3.dot(d, gr), v3.dot(d, g.up), v3.dot(d, g.n)]; for (let k = 0; k < 3; k++) { if (l[k] < lo[k]) lo[k] = l[k]; if (l[k] > hi[k]) hi[k] = l[k]; } }
      if (lo[0] < g.w / 2 - 0.02 && hi[0] > -g.w / 2 + 0.02 && lo[1] < g.h / 2 - 0.02 && hi[1] > -g.h / 2 + 0.02 && lo[2] < 0.6 && hi[2] > 0.0) return g.label;
    }
    return null;
  }
  // Note: would a plate (text str, size px, at s, y, h) overdraw one of the first `upto` registered signs, in its plane or (sight rule) from one of the eye points or the other plate's own eye?
  function plateHits(face, s, y, h, base, str, px, upto, eyes) {
    const A = plateRect(plateM(s, y, h, face, base), textW(str, px) + px * 6, px * 11);
    for (let k = 0; k < upto; k++) {
      const g = signList[k], B = { c: g.pos, r: v3.cross([0, 0, 0], g.up, g.n), u: g.up, n: g.n, hw: g.w / 2, hh: g.h / 2 };
      if (plateClash(A, B, 0.02)) return true;
      if (!eyes || !SIGHT_SITE.test(g.site) || Math.hypot(g.pos[0] - A.c[0], g.pos[1] - A.c[1], g.pos[2] - A.c[2]) > SIGHT_RANGE) continue;
      for (const E of g.eye ? eyes.concat([g.eye]) : eyes) if (sightClash(A, B, E, SIGHT_GAP)) return true;
    }
    return false;
  }
  // Note: shrink px (factor 0.94 per step, not below minPx) until the plate clears the registered signs.
  function fitPx(face, s, y, h, base, str, px, minPx, eyes) {
    const upto = signList.length;
    while (px > minPx && plateHits(face, s, y, h, base, str.toUpperCase(), px, upto, eyes)) px = Math.max(minPx, px * 0.94);
    return px;
  }
  // Note: header on top of a service panel cabinet: the station name in up to four lines, stacked from FOOT above the cabinet top and carried by two posts from the cabinet top (V-036/V-055/V-016).
  // Note: RC-S2: a line that would overdraw a registered plate (in its plane or seen from the stand or the door) shrinks to fit, else the stack lifts by one step; no per-room data.
  // Note: V-017: no line is drawn below MIN_PX (legibility floor): a line too long for the plate width wraps at the ' · ' (else the space) nearest its middle.
  function stationPlate(mb, st, top) {
    const parts = String(st.label || '').toUpperCase().split(' · ');
    const lines = parts.length > 1 ? [parts[0], parts.slice(1).join(' · ')] : [parts[0]];
    const col = ROUTE_COL[SUB_FN[(st.controls[0] && st.controls[0].sub) || ''] || 'ops'], face = faceOfN(st.n), W = st.hw * 2 + 0.6;
    const others = signList.length, MIN_PX = 0.013, FOOT = 0.03, GAP = 0.006;
    const eyes = [eyeAt(st.s + st.n[0] * 0.75, st.y + st.n[1] * 0.75, st.base), doorEye(st.s, st.y, st.base)].filter(Boolean).concat(nearEyes(st.s, st.y, st.base));
    const hit = (ln, px, h) => plateHits(face, st.s, st.y, h, st.base, ln, px, others, eyes);
    // Note: lines bottom-up (the last line lowest); lift 'c' = compact (every line at MIN_PX); check = false places without the clash tests (last resort).
    const place = (ls, lift, check = true) => {
      const n = ls.length, cap = lift === 'c' ? MIN_PX : n > 2 ? 0.0155 : 0.02, out = [];
      let h0 = top + FOOT + (lift === 'c' ? 0 : lift);
      for (let i = n - 1; i >= 0; i--) {
        let px = Math.min(cap, W / (ls[i].length * 6 + 5));
        if (px < MIN_PX - 1e-9) { if (check) return null; px = MIN_PX; }
        while (check && hit(ls[i], px, h0 + 5.5 * px) && px > MIN_PX) px = Math.max(MIN_PX, px * 0.94);
        if (check && hit(ls[i], px, h0 + 5.5 * px)) return null;
        out[i] = { px, h: h0 + 5.5 * px };
        h0 += 11 * px + GAP;
      }
      return out;
    };
    const fitOk = (q, f) => q.every((ln, i) => !hit(ln, f[i].px, f[i].h));
    // Note: layouts tried in order: as named, compact, lifted one or two steps, then the widest line wrapped (up to four lines).
    let ls = lines, fit = null;
    for (;;) {
      for (const lift of [0, 'c', 0.24, 0.48]) if (!fit) fit = place(ls, lift);
      if (fit || ls.length >= 4) break;
      let wi = 0; ls.forEach((q, k) => { if (q.length > ls[wi].length) wi = k; });
      const w = ls[wi], dots = [...w.matchAll(/ · /g)].map((m) => m.index), at = dots.length ? dots : [...w].map((ch, k) => (ch === ' ' ? k : -1)).filter((k) => k >= 0);
      const sp = at.sort((a, b) => Math.abs(a - w.length / 2) - Math.abs(b - w.length / 2))[0];
      if (sp === undefined) break;
      ls = ls.slice(0, wi).concat([w.slice(0, sp), w.slice(sp + (dots.length ? 3 : 1))], ls.slice(wi + 1));
    }
    // Note: V-022: a header that clears nothing above the cabinet goes onto the cabinet front below the legend plate (st.faceLow), read at the stand and under the sight line.
    // Note: a stack that is only too wide (MIN_PX lines past the plate width) stays on posts; only a stack that still clashes moves.
    if (!fit) fit = place(ls, 0, false);
    const forced = !fitOk(ls, fit) && Number.isFinite(st.faceLow);
    if (forced) {
      const Wc = st.hw * 2 - 0.04, out = [];
      let h0 = st.faceLow - 0.03;
      for (let i = 0; i < ls.length; i++) { const px = Math.max(MIN_PX, Math.min(0.016, Wc / (ls[i].length * 6 + 5))); out[i] = { px, h: h0 - 5.5 * px }; h0 -= 11 * px + GAP; }
      const tagF = () => Object.assign(signList[signList.length - 1], { owner: st.id, eye: eyes[0], top, back: false, desk: true });
      ls.forEach((ln, i) => { sign(mb, st.s + st.n[0] * 0.153, st.y + st.n[1] * 0.153, out[i].h, face, ln, out[i].px, 0xf4f6f7, 0x1b2127, st.base, col, { depth: 0.008, site: 'station-role', mount: 'post' }); tagF(); });
      return;
    }
    const tag = (back) => Object.assign(signList[signList.length - 1], { owner: st.id, eye: eyes[0], top, back });
    let maxW = 0;
    ls.forEach((ln, i) => { maxW = Math.max(maxW, sign(mb, st.s, st.y, fit[i].h, face, ln, fit[i].px, 0xf4f6f7, 0x1b2127, st.base, col, { depth: 0.03, site: 'station-role', mount: 'post' })); tag(false); });
    // Note: V-016: a free-standing station (open walkway behind it) carries the same header on the back face.
    // Note: the back plates stand 11 cm behind the front face: the two 3 cm boards never share a face and the posts and frame fit between them.
    if (st.free) ls.forEach((ln, i) => { sign(mb, st.s - st.n[0] * 0.11, st.y - st.n[1] * 0.11, fit[i].h, faceOfN([-st.n[0], -st.n[1]]), ln, fit[i].px, 0xf4f6f7, 0x1b2127, st.base, col, { depth: 0.03, site: 'station-role', mount: 'post' }); tag(true); });
    // Note: G22.6: two posts inside the board line, from the cabinet top through the whole stack to the top of the first line, so no line floats.
    const h1 = fit[0].h + 5.5 * fit[0].px, wv = [-st.n[1], st.n[0]], pw = Math.max(0.04, Math.min(st.hw - 0.05, 0.25)), low = fit[ls.length - 1];
    const pb = POST_BEHIND(0.03);
    stackFrame(mb, st.id, st.s, st.y, face, st.base, maxW, low.h - 5.5 * low.px, h1, st.free ? -pb : -0.041, st.free ? SUPPORT_HW : 0.006);
    for (const e of [-pw, pw]) platePost(mb, st.id, st.s + wv[0] * e - st.n[0] * pb, st.y + wv[1] * e - st.n[1] * pb, top, h1, st.base);
  }
  // Note: in-world panel with a bezel and a backing board. o = {pos, normal (toward the viewer), up?, width, height?, mount, wallGap, depth, floor, ceil, zone, site, label}:
  // Note: mount 'wall' (backing reaches wallGap behind the screen), 'posts' / 'totem' (down to the floor, o.floor below the centre), 'hang' (rods up o.ceil above the top), 'none'.
  function mountPanel(mb, pn, o) {
    const n = v3.normalize([0, 0, 0], o.normal), u0 = o.up || geo.up(o.pos), d = v3.dot(u0, n);
    const up = v3.normalize([0, 0, 0], [u0[0] - n[0] * d, u0[1] - n[1] * d, u0[2] - n[2] * d]), x = v3.cross([0, 0, 0], up, n);
    const w = o.width, hg = o.height || (w * pn.h) / pn.w, lip = o.lip === undefined ? 0.03 : o.lip, gap = 0.004, mount = o.mount || 'wall';
    const depth = mount === 'wall' ? Math.max(0.012, (o.wallGap || 0) + 0.015 - gap) : o.depth || 0.05, zb = -gap - depth;
    const M = m4.fromBasis(m4.create(), x, up, n, o.pos, 1);
    mb.pushTransform(M);
    mt(mb, o.back || 0x3d4247, 0.5, 0.4);
    mb.box([0, 0, -gap - depth / 2], [w / 2 + lip, hg / 2 + lip, depth / 2]);
    mt(mb, o.bezel || 0x23272b, 0.4, 0.3);
    const bz = (0.012 + gap) / 2, zc = (0.012 - gap) / 2;
    mb.box([0, hg / 2 + lip / 2, zc], [w / 2 + lip, lip / 2, bz]); mb.box([0, -hg / 2 - lip / 2, zc], [w / 2 + lip, lip / 2, bz]);
    mb.box([-w / 2 - lip / 2, 0, zc], [lip / 2, hg / 2, bz]); mb.box([w / 2 + lip / 2, 0, zc], [lip / 2, hg / 2, bz]);
    mt(mb, 0xff7a1a, 0.5); mb.box([0, -hg / 2 - lip * 0.5, 0.0125], [Math.min(0.12, w * 0.08), 0.004, 0.0015]);
    const px = Math.max(0.08, w / 2 - 0.12), top = hg / 2 + lip;
    if (mount === 'posts' || mount === 'totem') {
      const fl = -(o.floor || hg / 2 + 1);
      mt(mb, 0x4a5058, 0.45, 0.6, 0, 2);
      if (mount === 'posts') for (const sx of [-px, px]) mb.box([sx, (fl + top) / 2, zb - 0.03], [0.03, (top - fl) / 2, 0.03]);
      else {
        mt(mb, o.back || 0x3d4247, 0.5, 0.4); mb.box([0, (fl + top) / 2, zb - 0.03], [w / 2 + lip, (top - fl) / 2, 0.03]);
        mt(mb, 0x2a2e33, 0.6); mb.box([0, fl + 0.05, zb - 0.02], [w / 2 + lip + 0.04, 0.05, 0.12]);
      }
    } else if (mount === 'hang') {
      mt(mb, 0x6a7178, 0.4, 0.7, 0, 2);
      for (const sx of [-px, px]) mb.box([sx, top + (o.ceil || 0.5) / 2, zb / 2], [0.01, (o.ceil || 0.5) / 2, 0.01]);
    }
    mb.popTransform();
    regSign(o.site || 'panel', o.label || '', M, w, hg, mount);
    return H.panel.place(pn, { pos: o.pos, normal: n, up, width: w, height: hg, zone: o.zone === undefined ? Z : o.zone });
  }

  // Note: per-chunk LOD builders (L0 near detail, L1 simplified, L2 far boxes); content is routed by its arc position.
  const chunks = [];
  for (let i = 0; i < C.N_CHUNKS; i++) chunks.push({ L0: new H.MeshBuilder(4096), L1: new H.MeshBuilder(1024), L2: new H.MeshBuilder(256) });
  const chOf = (s) => chunks[geo.chunkOf(wrapS(s) / R)];
  function lod(mask, s, fn) { const c = chOf(s); if (mask & 1) fn(c.L0, 0); if (mask & 2) fn(c.L1, 1); if (mask & 4) fn(c.L2, 2); }
  const obstacles = [], reserved = [], farPts = [];
  const ob = (s, y, hs, hy, h, rho0 = BASE === R ? undefined : BASE, tag = BASE === R ? 'ring' : 'lower') => obstacles.push({ type: 'box', s: wrapS(s), y, hw: hs, hd: hy, angle: 0, hMax: h, rho0, tag });
  const obc = (s, y, r, h, rho0 = BASE === R ? undefined : BASE, tag = BASE === R ? 'ring' : 'lower') => obstacles.push({ type: 'circle', s: wrapS(s), y, r, hMax: h, rho0, tag });
  const reserve = (s0, s1, y0, y1) => reserved.push([wrapS(s0), wrapS(s1), y0, y1]);
  function isFree(s, y, pad = 2) {
    s = wrapS(s);
    for (const [a, b, c, d] of reserved) if (s > a - pad && s < b + pad && y > c - pad && y < d + pad) return false;
    const sl = Math.abs(s - SP * Math.round(s / SP));
    if (Math.hypot(sl, y) < 24) return false;
    const ms = s % SP;
    if (Math.min(Math.abs(ms - 4 * CL), Math.abs(ms - 12 * CL)) < 9) return false;
    return true;
  }
  const far = (s, y, h, col, size = 0.6) => farPts.push(...geo.cyl(wrapS(s) / R, y, R - h), col[0], col[1], col[2], size);
  const glassQueue = [];
  function glassQuad(s0, s1, y0, y1, h0, h1, base = BASE) {
    const a = geo.cyl(wrapS(s0) / R, y0, base - h0), b = geo.cyl(wrapS(s1) / R, y1, base - h0);
    const c = geo.cyl(wrapS(s1) / R, y1, base - h1), d = geo.cyl(wrapS(s0) / R, y0, base - h1);
    glassQueue.push(a, b, c, a, c, d);
  }
  function glassCyl(s, y, r, h0, h1, seg = 20, base = BASE) {
    const p0 = geo.cyl(wrapS(s) / R, y, base - h0), up = geo.up(p0), t = geo.tangent(p0);
    for (let i = 0; i < seg; i++) {
      const pts = [i, i + 1].map((k) => { const a = (k / seg) * TAU; return [Math.cos(a) * r, Math.sin(a) * r]; });
      const P = (q, hh) => [p0[0] + t[0] * q[0] + up[0] * hh, p0[1] + q[1] + up[1] * hh, p0[2] + t[2] * q[0] + up[2] * hh];
      const a = P(pts[0], 0), b = P(pts[1], 0), c = P(pts[1], h1 - h0), d = P(pts[0], h1 - h0);
      glassQueue.push(a, b, c, a, c, d);
    }
  }
  const glassItems = [];
  function flushGlass() {
    if (!glassQueue.length) return;
    const pos = new Float32Array(glassQueue.length * 3);
    glassQueue.forEach((p, k) => pos.set(p, k * 3));
    glassQueue.length = 0;
    glassItems.push(H.glass.add({ positions: pos, zone: Z, tint: [0.9, 0.95, 0.96], opacity: 0.06 }));
  }

  // ------------------------------------------------------------------ deck surface (one shader-painted surface per chunk and LOD, with holes over descent pits)
  const pits = [];
  function deckRects(i, L = 0) {
    const s0 = (i - 0.5) * CL, s1 = (i + 0.5) * CL, W = C.DECK_HALF_W;
    let rects = [[s0, s1, -W, W]];
    for (const p of pits) {
      if (p.s1 <= s0 || p.s0 >= s1 || (p.lod0 && L > 0)) continue;
      const nr = [];
      for (const [a, b, c, d] of rects) {
        if (p.s1 <= a || p.s0 >= b || p.y1 <= c || p.y0 >= d) { nr.push([a, b, c, d]); continue; }
        if (c < p.y0) nr.push([a, b, c, p.y0]);
        if (d > p.y1) nr.push([a, b, p.y1, d]);
        const y0 = Math.max(c, p.y0), y1 = Math.min(d, p.y1);
        if (a < p.s0) nr.push([a, p.s0, y0, y1]);
        if (b > p.s1) nr.push([p.s1, b, y0, y1]);
      }
      rects = nr;
    }
    return rects;
  }
  function buildDeck(i) {
    const c = chunks[i];
    for (const [mb, nu, nv, L] of [[c.L0, 8, 8, 0], [c.L1, 4, 2, 1], [c.L2, 2, 1, 2]]) {
      mt(mb, 0xffffff, 0.55, 0, 0, 40);
      for (const [s0, s1, y0, y1] of deckRects(i, L)) {
        const u = Math.max(1, Math.round(nu * (s1 - s0) / CL)), v = Math.max(1, Math.round(nv * (y1 - y0) / 102.4));
        mb.surface(u, v, (a, b, o) => geo.cyl(wrapS(s0 + a * (s1 - s0)) / R, y0 + b * (y1 - y0), R, o));
      }
    }
  }

  // ------------------------------------------------------------------ signage and floor stencils
  const PROG_SHORT = ['CREW & OPS', 'LABS', 'HYDROPONICS', 'POWER', 'LIFE SUPPORT', 'FABRICATION'];
  // Note: lane stencil band: a label row may span the lane half minus 0.25 m each side; px shrinks from 0.055 to fit, rows split at ' · ' first.
  const LANE_PX = 0.055, LANE_YS = 2.6, LANE_BAND = C.LANE.half - 0.5;
  // Note: G22.4 placed floor text: the rect (reading across for floor+/floor-) goes through floorPlace along s; a text with no free spot is skipped and listed in floorSkipped.
  const floorSkipped = [], floorQueue = [];
  // Note: deferred floor text waits until every obstacle of the deck is registered (flushed before the chunk meshes are built).
  const floorTextLater = (...a) => { const base = BASE; floorQueue.push(() => floorText(...a.slice(0, 8), base, a[9])); };
  function flushFloorText() { while (floorQueue.length) floorQueue.shift()(); }
  function floorText(mb, str, s, y, h, face, px, ys, base = BASE, offsets) {
    const r = { s, y, hs: 7 * px * ys / 2, hy: textW(str.toUpperCase(), px) / 2 }, at = floorPlace(r, base, 's', offsets || [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]);
    if (!at) { floorSkipped.push({ str, s: wrapS(s), y, base }); return null; }
    text(mb, str, plateM(at.s, y, h, face, base), px, 0, ys);
    return at;
  }
  function laneFit(label) {
    const one = textW(label, LANE_PX) <= LANE_BAND, rows = one ? [label] : label.split(' · ');
    const px = Math.min(LANE_PX, ...rows.map((r) => LANE_BAND / (r.length * 6 - 1))), hg = 7 * px * LANE_YS, gap = 0.25;
    const len = rows.length * hg + (rows.length - 1) * gap, off = rows.map((_, i) => len / 2 - hg / 2 - i * (hg + gap));
    return { rows, px, len, off };
  }
  function buildSignage() {
    // Note: F5: the standalone signposts and end boards are gone; the functional floor lines and decals of js/37-routes.js and the floor stencils below carry route names and directions.
    // Note: painted floor stencils in both walkway lanes every other chunk, elongated to read along the direction of travel.
    for (let i = 0; i < C.N_CHUNKS; i += 2) {
      const s = (i + 0.3) * CL, k = Math.floor(s / SP);
      if (!isFree(s, 0, 4)) continue;
      lod(1, s, (mb) => {
        mt(mb, 0xe8e6de, 0.7);
        // Note: the Spoke A lane of Sector 1 also names Operations, which lies that way; the arrow sits after the longer label.
        const fwd = 'SPOKE ' + C.SPOKE_LABELS[(k + 1) % 6], back = (k % 6 === 0 ? 'OPERATIONS · ' : '') + 'SPOKE ' + C.SPOKE_LABELS[k % 6];
        // Note: LANE_HALVES order: [0] y<0 carries the forward label, [1] y>0 the back label; the arrow follows the label in the travel direction.
        for (const [h, label] of [[LANE_HALVES[0], fwd], [LANE_HALVES[1], back]]) {
          // Note: G22.5: the label reads across its own lane half, so each row (split at ' · ') must fit the half band; rows stack along travel, first row farthest.
          const fit = laneFit(label), aS = s + h.dir * (fit.len / 2 + 2.07);
          fit.rows.forEach((row, ri) => text(mb, row, plateM(s + h.dir * fit.off[ri], h.y, 0.004, h.plate), fit.px, 0, LANE_YS));
          const am = plateM(aS, h.y, 0.004, h.plate);
          text(mb, '↑', am, 0.2, 0, 2);
          // Note: arrowDir = sign of the glyph's up vector along +s at the plate, taken from the real plate matrix.
          LANE_STENCILS.push({ y: h.y, label, labelS: s, arrowS: aS, arrowDir: Math.sign(v3.dot([am[4], am[5], am[6]], geo.tangent([am[12], am[13], am[14]]))) });
        }
        mt(mb, 0x2a2e33, 0.7);
        const code = `S${k % 6 + 1}-${String(i % 16).padStart(2, '0')}`;
        floorTextLater(mb, code, s, -8, 0.004, 'floor+', 0.09, 1.4);
        floorTextLater(mb, code, s, 8, 0.004, 'floor-', 0.09, 1.4);
      });
    }
  }

  // ------------------------------------------------------------------ corridor dressing (varied by chunk hash)
  const CRATE_COLS = [0x7d858d, 0x6b7359, 0xff7a1a, 0xc9ced3, 0x3f6e9a, 0x8a7a5a];
  function lockers(s, y, n, side) {
    const fy = -side;
    if (KIT) {
      const m = Math.max(2, Math.floor((n * 0.64) / 0.42)), kb = kitMB(s, R), half = m * 0.21;
      for (let k = 0; k < m; k++) kitAdd('locker', s + (k - (m - 1) / 2) * 0.42, y, 0, fy > 0 ? 'y+' : 'y-', { color: k % 3 === 1 ? 0x5d7288 : 0x6f8499 }, R);
      if (n > 3) {
        // Note: a jacket hangs flat on a hook on the end locker's side panel.
        const se = s + half;
        mt(kb, 0x9aa3ab, 0.4, 0.8); bx(kb, se + 0.02, y, 0.02, 0.015, 1.7, 1.76, R);
        mt(kb, 0x2b3a55, 0.8); bx(kb, se + 0.05, y, 0.03, 0.19, 1.0, 1.66, R); bx(kb, se + 0.055, y, 0.035, 0.23, 1.52, 1.7, R);
      }
      const fb = kitFar(s); mt(fb, 0x6f8499, 0.5); bx(fb, s, y, half, 0.26, 0, 1.95, R);
      lod(2, s, (mb) => { mt(mb, 0x6f8499, 0.5); bx(mb, s, y, half, 0.26, 0, 1.95); });
      ob(s, y, half + 0.05, 0.3, 2);
      return;
    }
    lod(1, s, (mb) => {
      for (let k = 0; k < n; k++) {
        const ss = s + (k - (n - 1) / 2) * 0.64;
        mt(mb, k % 3 === 1 ? 0x5d7288 : 0x6f8499, 0.45, 0.4, 0, 3);
        bx(mb, ss, y, 0.3, 0.26, 0.08, 1.95);
        mt(mb, 0x2a2e33, 0.5);
        for (let v = 0; v < 3; v++) bx(mb, ss, y + fy * 0.265, 0.18, 0.006, 1.6 + v * 0.06, 1.62 + v * 0.06);
        mt(mb, 0xf4f6f7, 0.5);
        bx(mb, ss, y + fy * 0.265, 0.1, 0.006, 1.75, 1.82);
      }
      mt(mb, 0x2a2e33, 0.6);
      bx(mb, s, y, n * 0.32 + 0.02, 0.28, 0, 0.08);
      if (n > 3) {
        // Note: a jacket hangs flat on a hook on the end locker's side panel.
        const se = s + ((n - 1) / 2) * 0.64 + 0.3;
        mt(mb, 0x9aa3ab, 0.4, 0.8);
        bx(mb, se + 0.02, y, 0.02, 0.015, 1.7, 1.76);
        mt(mb, 0x2b3a55, 0.8);
        bx(mb, se + 0.05, y, 0.045, 0.19, 1.0, 1.66);
        bx(mb, se + 0.055, y, 0.05, 0.23, 1.52, 1.7);
      }
    });
    lod(2, s, (mb) => { mt(mb, 0x6f8499, 0.5); bx(mb, s, y, n * 0.32, 0.26, 0, 1.95); });
    ob(s, y, n * 0.32 + 0.05, 0.3, 2);
  }
  // Note: kit crate footprint per seed (the kit picks one of three sizes from the seed), measured once on a scratch builder.
  let crateSizes = null;
  function crateSize(seed) {
    if (!crateSizes) {
      crateSizes = [];
      const sb = new H.MeshBuilder(1024);
      for (let q = 0; q < 12; q++) { sb.nv = 0; sb.ni = 0; const r = H.props.add('crate', sb, { pos: [0, 0, R], up: [0, 0, -1], Y: [0, 1, 0] }, { seed: q }); crateSizes.push(r ? { hw: r.hw, hd: r.hd, h: r.h } : { hw: 0.4, hd: 0.3, h: 0.5 }); }
    }
    return crateSizes[seed % 12];
  }
  function crates(s, y, rng) {
    const n = 3 + rng.int(4);
    if (KIT) {
      // Note: kit crates on a 1.3 x 1.4 m grid; a second-row crate may stack on the first row's crate at its spot when it is no larger.
      const kb = kitMB(s, R), fb = kitFar(s), base = [];
      for (let k = 0; k < n; k++) {
        let seed = rng.int(12), c = crateSize(seed);
        const ss = s + (k % 3 - 1) * 1.3, yy = y + (Math.floor(k / 3) - 0.5) * 1.4, lo = k >= 3 ? base[k - 3] : null;
        let h0 = 0, px = ss, py = yy;
        if (lo && rng.chance(0.5)) {
          for (let q = 0; q < 12 && (c.hw > lo.c.hw || c.hd > lo.c.hd); q++) { seed = (seed + 1) % 12; c = crateSize(seed); }
          if (c.hw <= lo.c.hw && c.hd <= lo.c.hd) { h0 = lo.c.h; px = lo.s; py = lo.y; }
        }
        const col = rng.pick(CRATE_COLS), face = rng.chance(0.5) ? 'y+' : 'y-';
        kitGeo('crate', kb, kFrame(px, py, h0, face, R), { seed, color: col });
        mt(fb, col, 0.6, 0.15); bx(fb, px, py, c.hw, c.hd, h0, h0 + c.h, R);
        if (h0 === 0) base.push({ s: px, y: py, c }); else base.push(null);
      }
      lod(2, s, (mb) => { for (const q of base) if (q) { mt(mb, 0x7d858d, 0.6); bx(mb, q.s, q.y, q.c.hw, q.c.hd, 0, q.c.h); } });
      ob(s, y, 2.2, 1.6, 2);
      return;
    }
    const items = [];
    for (let k = 0; k < n; k++) {
      const hs = 0.45 + rng.next() * 0.5, hy = 0.45 + rng.next() * 0.4, hh = 0.6 + rng.next() * 0.7;
      const ss = s + (k % 3 - 1) * 1.3, yy = y + (Math.floor(k / 3) - 0.5) * 1.4, lift = k >= 3 && rng.chance(0.5) ? 1.2 : 0;
      items.push([ss, yy, hs, hy, lift, lift + hh, rng.pick(CRATE_COLS)]);
    }
    // Note: stacked crates rest on the one below (a lift crate needs a lower crate at its spot); cargo straps wrap each crate instead of a floating net.
    for (const it of items) if (it[4] > 0 && !items.some((o) => o !== it && o[4] === 0 && Math.abs(o[0] - it[0]) < o[2] && Math.abs(o[1] - it[1]) < o[3])) { it[5] -= it[4]; it[4] = 0; }
    for (const it of items) if (it[4] > 0) { const lo = items.find((o) => o !== it && o[4] === 0 && Math.abs(o[0] - it[0]) < o[2] && Math.abs(o[1] - it[1]) < o[3]); const d = lo[5] - it[4]; it[4] += d; it[5] += d; }
    lod(3, s, (mb, L) => {
      for (const [ss, yy, hs, hy, h0, h1, col] of items) {
        mt(mb, col, 0.6, 0.15, 0, L ? 0 : 3);
        bx(mb, ss, yy, hs, hy, h0, h1);
        if (!L) {
          mt(mb, 0x23262a, 0.8);
          for (const e of [-0.5, 0.5]) { bx(mb, ss + e * hs, yy, 0.025, hy + 0.012, h0, h1 + 0.008); bx(mb, ss, yy + e * hy, hs + 0.012, 0.025, h0, h1 + 0.008); }
        }
      }
    });
    ob(s, y, 2.2, 1.6, 2);
  }
  function fireStation(s, side) {
    const y = side * 6.4, fy = -side;
    lod(1, s, (mb) => {
      mt(mb, 0xc0282a, 0.4, 0.2, 0, 3);
      bx(mb, s, y + side * 0.2, 0.45, 0.2, 0.3, 1.8);
      mt(mb, 0xd8342c, 0.35, 0.3);
      cy(mb, s + 0.75, y, 0.1, 0, 0.62, 10);
      mt(mb, 0x1b1d20, 0.5);
      cy(mb, s + 0.75, y, 0.035, 0.62, 0.7, 6);
      mt(mb, 0x3d4247, 0.45, 0.7, 0, 2);
      cy(mb, s - 0.8, y + side * 0.1, 0.03, 0, 1.1, 6);
      mt(mb, 0xf4f6f7, 0.5);
      bx(mb, s - 0.8, y + side * 0.1, 0.22, 0.1, 1.1, 1.45);
      mt(mb, 0x2e9a4a, 0.5);
      bx(mb, s - 0.8, y + side * 0.1 + fy * 0.101, 0.03, 0.004, 1.2, 1.35);
      bx(mb, s - 0.8, y + side * 0.1 + fy * 0.101, 0.075, 0.004, 1.255, 1.295);
      mt(mb, 0xffffff, 0.5, 0, 0, 41);
      bx(mb, s, y + fy * 0.8, 1.2, 0.6, 0, 0.012);
      mt(mb, 0x3d4247, 0.45, 0.7, 0, 2);
      // Note: two posts and two rails carry the plate.
      for (const e of [-0.85, 0.85]) cy(mb, s + e, y + side * 0.39, 0.04, 0, 2.55, 8);
      for (const hh of [2.2, 2.42]) bx(mb, s, y + side * 0.37, 0.95, 0.015, hh - 0.02, hh + 0.02);
      sign(mb, s, y + side * 0.3, 2.31, fy > 0 ? 'y+' : 'y-', 'FIRE · SAFETY', 0.025, 0xc0282a, 0xffffff, undefined, undefined, { depth: 0.05, site: 'fire', mount: 'posts' });
    });
    ob(s, y + side * 0.2, 1.1, 0.35, 2);
    for (const e of [-0.85, 0.85]) obc(s + e, y + side * 0.39, 0.1, 2.5);
  }
  function pipeRack(s0, len, side, rng) {
    const y = side * 39.5, s1 = s0 + len, cols = [[0x2e8a4a, 'H2O'], [0x2f6fb0, 'AIR'], [0xe0b000, 'N2'], [0xff7a1a, 'O2']].slice(0, 3 + rng.int(2));
    const sm = (s0 + s1) / 2;
    for (let s = s0; s <= s1 + 0.01; s += 6) {
      lod(3, s, (mb, L) => {
        mt(mb, 0x4a5058, 0.5, 0.6, 0, 2);
        for (const d of [-0.9, 0.9]) bx(mb, s, y + d, 0.08, 0.08, 0, 3.4);
        bx(mb, s, y, 0.1, 1.0, 3.3, 3.45);
        bx(mb, s, y, 0.08, 1.0, 1.9, 2.0);
      });
      for (const d of [-0.9, 0.9]) obc(s, y + d, 0.15, 3.4);
    }
    cols.forEach(([col, label], k) => {
      const r = 0.12 + 0.04 * (k % 2), yy = y - 0.7 + k * 0.47, h = k % 2 ? 2.0 + r : 3.45 + r;
      for (let s = s0; s < s1 - 0.01; s += 12) {
        const l = Math.min(12, s1 - s);
        lod(3, s + l / 2, (mb, L) => {
          mt(mb, 0xc4c9ce, 0.35, 0.6, 0, L ? 0 : 2);
          hc(mb, s + l / 2, yy, h, r, l, 's', L ? 6 : 12);
          if (!L) {
            mt(mb, col, 0.45, 0.2);
            hc(mb, s + l / 2, yy, h, r + 0.012, 0.35, 's', 12);
            mt(mb, 0x1b2127, 0.6);
            text(mb, label + ' →', plateM(s + l / 2 + 0.9, yy, h, 'y' + (side > 0 ? '-' : '+')), 0.022);
          }
        });
      }
    });
    reserve(s0 - 1, s1 + 1, y - 1.2, y + 1.2);
    void sm;
  }
  function cableTray(s0, len, side) {
    const y = side * 26, h = 7, top = 28.4;
    for (let s = s0; s < s0 + len - 0.01; s += 12) {
      const l = Math.min(12, s0 + len - s);
      lod(1, s + l / 2, (mb) => {
        mt(mb, 0x8d949b, 0.45, 0.7, 0, 2);
        bx(mb, s + l / 2, y, l / 2, 0.4, h - 0.04, h);
        bx(mb, s + l / 2, y - 0.4, l / 2, 0.02, h, h + 0.15);
        bx(mb, s + l / 2, y + 0.4, l / 2, 0.02, h, h + 0.15);
        mt(mb, 0x22262b, 0.7);
        for (let c = -2; c <= 2; c++) hc(mb, s + l / 2, y + c * 0.13, h + 0.06, 0.045, l, 's', 5);
        mt(mb, 0x60666d, 0.5, 0.7);
        bx(mb, s, y - 0.45, 0.012, 0.012, h, top);
        bx(mb, s, y + 0.45, 0.012, 0.012, h, top);
      });
    }
  }
  function workCart(s, y, rng) {
    if (KIT) {
      const kb = kitMB(s, R);
      kitGeo('cart', kb, kFrame(s, y, 0, rng.chance(0.5) ? 'y+' : 'y-', R), { seed: rng.int(6) });
      kitAdd('cup', s - 0.3, y + 0.19, 0.83, 'y+', { color: rng.pick([0xf4f6f7, 0x3f6e9a, 0xff7a1a]) }, R);
      const fb = kitFar(s); mt(fb, 0xc9ced3, 0.5); bx(fb, s, y, 0.47, 0.26, 0.05, 0.92, R);
      ob(s, y, 0.55, 0.35, 1.2);
      return;
    }
    lod(1, s, (mb) => {
      mt(mb, 0x2f5f8a, 0.5, 0.3, 0, 3);
      bx(mb, s, y, 0.5, 0.3, 0.15, 0.95);
      mt(mb, 0x9aa3ab, 0.4, 0.8, 0, 2);
      bx(mb, s, y, 0.52, 0.32, 0.95, 0.98);
      mt(mb, 0x1b1d20, 0.8);
      for (const a of [-0.4, 0.4]) for (const b of [-0.22, 0.22]) cy(mb, s + a, y + b, 0.07, 0, 0.14, 8);
      mt(mb, 0xc0282a, 0.45, 0.2);
      bx(mb, s + 0.1, y, 0.24, 0.12, 0.98, 1.14);
      bx(mb, s + 0.1, y + 0.15, 0.24, 0.02, 1.14, 1.3);
      mt(mb, 0x9aa3ab, 0.3, 0.9);
      bx(mb, s + 0.02, y - 0.02, 0.1, 0.01, 1.15, 1.16);
      mt(mb, 0xf4f1e8, 0.6);
      bx(mb, s - 0.33, y + 0.05, 0.1, 0.14, 0.98, 0.99);
      mt(mb, rng.pick([0xf4f6f7, 0x3f6e9a, 0xff7a1a]), 0.4);
      cy(mb, s - 0.35, y - 0.18, 0.04, 0.98, 1.08, 10);
    });
    ob(s, y, 0.55, 0.35, 1.2);
  }
  function buildCorridorDressing() {
    for (let i = 0; i < C.N_CHUNKS; i++) {
      if (i % 16 === 0) continue;
      const rng = H.rng('ring-dress-' + i), c0 = (i - 0.5) * CL;
      const n = rng.chance(0.2) ? 0 : rng.chance(0.65) ? 1 : 2;
      for (let q = 0; q < n; q++) {
        const side = rng.sign(), type = rng.int(5), s = c0 + 12 + rng.next() * (CL - 24);
        if (Math.abs(s - i * CL) < 9) continue;
        if (type === 0 && isFree(s, side * 20.5, 3)) { lockers(s, side * 20.5, 4 + rng.int(4), side); reserve(s - 3, s + 3, side * 20.5 - 1, side * 20.5 + 1); }
        else if (type === 1) { const y = side * (rng.chance(0.5) ? 9 + rng.next() * 3 : 24 + rng.next() * 8); if (isFree(s, y, 3)) { crates(s, y, rng); reserve(s - 2.5, s + 2.5, y - 2, y + 2); } }
        else if (type === 2 && isFree(s, side * 6.4, 2)) fireStation(s, side);
        else if (type === 3) {
          const len = 36 + rng.int(4) * 12, sa = s - len / 2;
          let ok = true;
          for (let t = sa; t <= sa + len; t += 6) if (!isFree(t, side * 39.5, 2)) ok = false;
          if (ok) pipeRack(sa, len, side, rng);
        } else if (type === 4) {
          const y = side * (8 + rng.next() * 5);
          if (isFree(s, y, 2)) workCart(s, y, rng);
        }
      }
      if (rng.chance(0.45)) {
        const side = rng.sign(), len = 48 + rng.int(3) * 24, sa = c0 + 6 + rng.next() * 20;
        let ok = true;
        for (let t = sa; t <= sa + len; t += 6) if (!isFree(t, side * 26, 1)) ok = false;
        if (ok) cableTray(sa, len, side);
      }
    }
  }

  // ------------------------------------------------------------------ facility kit: segmented walls with openings, sliding doors, wings, descent portals
  const WARM_WIN = 0xffd9a8, COOL_WIN = 0xcfefff, BLUE = 0xdfe7ee;
  const WT = 0.2, DH = 2.35, RIB_STEP = 6;
  // Note: plan-less levels (hand-built, no wing plan) publish their A30 data here: {hallW, hallH, hc, ribs, arches, rooms}, read by scripts/guided-interiors-check.cjs.
  const planless = {};
  // Note: one rib rule for plan-less levels: 6 m grid from `first`, skipped within 2.0 m of a door; same record shape as W.ribs.
  function ribRecord(first, last, doors) {
    const rec = { first, last, step: RIB_STEP, doorClear: 2.0, doors: doors.slice(), stair: null, at: [] };
    for (let s = first; s < last; s += RIB_STEP) if (!doors.some((d) => Math.abs(d - s) < rec.doorClear)) rec.at.push(s);
    return rec;
  }
  // Note: box split into <= 8 m pieces along s, so long walls and slabs follow the deck curvature.
  // Note: inner seams are mitred on the seam's radial plane so neighbouring chunks butt exactly (no overlap wedge, no coplanar z-fight; stillsjudge-4 dP rod).
  function bxs(mb, s0, s1, y, hy, h0, h1, base = BASE) {
    const n = Math.max(1, Math.ceil((s1 - s0) / 8 - 1e-6)), l = (s1 - s0) / n;
    if (n === 1) return bx(mb, s0 + l / 2, y, l / 2, hy, h0, h1, base);
    h1 = markTop((s0 + s1) / 2, y, h0, h1, base);
    const tn = Math.tan(l / (2 * R));
    for (let k = 0; k < n; k++) {
      // Note: end x at local height h: square end (l/2) on the outer ends, radial plane ((base - h) * tan) on inner seams.
      const xe = (sg, h) => sg * ((sg < 0 ? k > 0 : k < n - 1) ? (base - h) * tn : l / 2);
      const C = (sg, h, z) => [xe(sg, h), h, z];
      mb.pushTransform(F(s0 + (k + 0.5) * l, y, 0, 0, base));
      mb.hexa([C(-1, h0, -hy), C(1, h0, -hy), C(1, h1, -hy), C(-1, h1, -hy), C(-1, h0, hy), C(1, h0, hy), C(1, h1, hy), C(-1, h1, hy)]);
      mb.popTransform();
    }
    return mb;
  }
  function glassRun(s0, s1, y, h0, h1) {
    const n = Math.max(1, Math.ceil((s1 - s0) / 8 - 1e-6));
    for (let k = 0; k < n; k++) glassQuad(s0 + ((s1 - s0) * k) / n, s0 + ((s1 - s0) * (k + 1)) / n, y, y, h0, h1);
  }

  // Note: sliding door pairs: H.phys.addDoor colliders, opened on door-near; leaves are dynamic items drawn only near the camera.
  const doorList = [], doorById = {}, leafCache = {};
  // Note: door lamp bezel colour and lamp emissive (V-042); doorLamps = {door, side, half, rim, glow} per lamp and doorMarks = {label, s0, s1, jamb} per cabin door number (V-004), both read by guided-plate-mount-check.
  const LAMP_BEZEL = 0x23272b, LAMP_GLOW = 0.45, BEZEL_HALF = 0.07, DOOR_NUM_GAP = 0.2, doorLamps = [], doorMarks = [];
  function leafMesh(axis, w, h) {
    const key = axis + w.toFixed(2) + h.toFixed(2);
    if (leafCache[key]) return leafCache[key];
    const g = new H.MeshBuilder(160), hw = w / 4 + 0.02;
    const X = (a, b, c) => (axis === 's' ? [a, b, c] : [c, b, a]);
    mt(g, 0xc9cfd4, 0.4, 0.35, 0, 3); g.box([0, h / 2, 0], X(hw, h / 2, 0.045));
    mt(g, 0x2a3440, 0.12, 0.3, 0.12, 0, NE); g.box([0, 1.55, 0], X(hw * 0.55, 0.32, 0.05));
    mt(g, 0xff7a1a, 0.5); g.box([0, 1.02, 0], X(hw, 0.04, 0.05));
    return (leafCache[key] = g.upload());
  }
  function doorFrame(mb, dir, c, a, b, h, col = 0x8d949b, accent) {
    const J = (p, q, h0, h1, th) => (dir === 's' ? bxs(mb, p, q, c, th, h0, h1) : bx(mb, c, (p + q) / 2, th, (q - p) / 2, h0, h1));
    mt(mb, col, 0.45, 0.5, 0, 2);
    J(a - 0.1, a, 0, h + 0.1, WT / 2 + 0.06); J(b, b + 0.1, 0, h + 0.1, WT / 2 + 0.06); J(a - 0.1, b + 0.1, h, h + 0.12, WT / 2 + 0.06);
    if (accent) { mt(mb, accent, 0.5); J(a - 0.1, b + 0.1, h + 0.12, h + 0.18, WT / 2 + 0.05); }
  }
  // Note: o.plain = room door: opens only when approached head-on (quiet door-near, sound on 'door-open'), metal threshold instead of hazard hatch.
  function slideDoor(mb, dir, c, m, w, o = {}) {
    const base = BASE, h = o.h || DH - 0.05, s = dir === 's' ? m : c, y = dir === 's' ? c : m, plain = !!o.plain, t = o.t || WT;
    const d = { id: 'ring-door-' + doorList.length, s: wrapS(s), y, axis: dir, w, h, base, amt: 0, open: false, near: false, plain, pos: geo.cyl(wrapS(s) / R, y, base - 1.2) };
    H.phys.addDoor({ id: d.id, zone: 'ring', s: d.s, y, width: w + 0.1, thickness: 0.34, height: h + 0.4, axis: dir, isOpen: plain ? () => d.amt > 0.8 : () => d.amt > 0.85, rho0: base === R ? undefined : base, nearRadius: o.near || (plain ? 2.4 : 3.8), quiet: plain });
    doorList.push(d); doorById[d.id] = d;
    doorFrame(mb, dir, c, m - w / 2, m + w / 2, h, o.frame || 0x3f454c, o.accent === undefined ? 0xff7a1a : o.accent);
    // Note: deck buildings have 0.02 m floor pads, so thresholds stand on top of them there.
    const f0 = base === R ? 0.02 : 0;
    if (plain) { mt(mb, 0x9aa1a8, 0.4, 0.7, 0, 2); if (dir === 's') bxs(mb, m - w / 2, m + w / 2, c, t / 2 + 0.03, 0, f0 + 0.008); else bx(mb, c, m, t / 2 + 0.03, w / 2, 0, f0 + 0.008); }
    else { mt(mb, 0xffffff, 0.5, 0, 0, 41); if (dir === 's') bxs(mb, m - w / 2, m + w / 2, c, 0.3, 0, f0 + 0.012); else bx(mb, c, m, 0.3, w / 2, 0, f0 + 0.012); }
    // Note: V-042: every door lamp sits in a dark bezel (2 cm rim) and glows at 0.45, so bloom does not smear a bare square; doorLamps lists them for the check.
    for (const e of [-1, 1]) {
      mt(mb, LAMP_BEZEL, 0.6, 0.2);
      if (dir === 's') bx(mb, m + w / 2 + 0.2, c + e * (t / 2 + 0.006), BEZEL_HALF, 0.006, 1.4 - BEZEL_HALF, 1.4 + BEZEL_HALF); else bx(mb, c + e * (t / 2 + 0.006), m + w / 2 + 0.2, 0.006, BEZEL_HALF, 1.4 - BEZEL_HALF, 1.4 + BEZEL_HALF);
      mt(mb, 0x2ecc71, 0.3, 0, LAMP_GLOW);
      if (dir === 's') bx(mb, m + w / 2 + 0.2, c + e * (t / 2 + 0.008), 0.05, 0.008, 1.35, 1.45); else bx(mb, c + e * (t / 2 + 0.008), m + w / 2 + 0.2, 0.008, 0.05, 1.35, 1.45);
      doorLamps.push({ door: d.id, side: e, half: 0.05, rim: BEZEL_HALF - 0.05, glow: LAMP_GLOW });
    }
    return d;
  }
  // Note: a room door wants to open when the player stands in front of it and faces its wall, or is already in the doorway.
  function plainWant(d, p, fw) {
    let th = Math.atan2(p[2], p[0]);
    if (th < 0) th += TAU;
    const ds = H.M.angleDiff(th, d.s / R) * R, dy = p[1] - d.y;
    const along = d.axis === 's' ? ds : dy, perp = d.axis === 's' ? dy : ds;
    if (Math.abs(along) > d.w / 2 + 0.45 || Math.abs(perp) > 2.2) return false;
    if (Math.abs(perp) < 0.6) return true;
    const fn = d.axis === 's' ? fw[1] : (-p[2] * fw[0] + p[0] * fw[2]) / Math.hypot(p[0], p[2]);
    return fn * -Math.sign(perp) > 0.3;
  }
  function buildDoorLeaves() {
    for (const d of doorList) {
      const leaf = leafMesh(d.axis, d.w, d.h);
      for (const sd of [-1, 1]) {
        const mm = m4.create(), q = [0, 0, 0];
        H.render.addDynamic({ mesh: leaf, bounds: leaf.bounds, castShadow: false, getModel: () => {
          const cp = H.camera.pos;
          if ((cp[0] - d.pos[0]) ** 2 + (cp[1] - d.pos[1]) ** 2 + (cp[2] - d.pos[2]) ** 2 > 3600) return null;
          const off = sd * (d.w / 4 + d.amt * (d.w / 2 - 0.1));
          return geo.basis(geo.cyl(wrapS(d.s + (d.axis === 's' ? off : 0)) / R, d.y + (d.axis === 'y' ? off : 0), d.base, q), 0, 1, mm);
        } });
      }
    }
  }

  // Note: straight wall along s at y = c (dir 's') or across the ring at s = c (dir 'y'), from a0 to a1, height h;
  // Note: ops = [{a, b, k: 'door'|'slide'|'win'|'glass'|'gap', top?}] cut openings; everything but doors and gaps collides.
  function wall(mb, dir, c, a0, a1, h, ops = [], o = {}) {
    const col = o.col === undefined ? 0xe9ecee : o.col, pat = o.pat === undefined ? 44 : o.pat, t = o.t || WT, sill = o.sill || 0.95, head = o.head || 2.3;
    const P = (p, q, h0, h1, th = t / 2, off = 0) => {
      if (q - p < 0.005 || h1 - h0 < 0.005) return;
      if (dir === 's') bxs(mb, p, q, c + off, th, h0, h1); else bx(mb, c + off, (p + q) / 2, th, (q - p) / 2, h0, h1);
    };
    const coll = (p, q) => { if (q - p < 0.05) return; if (dir === 's') ob((p + q) / 2, c, (q - p) / 2, t / 2 + 0.03, h); else ob(c, (p + q) / 2, t / 2 + 0.03, (q - p) / 2, h); };
    const skin = () => mt(mb, col, 0.5, 0, 0, pat);
    // Note: dado band in the sector colour with a trim rail on both wall faces (visual only, the collider is coll()).
    // Note: RC20-rc-1: face depths are distinct per material (dado 12 mm, mullion 16 mm, trim 20 mm, sill 26 mm), so no two pieces share a plane.
    const MULL_PROUD = 0.016, SILL_PROUD = 0.026, SILL_H = 0.04, HEAD_H = 0.05;
    const dado = (p, q, hm = 1.0) => {
      if (!PAL || o.dado === false || q - p < 0.3) return;
      const d = Math.min(1.0, hm) - 0.06;
      mt(mb, PAL.dado, 0.6, 0, 0, pat); P(p, q, 0, d, t / 2 + 0.012);
      mt(mb, PAL.trim, 0.4, 0.5, 0, 2); P(p, q, d, d + 0.06, t / 2 + 0.02);
    };
    let cur = a0, cs = a0;
    const list = ops.filter((op) => op && op.b > a0 + 0.01 && op.a < a1 - 0.01).sort((x, y) => x.a - y.a);
    for (const op of list) {
      skin(); P(cur, op.a, 0, h); dado(cur, op.a);
      if (op.k === 'door' || op.k === 'slide' || op.k === 'gap') { coll(cs, op.a); cs = op.b; }
      if (op.k === 'gap' && op.top) { skin(); P(op.a, op.b, op.top, h); doorFrame(mb, dir, c, op.a, op.b, op.top, PAL ? PAL.trim : 0x8d949b); }
      if (op.k === 'door' || op.k === 'slide') {
        const top = op.top || DH;
        skin(); P(op.a, op.b, top, h);
        if (op.k === 'slide') slideDoor(mb, dir, c, (op.a + op.b) / 2, op.b - op.a, { h: top - 0.05, frame: op.frame, accent: op.accent, t });
        else slideDoor(mb, dir, c, (op.a + op.b) / 2, op.b - op.a, { h: top - 0.05, frame: op.frame || 0x8d949b, accent: op.accent || null, plain: true, t });
      } else if (op.k === 'win' || op.k === 'glass') {
        const g0 = op.k === 'glass' ? 0.12 : (op.sill || sill), g1 = op.k === 'glass' ? Math.min(h - 0.05, op.top || h - 0.25) : (op.head || head);
        // Note: op.upper adds a second glazed band (an upper storey) above the first.
        const bands = op.upper && op.upper[1] <= h ? [[g0, g1], op.upper] : [[g0, g1]];
        let hp = 0;
        for (const [b0, b1] of bands) {
          // Note: RC20-rc-1: the sill alone forms the ledge top and the head alone the lintel underside (skin and dado stop below the sill, the skin above starts on the head).
          skin(); P(op.a, op.b, hp, b0 - SILL_H); if (!hp) dado(op.a, op.b, b0 - SILL_H);
          if (dir === 's') glassRun(op.a, op.b, c, b0, b1); else glassQuad(c, c, op.a, op.b, b0, b1);
          mt(mb, 0x8d949b, 0.4, 0.6, 0, 2);
          const n = Math.max(1, Math.round((op.b - op.a) / 1.6));
          for (let k = 0; k <= n; k++) { const p = op.a + ((op.b - op.a) * k) / n; P(p - 0.035, p + 0.035, b0, b1, t / 2 + MULL_PROUD); }
          P(op.a, op.b, b0 - SILL_H, b0, t / 2 + SILL_PROUD); P(op.a, op.b, b1, b1 + HEAD_H, t / 2 + 0.012);
          hp = b1 + HEAD_H;
        }
        skin(); P(op.a, op.b, hp, h);
      }
      cur = op.b;
    }
    skin(); P(cur, a1, 0, h); dado(cur, a1); coll(cs, a1);
  }

  // Note: caution-and-warning plate (FIRE, dP/dt, ATM) beside module doors.
  function cwPanel(mb, s, y, h, face) {
    const M = plateM(s, y, h, face);
    mb.pushTransform(M);
    mt(mb, 0xf4f6f7, 0.5); mb.box([0, 0, -0.02], [0.2, 0.12, 0.02]);
    mt(mb, 0xd8342c, 0.35, 0, 0.35); for (const x of [-0.12, 0, 0.12]) mb.box([x, 0.02, 0.005], [0.04, 0.04, 0.012]);
    mb.popTransform();
    mt(mb, 0x1b2127, 0.6);
    text(mb, 'FIRE ΔP ATM', m4.multiply(m4.create(), M, m4.fromTranslation(m4.create(), [0, -0.075, 0.004])), 0.0075);
  }

  // ------------------------------------------------------------------ wing: facade, entrance airlock, spine hallway, rooms off it (deck building or below-deck level)
  // Note: o = {mb, s, u0, u1 | ls, side, D, hall: [dA, dB], entry, h, hc, rooms: [{u0, u1, band: 'f'|'b'|'x', label, door, dw, slide, glass, win, backWin, h, fill, link}]}.
  // Note: depth d runs from the facade (d = 0) away from the walkway on deck, or away from the portal below deck; band f = [0, dA], b = [dB, D].
  const wingRects = [], dimPanels = [];
  function wing(o) {
    const deck = BASE === R, side = o.side, dir = deck ? side : -side, yF = side * (deck ? YF : 15), Dd = o.D;
    const U0 = o.u0 === undefined ? -o.ls : o.u0, U1 = o.u1 === undefined ? o.ls : o.u1;
    const hA = o.hall[0], hB = o.hall[1], hc = deck ? o.hc || 3.3 : HC.height, h = deck ? o.h : HC.height, top = deck ? h - 0.3 : h;
    const Y = (d) => yF + dir * d, S = (u) => o.s + u;
    const e = o.entry || 0, vw = o.vw || 3.6, dw = o.dw || 2.4, hallU = o.hallU || [U0, U1];
    const mb = o.mb;
    const palPrev = PAL;
    PAL = palOfS(o.s); CUR_WING = o.key;
    const fnCol = ROUTE_COL[WING_FUNC[o.key]] || o.stripe || 0x3f6e9a;
    const ext = deck ? { col: o.col || 0xeef1f3, pat: 44, t: 0.3 } : { col: BLUE, pat: 52, t: 0.3 };
    const hallWall = deck ? { col: 0xe9ecee, pat: 44 } : { col: BLUE, pat: 52 };
    const intW = { col: o.intCol || 0xeceff1, pat: 44 };
    const faceOut = dir > 0 ? 'y-' : 'y+', faceHallF = dir > 0 ? 'y+' : 'y-';
    const yr = (d0, d1) => [Math.min(Y(d0), Y(d1)), Math.max(Y(d0), Y(d1))];
    const bandD = (b) => (b === 'f' ? [0, hA] : b === 'b' ? [hB, Dd] : [0, Dd]);
    const rooms = (o.rooms || []).map((r) => {
      const [d0, d1] = bandD(r.band), inw = r.band === 'f' ? -dir : dir, hw = r.band === 'f' ? hA : r.band === 'b' ? hB : 0;
      return Object.assign({}, r, {
        d0, d1, s0: S(r.u0), s1: S(r.u1), sc: S((r.u0 + r.u1) / 2), hs: (r.u1 - r.u0) / 2, depth: d1 - d0, inw, yc: (Y(d0) + Y(d1)) / 2, hd: (d1 - d0) / 2,
        at: (t) => Y(hw) + inw * t, face: inw > 0 ? 'y-' : 'y+', faceIn: inw > 0 ? 'y+' : 'y-', h: r.h || hc, S, Y,
      });
    });
    const W = { o, S, Y, hA, hB, hc, h, dir, deck, rooms, hallY: (Y(hA) + Y(hB)) / 2, entryS: S(e), faceOut, room: (lbl) => rooms.find((r) => r.label === lbl) };
    // Note: free s-ranges of the hall floor (routes lay their hall line there): the whole hall, minus the stairwell of a two-storey wing with a margin.
    const hole0 = o.upper && o.upper.hole, stairS = hole0 ? [Math.min(S(hole0[0] - 0.5), S(hole0[1] + 2)) - 1, Math.max(S(hole0[0] - 0.5), S(hole0[1] + 2)) + 1] : null;
    W.hallSegs = stairS ? [[S(hallU[0]), stairS[0]], [stairS[1], S(hallU[1])]] : [[S(hallU[0]), S(hallU[1])]];
    const [ya, yb] = yr(0, Dd);
    wingRects.push({ s0: S(U0), s1: S(U1), y0: ya, y1: yb, base: BASE, label: o.label });
    // Note: facade with the entrance airlock door and front-room windows, back wall, end walls.
    // Note: up = {band: [h0, h1], gap?}: every window op also gets an upper-storey band, except within gap of the entrance (sign and canopy).
    const splitUp = (ops, up) => {
      if (!up) return ops;
      const out = [], x0 = up.gap ? S(e - up.gap) : Infinity, x1 = up.gap ? S(e + up.gap) : -Infinity;
      for (const op of ops) {
        const pieces = [[op.a, Math.min(op.b, x0), true], [Math.max(op.a, x0), Math.min(op.b, x1), false], [Math.max(op.a, x1), op.b, true]];
        for (const [a, b, u] of pieces) if (b - a > 0.5) out.push(Object.assign({}, op, { a, b, upper: u ? up.band : undefined }));
      }
      return out;
    };
    const winOps = (u0, u1, kind, g1, up) => {
      const a = u0 + 0.7, b = u1 - 0.7;
      if (b - a < 1) return [];
      if (kind === 'glass') return splitUp([{ a: S(a), b: S(b), k: 'glass', top: g1 }], up);
      // Note: 'high' = clerestory strip above tall shelves, lockers and cabinets standing against the facade.
      const hi = kind === 'high', n = Math.max(1, Math.round((b - a) / (hi ? 2.4 : 3.2))), w = (b - a) / n, out = [];
      for (let k = 0; k < n; k++) out.push(Object.assign({ a: S(a + k * w + (hi ? 0.12 : 0.35)), b: S(a + (k + 1) * w - (hi ? 0.12 : 0.35)), k: 'win' }, hi ? { sill: 2.55, head: Math.min(3.1, g1 - 0.1) } : {}));
      return splitUp(out, up);
    };
    const upF = deck && o.upper ? { band: o.upper.band, gap: o.upper.gap } : null, top1 = deck && o.upper ? hc : top;
    const fops = [{ a: S(e - dw / 2), b: S(e + dw / 2), k: 'slide', top: deck ? 2.6 : DH }];
    for (const r of rooms) { const wk = r.win === undefined ? (deck && r.band === 'f' ? 'win' : null) : r.win; if (r.band !== 'b' && wk) fops.push(...winOps(r.u0, r.u1, wk, hc - 0.2, upF)); }
    wall(mb, 's', Y(0), S(U0), S(U1), top, fops, ext);
    const bops = [];
    for (const r of rooms) if (r.band !== 'f' && r.backWin) bops.push(...winOps(r.u0, r.u1, r.backWin, Math.min(top - 0.3, r.h - 0.2)));
    wall(mb, 's', Y(Dd), S(U0), S(U1), top, bops, ext);
    const [hy0, hy1] = yr(hA, hB), exitEnd = deck && o.exit !== false ? (e > (U0 + U1) / 2 ? 0 : 1) : -1;
    const ew = hB - hA > 4 ? 1.2 : 0.8, exitOps = (k) => (k === exitEnd ? [{ a: (hy0 + hy1) / 2 - ew, b: (hy0 + hy1) / 2 + ew, k: 'slide', frame: 0x2e8a4a, accent: 0x2ecc71 }] : []);
    if (!(o.skipEnd && o.skipEnd[0])) wall(mb, 'y', S(U0), ya, yb, top, exitOps(0), ext);
    if (!(o.skipEnd && o.skipEnd[1])) wall(mb, 'y', S(U1), ya, yb, top, exitOps(1), ext);
    if (exitEnd >= 0) {
      const se = S(exitEnd ? U1 : U0), fs = exitEnd ? 1 : -1;
      for (const q of [-1, 1]) { mt(mb, 0x2ecc71, 0.3, 0, 0.8); bx(mb, se + q * 0.2, (hy0 + hy1) / 2, 0.02, 0.3, 2.5, 2.66); }
      mt(mb, 0xffffff, 0.5, 0, 0, 41); bx(mb, se + fs * 1.2, (hy0 + hy1) / 2, 1.0, 1.2, 0, 0.032);
      W.exitS = se; W.exitGap = { k: exitEnd, a: (hy0 + hy1) / 2 - ew, b: (hy0 + hy1) / 2 + ew };
    }
    // Note: airlock vestibule walls and the inner door onto the hallway.
    const [va, vb] = yr(0, hA);
    wall(mb, 'y', S(e - vw / 2), va, vb, top1, [], intW);
    wall(mb, 'y', S(e + vw / 2), va, vb, top1, [], intW);
    // Note: hallway walls: doors and interior glazing per room.
    const roomOps = (r) => {
      const out = [];
      if (r.door !== null && r.door !== undefined && r.band !== 'x') {
        const w = r.dw || (r.slide ? 1.8 : 1.2);
        out.push({ a: S(r.door - w / 2), b: S(r.door + w / 2), k: r.slide ? 'slide' : 'door', frame: r.frame, accent: r.accent });
        const ug = r.upperGlass ? { band: r.upperGlass } : null;
        if (r.glass) {
          out.push(...winOps(r.u0, r.door - w / 2 - 0.3, r.glass, hc - 0.15, ug));
          out.push(...winOps(r.door + w / 2 + 0.3, r.u1, r.glass, hc - 0.15, ug));
        }
      } else if (r.glass) out.push(...winOps(r.u0, r.u1, r.glass, hc - 0.15, r.upperGlass ? { band: r.upperGlass } : null));
      return out;
    };
    const hf = [{ a: S(e - dw / 2), b: S(e + dw / 2), k: 'slide' }], hb = [];
    for (const r of rooms) if (r.band === 'f') hf.push(...roomOps(r)); else if (r.band === 'b') hb.push(...roomOps(r));
    wall(mb, 's', Y(hA), S(hallU[0]), S(hallU[1]), top1, hf, hallWall);
    wall(mb, 's', Y(hB), S(hallU[0]), S(hallU[1]), top, hb, hallWall);
    // Note: partitions between rooms (full-depth rooms close the hallway ends and open onto it).
    const done = new Set();
    for (const r of rooms) {
      const [p0, p1] = yr(r.d0, r.d1);
      for (const u of [r.u0, r.u1]) {
        if (Math.abs(u - U0) < 0.05 || Math.abs(u - U1) < 0.05) continue;
        if (r.band !== 'x' && ((hallU[0] > U0 + 0.05 && Math.abs(u - hallU[0]) < 0.05) || (hallU[1] < U1 - 0.05 && Math.abs(u - hallU[1]) < 0.05))) continue;
        if (r.band === 'f' && (Math.abs(u - (e - vw / 2)) < 0.05 || Math.abs(u - (e + vw / 2)) < 0.05)) continue;
        const key = r.band + u.toFixed(2);
        if (done.has(key)) continue;
        done.add(key);
        const ops = [];
        if (r.band === 'x' && r.door !== null && r.door !== undefined) {
          const [q0, q1] = yr(hA, hB), w = r.dw || 2.4;
          ops.push({ a: (q0 + q1) / 2 - w / 2, b: (q0 + q1) / 2 + w / 2, k: r.slide ? 'slide' : 'door' });
        }
        if (r.link && Math.abs(u - r.u1) < 0.05) ops.push({ a: r.yc - 0.9, b: r.yc + 0.9, k: 'slide', frame: r.frame, accent: r.accent });
        // Note: arch = a leafless 2 m archway (2.5 m high) in the partition at the room's u1, 1.4 m in from the hall wall; it joins two rooms of one band (A30 connected volumes, no door leaf).
        const aq = rooms.find((q) => q.arch && q.band === r.band && Math.abs(q.u1 - u) < 0.05);
        if (aq) { const yh = aq.at(1.4), a0 = Math.min(yh - 1, yh + 1), b0 = Math.max(yh - 1, yh + 1); ops.push({ a: a0, b: b0, k: 'gap', top: 2.5 }); (W.arches = W.arches || []).push({ s: S(u), a: a0, b: b0, w: b0 - a0, top: 2.5, band: r.band, room: aq.label }); }
        wall(mb, 'y', S(u), p0, p1, r.band === 'f' ? top1 : top, ops, intW);
      }
    }
    // Note: floors, ceilings and light panels.
    // Note: dim = list that collects the light panels instead (X31: rooms whose lights dim in stages before an eclipse).
    const ceil = (s0, s1, d0, d1, hh, spacing, dim) => {
      const [c0, c1] = yr(d0, d1);
      mt(mb, PAL.ceil, 0.6, 0, 0, 3); bxs(mb, s0, s1, (c0 + c1) / 2, (c1 - c0) / 2, hh, hh + 0.06);
      // Note: structural ceiling beams across the room every 6 m (sector trim colour), 0.3 m deep: above head height, no collider.
      if (!dim && PAL && hh > 3.2) { mt(mb, PAL.trim, 0.45, 0.5, 0, 2); for (let s = s0 + 3; s < s1 - 1; s += 6) bx(mb, s, (c0 + c1) / 2, 0.14, (c1 - c0) / 2 - 0.05, hh - 0.3, hh); }
      mt(mb, 0xffffff, 0.3, 0, 0.5);
      const rows = Math.max(1, Math.round((c1 - c0) / 4));
      for (let s = s0 + spacing / 2; s < s1; s += spacing) for (let k = 0; k < rows; k++) {
        const y = c0 + ((k + 0.5) * (c1 - c0)) / rows;
        if (dim) dim.push([s, y, hh, BASE]); else bx(mb, s, y, 0.7, 0.2, hh - 0.04, hh);
      }
    };
    const floorPad = (s0, s1, d0, d1, col) => { const [c0, c1] = yr(d0, d1); mt(mb, col, 0.6, 0, 0, 44); bxs(mb, s0, s1, (c0 + c1) / 2, (c1 - c0) / 2, 0, 0.02); };
    if (deck) {
      for (const r of rooms) { ceil(r.s0, r.s1, r.d0, r.d1, r.h, 4, r.dim ? dimPanels : null); floorPad(r.s0, r.s1, r.d0, r.d1, r.floor || PAL.floor); }
      const hole = o.upper && o.upper.hole;
      // Note: a wide hall (> 4 m) gets a higher ceiling (4.2 m) than the front rooms; two-storey wings keep the slab height.
      const hallH = hB - hA > 4 && !o.upper ? Math.min(4.2, top - 0.35) : hc;
      W.hallH = hallH; W.hc = hc;
      if (hole) { ceil(S(hallU[0]), S(hole[0]), hA, hB, hc, 3); ceil(S(hole[1]), S(hallU[1]), hA, hB, hc, 3); }
      else ceil(S(hallU[0]), S(hallU[1]), hA, hB, hallH, 3);
      // Note: structural ribs on both hall walls under the ceiling beams (every 6 m, 0.12 m proud, no collider), skipped at doors; two-storey halls keep the slab ceiling and get the same ribs, skipped along the stair.
      if ((hallH > 3.6 || o.upper) && PAL) {
        const dsU = [e, ...rooms.filter((r) => r.band !== 'x' && r.door !== null && r.door !== undefined).map((r) => r.door)];
        const stair = hole ? [Math.min(S(hole[0] - 0.5), S(hole[1] + 2)), Math.max(S(hole[0] - 0.5), S(hole[1] + 2))] : null;
        mt(mb, PAL.trim, 0.45, 0.5, 0, 2);
        // Note: W.ribs publishes the rib rule and positions so a check can assert spacing per wing (C-023 AC4, consistent style, not equal height).
        W.ribs = { first: S(hallU[0]) + 3, last: S(hallU[1]) - 1, step: RIB_STEP, doorClear: 2.0, doors: dsU.map((u) => S(u)), stair, at: [] };
        for (let s = S(hallU[0]) + 3; s < S(hallU[1]) - 1; s += RIB_STEP) {
          if (dsU.some((u) => Math.abs(S(u) - s) < 2.0)) continue;
          if (stair && s > stair[0] && s < stair[1]) continue;
          W.ribs.at.push(s);
          bx(mb, s, Y(hA) + dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hallH); bx(mb, s, Y(hB) - dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hallH);
        }
      }
      floorPad(S(hallU[0]), S(hallU[1]), hA, hB, PAL.hall);
      ceil(S(e - vw / 2), S(e + vw / 2), 0, hA, hc, 3); floorPad(S(e - vw / 2), S(e + vw / 2), 0, hA, 0x4a5058);
    } else {
      mt(mb, 0xffffff, 0.3, 0, 0.4);
      // Note: below deck the hall ceiling is the level height (HOME_CORE.height 4.2 m); ribs follow the deck rule (6 m, skipped at doors) and are published for the A30 check.
      W.hallH = hc; W.hc = hc;
      if (PAL) {
        const dsU = [e, ...rooms.filter((r) => r.band !== 'x' && r.door !== null && r.door !== undefined).map((r) => r.door)];
        mt(mb, PAL.trim, 0.45, 0.5, 0, 2);
        W.ribs = { first: S(hallU[0]) + 3, last: S(hallU[1]) - 1, step: RIB_STEP, doorClear: 2.0, doors: dsU.map((u) => S(u)), stair: null, at: [] };
        for (let s = S(hallU[0]) + 3; s < S(hallU[1]) - 1; s += RIB_STEP) {
          if (dsU.some((u) => Math.abs(S(u) - s) < 2.0)) continue;
          W.ribs.at.push(s);
          bx(mb, s, Y(hA) + dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hc); bx(mb, s, Y(hB) - dir * (WT / 2 + 0.06), 0.15, 0.06, 0, hc);
        }
      }
      for (let u = hallU[0] + 2; u < hallU[1] - 1; u += 5) bx(mb, S(u), W.hallY, 1.2, 0.2, hc - 0.06, hc - 0.01);
      for (const r of rooms) for (let s = r.s0 + 3; s < r.s1 - 1; s += 6) bx(mb, s, r.yc, 1.1, 0.2, HC.height - 0.06, HC.height - 0.01);
      for (let d = 2; d < hA; d += 4) bx(mb, S(e), Y(d), 0.2, 0.9, HC.height - 0.06, HC.height - 0.01);
    }
    // Note: wayfinding stripe along the hallway floor.
    // Note: the functional route line runs from the entrance vestibule along the hall, in the facility's route colour (F5); 0.34 m wide.
    mtRaw(mb, fnCol, 0.6); bxs(mb, S(hallU[0]) + 0.3, S(hallU[1]) - 0.3, W.hallY, 0.17, 0, 0.03);
    if (deck) bx(mb, S(e), (va + vb) / 2, 0.17, Math.abs(vb - va) / 2, 0, 0.03);
    for (const r of rooms) if (r.fill) { THEME = roomTheme(r.label, WING_THEME[o.key]); ROOM = r.label || ''; WROOM = o.key + '/' + ROOM; CUR_CEIL = r.h; r.fill(mb, r, W); CUR_CEIL = 0; }
    THEME = WING_THEME[o.key] || 'lobby'; ROOM = ''; WROOM = '';
    // Note: room name plates above each door, on the hallway side; G18: placed after the room fills so the placement rule sees the props and kit parts already built.
    for (const r of rooms) {
      if (!r.label || r.noSign) continue;
      if (r.band === 'x') { const [q0, q1] = yr(hA, hB), pxX = Math.min(0.028, (q1 - q0 - 0.4) / (r.label.length * 6 + 5)); sign(mb, S(r.u0 < hallU[0] + 0.1 ? r.u1 : r.u0) + (r.u0 < hallU[0] + 0.1 ? 0.13 : -0.13), (q0 + q1) / 2, 2.62, r.u0 < hallU[0] + 0.1 ? 't+' : 't-', r.label, pxX, 0xf4f6f7, 0x1b2127, undefined, fnCol, { site: 'room-end' }); continue; }
      const hasDoor = r.door !== null && r.door !== undefined, du = hasDoor ? r.door : (r.u0 + r.u1) / 2;
      const yw = r.band === 'f' ? Y(hA) + dir * 0.13 : Y(hB) - dir * 0.13;
      // Note: on a glazed hallway front the plate must fit the solid wall over the door (glass starts 1 m past each jamb).
      let px = 0.028;
      if (r.glass === 'glass') { const n = r.label.length, span = hasDoor ? (r.dw || (r.slide ? 1.8 : 1.2)) + 1.9 : 1.2; px = Math.min(px, span / (n * 6 + 5)); }
      sign(mb, S(du), yw, 2.62, r.band === 'f' ? faceHallF : faceOut, r.label, px, 0xf4f6f7, 0x1b2127, undefined, fnCol, { site: r.glass === 'glass' ? 'room-glass' : 'room' });
      // Note: RC-S3: the same name plate on the room side of the doorway (generic: every room with a door and a ceiling over 2.9 m), so the way out is named from inside.
      if (hasDoor && (r.h || hc) >= 2.9) sign(mb, S(du), r.band === 'f' ? Y(hA) - dir * 0.13 : Y(hB) + dir * 0.13, 2.62, r.band === 'f' ? faceOut : faceHallF, r.label, px, 0xf4f6f7, 0x1b2127, undefined, fnCol, { site: 'room-inside', ceil: r.h, sight: [r.s0, r.s1, r.depth] });
    }
    // Note: V-040/V-024/V-025: generic vestibule kit: each vestibule side wall names the rooms whose doors lie on its side of the entrance (directory plate, no arrow).
    if (deck) for (const sg of [-1, 1]) {
      const du = (r) => (r.door === null || r.door === undefined ? (r.u0 + r.u1) / 2 : r.door);
      const names = rooms.filter((r) => r.label && !r.noSign && Math.sign(du(r) - e) === sg).sort((a, b) => Math.abs(du(a) - e) - Math.abs(du(b) - e)).map((r) => r.label);
      if (!names.length) continue;
      let str = names.slice(0, 3).join(' · '), px = (Math.abs(vb - va) - 0.5) / (str.length * 6 + 5);
      if (px < 0.014 && names.length > 1) { str = names.slice(0, 2).join(' · '); px = (Math.abs(vb - va) - 0.5) / (str.length * 6 + 5); }
      sign(mb, S(e + (sg * vw) / 2) - sg * 0.13, (va + vb) / 2, 1.75, sg > 0 ? 't-' : 't+', str, Math.min(0.022, px), 0xf4f6f7, 0x1b2127, undefined, fnCol, { site: 'vestibule-dir' });
    }
    if (deck) wingExterior(o, W, U0, U1, e, dw, ya, yb);
    else wingPortalFace(o, W, e, dw);
    PAL = palPrev; CUR_WING = '';
    return W;
  }
  // Note: RC19-rc-5: the plinth is a perimeter skirt under and outside the outer walls only, so it never covers the interior floor layer (guided-floor-layer-check.cjs).
  // Note: it reaches SKIRT.out past the wall line and SKIRT.in inside it (flush with the inner wall face); door openings stay clear; an open (skipped) end gets no skirt or overhang.
  const SKIRT = { out: 0.2, in: 0.15, h: 0.18 };
  function plinthSkirt(mb, W, U0, U1, ya, yb) {
    const { S, Y, dir, o } = W, e = o.entry || 0, dw = o.dw || 2.4, skip = o.skipEnd || [];
    const run = (a, b, gaps, put) => { let c = a; for (const [g0, g1] of gaps.slice().sort((x, y) => x[0] - y[0])) { if (g0 > c) put(c, Math.min(g0, b)); c = Math.max(c, g1); } if (b > c) put(c, b); };
    const s0 = skip[0] ? S(U0) : S(U0) - SKIRT.out, s1 = skip[1] ? S(U1) : S(U1) + SKIRT.out;
    for (const [d, gaps] of [[0, [[S(e - dw / 2), S(e + dw / 2)]]], [o.D, []]]) {
      const yw = Y(d), sg = d ? dir : -dir, y0 = Math.min(yw + sg * SKIRT.out, yw - sg * SKIRT.in), y1 = Math.max(yw + sg * SKIRT.out, yw - sg * SKIRT.in);
      run(s0, s1, gaps, (p, q) => bxs(mb, p, q, (y0 + y1) / 2, (y1 - y0) / 2, 0, SKIRT.h));
    }
    for (const k of [0, 1]) {
      if (skip[k]) continue;
      const sw = S(k ? U1 : U0), sg = k ? 1 : -1, x0 = Math.min(sw + sg * SKIRT.out, sw - sg * SKIRT.in), x1 = Math.max(sw + sg * SKIRT.out, sw - sg * SKIRT.in);
      const gaps = W.exitGap && W.exitGap.k === k ? [[W.exitGap.a, W.exitGap.b]] : [];
      run(ya + SKIRT.in, yb - SKIRT.in, gaps, (p, q) => bx(mb, (x0 + x1) / 2, (p + q) / 2, (x1 - x0) / 2, (q - p) / 2, 0, SKIRT.h));
    }
  }
  // Note: deck exterior: roof, parapet and plant, plinth, entrance portal with canopy, signs, apron and crosswalk, LOD shells.
  function wingExterior(o, W, U0, U1, e, dw, ya, yb) {
    const { S, Y, dir, h } = W, mb = o.mb, faceOut = W.faceOut, fy = Y(0) - dir * 0.16;
    mt(mb, o.col || 0xeef1f3, 0.5, 0, 0, 44);
    bxs(mb, S(U0) - 0.15, S(U1) + 0.15, (ya + yb) / 2, (yb - ya) / 2 + 0.15, h - 0.3, h);
    mt(mb, 0xdfe3e6, 0.5, 0, 0, 44);
    bxs(mb, S(U0) - 0.15, S(U1) + 0.15, ya - 0.05, 0.1, h, h + 0.45); bxs(mb, S(U0) - 0.15, S(U1) + 0.15, yb + 0.05, 0.1, h, h + 0.45);
    bx(mb, S(U0) - 0.05, (ya + yb) / 2, 0.1, (yb - ya) / 2 + 0.15, h, h + 0.45); bx(mb, S(U1) + 0.05, (ya + yb) / 2, 0.1, (yb - ya) / 2 + 0.15, h, h + 0.45);
    mt(mb, 0x4a5058, 0.7); plinthSkirt(mb, W, U0, U1, ya, yb);
    mt(mb, PAL.accent, 0.5, 0.3); bxs(mb, S(U0), S(U1), fy - dir * 0.01, 0.02, h - 0.95, h - 0.85);
    mt(mb, 0xc9ced3, 0.45, 0.5, 0, 2);
    for (const u of [U0, U1]) for (const d of [0, o.D]) cy(mb, S(u) + (u > 0 ? -0.1 : 0.1), Y(d) - dir * (d ? -0.1 : 0.1), 0.24, 0, h + 0.5, 8);
    // Note: rooftop plant: air handlers with fan rings and duct runs.
    const nU = Math.max(1, Math.floor((U1 - U0) / 30));
    for (let k = 0; k < nU; k++) {
      const s = S(U0 + ((k + 0.5) * (U1 - U0)) / nU), y = Y(o.D * 0.6);
      mt(mb, 0xc9ced3, 0.45, 0.5, 0, 3); bx(mb, s, y, 2.2, 1.4, h, h + 1.5);
      mt(mb, 0x3a3f45, 0.4, 0.6); for (const q of [-1, 1]) cy(mb, s + q * 1.1, y, 0.55, h + 1.5, h + 1.62, 14);
      mt(mb, 0x9aa0a6, 0.5, 0.6, 0, 2); bx(mb, s, Y(o.D * 0.3), 0.35, (o.D * 0.3) / 2, h + 0.3, h + 0.9);
    }
    // Note: entrance portal: projecting surround, canopy with a light strip, big sign, door code, C&W plate, status panel.
    const pa = S(e - dw / 2 - 0.55), pb = S(e + dw / 2 + 0.55), dy = (d) => Y(0) - dir * d;
    mt(mb, 0x3d4247, 0.45, 0.6, 0, 2);
    for (const s of [pa, pb]) bx(mb, s, dy(0.35), 0.28, 0.35, 0, 3.3);
    // Note: RC17-world-1: the canopy box, its orange front band and the light strip are drawn from the CANOPY table (the same values the name board and H.ring.canopies use).
    mt(mb, 0xf4f6f7, 0.45, 0.2, 0, 3); bx(mb, (pa + pb) / 2, dy(CANOPY.out / 2), (pb - pa) / 2 + 0.6, CANOPY.out / 2, CANOPY.z0, CANOPY.top);
    mt(mb, 0xff7a1a, 0.5); bx(mb, (pa + pb) / 2, dy(CANOPY.out), (pb - pa) / 2 + 0.6, 0.02, CANOPY.z0, CANOPY.top);
    mt(mb, 0xfff4e0, 0.3, 0, 0.8, 0, NE); bx(mb, (pa + pb) / 2, dy(CANOPY.out / 2), (pb - pa) / 2 - 0.2, 0.15, CANOPY.z0 - 0.03, CANOPY.z0);
    const big = Math.min(0.085, (2 * (U1 - U0) * 0.3) / (o.label.length * 6));
    // Note: C-023/RC16-shots-6: the name board stands on the canopy front (not on the wall behind it), so the canopy never cuts its lower letters from the street; two short posts carry it, registered in H.ring.canopies for the facade-plate check.
    const bigH = big * 11, boardY = CANOPY.top + CANOPY.lift + bigH / 2, fWid = textW(o.label.toUpperCase(), big) + big * 6;
    sign(mb, S(e), dy(CANOPY.out + CANOPY.board), boardY, faceOut, o.label.toUpperCase(), big, 0xf4f6f7, 0x1b2127, R, ROUTE_COL[WING_FUNC[o.key]] || 0xff7a1a, { site: 'facade', depth: 0.05, mount: 'free' });
    mt(mb, 0x6a7178, 0.4, 0.7, 0, 2);
    for (const q of [-1, 1]) bx(mb, S(e) + q * (fWid / 2 - 0.3), dy(CANOPY.out + CANOPY.board - 0.03), 0.04, 0.03, CANOPY.top, CANOPY.top + CANOPY.lift + 0.02);
    // Note: V-027/V-038: a solid fascia fills the gap between the canopy top and the board's lower edge over the board width, so the board reads as mounted, not floating on sticks.
    const fas = { z0: CANOPY.top, z1: CANOPY.top + CANOPY.lift, half: fWid / 2 };
    supportAdd({ owner: 'facade:' + o.key, s: S(e), y: dy(CANOPY.out + CANOPY.board - 0.03), base: BASE, h0: fas.z0, h1: fas.z1, hw: fas.half, kind: 'fascia' });
    mt(mb, 0x6a7178, 0.45, 0.5, 0, 2); bx(mb, S(e), dy(CANOPY.out + CANOPY.board - 0.03), fas.half, 0.04, fas.z0, fas.z1);
    canopyList.push({ wing: o.key, side: dir, y0: Math.abs(Y(0)), out: CANOPY.out, z0: CANOPY.z0, top: CANOPY.top, s: S(e), half: (pb - pa) / 2 + 0.6, wall: h, fascia: fas });
    // Note: the door-code plate hangs from the canopy front edge on two rods.
    const cw = sign(mb, (pa + pb) / 2, dy(2.23), 2.8, faceOut, o.code || 'PRESSURE DOOR', 0.022, 0x1b2127, 0xf4f6f7, undefined, undefined, { depth: 0.05, site: 'door-code', mount: 'hang' });
    mt(mb, 0x6a7178, 0.4, 0.7, 0, 2);
    for (const q of [-1, 1]) { bx(mb, (pa + pb) / 2 + q * (cw / 2 - 0.12), dy(2.2), 0.015, 0.015, 2.8 + 0.121, 3.1); supportAdd({ owner: 'door-code:' + o.key, s: (pa + pb) / 2 + q * (cw / 2 - 0.12), y: dy(2.2), base: BASE, h0: 2.8 + 0.121, h1: 3.1, hw: 0.015, kind: 'rod' }); }
    cwPanel(mb, pb + 0.6, fy - dir * 0.03, 1.45, faceOut);
    if (o.status) {
      const pn = H.panel.create(512, 288, statusDraw(o.status, 'ring', o.key === 'ops'));
      const pp = geo.cyl(wrapS(pa - 1.6) / R, fy - dir * 0.05, R - 1.7);
      mountPanel(mb, pn, { pos: pp, normal: [0, -dir, 0], width: 1.7, mount: 'wall', wallGap: 0.06, site: 'facade-status', label: o.status });
    }
    // Note: service lane in front of the facade: dashed edge line and a kerb strip.
    mt(mb, 0xe8e6de, 0.7); for (let u = U0; u < U1 - 1; u += 3) if (Math.abs(u + 0.9 - e) > 6) bxs(mb, S(u), S(u + 1.8), W.o.side * (YF - 2.6), 0.06, 0, 0.014);
    mt(mb, 0x8d949b, 0.6); bxs(mb, S(U0) - 0.3, S(e - 5), W.o.side * (YF - 0.35), 0.2, 0, 0.1); bxs(mb, S(e + 5), S(U1) + 0.3, W.o.side * (YF - 0.35), 0.2, 0, 0.1);
    // Note: apron (forecourt) with hazard edge and bollards, crosswalk from the walkway, floor stencil.
    const ap0 = YF - 4.6, ay0 = W.o.side * ap0, ay1 = W.o.side * (YF - 0.05), ym = (ay0 + ay1) / 2, yh = Math.abs(ay1 - ay0) / 2;
    mt(mb, 0x3a3f45, 0.75); bxs(mb, S(e - 5), S(e + 5), ym, yh, 0, 0.012);
    mt(mb, 0xffffff, 0.5, 0, 0, 41); bxs(mb, S(e - 5), S(e + 5), ay0, 0.12, 0, 0.016); bx(mb, S(e - 5), ym, 0.12, yh, 0, 0.016); bx(mb, S(e + 5), ym, 0.12, yh, 0, 0.016);
    const cw0 = W.o.side * 3.3, cm = (cw0 + ay0) / 2, ch = Math.abs(ay0 - cw0) / 2;
    mt(mb, 0x15171a, 0.85, 0, 0, 43); bx(mb, S(e), cm, 1.2, ch, 0, 0.01);
    mt(mb, 0xe8e6de, 0.7); for (const q of [-1, 1]) for (let yy = Math.min(cw0, ay0) + 0.3; yy < Math.max(cw0, ay0) - 0.3; yy += 1.2) bx(mb, S(e) + q * 1.15, yy + 0.3, 0.05, 0.3, 0, 0.014);
    floorText(mb, o.stencil || o.label.toUpperCase(), S(e), cm, 0.016, W.o.side > 0 ? 'floor+' : 'floor-', 0.05, 1.8);
    mt(mb, 0xe0b000, 0.5, 0.2);
    for (const q of [-1, 1]) { cy(mb, S(e + q * 4.4), ay0 + W.o.side * 0.4, 0.13, 0, 0.9, 10); obc(S(e + q * 4.4), ay0 + W.o.side * 0.4, 0.18, 0.9); }
    reserve(S(U0) - 1, S(U1) + 1, ya - 1, yb + 1);
    reserve(S(e) - 6, S(e) + 6, Math.min(cw0, ay0) - 1, Math.max(cw0, ay0) + 1);
    // Note: night windows and LOD shells.
    for (let u = U0 + 3; u < U1 - 2; u += 5) { far(S(u), fy, 1.8, [3.0, 2.3, 1.5], 0.7); if (o.upper && Math.abs(u - e) > o.upper.gap) far(S(u), fy, 5.6, [2.6, 2.4, 2.1], 0.6); }
    far(S(e), dy(1.1), 3.0, [3.2, 3.0, 2.6], 0.8);
    const hs = (U1 - U0) / 2, sc = S((U0 + U1) / 2);
    lod(2, sc, (m) => {
      mt(m, o.col || 0xeef1f3, 0.5, 0, 0, 44); bx(m, sc, (ya + yb) / 2, hs, (yb - ya) / 2, 0, h);
      mt(m, 0xdfe3e6, 0.5); bx(m, sc, (ya + yb) / 2, hs + 0.15, (yb - ya) / 2 + 0.15, h, h + 0.45);
      mt(m, WARM_WIN, 0.2, 0, 0.25, 0, NE); bx(m, sc, fy - dir * 0.02, hs - 0.5, 0.02, 1.1, 2.3);
      if (o.upper) for (const sg of [-1, 1]) { const a = e + sg * o.upper.gap, b = sg > 0 ? U1 - 0.7 : U0 + 0.7; bx(m, S((a + b) / 2), fy - dir * 0.02, Math.abs(b - a) / 2, 0.02, o.upper.band[0], o.upper.band[1]); }
      mt(m, 0xff7a1a, 0.5); bx(m, sc, fy - dir * 0.03, hs, 0.02, h - 0.95, h - 0.85);
      mt(m, 0xf4f6f7, 0.45); bx(m, S(e), dy(1.1), 2.4, 1.1, 3.1, 3.35);
    });
    lod(4, sc, (m) => { mt(m, o.col || 0xeef1f3, 0.5); bx(m, sc, (ya + yb) / 2, hs, (yb - ya) / 2, 0, h + 0.4); mt(m, WARM_WIN, 0.2, 0, 0.35, 0, NE); bx(m, sc, fy - dir * 0.02, hs - 0.5, 0.02, 1.1, 2.3); });
  }
  // Note: below-deck entrance face toward the portal passage: door surround and name plate.
  function wingPortalFace(o, W, e, dw) {
    const { S, Y, dir } = W, mb = o.mb, y = Y(0) - dir * 0.17;
    mt(mb, 0xff7a1a, 0.5, 0.2); bx(mb, S(e - dw / 2 - 0.2), y, 0.08, 0.04, 0, 2.5); bx(mb, S(e + dw / 2 + 0.2), y, 0.08, 0.04, 0, 2.5);
    sign(mb, S(e), y - dir * 0.02, 2.7, W.faceOut, (o.plate || o.label).toUpperCase(), 0.024, 0xf4f6f7, 0x1b2127, undefined, 0xff7a1a, { site: 'level-entry' });
    cwPanel(mb, S(e - dw / 2 - 0.75), y - dir * 0.03, 1.45, W.faceOut);
  }

  // ------------------------------------------------------------------ below-deck levels: slabs, descent portals (stairs + lift), interactions
  const lvlRects = [], stairsList = [], shafts = {};
  // Note: level-lift shaft in portal coordinates (u along +s from the portal, d across from the stair axis): cab 2.0 x 2.0 m at u 14.65..16.65, shaft clear 2.1 m (u 14.6..16.7), front wall 14.4..14.6 holds both landing doors.
  const LIFT_SIGN = { depth: 0.012, mount: 'wall', fixed: true, site: 'lift-sign' };
  const SHAFT = { uFront0: 14.4, uFront1: 14.6, uBack: 17.0, uLand: 14.6, uDoor: 14.5, uCarDoor: 14.67, uCab: 15.65, uMid: 15.7, uBackC: 16.85, cabHalf: 1.0, clear: 1.05, outer: 1.3, doorW: 1.1, doorH: 2.1, houseH: 3.2, wallD: 3.35 };
  function slab(mb, s0, s1, y0, y1, col = 0xbdb8ae, floorPat = 44, ceiling = true) {
    const nu = Math.max(1, Math.round((s1 - s0) / 8)), nv = Math.max(1, Math.round((y1 - y0) / 8));
    mt(mb, col, 0.6, 0, 0, floorPat);
    mb.surface(nu, nv, (a, b, o) => geo.cyl(wrapS(s0 + a * (s1 - s0)) / R, y0 + b * (y1 - y0), FR, o));
    if (ceiling) { mt(mb, 0xeef0f1, 0.6, 0, 0, 3); mb.surface(nu, nv, (a, b, o) => geo.cyl(wrapS(s0 + a * (s1 - s0)) / R, y0 + b * (y1 - y0), CR, o), { flip: true }); }
  }
  // Note: portal at sP on side (+1 / -1): 60 steps of 0.175 m along +s at |y| 17-23, landing, 2 m passage to the level wall at |y| 15, deck frame, canopy and lift.
  function portal(mb, key, sP, side, label, o = {}) {
    const U = (u) => sP + u, sy = (y) => side * y, yc = sy(20), lo = Math.min(sy(17), sy(23)), hi = Math.max(sy(17), sy(23));
    const SH = SHAFT;
    pits.push({ s0: U(-9), s1: U(12.5), y0: lo, y1: hi });
    stairsList.push({ s0: U(-9), s1: U(9), y0: lo, y1: hi, sP });
    lvlRects.push({ s0: U(9), s1: U(12.55), y0: lo, y1: hi, ceil: false });
    lvlRects.push({ s0: U(12.45), s1: U(SH.uLand + 0.1), y0: lo, y1: hi, ceil: true });
    lvlRects.push({ s0: U(8.5), s1: U(12.5), y0: Math.min(sy(15), sy(17)), y1: Math.max(sy(15), sy(17)), ceil: true });
    slab(mb, U(9), U(SH.uLand), lo, hi, 0x9aa3ab, 42, false);
    mt(mb, 0xeef0f1, 0.6, 0, 0, 3);
    mb.surface(1, 1, (a, b, o2) => geo.cyl(wrapS(U(12.5 + a * (SH.uLand - 12.5))) / R, lo + b * (hi - lo), CR, o2), { flip: true });
    slab(mb, U(8.5), U(12.5), Math.min(sy(15), sy(17)), Math.max(sy(15), sy(17)));
    for (let k = 0; k < 60; k++) {
      const u0 = -9 + k * 0.3, tp = (k + 1) * 0.175;
      mt(mb, 0x9aa3ab, 0.5, 0.6, 0, 42); bx(mb, U(u0 + 0.15), yc, 0.15, 3, 0, 10.5 - tp, FR);
      mt(mb, 0xe0b000, 0.5); bx(mb, U(u0 + 0.28), yc, 0.02, 3, 10.5 - tp - 0.005, 10.5 - tp + 0.003, FR);
    }
    // Note: shaft walls lined with water-tank panels (the 7 m shield reveal), passage side walls, lift door.
    mt(mb, BLUE, 0.55, 0, 0, 52);
    bx(mb, U(2.625), sy(23.3), 11.975, 0.15, 0, 10.5, FR);
    bx(mb, U(-0.4), sy(16.7), 8.9, 0.15, 0, 10.5, FR);
    bx(mb, U(10.5), sy(16.7), 2.0, 0.15, 3, 10.5, FR);
    bx(mb, U(13.55), sy(16.7), 1.05, 0.15, 0, 10.5, FR);
    // Note: shaft block below deck: front wall with the level landing door opening (the deck door sits in the same column), side and back walls, pit floor.
    for (const q of [-1, 1]) {
      bx(mb, U(SH.uDoor), yc + q * (SH.doorW / 2 + SH.wallD) / 2, 0.1, (SH.wallD - SH.doorW / 2) / 2, 0, 10.5, FR);
      bx(mb, U(SH.uMid), yc + q * (SH.clear + SH.outer) / 2, 1.3, (SH.outer - SH.clear) / 2, 0, 10.5, FR);
    }
    bx(mb, U(SH.uDoor), yc, 0.1, SH.doorW / 2, SH.doorH, 10.5, FR);
    bx(mb, U(SH.uBackC), yc, 0.15, SH.outer, 0, 10.5, FR);
    mt(mb, 0x2a3036, 0.7); bx(mb, U(SH.uMid), yc, 1.05, 1.05, 0, 0.04, FR);
    mt(mb, 0xe9ecee, 0.55, 0, 0, 44);
    for (const u of [8.4, 12.6]) bx(mb, U(u), sy(15.85), 0.1, 0.85, 0, 3, FR);
    mt(mb, 0xc9ced3, 0.35, 0.8);
    for (const y of [sy(22.8), sy(17.2)]) mb.tube([geo.cyl(wrapS(U(-9)) / R, y, R - 0.95), geo.cyl(wrapS(U(9)) / R, y, FR - 0.95)], 0.035, 6);
    // Note: level landing door frame on the shaft front wall and its plate; door leaves and the call station come from 61-level-lifts.
    mt(mb, 0xbfc5ca, 0.4, 0.3, 0, 3);
    for (const q of [-1, 1]) bx(mb, U(SH.uFront0 - 0.01), yc + q * (SH.doorW / 2 + 0.04), 0.02, 0.04, 0, SH.doorH + 0.08, FR);
    bx(mb, U(SH.uFront0 - 0.01), yc, 0.02, SH.doorW / 2 + 0.08, SH.doorH, SH.doorH + 0.08, FR);
    // Note: V-061: lift signs sit on the default cream sign board (fixed over the door frame), never as bare text on the shaft wall.
    sign(mb, U(SH.uFront0 - 0.02), yc, 2.62, 't-', 'LIFT ↑ RING DECK', 0.035, undefined, undefined, FR, undefined, LIFT_SIGN);
    ob(U(1.65), sy(23.3), 11.2, 0.2, 11.5, FR, 'portal');
    ob(U(-0.5), sy(16.7), 9.0, 0.2, 11.5, FR, 'portal');
    ob(U(10.6), sy(16.7), 2.2, 0.2, 1.2, R, 'portal');
    // Note: level-only pieces (hMax 10.3 keeps them off the Ring Deck): landing walls and the shaft front; sides and back run full height; the pit-end seal blocks the deck only.
    ob(U(13.725), sy(23.3), 0.875, 0.2, 10.3, FR, 'portal');
    ob(U(13.55), sy(16.7), 1.05, 0.2, 10.3, FR, 'portal');
    for (const q of [-1, 1]) {
      ob(U(SH.uDoor), yc + q * 1.95, 0.15, 1.4, 10.3, FR, 'portal');
      ob(U(SH.uMid), yc + q * 1.175, 1.3, 0.125, 11.5, FR, 'portal');
    }
    ob(U(SH.uBackC), yc, 0.15, 1.3, 11.5, FR, 'portal');
    ob(U(12.65), yc, 0.12, 3.5, 3.5, R, 'portal');
    for (const u of [8.4, 12.6]) ob(U(u), sy(15.85), 0.15, 0.9, 3.2, FR, 'portal');
    // Note: deck level: hazard curb, rails, canopy over the stair head, orange frame and sign, lift house.
    const B0 = BASE;
    BASE = R;
    lod(1, sP, (d) => {
      mt(d, 0xffffff, 0.5, 0, 0, 41);
      bx(d, U(1.75), sy(23.45), 10.9, 0.3, 0, 0.08); bx(d, U(1.75), sy(16.55), 10.9, 0.3, 0, 0.08); bx(d, U(12.95), yc, 0.3, 3.7, 0, 0.08);
      mt(d, 0xc9ced3, 0.35, 0.8, 0, 2);
      for (const y of [sy(23.4), sy(16.6)]) for (const hh of [1.1, 0.55]) d.tube([geo.cyl(wrapS(U(-8.5)) / R, y, R - hh), geo.cyl(wrapS(U(12.9)) / R, y, R - hh)], 0.035, 6);
      for (let u = -8.5; u <= 12.9; u += 2.4) for (const y of [sy(23.4), sy(16.6)]) cy(d, U(u), y, 0.03, 0, 1.1, 6);
      mt(d, 0x3d4247, 0.45, 0.6, 0, 2);
      for (const u of [-9.6, -3.2]) for (const y of [sy(23.6), sy(16.4)]) cy(d, U(u), y, 0.09, 0, 3.4, 8);
      mt(d, 0xf4f6f7, 0.45, 0.2, 0, 3); bx(d, U(-6.3), yc, 3.6, 3.9, 3.4, 3.55);
      mt(d, 0xfff4e0, 0.3, 0, 0.7, 0, NE); bx(d, U(-6.3), yc, 3.0, 0.15, 3.37, 3.4);
      mt(d, 0xff7a1a, 0.5, 0.2);
      for (const y of [sy(23.6), sy(16.4)]) bx(d, U(-9.6), y, 0.18, 0.18, 0, 3.6);
      bx(d, U(-9.6), yc, 0.2, 3.8, 3.6, 3.95);
      // Note: long labels break at the middle ' · ' into two lines, and both fit the 7.6 m frame beam.
      const maxW = 7.2, fitPx = (str) => Math.min(0.06, (maxW - 0.36) / (str.length * 6 - 1));
      const beamO = { depth: 0.05, site: 'portal-beam', mount: 'beam' };
      let bw = 0, gTop = 3.96 + 0.66;
      if (textW(label, 0.06) + 0.36 <= maxW) bw = sign(d, U(-9.85), yc, 3.96 + 0.33, 't-', label, 0.06, 0xf4f6f7, 0x1b2127, R, ROUTE_COL[WING_FUNC[key]] || 0xff7a1a, beamO);
      else {
        const parts = label.split(' · ');
        let best = 1, bd = Infinity;
        for (let q = 1; q < parts.length; q++) { const a = parts.slice(0, q).join(' · ').length, b = parts.slice(q).join(' · ').length; if (Math.abs(a - b) < bd) { bd = Math.abs(a - b); best = q; } }
        const l1 = parts.slice(0, best).join(' · '), l2 = parts.slice(best).join(' · '), px = Math.min(fitPx(l1), fitPx(l2), 0.05);
        const h2 = 3.96 + px * 5.5;
        gTop = h2 + px * 11 + 0.01 + px * 5.5;
        bw = Math.min(sign(d, U(-9.85), yc, h2 + px * 11 + 0.01, 't-', l1, px, 0xf4f6f7, 0x1b2127, R, ROUTE_COL[WING_FUNC[key]] || 0xff7a1a, beamO), sign(d, U(-9.85), yc, h2, 't-', l2, px, 0xf4f6f7, 0x1b2127, R, ROUTE_COL[WING_FUNC[key]] || 0xff7a1a, beamO));
      }
      // Note: two gusset brackets behind the plates tie them to the beam top.
      mt(d, 0x3d4247, 0.45, 0.6, 0, 2);
      // Note: G22.6: the gussets reach the top of the upper plate line.
      for (const q of [-1, 1]) { bx(d, U(-9.72), yc + q * (bw / 2 - 0.35), 0.1, 0.03, 3.95, gTop); supportAdd({ owner: 'portal-beam:' + key, s: U(-9.72), y: yc + q * (bw / 2 - 0.35), base: R, h0: 3.95, h1: gTop, hw: 0.03, hd: 0.1, kind: 'bracket' }); }
      // Note: deck lift house: hollow, front wall with the landing door opening, roof with a lamp; the shaft interior shows when the car is at the deck.
      mt(d, 0xeef1f3, 0.5, 0, 0, 44);
      for (const q of [-1, 1]) {
        bx(d, U(SH.uDoor), yc + q * (SH.doorW / 2 + SH.outer) / 2, 0.1, (SH.outer - SH.doorW / 2) / 2, 0, SH.houseH);
        bx(d, U(SH.uMid), yc + q * (SH.clear + SH.outer) / 2, 1.3, (SH.outer - SH.clear) / 2, 0, SH.houseH);
      }
      bx(d, U(SH.uDoor), yc, 0.1, SH.doorW / 2, SH.doorH, SH.houseH);
      bx(d, U(SH.uBackC), yc, 0.15, SH.outer, 0, SH.houseH);
      bx(d, U(SH.uMid), yc, 1.3, SH.outer, SH.houseH - 0.25, SH.houseH);
      mt(d, 0xfff4e0, 0.3, 0, 0.7, 0, NE); bx(d, U(SH.uMid), yc, 0.7, 0.5, SH.houseH - 0.27, SH.houseH - 0.25);
      mt(d, 0xbfc5ca, 0.4, 0.3, 0, 3);
      for (const q of [-1, 1]) bx(d, U(SH.uFront0 - 0.01), yc + q * (SH.doorW / 2 + 0.04), 0.02, 0.04, 0, SH.doorH + 0.08);
      bx(d, U(SH.uFront0 - 0.01), yc, 0.02, SH.doorW / 2 + 0.08, SH.doorH, SH.doorH + 0.08);
      sign(d, U(SH.uFront0 - 0.02), yc, 2.6, 't-', 'LIFT ↓', 0.05, undefined, undefined, R, undefined, LIFT_SIGN);
      cwPanel(d, U(SH.uFront0 - 0.02), yc + side * 0.95, 1.45, 't-');
    });
    lod(6, sP, (d) => { mt(d, 0xff7a1a, 0.5); bx(d, U(-9.6), yc, 0.2, 3.8, 0, 3.9); mt(d, 0xeef1f3, 0.5); bx(d, U(SH.uMid), yc, 1.3, 1.3, 0, SH.houseH); mt(d, 0xf4f6f7, 0.45); bx(d, U(-6.3), yc, 3.6, 3.9, 3.4, 3.55); });
    for (const q of [-1, 1]) ob(U(SH.uDoor), yc + q * 0.925, 0.15, 0.375, 3.3, R, 'portal');
    for (const y of [sy(23.6), sy(16.4)]) { obc(U(-9.6), y, 0.25, 3.6); obc(U(-3.2), y, 0.15, 3.4); }
    reserve(U(-11), U(18), Math.min(sy(15), sy(25)), Math.max(sy(15), sy(25)));
    far(U(-9.6), yc, 3.8, [3.5, 1.8, 0.6], 0.6); far(U(-6.3), yc, 3.3, [3.2, 3.0, 2.6], 0.8);
    // Note: Ring Deck exit plates ride on the canopy end beam, facing the climber (F1/F5: integrated, no standalone post); Operations is the named destination and the arrow is computed from the plate face and the route anchor.
    if (key === 'core' || key === 'medical') {
      lod(1, sP, (d) => {
        const bs = U(-9.37), viewer = { s: U(-9), y: yc }, glyph = signArrow('t+', bs, yc, 4.28, R, ROUTE_OPS, viewer);
        const route = [{ to: ROUTE_OPS.name, anchor: { s: ROUTE_OPS.s, y: ROUTE_OPS.y }, viewer, glyph }];
        const po = { depth: 0.05, site: 'exit-board', mount: 'beam', route };
        sign(d, bs, yc, 4.28, 't+', withArrow(glyph, 'OPERATIONS'), 0.06, 0xf4f6f7, 0x1b2127, R, ROUTE_COL.ops, po);
        sign(d, bs, yc, 4.88, 't+', 'SECTOR 1 · SPOKE A', 0.04, 0xf4f6f7, 0x1b2127, R, ROUTE_COL.ops, po);
        mt(d, 0x3d4247, 0.45, 0.6, 0, 2);
        // Note: G22.6: the two brackets run up behind both lines, so the upper SECTOR plate is carried too.
        // Note: the brackets stand on the board back (plate origin bs, board 5 + 50 mm deep), never through the board front.
        const bk = bs - (0.005 + po.depth + 0.05);
        for (const q of [-1, 1]) { bx(d, bk, yc + q * 1.4, 0.05, 0.03, 3.95, 4.88 + 0.04 * 5.5); supportAdd({ owner: 'exit-board:' + key, s: bk, y: yc + q * 1.4, base: R, h0: 3.95, h1: 4.88 + 0.04 * 5.5, hw: 0.03, hd: 0.05, kind: 'bracket' }); }
      });
    }
    BASE = B0;
    // Note: shaft record for 61-level-lifts and the routes: arcs are unwrapped (sP + u), the door faces -s; stand points are where a walker waits for the doors.
    shafts[key] = { key, sP, side, yc, rhoDeck: R, rhoLevel: FR, ride: FR - R, uDoor: SH.uDoor, uCarDoor: SH.uCarDoor, uCab: SH.uCab, cabHalf: SH.cabHalf, doorW: SH.doorW, doorH: SH.doorH, houseH: SH.houseH, sDoor: sP + SH.uDoor, sCab: sP + SH.uCab, door: { dir: -1 },
      stand: { deck: { s: sP + 13.58, y: yc, rho: R }, level: { s: sP + 13.3, y: yc, rho: FR } }, cab: { s: sP + SH.uCab, y: yc }, button: { u: SH.uFront0 - 0.02, d: -side * 0.92, h: 1.15 } };
  }
  // Note: a whole lower level: slab, portal, wing plan (water-panel outer walls), one static mesh drawn only nearby.
  const levelMeshes = [];
  function level(key, rooms, o = {}) {
    const L = LEVELS[key], mb = new H.MeshBuilder(16384);
    BASE = FR; PAL = palOfS(L.sP);
    const s0 = L.sP + L.u0, s1 = L.sP + L.u1;
    slab(mb, s0, s1, -15, 15);
    lvlRects.push({ s0, s1, y0: -15, y1: 15, ceil: true, label: L.label });
    portal(mb, key, L.sP, L.side, o.sign || L.label.toUpperCase() + ' ↓');
    const W = wing(Object.assign({ mb, key, s: L.sP, u0: L.u0, u1: L.u1, side: L.side, D: 30, hall: [12.5, 17.5], entry: 10.5, label: L.label, plate: L.plate, rooms }, o));
    if (o.extra) o.extra(mb, W);
    flushGlass();
    wingInfo[key] = infoOf(W, { deck: false, side: L.side, sP: L.sP });
    levelMeshes.push({ mb, key });
    BASE = R; PAL = null;
    return W;
  }

  // ------------------------------------------------------------------ prop kit bridge (35-props, 36-screens): kit geometry when present, the old boxes otherwise
  // Note: merged kit props go to 40 m bucket builders (maxDist 70; displays 100 so H.screens quads, drawn to 80 m, never outlive their bodies); fixed kinds are instanced per bucket.
  // Note: set at init (35-props / 36-screens load after this file).
  let KIT = false;
  let THEME = 'lobby', ROOM = '', WROOM = '';
  const kitMBs = new Map(), kitInst = new Map(), kitFars = new Map();
  const SMALL_KIT = new Set(['cup', 'plate', 'tray', 'bin']);
  const faceVec = (face, pos) => (Array.isArray(face) ? face : face === 'y+' ? [0, 1, 0] : face === 'y-' ? [0, -1, 0] : face === 't-' ? v3.negate([0, 0, 0], geo.tangent(pos)) : geo.tangent(pos));
  function kFrame(s, y, h, face, base) { const pos = geo.cyl(wrapS(s) / R, y, (base === undefined ? BASE : base) - h); return { pos, up: geo.up(pos), Y: faceVec(face, pos) }; }
  const bucketOf = (s, base) => Math.floor(wrapS(s) / 40) + ((base === undefined ? BASE : base) === R ? 'd' : 'l');
  function kitMB(s, base, disp) {
    const k = bucketOf(s, base) + (disp ? 'D' : '');
    let mb = kitMBs.get(k);
    if (!mb) { mb = new H.MeshBuilder(8192); mt(mb, 0xffffff); mb.bucket = k; mb.disp = !!disp; kitMBs.set(k, mb); }
    return mb;
  }
  // Note: far stand-ins (70-320 m) for kit props out in the open hall; they share the LOD item of the bucket's near builder.
  function kitFar(s) { const k = bucketOf(s, R); let mb = kitFars.get(k); if (!mb) { mb = new H.MeshBuilder(2048); kitFars.set(k, mb); } return mb; }
  function kitAdd(kind, s, y, h, face, opts, base) { return kitGeo(kind, kitMB(s, base, H.props.SCREEN_KINDS.has(kind)), kFrame(s, y, h, face, base), opts || {}); }
  // Note: H.props.add with a per-(kind, opts) geometry cache: the prop is built once at the origin, then copied with the frame transform (boot time).
  const kitCache = new Map(), _km = new Float32Array(16);
  let kitCalls = 0;
  function kitGeo(kind, mb, frame, opts) {
    kitCalls++;
    if (!mb._ensure || !mb.f32) return H.props.add(kind, mb, frame, opts);
    const key = kind + '|' + JSON.stringify(opts) + '|' + (mb.matb[3] & 3);
    let g = kitCache.get(key);
    if (!g) {
      const sb = new H.MeshBuilder(2048);
      sb.setState(mb.getState());
      const r = H.props.add(kind, sb, { pos: [0, 0, 0], up: [0, 1, 0], Y: [0, 0, 1] }, opts);
      if (!r) return null;
      for (const hd of r.handles || []) hd.remove();
      g = { f32: sb.f32.slice(0, sb.nv * 8), u8: sb.u8.slice(0, sb.nv * 32), idx: sb.idx.slice(0, sb.ni), nv: sb.nv, ni: sb.ni, r };
      kitCache.set(key, g);
    }
    const M = H.props.frameMatrix(frame, _km), v0 = mb.nv, i0 = mb.ni;
    mb._ensure(g.nv, g.ni);
    const f = mb.f32, u = mb.u8, src = g.f32;
    for (let i = 0; i < g.nv; i++) {
      const o = i * 8, x = src[o], y = src[o + 1], z = src[o + 2], nx = src[o + 3], ny = src[o + 4], nz = src[o + 5], d = (v0 + i) * 8;
      f[d] = M[0] * x + M[4] * y + M[8] * z + M[12]; f[d + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; f[d + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
      f[d + 3] = M[0] * nx + M[4] * ny + M[8] * nz; f[d + 4] = M[1] * nx + M[5] * ny + M[9] * nz; f[d + 5] = M[2] * nx + M[6] * ny + M[10] * nz;
    }
    for (let i = 0; i < g.nv; i++) u.set(g.u8.subarray(i * 32 + 24, i * 32 + 32), (v0 + i) * 32 + 24);
    for (let i = 0; i < g.ni; i++) mb.idx[i0 + i] = g.idx[i] + v0;
    mb.nv += g.nv; mb.ni += g.ni;
    const tp = (p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
    const td = (p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2], M[1] * p[0] + M[5] * p[1] + M[9] * p[2], M[2] * p[0] + M[6] * p[1] + M[10] * p[2]];
    const screens = g.r.screens.map((q) => ({ pos: tp(q.pos), t: td(q.t), up: td(q.up), Y: td(q.Y), w: q.w, h: q.h }));
    const handles = [];
    if (opts.area && H.screens) screens.forEach((q, i) => { const hd = H.screens.register(Object.assign({ area: opts.area, layout: opts.layout === undefined ? undefined : opts.layout + i }, q)); if (hd) handles.push(hd); });
    return { kind, hw: g.r.hw, hd: g.r.hd, h: g.r.h, screens, handles };
  }
  function kitPut(kind, s, y, h, face, opts = {}, base) {
    const key = kind + '|' + (opts.color === undefined ? '' : opts.color) + '|' + (opts.area || '') + '|' + (opts.layout === undefined ? '' : opts.layout) + '|' + bucketOf(s, base);
    let b = kitInst.get(key);
    if (!b) { b = { kind, opts, frames: [] }; kitInst.set(key, b); }
    b.frames.push(kFrame(s, y, h, face, base));
  }
  // Note: V-059: a culling sphere must hold every LOD of its item (guided-render-bounds-check.cjs), so it is the union of the near and far spheres.
  function unionBounds(a, b) {
    const d = Math.hypot(b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]);
    if (d + b.r <= a.r) return a;
    if (d + a.r <= b.r) return b;
    const r = (d + a.r + b.r) / 2, t = (r - a.r) / d;
    return { c: [0, 1, 2].map((i) => a.c[i] + (b.c[i] - a.c[i]) * t), r: r + 1e-3 };
  }
  function flushKit() {
    if (!KIT) return;
    for (const [k, mb] of kitMBs) {
      if (!mb.indexCount) continue;
      const near = mb.upload(), fm = !mb.disp && kitFars.get(k);
      const far = fm && fm.indexCount ? fm.upload() : null;
      if (far) kitFars.delete(k);
      H.render.addStatic({ castShadow: false, bounds: far ? unionBounds(near.bounds, far.bounds) : near.bounds, lods: far ? [{ mesh: near, maxDist: 70 }, { mesh: far, maxDist: 320 }] : [{ mesh: near, maxDist: mb.disp ? 100 : 70 }] });
    }
    for (const fm of kitFars.values()) if (fm.indexCount) { const m = fm.upload(); H.render.addStatic({ castShadow: false, bounds: m.bounds, lods: [{ mesh: m, maxDist: 320 }] }); }
    for (const b of kitInst.values()) H.props.addInstances(b.kind, b.frames, Object.assign({ castShadow: false, maxDist: SMALL_KIT.has(b.kind) ? 40 : H.props.SCREEN_KINDS.has(b.kind) ? 100 : 70 }, b.opts));
    kitMBs.clear(); kitInst.clear(); kitFars.clear();
  }
  // Note: layout index by name (props.add adds the screen index to opts.layout, so names cannot be passed through).
  const layoutIdx = (area, name) => (H.screens && H.screens.layouts ? Math.max(0, H.screens.layouts(area).findIndex((l) => l.name === name)) : 0);
  // Note: screen content area per wing and room (H.screens areas).
  const WING_THEME = { ops: 'ops', commons: 'lobby', science: 'labs', observatory: 'labs', growA: 'crops', growB: 'crops', crops: 'crops', aqua: 'crops', mh1: 'power', mh2: 'power', pwr: 'power', switch: 'power',
    eclss: 'lifesupport', water: 'lifesupport', fab: 'fab', hull: 'fab', core: 'haven', medical: 'medical', containment: 'containment', havenD: 'haven', spares: 'fab' };
  // Note: rooms whose research role wants one specific layout first (wing key/room label -> layout name of the room's area).
  const ROOM_LAYOUT = { 'water/WATER QUALITY LAB': ['water', 'humidity'], 'medical/OPERATING ROOM': ['vitals'], 'medical/UV-B BOOTH · STAFF': ['roster', 'dosimetry'], 'medical/CLINICAL LAB': ['pharmacy', 'dosimetry'], 'commons/MESS': ['notices', 'directory'], 'aqua/OFFICE': ['aquaponics', 'harvest'], 'growA/NUTRIENT MIXING': ['nutrient'], 'growB/NUTRIENT MIXING': ['nutrient'], 'hull/LOCK CONTROL': ['schematic', 'comms'] };
  const rlCount = {};
  const scrOpts = (o) => { const l = ROOM_LAYOUT[WROOM]; if (l && H.screens) { const k = rlCount[WROOM] = (rlCount[WROOM] || 0) + 1; o.layout = layoutIdx(THEME, l[(k - 1) % l.length]); } return o; };
  function roomTheme(label, wingTheme) {
    const l = label || '';
    if (/ALT OPS|OPERATIONS|BRIEFING|WATCH|COMMS|FLIGHT|TELEOP|LOCK CONTROL/.test(l)) return /TELEOP/.test(l) ? 'labs' : 'ops';
    if (/SERVER|COMPUTER|DATA HALL|FUEL CELL|SWITCH|SUBSTATION|POWER|BATTER|GEN · LOAD/.test(l)) return 'power';
    if (/MED|CLINIC|WARD|ISOLATION|PHARM|DENTAL|X-RAY|PHYSIO|MORGUE|COUNSEL|OPERATING/.test(l)) return 'medical';
    if (/QUARANTINE|GLOVEBOX|MICROBIO|STEP|SUIT-UP|AUTOCLAVE/.test(l)) return 'containment';
    if (/ECLSS|ATMOSPHERE|OXYGEN|CO2|TRACE|WATER|BRINE|AIR/.test(l)) return 'lifesupport';
    if (/LAB|MICROSCOP|SAMPLE|INSTRUMENT|OBSERV|TELESCOPE/.test(l)) return 'labs';
    if (/GROW|CROP|SEED|AQUA|LED CONTROL|NUTRIENT|HARVEST|ETHYLENE|INSECT/.test(l)) return 'crops';
    if (/PRINT|FAB|CNC|ELECTRONIC|WORKSHOP|SPARES|LAMINAT|TOOL/.test(l)) return 'fab';
    if (/SHELTER|HAVEN|CABIN|FAMILY|LEARNING/.test(l)) return 'haven';
    return wingTheme || 'lobby';
  }

  // ------------------------------------------------------------------ X28 seats: E on a bench, chair or ledge sits down (camera lowers, slow idle drift); any move stands up
  // Note: seat = {pos (floor point under the seat centre), Y (facing), h (seat height), w (half width along the seat), stand (feet point in front)}.
  const seatList = [], seatByChunk = new Map();
  function addSeat(s, y, h, face, o = {}, base) {
    const b = base === undefined ? BASE : base, pos = geo.cyl(wrapS(s) / R, y, b - (o.floor || 0)), Y = faceVec(face, pos), up = geo.up(pos);
    const f = o.front === undefined ? 0.75 : o.front;
    const st = [pos[0] + Y[0] * f, pos[1] + Y[1] * f, pos[2] + Y[2] * f];
    const q = { pos, Y: v3.normalize([0, 0, 0], [Y[0], Y[1], Y[2]]), up, h, w: o.w || 0.25, stand: st, both: !!o.both, any: !!o.any, front: f, label: o.label || 'Sit', id: seatList.length, s: wrapS(s), y, rho: Math.hypot(pos[0], pos[2]) };
    seatList.push(q);
    const c = geo.chunkOf(wrapS(s) / R);
    if (!seatByChunk.has(c)) seatByChunk.set(c, []);
    seatByChunk.get(c).push(q);
    return q;
  }
  // ------------------------------------------------------------------ furniture helpers (L0, world s/y, on BASE)
  // Note: long tables are modular (tops of <= 2 m side by side), so the kit table's corner legs stay plausible.
  function table(mb, s, y, hs, hy, h = 0.75, col = 0xe8ebee, base, face = 'y+') {
    if (KIT) {
      const n = Math.max(1, Math.ceil((hs * 2) / 2.0 - 1e-6)), w = (hs * 2) / n;
      for (let q = 0; q < n; q++) kitAdd('table', s - hs + w * (q + 0.5), y, 0, face, { w, d: hy * 2, h, color: col }, base);
      return;
    }
    mt(mb, col, 0.4, 0, 0, 0); bx(mb, s, y, hs, hy, h - 0.04, h, base);
    mt(mb, 0x6a7178, 0.4, 0.8, 0, 2);
    for (const a of [-1, 1]) for (const b of [-1, 1]) cy(mb, s + a * (hs - 0.08), y + b * (hy - 0.08), 0.025, 0, h - 0.04, 6, base);
  }
  // Note: face = where the seat opening looks (toward the table or desk); every chair is also a seat (X28).
  function chair(mb, s, y, col = 0x3f6e9a, base, face = 'y+', floor = 0) {
    addSeat(s, y, 0.47, face, { floor, front: 0.72, any: true }, base);
    if (KIT) { kitPut('chair', s, y, floor, face, { color: col }, base); return; }
    mt(mb, col, 0.5); bx(mb, s, y, 0.22, 0.22, floor + 0.42, floor + 0.47, base);
    mt(mb, 0x6a7178, 0.4, 0.8); cy(mb, s, y, 0.03, floor, floor + 0.42, 6, base);
  }
  function mug(mb, s, y, h, col = 0xf4f6f7, base) {
    if (KIT) { kitPut('cup', s, y, h, 'y+', { color: col }, base); return; }
    mt(mb, col, 0.35); cy(mb, s, y, 0.045, h, h + 0.1, 10, base);
  }
  // Note: desk-top monitor standing on a surface at height top, screen facing face; area = current THEME.
  function monitor(mb, s, y, top, face, w = 0.53) {
    if (KIT) { if (Math.abs(w - 0.53) < 0.01) kitPut('monitor', s, y, top, face, scrOpts({ area: THEME })); else kitAdd('monitor', s, y, top, face, scrOpts({ w, area: THEME })); return; }
    screen(mb, s, y, top + 0.37, w / 2 + 0.03, w * 0.3, face, 0x8fd6ff, 0.3);
  }
  // Note: wall display whose VESA plate sits on the wall face at (s, y), centre height hc; floor = cable duct down to the floor.
  function wallScreen(mb, s, y, hc, w, hh, face, duct) {
    if (KIT) { kitAdd('monitorWall', s, y, hc, face, scrOpts({ w, h: hh, area: THEME, floor: duct ? hc : 0 })); return; }
    const off = 0.05, ds = face === 't+' ? off : face === 't-' ? -off : 0, dy = face === 'y+' ? off : face === 'y-' ? -off : 0;
    screen(mb, s + ds, y + dy, hc, w / 2, hh / 2, face, 0x8fd6ff, 0.3);
  }
  function screen(mb, s, y, h, hs, hh, face, col = 0x9fd8ff, e = 0.35) {
    const M = plateM(s, y, h, face);
    mb.pushTransform(M);
    mt(mb, 0x1b1d20, 0.4); mb.box([0, 0, -0.03], [hs + 0.03, hh + 0.03, 0.025]);
    mt(mb, col, 0.2, 0, e, 45); mb.box([0, 0, 0], [hs, hh, 0.006]);
    mb.popTransform();
  }
  function shelf(mb, s, y, hs, hy, h, levels, fill, face = 'y+') {
    if (KIT) {
      const n = Math.max(1, Math.ceil((hs * 2) / 1.8 - 1e-6)), w = (hs * 2) / n;
      for (let q = 0; q < n; q++) kitAdd('shelf', s - hs + w * (q + 0.5), y, 0, face, { w: w - 0.02, d: hy * 2, h, fill: !!fill, seed: q + Math.floor(H.hash(Math.floor(s * 7)) * 4) });
      return;
    }
    mt(mb, 0x8d949b, 0.45, 0.6, 0, 2);
    for (const a of [-1, 1]) for (const b of [-1, 1]) bx(mb, s + a * hs, y + b * hy, 0.025, 0.025, 0, h);
    for (let l = 0; l < levels; l++) {
      const hh = 0.1 + (l * (h - 0.2)) / (levels - 1);
      mt(mb, 0x8d949b, 0.45, 0.6, 0, 2); bx(mb, s, y, hs, hy, hh - 0.02, hh);
      if (fill && l < levels - 1) fill(mb, s, y, hs, hy, hh, l);
    }
  }
  const binFill = (cols) => (mb, s, y, hs, hy, hh, l) => {
    const n = Math.floor(hs * 2 / 0.5);
    for (let k = 0; k < n; k++) {
      if (H.hash(Math.floor(s * 7) + k * 13 + l * 101) < 0.15) continue;
      mt(mb, cols[(k + l) % cols.length], 0.5, 0.1);
      bx(mb, s - hs + 0.25 + k * 0.5, y, 0.21, hy * 0.85, hh, hh + 0.26);
    }
  };
  // Note: equipment cabinet run (0.82 m pitch); server rooms get instanced kit racks, the rest kit cabinets with a blinking status strip (ring pattern 49 stays in the merged L0).
  const isServerRoom = () => /SERVER|COMPUTER|DATA HALL/.test(ROOM);
  function cabinets(mb, s, y, n, face, h = 2.1) {
    for (let k = 0; k < n; k++) {
      const ss = s + (k - (n - 1) / 2) * 0.82;
      if (KIT) {
        kitAdd('storage', ss, y, 0, face, { w: 0.8, d: 0.6, h, color: 0xc9ced3 });
        const M = plateM(ss, y + (face === 'y+' ? 0.3195 : face === 'y-' ? -0.3195 : 0), h * 0.86, face);
        mb.pushTransform(M); mt(mb, 0x24282c, 0.4, 0, 0, 49); mb.box([0, 0, 0.0015], [0.22, 0.05, 0.0015]); mb.popTransform();
        continue;
      }
      mt(mb, 0x3a3f45, 0.45, 0.4, 0, 3); bx(mb, ss, y, 0.4, 0.3, 0, h);
      const M = plateM(ss, y + (face === 'y+' ? 0.301 : -0.301), h * 0.55, face);
      mb.pushTransform(M); mt(mb, 0x24282c, 0.4, 0, 0, 49); mb.box([0, 0, 0], [0.32, h * 0.38, 0.004]); mb.popTransform();
    }
  }
  function insulatedPipe(s0, s1, y, h, r, band) {
    for (let s = s0; s < s1 - 0.01; s += 12) {
      const l = Math.min(12, s1 - s);
      lod(3, s + l / 2, (mb, L) => {
        mt(mb, 0xe9ecee, 0.6, 0, 0, 0); hc(mb, s + l / 2, y, h, r, l, 's', L ? 6 : 14);
        if (!L) { mt(mb, band, 0.5); hc(mb, s + l / 2, y, h, r + 0.015, 0.5, 's', 14); mt(mb, 0x4a5058, 0.5, 0.6); bx(mb, s + 0.3, y, 0.1, r + 0.1, 0, h - r); }
      });
    }
  }
  // Note: room fills; rm from wing(): s0 s1 sc hs yc hd depth at(t) (t metres into the room from the hallway wall) face (toward the hallway) inw.
  const faceInOf = (rm) => (rm.inw > 0 ? 'y+' : 'y-');
  // Note: F4 service bay: a room flagged svc keeps 6 m on its door axis free of workstation furniture, so the console can stand in view of the doorway.
  const bayOf = (rm) => (rm.svc && rm.door !== null && rm.door !== undefined ? rm.S(rm.door) : null);
  const bayHalf = (rm) => (rm.svc === true ? 3.0 : rm.svc || 3.0);
  function fDesks(mb, rm, n, t, col = 0xe9ecee) {
    t = t === undefined ? rm.depth - 0.9 : t;
    // Note: a room with an archway keeps its desk row 1.9 m clear of both partitions, so the 0.42 m capsule has a lane (A30 arch clearance).
    const lead = rm.arch ? 1.9 : 0.7, y = rm.at(t), w = (rm.hs * 2 - 2 * lead) / n, bay = bayOf(rm);
    for (let q = 0; q < n; q++) {
      const s = rm.s0 + lead + (q + 0.5) * w, hw = Math.min(0.8, w / 2 - 0.1);
      if (bay !== null && Math.abs(s - bay) < bayHalf(rm) + hw) continue;
      if (KIT) { kitAdd('desk', s, y, 0, rm.face, { w: hw * 2, d: 0.8, h: 0.75, color: col }); monitor(mb, s, y + rm.inw * 0.17, 0.75, rm.face); }
      else { table(mb, s, y, hw, 0.4, 0.75, col); screen(mb, s, y - rm.inw * 0.2, 1.12, 0.3, 0.19, rm.face, 0x8fd6ff, 0.3); }
      chair(mb, s, y - rm.inw * 0.85, 0x39434e, undefined, faceInOf(rm));
      if (q % 2 === 0) mug(mb, s + Math.min(0.45, hw - 0.12), y - rm.inw * 0.05, 0.75);
    }
    if (bay === null) ob(rm.sc, y, rm.hs - lead + 0.1, 0.45, 0.9);
    else for (const [a, b] of [[rm.s0 + lead, bay - bayHalf(rm)], [bay + bayHalf(rm), rm.s1 - lead]]) if (b - a > 0.5) ob((a + b) / 2, y, (b - a) / 2, 0.45, 0.9);
  }
  function fShelves(mb, rm, rows, cols, h = 2.2, t0 = 1.6) {
    for (let k = 0; k < rows; k++) {
      const t = rows === 1 ? rm.depth - 0.5 : t0 + ((rm.depth - t0 - 0.6) * k) / (rows - 1), y = rm.at(Math.min(rm.depth - 0.45, t));
      shelf(mb, rm.sc, y, rm.hs - 1.2, 0.3, h, 5, binFill(cols), rm.face);
      ob(rm.sc, y, rm.hs - 1.1, 0.4, h);
    }
  }
  function fCabs(mb, rm, rows, h = 2.1, t0 = 1.8) {
    const srv = KIT && isServerRoom(), pitch = srv ? 0.62 : 0.82, n = Math.max(1, Math.floor((rm.hs * 2 - 1.6) / pitch)), sc = rm.sc;
    // Note: 1 m deep kit racks start 1.75 m in from the door wall so the entry stays open.
    if (srv) t0 = Math.max(t0, 2.3);
    const hasDoor = rm.door !== null && rm.door !== undefined && rm.S, cut = bayOf(rm) !== null ? [bayOf(rm), bayHalf(rm)] : hasDoor ? [rm.S(rm.door), (rm.dw || (rm.slide ? 1.8 : 1.2)) / 2 + 0.3] : null;
    for (let k = 0; k < rows; k++) {
      // Note: kit racks are 1 m deep, so their rows keep 0.55 m clear of the back wall.
      const t = rows === 1 ? rm.depth - (srv ? 0.7 : 0.5) : t0 + ((rm.depth - t0 - (srv ? 0.7 : 0.5)) * k) / (rows - 1), y = rm.at(t);
      if (srv) { for (let q = 0; q < n; q++) kitPut('serverRack', sc + (q - (n - 1) / 2) * pitch, y, 0, rm.face, {}); ob(sc, y, n * pitch / 2 + 0.05, 0.55, 2.2); }
      else if (cut === null || (bayOf(rm) === null && t >= rm.depth / 2)) { cabinets(mb, sc, y, n, rm.face, h); ob(sc, y, n * 0.41 + 0.05, 0.35, h); }
      else {
        // Note: the row is cut by the service bay (6 m, SWITCHGEAR 8.8 m) on the door axis: a cabinet group on each side.
        // Note: E-032: without a bay, a row in the front half of the room still leaves the doorway open (door width + 0.6 m), so the entry and the inside door plate stay in view from the room.
        const W = n * 0.82, L = sc - W / 2, R = sc + W / 2;
        for (const [a, b] of [[L, Math.min(R, cut[0] - cut[1])], [Math.max(L, cut[0] + cut[1]), R]]) {
          const m = Math.floor((b - a) / 0.82);
          if (m >= 1) { cabinets(mb, (a + b) / 2, y, m, rm.face, h); ob((a + b) / 2, y, m * 0.41 + 0.05, 0.35, h); }
        }
      }
    }
  }
  function fLockers(mb, rm, n, t) {
    const y = rm.at(t === undefined ? rm.depth - (KIT ? 0.45 : 0.35) : t);
    if (KIT) {
      const m = Math.max(1, Math.floor((n * 0.64) / 0.42));
      for (let k = 0; k < m; k++) kitPut('locker', rm.sc + (k - (m - 1) / 2) * 0.42, y, 0, rm.face, { color: k % 3 === 1 ? 0x5d7288 : 0x6f8499 });
      ob(rm.sc, y, m * 0.21 + 0.05, 0.3, 2);
      return;
    }
    for (let k = 0; k < n; k++) {
      const s = rm.sc + (k - (n - 1) / 2) * 0.64;
      mt(mb, k % 3 === 1 ? 0x5d7288 : 0x6f8499, 0.45, 0.4, 0, 3); bx(mb, s, y, 0.3, 0.26, 0.08, 1.95);
      mt(mb, 0x2a2e33, 0.5); for (let v = 0; v < 3; v++) bx(mb, s, y - rm.inw * 0.265, 0.18, 0.006, 1.6 + v * 0.06, 1.62 + v * 0.06);
    }
    ob(rm.sc, y, n * 0.32 + 0.05, 0.3, 2);
  }
  // Note: hospital bed (frame, rails, rounded mattress, pillow, blanket) with a bedside cabinet carrying a vitals monitor.
  function fBeds(mb, rm, n, t = 2.2) {
    for (let k = 0; k < n; k++) {
      const s = rm.s0 + ((k + 0.5) * rm.hs * 2) / n, y = rm.at(rm.depth - t);
      if (KIT) {
        const kb = kitMB(s), RB = H.props.roundedBox, hd = rm.inw;
        kb.pushTransform(F(s, y, 0));
        // Note: local frame X = +t, Y = up, Z = -Y; the head end lies toward the wall (+inw).
        const zH = -hd * 0.95, zF = hd * 0.95;
        RB(kb, [0, 0.36, 0], null, [0.94, 0.08, 1.96], 0.02, 0xc9ced3, [0.6, 0, 2], 0);
        for (const [x, z] of [[-0.42, -0.9], [0.42, -0.9], [-0.42, 0.9], [0.42, 0.9]]) RB(kb, [x, 0.17, z], null, [0.05, 0.34, 0.05], 0.01, 0x8d949b, [0.7, 0, 2], 0);
        RB(kb, [0, 0.49, 0], null, [0.88, 0.18, 1.9], 0.06, 0xf1f3f4, [0, 0, 0], 1);
        RB(kb, [0, 0.585, hd * 0.2], null, [0.9, 0.03, 1.2], 0.012, 0x6fb7c9, [0, 0, 0], 1);
        RB(kb, [0, 0.62, zH * 0.8], null, [0.56, 0.1, 0.34], 0.045, 0xffffff, [0, 0, 0], 1);
        RB(kb, [0, 0.62, zH], null, [0.96, 0.62, 0.05], 0.02, 0xdfe3e6, [0, 0, 0], 1);
        RB(kb, [0, 0.52, zF], null, [0.96, 0.34, 0.05], 0.02, 0xdfe3e6, [0, 0, 0], 1);
        for (const x of [-0.47, 0.47]) RB(kb, [x, 0.66, hd * 0.1], null, [0.03, 0.16, 1.0], 0.012, 0xc9ced3, [0.6, 0, 2], 0);
        kb.popTransform();
        kitAdd('cabinet', s + 0.8, y + rm.inw * 0.6, 0, rm.face, { w: 0.45, d: 0.45, h: 0.8 });
        kitAdd('monitor', s + 0.8, y + rm.inw * 0.66, 0.8, rm.face, { w: 0.38, area: 'medical', layout: layoutIdx('medical', 'vitals') });
        ob(s, y, 0.55, 1.05, 0.8); ob(s + 0.8, y + rm.inw * 0.6, 0.25, 0.25, 1.2);
        continue;
      }
      mt(mb, 0xdfe3e6, 0.5); bx(mb, s, y, 0.5, 1.0, 0.2, 0.6); mt(mb, 0xf4f6f7, 0.8); bx(mb, s, y, 0.45, 0.95, 0.6, 0.7);
      mt(mb, 0x6fb7c9, 0.8); bx(mb, s, y - rm.inw * 0.3, 0.46, 0.6, 0.7, 0.74); mt(mb, 0xf4f6f7, 0.9); bx(mb, s, y + rm.inw * 0.75, 0.3, 0.18, 0.7, 0.8);
      screen(mb, s + 0.8, y + rm.inw * 0.6, 1.5, 0.22, 0.16, rm.face, 0x9fffc0, 0.3);
      ob(s, y, 0.55, 1.05, 0.8);
    }
  }
  // Note: backless bench run (kit modules of <= 2 m); every module is a two-sided seat.
  function fBench(mb, rm, t, len, col = 0x8d949b) {
    const y = rm.at(t);
    if (KIT) {
      const n = Math.max(1, Math.ceil(len / 2.0 - 1e-6)), w = len / n;
      for (let q = 0; q < n; q++) { const s = rm.sc - len / 2 + w * (q + 0.5); kitAdd('bench', s, y, 0, rm.face, { w: w - 0.03, d: 0.5, h: 0.47, color: col }); addSeat(s, y, 0.47, rm.face, { w: w / 2 - 0.2, both: true, front: 0.65 }); }
    } else {
      mt(mb, col, 0.45, 0.5, 0, 2); bxs(mb, rm.sc - len / 2, rm.sc + len / 2, y, 0.25, 0.42, 0.47);
      mt(mb, 0x3d4247, 0.5, 0.7); for (const e of [-len / 2 + 0.2, len / 2 - 0.2]) bx(mb, rm.sc + e, y, 0.04, 0.2, 0, 0.42);
    }
    ob(rm.sc, y, len / 2, 0.3, 0.5);
  }
  function fLabBench(mb, rm) {
    for (const t of [3.2, 7.2]) {
      if (t > rm.depth - 1.2) continue;
      const y = rm.at(t), len = rm.hs - 2.2;
      mt(mb, 0xe9ecee, 0.4); bxs(mb, rm.sc - len, rm.sc + len, y, 0.45, 0, 0.9);
      mt(mb, 0x3a3f45, 0.3); bxs(mb, rm.sc - len, rm.sc + len, y, 0.47, 0.9, 0.93);
      for (let q = 0, n = Math.floor(len / 1.1); q < n; q++) {
        const ss = rm.sc - len + 1.1 + q * 2.2, kind = (q + Math.round(t)) % 4;
        if (ss > rm.sc + len - 0.4) break;
        if (kind === 0) { mt(mb, 0xf4f6f7, 0.4); bx(mb, ss, y, 0.25, 0.2, 0.93, 1.3); mt(mb, 0x1b1d20, 0.4); cy(mb, ss, y - rm.inw * 0.1, 0.04, 1.3, 1.5, 8); }
        else if (kind === 1) { for (let v = 0; v < 4; v++) { mt(mb, 0x6ff0ff, 0.2, 0, 0.5); cy(mb, ss - 0.3 + v * 0.2, y, 0.05, 0.93, 1.17, 8); } }
        else if (kind === 2) monitor(mb, ss, y + rm.inw * 0.15, 0.93, rm.face);
        else { mt(mb, 0xdfe3e6, 0.4); cy(mb, ss, y, 0.22, 0.93, 1.25, 14); mug(mb, ss + 0.5, y, 0.93); }
      }
      ob(rm.sc, y, len + 0.1, 0.55, 1.0);
    }
    mt(mb, 0xe9ecee, 0.4); bx(mb, rm.s1 - 1.6, rm.at(rm.depth - 0.7), 1.1, 0.6, 0, 2.4);
    mt(mb, 0x9fefff, 0.2, 0, 0.25); bx(mb, rm.s1 - 1.6, rm.at(rm.depth - 1.32), 0.95, 0.02, 1.0, 1.9);
    ob(rm.s1 - 1.6, rm.at(rm.depth - 0.7), 1.2, 0.7, 2.4);
  }
  // ------------------------------------------------------------------ spoke lobbies, directory map, shelters
  // Note: destination register (F2): [function, destination, address FUNCTION · SECTOR : LEVEL / FACILITY / ROOM / TERMINAL, entry via]; the directory board and tests read it through H.ringKit.REGISTER.
  const REGISTER = [
    ['ops', 'OPERATIONS CENTRE', 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPS CONSOLE'],
    ['comms', 'COMMS', 'COMMS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / COMMS / COMMS PROGRAMMING'],
    ['ops', 'FLIGHT DIRECTOR', 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / FLIGHT DIRECTOR / FLIGHT CONSOLE'],
    ['ops', 'SECTOR COMPUTERS', 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / SECTOR COMPUTERS / RECORD COPY'],
    ['thermal', 'THERMAL', 'THERMAL · SECTOR 4 : RING DECK / MACHINE HALL 1 / CONTROL ROOM 1 / THERMAL PROGRAMS · MANUALS'],
    ['power', 'POWER · SWITCHGEAR', 'POWER · SECTOR 4 : RING DECK / SWITCHGEAR & STORAGE / SWITCHGEAR / POWER PROGRAMS'],
    ['power', 'POWER CONDITIONING', 'POWER · SECTOR 4 : RING DECK / POWER CONDITIONING / POWER CONTROL / POWER MANUALS'],
    ['fab', 'FABRICATION · ROBOTICS', 'FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / FABRICATION HALL / ROBOTICS PROGRAMS · MANUALS'],
    ['stores', 'SPARES VAULT', 'STORES · SECTOR 6 : DECK −2 / SPARES VAULT / RECEIVING · RFID / STORES TERMINAL', 'SPARES VAULT · DECK −2 ↓'],
    ['stores', 'STORES OFFICE', 'STORES · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES TERMINAL'],
    ['fab', 'HULL ACCESS', 'FABRICATION BRANCH · SECTOR 6 : RING DECK / HULL ACCESS / LOCK CONTROL / DOCKING PROGRAMS'],
    ['science', 'OBSERVATORY', 'SCIENCE · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / SCIENCE PROGRAMS'],
    ['science', 'SCIENCE OFFICES', 'SCIENCE · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / LAB RECORDS'],
    ['garden', 'GROW HALL A', 'GARDEN · SECTOR 3 : RING DECK / GROW HALL A / LED CONTROL · SEEDLINGS / GARDEN PROGRAMS'],
    ['water', 'WATER RECOVERY', 'WATER · SECTOR 5 : RING DECK / WATER RECOVERY / PUMPS · FILTERS / WATER PROGRAMS'],
    ['water', 'LIFE SUPPORT', 'WATER BRANCH · SECTOR 5 : RING DECK / ECLSS-A / ATMOSPHERE CONTROL CENTRE / LIFE SUPPORT PROGRAMS'],
    ['medical', 'MEDICAL CENTRE', 'MEDICAL · HOME CORE LEVEL / MEDICAL CENTRE / COUNSELING / MEDICAL RECORDS', 'HOME CORE PORTAL · HOME CORE ↓'],
    ['ops', 'HAVEN A', 'HOME CORE LEVEL / HAVEN A / SHELTER COMMONS / SHELTER CONTROLS', 'HOME CORE · HAVEN A ↓'],
    ['ops', 'HAVEN D · ALT OPS', 'OPERATIONS BRANCH · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALT OPS CONSOLE', 'HAVEN D · ALT OPS ↓'],
    ['garden', 'GARDEN', 'GARDEN · SPOKE LIFT → GARDEN STOP → KIOSK EXIT → PATHS AND GREAT FOUNTAIN'],
  ];
  const hex6 = (c) => '#' + c.toString(16).padStart(6, '0');
  // Note: ring directory board: both colour layers (sector palette = surroundings, floor line = route) and the destination register; sized for a 2.4 m board (1024 x 725 px).
  function drawRingMap(k) {
    return (ctx, w, h, S) => {
      ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 10);
      ctx.fillStyle = S.ink; ctx.font = `300 38px ${S.sans}`; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      ctx.fillText('RING DECK · DIRECTORY', 24, 22);
      ctx.fillStyle = S.accent; ctx.font = `600 20px ${S.sans}`; ctx.textAlign = 'right';
      ctx.fillText('● YOU ARE HERE · SPOKE ' + C.SPOKE_LABELS[k], w - 24, 30);
      ctx.textAlign = 'left';
      ctx.fillStyle = S.dim; ctx.font = `14px ${S.mono}`; ctx.fillText('ENDURANCE · CREW 30 · 10.5 KM · FOLLOW THE FLOOR LINE, READ THE NAME AND ARROW', 24, 70);
      // Note: left column: ring schematic with the sector palettes, then the two legends.
      const cx = 150, cy0 = 190, r = 78;
      ctx.lineWidth = 22;
      for (let g = 0; g < 6; g++) {
        const a0 = -Math.PI / 2 + (g * TAU) / 6 + 0.05, a1 = a0 + TAU / 6 - 0.1;
        ctx.strokeStyle = hex6(SECTOR_PAL[g].dado); ctx.beginPath(); ctx.arc(cx, cy0, r, a0, a1); ctx.stroke();
        const am = (a0 + a1) / 2;
        ctx.fillStyle = S.ink; ctx.font = `600 13px ${S.sans}`; ctx.textAlign = 'center';
        ctx.fillText('S' + (g + 1), cx + Math.cos(am) * (r + 26), cy0 + Math.sin(am) * (r + 26) - 7);
      }
      for (let g = 0; g < 6; g++) {
        const a = -Math.PI / 2 + (g * TAU) / 6;
        ctx.fillStyle = g === k ? S.accent : S.ink; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cy0 + Math.sin(a) * r, g === k ? 12 : 9, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = `600 12px ${S.sans}`; ctx.fillText(C.SPOKE_LABELS[g], cx + Math.cos(a) * r, cy0 + Math.sin(a) * r - 6);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = S.ink; ctx.font = `600 14px ${S.sans}`; ctx.fillText('SECTOR COLOURS · THE SURROUNDINGS', 24, 296);
      ctx.font = `13px ${S.sans}`;
      for (let g = 0; g < 6; g++) { const y = 318 + g * 20; ctx.fillStyle = hex6(SECTOR_PAL[g].dado); ctx.fillRect(24, y, 30, 14); ctx.fillStyle = hex6(SECTOR_PAL[g].accent); ctx.fillRect(54, y, 8, 14); ctx.fillStyle = S.ink; ctx.fillText('SECTOR ' + (g + 1) + ' · ' + PROG_SHORT[g] + ' · ' + SECTOR_PAL[g].name, 72, y); }
      ctx.fillStyle = S.ink; ctx.font = `600 14px ${S.sans}`; ctx.fillText('FLOOR LINES · THE ROUTES', 24, 452);
      ctx.font = `13px ${S.sans}`;
      const FN = [['ops', 'OPERATIONS'], ['comms', 'COMMS'], ['thermal', 'THERMAL'], ['power', 'POWER'], ['fab', 'FABRICATION'], ['stores', 'STORES · SPARES'], ['science', 'SCIENCE'], ['garden', 'GARDEN'], ['water', 'WATER · LIFE SUPPORT'], ['medical', 'MEDICAL']];
      FN.forEach(([f, n], i) => { const y = 474 + i * 20; ctx.fillStyle = hex6(ROUTE_COL[f]); ctx.fillRect(24, y + 4, 44, 7); ctx.fillStyle = S.ink; ctx.fillText(n, 78, y); });
      ctx.fillStyle = S.dim; ctx.font = `12px ${S.mono}`; ctx.fillText('Branches keep their parent line.', 24, 682); ctx.fillText('Every line is labelled; colour is never needed.', 24, 698);
      // Note: right column: the destination register with both address and entry.
      ctx.fillStyle = S.ink; ctx.font = `600 14px ${S.sans}`; ctx.fillText('DESTINATIONS · FUNCTION · SECTOR : LEVEL / FACILITY / ROOM / TERMINAL', 330, 98);
      ctx.fillStyle = S.rule; ctx.fillRect(330, 120, w - 354, 1);
      let y = 128;
      for (const [f, name, addr, via] of REGISTER) {
        ctx.fillStyle = hex6(ROUTE_COL[f]); ctx.fillRect(330, y + 1, 8, via ? 40 : 28);
        ctx.fillStyle = S.ink; ctx.font = `600 14px ${S.sans}`; ctx.fillText(name, 348, y);
        // Note: the sector lies between its two spokes; the board names them so the lift to take is obvious.
        const sn = /SECTOR (\d)/.exec(addr);
        if (sn) { const q = +sn[1] - 1; ctx.textAlign = 'right'; ctx.fillStyle = S.accent; ctx.fillText('SPOKE ' + C.SPOKE_LABELS[q] + ' · ' + C.SPOKE_LABELS[(q + 1) % 6], w - 24, y); ctx.textAlign = 'left'; }
        ctx.fillStyle = S.dim; ctx.font = `12px ${S.sans}`; ctx.fillText(addr, 348, y + 16);
        if (via) { ctx.fillStyle = S.accent; ctx.font = `600 12px ${S.sans}`; ctx.fillText('ENTRY VIA ' + via, 348, y + 30); }
        y += via ? 46 : 33;
      }
    };
  }
  const hatches = [];
  function shelterHatch(s, y) {
    hatches.push([wrapS(s), y]);
    lod(1, s, (mb) => {
      mb.pushTransform(F(s, y));
      mt(mb, 0x9aa3ab, 0.4, 0.7, 0, 2);
      mb.lathe([[1.25, 0], [1.25, 0.3], [1.05, 0.34], [1.0, 0.3]], 32);
      mt(mb, 0xe0b000, 0.5);
      mb.disc(1.02, 0.3, 32);
      mt(mb, 0x16181b, 0.6);
      for (let q = 0; q < 3; q++) mb.lathe([[0.85, 0.305], [0.24, 0.305]], 6, { phi0: (q * TAU) / 3 - Math.PI / 6, phiLen: Math.PI / 3 });
      mb.disc(0.16, 0.306, 16);
      mb.popTransform();
      mt(mb, 0x16181b, 0.7);
      floorTextLater(mb, 'SHELTER', s - 1.9, y, 0.004, 'floor+', 0.07, 1.3, BASE, [0, -0.3, -0.6, -0.9, -1.2, -1.5]);
    });
    lod(2, s, (mb) => { mt(mb, 0xe0b000, 0.5); cy(mb, s, y, 1.2, 0, 0.3, 12); });
  }
  // Note: tower cab well: the docked cab's gimbal hoop hangs 2.8 m below the deck, so the deck opens (r 4.12 plus hoop slots at +-Y) over a lined pit.
  const WELL_R = 4.12, WSLOT_HW = 0.22, WSLOT_R = 4.5, PIT_R = 4.6, PIT_D = 3.3, TP = 6;
  function towerPit(k) {
    const sT = k * SP, mb = chOf(sT).L0;
    pits.push({ s0: sT - TP, s1: sT + TP, y0: -TP, y1: TP, lod0: true, sc: sT, hole: C.CAB_R - 0.25 });
    // Note: the fill is planar through the square's corners, matching the neighbouring deck quads' straight edges.
    const cr = [[-TP, -TP], [TP, -TP], [-TP, TP], [TP, TP]].map(([x, y]) => geo.cyl(wrapS(sT + x) / R, y, R));
    const flat = (x, y) => {
      const u = (x + TP) / (2 * TP), v = (y + TP) / (2 * TP), o = [0, 0, 0];
      for (let q = 0; q < 3; q++) o[q] = (cr[0][q] * (1 - u) + cr[1][q] * u) * (1 - v) + (cr[2][q] * (1 - u) + cr[3][q] * u) * v;
      return o;
    };
    const dp = (x, y, d) => geo.cyl(wrapS(sT + x) / R, y, R + d);
    const da = Math.asin(WSLOT_HW / WELL_R), angs = [];
    for (let a = 0; a < 360; a += 5) angs.push((a * Math.PI) / 180);
    for (const c of [Math.PI / 2, 1.5 * Math.PI]) angs.push(c - da, c + da);
    angs.sort((a, b) => a - b);
    angs.push(angs[0] + TAU);
    const inSlot = (a0, a1) => { const m = (a0 + a1) / 2; return Math.abs(Math.sin(m)) > Math.cos(da) - 1e-6; };
    const rOut = (a) => TP / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    const rIn = (a, slot) => (slot ? WSLOT_R / Math.max(Math.abs(Math.sin(a)), 1e-3) : WELL_R);
    mt(mb, 0xffffff, 0.55, 0, 0, 40);
    for (let i = 0; i + 1 < angs.length; i++) {
      const a0 = angs[i], a1 = angs[i + 1], sl = inSlot(a0, a1), P = (a, r) => flat(Math.cos(a) * r, Math.sin(a) * r);
      mb.quad(P(a0, rIn(a0, sl)), P(a0, rOut(a0)), P(a1, rOut(a1)), P(a1, rIn(a1, sl)));
    }
    // Note: well rim (deck slab edge, 0.25 m) with yellow lip, slot cheeks, pit liner, floor with grating, buffers and two pit lamps.
    mt(mb, 0x5d646b, 0.6, 0.4, 0, 2);
    for (let i = 0; i + 1 < angs.length; i++) {
      const a0 = angs[i], a1 = angs[i + 1];
      if (inSlot(a0, a1)) continue;
      const Q = (a, d) => dp(Math.cos(a) * WELL_R, Math.sin(a) * WELL_R, d);
      mb.quad(Q(a1, 0), Q(a1, 0.25), Q(a0, 0.25), Q(a0, 0));
    }
    for (const sg of [1, -1]) {
      const y0 = sg * WELL_R * Math.cos(da), y1 = sg * WSLOT_R;
      for (const x of [-WSLOT_HW, WSLOT_HW]) {
        const A = dp(x, y0, 0), B = dp(x, y1, 0), Cc = dp(x, y1, 0.25), Dd = dp(x, y0, 0.25);
        if ((x > 0) === (sg > 0)) mb.quad(A, B, Cc, Dd); else mb.quad(A, Dd, Cc, B);
      }
      const E0 = dp(-WSLOT_HW, y1, 0), E1 = dp(WSLOT_HW, y1, 0), E2 = dp(WSLOT_HW, y1, 0.25), E3 = dp(-WSLOT_HW, y1, 0.25);
      if (sg > 0) mb.quad(E0, E3, E2, E1); else mb.quad(E0, E1, E2, E3);
    }
    mb.pushTransform(F(sT, 0, -0.25));
    mt(mb, 0x9aa1a8, 0.7, 0.3, 0, 3);
    mb.lathe([[PIT_R, 0], [WELL_R, 0]], 48, { flip: true });
    mb.lathe([[PIT_R, 0], [PIT_R, 0.25 - PIT_D]], 48);
    mb.popTransform();
    mb.pushTransform(F(sT, 0, -PIT_D));
    mt(mb, 0x9aa3ab, 0.6, 0.6, 0, 42);
    mb.disc(PIT_R, 0, 48);
    for (const x of [-1.6, 1.6]) {
      mt(mb, 0x2a2e33, 0.5, 0.6); mb.pushTransform(m4.fromTranslation(m4.create(), [x, 0, 0])); mb.cylinder(0.26, 0.12, 14);
      mt(mb, 0xe0b000, 0.45, 0.2, 0, 41); mb.cylinder(0.18, 0.42, 14, { y0: 0.12 });
      mt(mb, 0x16181b, 0.6); mb.cylinder(0.2, 0.06, 14, { y0: 0.54 }); mb.popTransform();
    }
    mb.popTransform();
    for (const a of [0, Math.PI]) {
      mt(mb, 0xfff0d8, 0.3, 0, 0.8);
      const x = Math.cos(a) * (PIT_R - 0.04);
      bx(mb, sT + x, 0, 0.03, 0.25, -1.3, -1.18);
    }
    mt(mb, 0xe0b000, 0.5);
    mb.pushTransform(F(sT, 0, 0.004));
    mb.lathe([[WELL_R + 0.12, 0], [WELL_R, 0]], 48);
    mb.popTransform();
  }
  function buildLobby(k) {
    const sT = k * SP, L = C.SPOKE_LABELS[k];
    THEME = 'lobby';
    lod(1, sT, (mb) => {
      mb.pushTransform(F(sT, 0));
      mt(mb, 0xc9ced3, 0.35, 0.8, 0, 2);
      for (const hh of [1.1, 0.55]) {
        const pts = [];
        for (let a = 28; a <= 332; a += 8) pts.push([Math.cos((a * Math.PI) / 180) * 10, hh, -Math.sin((a * Math.PI) / 180) * 10]);
        mb.tube(pts, hh > 1 ? 0.04 : 0.025, 6);
      }
      for (let a = 28; a <= 332; a += 19) {
        const c = Math.cos((a * Math.PI) / 180) * 10, sn = -Math.sin((a * Math.PI) / 180) * 10;
        mb.pushTransform(m4.fromTranslation(m4.create(), [c, 0, sn]));
        mb.cylinder(0.035, 1.1, 6);
        mb.popTransform();
      }
      mt(mb, 0x4a5058, 0.5, 0.6);
      mb.lathe([[7.3, 0], [7.3, 0.12], [7.0, 0.12]], 48);
      mb.popTransform();
      // Note: the rail collider follows the tube chords (circles every 6 degrees left 0.8 m gaps a capsule slipped through).
      for (let a = 28; a < 332; a += 8) {
        const a0 = (a * Math.PI) / 180, a1 = ((a + 8) * Math.PI) / 180, s0 = Math.cos(a0) * 10, y0 = Math.sin(a0) * 10, s1 = Math.cos(a1) * 10, y1 = Math.sin(a1) * 10;
        obstacles.push({ type: 'box', s: wrapS(sT + (s0 + s1) / 2), y: (y0 + y1) / 2, hw: Math.hypot(s1 - s0, y1 - y0) / 2 + 0.04, hd: 0.07, angle: Math.atan2(y1 - y0, s1 - s0), hMax: 1.2, tag: 'ring' });
      }
      for (const [ds, dy] of [[14, 13], [14, -13], [-14, 13], [-14, -13]]) {
        const sg = Math.sign(dy);
        if (H.props && H.props.roundedBox) {
          // Note: slatted seat and back on two cast frames (local X = +t, Z = -Y, so the back sits at z = -sg * 0.24).
          const RB = H.props.roundedBox;
          mb.pushTransform(F(sT + ds, dy, 0));
          for (let q = 0; q < 4; q++) RB(mb, [0, 0.455, -sg * (-0.18 + q * 0.12)], null, [2.0, 0.035, 0.1], 0.012, 0xb8a07e, [0, 0, 0], 0);
          for (let q = 0; q < 3; q++) RB(mb, [0, 0.6 + q * 0.12, -sg * 0.27], null, [2.0, 0.09, 0.03], 0.012, 0xb8a07e, [0, 0, 0], 0);
          for (const e of [-0.85, 0.85]) {
            RB(mb, [e, 0.21, 0], null, [0.05, 0.42, 0.44], 0.015, 0x3d4247, [0.7, 0, 2], 0);
            RB(mb, [e, 0.43, 0], null, [0.06, 0.03, 0.5], 0.012, 0x3d4247, [0.7, 0, 2], 0);
            RB(mb, [e, 0.66, -sg * 0.3], null, [0.05, 0.5, 0.04], 0.015, 0x3d4247, [0.7, 0, 2], 0);
          }
          mb.popTransform();
        } else {
          mt(mb, 0x8d949b, 0.45, 0.6, 0, 2);
          bx(mb, sT + ds, dy, 1.0, 0.25, 0.42, 0.47);
          bx(mb, sT + ds, dy + sg * 0.25, 1.0, 0.03, 0.47, 0.9);
          mt(mb, 0x3d4247, 0.5, 0.7);
          for (const e of [-0.85, 0.85]) bx(mb, sT + ds + e, dy, 0.04, 0.22, 0, 0.42);
        }
        addSeat(sT + ds, dy, 0.47, sg > 0 ? 'y-' : 'y+', { w: 0.7, front: 0.78 }, R);
        ob(sT + ds, dy, 1.05, 0.35, 0.9);
      }
      mt(mb, 0xdfe3e6, 0.5, 0, 0, 44);
      bx(mb, sT + 13, -6, 0.25, 1.3, 0, 0.9);
      // Note: directory totem board on the pedestal (the map panel sits 5 mm in front of it).
      bx(mb, sT + 13.2, -6, 0.065, 1.3, 0.9, 2.7);
      mt(mb, 0x3d4247, 0.45, 0.6, 0, 2);
      bx(mb, sT + 13.2, -6, 0.08, 1.32, 2.7, 2.76);
      mt(mb, 0x3d4247, 0.45, 0.7, 0, 2);
      for (const dy of [5.9, 10.1]) cy(mb, sT + 16.1, dy, 0.08, 0, 5.3, 8);
      bx(mb, sT + 16.1, 8, 0.06, 2.2, 5.2, 5.35);
      for (const hh of [1.5, 2.9]) hc(mb, sT + 16.115, 8, hh, 0.035, 4.2, 'y', 8);
      // Note: powder-coated sign boards between the posts (SPOKE sign up to the top beam, status board on the two cross rails).
      mt(mb, 0x80878e, 0.6, 0.1);
      bx(mb, sT + 16.2, 8, 0.045, 2.15, 3.55, 5.2);
      bx(mb, sT + 16.2, 8, 0.045, 1.45, 1.35, 3.05);
      mt(mb, 0xff7a1a, 0.5);
      bx(mb, sT + 16.152, 8, 0.004, 1.2, 2.72, 2.78);
      bx(mb, sT + 16.1, 8, 0.07, 2.25, 5.35, 5.45);
      supportAdd({ owner: 'lobby-back:' + L, s: sT + 16.2, y: 8, base: R, h0: 3.55, h1: 5.2, hw: 2.15, kind: 'board' });
      sign(mb, sT + 16.1, 8, 4.35, 't-', 'SPOKE ' + L, 0.07, 0xf4f6f7, 0x1b2127, undefined, 0xff7a1a, { depth: 0.05, site: 'lobby-back', mount: 'board' });
    });
    lod(6, sT, (mb) => { mt(mb, 0xdfe3e6, 0.5); bx(mb, sT + 16.2, 8, 0.05, 2.15, 1.35, 5.3); });
    ob(sT + 13, -6, 0.3, 1.35, 2.4);
    ob(sT + 16.1, 8, 0.2, 2.2, 5.4);
    const mbL = chOf(sT).L0;
    const dir = H.panel.create(1024, 725, drawRingMap(k), { auto: false, brightness: 1.3 });
    const dp = geo.deckPoint((sT + 13.27) / R, -6, 1.75).pos;
    // Note: the normal is the tangent at the panel itself (the tangent at the tower tilts a quad 0.56 degrees into its board).
    mountPanel(mbL, dir, { pos: dp, normal: geo.tangent(dp), width: 2.5, mount: 'wall', wallGap: 0.005, site: 'lobby-directory', label: 'DIRECTORY ' + L });
    const sgn = H.panel.create(512, 160, (ctx, w, h, S) => {
      ctx.fillStyle = S.card; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = S.accent; ctx.fillRect(0, 0, 16, h);
      ctx.fillStyle = S.ink; ctx.textBaseline = 'middle'; ctx.font = `300 92px ${S.sans}`;
      ctx.fillText('SPOKE ' + L, 48, h / 2 + 4);
      ctx.fillStyle = S.dim; ctx.font = `18px ${S.mono}`; ctx.fillText('LIFT ↑ HUB GARDEN', 330, h - 24);
    }, { auto: false, brightness: 1.2 });
    const sp = geo.deckPoint((sT + 16.25) / R, 8, 4.3).pos;
    mountPanel(mbL, sgn, { pos: sp, normal: geo.tangent(sp), width: 4.0, mount: 'wall', wallGap: 0.005, site: 'lobby-spoke', label: 'SPOKE ' + L });
    const st = H.panel.create(512, 288, statusDraw('Spoke ' + L + ' Lobby', 'ring', true, true));
    const pp = geo.deckPoint((sT + 16.25) / R, 8, 2.2).pos;
    mountPanel(mbL, st, { pos: pp, normal: geo.tangent(pp), width: 2.6, mount: 'wall', wallGap: 0.005, site: 'lobby-status', label: 'STATUS ' + L });
    shelterHatch(sT - 12, -12);
    reserve(sT - 22, sT + 22, -22, 22);
    for (let a = 0; a < 12; a++) far(sT + Math.cos((a * TAU) / 12) * 10, Math.sin((a * TAU) / 12) * 10, 1.2, [2.5, 2.2, 1.8], 0.5);
  }

  // ------------------------------------------------------------------ programs: one cluster per segment (SPEC 1.5 + 11.4, placements per research/GAPS.md; see notes/ring.md)
  const dyn = [], grounds = [], placeAt = {}, wingInfo = {};
  const infoOf = (W, extra) => Object.assign({ entryS: W.entryS, exitS: W.exitS, hallY: W.hallY, hallSegs: W.hallSegs, y0: W.Y(0), dir: W.dir, hA: W.hA, hB: W.hB, hallH: W.hallH, hc: W.hc,
    ribs: W.ribs || null, arches: W.arches || [], rooms: W.rooms.map((r) => ({ label: r.label, band: r.band, arch: !!r.arch, link: !!r.link, u1: r.u1, s0: r.s0, s1: r.s1, sc: r.sc, yc: r.yc, door: r.door === null || r.door === undefined || r.band === 'x' ? null : W.S(r.door), inw: r.inw, y1: r.at(1.5) })) }, extra);
  function deckWing(key, o) {
    const b = DECKB[key];
    const W = wing(Object.assign({ mb: chOf(b.s).L0, key, s: b.s, ls: b.ls, side: b.side, D: b.D, h: b.h, hall: b.hall, label: b.label }, o));
    flushGlass();
    wingInfo[key] = infoOf(W, { deck: true, side: b.side });
    return W;
  }
  const opsDraw = (title) => (ctx, w, h, S) => {
    ctx.fillStyle = '#0e1216'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#5fd0ff'; ctx.fillStyle = '#5fd0ff'; ctx.lineWidth = 2;
    ctx.font = `600 18px ${S.sans}`; ctx.textBaseline = 'top';
    ctx.fillText(title, 20, 16);
    const cx = 170, cyy = 180;
    ctx.beginPath(); ctx.arc(cx, cyy, 110, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cyy, 30, 0, TAU); ctx.stroke();
    for (let g = 0; g < 6; g++) { const a = (g * TAU) / 6 + H.time.spin; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 30, cyy + Math.sin(a) * 30); ctx.lineTo(cx + Math.cos(a) * 110, cyy + Math.sin(a) * 110); ctx.stroke(); }
    const ox = 470, oy = 180, po = H.time.orbitPhase;
    ctx.fillStyle = '#1d6f8a'; ctx.beginPath(); ctx.arc(ox, oy, 46, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#3a5566'; ctx.beginPath(); ctx.ellipse(ox, oy, 120, 110, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.arc(ox + Math.cos(po) * 120, oy - Math.sin(po) * 110, 7, 0, TAU); ctx.fill();
    ctx.fillStyle = '#9fb4c0'; ctx.font = `14px ${S.mono}`;
    ctx.fillText('CALLIOPE-3 ORBIT  θ ' + (H.time.phaseDeg ? H.time.phaseDeg().toFixed(0) : '0') + '°', 360, 310);
    const st = H.status;
    const rows = [['SHIP TIME', st.shipTime()], ['PRESSURE', st.pressureKPa('ring').toFixed(1) + ' kPa'], ['O2', st.o2Pct('ring').toFixed(1) + ' %'],
      ['CO2', st.co2kPa('ring').toFixed(2) + ' kPa'], ['HUMIDITY', st.rhPct('ring').toFixed(0) + ' %'], ['DOSE HALL', st.doseRate('ring').toFixed(0) + ' µSv/h'],
      ['DOSE CORE', st.doseRate('core').toFixed(1) + ' µSv/h'], ['TRIM', st.trimMm().toFixed(1) + ' mm'], ['CREW', '30 / 30'], ['GATES', '12 OPEN']];
    rows.forEach(([a, b], i) => { ctx.fillStyle = '#6f8796'; ctx.fillText(a, 660, 60 + i * 26); ctx.fillStyle = '#e8f4ff'; ctx.fillText(b, 820, 60 + i * 26); });
  };
  // Note: eclipse timing from H.env (core), with a phase-based fallback: {inE, t} = in eclipse and seconds left, or seconds to the next umbra entry.
  const ECL_HALF = C.PLANET_ANG / C.DEG + 0.5;
  function eclipseInfo(out) {
    const e = H.env;
    if (e.inEclipse !== undefined) { out.inE = !!e.inEclipse; out.t = e.inEclipse ? e.eclipseLeft : e.eclipseIn; return out; }
    const deg = ((H.time.orbitPhase / C.DEG) % 360 + 360) % 360, since = (((deg - (15 - ECL_HALF)) % 360) + 360) % 360, L = 2 * ECL_HALF;
    out.inE = since < L; out.t = ((out.inE ? L - since : 360 - since) / 360) * (H.time.orbitPeriod || C.T_ORBIT);
    return out;
  }
  const mmss = (t) => { t = Math.max(0, Math.round(t)); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  const eclI = { inE: false, t: 0 };
  // Note: X34 jog state: lap timing over a full revolution of the deck walkway (seconds), current apparent g.
  const jog = { last: 0, best: 0, t0: -1, acc: 0, th: 0, g: 1, v: 0 };
  // Note: standard status rows plus an eclipse countdown (X31) and, on lobby panels, the last and best jog lap (X34).
  function statusDraw(title, where, eclipse, laps) {
    return (ctx, w, h) => {
      if (!eclipse) { H.panel.drawStatus(ctx, w, h, { title, where }); return; }
      const st = H.status, e = eclipseInfo(eclI);
      const rows = [['PRESSURE', st.pressureKPa(where).toFixed(1), 'kPa'], ['O2', st.o2Pct(where).toFixed(1), '%'], ['CO2', st.co2kPa(where).toFixed(2), 'kPa'], ['DOSE', st.doseRate(where).toFixed(1), 'µSv/h'],
        e.inE ? ['ECLIPSE · SUN IN', mmss(e.t), 'mm:ss', true] : ['NEXT ECLIPSE', mmss(e.t), 'mm:ss', e.t < 120]];
      if (laps && jog.best > 0) rows.push(['JOG LAP · BEST', mmss(jog.last) + ' · ' + mmss(jog.best), '']);
      H.panel.drawStatus(ctx, w, h, { title, where, rows });
    };
  }
  // Note: a video wall of kit displays with live ship content (H.screens); falls back to one canvas panel when the kit is missing.
  function opsWall(mb, rm, h, face, rows, fallbackTitle) {
    if (!KIT) { wallPanel(mb, rm, opsDraw(fallbackTitle), rows[0].w * rows[0].n, 1024, 360, h, { brightness: 1.1, range: 90 }); return; }
    const y = rm.at(rm.depth - face);
    for (const r of rows) for (let q = 0; q < r.n; q++) {
      const s = rm.sc + (q - (r.n - 1) / 2) * (r.w + 0.12), pos = geo.cyl(wrapS(s) / R, y, BASE - r.h);
      const li = layoutIdx(r.area[q], r.layout[q]);
      const it = kitGeo('monitorWall', mb, { pos, up: geo.up(pos), Y: [0, -rm.inw, 0] }, { w: r.w, area: r.area[q], layout: li });
      if (it && it.screens[0]) regSign('ops-wall', r.area[q] + '/' + r.layout[q], m4.fromBasis(m4.create(), it.screens[0].t, it.screens[0].up, it.screens[0].Y, it.screens[0].pos, 1), r.w, it.screens[0].h, 'wall');
    }
  }
  function wallPanel(mb, rm, draw, w, px, py, h, opts, label) {
    const pn = H.panel.create(px, py, draw, opts || { brightness: 1.1, range: 60 });
    const pos = geo.cyl(wrapS(rm.sc) / R, rm.at(rm.depth - 0.19), BASE - h);
    mountPanel(mb, pn, { pos, normal: [0, -rm.inw, 0], width: w, mount: 'wall', wallGap: 0.04, site: 'wall-panel', label: label || rm.label });
    return pn;
  }
  function console1(mb, rm, s, t, hh = 0) {
    const y = rm.at(t);
    if (KIT) kitAdd('console', s, y, hh, rm.face, scrOpts({ w: 1.5, d: 0.84, h: 0.76, area: THEME }));
    else {
      mt(mb, 0xdfe3e6, 0.45); bx(mb, s, y, 0.75, 0.42, hh, hh + 0.78);
      screen(mb, s - 0.38, y + rm.inw * 0.18, hh + 1.12, 0.33, 0.21, rm.face, 0x8fd6ff, 0.3);
      screen(mb, s + 0.38, y + rm.inw * 0.18, hh + 1.12, 0.33, 0.21, rm.face, 0xffc890, 0.3);
    }
    chair(mb, s, y - rm.inw * 0.9, 0x39434e, undefined, faceInOf(rm), hh);
    ob(s, y, 0.8, 0.45, hh + 0.9);
  }
  function suit(mb, s, y) {
    mt(mb, 0xf4f6f7, 0.6); bx(mb, s, y, 0.28, 0.18, 1.0, 1.65); mb.sphere(0.2, 12, 8, { center: geo.cyl(wrapS(s) / R, y, BASE - 1.9) });
    mt(mb, 0xd8a040, 0.1, 0.8); mb.sphere(0.16, 10, 8, { center: geo.cyl(wrapS(s) / R, y - 0.08, BASE - 1.9) });
    mt(mb, 0xf4f6f7, 0.6); for (const e of [-0.12, 0.12]) cy(mb, s + e, y, 0.09, 0.15, 1.0, 8); for (const e of [-0.38, 0.38]) cy(mb, s + e, y, 0.07, 0.95, 1.6, 8);
    mt(mb, 0xff7a1a, 0.5); bx(mb, s, y + 0.19, 0.12, 0.01, 1.35, 1.5);
  }
  function rackRow(mb, rm, t, n, h = 2.2) {
    const y = rm.at(t), len = rm.hs - 1.5;
    if (KIT) {
      // Note: kit racks (0.6 m) join their top cable trays into one run.
      for (let s = rm.sc - len + 0.3; s < rm.sc + len - 0.3 + 1e-6; s += 0.6) kitPut('serverRack', s, y, 0, rm.face, {});
      ob(rm.sc, y, len, 0.55, h);
      return;
    }
    for (let s = rm.sc - len + 0.4; s < rm.sc + len - 0.3; s += 0.82) {
      mt(mb, 0x23272c, 0.4, 0.5, 0, 3); bx(mb, s, y, 0.4, 0.5, 0, h);
      for (const f of [-1, 1]) { const M = plateM(s, y + f * 0.505, h * 0.5, f > 0 ? 'y+' : 'y-'); mb.pushTransform(M); mt(mb, 0x15181b, 0.4, 0, 0, 49); mb.box([0, 0, 0], [0.34, h * 0.42, 0.004]); mb.popTransform(); }
    }
    mt(mb, 0x6fd0ff, 0.3, 0, 0.3); bxs(mb, rm.sc - len, rm.sc + len, y, 0.06, h + 0.25, h + 0.32);
    mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); bxs(mb, rm.sc - len, rm.sc + len, y, 0.3, h + 0.35, h + 0.4);
    ob(rm.sc, y, len, 0.55, h);
    void n;
  }
  function tank(mb, s, y, r, h0, h1, col = 0xe9ecee, band = 0x2e8a4a) {
    mt(mb, col, 0.4, 0.2); cy(mb, s, y, r, h0, h1, 18);
    mt(mb, band, 0.5); cy(mb, s, y, r + 0.02, h0 + (h1 - h0) * 0.7, h0 + (h1 - h0) * 0.76, 18);
    mt(mb, 0x8d949b, 0.4, 0.8); cy(mb, s, y, r * 0.25, h1, h1 + 0.25, 8);
    obc(s, y, r + 0.1, h1);
  }
  function roundHatch(mb, s, y, h, r, face) {
    const M = plateM(s, y, h, face);
    mb.pushTransform(M); mb.pushTransform(m4.fromAxisAngle(m4.create(), [1, 0, 0], Math.PI / 2));
    mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); mb.lathe([[r + 0.3, -0.2], [r + 0.3, 0.2], [r, 0.2], [r, -0.2]], 28);
    mt(mb, 0xc9ced3, 0.35, 0.6, 0, 3); mb.disc(r, 0.12, 28);
    mt(mb, 0xff7a1a, 0.5); mb.lathe([[r * 0.35, 0.13], [r * 0.3, 0.13]], 16);
    mb.popTransform(); mb.popTransform();
  }

  // Note: ops level 2 (offices and plant over the front band and hallway): slab with a stairwell, stair from the hallway's dead end, rails, suspended ceiling,
  // Note: desks along the facade windows and a gallery console at the observation glass over the operations floor.
  let ops2 = null;
  function opsUpper(W, U) {
    const mb = chOf(W.o.s).L0, S = W.S, Y = W.Y, hA = W.hA, hB = W.hB, F2 = U.floor;
    THEME = 'ops';
    const yr = (d0, d1) => [Math.min(Y(d0), Y(d1)), Math.max(Y(d0), Y(d1))];
    const slabBox = (u0, u1, d0, d1, h0, h1, col, pat) => { const [a, b] = yr(d0, d1); mt(mb, col, 0.6, 0, 0, pat); bxs(mb, S(u0), S(u1), (a + b) / 2, (b - a) / 2, h0, h1); };
    const u0 = -35.85, u1 = 35.85, dF = 0.15, dH0 = hA + 0.1, dH1 = hB - 0.1, [hU0, hU1] = U.hole;
    // Note: floor slab (3.36-3.6) with the stairwell hole over the upper flight; a grey floor finish on top.
    for (const [a, b, c, d] of [[u0, u1, dF, dH0], [u0, hU0, dH0, dH1], [hU1, u1, dH0, dH1]]) { slabBox(a, b, c, d, 3.36, F2 - 0.02, 0xbfc3c7, 0); slabBox(a, b, c, d, F2 - 0.02, F2, 0x7f8a94, 44); }
    // Note: stair: 19 treads of 0.28 m, 0.18 m risers, rising toward the hallway's dead end; yellow nosings, wall handrails.
    const sB = -29.8, n = 19, run = 0.26, rise = 0.18, [sy0, sy1] = yr(dH0, dH1), sTop = sB - n * run;
    for (let k = 1; k <= n; k++) {
      const a = sB - k * run, b = sB - (k - 1) * run;
      mt(mb, 0xa9b0b6, 0.5, 0.4, 0, 2); bxs(mb, S(a), S(b), (sy0 + sy1) / 2, (sy1 - sy0) / 2, 0, k * rise);
      mt(mb, 0xe0b000, 0.5); bxs(mb, S(b - 0.04), S(b), (sy0 + sy1) / 2, (sy1 - sy0) / 2 - 0.05, k * rise - 0.004, k * rise + 0.004);
    }
    // Note: office-side rail stops at the top nosing (the landing exit runs sideways past it), newel posts at both ends; the wall-side rail runs on to the end wall on brackets.
    const RP = (u, d, hh) => geo.cyl(wrapS(S(u)) / R, Y(d), R - hh), hTop = 0.9 + F2;
    mt(mb, 0xc9ced3, 0.35, 0.8, 0, 2);
    const dL = dH0 + 0.07, dW = dH1 - 0.07;
    mb.tube([RP(sB + 0.28, dL, 0.9), RP(sB, dL, 0.9 + rise), RP(sTop + 0.06, dL, 0.9 + F2 - 0.06 * rise / run)], 0.03, 6);
    mb.tube([RP(sB + 0.28, dW, 0.9), RP(sB, dW, 0.9 + rise), RP(sTop, dW, hTop), RP(u0 + 0.12, dW, hTop)], 0.03, 6);
    mt(mb, 0x8d949b, 0.4, 0.7, 0, 2);
    cy(mb, S(sB + 0.28), Y(dL), 0.035, 0, 0.93, 8); cy(mb, S(sTop + 0.1), Y(dL), 0.035, n * rise, hTop - 0.08, 8);
    const [bw0, bw1] = yr(dW, dH1);
    for (let u = sB - 0.9; u > u0 + 0.3; u -= 1.2) { const hh = u > sTop ? 0.9 + rise * (1 + (sB - u) / run) : hTop; bx(mb, S(u), (bw0 + bw1) / 2, 0.015, (bw1 - bw0) / 2, hh - 0.075, hh - 0.03); }
    // Note: guard rails round the stairwell on level 2 (glass infill, steel posts, top rail).
    BASE = R - F2;
    // Note: level-2 wall colliders: the level-1 wall obstacles leave full-height gaps at doors (hall doors, end door, facade entry), which would open onto drops from the slab.
    { const ya = Y(0), yb = Y(hB), sa = S(u0), sb = S(u1), sm = (sa + sb) / 2, hs = Math.abs(sb - sa) / 2 + 0.2, ym = (ya + yb) / 2, hy = Math.abs(yb - ya) / 2;
      ob(sm, ya, hs, 0.18, 3.3); ob(sm, yb, hs, 0.13, 3.3); ob(sb + Math.sign(sb - sa) * 0.15, ym, 0.18, hy, 3.3); }
    const rail = (dir, c, a, b) => {
      mt(mb, 0x8d949b, 0.4, 0.7, 0, 2);
      const len = b - a, nP = Math.max(1, Math.round(len / 1.2));
      for (let q = 0; q <= nP; q++) { const x = a + (len * q) / nP; if (dir === 's') cy(mb, x, c, 0.03, 0, 1.1, 6); else cy(mb, c, x, 0.03, 0, 1.1, 6); }
      if (dir === 's') { bxs(mb, a, b, c, 0.03, 1.06, 1.12); glassQuad(a, b, c, c, 0.1, 1.0); ob((a + b) / 2, c, len / 2, 0.08, 1.1); }
      else { bx(mb, c, (a + b) / 2, 0.03, len / 2, 1.06, 1.12); glassQuad(c, c, a, b, 0.1, 1.0); ob(c, (a + b) / 2, 0.08, len / 2, 1.1); }
    };
    rail('s', Y(dH0 - 0.05), S(hU0 + 0.05), S(hU1));
    rail('y', S(hU1 + 0.05), Math.min(Y(dH0 - 0.05), Y(dH1)), Math.max(Y(dH0 - 0.05), Y(dH1)));
    // Note: suspended ceiling with light panels, level 2 name plate, a stair sign below.
    const [cy0, cy1] = yr(dF, dH1);
    mt(mb, 0xeef0f1, 0.6, 0, 0, 3); bxs(mb, S(u0), S(u1), (cy0 + cy1) / 2, (cy1 - cy0) / 2, U.ceil - F2, U.ceil - F2 + 0.06);
    mt(mb, 0xffffff, 0.3, 0, 0.5);
    for (let u = u0 + 2; u < u1 - 1; u += 4) for (const d of [1.6, 4.4, 6.9]) bx(mb, S(u), Y(d), 0.7, 0.2, U.ceil - F2 - 0.04, U.ceil - F2);
    // Note: two plates fit the 2.3 m landing end wall; the offices lie to the left (-Y side) of a climber.
    sign(mb, S(u0 + 0.03), Y((dH0 + dH1) / 2), 2.62, 't+', 'LEVEL 2', 0.04, 0xf4f6f7, 0x1b2127, undefined, 0xff7a1a, { site: 'ops-level2' });
    sign(mb, S(u0 + 0.03), Y((dH0 + dH1) / 2), 2.2, 't+', W.dir > 0 ? '← OFFICES · PLANT' : 'OFFICES · PLANT →', 0.018, 0xf4f6f7, 0x1b2127, undefined, undefined, { site: 'ops-level2' });
    // Note: offices along the facade: two rows of desks facing the windows (screens, chairs, mugs), filing cabinets, a coffee point.
    const rm = (a, b) => ({ s0: S(a), s1: S(b), sc: S((a + b) / 2), hs: (b - a) / 2, depth: 5.35, inw: -W.dir, face: W.dir > 0 ? 'y+' : 'y-', at: (t) => Y(hA) - W.dir * t });
    for (const [a, b] of [[-26, -14.5], [-14.5, 0], [0, 14], [14, 28]]) { const r = rm(a, b); fDesks(mb, r, 3, 4.5); fDesks(mb, r, 3, 2.3); }
    cabinets(mb, S(30.5), Y(0.55), 4, W.dir > 0 ? 'y+' : 'y-', 1.3); ob(S(30.5), Y(0.55), 1.7, 0.35, 1.3);
    table(mb, S(34.2), Y(2.4), 0.5, 1.0, 0.95, 0xdfe3e6); mt(mb, 0x2a2e33, 0.4, 0.3); bx(mb, S(34.3), Y(2.1), 0.22, 0.2, 0.95, 1.35); mug(mb, S(34.1), Y(2.8), 0.95, 0xff7a1a); ob(S(34.2), Y(2.4), 0.55, 1.05, 1.0);
    // Note: plant bay at the dead end: two air handlers with ducts into the plenum.
    for (const [a, d] of [[-33.2, 1.6], [-29.2, 1.6]]) {
      mt(mb, 0xc9ced3, 0.45, 0.5, 0, 3); bx(mb, S(a), Y(d), 1.5, 1.1, 0, 2.1);
      mt(mb, 0x3a3f45, 0.4, 0.6); for (const q of [-0.7, 0.7]) cy(mb, S(a + q), Y(d), 0.38, 2.1, 2.16, 12);
      mt(mb, 0x9aa0a6, 0.5, 0.6, 0, 2); bx(mb, S(a), Y(d), 0.35, 0.35, 2.1, U.ceil - F2);
      ob(S(a), Y(d), 1.55, 1.15, 2.2);
    }
    // Note: gallery console at the observation glass over the operations floor.
    mt(mb, 0xdfe3e6, 0.45); bxs(mb, S(-26), S(26), Y(dH1 - 0.35), 0.3, 0.72, 0.78);
    mt(mb, 0x6a7178, 0.4, 0.8, 0, 2); for (let u = -25.5; u <= 25.6; u += 3.4) bx(mb, S(u), Y(dH1 - 0.35), 0.03, 0.25, 0, 0.72);
    for (let u = -21; u <= 21; u += 6) {
      for (const q of [-0.4, 0.4]) monitor(mb, S(u + q), Y(dH1 - 0.3), 0.78, W.dir > 0 ? 'y-' : 'y+');
      chair(mb, S(u), Y(dH1 - 1.15), 0x39434e, undefined, W.dir > 0 ? 'y+' : 'y-');
    }
    ob(S(0), Y(dH1 - 0.35), 26, 0.35, 0.8);
    BASE = R;
    // Note: level 1 wayfinding at the stair foot.
    sign(mb, S(sB - 0.6), Y(hA) + W.dir * 0.13, 2.62, W.dir > 0 ? 'y+' : 'y-', 'STAIRS ↑ LEVEL 2', 0.028, 0xf4f6f7, 0x1b2127, undefined, 0xff7a1a, { site: 'ops-stairs' });
    flushGlass();
    const [fy0, fy1] = yr(dF, dH1);
    ops2 = { s0: S(u0), s1: S(u1), y0: fy0, y1: fy1, h: F2, st: { s0: S(u0), s1: S(sB), y0: sy0, y1: sy1, sB: S(sB), sTop: S(sTop), run, rise, n: n + 1 }, holeS0: S(hU0), holeS1: S(hU1) };
  }

  // ------------------------------------------------------------------ A->B: operations centre and crew commons on deck; medical centre below deck next to the home core
  function progCrew() {
    const OPS2 = { floor: 3.6, band: [4.35, 6.85], gap: 5.6, hole: [-34.74, -31.2], ceil: 6.9 };
    const W = deckWing('ops', { entry: -20, status: 'Operations Centre', code: 'S1 · OPS · PRESSURE DOOR', stripe: 0xff7a1a, upper: OPS2, rooms: [
      { u0: -36, u1: -21.8, band: 'f', label: 'BRIEFING', door: -28, win: 'glass', fill: (mb, rm) => {
        table(mb, rm.sc, rm.at(2.6), 3.0, 0.8, 0.75, 0xdfe3e6); for (let q = -2; q <= 2; q++) for (const f of [-1, 1]) chair(mb, rm.sc + q * 1.2, rm.at(2.6) + f * 1.2, 0x3f6e9a, undefined, f > 0 ? 'y-' : 'y+');
        wallScreen(mb, rm.s0 + 0.15, rm.at(2.6), 1.6, 1.8, 1.1, 't+', true); ob(rm.sc, rm.at(2.6), 3.1, 0.9, 0.9);
      } },
      { u0: -18.2, u1: -2, band: 'f', label: 'COMMS', svc: true, arch: true, door: -10, win: 'glass', fill: (mb, rm) => { fDesks(mb, rm, 4); cabinets(mb, rm.s1 - 1.2, rm.at(3.5), 1, 't-'); } },
      { u0: -2, u1: 16, band: 'f', label: 'FLIGHT DIRECTOR', arch: true, door: 7, win: 'glass', fill: (mb, rm) => fDesks(mb, rm, 3) },
      { u0: 16, u1: 36, band: 'f', label: 'SECTOR COMPUTERS', door: 26, win: 'high', fill: (mb, rm) => fCabs(mb, rm, 2) },
      { u0: -36, u1: -28, band: 'b', label: 'WATCH REST', door: -29.1, fill: (mb, rm) => {
        mt(mb, 0x8a9aa8, 0.85); bx(mb, rm.sc, rm.at(rm.depth - 0.6), 2.2, 0.45, 0, 0.45); bx(mb, rm.sc, rm.at(rm.depth - 0.25), 2.2, 0.15, 0.45, 1.0);
        table(mb, rm.sc, rm.at(3), 0.8, 0.5, 0.75); mug(mb, rm.sc, rm.at(3), 0.75, 0xff7a1a); ob(rm.sc, rm.at(rm.depth - 0.5), 2.3, 0.6, 1.0); ob(rm.sc, rm.at(3), 0.85, 0.55, 0.8);
      } },
      { u0: -28, u1: 28, band: 'b', label: 'OPERATIONS', door: 0, slide: true, dw: 2.0, glass: 'glass', upperGlass: [4.2, 6.85], h: 7.6, floor: 0x7d858d, fill: (mb, rm) => {
        const [t0, t1] = [0.35, 3.4], ya = rm.at(t0), yb = rm.at(t1), GAP = 4.2;
        // Note: F4 service group: the dais is split by a level 8.4 m gap on the door axis, where the real Ops console, its panel and the line from the door stand in plain view of the doorway.
        for (const [a0, a1] of [[rm.s0 + 0.2, rm.sc - GAP], [rm.sc + GAP, rm.s1 - 0.2]]) {
          mt(mb, 0x5d646b, 0.8); bxs(mb, a0, a1, (ya + yb) / 2, Math.abs(yb - ya) / 2, 0, 0.4);
          mt(mb, 0xe0b000, 0.5); bxs(mb, a0, a1, yb - rm.inw * 0.04, 0.04, 0.38, 0.41); bxs(mb, a0, a1, ya + rm.inw * 0.04, 0.04, 0.38, 0.41);
          grounds.push({ s0: a0, s1: a1, y0: Math.min(ya, yb), y1: Math.max(ya, yb), h: 0.4, surface: 'metal' });
        }
        mtRaw(mb, ROUTE_COL.ops, 0.6); bx(mb, rm.sc, (rm.at(0.2) + rm.at(3.4)) / 2, 0.17, Math.abs(rm.at(3.4) - rm.at(0.2)) / 2, 0, 0.03);
        for (const [t, hh, n] of [[2.2, 0.4, 4], [4.9, 0, 3], [7.3, 0, 4]]) for (let q = 0; q < n; q++) { const cs = rm.sc + (q - (n - 1) / 2) * 5.2; if (hh > 0 && Math.abs(cs - rm.sc) < GAP) continue; console1(mb, rm, cs, t, hh); }
        mt(mb, 0x1b1d20, 0.4); bx(mb, rm.sc, rm.at(rm.depth - 0.165), 5.35, 0.02, 1.3, 6.3);
        opsWall(mb, rm, 3.9, 0.185, [{ n: 2, w: 4.9, h: 4.8, area: ['ops', 'ops'], layout: ['schematic', 'orbit'] }, { n: 3, w: 3.3, h: 2.4, area: ['ops', 'power', 'lifesupport'], layout: ['comms', 'bus', 'gas'] }], 'ENDURANCE · SHIP STATUS');
        for (let q = 0; q < 6; q++) far(rm.sc - 10 + q * 4, rm.yc, 1.5, [2.2, 2.6, 2.8], 0.6);
      } },
      { u0: 28, u1: 36, band: 'b', label: 'SERVERS', door: 32, fill: (mb, rm) => fCabs(mb, rm, 2, 2.1, 3.4) },
    ] });
    PAL = palOfS(DECKB.ops.s); opsUpper(W, OPS2); PAL = null;
    placeAt.ops = { s: W.S(-9), y: W.Y(10.2), look: [0.35, 1, 0.12] };

    const K = deckWing('commons', { entry: 0, code: 'S1 · COMMONS · PRESSURE DOOR', stripe: 0x2e8a4a, rooms: [
      { u0: -60, u1: -46, band: 'f', label: 'HYGIENE', arch: true, door: -53, win: null, fill: (mb, rm) => {
        for (let q = 0; q < 5; q++) { const s = rm.s0 + 1.6 + q * 2.4; mt(mb, 0xdfe7ee, 0.3); bx(mb, s + 1.15, rm.at(rm.depth - 0.8), 0.04, 0.8, 0, 2.1); mt(mb, 0x9ab8c8, 0.6); bx(mb, s, rm.at(rm.depth - 1.6), 1.0, 0.02, 0.2, 2.0); mt(mb, 0xc9ced3, 0.3, 0.8); cy(mb, s, rm.at(rm.depth - 0.3), 0.08, 1.9, 2.0, 8); bx(mb, s, rm.at(rm.depth - 1.6), 1.12, 0.015, 2.0, 2.03); cy(mb, s, rm.at(rm.depth - 0.3), 0.015, 2.0, 2.4, 6); }
        mt(mb, 0xdfe3e6, 0.45); bx(mb, rm.s0 + 0.45, rm.at(2.0), 0.28, 1.15, 0, 0.8);
        mt(mb, 0xf4f6f7, 0.3); bx(mb, rm.s0 + 0.45, rm.at(2.0), 0.3, 1.2, 0.8, 0.9); ob(rm.sc, rm.at(rm.depth - 0.9), rm.hs - 0.5, 0.9, 2.1); ob(rm.s0 + 0.45, rm.at(2.0), 0.35, 1.25, 0.9);
      } },
      { u0: -46, u1: -34, band: 'f', label: 'LAUNDRY', door: -40, fill: (mb, rm) => {
        for (let q = 0; q < 6; q++) { const s = rm.s0 + 1.2 + q * 1.8; mt(mb, 0xf4f6f7, 0.4); bx(mb, s, rm.at(rm.depth - 0.45), 0.32, 0.32, 0, 0.88); mt(mb, 0x2a3440, 0.2, 0.3); hc(mb, s, rm.at(rm.depth - 0.78), 0.5, 0.2, 0.03, 'y', 16); }
        table(mb, rm.s0 + 2.2, rm.at(2.2), 1.6, 0.5, 0.9); ob(rm.sc, rm.at(rm.depth - 0.45), rm.hs - 0.3, 0.4, 0.9); ob(rm.s0 + 2.2, rm.at(2.2), 1.7, 0.55, 0.9);
      } },
      { u0: -34, u1: -18, band: 'f', label: 'PANTRY · COLD ROOM', win: 'high', door: -26, fill: (mb, rm) => fShelves(mb, rm, 2, [0xf4f6f7, 0xe0b000, 0x6b7359, 0xc0282a], 2.2, 2.4) },
      { u0: -18, u1: -1.8, band: 'f', label: 'COMM BOOTHS', door: -10, fill: (mb, rm) => {
        for (let q = 0; q < 3; q++) { const s = rm.s0 + 2.6 + q * 5.2, y = rm.at(rm.depth - 1.0); mt(mb, 0xdfe3e6, 0.5, 0, 0, 44); bx(mb, s, y, 1.1, 0.8, 0, 2.3); mt(mb, 0x2a3440, 0.15, 0.3, 0.2, 0, NE); bx(mb, s, y - rm.inw * 0.81, 0.4, 0.01, 0.9, 2.0); mt(mb, 0xff7a1a, 0.5); bx(mb, s, y - rm.inw * 0.82, 1.1, 0.01, 2.1, 2.2); ob(s, y, 1.15, 0.85, 2.3); }
      } },
      { u0: 1.8, u1: 20, band: 'f', label: 'LIBRARY', door: 11, win: 'high', fill: (mb, rm) => {
        shelf(mb, rm.sc, rm.at(rm.depth - 0.35), rm.hs - 1.5, 0.25, 2.2, 6, binFill([0xc0282a, 0x3f6e9a, 0xe0b000, 0x2e8a4a, 0xf4f6f7, 0x6b5a4a])); ob(rm.sc, rm.at(rm.depth - 0.35), rm.hs - 1.4, 0.3, 2.2);
        for (const q of [-1, 1]) { mt(mb, 0x8a5a4a, 0.85); bx(mb, rm.sc + q * 2.5, rm.at(2.4), 0.45, 0.45, 0, 0.45); bx(mb, rm.sc + q * 2.5, rm.at(2.4) - rm.inw * 0.4, 0.45, 0.08, 0.45, 0.95); ob(rm.sc + q * 2.5, rm.at(2.4), 0.5, 0.5, 0.9); }
        table(mb, rm.sc, rm.at(2.4), 0.5, 0.4, 0.5, 0xd8c8a8); mug(mb, rm.sc, rm.at(2.4), 0.5, 0xff7a1a);
      } },
      { u0: 20, u1: 40, band: 'f', label: 'SAUNA · CHANGING', door: 30, win: null, fill: (mb, rm) => {
        mt(mb, 0x9a7a55, 0.8, 0, 0, 4); bx(mb, rm.s1 - 3, rm.at(rm.depth - 1.4), 2.6, 1.3, 0, 2.3); ob(rm.s1 - 3, rm.at(rm.depth - 1.4), 2.7, 1.4, 2.3);
        fLockers(mb, Object.assign({}, rm, { sc: rm.s0 + 4 }), 8); fBench(mb, Object.assign({}, rm, { sc: rm.s0 + 4 }), 2.0, 4);
      } },
      { u0: 40, u1: 60, band: 'f', label: 'LINEN · STORES', win: 'high', door: 50, fill: (mb, rm) => fShelves(mb, rm, 2, [0xf4f6f7, 0xdfe7ee, 0x9ab8c8], 2.2, 2.2) },
      { u0: -60, u1: -40, band: 'b', label: 'GALLEY', arch: true, door: -50, glass: 'win', floor: 0xd8dcdf, fill: (mb, rm) => {
        const yb = rm.at(rm.depth - 0.9);
        mt(mb, 0xc9ced3, 0.35, 0.6, 0, 2); bxs(mb, rm.s0 + 0.6, rm.s1 - 0.6, yb, 0.4, 0, 0.9);
        mt(mb, 0x1b1d20, 0.3, 0.3); for (let q = 0; q < 3; q++) bx(mb, rm.s0 + 3 + q * 2.2, yb, 0.6, 0.35, 0.9, 0.92);
        mt(mb, 0x8d949b, 0.3, 0.8, 0, 2); bx(mb, rm.s0 + 5.2, rm.at(rm.depth - 0.7), 3.4, 0.55, 2.1, 2.5); bx(mb, rm.s0 + 5.2, rm.at(rm.depth - 0.5), 0.6, 0.3, 2.5, rm.h);
        mt(mb, 0xe9ecee, 0.4); bx(mb, rm.s1 - 2, rm.at(rm.depth - 0.9), 1.0, 0.5, 0, 2.1);
        mt(mb, 0xc9ced3, 0.35, 0.6, 0, 2); bxs(mb, rm.sc - 5, rm.sc + 3, rm.at(4.8), 0.6, 0, 0.92);
        for (let q = 0; q < 8; q++) mug(mb, rm.sc - 4 + q * 0.4, rm.at(4.6), 0.92, [0xf4f6f7, 0xff7a1a, 0x3f6e9a][q % 3]);
        mt(mb, 0x6b5a4a, 0.9); bx(mb, rm.sc - 1, rm.at(rm.depth - 0.9), 1.6, 0.25, 0.9, 1.1);
        ob(rm.sc, yb, rm.hs - 0.5, 0.5, 0.95); ob(rm.sc - 1, rm.at(4.8), 4.1, 0.7, 0.95);
        H.veg.add('herbs', geo.cyl(wrapS(rm.sc - 1) / R, rm.at(rm.depth - 0.9), R - 1.1), { zone: Z, scale: 0.5 });
      } },
      { u0: -40, u1: -8, band: 'b', label: 'MESS', door: -24, dw: 2.4, glass: 'glass', backWin: 'glass', floor: 0xb8a58a, fill: (mb, rm) => {
        const y = rm.at(5.2);
        table(mb, rm.sc, y, 8.0, 0.55, 0.75, 0xd8c8a8);
        for (let q = 0; q < 15; q++) for (const f of [-1, 1]) chair(mb, rm.sc - 7.5 + q * 1.07, y + f * 0.95, [0xff7a1a, 0x3f6e9a, 0x6b7359][(q + (f > 0 ? 1 : 0)) % 3], undefined, f > 0 ? 'y-' : 'y+');
        for (let q = 0; q < 8; q++) mug(mb, rm.sc - 6.5 + q * 1.8, y + ((q % 2) - 0.5) * 0.5, 0.75, [0xf4f6f7, 0xff7a1a, 0x3f6e9a][q % 3]);
        ob(rm.sc, y, 8.1, 1.25, 0.9);
        for (let q = 0; q < 3; q++) { const s = rm.s0 + 5 + q * 11, yy = rm.at(rm.depth - 1.6); table(mb, s, yy, 0.8, 0.5); for (const f of [-1, 1]) chair(mb, s + f * 1.1, yy, 0x3f6e9a, undefined, f > 0 ? 't-' : 't+'); ob(s, yy, 1.4, 0.6, 0.9); }
        wallScreen(mb, rm.s1 - 0.1, rm.at(4), 1.7, 2.0, 1.1, 't-', true);
      } },
      { u0: -8, u1: 20, band: 'b', label: 'LOUNGE', door: 6, glass: 'win', backWin: 'glass', floor: 0x6b5a4a, fill: (mb, rm) => {
        const y = rm.at(rm.depth - 3.2);
        for (const ds of [-6, 0, 6]) {
          const ys = y - rm.inw * 1.5;
          if (H.props && H.props.roundedBox) {
            // Note: upholstered three-seat sofa facing the glass (+inw): plinth, seat cushions, back cushion, arms.
            const RB = H.props.roundedBox, zb = rm.inw * 0.33;
            mb.pushTransform(F(rm.sc + ds, ys, 0));
            RB(mb, [0, 0.1, 0], null, [3.2, 0.2, 0.9], 0.02, 0x3a3f45, [0, 0, 0], 0);
            for (const e of [-1.0, 0, 1.0]) RB(mb, [e, 0.33, -rm.inw * 0.08], null, [0.98, 0.26, 0.74], 0.07, 0x8a9aa8, [0, 0, 0], 1);
            RB(mb, [0, 0.66, zb], null, [2.96, 0.62, 0.24], 0.09, 0x8a9aa8, [0, 0, 0], 1);
            for (const e of [-1.5, 1.5]) RB(mb, [e, 0.36, 0], null, [0.2, 0.52, 0.9], 0.07, 0x7b8a97, [0, 0, 0], 1);
            mb.popTransform();
          } else { mt(mb, 0x8a9aa8, 0.85); bx(mb, rm.sc + ds, y - rm.inw * 1.4, 1.6, 0.45, 0, 0.45); bx(mb, rm.sc + ds, y - rm.inw * 1.8, 1.6, 0.15, 0.45, 1.0); }
          addSeat(rm.sc + ds, ys + rm.inw * 0.05, 0.46, faceInOf(rm), { w: 1.0, front: 0.85 });
          ob(rm.sc + ds, ys, 1.7, 0.5, 1.0);
        }
        // Note: coffee table 0.9 m clear of the middle sofa so the player fits between them.
        const yt = y + rm.inw * 0.4; table(mb, rm.sc, yt, 1.0, 0.45, 0.42, 0xd8c8a8); mug(mb, rm.sc + 0.3, yt, 0.42, 0xff7a1a); ob(rm.sc, yt, 1.05, 0.5, 0.5);
        mt(mb, 0x2a1d17, 0.3, 0.1); bx(mb, rm.s0 + 1.0, rm.at(2.8), 0.35, 0.8, 0, 1.3); bx(mb, rm.s0 + 1.45, rm.at(2.8), 0.1, 0.78, 0.64, 0.72); mt(mb, 0xf4f1e8, 0.4); bx(mb, rm.s0 + 1.45, rm.at(2.8), 0.1, 0.7, 0.72, 0.745); ob(rm.s0 + 1.0, rm.at(2.8), 0.4, 0.85, 1.3);
        table(mb, rm.s1 - 3, rm.at(3), 0.7, 0.7, 0.75, 0x3a5a3a); for (const f of [-1, 1]) chair(mb, rm.s1 - 3 + f * 1.1, rm.at(3), 0x6b7359, undefined, f > 0 ? 't-' : 't+'); ob(rm.s1 - 3, rm.at(3), 1.4, 0.75, 0.9);
        const plant = [];
        for (const ds of [-12, -9.5, 9.5, 12]) { mt(mb, 0x9aa0a6, 0.6, 0, 0, 5); cy(mb, rm.sc + ds, y, 0.6, 0, 0.7, 14); obc(rm.sc + ds, y, 0.65, 1.2); plant.push(geo.cyl(wrapS(rm.sc + ds) / R, y, R - 0.7)); }
        H.veg.addMany('shrub', plant.slice(0, 2), { zone: Z, scale: 0.7 });
        H.veg.add('fern', plant[2], { zone: Z, scale: 0.9 });
        H.veg.add('flowers', plant[3], { zone: Z, scale: 1.2 });
      } },
      { u0: 20, u1: 60, band: 'b', label: 'GYM', door: 40, glass: 'glass', backWin: 'glass', floor: 0x3a3f45, fill: (mb, rm) => {
        for (let q = 0; q < 5; q++) { const s = rm.s0 + 4 + q * 3.2, y = rm.at(rm.depth - 2); mt(mb, 0x2a2e33, 0.6); bx(mb, s, y, 0.45, 1.0, 0, 0.2); mt(mb, 0x8d949b, 0.4, 0.7); for (const e of [-0.4, 0.4]) bx(mb, s + e, y + rm.inw * 0.85, 0.03, 0.03, 0.2, 1.3); mt(mb, 0x1b1d20, 0.3); bx(mb, s, y + rm.inw * 0.9, 0.42, 0.08, 1.2, 1.45); ob(s, y, 0.5, 1.05, 1.4); }
        for (let q = 0; q < 4; q++) { const s = rm.s0 + 21 + q * 2.4, y = rm.at(rm.depth - 2); mt(mb, 0x3f6e9a, 0.5); bx(mb, s, y, 0.2, 0.6, 0.3, 0.6); mt(mb, 0x1b1d20, 0.5); bx(mb, s, y - rm.inw * 0.4, 0.15, 0.15, 0.6, 0.95); bx(mb, s, y + rm.inw * 0.5, 0.25, 0.08, 0.9, 1.1); ob(s, y, 0.3, 0.7, 1.1); }
        for (const u of [31, 33]) { mt(mb, 0x2a2e33, 0.5); bx(mb, rm.s0 + u, rm.at(rm.depth - 2), 0.3, 1.2, 0, 0.35); ob(rm.s0 + u, rm.at(rm.depth - 2), 0.35, 1.25, 0.4); }
        mt(mb, 0x8d949b, 0.4, 0.8, 0, 2); bxs(mb, rm.s0 + 4, rm.s0 + 16, rm.at(0.35), 0.15, 0.3, 1.4); ob(rm.s0 + 10, rm.at(0.35), 6, 0.2, 1.4);
        mt(mb, 0x1b1d20, 0.4); for (let q = 0; q < 10; q++) hc(mb, rm.s0 + 4.6 + q * 1.2, rm.at(0.35), 0.6 + (q % 2) * 0.5, 0.09 + (q % 3) * 0.02, 0.35, 'y', 10);
        mt(mb, 0x8d949b, 0.4, 0.8, 0, 2); for (const e of [-1, 1]) bx(mb, rm.s1 - 5 + e * 1.1, rm.at(3), 0.05, 0.05, 0, 2.3); hc(mb, rm.s1 - 5, rm.at(3), 1.45, 0.025, 2.6, 's', 8);
        mt(mb, 0x1b1d20, 0.4); for (const e of [-1.2, 1.2]) hc(mb, rm.s1 - 5 + e, rm.at(3), 1.45, 0.22, 0.06, 's', 16); ob(rm.s1 - 5, rm.at(3), 1.4, 0.3, 2.3);
        mt(mb, 0x2f6fb0, 0.9); bx(mb, rm.sc + 6, rm.at(3.5), 3, 1.2, 0, 0.035);
      } },
    ] });
    placeAt.mess = { s: K.S(-35), y: K.Y(9.2), look: [0.55, -1, 0.05] };
    placeAt.commons = { s: K.S(0), y: K.Y(6.75), look: [1, 0, 0.02] };

    // Note: medical centre: long-occupancy, radiation-sensitive and quiet, so it sits below deck in the shielded core, opening off the core hall.
    const med = level('medical', [
      { u0: -66, u1: -44, band: 'f', label: 'OPERATING ROOM', door: -55, slide: true, glass: 'win', floor: 0xcfe3e8, fill: (mb, rm) => {
        const cs = rm.sc, y = rm.at(6.5);
        mt(mb, 0xdfe3e6, 0.4); bx(mb, cs, y, 1.1, 0.4, 0, 0.9); mt(mb, 0x6fb7c9, 0.6); bx(mb, cs, y, 1.0, 0.36, 0.9, 1.0); ob(cs, y, 1.2, 0.5, 1.0);
        mt(mb, 0x8d949b, 0.3, 0.8); cy(mb, cs, y, 0.03, 2.3, 3.0, 6); mt(mb, 0xffffff, 0.3, 0, 0.7); for (const e of [-0.5, 0.5]) cy(mb, cs + e, y, 0.35, 2.2, 2.3, 16);
        mt(mb, 0xe9ecee, 0.4); bx(mb, cs - 2.5, y, 0.4, 0.4, 0, 1.4); wallScreen(mb, cs - 2.5, y - rm.inw * 0.4, 1.15, 0.6, 0.36, rm.face); ob(cs - 2.5, y, 0.5, 0.5, 1.4);
        for (const q of [4, 6.5]) { mt(mb, 0xc9ced3, 0.3, 0.8, 0, 2); bx(mb, rm.s0 + q, rm.at(rm.depth - 0.5), 1.0, 0.35, 0, 2.2); ob(rm.s0 + q, rm.at(rm.depth - 0.5), 1.05, 0.4, 2.2); }
        mt(mb, 0xe9ecee, 0.4); hc(mb, rm.s1 - 2.5, rm.at(rm.depth - 0.8), 1.0, 0.5, 1.4, 's', 16); saddles(mb, rm.s1 - 2.5, rm.at(rm.depth - 0.8), 1.0, 0.5, 1.4); ob(rm.s1 - 2.5, rm.at(rm.depth - 0.8), 0.8, 0.55, 1.5);
      } },
      { u0: -44, u1: -26, band: 'f', label: 'IMAGING · CT · X-RAY', door: -35, glass: 'win', floor: 0xcfe3e8, fill: (mb, rm) => {
        const cs = rm.sc + 1, y = rm.at(6.5);
        mb.pushTransform(F(cs, y, 1.3)); mb.pushTransform(RZ);
        mt(mb, 0xf4f6f7, 0.35); mb.lathe([[1.0, -0.45], [1.3, -0.45], [1.3, 0.45], [1.0, 0.45], [1.0, -0.45]], 28);
        mb.popTransform(); mb.popTransform();
        mt(mb, 0x6fb7c9, 0.5); bx(mb, cs, y, 0.05, 1.15, 0.3, 0.32);
        mt(mb, 0xdfe3e6, 0.4); bx(mb, cs - 1.9, y, 1.8, 0.35, 0.7, 0.85); bx(mb, cs - 3.2, y, 0.3, 0.3, 0, 0.7);
        obc(cs, y, 1.35, 2.6); ob(cs - 2.2, y, 2.0, 0.4, 0.9);
        mt(mb, 0x8d949b, 0.3, 0.8); cy(mb, rm.s1 - 2, rm.at(rm.depth - 1.5), 0.08, 0, 2.6, 8); bx(mb, rm.s1 - 2, rm.at(rm.depth - 2.3), 0.1, 0.8, 2.3, 2.4); mt(mb, 0xf4f6f7, 0.4); bx(mb, rm.s1 - 2, rm.at(rm.depth - 3), 0.25, 0.2, 1.8, 2.3);
      } },
      { u0: -26, u1: -12, band: 'f', arch: true, label: 'DENTAL', door: -19, glass: 'win', floor: 0xcfe3e8, fill: (mb, rm) => {
        const cs = rm.sc, y = rm.at(6);
        mt(mb, 0x6fb7c9, 0.5); bx(mb, cs, y, 0.35, 0.35, 0.4, 0.55); bx(mb, cs + 0.45, y, 0.45, 0.3, 0.55, 0.7); bx(mb, cs - 0.4, y, 0.1, 0.3, 0.55, 1.3);
        mt(mb, 0x8d949b, 0.3, 0.8); bx(mb, cs + 0.3, y + 0.6, 0.03, 0.03, 0, 1.8); bx(mb, cs + 0.3, y + 0.3, 0.03, 0.3, 1.8, 1.83);
        mt(mb, 0xffffff, 0.3, 0, 0.5); bx(mb, cs + 0.3, y, 0.12, 0.08, 1.7, 1.78); ob(cs, y, 0.9, 0.7, 1.3);
        mt(mb, 0xe9ecee, 0.4); bxs(mb, rm.s0 + 0.8, rm.s1 - 0.8, rm.at(rm.depth - 0.4), 0.3, 0, 0.9); ob(rm.sc, rm.at(rm.depth - 0.4), rm.hs - 0.8, 0.35, 0.9);
      } },
      { u0: -12, u1: 8.7, band: 'f', label: 'CLINICAL LAB', door: -2, glass: 'win', fill: (mb, rm) => fLabBench(mb, rm) },
      { u0: 12.3, u1: 28, band: 'f', label: 'PHARMACY · SHIELDED VAULT', door: 20, fill: (mb, rm) => {
        fShelves(mb, Object.assign({}, rm, { hs: rm.hs - 2.5, sc: rm.sc - 2.5 }), 3, [0xf4f6f7, 0x6fb7c9, 0xffffff, 0xff7a1a], 2.2, 3);
        mt(mb, 0xe9ecee, 0.4); bx(mb, rm.s1 - 1.8, rm.at(rm.depth - 1), 1.2, 0.6, 0, 2.2); mt(mb, 0x9fefff, 0.2, 0, 0.3); bx(mb, rm.s1 - 1.8, rm.at(rm.depth - 1.62), 1.0, 0.02, 1.0, 1.9); ob(rm.s1 - 1.8, rm.at(rm.depth - 1), 1.3, 0.7, 2.2);
      } },
      { u0: 28, u1: 44, band: 'f', label: 'COUNSELING', door: 36, floor: 0x9a8a78, fill: (mb, rm) => {
        for (const f of [-1, 1]) { mt(mb, 0x8a6a5a, 0.85); bx(mb, rm.sc + f * 1.4, rm.at(6), 0.45, 0.45, 0, 0.45); bx(mb, rm.sc + f * 1.85, rm.at(6), 0.08, 0.45, 0.45, 0.95); ob(rm.sc + f * 1.4, rm.at(6), 0.5, 0.5, 0.9); }
        mt(mb, 0x9aa0a6, 0.6, 0, 0, 5); cy(mb, rm.s1 - 1.5, rm.at(rm.depth - 1), 0.4, 0, 0.5, 12); obc(rm.s1 - 1.5, rm.at(rm.depth - 1), 0.45, 1);
        H.veg.add('fern', geo.cyl(wrapS(rm.s1 - 1.5) / R, rm.at(rm.depth - 1), FR - 0.5), { zone: Z, scale: 0.8 });
        mt(mb, 0xffe0b0, 0.3, 0, 0.6); cy(mb, rm.s0 + 1.2, rm.at(rm.depth - 1), 0.18, 1.4, 1.7, 12); mt(mb, 0x3a3f45, 0.5); cy(mb, rm.s0 + 1.2, rm.at(rm.depth - 1), 0.02, 0, 1.4, 6);
      } },
      { u0: 44, u1: 66, band: 'f', label: 'PHYSIO · REHAB', door: 55, glass: 'win', floor: 0x3a3f45, fill: (mb, rm) => {
        mt(mb, 0x8d949b, 0.4, 0.8, 0, 2); for (const f of [-0.5, 0.5]) { bxs(mb, rm.sc - 3, rm.sc + 3, rm.at(6) + f, 0.03, 0.9, 0.95); for (const e of [-3, 0, 3]) bx(mb, rm.sc + e, rm.at(6) + f, 0.03, 0.03, 0, 0.9); }
        ob(rm.sc, rm.at(5.5), 3.1, 0.1, 1); ob(rm.sc, rm.at(6.5), 3.1, 0.1, 1);
        mt(mb, 0x2f6fb0, 0.9); bx(mb, rm.s1 - 4, rm.at(10), 2, 1, 0, 0.03);
        mt(mb, 0x2a2e33, 0.6); bx(mb, rm.s0 + 3, rm.at(10), 0.45, 1.0, 0, 0.2); ob(rm.s0 + 3, rm.at(10), 0.5, 1.05, 1.3);
      } },
      { u0: -66, u1: -46, band: 'b', label: 'WARD', door: -56, glass: 'win', floor: 0xcfe3e8, fill: (mb, rm) => fBeds(mb, rm, 4) },
      { u0: -46, u1: -34, band: 'b', label: 'ISOLATION 1', door: -40, slide: true, glass: 'win', frame: 0xc0282a, accent: 0xc0282a, floor: 0xcfe3e8, fill: (mb, rm) => {
        fBeds(mb, Object.assign({}, rm, { hs: 2, s0: rm.sc - 2 }), 1, 3); mt(mb, 0xdfe3e6, 0.5); wall(mb, 's', rm.at(4), rm.s0, rm.s1, 3, [{ a: rm.sc - 0.6, b: rm.sc + 0.6, k: 'door' }]);
        mt(mb, 0xff3b30, 0.3, 0, 0.8); bx(mb, rm.sc, rm.at(0) - rm.inw * 0.14, 0.2, 0.02, 2.5, 2.6);
      } },
      { u0: -34, u1: -22, band: 'b', label: 'ISOLATION 2', door: -28, slide: true, glass: 'win', frame: 0xc0282a, accent: 0xc0282a, floor: 0xcfe3e8, fill: (mb, rm) => {
        fBeds(mb, Object.assign({}, rm, { hs: 2, s0: rm.sc - 2 }), 1, 3); wall(mb, 's', rm.at(4), rm.s0, rm.s1, 3, [{ a: rm.sc - 0.6, b: rm.sc + 0.6, k: 'door' }]);
        mt(mb, 0x2ecc71, 0.3, 0, 0.8); bx(mb, rm.sc, rm.at(0) - rm.inw * 0.14, 0.2, 0.02, 2.5, 2.6);
      } },
      { u0: -22, u1: -12, band: 'b', label: 'MORGUE', door: -17, fill: (mb, rm) => {
        mt(mb, 0xc9ced3, 0.3, 0.8, 0, 2); bx(mb, rm.sc, rm.at(rm.depth - 0.6), 2.4, 0.6, 0, 2.2);
        mt(mb, 0x8d949b, 0.3, 0.8, 0, 2); for (const hh of [0.3, 1.2]) bx(mb, rm.sc, rm.at(rm.depth - 1.22), 1.1, 0.02, hh, hh + 0.75);
        mt(mb, 0x2a2e33, 0.4); for (const hh of [0.65, 1.55]) bx(mb, rm.sc, rm.at(rm.depth - 1.24), 0.3, 0.02, hh, hh + 0.05); ob(rm.sc, rm.at(rm.depth - 0.6), 2.5, 0.7, 2.2);
      } },
      { u0: -12, u1: 24, band: 'b', label: 'DATA HALL A', door: 6, glass: 'glass', floor: 0x5d646b, fill: (mb, rm) => { for (const t of [3.2, 7.2, 11]) rackRow(mb, rm, t, 0); } },
      { u0: 24, u1: 40, band: 'b', label: 'UV-B BOOTH · STAFF', door: 32, fill: (mb, rm) => {
        mt(mb, 0xdfe3e6, 0.5); bx(mb, rm.s0 + 3, rm.at(rm.depth - 1.6), 0.5, 1.0, 0.3, 0.6); bx(mb, rm.s0 + 3, rm.at(rm.depth - 0.8), 0.5, 0.2, 0.6, 1.1); ob(rm.s0 + 3, rm.at(rm.depth - 1.4), 0.6, 1.2, 1.1);
        mt(mb, 0xc8a0ff, 0.2, 0, 0.9); bx(mb, rm.s0 + 3, rm.at(rm.depth - 1.6), 0.7, 1.1, 2.7, 2.75);
        fDesks(mb, Object.assign({}, rm, { s0: rm.sc, hs: rm.hs / 2, sc: rm.sc + rm.hs / 2 }), 2);
      } },
      { u0: 40, u1: 66, band: 'b', label: 'MEDICAL STORES', door: 53, fill: (mb, rm) => fShelves(mb, rm, 3, [0xf4f6f7, 0x6fb7c9, 0xffffff, 0xc0282a], 2.2, 2.5) },
    ], { skipEnd: [true, false], sign: 'MEDICAL CENTRE · HAVEN A ↓', liftU: 11.9, stripe: 0xc0282a, extra: (mb, Wm) => {
      // Note: on the vestibule face of the clinical-lab partition (wall centre u 8.7, face 8.8).
      const cp = H.panel.create(512, 288, statusDraw('Clinic', 'core', true));
      const pp = geo.cyl(wrapS(Wm.S(8.84)) / R, 6.5, FR - 1.6);
      mountPanel(mb, cp, { pos: pp, normal: geo.tangent(pp), width: 1.5, mount: 'wall', wallGap: 0.04, site: 'clinic-panel', label: 'CLINIC' });
      mt(mb, 0xc0282a, 0.5); bx(mb, Wm.S(8.82), 6.5, 0.02, 1.0, 2.5, 2.58);
      // Note: Ring Deck exit blades for the Medical hall: one just inside the Home Core door (ahead along the hall), a two-faced one at the portal corridor mouth, and a stairs plate at the landing.
      hangBlade(mb, Wm.S(-58), 0, 't-', 'RING DECK', { s: Wm.S(10.5), y: 2 }, { s: Wm.S(-62), y: 0 }, FR);
      hangBlade(mb, Wm.S(-25), 0, 't-', 'RING DECK', { s: Wm.S(10.5), y: 2 }, { s: Wm.S(-40), y: 0 }, FR);
      hangBlade(mb, Wm.S(10.5) - 0.06, 0, 't-', 'RING DECK', { s: Wm.S(10.5), y: 20 }, { s: Wm.S(4), y: 0 }, FR);
      hangBlade(mb, Wm.S(10.5) + 0.06, 0, 't+', 'RING DECK', { s: Wm.S(10.5), y: 20 }, { s: Wm.S(17), y: 0 }, FR);
      landingPlate(mb, LEVELS.medical.sP, 1, FR);
    } });
    placeAt.clinic = { s: med.S(-60), y: 0, rho: FR, look: [1, 0, 0.02], sLook: med.S(0) };
    // Note: deck-side clinic status panel on the medical portal's lift house.
    const cp2 = H.panel.create(512, 288, (ctx, w, h) => H.panel.drawStatus(ctx, w, h, { title: 'Clinic · Medical Centre ↓', where: 'core' }));
    const mp = geo.deckPoint(wrapS(LEVELS.medical.sP + 15) / R, 18.68, 1.9).pos;
    mountPanel(chOf(LEVELS.medical.sP + 15).L0, cp2, { pos: mp, normal: [0, -1, 0], width: 1.4, mount: 'wall', wallGap: 0.02, site: 'lifthouse-panel', label: 'CLINIC DECK' });
  }

  // ------------------------------------------------------------------ B->C: science wing and observatory on deck; containment suite, microbiology and ECLSS-B below deck
  function progLabs() {
    const labR = (u0, u1, label, door) => ({ u0, u1, band: 'b', label, door, glass: 'glass', floor: 0xd8dcdf, fill: (mb, rm) => { fLabBench(mb, rm); shelf(mb, rm.s0 + 3, rm.at(rm.depth - 0.4), 2, 0.3, 2.2, 5, binFill([0xf4f6f7, 0xff7a1a, 0x7d858d])); ob(rm.s0 + 3, rm.at(rm.depth - 0.4), 2.1, 0.35, 2.2); } });
    const Sw = deckWing('science', { entry: 0, code: 'S2 · SCIENCE · PRESSURE DOOR', stripe: 0x6fb7c9, rooms: [
      { u0: -64, u1: -44, band: 'f', label: 'TELEOP SUITE', arch: true, door: -54, win: 'high', floor: 0x3a3f45, fill: (mb, rm) => {
        for (let q = -1; q <= 1; q++) wallScreen(mb, rm.sc + q * 3.6, rm.at(rm.depth - 0.15), 1.65, 3.2, 1.3, rm.face);
        for (let q = -1; q <= 1; q++) console1(mb, rm, rm.sc + q * 3.6, 2.6);
        mt(mb, 0xe0b000, 0.5, 0.2); hc(mb, rm.s0 + 1.8, rm.at(1.6), 0.9, 0.5, 2.0, 'y', 16); saddles(mb, rm.s0 + 1.8, rm.at(1.6), 0.9, 0.5, 2.0, 'y'); ob(rm.s0 + 1.8, rm.at(1.6), 0.55, 1.1, 1.4);
      } },
      { u0: -44, u1: -22, band: 'f', label: 'LAB 5 · INSTRUMENTS', door: -33, win: 'win', fill: (mb, rm) => fDesks(mb, rm, 5) },
      { u0: -22, u1: -1.8, band: 'f', label: 'MICROSCOPY', door: -12, win: 'win', fill: (mb, rm) => fDesks(mb, rm, 4, undefined, 0xf4f6f7) },
      { u0: 1.8, u1: 22, band: 'f', label: 'SCIENCE OFFICES', arch: true, door: 12, win: 'win', fill: (mb, rm) => fDesks(mb, rm, 5) },
      { u0: 22, u1: 44, band: 'f', label: 'INSTRUMENT SHOP', door: 33, win: 'high', fill: (mb, rm) => { table(mb, rm.sc, rm.at(2.5), 3.5, 0.6, 0.9, 0x8a7a5a); ob(rm.sc, rm.at(2.5), 3.6, 0.7, 1); shelf(mb, rm.sc, rm.at(rm.depth - 0.4), rm.hs - 2, 0.3, 2.2, 5, binFill(CRATE_COLS)); ob(rm.sc, rm.at(rm.depth - 0.4), rm.hs - 1.9, 0.35, 2.2); } },
      { u0: 44, u1: 64, band: 'f', label: 'SAMPLE RECEIVING', door: 54, win: 'win', fill: (mb, rm) => {
        mt(mb, 0xc9ced3, 0.3, 0.5); bx(mb, rm.sc, rm.at(rm.depth - 0.9), 2.5, 0.6, 0.9, 2.0); mt(mb, 0xdfe3e6, 0.4); bx(mb, rm.sc, rm.at(rm.depth - 0.9), 2.6, 0.7, 0, 0.9);
        mt(mb, 0x16181b, 0.6); for (let q = -2; q <= 2; q++) hc(mb, rm.sc + q * 0.9, rm.at(rm.depth - 1.52), 1.4, 0.13, 0.03, 'y', 14); ob(rm.sc, rm.at(rm.depth - 0.9), 2.7, 0.8, 2);
      } },
      labR(-64, -36, 'LAB 1 · GEOLOGY', -50), labR(-36, -8, 'LAB 2 · BIOLOGY', -22), labR(-8, 20, 'LAB 3 · CHEMISTRY', 6), labR(20, 42, 'LAB 4 · PLANETARY', 31),
      { u0: 42, u1: 64, band: 'b', label: 'SAMPLE STORE', door: 53, glass: 'win', fill: (mb, rm) => { fShelves(mb, rm, 3, [0xc9ced3, 0xff7a1a, 0x7d858d, 0x3f6e9a], 2.4, 2.2); } },
    ] });
    placeAt.labs = { s: Sw.S(-62), y: Sw.hallY, look: [1, 0, 0.02] };
    // Note: observatory: control rooms in front, the telescope hall behind a full-height window facing the -Y vault glass.
    const Ob = deckWing('observatory', { entry: -12, code: 'S2 · OBSERVATORY', stripe: 0x3f6e9a, rooms: [
      { u0: -22, u1: -13.8, band: 'f', label: 'PLATE ARCHIVE', win: 'high', door: -18, fill: (mb, rm) => fShelves(mb, rm, 1, [0x7d858d, 0xc9ced3, 0x3f6e9a], 2.2, 3) },
      { u0: -10.2, u1: 6, band: 'f', label: 'CONTROL ROOM', arch: true, door: -2, win: 'win', floor: 0x3a3f45, fill: (mb, rm) => {
        // Note: desks keep to the left 12.6 m so the last chair stays clear of the holo table.
        fDesks(mb, Object.assign({}, rm, { s1: rm.s1 - 3.6, hs: rm.hs - 1.8, sc: rm.sc - 1.8 }), 3);
        mt(mb, 0x3a3f45, 0.4, 0.5); cy(mb, rm.s1 - 3, rm.at(3.2), 0.3, 0, 0.8, 10); cy(mb, rm.s1 - 3, rm.at(3.2), 1.1, 0.8, 0.9, 24);
        mt(mb, 0x6fe0ff, 0.2, 0, 0.35, 45); cy(mb, rm.s1 - 3, rm.at(3.2), 1.0, 0.9, 0.91, 24);
        mt(mb, 0x3fb0c0, 0.3, 0, 0.35); mb.sphere(0.3, 16, 12, { center: geo.cyl(wrapS(rm.s1 - 3) / R, rm.at(3.2), R - 1.4) }); obc(rm.s1 - 3, rm.at(3.2), 1.15, 1.0);
      } },
      { u0: 6, u1: 22, band: 'f', label: 'DARK ROOM · OPTICS', door: 14, fill: (mb, rm) => { table(mb, rm.sc, rm.at(3.5), 3.0, 0.6, 0.9, 0x3a3f45); ob(rm.sc, rm.at(3.5), 3.1, 0.7, 1); } },
      { u0: -22, u1: 22, band: 'b', label: 'TELESCOPE HALL', door: 0, slide: true, glass: 'glass', backWin: 'glass', h: 7.2, floor: 0x5d646b, dim: true, fill: (mb, rm) => {
        const os = rm.sc, ya = rm.at(3.5), yb = rm.at(17.6), yc = rm.at(12.5);
        mt(mb, 0x9aa3ab, 0.5, 0.6, 0, 42); bxs(mb, os - 18, os + 18, (ya + yb) / 2, Math.abs(yb - ya) / 2, 0, 0.35);
        grounds.push({ s0: os - 18, s1: os + 18, y0: Math.min(ya, yb), y1: Math.max(ya, yb), h: 0.35, surface: 'metal' });
        mt(mb, 0xc9ced3, 0.35, 0.8, 0, 2);
        for (const hh of [1.45, 0.9]) mb.tube([geo.cyl(wrapS(os - 18) / R, yb - rm.inw * 0.3, R - hh), geo.cyl(wrapS(os + 18) / R, yb - rm.inw * 0.3, R - hh)], 0.035, 6);
        for (let q = -18; q <= 18; q += 3) cy(mb, os + q, yb - rm.inw * 0.3, 0.03, 0.35, 1.45, 6);
        ob(os, yb - rm.inw * 0.3, 18, 0.15, 1.5);
        mt(mb, 0x3a3f45, 0.4, 0.6); cy(mb, os, yc, 1.3, 0.35, 1.8, 20);
        mt(mb, 0xdfe3e6, 0.4, 0.3); bx(mb, os - 1.4, yc, 0.2, 0.6, 1.8, 4.2); bx(mb, os + 1.4, yc, 0.2, 0.6, 1.8, 4.2);
        mt(mb, 0xf4f6f7, 0.3, 0.2); hc(mb, os, yc + rm.inw * 1.0, 3.6, 1.0, 7.5, 'y', 24);
        mt(mb, 0x1b1d20, 0.3, 0.5); hc(mb, os, yc + rm.inw * 4.8, 3.6, 1.02, 0.15, 'y', 24);
        mt(mb, 0x8d949b, 0.35, 0.8, 0, 2); hc(mb, os, yc - rm.inw * 3.0, 3.6, 1.15, 0.5, 'y', 24);
        mt(mb, 0x3a3f45, 0.4); bx(mb, os, yc - rm.inw * 3.6, 0.45, 0.35, 3.2, 4.0);
        mt(mb, 0xff7a1a, 0.5); hc(mb, os, yc - rm.inw * 3.0, 3.6, 1.17, 0.06, 'y', 24);
        obc(os, yc, 1.5, 4.5);
        // Note: observation benches on the platform facing the glass (X28 seats), clear of the telescope pier and the stair.
        for (const q of [-13, -8, 8, 13]) {
          const by = yb - rm.inw * 1.9;
          if (KIT) kitAdd('bench', os + q, by, 0.35, faceInOf(rm), { w: 1.8, d: 0.45, h: 0.45, color: 0x8a6f52 });
          else { mt(mb, 0x8a6f52, 0.6); bx(mb, os + q, by, 0.9, 0.22, 0.77, 0.8); mt(mb, 0x4f565d, 0.5, 0.6); for (const e of [-0.75, 0.75]) bx(mb, os + q + e, by, 0.03, 0.18, 0.35, 0.77); }
          addSeat(os + q, by, 0.45, faceInOf(rm), { floor: 0.35, w: 0.6, front: 0.62 });
          ob(os + q, by, 0.95, 0.27, 0.35 + 0.5);
        }
        lod(6, os, (m) => { mt(m, 0xf4f6f7, 0.4); bx(m, os, yc + rm.inw * 1.0, 1.0, 3.8, 2.6, 4.6); });
      } },
    ] });
    placeAt.observatory = { s: Ob.S(-14), y: Ob.Y(17.5), rho: R - 0.35, look: [0.8, -0.55, 0.12] };
    // Note: containment suite below deck: a third barrier (deck slab, rigid bulkheads) around the Class III line, away from the open hall volume.
    const ctn = level('containment', [
      { u0: -60, u1: -22, band: 'x', label: 'ECLSS-B · BACKUP LIFE SUPPORT', door: 'hall', slide: true, fill: (mb, rm) => {
        for (let q = 0; q < 5; q++) { const s = rm.s0 + 4 + q * 6.5; mt(mb, 0xdfe3e6, 0.5, 0, 0, 44); bx(mb, s, -9, 1.4, 1.2, 0, 2.6); mt(mb, 0x3a3f45, 0.4, 0.6); hc(mb, s, -7.75, 1.6, 0.6, 0.05, 'y', 20); ob(s, -9, 1.5, 1.3, 2.6); }
        for (let q = 0; q < 4; q++) tank(mb, rm.s0 + 5 + q * 7, 9, 1.1, 0, 2.6, 0xe9ecee, q % 2 ? 0x2f6fb0 : 0x2e8a4a);
        mt(mb, 0xc9ced3, 0.35, 0.8); for (const y of [-5.6, 5.6]) hc(mb, rm.sc, y, 2.6, 0.12, rm.hs * 2 - 2, 's', 8);
        for (const y of [-5.6, 5.6]) hangers(mb, rm, y, 2.72, 3.0);
        cabinets(mb, rm.s1 - 2, 0.9, 1, 't-'); cabinets(mb, rm.s0 + 2, 3.5, 1, 't+');
      } },
      { u0: -22, u1: 8.7, band: 'f', label: 'MICROBIOLOGY', door: -6, glass: 'win', fill: (mb, rm) => fLabBench(mb, rm) },
      { u0: 12.3, u1: 29, band: 'f', label: 'QUARANTINE Q1 · 21 DAYS', door: 20, glass: 'win', fill: (mb, rm) => qCabin(mb, rm) },
      { u0: 29, u1: 46, band: 'f', label: 'QUARANTINE Q2', door: 37, glass: 'win', fill: (mb, rm) => qCabin(mb, rm) },
      { u0: 46, u1: 63, band: 'f', arch: true, label: 'QUARANTINE Q3', door: 54, glass: 'win', fill: (mb, rm) => qCabin(mb, rm) },
      { u0: 63, u1: 80, band: 'f', label: 'QUARANTINE COMMONS', door: 71, fill: (mb, rm) => { table(mb, rm.sc, rm.at(6), 1.6, 0.6); for (let q = -1; q <= 1; q++) for (const f of [-1, 1]) chair(mb, rm.sc + q * 1.0, rm.at(6) + f * 0.9, 0x6b7359, undefined, f > 0 ? 'y-' : 'y+'); ob(rm.sc, rm.at(6), 1.7, 0.7, 0.9); wallScreen(mb, rm.sc, rm.at(rm.depth - 0.15), 1.6, 2.0, 1.1, rm.face, true); } },
      { u0: -22, u1: 0, band: 'b', label: 'SUIT-UP · CHANGE', door: -11, fill: (mb, rm) => { fLockers(mb, rm, 12); fBench(mb, rm, 4.5, 6); for (let q = 0; q < 4; q++) suit(mb, rm.s0 + 2 + q * 1.4, rm.at(rm.depth - 1.2)); } },
      { u0: 0, u1: 12, band: 'b', label: 'STEP 1 · −15 PA', door: 6, slide: true, link: true, frame: 0xc0282a, accent: 0xc0282a, glass: 'win', floor: 0xe6d8c8, fill: (mb, rm) => fLockers(mb, rm, 6) },
      { u0: 12, u1: 24, band: 'b', label: 'STEP 2 · −30 PA', door: null, link: true, frame: 0xc0282a, accent: 0xc0282a, floor: 0x9aa3ab, fill: (mb, rm) => {
        mt(mb, 0xc9ced3, 0.3, 0.8); for (let q = 0; q < 3; q++) { cy(mb, rm.sc - 3 + q * 3, rm.at(6), 0.15, 2.7, 2.8, 12); cy(mb, rm.sc - 3 + q * 3, rm.at(6), 0.03, 2.8, 3.0, 6); }
        mt(mb, 0x9fefff, 0.2, 0, 0.12); bxs(mb, rm.s0 + 0.5, rm.s1 - 0.5, rm.at(6), 1.4, 0, 0.01);
      } },
      { u0: 24, u1: 60, band: 'b', label: 'GLOVEBOX LAB · −45 PA', door: null, glass: 'win', floor: 0xe6d8c8, fill: (mb, rm) => {
        const yy = rm.at(rm.depth - 1.4), s = rm.sc + 2;
        mt(mb, 0xdfe3e6, 0.4); bxs(mb, s - 9, s + 9, yy, 0.8, 0, 0.9);
        mt(mb, 0xc9ced3, 0.3, 0.5); bxs(mb, s - 8.8, s + 8.8, yy, 0.7, 0.9, 2.1);
        mt(mb, 0x9fefff, 0.1, 0, 0.12); bxs(mb, s - 8.6, s + 8.6, yy - rm.inw * 0.71, 0.01, 1.1, 2.0);
        mt(mb, 0x16181b, 0.6); for (let q = -9; q <= 9; q += 2) hc(mb, s + q * 0.8, yy - rm.inw * 0.73, 1.4, 0.13, 0.03, 'y', 14);
        mt(mb, 0xff7a1a, 0.5); bxs(mb, s - 8.85, s + 8.85, yy, 0.72, 2.1, 2.15);
        ob(s, yy, 9, 0.85, 2.2);
        mt(mb, 0xc0282a, 0.5); bx(mb, rm.s1 - 2, rm.at(3), 0.8, 0.5, 0, 1.0); ob(rm.s1 - 2, rm.at(3), 0.9, 0.6, 1.0);
      } },
      { u0: 60, u1: 80, band: 'b', label: 'AUTOCLAVE · WASTE', door: 70, fill: (mb, rm) => {
        mt(mb, 0xc9ced3, 0.3, 0.8, 0, 2); hc(mb, rm.sc, rm.at(rm.depth - 1.5), 1.2, 1.1, 5, 's', 20); saddles(mb, rm.sc, rm.at(rm.depth - 1.5), 1.2, 1.1, 5); ob(rm.sc, rm.at(rm.depth - 1.5), 2.6, 1.2, 2.3);
        mt(mb, 0xc0282a, 0.5); for (let q = 0; q < 4; q++) cy(mb, rm.s0 + 2 + q * 1.2, rm.at(3), 0.35, 0, 0.9, 12); ob(rm.s0 + 3.8, rm.at(3), 2.3, 0.45, 0.9);
      } },
    ], { hallU: [-22, 80], sign: 'CONTAINMENT · MICROBIOLOGY · ECLSS-B ↓', liftU: 11.9, stripe: 0xc0282a, extra: (mb, Wc) => {
      const dp = H.panel.create(512, 200, (ctx, w, h, S) => {
        ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h); ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 8);
        ctx.fillStyle = S.ink; ctx.font = `600 22px ${S.sans}`; ctx.textBaseline = 'top'; ctx.fillText('CONTAINMENT · ΔP', 20, 22);
        const t = H.time.real;
        [-15, -30, -45].forEach((v, i) => {
          const x = 30 + i * 160, val = v + Math.sin(t * 0.4 + i) * 1.5;
          ctx.strokeStyle = S.rule; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(x + 55, 130, 50, Math.PI, TAU); ctx.stroke();
          ctx.strokeStyle = S.accent; ctx.beginPath(); ctx.arc(x + 55, 130, 50, Math.PI, Math.PI + (Math.PI * -val) / 60); ctx.stroke();
          // Note: RC16-stillsjudge-4: captions are at least 20 canvas px (8.6 cm em at 2.2 m wide), read frontally from 1.5-3 m; guided-wall-label-check P6 holds the rule.
          ctx.textAlign = 'center'; ctx.fillStyle = S.ink; ctx.font = `600 24px ${S.mono}`; ctx.fillText(val.toFixed(1), x + 55, 136);
          ctx.fillStyle = S.dim; ctx.font = `20px ${S.mono}`; ctx.fillText('STEP ' + (i + 1) + ' · PA', x + 55, 172); ctx.textAlign = 'left';
        });
      });
      const dpp = geo.cyl(wrapS(Wc.S(18)) / R, -1.86, FR - 1.7);
      mountPanel(mb, dp, { pos: dpp, normal: [0, 1, 0], width: 2.2, mount: 'wall', wallGap: 0.04, site: 'containment-dp', label: 'CONTAINMENT DP' });
    } });
    placeAt.containment = { s: ctn.S(-2), y: 1.2, rho: FR, look: [0.6, -1, 0.05] };
  }
  function qCabin(mb, rm) {
    mt(mb, 0xdfe3e6, 0.5); bx(mb, rm.s0 + 1.6, rm.at(rm.depth - 1.1), 0.5, 1.0, 0.2, 0.6); mt(mb, 0xf4f6f7, 0.8); bx(mb, rm.s0 + 1.6, rm.at(rm.depth - 1.1), 0.45, 0.95, 0.6, 0.72); mt(mb, 0xff7a1a, 0.8); bx(mb, rm.s0 + 1.6, rm.at(rm.depth - 1.4), 0.46, 0.55, 0.72, 0.76);
    ob(rm.s0 + 1.6, rm.at(rm.depth - 1.1), 0.55, 1.05, 0.8);
    table(mb, rm.s1 - 2, rm.at(rm.depth - 0.6), 1.0, 0.4, 0.75, 0xe8ebee, undefined, rm.face); chair(mb, rm.s1 - 2, rm.at(rm.depth - 1.4), 0x3f6e9a, undefined, faceInOf(rm)); monitor(mb, rm.s1 - 2, rm.at(rm.depth - 0.5), 0.75, rm.face); ob(rm.s1 - 2, rm.at(rm.depth - 0.6), 1.05, 0.45, 0.9);
    mt(mb, 0xe9ecee, 0.5, 0, 0, 44); bx(mb, rm.sc, rm.at(rm.depth - 1.5), 0.08, 1.5, 0, 2.4); bx(mb, rm.sc + 1.2, rm.at(rm.depth - 3), 1.2, 0.08, 0, 2.4); ob(rm.sc, rm.at(rm.depth - 1.5), 0.12, 1.5, 2.4); ob(rm.sc + 1.2, rm.at(rm.depth - 3), 1.2, 0.12, 2.4);
    mt(mb, 0x3f6e9a, 0.9); bx(mb, rm.s0 + 3.5, rm.at(5), 1.2, 0.8, 0, 0.02);
  }

  // ------------------------------------------------------------------ C->D: grow halls, crop bays, aquaponics / seed vault / stores (all sealed deck buildings)
  function rack(s0, len, y) {
    const tiers = [0.55, 1.3, 2.05], s1 = s0 + len, sm = (s0 + s1) / 2;
    for (let s = s0; s < s1 - 0.01; s += 12) {
      const l = Math.min(12, s1 - s), c = s + l / 2;
      lod(1, c, (mb) => {
        mt(mb, 0xc9ced3, 0.4, 0.7, 0, 2);
        for (let q = s; q <= s + l + 0.01; q += 3) for (const e of [-0.55, 0.55]) bx(mb, q, y + e, 0.03, 0.03, 0, 2.85);
        for (const hh of tiers) {
          mt(mb, 0xe9ecee, 0.5); bx(mb, c, y, l / 2, 0.6, hh - 0.08, hh);
          mt(mb, 0x2a2e33, 0.8); bx(mb, c, y, l / 2 - 0.05, 0.52, hh, hh + 0.06);
        }
        for (const hh of [tiers[1] - 0.14, tiers[2] - 0.14, 2.8]) { mt(mb, 0xffffff, 0.3, 0, 0.55, 46); bx(mb, c, y, l / 2 - 0.1, 0.35, hh - 0.04, hh); }
        mt(mb, 0xc9ced3, 0.4, 0.7); bx(mb, c, y, l / 2, 0.6, 2.8, 2.85);
      });
    }
    const pts = [];
    for (const hh of tiers) for (let s = s0 + 0.5; s < s1; s += 0.9) pts.push(geo.cyl(wrapS(s) / R, y + (H.hash(Math.floor(s * 10)) - 0.5) * 0.3, R - hh - 0.06));
    H.veg.addMany('crops', pts, { zone: Z, scale: 0.42 });
    ob(sm, y, len / 2 + 0.1, 0.65, 2.9);
  }
  function progHydro() {
    const growFront = (tag) => [
      { u0: -45, u1: -31.8, band: 'f', label: 'GOWNING', win: 'high', door: -38, fill: (mb, rm) => { fLockers(mb, rm, 10); fBench(mb, rm, 2.2, 5); } },
      { u0: -28.2, u1: -6, band: 'f', label: 'NUTRIENT MIXING', arch: true, door: -17, glass: 'win', fill: (mb, rm) => {
        for (let q = 0; q < 3; q++) { const s = rm.s0 + 3.5 + q * 6; tank(mb, s, rm.at(3.2), 1.0, 0.2, 2.8); mt(mb, 0x1b2127, 0.6); text(mb, 'NUTRIENT ' + tag + (q + 1), plateM(s, rm.at(3.2) - rm.inw * 1.03, 1.5, rm.face), 0.03); }
        mt(mb, 0x2f6fb0, 0.4, 0.4); hc(mb, rm.s1 - 2.5, rm.at(1.6), 0.6, 0.35, 1.2, 's', 12); saddles(mb, rm.s1 - 2.5, rm.at(1.6), 0.6, 0.35, 1.2); ob(rm.s1 - 2.5, rm.at(1.6), 0.7, 0.4, 0.9);
        // Note: dosing panel on the end wall (nutrient loop EC/pH, ROOM_LAYOUT).
        wallScreen(mb, rm.s1 - 0.1, rm.at(3.6), 1.6, 1.0, 0.56, 't-', true);
      } },
      { u0: -6, u1: 16, band: 'f', label: 'HARVEST · PACKING', door: 5, win: 'win', fill: (mb, rm) => { table(mb, rm.sc, rm.at(2.6), 3.5, 0.7, 0.9, 0xe9ecee); ob(rm.sc, rm.at(2.6), 3.6, 0.8, 1); for (let q = 0; q < 5; q++) { mt(mb, [0x6b7359, 0x2e8a4a, 0xe0b000][q % 3], 0.6); bx(mb, rm.sc - 3 + q * 1.5, rm.at(2.6), 0.35, 0.25, 0.9, 1.15); } } },
      { u0: 16, u1: 45, band: 'f', label: 'LED CONTROL · SEEDLINGS', door: 30, win: 'high', fill: (mb, rm) => { fCabs(mb, rm, 1); for (let q = 0; q < 3; q++) { mt(mb, 0xe9ecee, 0.5); bx(mb, rm.s0 + 4 + q * 6, rm.at(2.4), 2.2, 0.5, 0, 1.0); mt(mb, 0xffffff, 0.3, 0, 0.5, 46); bx(mb, rm.s0 + 4 + q * 6, rm.at(2.4), 2.1, 0.4, 1.7, 1.74); mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); for (const e of [-2.05, 2.05]) for (const f of [-0.42, 0.42]) bx(mb, rm.s0 + 4 + q * 6 + e, rm.at(2.4) + f, 0.02, 0.02, 1.0, 1.74); ob(rm.s0 + 4 + q * 6, rm.at(2.4), 2.3, 0.6, 1.0); } } },
    ];
    const growBack = (label) => ({ u0: -45, u1: 45, band: 'b', label, door: 0, slide: true, glass: 'glass', h: 5.2, floor: 0x6a6f74, fill: (mb, rm) => {
      for (const t of [2.0, 5.5, 9.0]) for (const [a, b] of [[rm.s0 + 2, rm.sc - 2.2], [rm.sc + 2.2, rm.s1 - 2]]) rack(a, b - a, rm.at(t));
      for (let s = rm.s0 + 4; s < rm.s1; s += 8) far(s, rm.yc, 2, [4.5, 1.2, 3.6], 0.7);
      lod(6, rm.sc, (m) => { mt(m, 0xff8ae8, 0.3, 0, 0.5); bx(m, rm.sc, W0yF(rm), rm.hs - 1, 0.03, 1.0, 3.0); });
    } });
    const W0yF = (rm) => rm.at(-8.02);
    const gA = deckWing('growA', { entry: -30, code: 'S3 · GROW HALL A', stripe: 0x2e8a4a, rooms: [...growFront('A'), growBack('GROW ROOM A')] });
    deckWing('growB', { entry: -30, code: 'S3 · GROW HALL B', stripe: 0x2e8a4a, rooms: [...growFront('B'), growBack('GROW ROOM B')] });
    placeAt.hydroponics = { s: gA.S(-43), y: gA.Y(11.6), look: [1, 0.12, 0.08] };
    const bay = (q) => ({ u0: -62 + q * 31, u1: -31 + q * 31, band: 'b', label: 'CROP BAY ' + (q + 1), door: -46.5 + q * 31, slide: true, glass: 'glass', h: 5.8, floor: 0x6a5a48, fill: (mb, rm) => {
      const pts = [];
      for (const t of [2.0, 5.5, 9.0]) {
        const y = rm.at(t);
        for (const [a, b] of [[rm.s0 + 1.5, rm.sc - 1.3], [rm.sc + 1.3, rm.s1 - 1.5]]) {
          mt(mb, 0x6a5a48, 0.9); bxs(mb, a, b, y, 1.05, 0, 0.5);
          mt(mb, 0xe9ecee, 0.5); bxs(mb, a - 0.1, b + 0.1, y, 1.12, 0.45, 0.5);
          mt(mb, 0xffffff, 0.3, 0, 0.6, 46); bxs(mb, a, b, y, 0.7, 4.95, 5.0);
          ob((a + b) / 2, y, (b - a) / 2 + 0.1, 1.15, 0.55);
          for (let s = a + 0.5; s < b - 0.3; s += 0.8) for (const e of [-0.6, 0, 0.6]) pts.push(geo.cyl(wrapS(s) / R, y + e, R - 0.5));
        }
      }
      H.veg.addMany('crops', pts, { zone: Z, scale: 0.55 });
      // Note: G18: the gantry sweeps the whole bay, so its posts stay out of the wall-plate slab (WALL_FIT.depth) plus the post half width, the plate stand-off and 0.1 m.
      const g = new H.MeshBuilder(512), half = rm.depth / 2 - (WALL_FIT.depth + 0.12 + 0.25);
      mt(g, 0xf4f6f7, 0.4, 0.3, 0, 3);
      for (const z of [-half, half]) g.box([0, 2.3, z], [0.12, 2.3, 0.12]);
      g.box([0, 4.65, 0], [0.15, 0.12, half + 0.1]);
      mt(g, 0xff7a1a, 0.5); g.box([0, 4.4, 2 * (q % 2 ? 1 : -1)], [0.35, 0.25, 0.35]);
      mt(g, 0x8d949b, 0.4, 0.8); g.box([0, 3.7, 2 * (q % 2 ? 1 : -1)], [0.04, 0.5, 0.04]);
      dyn.push({ mesh: g.upload(), s: rm.sc, y: rm.yc, amp: rm.hs - 2.5, spd: 0.05 + q * 0.013, ph: q * 1.7 });
      for (let s = rm.s0 + 4; s < rm.s1; s += 8) far(s, rm.yc, 2, [4.5, 1.2, 3.6], 0.7);
    } });
    const Cb = deckWing('crops', { entry: 0, code: 'S3 · CROP BAYS · SEALED', stripe: 0x2e8a4a, rooms: [
      { u0: -62, u1: -40, band: 'f', label: 'ETHYLENE SCRUBBERS', arch: true, win: 'high', door: -51, fill: (mb, rm) => fCabs(mb, rm, 2, 2.4) },
      { u0: -40, u1: -20, band: 'f', label: 'TISSUE CULTURE', door: -30, win: 'win', fill: (mb, rm) => fLabBench(mb, rm) },
      { u0: -20, u1: -1.8, band: 'f', label: 'MILL · FOOD PROCESSING', door: -11, win: 'win', fill: (mb, rm) => { for (let q = 0; q < 3; q++) { mt(mb, 0xc9ced3, 0.35, 0.6, 0, 2); bx(mb, rm.s0 + 3 + q * 5, rm.at(3), 1.0, 0.8, 0, 1.6); cy(mb, rm.s0 + 3 + q * 5, rm.at(3), 0.5, 1.6, 2.4, 12, undefined, { rTop: 0.15 }); ob(rm.s0 + 3 + q * 5, rm.at(3), 1.1, 0.9, 2.4); } } },
      { u0: 1.8, u1: 20, band: 'f', label: 'INSECT RACKS', door: 11, win: 'high', fill: (mb, rm) => fShelves(mb, rm, 2, [0x6b7359, 0x8a7a5a, 0xf4f6f7], 2.2, 2) },
      { u0: 20, u1: 40, band: 'f', label: 'HARVEST COLD ROOM', win: 'high', door: 30, fill: (mb, rm) => fShelves(mb, rm, 2, [0x2e8a4a, 0x6b7359, 0xe0b000, 0xc0282a], 2.2, 2) },
      { u0: 40, u1: 62, band: 'f', label: 'SEED CLEANING', door: 51, win: 'win', fill: (mb, rm) => { table(mb, rm.sc, rm.at(2.8), 4, 0.6, 0.9); ob(rm.sc, rm.at(2.8), 4.1, 0.7, 1); } },
      bay(0), bay(1), bay(2), bay(3),
    ] });
    placeAt['crop-bays'] = { s: Cb.S(-58), y: Cb.hallY, look: [1, 0.1, 0.03] };
    deckWing('aqua', { entry: -40, code: 'S3 · AQUAPONICS · STORES', stripe: 0x2e8a4a, rooms: [
      { u0: -50, u1: -41.8, band: 'f', label: 'OFFICE', door: -46, win: 'win', fill: (mb, rm) => fDesks(mb, rm, 2) },
      { u0: -38.2, u1: -10, band: 'f', label: 'FEED · HATCHERY', door: -24, win: 'win', fill: (mb, rm) => { for (let q = 0; q < 4; q++) { mt(mb, 0xdfe3e6, 0.4); bx(mb, rm.s0 + 3 + q * 6, rm.at(3), 1.2, 0.6, 0, 0.8); mt(mb, 0x1f6f8a, 0.15, 0, 0.12, 47); bx(mb, rm.s0 + 3 + q * 6, rm.at(3), 1.1, 0.5, 0.8, 1.2); ob(rm.s0 + 3 + q * 6, rm.at(3), 1.3, 0.7, 1.2); } } },
      { u0: -10, u1: 20, band: 'f', label: 'FOOD STORES · DRY', arch: true, win: 'high', door: 5, fill: (mb, rm) => fShelves(mb, rm, 2, CRATE_COLS, 2.4, 2) },
      { u0: 20, u1: 50, band: 'f', label: 'COLD STORES', door: 35, fill: (mb, rm) => { for (let q = 0; q < 4; q++) { const s = rm.s0 + 4 + q * 7; mt(mb, 0xe9ecee, 0.4, 0.2, 0, 3); bx(mb, s, rm.at(rm.depth - 1.2), 3, 1.2, 0, 2.6); mt(mb, 0x8d949b, 0.3, 0.8); bx(mb, s, rm.at(rm.depth - 2.42), 0.9, 0.02, 0.1, 2.2); mt(mb, 0x6fd0ff, 0.3, 0, 0.5); bx(mb, s + 0.7, rm.at(rm.depth - 2.43), 0.08, 0.01, 1.5, 1.6); ob(s, rm.at(rm.depth - 1.2), 3.05, 1.25, 2.6); } } },
      { u0: -50, u1: -10, band: 'b', label: 'AQUAPONICS', door: -30, slide: true, glass: 'glass', fill: (mb, rm) => {
        // Note: glass fish tanks (water surface, caustic bed, swimming tilapia) under grow beds on posts, LED panels hung below the ceiling.
        const gq = [], P = (ss, yy, h) => geo.cyl(wrapS(ss) / R, yy, R - h);
        for (let q = -1; q <= 1; q++) {
          const ss = rm.sc + q * 12, yy = rm.at(5.5), ls = 3.9, ly = 1.3;
          mt(mb, 0xdfe3e6, 0.4); bx(mb, ss, yy, 4.0, 1.4, 0, 0.4);
          mt(mb, 0x5f6b63, 0.9); bx(mb, ss, yy, ls, ly, 0.4, 0.42);
          mt(mb, 0x9aa3ab, 0.35, 0.8, 0, 2);
          for (const a of [-1, 1]) for (const b of [-1, 1]) bx(mb, ss + a * (ls + 0.03), yy + b * (ly + 0.03), 0.04, 0.04, 0.4, 1.55);
          for (const b of [-1, 1]) bx(mb, ss, yy + b * (ly + 0.03), ls + 0.07, 0.04, 1.5, 1.55);
          for (const a of [-1, 1]) bx(mb, ss + a * (ls + 0.03), yy, 0.04, ly + 0.07, 1.5, 1.55);
          for (const [a0, b0, a1, b1] of [[-ls, -ly, ls, -ly], [ls, -ly, ls, ly], [ls, ly, -ls, ly], [-ls, ly, -ls, -ly]]) {
            const A = P(ss + a0, yy + b0, 0.42), B = P(ss + a1, yy + b1, 0.42), Cc = P(ss + a1, yy + b1, 1.5), Dd = P(ss + a0, yy + b0, 1.5);
            gq.push(A, B, Cc, A, Cc, Dd);
          }
          const w = [P(ss - ls + 0.02, yy - ly + 0.02, 1.42), P(ss + ls - 0.02, yy - ly + 0.02, 1.42), P(ss + ls - 0.02, yy + ly - 0.02, 1.42), P(ss - ls + 0.02, yy + ly - 0.02, 1.42)];
          H.water.addSurface({ positions: new Float32Array([...w[0], ...w[1], ...w[2], ...w[0], ...w[2], ...w[3]]), kind: 'pool', zone: Z });
          for (const e of [-2.4, 0, 2.4]) H.water.addFish({ center: P(ss + e, yy, 1.42), radius: 0.9, depth: 0.5, spread: 0.25, count: 5, kind: 'tilapia', zone: Z });
          mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); for (const a of [-1, 1]) for (const b of [-1, 1]) bx(mb, ss + a * 3.7, yy + b * 1.1, 0.04, 0.04, 1.55, 1.9);
          mt(mb, 0x6a5a48, 0.9); bx(mb, ss, yy, 4.0, 1.4, 1.9, 2.1);
          mt(mb, 0xffffff, 0.3, 0, 0.5, 46); bx(mb, ss, yy, 3.6, 1.0, 2.95, 3.0);
          mt(mb, 0x8d949b, 0.4, 0.7); for (const a of [-1, 1]) for (const b of [-1, 1]) bx(mb, ss + a * 3.3, yy + b * 0.8, 0.012, 0.012, 3.0, 3.3);
          ob(ss, yy, 4.1, 1.5, 2.1);
          H.veg.addMany('crops', [-3, -1.5, 0, 1.5, 3].map((e) => geo.cyl(wrapS(ss + e) / R, yy, R - 2.1)), { zone: Z, scale: 0.5 });
        }
        const pos = new Float32Array(gq.length * 3);
        gq.forEach((p, k) => pos.set(p, k * 3));
        glassItems.push(H.glass.add({ positions: pos, zone: Z, tint: [0.62, 0.86, 0.88], opacity: 0.16 }));
      } },
      { u0: -10, u1: 20, band: 'b', label: 'SEED VAULT', door: 5, slide: true, glass: 'win', fill: (mb, rm) => {
        const yw = rm.at(rm.depth - 0.16);
        // Note: G18: racks stop a sign band (plate 0.55 m, margins 0.1 m) below the ceiling, so the vault sign has a clear wall; at most 6 tiers.
        const tiers = Math.min(6, Math.floor((rm.h - 0.08 - 0.55 - 0.1 - 0.88) / 0.55) + 1);
        for (let r = 0; r < tiers; r++) for (let q = 0; q < 18; q++) {
          const ss = rm.s0 + 3.95 + q * 1.3, hh = 0.4 + r * 0.55;
          mt(mb, 0xc9ced3, 0.3, 0.8, 0, 2); bx(mb, ss, yw - rm.inw * 0.06, 0.6, 0.06, hh, hh + 0.48);
          mt(mb, 0x2a2e33, 0.5); bx(mb, ss, yw - rm.inw * 0.125, 0.18, 0.005, hh + 0.3, hh + 0.36);
          mt(mb, 0x6fd0ff, 0.3, 0, 0.5); bx(mb, ss + 0.45, yw - rm.inw * 0.125, 0.03, 0.005, hh + 0.31, hh + 0.35);
        }
        sign(mb, rm.sc, yw - rm.inw * 0.1, 3.9, rm.face, 'SEED VAULT · −18 °C', 0.05, 0xf4f6f7, 0x1b2127, R, 0x3f6e9a, { site: 'seed-vault' });
      } },
      { u0: 20, u1: 50, band: 'b', label: 'GRAIN STORES', door: 35, fill: (mb, rm) => { for (let q = 0; q < 4; q++) tank(mb, rm.s0 + 4 + q * 7, rm.at(6), 1.6, 0, 4.4, 0xe9ecee, 0xe0b000); } },
    ] });
  }

  // ------------------------------------------------------------------ D->E: enclosed machine halls with glazed acoustic fronts; Haven D, alt ops and data hall D below deck
  function progPower() {
    const hx = (mb, s, y) => {
      mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); bx(mb, s, y, 1.6, 1.0, 0, 4.5);
      mt(mb, 0x5d646b, 0.4, 0.7); for (let q = -7; q <= 7; q++) bx(mb, s + q * 0.2, y, 0.02, 1.08, 0.4, 4.1);
      mt(mb, 0xff7a1a, 0.5); hc(mb, s, y, 4.8, 0.3, 3.8, 's', 12);
      mt(mb, 0x2f6fb0, 0.5); hc(mb, s, y, 0.9, 0.3, 3.8, 's', 12);
      ob(s, y, 1.9, 1.1, 5);
    };
    const pump = (mb, s, y) => {
      mt(mb, 0x2f6fb0, 0.4, 0.4); hc(mb, s, y, 0.7, 0.45, 1.6, 's', 14);
      mt(mb, 0x3a3f45, 0.4, 0.6); hc(mb, s + 1.2, y, 0.7, 0.38, 0.9, 's', 14); bx(mb, s + 0.3, y, 1.4, 0.5, 0, 0.25);
      // Note: V-044: the riser runs up to the ceiling beam (room ceiling - 0.3 m), never ending in the air.
      mt(mb, 0xc9ced3, 0.35, 0.8); cy(mb, s - 0.3, y, 0.2, 1.1, Math.max(3.0, (CUR_CEIL || 3.3) - 0.3), 10);
      ob(s + 0.3, y, 1.5, 0.55, 1.2);
    };
    const machFront = (tag) => [
      { u0: -34, u1: -21.8, band: 'f', label: 'WORKSHOP', win: 'high', door: -28, fill: (mb, rm) => { table(mb, rm.sc, rm.at(2.5), 3, 0.6, 0.9, 0x8a7a5a); ob(rm.sc, rm.at(2.5), 3.1, 0.7, 1); shelf(mb, rm.sc, rm.at(rm.depth - 0.4), rm.hs - 1.5, 0.3, 2.2, 5, binFill(CRATE_COLS)); ob(rm.sc, rm.at(rm.depth - 0.4), rm.hs - 1.4, 0.35, 2.2); } },
      { u0: -18.2, u1: 6, band: 'f', label: 'CONTROL ROOM ' + tag, svc: 4.4, arch: true, door: -6, glass: 'win', win: 'win', fill: (mb, rm) => { fDesks(mb, rm, 4); cabinets(mb, rm.s1 - 1.2, rm.at(3.2), 1, 't-'); } },
      { u0: 6, u1: 34, band: 'f', label: 'SOUND LOCK · SPARES', win: 'high', door: 20, fill: (mb, rm) => fShelves(mb, rm, 2, CRATE_COLS, 2.4, 2) },
    ];
    const VENT_SLAT = 0x7d858d;
    const machBack = (label) => ({ u0: -34, u1: 34, band: 'b', label, door: 0, slide: true, dw: 3.0, glass: 'glass', h: 10.4, floor: 0x5d646b, fill: (mb, rm) => {
      for (let q = 0; q < 3; q++) hx(mb, rm.s0 + 6 + q * 8, rm.at(3.4));
      for (let q = 0; q < 4; q++) pump(mb, rm.sc + 6 + q * 6, rm.at(3.4));
      cabinets(mb, rm.sc, rm.at(rm.depth - 0.5), 60, rm.face); ob(rm.sc, rm.at(rm.depth - 0.5), 24.8, 0.35, 2.1);
      // Note: V-044: vent grille = pale frame, grating-patterned louvre bed and mid-grey slats; never flat black.
      mt(mb, 0xc9ced3, 0.4, 0.6, 0, 2); for (let q = -3; q <= 3; q++) { const vs = rm.sc + q * 9, vy = rm.at(rm.depth - 0.1); for (const e of [-1, 1]) { bx(mb, vs, vy, 1.56, 0.09, 5.94 + (e + 1) * 0.78, 6.0 + (e + 1) * 0.78); bx(mb, vs + e * 1.53, vy, 0.03, 0.09, 5.94, 7.56); } }
      mt(mb, 0x9aa3ab, 0.5, 0.6, 0, 42); for (let q = -3; q <= 3; q++) bx(mb, rm.sc + q * 9, rm.at(rm.depth - 0.1), 1.5, 0.08, 6, 7.5);
      mt(mb, VENT_SLAT, 0.5, 0.5, 0, 42); for (let q = -3; q <= 3; q++) for (let v = 0; v < 6; v++) bx(mb, rm.sc + q * 9, rm.at(rm.depth - 0.2), 1.4, 0.02, 6.1 + v * 0.23, 6.18 + v * 0.23);
      mt(mb, 0xc9ced3, 0.35, 0.8); for (const t of [2.2, 7.5]) hc(mb, rm.sc, rm.at(t), 8.2, 0.3, rm.hs * 2 - 2, 's', 10);
      for (const t of [2.2, 7.5]) hangers(mb, rm, rm.at(t), 8.5, rm.h);
      mt(mb, 0xe0b000, 0.5, 0.3); for (const t of [0.8, 9.8]) bxs(mb, rm.s0 + 0.5, rm.s1 - 0.5, rm.at(t), 0.2, 9.4, 9.8);
    } });
    const m1 = deckWing('mh1', { entry: -20, code: 'S4 · MACHINE HALL 1', stripe: 0xe0b000, rooms: [...machFront('1'), machBack('HEAT EXCHANGE')] });
    deckWing('mh2', { entry: -20, code: 'S4 · MACHINE HALL 2', stripe: 0xe0b000, rooms: [...machFront('2'), machBack('RADIATOR LOOP')] });
    const Pw = deckWing('pwr', { entry: -14, code: 'S4 · POWER CONDITIONING · HV', stripe: 0xe0b000, rooms: [
      { u0: -24, u1: -15.8, band: 'f', label: 'HV PERMITS', win: 'high', door: -20, fill: (mb, rm) => fLockers(mb, rm, 6) },
      { u0: -12.2, u1: 24, band: 'f', label: 'POWER CONTROL', svc: true, door: 6, glass: 'win', win: 'win', fill: (mb, rm) => fDesks(mb, rm, 5) },
      { u0: -24, u1: 24, band: 'b', label: 'CONDITIONING CORE', door: -14, slide: true, dw: 3.0, glass: 'glass', h: 12.4, floor: 0x3a3f45, fill: (mb, rm) => {
        const cs = PWR, cyy = PWR_Y;
        mt(mb, 0x3a3f45, 0.4, 0.6); cy(mb, cs, cyy, 4.4, 0, 0.9, 28);
        mt(mb, 0xa8afb6, 0.35, 0.45, 0, 2); cy(mb, cs, cyy, 3.3, 0.9, 11, 28);
        mt(mb, 0x7fdcff, 0.3, 0, 0.9, 48); for (let q = 0; q < 5; q++) cy(mb, cs, cyy, 3.42, 2.2 + q * 1.8, 2.55 + q * 1.8, 28);
        mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); cy(mb, cs, cyy, 3.8, 11, 11.8, 28);
        mt(mb, 0xc9ced3, 0.35, 0.8); const pts = []; for (let a = 0; a <= 40; a++) pts.push(geo.cyl(wrapS(cs + Math.cos((a / 40) * TAU) * 5.0) / R, cyy + Math.sin((a / 40) * TAU) * 5.0, R - 1.1)); mb.tube(pts, 0.04, 6);
        obc(cs, cyy, 5.1, 1.2);
        for (const q of [-1, 1]) { cabinets(mb, cs + q * 15, rm.at(rm.depth - 0.5), 8, rm.face, 2.3); ob(cs + q * 15, rm.at(rm.depth - 0.5), 3.4, 0.35, 2.3); }
        lod(6, cs, (m) => { mt(m, 0x7fdcff, 0.3, 0, 0.6); cy(m, cs, cyy, 3.3, 1, 11, 10); });
        for (let q = 0; q < 5; q++) far(cs + 3.5, cyy, 2.4 + q * 1.8, [1.5, 3.5, 4.5], 1.2);
      } },
    ] });
    placeAt.engineering = { s: Pw.S(-21), y: Pw.Y(9.3), look: [0.9, -0.5, 0.22] };
    placeAt.mh1 = { s: m1.S(-32), y: m1.Y(9.2), look: [1, 0.2, 0.12] };
    // Note: X15 GEN / LOAD / STORE board: reads the core power model (H.env.power) and flips its source tile at each bus transfer.
    const pwFb = { mode: 'SUN', pvMW: 12, loadMW: 7.4, batteryMW: 0, fuelCellMW: 0, socPct: 80, transfer: 0, nextTransferIn: 0 };
    const glsDraw = (ctx, w, h, S) => {
      let pw = H.env.power;
      if (!pw) { const v = H.env.sunVis; pw = pwFb; pw.mode = v > 0.5 ? 'SUN' : 'ECLIPSE'; pw.pvMW = 12 * v; pw.fuelCellMW = v > 0.5 ? 0 : 2.4; pw.batteryMW = pw.loadMW - 0.93 * pw.pvMW - pw.fuelCellMW; }
      const ecl = pw.mode === 'ECLIPSE', blue = '#2f6fb0', e = eclipseInfo(eclI);
      ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h); ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 6);
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillStyle = S.ink; ctx.font = `300 24px ${S.sans}`; ctx.fillText('GEN · LOAD · STORE', 16, 30);
      ctx.fillStyle = S.dim; ctx.font = `11px ${S.mono}`; ctx.fillText('MAIN BUS A/B · 120 V DC RING · ' + H.status.shipTime(), 16, 54);
      const flash = pw.transfer > 0.25 && (H.time.real * 4) % 1 < 0.5;
      ctx.fillStyle = flash ? S.ink : ecl ? blue : S.accent; ctx.fillRect(w - 196, 14, 180, 46);
      ctx.fillStyle = '#ffffff'; ctx.font = `600 14px ${S.sans}`; ctx.textAlign = 'center';
      ctx.fillText(flash ? 'BUS TRANSFER' : ecl ? 'FC + BATTERY ON BUS' : 'PV ARRAYS ON BUS', w - 106, 30);
      ctx.font = `10px ${S.mono}`; ctx.fillText(ecl ? 'ECLIPSE · SUN IN ' + mmss(e.inE ? e.t : 0) : 'ECLIPSE IN ' + mmss(e.inE ? 0 : e.t), w - 106, 48);
      ctx.textAlign = 'left';
      const bar = (y, label, v, mx, col, txt, signed) => {
        ctx.fillStyle = S.dim; ctx.font = `500 12px ${S.sans}`; ctx.fillText(label, 16, y + 7);
        ctx.fillStyle = S.rule; ctx.fillRect(130, y, 250, 14);
        ctx.fillStyle = col;
        if (signed) { const z = 130 + 125, x = Math.max(-1, Math.min(1, v / mx)) * 125; ctx.fillRect(Math.min(z, z + x), y, Math.abs(x), 14); ctx.fillStyle = S.ink; ctx.fillRect(z - 1, y - 2, 2, 18); }
        else ctx.fillRect(130, y, 250 * Math.max(0, Math.min(1, v / mx)), 14);
        ctx.fillStyle = S.ink; ctx.font = `13px ${S.mono}`; ctx.fillText(txt, 392, y + 7);
      };
      ctx.fillStyle = S.ink; ctx.font = `600 11px ${S.sans}`; ctx.fillText('GEN', 16, 80);
      bar(90, 'PV ARRAYS', pw.pvMW, 12, S.accent, pw.pvMW.toFixed(2) + ' MW');
      bar(112, 'FUEL CELLS', pw.fuelCellMW, 3, blue, pw.fuelCellMW.toFixed(2) + ' MW');
      bar(134, 'BATTERY', pw.batteryMW, 4, pw.batteryMW > 0 ? blue : '#2e8a4a', (pw.batteryMW >= 0 ? '+' : '') + pw.batteryMW.toFixed(2) + ' MW', true);
      ctx.fillStyle = S.ink; ctx.font = `600 11px ${S.sans}`; ctx.fillText('LOAD', 16, 166);
      bar(176, 'SHIP LOAD', pw.loadMW, 12, S.ink, pw.loadMW.toFixed(2) + ' MW');
      ctx.fillStyle = S.ink; ctx.font = `600 11px ${S.sans}`; ctx.fillText('STORE', 16, 208);
      bar(218, 'BATTERY SOC', pw.socPct, 100, '#2e8a4a', pw.socPct.toFixed(0) + ' %');
      ctx.fillStyle = S.dim; ctx.font = `11px ${S.mono}`;
      ctx.fillText((pw.batteryMW > 0.02 ? 'DISCHARGING' : 'CHARGING') + '  ·  NEXT TRANSFER ' + mmss(pw.nextTransferIn || 0) + '  ·  TRANSFERS ' + (pw.transfers || 0), 16, 256);
    };
    deckWing('switch', { entry: 0, code: 'S4 · SWITCHGEAR · STORAGE', stripe: 0xe0b000, rooms: [
      { u0: -30, u1: -1.8, band: 'f', label: 'GEN · LOAD · STORE', door: -16, glass: 'win', win: null, fill: (mb, rm) => { fDesks(mb, rm, 3, 2.4); wallPanel(mb, rm, glsDraw, 3.2, 512, 288, 1.75); } },
      { u0: 1.8, u1: 30, band: 'f', label: 'SUBSTATION', win: 'high', door: 16, fill: (mb, rm) => fCabs(mb, rm, 2, 2.3) },
      { u0: -30, u1: 0, band: 'b', label: 'SWITCHGEAR', svc: 4.4, arch: true, door: -15, slide: true, glass: 'glass', h: 7.4, fill: (mb, rm) => fCabs(mb, rm, 3, 2.3, 2.2) },
      { u0: 0, u1: 30, band: 'b', label: 'BATTERY · FUEL CELL HALL', door: 15, slide: true, glass: 'glass', h: 7.4, fill: (mb, rm) => {
        fCabs(mb, Object.assign({}, rm, { hs: rm.hs - 4, sc: rm.sc - 4 }), 2, 2.1, 2.2);
        for (let q = 0; q < 2; q++) { mt(mb, 0xf4f6f7, 0.4, 0.2); hc(mb, rm.s1 - 3, rm.at(3 + q * 5), 1.2, 1.0, 4, 's', 16); saddles(mb, rm.s1 - 3, rm.at(3 + q * 5), 1.2, 1.0, 4); mt(mb, q ? 0x2f6fb0 : 0xc0282a, 0.5); hc(mb, rm.s1 - 3, rm.at(3 + q * 5), 1.2, 1.02, 0.3, 's', 16); ob(rm.s1 - 3, rm.at(3 + q * 5), 2.1, 1.1, 2.3); }
      } },
    ] });
    for (const sg of [-1, 1]) {
      insulatedPipe(segMid(3) - 180, segMid(3) + 20, sg * 40.2, 1.2, 0.45, 0xff7a1a);
      insulatedPipe(segMid(3) - 180, segMid(3) + 20, sg * 40.2, 2.5, 0.35, 0x2f6fb0);
      ob(segMid(3) - 80, sg * 40.2, 100, 0.6, 3); reserve(segMid(3) - 181, segMid(3) + 21, sg * 40.2 - 1, sg * 40.2 + 1);
    }
    // Note: Haven D: second safe haven 180 degrees from Haven A, with alternate ops and data hall D (research OPS-2, OPS-8, OPS-14).
    const hv = level('havenD', [
      { u0: -60, u1: -30, band: 'f', arch: true, label: 'ALT OPS', door: -45, glass: 'glass', floor: 0x7d858d, fill: (mb, rm) => {
        for (let q = 0; q < 4; q++) console1(mb, rm, rm.s0 + 4.5 + q * 6.5, 6);
        opsWall(mb, rm, 1.6, 0.15, [{ n: 2, w: 2.2, h: 1.55, area: ['ops', 'haven'], layout: ['schematic', 'dose'] }], 'ENDURANCE · ALT OPS · HAVEN D');
      } },
      { u0: -30, u1: 8.7, band: 'f', label: 'SHELTER COMMONS · HAVEN D', door: -10, dw: 2.4, floor: 0xbdb8ae, fill: (mb, rm) => {
        for (let r = 0; r < 3; r++) { const s = rm.s0 + 6 + r * 11; table(mb, s, rm.at(6.5), 2.4, 0.5, 0.75, 0xd8dcdf); mt(mb, 0x8d949b, 0.4, 0.6); for (const e of [-1, 1]) bx(mb, s, rm.at(6.5) + e * 1.0, 2.3, 0.18, 0.4, 0.45); ob(s, rm.at(6.5), 2.5, 1.2, 0.9); }
        for (let q = 0; q < 12; q++) { mt(mb, 0x2f6fb0, 0.5, 0.1); cy(mb, rm.s0 + 1 + q * 0.7, rm.at(rm.depth - 0.4), 0.28, 0, 0.9, 12); }
        ob(rm.s0 + 4.9, rm.at(rm.depth - 0.4), 4.2, 0.35, 0.9);
        const st = H.panel.create(512, 288, (ctx, w, h) => H.panel.drawStatus(ctx, w, h, { title: 'Haven D · Shelter', where: 'core' }));
        const pp = geo.cyl(wrapS(rm.sc + 6) / R, rm.at(rm.depth - 0.19), FR - 1.7);
        mountPanel(mb, st, { pos: pp, normal: [0, -rm.inw, 0], width: 1.8, mount: 'wall', wallGap: 0.04, site: 'haven-panel', label: 'HAVEN D' });
      } },
      { u0: 12.3, u1: 30, band: 'f', label: 'GALLEY · STORES', door: 21, fill: (mb, rm) => { mt(mb, 0xc9ced3, 0.35, 0.6, 0, 2); bxs(mb, rm.s0 + 0.6, rm.s1 - 0.6, rm.at(rm.depth - 0.5), 0.4, 0, 0.9); ob(rm.sc, rm.at(rm.depth - 0.5), rm.hs - 0.5, 0.45, 0.9); fShelves(mb, Object.assign({}, rm, { depth: rm.depth - 3 }), 2, CRATE_COLS, 2.2, 2); } },
      { u0: 30, u1: 50, band: 'f', label: 'MED BAY', door: 40, glass: 'win', floor: 0xcfe3e8, fill: (mb, rm) => fBeds(mb, rm, 3) },
      { u0: 50, u1: 70, band: 'f', label: 'SUITS · HULL LOCK', door: 60, fill: (mb, rm) => { for (let q = 0; q < 6; q++) suit(mb, rm.s0 + 2 + q * 1.4, rm.at(3)); roundHatch(mb, rm.s1 - 4, rm.at(rm.depth - 0.22), 1.4, 0.9, rm.face); mt(mb, 0xff8a1a, 0.3, 0, 0.9, 50); cy(mb, rm.s1 - 4, rm.at(rm.depth - 0.3), 0.15, 2.6, 2.8, 10); } },
      { u0: -60, u1: -20, band: 'b', label: 'DATA HALL D', door: -40, glass: 'glass', floor: 0x5d646b, fill: (mb, rm) => { for (const t of [3.2, 7.2, 11]) rackRow(mb, rm, t, 0); } },
      { u0: -20, u1: 10, band: 'b', label: 'BUNKS · 30', door: -5, fill: (mb, rm) => {
        for (const t of [3, 7, 11]) {
          const y = rm.at(t);
          for (let q = 0; q < 5; q++) { const s = rm.s0 + 3 + q * 5.5; mt(mb, 0x8d949b, 0.4, 0.7); for (const a of [-1, 1]) for (const b of [-1, 1]) bx(mb, s + a * 1.0, y + b * 0.45, 0.03, 0.03, 0, 2.2); for (const hh of [0.4, 1.3, 2.1]) { mt(mb, 0xdfe3e6, 0.5); bx(mb, s, y, 1.0, 0.45, hh, hh + 0.08); mt(mb, 0x3f6e9a, 0.8); bx(mb, s, y, 0.95, 0.42, hh + 0.08, hh + 0.16); } ob(s, y, 1.05, 0.5, 2.2); }
        }
      } },
      { u0: 10, u1: 40, band: 'b', label: 'FUEL CELLS · BATTERIES', door: 25, glass: 'win', fill: (mb, rm) => fCabs(mb, rm, 3, 2.1, 2.2) },
      { u0: 40, u1: 70, band: 'b', label: 'HAVEN ECLSS · O2 CANDLES', door: 55, fill: (mb, rm) => { for (let q = 0; q < 4; q++) { const s = rm.s0 + 4 + q * 7; mt(mb, 0xdfe3e6, 0.5, 0, 0, 44); bx(mb, s, rm.at(6), 1.4, 1.2, 0, 2.6); mt(mb, 0x3a3f45, 0.4, 0.6); hc(mb, s, rm.at(6) - rm.inw * 1.25, 1.6, 0.6, 0.05, 'y', 20); ob(s, rm.at(6), 1.5, 1.3, 2.6); } fLockers(mb, rm, 12); } },
    ], { sign: 'HAVEN D · ALT OPS · SHELTER ↓', liftU: 11.9, stripe: 0x2e8a4a });
    placeAt.havenD = { s: hv.S(-50), y: 0, rho: FR, look: [1, 0, 0.02] };
  }

  // ------------------------------------------------------------------ E->F: ECLSS-A air revitalization and water recovery halls
  function progLife() {
    const fanMesh = (() => {
      const g = new H.MeshBuilder(256); mt(g, 0x5d646b, 0.4, 0.6, 0, 2);
      g.cylinder(0.25, 0.3, 12, { y0: -0.15 }); g.transform(RX);
      for (let q = 0; q < 6; q++) {
        const a = (q * TAU) / 6, M = m4.fromAxisAngle(m4.create(), [0, 0, 1], a);
        g.pushTransform(M); g.pushTransform(m4.fromAxisAngle(m4.create(), [0, 1, 0], 0.35)); g.box([0, 0.95, 0], [0.22, 0.75, 0.02]); g.popTransform(); g.popTransform();
      }
      return g.upload();
    })();
    const gasDraw = (ctx, w, h, S) => {
      ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h); ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 10);
      ctx.fillStyle = S.ink; ctx.font = `300 34px ${S.sans}`; ctx.textBaseline = 'top'; ctx.fillText('GAS BALANCE · SHIP ATMOSPHERE', 28, 28);
      const t = H.time.real, st = H.status;
      const rows = [['DECK PRESSURE', st.pressureKPa('ring').toFixed(1), 'kPa'], ['GARDEN PRESSURE', st.pressureKPa('garden').toFixed(1), 'kPa'], ['O2 DECK', st.o2Pct('ring').toFixed(1), '%'],
        ['CO2 DECK', st.co2kPa('ring').toFixed(2), 'kPa'], ['N2O', (0.4 + Math.sin(t * 0.03) * 0.05).toFixed(2), 'ppm'], ['GARDEN NET CO2', (-(2.1 + Math.sin(t * 0.02) * 0.4)).toFixed(1), 't/day'],
        ['CARBON BANK', (61 + Math.sin(t * 0.01) * 2).toFixed(0), '%'], ['LOX RESERVE', '94', '%'], ['NH3 (N2 MAKEUP)', '88', '%']];
      rows.forEach(([a, v, u], i) => { const y = 96 + i * 34; ctx.fillStyle = S.dim; ctx.font = `16px ${S.mono}`; ctx.fillText(a, 28, y); ctx.fillStyle = S.ink; ctx.font = `600 20px ${S.mono}`; ctx.fillText(v + ' ' + u, 330, y - 2); });
      ctx.strokeStyle = S.accent; ctx.lineWidth = 2; ctx.beginPath();
      for (let x = 0; x < 380; x++) { const y = 250 + Math.sin(x * 0.05 + t * 0.2) * 30 + Math.sin(x * 0.013) * 40; if (x) ctx.lineTo(560 + x, y); else ctx.moveTo(560 + x, y); }
      ctx.stroke(); ctx.fillStyle = S.dim; ctx.font = `14px ${S.mono}`; ctx.fillText('CO2 · 24 H', 560, 110);
    };
    const E = deckWing('eclss', { entry: -40, code: 'S5 · ECLSS-A', stripe: 0x2f6fb0, rooms: [
      { u0: -62, u1: -41.8, band: 'f', label: 'ORU SPARES · CALIBRATION', win: 'high', door: -52, fill: (mb, rm) => fShelves(mb, rm, 2, [0xc9ced3, 0x2f6fb0, 0xf4f6f7], 2.4, 2) },
      { u0: -38.2, u1: -8, band: 'f', label: 'ATMOSPHERE CONTROL CENTRE', arch: true, door: -23, glass: 'win', win: null, floor: 0x3a3f45, fill: (mb, rm) => { fDesks(mb, rm, 4, 2.4); wallPanel(mb, rm, gasDraw, 6, 1024, 420, 1.95, { brightness: 1.2, range: 60 }); } },
      { u0: -8, u1: 20, band: 'f', label: 'OXYGEN GENERATION', door: 6, win: 'high', fill: (mb, rm) => fCabs(mb, rm, 2, 2.2) },
      { u0: 20, u1: 40, band: 'f', label: 'BOSCH CO2 REDUCTION', door: 30, fill: (mb, rm) => { for (let q = 0; q < 3; q++) tank(mb, rm.s0 + 4 + q * 6, rm.at(3.2), 1.2, 0, 2.9, 0xe9ecee, 0x3a3f45); } },
      { u0: 40, u1: 62, band: 'f', label: 'TRACE CONTAMINANT CONTROL', win: 'high', door: 51, fill: (mb, rm) => fCabs(mb, rm, 1, 2.2) },
      { u0: -62, u1: 62, band: 'b', label: 'AIR REVITALIZATION', door: -40, slide: true, dw: 3.0, glass: 'glass', h: 11.4, floor: 0x5d646b, fill: (mb, rm) => {
        for (let j = 0; j < 6; j++) {
          const s = rm.s0 + 12 + j * 20, y = rm.at(6.0), yf = rm.at(2.55);
          mt(mb, 0xdfe3e6, 0.5, 0, 0, 44); bx(mb, s, y, 3.4, 3.4, 0, 9.5);
          mt(mb, 0x8d949b, 0.4, 0.6, 0, 2); bx(mb, s, y, 3.5, 3.5, 9.5, 9.8); bx(mb, s, y, 1.4, 1.4, 9.8, 11.3);
          for (const hh of [3.0, 7.0]) {
            mb.pushTransform(F(s, yf - rm.inw * 0.05, hh)); mb.pushTransform(RX);
            mt(mb, 0x3a3f45, 0.4, 0.6); mb.lathe([[2.0, -0.15], [2.0, 0.15], [1.8, 0.15], [1.8, -0.15]], 28);
            mt(mb, 0x16181b, 0.9); mb.disc(1.8, 0.1, 28);
            mb.popTransform(); mb.popTransform();
            mt(mb, 0x8d949b, 0.4, 0.7); for (let q = -4; q <= 4; q++) bx(mb, s + q * 0.42, yf - rm.inw * 0.28, 0.015, 0.015, hh - 1.8, hh + 1.8);
            dyn.push({ mesh: fanMesh, fan: true, s, y: yf - rm.inw * 0.15, h: hh, spd: 2.2 + j * 0.3 });
          }
          mt(mb, 0x1b2127, 0.6); text(mb, 'SCRUBBER ' + (j + 1), plateM(s, yf - rm.inw * 0.02, 9.0, rm.face), 0.07);
          mt(mb, 0x2ecc71, 0.3, 0, 0.6); bx(mb, s + 3, yf - rm.inw * 0.03, 0.08, 0.02, 5.0, 5.2);
          ob(s, y, 3.6, 3.6, 9.8);
          H.emitters.add({ type: 'wind', pos: geo.deckPoint(wrapS(s) / R, yf, 5).pos, radius: 18, gain: 0.5 });
        }
        mt(mb, 0xc9ced3, 0.5, 0.5); bxs(mb, rm.s0 + 1, rm.s1 - 1, rm.at(6.0), 1.4, 10.2, 11.0);
      } },
    ] });
    placeAt['life-support'] = { s: E.S(-44), y: E.Y(8.9), look: [1, 0.22, 0.2] };
    const Wr = deckWing('water', { entry: -30, code: 'S5 · WATER RECOVERY', stripe: 0x2f6fb0, rooms: [
      { u0: -52, u1: -31.8, band: 'f', label: 'WATER QUALITY LAB', door: -42, win: 'win', fill: (mb, rm) => fLabBench(mb, rm) },
      { u0: -28.2, u1: 0, band: 'f', label: 'PUMPS · FILTERS', door: -14, glass: 'win', fill: (mb, rm) => { for (let j = 0; j < 4; j++) { const s = rm.s0 + 4 + j * 6.5, y = rm.at(3); mt(mb, 0x2f6fb0, 0.4, 0.4); cy(mb, s, y, 0.4, 0.2, 1.4, 12); mt(mb, 0x3a3f45, 0.4, 0.6); bx(mb, s, y, 0.6, 0.5, 0, 0.2); mt(mb, 0xe9ecee, 0.4); cy(mb, s + 1.2, y, 0.25, 0, 1.6, 10); cy(mb, s - 1.2, y, 0.25, 0, 1.6, 10); ob(s, y, 1.5, 0.6, 1.6); } } },
      { u0: 0, u1: 26, band: 'f', label: 'RESOURCE RECOVERY', arch: true, door: 13, fill: (mb, rm) => { for (const u of [4.5, 21.5]) tank(mb, rm.s0 + u, rm.at(3.2), 1.6, 0, 2.9, 0xc9ced3, 0x6b5a4a); } },
      { u0: 26, u1: 52, band: 'f', label: 'BRINE · UPA · BPA', win: 'high', door: 39, fill: (mb, rm) => fCabs(mb, rm, 2, 2.3) },
      { u0: -52, u1: 52, band: 'b', label: 'RECYCLING TANKS', door: -26, slide: true, dw: 3.0, glass: 'glass', h: 10.4, floor: 0x5d646b, fill: (mb, rm) => {
        for (const [t, off, tag] of [[2.9, 0, 'A'], [8.1, 6.4, 'B']]) {
          const y = rm.at(t);
          for (let j = 0; j < 8; j++) {
            const s = rm.s0 + 6 + off + j * 12.8;
            if (s > rm.s1 - 3) continue;
            mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); cy(mb, s, y, 2.25, 0, 0.5, 24); cy(mb, s, y, 2.15, 8.5, 9.1, 24);
            mt(mb, 0x2a8aa8, 0.1, 0, 0.12, 47); cy(mb, s, y, 1.9, 0.5, 8.5, 24, undefined, { capTop: false, capBottom: false });
            mt(mb, 0xc9ced3, 0.35, 0.8); for (let q = 0; q < 4; q++) { const a = (q * TAU) / 4 + 0.4; cy(mb, s + Math.cos(a) * 2.1, y + Math.sin(a) * 2.1, 0.06, 0.5, 8.5, 6); }
            mt(mb, 0x2f6fb0, 0.4, 0.3); cy(mb, s, y, 0.18, 9.1, 10.2, 8);
            mt(mb, 0x1b2127, 0.6); text(mb, 'WRT-' + tag + (j + 1), plateM(s, y - rm.inw * 2.27, 0.25, rm.face), 0.04);
            glassCyl(s, y, 2.02, 0.5, 8.5, 20);
            obc(s, y, 2.35, 9.2);
            far(s, y - rm.inw * 2.1, 5, [0.6, 2.4, 3.2], 0.8);
          }
        }
        for (let j = 0; j < 4; j++) H.emitters.add({ type: 'water', pos: geo.deckPoint(wrapS(rm.s0 + 10 + j * 26) / R, rm.yc, 3).pos, radius: 25, gain: 0.6 });
      } },
    ] });
    void Wr;
    H.emitters.add({ type: 'machinery', pos: geo.deckPoint(wrapS(DECKB.eclss.s) / R, 29, 4).pos, radius: 60, gain: 0.7 });
  }

  // ------------------------------------------------------------------ F->A: fabrication hall, hull access (robots/cargo), fenced cargo yard; spares vault below deck
  function progFab() {
    const m = segMid(5);
    // Note: V-056 fabricator kit: navy body, hopper cone, pale front panel with a door seam and handles, a green status lamp and a name plate; one helper builds every unit.
    const fabUnit = (mb, rm, s, name) => {
      const y = rm.at(4), inw = rm.inw, yf = y - inw * 1.0;
      mt(mb, 0x3f6e9a, 0.5, 0.3); bx(mb, s, y, 1.2, 1.0, 0, 1.6);
      mt(mb, 0xc9ced3, 0.4, 0.6); cy(mb, s, y, 1.2, 1.6, 3.2, 14, undefined, { rTop: 0.2 });
      mt(mb, 0xdfe3e6, 0.45, 0.1); bx(mb, s, yf - inw * 0.006, 1.0, 0.006, 0.12, 1.1);
      mt(mb, 0x1b1d20, 0.5); bx(mb, s, yf - inw * 0.012, 0.012, 0.004, 0.12, 1.1);
      mt(mb, 0x9aa1a8, 0.3, 0.9, 0, 2); for (const e of [-1, 1]) bx(mb, s + e * 0.12, yf - inw * 0.02, 0.012, 0.01, 0.5, 0.8);
      mt(mb, 0x52d18c, 0.3, 0, 0.9); bx(mb, s + 1.05, yf - inw * 0.01, 0.05, 0.006, 1.28, 1.38);
      sign(mb, s, yf, 1.4, rm.face, 'FABRICATOR ' + name, 0.022, 0xf4f6f7, 0x1b2127, R, 0x3f6e9a, { site: 'fabricator', depth: 0.05, mount: 'body' });
      ob(s, y, 1.3, 1.1, 3.2);
    };
    const Fb = deckWing('fab', { entry: -40, code: 'S6 · FABRICATION', stripe: 0xff7a1a, rooms: [
      { u0: -56, u1: -41.8, band: 'f', label: 'TOOL CRIB', win: 'high', door: -49, fill: (mb, rm) => fShelves(mb, rm, 2, CRATE_COLS, 2.2, 2) },
      { u0: -38.2, u1: -14, band: 'f', label: 'ELECTRONICS BENCH', arch: true, door: -26, glass: 'win', win: 'win', fill: (mb, rm) => { fDesks(mb, rm, 5, undefined, 0x8a7a5a); for (let q = 0; q < 3; q++) { mt(mb, 0xc0282a, 0.45, 0.2); bx(mb, rm.s0 + 3 + q * 7, rm.at(rm.depth - 1.3), 0.25, 0.12, 0.75, 0.9); } } },
      { u0: -14, u1: 10, band: 'f', label: 'SUIT SHOP', arch: true, door: -2, glass: 'win', win: 'win', fill: (mb, rm) => { mt(mb, 0x8d949b, 0.4, 0.7); bxs(mb, rm.s0 + 2, rm.s1 - 2, rm.at(rm.depth - 1.2), 0.03, 2.0, 2.06); for (let q = 0; q < 8; q++) suit(mb, rm.s0 + 4 + q * 2.2, rm.at(rm.depth - 1.0)); ob(rm.sc, rm.at(rm.depth - 1), rm.hs - 2, 0.4, 2); table(mb, rm.s0 + 4, rm.at(1.8), 2, 0.5, 0.9); ob(rm.s0 + 4, rm.at(1.8), 2.1, 0.6, 1); } },
      { u0: 10, u1: 32, band: 'f', label: 'QA · METROLOGY', arch: true, door: 21, win: 'win', fill: (mb, rm) => { mt(mb, 0x2a2e33, 0.3); bx(mb, rm.sc, rm.at(3), 1.5, 1.0, 0, 0.9); mt(mb, 0x8d949b, 0.3, 0.8); for (const e of [-1.3, 1.3]) bx(mb, rm.sc + e, rm.at(3), 0.06, 0.06, 0.9, 2.0); bx(mb, rm.sc, rm.at(3), 1.4, 0.08, 1.95, 2.05); ob(rm.sc, rm.at(3), 1.6, 1.1, 2.0); fDesks(mb, Object.assign({}, rm, { hs: rm.hs - 5, sc: rm.sc + 5, s0: rm.sc - rm.hs + 10 }), 2); } },
      { u0: 32, u1: 56, band: 'f', label: 'FEEDSTOCK · RECYCLING', door: 44, fill: (mb, rm) => { for (let q = 0; q < 6; q++) { mt(mb, [0x6f8499, 0xc9ced3, 0x8a7a5a][q % 3], 0.5, 0.4); hc(mb, rm.s0 + 1.5 + q * 1.6, rm.at(2.6), 0.5, 0.5, 0.6, 'y', 16); } ob(rm.s0 + 5.5, rm.at(2.6), 4.6, 0.5, 1); fShelves(mb, rm, 1, CRATE_COLS, 2.2); } },
      { u0: -56, u1: 56, band: 'b', label: 'FABRICATION HALL', door: -30, slide: true, dw: 3.0, glass: 'glass', h: 9.4, floor: 0x6a6f74, fill: (mb, rm) => {
        for (let q = 0; q < 4; q++) {
          const ps = rm.s0 + 5 + q * 5, py = rm.at(4);
          mt(mb, 0xe9ecee, 0.4, 0.2); bx(mb, ps, py, 1.3, 1.3, 0, 0.5); bx(mb, ps, py, 1.3, 1.3, 2.5, 2.8);
          mt(mb, 0x8d949b, 0.4, 0.7); for (const a of [-1.25, 1.25]) for (const b of [-1.25, 1.25]) bx(mb, ps + a, py + b, 0.05, 0.05, 0.5, 2.5);
          mt(mb, 0x6a7178, 0.5, 0.8); bx(mb, ps, py, 0.6, 0.6, 0.5, 0.55 + q * 0.12);
          mt(mb, 0x3a3f45, 0.4); bx(mb, ps, py, 0.12, 0.12, 1.3, 1.6);
          mt(mb, 0xff9a40, 0.3, 0, 0.9, 51); mb.sphere(0.06, 8, 6, { center: geo.cyl(wrapS(ps) / R, py, R - 0.6 - q * 0.12) });
          glassQuad(ps - 1.3, ps + 1.3, py - rm.inw * 1.3, py - rm.inw * 1.3, 0.5, 2.5);
          ob(ps, py, 1.4, 1.4, 2.8);
          far(ps, py, 1.2, [4, 2, 0.6], 0.4);
        }
        // Note: F4 service bay: the two process tanks stand east of the Fabrication Hall door axis (u 26), leaving the bay for the console group.
        // Note: V-056 the ops model has one fabricator (fab.printer_a), so the second hopper unit is its feed (guided-prop-kit-check.cjs P4).
        [32, 35.6].forEach((u, k) => fabUnit(mb, rm, rm.s0 + u, ['A', 'A · FEED'][k]));
        mt(mb, 0xe9ecee, 0.4); bx(mb, rm.s0 + 40, rm.at(4), 2.2, 1.6, 0, 2.4); mt(mb, 0x2a3440, 0.15, 0.3, 0.1, 0, NE); bx(mb, rm.s0 + 40, rm.at(4) - rm.inw * 1.62, 1.6, 0.02, 1.0, 2.0); ob(rm.s0 + 40, rm.at(4), 2.3, 1.7, 2.4);
        const ls = rm.s0 + 66;
        mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); bxs(mb, ls - 12, ls + 12, rm.at(4.5), 0.7, 0, 0.8);
        mt(mb, 0x3a3f45, 0.4, 0.6); for (let q = -23; q <= 23; q++) hc(mb, ls + q * 0.5, rm.at(4.5), 0.85, 0.05, 1.4, 'y', 6);
        mt(mb, 0xbfeff5, 0.1, 0.2); for (let q = -4; q <= 4; q++) bx(mb, ls + q * 2.6, rm.at(4.5), 1.0, 0.6, 0.9, 0.93);
        mt(mb, 0xe9ecee, 0.4); bx(mb, ls, rm.at(4.5), 1.2, 1.0, 0.8, 2.6); mt(mb, 0xb09fff, 0.3, 0, 0.6); bx(mb, ls, rm.at(4.5), 1.1, 0.8, 1.2, 1.25);
        ob(ls, rm.at(4.5), 12.1, 1.1, 2.6);
        sign(mb, ls, rm.at(rm.depth - 0.18), 3.6, rm.face, 'GLASS-CELL LAMINATING LINE', 0.05, 0xf4f6f7, 0x1b2127, R, 0x6fb7c9, { site: 'laminating' });
        for (let q = 0; q < 3; q++) { const s = rm.s1 - 14 + q * 5, y = rm.at(3); table(mb, s, y, 1.4, 0.5, 0.9, 0x8a7a5a); mt(mb, 0xc0282a, 0.45, 0.2); bx(mb, s - 0.6, y, 0.25, 0.12, 0.9, 1.05); mug(mb, s + 0.8, y - 0.2, 0.9, [0xff7a1a, 0x3f6e9a, 0xf4f6f7][q]); ob(s, y, 1.5, 0.6, 1.0); }
        mt(mb, 0xe0b000, 0.5, 0.4); for (const t of [0.8, 10.2]) bxs(mb, rm.s0 + 0.5, rm.s1 - 0.5, rm.at(t), 0.2, 8.4, 8.8);
        mt(mb, 0xe0b000, 0.5, 0.4); bx(mb, rm.sc + 10, rm.yc, 0.35, rm.hd - 0.6, 8.0, 8.4);
        H.emitters.add({ type: 'machinery', pos: geo.deckPoint(wrapS(rm.sc) / R, rm.yc, 3).pos, radius: 60, gain: 0.5 });
      } },
    ] });
    placeAt.fabrication = { s: Fb.S(-54), y: Fb.Y(9.5), look: [1, 0.35, 0.1] };
    const Hu = deckWing('hull', { entry: -10, code: 'S6 · HULL ACCESS · ROBOTS', stripe: 0xff7a1a, rooms: [
      { u0: -20, u1: -11.8, band: 'f', label: 'LOCKERS', win: 'high', door: -16, fill: (mb, rm) => fLockers(mb, rm, 6) },
      { u0: -8.2, u1: 20, band: 'f', label: 'LOCK CONTROL', door: 6, glass: 'win', win: 'win', fill: (mb, rm) => fDesks(mb, rm, 4) },
      { u0: -20, u1: 20, band: 'b', label: 'HULL ACCESS · ROBOTS / CARGO', door: -10, slide: true, dw: 3.0, glass: 'glass', h: 6.0, floor: 0x5d646b, fill: (mb, rm) => {
        const yw = rm.at(rm.depth - 0.16);
        mt(mb, 0x3d4247, 0.45, 0.6, 0, 2); bx(mb, rm.sc + 4, yw - rm.inw * 0.1, 3.3, 0.12, 0, 5.2);
        roundHatch(mb, rm.sc + 4, yw - rm.inw * 0.18, 2.5, 2.1, rm.face);
        mt(mb, 0xffffff, 0.5, 0, 0, 41); bx(mb, rm.sc + 4, yw - rm.inw * 0.23, 3.3, 0.02, 0, 0.25); bx(mb, rm.sc + 4, yw - rm.inw * 0.23, 3.3, 0.02, 4.95, 5.2);
        for (const q of [-1, 1]) bx(mb, rm.sc + 4 + q * 3.2, yw - rm.inw * 0.23, 0.12, 0.02, 0, 5.2);
        mt(mb, 0xffffff, 0.5, 0, 0, 41); bxs(mb, rm.sc + 0.5, rm.sc + 7.5, rm.at(rm.depth - 1.8), 1.6, 0, 0.032);
        mt(mb, 0xff8a1a, 0.3, 0, 0.9, 50); cy(mb, rm.sc + 4, yw - rm.inw * 0.35, 0.2, 5.25, 5.55, 12);
        sign(mb, rm.sc - 5, yw - rm.inw * 0.05, 4.2, rm.face, 'HULL ACCESS · ROBOTS / CARGO', 0.045, 0xf4f6f7, 0x1b2127, R, 0xff7a1a, { site: 'hull-access' });
        mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); for (const e of [-0.7, 0.7]) bxs(mb, rm.s0 + 1, rm.sc + 4, rm.at(rm.depth - 2.5) + e, 0.04, 0, 0.05);
        const rs = rm.sc - 8, ry = rm.at(4);
        mt(mb, 0xe0b000, 0.5, 0.2); bx(mb, rs, ry, 1.3, 0.75, 0.45, 1.05);
        mt(mb, 0x1b1d20, 0.8); for (const a of [-0.9, 0, 0.9]) for (const b of [-0.85, 0.85]) hc(mb, rs + a, ry + b, 0.35, 0.35, 0.25, 'y', 12);
        mt(mb, 0x3a3f45, 0.5, 0.6); cy(mb, rs - 0.8, ry, 0.05, 1.05, 2.1, 6); bx(mb, rs - 0.8, ry, 0.15, 0.25, 2.1, 2.3);
        mt(mb, 0x1b2127, 0.6); text(mb, 'MR-2', plateM(rs, ry + 0.76, 0.75, 'y+'), 0.05); text(mb, 'MR-2', plateM(rs, ry - 0.76, 0.75, 'y-'), 0.05);
        ob(rs, ry, 1.5, 1.1, 2.3);
        far(rm.sc + 4, yw, 4.6, [5, 2, 0.4], 0.6);
      } },
    ] });
    placeAt.eva = { s: Hu.S(-14), y: Hu.Y(9.2), look: [1, -0.62, 0.08] };
    // Note: cargo yard: open deck storage behind a rail fence with an RFID gate, containers in painted bays.
    const y0 = -17, y1 = -34, s0 = m - 135, s1 = m - 65, gs = m - 100;
    reserve(s0 - 1, s1 + 1, y1 - 1, y0 + 1);
    lod(1, gs, (mb) => {
      mt(mb, 0x3a3f45, 0.8); bxs(mb, s0, s1, (y0 + y1) / 2, Math.abs(y1 - y0) / 2, 0, 0.012);
      mt(mb, 0xffffff, 0.5, 0, 0, 41); bxs(mb, s0, s1, y0 - 0.15, 0.15, 0, 0.016); bxs(mb, s0, s1, y1 + 0.15, 0.15, 0, 0.016);
      mt(mb, 0xe0b000, 0.5, 0.3);
      const rail = (a, b, y) => { for (const hh of [1.1, 0.55]) bxs(mb, a, b, y, 0.03, hh - 0.03, hh + 0.03); for (let s = a; s <= b + 0.01; s += 2.5) bx(mb, s, y, 0.04, 0.04, 0, 1.1); };
      rail(s0, gs - 3, y0 + 0.3); rail(gs + 3, s1, y0 + 0.3); rail(s0, s1, y1 - 0.3);
      for (const s of [s0, s1]) { for (const hh of [1.1, 0.55]) bx(mb, s, (y0 + y1) / 2, 0.03, Math.abs(y1 - y0) / 2, hh - 0.03, hh + 0.03); }
      mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); for (const e of [-3, 3]) bx(mb, gs + e, y0 + 0.3, 0.12, 0.12, 0, 3.2); bx(mb, gs, y0 + 0.3, 3.1, 0.15, 3.0, 3.3);
      mt(mb, 0x2ecc71, 0.3, 0, 0.6); bx(mb, gs + 2.75, y0 + 0.14, 0.12, 0.02, 3.05, 3.2);
      // Note: the plate is bolted to the gate beam's walkway face (beam y0 + 0.15 .. y0 + 0.45, 3.0-3.3 m).
      supportAdd({ owner: 'cargo-gate', s: gs, y: y0 + 0.3, base: R, h0: 3.0, h1: 3.3, hw: 3.1, kind: 'beam' });
      sign(mb, gs, y0 + 0.505, 3.15, 'y+', 'CARGO YARD · RFID', 0.045, 0xf4f6f7, 0x1b2127, R, 0xff7a1a, { depth: 0.05, site: 'cargo-gate', mount: 'beam' });
    });
    ob((s0 + gs - 3) / 2, y0 + 0.3, (gs - 3 - s0) / 2, 0.1, 1.2); ob((gs + 3 + s1) / 2, y0 + 0.3, (s1 - gs - 3) / 2, 0.1, 1.2);
    ob((s0 + s1) / 2, y1 - 0.3, (s1 - s0) / 2, 0.1, 1.2); ob(s0, (y0 + y1) / 2, 0.1, 8.5, 1.2); ob(s1, (y0 + y1) / 2, 0.1, 8.5, 1.2);
    for (let q = 0; q < 10; q++) {
      const s = m - 124 + (q % 5) * 12, y = -23 - Math.floor(q / 5) * 7, col = CRATE_COLS[(q * 3) % 6], two = q % 3 !== 1;
      lod(3, s, (mb, L) => { mt(mb, col, 0.55, 0.3, 0, L ? 0 : 3); bx(mb, s, y, 3.1, 1.2, 0, 2.6); if (two) { mt(mb, CRATE_COLS[(q * 5 + 1) % 6], 0.55, 0.3, 0, L ? 0 : 3); bx(mb, s, y, 3.1, 1.2, 2.6, 5.2); } if (!L) { mt(mb, 0x1b2127, 0.6); text(mb, 'ENDR-' + (4100 + q * 37), plateM(s, y + 1.21, 1.6, 'y+'), 0.06); mt(mb, 0xffffff, 0.5); bxs(mb, s - 3.6, s + 3.6, y, 1.7, 0, 0.014); mt(mb, 0x3a3f45, 0.8); bxs(mb, s - 3.45, s + 3.45, y, 1.55, 0, 0.018); } });
      ob(s, y, 3.2, 1.3, two ? 5.2 : 2.6);
    }
    // Note: spares vault below deck (research OPS-4: spares vault on deck -2 in F->A).
    const sv = level('spares', [
      { u0: -50, u1: -20, band: 'f', arch: true, label: 'RECEIVING · RFID', door: -35, dw: 2.4, glass: 'win', fill: (mb, rm) => {
        mt(mb, 0x8d949b, 0.4, 0.7, 0, 2); for (const e of [-1.4, 1.4]) bx(mb, rm.sc + e, rm.at(2), 0.1, 0.1, 0, 2.6); bx(mb, rm.sc, rm.at(2), 1.5, 0.12, 2.5, 2.7);
        mt(mb, 0x6fd0ff, 0.3, 0, 0.6); bx(mb, rm.sc, rm.at(2), 1.2, 0.02, 2.45, 2.5); ob(rm.sc - 1.4, rm.at(2), 0.15, 0.15, 2.6); ob(rm.sc + 1.4, rm.at(2), 0.15, 0.15, 2.6);
        for (let q = 0; q < 4; q++) { mt(mb, 0x8a7a5a, 0.8); bx(mb, rm.s0 + 3 + q * 3, rm.at(8), 0.6, 0.5, 0, 0.14); mt(mb, CRATE_COLS[q], 0.6); bx(mb, rm.s0 + 3 + q * 3, rm.at(8), 0.55, 0.45, 0.14, 1.0); ob(rm.s0 + 3 + q * 3, rm.at(8), 0.65, 0.55, 1); }
      } },
      { u0: -20, u1: 8.7, band: 'f', label: 'ORU RACKS', door: -6, fill: (mb, rm) => fShelves(mb, rm, 3, [0x7d858d, 0xc9ced3, 0x3f6e9a], 2.4, 3) },
      { u0: 12.3, u1: 36, band: 'f', label: 'TOOL CRIB', door: 24, fill: (mb, rm) => { fShelves(mb, rm, 2, CRATE_COLS, 2.2, 5); mt(mb, 0xc9ced3, 0.4, 0.5); bxs(mb, rm.s0 + 1, rm.sc - 1.8, rm.at(1.2), 0.4, 0, 1.0); ob((rm.s0 + rm.sc - 0.8) / 2, rm.at(1.2), (rm.sc - rm.s0 - 2.8) / 2, 0.45, 1.0); } },
      { u0: 36, u1: 60, band: 'f', label: 'FREIGHT LIFT', door: 48, dw: 2.4, fill: (mb, rm) => {
        const yw = rm.at(rm.depth - 0.28);
        mt(mb, 0x3d4247, 0.45, 0.6, 0, 2); bx(mb, rm.sc, yw, 2.4, 0.12, 0, 2.9); mt(mb, 0xc9ced3, 0.4, 0.4, 0, 3); for (const e of [-1, 1]) bx(mb, rm.sc + e * 1.05, yw - rm.inw * 0.1, 1.0, 0.03, 0.02, 2.7);
        mt(mb, 0xe0b000, 0.5); bx(mb, rm.sc, yw - rm.inw * 0.13, 2.4, 0.01, 2.72, 2.8);
        mt(mb, 0xff7a1a, 0.5, 0.2); bx(mb, rm.sc - 5, rm.at(5), 0.5, 0.35, 0, 0.9); bx(mb, rm.sc - 5, rm.at(5) + 0.9, 0.35, 0.5, 0, 0.1); ob(rm.sc - 5, rm.at(5.5), 0.6, 1.0, 1.0);
      } },
      { u0: -50, u1: 60, band: 'b', label: 'SPARES VAULT · RFID', door: 5, dw: 2.4, glass: 'win', floor: 0x9aa3ab, fill: (mb, rm) => {
        for (const t of [2.2, 5.4, 8.6, 11.8]) {
          const y = rm.at(t);
          for (let s = rm.s0 + 2; s < rm.s1 - 8; s += 18) {
            const hs = 7;
            shelf(mb, s + hs, y, hs, 0.45, 2.7, 5, binFill([0xff7a1a, 0x7d858d, 0x3f6e9a, 0xc9ced3]));
            ob(s + hs, y, hs + 0.05, 0.5, 2.7);
          }
        }
      } },
    ], { sign: 'SPARES VAULT · DECK −2 ↓', liftU: 11.9, stripe: 0xff7a1a });
    placeAt.spares = { s: sv.S(-40), y: 0, rho: FR, look: [1, 0, 0.02] };
  }
  // ------------------------------------------------------------------ home core (walkable part), descent portal, lift
  const U = (u) => SPORT + u;
  const coreWalls = [];
  // Note: V-003: every Home Core wall piece with its finish (u, y, height, colour, pattern); guided-wall-coplanar-check W3 reads H.ring.coreWallPieces.
  const coreWallPieces = [];
  function cwall(mb, u0, u1, y0, y1, h0 = 0, h1 = 3, col = 0xe9ecee, pat = 44, collide = true) {
    coreWallPieces.push({ u0, u1, y0, y1, h0, h1, col, pat });
    mt(mb, col, 0.5, 0, 0, pat);
    bx(mb, U((u0 + u1) / 2), (y0 + y1) / 2, (u1 - u0) / 2, (y1 - y0) / 2, h0, h1, FR);
    if (collide) coreWalls.push([u0, u1, y0, y1]);
  }
  function buildHomeCore() {
    const mb = new H.MeshBuilder(32768);
    BASE = FR; THEME = 'haven'; PAL = palOfS(SPORT);
    lvlRects.push({ s0: U(-66), s1: U(54), y0: -15, y1: 15, ceil: true, label: LEVELS.core.label });
    const fl = (u0, u1, y0, y1, rho, flip, col, pat) => {
      mt(mb, col, 0.6, 0, 0, pat);
      mb.surface(Math.max(1, Math.round((u1 - u0) / 8)), Math.max(1, Math.round((y1 - y0) / 8)), (a, b, o) => geo.cyl(wrapS(U(u0 + a * (u1 - u0))) / R, y0 + b * (y1 - y0), rho, o), { flip });
    };
    fl(-66, 54, -15, 15, FR, false, 0xbdb8ae, 44);
    fl(-66, 54, -15, 15, CR, true, 0xeef0f1, 3);
    mt(mb, 0xffffff, 0.3, 0, 0.4);
    for (const y of [-2, 2]) for (let u = -62; u < 52; u += 6) bx(mb, U(u + 1.5), y, 1.4, 0.2, HC.height - 0.06, HC.height - 0.01, FR);
    for (let u = -62; u < 40; u += 8) { bx(mb, U(u), -8.5, 1.2, 0.2, HC.height - 0.06, HC.height - 0.01, FR); bx(mb, U(u), 6.5, 1.2, 0.2, HC.height - 0.06, HC.height - 0.01, FR); }
    const BLUE = 0xdfe7ee;
    CUR_WING = 'core';
    // Note: hall walls of Haven A: north wall y=4 (cabin doors every 4 m, no ribs), south wall (ribbed) y=-9 (cryobank) west of u=6 and y=-4 east of it; the rib rule and the published hall width both read this table.
    const HALL = { yN: 4, south: [{ u0: -26, u1: 6, y: -9 }, { u0: 6, u1: 54, y: -4 }], doors: [10.5, 17.5] };
    const ribs = ribRecord(U(-23), U(53), HALL.doors.map(U));
    mt(mb, PAL.trim, 0.45, 0.5, 0, 2);
    for (const s of ribs.at) { const u = s - SPORT, sp = HALL.south.find((q) => u >= q.u0 && u < q.u1); bx(mb, s, sp.y + 0.15 + 0.06, 0.15, 0.06, 0, HC.height, FR); }
    planless.core = { hallW: Math.min(...HALL.south.map((q) => HALL.yN - q.y)), hallH: HC.height, hc: HC.height, ribs, arches: [], rooms: [] };
    cwall(mb, -66.3, -65.7, -15, 15, 0, 3, BLUE, 52);
    // Note: east wall door into the medical centre, which continues the core hall below deck.
    cwall(mb, 53.7, 54.3, -15, -1.3, 0, 3, BLUE, 52); cwall(mb, 53.7, 54.3, 1.3, 15, 0, 3, BLUE, 52); cwall(mb, 53.7, 54.3, -1.3, 1.3, 2.35, 3, BLUE, 52, false);
    slideDoor(mb, 'y', U(54), 0, 2.4, { h: 2.3, frame: 0x3f454c, accent: 0xc0282a });
    sign(mb, U(53.6), 0, 2.66, 't-', 'MEDICAL CENTRE →', 0.028, 0xf4f6f7, 0x1b2127, FR, 0xc0282a, { site: 'core-medical' });
    // Note: ceiling-hung blades name the Ring Deck exit (stairs and lift): one visible from the C-09 doorway, a two-faced one at the portal corridor mouth, plus a stairs plate at the landing; every arrow is computed.
    hangBlade(mb, U(-28), -1.5, 'y+', 'RING DECK', { s: U(10.5), y: -4 }, { s: U(-28), y: 3.5 }, FR);
    hangBlade(mb, U(-12), 0, 't-', 'RING DECK', { s: U(10.5), y: -4 }, { s: U(-24), y: 0 }, FR);
    hangBlade(mb, U(10.5), -7.5, 'y+', 'LIFT · RING DECK', { s: U(12.5), y: -13 }, { s: U(10.5), y: -4.5 }, FR, 0.03);
    hangBlade(mb, U(10.5) - 0.06, 0, 't-', 'RING DECK', { s: U(10.5), y: -20 }, { s: U(4), y: -0.5 }, FR);
    hangBlade(mb, U(10.5) + 0.06, 0, 't+', 'RING DECK', { s: U(10.5), y: -20 }, { s: U(17), y: 0.5 }, FR);
    landingPlate(mb, SPORT, -1, FR);
    // Note: north side: cabin doors along the hall, one open single cabin (c = 8) and the open family cabin.
    cwall(mb, -66, -28.5, 3.85, 4.15, 0, 3, BLUE, 52); cwall(mb, -27.5, 35.5, 3.85, 4.15, 0, 3, BLUE, 52); cwall(mb, 37, 54, 3.85, 4.15, 0, 3, BLUE, 52);
    cwall(mb, -30.1, -29.9, 4, 9); cwall(mb, -26.1, -25.9, 4, 9); cwall(mb, -30, -26, 8.85, 9.15, 0, 3, BLUE, 52);
    cwall(mb, 31.9, 32.1, 4, 9); cwall(mb, 43.9, 44.1, 4, 9); cwall(mb, 32, 44, 8.85, 9.15, 0, 3, BLUE, 52);
    fl(-30, -26, 4, 9, FR - 0.001, false, 0x8a7a66, 4); fl(32, 44, 4, 9, FR - 0.001, false, 0x8a7a66, 4);
    for (let c = 0; c < 23; c++) {
      const u = -60 + c * 4;
      if (c === 8) continue;
      mt(mb, c % 5 === 2 ? 0xc8d6e2 : 0xd8dcdf, 0.4, 0.3, 0, 3); bx(mb, U(u), 3.8, 0.5, 0.04, 0.02, 2.2, FR);
      mt(mb, 0x8d949b, 0.4, 0.6); bx(mb, U(u - 0.56), 3.8, 0.05, 0.06, 0, 2.3, FR); bx(mb, U(u + 0.56), 3.8, 0.05, 0.06, 0, 2.3, FR); bx(mb, U(u), 3.8, 0.6, 0.06, 2.2, 2.3, FR);
      // Note: V-004: the number stands DOOR_NUM_GAP clear of the jamb (0.10 m proud), so an oblique view along the hall never hides its first glyph.
      const label = 'C-' + String(c + 1).padStart(2, '0'), lw = textW(label, 0.022), uc = u + 0.61 + DOOR_NUM_GAP + lw / 2;
      doorMarks.push({ label, s0: uc - lw / 2, s1: uc + lw / 2, jamb: u + 0.61, u });
      mt(mb, 0x1b2127, 0.6); text(mb, label, plateM(U(uc), 3.84, 1.6, 'y-', FR), 0.022);
      mt(mb, (c * 7) % 3 ? 0x2ecc71 : 0xffb020, 0.3, 0, 0.6); bx(mb, U(u + 0.75), 3.83, 0.02, 0.01, 1.2, 1.26, FR);
    }
    const oc = -28;
    slideDoor(mb, 's', 4.0, U(oc), 1.0, { h: 2.2, plain: true, frame: 0x8d949b, accent: null, t: 0.3 });
    mt(mb, 0xe9ecee, 0.5); bx(mb, U(oc), 8.2, 1.9, 0.5, 0.2, 0.5, FR);
    mt(mb, 0x3f6e9a, 0.8); bx(mb, U(oc - 0.3), 8.2, 1.5, 0.52, 0.5, 0.62, FR);
    mt(mb, 0xf4f6f7, 0.8); bx(mb, U(oc + 1.5), 8.2, 0.3, 0.4, 0.5, 0.68, FR);
    mt(mb, 0x8a7a5a, 0.5); bx(mb, U(oc - 1.4), 5.4, 0.45, 0.9, 0.72, 0.76, FR);
    mt(mb, 0x3a3f45, 0.5, 0.6); bx(mb, U(oc - 1.4), 5.4, 0.42, 0.87, 0, 0.72, FR);
    mug(mb, U(oc - 1.3), 5.0, 0.76, 0xff7a1a, FR);
    mt(mb, 0x2a3440, 0.3); bx(mb, U(oc - 1.4), 5.9, 0.12, 0.18, 0.76, 0.77, FR);
    mt(mb, 0x6b7359, 0.85); bx(mb, U(oc + 1.85), 5.0, 0.08, 0.25, 1.1, 1.75, FR); bx(mb, U(oc + 1.85), 5.0, 0.1, 0.32, 1.6, 1.78, FR);
    mt(mb, 0x8d949b, 0.4, 0.8); bx(mb, U(oc + 1.93), 5.0, 0.03, 0.03, 1.75, 1.8, FR);
    if (KIT) kitAdd('monitorWall', U(oc - 1.9) + 0.06, 6.5, 1.55, 't+', { w: 1.6, h: 0.7, area: 'haven', layout: layoutIdx('haven', 'cabin') }, FR);
    for (let q = 0; q < 6; q++) { mt(mb, [0xc0282a, 0x3f6e9a, 0xe0b000, 0x2e8a4a][q % 4], 0.6); bx(mb, U(oc - 1.3 + q * 0.12), 8.7, 0.05, 0.12, 1.4, 1.65, FR); }
    mt(mb, 0x8d949b, 0.4, 0.6); bx(mb, U(oc - 0.8), 8.7, 1.0, 0.15, 1.38, 1.4, FR);
    const fc = 38;
    slideDoor(mb, 's', 4.0, U(36.25), 1.5, { h: 2.2, plain: true, frame: 0x8d949b, accent: null, t: 0.3 });
    for (const hh of [0.4, 1.6]) { mt(mb, 0xe9ecee, 0.5); bx(mb, U(fc + 4.5), 7.5, 1.0, 1.3, hh - 0.2, hh, FR); mt(mb, [0xff7a1a, 0x2e8a4a][hh > 1 ? 1 : 0], 0.8); bx(mb, U(fc + 4.5), 7.5, 0.95, 1.25, hh, hh + 0.12, FR); }
    mt(mb, 0x8d949b, 0.4, 0.7); for (const a of [-1, 1]) bx(mb, U(fc + 4.5 + a), 6.2, 0.03, 0.03, 0, 2.0, FR);
    mt(mb, 0xe9ecee, 0.5); bx(mb, U(fc - 4), 7.7, 1.0, 1.1, 0.2, 0.5, FR); mt(mb, 0x6fb7c9, 0.8); bx(mb, U(fc - 4), 7.7, 0.95, 1.05, 0.5, 0.64, FR);
    mt(mb, 0x8a7a5a, 0.5); bx(mb, U(fc), 6.2, 0.9, 0.55, 0.68, 0.72, FR); mt(mb, 0x3a3f45, 0.5, 0.6); bx(mb, U(fc), 6.2, 0.1, 0.1, 0, 0.68, FR);
    for (const [ds, c] of [[-0.3, 0xe0b000], [0.2, 0xc0282a], [0.5, 0x3f6e9a]]) { mt(mb, c, 0.6); bx(mb, U(fc + ds), 6.2, 0.08, 0.08, 0.72, 0.86, FR); }
    for (let q = 0; q < 5; q++) { mt(mb, [0xffd6a0, 0xa0d8ff, 0xffa0c8, 0xc8ffa0, 0xfff0a0][q], 0.9); bx(mb, U(fc - 3 + q * 1.1), 8.84, 0.35, 0.01, 1.3 + (q % 2) * 0.2, 1.75 + (q % 2) * 0.2, FR); }
    // Note: south side: shelter commons (Haven A), cryobank dewar wall, passage to the portal, learning room.
    // Note: V-003: the block opposite C-09 (commons end wall and its stub on the hall line) takes the hall tile like every hall-visible wall.
    cwall(mb, -66, -26, -13.15, -12.85, 0, 3, BLUE, 52); cwall(mb, -26.15, -25.85, -13, -4, 0, 3, BLUE, 52);
    cwall(mb, -26, -24, -4.15, -3.85, 0, 3, BLUE, 52); cwall(mb, -26, 8.5, -9.15, -8.85, 0, 3, BLUE, 52);
    // Note: V-003: the portal corridor enclosure takes the hall's blue panel band, so it reads as part of the hall, not a bare monolith.
    cwall(mb, 6, 8.5, -4.15, -3.85, 0, 3, BLUE, 52); cwall(mb, 8.35, 8.65, -15, -4, 0, 3, BLUE, 52); cwall(mb, 12.35, 12.65, -15, -4, 0, 3, BLUE, 52);
    // Note: V-003: plain name plates (no arrow) on the hall faces beside the corridor mouth.
    sign(mb, U(7.25), -3.72, 2.1, 'y+', 'PORTAL · RING DECK', 0.02, 0xf4f6f7, 0x1b2127, FR, 0x3f6e9a, { site: 'core-portal' });
    sign(mb, U(14.5), -3.72, 2.7, 'y+', 'PORTAL · RING DECK', 0.02, 0xf4f6f7, 0x1b2127, FR, 0x3f6e9a, { site: 'core-portal' });
    // Note: V-008: three ceiling light strips along the portal corridor (same panel as the level hall lights).
    mt(mb, 0xffffff, 0.3, 0, 0.4); for (const y of [-6.5, -9.5, -12.5]) bx(mb, U(10.5), y, 0.2, 1.2, HC.height - 0.06, HC.height - 0.01, FR);
    cwall(mb, 12.5, 16.5, -4.15, -3.85, 2.4, 3, BLUE, 52, false); cwall(mb, 18.5, 40, -4.15, -3.85, 2.4, 3, BLUE, 52, false);
    coreWalls.push([12.5, 16.5, -4.15, -3.85], [18.5, 40, -4.15, -3.85]);
    cwall(mb, 12.5, 40, -12.15, -11.85, 0, 3, BLUE, 52); cwall(mb, 39.85, 40.15, -12, -4, 0, 3, BLUE, 52); cwall(mb, 40, 54, -4.15, -3.85, 0, 3, BLUE, 52);
    cwall(mb, -24, 6, -15, -14.7, 0, 3, BLUE, 52, false);
    for (let r = 0; r < 3; r++) {
      const u = -58 + r * 11;
      table(mb, U(u), -8.5, 2.4, 0.5, 0.75, 0xd8dcdf, FR);
      mt(mb, 0x8d949b, 0.4, 0.6); for (const e of [-1, 1]) bx(mb, U(u), -8.5 + e * 1.0, 2.3, 0.18, 0.4, 0.45, FR);
      mug(mb, U(u + 0.8), -8.4, 0.75, 0xf4f6f7, FR);
      coreWalls.push([u - 2.5, u + 2.5, -9.7, -7.3]);
    }
    for (let q = 0; q < 10; q++) { mt(mb, 0x2f6fb0, 0.5, 0.1); cy(mb, U(-64 + q * 0.7), -12.4, 0.28, 0, 0.9, 12, FR); }
    coreWalls.push([-64.5, -57.5, -12.8, -12]);
    mt(mb, 0x6f8499, 0.45, 0.4, 0, 3); bx(mb, U(-40), -12.55, 5, 0.3, 0, 2.1, FR);
    mt(mb, 0x1b2127, 0.6); text(mb, 'HAVEN A · SHELTER COMMONS', plateM(U(-44), -12.83, 2.55, 'y+', FR), 0.05);
    for (let q = 0; q < 28; q++) {
      const u = -22.5 + q * 1.0;
      for (const hh of [0, 1.35]) {
        mt(mb, 0xc9ced3, 0.3, 0.9, 0, 2); cy(mb, U(u), -8.4, 0.38, hh + 0.05, hh + 1.2, 14, FR);
        mt(mb, 0x6ff0ff, 0.3, 0, 0.55); cy(mb, U(u), -8.4, 0.39, hh + 0.95, hh + 1.02, 14, FR);
        mt(mb, 0xf0f6fa, 0.9); cy(mb, U(u), -8.4, 0.2, hh + 1.2, hh + 1.3, 10, FR);
      }
    }
    coreWalls.push([-23, 5, -9, -7.9]);
    mt(mb, 0xc9ced3, 0.35, 0.8); mb.tube([geo.cyl(wrapS(U(-23)) / R, -7.4, FR - 1.0), geo.cyl(wrapS(U(5)) / R, -7.4, FR - 1.0)], 0.035, 6);
    mt(mb, 0x1b2127, 0.6); text(mb, 'CRYOBANK · SEED  EMBRYO  TISSUE · LN2', plateM(U(-9), -8.83, 2.75, 'y+', FR), 0.035);
    for (let r = 0; r < 2; r++) for (let q = 0; q < 4; q++) {
      const u = 17 + q * 5.5, y = -6.8 - r * 2.8;
      table(mb, U(u), y, 0.7, 0.35, 0.62, 0xf4f6f7, FR);
      chair(mb, U(u), y - 0.8, [0xff7a1a, 0x3f6e9a, 0x2e8a4a, 0xe0b000][(q + r) % 4], FR, 'y+');
      coreWalls.push([u - 0.75, u + 0.75, y - 0.4, y + 0.4]);
    }
    coreWalls.push([37.0, 38.0, -11.3, -10.3]);
    mt(mb, 0x3fb0c0, 0.4, 0, 0.1); mb.sphere(0.45, 16, 12, { center: geo.cyl(wrapS(U(37.5)) / R, -10.8, FR - 1.4) });
    mt(mb, 0x8d949b, 0.4, 0.7); cy(mb, U(37.5), -10.8, 0.04, 0, 0.95, 6, FR);
    for (let q = 0; q < 6; q++) { mt(mb, [0xffd6a0, 0xa0d8ff, 0xffa0c8, 0xc8ffa0, 0xfff0a0, 0xd0b0ff][q], 0.9); bx(mb, U(15 + q * 1.3), -11.84, 0.45, 0.01, 1.4 + (q % 2) * 0.25, 1.95 + (q % 2) * 0.25, FR); }
    mt(mb, 0x1b2127, 0.6); text(mb, 'LEARNING ROOM', plateM(U(17.5), -3.8, 2.7, 'y-', FR), 0.04);
    glassQuad(U(12.5), U(16.5), -4, -4, 0, 2.4); glassQuad(U(18.5), U(40), -4, -4, 0, 2.4);
    flushGlass();
    const lp = H.panel.create(512, 288, (ctx, w, h, S) => {
      ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h); ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 8);
      ctx.fillStyle = S.ink; ctx.font = `300 30px ${S.sans}`; ctx.textBaseline = 'top'; ctx.fillText('CALLIOPE-3 · TODAY', 24, 24);
      ctx.fillStyle = '#1d6f8a'; ctx.beginPath(); ctx.arc(130, 170, 70, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#d8b870'; ctx.lineWidth = 4; ctx.beginPath(); ctx.ellipse(130, 170, 125, 26, -0.35, 0, TAU); ctx.stroke();
      ctx.fillStyle = S.dim; ctx.font = `16px ${S.mono}`;
      ['OCEAN WORLD', 'MOON: THALIA', 'SHIP DAY: 24 H', 'ORBIT: ' + ((H.time.orbitPeriod || C.T_ORBIT) / 3600).toFixed(1) + ' H', 'SHIP TIME ' + H.status.shipTime()].forEach((t, i) => ctx.fillText(t, 290, 80 + i * 32));
    });
    const lpp = geo.cyl(wrapS(U(26)) / R, -11.8, FR - 1.7);
    mountPanel(mb, lp, { pos: lpp, normal: [0, 1, 0], width: 3.2, mount: 'wall', wallGap: 0.05, site: 'core-planet', label: 'CALLIOPE-3 TODAY' });
    const cst = H.panel.create(512, 288, statusDraw('Haven A · Home Core', 'core', true));
    // Note: raised 0.4 m so the Haven A shelter cabinet (1.5 m tall) beside the console no longer hides its lower edge.
    const csp = geo.cyl(wrapS(U(-32)) / R, -12.81, FR - 2.1);
    mountPanel(mb, cst, { pos: csp, normal: [0, 1, 0], width: 1.8, mount: 'wall', wallGap: 0.04, site: 'core-status', label: 'HAVEN A' });
    // Note: haven screens on the shelter commons wall (research: dose, shelter readiness, family messages, ship day).
    if (KIT) [['checklist', -56], ['messages', -52.8], ['daynight', -49.6], ['dose', -46.4]].forEach(([n, u]) => kitAdd('monitorWall', U(u), -12.85, 1.6, 'y+', { w: 1.3, h: 0.73, area: 'haven', layout: layoutIdx('haven', n) }, FR));
    portal(mb, 'core', SPORT, -1, 'HOME CORE · HAVEN A ↓');
    CUR_WING = '';
    BASE = R; PAL = null;
    H.render.addStatic({ mesh: mb.upload(), castShadow: true, maxDist: 400 });
    for (const [u0, u1, y0, y1] of coreWalls) ob(U((u0 + u1) / 2), (y0 + y1) / 2, (u1 - u0) / 2, (y1 - y0) / 2, 3.2, FR, 'home-core');
  }

  // ------------------------------------------------------------------ physics: deck ground (holes over pits, raised platforms), lower levels and portal stairs
  const gres = { rho: R, normal: [0, 0, 0], surface: 'stone' };
  const cres = { rho: FR, ceilingRho: CR, normal: [0, 0, 0], surface: 'metal' };
  function setupPhysics() {
    H.phys.removeGround('ring-deck-default');
    H.phys.removeGround('ring-home-core-stub');
    H.phys.addGround('ring-deck', (p) => {
      const rho = Math.hypot(p[0], p[2]), y = p[1], ay = Math.abs(y);
      if (rho < 1600 || rho > C.R_OUTER || ay > C.DECK_HALF_W) return null;
      const s = geo.theta(p) * R;
      for (let i = 0; i < pits.length; i++) {
        const q = pits[i], ss = q.s0 < 0 && s > CIRC / 2 ? s - CIRC : s;
        if (!(ss > q.s0 && ss < q.s1 && y > q.y0 && y < q.y1)) continue;
        // Note: tower wells: only the disc under the docked cab floor is open; the rest of the square is the planar deck fill; the pit floor catches falls.
        if (q.hole) {
          const d = Math.hypot(ss - q.sc, y);
          if (d >= q.hole) break;
          gres.rho = R + PIT_D; gres.surface = 'metal'; geo.up(p, gres.normal);
          return gres;
        }
        return null;
      }
      gres.rho = R;
      gres.surface = ay > 42.2 || (ay > 11.4 && ay < 12.6) || (ay > 35.4 && ay < 36.6) ? 'metal' : 'stone';
      // Note: ops level 2: the floor or the stair under the feet, picked by feet height (single-valued per query); the stairwell has only the stair.
      const o2 = ops2;
      if (o2 && s > o2.s0 && s < o2.s1 && y > o2.y0 && y < o2.y1) {
        const fh = R - rho, st = o2.st;
        let h2 = fh > 1.8 ? o2.h : 0;
        if (s > st.s0 && s < st.s1 && y > st.y0 && y < st.y1) {
          const hs = s <= st.sTop ? o2.h : Math.min(st.n, Math.floor((st.sB - s) / st.run) + 1) * st.rise;
          h2 = (s > o2.holeS0 && s < o2.holeS1) || fh < (hs + o2.h) / 2 ? hs : o2.h;
          gres.surface = 'metal';
        }
        gres.rho = R - h2;
        geo.up(p, gres.normal);
        return gres;
      }
      for (let i = 0; i < grounds.length; i++) {
        const g = grounds[i];
        if (s > g.s0 && s < g.s1 && y > g.y0 && y < g.y1) { gres.rho = R - g.h; gres.surface = g.surface; break; }
      }
      geo.up(p, gres.normal);
      return gres;
    });
    // Note: one provider for every lower level: level floors (with ceilings), portal landings and the stepped stairs.
    H.phys.addGround('ring-home-core', (p) => {
      const rho = Math.hypot(p[0], p[2]);
      if (rho < R + 0.05 || rho > FR + 3) return null;
      const y = p[1];
      if (y > 24 || y < -24) return null;
      const s = geo.theta(p) * R;
      for (let i = 0; i < lvlRects.length; i++) {
        const q = lvlRects[i];
        if (s > q.s0 && s < q.s1 && y >= q.y0 && y <= q.y1) { cres.rho = FR; cres.ceilingRho = q.ceil ? CR : undefined; geo.up(p, cres.normal); return cres; }
      }
      for (let i = 0; i < stairsList.length; i++) {
        const q = stairsList[i];
        if (s > q.s0 && s < q.s1 && y > q.y0 && y < q.y1) {
          const u = s - q.sP;
          cres.rho = R + (Math.min(59, Math.floor((u + 9) / 0.3)) + 1) * 0.175; cres.ceilingRho = undefined;
          geo.up(p, cres.normal);
          return cres;
        }
      }
      return null;
    });
  }
  // ------------------------------------------------------------------ far night lights (point sprites with a minimum pixel size)
  const FAR_VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 2) in vec4 aColor;
uniform float uLevel;
out vec3 vCol;
out vec3 vPos;
void main() {
  vPos = aPos;
  vec3 rel = aPos - uCamPos.xyz;
  float d = length(rel);
  float fade = smoothstep(180.0, 450.0, d);
  float px = aColor.a * uProj[1][1] * 0.5 * uResolution.y / max(d, 1.0);
  float ps = max(px, 2.2);
  vCol = aColor.rgb * uLevel * fade * (0.35 + 0.65 * min(1.0, px / ps)) * exp(-uFog.w * min(d, 700.0) * 0.6);
  gl_Position = toClip(rel);
  gl_PointSize = ps;
  if (fade < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
  const FAR_FS = `
#include DEPTH_FS
in vec3 vCol;
in vec3 vPos;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a = saturate(1.0 - dot(c, c));
  outColor = vec4(vCol * a * a * areaLight(vPos), 0.0);
  writeDepth();
}`;
  let farProg = null, farVao = null, farCount = 0;
  function buildFar() {
    const gl = H.gl.ctx, data = new Float32Array(farPts);
    farCount = data.length / 7;
    const vbo = H.gl.buffer(data);
    farVao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 28, 0);
      g.enableVertexAttribArray(2); g.vertexAttribPointer(2, 4, g.FLOAT, false, 28, 12);
    });
    farProg = H.gl.program('ring-farlights', FAR_VS, FAR_FS);
    void gl;
  }

  // ------------------------------------------------------------------ dynamic props: scrubber fans, crop-bay gantries
  function buildDynamics() {
    const rot = m4.create(), AZ = [0, 0, 1], tmp = [0, 0, 0];
    for (const d of dyn) {
      const model = m4.create();
      if (d.fan) {
        const base = F(d.s, d.y, d.h);
        H.render.addDynamic({ mesh: d.mesh, bounds: d.mesh.bounds, castShadow: false, getModel: () => {
          m4.fromAxisAngle(rot, AZ, H.time.real * d.spd);
          return m4.multiply(model, base, rot);
        } });
      } else {
        H.render.addDynamic({ mesh: d.mesh, bounds: d.mesh.bounds, castShadow: true, getModel: () => {
          const s = d.s + d.amp * Math.sin(H.time.real * d.spd + d.ph);
          return geo.basis(geo.cyl(wrapS(s) / R, d.y, R, tmp), 0, 1, model);
        } });
      }
    }
  }

  // ------------------------------------------------------------------ X28 seated camera (static seats freeze the player and take the look input; any move, jump or E stands up)
  const seat = { cur: null, pos: [0, 0, 0], stand: [0, 0, 0], look: [0, 0], t: 0, Y: [0, 0, 0] };
  const sitOffer = { prompt: 'Sit', priority: 1 }, standOffer = { prompt: 'Stand up', priority: 3 };
  const _sa = [0, 0, 0], _sb = [0, 0, 0];
  let seatBest = null;
  function seatTest(e, dir) {
    const P = H.player;
    if (seat.cur) return standOffer;
    if (P.attached !== null || !P.grounded) return null;
    const c = geo.chunkOf(geo.theta(e)), prho = Math.hypot(P.pos[0], P.pos[2]), ps = geo.theta(P.pos) * R;
    let best = null, bd = 2.4;
    for (let k = -1; k <= 1; k++) {
      const L = seatByChunk.get((c + k + C.N_CHUNKS) % C.N_CHUNKS);
      if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const q = L[i];
        const x = q.pos[0] + q.up[0] * q.h - e[0], y = q.pos[1] + q.up[1] * q.h - e[1], z = q.pos[2] + q.up[2] * q.h - e[2];
        const d = Math.sqrt(x * x + y * y + z * z);
        if (d > bd || d < 1e-3) continue;
        // Note: the seat must be in view (within ~35 degrees of the look direction, lateral slack for long benches) and approached from its open side.
        const ax = q.up[1] * q.Y[2] - q.up[2] * q.Y[1], ay = q.up[2] * q.Y[0] - q.up[0] * q.Y[2], az = q.up[0] * q.Y[1] - q.up[1] * q.Y[0];
        const lat = (x * ax + y * ay + z * az), cl = Math.max(-q.w, Math.min(q.w, -lat));
        const vx = x + ax * cl, vy = y + ay * cl, vz = z + az * cl, vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        if ((vx * dir[0] + vy * dir[1] + vz * dir[2]) / vl < 0.82) continue;
        const side = (P.pos[0] - q.pos[0]) * q.Y[0] + (P.pos[1] - q.pos[1]) * q.Y[1] + (P.pos[2] - q.pos[2]) * q.Y[2];
        if (!q.both && !q.any && side < 0.05) continue;
        if (Math.abs(prho - q.rho) > 0.3 || seatBlocked(ps, P.pos[1], prho, q)) continue;
        best = q; bd = d;
      }
    }
    seatBest = best;
    return best ? sitOffer : null;
  }
  // Note: line of sight from the player's feet to the seat over tall colliders (walls, glass, cabinets), so no seat is taken through a wall.
  let seatGrid = null;
  function buildSeatGrid() {
    seatGrid = new Map();
    for (const o of obstacles) {
      if ((o.hMax === undefined ? 10 : o.hMax) < 1.4) continue;
      const ext = o.type === 'circle' ? o.r : Math.hypot(o.hw, o.hd);
      for (let a = Math.floor((o.s - ext) / 4); a <= Math.floor((o.s + ext) / 4); a++) for (let b = Math.floor((o.y - ext) / 4); b <= Math.floor((o.y + ext) / 4); b++) {
        const k = gKey(a, b);
        if (!seatGrid.has(k)) seatGrid.set(k, []);
        seatGrid.get(k).push(o);
      }
    }
  }
  function seatBlocked(ps, py, prho, q) {
    if (!seatGrid) return false;
    const ds = M_wrap(q.s - ps), dy = q.y - py, L = Math.hypot(ds, dy), n = Math.ceil(L / 0.15);
    for (let k = 1; k < n; k++) {
      const f = k / n;
      if ((1 - f) * L < 0.3) break;
      const s = wrapS(ps + ds * f), y = py + dy * f, cell = seatGrid.get(gKey(Math.floor(s / 4), Math.floor(y / 4)));
      if (!cell) continue;
      for (let i = 0; i < cell.length; i++) {
        const o = cell[i], r0 = o.rho0 === undefined ? R : o.rho0;
        if (prho > r0 + 1 || prho < r0 - (o.hMax === undefined ? 10 : o.hMax)) continue;
        const a0 = M_wrap(s - o.s), b0 = y - o.y;
        if (o.type === 'circle') { if (a0 * a0 + b0 * b0 < (o.r - 0.02) ** 2) return true; continue; }
        const c = Math.cos(o.angle || 0), sn = Math.sin(o.angle || 0), a = a0 * c + b0 * sn, b = -a0 * sn + b0 * c;
        if (Math.abs(a) < o.hw - 0.02 && Math.abs(b) < o.hd - 0.02) return true;
      }
    }
    return false;
  }
  function sit(q) {
    const P = H.player;
    const ax = v3.cross(_sa, q.up, q.Y), rel = v3.sub(_sb, P.pos, q.pos);
    const off = Math.max(-q.w, Math.min(q.w, v3.dot(rel, ax))), flip = q.both && v3.dot(rel, q.Y) < 0 ? -1 : 1;
    for (let k = 0; k < 3; k++) { seat.Y[k] = q.Y[k] * flip; seat.pos[k] = q.pos[k] + ax[k] * off - seat.Y[k] * 0.06; seat.stand[k] = P.pos[k]; }
    seat.cur = q; seat.t = 0;
    P.frozen = true;
    v3.copy(P.pos, seat.pos); v3.copy(P.prevPos, seat.pos);
    v3.set(P.relVel, 0, 0, 0); v3.set(P.vel, 0, 0, 0); P.speed = 0;
    P.eyeHeight = Math.max(0.8, q.h + 0.74);
    const up = geo.up(P.pos, _sa), d = v3.dot(seat.Y, up);
    for (let k = 0; k < 3; k++) P.forward[k] = seat.Y[k] - up[k] * d;
    v3.normalize(P.forward, P.forward);
    P.pitch = -0.08;
    H.events.emit('seat', { seated: true, id: q.id, label: q.label });
  }
  function stand() {
    const P = H.player, q = seat.cur;
    seat.cur = null;
    P.eyeHeight = C.EYE_HEIGHT;
    P.frozen = false;
    P.teleport(seat.stand.slice(), P.forward.slice());
    H.events.emit('seat', { seated: false, id: q ? q.id : -1 });
  }
  function updateSeat(dt) {
    const P = H.player, inp = H.input;
    if (!seat.cur) return;
    const dx = P.pos[0] - seat.pos[0], dy = P.pos[1] - seat.pos[1], dz = P.pos[2] - seat.pos[2];
    // Note: something else moved or unfroze the player (a test teleport, a lift): drop the seat without touching its state.
    if (!P.frozen || dx * dx + dy * dy + dz * dz > 0.09) { seat.cur = null; P.eyeHeight = C.EYE_HEIGHT; H.events.emit('seat', { seated: false, id: -1 }); return; }
    if (inp.move[0] || inp.move[1] || inp.jumpQueued || (inp.virtualMove && (inp.virtualMove[0] || inp.virtualMove[1]))) { inp.jumpQueued = false; stand(); return; }
    seat.t += dt;
    inp.consumeLook(seat.look);
    const up = P.up, sens = inp.sensitivity;
    // Note: slow idle drift (a breath-like sway of about 0.3 degrees) on top of the mouse look.
    const drift = 0.0025 * Math.sin(seat.t * 0.41) * dt + 0.0016 * Math.sin(seat.t * 0.23 + 1.3) * dt;
    if (seat.look[0] || seat.look[1] || drift) {
      v3.rotateAxis(P.forward, P.forward, up, -seat.look[0] * sens + drift);
      P.pitch = Math.max(-1.54, Math.min(1.54, P.pitch - seat.look[1] * sens * (inp.invertY ? -1 : 1) + 0.6 * drift * Math.cos(seat.t * 0.3)));
      const d = v3.dot(P.forward, up);
      for (let k = 0; k < 3; k++) P.forward[k] -= up[k] * d;
      v3.normalize(P.forward, P.forward);
    }
  }

  // ------------------------------------------------------------------ X12 robot traffic: AGV tuggers and a survey rover on service lanes, floor cleaners lapping lobby plazas
  // Note: robots never leave their validated loop, stop for the player (ahead 3.5 m or within 2 m) and push the player out of their footprint (wall collider).
  const robots = [];
  function robotMesh(kind) {
    const mb = new H.MeshBuilder(4096), RB = H.props && H.props.roundedBox;
    const box = (c, sz, col, mat = [0, 0, 0], r = 0.02, seg = 0) => { if (RB) RB(mb, c, null, sz, r, col, mat, seg); else { mb.setColor(col, 0.5).setMat(mat[0], mat[1], mat[2], Z); mb.box(c, [sz[0] / 2, sz[1] / 2, sz[2] / 2]); } };
    const wheel = (x, z, r, w) => { mt(mb, 0x1b1d20, 0.8); mb.pushTransform(m4.fromTranslation(m4.create(), [x, r, z])); mb.pushTransform(RX); mb.cylinder(r, w, 12, { y0: -w / 2 }); mb.popTransform(); mb.popTransform(); };
    mt(mb, 0xffffff);
    if (kind === 'agv') {
      // Note: low tugger (1.3 x 0.8 m) towing a flatbed with two totes; local +X is the direction of travel.
      box([0.95, 0.3, 0], [1.3, 0.4, 0.8], 0xe9ecee, [0, 0, 0], 0.05, 1);
      box([0.95, 0.44, 0], [1.28, 0.06, 0.78], 0xff7a1a, [0, 0, 0], 0.02, 0);
      box([1.62, 0.2, 0], [0.06, 0.12, 0.78], 0x1b1d20, [0, 0, 0], 0.02, 0);
      box([0.28, 0.2, 0], [0.06, 0.12, 0.78], 0x1b1d20, [0, 0, 0], 0.02, 0);
      mt(mb, 0x2a2e33, 0.4, 0.3); mb.pushTransform(m4.fromTranslation(m4.create(), [1.45, 0.5, 0])); mb.cylinder(0.07, 0.08, 14); mb.popTransform();
      mt(mb, 0xff8a1a, 0.3, 0, 0.9, 50); mb.pushTransform(m4.fromTranslation(m4.create(), [0.5, 0.5, 0.3])); mb.cylinder(0.04, 0.1, 10); mb.popTransform();
      for (const [x, z] of [[0.55, 0.36], [0.55, -0.36], [1.35, 0.36], [1.35, -0.36]]) wheel(x, z, 0.1, 0.08);
      box([-0.02, 0.18, 0], [0.5, 0.04, 0.06], 0x4a5058, [0.6, 0, 2], 0.01, 0);
      box([-1.0, 0.24, 0], [1.5, 0.05, 0.82], 0x8d949b, [0.5, 0, 2], 0.01, 0);
      for (const z of [-0.4, 0.4]) box([-1.0, 0.3, z], [1.5, 0.08, 0.02], 0x6a7178, [0.6, 0, 2], 0.005, 0);
      for (const [x, z] of [[-0.45, 0.33], [-0.45, -0.33], [-1.55, 0.33], [-1.55, -0.33]]) wheel(x, z, 0.09, 0.07);
      box([-0.62, 0.43, 0], [0.62, 0.34, 0.5], 0x3f6e9a, [0, 0, 0], 0.02, 0);
      box([-1.35, 0.4, 0.08], [0.55, 0.28, 0.42], 0x6b7359, [0, 0, 0], 0.02, 0);
      return { mesh: mb.upload(), hl: 1.68, hr: 1.77, hw: 0.45, h: 0.62 };
    }
    if (kind === 'rover') {
      // Note: six-wheeled survey rover with a folded arm and a sensor mast.
      box([0, 0.62, 0], [1.9, 0.42, 1.0], 0xf4f6f7, [0, 0, 0], 0.06, 1);
      box([0, 0.86, 0], [1.6, 0.06, 0.9], 0x3a3f45, [0.3, 0, 2], 0.02, 0);
      box([0.1, 0.6, 0.505], [1.2, 0.12, 0.01], 0xff7a1a, [0, 0, 0], 0.004, 0);
      box([0.1, 0.6, -0.505], [1.2, 0.12, 0.01], 0xff7a1a, [0, 0, 0], 0.004, 0);
      for (const x of [-0.7, 0, 0.7]) for (const z of [-0.62, 0.62]) { wheel(x, z, 0.26, 0.2); box([x, 0.42, z * 0.86], [0.1, 0.16, 0.12], 0x6a7178, [0.7, 0, 2], 0.01, 0); }
      box([0.7, 1.25, 0.25], [0.06, 0.72, 0.06], 0x8d949b, [0.7, 0, 2], 0.01, 0);
      box([0.74, 1.62, 0.25], [0.22, 0.12, 0.3], 0x2a2e33, [0.2, 0, 0], 0.02, 1);
      mt(mb, 0x9fd8ff, 0.1, 0, 0.35); mb.box([0.86, 1.62, 0.25], [0.005, 0.035, 0.1]);
      box([-0.3, 0.98, -0.2], [0.9, 0.08, 0.1], 0x6a7178, [0.7, 0, 2], 0.02, 0);
      box([0.2, 0.98, -0.2], [0.14, 0.12, 0.14], 0x3a3f45, [0.4, 0, 2], 0.02, 0);
      mt(mb, 0xff8a1a, 0.3, 0, 0.9, 50); mb.pushTransform(m4.fromTranslation(m4.create(), [-0.7, 0.89, 0.35])); mb.cylinder(0.045, 0.1, 10); mb.popTransform();
      return { mesh: mb.upload(), hl: 1.0, hr: 1.0, hw: 0.72, h: 1.7 };
    }
    // Note: round floor cleaner (0.8 m) with two side brushes and a status light.
    mt(mb, 0xe9ecee, 0.4); mb.cylinder(0.4, 0.26, 24, { y0: 0.04 });
    mt(mb, 0xff7a1a, 0.5); mb.cylinder(0.405, 0.04, 24, { y0: 0.2 });
    mt(mb, 0x2a2e33, 0.5); mb.cylinder(0.18, 0.03, 16, { y0: 0.3 });
    mt(mb, 0x1b1d20, 0.8); mb.cylinder(0.38, 0.04, 20, { y0: 0 });
    for (const z of [-0.26, 0.26]) { mt(mb, 0x4a5058, 0.9); mb.pushTransform(m4.fromTranslation(m4.create(), [0.28, 0.005, z])); mb.cylinder(0.12, 0.01, 10); mb.popTransform(); }
    mt(mb, 0x52d18c, 0.3, 0, 0.8); mb.box([0.3, 0.3, 0], [0.03, 0.012, 0.03]);
    return { mesh: mb.upload(), hl: 0.42, hr: 0.42, hw: 0.42, h: 0.34 };
  }
  // Note: deck obstacles as a coarse grid for route checks (init only).
  function routeClear(pts, hw, grid, plaza) {
    for (const [s, y] of pts) {
      if (!plaza && !freeFast(s, y, hw + 0.2)) return false;
      for (const [hs, hy] of hatches) if (Math.abs(M_wrap(s - hs)) < 1.6 + hw && Math.abs(y - hy) < 1.6 + hw) return false;
      const cell = grid.get(gKey(Math.floor(wrapS(s) / 4), Math.floor(y / 4)));
      if (!cell) continue;
      for (const o of cell) {
        const ds = M_wrap(s - o.s), dy = y - o.y, pad = hw + 0.35;
        if (o.type === 'circle') { if (ds * ds + dy * dy < (o.r + pad) ** 2) return false; }
        else { const c = Math.cos(o.angle || 0), sn = Math.sin(o.angle || 0), a = ds * c + dy * sn, b = -ds * sn + dy * c; if (Math.abs(a) < o.hw + pad && Math.abs(b) < o.hd + pad) return false; }
      }
    }
    return true;
  }
  // Note: isFree over a 4 m grid of the reserved rectangles (pad <= 2 m), for the route search.
  let resGrid = null;
  const NGS = Math.floor(CIRC / 4);
  const gKey = (a, b) => (((a % NGS) + NGS) % NGS) * 64 + b + 32;
  function freeFast(s, y, pad) {
    if (!resGrid) {
      resGrid = new Map();
      for (const r of reserved) for (let a = Math.floor((r[0] - 2) / 4); a <= Math.floor((r[1] + 2) / 4); a++) for (let b = Math.floor((r[2] - 2) / 4); b <= Math.floor((r[3] + 2) / 4); b++) {
        const k = gKey(a, b);
        if (!resGrid.has(k)) resGrid.set(k, []);
        resGrid.get(k).push(r);
      }
    }
    s = wrapS(s);
    const L = resGrid.get(gKey(Math.floor(s / 4), Math.floor(y / 4)));
    if (L) for (const [a, b, c, d] of L) if (s > a - pad && s < b + pad && y > c - pad && y < d + pad) return false;
    const sl = Math.abs(s - SP * Math.round(s / SP));
    if (Math.hypot(sl, y) < 24) return false;
    const ms = s % SP;
    return Math.min(Math.abs(ms - 4 * CL), Math.abs(ms - 12 * CL)) >= 9;
  }
  const M_wrap = (d) => { d = ((d % CIRC) + CIRC) % CIRC; return d > CIRC / 2 ? d - CIRC : d; };
  // Note: closed loop: out along y = ya, a half circle, back along y = yb (rounded ends); points every 0.5 m as [s, y].
  function laneLoop(s0, s1, ya, yb) {
    const pts = [], rr = Math.abs(yb - ya) / 2, yc = (ya + yb) / 2, dir = yb > ya ? 1 : -1;
    for (let s = s0; s < s1; s += 0.5) pts.push([s, ya]);
    for (let a = 0; a < Math.PI; a += 0.5 / rr) pts.push([s1 + Math.sin(a) * rr, yc - dir * Math.cos(a) * rr]);
    for (let s = s1; s > s0; s -= 0.5) pts.push([s, yb]);
    for (let a = 0; a < Math.PI; a += 0.5 / rr) pts.push([s0 - Math.sin(a) * rr, yc + dir * Math.cos(a) * rr]);
    return pts;
  }
  function circleLoop(sc, r) { const pts = []; for (let a = 0; a < TAU; a += 0.5 / r) pts.push([sc + Math.cos(a) * r, -Math.sin(a) * r]); return pts; }
  function buildRobots() {
    const grid = new Map();
    for (const o of obstacles) {
      if (o.rho0 !== undefined) continue;
      const ext = o.type === 'circle' ? o.r : Math.hypot(o.hw, o.hd);
      for (let a = Math.floor((o.s - ext - 1.5) / 4); a <= Math.floor((o.s + ext + 1.5) / 4); a++) for (let b = Math.floor((o.y - ext - 1.5) / 4); b <= Math.floor((o.y + ext + 1.5) / 4); b++) {
        const k = gKey(a, b);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(o);
      }
    }
    const kinds = {}, mk = (kd) => kinds[kd] || (kinds[kd] = robotMesh(kd));
    const add = (kind, pts, v, name) => {
      const m = mk(kind), cum = [0];
      for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(M_wrap(b[0] - a[0]), b[1] - a[1])); }
      robots.push({ kind, name, pts, cum, len: cum[pts.length], u: H.hash(robots.length * 17 + 3) * cum[pts.length], v: 0, vmax: v, idx: 0, s: pts[0][0], y: pts[0][1], yaw: 0, pos: [0, 0, 0], M: m4.create(), m, near: false, wait: 0 });
    };
    // Note: one service loop per sector (between the lobby plaza and the first gate is too short; the long stretch between the two gates is used), 3 m wide, on the clear side.
    for (let k = 0; k < 6; k++) {
      const g0 = C.GATE_THETA[2 * k] * R, g1 = C.GATE_THETA[2 * k + 1] * R, kind = k === 5 ? 'rover' : 'agv', hw = kind === 'rover' ? 0.75 : 0.5;
      let best = null;
      for (const side of [1, -1]) for (const [a, b] of [[8.6, 11.4], [9.2, 11.6], [24.5, 27.5], [30.5, 33.5]]) {
        const ya = side * a, yb = side * b;
        let run0 = -1;
        for (let s = g0 + 14; s <= g1 - 14; s += 2) {
          const ok = routeClear([[s, ya], [s, yb], [s, (ya + yb) / 2]], hw, grid);
          if (ok && run0 < 0) run0 = s;
          if ((!ok || s + 2 > g1 - 14) && run0 >= 0) {
            const e = ok ? s : s - 2, L = e - run0;
            if (L > 50 && (!best || L > best.L)) best = { L, s0: run0, s1: e, ya, yb };
            run0 = -1;
          }
        }
      }
      if (!best) continue;
      const mid = (best.s0 + best.s1) / 2, half = Math.min(90, best.L / 2) - (Math.abs(best.yb - best.ya) / 2 + 2.5);
      const pts = laneLoop(mid - half, mid + half, best.ya, best.yb);
      if (routeClear(pts, hw, grid)) add(kind, pts, kind === 'rover' ? 0.9 : 1.3, 'S' + (k + 1) + (kind === 'rover' ? ' ROVER' : ' AGV'));
    }
    // Note: floor cleaners lap three lobby plazas outside the tower rail (r 10) and inside the benches and signs.
    for (const k of [0, 2, 4]) for (const r of [12.3, 12.0, 12.8]) { const pts = circleLoop(k * SP, r); if (routeClear(pts, 0.42, grid, true)) { add('cleaner', pts, 0.45, 'CLEANER ' + C.SPOKE_LABELS[k]); break; } }
    for (const rb of robots) {
      placeRobot(rb);
      H.render.addDynamic({ mesh: rb.m.mesh, bounds: rb.m.mesh.bounds, castShadow: true, getModel: () => (rb.near ? rb.M : null) });
    }
    H.phys.addWall('ring-robots', robotWall);
  }
  function placeRobot(rb) {
    const L = rb.len, u = ((rb.u % L) + L) % L, n = rb.pts.length;
    let i = rb.idx;
    if (rb.cum[i] > u || rb.cum[i + 1] < u) { i = 0; let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rb.cum[m] <= u) lo = m; else hi = m; } i = lo; }
    rb.idx = i;
    const a = rb.pts[i], b = rb.pts[(i + 1) % n], seg = rb.cum[i + 1] - rb.cum[i] || 1, k = (u - rb.cum[i]) / seg, ds = M_wrap(b[0] - a[0]), dy = b[1] - a[1];
    rb.s = wrapS(a[0] + ds * k); rb.y = a[1] + dy * k;
    const yaw = Math.atan2(dy, ds);
    let dyaw = yaw - rb.yaw; while (dyaw > Math.PI) dyaw -= TAU; while (dyaw < -Math.PI) dyaw += TAU;
    rb.yaw += dyaw * Math.min(1, 0.25 + Math.abs(dyaw));
    geo.cyl(rb.s / R, rb.y, R, rb.pos);
  }
  const _rp = [0, 0, 0], _rt = [0, 0, 0];
  function updateRobots(dt) {
    if (!robots.length) return;
    const P = H.player, cam = H.camera.pos, prho = Math.hypot(P.pos[0], P.pos[2]), onDeck = P.zone === 'ring' && Math.abs(prho - R) < 0.8;
    const ps = geo.theta(P.pos) * R, py = P.pos[1];
    for (let i = 0; i < robots.length; i++) {
      const rb = robots[i];
      let block = false;
      if (onDeck) {
        const ds = M_wrap(ps - rb.s), dy = py - rb.y;
        if (ds * ds + dy * dy < 64) {
          const c = Math.cos(rb.yaw), sn = Math.sin(rb.yaw), al = ds * c + dy * sn, lt = -ds * sn + dy * c;
          block = (al > -rb.m.hr && al < rb.m.hl + 3.5 && Math.abs(lt) < rb.m.hw + 1.0) || al * al + lt * lt < 4;
        }
      }
      const target = block ? 0 : rb.vmax;
      rb.v += Math.max(-1.6 * dt, Math.min(0.5 * dt, target - rb.v));
      rb.u += rb.v * dt;
      placeRobot(rb);
      const dx = rb.pos[0] - cam[0], dy2 = rb.pos[1] - cam[1], dz = rb.pos[2] - cam[2];
      rb.near = dx * dx + dy2 * dy2 + dz * dz < 260 * 260;
      if (rb.near) geo.basis(rb.pos, rb.yaw, 1, rb.M);
    }
  }
  const _wp = [0, 0, 0];
  function robotWall(feet, radius) {
    const rho = Math.hypot(feet[0], feet[2]);
    if (Math.abs(rho - R) > 0.6 || !robots.length) return null;
    const ps = geo.theta(feet) * R, py = feet[1];
    let pa = 0, pb = 0;
    for (let i = 0; i < robots.length; i++) {
      const rb = robots[i], ds = M_wrap(ps - rb.s), dy = py - rb.y;
      if (ds * ds + dy * dy > 16) continue;
      const c = Math.cos(rb.yaw), sn = Math.sin(rb.yaw), al = ds * c + dy * sn, lt = -ds * sn + dy * c;
      if (rb.kind === 'cleaner') {
        const d = Math.hypot(al, lt), min = rb.m.hw + radius;
        if (d < min && d > 1e-4) { const k = (min - d) / d; pa += ds * k; pb += dy * k; }
        continue;
      }
      const ex = (al >= 0 ? rb.m.hl : rb.m.hr) + radius - Math.abs(al), ey = rb.m.hw + radius - Math.abs(lt);
      if (ex <= 0 || ey <= 0) continue;
      let qa = 0, ql = 0;
      if (ex < ey) qa = al >= 0 ? ex : -ex; else ql = lt >= 0 ? ey : -ey;
      pa += qa * c - ql * sn; pb += qa * sn + ql * c;
    }
    if (!pa && !pb) return null;
    const t = geo.tangent(feet, _rt);
    _wp[0] = t[0] * pa; _wp[1] = pb; _wp[2] = t[2] * pa;
    return _wp;
  }

  // ------------------------------------------------------------------ X34 jog lane: lap timing over one revolution of the deck and apparent-g meters beside the walkway
  const _jt = [0, 0, 0];
  function jogSpeed() { const P = H.player, t = geo.tangent(P.pos, _jt); return P.vel[0] * t[0] + P.vel[2] * t[2]; }
  // Note: apparent gravity in g from core (player.gApp / phys.apparentG), else (OMEGA - v_t / rho)^2 rho / G0 with v_t along +t (spinward = -t is heavier).
  function jogG() {
    const P = H.player;
    if (typeof P.gApp === 'number' && P.grounded && P.gApp > 0) return P.gApp;
    if (H.phys.apparentG) return H.phys.apparentG(P.pos, P.vel);
    const rho = Math.hypot(P.pos[0], P.pos[2]), w = C.OMEGA - jogSpeed() / rho;
    return (w * w * rho) / C.G0;
  }
  function updateJog(dt) {
    const P = H.player, rho = Math.hypot(P.pos[0], P.pos[2]), now = H.time.real;
    const on = P.zone === 'ring' && Math.abs(rho - R) < 0.8 && Math.abs(P.pos[1]) < 14 && !seat.cur;
    const th = geo.theta(P.pos);
    if (!on) { jog.t0 = -1; jog.acc = 0; jog.g = 1; jog.v = 0; return; }
    jog.v = jogSpeed(); jog.g = jogG();
    if (jog.t0 < 0) { jog.t0 = now; jog.acc = 0; jog.th = th; return; }
    let d = (th - jog.th) * R; jog.th = th;
    if (d > CIRC / 2) d -= CIRC; else if (d < -CIRC / 2) d += CIRC;
    if (Math.abs(d) > 40) { jog.t0 = now; jog.acc = 0; return; }
    jog.acc += d;
    if (Math.abs(jog.acc) >= CIRC) {
      jog.last = now - jog.t0; jog.best = jog.best > 0 ? Math.min(jog.best, jog.last) : jog.last;
      jog.acc -= Math.sign(jog.acc) * CIRC; jog.t0 = now;
      H.events.emit('jog-lap', { time: jog.last, best: jog.best });
    }
  }
  const gmDraw = (ctx, w, h, S) => {
    const g = jog.g, v = jog.v, spinward = v < -0.3, anti = v > 0.3, pct = (g - 1) * 100;
    ctx.fillStyle = S.bg; ctx.fillRect(0, 0, w, h); ctx.fillStyle = S.accent; ctx.fillRect(0, 0, w, 6);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = S.ink; ctx.font = `300 22px ${S.sans}`; ctx.fillText('JOG LANE · APPARENT GRAVITY', 18, 30);
    ctx.fillStyle = S.dim; ctx.font = `11px ${S.mono}`; ctx.fillText('g = (Ω − v/ρ)² ρ   Ω 0.0765 rad/s   ρ 1675 m', 18, 54);
    ctx.fillStyle = S.ink; ctx.font = `300 96px ${S.mono}`; ctx.fillText(g.toFixed(3), 18, 130);
    ctx.fillStyle = S.dim; ctx.font = `300 34px ${S.sans}`; ctx.fillText('g', 318, 146);
    ctx.fillStyle = Math.abs(pct) > 2 ? S.accent : S.dim; ctx.font = `500 22px ${S.mono}`; ctx.textAlign = 'right';
    ctx.fillText((pct >= 0 ? '+' : '−') + Math.abs(pct).toFixed(1) + ' %', w - 18, 110);
    ctx.fillStyle = S.dim; ctx.font = `500 14px ${S.sans}`; ctx.fillText(spinward ? 'SPINWARD · HEAVIER' : anti ? 'ANTISPINWARD · LIGHTER' : 'STANDING', w - 18, 142);
    ctx.textAlign = 'left';
    const x0 = 18, x1 = w - 18, gx = (x) => x0 + ((x - 0.7) / 0.7) * (x1 - x0);
    ctx.fillStyle = S.rule; ctx.fillRect(x0, 190, x1 - x0, 14);
    ctx.fillStyle = S.ink; ctx.fillRect(gx(1) - 1, 184, 2, 26);
    ctx.fillStyle = S.accent; ctx.fillRect(Math.min(gx(1), gx(g)), 190, Math.abs(gx(g) - gx(1)), 14);
    ctx.fillStyle = S.dim; ctx.font = `11px ${S.mono}`; for (const t of [0.8, 1.0, 1.2]) { ctx.fillText(t.toFixed(1), gx(t) - 10, 222); }
    ctx.fillStyle = S.dim; ctx.font = `500 13px ${S.sans}`; ctx.fillText('SPEED', 18, 262); ctx.fillText('LAP', 180, 262); ctx.fillText('LAST · BEST', 330, 262);
    ctx.fillStyle = S.ink; ctx.font = `20px ${S.mono}`;
    ctx.fillText(Math.abs(v).toFixed(1) + ' m/s', 18, 292);
    ctx.fillText(jog.t0 >= 0 ? (Math.abs(jog.acc) / 1000).toFixed(2) + ' km' : '—', 180, 292);
    ctx.fillText(jog.best > 0 ? mmss(jog.last) + ' · ' + mmss(jog.best) : '— · —', 330, 292);
    ctx.fillStyle = S.dim; ctx.font = `11px ${S.mono}`; ctx.fillText('ONE LAP = 10.52 KM · SPINWARD IS −θ', 18, 330);
  };
  function buildGMeters() {
    // Note: one meter per lobby at the walkway edge 28 m past the plaza, facing the walkway, on two posts.
    for (let k = 0; k < 6; k++) {
      const s = k * SP + 28, y = 3.75;
      if (!isFree(s, y, 1.2)) continue;
      const pn = H.panel.create(512, 344, gmDraw, { brightness: 1.2, range: 45 });
      const pos = geo.cyl(wrapS(s) / R, y, R - 1.55);
      mountPanel(chOf(s).L0, pn, { pos, normal: [0, -1, 0], width: 1.1, mount: 'posts', floor: 1.55, site: 'jog-gmeter', label: 'G-METER ' + C.SPOKE_LABELS[k] });
      for (const e of [-0.43, 0.43]) obc(s + e, y + 0.05, 0.08, 2.2);
      reserve(s - 1, s + 1, y - 0.5, y + 0.6);
    }
  }

  // ------------------------------------------------------------------ X31 staged dimming: collected light panels in 4 emissive steps, picked from H.env.eclipsePrep
  const IDENT = m4.create(), DIM_E = [0.5, 0.3, 0.14, 0.03], DIM_C = [0xffffff, 0xf2ece4, 0xb8b4ae, 0x6a6f74];
  let dimLevel = 0;
  function buildDimLights() {
    if (!dimPanels.length) return;
    DIM_E.forEach((e, i) => {
      const mb = new H.MeshBuilder(1024);
      mt(mb, DIM_C[i], 0.3, 0, e);
      for (const [s, y, hh, base] of dimPanels) bx(mb, s, y, 0.7, 0.2, hh - 0.04, hh, base);
      const mesh = mb.upload();
      H.render.addDynamic({ mesh, bounds: mesh.bounds, castShadow: false, getModel: () => (dimLevel === i ? IDENT : null) });
    });
  }
  // ------------------------------------------------------------------ places, labeler, interactions
  function lookDir(s, a, b, c) { const f = geo.frameAt(wrapS(s) / R); return v3.normalize([0, 0, 0], [f.t[0] * a + f.up[0] * c, b, f.t[2] * a + f.up[2] * c]); }
  function addPlaces() {
    const P = (id, label, s, y, look, rho = R) => H.places.add({ id, label, pos: geo.cyl(wrapS(s) / R, y, rho), look });
    const PA = (id, label, key) => { const q = placeAt[key || id]; if (q) P(id, label, q.s, q.y, lookDir(q.s, q.look[0], q.look[1], q.look[2]), q.rho || R); };
    for (let k = 0; k < 6; k++) P('plaza-' + C.SPOKE_LABELS[k], 'Spoke ' + C.SPOKE_LABELS[k] + ' Lobby', k * SP + 32, 4, lookDir(k * SP, -1, 0, 0));
    const gw = geo.deckPoint(Math.PI / 6 - 0.012, 45, 0);
    H.places.add({ id: 'glasswalk', label: 'Glass-side walkway', pos: gw.pos, look: v3.normalize([0, 0, 0], [gw.up[0] * 0.3, 1, gw.up[2] * 0.3]) });
    PA('ops', 'Operations Centre');
    PA('mess', 'Mess');
    PA('clinic', 'Medical Centre');
    P('quarters', 'Crew quarters', U(-31), 0.3, lookDir(SPORT, 0.6, 0.8, 0.05), FR);
    P('home-core', 'Home Core', U(-50), 0, lookDir(SPORT, 1, 0, 0.02), FR);
    P('gate-A1', 'Gate A1', C.GATE_THETA[0] * R - 16, 0, lookDir(C.GATE_THETA[0] * R, 1, 0, 0.1));
    PA('labs', 'Science wing');
    PA('observatory', 'Observatory');
    PA('containment', 'Containment suite');
    PA('hydroponics', 'Hydroponics · grow hall');
    PA('crop-bays', 'Crop bays');
    PA('engineering', 'Power & machinery');
    PA('life-support', 'Life support');
    PA('fabrication', 'Fabrication hall');
    PA('eva', 'Hull access · robots / cargo');
    P('home-cabin', 'Home Core · sleeping cabin C-09', U(-28), 6.5, lookDir(SPORT - 28, 0, -1, 0), FR);
  }
  function addLabelsAndInteractions() {
    H.zone.addLabeler((p, zone) => {
      if (zone !== 'ring') return null;
      const rho = Math.hypot(p[0], p[2]), th = geo.theta(p), s = th * R, y = p[1];
      if (rho > R + 1) {
        for (const q of lvlRects) if (q.label && s > q.s0 && s < q.s1 && y >= q.y0 && y <= q.y1) return q.label;
        for (const k in shafts) { const q = shafts[k]; if (s - q.sP > -14 && s - q.sP < 18 && Math.abs(y - q.yc) < 5) return LEVELS[q.key].label + (s - q.sP > 14.5 ? ' · Lift' : ' · Stairs'); }
        return null;
      }
      const i = geo.chunkOf(th);
      if (i % 16 === 0) return 'Spoke ' + C.SPOKE_LABELS[i / 16] + ' Lobby';
      const seg = Math.floor(i / 16);
      for (const q of wingRects) if (q.base === R && s > q.s0 && s < q.s1 && y > q.y0 && y < q.y1) return 'Sector ' + (seg + 1) + ' · ' + q.label;
      const u = s - segMid(seg);
      return 'Sector ' + (seg + 1) + ' · ' + (Math.abs(u) < 230 || (seg === 0 && i <= 2) ? C.SEGMENT_PROGRAMS[seg] : 'Corridor');
    });
    // Note: the level lifts are real machines (61-level-lifts.js, call and car buttons through the controls); there is no teleport here.
    H.interact.add({ id: 'ring-seat', test: seatTest, activate: () => { if (seat.cur) stand(); else if (seatBest) sit(seatBest); } });
    H.events.on('door-near', (e) => { const d = doorById[e.id]; if (d) { if (d.plain) d.near = true; else d.open = true; } });
    H.events.on('door-far', (e) => { const d = doorById[e.id]; if (d) { d.near = false; d.open = false; } });
  }

  // ------------------------------------------------------------------ module
  // Note: belt skin (G15.10): per unit a phase (m of travel along +s, mod 30 = the chevron period; the slat period divides it) and a skin amount that fades in with speed; unpowered, tripped, jammed or stopped units stay plain floor.
  // Note: lane data for checks and stills: halves, shader chevron expression, painted stencils, shader unit lookup mirror, live skin state, optional force(row) -> {v, on}.
  const lane = { halves: LANE_HALVES, chevGlsl: CHEV_GLSL, chevTerms: CHEV_TERMS, stencils: LANE_STENCILS, units: BELT_U, unitAt: beltIndexAt, idxGlsl: BELT_IDX_GLSL, lamp: LAMP_Y, edge: LANE_EDGE, pattern: LANE_PATTERN, step: (dt) => updateBeltSkin(dt), phase: null, amount: null, fade: null, force: null };
  // Note: beltAcc is the float64 phase accumulator (a Float32Array one drifts 0.04 m per hour and differs per unit); beltPh is the float32 upload copy.
  const beltAcc = new Float64Array(4 * BELT_U.nq), beltPh = new Float32Array(4 * BELT_U.nq), beltAmt = new Float32Array(4 * BELT_U.nq), beltFd = new Float32Array(4 * BELT_U.nq).fill(1), beltLive = [], tgv = [0, 0, 0];
  // Note: speed source: the lane.force hook (stills, checks) first, then the ops mirror H.opsBind.belt.get(id).m {v, supply, jam, estop, trips} (4 Hz snapshot, extrapolated by its owner).
  function beltView(row) {
    const f = lane.force;
    if (f) return f(row) || null;
    const b = H.opsBind && H.opsBind.belt && H.opsBind.belt.get ? H.opsBind.belt.get(row.id) : null, m = b && b.m;
    if (!m) return null;
    // Note: the skin follows the mirrored speed also while a tripped, jammed or unpowered unit brakes, so it is plain floor exactly when the floor stops carrying.
    return { v: Math.max(0, +m.v || 0), on: true };
  }
  function updateBeltSkin(dt) {
    const rows = C.BELTS, full = 0.25 * C.BELT.speed, pl = H.player;
    // Note: player speed along +s (station frame, drift included); a slat moves dir * v relative to the ground, so dir * v - vp relative to the eye.
    const vp = pl && pl.pos && pl.vel ? v3.dot(pl.vel, geo.tangent(pl.pos, tgv)) : 0;
    for (let i = 0; i < rows.length; i++) {
      const st = beltView(rows[i]), v = st && st.on ? st.v : 0;
      beltFd[i] = slatFade(rows[i].dir * v - vp, dt);
      if (v > 0) beltPh[i] = beltAcc[i] = (((beltAcc[i] + rows[i].dir * v * dt) % 30) + 30) % 30;
      beltAmt[i] = Math.min(1, v / full);
      beltLive[i] = v;
    }
    H.env.beltPhase = beltPh; H.env.beltAmt = beltAmt; H.env.beltFd = beltFd; lane.phase = beltPh; lane.amount = beltAmt; lane.fade = beltFd; lane.live = beltLive;
  }
  H.addModule({
    name: 'ring',
    order: 30,
    label: 'Laying the deck',
    transparentOrder: 25,
    init(ctx) {
      const t0 = performance.now();
      KIT = !!(H.props && H.props.add && H.props.addInstances && H.props.instanced && H.screens && H.screens.register && H.screens.layouts);
      const tm = {}, mark = (k) => { const n = performance.now(); tm[k] = Math.round(n - (mark.t || t0)); mark.t = n; };
      buildHomeCore(); mark('core');
      progCrew(); mark('crew'); progLabs(); mark('labs'); progHydro(); mark('hydro'); progPower(); mark('power'); progLife(); mark('life'); progFab(); mark('fab');
      ctx.progress(0.3, 'Fitting out the ship');
      for (let k = 0; k < 6; k++) { buildLobby(k); towerPit(k); }
      mark('lobbies');
      buildSignage();
      buildCorridorDressing(); mark('dressing');
      buildGMeters();
      for (let k = 0; k < 6; k++) shelterHatch(segMid(k) + 240, 10);
      ctx.progress(0.6, 'Laying the deck');
      flushFloorText();
      for (let i = 0; i < C.N_CHUNKS; i++) buildDeck(i);
      for (const L of levelMeshes) H.render.addStatic({ mesh: L.mb.upload(), castShadow: true, maxDist: 350 });
      const mb = new H.MeshBuilder(512);
      mt(mb, 0x3d4146, 0.45, 0.7, 0, 2);
      mb.cylinder(0.12, 6, 8, { rTop: 0.08 });
      mb.box([0, 0.05, 0], [0.25, 0.05, 0.25]);
      mb.box([0, 6, 0], [0.9, 0.06, 0.12]);
      mt(mb, 0xfff0d8, 0.3, 0, 0.9, 0, NE);
      mb.box([0.6, 5.9, 0], [0.25, 0.05, 0.1]).box([-0.6, 5.9, 0], [0.25, 0.05, 0.1]);
      const mast = mb.upload();
      let md = [];
      for (let j = 0; j < C.N_RIBS; j += 4) {
        const s = j * RIBL;
        for (const y of [-18, 18]) {
          if (!isFree(s, y, 1.5)) continue;
          const p = geo.cyl(s / R, y, R);
          md.push(p[0], p[1], p[2], 0, 1, H.hash(j), 0);
          obc(s, y, 0.2, 6);
          far(s - 0.6, y, 5.85, [3.2, 2.5, 1.8], 0.5); far(s + 0.6, y, 5.85, [3.2, 2.5, 1.8], 0.5);
        }
        if (j % 72 === 68 && md.length) { const inst = H.mat.instanced(mast, new Float32Array(md)); H.render.addStatic({ mesh: inst, castShadow: true, maxDist: 700 }); md = []; }
      }
      if (md.length) { const inst = H.mat.instanced(mast, new Float32Array(md)); H.render.addStatic({ mesh: inst, castShadow: true, maxDist: 700 }); }
      for (let j = 0; j < C.N_RIBS; j++) for (const y of [-3.45, 3.45]) far(j * RIBL, y, 0.05, [2.6, 2.0, 1.4], 0.35);
      mark('deck');
      ctx.progress(0.8, 'Wiring the lights');
      for (let i = 0; i < C.N_CHUNKS; i++) {
        const c = chunks[i];
        const l0 = c.L0.upload(), l1 = c.L1.upload(), l2 = c.L2.upload();
        H.render.addStatic({ castShadow: true, bounds: unionBounds(unionBounds(l0.bounds, l1.bounds), l2.bounds), fade: 0.12, lods: [{ mesh: l0, maxDist: 320 }, { mesh: l1, maxDist: 1300 }, { mesh: l2, maxDist: 6000 }] });
        chunks[i] = null;
      }
      mark('upload');
      flushGlass();
      flushKit(); mark('kit');
      buildDimLights();
      buildRobots(); buildSeatGrid(); mark('robots');
      H.phys.addObstacles('ring', obstacles);
      setupPhysics();
      addPlaces();
      addLabelsAndInteractions();
      for (const k of ['mh1', 'mh2', 'pwr', 'switch']) { const b = DECKB[k]; H.emitters.add({ type: 'machinery', pos: geo.deckPoint(wrapS(b.s) / R, b.side * (YF + 13), 3).pos, radius: 60, gain: k === 'pwr' ? 0.8 : 0.6 }); }
      buildFar();
      buildDynamics();
      buildDoorLeaves();
      // Note: toolkit for js/37-routes.js (floor lines, labels); palettes and route colours stay the single source in this file.
      H.ringKit = { SAFETY_AMBER, text, textW, supportAdd, supportLocal, stackFrame, floorBlocked, floorPlace, claimFloor, setFloorOwner, glyphMisses, glyphKeys: () => Object.keys(GLYPH), plateM, signArrow, withArrow, wrapS, mix3, ROUTE_COL, WING_FUNC, SECTOR_PAL, palOfS, SP, SPORT, ROUTE_OPS, REGISTER, sign, consolePlate, stationPlate, wallLabelCut };
      H.ring = { floorSag: FLOOR_SAG, floorMarks, floorPlates, floorTexts, floorPads, floorSkipped, coreWallPieces, floorDoorRect: doorRect, floorObRect: obRect, glyphMisses, stats: { obstacles: obstacles.length, farLights: farCount, glass: glassItems.length, doors: doorList.length, ms: Math.round(performance.now() - t0), phases: tm, kitGeo: kitCache.size, kitCalls: kitCalls }, doors: doorList, places: placeAt, levels: LEVELS, planless, deck: DECKB, wings: wingInfo, walk: { pits, levels: lvlRects, stairs: stairsList }, shafts, signs: signList, platePosts: postList, doorLamps, doorMarks, canopies: canopyList, ops2, seats: seatList, lane, obstacles, reserved, robots, jog, get dimLevel() { return dimLevel; } };
      // Note: X28 seat API for other modules: add({pos (floor point under the seat), Y (facing), h (seat height), w?, both?, front?, label?}) → seat (static seats only; moving cabs need their own attach-based seating).
      H.seats = {
        list: seatList,
        add(o) { const th = geo.theta(o.pos); return addSeat(th * R, o.pos[1], o.h, o.Y, { w: o.w, both: o.both, any: o.any, front: o.front, label: o.label }, Math.hypot(o.pos[0], o.pos[2])); },
        sit: (q) => sit(q), stand: () => { if (seat.cur) stand(); },
        get current() { return seat.cur; },
      };
    },
    update(dt) {
      updateSeat(dt);
      updateRobots(dt);
      updateJog(dt);
      updateBeltSkin(dt);
      dimLevel = Math.max(0, Math.min(3, Math.floor((H.env.eclipsePrep || 0) * 3.999)));
      const rate = 2.8 * dt, pp = H.player.pos, fw = H.player.forward;
      for (let i = 0; i < doorList.length; i++) {
        const d = doorList[i];
        if (d.plain) {
          const want = d.near && plainWant(d, pp, fw);
          if (want && !d.open) H.events.emit('door-open', { id: d.id });
          d.open = want;
          d.amt = want ? Math.min(1, d.amt + rate * 2) : Math.max(0, d.amt - rate);
        } else d.amt = d.open ? Math.min(1, d.amt + rate) : Math.max(0, d.amt - rate * 0.6);
      }
    },
    drawTransparent(f) {
      const lvl = H.env.lampLevel;
      if (!farProg || !farCount || lvl < 0.01 || f.zone !== 'ring' && f.zone !== 'spoke' && f.zone !== 'exterior') return;
      const gl = H.gl.ctx;
      farProg.use();
      farProg.set1f('uLevel', lvl);
      gl.bindVertexArray(farVao);
      gl.drawArrays(gl.POINTS, 0, farCount);
      gl.bindVertexArray(null);
      H.render.countDraw(farCount, 1);
    },
  });
})();
} catch (e) { __halcyonFileError("30-ring.js", e); } }
