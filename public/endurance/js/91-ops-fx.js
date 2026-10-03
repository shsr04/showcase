'use strict';
/* ==== 91-ops-fx.js ==== */
window.__halcyonFile = "91-ops-fx.js";
{ try {
// Note: OPS-FX (HAZ-FX agent): what the player sees and uses of fire and toxic atmosphere: smoke haze, flames, water mist, fire stations, masks and the portable extinguisher.
// Note: every value comes from HAZ-SIM's model (H.ops.fire, H.ops.world, H.ops.stations, H.ops.player); this file only draws and forwards player actions.
(() => {
  const C = H.C, TAU = Math.PI * 2, R = C.R_FLOOR;
  const v3 = H.v3;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const f4 = (x) => (+x).toFixed(4);
  const warned = new Set();
  // Note: calls into other owners' APIs never break the frame; the first failure per key is logged as a warning.
  function call(key, fn, dflt) {
    try { const v = fn(); return v === undefined ? dflt : v; } catch (e) { if (!warned.has(key)) { warned.add(key); H.warn('ops-fx: ' + key + ': ' + (e && e.message)); } return dflt; }
  }
  const OPS = () => H.ops || null;
  const FIRE = () => (H.ops && H.ops.fire) || null;
  const WORLD = () => (H.ops && H.ops.world) || null;
  const STN = () => (H.ops && H.ops.stations) || null;
  const PLAYER = () => (H.ops && H.ops.player) || null;
  const wrapS = (s) => { const L = TAU * R; return ((s % L) + L) % L; };
  const wrapD = (d) => { const L = TAU * R; return ((((d + L / 2) % L) + L) % L) - L / 2; };

  // ================================================================ state (refreshed at 4 Hz from the model; nothing here is saved)
  const S = {
    t: -1,
    camComp: null,
    sigma: 0,          // smoke extinction at the camera (1/m, mid height)
    steam: 0,          // 0 dark smoke .. 1 white steam (suppressed fires)
    mistHaze: 0,       // water-mist extinction when the camera stands in an active mist zone (1/m)
    strat: null,       // SMOKE-LAYER: two-zone layer of the camera's room {su, sl (1/m), zi (m), floorRho, H}
    stratU: new Float32Array(4),
    fires: [],         // near fires: {id, pos, up, ax, stage, intensity, ceil, comp}
    glow: new Float32Array(16), glowC: new Float32Array(16), glowRoom: new Float32Array(16), glowRH: new Float32Array(16), nGlow: 0,
    zones: [],         // mist zones: {id, compartment, label, base, s0, s1, y0, y1, h, nozzles: [[x,y,z]], centre, active}
    mask: { worn: false, kind: null, remainingS: 0 },
    held: false,       // Note: fallback only when HAZ-SIM exposes no carried-extinguisher state.
    spray: null,       // {until, pos, dir, range}
    stations: [],      // {id, pos, yaw, zone, base, centre, slots: {ext, pba, ffr, kit}, stock, group}
    stockSig: '',
    emitters: new Map(),
    breath: { phase: 0, rate: 0.25, level: 0 },
    stats: { refreshMs: 0, drawn: 0 },
  };

  // ================================================================ shaders
  const PART_VS = `
#include DEPTH_VS
#include HASH
uniform vec4 uOrigin;   // xyz world position, w intensity 0..1
uniform vec4 uUpK;      // xyz local up (unit), w kind: 0 flame, 1 smoke, 2 extinguisher spray, 3 water mist
uniform vec4 uAxis;     // xyz a unit axis perpendicular to up (spray: aim direction), w ceiling height above the origin (m)
uniform vec4 uParm;     // x time (s), y seed offset, z range (spray, m), w haze extinction at the camera (1/m)
uniform vec4 uNoz[16];  // mist nozzle positions (world), w unused
uniform int uNozN;
uniform vec4 uF0;       // flames: x mean flame height L (m), y fire diameter D (m), z puffing frequency (Hz), w puff wavelength (m)
uniform vec4 uF1;       // smoke: x convective heat release Qc (kW), y virtual origin z0 (m), z plume start height (m), w soot production (kg/s)
uniform vec4 uF2;       // smoke: x rise time to the ceiling (s), y particle count, z ceiling-jet time (s), w unused
uniform vec4 uGlowOwn;  // xyz fire light colour (Y = 1), w fire light k·Φv/4π (engine irradiance × m²)
uniform vec4 uStrat;    // SMOKE-LAYER: x upper, y lower extinction (1/m), z interface height (m above the floor), w floor rho (0 = no layer)
out vec2 vC;
out float vA;
out float vT;
out vec3 vRel;
out vec3 vE;
flat out int vKind;
// Warning: no texture or shadow fetch in this vertex shader (ANGLE D3D11 draw-time recompiles).
void main() {
  int kind = int(uUpK.w + 0.5);
  int vid = gl_VertexID;
  vec2 corner = vec2((vid == 1 || vid == 2 || vid == 4) ? 1.0 : -1.0, (vid == 2 || vid == 4 || vid == 5) ? 1.0 : -1.0);
  float id = float(gl_InstanceID) + uParm.y;
  float s1 = hash11(id * 1.37 + 0.11), s2 = hash11(id * 2.71 + 0.53), s3 = hash11(id * 0.61 + 0.97), s4 = hash11(id * 3.31 + 0.23);
  vec3 up = uUpK.xyz, ax = uAxis.xyz, bx = cross(up, ax);
  float t = uParm.x, I = uOrigin.w;
  vec3 wp = uOrigin.xyz;
  float size = 0.1, a = 0.0, temp = 0.0;
  vE = vec3(0.0);
  if (kind == 0) {
    // Note: Heskestad mean flame height L = 50 % intermittency: tips spread over 0.5–1.5 L; puffing at 1.5/sqrt(D) Hz; rise z = 11.7 t² (McCaffrey continuous flame, u = 6.84 sqrt(z)).
    float L = max(uF0.x, 0.02), R0 = 0.5 * uF0.y, fp = uF0.z;
    float Hi = L * (0.5 + s1) * (1.0 + 0.2 * sin(TAU * fp * t));
    float life = max(sqrt(Hi / 11.7), 0.05);
    float ph = fract(t / life + s2);
    float z = Hi * ph * ph;
    float rz = R0 * sqrt(max(0.0, 1.0 - z / (1.5 * L))) * (1.0 + 0.3 * sin(TAU * (fp * t - z / max(uF0.w, 0.05))));
    float ang = s3 * TAU;
    wp += up * z + (ax * cos(ang) + bx * sin(ang)) * rz * sqrt(s4) * 0.7;
    size = max(0.5 * R0 * (1.0 - 0.4 * z / (1.5 * L)), 0.03);
    a = smoothstep(0.0, 0.1, ph) * (1.0 - smoothstep(0.7, 1.0, ph));
    temp = clamp(z / L - 0.5, 0.0, 1.0);
  } else if (kind == 1) {
    // Note: Heskestad plume above the flame: u0 = 1.076 Qc^1/3 (z−z0)^−1/3, rise to the ceiling, then a ceiling jet out to r = H that hands the smoke to the well-mixed haze.
    float Qc = max(uF1.x, 0.01), z0 = uF1.y, zs = uF1.z, Hc = max(uAxis.w, 0.5);
    float tc = max(uF2.x, 0.01), tj = max(uF2.z, 0.01), life = tc + tj, N = max(uF2.y, 1.0);
    float ti = fract(t / life + s2) * life;
    float q3 = pow(Qc, 1.0 / 3.0);
    float z, rj = 0.0, fade = 1.0;
    if (ti < tc) { float w0 = pow(max(zs - z0, 0.05), 4.0 / 3.0) + (4.0 / 3.0) * 1.076 * q3 * ti; z = min(z0 + pow(w0, 0.75), Hc - 0.15); }
    else { float k = (ti - tc) / tj; z = Hc - 0.15; rj = k * Hc; fade = 1.0 - k; }
    float dz = max(z - z0, 0.05);
    float dT = min(27.2 * pow(Qc, 2.0 / 3.0) * pow(dz, -5.0 / 3.0), 900.0);
    float Tr = 1.0 + dT / 293.0;
    float b = 0.12 * sqrt(Tr) * dz;
    float md = 0.071 * q3 * pow(dz, 5.0 / 3.0) * (1.0 + 0.026 * pow(Qc, 2.0 / 3.0) * pow(dz, -5.0 / 3.0));
    float u = 1.076 * q3 * pow(dz, -1.0 / 3.0);
    // Note: soot concentration c = ṁs ρ/ṁ, optical depth across the plume 8700·c·2b; spread over the particles present at this height.
    float tau = 8700.0 * (uF1.w * 1.05 / Tr / md) * 2.0 * b;
    float taup = tau * life * u / (N * 1.15 * b);
    float ang = s3 * TAU + 0.3 * sin(t * 0.2 + s4 * 9.0);
    vec3 lat = ax * cos(ang) + bx * sin(ang);
    wp += up * z + lat * (0.4 * b * sqrt(s4) + rj);
    size = b + 0.3 * rj;
    a = taup * fade * smoothstep(0.0, 0.03, ti / life) / (1.0 + 0.3 * rj / max(b, 0.1));
    vec3 q = wp - uOrigin.xyz;
    vE = uGlowOwn.rgb * uGlowOwn.w / max(dot(q, q), 0.25);
  } else if (kind == 2) {
    float life = 0.45 + 0.3 * s1;
    float ph = fract(t / life + s2);
    vec3 dj = normalize(ax + (up * (s3 - 0.5) + bx * (s4 - 0.5)) * 0.32);
    wp += dj * (ph * uParm.z) - up * (0.6 * ph * ph);
    size = 0.03 + 0.4 * ph;
    a = (1.0 - ph) * smoothstep(0.0, 0.05, ph) * 0.3;
  } else {
    int n = max(uNozN, 1);
    int k = gl_InstanceID - (gl_InstanceID / n) * n;
    vec3 noz = uNoz[k].xyz;
    vec3 nu = normalize(vec3(-noz.x, 0.0, -noz.z));
    vec3 nt = normalize(vec3(-noz.z, 0.0, noz.x));
    vec3 nb = cross(nu, nt);
    float life = 1.2 + 0.8 * s1;
    float ph = fract(t / life + s2);
    float ang = s3 * TAU;
    wp = noz - nu * (ph * uAxis.w * 0.8) + (nt * cos(ang) + nb * sin(ang)) * (ph * (0.4 + 1.2 * s4));
    size = 0.1 + 0.9 * ph;
    a = smoothstep(0.0, 0.1, ph) * (1.0 - ph) * 0.36 * I;
  }
  vec3 rel = wp - uCamPos.xyz;
  float dist = length(rel);
  // Note: flames and smoke are attenuated by the haze in front of them only (Beer–Lambert); spray and mist keep a short draw range.
  // Note: SMOKE-LAYER: in a layered room the sight line's share above the interface (heights linear along it) takes the upper extinction.
  float tau = uParm.w * dist;
  if (uStrat.w > 0.0) {
    float h0 = uStrat.w - length(uCamPos.xz), h1 = uStrat.w - length(wp.xz);
    float fu = abs(h1 - h0) > 1e-4 ? clamp((max(h0, h1) - uStrat.z) / abs(h1 - h0), 0.0, 1.0) : step(uStrat.z, h0);
    tau = dist * mix(uStrat.y, uStrat.x, fu);
  }
  a *= exp(-tau) * (kind >= 2 ? smoothstep(140.0, 90.0, dist) : 1.0);
  vec3 camR = vec3(uView[0][0], uView[1][0], uView[2][0]);
  vec3 camU = vec3(uView[0][1], uView[1][1], uView[2][1]);
  if (kind == 0) {
    vec3 cr = cross(up, rel);
    if (dot(cr, cr) > 1e-6) { camR = normalize(cr); camU = up; }
    corner.y = corner.y * 1.5 + 0.3;
  }
  vec3 off = (camR * corner.x + camU * corner.y) * size;
  vRel = rel + off;
  gl_Position = a > 1e-5 ? toClip(vRel) : vec4(2.0, 2.0, 2.0, 1.0);
  vC = vec2(corner.x, kind == 0 ? (corner.y - 0.3) / 1.5 : corner.y);
  vA = a; vT = temp; vKind = kind;
}`;
  const PART_FS = `
#include DEPTH_FS
#include NOISE
uniform sampler2D uSceneDepth;
uniform vec4 uParm;
uniform vec3 uSteam;    // x steam 0..1 (white), y lamp boost, z unused
uniform vec3 uFlameLo;  // flame radiance at the base soot temperature (engine units, per particle)
uniform vec3 uFlameHi;  // flame radiance at the tip soot temperature (engine units, per particle)
in vec2 vC;
in float vA;
in float vT;
in vec3 vRel;
in vec3 vE;
flat in int vKind;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy * uResolution.zw;
  float sceneZ = depthToViewZ(textureLod(uSceneDepth, uv, 0.0).r);
  vec3 fwd = -vec3(uView[0][2], uView[1][2], uView[2][2]);
  float myZ = dot(vRel, fwd);
  float soft = saturate((sceneZ - myZ) / (vKind == 0 ? 0.15 : 0.5));
  float r2 = dot(vC, vC);
  float nz = vnoise2(vC * 2.3 + vec2(uParm.x * 0.7, -uParm.x * 1.3) + vRel.xz * 0.05);
  vec4 col = vec4(0.0);
  if (vKind == 0) {
    // Note: soot emission between the base and tip temperatures (geometric blend of the two blackbody radiances); noise has mean 1.
    float shape = exp(-r2 * 2.6) * (0.5 + nz);
    vec3 c = uFlameLo * pow(max(uFlameHi, vec3(1e-9)) / max(uFlameLo, vec3(1e-9)), vec3(vT)) * shape * vA * soft;
    col = vec4(c, 0.0);
  } else {
    vec3 amb = uAmbientSky.rgb * 0.9 + uAmbientGround.rgb * 0.5 + uLamp.rgb * uLamp.w * 0.35 + uLightColor.rgb * 0.08 * uDay.z;
    // Note: smoke: alpha from the particle's optical depth; soot single-scattering albedo 0.22 lit by the ambient and by its own fire (ω·E/4).
    float alb = vKind == 1 ? mix(0.22, 0.75, uSteam.x) : 0.8;
    float f = vKind == 1 ? (1.0 - exp(-vA * exp(-r2 * 2.2) * (0.5 + nz))) * soft : exp(-r2 * 2.2) * (0.6 + 0.5 * nz) * vA * soft;
    col = vec4((amb + vE * 0.25) * alb * f, f);
  }
  if (r2 > 1.0 || (col.r + col.g + col.b + col.a) < 1e-4) discard;
  outColor = col;
  writeDepth();
}`;
  // Note: one fullscreen pass for the camera's compartment: HAZ-SIM's well-mixed smoke (uniform mean extinction), water-mist haze, fire light scattered by both and fire light on the surfaces of the fire's room.
  const HAZE_FS = `
#include COMMON
#include NOISE
uniform sampler2D uSceneDepth;
uniform sampler2D uSceneColor;
uniform vec4 uHaze;     // x smoke extinction (1/m), y steam 0..1, z mist extinction (1/m), w max distance (m)
uniform vec4 uLayer;    // x floor rho at the camera, y room height (m), z time, w glow count
uniform vec4 uGlow[4];  // xyz fire light centroid (world), w k·Φv/4π (engine irradiance × m²)
uniform vec4 uGlowC[4]; // xyz fire light colour (Y = 1), w squared source radius (m²)
uniform vec4 uGlowRoom[4]; // fire's room: x s centre, y half length, z y centre, w half width (m)
uniform vec4 uGlowRH[4];   // x floor rho, y room height (m)
uniform vec4 uIntL;     // x, y: interior light at the camera room, a + b·(n·up) (engine irradiance, luminance)
uniform vec4 uStrat;    // SMOKE-LAYER: x upper, y lower extinction (1/m), z interface height (m above the floor), w 1 = layered
in vec2 vUv;
out vec4 outColor;
float opsfx_h(vec3 p) { return uLayer.x - length(p.xz); }
void main() {
  float dz = textureLod(uSceneDepth, vUv, 0.0).r;
  vec3 scene = textureLod(uSceneColor, vUv, 0.0).rgb;
  vec3 ray = viewRay(vUv);
  float vz = depthToViewZ(dz);
  vec3 rel = ray * min(vz, 1e5);
  vec3 dpx = dFdx(rel), dpy = dFdy(rel);
  float rl = length(ray);
  vec3 dir = ray / rl;
  float d = min(vz * rl, uHaze.w);
  bool surf = vz * rl < uHaze.w;
  vec3 amb = uAmbientSky.rgb * 0.9 + uAmbientGround.rgb * 0.5 + uLamp.rgb * uLamp.w * 0.35 + uLightColor.rgb * 0.08 * uDay.z;
  vec3 smokeCol = amb * mix(0.22, 0.75, uHaze.y);
  vec3 mistCol = amb * 0.85;
  float albS = mix(0.22, 0.75, uHaze.y);
  float T = 1.0;
  vec3 L = vec3(0.0);
  float ds = d / float(OPSFX_STEPS);
  float jit = hash12(gl_FragCoord.xy + fract(uLayer.z) * 17.0);
  int ng = int(uLayer.w + 0.5);
  // Note: SHADER-FIX: glow loops run to a uniform bound (no constant inner loop in the raymarch for FXC to unroll).
  int ng4 = min(ng, 4);
  for (int i = LOOP_ZERO; i < OPSFX_STEPS; i++) {
    float s = (float(i) + jit) * ds;
    vec3 p = uCamPos.xyz + dir * s;
    float nz = 0.7 + 0.6 * vnoise3(p * 0.21 + vec3(0.0, uLayer.z * 0.05, uLayer.z * 0.03));
    float sigS = uHaze.x * nz;
    if (uStrat.w > 0.5) {
      // Note: SMOKE-LAYER: exact share of this step above the interface (heights linear along the step); the interface ripples by a few cm with the gas motion.
      float h0 = opsfx_h(uCamPos.xyz + dir * (float(i) * ds)), h1 = opsfx_h(uCamPos.xyz + dir * (float(i + 1) * ds));
      float zr = uStrat.z + 0.05 * min(1.0, uStrat.z) * (2.0 * vnoise3(vec3(p.x * 0.35, uLayer.z * 0.12, p.z * 0.35)) - 1.0);
      float fu = abs(h1 - h0) > 1e-4 ? clamp((max(h0, h1) - zr) / abs(h1 - h0), 0.0, 1.0) : step(zr, h0);
      sigS = mix(uStrat.y, uStrat.x, fu) * nz;
    }
    float sigM = uHaze.z;
    float sig = sigS + sigM + 1e-6;
    vec3 E = vec3(0.0);
    for (int k = LOOP_ZERO; k < ng4; k++) {
      vec3 q = p - uGlow[k].xyz;
      E += uGlowC[k].rgb * (uGlow[k].w / max(dot(q, q), uGlowC[k].w));
    }
    // Note: isotropic single scattering of the fire's point-source light: radiance ω·E/4 in engine units.
    vec3 cs = (smokeCol * sigS + mistCol * sigM + E * 0.25 * (albS * sigS + 0.85 * sigM)) / sig;
    float a = 1.0 - exp(-sig * ds);
    L += T * a * cs;
    T *= 1.0 - a;
  }
  vec3 add = vec3(0.0);
  if (surf && ng > 0) {
    vec3 n = normalize(cross(dpx, dpy));
    if (dot(n, dir) > 0.0) n = -n;
    vec3 wp = uCamPos.xyz + rel;
    float rho = length(wp.xz);
    float sw = atan(wp.z, wp.x) * ${f4(R)};
    float nu = max(dot(n, -vec3(wp.x, 0.0, wp.z) / max(rho, 1e-3)), 0.0);
    // Note: albedo estimate: scene radiance over the light the renderer put there (ambient + the room's interior light).
    float eLoc = luminance(amb) + uIntL.x + uIntL.y * nu;
    float alb = clamp(luminance(scene) / max(eLoc, 1e-3), 0.0, 1.0);
    for (int k = LOOP_ZERO; k < ng4; k++) {
      // Note: fire light reaches only surfaces of the fire's own room (walls occlude; no shadow map for fire light).
      vec4 rb = uGlowRoom[k];
      float dsr = sw - rb.x; dsr -= ${f4(TAU * R)} * floor(dsr / ${f4(TAU * R)} + 0.5);
      float hh = uGlowRH[k].x - rho;
      if (abs(dsr) > rb.y + 0.35 || abs(wp.y - rb.z) > rb.w + 0.35 || hh < -0.35 || hh > uGlowRH[k].y + 0.35) continue;
      vec3 q = uGlow[k].xyz - wp;
      float dd = max(dot(q, q), uGlowC[k].w);
      float lam = max(dot(n, q * inversesqrt(dd)), 0.0);
      add += alb * uGlowC[k].rgb * (uGlow[k].w * lam / dd);
    }
  }
  outColor = vec4(L + add * T, 1.0 - T);
}`;
  // Note: the player's own mask seen from inside: a dark visor edge and faint breath condensation (no text, no alert).
  const MASK_FS = `
#include COMMON
uniform vec4 uMask;     // x kind (1 PBA full-face visor, 2 FFR hood), y breath 0..1, z aspect, w strength
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  c.x *= uMask.z / 1.7778;
  bool hood = uMask.x > 1.5;
  vec2 ab = hood ? vec2(0.98, 0.92) : vec2(1.12, 1.04);
  vec2 q = abs(c) / ab;
  float e = pow(pow(q.x, 4.0) + pow(q.y, 3.2), 0.25);
  float frame = smoothstep(0.86, 1.06, e) * uMask.w;
  float fog = uMask.y * smoothstep(0.55, 1.0, e) * smoothstep(0.2, -0.9, c.y) * 0.22;
  vec3 fogCol = vec3(0.55, 0.58, 0.6) * (uAmbientSky.rgb * 2.0 + uLamp.rgb * uLamp.w * 0.4 + 0.02);
  float a = 1.0 - (1.0 - frame) * (1.0 - fog);
  outColor = vec4(fogCol * fog * (1.0 - frame), a);
}`;

  let pProg = null, hProg = null, mProg = null, emptyVao = null;
  function buildPrograms() {
    const q = H.Q.name;
    const steps = q === 'low' ? 6 : q === 'medium' ? 10 : q === 'high' ? 12 : 16;
    // Note: SHADER-FIX: submitted after the first frame (H.gl.lateProgram); draws wait for .ready and never block a frame.
    pProg = H.gl.lateProgram('opsfx-particles', PART_VS, PART_FS);
    hProg = H.gl.lateProgram('opsfx-haze', '#include FULLSCREEN_VS', HAZE_FS, { OPSFX_STEPS: steps });
    mProg = H.gl.lateProgram('opsfx-mask', '#include FULLSCREEN_VS', MASK_FS);
    if (!emptyVao) emptyVao = H.gl.vao(() => {});
  }

  // ================================================================ rooms (ring wings) for mist zones and smoke ceilings
  let ROOMS = null;
  function rooms() {
    if (ROOMS) return ROOMS;
    ROOMS = [];
    const W = (H.ring && H.ring.wings) || {}, D = (H.ring && H.ring.deck) || {};
    const FR = C.HOME_CORE ? C.HOME_CORE.floorRho : R + 10.5;
    for (const key of Object.keys(W)) {
      const w = W[key];
      if (!w || !w.rooms) continue;
      const base = w.deck ? R : FR;
      const hWing = w.deck && D[key] && D[key].h ? D[key].h : 3.0;
      for (const r of w.rooms) {
        if (!r || !Number.isFinite(r.s0) || !Number.isFinite(r.y1)) continue;
        const inw = r.inw || 1, yH = r.y1 - 1.5 * inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), yF = yH + inw * depth;
        ROOMS.push({ wing: key, label: r.label || '', band: r.band || '', base, s0: r.s0, s1: r.s1, y0: Math.min(yH, yF), y1: Math.max(yH, yF), h: Number.isFinite(r.h) && r.h > 1.5 ? r.h : w.deck && r.band === 'b' ? hWing - 0.6 : Math.min(hWing, w.deck ? 11 : 3.0) });
        // HACK: 30-ring exports no room heights; a deck building's back hall ceiling sits ~0.6 m under the building height (machine halls 10.4 m in 11 m).
      }
    }
    return ROOMS;
  }
  function roomAt(p) {
    const rho = Math.hypot(p[0], p[2]);
    if (rho < R - 60 || rho > R + 20) return null;
    const s = wrapS(Math.atan2(p[2], p[0]) * R);
    for (const r of rooms()) {
      if (p[1] < r.y0 || p[1] > r.y1) continue;
      if (rho > r.base + 0.5 || rho < r.base - r.h - 0.5) continue;
      const a = wrapD(s - r.s0), b = wrapD(r.s1 - s);
      if (a >= 0 && b >= 0) return r;
    }
    return null;
  }

  // ================================================================ mist zones (fixed water-mist systems)
  const MIST_RE = /MACHINE HALL|DATA HALL|GALLEY/;
  function buildZones() {
    S.zones = [];
    const F = FIRE();
    const list = F && typeof F.mistZones === 'function' ? call('fire.mistZones', () => F.mistZones(), null) : null;
    const rs = rooms();
    const fromRoom = (id, r, compartment, nozzles) => {
      const zc = { id, compartment: compartment || null, label: r ? r.label : id, base: r ? r.base : R, s0: r ? r.s0 : 0, s1: r ? r.s1 : 0, y0: r ? r.y0 : 0, y1: r ? r.y1 : 0, h: r ? r.h : 3, nozzles: [], centre: null, active: 0, room: r };
      if (Array.isArray(nozzles) && nozzles.length) zc.nozzles = nozzles.slice(0, 16).map((p) => [p[0], p[1], p[2]]);
      else if (r) {
        const len = wrapD(r.s1 - r.s0), wid = r.y1 - r.y0;
        const ns = clamp(Math.round(len / 4), 1, 16), ny = clamp(Math.round(wid / 4), 1, 6);
        // Note: nozzles hang 0.3 m below the real ceiling (physics ceiling above the floor), else below the room height.
        let hSum = 0;
        for (let i = 0; i < ns; i++) for (let j = 0; j < ny; j++) {
          const s = r.s0 + (len * (i + 0.5)) / ns, y = r.y0 + (wid * (j + 0.5)) / ny;
          const gnd = call('phys.groundBelow', () => H.phys.groundBelow(H.geo.cyl(s / R, y, r.base - 1.0)), null);
          const ceil = gnd && Number.isFinite(gnd.ceilingRho) && gnd.ceilingRho < r.base - 1.5 && gnd.ceilingRho > r.base - r.h - 1 ? gnd.ceilingRho : r.base - r.h;
          hSum += r.base - ceil;
          zc.nozzles.push(H.geo.cyl(s / R, y, ceil + 0.3));
        }
        zc.h = hSum / (ns * ny);
      }
      if (zc.nozzles.length) { const c = [0, 0, 0]; for (const p of zc.nozzles) v3.add(c, c, p); zc.centre = v3.scale(c, c, 1 / zc.nozzles.length); }
      return zc;
    };
    // Note: HAZ-SIM fire zones (fire.zones()): rect {s0, s1, y0, y1, r0, r1} per compartment; nozzles go into the ring rooms inside a mist zone (machine hall proper, galley, data hall), else a grid over the zone.
    const hz = !list && F && typeof F.zones === 'function' ? call('fire.zones', () => F.zones(), null) : null;
    if (Array.isArray(hz) && hz.length) {
      for (const z of hz) {
        if (!z || !z.mist || !z.rect || !z.compartment) continue;
        const q = z.rect, floor = q.r1 - 1, h = Math.max(2.5, q.r1 - q.r0 - 1.5);
        const inside = (r) => { const sc = wrapS((r.s0 + r.s1) / 2), yc = (r.y0 + r.y1) / 2; return yc > q.y0 && yc < q.y1 && Math.abs(r.base - floor) < 1.5 && wrapD(sc - q.s0) >= 0 && wrapD(q.s1 - sc) >= 0; };
        let cand = rs.filter(inside);
        const pref = cand.filter((r) => (/^mh\d$/.test(r.wing) && r.band === 'b') || MIST_RE.test(r.label));
        if (pref.length) cand = pref;
        const own = { wing: null, label: z.label || z.key, band: '', base: floor, s0: q.s0, s1: q.s1, y0: q.y0, y1: q.y1, h };
        const rr = cand.length ? cand : [own];
        rr.forEach((r, i) => {
          const zc = fromRoom(z.compartment + '#' + i, r, z.compartment, null);
          zc.room = own;
          if (zc.nozzles.length) S.zones.push(zc);
        });
      }
    } else if (Array.isArray(list) && list.length) {
      // Note: HAZ-SIM mistZones() carry the nozzle rows; the compartment's fire-zone rect (fire.zones()) bounds the camera test and gives the floor.
      const zr = {};
      for (const q of (F && typeof F.zones === 'function' ? call('fire.zones', () => F.zones(), []) : []) || []) if (q && q.compartment && q.rect) zr[q.compartment] = q.rect;
      for (const z of list) {
        if (!z || !z.id) continue;
        const q = zr[z.compartment] || null;
        const own = q ? { wing: z.wing || null, label: z.label || z.id, band: '', base: q.r1 - 1, s0: q.s0, s1: q.s1, y0: q.y0, y1: q.y1, h: Math.max(2.5, q.r1 - q.r0 - 1.5) } : null;
        const r = (z.wing ? rs.find((w) => w.wing === z.wing && w.band === 'b') : null) || (z.room ? rs.find((w) => w.label === z.room) : null) || own;
        const zc = fromRoom(z.id, r, z.compartment, z.nozzles);
        // Note: nozzles are kept 0.3 m below the ring room's own ceiling (the machine-hall rows came 0.25 m above its 10.4 m ceiling).
        if (r && r !== own && Number.isFinite(r.h)) for (const p of zc.nozzles) { const rho = Math.hypot(p[0], p[2]), lim = r.base - r.h + 0.3; if (rho < lim) { const k = lim / rho; p[0] *= k; p[2] *= k; } }
        if (own) zc.room = own;
        const base = own ? own.base : r ? r.base : R;
        if (zc.nozzles.length) { let hs = 0; for (const p of zc.nozzles) hs += base - Math.hypot(p[0], p[2]); zc.h = clamp(hs / zc.nozzles.length, 2, 30); }
        if (zc.nozzles.length) S.zones.push(zc);
      }
    } else {
      // Note: without HAZ-SIM zone data the nozzle runs follow the research list (machine halls, data halls, galleys); ids are 'mist.<wing>.<k>'.
      let k = 0;
      for (const r of rs) {
        // Note: in the machine-hall wings only the hall proper (back band) carries mist; control room, workshop and sound lock do not.
        const hall = /^mh\d$/.test(r.wing) && r.band === 'b';
        if (!hall && !MIST_RE.test(r.label)) continue;
        const zc = fromRoom('mist.' + r.wing + '.' + k++, r, null, null);
        if (zc.nozzles.length) S.zones.push(zc);
      }
    }
  }
  let mistItems = [];
  function buildMistGeometry() {
    for (const it of mistItems) call('mist.remove', () => it.remove());
    mistItems = [];
    if (!S.zones.length) return;
    const mb = new H.MeshBuilder(4096);
    mb.setZone(C.ZONE_RING);
    for (const z of S.zones) {
      // Note: one pipe per nozzle row along the room, drop nipple and a small open-frame head per nozzle.
      const rows = new Map();
      for (const p of z.nozzles) { const y = Math.round(p[1] * 10) / 10; if (!rows.has(y)) rows.set(y, []); rows.get(y).push(p); }
      for (const pts of rows.values()) {
        pts.sort((a, b) => Math.atan2(a[2], a[0]) - Math.atan2(b[2], b[0]));
        mb.setColor(0xb03a2e, 0.45).setMat(0.3, 0, 0);
        const a = pts[0], b = pts[pts.length - 1];
        const upA = H.geo.up(a);
        const ext = (p, sgn) => { const t = H.geo.tangent(p); return v3.add([0, 0, 0], v3.add([0, 0, 0], p, v3.scale([0, 0, 0], t, sgn * 1.2)), v3.scale([0, 0, 0], upA, 0.12)); };
        const path = [ext(a, -1)];
        for (const p of pts) path.push(v3.add([0, 0, 0], p, v3.scale([0, 0, 0], H.geo.up(p), 0.12)));
        path.push(ext(b, 1));
        if (path.length >= 2) mb.tube(path, 0.035, 8, { upHint: upA });
        for (const p of pts) {
          const up = H.geo.up(p);
          mb.setColor(0x9aa1a7, 0.4).setMat(0.8, 0, 0);
          mb.pushTransform(H.geo.basis(p, 0));
          mb.cylinder(0.012, 0.12, 6, { y0: 0 });
          mb.setColor(0x6d747a, 0.35).setMat(0.9, 0, 0);
          mb.cylinder(0.03, 0.035, 8, { y0: -0.035, rTop: 0.018 });
          mb.popTransform();
          void up;
        }
      }
    }
    if (mb.vertexCount) { const it = H.render.addStatic({ mesh: mb.upload(), castShadow: false, maxDist: 90 }); if (it) mistItems.push(it); }
  }
  function camInZone(z, p) {
    if (!z.room) return false;
    const r = z.room, rho = Math.hypot(p[0], p[2]);
    if (p[1] < r.y0 || p[1] > r.y1 || rho > r.base + 0.5 || rho < r.base - r.h - 0.5) return false;
    const s = wrapS(Math.atan2(p[2], p[0]) * R);
    return wrapD(s - r.s0) >= 0 && wrapD(r.s1 - s) >= 0;
  }

  // ================================================================ fire stations
  let stationItems = [], stationObstZones = new Set();
  const GROUPS = 8;
  // Note: V-037 the station cabinet stands KIT_H tall (was 1.98 m) so a plate on a neighbouring cabinet is seen over it from 3 m along the row; the model is drawn at 1.98 m and scaled by KIT_SY in y.
  const KIT_H = 1.45, KIT_SY = KIT_H / 1.98, KIT_BOX = { hw: 0.26, hd: 0.46, cx: 0.05, h: KIT_H };
  function readStations() {
    const T = STN();
    const list = T && typeof T.list === 'function' ? call('stations.list', () => T.list(), []) : [];
    return Array.isArray(list) ? list : [];
  }
  function stockOf(row) {
    const m = row.masks || {};
    // Note: patch kits as the model stocks them (station rows `patchKits`); the spill locker shows its spill kits.
    const kit = row.kind === 'spill' ? Math.max(0, row.spillKits | 0) : Math.max(0, row.patchKits | 0);
    return { pba: Math.max(0, m.pba | 0), ffr: Math.max(0, m.ffr | 0), ext: Math.max(0, row.extinguishers | 0), kit };
  }
  function stationFrame(row) {
    const p = row.pos;
    if (!Array.isArray(p) || !Number.isFinite(p[0])) return null;
    const zone = H.zone.at(p);
    const up = H.geo.up(p);
    const probe = v3.add([0, 0, 0], p, v3.scale([0, 0, 0], up, 1.0));
    const g = H.phys.groundBelow(probe);
    const rho = Math.hypot(p[0], p[2]);
    const base = g && Math.abs(g.rho - rho) < 2.5 ? g.rho : rho;
    let th = Math.atan2(p[2], p[0]), y = p[1];
    let yaw = Number.isFinite(row.yaw) ? row.yaw : (p[1] > 0 ? -Math.PI / 2 : Math.PI / 2);
    const moved = Number.isFinite(row.yaw) ? null : besideDoor(zone, th, y, base);
    if (moved) { th = moved.th; y = moved.y; yaw = moved.yaw; }
    const pos = H.geo.cyl(th, y, base);
    const m = H.geo.basis(pos, yaw);
    const loc = (x, y, z) => H.m4.transformPoint([0, 0, 0], m, [x, y * KIT_SY, z]);
    const k = zone === 'ring' ? Math.floor(((th + TAU) % TAU) / (TAU / 6)) % 6 : zone === 'garden' ? 6 : 7;
    return {
      id: row.id, kind: row.kind === 'spill' ? 'spill' : 'fire', pos, yaw, zone, base, group: k, m, moved: !!moved, modelPos: p.slice(),
      front: H.geo.dirAt(pos, yaw, [0, 0, 0]), up: H.geo.up(pos),
      centre: loc(0.1, 1.1, 0),
      slots: { ext: loc(0.24, 0.72, 0.2), pba: loc(0.24, 1.42, -0.2), ffr: loc(0.24, 1.08, -0.2), kit: loc(0.24, 0.5, -0.2) },
      stock: stockOf(row),
    };
  }
  // HACK: fallback for station rows without `yaw` that stand ≤ 2.5 m from a door: the cabinet is drawn beside the door, back to the door wall or a vestibule side wall (≤ 2 m from the model position, inside the 3 m take reach); HAZ-SIM rows with `yaw` are used unchanged.
  const placeLog = [];
  function besideDoor(zone, th, y, base) {
    if (zone !== 'ring' && zone !== 'garden') return null;
    const zR = zone === 'garden' ? C.GARDEN_RHO0 : R, L = TAU * zR;
    const wd = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
    const s = th * zR;
    let best = null, bd = 2.5;
    for (const d of H.phys.doors || []) {
      if (d.zone !== zone) continue;
      const r0 = d.rho0 === undefined ? (zone === 'ring' ? R : null) : d.rho0;
      if (r0 !== null && Math.abs(r0 - base) > 1.5) continue;
      const dd = Math.hypot(wd(d.s - s), d.y - y);
      if (dd < bd) { bd = dd; best = d; }
    }
    if (!best) return null;
    const d = best, off = d.width / 2 + 0.66, back = d.thickness / 2 + 0.3;
    const cands = [];
    // Note: first choice beside the door against the door wall facing in; then against a vestibule side wall 2.6 m in, facing across (an entry vestibule is ~3.6 m wide).
    if (d.axis === 's') {
      const inw = y >= d.y ? 1 : -1;
      for (const sg of [1, -1]) cands.push({ s: d.s + sg * off, y: d.y + inw * back, yaw: inw > 0 ? Math.PI / 2 : -Math.PI / 2 });
      for (const k of [1.47, 1.3]) for (const sg of [1, -1]) cands.push({ s: d.s + sg * k, y: d.y + inw * 2.6, yaw: sg > 0 ? Math.PI : 0 });
    } else {
      const inw = wd(s - d.s) >= 0 ? 1 : -1;
      for (const sg of [1, -1]) cands.push({ s: d.s + inw * back, y: d.y + sg * off, yaw: inw > 0 ? 0 : Math.PI });
      for (const k of [1.47, 1.3]) for (const sg of [1, -1]) cands.push({ s: d.s + inw * 2.6, y: d.y + sg * k, yaw: sg > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
    // Note: the first side whose footprint and 0.8 m front access have floor at this level and no collider wins.
    const obs = (c) => (H.phys.obstaclesNear(zone, c.s, c.y, 3) || []).filter((o) => o.tag !== 'ops-fx-station' && (o.rho0 === undefined || Math.abs(o.rho0 - base) < 1.2) && !(o.hMax < 0.45));
    const inside = (o, ps, py, m) => {
      const ds = wd(ps - o.s), dy = py - o.y;
      if (o.type === 'circle') return Math.hypot(ds, dy) < o.r + m;
      const ca = Math.cos(o.angle || 0), sa = Math.sin(o.angle || 0);
      return Math.abs(ds * ca + dy * sa) < o.hw + m && Math.abs(-ds * sa + dy * ca) < o.hd + m;
    };
    for (const c of cands) {
      const fs = Math.cos(c.yaw), fy = Math.sin(c.yaw), ws = -fy, wy = fs;
      const pts = [];
      for (const [a, b, m] of [[0, 0, 0.05], [0.24, 0.44, 0.03], [0.24, -0.44, 0.03], [-0.2, 0.44, 0.03], [-0.2, -0.44, 0.03], [0.8, 0, 0.3], [0.8, 0.4, 0.3], [0.8, -0.4, 0.3]]) pts.push([c.s + fs * a + ws * b, c.y + fy * a + wy * b, m]);
      const bad = pts.findIndex(([ps, py]) => { const gnd = H.phys.groundBelow(H.geo.cyl(ps / zR, py, base - 1.0)); return !(gnd && Math.abs(gnd.rho - base) < 0.3); });
      if (bad >= 0) { placeLog.push([d.id, c.s, c.y, 'floor', bad]); continue; }
      const list = obs(c);
      const hit = list.find((o) => pts.some(([ps, py, m]) => inside(o, ps, py, m)));
      if (!hit) return { th: c.s / zR, y: c.y, yaw: c.yaw };
      placeLog.push([d.id, c.s, c.y, 'collider', hit.type, hit.s, hit.y, hit.hw, hit.hd, hit.angle, hit.tag]);
    }
    return null;
  }
  // Note: free-standing red station (local +X front, +Y up, +Z width): plinth, cabinet, beacon strip, white label band, extinguisher bay left, masks right, patch kit low (only when stocked).
  function stationMesh(mb, st) {
    const RB = H.props && H.props.roundedBox ? (c, size, r) => H.props.roundedBox(mb, c, null, size, r, null, null, 1) : (c, size) => mb.box(c, size.map((x) => x / 2));
    const col = (hex, rough, metal = 0, em = 0) => mb.setColor(hex, rough).setMat(metal, em, 0);
    mb.pushTransform(st.m);
    mb.pushTransform(H.m4.fromScale(H.m4.create(), 1, KIT_SY, 1));
    const body = st.kind === 'spill' ? 0xd8a300 : 0xc3241c;
    col(0x3a3f44, 0.6); mb.box([-0.02, 0.06, 0], [0.18, 0.06, 0.44]);
    col(body, 0.45, 0.1); RB([-0.03, 1.04, 0], [0.32, 1.84, 0.88], 0.025);
    col(0x24272b, 0.7); mb.box([0.135, 1.02, 0], [0.004, 0.72, 0.39]);
    col(body, 0.45, 0.1);
    mb.box([0.15, 0.29, 0], [0.02, 0.02, 0.42]); mb.box([0.15, 1.75, 0], [0.02, 0.02, 0.42]); mb.box([0.15, 0.9, 0], [0.018, 0.012, 0.41]);
    mb.box([0.15, 1.02, 0.41], [0.02, 0.74, 0.012]); mb.box([0.15, 1.02, -0.41], [0.02, 0.74, 0.012]); mb.box([0.15, 1.02, 0.0], [0.016, 0.74, 0.01]);
    col(0xf1f1ee, 0.5); mb.box([0.132, 1.86, 0], [0.004, 0.06, 0.4]);
    col(0xff3b2a, 0.35, 0, 0.9); mb.box([0.14, 1.965, 0], [0.012, 0.012, 0.32]);
    // Note: extinguisher bracket and shelf.
    col(0x8f969c, 0.4, 0.8); mb.box([0.2, 0.44, 0.2], [0.07, 0.008, 0.1]); mb.box([0.145, 0.78, 0.2], [0.012, 0.02, 0.09]);
    const s = st.stock;
    if (s.ext > 0) {
      mb.pushTransform(H.m4.fromTranslation(H.m4.create(), [0.235, 0.448, 0.2]));
      col(0xd21f16, 0.3, 0.2); mb.cylinder(0.072, 0.5, 14, { y0: 0 });
      col(0x1d1f22, 0.5, 0.3); mb.cylinder(0.03, 0.08, 8, { y0: 0.5 });
      col(0x8f969c, 0.35, 0.9); mb.box([0.0, 0.6, 0.0], [0.05, 0.012, 0.015]);
      col(0x1d1f22, 0.6); mb.box([0.05, 0.3, -0.06], [0.012, 0.3, 0.012]);
      col(0xf1f1ee, 0.6); mb.cylinder(0.0735, 0.12, 14, { y0: 0.22, capTop: false, capBottom: false });
      mb.popTransform();
    }
    // Note: mask pouches: PBA (portable breathing apparatus) yellow, FFR (fire filter respirator) silver; one drawn per unit up to two.
    for (let i = 0; i < Math.min(2, s.pba); i++) { col(0xe8a800, 0.6); RB([0.2, 1.46 - i * 0.02, -0.2 + i * 0.12 - 0.06], [0.12, 0.24, 0.1], 0.02); }
    for (let i = 0; i < Math.min(2, s.ffr); i++) { col(0xb8bfc5, 0.35, 0.5); RB([0.2, 1.08 - i * 0.02, -0.2 + i * 0.12 - 0.06], [0.12, 0.26, 0.1], 0.02); }
    col(0x8f969c, 0.4, 0.8); mb.box([0.2, 0.93, -0.2], [0.07, 0.008, 0.19]); mb.box([0.2, 1.31, -0.2], [0.07, 0.008, 0.19]);
    if (st.kind === 'spill') {
      // Note: spill kits: yellow drums with absorbent and neutraliser, one drawn per kit up to two, in the bay where fire stations hold the extinguisher.
      for (let i = 0; i < Math.min(2, s.kit); i++) { col(0xe8c200, 0.55); mb.pushTransform(H.m4.fromTranslation(H.m4.create(), [0.2, 0.46, 0.28 - i * 0.16])); mb.cylinder(0.07, 0.34, 12, { y0: 0 }); col(0x1d1f22, 0.5); mb.cylinder(0.072, 0.03, 12, { y0: 0.34 }); mb.popTransform(); }
    } else if (s.kit > 0) { col(0x5c636a, 0.5, 0.2); RB([0.19, 0.5, -0.2], [0.14, 0.26, 0.34], 0.015); col(0xff7a1a, 0.4); mb.box([0.262, 0.5, -0.2], [0.003, 0.03, 0.17]); }
    mb.popTransform(); mb.popTransform();
  }
  let labelPanel = null, spillPanel = null;
  const drawLabelOf = (text, edge, ink) => (ctx, w, h) => {
    ctx.fillStyle = '#f1f1ee'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = edge; ctx.fillRect(0, 0, 10, h); ctx.fillRect(w - 10, 0, 10, h);
    ctx.fillStyle = ink; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.font = `700 22px ${(H.panel && H.panel.STYLE && H.panel.STYLE.sans) || 'sans-serif'}`;
    ctx.fillText(text, w / 2, h / 2 + 1);
  };
  function labelMesh(list) {
    const gl = H.gl.ctx, data = [];
    let c = [0, 0, 0], n = 0;
    for (const st of list) {
      const m = st.m;
      const P = (x, y, z) => H.m4.transformPoint([0, 0, 0], m, [x, y * KIT_SY, z]);
      // Note: front face +X; width runs along local Z (right = −Z seen from the front).
      const bl = P(0.138, 1.822, 0.39), br = P(0.138, 1.822, -0.39), tr = P(0.138, 1.898, -0.39), tl = P(0.138, 1.898, 0.39);
      data.push(...bl, 0, 1, ...br, 1, 1, ...tr, 1, 0, ...bl, 0, 1, ...tr, 1, 0, ...tl, 0, 0);
      v3.add(c, c, st.pos); n++;
    }
    if (!n) return null;
    v3.scale(c, c, 1 / n);
    let r = 0;
    for (const st of list) r = Math.max(r, v3.dist(c, st.pos) + 2.5);
    const vbo = H.gl.buffer(new Float32Array(data));
    const vao = H.gl.vao((g) => {
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0);
      g.enableVertexAttribArray(6); g.vertexAttribPointer(6, 2, g.FLOAT, false, 20, 12);
    });
    return { vao, vbo, count: data.length / 5, indexType: 0, mode: gl.TRIANGLES, instanceCount: 0, bounds: { c, r } };
  }
  function buildStationGroup(k) {
    const prev = stationItems[k];
    if (prev) for (const it of prev) call('stations.remove', () => it.remove());
    stationItems[k] = [];
    const list = S.stations.filter((st) => st.group === k);
    if (!list.length) return;
    const mb = new H.MeshBuilder(8192);
    mb.setZone(k === 6 ? C.ZONE_GARDEN : k === 7 ? C.ZONE_SPOKE : C.ZONE_RING);
    for (const st of list) stationMesh(mb, st);
    if (mb.vertexCount) {
      const it = H.render.addStatic({ mesh: mb.upload(), castShadow: true, maxDist: 140 });
      if (it) stationItems[k].push(it);
    }
    for (const [kind, panel] of [['fire', labelPanel], ['spill', spillPanel]]) {
      if (!panel || !H.panel || !H.panel.program) continue;
      const lm = labelMesh(list.filter((st) => st.kind === kind)), zone = k === 6 ? C.ZONE_GARDEN : k === 7 ? C.ZONE_SPOKE : C.ZONE_RING;
      if (lm) {
        const it = H.render.addStatic({ mesh: lm, program: H.panel.program(), cull: false, castShadow: false, maxDist: 60,
          uniforms: (p) => { p.tex('uPanel', panel.texture, 0); p.set1f('uBright', 1.1); p.set1i('uZone', zone); } });
        if (it) stationItems[k].push(it);
      }
    }
  }
  function stationObstacles() {
    for (const z of stationObstZones) call('stations.obst', () => H.phys.removeObstacles(z, 'ops-fx-station'));
    stationObstZones.clear();
    const by = { ring: [], garden: [] };
    for (const st of S.stations) {
      if (st.zone !== 'ring' && st.zone !== 'garden') continue;
      const th = Math.atan2(st.pos[2], st.pos[0]);
      const s = (st.zone === 'ring' ? wrapS(th * R) : wrapS(th * C.GARDEN_RHO0)) + Math.cos(st.yaw) * 0.05;
      const o = { type: 'box', s, y: st.pos[1] + Math.sin(st.yaw) * 0.05, hw: KIT_BOX.hw, hd: KIT_BOX.hd, angle: st.yaw, hMax: KIT_BOX.h, tag: 'ops-fx-station' };
      if (st.zone === 'ring') o.rho0 = st.base;
      by[st.zone].push(o);
    }
    for (const z of ['ring', 'garden']) if (by[z].length) { H.phys.addObstacles(z, by[z]); stationObstZones.add(z); }
  }
  function sigOf(rows) { let s = ''; for (const r of rows) { const k = stockOf(r); s += r.id + ':' + k.pba + k.ffr + k.ext + k.kit + ';'; } return s; }
  // Note: full rebuild (positions and stock); stock-only changes rebuild just the affected sector groups.
  function rebuildStations() {
    const rows = readStations();
    S.stations = rows.map(stationFrame).filter(Boolean);
    S.stockSig = sigOf(rows);
    for (let k = 0; k < GROUPS; k++) buildStationGroup(k);
    stationObstacles();
  }
  function refreshStock() {
    const rows = readStations();
    const sig = sigOf(rows);
    if (sig === S.stockSig) return;
    if (rows.length !== S.stations.length) { rebuildStations(); return; }
    const dirty = new Set();
    for (let i = 0; i < rows.length; i++) {
      const st = S.stations.find((q) => q.id === rows[i].id);
      if (!st) { rebuildStations(); return; }
      const k = stockOf(rows[i]);
      if (k.pba !== st.stock.pba || k.ffr !== st.stock.ffr || k.ext !== st.stock.ext || k.kit !== st.stock.kit) { st.stock = k; dirty.add(st.group); }
    }
    S.stockSig = sig;
    for (const g of dirty) buildStationGroup(g);
  }

  // ================================================================ held extinguisher (first-person) and discharge
  let heldMesh = null, heldItem = null;
  const heldM = new Float32Array(16);
  // Note: HAZ-SIM carries items as counts in H.ops.player.carry; one extinguish() call discharges one whole unit.
  function isHolding() {
    const P = PLAYER();
    const c = P && P.carry;
    if (c && typeof c === 'object' && 'extinguisher' in c) return c.extinguisher > 0;
    const e = P && P.extinguisher;
    if (e && typeof e === 'object' && 'held' in e) return !!e.held;
    return S.held;
  }
  const modelCarries = () => { const P = PLAYER(); return !!(P && ((P.carry && typeof P.carry === 'object' && 'extinguisher' in P.carry) || (P.extinguisher && typeof P.extinguisher === 'object' && 'held' in P.extinguisher))); };
  function buildHeld() {
    const mb = new H.MeshBuilder(1024);
    mb.setZone(C.ZONE_RING);
    // Note: local +Y along the bottle, +Z toward the nozzle side.
    mb.setColor(0xd21f16, 0.3).setMat(0.2, 0, 0); mb.cylinder(0.055, 0.36, 12, { y0: -0.18 });
    mb.setColor(0x1d1f22, 0.5).setMat(0.3, 0, 0); mb.cylinder(0.022, 0.06, 8, { y0: 0.18 });
    mb.setColor(0x8f969c, 0.35).setMat(0.9, 0, 0); mb.box([0, 0.25, 0.02], [0.012, 0.01, 0.05]);
    mb.setColor(0x1d1f22, 0.6).setMat(0, 0, 0); mb.box([0, 0.2, 0.09], [0.012, 0.012, 0.07]);
    mb.setColor(0xf1f1ee, 0.6).setMat(0, 0, 0); mb.cylinder(0.0565, 0.09, 12, { y0: 0.0, capTop: false, capBottom: false });
    heldMesh = mb.upload();
    heldItem = H.render.addDynamic({ mesh: heldMesh, castShadow: false, cull: true, getModel: heldModel });
  }
  function heldModel() {
    if (!isHolding() || !H.camera || H.camera.mode !== 'walk') return null;
    const cam = H.camera, f = cam.forward, u = cam.up, r = cam.right;
    const spraying = S.spray && H.time.real < S.spray.until;
    const k = spraying ? 0.06 : 0;
    const o = [cam.pos[0] + r[0] * 0.26 - u[0] * (0.3 - k) + f[0] * (0.42 + k), cam.pos[1] + r[1] * 0.26 - u[1] * (0.3 - k) + f[1] * (0.42 + k), cam.pos[2] + r[2] * 0.26 - u[2] * (0.3 - k) + f[2] * (0.42 + k)];
    // Note: columns: X = right, Y = tilted up (bottle leans forward), Z = forward.
    const tilt = spraying ? 0.5 : 0.25;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const Y = [u[0] * ct + f[0] * st, u[1] * ct + f[1] * st, u[2] * ct + f[2] * st];
    const Z = [f[0] * ct - u[0] * st, f[1] * ct - u[1] * st, f[2] * ct - u[2] * st];
    heldM[0] = r[0]; heldM[1] = r[1]; heldM[2] = r[2]; heldM[3] = 0;
    heldM[4] = Y[0]; heldM[5] = Y[1]; heldM[6] = Y[2]; heldM[7] = 0;
    heldM[8] = Z[0]; heldM[9] = Z[1]; heldM[10] = Z[2]; heldM[11] = 0;
    heldM[12] = o[0]; heldM[13] = o[1]; heldM[14] = o[2]; heldM[15] = 1;
    return heldM;
  }

  // ================================================================ interactions
  const offer = { prompt: '', priority: 7 };
  let pick = null;
  const tmp = [0, 0, 0], aimP = [0, 0, 0];
  const SLOT_KEYS = ['ext', 'pba', 'ffr', 'kit'];
  function aimAt(eye, look, p, maxD, minCos) {
    tmp[0] = p[0] - eye[0]; tmp[1] = p[1] - eye[1]; tmp[2] = p[2] - eye[2];
    const d = Math.hypot(tmp[0], tmp[1], tmp[2]);
    if (d > maxD || d < 0.05) return -1;
    const cs = (tmp[0] * look[0] + tmp[1] * look[1] + tmp[2] * look[2]) / d;
    return cs >= minCos ? cs - d * 0.02 : -1;
  }
  const MASK_NAME = { pba: 'breathing mask (PBA)', ffr: 'filter respirator' };
  function interactTest(eye, look) {
    pick = null;
    // Note: aimed extinguisher use at a fire within reach wins over everything else.
    if (isHolding() && S.fires.length) {
      let best = -1;
      for (const fr of S.fires) {
        if (fr.stage === 'out') continue;
        aimP[0] = fr.pos[0] + fr.up[0] * 0.5; aimP[1] = fr.pos[1] + fr.up[1] * 0.5; aimP[2] = fr.pos[2] + fr.up[2] * 0.5;
        // Note: HAZ-SIM accepts a discharge from at most 4 m (eye to fire seat).
        if (v3.dist(eye, fr.pos) > 3.9) continue;
        const sc = aimAt(eye, look, aimP, 4.5, 0.86);
        if (sc > best) { best = sc; pick = { act: 'use', fire: fr }; }
      }
      if (pick) { offer.prompt = 'Use extinguisher'; offer.priority = 9; return offer; }
    }
    let bestSt = null, bd = 9;
    for (const st of S.stations) {
      const c = st.centre;
      const dx = c[0] - eye[0], dy = c[1] - eye[1], dz = c[2] - eye[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bd) { bd = d2; bestSt = st; }
    }
    const own = ownMask(look);
    if (!bestSt) return own;
    const st = bestSt;
    // Note: only from the front half-space (the open bay faces +X).
    if ((eye[0] - st.pos[0]) * st.front[0] + (eye[1] - st.pos[1]) * st.front[1] + (eye[2] - st.pos[2]) * st.front[2] < 0.05) return own;
    const mask = S.mask;
    let best = -1, which = null;
    for (const k of SLOT_KEYS) { const sc = aimAt(eye, look, st.slots[k], 2.3, 0.9); if (sc > best) { best = sc; which = k; } }
    if (!which) {
      if (mask.worn && aimAt(eye, look, st.centre, 2.3, 0.8) > -1) { pick = { act: 'remove', st }; offer.prompt = 'Take off ' + (MASK_NAME[mask.kind] || 'mask'); offer.priority = 6; return offer; }
      return ownMask(look);
    }
    offer.priority = 7;
    // Note: patch kits (HAZ-SIM stock, used by DMG's H.ops.damage.patch); the spill locker's kits have no use and are not offered.
    if (which === 'kit') {
      if (st.kind === 'spill') return null;
      if (st.stock.kit > 0) { pick = { act: 'take', st, what: 'patch_kit' }; offer.prompt = 'Take patch kit'; }
      else { pick = { act: 'none', st }; offer.prompt = 'Patch kit shelf · empty'; }
      return offer;
    }
    if (which === 'ext') {
      if (isHolding() || st.kind === 'spill') return null;
      if (st.stock.ext > 0) { pick = { act: 'take', st, what: 'extinguisher' }; offer.prompt = 'Take extinguisher'; }
      else { pick = { act: 'none', st }; offer.prompt = 'Extinguisher bracket · empty'; }
      return offer;
    }
    const n = st.stock[which];
    if (mask.worn && mask.kind === which) { pick = { act: 'remove', st }; offer.prompt = 'Take off ' + MASK_NAME[which]; offer.priority = 6; return offer; }
    if (n > 0) { pick = { act: 'take', st, what: which }; offer.prompt = (mask.worn ? 'Swap for ' : 'Take ') + MASK_NAME[which]; }
    else { pick = { act: 'none', st }; offer.prompt = (which === 'pba' ? 'Breathing mask' : 'Filter respirator') + ' pouch · empty'; }
    return offer;
  }
  // Note: the player's own mask: looking straight down at the chest pouch takes it off or puts the same mask back on (air left is kept by the model).
  function ownMask(look) {
    const m = S.mask;
    if (!m.kind && !m.worn) return null;
    const up = H.geo.up(H.player.pos);
    if (look[0] * up[0] + look[1] * up[1] + look[2] * up[2] > -0.88) return null;
    if (m.worn) { pick = { act: 'remove' }; offer.prompt = 'Take off ' + (MASK_NAME[m.kind] || 'mask'); }
    else if (m.remainingS > 0) { pick = { act: 'wear', kind: m.kind }; offer.prompt = 'Put on ' + (MASK_NAME[m.kind] || 'mask'); }
    else return null;
    offer.priority = 5;
    return offer;
  }
  function activate() {
    const p = pick;
    if (!p) return;
    const P = PLAYER(), T = STN(), F = FIRE();
    if (p.act === 'use') { useExtinguisher(p.fire); return; }
    if (p.act === 'remove') { if (P && typeof P.removeMask === 'function') call('player.removeMask', () => P.removeMask()); refreshMask(); return; }
    if (p.act === 'wear') { if (P && typeof P.wearMask === 'function') S.lastWear = call('player.wearMask', () => P.wearMask(p.kind)); refreshMask(); return; }
    if (p.act !== 'take') return;
    let ok = true;
    if (T && typeof T.take === 'function') { const r = call('stations.take', () => T.take(p.st.id, p.what, { pos: H.player.pos.slice() }), { ok: false }); S.lastTake = r; ok = !!(r && (r.ok === undefined || r.ok)); }
    if (!ok) { refreshStock(); return; }
    if (p.what === 'pba' || p.what === 'ffr') { if (P && typeof P.wearMask === 'function') S.lastWear = call('player.wearMask', () => P.wearMask(p.what)); }
    else if (p.what === 'extinguisher' && !modelCarries()) S.held = true;
    void F;
    refreshMask();
    refreshStock();
  }
  function useExtinguisher(fr) {
    const F = FIRE();
    if (!F || typeof F.extinguish !== 'function') return;
    const eye = H.player.eye([0, 0, 0]), dir = H.camera.forward.slice();
    const target = v3.add([0, 0, 0], fr.pos, v3.scale([0, 0, 0], fr.up, 0.4));
    const distM = v3.dist(eye, target);
    const r = call('fire.extinguish', () => F.extinguish(fr.id, 'extinguisher', { pos: eye, dir, distM, durationS: 10 }), { ok: false, reason: 'unavailable' });
    S.lastUse = { t: H.time.real, fire: fr.id, result: r };
    if (r && r.ok) {
      const dur = Number.isFinite(r.durationS) ? r.durationS : 6;
      const nozzle = v3.add([0, 0, 0], eye, v3.add([0, 0, 0], v3.scale([0, 0, 0], H.camera.right, 0.24), v3.add([0, 0, 0], v3.scale([0, 0, 0], H.camera.up, -0.12), v3.scale([0, 0, 0], dir, 0.55))));
      const aim = v3.normalize([0, 0, 0], v3.sub([0, 0, 0], target, nozzle));
      S.spray = { until: H.time.real + dur, pos: nozzle, dir: aim, range: Math.min(6, distM + 0.8) };
      if ((r.spent || r.empty || r.knockedKW !== undefined) && !modelCarries()) S.held = false;
    }
  }

  // ================================================================ fire physics for drawing (inputs are HAZ-SIM's rows; constants and sources in notes/ops-fire-real.md)
  // Note: χr radiative and χc convective fractions (HAZ-SIM uses 0.3 radiant / 0.7 convective), soot base/tip temperatures, soot spectral emissivity ∝ λ^−1.39.
  const FP = { chiR: 0.3, chiC: 0.7, Tb: 1400, Tt: 1150, alpha: 1.39 };
  // Note: unit anchor, not a gain: 30-ring lights deck-building floors with engine irradiance 1.22 (0.42 + 0.8), taken as 300 lx (EN 12464-1 industrial halls).
  const K_LUX = 1.22 / 300;
  // Note: blackbody table × soot emissivity: P = radiated power (W/m² at ε(1 µm) = 1), Kv = luminous exitance (lm/m²), rgb = linear sRGB chromaticity with Y = 1 (CIE 1931 fit, Wyman et al. 2013).
  const BB = (() => {
    const gs = (l, m, a, b) => { const t = (l - m) / (l < m ? a : b); return Math.exp(-0.5 * t * t); };
    const xb = (l) => 1.056 * gs(l, 599.8, 37.9, 31.0) + 0.362 * gs(l, 442.0, 16.0, 26.7) - 0.065 * gs(l, 501.1, 20.4, 26.2);
    const yb = (l) => 0.821 * gs(l, 568.8, 46.9, 40.5) + 0.286 * gs(l, 530.9, 16.3, 31.1);
    const zb = (l) => 1.217 * gs(l, 437.0, 11.8, 36.0) + 0.681 * gs(l, 459.0, 26.0, 13.8);
    const planck = (lnm, T) => { const l = lnm * 1e-9; return (Math.PI * 2 * 6.62607e-34 * 8.98755e16) / (l ** 5 * (Math.exp(1.438777e-2 / (l * T)) - 1)) * 1e-9 * (lnm / 1000) ** -FP.alpha; };
    const rows = [];
    for (let T = 1000; T <= 1600; T += 50) {
      let P = 0, X = 0, Y = 0, Z = 0;
      for (let l = 200; l < 40000; l += l < 1000 ? 2 : 20) P += planck(l, T) * (l < 1000 ? 2 : 20);
      for (let l = 360; l <= 830; l += 2) { const b = planck(l, T) * 2; X += b * xb(l); Y += b * yb(l); Z += b * zb(l); }
      rows.push({ T, P, Kv: 683 * Y, rgb: [Math.max(0, (3.2406 * X - 1.5372 * Y - 0.4986 * Z) / Y), Math.max(0, (-0.9689 * X + 1.8758 * Y + 0.0415 * Z) / Y), Math.max(0, (0.0557 * X - 0.204 * Y + 1.057 * Z) / Y)] });
    }
    return (T) => { const x = clamp((T - 1000) / 50, 0, rows.length - 1.001), i = Math.floor(x), u = x - i, a = rows[i], b = rows[i + 1]; return { P: a.P + (b.P - a.P) * u, Kv: a.Kv * Math.pow(b.Kv / a.Kv, u), rgb: [0, 1, 2].map((c) => a.rgb[c] + (b.rgb[c] - a.rgb[c]) * u) }; };
  })();
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const BB_B = BB(FP.Tb), BB_T = BB(FP.Tt), KV_RATIO = BB_T.Kv / BB_B.Kv;
  // Note: flame and plume numbers from the model row: burning area = heat release / HRRPUA, Heskestad L = 0.235 Q^2/5 − 1.02 D (capped at the ceiling), z0 = 0.083 Q^2/5 − 1.02 D, puffing 1.5/sqrt(D) Hz.
  function fireModel(f, ceil, nFlame) {
    const Q = Math.max(0, Number.isFinite(f.heatKW) ? f.heatKW : 0), qa = f.hrrpua > 0 ? f.hrrpua : 250;
    const A = Number.isFinite(f.fuelAreaM2) ? f.fuelAreaM2 : Q / qa;
    const D = Math.max(0.05, Math.sqrt((4 * A) / Math.PI));
    const flaming = (f.stage === 'flame' || f.stage === 'suppressed') && Q > 0;
    const Lfree = flaming ? Math.max(0, 0.235 * Math.pow(Q, 0.4) - 1.02 * D) : 0;
    const L = Math.min(Lfree, Math.max(0.2, ceil - 0.1));
    const m = { Q, D, L, Lfree, fp: 1.5 / Math.sqrt(D), lam: 0, z0: 0.083 * Math.pow(Q, 0.4) - 1.02 * D, Qc: FP.chiC * Q, soot: Math.max(0, f.sootKgS || 0), eps: 0, phiV: 0, glowW: 0, col: [1, 0.42, 0.05], zc: 0, lo: [0, 0, 0], hi: [0, 0, 0], tc: 0, tj: 0 };
    if (L > 0.02) {
      // Note: time-averaged emitting surface: radius D/2·sqrt(1 − z/1.5L), intermittency 1 below 0.5 L falling to 0 at 1.5 L; soot temperature Tb → Tt over the intermittent region.
      let sP = 0, sK = 0, sKz = 0, cr = 0, cg = 0, cb = 0;
      const n = 24, dz = (1.5 * L) / n;
      for (let j = 0; j < n; j++) {
        const z = (j + 0.5) * dz, r = 0.5 * D * Math.sqrt(Math.max(0, 1 - z / (1.5 * L))), I = clamp(1.5 - z / L, 0, 1), vT = clamp(z / L - 0.5, 0, 1);
        const bb = BB(FP.Tb + (FP.Tt - FP.Tb) * vT), dA = 2 * Math.PI * r * I * dz, kv = BB_B.Kv * Math.pow(KV_RATIO, vT);
        sP += bb.P * dA; sK += kv * dA; sKz += kv * dA * z; cr += kv * dA * bb.rgb[0]; cg += kv * dA * bb.rgb[1]; cb += kv * dA * bb.rgb[2];
      }
      // Note: grey-body scale ε so the flame radiates χr·Q (an optically thick flame is capped at ε = 1).
      m.eps = Math.min(1, (FP.chiR * Q * 1000) / Math.max(sP, 1e-6));
      m.phiV = m.eps * sK;
      m.glowW = (K_LUX * m.phiV) / (4 * Math.PI);
      m.col = [cr / sK, cg / sK, cb / sK];
      m.zc = sKz / sK;
      // Note: puff wavelength = continuous-flame velocity at mid height over the puffing frequency.
      m.lam = (6.84 * Math.sqrt(0.5 * L)) / m.fp;
      // Note: particle weight so the drawn flame's radiance-area integral equals k·Φv/4 (the radiant intensity of the same point source that lights the room).
      let ga = 0;
      const R0 = 0.5 * D;
      for (let i = 0; i < 16; i++) for (let k = 0; k < 16; k++) {
        const s1 = (i + 0.5) / 16, ph = (k + 0.5) / 16, z = L * (0.5 + s1) * ph * ph;
        const size = Math.max(0.5 * R0 * (1 - (0.4 * z) / (1.5 * L)), 0.03), a = smooth(0, 0.1, ph) * (1 - smooth(0.7, 1, ph));
        ga += Math.pow(KV_RATIO, clamp(z / L - 0.5, 0, 1)) * 1.5 * 1.1177 * size * size * a;
      }
      ga /= 256;
      const c = (K_LUX * m.phiV) / 4 / Math.max(1, nFlame) / Math.max(ga, 1e-9);
      m.lo = BB_B.rgb.map((v) => v * c);
      m.hi = BB_T.rgb.map((v) => v * c * KV_RATIO);
    }
    // Note: plume rise time from the flame tip (or 5 cm for a smoulder) to the ceiling, ceiling jet out to r = H at the plume's ceiling velocity.
    const zs = Math.max(L, 0.05), Hc = Math.max(ceil, zs + 0.2), q3 = Math.cbrt(Math.max(m.Qc, 0.01)), zz = (z) => Math.pow(Math.max(z - m.z0, 0.05), 4 / 3);
    m.zs = zs;
    m.tc = Math.max(0.01, (zz(Hc - 0.15) - zz(zs)) / ((4 / 3) * 1.076 * q3));
    m.tj = Hc / (1.076 * q3 * Math.pow(Math.max(Hc - m.z0, 0.05), -1 / 3));
    return m;
  }

  // ================================================================ model refresh (4 Hz, real time; draw hooks only read S)
  function refreshMask() {
    const P = PLAYER();
    const m = P && P.mask;
    S.mask.worn = !!(m && m.worn);
    S.mask.kind = m && m.kind ? m.kind : m && m.worn ? 'pba' : null;
    S.mask.remainingS = m && Number.isFinite(m.remainingS) ? m.remainingS : 0;
  }
  function smokeSigma(W, cid, cam) {
    // Note: HAZ-SIM's smoke(pos) is the visibility loss over an 8 m sight line incl. the plume near field in large volumes; extinction = −ln(1 − v)/8.
    if (typeof W.smoke !== 'function') return 0;
    let v = call('world.smoke', () => W.smoke(cam.slice()), 0);
    if (!(Number.isFinite(v) && v > 0) && cid) v = call('world.smoke', () => W.smoke(cid), 0);
    const sig = Number.isFinite(v) && v > 0 ? -Math.log(1 - Math.min(v, 0.995)) / 8 : 0;
    // Note: below 0.003/m (visibility beyond ~1 km) the haze pass is skipped entirely.
    return sig < 0.003 ? 0 : sig;
  }
  const ceilCache = new Map();
  function refresh() {
    const t0 = performance.now();
    const cam = H.camera && H.camera.pos ? H.camera.pos : H.player.pos;
    const A = OPS() && OPS().atmo;
    S.camComp = A && typeof A.compartmentAt === 'function' ? call('atmo.compartmentAt', () => A.compartmentAt(cam), null) : null;
    const W = WORLD();
    S.sigma = W ? smokeSigma(W, S.camComp, cam) : 0;
    // Note: SMOKE-LAYER: the camera's room carries a two-zone layer: upper and lower extinction σ = OD·ln 10 from HAZ-SIM's optical densities; it replaces the uniform haze there.
    S.strat = null;
    const lay = S.camComp && W && typeof W.smokeLayer === 'function' ? call('world.smokeLayer', () => W.smokeLayer(S.camComp), null) : null;
    if (lay && lay.layered && Number.isFinite(lay.floorRho) && Number.isFinite(lay.zi)) {
      const su = Math.max(0, lay.upperOD) * Math.LN10, sl = Math.max(0, lay.lowerOD) * Math.LN10;
      if (su >= 0.003 || sl >= 0.003) { S.strat = { su, sl, zi: lay.zi, floorRho: lay.floorRho, H: lay.ceilingH }; S.sigma = 0; }
    }
    const st = S.strat;
    S.stratU[0] = st ? st.su : 0; S.stratU[1] = st ? st.sl : 0; S.stratU[2] = st ? st.zi : 0; S.stratU[3] = st ? st.floorRho : 0;
    // Note: fires near the camera (any compartment: flames and smoke plumes are visible through open arches and glass).
    const F = FIRE();
    let rows = F && typeof F.list === 'function' ? call('fire.list', () => F.list(), []) : null;
    if (!rows && W && typeof W.fireAt === 'function') rows = call('world.fireAt', () => W.fireAt(null), []);
    const fires = [];
    let steamW = 0, steamN = 0;
    for (const f of rows || []) {
      if (!f || !Array.isArray(f.pos) || !Number.isFinite(f.pos[0])) continue;
      const stage = f.stage || 'flame';
      if (stage === 'out') continue;
      const d = v3.dist(cam, f.pos);
      // Note: no fixed draw range inside the fire's compartment; elsewhere fires count up to 600 m (seen through facades and glass; haze and fog attenuate them).
      if (d > 600 && f.compartment !== S.camComp) continue;
      const up = H.geo.up(f.pos), ax = H.geo.tangent(f.pos);
      const I = clamp(Number.isFinite(f.intensity) ? f.intensity : 0.5, 0, 1);
      const room = roomAt(f.pos);
      let ceil = ceilCache.get(f.id);
      if (ceil === undefined) {
        // Note: the smoke layer spreads under the real ceiling above the fire (physics ceiling), else the room height; cached per fire.
        const gnd = call('phys.groundBelow', () => H.phys.groundBelow(v3.add([0, 0, 0], f.pos, v3.scale([0, 0, 0], up, 1.0))), null);
        const rho = Math.hypot(f.pos[0], f.pos[2]);
        ceil = Number.isFinite(f.ceilingM) ? f.ceilingM : gnd && Number.isFinite(gnd.ceilingRho) && rho - gnd.ceilingRho > 1.5 && rho - gnd.ceilingRho < 60 ? rho - gnd.ceilingRho : room ? room.h : H.zone.at(f.pos) === 'garden' ? 40 : 30;
        ceilCache.set(f.id, ceil);
      }
      // Note: particle counts are LOD only (halved beyond 60 m); the physics normalisation keeps brightness and opacity independent of the count.
      const q = H.Q.particles || 0.5, lod = d > 60 ? 0.5 : 1;
      const nFlame = Math.round(110 * Math.max(q, 0.4) * lod), nSmoke = Math.round(220 * Math.max(q, 0.5) * lod);
      const m = fireModel(f, ceil, nFlame);
      fires.push({ id: f.id, pos: f.pos.slice(), up, ax, stage, intensity: I, ceil, comp: f.compartment || null, d, suppression: f.suppression || 'none', m, nFlame, nSmoke, room });
      if (f.compartment && f.compartment === S.camComp) { steamW += stage === 'suppressed' || f.suppression === 'mist' ? 1 : 0; steamN++; }
    }
    fires.sort((a, b) => a.d - b.d);
    S.fires = fires;
    S.steam = steamN ? steamW / steamN : S.steam * 0.9;
    // Note: up to four fire lights, strongest illuminance at the camera first; a fire counts while its light exceeds 1 lx at the camera (0.3 % of the 300 lx room light).
    S.nGlow = 0;
    const lit = fires.filter((f) => f.m.glowW > 0 && f.m.phiV / (4 * Math.PI * f.d * f.d) > 1).sort((a, b) => b.m.phiV / (b.d * b.d) - a.m.phiV / (a.d * a.d));
    for (const f of lit) {
      if (S.nGlow >= 4) break;
      const k = S.nGlow * 4, zc = f.m.zc, rm = f.room;
      S.glow[k] = f.pos[0] + f.up[0] * zc; S.glow[k + 1] = f.pos[1] + f.up[1] * zc; S.glow[k + 2] = f.pos[2] + f.up[2] * zc; S.glow[k + 3] = f.m.glowW;
      S.glowC[k] = f.m.col[0]; S.glowC[k + 1] = f.m.col[1]; S.glowC[k + 2] = f.m.col[2]; S.glowC[k + 3] = Math.max(0.25 * f.m.D * f.m.D, 0.04);
      const sc = rm ? rm.s0 + wrapD(rm.s1 - rm.s0) / 2 : 0;
      S.glowRoom[k] = rm ? wrapS(sc) : 0; S.glowRoom[k + 1] = rm ? Math.abs(wrapD(rm.s1 - rm.s0)) / 2 : 1e7; S.glowRoom[k + 2] = rm ? (rm.y0 + rm.y1) / 2 : 0; S.glowRoom[k + 3] = rm ? (rm.y1 - rm.y0) / 2 : 1e7;
      S.glowRH[k] = rm ? rm.base : Math.hypot(f.pos[0], f.pos[2]) + 1e5; S.glowRH[k + 1] = rm ? rm.h : 2e5;
      S.nGlow++;
    }
    // Note: fixed water mist.
    S.mistHaze = 0;
    const mistBy = new Map();
    for (const z of S.zones) {
      const key = z.compartment || z.id;
      if (!mistBy.has(key)) { const v = W && typeof W.mist === 'function' ? call('world.mist', () => W.mist(key), 0) : 0; mistBy.set(key, Number.isFinite(v) ? clamp(v, 0, 1) : 0); }
      z.active = mistBy.get(key);
      if (z.active > 0 && ((z.compartment && z.compartment === S.camComp) || camInZone(z, cam))) S.mistHaze = Math.max(S.mistHaze, 0.08 * z.active);
    }
    refreshMask();
    updateEmitters(cam);
    S.stats.refreshMs = performance.now() - t0;
  }
  function updateEmitters(cam) {
    if (!H.emitters) return;
    const live = new Set();
    for (const f of S.fires) {
      if (f.d > 80) continue;
      const key = 'fire:' + f.id;
      live.add(key);
      let e = S.emitters.get(key);
      if (!e) { e = H.emitters.add({ type: 'fire', pos: f.pos.slice(), radius: 30, gain: 0 }); S.emitters.set(key, e); }
      e.gain = f.stage === 'suppressed' ? 0.15 : f.stage === 'smoulder' ? 0.25 : 0.35 + 0.65 * f.intensity;
      e.radius = 18 + 40 * f.intensity;
    }
    for (const z of S.zones) {
      if (!(z.active > 0) || !z.centre || v3.dist(cam, z.centre) > 60) continue;
      const key = 'mist:' + z.id;
      live.add(key);
      let e = S.emitters.get(key);
      if (!e) { e = H.emitters.add({ type: 'mist', pos: z.centre.slice(), radius: 26, gain: 0 }); S.emitters.set(key, e); }
      e.gain = z.active;
    }
    if (S.spray && H.time.real < S.spray.until) {
      live.add('spray');
      let e = S.emitters.get('spray');
      if (!e) { e = H.emitters.add({ type: 'mist', pos: S.spray.pos.slice(), radius: 10, gain: 0.8 }); S.emitters.set('spray', e); }
      e.pos[0] = S.spray.pos[0]; e.pos[1] = S.spray.pos[1]; e.pos[2] = S.spray.pos[2];
    }
    for (const [k, e] of S.emitters) if (!live.has(k)) { H.emitters.remove(e); S.emitters.delete(k); }
  }
  // Note: breathing cadence for the mask sound and condensation: ~15/min at rest, up to ~40/min sprinting.
  function updateBreath(dt) {
    const sp = H.player && Number.isFinite(H.player.speed) ? H.player.speed : 0;
    const target = 0.25 + clamp(sp / 14, 0, 1) * 0.45;
    const b = S.breath;
    b.rate += (target - b.rate) * Math.min(1, dt * 0.3);
    b.phase = (b.phase + dt * b.rate) % 1;
    b.level = S.mask.worn ? Math.max(0, Math.sin(b.phase * TAU)) : 0;
  }

  // ================================================================ drawing
  function drawHaze(f) {
    if (!hProg || !(S.sigma > 0 || S.mistHaze > 0 || S.nGlow > 0 || S.strat)) return;
    if (!hProg.ready) { H.gl.lateWait(hProg, 'ops-fx smoke/mist haze'); return; }
    const gl = H.gl.ctx;
    const cam = f.camPos || H.camera.pos;
    const rho = Math.hypot(cam[0], cam[2]);
    const room = S.sigma > 0 || S.mistHaze > 0 || S.strat ? roomAt(cam) : null;
    const floorRho = S.strat ? S.strat.floorRho : room ? room.base : f.zone === 'ring' ? (rho > R + 1 ? (C.HOME_CORE ? C.HOME_CORE.floorRho : R + 10.5) : R) : f.zone === 'garden' ? rho + 1.7 : rho + 1.7;
    const layer = room ? room.h : f.zone === 'garden' ? 40 : 12;
    // Warning: the transparent pass keeps the depth test on; a fullscreen triangle would fail it everywhere but the sky.
    gl.disable(gl.DEPTH_TEST);
    hProg.use();
    hProg.set4f('uHaze', S.sigma, S.steam, S.mistHaze, room ? Math.max(20, 1.5 * Math.hypot(wrapD(room.s1 - room.s0), room.y1 - room.y0)) : 400);
    hProg.set4f('uLayer', floorRho, layer, H.time.real, S.nGlow);
    hProg.set4f('uStrat', S.stratU[0], S.stratU[1], S.stratU[2], S.strat ? 1 : 0);
    hProg.set4fv('uGlow', S.glow);
    hProg.set4fv('uGlowC', S.glowC);
    hProg.set4fv('uGlowRoom', S.glowRoom);
    hProg.set4fv('uGlowRH', S.glowRH);
    // HACK: mirrors 30-ring's interior light (deck buildings 0.42 + 0.8·nu, below deck 0.5 + 0.9·nu, luminance) for the albedo estimate of the lit room.
    const lr = S.nGlow ? S.glowRH[0] : 0, deckRoom = Math.abs(lr - R) < 0.5, lowRoom = lr > R + 5 && lr < R + 20;
    hProg.set4f('uIntL', deckRoom ? 0.39 : lowRoom ? 0.41 : 0, deckRoom ? 0.745 : lowRoom ? 0.73 : 0, 0, 0);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    H.render.countDraw(1, 1);
    S.stats.drawn++;
  }
  function drawBatch(kind, origin, I, up, ax, ceil, count, seed, range) {
    const gl = H.gl.ctx;
    pProg.set4f('uOrigin', origin[0], origin[1], origin[2], I);
    pProg.set4f('uUpK', up[0], up[1], up[2], kind);
    pProg.set4f('uAxis', ax[0], ax[1], ax[2], ceil);
    pProg.set4f('uParm', H.time.real, seed, range || 0, S.sigma);
    pProg.set4f('uStrat', S.stratU[0], S.stratU[1], S.stratU[2], S.stratU[3]);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    H.render.countDraw(2 * count, 1);
  }
  const nozBuf = new Float32Array(64);
  function drawParticles(f) {
    const spraying = S.spray && H.time.real < S.spray.until;
    const anyMist = S.zones.some((z) => z.active > 0 && z.centre && v3.dist(f.camPos || H.camera.pos, z.centre) < 70);
    if (!pProg || (!S.fires.length && !spraying && !anyMist)) return;
    if (!pProg.ready) { H.gl.lateWait(pProg, 'ops-fx flames/smoke/spray'); return; }
    const gl = H.gl.ctx, q = H.Q.particles || 0.5;
    pProg.use();
    pProg.set3f('uSteam', S.steam, 0, 0);
    gl.bindVertexArray(emptyVao);
    // Note: smoke first (alpha), then flames (additive) so flames read through their own smoke.
    for (const fr of S.fires) {
      const m = fr.m;
      if (!(m.soot > 0) || fr.nSmoke <= 0) continue;
      pProg.set3f('uSteam', fr.stage === 'suppressed' || fr.suppression === 'mist' ? 0.85 : S.steam, 0, 0);
      pProg.set4f('uF1', m.Qc, m.z0, m.zs, m.soot);
      pProg.set4f('uF2', m.tc, fr.nSmoke, m.tj, 0);
      pProg.set4f('uGlowOwn', m.col[0], m.col[1], m.col[2], m.glowW);
      drawBatch(1, fr.pos, 1, fr.up, fr.ax, fr.ceil, fr.nSmoke, 1000 + (fr.id ? H.hashStr(String(fr.id)) % 997 : 0), 0);
    }
    for (const fr of S.fires) {
      const m = fr.m;
      if (!(m.L > 0.02) || fr.nFlame <= 0) continue;
      pProg.set4f('uF0', m.L, m.D, m.fp, m.lam);
      pProg.set3f('uFlameLo', m.lo[0], m.lo[1], m.lo[2]);
      pProg.set3f('uFlameHi', m.hi[0], m.hi[1], m.hi[2]);
      drawBatch(0, fr.pos, 1, fr.up, fr.ax, fr.ceil, fr.nFlame, 7 + (fr.id ? H.hashStr(String(fr.id)) % 991 : 0), 0);
    }
    if (spraying) { const sp = S.spray; const up = H.geo.up(sp.pos); drawBatch(2, sp.pos, 1, up, sp.dir, 0, Math.round(120 * Math.max(q, 0.4)), 3, sp.range); }
    for (const z of S.zones) {
      if (!(z.active > 0) || !z.centre || v3.dist(f.camPos || H.camera.pos, z.centre) > 70) continue;
      // Note: spray only from the 16 nozzles nearest the camera (a machine hall carries more).
      const cp = f.camPos || H.camera.pos;
      const near = z.nozzles.length <= 16 ? z.nozzles : z.nozzles.slice().sort((a, b) => v3.dist(a, cp) - v3.dist(b, cp)).slice(0, 16);
      const n = near.length;
      nozBuf.fill(0);
      for (let i = 0; i < n; i++) { nozBuf[i * 4] = near[i][0]; nozBuf[i * 4 + 1] = near[i][1]; nozBuf[i * 4 + 2] = near[i][2]; }
      pProg.set4fv('uNoz', nozBuf);
      pProg.set1i('uNozN', n);
      drawBatch(3, z.centre, z.active, H.geo.up(z.centre), H.geo.tangent(z.centre), z.h, Math.round(n * 26 * Math.max(q, 0.4)), 11, 0);
    }
    gl.bindVertexArray(null);
  }
  function drawMask(f) {
    if (!mProg || !S.mask.worn || !H.camera || H.camera.mode !== 'walk') return;
    if (!mProg.ready) { H.gl.lateWait(mProg, 'ops-fx mask view'); return; }
    const gl = H.gl.ctx;
    gl.disable(gl.DEPTH_TEST);
    mProg.use();
    mProg.set4f('uMask', S.mask.kind === 'ffr' ? 2 : 1, S.breath.level, f.width / Math.max(1, f.height), 0.7);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    H.render.countDraw(1, 1);
  }

  // ================================================================ player condition mask (user request: no HUD, no text; strength follows the modelled physiology)
  // Note: a DOM layer above the canvas, after tonemapping, so auto-exposure cannot undo the fade and black is exact; it sits below pause (60) and the run-ended screen (70).
  const COND = { el: null, layers: null, v: { black: 0, tunnel: 0, toxic: 0, heat: 0, cold: 0, injury: 0, pulse: 0 }, sig: '', alive: true, src: null };
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const BLACK_FX = { hypoxia: 1, decompression: 1, 'carbon dioxide': 1, 'carbon monoxide': 1 };
  const TOXIC_FX = { ammonia: 1, smoke: 1 }, HEAT_FX = { heat: 1, burns: 1 }, COLD_FX = { cold: 1 };
  function condEl() {
    if (COND.el || typeof document === 'undefined' || !document.body) return COND.el;
    const el = document.createElement('div');
    el.id = 'ops-cond';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:15;display:none;';
    const mk = () => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;inset:0;opacity:0;'; el.appendChild(d); return d; };
    COND.layers = { toxic: mk(), heat: mk(), cold: mk(), injury: mk(), tunnel: mk(), black: mk() };
    COND.layers.toxic.style.background = 'radial-gradient(ellipse at center, rgba(96,140,40,0.18) 25%, rgba(52,96,16,0.62) 100%)';
    COND.layers.heat.style.background = 'radial-gradient(ellipse at center, rgba(255,120,40,0.16) 20%, rgba(190,44,8,0.66) 100%)';
    COND.layers.cold.style.background = 'radial-gradient(ellipse at center, rgba(220,236,255,0.14) 25%, rgba(214,232,255,0.78) 100%)';
    COND.layers.injury.style.background = 'radial-gradient(ellipse at center, rgba(90,0,0,0) 45%, rgba(110,0,4,0.8) 100%)';
    COND.layers.black.style.background = '#000';
    document.body.appendChild(el);
    COND.el = el;
    return el;
  }
  // Note: drivers from HAZ-SIM's H.ops.player.condition(); until it exists they are derived from exposure() (active hazard effects, health, COHb, inhaled ppO2).
  function condition() {
    const P = PLAYER();
    if (!P) return null;
    if (typeof P.condition === 'function') { const c = call('player.condition', () => P.condition(), null); if (c && typeof c === 'object') { COND.src = 'model'; return c; } }
    const e = typeof P.exposure === 'function' ? call('player.exposure', () => P.exposure(), null) : null;
    if (!e) return null;
    COND.src = 'exposure';
    const alive = P.alive !== false, hp = Number.isFinite(e.health) ? e.health : Number.isFinite(P.health) ? P.health : 100;
    const dying = alive ? clamp(1 - hp / 100, 0, 1) : 1;
    const fx = Array.isArray(e.effects) ? e.effects : [];
    const on = (T) => fx.some((k) => T[k]);
    const m = e.mask || {}, pba = m.worn && m.kind === 'pba' && m.remainingS > 0;
    const ppO2 = pba ? 21 : Number.isFinite(e.ppO2) ? e.ppO2 : 21;
    const early = Math.max(clamp((16 - ppO2) / 8, 0, 1) * 0.6, clamp(((e.cohb || 0) - 15) / 45, 0, 1) * 0.6, Number.isFinite(e.pressureKPa) ? clamp((40 - e.pressureKPa) / 30, 0, 1) * 0.5 : 0);
    const lvl = (T) => (on(T) ? 0.3 + 0.7 * dying : 0);
    // Note: VAL-INTEGRATOR: with the plant's incapacitating dose (fed) the grey-out starts at 40 % of the time of useful consciousness and is complete at loss of consciousness.
    const hasFed = Number.isFinite(e.fed), unconscious = !!e.unconscious;
    // Note: VAL-INTEGRATOR: vision fails before consciousness (FAA AC 61-107B): greyout from 40 % of the TUC, full tunnel at 90 %, blackout from 70 % reaching ≈ 1 at LOC.
    const hyp = hasFed ? (unconscious ? 1 : Math.max(clamp((e.fed - 0.4) / 0.5, 0, 1), clamp(((e.cohb || 0) - 15) / 45, 0, 1) * 0.6)) : Math.max(early, lvl(BLACK_FX));
    const blackout = hasFed ? (unconscious ? 1 : Math.pow(clamp((e.fed - 0.7) / 0.3, 0, 1), 1.5)) : 0;
    const heatOn = on(HEAT_FX), q = Number.isFinite(e.radiantKW) ? e.radiantKW : 0, tc = Number.isFinite(e.tempC) ? e.tempC : 20;
    const heat = heatOn ? clamp(Math.max(clamp((q - 1.5) / 12, 0, 1), clamp((tc - 40) / 100, 0, 1)) + (HEAT_FX[e.lastHazard] ? 0.7 * dying : 0), 0, 1) : 0;
    const tr = Number.isFinite(e.trauma) ? e.trauma : 0;
    return { hypoxia: hyp, toxic: lvl(TOXIC_FX), heat, cold: lvl(COLD_FX), injury: tr > 3 ? clamp(0.05 + tr / 200, 0, 0.4) : 0, dying, alive, unconscious, blackout, cause: e.lastHazard || null };
  }
  function updateCondition(dt) {
    const c = condition();
    const P = PLAYER();
    const alive = c ? c.alive !== false && !(P && P.alive === false) : true;
    const V = COND.v;
    if (alive && !COND.alive) { for (const k in V) V[k] = 0; }
    COND.alive = alive;
    const n = (x) => clamp(Number.isFinite(x) ? x : 0, 0, 1);
    const dying = alive ? n(c && c.dying) : 1, hyp = n(c && c.hypoxia);
    // Note: black-out: tunnel from hypoxia-type causes (and late for any cause); the full-screen black follows the approach to death and is exactly 1 when the model kills the player.
    const tgt = {
      tunnel: alive ? Math.max(hyp, dying * dying * 0.55) : 1,
      black: alive ? (c && c.unconscious ? 0.98 : Math.max(0.98 * n(c && c.blackout), Math.max(Math.pow(hyp, 2.2) * 0.75, Math.pow(dying, 2.5) * (hyp > 0.2 ? 1 : 0.6)) * (dying < 1 ? 0.98 : 1))) : 1,
      toxic: n(c && c.toxic), heat: n(c && c.heat), cold: n(c && c.cold), injury: n(c && c.injury),
    };
    const tau = REDUCED ? 1.4 : 0.7;
    // Note: VAL-INTEGRATOR: smoothing follows world time as well, so a world-time jump (debug advance) is not shown with a frame-time lag.
    const tw = H.ops && H.ops.clock ? H.ops.clock.t : 0, dW = Number.isFinite(COND.tw) ? clamp(tw - COND.tw, 0, 60) : 0;
    COND.tw = tw;
    const k = 1 - Math.exp(-Math.max(dt || 0, dW) / tau), kb = alive ? k : 1;
    for (const key of ['tunnel', 'toxic', 'heat', 'cold', 'injury']) V[key] += (tgt[key] - V[key]) * (alive ? k : 1);
    V.black += (tgt.black - V.black) * kb;
    V.pulse = Math.max(0, V.pulse - (dt || 0) / (REDUCED ? 1.2 : 0.6));
    const any = V.black > 0.003 || V.tunnel > 0.003 || V.toxic > 0.003 || V.heat > 0.003 || V.cold > 0.003 || V.injury > 0.003 || V.pulse > 0.003;
    const el = any || COND.el ? condEl() : null;
    if (!el) return;
    const sig = any ? [V.black, V.tunnel, V.toxic, V.heat, V.cold, V.injury, V.pulse].map((x) => Math.round(x * 250)).join(',') : '0';
    if (sig === COND.sig) return;
    COND.sig = sig;
    el.style.display = any ? 'block' : 'none';
    if (!any) return;
    const L = COND.layers, t = V.tunnel;
    const r0 = Math.max(0, 68 - 62 * t), r1 = r0 + 18 + 22 * (1 - t);
    L.tunnel.style.background = `radial-gradient(ellipse at center, rgba(0,0,0,0) ${r0.toFixed(1)}%, rgba(0,0,0,0.96) ${r1.toFixed(1)}%)`;
    L.tunnel.style.opacity = Math.min(1, Math.pow(t, 0.7)).toFixed(3);
    L.black.style.opacity = V.black.toFixed(3);
    L.toxic.style.opacity = (0.85 * V.toxic).toFixed(3);
    L.heat.style.opacity = (0.85 * V.heat).toFixed(3);
    L.cold.style.opacity = (0.9 * V.cold).toFixed(3);
    L.injury.style.opacity = Math.min(1, 0.75 * V.injury + (REDUCED ? 0.3 : 0.55) * V.pulse).toFixed(3);
  }
  // Note: injury pulse (DMG-SIM via HAZ-SIM's 'ops-injury' event): a brief dark-red flash scaled by the health lost.
  function onInjury(d) { const pts = d && Number.isFinite(d.pts) ? d.pts : 10; COND.v.pulse = Math.min(1, Math.max(COND.v.pulse, 0.35 + pts / 40)); }

  // ================================================================ module
  H.addModule({
    name: 'ops-fx',
    order: 99.5,
    transparentOrder: 40,
    label: 'Checking the fire stations',
    init() {
      buildPrograms();
      if (H.panel && H.panel.create) {
        labelPanel = H.panel.create(512, 48, drawLabelOf('FIRE · MASKS · PATCH KIT', '#c3241c', '#b01c14'), { auto: false, brightness: 1.1 });
        spillPanel = H.panel.create(512, 48, drawLabelOf('SPILL RESPONSE · NH3 · MASKS', '#d8a300', '#6b5200'), { auto: false, brightness: 1.1 });
      }
      if (H.interact) H.interact.add({ id: 'ops-fx', test: interactTest, activate });
      H.events.on('quality', () => { buildPrograms(); });
      H.events.on('ops-fire', () => { S.t = -1; });
      H.events.on('ops-injury', onInjury);
    },
    lateInit() {
      try { buildZones(); buildMistGeometry(); } catch (e) { H.error('ops-fx mist zones', e); }
      try { rebuildStations(); } catch (e) { H.error('ops-fx stations', e); }
      try { buildHeld(); } catch (e) { H.error('ops-fx held extinguisher', e); }
    },
    update(dt) {
      const now = H.time.real;
      if (S.t < 0 || now - S.t >= 0.25) {
        const first = S.t < 0;
        S.t = now;
        refresh();
        if (first || Math.floor(now) !== Math.floor(now - 0.25)) refreshStock();
      }
      updateBreath(dt || 0);
      try { updateCondition(dt || 0); } catch (e) { if (!warned.has('cond')) { warned.add('cond'); H.warn('ops-fx condition: ' + e.message); } }
      if (S.spray && now >= S.spray.until) S.spray = null;
    },
    drawTransparent(f) {
      if (f.zone === 'exterior') return;
      drawHaze(f);
      drawParticles(f);
      drawMask(f);
    },
  });
  // Note: read-only view for audio (breathing, mask), tests and debugging.
  H.opsFx = {
    get state() { return S; },
    kitBox: KIT_BOX,
    get breath() { return S.breath; },
    get mask() { return S.mask; },
    holding: isHolding,
    rebuild() { ROOMS = null; buildZones(); buildMistGeometry(); rebuildStations(); S.t = -1; },
    refresh() { refresh(); refreshStock(); },
    stations: () => S.stations.map((st) => ({ id: st.id, pos: st.pos, yaw: st.yaw, zone: st.zone, base: st.base, front: st.front, slots: st.slots, stock: Object.assign({}, st.stock), centre: st.centre, moved: st.moved, modelPos: st.modelPos })),
    zones: () => S.zones.map((z) => ({ id: z.id, label: z.label, compartment: z.compartment, nozzles: z.nozzles.length, centre: z.centre, active: z.active, room: z.room ? { wing: z.room.wing, s0: z.room.s0, s1: z.room.s1, y0: z.room.y0, y1: z.room.y1, h: z.room.h, base: z.room.base } : null })),
    roomAt,
    fireModel: (row, ceil, n) => fireModel(row, Number.isFinite(ceil) ? ceil : 30, n || 90),
    placeLog,
    get condition() { return { src: COND.src, v: Object.assign({}, COND.v), alive: COND.alive }; },
  };
})();
} catch (e) { __halcyonFileError("91-ops-fx.js", e); } }
