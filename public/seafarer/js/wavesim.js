import * as THREE from 'three';
import { G } from './config.js';
import { SIM } from './footprint.js';
import { HULL } from './hull.js';

// Note: Linear deep-water waves stirred by the hull (Tessendorf's eWave), integrated exactly per Fourier mode.
// Note: dh/dt = |k| phi and dphi/dt = -g h - p/rho, with the hull as surface pressure p = rho g D.
// Note: Over a step D is constant, so h + D evolves freely and the step is exact for any dt.
// Note: Deeper hull couples to a wave like e^{-kz}, so D is split into a 0.5 m surface layer and a deep layer.

const VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const COMMON = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uFoot;
uniform ivec2 uFootOrg;
uniform int uN;
uniform int uWin;
// Note: Footprint channels (pressure head, dry-hull hide, hull run-up) for a sim cell, zero outside the window.
vec4 foot4(ivec2 p) {
  ivec2 r = (p - uFootOrg + uN) & (uN - 1);
  if (r.x < uWin && r.y < uWin) return texelFetch(uFoot, r, 0);
  return vec4(0.0);
}
vec2 foot(ivec2 p) { return foot4(p).xy; }
`;

// Note: Reflection: the 3.6-48 m incident band joins the hull's pressure head where the hull is wetted, so the hull holds
// Note: those waves down as it does the swell; the field it radiates is the scattered sea, reflected on the weather side
// Note: and sheltering the lee. The CPU footprint already holds the longest band.
const PRE_FRAG = /* glsl */`
${COMMON}
uniform sampler2D uState;
uniform int uInit;
uniform float uLayer;
uniform ivec2 uFootWorld;
uniform sampler2D uInc;
uniform float uIncL;
uniform float uIncN;
uniform float uDx;
uniform float uReflect;
// Note: Incident height of one cascade at a world point, undoing its horizontal (choppy) shift by a fixed-point step.
float incident(vec2 xz) {
  float h = 0.5 / uIncN;
  vec3 a = texture(uInc, xz / uIncL + h).xyz;
  return texture(uInc, (xz - a.xz) / uIncL + h).y;
}
layout(location = 0) out vec4 o0;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 s = uInit == 1 ? vec2(0.0) : texelFetch(uState, p, 0).xy;
  float d = foot(p).x;
  float inc = 0.0;
  // Note: The whole wetted footprint takes part, up to the planking.
  float wet = smoothstep(0.05, 0.35, d) * smoothstep(0.2, 0.45, foot4(p).w) * uReflect;
  if (wet > 0.0) {
    ivec2 r = (p - uFootOrg + uN) & (uN - 1);
    inc = wet * incident((vec2(uFootWorld + r) + 0.5) * uDx);
  }
  // Note: Two complex fields: h + i phi, and the shallow + i deep pressure-head layers.
  // Note: The incident waves meet the hull at the waterline, so they act through the shallow layer.
  o0 = vec4(s, min(d, uLayer) + inc, max(d - uLayer, 0.0));
}
`;

// Note: Stockham radix-2 stage over four complex fields, natural order in and out; uSign picks the direction.
// Note: Twiddles come from a table, as GPU sin and cos are too coarse to hold the hull's equilibrium.
const FFT_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uIn0;
uniform sampler2D uIn1;
uniform sampler2D uTw;
uniform int uSub;
uniform int uN;
uniform int uHoriz;
uniform float uSign;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int idx = uHoriz == 1 ? p.x : p.y;
  int halfSub = uSub / 2;
  int ev = (idx / uSub) * halfSub + (idx % halfSub);
  int od = ev + uN / 2;
  ivec2 pe = uHoriz == 1 ? ivec2(ev, p.y) : ivec2(p.x, ev);
  ivec2 po = uHoriz == 1 ? ivec2(od, p.y) : ivec2(p.x, od);
  vec2 tw = texelFetch(uTw, ivec2((idx % uSub) * (uN / uSub), 0), 0).xy * vec2(1.0, uSign);
  vec4 a = texelFetch(uIn0, pe, 0), b = texelFetch(uIn0, po, 0);
  o0 = vec4(a.xy + cmul(tw, b.xy), a.zw + cmul(tw, b.zw));
  a = texelFetch(uIn1, pe, 0); b = texelFetch(uIn1, po, 0);
  o1 = vec4(a.xy + cmul(tw, b.xy), a.zw + cmul(tw, b.zw));
}
`;

// Note: The same stage over two complex fields in one texture, for the forward transform.
const FFT1_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uIn0;
uniform sampler2D uTw;
uniform int uSub;
uniform int uN;
uniform int uHoriz;
uniform float uSign;
layout(location = 0) out vec4 o0;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int idx = uHoriz == 1 ? p.x : p.y;
  int halfSub = uSub / 2;
  int ev = (idx / uSub) * halfSub + (idx % halfSub);
  int od = ev + uN / 2;
  ivec2 pe = uHoriz == 1 ? ivec2(ev, p.y) : ivec2(p.x, ev);
  ivec2 po = uHoriz == 1 ? ivec2(od, p.y) : ivec2(p.x, od);
  vec2 tw = texelFetch(uTw, ivec2((idx % uSub) * (uN / uSub), 0), 0).xy * vec2(1.0, uSign);
  vec4 a = texelFetch(uIn0, pe, 0), b = texelFetch(uIn0, po, 0);
  o0 = vec4(a.xy + cmul(tw, b.xy), a.zw + cmul(tw, b.zw));
}
`;

const SPECTRAL_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uIn;
uniform int uN;
uniform float uL;
uniform float uDt;
uniform float uG;
uniform vec2 uCurrent;
uniform float uLayer;
uniform float uDraft;
uniform float uChop;
uniform int uInit;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
// Note: Real fields f, g packed as f + i g separate through C(-k).
void split(vec2 c, vec2 cm, out vec2 f, out vec2 g) {
  f = 0.5 * vec2(c.x + cm.x, c.y - cm.y);
  g = 0.5 * vec2(c.y + cm.y, cm.x - c.x);
}
// Note: Mean of e^{-kz} over a layer from depth a to b.
float layer(float k, float a, float b) { return k * (b - a) < 1e-4 ? exp(-k * a) : (exp(-k * a) - exp(-k * b)) / (k * (b - a)); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 q = (uN - p) & (uN - 1);
  vec4 c = texelFetch(uIn, p, 0);
  vec4 cm = texelFetch(uIn, q, 0);
  vec2 H, P, D1, D2;
  split(c.xy, cm.xy, H, P);
  split(c.zw, cm.zw, D1, D2);
  float n = float(p.x < uN / 2 ? p.x : p.x - uN);
  float m = float(p.y < uN / 2 ? p.y : p.y - uN);
  vec2 k = 6.283185307179586 * vec2(n, m) / uL;
  float kl = length(k);
  vec2 De = D1 * layer(kl, 0.0, uLayer) + D2 * layer(kl, uLayer, uDraft);
  // Note: Starting at rest in equilibrium means the free part h + De is zero.
  if (uInit == 1) { H = -De; P = vec2(0.0); }
  if (kl < 1e-6) { o0 = vec4(H, De); o1 = vec4(0.0); return; }
  H += De;
  float w = sqrt(uG * kl);
  float cs = cos(w * uDt), sn = sin(w * uDt);
  vec2 H2 = cs * H + (kl / w) * sn * P;
  vec2 P2 = cs * P - (w / kl) * sn * H;
  // Note: Mild viscosity-like damping, strongest near the grid cutoff where the hull edge rings.
  float kN = 3.141592653589793 * float(uN) / uL;
  float damp = exp(-uDt * (0.004 * kl * kl + 2.5 * smoothstep(0.45 * kN, kN, kl)));
  // Note: The water mass drifts with the current: shift by -k.U dt in phase.
  float a = -dot(k, uCurrent) * uDt;
  vec2 rot = vec2(cos(a), sin(a)) * damp;
  H2 = cmul(H2, rot); P2 = cmul(P2, rot);
  // Note: Choppy horizontal displacement of the free waves, i k/|k| h, packed as Dx + i Dz.
  vec2 ih = vec2(-H2.y, H2.x) * uChop / kl;
  vec2 Dx = k.x * ih, Dz = k.y * ih;
  H2 -= De;
  o0 = vec4(H2.x - P2.y, H2.y + P2.x, De);
  o1 = vec4(Dx.x - Dz.y, Dx.y + Dz.x, 0.0, 0.0);
}
`;

// Note: Real-space step: sponge, then whitewater carried by the surface flow u = grad(phi) plus the current.
// Note: Bubbles are entrained where the hull shoves water aside or waves break, and rise into surface foam.
// Note: Foam gathers where the surface flow converges and thins where it spreads, which draws its streaks.
const POST_FRAG = /* glsl */`
${COMMON}
uniform sampler2D uIn0;
uniform sampler2D uIn1;
uniform sampler2D uPrev0;
uniform sampler2D uPrev1;
uniform float uDx;
uniform float uDt;
uniform vec2 uShip;
uniform ivec2 uShift;
uniform float uSpeed;
uniform int uInit;
uniform vec2 uShipVel;
uniform vec2 uShipFwd;
uniform float uSternS;
uniform float uTime;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
// Note: Value noise that repeats with the grid, as stream function of the eddies shed into the wake.
float eddyHash(vec2 c, float period) {
  c = mod(c, period);
  vec3 q = fract(vec3(c.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float eddyNoise(vec2 x, float period) {
  vec2 i = floor(x), f = x - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(eddyHash(i, period), eddyHash(i + vec2(1.0, 0.0), period), u.x), mix(eddyHash(i + vec2(0.0, 1.0), period), eddyHash(i + vec2(1.0, 1.0), period), u.x), u.y);
}
float eddyPsi(vec2 x) {
  float L = float(uN) * uDx;
  return eddyNoise(x / 4.0 + uTime * vec2(0.05, 0.03), L / 4.0) + 0.4 * eddyNoise(x / 2.0 - uTime * vec2(0.04, 0.07) + 7.0, L / 2.0);
}
const float BREAK_LO = 0.3, BREAK_HI = 0.6, BREAK_NU = 3.0;
vec4 fin0(ivec2 p) { return texelFetch(uIn0, p & (uN - 1), 0); }
vec4 fin1(ivec2 p) { return texelFetch(uIn1, p & (uN - 1), 0); }
// Note: Bilinear read of last frame's whitewater at a fractional cell position.
vec2 white(vec2 x) {
  vec2 f = x - 0.5;
  ivec2 i = ivec2(floor(f));
  vec2 t = f - floor(f);
  vec2 a = texelFetch(uPrev1, i & (uN - 1), 0).zw, b = texelFetch(uPrev1, (i + ivec2(1, 0)) & (uN - 1), 0).zw;
  vec2 c = texelFetch(uPrev1, (i + ivec2(0, 1)) & (uN - 1), 0).zw, d = texelFetch(uPrev1, (i + ivec2(1, 1)) & (uN - 1), 0).zw;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float inv = 1.0 / float(uN * uN);
  vec4 c = fin0(p) * inv;
  vec4 e = fin1(p) * inv;
  float L = float(uN) * uDx;
  // Note: Sponge far from the ship absorbs outgoing waves before they wrap around the periodic grid.
  vec2 rel = (vec2(p) + 0.5) * uDx - uShip;
  rel = mod(rel + 0.5 * L, L) - 0.5 * L;
  float r = length(rel);
  float sp = exp(-uDt * 3.0 * smoothstep(0.33 * L, 0.47 * L, r));
  // Note: Breaking: water steeper than about 0.4 topples and turns its energy into turbulence, which linear waves cannot
  // Note: do by themselves; an eddy viscosity that sets in there keeps the hull's waves from growing into folds.
  vec4 cE = fin0(p + ivec2(1, 0)), cW = fin0(p - ivec2(1, 0)), cN = fin0(p + ivec2(0, 1)), cS = fin0(p - ivec2(0, 1));
  float steep = length(vec2(cE.x + cE.z - cW.x - cW.z, cN.x + cN.z - cS.x - cS.z)) * inv / (2.0 * uDx);
  float brk = smoothstep(BREAK_LO, BREAK_HI, steep);
  float mixing = min(0.2, BREAK_NU * brk * uDt / (uDx * uDx));
  vec2 free = vec2(c.x + c.z, c.y);
  free += mixing * ((vec2(cE.x + cE.z, cE.y) + vec2(cW.x + cW.z, cW.y) + vec2(cN.x + cN.z, cN.y) + vec2(cS.x + cS.z, cS.y)) * inv - 4.0 * free);
  float ht = free.x * sp, phi = free.y * sp;
  float d = foot(p).x;
  float h = ht - c.z;
  o0 = vec4(h, phi, ht, d);
  if (uInit == 1) { o1 = vec4(e.xy, 0.0, 0.0); return; }
  vec4 prev = texelFetch(uPrev0, p, 0);
  float s = inv / (2.0 * uDx);
  vec2 gphi = vec2(fin0(p + ivec2(1, 0)).y - fin0(p - ivec2(1, 0)).y, fin0(p + ivec2(0, 1)).y - fin0(p - ivec2(0, 1)).y) * s;
  float lap = (fin0(p + ivec2(1, 0)).y + fin0(p - ivec2(1, 0)).y + fin0(p + ivec2(0, 1)).y + fin0(p - ivec2(0, 1)).y - 4.0 * fin0(p).y) * inv / (uDx * uDx);
  // Note: Jacobian of the choppy map; it folds toward zero where a crest overturns.
  vec4 ex = (fin1(p + ivec2(1, 0)) - fin1(p - ivec2(1, 0))) * s, ez = (fin1(p + ivec2(0, 1)) - fin1(p - ivec2(0, 1))) * s;
  float J = (1.0 + ex.x) * (1.0 + ez.y) - ex.y * ez.x;
  float rate = (ht - prev.z) / max(uDt, 1e-4);
  float dRate = (d - prev.w) / max(uDt, 1e-4);
  // Note: The hull's rim, where it meets open water; deep interior cells are under the planking.
  float rim = smoothstep(0.02, 0.3, d) * (1.0 - smoothstep(1.2, 3.0, d));
  float inject = rim * (clamp(dRate * 0.15, 0.0, 1.0) + clamp(-dRate * 0.05, 0.0, 0.3) + 0.03 * uSpeed)
    + clamp((0.35 - J) * 2.0, 0.0, 1.0) * (1.0 - brk) + 0.6 * brk * (1.0 - smoothstep(0.3, 1.2, d)) + clamp((rate - 1.0) * 0.25, 0.0, 1.0);
  // Note: Surface flow that carries the whitewater: the waves' own flow, then the hull as a moving solid, then the wake.
  vec2 flow = gphi;
  float sol = foot4(p).w;
  if (sol > 0.01) {
    vec2 gS = vec2(foot4(p + ivec2(1, 0)).w - foot4(p - ivec2(1, 0)).w, foot4(p + ivec2(0, 1)).w - foot4(p - ivec2(0, 1)).w);
    float gl = length(gS);
    if (gl > 1e-4) {
      // Note: Water cannot pass the planking: along the outward normal it moves as the hull does. Ahead of the hull
      // Note: it is pushed aside in full; astern it only partly follows in, the rest is left to the eddies.
      vec2 nrm = -gS / gl;
      float need = dot(uShipVel, nrm) - dot(flow, nrm);
      flow += nrm * need * smoothstep(0.02, 0.4, sol) * (need > 0.0 ? 1.0 : 0.6);
    }
  }
  float along = dot(rel, uShipFwd), lat = dot(rel, vec2(-uShipFwd.y, uShipFwd.x));
  float behind = uSternS - along;
  if (behind > -2.0 && behind < 120.0) {
    // Note: The wake: a widening band astern where water is dragged along and churns in eddies that stay with
    // Note: the water as the ship sails on, fading over some seconds of travel.
    float halfW = 3.5 + 0.12 * max(behind, 0.0);
    float wk = (1.0 - smoothstep(0.6 * halfW, 1.3 * halfW, abs(lat))) * smoothstep(-2.0, 1.0, behind) * exp(-max(behind, 0.0) / (8.0 * max(uSpeed, 0.5)));
    vec2 x = (vec2(p) + 0.5) * uDx;
    const float ee = 0.5;
    vec2 curl = vec2(eddyPsi(x + vec2(0.0, ee)) - eddyPsi(x - vec2(0.0, ee)), eddyPsi(x - vec2(ee, 0.0)) - eddyPsi(x + vec2(ee, 0.0))) / (2.0 * ee);
    flow += wk * (0.15 * uShipVel + curl * 1.1 * min(uSpeed, 6.0));
  }
  vec2 back = vec2(p) + 0.5 - vec2(uShift) - flow * uDt / uDx;
  vec2 w = white(back);
  // Note: Water driven up the planking topples back as white water.
  float spill = smoothstep(0.12, 0.7, foot4(p).z);
  float bub = w.x * exp(-uDt / 1.6) + (inject + 0.3 * spill) * uDt * 2.0;
  // Note: Surface foam compresses with convergence and fades with distance so it never wraps back ahead.
  float conv = exp(clamp(-lap * uDt, -0.25, 0.25));
  float fade = 1.0 - smoothstep(0.32 * L, 0.42 * L, r);
  float foam = (w.y * conv * exp(-uDt / 14.0) + bub * uDt * 0.15 + (inject * 0.1 + spill * 1.6) * uDt) * fade;
  // Note: No whitewater inside the hull, so none reappears astern as if it had gone through.
  if (foot(p).y > 0.0) { bub = 0.0; foam = 0.0; }
  o1 = vec4(e.xy, min(bub, 1.5), min(foam, 1.5));
}
`;

const OUT_FRAG = /* glsl */`
${COMMON}
uniform sampler2D uState0;
uniform sampler2D uState1;
uniform float uDx;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
// Note: Visible surface: free waves plus the water climbing the planking; the sea inside the hull is clipped exactly
// Note: by the water shader, so it is no longer pushed down here.
float vis(ivec2 p) { p &= uN - 1; vec4 f = foot4(p); return texelFetch(uState0, p, 0).z + f.z; }
// Note: Water cannot shift sideways through the planking, so the choppy displacement dies away toward the hull.
vec2 chop(ivec2 p) { p &= uN - 1; return texelFetch(uState1, p, 0).xy * (1.0 - smoothstep(0.02, 0.5, foot4(p).w)); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float hv = vis(p);
  float s = 1.0 / (2.0 * uDx);
  vec2 g = vec2(vis(p + ivec2(1, 0)) - vis(p - ivec2(1, 0)), vis(p + ivec2(0, 1)) - vis(p - ivec2(0, 1))) * s;
  vec2 cx = (chop(p + ivec2(1, 0)) - chop(p - ivec2(1, 0))) * s, cz = (chop(p + ivec2(0, 1)) - chop(p - ivec2(0, 1))) * s;
  // Note: Slopes of the displaced surface, as for the open-sea cascades.
  g /= vec2(max(0.25, 1.0 + cx.x), max(0.25, 1.0 + cz.y));
  vec4 w = texelFetch(uState1, p, 0);
  o0 = vec4(hv, g, w.w);
  o1 = vec4(chop(p), w.z, 0.0);
}
`;

export class WaveSim {
  constructor(renderer, footprint) {
    this.renderer = renderer;
    this.footprint = footprint;
    const N = SIM.N;
    this.N = N;
    this.dx = SIM.dx;
    this.L = N * SIM.dx;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const rt = (type, filter, count = 2) => {
      const t = new THREE.WebGLRenderTarget(N, N, { count, type, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false });
      for (const x of t.textures) { x.wrapS = x.wrapT = THREE.RepeatWrapping; x.minFilter = x.magFilter = filter; }
      return t;
    };
    this.fft = [rt(THREE.FloatType, THREE.NearestFilter), rt(THREE.FloatType, THREE.NearestFilter)];
    // Note: Single-texture pair for the forward transform, whose second field would be all zeros.
    this.fwd = [rt(THREE.FloatType, THREE.NearestFilter, 1), rt(THREE.FloatType, THREE.NearestFilter, 1)];
    this.state = [rt(THREE.FloatType, THREE.NearestFilter), rt(THREE.FloatType, THREE.NearestFilter)];
    this.out = rt(THREE.HalfFloatType, THREE.LinearFilter);
    const W = footprint.n;
    this.footTex = new THREE.DataTexture(footprint.data, W, W, THREE.RGBAFormat, THREE.FloatType);
    this.footTex.minFilter = this.footTex.magFilter = THREE.NearestFilter;
    this.footTex.needsUpdate = true;
    const common = () => ({ uFoot: { value: this.footTex }, uFootOrg: { value: new THREE.Vector2() }, uN: { value: N }, uWin: { value: W } });
    const mk = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false });
    this.preMat = mk(PRE_FRAG, { ...common(), uState: { value: null }, uInit: { value: 1 }, uLayer: { value: 0.5 },
      uFootWorld: { value: new THREE.Vector2() }, uInc: { value: null }, uIncL: { value: 1 }, uIncN: { value: 1 }, uDx: { value: this.dx }, uReflect: { value: 0 } });
    const tw = new Float32Array(2 * N);
    for (let i = 0; i < N; i++) { tw[2 * i] = Math.cos(2 * Math.PI * i / N); tw[2 * i + 1] = Math.sin(2 * Math.PI * i / N); }
    this.twTex = new THREE.DataTexture(tw, N, 1, THREE.RGFormat, THREE.FloatType);
    this.twTex.minFilter = this.twTex.magFilter = THREE.NearestFilter;
    this.twTex.needsUpdate = true;
    this.fftMat = mk(FFT_FRAG, { uIn0: { value: null }, uIn1: { value: null }, uTw: { value: this.twTex }, uSub: { value: 2 }, uN: { value: N }, uHoriz: { value: 1 }, uSign: { value: -1 } });
    this.fft1Mat = mk(FFT1_FRAG, { uIn0: { value: null }, uTw: { value: this.twTex }, uSub: { value: 2 }, uN: { value: N }, uHoriz: { value: 1 }, uSign: { value: -1 } });
    this.specMat = mk(SPECTRAL_FRAG, { uIn: { value: null }, uN: { value: N }, uL: { value: this.L }, uDt: { value: 0 }, uG: { value: G }, uCurrent: { value: new THREE.Vector2() }, uLayer: { value: 0.5 }, uDraft: { value: HULL.draft }, uChop: { value: 0.9 }, uInit: { value: 1 } });
    this.postMat = mk(POST_FRAG, { ...common(), uIn0: { value: null }, uIn1: { value: null }, uPrev0: { value: null }, uPrev1: { value: null }, uDx: { value: this.dx }, uDt: { value: 0 }, uShip: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() }, uSpeed: { value: 0 }, uInit: { value: 1 },
      uShipVel: { value: new THREE.Vector2() }, uShipFwd: { value: new THREE.Vector2(0, 1) }, uSternS: { value: -15 }, uTime: { value: 0 } });
    this.outMat = mk(OUT_FRAG, { ...common(), uState0: { value: null }, uState1: { value: null }, uDx: { value: this.dx } });
    // Note: Set by the caller each frame: the ship's velocity through the water, its heading (world x, z) and the
    // Note: stern's position along the heading from the ship's reference point.
    this.shipVel = [0, 0];
    this.shipFwd = [0, 1];
    this.sternS = -15;
    this.time = 0;
    this.cur = 0;
    this.init = true;
    this.drift = [0, 0];
    // Note: CPU copy of the free surface in a ship-centred window, read back asynchronously one frame late.
    this.rbW = 96;
    this.rbH = new Float32Array(this.rbW * this.rbW);
    this.rbOrg = [0, 0];
    this.rbValid = false;
    this.rbPending = false;
  }

  // Note: Height of the ship-made free surface at a world point, zero outside the read-back window.
  heightAt(x, z) {
    if (!this.rbValid) return 0;
    const W = this.rbW;
    const gx = x / this.dx - 0.5 - this.rbOrg[0], gz = z / this.dx - 0.5 - this.rbOrg[1];
    const i = Math.floor(gx), j = Math.floor(gz);
    if (i < 0 || j < 0 || i >= W - 1 || j >= W - 1) return 0;
    const fx = gx - i, fz = gz - j, H = this.rbH, k = j * W + i;
    return (H[k] * (1 - fx) + H[k + 1] * fx) * (1 - fz) + (H[k + W] * (1 - fx) + H[k + W + 1] * fx) * fz;
  }

  // Note: The window may straddle the edge of the periodic grid, so it is read in up to four pieces.
  readback(shipPos) {
    if (this.rbPending) return;
    const N = this.N, W = this.rbW;
    const ox = Math.floor(shipPos[0] / this.dx) - W / 2, oz = Math.floor(shipPos[2] / this.dx) - W / 2;
    const tx = ((ox % N) + N) % N, tz = ((oz % N) + N) % N;
    const xs = tx + W <= N ? [[tx, 0, W]] : [[tx, 0, N - tx], [0, N - tx, W - (N - tx)]];
    const zs = tz + W <= N ? [[tz, 0, W]] : [[tz, 0, N - tz], [0, N - tz, W - (N - tz)]];
    const target = this.state[this.cur];
    const jobs = [];
    for (const [sx, dx0, w] of xs) for (const [sz, dz0, h] of zs) {
      const buf = new Float32Array(w * h * 4);
      jobs.push(this.renderer.readRenderTargetPixelsAsync(target, sx, sz, w, h, buf, undefined, 0).then(() => [buf, dx0, dz0, w, h]));
    }
    this.rbPending = true;
    Promise.all(jobs).then((parts) => {
      for (const [buf, dx0, dz0, w, h] of parts) {
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) this.rbH[(dz0 + r) * W + dx0 + c] = buf[(r * w + c) * 4 + 2];
      }
      this.rbOrg[0] = ox; this.rbOrg[1] = oz;
      this.rbValid = true;
      this.rbPending = false;
    }).catch(() => { this.rbPending = false; });
  }

  // Note: Restart from the hull's static equilibrium, e.g. after the ship is placed anew.
  reset() { this.init = true; this.rbValid = false; }

  pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  // Note: single runs the one-texture variant on the forward pair.
  fftPasses(sign, src, single = false) {
    const mat = single ? this.fft1Mat : this.fftMat, pair = single ? this.fwd : this.fft;
    const fm = mat.uniforms;
    const steps = Math.log2(this.N);
    fm.uSign.value = sign;
    for (const horiz of [1, 0]) {
      for (let s = 1; s <= steps; s++) {
        fm.uIn0.value = pair[src].textures[0];
        if (!single) fm.uIn1.value = pair[src].textures[1];
        fm.uSub.value = 1 << s;
        fm.uHoriz.value = horiz;
        this.pass(mat, pair[1 - src]);
        src = 1 - src;
      }
    }
    return src;
  }

  // Note: speed is the hull's speed through the water, which stirs a turbulent skin along the rim.
  update(dt, shipPos, current, speed = 0) {
    const fp = this.footprint, N = this.N;
    this.footTex.needsUpdate = true;
    const org = [((fp.i0 % N) + N) % N, ((fp.j0 % N) + N) % N];
    for (const m of [this.preMat, this.postMat, this.outMat]) m.uniforms.uFootOrg.value.set(org[0], org[1]);
    const init = this.init ? 1 : 0;
    this.init = false;
    const r = this.renderer;
    const prevTarget = r.getRenderTarget(), prevAuto = r.autoClear;
    r.autoClear = false;
    const prev = this.state[this.cur], next = this.state[1 - this.cur];
    this.preMat.uniforms.uState.value = prev.textures[0];
    this.preMat.uniforms.uInit.value = init;
    const pu = this.preMat.uniforms;
    pu.uFootWorld.value.set(fp.i0, fp.j0);
    if (this.ocean) { pu.uInc.value = this.ocean.displacement(1); pu.uIncL.value = this.ocean.cascades[1].L; pu.uIncN.value = this.ocean.N; pu.uReflect.value = this.reflect ?? 1; }
    this.pass(this.preMat, this.fwd[0]);
    let src = this.fftPasses(-1, 0, true);
    const sm = this.specMat.uniforms;
    sm.uIn.value = this.fwd[src].textures[0];
    sm.uDt.value = dt;
    sm.uInit.value = init;
    sm.uCurrent.value.set(current.x, current.z);
    this.pass(this.specMat, this.fft[0]);
    src = this.fftPasses(1, 0);
    // Note: The current moves whitewater in whole cells so it never blurs; the remainder carries over.
    this.drift[0] += current.x * dt / this.dx;
    this.drift[1] += current.z * dt / this.dx;
    const shift = [Math.trunc(this.drift[0]), Math.trunc(this.drift[1])];
    this.drift[0] -= shift[0]; this.drift[1] -= shift[1];
    const pm = this.postMat.uniforms;
    pm.uIn0.value = this.fft[src].textures[0];
    pm.uIn1.value = this.fft[src].textures[1];
    pm.uPrev0.value = prev.textures[0];
    pm.uPrev1.value = prev.textures[1];
    pm.uSpeed.value = speed;
    this.time += dt;
    pm.uShipVel.value.set(this.shipVel[0], this.shipVel[1]);
    pm.uShipFwd.value.set(this.shipFwd[0], this.shipFwd[1]);
    pm.uSternS.value = this.sternS;
    pm.uTime.value = this.time;
    pm.uDt.value = dt;
    pm.uShip.value.set(shipPos[0], shipPos[2]);
    pm.uShift.value.set(shift[0], shift[1]);
    pm.uInit.value = init;
    this.pass(this.postMat, next);
    this.cur = 1 - this.cur;
    this.outMat.uniforms.uState0.value = next.textures[0];
    this.outMat.uniforms.uState1.value = next.textures[1];
    this.pass(this.outMat, this.out);
    r.setRenderTarget(prevTarget);
    r.autoClear = prevAuto;
  }

  // Note: Texture 0 holds height, slopes and foam; texture 1 holds choppy displacement and bubbles.
  get texture() { return this.out.textures[0]; }
  get texture1() { return this.out.textures[1]; }
}
