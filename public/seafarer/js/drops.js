import * as THREE from 'three';
import { G } from './config.js';

// Note: Spray as real water drops simulated on the GPU: each drop flies under gravity and size-dependent air drag
// Note: (sphere, Cd ~ 0.5) relative to the wind, and rejoins the sea when it falls below the surface.
// Note: Drops are drawn as streaks over a camera exposure, with opacity set by their true projected size.
const EW = 128, EH = 64;
const EMAX = EW * EH;

const QUAD_VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Note: The sea surface height in a shader, from the same cascades and ship waves the water draws; shared by the
// Note: drop simulation and the sprites that must fade softly where they meet the water.
export const SEA_GLSL = /* glsl */`
uniform sampler2D uD0;
uniform sampler2D uD1;
uniform sampler2D uD2;
uniform sampler2D uIw;
uniform vec3 uL;
uniform float uTexN;
uniform float uSimL;
uniform vec3 uShip;
// Note: Height of one cascade at a world point, undoing its horizontal (choppy) shift by one fixed-point step.
float casc(sampler2D d, vec2 xz, float L) {
  float h = 0.5 / uTexN;
  vec3 a = texture(d, xz / L + h).xyz;
  return texture(d, (xz - a.xz) / L + h).y;
}
// Note: The sea surface exactly as the water shader draws it: all cascades plus the ship's own waves and run-up.
float seaH(vec2 xz) {
  float y = casc(uD0, xz, uL.x) + casc(uD1, xz, uL.y) + casc(uD2, xz, uL.z);
  float fi = 1.0 - smoothstep(80.0, 112.0, length(xz - uShip.xz));
  return y + texture(uIw, xz / uSimL).x * fi;
}
`;

const STEP_FRAG = /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform sampler2D uAttr;
uniform sampler2D uEmitP;
uniform sampler2D uEmitV;
uniform sampler2D uEmitA;
uniform int uSize;
uniform int uHead;
uniform int uCount;
uniform float uDt;
uniform vec3 uWind;
${SEA_GLSL}
layout(location = 0) out vec4 oP;
layout(location = 1) out vec4 oV;
layout(location = 2) out vec4 oA;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = uSize * uSize;
  int s = p.y * uSize + p.x;
  int rel = (s - uHead + n) % n;
  if (rel < uCount) {
    ivec2 e = ivec2(rel % ${EW}, rel / ${EW});
    oP = texelFetch(uEmitP, e, 0); oV = texelFetch(uEmitV, e, 0); oA = texelFetch(uEmitA, e, 0);
    // Note: Hull drops carry the planking's outward normal: their root goes on the drawn surface just outside it.
    if (dot(oA.zw, oA.zw) > 0.25) oP.y = seaH(oP.xz + oA.zw * 0.35) + 0.01;
    // Note: P.w holds how long before the end of the frame the drop left; it has flown that long already.
    oP.xyz += oV.xyz * oP.w;
    return;
  }
  vec4 P = texelFetch(uPos, p, 0), V = texelFetch(uVel, p, 0), A = texelFetch(uAttr, p, 0);
  oA = A;
  if (P.w >= V.w) { oP = P; oV = V; return; }
  // Note: Quadratic drag a = 3/8 Cd rho_air/rho_water |u| u / r, taken implicitly so small drops stay stable.
  vec3 u = V.xyz - uWind;
  float k = 2.24e-4 / max(A.x, 1e-4);
  u /= 1.0 + k * length(u) * uDt;
  V.xyz = uWind + u;
  V.y -= ${G.toFixed(2)} * uDt;
  P.xyz += V.xyz * uDt;
  P.w += uDt;
  if (V.y < 0.0 && P.y < seaH(P.xz)) P.w = V.w + 1.0;
  oP = P; oV = V;
}
`;

const DRAW_VERT = /* glsl */`
attribute float aIdx;
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform sampler2D uAttr;
uniform int uSize;
uniform float uScale;
uniform float uExposure;
uniform vec2 uRes;
uniform vec3 uSunDir;
varying float vAlpha;
varying float vAcross;
varying float vPhase;
varying float vTint;
void main() {
  int s = int(aIdx);
  ivec2 t = ivec2(s % uSize, s / uSize);
  vec4 P = texelFetch(uPos, t, 0), V = texelFetch(uVel, t, 0), A = texelFetch(uAttr, t, 0);
  vAlpha = 0.0; vAcross = 0.0; vPhase = 0.0;
  // Note: Each drop is a lens turned its own way: some flash, some stay dull.
  vTint = 0.7 + 0.6 * fract(sin(aIdx * 0.1731) * 43758.5453);
  if (P.w >= V.w) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 c0 = projectionMatrix * viewMatrix * vec4(P.xyz, 1.0);
  vec4 c1 = projectionMatrix * viewMatrix * vec4(P.xyz - V.xyz * uExposure, 1.0);
  if (c0.w < 0.2 || c1.w < 0.2) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 s0 = c0.xy / c0.w * 0.5 * uRes, s1 = c1.xy / c1.w * 0.5 * uRes;
  float dpx = 2.0 * A.x * uScale / c0.w;
  float w = max(dpx, 1.25);
  vec2 d = s0 - s1;
  float L = length(d);
  vec2 dir = L > 1e-3 ? d / L : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 sp = mix(s1 - dir * w * 0.5, s0 + dir * w * 0.5, position.x) + nrm * position.y * w * 0.5;
  gl_Position = vec4(sp / (0.5 * uRes) * c0.w, c0.z, c0.w);
  // Note: The drop's true disc area spread over its streak; sub-pixel drops become faint, dense spray opaque.
  float cov = 0.785 * dpx * dpx / (w * (L + w));
  float life = P.w / V.w;
  vAlpha = clamp(cov, 0.0, 1.0) * A.y * (1.0 - smoothstep(0.85, 1.0, life));
  vAcross = position.y;
  vPhase = dot(normalize(P.xyz - cameraPosition), normalize(uSunDir));
}
`;

const DRAW_FRAG = /* glsl */`
uniform vec3 uLight;
uniform vec3 uAmbient;
varying float vAlpha;
varying float vAcross;
varying float vPhase;
varying float vTint;
void main() {
  float a = vAlpha * (1.0 - smoothstep(0.5, 1.0, abs(vAcross)));
  if (a < 0.002) discard;
  // Note: A drop is a small lens: it scatters strongly forward, so spray glows when seen against the sun.
  const float g = 0.8;
  float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * vPhase, 1.5) * 0.05;
  vec3 col = vec3(0.92, 0.96, 1.0) * (uAmbient * 1.7 + uLight * (0.55 * vTint + hg));
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Drops {
  constructor(renderer, waterU, size = 512) {
    this.renderer = renderer;
    this.waterU = waterU;
    this.size = size;
    this.n = size * size;
    this.head = 0;
    this.count = 0;
    const rt = () => {
      const t = new THREE.WebGLRenderTarget(size, size, { count: 3, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
      for (const x of t.textures) x.minFilter = x.magFilter = THREE.NearestFilter;
      return t;
    };
    this.state = [rt(), rt()];
    this.cur = 0;
    const etex = () => {
      const t = new THREE.DataTexture(new Float32Array(EMAX * 4), EW, EH, THREE.RGBAFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.needsUpdate = true;
      return t;
    };
    this.emitP = etex(); this.emitV = etex(); this.emitA = etex();
    this.stepMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: STEP_FRAG, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
      uniforms: {
        uPos: { value: null }, uVel: { value: null }, uAttr: { value: null },
        uEmitP: { value: this.emitP }, uEmitV: { value: this.emitV }, uEmitA: { value: this.emitA },
        uSize: { value: size }, uHead: { value: 0 }, uCount: { value: 0 }, uDt: { value: 0 }, uWind: { value: new THREE.Vector3() },
        uD0: { value: null }, uD1: { value: null }, uD2: { value: null }, uIw: { value: null },
        uL: { value: new THREE.Vector3() }, uTexN: { value: 1 }, uSimL: { value: 1 }, uShip: { value: new THREE.Vector3() },
      },
    });
    this.qScene = new THREE.Scene();
    this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.stepMat);
    quad.frustumCulled = false;
    this.qScene.add(quad);
    // Note: One streak quad per drop slot; x runs along the streak, y across it.
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const idx = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) idx[i] = i;
    g.setAttribute('aIdx', new THREE.InstancedBufferAttribute(idx, 1));
    g.instanceCount = this.n;
    this.drawMat = new THREE.ShaderMaterial({
      // Note: three's compatibility mode (still GLSL ES 3.0) so the tone-mapping chunks apply.
      vertexShader: DRAW_VERT, fragmentShader: DRAW_FRAG,
      transparent: true, depthWrite: false,
      uniforms: {
        uPos: { value: null }, uVel: { value: null }, uAttr: { value: null }, uSize: { value: size },
        uScale: { value: 1 }, uExposure: { value: 1 / 60 }, uRes: { value: new THREE.Vector2(1, 1) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uLight: { value: new THREE.Color(1, 1, 1) }, uAmbient: { value: new THREE.Color(0.3, 0.35, 0.4) },
      },
    });
    this.mesh = new THREE.Mesh(g, this.drawMat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this._size = new THREE.Vector2();
  }

  setLighting(sun, ambient, sunDir) {
    const u = this.drawMat.uniforms;
    u.uLight.value.copy(sun); u.uAmbient.value.copy(ambient); u.uSunDir.value.copy(sunDir);
  }

  // Note: Queue one drop: position, velocity, lifetime cap (s), radius (m), opacity; nx, nz snap a hull drop to the sea,
  // Note: and back is how long before the frame's end it left.
  emit(x, y, z, vx, vy, vz, life, r, alpha = 1, nx = 0, nz = 0, back = 0) {
    if (this.count >= EMAX) return;
    const k = this.count++ * 4;
    const P = this.emitP.image.data, V = this.emitV.image.data, A = this.emitA.image.data;
    P[k] = x; P[k + 1] = y; P[k + 2] = z; P[k + 3] = back;
    V[k] = vx; V[k + 1] = vy; V[k + 2] = vz; V[k + 3] = life + back;
    A[k] = r; A[k + 1] = alpha; A[k + 2] = nx; A[k + 3] = nz;
  }

  update(dt, camera, shipPos, wind) {
    const r = this.renderer, su = this.stepMat.uniforms, wu = this.waterU;
    const prev = this.state[this.cur], next = this.state[1 - this.cur];
    su.uPos.value = prev.textures[0]; su.uVel.value = prev.textures[1]; su.uAttr.value = prev.textures[2];
    su.uHead.value = this.head; su.uCount.value = this.count; su.uDt.value = dt;
    su.uWind.value.set(wind.x, wind.y, wind.z);
    su.uD0.value = wu.uD0.value; su.uD1.value = wu.uD1.value; su.uD2.value = wu.uD2.value; su.uIw.value = wu.uIw.value;
    su.uL.value.copy(wu.uL.value); su.uTexN.value = wu.uTexN.value; su.uSimL.value = wu.uSimL.value;
    su.uShip.value.set(shipPos[0], shipPos[1], shipPos[2]);
    for (const t of [this.emitP, this.emitV, this.emitA]) t.needsUpdate = true;
    const pt = r.getRenderTarget();
    r.setRenderTarget(next);
    r.render(this.qScene, this.qCam);
    r.setRenderTarget(pt);
    this.cur = 1 - this.cur;
    this.head = (this.head + this.count) % this.n;
    this.count = 0;
    const du = this.drawMat.uniforms;
    du.uPos.value = next.textures[0]; du.uVel.value = next.textures[1]; du.uAttr.value = next.textures[2];
    r.getDrawingBufferSize(this._size);
    du.uRes.value.copy(this._size);
    du.uScale.value = this._size.y / (2 * Math.tan(camera.fov * Math.PI / 360));
  }
}

// Note: Drops thrown from the hull's contact line, at each station's jet speed and direction (see runup.js).
export class HullJets {
  constructor(runup, physics, drops, fx) {
    this.runup = runup;
    this.physics = physics;
    this.drops = drops;
    this.fx = fx;
    this.acc = new Float32Array(128);
    this.mist = new Float32Array(128);
    this.cool = 0;
  }

  update(dt) {
    const R = this.runup.runup, p = this.physics, q = p.q, cog = p.cog, pos = p.pos;
    const rot = (x, y, z, o) => {
      const tx = 2 * (q[1] * z - q[2] * y), ty = 2 * (q[2] * x - q[0] * z), tz = 2 * (q[0] * y - q[1] * x);
      o[0] = x + q[3] * tx + (q[1] * tz - q[2] * ty);
      o[1] = y + q[3] * ty + (q[2] * tx - q[0] * tz);
      o[2] = z + q[3] * tz + (q[0] * ty - q[1] * tx);
      return o;
    };
    const a3 = [0, 0, 0], b3 = [0, 0, 0], loc = [0, 0, 0], dir = [0, 0, 0];
    let peak = 0, peakAt = null;
    this.cool -= dt;
    for (let side = 0; side < 2; side++) {
      const st = R[side];
      for (let j = 0; j < st.length - 1; j++) {
        const a = st[j], b = st[j + 1], key = side * 64 + j;
        if (!a.ok || !b.ok) continue;
        const push = 0.5 * (a.push + b.push);
        // Note: A crest striking the side, or the bow plunging into one, bursts into a cloud of mist that the wind carries off, and is heard.
        const slap = 0.5 * (a.slap + b.slap);
        if (slap > 0.08 && this.fx) {
          if (slap > peak) { peak = slap; peakAt = a.top; }
          this.mist[key] += dt * 16 * Math.min(1.5, slap);
          while (this.mist[key] >= 1) {
            this.mist[key] -= 1;
            const out = 1 + 2 * Math.random();
            this.fx.spray.emit(a.top[0] + a.nx * 0.5, a.top[1] + 0.3 + Math.random() * slap, a.top[2] + a.nz * 0.5,
              a.hullV[0] * 0.5 + a.nx * out, a.hullV[1] * 0.5 + push * (0.5 + 0.7 * Math.random()), a.hullV[2] * 0.5 + a.nz * out,
              1.8 + Math.random() * 1.5, 0.8 + 0.8 * Math.min(1.5, slap), 1.0, 1.0, 0.1, 1);
          }
        }
        const t = Math.min(1, Math.max(0, (push - 1.0) / 2.5));
        if (t <= 0) continue;
        // Note: Drop count follows the water the hull throws up, which rises steeply with the push.
        this.acc[key] += dt * 14000 * t * Math.sqrt(t);
        const n = Math.floor(this.acc[key]);
        this.acc[key] -= n;
        const jet = 0.5 * (a.jet + b.jet);
        for (let i = 0; i < n; i++) {
          const f = Math.random();
          for (let c = 0; c < 3; c++) { loc[c] = a.topL[c] + (b.topL[c] - a.topL[c]) * f - cog[c]; dir[c] = a.jetL[c] + (b.jetL[c] - a.jetL[c]) * f; }
          rot(loc[0], loc[1], loc[2], a3);
          rot(dir[0], dir[1], dir[2], b3);
          // Note: The sheet releases drops at a spread of speeds and angles as it thins and tears.
          const sp = jet * (0.45 + 0.65 * Math.random());
          const cone = 0.22 * jet;
          const vx = a.hullV[0] + b3[0] * sp + (Math.random() - 0.5) * cone;
          const vy = a.hullV[1] + b3[1] * sp + (Math.random() - 0.5) * cone;
          const vz = a.hullV[2] + b3[2] * sp + (Math.random() - 0.5) * cone;
          const rad = Math.min(0.02, Math.max(0.003, 0.008 * Math.exp(0.5 * gauss())));
          const nx = a.nx + (b.nx - a.nx) * f, nz = a.nz + (b.nz - a.nz) * f, nl = Math.hypot(nx, nz) || 1;
          this.drops.emit(a3[0] + pos[0], a3[1] + pos[1], a3[2] + pos[2], vx, vy, vz, 4, rad, 0.95, nx / nl, nz / nl, Math.random() * dt);
        }
        // Note: The finest drops are carried off downwind as a haze.
        if (n > 0 && Math.random() < dt * 0.9 * t && this.fx) {
          const h = jet * jet / (2 * G) * 0.6;
          this.fx.spray.emit(a.top[0], a.top[1] + h, a.top[2], a.hullV[0] * 0.3, 0.4, a.hullV[2] * 0.3, 1.5 + Math.random(), 0.5 + 0.5 * t, 0.7, 1.0, 0.05, 1);
        }
      }
    }
    if (peak > 0.3 && this.cool <= 0 && this.fx && this.fx.audio) {
      this.fx.audio.slam(Math.min(1, peak / 1.2), { x: peakAt[0], y: peakAt[1], z: peakAt[2] });
      this.cool = 1.2;
    }
  }
}

function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}
