import * as THREE from 'three';
import { G } from './config.js';
import { SEA_GLSL } from './drops.js';
import { HULL_GLSL } from './hull.js';

// Note: World-space foam accumulation for the wake; toroidal so it never needs re-centring.
export class WakeField {
  constructor(renderer, size = 512, res = 512) {
    this.renderer = renderer;
    this.size = size;
    this.rt = new THREE.WebGLRenderTarget(res, res, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false });
    this.rt.texture.wrapS = this.rt.texture.wrapT = THREE.RepeatWrapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(0, size, size, 0, -10, 10);
    this.fade = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.01, depthTest: false, depthWrite: false }));
    this.fade.position.set(size / 2, size / 2, 0);
    this.fade.renderOrder = 0;
    this.scene.add(this.fade);
    this.max = 3000;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.max * 3), 3));
    g.setAttribute('amount', new THREE.BufferAttribute(new Float32Array(this.max), 1));
    g.setAttribute('radius', new THREE.BufferAttribute(new Float32Array(this.max), 1));
    this.geom = g;
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uScale: { value: res / size } },
      vertexShader: `attribute float amount; attribute float radius; uniform float uScale; varying float vA;
        void main() { vA = amount; gl_PointSize = max(1.0, radius * 2.0 * uScale); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vA; void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard; gl_FragColor = vec4(vA * (1.0 - r) * (1.0 - r), 0.0, 0.0, 1.0); }`,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
    this.scene.add(this.points);
    this.count = 0;
    this.origin = new THREE.Vector2();
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.setRenderTarget(null);
  }

  deposit(x, z, amount, radius) {
    if (this.count >= this.max) return;
    const i = this.count++;
    const s = this.size;
    // Note: Foam is stored in the frame of the drifting water mass.
    let px = (x - this.origin.x) % s, pz = (z - this.origin.y) % s;
    if (px < 0) px += s;
    if (pz < 0) pz += s;
    const p = this.geom.attributes.position.array;
    p[i * 3] = px; p[i * 3 + 1] = pz; p[i * 3 + 2] = 0;
    this.geom.attributes.amount.array[i] = amount;
    this.geom.attributes.radius.array[i] = radius;
  }

  update(dt, current) {
    this.origin.x += current.x * dt;
    this.origin.y += current.z * dt;
    // Note: Wake foam half-life of about 25 s.
    this.fade.material.opacity = 1 - Math.exp(-dt / 36);
    this.geom.setDrawRange(0, this.count);
    this.geom.attributes.position.needsUpdate = true;
    this.geom.attributes.amount.needsUpdate = true;
    this.geom.attributes.radius.needsUpdate = true;
    const r = this.renderer;
    const prev = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prev);
    r.autoClear = auto;
    this.count = 0;
  }
}

// Note: CPU-simulated particles drawn as instanced camera-facing quads.
// Note: Kind 0 = droplet clusters stretched along their motion, 1 = spray mist, 2 = gun smoke.
const PARTICLE_VERT = /* glsl */`
attribute vec3 iPos;
attribute vec3 iVel;
attribute vec4 iData;
attribute float iAge;
uniform vec3 uSunDir;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vKind;
varying float vPhase;
varying float vAge;
varying vec3 vWorld;
void main() {
  float size = iData.x, kind = iData.w;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  vec2 c = position.xy;
  vec2 off;
  if (kind < 1.5) {
    // Note: Motion-blur stretch of fast droplets along their screen-space velocity; mist is torn into streaks
    // Note: along its drift with the wind, as spindrift is.
    vec3 vv = (viewMatrix * vec4(iVel, 0.0)).xyz;
    float sp = length(vv.xy);
    vec2 dir = sp > 1e-3 ? vv.xy / sp : vec2(0.0, 1.0);
    float stretch = kind < 0.5 ? 1.0 + min(5.0, sp * 0.045 / max(size, 0.05)) : 1.0 + min(2.5, sp * 0.1);
    // Note: Right-handed basis (side, dir); a mirrored one flips the winding and the quad is culled.
    off = (vec2(dir.y, -dir.x) * c.x + dir * c.y * stretch) * size;
  } else {
    float a = iData.z * 6.2831 + iAge * 0.6 * (fract(iData.z * 7.0) - 0.5);
    off = mat2(cos(a), sin(a), -sin(a), cos(a)) * c * size;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  // Note: The corner's world position, from the camera's axes, so the fragment can test itself against sea and hull.
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vWorld = iPos + camR * off.x + camU * off.y;
  vUv = c + 0.5;
  // Note: Fade quads that would fill the screen right in front of the camera.
  vAlpha = iData.y * smoothstep(0.6, 3.5, -mv.z);
  vSeed = iData.z;
  vKind = kind;
  vAge = iAge;
  vec3 view = normalize(iPos - cameraPosition);
  vPhase = dot(view, normalize(uSunDir));
}
`;

const PARTICLE_FRAG = /* glsl */`
uniform vec3 uLight;
uniform vec3 uAmbient;
uniform vec3 uColor;
uniform mat4 uShipInv;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vKind;
varying float vPhase;
varying float vAge;
varying vec3 vWorld;
${SEA_GLSL}
${HULL_GLSL}
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 1.7) + 0.125 * vnoise(p * 4.1 + 3.1); }
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) discard;
  float a;
  vec2 sd = vec2(vSeed * 37.0, vSeed * 91.0);
  if (vKind < 0.5) {
    // Note: A cluster of individual droplets in a faint mist envelope.
    vec2 g = vUv * 5.0 + sd;
    vec2 cell = floor(g), f = fract(g) - 0.5;
    float pr = h21(cell);
    vec2 jitter = vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5;
    float drop = pr > 0.3 ? (1.0 - smoothstep(0.06, 0.24, length(f - jitter * 0.5))) : 0.0;
    a = (drop * 0.95 + 0.3 * (1.0 - r)) * (1.0 - smoothstep(0.55, 1.0, r));
  } else {
    float n = fbm(p * (vKind > 1.5 ? 2.6 : 3.4) + sd + vAge * 0.15);
    float edge = 1.0 - smoothstep(0.15, 1.0, r + (n - 0.5) * 0.9);
    a = edge * (0.45 + 0.75 * n);
  }
  a *= vAlpha;
  if (a < 0.004) discard;
  // Note: Reversed smoothstep edges are undefined in GLSL (SwiftShader inverts them), hence the 1 - form throughout.
  // Note: Soft edges where a sprite meets the sea or the planking: its own height over the surface, and its inset
  // Note: into the hull, fade it instead of a hard cut (no depth buffer needed, both surfaces are analytic).
  a *= smoothstep(-0.15, 0.6, vWorld.y - seaH(vWorld.xz));
  vec3 hm = (uShipInv * vec4(vWorld, 1.0)).xyz;
  a *= 1.0 - smoothstep(-0.2, 0.4, hullInset(hm));
  if (a < 0.004) discard;
  // Note: Water droplets scatter strongly forward; spray glows when lit from behind.
  float g = vKind > 1.5 ? 0.45 : 0.75;
  float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * vPhase, 1.5) * 0.08;
  float selfShade = vKind > 1.5 ? mix(0.55, 1.0, vUv.y) : mix(0.75, 1.0, vUv.y);
  vec3 col = uColor * (uAmbient * 1.2 + uLight * (0.45 * selfShade + hg));
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

class ParticlePool {
  constructor(max, opts, waterU) {
    this.max = max;
    this.n = 0;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.age = new Float32Array(max);
    this.size = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.seed = new Float32Array(max);
    this.kind = new Float32Array(max);
    this.opts = opts;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const inst = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', inst(3));
    g.setAttribute('iVel', inst(3));
    g.setAttribute('iData', inst(4));
    g.setAttribute('iAge', inst(1));
    g.instanceCount = 0;
    this.geom = g;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uLight: { value: new THREE.Color(1, 1, 1) }, uAmbient: { value: new THREE.Color(0.3, 0.35, 0.4) }, uColor: { value: new THREE.Color(opts.color) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        // Note: Shared with the water, so the sprites see the same sea surface and hull placement.
        uD0: waterU.uD0, uD1: waterU.uD1, uD2: waterU.uD2, uIw: waterU.uIw, uL: waterU.uL, uTexN: waterU.uTexN, uSimL: waterU.uSimL, uShip: waterU.uShipPos, uShipInv: waterU.uShipInv,
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.order ?? 5;
    this.points = this.mesh;
  }

  emit(x, y, z, vx, vy, vz, life, size, grow, drag, alpha, kind = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = life; this.age[i] = 0; this.size[i] = size; this.grow[i] = grow; this.drag[i] = drag; this.alpha[i] = alpha;
    this.seed[i] = Math.random(); this.kind[i] = kind;
  }

  update(dt, wind, ocean) {
    const A = this.geom.attributes;
    const ip = A.iPos.array, iv = A.iVel.array, id = A.iData.array, ia = A.iAge.array;
    let j = 0;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) continue;
      const k = i * 3;
      const w = wind(this.p[k], this.p[k + 1], this.p[k + 2]);
      // Note: Mist and smoke follow the air closely; droplets are heavier and fall out.
      const liquid = this.kind[i] === 0;
      const d = this.drag[i] * (liquid ? 1.0 : 1.6);
      const gscale = this.kind[i] === 2 ? 0 : this.kind[i] === 1 ? 0.15 : 1;
      this.v[k] += (w.x - this.v[k]) * d * dt;
      this.v[k + 1] += (-G * this.opts.gravity * gscale + (this.opts.buoyancy || 0) - this.v[k + 1] * d * 0.5) * dt;
      this.v[k + 2] += (w.z - this.v[k + 2]) * d * dt;
      this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt;
      if (liquid && this.opts.gravity > 0 && this.v[k + 1] < 0 && ocean.height(this.p[k], this.p[k + 2]) > this.p[k + 1]) continue;
      if (j !== i) {
        const m = j * 3;
        this.p[m] = this.p[k]; this.p[m + 1] = this.p[k + 1]; this.p[m + 2] = this.p[k + 2];
        this.v[m] = this.v[k]; this.v[m + 1] = this.v[k + 1]; this.v[m + 2] = this.v[k + 2];
        this.life[j] = this.life[i]; this.age[j] = this.age[i]; this.size[j] = this.size[i]; this.grow[j] = this.grow[i];
        this.drag[j] = this.drag[i]; this.alpha[j] = this.alpha[i]; this.seed[j] = this.seed[i]; this.kind[j] = this.kind[i];
      }
      const t = this.age[j] / this.life[j];
      const m = j * 3;
      ip[m] = this.p[m]; ip[m + 1] = this.p[m + 1]; ip[m + 2] = this.p[m + 2];
      iv[m] = this.v[m]; iv[m + 1] = this.v[m + 1]; iv[m + 2] = this.v[m + 2];
      id[j * 4] = this.size[j] + this.grow[j] * this.age[j];
      id[j * 4 + 1] = this.alpha[j] * Math.min(1, t * 10) * Math.pow(1 - t, this.opts.fadePow ?? 1.2);
      id[j * 4 + 2] = this.seed[j];
      id[j * 4 + 3] = this.kind[j];
      ia[j] = this.age[j];
      j++;
    }
    this.n = j;
    this.geom.instanceCount = j;
    for (const key of ['iPos', 'iVel', 'iData', 'iAge']) { A[key].needsUpdate = true; A[key].clearUpdateRanges(); A[key].addUpdateRange(0, j * A[key].itemSize); }
  }
}

export class Effects {
  constructor(scene, ocean, wind, wake, audio, waterU) {
    this.ocean = ocean;
    this.wind = wind;
    this.wake = wake;
    this.audio = audio;
    this.spray = new ParticlePool(12000, { color: 0xeef2f4, gravity: 1, order: 6 }, waterU);
    this.smoke = new ParticlePool(1200, { color: 0xbdb9b2, gravity: 0, buoyancy: 0.25, fadePow: 1.6, order: 7 }, waterU);
    scene.add(this.spray.points, this.smoke.points);
    this.balls = [];
    this.ballGeom = new THREE.SphereGeometry(0.09, 10, 8);
    this.ballMat = new THREE.MeshStandardMaterial({ color: 0x151413, roughness: 0.5, metalness: 0.6 });
    this.scene = scene;
    this.flashes = [];
    this.flashLight = new THREE.PointLight(0xffa860, 0, 60, 1.6);
    scene.add(this.flashLight);
    this.pending = [];
    this.windFn = (x, y, z) => this.wind.at(x, Math.max(1, y), z);
    this.time = 0;
  }

  setLighting(sun, ambient, sunDir) {
    for (const pool of [this.spray, this.smoke]) {
      pool.material.uniforms.uLight.value.copy(sun);
      pool.material.uniforms.uAmbient.value.copy(ambient);
      pool.material.uniforms.uSunDir.value.copy(sunDir);
    }
  }

  // Note: A burst of droplet clusters, optionally with a mist puff that lingers and drifts downwind.
  sprayBurst(x, y, z, vx, vy, vz, spread, up, n, power = 1, mist = true) {
    // Note: With the GPU drop simulation, each cluster becomes some thirty real drops.
    if (this.drops) {
      for (let k = 0; k < n * 30; k++) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
        this.drops.emit(x + Math.cos(a) * r * 0.3, y, z + Math.sin(a) * r * 0.3,
          vx + Math.cos(a) * r, vy + up * (0.5 + Math.random() * 0.7), vz + Math.sin(a) * r,
          4, Math.min(0.012, 0.003 + 0.006 * Math.random() * power), 0.95);
      }
    }
    for (let k = 0; k < (this.drops ? 0 : n); k++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
      this.spray.emit(x + Math.cos(a) * r * 0.3, y, z + Math.sin(a) * r * 0.3,
        vx + Math.cos(a) * r, vy + up * (0.5 + Math.random() * 0.7), vz + Math.sin(a) * r,
        1.2 + Math.random() * 1.2, 0.25 + Math.random() * 0.35 * power, 0.5, 0.35, 0.85, 0);
    }
    const m = mist && Math.random() < n / 6 ? Math.max(1, Math.round(n / 6)) : 0;
    for (let k = 0; k < m; k++) {
      this.spray.emit(x + (Math.random() - 0.5) * spread, y + 0.3, z + (Math.random() - 0.5) * spread,
        vx * 0.6, vy * 0.3 + up * 0.35, vz * 0.6,
        2.0 + Math.random() * 2.0, 0.7 + Math.random() * 0.6 * power, 0.7 + 0.5 * power, 0.9, 0.11, 1);
    }
  }

  // Note: Bow slam cloud and the stern wake trail; the water sheets at the hull are SpraySheets.
  hullSpray(physics, dt) {
    const m = physics.metrics;
    // Note: Slamming force as a share of the ship's weight; about one percent is a hard blow for this hull.
    const slam = m.slamForce / (physics.mass * G);
    const speed = Math.max(0, m.speed);
    // Note: The slam's water is thrown by SpraySheets; only its sound is made here.
    if (slam > 0.0025 && this.audio) {
      const bow = physics.modelToWorld([0, 5.5, 17]);
      this.audio.slam(Math.min(1, slam / 0.01), { x: bow[0], y: bow[1], z: bow[2] });
    }
    // Note: Long stern wake trail; whitewater at the hull itself comes from the wave simulation.
    const stern = physics.modelToWorld([0, 4.5, -15]);
    this.wake.deposit(stern[0], stern[2], dt * (0.3 + speed * 0.25), 3 + speed * 0.4);
  }

  // Note: Spray from breaking crests, where the open-sea surface folds over (the criterion that also births whitecap foam).
  // Note: A fresh break throws water forward with the crest; the gale tears the rest off downwind as spindrift.
  spindrift(camPos, dt) {
    const o = this.ocean;
    if (o.breakJ === undefined) return;
    const N = o.N, m = N - 1, dx = o.dx, R = 260;
    const i0 = Math.floor((camPos.x - R) / dx), i1 = Math.ceil((camPos.x + R) / dx);
    const j0 = Math.floor((camPos.z - R) / dx), j1 = Math.ceil((camPos.z + R) / dx);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = (j & m) * N + (i & m);
        const J = o.jac[k];
        if (J >= o.breakJ) continue;
        const strength = Math.min(1, (o.breakJ - J) / 0.08);
        const fresh = o.jac[k] < o.jacPrev[k];
        const n = strength * (fresh ? 5 : 1.2) * dt;
        if (Math.random() > n) continue;
        // Note: A grid cell spans a stretch of crest; the burst lands somewhere along it.
        const px = i * dx + o.dispX[k] + (Math.random() - 0.5) * dx, pz = j * dx + o.dispZ[k] + (Math.random() - 0.5) * dx;
        if (Math.hypot(px - camPos.x, pz - camPos.z) > R) continue;
        const s = o.sample(px, pz);
        const w = this.wind.at(px, 2, pz);
        this.sprayBurst(px, s.h + 0.2, pz, s.vx + w.x * 0.25, 0, s.vz + w.z * 0.25, 1.2, 2 + 3.5 * strength, 3, 0.6 + 0.4 * strength, false);
        for (let q = 0; q < 2; q++) {
          this.spray.emit(px + (Math.random() - 0.5) * 3, s.h + 0.5, pz + (Math.random() - 0.5) * 3, w.x * 0.85, 0.8 + Math.random(), w.z * 0.85,
            2.0 + Math.random() * 1.5, 0.9 + Math.random() * 0.7, 1.0, 1.2, 0.08 + 0.06 * strength, 1);
        }
      }
    }
  }

  fireGun(muzzle, dir, shipVel, onFire) {
    this.pending.push({ at: this.time, muzzle, dir, shipVel, onFire });
  }

  _fire(g) {
    const { muzzle, dir, shipVel } = g;
    // Note: 16th-century heavy gun: about 7 kg iron shot leaving at roughly 330 m/s.
    const v0 = 330;
    const elev = 0.04 + Math.random() * 0.02;
    const d = new THREE.Vector3(dir.x, dir.y + elev, dir.z).normalize();
    const mesh = new THREE.Mesh(this.ballGeom, this.ballMat);
    mesh.position.copy(muzzle);
    this.scene.add(mesh);
    this.balls.push({ mesh, v: d.clone().multiplyScalar(v0).add(shipVel), bounced: 0 });
    for (let i = 0; i < 70; i++) {
      const s = Math.random();
      const sp = 8 + 30 * s * s;
      this.smoke.emit(muzzle.x + d.x * s * 4, muzzle.y + d.y * s * 4 + (Math.random() - 0.5), muzzle.z + d.z * s * 4,
        d.x * sp + shipVel.x + (Math.random() - 0.5) * 3, d.y * sp + (Math.random() - 0.3) * 2, d.z * sp + shipVel.z + (Math.random() - 0.5) * 3,
        14 + Math.random() * 14, 1.6 + Math.random() * 1.8, 0.7 + Math.random() * 0.6, 0.55, 0.45, 2);
    }
    this.flashLight.position.copy(muzzle).addScaledVector(d, 2);
    this.flashLight.intensity = 4000;
    this.flash = 0.12;
    if (g.onFire) g.onFire(d);
  }

  update(dt, time) {
    this.time = time;
    for (let i = this.pending.length - 1; i >= 0; i--) if (this.pending[i].at <= time) { this._fire(this.pending[i]); this.pending.splice(i, 1); }
    if (this.flash > 0) { this.flash -= dt; this.flashLight.intensity = Math.max(0, this.flash / 0.12) * 4000 * (0.7 + 0.3 * Math.random()); } else this.flashLight.intensity = 0;
    // Note: Round shot with quadratic air drag; ricochets off the sea at shallow angles.
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      const sp = b.v.length();
      const k = 0.5 * 1.225 * 0.47 * Math.PI * 0.09 * 0.09 / 7.0;
      b.v.addScaledVector(b.v, -k * sp * dt);
      b.v.y -= G * dt;
      b.mesh.position.addScaledVector(b.v, dt);
      const p = b.mesh.position;
      const h = this.ocean.height(p.x, p.z);
      if (p.y < h) {
        const steep = -b.v.y / Math.max(1, Math.hypot(b.v.x, b.v.z));
        this.splash(p.x, h, p.z, Math.min(1, sp / 250));
        if (steep < 0.12 && b.bounced < 3 && sp > 80) {
          b.v.y = -b.v.y * 0.5; b.v.x *= 0.65; b.v.z *= 0.65; b.bounced++; p.y = h + 0.05;
        } else { this.scene.remove(b.mesh); this.balls.splice(i, 1); }
      } else if (time > 0 && p.y < -50) { this.scene.remove(b.mesh); this.balls.splice(i, 1); }
    }
    this.spray.update(dt, this.windFn, this.ocean);
    this.smoke.update(dt, this.windFn, this.ocean);
  }

  splash(x, y, z, power) {
    // Note: A round shot throws up a tall narrow column that collapses into mist.
    this.sprayBurst(x, y, z, 0, 0, 0, 1.2, (8 + 10 * power), Math.round(18 + power * 30), 1.2);
    this.wake.deposit(x, z, 2.5 * power + 0.5, 4 + power * 3);
    if (this.audio) this.audio.splash(power, { x, y, z });
  }
}
