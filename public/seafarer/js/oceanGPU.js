import * as THREE from 'three';
import { CASCADES, CHOP, REPEAT_T } from './config.js';
import { cascadeTextures } from './spectrum.js';

const VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const SPECTRUM_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uAmp;
uniform sampler2D uOmega;
uniform float uL;
uniform float uPhaseT;
uniform float uChop;
uniform int uN;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 pack(vec2 f, vec2 g) { return vec2(f.x - g.y, f.y + g.x); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uAmp, p, 0);
  vec4 w = texelFetch(uOmega, p, 0);
  float n = float(p.x < uN / 2 ? p.x : p.x - uN);
  float m = float(p.y < uN / 2 ? p.y : p.y - uN);
  vec2 k = 6.283185307179586 * vec2(n, m) / uL;
  float kl = max(length(k), 1e-6);
  // Note: Frequencies are integer multiples of 2pi/T, so fract keeps the phase precise.
  float ph1 = 6.283185307179586 * fract(w.x * uPhaseT);
  float ph2 = 6.283185307179586 * fract(w.y * uPhaseT);
  vec2 h = cmul(a.xy, vec2(cos(ph1), -sin(ph1))) + cmul(a.zw, vec2(cos(ph2), sin(ph2)));
  vec2 ih = vec2(-h.y, h.x);
  vec2 u = uChop * k / kl;
  vec2 dx = u.x * ih, dz = u.y * ih;
  vec2 hx = k.x * ih, hz = k.y * ih;
  vec2 dxx = -uChop * k.x * k.x / kl * h;
  vec2 dzz = -uChop * k.y * k.y / kl * h;
  vec2 dxz = -uChop * k.x * k.y / kl * h;
  o0 = vec4(pack(h, dx), pack(dz, hx));
  o1 = vec4(pack(hz, dxx), pack(dzz, dxz));
}
`;

// Note: Stockham radix-2 inverse FFT stage, natural order in and out.
const FFT_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uIn0;
uniform sampler2D uIn1;
uniform int uSub;
uniform int uN;
uniform int uHoriz;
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
  float ang = 6.283185307179586 * float(idx % uSub) / float(uSub);
  vec2 tw = vec2(cos(ang), sin(ang));
  vec4 a0 = texelFetch(uIn0, pe, 0), b0 = texelFetch(uIn0, po, 0);
  vec4 a1 = texelFetch(uIn1, pe, 0), b1 = texelFetch(uIn1, po, 0);
  o0 = vec4(a0.xy + cmul(tw, b0.xy), a0.zw + cmul(tw, b0.zw));
  o1 = vec4(a1.xy + cmul(tw, b1.xy), a1.zw + cmul(tw, b1.zw));
}
`;

// Note: Builds displacement, slope moments (LEAN mapping) and persistent whitecap foam.
const COMBINE_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uF0;
uniform sampler2D uF1;
uniform sampler2D uPrev;
uniform int uN;
uniform float uDecay;
uniform float uInject;
uniform float uJThresh;
uniform float uGain;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uF0, p, 0);
  vec4 b = texelFetch(uF1, p, 0);
  float J = (1.0 + b.y) * (1.0 + b.z) - b.w * b.w;
  int m = uN - 1;
  float prev = texelFetch(uPrev, p, 0).w;
  float nb = texelFetch(uPrev, ivec2((p.x + 1) & m, p.y), 0).w + texelFetch(uPrev, ivec2((p.x - 1) & m, p.y), 0).w
    + texelFetch(uPrev, ivec2(p.x, (p.y + 1) & m), 0).w + texelFetch(uPrev, ivec2(p.x, (p.y - 1) & m), 0).w;
  prev = mix(prev, nb * 0.25, 0.12);
  float inject = clamp((uJThresh - J) * uGain, 0.0, 1.0);
  float foam = max(prev * uDecay, inject) + inject * uInject;
  vec2 s = vec2(a.w / max(0.25, 1.0 + b.y), b.x / max(0.25, 1.0 + b.z));
  o0 = vec4(a.y, a.x, a.z, min(foam, 2.0));
  o1 = vec4(s, s * s);
}
`;

export class OceanGPU {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const N = CASCADES[0].N;
    this.N = N;
    const fftOpts = { count: 2, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false };
    this.ping = [new THREE.WebGLRenderTarget(N, N, fftOpts), new THREE.WebGLRenderTarget(N, N, fftOpts)];
    const mk = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false });
    this.specMat = mk(SPECTRUM_FRAG, { uAmp: { value: null }, uOmega: { value: null }, uL: { value: 1 }, uPhaseT: { value: 0 }, uChop: { value: CHOP }, uN: { value: N } });
    this.fftMat = mk(FFT_FRAG, { uIn0: { value: null }, uIn1: { value: null }, uSub: { value: 2 }, uN: { value: N }, uHoriz: { value: 1 } });
    this.combMat = mk(COMBINE_FRAG, { uF0: { value: null }, uF1: { value: null }, uPrev: { value: null }, uN: { value: N }, uDecay: { value: 0.98 }, uInject: { value: 0 }, uJThresh: { value: 0.4 }, uGain: { value: 18 } });
    this.cascades = CASCADES.map((c, i) => {
      const { amp, disp } = cascadeTextures(i);
      const dataTex = (arr) => {
        const t = new THREE.DataTexture(arr, N, N, THREE.RGBAFormat, THREE.FloatType);
        t.minFilter = t.magFilter = THREE.NearestFilter;
        t.needsUpdate = true;
        return t;
      };
      const outOpts = { count: 2, type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: true, anisotropy: 4 };
      const outs = [new THREE.WebGLRenderTarget(N, N, outOpts), new THREE.WebGLRenderTarget(N, N, outOpts)];
      for (const rt of outs) for (const t of rt.textures) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
      return { L: c.L, amp: dataTex(amp), omega: dataTex(disp), outs, cur: 0 };
    });
    // Note: Thresholds sit near the 1-2 percent quantile of each band's Jacobian, giving roughly 3 percent whitecap cover.
    // Note: The ripple cascade never breaks; its threshold sits below any reachable Jacobian.
    this.foamTau = [12.0, 6.0, 2.0, 1.0];
    this.foamThresh = [0.885, 0.755, 0.79, -10];
    this.foamGain = [16, 18, 22, 0];
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  update(time, dt) {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevAuto = r.autoClear;
    r.autoClear = false;
    const phaseT = (time % REPEAT_T) / REPEAT_T;
    const steps = Math.log2(this.N);
    this.cascades.forEach((c, ci) => {
      const sm = this.specMat.uniforms;
      sm.uAmp.value = c.amp; sm.uOmega.value = c.omega; sm.uL.value = c.L; sm.uPhaseT.value = phaseT;
      this.pass(this.specMat, this.ping[0]);
      let src = 0;
      const fm = this.fftMat.uniforms;
      for (const horiz of [1, 0]) {
        for (let s = 1; s <= steps; s++) {
          fm.uIn0.value = this.ping[src].textures[0];
          fm.uIn1.value = this.ping[src].textures[1];
          fm.uSub.value = 1 << s;
          fm.uHoriz.value = horiz;
          this.pass(this.fftMat, this.ping[1 - src]);
          src = 1 - src;
        }
      }
      const cm = this.combMat.uniforms;
      const prev = c.outs[c.cur];
      const next = c.outs[1 - c.cur];
      cm.uF0.value = this.ping[src].textures[0];
      cm.uF1.value = this.ping[src].textures[1];
      cm.uPrev.value = prev.textures[0];
      cm.uDecay.value = Math.exp(-dt / this.foamTau[ci]);
      cm.uInject.value = dt * 1.5;
      cm.uJThresh.value = this.foamThresh[ci];
      cm.uGain.value = this.foamGain[ci];
      this.pass(this.combMat, next);
      c.cur = 1 - c.cur;
    });
    r.setRenderTarget(prevTarget);
    r.autoClear = prevAuto;
  }

  displacement(i) { const c = this.cascades[i]; return c.outs[c.cur].textures[0]; }
  slopes(i) { const c = this.cascades[i]; return c.outs[c.cur].textures[1]; }
}
