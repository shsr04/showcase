import * as THREE from 'three';
import { G } from './config.js';
import { halfBreadth, topY } from './hull.js';
import { DECK, SCUPPERS, deckBedY } from './deckwater.js';
import { SEA_GLSL } from './drops.js';

// Note: Reads the sea surface exactly as it is drawn (all cascades, the ship's own waves and the run-up) at a row of
// Note: world points, one texel each, and hands the heights back a frame or two later.
export class SeaProbe {
  constructor(renderer, waterU, n) {
    this.renderer = renderer;
    this.n = n;
    this.points = new Float32Array(n * 4);
    this.h = new Float32Array(n);
    this.y = new Float32Array(n);
    this.valid = false;
    this.pending = false;
    this.stamp = 0;
    this.ptsTex = new THREE.DataTexture(this.points, n, 1, THREE.RGBAFormat, THREE.FloatType);
    this.ptsTex.minFilter = this.ptsTex.magFilter = THREE.NearestFilter;
    this.rt = new THREE.WebGLRenderTarget(n, 1, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
precision highp float;
precision highp int;
uniform sampler2D uPts;
${SEA_GLSL}
layout(location = 0) out vec4 o0;
void main() {
  vec4 p = texelFetch(uPts, ivec2(gl_FragCoord.xy), 0);
  o0 = vec4(seaH(p.xz), 0.0, 0.0, 1.0);
}`,
      uniforms: {
        uPts: { value: this.ptsTex },
        // Note: Shared with the water, so the probe sees the same sea surface.
        uD0: waterU.uD0, uD1: waterU.uD1, uD2: waterU.uD2, uIw: waterU.uIw, uL: waterU.uL, uTexN: waterU.uTexN, uSimL: waterU.uSimL, uShip: waterU.uShipPos,
      },
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  // Note: Samples the points written into this.points (x, y, z per point); y is kept to pair with the answer.
  update() {
    if (this.pending) return;
    const r = this.renderer, n = this.n;
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = this.points[4 * i + 1];
    this.ptsTex.needsUpdate = true;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prev);
    const buf = new Float32Array(n * 4);
    this.pending = true;
    r.readRenderTargetPixelsAsync(this.rt, 0, 0, n, 1, buf).then(() => {
      for (let i = 0; i < n; i++) this.h[i] = buf[4 * i];
      this.y.set(y);
      this.valid = true;
      this.stamp++;
      this.pending = false;
    }).catch(() => { this.pending = false; });
  }
}

// Note: Draws the deck water as a sheet riding on the decks (a grid in the ship's frame lifted by the depth) and turns
// Note: what leaves over the rail or through the scuppers into drops that fall back to the sea.
const VERT = /* glsl */`
uniform sampler2D uDeck;
uniform vec2 uTexel;
uniform float uDx;
varying vec2 vUv;
varying vec2 vPm;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vUv = uv;
  vPm = position.xz;
  float d = texture(uDeck, uv).r;
  float dl = texture(uDeck, uv - vec2(uTexel.x, 0.0)).r, dr = texture(uDeck, uv + vec2(uTexel.x, 0.0)).r;
  float dd = texture(uDeck, uv - vec2(0.0, uTexel.y)).r, du = texture(uDeck, uv + vec2(0.0, uTexel.y)).r;
  vec3 nM = normalize(vec3(dl - dr, 2.0 * uDx, dd - du));
  vN = nM;
  vec4 w = modelMatrix * vec4(position.x, position.y + d, position.z, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAG = /* glsl */`
uniform sampler2D uDeck;
uniform vec3 uLight;
uniform vec3 uAmbient;
uniform vec3 uSunDir;
uniform mat3 uRot;
uniform vec2 uWindM;
uniform float uTime;
varying vec2 vUv;
varying vec2 vPm;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec4 t = texture(uDeck, vUv);
  float d = t.r;
  if (d < 0.004) discard;
  // Note: Fast, shallow and freshly landed water is white.
  float foam = clamp(t.a + 0.25 * smoothstep(1.5, 5.0, length(t.gb)), 0.0, 1.0);
  // Note: The wind ruffles the layer with ripples running downwind (ship frame); foam and thin films stay smooth.
  vec2 wd = normalize(uWindM + vec2(1e-4, 0.0));
  vec2 rip = vec2(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i), a = (fi - 1.0) * 0.7;
    vec2 k = vec2(cos(a) * wd.x - sin(a) * wd.y, sin(a) * wd.x + cos(a) * wd.y);
    rip += k * cos(dot(vPm, k) * (14.0 + 9.0 * fi) - uTime * (3.0 + 1.5 * fi) + fi * 1.7);
  }
  rip *= 0.05 * clamp(length(uWindM) / 15.0, 0.0, 1.0) * smoothstep(0.01, 0.08, d) * (1.0 - foam);
  vec3 N = normalize(uRot * normalize(vec3(vN.x + rip.x, vN.y, vN.z + rip.y)));
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uSunDir);
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 160.0) * 3.0;
  float NdL = max(dot(N, L), 0.0);
  // Note: A thin film only wets the planks; a deeper layer shows the green-blue of the sea.
  vec3 body = vec3(0.02, 0.09, 0.1) * (uAmbient * 1.4 + uLight * (0.3 + 0.5 * NdL));
  vec3 col = mix(body, uAmbient * 2.0, F) + uLight * spec;
  vec3 foamCol = vec3(0.86, 0.9, 0.92) * (uAmbient * 1.15 + uLight * (0.22 + 0.78 * NdL)) * 0.9;
  col = mix(col, foamCol, foam);
  float a = mix(0.25 + 0.6 * smoothstep(0.0, 0.3, d) + 0.15 * F, 1.0, foam * 0.9) * smoothstep(0.004, 0.03, d);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class DeckWaterView {
  constructor(deck, root, drops, physics, renderer, waterU) {
    this.deck = deck;
    this.probe = new SeaProbe(renderer, waterU, 2 * DECK.stN);
    deck.probe = this.probe;
    this.drops = drops;
    this.physics = physics;
    const { nx, ns, dx } = DECK;
    this.texture = new THREE.DataTexture(deck.tex, nx, ns, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    const pos = new Float32Array(nx * ns * 3), uv = new Float32Array(nx * ns * 2);
    for (let j = 0; j < ns; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      // Note: A finger above the planks, so the sheet does not fight the deck for depth.
      pos[3 * k] = deck.X[i]; pos[3 * k + 1] = deck.bed[k] + 0.02; pos[3 * k + 2] = deck.S[j];
      uv[2 * k] = (i + 0.5) / nx; uv[2 * k + 1] = (j + 0.5) / ns;
    }
    const idx = new Uint32Array((nx - 1) * (ns - 1) * 6);
    let p = 0;
    for (let j = 0; j < ns - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, e = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b; idx[p++] = b; idx[p++] = c; idx[p++] = e;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        uDeck: { value: this.texture }, uTexel: { value: new THREE.Vector2(1 / nx, 1 / ns) }, uDx: { value: dx },
        uLight: { value: new THREE.Color(1, 1, 1) }, uAmbient: { value: new THREE.Color(0.3, 0.35, 0.4) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uRot: { value: new THREE.Matrix3() }, uWindM: { value: new THREE.Vector2() }, uTime: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    root.add(this.mesh);
    // Note: The scuppers as dark slots in the planking, so the water is seen to leave through real openings.
    const slot = new THREE.BoxGeometry(0.06, SCUPPERS.height, SCUPPERS.width);
    const dark = new THREE.MeshBasicMaterial({ color: 0x050403 });
    for (const sg of [1, -1]) for (const s of SCUPPERS.s) {
      const y = deckBedY(s) + SCUPPERS.height / 2;
      const m = new THREE.Mesh(slot, dark);
      m.position.set(sg * halfBreadth(s, y), y, s);
      root.add(m);
    }
    this.carry = new Float32Array(2 * DECK.stN);
    this.carryDrain = new Float32Array(deck.drains.length);
    this.time = 0;
    this._a = [0, 0, 0];
    this._b = [0, 0, 0];
    this._v = [0, 0, 0];
  }

  setLighting(sun, ambient, sunDir) {
    const u = this.material.uniforms;
    u.uLight.value.copy(sun); u.uAmbient.value.copy(ambient); u.uSunDir.value.copy(sunDir);
  }

  // Note: wind is the world wind at the ship (x, y, z), for the ripples on the layer.
  update(dt, wind) {
    this.time += dt;
    const u = this.material.uniforms, q = this.physics.q;
    u.uTime.value = this.time;
    u.uRot.value.setFromMatrix4(this.mesh.matrixWorld);
    if (wind) {
      // Note: World wind turned into the ship's frame (inverse of its rotation), horizontal part only.
      const tx = 2 * (q[2] * wind.y - q[1] * wind.z), ty = 2 * (q[0] * wind.z - q[2] * wind.x), tz = 2 * (q[1] * wind.x - q[0] * wind.y);
      u.uWindM.value.set(wind.x + q[3] * tx + (q[2] * ty - q[1] * tz), wind.z + q[3] * tz + (q[1] * tx - q[0] * ty));
    }
    this.texture.needsUpdate = true;
    this.probe.update();
    this.mesh.visible = this.deck.cm.mass > 5;
    const d = this.deck, p = this.physics, stN = DECK.stN;
    // Note: Drops per cubic metre is a drawing choice; each stands for a cupful of the falling water.
    const PER_M3 = 2500, MAX = 50;
    // Note: Kind 0 is water going over the rail anywhere along it; kind 1 is a jet from one gunport or scupper.
    for (let kind = 0; kind < 2; kind++) {
      const spill = kind === 0 ? d.spillOver : d.drainSpill, carry = kind === 0 ? this.carry : this.carryDrain;
      for (let o = 0; o < spill.length; o++) {
        carry[o] = Math.min(MAX, carry[o] + spill[o] * PER_M3);
        const n = Math.floor(carry[o]);
        if (n <= 0) continue;
        carry[o] -= n;
        const dr = kind === 1 ? d.drains[o] : null;
        const sg = kind === 0 ? (o < stN ? 1 : -1) : (dr.side === 0 ? 1 : -1), s0 = kind === 0 ? DECK.stS0 + (o % stN) : d.S[(dr.k / DECK.nx) | 0];
        for (let i = 0; i < n; i++) {
          const s = kind === 0 ? s0 + Math.random() : s0 + (Math.random() - 0.5) * DECK.dx;
          const y = kind === 0 ? topY(s) : deckBedY(s) + dr.sill + 0.04 + 0.06 * Math.random();
          const P = p.modelToWorld([sg * (halfBreadth(s, Math.min(y, 12)) + 0.12), y, s], this._a);
          const r = this._b;
          r[0] = P[0] - p.pos[0]; r[1] = P[1] - p.pos[1]; r[2] = P[2] - p.pos[2];
          const hv = p.pointVelocity(r, this._v);
          // Note: Over the rail the water leaves as a low arc; a scupper shoots a short level jet.
          const out = kind === 0 ? 0.8 + 1.6 * Math.random() : 1.2 + 0.8 * Math.random();
          const O = p.toWorld([sg, kind === 0 ? 0.25 * Math.random() : 0, (Math.random() - 0.5) * (kind === 0 ? 0.3 : 0.06)], this._b);
          const vx = hv[0] + (O[0] - p.pos[0]) * out, vy = hv[1] + (O[1] - p.pos[1]) * out, vz = hv[2] + (O[2] - p.pos[2]) * out;
          this.drops.emit(P[0], P[1], P[2], vx, vy, vz, 4, 0.006 + 0.012 * Math.random(), 0.95, 0, 0, Math.random() * dt);
        }
      }
    }
  }
}
