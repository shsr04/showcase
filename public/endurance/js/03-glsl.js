'use strict';
/* ==== 03-glsl.js ==== */
window.__halcyonFile = "03-glsl.js";
{ try {
// Note: core GLSL chunks; modules may re-register SKY_FN and ENV_FN (same signatures) at script top level.
H.SUN_S = 3.2;

H.glsl.chunk('COMMON', () => {
  const C = H.C;
  const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  return `
layout(std140) uniform Frame {
  mat4 uViewProj;
  mat4 uView;
  mat4 uProj;
  mat4 uInvViewProj;
  mat4 uShadowMat0;
  mat4 uShadowMat1;
  mat4 uStarRot;
  vec4 uCamPos;
  vec4 uSunDir;
  vec4 uSunColor;
  vec4 uPlanetDir;
  vec4 uLightDir;
  vec4 uLightColor;
  vec4 uAmbientSky;
  vec4 uAmbientGround;
  vec4 uFog;
  vec4 uParams;
  vec4 uResolution;
  vec4 uShadowParams;
  vec4 uMoonDir;
  vec4 uLamp;
  vec4 uDay;
  vec4 uAreaLight[4];
  vec4 uBeltPh[${Math.max(1, Math.ceil(C.BELTS.length / 4))}];
  vec4 uBeltAmt[${Math.max(1, Math.ceil(C.BELTS.length / 4))}];
  vec4 uBeltFd[${Math.max(1, Math.ceil(C.BELTS.length / 4))}];
};
// Note: never set, so always 0; loops starting at LOOP_ZERO have a bound FXC cannot fold, so they stay real loops.
// Note: keep derivatives and implicit-LOD texture() out of such loops (FXC would have to unroll them).
#ifndef LOOP_ZERO
uniform int uLoopZero;
#define LOOP_ZERO uLoopZero
#endif
#define PI 3.14159265359
#define TAU 6.28318530718
#define CAM_NEAR ${f(C.CAM_NEAR)}
#define SUN_S ${f(H.SUN_S)}
const float OMEGA = ${C.OMEGA};
const float R_OUTER = ${f(C.R_OUTER)};
const float R_TUBE = ${f(C.R_TUBE)};
const float TUBE_R = ${f(C.TUBE_R)};
const float R_FLOOR = ${f(C.R_FLOOR)};
const float CEIL_RHO = ${f(C.CEIL_RHO)};
const float DECK_HALF_W = ${f(C.DECK_HALF_W)};
const float WALK_HALF_W = ${f(C.WALK_HALF_W)};
const float SPOKE_R = ${f(C.SPOKE_R)};
const float SPHERE_OUTER = ${f(C.SPHERE_OUTER)};
const float SPHERE_INNER = ${f(C.SPHERE_INNER)};
const float GARDEN_RHO0 = ${f(C.GARDEN_RHO0)};
const float POLAR_CAP_Y = ${f(C.POLAR_CAP_Y)};
const float SUNLINE_R = ${f(C.SUNLINE_R)};
const float SIN_SUN_ELEV_RING = ${Math.sin(C.SUN_ELEV_RING)};
const float COS_SUN_ELEV_RING = ${Math.cos(C.SUN_ELEV_RING)};
const float SUN_BETA = ${C.SUN_BETA};
const int ZONE_EXTERIOR = 0;
const int ZONE_RING = 1;
const int ZONE_GARDEN = 2;
const int ZONE_SPOKE = 3;

float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
float luminance(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 linearToSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float timeSec() { return uCamPos.w; }
float spinAngle() { return uAmbientGround.w; }
float sunVisibility() { return uSunDir.w; }
float nightLevel() { return uSunColor.w; }
float artificialLevel() { return uLightColor.w; }
float exposureValue() { return uAmbientSky.w; }
int camZone() { return int(uLightDir.w + 0.5); }
float shipHour() { return uDay.x; }
float shipLight() { return uDay.y; }
float interiorDaylight() { return uDay.z; }
float eclipseNight() { return uDay.w; }
vec3 lampColor() { return uLamp.rgb; }
vec3 lampTint() { return uLamp.rgb / vec3(1.0, 0.708, 0.491); }
float lampLevel() { return uLamp.w; }
vec3 moonDir() { return uMoonDir.xyz; }
bool isShadowPass() { return uParams.z > 1.5; }
bool isLogDepth() { return uParams.z > 0.5 && uParams.z < 1.5; }
float farClipZ() { return uParams.z < 0.5 ? 1e-7 : 0.99999; }

vec3 upAt(vec3 p) {
  vec2 h = -p.xz;
  float l = length(h);
  return l > 1e-4 ? vec3(h.x / l, 0.0, h.y / l) : vec3(1.0, 0.0, 0.0);
}
vec3 tangentAt(vec3 p) {
  vec2 h = p.xz;
  float l = length(h);
  return l > 1e-4 ? vec3(-h.y / l, 0.0, h.x / l) : vec3(0.0, 0.0, 1.0);
}
float thetaOf(vec3 p) { float a = atan(p.z, p.x); return a < 0.0 ? a + TAU : a; }
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
// Note: lighting area of a world point, the same partition as ops-bind areaAt: 0-5 ring sectors, 6 Home Core, 7 garden, 8-13 spokes a-f, -1 outside.
int areaIndex(vec3 p) {
  float rho = length(p.xz);
  float th = thetaOf(p);
  if (rho > 1600.0) {
    if (rho > R_FLOOR + 1.0 && th >= ${f(C.HOME_CORE.theta[0])} && th <= ${f(C.HOME_CORE.theta[1])}) return 6;
    return (int(floor(th / ${f(C.CHUNK_DTHETA)} + 0.5)) % ${C.N_CHUNKS}) / 16;
  }
  if (rho * rho + p.y * p.y < SPHERE_OUTER * SPHERE_OUTER) return 7;
  if (abs(p.y) < SPOKE_R + 6.0) return 8 + int(floor(th / (PI / 3.0) + 0.5)) % 6;
  return -1;
}
// Note: plant lighting factor of the area at p (1 = normal schedule, 0 = no supply), uploaded by ops-bind; 1 outside every area.
float areaLight(vec3 p) {
  int i = areaIndex(p);
  if (i < 0) return 1.0;
  // Note: constant-index select, not a runtime uniform-array index (ANGLE/D3D11); equivalent to uAreaLight[i >> 2], see guided-shader-equiv-check.cjs.
  vec4 q = i < 4 ? uAreaLight[0] : i < 8 ? uAreaLight[1] : i < 12 ? uAreaLight[2] : uAreaLight[3];
  int c = i & 3;
  return c == 0 ? q.x : c == 1 ? q.y : c == 2 ? q.z : q.w;
}
float cropLight() { return uAreaLight[3].z; }
float airLight() { return uAreaLight[3].w; }
float lampLevel(vec3 p) { return uLamp.w * areaLight(p); }
float artificialLevel(vec3 p) { return uLightColor.w * areaLight(p); }

// Note: ring light comes from the -Y mirror strip, garden light through the +Y cap; exterior and spokes see the moving sun.
vec3 zoneLightDir(int zone, vec3 p) {
  if (zone == ZONE_RING) return normalize(upAt(p) * SIN_SUN_ELEV_RING - vec3(0.0, COS_SUN_ELEV_RING, 0.0));
  if (zone == ZONE_GARDEN) return normalize(upAt(p) * 0.55 + vec3(0.0, 0.83, 0.0));
  return uSunDir.xyz;
}
vec3 zoneLightColor(int zone) {
  if (zone == ZONE_RING) return uSunColor.rgb * (0.85 * uDay.y);
  if (zone == ZONE_GARDEN) return uSunColor.rgb * (0.75 * uDay.y) + vec3(0.45, 0.62, 1.0) * (0.04 * SUN_S) * (1.0 - uDay.z);
  return uSunColor.rgb;
}
// Note: hemisphere ambient radiance for a normal n at world point p in the given zone.
vec3 ambientHemi(int zone, vec3 n, vec3 p) {
  if (zone == ZONE_EXTERIOR) {
    float pl = max(dot(n, uPlanetDir.xyz), 0.0);
    float lit = 0.25 + 0.75 * uSunDir.w;
    return vec3(0.22, 0.36, 0.44) * (0.06 * SUN_S) * pl * lit + vec3(0.010, 0.012, 0.018);
  }
  float h = dot(n, upAt(p)) * 0.5 + 0.5;
  vec3 sky = uAmbientSky.rgb, gnd = uAmbientGround.rgb;
  // Note: the lamp bounce share of the ambient (05-time: 0.05 / 0.035 × lamp) follows the supply of the area at p.
  if (uLamp.w > 0.0) { vec3 lb = uLamp.rgb * (uLamp.w * (areaLight(p) - 1.0)); sky += 0.05 * lb; gnd += 0.035 * lb; }
  if (zone == ZONE_GARDEN) { sky *= vec3(0.82, 1.0, 0.78); gnd *= vec3(0.9, 1.0, 0.85); }
  else if (zone == ZONE_SPOKE) { sky *= 0.75; gnd *= 0.6; }
  return mix(gnd, sky, h);
}
// Note: depth buffer value → distance along the view axis (meters).
float depthToViewZ(float d) {
  if (uParams.z < 0.5) return CAM_NEAR / max(d, 1e-12);
  return exp2(d / (uParams.w * 0.5)) - 1.0;
}
// Note: camera-relative ray through uv whose view-axis depth is 1, so rel = viewRay(uv) * viewZ.
vec3 viewRay(vec2 uv) {
  vec4 p = uInvViewProj * vec4(uv * 2.0 - 1.0, uParams.z < 0.5 ? 1.0 : -1.0, 1.0);
  return p.xyz / (p.w * CAM_NEAR);
}
`;
});

H.glsl.chunk('DEPTH_VS', `
#include COMMON
#ifdef LOG_DEPTH
out float vLogW;
#endif
vec4 toClip(vec3 rel) {
  vec4 c = uViewProj * vec4(rel, 1.0);
  // Note: V-059/V-051: a vertex within 5 mm of the eye plane breaks the SwiftShader clipper (the Switchgear wedge survived 1e-3), so it moves just behind the eye (guided-clip-w-check.cjs).
  if (abs(c.w) < 5e-3) c.w = -5e-3;
#ifdef LOG_DEPTH
  vLogW = 1.0 + c.w;
#endif
  return c;
}
`);

H.glsl.chunk('DEPTH_FS', `
#include COMMON
#ifdef LOG_DEPTH
in float vLogW;
#endif
void writeDepth() {
#ifdef LOG_DEPTH
  gl_FragDepth = isShadowPass() ? gl_FragCoord.z : log2(vLogW) * uParams.w * 0.5;
#endif
}
`);

H.glsl.chunk('FULLSCREEN_VS', `
#include COMMON
out vec2 vUv;
#ifdef LOG_DEPTH
out float vLogW;
#endif
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
#ifdef LOG_DEPTH
  vLogW = 1.0e6;
#endif
  gl_Position = vec4(p * 2.0 - 1.0, farClipZ(), 1.0);
}
`);

// Note: SHADER-FIX: the hash functions alone, for vertex shaders that need no noise (NOISE includes them).
H.glsl.chunk('HASH', `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
`);

H.glsl.chunk('NOISE', `
#ifndef LOOP_ZERO
#define LOOP_ZERO 0
#endif
#include HASH
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash13(i), b = hash13(i + vec3(1, 0, 0)), c = hash13(i + vec3(0, 1, 0)), d = hash13(i + vec3(1, 1, 0));
  float e = hash13(i + vec3(0, 0, 1)), g = hash13(i + vec3(1, 0, 1)), h = hash13(i + vec3(0, 1, 1)), k = hash13(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}
vec3 _perm3(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 _perm4(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise2(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = _perm3(_perm3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
float snoise3(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod(i, 289.0);
  vec4 p = _perm4(_perm4(_perm4(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = inversesqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
// Note: the LOOP_ZERO start keeps D3D's FXC from unrolling the octaves at every call site (slow compiles).
float fbm2(vec2 p, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = LOOP_ZERO; i < min(oct, 8); i++) { s += a * snoise2(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
float fbm3(vec3 p, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = LOOP_ZERO; i < min(oct, 8); i++) { s += a * snoise3(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`);

H.glsl.chunk('TONEMAP', `
vec3 acesFitted(vec3 c) {
  const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = IN * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(OUT * (a / b), 0.0, 1.0);
}
vec3 tonemap(vec3 hdr, float exposure) { return linearToSrgb(acesFitted(hdr * exposure)); }
`);

// Note: placeholder sky (stars, sun, analytic Calliope-3 and Thalia discs); the sky module overrides SKY_FN with the same signature.
H.glsl.chunk('SKY_FN', `
#include COMMON
#include NOISE
vec3 skyStars(vec3 di) {
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float sc = layer == 0 ? 70.0 : 160.0;
    vec3 p = di * sc;
    vec3 c = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash13(c + float(layer) * 31.7);
    float thr = layer == 0 ? 0.965 : 0.93;
    if (h > thr) {
      vec3 off = (hash33(c * 1.7) - 0.5) * 0.5;
      float d = length(f - off);
      float b = (h - thr) / (1.0 - thr);
      vec3 tint = mix(vec3(1.0, 0.82, 0.62), vec3(0.7, 0.82, 1.0), hash13(c + 3.3));
      col += tint * b * b * (layer == 0 ? 7.0 : 2.5) * smoothstep(0.22, 0.0, d);
    }
  }
  float band = exp(-pow(dot(di, normalize(vec3(0.35, 0.28, 0.89))), 2.0) * 18.0);
  col += vec3(0.30, 0.34, 0.45) * band * (0.25 + 0.5 * vnoise3(di * 9.0)) * 0.05;
  return col;
}
vec3 skyPlanet(vec3 d, out float hitMask) {
  vec3 P = uPlanetDir.xyz;
  float sr = sin(uPlanetDir.w);
  float b = dot(d, P);
  float c2 = max(1.0 - b * b, 0.0);
  float r2 = sr * sr;
  hitMask = 0.0;
  vec3 S = uSunDir.xyz;
  vec3 col = vec3(0.0);
  float cdist = sqrt(c2);
  if (b > 0.0 && c2 < r2) {
    hitMask = 1.0;
    float t = b - sqrt(r2 - c2);
    vec3 n = normalize(d * t - P);
    vec3 ni = transpose(mat3(uStarRot)) * n;
    float lit = dot(n, S);
    float land = fbm3(ni * 2.6 + 4.0, 5);
    float isLand = smoothstep(0.02, 0.08, land);
    vec3 ocean = mix(vec3(0.02, 0.20, 0.26), vec3(0.05, 0.36, 0.40), vnoise3(ni * 12.0));
    vec3 ground = mix(vec3(0.34, 0.22, 0.38), vec3(0.55, 0.42, 0.26), smoothstep(-0.1, 0.3, fbm3(ni * 6.0, 3)));
    vec3 surf = mix(ocean, ground, isLand);
    float clouds = smoothstep(0.05, 0.45, fbm3(vec3(ni.x * 3.0, ni.y * 9.0, ni.z * 3.0) + 11.0, 4) + 0.15 * sin(ni.y * 20.0));
    surf = mix(surf, vec3(0.92, 0.89, 0.82), clouds * 0.85);
    float day = smoothstep(-0.06, 0.25, lit);
    col = surf * SUN_S * 0.9 * max(lit, 0.0) * mix(0.35, 1.0, day);
    float coast = (1.0 - smoothstep(0.0, 0.05, abs(land - 0.05))) * (1.0 - clouds);
    col += vec3(0.1, 0.9, 0.7) * coast * (1.0 - day) * 0.05;
    float mu = max(dot(n, -d), 0.0);
    float rim = pow(1.0 - mu, 3.0);
    col += vec3(0.35, 0.45, 1.0) * rim * SUN_S * 0.45 * smoothstep(-0.25, 0.4, lit);
  } else if (b > 0.0) {
    float h = (cdist - sr) / max(sr, 1e-3);
    vec3 limbN = normalize(normalize(d - P * b) );
    float litL = dot(limbN, S);
    float glow = exp(-h * 60.0);
    float fwd = pow(max(dot(d, S), 0.0), 6.0);
    col += vec3(0.38, 0.48, 1.0) * glow * SUN_S * (0.25 * smoothstep(-0.3, 0.4, litL) + 1.6 * fwd);
  }
  return col;
}
vec3 skyMoon(vec3 d, out float hitMask) {
  vec3 P = uMoonDir.xyz;
  float sr = sin(uMoonDir.w);
  float b = dot(d, P);
  float c2 = max(1.0 - b * b, 0.0);
  hitMask = 0.0;
  if (b <= 0.0 || c2 >= sr * sr) return vec3(0.0);
  hitMask = 1.0;
  vec3 n = normalize(d * (b - sqrt(sr * sr - c2)) - P);
  vec3 ni = transpose(mat3(uStarRot)) * n;
  float alb = 0.42 + 0.12 * vnoise3(ni * 7.0) - 0.08 * smoothstep(0.55, 0.7, vnoise3(ni * 3.0 + 5.0));
  return vec3(alb) * vec3(1.0, 0.98, 0.95) * SUN_S * 0.9 * max(dot(n, uSunDir.xyz), 0.0) + vec3(0.004, 0.006, 0.008);
}
vec3 skyRadiance(vec3 d) {
  vec3 di = transpose(mat3(uStarRot)) * d;
  float hit;
  vec3 col = skyPlanet(d, hit);
  if (hit < 0.5) col += skyMoon(d, hit);
  if (hit < 0.5) {
    col += skyStars(di);
    float cs = dot(d, uSunDir.xyz);
    float sunA = 0.0047 * 1.6;
    col += vec3(1.0, 0.96, 0.9) * smoothstep(cos(sunA * 1.25), cos(sunA), cs) * 120.0 * uSunDir.w;
    col += uSunColor.rgb * (pow(max(cs, 0.0), 900.0) * 3.0 + pow(max(cs, 0.0), 60.0) * 0.08);
  }
  return col;
}
`);

H.glsl.chunk('ENV_FN', `
#include COMMON
#include SKY_FN
vec3 envRadiance(vec3 dir, vec3 wp, float rough, int zone) {
  if (zone == ZONE_EXTERIOR) {
    vec3 s = min(skyRadiance(dir), vec3(24.0));
    return mix(s, ambientHemi(ZONE_EXTERIOR, dir, wp) * 2.0, smoothstep(0.15, 0.7, rough));
  }
  vec3 h = ambientHemi(zone, dir, wp);
  vec3 L = zoneLightDir(zone, wp);
  float g = pow(max(dot(dir, L), 0.0), mix(24.0, 2.0, rough));
  return h + zoneLightColor(zone) * g * 0.25;
}
`);

// Note: interiorMask(wp, zone) = max of the H.mat.addInterior snippets: 1 inside enclosed spaces (lit only by their own lamps), 0 in the open.
H.glsl.chunk('INTERIOR_FN', () => {
  const list = H.mat ? H.mat.interiorSnippets() : [];
  const fns = list.map((l) => `${l.helpers || ''}\nfloat interior_${l.name}(vec3 wp, int zone) {\n${l.body}\n}`).join('\n');
  const sum = list.map((l) => `  m = max(m, interior_${l.name}(wp, zone));`).join('\n');
  return `
#include COMMON
${fns}
float interiorMask(vec3 wp, int zone) {
  float m = 0.0;
${sum}
  return m;
}
`;
});

H.glsl.chunk('LIGHTING', () => {
  const lights = H.mat ? H.mat.lightSnippets() : [];
  const fns = lights.map((l) => `vec3 light_${l.name}(vec3 wp, vec3 n, int zone) {\n${l.body}\n}`).join('\n');
  const sum = lights.map((l) => `  s += light_${l.name}(wp, n, zone);`).join('\n');
  return `
#include COMMON
#include NOISE
#include SKY_FN
#include ENV_FN
#include INTERIOR_FN
struct Surface { vec3 albedo; vec3 normal; float rough; float metal; vec3 emissive; float ao; };
Surface surfaceDefault() { Surface s; s.albedo = vec3(0.7); s.normal = vec3(0.0, 1.0, 0.0); s.rough = 0.6; s.metal = 0.0; s.emissive = vec3(0.0); s.ao = 1.0; return s; }
uniform sampler2DShadow uShadowMap0;
uniform sampler2DShadow uShadowMap1;
// Note: textureLod (the maps have one level) keeps shadow taps gradient-free, so FXC can branch around them.
float _shadowPCF(sampler2DShadow m, vec3 sc, float tx) {
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float s = textureLod(m, vec3(sc.xy + vec2(-0.6, -0.6) * tx, sc.z), 0.0);
  s += textureLod(m, vec3(sc.xy + vec2(0.6, -0.6) * tx, sc.z), 0.0);
  s += textureLod(m, vec3(sc.xy + vec2(-0.6, 0.6) * tx, sc.z), 0.0);
  s += textureLod(m, vec3(sc.xy + vec2(0.6, 0.6) * tx, sc.z), 0.0);
  return s * 0.25;
}
// Note: each cascade is sampled at most once (two PCF call sites instead of three).
float shadowAt(vec3 worldPos, vec3 n) {
  float res = 1.0;
  if (uShadowParams.w > 0.5 && !isShadowPass()) {
    vec3 rel = worldPos - uCamPos.xyz;
    float d = length(rel);
    float r0 = uShadowParams.x, r1 = uShadowParams.y, tx = uShadowParams.z;
    vec3 L = uLightDir.xyz;
    float slope = 1.0 - abs(dot(n, L));
    float s0 = 1.0, s1 = 1.0;
    if (d < r0) {
      float w0 = 2.0 * r0 * tx;
      vec3 p = rel + n * w0 * (0.8 + 1.5 * slope) + L * w0 * 0.6;
      s0 = _shadowPCF(uShadowMap0, (uShadowMat0 * vec4(p, 1.0)).xyz, tx);
    }
    if (r1 > 0.0 && d >= r0 * 0.8 && d < r1) {
      float w1 = 2.0 * r1 * tx;
      vec3 p1 = rel + n * w1 * (0.8 + 1.5 * slope) + L * w1 * 0.6;
      s1 = _shadowPCF(uShadowMap1, (uShadowMat1 * vec4(p1, 1.0)).xyz, tx);
    }
    if (d < r0) res = mix(s0, s1, smoothstep(r0 * 0.8, r0, d));
    else if (r1 > 0.0 && d < r1) res = mix(s1, 1.0, smoothstep(r1 * 0.85, r1, d));
  }
  return res;
}
${fns}
vec3 extraLights(vec3 wp, vec3 n, int zone) {
  vec3 s = vec3(0.0);
${sum}
  return s;
}
// Note: daylight share of ambientHemi in interior zones (mirrors 05-time.js); enclosed interiors drop most of it.
vec3 ambientDaylight(int zone, vec3 n, vec3 p) {
  float h = dot(n, upAt(p)) * 0.5 + 0.5, d = SUN_S * uDay.z;
  vec3 sky = vec3(0.168, 0.1904, 0.224) * d, gnd = vec3(0.0676, 0.0585, 0.0468) * d;
  if (zone == ZONE_GARDEN) { sky *= vec3(0.82, 1.0, 0.78); gnd *= vec3(0.9, 1.0, 0.85); }
  else if (zone == ZONE_SPOKE) { sky *= 0.75; gnd *= 0.6; }
  return zone == ZONE_EXTERIOR ? vec3(0.0) : mix(gnd, sky, h);
}
vec3 shade(Surface s, vec3 worldPos, vec3 viewDir, int zone) {
  vec3 N = normalize(s.normal);
  vec3 V = normalize(viewDir);
  vec3 L = zoneLightDir(zone, worldPos);
  float im = interiorMask(worldPos, zone);
  vec3 Lc = zoneLightColor(zone) * (1.0 - im);
  float NdL = dot(N, L);
  float NdV = max(dot(N, V), 1e-4);
  float rough = clamp(s.rough, 0.045, 1.0);
  vec3 F0 = mix(vec3(0.04), s.albedo, s.metal);
  vec3 diffCol = s.albedo * (1.0 - s.metal);
  vec3 col = vec3(0.0);
  if (NdL > 0.0 && dot(Lc, Lc) > 1e-8) {
    float sh = zone == camZone() ? shadowAt(worldPos, N) : 1.0;
    vec3 Hh = normalize(L + V);
    float NdH = max(dot(N, Hh), 0.0), VdH = max(dot(V, Hh), 0.0);
    float a = rough * rough, a2 = a * a;
    float dd = NdH * NdH * (a2 - 1.0) + 1.0;
    float D = a2 / (PI * dd * dd);
    float k = (rough + 1.0) * (rough + 1.0) * 0.125;
    float G = (NdL / (NdL * (1.0 - k) + k)) * (NdV / (NdV * (1.0 - k) + k));
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdH, 5.0);
    vec3 spec = min(D * G * F / (4.0 * NdL * NdV + 1e-4), vec3(60.0));
    col += (diffCol * (1.0 - F) + spec * PI) * Lc * NdL * sh;
  }
  vec3 amb = ambientHemi(zone, N, worldPos) - ambientDaylight(zone, N, worldPos) * (0.85 * im);
  vec3 Fa = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdV, 5.0);
  col += diffCol * amb * s.ao;
  col += mix(envRadiance(reflect(-V, N), worldPos, rough, zone), amb, im) * Fa * s.ao;
  col += diffCol * extraLights(worldPos, N, zone);
  col += s.emissive;
  return col;
}
vec3 applyFog(vec3 col, vec3 worldPos, int zone) {
  if (uFog.w <= 0.0) return col;
  float d = length(worldPos - uCamPos.xyz);
  int cz = camZone();
  float cap = cz == ZONE_RING ? 700.0 : cz == ZONE_GARDEN ? 900.0 : cz == ZONE_SPOKE ? 250.0 : 0.0;
  float air = min(d, cap);
  if (cz == ZONE_EXTERIOR && zone != ZONE_EXTERIOR) air = min(d, 60.0);
  float T = exp(-air * uFog.w);
  // Note: lamp-lit haze (05-time: 0.035 × lamp) is scattered along the ray, so it takes the mean supply of the air at both ends.
  vec3 fc = uFog.rgb;
  if (uLamp.w > 0.0 && cz != ZONE_EXTERIOR) fc = max(fc + 0.035 * uLamp.rgb * (uLamp.w * (0.5 * (airLight() + areaLight(worldPos)) - 1.0)), vec3(0.0));
  return col * T + fc * (1.0 - T);
}
`;
});
} catch (e) { __halcyonFileError("03-glsl.js", e); } }
