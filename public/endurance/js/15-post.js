'use strict';
/* ==== 15-post.js ==== */
window.__halcyonFile = "15-post.js";
{ try {
// Note: POST module: volumetric shafts, bloom, metered exposure, ACES + grade, lens glare, FXAA.
(() => {
  const P = {};
  let ok = false, hdrOK = true;
  let W = 0, Hh = 0, levels = 0;
  let volA, volB, fVolA, fVolB, ldr, fLdr, streak, fStreak;
  const bloom = [], fBloom = [];
  const lum = [], fLum = [];
  const expo = [], fExpo = [];
  let expoIdx = 0, snap = true, lastReal = -1, lastPos = [0, 0, 0];
  const grade = { gain: [1, 1, 1], lift: [0, 0, 0], sat: 1, contrast: 1, bloom: 0.05, vig: 0.3 };
  const sun = [0, 0, 0, 0];

  const HGF = `
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
bool isSky(float d) { return uParams.z < 0.5 ? d <= 0.0 : d >= 0.999999; }
`;

  // Note: half-res ray march through the shadow cascades (camera-relative coordinates).
  const VOL_FS = `
#include COMMON
#include NOISE
#include INTERIOR_FN
uniform sampler2D uDepth;
uniform sampler2DShadow uShadowMap0;
uniform sampler2DShadow uShadowMap1;
uniform float uDensity, uGround, uFrame, uMaxDist, uStrength;
uniform int uSteps;
uniform float uMist, uMistFar, uMistSun;
uniform vec3 uMistCol;
uniform int uMistSteps;
in vec2 vUv;
out vec4 outColor;
${HGF}
float shadowTap(vec3 rel, float t) {
  if (uShadowParams.w < 0.5) return 1.0;
  if (t < uShadowParams.x) {
    vec3 sc = (uShadowMat0 * vec4(rel, 1.0)).xyz;
    if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) return textureLod(uShadowMap0, sc, 0.0);
    return 1.0;
  }
  if (uShadowParams.y > 0.0 && t < uShadowParams.y) {
    vec3 sc = (uShadowMat1 * vec4(rel, 1.0)).xyz;
    if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) return textureLod(uShadowMap1, sc, 0.0);
  }
  return 1.0;
}
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
// Note: garden dawn mist: pools above the river level (height falloff 8 m), drifting wisps from one value-noise tap.
float mistDens(vec3 wp) {
  float alt = ${(H.C.GARDEN_RHO0 - 2).toFixed(1)} - length(wp.xz);
  float n = vnoise2(vec2(wp.x * 0.026 + wp.z * 0.018 + uCamPos.w * 0.1, wp.y * 0.045 - wp.z * 0.012 + uCamPos.w * 0.03));
  // Note: zero outside the garden sphere, where alt turns negative again (sky seen through the cap glass).
  return uMist * 0.03 * exp(-max(alt - 1.5, 0.0) * 0.13) * (0.12 + 1.6 * smoothstep(0.2, 0.85, n)) * step(dot(wp, wp), SPHERE_OUTER * SPHERE_OUTER);
}
void main() {
  float d = texture(uDepth, vUv).r;
  vec3 ray = viewRay(vUv);
  float rl = length(ray);
  vec3 dir = ray / rl;
  float full = isSky(d) ? 1.0e4 : depthToViewZ(d) * rl;
  float dist = min(full, uMaxDist);
  float jit = ign(gl_FragCoord.xy + uFrame * vec2(5.588, 3.371));
  float stepLen = dist / float(uSteps);
  vec3 L = uLightDir.xyz;
  vec3 upC = upAt(uCamPos.xyz);
  float cl = dot(dir, L);
  float ph = mix(1.0 / (4.0 * PI), hg(cl, 0.6), 0.7);
  float phM = mix(1.0 / (4.0 * PI), hg(cl, 0.75), 0.6);
  float T = 1.0, Tm = 1.0, acc = 0.0, accM = 0.0, accA = 0.0;
  bool mist = uMist > 0.0;
  int cz = camZone();
  // Note: one real loop (uniform bound, gradient-free taps), so FXC does not unroll it: uSteps shaft steps to uMaxDist, then uMistSteps coarse unshadowed mist steps to uMistFar (0 without mist).
  float t0 = dist, sl = max(min(full, uMistFar) - t0, 0.0) / float(max(uMistSteps, 1));
  for (int i = LOOP_ZERO; i < uSteps + uMistSteps; i++) {
    bool nearSeg = i < uSteps;
    float stp = nearSeg ? stepLen : sl;
    float t = nearSeg ? (float(i) + jit) * stepLen : t0 + (float(i - uSteps) + jit) * sl;
    vec3 p = dir * t;
    float s = 0.4, dens = 0.0;
    if (nearSeg) {
      float h = max(1.65 + dot(p, upC), 0.0);
      dens = uDensity * (1.0 + uGround * exp(-h / 12.0));
      s = shadowTap(p, t) * (1.0 - interiorMask(p + uCamPos.xyz, cz));
      acc += T * dens * s * stp;
    }
    if (mist) {
      float md = mistDens(p + uCamPos.xyz) * smoothstep(0.0, 7.0, t);
      accM += T * md * s * stp;
      accA += T * md * stp;
      float e = exp(-md * stp);
      T *= e; Tm *= e;
    }
    T *= exp(-dens * stp);
  }
  float noShadow = uShadowParams.w < 0.5 ? 0.35 : 1.0;
  vec3 sun = uLightColor.rgb * (ph * acc * uStrength + phM * accM * uMistSun) * noShadow;
  outColor = vec4(sun + uMistCol * accA, Tm);
}`;

  // Note: separable depth-agnostic 5-tap blur of the half-res shafts.
  const BLUR_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uDir;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 o = uDir;
  vec4 c = texture(uSrc, vUv) * 0.4026;
  c += (texture(uSrc, vUv + o * 1.3846) + texture(uSrc, vUv - o * 1.3846)) * 0.2442;
  c += (texture(uSrc, vUv + o * 3.2308) + texture(uSrc, vUv - o * 3.2308)) * 0.0545;
  outColor = c;
}`;

  // Note: bloom prefilter: 13-tap downsample of scene + shafts with a soft-knee threshold in exposed units.
  const DOWN13 = `
vec3 down13(sampler2D t, vec2 uv, vec2 px) {
  vec3 a = texture(t, uv + px * vec2(-2, -2)).rgb, b = texture(t, uv + px * vec2(0, -2)).rgb, c = texture(t, uv + px * vec2(2, -2)).rgb;
  vec3 d = texture(t, uv + px * vec2(-2, 0)).rgb, e = texture(t, uv).rgb, f = texture(t, uv + px * vec2(2, 0)).rgb;
  vec3 g = texture(t, uv + px * vec2(-2, 2)).rgb, h = texture(t, uv + px * vec2(0, 2)).rgb, i = texture(t, uv + px * vec2(2, 2)).rgb;
  vec3 j = texture(t, uv + px * vec2(-1, -1)).rgb, k = texture(t, uv + px * vec2(1, -1)).rgb;
  vec3 l = texture(t, uv + px * vec2(-1, 1)).rgb, m = texture(t, uv + px * vec2(1, 1)).rgb;
  return e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
}`;
  const PRE_FS = `
#include COMMON
uniform sampler2D uHdr, uVol, uExpo;
uniform vec2 uPx;
uniform float uThresh, uKnee;
in vec2 vUv;
out vec4 outColor;
${DOWN13}
void main() {
  float ex = exposureValue() * texture(uExpo, vec2(0.5)).r;
  vec4 vol = texture(uVol, vUv);
  vec3 c = (min(down13(uHdr, vUv, uPx), vec3(4000.0)) * vol.a + vol.rgb) * ex;
  float br = max(c.r, max(c.g, c.b));
  float rq = clamp(br - uThresh + uKnee, 0.0, 2.0 * uKnee);
  rq = rq * rq / (4.0 * uKnee + 1e-5);
  c *= max(rq, br - uThresh) / max(br, 1e-5);
  outColor = vec4(min(c, vec3(60.0)), 1.0);
}`;
  const DOWN_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uPx;
in vec2 vUv;
out vec4 outColor;
${DOWN13}
void main() { outColor = vec4(down13(uSrc, vUv, uPx), 1.0); }`;
  const UP_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uPx;
uniform float uWeight;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 4.0;
  c += (texture(uSrc, vUv + vec2(uPx.x, 0)).rgb + texture(uSrc, vUv - vec2(uPx.x, 0)).rgb + texture(uSrc, vUv + vec2(0, uPx.y)).rgb + texture(uSrc, vUv - vec2(0, uPx.y)).rgb) * 2.0;
  c += texture(uSrc, vUv + uPx).rgb + texture(uSrc, vUv - uPx).rgb + texture(uSrc, vUv + vec2(uPx.x, -uPx.y)).rgb + texture(uSrc, vUv + vec2(-uPx.x, uPx.y)).rgb;
  outColor = vec4(c / 16.0 * uWeight, 1.0);
}`;

  // Note: soft glare streaks from the brightest sources (mirror strip, sunline): long horizontal and short vertical smears of the bloom at quarter resolution.
  const STREAK_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uPx;
uniform float uThresh;
in vec2 vUv;
out vec4 outColor;
vec3 streakTap(vec2 uv) { return max(textureLod(uSrc, uv, 0.0).rgb - vec3(uThresh), vec3(0.0)); }
void main() {
  vec3 h = streakTap(vUv), v = vec3(0.0);
  for (int i = LOOP_ZERO; i < 16; i++) {
    float k = float(i) + 1.0;
    float w = exp(-k * 0.2);
    vec2 oh = vec2(uPx.x * k, 0.0), ov = vec2(0.0, uPx.y * k * 0.5);
    h += (streakTap(vUv + oh) + streakTap(vUv - oh)) * w;
    v += (streakTap(vUv + ov) + streakTap(vUv - ov)) * w;
  }
  outColor = vec4(h * vec3(0.85, 0.93, 1.0) * 0.06 + v * 0.015, 1.0);
}`;

  // Note: log-luminance metering (center weighted) reduced 64 -> 16 -> 4 -> 1.
  const LUM_FS = `
#include COMMON
uniform sampler2D uHdr;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 q = vUv - 0.5;
  float w = exp(-dot(q, q) * 6.0);
  float l = log2(max(luminance(min(texture(uHdr, vUv).rgb, vec3(500.0))) * exposureValue(), 1e-4));
  outColor = vec4(l * w, w, 0.0, 1.0);
}`;
  const RED_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uPx;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 s = vec2(0.0);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) s += texture(uSrc, vUv + (vec2(x, y) - 0.5) * 2.0 * uPx).rg;
  outColor = vec4(s * 0.25, 0.0, 1.0);
}`;
  const ADAPT_FS = `
#include COMMON
uniform sampler2D uSrc, uPrev;
uniform float uBlend;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 s = texture(uSrc, vec2(0.5)).rg;
  float avg = exp2(s.x / max(s.y, 1e-4));
  // Note: partial correction toward mid grey so night and exterior keep their mood.
  float target = clamp(pow(0.16 / max(avg, 1e-4), 0.4), 0.6, 1.5);
  float prev = texture(uPrev, vec2(0.5)).r;
  outColor = vec4(mix(target, prev, uBlend), 0.0, 0.0, 1.0);
}`;

  // Note: composite, lens effects, tonemap, grade, vignette, grain and dither.
  const FINAL_FS = `
#include COMMON
#include TONEMAP
uniform sampler2D uHdr, uVol, uBloom, uDepth, uExpo, uStreak;
uniform float uStreakStr;
uniform vec4 uLineA, uLineB;
uniform vec3 uLineCol;
uniform vec4 uSun;
uniform vec2 uAspect;
uniform vec3 uGain, uLift;
uniform float uSat, uContrast, uBloomStr, uVig, uCA, uFrame, uFxaa;
in vec2 vUv;
out vec4 outColor;
${HGF}
float sunVisible() {
  float v = 0.0;
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0) * 0.006;
    vec2 uv = uSun.xy + o;
    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 && isSky(texture(uDepth, uv).r)) v += 1.0;
  }
  return v / 9.0;
}
// Note: soft glare around the garden sunline: distance to its projected segment, occluded where the scene is nearer than the axis.
float lineVis(vec2 q, float lz) {
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
  float d = texture(uDepth, q).r;
  return isSky(d) || depthToViewZ(d) > lz * 0.96 ? 1.0 : 0.0;
}
vec3 lineGlare(vec2 uv) {
  vec2 pa = (uv - uLineA.xy) * uAspect, ba = (uLineB.xy - uLineA.xy) * uAspect;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  float d = length(pa - ba * h) / uAspect.x;
  vec2 q = mix(uLineA.xy, uLineB.xy, h);
  float lz = 1.0 / max(mix(uLineA.z, uLineB.z, h), 1e-6);
  vec2 tn = normalize(ba + 1e-6) / uAspect * 0.01;
  float vis = (lineVis(q, lz) * 2.0 + lineVis(q + tn, lz) + lineVis(q - tn, lz)) * 0.25;
  return uLineCol * vis * (0.06 * exp(-d * 70.0) + 0.022 * exp(-d * 16.0));
}
vec3 lens(vec2 uv) {
  if (uSun.z <= 0.0) return vec3(0.0);
  float vis = sunVisible() * uSun.z;
  if (vis <= 0.0) return vec3(0.0);
  vec2 d = (uv - uSun.xy) * uAspect;
  float r = length(d);
  vec3 col = vec3(0.0);
  col += vec3(1.0, 0.9, 0.75) * 0.05 / (1.0 + r * r * 900.0);
  col += vec3(1.0, 0.85, 0.7) * 0.02 * exp(-r * 6.0);
  for (int k = 0; k < 3; k++) {
    float a = float(k) * 1.0472 + 0.35;
    vec2 ax = vec2(cos(a), sin(a));
    float along = abs(dot(d, ax)), perp = abs(dot(d, vec2(-ax.y, ax.x)));
    col += vec3(1.0, 0.92, 0.8) * 0.04 * exp(-perp * 900.0) * exp(-along * 7.0);
  }
  col += vec3(0.55, 0.7, 1.0) * 0.015 * exp(-abs(d.y) * 400.0) * exp(-abs(d.x) * 2.5);
  vec2 c = vec2(0.5) - uSun.xy;
  for (int g = 0; g < 4; g++) {
    float t = 0.6 + float(g) * 0.45;
    float sz = 0.02 + 0.03 * fract(float(g) * 0.618);
    vec2 gp = (uv - (uSun.xy + c * t * 2.0)) * uAspect;
    float disc = smoothstep(sz, sz * 0.7, length(gp));
    vec3 tint = g == 0 ? vec3(0.4, 0.8, 0.6) : g == 1 ? vec3(0.8, 0.5, 1.0) : g == 2 ? vec3(1.0, 0.7, 0.3) : vec3(0.4, 0.6, 1.0);
    col += tint * disc * 0.012;
  }
  return col * vis;
}
void main() {
  vec2 q = vUv - 0.5;
  vec2 ca = q * dot(q, q) * uCA;
  vec3 hdr = vec3(texture(uHdr, vUv + ca).r, texture(uHdr, vUv).g, texture(uHdr, vUv - ca).b);
  float ex = exposureValue() * texture(uExpo, vec2(0.5)).r;
  vec4 vol = texture(uVol, vUv);
  vec3 c = (min(hdr, vec3(4000.0)) * vol.a + vol.rgb) * ex;
  c += texture(uBloom, vUv).rgb * uBloomStr;
  if (uStreakStr > 0.0) c += texture(uStreak, vUv).rgb * uStreakStr;
  if (uLineCol.r + uLineCol.g + uLineCol.b > 0.0) c += lineGlare(vUv) * ex;
  c += lens(vUv);
  c = acesFitted(c);
  float l = luminance(c);
  c = c * uGain + uLift * (1.0 - smoothstep(0.0, 0.35, l));
  c = mix(vec3(luminance(c)), c, uSat);
  c = pow(max(c, 0.0), vec3(uContrast)) * pow(0.18, 1.0 - uContrast);
  c *= 1.0 - uVig * smoothstep(0.15, 0.75, dot(q * vec2(1.0, 0.8), q * vec2(1.0, 0.8)) * 2.2);
  c = linearToSrgb(saturate(c));
  float n = ign(gl_FragCoord.xy + fract(uFrame * 0.618) * 117.0);
  float n2 = ign(gl_FragCoord.yx * 1.37 + fract(uFrame * 0.381) * 71.0);
  c += (n - 0.5) * 0.018 * (1.0 - l);
  c += (n + n2 - 1.0) / 255.0;
  outColor = vec4(c, uFxaa > 0.5 ? dot(c, vec3(0.299, 0.587, 0.114)) : 1.0);
}`;

  // Note: FXAA 3.11 quality-style edge search on luma stored in alpha.
  const FXAA_FS = `
#include COMMON
uniform sampler2D uSrc;
uniform vec2 uPx;
in vec2 vUv;
out vec4 outColor;
float lu(vec2 uv) { return texture(uSrc, uv).a; }
void main() {
  vec2 uv = vUv, px = uPx;
  vec4 rgbM = texture(uSrc, uv);
  float lM = rgbM.a;
  float lN = lu(uv + vec2(0, px.y)), lS = lu(uv - vec2(0, px.y)), lE = lu(uv + vec2(px.x, 0)), lW = lu(uv - vec2(px.x, 0));
  float mx = max(lM, max(max(lN, lS), max(lE, lW))), mn = min(lM, min(min(lN, lS), min(lE, lW)));
  float range = mx - mn;
  if (range < max(0.0312, mx * 0.125)) { outColor = vec4(rgbM.rgb, 1.0); return; }
  float lNW = lu(uv + vec2(-px.x, px.y)), lNE = lu(uv + px), lSW = lu(uv - px), lSE = lu(uv + vec2(px.x, -px.y));
  float lNS = lN + lS, lWE = lW + lE;
  float edgeH = abs(-2.0 * lW + lNW + lSW) + abs(-2.0 * lM + lNS) * 2.0 + abs(-2.0 * lE + lNE + lSE);
  float edgeV = abs(-2.0 * lS + lSW + lSE) + abs(-2.0 * lM + lWE) * 2.0 + abs(-2.0 * lN + lNW + lNE);
  bool horz = edgeH >= edgeV;
  float l1 = horz ? lS : lW, l2 = horz ? lN : lE;
  float g1 = abs(l1 - lM), g2 = abs(l2 - lM);
  float stepLen = horz ? px.y : px.x;
  float lLocal, grad;
  if (g1 >= g2) { stepLen = -stepLen; lLocal = 0.5 * (l1 + lM); grad = g1; } else { lLocal = 0.5 * (l2 + lM); grad = g2; }
  vec2 cur = uv;
  if (horz) cur.y += stepLen * 0.5; else cur.x += stepLen * 0.5;
  vec2 off = horz ? vec2(px.x, 0) : vec2(0, px.y);
  vec2 u1 = cur - off, u2 = cur + off;
  float e1 = lu(u1) - lLocal, e2 = lu(u2) - lLocal;
  bool r1 = abs(e1) >= grad * 0.25, r2 = abs(e2) >= grad * 0.25;
  for (int i = 0; i < 10; i++) {
    if (r1 && r2) break;
    float s = i < 3 ? 1.0 : i < 6 ? 1.5 : 2.0 + float(i - 6);
    if (!r1) { u1 -= off * s; e1 = lu(u1) - lLocal; r1 = abs(e1) >= grad * 0.25; }
    if (!r2) { u2 += off * s; e2 = lu(u2) - lLocal; r2 = abs(e2) >= grad * 0.25; }
  }
  float d1 = horz ? uv.x - u1.x : uv.y - u1.y, d2 = horz ? u2.x - uv.x : u2.y - uv.y;
  bool dir1 = d1 < d2;
  float dmin = min(d1, d2), len = d1 + d2;
  bool smaller = lM < lLocal;
  bool correct = ((dir1 ? e1 : e2) < 0.0) != smaller;
  float pOff = correct ? -dmin / len + 0.5 : 0.0;
  float avg = (2.0 * (lNS + lWE) + lNW + lNE + lSW + lSE) / 12.0;
  float sub = clamp(abs(avg - lM) / range, 0.0, 1.0);
  sub = (-2.0 * sub + 3.0) * sub * sub;
  pOff = max(pOff, sub * sub * 0.75);
  vec2 fu = uv;
  if (horz) fu.y += pOff * stepLen; else fu.x += pOff * stepLen;
  outColor = vec4(texture(uSrc, fu).rgb, 1.0);
}`;

  function mkTex(w, h, fmt) {
    const gl = H.gl.ctx;
    const f = fmt || H.gl.hdrFormat;
    const type = f === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT;
    return H.gl.texture2D({ w, h, internalFormat: f, format: gl.RGBA, type });
  }

  function ensureTargets(f) {
    const w = f.width, h = f.height;
    const lv = Math.max(2, Math.min(8, H.Q.bloomLevels | 0));
    if (w === W && h === Hh && lv === levels) return;
    const gl = H.gl.ctx;
    const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2));
    if (!volA) {
      volA = mkTex(hw, hh); volB = mkTex(hw, hh);
      fVolA = H.gl.fbo(volA, null); fVolB = H.gl.fbo(volB, null);
      ldr = mkTex(w, h, gl.RGBA8); fLdr = H.gl.fbo(ldr, null);
      [64, 16, 4, 1].forEach((s) => { const t = mkTex(s, s); lum.push(t); fLum.push(H.gl.fbo(t, null)); });
      for (let i = 0; i < 2; i++) {
        const t = mkTex(1, 1); expo.push(t); fExpo.push(H.gl.fbo(t, null));
        H.gl.bindFBO(fExpo[i]); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
    H.gl.resizeTexture(volA, hw, hh); H.gl.resizeTexture(volB, hw, hh); H.gl.resizeTexture(ldr, w, h);
    let bw = hw, bh = hh;
    for (let i = 0; i < lv; i++) {
      if (!bloom[i]) { bloom[i] = mkTex(bw, bh); fBloom[i] = H.gl.fbo(bloom[i], null); } else H.gl.resizeTexture(bloom[i], bw, bh);
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
    }
    const sw = bloom[Math.min(2, lv - 1)].w, sh = bloom[Math.min(2, lv - 1)].h;
    if (!streak) { streak = mkTex(sw, sh); fStreak = H.gl.fbo(streak, null); } else H.gl.resizeTexture(streak, sw, sh);
    W = w; Hh = h; levels = lv;
  }

  // Note: per-zone / ship-time grade targets, blended by daylight and artificial light.
  function updateGrade() {
    const env = H.env, zone = H.camera.zoneId | 0;
    const g = grade;
    let gain, lift, sat, con, bl;
    if (zone === 0 || zone === 3) {
      const n = env.night || 0;
      gain = [1.0, 1.0, 1.0 + 0.04 * n]; lift = [0.0, 0.002, 0.006 * n]; sat = 1.05; con = 1.04; bl = 0.04 + 0.03 * n;
    } else {
      const night = Math.min(1, env.artificial || 0);
      const day = zone === 2
        ? { gain: [1.05, 1.02, 0.9], lift: [0.004, 0.006, 0.0], sat: 1.14, con: 1.03 }
        : { gain: [1.03, 1.0, 0.95], lift: [0.002, 0.002, 0.002], sat: 1.04, con: 1.02 };
      const nt = { gain: [0.94, 0.96, 1.06], lift: [0.006, 0.004, 0.018], sat: 0.92, con: 1.06 };
      gain = day.gain.map((v, i) => v + (nt.gain[i] - v) * night);
      lift = day.lift.map((v, i) => v + (nt.lift[i] - v) * night);
      sat = day.sat + (nt.sat - day.sat) * night;
      con = day.con + (nt.con - day.con) * night;
      bl = 0.05 + 0.07 * night;
    }
    for (let i = 0; i < 3; i++) { g.gain[i] = gain[i]; g.lift[i] = lift[i]; }
    g.sat = sat; g.contrast = con; g.bloom = bl;
  }

  function updateSun() {
    const m = H.camera.viewProj, d = H.env.sunDir;
    const cw = m[3] * d[0] + m[7] * d[1] + m[11] * d[2];
    sun[2] = 0;
    if (cw <= 1e-4) return;
    const x = (m[0] * d[0] + m[4] * d[1] + m[8] * d[2]) / cw, y = (m[1] * d[0] + m[5] * d[1] + m[9] * d[2]) / cw;
    sun[0] = x * 0.5 + 0.5; sun[1] = y * 0.5 + 0.5;
    const edge = Math.max(Math.abs(x), Math.abs(y));
    const sv = H.env.sunColor ? (H.env.sunColor[0] + H.env.sunColor[1] + H.env.sunColor[2]) / (3 * H.SUN_S) : 0;
    sun[2] = edge > 1.3 ? 0 : Math.min(1, sv) * Math.min(1, (1.3 - edge) / 0.3);
  }

  // Note: garden sunline segment in screen space (uv, 1/w per end), clipped at the near side; lineCol stays 0 when it is not in view.
  const lineA = [0, 0, 0, 0], lineB = [0, 0, 0, 0], lineCol = [0, 0, 0], _la = [0, 0, 0, 0], _lb = [0, 0, 0, 0];
  function projRel(m, x, y, z, o) { o[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; o[1] = m[1] * x + m[5] * y + m[9] * z + m[13]; o[3] = m[3] * x + m[7] * y + m[11] * z + m[15]; return o; }
  function updateLine() {
    lineCol[0] = lineCol[1] = lineCol[2] = 0;
    if ((H.camera.zoneId | 0) !== 2) return;
    const m = H.camera.viewProj, cp = H.camera.pos, y0 = -H.C.SPHERE_INNER + 8, y1 = H.C.SPHERE_INNER - 22;
    projRel(m, -cp[0], y0 - cp[1], -cp[2], _la); projRel(m, -cp[0], y1 - cp[1], -cp[2], _lb);
    const eps = 0.5;
    if (_la[3] < eps && _lb[3] < eps) return;
    if (_la[3] < eps || _lb[3] < eps) {
      const a = _la[3] < eps ? _la : _lb, b = a === _la ? _lb : _la, t = (eps - a[3]) / (b[3] - a[3]);
      a[0] += (b[0] - a[0]) * t; a[1] += (b[1] - a[1]) * t; a[3] = eps;
    }
    lineA[0] = _la[0] / _la[3] * 0.5 + 0.5; lineA[1] = _la[1] / _la[3] * 0.5 + 0.5; lineA[2] = 1 / _la[3];
    lineB[0] = _lb[0] / _lb[3] * 0.5 + 0.5; lineB[1] = _lb[1] / _lb[3] * 0.5 + 0.5; lineB[2] = 1 / _lb[3];
    const d = Math.min(1, Math.max(0, H.env.daylight || 0)), sh = 0.92 + 0.08 * Math.sin(H.time.real * 0.6);
    lineCol[0] = (0.08 * (1 - d) + 3.0 * d) * sh; lineCol[1] = (0.14 * (1 - d) + 2.85 * d) * sh; lineCol[2] = (0.4 * (1 - d) + 2.55 * d) * sh;
  }

  function run(f, hdrTex, depthTex) {
    if (!ok) { H.render.fallbackPost(); return; }
    const gl = H.gl.ctx, Q = H.Q;
    ensureTargets(f);
    const hw = volA.w, hh = volA.h;
    const zone = H.camera.zoneId | 0;
    const frame = H.time.frame || 0;

    // Note: 1) volumetric shafts (ring and garden only).
    const interior = zone === 1 || zone === 2;
    const lc = H.env.lightColor || [0, 0, 0];
    const lit = interior && lc[0] + lc[1] + lc[2] > 0.02;
    const mist = zone === 2 ? mistState.fog : 0;
    H.gl.bindFBO(fVolA);
    if (lit || mist > 0.004) {
      P.vol.use();
      P.vol.tex('uDepth', depthTex, 0);
      P.vol.set1f('uDensity', zone === 2 ? 0.0018 : 0.0012);
      P.vol.set1f('uGround', zone === 2 ? 0.8 : 0.0);
      P.vol.set1f('uFrame', frame % 64);
      P.vol.set1f('uMaxDist', 180);
      P.vol.set1f('uStrength', zone === 2 ? 1.4 : 1.3);
      P.vol.set1i('uSteps', Math.max(4, Q.volSteps | 0));
      // Note: mist in-scatter uses the interior sky/ground ambient (white droplets), plus the forward-scattered zone light.
      const as = H.env.ambientSky, ag = H.env.ambientGround;
      P.vol.set1f('uMist', mist > 0.004 ? mist : 0);
      P.vol.set1f('uMistFar', 900);
      P.vol.set1f('uMistSun', 0.4);
      P.vol.set1i('uMistSteps', mist > 0.004 ? Math.max(3, (Q.volSteps | 0) >> 2) : 0);
      P.vol.set3f('uMistCol', 0.9 * (0.72 * as[0] + 0.28 * ag[0]), 0.9 * (0.72 * as[1] + 0.28 * ag[1]), 0.9 * (0.72 * as[2] + 0.28 * ag[2]));
      H.gl.drawFullscreen();
      P.blur.use();
      H.gl.bindFBO(fVolB); P.blur.tex('uSrc', volA, 0); P.blur.set2f('uDir', 1 / hw, 0); H.gl.drawFullscreen();
      H.gl.bindFBO(fVolA); P.blur.tex('uSrc', volB, 0); P.blur.set2f('uDir', 0, 1 / hh); H.gl.drawFullscreen();
    } else {
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    }

    // Note: 2) exposure metering with ~1.5 s adaptation; snaps on teleport, setPhase or setShipHour.
    const prevE = expo[expoIdx], nextIdx = 1 - expoIdx;
    if (hdrOK) {
      P.lum.use(); H.gl.bindFBO(fLum[0]); P.lum.tex('uHdr', hdrTex, 0); H.gl.drawFullscreen();
      P.red.use();
      for (let i = 1; i < lum.length; i++) {
        H.gl.bindFBO(fLum[i]); P.red.tex('uSrc', lum[i - 1], 0); P.red.set2f('uPx', 1 / lum[i - 1].w, 1 / lum[i - 1].h); H.gl.drawFullscreen();
      }
      const now = H.time.real;
      const cp = H.camera.pos;
      const jump = Math.hypot(cp[0] - lastPos[0], cp[1] - lastPos[1], cp[2] - lastPos[2]) > 30;
      const dtR = lastReal < 0 ? 1 : Math.max(0, now - lastReal);
      const blend = snap || jump || dtR > 1 ? 0 : Math.exp(-Math.max(dtR, 1 / 60) / 1.5);
      lastReal = now; lastPos[0] = cp[0]; lastPos[1] = cp[1]; lastPos[2] = cp[2]; snap = false;
      P.adapt.use(); H.gl.bindFBO(fExpo[nextIdx]);
      P.adapt.tex('uSrc', lum[lum.length - 1], 0); P.adapt.tex('uPrev', prevE, 1); P.adapt.set1f('uBlend', blend);
      H.gl.drawFullscreen();
      expoIdx = nextIdx;
    }
    const expoTex = expo[expoIdx];

    // Note: 3) bloom chain.
    P.pre.use(); H.gl.bindFBO(fBloom[0]);
    P.pre.tex('uHdr', hdrTex, 0); P.pre.tex('uVol', volA, 1); P.pre.tex('uExpo', expoTex, 2);
    P.pre.set2f('uPx', 1 / f.width, 1 / f.height); P.pre.set1f('uThresh', 0.9); P.pre.set1f('uKnee', 0.5);
    H.gl.drawFullscreen();
    P.down.use();
    for (let i = 1; i < levels; i++) {
      H.gl.bindFBO(fBloom[i]); P.down.tex('uSrc', bloom[i - 1], 0); P.down.set2f('uPx', 1 / bloom[i - 1].w, 1 / bloom[i - 1].h); H.gl.drawFullscreen();
    }
    P.up.use(); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = levels - 2; i >= 0; i--) {
      H.gl.bindFBO(fBloom[i]); P.up.tex('uSrc', bloom[i + 1], 0); P.up.set2f('uPx', 1 / bloom[i + 1].w, 1 / bloom[i + 1].h); P.up.set1f('uWeight', 1.0);
      H.gl.drawFullscreen();
    }
    gl.disable(gl.BLEND);

    // Note: 3b) glare streaks by interior daylight only (the exterior sun has its own lens streaks; lamps at night stay clean).
    const streakStr = interior ? Math.min(1, H.env.daylight || 0) : 0;
    if (streakStr > 0.01) {
      // Note: the source is a deep bloom level, so broad sources (mirror strip, sunline) keep their brightness and small glints fall under the threshold.
      const src = bloom[Math.min(3, levels - 1)];
      P.streak.use(); H.gl.bindFBO(fStreak);
      P.streak.tex('uSrc', src, 0); P.streak.set2f('uPx', 1 / src.w, 1 / src.h); P.streak.set1f('uThresh', 1.6);
      H.gl.drawFullscreen();
    }

    // Note: 4) final composite into the LDR target (FXAA) or straight to the canvas.
    updateGrade(); updateSun(); updateLine();
    const fx = !!Q.fxaa;
    const F = P.final.use();
    if (fx) H.gl.bindFBO(fLdr); else H.gl.bindFBO(null);
    F.tex('uHdr', hdrTex, 0); F.tex('uVol', volA, 1); F.tex('uBloom', bloom[0], 2); F.tex('uDepth', depthTex, 3); F.tex('uExpo', expoTex, 4); F.tex('uStreak', streak, 5);
    F.set1f('uStreakStr', streakStr > 0.01 ? streakStr : 0);
    F.set4f('uLineA', lineA[0], lineA[1], lineA[2], 0); F.set4f('uLineB', lineB[0], lineB[1], lineB[2], 0);
    F.set3f('uLineCol', lineCol[0], lineCol[1], lineCol[2]);
    F.set4f('uSun', sun[0], sun[1], sun[2], 0);
    F.set2f('uAspect', f.width / f.height, 1);
    F.set3f('uGain', grade.gain[0], grade.gain[1], grade.gain[2]);
    F.set3f('uLift', grade.lift[0], grade.lift[1], grade.lift[2]);
    F.set1f('uSat', grade.sat); F.set1f('uContrast', grade.contrast);
    F.set1f('uBloomStr', grade.bloom / levels * 2.0);
    F.set1f('uVig', 0.28); F.set1f('uCA', 0.012); F.set1f('uFrame', frame % 1024); F.set1f('uFxaa', fx ? 1 : 0);
    H.gl.drawFullscreen();
    if (fx) {
      H.gl.bindFBO(null);
      P.fxaa.use(); P.fxaa.tex('uSrc', ldr, 0); P.fxaa.set2f('uPx', 1 / ldr.w, 1 / ldr.h);
      H.gl.drawFullscreen();
    }
  }

  // Note: garden dawn climate (X41): mist 05-08 ship hours, clearing as the shafts brighten; dew lingers a little longer.
  const mistState = { fog: 0, dew: 0, override: null };
  function updateMist() {
    const h = H.time.shipHour || 0, sm = H.M.smoothstep;
    const o = mistState.override;
    mistState.fog = o && o.fog != null ? o.fog : sm(4.5, 5.3, h) * (1 - sm(6.6, 8.2, h));
    mistState.dew = o && o.dew != null ? o.dew : sm(2.5, 5.0, h) * (1 - sm(7.6, 9.6, h));
  }

  H.post = { run, grade, mist: mistState };

  H.addModule({
    name: 'post',
    order: 15,
    label: 'Polishing the lenses',
    init() {
      const gl = H.gl.ctx;
      const VS = '#include FULLSCREEN_VS';
      P.vol = H.gl.program('post-vol', VS, VOL_FS);
      P.blur = H.gl.program('post-blur', VS, BLUR_FS);
      P.pre = H.gl.program('post-bloom-pre', VS, PRE_FS);
      P.down = H.gl.program('post-bloom-down', VS, DOWN_FS);
      P.up = H.gl.program('post-bloom-up', VS, UP_FS);
      P.streak = H.gl.program('post-streak', VS, STREAK_FS);
      P.lum = H.gl.program('post-lum', VS, LUM_FS);
      P.red = H.gl.program('post-lum-reduce', VS, RED_FS);
      P.adapt = H.gl.program('post-adapt', VS, ADAPT_FS);
      P.final = H.gl.program('post-final', VS, FINAL_FS);
      P.fxaa = H.gl.program('post-fxaa', VS, FXAA_FS);
      hdrOK = H.gl.hdrFormat !== gl.RGBA8;
      ok = Object.keys(P).every((k) => !!P[k]);
      H.events.on('teleport', () => { snap = true; });
    },
    update() {
      if (H.env.snapNext) snap = true;
      updateMist();
    },
  });
})();
} catch (e) { __halcyonFileError("15-post.js", e); } }
