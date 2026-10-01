'use strict';
/* ==== 10-sky.js ==== */
window.__halcyonFile = "10-sky.js";
{ try {
// Note: SKY module: procedural stars and galaxy, sun, Calliope-3 from a baked cubemap (rings, clouds, aurora), Thalia; owns SKY_FN and ENV_FN.
(() => {
  const C = H.C;
  const D = C.PLANET_DIST / C.PLANET_R;
  // Note: planet spin axis = ring normal (inertial); chosen so the rings stay open over most of the polar orbit.
  const AX = H.v3.normalize([0, 0, 0], [0.156, 0.886, 0.436]);
  const E1 = H.v3.normalize([0, 0, 0], H.v3.cross([0, 0, 0], AX, [0, 0, 1]));
  const E2 = H.v3.cross([0, 0, 0], E1, AX);
  const f = (x) => x.toFixed(6);
  const v = (a) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;
  const BAKE_SIZE = { low: 512, medium: 1024, high: 1536, ultra: 2048 };
  // Note: storm systems in the cloud frame: [lat°, lon°, radius (rad), strength]; the bake twists clouds here and SKY_FN spins them.
  const STORMS = [[17, 20, 0.2, 1.0], [-21, 140, 0.17, 0.92], [27, 228, 0.14, 0.78], [-47, 300, 0.27, 0.55], [54, 100, 0.24, 0.5], [-12, 262, 0.12, 0.85]];
  const rad = Math.PI / 180;
  const STORM_GLSL = `const vec4 SKY_STORM[6] = vec4[6](${STORMS.map(([la, lo, r]) => `vec4(${f(Math.cos(la * rad) * Math.cos(lo * rad))}, ${f(Math.sin(la * rad))}, ${f(Math.cos(la * rad) * Math.sin(lo * rad))}, ${f(r)})`).join(', ')});
const float SKY_STORM_K[6] = float[6](${STORMS.map((s) => f(s[3])).join(', ')});`;

  H.glsl.chunk('SKY_FN', `
#include COMMON
#include NOISE
uniform samplerCube uEnvMap;
const float SKY_D = ${f(D)};
const vec3 SKY_AX = ${v(AX)};
const vec3 SKY_E1 = ${v(E1)};
const vec3 SKY_E2 = ${v(E2)};
const vec3 SKY_GAL = vec3(0.3455, 0.2764, 0.8966);
const float SKY_SUN_R = 0.004625;

#ifdef SKY_PIXANG
float sky_pixAng() { return SKY_PIXANG; }
#else
float sky_pixAng() { return 2.0 / (max(abs(uProj[1][1]), 0.2) * max(uResolution.y, 64.0)); }
#endif
vec3 sky_toBody(vec3 ni, float ang) {
  float c = cos(ang), s = sin(ang);
  vec3 e1 = SKY_E1 * c + SKY_E2 * s;
  vec3 e2 = SKY_E2 * c - SKY_E1 * s;
  return vec3(dot(ni, e1), dot(ni, SKY_AX), dot(ni, e2));
}
float sky_ringDens(float r) {
  if (r < 1.4 || r > 2.3) return 0.0;
  float x = (r - 1.4) / 0.9;
  float d = 0.62 + 0.22 * sin(r * 61.0) * sin(r * 23.0 + 1.3) + 0.25 * (hash11(floor(r * 160.0)) - 0.5);
  d *= smoothstep(0.0, 0.06, x) * smoothstep(1.0, 0.95, x);
  d *= 1.0 - 0.95 * (1.0 - smoothstep(0.0, 0.022, abs(r - 1.86)));
  d *= 1.0 - 0.8 * (1.0 - smoothstep(0.0, 0.009, abs(r - 2.14)));
  d *= mix(0.35, 1.0, smoothstep(0.08, 0.3, x));
  return saturate(d);
}

#ifndef SKY_ENV_BAKE
${STORM_GLSL}
// Note: storm cloud density around centre c (cloud frame, right-handed tangents t1/t2); arms trail inward in the spin sense sg and turn by phi.
float sky_stormArms(vec3 p, vec3 c, vec3 t1, vec3 t2, float R, float sg, float phi, float eyeW, float warp, out vec2 sr) {
  vec2 q = vec2(dot(p, t1), dot(p, t2));
  float r = length(q) + 1e-4;
  sr = vec2(atan(q.y, q.x) + sg * 1.7 * log(r / R) - sg * phi, r / R);
  float arm = 0.5 + 0.5 * cos(2.0 * sr.x + warp);
  float d = smoothstep(0.3, 0.92, arm) * smoothstep(R, R * 0.28, r);
  d = max(d, smoothstep(R * 0.5, R * 0.18, r));
  float re = R * 0.09;
  d = max(d, eyeW * exp(-pow((r - re) / (re * 0.45), 2.0)));
  return d * mix(1.0, smoothstep(re * 0.35, re * 0.8, r), eyeW) * step(0.0, dot(p, c));
}
// Note: lightning cells: each 3-D cell on the cloud sphere fires short multi-stroke flickers, more often where conv (convective strength) is high.
float sky_lightning(vec3 p, float conv, float t) {
  vec3 g = p * 26.0;
  vec3 ci = floor(g);
  vec3 h3 = hash33(ci + 3.1);
  vec3 fc = fract(g) - 0.5;
  vec3 fr = fc - 0.3 * (h3 - 0.5);
  float tt = t * (1.4 + 1.4 * h3.x) + h3.y * 50.0;
  float fp = fract(tt);
  float on = step(1.0 - 0.16 * conv, hash13(ci + floor(tt) * 0.618));
  float fl = exp(-fp * 16.0) + 0.7 * exp(-abs(fp - 0.16) * 45.0) + 0.4 * exp(-abs(fp - 0.31) * 55.0);
  // Note: the window fades every flash to zero before the cell faces, so no square edges.
  vec3 a = abs(fc);
  float win = smoothstep(0.5, 0.32, max(a.x, max(a.y, a.z)));
  float r2 = dot(fr, fr);
  return on * fl * win * (0.45 * exp(-r2 * 15.0) + 1.3 * exp(-r2 * 110.0));
}
#endif

vec3 sky_starLayer(vec3 di, float N, float prob, float gain, float pa, float seed, bool spikes) {
  vec3 a = abs(di);
  vec2 uv; float face;
  if (a.x >= a.y && a.x >= a.z) { uv = di.yz / a.x; face = di.x > 0.0 ? 0.0 : 1.0; }
  else if (a.y >= a.z) { uv = di.xz / a.y; face = di.y > 0.0 ? 2.0 : 3.0; }
  else { uv = di.xy / a.z; face = di.z > 0.0 ? 4.0 : 5.0; }
  vec2 g = (uv * 0.5 + 0.5) * N;
  vec2 cell = floor(g);
  float h = hash13(vec3(cell, face * 17.0 + seed));
  if (h > prob) return vec3(0.0);
  vec2 off = (hash22(cell + face * 7.13 + seed) - 0.5) * 0.44;
  vec2 dr = (g - cell - 0.5 - off) * (2.0 / N) / (1.0 + dot(uv, uv));
  float sig = pa * 0.62;
  float u = hash12(cell * 1.37 + face + seed * 3.1);
  float flux = gain * pow(u, 7.0) + gain * 0.006;
#ifdef SKY_ENV_BAKE
  // Note: a star covers one env texel; keep its energy close to a screen-pixel star.
  flux *= (0.0025 * 0.0025) / (pa * pa);
#endif
  float t = hash12(cell + 11.1 * face + seed);
  vec3 tint = t < 0.3 ? mix(vec3(1.0, 0.62, 0.36), vec3(1.0, 0.86, 0.7), t / 0.3) : mix(vec3(1.0, 0.95, 0.9), vec3(0.66, 0.78, 1.0), (t - 0.3) / 0.7);
  float r2 = dot(dr, dr);
  float s = exp(-r2 / (2.0 * sig * sig));
  if (spikes && u > 0.975) {
    float w = pa * 0.35, L = pa * 7.0;
    s += 0.12 * (exp(-abs(dr.x) / L - dr.y * dr.y / (2.0 * w * w)) + exp(-abs(dr.y) / L - dr.x * dr.x / (2.0 * w * w)));
  }
  return tint * flux * s;
}

vec3 sky_space(vec3 di, bool full) {
  float pa = sky_pixAng();
  float x = dot(di, SKY_GAL);
  float band = exp(-x * x * 14.0);
  vec3 col = sky_starLayer(di, 48.0, 0.14, 26.0, pa, 1.0, full);
#ifdef SKY_ENV_BAKE
  col += vec3(0.30, 0.31, 0.42) * band * 0.05;
#else
  if (full) {
    col += sky_starLayer(di, 130.0, 0.16, 4.0, pa, 7.0, false);
    col += sky_starLayer(di, 260.0, 0.05 + 0.35 * band, 1.0, pa, 13.0, false);
    if (band > 0.02) {
      float n1 = fbm3(di * 3.2 + 2.0, 4);
      float n2 = fbm3(di * 6.5 + 9.0, 3);
      float dust = smoothstep(0.05, 0.45, fbm3(di * 9.0 + 4.0, 3)) * exp(-x * x * 90.0);
      vec3 neb = vec3(0.40, 0.18, 0.62) * smoothstep(0.0, 0.55, n1) + vec3(0.08, 0.42, 0.46) * smoothstep(0.15, 0.65, n2);
      col += (vec3(0.30, 0.31, 0.40) * (0.55 + 0.45 * n1) + neb * 1.4) * band * 0.08 * (1.0 - 0.75 * dust);
    }
  } else {
    col += vec3(0.30, 0.31, 0.42) * band * 0.05;
  }
#endif
  return col;
}

vec3 sky_moon(vec3 d, out float hit) {
  vec3 P = uMoonDir.xyz;
  float sr = sin(uMoonDir.w);
  float b = dot(d, P);
  float c2 = max(1.0 - b * b, 0.0);
  hit = 0.0;
  if (b <= 0.0 || c2 >= sr * sr * 1.2) return vec3(0.0);
  float edge = (sqrt(c2) - sr) / sky_pixAng();
  hit = saturate(0.5 - edge);
  vec3 n = normalize(d * (b - sqrt(max(sr * sr - c2, 0.0))) - P);
  vec3 ni = transpose(mat3(uStarRot)) * n;
  float alb = 0.34 + 0.12 * vnoise3(ni * 5.0) - 0.1 * smoothstep(0.5, 0.7, vnoise3(ni * 2.2 + 5.0));
  for (int k = 0; k < 2; k++) {
    vec3 p = ni * (k == 0 ? 4.0 : 9.0) + float(k) * 3.7;
    vec3 c = floor(p), fr = fract(p) - (0.3 + 0.4 * hash33(c));
    float r = 0.12 + 0.16 * hash13(c + 1.3);
    float dd = length(fr) / r;
    alb *= 1.0 - 0.25 * smoothstep(1.0, 0.8, dd) + 0.18 * smoothstep(0.7, 1.0, dd) * smoothstep(1.25, 1.0, dd);
  }
  float lit = dot(n, uSunDir.xyz);
  return (vec3(alb) * vec3(1.0, 0.98, 0.95) * SUN_S * 0.9 * max(lit, 0.0) * uSunDir.w + vec3(0.003, 0.004, 0.006)) * hit;
}

// Note: Calliope-3 with rings and atmosphere; trans = how much of the background still shows through.
vec3 sky_planet(vec3 d, bool full, out float trans) {
  trans = 1.0;
  vec3 Pd = uPlanetDir.xyz;
  vec3 Cc = Pd * SKY_D;
  vec3 S = uSunDir.xyz;
  mat3 toI = transpose(mat3(uStarRot));
  vec3 AXs = mat3(uStarRot) * SKY_AX;
  float b = dot(d, Cc);
  float disc = b * b - (SKY_D * SKY_D - 1.0);
  float tP = (disc > 0.0 && b > 0.0) ? b - sqrt(disc) : 1e9;
  float behind = pow(max(dot(Pd, S), 0.0), 3.0);
  vec3 redCol = mix(vec3(1.0, 0.55, 0.2), vec3(0.95, 0.16, 0.04), smoothstep(0.985, 0.999, dot(Pd, S)));
  vec3 col = vec3(0.0);

  if (tP < 1e8) {
    trans = 0.0;
    vec3 n = d * tP - Cc;
    // Note: explicit LOD from the pixel footprint keeps every planet fetch gradient-free, so FXC can keep the branches real.
    float lodP = log2(max(sky_pixAng() * tP / max(dot(n, -d), 0.15) * float(textureSize(uEnvMap, 0).x) * 0.64, 1.0));
    float spin = timeSec() * (TAU / 1500.0);
    vec3 ni = toI * n;
    vec3 nb = sky_toBody(ni, spin);
    vec3 Sb = sky_toBody(toI * S, spin);
    vec3 db = sky_toBody(toI * d, spin);
    vec4 tx = textureLod(uEnvMap, nb, lodP);
    float h = tx.r, moist = tx.g;
    float cang = spin * 0.85 + 0.4;
    vec3 nbc = sky_toBody(ni, cang);
    nbc += 0.012 * vec3(sin(nbc.y * 9.0 + timeSec() * 0.02), 0.0, cos(nbc.x * 8.0 - timeSec() * 0.017));
    float cl = textureLod(uEnvMap, nbc, lodP).b;
    float land = step(0.5, h);
    float storm = 0.0, stormSh = 0.0, conv = 0.0;
#ifndef SKY_ENV_BAKE
    if (full) {
      // Note: only the nearest storm centre spins (storms never overlap): one rotated cloud fetch, cross-faded into the static layer.
      vec4 sc = SKY_STORM[0];
      float sk = SKY_STORM_K[0], best = -2.0;
      for (int i = LOOP_ZERO; i < 6; i++) {
        float k = dot(nbc, SKY_STORM[i].xyz);
        if (k > best) { best = k; sc = SKY_STORM[i]; sk = SKY_STORM_K[i]; }
      }
      float R = sc.w;
      if (best > 1.0 - R * R * 0.6) {
        float sg = sc.y >= 0.0 ? -1.0 : 1.0;
        float phi = timeSec() * (TAU / 400.0) * (0.6 + 0.4 * sk);
        vec3 t1 = normalize(cross(abs(sc.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), sc.xyz));
        vec3 t2 = cross(sc.xyz, t1);
        float ca = cos(-sg * phi), sa = sin(-sg * phi);
        vec3 pr = nbc * ca + cross(sc.xyz, nbc) * sa + sc.xyz * dot(sc.xyz, nbc) * (1.0 - ca);
        float clR = textureLod(uEnvMap, pr, lodP).b;
        float r = sqrt(max(2.0 - 2.0 * best, 0.0));
        cl = mix(cl, clR, smoothstep(R, R * 0.55, r));
        float eyeW = smoothstep(0.6, 0.9, sk);
        vec2 sr;
        float warp = 3.0 * clR + 0.8 * sin(r * 90.0 / R);
        storm = sky_stormArms(nbc, sc.xyz, t1, t2, R, sg, phi, eyeW, warp, sr) * sk;
        // Note: fibrous banding along the spiral (noise in spiral coordinates, seamless through cos/sin).
        float fib = vnoise3(vec3(cos(sr.x) * 2.5, sin(sr.x) * 2.5, sr.y * 14.0) + sc.xyz * 9.0);
        storm *= 0.55 + 0.75 * fib;
        cl = max(cl, saturate(storm * (0.8 + 0.5 * clR)));
        vec2 qs = vec2(dot(nbc + Sb * 0.012, t1), dot(nbc + Sb * 0.012, t2));
        stormSh = sk * smoothstep(R * 0.5, R * 0.18, length(qs));
      }
      conv = max(storm * sk, smoothstep(0.55, 0.92, cl) * smoothstep(0.62, 0.2, abs(nb.y)) * 0.7);
    }
#endif
    vec3 nN = nb;
#ifndef SKY_ENV_BAKE
    if (full && h > 0.5) {
      vec3 t1 = normalize(cross(abs(nb.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), nb));
      vec3 t2 = cross(nb, t1);
      float e = 0.004;
      float h1 = textureLod(uEnvMap, nb + t1 * e, lodP).r, h2 = textureLod(uEnvMap, nb + t2 * e, lodP).r;
      nN = normalize(nb - (t1 * (h1 - h) + t2 * (h2 - h)) * (1.6 / e) * 0.02);
    }
#endif
    vec3 alb;
    float bloom = 0.0;
    if (h < 0.5) {
      float dep = (0.5 - h) * 2.0;
      alb = mix(vec3(0.05, 0.34, 0.37), vec3(0.006, 0.06, 0.10), smoothstep(0.0, 0.3, dep));
#ifndef SKY_ENV_BAKE
      if (full) {
        // Note: plankton blooms: swirly eddies from the cloud channel read on swapped axes, drifting and breathing over minutes, on the shelf seas.
        float ba = timeSec() * (TAU / 5400.0);
        vec3 bq = vec3(nb.z * cos(ba) - nb.y * sin(ba), nb.x, nb.z * sin(ba) + nb.y * cos(ba));
        float bn = textureLod(uEnvMap, bq, lodP).b;
        float th = 0.4 + 0.12 * sin(timeSec() * 0.021 + h * 55.0 + moist * 9.0);
        bloom = smoothstep(th, th + 0.32, bn) * smoothstep(0.12, 0.4, h) * smoothstep(0.15, 0.45, moist);
        alb = mix(alb, vec3(0.16, 0.52, 0.52), 0.55 * bloom);
      }
#endif
    } else {
      float el = (h - 0.5) * 2.0;
      vec3 veg = mix(vec3(0.46, 0.32, 0.17), vec3(0.28, 0.15, 0.32), smoothstep(0.45, 0.75, moist));
      vec3 low = mix(vec3(0.66, 0.56, 0.40), veg, smoothstep(0.28, 0.48, moist));
      alb = mix(low, vec3(0.34, 0.28, 0.35), smoothstep(0.25, 0.6, el));
      alb = mix(alb, vec3(0.78), smoothstep(0.75, 0.92, el));
    }
    alb = mix(alb, vec3(0.86, 0.9, 0.96), smoothstep(0.80, 0.87, abs(nb.y) + 0.06 * (moist - 0.5)));
    float litG = dot(nb, Sb);
    float litN = dot(nN, Sb);
    vec3 sunC = uSunColor.rgb * 0.9;
    float term = smoothstep(-0.06, 0.12, litG);
    vec3 surf = alb * sunC * max(litN, 0.0) * term;
    if (h < 0.5) {
      // Note: sun glint as a Cox-Munk wave-slope lobe: calm seas give a tight hot spot, windy seas (moisture as a wind proxy, storms) a broad path.
#ifdef SKY_ENV_BAKE
      vec3 Rf = reflect(db, nb);
      float sp = pow(max(dot(Rf, Sb), 0.0), 60.0) * 3.0 + pow(max(dot(Rf, Sb), 0.0), 8.0) * 0.1;
#else
      vec3 V = -db;
      vec3 Hv = normalize(Sb + V);
      float nh = max(dot(nb, Hv), 0.05), nh2 = nh * nh;
      float s2 = mix(0.0022, 0.016, smoothstep(0.2, 0.85, moist)) + 0.03 * storm;
      float Dm = exp(-(1.0 - nh2) / (nh2 * s2)) / (PI * s2 * nh2 * nh2);
      float Fr = 0.02 + 0.98 * pow(1.0 - saturate(dot(V, Hv)), 5.0);
      float sp = min(Fr * Dm * (PI * 1.6) / (4.0 * max(dot(nb, V), 0.08)), 60.0) * smoothstep(0.0, 0.08, litG);
#endif
      surf += sunC * sp * term * (1.0 - cl);
    }
#ifndef SKY_ENV_BAKE
    if (full) surf *= 1.0 - 0.55 * max(textureLod(uEnvMap, nbc + Sb * 0.012, lodP).b, stormSh);
#endif
    float rt = -dot(n, AXs) / dot(S, AXs);
    if (rt > 0.0) surf *= 1.0 - 0.75 * sky_ringDens(length(n + S * rt));
    vec3 cloudC = vec3(0.95, 0.92, 0.86) * sunC * max(litG + 0.05, 0.0) * term;
    col = mix(surf, cloudC, cl * 0.92);
    float mu = max(dot(n, -d), 0.0);
    float rim = pow(1.0 - mu, 3.5);
    float dayF = smoothstep(-0.2, 0.35, litG);
    col = mix(col, vec3(0.30, 0.42, 1.0) * luminance(sunC) * 0.55 * dayF, rim * 0.55);
    col += vec3(1.0, 0.42, 0.15) * luminance(sunC) * 0.1 * exp(-pow((litG - 0.03) / 0.1, 2.0)) * (0.3 + rim);
    float nightF = max(1.0 - smoothstep(-0.12, 0.05, litG), uSunColor.w);
    col += vec3(0.04, 0.85, 0.70) * tx.a * 0.22 * nightF * (1.0 - 0.8 * cl);
    col += (vec3(0.002, 0.004, 0.007) + vec3(0.006, 0.007, 0.011) * cl) * nightF;
#ifndef SKY_ENV_BAKE
    if (full) {
      float tt = timeSec();
      col += vec3(0.05, 0.4, 0.95) * bloom * bloom * (0.3 * nightF + 0.01) * (1.0 - 0.85 * cl);
      if (conv * nightF > 0.02) col += vec3(0.72, 0.8, 1.0) * sky_lightning(nbc, conv, tt) * 2.2 * nightF * smoothstep(0.2, 0.7, cl);
      const float mt = 0.17;
      vec3 mb = vec3(nb.x, nb.y * cos(mt) - nb.z * sin(mt), nb.y * sin(mt) + nb.z * cos(mt));
      float colat = acos(clamp(abs(mb.y), 0.0, 1.0));
      float lon = atan(mb.z, mb.x) + (mb.y > 0.0 ? 0.0 : 2.0);
      // Note: substorms every ~170 s: sharp onset, a bright surge that bulges poleward and travels west, then pulsating recovery.
      float cyc = tt / 170.0, ph = fract(cyc), cid = floor(cyc);
      float sub = (0.45 + 0.55 * hash11(cid * 1.7 + 0.3)) * smoothstep(0.0, 0.02, ph) * exp(-ph * 5.0);
      float dl = mod(lon - (hash11(cid * 3.1 + 1.0) * TAU - ph * 2.4) + PI, TAU) - PI;
      float surge = sub * exp(-dl * dl / (0.25 + ph * 2.5));
      float oval = colat - 0.30 + 0.035 * surge - 0.035 * sin(lon * 3.0 + tt * 0.05) - 0.02 * sin(lon * 7.0 - tt * 0.11);
      float wG = 0.0025 + 0.006 * surge;
      float bandG = exp(-oval * oval / wG);
      float bandM = exp(-(oval + 0.05) * (oval + 0.05) / (0.003 + 0.004 * surge));
      float curt = 0.35 + 0.65 * smoothstep(0.3, 0.9, vnoise2(vec2(lon * 14.0 + tt * (0.3 + 1.2 * surge), tt * (0.05 + 0.3 * surge))));
      float pulse = 1.0 + 0.4 * sub * sin(tt * 1.3 + lon * 9.0) * smoothstep(0.08, 0.2, ph);
      col += (vec3(0.1, 1.0, 0.35) * bandG + vec3(0.8, 0.12, 0.7) * bandM * (0.6 + 0.8 * surge)) * curt * pulse * 0.5 * (1.0 + 1.8 * surge) * (0.15 + 0.85 * nightF);
    }
#endif
    col += redCol * SUN_S * 0.6 * pow(1.0 - mu, 8.0) * behind * exp(-pow(litG / 0.3, 2.0));
  } else if (b > 0.0) {
    float dist = sqrt(max(SKY_D * SKY_D - b * b, 0.0));
    float hh = dist - 1.0;
    float glow = exp(-hh / 0.014) + 0.15 * exp(-hh / 0.06);
    if (glow > 1e-4) {
      vec3 limbN = normalize(d * b - Cc);
      float litL = dot(limbN, S);
      col += vec3(0.30, 0.42, 1.0) * luminance(uSunColor.rgb) * 0.35 * smoothstep(-0.25, 0.35, litL) * glow;
      col += redCol * SUN_S * 1.4 * glow * behind * exp(-pow(litL / 0.28, 2.0));
      float sep = length(cross(d, S));
      col += vec3(1.0, 0.5, 0.18) * SUN_S * 3.0 * glow * exp(-sep * sep / 0.006) * step(0.0, dot(d, S));
    }
  }

  float den = dot(d, AXs);
  float tR = abs(den) > 1e-5 ? dot(Cc, AXs) / den : -1.0;
  if (tR > 0.0 && tR < tP) {
    vec3 q = d * tR - Cc;
    float r = length(q);
    float dens = sky_ringDens(r);
    if (dens > 0.0) {
      float a = dens * 0.88;
      float sh = 1.0;
      float qs = dot(q, S);
      if (qs < 0.0 && length(q - S * qs) < 1.0) sh = 0.0;
      float sameSide = sign(dot(AXs, S)) * sign(dot(AXs, -d));
      float fw = pow(max(dot(d, S), 0.0), 6.0);
      float lit = sameSide > 0.0 ? (0.55 + 0.45 * abs(dot(AXs, S))) : 0.35 * (1.0 - dens) + 0.2;
      vec3 rc = mix(vec3(0.95, 0.80, 0.52), vec3(0.80, 0.66, 0.46), hash11(floor(r * 40.0)));
      vec3 ringC = rc * uSunColor.rgb * 0.8 * sh * (lit + 1.8 * fw);
      col = mix(col, ringC, a);
      trans *= 1.0 - a;
    }
  }
  return col;
}

vec3 sky_sun(vec3 d, bool full) {
  vec3 S = uSunDir.xyz;
  float cs = dot(d, S);
  if (cs <= 0.0) return vec3(0.0);
  vec3 tint = uSunColor.rgb / max(uSunColor.r + uSunColor.g + uSunColor.b, 1e-4) * 2.86;
  float sd = length(cross(d, S)) / SKY_SUN_R;
  float aa = max(sky_pixAng() / SKY_SUN_R, 0.05);
  float ld = 1.0 - 0.6 * (1.0 - sqrt(max(1.0 - min(sd * sd, 1.0), 0.0)));
#ifdef SKY_ENV_BAKE
  // Note: the env cube keeps only the glow; envSky adds the disc analytically.
  vec3 col = vec3(0.0);
#else
  vec3 col = tint * 120.0 * ld * smoothstep(1.0 + aa, 1.0 - aa, sd);
#endif
  col += uSunColor.rgb * (exp(-sd * 0.9) * 0.6 + pow(cs, 900.0) * 1.5 + pow(cs, 60.0) * 0.06);
  return col;
}

vec3 sky_all(vec3 d, bool full) {
  vec3 di = transpose(mat3(uStarRot)) * d;
  float trans;
  vec3 col = sky_planet(d, full, trans);
  if (trans > 0.001) {
    float mh;
    vec3 bg = sky_moon(d, mh);
    bg += sky_space(di, full) * (1.0 - mh);
    bg += sky_sun(d, full);
    col += bg * trans;
  }
#ifndef SKY_ENV_BAKE
  if (full) {
    float v = uSunDir.w;
    float fl = 4.0 * v * (1.0 - v) * step(0.001, v);
    float cs = max(dot(d, uSunDir.xyz), 0.0);
    if (fl > 0.01 && cs > 0.9) {
      vec3 off = d - uSunDir.xyz * cs;
      float sep = length(off) / SKY_SUN_R;
      col += vec3(1.0, 0.92, 0.82) * SUN_S * fl * (30.0 * exp(-sep * sep * 0.5) + 1.2 * exp(-sep * 0.25) + 0.25 * exp(-sep * 0.03));
    }
  }
#endif
  return col;
}
vec3 skyRadiance(vec3 d) { return sky_all(d, true); }
vec3 skyRadianceLite(vec3 d) { return sky_all(d, false); }
`);

  // Note: reflections sample a small env cube of skyRadianceLite baked in the inertial frame (see envBake), never the procedural sky.
  const ENV_N = 128;
  const envSize = () => ENV_N;
  const envLdr = () => H.gl.hdrFormat === H.gl.ctx.RGBA8;
  H.glsl.chunk('ENV_FN', () => `
#include COMMON
uniform samplerCube uEnvSky;
const float ENV_SIZE = ${envSize()}.0;
const float ENV_MAXLOD = ${Math.log2(envSize())}.0;
const float ENV_SUN_R = 0.004625;
// Note: sky radiance (clamped to 24) toward station direction dir, pre-blurred by roughness through the mip chain.
vec3 envSky(vec3 dir, float rough) {
  float lod = clamp(log2(max(rough * rough * ENV_SIZE * 0.5, 1.0)), 0.0, ENV_MAXLOD);
  vec4 t = textureLod(uEnvSky, rotY(dir, spinAngle()), lod);
  vec3 c = ${envLdr() ? 't.rgb * t.rgb * 24.0' : 't.rgb'};
  vec3 S = uSunDir.xyz;
  float cs = dot(dir, S);
  if (cs > 0.9995 && rough < 0.35) {
    float sd = length(cross(dir, S)) / ENV_SUN_R;
    float ld = 1.0 - 0.6 * (1.0 - sqrt(max(1.0 - min(sd * sd, 1.0), 0.0)));
    vec3 tint = uSunColor.rgb / max(uSunColor.r + uSunColor.g + uSunColor.b, 1e-4) * 2.86;
    c += tint * (120.0 * ld * smoothstep(1.4, 0.6, sd) * uSunDir.w * (1.0 - smoothstep(0.1, 0.35, rough)));
  }
  return min(c, vec3(24.0));
}
vec3 envRadiance(vec3 dir, vec3 wp, float rough, int zone) {
  vec3 amb = ambientHemi(zone, dir, wp);
  vec3 L = zoneLightDir(zone, wp);
  vec3 LC = zoneLightColor(zone);
  float lobe = pow(max(dot(dir, L), 0.0), mix(24.0, 2.0, rough));
  float rw = smoothstep(0.2, 0.8, rough);
  vec3 sky = zone == ZONE_GARDEN ? vec3(0.0) : envSky(dir, rough);
  vec3 glass = vec3(0.74, 0.94, 0.90);
  vec3 up = upAt(wp);
  float u = dot(dir, up);
  vec3 lamp = lampColor() * lampLevel(wp);
  vec3 col = amb;
  // Note: one exit and every variable initialised (FXC warned "potentially uninitialized" on the old early return).
  if (zone == ZONE_EXTERIOR) {
    col = mix(sky, amb * 2.0, smoothstep(0.15, 0.7, rough));
  } else if (zone == ZONE_SPOKE) {
    col = mix(amb, min(sky, vec3(8.0)) * glass * 0.8 + amb * 0.3, smoothstep(-0.2, 0.3, abs(dir.y) + 0.3 * u));
  } else if (zone == ZONE_RING) {
    vec3 space = min(sky, vec3(8.0)) * glass;
    float farBand = exp(-dir.y * dir.y / 0.006) * smoothstep(0.1, 0.5, u);
    vec3 farDeck = vec3(0.24, 0.30, 0.18) * LC * 0.4 + lamp * vec3(0.05, 0.045, 0.035);
    vec3 m = normalize(cross(tangentAt(wp), L));
    // Note: the strip's reflection widens and dims with roughness (1-D energy-preserving blur), so rough floors show a soft glow, not a crisp line.
    float mw = 0.0005 + rough * rough * 0.12;
    float mirror = exp(-pow(dot(dir, m), 2.0) / mw) * sqrt(0.0005 / mw) * step(0.0, dot(dir, L));
    vec3 upC = space + amb * 0.35 + farDeck * farBand;
    // Note: below the horizon a reflection sees the daylit deck (albedo ~0.4 under the mirror light), not just the ground ambient.
    vec3 downC = amb * vec3(1.08, 0.96, 0.80) + LC * vec3(0.25, 0.245, 0.235);
    col = mix(downC, upC, smoothstep(-0.1, 0.25, u)) + LC * 5.0 * mirror;
  } else {
    vec3 t = tangentAt(wp);
    vec3 farG = mix(vec3(0.15, 0.27, 0.11), vec3(0.24, 0.34, 0.44), smoothstep(0.45, 0.95, abs(dir.y)));
    vec3 upC = farG * (LC * 0.35 + amb * 0.8) + lamp * vec3(0.03, 0.035, 0.02);
    float sw = 0.0008 + rough * rough * 0.12;
    float streak = exp(-pow(dot(dir, t), 2.0) / sw) * sqrt(0.0008 / sw) * smoothstep(0.0, 0.3, u);
    upC += vec3(0.75, 0.88, 1.0) * streak * (0.25 + 0.5 * (1.0 - interiorDaylight()));
    upC += LC * 1.5 * pow(max(dot(dir, L), 0.0), 40.0);
    vec3 downC = amb * vec3(0.85, 1.0, 0.75) + LC * vec3(0.05, 0.08, 0.035);
    col = mix(downC, upC, smoothstep(-0.1, 0.25, u));
  }
  return zone == ZONE_EXTERIOR ? col : mix(col, amb, rw) + LC * lobe * 0.25 * rw;
}
`);

  let prog = null, cube = null, cubeSize = 0, rebake = null;
  // Note: the bake runs before the Frame UBO exists, so it avoids COMMON and FULLSCREEN_VS.
  const BAKE_VS = `
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const BAKE_FS = `
uniform int uLoopZero;
#define LOOP_ZERO uLoopZero
#include NOISE
${STORM_GLSL}
uniform int uFace;
uniform float uSize;
out vec4 outColor;
vec3 faceDir(vec2 s) {
  if (uFace == 0) return vec3(1.0, -s.y, -s.x);
  if (uFace == 1) return vec3(-1.0, -s.y, s.x);
  if (uFace == 2) return vec3(s.x, 1.0, s.y);
  if (uFace == 3) return vec3(s.x, -1.0, -s.y);
  if (uFace == 4) return vec3(s.x, -s.y, 1.0);
  return vec3(-s.x, -s.y, -1.0);
}
float ridged(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = LOOP_ZERO; i < 4; i++) { float n = 1.0 - abs(snoise3(p)); s += n * n * a; p *= 2.07; a *= 0.5; }
  return s;
}
vec3 rotAx(vec3 p, vec3 k, float a) { return p * cos(a) + cross(k, p) * sin(a) + k * dot(k, p) * (1.0 - cos(a)); }
void main() {
  vec3 p = normalize(faceDir(gl_FragCoord.xy / uSize * 2.0 - 1.0));
  vec3 w = p * 1.3 + 0.35 * vec3(fbm3(p * 1.7 + 1.0, 3), fbm3(p * 1.7 + 7.0, 3), fbm3(p * 1.7 + 13.0, 3));
  float cont = fbm3(w * 1.25 + 3.0, 6) - 0.17;
  float mount = ridged(w * 3.2 + 11.0) * smoothstep(0.0, 0.2, cont);
  float h = clamp(0.5 + cont * 0.9 + mount * 0.2, 0.0, 1.0);
  float moist = clamp(0.5 + 0.8 * fbm3(p * 2.4 + 21.0, 4) - 0.25 * smoothstep(0.35, 0.05, abs(abs(p.y) - 0.35)), 0.0, 1.0);
  float coast = (1.0 - smoothstep(0.0, 0.035, abs(cont))) * (0.4 + 0.6 * vnoise3(p * 70.0));
  coast += 0.25 * smoothstep(0.0, -0.05, cont) * smoothstep(-0.12, -0.05, cont) * vnoise3(p * 25.0);
  vec3 q = p;
  // Note: twist sense follows the hemisphere (cyclonic for a planet spinning about -Y), matching the animated arms in SKY_FN.
  for (int i = LOOP_ZERO; i < 6; i++) {
    vec4 c = SKY_STORM[i];
    float k = 1.0 - dot(q, c.xyz);
    q = rotAx(q, c.xyz, (c.y >= 0.0 ? 5.0 : -5.0) * exp(-k / (c.w * c.w * 0.27)));
  }
  float bands = sin(q.y * 15.0 + 2.2 * fbm3(q * 2.5 + 40.0, 3));
  float cl = fbm3(vec3(q.x * 2.4, q.y * 6.0, q.z * 2.4) * 1.3 + 31.0, 5) * 0.8 + bands * 0.22;
  cl = smoothstep(0.12, 0.55, cl);
  outColor = vec4(h, moist, cl, clamp(coast, 0.0, 1.0));
}`;

  // Note: env cube of skyRadianceLite in the inertial frame; faces use the same orientation as the planet bake.
  const ENV_FS = `
#include COMMON
#include SKY_FN
uniform int uFace;
out vec4 outColor;
vec3 faceDir(vec2 s) {
  if (uFace == 0) return vec3(1.0, -s.y, -s.x);
  if (uFace == 1) return vec3(-1.0, -s.y, s.x);
  if (uFace == 2) return vec3(s.x, 1.0, s.y);
  if (uFace == 3) return vec3(s.x, -1.0, -s.y);
  if (uFace == 4) return vec3(s.x, -s.y, 1.0);
  return vec3(-s.x, -s.y, -1.0);
}
void main() {
  vec3 di = normalize(faceDir(gl_FragCoord.xy / ${ENV_N}.0 * 2.0 - 1.0));
  vec3 c = min(skyRadianceLite(rotY(di, -spinAngle())), vec3(24.0));
#ifdef ENV_LDR
  c = sqrt(c / 24.0);
#endif
  outColor = vec4(c, 1.0);
}`;
  let bakeProg = null, envProg = null, envCube = null, envFB = null, envFace = 0;
  const envLast = { phase: NaN, vis: NaN, moon: NaN };

  function planetCube(size) {
    const gl = H.gl.ctx, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, Math.floor(Math.log2(size)) + 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function createCubes() {
    const gl = H.gl.ctx;
    const size = BAKE_SIZE[H.Q.name] || 1024;
    cube = planetCube(size);
    cubeSize = size;
    envCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, envCube);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, Math.log2(ENV_N) + 1, envLdr() ? gl.RGBA8 : H.gl.hdrFormat, ENV_N, ENV_N);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    envFB = gl.createFramebuffer();
    return size;
  }

  async function bake(ctx) {
    const gl = H.gl.ctx;
    const size = cubeSize;
    const bp = bakeProg;
    if (!bp || !bp.use().ok) return;
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, size, size);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    for (let i = 0; i < 6; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, cube, 0);
      gl.viewport(0, 0, size, size);
      bp.use(); bp.set1i('uFace', i); bp.set1f('uSize', size);
      H.gl.drawFullscreen();
      ctx.progress((i + 1) / 7, 'Painting Calliope-3');
      await new Promise((r) => setTimeout(r, 0));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    bind();
  }
  // Note: re-renders env faces with the current Frame UBO: all six after a jump in orbit phase or sun visibility, else one per frame.
  function envRefresh() {
    if (!envProg || !envProg.ok || !envCube) return;
    const gl = H.gl.ctx, t = H.time, e = H.env;
    const full = !(Math.abs(t.orbitPhase - envLast.phase) < 0.004 && Math.abs(e.sunVis - envLast.vis) < 0.01 && Math.abs(e.moonDir[1] - envLast.moon) < 0.004);
    if (full) { envLast.phase = t.orbitPhase; envLast.vis = e.sunVis; envLast.moon = e.moonDir[1]; }
    bind();
    gl.bindFramebuffer(gl.FRAMEBUFFER, envFB);
    gl.viewport(0, 0, ENV_N, ENV_N);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    envProg.use();
    const n = full ? 6 : 1;
    for (let k = 0; k < n; k++) {
      const face = full ? k : envFace;
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, envCube, 0);
      envProg.set1i('uFace', face);
      H.gl.drawFullscreen();
    }
    envFace = (envFace + 1) % 6;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + H.gl.UNITS.envSky);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.activeTexture(gl.TEXTURE0);
  }
  // Note: a quality change rebakes the planet at the new size into a fresh cube, one face per frame, and swaps it in when complete.
  function onQuality() {
    const size = BAKE_SIZE[H.Q.name] || 1024;
    if (size === cubeSize && !rebake) return;
    if (rebake && rebake.size === size) return;
    const gl = H.gl.ctx;
    if (rebake) { gl.deleteTexture(rebake.tex); gl.deleteFramebuffer(rebake.fb); rebake = null; }
    if (size !== cubeSize && bakeProg && bakeProg.ok) rebake = { tex: planetCube(size), size, face: 0, fb: gl.createFramebuffer() };
  }
  function rebakeStep() {
    const gl = H.gl.ctx, rb = rebake;
    gl.bindFramebuffer(gl.FRAMEBUFFER, rb.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + rb.face, rb.tex, 0);
    gl.viewport(0, 0, rb.size, rb.size);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    bakeProg.use(); bakeProg.set1i('uFace', rb.face); bakeProg.set1f('uSize', rb.size);
    H.gl.drawFullscreen();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (++rb.face < 6) return;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, rb.tex);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    gl.deleteFramebuffer(rb.fb);
    gl.deleteTexture(cube);
    cube = rb.tex; cubeSize = rb.size; rebake = null;
    bind();
  }
  function bind() {
    const gl = H.gl.ctx;
    if (cube) { gl.activeTexture(gl.TEXTURE0 + H.gl.UNITS.env); gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube); }
    if (envCube) { gl.activeTexture(gl.TEXTURE0 + H.gl.UNITS.envSky); gl.bindTexture(gl.TEXTURE_CUBE_MAP, envCube); }
    gl.activeTexture(gl.TEXTURE0);
  }

  const FS = `
#include COMMON
#include SKY_FN
in vec2 vUv;
out vec4 outColor;
void main() { outColor = vec4(skyRadiance(normalize(viewRay(vUv))), 1.0); }`;

  H.sky = { get cube() { return cube; }, get cubeSize() { return cubeSize; }, get rebaking() { return !!rebake; }, get envCube() { return envCube; }, ENV_SIZE: ENV_N, bind, envRefresh };
  H.addModule({
    name: 'sky',
    order: 10,
    label: 'Lighting the stars',
    // Note: init only submits the programs; the planet bake draws in lateInit, after the parallel compile batch.
    init() {
      createCubes();
      bakeProg = H.gl.program('sky-bake', BAKE_VS, BAKE_FS);
      envProg = H.gl.program('sky-env', '#include FULLSCREEN_VS', ENV_FS, { SKY_ENV_BAKE: 1, SKY_PIXANG: (2 / ENV_N).toFixed(6), ENV_LDR: envLdr() });
      prog = H.gl.program('sky', '#include FULLSCREEN_VS', FS);
      bind();
      H.events.on('quality', onQuality);
    },
    async lateInit(ctx) { await bake(ctx); },
    update() { bind(); },
    preDraw() { if (rebake) rebakeStep(); envRefresh(); },
    drawOpaque() { bind(); },
    drawSky() {
      if (!prog) return;
      bind();
      prog.use();
      H.gl.drawFullscreen();
    },
  });
})();
} catch (e) { __halcyonFileError("10-sky.js", e); } }
