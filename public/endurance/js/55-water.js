'use strict';
/* ==== 55-water.js ==== */
window.__halcyonFile = "55-water.js";
{ try {
// Note: WATER module: flow-mapped water surfaces, CAUSTICS, exact rotating-frame falls and fountain particles, fish, bed pattern 112.
H.glsl.chunk('CAUSTICS', `
#include COMMON
float caustics(vec2 p, float t) {
  vec2 q = mod(p * 0.55, TAU) - 250.0;
  vec2 i = q;
  float c = 1.0;
  for (int n = LOOP_ZERO; n < 4; n++) {
    float tt = t * 0.45 * (1.0 - 3.5 / float(n + 1));
    i = q + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(q.x / (sin(i.x + tt) * 200.0), q.y / (cos(i.y + tt) * 200.0)));
  }
  c = 1.17 - pow(c * 0.25, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.6);
}`);

// Note: pattern 112 = underwater bed (pools, basins, tanks): gravel grain plus animated caustics under the zone light.
H.mat.addPattern(112, `
  vec2 q = vec2(thetaOf(wp) * length(wp.xz), wp.y);
  int z = int(mat.w * 255.0 + 0.5) & 3;
  float g = vnoise2(q * 7.0) * 0.6 + vnoise2(q * 19.0) * 0.4;
  s.albedo *= 0.8 + 0.35 * g * patternFade(q * 7.0);
  float c = caustics(q, timeSec());
  s.emissive += s.albedo * zoneLightColor(z) * (c * 0.22 * (1.0 - interiorMask(wp, z))) + s.albedo * lampColor() * lampLevel(wp) * c * 0.05;
  s.rough = max(s.rough, 0.55);
`, '#include CAUSTICS');

H.water = (() => {
  const C = H.C, v3 = H.v3, geo = H.geo, OM = C.OMEGA, TAU = C.TAU;
  const surfaces = [], falls = [], fountains = [], fish = [];
  const groups = [];      // Note: particle groups {vao, count, bounds, zone, base, glow}.
  const ribbons = [];     // Note: fall ribbons and foam discs {mesh, bounds, zone, mode, width}.
  let surfProg = null, fallProg = null, partProg = null, fishProg = null, waveTex = null, quadVbo = null, fishBase = null;
  let ready = false;
  const KINDS = { river: 0, pool: 1, canal: 2, lake: 3, wetland: 4 };
  // Note: per kind: absorb (1/m), scatter albedo, look (wave amp, foam, plankton, reflection roughness).
  const LK = new Float32Array(4);
  const LOOK = [
    { absorb: [0.42, 0.105, 0.085], scatter: [0.010, 0.050, 0.046], look: [0.12, 1.0, 1.0, 0.04], minDepth: 0 },
    { absorb: [0.30, 0.070, 0.050], scatter: [0.010, 0.046, 0.058], look: [0.07, 0.6, 0.6, 0.03], minDepth: 0 },
    { absorb: [0.60, 0.200, 0.160], scatter: [0.014, 0.050, 0.040], look: [0.08, 0.5, 0.4, 0.04], minDepth: 0.4 },
    { absorb: [0.50, 0.120, 0.070], scatter: [0.010, 0.040, 0.060], look: [0.10, 0.6, 0.5, 0.05], minDepth: 1.0 },
    { absorb: [0.55, 1.100, 2.300], scatter: [0.030, 0.019, 0.007], look: [0.035, 0.25, 1.0, 0.06], minDepth: 0.9 },
  ];

  // ---------- exact rotating-frame ballistics (inertial straight line, rotated back by -OMEGA t) ----------
  function ballistic(p0, v0, t, out, vel) {
    const wx = v0[0] + OM * p0[2], wy = v0[1], wz = v0[2] - OM * p0[0];
    const ix = p0[0] + wx * t, iy = p0[1] + wy * t, iz = p0[2] + wz * t;
    const a = -OM * t, c = Math.cos(a), s = Math.sin(a);
    out[0] = ix * c + iz * s; out[1] = iy; out[2] = -ix * s + iz * c;
    if (vel) { vel[0] = wx * c + wz * s - OM * out[2]; vel[1] = wy; vel[2] = -wx * s + wz * c + OM * out[0]; }
    return out;
  }
  // Note: time when the distance from the axis reaches rhoL (rotation keeps rho, so it is a quadratic in t).
  function landTime(p0, v0, rhoL) {
    const wx = v0[0] + OM * p0[2], wz = v0[2] - OM * p0[0];
    const a = wx * wx + wz * wz, b = p0[0] * wx + p0[2] * wz, c = p0[0] * p0[0] + p0[2] * p0[2] - rhoL * rhoL;
    const d = b * b - a * c;
    if (a < 1e-9 || d < 0) return Infinity;
    return (-b + Math.sqrt(d)) / a;
  }
  const rhoOf = (p) => Math.hypot(p[0], p[2]);
  const toRho = (p, r) => { const k = r / rhoOf(p); p[0] *= k; p[2] *= k; return p; };

  // ---------- shaders ----------
  const SURF_VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 6) in vec2 aFlow;
layout(location = 7) in float aDepth;
// Note: FIX-F5: built surface flow scaled by the plant's actual flow (1 without a flow source).
uniform float uFlowK;
out vec3 vWorld;
out vec2 vFlow;
out float vDepth;
void main() { vWorld = aPos; vFlow = aFlow * uFlowK; vDepth = aDepth; gl_Position = toClip(aPos - uCamPos.xyz); }`;
  const SURF_FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uSceneDepth;
uniform sampler2D uSceneColor;
uniform sampler2D uWave;
uniform int uZone;
uniform float uRq;
uniform vec3 uAbsorb;
uniform vec3 uScatter;
uniform vec4 uLook;
uniform float uMinDepth;
uniform vec4 uRip[4];
in vec3 vWorld;
in vec2 vFlow;
in float vDepth;
out vec4 outColor;
const float TILE = 6.0;
// Note: ripple rings round a wading player's legs (X40): up to 4 rings, carried by the flow, as slope offsets in (t, Y).
float water_ripLine = 0.0;
vec2 water_ripples(vec3 tg, float tm) {
  vec2 sl = vec2(0.0);
  for (int i = LOOP_ZERO; i < 4; i++) {
    vec4 r = uRip[i];
    float age = tm - r.w;
    if (age > 0.0 && age < 3.2) {
      vec3 dv = vWorld - r.xyz;
      vec2 rv = vec2(dot(dv, tg), dv.y) - vFlow * age;
      float d = length(rv);
      float x = (d - 0.25 - 0.5 * age) / (0.045 + 0.022 * age);
      float amp = exp(-age * 1.1) * smoothstep(0.0, 0.15, age) * 0.9;
      sl += rv / max(d, 1e-3) * amp * (1.0 - 2.0 * x * x) * exp(-x * x);
      water_ripLine += amp * exp(-x * x * 2.0);
    }
  }
  return sl;
}
#ifdef QUALITY_LOW
const int SSR_STEPS = 10;
#else
const int SSR_STEPS = 16;
#endif
// Note: a real (not unrolled) loop: LOOP_ZERO bound, explicit-LOD fetches (the scene copies have one level), single exit.
vec4 water_ssr(vec3 rel, vec3 R, float myZ) {
  float stp = 0.25 + myZ * 0.035;
  vec3 p = rel;
  vec4 res = vec4(0.0);
  for (int i = LOOP_ZERO; i < SSR_STEPS; i++) {
    p += R * stp;
    stp *= 1.32;
    vec4 c = uViewProj * vec4(p, 1.0);
    if (c.w <= 0.05) break;
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sz = depthToViewZ(textureLod(uSceneDepth, uv, 0.0).r);
    if (c.w > sz + 0.03 && c.w - sz < stp * 1.6 + 0.4) {
      float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
      res = vec4(textureLod(uSceneColor, uv, 0.0).rgb, smoothstep(0.0, 0.1, edge) * (1.0 - float(i) / float(SSR_STEPS)));
      break;
    }
  }
  return res;
}
// Note: garden reflections see the far side of the sphere (green land, glass caps), traced analytically.
// Note: the polar caps show the sky from the env cube (envSky), not the procedural sky; single exit.
vec3 water_gardenEnv(vec3 wp, vec3 R) {
  float b = dot(wp, R), c = dot(wp, wp) - GARDEN_RHO0 * GARDEN_RHO0;
  float s = max(-b + sqrt(max(b * b - c, 0.0)), 0.0);
  vec3 h = wp + R * s;
  vec3 res = vec3(0.0);
  if (abs(h.y) > POLAR_CAP_Y) {
    res = min(envSky(R, 0.0), vec3(8.0)) * vec3(0.66, 0.86, 0.84);
  } else {
    vec3 n = upAt(h);
    float band = smoothstep(115.0, 135.0, abs(h.y)), cliff = smoothstep(195.0, 215.0, abs(h.y));
    vec3 alb = mix(mix(vec3(0.05, 0.11, 0.035), vec3(0.12, 0.13, 0.05), band), vec3(0.09, 0.08, 0.06), cliff);
    alb *= 0.75 + 0.5 * vnoise2(vec2(thetaOf(h) * 40.0, h.y * 0.08));
    vec3 lit = alb * (ambientHemi(ZONE_GARDEN, n, h) + zoneLightColor(ZONE_GARDEN) * max(dot(n, zoneLightDir(ZONE_GARDEN, h)), 0.0));
    float T = exp(-min(s, 900.0) * uFog.w);
    res = lit * T + uFog.rgb * (1.0 - T);
  }
  return res;
}
void main() {
  vec3 up = upAt(vWorld);
  vec3 tg = tangentAt(vWorld);
  vec2 q = vec2(thetaOf(vWorld) * uRq, vWorld.y);
  float tm = timeSec();
  vec3 rel = vWorld - uCamPos.xyz;
  float dist = length(rel);
  vec3 V = -rel / dist;
  float cosV = max(dot(V, up), 0.04);
  // Note: two-phase flow-mapped slopes from the tileable wave texture (period divides the quantized circumference).
  float L = 2.0;
  float ph = fract(tm / L), ph2 = fract(tm / L + 0.5);
  float wA = 1.0 - abs(2.0 * ph - 1.0);
  vec2 fl = vFlow + vec2(0.05, 0.035);
  vec2 qa = q - fl * ph * L, qb = q - fl * ph2 * L + vec2(2.3, 3.7);
  vec4 a1 = texture(uWave, qa / TILE), b1 = texture(uWave, qb / TILE);
  vec4 a2 = texture(uWave, qa * (3.0 / TILE) + vec2(0.31, 0.17)), b2 = texture(uWave, qb * (3.0 / TILE) + vec2(0.61, 0.43));
  vec4 c3 = texture(uWave, (q + vec2(-tm * 0.11, tm * 0.07)) * (7.0 / TILE));
  vec2 sl = (mix(b1.rg, a1.rg, wA) * 2.0 - 1.0) + (mix(b2.rg, a2.rg, wA) * 2.0 - 1.0) * 0.6 + (c3.rg * 2.0 - 1.0) * 0.35;
  float spd = length(vFlow);
  sl *= uLook.x * (1.0 + min(spd, 3.0) * 0.35);
  if (max(max(uRip[0].w, uRip[1].w), max(uRip[2].w, uRip[3].w)) > tm - 3.2) sl += water_ripples(tg, tm);
  vec3 n = normalize(up - tg * sl.x - vec3(0.0, sl.y, 0.0));
  float foamN = mix(b1.a, a1.a, wA);
  // Note: water thickness along the view ray from the opaque depth copy.
  vec2 suv = gl_FragCoord.xy * uResolution.zw;
  float myZ = max(-(uView * vec4(rel, 1.0)).z, 1e-3);
  float sceneZ = depthToViewZ(texture(uSceneDepth, suv).r);
  float pathS = max(sceneZ - myZ, 0.0) * dist / myZ;
  vec2 ruv = suv + sl * (0.05 * clamp(pathS / 1.0, 0.0, 1.0) / (1.0 + myZ * 0.04));
  float rZ = depthToViewZ(texture(uSceneDepth, ruv).r);
  if (rZ < myZ) { ruv = suv; rZ = sceneZ; }
  vec3 refr = texture(uSceneColor, ruv).rgb;
  float path = min(max(rZ - myZ, 0.0) * dist / myZ, 60.0);
  path = max(path, max(vDepth, uMinDepth * smoothstep(0.0, 0.12, pathS)) / cosV);
  vec3 T = exp(-uAbsorb * path);
  // Note: lighting of the water body, specular glint, reflections.
  vec3 Ld = zoneLightDir(uZone, vWorld);
  vec3 Lc = zoneLightColor(uZone) * (1.0 - interiorMask(vWorld, uZone));
  float sh = uZone == camZone() ? shadowAt(vWorld, up) : 1.0;
  vec3 amb = ambientHemi(uZone, up, vWorld);
  vec3 lamps = extraLights(vWorld, up, uZone);
  vec3 illum = amb + Lc * max(dot(up, Ld), 0.0) * sh * 0.8 + lamps * 0.6;
  vec3 inscat = uScatter * illum * 2.2;
  float ndv = max(dot(n, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, n);
  if (dot(R, up) < 0.02) R = normalize(R + up * (0.02 - dot(R, up)));
  vec3 refl = envRadiance(R, vWorld, uLook.w, uZone);
  if (uZone == ZONE_GARDEN) refl = mix(water_gardenEnv(vWorld, R), refl, 0.2);
  vec4 ssr = water_ssr(rel, R, myZ);
  refl = mix(refl, ssr.rgb, ssr.a * 0.9);
  refl += extraLights(vWorld, R, uZone) * 0.35;
  vec3 Hh = normalize(Ld + V);
  float ndh = max(dot(n, Hh), 0.0);
  vec3 glint = Lc * sh * (pow(ndh, 900.0) * 40.0 + pow(ndh, 90.0) * 0.6) * (0.2 + F);
  // Note: shoreline foam and flow-aligned streak foam at fast water.
  vec2 fd = spd > 0.01 ? vFlow / spd : vec2(1.0, 0.0);
  vec2 fq = vec2(dot(q, fd), dot(q, vec2(-fd.y, fd.x)));
  float fs1 = texture(uWave, vec2(fq.x - spd * ph * L, fq.y * 5.0) / 9.0).a;
  float fs2 = texture(uWave, vec2(fq.x - spd * ph2 * L + 3.1, fq.y * 5.0 + 1.7) / 9.0).a;
  float streak = mix(fs2, fs1, wA);
  float shore = 1.0 - smoothstep(0.0, 0.05 + 0.09 * foamN, pathS * cosV);
  float foam = shore * uLook.y * (0.3 + foamN) * 1.2 + smoothstep(0.9, 2.6, spd) * streak * 1.2;
  float foamM = max(smoothstep(0.45, 0.85, foam), min(water_ripLine * 0.4, 0.32));
  vec3 foamCol = vec3(0.85, 0.9, 0.9) * (amb + Lc * max(dot(up, Ld), 0.0) * sh * 0.85 + lamps * 0.5);
  vec3 surf = inscat * (1.0 - T) * (1.0 - F) + refl * F + glint * (1.0 - foamM);
  surf = mix(surf, foamCol, foamM);
  // Note: bioluminescent plankton glints in garden water at night.
  if (uZone == ZONE_GARDEN && uLook.z > 0.0 && artificialLevel(vWorld) > 0.01 && dist < 45.0) {
    vec2 pq = (q - vFlow * mod(tm, 600.0)) * 4.0;
    vec2 cell = floor(pq);
    float h = hash12(cell);
    if (h > 0.88) {
      vec2 off = (hash22(cell + 7.0) - 0.5) * 0.6;
      float d = length(fract(pq) - 0.5 - off);
      float tw = pow(0.5 + 0.5 * sin(tm * (0.6 + h * 2.4) + h * 61.0), 10.0);
      surf += vec3(0.2, 1.0, 0.72) * smoothstep(0.16, 0.0, d) * tw * 2.2 * artificialLevel(vWorld) * uLook.z * smoothstep(45.0, 10.0, dist);
    }
  }
  vec3 fogAdd = applyFog(vec3(0.0), vWorld, uZone);
  vec3 col = applyFog(surf, vWorld, uZone) + T * (1.0 - F) * (1.0 - foamM) * max(refr - fogAdd, vec3(0.0));
  float a = smoothstep(0.0, 0.05, pathS);
  outColor = vec4(col * a, a);
  writeDepth();
}`;

  const FALL_VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 6) in vec2 aUV;
layout(location = 7) in vec2 aEx;
layout(location = 8) in vec3 aLo;
// Note: FIX-F5: sheet path between the low-flow (aLo, 10 % of design) and design trajectories by the brink speed of the actual flow.
uniform float uShape;
out vec3 vWorld;
out vec2 vUV;
out vec2 vEx;
out float vViewZ;
void main() {
  vec3 P = mix(aLo, aPos, uShape);
  vWorld = P; vUV = aUV; vEx = aEx;
  vec3 rel = P - uCamPos.xyz;
  vViewZ = -(uView * vec4(rel, 1.0)).z;
  gl_Position = toClip(rel);
}`;
  const FALL_FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uSceneDepth;
uniform sampler2D uWave;
uniform int uZone;
uniform int uMode;
uniform float uWidth;
uniform float uFlow;
in vec3 vWorld;
in vec2 vUV;
in vec2 vEx;
in float vViewZ;
out vec4 outColor;
void main() {
  float tm = timeSec();
  vec3 up = upAt(vWorld);
  vec3 V = normalize(uCamPos.xyz - vWorld);
  float a;
  if (uMode == 0) {
    float x = vUV.y * uWidth;
    float k = vUV.x - mod(tm, 300.0);
    float s = vEx.x, layer = vEx.y;
    float n1 = vnoise2(vec2(x * 1.3 + layer * 13.0, k * 1.4));
    float n2 = vnoise2(vec2(x * 4.1 + layer * 7.0, k * 3.6 + x * 0.3));
    float n3 = vnoise2(vec2(x * 11.0 + layer * 3.0, k * 8.5));
    float d = n1 * 0.5 + n2 * 0.32 + n3 * 0.18;
    float edge = smoothstep(0.0, 0.08 + 0.2 * n2, vUV.y) * smoothstep(1.0, 0.92 - 0.2 * n1, vUV.y);
    // Note: FIX-F5: a thinning sheet (uFlow = Q / Q design) breaks into rivulets and is gone without flow.
    float thin = 0.45 * (1.0 - clamp(uFlow, 0.0, 1.0));
    a = smoothstep(0.18 + 0.32 * s + thin, 0.62 + 0.12 * s + thin * 0.6, d + 0.22 * (1.0 - s)) * edge;
    a *= mix(0.92, 0.55, layer) * smoothstep(0.0, 0.025, s) * smoothstep(0.0, 0.06, uFlow);
  } else {
    float r = vUV.x;
    vec2 q = vec2(thetaOf(vWorld) * length(vWorld.xz), vWorld.y);
    float f1 = texture(uWave, q / 5.0 + vec2(0.0, tm * 0.06)).a;
    float f2 = texture(uWave, q / 2.1 - vec2(tm * 0.08, 0.0)).a;
    a = smoothstep(0.3, 0.75, f1 * 0.6 + f2 * 0.4 + (1.0 - r) * 0.45) * smoothstep(1.0, 0.5, r) * 0.9 * smoothstep(0.0, 0.6, uFlow);
  }
  float sceneZ = depthToViewZ(texture(uSceneDepth, gl_FragCoord.xy * uResolution.zw).r);
  a *= clamp((sceneZ - vViewZ) / 0.5, 0.0, 1.0);
  if (a < 0.003) discard;
  vec3 Ld = zoneLightDir(uZone, vWorld);
  vec3 Lc = zoneLightColor(uZone);
  float fwd = pow(max(dot(-V, Ld), 0.0), 4.0);
  vec3 lit = ambientHemi(uZone, up, vWorld) * 1.35 + Lc * (0.35 + 0.9 * fwd) + extraLights(vWorld, up, uZone) * 0.6;
  vec3 col = applyFog(vec3(0.86, 0.94, 0.97) * lit, vWorld, uZone);
  outColor = vec4(col * a, a);
  writeDepth();
}`;

  const PART_VS = `
#include DEPTH_VS
#include NOISE
layout(location = 0) in vec2 aCorner;
layout(location = 8) in vec3 aP0;
layout(location = 9) in vec3 aV0;
layout(location = 10) in vec4 aA;
layout(location = 11) in vec4 aB;
uniform int uZone;
uniform float uSizeMul;
uniform vec3 uBase;
uniform vec4 uGlow;
uniform float uStretch;
uniform vec4 uDrz;
uniform vec4 uCover[4];
out vec2 vCorner;
out vec4 vCol;
out vec3 vWorld;
out float vViewZ;
out float vSoft;
vec3 water_ballistic(vec3 p0, vec3 v0, float t, out vec3 vel) {
  vec3 w = v0 + vec3(OMEGA * p0.z, 0.0, -OMEGA * p0.x);
  vec3 p = rotY(p0 + w * t, -OMEGA * t);
  vel = rotY(w, -OMEGA * t) - vec3(OMEGA * p.z, 0.0, -OMEGA * p.x);
  return p;
}
float water_landTime(vec3 p0, vec3 v0, float rhoL) {
  vec3 w = v0 + vec3(OMEGA * p0.z, 0.0, -OMEGA * p0.x);
  float a = dot(w.xz, w.xz), b = dot(p0.xz, w.xz), c = dot(p0.xz, p0.xz) - rhoL * rhoL;
  float d = b * b - a * c;
  if (a < 1e-9 || d < 0.0) return 1e9;
  return (-b + sqrt(d)) / a;
}
void main() {
  float period = aA.y;
  float cyc = mod(timeSec(), 3600.0) / period + aA.x;
  float ci = floor(cyc);
  float age = (cyc - ci) * period;
  float type = floor(aA.w);
  float splash = fract(aA.w);
  vec3 jit = hash33(vec3(aB.y * 97.0, ci, 3.1)) - 0.5;
  vec3 v0 = aV0 + jit * aB.w;
  float size = aA.z * uSizeMul;
  float alpha = aB.z;
  float stretch = uStretch;
  vec3 p, vel;
  vSoft = 0.3;
  if (type < 0.5) {
    float tl = water_landTime(aP0, v0, aB.x);
    if (age < tl) {
      p = water_ballistic(aP0, v0, age, vel);
      alpha *= smoothstep(0.0, 0.15, age);
    } else if (age < tl + splash) {
      vec3 vl;
      vec3 pl = water_ballistic(aP0, v0, tl, vl);
      vec3 u = normalize(vec3(-pl.x, 0.0, -pl.z));
      vec3 h = hash33(vec3(aB.y * 31.0, ci, 7.7)) - 0.5;
      vec3 vs = u * (0.5 + 1.1 * (h.x + 0.5)) * min(length(vl) * 0.14, 1.2) + (h - u * dot(h, u)) * 1.2;
      float ds = age - tl;
      p = water_ballistic(pl - u * 0.02, vs, ds, vel);
      float k = ds / splash;
      alpha *= (1.0 - k) * 0.85;
      size *= 0.75;
    } else {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vCorner = vec2(0.0); vCol = vec4(0.0); vWorld = vec3(0.0); vViewZ = 1.0;
      return;
    }
  } else if (type > 1.5) {
    // Note: drizzle (X43): a world-anchored lattice in (theta, y) round the camera; each cycle a drop starts at rest (co-rotating) and falls on the exact rotating-frame line.
    vec3 f = fract(aP0 + hash33(vec3(aB.y * 53.0, ci, 5.3)));
    float Lt = uDrz.x, Ly = uDrz.x * uDrz.z, ct = thetaOf(uCamPos.xyz);
    float dth = mod(f.x * Lt - ct + 0.5 * Lt, Lt) - 0.5 * Lt, th = ct + dth;
    float dy = mod(f.y * Ly - uCamPos.y + 0.5 * Ly, Ly) - 0.5 * Ly;
    vec2 cs = vec2(cos(th), sin(th));
    vec3 p0 = vec3(cs.x * (uDrz.y - f.z * uDrz.w), uCamPos.y + dy, cs.y * (uDrz.y - f.z * uDrz.w));
    float tl = water_landTime(p0, v0, uDrz.z);
    vec3 pl = vec3(cs.x * uDrz.z, p0.y, cs.y * uDrz.z);
    float cov = age < tl ? 1.0 : 0.0;
    for (int i = LOOP_ZERO; i < 4; i++) { vec4 c = uCover[i]; if (length(pl - c.xyz) < c.w) cov = 0.0; }
    if (cov < 0.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vCorner = vec2(0.0); vCol = vec4(0.0); vWorld = vec3(0.0); vViewZ = 1.0;
      return;
    }
    p = water_ballistic(p0, v0, age, vel);
    alpha *= smoothstep(0.0, 0.5, age) * smoothstep(tl, tl - 0.3, age) * smoothstep(0.5 * Ly, 0.3 * Ly, length(vec2(dth * uDrz.z, dy))) * smoothstep(0.3, 1.0, length(p - uCamPos.xyz));
    vSoft = 0.15;
  } else {
    // Note: mist puff drifting with the station air (no ballistic fall), growing and fading.
    float k = age / period;
    p = aP0 + v0 * age;
    vel = vec3(0.0);
    size *= 0.6 + 0.9 * k;
    // Note: puffs fade out before they reach the camera, so no quad crosses the near plane (hard clip edges).
    alpha *= smoothstep(0.0, 0.2, k) * smoothstep(1.0, 0.55, k) * smoothstep(0.7 * size, 1.8 * size, length(p - uCamPos.xyz));
    stretch = 0.0;
    vSoft = 2.5;
  }
  vec3 rel = p - uCamPos.xyz;
  vec3 vd = normalize(rel);
  vec3 vp = vel - vd * dot(vel, vd);
  float sp = length(vp);
  vec3 camUp = vec3(uView[0][1], uView[1][1], uView[2][1]);
  vec3 along = sp > 1e-3 ? vp / sp : camUp;
  vec3 side = normalize(cross(along, vd));
  float half_ = size + sp * stretch;
  vec3 pos = rel + side * aCorner.x * size + along * aCorner.y * half_;
  vCorner = aCorner;
  vWorld = p;
  vViewZ = -(uView * vec4(rel, 1.0)).z;
  // Note: lighting per particle: hemisphere ambient, forward-scattered zone light, night lamps and fountain uplights.
  vec3 up = upAt(p);
  vec3 Ld = zoneLightDir(uZone, p);
  float fwd = pow(max(dot(vd, Ld), 0.0), 6.0);
  vec3 lit = ambientHemi(uZone, up, p) * 1.25 + zoneLightColor(uZone) * (0.3 + 1.4 * fwd) + lampColor() * lampLevel(p) * 0.25;
  float hb = max(dot(p - uBase, upAt(uBase)), 0.0);
  lit += uGlow.rgb * uGlow.w * artificialLevel(p) * exp(-hb / 9.0);
  vCol = vec4(vec3(0.88, 0.95, 1.0) * lit, alpha);
  gl_Position = toClip(pos);
}`;
  const PART_FS = `
#include DEPTH_FS
#include LIGHTING
uniform sampler2D uSceneDepth;
uniform int uZone;
in vec2 vCorner;
in vec4 vCol;
in vec3 vWorld;
in float vViewZ;
in float vSoft;
out vec4 outColor;
void main() {
  float r2 = dot(vCorner, vCorner);
  if (r2 >= 1.0 || vCol.a <= 0.0) discard;
  float a = vCol.a * (1.0 - r2) * (1.0 - r2);
  float sceneZ = depthToViewZ(texture(uSceneDepth, gl_FragCoord.xy * uResolution.zw).r);
  a *= clamp((sceneZ - vViewZ) / vSoft, 0.0, 1.0);
  if (a < 0.002) discard;
  outColor = vec4(applyFog(vCol.rgb, vWorld, uZone) * a, a);
  writeDepth();
}`;

  const FISH_VS = `
#include DEPTH_VS
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 4) in vec3 iPos;
layout(location = 5) in vec4 iRotScale;
uniform float uSpeed;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
out float vSeed;
void main() {
  float seed = iRotScale.z;
  float r = max(abs(iRotScale.w), 0.05);
  float dir = iRotScale.w < 0.0 ? -1.0 : 1.0;
  float sc = iRotScale.y;
  vec3 up = upAt(iPos), t = tangentAt(iPos), Y = vec3(0.0, 1.0, 0.0);
  float tm = mod(timeSec(), 3600.0);
  float spd = uSpeed * (0.7 + 0.6 * seed) * (0.8 + 0.35 * sin(tm * 0.37 + seed * 17.0));
  float ang = iRotScale.x + dir * tm * uSpeed * (0.7 + 0.6 * seed) / r;
  float rr = r * (1.0 + 0.18 * sin(tm * 0.23 + seed * 20.0));
  vec2 qq = rr * vec2(cos(ang), sin(ang));
  vec2 hd = dir * vec2(-sin(ang), cos(ang));
  vec3 c = iPos + t * qq.x + Y * qq.y + up * 0.06 * sin(tm * 0.5 + seed * 9.0);
  vec3 X = normalize(t * hd.x + Y * hd.y);
  vec3 Z = cross(X, up);
  vec3 lp = aPos * sc;
  float wag = sin(tm * (4.0 + 5.0 * spd) + seed * 30.0 - aPos.x * 7.0) * 0.1 * smoothstep(0.2, -0.5, aPos.x);
  lp.z += (wag + dir * aPos.x * aPos.x * sc / rr * 0.5) * sc;
  vec3 w = c + X * lp.x + up * lp.y + Z * lp.z;
  vWorld = w;
  vNormal = X * aNormal.x + up * aNormal.y + Z * aNormal.z;
  vLocal = aPos;
  vSeed = seed;
  gl_Position = toClip(w - uCamPos.xyz);
}`;
  const FISH_FS = `
#include DEPTH_FS
#include LIGHTING
uniform int uZone;
uniform int uKind;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
in float vSeed;
out vec4 outColor;
void main() {
  vec3 V = normalize(uCamPos.xyz - vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, V) < 0.0) n = -n;
  Surface s = surfaceDefault();
  s.normal = n;
  vec3 lp = vLocal;
  float fin = step(lp.x, -0.3) + step(0.11, lp.y) + step(0.05, abs(lp.z)) * step(lp.y, -0.04);
  if (uKind == 0) {
    float m = vnoise2(lp.xz * vec2(9.0, 14.0) + vSeed * 37.0) * 0.6 + vnoise2(lp.xy * vec2(8.0, 11.0) + vSeed * 11.0) * 0.4;
    vec3 orange = vec3(1.0, 0.30, 0.04), white = vec3(0.95, 0.93, 0.88), black = vec3(0.04, 0.035, 0.03);
    float st = fract(vSeed * 7.13);
    vec3 base = st < 0.45 ? orange : white;
    vec3 spot = st < 0.45 ? white : orange;
    vec3 col = mix(base, spot, smoothstep(0.48, 0.56, m));
    if (st > 0.72) col = mix(col, black, smoothstep(0.62, 0.68, vnoise2(lp.xz * 16.0 + vSeed * 5.0)));
    col = mix(col, white, fin * 0.5);
    s.albedo = srgbToLinear(col);
    s.rough = 0.45;
  } else {
    vec3 col = mix(vec3(0.72, 0.74, 0.72), vec3(0.36, 0.4, 0.38), smoothstep(-0.02, 0.07, lp.y));
    col *= 0.9 + 0.2 * vnoise2(lp.xy * vec2(30.0, 40.0));
    col = mix(col, vec3(0.45, 0.42, 0.38), fin * 0.6);
    s.albedo = srgbToLinear(col);
    s.rough = 0.35;
    s.metal = 0.25;
  }
  if (lp.x > 0.4 && abs(lp.y - 0.02) < 0.018 && abs(abs(lp.z) - 0.045) < 0.03) s.albedo = vec3(0.01);
  vec3 col = shade(s, vWorld, V, uZone);
  outColor = vec4(applyFog(col, vWorld, uZone), 1.0);
  writeDepth();
}`;

  // ---------- helpers ----------
  function boundsOf(pos, stride = 3) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < pos.length; i += stride) {
      x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]);
      z0 = Math.min(z0, pos[i + 2]); z1 = Math.max(z1, pos[i + 2]);
    }
    return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 0.5 };
  }
  function boundsOfPoints(pts) {
    const flat = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => flat.set(p, i * 3));
    return boundsOf(flat);
  }
  // Note: tileable wave texture: RG = slopes of integer-frequency waves, A = ridged foam noise.
  function makeWaveTexture() {
    const N = 256, NN = N * N;
    const hx = new Float32Array(NN), hy = new Float32Array(NN), hf = new Float32Array(NN);
    const rng = H.mulberry32(9127);
    const cu = new Float32Array(N), su = new Float32Array(N), cv = new Float32Array(N), sv = new Float32Array(N);
    const add = (count, kmin, kmax, pw, slopes) => {
      for (let w = 0; w < count; w++) {
        let kx, ky, km;
        do { kx = Math.round((rng() * 2 - 1) * kmax); ky = Math.round((rng() * 2 - 1) * kmax); km = Math.hypot(kx, ky); } while (km < kmin || km > kmax);
        const amp = Math.pow(km, -pw) * (0.6 + 0.8 * rng()), ph = rng() * TAU;
        for (let i = 0; i < N; i++) { const a = (TAU * kx * i) / N, b = (TAU * ky * i) / N + ph; cu[i] = Math.cos(a); su[i] = Math.sin(a); cv[i] = Math.cos(b); sv[i] = Math.sin(b); }
        for (let y = 0; y < N; y++) {
          const Cy = cv[y], Sy = sv[y], row = y * N;
          for (let x = 0; x < N; x++) {
            if (slopes) { const sn = su[x] * Cy + cu[x] * Sy; hx[row + x] -= amp * kx * sn; hy[row + x] -= amp * ky * sn; }
            else hf[row + x] += amp * (cu[x] * Cy - su[x] * Sy);
          }
        }
      }
    };
    add(44, 2, 16, 1.65, true);
    add(28, 2, 12, 1.1, false);
    let sx = 0, sf = 0;
    for (let i = 0; i < NN; i++) { sx += hx[i] * hx[i] + hy[i] * hy[i]; sf += hf[i] * hf[i]; }
    const ks = 1 / (2.2 * Math.sqrt(sx / (2 * NN))), kf = 1 / (2.0 * Math.sqrt(sf / NN));
    const data = new Uint8Array(NN * 4);
    for (let i = 0; i < NN; i++) {
      const f = Math.pow(Math.max(0, 1 - Math.abs(hf[i] * kf)), 3);
      data[i * 4] = Math.max(0, Math.min(255, Math.round((hx[i] * ks * 0.5 + 0.5) * 255)));
      data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round((hy[i] * ks * 0.5 + 0.5) * 255)));
      data[i * 4 + 2] = 128;
      data[i * 4 + 3] = Math.round(f * 255);
    }
    const gl = H.gl.ctx;
    return H.gl.texture2D({ w: N, h: N, data, wrap: gl.REPEAT, mips: true, aniso: 4 });
  }

  // ---------- surfaces ----------
  function uploadSurface(s) {
    const gl = H.gl.ctx, P = s.positions, n = P.length / 3;
    const arr = new Float32Array(n * 6);
    let rsum = 0;
    for (let i = 0; i < n; i++) {
      arr[i * 6] = P[i * 3]; arr[i * 6 + 1] = P[i * 3 + 1]; arr[i * 6 + 2] = P[i * 3 + 2];
      arr[i * 6 + 3] = s.flow ? s.flow[i * 2] : 0; arr[i * 6 + 4] = s.flow ? s.flow[i * 2 + 1] : 0;
      arr[i * 6 + 5] = s.depth ? s.depth[i] : -1;
      rsum += Math.hypot(P[i * 3], P[i * 3 + 2]);
    }
    const TILE = 6;
    s.rq = (Math.max(1, Math.round((TAU * (rsum / n)) / TILE)) * TILE) / TAU;
    s.kindId = KINDS[s.kind] !== undefined ? KINDS[s.kind] : 0;
    const vbo = H.gl.buffer(arr);
    s.mesh = {
      vao: H.gl.vao((g) => {
        g.bindBuffer(g.ARRAY_BUFFER, vbo);
        g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 24, 0);
        g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 24, 12);
        g.enableVertexAttribArray(7); g.vertexAttribPointer(7, 1, g.FLOAT, false, 24, 20);
      }),
      count: n, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0,
    };
  }

  // ---------- particles ----------
  // Note: particle = {p0, v0, rhoL, phase, period, size, type (int + splash fraction), alpha, jitter}.
  function uploadGroup(parts, zone, base, glow) {
    if (!parts.length) return null;
    const gl = H.gl.ctx;
    for (let i = parts.length - 1; i > 0; i--) { const j = Math.floor(H.hash(i * 7 + parts.length) * (i + 1)); const t = parts[i]; parts[i] = parts[j]; parts[j] = t; }
    const F = 14, arr = new Float32Array(parts.length * F), pts = [];
    parts.forEach((q, i) => {
      arr.set(q.p0, i * F); arr.set(q.v0, i * F + 3);
      arr[i * F + 6] = q.phase; arr[i * F + 7] = q.period; arr[i * F + 8] = q.size; arr[i * F + 9] = q.type;
      arr[i * F + 10] = q.rhoL; arr[i * F + 11] = H.hash(i * 13 + 5); arr[i * F + 12] = q.alpha; arr[i * F + 13] = q.jitter;
      if (i % 3 === 0) {
        pts.push(q.p0);
        if (q.type < 1) { const tl = landTime(q.p0, q.v0, q.rhoL); if (isFinite(tl)) { pts.push(ballistic(q.p0, q.v0, tl, [0, 0, 0])); pts.push(ballistic(q.p0, q.v0, tl * 0.5, [0, 0, 0])); } }
        else pts.push(v3.addScaled([0, 0, 0], q.p0, q.v0, q.period));
      }
    });
    const ibo = H.gl.buffer(arr);
    const vao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, quadVbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 8, 0);
      g.bindBuffer(g.ARRAY_BUFFER, ibo);
      const at = (loc, n, off) => { g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, n, g.FLOAT, false, F * 4, off * 4); g.vertexAttribDivisor(loc, 1); };
      at(8, 3, 0); at(9, 3, 3); at(10, 4, 6); at(11, 4, 10);
    });
    const b = boundsOfPoints(pts);
    b.r += 3;
    const grp = { mesh: { vao, count: 6, indexType: 0, mode: gl.TRIANGLES, instanceCount: parts.length }, total: parts.length, bounds: b, zone, base: base || b.c, glow: glow || [0, 0, 0, 0] };
    groups.push(grp);
    return grp;
  }
  // Note: aims a jet so that it lands exactly on `target` (at rho rhoL) despite Coriolis; returns v0.
  function aimJet(p0, apexH, target, rhoL) {
    const up = geo.up(p0), rho = rhoOf(p0), g = OM * OM * rho;
    const vUp = Math.sqrt(2 * g * apexH) * (1 + (0.6 * apexH) / rho);
    const v0 = v3.scale([0, 0, 0], up, vUp), pl = [0, 0, 0], e = [0, 0, 0];
    for (let k = 0; k < 12; k++) {
      const tl = landTime(p0, v0, rhoL);
      if (!isFinite(tl)) break;
      ballistic(p0, v0, tl, pl);
      v3.sub(e, target, pl);
      v3.addScaled(e, e, up, -v3.dot(e, up));
      v3.addScaled(v0, v0, e, 1 / tl);
    }
    return v0;
  }
  function jetParticles(out, p0, v0, rhoL, n, o) {
    const tl = landTime(p0, v0, rhoL);
    if (!isFinite(tl)) return;
    const splash = o.splash === undefined ? 0.5 : o.splash;
    const period = tl * 1.04 + splash;
    for (let i = 0; i < n; i++) {
      out.push({ p0, v0, rhoL, phase: (i + H.hash(out.length * 3 + 1) * 0.8) / n, period, size: o.size * (0.8 + 0.4 * H.hash(out.length * 5 + 2)), type: Math.min(splash, 0.95), alpha: o.alpha || 0.5, jitter: o.jitter || 0.08 });
    }
  }
  function mistParticles(out, center, frame, n, o) {
    for (let i = 0; i < n; i++) {
      const h = (k) => H.hash(out.length * 11 + k * 101 + i * 7);
      const ang = h(1) * TAU, rr = Math.sqrt(h(2)) * o.r;
      const p0 = v3.clone(center);
      v3.addScaled(p0, p0, frame.t, Math.cos(ang) * rr * (o.ax || 1));
      v3.addScaled(p0, p0, frame.Y, Math.sin(ang) * rr);
      v3.addScaled(p0, p0, frame.up, o.h0 + h(3) * (o.h1 - o.h0));
      const v0 = v3.scale([0, 0, 0], frame.up, o.vUp * (0.5 + h(4)));
      v3.addScaled(v0, v0, frame.t, (h(5) - 0.5) * o.drift);
      v3.addScaled(v0, v0, frame.Y, (h(6) - 0.5) * o.drift);
      out.push({ p0, v0, rhoL: 0, phase: h(7), period: o.period * (0.75 + 0.5 * h(8)), size: o.size * (0.7 + 0.6 * h(9)), type: 1, alpha: o.alpha, jitter: o.drift * 0.3 });
    }
  }
  function frameAt(p) { return { up: geo.up(p), t: geo.tangent(p), Y: [0, 1, 0] }; }
  function local(base, fr, x, h, z) {
    const p = v3.clone(base);
    v3.addScaled(p, p, fr.t, x); v3.addScaled(p, p, fr.up, h); v3.addScaled(p, p, fr.Y, z);
    return p;
  }

  // ---------- fountains ----------
  function buildFountain(fo) {
    const s = fo.scale, fr = frameAt(fo.base), kind = fo.kind;
    const D = fo.basinDrop, R = fo.basinR;
    const rhoL = rhoOf(fo.base) + D;
    const onBasin = (x, z) => toRho(local(fo.base, fr, x, -D, z), rhoL);
    const parts = [];
    const S = Math.sqrt(s);
    if (kind === 'great' || kind === 'plaza') {
      const great = kind === 'great';
      const col = great ? [[26, 190, 0.1], [20, 150, 0.12], [13, 120, 0.14]] : [[10, 110, 0.08], [7, 90, 0.1]];
      for (const [h, n, j] of col) jetParticles(parts, v3.clone(fo.base), aimJet(fo.base, h * s, onBasin(0, 0), rhoL), rhoL, n, { size: 0.17 * S, alpha: 0.5, jitter: j * S, splash: 0.6 });
      const NA = great ? 16 : 8, rn = R * 0.86, apex = (great ? 20 : 7) * s;
      for (let i = 0; i < NA; i++) {
        const a = (i / NA) * TAU, b = a + Math.PI + 0.5;
        const p0 = local(fo.base, fr, Math.cos(a) * rn, -D + 0.08, Math.sin(a) * rn);
        const tgt = onBasin(Math.cos(b) * 2.5 * s, Math.sin(b) * 2.5 * s);
        jetParticles(parts, p0, aimJet(p0, apex, tgt, rhoL), rhoL, great ? 96 : 70, { size: 0.12 * S, alpha: 0.5, jitter: 0.06 * S, splash: 0.5 });
      }
      const NC = great ? 32 : 16, rc = (great ? 1.35 : 0.8) * s;
      for (let i = 0; i < NC; i++) {
        const a = (i / NC) * TAU;
        const p0 = local(fo.base, fr, Math.cos(a) * rc, -0.25 * s, Math.sin(a) * rc);
        const tgt = onBasin(Math.cos(a) * R * 0.58, Math.sin(a) * R * 0.58);
        jetParticles(parts, p0, aimJet(p0, 0.9 * s, tgt, rhoL), rhoL, 10, { size: 0.1 * S, alpha: 0.45, jitter: 0.1, splash: 0.3 });
      }
      mistParticles(parts, local(fo.base, fr, 0, -D, 0), fr, great ? 60 : 24, { r: R * 0.7, h0: 0, h1: (great ? 6 : 2.5) * s, vUp: 0.3, drift: 0.4, period: 8, size: (great ? 2.6 : 1.6) * S, alpha: 0.07 });
    } else if (kind === 'ring') {
      const NA = 12, rn = R * 0.8;
      for (let i = 0; i < NA; i++) {
        const a = (i / NA) * TAU, b = a + Math.PI + 0.3;
        const p0 = local(fo.base, fr, Math.cos(a) * rn, -D + 0.05, Math.sin(a) * rn);
        jetParticles(parts, p0, aimJet(p0, 1.3 * s, onBasin(Math.cos(b) * 0.6 * s, Math.sin(b) * 0.6 * s), rhoL), rhoL, 36, { size: 0.07 * S, alpha: 0.5, jitter: 0.04, splash: 0.3 });
      }
      jetParticles(parts, local(fo.base, fr, 0, -D + 0.02, 0), aimJet(local(fo.base, fr, 0, -D + 0.02, 0), 0.3 * s, onBasin(0, 0), rhoL), rhoL, 30, { size: 0.08 * S, alpha: 0.5, jitter: 0.35 * S, splash: 0.2 });
    } else {
      // Note: 'small' bubbling bowl: each droplet gets its own random cone direction.
      const n = 170;
      for (let i = 0; i < n; i++) {
        const h = (k) => H.hash(i * 17 + k * 3 + fountains.indexOf(fo) * 1000);
        const p0 = local(fo.base, fr, (h(1) - 0.5) * 0.1 * s, -D + 0.03, (h(2) - 0.5) * 0.1 * s);
        const a = h(3) * TAU, rr = Math.sqrt(h(4)) * 0.6 * s;
        const v0 = aimJet(p0, (0.15 + 0.6 * h(5) * (1 - rr / (0.7 * s))) * s, onBasin(Math.cos(a) * rr, Math.sin(a) * rr), rhoL);
        jetParticles(parts, p0, v0, rhoL, 1, { size: 0.085 * S, alpha: 0.6, jitter: 0.06, splash: 0.3 });
      }
    }
    fo.group = uploadGroup(parts, fo.zone, fo.base, fo.glow);
    // Note: jets scale with the fountain pump's actual output (fo.gain, from H.ops.world.fountain in _update).
    if (fo.gain === undefined) fo.gain = 1;
    if (fo.group) fo.group.src = fo;
    if (fo.basin) buildBasin(fo, fr, R, D);
  }
  // Note: optional round stone basin with a caustic bed and a pool surface (for fountains nobody else builds a basin for).
  function buildBasin(fo, fr, R, D) {
    const mb = new H.MeshBuilder(2048), m = geo.basis(fo.base, 0);
    const wall = Math.max(0.12, 0.08 * R), depth = fo.basinDepth;
    mb.pushTransform(m);
    mb.setColor(0xd8d0c0, 0.6).setMat(0, 0, 5, fo.zone);
    mb.lathe([[R + wall, -D - depth - 0.6], [R + wall, -D + 0.12], [R, -D + 0.12], [R, -D - depth]], 40);
    mb.setColor(0xb8b2a4, 0.8).setMat(0, 0, 112, fo.zone);
    mb.disc(R, -D - depth, 40);
    if (fo.kind !== 'great') {
      mb.setColor(0x8a8e92, 0.35).setMat(0.8, 0, 2, fo.zone);
      mb.cylinder(0.06 * R + 0.05, D + depth + 0.04, 10, { y0: -D - depth });
    }
    mb.popTransform();
    H.render.addStatic({ mesh: mb.upload(), castShadow: true });
    const w = new H.MeshBuilder(256);
    w.pushTransform(m);
    w.lathe([[R, -D], [0.02, -D]], 40);
    w.popTransform();
    const a = w.toArrays();
    const rhoW = rhoOf(fo.base) + D;
    for (let i = 0; i < a.positions.length; i += 3) { const k = rhoW / Math.hypot(a.positions[i], a.positions[i + 2]); a.positions[i] *= k; a.positions[i + 2] *= k; }
    const dep = new Float32Array(a.positions.length / 3).fill(depth);
    addSurfaceNow({ positions: a.positions, depth: dep, kind: 'pool', zone: fo.zone });
  }

  // ---------- sprinklers (misting masts) ----------
  // Note: a misting head: 40 fine jets to ground points round the mast (exact rotating-frame arcs, Coriolis-aimed), a mist puff at the head and a drizzle haze over the wetted ring.
  function buildSprinkler(sp) {
    const fr = frameAt(sp.head), parts = [], NJ = 40, rhoH = rhoOf(sp.head);
    const below = (p) => { const g = H.phys && H.phys.groundBelow ? H.phys.groundBelow(p) : null; if (!g) return rhoH + 3.4; return g.waterRho !== undefined && g.waterRho !== null ? Math.min(g.rho, g.waterRho) : g.rho; };
    for (let j = 0; j < NJ; j++) {
      const h = (k) => H.hash(sp.seed * 977 + j * 13 + k * 7);
      const a = ((j + h(1) * 0.6) / NJ) * TAU, r = sp.radius * (0.3 + 0.7 * Math.sqrt(h(2)));
      const p0 = local(sp.head, fr, Math.cos(a) * 0.19, 0, Math.sin(a) * 0.19);
      const tgt = local(sp.head, fr, Math.cos(a) * r, 0, Math.sin(a) * r);
      const rhoL = below(tgt);
      toRho(tgt, rhoL);
      jetParticles(parts, p0, aimJet(p0, 0.5 + 1.4 * h(3), tgt, rhoL), rhoL, 9, { size: 0.026, alpha: 0.32, jitter: 0.14, splash: 0.15 });
    }
    mistParticles(parts, sp.head, fr, 24, { r: 1.3, h0: -0.4, h1: 0.7, vUp: 0.04, drift: 0.9, period: 5, size: 0.9, alpha: 0.05 });
    const gnd = toRho(v3.clone(sp.head), below(sp.head));
    mistParticles(parts, gnd, fr, 50, { r: sp.radius * 0.85, h0: 0.4, h1: 2.8, vUp: 0.03, drift: 0.5, period: 7, size: 1.9, alpha: 0.04 });
    sp.group = uploadGroup(parts, sp.zone, sp.head, [0, 0, 0, 0]);
    if (sp.group) { sp.group.src = sp; sp.group.stretch = 0.035; }
  }

  // ---------- drizzle ----------
  // Note: drops are lattice fractions (p0 in [0,1)^3: theta, y, release height); the owner steers them through the handle every frame.
  function buildDrizzle(dz) {
    const parts = [];
    for (let i = 0; i < dz.count; i++) {
      const h = (k) => H.hash(i * 31 + k * 7 + 911);
      parts.push({ p0: [h(1), h(2), h(3)], v0: [0, 0, 0], rhoL: 0, phase: h(4), period: dz.period, size: dz.size * (0.7 + 0.6 * h(5)), type: 2, alpha: dz.alpha * (0.6 + 0.8 * h(6)), jitter: 0.05 });
    }
    dz.group = uploadGroup(parts, dz.zone, [0, 0, 0], [0, 0, 0, 0]);
    if (dz.group) { dz.group.src = dz; dz.group.stretch = dz.stretch; dz.group.follow = dz; }
  }

  // ---------- ripples ----------
  const rip = new Float32Array(16).fill(-100);
  let ripIdx = 0, ripLast = -1e9;
  // Note: emits a ring at the wading player's feet (on the water surface) every 0.45 s while moving, every 1.4 s while standing.
  function updateRipples() {
    const P = H.player;
    if (!P || !P.inWater || !P.grounded || P.attached !== null || P.waterDepth < 0.06) return;
    const now = H.time.real, iv = P.speed > 0.3 ? 0.45 : 1.4;
    if (now - ripLast < iv) return;
    ripLast = now;
    const r = rhoOf(P.pos), k = (r - P.waterDepth) / r, o = ripIdx * 4;
    rip[o] = P.pos[0] * k; rip[o + 1] = P.pos[1]; rip[o + 2] = P.pos[2] * k; rip[o + 3] = now;
    ripIdx = (ripIdx + 1) % 4;
  }

  // ---------- falls ----------
  function fallDirection(f, up) {
    if (f.dir) { const d = v3.addScaled([0, 0, 0], f.dir, up, -v3.dot(f.dir, up)); return v3.normalize(d, d); }
    const o = v3.normalize([0, 0, 0], v3.cross([0, 0, 0], up, f.across));
    if (Math.abs(f.top[1]) > 1 && f.top[1] * o[1] > 0) v3.negate(o, o);
    return o;
  }
  // Note: shortens the fall where it meets ground or water before `drop` (garden terrain is queried once at build).
  function groundHit(p0, v0, tl) {
    if (!H.phys || !H.phys.groundBelow) return tl;
    const p = [0, 0, 0], probe = [0, 0, 0];
    const hitAt = (t) => {
      ballistic(p0, v0, t, p);
      const r = rhoOf(p);
      v3.copy(probe, p); toRho(probe, r - 2.5);
      const g = H.phys.groundBelow(probe);
      if (!g) return false;
      const top = g.waterRho !== undefined && g.waterRho !== null ? Math.min(g.rho, g.waterRho) : g.rho;
      return top <= r;
    };
    const N = 48;
    for (let i = 4; i <= N; i++) {
      const t = (tl * i) / N;
      if (hitAt(t)) {
        let lo = (tl * (i - 1)) / N, hi = t;
        for (let k = 0; k < 8; k++) { const mid = (lo + hi) / 2; if (hitAt(mid)) hi = mid; else lo = mid; }
        return Math.max(hi, tl * 0.15);
      }
    }
    return tl;
  }
  // Note: FIX-F5: brink speed scales as q^(1/3) (critical flow), so the 10 % low-flow path leaves the lip at 0.46 × the design speed.
  const LO_Q = 0.1, LO_K = Math.cbrt(LO_Q);
  function fallRows(f, speed, up, acr, out, N) {
    const v0 = v3.scale([0, 0, 0], out, speed);
    const rho0 = rhoOf(f.top);
    let tl = landTime(f.top, v0, rho0 + f.drop);
    if (!isFinite(tl)) return null;
    tl = groundHit(f.top, v0, tl);
    const c = [0, 0, 0], vel = [0, 0, 0], wv = [0, 0, 0], nrm = [0, 0, 0];
    const rows = [];
    for (let i = 0; i <= N; i++) {
      const s = i / N, t = tl * s;
      ballistic(f.top, v0, t, c, vel);
      // Note: the lip maps linearly through the exact flight map: across(t) = RotY(-OMEGA t)(across + (Omega x across) t).
      const ax = acr[0] + OM * acr[2] * t, az = acr[2] - OM * acr[0] * t, a = -OM * t, cs = Math.cos(a), sn = Math.sin(a);
      v3.set(wv, ax * cs + az * sn, acr[1], -ax * sn + az * cs);
      v3.normalize(nrm, v3.cross(nrm, wv, vel));
      rows.push({ c: v3.clone(c), w: v3.scale([0, 0, 0], wv, (f.width / 2) * (1 + 0.28 * s)), n: v3.clone(nrm), t, s });
    }
    return { rows, tl, wv };
  }
  function buildFall(f) {
    const gl = H.gl.ctx;
    const up = geo.up(f.top), acr = v3.normalize([0, 0, 0], f.across);
    const out = fallDirection(f, up);
    const N = 40, data = [];
    const D = fallRows(f, f.flow, up, acr, out, N);
    if (!D) return;
    const L = (f.src && fallRows(f, f.flow * LO_K, up, acr, out, N)) || D;
    const rows = D.rows, tl = D.tl, wv = D.wv;
    for (let layer = 0; layer < 2; layer++) {
      const off = layer ? -0.35 : 0.12;
      for (let i = 0; i < N; i++) {
        const P = (r, lo, side) => {
          const q = v3.addScaled([0, 0, 0], r.c, r.w, side * 2 - 1);
          v3.addScaled(q, q, r.n, off * (1 + r.s * 2));
          const ql = v3.addScaled([0, 0, 0], lo.c, lo.w, side * 2 - 1);
          v3.addScaled(ql, ql, lo.n, off * (1 + lo.s * 2));
          return [q[0], q[1], q[2], r.t, side, r.s, layer, ql[0], ql[1], ql[2]];
        };
        const A = rows[i], B = rows[i + 1], Al = L.rows[i], Bl = L.rows[i + 1];
        const q = [P(A, Al, 0), P(A, Al, 1), P(B, Bl, 1), P(B, Bl, 0)];
        for (const k of [0, 1, 2, 0, 2, 3]) data.push(...q[k]);
      }
    }
    const pl = rows[N].c;
    const upL = geo.up(pl), frL = frameAt(pl);
    // Note: foam disc on the water or ground at the landing point.
    const disc = [], RS = 24, RR = 3, rad = f.width * 0.8;
    const dp = (ri, ai) => {
      const r = (ri / RR) * rad, an = (ai / RS) * TAU;
      const q = v3.addScaled([0, 0, 0], pl, upL, 0.06);
      v3.addScaled(q, q, frL.t, Math.cos(an) * r * 1.25); v3.addScaled(q, q, frL.Y, Math.sin(an) * r);
      return [q[0], q[1], q[2], ri / RR, ai / RS, 0, 0, q[0], q[1], q[2]];
    };
    for (let ri = 0; ri < RR; ri++) for (let ai = 0; ai < RS; ai++) {
      const q = [dp(ri, ai), dp(ri + 1, ai), dp(ri + 1, ai + 1), dp(ri, ai + 1)];
      for (const k of [0, 1, 2, 0, 2, 3]) disc.push(...q[k]);
    }
    const loD = v3.dist(pl, L.rows[N].c);
    const mk = (arr, mode) => {
      const fa = new Float32Array(arr), vbo = H.gl.buffer(fa), bd = boundsOf(fa, 10);
      bd.r += loD;
      ribbons.push({
        mesh: {
          vao: H.gl.vao((g) => {
            g.bindBuffer(g.ARRAY_BUFFER, vbo);
            g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 40, 0);
            g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 40, 12);
            g.enableVertexAttribArray(7); g.vertexAttribPointer(7, 2, g.FLOAT, false, 40, 20);
            g.enableVertexAttribArray(8); g.vertexAttribPointer(8, 3, g.FLOAT, false, 40, 28);
          }),
          count: fa.length / 10, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0,
        },
        bounds: bd, zone: f.zone, mode, width: f.width, fall: f,
      });
    };
    mk(data, 0);
    mk(disc, 1);
    // Note: splash droplets and lit mist at the base.
    const parts = [], rhoL = rhoOf(pl), ws = Math.sqrt(f.width / 9);
    for (let i = 0; i < 110; i++) {
      const h = (k) => H.hash(i * 23 + k * 7 + falls.indexOf(f) * 977);
      const p0 = v3.addScaled([0, 0, 0], pl, wv, (h(1) - 0.5) * 2 * (f.width / 2) * 1.2);
      v3.addScaled(p0, p0, upL, 0.05);
      const v = v3.scale([0, 0, 0], upL, 1.0 + 2.6 * h(2) * ws);
      v3.addScaled(v, v, frL.t, (h(3) - 0.5) * 2.4); v3.addScaled(v, v, frL.Y, (h(4) - 0.5) * 2.4);
      const tl2 = landTime(p0, v, rhoL + 0.02);
      if (!isFinite(tl2)) continue;
      parts.push({ p0, v0: v, rhoL: rhoL + 0.02, phase: h(5), period: tl2 * 1.05, size: 0.1 * ws, type: 0, alpha: 0.5, jitter: 0.3 });
    }
    mistParticles(parts, pl, frL, 70, { r: f.width * 0.7, ax: 1.2, h0: 0, h1: 2.5 * ws, vUp: 0.55 * ws, drift: 0.7, period: 7, size: 2.4 * ws, alpha: 0.1 });
    f.group = uploadGroup(parts, f.zone, pl, [0, 0, 0, 0]);
    if (f.group) f.group.src = f;
    f.landing = v3.clone(pl);
    f.landingLo = v3.clone(L.rows[N].c);
    f.flightTime = tl;
  }

  // ---------- fish ----------
  function buildFishBase() {
    const mb = new H.MeshBuilder(512);
    mb.setColor(0xffffff, 0.5).setMat(0, 0, 0, 2);
    mb.surface(12, 10, (u, v, o) => {
      const x = 0.5 - 0.82 * u;
      const prof = Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.92 + 0.05)), 0.55) * (1 - 0.6 * u);
      o[0] = x; o[1] = 0.12 * prof * Math.cos(TAU * v) + 0.01; o[2] = 0.075 * prof * Math.sin(TAU * v);
      return o;
    }, { wrapV: true });
    mb.tri([-0.29, 0.01, 0], [-0.53, 0.13, 0], [-0.46, 0.01, 0]);
    mb.tri([-0.29, 0.01, 0], [-0.46, 0.01, 0], [-0.53, -0.11, 0]);
    mb.tri([0.12, 0.118, 0], [-0.18, 0.08, 0], [-0.02, 0.18, 0]);
    for (const zs of [1, -1]) mb.tri([0.22, -0.05, 0.06 * zs], [0.1, -0.06, 0.06 * zs], [0.14, -0.09, 0.15 * zs]);
    return mb.upload();
  }
  function buildFish(fi) {
    const fr = frameAt(fi.center), n = fi.count, data = new Float32Array(n * 7);
    const koi = fi.kind !== 'tilapia';
    for (let i = 0; i < n; i++) {
      const h = (k) => H.hash(i * 31 + k * 5 + fish.indexOf(fi) * 499);
      const d = fi.depth * (0.75 + 0.5 * h(1)) + (h(2) - 0.5) * fi.spread;
      const off = (h(3) - 0.5) * fi.radius * 0.3;
      const c = local(fi.center, fr, off, -Math.max(0.08, d), (h(4) - 0.5) * fi.radius * 0.3);
      const r = fi.radius * (0.3 + 0.55 * h(5)) * (h(6) < 0.3 ? -1 : 1);
      const sc = koi ? 0.42 + 0.3 * h(7) : 0.3 + 0.12 * h(7);
      data.set([c[0], c[1], c[2], h(8) * TAU, sc * fi.scale, h(9), r], i * 7);
    }
    const mesh = H.mat.instanced(fishBase, data, n);
    fi.mesh = mesh;
    fi.bounds = { c: v3.clone(fi.center), r: fi.radius * 1.3 + 1 };
  }

  // Note: fountain recirculation pumps: jets and their audio emitter follow the plant's actual output; without the plant model they run as built.
  function updateFountains() {
    const W = H.ops && H.ops.world;
    if (!W || typeof W.fountain !== 'function' || !ready) return;
    for (let i = 0; i < fountains.length; i++) {
      const fo = fountains[i];
      let v;
      try { v = W.fountain(i); } catch (e) { v = NaN; }
      if (!Number.isFinite(v)) continue;
      fo.gain = Math.max(0, Math.min(1, v));
      if (fo.em === undefined) fo.em = emitterNear('fountain', fo.base, fo.kind === 'great' ? 30 : 15);
      if (fo.em) { if (fo.em._g0 === undefined) fo.em._g0 = fo.em.gain; fo.em.gain = fo.em._g0 * fo.gain; }
    }
  }
  // Note: FIX-F5: garden flows from the plant (H.ops.world): stream and river surface speed, fall sheets, splash and fall sounds follow the actual flows; ratios stay 1 without the plant model.
  const FLOW = { ok: false, river: 1, stream: [], spring: [], fall: [] };
  for (let k = 0; k < 6; k++) { FLOW.stream.push([1, 1, 1]); FLOW.spring.push(1); FLOW.fall.push(new Float32Array(9).fill(1)); }
  const ratio = (v, Q) => { const r = +v / Q; return Number.isFinite(r) ? Math.max(0, r) : 1; };
  function readFlows() {
    const W = H.ops && H.ops.world, D = W && W.waterDesign;
    FLOW.ok = !!(D && typeof W.streamFlow === 'function' && typeof W.springFlow === 'function');
    if (!FLOW.ok) return;
    const Q = D.streamQ;
    FLOW.river = ratio(W.riverSpeed, D.riverV);
    for (let k = 0; k < 6; k++) {
      const st = FLOW.stream[k], fa = FLOW.fall[k];
      let mid = 0;
      for (let j = 0; j < 10; j++) { const r = ratio(W.streamFlow(k, j), Q); if (j === 0) st[0] = r; else if (j < 9) mid += r / 8; else st[2] = r; if (j < 8) fa[8 - j] = r; }
      st[1] = mid;
      FLOW.spring[k] = ratio(W.springFlow(k), Q);
    }
  }
  // Note: surface speed: the river is the loop's mean current; stream speed scales as (Q/Qd)^0.4 (Manning, wide channel); sound amplitude of falling water as √(Q/Qd).
  function flowK(src) {
    if (!src || !FLOW.ok) return 1;
    if (src.river) return FLOW.river;
    const k = src.stream;
    if (src.fall) return FLOW.fall[k][src.fall];
    if (src.spring) return FLOW.spring[k];
    return Math.pow(FLOW.stream[k][src.part || 0], 0.4);
  }
  function updateFlows() {
    if (!ready) return;
    readFlows();
    if (!FLOW.ok) return;
    for (let i = 0; i < surfaces.length; i++) { const s = surfaces[i]; if (s.src) s.flowK = flowK(s.src); }
    for (let i = 0; i < falls.length; i++) {
      const f = falls[i];
      if (!f.src) continue;
      const r = FLOW.fall[f.src.stream][f.src.fall];
      f.gain = Math.min(1.5, r);
      f.shape = Math.max(0, Math.min(1, (Math.cbrt(Math.min(r, 1)) - LO_K) / (1 - LO_K)));
      if (f.em) { if (f.em._g0 === undefined) f.em._g0 = f.em.gain; f.em.gain = f.em._g0 * Math.sqrt(f.gain); }
    }
  }
  function emitterNear(type, pos, r) {
    let best = null, bd = r;
    for (const e of H.emitters.list) { if (e.type !== type) continue; const d = v3.dist(e.pos, pos); if (d < bd) { bd = d; best = e; } }
    return best;
  }
  // ---------- emitters ----------
  function emitterOnce(type, pos, radius, gain, alt) {
    for (const e of H.emitters.list) {
      if (e.type !== type) continue;
      if (v3.dist(e.pos, pos) < Math.max(15, radius * 0.5) || (alt && v3.dist(e.pos, alt) < Math.max(15, radius * 0.5))) return null;
    }
    return H.emitters.add({ type, pos: v3.clone(pos), radius, gain });
  }

  function addSurfaceNow(o) {
    const s = Object.assign({ kind: 'river', zone: 2, flowK: 1 }, o);
    if (!s.bounds) s.bounds = boundsOf(s.positions);
    surfaces.push(s);
    if (ready) uploadSurface(s);
    return s;
  }

  // ---------- test scene (?watertest=1) ----------
  function testScene() {
    const Z = C.ZONE_GARDEN, R0 = C.GARDEN_RHO0;
    const gRho = (th, y) => { const g = H.phys.groundBelow(geo.cyl(th, y, 300)); return g ? g.rho : Math.sqrt(C.SPHERE_INNER * C.SPHERE_INNER - y * y) - 6; };
    const th0 = TAU - 34 / R0, y0 = -24, rP = 6;
    const g0 = gRho(th0, y0), base = geo.cyl(th0, y0, g0), m = geo.basis(base, 0);
    const mb = new H.MeshBuilder(4096);
    mb.pushTransform(m);
    mb.setColor(0xcfc6b4, 0.6).setMat(0, 0, 5, Z);
    mb.lathe([[rP + 0.35, -1.0], [rP + 0.35, 0.55], [rP, 0.55], [rP, 0.02]], 48);
    mb.setColor(0xa89f8e, 0.8).setMat(0, 0, 112, Z);
    mb.disc(rP, 0.02, 48);
    mb.popTransform();
    const yR = y0 - rP - 2.2, gR = gRho(th0, yR), baseR = geo.cyl(th0, yR, gR);
    mb.pushTransform(geo.basis(baseR, 0));
    mb.setColor(0x7d776e, 0.9).setMat(0, 0, 5, Z);
    mb.box([0, 2.6, 0], [4.2, 3.6, 1.6]);
    mb.box([-2.6, 1.6, -0.3], [1.6, 2.6, 1.9]);
    mb.popTransform();
    const plaza = geo.deckPoint(C.SPOKE_THETA[0] + 70 / C.R_FLOOR, -24, 1.15);
    H.render.addStatic({ mesh: mb.upload(), castShadow: true });
    const rhoW = g0 - 0.45;
    const w = new H.MeshBuilder(256);
    w.pushTransform(m); w.lathe([[rP, 0.45], [0.02, 0.45]], 48); w.popTransform();
    const a = w.toArrays();
    for (let i = 0; i < a.positions.length; i += 3) { const k = rhoW / Math.hypot(a.positions[i], a.positions[i + 2]); a.positions[i] *= k; a.positions[i + 2] *= k; }
    H.water.addSurface({ positions: a.positions, kind: 'pool', zone: Z });
    const lipLocal = [0, 6.2, -1.6], top = H.m4.transformPoint([0, 0, 0], geo.basis(baseR, 0), lipLocal);
    H.water.addFall({ top, across: geo.tangent(top), width: 3.2, drop: rhoW - rhoOf(top), flow: 1.1, zone: Z, dir: [0, 1, 0] });
    H.water.addFish({ center: geo.cyl(th0 + 1.5 / R0, y0 + 1.5, rhoW), radius: 3.6, depth: 0.28, count: 9, kind: 'koi', zone: Z });
    // Note: a wetland patch and a small bowl fountain beside the kiosk plaza.
    const thW = TAU - 62 / R0, yW = -4, gW = gRho(thW, yW), pos = [];
    const NW = 40;
    for (let i = 0; i < NW; i++) {
      const a0 = (i / NW) * TAU, a1 = ((i + 1) / NW) * TAU;
      const rr = (an) => 7 + 2.2 * Math.sin(an * 3 + 1) + 1.2 * Math.sin(an * 5);
      const P = (an, r) => geo.cyl(thW + (Math.cos(an) * r * 1.4) / R0, yW + Math.sin(an) * r, gW - 0.04);
      pos.push(...P(0, 0), ...P(a1, rr(a1)), ...P(a0, rr(a0)));
    }
    H.water.addSurface({ positions: new Float32Array(pos), kind: 'wetland', zone: Z });
    H.water.addFountain({ base: geo.cyl(TAU - 20 / R0, 16, gRho(TAU - 20 / R0, 16) - 0.35), kind: 'small', scale: 1, zone: Z, basin: true });
    H.water.addFountain({ base: geo.cyl(TAU - 44 / R0, 14, gRho(TAU - 44 / R0, 14) - 0.55), kind: 'ring', scale: 1, zone: Z, basin: true });
    // Note: 1 g comparison fountain on the ring deck (test only).
    H.water.addFountain({ base: plaza.pos, kind: 'plaza', scale: 1.4, zone: C.ZONE_RING, basin: true });
    const look = (from, to) => v3.normalize([0, 0, 0], v3.sub([0, 0, 0], to, from));
    const at = (ds, y) => { const th = th0 + ds / R0; return geo.cyl(th, y, gRho(th, y)); };
    const pv = at(12, y0 + 7);
    H.places.add({ id: 'water-test', label: 'Water test pool', pos: pv, look: look(pv, geo.cyl(th0, y0 - 4, g0 - 2.2)) });
    const pk = at(0, y0 + rP + 1.2);
    H.places.add({ id: 'water-koi', label: 'Water test koi', pos: pk, look: look(v3.addScaled([0, 0, 0], pk, geo.up(pk), 1.65), geo.cyl(th0 + 1.5 / R0, y0 + 1.5, rhoW + 0.3)) });
    const pw = geo.cyl(thW + 14 / R0, yW + 9, gRho(thW + 14 / R0, yW + 9));
    H.places.add({ id: 'water-wetland', label: 'Water test wetland', pos: pw, look: look(pw, geo.cyl(thW, yW, gW + 0.5)) });
    const fth = C.SPOKE_THETA[0] + 70 / C.R_FLOOR, pp = geo.deckPoint(fth + 3 / C.R_FLOOR, -1, 0);
    H.places.add({ id: 'water-plaza', label: 'Water test 1 g fountain', pos: pp.pos, look: look(pp.pos, geo.deckPoint(fth, -24, 6).pos) });
    const psm = geo.cyl(TAU - 20 / R0, 21.5, gRho(TAU - 20 / R0, 21.5));
    H.places.add({ id: 'water-small', label: 'Water test small fountain', pos: psm, look: look(v3.addScaled([0, 0, 0], psm, geo.up(psm), 1.65), geo.cyl(TAU - 20 / R0, 16, gRho(TAU - 20 / R0, 16) - 0.3)) });
    const prg = geo.cyl(TAU - 44 / R0, 21, gRho(TAU - 44 / R0, 21));
    H.places.add({ id: 'water-ring', label: 'Water test ring fountain', pos: prg, look: look(v3.addScaled([0, 0, 0], prg, geo.up(prg), 1.65), geo.cyl(TAU - 44 / R0, 14, gRho(TAU - 44 / R0, 14) - 1.2)) });
    // Note: aquaponics-like tilapia tank on the deck.
    const tk = geo.deckPoint(C.SPOKE_THETA[0] + 52 / C.R_FLOOR, -30, 0);
    const tb = new H.MeshBuilder(512);
    tb.pushTransform(geo.basis(tk.pos, 0));
    tb.setColor(0x9aa3ab, 0.35).setMat(0.8, 0, 2, C.ZONE_RING);
    tb.cylinder(1.35, 0.3, 24); tb.cylinder(1.3, 0.08, 24, { y0: 2.15, capTop: false, capBottom: false });
    tb.setColor(0x6f7a73, 0.9).setMat(0, 0, 112, C.ZONE_RING);
    tb.disc(1.25, 0.31, 24);
    tb.popTransform();
    H.render.addStatic({ mesh: tb.upload(), castShadow: true });
    const gb = new H.MeshBuilder(256);
    gb.pushTransform(geo.basis(tk.pos, 0)); gb.cylinder(1.25, 1.9, 24, { y0: 0.3, capTop: false, capBottom: false }); gb.popTransform();
    const ga = gb.toArrays();
    H.glass.add({ positions: ga.positions, normals: ga.normals, bounds: ga.bounds, opacity: 0.08, zone: C.ZONE_RING });
    const tw = new H.MeshBuilder(128);
    tw.pushTransform(geo.basis(tk.pos, 0)); tw.lathe([[1.24, 2.0], [0.02, 2.0]], 24); tw.popTransform();
    const twa = tw.toArrays();
    H.water.addSurface({ positions: twa.positions, kind: 'pool', zone: C.ZONE_RING });
    H.water.addFish({ center: geo.deckPoint(C.SPOKE_THETA[0] + 52 / C.R_FLOOR, -30, 2.0).pos, radius: 0.8, depth: 0.9, spread: 1.0, count: 12, kind: 'tilapia', zone: C.ZONE_RING });
    const pt = geo.deckPoint(C.SPOKE_THETA[0] + 52 / C.R_FLOOR, -26.2, 0);
    H.places.add({ id: 'water-tank', label: 'Water test tank', pos: pt.pos, look: look(pt.pos, geo.deckPoint(C.SPOKE_THETA[0] + 52 / C.R_FLOOR, -30, 1.2).pos) });
  }

  const sprinklers = [], drizzles = [];
  return {
    surfaces, falls, fountains, fish, groups, ribbons, sprinklers,
    ballistic, landTime,
    // Note: misting head at `head` (world point); set handle.gain (0..1) every frame to run it (0 = off, drawn particles scale with it).
    addSprinkler(o) {
      if (!o || !o.head) { H.error('water.addSprinkler: head is required'); return null; }
      const sp = Object.assign({ radius: 9, zone: 2, seed: sprinklers.length + 1, gain: 0, group: null }, o);
      sprinklers.push(sp);
      if (ready) buildSprinkler(sp);
      return sp;
    },
    // Note: fine drizzle round the camera (X43); every frame set handle.gain (0..1), rhoLand (ground rho under the camera), rhoTop (highest release rho), span (release band, m) and covers (Float32Array(16): 4 x [x, y, z, r] ground discs without drops).
    addDrizzle(o) {
      const dz = Object.assign({ zone: 2, count: 1600, tileN: 120, period: 3.6, size: 0.011, alpha: 0.4, stretch: 0.07, gain: 0, rhoLand: C.GARDEN_RHO0, rhoTop: C.GARDEN_RHO0 - 2.5, span: 7, covers: new Float32Array(16), group: null, u: new Float32Array(4) }, o);
      drizzles.push(dz);
      if (ready) buildDrizzle(dz);
      return dz;
    },
    _update() { updateRipples(); updateFountains(); updateFlows(); },
    // Note: FIX-F5: latest plant flows as design ratios (river speed, stream parts [plateau, terraces, valley], springs, falls[k][1…8]); flowK(src) is the factor a surface or emitter with that source uses.
    flows: FLOW, flowK,
    addSurface(o) {
      if (!o || !o.positions || o.positions.length % 9) { H.error('water.addSurface: positions must be whole triangles'); return null; }
      return addSurfaceNow(o);
    },
    addFall(o) {
      if (!o || !o.top || !o.across) { H.error('water.addFall: top and across are required'); return null; }
      const f = Object.assign({ width: 6, drop: 20, flow: 1, zone: 2, emitter: true, gain: 1, shape: 1, em: null }, o);
      f.flow = Math.max(0.05, f.flow);
      falls.push(f);
      if (ready) { buildFall(f); if (f.emitter) f.em = emitterOnce('waterfall', f.landing || f.top, 60 + f.width * 4, 1, f.top) || f.em; }
      return f;
    },
    addFountain(o) {
      if (!o || !o.base) { H.error('water.addFountain: base is required'); return null; }
      const kind = ['great', 'plaza', 'small', 'ring'].includes(o.kind) ? o.kind : 'plaza';
      const s = o.scale || 1;
      const D = { great: 1.15, plaza: 0.5, small: 0.0, ring: 0.0 }[kind] * s, R = { great: 9.8, plaza: 6.0, small: 1.2, ring: 3.0 }[kind] * s;
      const f = Object.assign({ kind, scale: s, zone: 2, basin: kind === 'small', basinDrop: D, basinR: R, basinDepth: { great: 0.45, plaza: 0.35, small: 0.15, ring: 0.25 }[kind], emitter: true, glow: [1.0, 0.86, 0.66, kind === 'great' ? 1.6 : 0.8] }, o, { kind, scale: s });
      fountains.push(f);
      if (ready) { buildFountain(f); if (f.emitter) emitterOnce('fountain', f.base, kind === 'great' ? 60 : kind === 'plaza' ? 40 : 18, 1); }
      return f;
    },
    addFish(o) {
      if (!o || !o.center) { H.error('water.addFish: center is required'); return null; }
      const f = Object.assign({ radius: 3, depth: 0.4, count: 8, kind: 'koi', zone: 2, spread: 0, scale: 1 }, o);
      if (!f.spread) f.spread = f.depth * 0.3;
      fish.push(f);
      if (ready) buildFish(f);
      return f;
    },
    _init() {
      surfProg = H.gl.program('water-surface', SURF_VS, SURF_FS);
      fallProg = H.gl.program('water-fall', FALL_VS, FALL_FS);
      partProg = H.gl.program('water-particles', PART_VS, PART_FS);
      fishProg = H.gl.program('water-fish', FISH_VS, FISH_FS);
      waveTex = makeWaveTexture();
      quadVbo = H.gl.buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
      fishBase = buildFishBase();
      if (H.url.flag('watertest')) testScene();
    },
    _lateInit() {
      ready = true;
      for (const s of surfaces) uploadSurface(s);
      for (const f of falls) { buildFall(f); if (f.emitter) f.em = emitterOnce('waterfall', f.landing || f.top, 60 + f.width * 4, 1, f.top) || f.em; }
      for (const f of fountains) { buildFountain(f); if (f.emitter) emitterOnce('fountain', f.base, f.kind === 'great' ? 60 : f.kind === 'plaza' ? 40 : 18, 1); }
      for (const f of fish) buildFish(f);
      for (const sp of sprinklers) buildSprinkler(sp);
      for (const dz of drizzles) buildDrizzle(dz);
    },
    _drawOpaque(f) {
      if (!fishProg || !fish.length) return;
      const gl = H.gl.ctx;
      gl.disable(gl.CULL_FACE);
      fishProg.use();
      for (const fi of fish) {
        if (!fi.mesh || !f.isVisible(fi.bounds.c, fi.bounds.r)) continue;
        fishProg.set1i('uZone', fi.zone);
        fishProg.set1i('uKind', fi.kind === 'tilapia' ? 1 : 0);
        fishProg.set1f('uSpeed', fi.kind === 'tilapia' ? 0.3 : 0.22);
        f.drawMesh(fi.mesh);
      }
    },
    _draw(f) {
      const gl = H.gl.ctx, cam = H.camera;
      if (surfProg && surfaces.length) {
        surfProg.use();
        surfProg.tex('uWave', waveTex, 0);
        for (const s of surfaces) {
          if (!s.mesh || !f.isVisible(s.bounds.c, s.bounds.r)) continue;
          const L = LOOK[s.kindId];
          surfProg.set1i('uZone', s.zone);
          surfProg.set1f('uRq', s.rq);
          surfProg.set3fv('uAbsorb', L.absorb);
          surfProg.set3fv('uScatter', L.scatter);
          // Note: X31: garden plankton glints swell with the eclipse staging (uLook.z).
          LK[0] = L.look[0]; LK[1] = L.look[1]; LK[2] = L.look[2] * (1 + 1.5 * (H.env.eclipsePrep || 0)); LK[3] = L.look[3];
          surfProg.set4fv('uLook', LK);
          surfProg.set1f('uMinDepth', L.minDepth);
          surfProg.set1f('uFlowK', s.flowK);
          surfProg.set4fv('uRip', rip);
          f.drawMesh(s.mesh);
        }
      }
      if (fallProg && ribbons.length) {
        fallProg.use();
        fallProg.tex('uWave', waveTex, 0);
        for (const r of ribbons) {
          if (!f.isVisible(r.bounds.c, r.bounds.r)) continue;
          fallProg.set1i('uZone', r.zone);
          fallProg.set1i('uMode', r.mode);
          fallProg.set1f('uWidth', r.width);
          fallProg.set1f('uFlow', r.fall.gain);
          fallProg.set1f('uShape', r.fall.shape);
          f.drawMesh(r.mesh);
        }
      }
      if (partProg && groups.length) {
        const Q = H.Q.particles || 0.5, dens = Math.min(1, 0.35 + 0.65 * Q);
        partProg.use();
        partProg.set1f('uSizeMul', Math.pow(dens, -0.4));
        for (const g of groups) {
          const dz = g.follow;
          if (dz) {
            if (!(dz.gain > 0.002) || cam.zoneId !== dz.zone) continue;
            v3.copy(g.bounds.c, cam.pos);
            const u = dz.u;
            u[0] = TAU / dz.tileN; u[1] = dz.rhoTop; u[2] = dz.rhoLand; u[3] = dz.span;
            g.bounds.r = u[0] * dz.rhoLand * 0.75 + dz.span;
            partProg.set4fv('uDrz', u);
            partProg.set4fv('uCover', dz.covers);
          }
          if (!f.isVisible(g.bounds.c, g.bounds.r)) continue;
          const gain = g.src ? g.src.gain : 1;
          if (!(gain > 0.002)) continue;
          const d = Math.max(0, v3.dist(cam.pos, g.bounds.c) - g.bounds.r);
          const n = Math.ceil(g.total * dens * (d > 250 ? 0.5 : 1) * Math.min(1, gain));
          partProg.set1i('uZone', g.zone);
          partProg.set3fv('uBase', g.base);
          partProg.set4fv('uGlow', g.glow);
          partProg.set1f('uStretch', g.stretch || 0.09);
          f.drawMesh(g.mesh, n);
        }
      }
      gl.bindVertexArray(null);
    },
  };
})();

H.addModule({
  name: 'water',
  order: 55,
  label: 'Filling the rivers',
  transparentOrder: 10,
  init() { H.water._init(); },
  lateInit() { H.water._lateInit(); },
  update() { H.water._update(); },
  drawOpaque(f) { H.water._drawOpaque(f); },
  drawTransparent(f) { H.water._draw(f); },
});
} catch (e) { __halcyonFileError("55-water.js", e); } }
