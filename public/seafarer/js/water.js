import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { CASCADES } from './config.js';
import { HULL_GLSL } from './hull.js';

// Note: Camera-centred grid, fine near the centre and exponentially coarser outward, with far rings to the horizon.
function buildGrid(half, s0, rNear, rFar) {
  let lo = 1e-5, hi = 1;
  for (let i = 0; i < 60; i++) {
    const k = 0.5 * (lo + hi);
    const r = (s0 / k) * (Math.exp(k * half) - 1);
    if (r > rNear) hi = k; else lo = k;
  }
  const kappa = 0.5 * (lo + hi);
  const offs = [];
  for (let i = 0; i <= half; i++) offs.push((s0 / kappa) * (Math.exp(kappa * i) - 1));
  const extra = 14;
  const q = Math.pow(rFar / rNear, 1 / extra);
  for (let j = 1; j <= extra; j++) offs.push(rNear * Math.pow(q, j));
  const line = [...offs.slice(1).reverse().map((v) => -v), ...offs];
  const n = line.length;
  const pos = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = (j * n + i) * 3;
    pos[o] = line[i]; pos[o + 1] = 0; pos[o + 2] = line[j];
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let p = 0;
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx[p++] = a; idx[p++] = c; idx[p++] = b;
    idx[p++] = b; idx[p++] = c; idx[p++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  return { geometry: g, kappa };
}

const WATER_VERT = /* glsl */`
uniform sampler2D uD0;
uniform sampler2D uD1;
uniform sampler2D uD2;
uniform vec3 uL;
uniform vec2 uCenter;
uniform float uS0;
uniform float uKappa;
uniform float uTexN;
uniform sampler2D uIw;
uniform sampler2D uIw1;
uniform float uSimL;
uniform vec3 uShipPos;
uniform mat4 uShipInv;
uniform vec2 uSeaDirM;
varying vec3 vWorld;
varying vec2 vX0;
varying float vHeight;
varying float vLee;
// Note: Shelter in the lee of the hull, 0 to 1: the short wind waves cannot pass the ship, and close in behind it
// Note: over a few hull widths. The hull's waterline is taken as an ellipse in the ship's frame.
float leeOf(vec2 xz) {
  vec2 r = xz - uShipPos.xz;
  if (dot(r, r) > 40000.0) return 0.0;
  vec3 m = (uShipInv * vec4(xz.x, uShipPos.y, xz.y, 1.0)).xyz;
  vec2 p = vec2(m.x, m.z - 0.05);
  vec2 dir = uSeaDirM, nrm = vec2(-dir.y, dir.x);
  const vec2 ab = vec2(5.3, 15.4);
  float along = dot(p, dir), lat = abs(dot(p, nrm));
  float wp = length(ab * nrm), ext = length(ab * dir);
  float s = smoothstep(0.0, 0.6 * ext, along) * (1.0 - smoothstep(0.7 * wp, 1.2 * wp, lat));
  return s * exp(-max(0.0, along - ext) / (2.5 * wp));
}
void main() {
  vec2 xz = uCenter + position.xz;
  vLee = leeOf(xz);
  float dc = length(position.xz);
  float cell = uS0 + uKappa * dc;
  float d = length(xz - cameraPosition.xz);
  vec3 disp = vec3(0.0);
  float h = 0.5 / uTexN;
  float lod0 = max(0.0, log2(cell / (uL.x / uTexN)));
  float lod1 = max(0.0, log2(cell / (uL.y / uTexN)));
  float lod2 = max(0.0, log2(cell / (uL.z / uTexN)));
  disp += (1.0 - smoothstep(4000.0, 9000.0, d)) * textureLod(uD0, xz / uL.x + h, lod0).xyz;
  disp += (1.0 - smoothstep(700.0, 1600.0, d)) * textureLod(uD1, xz / uL.y + h, lod1).xyz;
  disp += (1.0 - 0.85 * vLee) * (1.0 - smoothstep(40.0, 90.0, d)) * textureLod(uD2, xz / uL.z + h, lod2).xyz;
  vec3 w = vec3(xz.x, 0.0, xz.y) + disp;
  // Note: Ship-made waves from the local simulation, faded out before its absorbing rim.
  float fi = 1.0 - smoothstep(80.0, 112.0, length(w.xz - uShipPos.xz));
  float hi = 0.0;
  if (fi > 0.0) {
    vec2 su = w.xz / uSimL;
    hi = textureLod(uIw, su, 0.0).x * fi;
    w.xz += textureLod(uIw1, su, 0.0).xy * fi;
  }
  w.y += hi;
  // Note: Earth curvature drops distant water so the horizon sits at its true dip.
  w.y -= d * d / (2.0 * 6371000.0);
  vWorld = w;
  vX0 = xz;
  vHeight = disp.y + hi;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

const WATER_FRAG = /* glsl */`
uniform sampler2D uD0;
uniform sampler2D uD1;
uniform sampler2D uD2;
uniform sampler2D uS0t;
uniform sampler2D uS1t;
uniform sampler2D uS2t;
uniform sampler2D uS3t;
uniform float uL3;
uniform sampler2D uWake;
uniform sampler2D uIw;
uniform sampler2D uIw1;
uniform float uSimL;
uniform vec3 uL;
uniform float uTexN;
uniform vec2 uUnresolved;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uGustAmp;
uniform vec2 uGustShift;
uniform vec2 uWakeOrigin;
uniform float uWakeSize;
uniform vec3 uShipPos;
uniform float uHs;
uniform float uVisibility;
uniform vec4 uDbg;
uniform sampler2D uRefl;
uniform mat4 uReflMatrix;
uniform sampler2DShadow uSunShadow;
uniform mat4 uSunShadowMatrix;
uniform float uShadowBias;
uniform float uGlintUnres;
uniform float uGlintBias;
uniform mat4 uShipInv;
uniform sampler2D uRefr;
uniform sampler2D uRefrDepth;
uniform vec2 uRes;
uniform vec2 uNearFar;
uniform mat4 uProj;
uniform vec3 uAbsorb;
uniform vec3 uKd;
uniform float uHaze;
varying vec3 vWorld;
varying vec2 vX0;
varying float vHeight;
varying float vLee;
${SKY_GLSL}
${HULL_GLSL}

// Note: Fresnel reflectance averaged over the sub-pixel slopes (Bruneton, Neyret and Holzschuch): rough water
// Note: reflects less at grazing angles than a flat mirror, since many facets face the viewer.
float meanFresnel(float cosV, float sigmaV) {
  return pow(1.0 - cosV, 5.0 * exp(-2.69 * sigmaV)) / (1.0 + 22.7 * pow(sigmaV, 1.5));
}
float meanFresnel(vec3 V, vec3 N, vec2 sigma2) {
  vec2 t = V.xz * V.xz / max(1e-4, 1.0 - V.y * V.y);
  return meanFresnel(max(dot(V, N), 0.0), sqrt(dot(t, sigma2)));
}
// Note: View-axis distance from the depth buffer of the main camera.
float linearDepth(float d) {
  return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x));
}

float erfcApprox(float x) { return 2.0 * exp(-x * x) / (2.319 * x + sqrt(4.0 + 1.52 * x * x)); }
float smithLambda(float cosT, float s2) {
  float v = cosT / sqrt(max(1e-5, (1.0 - cosT * cosT) * 2.0 * s2));
  return max(0.0, (exp(-v * v) - v * sqrt(SKY_PI) * erfcApprox(v)) / (2.0 * v * sqrt(SKY_PI)));
}
// Note: Sun glitter after Bruneton, Neyret and Holzschuch, with anisotropic sub-pixel slope variance.
float sunGlitter(vec3 L, vec3 V, vec3 N, vec2 s2) {
  vec3 H = normalize(L + V);
  float zH = max(dot(H, N), 1e-3);
  float zx = H.x / zH, zz = H.z / zH;
  float p = exp(-0.5 * (zx * zx / s2.x + zz * zz / s2.y)) / (2.0 * SKY_PI * sqrt(s2.x * s2.y));
  float zL = max(dot(L, N), 0.01), zV = max(dot(V, N), 0.01);
  float sL = mix(s2.x, s2.y, L.z * L.z / max(1e-4, L.x * L.x + L.z * L.z));
  float sV = mix(s2.x, s2.y, V.z * V.z / max(1e-4, V.x * V.x + V.z * V.z));
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  return F * p / ((1.0 + smithLambda(zL, sL) + smithLambda(zV, sV)) * zV * zH * zH * zH * zH * 4.0);
}
float fresnelWater(float c) {
  c = clamp(c, 0.0, 1.0);
  float n = 1.0 / 1.333;
  float s = n * n * (1.0 - c * c);
  if (s > 1.0) return 1.0;
  float t = sqrt(1.0 - s);
  float rs = (n * c - t) / (n * c + t);
  float rp = (n * t - c) / (n * t + c);
  return 0.5 * (rs * rs + rp * rp);
}

// Note: Integer-style hash that stays precise at kilometre coordinates (after Hoskins).
vec2 hash22(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Note: Distance to the nearest Voronoi cell wall, approximated as F2 - F1.
float cellWall(vec2 x) {
  vec2 n = floor(x), f = x - n;
  n = mod(n, 4096.0);
  float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + hash22(n + g) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}
// Note: One octave of the foam web, faded to its mean once its cells shrink toward the pixel size.
float foamOctave(vec2 q, float freq, float px, inout float lost, float weight) {
  float keep = 1.0 - smoothstep(0.3, 0.8, px * freq);
  lost += weight * (1.0 - keep);
  if (keep <= 0.0) return 0.45 * weight;
  return weight * mix(0.45, clamp(cellWall(q * freq + freq * 2.7) * 1.5, 0.0, 1.0), keep);
}
// Note: Foam is a raft of bubbles torn into a web; returns its opacity and its brightness.
// Note: Opacity follows the raft's thickness, so sheets thin out into a translucent film instead of ending in a hard edge.
vec2 foamRaft(vec2 x, float cover, float px) {
  if (cover <= 0.01) return vec2(0.0, 1.0);
  // Note: Even the densest whitewater keeps gaps, so the cover saturates gently instead of closing into a solid sheet.
  float c = 1.05 * (1.0 - exp(-1.1 * cover));
  vec2 wd = normalize(uWindDir);
  // Note: Wind and the surface drift stretch foam into streaks along the wind.
  vec2 q = vec2(dot(x, wd) * 0.5, dot(x, vec2(-wd.y, wd.x)));
  // Note: Two warps make the cells irregular, from torn sheets down to single bubbles.
  q += 3.2 * (vec2(skyNoise(q * 0.11), skyNoise(q * 0.11 + 9.7)) - 0.5);
  q += 0.9 * (vec2(skyNoise(q * 0.43 + 3.1), skyNoise(q * 0.43 + 5.3)) - 0.5);
  float lost = 0.0;
  float v = foamOctave(q, 0.14, px, lost, 0.26) + foamOctave(q, 0.45, px, lost, 0.28)
    + foamOctave(q, 1.4, px, lost, 0.24) + foamOctave(q, 4.3, px, lost, 0.22);
  // Note: Patchy thickness so walls break up into filaments and clots.
  float patchy = skyNoise(q * 0.31 + 1.7) * 0.6 + skyNoise(q * 1.9 + 4.1) * 0.4;
  float t = c * (0.34 + 0.95 * patchy) - v;
  // Note: Detail lost below the pixel size widens the edge, which keeps the average cover at any distance.
  float soft = 0.03 + 0.14 * lost;
  t = 0.5 * (t + sqrt(t * t + soft * soft));
  float a = (1.0 - exp(-5.5 * t)) * smoothstep(0.02, 0.25, c);
  float clots = mix(skyNoise(x * 5.3) * 0.6 + skyNoise(x * 13.0) * 0.4, 0.5, smoothstep(0.05, 0.2, px));
  return vec2(a, 0.5 + 0.4 * clots + 0.25 * smoothstep(0.0, 0.4, t));
}
// Note: Mean slope toward the viewer of the facets the viewer can see, for Gaussian slopes of spread sigma: at grazing
// Note: angles the facets leaning away are hidden, so far water mirrors the sky well above the horizon.
float visibleTilt(float cosV, float sigma) {
  float sinV = sqrt(max(1e-4, 1.0 - cosV * cosV));
  float a = cosV / (sinV * sigma);
  float cdf = 1.0 - 0.5 * erfcApprox(a * 0.70710678);
  float pdf = 0.39894228 * exp(-0.5 * a * a);
  return sinV * sigma * sigma * cdf / (cosV * cdf + sinV * sigma * pdf);
}

void main() {
  skyPrepare();
  // Note: The sea stops exactly at the planking: water inside the hull lines and below the deck is not drawn.
  vec3 hm = (uShipInv * vec4(vWorld, 1.0)).xyz;
  if (insideHull(hm, 0.04)) discard;
  vec3 Vv = cameraPosition - vWorld;
  float dist = length(Vv);
  vec3 V = Vv / dist;
  float h = 0.5 / uTexN;
  vec2 uv0 = vX0 / uL.x + h, uv1 = vX0 / uL.y + h, uv2 = vX0 / uL.z + h;
  vec4 s0 = texture(uS0t, uv0), s1 = texture(uS1t, uv1), s2 = texture(uS2t, uv2);
  vec4 s3 = texture(uS3t, vX0 / uL3 + h);
  // Note: In the lee of the hull the short waves and ripples are cut down: slopes by lee, their mean squares by lee squared.
  float lee = 1.0 - 0.85 * vLee;
  // Note: Ripples steepen on the crests of the long waves and under gusts, and lie down in the troughs.
  vec2 gp = (vX0 - uGustShift) / 220.0;
  float gust = 1.0 + uGustAmp * (skyNoise(gp) * 2.0 - 1.0 + 0.5 * (skyNoise(gp * 2.3 + 5.1) - 0.5));
  float ride = clamp(1.0 + 0.35 * vHeight / max(0.5 * uHs, 0.5), 0.6, 1.4) * gust;
  float rip = lee * ride;
  vec4 leeS = vec4(rip, rip, rip * rip, rip * rip);
  s2 *= leeS; s3 *= leeS;
  float fi = 1.0 - smoothstep(80.0, 112.0, length(vWorld.xz - uShipPos.xz));
  vec4 iw = texture(uIw, vWorld.xz / uSimL) * fi;
  vec4 iw1 = texture(uIw1, vWorld.xz / uSimL) * fi;
  vec2 slope = s0.xy + s1.xy + s2.xy + s3.xy + iw.yz;
  // Note: Churned water around the hull: an aerated, broken surface of short chaotic ripples.
  float churn = clamp(iw1.z * 0.8 + iw.w * 0.4, 0.0, 1.0) * (1.0 - smoothstep(80.0, 200.0, dist));
  if (churn > 0.01) {
    vec2 cp = vX0 * 1.7 + vec2(uTime * 0.9, -uTime * 0.7);
    const float e = 0.15;
    float n0 = skyNoise(cp) + 0.5 * skyNoise(cp * 2.7 + 3.0);
    float nx = skyNoise(cp + vec2(e, 0.0)) + 0.5 * skyNoise((cp + vec2(e, 0.0)) * 2.7 + 3.0);
    float nz = skyNoise(cp + vec2(0.0, e)) + 0.5 * skyNoise((cp + vec2(0.0, e)) * 2.7 + 3.0);
    slope += vec2(nx - n0, nz - n0) / e * churn * 0.25;
  }
  vec2 var = max(vec2(0.0), s0.zw - s0.xy * s0.xy) + max(vec2(0.0), s1.zw - s1.xy * s1.xy) + max(vec2(0.0), s2.zw - s2.xy * s2.xy) + max(vec2(0.0), s3.zw - s3.xy * s3.xy);
  vec2 unres = uUnresolved * gust * gust * lee;
  var += unres;
  var += churn * 0.03;
  var = max(var, vec2(2e-4));
  // Note: The viewer is always above the sea, so a folded crest keeps its upward normal even where its back shows.
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float NdV = dot(N, V);
  if (NdV < 0.02) { N = normalize(N + V * (0.02 - NdV)); NdV = dot(N, V); }

  vec3 L = normalize(uSunDir);
  float shadow = cloudShadow(vWorld);
  // Note: The ship's shadow from the sun's shadow map; water has no diffuse face, so the shadow shows
  // Note: as missing glints, a darker subsurface glow and greyer foam, while the sky reflection stays.
  vec4 sc = uSunShadowMatrix * vec4(vWorld, 1.0);
  sc.xyz /= sc.w;
  if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z <= 1.0) {
    // Note: Penumbra of the half-degree sun over rigging some 20 to 40 m up: a rotated disk of about 0.3 m.
    vec2 ts = 9.0 / vec2(textureSize(uSunShadow, 0));
    float phi = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    float sh = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 2.399963 + phi;
      vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 8.0);
      sh += texture(uSunShadow, vec3(sc.xy + o * ts, sc.z + uShadowBias));
    }
    shadow *= sh / 8.0;
  }
  vec2 toV = V.xz / max(length(V.xz), 1e-3);
  float sigV = sqrt(max(dot(toV * toV, var), 1e-5));
  float tiltV = visibleTilt(NdV, sigV);
  vec3 R = reflect(-V, normalize(N + vec3(toV.x, 0.0, toV.y) * tiltV));
  float rise = R.y;
  R.y = abs(R.y) + 0.002;
  R = normalize(R);
  vec3 reflBase;
  vec3 refl = skyRadiance(R, vWorld, false, 2, reflBase);
  // Note: The same cone of sky smears the clouds, which leaves broad soft patches of light instead of sharp flecks.
  refl = mix(reflBase, refl, 0.45);
  // Note: Rough water reflects a cone of sky: the sub-pixel slopes tilt the mirror direction by about twice their
  // Note: spread, so the sky is averaged over that elevation range (the bright horizon band and the darker zenith).
  {
    float sig = sqrt(max(var.x + var.y, 0.0) * 0.5);
    float tilt = min(1.4 * sig, 0.6);
    vec3 ax = normalize(cross(R, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
    vec3 up = cross(ax, R);
    vec3 R1 = normalize(R + up * tilt), R2 = normalize(R - up * tilt);
    R2.y = max(R2.y, 0.002);
    vec3 dummy1, dummy2;
    refl += 0.25 * (skyAtmosphere(R1, dummy1) + skyAtmosphere(R2, dummy2)) - 0.5 * reflBase;
  }
  // Note: Upwelling light from the deep blue Agulhas water.
  vec3 deep = vec3(0.0035, 0.018, 0.034);
  float NdL = max(dot(N, L), 0.0);
  vec3 sun = uSunColor * shadow;
  vec3 upwell = deep * (uAmbient * 1.4 + sun * (0.4 + 0.6 * NdL));
  // Note: A low reflected ray meets another wave before it reaches the sky (Smith's shadowing over the whole sea's
  // Note: slopes) and brings back that wave's darker light, which sets the faces of the waves apart.
  float open = smoothstep(-0.2, 0.08, rise) / (1.0 + smithLambda(max(R.y, 0.01), 0.02));
  refl = mix(upwell * 1.3 + refl * 0.3, refl, open);
  // Note: The ship in the mirror: follow the reflected ray about as far as the hull, then look it up in the mirror image.
  // Note: The ripples tear its edge, and the facets' spread smears it mostly up and down, as on any rough water,
  // Note: so a gale breaks the reflection into soft dark streaks rather than a sharp mirror.
  float shipD = length(vWorld.xz - uShipPos.xz);
  if (shipD < 160.0) {
    vec2 slopeR = s0.xy + s1.xy + s2.xy + 0.7 * s3.xy + iw.yz - toV * tiltV;
    vec3 NR = normalize(vec3(-slopeR.x, 1.0, -slopeR.y));
    vec3 RR = reflect(-V, NR);
    RR.y = abs(RR.y) + 0.002;
    RR = normalize(RR);
    float tr = clamp(shipD / max(length(RR.xz), 0.2), 2.0, 200.0);
    vec4 rq = uReflMatrix * vec4(vWorld + RR * tr, 1.0);
    vec2 ruv = rq.xy / rq.w;
    float rough = var.x + var.y;
    vec2 rad = vec2(0.006 + 0.08 * sqrt(rough), 0.01 + 0.4 * sqrt(rough));
    float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.399963 + spin;
      vec2 o = vec2(cos(a), sin(a)) * rad * sqrt((float(i) + 0.5) / 12.0);
      vec2 u = ruv + o;
      if (rq.w > 0.0 && u.x > 0.0 && u.x < 1.0 && u.y > 0.0 && u.y < 1.0) {
        // Note: The mirror holds premultiplied colour: the opaque ship, and spray and smoke blended over it.
        acc += texture(uRefl, u);
      }
    }
    acc /= 12.0;
    float cover = acc.a * exp(-rough * 12.0);
    if (acc.a > 1e-3) refl = mix(refl, acc.rgb / acc.a, cover);
  }
  float F = 0.02 + 0.98 * meanFresnel(V, N, var);
  // Note: Glints come from individual wavelet facets, which a camera resolves well beyond the mesh detail.
  // Note: The short bands are read sharper for the glint, so the bright band follows crests and ripples as in photographs.
  vec4 g2 = texture(uS2t, uv2, -uGlintBias) * leeS, g3 = texture(uS3t, vX0 / uL3 + h, -uGlintBias) * leeS;
  vec2 slopeG = slope - s2.xy - s3.xy + g2.xy + g3.xy;
  vec2 varG = var - max(vec2(0.0), s2.zw - s2.xy * s2.xy) - max(vec2(0.0), s3.zw - s3.xy * s3.xy)
    + max(vec2(0.0), g2.zw - g2.xy * g2.xy) + max(vec2(0.0), g3.zw - g3.xy * g3.xy);
  varG = max(varG - unres * (1.0 - uGlintUnres), vec2(2e-4));
  vec3 NG = normalize(vec3(-slopeG.x, 1.0, -slopeG.y));
  float glitter = sunGlitter(L, V, NG, varG);
  // Note: Glint exposure set against the reference photos, so the band's core shows its facets instead of clipping.
  vec3 spec = sun * glitter * 0.42;

  // Note: Light scattered through thin wave crests when looking toward the low sun.
  float crest = clamp(vHeight / max(uHs, 0.5) + 0.25, 0.0, 1.6);
  float back = pow(max(dot(-V, L) * 0.5 + 0.5, 0.0), 4.0) * pow(clamp(0.5 - 0.5 * dot(L, N), 0.0, 1.0), 2.0);
  vec3 sss = vec3(0.05, 0.22, 0.2) * sun * (crest * crest * back * 1.6 + 0.12 * pow(1.0 - NdV, 2.0) * crest);

  // Note: Whitecaps from the per-cascade foam; the short cascades mark fresh breaking full of bubbles.
  float fA1 = texture(uD1, uv1).w, fA2 = texture(uD2, uv2).w;
  float foamL = texture(uD0, uv0).w * 0.8 + fA1;
  // Note: The shortest waves only add white where a larger wave is breaking; on their own they leave single specks.
  float foamA = foamL + fA2 * 0.5 * smoothstep(0.1, 0.5, foamL);
  // Note: Breaking concentrates on the crests of the dominant waves.
  float crestBoost = 0.45 + 1.1 * smoothstep(-0.15, 0.9, vHeight / max(0.5 * uHs, 0.5));
  foamA *= crestBoost;
  // Note: Ship wake foam drawn into a world-space texture that drifts with the current.
  vec2 wuv = (vWorld.xz - uWakeOrigin) / uWakeSize;
  float wake = texture(uWake, wuv).r * (1.0 - smoothstep(180.0, 240.0, length(vWorld.xz - uShipPos.xz)));
  // Note: Only real whitecaps count; the low background of the foam field is not visible foam.
  float cover = max(0.0, foamA - 0.14) * 1.3 + uDbg.w * wake * 0.8 + iw.w;
  // Note: Bubble clouds spread wider than the foam above them, hence the blurred reads.
  float cloud = texture(uD0, uv0, 1.0).w * 0.5 + texture(uD1, uv1, 3.0).w;
  float bubbles = iw1.z * 0.6 + max(0.0, cloud * crestBoost - 0.16) * 0.9 * skyNoise(vX0 * 0.35 + 6.3);

  // Note: The sea is clear: near the ship the light entering the surface reaches the submerged hull, so it shows
  // Note: through, dimmed by the water on the way down and back (Beer-Lambert) and bluer the longer the path.
  // Note: Beyond the hull, or where no hull is seen, the water body's own upwelling light takes over.
  vec3 body = upwell;
  if (shipD < 50.0) {
    vec2 suv = gl_FragCoord.xy / uRes;
    float zf = -(viewMatrix * vec4(vWorld, 1.0)).z;
    float ratio = dist / max(zf, 1e-3);
    float z0 = linearDepth(texture(uRefrDepth, suv).x);
    vec3 T = refract(-V, N, 0.75);
    if (dot(T, T) < 0.5) T = -V;
    // Note: The refracted ray bends toward the vertical; look up the hull where it lands, unless that spot
    // Note: lies above the water, in which case keep the straight look-up.
    float dw = clamp((z0 - zf) * ratio, 0.0, 8.0);
    vec4 cq = uProj * viewMatrix * vec4(vWorld + T * dw, 1.0);
    vec2 uvq = cq.xy / cq.w * 0.5 + 0.5;
    if (cq.w > 0.0 && uvq.x > 0.0 && uvq.x < 1.0 && uvq.y > 0.0 && uvq.y < 1.0) {
      float z1 = linearDepth(texture(uRefrDepth, uvq).x);
      if (z1 > zf + 0.03) { suv = uvq; z0 = z1; }
    }
    vec4 hull = texture(uRefr, suv);
    if (hull.a > 0.5) {
      float path = max(0.0, (z0 - zf) * ratio);
      float below = path * max(-T.y, 0.0);
      // Note: Aerated water around the hull hides what lies under it.
      vec3 Tr = exp(-uAbsorb * path - 1.5 * bubbles - 2.0 * churn);
      vec3 lit = hull.rgb * (0.9 * exp(-uKd * below));
      body = mix(upwell, lit, Tr);
    }
  }
  vec3 col = F * refl + (1.0 - F) * (body + sss * uDbg.y) + spec * uDbg.z;
  // Note: Air bubbles under the surface scatter light back up, turning aerated water turquoise.
  vec3 aer = vec3(0.04, 0.22, 0.21) * (uAmbient * 1.3 + sun * (0.3 + 0.4 * NdL));
  col += (1.0 - F) * aer * (1.0 - exp(-1.2 * bubbles));
  vec2 fx = vX0 - uWakeOrigin;
  // Note: Pixel size on the water as the geometric mean of its two axes, so foam stays crisp at grazing angles.
  float px = sqrt(length(dFdx(vX0)) * length(dFdy(vX0)));
  vec2 raft = foamRaft(fx, cover, px);
  // Note: Foam scatters light many times over, so it takes the sky's fill as much as the sun.
  vec3 foamCol = vec3(0.88, 0.91, 0.92) * (uAmbient * 1.5 + sun * (0.12 + 0.5 * NdL)) * raft.y;
  col = mix(col, foamCol, raft.x * 0.95);

  // Note: Spindrift haze: the gale fills the lowest metres of air with fine spray, thickest just over the crests and
  // Note: thinning upward with a scale height of about 3 m. Its optical depth along the view ray has a closed form,
  // Note: so a deck-level view along the sea turns milky with distance while the view down from aloft stays clear.
  vec3 hd = normalize(vec3(-V.x, 0.015, -V.z));
  vec3 dummy;
  vec3 horizon = skyAtmosphere(hd, dummy);
  {
    const float H = 3.0;
    float yc = max(cameraPosition.y, 0.0), yw = max(vWorld.y, 0.0);
    float dy = yc - yw;
    float col1 = abs(dy) > 0.05 ? H * (exp(-yw / H) - exp(-yc / H)) / dy : exp(-0.5 * (yc + yw) / H);
    float tau = uHaze * dist * col1;
    // Note: Drops scatter forward: the haze brightens toward the sun.
    vec3 hazeCol = horizon * (0.9 + 0.6 * pow(max(dot(-V, L), 0.0), 8.0));
    col = mix(col, hazeCol, 1.0 - exp(-tau));
  }
  // Note: Spray haze toward the horizon.
  float fog = 1.0 - exp(-dist / uVisibility);
  col = mix(col, horizon, fog);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Water {
  constructor(gpu, skyU, stats) {
    const half = 400, s0 = 0.22;
    const { geometry, kappa } = buildGrid(half, s0, 4000, 90000);
    this.s0 = s0;
    const N = CASCADES[0].N;
    this.uniforms = {
      ...skyU,
      uD0: { value: null }, uD1: { value: null }, uD2: { value: null },
      uS0t: { value: null }, uS1t: { value: null }, uS2t: { value: null }, uS3t: { value: null }, uL3: { value: CASCADES[3].L },
      uWake: { value: null },
      uIw: { value: null },
      uIw1: { value: null },
      uSimL: { value: 1 },
      uL: { value: new THREE.Vector3(CASCADES[0].L, CASCADES[1].L, CASCADES[2].L) },
      uCenter: { value: new THREE.Vector2() },
      uS0: { value: s0 }, uKappa: { value: kappa }, uTexN: { value: N },
      uUnresolved: { value: new THREE.Vector2(stats.unresolvedX, stats.unresolvedZ) },
      uSunColor: { value: new THREE.Vector3(1, 1, 1) },
      uAmbient: { value: new THREE.Vector3(0.3, 0.35, 0.4) },
      uTime: { value: 0 },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uGustAmp: { value: 0.25 },
      uGustShift: { value: new THREE.Vector2() },
      uWakeOrigin: { value: new THREE.Vector2() },
      uWakeSize: { value: 512 },
      uShipPos: { value: new THREE.Vector3() },
      uHs: { value: stats.hs },
      uVisibility: { value: 45000 },
      uDbg: { value: new THREE.Vector4(1, 1, 1, 1) },
      uGlintUnres: { value: 0.1 },
      uRefl: { value: null },
      uReflMatrix: { value: new THREE.Matrix4() },
      uSunShadow: { value: null },
      uSunShadowMatrix: { value: new THREE.Matrix4() },
      uShadowBias: { value: 0 },
      uGlintBias: { value: 3.5 },
      uShipInv: { value: new THREE.Matrix4() },
      // Note: Direction the wind sea runs toward, in the ship's frame (x to port, s forward).
      uSeaDirM: { value: new THREE.Vector2(0, 1) },
      uRefr: { value: null },
      uRefrDepth: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uNearFar: { value: new THREE.Vector2(0.25, 150000) },
      uProj: { value: new THREE.Matrix4() },
      // Note: Beam attenuation of clear ocean water per metre, and the diffuse attenuation of sunlight going down.
      uAbsorb: { value: new THREE.Vector3(0.5, 0.17, 0.11) },
      uKd: { value: new THREE.Vector3(0.4, 0.08, 0.05) },
      // Note: Spindrift haze density at the surface, per metre of path.
      uHaze: { value: 1 / 500 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.gpu = gpu;
  }

  update(centerX, centerZ) {
    const u = this.uniforms;
    // Note: Snap to the finest cell so near vertices do not swim.
    const s = this.s0 * 2;
    u.uCenter.value.set(Math.round(centerX / s) * s, Math.round(centerZ / s) * s);
    u.uD0.value = this.gpu.displacement(0); u.uD1.value = this.gpu.displacement(1); u.uD2.value = this.gpu.displacement(2);
    u.uS0t.value = this.gpu.slopes(0); u.uS1t.value = this.gpu.slopes(1); u.uS2t.value = this.gpu.slopes(2); u.uS3t.value = this.gpu.slopes(3);
  }
}
